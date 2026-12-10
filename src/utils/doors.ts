import { GameMode, VoxelObject } from '../types';

export interface BuildingDoorInfo {
  id: string;
  buildingId: string;
  doorIndex: number;
  buildingCenterX: number;
  buildingCenterZ: number;
  /** World X/Z of the door panel on the facade */
  worldX: number;
  worldZ: number;
  /** Local Y of the door center relative to building center (for animated door overlay) */
  worldY: number;
  rotY: number;
  /** Outward unit normal pointing from the building wall into the street */
  normalX: number;
  normalZ: number;
  /** Safe standing position just outside the door */
  outsideX: number;
  outsideZ: number;
  /** Position just inside the doorway for entry/exit animation */
  insideX: number;
  insideZ: number;
  type: 'standard' | 'industrial' | 'shop';
}

export interface BuildingDoorsIndex {
  allDoors: BuildingDoorInfo[];
  doorsByBuilding: Map<string, BuildingDoorInfo[]>;
}

export const DOOR_WORLD_DIMENSIONS: Record<
  'standard' | 'industrial' | 'shop',
  { width: number; height: number }
> = {
  standard: { width: 2.04, height: 4.4 },
  shop: { width: 2.04, height: 4.4 },
  industrial: { width: 4.0, height: 6.0 },
};

export const AWNING_VALANCE_DROP = 0.43;
export const AWNING_BACK_RISE = 0.32;
export const AWNING_CLEARANCE_ABOVE_OPENING = 0.05;

export function getDoorWorldDimensions(doorType?: 'standard' | 'industrial' | 'shop'): {
  width: number;
  height: number;
} {
  return DOOR_WORLD_DIMENSIONS[doorType ?? 'standard'];
}

export function getDoorWorldTopY(
  doorLocalY: number,
  buildingCenterY: number,
  doorType?: 'standard' | 'industrial' | 'shop',
): number {
  return buildingCenterY + doorLocalY + getDoorWorldDimensions(doorType).height * 0.5;
}

export function computeAwningWorldYForOpeningTop(
  openingTopY: number,
  buildingHeight: number,
  clearance = AWNING_CLEARANCE_ABOVE_OPENING,
): number | null {
  const desiredY = Number((openingTopY + AWNING_VALANCE_DROP + clearance).toFixed(2));
  if (desiredY + AWNING_BACK_RISE > buildingHeight - 0.15) return null;
  return desiredY;
}

export function computeAwningWidthForDoor(
  doorType?: 'standard' | 'industrial' | 'shop',
  maxFacadeWidth?: number,
): number {
  const doorDims = getDoorWorldDimensions(doorType);
  const baseWidth = doorType === 'industrial' ? 4.8 : doorType === 'shop' ? 2.4 : 3.2;
  if (maxFacadeWidth === undefined) return baseWidth;
  if (maxFacadeWidth < doorDims.width) {
    return Number(Math.max(doorDims.width, maxFacadeWidth).toFixed(2));
  }
  return Number(Math.min(baseWidth, Math.max(doorDims.width, maxFacadeWidth - 0.2)).toFixed(2));
}

export function extractBuildingDoors(objects: VoxelObject[]): BuildingDoorsIndex {
  const allDoors: BuildingDoorInfo[] = [];
  const doorsByBuilding = new Map<string, BuildingDoorInfo[]>();

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj.doors || obj.doors.length === 0) continue;

    const list: BuildingDoorInfo[] = [];
    const bx = obj.position[0];
    const by = obj.position[1];
    const bz = obj.position[2];

    for (let d = 0; d < obj.doors.length; d++) {
      const door = obj.doors[d];
      const rotY = door.rot[1];
      const normalX = Math.sin(rotY);
      const normalZ = Math.cos(rotY);
      const worldX = bx + door.pos[0];
      const worldY = by + door.pos[1];
      const worldZ = bz + door.pos[2];

      const info: BuildingDoorInfo = {
        id: `${obj.id}:door:${d}`,
        buildingId: obj.id,
        doorIndex: d,
        buildingCenterX: bx,
        buildingCenterZ: bz,
        worldX,
        worldY,
        worldZ,
        rotY,
        normalX,
        normalZ,
        outsideX: worldX + normalX * 1.15,
        outsideZ: worldZ + normalZ * 1.15,
        insideX: worldX - normalX * 1.05,
        insideZ: worldZ - normalZ * 1.05,
        type:
          door.type === 'industrial' ? 'industrial' : door.type === 'shop' ? 'shop' : 'standard',
      };

      allDoors.push(info);
      list.push(info);
    }

    doorsByBuilding.set(obj.id, list);
  }

  return { allDoors, doorsByBuilding };
}

/**
 * Finds an adjacent door the character can enter when holding the directional
 * input toward the door and pressing Jump.
 */
