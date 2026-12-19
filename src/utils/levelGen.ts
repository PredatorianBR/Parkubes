import * as THREE from 'three';
import { VoxelObject, GameSettings, Position } from '../types';
import { worldToIndex, GRID_SCALE, PLAYER_HEIGHT, PLAYER_RADIUS, SpatialHashGrid } from './physics';
import {
  computeNormalizedBiomeShares,
  STRUCTURAL_BIOME_KEYS,
  StructuralBiomeKey,
} from './mapPresets';
import {
  AWNING_VALANCE_DROP,
  computeAwningWidthForDoor,
  computeAwningWorldYForOpeningTop,
  getDoorWorldDimensions,
  getDoorWorldTopY,
} from './doors';

export const MIN_WALKABLE_GAP = 2; // Clear >= 2.0m gap (> 2 * PLAYER_RADIUS = 1.6m)
export const MIN_RUIN_PILLAR_GAP = 3; // Match 3m street width around ruin pillars
export const BUSH_MIN_HEIGHT = 1.0; // Easily jumpable / vaultable low bush min height
export const BUSH_MAX_HEIGHT = 1.45; // Well below CLIMB_THRESHOLD (1.85) and jump apex (2.7)

export function computeBoxGap2D(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
): number {
  const gapX = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const gapZ = Math.max(0, a.minZ - b.maxZ, b.minZ - a.maxZ);
  return Math.hypot(gapX, gapZ);
}

function simplifyPolygonPoints(pts: [number, number][]): [number, number][] {
  if (pts.length <= 2) return pts;
  const result: [number, number][] = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i - 1 + pts.length) % pts.length];
    const curr = pts[i];
    const next = pts[(i + 1) % pts.length];

    const dx1 = curr[0] - prev[0];
    const dz1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0];
    const dz2 = next[1] - curr[1];

    const cross = dx1 * dz2 - dz1 * dx2;
    if (cross !== 0) {
      result.push(curr);
    }
  }
  return result;
}

export const getSpawnQuadrant = (x: number, z: number): 1 | 2 | 3 | 4 => {
  if (x >= 0 && z < 0) return 1;
  if (x < 0 && z < 0) return 2;
  if (x < 0 && z >= 0) return 3;
  return 4;
};

export const findSpawnPos = (
  size: number,
  halfSize: number,
  tGrid: number[][],
  collisionGrid: SpatialHashGrid,
  _wGrid: number[][],
  isWaterLogic: (lx: number, lz: number) => boolean,
  quadrant?: 1 | 2 | 3 | 4,
) => {
  const bestPos = new THREE.Vector3(0, 10, 0);
  let bestScore = -1;
  let foundAny = false;

  // Precompute exact Chebyshev distance to nearest obstacle or map edge in O(size^2)
  const MAX_CLEARANCE = 25;
  const clearance = new Uint8Array(size * size);
  for (let x = 0; x < size; x++) {
    const rowOff = x * size;
    const edgeX = Math.min(x + 1, size - x);
    for (let z = 0; z < size; z++) {
      if (tGrid[x][z] !== 0) {
        clearance[rowOff + z] = 0;
      } else {
        const edgeDist = Math.min(edgeX, z + 1, size - z);
        clearance[rowOff + z] = edgeDist < MAX_CLEARANCE ? edgeDist : MAX_CLEARANCE;
      }
    }
  }
  // Forward pass (top-left -> bottom-right)
  for (let x = 0; x < size; x++) {
    const rowOff = x * size;
    const prevRowOff = (x - 1) * size;
    for (let z = 0; z < size; z++) {
      let cur = clearance[rowOff + z];
      if (cur === 0) continue;
      if (x > 0) {
        const v = clearance[prevRowOff + z] + 1;
        if (v < cur) cur = v;
        if (z > 0) {
          const vd = clearance[prevRowOff + z - 1] + 1;
          if (vd < cur) cur = vd;
        }
        if (z + 1 < size) {
          const vd2 = clearance[prevRowOff + z + 1] + 1;
          if (vd2 < cur) cur = vd2;
        }
      }
      if (z > 0) {
        const vl = clearance[rowOff + z - 1] + 1;
        if (vl < cur) cur = vl;
      }
      clearance[rowOff + z] = cur;
    }
  }
  // Backward pass (bottom-right -> top-left)
  for (let x = size - 1; x >= 0; x--) {
    const rowOff = x * size;
    const nextRowOff = (x + 1) * size;
    for (let z = size - 1; z >= 0; z--) {
      let cur = clearance[rowOff + z];
      if (cur === 0) continue;
      if (x + 1 < size) {
        const v = clearance[nextRowOff + z] + 1;
        if (v < cur) cur = v;
        if (z + 1 < size) {
          const vd = clearance[nextRowOff + z + 1] + 1;
          if (vd < cur) cur = vd;
        }
        if (z > 0) {
          const vd2 = clearance[nextRowOff + z - 1] + 1;
          if (vd2 < cur) cur = vd2;
        }
      }
      if (z + 1 < size) {
        const vr = clearance[rowOff + z + 1] + 1;
        if (vr < cur) cur = vr;
      }
      clearance[rowOff + z] = cur;
    }
  }

  // Scale padding proportionally so small maps (e.g. size=20 or 30) never produce inverted ranges
  const safePadding = Math.min(10, Math.max(2, Math.floor(size * 0.15)));
  const centerMargin = Math.min(8, Math.max(1, Math.floor(size * 0.12)));
  let minX = safePadding;
  let maxX = size - safePadding;
  let minZ = safePadding;
  let maxZ = size - safePadding;

  if (quadrant === 1) {
    minX = halfSize + centerMargin;
    maxZ = halfSize - centerMargin;
  } else if (quadrant === 2) {
    maxX = halfSize - centerMargin;
    maxZ = halfSize - centerMargin;
  } else if (quadrant === 3) {
    maxX = halfSize - centerMargin;
    minZ = halfSize + centerMargin;
  } else if (quadrant === 4) {
    minX = halfSize + centerMargin;
    minZ = halfSize + centerMargin;
  }

  minX = Math.max(1, Math.min(size - 2, minX));
  maxX = Math.max(minX + 1, Math.min(size - 1, maxX));
  minZ = Math.max(1, Math.min(size - 2, minZ));
  maxZ = Math.max(minZ + 1, Math.min(size - 1, maxZ));

  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  for (let k = 0; k < 1000; k++) {
    const rx = Math.floor(Math.random() * spanX) + minX;
    const rz = Math.floor(Math.random() * spanZ) + minZ;

    // Check if it's street (0) and not water
    const logicX = rx - halfSize;
    const logicZ = rz - halfSize;
    if (quadrant && getSpawnQuadrant(logicX, logicZ) !== quadrant) continue;

    if (tGrid[rx][rz] === 0 && !isWaterLogic(logicX, logicZ)) {
      // Zero-allocation query for highest collision top at this position
      const highestTop = collisionGrid.getHighestTopBelow(logicX, logicZ, Infinity);
      const maxH = highestTop === -Infinity ? 0 : Math.max(0, highestTop);
      if (maxH < 2.0 && !collisionGrid.isBlocked(logicX, maxH, logicZ, PLAYER_RADIUS)) {
        const distFromCenter = Math.hypot(logicX, logicZ);
        const distBonus = (distFromCenter / halfSize) * 15.0; // Stronger bonus for being far from center
        const score = clearance[rx * size + rz] + distBonus;
        if (score > bestScore) {
          bestScore = score;
          // Ao nível do chão
          bestPos.set(logicX, maxH, logicZ);
          foundAny = true;
        }
      }
    }
  }

  if (foundAny) return bestPos;

  // Deterministic exhaustive scan strictly within the requested quadrant:
  // first prefer any street cell without water, then any non-water cell in that quadrant.
  if (quadrant) {
    const qMinX = quadrant === 1 || quadrant === 4 ? halfSize : 1;
    const qMaxX = quadrant === 1 || quadrant === 4 ? size - 1 : halfSize;
    const qMinZ = quadrant === 3 || quadrant === 4 ? halfSize : 1;
    const qMaxZ = quadrant === 3 || quadrant === 4 ? size - 1 : halfSize;

    let bestFallbackStreet: THREE.Vector3 | null = null;
    let bestFallbackStreetScore = -1;
    let bestFallbackAny: THREE.Vector3 | null = null;
    let bestFallbackAnyDist = -1;

    for (let rx = qMinX; rx < qMaxX; rx++) {
      const logicX = rx - halfSize;
      for (let rz = qMinZ; rz < qMaxZ; rz++) {
        const logicZ = rz - halfSize;
        if (getSpawnQuadrant(logicX, logicZ) !== quadrant) continue;
        if (isWaterLogic(logicX, logicZ)) continue;

        const dist = Math.hypot(logicX, logicZ);
        if (tGrid[rx][rz] === 0) {
          const highestTop = collisionGrid.getHighestTopBelow(logicX, logicZ, Infinity);
          const maxH = highestTop === -Infinity ? 0 : Math.max(0, highestTop);
          const blockedPenalty = collisionGrid.isBlocked(logicX, maxH, logicZ, PLAYER_RADIUS)
            ? -25
            : 0;
          const score =
            clearance[rx * size + rz] + (dist / Math.max(1, halfSize)) * 10.0 + blockedPenalty;
          if (score > bestFallbackStreetScore) {
            bestFallbackStreetScore = score;
            bestFallbackStreet = new THREE.Vector3(logicX, maxH, logicZ);
          }
        } else if (
          dist > bestFallbackAnyDist &&
          !collisionGrid.isBlocked(logicX, 0, logicZ, PLAYER_RADIUS)
        ) {
          bestFallbackAnyDist = dist;
          bestFallbackAny = new THREE.Vector3(logicX, 0, logicZ);
        }
      }
    }

    if (bestFallbackStreet) return bestFallbackStreet;
    if (bestFallbackAny) return bestFallbackAny;

    // Last-resort guaranteed point inside the requested quadrant
    const qOffset = Math.max(2, Math.floor(halfSize * 0.5));
    const qx = quadrant === 1 || quadrant === 4 ? qOffset : -qOffset;
    const qz = quadrant === 3 || quadrant === 4 ? qOffset : -qOffset;
    return new THREE.Vector3(qx, 0, qz);
  }

  // Ultimate fallback if no quadrant was requested and map is completely filled
  bestPos.set(0, 0, 0);
  return bestPos;
};

