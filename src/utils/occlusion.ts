import { VoxelObject } from '../types';
import { CollisionBox, segmentIntersectsAABB3D } from './physics';

export interface BuildingOcclusionEntry {
  id: string;
  outerBox: CollisionBox;
  boxes: CollisionBox[];
}

export const ROOFTOP_HORIZ_MARGIN = 0.55;
export const ROOFTOP_VERT_TOLERANCE = 0.35;

export const CHARACTER_XRAY_OCCLUSION_THRESHOLD = 0.5;
export const CHARACTER_XRAY_HYSTERESIS_OFF_THRESHOLD = 0.44;
export const CHARACTER_SAMPLE_Y_OFFSETS: readonly number[] = [0.45, 1.25, 2.05, 2.85, 3.6];
export const CHARACTER_SAMPLE_X_OFFSETS: readonly number[] = [-0.52, 0, 0.52];

export interface VisualOccluderBox extends CollisionBox {
  buildingId?: string;
  isWheat?: boolean;
}

const OCCLUDER_CELL_SIZE = 4;
const HALF_OCCLUDER_CELL_SIZE = OCCLUDER_CELL_SIZE * 0.5;

/**
 * Spatial-hashed visual occluder grid using integer visit stamps for zero-allocation
 * character X-ray obstruction tests across foreground props and non-faded buildings.
 */
export class CharacterOcclusionGrid {
  private cells: Map<number, number[]> = new Map();
  private boxes: VisualOccluderBox[] = [];
  private stamps: Int32Array = new Int32Array(512);
  private currentStamp = 0;
  private worldHalf: number;
  public maxOccluderY = 0;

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

