import { CollisionBox, segmentIntersectsAABB3D } from './physics';

export interface BuildingOcclusionEntry {
  id: string;
  outerBox: CollisionBox;
  boxes: CollisionBox[];
}

export const ROOFTOP_HORIZ_MARGIN = 0.55;
export const ROOFTOP_VERT_TOLERANCE = 0.35;

/**
 * Returns true if `pos` is on top of (or jumping directly above) a building's roof.
 */
export function isPositionOnTopOfBuilding(
  pos: { x: number; y: number; z: number },
  entry: BuildingOcclusionEntry,
  horizMargin: number = ROOFTOP_HORIZ_MARGIN,
  vertTolerance: number = ROOFTOP_VERT_TOLERANCE,
): boolean {
  const outer = entry.outerBox;
  if (pos.y < outer.maxY - vertTolerance) {
    return false;
  }
  if (
    pos.x < outer.minX - horizMargin ||
    pos.x > outer.maxX + horizMargin ||
    pos.z < outer.minZ - horizMargin ||
    pos.z > outer.maxZ + horizMargin
  ) {
    return false;
  }

  for (let k = 0; k < entry.boxes.length; k++) {
    const b = entry.boxes[k];
    if (
      pos.x >= b.minX - horizMargin &&
      pos.x <= b.maxX + horizMargin &&
      pos.z >= b.minZ - horizMargin &&
      pos.z <= b.maxZ + horizMargin
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Populates `outStandingSet` in-place with every building ID the player is currently on top of.
 */
export function collectStandingBuildingIds(
  playerPos: { x: number; y: number; z: number },
  entries: readonly BuildingOcclusionEntry[],
  outStandingSet: Set<string>,
): void {
  outStandingSet.clear();
  for (let b = 0; b < entries.length; b++) {
    const entry = entries[b];
    if (isPositionOnTopOfBuilding(playerPos, entry)) {
      outStandingSet.add(entry.id);
    }
  }
}

/**
 * Zero-allocation building occlusion test with per-building outer AABB culling,
 * hysteresis margin, and rooftop exclusion so a building the player stands on stays visible.
 */
export function computeOccludedBuildingIds(
  camPos: { x: number; y: number; z: number },
  targets: readonly { x: number; y: number; z: number }[],
  targetCount: number,
  entries: readonly BuildingOcclusionEntry[],
  prevOccludedSet: ReadonlySet<string>,
  outOccludedSet: Set<string>,
  excludedIds?: ReadonlySet<string>,
  hysteresisMargin: number = 0.25,
): void {
  outOccludedSet.clear();
  const rx = camPos.x;
  const ry = camPos.y;
  const rz = camPos.z;

  for (let t = 0; t < targetCount; t++) {
    const tgt = targets[t];
    // Pull target slightly toward camera so player standing right against front wall doesn't falsely occlude
    const dxRay = tgt.x - rx;
    const dyRay = tgt.y - ry;
    const dzRay = tgt.z - rz;
    const rayLen = Math.hypot(dxRay, dyRay, dzRay);
    if (rayLen <= 0.25) continue;
    const scale = (rayLen - 0.2) / rayLen;
    const ex = rx + dxRay * scale;
    const ey = ry + dyRay * scale;
    const ez = rz + dzRay * scale;

    for (let b = 0; b < entries.length; b++) {
      const entry = entries[b];
      if (outOccludedSet.has(entry.id)) continue;
      if (excludedIds && excludedIds.has(entry.id)) continue;
      const margin = prevOccludedSet.has(entry.id) ? hysteresisMargin : 0;
      if (!segmentIntersectsAABB3D(rx, ry, rz, ex, ey, ez, entry.outerBox, margin)) continue;
      if (entry.boxes.length === 1) {
        outOccludedSet.add(entry.id);
      } else {
        for (let k = 0; k < entry.boxes.length; k++) {
          if (segmentIntersectsAABB3D(rx, ry, rz, ex, ey, ez, entry.boxes[k], margin)) {
            outOccludedSet.add(entry.id);
            break;
          }
        }
      }
    }
  }
}