export const generateCityLevel = (
  pSpawn: THREE.Vector2,
  settings: GameSettings,
  mapId: number, // ID unique to this match generation
) => {
  // --- LOCAL SCOPED VARIABLES (Reset every function call) ---
  const objects: VoxelObject[] = [];

  const currentArea: Record<StructuralBiomeKey, number> = {
    farm: 0,
    ruins: 0,
    bushes: 0,
    house: 0,
    shop: 0,
    factory: 0,
    highrise: 0,
  };

  const size = settings.worldSize;
  const halfSize = Math.floor(size / 2);

  // Grids (Scaled Up for Physics Precision)
  const gridSize = size * GRID_SCALE;
  const collisionGrid = new SpatialHashGrid(size); // 3D Collision Boxes
  const bGrid: number[][] = Array(gridSize)
    .fill(null)
    .map(() => Array(gridSize).fill(0)); // Bridge Grid
  const wGrid: number[][] = Array(gridSize)
    .fill(null)
    .map(() => Array(gridSize).fill(0)); // Water Grid
  const sGrid: number[][] = Array(gridSize)
    .fill(null)
    .map(() => Array(gridSize).fill(0)); // Surface Grid (0: Grass, 1: Water, 2: Street, 3: Hard)

  // Type Grid remains Logic Resolution (1x1) for building placement logic
  const tGrid: number[][] = Array(size)
    .fill(null)
    .map(() => Array(size).fill(0));

  // Tracking Sets
  const globalColumnOccupied = new Set<string>();
  const chimneyProtrusionTiles = new Set<string>();
  const fenceLocations = new Set<string>();

  const baseStreetWidth = 3; // Minimum street width requested by user
  const minBlockSize = 6; // Allow tiny 6x6 filler blocks
  const maxBlockSize = 18;

  const uid = (prefix: string) => `${prefix}_m${mapId}`;

  const colors = {
    house: ['#f8fafc', '#fef3c7', '#ffedd5', '#fee2e2', '#e0f2fe', '#dcfce7', '#f3e8ff'],
    shop: ['#fef3c7', '#fde68a', '#fed7aa', '#fecdd3', '#ddd6fe', '#bfdbfe', '#bbf7d0', '#f5f5f4'],
    brick: '#7f1d1d',
    highrise: ['#cbd5e1', '#94a3b8', '#64748b', '#e2e8f0', '#b8c7d9'],
    factory: ['#334155', '#1e293b', '#3f3f46', '#27272a', '#44403c'],
    ruin: '#78716c',
    bush: ['#15803d', '#166534', '#14532d', '#1d6f3c'],
    acIndustrial: '#475569',
    acResidential: '#e2e8f0',
    chimneyResidential: '#7f1d1d',
    chimneyIndustrial: '#94a3b8',
    fenceWood: '#d4a373',
  };

  // Helper to check water presence at logic coordinate
  const isWaterLogic = (lx: number, lz: number) => {
    if (lx < -halfSize || lx >= halfSize || lz < -halfSize || lz >= halfSize) return false;
    const startX = worldToIndex(lx, halfSize, size);
    const startZ = worldToIndex(lz, halfSize, size);
    if (startX >= 0 && startX < gridSize && startZ >= 0 && startZ < gridSize) {
      return wGrid[startX][startZ] === 1;
    }
    return false;
  };

  // --- RIVER GENERATION ---
  let riverOrientation = -1;
  const hasRiver = settings.riverWidth >= 1 && Math.random() > 0.01;
  if (hasRiver) {
    // 0: North, 1: East, 2: South, 3: West
    const startEdge = Math.floor(Math.random() * 4);
    // FORCE target to be the opposite side to ensure it crosses the map
    const endEdge = (startEdge + 2) % 4;

    let cx = 0;
    let cz = 0;

    // Set Start Position exactly on the edge
    if (startEdge === 0) {
      cx = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
      cz = -halfSize;
    } else if (startEdge === 1) {
      cx = halfSize;
      cz = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
    } else if (startEdge === 2) {
      cx = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
      cz = halfSize;
    } else {
      cx = -halfSize;
      cz = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
    }

    // Set Target Position on the Opposite Edge
    let tx = 0;
    let tz = 0;
    if (endEdge === 0) {
      tx = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
      tz = -halfSize - 2;
    } else if (endEdge === 1) {
      tx = halfSize + 2;
      tz = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
    } else if (endEdge === 2) {
      tx = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
      tz = halfSize + 2;
    } else {
      tx = -halfSize - 2;
      tz = Math.floor(Math.random() * (size - 14)) + 7 - halfSize;
    }

    riverOrientation = startEdge;

    // Width: setting is the maximum, minimum is max - 2 (but at least 1)
    const maxWidth = settings.riverWidth;
    const minWidth = Math.max(1, maxWidth - 2);

    // Walk from Start to Finish
    const maxSteps = size * 4;
    for (let i = 0; i < maxSteps; i++) {
      // A nascente do rio sempre deve ser o mais grosso que aquele rio puder (USER REQUEST)
      const width =
        i < 8 ? maxWidth : minWidth + Math.floor(Math.random() * (maxWidth - minWidth + 1));
      const rWidth = Math.round(width / 2);

      for (let wx = -rWidth; wx < rWidth; wx++) {
        for (let wz = -rWidth; wz < rWidth; wz++) {
          const logicX = Math.floor(cx + wx);
          const logicZ = Math.floor(cz + wz);
          const startX = worldToIndex(logicX, halfSize, size);
          const startZ = worldToIndex(logicZ, halfSize, size);

          for (let sx = 0; sx < GRID_SCALE; sx++) {
            for (let sz = 0; sz < GRID_SCALE; sz++) {
              const hx = startX + sx;
              const hz = startZ + sz;
              if (hx >= 0 && hx < gridSize && hz >= 0 && hz < gridSize) {
                wGrid[hx][hz] = 1;
              }
            }
          }
        }
      }

      // Move towards target
      const dx = Math.sign(tx - cx);
      const dz = Math.sign(tz - cz);

      // Controlled movement to target with small random curves
      if (riverOrientation % 2 === 0) {
        // N-S flow (North-South or South-North)
        cz += dz;
        if (Math.random() > 0.7) cx += Math.random() > 0.5 ? 1 : -1;
        else if (Math.abs(tx - cx) > 1) cx += dx * 0.5;
      } else {
        // E-W flow (East-West or West-East)
        cx += dx;
        if (Math.random() > 0.7) cz += Math.random() > 0.5 ? 1 : -1;
        else if (Math.abs(tz - cz) > 1) cz += dz * 0.5;
      }

      // Stop if reached the target edge
      if (endEdge === 0 && cz <= tz) break;
      if (endEdge === 1 && cx >= tx) break;
      if (endEdge === 2 && cz >= tz) break;
      if (endEdge === 3 && cx <= tx) break;
      if (Math.abs(cx) > halfSize + 10 || Math.abs(cz) > halfSize + 10) break;
    }
  }

  // --- CALCULATE VALID AREA (excluding edges and water) ---
  let totalValidArea = 0;
  for (let lx = -halfSize + 2; lx < halfSize - 2; lx++) {
    for (let lz = -halfSize + 2; lz < halfSize - 2; lz++) {
      if (!isWaterLogic(lx, lz)) {
        totalValidArea++;
      }
    }
  }

  // --- NORMALIZED TARGET AREAS & SOFT DISTRICT ANCHORS ---
  const { shares, effectiveCoveragePct } = computeNormalizedBiomeShares(settings.ratios);
  const maxBuildableArea = (effectiveCoveragePct / 100) * totalValidArea;
  const targetAreas: Record<StructuralBiomeKey, number> = {
    farm: (shares.farm / 100) * maxBuildableArea,
    ruins: (shares.ruins / 100) * maxBuildableArea,
    bushes: (shares.bushes / 100) * maxBuildableArea,
    house: (shares.house / 100) * maxBuildableArea,
    shop: (shares.shop / 100) * maxBuildableArea,
    factory: (shares.factory / 100) * maxBuildableArea,
    highrise: (shares.highrise / 100) * maxBuildableArea,
  };

  // Pick subtle spatial focal points so neighborhoods feel organic without clumping into one corner
  const anchorRadius = Math.max(4, halfSize * 0.45);
  const baseAngle = Math.random() * Math.PI * 2;
  const districtAnchors: Record<StructuralBiomeKey, { x: number; z: number }> = {
    highrise: {
      x: Math.cos(baseAngle) * anchorRadius * 0.45,
      z: Math.sin(baseAngle) * anchorRadius * 0.45,
    },
    house: {
      x: Math.cos(baseAngle + 1.1) * anchorRadius * 0.7,
      z: Math.sin(baseAngle + 1.1) * anchorRadius * 0.7,
    },
    shop: {
      x: Math.cos(baseAngle + 0.55) * anchorRadius * 0.52,
      z: Math.sin(baseAngle + 0.55) * anchorRadius * 0.52,
    },
    factory: {
      x: Math.cos(baseAngle + Math.PI) * anchorRadius * 0.85,
      z: Math.sin(baseAngle + Math.PI) * anchorRadius * 0.85,
    },
    farm: {
      x: Math.cos(baseAngle - 1.4) * anchorRadius * 1.05,
      z: Math.sin(baseAngle - 1.4) * anchorRadius * 1.05,
    },
    ruins: {
      x: Math.cos(baseAngle + 2.3) * anchorRadius * 0.95,
      z: Math.sin(baseAngle + 2.3) * anchorRadius * 0.95,
    },
    bushes: {
      x: Math.cos(baseAngle - 0.5) * anchorRadius * 0.85,
      z: Math.sin(baseAngle - 0.5) * anchorRadius * 0.85,
    },
  };

  // Helper: score how well a plot size & location matches a biome type
  const computePlotAffinity = (
    t: StructuralBiomeKey,
    bx: number,
    bz: number,
    bw: number,
    bd: number,
  ): number => {
    const area = bw * bd;
    const minDim = Math.min(bw, bd);
    let sizeFit = 1.0;

    if (t === 'highrise') {
      sizeFit = minDim >= 8 ? 1.45 : minDim >= 6 ? 0.85 : 0.3;
    } else if (t === 'factory') {
      sizeFit = area >= 72 && minDim >= 8 ? 1.45 : minDim >= 6 ? 0.95 : 0.35;
    } else if (t === 'house') {
      sizeFit = area <= 130 ? 1.35 : 0.85;
    } else if (t === 'shop') {
      sizeFit = area <= 120 && minDim >= 6 ? 1.4 : 0.85;
    } else if (t === 'farm') {
      // Farms shine on >= 6x6 plots where wheat interiors are generous and playable
      sizeFit = minDim >= 6 && area >= 48 ? 1.55 : minDim >= 5 ? 1.0 : 0.45;
    } else if (t === 'ruins') {
      sizeFit = area <= 120 ? 1.35 : 0.75;
    } else if (t === 'bushes') {
      sizeFit = area <= 130 ? 1.35 : 0.8;
    }

    const plotCx = bx + bw * 0.5;
    const plotCz = bz + bd * 0.5;
    const anchor = districtAnchors[t];
    const dist = Math.hypot(plotCx - anchor.x, plotCz - anchor.z);
    const normDist = Math.min(1.5, dist / Math.max(8, size * 0.65));
    // Soft zoning bonus: 1.45x near district center, 0.75x far away (never excludes distant plots)
    const districtFit = 1.45 - normDist * 0.45;

    return sizeFit * districtFit;
  };

  // --- PLACE BUILDING ---
  const placeBuilding = (
    bx: number,
    bz: number,
    bw: number,
    bd: number,
    forcedType?: StructuralBiomeKey,
    categoryFilter?: 'farm' | 'building' | 'ruins' | 'bushes',
  ): (() => void) | null => {
    let candidateTypes: StructuralBiomeKey[];

    if (forcedType) {
      candidateTypes = [forcedType];
    } else {
      const eligibleTargets = STRUCTURAL_BIOME_KEYS.filter(
        (t) => targetAreas[t] > 0 && currentArea[t] < targetAreas[t],
      );

      let eligibleTypes: StructuralBiomeKey[];
      if (categoryFilter === 'farm') {
        eligibleTypes = eligibleTargets.filter((t) => t === 'farm');
      } else if (categoryFilter === 'building') {
        eligibleTypes = eligibleTargets.filter(
          (t) => t === 'house' || t === 'shop' || t === 'factory' || t === 'highrise',
        );
      } else if (categoryFilter === 'ruins') {
        eligibleTypes = eligibleTargets.filter((t) => t === 'ruins');
      } else if (categoryFilter === 'bushes') {
        eligibleTypes = eligibleTargets.filter((t) => t === 'bushes');
      } else {
        eligibleTypes = [...eligibleTargets];
      }

      if (eligibleTypes.length === 0) return null;

      // Rank eligible types by remaining quota deficit * plot/district affinity * organic jitter
      const scored = eligibleTypes.map((t) => {
        const deficitRatio = Math.max(
          0.05,
          (targetAreas[t] - currentArea[t]) / Math.max(1, targetAreas[t]),
        );
        const affinity = computePlotAffinity(t, bx, bz, bw, bd);
        const jitter = 0.78 + Math.random() * 0.44;
        return { t, score: deficitRatio * affinity * jitter };
      });
      scored.sort((a, b) => b.score - a.score);
      candidateTypes = scored.map((s) => s.t);
    }

    const typeIdMap: Record<StructuralBiomeKey, number> = {
      house: 1,
      factory: 2,
      highrise: 3,
      farm: 4,
      ruins: 5,
      bushes: 6,
      shop: 7,
    };

    const tryPlaceType = (selectedType: StructuralBiomeKey): (() => void) | null => {
      const typeId = typeIdMap[selectedType];

      if (selectedType === 'farm') {
        // Enforce minimum width/depth of 4 voxels when possible (3 absolute minimum) for playable wheat interiors
        if (bw < 3 || bd < 3) return null;

        // Check gap rule for farm (treated as construction)
        for (let i = -2; i < bw + 2; i++) {
          for (let j = -2; j < bd + 2; j++) {
            const tx = bx + i + halfSize;
            const tz = bz + j + halfSize;

            if (isWaterLogic(bx + i, bz + j)) return null; // 2 voxels distance from river

            if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
              const nType = tGrid[tx][tz];
              if (nType !== 0 && nType !== 4) {
                const nearX = i < 0 ? -i : i >= bw ? i - bw + 1 : 0;
                const nearZ = j < 0 ? -j : j >= bd ? j - bd + 1 : 0;
                if (nearX < baseStreetWidth && nearZ < baseStreetWidth) return null;
              }
            }
          }
        }

        let minLX = bw,
          maxLX = -1,
          minLZ = bd,
          maxLZ = -1;
        let possibleCount = 0;
        for (let i = 0; i < bw; i++) {
          for (let j = 0; j < bd; j++) {
            if (!isWaterLogic(bx + i, bz + j)) {
              possibleCount++;
              if (i < minLX) minLX = i;
              if (i > maxLX) maxLX = i;
              if (j < minLZ) minLZ = j;
              if (j > maxLZ) maxLZ = j;
            }
          }
        }

        const landW = maxLX - minLX + 1;
        const landD = maxLZ - minLZ + 1;
        if (landW < 3 || landD < 3 || possibleCount < 9) return null;
        let placedCount = 0;
        for (let i = 0; i < bw; i++) {
          for (let j = 0; j < bd; j++) {
            const logicX = bx + i;
            const logicZ = bz + j;
            const tx = logicX + halfSize;
            const tz = logicZ + halfSize;
            if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
              if (!isWaterLogic(logicX, logicZ)) {
                tGrid[tx][tz] = 4; // Mark as Farm
                placedCount++;
              }
            }
          }
        }
        currentArea.farm += placedCount;
        return () => {};
      }

      if (selectedType === 'ruins') {
        const numRuins = Math.max(2, Math.min(8, Math.floor((bw * bd) / 8)));
        const ruinItems: { rx: number; rz: number; h: number }[] = [];

        for (let i = 0; i < numRuins * 6 && ruinItems.length < numRuins; i++) {
          const rx = bx + Math.floor(Math.random() * Math.max(1, bw - 1));
          const rz = bz + Math.floor(Math.random() * Math.max(1, bd - 1));

          let canPlace = true;
          const ruinStructGap = MIN_RUIN_PILLAR_GAP; // Match 3m street width around every ruin pillar
          const ruinWaterGap = MIN_WALKABLE_GAP; // Clean 2-tile walkway from water
          for (let dx = -ruinStructGap; dx < 2 + ruinStructGap; dx++) {
            for (let dz = -ruinStructGap; dz < 2 + ruinStructGap; dz++) {
              const checkX = rx + dx;
              const checkZ = rz + dz;

              if (
                dx >= -ruinWaterGap &&
                dx < 2 + ruinWaterGap &&
                dz >= -ruinWaterGap &&
                dz < 2 + ruinWaterGap &&
                isWaterLogic(checkX, checkZ)
              ) {
                canPlace = false;
                break;
              }

              const tx = checkX + halfSize;
              const tz = checkZ + halfSize;
              if (
                dx >= 0 &&
                dx < 2 &&
                dz >= 0 &&
                dz < 2 &&
                (tx < MIN_WALKABLE_GAP ||
                  tx >= size - MIN_WALKABLE_GAP ||
                  tz < MIN_WALKABLE_GAP ||
                  tz >= size - MIN_WALKABLE_GAP)
              ) {
                canPlace = false;
                break;
              }
              if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
                if (tGrid[tx][tz] !== 0) {
                  canPlace = false;
                  break;
                }
              }
            }
            if (!canPlace) break;
          }

          if (canPlace && !isWaterLogic(rx, rz) && !isWaterLogic(rx + 1, rz + 1)) {
            for (let dx = 0; dx < 2; dx++) {
              for (let dz = 0; dz < 2; dz++) {
                const tx = rx + dx + halfSize;
                const tz = rz + dz + halfSize;
                tGrid[tx][tz] = 5; // Mark as ruin
                currentArea.ruins++;
              }
            }
            const h = 1.2 + Math.random() * 2.6;
            ruinItems.push({ rx, rz, h });
          }
        }
        if (ruinItems.length === 0) return null;
        return () => {
          ruinItems.forEach((item) => {
            objects.push({
              id: uid(`ruin-${item.rx}-${item.rz}`),
              position: [item.rx + 1, item.h / 2, item.rz + 1],
              scale: [2, item.h, 2],
              color: colors.ruin,
              type: 'ruin',
            });
          });
        };
      }

      if (selectedType === 'bushes') {
        const numBushes = Math.max(3, Math.min(10, Math.floor((bw * bd) / 7)));
        const bushItems: {
          rx: number;
          rz: number;
          w: number;
          h: number;
          d: number;
          color: string;
        }[] = [];

        for (let i = 0; i < numBushes * 6 && bushItems.length < numBushes; i++) {
          const rx = bx + Math.floor(Math.random() * Math.max(1, bw - 1));
          const rz = bz + Math.floor(Math.random() * Math.max(1, bd - 1));

          let canPlace = true;
          const bushGap = MIN_WALKABLE_GAP;
          for (let dx = -bushGap; dx < 2 + bushGap; dx++) {
            for (let dz = -bushGap; dz < 2 + bushGap; dz++) {
              const checkX = rx + dx;
              const checkZ = rz + dz;

              if (isWaterLogic(checkX, checkZ)) {
                canPlace = false;
                break;
              }

              const tx = checkX + halfSize;
              const tz = checkZ + halfSize;
              if (
                dx >= 0 &&
                dx < 2 &&
                dz >= 0 &&
                dz < 2 &&
                (tx < MIN_WALKABLE_GAP ||
                  tx >= size - MIN_WALKABLE_GAP ||
                  tz < MIN_WALKABLE_GAP ||
                  tz >= size - MIN_WALKABLE_GAP)
              ) {
                canPlace = false;
                break;
              }
              if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
                if (tGrid[tx][tz] !== 0) {
                  canPlace = false;
                  break;
                }
              }
            }
            if (!canPlace) break;
          }

          if (canPlace && !isWaterLogic(rx, rz) && !isWaterLogic(rx + 1, rz + 1)) {
            for (let dx = 0; dx < 2; dx++) {
              for (let dz = 0; dz < 2; dz++) {
                const tx = rx + dx + halfSize;
                const tz = rz + dz + halfSize;
                tGrid[tx][tz] = 6; // Mark as bush
                currentArea.bushes++;
              }
            }
            const w = 1.35 + Math.random() * 0.4;
            const d = 1.35 + Math.random() * 0.4;
            const h = BUSH_MIN_HEIGHT + Math.random() * (BUSH_MAX_HEIGHT - BUSH_MIN_HEIGHT);
            bushItems.push({
              rx,
              rz,
              w,
              h,
              d,
              color: colors.bush[Math.floor(Math.random() * colors.bush.length)],
            });
          }
        }
        if (bushItems.length === 0) return null;
        return () => {
          bushItems.forEach((item) => {
            objects.push({
              id: uid(`bush-${item.rx}-${item.rz}`),
              position: [item.rx + 1, item.h / 2, item.rz + 1],
              scale: [item.w, item.h, item.d],
              color: item.color,
              type: 'bush',
            });
          });
        };
      }

      let type: 'house' | 'shop' | 'highrise' | 'factory' = 'house';
      if (selectedType === 'factory') {
        type = 'factory';
      } else if (selectedType === 'house') {
        type = 'house';
      } else if (selectedType === 'shop') {
        type = 'shop';
      } else if (selectedType === 'highrise') {
        type = 'highrise';
      }

      const availW = bw;
      const availD = bd;

      let fillW = Math.floor(availW);
      let fillD = Math.floor(availD);

      // Factories will now dynamically fit the plot size without requiring a 10x10 minimum space.

      if (fillW % 2 !== 0) fillW -= 1;
      if (fillD % 2 !== 0) fillD -= 1;

      if (fillW < 6 || fillD < 6) return null;

      const alignX = Math.random();
      const alignZ = Math.random();

      let startX = bx;
      if (alignX < 0.3) startX = bx;
      else if (alignX > 0.7) startX = bx + (bw - fillW);
      else startX = bx + Math.floor((bw - fillW) / 2);

      let startZ = bz;
      if (alignZ < 0.3) startZ = bz;
      else if (alignZ > 0.7) startZ = bz + (bd - fillD);
      else startZ = bz + Math.floor((bd - fillD) / 2);

      // Gap check for buildings (including same-type neighbors so no narrow <2m traps appear)
      for (let ix = -MIN_WALKABLE_GAP; ix < fillW + MIN_WALKABLE_GAP; ix++) {
        for (let jz = -MIN_WALKABLE_GAP; jz < fillD + MIN_WALKABLE_GAP; jz++) {
          const tx = startX + ix + halfSize;
          const tz = startZ + jz + halfSize;

          if (isWaterLogic(startX + ix, startZ + jz)) return null;

          if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
            const nType = tGrid[tx][tz];
            if (nType !== 0) {
              return null;
            }
          }
        }
      }

      for (let i = 0; i < fillW; i++) {
        for (let j = 0; j < fillD; j++) {
          const lx = startX + i;
          const lz = startZ + j;
          const tx = lx + halfSize;
          const tz = lz + halfSize;

          if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
            if (isWaterLogic(lx, lz) || tGrid[tx][tz] !== 0) return null;
          }
        }
      }

      const floorH = PLAYER_HEIGHT * 1.5; // One floor = 1.5 characters
      let height = floorH;
      if (type === 'house') {
        height = (Math.floor(Math.random() * 2) + 1) * floorH; // 1-2 floors
      } else if (type === 'shop') {
        height = floorH; // Commercial shops are always single-story
      } else if (type === 'factory') {
        height = (Math.floor(Math.random() * 3) + 1) * floorH; // 1-3 floors
      } else {
        // Highrise: 2-3 floors
        height = (Math.floor(Math.random() * 2) + 2) * floorH;
        if (height > 3 * floorH && (fillW < 4 || fillD < 4)) height = 3 * floorH;
      }

      let mask = Array(fillW)
        .fill(null)
        .map(() => Array(fillD).fill(true));

      const shouldApplyCut =
        type === 'shop'
          ? fillW >= 8 && fillD >= 8 && Math.random() > 0.72
          : fillW >= 6 && fillD >= 6 && Math.random() > 0.3;

      if (shouldApplyCut) {
        const numCuts = Math.floor(Math.random() * 3) + 1;
        const tempMask = mask.map((row) => [...row]);
        for (let c = 0; c < numCuts; c++) {
          let cutW = Math.max(2, Math.floor(fillW * (0.2 + Math.random() * 0.3)));
          let cutD = Math.max(2, Math.floor(fillD * (0.2 + Math.random() * 0.3)));
          if (cutW % 2 !== 0) cutW -= 1;
          if (cutD % 2 !== 0) cutD -= 1;
          if (cutW < 2) cutW = 2;
          if (cutD < 2) cutD = 2;

          const edge = Math.floor(Math.random() * 4);
          let sx = 0,
            sz = 0;
          if (edge === 0) {
            sx = fillW - cutW;
            sz = fillD - cutD;
          } else if (edge === 1) {
            sx = fillW - cutW;
            sz = 0;
          } else if (edge === 2) {
            sx = 0;
            sz = 0;
          } else if (edge === 3) {
            sx = 0;
            sz = fillD - cutD;
          }

          for (let i = 0; i < cutW; i++) {
            for (let j = 0; j < cutD; j++) {
              if (sx + i >= 0 && sx + i < fillW && sz + j >= 0 && sz + j < fillD) {
                tempMask[sx + i][sz + j] = false;
              }
            }
          }
        }

        let trueCount = 0;
        let startNode: [number, number] | null = null;
        for (let i = 0; i < fillW; i++) {
          for (let j = 0; j < fillD; j++) {
            if (tempMask[i][j]) {
              trueCount++;
              if (!startNode) startNode = [i, j];
            }
          }
        }

        let hasPinch = false;
        for (let i = 0; i < fillW - 1; i++) {
          for (let j = 0; j < fillD - 1; j++) {
            const a = tempMask[i][j];
            const b = tempMask[i + 1][j];
            const c = tempMask[i][j + 1];
            const d = tempMask[i + 1][j + 1];
            if ((a && d && !b && !c) || (!a && !d && b && c)) {
              hasPinch = true;
              break;
            }
          }
        }

        if (startNode && trueCount >= 9 && !hasPinch) {
          let visitedNodes = 0;
          const queue = [startNode];
          const visited = Array(fillW)
            .fill(null)
            .map(() => Array(fillD).fill(false));
          visited[startNode[0]][startNode[1]] = true;

          while (queue.length > 0) {
            const [cx, cz] = queue.shift()!;
            visitedNodes++;
            const neighbors = [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ];
            for (const [dx, dz] of neighbors) {
              const nx = cx + dx;
              const nz = cz + dz;
              if (
                nx >= 0 &&
                nx < fillW &&
                nz >= 0 &&
                nz < fillD &&
                tempMask[nx][nz] &&
                !visited[nx][nz]
              ) {
                visited[nx][nz] = true;
                queue.push([nx, nz]);
              }
            }
          }
          if (visitedNodes === trueCount) {
            mask = tempMask;
          }
        }
      }

      const outlineEdges = new Map<string, [number, number]>();
      const addEdge = (x1: number, z1: number, x2: number, z2: number) => {
        outlineEdges.set(`${x1},${z1}`, [x2, z2]);
      };
      for (let x = 0; x < fillW; x++) {
        for (let z = 0; z < fillD; z++) {
          if (mask[x][z]) {
            if (z === 0 || !mask[x][z - 1]) addEdge(x, z, x + 1, z);
            if (x === fillW - 1 || !mask[x + 1][z]) addEdge(x + 1, z, x + 1, z + 1);
            if (z === fillD - 1 || !mask[x][z + 1]) addEdge(x + 1, z + 1, x, z + 1);
            if (x === 0 || !mask[x - 1][z]) addEdge(x, z + 1, x, z);
          }
        }
      }

      const points: [number, number][] = [];
      if (outlineEdges.size > 0) {
        const startKey = outlineEdges.keys().next().value;
        let currentKey = startKey;
        while (true) {
          const [x, z] = currentKey.split(',').map(Number);
          points.push([x, z]);
          const nextNode = outlineEdges.get(currentKey);
          if (!nextNode) break;
          currentKey = `${nextNode[0]},${nextNode[1]}`;
          if (currentKey === startKey) break;
        }
      }

      const variant = Math.floor(Math.random() * 4);
      const buildingId = uid(`bldg-${bx}-${bz}`);

      const cx = startX + fillW / 2;
      const cz = startZ + fillD / 2;
      const objType = type === 'house' ? 'box' : type;

      let baseColor = colors.house[0];
      if (type === 'house')
        baseColor = colors.house[Math.floor(Math.random() * colors.house.length)];
      if (type === 'shop') baseColor = colors.shop[Math.floor(Math.random() * colors.shop.length)];
      if (type === 'highrise')
        baseColor = colors.highrise[Math.floor(Math.random() * colors.highrise.length)];
      if (type === 'factory')
        baseColor = colors.factory[Math.floor(Math.random() * colors.factory.length)];

      const assignedWindows: {
        pos: Position;
        rot: [number, number, number];
        flowerBox?: { color: string; accentColor: string };
      }[] = [];
      const FLOWER_PAIRS: readonly [string, string][] = [
        ['#f43f5e', '#facc15'],
        ['#ec4899', '#fde047'],
        ['#fb923c', '#fef08a'],
        ['#a855f7', '#f472b6'],
        ['#38bdf8', '#facc15'],
      ];
      const pickWindowFlowerBox = (): { color: string; accentColor: string } | undefined => {
        const chance = type === 'house' ? 0.55 : type === 'highrise' ? 0.25 : 0;
        if (chance <= 0 || Math.random() >= chance) return undefined;
        const pair = FLOWER_PAIRS[Math.floor(Math.random() * FLOWER_PAIRS.length)];
        return { color: pair[0], accentColor: pair[1] };
      };
      const attachedChimneys: {
        pos: Position;
        scale: Position;
        color: string;
        smoke?: boolean;
        rotation?: number;
      }[] = [];
      const assignedDoors: {
        pos: Position;
        rot: [number, number, number];
        type: 'standard' | 'industrial' | 'shop';
      }[] = [];
      const assignedStorefronts: NonNullable<VoxelObject['storefronts']> = [];
      const assignedACs: {
        pos: Position;
        scale: Position;
        color: string;
        rotation: number;
        type: 'wall' | 'roof';
      }[] = [];
      const assignedLadders: { pos: Position; rot: [number, number, number]; height: number }[] =
        [];
      const assignedAwnings: {
        pos: Position;
        rot: [number, number, number];
        width: number;
        depth: number;
        color: string;
        stripeColor: string;
      }[] = [];

      let placedCount = 0;
      for (let i = 0; i < fillW; i++) {
        for (let j = 0; j < fillD; j++) {
          if (!mask[i][j]) continue;
          const lx = startX + i;
          const lz = startZ + j;
          const tx = lx + halfSize;
          const tz = lz + halfSize;
          if (tx >= 0 && tx < size && tz >= 0 && tz < size) {
            tGrid[tx][tz] = typeId;
            placedCount++;
          }
        }
      }
      currentArea[type] += placedCount;

      return () => {
        const numFloors = Math.max(1, Math.floor(height / floorH));

        type WallColumn = {
          worldX: number;
          worldZ: number;
          dx: number;
          dz: number;
          rot: number;
          rotVec: number[];
          minDist: number;
          biasDist: number;
          facadeId: string;
        };
        const columns: WallColumn[] = [];

        const isSolid = (lx: number, lz: number) => {
          if (lx < 0 || lx >= fillW || lz < 0 || lz >= fillD) return false;
          if (!mask[lx][lz]) return false;
          return true;
        };

        const neighbors = [
          { dx: 1, dz: 0, rot: Math.PI / 2, rotVec: [0, Math.PI / 2, 0] },
          { dx: -1, dz: 0, rot: -Math.PI / 2, rotVec: [0, -Math.PI / 2, 0] },
          { dx: 0, dz: 1, rot: 0, rotVec: [0, 0, 0] },
          { dx: 0, dz: -1, rot: Math.PI, rotVec: [0, Math.PI, 0] },
        ];

        for (let i = 0; i < fillW; i++) {
          for (let j = 0; j < fillD; j++) {
            if (!isSolid(i, j)) continue;

            for (const n of neighbors) {
              const nx = i + n.dx;
              const nz = j + n.dz;

              if (!isSolid(nx, nz)) {
                const airX = startX + i + n.dx;
                const airZ = startZ + j + n.dz;
                const tx = airX + halfSize;
                const tz = airZ + halfSize;

                if (tx >= 0 && tx < size && tz >= 0 && tz < size && tGrid[tx][tz] === 0) {
                  const tX = -n.dz;
                  const tZ = n.dx;

                  // Calculate distance to nearest corner in both directions
                  let distL = 0;
                  while (isSolid(i + tX * (distL + 1), j + tZ * (distL + 1))) distL++;
                  let distR = 0;
                  while (isSolid(i - tX * (distR + 1), j - tZ * (distR + 1))) distR++;

                  const minDist = Math.min(distL, distR);

                  // Groups columns into facades based on normal and the plane coordinate
                  const solidX = startX + i;
                  const solidZ = startZ + j;
                  const facadeId = `${n.dx},${n.dz}:${n.dx !== 0 ? solidX : solidZ}`;
                  const biasDist = distL - distR;

                  columns.push({
                    worldX: solidX,
                    worldZ: solidZ,
                    dx: n.dx,
                    dz: n.dz,
                    rot: n.rot,
                    rotVec: n.rotVec as [number, number, number],
                    minDist: minDist,
                    biasDist: biasDist,
                    facadeId: facadeId,
                  });
                }
              }
            }
          }
        }

        // --- NEW GRID-BASED DECORATION LOGIC ---
        type Facade = {
          id: string;
          normal: { dx: number; dz: number };
          rot: number;
          rotVec: [number, number, number];
          columns: WallColumn[];
          width: number;
          height: number;
          occupancy: boolean[][];
          hasDoor: boolean;
          hasWindow: boolean;
        };

        const facades: Facade[] = [];
        const facadeMap = new Map<string, WallColumn[]>();
        columns.forEach((col) => {
          if (!facadeMap.has(col.facadeId)) facadeMap.set(col.facadeId, []);
          facadeMap.get(col.facadeId)!.push(col);
        });

        facadeMap.forEach((cols, id) => {
          const parts = id.split(':');
          const [dx, dz] = parts[0].split(',').map(Number);
          const n = { dx, dz };

          // Sort columns linearly along the facade plane.
          const axis = dx !== 0 ? 'worldZ' : 'worldX';
          cols.sort((a, b) => a[axis] - b[axis]);

          // Split columns into contiguous groups.
          const groups: WallColumn[][] = [];
          if (cols.length > 0) {
            let currentGroup: WallColumn[] = [cols[0]];
            for (let i = 1; i < cols.length; i++) {
              const prev = cols[i - 1];
              const curr = cols[i];
              // If coordinates differ by more than 1 in the sorted axis, they are not contiguous.
              if (Math.abs(curr[axis] - prev[axis]) > 1) {
                groups.push(currentGroup);
                currentGroup = [curr];
              } else {
                currentGroup.push(curr);
              }
            }
            groups.push(currentGroup);
          }

          const vH = Math.round(height);
          groups.forEach((groupCols, groupIdx) => {
            facades.push({
              id: `${id}_g${groupIdx}`,
              normal: n,
              rot: groupCols[0].rot,
              rotVec: groupCols[0].rotVec as [number, number, number],
              columns: groupCols,
              width: groupCols.length,
              height: vH,
              occupancy: Array(groupCols.length)
                .fill(null)
                .map(() => Array(vH).fill(false)),
              hasDoor: false,
              hasWindow: false,
            });
          });
        });

        let doorsPlacedCount = 0;
        let indDoorsCount = 0;
        let stdDoorsCount = 0;
        let maxDoors = 1;
        if (type === 'factory') {
          maxDoors = fillW >= 12 && fillD >= 12 ? 3 : 2;
        } else if (type === 'house') {
          maxDoors = fillW >= 10 && fillD >= 10 ? 2 : 1;
        } else if (fillW >= 10 && fillD >= 10) {
          maxDoors = 2;
        }
        let hasChimney = false;

        // Sort facades by width to prioritize large faces for doors/chimneys
        facades.sort((a, b) => b.width - a.width);

        // Slots for vertical propagation (doors + ground-floor windows define columns)
        const groundSlots: {
          f: (typeof facades)[0];
          x: number;
          worldPosX?: number;
          worldPosZ?: number;
        }[] = [];
        const SHOP_THEMES: readonly {
          accent: string;
          stripe: string;
          display: [string, string, string];
        }[] = [
          { accent: '#dc2626', stripe: '#fef2f2', display: ['#fbbf24', '#f43f5e', '#fde047'] },
          { accent: '#2563eb', stripe: '#eff6ff', display: ['#f472b6', '#38bdf8', '#fef08a'] },
          { accent: '#16a34a', stripe: '#f0fdf4', display: ['#ef4444', '#facc15', '#fb923c'] },
          { accent: '#ea580c', stripe: '#fff7ed', display: ['#f59e0b', '#ec4899', '#fef08a'] },
          { accent: '#7c3aed', stripe: '#f5f3ff', display: ['#38bdf8', '#c084fc', '#fde047'] },
          { accent: '#0d9488', stripe: '#f0fdfa', display: ['#fb7185', '#fef08a', '#f472b6'] },
        ];
        const shopTheme = SHOP_THEMES[Math.floor(Math.random() * SHOP_THEMES.length)];
        const shopFrontsMeta: {
          facade: (typeof facades)[0];
          baseX: number;
          baseZ: number;
          tanX: number;
          tanZ: number;
          vitrineW: number;
          vitrineCenterU: number;
          doorCenterU: number;
          assemblySpan: number;
          assemblyCenterU: number;
        }[] = [];

        // PASS 1: Doors, Storefronts, and Chimneys (High Priority)
        if (type === 'shop') {
          const isNearEdgeFacade = (fac: (typeof facades)[0]) =>
            fac.columns.some(
              (col) => Math.abs(col.worldX) > halfSize - 6 || Math.abs(col.worldZ) > halfSize - 6,
            );
          const shopFacades = [...facades].sort((a, b) => {
            const aEdge = isNearEdgeFacade(a) ? 1 : 0;
            const bEdge = isNearEdgeFacade(b) ? 1 : 0;
            if (aEdge !== bEdge) return aEdge - bEdge;
            return b.width - a.width;
          });
          const maxStorefronts = fillW >= 8 && fillD >= 8 && Math.random() < 0.35 ? 2 : 1;

          const tryPlaceShopFront = (
            f: (typeof facades)[0],
            ignoreGlobalOccupied: boolean,
          ): boolean => {
            if (f.width < 6 || f.hasDoor) return false;
            const doorSpan = 2.0;
            const gap = f.width >= 10 ? 0.3 : f.width >= 8 ? 0.25 : 0.2;
            const vitrineW = Number(
              Math.min(
                6.8,
                Math.max(2.8, f.width - doorSpan - gap - (f.width >= 8 ? 1.55 : 0.9)),
              ).toFixed(2),
            );
            const assemblySpan = vitrineW + gap + doorSpan;
            const margin = (f.width - assemblySpan) / 2;
            const colStart = Math.max(0, Math.floor(margin));
            const colEnd = Math.min(f.width - 1, Math.ceil(f.width - margin) - 1);
            const checkH = Math.min(5, f.height);

            for (let x = colStart; x <= colEnd; x++) {
              for (let y = 0; y < checkH; y++) {
                if (f.occupancy[x][y]) return false;
              }
              if (
                !ignoreGlobalOccupied &&
                globalColumnOccupied.has(`${f.columns[x].worldX},${f.columns[x].worldZ}`)
              ) {
                return false;
              }
            }

            const doorOnRight = Math.random() < 0.5;
            const vitrineCenterU = doorOnRight
              ? margin + vitrineW / 2
              : margin + doorSpan + gap + vitrineW / 2;
            const doorCenterU = doorOnRight
              ? margin + vitrineW + gap + doorSpan / 2
              : margin + doorSpan / 2;
            const assemblyCenterU = f.width / 2;

            const tanX = f.normal.dx !== 0 ? 0 : 1;
            const tanZ = f.normal.dx !== 0 ? 1 : 0;
            const baseX = f.columns[0].worldX + (f.normal.dx !== 0 ? 0.5 : 0) + 0.501 * f.normal.dx;
            const baseZ = f.columns[0].worldZ + (f.normal.dz !== 0 ? 0.5 : 0) + 0.501 * f.normal.dz;

            for (let x = colStart; x <= colEnd; x++) {
              for (let y = 0; y < f.height; y++) f.occupancy[x][y] = true;
              globalColumnOccupied.add(`${f.columns[x].worldX},${f.columns[x].worldZ}`);
            }
            f.hasDoor = true;
            f.hasWindow = true;

            const doorWorldX = baseX + tanX * doorCenterU;
            const doorWorldZ = baseZ + tanZ * doorCenterU;
            const doorWorldH = 4.4;
            assignedDoors.push({
              pos: [doorWorldX - cx, doorWorldH / 2 - height / 2, doorWorldZ - cz],
              rot: f.rotVec,
              type: 'shop',
            });
            doorsPlacedCount++;
            stdDoorsCount++;

            const vitWorldX = baseX + tanX * vitrineCenterU;
            const vitWorldZ = baseZ + tanZ * vitrineCenterU;
            const signWorldX = baseX + tanX * assemblyCenterU;
            const signWorldZ = baseZ + tanZ * assemblyCenterU;

            assignedStorefronts.push({
              pos: [vitWorldX - cx, 2.55 - height / 2, vitWorldZ - cz],
              rot: f.rotVec,
              width: vitrineW,
              height: 3.6,
              accentColor: shopTheme.accent,
              displayColors: shopTheme.display,
              signPos: [signWorldX - cx, 5.58 - height / 2, signWorldZ - cz],
              signWidth: Number(Math.min(f.width - 0.5, assemblySpan + 0.2).toFixed(2)),
            });

            shopFrontsMeta.push({
              facade: f,
              baseX,
              baseZ,
              tanX,
              tanZ,
              vitrineW,
              vitrineCenterU,
              doorCenterU,
              assemblySpan,
              assemblyCenterU,
            });
            return true;
          };

          for (const f of shopFacades) {
            if (shopFrontsMeta.length >= maxStorefronts) break;
            tryPlaceShopFront(f, false);
          }
          if (shopFrontsMeta.length === 0) {
            for (const f of shopFacades) {
              if (tryPlaceShopFront(f, true)) break;
            }
          }
        } else {
          for (const f of facades) {
            const isNearMapEdge = f.columns.some(
              (col) => Math.abs(col.worldX) > halfSize - 6 || Math.abs(col.worldZ) > halfSize - 6,
            );

            // Try to place doors on ground level
            if (doorsPlacedCount < maxDoors) {
              let dType: 'standard' | 'industrial' = 'standard';

              if (type === 'factory') {
                if (indDoorsCount < 1) {
                  dType = 'industrial'; // First door must be industrial
                } else if (stdDoorsCount < 1 && Math.random() > 0.5) {
                  dType = 'standard'; // Optional second door is standard
                } else {
                  continue; // Already has requested doors or lost the roll
                }
              } else if (type === 'house') {
                dType = 'standard';
              } else {
                // Highrise or other
                dType = Math.random() > 0.2 ? 'standard' : 'industrial';
              }

              const dW = dType === 'industrial' ? 4 : 2;
              const dH = dType === 'industrial' ? 6 : 4;

              // Relaxed padding for factories: if industrial door is too wide for 1-voxel padding, use 0-voxel padding
              let pad = 1;
              if (type === 'factory' && dType === 'industrial' && f.width < dW + 2) {
                if (f.width >= dW) pad = 0;
                else continue; // Still too narrow
              } else if (f.width < dW + 2 * pad) {
                continue; // Narrow facade for this type
              }

              // Define possible starting positions
              const possibleStarts: number[] = [];
              for (let x = pad; x <= f.width - dW - pad; x++) possibleStarts.push(x);

              // Shuffle starts to allow non-centered placement
              for (let i = possibleStarts.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [possibleStarts[i], possibleStarts[j]] = [possibleStarts[j], possibleStarts[i]];
              }

              for (const startX of possibleStarts) {
                let canPlace = true;
                // Check area for door + pad
                for (let x = startX - pad; x <= startX + dW + (pad - 1); x++) {
                  for (let y = 0; y < dH; y++) {
                    if (x < 0 || x >= f.width || y >= f.height || f.occupancy[x][y]) {
                      canPlace = false;
                      break;
                    }
                  }
                  if (!canPlace) break;
                  if (
                    globalColumnOccupied.has(
                      `${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldX},${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldZ}`,
                    )
                  ) {
                    canPlace = false;
                    break;
                  }
                }

                if (canPlace) {
                  // Mark occupancy including pad
                  for (let x = startX - pad; x <= startX + dW + (pad - 1); x++) {
                    for (let y = 0; y < dH; y++) {
                      if (x >= 0 && x < f.width && y < f.height) f.occupancy[x][y] = true;
                    }
                  }
                  // Global occupancy for the columns actually used by the door
                  for (let x = startX; x < startX + dW; x++) {
                    globalColumnOccupied.add(`${f.columns[x].worldX},${f.columns[x].worldZ}`);
                  }

                  const doorWorldH = dType === 'industrial' ? 6.0 : 4.4;
                  const ly = doorWorldH / 2 - height / 2;
                  const firstCol = f.columns[startX];
                  const lastCol = f.columns[startX + dW - 1];
                  const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
                  const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;
                  const worldX = midX + 0.501 * f.normal.dx;
                  const worldZ = midZ + 0.501 * f.normal.dz;

                  assignedDoors.push({
                    pos: [worldX - cx, ly, worldZ - cz],
                    rot: f.rotVec,
                    type: dType,
                  });
                  f.hasDoor = true;

                  doorsPlacedCount++;
                  if (dType === 'industrial') indDoorsCount++;
                  else stdDoorsCount++;

                  // Register door center as a slot for vertical propagation
                  const doorCenterX = startX + Math.floor(dW / 2);
                  groundSlots.push({ f, x: doorCenterX, worldPosX: worldX, worldPosZ: worldZ });

                  break; // Door successfully placed for this facade
                }
              }
            }

            // Try to place chimney if residential and has space
            if (
              type === 'house' &&
              !hasChimney &&
              f.width >= 6 &&
              !isNearMapEdge &&
              Math.random() < 0.4
            ) {
              const cW = 2;
              const cX = Math.random() > 0.5 ? 1 : f.width - 1 - cW;
              if (cX >= 1 && cX + cW <= f.width - 1) {
                let canPlace = true;
                // Check area for chimney + 1 voxel pad left/right
                for (let x = cX - 1; x <= cX + cW; x++) {
                  for (let y = 0; y < f.height; y++) {
                    if (x < 0 || x >= f.width || f.occupancy[x][y]) {
                      canPlace = false;
                      break;
                    }
                  }
                  if (!canPlace) break;
                  if (
                    globalColumnOccupied.has(
                      `${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldX},${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldZ}`,
                    )
                  ) {
                    canPlace = false;
                    break;
                  }
                }

                // Ensure exterior 2x2 chimney protrusion leaves >= MIN_WALKABLE_GAP around streets, L-wings, ruins, and other chimneys
                if (canPlace) {
                  const baseCol = f.columns[cX];
                  const tanX = f.normal.dx !== 0 ? 0 : 1;
                  const tanZ = f.normal.dx !== 0 ? 1 : 0;
                  for (let k = -MIN_WALKABLE_GAP; k < cW + MIN_WALKABLE_GAP; k++) {
                    for (let d = 1; d <= 1 + MIN_WALKABLE_GAP; d++) {
                      const wx = baseCol.worldX + tanX * k + f.normal.dx * d;
                      const wz = baseCol.worldZ + tanZ * k + f.normal.dz * d;
                      const gx = wx + halfSize;
                      const gz = wz + halfSize;
                      const isChimneyTile = d === 1 && k >= 0 && k < cW;
                      if (
                        isChimneyTile &&
                        (gx < MIN_WALKABLE_GAP ||
                          gx >= size - MIN_WALKABLE_GAP ||
                          gz < MIN_WALKABLE_GAP ||
                          gz >= size - MIN_WALKABLE_GAP)
                      ) {
                        canPlace = false;
                        break;
                      }
                      if (
                        gx >= 0 &&
                        gx < size &&
                        gz >= 0 &&
                        gz < size &&
                        (tGrid[gx][gz] !== 0 ||
                          chimneyProtrusionTiles.has(`${gx},${gz}`) ||
                          (d <= MIN_WALKABLE_GAP && isWaterLogic(wx, wz)))
                      ) {
                        canPlace = false;
                        break;
                      }
                    }
                    if (!canPlace) break;
                  }
                }

                if (canPlace) {
                  for (let x = cX - 1; x <= cX + cW; x++) {
                    for (let y = 0; y < f.height; y++) f.occupancy[x][y] = true;
                    globalColumnOccupied.add(`${f.columns[x].worldX},${f.columns[x].worldZ}`);
                  }

                  const baseCol = f.columns[cX];
                  const tanX = f.normal.dx !== 0 ? 0 : 1;
                  const tanZ = f.normal.dx !== 0 ? 1 : 0;
                  for (let k = 0; k < cW; k++) {
                    const gx = baseCol.worldX + tanX * k + f.normal.dx + halfSize;
                    const gz = baseCol.worldZ + tanZ * k + f.normal.dz + halfSize;
                    chimneyProtrusionTiles.add(`${gx},${gz}`);
                  }

                  hasChimney = true;
                  const firstCol = f.columns[cX];
                  const lastCol = f.columns[cX + cW - 1];
                  const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
                  const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;
                  const worldX = midX + 0.5 * f.normal.dx;
                  const worldZ = midZ + 0.5 * f.normal.dz;

                  const scaleY = height + 2.0;
                  attachedChimneys.push({
                    pos: [worldX - cx, scaleY / 2 - height / 2, worldZ - cz],
                    scale: [2.0, scaleY, 2.0],
                    color: colors.chimneyResidential,
                    smoke: Math.random() < 0.6,
                    rotation: f.rot,
                  });
                }
              }
            }
          }

          // Guarantee: every building must have at least 1 door. Factories MUST have 1 industrial door.
          if (
            (doorsPlacedCount === 0 || (type === 'factory' && indDoorsCount === 0)) &&
            facades.length > 0
          ) {
            const isFactory = type === 'factory';
            // Try facades for a door
            for (const f of facades) {
              const dType: 'industrial' | 'standard' =
                isFactory && indDoorsCount === 0 ? 'industrial' : 'standard';
              const dW = dType === 'industrial' ? 4 : 2;
              const dH = dType === 'industrial' ? 6 : 4;

              // Try with padding 1 first, then 0 if factory needs industrial
              for (let pad = 1; pad >= 0; pad--) {
                if (f.width < dW + 2 * pad) continue;

                const possibleStarts: number[] = [];
                for (let x = pad; x <= f.width - dW - pad; x++) possibleStarts.push(x);

                // Shuffle
                for (let i = possibleStarts.length - 1; i > 0; i--) {
                  const j = Math.floor(Math.random() * (i + 1));
                  [possibleStarts[i], possibleStarts[j]] = [possibleStarts[j], possibleStarts[i]];
                }
                for (const startX of possibleStarts) {
                  let canPlace = true;
                  // Relaxed guarantee: only check direct occupancy, ignore pads if pad is 0
                  for (let x = startX - pad; x <= startX + dW + (pad - 1); x++) {
                    for (let y = 0; y < dH; y++) {
                      if (x < 0 || x >= f.width || y >= f.height || f.occupancy[x][y]) {
                        canPlace = false;
                        break;
                      }
                    }
                    if (!canPlace) break;
                  }
                  if (canPlace) {
                    for (let x = startX - pad; x <= startX + dW + (pad - 1); x++) {
                      for (let y = 0; y < dH; y++) {
                        if (x >= 0 && x < f.width && y < f.height) f.occupancy[x][y] = true;
                      }
                    }
                    for (let x = startX; x < startX + dW; x++) {
                      globalColumnOccupied.add(`${f.columns[x].worldX},${f.columns[x].worldZ}`);
                    }

                    const doorWorldH = dType === 'industrial' ? 6.0 : 4.4;
                    const ly = doorWorldH / 2 - height / 2;
                    const firstCol = f.columns[startX];
                    const lastCol = f.columns[startX + dW - 1];
                    const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
                    const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;
                    const worldX = midX + 0.501 * f.normal.dx;
                    const worldZ = midZ + 0.501 * f.normal.dz;

                    assignedDoors.push({
                      pos: [worldX - cx, ly, worldZ - cz],
                      rot: f.rotVec,
                      type: dType,
                    });

                    doorsPlacedCount++;
                    if (dType === 'industrial') indDoorsCount++;
                    else stdDoorsCount++;

                    const doorCenterX = startX + Math.floor(dW / 2);
                    groundSlots.push({ f, x: doorCenterX, worldPosX: worldX, worldPosZ: worldZ });
                    break;
                  }
                }
                if (isFactory && indDoorsCount > 0) break;
                if (!isFactory && doorsPlacedCount > 0) break;
              }
              if (isFactory && indDoorsCount > 0) break;
              if (!isFactory && doorsPlacedCount > 0) break;
            }
          }
        }

        // PASS 2: Windows and Wall ACs (Column-based from ground floor)
        const winInterval = type === 'factory' ? 6 : type === 'highrise' ? 3 : 4;
        const floorsWithWallAC = new Array(numFloors).fill(false);
        let factoryWallACs = 0;
        let groundFloorHasWindow = false;

        if (type !== 'shop') {
          // Phase A: Place ground-floor windows and record slots
          for (const f of facades) {
            const floorBase = 0 * floorH;
            const startOffset = Math.floor((f.width % winInterval) / 2) || 2;

            for (let x = startOffset; x < f.width - 2; x += winInterval) {
              const winW = type === 'factory' ? 4 : 1;
              const winH = type === 'factory' ? 2 : 1;
              // Top of window aligns with player height
              const winBase = floorBase + PLAYER_HEIGHT - winH;
              if (winBase + winH >= height) continue;
              const groundY = Math.floor(winBase);
              if (f.occupancy[x][groundY]) continue;

              const sWinX = x - Math.floor(winW / 2);
              const sWinY = groundY;

              let canPlace = true;
              for (let ix = sWinX - 1; ix <= sWinX + winW; ix++) {
                for (let iy = sWinY - 1; iy <= sWinY + winH; iy++) {
                  if (
                    ix < 1 ||
                    ix >= f.width - 1 ||
                    iy < 1 ||
                    iy >= f.height - 1 ||
                    f.occupancy[ix][iy]
                  ) {
                    canPlace = false;
                    break;
                  }
                }
                if (!canPlace) break;
                // NEW: Global occupancy check
                if (
                  globalColumnOccupied.has(
                    `${f.columns[Math.max(0, Math.min(ix, f.width - 1))].worldX},${f.columns[Math.max(0, Math.min(ix, f.width - 1))].worldZ}`,
                  )
                ) {
                  canPlace = false;
                  break;
                }
              }

              if (canPlace) {
                for (let ix = sWinX - 1; ix <= sWinX + winW; ix++) {
                  for (let iy = sWinY - 1; iy <= sWinY + winH; iy++) f.occupancy[ix][iy] = true;
                }
                // NEW: Mark global occupancy
                for (let ix = sWinX; ix < sWinX + winW; ix++) {
                  globalColumnOccupied.add(`${f.columns[ix].worldX},${f.columns[ix].worldZ}`);
                }

                const firstCol = f.columns[Math.max(0, sWinX)];
                const lastCol = f.columns[Math.min(f.width - 1, sWinX + winW - 1)];
                const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
                const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;
                const worldX = midX + 0.501 * f.normal.dx;
                const worldZ = midZ + 0.501 * f.normal.dz;
                const worldYWin = winBase + winH / 2 - height / 2;

                assignedWindows.push({
                  pos: [worldX - cx, worldYWin, worldZ - cz],
                  rot: f.rotVec,
                  flowerBox: pickWindowFlowerBox(),
                });
                f.hasWindow = true;
                groundFloorHasWindow = true;
                groundSlots.push({ f, x, worldPosX: worldX, worldPosZ: worldZ });
              }
            }
          }

          // Force at least one ground-floor window if none were placed
          if (!groundFloorHasWindow && facades.length > 0) {
            const floorBase = 0 * floorH;
            const winW = type === 'factory' ? 4 : 1;
            const winH = type === 'factory' ? 2 : 1;
            const winBase = floorBase + PLAYER_HEIGHT - winH;
            const groundY = Math.floor(winBase);

            for (const f of facades) {
              if (winBase + winH >= height) break;
              for (let x = 1; x <= f.width - winW - 1; x++) {
                const sWinX = x;
                const sWinY = groundY;
                let canPlace = true;
                for (let ix = sWinX - 1; ix <= sWinX + winW; ix++) {
                  for (let iy = sWinY - 1; iy <= sWinY + winH; iy++) {
                    if (
                      ix < 1 ||
                      ix >= f.width - 1 ||
                      iy < 1 ||
                      iy >= f.height - 1 ||
                      f.occupancy[ix][iy]
                    ) {
                      canPlace = false;
                      break;
                    }
                  }
                  if (!canPlace) break;
                  // NEW: Global occupancy check
                  if (
                    globalColumnOccupied.has(
                      `${f.columns[Math.max(0, Math.min(ix, f.width - 1))].worldX},${f.columns[Math.max(0, Math.min(ix, f.width - 1))].worldZ}`,
                    )
                  ) {
                    canPlace = false;
                    break;
                  }
                }
                if (canPlace) {
                  for (let ix = sWinX - 1; ix <= sWinX + winW; ix++) {
                    for (let iy = sWinY - 1; iy <= sWinY + winH; iy++) f.occupancy[ix][iy] = true;
                  }
                  // NEW: Mark global occupancy
                  for (let ix = sWinX; ix < sWinX + winW; ix++) {
                    globalColumnOccupied.add(`${f.columns[ix].worldX},${f.columns[ix].worldZ}`);
                  }
                  const firstCol = f.columns[sWinX];
                  const lastCol = f.columns[sWinX + winW - 1];
                  const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
                  const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;
                  const worldX = midX + 0.501 * f.normal.dx;
                  const worldZ = midZ + 0.501 * f.normal.dz;
                  const wY = winBase + winH / 2 - height / 2;
                  assignedWindows.push({
                    pos: [worldX - cx, wY, worldZ - cz],
                    rot: f.rotVec,
                    flowerBox: pickWindowFlowerBox(),
                  });
                  f.hasWindow = true;
                  groundFloorHasWindow = true;
                  groundSlots.push({ f, x, worldPosX: worldX, worldPosZ: worldZ });
                  break;
                }
              }
              if (groundFloorHasWindow) break;
            }
          }
        }

        // Phase B: Propagate slots upward through all upper floors
        for (let level = 1; level < numFloors; level++) {
          const floorBase = level * floorH;

          for (const slot of groundSlots) {
            const f = slot.f;
            const x = slot.x;

            // Decide: window or wall AC?
            let placeAC = false;
            if (Math.random() < 0.2) {
              if (type === 'factory' && factoryWallACs < 1) placeAC = true;
              if ((type === 'house' || type === 'highrise') && !floorsWithWallAC[level])
                placeAC = true;
            }

            if (placeAC) {
              const isFactory = type === 'factory';
              const acW = isFactory ? 4 : 3; // Use even width for factories to match even windows/doors
              const acH = 2;
              const acBase = floorBase + 2;
              if (acBase + acH >= height) {
                /* skip AC */
              } else {
                const acGroundY = Math.floor(acBase);
                const sx = x - Math.floor(acW / 2);
                const sy = acGroundY - Math.floor(acH / 2);

                let canPlace = true;
                for (let ix = sx - 1; ix <= sx + acW; ix++) {
                  for (let iy = sy - 1; iy <= sy + acH; iy++) {
                    if (
                      ix < 1 ||
                      ix >= f.width - 1 ||
                      iy < 1 ||
                      iy >= f.height - 1 ||
                      f.occupancy[ix][iy]
                    ) {
                      canPlace = false;
                      break;
                    }
                  }
                  if (!canPlace) break;
                }

                if (canPlace) {
                  for (let ix = sx - 1; ix <= sx + acW; ix++) {
                    for (let iy = sy - 1; iy <= sy + acH; iy++) f.occupancy[ix][iy] = true;
                  }
                  // Mark global occupancy
                  for (let ix = sx; ix < sx + acW; ix++) {
                    globalColumnOccupied.add(`${f.columns[ix].worldX},${f.columns[ix].worldZ}`);
                  }

                  const firstCol = f.columns[Math.max(0, sx)];
                  const lastCol = f.columns[Math.min(f.width - 1, sx + acW - 1)];
                  const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
                  const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;

                  // Compute face position (surface: back at 0.51 if depth=0.6)
                  const worldX =
                    slot.worldPosX !== undefined
                      ? slot.worldPosX + 0.31 * f.normal.dx
                      : midX + 0.81 * f.normal.dx;
                  const worldZ =
                    slot.worldPosZ !== undefined
                      ? slot.worldPosZ + 0.31 * f.normal.dz
                      : midZ + 0.81 * f.normal.dz;

                  assignedACs.push({
                    pos: [worldX - cx, acBase + acH / 2 - height / 2, worldZ - cz],
                    scale: [isFactory ? 4 : 3, 2, 1],
                    color: type === 'house' ? colors.acResidential : colors.acIndustrial,
                    rotation: f.rot,
                    type: 'wall',
                  });
                  if (type === 'factory') factoryWallACs++;
                  floorsWithWallAC[level] = true;
                  continue;
                }
              } // end acBase height check
            }

            // Fallback: place window at this slot
            const winBaseSlot = floorBase + PLAYER_HEIGHT - (type === 'factory' ? 2 : 1);
            if (winBaseSlot + (type === 'factory' ? 2 : 1) >= height) continue;
            const groundYWin = Math.floor(winBaseSlot);

            let canPlaceWin = false;
            let selectedWinW = type === 'factory' ? 4 : 1;
            let selectedWinH = type === 'factory' ? 2 : 1;

            // Try priority size
            const checkPlacement = (w: number, h: number) => {
              const sx = x - Math.floor(w / 2);
              for (let ix = sx - 1; ix <= sx + w; ix++) {
                for (let iy = groundYWin - 1; iy <= groundYWin + h; iy++) {
                  if (ix < 0 || ix >= f.width || iy < 0 || iy >= f.height || f.occupancy[ix][iy])
                    return false;
                }
              }
              return true;
            };

            if (checkPlacement(selectedWinW, selectedWinH)) {
              canPlaceWin = true;
            } else if (type === 'factory' && checkPlacement(2, 2)) {
              // Fallback to standard for factory if industrial fails
              canPlaceWin = true;
              selectedWinW = 2;
              selectedWinH = 2;
            }

            if (canPlaceWin) {
              const sx = x - Math.floor(selectedWinW / 2);
              for (let ix = sx - 1; ix <= sx + selectedWinW; ix++) {
                for (let iy = groundYWin - 1; iy <= groundYWin + selectedWinH; iy++)
                  f.occupancy[ix][iy] = true;
              }
              for (let ix = sx; ix < sx + selectedWinW; ix++) {
                globalColumnOccupied.add(`${f.columns[ix].worldX},${f.columns[ix].worldZ}`);
              }

              const firstCol = f.columns[Math.max(0, sx)];
              const lastCol = f.columns[Math.min(f.width - 1, sx + selectedWinW - 1)];
              const midX = (firstCol.worldX + lastCol.worldX + 1) / 2;
              const midZ = (firstCol.worldZ + lastCol.worldZ + 1) / 2;

              // Use slot's world position if available (door-originated), else compute from columns
              const worldX =
                slot.worldPosX !== undefined ? slot.worldPosX : midX + 0.501 * f.normal.dx;
              const worldZ =
                slot.worldPosZ !== undefined ? slot.worldPosZ : midZ + 0.501 * f.normal.dz;
              const worldYWin = winBaseSlot + selectedWinH / 2 - height / 2;

              assignedWindows.push({
                pos: [worldX - cx, worldYWin, worldZ - cz],
                rot: f.rotVec,
                flowerBox: pickWindowFlowerBox(),
              });
              f.hasWindow = true;
            }
          }
        }

        // PASS 3: Ladders - Prioritize empty walls (no door, no window)
        // One ladder per building limit is enforced by ladderPlaced flag.
        let ladderPlaced = false;

        if (facades.length > 0 && (numFloors > 1 || (type === 'shop' && Math.random() < 0.45))) {
          // Shuffle facades for random selection (Fisher-Yates)
          const shuffledFacades = [...facades];
          for (let i = shuffledFacades.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffledFacades[i], shuffledFacades[j]] = [shuffledFacades[j], shuffledFacades[i]];
          }

          // Priority 1: Empty walls (no door, no window)
          for (const f of shuffledFacades) {
            if (ladderPlaced) break;
            if (f.hasDoor || f.hasWindow) continue;
            if (f.width < 3) continue;

            const ladderW = 1;
            const ladderH = Math.round(height);
            const possiblePositions: number[] = [];
            for (let x = 1; x <= f.width - ladderW - 1; x++) possiblePositions.push(x);
            for (let i = possiblePositions.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [possiblePositions[i], possiblePositions[j]] = [
                possiblePositions[j],
                possiblePositions[i],
              ];
            }

            for (const startX of possiblePositions) {
              let canPlace = true;
              for (let x = startX - 1; x <= startX + ladderW; x++) {
                for (let y = 0; y < ladderH; y++) {
                  if (x < 0 || x >= f.width || y >= f.height || f.occupancy[x][y]) {
                    canPlace = false;
                    break;
                  }
                }
                if (!canPlace) break;
                // NEW: Global occupancy check
                if (
                  globalColumnOccupied.has(
                    `${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldX},${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldZ}`,
                  )
                ) {
                  canPlace = false;
                  break;
                }
              }

              if (canPlace) {
                for (let x = startX - 1; x <= startX + ladderW; x++) {
                  for (let y = 0; y < ladderH; y++) {
                    if (x >= 0 && x < f.width && y < f.height) f.occupancy[x][y] = true;
                  }
                }
                // NEW: Mark global occupancy
                for (let x = startX; x < startX + ladderW; x++) {
                  globalColumnOccupied.add(`${f.columns[x].worldX},${f.columns[x].worldZ}`);
                }
                const col = f.columns[startX];
                const midX = col.worldX + 0.5;
                const midZ = col.worldZ + 0.5;
                const worldX = midX + 0.6 * f.normal.dx;
                const worldZ = midZ + 0.6 * f.normal.dz;
                const worldY = 0.5;
                assignedLadders.push({
                  pos: [worldX - cx, worldY, worldZ - cz],
                  rot: f.rotVec,
                  height: height + 1.0,
                });
                ladderPlaced = true;
                break;
              }
            }
          }

          // Priority 2: Fallback to existing logic for multi-story/factories (ensure strong rooftop parkour access)
          const ladderChance =
            numFloors >= 3 ? 1.0 : numFloors >= 2 || type === 'factory' ? 0.9 : 0.2;
          if (type !== 'shop' && !ladderPlaced && Math.random() < ladderChance) {
            for (const f of shuffledFacades) {
              if (ladderPlaced) break;
              if (f.hasDoor) continue; // Still respect no ladders on doors
              if (f.width < 3) continue;

              const ladderW = 1;
              const ladderH = Math.round(height);
              const possiblePositions: number[] = [];
              for (let x = 1; x <= f.width - ladderW - 1; x++) possiblePositions.push(x);
              for (let i = possiblePositions.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [possiblePositions[i], possiblePositions[j]] = [
                  possiblePositions[j],
                  possiblePositions[i],
                ];
              }

              for (const startX of possiblePositions) {
                let canPlace = true;
                for (let x = startX - 1; x <= startX + ladderW; x++) {
                  for (let y = 0; y < ladderH; y++) {
                    if (x < 0 || x >= f.width || y >= f.height || f.occupancy[x][y]) {
                      canPlace = false;
                      break;
                    }
                  }
                  if (!canPlace) break;
                  // NEW: Global occupancy check
                  if (
                    globalColumnOccupied.has(
                      `${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldX},${f.columns[Math.max(0, Math.min(x, f.width - 1))].worldZ}`,
                    )
                  ) {
                    canPlace = false;
                    break;
                  }
                }

                if (canPlace) {
                  for (let x = startX - 1; x <= startX + ladderW; x++) {
                    for (let y = 0; y < ladderH; y++) {
                      if (x >= 0 && x < f.width && y < f.height) f.occupancy[x][y] = true;
                    }
                  }
                  // NEW: Mark global occupancy
                  for (let x = startX; x < startX + ladderW; x++) {
                    globalColumnOccupied.add(`${f.columns[x].worldX},${f.columns[x].worldZ}`);
                  }
                  const col = f.columns[startX];
                  const midX = col.worldX + 0.5;
                  const midZ = col.worldZ + 0.5;
                  const worldX = midX + 0.6 * f.normal.dx;
                  const worldZ = midZ + 0.6 * f.normal.dz;

                  const worldY = 0.5;
                  assignedLadders.push({
                    pos: [worldX - cx, worldY, worldZ - cz],
                    rot: f.rotVec,
                    height: height + 1.0,
                  });
                  ladderPlaced = true;
                  break;
                }
              }
            }
          }
        }

        // PASS 3.5: Protective Striped Awnings on houses, shops, and highrises (cushion falls from rooftops)
        if (type === 'house' || type === 'shop' || type === 'highrise') {
          const AWNING_COLORS: readonly [string, string][] = [
            ['#dc2626', '#fef2f2'],
            ['#2563eb', '#eff6ff'],
            ['#16a34a', '#f0fdf4'],
            ['#ea580c', '#fff7ed'],
            ['#7c3aed', '#f5f3ff'],
          ];
          const findOverlappingDoor = (
            worldX: number,
            worldZ: number,
            normX: number,
            normZ: number,
            awWidth: number,
          ) => {
            const tanX = Math.abs(normX) > 0.5 ? 0 : 1;
            const tanZ = Math.abs(normX) > 0.5 ? 1 : 0;
            let bestDoor: (typeof assignedDoors)[0] | null = null;
            let bestTopY = -Infinity;
            for (const door of assignedDoors) {
              const dNormX = Math.sin(door.rot[1]);
              const dNormZ = Math.cos(door.rot[1]);
              if (Math.abs(dNormX - normX) >= 0.05 || Math.abs(dNormZ - normZ) >= 0.05) continue;
              const doorWorldX = cx + door.pos[0];
              const doorWorldZ = cz + door.pos[2];
              const normalDist = Math.abs(
                (doorWorldX - worldX) * normX + (doorWorldZ - worldZ) * normZ,
              );
              if (normalDist >= 0.6) continue;
              const doorW = getDoorWorldDimensions(door.type).width;
              const tanDist = Math.abs((doorWorldX - worldX) * tanX + (doorWorldZ - worldZ) * tanZ);
              if (tanDist < awWidth * 0.5 + doorW * 0.5 + 0.15) {
                const topY = getDoorWorldTopY(door.pos[1], height / 2, door.type);
                if (topY > bestTopY) {
                  bestTopY = topY;
                  bestDoor = door;
                }
              }
            }
            return bestDoor;
          };

          const getMaxOpeningTopUnderAwning = (
            worldX: number,
            worldZ: number,
            normX: number,
            normZ: number,
            awWidth: number,
          ) => {
            const tanX = Math.abs(normX) > 0.5 ? 0 : 1;
            const tanZ = Math.abs(normX) > 0.5 ? 1 : 0;
            let maxTop = 0;
            for (const door of assignedDoors) {
              const dNormX = Math.sin(door.rot[1]);
              const dNormZ = Math.cos(door.rot[1]);
              if (Math.abs(dNormX - normX) >= 0.05 || Math.abs(dNormZ - normZ) >= 0.05) continue;
              const doorWorldX = cx + door.pos[0];
              const doorWorldZ = cz + door.pos[2];
              const normalDist = Math.abs(
                (doorWorldX - worldX) * normX + (doorWorldZ - worldZ) * normZ,
              );
              if (normalDist >= 0.6) continue;
              const doorW = getDoorWorldDimensions(door.type).width;
              const tanDist = Math.abs((doorWorldX - worldX) * tanX + (doorWorldZ - worldZ) * tanZ);
              if (tanDist < awWidth * 0.5 + doorW * 0.5 + 0.15) {
                maxTop = Math.max(maxTop, getDoorWorldTopY(door.pos[1], height / 2, door.type));
              }
            }
            for (const sf of assignedStorefronts) {
              const sNormX = Math.sin(sf.rot[1]);
              const sNormZ = Math.cos(sf.rot[1]);
              if (Math.abs(sNormX - normX) >= 0.05 || Math.abs(sNormZ - normZ) >= 0.05) continue;
              const sfWorldX = cx + sf.pos[0];
              const sfWorldZ = cz + sf.pos[2];
              const normalDist = Math.abs(
                (sfWorldX - worldX) * normX + (sfWorldZ - worldZ) * normZ,
              );
              if (normalDist >= 0.6) continue;
              const tanDist = Math.abs((sfWorldX - worldX) * tanX + (sfWorldZ - worldZ) * tanZ);
              if (tanDist < awWidth * 0.5 + (sf.width * 0.5 + 0.09) + 0.05) {
                const sfTopY = height / 2 + sf.pos[1] + sf.height * 0.5 + 0.13;
                maxTop = Math.max(maxTop, sfTopY);
              }
            }
            return maxTop;
          };

          const canPlaceAwningAt = (
            worldX: number,
            worldZ: number,
            normX: number,
            normZ: number,
            awWidth = 3.2,
          ) => {
            const tanX = Math.abs(normX) > 0.5 ? 0 : 1;
            const tanZ = Math.abs(normX) > 0.5 ? 1 : 0;
            const halfSpanTiles = Math.ceil(awWidth / 2);
            for (let t = -halfSpanTiles; t <= halfSpanTiles; t++) {
              for (let d = 1; d <= 2; d++) {
                const wx = Math.floor(worldX + tanX * t + normX * d);
                const wz = Math.floor(worldZ + tanZ * t + normZ * d);
                const gx = wx + halfSize;
                const gz = wz + halfSize;
                if (gx < 2 || gx >= size - 2 || gz < 2 || gz >= size - 2) return false;
                if (tGrid[gx][gz] !== 0 || chimneyProtrusionTiles.has(`${gx},${gz}`)) {
                  return false;
                }
              }
            }
            const awLx = worldX + normX * 1.05 - cx;
            const awLz = worldZ + normZ * 1.05 - cz;
            const awHalfW = Math.abs(normX) > 0.5 ? 1.05 : awWidth * 0.5;
            const awHalfD = Math.abs(normX) > 0.5 ? awWidth * 0.5 : 1.05;
            for (const lad of assignedLadders) {
              if (Math.hypot(awLx - lad.pos[0], awLz - lad.pos[2]) < awWidth / 2 + 1.4) {
                return false;
              }
            }
            for (const ch of attachedChimneys) {
              if (Math.hypot(awLx - ch.pos[0], awLz - ch.pos[2]) < awWidth / 2 + 1.4) {
                return false;
              }
            }
            for (const existing of assignedAwnings) {
              const exRot = Math.abs(Math.sin(existing.rot[1])) > 0.5;
              const exHalfW = (exRot ? existing.depth : existing.width) * 0.5;
              const exHalfD = (exRot ? existing.width : existing.depth) * 0.5;
              const gapX = Math.abs(awLx - existing.pos[0]) - (awHalfW + exHalfW);
              const gapZ = Math.abs(awLz - existing.pos[2]) - (awHalfD + exHalfD);
              if (Math.max(gapX, gapZ) < 0.05) return false;
            }
            return true;
          };

          if (type === 'shop') {
            for (const meta of shopFrontsMeta) {
              const awningRoll = Math.random();
              if (awningRoll < 0.35) continue;

              const f = meta.facade;
              const normX = f.normal.dx;
              const normZ = f.normal.dz;
              const pushShopAwning = (
                centerU: number,
                awW: number,
                awDepth: number,
                baseOpeningTopY: number,
              ) => {
                const wx = meta.baseX + meta.tanX * centerU;
                const wz = meta.baseZ + meta.tanZ * centerU;
                const effectiveTopY = Math.max(
                  baseOpeningTopY,
                  getMaxOpeningTopUnderAwning(wx, wz, normX, normZ, awW),
                );
                const awWorldY = computeAwningWorldYForOpeningTop(effectiveTopY, height);
                if (awWorldY === null || !canPlaceAwningAt(wx, wz, normX, normZ, awW)) return false;
                assignedAwnings.push({
                  pos: [wx + normX * 1.05 - cx, awWorldY - height / 2, wz + normZ * 1.05 - cz],
                  rot: f.rotVec,
                  width: awW,
                  depth: awDepth,
                  color: shopTheme.accent,
                  stripeColor: shopTheme.stripe,
                });
                return true;
              };

              if (awningRoll < 0.75) {
                const unifiedW = Number(
                  Math.min(f.width - 0.2, meta.assemblySpan + 0.3).toFixed(2),
                );
                if (!pushShopAwning(meta.assemblyCenterU, unifiedW, 2.1, 4.48)) {
                  pushShopAwning(
                    meta.vitrineCenterU,
                    Number((meta.vitrineW + 0.15).toFixed(2)),
                    2.1,
                    4.48,
                  );
                }
              } else {
                pushShopAwning(
                  meta.vitrineCenterU,
                  Number((meta.vitrineW + 0.1).toFixed(2)),
                  2.1,
                  4.48,
                );
                if (Math.random() < 0.5) {
                  pushShopAwning(
                    meta.doorCenterU,
                    computeAwningWidthForDoor('shop', f.width),
                    2.0,
                    4.4,
                  );
                }
              }
            }
          } else {
            for (const door of assignedDoors) {
              if (Math.random() >= 0.75) continue;
              const normX = Math.sin(door.rot[1]);
              const normZ = Math.cos(door.rot[1]);
              const worldX = cx + door.pos[0];
              const worldZ = cz + door.pos[2];
              const doorFacade = facades.find(
                (fac) =>
                  Math.abs(fac.normal.dx - normX) < 0.05 &&
                  Math.abs(fac.normal.dz - normZ) < 0.05 &&
                  fac.columns.some(
                    (col) => Math.hypot(col.worldX + 0.5 - worldX, col.worldZ + 0.5 - worldZ) < 1.6,
                  ),
              );
              const awWidth = computeAwningWidthForDoor(door.type, doorFacade?.width);
              const doorTopY = getDoorWorldTopY(door.pos[1], height / 2, door.type);
              const effectiveTopY = Math.max(
                doorTopY,
                getMaxOpeningTopUnderAwning(worldX, worldZ, normX, normZ, awWidth),
              );
              const awWorldY = computeAwningWorldYForOpeningTop(effectiveTopY, height);
              if (awWorldY === null || !canPlaceAwningAt(worldX, worldZ, normX, normZ, awWidth)) {
                continue;
              }

              const pal = AWNING_COLORS[Math.floor(Math.random() * AWNING_COLORS.length)];
              assignedAwnings.push({
                pos: [
                  worldX + normX * 1.05 - cx,
                  awWorldY - height / 2,
                  worldZ + normZ * 1.05 - cz,
                ],
                rot: door.rot,
                width: awWidth,
                depth: 2.1,
                color: pal[0],
                stripeColor: pal[1],
              });
            }

            if (assignedAwnings.length === 0 && height >= 12) {
              for (const slot of groundSlots) {
                const normX = slot.f.normal.dx;
                const normZ = slot.f.normal.dz;
                const wx = slot.worldPosX ?? slot.f.columns[slot.x].worldX + 0.5;
                const wz = slot.worldPosZ ?? slot.f.columns[slot.x].worldZ + 0.5;
                const overlappingDoor = findOverlappingDoor(wx, wz, normX, normZ, 3.2);
                const awCenterX = overlappingDoor ? cx + overlappingDoor.pos[0] : wx;
                const awCenterZ = overlappingDoor ? cz + overlappingDoor.pos[2] : wz;
                const awWidth = overlappingDoor
                  ? computeAwningWidthForDoor(overlappingDoor.type, slot.f.width)
                  : Number(Math.min(3.2, Math.max(2.0, slot.f.width - 0.2)).toFixed(2));
                const effectiveTopY = Math.max(
                  4.42,
                  getMaxOpeningTopUnderAwning(awCenterX, awCenterZ, normX, normZ, awWidth),
                );
                const awWorldY = computeAwningWorldYForOpeningTop(effectiveTopY, height);
                if (
                  awWorldY === null ||
                  !canPlaceAwningAt(awCenterX, awCenterZ, normX, normZ, awWidth)
                ) {
                  continue;
                }

                const pal = AWNING_COLORS[Math.floor(Math.random() * AWNING_COLORS.length)];
                assignedAwnings.push({
                  pos: [
                    awCenterX + normX * 1.05 - cx,
                    awWorldY - height / 2,
                    awCenterZ + normZ * 1.05 - cz,
                  ],
                  rot: slot.f.rotVec,
                  width: awWidth,
                  depth: 2.1,
                  color: pal[0],
                  stripeColor: pal[1],
                });
                break;
              }
            }
          }
        }

        if (type === 'factory') {
          // UPDATED: Increase count to up to 3 objects
          const numRoofObjs = Math.floor(Math.random() * 3) + 1;

          for (let k = 0; k < numRoofObjs; k++) {
            // FIXED: Increase padding to 2 to ensure objects are never on the very edge
            const pad = 2;

            // If building is too small to have padded interior (need at least 5x5 to have 1 center voxel with pad 2), skip
            if (fillW < 5 || fillD < 5) continue;

            // Calculate max available dimension for an object
            const availObjW = fillW - 2 * pad;
            const availObjD = fillD - 2 * pad;

            if (availObjW < 1 || availObjD < 1) continue;

            let acW = 1;
            let acD = 1;

            // "Fabricas menores" logic: Scale ACs down for small footprints
            if (fillW < 12 || fillD < 12) {
              // Prefer 2x2 ACs for small buildings, occasionally 4x2 if space permits
              acW = availObjW >= 4 && Math.random() > 0.7 ? 4 : 2;
              acD = availObjD >= 4 && Math.random() > 0.7 ? 4 : 2;
            } else {
              // Constant 2x2 dimensions as requested for grid alignment
              acW = 2;
              acD = 2;
            }

            const acRot = Math.floor(Math.random() * 4) * (Math.PI / 2);
            let visualW = acW;
            let visualD = acD;
            if (Math.abs(Math.sin(acRot)) > 0.5) {
              visualW = acD;
              visualD = acW;
            }

            // Fixed height: 2.0 units (Minimum height as requested)
            const acH = 2.0;

            // Range calculation
            const rangeX = fillW - 2 * pad - visualW;
            const rangeZ = fillD - 2 * pad - visualD;

            if (rangeX < 0 || rangeZ < 0) continue;

            // Random position within safe zone (integers for grid index)
            const rx = Math.floor(Math.random() * (rangeX + 1)) + pad;
            const rz = Math.floor(Math.random() * (rangeZ + 1)) + pad;

            let overlap = false;

            // Check procedural mask overlap across both the object footprint and its pad halo
            for (let wx = -pad; wx < visualW + pad && !overlap; wx++) {
              for (let wz = -pad; wz < visualD + pad; wz++) {
                const gridX = rx + wx;
                const gridZ = rz + wz;
                if (
                  gridX < 0 ||
                  gridX >= fillW ||
                  gridZ < 0 ||
                  gridZ >= fillD ||
                  !mask[gridX][gridZ]
                ) {
                  overlap = true;
                  break;
                }
              }
            }

            // Relative position from center calc
            // Using .0 or .5 snapped centers
            const checkX = rx - fillW / 2 + visualW / 2;
            const checkZ = rz - fillD / 2 + visualD / 2;

            // Exact 2D AABB clearance check (>= MIN_WALKABLE_GAP between any two rooftop obstacles)
            const candBox = {
              minX: checkX - visualW / 2,
              maxX: checkX + visualW / 2,
              minZ: checkZ - visualD / 2,
              maxZ: checkZ + visualD / 2,
            };
            for (const ac of assignedACs) {
              if (overlap) break;
              if (ac.type !== 'roof') continue;
              const rotated = Math.abs(Math.sin(ac.rotation)) > 0.5;
              const ew = rotated ? ac.scale[2] : ac.scale[0];
              const ed = rotated ? ac.scale[0] : ac.scale[2];
              const existingBox = {
                minX: ac.pos[0] - ew / 2,
                maxX: ac.pos[0] + ew / 2,
                minZ: ac.pos[2] - ed / 2,
                maxZ: ac.pos[2] + ed / 2,
              };
              if (computeBoxGap2D(candBox, existingBox) < MIN_WALKABLE_GAP) {
                overlap = true;
              }
            }
            for (const ch of attachedChimneys) {
              if (overlap) break;
              const rotated = ch.rotation !== undefined && Math.abs(Math.sin(ch.rotation)) > 0.5;
              const ew = rotated ? ch.scale[2] : ch.scale[0];
              const ed = rotated ? ch.scale[0] : ch.scale[2];
              const existingBox = {
                minX: ch.pos[0] - ew / 2,
                maxX: ch.pos[0] + ew / 2,
                minZ: ch.pos[2] - ed / 2,
                maxZ: ch.pos[2] + ed / 2,
              };
              if (computeBoxGap2D(candBox, existingBox) < MIN_WALKABLE_GAP) {
                overlap = true;
              }
            }

            if (!overlap) {
              const isChimney = Math.random() > 0.6;
              const worldX = cx + checkX;
              const worldZ = cz + checkZ;
              const isNearMapEdge =
                Math.abs(worldX) > halfSize - 6 || Math.abs(worldZ) > halfSize - 6;

              if (isChimney && !isNearMapEdge) {
                // Chimney is always 2x2. Verify that 2x2 footprint also clears mask.
                let chimneyOverlap = false;
                for (let wx = 0; wx < 2; wx++) {
                  for (let wz = 0; wz < 2; wz++) {
                    const cX = Math.floor(checkX + fillW / 2 - 1);
                    const cZ = Math.floor(checkZ + fillD / 2 - 1);
                    if (
                      cX + wx >= 0 &&
                      cX + wx < fillW &&
                      cZ + wz >= 0 &&
                      cZ + wz < fillD &&
                      !mask[cX + wx]?.[cZ + wz]
                    )
                      chimneyOverlap = true;
                  }
                }

                if (!chimneyOverlap) {
                  // Industrial chimneys always start from the roof
                  const chimneyHeight = 4.0 + Math.random() * 8.0;
                  // Positioned so its base is exactly at the building height
                  const ly = height / 2 + chimneyHeight / 2;

                  attachedChimneys.push({
                    pos: [checkX, ly, checkZ],
                    scale: [2, chimneyHeight, 2],
                    color: colors.chimneyIndustrial,
                    smoke: true,
                    rotation: 0,
                  });
                }
              } else {
                const posY = height / 2 + acH / 2;
                assignedACs.push({
                  pos: [checkX, posY, checkZ],
                  scale: [acW, acH, acD],
                  color: colors.acIndustrial,
                  rotation: acRot,
                  type: 'roof',
                });
              }
            }
          }
        }

        const buildingObj: VoxelObject = {
          id: buildingId,
          position: [cx, height / 2, cz],
          scale: [fillW, height, fillD],
          color: baseColor,
          type: objType,
          shape: { active: true, points: simplifyPolygonPoints(points), mask },
          variant: variant,
          windows: assignedWindows,
          attachedChimneys: attachedChimneys,
          doors: assignedDoors,
          storefronts: assignedStorefronts,
          acs: assignedACs,
          ladders: assignedLadders,
          awnings: assignedAwnings,
        };
        objects.push(buildingObj);
      };
    };

    for (let c = 0; c < candidateTypes.length; c++) {
      const dec = tryPlaceType(candidateTypes[c]);
      if (dec) return dec;
    }
    return null;
  };

  // --- MAIN LOOP ---
  const decorators: (() => void)[] = [];

  // --- CITY LAYOUT GENERATION (BSP Slicer with Main Avenues + Street Corridors) ---
  interface Plot {
    x: number;
    z: number;
    w: number;
    d: number;
    depth: number;
  }
  interface StreetCorridor {
    x: number;
    z: number;
    w: number;
    d: number;
  }
  const streetCorridors: StreetCorridor[] = [];
  const plots: Plot[] = [
    {
      x: -halfSize + 2,
      z: -halfSize + 2,
      w: size - 4,
      d: size - 4,
      depth: 0,
    },
  ];

  const finalPlots: Plot[] = [];

  while (plots.length > 0) {
    const p = plots.shift()!;
    // Use wider 4m main avenues on top-level splits of medium/large maps for clearer sightlines
    const streetW = p.depth <= 1 && size >= 40 && Math.max(p.w, p.d) >= 24 ? 4 : baseStreetWidth;

    if (p.w <= maxBlockSize && p.d <= maxBlockSize) {
      // Plot is small enough, but check if we want to randomly slice it anyway for variation
      if (p.w >= minBlockSize * 2 + streetW || p.d >= minBlockSize * 2 + streetW) {
        if (Math.random() > 0.22) {
          // Force continue to slice
        } else {
          finalPlots.push(p);
          continue;
        }
      } else {
        if (p.w >= minBlockSize && p.d >= minBlockSize) finalPlots.push(p);
        continue;
      }
    }

    let splitHoriz = p.d > p.w;
    if (p.d >= minBlockSize * 2 + streetW && p.w >= minBlockSize * 2 + streetW) {
      splitHoriz = p.d > p.w ? Math.random() > 0.2 : Math.random() > 0.8;
    }

    if (splitHoriz) {
      if (p.d < minBlockSize * 2 + streetW) {
        if (p.w >= minBlockSize * 2 + streetW)
          splitHoriz = false; // Fallback to vertical
        else {
          if (p.w >= minBlockSize && p.d >= minBlockSize) finalPlots.push(p);
          continue;
        }
      }
    }

    if (!splitHoriz) {
      if (p.w < minBlockSize * 2 + streetW) {
        if (p.d >= minBlockSize * 2 + streetW)
          splitHoriz = true; // Fallback to horizontal
        else {
          if (p.w >= minBlockSize && p.d >= minBlockSize) finalPlots.push(p);
          continue;
        }
      }
    }

    if (splitHoriz) {
      const splitZ =
        minBlockSize + Math.floor(Math.random() * (p.d - streetW - minBlockSize * 2 + 1));
      streetCorridors.push({ x: p.x, z: p.z + splitZ, w: p.w, d: streetW });
      plots.push({ x: p.x, z: p.z, w: p.w, d: splitZ, depth: p.depth + 1 });
      plots.push({
        x: p.x,
        z: p.z + splitZ + streetW,
        w: p.w,
        d: p.d - splitZ - streetW,
        depth: p.depth + 1,
      });
    } else {
      const splitX =
        minBlockSize + Math.floor(Math.random() * (p.w - streetW - minBlockSize * 2 + 1));
      streetCorridors.push({ x: p.x + splitX, z: p.z, w: streetW, d: p.d });
      plots.push({ x: p.x, z: p.z, w: splitX, d: p.d, depth: p.depth + 1 });
      plots.push({
        x: p.x + splitX + streetW,
        z: p.z,
        w: p.w - splitX - streetW,
        d: p.d,
        depth: p.depth + 1,
      });
    }
  }

  // Shuffle finalPlots to balance spatial coverage
  for (let i = finalPlots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [finalPlots[i], finalPlots[j]] = [finalPlots[j], finalPlots[i]];
  }

  let pIndex = 0;
  while (pIndex < finalPlots.length) {
    const plot = finalPlots[pIndex];
    pIndex++;
    const dec = placeBuilding(plot.x, plot.z, plot.w, plot.d);
    if (dec) {
      decorators.push(dec);
    } else {
      // Subdivide if it failed (e.g. river cuts across plot)
      const splitHoriz = plot.d > plot.w;
      if (splitHoriz && plot.d >= minBlockSize * 2 + baseStreetWidth) {
        const splitZ = Math.floor((plot.d - baseStreetWidth) / 2);
        streetCorridors.push({ x: plot.x, z: plot.z + splitZ, w: plot.w, d: baseStreetWidth });
        finalPlots.push({
          x: plot.x,
          z: plot.z,
          w: plot.w,
          d: Math.max(minBlockSize, splitZ),
          depth: plot.depth + 1,
        });
        finalPlots.push({
          x: plot.x,
          z: plot.z + splitZ + baseStreetWidth,
          w: plot.w,
          d: Math.max(minBlockSize, plot.d - splitZ - baseStreetWidth),
          depth: plot.depth + 1,
        });
      } else if (!splitHoriz && plot.w >= minBlockSize * 2 + baseStreetWidth) {
        const splitX = Math.floor((plot.w - baseStreetWidth) / 2);
        streetCorridors.push({ x: plot.x + splitX, z: plot.z, w: baseStreetWidth, d: plot.d });
        finalPlots.push({
          x: plot.x,
          z: plot.z,
          w: Math.max(minBlockSize, splitX),
          d: plot.d,
          depth: plot.depth + 1,
        });
        finalPlots.push({
          x: plot.x + splitX + baseStreetWidth,
          z: plot.z,
          w: Math.max(minBlockSize, plot.w - splitX - baseStreetWidth),
          d: plot.d,
          depth: plot.depth + 1,
        });
      }
    }
  }

  // --- DECORATIONS PHASE (Step 6) ---
  // Execute building decorators
  decorators.forEach((d) => d());

  // Fences (with natural 2-voxel gate openings on 1-2 sides of each farm)
  const visitedForFences = new Set<string>();
  const farmPerimeterLocations = new Set<string>();
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      const type = tGrid[x][z];
      const key = `${x},${z}`;
      if (type === 4 && !visitedForFences.has(key)) {
        let clusterMinX = x,
          clusterMaxX = x,
          clusterMinZ = z,
          clusterMaxZ = z;
        const clusterTiles: [number, number][] = [];
        const clusterSet = new Set<string>();
        const queue: [number, number][] = [[x, z]];

        clusterSet.add(key);
        visitedForFences.add(key);

        while (queue.length > 0) {
          const [cx, cz] = queue.shift()!;
          clusterTiles.push([cx, cz]);
          clusterMinX = Math.min(clusterMinX, cx);
          clusterMaxX = Math.max(clusterMaxX, cx);
          clusterMinZ = Math.min(clusterMinZ, cz);
          clusterMaxZ = Math.max(clusterMaxZ, cz);

          const neighbors = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ];
          for (const [ndx, ndz] of neighbors) {
            const nx = cx + ndx;
            const nz = cz + ndz;
            if (nx >= 0 && nx < size && nz >= 0 && nz < size && tGrid[nx][nz] === type) {
              const nkey = `${nx},${nz}`;
              if (!clusterSet.has(nkey)) {
                clusterSet.add(nkey);
                visitedForFences.add(nkey);
                queue.push([nx, nz]);
              }
            }
          }
        }

        const clusterW = clusterMaxX - clusterMinX + 1;
        const clusterD = clusterMaxZ - clusterMinZ + 1;

        // Minimum 3x3 cluster to warrant a fence for Farms
        if (clusterW >= 3 && clusterD >= 3) {
          const midX = Math.floor((clusterMinX + clusterMaxX) / 2);
          const midZ = Math.floor((clusterMinZ + clusterMaxZ) / 2);
          const gateSideA = Math.floor(Math.random() * 4); // 0: N, 1: S, 2: W, 3: E
          const gateSideB = (gateSideA + 2) % 4; // Opposite side gate on larger farms
          const hasSecondGate = clusterW >= 6 || clusterD >= 6;

          const isGateTile = (tx: number, tz: number, side: number) => {
            if (side === 0) {
              return (
                tz === clusterMinZ &&
                tx > clusterMinX &&
                tx < clusterMaxX &&
                (tx === midX || (clusterW >= 4 && tx === midX + 1))
              );
            }
            if (side === 1) {
              return (
                tz === clusterMaxZ &&
                tx > clusterMinX &&
                tx < clusterMaxX &&
                (tx === midX || (clusterW >= 4 && tx === midX + 1))
              );
            }
            if (side === 2) {
              return (
                tx === clusterMinX &&
                tz > clusterMinZ &&
                tz < clusterMaxZ &&
                (tz === midZ || (clusterD >= 4 && tz === midZ + 1))
              );
            }
            return (
              tx === clusterMaxX &&
              tz > clusterMinZ &&
              tz < clusterMaxZ &&
              (tz === midZ || (clusterD >= 4 && tz === midZ + 1))
            );
          };

          for (const [tx, tz] of clusterTiles) {
            let isEdge = false;
            let touchesWater = false;
            const neighbors = [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ];
            for (const [dx, dz] of neighbors) {
              const nx = tx + dx;
              const nz = tz + dz;
              if (nx < 0 || nx >= size || nz < 0 || nz >= size || tGrid[nx][nz] !== 4) {
                isEdge = true;
                if (isWaterLogic(nx - halfSize, nz - halfSize)) {
                  touchesWater = true;
                }
              }
            }
            if (isEdge) {
              farmPerimeterLocations.add(`${tx},${tz}`);
            }
            const inGate =
              isGateTile(tx, tz, gateSideA) || (hasSecondGate && isGateTile(tx, tz, gateSideB));
            if (isEdge && !touchesWater && !inGate) {
              fenceLocations.add(`${tx},${tz}`);
            }
          }
        }
      }
    }
  }

  fenceLocations.forEach((loc) => {
    const [xStr, zStr] = loc.split(',');
    const x = parseInt(xStr);
    const z = parseInt(zStr);

    const neighbors = {
      n: fenceLocations.has(`${x},${z - 1}`),
      s: fenceLocations.has(`${x},${z + 1}`),
      e: fenceLocations.has(`${x + 1},${z}`),
      w: fenceLocations.has(`${x - 1},${z}`),
    };

    const lx = x - halfSize + 0.5; // Center of the tile
    const lz = z - halfSize + 0.5;

    const neighborCount = [neighbors.n, neighbors.s, neighbors.e, neighbors.w].filter(
      Boolean,
    ).length;
    const isStraightNS = neighbors.n && neighbors.s && !neighbors.e && !neighbors.w;
    const isStraightEW = !neighbors.n && !neighbors.s && neighbors.e && neighbors.w;

    let shouldBePost = (x + z) % 2 === 0;
    if (neighborCount === 1) shouldBePost = true; // Terminal pieces must be posts
    if (neighborCount > 2) shouldBePost = true; // Junctions must be posts
    if (neighborCount === 2 && !isStraightNS && !isStraightEW) shouldBePost = true; // Corners must be posts

    objects.push({
      id: uid(`fence-${x}-${z}`),
      position: [lx, 0, lz], // Anchored to base floor
      scale: [2, 1.66, 2], // Height scaled to ~2.0 units (half the 4.0 player)
      color: colors.fenceWood,
      type: 'fence',
      neighbors: neighbors,
      isPost: shouldBePost,
    });
  });

  // Wheat (Decoration for Farms — strictly inside the fenced perimeter, never spilling into gate openings)
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      if (tGrid[x][z] === 4) {
        const key = `${x},${z}`;
        if (fenceLocations.has(key) || farmPerimeterLocations.has(key)) continue;

        const logicX = x - halfSize + 0.5; // Center of the tile
        const logicZ = z - halfSize + 0.5;

        // Exactly 1 huge crop cluster per farm block
        const scaleY = PLAYER_HEIGHT;
        objects.push({
          id: uid(`wheat-${logicX}-${logicZ}`),
          position: [logicX, 0, logicZ], // Anchor geometry bottom to floor
          scale: [1.0, scaleY, 1.0], // Full 1.0 thickness
          rotation: Math.random() * Math.PI * 2, // Random Y Rotation
          color: '#fde047',
          type: 'wheat',
        });
      }
    }
  }

  // --- SURFACE PAINTING (Streets = 2, Concrete Yards/Plazas = 3, Grass = 0, Water = 1) ---
  const paintSurfaceLogicTile = (tx: number, tz: number, surfaceVal: number) => {
    if (tx < 0 || tx >= size || tz < 0 || tz >= size) return;
    const startX = tx * GRID_SCALE;
    const startZ = tz * GRID_SCALE;
    for (let sx = 0; sx < GRID_SCALE; sx++) {
      for (let sz = 0; sz < GRID_SCALE; sz++) {
        const hx = startX + sx;
        const hz = startZ + sz;
        if (hx >= 0 && hx < gridSize && hz >= 0 && hz < gridSize && wGrid[hx][hz] === 0) {
          sGrid[hx][hz] = surfaceVal;
        }
      }
    }
  };

  const hasNearbyUrbanBuilding = (tx: number, tz: number, radius: number) => {
    const minX = Math.max(0, tx - radius);
    const maxX = Math.min(size - 1, tx + radius);
    const minZ = Math.max(0, tz - radius);
    const maxZ = Math.min(size - 1, tz + radius);
    for (let nx = minX; nx <= maxX; nx++) {
      for (let nz = minZ; nz <= maxZ; nz++) {
        const v = tGrid[nx][nz];
        if (v === 1 || v === 2 || v === 3 || v === 7) return true;
      }
    }
    return false;
  };

  // 1. Paint asphalt streets (2) along BSP corridors near urban buildings
  for (let c = 0; c < streetCorridors.length; c++) {
    const cor = streetCorridors[c];
    for (let dx = 0; dx < cor.w; dx++) {
      for (let dz = 0; dz < cor.d; dz++) {
        const tx = cor.x + dx + halfSize;
        const tz = cor.z + dz + halfSize;
        if (tx < 1 || tx >= size - 1 || tz < 1 || tz >= size - 1) continue;
        if (tGrid[tx][tz] !== 0) continue;
        if (hasNearbyUrbanBuilding(tx, tz, 3)) {
          paintSurfaceLogicTile(tx, tz, 2);
        }
      }
    }
  }

  // 2. Paint concrete sidewalks & yards (3) around factories, highrises, shops, and ruins (where not already street)
  for (let tx = 1; tx < size - 1; tx++) {
    for (let tz = 1; tz < size - 1; tz++) {
      if (tGrid[tx][tz] !== 0) continue;
      if (sGrid[tx * GRID_SCALE][tz * GRID_SCALE] !== 0) continue;
      let nearHard = false;
      for (let dx = -1; dx <= 1 && !nearHard; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const v = tGrid[tx + dx]?.[tz + dz];
          if (v === 2 || v === 3 || v === 5 || v === 7) {
            nearHard = true;
            break;
          }
        }
      }
      if (nearHard) {
        paintSurfaceLogicTile(tx, tz, 3);
      }
    }
  }

  // Interactive Street & Yard Props (Cars with alarms, Tractors near farms, Dumpsters, Bins/Crates, Streetlamps)
  const doorAndLadderClearance = new Set<string>();
  const markClearanceRadius = (wx: number, wz: number, radiusTiles: number) => {
    const cxTile = Math.floor(wx + halfSize);
    const czTile = Math.floor(wz + halfSize);
    for (let dx = -radiusTiles; dx <= radiusTiles; dx++) {
      for (let dz = -radiusTiles; dz <= radiusTiles; dz++) {
        const nx = cxTile + dx;
        const nz = czTile + dz;
        if (nx >= 0 && nx < size && nz >= 0 && nz < size) {
          doorAndLadderClearance.add(`${nx},${nz}`);
        }
      }
    }
  };
  for (let oi = 0; oi < objects.length; oi++) {
    const o = objects[oi];
    if (o.doors) {
      for (let di = 0; di < o.doors.length; di++) {
        markClearanceRadius(
          o.position[0] + o.doors[di].pos[0],
          o.position[2] + o.doors[di].pos[2],
          3,
        );
      }
    }
    if (o.ladders) {
      for (let li = 0; li < o.ladders.length; li++) {
        markClearanceRadius(
          o.position[0] + o.ladders[li].pos[0],
          o.position[2] + o.ladders[li].pos[2],
          3,
        );
      }
    }
  }

  const canPlaceGroundProp = (
    gx: number,
    gz: number,
    tilesW: number,
    tilesD: number,
    surfaceCheck: (surf: number) => boolean,
    clearance = MIN_WALKABLE_GAP,
  ): boolean => {
    if (
      gx < MIN_WALKABLE_GAP ||
      gx + tilesW > size - MIN_WALKABLE_GAP ||
      gz < MIN_WALKABLE_GAP ||
      gz + tilesD > size - MIN_WALKABLE_GAP
    ) {
      return false;
    }
    for (let dx = 0; dx < tilesW; dx++) {
      for (let dz = 0; dz < tilesD; dz++) {
        const sx = (gx + dx) * GRID_SCALE;
        const sz = (gz + dz) * GRID_SCALE;
        if (!surfaceCheck(sGrid[sx]?.[sz] ?? 0)) return false;
      }
    }
    for (let dx = -clearance; dx < tilesW + clearance; dx++) {
      for (let dz = -clearance; dz < tilesD + clearance; dz++) {
        const nx = gx + dx;
        const nz = gz + dz;
        if (nx < 0 || nx >= size || nz < 0 || nz >= size) return false;
        const key = `${nx},${nz}`;
        if (
          tGrid[nx][nz] !== 0 ||
          chimneyProtrusionTiles.has(key) ||
          doorAndLadderClearance.has(key) ||
          isWaterLogic(nx - halfSize, nz - halfSize)
        ) {
          return false;
        }
      }
    }
    return true;
  };

  const occupyPropTiles = (gx: number, gz: number, tilesW: number, tilesD: number) => {
    for (let dx = 0; dx < tilesW; dx++) {
      for (let dz = 0; dz < tilesD; dz++) {
        tGrid[gx + dx][gz + dz] = 12;
      }
    }
  };

  const hasFarmNeighbor = (gx: number, gz: number, minDist: number, maxDist: number): boolean => {
    const x0 = Math.max(0, gx - maxDist);
    const x1 = Math.min(size - 1, gx + maxDist);
    const z0 = Math.max(0, gz - maxDist);
    const z1 = Math.min(size - 1, gz + maxDist);
    let found = false;
    for (let nx = x0; nx <= x1; nx++) {
      for (let nz = z0; nz <= z1; nz++) {
        if (tGrid[nx][nz] === 4) {
          const d = Math.hypot(nx - gx, nz - gz);
          if (d < minDist) return false;
          if (d <= maxDist) found = true;
        }
      }
    }
    return found;
  };

  const hasStreetOrYardNeighbor = (gx: number, gz: number): boolean => {
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const s = sGrid[(gx + dx) * GRID_SCALE]?.[(gz + dz) * GRID_SCALE];
        if (s === 2 || s === 3) return true;
      }
    }
    return false;
  };

  const shuffleArray = <T>(arr: T[]): T[] => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  };

  interface PropCandidate {
    gx: number;
    gz: number;
    tw: number;
    td: number;
    horiz: boolean;
    cxP: number;
    czP: number;
    tier: 1 | 2;
  }

  const collectPropCandidates = (
    shapes: { tw: number; td: number; horiz: boolean }[],
    preferredSurface: (s: number) => boolean,
    fallbackSurface: ((s: number) => boolean) | null,
    extraFilter?: (gx: number, gz: number, tw: number, td: number, tier: 1 | 2) => boolean,
  ): PropCandidate[] => {
    const tier1: PropCandidate[] = [];
    const tier2: PropCandidate[] = [];
    for (let gx = MIN_WALKABLE_GAP; gx < size - MIN_WALKABLE_GAP; gx++) {
      for (let gz = MIN_WALKABLE_GAP; gz < size - MIN_WALKABLE_GAP; gz++) {
        for (let si = 0; si < shapes.length; si++) {
          const sh = shapes[si];
          if (canPlaceGroundProp(gx, gz, sh.tw, sh.td, preferredSurface, MIN_WALKABLE_GAP)) {
            if (!extraFilter || extraFilter(gx, gz, sh.tw, sh.td, 1)) {
              tier1.push({
                gx,
                gz,
                tw: sh.tw,
                td: sh.td,
                horiz: sh.horiz,
                cxP: gx - halfSize + sh.tw / 2,
                czP: gz - halfSize + sh.td / 2,
                tier: 1,
              });
            }
          } else if (
            fallbackSurface &&
            canPlaceGroundProp(gx, gz, sh.tw, sh.td, fallbackSurface, MIN_WALKABLE_GAP)
          ) {
            if (!extraFilter || extraFilter(gx, gz, sh.tw, sh.td, 2)) {
              tier2.push({
                gx,
                gz,
                tw: sh.tw,
                td: sh.td,
                horiz: sh.horiz,
                cxP: gx - halfSize + sh.tw / 2,
                czP: gz - halfSize + sh.td / 2,
                tier: 2,
              });
            }
          }
        }
      }
    }
    return [...shuffleArray(tier1), ...shuffleArray(tier2)];
  };

  const paintPropFootprint = (
    gx: number,
    gz: number,
    tw: number,
    td: number,
    surfaceVal: number,
  ) => {
    for (let dx = 0; dx < tw; dx++) {
      for (let dz = 0; dz < td; dz++) {
        paintSurfaceLogicTile(gx + dx, gz + dz, surfaceVal);
      }
    }
  };

  const CAR_COLORS = ['#ef4444', '#3b82f6', '#eab308', '#e2e8f0', '#475569', '#10b981', '#f97316'];
  const mapScaleFactor = Math.max(0.75, size / 96);

  // 1. Farm Tractors near cultivated fields (placed first so farms retain adjacent heavy machinery)
  const farmPresent = currentArea.farm > 0;
  if (farmPresent) {
    const targetTractors = Math.max(
      1,
      Math.round((2 + Math.floor(Math.random() * 2)) * (size / 96)),
    );
    const placedTractors: [number, number][] = [];
    const tractorCandidates = collectPropCandidates(
      [
        { tw: 6, td: 4, horiz: true },
        { tw: 4, td: 6, horiz: false },
      ],
      (s) => s === 0 || s === 3 || s === 2,
      null,
      (gx, gz, tw, td) => hasFarmNeighbor(gx + Math.floor(tw / 2), gz + Math.floor(td / 2), 2, 13),
    );
    for (
      let ti = 0;
      ti < tractorCandidates.length && placedTractors.length < targetTractors;
      ti++
    ) {
      const c = tractorCandidates[ti];
      if (placedTractors.some(([px, pz]) => Math.hypot(px - c.cxP, pz - c.czP) < 10)) continue;
      if (
        !canPlaceGroundProp(
          c.gx,
          c.gz,
          c.tw,
          c.td,
          (s) => s === 0 || s === 3 || s === 2,
          MIN_WALKABLE_GAP,
        )
      ) {
        continue;
      }

      occupyPropTiles(c.gx, c.gz, c.tw, c.td);
      placedTractors.push([c.cxP, c.czP]);
      const isGreen = Math.random() < 0.65;
      objects.push({
        id: uid(`tractor-${c.gx}-${c.gz}-${placedTractors.length}`),
        position: [c.cxP, 4.65 / 2, c.czP],
        scale: [5.55, 4.65, 3.85],
        rotation: c.horiz ? 0 : Math.PI / 2,
        color: isGreen ? '#16a34a' : '#dc2626',
        accentColor: '#facc15',
        type: 'tractor',
      });
    }
  }

  // 2. Parked Cars with Alarms along Streets & Urban Parking Bays
  const targetCars = Math.max(2, Math.round((3 + Math.floor(Math.random() * 3)) * (size / 96)));
  const placedCars: [number, number][] = [];
  const carCandidates = collectPropCandidates(
    [
      { tw: 6, td: 3, horiz: true },
      { tw: 3, td: 6, horiz: false },
    ],
    (s) => s === 2,
    (s) => s === 0 || s === 2 || s === 3,
    (gx, gz, tw, td, tier) => {
      if (tier === 1) return true;
      const midX = gx + Math.floor(tw / 2);
      const midZ = gz + Math.floor(td / 2);
      return hasStreetOrYardNeighbor(gx, gz) || hasStreetOrYardNeighbor(midX, midZ);
    },
  );
  for (let ci = 0; ci < carCandidates.length && placedCars.length < targetCars; ci++) {
    const c = carCandidates[ci];
    if (placedCars.some(([px, pz]) => Math.hypot(px - c.cxP, pz - c.czP) < 9.5)) continue;
    if (
      !canPlaceGroundProp(
        c.gx,
        c.gz,
        c.tw,
        c.td,
        (s) => s === 0 || s === 2 || s === 3,
        MIN_WALKABLE_GAP,
      )
    ) {
      continue;
    }

    occupyPropTiles(c.gx, c.gz, c.tw, c.td);
    if (c.tier === 2) paintPropFootprint(c.gx, c.gz, c.tw, c.td, 2);
    placedCars.push([c.cxP, c.czP]);
    const color = CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)];
    objects.push({
      id: uid(`car-${c.gx}-${c.gz}-${placedCars.length}`),
      position: [c.cxP, 2.95 / 2, c.czP],
      scale: [5.6, 2.95, 2.85],
      rotation: c.horiz ? 0 : Math.PI / 2,
      color,
      accentColor: '#e0f2fe',
      hasAlarm: true,
      type: 'car',
    });
  }

  // 3. Shock-Absorbing Dumpsters in yards & street edges
  const targetDumpsters = Math.max(
    2,
    Math.round((3 + Math.floor(Math.random() * 3)) * (size / 96)),
  );
  const placedDumpsters: [number, number][] = [];
  const dumpsterCandidates = collectPropCandidates(
    [
      { tw: 4, td: 3, horiz: true },
      { tw: 3, td: 4, horiz: false },
    ],
    (s) => s === 2 || s === 3,
    (s) => s === 0 || s === 2 || s === 3,
    (gx, gz, tw, td, tier) => {
      if (tier === 1) return true;
      const midX = gx + Math.floor(tw / 2);
      const midZ = gz + Math.floor(td / 2);
      return hasStreetOrYardNeighbor(midX, midZ) || hasNearbyUrbanBuilding(midX, midZ, 4);
    },
  );
  for (
    let di = 0;
    di < dumpsterCandidates.length && placedDumpsters.length < targetDumpsters;
    di++
  ) {
    const c = dumpsterCandidates[di];
    if (placedDumpsters.some(([px, pz]) => Math.hypot(px - c.cxP, pz - c.czP) < 9)) continue;
    if (
      !canPlaceGroundProp(
        c.gx,
        c.gz,
        c.tw,
        c.td,
        (s) => s === 0 || s === 2 || s === 3,
        MIN_WALKABLE_GAP,
      )
    ) {
      continue;
    }

    occupyPropTiles(c.gx, c.gz, c.tw, c.td);
    if (c.tier === 2) paintPropFootprint(c.gx, c.gz, c.tw, c.td, 3);
    placedDumpsters.push([c.cxP, c.czP]);
    objects.push({
      id: uid(`dumpster-${c.gx}-${c.gz}-${placedDumpsters.length}`),
      position: [c.cxP, 2.7 / 2, c.czP],
      scale: [3.9, 2.7, 2.7],
      rotation: c.horiz ? 0 : Math.PI / 2,
      color: Math.random() < 0.6 ? '#166534' : '#1e3a5f',
      accentColor: '#1e293b',
      type: 'dumpster',
    });
  }

  // 4. Semi-Effective Street Hideouts: Open Bins & Wooden Crates
  const targetHideProps = Math.max(
    2,
    Math.round((5 + Math.floor(Math.random() * 4)) * (size / 96)),
  );
  const placedHideProps: [number, number][] = [];
  const hideCandidates = collectPropCandidates(
    [{ tw: 3, td: 3, horiz: true }],
    (s) => s === 2 || s === 3,
    (s) => s === 0 || s === 2 || s === 3,
    (gx, gz, tw, td, tier) => {
      if (tier === 1) return true;
      const midX = gx + Math.floor(tw / 2);
      const midZ = gz + Math.floor(td / 2);
      return hasStreetOrYardNeighbor(midX, midZ) || hasNearbyUrbanBuilding(midX, midZ, 4);
    },
  );
  for (let hi = 0; hi < hideCandidates.length && placedHideProps.length < targetHideProps; hi++) {
    const c = hideCandidates[hi];
    if (placedHideProps.some(([px, pz]) => Math.hypot(px - c.cxP, pz - c.czP) < 8)) continue;
    if (
      !canPlaceGroundProp(
        c.gx,
        c.gz,
        c.tw,
        c.td,
        (s) => s === 0 || s === 2 || s === 3,
        MIN_WALKABLE_GAP,
      )
    ) {
      continue;
    }

    occupyPropTiles(c.gx, c.gz, c.tw, c.td);
    if (c.tier === 2) paintPropFootprint(c.gx, c.gz, c.tw, c.td, 3);
    const idx = placedHideProps.length;
    placedHideProps.push([c.cxP, c.czP]);
    const isBin = idx % 2 === 0;
    objects.push({
      id: uid(`${isBin ? 'bin' : 'crate'}-${c.gx}-${c.gz}-${idx}`),
      position: [c.cxP, 3.05 / 2, c.czP],
      scale: [2.5, 3.05, 2.5],
      rotation: Math.floor(Math.random() * 4) * (Math.PI / 2),
      color: isBin ? '#94a3b8' : '#a16207',
      accentColor: isBin ? '#cbd5e1' : '#713f12',
      type: isBin ? 'bin' : 'crate',
    });
  }

  // 5. Climbable Streetlamps along streets
  const targetStreetlamps = Math.round((6 + Math.floor(Math.random() * 4)) * mapScaleFactor);
  const placedStreetlamps: [number, number][] = [];
  for (let i = 0; i < targetStreetlamps; i++) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const gx = MIN_WALKABLE_GAP + Math.floor(Math.random() * (size - 1 - MIN_WALKABLE_GAP * 2));
      const gz = MIN_WALKABLE_GAP + Math.floor(Math.random() * (size - 1 - MIN_WALKABLE_GAP * 2));
      const cxP = gx - halfSize + 0.5;
      const czP = gz - halfSize + 0.5;
      if (placedStreetlamps.some(([px, pz]) => Math.hypot(px - cxP, pz - czP) < 10)) continue;
      if (!canPlaceGroundProp(gx, gz, 1, 1, (s) => s === 2 || s === 3, MIN_WALKABLE_GAP)) {
        continue;
      }
      if (!hasStreetOrYardNeighbor(gx, gz)) continue;

      occupyPropTiles(gx, gz, 1, 1);
      placedStreetlamps.push([cxP, czP]);
      objects.push({
        id: uid(`streetlamp-${gx}-${gz}-${i}`),
        position: [cxP, 6.8 / 2, czP],
        scale: [0.35, 6.8, 0.35],
        rotation: Math.floor(Math.random() * 4) * (Math.PI / 2),
        color: '#1e293b',
        accentColor: '#fef08a',
        type: 'streetlamp',
      });
      break;
    }
  }

  // Bushes open-grass scatter (placed after larger interactive props so compact maps keep vehicle bays free)
  const bushRatio = Math.max(0, settings.ratios.bushes ?? 0);
  if (bushRatio > 0 && size - 2 - MIN_WALKABLE_GAP >= MIN_WALKABLE_GAP) {
    const scatterBushCount = Math.min(18, Math.floor((size / 20) * (bushRatio / 10) * 1.2));
    const maxOrigin = size - 2 - MIN_WALKABLE_GAP;
    for (let i = 0; i < scatterBushCount; i++) {
      let attempts = 25;
      while (attempts > 0) {
        const x = MIN_WALKABLE_GAP + Math.floor(Math.random() * (maxOrigin - MIN_WALKABLE_GAP + 1));
        const z = MIN_WALKABLE_GAP + Math.floor(Math.random() * (maxOrigin - MIN_WALKABLE_GAP + 1));

        let grassClear = true;
        for (let dx = 0; dx < 2 && grassClear; dx++) {
          for (let dz = 0; dz < 2; dz++) {
            if (sGrid[(x + dx) * GRID_SCALE]?.[(z + dz) * GRID_SCALE] !== 0) {
              grassClear = false;
              break;
            }
          }
        }

        if (grassClear) {
          for (let dx = -MIN_WALKABLE_GAP; dx < 2 + MIN_WALKABLE_GAP && grassClear; dx++) {
            for (let dz = -MIN_WALKABLE_GAP; dz < 2 + MIN_WALKABLE_GAP; dz++) {
              const nx = x + dx;
              const nz = z + dz;
              if (nx < 0 || nx >= size || nz < 0 || nz >= size) continue;
              if (
                tGrid[nx][nz] !== 0 ||
                chimneyProtrusionTiles.has(`${nx},${nz}`) ||
                isWaterLogic(nx - halfSize, nz - halfSize)
              ) {
                grassClear = false;
                break;
              }
            }
          }
        }

        if (grassClear) {
          for (let dx = 0; dx < 2; dx++) {
            for (let dz = 0; dz < 2; dz++) {
              tGrid[x + dx][z + dz] = 6;
            }
          }
          const w = 1.35 + Math.random() * 0.4;
          const d = 1.35 + Math.random() * 0.4;
          const h = BUSH_MIN_HEIGHT + Math.random() * (BUSH_MAX_HEIGHT - BUSH_MIN_HEIGHT);
          objects.push({
            id: uid(`bush-scatter-${x}-${z}-${i}`),
            position: [x - halfSize + 1, h / 2, z - halfSize + 1],
            scale: [w, h, d],
            color: colors.bush[Math.floor(Math.random() * colors.bush.length)],
            type: 'bush',
          });
          break;
        }
        attempts--;
      }
    }
  }

  // Foliage (Flowers and Grass clumps) — spawn naturally on open grass tiles only
  const foliageClusterCount = Math.floor(size * (settings.ratios.foliage / 20) * 1.5);
  const flowerColors = [
    '#f43f5e',
    '#ec4899',
    '#d946ef',
    '#a855f7',
    '#8b5cf6',
    '#3b82f6',
    '#0ea5e9',
    '#ef4444',
    '#f97316',
    '#14b8a6',
    '#facc15',
  ];
  for (let i = 0; i < foliageClusterCount; i++) {
    let attempts = 20;
    while (attempts > 0) {
      const x = Math.floor(Math.random() * (size - 6)) + 3;
      const z = Math.floor(Math.random() * (size - 6)) + 3;

      // Check for a small clear grass area (2x2)
      let clusterClear = true;
      for (let dx = 0; dx < 2; dx++) {
        for (let dz = 0; dz < 2; dz++) {
          if (
            x + dx >= size ||
            z + dz >= size ||
            tGrid[x + dx][z + dz] !== 0 ||
            sGrid[(x + dx) * GRID_SCALE][(z + dz) * GRID_SCALE] !== 0 ||
            isWaterLogic(x + dx - halfSize, z + dz - halfSize)
          ) {
            clusterClear = false;
            break;
          }
        }
        if (!clusterClear) break;
      }

      if (clusterClear) {
        // Determine cluster dimensions (between 1x2 and 2x2 voxels visually)
        const cW = 1 + (Math.random() > 0.5 ? 1 : 0);
        const cD = 1 + (Math.random() > 0.5 ? 1 : 0);

        const logicX = x - halfSize + cW / 2;
        const logicZ = z - halfSize + cD / 2;

        objects.push({
          id: uid(`foliage-${x}-${z}-${i}`),
          position: [logicX, 0, logicZ],
          scale: [cW, 1.2, cD], // Taller and wider
          rotation: Math.random() * Math.PI,
          color: flowerColors[Math.floor(Math.random() * flowerColors.length)],
          type: 'foliage',
        });
        break;
      }
      attempts--;
    }
  }

  // --- BUILD 3D COLLISION BOXES ---
  objects.forEach((obj) => {
    // --- CUSTOM FENCE COLLISION (Thin 3D Boxes) ---
    if (obj.type === 'fence') {
      const logicWX = obj.position[0];
      const logicWZ = obj.position[2];
      const cellSize = 1.0 / GRID_SCALE;

      // Pillar box (1.2 tall)
      collisionGrid.insert({
        minX: logicWX - cellSize / 2,
        minY: 0,
        minZ: logicWZ - cellSize / 2,
        maxX: logicWX + cellSize / 2,
        maxY: 1.2,
        maxZ: logicWZ + cellSize / 2,
      });

      // Neighbor rails as thin boxes
      if (obj.neighbors?.s) {
        collisionGrid.insert({
          minX: logicWX - cellSize / 2,
          minY: 0,
          minZ: logicWZ + cellSize / 2,
          maxX: logicWX + cellSize / 2,
          maxY: 1.0,
          maxZ: logicWZ + cellSize * 1.5,
        });
      }
      if (obj.neighbors?.e) {
        collisionGrid.insert({
          minX: logicWX + cellSize / 2,
          minY: 0,
          minZ: logicWZ - cellSize / 2,
          maxX: logicWX + cellSize * 1.5,
          maxY: 1.0,
          maxZ: logicWZ + cellSize / 2,
        });
      }
      return;
    }

    if (obj.type === 'wheat' || obj.type === 'foliage') {
      // Wheat and foliage should be non-collidable for gameplay
      return;
    }

    if (obj.type === 'streetlamp') {
      const poleHalf = obj.scale[0] / 2;
      // Solid slender pole shaft so players cannot clip through it (still climbable via ladderZones radius 1.55)
      collisionGrid.insert({
        minX: obj.position[0] - poleHalf,
        minY: 0,
        minZ: obj.position[2] - poleHalf,
        maxX: obj.position[0] + poleHalf,
        maxY: 6.5,
        maxZ: obj.position[2] + poleHalf,
      });
      // Top lantern acts as a standable perch
      collisionGrid.insert({
        minX: obj.position[0] - 0.75,
        minY: 6.5,
        minZ: obj.position[2] - 0.75,
        maxX: obj.position[0] + 0.75,
        maxY: 6.8,
        maxZ: obj.position[2] + 0.75,
      });
      return;
    }

    let w = obj.scale[0];
    const h = obj.scale[1];
    let d = obj.scale[2];

    if (
      (obj.type === 'car' ||
        obj.type === 'tractor' ||
        obj.type === 'dumpster' ||
        obj.type === 'bin' ||
        obj.type === 'crate') &&
      obj.rotation !== undefined &&
      Math.abs(Math.sin(obj.rotation)) > 0.5
    ) {
      const temp = w;
      w = d;
      d = temp;
    }

    const posX = obj.position[0];
    const posY = obj.position[1];
    const posZ = obj.position[2];

    const topY = posY + h / 2;
    const botY = posY - h / 2;
    const isBuildingHull =
      obj.type === 'box' ||
      obj.type === 'shop' ||
      obj.type === 'factory' ||
      obj.type === 'highrise';
    const collisionTop = topY + (isBuildingHull ? 0.3 : 0);

    // Procedural building footprints using multiple collision strips
    if (obj.shape && obj.shape.active) {
      const { mask } = obj.shape;
      const mWidth = mask.length;
      const mDepth = mask[0].length;

      const startX = posX - w / 2;
      const startZ = posZ - d / 2;

      for (let i = 0; i < mWidth; i++) {
        let j = 0;
        while (j < mDepth) {
          if (mask[i][j]) {
            // Find how long this run is in Z
            let runLength = 1;
            while (j + runLength < mDepth && mask[i][j + runLength]) {
              runLength++;
            }

            // Insert a collision box for this 1xRun strip
            collisionGrid.insert({
              minX: startX + i,
              minY: botY,
              minZ: startZ + j,
              maxX: startX + i + 1,
              maxY: collisionTop,
              maxZ: startZ + j + runLength,
            });

            j += runLength;
          } else {
            j++;
          }
        }
      }
    } else {
      // Standard rectangular building: one box
      if (botY > 1.0) {
        // Elevated object → bridge grid (keep legacy behavior)
        const startXLogic = posX - w / 2;
        const startZLogic = posZ - d / 2;
        const startXHigh = Math.round((startXLogic + halfSize) * GRID_SCALE);
        const startZHigh = Math.round((startZLogic + halfSize) * GRID_SCALE);
        const wHigh = Math.round(w * GRID_SCALE);
        const dHigh = Math.round(d * GRID_SCALE);
        for (let ix = 0; ix < wHigh; ix++) {
          for (let iz = 0; iz < dHigh; iz++) {
            const gridX = startXHigh + ix;
            const gridZ = startZHigh + iz;
            if (gridX >= 0 && gridX < gridSize && gridZ >= 0 && gridZ < gridSize) {
              bGrid[gridX][gridZ] = Math.max(bGrid[gridX][gridZ], collisionTop);
            }
          }
        }
      } else {
        // Ground-level object → 3D collision box
        collisionGrid.insert({
          minX: posX - w / 2,
          minY: botY,
          minZ: posZ - d / 2,
          maxX: posX + w / 2,
          maxY: collisionTop,
          maxZ: posZ + d / 2,
          ...(obj.type === 'dumpster' ? { cushionFall: true, bounceStrength: 0 } : {}),
        });
      }
    }
  });

  // --- SECOND PASS: collision boxes for ALL DETAILS (chimneys, ACs, awnings) ---
  objects.forEach((obj) => {
    const details = [
      ...(obj.attachedChimneys || []).map((c) => ({
        ...c,
        isChimney: true,
        detailType: 'chimney',
      })),
      ...(obj.acs || []).map((a) => ({ ...a, isChimney: false, detailType: a.type })),
    ];

    details.forEach((det) => {
      let dW = det.scale[0];
      const dH = det.scale[1];
      let dD = det.scale[2];

      if (det.rotation !== undefined && Math.abs(Math.sin(det.rotation)) > 0.5) {
        const temp = dW;
        dW = dD;
        dD = temp;
      }

      const absX = obj.position[0] + det.pos[0];
      const absY = obj.position[1] + det.pos[1];
      const absZ = obj.position[2] + det.pos[2];

      const topH = absY + dH / 2;
      const botH = absY - dH / 2;

      // Insert 3D collision box for the detail
      collisionGrid.insert({
        minX: absX - dW / 2,
        minY: botH,
        minZ: absZ - dD / 2,
        maxX: absX + dW / 2,
        maxY: topH,
        maxZ: absZ + dD / 2,
      });
    });

    (obj.awnings ?? []).forEach((aw) => {
      let awW = aw.width;
      let awD = aw.depth;
      if (Math.abs(Math.sin(aw.rot[1])) > 0.5) {
        const temp = awW;
        awW = awD;
        awD = temp;
      }

      const absX = obj.position[0] + aw.pos[0];
      const absY = obj.position[1] + aw.pos[1];
      const absZ = obj.position[2] + aw.pos[2];

      collisionGrid.insert({
        minX: absX - awW / 2,
        minY: absY - AWNING_VALANCE_DROP,
        minZ: absZ - awD / 2,
        maxX: absX + awW / 2,
        maxY: absY + 0.3,
        maxZ: absZ + awD / 2,
        cushionFall: true,
        bounceStrength: 1.0,
      });
    });
  });

  // --- THIRD PASS: Collect ladder & climbable pole zones for physics ---
  const ladderZones: {
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
    faceAngle: number;
    railX: number;
    railZ: number;
    isPole?: boolean;
  }[] = [];
  objects.forEach((obj) => {
    if (obj.type === 'streetlamp') {
      const zoneRadius = 1.55;
      ladderZones.push({
        minX: obj.position[0] - zoneRadius,
        minY: 0,
        minZ: obj.position[2] - zoneRadius,
        maxX: obj.position[0] + zoneRadius,
        maxY: 6.8,
        maxZ: obj.position[2] + zoneRadius,
        faceAngle: 0,
        railX: obj.position[0],
        railZ: obj.position[2],
        isPole: true,
      });
      return;
    }

    if (!obj.ladders || obj.ladders.length === 0) return;
    obj.ladders.forEach((ladder) => {
      // Ladder pos is relative to building center (obj.position)
      const absX = obj.position[0] + ladder.pos[0];
      const absZ = obj.position[2] + ladder.pos[2];
      const buildingBottom = obj.position[1] - obj.scale[1] / 2;
      const buildingTop = obj.position[1] + obj.scale[1] / 2 + (obj.type !== 'ruin' ? 0.3 : 0);

      // Ladder rotation rotY is the facade outward normal angle.
      // Player should face INTO the wall = opposite of outward normal = rotY + PI
      const rotY = ladder.rot[1];
      let faceAngle = rotY + Math.PI;
      // Normalize to [-PI, PI]
      if (faceAngle > Math.PI) faceAngle -= Math.PI * 2;
      if (faceAngle < -Math.PI) faceAngle += Math.PI * 2;

      // The climbable zone extends slightly outward from the wall
      const zoneRadius = 2.0;
      ladderZones.push({
        minX: absX - zoneRadius,
        minY: buildingBottom,
        minZ: absZ - zoneRadius,
        maxX: absX + zoneRadius,
        maxY: buildingTop,
        maxZ: absZ + zoneRadius,
        faceAngle,
        railX: absX,
        railZ: absZ,
      });
    });
  });

  // --- DEFAULT SPAWN POINT (Menu/Preview) ---
  // Ensure we pick a real ground position in a random quadrant for the initial reveal
  const spawnQuad = (Math.floor(Math.random() * 4) + 1) as 1 | 2 | 3 | 4;
  const spawnPos = findSpawnPos(
    size,
    halfSize,
    tGrid,
    collisionGrid,
    wGrid,
    isWaterLogic,
    spawnQuad,
  );

  // Populate sGrid with Water where applicable (if not overwritten by objects)
  for (let x = 0; x < gridSize; x++) {
    for (let z = 0; z < gridSize; z++) {
      if (wGrid[x][z] === 1 && sGrid[x][z] === 0) {
        sGrid[x][z] = 1; // Water
      }
    }
  }

  return {
    objects,
    collisionGrid,
    bGrid,
    wGrid,
    sGrid,
    tGrid,
    spawnPos,
    ladderZones,
    riverOrientation: hasRiver ? riverOrientation : -1,
    riverFlow: hasRiver ? settings.riverFlow : 0,
    worldSize: size,
  };
};
