import * as THREE from 'three';
import {
  ActivePowerupHudItem,
  PowerupDensity,
  PowerupPickup,
  PowerupType,
} from '../types';
import { NavigationGraph, NavNode } from './navigation';
import { PlayerPowerupModifiers } from './player';
import { BuildingDoorInfo } from './doors';

export const ALL_POWERUP_TYPES: readonly PowerupType[] = [
  'speed',
  'jump',
  'invisibility',
  'radar',
  'shield',
];

export interface PowerupMeta {
  id: PowerupType;
  label: string;
  shortLabel: string;
  emoji: string;
  color: string;
  emissive: string;
  duration: number;
  description: string;
}

export const POWERUP_META: Record<PowerupType, PowerupMeta> = {
  speed: {
    id: 'speed',
    label: 'Turbo',
    shortLabel: 'Turbo',
    emoji: '⚡',
    color: '#facc15',
    emissive: '#f59e0b',
    duration: 7.0,
    description: 'Velocidade +35% e energia infinita',
  },
  jump: {
    id: 'jump',
    label: 'Super Salto',
    shortLabel: 'Salto',
    emoji: '🦘',
    color: '#4ade80',
    emissive: '#16a34a',
    duration: 8.0,
    description: 'Pulo +35% e quedas sem tontura',
  },
  invisibility: {
    id: 'invisibility',
    label: 'Fantasma',
    shortLabel: 'Fantasma',
    emoji: '👻',
    color: '#c084fc',
    emissive: '#9333ea',
    duration: 6.0,
    description: 'Furtivo, silencioso e quase invisível',
  },
  radar: {
    id: 'radar',
    label: 'Radar',
    shortLabel: 'Radar',
    emoji: '📡',
    color: '#38bdf8',
    emissive: '#0284c7',
    duration: 6.5,
    description: 'Revela rivais e bandeiras através das paredes',
  },
  shield: {
    id: 'shield',
    label: 'Escudo',
    shortLabel: 'Escudo',
    emoji: '🛡️',
    color: '#fb923c',
    emissive: '#ea580c',
    duration: 10.0,
    description: 'Bloqueia 1 captura (ou dá alcance extra ao pegador)',
  },
};

export const POWERUP_RESPAWN_DURATION = 14.0;
export const POWERUP_PICKUP_RADIUS = 1.9;
export const POWERUP_DENSITY_COUNTS: Record<PowerupDensity, number> = {
  low: 3,
  normal: 5,
  high: 8,
};

export interface EntityPowerupState {
  timers: Record<PowerupType, number>;
  shieldInvulnTimer: number;
}

export function createEmptyPowerupState(): EntityPowerupState {
  return {
    timers: {
      speed: 0,
      jump: 0,
      invisibility: 0,
      radar: 0,
      shield: 0,
    },
    shieldInvulnTimer: 0,
  };
}

export function resetPowerupState(state: EntityPowerupState): void {
  state.timers.speed = 0;
  state.timers.jump = 0;
  state.timers.invisibility = 0;
  state.timers.radar = 0;
  state.timers.shield = 0;
  state.shieldInvulnTimer = 0;
}

export function applyPowerup(state: EntityPowerupState, type: PowerupType): void {
  state.timers[type] = POWERUP_META[type].duration;
}

export function stepPowerupState(state: EntityPowerupState, dt: number): void {
  const safeDt = Math.max(0, dt);
  if (state.shieldInvulnTimer > 0) {
    state.shieldInvulnTimer = Math.max(0, state.shieldInvulnTimer - safeDt);
  }
  for (let i = 0; i < ALL_POWERUP_TYPES.length; i++) {
    const k = ALL_POWERUP_TYPES[i];
    if (state.timers[k] > 0) {
      state.timers[k] = Math.max(0, state.timers[k] - safeDt);
    }
  }
}

export function hasPowerup(state: EntityPowerupState, type: PowerupType): boolean {
  return state.timers[type] > 0;
}

export function consumeShield(state: EntityPowerupState): boolean {
  if (state.timers.shield <= 0) return false;
  state.timers.shield = 0;
  state.shieldInvulnTimer = 1.5;
  return true;
}

export function getPowerupModifiers(state: EntityPowerupState): PlayerPowerupModifiers {
  const speedActive = state.timers.speed > 0;
  const jumpActive = state.timers.jump > 0;
  const invisActive = state.timers.invisibility > 0;
  return {
    speedMult: speedActive ? 1.35 : 1.0,
    jumpForceMult: jumpActive ? 1.35 : 1.0,
    staminaDrainMult: speedActive ? 0.0 : 1.0,
    silentFootsteps: invisActive,
    fallImmune: jumpActive,
  };
}

export function getActivePowerupHudItems(state: EntityPowerupState): ActivePowerupHudItem[] {
  const items: ActivePowerupHudItem[] = [];
  for (let i = 0; i < ALL_POWERUP_TYPES.length; i++) {
    const type = ALL_POWERUP_TYPES[i];
    const remaining = state.timers[type];
    if (remaining > 0.01) {
      items.push({
        type,
        remaining,
        duration: POWERUP_META[type].duration,
      });
    }
  }
  return items;
}

export function writeActivePowerupsToVisual(
  state: EntityPowerupState,
  target: Partial<Record<PowerupType, number>>,
): void {
  target.speed = state.timers.speed;
  target.jump = state.timers.jump;
  target.invisibility = state.timers.invisibility;
  target.radar = state.timers.radar;
  target.shield = state.timers.shield;
}

export function getPowerupSpotKey(
  x: number,
  y: number,
  z: number,
  buildingId?: string,
): string {
  if (buildingId) return `indoor:${buildingId}`;
  return `outdoor:${Math.round(x)},${Math.round(z)},${Math.round(y)}`;
}

