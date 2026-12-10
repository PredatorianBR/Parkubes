import { VoxelObject } from '../types';
import { isDownwardChimneyInput } from './doors';
import { MAP_BOUND_MARGIN, PLAYER_RADIUS, SpatialHashGrid } from './physics';

export const CAR_ALARM_DURATION = 5.0;
export const CAR_ALARM_COOLDOWN = 1.5;
export const CAR_ALARM_NOISE = 28.0;
export const CAR_ALARM_HONK_COUNT = 11;
export const CAR_ALARM_HONK_INTERVAL = 0.47;
export const CAR_ALARM_HONK_DURATION = 0.23;

export function getCarAlarmHonkSchedule(
  honkCount = CAR_ALARM_HONK_COUNT,
  interval = CAR_ALARM_HONK_INTERVAL,
  duration = CAR_ALARM_HONK_DURATION,
): Array<{ start: number; duration: number }> {
  const schedule: Array<{ start: number; duration: number }> = [];
  for (let i = 0; i < honkCount; i++) {
    schedule.push({
      start: Number((i * interval).toFixed(4)),
      duration,
    });
  }
  return schedule;
}

export function isCarAlarmHonkActive(elapsedSec: number): boolean {
  const totalEnd = (CAR_ALARM_HONK_COUNT - 1) * CAR_ALARM_HONK_INTERVAL + CAR_ALARM_HONK_DURATION;
  if (elapsedSec < 0 || elapsedSec >= totalEnd) return false;
  return elapsedSec % CAR_ALARM_HONK_INTERVAL < CAR_ALARM_HONK_DURATION;
}

export const HIDE_PROP_SPOT_RANGE = 13.5;
export const HIDE_PROP_PEEK_HEAD_Y = 3.45;
export const HIDE_PROP_INSIDE_Y = -0.05;

export interface CarPropInfo {
  id: string;
  worldX: number;
  worldZ: number;
  halfWidth: number;
  halfDepth: number;
  topY: number;
  rotation: number;
  hasAlarm: boolean;
}

export interface HidePropInfo {
  id: string;
  kind: 'bin' | 'crate';
  worldX: number;
  worldZ: number;
  topY: number;
  halfWidth: number;
  halfDepth: number;
}

export function extractCarProps(objects: VoxelObject[]): CarPropInfo[] {
  const cars: CarPropInfo[] = [];

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (obj.type !== 'car') continue;

    const rot = obj.rotation ?? 0;
    const rotated = Math.abs(Math.sin(rot)) > 0.5;
    const effW = rotated ? obj.scale[2] : obj.scale[0];
    const effD = rotated ? obj.scale[0] : obj.scale[2];

    cars.push({
      id: obj.id,
      worldX: obj.position[0],
      worldZ: obj.position[2],
      halfWidth: effW * 0.5,
      halfDepth: effD * 0.5,
      topY: obj.position[1] + obj.scale[1] * 0.5,
      rotation: rot,
      hasAlarm: obj.hasAlarm !== false,
    });
  }

  return cars;
}

export function findTriggeredCar(
  posX: number,
  posY: number,
  posZ: number,
  cars: CarPropInfo[],
  margin = 0.45,
): CarPropInfo | null {
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i];
    if (!car.hasAlarm) continue;
    if (posY < car.topY - 0.65 || posY > car.topY + 0.65) continue;
    if (
      Math.abs(posX - car.worldX) <= car.halfWidth + margin &&
      Math.abs(posZ - car.worldZ) <= car.halfDepth + margin
    ) {
      return car;
    }
  }
  return null;
}

export function extractHideProps(objects: VoxelObject[]): HidePropInfo[] {
  const props: HidePropInfo[] = [];

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (obj.type !== 'bin' && obj.type !== 'crate') continue;

    const rot = obj.rotation ?? 0;
    const rotated = Math.abs(Math.sin(rot)) > 0.5;
    const effW = rotated ? obj.scale[2] : obj.scale[0];
    const effD = rotated ? obj.scale[0] : obj.scale[2];

    props.push({
      id: obj.id,
      kind: obj.type,
      worldX: obj.position[0],
      worldZ: obj.position[2],
      topY: obj.position[1] + obj.scale[1] * 0.5,
      halfWidth: effW * 0.5,
      halfDepth: effD * 0.5,
    });
  }

  return props;
}

/**
 * Finds an adjacent or underfoot bin/crate the player can hop into when pressing Jump.
 * Supports either pushing horizontally against the prop from the ground or holding Down on top of it.
 */
