import * as THREE from 'three';
import { FlagObjective, GameMode, GameStatus, LadderState, VisualState } from '../types';
import {
  CLIMB_SPEED,
  CLIMB_THRESHOLD,
  CollisionBox,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  SpatialHashGrid,
  STAMINA_CLIMB_COST,
  STAMINA_EXHAUSTION_RECOVERY_THRESHOLD,
  STAMINA_EXHAUSTION_THRESHOLD,
  STAMINA_JUMP_COST,
  STAMINA_LADDER_CLIMB_COST,
  STAMINA_MAX,
  checkLineOfSight,
  getTerrainHeight,
  isPositionBlocked,
  worldToIndex,
} from './physics';
import {
  EdgeType,
  LadderZone,
  MAX_SCALABLE_HEIGHT,
  NavNode,
  NavigationGraph,
  getMapCornerFactor,
  getSegmentClearanceFromPoint,
  isPointInMapCorner,
  isSeekerPinningCorner,
} from './navigation';

export interface AIWaypoint {
  id?: string;
  x: number;
  y: number;
  z: number;
  edgeType?: EdgeType | null;
  isCorner?: boolean;
}

export interface WhiskerHit {
  isBlocked: boolean;
  hitPoint: THREE.Vector3;
  dist: number;
}

export interface AIInput {
  moveDir: THREE.Vector3;
  jump: boolean;
  run: boolean;
  ladderUp: boolean;
  ladderDown: boolean;
  grabLadder: boolean;
  charge: boolean;
  climb: boolean;
  attemptRoll: boolean;
}

export interface AIContext {
  // Physics state refs
  pos: React.MutableRefObject<THREE.Vector3>;
  vel: React.MutableRefObject<THREE.Vector3>;
  lastDir: React.MutableRefObject<THREE.Vector2>;
  isGrounded: React.MutableRefObject<boolean>;
  isCharging: React.MutableRefObject<boolean>;
  isRolling: React.MutableRefObject<boolean>;
  stamina: React.MutableRefObject<number>;
  isExhausted: React.MutableRefObject<boolean>;
  stunTimer: React.MutableRefObject<number>;
  jumpDelayTimer: React.MutableRefObject<number>;
  airTimeHighPoint: React.MutableRefObject<number>;
  jumpPressedPrev: React.MutableRefObject<boolean>;
  rollTimer: React.MutableRefObject<number>;
  jumpBufferTimer: React.MutableRefObject<number>;
  stumbleTimer: React.MutableRefObject<number>;
  stumbleVelocity: React.MutableRefObject<THREE.Vector3>;
  landingAnimTimer: React.MutableRefObject<number>;
  lastFallDist: React.MutableRefObject<number>;
  prevPos: React.MutableRefObject<THREE.Vector3>;
  smoothedMoveSpeed: React.MutableRefObject<number>;
  ladderState: React.MutableRefObject<LadderState>;
  noiseLevelRef: React.MutableRefObject<number>;

  // Navigation & Decision refs
  path: React.MutableRefObject<AIWaypoint[]>;
  pathIndex: React.MutableRefObject<number>;
  pathRecalcTimer: React.MutableRefObject<number>;
  lastPathTarget: React.MutableRefObject<THREE.Vector3>;
  hidingSpot: React.MutableRefObject<THREE.Vector3>;
  targetPosRef: React.MutableRefObject<THREE.Vector3>;
  lastKnownPlayerPos: React.MutableRefObject<THREE.Vector3>;
  playerLastVel: React.MutableRefObject<THREE.Vector3>;
  lastKnownPlayerDir: React.MutableRefObject<THREE.Vector3>;
  hasLastKnownPlayerPos: React.MutableRefObject<boolean>;
  heardEmojiTimer: React.MutableRefObject<number>;
  localSearchCount: React.MutableRefObject<number>;
  searchedSpotIds: React.MutableRefObject<Set<string>>;
  wanderTarget: React.MutableRefObject<THREE.Vector3>;
  wanderTargetTimer: React.MutableRefObject<number>;
  visitedQuadrants: React.MutableRefObject<Set<number>>;
  searchTimer: React.MutableRefObject<number>;
  fleeTimer: React.MutableRefObject<number>;
  wasPursuingPlayer: React.MutableRefObject<boolean>;
  isCustomDestination: React.MutableRefObject<boolean>;
  stillTimer: React.MutableRefObject<number>;
  searchLookTimer: React.MutableRefObject<number>;

  // Stuck & recovery refs
  stuckTimer: React.MutableRefObject<number>;
  waypointTimer: React.MutableRefObject<number>;
  lateralDetourDir: React.MutableRefObject<THREE.Vector3>;
  lateralDetourTimer: React.MutableRefObject<number>;
  longStuckTimer: React.MutableRefObject<number>;
  longStuckPos: React.MutableRefObject<THREE.Vector3>;
  lastProgressPos: React.MutableRefObject<THREE.Vector3>;
  lastRouteSig: React.MutableRefObject<string>;
  routeRepeatCount: React.MutableRefObject<number>;
  avoidNodeIds: React.MutableRefObject<Set<string>>;
  ladderStuckTimer: React.MutableRefObject<number>;
  prevLadderY: React.MutableRefObject<number>;

  // Whiskers refs
  whiskerCenterHit: React.MutableRefObject<WhiskerHit | null>;
  whiskerLeftHit: React.MutableRefObject<WhiskerHit | null>;
  whiskerRightHit: React.MutableRefObject<WhiskerHit | null>;
  whiskerCenterDir: React.MutableRefObject<THREE.Vector3>;
  whiskerLeftDir: React.MutableRefObject<THREE.Vector3>;
  whiskerRightDir: React.MutableRefObject<THREE.Vector3>;
  whiskerCenterLen: React.MutableRefObject<number>;
  whiskerSideLen: React.MutableRefObject<number>;

  // Visual / Gaze refs
  visualStateRef: React.MutableRefObject<Partial<VisualState>>;
  lookAtTarget: React.MutableRefObject<THREE.Vector3 | null>;
  emojiRef: React.MutableRefObject<string>;
}

// Reusable scratch vectors & buffers (zero per-frame allocations)
const scratchTargetPos = new THREE.Vector3();
const scratchDir = new THREE.Vector3();
const scratchEyeA = new THREE.Vector3();
const scratchEyeB = new THREE.Vector3();
const scratchHead = new THREE.Vector3();
const scratchTorso = new THREE.Vector3();
const scratchFeet = new THREE.Vector3();
const scratchProjected = new THREE.Vector3();
const scratchWallBoxes: CollisionBox[] = [];

interface ActiveSearchSpot {
  id: string;
  x: number;
  y: number;
  z: number;
}

interface AIHumanState {
  smoothedMoveDir: THREE.Vector3;
  smoothedWhiskerSteer: number;
  isRestingSprint: boolean;
  isRestingLadder: boolean;
  scanBaseAngle: number;
  scanElapsed: number;
  scanDuration: number;
  coverHoldTimer: number;
  coverHoldDuration: number;
  wheatSpotReactionTimer: number;
  committedFlagId: string | null;
  gazeTarget: THREE.Vector3;
  sightTimer: number;
  noiseTimer: number;
  rollDecided: boolean;
  rollMiss: boolean;
  ledgeWait: number;
  ledgeWaitTarget: number;
  jumpBotch: 'none' | 'late' | 'short';
  landingJogTimer: number;
  sprintLapseCooldown: number;
  sprintLapseTimer: number;
  ladderRetreatZoneIndex: number;
  retreatAvoidIds: string[];
  retreatAvoidTimer: number;
  radarRefreshTimer: number;
  aiInput: AIInput;
  whiskerBuffers: {
    center: WhiskerHit;
    left: WhiskerHit;
    right: WhiskerHit;
  };
}

export const WHEAT_REVEAL_DIST_FAST = 2.8;
export const WHEAT_REVEAL_DIST_WALK = 7.0;
export const WHEAT_REVEAL_DIST_SLOW = 9.0;
export const WHEAT_SLOW_SPEED_THRESHOLD = 5.5;
export const WHEAT_FAST_SPEED_THRESHOLD = 9.2;

/**
 * Computes the distance at which an observer can spot a Hider crouched inside a wheat plantation.
 * - Sprinting / rolling / moving fast: tight bump-only radius (2.8m)
 * - Normal walking (not sprinting): medium inspection radius (7.0m)
 * - Walking slowly / creeping / pausing nearby: wide careful-search radius (up to 9.0m)
 */
export function getWheatRevealDistance(
  observerSpeed: number,
  isObserverRunning: boolean,
  isObserverRolling: boolean = false,
): number {
  if (isObserverRunning || isObserverRolling || observerSpeed >= WHEAT_FAST_SPEED_THRESHOLD) {
    return WHEAT_REVEAL_DIST_FAST;
  }
  if (observerSpeed <= WHEAT_SLOW_SPEED_THRESHOLD) {
    return WHEAT_REVEAL_DIST_SLOW;
  }
  const t = THREE.MathUtils.clamp(
    (observerSpeed - WHEAT_SLOW_SPEED_THRESHOLD) / (8.5 - WHEAT_SLOW_SPEED_THRESHOLD),
    0,
    1,
  );
  return THREE.MathUtils.lerp(WHEAT_REVEAL_DIST_SLOW, WHEAT_REVEAL_DIST_WALK, t);
}

// Track active local search target & human steering state per AIContext without breaking AIContext shape
const activeSearchSpots = new WeakMap<AIContext, ActiveSearchSpot>();
const discoveredFlagIdsByAi = new WeakMap<AIContext, Set<string>>();
const humanStates = new WeakMap<AIContext, AIHumanState>();
const staminaStyleCache = new WeakMap<
  HTMLDivElement,
  { width: string; bg: string; display: string }
>();

function getHumanState(ai: AIContext): AIHumanState {
  let state = humanStates.get(ai);
  if (!state) {
    state = {
      smoothedMoveDir: new THREE.Vector3(),
      smoothedWhiskerSteer: 0,
      isRestingSprint: false,
      isRestingLadder: false,
      scanBaseAngle: 0,
      scanElapsed: 0,
      scanDuration: 0.7,
      coverHoldTimer: 0,
      coverHoldDuration: 0,
      wheatSpotReactionTimer: 0,
      committedFlagId: null,
      gazeTarget: new THREE.Vector3(),
      sightTimer: 0,
      noiseTimer: 0,
      rollDecided: false,
      rollMiss: false,
      ledgeWait: 0,
      ledgeWaitTarget: 0,
      jumpBotch: 'none',
      landingJogTimer: 0,
      sprintLapseCooldown: 0,
      sprintLapseTimer: 0,
      ladderRetreatZoneIndex: -1,
      retreatAvoidIds: [],
      retreatAvoidTimer: 0,
      radarRefreshTimer: 0,
      aiInput: {
        moveDir: new THREE.Vector3(),
        jump: false,
        run: false,
        ladderUp: false,
        ladderDown: false,
        grabLadder: false,
        charge: false,
        climb: false,
        attemptRoll: false,
      },
      whiskerBuffers: {
        center: { isBlocked: false, hitPoint: new THREE.Vector3(), dist: 0 },
        left: { isBlocked: false, hitPoint: new THREE.Vector3(), dist: 0 },
        right: { isBlocked: false, hitPoint: new THREE.Vector3(), dist: 0 },
      },
    };
    humanStates.set(ai, state);
  }
  return state;
}

/**
 * Delays acknowledging a fresh sighting by up to ~0.95s scaled by `assist` (0 = instant).
 * Once acknowledged, contact is kept until the target is lost, so it just looks like a slow reflex.
 */
function applyReactionDelay(
  human: AIHumanState,
  rawContact: boolean,
  dt: number,
  assist: number,
): boolean {
  if (assist <= 0) {
    human.sightTimer = 0;
    return rawContact;
  }
  if (rawContact) {
    human.sightTimer += dt;
    return human.sightTimer >= assist * 0.95;
  }
  human.sightTimer = Math.max(0, human.sightTimer - dt * 2);
  return false;
}

/**
 * Delays reacting to footsteps/splashes by up to ~0.65s scaled by `assist` (0 = instant).
 */
function applyNoiseReactionDelay(
  human: AIHumanState,
  rawHeard: boolean,
  dt: number,
  assist: number,
): boolean {
  if (assist <= 0) {
    human.noiseTimer = 0;
    return rawHeard;
  }
  if (rawHeard) {
    human.noiseTimer += dt;
    return human.noiseTimer >= assist * 0.65;
  }
  human.noiseTimer = Math.max(0, human.noiseTimer - dt * 2);
  return false;
}

const WHISKER_SIDE_ANGLE = (35 * Math.PI) / 180;
const COS_SIDE = Math.cos(WHISKER_SIDE_ANGLE);
const SIN_SIDE = Math.sin(WHISKER_SIDE_ANGLE);

function getQuadrant(x: number, z: number): 1 | 2 | 3 | 4 {
  if (x >= 0 && z >= 0) return 1;
  if (x < 0 && z >= 0) return 2;
  if (x < 0 && z < 0) return 3;
  return 4;
}

function getExplorationWaypoint(
  currentPos: THREE.Vector3,
  avoidPos: THREE.Vector3,
  visitedQuadrants: Set<number>,
  graph: NavigationGraph,
  minDist: number = 10.0,
): THREE.Vector3 {
  const nodesArray =
    graph.nodesArray.length > 0 ? graph.nodesArray : Array.from(graph.nodes.values());
  if (nodesArray.length === 0) return new THREE.Vector3(0, 0, 0);

  const minDistSq = minDist * minDist;
  const avoidQuad = getQuadrant(avoidPos.x, avoidPos.z);
  const toAvoidX = avoidPos.x - currentPos.x;
  const toAvoidZ = avoidPos.z - currentPos.z;
  const distToAvoid = Math.hypot(toAvoidX, toAvoidZ);
  const dirToAvoidX = distToAvoid > 0.01 ? toAvoidX / distToAvoid : 0;
  const dirToAvoidZ = distToAvoid > 0.01 ? toAvoidZ / distToAvoid : 0;
  let best: NavNode | null = null;
  let bestScore = -Infinity;
  const halfSize = Math.floor(graph.worldSize / 2);

  // Reservoir-sample up to 120 candidate nodes for O(N) scan with natural human exploration variety
  const stride = Math.max(1, Math.floor(nodesArray.length / 120));
  const offset = Math.floor(Math.random() * stride);
  for (let i = offset; i < nodesArray.length; i += stride) {
    const node = nodesArray[i];
    if (node.isWater) continue;
    const edges = graph.edges.get(node.id);
    if (!edges || edges.length === 0) continue;
    const dx = node.x - currentPos.x;
    const dz = node.z - currentPos.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDistSq) continue;

    const dist = Math.sqrt(distSq);
    const dAvoid = Math.hypot(node.x - avoidPos.x, node.z - avoidPos.z);
    const quad = getQuadrant(node.x, node.z);
    let score = Math.random() * 14.0 + Math.min(dAvoid, 32.0) * 1.1 - Math.abs(dist - 20.0) * 0.4;
    if (distToAvoid < 24.0 && dist > 1.0) {
      const dotTowardAvoid = (dx / dist) * dirToAvoidX + (dz / dist) * dirToAvoidZ;
      if (dotTowardAvoid > 0.2) {
        score -= dotTowardAvoid * 85.0;
      } else if (dotTowardAvoid < -0.15) {
        score += -dotTowardAvoid * 24.0;
      }
    }
    if (!visitedQuadrants.has(quad)) score += 28.0;
    if (quad === avoidQuad) score -= 18.0;
    if (node.y < 0.8) score += 8.0;
    if (node.isCorner) score += 6.0;
    const cf = getMapCornerFactor(node.x, node.z, halfSize);
    if (cf > 0) score -= cf * 140.0;

    if (score > bestScore) {
      bestScore = score;
      best = node;
    }
  }

  if (best) {
    return new THREE.Vector3(best.x, best.y, best.z);
  }
  return getRandomWaypoint(currentPos, graph, minDist);
}

export function getRandomWaypoint(
  currentPos: THREE.Vector3,
  graph?: NavigationGraph | null,
  minDist: number = 8.0,
): THREE.Vector3 {
  if (!graph || !graph.nodes || graph.nodes.size === 0) {
    return new THREE.Vector3(0, 0, 0);
  }

  const nodesArray =
    graph.nodesArray.length > 0 ? graph.nodesArray : Array.from(graph.nodes.values());
  const minDistSq = minDist * minDist;
  let chosen: NavNode | null = null;
  let validCount = 0;

  for (let i = 0; i < nodesArray.length; i++) {
    const node = nodesArray[i];
    if (node.isWater) continue;
    const dx = node.x - currentPos.x;
    const dz = node.z - currentPos.z;
    if (dx * dx + dz * dz >= minDistSq) {
      const edges = graph.edges.get(node.id);
      if (edges && edges.length > 0) {
        validCount++;
        if (Math.random() * validCount < 1) {
          chosen = node;
        }
      }
    }
  }

  const randomNode = chosen ?? nodesArray[Math.floor(Math.random() * nodesArray.length)];
  return new THREE.Vector3(randomNode.x, randomNode.y, randomNode.z);
}

const FLEE_FAN_ANGLES = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.75, -1.75, 2.1, -2.1];
const RUNWAY_PROBES = [3.0, 5.0, 7.0];

/**
 * Computes a smooth, obstacle-, water-, and map-corner-aware horizontal direction away from the Seeker.
 * Used as a seamless 1-frame continuity bridge whenever a chased Hider clears/replans its path
 * so it never stops dead, loses momentum, or drives itself into a map border corner.
 */
