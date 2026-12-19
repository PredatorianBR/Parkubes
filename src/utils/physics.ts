import * as THREE from 'three';

// --- CONSTANTS ---
export const GRID_SCALE = 1;

export const GRAVITY = 60.0;
export const JUMP_FORCE = 18.0;
export const CLIMB_SPEED = 10.0;
export const MOVE_SPEED_BASE = 10.0;
export const ROLL_SPEED_MULT = 1.3;
export const CLIMB_THRESHOLD = 1.85;
export const MAX_CLIMB_HEIGHT = 1000.0;
export const LADDER_CLIMB_SPEED = 8.0;
export const PLAYER_HEIGHT = 4.0;
export const FLOOR_HEIGHT = PLAYER_HEIGHT * 1.5; // One floor = 6.0 units
export const GROUND_DEPTH = 4.0; // Terreno e Rio com profundidade 4
export const FALL_DAMAGE_HEIGHT = 7.0;
export const PLAYER_RADIUS = 0.8;
export const MAP_BOUND_MARGIN = PLAYER_RADIUS + 0.01;

// Water Physics
export const WATER_DEPTH_LEVEL = -2.0; // Nível de flutuação padrão (pés do boneco)
export const WATER_SURFACE_Y = -0.2; // Altura visual da superfície da água
export const WATER_MOVE_SPEED_MULT = 0.4;
export const WATER_JUMP_DAMPING = 0.6;

// Jump Limits & Physics Calculations
// Max horizontal sprint speed with full stamina = MOVE_SPEED_BASE * 1.5 = 15.0 m/s
// Flight time at same level = 2 * (JUMP_FORCE / GRAVITY) = 2 * (18 / 60) = 0.60s
// Theoretical max level jump = 15.0 * 0.60 = 9.0m
// Safe practical jump limit for AI across building gaps with margins and player radius:
export const MAX_JUMP_DISTANCE = 6.0; // 6.0m safe limit for level jumps

/**
 * Calculates the maximum safe jump distance achievable based on height difference.
 * @param heightDiff Target height minus origin height (other.y - node.y)
 * @param safetyFactor Margin factor (default 0.70)
 */
export const calculateMaxJumpDistance = (
  heightDiff: number,
  safetyFactor: number = 0.7,
): number => {
  const maxSprintSpeed = MOVE_SPEED_BASE * 1.5; // 15.0 m/s
  // Cannot jump higher than peak arc (v0^2 / 2g = 2.7m)
  if (heightDiff > 2.0) return 0;

  const discriminant = JUMP_FORCE * JUMP_FORCE - 2 * GRAVITY * heightDiff;
  if (discriminant < 0) return 0;

  const flightTime = (JUMP_FORCE + Math.sqrt(discriminant)) / GRAVITY;
  const theoreticalDist = maxSprintSpeed * flightTime;

  // Apply safety factor and clamp within safe reachable bounds [1.5m, 6.2m]
  const safeDist = theoreticalDist * safetyFactor;
  return Math.min(6.2, Math.max(1.5, safeDist));
};

// Stamina Costs & Recovery
export const STAMINA_MAX = 100.0;
export const STAMINA_JUMP_COST = 15.0;
export const STAMINA_RUN_COST = 20.0;
export const STAMINA_CLIMB_COST = 25.0; // Wall climbing / mantling
export const STAMINA_LADDER_CLIMB_COST = 10.0; // Climbing ladders (much lighter stamina drain)
export const STAMINA_RECOVERY_IDLE = 25.0;
export const STAMINA_RECOVERY_WALK = 5.0;
export const STAMINA_EXHAUSTION_THRESHOLD = 0.1;
export const STAMINA_EXHAUSTION_RECOVERY_THRESHOLD = 15.0;
export const MIN_EFFECTIVE_MOVE_RATIO = 0.15;
export const MIN_SPRINT_FORWARD_RATIO = 0.45;

export function hasEffectiveHorizontalMovement(
  actualHorizontalDist: number,
  intendedHorizontalDist: number,
): boolean {
  if (intendedHorizontalDist <= 1e-5) return false;
  return actualHorizontalDist >= Math.max(1e-4, intendedHorizontalDist * MIN_EFFECTIVE_MOVE_RATIO);
}

export function hasEffectiveSprintProgress(
  preForwardDist: number,
  postForwardDist: number,
  intendedHorizontalDist: number,
): boolean {
  if (intendedHorizontalDist <= 1e-5) return false;
  return (
    preForwardDist >= Math.max(1e-4, intendedHorizontalDist * MIN_SPRINT_FORWARD_RATIO) &&
    postForwardDist >= Math.max(1e-4, intendedHorizontalDist * MIN_EFFECTIVE_MOVE_RATIO)
  );
}

// Noise Levels
export const NOISE_IDLE = 0;
export const NOISE_WALK = 0; // Walking makes zero noise
export const NOISE_CLIMB = 0;
export const NOISE_RUN = 14.0; // Running makes noise
export const NOISE_JUMP = 10.0; // Jumping makes noise
export const NOISE_LAND = 12.0; // Landing/falling makes noise
export const NOISE_WATER_ENTER = 12.0; // Splash when entering water
export const NOISE_SWIM = 10.0; // Swimming in water makes noise
export const NOISE_WATER_EXIT = 10.0; // Exiting water onto shore makes noise

// --- 3D COLLISION BOX ---
export interface CollisionBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  cushionFall?: boolean;
  bounceStrength?: number;
}

// --- SPATIAL HASH GRID ---
const CELL_SIZE = 4; // Each spatial cell covers 4x4 world units (XZ)
const HALF_CELL_SIZE = CELL_SIZE * 0.5;
const scratchMoveDir = new THREE.Vector3();

const WATER_CHECK_POINTS: readonly [number, number][] = [
  [0, 0],
  [PLAYER_RADIUS * 0.7, 0],
  [-PLAYER_RADIUS * 0.7, 0],
  [0, PLAYER_RADIUS * 0.7],
  [0, -PLAYER_RADIUS * 0.7],
  [PLAYER_RADIUS * 0.5, PLAYER_RADIUS * 0.5],
  [-PLAYER_RADIUS * 0.5, PLAYER_RADIUS * 0.5],
  [PLAYER_RADIUS * 0.5, -PLAYER_RADIUS * 0.5],
  [-PLAYER_RADIUS * 0.5, -PLAYER_RADIUS * 0.5],
];

const EDGE_CHECK_DIRS: readonly [number, number][] = Array.from({ length: 8 }, (_, i) => {
  const angle = (i * Math.PI) / 4;
  return [Math.cos(angle), Math.sin(angle)] as const;
});

export class SpatialHashGrid {
  private cells: Map<number, number[]> = new Map();
  private boxes: CollisionBox[] = [];
  private stamps: Int32Array = new Int32Array(256);
  private currentStamp = 0;
  private worldHalf: number;

  constructor(worldSize: number) {
    this.worldHalf = Math.floor(worldSize / 2);
  }

  private key(cx: number, cz: number): number {
    return ((cx + 32768) << 16) | ((cz + 32768) & 0xffff);
  }

  private nextStamp(): number {
    this.currentStamp++;
    if (this.currentStamp >= 0x7fffffff) {
      this.stamps.fill(0);
      this.currentStamp = 1;
    }
    return this.currentStamp;
  }

  clear() {
    this.cells.clear();
    this.boxes.length = 0;
    this.currentStamp = 0;
    this.stamps.fill(0);
  }