export function findHidePropForEntry(
  posX: number,
  posY: number,
  posZ: number,
  inputDirX: number,
  inputDirZ: number,
  rawInputX: number,
  rawInputZ: number,
  props: HidePropInfo[],
): HidePropInfo | null {
  const isDownward = isDownwardChimneyInput(rawInputX, rawInputZ);
  const inputLen = Math.hypot(inputDirX, inputDirZ);
  const ndx = inputLen > 0.2 ? inputDirX / inputLen : 0;
  const ndz = inputLen > 0.2 ? inputDirZ / inputLen : 0;

  let best: HidePropInfo | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < props.length; i++) {
    const prop = props[i];
    const dx = prop.worldX - posX;
    const dz = prop.worldZ - posZ;
    const absDx = Math.abs(dx);
    const absDz = Math.abs(dz);

    // Case 1: Standing on top of the bin/crate and holding downward input + Jump
    if (
      isDownward &&
      Math.abs(posY - prop.topY) <= 0.45 &&
      absDx <= prop.halfWidth + 0.45 &&
      absDz <= prop.halfDepth + 0.45
    ) {
      const score = 10 - Math.hypot(dx, dz);
      if (score > bestScore) {
        bestScore = score;
        best = prop;
      }
      continue;
    }

    // Case 2: Standing on the ground next to the bin/crate and pushing toward it + Jump
    if (posY <= 1.2 && inputLen > 0.2) {
      const dist = Math.hypot(dx, dz);
      const maxEntryDist = Math.max(prop.halfWidth, prop.halfDepth) + 1.55;
      if (dist < 0.1 || dist > maxEntryDist) continue;
      const pushDot = ndx * (dx / dist) + ndz * (dz / dist);
      if (pushDot < 0.35) continue;

      const score = pushDot * 2.0 - dist;
      if (score > bestScore) {
        bestScore = score;
        best = prop;
      }
    }
  }

  return best;
}

/**
 * Computes a collision-free street exit spot beside a bin/crate when hopping back out.
 */
export function computeHidePropExitPos(
  prop: HidePropInfo,
  inputDirX: number,
  inputDirZ: number,
  worldSize: number,
  collisionGrid: SpatialHashGrid,
): { x: number; z: number; dirX: number; dirZ: number } {
  const halfSize = Math.floor(worldSize / 2);
  const minBound = -halfSize + MAP_BOUND_MARGIN;
  const maxBound = halfSize - MAP_BOUND_MARGIN;
  const clamp = (v: number) => Math.max(minBound, Math.min(maxBound, v));
  const exitDist = Math.max(prop.halfWidth, prop.halfDepth) + PLAYER_RADIUS + 0.35;

  const candidates: [number, number][] = [];
  const inLen = Math.hypot(inputDirX, inputDirZ);
  if (inLen > 0.2) {
    candidates.push([inputDirX / inLen, inputDirZ / inLen]);
  }
  candidates.push([0, 1], [1, 0], [0, -1], [-1, 0]);

  for (let i = 0; i < candidates.length; i++) {
    const [dx, dz] = candidates[i];
    const cx = clamp(prop.worldX + dx * exitDist);
    const cz = clamp(prop.worldZ + dz * exitDist);
    if (!collisionGrid.isBlocked(cx, 0, cz, PLAYER_RADIUS)) {
      return { x: cx, z: cz, dirX: dx, dirZ: dz };
    }
  }

  return {
    x: clamp(prop.worldX),
    z: clamp(prop.worldZ + exitDist),
    dirX: 0,
    dirZ: 1,
  };
}

export const STREETLAMP_LIGHT_POOL_SIZE = 6;
export const STREETLAMP_LIGHT_HEIGHT_OFFSET = 2.95;
export const STREETLAMP_LIGHT_INTENSITY = 3.6;
export const STREETLAMP_LIGHT_DISTANCE = 14;
export const STREETLAMP_LIGHT_DECAY = 1.0;

/**
 * Selects up to `maxCount` nearest streetlamp indices sorted by ascending XZ distance squared
 * to `(focusX, focusZ)` without allocating temporary arrays.
 */
export function selectNearestStreetlampIndices(
  streetlamps: readonly VoxelObject[],
  focusX: number,
  focusZ: number,
  outIndices: Int32Array,
  outDistSq: Float64Array,
  maxCount = STREETLAMP_LIGHT_POOL_SIZE,
): number {
  const limit = Math.min(streetlamps.length, maxCount, outIndices.length, outDistSq.length);
  if (limit <= 0) return 0;

  let selected = 0;
  for (let i = 0; i < streetlamps.length; i++) {
    const pos = streetlamps[i].position;
    const dx = pos[0] - focusX;
    const dz = pos[2] - focusZ;
    const dSq = dx * dx + dz * dz;

    if (selected < limit || dSq < outDistSq[selected - 1]) {
      let insertAt = selected < limit ? selected : limit - 1;
      if (selected < limit) selected++;
      while (insertAt > 0 && dSq < outDistSq[insertAt - 1]) {
        outDistSq[insertAt] = outDistSq[insertAt - 1];
        outIndices[insertAt] = outIndices[insertAt - 1];
        insertAt--;
      }
      outDistSq[insertAt] = dSq;
      outIndices[insertAt] = i;
    }
  }

  return selected;
}
