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
export const BIN_SPOT_RANGE = 8.0;
export const BIN_SPOT_MAX_SPEED = 9.2;
export const BIN_SPOT_EYE_HEIGHT = 3.2;
export const HIDE_PROP_PEEK_HEAD_Y = 3.45;
export const HIDE_PROP_INSIDE_Y = 0.22;

export const HIDE_PROP_CROUCH_BODY_SCALE_Y = 0.7;
export const HIDE_PROP_CROUCH_HEAD_SCALE_Y = 0.96;
export const HIDE_PROP_CROUCH_BODY_LOCAL_Y = 0.84;
export const HIDE_PROP_CROUCH_HEAD_LOCAL_Y = 2.4;
export const HIDE_PROP_CROUCH_TUCK_XZ = 0.9;
export const HIDE_PROP_CROUCH_HEAD_TOP_Y =
  HIDE_PROP_INSIDE_Y + HIDE_PROP_CROUCH_HEAD_LOCAL_Y + (1.6 * HIDE_PROP_CROUCH_HEAD_SCALE_Y) / 2;
export const HIDE_PROP_ENTER_DURATION = 0.44;
export const HIDE_PROP_EXIT_DURATION = 0.38;

export interface HidePropAnimPose {
  x: number;
  y: number;
  z: number;
  crouch: number;
  tiltX: number;
  facingYaw: number | null;
}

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
  rotation?: number;
}

export const BIN_LID_HINGE_LOCAL_Y = 1.46;
export const BIN_LID_HINGE_RADIUS = 1.18;
export const BIN_LID_MAX_OPEN_ANGLE = 1.88;
export const BIN_LID_HIDING_REST_ANGLE = 0.16;
export const BIN_LID_HIDING_LIFT_Y = 0.41;

export interface BinLidAnimState {
  angle: number;
  liftY: number;
}

export interface ActiveBinLidState {
  propId: string;
  phase: 'entering' | 'hiding' | 'exiting';
  progress: number;
  lidYaw: number;
}