  insert(box: VisualOccluderBox): void {
    const idx = this.boxes.length;
    this.boxes.push(box);
    if (idx >= this.stamps.length) {
      this.stamps = new Int32Array(this.stamps.length * 2);
    }
    if (box.maxY > this.maxOccluderY) {
      this.maxOccluderY = box.maxY;
    }

    const x0 = Math.floor((box.minX + this.worldHalf) / OCCLUDER_CELL_SIZE);
    const x1 = Math.floor((box.maxX + this.worldHalf) / OCCLUDER_CELL_SIZE);
    const z0 = Math.floor((box.minZ + this.worldHalf) / OCCLUDER_CELL_SIZE);
    const z1 = Math.floor((box.maxZ + this.worldHalf) / OCCLUDER_CELL_SIZE);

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

  isSegmentOccluded(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    charX: number,
    charZ: number,
    fadedBuildingIds?: ReadonlySet<string>,
  ): boolean {
    const segMinX = x1 < x2 ? x1 : x2;
    const segMaxX = x1 > x2 ? x1 : x2;
    const segMinY = y1 < y2 ? y1 : y2;
    const segMaxY = y1 > y2 ? y1 : y2;
    const segMinZ = z1 < z2 ? z1 : z2;
    const segMaxZ = z1 > z2 ? z1 : z2;

    const x0 = Math.floor((segMinX + this.worldHalf) / OCCLUDER_CELL_SIZE);
    const x1c = Math.floor((segMaxX + this.worldHalf) / OCCLUDER_CELL_SIZE);
    const z0 = Math.floor((segMinZ + this.worldHalf) / OCCLUDER_CELL_SIZE);
    const z1c = Math.floor((segMaxZ + this.worldHalf) / OCCLUDER_CELL_SIZE);

    const dx = x2 - x1;
    const dz = z2 - z1;
    const useCorridorFilter = x1c - x0 > 1 && z1c - z0 > 1;
    const lineBound = HALF_OCCLUDER_CELL_SIZE * (Math.abs(dx) + Math.abs(dz)) + 1e-5;
    const worldHalf = this.worldHalf;

    const stamp = this.nextStamp();
    const stamps = this.stamps;
    const boxes = this.boxes;

    for (let cx = x0; cx <= x1c; cx++) {
      const ccx = (cx + 0.5) * OCCLUDER_CELL_SIZE - worldHalf;
      const dxTerm = (ccx - x1) * dz;
      for (let cz = z0; cz <= z1c; cz++) {
        if (useCorridorFilter) {
          const ccz = (cz + 0.5) * OCCLUDER_CELL_SIZE - worldHalf;
          if (Math.abs(dxTerm - (ccz - z1) * dx) > lineBound) continue;
        }

        const list = this.cells.get(this.key(cx, cz));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const idx = list[i];
          if (stamps[idx] === stamp) continue;
          stamps[idx] = stamp;

          const box = boxes[idx];
          if (box.buildingId && fadedBuildingIds && fadedBuildingIds.has(box.buildingId)) {
            continue;
          }
          if (box.isWheat) {
            const boxCx = (box.minX + box.maxX) * 0.5;
            const boxCz = (box.minZ + box.maxZ) * 0.5;
            if (Math.hypot(boxCx - charX, boxCz - charZ) < 0.75) continue;
          }
          if (box.maxY < segMinY || box.minY > segMaxY) continue;
          if (segmentIntersectsAABB3D(x1, y1, z1, x2, y2, z2, box, 0)) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

export function buildCharacterOcclusionGrid(
  objects: readonly VoxelObject[],
  worldSize: number,
): CharacterOcclusionGrid {
  const grid = new CharacterOcclusionGrid(worldSize);

  for (let oi = 0; oi < objects.length; oi++) {
    const obj = objects[oi];
    if (obj.type === 'foliage') continue;

    const [posX, posY, posZ] = obj.position;
    const [rawW, h, rawD] = obj.scale;

    if (
      obj.type === 'box' ||
      obj.type === 'shop' ||
      obj.type === 'factory' ||
      obj.type === 'highrise'
    ) {
      const botY = posY - h / 2;
      const topY = posY + h / 2 + 0.3;

      if (obj.shape?.active && obj.shape.mask) {
        const { mask } = obj.shape;
        const mWidth = mask.length;
        const mDepth = mask[0].length;
        const startX = posX - rawW / 2;
        const startZ = posZ - rawD / 2;
        for (let i = 0; i < mWidth; i++) {
          let j = 0;
          while (j < mDepth) {
            if (mask[i][j]) {
              let runLength = 1;
              while (j + runLength < mDepth && mask[i][j + runLength]) {
                runLength++;
              }
              grid.insert({
                minX: startX + i,
                minY: botY,
                minZ: startZ + j,
                maxX: startX + i + 1,
                maxY: topY,
                maxZ: startZ + j + runLength,
                buildingId: obj.id,
              });
              j += runLength;
            } else {
              j++;
            }
          }
        }
      } else {
        grid.insert({
          minX: posX - rawW / 2,
          minY: botY,
          minZ: posZ - rawD / 2,
          maxX: posX + rawW / 2,
          maxY: topY,
          maxZ: posZ + rawD / 2,
          buildingId: obj.id,
        });
      }

      const chimneys = obj.attachedChimneys ?? [];
      for (let ci = 0; ci < chimneys.length; ci++) {
        const c = chimneys[ci];
        let cw = c.scale[0];
        const ch = c.scale[1];
        let cd = c.scale[2];
        if (c.rotation !== undefined && Math.abs(Math.sin(c.rotation)) > 0.5) {
          const tmp = cw;
          cw = cd;
          cd = tmp;
        }
        const ax = posX + c.pos[0];
        const ay = posY + c.pos[1];
        const az = posZ + c.pos[2];
        grid.insert({
          minX: ax - cw / 2,
          minY: ay - ch / 2,
          minZ: az - cd / 2,
          maxX: ax + cw / 2,
          maxY: ay + ch / 2,
          maxZ: az + cd / 2,
          buildingId: obj.id,
        });
      }

      const acs = obj.acs ?? [];
      for (let ai = 0; ai < acs.length; ai++) {
        const a = acs[ai];
        let aw = a.scale[0];
        const ah = a.scale[1];
        let ad = a.scale[2];
        if (a.rotation !== undefined && Math.abs(Math.sin(a.rotation)) > 0.5) {
          const tmp = aw;
          aw = ad;
          ad = tmp;
        }
        const ax = posX + a.pos[0];
        const ay = posY + a.pos[1];
        const az = posZ + a.pos[2];
        grid.insert({
          minX: ax - aw / 2,
          minY: ay - ah / 2,
          minZ: az - ad / 2,
          maxX: ax + aw / 2,
          maxY: ay + ah / 2,
          maxZ: az + ad / 2,
          buildingId: obj.id,
        });
      }

      const awnings = obj.awnings ?? [];
      for (let awi = 0; awi < awnings.length; awi++) {
        const aw = awnings[awi];
        let awW = aw.width;
        let awD = aw.depth;
        if (Math.abs(Math.sin(aw.rot[1])) > 0.5) {
          const tmp = awW;
          awW = awD;
          awD = tmp;
        }
        const absX = posX + aw.pos[0];
        const absY = posY + aw.pos[1];
        const absZ = posZ + aw.pos[2];
        grid.insert({
          minX: absX - awW / 2,
          minY: absY - 0.35,
          minZ: absZ - awD / 2,
          maxX: absX + awW / 2,
          maxY: absY + 0.25,
          maxZ: absZ + awD / 2,
          buildingId: obj.id,
        });
      }
      continue;
    }

    if (obj.type === 'car') {
      const rot = obj.rotation ?? 0;
      const rotated = Math.abs(Math.sin(rot)) > 0.5;
      const baseW = rotated ? rawD : rawW;
      const baseD = rotated ? rawW : rawD;
      grid.insert({
        minX: posX - baseW / 2,
        minY: 0,
        minZ: posZ - baseD / 2,
        maxX: posX + baseW / 2,
        maxY: 1.73,
        maxZ: posZ + baseD / 2,
      });

      const cabRawW = 2.92;
      const cabRawD = 2.4;
      const cabW = rotated ? cabRawD : cabRawW;
      const cabD = rotated ? cabRawW : cabRawD;
      const cabOffsetX = -0.26;
      const cabX = posX + cabOffsetX * Math.cos(rot);
      const cabZ = posZ - cabOffsetX * Math.sin(rot);
      grid.insert({
        minX: cabX - cabW / 2,
        minY: 1.73,
        minZ: cabZ - cabD / 2,
        maxX: cabX + cabW / 2,
        maxY: 2.95,
        maxZ: cabZ + cabD / 2,
      });
      continue;
    }

    if (obj.type === 'tractor') {
      const rot = obj.rotation ?? 0;
      const rotated = Math.abs(Math.sin(rot)) > 0.5;
      const baseW = rotated ? rawD : rawW;
      const baseD = rotated ? rawW : rawD;
      const bodyTopY = h * 0.735;
      grid.insert({
        minX: posX - baseW / 2,
        minY: 0,
        minZ: posZ - baseD / 2,
        maxX: posX + baseW / 2,
        maxY: bodyTopY,
        maxZ: posZ + baseD / 2,
      });

      const cabRawW = rawW * 0.41;
      const cabRawD = rawD * 0.7;
      const cabW = rotated ? cabRawD : cabRawW;
      const cabD = rotated ? cabRawW : cabRawD;
      const cabOffsetX = -rawW * 0.234;
      const cabX = posX + cabOffsetX * Math.cos(rot);
      const cabZ = posZ - cabOffsetX * Math.sin(rot);
      grid.insert({
        minX: cabX - cabW / 2,
        minY: bodyTopY,
        minZ: cabZ - cabD / 2,
        maxX: cabX + cabW / 2,
        maxY: h,
        maxZ: cabZ + cabD / 2,
      });
      continue;
    }

    if (obj.type === 'dumpster' || obj.type === 'bin' || obj.type === 'crate') {
      const rot = obj.rotation ?? 0;
      const rotated = Math.abs(Math.sin(rot)) > 0.5;
      const w = rotated ? rawD : rawW;
      const d = rotated ? rawW : rawD;
      grid.insert({
        minX: posX - w / 2,
        minY: posY - h / 2,
        minZ: posZ - d / 2,
        maxX: posX + w / 2,
        maxY: posY + h / 2,
        maxZ: posZ + d / 2,
      });
      continue;
    }

    if (obj.type === 'ruin' || obj.type === 'bush') {
      grid.insert({
        minX: posX - rawW / 2,
        minY: posY - h / 2,
        minZ: posZ - rawD / 2,
        maxX: posX + rawW / 2,
        maxY: posY + h / 2,
        maxZ: posZ + rawD / 2,
      });
      continue;
    }

    if (obj.type === 'fence') {
      const cellHalf = 0.25;
      grid.insert({
        minX: posX - cellHalf,
        minY: 0,
        minZ: posZ - cellHalf,
        maxX: posX + cellHalf,
        maxY: 1.2,
        maxZ: posZ + cellHalf,
      });
      if (obj.neighbors?.s) {
        grid.insert({
          minX: posX - cellHalf,
          minY: 0,
          minZ: posZ + cellHalf,
          maxX: posX + cellHalf,
          maxY: 1.0,
          maxZ: posZ + 0.75,
        });
      }
      if (obj.neighbors?.e) {
        grid.insert({
          minX: posX + cellHalf,
          minY: 0,
          minZ: posZ - cellHalf,
          maxX: posX + 0.75,
          maxY: 1.0,
          maxZ: posZ + cellHalf,
        });
      }
      continue;
    }

    if (obj.type === 'streetlamp') {
      grid.insert({
        minX: posX - 0.12,
        minY: 0,
        minZ: posZ - 0.12,
        maxX: posX + 0.12,
        maxY: 6.8,
        maxZ: posZ + 0.12,
      });
      grid.insert({
        minX: posX - 0.5,
        minY: 5.95,
        minZ: posZ - 0.5,
        maxX: posX + 0.5,
        maxY: 6.8,
        maxZ: posZ + 0.5,
      });
      continue;
    }

    if (obj.type === 'wheat') {
      grid.insert({
        minX: posX - 0.5,
        minY: 0,
        minZ: posZ - 0.5,
        maxX: posX + 0.5,
        maxY: 3.8,
        maxZ: posZ + 0.5,
        isWheat: true,
      });
    }
  }

  return grid;
}

export function computeCharacterOcclusionFraction(
  characterPos: { x: number; y: number; z: number },
  cameraPos: { x: number; y: number; z: number },
  cameraForward: { x: number; y: number; z: number },
  isOrthographic: boolean,
  grid: CharacterOcclusionGrid,
  fadedBuildingIds?: ReadonlySet<string>,
  options?: { characterHeightScale?: number; rayDistance?: number },
): number {
  const fwdLen = Math.hypot(cameraForward.x, cameraForward.y, cameraForward.z);
  const fwdX = fwdLen > 1e-6 ? cameraForward.x / fwdLen : 0;
  const fwdY = fwdLen > 1e-6 ? cameraForward.y / fwdLen : -0.577;
  const fwdZ = fwdLen > 1e-6 ? cameraForward.z / fwdLen : 0;

  const horizLen = Math.hypot(fwdX, fwdZ);
  const rightX = horizLen > 1e-4 ? -fwdZ / horizLen : 1;
  const rightZ = horizLen > 1e-4 ? fwdX / horizLen : 0;

  const heightScale = options?.characterHeightScale ?? 1.0;
  const rayDist = options?.rayDistance ?? 120;
  const frontPull = 0.35;

  const yOffsets = CHARACTER_SAMPLE_Y_OFFSETS;
  const xOffsets = CHARACTER_SAMPLE_X_OFFSETS;
  const totalSamples = yOffsets.length * xOffsets.length;
  let occludedCount = 0;

  for (let yi = 0; yi < yOffsets.length; yi++) {
    const sy = characterPos.y + yOffsets[yi] * heightScale;
    const maxNeededDist =
      isOrthographic && -fwdY > 0.05
        ? Math.min(rayDist, Math.max(4, (grid.maxOccluderY + 0.5 - sy) / -fwdY))
        : rayDist;

    for (let xi = 0; xi < xOffsets.length; xi++) {
      const xOff = xOffsets[xi];
      const sx = characterPos.x + rightX * xOff;
      const sz = characterPos.z + rightZ * xOff;

      let rx: number;
      let ry: number;
      let rz: number;
      let ex: number;
      let ey: number;
      let ez: number;

      if (isOrthographic) {
        rx = sx - fwdX * maxNeededDist;
        ry = sy - fwdY * maxNeededDist;
        rz = sz - fwdZ * maxNeededDist;
        ex = sx - fwdX * frontPull;
        ey = sy - fwdY * frontPull;
        ez = sz - fwdZ * frontPull;
      } else {
        const dx = sx - cameraPos.x;
        const dy = sy - cameraPos.y;
        const dz = sz - cameraPos.z;
        const len = Math.hypot(dx, dy, dz);
        if (len <= frontPull + 0.05) continue;
        const scale = (len - frontPull) / len;
        rx = cameraPos.x;
        ry = cameraPos.y;
        rz = cameraPos.z;
        ex = cameraPos.x + dx * scale;
        ey = cameraPos.y + dy * scale;
        ez = cameraPos.z + dz * scale;
      }

      if (
        grid.isSegmentOccluded(
          rx,
          ry,
          rz,
          ex,
          ey,
          ez,
          characterPos.x,
          characterPos.z,
          fadedBuildingIds,
        )
      ) {
        occludedCount++;
      }
    }
  }

  return occludedCount / totalSamples;
}

export function isCharacterMostlyOccluded(occludedFraction: number, wasOccluded = false): boolean {
  return wasOccluded
    ? occludedFraction > CHARACTER_XRAY_HYSTERESIS_OFF_THRESHOLD
    : occludedFraction > CHARACTER_XRAY_OCCLUSION_THRESHOLD;
}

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

/**
 * Finds the building ID that an elevated position (such as a rooftop flag) rests on,
 * or null if at ground level or not on any building roof/attached awning/AC.
 * Prefers tight XZ footprint containment and the closest roof height so a flag on a
 * tall building never falsely binds to an adjacent shorter building.
 */
export function findSupportingBuildingId(
  pos: { x: number; y: number; z: number },
  entries: readonly BuildingOcclusionEntry[],
  objects?: readonly VoxelObject[],
  horizMargin: number = 0.2,
  vertTolerance: number = ROOFTOP_VERT_TOLERANCE,
): string | null {
  if (pos.y <= 0.5) return null;

  let bestId: string | null = null;
  let bestRoofDiff = Infinity;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const outer = entry.outerBox;
    if (pos.y < outer.maxY - vertTolerance || pos.y > outer.maxY + vertTolerance + 0.6) continue;
    if (
      pos.x < outer.minX - horizMargin ||
      pos.x > outer.maxX + horizMargin ||
      pos.z < outer.minZ - horizMargin ||
      pos.z > outer.maxZ + horizMargin
    ) {
      continue;
    }

    let insideFootprint = false;
    for (let k = 0; k < entry.boxes.length; k++) {
      const b = entry.boxes[k];
      if (
        pos.x >= b.minX - horizMargin &&
        pos.x <= b.maxX + horizMargin &&
        pos.z >= b.minZ - horizMargin &&
        pos.z <= b.maxZ + horizMargin
      ) {
        insideFootprint = true;
        break;
      }
    }
    if (!insideFootprint) continue;

    const roofDiff = Math.abs(pos.y - outer.maxY);
    if (roofDiff < bestRoofDiff) {
      bestRoofDiff = roofDiff;
      bestId = entry.id;
    }
  }

  if (bestId !== null || !objects) return bestId;

  // Fallback: check attached building details (awnings & wall/roof ACs) that fade with their building
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (
      obj.type !== 'box' &&
      obj.type !== 'shop' &&
      obj.type !== 'factory' &&
      obj.type !== 'highrise'
    ) {
      continue;
    }
    const [bx, by, bz] = obj.position;

    const awnings = obj.awnings ?? [];
    for (let a = 0; a < awnings.length; a++) {
      const aw = awnings[a];
      const rotated = Math.abs(Math.sin(aw.rot[1])) > 0.5;
      const awW = rotated ? aw.depth : aw.width;
      const awD = rotated ? aw.width : aw.depth;
      const absX = bx + aw.pos[0];
      const absY = by + aw.pos[1];
      const absZ = bz + aw.pos[2];
      const topY = absY + 0.3;
      if (
        Math.abs(pos.y - topY) <= 0.45 &&
        Math.abs(pos.x - absX) <= awW * 0.5 + horizMargin &&
        Math.abs(pos.z - absZ) <= awD * 0.5 + horizMargin
      ) {
        return obj.id;
      }
    }

    const acs = obj.acs ?? [];
    for (let a = 0; a < acs.length; a++) {
      const ac = acs[a];
      const rotated = ac.rotation !== undefined && Math.abs(Math.sin(ac.rotation)) > 0.5;
      const dW = rotated ? ac.scale[2] : ac.scale[0];
      const dD = rotated ? ac.scale[0] : ac.scale[2];
      const absX = bx + ac.pos[0];
      const absY = by + ac.pos[1];
      const absZ = bz + ac.pos[2];
      const topY = absY + ac.scale[1] * 0.5;
      if (
        Math.abs(pos.y - topY) <= 0.45 &&
        Math.abs(pos.x - absX) <= dW * 0.5 + horizMargin &&
        Math.abs(pos.z - absZ) <= dD * 0.5 + horizMargin
      ) {
        return obj.id;
      }
    }
  }

  return null;
}

/**
 * Returns true if a flag rests on a building that is currently faded/transparent
 * (occluded by camera-to-player rays and not currently stood on by the player).
 */
export function isFlagHostBuildingOccluded(
  hostBuildingId: string | null,
  occludedBuildingIds?: ReadonlySet<string> | null,
  standingBuildingIds?: ReadonlySet<string> | null,
): boolean {
  if (!hostBuildingId) return false;
  if (standingBuildingIds?.has(hostBuildingId)) return false;
  return Boolean(occludedBuildingIds?.has(hostBuildingId));
}