function computeEmergencyFleeDirection(
  aiPos: THREE.Vector3,
  seekerPos: THREE.Vector3,
  preferredDir: THREE.Vector3,
  collisionGrid: SpatialHashGrid,
  wGrid: number[][],
  worldSize: number,
  outDir: THREE.Vector3,
): boolean {
  const awayX = aiPos.x - seekerPos.x;
  const awayZ = aiPos.z - seekerPos.z;
  const awayLen = Math.hypot(awayX, awayZ);
  const baseAngle =
    awayLen > 0.05
      ? Math.atan2(awayX / awayLen, awayZ / awayLen)
      : preferredDir.lengthSq() > 0.01
        ? Math.atan2(preferredDir.x, preferredDir.z)
        : 0;

  const halfSize = Math.floor(worldSize / 2);
  const borderMin = -halfSize + PLAYER_RADIUS + 0.4;
  const borderMax = halfSize - PLAYER_RADIUS - 0.4;
  const checkWater = aiPos.y >= -0.35 && aiPos.y <= 0.6;
  const startCorner = getMapCornerFactor(aiPos.x, aiPos.z, halfSize);
  const pinned = isSeekerPinningCorner(aiPos.x, aiPos.z, seekerPos.x, seekerPos.z, halfSize);

  // Keep existing smoothed movement heading if it is already safely moving away from the Seeker,
  // not pinned in a corner, and clear of upcoming map border corners.
  if (preferredDir.lengthSq() > 0.01 && awayLen > 0.05 && !pinned) {
    const pLen = Math.hypot(preferredDir.x, preferredDir.z);
    if (pLen > 0.01) {
      const px = preferredDir.x / pLen;
      const pz = preferredDir.z / pLen;
      const dotAway = px * (awayX / awayLen) + pz * (awayZ / awayLen);
      if (dotAway > 0.1) {
        const probeX = aiPos.x + px * 1.4;
        const probeZ = aiPos.z + pz * 1.4;
        const aheadCorner = getMapCornerFactor(
          THREE.MathUtils.clamp(aiPos.x + px * 4.5, -halfSize, halfSize),
          THREE.MathUtils.clamp(aiPos.z + pz * 4.5, -halfSize, halfSize),
          halfSize,
        );
        if (
          aheadCorner < 0.15 &&
          probeX > borderMin &&
          probeX < borderMax &&
          probeZ > borderMin &&
          probeZ < borderMax &&
          !isPositionBlocked(probeX, aiPos.y, probeZ, collisionGrid, PLAYER_RADIUS * 0.85)
        ) {
          const gx = worldToIndex(probeX, halfSize, worldSize);
          const gz = worldToIndex(probeZ, halfSize, worldSize);
          if (!checkWater || wGrid[gx]?.[gz] !== 1) {
            outDir.set(px, 0, pz);
            return true;
          }
        }
      }
    }
  }

  let bestScore = -Infinity;
  let bestDx = 0;
  let bestDz = 0;
  let foundClear = false;

  for (let i = 0; i < FLEE_FAN_ANGLES.length; i++) {
    const offset = FLEE_FAN_ANGLES[i];
    if (Math.abs(offset) > 1.5 && !pinned && startCorner < 0.06) {
      continue;
    }
    const angle = baseAngle + offset;
    const dx = Math.sin(angle);
    const dz = Math.cos(angle);
    const probeX = aiPos.x + dx * 1.5;
    const probeZ = aiPos.z + dz * 1.5;
    if (probeX <= borderMin || probeX >= borderMax || probeZ <= borderMin || probeZ >= borderMax) {
      continue;
    }
    if (isPositionBlocked(probeX, aiPos.y, probeZ, collisionGrid, PLAYER_RADIUS * 0.85)) {
      continue;
    }
    if (checkWater) {
      const gx = worldToIndex(probeX, halfSize, worldSize);
      const gz = worldToIndex(probeZ, halfSize, worldSize);
      if (wGrid[gx]?.[gz] === 1) continue;
    }

    let runway = 1.5;
    for (let r = 0; r < RUNWAY_PROBES.length; r++) {
      const d = RUNWAY_PROBES[r];
      const rx = aiPos.x + dx * d;
      const rz = aiPos.z + dz * d;
      if (rx <= borderMin || rx >= borderMax || rz <= borderMin || rz >= borderMax) {
        break;
      }
      if (isPositionBlocked(rx, aiPos.y, rz, collisionGrid, PLAYER_RADIUS * 0.85)) {
        break;
      }
      if (checkWater) {
        const rgx = worldToIndex(rx, halfSize, worldSize);
        const rgz = worldToIndex(rz, halfSize, worldSize);
        if (wGrid[rgx]?.[rgz] === 1) break;
      }
      runway = d;
    }

    const endX = THREE.MathUtils.clamp(aiPos.x + dx * Math.max(3.5, runway), -halfSize, halfSize);
    const endZ = THREE.MathUtils.clamp(aiPos.z + dz * Math.max(3.5, runway), -halfSize, halfSize);
    const endCorner = getMapCornerFactor(endX, endZ, halfSize);

    let score =
      Math.cos(offset) * (pinned ? 35.0 : 58.0) +
      runway * 14.0 -
      endCorner * 260.0 -
      endCorner * endCorner * 120.0 -
      (endCorner > startCorner + 0.02 ? 75.0 : 0);

    if (pinned) {
      const stepDistSeeker = Math.hypot(
        aiPos.x + dx * 3.0 - seekerPos.x,
        aiPos.z + dz * 3.0 - seekerPos.z,
      );
      if (stepDistSeeker < Math.max(2.5, awayLen * 0.65)) {
        score -= 120.0;
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestDx = dx;
      bestDz = dz;
      foundClear = true;
    }
  }

  if (foundClear) {
    outDir.set(bestDx, 0, bestDz);
    return true;
  }

  if (startCorner >= 0.06 && aiPos.x * aiPos.x + aiPos.z * aiPos.z > 0.1) {
    outDir.set(-aiPos.x, 0, -aiPos.z).normalize();
    return true;
  }

  outDir.set(Math.sin(baseAngle), 0, Math.cos(baseAngle));
  return true;
}

/**
 * Converts a NavNode array from findPath/smoothPath into AIWaypoints with resolved edge types.
 */
export function buildWaypointsFromNavPath(
  smoothed: NavNode[],
  navGraph: NavigationGraph,
): AIWaypoint[] {
  return smoothed.map((n, idx) => {
    const prevNode = idx > 0 ? smoothed[idx - 1] : null;
    const rawEdgeType = prevNode ? navGraph.getEdgeType(prevNode, n) : null;
    const diffY = prevNode ? n.y - prevNode.y : 0;
    const edgeType: EdgeType = prevNode
      ? (n.edgeType ??
        rawEdgeType ??
        (diffY < -1.0
          ? 'drop'
          : diffY > CLIMB_THRESHOLD && diffY <= MAX_SCALABLE_HEIGHT
            ? 'climb'
            : 'walk'))
      : 'walk';
    return { id: n.id, x: n.x, y: n.y, z: n.z, edgeType, isCorner: n.isCorner };
  });
}

/**
 * Casts a horizontal whisker ray and returns collision info if blocked by an obstacle or map edge.
 */
function castWhisker(
  pos: THREE.Vector3,
  dirX: number,
  dirZ: number,
  maxLen: number,
  collisionGrid: SpatialHashGrid,
  worldSize: number,
  checkWater: boolean,
  wGrid: number[][],
  outHit: WhiskerHit,
): WhiskerHit | null {
  const halfSize = Math.floor(worldSize / 2);
  const bound = halfSize - PLAYER_RADIUS - 0.1;
  const stepSize = 0.4;
  const steps = Math.ceil(maxLen / stepSize);
  const probeRad = PLAYER_RADIUS * 0.55;

  for (let s = 1; s <= steps; s++) {
    const dist = Math.min(maxLen, s * stepSize);
    const px = pos.x + dirX * dist;
    const pz = pos.z + dirZ * dist;

    const outOfBounds = px < -bound || px > bound || pz < -bound || pz > bound;
    const blocked = outOfBounds || isPositionBlocked(px, pos.y + 0.15, pz, collisionGrid, probeRad);

    let waterBlocked = false;
    if (!blocked && checkWater && pos.y >= -0.3 && pos.y <= 0.6) {
      const gx = worldToIndex(px, halfSize, worldSize);
      const gz = worldToIndex(pz, halfSize, worldSize);
      if (wGrid[gx]?.[gz] === 1) {
        waterBlocked = true;
      }
    }

    if (blocked || waterBlocked) {
      outHit.isBlocked = true;
      outHit.hitPoint.set(px, pos.y, pz);
      outHit.dist = dist;
      return outHit;
    }
  }

  return null;
}

/**
 * Updates 3-ray whisker sensors (center, left -35°, right +35°) in the AI's facing/heading direction.
 */
function updateWhiskerSensors(
  ai: AIContext,
  headingX: number,
  headingZ: number,
  collisionGrid: SpatialHashGrid,
  wGrid: number[][],
  worldSize: number,
  checkWater: boolean,
): { center: WhiskerHit | null; left: WhiskerHit | null; right: WhiskerHit | null } {
  const len = Math.hypot(headingX, headingZ);
  const fx = len > 0.01 ? headingX / len : ai.lastDir.current.x;
  const fz = len > 0.01 ? headingZ / len : ai.lastDir.current.y;
  const normLen = Math.hypot(fx, fz) || 1;
  const nx = fx / normLen;
  const nz = fz / normLen;

  // Left (+35° CCW) and Right (-35° CW) rotated vectors in XZ
  const lx = nx * COS_SIDE - nz * SIN_SIDE;
  const lz = nx * SIN_SIDE + nz * COS_SIDE;
  const rx = nx * COS_SIDE + nz * SIN_SIDE;
  const rz = -nx * SIN_SIDE + nz * COS_SIDE;

  ai.whiskerCenterDir.current.set(nx, 0, nz);
  ai.whiskerLeftDir.current.set(lx, 0, lz);
  ai.whiskerRightDir.current.set(rx, 0, rz);

  const cLen = ai.whiskerCenterLen.current;
  const sLen = ai.whiskerSideLen.current;
  const pos = ai.pos.current;

  const { whiskerBuffers } = getHumanState(ai);
  const center = castWhisker(
    pos,
    nx,
    nz,
    cLen,
    collisionGrid,
    worldSize,
    checkWater,
    wGrid,
    whiskerBuffers.center,
  );
  const left = castWhisker(
    pos,
    lx,
    lz,
    sLen,
    collisionGrid,
    worldSize,
    checkWater,
    wGrid,
    whiskerBuffers.left,
  );
  const right = castWhisker(
    pos,
    rx,
    rz,
    sLen,
    collisionGrid,
    worldSize,
    checkWater,
    wGrid,
    whiskerBuffers.right,
  );

  ai.whiskerCenterHit.current = center;
  ai.whiskerLeftHit.current = left;
  ai.whiskerRightHit.current = right;

  return { center, left, right };
}

export interface AIUpdateParams {
  dt: number;
  status: GameStatus;
  mode: GameMode;
  currentRound: number;
  worldSize: number;
  addDestinationMode: boolean;
  playerPos: THREE.Vector3;
  playerVel: THREE.Vector3;
  playerNoiseLevel: number;
  collisionGrid: SpatialHashGrid;
  bGrid: number[][];
  wGrid: number[][];
  ladderZones: LadderZone[];
  navGraph: NavigationGraph | null;
  onEmojiChange: (emoji: string) => void;
  activeFlags?: FlagObjective[];
  playerHiddenInWheat?: boolean;
  playerHidePropVisibility?: 'none' | 'concealed' | 'spotted';
  wheatCells?: Set<number>;
  playerSpeed?: number;
  playerIsRunning?: boolean;
  playerIsRolling?: boolean;
  /** 0..1 hidden difficulty relief after the player lost previous rounds (slower reactions, mistimed rolls/jumps). */
  assist?: number;
  /** Explicit role override for multi-AI matches. */
  isSeekerOverride?: boolean;
  /** True when player has active invisibility powerup. */
  playerInvisible?: boolean;
  /** True when AI Seeker has active radar powerup revealing player location. */
  radarRevealPlayer?: boolean;
  /** Zero-based index of this AI within its squad. */
  aiIndex?: number;
  /** Total active AIs in the squad. */
  aiTotal?: number;
  /** Positions of allied AIs for soft lateral separation. */
  alliedAiPositions?: THREE.Vector3[];
  /** Nearby active powerup pickups for opportunistic collection. */
  nearbyPowerups?: Array<{ x: number; y: number; z: number; type: string }>;
}

export interface AIFrameDecision {
  aiInput: AIInput;
  aiCanMove: boolean;
  isAISeeker: boolean;
  aiHasVisualContact: boolean;
  aiHasHeardNoise: boolean;
}

/**
 * During Hide & Seek countdown (PREP), the Seeker must neither see nor hear the Hider.
 */
export function isOpponentPerceptibleToPlayer(status: GameStatus, mode: GameMode): boolean {
  return !(status === GameStatus.PREP && mode === GameMode.HIDE_AND_SEEK);
}

/**
 * Resets all AI navigation, stuck, and perception state for round start or respawn.
 */
export function resetAIStateForRound(
  ai: AIContext,
  aiSpawn: THREE.Vector3,
  navGraph: NavigationGraph | null,
): void {
  ai.pos.current.copy(aiSpawn);
  ai.prevPos.current.copy(aiSpawn);
  ai.vel.current.set(0, 0, 0);
  ai.isGrounded.current = true;
  ai.isCharging.current = false;
  ai.isRolling.current = false;
  ai.airTimeHighPoint.current = aiSpawn.y;
  ai.stamina.current = 100;
  ai.isExhausted.current = false;
  ai.stunTimer.current = 0;
  ai.stuckTimer.current = 0;
  ai.waypointTimer.current = 0;
  ai.jumpDelayTimer.current = 0;
  ai.jumpPressedPrev.current = false;
  ai.rollTimer.current = 0;
  ai.jumpBufferTimer.current = 0;
  ai.stumbleTimer.current = 0;
  ai.stumbleVelocity.current.set(0, 0, 0);
  ai.landingAnimTimer.current = 0;
  ai.lastFallDist.current = 0;
  ai.smoothedMoveSpeed.current = 0;
  ai.heardEmojiTimer.current = 0;
  ai.noiseLevelRef.current = 0;

  ai.ladderState.current.isClimbing = false;
  ai.ladderState.current.isLadderSliding = false;
  ai.ladderState.current.isLadderHanging = false;
  ai.ladderState.current.isLadderMounting = false;
  ai.ladderState.current.ladderMountTimer = 0;
  ai.ladderState.current.isWallClimbing = false;
  ai.ladderState.current.wallClimbProgress = 0;
  ai.ladderState.current.wallClimbDir.set(0, 0);

  ai.whiskerCenterHit.current = null;
  ai.whiskerLeftHit.current = null;
  ai.whiskerRightHit.current = null;
  ai.lookAtTarget.current = null;

  ai.lastProgressPos.current.copy(aiSpawn);
  ai.lastRouteSig.current = '';
  ai.routeRepeatCount.current = 0;
  ai.avoidNodeIds.current.clear();
  ai.searchLookTimer.current = 0;
  ai.lateralDetourDir.current.set(0, 0, 0);
  ai.lateralDetourTimer.current = 0;
  ai.longStuckTimer.current = 0;
  ai.longStuckPos.current.copy(aiSpawn);
  ai.ladderStuckTimer.current = 0;
  ai.prevLadderY.current = aiSpawn.y;

  ai.path.current = [];
  ai.pathIndex.current = 0;
  ai.pathRecalcTimer.current = 0;
  ai.lastPathTarget.current.set(Infinity, Infinity, Infinity);

  ai.hasLastKnownPlayerPos.current = false;
  ai.lastKnownPlayerDir.current.set(0, 0, 0);
  ai.wanderTarget.current.set(0, 0, 0);
  ai.wanderTargetTimer.current = 0;
  ai.visitedQuadrants.current.clear();
  ai.searchTimer.current = 0;
  ai.localSearchCount.current = 0;
  ai.searchedSpotIds.current.clear();
  activeSearchSpots.delete(ai);
  discoveredFlagIdsByAi.delete(ai);
  humanStates.delete(ai);
  ai.wasPursuingPlayer.current = false;
  ai.fleeTimer.current = 0;
  ai.stillTimer.current = 0;
  ai.isCustomDestination.current = false;

  if (navGraph) {
    const aiTargetSpot = getRandomWaypoint(aiSpawn, navGraph, 10.0);
    ai.hidingSpot.current.copy(aiTargetSpot);
    ai.targetPosRef.current.copy(aiTargetSpot);
  }
}

/**
 * Main per-frame AI brain: perception, tactical target selection, A* pathing,
 * whisker obstacle avoidance, and parkour execution.
 */
export function updateAIDecisionAndInput(ai: AIContext, params: AIUpdateParams): AIFrameDecision {
  const {
    dt,
    status,
    mode,
    currentRound,
    worldSize,
    addDestinationMode,
    playerPos,
    playerVel,
    playerNoiseLevel,
    collisionGrid,
    bGrid,
    wGrid,
    ladderZones,
    navGraph,
    activeFlags,
    playerHiddenInWheat = false,
    playerHidePropVisibility = 'none',
    wheatCells,
    playerSpeed,
    playerIsRunning,
    playerIsRolling = false,
    assist = 0,
    isSeekerOverride,
    playerInvisible = false,
    radarRevealPlayer = false,
    aiIndex = 0,
    aiTotal = 1,
    alliedAiPositions,
    nearbyPowerups,
  } = params;

  const isAISeeker = isSeekerOverride ?? (mode === GameMode.HIDE_AND_SEEK && currentRound % 2 !== 0);
  const aiIsFrozen = status === GameStatus.PREP && isAISeeker;
  const aiCanMove = (status === GameStatus.PLAYING || status === GameStatus.PREP) && !aiIsFrozen;

  const human = getHumanState(ai);
  const aiInput = human.aiInput;
  aiInput.moveDir.set(0, 0, 0);
  aiInput.jump = false;
  aiInput.run = false;
  aiInput.ladderUp = false;
  aiInput.ladderDown = false;
  aiInput.grabLadder = false;
  aiInput.charge = false;
  aiInput.climb = false;
  aiInput.attemptRoll = false;
  const targetPos = scratchTargetPos.copy(
    ai.hidingSpot.current.lengthSq() > 0.1 ? ai.hidingSpot.current : ai.pos.current,
  );

  const isAIMovementActive =
    mode === GameMode.HIDE_AND_SEEK || ai.isCustomDestination.current || addDestinationMode;

  let aiHasVisualContact = false;
  let hiderRawVisualLOS = false;
  let aiHasHeardNoise = false;

  if (human.retreatAvoidTimer > 0) {
    human.retreatAvoidTimer -= dt;
    if (human.retreatAvoidTimer <= 0) {
      for (let i = 0; i < human.retreatAvoidIds.length; i++) {
        ai.avoidNodeIds.current.delete(human.retreatAvoidIds[i]);
      }
      human.retreatAvoidIds.length = 0;
    } else {
      for (let i = 0; i < human.retreatAvoidIds.length; i++) {
        ai.avoidNodeIds.current.add(human.retreatAvoidIds[i]);
      }
    }
  }
  if (ai.heardEmojiTimer.current > 0) {
    ai.heardEmojiTimer.current = Math.max(0, ai.heardEmojiTimer.current - dt);
  }
  if (ai.lateralDetourTimer.current > 0) {
    ai.lateralDetourTimer.current = Math.max(0, ai.lateralDetourTimer.current - dt);
  }

  const clampedAssist = Math.max(0, Math.min(1, assist));
  if (human.landingJogTimer > 0) {
    human.landingJogTimer = Math.max(0, human.landingJogTimer - dt);
  }
  if (human.sprintLapseTimer > 0) {
    human.sprintLapseTimer = Math.max(0, human.sprintLapseTimer - dt);
  }
  const effectiveVisionDist = clampedAssist > 0 ? 40.0 - clampedAssist * 14.0 : 40.0;
  const effectiveNoiseLevel =
    clampedAssist > 0 ? playerNoiseLevel * (1 - clampedAssist * 0.35) : playerNoiseLevel;

  let isWaitingForStamina = false;
  let isScanningLookAround = false;
  let playerMovingTowardsAi = false;
  let isHiderHoldingWheatBeat = false;
  let isHiderInWheatNow = false;

  const triggerLookAroundScan = (duration: number) => {
    if (ai.smoothedMoveSpeed.current > 0.35 && ai.searchLookTimer.current <= 0) {
      human.scanBaseAngle = Math.atan2(ai.lastDir.current.x, ai.lastDir.current.y);
      human.scanElapsed = 0;
      human.scanDuration = duration;
      ai.searchLookTimer.current = duration;
    }
  };

  if (status === GameStatus.PREP && mode === GameMode.HIDE_AND_SEEK && isAISeeker) {
    human.sightTimer = 0;
    human.noiseTimer = 0;
    ai.heardEmojiTimer.current = 0;
    ai.hasLastKnownPlayerPos.current = false;
  }

  if (isAIMovementActive && aiCanMove && navGraph) {
    const distToPlayer = ai.pos.current.distanceTo(playerPos);

    // 1. TARGET ACQUISITION & PERCEPTION
    if (mode === GameMode.HIDE_AND_SEEK && isAISeeker) {
      scratchEyeA.set(ai.pos.current.x, ai.pos.current.y + 1.4, ai.pos.current.z);
      scratchHead.set(playerPos.x, playerPos.y + 1.4, playerPos.z);
      scratchTorso.set(playerPos.x, playerPos.y + 0.7, playerPos.z);

      const rawWheatRevealDist = getWheatRevealDistance(
        ai.smoothedMoveSpeed.current,
        Boolean(ai.visualStateRef.current.isRunning),
        ai.isRolling.current,
      );
      const aiWheatRevealDist =
        clampedAssist > 0 ? rawWheatRevealDist * (1 - clampedAssist * 0.25) : rawWheatRevealDist;
      if (playerHidePropVisibility === 'concealed') {
        aiHasVisualContact = false;
      } else if (playerHidePropVisibility === 'spotted') {
        aiHasVisualContact = !playerInvisible || distToPlayer <= 3.2;
      } else if (playerInvisible && distToPlayer > 3.2) {
        aiHasVisualContact = false;
      } else {
        aiHasVisualContact =
          distToPlayer < effectiveVisionDist &&
          !(playerHiddenInWheat && distToPlayer > aiWheatRevealDist) &&
          (checkLineOfSight(scratchEyeA, scratchHead, collisionGrid) ||
            checkLineOfSight(scratchEyeA, scratchTorso, collisionGrid));
      }

      aiHasVisualContact = applyReactionDelay(human, aiHasVisualContact, dt, clampedAssist);
      const rawSeekerHeard = effectiveNoiseLevel > 0 && distToPlayer <= effectiveNoiseLevel;
      aiHasHeardNoise = applyNoiseReactionDelay(human, rawSeekerHeard, dt, clampedAssist);
      if (aiHasHeardNoise) {
        ai.heardEmojiTimer.current = 1.8;
      }
      if (radarRevealPlayer && status === GameStatus.PLAYING && !aiHasVisualContact) {
        human.radarRefreshTimer -= dt;
        if (human.radarRefreshTimer <= 0 || !ai.hasLastKnownPlayerPos.current) {
          human.radarRefreshTimer = 0.5;
          ai.hasLastKnownPlayerPos.current = true;
          ai.lastKnownPlayerPos.current.copy(playerPos);
          ai.playerLastVel.current.copy(playerVel);
          ai.searchTimer.current = 0;
          ai.localSearchCount.current = 0;
          ai.searchedSpotIds.current.clear();
          activeSearchSpots.delete(ai);
          ai.pathRecalcTimer.current = 999;
        }
      }

      if (aiHasVisualContact) {
        ai.searchLookTimer.current = 0;
        // Record movement direction before overwriting lastKnownPlayerPos
        if (playerVel.x * playerVel.x + playerVel.z * playerVel.z > 0.2) {
          ai.lastKnownPlayerDir.current.set(playerVel.x, 0, playerVel.z).normalize();
        } else if (ai.hasLastKnownPlayerPos.current) {
          const dxp = playerPos.x - ai.lastKnownPlayerPos.current.x;
          const dzp = playerPos.z - ai.lastKnownPlayerPos.current.z;
          if (dxp * dxp + dzp * dzp > 0.04) {
            ai.lastKnownPlayerDir.current.set(dxp, 0, dzp).normalize();
          }
        }

        ai.hasLastKnownPlayerPos.current = true;
        ai.lastKnownPlayerPos.current.copy(playerPos);
        ai.playerLastVel.current.copy(playerVel);
        ai.searchTimer.current = 0;
        ai.localSearchCount.current = 0;
        ai.searchedSpotIds.current.clear();
        activeSearchSpots.delete(ai);
        ai.avoidNodeIds.current.clear();
        ai.routeRepeatCount.current = 0;

        // Predictive interception in open ground when player is moving fast (reduced/disabled under assist)
        targetPos.copy(playerPos);
        const speedSq = playerVel.x * playerVel.x + playerVel.z * playerVel.z;
        if (distToPlayer > 3.5 && distToPlayer < 26.0 && speedSq > 4.0) {
          const leadTime =
            Math.min(0.45, distToPlayer / 30.0) * Math.max(0, 1 - clampedAssist * 1.35);
          if (leadTime > 0.02) {
            scratchProjected.set(
              playerPos.x + playerVel.x * leadTime,
              playerPos.y,
              playerPos.z + playerVel.z * leadTime,
            );
            if (
              navGraph.isDirectWalkable(playerPos, scratchProjected, collisionGrid) &&
              navGraph.isDirectWalkable(ai.pos.current, scratchProjected, collisionGrid)
            ) {
              targetPos.copy(scratchProjected);
            }
          }
        }

        const isDirectReachable =
          Math.abs(ai.pos.current.y - targetPos.y) <= 0.8 &&
          navGraph.isDirectWalkable(ai.pos.current, targetPos, collisionGrid);

        if (isDirectReachable) {
          if (ai.path.current.length === 1 && ai.path.current[0].id === 'direct_catch') {
            ai.path.current[0].x = targetPos.x;
            ai.path.current[0].y = targetPos.y;
            ai.path.current[0].z = targetPos.z;
          } else {
            ai.path.current = [
              {
                id: 'direct_catch',
                x: targetPos.x,
                y: targetPos.y,
                z: targetPos.z,
                edgeType: 'walk',
              },
            ];
          }
          ai.pathIndex.current = 0;
          ai.lastPathTarget.current.copy(targetPos);
          ai.pathRecalcTimer.current = 0;
        } else {
          const isMidAction =
            !ai.isGrounded.current ||
            ai.ladderState.current.isClimbing ||
            ai.ladderState.current.isLadderMounting ||
            ai.ladderState.current.isLadderHanging;

          if (
            !isMidAction &&
            (!ai.wasPursuingPlayer.current || ai.lastPathTarget.current.distanceTo(targetPos) > 2.8)
          ) {
            ai.pathRecalcTimer.current = 999;
          }
        }
        ai.wasPursuingPlayer.current = true;
      } else if (aiHasHeardNoise) {
        ai.searchLookTimer.current = 0;
        if (playerVel.x * playerVel.x + playerVel.z * playerVel.z > 0.2) {
          ai.lastKnownPlayerDir.current.set(playerVel.x, 0, playerVel.z).normalize();
        }
        ai.hasLastKnownPlayerPos.current = true;
        ai.lastKnownPlayerPos.current.copy(playerPos);
        ai.playerLastVel.current.copy(playerVel);
        ai.searchTimer.current = 0;
        ai.localSearchCount.current = 0;
        ai.searchedSpotIds.current.clear();
        activeSearchSpots.delete(ai);

        targetPos.copy(playerPos);

        const isMidAction =
          !ai.isGrounded.current ||
          ai.ladderState.current.isClimbing ||
          ai.ladderState.current.isLadderMounting ||
          ai.ladderState.current.isLadderHanging;

        if (
          !isMidAction &&
          (!ai.wasPursuingPlayer.current || ai.lastPathTarget.current.distanceTo(targetPos) > 2.5)
        ) {
          ai.path.current = [];
          ai.pathIndex.current = 0;
          ai.pathRecalcTimer.current = 999;
        }
        ai.wasPursuingPlayer.current = true;
      } else {
        ai.wasPursuingPlayer.current = false;

        if (ai.hasLastKnownPlayerPos.current) {
          ai.searchTimer.current += dt;
          const distToLast = ai.pos.current.distanceTo(ai.lastKnownPlayerPos.current);
          let activeSpot = activeSearchSpots.get(ai) ?? null;

          const maxSearchTime = 12.0 - clampedAssist * 5.5;
          if (ai.searchTimer.current > maxSearchTime) {
            ai.hasLastKnownPlayerPos.current = false;
            ai.searchTimer.current = 0;
            ai.localSearchCount.current = 0;
            ai.searchedSpotIds.current.clear();
            activeSearchSpots.delete(ai);
          } else if (activeSpot || distToLast < 2.5) {
            if (activeSpot) {
              const distXZSpot = Math.hypot(
                ai.pos.current.x - activeSpot.x,
                ai.pos.current.z - activeSpot.z,
              );
              const distYSpot = Math.abs(ai.pos.current.y - activeSpot.y);
              if (distXZSpot < 1.8 && distYSpot < 1.5) {
                ai.searchedSpotIds.current.add(activeSpot.id);
                ai.localSearchCount.current++;
                activeSpot = null;
                activeSearchSpots.delete(ai);
                triggerLookAroundScan(0.55 + clampedAssist * 0.45 + Math.random() * 0.25);
              }
            }

            if (!activeSpot) {
              const maxLocalChecks = clampedAssist >= 0.85 ? 1 : clampedAssist >= 0.5 ? 2 : 3;
              if (ai.localSearchCount.current < maxLocalChecks) {
                const searchSpots = navGraph.findNearbySearchSpots(
                  ai.lastKnownPlayerPos.current,
                  3.0,
                  16.0,
                  ai.searchedSpotIds.current,
                  ai.lastKnownPlayerDir.current,
                  wheatCells,
                );
                if (searchSpots && searchSpots.length > 0) {
                  const spot = searchSpots[0];
                  activeSpot = { id: spot.id, x: spot.x, y: spot.y, z: spot.z };
                  activeSearchSpots.set(ai, activeSpot);
                  ai.pathRecalcTimer.current = 999;
                } else {
                  ai.hasLastKnownPlayerPos.current = false;
                  ai.searchTimer.current = 0;
                  ai.localSearchCount.current = 0;
                  ai.searchedSpotIds.current.clear();
                  activeSearchSpots.delete(ai);
                }
              } else {
                ai.hasLastKnownPlayerPos.current = false;
                ai.searchTimer.current = 0;
                ai.localSearchCount.current = 0;
                ai.searchedSpotIds.current.clear();
                activeSearchSpots.delete(ai);
              }
            }

            if (activeSpot) {
              targetPos.set(activeSpot.x, activeSpot.y, activeSpot.z);
            } else {
              const fallbackQuad = ((getQuadrant(ai.pos.current.x, ai.pos.current.z) - 1 + aiIndex) % 4) + 1;
              if (aiTotal > 1) {
                for (let qi = 1; qi <= 4; qi++) {
                  if (qi !== fallbackQuad) ai.visitedQuadrants.current.add(qi);
                }
              }
              const patrolNow = navGraph.findStrategicVantageTarget(
                ai.pos.current,
                null,
                ai.visitedQuadrants.current,
                collisionGrid,
              );
              if (patrolNow) {
                ai.wanderTarget.current.set(patrolNow.x, patrolNow.y, patrolNow.z);
                targetPos.copy(ai.wanderTarget.current);
              } else {
                const rndNow = getExplorationWaypoint(
                  ai.pos.current,
                  playerPos,
                  ai.visitedQuadrants.current,
                  navGraph,
                  10.0,
                );
                if (rndNow.lengthSq() > 0.1) {
                  ai.wanderTarget.current.copy(rndNow);
                  targetPos.copy(rndNow);
                }
              }
              ai.pathRecalcTimer.current = 999;
            }
          } else {
            targetPos.copy(ai.lastKnownPlayerPos.current);
          }
        } else {
          // Quadrant patrol via vantage points & street corners
          ai.wanderTargetTimer.current += dt;
          const currentQuad = getQuadrant(ai.pos.current.x, ai.pos.current.z);
          ai.visitedQuadrants.current.add(currentQuad);
          if (ai.visitedQuadrants.current.size >= 4) {
            ai.visitedQuadrants.current.clear();
            ai.visitedQuadrants.current.add(currentQuad);
          }

          const distToPatrol = ai.pos.current.distanceTo(ai.wanderTarget.current);
          const makingPatrolProgress =
            ai.path.current.length > 0 &&
            ai.pathIndex.current < ai.path.current.length &&
            ai.stuckTimer.current < 0.8;
          const patrolTimeout = makingPatrolProgress ? 22.0 : 14.0;
          const arrivedAtPatrol = ai.wanderTarget.current.lengthSq() >= 0.1 && distToPatrol < 2.0;
          const needsNewPatrolTarget =
            ai.wanderTarget.current.lengthSq() < 0.1 ||
            arrivedAtPatrol ||
            ai.wanderTargetTimer.current > patrolTimeout;

          if (needsNewPatrolTarget) {
            if (arrivedAtPatrol) {
              triggerLookAroundScan(0.6 + clampedAssist * 0.45 + Math.random() * 0.3);
            }
            ai.wanderTargetTimer.current = 0;
            // Bias multi-AI Seekers toward distinct preferred quadrants before falling back
            const patrolVisited =
              aiTotal > 1 && ai.wanderTarget.current.lengthSq() < 0.1
                ? new Set<number>(
                    [1, 2, 3, 4].filter((q) => q !== ((currentQuad - 1 + aiIndex) % 4) + 1),
                  )
                : ai.visitedQuadrants.current;
            const patrol = navGraph.findReachablePatrolTarget(
              ai.pos.current,
              patrolVisited,
              collisionGrid,
            );

            if (patrol) {
              ai.wanderTarget.current.set(patrol.target.x, patrol.target.y, patrol.target.z);
              if (patrol.path && patrol.path.length > 0) {
                ai.path.current = buildWaypointsFromNavPath(patrol.path, navGraph);
                ai.pathIndex.current = 0;
                ai.lastPathTarget.current.copy(ai.wanderTarget.current);
                ai.pathRecalcTimer.current = 0;
              }
            } else {
              const vantage = navGraph.findStrategicVantageTarget(
                ai.pos.current,
                null,
                patrolVisited,
                collisionGrid,
              );
              if (vantage) {
                ai.wanderTarget.current.set(vantage.x, vantage.y, vantage.z);
                ai.pathRecalcTimer.current = 999;
              } else {
                const rnd = getRandomWaypoint(ai.pos.current, navGraph, 12.0);
                if (rnd.lengthSq() > 0.1) {
                  ai.wanderTarget.current.copy(rnd);
                  ai.pathRecalcTimer.current = 999;
                }
              }
            }
          }

          targetPos.copy(
            ai.wanderTarget.current.lengthSq() > 0.1 ? ai.wanderTarget.current : ai.pos.current,
          );
        }
      }
    } else {
      // Hider or Free mode
      ai.fleeTimer.current += dt;
      const closeToHidingSpot = ai.pos.current.distanceTo(ai.hidingSpot.current) < 1.5;

      if (mode === GameMode.HIDE_AND_SEEK) {
        const noHidingSpotSet = ai.hidingSpot.current.lengthSq() < 0.1;
        const hiderQuad = getQuadrant(ai.pos.current.x, ai.pos.current.z);
        ai.visitedQuadrants.current.add(hiderQuad);
        if (ai.visitedQuadrants.current.size >= 4) {
          ai.visitedQuadrants.current.clear();
          ai.visitedQuadrants.current.add(hiderQuad);
        }

        const aiInWheatNow =
          ai.pos.current.y < 0.6 &&
          Boolean(
            wheatCells &&
            navGraph &&
            wheatCells.has(
              worldToIndex(
                ai.pos.current.x,
                Math.floor(navGraph.worldSize / 2),
                navGraph.worldSize,
              ) *
                navGraph.worldSize +
                worldToIndex(
                  ai.pos.current.z,
                  Math.floor(navGraph.worldSize / 2),
                  navGraph.worldSize,
                ),
            ),
          );
        isHiderInWheatNow = aiInWheatNow;
        const aiHiddenInWheatNow =
          status === GameStatus.PLAYING && aiInWheatNow && ai.stillTimer.current >= 2.0;

        const effectivePlayerSpeed = playerSpeed ?? Math.hypot(playerVel.x, playerVel.z);
        const effectivePlayerIsRunning =
          playerIsRunning ?? effectivePlayerSpeed >= WHEAT_FAST_SPEED_THRESHOLD;
        const seekerWheatRevealDist = getWheatRevealDistance(
          effectivePlayerSpeed,
          effectivePlayerIsRunning,
          playerIsRolling,
        );

        let rawVisualLOS = false;
        if (playerHidePropVisibility === 'concealed') {
          rawVisualLOS = false;
        } else if (playerHidePropVisibility === 'spotted') {
          rawVisualLOS = !playerInvisible || distToPlayer <= 3.2;
        } else if (playerInvisible && distToPlayer > 3.2) {
          rawVisualLOS = false;
        } else if (distToPlayer < effectiveVisionDist) {
          scratchEyeA.set(playerPos.x, playerPos.y + 1.4, playerPos.z);
          scratchEyeB.set(ai.pos.current.x, ai.pos.current.y + 1.4, ai.pos.current.z);
          // Eye-to-eye LOS is symmetric — test it once instead of twice
          if (checkLineOfSight(scratchEyeA, scratchEyeB, collisionGrid)) {
            rawVisualLOS = true;
          } else {
            scratchTorso.set(ai.pos.current.x, ai.pos.current.y + 0.7, ai.pos.current.z);
            if (checkLineOfSight(scratchEyeA, scratchTorso, collisionGrid)) {
              rawVisualLOS = true;
            } else {
              scratchTorso.set(playerPos.x, playerPos.y + 0.7, playerPos.z);
              rawVisualLOS = checkLineOfSight(scratchEyeB, scratchTorso, collisionGrid);
            }
          }
        }
        hiderRawVisualLOS = rawVisualLOS;

        // If crouched inside wheat and Seeker hasn't come within slow-search reveal range, stay hidden & calm
        let holdingWheatSpotReaction = false;
        if (aiHiddenInWheatNow) {
          const spottedInWheat = rawVisualLOS && distToPlayer <= seekerWheatRevealDist;
          if (spottedInWheat) {
            aiHasVisualContact = true;
            human.wheatSpotReactionTimer += dt;
            if (human.wheatSpotReactionTimer < 0.35 + clampedAssist * 0.55 && distToPlayer > 3.2) {
              holdingWheatSpotReaction = true;
              isHiderHoldingWheatBeat = true;
            }
          } else {
            aiHasVisualContact = false;
            human.wheatSpotReactionTimer = 0;
          }
        } else {
          aiHasVisualContact = rawVisualLOS;
          human.wheatSpotReactionTimer = 0;
        }

        aiHasVisualContact = applyReactionDelay(human, aiHasVisualContact, dt, clampedAssist);
        const rawHiderHeard = effectiveNoiseLevel > 0 && distToPlayer <= effectiveNoiseLevel;
        aiHasHeardNoise = applyNoiseReactionDelay(human, rawHiderHeard, dt, clampedAssist);
        if (aiHasHeardNoise) {
          ai.heardEmojiTimer.current = 1.8;
        }

        scratchProjected.copy(playerPos).addScaledVector(playerVel, 1.5);
        const projectedDistToAi = ai.pos.current.distanceTo(scratchProjected);
        const proximitySenseDist = Math.max(4.5, 9.0 - clampedAssist * 4.5);
        playerMovingTowardsAi =
          (!aiHiddenInWheatNow || aiHasVisualContact || distToPlayer < 3.4) &&
          (aiHasHeardNoise ||
            (status === GameStatus.PLAYING && distToPlayer < proximitySenseDist)) &&
          (distToPlayer < 4.0 ||
            (playerVel.length() > 0.4 && projectedDistToAi < distToPlayer - 0.35));

        const isHiderMidClimb =
          !ai.isGrounded.current ||
          ai.ladderState.current.isClimbing ||
          ai.ladderState.current.isLadderMounting ||
          ai.ladderState.current.isLadderHanging ||
          ai.ladderState.current.isLadderSliding ||
          ai.ladderState.current.isWallClimbing ||
          human.ladderRetreatZoneIndex >= 0;

        const tooCloseDuringPrep = status === GameStatus.PREP && distToPlayer < 10.0;
        const inActiveThreat =
          !holdingWheatSpotReaction &&
          (aiHasVisualContact || playerMovingTowardsAi || tooCloseDuringPrep);

        // Detect immediately if current route is ending under chase OR heading straight into the Seeker
        const hasActiveRoute =
          ai.path.current.length > 0 && ai.pathIndex.current < ai.path.current.length;
        const distAiToCurrentSpot = noHidingSpotSet
          ? 0
          : Math.hypot(
              ai.hidingSpot.current.x - ai.pos.current.x,
              ai.hidingSpot.current.z - ai.pos.current.z,
            );
        const distSeekerToCurrentSpot = noHidingSpotSet
          ? 0
          : Math.hypot(
              ai.hidingSpot.current.x - playerPos.x,
              ai.hidingSpot.current.z - playerPos.z,
            );
        const aiHalfMap = Math.floor(worldSize / 2);
        const aiCornerFactor = getMapCornerFactor(ai.pos.current.x, ai.pos.current.z, aiHalfMap);
        const aiPinnedInCorner = isSeekerPinningCorner(
          ai.pos.current.x,
          ai.pos.current.z,
          playerPos.x,
          playerPos.z,
          aiHalfMap,
        );
        const targetInMapCorner =
          !noHidingSpotSet &&
          isPointInMapCorner(ai.hidingSpot.current.x, ai.hidingSpot.current.z, aiHalfMap);

        let currentRouteTowardSeeker = false;
        if (hasActiveRoute && distToPlayer < 18.0) {
          const nextWp = ai.path.current[ai.pathIndex.current];
          const toWpX = nextWp.x - ai.pos.current.x;
          const toWpZ = nextWp.z - ai.pos.current.z;
          const toWpLen = Math.hypot(toWpX, toWpZ);
          const toSeekerX = playerPos.x - ai.pos.current.x;
          const toSeekerZ = playerPos.z - ai.pos.current.z;
          const toSeekerLen = Math.hypot(toSeekerX, toSeekerZ);
          if (toWpLen > 0.1 && toSeekerLen > 0.1) {
            const dotWpSeeker =
              (toWpX / toWpLen) * (toSeekerX / toSeekerLen) +
              (toWpZ / toWpLen) * (toSeekerZ / toSeekerLen);
            if (dotWpSeeker > 0.35) {
              const safeCornerBreakoutStep =
                aiPinnedInCorner &&
                getMapCornerFactor(nextWp.x, nextWp.z, aiHalfMap) < aiCornerFactor &&
                dotWpSeeker < 0.78 &&
                getSegmentClearanceFromPoint(
                  ai.pos.current.x,
                  ai.pos.current.z,
                  nextWp.x,
                  nextWp.z,
                  playerPos.x,
                  playerPos.z,
                ) >= Math.min(distToPlayer * 0.52, 4.5);
              if (!safeCornerBreakoutStep) {
                currentRouteTowardSeeker = true;
              }
            }
          }
        }
        const routeEndingUnderThreat =
          inActiveThreat && (!hasActiveRoute || distAiToCurrentSpot < 3.0);
        const immediateThreatReplan =
          inActiveThreat &&
          (currentRouteTowardSeeker ||
            routeEndingUnderThreat ||
            targetInMapCorner ||
            distSeekerToCurrentSpot < distToPlayer + 2.0);
        const fleeCooldown = immediateThreatReplan
          ? 0.15 + clampedAssist * 0.45
          : aiHasVisualContact && distToPlayer < 12.0
            ? 0.75 + clampedAssist * 0.7
            : 1.8 + clampedAssist * 0.6;
        const shouldFleeFromPlayer =
          !isHiderMidClimb && inActiveThreat && ai.fleeTimer.current >= fleeCooldown;

        const findSafeWheatSpot = (): { x: number; y: number; z: number } | null => {
          if (!wheatCells || wheatCells.size === 0 || !navGraph) return null;
          const ws = navGraph.worldSize;
          const hs = Math.floor(ws / 2);
          let best: { x: number; y: number; z: number } | null = null;
          let bestScore = -Infinity;
          const nodes = navGraph.nodesArray;
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            if (n.y >= 0.6 || n.isWater) continue;
            const gx = worldToIndex(n.x, hs, ws);
            const gz = worldToIndex(n.z, hs, ws);
            if (!wheatCells.has(gx * ws + gz)) continue;
            const dSeeker = Math.hypot(n.x - playerPos.x, n.z - playerPos.z);
            if (dSeeker < 12.0) continue;
            const dAi = Math.hypot(n.x - ai.pos.current.x, n.z - ai.pos.current.z);
            if (dAi > 26.0 || dAi < 2.5) continue;
            const cf = getMapCornerFactor(n.x, n.z, hs);
            const score = dSeeker * 0.9 - dAi * 0.65 - cf * 70.0 + Math.random() * 2.5;
            if (score > bestScore) {
              bestScore = score;
              best = n;
            }
          }
          return best;
        };

        // Discover flags whenever they enter the AI's 3D line of sight (even while fleeing)
        let discoveredFlags = discoveredFlagIdsByAi.get(ai);
        if (!ai.isCustomDestination.current && activeFlags && activeFlags.length > 0) {
          if (!discoveredFlags) {
            discoveredFlags = new Set<string>();
            discoveredFlagIdsByAi.set(ai, discoveredFlags);
          }
          scratchEyeA.set(ai.pos.current.x, ai.pos.current.y + 1.4, ai.pos.current.z);
          for (let i = 0; i < activeFlags.length; i++) {
            const f = activeFlags[i];
            if (f.collected || discoveredFlags.has(f.id)) continue;
            const dxF = f.x - scratchEyeA.x;
            const dyF = f.y + 1.2 - scratchEyeA.y;
            const dzF = f.z - scratchEyeA.z;
            const maxFlagDist = 40.0 - clampedAssist * 18.0;
            if (dxF * dxF + dyF * dyF + dzF * dzF > maxFlagDist * maxFlagDist) continue;
            if (
              collisionGrid.hasLineOfSight3D(
                scratchEyeA.x,
                scratchEyeA.y,
                scratchEyeA.z,
                f.x,
                f.y + 1.2,
                f.z,
              )
            ) {
              discoveredFlags.add(f.id);
            }
          }
        }

        if (!ai.isCustomDestination.current && shouldFleeFromPlayer) {
          ai.isCustomDestination.current = false;
          ai.searchLookTimer.current = 0;
          human.coverHoldTimer = 0;
          human.coverHoldDuration = 0;

          // Escape-route commitment: avoid zig-zag thrashing ONLY when actively running safely away from Seeker
          const keepCurrentEscapeRoute =
            !tooCloseDuringPrep &&
            !noHidingSpotSet &&
            hasActiveRoute &&
            distAiToCurrentSpot > 3.5 &&
            distSeekerToCurrentSpot > distToPlayer + 3.5 &&
            distSeekerToCurrentSpot > 12.0 &&
            !currentRouteTowardSeeker &&
            !targetInMapCorner;

          ai.fleeTimer.current = 0;
          if (!keepCurrentEscapeRoute) {
            // Do not dive into open wheat while actively watched at close range; break LOS behind cover first
            const canUseWheatEscape =
              (!aiHasVisualContact || distToPlayer >= 16.0) && Math.random() < 0.35;
            const wheatSpot = canUseWheatEscape ? findSafeWheatSpot() : null;
            const bestSpot =
              wheatSpot ??
              navGraph.evaluateHidingSpots(
                playerPos,
                ai.pos.current,
                collisionGrid,
                playerVel,
                ai.stamina.current,
              );
            if (bestSpot) {
              ai.hidingSpot.current.set(bestSpot.x, bestSpot.y, bestSpot.z);
              ai.path.current = [];
              ai.pathIndex.current = 0;
              ai.pathRecalcTimer.current = 999;
              human.committedFlagId = null;
            } else {
              const newRandomTarget = getExplorationWaypoint(
                ai.pos.current,
                playerPos,
                ai.visitedQuadrants.current,
                navGraph,
                12.0,
              );
              if (newRandomTarget.lengthSq() > 0.1) {
                ai.hidingSpot.current.copy(newRandomTarget);
                ai.path.current = [];
                ai.pathIndex.current = 0;
                ai.pathRecalcTimer.current = 999;
                human.committedFlagId = null;
              }
            }
          }
        } else if (!ai.isCustomDestination.current) {
          // Check whether there is a safe discovered flag to pursue (never run straight into a nearby Seeker for a flag)
          let bestFlag: FlagObjective | null = null;
          let bestFlagScore = -Infinity;
          if (
            activeFlags &&
            activeFlags.length > 0 &&
            discoveredFlags &&
            discoveredFlags.size > 0
          ) {
            const toSeekerX = playerPos.x - ai.pos.current.x;
            const toSeekerZ = playerPos.z - ai.pos.current.z;
            const toSeekerLen = Math.hypot(toSeekerX, toSeekerZ);
            for (let i = 0; i < activeFlags.length; i++) {
              const f = activeFlags[i];
              if (f.collected || !discoveredFlags.has(f.id)) continue;
              const dxF = f.x - ai.pos.current.x;
              const dzF = f.z - ai.pos.current.z;
              const distAi = Math.hypot(dxF, dzF);
              const distSeeker = Math.hypot(f.x - playerPos.x, f.z - playerPos.z);
              if (distToPlayer < 16.0 + clampedAssist * 8.0 && distAi > 4.5 && toSeekerLen > 0.1) {
                const dotToSeeker =
                  (dxF / distAi) * (toSeekerX / toSeekerLen) +
                  (dzF / distAi) * (toSeekerZ / toSeekerLen);
                if (dotToSeeker > 0.35 && distSeeker < distAi + 4.0) continue;
              }
              // Give current committed flag a +5.0 hysteresis bonus so Hider doesn't jitter between two flags
              const commitBonus = human.committedFlagId === f.id ? 5.0 : 0;
              const score = distSeeker * 0.9 - distAi * 1.1 + commitBonus;
              if (score > bestFlagScore) {
                bestFlagScore = score;
                bestFlag = f;
              }
            }
          }

          const hasSafeDiscoveredFlag =
            bestFlag !== null &&
            (Math.hypot(bestFlag.x - playerPos.x, bestFlag.z - playerPos.z) > 10.0 ||
              Math.hypot(bestFlag.x - ai.pos.current.x, bestFlag.z - ai.pos.current.z) < 7.0);

          // Natural cover pause when arrived at a safe hiding spot or wheat patch during PLAYING
          let holdingCover = false;
          if (
            status === GameStatus.PLAYING &&
            closeToHidingSpot &&
            !aiHasVisualContact &&
            !playerMovingTowardsAi &&
            (aiInWheatNow || ai.heardEmojiTimer.current <= 0) &&
            distToPlayer > 5.5 &&
            (!hasSafeDiscoveredFlag || distToPlayer < 14.0)
          ) {
            if (human.coverHoldDuration <= 0) {
              if (aiInWheatNow) {
                human.coverHoldDuration =
                  distToPlayer < 18.0 ? 4.8 + Math.random() * 2.8 : 2.6 + Math.random() * 1.6;
              } else {
                human.coverHoldDuration = 1.8 + Math.random() * 1.8;
              }
              human.coverHoldTimer = 0;
            }
            if (human.coverHoldTimer < human.coverHoldDuration) {
              human.coverHoldTimer += dt;
              holdingCover = true;
            }
          } else if (!closeToHidingSpot) {
            human.coverHoldTimer = 0;
            human.coverHoldDuration = 0;
          }

          if (isHiderMidClimb || holdingCover) {
            // Do not interrupt active climb or calm hiding pause behind cover/wheat
          } else if (
            hasSafeDiscoveredFlag &&
            bestFlag &&
            !inActiveThreat &&
            (noHidingSpotSet || closeToHidingSpot || ai.fleeTimer.current > 2.0)
          ) {
            human.coverHoldTimer = 0;
            human.coverHoldDuration = 0;
            human.committedFlagId = bestFlag.id;
            const dxCur = ai.hidingSpot.current.x - bestFlag.x;
            const dzCur = ai.hidingSpot.current.z - bestFlag.z;
            if (dxCur * dxCur + dzCur * dzCur > 0.25) {
              ai.hidingSpot.current.set(bestFlag.x, bestFlag.y, bestFlag.z);
              ai.path.current = [];
              ai.pathIndex.current = 0;
              ai.pathRecalcTimer.current = 999;
            }
          } else if (noHidingSpotSet || closeToHidingSpot) {
            human.coverHoldTimer = 0;
            human.coverHoldDuration = 0;
            human.committedFlagId = null;
            const wheatSpot =
              status === GameStatus.PLAYING &&
              !inActiveThreat &&
              ai.heardEmojiTimer.current <= 0 &&
              Math.random() < 0.28
                ? findSafeWheatSpot()
                : null;
            if (wheatSpot) {
              ai.hidingSpot.current.set(wheatSpot.x, wheatSpot.y, wheatSpot.z);
              ai.path.current = [];
              ai.pathIndex.current = 0;
              ai.pathRecalcTimer.current = 999;
            } else {
              const newTarget =
                inActiveThreat || ai.heardEmojiTimer.current > 0
                  ? (() => {
                      const spot = navGraph.evaluateHidingSpots(
                        playerPos,
                        ai.pos.current,
                        collisionGrid,
                        playerVel,
                        ai.stamina.current,
                      );
                      return spot
                        ? new THREE.Vector3(spot.x, spot.y, spot.z)
                        : getExplorationWaypoint(
                            ai.pos.current,
                            playerPos,
                            ai.visitedQuadrants.current,
                            navGraph,
                            12.0,
                          );
                    })()
                  : getExplorationWaypoint(
                      ai.pos.current,
                      playerPos,
                      ai.visitedQuadrants.current,
                      navGraph,
                      12.0,
                    );
              if (newTarget.lengthSq() > 0.1) {
                ai.hidingSpot.current.copy(newTarget);
                ai.path.current = [];
                ai.pathIndex.current = 0;
                ai.pathRecalcTimer.current = 999;
              }
            }
          }
        }
      } else {
        // Free mode: wander
        const destinationReached =
          ai.path.current.length > 0 && ai.pathIndex.current >= ai.path.current.length;
        if (
          ai.hidingSpot.current.lengthSq() < 0.1 ||
          (!ai.isCustomDestination.current && (destinationReached || closeToHidingSpot))
        ) {
          ai.isCustomDestination.current = false;
          const newRandomTarget = getRandomWaypoint(ai.pos.current, navGraph, 10.0);
          if (newRandomTarget.lengthSq() > 0.1) {
            ai.hidingSpot.current.copy(newRandomTarget);
            ai.path.current = [];
            ai.pathIndex.current = 0;
            ai.pathRecalcTimer.current = 999;
          }
        }
      }

      targetPos.copy(
        ai.hidingSpot.current.lengthSq() > 0.1 ? ai.hidingSpot.current : ai.pos.current,
      );
    }

    // Opportunistic nearby powerup attraction when safe & directly walkable
    if (
      nearbyPowerups &&
      nearbyPowerups.length > 0 &&
      !ai.isCustomDestination.current &&
      ai.isGrounded.current &&
      !ai.ladderState.current.isClimbing &&
      !ai.ladderState.current.isWallClimbing &&
      ai.stunTimer.current <= 0 &&
      ((isAISeeker && (!aiHasVisualContact || distToPlayer > 10.0)) ||
        (!isAISeeker && !aiHasVisualContact))
    ) {
      let bestPwrDistSq = 7.5 * 7.5;
      let bestPwrIdx = -1;
      for (let pi = 0; pi < nearbyPowerups.length; pi++) {
        const p = nearbyPowerups[pi];
        if (Math.abs(p.y - ai.pos.current.y) > 1.2) continue;
        const dxP = p.x - ai.pos.current.x;
        const dzP = p.z - ai.pos.current.z;
        const dSq = dxP * dxP + dzP * dzP;
        if (dSq < bestPwrDistSq) {
          scratchProjected.set(p.x, p.y, p.z);
          if (navGraph.isDirectWalkable(ai.pos.current, scratchProjected, collisionGrid)) {
            bestPwrDistSq = dSq;
            bestPwrIdx = pi;
          }
        }
      }
      if (bestPwrIdx >= 0) {
        const p = nearbyPowerups[bestPwrIdx];
        targetPos.set(p.x, p.y, p.z);
      }
    }

    ai.targetPosRef.current.copy(targetPos);

    // Handle active look-around scan pause (cancelled immediately by visual/noise/custom destination)
    if (ai.searchLookTimer.current > 0) {
      if (aiHasVisualContact || aiHasHeardNoise || ai.isCustomDestination.current) {
        ai.searchLookTimer.current = 0;
      } else {
        ai.searchLookTimer.current = Math.max(0, ai.searchLookTimer.current - dt);
        human.scanElapsed += dt;
        const scanPhase = (human.scanElapsed / Math.max(0.25, human.scanDuration)) * Math.PI * 2.0;
        const scanAngle = human.scanBaseAngle + Math.sin(scanPhase) * 1.1;
        ai.lastDir.current.set(Math.sin(scanAngle), Math.cos(scanAngle));
        isScanningLookAround = true;
      }
    }

    // 2. STUCK DETECTION & RECOVERY
    const isPausedForHumanState =
      ai.stunTimer.current > 0 || ai.isRolling.current || isScanningLookAround;
    const distFromLastCheck = ai.pos.current.distanceTo(ai.lastProgressPos.current);
    const isActivelyNavigating =
      !isPausedForHumanState &&
      ai.path.current.length > 0 &&
      ai.pathIndex.current < ai.path.current.length;
    if (isActivelyNavigating && distFromLastCheck < 0.25) {
      ai.stuckTimer.current += dt;
    } else {
      ai.stuckTimer.current = 0;
      ai.lastProgressPos.current.copy(ai.pos.current);
    }

    // Ladder stuck check (paused while stunned or intentionally resting stamina)
    if (
      !isPausedForHumanState &&
      !human.isRestingLadder &&
      (ai.ladderState.current.isClimbing ||
        ai.ladderState.current.isLadderSliding ||
        ai.ladderState.current.isLadderHanging)
    ) {
      if (Math.abs(ai.pos.current.y - ai.prevLadderY.current) < 0.05) {
        ai.ladderStuckTimer.current += dt;
      } else {
        ai.ladderStuckTimer.current = 0;
        ai.prevLadderY.current = ai.pos.current.y;
      }
      if (ai.ladderStuckTimer.current > 2.2) {
        ai.ladderStuckTimer.current = 0;
        const stuckNode = ai.path.current[ai.pathIndex.current];
        if (stuckNode?.id && !stuckNode.id.startsWith('direct')) {
          ai.avoidNodeIds.current.add(stuckNode.id);
        }
        ai.ladderState.current.isClimbing = false;
        ai.ladderState.current.isLadderSliding = false;
        ai.ladderState.current.isLadderHanging = false;
        ai.ladderState.current.isLadderMounting = false;
        ai.ladderState.current.ladderMountTimer = 0;
        human.isRestingLadder = false;
        human.ladderRetreatZoneIndex = -1;
        aiInput.grabLadder = false;
        aiInput.ladderUp = false;
        aiInput.ladderDown = false;
        ai.vel.current.y = 0;

        // If stuck on a ladder near the map border, nudge slightly inward so it cleanly detaches
        const halfExtent = worldSize * 0.5;
        if (
          Math.abs(ai.pos.current.x) > halfExtent - 3.5 ||
          Math.abs(ai.pos.current.z) > halfExtent - 3.5
        ) {
          const toCenterX = -ai.pos.current.x;
          const toCenterZ = -ai.pos.current.z;
          const toCenterLen = Math.hypot(toCenterX, toCenterZ) || 1;
          ai.pos.current.x += (toCenterX / toCenterLen) * 0.65;
          ai.pos.current.z += (toCenterZ / toCenterLen) * 0.65;
        }

        ai.path.current = [];
        ai.pathIndex.current = 0;
        ai.pathRecalcTimer.current = 999;
      }
    } else {
      ai.ladderStuckTimer.current = 0;
    }

    // Long stuck safeguard (> 4.5s inside 1.2m radius while actively trying to move)
    if (isActivelyNavigating && ai.pos.current.distanceTo(ai.longStuckPos.current) < 1.2) {
      ai.longStuckTimer.current += dt;
      if (ai.longStuckTimer.current > 4.5) {
        ai.longStuckTimer.current = 0;
        ai.longStuckPos.current.copy(ai.pos.current);
        ai.avoidNodeIds.current.clear();
        human.ladderRetreatZoneIndex = -1;
        human.retreatAvoidIds.length = 0;
        human.retreatAvoidTimer = 0;
        ai.path.current = [];
        ai.pathIndex.current = 0;
        ai.pathRecalcTimer.current = 999;
        const stuckSpot = activeSearchSpots.get(ai);
        if (stuckSpot) {
          ai.searchedSpotIds.current.add(stuckSpot.id);
          ai.localSearchCount.current++;
          activeSearchSpots.delete(ai);
        }
        if (!ai.isCustomDestination.current) {
          const rescueSpot = getRandomWaypoint(ai.pos.current, navGraph, 10.0);
          if (rescueSpot.lengthSq() > 0.1) {
            ai.hidingSpot.current.copy(rescueSpot);
            targetPos.copy(rescueSpot);
          }
        }
      }
    } else {
      ai.longStuckTimer.current = 0;
      ai.longStuckPos.current.copy(ai.pos.current);
    }

    const isStuck = ai.stuckTimer.current > 1.8;
    if (isStuck) {
      const blockedNode = ai.path.current[ai.pathIndex.current];
      if (blockedNode?.id && !blockedNode.id.startsWith('direct')) {
        ai.avoidNodeIds.current.add(blockedNode.id);
      }
      ai.stuckTimer.current = 0;
      ai.path.current = [];
      ai.pathIndex.current = 0;
      ai.pathRecalcTimer.current = 999;
    }

    // 3. PATH CALCULATION & RE-ROUTING
    ai.pathRecalcTimer.current += dt;

    const isHiderInActiveThreat =
      mode === GameMode.HIDE_AND_SEEK &&
      !isAISeeker &&
      !ai.isCustomDestination.current &&
      !isHiderHoldingWheatBeat &&
      (aiHasVisualContact || playerMovingTowardsAi);

    const shouldAvoidSeekerInAStar =
      mode === GameMode.HIDE_AND_SEEK &&
      !isAISeeker &&
      !ai.isCustomDestination.current &&
      (aiHasVisualContact || playerMovingTowardsAi || distToPlayer < 18.0);
    const avoidThreat = shouldAvoidSeekerInAStar
      ? {
          x: playerPos.x + playerVel.x * 0.35,
          z: playerPos.z + playerVel.z * 0.35,
          radius: 13.0,
          weight: 160.0,
        }
      : undefined;

    const isHiderSettled =
      mode === GameMode.HIDE_AND_SEEK &&
      !isAISeeker &&
      !ai.isCustomDestination.current &&
      (isHiderHoldingWheatBeat ||
        (!aiHasVisualContact &&
          !playerMovingTowardsAi &&
          (isHiderInWheatNow || ai.heardEmojiTimer.current <= 0) &&
          ai.pos.current.distanceTo(targetPos) < 1.5));

    const isCurrentlyMidAction =
      !ai.isGrounded.current ||
      ai.ladderState.current.isClimbing ||
      ai.ladderState.current.isLadderMounting ||
      ai.ladderState.current.isLadderHanging ||
      ai.ladderState.current.isLadderSliding ||
      ai.ladderState.current.isWallClimbing ||
      human.ladderRetreatZoneIndex >= 0;

    const needsPath =
      !isHiderSettled &&
      !isCurrentlyMidAction &&
      (ai.path.current.length === 0 ||
        ai.pathIndex.current >= ai.path.current.length ||
        ai.lastPathTarget.current.distanceTo(targetPos) > 2.5 ||
        isStuck);

    const emptyPathCooldown = isHiderInActiveThreat ? 0.0 : 0.15;
    if (
      needsPath &&
      (ai.path.current.length === 0
        ? ai.pathRecalcTimer.current >= emptyPathCooldown
        : ai.pathRecalcTimer.current >= 0.3)
    ) {
      ai.pathRecalcTimer.current = 0;
      ai.lastPathTarget.current.copy(targetPos);

      const isActivelyPursuing = aiHasVisualContact && isAISeeker;
      if (isActivelyPursuing) {
        ai.avoidNodeIds.current.clear();
        ai.routeRepeatCount.current = 0;
      }

      const hasAvoidNodes = ai.avoidNodeIds.current.size > 0 && !isActivelyPursuing;
      let computedPath = navGraph.findPath(ai.pos.current, targetPos, {
        avoidNodeIds: hasAvoidNodes ? ai.avoidNodeIds.current : undefined,
        penalizedNodeIds: hasAvoidNodes ? ai.avoidNodeIds.current : undefined,
        variationCost: hasAvoidNodes ? 12.0 : undefined,
        avoidThreat,
      });

      if (!computedPath && hasAvoidNodes) {
        computedPath = navGraph.findPath(ai.pos.current, targetPos, {
          penalizedNodeIds: ai.avoidNodeIds.current,
          variationCost: 20.0,
          avoidThreat,
        });
      }

      if (!computedPath) {
        computedPath = navGraph.findPath(
          ai.pos.current,
          targetPos,
          avoidThreat ? { avoidThreat } : undefined,
        );
      }

      // If path failed while actively fleeing, immediately pick a safe escape spot and retry once on the same frame
      if (!computedPath && isHiderInActiveThreat) {
        const rescueSpot = navGraph.evaluateHidingSpots(
          playerPos,
          ai.pos.current,
          collisionGrid,
          playerVel,
          ai.stamina.current,
        );
        if (rescueSpot) {
          ai.hidingSpot.current.set(rescueSpot.x, rescueSpot.y, rescueSpot.z);
          targetPos.copy(ai.hidingSpot.current);
          ai.lastPathTarget.current.copy(targetPos);
          computedPath = navGraph.findPath(
            ai.pos.current,
            targetPos,
            avoidThreat ? { avoidThreat } : undefined,
          );
        }
      }

      // First-step threat check: if the chosen distant spot forces the Hider to walk straight toward a nearby Seeker,
      // prefer an immediately reachable safe-hemisphere escape route instead of stepping into the Seeker.
      if (
        computedPath &&
        computedPath.length >= 2 &&
        shouldAvoidSeekerInAStar &&
        distToPlayer < 15.0
      ) {
        const toSeekerX = playerPos.x - ai.pos.current.x;
        const toSeekerZ = playerPos.z - ai.pos.current.z;
        const toSeekerLen = Math.hypot(toSeekerX, toSeekerZ);
        if (toSeekerLen > 0.2) {
          const dirSeekerX = toSeekerX / toSeekerLen;
          const dirSeekerZ = toSeekerZ / toSeekerLen;
          const p0Dist = Math.hypot(
            computedPath[0].x - ai.pos.current.x,
            computedPath[0].z - ai.pos.current.z,
          );
          const stepNode =
            p0Dist > 0.65 && computedPath[1].edgeType !== 'walk'
              ? computedPath[0]
              : computedPath[1];
          const toStepX = stepNode.x - ai.pos.current.x;
          const toStepZ = stepNode.z - ai.pos.current.z;
          const toStepLen = Math.hypot(toStepX, toStepZ);
          const dotStepSeeker =
            toStepLen > 0.2
              ? (toStepX / toStepLen) * dirSeekerX + (toStepZ / toStepLen) * dirSeekerZ
              : 0;
          const stepDistToSeeker = Math.hypot(stepNode.x - playerPos.x, stepNode.z - playerPos.z);

          const aiHalfForFirstStep = Math.floor(worldSize / 2);
          const aiPinnedForFirstStep = isSeekerPinningCorner(
            ai.pos.current.x,
            ai.pos.current.z,
            playerPos.x,
            playerPos.z,
            aiHalfForFirstStep,
          );
          const allowCornerBreakoutStep =
            aiPinnedForFirstStep &&
            getMapCornerFactor(stepNode.x, stepNode.z, aiHalfForFirstStep) <=
              getMapCornerFactor(ai.pos.current.x, ai.pos.current.z, aiHalfForFirstStep) &&
            dotStepSeeker < 0.78 &&
            stepDistToSeeker >= Math.max(3.5, distToPlayer * 0.72) &&
            getMapCornerFactor(targetPos.x, targetPos.z, aiHalfForFirstStep) < 0.12;

          if (
            dotStepSeeker > 0.35 &&
            stepDistToSeeker < distToPlayer + 1.5 &&
            !allowCornerBreakoutStep
          ) {
            const tempAvoid = new Set(ai.avoidNodeIds.current);
            tempAvoid.add(stepNode.id);
            if (computedPath[1].id !== stepNode.id) tempAvoid.add(computedPath[1].id);
            let resolvedSafer = false;

            const saferDetour = navGraph.findPath(ai.pos.current, targetPos, {
              avoidNodeIds: tempAvoid,
              avoidThreat,
            });
            if (saferDetour && saferDetour.length >= 2) {
              const altStep = saferDetour[1];
              const altDx = altStep.x - ai.pos.current.x;
              const altDz = altStep.z - ai.pos.current.z;
              const altLen = Math.hypot(altDx, altDz);
              const altDot =
                altLen > 0.2 ? (altDx / altLen) * dirSeekerX + (altDz / altLen) * dirSeekerZ : 0;
              if (altDot < Math.min(0.25, dotStepSeeker - 0.25)) {
                computedPath = saferDetour;
                resolvedSafer = true;
              }
            }

            if (!resolvedSafer) {
              // Chosen target sits behind a wall/river whose only route passes the Seeker:
              // pick the best immediately reachable escape node in the away-hemisphere (or lateral breakout from a pinned corner).
              let bestEsc: NavNode | null = null;
              let bestEscScore = -Infinity;
              const nodes = navGraph.nodesArray;
              const avoidHigh = ai.stamina.current < 45.0;
              for (let i = 0; i < nodes.length; i++) {
                const n = nodes[i];
                if (n.isWater || tempAvoid.has(n.id)) continue;
                if (avoidHigh && n.y > ai.pos.current.y + 1.2) continue;
                const dx = n.x - ai.pos.current.x;
                const dz = n.z - ai.pos.current.z;
                const dAi = Math.hypot(dx, dz);
                if (dAi < 6.0 || dAi > 24.0) continue;
                const dot = (dx / dAi) * dirSeekerX + (dz / dAi) * dirSeekerZ;
                const nCorner = getMapCornerFactor(n.x, n.z, aiHalfForFirstStep);
                const lateralBreakoutAllowed =
                  aiPinnedForFirstStep &&
                  nCorner < 0.12 &&
                  dot <= 0.65 &&
                  getSegmentClearanceFromPoint(
                    ai.pos.current.x,
                    ai.pos.current.z,
                    n.x,
                    n.z,
                    playerPos.x,
                    playerPos.z,
                  ) >= Math.min(distToPlayer * 0.52, 4.5);
                if (!lateralBreakoutAllowed && dot > 0.1) continue;
                const dSeeker = Math.hypot(n.x - playerPos.x, n.z - playerPos.z);
                const minRequiredSeekerDist = lateralBreakoutAllowed
                  ? Math.max(6.0, distToPlayer * 0.85)
                  : distToPlayer + 3.0;
                if (dSeeker < minRequiredSeekerDist) continue;
                const score =
                  -dot * 80.0 +
                  dSeeker * 1.5 -
                  Math.abs(dAi - 14.0) * 1.2 -
                  nCorner * 260.0 -
                  nCorner * nCorner * 120.0;
                if (score > bestEscScore) {
                  bestEscScore = score;
                  bestEsc = n;
                }
              }
              if (bestEsc) {
                scratchProjected.set(bestEsc.x, bestEsc.y, bestEsc.z);
                const escPath = navGraph.findPath(ai.pos.current, scratchProjected, {
                  avoidNodeIds: tempAvoid,
                  avoidThreat,
                });
                if (escPath && escPath.length >= 2) {
                  const eStep = escPath[1];
                  const eDx = eStep.x - ai.pos.current.x;
                  const eDz = eStep.z - ai.pos.current.z;
                  const eLen = Math.hypot(eDx, eDz);
                  const eDot =
                    eLen > 0.2 ? (eDx / eLen) * dirSeekerX + (eDz / eLen) * dirSeekerZ : 0;
                  if (eDot < dotStepSeeker - 0.2) {
                    computedPath = escPath;
                    ai.hidingSpot.current.set(bestEsc.x, bestEsc.y, bestEsc.z);
                    targetPos.copy(ai.hidingSpot.current);
                    ai.lastPathTarget.current.copy(targetPos);
                  }
                }
              }
            }
          }
        }
      }

      if (computedPath && computedPath.length > 0) {
        const newSig = computedPath.map((n) => n.id).join('->');
        if (!isActivelyPursuing && newSig === ai.lastRouteSig.current && newSig.length > 0) {
          ai.routeRepeatCount.current++;
          computedPath.slice(1, -1).forEach((n) => ai.avoidNodeIds.current.add(n.id));

          if (ai.routeRepeatCount.current >= 2) {
            const altPath =
              navGraph.findPath(ai.pos.current, targetPos, {
                avoidNodeIds: ai.avoidNodeIds.current,
                penalizedNodeIds: ai.avoidNodeIds.current,
                variationCost: 12.0,
                avoidThreat,
              }) ||
              navGraph.findPath(ai.pos.current, targetPos, {
                penalizedNodeIds: ai.avoidNodeIds.current,
                variationCost: 20.0,
                avoidThreat,
              });

            if (altPath && altPath.length > 0) {
              const altSig = altPath.map((n) => n.id).join('->');
              if (altSig !== ai.lastRouteSig.current) {
                computedPath = altPath;
                ai.lastRouteSig.current = altSig;
              }
            } else if (!ai.isCustomDestination.current) {
              const newTarget = isHiderInActiveThreat
                ? getExplorationWaypoint(
                    ai.pos.current,
                    playerPos,
                    ai.visitedQuadrants.current,
                    navGraph,
                    10.0,
                  )
                : getRandomWaypoint(ai.pos.current, navGraph, 8.0);
              if (newTarget.lengthSq() > 0.1) {
                ai.hidingSpot.current.copy(newTarget);
                ai.avoidNodeIds.current.clear();
                ai.routeRepeatCount.current = 0;
                ai.lastRouteSig.current = '';
                ai.pathRecalcTimer.current = 999;
                computedPath = [];
              }
            }
          }
        } else {
          ai.lastRouteSig.current = newSig;
          ai.routeRepeatCount.current = 1;
          if (ai.avoidNodeIds.current.size > 20) {
            ai.avoidNodeIds.current.clear();
          }
        }

        const smoothed =
          computedPath.length > 0
            ? navGraph.smoothPath(computedPath, collisionGrid, avoidThreat)
            : [];
        ai.path.current = buildWaypointsFromNavPath(smoothed, navGraph);
        ai.pathIndex.current = 0;

        // Avoid robotic backward twitch (or stepping back toward Seeker) toward path[0] when p1 is already ahead & clear
        if (ai.path.current.length >= 2) {
          const p0 = ai.path.current[0];
          const p1 = ai.path.current[1];
          const p0DistXZ = Math.hypot(ai.pos.current.x - p0.x, ai.pos.current.z - p0.z);
          if (
            p0.edgeType === 'walk' &&
            !p0.id?.includes('ladder') &&
            !p1.id?.includes('ladder') &&
            p0DistXZ < 3.5
          ) {
            const segX = p1.x - p0.x;
            const segZ = p1.z - p0.z;
            const segLenSq = segX * segX + segZ * segZ;
            const p0CloserToSeeker =
              shouldAvoidSeekerInAStar &&
              Math.hypot(p0.x - playerPos.x, p0.z - playerPos.z) < distToPlayer - 0.05;
            const p0BehindRelativeToP1 =
              (p0.x - ai.pos.current.x) * (p1.x - ai.pos.current.x) +
                (p0.z - ai.pos.current.z) * (p1.z - ai.pos.current.z) <
              0;
            if (segLenSq > 0.04) {
              const proj =
                ((ai.pos.current.x - p0.x) * segX + (ai.pos.current.z - p0.z) * segZ) / segLenSq;
              if (p1.edgeType === 'walk' && Math.abs(ai.pos.current.y - p1.y) <= 0.5) {
                if (
                  (proj > 0.05 || p0CloserToSeeker || p0BehindRelativeToP1) &&
                  navGraph.isDirectWalkable(
                    ai.pos.current,
                    p1,
                    collisionGrid,
                    PLAYER_RADIUS - 0.04,
                  ) &&
                  (!avoidThreat ||
                    NavigationGraph.isSegmentSafeFromThreat(
                      ai.pos.current.x,
                      ai.pos.current.z,
                      p1.x,
                      p1.z,
                      avoidThreat,
                    ))
                ) {
                  ai.pathIndex.current = 1;
                }
              } else if (
                p1.edgeType === 'jump' &&
                p0DistXZ < 1.2 &&
                Math.abs(ai.pos.current.y - p0.y) <= 0.4 &&
                (proj > 0.0 || p0CloserToSeeker || p0BehindRelativeToP1)
              ) {
                ai.pathIndex.current = 1;
              }
            }
          }
        }
      } else {
        ai.path.current = [];
        ai.pathIndex.current = 0;
        ai.avoidNodeIds.current.clear();
        ai.routeRepeatCount.current = 0;
        ai.lastRouteSig.current = '';
        const unreachableSpot = activeSearchSpots.get(ai);
        if (unreachableSpot) {
          ai.searchedSpotIds.current.add(unreachableSpot.id);
          ai.localSearchCount.current++;
          activeSearchSpots.delete(ai);
        }
        if (!ai.isCustomDestination.current) {
          const newTarget = isHiderInActiveThreat
            ? getExplorationWaypoint(
                ai.pos.current,
                playerPos,
                ai.visitedQuadrants.current,
                navGraph,
                10.0,
              )
            : getRandomWaypoint(ai.pos.current, navGraph, 8.0);
          if (newTarget.lengthSq() > 0.1) {
            ai.hidingSpot.current.copy(newTarget);
            if (isHiderInActiveThreat) ai.pathRecalcTimer.current = 999;
          }
        } else {
          ai.isCustomDestination.current = false;
        }
      }
    } else if (ai.path.current.length > 0 && ai.pathIndex.current < ai.path.current.length) {
      const firstId = ai.path.current.length === 1 ? ai.path.current[0].id : undefined;
      const alreadyDirect =
        firstId === 'direct_catch' ||
        (firstId === 'direct_dest' &&
          ai.lastPathTarget.current.distanceToSquared(targetPos) < 0.04);
      const isActivelyPursuing = aiHasVisualContact && isAISeeker;
      if (!alreadyDirect && (isActivelyPursuing || ai.pathRecalcTimer.current >= 0.25)) {
        if (!isActivelyPursuing) ai.pathRecalcTimer.current = 0;

        const distToTarget = ai.pos.current.distanceTo(targetPos);
        if (
          distToTarget < 35.0 &&
          Math.abs(ai.pos.current.y - targetPos.y) <= 0.8 &&
          navGraph.isDirectWalkable(ai.pos.current, targetPos, collisionGrid) &&
          (!avoidThreat ||
            NavigationGraph.isSegmentSafeFromThreat(
              ai.pos.current.x,
              ai.pos.current.z,
              targetPos.x,
              targetPos.z,
              avoidThreat,
            ))
        ) {
          ai.path.current = [
            { id: 'direct_dest', x: targetPos.x, y: targetPos.y, z: targetPos.z, edgeType: 'walk' },
          ];
          ai.pathIndex.current = 0;
          ai.lastPathTarget.current.copy(targetPos);
        }
      }
    }

    // 4. WAYPOINT FOLLOWING, PRUNING, WHISKERS & PARKOUR EXECUTION
    const isHiderNow =
      mode === GameMode.HIDE_AND_SEEK && !isAISeeker && !ai.isCustomDestination.current;
    const isOnLadderNow =
      ai.ladderState.current.isClimbing ||
      ai.ladderState.current.isLadderMounting ||
      ai.ladderState.current.isLadderHanging ||
      ai.ladderState.current.isLadderSliding;
    const canSeeSeekerForLadder = hiderRawVisualLOS || aiHasVisualContact;

    const markLadderRetreatAvoid = (ladderIdx: number): void => {
      if (ladderIdx < 0) return;
      const avoidIds = [
        `ladder_foot_${ladderIdx}`,
        `ladder_ground_${ladderIdx}`,
        `ladder_top_${ladderIdx}`,
      ];
      for (let i = 0; i < avoidIds.length; i++) {
        const id = avoidIds[i];
        ai.avoidNodeIds.current.add(id);
        if (!human.retreatAvoidIds.includes(id)) {
          human.retreatAvoidIds.push(id);
        }
      }
      human.retreatAvoidTimer = 10.0;
    };

    const isSeekerWaitingBelow = (zone: LadderZone): boolean => {
      return (
        canSeeSeekerForLadder &&
        playerPos.y < ai.pos.current.y - 0.5 &&
        playerPos.y <= zone.maxY - 1.5 &&
        ai.pos.current.y > zone.minY + 0.45 &&
        Math.hypot(playerPos.x - zone.railX, playerPos.z - zone.railZ) < 13.0
      );
    };

    const resolveLadderIndex = (zone: LadderZone | undefined, nodeId?: string): number => {
      if (nodeId?.startsWith('ladder_')) {
        const lastUnderscore = nodeId.lastIndexOf('_');
        if (lastUnderscore !== -1) {
          const parsedIdx = Number.parseInt(nodeId.slice(lastUnderscore + 1), 10);
          if (
            !Number.isNaN(parsedIdx) &&
            ladderZones &&
            parsedIdx >= 0 &&
            parsedIdx < ladderZones.length
          ) {
            return parsedIdx;
          }
        }
      }
      return zone && ladderZones ? ladderZones.indexOf(zone) : -1;
    };

    const replanAfterLadderRetreat = (zone: LadderZone, ladderIdx: number): void => {
      markLadderRetreatAvoid(ladderIdx);
      human.committedFlagId = null;
      ai.fleeTimer.current = 0;
      ai.stuckTimer.current = 0;
      ai.ladderStuckTimer.current = 0;
      aiInput.grabLadder = false;
      aiInput.ladderUp = false;
      aiInput.ladderDown = false;

      const retreatOptions = {
        avoidNodeIds: ai.avoidNodeIds.current,
        penalizedNodeIds: ai.avoidNodeIds.current,
        variationCost: 12.0,
        avoidThreat,
      };

      let retreatPath: NavNode[] | null = null;
      const tryTarget = (tx: number, ty: number, tz: number): NavNode[] | null => {
        scratchProjected.set(tx, ty, tz);
        const p = navGraph.findPath(ai.pos.current, scratchProjected, retreatOptions);
        if (!p || p.length === 0) return null;
        const lastNode = p[p.length - 1];
        if (ai.avoidNodeIds.current.has(lastNode.id)) return null;
        return p;
      };

      const spot = navGraph.evaluateHidingSpots(
        playerPos,
        ai.pos.current,
        collisionGrid,
        playerVel,
        ai.stamina.current,
      );
      if (spot && !ai.avoidNodeIds.current.has(spot.id)) {
        retreatPath = tryTarget(spot.x, spot.y, spot.z);
      }

      if (!retreatPath) {
        const explore = getExplorationWaypoint(
          ai.pos.current,
          playerPos,
          ai.visitedQuadrants.current,
          navGraph,
          12.0,
        );
        if (explore.lengthSq() > 0.1) {
          retreatPath = tryTarget(explore.x, explore.y, explore.z);
        }
      }

      if (!retreatPath) {
        const nodes = navGraph.nodesArray;
        const candidates: { node: NavNode; score: number }[] = [];
        for (let i = 0; i < nodes.length; i++) {
          const n = nodes[i];
          if (n.isWater || ai.avoidNodeIds.current.has(n.id)) continue;
          const distFromLadder = Math.hypot(n.x - zone.railX, n.z - zone.railZ);
          if (distFromLadder < 1.2) continue;
          const distSeeker = Math.hypot(n.x - playerPos.x, n.z - playerPos.z);
          if (distSeeker < 3.0) continue;
          const roofBonus = n.y >= zone.maxY - 0.5 ? 25.0 : 0;
          const cornerPenalty = getMapCornerFactor(n.x, n.z, Math.floor(worldSize / 2)) * 90.0;
          const score = distSeeker * 1.4 + distFromLadder * 0.8 + roofBonus - cornerPenalty;
          candidates.push({ node: n, score });
        }
        candidates.sort((a, b) => b.score - a.score);
        const maxChecks = Math.min(6, candidates.length);
        for (let i = 0; i < maxChecks; i++) {
          const cand = candidates[i].node;
          retreatPath = tryTarget(cand.x, cand.y, cand.z);
          if (retreatPath) break;
        }
      }

      const roofInwardX = Math.sin(zone.faceAngle);
      const roofInwardZ = Math.cos(zone.faceAngle);

      if (retreatPath && retreatPath.length > 0) {
        const smoothed = navGraph.smoothPath(retreatPath, collisionGrid, avoidThreat);
        ai.path.current = buildWaypointsFromNavPath(smoothed, navGraph);
        ai.pathIndex.current =
          ai.path.current.length > 1 &&
          Math.hypot(
            ai.pos.current.x - ai.path.current[0].x,
            ai.pos.current.z - ai.path.current[0].z,
          ) < 0.8
            ? 1
            : 0;
        const lastWp = ai.path.current[ai.path.current.length - 1];
        ai.hidingSpot.current.set(lastWp.x, lastWp.y, lastWp.z);
        ai.lastPathTarget.current.copy(ai.hidingSpot.current);
        ai.pathRecalcTimer.current = 0;

        const targetWp = ai.path.current[ai.pathIndex.current] ?? lastWp;
        const dxWp = targetWp.x - ai.pos.current.x;
        const dzWp = targetWp.z - ai.pos.current.z;
        const wpLen = Math.hypot(dxWp, dzWp);
        if (wpLen >= 0.1) {
          aiInput.moveDir.set(dxWp / wpLen, 0, dzWp / wpLen);
        } else {
          aiInput.moveDir.set(roofInwardX, 0, roofInwardZ).normalize();
        }
        aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
      } else {
        ai.path.current = [];
        ai.pathIndex.current = 0;
        ai.pathRecalcTimer.current = 0;
        aiInput.moveDir.set(roofInwardX, 0, roofInwardZ).normalize();
        aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
      }
    };

    if (
      isHiderNow &&
      human.ladderRetreatZoneIndex < 0 &&
      ai.ladderState.current.isLadderSliding &&
      ladderZones &&
      ladderZones.length > 0
    ) {
      const ax = ai.pos.current.x;
      const ay = ai.pos.current.y;
      const az = ai.pos.current.z;
      let matchedIdx = -1;
      let bestDistSq = 6.25;
      for (let i = 0; i < ladderZones.length; i++) {
        const z = ladderZones[i];
        if (z.isPole) continue;
        if (ay < z.minY - 1.0 || ay > z.maxY + 2.0) continue;
        const insideXZ = ax >= z.minX && ax <= z.maxX && az >= z.minZ && az <= z.maxZ;
        const dSq = (ax - z.railX) * (ax - z.railX) + (az - z.railZ) * (az - z.railZ);
        if (insideXZ || dSq < bestDistSq) {
          bestDistSq = dSq;
          matchedIdx = i;
          if (insideXZ) break;
        }
      }
      if (matchedIdx >= 0 && isSeekerWaitingBelow(ladderZones[matchedIdx])) {
        human.ladderRetreatZoneIndex = matchedIdx;
        markLadderRetreatAvoid(matchedIdx);
      }
    }

    let handledLadderRetreat = false;
    if (human.ladderRetreatZoneIndex >= 0) {
      if (!isHiderNow || !ladderZones || human.ladderRetreatZoneIndex >= ladderZones.length) {
        human.ladderRetreatZoneIndex = -1;
        human.isRestingLadder = false;
      } else {
        const zone = ladderZones[human.ladderRetreatZoneIndex];
        const distToRail = Math.hypot(ai.pos.current.x - zone.railX, ai.pos.current.z - zone.railZ);
        const reachedTop =
          ai.isGrounded.current && ai.pos.current.y >= zone.maxY - 0.35 && !isOnLadderNow;
        const droppedOrLeft =
          (ai.isGrounded.current && ai.pos.current.y <= zone.minY + 0.5 && !isOnLadderNow) ||
          distToRail > 3.5;

        if (reachedTop) {
          const idx = human.ladderRetreatZoneIndex;
          human.ladderRetreatZoneIndex = -1;
          human.isRestingLadder = false;
          replanAfterLadderRetreat(zone, idx);
          handledLadderRetreat = true;
        } else if (droppedOrLeft) {
          human.ladderRetreatZoneIndex = -1;
          human.isRestingLadder = false;
        } else {
          const forwardX = Math.sin(zone.faceAngle);
          const forwardZ = Math.cos(zone.faceAngle);
          const isNearTop = ai.pos.current.y >= zone.maxY - 0.6;
          const remainingH = Math.max(0.5, zone.maxY - ai.pos.current.y);
          const resumeStamina = Math.min(
            12.0,
            (remainingH / CLIMB_SPEED) * STAMINA_LADDER_CLIMB_COST + 3.0,
          );
          if (ai.stamina.current <= STAMINA_EXHAUSTION_THRESHOLD && !isNearTop) {
            human.isRestingLadder = true;
          } else if (ai.stamina.current >= resumeStamina || isNearTop) {
            human.isRestingLadder = false;
          }

          if (human.isRestingLadder && !isNearTop) {
            aiInput.grabLadder = true;
            aiInput.ladderUp = false;
            aiInput.ladderDown = false;
            aiInput.moveDir.set(0, 0, 0);
            isWaitingForStamina = true;
          } else {
            aiInput.grabLadder = true;
            aiInput.ladderUp = true;
            aiInput.ladderDown = false;
            if (
              !ai.ladderState.current.isClimbing &&
              !ai.ladderState.current.isLadderMounting &&
              distToRail > 0.45
            ) {
              scratchDir.set(zone.railX - ai.pos.current.x, 0, zone.railZ - ai.pos.current.z);
              if (scratchDir.lengthSq() > 0.01) {
                aiInput.moveDir.copy(scratchDir.normalize());
              }
            } else {
              aiInput.moveDir.set(forwardX, 0, forwardZ).normalize();
            }
          }
          updateWhiskerSensors(ai, forwardX, forwardZ, collisionGrid, wGrid, worldSize, false);
          handledLadderRetreat = true;
        }
      }
    }

    if (handledLadderRetreat) {
      // Retreat climb or immediate post-retreat replan already drove steering this frame
    } else if (
      !isScanningLookAround &&
      ai.path.current.length > 0 &&
      ai.pathIndex.current < ai.path.current.length
    ) {
      const aiHalfSize = Math.floor(worldSize / 2);
      const aiGx = worldToIndex(ai.pos.current.x, aiHalfSize, worldSize);
      const aiGz = worldToIndex(ai.pos.current.z, aiHalfSize, worldSize);
      const isAiOnWaterCell = wGrid[aiGx]?.[aiGz] === 1;
      const isAiInOrOnWater = ai.pos.current.y < -0.35 || isAiOnWaterCell;

      // Multi-node lookahead shortcut pruning (strictly stops before any action node or its takeoff setup node)
      if (!isAiInOrOnWater) {
        const lookaheadMax = Math.min(ai.path.current.length - 1, ai.pathIndex.current + 8);
        let maxBypassK = ai.pathIndex.current;
        for (let j = ai.pathIndex.current; j < lookaheadMax; j++) {
          const curNode = ai.path.current[j];
          const nxtNode = ai.path.current[j + 1];
          const curEdge = curNode.edgeType;
          const nxtEdge = nxtNode.edgeType;
          if (
            curEdge === 'ladder' ||
            curEdge === 'climb' ||
            curEdge === 'jump' ||
            curEdge === 'drop' ||
            curNode.id?.includes('ladder') ||
            nxtEdge === 'ladder' ||
            nxtEdge === 'climb' ||
            nxtEdge === 'jump' ||
            nxtEdge === 'drop' ||
            nxtNode.id?.includes('ladder')
          ) {
            break;
          }
          maxBypassK = j + 1;
        }
        for (let k = maxBypassK; k > ai.pathIndex.current; k--) {
          const candidateNode = ai.path.current[k];
          if (
            candidateNode.y > -0.35 &&
            Math.abs(ai.pos.current.y - candidateNode.y) <= 0.5 &&
            navGraph.isDirectWalkable(ai.pos.current, candidateNode, collisionGrid) &&
            (!avoidThreat ||
              NavigationGraph.isSegmentSafeFromThreat(
                ai.pos.current.x,
                ai.pos.current.z,
                candidateNode.x,
                candidateNode.z,
                avoidThreat,
              ))
          ) {
            ai.pathIndex.current = k;
            break;
          }
        }
      }

      // Pre-steer jump/drop landing advance: avoid 1-frame backward nudge toward a landing node already reached
      while (ai.pathIndex.current < ai.path.current.length - 1 && ai.isGrounded.current) {
        const curLanding = ai.path.current[ai.pathIndex.current];
        const prevLanding =
          ai.pathIndex.current > 0 ? ai.path.current[ai.pathIndex.current - 1] : null;
        const curDistXZ = Math.hypot(
          ai.pos.current.x - curLanding.x,
          ai.pos.current.z - curLanding.z,
        );
        if (curLanding.edgeType === 'jump') {
          const distToPrev = prevLanding
            ? Math.hypot(ai.pos.current.x - prevLanding.x, ai.pos.current.z - prevLanding.z)
            : 999;
          const overshotLanding =
            prevLanding !== null &&
            (ai.pos.current.x - curLanding.x) * (curLanding.x - prevLanding.x) +
              (ai.pos.current.z - curLanding.z) * (curLanding.z - prevLanding.z) >
              0;
          const hasSolidFloor =
            curLanding.y <= 0.5 ||
            collisionGrid.getHighestTopBelow(
              ai.pos.current.x,
              ai.pos.current.z,
              curLanding.y + 0.6,
            ) >=
              curLanding.y - 0.8;
          if (
            Math.abs(ai.pos.current.y - curLanding.y) <= 1.0 &&
            hasSolidFloor &&
            (curDistXZ < 0.85 ||
              (distToPrev > 2.2 && curDistXZ < 1.35) ||
              (overshotLanding && curDistXZ < 2.5))
          ) {
            ai.pathIndex.current++;
            continue;
          }
        } else if (curLanding.edgeType === 'drop') {
          if (ai.pos.current.y <= curLanding.y + 1.2 && curDistXZ < 1.8) {
            ai.pathIndex.current++;
            continue;
          }
        }
        break;
      }

      // Overshoot / Behind AI Check
      if (ai.pathIndex.current + 1 < ai.path.current.length) {
        const currNode = ai.path.current[ai.pathIndex.current];
        const nextNode = ai.path.current[ai.pathIndex.current + 1];
        if (
          currNode.edgeType === 'walk' &&
          !currNode.id?.includes('ladder') &&
          nextNode.edgeType === 'walk' &&
          !nextNode.id?.includes('ladder')
        ) {
          const segX = nextNode.x - currNode.x;
          const segZ = nextNode.z - currNode.z;
          const segLenSq = segX * segX + segZ * segZ;
          if (segLenSq > 0.01) {
            const toAiX = ai.pos.current.x - currNode.x;
            const toAiZ = ai.pos.current.z - currNode.z;
            const proj = (toAiX * segX + toAiZ * segZ) / segLenSq;
            if (
              proj > 0.6 &&
              Math.abs(ai.pos.current.y - nextNode.y) <= 0.8 &&
              navGraph.isDirectWalkable(
                ai.pos.current,
                nextNode,
                collisionGrid,
                PLAYER_RADIUS - 0.05,
              ) &&
              (!avoidThreat ||
                NavigationGraph.isSegmentSafeFromThreat(
                  ai.pos.current.x,
                  ai.pos.current.z,
                  nextNode.x,
                  nextNode.z,
                  avoidThreat,
                ))
            ) {
              ai.pathIndex.current++;
            }
          }
        }
      }

      const activeNode =
        ai.pathIndex.current < ai.path.current.length
          ? ai.path.current[ai.pathIndex.current]
          : ai.path.current[ai.path.current.length - 1];
      const prevNode = ai.pathIndex.current > 0 ? ai.path.current[ai.pathIndex.current - 1] : null;
      const nextWalkNode =
        ai.pathIndex.current + 1 < ai.path.current.length
          ? ai.path.current[ai.pathIndex.current + 1]
          : null;
      const isClimbNode = activeNode.edgeType === 'climb';

      const distXZ = Math.hypot(ai.pos.current.x - activeNode.x, ai.pos.current.z - activeNode.z);
      const distY = Math.abs(ai.pos.current.y - activeNode.y);
      const heightDiffUp = activeNode.y - ai.pos.current.y;

      // Match exact ladder zone by encoded node index first (avoids grabbing an adjacent building's ladder)
      let activeLadderZone: LadderZone | undefined;
      if (ladderZones && ladderZones.length > 0) {
        if (activeNode.id?.startsWith('ladder_')) {
          const lastUnderscore = activeNode.id.lastIndexOf('_');
          if (lastUnderscore !== -1) {
            const parsedIdx = Number.parseInt(activeNode.id.slice(lastUnderscore + 1), 10);
            if (!Number.isNaN(parsedIdx) && parsedIdx >= 0 && parsedIdx < ladderZones.length) {
              activeLadderZone = ladderZones[parsedIdx];
            }
          }
        }
        if (!activeLadderZone) {
          const ax = ai.pos.current.x;
          const ay = ai.pos.current.y;
          const az = ai.pos.current.z;
          let bestZoneDistSq = 9.0;
          for (let i = 0; i < ladderZones.length; i++) {
            const z = ladderZones[i];
            if (z.isPole) continue;
            const ndx = activeNode.x - z.railX;
            const ndz = activeNode.z - z.railZ;
            const ndSq = ndx * ndx + ndz * ndz;
            if (ndSq < bestZoneDistSq) {
              bestZoneDistSq = ndSq;
              activeLadderZone = z;
            } else if (ay >= z.minY - 1.0 && ay <= z.maxY + 2.0) {
              const adx = ax - z.railX;
              const adz = az - z.railZ;
              const adSq = adx * adx + adz * adz;
              if (adSq < bestZoneDistSq) {
                bestZoneDistSq = adSq;
                activeLadderZone = z;
              }
            }
          }
        }
      }

      // Real-time Accessibility & Wall Obstruction Check
      let isNodeAccessible = true;
      const isLadderNode = activeNode.edgeType === 'ladder' || activeNode.id?.includes('ladder');
      const isJumpNode = activeNode.edgeType === 'jump';

      if (!isLadderNode) {
        if (isJumpNode) {
          const originY = prevNode ? prevNode.y : activeNode.y;
          if (
            ai.isGrounded.current &&
            ai.pos.current.y < originY - 2.5 &&
            ai.pos.current.y < activeNode.y - 2.5
          ) {
            isNodeAccessible = false;
          }
        } else if (activeNode.edgeType === 'walk') {
          if (ai.isGrounded.current && !isAiInOrOnWater && heightDiffUp > MAX_SCALABLE_HEIGHT) {
            isNodeAccessible = false;
          } else if (
            !isAiInOrOnWater &&
            activeNode.y > -0.35 &&
            distXZ > 0.8 &&
            Math.abs(heightDiffUp) <= 0.45 &&
            !navGraph.isDirectWalkable(
              ai.pos.current,
              activeNode,
              collisionGrid,
              PLAYER_RADIUS - 0.08,
            )
          ) {
            isNodeAccessible = false;
          }
        } else if (isClimbNode && heightDiffUp > MAX_SCALABLE_HEIGHT) {
          isNodeAccessible = false;
        }
      }

      // Real-time Frontal Wall Collision Detection (clamped short of activeNode so corner turns don't probe behind the turn)
      if (
        isNodeAccessible &&
        ai.isGrounded.current &&
        !isLadderNode &&
        !isJumpNode &&
        distXZ > 0.6
      ) {
        scratchDir.set(activeNode.x - ai.pos.current.x, 0, activeNode.z - ai.pos.current.z);
        if (scratchDir.lengthSq() > 0.01) {
          scratchDir.normalize();
          const probeDist = Math.min(PLAYER_RADIUS + 0.35, Math.max(0.25, distXZ - 0.2));
          const probeX = ai.pos.current.x + scratchDir.x * probeDist;
          const probeZ = ai.pos.current.z + scratchDir.z * probeDist;
          const isWallAhead = isPositionBlocked(
            probeX,
            ai.pos.current.y,
            probeZ,
            collisionGrid,
            PLAYER_RADIUS * 0.55,
          );

          if (isWallAhead) {
            const clampedProbeX = THREE.MathUtils.clamp(
              probeX,
              -aiHalfSize + 0.1,
              aiHalfSize - 0.1,
            );
            const clampedProbeZ = THREE.MathUtils.clamp(
              probeZ,
              -aiHalfSize + 0.1,
              aiHalfSize - 0.1,
            );
            const obstacleTopH = getTerrainHeight(
              clampedProbeX,
              clampedProbeZ,
              ai.pos.current.y,
              collisionGrid,
              bGrid,
              wGrid,
              worldSize,
              100.0,
            );
            const isShoreBank = isAiInOrOnWater && obstacleTopH <= 0.5;
            const wallH = obstacleTopH - ai.pos.current.y;
            const canClimbObstacle =
              wallH <= MAX_SCALABLE_HEIGHT &&
              wallH > CLIMB_THRESHOLD &&
              (isClimbNode || heightDiffUp > CLIMB_THRESHOLD);
            if (!isShoreBank && !canClimbObstacle && wallH > CLIMB_THRESHOLD) {
              isNodeAccessible = false;
            }
          }
        }
      }

      if (!isNodeAccessible) {
        if (activeNode.id) {
          ai.avoidNodeIds.current.add(activeNode.id);
        }
        ai.path.current = [];
        ai.pathIndex.current = 0;
        ai.pathRecalcTimer.current = 999;
        if (isHiderInActiveThreat) {
          computeEmergencyFleeDirection(
            ai.pos.current,
            playerPos,
            human.smoothedMoveDir,
            collisionGrid,
            wGrid,
            worldSize,
            aiInput.moveDir,
          );
          aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
          human.smoothedMoveDir.copy(aiInput.moveDir);
        } else {
          aiInput.moveDir.set(0, 0, 0);
        }
      } else {
        // Lookahead stamina budgeting & human sprint pacing with hysteresis (prevents 1-frame run/walk flicker)
        let upcomingJumpStaminaNeeded = 0;
        let upcomingClimbStaminaNeeded = 0;

        const lookaheadLimit = Math.min(ai.path.current.length, ai.pathIndex.current + 4);
        for (let i = ai.pathIndex.current; i < lookaheadLimit; i++) {
          const node = ai.path.current[i];
          const pNode = i > 0 ? ai.path.current[i - 1] : null;
          if (node.edgeType === 'jump') {
            const jDist = pNode ? Math.hypot(node.x - pNode.x, node.z - pNode.z) : 4.0;
            const jHeight = pNode ? node.y - pNode.y : 0;
            const jumpBudget =
              STAMINA_JUMP_COST + (jDist > 3.0 ? 15.0 : 8.0) + (jHeight > 0 ? 12.0 : 5.0) + 5.0;
            upcomingJumpStaminaNeeded = Math.max(upcomingJumpStaminaNeeded, jumpBudget);
          } else if (node.edgeType === 'climb') {
            const cHeight = Math.max(1.0, pNode ? node.y - pNode.y : node.y - ai.pos.current.y);
            const climbBudget = (cHeight / CLIMB_SPEED) * STAMINA_CLIMB_COST + 18.0;
            upcomingClimbStaminaNeeded = Math.max(upcomingClimbStaminaNeeded, climbBudget);
          } else if (node.edgeType === 'ladder' || node.id?.includes('ladder')) {
            const lHeight = pNode ? Math.abs(node.y - pNode.y) : 4.0;
            const ladderBudget = (lHeight / CLIMB_SPEED) * STAMINA_LADDER_CLIMB_COST + 5.0;
            upcomingClimbStaminaNeeded = Math.max(upcomingClimbStaminaNeeded, ladderBudget);
          }
        }

        const totalUpcomingStaminaNeeded = Math.max(
          upcomingJumpStaminaNeeded,
          upcomingClimbStaminaNeeded,
        );
        const isUrgent = isAISeeker
          ? aiHasVisualContact ||
            aiHasHeardNoise ||
            (ai.hasLastKnownPlayerPos.current && ai.searchTimer.current < 4.5)
          : aiHasVisualContact ||
            playerMovingTowardsAi ||
            status === GameStatus.PREP ||
            (ai.fleeTimer.current < 3.0 && distToPlayer < 22.0);

        const isHiderUnderCloseChase =
          mode === GameMode.HIDE_AND_SEEK &&
          !isAISeeker &&
          !ai.isCustomDestination.current &&
          (aiHasVisualContact || playerMovingTowardsAi) &&
          distToPlayer < 16.0;

        const isHiderSneaking =
          mode === GameMode.HIDE_AND_SEEK &&
          !isAISeeker &&
          status === GameStatus.PLAYING &&
          !aiHasVisualContact &&
          !playerMovingTowardsAi &&
          !isAiInOrOnWater &&
          distToPlayer < 16.0;

        const restLowCutoff = isUrgent
          ? clampedAssist > 0
            ? Math.max(0, 12.0 * (1 - clampedAssist))
            : 12.0
          : 35.0;
        const restResumeCutoff = isUrgent ? 32.0 + clampedAssist * 18.0 : 68.0;
        if (ai.stamina.current <= restLowCutoff) {
          human.isRestingSprint = true;
        } else if (ai.stamina.current >= restResumeCutoff) {
          human.isRestingSprint = false;
        }

        const conserveThreshold =
          totalUpcomingStaminaNeeded + (human.isRestingSprint ? 18.0 : 10.0);
        const shouldConserveStamina =
          totalUpcomingStaminaNeeded > 0 && ai.stamina.current < conserveThreshold;
        if (shouldConserveStamina) {
          human.isRestingSprint = true;
        }
        const isLowStamina = human.isRestingSprint || shouldConserveStamina;
        if (ai.stamina.current <= STAMINA_EXHAUSTION_THRESHOLD) {
          ai.isExhausted.current = true;
        } else if (ai.stamina.current >= STAMINA_EXHAUSTION_RECOVERY_THRESHOLD) {
          ai.isExhausted.current = false;
        }

        let useDirectSteering = false;
        let isTightCorridor = false;

        if (
          activeLadderZone &&
          (activeNode.edgeType === 'ladder' || activeNode.id?.includes('ladder'))
        ) {
          useDirectSteering = true;
          const zone = activeLadderZone;
          const distToRail = Math.hypot(
            ai.pos.current.x - zone.railX,
            ai.pos.current.z - zone.railZ,
          );
          const insideZoneXZ =
            ai.pos.current.x >= zone.minX &&
            ai.pos.current.x <= zone.maxX &&
            ai.pos.current.z >= zone.minZ &&
            ai.pos.current.z <= zone.maxZ;
          const forwardX = Math.sin(zone.faceAngle);
          const forwardZ = Math.cos(zone.faceAngle);

          // Update whiskers forward toward ladder
          updateWhiskerSensors(ai, forwardX, forwardZ, collisionGrid, wGrid, worldSize, false);

          const isGoingDown =
            activeNode.y < ai.pos.current.y - 0.5 ||
            (!!activeNode.id?.includes('ladder_top') &&
              (!!nextWalkNode?.id?.includes('ladder_foot') ||
                (!!nextWalkNode && nextWalkNode.y < activeNode.y - 0.5))) ||
            (!!prevNode?.id?.includes('top') && !!activeNode.id?.includes('foot'));

          const isGoingUp =
            !isGoingDown &&
            (activeNode.y > ai.pos.current.y + 0.5 ||
              (!!activeNode.id?.includes('ladder_foot') &&
                (!!nextWalkNode?.id?.includes('ladder_top') ||
                  (!!nextWalkNode && nextWalkNode.y > activeNode.y + 0.5))) ||
              (!!prevNode?.id?.includes('foot') && !!activeNode.id?.includes('top')));

          if (activeNode.id?.includes('ladder_ground')) {
            human.isRestingLadder = false;
            scratchDir.set(activeNode.x - ai.pos.current.x, 0, activeNode.z - ai.pos.current.z);
            if (scratchDir.lengthSq() > 0.01) {
              scratchDir.normalize();
              aiInput.moveDir.copy(scratchDir);
              aiInput.run = false;
            }
            if (distXZ < 0.65 && distY < 1.2) {
              ai.pathIndex.current++;
            }
          } else if (activeNode.id?.includes('ladder_roof')) {
            human.isRestingLadder = false;
            scratchDir.set(activeNode.x - ai.pos.current.x, 0, activeNode.z - ai.pos.current.z);
            if (scratchDir.lengthSq() > 0.01) {
              scratchDir.normalize();
              aiInput.moveDir.copy(scratchDir);
              aiInput.run = !isLowStamina && !isHiderSneaking && distXZ > 1.2;
            }
            if (distXZ < 0.65 && distY < 1.2) {
              ai.pathIndex.current++;
            }
          } else if (isGoingUp) {
            const climbHeight = Math.max(1.0, zone.maxY - zone.minY);
            const baseStaminaNeeded = (climbHeight / CLIMB_SPEED) * STAMINA_LADDER_CLIMB_COST + 5.0;
            const requiredStamina = Math.min(100.0, Math.max(15.0, baseStaminaNeeded));

            if (activeNode.id?.includes('ladder_foot')) {
              human.isRestingLadder = false;
              scratchDir.set(zone.railX - ai.pos.current.x, 0, zone.railZ - ai.pos.current.z);
              if (distToRail > 0.35 && scratchDir.lengthSq() > 0.01) {
                scratchDir.normalize();
                aiInput.moveDir.copy(scratchDir);
                aiInput.run = false;
              }

              if (distToRail < 0.65 || insideZoneXZ) {
                if (ai.stamina.current < requiredStamina && ai.isGrounded.current) {
                  if (isHiderUnderCloseChase) {
                    // Never freeze at a ladder base while Seeker is right behind: reroute to a ground escape
                    if (activeNode.id) ai.avoidNodeIds.current.add(activeNode.id);
                    const groundSpot = navGraph.evaluateHidingSpots(
                      playerPos,
                      ai.pos.current,
                      collisionGrid,
                      playerVel,
                      0,
                    );
                    if (groundSpot) {
                      ai.hidingSpot.current.set(groundSpot.x, groundSpot.y, groundSpot.z);
                    }
                    ai.path.current = [];
                    ai.pathIndex.current = 0;
                    ai.pathRecalcTimer.current = 999;
                    computeEmergencyFleeDirection(
                      ai.pos.current,
                      playerPos,
                      human.smoothedMoveDir,
                      collisionGrid,
                      wGrid,
                      worldSize,
                      aiInput.moveDir,
                    );
                    aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
                    human.smoothedMoveDir.copy(aiInput.moveDir);
                  } else {
                    aiInput.moveDir.set(0, 0, 0);
                    aiInput.run = false;
                    aiInput.grabLadder = false;
                    aiInput.ladderUp = false;
                    ai.stuckTimer.current = 0;
                    ai.longStuckTimer.current = 0;
                    isWaitingForStamina = true;
                  }
                } else {
                  aiInput.grabLadder = true;
                  aiInput.ladderUp = true;
                  aiInput.ladderDown = false;
                  ai.pathIndex.current++;
                }
              }
            } else {
              const isNearTop = ai.pos.current.y >= zone.maxY - 0.8;
              const remainingH = Math.max(0.5, zone.maxY - ai.pos.current.y);
              const resumeLadderStamina = Math.min(
                28.0,
                (remainingH / CLIMB_SPEED) * STAMINA_LADDER_CLIMB_COST + 6.0,
              );
              if (
                ai.stamina.current <= 0 ||
                (ai.stamina.current < 6.0 && !ai.isGrounded.current && !isNearTop)
              ) {
                human.isRestingLadder = true;
              } else if (ai.stamina.current >= resumeLadderStamina || isNearTop) {
                human.isRestingLadder = false;
              }

              if (human.isRestingLadder && !isNearTop) {
                aiInput.grabLadder = true;
                aiInput.ladderUp = false;
                aiInput.ladderDown = false;
                aiInput.moveDir.set(0, 0, 0);
                isWaitingForStamina = true;
              } else {
                aiInput.grabLadder = true;
                aiInput.ladderUp = true;
                aiInput.ladderDown = false;
                // If not yet attached and off-center from rail, guide into ladder rail instead of pushing into adjacent wall
                if (
                  !ai.ladderState.current.isClimbing &&
                  !ai.ladderState.current.isLadderMounting &&
                  distToRail > 0.45
                ) {
                  scratchDir.set(zone.railX - ai.pos.current.x, 0, zone.railZ - ai.pos.current.z);
                  if (scratchDir.lengthSq() > 0.01) {
                    aiInput.moveDir.copy(scratchDir.normalize());
                  }
                } else {
                  aiInput.moveDir.set(forwardX, 0, forwardZ).normalize();
                }
              }

              if (
                (ai.pos.current.y >= zone.maxY - 0.35 && ai.isGrounded.current) ||
                ai.pos.current.y >= zone.maxY + 0.05
              ) {
                human.isRestingLadder = false;
                aiInput.grabLadder = false;
                aiInput.ladderUp = false;
                ai.pathIndex.current++;
              }
            }
          } else if (isGoingDown) {
            human.isRestingLadder = false;
            const ambushLadderIdx = resolveLadderIndex(zone, activeNode.id);
            if (isHiderNow && ambushLadderIdx >= 0 && isSeekerWaitingBelow(zone)) {
              aiInput.grabLadder = false;
              aiInput.ladderDown = false;
              aiInput.ladderUp = false;
              if (isOnLadderNow) {
                human.ladderRetreatZoneIndex = ambushLadderIdx;
                markLadderRetreatAvoid(ambushLadderIdx);
                aiInput.grabLadder = true;
                aiInput.ladderUp = true;
                aiInput.ladderDown = false;
                aiInput.moveDir.set(forwardX, 0, forwardZ).normalize();
              } else if (
                activeNode.id?.includes('ladder_top') ||
                ai.pos.current.y >= zone.maxY - 0.6
              ) {
                replanAfterLadderRetreat(zone, ambushLadderIdx);
              }
            } else if (activeNode.id?.includes('ladder_top')) {
              scratchDir.set(zone.railX - ai.pos.current.x, 0, zone.railZ - ai.pos.current.z);
              if (scratchDir.lengthSq() > 0.01) {
                scratchDir.normalize();
                aiInput.moveDir.copy(scratchDir);
                aiInput.run = false;
              }
              if (distToRail < 0.85) {
                aiInput.grabLadder = true;
                aiInput.ladderDown = true;
                aiInput.ladderUp = false;
                ai.pathIndex.current++;
              }
            } else {
              aiInput.grabLadder = true;
              aiInput.ladderDown = true;
              aiInput.ladderUp = false;
              if (distToRail > 0.35) {
                scratchDir.set(zone.railX - ai.pos.current.x, 0, zone.railZ - ai.pos.current.z);
                if (scratchDir.lengthSq() > 0.01) {
                  scratchDir.normalize();
                  aiInput.moveDir.copy(scratchDir);
                }
              } else {
                aiInput.moveDir.set(0, 0, 0);
              }

              if (
                (ai.pos.current.y <= zone.minY + 0.3 && ai.isGrounded.current) ||
                ai.pos.current.y <= zone.minY
              ) {
                aiInput.grabLadder = false;
                aiInput.ladderDown = false;
                ai.pathIndex.current++;
              }
            }
          } else {
            human.isRestingLadder = false;
            scratchDir.set(activeNode.x - ai.pos.current.x, 0, activeNode.z - ai.pos.current.z);
            if (scratchDir.lengthSq() > 0.01) {
              scratchDir.normalize();
              aiInput.moveDir.copy(scratchDir);
            }
            if (distXZ < 0.65 && distY < 1.2) {
              ai.pathIndex.current++;
            }
          }
        } else {
          human.isRestingLadder = false;
          // Standard node movement (walk, jump, climb, drop)
          scratchDir.set(activeNode.x - ai.pos.current.x, 0, activeNode.z - ai.pos.current.z);
          const isWaterBankExit = isAiInOrOnWater && activeNode.y > -0.5 && activeNode.y <= 0.5;
          const isDropping =
            activeNode.edgeType === 'drop' || activeNode.y < ai.pos.current.y - 1.2;
          const isScalableHeight =
            !isWaterBankExit &&
            !isAiInOrOnWater &&
            heightDiffUp > CLIMB_THRESHOLD &&
            heightDiffUp <= MAX_SCALABLE_HEIGHT;
          const isScalableClimb =
            !isWaterBankExit &&
            !isAiInOrOnWater &&
            (isClimbNode || (!isDropping && isScalableHeight));
          const isElevatedGapWalk =
            ai.pos.current.y > CLIMB_THRESHOLD && activeNode.y > CLIMB_THRESHOLD;
          const isJumping =
            activeNode.edgeType === 'jump' ||
            (isElevatedGapWalk &&
              !isDropping &&
              !isScalableClimb &&
              activeNode.y >= ai.pos.current.y - 1.2 &&
              distXZ > 1.8 &&
              !navGraph.isDirectWalkable(
                ai.pos.current,
                activeNode,
                collisionGrid,
                PLAYER_RADIUS - 0.05,
              ));

          if (
            isJumping ||
            isScalableClimb ||
            isWaterBankExit ||
            !ai.isGrounded.current ||
            ai.lateralDetourTimer.current > 0 ||
            (isAISeeker && aiHasVisualContact && distToPlayer < 3.5)
          ) {
            useDirectSteering = true;
          }

          const overshotJumpOrDrop =
            (isJumping || isDropping) &&
            prevNode !== null &&
            distXZ < 2.2 &&
            (ai.pos.current.x - activeNode.x) * (activeNode.x - prevNode.x) +
              (ai.pos.current.z - activeNode.z) * (activeNode.z - prevNode.z) >
              0;
          if ((isJumping || isDropping) && (distXZ < 0.35 || overshotJumpOrDrop) && nextWalkNode) {
            const toNxtX = nextWalkNode.x - ai.pos.current.x;
            const toNxtZ = nextWalkNode.z - ai.pos.current.z;
            if (toNxtX * toNxtX + toNxtZ * toNxtZ > 0.01) {
              scratchDir.set(toNxtX, 0, toNxtZ);
            }
          }

          if (scratchDir.lengthSq() > 0.0004) {
            scratchDir.normalize();

            // Corner anticipation: smoothly curve toward nextNode only once direct path to nextNode is clear
            if (
              !isDropping &&
              !isJumping &&
              !isScalableClimb &&
              !isWaterBankExit &&
              !isAiInOrOnWater &&
              ai.isGrounded.current &&
              activeNode.edgeType === 'walk' &&
              nextWalkNode &&
              nextWalkNode.edgeType === 'walk' &&
              !nextWalkNode.id?.includes('ladder') &&
              Math.abs(nextWalkNode.y - activeNode.y) <= 0.45 &&
              distXZ < 2.1 &&
              distXZ > 0.15 &&
              navGraph.isDirectWalkable(
                ai.pos.current,
                nextWalkNode,
                collisionGrid,
                PLAYER_RADIUS,
              ) &&
              (!avoidThreat ||
                NavigationGraph.isSegmentSafeFromThreat(
                  ai.pos.current.x,
                  ai.pos.current.z,
                  nextWalkNode.x,
                  nextWalkNode.z,
                  avoidThreat,
                ))
            ) {
              const toNextX = nextWalkNode.x - ai.pos.current.x;
              const toNextZ = nextWalkNode.z - ai.pos.current.z;
              const toNextLen = Math.hypot(toNextX, toNextZ);
              if (toNextLen > 0.1) {
                const blend = THREE.MathUtils.clamp((2.1 - distXZ) / 1.7, 0, 1) * 0.5;
                scratchDir.x += (toNextX / toNextLen - scratchDir.x) * blend;
                scratchDir.z += (toNextZ / toNextLen - scratchDir.z) * blend;
                if (scratchDir.lengthSq() > 0.0004) scratchDir.normalize();
              }
            }

            // Never use water-avoidance whiskers while already in/on water or heading into water
            const checkWaterWhisker =
              !isJumping &&
              !isDropping &&
              !isAiInOrOnWater &&
              activeNode.y > -0.35 &&
              ai.isGrounded.current &&
              activeNode.edgeType === 'walk';
            const whiskers = updateWhiskerSensors(
              ai,
              scratchDir.x,
              scratchDir.z,
              collisionGrid,
              wGrid,
              worldSize,
              checkWaterWhisker,
            );

            // Apply smoothed whisker-based steering & wall clearance during flat dry walking
            if (
              !isDropping &&
              !isJumping &&
              !isScalableClimb &&
              !isWaterBankExit &&
              !isAiInOrOnWater &&
              ai.isGrounded.current &&
              activeNode.edgeType === 'walk' &&
              Math.abs(activeNode.y - ai.pos.current.y) <= 0.5
            ) {
              // 1. Short-range whisker deflection & narrow-corridor bilateral centering
              const perpX = -scratchDir.z;
              const perpZ = scratchDir.x;
              let rawSteerLateral = 0;

              if (whiskers.left && !whiskers.right) {
                rawSteerLateral -= (1.0 - whiskers.left.dist / ai.whiskerSideLen.current) * 0.6;
              } else if (whiskers.right && !whiskers.left) {
                rawSteerLateral += (1.0 - whiskers.right.dist / ai.whiskerSideLen.current) * 0.6;
              } else if (whiskers.left && whiskers.right) {
                isTightCorridor = true;
                // Both side whiskers hit inside a narrow corridor: center smoothly between both walls
                const diff = (whiskers.left.dist - whiskers.right.dist) / ai.whiskerSideLen.current;
                if (Math.abs(diff) > 0.04) {
                  rawSteerLateral += diff * 0.55;
                }
              }

              if (
                Math.abs(rawSteerLateral) < 0.05 &&
                whiskers.center &&
                whiskers.center.dist < 1.3 &&
                distXZ > 1.2
              ) {
                const leftScore = whiskers.left
                  ? whiskers.left.dist
                  : ai.whiskerSideLen.current + 1.0;
                const rightScore = whiskers.right
                  ? whiskers.right.dist
                  : ai.whiskerSideLen.current + 1.0;
                rawSteerLateral += leftScore >= rightScore ? 0.5 : -0.5;
              }

              // Smooth whisker lateral steering to prevent 1-frame wall-edge jitter
              const whiskerAlpha = Math.min(1.0, dt * 14.0);
              human.smoothedWhiskerSteer +=
                (rawSteerLateral - human.smoothedWhiskerSteer) * whiskerAlpha;

              // 2. Micro-stuck lateral maneuver (0.75s - 1.6s)
              if (ai.stuckTimer.current > 0.75 && ai.lateralDetourTimer.current <= 0) {
                const leftFree =
                  !whiskers.left || (whiskers.right && whiskers.left.dist > whiskers.right.dist);
                const sideSign = leftFree ? 1 : -1;
                ai.lateralDetourDir.current.set(perpX * sideSign, 0, perpZ * sideSign).normalize();
                ai.lateralDetourTimer.current = 0.45;
              }

              if (ai.lateralDetourTimer.current > 0) {
                scratchDir.addScaledVector(ai.lateralDetourDir.current, 0.7).normalize();
              } else if (Math.abs(human.smoothedWhiskerSteer) > 0.015) {
                scratchDir.x += perpX * human.smoothedWhiskerSteer;
                scratchDir.z += perpZ * human.smoothedWhiskerSteer;
                if (scratchDir.lengthSq() > 0.0004) scratchDir.normalize();
              }

              // 3. Balanced wall & world-border repulsion so character cylinder stays centered in narrow corridors
              const safeDist = PLAYER_RADIUS + 0.25;
              const safeDistSq = safeDist * safeDist;
              const nearbyBoxCount = collisionGrid.queryInto(
                ai.pos.current.x,
                ai.pos.current.z,
                safeDist + 0.2,
                scratchWallBoxes,
              );
              let maxPushPosX = 0;
              let maxPushNegX = 0;
              let maxPushPosZ = 0;
              let maxPushNegZ = 0;
              for (let i = 0; i < nearbyBoxCount; i++) {
                const box = scratchWallBoxes[i];
                if (
                  ai.pos.current.y + 0.1 < box.maxY &&
                  ai.pos.current.y + PLAYER_HEIGHT - 0.1 > box.minY
                ) {
                  const closeX = Math.max(box.minX, Math.min(ai.pos.current.x, box.maxX));
                  const closeZ = Math.max(box.minZ, Math.min(ai.pos.current.z, box.maxZ));
                  const dx = ai.pos.current.x - closeX;
                  const dz = ai.pos.current.z - closeZ;
                  const dSq = dx * dx + dz * dz;
                  if (dSq < safeDistSq && dSq > 0.0001) {
                    const d = Math.sqrt(dSq);
                    const pushMag = (safeDist - d) / safeDist;
                    const px = (dx / d) * pushMag;
                    const pz = (dz / d) * pushMag;
                    if (px > maxPushPosX) maxPushPosX = px;
                    else if (-px > maxPushNegX) maxPushNegX = -px;
                    if (pz > maxPushPosZ) maxPushPosZ = pz;
                    else if (-pz > maxPushNegZ) maxPushNegZ = -pz;
                  }
                }
              }

              // Include world border planes so 2-wide corridors along the map edge also center cleanly
              const dLeftBorder = ai.pos.current.x + aiHalfSize;
              if (dLeftBorder < safeDist) {
                const p = (safeDist - dLeftBorder) / safeDist;
                if (p > maxPushPosX) maxPushPosX = p;
              }
              const dRightBorder = aiHalfSize - ai.pos.current.x;
              if (dRightBorder < safeDist) {
                const p = (safeDist - dRightBorder) / safeDist;
                if (p > maxPushNegX) maxPushNegX = p;
              }
              const dNorthBorder = ai.pos.current.z + aiHalfSize;
              if (dNorthBorder < safeDist) {
                const p = (safeDist - dNorthBorder) / safeDist;
                if (p > maxPushPosZ) maxPushPosZ = p;
              }
              const dSouthBorder = aiHalfSize - ai.pos.current.z;
              if (dSouthBorder < safeDist) {
                const p = (safeDist - dSouthBorder) / safeDist;
                if (p > maxPushNegZ) maxPushNegZ = p;
              }

              const wallPushX = maxPushPosX - maxPushNegX;
              const wallPushZ = maxPushPosZ - maxPushNegZ;
              if (Math.abs(wallPushX) > 0.01 || Math.abs(wallPushZ) > 0.01) {
                const perpDot = wallPushX * perpX + wallPushZ * perpZ;
                const lateralCorrection = THREE.MathUtils.clamp(perpDot * 0.55, -0.65, 0.65);
                scratchDir.x += perpX * lateralCorrection;
                scratchDir.z += perpZ * lateralCorrection;
                if (scratchDir.lengthSq() > 0.0004) scratchDir.normalize();
              }
            } else {
              human.smoothedWhiskerSteer *= Math.max(0, 1 - dt * 12);
            }

            const activeSearchSpot = isAISeeker ? activeSearchSpots.get(ai) : undefined;
            const isSearchingWheatSpot =
              Boolean(wheatCells && wheatCells.size > 0) &&
              isAISeeker &&
              !aiHasVisualContact &&
              !aiHasHeardNoise &&
              ai.pos.current.y < 0.8 &&
              (wheatCells!.has(aiGx * worldSize + aiGz) ||
                (activeSearchSpot !== undefined &&
                  Math.hypot(
                    activeSearchSpot.x - ai.pos.current.x,
                    activeSearchSpot.z - ai.pos.current.z,
                  ) < 8.5 &&
                  wheatCells!.has(
                    worldToIndex(activeSearchSpot.x, aiHalfSize, worldSize) * worldSize +
                      worldToIndex(activeSearchSpot.z, aiHalfSize, worldSize),
                  )));

            aiInput.moveDir.copy(scratchDir);
            if (isWaterBankExit) {
              aiInput.run = ai.stamina.current > 18.0 && !ai.isExhausted.current;
            } else if (isHiderSneaking || isSearchingWheatSpot) {
              aiInput.run = false;
            } else if (isAISeeker && aiHasVisualContact && distToPlayer < 5.5) {
              aiInput.run = !ai.isExhausted.current;
            } else {
              aiInput.run =
                !shouldConserveStamina && !isLowStamina && !ai.isExhausted.current;
            }
          } else if (isHiderInActiveThreat) {
            // Directly over a jump/drop landing node while fleeing: carry escape momentum forward
            computeEmergencyFleeDirection(
              ai.pos.current,
              playerPos,
              human.smoothedMoveDir,
              collisionGrid,
              wGrid,
              worldSize,
              scratchDir,
            );
            aiInput.moveDir.copy(scratchDir);
            aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
          }

          if (isDropping) {
            aiInput.run =
              !shouldConserveStamina &&
              !isLowStamina &&
              !isHiderSneaking &&
              (isUrgent || distXZ > 1.8);
            aiInput.moveDir.copy(scratchDir);
            aiInput.climb = false;
            aiInput.grabLadder = false;
            aiInput.attemptRoll = true;
          } else if (isJumping) {
            if (ai.isGrounded.current) {
              const checkGapDistNear = 0.38;
              const checkGapDistFar = 0.85;
              const checkGapDistWait = 1.05;
              const terrainAhead1 = getTerrainHeight(
                ai.pos.current.x + scratchDir.x * checkGapDistNear,
                ai.pos.current.z + scratchDir.z * checkGapDistNear,
                ai.pos.current.y,
                collisionGrid,
                bGrid,
                wGrid,
                worldSize,
              );
              const terrainAhead2 = getTerrainHeight(
                ai.pos.current.x + scratchDir.x * checkGapDistFar,
                ai.pos.current.z + scratchDir.z * checkGapDistFar,
                ai.pos.current.y,
                collisionGrid,
                bGrid,
                wGrid,
                worldSize,
              );
              const terrainAheadWait = getTerrainHeight(
                ai.pos.current.x + scratchDir.x * checkGapDistWait,
                ai.pos.current.z + scratchDir.z * checkGapDistWait,
                ai.pos.current.y,
                collisionGrid,
                bGrid,
                wGrid,
                worldSize,
              );

              const gapThresholdY = ai.pos.current.y - 1.0;
              const isAtLedgeOrWater =
                (terrainAhead1 < gapThresholdY || terrainAhead1 === -Infinity) &&
                (terrainAhead2 < gapThresholdY || terrainAhead2 === -Infinity);
              const isNearLedgeForWait =
                isAtLedgeOrWater ||
                terrainAhead2 < gapThresholdY ||
                terrainAhead2 === -Infinity ||
                terrainAheadWait < gapThresholdY ||
                terrainAheadWait === -Infinity;

              const requiredJumpStamina =
                isHiderUnderCloseChase && distXZ <= 4.8 && heightDiffUp <= 0.45
                  ? STAMINA_JUMP_COST
                  : distXZ > 4.0 || heightDiffUp > 0.2
                    ? 24.0
                    : 16.0;
              if (ai.stamina.current < requiredJumpStamina && distXZ > 1.8) {
                if (isNearLedgeForWait) {
                  if (isHiderUnderCloseChase) {
                    // Never freeze at a jump ledge while Seeker is right behind: reroute to a ground escape immediately
                    if (activeNode.id) ai.avoidNodeIds.current.add(activeNode.id);
                    const groundSpot = navGraph.evaluateHidingSpots(
                      playerPos,
                      ai.pos.current,
                      collisionGrid,
                      playerVel,
                      0,
                    );
                    if (groundSpot) {
                      ai.hidingSpot.current.set(groundSpot.x, groundSpot.y, groundSpot.z);
                    }
                    ai.path.current = [];
                    ai.pathIndex.current = 0;
                    ai.pathRecalcTimer.current = 999;
                    computeEmergencyFleeDirection(
                      ai.pos.current,
                      playerPos,
                      human.smoothedMoveDir,
                      collisionGrid,
                      wGrid,
                      worldSize,
                      aiInput.moveDir,
                    );
                    aiInput.run = false;
                    aiInput.jump = false;
                    aiInput.climb = false;
                    human.smoothedMoveDir.copy(aiInput.moveDir);
                  } else {
                    // Only pause right before the drop to finish catching breath, never far back on the roof
                    aiInput.moveDir.set(0, 0, 0);
                    aiInput.run = false;
                    aiInput.jump = false;
                    aiInput.climb = false;
                    ai.stuckTimer.current = 0;
                    ai.longStuckTimer.current = 0;
                    isWaitingForStamina = true;
                  }
                } else {
                  // Jog smoothly toward the ledge while recovering stamina
                  aiInput.moveDir.copy(scratchDir);
                  aiInput.run = false;
                  aiInput.jump = false;
                  aiInput.climb = false;
                }
              } else {
                aiInput.run = true;
                aiInput.climb = ai.stamina.current > 0;
                aiInput.moveDir.copy(scratchDir);

                // Pulse jump cleanly when reaching the exact ledge/water edge
                const isMovingForward = aiInput.moveDir.lengthSq() > 0.1;
                if (isAtLedgeOrWater && isMovingForward) {
                  if (human.ledgeWait <= 0) {
                    if (clampedAssist > 0 && Math.random() < clampedAssist * 0.45) {
                      if (Math.random() < 0.5) {
                        human.jumpBotch = 'late';
                        human.ledgeWaitTarget = 0.16 + Math.random() * 0.12;
                      } else {
                        human.jumpBotch = 'short';
                        human.ledgeWaitTarget = 0;
                      }
                    } else {
                      human.jumpBotch = 'none';
                      human.ledgeWaitTarget = 0;
                    }
                  }
                  human.ledgeWait += dt;
                  if (human.ledgeWait >= human.ledgeWaitTarget) {
                    aiInput.jump = !ai.jumpPressedPrev.current;
                  }
                } else {
                  human.ledgeWait = 0;
                  human.jumpBotch = 'none';
                }
              }
            } else {
              // Airborne across gap: hold jump while rising so variable-jump gravity stays 1x,
              // and trigger Coyote jump if just stepped off the ledge (unless the jump was mistimed)
              aiInput.run = true;
              aiInput.climb = ai.stamina.current > 0;
              if (human.jumpBotch === 'late') {
                aiInput.jump = ai.vel.current.y > 0;
              } else if (human.jumpBotch === 'short') {
                aiInput.jump = ai.vel.current.y > 10.5;
              } else {
                aiInput.jump =
                  ai.vel.current.y > 0 || (ai.vel.current.y > -4.0 && !ai.jumpPressedPrev.current);
              }
              aiInput.attemptRoll = true;
              aiInput.moveDir.copy(scratchDir);
            }
          } else if (
            isScalableClimb ||
            (!isDropping &&
              !isJumping &&
              !isWaterBankExit &&
              !isAiInOrOnWater &&
              !ai.isGrounded.current &&
              activeNode.y > ai.pos.current.y - 0.4 &&
              heightDiffUp <= MAX_SCALABLE_HEIGHT &&
              distXZ < 8.0)
          ) {
            const wallClimbHeight = Math.max(1.0, activeNode.y - ai.pos.current.y);
            const requiredStamina = Math.min(
              100.0,
              (wallClimbHeight / CLIMB_SPEED) * STAMINA_CLIMB_COST + 18.0,
            );
            const isNearWall =
              distXZ <= 2.2 ||
              isPositionBlocked(
                ai.pos.current.x + scratchDir.x * (PLAYER_RADIUS + 0.45),
                ai.pos.current.y,
                ai.pos.current.z + scratchDir.z * (PLAYER_RADIUS + 0.45),
                collisionGrid,
                PLAYER_RADIUS * 0.7,
              );

            if (!isNearWall) {
              // Approaching wall from distance: walk smoothly to preserve/recover stamina without jumping
              aiInput.moveDir.copy(scratchDir);
              aiInput.run = !isLowStamina && !shouldConserveStamina && !isHiderSneaking;
              aiInput.climb = ai.stamina.current >= requiredStamina;
              aiInput.jump = false;
            } else if (
              ai.isGrounded.current &&
              !ai.ladderState.current.isWallClimbing &&
              ai.stamina.current < requiredStamina
            ) {
              if (isHiderUnderCloseChase) {
                // Never freeze at a wall base while Seeker is right behind: keep moving on a ground escape route
                if (activeNode.id) ai.avoidNodeIds.current.add(activeNode.id);
                const groundSpot = navGraph.evaluateHidingSpots(
                  playerPos,
                  ai.pos.current,
                  collisionGrid,
                  playerVel,
                  0,
                );
                if (groundSpot) {
                  ai.hidingSpot.current.set(groundSpot.x, groundSpot.y, groundSpot.z);
                }
                ai.path.current = [];
                ai.pathIndex.current = 0;
                ai.pathRecalcTimer.current = 999;
                computeEmergencyFleeDirection(
                  ai.pos.current,
                  playerPos,
                  human.smoothedMoveDir,
                  collisionGrid,
                  wGrid,
                  worldSize,
                  aiInput.moveDir,
                );
                aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
                aiInput.climb = false;
                aiInput.jump = false;
                human.smoothedMoveDir.copy(aiInput.moveDir);
              } else {
                // At wall base on ground without enough stamina: wait until fully recovered
                aiInput.moveDir.set(0, 0, 0);
                aiInput.run = false;
                aiInput.climb = false;
                aiInput.jump = false;
                ai.stuckTimer.current = 0;
                ai.longStuckTimer.current = 0;
                isWaitingForStamina = true;
              }
            } else {
              // Ready or already climbing wall: push smoothly into wall with climb active and NO jumps
              aiInput.moveDir.copy(scratchDir);
              aiInput.climb = ai.stamina.current > 0;
              aiInput.run = false;
              aiInput.jump = false;
            }
          }

          // Smooth human analog-stick steering & natural turn/arrival throttling
          if (aiInput.moveDir.lengthSq() < 0.0004) {
            human.smoothedMoveDir.set(0, 0, 0);
          } else if (useDirectSteering || human.smoothedMoveDir.lengthSq() < 0.0004) {
            human.smoothedMoveDir.copy(aiInput.moveDir).normalize();
            aiInput.moveDir.copy(human.smoothedMoveDir);
          } else {
            const desiredAngle = Math.atan2(aiInput.moveDir.x, aiInput.moveDir.z);
            const currentAngle = Math.atan2(human.smoothedMoveDir.x, human.smoothedMoveDir.z);
            const angleDiff = Math.atan2(
              Math.sin(desiredAngle - currentAngle),
              Math.cos(desiredAngle - currentAngle),
            );
            const absDiff = Math.abs(angleDiff);
            if (isUrgent && absDiff > 1.75 && clampedAssist < 0.4) {
              // Real thumbstick reversal (>100°): cut directly across stick center so Hider never arcs forward toward Seeker
              human.smoothedMoveDir.copy(aiInput.moveDir).normalize();
              aiInput.moveDir.copy(human.smoothedMoveDir);
            } else {
              const baseTurnRate =
                isTightCorridor || (activeNode.isCorner && absDiff > 0.65)
                  ? 18.5
                  : isUrgent
                    ? 16.0
                    : 11.0;
              const turnRate =
                clampedAssist > 0
                  ? Math.max(6.5, baseTurnRate * (1 - clampedAssist * 0.45))
                  : baseTurnRate;
              const maxStep = turnRate * dt;
              const nextAngle = currentAngle + THREE.MathUtils.clamp(angleDiff, -maxStep, maxStep);
              human.smoothedMoveDir.set(Math.sin(nextAngle), 0, Math.cos(nextAngle));

              const minCornerEase = clampedAssist > 0 ? 0.74 - clampedAssist * 0.14 : 0.74;
              const cornerEase =
                absDiff > 0.45
                  ? THREE.MathUtils.clamp(
                      1.0 - (absDiff - 0.45) * (0.26 + clampedAssist * 0.12),
                      minCornerEase,
                      1.0,
                    )
                  : 1.0;
              const isFinalWalkNode =
                ai.pathIndex.current === ai.path.current.length - 1 &&
                activeNode.edgeType === 'walk' &&
                !isUrgent &&
                !ai.isCustomDestination.current;
              const arriveEase =
                isFinalWalkNode && distXZ < 1.8
                  ? THREE.MathUtils.clamp(0.58 + (distXZ / 1.8) * 0.42, 0.58, 1.0)
                  : 1.0;
              aiInput.moveDir
                .copy(human.smoothedMoveDir)
                .multiplyScalar(cornerEase * arriveEase);
            }
          }

          // Early lookahead corner-cutting advance
          let advancedEarly = false;
          if (nextWalkNode && !isAiInOrOnWater) {
            if (
              activeNode.edgeType === 'walk' &&
              nextWalkNode.edgeType === 'walk' &&
              !activeNode.isCorner &&
              !nextWalkNode.id?.includes('ladder') &&
              nextWalkNode.y > -0.35 &&
              Math.abs(ai.pos.current.y - nextWalkNode.y) <= 0.5 &&
              navGraph.isDirectWalkable(ai.pos.current, nextWalkNode, collisionGrid) &&
              (!avoidThreat ||
                NavigationGraph.isSegmentSafeFromThreat(
                  ai.pos.current.x,
                  ai.pos.current.z,
                  nextWalkNode.x,
                  nextWalkNode.z,
                  avoidThreat,
                ))
            ) {
              ai.pathIndex.current++;
              advancedEarly = true;
            }
          }

          // Waypoint arrival advancement
          if (!advancedEarly) {
            if (isJumping) {
              const distToPrev = prevNode
                ? Math.hypot(ai.pos.current.x - prevNode.x, ai.pos.current.z - prevNode.z)
                : 999;
              const hasSolidFloorUnderCenter =
                activeNode.y <= 0.5 ||
                collisionGrid.getHighestTopBelow(
                  ai.pos.current.x,
                  ai.pos.current.z,
                  activeNode.y + 0.6,
                ) >=
                  activeNode.y - 0.8;
              const hasCrossedToTargetRoof =
                ai.isGrounded.current &&
                Math.abs(ai.pos.current.y - activeNode.y) <= 1.0 &&
                hasSolidFloorUnderCenter &&
                (distXZ < 0.85 || (distToPrev > 2.2 && distXZ < 1.35));

              if (hasCrossedToTargetRoof) {
                ai.pathIndex.current++;
              }
            } else if (isDropping) {
              const isDropLanding = ai.isGrounded.current && ai.pos.current.y <= activeNode.y + 1.2;
              if ((distXZ < 1.0 && distY < 1.2) || (isDropLanding && distXZ < 1.8)) {
                ai.pathIndex.current++;
              }
            } else if (isClimbNode || (heightDiffUp > 0.2 && isScalableHeight)) {
              const isClimbLanding =
                ai.isGrounded.current && ai.pos.current.y >= activeNode.y - 0.45;
              if (isClimbLanding || (distXZ < 0.65 && distY < 0.45)) {
                ai.pathIndex.current++;
              }
            } else {
              const arriveThreshold =
                nextWalkNode?.edgeType === 'jump' ? 0.35 : activeNode.isCorner ? 0.45 : 0.75;
              if (distXZ < arriveThreshold && distY < 1.2) {
                const needsWalkClearanceCheck =
                  !isAiInOrOnWater &&
                  nextWalkNode !== null &&
                  nextWalkNode.edgeType === 'walk' &&
                  !nextWalkNode.id?.includes('ladder') &&
                  nextWalkNode.y > -0.35 &&
                  Math.abs(ai.pos.current.y - nextWalkNode.y) <= 0.45;
                const canAdvanceCorner =
                  distXZ < 0.25 ||
                  !needsWalkClearanceCheck ||
                  navGraph.isDirectWalkable(
                    ai.pos.current,
                    nextWalkNode,
                    collisionGrid,
                    PLAYER_RADIUS - 0.08,
                  );
                if (canAdvanceCorner) {
                  ai.pathIndex.current++;
                }
              }
            }
          }
        }
      }
    } else if (isHiderInActiveThreat && !isScanningLookAround) {
      // Seamless escape continuity when path is momentarily empty under chase: never freeze mid-run
      computeEmergencyFleeDirection(
        ai.pos.current,
        playerPos,
        human.smoothedMoveDir,
        collisionGrid,
        wGrid,
        worldSize,
        aiInput.moveDir,
      );
      aiInput.run = ai.stamina.current > 12.0 && !ai.isExhausted.current;
      human.smoothedMoveDir.copy(aiInput.moveDir);
      updateWhiskerSensors(
        ai,
        aiInput.moveDir.x,
        aiInput.moveDir.z,
        collisionGrid,
        wGrid,
        worldSize,
        false,
      );
    } else {
      // Idle, scanning, or arrived: clear steering inertia & keep whiskers updated along lastDir
      human.smoothedMoveDir.set(0, 0, 0);
      human.smoothedWhiskerSteer = 0;
      updateWhiskerSensors(
        ai,
        ai.lastDir.current.x,
        ai.lastDir.current.y,
        collisionGrid,
        wGrid,
        worldSize,
        false,
      );
    }
  } else {
    human.smoothedMoveDir.set(0, 0, 0);
    human.smoothedWhiskerSteer = 0;
  }

  // Soft lateral separation between allied AIs so squad members fan out instead of stacking
  const isAiClimbingNow =
    ai.ladderState.current.isClimbing ||
    ai.ladderState.current.isLadderMounting ||
    ai.ladderState.current.isLadderHanging ||
    ai.ladderState.current.isLadderSliding ||
    ai.ladderState.current.isWallClimbing;
  if (
    alliedAiPositions &&
    alliedAiPositions.length > 0 &&
    ai.isGrounded.current &&
    !isAiClimbingNow &&
    aiInput.moveDir.lengthSq() > 0.01
  ) {
    let sepX = 0;
    let sepZ = 0;
    for (let i = 0; i < alliedAiPositions.length; i++) {
      const ally = alliedAiPositions[i];
      if (Math.abs(ally.y - ai.pos.current.y) > 2.0) continue;
      const dxA = ai.pos.current.x - ally.x;
      const dzA = ai.pos.current.z - ally.z;
      const distSq = dxA * dxA + dzA * dzA;
      if (distSq > 0.0001 && distSq < 2.4 * 2.4) {
        const dist = Math.sqrt(distSq);
        const weight = (2.4 - dist) / 2.4;
        sepX += (dxA / dist) * weight;
        sepZ += (dzA / dist) * weight;
      }
    }
    if (sepX * sepX + sepZ * sepZ > 0.0001) {
      const origLen = aiInput.moveDir.length();
      aiInput.moveDir.x += sepX * 0.65;
      aiInput.moveDir.z += sepZ * 0.65;
      const newLen = Math.hypot(aiInput.moveDir.x, aiInput.moveDir.z);
      if (newLen > 0.01) {
        aiInput.moveDir.x = (aiInput.moveDir.x / newLen) * origLen;
        aiInput.moveDir.z = (aiInput.moveDir.z / newLen) * origLen;
      }
    }
  }

  // Safety checks
  if (aiInput.moveDir.lengthSq() < 0.01) {
    aiInput.jump = false;
    aiInput.run = false;
    human.smoothedMoveDir.set(0, 0, 0);
  }

  if (ai.stamina.current <= 0) {
    aiInput.climb = false;
    aiInput.jump = false;
    aiInput.run = false;
    aiInput.ladderUp = false;
  }

  if (isWaitingForStamina) {
    ai.stuckTimer.current = 0;
    ai.ladderStuckTimer.current = 0;
  }

  // Parkour roll anticipation when falling from height
  const aiCurrentFallDist = ai.airTimeHighPoint.current - ai.pos.current.y;
  if (!ai.isGrounded.current && (aiCurrentFallDist >= 2.0 || ai.vel.current.y < -3.0)) {
    aiInput.attemptRoll = true;
  }

  const isAiOnLadder =
    ai.ladderState.current.isClimbing ||
    ai.ladderState.current.isLadderMounting ||
    ai.ladderState.current.isLadderHanging ||
    ai.ladderState.current.isLadderSliding;

  // Dynamic assist: decide once per airborne event whether the roll is mistimed,
  // briefly hesitate to jog after an unrolled heavy landing, and take periodic sprint breathers
  if (ai.isGrounded.current) {
    if (
      human.rollDecided &&
      human.rollMiss &&
      ai.lastFallDist.current >= 3.0 &&
      clampedAssist > 0
    ) {
      human.landingJogTimer = 0.25 + clampedAssist * 0.35;
    }
    human.rollDecided = false;
    human.rollMiss = false;
    if (human.ledgeWait <= 0) {
      human.jumpBotch = 'none';
    }
  } else if (!human.rollDecided) {
    human.rollDecided = true;
    human.rollMiss = clampedAssist > 0 && Math.random() < clampedAssist * 0.72;
  }
  if (human.rollMiss) {
    aiInput.attemptRoll = false;
  }

  if (human.landingJogTimer > 0 && ai.isGrounded.current && !aiInput.jump) {
    aiInput.run = false;
  } else if (clampedAssist > 0 && ai.isGrounded.current && !isAiOnLadder) {
    if (human.sprintLapseTimer > 0 && !aiInput.jump) {
      aiInput.run = false;
    } else if (aiInput.run && !aiInput.jump) {
      if (human.sprintLapseCooldown <= 0) {
        human.sprintLapseCooldown = 3.6 - clampedAssist * 1.4 + Math.random() * 1.4;
      } else {
        human.sprintLapseCooldown -= dt;
        if (human.sprintLapseCooldown <= 0) {
          human.sprintLapseTimer = 0.45 + clampedAssist * 0.55 + Math.random() * 0.25;
          human.sprintLapseCooldown = 3.6 - clampedAssist * 1.4 + Math.random() * 1.4;
          aiInput.run = false;
        }
      }
    }
  }

  return {
    aiInput: aiInput,
    aiCanMove,
    isAISeeker,
    aiHasVisualContact,
    aiHasHeardNoise,
  };
}