export function computeBinLidAnimState(
  phase: 'closed' | 'entering' | 'hiding' | 'exiting',
  progress: number,
): BinLidAnimState {
  const t = Math.max(0, Math.min(1, progress));
  if (phase === 'closed') {
    return { angle: 0, liftY: 0 };
  }
  if (phase === 'hiding') {
    return { angle: BIN_LID_HIDING_REST_ANGLE, liftY: BIN_LID_HIDING_LIFT_Y };
  }
  if (phase === 'entering') {
    if (t <= 0.24) {
      const s = t / 0.24;
      const e = 1 - Math.pow(1 - s, 3);
      return { angle: BIN_LID_MAX_OPEN_ANGLE * e, liftY: 0.1 * e };
    }
    if (t <= 0.68) {
      return { angle: BIN_LID_MAX_OPEN_ANGLE, liftY: 0.1 };
    }
    const c = (t - 0.68) / 0.32;
    const e = c * c * (3 - 2 * c);
    return {
      angle: BIN_LID_MAX_OPEN_ANGLE + (BIN_LID_HIDING_REST_ANGLE - BIN_LID_MAX_OPEN_ANGLE) * e,
      liftY: 0.1 + (BIN_LID_HIDING_LIFT_Y - 0.1) * e,
    };
  }
  // phase === 'exiting'
  if (t <= 0.22) {
    const s = t / 0.22;
    const e = 1 - Math.pow(1 - s, 3);
    return {
      angle: BIN_LID_HIDING_REST_ANGLE + (BIN_LID_MAX_OPEN_ANGLE - BIN_LID_HIDING_REST_ANGLE) * e,
      liftY: BIN_LID_HIDING_LIFT_Y + (0.1 - BIN_LID_HIDING_LIFT_Y) * e,
    };
  }
  if (t <= 0.62) {
    const u = (t - 0.22) / 0.4;
    return { angle: BIN_LID_MAX_OPEN_ANGLE, liftY: 0.1 * (1 - u) };
  }
  const c = (t - 0.62) / 0.38;
  const e = c * c * (3 - 2 * c);
  return { angle: BIN_LID_MAX_OPEN_ANGLE * (1 - e), liftY: 0 };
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
      rotation: obj.rotation ?? 0,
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
  const diag = 0.70710678;
  candidates.push(
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
    [diag, diag],
    [-diag, diag],
    [diag, -diag],
    [-diag, -diag],
  );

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

export function computeHidePropEnterPose(
  startX: number,
  startY: number,
  startZ: number,
  prop: HidePropInfo,
  progress: number,
): HidePropAnimPose {
  const t = Math.max(0, Math.min(1, progress));
  const toCenterX = prop.worldX - startX;
  const toCenterZ = prop.worldZ - startZ;
  const facingYaw =
    Math.hypot(toCenterX, toCenterZ) > 0.05 ? Math.atan2(toCenterX, toCenterZ) : null;

  const HOP_SPLIT = 0.58;
  const fromTop = startY >= prop.topY - 0.5;
  const endRimY = fromTop ? prop.topY - 0.25 : prop.topY - 0.15;

  if (t <= HOP_SPLIT) {
    const s = t / HOP_SPLIT;
    const u = s * s * (3 - 2 * s);
    const x = startX + (prop.worldX - startX) * u;
    const z = startZ + (prop.worldZ - startZ) * u;
    const ctrlY = fromTop ? startY + 0.95 : prop.topY + 2.2;
    const oneMinusS = 1 - s;
    const y = oneMinusS * oneMinusS * startY + 2 * oneMinusS * s * ctrlY + s * s * endRimY;
    const crouch = 0.25 * s;
    const tiltX = Math.sin(s * Math.PI) * (fromTop ? 0.22 : 0.42);
    return { x, y, z, crouch, tiltX, facingYaw };
  }

  const d = (t - HOP_SPLIT) / (1 - HOP_SPLIT);
  const e = 1 - Math.pow(1 - d, 3);
  const y = endRimY + (HIDE_PROP_INSIDE_Y - endRimY) * (d * d);
  const crouch = 0.25 + 0.75 * e;
  const tiltX = 0.06 + (1 - e) * 0.12;
  return { x: prop.worldX, y, z: prop.worldZ, crouch, tiltX, facingYaw };
}

export function computeHidePropExitPose(
  prop: HidePropInfo,
  exitX: number,
  exitZ: number,
  progress: number,
): HidePropAnimPose {
  const t = Math.max(0, Math.min(1, progress));
  const dx = exitX - prop.worldX;
  const dz = exitZ - prop.worldZ;
  const facingYaw = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dx, dz) : null;

  const POP_SPLIT = 0.34;
  const rimExitY = prop.topY - 0.05;

  if (t <= POP_SPLIT) {
    const p = t / POP_SPLIT;
    const e = 1 - (1 - p) * (1 - p);
    const y = HIDE_PROP_INSIDE_Y + (rimExitY - HIDE_PROP_INSIDE_Y) * e;
    const crouch = 1.0 - 0.9 * e;
    const tiltX = 0.06 * (1 - e) - 0.1 * Math.sin(p * Math.PI);
    return { x: prop.worldX, y, z: prop.worldZ, crouch, tiltX, facingYaw };
  }

  const l = (t - POP_SPLIT) / (1 - POP_SPLIT);
  const x = prop.worldX + (exitX - prop.worldX) * l;
  const z = prop.worldZ + (exitZ - prop.worldZ) * l;
  const ctrlY = prop.topY + 1.55;
  const oneMinusL = 1 - l;
  const y = oneMinusL * oneMinusL * rimExitY + 2 * oneMinusL * l * ctrlY;
  const crouch = 0.1 * (1 - l);
  const tiltX = l >= 1 ? 0 : Math.sin(l * Math.PI) * 0.32;
  return { x, y, z, crouch, tiltX, facingYaw };
}

/**
 * Determines whether the AI can spot a player hiding inside a hide prop.
 * - Round metal trash bins (`bin`): requires being close (<= BIN_SPOT_RANGE),
 *   NOT running (`!aiIsRunning && !aiIsRolling && aiSpeed < BIN_SPOT_MAX_SPEED`),
 *   and having unobstructed 3D eye-level line of sight to the peeking head.
 * - Slatted wooden crates (`crate`): visible up to HIDE_PROP_SPOT_RANGE with 3D line of sight.
 */
export function canAiSpotPlayerInHideProp(
  prop: HidePropInfo,
  aiX: number,
  aiY: number,
  aiZ: number,
  aiIsRunning: boolean,
  aiSpeed: number,
  aiIsRolling: boolean,
  collisionGrid: SpatialHashGrid,
): boolean {
  const dist = Math.hypot(aiX - prop.worldX, aiZ - prop.worldZ);
  if (prop.kind === 'bin') {
    if (aiIsRunning || aiIsRolling || aiSpeed >= BIN_SPOT_MAX_SPEED) {
      return false;
    }
    if (dist > BIN_SPOT_RANGE) {
      return false;
    }
  } else if (dist > HIDE_PROP_SPOT_RANGE) {
    return false;
  }

  return collisionGrid.hasLineOfSight3D(
    aiX,
    aiY + BIN_SPOT_EYE_HEIGHT,
    aiZ,
    prop.worldX,
    HIDE_PROP_PEEK_HEAD_Y,
    prop.worldZ,
  );
}