export function findAdjacentDoorForEntry(
  posX: number,
  posY: number,
  posZ: number,
  inputDirX: number,
  inputDirZ: number,
  doors: BuildingDoorInfo[],
  maxDist = 2.35,
): BuildingDoorInfo | null {
  if (posY > 1.5) return null;
  const inputLen = Math.hypot(inputDirX, inputDirZ);
  if (inputLen < 0.2) return null;
  const ndx = inputDirX / inputLen;
  const ndz = inputDirZ / inputLen;

  let best: BuildingDoorInfo | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < doors.length; i++) {
    const door = doors[i];
    // Must be standing in front of the door (not behind the wall)
    const relX = posX - door.worldX;
    const relZ = posZ - door.worldZ;
    const dist = Math.hypot(relX, relZ);
    if (dist > maxDist) continue;

    // Must be on the outside of the door facade
    const frontDot = relX * door.normalX + relZ * door.normalZ;
    if (frontDot < -0.25) continue;

    // Directional input must point INTO the door (-normal)
    const pushDot = ndx * -door.normalX + ndz * -door.normalZ;
    if (pushDot < 0.42) continue;

    // Lateral offset along the wall should be within the doorway width
    const lateral = Math.abs(relX * door.normalZ - relZ * door.normalX);
    const maxLateral = door.type === 'industrial' ? 2.1 : 1.45;
    if (lateral > maxLateral) continue;

    const score = pushDot * 2.0 - dist;
    if (score > bestScore) {
      bestScore = score;
      best = door;
    }
  }

  return best;
}

/**
 * Selects which door of a building to exit through based on the held directional input.
 * If no direction is held, falls back to the door index the character entered through.
 */
export function selectExitDoor(
  doors: BuildingDoorInfo[],
  inputDirX: number,
  inputDirZ: number,
  fallbackDoorIndex = 0,
): BuildingDoorInfo | null {
  if (doors.length === 0) return null;
  if (doors.length === 1) return doors[0];

  const inputLen = Math.hypot(inputDirX, inputDirZ);
  if (inputLen < 0.2) {
    return doors[Math.max(0, Math.min(doors.length - 1, fallbackDoorIndex))];
  }

  const ndx = inputDirX / inputLen;
  const ndz = inputDirZ / inputLen;

  let best = doors[0];
  let bestScore = -Infinity;

  for (let i = 0; i < doors.length; i++) {
    const door = doors[i];
    const normalDot = ndx * door.normalX + ndz * door.normalZ;

    // Also factor in direction from building center to door in case two doors share a facade
    const fromCx = door.worldX - door.buildingCenterX;
    const fromCz = door.worldZ - door.buildingCenterZ;
    const fromCLen = Math.hypot(fromCx, fromCz) || 1;
    const posDot = ndx * (fromCx / fromCLen) + ndz * (fromCz / fromCLen);

    const score = normalDot * 0.7 + posDot * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = door;
    }
  }

  return best;
}

/**
 * Picks the exit door of a building farthest from a known threat/avoid door
 * (used when the AI sees which door the Seeker exited and flees via another door).
 */
export function pickFarthestExitDoor(
  doors: BuildingDoorInfo[],
  avoidDoor: BuildingDoorInfo,
): BuildingDoorInfo {
  if (doors.length <= 1) return doors[0] ?? avoidDoor;

  let best = avoidDoor;
  let bestDistSq = -1;

  for (let i = 0; i < doors.length; i++) {
    const cand = doors[i];
    if (cand.doorIndex === avoidDoor.doorIndex) continue;
    const dx = cand.outsideX - avoidDoor.outsideX;
    const dz = cand.outsideZ - avoidDoor.outsideZ;
    const distSq = dx * dx + dz * dz;
    if (distSq > bestDistSq) {
      bestDistSq = distSq;
      best = cand;
    }
  }

  return best;
}

export const HOMEOWNER_MAX_ANGER_DURATION = 9.0;
export const HOMEOWNER_REENTRY_EVICT_DELAY = 1.0;
export const HOMEOWNER_EVICT_STUN_DURATION = 1.0;

export interface HomeownerBuildingState {
  elapsed: number;
  delay: number;
  evictedBefore: boolean;
  reentryTimer: number;
}

export interface HomeownerStepResult {
  anger: number;
  shouldEvict: boolean;
}

export function createHomeownerBuildingState(
  rng: () => number = Math.random,
): HomeownerBuildingState {
  return {
    elapsed: 0,
    delay: 2.0 + rng() * 2.5,
    evictedBefore: false,
    reentryTimer: 0,
  };
}

export function onBuildingEntered(state: HomeownerBuildingState): void {
  if (state.evictedBefore) {
    state.reentryTimer = 0;
  }
}