/**
 * Syncs AI visual animation state, floating status emoji, and gaze tracking after physics step.
 */
export function syncAIVisualsAndGaze(
  ai: AIContext,
  aiPhysicsOutput: {
    isCharging: boolean;
    isRolling: boolean;
    isGrounded: boolean;
    isRunning: boolean;
    isStumbling: boolean;
    effectiveStunned: boolean;
    pMoving: boolean;
    landingFactor: number;
    fallDistance: number;
    justLanded: boolean;
    isClimbing: boolean;
    isLadderSliding: boolean;
    isNearLadder: boolean;
    isLadderHanging: boolean;
    isLadderMounting: boolean;
    ladderFaceAngle: number;
    isWallClimbing: boolean;
    wallClimbProgress: number;
    noiseLevel: number;
  },
  aiInput: AIInput,
  aiHasVisualContact: boolean,
  aiHasHeardNoise: boolean,
  isAISeeker: boolean,
  params: {
    dt: number;
    status: GameStatus;
    mode: GameMode;
    worldSize: number;
    sGrid: number[][];
    wheatCells?: Set<number>;
    playerPos: THREE.Vector3;
    playerSpeed?: number;
    playerIsRunning?: boolean;
    playerIsRolling?: boolean;
    collisionGrid: SpatialHashGrid;
    alwaysShowAI: boolean;
    aiCharacterGroup: THREE.Group | null;
    aiStaminaFill: HTMLDivElement | null;
    aiStaminaGroup: HTMLDivElement | null;
    playerLookAtTarget: React.MutableRefObject<THREE.Vector3 | null>;
    playerSeesAiRef: React.MutableRefObject<boolean>;
    onEmojiChange: (emoji: string) => void;
    aiIsIndoors?: boolean;
    aiIsCaught?: boolean;
    aiInvisible?: boolean;
    playerHasRadar?: boolean;
    deferPlayerGaze?: boolean;
  },
): { playerSeesAi: boolean; distBetween: number } {
  const {
    dt,
    status,
    mode,
    worldSize,
    sGrid,
    wheatCells,
    playerPos,
    playerSpeed = 0,
    playerIsRunning = false,
    playerIsRolling = false,
    collisionGrid,
    alwaysShowAI,
    aiCharacterGroup,
    aiStaminaFill,
    aiStaminaGroup,
    playerLookAtTarget,
    playerSeesAiRef,
    onEmojiChange,
    aiIsIndoors = false,
    aiIsCaught = false,
    aiInvisible = false,
    playerHasRadar = false,
    deferPlayerGaze = false,
  } = params;

  const aiDx = ai.pos.current.x - ai.prevPos.current.x;
  const aiDz = ai.pos.current.z - ai.prevPos.current.z;
  const aiRawMoveSpeed = dt > 0 ? Math.sqrt(aiDx * aiDx + aiDz * aiDz) / dt : 0;
  ai.smoothedMoveSpeed.current = THREE.MathUtils.lerp(
    ai.smoothedMoveSpeed.current,
    aiRawMoveSpeed,
    Math.min(1, dt * 10),
  );
  ai.prevPos.current.copy(ai.pos.current);

  let aiSurface = 0;
  const halfSize = Math.floor(worldSize / 2);
  const ix = worldToIndex(ai.pos.current.x, halfSize, worldSize);
  const iz = worldToIndex(ai.pos.current.z, halfSize, worldSize);
  if (sGrid[ix]?.[iz] !== undefined) {
    aiSurface = sGrid[ix][iz];
  }

  const isAIHider = mode === GameMode.HIDE_AND_SEEK && !isAISeeker;
  const isAIStandingStill =
    aiPhysicsOutput.isGrounded &&
    !aiPhysicsOutput.effectiveStunned &&
    !aiPhysicsOutput.isRolling &&
    !aiPhysicsOutput.isClimbing &&
    !aiPhysicsOutput.isLadderSliding &&
    !aiPhysicsOutput.isWallClimbing &&
    !aiPhysicsOutput.pMoving &&
    aiInput.moveDir.lengthSq() < 0.01 &&
    ai.smoothedMoveSpeed.current < 0.15;

  if (isAIHider && isAIStandingStill) {
    ai.stillTimer.current += dt;
  } else {
    ai.stillTimer.current = 0;
  }
  const isAIHiding = isAIHider && ai.stillTimer.current >= 2.0;

  // Update visualStateRef fields directly (zero object allocation per frame)
  const vs = ai.visualStateRef.current;
  vs.isCharging = aiPhysicsOutput.isCharging;
  vs.isRolling = aiPhysicsOutput.isRolling;
  vs.isGrounded = aiPhysicsOutput.isGrounded;
  vs.isRunning = aiPhysicsOutput.isRunning;
  vs.isStumbling = aiPhysicsOutput.isStumbling;
  vs.stunned = aiPhysicsOutput.effectiveStunned;
  vs.isMoving = aiPhysicsOutput.pMoving;
  vs.moveSpeed = ai.smoothedMoveSpeed.current;
  vs.landingFactor = aiPhysicsOutput.landingFactor;
  vs.currentSurface = aiSurface;
  vs.fallDistance = aiPhysicsOutput.fallDistance;
  vs.justLanded = aiPhysicsOutput.justLanded;
  vs.isHiding = isAIHiding;
  vs.isClimbing = aiPhysicsOutput.isClimbing;
  vs.isLadderSliding = aiPhysicsOutput.isLadderSliding;
  vs.isNearLadder = aiPhysicsOutput.isNearLadder;
  vs.isLadderHanging = aiPhysicsOutput.isLadderHanging;
  vs.isLadderMounting = aiPhysicsOutput.isLadderMounting;
  vs.ladderFaceAngle = aiPhysicsOutput.ladderFaceAngle;
  vs.isWallClimbing = aiPhysicsOutput.isWallClimbing;
  vs.wallClimbProgress = aiPhysicsOutput.wallClimbProgress;
  vs.velY = ai.vel.current.y;
  vs.isCaught = aiIsCaught;

  // Floating status emoji (only meaningful alerts/states — omit simple walking, running, jumping, climbing)
  let nextEmoji = '';
  if (ai.stunTimer.current > 0) {
    nextEmoji = '💫';
  } else if (ai.isExhausted.current || ai.stamina.current < 15.0) {
    nextEmoji = '😮‍💨';
  } else if (mode === GameMode.HIDE_AND_SEEK) {
    if (isAISeeker) {
      if (aiHasVisualContact) nextEmoji = '🎯';
      else if (aiHasHeardNoise || ai.heardEmojiTimer.current > 0) nextEmoji = '👂';
      else if (ai.hasLastKnownPlayerPos.current) nextEmoji = '🔎';
    } else {
      if (aiHasVisualContact) nextEmoji = '😱';
      else if (aiHasHeardNoise || ai.heardEmojiTimer.current > 0) nextEmoji = '👂';
      else if (isAIHiding) nextEmoji = '🤫';
    }
  }

  if (ai.emojiRef.current !== nextEmoji) {
    ai.emojiRef.current = nextEmoji;
    onEmojiChange(nextEmoji);
  }

  // Gaze tracking & visibility (share symmetric eye-to-eye LOS check)
  const human = getHumanState(ai);
  const distBetween = ai.pos.current.distanceTo(playerPos);
  const LOOK_AT_MAX_DISTANCE = 16.0;
  let eyeToEyeClear: boolean | null = null;
  const isAISeekerPrepBlind =
    status === GameStatus.PREP && mode === GameMode.HIDE_AND_SEEK && isAISeeker;
  const isPlayerPrepBlind = !isOpponentPerceptibleToPlayer(status, mode);

  let aiSeesPlayer = false;
  if (!isAISeekerPrepBlind && distBetween <= LOOK_AT_MAX_DISTANCE) {
    scratchEyeA.set(ai.pos.current.x, ai.pos.current.y + 1.4, ai.pos.current.z);
    scratchEyeB.set(playerPos.x, playerPos.y + 1.4, playerPos.z);
    eyeToEyeClear = checkLineOfSight(scratchEyeA, scratchEyeB, collisionGrid);
    if (eyeToEyeClear) {
      aiSeesPlayer = true;
    } else {
      scratchTorso.set(playerPos.x, playerPos.y + 0.7, playerPos.z);
      aiSeesPlayer = checkLineOfSight(scratchEyeA, scratchTorso, collisionGrid);
    }
  }

  const isHiderActivelyEvading =
    isAIHider &&
    (aiInput.moveDir.lengthSq() > 0.0004 ||
      aiPhysicsOutput.pMoving ||
      aiHasVisualContact ||
      ai.fleeTimer.current < 2.5 ||
      (ai.path.current.length > 0 && ai.pathIndex.current < ai.path.current.length));
  if (isAISeekerPrepBlind) {
    ai.lookAtTarget.current = null;
  } else if (aiSeesPlayer && !isHiderActivelyEvading) {
    ai.lookAtTarget.current = playerPos;
    if (!isAIHider && aiInput.moveDir.lengthSq() < 0.01 && aiCharacterGroup) {
      const dx = playerPos.x - ai.pos.current.x;
      const dz = playerPos.z - ai.pos.current.z;
      if (dx * dx + dz * dz > 0.01) {
        const targetAngle = Math.atan2(dx, dz);
        const diff = Math.atan2(
          Math.sin(targetAngle - aiCharacterGroup.rotation.y),
          Math.cos(targetAngle - aiCharacterGroup.rotation.y),
        );
        aiCharacterGroup.rotation.y += diff * Math.min(1, dt * 6.0);
      }
    }
  } else if (ai.searchLookTimer.current > 0) {
    human.gazeTarget.set(
      ai.pos.current.x + ai.lastDir.current.x * 6.0,
      ai.pos.current.y + 1.4,
      ai.pos.current.z + ai.lastDir.current.y * 6.0,
    );
    ai.lookAtTarget.current = human.gazeTarget;
  } else if (
    !isHiderActivelyEvading &&
    (aiHasHeardNoise || ai.heardEmojiTimer.current > 0) &&
    distBetween < 22.0
  ) {
    const soundSource =
      isAISeeker && ai.hasLastKnownPlayerPos.current ? ai.lastKnownPlayerPos.current : playerPos;
    human.gazeTarget.set(soundSource.x, soundSource.y + 1.2, soundSource.z);
    ai.lookAtTarget.current = human.gazeTarget;
  } else if (ai.path.current.length > 0 && ai.pathIndex.current < ai.path.current.length) {
    const currWp = ai.path.current[ai.pathIndex.current];
    const nextWp =
      ai.pathIndex.current + 1 < ai.path.current.length
        ? ai.path.current[ai.pathIndex.current + 1]
        : null;
    const distCurr = Math.hypot(currWp.x - ai.pos.current.x, currWp.z - ai.pos.current.z);
    const gazeWp = nextWp && distCurr < 3.0 ? nextWp : currWp;
    human.gazeTarget.set(gazeWp.x, gazeWp.y + 1.4, gazeWp.z);
    ai.lookAtTarget.current = human.gazeTarget;
  } else {
    ai.lookAtTarget.current = null;
  }

  let playerSeesAi = false;
  const aiInWheat =
    ai.pos.current.y < 0.6 && Boolean(wheatCells && wheatCells.has(ix * worldSize + iz));
  const aiHiddenInWheat = aiInWheat && isAIHiding && !aiPhysicsOutput.pMoving;
  const wheatRevealDist = getWheatRevealDistance(playerSpeed, playerIsRunning, playerIsRolling);
  if (playerHasRadar && !isPlayerPrepBlind) {
    playerSeesAi = true;
  } else if (aiInvisible && distBetween > 3.2 && !alwaysShowAI) {
    playerSeesAi = false;
  } else if (
    !isPlayerPrepBlind &&
    !aiIsIndoors &&
    distBetween < 45.0 &&
    !(aiHiddenInWheat && distBetween > wheatRevealDist)
  ) {
    if (eyeToEyeClear === null) {
      scratchEyeA.set(ai.pos.current.x, ai.pos.current.y + 1.4, ai.pos.current.z);
      scratchEyeB.set(playerPos.x, playerPos.y + 1.4, playerPos.z);
      eyeToEyeClear = checkLineOfSight(scratchEyeB, scratchEyeA, collisionGrid);
    }
    if (eyeToEyeClear) {
      playerSeesAi = true;
    } else {
      scratchTorso.set(ai.pos.current.x, ai.pos.current.y + 0.7, ai.pos.current.z);
      if (checkLineOfSight(scratchEyeB, scratchTorso, collisionGrid)) {
        playerSeesAi = true;
      } else {
        scratchFeet.set(ai.pos.current.x, ai.pos.current.y + 0.1, ai.pos.current.z);
        playerSeesAi = checkLineOfSight(scratchEyeB, scratchFeet, collisionGrid);
      }
    }
  }

  if (!deferPlayerGaze) {
    playerSeesAiRef.current = playerSeesAi;
  }

  if (aiCharacterGroup) {
    const isAiVisible = alwaysShowAI
      ? !aiIsCaught
      : status === GameStatus.PREP
        ? false
        : status === GameStatus.ROUND_OVER || status === GameStatus.GAME_OVER
          ? true
          : aiIsCaught
            ? false
            : playerHasRadar
              ? true
              : !aiIsIndoors && (!aiInvisible || distBetween <= 3.2) && playerSeesAi;
    aiCharacterGroup.visible = isAiVisible;
  }

  if (!deferPlayerGaze) {
    if (playerSeesAi && distBetween <= LOOK_AT_MAX_DISTANCE) {
      playerLookAtTarget.current = ai.pos.current;
    } else {
      playerLookAtTarget.current = null;
    }
  }

  // Update AI Stamina Bar (only mutate DOM when values actually change)
  syncCharacterStaminaBar(
    aiStaminaFill,
    aiStaminaGroup,
    ai.stamina.current,
    aiCharacterGroup ? aiCharacterGroup.visible : false,
    aiPhysicsOutput.effectiveStunned,
  );

  return { playerSeesAi, distBetween };
}