  insert(box: CollisionBox) {
    const idx = this.boxes.length;
    this.boxes.push(box);
    if (idx >= this.stamps.length) {
      const next = new Int32Array(this.stamps.length * 2);
      next.set(this.stamps);
      this.stamps = next;
    }

    const x0 = Math.floor((box.minX + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((box.maxX + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((box.minZ + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((box.maxZ + this.worldHalf) / CELL_SIZE);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.key(cx, cz);
        let list = this.cells.get(k);
        if (!list) {
          list = [];
          this.cells.set(k, list);
        }
        list.push(idx);
      }
    }
  }

  /** Zero-allocation query writing overlapping boxes into caller-supplied `out` array */
  queryInto(x: number, z: number, radius: number, out: CollisionBox[]): number {
    out.length = 0;
    const r = radius + 0.5; // small margin
    const x0 = Math.floor((x - r + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((x + r + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((z - r + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((z + r + this.worldHalf) / CELL_SIZE);
    const stamp = this.nextStamp();
    const stamps = this.stamps;
    const boxes = this.boxes;

    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (stamps[idx] !== stamp) {
            stamps[idx] = stamp;
            out.push(boxes[idx]);
          }
        }
      }
    }
    return out.length;
  }

  /** Return all boxes that could overlap with a sphere of given radius around (x,z) */
  query(x: number, z: number, radius: number): CollisionBox[] {
    const result: CollisionBox[] = [];
    this.queryInto(x, z, radius, result);
    return result;
  }

  /** Return all boxes stored in the grid (for debug visualization) */
  getAllBoxes(): CollisionBox[] {
    return this.boxes.slice();
  }

  /** Zero-allocation lookup for the highest box top at (x, z) with top <= maxTopY */
  getHighestTopBelow(x: number, z: number, maxTopY: number): number {
    const cx = Math.floor((x + this.worldHalf) / CELL_SIZE);
    const cz = Math.floor((z + this.worldHalf) / CELL_SIZE);
    const list = this.cells.get(this.key(cx, cz));
    if (!list) return -Infinity;

    const boxes = this.boxes;
    let bestGround = -Infinity;
    for (let i = 0; i < list.length; i++) {
      const box = boxes[list[i]];
      if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
      if (box.maxY <= maxTopY && box.maxY > bestGround) {
        bestGround = box.maxY;
      }
    }
    return bestGround;
  }

  /** Zero-allocation lookup for the lowest box bottom at (x, z) (or within cylinder radius) with bottom > minBottomY */
  getLowestBottomAbove(x: number, z: number, minBottomY: number, radius: number = 0): number {
    const boxes = this.boxes;
    let ceiling = Infinity;

    if (radius <= 0) {
      const cx = Math.floor((x + this.worldHalf) / CELL_SIZE);
      const cz = Math.floor((z + this.worldHalf) / CELL_SIZE);
      const list = this.cells.get(this.key(cx, cz));
      if (!list) return Infinity;

      for (let i = 0; i < list.length; i++) {
        const box = boxes[list[i]];
        if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
        if (box.minY > minBottomY && box.minY < ceiling) {
          ceiling = box.minY;
        }
      }
      return ceiling;
    }

    const x0 = Math.floor((x - radius + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((x + radius + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((z - radius + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((z + radius + this.worldHalf) / CELL_SIZE);
    const radSq = radius * radius;

    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const box = boxes[list[i]];
          if (box.minY <= minBottomY || box.minY >= ceiling) continue;
          const closeX = Math.max(box.minX, Math.min(x, box.maxX));
          const closeZ = Math.max(box.minZ, Math.min(z, box.maxZ));
          const dx = x - closeX;
          const dz = z - closeZ;
          if (dx * dx + dz * dz < radSq) {
            ceiling = box.minY;
          }
        }
      }
    }
    return ceiling;
  }

  /** Zero-allocation lookup for fall-cushioning surfaces (awnings & dumpsters) near landing spot */
  getCushionInfoAt(
    x: number,
    z: number,
    surfaceY: number,
  ): { cushioned: boolean; bounceStrength: number } | null {
    const r = 0.45;
    const x0 = Math.floor((x - r + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((x + r + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((z - r + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((z + r + this.worldHalf) / CELL_SIZE);
    const boxes = this.boxes;

    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const box = boxes[list[i]];
          if (!box.cushionFall) continue;
          if (
            x >= box.minX - r &&
            x <= box.maxX + r &&
            z >= box.minZ - r &&
            z <= box.maxZ + r &&
            Math.abs(box.maxY - surfaceY) <= 0.35
          ) {
            return {
              cushioned: true,
              bounceStrength: box.bounceStrength ?? 0,
            };
          }
        }
      }
    }
    return null;
  }

  /** Zero-allocation 3D line-of-sight check across spatial cells along the segment corridor */
  hasLineOfSight3D(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    margin: number = 0.05,
  ): boolean {
    const segMinX = (x1 < x2 ? x1 : x2) - margin;
    const segMaxX = (x1 > x2 ? x1 : x2) + margin;
    const segMinY = y1 < y2 ? y1 : y2;
    const segMaxY = y1 > y2 ? y1 : y2;
    const segMinZ = (z1 < z2 ? z1 : z2) - margin;
    const segMaxZ = (z1 > z2 ? z1 : z2) + margin;

    const x0 = Math.floor((segMinX + this.worldHalf) / CELL_SIZE);
    const x1c = Math.floor((segMaxX + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((segMinZ + this.worldHalf) / CELL_SIZE);
    const z1c = Math.floor((segMaxZ + this.worldHalf) / CELL_SIZE);

    const dx = x2 - x1;
    const dz = z2 - z1;
    const useCorridorFilter = x1c - x0 > 1 && z1c - z0 > 1;
    const lineBound = (HALF_CELL_SIZE + margin) * (Math.abs(dx) + Math.abs(dz)) + 1e-5;
    const worldHalf = this.worldHalf;

    const stamp = this.nextStamp();
    const stamps = this.stamps;
    const boxes = this.boxes;

    for (let cx = x0; cx <= x1c; cx++) {
      const ccx = (cx + 0.5) * CELL_SIZE - worldHalf;
      const dxTerm = (ccx - x1) * dz;
      for (let cz = z0; cz <= z1c; cz++) {
        if (useCorridorFilter) {
          const ccz = (cz + 0.5) * CELL_SIZE - worldHalf;
          if (Math.abs(dxTerm - (ccz - z1) * dx) > lineBound) continue;
        }

        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (stamps[idx] === stamp) continue;
          stamps[idx] = stamp;

          const box = boxes[idx];
          if (box.maxY < segMinY || box.minY > segMaxY) continue;
          if (segmentIntersectsAABB3D(x1, y1, z1, x2, y2, z2, box, margin)) {
            return false;
          }
        }
      }
    }
    return true;
  }

  /** Zero-allocation check for frontal 3D wall height along X or Z movement pass */
  getFrontalWallTop(
    targetX: number,
    targetZ: number,
    feetY: number,
    radius: number,
    isXAxis: boolean,
  ): number {
    const r = radius + 0.5;
    const x0 = Math.floor((targetX - r + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((targetX + r + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((targetZ - r + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((targetZ + r + this.worldHalf) / CELL_SIZE);
    const radSq = radius * radius;
    const stamp = this.nextStamp();
    const stamps = this.stamps;
    const boxes = this.boxes;

    let wallTopHeight = -Infinity;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (stamps[idx] === stamp) continue;
          stamps[idx] = stamp;

          const box = boxes[idx];
          if (feetY + CLIMB_THRESHOLD >= box.maxY || feetY + PLAYER_HEIGHT <= box.minY) continue;
          const cX = Math.max(box.minX, Math.min(targetX, box.maxX));
          const cZ = Math.max(box.minZ, Math.min(targetZ, box.maxZ));
          const ddx = targetX - cX;
          const ddz = targetZ - cZ;
          if (ddx * ddx + ddz * ddz < radSq) {
            const isFrontal = isXAxis
              ? Math.abs(ddx) >= Math.abs(ddz) - 0.001
              : Math.abs(ddz) >= Math.abs(ddx) - 0.001;
            if (isFrontal && box.maxY > wallTopHeight) {
              wallTopHeight = box.maxY;
            }
          }
        }
      }
    }
    return wallTopHeight;
  }

  /** Zero-allocation check if a position is blocked by any solid collision box */
  isBlocked(x: number, y: number, z: number, checkRadius: number = PLAYER_RADIUS): boolean {
    const r = checkRadius + 0.1;
    const x0 = Math.floor((x - r + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((x + r + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((z - r + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((z + r + this.worldHalf) / CELL_SIZE);
    const radSq = checkRadius * checkRadius;
    const stamp = this.nextStamp();
    const stamps = this.stamps;
    const boxes = this.boxes;

    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (stamps[idx] === stamp) continue;
          stamps[idx] = stamp;

          const box = boxes[idx];
          if (y + 0.1 < box.maxY && y + PLAYER_HEIGHT > box.minY) {
            const closeX = Math.max(box.minX, Math.min(x, box.maxX));
            const closeZ = Math.max(box.minZ, Math.min(z, box.maxZ));
            const dx = x - closeX;
            const dz = z - closeZ;
            if (dx * dx + dz * dz < radSq) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  /** Zero-allocation cylinder vs AABB wall collision resolution */
  resolveCylinderCollision(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    radius: number = PLAYER_RADIUS,
  ): boolean {
    const r = radius + 0.2;
    const x0 = Math.floor((pos.x - r + this.worldHalf) / CELL_SIZE);
    const x1 = Math.floor((pos.x + r + this.worldHalf) / CELL_SIZE);
    const z0 = Math.floor((pos.z - r + this.worldHalf) / CELL_SIZE);
    const z1 = Math.floor((pos.z + r + this.worldHalf) / CELL_SIZE);
    const radSq = radius * radius;
    const feetY = pos.y;
    const headY = pos.y + PLAYER_HEIGHT;
    const stamp = this.nextStamp();
    const stamps = this.stamps;
    const boxes = this.boxes;
    let pushed = false;

    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (stamps[idx] === stamp) continue;
          stamps[idx] = stamp;

          const box = boxes[idx];
          if (feetY >= box.maxY - CLIMB_THRESHOLD || headY <= box.minY) continue;

          const closeX = Math.max(box.minX, Math.min(pos.x, box.maxX));
          const closeZ = Math.max(box.minZ, Math.min(pos.z, box.maxZ));
          const dx = pos.x - closeX;
          const dz = pos.z - closeZ;
          const distSq = dx * dx + dz * dz;

          if (distSq < radSq) {
            if (distSq > 0.00001) {
              const dist = Math.sqrt(distSq);
              const penetration = radius - dist;
              const nx = dx / dist;
              const nz = dz / dist;
              pos.x += nx * penetration;
              pos.z += nz * penetration;

              const velDot = vel.x * nx + vel.z * nz;
              if (velDot < 0) {
                vel.x -= velDot * nx;
                vel.z -= velDot * nz;
              }
              pushed = true;
            } else {
              const dPosX = box.maxX - pos.x + radius;
              const dNegX = pos.x - box.minX + radius;
              const dPosZ = box.maxZ - pos.z + radius;
              const dNegZ = pos.z - box.minZ + radius;
              let minDist = dPosX;
              let axisIsX = true;
              let dir = 1;
              if (dNegX < minDist) {
                minDist = dNegX;
                axisIsX = true;
                dir = -1;
              }
              if (dPosZ < minDist) {
                minDist = dPosZ;
                axisIsX = false;
                dir = 1;
              }
              if (dNegZ < minDist) {
                minDist = dNegZ;
                axisIsX = false;
                dir = -1;
              }
              if (axisIsX) {
                pos.x += dir * minDist;
                if (dir * vel.x < 0) vel.x = 0;
              } else {
                pos.z += dir * minDist;
                if (dir * vel.z < 0) vel.z = 0;
              }
              pushed = true;
            }
          }
        }
      }
    }
    return pushed;
  }
}

// --- HELPERS ---

export const worldToIndex = (val: number, halfSize: number, worldSize: number) =>
  THREE.MathUtils.clamp(Math.floor((val + halfSize) * GRID_SCALE), 0, worldSize * GRID_SCALE - 1);

export const isOutOfBounds = (x: number, z: number, halfSize: number) =>
  x < -halfSize || x > halfSize || z < -halfSize || z > halfSize;

/**
 * Get the ground (floor) height at a world position by querying 3D collision boxes.
 * Ground = top of the highest box whose top is at or below the player's feet + threshold.
 * Also handles water and bridge grids for legacy behavior.
 */
export const getTerrainHeight = (
  x: number,
  z: number,
  currentY: number,
  collisionGrid: SpatialHashGrid,
  bridgeGrid: number[][],
  waterGrid: number[][],
  worldSize: number,
  threshold: number = CLIMB_THRESHOLD,
) => {
  const halfSize = Math.floor(worldSize / 2);
  if (isOutOfBounds(x, z, halfSize)) return -Infinity;

  const ix = worldToIndex(x, halfSize, worldSize);
  const iz = worldToIndex(z, halfSize, worldSize);
  const bridgeH = bridgeGrid[ix]?.[iz] || 0;
  const isWater = waterGrid[ix]?.[iz] === 1;

  // Zero-allocation query for highest ground box below feet + threshold
  const bestGround = Math.max(
    0,
    collisionGrid.getHighestTopBelow(x, z, currentY + threshold + 0.1),
  );

  // Bridge Logic (legacy bridge grid still used for bridges)
  if (bridgeH > 0) {
    if (currentY >= bridgeH - 1.0) return Math.max(bestGround, bridgeH);
    // Under bridge
    if (isWater && bestGround <= 0) return WATER_DEPTH_LEVEL;
    return bestGround;
  }

  if (isWater && bestGround <= 0) {
    return WATER_DEPTH_LEVEL;
  }

  return bestGround;
};

/**
 * Get ceiling height above the player by querying 3D collision boxes.
 * Ceiling = bottom of the lowest box that is above the player's head.
 */
export const getCeilingHeight = (
  x: number,
  z: number,
  currentY: number,
  collisionGrid: SpatialHashGrid,
  bridgeGrid: number[][],
  worldSize: number,
  radius: number = 0,
) => {
  const halfSize = Math.floor(worldSize / 2);
  const ix = worldToIndex(x, halfSize, worldSize);
  const iz = worldToIndex(z, halfSize, worldSize);
  const bridgeH = bridgeGrid[ix]?.[iz] || 0;

  // Zero-allocation query for lowest box bottom above player's feet
  let ceiling = collisionGrid.getLowestBottomAbove(x, z, currentY, radius);

  // If under a bridge, combine with the lowest ceiling
  if (bridgeH > 0 && bridgeH > currentY && bridgeH < ceiling) {
    ceiling = bridgeH;
  }

  return ceiling;
};

/**
 * Fast 2D segment-AABB slab intersection test with character clearance margin.
 * Returns true if segment (x1, z1) -> (x2, z2) intersects box [minX, maxX] x [minZ, maxZ].
 */
export const segmentIntersectsBox = (
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  box: { minX: number; maxX: number; minZ: number; maxZ: number },
  margin: number = PLAYER_RADIUS * 0.75,
): boolean => {
  const minX = box.minX - margin;
  const maxX = box.maxX + margin;
  const minZ = box.minZ - margin;
  const maxZ = box.maxZ + margin;

  const dx = x2 - x1;
  const dz = z2 - z1;

  let tMin = 0.0;
  let tMax = 1.0;

  // X slab
  if (Math.abs(dx) < 1e-6) {
    if (x1 < minX || x1 > maxX) return false;
  } else {
    const invDx = 1.0 / dx;
    let t1 = (minX - x1) * invDx;
    let t2 = (maxX - x1) * invDx;
    if (t1 > t2) {
      const temp = t1;
      t1 = t2;
      t2 = temp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  // Z slab
  if (Math.abs(dz) < 1e-6) {
    if (z1 < minZ || z1 > maxZ) return false;
  } else {
    const invDz = 1.0 / dz;
    let t1 = (minZ - z1) * invDz;
    let t2 = (maxZ - z1) * invDz;
    if (t1 > t2) {
      const temp = t1;
      t1 = t2;
      t2 = temp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMin <= tMax && tMax >= 0.0 && tMin <= 1.0;
};

/**
 * 3D Line Segment vs AABB intersection test using the 3D Slab method.
 * Handles true 3D sight lines across varying elevations, diagonal line of sight,
 * rooftops, courtyards, and vertical obstacles.
 */
export const segmentIntersectsAABB3D = (
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  box: CollisionBox,
  margin: number = 0.0,
): boolean => {
  const minX = box.minX - margin;
  const maxX = box.maxX + margin;
  const minY = box.minY;
  const maxY = box.maxY;
  const minZ = box.minZ - margin;
  const maxZ = box.maxZ + margin;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const dz = z2 - z1;

  let tMin = 0.0;
  let tMax = 1.0;

  // X slab
  if (Math.abs(dx) < 1e-6) {
    if (x1 < minX || x1 > maxX) return false;
  } else {
    const invDx = 1.0 / dx;
    let t1 = (minX - x1) * invDx;
    let t2 = (maxX - x1) * invDx;
    if (t1 > t2) {
      const temp = t1;
      t1 = t2;
      t2 = temp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  // Y slab (Vertical 3D height intersection)
  if (Math.abs(dy) < 1e-6) {
    if (y1 < minY || y1 > maxY) return false;
  } else {
    const invDy = 1.0 / dy;
    let t1 = (minY - y1) * invDy;
    let t2 = (maxY - y1) * invDy;
    if (t1 > t2) {
      const temp = t1;
      t1 = t2;
      t2 = temp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  // Z slab
  if (Math.abs(dz) < 1e-6) {
    if (z1 < minZ || z1 > maxZ) return false;
  } else {
    const invDz = 1.0 / dz;
    let t1 = (minZ - z1) * invDz;
    let t2 = (maxZ - z1) * invDz;
    if (t1 > t2) {
      const temp = t1;
      t1 = t2;
      t2 = temp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return tMin <= tMax && tMax >= 0.0 && tMin <= 1.0;
};

/**
 * Robust 3D Line of Sight check between start (e.g. eye position) and end (target eye/torso).
 * Accurately handles elevation differences (ground to rooftop, rooftop to ground, rooftop to rooftop).
 */
export const checkLineOfSight = (
  start: THREE.Vector3,
  end: THREE.Vector3,
  collisionGrid: SpatialHashGrid,
  checkMargin: number = 0.05,
): boolean => {
  if (start.distanceToSquared(end) <= 0) return true;
  return collisionGrid.hasLineOfSight3D(
    start.x,
    start.y,
    start.z,
    end.x,
    end.y,
    end.z,
    checkMargin,
  );
};

/**
 * Helper to check if a specific position is inside a solid collision box.
 * Overlaps vertically with a character at height y and checks horizontal overlap.
 */
export const isPositionBlocked = (
  x: number,
  y: number,
  z: number,
  collisionGrid: SpatialHashGrid,
  checkRadius: number = PLAYER_RADIUS,
): boolean => {
  return collisionGrid.isBlocked(x, y, z, checkRadius);
};

/**
 * 3D AABB collision resolution: push the player's cylinder out of any overlapping boxes.
 * Uses proper 3D overlap tests – the player is modeled as a vertical cylinder.
 */
const resolveWallCollisions = (
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  world: { collisionGrid: SpatialHashGrid; bGrid: number[][]; wGrid: number[][]; size: number },
) => {
  return world.collisionGrid.resolveCylinderCollision(pos, vel, PLAYER_RADIUS);
};

// --- PHYSICS ENGINE ---

export interface EntityPhysicsState {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  isGrounded: boolean;
  isCharging: boolean;
  isRolling: boolean;
  stamina: number;
  stunned: boolean;
  stumbleTimer: number;
  stumbleVel: THREE.Vector3;
  airTimeHigh: number;
  lastFallDistance?: number;
  lastDir: THREE.Vector2;
  noiseLevel: number;
  isClimbing: boolean;
  ladderFaceAngle: number;
  isLadderSliding: boolean;
  isNearLadder: boolean;
  isLadderHanging: boolean;
  isLadderMounting: boolean;
  ladderMountTimer: number;
  isWallClimbing: boolean;
  wallClimbProgress: number;
  wallClimbDir: THREE.Vector2;
  isInWater?: boolean;
  didMoveHorizontally?: boolean;
  didSprintHorizontally?: boolean;
  landedOnCushion?: boolean;
  cushionBounce?: boolean;
}

export interface PhysicsInput {
  dt: number;
  moveDir: THREE.Vector3;
  actions: {
    jump: boolean;
    charge: boolean;
    climb: boolean;
    run: boolean;
    attemptRoll: boolean;
    ladderUp: boolean;
    ladderDown: boolean;
    grabLadder: boolean;
    allowCoyoteJump?: boolean;
  };
  stats: {
    speed: number;
    climbSpeed: number;
    jumpForceMult?: number;
    staminaDrainMult?: number;
    silentFootsteps?: boolean;
    fallImmune?: boolean;
  };
  world: {
    collisionGrid: SpatialHashGrid;
    bGrid: number[][];
    wGrid: number[][];
    size: number;
    ladderZones: {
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
    }[];
    riverOrientation: number;
    riverFlow: number;
  };
}

const isNearAnyLadderZone = (
  px: number,
  py: number,
  pz: number,
  onLadder: boolean,
  alreadyOnLadder: boolean,
  ladderMaxY: number,
  ladderZones?: PhysicsInput['world']['ladderZones'],
): boolean => {
  if ((onLadder && py < ladderMaxY - 1.2) || (alreadyOnLadder && py < ladderMaxY - 1.2)) {
    return true;
  }
  if (!ladderZones || ladderZones.length === 0) return false;
  for (let i = 0; i < ladderZones.length; i++) {
    const zone = ladderZones[i];
    if (
      px >= zone.minX - 1.5 &&
      px <= zone.maxX + 1.5 &&
      pz >= zone.minZ - 1.5 &&
      pz <= zone.maxZ + 1.5 &&
      py >= zone.minY - 1.0 &&
      py < zone.maxY - 1.2
    ) {
      return true;
    }
  }
  return false;
};

const canClimbFrontalWall = (
  targetX: number,
  targetZ: number,
  posY: number,
  radius: number,
  isXAxis: boolean,
  isWaterExit: boolean,
  isNearLadderArea: boolean,
  cGrid: SpatialHashGrid,
  world: PhysicsInput['world'],
  currentCeilingH: number = Infinity,
): boolean => {
  if (isWaterExit || isNearLadderArea) return false;
  const wallTopHeightRaw = cGrid.getFrontalWallTop(targetX, targetZ, posY, radius, isXAxis);
  if (wallTopHeightRaw === -Infinity) return false;
  const wallTopHeight = Math.max(0, wallTopHeightRaw);
  if (wallTopHeight <= posY + CLIMB_THRESHOLD || wallTopHeight > posY + PLAYER_HEIGHT + 2.5) {
    return false;
  }
  if (currentCeilingH < wallTopHeight - 0.7 + PLAYER_HEIGHT) {
    return false;
  }
  const ceilingAtLedge = getCeilingHeight(
    targetX,
    targetZ,
    wallTopHeight,
    cGrid,
    world.bGrid,
    world.size,
    radius,
  );
  return ceilingAtLedge === Infinity || ceilingAtLedge - wallTopHeight >= PLAYER_HEIGHT;
};

export const updateEntityPhysics = (
  current: EntityPhysicsState,
  input: PhysicsInput,
): EntityPhysicsState => {
  const next = current; // Mutate current state directly to avoid GC allocations
  const startPosX = current.pos.x;
  const startPosZ = current.pos.z;
  next.noiseLevel = NOISE_IDLE;
  next.lastFallDistance = 0;
  next.didMoveHorizontally = false;
  next.didSprintHorizontally = false;
  next.landedOnCushion = false;
  next.cushionBounce = false;
  const wasWallClimbing = current.isWallClimbing;
  // Reset wall climbing state each frame; it will be re-set if a ledge is actively being scaled
  next.isWallClimbing = false;
  const { dt, moveDir, actions, stats, world } = input;

  // 0. Environment Check
  const radius = PLAYER_RADIUS;
  const halfSize = Math.floor(world.size / 2);
  const mapMinBound = -halfSize + MAP_BOUND_MARGIN;
  const mapMaxBound = halfSize - MAP_BOUND_MARGIN;

  let pointsInWater = 0;
  for (let i = 0; i < WATER_CHECK_POINTS.length; i++) {
    const [ox, oz] = WATER_CHECK_POINTS[i];
    const ix = worldToIndex(next.pos.x + ox, halfSize, world.size);
    const iz = worldToIndex(next.pos.z + oz, halfSize, world.size);
    if (world.wGrid[ix]?.[iz] === 1) {
      pointsInWater++;
    }
  }

  const waterRatio = pointsInWater / WATER_CHECK_POINTS.length;
  const isInWater = waterRatio > 0 && next.pos.y < -0.3;
  const wasInWater = !!current.isInWater;
  next.isInWater = isInWater;

  const staminaDrainMult = stats.staminaDrainMult ?? 1.0;
  const silentFootsteps = Boolean(stats.silentFootsteps);
  const fallImmune = Boolean(stats.fallImmune);
  const jumpForceMult = stats.jumpForceMult ?? 1.0;

  // Water Noise Events (Entering, Exiting, Swimming)
  if (!silentFootsteps) {
    if (!wasInWater && isInWater) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_WATER_ENTER);
    } else if (wasInWater && !isInWater) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_WATER_EXIT);
    } else if (isInWater && (moveDir.lengthSq() > 0.05 || actions.jump)) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_SWIM);
    }
  }

  const cGrid = world.collisionGrid;

  // --- CURRENT FLOW (MOVED TO END) ---
  // Moved to end of function to ensure it persists

  // 1. Status Effects (Stun / Stumble)
  if (next.stunned) {
    next.isClimbing = false;
    next.isLadderSliding = false;
    next.isLadderHanging = false;
    next.isLadderMounting = false;
    next.isWallClimbing = false;
    next.ladderMountTimer = 0;
    next.stamina = Math.min(STAMINA_MAX, next.stamina + STAMINA_RECOVERY_IDLE * dt);
    next.pos.x = THREE.MathUtils.clamp(next.pos.x, mapMinBound, mapMaxBound);
    next.pos.z = THREE.MathUtils.clamp(next.pos.z, mapMinBound, mapMaxBound);
    const groundH = getTerrainHeight(
      next.pos.x,
      next.pos.z,
      next.pos.y,
      cGrid,
      world.bGrid,
      world.wGrid,
      world.size,
      CLIMB_THRESHOLD,
    );

    if (next.stumbleTimer > 0) next.stumbleTimer -= dt;

    if (next.stumbleVel.lengthSq() > 0.01 && next.isGrounded) {
      const dx = next.stumbleVel.x * dt;
      const dz = next.stumbleVel.z * dt;
      let targetX = next.pos.x + dx;
      let targetZ = next.pos.z + dz;
      if (targetX < mapMinBound) {
        targetX = mapMinBound;
        if (next.stumbleVel.x < 0) next.stumbleVel.x = 0;
      } else if (targetX > mapMaxBound) {
        targetX = mapMaxBound;
        if (next.stumbleVel.x > 0) next.stumbleVel.x = 0;
      }
      if (targetZ < mapMinBound) {
        targetZ = mapMinBound;
        if (next.stumbleVel.z < 0) next.stumbleVel.z = 0;
      } else if (targetZ > mapMaxBound) {
        targetZ = mapMaxBound;
        if (next.stumbleVel.z > 0) next.stumbleVel.z = 0;
      }
      const tH = getTerrainHeight(
        targetX,
        targetZ,
        next.pos.y,
        cGrid,
        world.bGrid,
        world.wGrid,
        world.size,
        CLIMB_THRESHOLD,
      );

      if (tH > -Infinity && tH <= next.pos.y + 0.5) {
        next.pos.x = targetX;
        next.pos.z = targetZ;
      } else {
        next.stumbleVel.set(0, 0, 0);
      }

      // Higher friction in water
      const friction = isInWater ? 8.0 : 5.0;
      const drag = Math.max(0, 1.0 - friction * dt);
      next.stumbleVel.multiplyScalar(drag);

      const hitWall = resolveWallCollisions(next.pos, next.vel, world);
      if (hitWall) next.stumbleVel.set(0, 0, 0);
    } else {
      next.stumbleVel.set(0, 0, 0);
    }

    if (next.pos.y > groundH) {
      const prevStunY = next.pos.y;
      next.vel.y -= GRAVITY * dt;
      next.pos.y += next.vel.y * dt;
      if (next.vel.y > 0) {
        const stunCeilingH = getCeilingHeight(
          next.pos.x,
          next.pos.z,
          prevStunY,
          cGrid,
          world.bGrid,
          world.size,
          radius,
        );
        if (next.pos.y + PLAYER_HEIGHT > stunCeilingH) {
          next.pos.y = Math.max(prevStunY, stunCeilingH - PLAYER_HEIGHT - 0.01);
          next.vel.y = 0;
        }
      }
      if (next.pos.y <= groundH) {
        next.pos.y = groundH;
        next.vel.y = 0;
        next.isGrounded = true;
      }
      resolveWallCollisions(next.pos, next.vel, world);
    } else {
      next.pos.y = groundH;
      next.vel.y = 0;
      next.isGrounded = true;
    }

    next.pos.x = THREE.MathUtils.clamp(next.pos.x, mapMinBound, mapMaxBound);
    next.pos.z = THREE.MathUtils.clamp(next.pos.z, mapMinBound, mapMaxBound);
    next.isCharging = false;
    next.isRolling = false;
    return next;
  } else {
    next.stumbleTimer = 0;
    next.stumbleVel.set(0, 0, 0);
  }

  // 2. Vertical Physics
  const ceilingH = getCeilingHeight(
    next.pos.x,
    next.pos.z,
    next.pos.y,
    cGrid,
    world.bGrid,
    world.size,
    radius,
  );

  if (!next.isGrounded) {
    if (current.isClimbing || current.isLadderSliding || current.isLadderHanging) {
      next.airTimeHigh = next.pos.y;
    } else {
      // Variable jump height: if moving upwards and jump key is released, apply increased gravity multiplier
      const gravityMultiplier = next.vel.y > 0 && !actions.jump ? 3.0 : 1.0;
      next.vel.y -= GRAVITY * gravityMultiplier * dt;
      next.airTimeHigh = Math.max(next.airTimeHigh, next.pos.y);
    }
  }

  // Charge logic
  if (actions.charge && next.isGrounded && !next.isRolling) {
    next.isCharging = true;
  } else {
    next.isCharging = false;
  }

  // --- LADDER ZONE DETECTION (early, so jump can be suppressed) ---
  const alreadyOnLadder = current.isClimbing || current.isLadderHanging || current.isLadderSliding;
  let onLadder = false;
  let matchedLadderAngle = 0;
  let matchedLadderIsPole = false;
  let railX = 0,
    railZ = 0,
    ladderMinY = 0,
    ladderMaxY = 0;
  if (world.ladderZones && world.ladderZones.length > 0) {
    const px = next.pos.x;
    const py = next.pos.y;
    const pz = next.pos.z;

    for (let i = 0; i < world.ladderZones.length; i++) {
      const zone = world.ladderZones[i];
      // XZ containment check
      if (px < zone.minX || px > zone.maxX || pz < zone.minZ || pz > zone.maxZ) continue;

      if (!alreadyOnLadder) {
        if (zone.isPole) {
          // On top of (or jumping / coyote-jumping off) a freestanding pole:
          // never suppress directional jumps or snap back onto the center perch (allow all 360° jumps).
          if (py >= zone.maxY - 0.4) continue;
        } else {
          // Building ladder: do not attach when on/above the roof unless explicitly grounded and pressing ladderDown.
          const isMountingDownFromRoof =
            next.isGrounded &&
            actions.ladderDown &&
            py >= zone.maxY - 0.25 &&
            py <= zone.maxY + 0.5;
          if (!isMountingDownFromRoof && py >= zone.maxY - 0.25) continue;
        }
      }

      if (py >= zone.minY - 1.0 && py <= zone.maxY + 2.0) {
        onLadder = true;
        matchedLadderAngle = zone.faceAngle;
        matchedLadderIsPole = Boolean(zone.isPole);
        railX = zone.railX;
        railZ = zone.railZ;
        ladderMinY = zone.minY;
        ladderMaxY = zone.maxY;
        break;
      }
    }
  }

  const expectedSprintFactor =
    actions.run && next.stamina > 0 && !next.isCharging && !next.isRolling
      ? 1.0 + 0.65 * Math.max(0, Math.min(1, next.stamina / STAMINA_MAX))
      : 1.0;
  const expectedGroundStep = stats.speed * MOVE_SPEED_BASE * expectedSprintFactor * dt;
  const minProbeBound = -halfSize + PLAYER_RADIUS + 0.01;
  const maxProbeBound = halfSize - PLAYER_RADIUS - 0.01;

  // Suppress ground jump when pressing climb directly against a climbable wall (matches ladder behavior)
  let suppressJumpForWallClimb = false;
  if (
    next.isGrounded &&
    !next.isRolling &&
    !isInWater &&
    !onLadder &&
    !alreadyOnLadder &&
    actions.climb &&
    next.stamina > 0 &&
    moveDir.lengthSq() > 0.01
  ) {
    const nearLadder = isNearAnyLadderZone(
      next.pos.x,
      next.pos.y,
      next.pos.z,
      onLadder,
      alreadyOnLadder,
      ladderMaxY,
      world.ladderZones,
    );
    if (!nearLadder) {
      if (moveDir.x !== 0) {
        const tx = next.pos.x + moveDir.x * expectedGroundStep;
        if (
          tx >= minProbeBound &&
          tx <= maxProbeBound &&
          next.pos.z >= minProbeBound &&
          next.pos.z <= maxProbeBound &&
          canClimbFrontalWall(
            tx,
            next.pos.z,
            next.pos.y,
            radius,
            true,
            false,
            false,
            cGrid,
            world,
            ceilingH,
          )
        ) {
          suppressJumpForWallClimb = true;
        }
      }
      if (!suppressJumpForWallClimb && moveDir.z !== 0) {
        const tz = next.pos.z + moveDir.z * expectedGroundStep;
        if (
          next.pos.x >= minProbeBound &&
          next.pos.x <= maxProbeBound &&
          tz >= minProbeBound &&
          tz <= maxProbeBound &&
          canClimbFrontalWall(
            next.pos.x,
            tz,
            next.pos.y,
            radius,
            false,
            false,
            false,
            cGrid,
            world,
            ceilingH,
          )
        ) {
          suppressJumpForWallClimb = true;
        }
      }
    }
  }

  // Jump — suppress if grabbing a ladder or scaling a frontal wall from ground, or inside water
  const suppressJumpForLadder = onLadder && actions.grabLadder && !alreadyOnLadder;
  const canJumpSurface = next.isGrounded || (!!actions.allowCoyoteJump && next.vel.y <= 0.5);
  if (
    actions.jump &&
    canJumpSurface &&
    !next.isRolling &&
    !suppressJumpForLadder &&
    !suppressJumpForWallClimb &&
    !isInWater
  ) {
    if (next.pos.y + PLAYER_HEIGHT + 0.1 < ceilingH) {
      const jumpCost = STAMINA_JUMP_COST * staminaDrainMult;
      if (jumpCost <= 0 || next.stamina >= jumpCost) {
        const jumpForce = JUMP_FORCE * jumpForceMult;

        // Align jump trajectory immediately with input direction (or clear lastDir if stationary)
        if (moveDir.lengthSq() >= 0.01) {
          next.lastDir.set(moveDir.x, moveDir.z).normalize();
        } else {
          next.lastDir.set(0, 0);
        }

        next.vel.y = jumpForce;
        next.isGrounded = false;
        next.isCharging = false;
        if (!silentFootsteps) {
          next.noiseLevel = Math.max(next.noiseLevel, NOISE_JUMP);
        }
        next.stamina = Math.max(0, next.stamina - jumpCost);
      }
    }
  }

  if (!matchedLadderIsPole && next.pos.y + PLAYER_HEIGHT > ceilingH && next.vel.y > 0) {
    next.pos.y = Math.max(next.pos.y - 0.05, ceilingH - PLAYER_HEIGHT - 0.01);
    next.vel.y = 0;
  }

  if (onLadder && !isInWater) {
    next.isNearLadder = true;
    next.ladderFaceAngle = matchedLadderAngle;

    // Release / Jump off climbable surface
    if (alreadyOnLadder && !actions.grabLadder) {
      if (actions.jump) {
        // Active jump off ladder
        next.vel.y = JUMP_FORCE * 0.7;
        const pushOut = 1.2;
        next.pos.x -= Math.sin(matchedLadderAngle) * pushOut;
        next.pos.z -= Math.cos(matchedLadderAngle) * pushOut;
      } else {
        // Soft drop off ladder (no jump velocity)
        next.vel.y = 0;
      }
      next.isGrounded = false;
      next.isClimbing = false;
      next.isLadderSliding = false;
      next.isLadderHanging = false;
      next.isLadderMounting = false;
    } else {
      // Climbable surface movement intent: To mount a ladder when not on it, explicit grab (actions.grabLadder) via JUMP is strictly required
      const canMount = alreadyOnLadder || actions.grabLadder;
      const isMovingUp =
        canMount &&
        (staminaDrainMult <= 0 || next.stamina > 0) &&
        (actions.grabLadder ||
          (alreadyOnLadder && (actions.ladderUp || moveDir.lengthSq() > 0.1))) &&
        !actions.ladderDown;
      const isMovingDown = canMount && actions.ladderDown && next.pos.y > ladderMinY + 0.1;

      const canRiseUnderCeiling =
        matchedLadderIsPole || next.pos.y + PLAYER_HEIGHT + 0.02 < ceilingH;

      // TOP DISMOUNT: entity reaches top ledge while climbing up (must NOT trigger when descending from roof)
      if (
        canMount &&
        !isMovingDown &&
        (isMovingUp || alreadyOnLadder) &&
        next.pos.y >= ladderMaxY - 0.6
      ) {
        next.pos.y = Math.min(ladderMaxY + 0.35, next.pos.y + 8.0 * dt);
        if (matchedLadderIsPole) {
          const alignSpeed = Math.min(1.0, 10.0 * dt);
          next.pos.x += (railX - next.pos.x) * alignSpeed;
          next.pos.z += (railZ - next.pos.z) * alignSpeed;
        } else {
          const dirX = Math.sin(matchedLadderAngle);
          const dirZ = Math.cos(matchedLadderAngle);
          next.pos.x += dirX * 5.0 * dt;
          next.pos.z += dirZ * 5.0 * dt;
        }
        next.vel.y = 0;

        const roofH = getTerrainHeight(
          next.pos.x,
          next.pos.z,
          next.pos.y + 0.5,
          cGrid,
          world.bGrid,
          world.wGrid,
          world.size,
          2.0,
        );
        if (next.pos.y >= ladderMaxY - 0.15 && (matchedLadderIsPole || roofH > ladderMinY + 0.5)) {
          next.pos.y = Math.max(ladderMaxY, roofH);
          if (matchedLadderIsPole) {
            next.pos.x = railX;
            next.pos.z = railZ;
          }
          next.isClimbing = false;
          next.isLadderHanging = false;
          next.isLadderMounting = false;
          next.isLadderSliding = false;
          next.isGrounded = true;
        } else {
          next.isClimbing = true;
          next.isLadderHanging = false;
          next.isLadderSliding = false;
          next.isGrounded = false;
        }
      } else if (isMovingUp && canRiseUnderCeiling && next.pos.y < ladderMaxY - 0.1) {
        // Climb up climbable surface smoothly
        next.vel.y = CLIMB_SPEED;
        next.isClimbing = true;
        next.isLadderSliding = false;
        next.isLadderHanging = false;
        next.isGrounded = false;
        next.stamina = Math.max(
          0,
          next.stamina - STAMINA_LADDER_CLIMB_COST * staminaDrainMult * dt,
        );
        next.noiseLevel = Math.max(next.noiseLevel, NOISE_CLIMB);

        // Soft alignment to keep character flush against ladder surface (eliminates 1-block offset)
        const alignSpeed = Math.min(1.0, 8.0 * dt);
        next.pos.x += (railX - next.pos.x) * alignSpeed;
        next.pos.z += (railZ - next.pos.z) * alignSpeed;
      } else if (isMovingDown) {
        // Slide / climb down climbable surface smoothly (including mounting from roof edge)
        const startingFromRoof = next.pos.y >= ladderMaxY - 0.3;
        const alignRate = startingFromRoof ? 14.0 : 8.0;
        const alignSpeed = Math.min(1.0, alignRate * dt);
        next.pos.x += (railX - next.pos.x) * alignSpeed;
        next.pos.z += (railZ - next.pos.z) * alignSpeed;

        next.vel.y = -10.0;
        next.isClimbing = false;
        next.isLadderSliding = true;
        next.isLadderHanging = false;
        next.isLadderMounting = startingFromRoof;
        next.isGrounded = false;

        if (next.pos.y <= ladderMinY + 0.2) {
          next.pos.y = ladderMinY;
          next.vel.y = 0;
          next.isLadderSliding = false;
          next.isLadderMounting = false;
          next.isGrounded = true;
        }
      } else if (
        alreadyOnLadder &&
        next.pos.y > ladderMinY + 0.1 &&
        next.pos.y < ladderMaxY - 0.6
      ) {
        // Hang / cling on climbable surface when stationary
        next.vel.y = 0;
        next.isClimbing = true;
        next.isLadderHanging = true;
        next.isLadderSliding = false;
        next.isLadderMounting = false;
        next.isGrounded = false;
        next.stamina = Math.min(STAMINA_MAX, next.stamina + STAMINA_RECOVERY_WALK * dt);

        const alignSpeed = Math.min(1.0, 8.0 * dt);
        next.pos.x += (railX - next.pos.x) * alignSpeed;
        next.pos.z += (railZ - next.pos.z) * alignSpeed;
      }
    }

    if (!matchedLadderIsPole && next.pos.y + PLAYER_HEIGHT > ceilingH && next.vel.y > 0) {
      next.pos.y = Math.max(next.pos.y - 0.05, ceilingH - PLAYER_HEIGHT - 0.01);
      next.vel.y = 0;
    }
  } else if (!onLadder && alreadyOnLadder) {
    // Player left the ladder zone while in a ladder state → clear states
    next.isClimbing = false;
    next.isLadderSliding = false;
    next.isLadderHanging = false;
    next.isLadderMounting = false;
    next.ladderMountTimer = 0;
  }

  // 3. Horizontal Movement
  // Apply Water Speed Penalty
  const moveSpeedMult = isInWater ? WATER_MOVE_SPEED_MULT : 1.0;

  let speed = stats.speed * MOVE_SPEED_BASE * moveSpeedMult * dt;
  const currentMoveDir = scratchMoveDir.copy(moveDir);

  if (next.isRolling) {
    currentMoveDir.set(next.lastDir.x, 0, next.lastDir.y).normalize();
    speed *= ROLL_SPEED_MULT;
  } else if (
    !next.isGrounded &&
    !next.isClimbing &&
    !next.isLadderSliding &&
    !next.isLadderHanging &&
    !next.isWallClimbing
  ) {
    // Allow smooth directional steering/correction in air while preserving takeoff momentum
    if (moveDir.lengthSq() > 0.01) {
      const mLen = Math.hypot(moveDir.x, moveDir.z);
      const targetDirX = mLen > 0.001 ? moveDir.x / mLen : next.lastDir.x;
      const targetDirZ = mLen > 0.001 ? moveDir.z / mLen : next.lastDir.y;
      if (next.lastDir.lengthSq() < 0.01 || wasWallClimbing) {
        next.lastDir.set(targetDirX, targetDirZ);
      } else {
        const steerAlpha = Math.min(1.0, dt * 8.0);
        next.lastDir.x += (targetDirX - next.lastDir.x) * steerAlpha;
        next.lastDir.y += (targetDirZ - next.lastDir.y) * steerAlpha;
        if (next.lastDir.lengthSq() > 0.0001) next.lastDir.normalize();
      }
      currentMoveDir.set(next.lastDir.x, 0, next.lastDir.y);
      if (currentMoveDir.lengthSq() > 0) currentMoveDir.normalize();
    } else {
      currentMoveDir.set(next.lastDir.x, 0, next.lastDir.y);
      if (currentMoveDir.lengthSq() > 0) currentMoveDir.normalize();
    }
  }

  let drainedGroundSprint = false;
  let shouldRecoverStamina = false;
  const isMoving = currentMoveDir.lengthSq() > 0;
  const wasGroundedBeforeMove = next.isGrounded;
  const isLadderState = next.isClimbing || next.isLadderSliding || next.isLadderHanging;

  // Running in water drains stamina but doesn't give much speed boost (actual stamina update is deferred until after wall-climb & collision checks)
  if (!isLadderState && !wasWallClimbing) {
    if (actions.run && next.stamina > 0 && isMoving && !next.isCharging && !next.isRolling) {
      const staminaFactor = Math.max(0, Math.min(1, next.stamina / STAMINA_MAX));
      if (!next.isGrounded) {
        // Scale air sprint speed with stamina (100% -> 1.55x, 0% -> 1.05x) without extra stamina drain
        speed *= 1.05 + 0.5 * staminaFactor;
      } else {
        // Scale ground sprint speed with stamina: 100% -> 1.65x, 50% -> 1.325x, 0% -> 1.0x (fast walk, no sprint)
        speed *= 1.0 + 0.65 * staminaFactor;
        drainedGroundSprint = true;
      }
    } else {
      shouldRecoverStamina = true;
    }
  }

  let steppedUpH = -Infinity;

  if (isMoving) {
    if (!next.isRolling) {
      next.lastDir.set(currentMoveDir.x, currentMoveDir.z).normalize();
    }

    const startX = next.pos.x;
    const startZ = next.pos.z;

    // Pre-allocate axes to avoid new vector creation in hot loop
    const moveAxisX = currentMoveDir.x;
    const moveAxisZ = currentMoveDir.z;

    const minBound = mapMinBound;
    const maxBound = mapMaxBound;

    // 2 passes for movement on X and Z axis
    for (let pass = 0; pass < 2; pass++) {
      const isXAxis = pass === 0;
      const axisVal = isXAxis ? moveAxisX : moveAxisZ;

      if (axisVal === 0) continue;

      let targetX = next.pos.x + (isXAxis ? axisVal * speed : 0);
      let targetZ = next.pos.z + (!isXAxis ? axisVal * speed : 0);

      // Only clamp/block movement pushing FURTHER out of bounds on the active axis;
      // always allow sliding along the orthogonal axis or recovering back inward.
      if (isXAxis) {
        if (axisVal < 0 && targetX < minBound) {
          if (next.pos.x <= minBound) continue;
          targetX = minBound;
        } else if (axisVal > 0 && targetX > maxBound) {
          if (next.pos.x >= maxBound) continue;
          targetX = maxBound;
        }
      } else {
        if (axisVal < 0 && targetZ < minBound) {
          if (next.pos.z <= minBound) continue;
          targetZ = minBound;
        } else if (axisVal > 0 && targetZ > maxBound) {
          if (next.pos.z >= maxBound) continue;
          targetZ = maxBound;
        }
      }

      // With higher resolution, we check slightly further ahead
      const lookAheadDist = PLAYER_RADIUS + 0.1;
      const checkX = next.pos.x + (isXAxis ? (axisVal > 0 ? lookAheadDist : -lookAheadDist) : 0);
      const checkZ = next.pos.z + (!isXAxis ? (axisVal > 0 ? lookAheadDist : -lookAheadDist) : 0);
      const clampedCheckX = THREE.MathUtils.clamp(checkX, -halfSize + 0.05, halfSize - 0.05);
      const clampedCheckZ = THREE.MathUtils.clamp(checkZ, -halfSize + 0.05, halfSize - 0.05);

      const targetH = getTerrainHeight(
        clampedCheckX,
        clampedCheckZ,
        next.pos.y,
        cGrid,
        world.bGrid,
        world.wGrid,
        world.size,
        CLIMB_THRESHOLD,
      );

      let heightDiff = targetH - next.pos.y;
      const isAbyss = targetH === -Infinity;

      // Water exit: detect when player is in water and moving toward dry land
      // Use generous threshold covering full water depth + margin
      const isWaterExit =
        isInWater && heightDiff > 0 && heightDiff <= Math.abs(WATER_DEPTH_LEVEL) + 1.0;

      // 3D Wall Check: zero-allocation query of frontal collision boxes at the target position
      const wallTopHeightRaw = cGrid.getFrontalWallTop(
        targetX,
        targetZ,
        next.pos.y,
        radius,
        isXAxis,
      );
      const isBlockedBy3DWall = wallTopHeightRaw !== -Infinity;
      const wallTopHeight = isBlockedBy3DWall ? Math.max(0, wallTopHeightRaw) : 0;

      // If 3D wall detected, use the actual wall top for height difference
      // But skip this override during water exit — the shore is not a "wall"
      if (isBlockedBy3DWall && wallTopHeight > next.pos.y + CLIMB_THRESHOLD && !isWaterExit) {
        heightDiff = wallTopHeight - next.pos.y;
      }

      const isNearLadderArea = isNearAnyLadderZone(
        next.pos.x,
        next.pos.y,
        next.pos.z,
        onLadder,
        alreadyOnLadder,
        ladderMaxY,
        world.ladderZones,
      );

      // Se o muro for alto o suficiente para bloquear, mas o topo estiver abaixo da cabeça do jogador (pos.y + PLAYER_HEIGHT)
      // Cancela a escalada de borda se o jogador estiver em uma escada ou área de escada (!isNearLadderArea) ou sem stamina
      const climbingLedge =
        actions.climb &&
        (staminaDrainMult <= 0 || next.stamina > 0) &&
        next.pos.y + PLAYER_HEIGHT + 0.02 < ceilingH &&
        canClimbFrontalWall(
          targetX,
          targetZ,
          next.pos.y,
          radius,
          isXAxis,
          isWaterExit,
          isNearLadderArea,
          cGrid,
          world,
          ceilingH,
        );

      if (climbingLedge) {
        next.vel.y = Math.max(next.vel.y, CLIMB_SPEED);
        if (!next.isWallClimbing) {
          next.stamina = Math.max(0, next.stamina - STAMINA_CLIMB_COST * staminaDrainMult * dt);
          next.wallClimbProgress = Math.min(1.0, next.wallClimbProgress + dt * 3.0);
        }
        // Track wall climbing state for animation
        next.isWallClimbing = true;
        if (isXAxis) {
          next.wallClimbDir.set(Math.sign(axisVal), 0);
        } else {
          next.wallClimbDir.set(0, Math.sign(axisVal));
        }
      }

      // Water exit & ledge climbing bypass horizontal wall blocking for smooth ledge vaulting
      const isWall =
        (heightDiff > CLIMB_THRESHOLD && !isWaterExit && !climbingLedge) ||
        (isBlockedBy3DWall && !isWaterExit && !climbingLedge);

      const ceilingAtTarget = getCeilingHeight(
        targetX,
        targetZ,
        Math.max(targetH, next.pos.y),
        cGrid,
        world.bGrid,
        world.size,
        radius,
      );
      const hasHeadroom =
        ceilingAtTarget === Infinity ||
        ceilingAtTarget - Math.max(targetH, next.pos.y) >= PLAYER_HEIGHT;

      const canAdvance = climbingLedge ? hasHeadroom : !isWall && !isAbyss && hasHeadroom;

      if (canAdvance) {
        const effectiveTargetH = climbingLedge ? Math.max(targetH, wallTopHeight) : targetH;
        const effectiveHeightDiff = effectiveTargetH - next.pos.y;
        const canStepUp =
          effectiveHeightDiff <= CLIMB_THRESHOLD ||
          isWaterExit ||
          (climbingLedge && next.pos.y >= wallTopHeight - 0.7);

        if (effectiveTargetH > next.pos.y + 0.05 && canStepUp) {
          if (isWaterExit) {
            // Smooth but fast rise out of water
            const lerpSpeed = 6.0 * dt;
            next.pos.y = next.pos.y + (effectiveTargetH - next.pos.y) * Math.min(lerpSpeed, 1.0);
            next.vel.y = Math.max(next.vel.y, 3.0); // upward boost to help climb out
          } else if (climbingLedge || next.vel.y <= 0.1) {
            next.pos.y = effectiveTargetH;
            next.vel.y = 0;
            next.isGrounded = true;
          }
        }
        if (
          canStepUp &&
          effectiveTargetH >= next.pos.y - 0.15 &&
          effectiveTargetH > 0.5 &&
          !isWaterExit &&
          (climbingLedge || next.vel.y <= 0.1)
        ) {
          steppedUpH = Math.max(steppedUpH, effectiveTargetH);
          next.pos.y = Math.max(next.pos.y, effectiveTargetH);
          next.vel.y = Math.min(0, next.vel.y);
          next.isGrounded = true;
        }
        if (!climbingLedge || canStepUp) {
          next.pos.x = targetX;
          next.pos.z = targetZ;
        }
      }
    }

    if (next.isClimbing || next.isLadderSliding || next.isLadderHanging) {
      next.pos.x = startX;
      next.pos.z = startZ;
    }

    // --- WATER EDGE AUTO-CLIMB ---
    // When player is in water, grounded, and moving toward shore,
    // give an upward velocity boost to help them climb out automatically
    if (isInWater && next.isGrounded && next.pos.y <= WATER_DEPTH_LEVEL + 0.1) {
      const aheadX = next.pos.x + next.lastDir.x * (PLAYER_RADIUS + 0.5);
      const aheadZ = next.pos.z + next.lastDir.y * (PLAYER_RADIUS + 0.5);
      const aheadIx = worldToIndex(aheadX, halfSize, world.size);
      const aheadIz = worldToIndex(aheadZ, halfSize, world.size);
      const aheadIsWater = world.wGrid[aheadIx]?.[aheadIz] === 1;

      // If dry land is ahead, push player upward
      if (!aheadIsWater) {
        next.vel.y = Math.max(next.vel.y, 8.0);
        next.isGrounded = false;
      }
    }
  }

  const prevPosY = next.pos.y;
  next.pos.y += next.vel.y * dt;

  // Enforce ceiling collision AFTER horizontal movement & vertical integration (before landing/wall-push).
  // Query from prevPosY so high upward velocity or large dt can never tunnel past thin overhangs like awnings.
  if (!matchedLadderIsPole && next.vel.y > 0) {
    const postMoveCeilingH = getCeilingHeight(
      next.pos.x,
      next.pos.z,
      prevPosY,
      cGrid,
      world.bGrid,
      world.size,
      radius,
    );
    if (next.pos.y + PLAYER_HEIGHT > postMoveCeilingH) {
      next.pos.y = Math.max(prevPosY, postMoveCeilingH - PLAYER_HEIGHT - 0.01);
      next.vel.y = 0;
    }
  }

  // 6. Landing / Grounding
  let groundH = getTerrainHeight(
    next.pos.x,
    next.pos.z,
    next.pos.y,
    cGrid,
    world.bGrid,
    world.wGrid,
    world.size,
    onLadder ? -0.1 : 2.0,
  );

  if (isMoving && next.vel.y <= 2.0) {
    const frontX = next.pos.x + currentMoveDir.x * (PLAYER_RADIUS * 0.75);
    const frontZ = next.pos.z + currentMoveDir.z * (PLAYER_RADIUS * 0.75);
    const frontGroundH = getTerrainHeight(
      frontX,
      frontZ,
      next.pos.y,
      cGrid,
      world.bGrid,
      world.wGrid,
      world.size,
      onLadder ? -0.1 : 2.0,
    );
    if (
      frontGroundH > groundH &&
      frontGroundH <= next.pos.y + 1.2 &&
      next.pos.y >= frontGroundH - 1.2
    ) {
      groundH = frontGroundH;
    }
  }

  if (steppedUpH > groundH) {
    groundH = steppedUpH;
  }

  // Prevent snapping up to walls while moving: re-query below pos.y + 1.2 instead of dropping to 0
  if (groundH > next.pos.y + 1.2) {
    groundH = getTerrainHeight(
      next.pos.x,
      next.pos.z,
      next.pos.y,
      cGrid,
      world.bGrid,
      world.wGrid,
      world.size,
      onLadder ? -0.1 : 1.2,
    );
    if (groundH > next.pos.y + 1.2) {
      groundH = -Infinity;
    }
  }

  const safeGround = groundH === -Infinity ? 0 : groundH;

  if (next.pos.y <= safeGround) {
    const fallDist = Math.max(0, next.airTimeHigh - safeGround);
    if (!next.isGrounded) {
      next.lastFallDistance = fallDist;
    }

    const isClimbingState = next.isClimbing || next.isLadderSliding || next.isLadderHanging;
    const cushion =
      !next.isGrounded &&
      next.vel.y < -4.0 &&
      safeGround > WATER_DEPTH_LEVEL + 0.1 &&
      !isClimbingState
        ? cGrid.getCushionInfoAt(next.pos.x, next.pos.z, safeGround)
        : null;

    let didCushionBounce = false;

    if (cushion?.cushioned) {
      next.landedOnCushion = true;
      next.stunned = false;
      if (!silentFootsteps) {
        next.noiseLevel = Math.max(next.noiseLevel, NOISE_LAND * 0.5);
      }
      if (cushion.bounceStrength > 0 && fallDist > 2.5) {
        didCushionBounce = true;
        next.vel.y = Math.min(12.5, Math.max(7.5, fallDist * 0.72 * cushion.bounceStrength));
        next.pos.y = safeGround + 0.05;
        next.isGrounded = false;
        next.airTimeHigh = safeGround;
        next.cushionBounce = true;
        next.isWallClimbing = false;
        next.wallClimbProgress = 0;
      }
    } else if (
      !next.isGrounded &&
      next.vel.y < -5.0 &&
      safeGround > WATER_DEPTH_LEVEL + 0.1 &&
      !isClimbingState
    ) {
      if (fallDist > FALL_DAMAGE_HEIGHT) {
        if (fallImmune) {
          next.landedOnCushion = true;
          next.stunned = false;
          if (!silentFootsteps) {
            next.noiseLevel = Math.max(next.noiseLevel, NOISE_LAND * 0.35);
          }
        } else if (actions.attemptRoll) {
          next.isRolling = true;
          next.stunned = false;
          if (!silentFootsteps) {
            next.noiseLevel = Math.max(next.noiseLevel, NOISE_LAND);
          }
        } else {
          next.stunned = true;
          if (!silentFootsteps) {
            next.noiseLevel = Math.max(next.noiseLevel, NOISE_LAND + 5);
          }
          const safeDt = dt > 0.0001 ? dt : 1 / 60;
          const moveX = (next.pos.x - startPosX) / safeDt;
          const moveZ = (next.pos.z - startPosZ) / safeDt;
          const maxVel = 20.0;
          // Push backwards upon hard landing to give room for the faceplant animation (avoids clipping into walls)
          const knockback = 15.0;
          const safeVx = THREE.MathUtils.clamp(moveX, -maxVel, maxVel) - next.lastDir.x * knockback;
          const safeVz = THREE.MathUtils.clamp(moveZ, -maxVel, maxVel) - next.lastDir.y * knockback;
          next.stumbleVel.set(safeVx, 0, safeVz);
        }
      } else if (!silentFootsteps) {
        next.noiseLevel = Math.max(next.noiseLevel, NOISE_LAND);
      }
    } else if (!next.isGrounded && !silentFootsteps) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_LAND);
    }

    if (!didCushionBounce) {
      next.isGrounded = true;
      next.airTimeHigh = safeGround;
      next.pos.y = safeGround;
      next.vel.y = 0;
      // Reset wall climbing state on landing
      next.isWallClimbing = false;
      next.wallClimbProgress = 0;
    }

    // --- WATER EDGE ANTI-CLIPPING ---
    // When idling in water near shore, push player away from dry land
    // to prevent the body from clipping through the ground edge.
    // Only apply when NOT moving — if moving, the player is likely trying to exit.
    if (safeGround <= WATER_DEPTH_LEVEL + 0.1 && moveDir.lengthSq() === 0) {
      const edgeCheckDist = radius + 0.2;
      let pushX = 0;
      let pushZ = 0;
      let landCount = 0;

      for (let i = 0; i < EDGE_CHECK_DIRS.length; i++) {
        const [cosA, sinA] = EDGE_CHECK_DIRS[i];
        const checkX = next.pos.x + cosA * edgeCheckDist;
        const checkZ = next.pos.z + sinA * edgeCheckDist;
        const edgeIx = worldToIndex(checkX, halfSize, world.size);
        const edgeIz = worldToIndex(checkZ, halfSize, world.size);
        const edgeIsWater = world.wGrid[edgeIx]?.[edgeIz] === 1;

        if (!edgeIsWater) {
          // This direction has dry land — accumulate push away from it
          pushX -= cosA;
          pushZ -= sinA;
          landCount++;
        }
      }

      if (landCount > 0) {
        const pushLen = Math.sqrt(pushX * pushX + pushZ * pushZ);
        if (pushLen > 0.01) {
          const pushStrength = radius * 0.8;
          next.pos.x += (pushX / pushLen) * pushStrength * dt * 8;
          next.pos.z += (pushZ / pushLen) * pushStrength * dt * 8;
        }
      }
    }
  } else {
    next.isGrounded = false;
    next.isCharging = false;
  }

  // Resolve wall collisions AFTER landing logic to prevent sideways teleportation
  resolveWallCollisions(next.pos, next.vel, world);
  resolveWallCollisions(next.pos, next.vel, world);

  // Record pre-current border-clamped displacement before passive river drift
  const preCurrentX = THREE.MathUtils.clamp(next.pos.x, mapMinBound, mapMaxBound);
  const preCurrentZ = THREE.MathUtils.clamp(next.pos.z, mapMinBound, mapMaxBound);
  const preDeltaX = preCurrentX - startPosX;
  const preDeltaZ = preCurrentZ - startPosZ;
  const preHorizontalDist = Math.hypot(preDeltaX, preDeltaZ);

  // --- FINAL CURRENT FLOW APPLICATION ---
  if (isInWater && world.riverOrientation !== -1) {
    // Cap flow below swimming speed and taper to 0 near the downstream map edge so characters never get pinned at the end of the river
    const rawFlow = Math.min(3.0, Math.max(1.0, world.riverFlow) * (2.6 / 3.0)) * waterRatio;
    let distToDownstreamEdge = Infinity;
    if (world.riverOrientation === 0)
      distToDownstreamEdge = halfSize - next.pos.z; // N->S (+Z edge)
    else if (world.riverOrientation === 2)
      distToDownstreamEdge = next.pos.z + halfSize; // S->N (-Z edge)
    else if (world.riverOrientation === 3)
      distToDownstreamEdge = halfSize - next.pos.x; // W->E (+X edge)
    else if (world.riverOrientation === 1) distToDownstreamEdge = next.pos.x + halfSize; // E->W (-X edge)

    const edgeTaper = THREE.MathUtils.clamp((distToDownstreamEdge - 1.2) / 3.0, 0, 1);
    const flowStrength = rawFlow * edgeTaper;

    if (flowStrength > 0.01) {
      if (world.riverOrientation === 0)
        next.pos.z += flowStrength * dt; // N->S
      else if (world.riverOrientation === 2)
        next.pos.z -= flowStrength * dt; // S->N
      else if (world.riverOrientation === 3)
        next.pos.x += flowStrength * dt; // W->E
      else if (world.riverOrientation === 1) next.pos.x -= flowStrength * dt; // E->W

      // Resolve multiple times to prevent corner sticking when pushed by current
      for (let i = 0; i < 3; i++) {
        resolveWallCollisions(next.pos, next.vel, world);
      }
    }
  }

  // Final map boundary clamping (Global) — matches movement bounds so entities never stall in a border deadzone
  next.pos.x = THREE.MathUtils.clamp(next.pos.x, mapMinBound, mapMaxBound);
  next.pos.z = THREE.MathUtils.clamp(next.pos.z, mapMinBound, mapMaxBound);

  const postDeltaX = next.pos.x - startPosX;
  const postDeltaZ = next.pos.z - startPosZ;
  const postHorizontalDist = Math.hypot(postDeltaX, postDeltaZ);
  const moveDirLen = isMoving ? Math.hypot(currentMoveDir.x, currentMoveDir.z) : 0;
  const intendedHorizontalDist = isMoving ? speed * moveDirLen : 0;
  const dirUnitX = moveDirLen > 1e-6 ? currentMoveDir.x / moveDirLen : 0;
  const dirUnitZ = moveDirLen > 1e-6 ? currentMoveDir.z / moveDirLen : 0;
  const preForwardDist = Math.max(0, preDeltaX * dirUnitX + preDeltaZ * dirUnitZ);
  const postForwardDist = Math.max(0, postDeltaX * dirUnitX + postDeltaZ * dirUnitZ);

  const actuallyMovedHorizontally = hasEffectiveHorizontalMovement(
    Math.min(preHorizontalDist, postHorizontalDist),
    intendedHorizontalDist,
  );
  const actuallySprintedHorizontally =
    drainedGroundSprint &&
    hasEffectiveSprintProgress(preForwardDist, postForwardDist, intendedHorizontalDist);
  next.didMoveHorizontally = actuallyMovedHorizontally;
  next.didSprintHorizontally = actuallySprintedHorizontally;

  if (wasGroundedBeforeMove && !next.isCharging && !silentFootsteps) {
    if (next.isRolling) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_RUN);
    } else if (actuallySprintedHorizontally) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_RUN);
    } else if (actuallyMovedHorizontally) {
      next.noiseLevel = Math.max(next.noiseLevel, NOISE_WALK);
    }
  }

  // Apply sprint drain or idle/walk stamina recovery ONLY on non-ladder, non-wall-climbing frames
  // and never drain sprint stamina when blocked or pushing into an obstacle without real forward sprint progress.
  if (!isLadderState && !wasWallClimbing && !next.isWallClimbing) {
    if (actuallySprintedHorizontally && staminaDrainMult > 0) {
      next.stamina = Math.max(0, next.stamina - STAMINA_RUN_COST * staminaDrainMult * dt);
    } else if (shouldRecoverStamina || drainedGroundSprint) {
      const recoveryRate = actuallyMovedHorizontally
        ? STAMINA_RECOVERY_WALK
        : STAMINA_RECOVERY_IDLE;
      next.stamina = Math.min(STAMINA_MAX, next.stamina + recoveryRate * dt);
    }
  }

  return next;
};