export function stepHomeownerAnger(state: HomeownerBuildingState, dt: number): HomeownerStepResult {
  if (state.evictedBefore) {
    state.reentryTimer += dt;
    if (state.reentryTimer >= HOMEOWNER_REENTRY_EVICT_DELAY) {
      state.reentryTimer = 0;
      return { anger: 1.0, shouldEvict: true };
    }
    return { anger: 1.0, shouldEvict: false };
  }

  state.elapsed += dt;
  const overDelay = state.elapsed - state.delay;
  if (overDelay < 0) {
    return { anger: 0, shouldEvict: false };
  }
  if (overDelay >= HOMEOWNER_MAX_ANGER_DURATION) {
    state.evictedBefore = true;
    state.reentryTimer = 0;
    return { anger: 1.0, shouldEvict: true };
  }
  return {
    anger: Math.max(0.08, Math.min(1.0, overDelay / HOMEOWNER_MAX_ANGER_DURATION)),
    shouldEvict: false,
  };
}

export function pickRandomDoor(
  doors: BuildingDoorInfo[],
  rng: () => number = Math.random,
): BuildingDoorInfo | null {
  if (doors.length === 0) return null;
  if (doors.length === 1) return doors[0];
  const raw = Math.floor(rng() * doors.length);
  const idx = Math.max(0, Math.min(doors.length - 1, raw));
  return doors[idx];
}

/**
 * Homeowner anger persists across rounds within the same Hide & Seek match
 * and only resets when starting a new match (round 1) or outside Hide & Seek.
 */
export function shouldResetHomeownerAngerForRound(mode: GameMode, currentRound: number): boolean {
  return mode !== GameMode.HIDE_AND_SEEK || currentRound <= 1;
}

export const CHIMNEY_ENTER_DURATION = 0.72;

export interface BuildingChimneyInfo {
  id: string;
  buildingId: string;
  buildingCenterX: number;
  buildingCenterZ: number;
  worldX: number;
  worldZ: number;
  topY: number;
  baseY: number;
  halfWidth: number;
  halfDepth: number;
  isIndustrial: boolean;
}

export function extractBuildingChimneys(objects: VoxelObject[]): BuildingChimneyInfo[] {
  const chimneys: BuildingChimneyInfo[] = [];

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    // Only extract chimneys for buildings that also have at least one exit door
    if (!obj.doors || obj.doors.length === 0) continue;

    const bx = obj.position[0];
    const by = obj.position[1];
    const bz = obj.position[2];
    const isIndustrial = obj.type === 'factory';

    if (obj.attachedChimneys && obj.attachedChimneys.length > 0) {
      for (let c = 0; c < obj.attachedChimneys.length; c++) {
        const ch = obj.attachedChimneys[c];
        let dW = ch.scale[0];
        const dH = ch.scale[1];
        let dD = ch.scale[2];
        if (ch.rotation !== undefined && Math.abs(Math.sin(ch.rotation)) > 0.5) {
          const temp = dW;
          dW = dD;
          dD = temp;
        }
        const worldX = bx + ch.pos[0];
        const absY = by + ch.pos[1];
        const worldZ = bz + ch.pos[2];

        chimneys.push({
          id: `${obj.id}:chimney:${c}`,
          buildingId: obj.id,
          buildingCenterX: bx,
          buildingCenterZ: bz,
          worldX,
          worldZ,
          topY: absY + dH / 2,
          baseY: absY - dH / 2,
          halfWidth: dW / 2,
          halfDepth: dD / 2,
          isIndustrial,
        });
      }
    }

    if (obj.chimney) {
      const worldX = obj.chimney.position[0];
      const absY = obj.chimney.position[1];
      const worldZ = obj.chimney.position[2];
      const dW = obj.chimney.scale[0];
      const dH = obj.chimney.scale[1];
      const dD = obj.chimney.scale[2];

      chimneys.push({
        id: `${obj.id}:chimney:legacy`,
        buildingId: obj.id,
        buildingCenterX: bx,
        buildingCenterZ: bz,
        worldX,
        worldZ,
        topY: absY + dH / 2,
        baseY: absY - dH / 2,
        halfWidth: dW / 2,
        halfDepth: dD / 2,
        isIndustrial,
      });
    }
  }

  return chimneys;
}

/**
 * Checks whether the player is pressing downward (S / ArrowDown / downward joystick drag)
 * to enter a chimney when standing on top of it and pressing Jump.
 */
export function isDownwardChimneyInput(rawInputX: number, rawInputZ: number): boolean {
  return rawInputZ <= -0.35 && Math.abs(rawInputZ) >= Math.abs(rawInputX) * 0.6;
}

/**
 * Finds the chimney the character is standing directly on top of.
 */
export function findChimneyForEntry(
  posX: number,
  posY: number,
  posZ: number,
  chimneys: BuildingChimneyInfo[],
  horizontalMargin = 0.45,
  verticalTolerance = 0.45,
): BuildingChimneyInfo | null {
  let best: BuildingChimneyInfo | null = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < chimneys.length; i++) {
    const ch = chimneys[i];
    if (Math.abs(posY - ch.topY) > verticalTolerance) continue;
    const dx = Math.abs(posX - ch.worldX);
    const dz = Math.abs(posZ - ch.worldZ);
    if (dx > ch.halfWidth + horizontalMargin || dz > ch.halfDepth + horizontalMargin) continue;

    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = ch;
    }
  }

  return best;
}
