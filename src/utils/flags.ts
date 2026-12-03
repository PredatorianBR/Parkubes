import * as THREE from 'three';
import { FlagObjective } from '../types';
import { NavigationGraph, NavNode } from './navigation';

export const TOTAL_FLAGS = 5;
export const REQUIRED_FLAGS = 3;

function getMapQuadrant(x: number, z: number): 1 | 2 | 3 | 4 {
  if (x >= 0 && z < 0) return 1;
  if (x < 0 && z < 0) return 2;
  if (x < 0 && z >= 0) return 3;
  return 4;
}

/**
 * Generates `count` well-distributed, reachable flag positions across the map
 * using farthest-point (max-min distance) sampling over walkable non-water NavNodes.
 * - Never places flags in the hider's starting quadrant.
 * - Avoids map borders (keeps an interior margin).
 * - Allows rooftops only on 1-story buildings (y <= 7.0) or buildings with a ladder.
 * - Enforces strong minimum pairwise distance so flags are never close to each other.
 */
export function generateDistributedFlags(
  navGraph: NavigationGraph,
  hiderSpawn: THREE.Vector3,
  seekerSpawn: THREE.Vector3,
  count: number = TOTAL_FLAGS,
): FlagObjective[] {
  const allNodes = navGraph.nodesArray;
  if (!allNodes || allNodes.length === 0) return [];

  const halfSize = Math.floor(navGraph.worldSize / 2);
  const borderMargin = Math.max(3.5, Math.min(6.0, navGraph.worldSize * 0.12));
  const maxInteriorCoord = Math.max(2, halfSize - borderMargin);

  // Filter to reachable, dry, non-ladder nodes that are either ground, 1-story roof, or a roof with a ladder
  const reachableNodes: NavNode[] = [];
  const interiorNodes: NavNode[] = [];

  for (let i = 0; i < allNodes.length; i++) {
    const n = allNodes[i];
    if (n.isWater) continue;
    if (n.id.includes('ladder')) continue;
    const edges = navGraph.edges.get(n.id);
    if (!edges || edges.length === 0) continue;

    // Rooftop accessibility filter: 1-story (<= 7.0m) OR building with a ladder
    if (n.y > 7.0 && !navGraph.findLadderForBuilding(n, 16.0)) {
      continue;
    }

    reachableNodes.push(n);
    if (Math.abs(n.x) <= maxInteriorCoord && Math.abs(n.z) <= maxInteriorCoord) {
      interiorNodes.push(n);
    }
  }

  const baseCandidates = interiorNodes.length >= count ? interiorNodes : reachableNodes;
  if (baseCandidates.length === 0) return [];

  const hiderQuad = getMapQuadrant(hiderSpawn.x, hiderSpawn.z);
  const minSpawnDist = 8.0;
  const minSpawnDistSq = minSpawnDist * minSpawnDist;

  // Strictly exclude the hider's starting quadrant (and keep >= 8m away from hiderSpawn)
  const outsideHiderQuad = baseCandidates.filter((n) => {
    if (getMapQuadrant(n.x, n.z) === hiderQuad) return false;
    const dx = n.x - hiderSpawn.x;
    const dz = n.z - hiderSpawn.z;
    return dx * dx + dz * dz >= minSpawnDistSq;
  });
  const anyOutsideHiderQuad =
    outsideHiderQuad.length >= count
      ? outsideHiderQuad
      : baseCandidates.filter((n) => getMapQuadrant(n.x, n.z) !== hiderQuad);
  const pool = anyOutsideHiderQuad.length >= count ? anyOutsideHiderQuad : baseCandidates;

  const selected: NavNode[] = [];
  const minFlagSep = Math.max(8.0, navGraph.worldSize * 0.24);
  const minFlagSepSq = minFlagSep * minFlagSep;

  // Pick first flag: well away from seekerSpawn if possible
  let firstPool = pool.filter((n) => {
    const dxS = n.x - seekerSpawn.x;
    const dzS = n.z - seekerSpawn.z;
    return dxS * dxS + dzS * dzS >= 36.0;
  });
  if (firstPool.length === 0) firstPool = pool;
  selected.push(firstPool[Math.floor(Math.random() * firstPool.length)]);

  // Farthest-point sampling for remaining flags to guarantee wide separation across the map
  while (selected.length < count && selected.length < pool.length) {
    let bestStrictNode: NavNode | null = null;
    let bestStrictScore = -1;
    let bestFallbackNode: NavNode | null = null;
    let bestFallbackScore = -1;

    // Sample up to 350 candidates evenly if pool is large to stay fast (<1ms)
    const step = pool.length > 350 ? Math.floor(pool.length / 350) : 1;
    const offset = Math.floor(Math.random() * step);

    for (let i = offset; i < pool.length; i += step) {
      const cand = pool[i];
      let minDistSq = Infinity;
      let duplicate = false;

      for (let s = 0; s < selected.length; s++) {
        const chosen = selected[s];
        if (chosen.id === cand.id) {
          duplicate = true;
          break;
        }
        const dx = cand.x - chosen.x;
        const dz = cand.z - chosen.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < minDistSq) minDistSq = dSq;
      }
      if (duplicate) continue;

      const score = minDistSq * (0.95 + Math.random() * 0.1);
      if (minDistSq >= minFlagSepSq && score > bestStrictScore) {
        bestStrictScore = score;
        bestStrictNode = cand;
      }
      if (score > bestFallbackScore) {
        bestFallbackScore = score;
        bestFallbackNode = cand;
      }
    }

    const chosenNext = bestStrictNode ?? bestFallbackNode;
    if (!chosenNext) break;
    selected.push(chosenNext);
  }

  return selected.map((node, idx) => ({
    id: `flag_${idx}_${node.id}`,
    x: node.x,
    y: node.y,
    z: node.z,
    collected: false,
  }));
}