interface PowerupSpawnCandidate {
  id: string;
  x: number;
  y: number;
  z: number;
  buildingId?: string;
}

/**
 * Generates well-distributed, reachable powerup spawn points across the map using
 * farthest-point sampling over dry, non-ladder NavNodes, and optionally includes
 * random reachable building interiors (buildings with at least one door).
 * Any location whose key is in `excludedSpotKeys` is skipped.
 */
export function generatePowerupSpawns(
  navGraph: NavigationGraph,
  avoidPoints: readonly THREE.Vector3[],
  enabledTypes: readonly PowerupType[],
  count: number,
  buildingDoors?: readonly BuildingDoorInfo[],
  excludedSpotKeys?: ReadonlySet<string>,
): PowerupPickup[] {
  if (count <= 0 || enabledTypes.length === 0) return [];
  const allNodes = navGraph.nodesArray;

  const halfSize = Math.floor(navGraph.worldSize / 2);
  const borderMargin = Math.max(3.0, Math.min(5.0, navGraph.worldSize * 0.1));
  const maxInterior = Math.max(2, halfSize - borderMargin);

  const reachable: NavNode[] = [];
  const interior: NavNode[] = [];

  if (allNodes && allNodes.length > 0) {
    for (let i = 0; i < allNodes.length; i++) {
      const n = allNodes[i];
      if (n.isWater) continue;
      if (n.id.includes('ladder')) continue;
      const edges = navGraph.edges.get(n.id);
      if (!edges || edges.length === 0) continue;
      if (n.y > 7.0 && !navGraph.findLadderForBuilding(n, 16.0)) continue;
      if (excludedSpotKeys?.has(getPowerupSpotKey(n.x, n.y, n.z))) continue;

      reachable.push(n);
      if (Math.abs(n.x) <= maxInterior && Math.abs(n.z) <= maxInterior) {
        interior.push(n);
      }
    }
  }

  // Build unique indoor candidates (one per building that has at least one door)
  const indoorCandidates: PowerupSpawnCandidate[] = [];
  if (buildingDoors && buildingDoors.length > 0) {
    const seenBuildings = new Set<string>();
    for (let i = 0; i < buildingDoors.length; i++) {
      const door = buildingDoors[i];
      if (seenBuildings.has(door.buildingId)) continue;
      seenBuildings.add(door.buildingId);
      const indoorY = Math.max(0, door.worldY - 1.0);
      if (excludedSpotKeys?.has(getPowerupSpotKey(door.insideX, indoorY, door.insideZ, door.buildingId))) {
        continue;
      }
      indoorCandidates.push({
        id: `indoor_${door.buildingId}`,
        x: door.insideX,
        y: indoorY,
        z: door.insideZ,
        buildingId: door.buildingId,
      });
    }
    // Shuffle indoor candidates so different buildings are chosen each match
    for (let i = indoorCandidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = indoorCandidates[i];
      indoorCandidates[i] = indoorCandidates[j];
      indoorCandidates[j] = tmp;
    }
  }

  const baseCandidates = interior.length >= count ? interior : reachable;
  if (baseCandidates.length === 0 && indoorCandidates.length === 0) return [];

  const minAvoidSq = 6.0 * 6.0;
  const filtered = baseCandidates.filter((n) => {
    for (let a = 0; a < avoidPoints.length; a++) {
      const p = avoidPoints[a];
      const dx = n.x - p.x;
      const dz = n.z - p.z;
      if (dx * dx + dz * dz < minAvoidSq) return false;
    }
    return true;
  });
  const pool = filtered.length >= count ? filtered : baseCandidates;

  const selected: PowerupSpawnCandidate[] = [];
  const minSepSq = Math.max(8.0, navGraph.worldSize * 0.2) ** 2;

  // Reserve a portion of spawns inside random reachable buildings (at least 1 when available)
  if (indoorCandidates.length > 0) {
    const indoorTarget = Math.min(
      indoorCandidates.length,
      Math.max(1, Math.floor(count * 0.35)),
    );
    for (let i = 0; i < indoorTarget && selected.length < count; i++) {
      selected.push(indoorCandidates[i]);
    }
  }

  if (selected.length === 0 && pool.length > 0) {
    selected.push(pool[Math.floor(Math.random() * pool.length)]);
  }

  while (selected.length < count && pool.length > 0) {
    let bestStrict: NavNode | null = null;
    let bestStrictScore = -1;
    let bestFallback: NavNode | null = null;
    let bestFallbackScore = -1;

    const step = pool.length > 320 ? Math.floor(pool.length / 320) : 1;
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

      const score = minDistSq * (0.9 + Math.random() * 0.2);
      if (minDistSq >= minSepSq && score > bestStrictScore) {
        bestStrictScore = score;
        bestStrict = cand;
      }
      if (score > bestFallbackScore) {
        bestFallbackScore = score;
        bestFallback = cand;
      }
    }

    const next = bestStrict ?? bestFallback;
    if (!next) break;
    selected.push(next);
  }

  // Shuffle enabled types so matches feel varied while guaranteeing even coverage
  const shuffledTypes = enabledTypes.slice();
  for (let i = shuffledTypes.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = shuffledTypes[i];
    shuffledTypes[i] = shuffledTypes[j];
    shuffledTypes[j] = tmp;
  }

  return selected.map((node, idx) => ({
    id: `powerup_${idx}_${node.id}`,
    type: shuffledTypes[idx % shuffledTypes.length],
    x: node.x,
    y: node.y,
    z: node.z,
    active: true,
    respawnTimer: 0,
    ...(node.buildingId ? { buildingId: node.buildingId } : {}),
  }));
}