/**
 * Updates a character's floating DOM stamina bar without redundant DOM style mutations.
 */
export function syncCharacterStaminaBar(
  fillEl: HTMLDivElement | null,
  groupEl: HTMLDivElement | null,
  staminaValue: number,
  isVisible: boolean,
  isStunned: boolean,
): void {
  if (!fillEl || !groupEl) return;
  const s = Math.max(0, Math.min(1, staminaValue / STAMINA_MAX));
  const nextDisplay = isVisible && s < 0.99 ? 'block' : 'none';
  let cached = staminaStyleCache.get(fillEl);
  if (!cached) {
    cached = { width: '', bg: '', display: '' };
    staminaStyleCache.set(fillEl, cached);
  }
  if (cached.display !== nextDisplay) {
    cached.display = nextDisplay;
    groupEl.style.display = nextDisplay;
  }
  if (nextDisplay === 'block') {
    const nextWidth = `${(s * 100).toFixed(1)}%`;
    const nextBg = isStunned ? '#9ca3af' : `hsl(${Math.round(s * 120)}, 100%, 50%)`;
    if (cached.width !== nextWidth) {
      cached.width = nextWidth;
      fillEl.style.width = nextWidth;
    }
    if (cached.bg !== nextBg) {
      cached.bg = nextBg;
      fillEl.style.backgroundColor = nextBg;
    }
  }
}
