import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  CLIMB_THRESHOLD,
  CollisionBox,
  FALL_DAMAGE_HEIGHT,
  MAP_BOUND_MARGIN,
  MIN_EFFECTIVE_MOVE_RATIO,
  MIN_SPRINT_FORWARD_RATIO,
  NOISE_WATER_ENTER,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  STAMINA_MAX,
  SpatialHashGrid,
  WATER_DEPTH_LEVEL,
  WATER_SURFACE_Y,
  getCeilingHeight,
  hasEffectiveHorizontalMovement,
  hasEffectiveSprintProgress,
} from './physics';
import { updatePlayerPhysics } from './player';
import { NumberMinHeap } from './heap';
import { buildMergedBoxesGeometry, greedyMesh2D } from './geometryBatch';
import {
  BUSH_MAX_HEIGHT,
  BUSH_MIN_HEIGHT,
  MIN_RUIN_PILLAR_GAP,
  MIN_WALKABLE_GAP,
  computeBoxGap2D,
  findSpawnPos,
  generateCityLevel,
  getSpawnQuadrant,
} from './levelGen';
import {
  AWNING_BACK_RISE,
  AWNING_VALANCE_DROP,
  CHIMNEY_ENTER_DURATION,
  HOMEOWNER_EVICT_STUN_DURATION,
  HOMEOWNER_MAX_ANGER_DURATION,
  HOMEOWNER_REENTRY_EVICT_DELAY,
  computeAwningWidthForDoor,
  computeAwningWorldYForOpeningTop,
  createHomeownerBuildingState,
  extractBuildingChimneys,
  extractBuildingDoors,
  findAdjacentDoorForEntry,
  findChimneyForEntry,
  getDoorWorldDimensions,
  getDoorWorldTopY,
  isDownwardChimneyInput,
  onBuildingEntered,
  pickFarthestExitDoor,
  pickRandomDoor,
  selectExitDoor,
  shouldResetHomeownerAngerForRound,
  stepHomeownerAnger,
} from './doors';
import {
  computeNormalizedBiomeShares,
  DEFAULT_MAP_PRESET,
  generateBalancedRandomMapConfig,
  MAP_PRESETS,
} from './mapPresets';
import { NavigationGraph, getMapCornerFactor } from './navigation';
import {
  AIContext,
  AIWaypoint,
  WhiskerHit,
  getWheatRevealDistance,
  isOpponentPerceptibleToPlayer,
  resetAIStateForRound,
  syncAIVisualsAndGaze,
  updateAIDecisionAndInput,
} from './aiController';
import {
  BuildingOcclusionEntry,
  CHARACTER_XRAY_HYSTERESIS_OFF_THRESHOLD,
  CHARACTER_XRAY_OCCLUSION_THRESHOLD,
  buildCharacterOcclusionGrid,
  collectStandingBuildingIds,
  computeCharacterOcclusionFraction,
  computeOccludedBuildingIds,
  findSupportingBuildingId,
  isCharacterMostlyOccluded,
  isFlagHostBuildingOccluded,
  isPositionOnTopOfBuilding,
} from './occlusion';
import { GameMode, GameStatus, LadderState, MatchState, VisualState, VoxelObject } from '../types';
import {
  BIN_LID_HIDING_LIFT_Y,
  BIN_LID_HIDING_REST_ANGLE,
  BIN_LID_HINGE_LOCAL_Y,
  BIN_LID_MAX_OPEN_ANGLE,
  BIN_SPOT_MAX_SPEED,
  BIN_SPOT_RANGE,
  CAR_ALARM_DURATION,
  CAR_ALARM_HONK_COUNT,
  CAR_ALARM_HONK_DURATION,
  CAR_ALARM_HONK_INTERVAL,
  HIDE_PROP_CROUCH_BODY_LOCAL_Y,
  HIDE_PROP_CROUCH_BODY_SCALE_Y,
  HIDE_PROP_CROUCH_HEAD_TOP_Y,
  HIDE_PROP_CROUCH_TUCK_XZ,
  HIDE_PROP_ENTER_DURATION,
  HIDE_PROP_EXIT_DURATION,
  HIDE_PROP_INSIDE_Y,
  HIDE_PROP_SPOT_RANGE,
  STREETLAMP_LIGHT_POOL_SIZE,
  canAiSpotPlayerInHideProp,
  computeBinLidAnimState,
  computeHidePropEnterPose,
  computeHidePropExitPos,
  computeHidePropExitPose,
  extractCarProps,
  extractHideProps,
  findHidePropForEntry,
  findTriggeredCar,
  getCarAlarmHonkSchedule,
  isCarAlarmHonkActive,
  selectNearestStreetlampIndices,
} from './interactiveProps';
import { computeMatchMedals, createEmptyMatchPlayerStats } from './medals';
import { generateDistributedFlags } from './flags';
import {
  BASE_MAX_ROUNDS,
  OVERTIME_ROUNDS_STEP,
  advanceToNextRound,
  computeNextAdaptiveAssist,
  decayAssistForNewMatch,
  determineMatchWinner,
  hasClinchedMatch,
  isOvertimeJustTriggered,
  resolveRoundOutcome,
} from './matchResult';
import {
  UiSoundKind,
  advanceMovementAudioTracker,
  createMovementAudioTracker,
  resolveSurfaceKind,
  soundEffects,
} from './soundEffects';
import {
  WATER_DROPLET_MIN_Y,
  WATER_SPLASH_DROPLET_BASE_Y,
  WATER_SPLASH_RING_Y,
  WaterParticleStepState,
  computeWaterRingScale,
  computeWaterSplashImpactFactor,
  isCharacterInWaterForSplash,
  stepWaterSplashParticle,
} from './waterSplash';

function createEmptyGrid(size: number): number[][] {
  return Array.from({ length: size }, () => new Array<number>(size).fill(0));
}

function createTestAIContext(spawn: THREE.Vector3): AIContext {
  return {
    pos: { current: spawn.clone() },
    vel: { current: new THREE.Vector3(0, 0, 0) },
    lastDir: { current: new THREE.Vector2(0, 1) },
    isGrounded: { current: true },
    isCharging: { current: false },
    isRolling: { current: false },
    stamina: { current: 100 },
    isExhausted: { current: false },
    stunTimer: { current: 0 },
    jumpDelayTimer: { current: 0 },
    airTimeHighPoint: { current: spawn.y },
    jumpPressedPrev: { current: false },
    rollTimer: { current: 0 },
    jumpBufferTimer: { current: 0 },
    stumbleTimer: { current: 0 },
    stumbleVelocity: { current: new THREE.Vector3(0, 0, 0) },
    landingAnimTimer: { current: 0 },
    lastFallDist: { current: 0 },
    prevPos: { current: spawn.clone() },
    smoothedMoveSpeed: { current: 0 },
    ladderState: {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    },
    noiseLevelRef: { current: 0 },
    path: { current: [] as AIWaypoint[] },
    pathIndex: { current: 0 },
    pathRecalcTimer: { current: 0 },
    lastPathTarget: { current: new THREE.Vector3(Infinity, Infinity, Infinity) },
    hidingSpot: { current: new THREE.Vector3(0, 0, 0) },
    targetPosRef: { current: new THREE.Vector3(0, 0, 0) },
    lastKnownPlayerPos: { current: new THREE.Vector3(0, 0, 0) },
    playerLastVel: { current: new THREE.Vector3(0, 0, 0) },
    lastKnownPlayerDir: { current: new THREE.Vector3(0, 0, 0) },
    hasLastKnownPlayerPos: { current: false },
    heardEmojiTimer: { current: 0 },
    localSearchCount: { current: 0 },
    searchedSpotIds: { current: new Set<string>() },
    wanderTarget: { current: new THREE.Vector3(0, 0, 0) },
    wanderTargetTimer: { current: 0 },
    visitedQuadrants: { current: new Set<number>() },
    searchTimer: { current: 0 },
    fleeTimer: { current: 0 },
    wasPursuingPlayer: { current: false },
    isCustomDestination: { current: false },
    stillTimer: { current: 0 },
    searchLookTimer: { current: 0 },
    stuckTimer: { current: 0 },
    waypointTimer: { current: 0 },
    lateralDetourDir: { current: new THREE.Vector3(0, 0, 0) },
    lateralDetourTimer: { current: 0 },
    longStuckTimer: { current: 0 },
    longStuckPos: { current: spawn.clone() },
    lastProgressPos: { current: spawn.clone() },
    lastRouteSig: { current: '' },
    routeRepeatCount: { current: 0 },
    avoidNodeIds: { current: new Set<string>() },
    ladderStuckTimer: { current: 0 },
    prevLadderY: { current: spawn.y },
    whiskerCenterHit: { current: null as WhiskerHit | null },
    whiskerLeftHit: { current: null as WhiskerHit | null },
    whiskerRightHit: { current: null as WhiskerHit | null },
    whiskerCenterDir: { current: new THREE.Vector3(0, 0, 1) },
    whiskerLeftDir: { current: new THREE.Vector3(0, 0, 1) },
    whiskerRightDir: { current: new THREE.Vector3(0, 0, 1) },
    whiskerCenterLen: { current: 2.5 },
    whiskerSideLen: { current: 1.5 },
    visualStateRef: { current: {} as Partial<VisualState> },
    lookAtTarget: { current: null },
    emojiRef: { current: '🤖' },
  };
}

describe('SpatialHashGrid - Deduplication, Zero-Alloc Query, and 3D LOS Pruning', () => {
  it('deduplicates multi-cell boxes in query() and queryInto()', () => {
    const grid = new SpatialHashGrid(60);
    // Large box spanning 4x4 spatial cells (CELL_SIZE = 4)
    const bigBox: CollisionBox = {
      minX: -6,
      maxX: 6,
      minY: 0,
      maxY: 10,
      minZ: -6,
      maxZ: 6,
    };
    const smallBox: CollisionBox = {
      minX: 1,
      maxX: 2,
      minY: 0,
      maxY: 4,
      minZ: 1,
      maxZ: 2,
    };
    grid.insert(bigBox);
    grid.insert(smallBox);

    const results = grid.query(0, 0, 8);
    expect(results).toHaveLength(2);
    expect(results).toContain(bigBox);
    expect(results).toContain(smallBox);

    const out: CollisionBox[] = [];
    const count = grid.queryInto(0, 0, 8, out);
    expect(count).toBe(2);
    expect(out.slice(0, count)).toContain(bigBox);
    expect(out.slice(0, count)).toContain(smallBox);

    // Reusing buffer returns smaller count without stale entries in [0, count)
    const countFar = grid.queryInto(20, 20, 1, out);
    expect(countFar).toBe(0);

    expect(grid.getAllBoxes()).toHaveLength(2);
    grid.clear();
    expect(grid.getAllBoxes()).toHaveLength(0);
  });

  it('prunes off-corridor and out-of-Y-range obstacles accurately in hasLineOfSight3D', () => {
    const grid = new SpatialHashGrid(80);
    // Low obstacle directly between (-10, -10) and (10, 10)
    grid.insert({
      minX: -1,
      maxX: 1,
      minY: 0,
      maxY: 3,
      minZ: -1,
      maxZ: 1,
    });
    // Tall obstacle off the diagonal corridor
    grid.insert({
      minX: -9,
      maxX: -7,
      minY: 0,
      maxY: 20,
      minZ: 7,
      maxZ: 9,
    });

    // Ground-level diagonal ray hits the center box
    expect(grid.hasLineOfSight3D(-10, 1.5, -10, 10, 1.5, 10)).toBe(false);
    // Elevated ray passes cleanly above the 3m center box and ignores the off-corridor tower
    expect(grid.hasLineOfSight3D(-10, 6.0, -10, 10, 6.0, 10)).toBe(true);
    // Ray through the off-corridor tower is blocked
    expect(grid.hasLineOfSight3D(-12, 5.0, 8, 0, 5.0, 8)).toBe(false);
  });
});

describe('NumberMinHeap', () => {
  it('maintains min-heap order across dynamic capacity growth and resets cleanly', () => {
    const heap = new NumberMinHeap(16);
    expect(heap.isEmpty()).toBe(true);
    expect(heap.pop()).toBe(-1);

    const n = 500;
    const priorities = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      // Deterministic pseudo-random priorities
      const p = ((i * 7919) % 997) + (i % 7) * 0.1;
      priorities[i] = p;
      heap.push(i, p);
    }

    expect(heap.size).toBe(n);
    let prev = -Infinity;
    let poppedCount = 0;
    while (!heap.isEmpty()) {
      const id = heap.pop();
      expect(id).toBeGreaterThanOrEqual(0);
      expect(priorities[id]).toBeGreaterThanOrEqual(prev);
      prev = priorities[id];
      poppedCount++;
    }
    expect(poppedCount).toBe(n);

    heap.push(42, 3.5);
    heap.clear();
    expect(heap.isEmpty()).toBe(true);
    expect(heap.size).toBe(0);
    expect(heap.pop()).toBe(-1);
  });
});

describe('Geometry Batching (greedyMesh2D & buildMergedBoxesGeometry)', () => {
  it('merges maximal contiguous rectangles with exact cell coverage', () => {
    // 6x6 grid with two separate regions (val=1 and val=2) and holes (val=0)
    const grid = [
      [1, 1, 1, 0, 2, 2],
      [1, 1, 1, 0, 2, 2],
      [1, 1, 0, 0, 0, 0],
      [0, 0, 0, 1, 1, 1],
      [0, 0, 0, 1, 1, 1],
      [0, 0, 0, 1, 1, 1],
    ];
    const rects = greedyMesh2D(
      6,
      (x, z) => grid[x][z],
      (v) => v > 0,
    );

    // 21 filled cells merged into just 4 rectangles
    expect(rects.length).toBeLessThanOrEqual(4);

    // Verify exact cell-for-cell coverage without overlap or omission
    const rebuilt = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    const seen = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    for (const r of rects) {
      for (let x = r.x; x < r.x + r.w; x++) {
        for (let z = r.z; z < r.z + r.d; z++) {
          seen[x][z]++;
          rebuilt[x][z] = r.val;
        }
      }
    }
    for (let x = 0; x < 6; x++) {
      for (let z = 0; z < 6; z++) {
        expect(rebuilt[x][z]).toBe(grid[x][z]);
        expect(seen[x][z]).toBe(grid[x][z] > 0 ? 1 : 0);
      }
    }
  });

  it('builds merged indexed box geometry with accurate vertex counts, transforms, and unit normals', () => {
    const mat = new THREE.Matrix4().makeTranslation(10, 2, -4);
    const geom = buildMergedBoxesGeometry(
      [
        { lx: 0, ly: 0, lz: 0, sx: 2, sy: 4, sz: 6, r: 0.2, g: 0.4, b: 0.8 },
        { lx: 1, ly: 0, lz: 0, sx: 1, sy: 1, sz: 1, matrix: mat, r: 1, g: 0.5, b: 0 },
      ],
      true,
    );

    const posAttr = geom.getAttribute('position');
    const normAttr = geom.getAttribute('normal');
    const colorAttr = geom.getAttribute('color');
    const indexAttr = geom.getIndex();

    expect(posAttr.count).toBe(48);
    expect(normAttr.count).toBe(48);
    expect(colorAttr.count).toBe(48);
    expect(indexAttr?.count).toBe(72);

    // Every normal must be unit length
    for (let i = 0; i < normAttr.count; i++) {
      const len = Math.hypot(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
      expect(len).toBeCloseTo(1.0, 5);
    }

    // Second box center (1,0,0) translated by (10,2,-4) => centered at (11, 2, -4), extent +/-0.5
    let minX2 = Infinity;
    let maxX2 = -Infinity;
    for (let i = 24; i < 48; i++) {
      const x = posAttr.getX(i);
      if (x < minX2) minX2 = x;
      if (x > maxX2) maxX2 = x;
    }
    expect(minX2).toBeCloseTo(10.5, 5);
    expect(maxX2).toBeCloseTo(11.5, 5);

    geom.dispose();
  });
});

describe('Physics & Player - Fall Damage, Knockback, Ladder Descent, and Water Noise', () => {
  it('records lastFallDist, scales stun duration with severity, and applies knockback on hard fall', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const camera = new THREE.PerspectiveCamera();

    const fallHeight = 15.0; // > FALL_DAMAGE_HEIGHT (7.0)
    const pos = new THREE.Vector3(0, fallHeight, 0);
    const vel = new THREE.Vector3(0, -2.0, 0);
    const isGrounded = { current: false };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: fallHeight };
    const stamina = { current: 100 };
    const stunTimer = { current: 0 };
    const keys = { current: {} };
    const lastDir = { current: new THREE.Vector2(1, 0) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0 };
    const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
    const lastFallDist = { current: 0 };
    const ladderState = {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    };

    const dt = 1 / 60;
    let landedResult: ReturnType<typeof updatePlayerPhysics> | null = null;

    for (let f = 0; f < 180; f++) {
      const res = updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        stunTimer.current > 0,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        camera,
        lastFallDist,
        -1,
        0,
        [],
        { moveDir: new THREE.Vector3(1, 0, 0), jump: false, run: true },
        ladderState,
      );
      if (res.justLanded) {
        landedResult = res;
        break;
      }
    }

    expect(landedResult).not.toBeNull();
    expect(lastFallDist.current).toBeGreaterThan(FALL_DAMAGE_HEIGHT);
    expect(landedResult!.fallDistance).toBeGreaterThan(FALL_DAMAGE_HEIGHT);
    expect(landedResult!.effectiveStunned).toBe(true);
    // Severe 15m fall scales stun smoothly within [1.0s, 5.0s] ((15 - 4.0) * 0.35 = 3.85s)
    expect(stunTimer.current).toBeGreaterThanOrEqual(1.0);
    expect(stunTimer.current).toBeLessThanOrEqual(5.0);
    expect(stunTimer.current).toBeGreaterThan(3.0);
    // Forward air sprint (+15.5) minus knockback (15.0) => ~+0.5 (previously broken at -15.0 when moveX read 0)
    expect(stumbleVelocity.current.x).toBeCloseTo(0.5, 2);
  });

  it('avoids fall stun and triggers roll when attemptRoll is active on hard landing', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const camera = new THREE.PerspectiveCamera();

    const fallHeight = 12.0;
    const pos = new THREE.Vector3(0, fallHeight, 0);
    const vel = new THREE.Vector3(0, -10.0, 0);
    const isGrounded = { current: false };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: fallHeight };
    const stamina = { current: 100 };
    const stunTimer = { current: 0 };
    const keys = { current: {} };
    const lastDir = { current: new THREE.Vector2(1, 0) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0 };
    const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
    const lastFallDist = { current: 0 };
    const ladderState = {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    };

    let landedResult: ReturnType<typeof updatePlayerPhysics> | null = null;
    for (let f = 0; f < 180; f++) {
      const res = updatePlayerPhysics(
        1 / 60,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        camera,
        lastFallDist,
        -1,
        0,
        [],
        { moveDir: new THREE.Vector3(1, 0, 0), jump: false, run: true, attemptRoll: true },
        ladderState,
      );
      if (res.justLanded) {
        landedResult = res;
        break;
      }
    }

    expect(landedResult).not.toBeNull();
    expect(landedResult!.isRolling).toBe(true);
    expect(landedResult!.effectiveStunned).toBe(false);
    expect(stunTimer.current).toBe(0);
    expect(lastFallDist.current).toBeGreaterThan(FALL_DAMAGE_HEIGHT);
  });

  it('allows climbing up to a rooftop and descending smoothly from the rooftop via ladder', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const roofHeight = 6.3;

    collisionGrid.insert({
      minX: -4,
      maxX: 4,
      minY: 0,
      maxY: roofHeight,
      minZ: -4,
      maxZ: 4,
    });

    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const camera = new THREE.PerspectiveCamera();

    // Ladder on South face (z = -4) facing North (+Z, faceAngle = 0)
    const ladderZones = [
      {
        minX: -1.5,
        maxX: 1.5,
        minY: 0,
        maxY: roofHeight,
        minZ: -5.5,
        maxZ: -2.5,
        faceAngle: 0,
        railX: 0,
        railZ: -4.4,
      },
    ];

    const pos = new THREE.Vector3(0, 0, -4.4);
    const vel = new THREE.Vector3(0, 0, 0);
    const isGrounded = { current: true };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: 0 };
    const stamina = { current: 100 };
    const stunTimer = { current: 0 };
    const keys = { current: {} };
    const lastDir = { current: new THREE.Vector2(0, 1) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0 };
    const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
    const lastFallDist = { current: 0 };
    const ladderState = {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    };

    const dt = 1 / 60;

    // Phase 1: Climb UP from ground to roof
    let reachedRoof = false;
    for (let f = 0; f < 180; f++) {
      updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        camera,
        lastFallDist,
        -1,
        0,
        ladderZones,
        {
          moveDir: new THREE.Vector3(0, 0, 1),
          jump: false,
          run: false,
          ladderUp: true,
          ladderDown: false,
          grabLadder: true,
        },
        ladderState,
      );
      if (isGrounded.current && pos.y >= roofHeight - 0.1 && !ladderState.current.isClimbing) {
        reachedRoof = true;
        break;
      }
    }
    expect(reachedRoof).toBe(true);
    expect(pos.y).toBeGreaterThanOrEqual(roofHeight - 0.1);

    // Phase 2: Stand near rooftop ladder edge and climb DOWN to ground
    pos.set(0, roofHeight, -3.5);
    isGrounded.current = true;
    vel.set(0, 0, 0);

    let reachedGround = false;
    let sawSliding = false;
    for (let f = 0; f < 180; f++) {
      updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        camera,
        lastFallDist,
        -1,
        0,
        ladderZones,
        {
          moveDir: new THREE.Vector3(0, 0, 0),
          jump: false,
          run: false,
          ladderUp: false,
          ladderDown: true,
          grabLadder: true,
        },
        ladderState,
      );
      if (ladderState.current.isLadderSliding) sawSliding = true;
      if (isGrounded.current && pos.y <= 0.3) {
        reachedGround = true;
        break;
      }
    }

    expect(sawSliding).toBe(true);
    expect(reachedGround).toBe(true);
    expect(pos.y).toBeLessThanOrEqual(0.3);
  });

  it('emits water entry splash noise once on transition instead of every idle frame in water', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    // Fill entire map with water
    for (let x = 0; x < worldSize; x++) {
      for (let z = 0; z < worldSize; z++) {
        wGrid[x][z] = 1;
      }
    }
    const camera = new THREE.PerspectiveCamera();

    const pos = new THREE.Vector3(0, WATER_DEPTH_LEVEL, 0);
    const vel = new THREE.Vector3(0, 0, 0);
    const isGrounded = { current: true };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: WATER_DEPTH_LEVEL };
    const stamina = { current: 100 };
    const stunTimer = { current: 0 };
    const keys = { current: {} };
    const lastDir = { current: new THREE.Vector2(0, 1) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0 };
    const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
    const lastFallDist = { current: 0 };
    const ladderState = {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    };

    const runIdleFrame = () =>
      updatePlayerPhysics(
        1 / 60,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        camera,
        lastFallDist,
        -1,
        0,
        [],
        { moveDir: new THREE.Vector3(0, 0, 0), jump: false, run: false },
        ladderState,
      );

    // First frame enters water -> splash noise emitted
    const frame1 = runIdleFrame();
    expect(frame1.noiseLevel).toBeGreaterThanOrEqual(NOISE_WATER_ENTER);

    // Subsequent idle frames stay silent
    const frame2 = runIdleFrame();
    const frame3 = runIdleFrame();
    expect(frame2.noiseLevel).toBe(0);
    expect(frame3.noiseLevel).toBe(0);
  });

  it('allows jumping while walking or running on a rooftop', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const roofHeight = 6.3;
    collisionGrid.insert({
      minX: -6,
      maxX: 6,
      minY: 0,
      maxY: roofHeight,
      minZ: -6,
      maxZ: 6,
    });
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const camera = new THREE.PerspectiveCamera();

    const pos = new THREE.Vector3(0, roofHeight, 0);
    const vel = new THREE.Vector3(0, 0, 0);
    const isGrounded = { current: true };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: roofHeight };
    const stamina = { current: 100 };
    const stunTimer = { current: 0 };
    const keys = { current: { w: true, shift: true, ' ': true } };
    const lastDir = { current: new THREE.Vector2(0, -1) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0 };
    const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
    const lastFallDist = { current: 0 };
    const ladderState = {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    };

    let peakY = roofHeight;
    let leftGround = false;
    for (let f = 0; f < 30; f++) {
      updatePlayerPhysics(
        1 / 60,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        camera,
        lastFallDist,
        -1,
        0,
        [],
        undefined,
        ladderState,
      );
      if (!isGrounded.current) leftGround = true;
      if (pos.y > peakY) peakY = pos.y;
    }

    expect(leftGround).toBe(true);
    expect(peakY).toBeGreaterThan(roofHeight + 1.5);
  });
});

describe('Level Generation - findSpawnPos on Small Maps', () => {
  it('finds valid spawns across all 4 quadrants on small worldSize = 20 and 30 maps', () => {
    for (const size of [20, 30]) {
      const half = Math.floor(size / 2);
      const tGrid = createEmptyGrid(size);
      const wGrid = createEmptyGrid(size);
      const collisionGrid = new SpatialHashGrid(size);
      const isWater = () => false;

      for (const q of [1, 2, 3, 4] as const) {
        const spawn = findSpawnPos(size, half, tGrid, collisionGrid, wGrid, isWater, q);
        expect(Number.isFinite(spawn.x)).toBe(true);
        expect(Number.isFinite(spawn.z)).toBe(true);
        expect(spawn.y).toBe(0);
        expect(spawn.x).toBeGreaterThanOrEqual(-half);
        expect(spawn.x).toBeLessThanOrEqual(half);
        expect(spawn.z).toBeGreaterThanOrEqual(-half);
        expect(spawn.z).toBeLessThanOrEqual(half);
        expect(getSpawnQuadrant(spawn.x, spawn.z)).toBe(q);
      }
    }
  });

  it('never falls back outside the requested quadrant even when all tiles are blocked or flooded', () => {
    const size = 40;
    const half = Math.floor(size / 2);
    const blockedGrid = Array.from({ length: size }, () => Array(size).fill(1));
    const wGrid = createEmptyGrid(size);
    const collisionGrid = new SpatialHashGrid(size);

    for (const q of [1, 2, 3, 4] as const) {
      const spawnBlocked = findSpawnPos(
        size,
        half,
        blockedGrid,
        collisionGrid,
        wGrid,
        () => false,
        q,
      );
      expect(getSpawnQuadrant(spawnBlocked.x, spawnBlocked.z)).toBe(q);

      const spawnFlooded = findSpawnPos(
        size,
        half,
        blockedGrid,
        collisionGrid,
        wGrid,
        () => true,
        q,
      );
      expect(getSpawnQuadrant(spawnFlooded.x, spawnFlooded.z)).toBe(q);
    }
  });
});

describe('AIController - Pause Freeze, Local Search Commitment, and Round Reset', () => {
  it('freezes AI movement when PAUSED or IDLE even in FREE mode', () => {
    const worldSize = 30;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const bGrid = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid,
      wGrid: bGrid,
      sGrid: bGrid,
      tGrid: bGrid,
      ladderZones: [],
      worldSize,
    });

    const ai = createTestAIContext(new THREE.Vector3(0, 0, 0));
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.set(10, 0, 10);

    for (const status of [GameStatus.PAUSED, GameStatus.IDLE]) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos: new THREE.Vector3(-8, 0, -8),
        playerVel: new THREE.Vector3(0, 0, 0),
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid,
        wGrid: bGrid,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      expect(decision.aiCanMove).toBe(false);
      expect(decision.aiInput.moveDir.lengthSq()).toBe(0);
    }
  });

  it('commits to an active local search spot instead of snapping back to lastKnownPlayerPos', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Wall blocking LOS between AI and player
    collisionGrid.insert({
      minX: -12,
      maxX: 12,
      minY: 0,
      maxY: 8,
      minZ: 10,
      maxZ: 12,
    });
    const bGrid = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid,
      wGrid: bGrid,
      sGrid: bGrid,
      tGrid: bGrid,
      ladderZones: [],
      worldSize,
    });

    const ai = createTestAIContext(new THREE.Vector3(0, 0, 0));
    resetAIStateForRound(ai, new THREE.Vector3(0, 0, 0), graph);
    ai.hasLastKnownPlayerPos.current = true;
    ai.lastKnownPlayerPos.current.set(0, 0, 0);
    ai.lastKnownPlayerDir.current.set(1, 0, 0);

    // Player is hidden behind the wall out of sight and silent
    const hiddenPlayer = new THREE.Vector3(0, 0, 16);
    const playerVel = new THREE.Vector3(0, 0, 0);

    // Frame 1: AI is within 2.5m of lastKnownPlayerPos -> picks an active search spot (>3m away)
    updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1, // odd round => AI is Seeker
      worldSize,
      addDestinationMode: false,
      playerPos: hiddenPlayer,
      playerVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid,
      wGrid: bGrid,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });

    const firstTarget = ai.targetPosRef.current.clone();
    expect(firstTarget.distanceTo(ai.lastKnownPlayerPos.current)).toBeGreaterThan(2.5);

    // Move AI 4m away from lastKnownPlayerPos toward the chosen spot (distToLast > 2.5m!)
    const midPoint = firstTarget.clone().multiplyScalar(0.5);
    if (midPoint.distanceTo(ai.lastKnownPlayerPos.current) <= 2.6) {
      midPoint.copy(firstTarget).normalize().multiplyScalar(3.0);
    }
    ai.pos.current.copy(midPoint);

    // Frame 2: AI must STILL target the same committed search spot (not snap back to (0,0,0)!)
    updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1,
      worldSize,
      addDestinationMode: false,
      playerPos: hiddenPlayer,
      playerVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid,
      wGrid: bGrid,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });

    expect(ai.targetPosRef.current.distanceTo(firstTarget)).toBeLessThan(0.01);

    // Frame 3: AI reaches the committed spot -> localSearchCount increments to 1
    ai.pos.current.copy(firstTarget);
    updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1,
      worldSize,
      addDestinationMode: false,
      playerPos: hiddenPlayer,
      playerVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid,
      wGrid: bGrid,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });

    expect(ai.localSearchCount.current).toBe(1);
  });

  it('resets all transient physics, ladder, whisker, and gaze refs in resetAIStateForRound', () => {
    const ai = createTestAIContext(new THREE.Vector3(5, 6, 7));
    ai.isCharging.current = true;
    ai.isRolling.current = true;
    ai.rollTimer.current = 0.5;
    ai.jumpBufferTimer.current = 0.15;
    ai.stumbleTimer.current = 0.4;
    ai.stumbleVelocity.current.set(3, 0, -4);
    ai.landingAnimTimer.current = 0.25;
    ai.lastFallDist.current = 12;
    ai.ladderState.current.isClimbing = true;
    ai.ladderState.current.isLadderSliding = true;
    ai.ladderState.current.isWallClimbing = true;
    ai.ladderState.current.wallClimbProgress = 0.7;
    ai.ladderState.current.wallClimbDir.set(1, 0);
    ai.whiskerCenterHit.current = {
      isBlocked: true,
      hitPoint: new THREE.Vector3(1, 2, 3),
      dist: 1.0,
    };
    ai.lookAtTarget.current = new THREE.Vector3(9, 9, 9);

    const spawn = new THREE.Vector3(-4, 0, 3);
    resetAIStateForRound(ai, spawn, null);

    expect(ai.pos.current.equals(spawn)).toBe(true);
    expect(ai.isCharging.current).toBe(false);
    expect(ai.isRolling.current).toBe(false);
    expect(ai.rollTimer.current).toBe(0);
    expect(ai.jumpBufferTimer.current).toBe(0);
    expect(ai.stumbleTimer.current).toBe(0);
    expect(ai.stumbleVelocity.current.lengthSq()).toBe(0);
    expect(ai.landingAnimTimer.current).toBe(0);
    expect(ai.lastFallDist.current).toBe(0);
    expect(ai.ladderState.current.isClimbing).toBe(false);
    expect(ai.ladderState.current.isLadderSliding).toBe(false);
    expect(ai.ladderState.current.isWallClimbing).toBe(false);
    expect(ai.ladderState.current.wallClimbProgress).toBe(0);
    expect(ai.ladderState.current.wallClimbDir.lengthSq()).toBe(0);
    expect(ai.whiskerCenterHit.current).toBeNull();
    expect(ai.lookAtTarget.current).toBeNull();
  });
});

describe('AIController & NavigationGraph - Narrow 2-Square-Wide Corridors', () => {
  const simulateCorridor = (options: {
    boxes: CollisionBox[];
    spawn: THREE.Vector3;
    dest: THREE.Vector3;
    mode?: GameMode;
    dt?: number;
    maxFrames?: number;
  }) => {
    const { boxes, spawn, dest, mode = GameMode.FREE, dt = 1 / 60, maxFrames = 420 } = options;
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    boxes.forEach((b) => collisionGrid.insert(b));
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    if (mode === GameMode.FREE) {
      ai.isCustomDestination.current = true;
      ai.hidingSpot.current.copy(dest);
    }

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos =
      mode === GameMode.HIDE_AND_SEEK ? dest.clone() : new THREE.Vector3(-18, 0, -18);
    const playerVel = new THREE.Vector3();

    let clears = 0;
    let prevLen = 0;
    let maxY = 0;
    let reached = false;

    for (let f = 0; f < maxFrames; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode,
        currentRound: 1,
        worldSize,
        addDestinationMode: mode === GameMode.FREE,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      if (prevLen > 0 && ai.path.current.length === 0) clears++;
      prevLen = ai.path.current.length;

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.y > maxY) maxY = ai.pos.current.y;
      if (ai.pos.current.distanceTo(dest) < 1.2) {
        reached = true;
        break;
      }
    }

    return { reached, clears, maxY, avoidCount: ai.avoidNodeIds.current.size };
  };

  it('navigates an enclosed 2-square-wide S-corridor with two 90-degree turns smoothly', () => {
    const res = simulateCorridor({
      boxes: [
        { minX: -18, maxX: 0, minY: 0, maxY: 12, minZ: -12, maxZ: 12 },
        { minX: 2, maxX: 18, minY: 0, maxY: 12, minZ: -12, maxZ: -2 },
        { minX: 0, maxX: 6, minY: 0, maxY: 12, minZ: 0, maxZ: 12 },
        { minX: 8, maxX: 18, minY: 0, maxY: 12, minZ: -2, maxZ: 12 },
      ],
      spawn: new THREE.Vector3(1.0, 0, -10.0),
      dest: new THREE.Vector3(7.0, 0, 10.0),
    });

    expect(res.reached).toBe(true);
    expect(res.clears).toBe(0);
    expect(res.avoidCount).toBe(0);
  });

  it('navigates a 2-square-wide corridor along the world border without path clears', () => {
    const res = simulateCorridor({
      boxes: [{ minX: -18, maxX: 20, minY: 0, maxY: 12, minZ: -6, maxZ: 6 }],
      spawn: new THREE.Vector3(-12, 0, -10),
      dest: new THREE.Vector3(-12, 0, 10),
    });

    expect(res.reached).toBe(true);
    expect(res.clears).toBe(0);
    expect(res.avoidCount).toBe(0);
  });

  it('walks through a 2-square alley between 1-story buildings instead of climbing the roof', () => {
    const res = simulateCorridor({
      boxes: [
        { minX: -18, maxX: 0, minY: 0, maxY: 6.3, minZ: -5, maxZ: 5 },
        { minX: 2, maxX: 18, minY: 0, maxY: 6.3, minZ: -5, maxZ: 5 },
      ],
      spawn: new THREE.Vector3(-8, 0, -6),
      dest: new THREE.Vector3(8, 0, 6),
    });

    expect(res.reached).toBe(true);
    expect(res.clears).toBe(0);
    expect(res.maxY).toBeLessThan(1.0);
  });

  it('pursues a visible player into a 2-square-wide corridor at 30 FPS without deadlocking', () => {
    const res = simulateCorridor({
      boxes: [
        { minX: -18, maxX: 0, minY: 0, maxY: 12, minZ: -6, maxZ: 6 },
        { minX: 2, maxX: 18, minY: 0, maxY: 12, minZ: -6, maxZ: 6 },
      ],
      spawn: new THREE.Vector3(-4, 0, -7),
      dest: new THREE.Vector3(1.0, 0, 8.0),
      mode: GameMode.HIDE_AND_SEEK,
      dt: 1 / 30,
      maxFrames: 180,
    });

    expect(res.reached).toBe(true);
    expect(res.clears).toBe(0);
  });

  it('descends cleanly from a rooftop via ladder without getting stuck at the top', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const roofHeight = 6.3;
    collisionGrid.insert({
      minX: -4,
      maxX: 4,
      minY: 0,
      maxY: roofHeight,
      minZ: -4,
      maxZ: 4,
    });
    const empty = createEmptyGrid(worldSize);
    const ladderZones = [
      {
        minX: -1.5,
        maxX: 1.5,
        minY: 0,
        maxY: roofHeight,
        minZ: -5.5,
        maxZ: -2.5,
        faceAngle: 0,
        railX: 0,
        railZ: -4.4,
      },
    ];
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones,
      worldSize,
    });

    const spawn = new THREE.Vector3(0, roofHeight, 0);
    const dest = new THREE.Vector3(0, 0, -9);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.copy(dest);

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-18, 0, -18);
    const playerVel = new THREE.Vector3();

    let reachedGround = false;
    for (let f = 0; f < 300; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
      });

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        ladderZones,
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.distanceTo(dest) < 1.5 && ai.pos.current.y < 0.5) {
        reachedGround = true;
        break;
      }
    }

    expect(reachedGround).toBe(true);
    expect(ai.ladderState.current.isClimbing).toBe(false);
    expect(ai.ladderState.current.isLadderSliding).toBe(false);
  });

  it('generates 5 well-distributed reachable flags across the map away from hider spawn', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Add a tall 12m building without a ladder in quadrant 4 -> flags must NOT spawn on its roof
    collisionGrid.insert({
      minX: 4,
      maxX: 10,
      minY: 0,
      maxY: 12.3,
      minZ: 4,
      maxZ: 10,
    });
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const hiderSpawn = new THREE.Vector3(-12, 0, -12);
    const seekerSpawn = new THREE.Vector3(12, 0, 12);
    const flags = generateDistributedFlags(graph, hiderSpawn, seekerSpawn, 5);

    expect(flags).toHaveLength(5);
    for (let i = 0; i < flags.length; i++) {
      expect(flags[i].collected).toBe(false);
      // Never in hider's starting quadrant (x < 0 && z < 0)
      expect(flags[i].x < 0 && flags[i].z < 0).toBe(false);
      // Away from map borders (worldSize=40 => half=20, margin=4.8 => |x|,|z| <= 15.2)
      expect(Math.abs(flags[i].x)).toBeLessThanOrEqual(15.5);
      expect(Math.abs(flags[i].z)).toBeLessThanOrEqual(15.5);
      // Never on top of the tall 12.3m building without a ladder
      expect(flags[i].y).toBeLessThanOrEqual(7.0);
      // Well away from hider spawn
      expect(
        Math.hypot(flags[i].x - hiderSpawn.x, flags[i].z - hiderSpawn.z),
      ).toBeGreaterThanOrEqual(7.5);
      // Well spaced from every other flag
      for (let j = i + 1; j < flags.length; j++) {
        const pairDist = Math.hypot(flags[i].x - flags[j].x, flags[i].z - flags[j].z);
        expect(pairDist).toBeGreaterThan(9.5);
      }
    }
  });

  it('normalizes biome ratios proportionally and caps effective coverage realistically', () => {
    const { shares, effectiveCoveragePct } = computeNormalizedBiomeShares({
      farm: 40,
      house: 40,
      shop: 0,
      highrise: 40,
      factory: 40,
      ruins: 40,
      bushes: 0,
      foliage: 50,
    });
    expect(effectiveCoveragePct).toBe(64);
    expect(shares.farm).toBeCloseTo(20, 4);
    expect(shares.house).toBeCloseTo(20, 4);
    expect(shares.highrise).toBeCloseTo(20, 4);
    expect(shares.factory).toBeCloseTo(20, 4);
    expect(shares.ruins).toBeCloseTo(20, 4);
    expect(shares.bushes).toBe(0);

    const sparse = computeNormalizedBiomeShares({
      farm: 0,
      house: 30,
      shop: 0,
      highrise: 0,
      factory: 0,
      ruins: 0,
      bushes: 0,
      foliage: 10,
    });
    expect(sparse.effectiveCoveragePct).toBe(30);
    expect(sparse.shares.house).toBeCloseTo(100, 4);
  });

  it('generateCityLevel with DEFAULT_MAP_PRESET generates diverse biomes, painted streets, and accessible rooftops', () => {
    const level = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize: 60,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        ratios: { ...DEFAULT_MAP_PRESET.ratios },
        riverWidth: DEFAULT_MAP_PRESET.riverWidth,
        riverFlow: DEFAULT_MAP_PRESET.riverFlow,
      },
      1,
    );

    const typeCounts = new Map<string, number>();
    for (const obj of level.objects) {
      typeCounts.set(obj.type, (typeCounts.get(obj.type) ?? 0) + 1);
    }

    // Should contain a rich mix of buildings, farms/wheat, ruins, and flowers
    const buildingTypesPresent =
      (typeCounts.get('box') ? 1 : 0) +
      (typeCounts.get('shop') ? 1 : 0) +
      (typeCounts.get('highrise') ? 1 : 0) +
      (typeCounts.get('factory') ? 1 : 0);
    expect(buildingTypesPresent).toBeGreaterThanOrEqual(2);
    expect(typeCounts.get('wheat') ?? 0).toBeGreaterThan(0);
    expect(typeCounts.get('foliage') ?? 0).toBeGreaterThan(0);
    expect(level.ladderZones.length).toBeGreaterThan(0);

    // Asphalt streets (sGrid === 2) and concrete yards (sGrid === 3) should be painted, and never overwrite water
    let streetTiles = 0;
    let concreteTiles = 0;
    let waterTiles = 0;
    for (let x = 0; x < level.sGrid.length; x++) {
      for (let z = 0; z < level.sGrid[x].length; z++) {
        const s = level.sGrid[x][z];
        if (s === 2) streetTiles++;
        if (s === 3) concreteTiles++;
        if (level.wGrid[x][z] === 1) {
          waterTiles++;
          expect(s).toBe(1);
        }
      }
    }
    expect(streetTiles).toBeGreaterThan(20);
    expect(concreteTiles).toBeGreaterThan(0);
    expect(waterTiles).toBeGreaterThan(0);
  });

  it('never generates jump edges between 1.2m fences across a farm and walks across them instead', () => {
    const worldSize = 30;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Two parallel farm fences (height 1.2m) separated by 4m of open wheat field
    for (let z = -4; z <= 4; z++) {
      collisionGrid.insert({
        minX: -2.25,
        maxX: -1.75,
        minY: 0,
        maxY: 1.2,
        minZ: z - 0.25,
        maxZ: z + 0.25,
      });
      collisionGrid.insert({
        minX: 1.75,
        maxX: 2.25,
        minY: 0,
        maxY: 1.2,
        minZ: z - 0.25,
        maxZ: z + 0.25,
      });
    }
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // Zero jump edges should exist anywhere between ground/fences on dry land
    let jumpEdgeCount = 0;
    graph.edges.forEach((edgeList) => {
      for (const e of edgeList) {
        if (e.type === 'jump') jumpEdgeCount++;
      }
    });
    expect(jumpEdgeCount).toBe(0);

    // Path across both fences must exist and use walk edges (never jump)
    const path = graph.findPath(new THREE.Vector3(-4, 0, 0), new THREE.Vector3(4, 0, 0));
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThan(1);
    for (let i = 0; i < path!.length - 1; i++) {
      expect(graph.getEdgeType(path![i], path![i + 1])).not.toBe('jump');
    }
  });
});

describe('AIController - Fluid Human-Like Navigation & Bug Fixes', () => {
  it('exits a flowing river near the downstream map edge cleanly onto dry land without path clears', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    // 4m wide river running N->S (riverOrientation = 0) along x in [-2, 2] (gx = 18..21)
    for (let gx = 18; gx <= 21; gx++) {
      for (let gz = 0; gz < worldSize; gz++) {
        wGrid[gx][gz] = 1;
      }
    }
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // Spawn inside river near the downstream map edge (z = +17.5, halfSize = 20)
    const spawn = new THREE.Vector3(0, WATER_DEPTH_LEVEL, 17.5);
    const dest = new THREE.Vector3(8, 0, 14);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.copy(dest);
    ai.stamina.current = 18; // Even starting low stamina should exit cleanly without wall-climb freeze

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-16, 0, -16);
    const playerVel = new THREE.Vector3();

    let reachedDryDest = false;
    let exitedWater = false;
    let pathClears = 0;
    let prevLen = 0;

    for (let f = 0; f < 360; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      if (prevLen > 0 && ai.path.current.length === 0) pathClears++;
      prevLen = ai.path.current.length;

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        wGrid,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        0, // N->S current pushing toward +Z edge
        4.0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.y >= -0.05 && ai.pos.current.x > 2.5) {
        exitedWater = true;
      }
      if (ai.pos.current.distanceTo(dest) < 1.5 && ai.pos.current.y >= -0.1) {
        reachedDryDest = true;
        break;
      }
    }

    expect(exitedWater).toBe(true);
    expect(reachedDryDest).toBe(true);
    expect(pathClears).toBe(0);
    expect(ai.avoidNodeIds.current.size).toBe(0);
  });

  it('walks smoothly across 1.2m farm fences without jumping, blacklisting nodes, or clearing paths', () => {
    const worldSize = 30;
    const collisionGrid = new SpatialHashGrid(worldSize);
    for (let z = -6; z <= 6; z++) {
      collisionGrid.insert({
        minX: -0.25,
        maxX: 0.25,
        minY: 0,
        maxY: 1.2,
        minZ: z - 0.5,
        maxZ: z + 0.5,
      });
    }
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const spawn = new THREE.Vector3(-4, 0, 0);
    const dest = new THREE.Vector3(4, 0, 0);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.copy(dest);

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-12, 0, -12);
    const playerVel = new THREE.Vector3();

    let jumped = false;
    let reached = false;
    let clears = 0;
    let prevLen = 0;

    for (let f = 0; f < 240; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      if (decision.aiInput.jump) jumped = true;
      if (prevLen > 0 && ai.path.current.length === 0) clears++;
      prevLen = ai.path.current.length;

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.distanceTo(dest) < 1.2) {
        reached = true;
        break;
      }
    }

    expect(reached).toBe(true);
    expect(jumped).toBe(false);
    expect(clears).toBe(0);
    expect(ai.avoidNodeIds.current.size).toBe(0);
  });

  it('paces sprint stamina smoothly with hysteresis instead of frame-to-frame run/walk flicker', () => {
    const worldSize = 60;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const spawn = new THREE.Vector3(-24, 0, 0);
    const dest = new THREE.Vector3(24, 0, 0);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.copy(dest);
    ai.stamina.current = 40;

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-25, 0, -25);
    const playerVel = new THREE.Vector3();

    let runToggleCount = 0;
    let prevRun: boolean | null = null;

    for (let f = 0; f < 240; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      if (prevRun !== null && decision.aiInput.run !== prevRun) {
        runToggleCount++;
      }
      prevRun = decision.aiInput.run;

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );
    }

    // Previously toggled dozens of times around 25% stamina; with hysteresis, <= 3 transitions over 4s
    expect(runToggleCount).toBeLessThanOrEqual(3);
  });

  it('keeps Hider silent when sneaking near Seeker out of sight and commits to escape routes without thrashing', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Wall dividing Seeker (z = -6) and Hider (z = +2)
    collisionGrid.insert({
      minX: -8,
      maxX: 8,
      minY: 0,
      maxY: 6.0,
      minZ: -3,
      maxZ: -1,
    });
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // 1. Stealth check: Seeker nearby behind wall (no LOS, ~8m away) -> Hider walks silently
    const ai = createTestAIContext(new THREE.Vector3(0, 0, 2));
    resetAIStateForRound(ai, new THREE.Vector3(0, 0, 2), graph);
    ai.hidingSpot.current.set(10, 0, 8);
    ai.pathRecalcTimer.current = 999;

    const stealthDecision = updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 2, // even round => AI is Hider
      worldSize,
      addDestinationMode: false,
      playerPos: new THREE.Vector3(0, 0, -6),
      playerVel: new THREE.Vector3(0, 0, 0),
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });

    expect(stealthDecision.isAISeeker).toBe(false);
    expect(stealthDecision.aiHasVisualContact).toBe(false);
    expect(stealthDecision.aiInput.moveDir.lengthSq()).toBeGreaterThan(0.1);
    expect(stealthDecision.aiInput.run).toBe(false);

    // 2. Escape-route commitment: Hider running away from visible Seeker keeps its safe escape target across fleeCooldown
    const aiFlee = createTestAIContext(new THREE.Vector3(0, 0, 4));
    resetAIStateForRound(aiFlee, new THREE.Vector3(0, 0, 4), graph);
    const safeEscapeSpot = new THREE.Vector3(0, 0, 17);
    aiFlee.hidingSpot.current.copy(safeEscapeSpot);
    aiFlee.pathRecalcTimer.current = 999;
    aiFlee.fleeTimer.current = 0;

    // Frame 1: build path away from Seeker at (0, 0, -0.5) (visible at z=+10 vs z=+4)
    const seekerPos = new THREE.Vector3(-4, 0, 1);
    const seekerVel = new THREE.Vector3(0, 0, 0);
    updateAIDecisionAndInput(aiFlee, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 2,
      worldSize,
      addDestinationMode: false,
      playerPos: seekerPos,
      playerVel: seekerVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });

    // Advance fleeTimer past fleeCooldown while Seeker is still behind Hider
    aiFlee.fleeTimer.current = 1.5;
    updateAIDecisionAndInput(aiFlee, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 2,
      worldSize,
      addDestinationMode: false,
      playerPos: seekerPos,
      playerVel: seekerVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });

    // Should stay committed to safeEscapeSpot instead of thrashing to a new random spot
    expect(aiFlee.hidingSpot.current.distanceTo(safeEscapeSpot)).toBeLessThan(0.01);
  });

  it('matches the exact indexed ladder when two buildings across a 2.5m alley both have ladders', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const roofHeight = 6.3;

    // Building A (West): x in [-7, -1.5], z in [-3, 3]
    collisionGrid.insert({
      minX: -7,
      maxX: -1.5,
      minY: 0,
      maxY: roofHeight,
      minZ: -3,
      maxZ: 3,
    });
    // Building B (East): x in [1.5, 7], z in [-3, 3] (3m alley between x=-1.5 and x=1.5)
    collisionGrid.insert({
      minX: 1.5,
      maxX: 7,
      minY: 0,
      maxY: roofHeight,
      minZ: -3,
      maxZ: 3,
    });

    const empty = createEmptyGrid(worldSize);
    // Ladder 0 on Building A's East face (facing -X) and Ladder 1 on Building B's West face (facing +X), <3m apart!
    const ladderZones = [
      {
        minX: -2.0,
        maxX: -0.6,
        minY: 0,
        maxY: roofHeight,
        minZ: -1.2,
        maxZ: 1.2,
        faceAngle: -Math.PI / 2,
        railX: -1.1,
        railZ: 0,
      },
      {
        minX: 0.6,
        maxX: 2.0,
        minY: 0,
        maxY: roofHeight,
        minZ: -1.2,
        maxZ: 1.2,
        faceAngle: Math.PI / 2,
        railX: 1.1,
        railZ: 0,
      },
    ];

    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones,
      worldSize,
    });

    const spawn = new THREE.Vector3(0, 0, -6);
    const destRoofB = new THREE.Vector3(4.5, roofHeight, 0);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.copy(destRoofB);

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-18, 0, -18);
    const playerVel = new THREE.Vector3();

    let reachedRoofB = false;
    for (let f = 0; f < 360; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
      });

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        ladderZones,
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.isGrounded.current && ai.pos.current.y >= roofHeight - 0.1 && ai.pos.current.x > 1.5) {
        reachedRoofB = true;
        break;
      }
    }

    expect(reachedRoofB).toBe(true);
  });

  it('navigates fluidly across a real generated city level without NaN, bounds escapes, or permanent stalls', () => {
    const worldSize = 60;
    const level = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        ratios: { ...DEFAULT_MAP_PRESET.ratios },
        riverWidth: DEFAULT_MAP_PRESET.riverWidth,
        riverFlow: DEFAULT_MAP_PRESET.riverFlow,
      },
      7,
    );
    const graph = new NavigationGraph({
      objects: level.objects,
      collisionGrid: level.collisionGrid,
      bGrid: level.bGrid,
      wGrid: level.wGrid,
      sGrid: level.sGrid,
      tGrid: level.tGrid,
      ladderZones: level.ladderZones,
      worldSize,
    });

    const wheatCells = new Set<number>();
    const half = worldSize / 2;
    for (const obj of level.objects) {
      if (obj.type === 'wheat') {
        const gx = Math.max(0, Math.min(worldSize - 1, Math.floor(obj.position[0] + half)));
        const gz = Math.max(0, Math.min(worldSize - 1, Math.floor(obj.position[2] + half)));
        wheatCells.add(gx * worldSize + gz);
      }
    }

    const spawnNode = graph.nodesArray.find((n) => !n.isWater && n.y < 0.5)!;
    const spawn = new THREE.Vector3(spawnNode.x, spawnNode.y, spawnNode.z);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-spawn.x * 0.5, 0, -spawn.z * 0.5);
    const playerVel = new THREE.Vector3();

    let totalDistance = 0;
    const prev = spawn.clone();

    for (let f = 0; f < 480; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 1, // Seeker patrolling/searching real city
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid: level.collisionGrid,
        bGrid: level.bGrid,
        wGrid: level.wGrid,
        ladderZones: level.ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
        wheatCells,
      });

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        level.collisionGrid,
        level.bGrid,
        level.wGrid,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        level.riverOrientation,
        DEFAULT_MAP_PRESET.riverFlow,
        level.ladderZones,
        decision.aiInput,
        ai.ladderState,
      );

      expect(Number.isFinite(ai.pos.current.x)).toBe(true);
      expect(Number.isFinite(ai.pos.current.y)).toBe(true);
      expect(Number.isFinite(ai.pos.current.z)).toBe(true);
      expect(Math.abs(ai.pos.current.x)).toBeLessThanOrEqual(half);
      expect(Math.abs(ai.pos.current.z)).toBeLessThanOrEqual(half);

      totalDistance += ai.pos.current.distanceTo(prev);
      prev.copy(ai.pos.current);
    }

    // Over 8 simulated seconds, Seeker must traverse meaningful ground smoothly
    expect(totalDistance).toBeGreaterThan(25.0);
  });

  it('steps directly over a continuous wall-to-wall 1.2m fence without jumping or path invalidation', () => {
    const worldSize = 30;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Continuous 1x1 cell-aligned 1.2m fence spanning the entire map width (x in [-1, 0])
    for (let z = -15; z < 15; z++) {
      collisionGrid.insert({
        minX: -1.0,
        maxX: 0.0,
        minY: 0,
        maxY: 1.2,
        minZ: z,
        maxZ: z + 1.0,
      });
    }
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const spawn = new THREE.Vector3(-4, 0, 0);
    const dest = new THREE.Vector3(4, 0, 0);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.copy(dest);

    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const playerPos = new THREE.Vector3(-12, 0, -12);
    const playerVel = new THREE.Vector3();

    let jumped = false;
    let maxY = 0;
    let reached = false;
    let clears = 0;
    let prevLen = 0;

    for (let f = 0; f < 240; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.FREE,
        currentRound: 1,
        worldSize,
        addDestinationMode: true,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      if (decision.aiInput.jump) jumped = true;
      if (prevLen > 0 && ai.path.current.length === 0) clears++;
      prevLen = ai.path.current.length;

      updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.y > maxY) maxY = ai.pos.current.y;
      if (ai.pos.current.distanceTo(dest) < 1.2) {
        reached = true;
        break;
      }
    }

    expect(reached).toBe(true);
    expect(maxY).toBeGreaterThanOrEqual(1.15);
    expect(jumped).toBe(false);
    expect(clears).toBe(0);
    expect(ai.avoidNodeIds.current.size).toBe(0);
  });

  it('turns smoothly like an analog stick instead of snapping 180 degrees in a single frame', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const ai = createTestAIContext(new THREE.Vector3(0, 0, 0));
    resetAIStateForRound(ai, new THREE.Vector3(0, 0, 0), graph);
    ai.isCustomDestination.current = true;
    ai.hidingSpot.current.set(12, 0, 0);
    ai.pathRecalcTimer.current = 999;

    const paramsBase = {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.FREE,
      currentRound: 1,
      worldSize,
      addDestinationMode: true,
      playerPos: new THREE.Vector3(-18, 0, -18),
      playerVel: new THREE.Vector3(),
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    };

    // Frame 1: heading +X
    const d1 = updateAIDecisionAndInput(ai, paramsBase);
    const dir1 = d1.aiInput.moveDir.clone().normalize();
    expect(dir1.x).toBeGreaterThan(0.95);

    // Reverse destination immediately to -X
    ai.hidingSpot.current.set(-12, 0, 0);
    ai.path.current = [];
    ai.pathRecalcTimer.current = 999;

    // Frame 2: analog steering rotates smoothly (angular step <= 0.35 rad in 1/60s), never instant 180° snap
    const d2 = updateAIDecisionAndInput(ai, paramsBase);
    const dir2 = d2.aiInput.moveDir.clone().normalize();
    const angleDelta = Math.acos(THREE.MathUtils.clamp(dir1.dot(dir2), -1, 1));
    expect(angleDelta).toBeGreaterThan(0.05);
    expect(angleDelta).toBeLessThan(0.4);
  });

  it('routes fleeing Hider around the safe side of a building away from the Seeker via threat-aware A*', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Central building x in [-2, 2], z in [-4, 4]
    collisionGrid.insert({
      minX: -2,
      maxX: 2,
      minY: 0,
      maxY: 12.0,
      minZ: -4,
      maxZ: 4,
    });
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // Start is slightly North of center (z = +1) so North route is shorter,
    // BUT Seeker is on the North side at (0, 0, +6) -> threat-aware A* must route South (z < -3)
    const start = new THREE.Vector3(-5, 0, 1);
    const goal = new THREE.Vector3(5, 0, 1);
    const threat = { x: 0, z: 6, radius: 13.0, weight: 160.0 };
    const safePath = graph.findPath(start, goal, { avoidThreat: threat });

    expect(safePath).not.toBeNull();
    expect(safePath!.length).toBeGreaterThan(2);
    const minZOnPath = Math.min(...safePath!.map((n) => n.z));
    const minDistToThreat = Math.min(...safePath!.map((n) => Math.hypot(n.x - 0, n.z - 6)));
    expect(minZOnPath).toBeLessThan(-3.5);
    expect(minDistToThreat).toBeGreaterThan(4.5);

    // Threat-aware smoothPath must also preserve clearance around the Seeker (never string-pull across threat)
    const smoothedSafe = graph.smoothPath(safePath!, collisionGrid, threat);
    for (let i = 0; i < smoothedSafe.length - 1; i++) {
      expect(
        NavigationGraph.isSegmentSafeFromThreat(
          smoothedSafe[i].x,
          smoothedSafe[i].z,
          smoothedSafe[i + 1].x,
          smoothedSafe[i + 1].z,
          threat,
        ),
      ).toBe(true);
    }
  });

  it('never stops to look back or steps toward the Seeker while actively fleeing', () => {
    const worldSize = 50;
    const collisionGrid = new SpatialHashGrid(worldSize);
    // Two street buildings creating cover opportunities without trapping Hider
    collisionGrid.insert({ minX: -12, maxX: -6, minY: 0, maxY: 6.3, minZ: 4, maxZ: 10 });
    collisionGrid.insert({ minX: 6, maxX: 12, minY: 0, maxY: 6.3, minZ: 4, maxZ: 10 });
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // Hider starts ahead of Seeker with an old hidingSpot right in front of it (about to arrive while chased)
    const spawn = new THREE.Vector3(0, 0, 0);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.hidingSpot.current.set(0, 0, 2.0);
    ai.fleeTimer.current = 5.0;
    ai.pathRecalcTimer.current = 999;

    const seekerPos = new THREE.Vector3(0, 0, -6.5);
    const seekerVel = new THREE.Vector3(0, 0, 8.0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const aiGroup = new THREE.Group();
    aiGroup.position.copy(spawn);

    let zeroMoveFrames = 0;
    let towardSeekerFrames = 0;
    let lookBackFrames = 0;
    let bodyTurnBackFrames = 0;

    for (let f = 0; f < 150; f++) {
      // Seeker actively pursues Hider at 7.2 m/s
      const toHider = ai.pos.current.clone().sub(seekerPos);
      toHider.y = 0;
      if (toHider.lengthSq() > 0.01) {
        toHider.normalize();
        seekerVel.copy(toHider).multiplyScalar(7.2);
        seekerPos.addScaledVector(toHider, 7.2 / 60);
      }

      const decision = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2, // AI is Hider
        worldSize,
        addDestinationMode: false,
        playerPos: seekerPos,
        playerVel: seekerVel,
        playerNoiseLevel: 14.0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      const moveLen = decision.aiInput.moveDir.length();
      if (moveLen < 0.05) {
        zeroMoveFrames++;
      } else if (decision.aiHasVisualContact) {
        const toSeeker = seekerPos.clone().sub(ai.pos.current);
        toSeeker.y = 0;
        if (toSeeker.lengthSq() > 0.01) {
          const dot =
            (decision.aiInput.moveDir.x / moveLen) * (toSeeker.x / toSeeker.length()) +
            (decision.aiInput.moveDir.z / moveLen) * (toSeeker.z / toSeeker.length());
          if (dot > 0.35) towardSeekerFrames++;
        }
      }

      const phys = updatePlayerPhysics(
        1 / 60,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        0.85,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      aiGroup.position.copy(ai.pos.current);
      const rotBeforeSync = aiGroup.rotation.y;
      syncAIVisualsAndGaze(
        ai,
        phys,
        decision.aiInput,
        decision.aiHasVisualContact,
        decision.aiHasHeardNoise,
        decision.isAISeeker,
        {
          dt: 1 / 60,
          status: GameStatus.PLAYING,
          mode: GameMode.HIDE_AND_SEEK,
          worldSize,
          sGrid: empty,
          playerPos: seekerPos,
          collisionGrid,
          alwaysShowAI: true,
          aiCharacterGroup: aiGroup,
          aiStaminaFill: null,
          aiStaminaGroup: null,
          playerLookAtTarget: { current: null },
          playerSeesAiRef: { current: false },
          onEmojiChange: () => {},
        },
      );
      if (ai.lookAtTarget.current === seekerPos) lookBackFrames++;
      if (Math.abs(aiGroup.rotation.y - rotBeforeSync) > 0.001) bodyTurnBackFrames++;
    }

    expect(zeroMoveFrames).toBe(0);
    expect(towardSeekerFrames).toBe(0);
    expect(lookBackFrames).toBe(0);
    expect(bodyTurnBackFrames).toBe(0);
  });
});

describe('FinalScoreboard - Match Winner Determination & Overtime Tiebreak', () => {
  it('identifies player win, AI win, tie, and Free mode correctly', () => {
    expect(determineMatchWinner(3, 1, GameMode.HIDE_AND_SEEK)).toBe('player');
    expect(determineMatchWinner(1, 3, GameMode.HIDE_AND_SEEK)).toBe('ai');
    expect(determineMatchWinner(2, 2, GameMode.HIDE_AND_SEEK)).toBe('tie');
    expect(determineMatchWinner(0, 0, GameMode.FREE)).toBe('player');
  });

  it('ends a Hide & Seek match after 4 rounds when there is no tie', () => {
    let match: MatchState = {
      currentRound: 1,
      maxRounds: BASE_MAX_ROUNDS,
      scorePlayer: 0,
      scoreAI: 0,
      roundWinners: [],
      timer: 0,
    };

    const outcomes = [true, false, true, true]; // 3-1 Player
    let lastStatus: GameStatus = GameStatus.PLAYING;
    for (const playerWon of outcomes) {
      const res = resolveRoundOutcome(match, GameMode.HIDE_AND_SEEK, playerWon);
      lastStatus = res.nextStatus;
      match = {
        ...match,
        scorePlayer: res.scorePlayer,
        scoreAI: res.scoreAI,
        maxRounds: res.maxRounds,
        roundWinners: res.roundWinners,
      };
      expect(res.enteredOvertime).toBe(false);
      if (lastStatus === GameStatus.ROUND_OVER) {
        const next = advanceToNextRound(match, GameMode.HIDE_AND_SEEK);
        expect(next.nextStatus).toBe(GameStatus.PREP);
        match = { ...match, currentRound: next.currentRound, maxRounds: next.maxRounds };
      }
    }

    expect(lastStatus).toBe(GameStatus.GAME_OVER);
    expect(match.currentRound).toBe(4);
    expect(match.maxRounds).toBe(4);
    expect(match.scorePlayer).toBe(3);
    expect(match.scoreAI).toBe(1);
    expect(determineMatchWinner(match.scorePlayer, match.scoreAI, GameMode.HIDE_AND_SEEK)).toBe(
      'player',
    );
  });

  it('adds +2 overtime rounds whenever Hide & Seek is tied after 4 rounds and repeats until untied', () => {
    let match: MatchState = {
      currentRound: 1,
      maxRounds: BASE_MAX_ROUNDS,
      scorePlayer: 0,
      scoreAI: 0,
      roundWinners: [],
      timer: 0,
    };

    // Rounds 1-4: 2-2 tie -> triggers overtime (+2 => 6)
    // Rounds 5-6: 3-3 tie -> triggers second overtime (+2 => 8)
    // Rounds 7-8: AI wins both -> 3-5 -> GAME_OVER
    const sequence = [true, false, true, false, true, false, false, false];
    const observedStatuses: GameStatus[] = [];

    for (let i = 0; i < sequence.length; i++) {
      const res = resolveRoundOutcome(match, GameMode.HIDE_AND_SEEK, sequence[i]);
      observedStatuses.push(res.nextStatus);
      match = {
        ...match,
        scorePlayer: res.scorePlayer,
        scoreAI: res.scoreAI,
        maxRounds: res.maxRounds,
        roundWinners: res.roundWinners,
      };

      if (i === 3) {
        // After round 4 (2-2)
        expect(res.nextStatus).toBe(GameStatus.ROUND_OVER);
        expect(res.enteredOvertime).toBe(true);
        expect(match.maxRounds).toBe(BASE_MAX_ROUNDS + OVERTIME_ROUNDS_STEP);
        expect(isOvertimeJustTriggered(match, GameMode.HIDE_AND_SEEK)).toBe(true);
      } else if (i === 4) {
        // After round 5 (3-2) — must still play round 6 so both sides get a turn
        expect(res.nextStatus).toBe(GameStatus.ROUND_OVER);
        expect(res.enteredOvertime).toBe(false);
        expect(match.maxRounds).toBe(6);
        expect(isOvertimeJustTriggered(match, GameMode.HIDE_AND_SEEK)).toBe(false);
      } else if (i === 5) {
        // After round 6 (3-3) — still tied, extends again by +2 => 8
        expect(res.nextStatus).toBe(GameStatus.ROUND_OVER);
        expect(res.enteredOvertime).toBe(true);
        expect(match.maxRounds).toBe(8);
        expect(isOvertimeJustTriggered(match, GameMode.HIDE_AND_SEEK)).toBe(true);
      } else if (i === 6) {
        // After round 7 (3-4) — must finish round 8
        expect(res.nextStatus).toBe(GameStatus.ROUND_OVER);
        expect(match.maxRounds).toBe(8);
      } else if (i === 7) {
        // After round 8 (3-5) — tie broken, match ends!
        expect(res.nextStatus).toBe(GameStatus.GAME_OVER);
        expect(res.enteredOvertime).toBe(false);
        expect(match.maxRounds).toBe(8);
      }

      if (res.nextStatus === GameStatus.ROUND_OVER) {
        const next = advanceToNextRound(match, GameMode.HIDE_AND_SEEK);
        expect(next.nextStatus).toBe(GameStatus.PREP);
        match = { ...match, currentRound: next.currentRound, maxRounds: next.maxRounds };
      }
    }

    expect(observedStatuses).toEqual([
      GameStatus.ROUND_OVER,
      GameStatus.ROUND_OVER,
      GameStatus.ROUND_OVER,
      GameStatus.ROUND_OVER,
      GameStatus.ROUND_OVER,
      GameStatus.ROUND_OVER,
      GameStatus.ROUND_OVER,
      GameStatus.GAME_OVER,
    ]);
    expect(match.scorePlayer).toBe(3);
    expect(match.scoreAI).toBe(5);
    expect(match.roundWinners?.length).toBe(8);
    expect(determineMatchWinner(match.scorePlayer, match.scoreAI, GameMode.HIDE_AND_SEEK)).toBe(
      'ai',
    );
  });

  it('does not trigger overtime in Free mode and honors tiebreak on advanceToNextRound', () => {
    const freeMatch: MatchState = {
      currentRound: 4,
      maxRounds: 4,
      scorePlayer: 2,
      scoreAI: 1,
      roundWinners: ['player', 'ai', 'player'],
      timer: 0,
    };
    const freeRes = resolveRoundOutcome(freeMatch, GameMode.FREE, false);
    expect(freeRes.nextStatus).toBe(GameStatus.GAME_OVER);
    expect(freeRes.maxRounds).toBe(4);
    expect(freeRes.enteredOvertime).toBe(false);

    // If advancing directly past round 4 while tied in Hide & Seek (e.g. DevTools nextRound)
    const tiedAtFour: MatchState = {
      currentRound: 4,
      maxRounds: 4,
      scorePlayer: 1,
      scoreAI: 1,
      roundWinners: ['player', 'ai'],
      timer: 0,
    };
    const transition = advanceToNextRound(tiedAtFour, GameMode.HIDE_AND_SEEK);
    expect(transition.nextStatus).toBe(GameStatus.PREP);
    expect(transition.currentRound).toBe(5);
    expect(transition.maxRounds).toBe(6);
  });

  it('crowns the player immediately as champion after winning 3 of 4 rounds (3-0 clinch)', () => {
    let match: MatchState = {
      currentRound: 1,
      maxRounds: BASE_MAX_ROUNDS,
      scorePlayer: 0,
      scoreAI: 0,
      roundWinners: [],
      timer: 0,
    };

    // Round 1: 1-0 -> must continue
    const r1 = resolveRoundOutcome(match, GameMode.HIDE_AND_SEEK, true);
    expect(r1.nextStatus).toBe(GameStatus.ROUND_OVER);
    expect(r1.clinchedEarly).toBe(false);
    expect(r1.enteredOvertime).toBe(false);
    match = {
      ...match,
      scorePlayer: r1.scorePlayer,
      scoreAI: r1.scoreAI,
      maxRounds: r1.maxRounds,
      roundWinners: r1.roundWinners,
    };
    const next2 = advanceToNextRound(match, GameMode.HIDE_AND_SEEK);
    expect(next2.nextStatus).toBe(GameStatus.PREP);
    match = { ...match, currentRound: next2.currentRound, maxRounds: next2.maxRounds };

    // Round 2: 2-0 -> still possible to reach 2-2 overtime, so must NOT clinch yet
    const r2 = resolveRoundOutcome(match, GameMode.HIDE_AND_SEEK, true);
    expect(r2.nextStatus).toBe(GameStatus.ROUND_OVER);
    expect(r2.clinchedEarly).toBe(false);
    expect(hasClinchedMatch(2, 0, 2, BASE_MAX_ROUNDS, GameMode.HIDE_AND_SEEK)).toBe(false);
    match = {
      ...match,
      scorePlayer: r2.scorePlayer,
      scoreAI: r2.scoreAI,
      maxRounds: r2.maxRounds,
      roundWinners: r2.roundWinners,
    };
    const next3 = advanceToNextRound(match, GameMode.HIDE_AND_SEEK);
    expect(next3.nextStatus).toBe(GameStatus.PREP);
    match = { ...match, currentRound: next3.currentRound, maxRounds: next3.maxRounds };

    // Round 3: 3-0 -> insurmountable lead, match ends immediately without Round 4!
    const r3 = resolveRoundOutcome(match, GameMode.HIDE_AND_SEEK, true);
    expect(r3.nextStatus).toBe(GameStatus.GAME_OVER);
    expect(r3.clinchedEarly).toBe(true);
    expect(r3.enteredOvertime).toBe(false);
    expect(r3.roundWinners).toEqual(['player', 'player', 'player']);
    expect(r3.maxRounds).toBe(BASE_MAX_ROUNDS);
    expect(determineMatchWinner(r3.scorePlayer, r3.scoreAI, GameMode.HIDE_AND_SEEK)).toBe('player');

    const guardTransition = advanceToNextRound(
      {
        ...match,
        scorePlayer: r3.scorePlayer,
        scoreAI: r3.scoreAI,
        roundWinners: r3.roundWinners,
      },
      GameMode.HIDE_AND_SEEK,
    );
    expect(guardTransition.nextStatus).toBe(GameStatus.GAME_OVER);
  });

  it('crowns the AI immediately after winning the first 3 rounds (0-3 clinch) and leaves close scores/Free mode running', () => {
    // AI sweeps 0-3 after round 3
    const aiRound3Match: MatchState = {
      currentRound: 3,
      maxRounds: BASE_MAX_ROUNDS,
      scorePlayer: 0,
      scoreAI: 2,
      roundWinners: ['ai', 'ai'],
      timer: 0,
    };
    const aiClinch = resolveRoundOutcome(aiRound3Match, GameMode.HIDE_AND_SEEK, false);
    expect(aiClinch.nextStatus).toBe(GameStatus.GAME_OVER);
    expect(aiClinch.clinchedEarly).toBe(true);
    expect(aiClinch.enteredOvertime).toBe(false);
    expect(aiClinch.roundWinners).toEqual(['ai', 'ai', 'ai']);
    expect(
      determineMatchWinner(aiClinch.scorePlayer, aiClinch.scoreAI, GameMode.HIDE_AND_SEEK),
    ).toBe('ai');

    // 2-1 or 1-2 after round 3 must still play round 4 (2-2 tiebreak remains possible)
    expect(hasClinchedMatch(2, 1, 3, BASE_MAX_ROUNDS, GameMode.HIDE_AND_SEEK)).toBe(false);
    expect(hasClinchedMatch(1, 2, 3, BASE_MAX_ROUNDS, GameMode.HIDE_AND_SEEK)).toBe(false);

    // Overtime 3-2 after round 5 of 6 must still play round 6
    expect(hasClinchedMatch(3, 2, 5, 6, GameMode.HIDE_AND_SEEK)).toBe(false);

    // Free mode ignores clinch even at 3-0 in round 3 of 4
    expect(hasClinchedMatch(3, 0, 3, BASE_MAX_ROUNDS, GameMode.FREE)).toBe(false);
    const freeAtThree = resolveRoundOutcome(
      {
        currentRound: 3,
        maxRounds: BASE_MAX_ROUNDS,
        scorePlayer: 2,
        scoreAI: 0,
        roundWinners: ['player', 'player'],
        timer: 0,
      },
      GameMode.FREE,
      true,
    );
    expect(freeAtThree.clinchedEarly).toBe(false);
    expect(freeAtThree.nextStatus).toBe(GameStatus.ROUND_OVER);
  });
});

describe('Wheat Stealth - Slow-Walk Reveal Mechanic', () => {
  it('scales wheat reveal radius by observer speed (wide when walking slowly, tight when sprinting)', () => {
    expect(getWheatRevealDistance(3.0, false, false)).toBeGreaterThanOrEqual(8.5);
    expect(getWheatRevealDistance(8.5, false, false)).toBeGreaterThanOrEqual(6.5);
    expect(getWheatRevealDistance(12.0, true, false)).toBeLessThanOrEqual(3.0);
    expect(getWheatRevealDistance(5.0, false, true)).toBeLessThanOrEqual(3.0);
  });

  it('reveals a crouched Hider in wheat when Seeker walks slowly nearby, but keeps them hidden when sprinting past', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const half = Math.floor(worldSize / 2);
    const wheatCells = new Set<number>();
    for (let x = -3; x <= 3; x++) {
      for (let z = -3; z <= 3; z++) {
        wheatCells.add((x + half) * worldSize + (z + half));
      }
    }

    const aiSpawn = new THREE.Vector3(0.5, 0, 0.5);
    const ai = createTestAIContext(aiSpawn);
    resetAIStateForRound(ai, aiSpawn, graph);
    ai.stillTimer.current = 3.0; // Crouched & hiding inside wheat

    const seekerPos = new THREE.Vector3(0.5, 0, 7.0); // 6.5m away from Hider
    const aiGroup = new THREE.Group();
    const playerSeesAiRef = { current: false };
    const idlePhys = {
      isCharging: false,
      isRolling: false,
      isGrounded: true,
      isRunning: false,
      isStumbling: false,
      effectiveStunned: false,
      pMoving: false,
      landingFactor: 0,
      fallDistance: 0,
      justLanded: false,
      isClimbing: false,
      isLadderSliding: false,
      isNearLadder: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderFaceAngle: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
      noiseLevel: 0,
    };
    const zeroInput = {
      moveDir: new THREE.Vector3(),
      jump: false,
      run: false,
      climb: false,
      charge: false,
      attemptRoll: false,
      grabLadder: false,
      ladderUp: false,
      ladderDown: false,
    };

    // 1. Sprinting past at 6.5m -> Hider stays hidden in wheat & holds nerve
    const sprintDecision = updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 2, // AI is Hider
      worldSize,
      addDestinationMode: false,
      playerPos: seekerPos,
      playerVel: new THREE.Vector3(12.0, 0, 0),
      playerNoiseLevel: 14.0,
      playerSpeed: 12.0,
      playerIsRunning: true,
      playerIsRolling: false,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      wheatCells,
    });
    expect(sprintDecision.aiHasVisualContact).toBe(false);

    syncAIVisualsAndGaze(ai, idlePhys, zeroInput, false, false, false, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      worldSize,
      sGrid: empty,
      wheatCells,
      playerPos: seekerPos,
      playerSpeed: 12.0,
      playerIsRunning: true,
      playerIsRolling: false,
      collisionGrid,
      alwaysShowAI: false,
      aiCharacterGroup: aiGroup,
      aiStaminaFill: null,
      aiStaminaGroup: null,
      playerLookAtTarget: { current: null },
      playerSeesAiRef,
      onEmojiChange: () => {},
    });
    expect(playerSeesAiRef.current).toBe(false);
    expect(aiGroup.visible).toBe(false);

    // 2. Walking slowly near wheat at 6.5m -> Player spots the Hider clearly!
    const slowDecision = updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 2, // AI is Hider
      worldSize,
      addDestinationMode: false,
      playerPos: seekerPos,
      playerVel: new THREE.Vector3(0, 0, -3.5),
      playerNoiseLevel: 4.0,
      playerSpeed: 3.5,
      playerIsRunning: false,
      playerIsRolling: false,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      wheatCells,
    });
    expect(slowDecision.aiHasVisualContact).toBe(true);

    syncAIVisualsAndGaze(ai, idlePhys, zeroInput, true, false, false, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      worldSize,
      sGrid: empty,
      wheatCells,
      playerPos: seekerPos,
      playerSpeed: 3.5,
      playerIsRunning: false,
      playerIsRolling: false,
      collisionGrid,
      alwaysShowAI: false,
      aiCharacterGroup: aiGroup,
      aiStaminaFill: null,
      aiStaminaGroup: null,
      playerLookAtTarget: { current: null },
      playerSeesAiRef,
      onEmojiChange: () => {},
    });
    expect(playerSeesAiRef.current).toBe(true);
    expect(aiGroup.visible).toBe(true);
  });

  it('applies symmetric slow-walk wheat spotting when AI is Seeker and Player hides in wheat', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const seekerSpawn = new THREE.Vector3(0.5, 0, 7.0);
    const ai = createTestAIContext(seekerSpawn);
    resetAIStateForRound(ai, seekerSpawn, graph);
    const playerPos = new THREE.Vector3(0.5, 0, 0.5); // 6.5m away, crouched in wheat

    // AI Seeker sprinting -> cannot spot player hidden in wheat at 6.5m
    ai.smoothedMoveSpeed.current = 12.0;
    ai.visualStateRef.current.isRunning = true;
    const sprintCheck = updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1, // AI is Seeker
      worldSize,
      addDestinationMode: false,
      playerPos,
      playerVel: new THREE.Vector3(),
      playerNoiseLevel: 0,
      playerHiddenInWheat: true,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });
    expect(sprintCheck.aiHasVisualContact).toBe(false);

    // AI Seeker walking slowly -> spots player hidden in wheat at 6.5m
    ai.smoothedMoveSpeed.current = 3.5;
    ai.visualStateRef.current.isRunning = false;
    const slowCheck = updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1, // AI is Seeker
      worldSize,
      addDestinationMode: false,
      playerPos,
      playerVel: new THREE.Vector3(),
      playerNoiseLevel: 0,
      playerHiddenInWheat: true,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
    });
    expect(slowCheck.aiHasVisualContact).toBe(true);
  });
});

describe('Movement Audio Tracker - Footsteps, Jumps & Landings', () => {
  it('synchronizes footstep frequency with walking vs sprinting speed and stays silent when idle or airborne', () => {
    const countSteps = (moveSpeed: number, isRunning: boolean, isGrounded: boolean) => {
      const tracker = createMovementAudioTracker();
      let steps = 0;
      for (let f = 0; f < 120; f++) {
        const ev = advanceMovementAudioTracker(tracker, {
          dt: 1 / 60,
          moveSpeed,
          velY: 0,
          isGrounded,
          isMoving: moveSpeed > 0.1,
          isRunning,
          isRolling: false,
          isStunned: false,
          isClimbing: false,
          justLanded: false,
          fallDistance: 0,
          surface: 'asphalt',
        });
        if (ev.footstep) steps++;
      }
      return steps;
    };

    const idleSteps = countSteps(0, false, true);
    const airborneSteps = countSteps(12.0, true, false);
    const slowSteps = countSteps(3.0, false, true);
    const walkSteps = countSteps(8.5, false, true);
    const sprintSteps = countSteps(12.75, true, true);

    expect(idleSteps).toBe(0);
    expect(airborneSteps).toBe(0);
    expect(slowSteps).toBe(0);
    expect(walkSteps).toBeGreaterThanOrEqual(4);
    expect(sprintSteps).toBeGreaterThan(walkSteps);
  });

  it('emits jump once on upward takeoff, ignores walk-off drops, and emits landing with fall distance', () => {
    const tracker = createMovementAudioTracker();
    const base = {
      dt: 1 / 60,
      moveSpeed: 8.5,
      velY: 0,
      isGrounded: true,
      isMoving: true,
      isRunning: false,
      isRolling: false,
      isStunned: false,
      isClimbing: false,
      justLanded: false,
      fallDistance: 0,
      surface: 'concrete' as const,
    };

    // Grounded frame
    advanceMovementAudioTracker(tracker, base);
    // Upward jump launch -> jump event fires once
    const takeoff = advanceMovementAudioTracker(tracker, { ...base, isGrounded: false, velY: 9.2 });
    expect(takeoff.jump).toBe(true);
    expect(takeoff.land).toBe(false);

    // Continued airborne frame -> does NOT re-fire jump
    const midair = advanceMovementAudioTracker(tracker, { ...base, isGrounded: false, velY: 5.0 });
    expect(midair.jump).toBe(false);

    // Touchdown -> land fires with fall distance
    const landing = advanceMovementAudioTracker(tracker, {
      ...base,
      isGrounded: true,
      justLanded: true,
      fallDistance: 3.4,
    });
    expect(landing.land).toBe(true);
    expect(landing.fallDistance).toBeCloseTo(3.4, 2);

    // Walking off a ledge (velY <= 0) -> must NOT fire jump sound
    const walkOff = advanceMovementAudioTracker(tracker, {
      ...base,
      isGrounded: false,
      velY: -0.5,
    });
    expect(walkOff.jump).toBe(false);
  });

  it('resolves surface kinds accurately from sGrid codes and elevation', () => {
    expect(resolveSurfaceKind(0, 0)).toBe('grass');
    expect(resolveSurfaceKind(1, 0)).toBe('water');
    expect(resolveSurfaceKind(0, -0.5)).toBe('water');
    expect(resolveSurfaceKind(2, 0)).toBe('asphalt');
    expect(resolveSurfaceKind(3, 0)).toBe('concrete');
    expect(resolveSurfaceKind(0, 3.3)).toBe('concrete'); // rooftop
  });
});

describe('Building Doors - Entry Detection & Directional Exit Selection', () => {
  const sampleBuilding = {
    id: 'house-1',
    type: 'box' as const,
    position: [10, 4, 20] as [number, number, number],
    scale: [6, 8, 6] as [number, number, number],
    color: '#ffffff',
    doors: [
      // South-facing door (+Z normal, rotY = 0)
      {
        pos: [0, -1.8, 3.01] as [number, number, number],
        rot: [0, 0, 0] as [number, number, number],
        type: 'standard' as const,
      },
      // East-facing door (+X normal, rotY = PI/2)
      {
        pos: [3.01, -1.8, 0] as [number, number, number],
        rot: [0, Math.PI / 2, 0] as [number, number, number],
        type: 'standard' as const,
      },
    ],
  };

  it('detects adjacent door only when standing outside and holding direction toward the door', () => {
    const { allDoors } = extractBuildingDoors([sampleBuilding]);
    expect(allDoors).toHaveLength(2);

    // Standing right outside south door (worldZ = 23.01 -> outside at z = 24.2) pushing north (0, -1)
    const found = findAdjacentDoorForEntry(10, 0, 24.2, 0, -1, allDoors);
    expect(found?.doorIndex).toBe(0);

    // Pushing away from the door (0, +1) -> should NOT enter
    expect(findAdjacentDoorForEntry(10, 0, 24.2, 0, 1, allDoors)).toBeNull();

    // Too high (e.g., on roof y = 4) -> should NOT enter
    expect(findAdjacentDoorForEntry(10, 4, 24.2, 0, -1, allDoors)).toBeNull();
  });

  it('selects the exit door matching the held directional input, with fallback to entry door', () => {
    const { doorsByBuilding } = extractBuildingDoors([sampleBuilding]);
    const doors = doorsByBuilding.get('house-1') ?? [];

    // Holding East (+1, 0) selects the East door (index 1)
    expect(selectExitDoor(doors, 1, 0, 0)?.doorIndex).toBe(1);
    // Holding South (0, +1) selects the South door (index 0)
    expect(selectExitDoor(doors, 0, 1, 1)?.doorIndex).toBe(0);
    // Neutral input falls back to entered door index
    expect(selectExitDoor(doors, 0, 0, 1)?.doorIndex).toBe(1);
  });

  it('picks the farthest exit door when fleeing away from a known threat door', () => {
    const multiDoorBuilding = {
      ...sampleBuilding,
      doors: [
        // South door (0)
        {
          pos: [0, -1.8, 3.01] as [number, number, number],
          rot: [0, 0, 0] as [number, number, number],
          type: 'standard' as const,
        },
        // East door (1)
        {
          pos: [3.01, -1.8, 0] as [number, number, number],
          rot: [0, Math.PI / 2, 0] as [number, number, number],
          type: 'standard' as const,
        },
        // North door (2) - directly opposite South door
        {
          pos: [0, -1.8, -3.01] as [number, number, number],
          rot: [0, Math.PI, 0] as [number, number, number],
          type: 'standard' as const,
        },
      ],
    };
    const { doorsByBuilding } = extractBuildingDoors([multiDoorBuilding]);
    const doors = doorsByBuilding.get('house-1') ?? [];

    // Avoiding South door (0) should pick North door (2), not East door (1)
    expect(pickFarthestExitDoor(doors, doors[0]).doorIndex).toBe(2);
    // Single-door fallback returns that only door
    expect(pickFarthestExitDoor([doors[0]], doors[0]).doorIndex).toBe(0);
  });
});

describe('SoundEffectsEngine - UI audio channel & procedural UI sounds', () => {
  it('exposes the ui volume channel, persists clamped updates, and triggers playUi safely', () => {
    const initial = soundEffects.getVolumes();
    expect(initial.ui).toBeGreaterThanOrEqual(0);
    expect(initial.ui).toBeLessThanOrEqual(1);

    const updated = soundEffects.setVolume('ui', 0.4);
    expect(updated.ui).toBeCloseTo(0.4, 5);
    expect(soundEffects.setVolume('ui', 1.5).ui).toBe(1);
    expect(soundEffects.setVolume('ui', -0.2).ui).toBe(0);

    const kinds: UiSoundKind[] = [
      'click',
      'select',
      'confirm',
      'back',
      'tab',
      'dice',
      'pause',
      'resume',
      'slider',
      'toggle',
    ];
    expect(() => {
      soundEffects.setVolume('ui', 0.75);
      for (const k of kinds) {
        soundEffects.playUi(k, { pitch: 0.5 });
      }
      soundEffects.playVolumePreview('ui');
    }).not.toThrow();

    soundEffects.setVolume('ui', initial.ui);
  });
});

describe('AIController - Hider Ladder Descent Ambush Retreat', () => {
  const buildTwoLadderArena = () => {
    const worldSize = 40;
    const roofHeight = 6.3;
    const collisionGrid = new SpatialHashGrid(worldSize);
    collisionGrid.insert({
      minX: -4,
      maxX: 4,
      minY: 0,
      maxY: roofHeight,
      minZ: -4,
      maxZ: 4,
    });
    const empty = createEmptyGrid(worldSize);
    const ladderZones = [
      {
        minX: -1.5,
        maxX: 1.5,
        minY: 0,
        maxY: roofHeight,
        minZ: -5.5,
        maxZ: -2.5,
        faceAngle: 0,
        railX: 0,
        railZ: -4.4,
      },
      {
        minX: -1.5,
        maxX: 1.5,
        minY: 0,
        maxY: roofHeight,
        minZ: 2.5,
        maxZ: 5.5,
        faceAngle: Math.PI,
        railX: 0,
        railZ: 4.4,
      },
    ];
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones,
      worldSize,
    });
    return { worldSize, roofHeight, collisionGrid, empty, ladderZones, graph };
  };

  it('aborts mid-descent when Seeker waits below (even with assist > 0), climbs back to roof, and reroutes away', () => {
    const { worldSize, roofHeight, collisionGrid, empty, ladderZones, graph } =
      buildTwoLadderArena();
    const spawn = new THREE.Vector3(0, 4.2, -4.4);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);

    ai.isGrounded.current = false;
    ai.ladderState.current.isLadderSliding = true;
    ai.airTimeHighPoint.current = roofHeight;
    ai.path.current = [
      { id: 'ladder_foot_0', x: 0, y: 0, z: -4.4, edgeType: 'ladder' },
      { id: 'ladder_ground_0', x: 0, y: 0, z: -5.4, edgeType: 'walk' },
    ];
    ai.pathIndex.current = 0;
    ai.hidingSpot.current.set(0, 0, -10);

    const playerPos = new THREE.Vector3(0, 0, -7.0);
    const playerVel = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const dt = 1 / 60;

    let minY = ai.pos.current.y;
    let sawRoofGrounded = false;
    let avoidedSouthOnRoof = false;

    for (let f = 0; f < 240; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2,
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
        assist: 0.8,
      });

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        ladderZones,
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.z < -2.0 && ai.pos.current.y < minY) {
        minY = ai.pos.current.y;
      }
      if (
        ai.isGrounded.current &&
        ai.pos.current.y >= roofHeight - 0.1 &&
        !ai.ladderState.current.isClimbing
      ) {
        sawRoofGrounded = true;
        if (
          ai.avoidNodeIds.current.has('ladder_foot_0') &&
          ai.avoidNodeIds.current.has('ladder_top_0')
        ) {
          avoidedSouthOnRoof = true;
        }
      }
    }

    expect(minY).toBeGreaterThan(1.5);
    expect(sawRoofGrounded).toBe(true);
    expect(avoidedSouthOnRoof).toBe(true);
    expect(ai.pos.current.z).toBeGreaterThan(0.5);
  });

  it('aborts immediately from ladder_top before mounting downward when Seeker waits below', () => {
    const { worldSize, roofHeight, collisionGrid, empty, ladderZones, graph } =
      buildTwoLadderArena();
    const spawn = new THREE.Vector3(0, roofHeight, -3.9);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);

    ai.isGrounded.current = true;
    ai.path.current = [
      { id: 'ladder_top_0', x: 0, y: roofHeight, z: -3.9, edgeType: 'walk' },
      { id: 'ladder_foot_0', x: 0, y: 0, z: -4.4, edgeType: 'ladder' },
      { id: 'ladder_ground_0', x: 0, y: 0, z: -5.4, edgeType: 'walk' },
    ];
    ai.pathIndex.current = 0;
    ai.hidingSpot.current.set(0, 0, -10);

    const playerPos = new THREE.Vector3(0, 0, -7.5);
    const playerVel = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const dt = 1 / 60;

    let firstFrameGrab = true;
    let firstFrameDown = true;

    for (let f = 0; f < 120; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2,
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
      });

      if (f === 0) {
        firstFrameGrab = decision.aiInput.grabLadder;
        firstFrameDown = decision.aiInput.ladderDown;
      }

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        ladderZones,
        decision.aiInput,
        ai.ladderState,
      );
    }

    expect(firstFrameGrab).toBe(false);
    expect(firstFrameDown).toBe(false);
    expect(ai.avoidNodeIds.current.has('ladder_foot_0')).toBe(true);
    expect(ai.pos.current.z).toBeGreaterThan(-3.0);
  });

  it('recovers stamina while hanging mid-retreat and still climbs safely back to roof without dropping', () => {
    const { worldSize, roofHeight, collisionGrid, empty, ladderZones, graph } =
      buildTwoLadderArena();
    const spawn = new THREE.Vector3(0, 3.8, -4.4);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);

    ai.isGrounded.current = false;
    ai.ladderState.current.isLadderSliding = true;
    ai.stamina.current = 0;
    ai.airTimeHighPoint.current = roofHeight;
    ai.path.current = [
      { id: 'ladder_foot_0', x: 0, y: 0, z: -4.4, edgeType: 'ladder' },
      { id: 'ladder_ground_0', x: 0, y: 0, z: -5.4, edgeType: 'walk' },
    ];
    ai.pathIndex.current = 0;
    ai.hidingSpot.current.set(0, 0, -10);

    const playerPos = new THREE.Vector3(0, 0, -7.0);
    const playerVel = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const dt = 1 / 60;

    let sawHanging = false;
    let sawRoofGrounded = false;
    let minY = ai.pos.current.y;

    for (let f = 0; f < 300; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2,
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
      });

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        ladderZones,
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.ladderState.current.isLadderHanging) sawHanging = true;
      if (ai.pos.current.z < -2.0 && ai.pos.current.y < minY) minY = ai.pos.current.y;
      if (
        ai.isGrounded.current &&
        ai.pos.current.y >= roofHeight - 0.1 &&
        !ai.ladderState.current.isClimbing
      ) {
        sawRoofGrounded = true;
        break;
      }
    }

    expect(sawHanging).toBe(true);
    expect(minY).toBeGreaterThan(1.5);
    expect(sawRoofGrounded).toBe(true);
  });

  it('completes ladder descent normally when Seeker is out of sight behind the building', () => {
    const { worldSize, roofHeight, collisionGrid, empty, ladderZones, graph } =
      buildTwoLadderArena();
    const spawn = new THREE.Vector3(0, 4.2, -4.4);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);

    ai.isGrounded.current = false;
    ai.ladderState.current.isLadderSliding = true;
    ai.airTimeHighPoint.current = roofHeight;
    ai.path.current = [
      { id: 'ladder_foot_0', x: 0, y: 0, z: -4.4, edgeType: 'ladder' },
      { id: 'ladder_ground_0', x: 0, y: 0, z: -5.4, edgeType: 'walk' },
    ];
    ai.pathIndex.current = 0;
    ai.hidingSpot.current.set(0, 0, -10);

    const playerPos = new THREE.Vector3(0, 0, 18.0);
    const playerVel = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const dt = 1 / 60;

    let landedGround = false;

    for (let f = 0; f < 180; f++) {
      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2,
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones,
        navGraph: graph,
        onEmojiChange: () => {},
      });

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        ladderZones,
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.isGrounded.current && ai.pos.current.y <= 0.35) {
        landedGround = true;
        break;
      }
    }

    expect(landedGround).toBe(true);
    expect(ai.avoidNodeIds.current.has('ladder_top_0')).toBe(false);
  });
});

describe('AIController - Map Border Corner Avoidance & Breakout', () => {
  it('evaluateHidingSpots avoids map border corners when chased diagonally toward a corner', () => {
    const worldSize = 60;
    const halfSize = worldSize / 2;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const seekerPos = new THREE.Vector3(4, 0, 4);
    const aiPos = new THREE.Vector3(12, 0, 12);
    const seekerVel = new THREE.Vector3(5, 0, 5);

    for (let trial = 0; trial < 10; trial++) {
      const spot = graph.evaluateHidingSpots(seekerPos, aiPos, collisionGrid, seekerVel, 100);
      expect(spot).not.toBeNull();
      expect(getMapCornerFactor(spot!.x, spot!.z, halfSize)).toBeLessThan(0.12);
    }
  });

  it('evaluateHidingSpots breaks out laterally when already pinned near a map corner', () => {
    const worldSize = 60;
    const halfSize = worldSize / 2;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const seekerPos = new THREE.Vector3(15, 0, 15);
    const aiPos = new THREE.Vector3(23, 0, 23);
    const seekerVel = new THREE.Vector3(4, 0, 4);

    for (let trial = 0; trial < 10; trial++) {
      const spot = graph.evaluateHidingSpots(seekerPos, aiPos, collisionGrid, seekerVel, 100);
      expect(spot).not.toBeNull();
      expect(getMapCornerFactor(spot!.x, spot!.z, halfSize)).toBeLessThan(0.12);
    }
  });

  it('end-to-end chase curves laterally away from (+25, +25) instead of running into the corner', () => {
    const worldSize = 50;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const spawn = new THREE.Vector3(14, 0, 14);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.fleeTimer.current = 5.0;

    const seekerPos = new THREE.Vector3(5, 0, 5);
    const seekerVel = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const dt = 1 / 60;

    let enteredDeepCorner = false;
    let minDist = Infinity;

    for (let f = 0; f < 240; f++) {
      const toHiderX = ai.pos.current.x - seekerPos.x;
      const toHiderZ = ai.pos.current.z - seekerPos.z;
      const len = Math.hypot(toHiderX, toHiderZ) || 1;
      seekerVel.set((toHiderX / len) * 7.5, 0, (toHiderZ / len) * 7.5);
      seekerPos.x += seekerVel.x * dt;
      seekerPos.z += seekerVel.z * dt;

      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2,
        worldSize,
        addDestinationMode: false,
        playerPos: seekerPos,
        playerVel: seekerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.x > 21.5 && ai.pos.current.z > 21.5) {
        enteredDeepCorner = true;
      }
      const dist = Math.hypot(ai.pos.current.x - seekerPos.x, ai.pos.current.z - seekerPos.z);
      if (dist < minDist) minDist = dist;
    }

    expect(enteredDeepCorner).toBe(false);
    expect(minDist).toBeGreaterThan(1.5);
  });

  it('end-to-end corner breakout escapes cleanly when Hider starts near a map corner', () => {
    const worldSize = 50;
    const halfSize = worldSize / 2;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const spawn = new THREE.Vector3(20, 0, 20);
    const ai = createTestAIContext(spawn);
    resetAIStateForRound(ai, spawn, graph);
    ai.fleeTimer.current = 5.0;

    const seekerPos = new THREE.Vector3(11, 0, 11);
    const seekerVel = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera();
    const keys = { current: {} };
    const dt = 1 / 60;

    let retreatedIntoTip = false;
    let minDist = Infinity;

    for (let f = 0; f < 180; f++) {
      const toHiderX = ai.pos.current.x - seekerPos.x;
      const toHiderZ = ai.pos.current.z - seekerPos.z;
      const len = Math.hypot(toHiderX, toHiderZ) || 1;
      seekerVel.set((toHiderX / len) * 7.0, 0, (toHiderZ / len) * 7.0);
      seekerPos.x += seekerVel.x * dt;
      seekerPos.z += seekerVel.z * dt;

      const decision = updateAIDecisionAndInput(ai, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 2,
        worldSize,
        addDestinationMode: false,
        playerPos: seekerPos,
        playerVel: seekerVel,
        playerNoiseLevel: 0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
      });

      updatePlayerPhysics(
        dt,
        ai.pos.current,
        ai.vel.current,
        ai.isGrounded,
        ai.isCharging,
        ai.landingAnimTimer,
        ai.jumpDelayTimer,
        ai.airTimeHighPoint,
        ai.stamina,
        ai.stunTimer,
        ai.stunTimer.current > 0,
        keys,
        ai.lastDir,
        ai.jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        decision.aiCanMove,
        ai.rollTimer,
        ai.jumpBufferTimer,
        ai.isRolling,
        ai.stumbleTimer,
        ai.stumbleVelocity,
        camera,
        ai.lastFallDist,
        -1,
        0,
        [],
        decision.aiInput,
        ai.ladderState,
      );

      if (ai.pos.current.x > 23.2 && ai.pos.current.z > 23.2) {
        retreatedIntoTip = true;
      }
      const dist = Math.hypot(ai.pos.current.x - seekerPos.x, ai.pos.current.z - seekerPos.z);
      if (dist < minDist) minDist = dist;
    }

    expect(retreatedIntoTip).toBe(false);
    expect(getMapCornerFactor(ai.pos.current.x, ai.pos.current.z, halfSize)).toBeLessThan(0.08);
    expect(minDist).toBeGreaterThan(1.5);
  });
});

describe('Adaptive Difficulty - Dynamic Relief & Natural AI Imperfections', () => {
  it('computes adaptive assist progression on losses, gradual win decay, and rematch carry-over', () => {
    let assist = 0;
    assist = computeNextAdaptiveAssist(assist, false, 0, 1);
    expect(assist).toBeCloseTo(0.55, 5);
    assist = computeNextAdaptiveAssist(assist, false, 0, 2);
    expect(assist).toBeCloseTo(0.85, 5);
    assist = computeNextAdaptiveAssist(assist, false, 0, 3);
    expect(assist).toBeCloseTo(1.0, 5);

    // Trailing win decays gently (-0.2), tied win (-0.3), leading win (-0.45)
    assist = computeNextAdaptiveAssist(assist, true, 1, 3);
    expect(assist).toBeCloseTo(0.8, 5);
    assist = computeNextAdaptiveAssist(assist, true, 2, 2);
    expect(assist).toBeCloseTo(0.5, 5);
    assist = computeNextAdaptiveAssist(assist, true, 3, 2);
    expect(assist).toBeCloseTo(0.05, 5);
    assist = computeNextAdaptiveAssist(assist, true, 4, 2);
    expect(assist).toBe(0);

    // Rematch carry-over
    expect(decayAssistForNewMatch(0.85, 'ai')).toBeCloseTo(0.7225, 4);
    expect(decayAssistForNewMatch(0.4, 'ai')).toBeCloseTo(0.5, 4);
    expect(decayAssistForNewMatch(0.85, 'player')).toBe(0);
    expect(decayAssistForNewMatch(0.8, null)).toBeCloseTo(0.4, 4);
  });

  it('applies both visual and audio reaction delays for Seeker and Hider when assist = 0.8 vs instant at assist = 0', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });
    const playerPos = new THREE.Vector3(0, 0, -8);
    const playerVel = new THREE.Vector3(0, 0, 0);
    const dt = 0.1;

    for (const currentRound of [1, 2]) {
      const aiZero = createTestAIContext(new THREE.Vector3(0, 0, 0));
      resetAIStateForRound(aiZero, new THREE.Vector3(0, 0, 0), graph);
      const firstZero = updateAIDecisionAndInput(aiZero, {
        dt,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound,
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 14.0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
        assist: 0,
      });
      expect(firstZero.aiHasVisualContact).toBe(true);
      expect(firstZero.aiHasHeardNoise).toBe(true);

      const aiAssisted = createTestAIContext(new THREE.Vector3(0, 0, 0));
      resetAIStateForRound(aiAssisted, new THREE.Vector3(0, 0, 0), graph);
      const sawFrames: boolean[] = [];
      const heardFrames: boolean[] = [];
      for (let i = 0; i < 10; i++) {
        const res = updateAIDecisionAndInput(aiAssisted, {
          dt,
          status: GameStatus.PLAYING,
          mode: GameMode.HIDE_AND_SEEK,
          currentRound,
          worldSize,
          addDestinationMode: false,
          playerPos,
          playerVel,
          playerNoiseLevel: 14.0,
          collisionGrid,
          bGrid: empty,
          wGrid: empty,
          ladderZones: [],
          navGraph: graph,
          onEmojiChange: () => {},
          assist: 0.8,
        });
        sawFrames.push(res.aiHasVisualContact);
        heardFrames.push(res.aiHasHeardNoise);
      }
      // At dt=0.1 and assist=0.8: noise threshold = 0.52s (~step 6), sight threshold = 0.76s (~step 8)
      expect(heardFrames[0]).toBe(false);
      expect(heardFrames[3]).toBe(false);
      expect(heardFrames[6]).toBe(true);
      expect(sawFrames[0]).toBe(false);
      expect(sawFrames[5]).toBe(false);
      expect(sawFrames[9]).toBe(true);
    }
  });

  it('disables Seeker predictive interception lead and abandons blind local search earlier when assist = 0.9', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    collisionGrid.insert({ minX: -2, maxX: 2, minY: 0, maxY: 6.3, minZ: 4, maxZ: 8 });
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // 1. Predictive interception lead disabled when assist = 0.9 vs enabled when assist = 0
    const fastPos = new THREE.Vector3(0, 0, -10);
    const fastVel = new THREE.Vector3(10, 0, 0);

    const seekerNormal = createTestAIContext(new THREE.Vector3(0, 0, 0));
    resetAIStateForRound(seekerNormal, new THREE.Vector3(0, 0, 0), graph);
    updateAIDecisionAndInput(seekerNormal, {
      dt: 0.1,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1,
      worldSize,
      addDestinationMode: false,
      playerPos: fastPos,
      playerVel: fastVel,
      playerNoiseLevel: 14.0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      assist: 0,
    });
    expect(seekerNormal.targetPosRef.current.x).toBeGreaterThan(fastPos.x + 1.0);

    const seekerAssisted = createTestAIContext(new THREE.Vector3(0, 0, 0));
    resetAIStateForRound(seekerAssisted, new THREE.Vector3(0, 0, 0), graph);
    for (let i = 0; i < 12; i++) {
      updateAIDecisionAndInput(seekerAssisted, {
        dt: 0.1,
        status: GameStatus.PLAYING,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 1,
        worldSize,
        addDestinationMode: false,
        playerPos: fastPos,
        playerVel: fastVel,
        playerNoiseLevel: 14.0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
        assist: 0.9,
      });
    }
    expect(seekerAssisted.targetPosRef.current.x).toBeCloseTo(fastPos.x, 5);

    // 2. Blind local search gives up sooner at assist = 0.9 (maxSearchTime = 12 - 0.9*5.5 = 7.05s)
    const behindWallPos = new THREE.Vector3(0, 0, 12);
    const quietVel = new THREE.Vector3(0, 0, 0);
    const makeSearcher = () => {
      const ctx = createTestAIContext(new THREE.Vector3(0, 0, 0));
      resetAIStateForRound(ctx, new THREE.Vector3(0, 0, 0), graph);
      ctx.hasLastKnownPlayerPos.current = true;
      ctx.lastKnownPlayerPos.current.set(0, 0, 12);
      ctx.searchTimer.current = 7.4;
      return ctx;
    };
    const sNormal = makeSearcher();
    const sAssist = makeSearcher();
    updateAIDecisionAndInput(sNormal, {
      dt: 0.1,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1,
      worldSize,
      addDestinationMode: false,
      playerPos: behindWallPos,
      playerVel: quietVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      assist: 0,
    });
    updateAIDecisionAndInput(sAssist, {
      dt: 0.1,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1,
      worldSize,
      addDestinationMode: false,
      playerPos: behindWallPos,
      playerVel: quietVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      assist: 0.9,
    });
    expect(sNormal.hasLastKnownPlayerPos.current).toBe(true);
    expect(sAssist.hasLastKnownPlayerPos.current).toBe(false);
  });

  it('produces frequent mistimed landing rolls and periodic sprint breathers at assist = 1.0 vs assist = 0', () => {
    const worldSize = 60;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    // 1. Roll mistiming over 40 airborne events
    const countRollMisses = (assist: number) => {
      const ctx = createTestAIContext(new THREE.Vector3(0, 0, 0));
      resetAIStateForRound(ctx, new THREE.Vector3(0, 0, 0), graph);
      let misses = 0;
      for (let i = 0; i < 40; i++) {
        ctx.isGrounded.current = true;
        ctx.pos.current.y = 0;
        ctx.vel.current.y = 0;
        updateAIDecisionAndInput(ctx, {
          dt: 1 / 60,
          status: GameStatus.PLAYING,
          mode: GameMode.HIDE_AND_SEEK,
          currentRound: 1,
          worldSize,
          addDestinationMode: false,
          playerPos: new THREE.Vector3(0, 0, 15),
          playerVel: new THREE.Vector3(),
          playerNoiseLevel: 14.0,
          collisionGrid,
          bGrid: empty,
          wGrid: empty,
          ladderZones: [],
          navGraph: graph,
          onEmojiChange: () => {},
          assist,
        });

        ctx.isGrounded.current = false;
        ctx.pos.current.y = 5;
        ctx.vel.current.y = -4;
        ctx.airTimeHighPoint.current = 8;
        const airDec = updateAIDecisionAndInput(ctx, {
          dt: 1 / 60,
          status: GameStatus.PLAYING,
          mode: GameMode.HIDE_AND_SEEK,
          currentRound: 1,
          worldSize,
          addDestinationMode: false,
          playerPos: new THREE.Vector3(0, 0, 15),
          playerVel: new THREE.Vector3(),
          playerNoiseLevel: 14.0,
          collisionGrid,
          bGrid: empty,
          wGrid: empty,
          ladderZones: [],
          navGraph: graph,
          onEmojiChange: () => {},
          assist,
        });
        if (!airDec.aiInput.attemptRoll) misses++;
      }
      return misses;
    };

    expect(countRollMisses(0)).toBe(0);
    const assistedMisses = countRollMisses(1.0);
    expect(assistedMisses).toBeGreaterThanOrEqual(16);
    expect(assistedMisses).toBeLessThanOrEqual(38);

    // 2. Periodic sprint breathers during a sustained 5.5s straight open-field chase
    const runChase = (assist: number) => {
      const ctx = createTestAIContext(new THREE.Vector3(0, 0, -24));
      resetAIStateForRound(ctx, new THREE.Vector3(0, 0, -24), graph);
      const cam = new THREE.PerspectiveCamera();
      const keys = { current: {} };
      let walkFramesWithStamina = 0;
      for (let f = 0; f < 330; f++) {
        ctx.stamina.current = 90; // Keep stamina ample so only periodic sprint breathers drop run
        ctx.isExhausted.current = false;
        const dec = updateAIDecisionAndInput(ctx, {
          dt: 1 / 60,
          status: GameStatus.PLAYING,
          mode: GameMode.HIDE_AND_SEEK,
          currentRound: 1,
          worldSize,
          addDestinationMode: false,
          playerPos: new THREE.Vector3(0, 0, 20),
          playerVel: new THREE.Vector3(),
          playerNoiseLevel: 14.0,
          collisionGrid,
          bGrid: empty,
          wGrid: empty,
          ladderZones: [],
          navGraph: graph,
          onEmojiChange: () => {},
          assist,
        });
        if (f >= 75 && dec.aiInput.moveDir.lengthSq() > 0.1 && !dec.aiInput.run) {
          walkFramesWithStamina++;
        }
        updatePlayerPhysics(
          1 / 60,
          ctx.pos.current,
          ctx.vel.current,
          ctx.isGrounded,
          ctx.isCharging,
          ctx.landingAnimTimer,
          ctx.jumpDelayTimer,
          ctx.airTimeHighPoint,
          ctx.stamina,
          ctx.stunTimer,
          ctx.stunTimer.current > 0,
          keys,
          ctx.lastDir,
          ctx.jumpPressedPrev,
          1.0,
          collisionGrid,
          empty,
          empty,
          worldSize,
          dec.aiCanMove,
          ctx.rollTimer,
          ctx.jumpBufferTimer,
          ctx.isRolling,
          ctx.stumbleTimer,
          ctx.stumbleVelocity,
          cam,
          ctx.lastFallDist,
          -1,
          0,
          [],
          dec.aiInput,
          ctx.ladderState,
        );
      }
      return walkFramesWithStamina;
    };

    expect(runChase(0)).toBe(0);
    expect(runChase(1.0)).toBeGreaterThan(15);
  });
});

describe('Prep Countdown Sensory Isolation (Seeker Cannot See or Hear Hider)', () => {
  it('disables opponent perception strictly during Hide & Seek PREP countdown', () => {
    expect(isOpponentPerceptibleToPlayer(GameStatus.PREP, GameMode.HIDE_AND_SEEK)).toBe(false);
    expect(isOpponentPerceptibleToPlayer(GameStatus.PLAYING, GameMode.HIDE_AND_SEEK)).toBe(true);
    expect(isOpponentPerceptibleToPlayer(GameStatus.PREP, GameMode.FREE)).toBe(true);
  });

  it('keeps AI Hider invisible to Player Seeker during PREP even at 4m in clear line of sight', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const aiSpawn = new THREE.Vector3(0, 0, 4);
    const ai = createTestAIContext(aiSpawn);
    resetAIStateForRound(ai, aiSpawn, graph);

    const playerPos = new THREE.Vector3(0, 0, 0);
    const aiGroup = new THREE.Group();
    aiGroup.visible = true;
    const playerSeesAiRef = { current: true };
    const playerLookAtTarget = {
      current: ai.pos.current as THREE.Vector3 | null,
    };
    const idlePhys = {
      isCharging: false,
      isRolling: false,
      isGrounded: true,
      isRunning: false,
      isStumbling: false,
      effectiveStunned: false,
      pMoving: false,
      landingFactor: 0,
      fallDistance: 0,
      justLanded: false,
      isClimbing: false,
      isLadderSliding: false,
      isNearLadder: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderFaceAngle: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
      noiseLevel: 0,
    };
    const zeroInput = {
      moveDir: new THREE.Vector3(),
      jump: false,
      run: false,
      climb: false,
      charge: false,
      attemptRoll: false,
      grabLadder: false,
      ladderUp: false,
      ladderDown: false,
    };

    syncAIVisualsAndGaze(ai, idlePhys, zeroInput, false, false, false, {
      dt: 1 / 60,
      status: GameStatus.PREP,
      mode: GameMode.HIDE_AND_SEEK,
      worldSize,
      sGrid: empty,
      playerPos,
      collisionGrid,
      alwaysShowAI: false,
      aiCharacterGroup: aiGroup,
      aiStaminaFill: null,
      aiStaminaGroup: null,
      playerLookAtTarget,
      playerSeesAiRef,
      onEmojiChange: () => {},
    });

    expect(aiGroup.visible).toBe(false);
    expect(playerSeesAiRef.current).toBe(false);
    expect(playerLookAtTarget.current).toBeNull();

    syncAIVisualsAndGaze(ai, idlePhys, zeroInput, false, false, false, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      worldSize,
      sGrid: empty,
      playerPos,
      collisionGrid,
      alwaysShowAI: false,
      aiCharacterGroup: aiGroup,
      aiStaminaFill: null,
      aiStaminaGroup: null,
      playerLookAtTarget,
      playerSeesAiRef,
      onEmojiChange: () => {},
    });

    expect(aiGroup.visible).toBe(true);
    expect(playerSeesAiRef.current).toBe(true);
    expect(playerLookAtTarget.current).toBe(ai.pos.current);
  });

  it('prevents AI Seeker from seeing, hearing, turning toward, or remembering Player Hider during PREP', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const aiSpawn = new THREE.Vector3(0, 0, 0);
    const ai = createTestAIContext(aiSpawn);
    resetAIStateForRound(ai, aiSpawn, graph);

    const playerPos = new THREE.Vector3(0, 0, 4);
    const playerVel = new THREE.Vector3(10, 0, 0);
    const aiGroup = new THREE.Group();
    const idlePhys = {
      isCharging: false,
      isRolling: false,
      isGrounded: true,
      isRunning: false,
      isStumbling: false,
      effectiveStunned: false,
      pMoving: false,
      landingFactor: 0,
      fallDistance: 0,
      justLanded: false,
      isClimbing: false,
      isLadderSliding: false,
      isNearLadder: false,
      isLadderHanging: false,
      isLadderMounting: false,
      ladderFaceAngle: 0,
      isWallClimbing: false,
      wallClimbProgress: 0,
      noiseLevel: 0,
    };

    for (let f = 0; f < 30; f++) {
      const dec = updateAIDecisionAndInput(ai, {
        dt: 1 / 60,
        status: GameStatus.PREP,
        mode: GameMode.HIDE_AND_SEEK,
        currentRound: 1, // AI is Seeker
        worldSize,
        addDestinationMode: false,
        playerPos,
        playerVel,
        playerNoiseLevel: 22.0,
        collisionGrid,
        bGrid: empty,
        wGrid: empty,
        ladderZones: [],
        navGraph: graph,
        onEmojiChange: () => {},
        playerSpeed: 10,
        playerIsRunning: true,
      });

      syncAIVisualsAndGaze(
        ai,
        idlePhys,
        dec.aiInput,
        dec.aiHasVisualContact,
        dec.aiHasHeardNoise,
        dec.isAISeeker,
        {
          dt: 1 / 60,
          status: GameStatus.PREP,
          mode: GameMode.HIDE_AND_SEEK,
          worldSize,
          sGrid: empty,
          playerPos,
          collisionGrid,
          alwaysShowAI: false,
          aiCharacterGroup: aiGroup,
          aiStaminaFill: null,
          aiStaminaGroup: null,
          playerLookAtTarget: { current: null },
          playerSeesAiRef: { current: false },
          onEmojiChange: () => {},
        },
      );

      expect(dec.aiCanMove).toBe(false);
      expect(dec.aiHasVisualContact).toBe(false);
      expect(dec.aiHasHeardNoise).toBe(false);
      expect(ai.hasLastKnownPlayerPos.current).toBe(false);
      expect(ai.heardEmojiTimer.current).toBe(0);
      expect(ai.lookAtTarget.current).toBeNull();
      expect(aiGroup.rotation.y).toBe(0);
    }

    // Move Player behind an occluding wall and stay silent, then transition to PLAYING
    collisionGrid.insert({ minX: -6, maxX: 6, minY: 0, maxY: 6, minZ: 4.5, maxZ: 5.5 });
    playerPos.set(0, 0, 10);
    playerVel.set(0, 0, 0);

    const playDec = updateAIDecisionAndInput(ai, {
      dt: 1 / 60,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1,
      worldSize,
      addDestinationMode: false,
      playerPos,
      playerVel,
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      playerSpeed: 0,
      playerIsRunning: false,
    });

    expect(ai.hasLastKnownPlayerPos.current).toBe(false);
    expect(playDec.aiHasVisualContact).toBe(false);
    expect(playDec.aiHasHeardNoise).toBe(false);
  });
});

describe('Building Occlusion - Rooftop Visibility', () => {
  it('detects rooftop positions accurately across rectangular and L-shaped buildings without false positives on ground or ladders', () => {
    const rectBox = { minX: -5, minY: 0, minZ: -5, maxX: 5, maxY: 6.3, maxZ: 5 };
    const rectBuilding: BuildingOcclusionEntry = {
      id: 'rect-bldg',
      outerBox: rectBox,
      boxes: [rectBox],
    };

    // Standing on roof, jumping above roof, standing on an AC prop, or leaning on overhang edge -> true
    expect(isPositionOnTopOfBuilding({ x: 0, y: 6.3, z: 0 }, rectBuilding)).toBe(true);
    expect(isPositionOnTopOfBuilding({ x: 0, y: 9.0, z: 0 }, rectBuilding)).toBe(true);
    expect(isPositionOnTopOfBuilding({ x: 2, y: 7.8, z: -2 }, rectBuilding)).toBe(true);
    expect(isPositionOnTopOfBuilding({ x: 5.35, y: 6.3, z: 0 }, rectBuilding)).toBe(true);

    // On ground behind building or partway up a back ladder -> false
    expect(isPositionOnTopOfBuilding({ x: 0, y: 0, z: -6 }, rectBuilding)).toBe(false);
    expect(isPositionOnTopOfBuilding({ x: -5.2, y: 3.0, z: 0 }, rectBuilding)).toBe(false);

    // L-shaped footprint: [0..10] x [0..4] plus [0..4] x [4..10], missing courtyard [4..10] x [4..10]
    const lBuilding: BuildingOcclusionEntry = {
      id: 'l-bldg',
      outerBox: { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 6.3, maxZ: 10 },
      boxes: [
        { minX: 0, minY: 0, minZ: 0, maxX: 10, maxY: 6.3, maxZ: 4 },
        { minX: 0, minY: 0, minZ: 4, maxX: 4, maxY: 6.3, maxZ: 10 },
      ],
    };

    // On roof wing -> true; high inside courtyard notch outside horizontal margin -> false; ground inside notch -> false
    expect(isPositionOnTopOfBuilding({ x: 2, y: 6.3, z: 8 }, lBuilding)).toBe(true);
    expect(isPositionOnTopOfBuilding({ x: 8, y: 6.3, z: 8 }, lBuilding)).toBe(false);
    expect(isPositionOnTopOfBuilding({ x: 8, y: 0, z: 8 }, lBuilding)).toBe(false);
  });

  it('keeps the rooftop building visible even with a downward probe or prior occlusion while still hiding taller foreground blockers', () => {
    const standingRoofBox = { minX: -5, minY: 0, minZ: -5, maxX: 5, maxY: 6.3, maxZ: 5 };
    const tallerFrontBox = { minX: 10, minY: 0, minZ: 10, maxX: 20, maxY: 18.3, maxZ: 20 };
    const entries: BuildingOcclusionEntry[] = [
      { id: 'standing-bldg', outerBox: standingRoofBox, boxes: [standingRoofBox] },
      { id: 'front-tall-bldg', outerBox: tallerFrontBox, boxes: [tallerFrontBox] },
    ];

    const playerPos = new THREE.Vector3(0, 6.3, 0);
    const camPos = new THREE.Vector3(100, 106.3, 100);
    // Simulate a downward-dipping probe below the roof + hysteresis from previous frame occlusion
    const targets = [new THREE.Vector3(0, 7.3, 0), new THREE.Vector3(0, 5.2, 0)];

    const standingSet = new Set<string>();
    collectStandingBuildingIds(playerPos, entries, standingSet);
    expect(standingSet.has('standing-bldg')).toBe(true);
    expect(standingSet.has('front-tall-bldg')).toBe(false);

    const prevOccluded = new Set<string>(['standing-bldg']);
    const outOccluded = new Set<string>();
    computeOccludedBuildingIds(
      camPos,
      targets,
      targets.length,
      entries,
      prevOccluded,
      outOccluded,
      standingSet,
    );

    expect(outOccluded.has('standing-bldg')).toBe(false);
    expect(outOccluded.has('front-tall-bldg')).toBe(true);
  });
});

describe('Homeowner Eviction & Re-entry Penalty', () => {
  it('ramps homeowner anger to maximum over 9s and triggers eviction with persistent house grudge', () => {
    const state = createHomeownerBuildingState(() => 0); // delay = 2.0s
    expect(state.evictedBefore).toBe(false);

    // During initial 2.0s grace delay, anger is 0 and no eviction
    let res = stepHomeownerAnger(state, 1.5);
    expect(res.anger).toBe(0);
    expect(res.shouldEvict).toBe(false);

    res = stepHomeownerAnger(state, 1.0); // 2.5s total -> 0.5s past delay
    expect(res.anger).toBeCloseTo(Math.max(0.08, 0.5 / HOMEOWNER_MAX_ANGER_DURATION), 4);
    expect(res.shouldEvict).toBe(false);

    // Advance up to just before max anger (2.0 + 9.0 = 11.0s)
    res = stepHomeownerAnger(state, 8.4); // 10.9s
    expect(res.anger).toBeLessThan(1.0);
    expect(res.shouldEvict).toBe(false);

    // Reaching max anger evicts the intruder and marks the house grudge
    res = stepHomeownerAnger(state, 0.2); // 11.1s >= 11.0s
    expect(res.anger).toBe(1.0);
    expect(res.shouldEvict).toBe(true);
    expect(state.evictedBefore).toBe(true);
    expect(state.reentryTimer).toBe(0);
  });

  it('evicts the intruder 1.0s after returning to a previously angered house and resets timer per visit', () => {
    const state = createHomeownerBuildingState(() => 0.5); // delay = 3.25s
    stepHomeownerAnger(state, 12.5);
    expect(state.evictedBefore).toBe(true);

    // Player re-enters the house -> starts furious (anger 1.0), does not kick before 1.0s
    onBuildingEntered(state);
    let res = stepHomeownerAnger(state, 0.5);
    expect(res.anger).toBe(1.0);
    expect(res.shouldEvict).toBe(false);

    // Player slips out before 1.0s and later re-enters -> per-visit 1.0s timer resets cleanly
    onBuildingEntered(state);
    res = stepHomeownerAnger(state, 0.6);
    expect(res.anger).toBe(1.0);
    expect(res.shouldEvict).toBe(false);

    // Staying >= 1.0s triggers eviction again
    res = stepHomeownerAnger(state, HOMEOWNER_REENTRY_EVICT_DELAY - 0.55);
    expect(res.anger).toBe(1.0);
    expect(res.shouldEvict).toBe(true);
    expect(state.reentryTimer).toBe(0);
  });

  it('pickRandomDoor selects across any available building door based on RNG and handles edge cases', () => {
    expect(pickRandomDoor([])).toBeNull();

    const doors = extractBuildingDoors([
      {
        id: 'multi-door-house',
        position: [0, 3, 0],
        scale: [12, 6, 12],
        color: '#f8fafc',
        type: 'box',
        doors: [
          { pos: [0, -1, 6], rot: [0, 0, 0], type: 'standard' },
          { pos: [6, -1, 0], rot: [0, Math.PI / 2, 0], type: 'standard' },
          { pos: [0, -1, -6], rot: [0, Math.PI, 0], type: 'standard' },
        ],
      },
    ]).allDoors;

    expect(pickRandomDoor([doors[0]])?.doorIndex).toBe(0);
    expect(pickRandomDoor(doors, () => 0.0)?.doorIndex).toBe(0);
    expect(pickRandomDoor(doors, () => 0.5)?.doorIndex).toBe(1);
    expect(pickRandomDoor(doors, () => 0.99)?.doorIndex).toBe(2);
  });

  it('applies 1.0s eviction stun and outward stumble velocity cleanly outside the doorway', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    // Place house wall along X in [-6..0], Z in [-6..6] with outside street at X > 0
    collisionGrid.insert({ minX: -6, maxX: 0, minY: 0, maxY: 6, minZ: -6, maxZ: 6 });

    const pos = new THREE.Vector3(1.15, 0, 0);
    const vel = new THREE.Vector3(0, 0, 0);
    const isGrounded = { current: true };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0.25 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: 0 };
    const stamina = { current: 100 };
    const stunTimer = { current: HOMEOWNER_EVICT_STUN_DURATION };
    const keys = { current: { w: true } };
    const lastDir = { current: new THREE.Vector2(1, 0) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0.28 };
    const stumbleVelocity = { current: new THREE.Vector3(12.0, 0, 0) };
    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    const lastFallDist = { current: 3.5 };
    const ladderState = createTestAIContext(pos).ladderState;

    const dt = 1 / 60;
    // Step 0.5s -> still stunned, pushed outward past x = 1.15
    for (let i = 0; i < 30; i++) {
      const out = updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        stunTimer.current > 0,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        cam,
        lastFallDist,
        -1,
        0,
        [],
        undefined,
        ladderState,
      );
      expect(out.effectiveStunned).toBe(true);
    }
    expect(pos.x).toBeGreaterThan(2.5);
    expect(stunTimer.current).toBeGreaterThan(0.4);

    // Step another 0.55s -> recovers from the 1.0s eviction stun
    for (let i = 0; i < 33; i++) {
      updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        stunTimer.current > 0,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        cam,
        lastFallDist,
        -1,
        0,
        [],
        undefined,
        ladderState,
      );
    }
    expect(stunTimer.current).toBeLessThanOrEqual(0);
    expect(stunTimer.current).toBeGreaterThan(-0.05);
    expect(stumbleTimer.current).toBe(0);
  });

  it('never traps the player when evicted out of a door facing the map border', () => {
    const worldSize = 60;
    const halfSize = Math.floor(worldSize / 2); // 30
    const minBound = -halfSize + MAP_BOUND_MARGIN; // -29.19
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    // Building sits on the outer perimeter plot (-halfSize + 2 = -28), door faces -X toward map edge -30
    collisionGrid.insert({ minX: -28, maxX: -18, minY: 0, maxY: 6, minZ: -6, maxZ: 6 });

    const pos = new THREE.Vector3(-29.151, 0, 0);
    const vel = new THREE.Vector3(0, 0, 0);
    const isGrounded = { current: true };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0.25 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: 0 };
    const stamina = { current: 100 };
    const stunTimer = { current: HOMEOWNER_EVICT_STUN_DURATION };
    const keys: { current: Record<string, boolean> } = { current: {} };
    const lastDir = { current: new THREE.Vector2(-1, 0) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0.28 };
    const stumbleVelocity = { current: new THREE.Vector3(-12.0, 0, 0) };
    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, 0);
    cam.up.set(0, 0, -1);
    cam.updateMatrixWorld(true);
    const lastFallDist = { current: 3.5 };
    const ladderState = createTestAIContext(pos).ladderState;
    const dt = 1 / 60;

    // 1. Run through full 1.0s eviction stun + knockback toward the -X map border
    for (let i = 0; i < 65; i++) {
      updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        stunTimer.current > 0,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        cam,
        lastFallDist,
        -1,
        0,
        [],
        undefined,
        ladderState,
      );
      expect(pos.x).toBeGreaterThanOrEqual(minBound - 1e-6);
      expect(pos.y).toBe(0);
    }
    expect(stunTimer.current).toBeLessThanOrEqual(0);

    // 2. After stun ends, walking parallel to the map border (+Z / -Z) moves freely without stalling
    const startZ = pos.z;
    const parallelInput = {
      moveDir: new THREE.Vector3(0, 0, 1),
      jump: false,
      run: false,
      climb: false,
      charge: false,
      attemptRoll: false,
      grabLadder: false,
      ladderUp: false,
      ladderDown: false,
    };
    for (let i = 0; i < 30; i++) {
      updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        cam,
        lastFallDist,
        -1,
        0,
        [],
        parallelInput,
        ladderState,
      );
    }
    expect(pos.z - startZ).toBeGreaterThan(3.0);

    // 3. Even if a character starts past minBound (e.g. -29.45), moving inward (+X) recovers cleanly
    pos.set(-29.45, 0, 8);
    const inwardInput = { ...parallelInput, moveDir: new THREE.Vector3(1, 0, 0) };
    for (let i = 0; i < 20; i++) {
      updatePlayerPhysics(
        dt,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        cam,
        lastFallDist,
        -1,
        0,
        [],
        inwardInput,
        ladderState,
      );
    }
    expect(pos.x).toBeGreaterThan(-28.0);
  });

  it('persists homeowner anger across subsequent rounds of the same Hide & Seek match and resets only on round 1 or Free mode', () => {
    expect(shouldResetHomeownerAngerForRound(GameMode.HIDE_AND_SEEK, 1)).toBe(true);
    expect(shouldResetHomeownerAngerForRound(GameMode.HIDE_AND_SEEK, 2)).toBe(false);
    expect(shouldResetHomeownerAngerForRound(GameMode.HIDE_AND_SEEK, 3)).toBe(false);
    expect(shouldResetHomeownerAngerForRound(GameMode.HIDE_AND_SEEK, 4)).toBe(false);
    expect(shouldResetHomeownerAngerForRound(GameMode.HIDE_AND_SEEK, 5)).toBe(false);
    expect(shouldResetHomeownerAngerForRound(GameMode.FREE, 2)).toBe(true);
  });
});

describe('water splash visibility & above-surface kinematics', () => {
  it('triggers water entry on surface contact and near edges without firing on dry ground or mid-jump', () => {
    // Immediate surface contact on a water tile (-0.20 < -0.18 contact threshold)
    expect(isCharacterInWaterForSplash(1, WATER_SURFACE_Y)).toBe(true);
    // Near river edge/bridge even if surface code isn't 1 once dipped past threshold
    expect(isCharacterInWaterForSplash(0, WATER_SURFACE_Y - 0.1)).toBe(true);
    expect(isCharacterInWaterForSplash(2, WATER_SURFACE_Y - 0.1)).toBe(true);

    // Dry ground and airborne jump above river should not trigger entry splash
    expect(isCharacterInWaterForSplash(0, 0)).toBe(false);
    expect(isCharacterInWaterForSplash(1, 0.4)).toBe(false);
  });

  it('scales splash impact monotonically from calm step-in to jump and high dive', () => {
    const walkIn = computeWaterSplashImpactFactor(0.2, 2.0);
    const jumpIn = computeWaterSplashImpactFactor(2.5, 11.0);
    const highDive = computeWaterSplashImpactFactor(8.0, 22.0);

    expect(walkIn).toBe(0);
    expect(jumpIn).toBeGreaterThan(walkIn);
    expect(highDive).toBe(1);
    expect(highDive).toBeGreaterThan(jumpIn);
  });

  it('keeps expanding water foam ring strictly above the water surface throughout its entire lifetime', () => {
    const maxLife = 0.6;
    const p: WaterParticleStepState = {
      pos: new THREE.Vector3(0.4, WATER_SPLASH_RING_Y, 0),
      vel: new THREE.Vector3(5.0, 0, 0),
      life: maxLife,
      kind: 'waterRing',
    };
    const scaleOut = new THREE.Vector3();
    let prevDist = p.pos.x;
    let prevSpeed = p.vel.x;

    for (let step = 0; step < 60; step++) {
      const alive = stepWaterSplashParticle(p, 1 / 60);
      if (!alive) break;
      expect(p.pos.y).toBe(WATER_SPLASH_RING_Y);
      expect(p.pos.y).toBeGreaterThan(WATER_SURFACE_Y);
      computeWaterRingScale(0.4, p.life, maxLife, scaleOut);
      const bottomY = p.pos.y - scaleOut.y * 0.5;
      expect(bottomY).toBeGreaterThan(WATER_SURFACE_Y);
      expect(p.pos.x).toBeGreaterThan(prevDist);
      expect(p.vel.x).toBeLessThan(prevSpeed);
      prevDist = p.pos.x;
      prevSpeed = p.vel.x;
    }

    expect(p.life).toBeLessThanOrEqual(0);
  });

  it('arcs splash droplets visibly above water and expires before sinking below the surface', () => {
    const p: WaterParticleStepState = {
      pos: new THREE.Vector3(0, WATER_SPLASH_DROPLET_BASE_Y, 0),
      vel: new THREE.Vector3(2.0, 6.0, 0),
      life: 1.5,
      kind: 'waterDroplet',
    };
    let maxY = p.pos.y;
    let lowestAliveY = p.pos.y;

    for (let step = 0; step < 120; step++) {
      const alive = stepWaterSplashParticle(p, 1 / 60);
      if (!alive) break;
      maxY = Math.max(maxY, p.pos.y);
      lowestAliveY = Math.min(lowestAliveY, p.pos.y);
      expect(p.pos.y).toBeGreaterThanOrEqual(WATER_DROPLET_MIN_Y);
      expect(p.pos.y).toBeGreaterThan(WATER_DEPTH_LEVEL);
    }

    expect(maxY).toBeGreaterThan(1.5);
    expect(lowestAliveY).toBeGreaterThan(WATER_SURFACE_Y);
  });
});

describe('map generation walkable gap clearance (no deceptive narrow traps)', () => {
  it('computes 2D AABB gap distance accurately for touching, axial, and diagonal separations', () => {
    const base = { minX: 0, maxX: 2, minZ: 0, maxZ: 2 };
    expect(computeBoxGap2D(base, { minX: 2, maxX: 4, minZ: 0, maxZ: 2 })).toBe(0);
    expect(computeBoxGap2D(base, { minX: 1, maxX: 3, minZ: 1, maxZ: 3 })).toBe(0);
    // 1-tile axial gap (< 2 * PLAYER_RADIUS = 1.6m)
    expect(computeBoxGap2D(base, { minX: 3, maxX: 5, minZ: 0, maxZ: 2 })).toBe(1);
    // (1, 1) diagonal gap (< 2 * PLAYER_RADIUS = 1.6m)
    expect(computeBoxGap2D(base, { minX: 3, maxX: 5, minZ: 3, maxZ: 5 })).toBeCloseTo(
      Math.SQRT2,
      6,
    );
    // 2-tile axial gap (> 2 * PLAYER_RADIUS = 1.6m)
    expect(computeBoxGap2D(base, { minX: 4, maxX: 6, minZ: 0, maxZ: 2 })).toBe(MIN_WALKABLE_GAP);
    // 3-tile ruin clearance
    expect(computeBoxGap2D(base, { minX: 5, maxX: 7, minZ: 0, maxZ: 2 })).toBe(MIN_RUIN_PILLAR_GAP);
  });

  it('never generates deceptive < 2m blocking gaps across multiple generated maps and presets', () => {
    const presets = [
      {
        name: 'default',
        ratios: { ...DEFAULT_MAP_PRESET.ratios },
      },
      {
        name: 'heavy-ruins',
        ratios: {
          house: 10,
          shop: 0,
          factory: 10,
          highrise: 10,
          farm: 10,
          ruins: 60,
          bushes: 15,
          foliage: 20,
        },
      },
      {
        name: 'dense-urban',
        ratios: {
          house: 45,
          shop: 15,
          factory: 35,
          highrise: 10,
          farm: 0,
          ruins: 10,
          bushes: 8,
          foliage: 10,
        },
      },
    ];

    const worldSize = 60;
    const halfSize = Math.floor(worldSize / 2);
    let totalRuinsObserved = 0;

    for (const preset of presets) {
      for (let run = 0; run < 4; run++) {
        const level = generateCityLevel(
          new THREE.Vector2(0, 0),
          {
            worldSize,
            playerSpeed: 0.85,
            staminaDuration: 2.0,
            cameraZoom: 15,
            cameraFollow: true,
            ratios: { ...preset.ratios },
            riverWidth: DEFAULT_MAP_PRESET.riverWidth,
            riverFlow: DEFAULT_MAP_PRESET.riverFlow,
          },
          run + 1,
        );

        const ruins = level.objects.filter((o) => o.type === 'ruin');
        totalRuinsObserved += ruins.length;

        // Every pair of distinct ruin pillars must respect >= MIN_RUIN_PILLAR_GAP
        for (let i = 0; i < ruins.length; i++) {
          const a = ruins[i];
          const boxA = {
            minX: a.position[0] - a.scale[0] / 2,
            maxX: a.position[0] + a.scale[0] / 2,
            minZ: a.position[2] - a.scale[2] / 2,
            maxZ: a.position[2] + a.scale[2] / 2,
          };
          for (let j = i + 1; j < ruins.length; j++) {
            const b = ruins[j];
            const boxB = {
              minX: b.position[0] - b.scale[0] / 2,
              maxX: b.position[0] + b.scale[0] / 2,
              minZ: b.position[2] - b.scale[2] / 2,
              maxZ: b.position[2] + b.scale[2] / 2,
            };
            const gap = computeBoxGap2D(boxA, boxB);
            expect(gap, `${preset.name}#${run} ruin pair gap=${gap}`).toBeGreaterThanOrEqual(
              MIN_RUIN_PILLAR_GAP - 0.001,
            );
          }
        }

        // Deduplicated ground-level blocking boxes across the full map
        const allBoxes = Array.from(new Set(level.collisionGrid.query(0, 0, worldSize)));
        const groundBlocking = allBoxes.filter(
          (b) => b.maxY > CLIMB_THRESHOLD && b.minY < PLAYER_HEIGHT,
        );

        // Group flush/overlapping strips belonging to the same structure via union-find
        const parent = groundBlocking.map((_, idx) => idx);
        const find = (x: number): number => {
          let r = x;
          while (parent[r] !== r) r = parent[r];
          while (parent[x] !== r) {
            const nxt = parent[x];
            parent[x] = r;
            x = nxt;
          }
          return r;
        };
        const union = (aIdx: number, bIdx: number) => {
          const ra = find(aIdx);
          const rb = find(bIdx);
          if (ra !== rb) parent[rb] = ra;
        };

        for (let i = 0; i < groundBlocking.length; i++) {
          const a = groundBlocking[i];
          // Must also keep walkable clearance inside map borders
          expect(a.minX).toBeGreaterThanOrEqual(-halfSize + MIN_WALKABLE_GAP - 0.001);
          expect(a.maxX).toBeLessThanOrEqual(halfSize - MIN_WALKABLE_GAP + 0.001);
          expect(a.minZ).toBeGreaterThanOrEqual(-halfSize + MIN_WALKABLE_GAP - 0.001);
          expect(a.maxZ).toBeLessThanOrEqual(halfSize - MIN_WALKABLE_GAP + 0.001);

          for (let j = i + 1; j < groundBlocking.length; j++) {
            if (computeBoxGap2D(a, groundBlocking[j]) <= 0.01) {
              union(i, j);
            }
          }
        }

        // Every pair of boxes in DIFFERENT connected components must stay >= MIN_WALKABLE_GAP apart
        for (let i = 0; i < groundBlocking.length; i++) {
          const a = groundBlocking[i];
          const compA = find(i);
          for (let j = i + 1; j < groundBlocking.length; j++) {
            if (find(j) === compA) continue;
            const b = groundBlocking[j];
            const gap = computeBoxGap2D(a, b);
            expect(
              gap,
              `${preset.name}#${run} inter-structure ground gap=${gap.toFixed(3)} between (${a.minX},${a.minZ})-(${a.maxX},${a.maxZ}) and (${b.minX},${b.minZ})-(${b.maxX},${b.maxZ})`,
            ).toBeGreaterThanOrEqual(MIN_WALKABLE_GAP - 0.001);
          }
        }

        // Exact 2D solid-occupancy check catches any intra-building 1m pockets or diagonal pinches
        const solid = Array.from({ length: worldSize }, () =>
          new Array<boolean>(worldSize).fill(false),
        );
        for (let gx = 0; gx < worldSize; gx++) {
          const cx = gx - halfSize + 0.5;
          for (let gz = 0; gz < worldSize; gz++) {
            const cz = gz - halfSize + 0.5;
            for (const b of groundBlocking) {
              if (cx > b.minX && cx < b.maxX && cz > b.minZ && cz < b.maxZ) {
                solid[gx][gz] = true;
                break;
              }
            }
          }
        }
        for (let gx = 1; gx < worldSize - 1; gx++) {
          for (let gz = 1; gz < worldSize - 1; gz++) {
            if (!solid[gx][gz]) {
              expect(
                solid[gx - 1][gz] && solid[gx + 1][gz],
                `${preset.name}#${run} 1m horizontal trap at (${gx - halfSize},${gz - halfSize})`,
              ).toBe(false);
              expect(
                solid[gx][gz - 1] && solid[gx][gz + 1],
                `${preset.name}#${run} 1m vertical trap at (${gx - halfSize},${gz - halfSize})`,
              ).toBe(false);
            }
          }
        }
        for (let gx = 0; gx < worldSize - 1; gx++) {
          for (let gz = 0; gz < worldSize - 1; gz++) {
            const pinch =
              (solid[gx][gz] &&
                solid[gx + 1][gz + 1] &&
                !solid[gx + 1][gz] &&
                !solid[gx][gz + 1]) ||
              (!solid[gx][gz] && !solid[gx + 1][gz + 1] && solid[gx + 1][gz] && solid[gx][gz + 1]);
            expect(
              pinch,
              `${preset.name}#${run} diagonal pinch at (${gx - halfSize},${gz - halfSize})`,
            ).toBe(false);
          }
        }

        // Per-building rooftop obstacles (roof ACs & roof-mounted chimneys)
        for (const obj of level.objects) {
          const roofBoxes: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
          for (const ac of obj.acs ?? []) {
            if (ac.type !== 'roof') continue;
            const rotated = Math.abs(Math.sin(ac.rotation)) > 0.5;
            const ew = rotated ? ac.scale[2] : ac.scale[0];
            const ed = rotated ? ac.scale[0] : ac.scale[2];
            roofBoxes.push({
              minX: ac.pos[0] - ew / 2,
              maxX: ac.pos[0] + ew / 2,
              minZ: ac.pos[2] - ed / 2,
              maxZ: ac.pos[2] + ed / 2,
            });
          }
          for (const ch of obj.attachedChimneys ?? []) {
            if (ch.pos[1] - ch.scale[1] / 2 < obj.scale[1] / 2 - 0.5) continue;
            const rotated = ch.rotation !== undefined && Math.abs(Math.sin(ch.rotation)) > 0.5;
            const ew = rotated ? ch.scale[2] : ch.scale[0];
            const ed = rotated ? ch.scale[0] : ch.scale[2];
            roofBoxes.push({
              minX: ch.pos[0] - ew / 2,
              maxX: ch.pos[0] + ew / 2,
              minZ: ch.pos[2] - ed / 2,
              maxZ: ch.pos[2] + ed / 2,
            });
          }
          for (let i = 0; i < roofBoxes.length; i++) {
            for (let j = i + 1; j < roofBoxes.length; j++) {
              const gap = computeBoxGap2D(roofBoxes[i], roofBoxes[j]);
              expect(
                gap,
                `${preset.name}#${run} rooftop obstacle gap=${gap.toFixed(3)}`,
              ).toBeGreaterThanOrEqual(MIN_WALKABLE_GAP - 0.001);
            }
          }
        }
      }
    }

    expect(totalRuinsObserved).toBeGreaterThan(0);
  });

  it('allows the character physics cylinder (radius 0.8) to pass smoothly between MIN_RUIN_PILLAR_GAP pillars', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    // Two 2x2 tall ruin pillars separated by MIN_RUIN_PILLAR_GAP (3.0m) along X: [-3.5,-1.5] and [1.5,3.5]
    collisionGrid.insert({ minX: -3.5, maxX: -1.5, minY: 0, maxY: 3.5, minZ: -1, maxZ: 1 });
    collisionGrid.insert({ minX: 1.5, maxX: 3.5, minY: 0, maxY: 3.5, minZ: -1, maxZ: 1 });

    // Start off-center by 0.5m toward one pillar and walk straight +Z through the gap
    const pos = new THREE.Vector3(0.5, 0, -4.0);
    const vel = new THREE.Vector3(0, 0, 0);
    const isGrounded = { current: true };
    const isCharging = { current: false };
    const landingAnimTimer = { current: 0 };
    const jumpDelayTimer = { current: 0 };
    const airTimeHighPoint = { current: 0 };
    const stamina = { current: 100 };
    const stunTimer = { current: 0 };
    const keys: { current: Record<string, boolean> } = { current: {} };
    const lastDir = { current: new THREE.Vector2(0, 1) };
    const jumpPressedPrev = { current: false };
    const rollTimer = { current: 0 };
    const jumpBufferTimer = { current: 0 };
    const isRolling = { current: false };
    const stumbleTimer = { current: 0 };
    const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, 0);
    cam.up.set(0, 0, -1);
    cam.updateMatrixWorld(true);
    const lastFallDist = { current: 0 };
    const ladderState = createTestAIContext(pos).ladderState;

    const walkInput = {
      moveDir: new THREE.Vector3(0, 0, 1),
      jump: false,
      run: false,
      climb: false,
      charge: false,
      attemptRoll: false,
      grabLadder: false,
      ladderUp: false,
      ladderDown: false,
    };

    expect(2 * PLAYER_RADIUS).toBeLessThan(MIN_RUIN_PILLAR_GAP);
    for (let i = 0; i < 60; i++) {
      updatePlayerPhysics(
        1 / 60,
        pos,
        vel,
        isGrounded,
        isCharging,
        landingAnimTimer,
        jumpDelayTimer,
        airTimeHighPoint,
        stamina,
        stunTimer,
        false,
        keys,
        lastDir,
        jumpPressedPrev,
        1.0,
        collisionGrid,
        empty,
        empty,
        worldSize,
        true,
        rollTimer,
        jumpBufferTimer,
        isRolling,
        stumbleTimer,
        stumbleVelocity,
        cam,
        lastFallDist,
        -1,
        0,
        [],
        walkInput,
        ladderState,
      );
    }

    expect(pos.z).toBeGreaterThan(3.0);
  });
});

describe('small jumpable bushes & ratio controls', () => {
  it('exposes bushes ratio across presets, random map generation, and biome normalization', () => {
    for (const preset of MAP_PRESETS) {
      expect(preset.ratios.bushes).toBeGreaterThanOrEqual(0);
    }
    const randomConfig = generateBalancedRandomMapConfig();
    expect(randomConfig.ratios.bushes).toBeGreaterThanOrEqual(4);
    expect(randomConfig.ratios.bushes).toBeLessThanOrEqual(30);

    const { shares, effectiveCoveragePct } = computeNormalizedBiomeShares({
      farm: 40,
      house: 40,
      shop: 0,
      highrise: 40,
      factory: 40,
      ruins: 40,
      bushes: 40,
      foliage: 30,
    });
    expect(effectiveCoveragePct).toBe(64);
    expect(shares.bushes).toBeCloseTo(100 / 6, 4);
    expect(shares.ruins).toBeCloseTo(100 / 6, 4);
  });

  it('spawns zero bushes when ratios.bushes=0 and spawns easily jumpable low bushes when > 0', () => {
    const worldSize = 50;
    const halfSize = Math.floor(worldSize / 2);

    const noBushLevel = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        ratios: {
          farm: 20,
          house: 30,
          shop: 0,
          highrise: 20,
          factory: 15,
          ruins: 10,
          bushes: 0,
          foliage: 30,
        },
        riverWidth: 3,
        riverFlow: 2,
      },
      1,
    );
    expect(noBushLevel.objects.filter((o) => o.type === 'bush').length).toBe(0);

    let totalBushes = 0;
    for (let run = 0; run < 3; run++) {
      const level = generateCityLevel(
        new THREE.Vector2(0, 0),
        {
          worldSize,
          playerSpeed: 0.85,
          staminaDuration: 2.0,
          cameraZoom: 15,
          cameraFollow: true,
          ratios: {
            farm: 10,
            house: 20,
            shop: 0,
            highrise: 10,
            factory: 10,
            ruins: 10,
            bushes: 45,
            foliage: 20,
          },
          riverWidth: 3,
          riverFlow: 2,
        },
        run + 10,
      );

      const bushes = level.objects.filter((o) => o.type === 'bush');
      totalBushes += bushes.length;

      for (const bush of bushes) {
        const [bx, by, bz] = bush.position;
        const [bw, bh, bd] = bush.scale;
        expect(bh).toBeGreaterThanOrEqual(BUSH_MIN_HEIGHT);
        expect(bh).toBeLessThanOrEqual(BUSH_MAX_HEIGHT);
        expect(bh).toBeLessThan(CLIMB_THRESHOLD);
        expect(by).toBeCloseTo(bh / 2, 5);
        expect(bw).toBeLessThan(2.0);
        expect(bd).toBeLessThan(2.0);
        expect(bx - bw / 2).toBeGreaterThanOrEqual(-halfSize + MIN_WALKABLE_GAP - 0.01);
        expect(bx + bw / 2).toBeLessThanOrEqual(halfSize - MIN_WALKABLE_GAP + 0.01);
        expect(bz - bd / 2).toBeGreaterThanOrEqual(-halfSize + MIN_WALKABLE_GAP - 0.01);
        expect(bz + bd / 2).toBeLessThanOrEqual(halfSize - MIN_WALKABLE_GAP + 0.01);

        // Must have a collision box strictly below CLIMB_THRESHOLD (no building cornice +0.3 added)
        const hits = level.collisionGrid
          .query(bx, bz, 0.5)
          .filter((b) => bx > b.minX && bx < b.maxX && bz > b.minZ && bz < b.maxZ);
        expect(hits.length).toBeGreaterThan(0);
        for (const box of hits) {
          expect(box.maxY).toBeCloseTo(bh, 4);
          expect(box.maxY).toBeLessThan(CLIMB_THRESHOLD);
        }
      }
    }

    expect(totalBushes).toBeGreaterThan(0);
  });

  it('allows the player to both jump over and smoothly step across a max-height bush', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    collisionGrid.insert({
      minX: -0.85,
      maxX: 0.85,
      minY: 0,
      maxY: BUSH_MAX_HEIGHT,
      minZ: -0.85,
      maxZ: 0.85,
    });

    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, 0);
    cam.up.set(0, 0, -1);
    cam.updateMatrixWorld(true);

    const runPass = (jumpAtStart: boolean) => {
      const pos = new THREE.Vector3(0, 0, -2.5);
      const vel = new THREE.Vector3(0, 0, 0);
      const isGrounded = { current: true };
      const isCharging = { current: false };
      const landingAnimTimer = { current: 0 };
      const jumpDelayTimer = { current: 0 };
      const airTimeHighPoint = { current: 0 };
      const stamina = { current: 100 };
      const stunTimer = { current: 0 };
      const keys: { current: Record<string, boolean> } = { current: {} };
      const lastDir = { current: new THREE.Vector2(0, 1) };
      const jumpPressedPrev = { current: false };
      const rollTimer = { current: 0 };
      const jumpBufferTimer = { current: 0 };
      const isRolling = { current: false };
      const stumbleTimer = { current: 0 };
      const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
      const lastFallDist = { current: 0 };
      const ladderState = createTestAIContext(pos).ladderState;
      let peakY = 0;

      for (let i = 0; i < 60; i++) {
        updatePlayerPhysics(
          1 / 60,
          pos,
          vel,
          isGrounded,
          isCharging,
          landingAnimTimer,
          jumpDelayTimer,
          airTimeHighPoint,
          stamina,
          stunTimer,
          false,
          keys,
          lastDir,
          jumpPressedPrev,
          1.0,
          collisionGrid,
          empty,
          empty,
          worldSize,
          true,
          rollTimer,
          jumpBufferTimer,
          isRolling,
          stumbleTimer,
          stumbleVelocity,
          cam,
          lastFallDist,
          -1,
          0,
          [],
          {
            moveDir: new THREE.Vector3(0, 0, 1),
            jump: jumpAtStart && i >= 2 && i < 18,
            run: false,
            climb: false,
            charge: false,
            attemptRoll: false,
            grabLadder: false,
            ladderUp: false,
            ladderDown: false,
          },
          ladderState,
        );
        peakY = Math.max(peakY, pos.y);
      }

      return { finalZ: pos.z, peakY };
    };

    const jumpPass = runPass(true);
    expect(jumpPass.peakY).toBeGreaterThan(BUSH_MAX_HEIGHT + 0.5);
    expect(jumpPass.finalZ).toBeGreaterThan(2.5);

    const walkPass = runPass(false);
    expect(walkPass.finalZ).toBeGreaterThan(2.5);
  });
});

describe('stationary stamina protection when blocked against obstacles', () => {
  it('detects effective horizontal movement vs blocked jitter and zero intent', () => {
    expect(hasEffectiveHorizontalMovement(0.25, 0.25)).toBe(true);
    expect(hasEffectiveHorizontalMovement(0.25 * Math.SQRT1_2, 0.25)).toBe(true);
    expect(hasEffectiveHorizontalMovement(0, 0.25)).toBe(false);
    expect(hasEffectiveHorizontalMovement(0.25 * (MIN_EFFECTIVE_MOVE_RATIO * 0.5), 0.25)).toBe(
      false,
    );
    expect(hasEffectiveHorizontalMovement(0.1, 0)).toBe(false);
  });

  it('evaluates directional sprint progress across wall-push angles, river pushback, and open swimming', () => {
    expect(MIN_SPRINT_FORWARD_RATIO).toBe(0.45);
    const intended = 0.25;
    // Open ground sprint
    expect(hasEffectiveSprintProgress(intended, intended, intended)).toBe(true);
    // 45° diagonal wall slide (sin^2(45°) = 0.50 >= 0.45)
    expect(hasEffectiveSprintProgress(intended * 0.5, intended * 0.5, intended)).toBe(true);
    // Shallow/angled wall pushes (10°, 20°, 35° off normal -> sin^2 = 0.03, 0.12, 0.33 < 0.45)
    for (const deg of [10, 20, 35]) {
      const ratio = Math.sin((deg * Math.PI) / 180) ** 2;
      expect(hasEffectiveSprintProgress(intended * ratio, intended * ratio, intended)).toBe(false);
    }
    // River pushback oscillation pin against border/wall (pre > 0, post = 0) and cross-current pin
    expect(hasEffectiveSprintProgress(intended * 0.6, 0, intended)).toBe(false);
    expect(hasEffectiveSprintProgress(0, 0, intended)).toBe(false);
    // Open-water upstream sprint (full pre-current progress, attenuated positive post-current progress)
    expect(hasEffectiveSprintProgress(intended, intended * 0.45, intended)).toBe(true);
    // Zero movement intent
    expect(hasEffectiveSprintProgress(0.1, 0.1, 0)).toBe(false);
  });

  it('never drains stamina when sprinting directly or at shallow angles into a wall or map border, but still drains on 45° diagonal slides', () => {
    const worldSize = 40;
    const halfSize = Math.floor(worldSize / 2);
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    collisionGrid.insert({ minX: -6, maxX: 6, minY: 0, maxY: 6, minZ: 1.0, maxZ: 3.0 });

    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, 0);
    cam.up.set(0, 0, -1);
    cam.updateMatrixWorld(true);

    const runScenario = (
      startPos: THREE.Vector3,
      moveDir: THREE.Vector3,
      startStamina: number,
      steps: number,
    ) => {
      const pos = startPos.clone();
      const vel = new THREE.Vector3(0, 0, 0);
      const isGrounded = { current: true };
      const isCharging = { current: false };
      const landingAnimTimer = { current: 0 };
      const jumpDelayTimer = { current: 0 };
      const airTimeHighPoint = { current: 0 };
      const stamina = { current: startStamina };
      const stunTimer = { current: 0 };
      const keys: { current: Record<string, boolean> } = { current: {} };
      const lastDir = { current: new THREE.Vector2(0, 1) };
      const jumpPressedPrev = { current: false };
      const rollTimer = { current: 0 };
      const jumpBufferTimer = { current: 0 };
      const isRolling = { current: false };
      const stumbleTimer = { current: 0 };
      const stumbleVelocity = { current: new THREE.Vector3(0, 0, 0) };
      const lastFallDist = { current: 0 };
      const ladderState = createTestAIContext(pos).ladderState;
      let anyRunning = false;

      for (let i = 0; i < steps; i++) {
        const res = updatePlayerPhysics(
          1 / 60,
          pos,
          vel,
          isGrounded,
          isCharging,
          landingAnimTimer,
          jumpDelayTimer,
          airTimeHighPoint,
          stamina,
          stunTimer,
          false,
          keys,
          lastDir,
          jumpPressedPrev,
          1.0,
          collisionGrid,
          empty,
          empty,
          worldSize,
          true,
          rollTimer,
          jumpBufferTimer,
          isRolling,
          stumbleTimer,
          stumbleVelocity,
          cam,
          lastFallDist,
          -1,
          0,
          [],
          {
            moveDir,
            jump: false,
            run: true,
            climb: false,
            charge: false,
            attemptRoll: false,
            grabLadder: false,
            ladderUp: false,
            ladderDown: false,
          },
          ladderState,
        );
        if (res.isRunning) anyRunning = true;
        expect(stamina.current).toBeLessThanOrEqual(STAMINA_MAX);
      }

      return { endPos: pos, endStamina: stamina.current, anyRunning };
    };

    // 1. Pinned flush against wall while holding sprint -> zero drain & recovers stamina
    const wallFlushZ = 1.0 - PLAYER_RADIUS;
    const pinnedWall = runScenario(
      new THREE.Vector3(0, 0, wallFlushZ),
      new THREE.Vector3(0, 0, 1),
      50,
      60,
    );
    expect(pinnedWall.endPos.z).toBeCloseTo(wallFlushZ, 3);
    expect(pinnedWall.endStamina).toBeGreaterThan(50);
    expect(pinnedWall.anyRunning).toBe(false);

    // 2. Angled wall pushes at 10°, 20°, and 35° off the wall normal -> zero drain & not running
    for (const deg of [10, 20, 35]) {
      const rad = (deg * Math.PI) / 180;
      const angledPush = runScenario(
        new THREE.Vector3(0, 0, wallFlushZ),
        new THREE.Vector3(Math.sin(rad), 0, Math.cos(rad)).normalize(),
        50,
        45,
      );
      expect(angledPush.endStamina).toBeGreaterThan(50);
      expect(angledPush.anyRunning).toBe(false);
    }

    // 3. Pinned flush against map border while sprinting outward -> zero drain
    const borderX = halfSize - MAP_BOUND_MARGIN;
    const pinnedBorder = runScenario(
      new THREE.Vector3(borderX, 0, -5),
      new THREE.Vector3(1, 0, 0),
      50,
      60,
    );
    expect(pinnedBorder.endPos.x).toBeCloseTo(borderX, 3);
    expect(pinnedBorder.endStamina).toBeGreaterThan(50);
    expect(pinnedBorder.anyRunning).toBe(false);

    // 4. Sliding diagonally (45°) along the wall actually translates along +X and drains sprint stamina
    const diagonalSlide = runScenario(
      new THREE.Vector3(0, 0, wallFlushZ),
      new THREE.Vector3(1, 0, 1).normalize(),
      100,
      45,
    );
    expect(diagonalSlide.endPos.x).toBeGreaterThan(3.0);
    expect(diagonalSlide.endStamina).toBeLessThan(100);
    expect(diagonalSlide.anyRunning).toBe(true);
  });

  it('never drains stamina under real OrbitControls isometric camera yaw drift when pushing walls via keyboard or joystick', () => {
    const worldSize = 96;
    const empty = createEmptyGrid(worldSize);
    const isoCam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    isoCam.position.set(100, 100, 100);

    const runCamWallCase = (
      px: number,
      pz: number,
      wallAxis: 'Z' | 'X',
      keysInput: { [key: string]: boolean | { x: number; y: number } | undefined },
    ) => {
      const grid = new SpatialHashGrid(worldSize);
      if (wallAxis === 'Z') {
        grid.insert({
          minX: px - 20,
          maxX: px + 20,
          minY: 0,
          maxY: 12,
          minZ: pz - 10,
          maxZ: pz - PLAYER_RADIUS - 0.01,
        });
      } else {
        grid.insert({
          minX: px - 10,
          maxX: px - PLAYER_RADIUS - 0.01,
          minY: 0,
          maxY: 12,
          minZ: pz - 20,
          maxZ: pz + 20,
        });
      }

      const pos = new THREE.Vector3(px, 0, pz);
      const vel = new THREE.Vector3();
      const isGrounded = { current: true };
      const isCharging = { current: false };
      const landingAnimTimer = { current: 0 };
      const jumpDelayTimer = { current: 0 };
      const airTimeHighPoint = { current: 0 };
      const stamina = { current: 60 };
      const stunTimer = { current: 0 };
      const keys = { current: keysInput };
      const lastDir = { current: new THREE.Vector2(0, -1) };
      const jumpPressedPrev = { current: false };
      const rollTimer = { current: 0 };
      const jumpBufferTimer = { current: 0 };
      const isRolling = { current: false };
      const stumbleTimer = { current: 0 };
      const stumbleVelocity = { current: new THREE.Vector3() };
      const lastFallDist = { current: 0 };
      const ladderState = createTestAIContext(pos).ladderState;
      let anyRunning = false;

      for (let i = 0; i < 60; i++) {
        isoCam.lookAt(pos.x, 0, pos.z);
        isoCam.updateMatrixWorld(true);
        const res = updatePlayerPhysics(
          1 / 60,
          pos,
          vel,
          isGrounded,
          isCharging,
          landingAnimTimer,
          jumpDelayTimer,
          airTimeHighPoint,
          stamina,
          stunTimer,
          false,
          keys,
          lastDir,
          jumpPressedPrev,
          1.0,
          grid,
          empty,
          empty,
          worldSize,
          true,
          rollTimer,
          jumpBufferTimer,
          isRolling,
          stumbleTimer,
          stumbleVelocity,
          isoCam,
          lastFallDist,
          -1,
          0,
          [],
          undefined,
          ladderState,
        );
        if (res.isRunning) anyRunning = true;
      }

      return { endStamina: stamina.current, anyRunning };
    };

    for (const [px, pz] of [
      [25, -25],
      [-25, 25],
    ]) {
      const zKb = runCamWallCase(px, pz, 'Z', { w: true, d: true, shift: true });
      expect(zKb.endStamina).toBeGreaterThan(60);
      expect(zKb.anyRunning).toBe(false);

      const xKb = runCamWallCase(px, pz, 'X', { w: true, a: true, shift: true });
      expect(xKb.endStamina).toBeGreaterThan(60);
      expect(xKb.anyRunning).toBe(false);

      const joy45 = runCamWallCase(px, pz, 'Z', {
        analog: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
      });
      expect(joy45.endStamina).toBeGreaterThan(60);
      expect(joy45.anyRunning).toBe(false);
    }
  });

  it('never drains stamina during river current pushback against a border/wall while open-water upstream sprinting still drains', () => {
    const worldSize = 40;
    const halfSize = Math.floor(worldSize / 2);
    const grid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const waterGrid = Array.from({ length: worldSize }, () => new Array<number>(worldSize).fill(1));

    const cam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    cam.position.set(0, 10, 0);
    cam.lookAt(0, 0, 0);
    cam.up.set(0, 0, -1);
    cam.updateMatrixWorld(true);

    const runRiverScenario = (startX: number, startStamina: number) => {
      const pos = new THREE.Vector3(startX, WATER_DEPTH_LEVEL, 0);
      const vel = new THREE.Vector3();
      const isGrounded = { current: true };
      const isCharging = { current: false };
      const landingAnimTimer = { current: 0 };
      const jumpDelayTimer = { current: 0 };
      const airTimeHighPoint = { current: WATER_DEPTH_LEVEL };
      const stamina = { current: startStamina };
      const stunTimer = { current: 0 };
      const keys: { current: Record<string, boolean> } = { current: {} };
      const lastDir = { current: new THREE.Vector2(1, 0) };
      const jumpPressedPrev = { current: false };
      const rollTimer = { current: 0 };
      const jumpBufferTimer = { current: 0 };
      const isRolling = { current: false };
      const stumbleTimer = { current: 0 };
      const stumbleVelocity = { current: new THREE.Vector3() };
      const lastFallDist = { current: 0 };
      const ladderState = createTestAIContext(pos).ladderState;
      let anyRunning = false;

      for (let i = 0; i < 60; i++) {
        const res = updatePlayerPhysics(
          1 / 60,
          pos,
          vel,
          isGrounded,
          isCharging,
          landingAnimTimer,
          jumpDelayTimer,
          airTimeHighPoint,
          stamina,
          stunTimer,
          false,
          keys,
          lastDir,
          jumpPressedPrev,
          1.0,
          grid,
          empty,
          waterGrid,
          worldSize,
          true,
          rollTimer,
          jumpBufferTimer,
          isRolling,
          stumbleTimer,
          stumbleVelocity,
          cam,
          lastFallDist,
          1, // E->W (-X flow), so sprinting +X swims upstream
          2,
          [],
          {
            moveDir: new THREE.Vector3(1, 0, 0),
            jump: false,
            run: true,
            climb: false,
            charge: false,
            attemptRoll: false,
            grabLadder: false,
            ladderUp: false,
            ladderDown: false,
          },
          ladderState,
        );
        if (res.isRunning) anyRunning = true;
      }

      return { endPos: pos, endStamina: stamina.current, anyRunning };
    };

    // Pinned against +X map border fighting -X river current -> zero net progress, recovers stamina
    const borderX = halfSize - MAP_BOUND_MARGIN;
    const pinnedRiver = runRiverScenario(borderX, 50);
    expect(Math.abs(pinnedRiver.endPos.x - borderX)).toBeLessThan(0.15);
    expect(pinnedRiver.endStamina).toBeGreaterThan(50);
    expect(pinnedRiver.anyRunning).toBe(false);

    // Swimming upstream in open water -> makes forward progress and drains sprint stamina
    const openRiver = runRiverScenario(0, 100);
    expect(openRiver.endPos.x).toBeGreaterThan(2.5);
    expect(openRiver.endStamina).toBeLessThan(100);
    expect(openRiver.anyRunning).toBe(true);
  });
});

describe('chimney descent into houses', () => {
  it('extracts attached and legacy chimneys with world coordinates and rotation, skipping doorless buildings', () => {
    const objects: VoxelObject[] = [
      {
        id: 'house-1',
        position: [10, 3, -4],
        scale: [8, 6, 8],
        color: '#cbd5e1',
        type: 'box',
        doors: [{ pos: [0, -1, 4], rot: [0, 0, 0], type: 'standard' }],
        attachedChimneys: [
          {
            pos: [-2, 1, -4.5],
            scale: [2, 8, 2],
            color: '#7f1d1d',
            rotation: Math.PI / 2,
          },
        ],
      },
      {
        id: 'factory-1',
        position: [-20, 4, 12],
        scale: [12, 8, 12],
        color: '#94a3b8',
        type: 'factory',
        doors: [{ pos: [0, -1, 6], rot: [0, 0, 0], type: 'industrial' }],
        attachedChimneys: [
          {
            pos: [3, 7, -2],
            scale: [2, 6, 3],
            color: '#94a3b8',
            rotation: Math.PI / 2,
          },
        ],
      },
      {
        id: 'doorless-ruin',
        position: [0, 2, 0],
        scale: [6, 4, 6],
        color: '#78716c',
        type: 'box',
        attachedChimneys: [{ pos: [0, 2, 0], scale: [2, 6, 2], color: '#7f1d1d', rotation: 0 }],
      },
    ];

    const chimneys = extractBuildingChimneys(objects);
    expect(chimneys).toHaveLength(2);

    expect(chimneys[0]).toMatchObject({
      buildingId: 'house-1',
      buildingCenterX: 10,
      buildingCenterZ: -4,
      worldX: 8,
      worldZ: -8.5,
      topY: 8,
      baseY: 0,
      halfWidth: 1,
      halfDepth: 1,
      isIndustrial: false,
    });

    // Factory rotated chimney swaps scale[0]=2 and scale[2]=3 -> halfWidth=1.5, halfDepth=1
    expect(chimneys[1]).toMatchObject({
      buildingId: 'factory-1',
      buildingCenterX: -20,
      buildingCenterZ: 12,
      worldX: -17,
      worldZ: 10,
      topY: 14,
      baseY: 8,
      halfWidth: 1.5,
      halfDepth: 1,
      isIndustrial: true,
    });

    expect(CHIMNEY_ENTER_DURATION).toBeGreaterThan(0.4);
  });

  it('requires downward directional input and standing directly on top of the chimney', () => {
    // Downward inputs (S / ArrowDown / downward joystick / diagonal down)
    expect(isDownwardChimneyInput(0, -1)).toBe(true);
    expect(isDownwardChimneyInput(0.7, -0.7)).toBe(true);
    expect(isDownwardChimneyInput(-1, -1)).toBe(true);
    expect(isDownwardChimneyInput(0, -0.6)).toBe(true);

    // Non-downward or shallow sideways inputs must be rejected
    expect(isDownwardChimneyInput(0, 0)).toBe(false);
    expect(isDownwardChimneyInput(0, 1)).toBe(false);
    expect(isDownwardChimneyInput(1, 0)).toBe(false);
    expect(isDownwardChimneyInput(-1, 0)).toBe(false);
    expect(isDownwardChimneyInput(0.95, -0.3)).toBe(false);

    const chimneys = extractBuildingChimneys([
      {
        id: 'house-2',
        position: [12, 3, 12],
        scale: [8, 6, 8],
        color: '#cbd5e1',
        type: 'box',
        doors: [{ pos: [0, -1, 4], rot: [0, 0, 0], type: 'standard' }],
        attachedChimneys: [{ pos: [2, 1, 4.5], scale: [2, 8, 2], color: '#7f1d1d', rotation: 0 }],
      },
    ]);

    // Centered and slightly off-center on chimney top (topY = 8)
    expect(findChimneyForEntry(14, 8, 16.5, chimneys)?.buildingId).toBe('house-2');
    expect(findChimneyForEntry(15.1, 8.15, 17.4, chimneys)?.buildingId).toBe('house-2');

    // Standing on adjacent roof (y=6.3), ground (y=0), jumping high above, or beside chimney -> null
    expect(findChimneyForEntry(14, 6.3, 16.5, chimneys)).toBeNull();
    expect(findChimneyForEntry(14, 0, 16.5, chimneys)).toBeNull();
    expect(findChimneyForEntry(14, 9.0, 16.5, chimneys)).toBeNull();
    expect(findChimneyForEntry(10, 8, 12, chimneys)).toBeNull();
  });

  it('links generated city map chimneys to enterable buildings with matching collision topY', () => {
    const presetsToCheck = [
      DEFAULT_MAP_PRESET,
      MAP_PRESETS.find((p) => p.id === 'industrial') ?? DEFAULT_MAP_PRESET,
    ];
    let totalChimneysChecked = 0;

    for (let pIdx = 0; pIdx < presetsToCheck.length; pIdx++) {
      const preset = presetsToCheck[pIdx];
      const map = generateCityLevel(
        new THREE.Vector2(0, 0),
        {
          worldSize: 96,
          playerSpeed: 1,
          staminaDuration: 6,
          ratios: { ...preset.ratios },
          riverWidth: preset.riverWidth,
          riverFlow: preset.riverFlow,
          cameraZoom: 22,
          cameraFollow: true,
        },
        101 + pIdx,
      );

      const { doorsByBuilding } = extractBuildingDoors(map.objects);
      const chimneys = extractBuildingChimneys(map.objects);
      totalChimneysChecked += chimneys.length;

      for (const ch of chimneys) {
        const bDoors = doorsByBuilding.get(ch.buildingId) ?? [];
        expect(bDoors.length).toBeGreaterThan(0);

        const colTop = map.collisionGrid.getHighestTopBelow(ch.worldX, ch.worldZ, ch.topY + 0.05);
        expect(colTop).toBeGreaterThanOrEqual(ch.topY - 0.01);
        expect(findChimneyForEntry(ch.worldX, ch.topY, ch.worldZ, chimneys)?.id).toBe(ch.id);
      }
    }

    expect(totalChimneysChecked).toBeGreaterThan(0);
  });

  it('plays the Mario-style pipe descent sound safely without throwing in headless test environments', () => {
    expect(() => soundEffects.playChimneyPipeDescent()).not.toThrow();
    expect(() =>
      soundEffects.playChimneyPipeDescent({ distance: 6, pan: -0.25, isOpponent: false }),
    ).not.toThrow();
  });
});

describe('fun medals, interactive props, cushions, and climbable streetlamps', () => {
  it('computes at least 1 fallback medal on empty stats and awards capped themed medals by stats', () => {
    const empty = createEmptyMatchPlayerStats();
    const fallback = computeMatchMedals(empty, 'tie', GameMode.HIDE_AND_SEEK);
    expect(fallback.length).toBeGreaterThanOrEqual(1);
    expect(fallback.length).toBeLessThanOrEqual(3);

    expect(
      computeMatchMedals({ ...empty, chimneyDescents: 1 }, 'player', GameMode.HIDE_AND_SEEK).some(
        (m) => m.id === 'santa',
      ),
    ).toBe(true);
    expect(
      computeMatchMedals(
        { ...empty, carAlarmsTriggered: 1 },
        'player',
        GameMode.HIDE_AND_SEEK,
      ).some((m) => m.id === 'alarm-king'),
    ).toBe(true);
    expect(
      computeMatchMedals({ ...empty, homeownerEvictions: 1 }, 'ai', GameMode.HIDE_AND_SEEK).some(
        (m) => m.id === 'evicted',
      ),
    ).toBe(true);
    expect(
      computeMatchMedals({ ...empty, hidePropUses: 1 }, 'player', GameMode.HIDE_AND_SEEK).some(
        (m) => m.id === 'raccoon',
      ),
    ).toBe(true);
    expect(
      computeMatchMedals({ ...empty, cushionedFalls: 1 }, 'player', GameMode.HIDE_AND_SEEK).some(
        (m) => m.id === 'acrobat',
      ),
    ).toBe(true);
    expect(
      computeMatchMedals(
        { ...empty, streetlampsClimbed: 1 },
        'player',
        GameMode.HIDE_AND_SEEK,
      ).some((m) => m.id === 'lamppost'),
    ).toBe(true);

    const capped = computeMatchMedals(
      {
        ...empty,
        chimneyDescents: 2,
        carAlarmsTriggered: 2,
        homeownerEvictions: 2,
        hidePropUses: 2,
        cushionedFalls: 2,
        streetlampsClimbed: 2,
      },
      'player',
      GameMode.HIDE_AND_SEEK,
    );
    expect(capped.length).toBeLessThanOrEqual(3);
  });

  it('extracts and detects car alarm triggers and hide-prop entry/exit cleanly', () => {
    const objs: VoxelObject[] = [
      {
        id: 'car-h',
        position: [10, 2.95 / 2, 4],
        scale: [5.6, 2.95, 2.85],
        rotation: 0,
        color: '#ef4444',
        hasAlarm: true,
        type: 'car',
      },
      {
        id: 'car-v',
        position: [-12, 2.95 / 2, -8],
        scale: [5.6, 2.95, 2.85],
        rotation: Math.PI / 2,
        color: '#3b82f6',
        hasAlarm: true,
        type: 'car',
      },
      {
        id: 'bin-1',
        position: [4, 3.05 / 2, -6],
        scale: [2.5, 3.05, 2.5],
        rotation: 0,
        color: '#334155',
        type: 'bin',
      },
      {
        id: 'crate-1',
        position: [-6, 3.05 / 2, 12],
        scale: [2.5, 3.05, 2.5],
        rotation: 0,
        color: '#a16207',
        type: 'crate',
      },
    ];

    const cars = extractCarProps(objs);
    expect(cars.length).toBe(2);
    expect(findTriggeredCar(10.5, 2.95, 4.1, cars)?.id).toBe('car-h');
    expect(findTriggeredCar(-11.8, 2.95, -6.6, cars)?.id).toBe('car-v');
    expect(findTriggeredCar(10.5, 0, 4.1, cars)).toBeNull();
    expect(findTriggeredCar(30, 2.95, 4.1, cars)).toBeNull();

    const hideProps = extractHideProps(objs);
    expect(hideProps.length).toBe(2);

    // Side-push entry into bin from ground
    const sideMatch = findHidePropForEntry(1.8, 0, -6.0, 1, 0, 0, -1, hideProps);
    expect(sideMatch?.id).toBe('bin-1');

    // Downward input entry on top of crate
    const topMatch = findHidePropForEntry(-6.0, 3.05, 12.0, 0, 1, 0, -1, hideProps);
    expect(topMatch?.id).toBe('crate-1');

    // Safe exit outside bin collider and within map bounds
    const grid = new SpatialHashGrid(60);
    grid.insert({
      minX: 4 - 1.25,
      minY: 0,
      minZ: -6 - 1.25,
      maxX: 4 + 1.25,
      maxY: 3.05,
      maxZ: -6 + 1.25,
    });
    const exitPos = computeHidePropExitPos(hideProps[0], 1, 0, 60, grid);
    expect(Math.hypot(exitPos.x - 4, exitPos.z - -6)).toBeGreaterThan(1.5);
    expect(grid.isBlocked(exitPos.x, 0, exitPos.z, 0.5)).toBe(false);
  });

  it('generates smoking residential chimneys, flower boxes, awnings, streetlamps, vehicles, dumpsters, bins, and crates (and no hydrants)', () => {
    const worldSize = 96;
    let smokingChimneys = 0;
    let flowerBoxes = 0;
    let awningsCount = 0;
    let carsCount = 0;
    let tractorsCount = 0;
    let dumpstersCount = 0;
    let hidePropsCount = 0;
    let streetlampsCount = 0;
    let hydrantsCount = 0;

    for (let run = 0; run < 3; run++) {
      const level = generateCityLevel(
        new THREE.Vector2(0, 0),
        {
          worldSize,
          playerSpeed: 0.85,
          staminaDuration: 2.0,
          cameraZoom: 15,
          cameraFollow: true,
          ratios: {
            farm: 18,
            house: 24,
            shop: 10,
            highrise: 16,
            factory: 12,
            ruins: 10,
            bushes: 15,
            foliage: 15,
          },
          riverWidth: 3,
          riverFlow: 2,
        },
        run + 100,
      );

      for (const obj of level.objects) {
        if (obj.type === 'box' || obj.type === 'shop' || obj.type === 'highrise') {
          for (const ch of obj.attachedChimneys ?? []) {
            if (ch.smoke) smokingChimneys++;
          }
          for (const w of obj.windows ?? []) {
            if (w.flowerBox) flowerBoxes++;
          }
          for (const aw of obj.awnings ?? []) {
            awningsCount++;
            const awX = obj.position[0] + aw.pos[0];
            const awY = obj.position[1] + aw.pos[1];
            const awZ = obj.position[2] + aw.pos[2];
            const cushion = level.collisionGrid.getCushionInfoAt(awX, awZ, awY + 0.3);
            expect(cushion).toEqual({ cushioned: true, bounceStrength: 1.0 });
          }
        } else if (obj.type === 'car') {
          carsCount++;
          expect(obj.scale[0]).toBeGreaterThanOrEqual(5.0);
          expect(obj.scale[1]).toBeGreaterThanOrEqual(2.7);
        } else if (obj.type === 'tractor') {
          tractorsCount++;
          expect(obj.scale[0]).toBeGreaterThanOrEqual(5.2);
          expect(obj.scale[1]).toBeGreaterThanOrEqual(4.4);
          expect(obj.scale[2]).toBeGreaterThanOrEqual(3.6);
        } else if (obj.type === 'dumpster') {
          dumpstersCount++;
          expect(obj.scale[0]).toBeGreaterThanOrEqual(3.6);
          expect(obj.scale[1]).toBeGreaterThanOrEqual(2.5);
          const cushion = level.collisionGrid.getCushionInfoAt(
            obj.position[0],
            obj.position[2],
            obj.position[1] + obj.scale[1] / 2,
          );
          expect(cushion).toEqual({ cushioned: true, bounceStrength: 0 });
        } else if (obj.type === 'bin' || obj.type === 'crate') {
          hidePropsCount++;
          expect(obj.scale[0]).toBeGreaterThanOrEqual(2.3);
          expect(obj.scale[1]).toBeGreaterThanOrEqual(2.9);
        } else if ((obj.type as string) === 'hydrant') {
          hydrantsCount++;
        } else if (obj.type === 'streetlamp') {
          streetlampsCount++;
          const hasPoleZone = (level.ladderZones ?? []).some(
            (z) =>
              z.isPole &&
              Math.hypot(z.railX - obj.position[0], z.railZ - obj.position[2]) < 0.05 &&
              z.maxY >= 6.5,
          );
          expect(hasPoleZone).toBe(true);
        }
      }
    }

    expect(smokingChimneys).toBeGreaterThan(0);
    expect(flowerBoxes).toBeGreaterThan(0);
    expect(awningsCount).toBeGreaterThan(0);
    expect(carsCount).toBeGreaterThan(0);
    expect(tractorsCount).toBeGreaterThan(0);
    expect(dumpstersCount).toBeGreaterThan(0);
    expect(hidePropsCount).toBeGreaterThan(0);
    expect(hydrantsCount).toBe(0);
    expect(streetlampsCount).toBeGreaterThan(0);
  });

  it('cushions high falls on awnings (with bounce) and dumpsters (without bounce) and climbs pole streetlamps', () => {
    const worldSize = 40;
    const camera = new THREE.PerspectiveCamera();

    const makeRefs = (startY: number) => ({
      pos: new THREE.Vector3(0, startY, 0),
      vel: new THREE.Vector3(0, 0, 0),
      isGrounded: { current: false },
      isCharging: { current: false },
      landingAnimTimer: { current: 0 },
      jumpDelayTimer: { current: 0 },
      airTimeHighPoint: { current: startY },
      stamina: { current: 100 },
      stunTimer: { current: 0 },
      keys: { current: {} },
      lastDir: { current: new THREE.Vector2(0, 0) },
      jumpPressedPrev: { current: false },
      rollTimer: { current: 0 },
      jumpBufferTimer: { current: 0 },
      isRolling: { current: false },
      stumbleTimer: { current: 0 },
      stumbleVelocity: { current: new THREE.Vector3(0, 0, 0) },
      lastFallDist: { current: 0 },
      ladderState: {
        current: {
          isClimbing: false,
          isLadderSliding: false,
          isLadderHanging: false,
          isLadderMounting: false,
          ladderMountTimer: 0,
          isWallClimbing: false,
          wallClimbProgress: 0,
          wallClimbDir: new THREE.Vector2(0, 0),
        } as LadderState,
      },
    });

    // 1. Awning cushioned bounce landing
    const awningGrid = new SpatialHashGrid(worldSize);
    awningGrid.insert({
      minX: -2,
      minY: 4.55,
      minZ: -2,
      maxX: 2,
      maxY: 5.05,
      maxZ: 2,
      cushionFall: true,
      bounceStrength: 1.0,
    });
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const awningRefs = makeRefs(15.0);
    awningRefs.vel.set(0, -16, 0);

    let awningHit: ReturnType<typeof updatePlayerPhysics> | null = null;
    for (let f = 0; f < 120; f++) {
      const res = updatePlayerPhysics(
        1 / 60,
        awningRefs.pos,
        awningRefs.vel,
        awningRefs.isGrounded,
        awningRefs.isCharging,
        awningRefs.landingAnimTimer,
        awningRefs.jumpDelayTimer,
        awningRefs.airTimeHighPoint,
        awningRefs.stamina,
        awningRefs.stunTimer,
        false,
        awningRefs.keys,
        awningRefs.lastDir,
        awningRefs.jumpPressedPrev,
        1.0,
        awningGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        awningRefs.rollTimer,
        awningRefs.jumpBufferTimer,
        awningRefs.isRolling,
        awningRefs.stumbleTimer,
        awningRefs.stumbleVelocity,
        camera,
        awningRefs.lastFallDist,
        -1,
        0,
        [],
        { moveDir: new THREE.Vector3(0, 0, 0), jump: false, run: false },
        awningRefs.ladderState,
      );
      if (res.landedOnCushion) {
        awningHit = res;
        break;
      }
    }
    expect(awningHit?.landedOnCushion).toBe(true);
    expect(awningHit?.cushionBounce).toBe(true);
    expect(awningHit?.effectiveStunned).toBe(false);
    expect(awningRefs.vel.y).toBeGreaterThan(5);

    // 2. Dumpster cushioned shock-absorption without bounce
    const dumpsterGrid = new SpatialHashGrid(worldSize);
    dumpsterGrid.insert({
      minX: -1.5,
      minY: 0,
      minZ: -1.0,
      maxX: 1.5,
      maxY: 1.75,
      maxZ: 1.0,
      cushionFall: true,
      bounceStrength: 0,
    });
    const dumpsterRefs = makeRefs(13.0);
    dumpsterRefs.vel.set(0, -15, 0);

    let dumpsterHit: ReturnType<typeof updatePlayerPhysics> | null = null;
    for (let f = 0; f < 120; f++) {
      const res = updatePlayerPhysics(
        1 / 60,
        dumpsterRefs.pos,
        dumpsterRefs.vel,
        dumpsterRefs.isGrounded,
        dumpsterRefs.isCharging,
        dumpsterRefs.landingAnimTimer,
        dumpsterRefs.jumpDelayTimer,
        dumpsterRefs.airTimeHighPoint,
        dumpsterRefs.stamina,
        dumpsterRefs.stunTimer,
        false,
        dumpsterRefs.keys,
        dumpsterRefs.lastDir,
        dumpsterRefs.jumpPressedPrev,
        1.0,
        dumpsterGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        dumpsterRefs.rollTimer,
        dumpsterRefs.jumpBufferTimer,
        dumpsterRefs.isRolling,
        dumpsterRefs.stumbleTimer,
        dumpsterRefs.stumbleVelocity,
        camera,
        dumpsterRefs.lastFallDist,
        -1,
        0,
        [],
        { moveDir: new THREE.Vector3(0, 0, 0), jump: false, run: false },
        dumpsterRefs.ladderState,
      );
      if (res.landedOnCushion) {
        dumpsterHit = res;
        break;
      }
    }
    expect(dumpsterHit?.landedOnCushion).toBe(true);
    expect(dumpsterHit?.cushionBounce).toBe(false);
    expect(dumpsterHit?.effectiveStunned).toBe(false);

    // 3. Climbing a freestanding streetlamp pole onto its top perch
    const poleGrid = new SpatialHashGrid(worldSize);
    poleGrid.insert({
      minX: -0.75,
      minY: 6.5,
      minZ: -0.75,
      maxX: 0.75,
      maxY: 6.8,
      maxZ: 0.75,
    });
    const poleZone = {
      minX: -1.55,
      minY: 0,
      minZ: -1.55,
      maxX: 1.55,
      maxY: 6.8,
      maxZ: 1.55,
      faceAngle: 0,
      railX: 0,
      railZ: 0,
      isPole: true,
    };
    const poleRefs = makeRefs(0);
    poleRefs.pos.set(0, 0, -1.0);
    poleRefs.isGrounded.current = true;
    poleRefs.keys.current = { KeyW: true };

    let climbed = false;
    let reachedTop = false;
    for (let f = 0; f < 240; f++) {
      const res = updatePlayerPhysics(
        1 / 60,
        poleRefs.pos,
        poleRefs.vel,
        poleRefs.isGrounded,
        poleRefs.isCharging,
        poleRefs.landingAnimTimer,
        poleRefs.jumpDelayTimer,
        poleRefs.airTimeHighPoint,
        poleRefs.stamina,
        poleRefs.stunTimer,
        false,
        poleRefs.keys,
        poleRefs.lastDir,
        poleRefs.jumpPressedPrev,
        1.0,
        poleGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        poleRefs.rollTimer,
        poleRefs.jumpBufferTimer,
        poleRefs.isRolling,
        poleRefs.stumbleTimer,
        poleRefs.stumbleVelocity,
        camera,
        poleRefs.lastFallDist,
        -1,
        0,
        [poleZone],
        {
          moveDir: new THREE.Vector3(0, 0, 1),
          jump: false,
          run: false,
          climb: true,
          grabLadder: true,
          ladderUp: true,
        },
        poleRefs.ladderState,
      );
      if (res.isClimbing) climbed = true;
      if (poleRefs.pos.y >= 6.4) {
        reachedTop = true;
        break;
      }
    }
    expect(climbed).toBe(true);
    expect(reachedTop).toBe(true);
  });

  it('allows jumping off the top of a streetlamp pole in any direction even while holding jump or pressing down', () => {
    const worldSize = 40;
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(20, 20, 20);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);

    const poleGrid = new SpatialHashGrid(worldSize);
    poleGrid.insert({
      minX: -0.75,
      minY: 6.5,
      minZ: -0.75,
      maxX: 0.75,
      maxY: 6.8,
      maxZ: 0.75,
    });
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const poleZone = {
      minX: -1.55,
      minY: 0,
      minZ: -1.55,
      maxX: 1.55,
      maxY: 6.8,
      maxZ: 1.55,
      faceAngle: 0,
      railX: 0,
      railZ: 0,
      isPole: true,
    };

    const makePoleRefs = (x: number, y: number, z: number, grounded: boolean) => ({
      pos: new THREE.Vector3(x, y, z),
      vel: new THREE.Vector3(0, 0, 0),
      isGrounded: { current: grounded },
      isCharging: { current: false },
      landingAnimTimer: { current: 0 },
      jumpDelayTimer: { current: 0 },
      airTimeHighPoint: { current: y },
      stamina: { current: 100 },
      stunTimer: { current: 0 },
      keys: { current: {} as Record<string, boolean> },
      lastDir: { current: new THREE.Vector2(0, 0) },
      jumpPressedPrev: { current: false },
      rollTimer: { current: 0 },
      jumpBufferTimer: { current: 0 },
      isRolling: { current: false },
      stumbleTimer: { current: 0 },
      stumbleVelocity: { current: new THREE.Vector3(0, 0, 0) },
      lastFallDist: { current: 0 },
      ladderState: {
        current: {
          isClimbing: false,
          isLadderSliding: false,
          isLadderHanging: false,
          isLadderMounting: false,
          ladderMountTimer: 0,
          isWallClimbing: false,
          wallClimbProgress: 0,
          wallClimbDir: new THREE.Vector2(0, 0),
        } as LadderState,
      },
    });

    // 1. Jump East while holding Jump for 15 frames (real keyboard input via keys.current + aiInput check)
    const eastRefs = makePoleRefs(0, 6.8, 0, true);
    let eastPeakY = eastRefs.pos.y;
    let eastSnappedBack = false;
    let eastSawLadderState = false;
    for (let f = 0; f < 36; f++) {
      const holdJump = f < 15;
      const res = updatePlayerPhysics(
        1 / 60,
        eastRefs.pos,
        eastRefs.vel,
        eastRefs.isGrounded,
        eastRefs.isCharging,
        eastRefs.landingAnimTimer,
        eastRefs.jumpDelayTimer,
        eastRefs.airTimeHighPoint,
        eastRefs.stamina,
        eastRefs.stunTimer,
        false,
        eastRefs.keys,
        eastRefs.lastDir,
        eastRefs.jumpPressedPrev,
        1.0,
        poleGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        eastRefs.rollTimer,
        eastRefs.jumpBufferTimer,
        eastRefs.isRolling,
        eastRefs.stumbleTimer,
        eastRefs.stumbleVelocity,
        camera,
        eastRefs.lastFallDist,
        -1,
        0,
        [poleZone],
        {
          moveDir: new THREE.Vector3(1, 0, 0),
          jump: holdJump,
          run: false,
          climb: holdJump,
          grabLadder: holdJump,
          ladderUp: false,
          ladderDown: false,
        },
        eastRefs.ladderState,
      );
      if (eastRefs.pos.y > eastPeakY) eastPeakY = eastRefs.pos.y;
      if (res.isClimbing || res.isLadderSliding) eastSawLadderState = true;
      if (f > 0 && eastRefs.pos.x < 0.02) eastSnappedBack = true;
    }
    expect(eastPeakY).toBeGreaterThan(8.5);
    expect(eastRefs.pos.x).toBeGreaterThan(3.0);
    expect(eastSawLadderState).toBe(false);
    expect(eastSnappedBack).toBe(false);

    // 2a. Jump in downward/south direction via real keyboard input (keys['s'] + keys[' ']) held for 15 frames
    const keySouthRefs = makePoleRefs(0, 6.8, 0, true);
    let keySouthPeakY = keySouthRefs.pos.y;
    let keySouthSawSliding = false;
    for (let f = 0; f < 36; f++) {
      keySouthRefs.keys.current = f < 15 ? { ' ': true, s: true } : { s: true };
      const res = updatePlayerPhysics(
        1 / 60,
        keySouthRefs.pos,
        keySouthRefs.vel,
        keySouthRefs.isGrounded,
        keySouthRefs.isCharging,
        keySouthRefs.landingAnimTimer,
        keySouthRefs.jumpDelayTimer,
        keySouthRefs.airTimeHighPoint,
        keySouthRefs.stamina,
        keySouthRefs.stunTimer,
        false,
        keySouthRefs.keys,
        keySouthRefs.lastDir,
        keySouthRefs.jumpPressedPrev,
        1.0,
        poleGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        keySouthRefs.rollTimer,
        keySouthRefs.jumpBufferTimer,
        keySouthRefs.isRolling,
        keySouthRefs.stumbleTimer,
        keySouthRefs.stumbleVelocity,
        camera,
        keySouthRefs.lastFallDist,
        -1,
        0,
        [poleZone],
        undefined,
        keySouthRefs.ladderState,
      );
      if (keySouthRefs.pos.y > keySouthPeakY) keySouthPeakY = keySouthRefs.pos.y;
      if (res.isLadderSliding || res.isClimbing) keySouthSawSliding = true;
    }
    expect(keySouthPeakY).toBeGreaterThan(8.5);
    expect(Math.hypot(keySouthRefs.pos.x, keySouthRefs.pos.z)).toBeGreaterThan(3.0);
    expect(keySouthSawSliding).toBe(false);

    // 2b. Jump South (+Z) while ladderDown is true for 15 frames
    const southRefs = makePoleRefs(0, 6.8, 0, true);
    let southPeakY = southRefs.pos.y;
    let sawSliding = false;
    for (let f = 0; f < 36; f++) {
      const holdJump = f < 15;
      const res = updatePlayerPhysics(
        1 / 60,
        southRefs.pos,
        southRefs.vel,
        southRefs.isGrounded,
        southRefs.isCharging,
        southRefs.landingAnimTimer,
        southRefs.jumpDelayTimer,
        southRefs.airTimeHighPoint,
        southRefs.stamina,
        southRefs.stunTimer,
        false,
        southRefs.keys,
        southRefs.lastDir,
        southRefs.jumpPressedPrev,
        1.0,
        poleGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        southRefs.rollTimer,
        southRefs.jumpBufferTimer,
        southRefs.isRolling,
        southRefs.stumbleTimer,
        southRefs.stumbleVelocity,
        camera,
        southRefs.lastFallDist,
        -1,
        0,
        [poleZone],
        {
          moveDir: new THREE.Vector3(0, 0, 1),
          jump: holdJump,
          run: false,
          climb: holdJump,
          grabLadder: holdJump,
          ladderDown: true,
        },
        southRefs.ladderState,
      );
      if (southRefs.pos.y > southPeakY) southPeakY = southRefs.pos.y;
      if (res.isLadderSliding) sawSliding = true;
    }
    expect(southPeakY).toBeGreaterThan(8.5);
    expect(southRefs.pos.z).toBeGreaterThan(3.0);
    expect(sawSliding).toBe(false);

    // 3. Coyote jump after stepping off the pole perch edge
    const coyoteRefs = makePoleRefs(0.65, 6.8, 0, true);
    let leftPerchEdge = false;
    for (let f = 0; f < 5; f++) {
      updatePlayerPhysics(
        1 / 60,
        coyoteRefs.pos,
        coyoteRefs.vel,
        coyoteRefs.isGrounded,
        coyoteRefs.isCharging,
        coyoteRefs.landingAnimTimer,
        coyoteRefs.jumpDelayTimer,
        coyoteRefs.airTimeHighPoint,
        coyoteRefs.stamina,
        coyoteRefs.stunTimer,
        false,
        coyoteRefs.keys,
        coyoteRefs.lastDir,
        coyoteRefs.jumpPressedPrev,
        1.0,
        poleGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        coyoteRefs.rollTimer,
        coyoteRefs.jumpBufferTimer,
        coyoteRefs.isRolling,
        coyoteRefs.stumbleTimer,
        coyoteRefs.stumbleVelocity,
        camera,
        coyoteRefs.lastFallDist,
        -1,
        0,
        [poleZone],
        {
          moveDir: new THREE.Vector3(1, 0, 0),
          jump: false,
          run: false,
          climb: false,
          grabLadder: false,
        },
        coyoteRefs.ladderState,
      );
      if (!coyoteRefs.isGrounded.current && coyoteRefs.pos.x > 0.75) {
        leftPerchEdge = true;
        break;
      }
    }
    expect(leftPerchEdge).toBe(true);

    let coyotePeakY = coyoteRefs.pos.y;
    let coyoteSawClimbing = false;
    for (let f = 0; f < 36; f++) {
      const holdJump = f < 15;
      const res = updatePlayerPhysics(
        1 / 60,
        coyoteRefs.pos,
        coyoteRefs.vel,
        coyoteRefs.isGrounded,
        coyoteRefs.isCharging,
        coyoteRefs.landingAnimTimer,
        coyoteRefs.jumpDelayTimer,
        coyoteRefs.airTimeHighPoint,
        coyoteRefs.stamina,
        coyoteRefs.stunTimer,
        false,
        coyoteRefs.keys,
        coyoteRefs.lastDir,
        coyoteRefs.jumpPressedPrev,
        1.0,
        poleGrid,
        bGrid,
        wGrid,
        worldSize,
        true,
        coyoteRefs.rollTimer,
        coyoteRefs.jumpBufferTimer,
        coyoteRefs.isRolling,
        coyoteRefs.stumbleTimer,
        coyoteRefs.stumbleVelocity,
        camera,
        coyoteRefs.lastFallDist,
        -1,
        0,
        [poleZone],
        {
          moveDir: new THREE.Vector3(1, 0, 0),
          jump: holdJump,
          run: false,
          climb: holdJump,
          grabLadder: holdJump,
        },
        coyoteRefs.ladderState,
      );
      if (coyoteRefs.pos.y > coyotePeakY) coyotePeakY = coyoteRefs.pos.y;
      if (res.isClimbing || res.isLadderSliding) coyoteSawClimbing = true;
    }
    expect(coyotePeakY).toBeGreaterThan(8.2);
    expect(coyoteRefs.pos.x).toBeGreaterThan(3.0);
    expect(coyoteSawClimbing).toBe(false);
  });

  it('plays sequential 5-second car alarm, cushion bounce, and hide prop toggle sounds safely without throwing', () => {
    expect(CAR_ALARM_DURATION).toBe(5.0);
    const schedule = getCarAlarmHonkSchedule();
    expect(schedule.length).toBe(CAR_ALARM_HONK_COUNT);
    expect(schedule.length).toBeGreaterThanOrEqual(8);
    expect(schedule[0].start).toBe(0);
    const last = schedule[schedule.length - 1];
    expect(last.start + last.duration).toBeGreaterThanOrEqual(4.5);
    expect(last.start + last.duration).toBeLessThanOrEqual(5.2);
    for (let i = 0; i < schedule.length; i++) {
      if (i > 0) expect(schedule[i].start).toBeGreaterThan(schedule[i - 1].start);
      expect(isCarAlarmHonkActive(schedule[i].start + 0.05)).toBe(true);
      if (i < schedule.length - 1) {
        expect(isCarAlarmHonkActive(schedule[i].start + CAR_ALARM_HONK_DURATION + 0.05)).toBe(
          false,
        );
        expect(CAR_ALARM_HONK_INTERVAL).toBeGreaterThan(CAR_ALARM_HONK_DURATION);
      }
    }
    expect(isCarAlarmHonkActive(-0.1)).toBe(false);
    expect(isCarAlarmHonkActive(5.0)).toBe(false);

    expect(() => soundEffects.playCarAlarm({ distance: 0, pan: 0 })).not.toThrow();
    expect(() => soundEffects.stopCarAlarms()).not.toThrow();
    expect(() => soundEffects.playCushionBounce({ isFabric: true })).not.toThrow();
    expect(() => soundEffects.playCushionBounce({ isFabric: false })).not.toThrow();
    expect(() => soundEffects.playHidePropToggle(true, 'bin')).not.toThrow();
    expect(() => soundEffects.playHidePropToggle(false, 'crate')).not.toThrow();
  });
});

describe('single-story commercial shops with storefronts, adjacent doors, and optional awnings', () => {
  it('includes shop ratio in presets, balanced random maps, and biome normalization', () => {
    for (const preset of MAP_PRESETS) {
      expect(preset.ratios.shop).toBeGreaterThanOrEqual(0);
    }
    const randomConfig = generateBalancedRandomMapConfig();
    expect(randomConfig.ratios.shop).toBeGreaterThanOrEqual(4);
    expect(randomConfig.ratios.shop).toBeLessThanOrEqual(35);

    const { shares, effectiveCoveragePct } = computeNormalizedBiomeShares({
      farm: 20,
      house: 20,
      shop: 20,
      highrise: 20,
      factory: 20,
      ruins: 0,
      bushes: 0,
      foliage: 20,
    });
    expect(effectiveCoveragePct).toBe(64);
    expect(shares.shop).toBeCloseTo(20, 4);
  });

  it('spawns zero shop buildings when ratios.shop = 0', () => {
    const level = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize: 55,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        ratios: {
          farm: 20,
          house: 30,
          shop: 0,
          highrise: 20,
          factory: 15,
          ruins: 10,
          bushes: 5,
          foliage: 25,
        },
        riverWidth: 3,
        riverFlow: 2,
      },
      12,
    );
    expect(level.objects.filter((o) => o.type === 'shop').length).toBe(0);
  });

  it('generates single-story commercial shops with storefronts paired next to doors and optional awnings', () => {
    let totalShops = 0;
    let shopsWithAwnings = 0;
    let shopsWithoutAwnings = 0;
    let checkedDoorEntry = false;

    for (let run = 0; run < 5; run++) {
      const level = generateCityLevel(
        new THREE.Vector2(0, 0),
        {
          worldSize: 64,
          playerSpeed: 0.85,
          staminaDuration: 2.0,
          cameraZoom: 15,
          cameraFollow: true,
          ratios: {
            farm: 8,
            house: 12,
            shop: 42,
            highrise: 10,
            factory: 6,
            ruins: 6,
            bushes: 8,
            foliage: 15,
          },
          riverWidth: 2,
          riverFlow: 2,
        },
        200 + run,
      );

      const shops = level.objects.filter((o) => o.type === 'shop');
      totalShops += shops.length;

      const doorsIdx = extractBuildingDoors(level.objects);

      for (const shop of shops) {
        expect(shop.scale[1]).toBeCloseTo(6.0, 5);
        expect(shop.position[1]).toBeCloseTo(3.0, 5);

        // Verify rooftop collision box top includes +0.3m roof height at 6.3m
        let sampleX = shop.position[0];
        let sampleZ = shop.position[2];
        if (shop.shape?.active && shop.shape.mask) {
          const startX = shop.position[0] - shop.scale[0] / 2;
          const startZ = shop.position[2] - shop.scale[2] / 2;
          let foundCell = false;
          for (let ix = 0; ix < shop.shape.mask.length && !foundCell; ix++) {
            for (let iz = 0; iz < shop.shape.mask[ix].length; iz++) {
              if (shop.shape.mask[ix][iz]) {
                sampleX = startX + ix + 0.5;
                sampleZ = startZ + iz + 0.5;
                foundCell = true;
                break;
              }
            }
          }
        }
        expect(level.collisionGrid.getHighestTopBelow(sampleX, sampleZ, 6.5)).toBeCloseTo(6.3, 3);

        const storefronts = shop.storefronts ?? [];
        const doors = shop.doors ?? [];
        expect(storefronts.length).toBeGreaterThanOrEqual(1);
        expect(doors.length).toBeGreaterThanOrEqual(1);
        for (const d of doors) {
          expect(d.type).toBe('shop');
        }

        // Every storefront must have a shop door directly next to it on the same facade
        for (const sf of storefronts) {
          expect(sf.width).toBeGreaterThanOrEqual(2.5);
          expect(sf.height).toBeGreaterThanOrEqual(3.0);

          const normX = Math.sin(sf.rot[1]);
          const normZ = Math.cos(sf.rot[1]);
          const tanX = Math.abs(normX) > 0.5 ? 0 : 1;
          const tanZ = Math.abs(normX) > 0.5 ? 1 : 0;

          const pairedDoor = doors.find((d) => {
            if (Math.abs(sf.rot[1] - d.rot[1]) >= 0.01) return false;
            const normalOffset = Math.abs(
              (sf.pos[0] - d.pos[0]) * normX + (sf.pos[2] - d.pos[2]) * normZ,
            );
            if (normalOffset >= 0.05) return false;
            const lateralDist = Math.abs(
              (sf.pos[0] - d.pos[0]) * tanX + (sf.pos[2] - d.pos[2]) * tanZ,
            );
            const edgeGap = lateralDist - (sf.width / 2 + 1.0);
            return edgeGap >= -0.001 && edgeGap < 1.0;
          });
          expect(pairedDoor).toBeDefined();
        }

        const awnings = shop.awnings ?? [];
        if (awnings.length > 0) {
          shopsWithAwnings++;
          for (const aw of awnings) {
            const awX = shop.position[0] + aw.pos[0];
            const awY = shop.position[1] + aw.pos[1];
            const awZ = shop.position[2] + aw.pos[2];
            expect(awY).toBeGreaterThan(PLAYER_HEIGHT);
            const cushion = level.collisionGrid.getCushionInfoAt(awX, awZ, awY + 0.3);
            expect(cushion).toEqual({ cushioned: true, bounceStrength: 1.0 });
          }
        } else {
          shopsWithoutAwnings++;
        }

        if (!checkedDoorEntry) {
          const bDoors = doorsIdx.doorsByBuilding.get(shop.id) ?? [];
          expect(bDoors.length).toBeGreaterThanOrEqual(1);
          expect(bDoors[0].type).toBe('shop');
          const hit = findAdjacentDoorForEntry(
            bDoors[0].outsideX,
            0,
            bDoors[0].outsideZ,
            -bDoors[0].normalX,
            -bDoors[0].normalZ,
            doorsIdx.allDoors,
          );
          expect(hit?.id).toBe(bDoors[0].id);
          checkedDoorEntry = true;
        }
      }
    }

    expect(totalShops).toBeGreaterThanOrEqual(4);
    expect(shopsWithAwnings).toBeGreaterThan(0);
    expect(shopsWithoutAwnings).toBeGreaterThan(0);
    expect(checkedDoorEntry).toBe(true);
  });
});

describe('Character X-Ray Outline - Majority Obstruction Only', () => {
  const isoCamForward = new THREE.Vector3(-1, -1, -1).normalize();
  const isoCamPos = new THREE.Vector3(100, 100, 100);
  const orthoCamPos = new THREE.Vector3(100, 100, 100);
  const worldSize = 60;

  it('keeps X-ray outline disabled in open ground and behind low/skinny street props', () => {
    const objs: VoxelObject[] = [
      {
        id: 'bush-1',
        position: [2.2, 0.475, 2.2],
        scale: [1.5, 0.95, 1.5],
        color: '#15803d',
        type: 'bush',
      },
      {
        id: 'fence-1',
        position: [2.2, 0, 12.2],
        scale: [1, 1.2, 1],
        color: '#d4a373',
        type: 'fence',
        neighbors: { n: false, s: false, e: true, w: false },
      },
      {
        id: 'lamp-1',
        position: [-10 + 1.5, 0, -10 + 1.5],
        scale: [0.6, 6.8, 0.6],
        color: '#1e293b',
        type: 'streetlamp',
      },
    ];
    const grid = buildCharacterOcclusionGrid(objs, worldSize);

    // Clear open space
    const openFrac = computeCharacterOcclusionFraction(
      { x: -18, y: 0, z: -18 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(openFrac).toBe(0);
    expect(isCharacterMostlyOccluded(openFrac)).toBe(false);

    // Standing right behind a 0.95m bush
    const bushFrac = computeCharacterOcclusionFraction(
      { x: 0.7, y: 0, z: 0.7 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(bushFrac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(bushFrac)).toBe(false);

    // Standing behind a 1.2m fence
    const fenceFrac = computeCharacterOcclusionFraction(
      { x: 0.9, y: 0, z: 10.9 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(fenceFrac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(fenceFrac)).toBe(false);

    // Standing behind a slender streetlamp pole
    const lampFrac = computeCharacterOcclusionFraction(
      { x: -10, y: 0, z: -10 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(lampFrac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(lampFrac)).toBe(false);
  });

  it('keeps X-ray off when a wall only clips a minor lateral sliver of the character', () => {
    const objs: VoxelObject[] = [
      {
        id: 'ruin-side',
        position: [2.4, 2.5, 1.39],
        scale: [1.2, 5.0, 0.78],
        color: '#78716c',
        type: 'ruin',
      },
    ];
    const grid = buildCharacterOcclusionGrid(objs, worldSize);
    const frac = computeCharacterOcclusionFraction(
      { x: 0.5, y: 0, z: 0.5 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(frac).toBeGreaterThan(0);
    expect(frac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(frac)).toBe(false);
  });

  it('distinguishes low car hood from tall car cabin, tractor cab, and tall ruin pillar', () => {
    const objs: VoxelObject[] = [
      {
        id: 'car-1',
        position: [0, 2.95 / 2, 0],
        scale: [5.6, 2.95, 2.85],
        rotation: 0,
        color: '#ef4444',
        type: 'car',
      },
      {
        id: 'tractor-1',
        position: [-15, 4.65 / 2, 0],
        scale: [5.55, 4.65, 3.85],
        rotation: 0,
        color: '#16a34a',
        type: 'tractor',
      },
      {
        id: 'ruin-tall',
        position: [15, 2.5, 15],
        scale: [3.0, 5.0, 3.0],
        color: '#78716c',
        type: 'ruin',
      },
    ];
    const grid = buildCharacterOcclusionGrid(objs, worldSize);

    // Under steep 35° isometric view: standing behind low car hood stays <= 50%
    const hoodFrac = computeCharacterOcclusionFraction(
      { x: 0.45, y: 0, z: -2.2 },
      orthoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(hoodFrac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(hoodFrac)).toBe(false);

    // Standing behind the taller 4.65m tractor cab -> > 50%
    const tractorCabFrac = computeCharacterOcclusionFraction(
      { x: -17.5, y: 0, z: -2.15 },
      orthoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(tractorCabFrac).toBeGreaterThan(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(tractorCabFrac)).toBe(true);

    // Centered behind a tall ruin pillar -> > 50%
    const ruinFrac = computeCharacterOcclusionFraction(
      { x: 12.6, y: 0, z: 12.6 },
      orthoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(ruinFrac).toBeGreaterThan(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(ruinFrac)).toBe(true);

    // Under a lower OrbitControls angle: car hood stays <= 50%, car cabin reaches > 50%
    const lowAngleCamForward = new THREE.Vector3(-1, -0.35, -1).normalize();
    const lowHoodFrac = computeCharacterOcclusionFraction(
      { x: 0.45, y: 0, z: -2.2 },
      orthoCamPos,
      lowAngleCamForward,
      true,
      grid,
    );
    expect(lowHoodFrac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(lowHoodFrac)).toBe(false);

    const lowCabinFrac = computeCharacterOcclusionFraction(
      { x: -2.0, y: 0, z: -2.15 },
      orthoCamPos,
      lowAngleCamForward,
      true,
      grid,
    );
    expect(lowCabinFrac).toBeGreaterThan(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(lowCabinFrac)).toBe(true);
  });

  it('ignores buildings that have faded out due to building occlusion', () => {
    const bldg: VoxelObject = {
      id: 'house-front',
      position: [4, 3, 4],
      scale: [6, 6, 6],
      color: '#f8fafc',
      type: 'box',
    };
    const grid = buildCharacterOcclusionGrid([bldg], worldSize);
    const charPos = { x: -0.6, y: 0, z: -0.6 };

    const opaqueFrac = computeCharacterOcclusionFraction(
      charPos,
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(opaqueFrac).toBeGreaterThan(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(opaqueFrac)).toBe(true);

    const fadedFrac = computeCharacterOcclusionFraction(
      charPos,
      isoCamPos,
      isoCamForward,
      true,
      grid,
      new Set(['house-front']),
    );
    expect(fadedFrac).toBe(0);
    expect(isCharacterMostlyOccluded(fadedFrac)).toBe(false);
  });

  it('handles tall wheat fields cleanly (off on outer parted edge, on deep inside)', () => {
    const wheatObjs: VoxelObject[] = [];
    for (let x = 0; x <= 6; x++) {
      for (let z = 0; z <= 6; z++) {
        wheatObjs.push({
          id: `w-${x}-${z}`,
          position: [x + 0.5, 2.0, z + 0.5],
          scale: [1, 4.0, 1],
          color: '#eab308',
          type: 'wheat',
        });
      }
    }
    const grid = buildCharacterOcclusionGrid(wheatObjs, worldSize);

    // Outer camera-facing edge tile: local stalks part around feet, no tall rows in front
    const edgeFrac = computeCharacterOcclusionFraction(
      { x: 6.5, y: 0, z: 6.5 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(edgeFrac).toBeLessThanOrEqual(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(edgeFrac)).toBe(false);

    // Deep inside wheat patch behind multiple foreground wheat rows
    const deepFrac = computeCharacterOcclusionFraction(
      { x: 1.5, y: 0, z: 1.5 },
      isoCamPos,
      isoCamForward,
      true,
      grid,
    );
    expect(deepFrac).toBeGreaterThan(CHARACTER_XRAY_OCCLUSION_THRESHOLD);
    expect(isCharacterMostlyOccluded(deepFrac)).toBe(true);
  });

  it('applies hysteresis deadband so outline never flickers around 50%', () => {
    expect(isCharacterMostlyOccluded(CHARACTER_XRAY_OCCLUSION_THRESHOLD, false)).toBe(false);
    expect(isCharacterMostlyOccluded(0.55, false)).toBe(true);
    expect(isCharacterMostlyOccluded(0.47, true)).toBe(true);
    expect(isCharacterMostlyOccluded(CHARACTER_XRAY_HYSTERESIS_OFF_THRESHOLD, true)).toBe(false);
  });
});

describe('Streetlamp Top Light Pool Selector', () => {
  const makeLamp = (id: string, x: number, z: number): VoxelObject => ({
    id,
    position: [x, 3.4, z],
    scale: [0.35, 6.8, 0.35],
    color: '#1e293b',
    accentColor: '#fef08a',
    type: 'streetlamp',
  });

  it('selects the nearest STREETLAMP_LIGHT_POOL_SIZE streetlamps sorted by ascending XZ distance', () => {
    const lamps: VoxelObject[] = [
      makeLamp('far-1', 40, 40),
      makeLamp('mid-1', 12, 0),
      makeLamp('near-3', 5, 4),
      makeLamp('near-1', 1, 2),
      makeLamp('far-2', -35, 25),
      makeLamp('near-4', -7, -3),
      makeLamp('near-2', -3, 2),
      makeLamp('mid-2', 9, -6),
      makeLamp('mid-3', 14, -10),
    ];

    const outIdx = new Int32Array(STREETLAMP_LIGHT_POOL_SIZE);
    const outDistSq = new Float64Array(STREETLAMP_LIGHT_POOL_SIZE);
    const count = selectNearestStreetlampIndices(lamps, 0, 0, outIdx, outDistSq);

    expect(count).toBe(STREETLAMP_LIGHT_POOL_SIZE);
    const selectedIds = Array.from(outIdx.slice(0, count)).map((i) => lamps[i].id);
    expect(selectedIds).toEqual(['near-1', 'near-2', 'near-3', 'near-4', 'mid-2', 'mid-1']);
    for (let i = 1; i < count; i++) {
      expect(outDistSq[i]).toBeGreaterThanOrEqual(outDistSq[i - 1]);
    }
  });

  it('handles fewer streetlamps than pool slots and empty lists', () => {
    const lamps: VoxelObject[] = [makeLamp('b', 10, 0), makeLamp('a', 2, 0)];
    const outIdx = new Int32Array(STREETLAMP_LIGHT_POOL_SIZE);
    const outDistSq = new Float64Array(STREETLAMP_LIGHT_POOL_SIZE);

    expect(selectNearestStreetlampIndices([], 0, 0, outIdx, outDistSq)).toBe(0);

    const count = selectNearestStreetlampIndices(lamps, 0, 0, outIdx, outDistSq);
    expect(count).toBe(2);
    expect([lamps[outIdx[0]].id, lamps[outIdx[1]].id]).toEqual(['a', 'b']);
  });
});

describe('Awning Height & Width Adaptation to Different Door Heights', () => {
  it('computes clearance-preserving awning height and width for standard, shop, industrial, and custom doors', () => {
    // Standard/shop door (4.40m tall, 2.04m wide) on 6m building
    expect(computeAwningWorldYForOpeningTop(4.4, 6.0)).toBeCloseTo(4.88, 2);
    // Shop storefront assembly (4.48m tall) on 6m shop building
    expect(computeAwningWorldYForOpeningTop(4.48, 6.0)).toBeCloseTo(4.96, 2);
    // Industrial door (6.00m tall, 4.00m wide) on >=12m highrise
    const indAwY = computeAwningWorldYForOpeningTop(6.0, 12.0);
    expect(indAwY).toBeCloseTo(6.48, 2);
    expect(indAwY! - AWNING_VALANCE_DROP).toBeGreaterThanOrEqual(6.0);
    // Single-story 6m building cannot fit an awning above a 6.0m industrial door below roofline
    expect(computeAwningWorldYForOpeningTop(6.0, 6.0)).toBeNull();
    // Arbitrary taller/custom door opening (5.20m)
    expect(computeAwningWorldYForOpeningTop(5.2, 12.0)).toBeCloseTo(5.68, 2);

    // Door widths must always be covered by computed awning widths (clamped cleanly to facade width)
    expect(computeAwningWidthForDoor('standard')).toBeGreaterThanOrEqual(
      getDoorWorldDimensions('standard').width,
    );
    expect(computeAwningWidthForDoor('shop')).toBeGreaterThanOrEqual(
      getDoorWorldDimensions('shop').width,
    );
    expect(computeAwningWidthForDoor('industrial')).toBeGreaterThanOrEqual(
      getDoorWorldDimensions('industrial').width,
    );
    expect(computeAwningWidthForDoor('industrial', 4.0)).toBeGreaterThanOrEqual(4.0);
  });

  it('never clips awnings into standard, shop, or 6m industrial doors across generated city maps', () => {
    let sawStandardOrShopDoorAwning = false;
    let sawIndustrialDoorAwning = false;

    for (let run = 0; run < 8; run++) {
      const level = generateCityLevel(
        new THREE.Vector2(0, 0),
        {
          worldSize: 80,
          playerSpeed: 0.85,
          staminaDuration: 2.0,
          cameraZoom: 15,
          cameraFollow: true,
          ratios: {
            farm: 6,
            house: 24,
            shop: 20,
            highrise: 40,
            factory: 6,
            ruins: 4,
            bushes: 5,
            foliage: 10,
          },
          riverWidth: 2,
          riverFlow: 2,
        },
        300 + run,
      );

      for (const obj of level.objects) {
        if (
          obj.type !== 'box' &&
          obj.type !== 'shop' &&
          obj.type !== 'highrise' &&
          obj.type !== 'factory'
        ) {
          continue;
        }
        const awnings = obj.awnings ?? [];
        const doors = obj.doors ?? [];
        const storefronts = obj.storefronts ?? [];
        const bHeight = obj.scale[1];
        const bCenterY = obj.position[1];

        for (const aw of awnings) {
          const awWorldY = bCenterY + aw.pos[1];
          // Must sit cleanly below roofline
          expect(awWorldY + AWNING_BACK_RISE).toBeLessThanOrEqual(bHeight);

          const normX = Math.sin(aw.rot[1]);
          const normZ = Math.cos(aw.rot[1]);
          const tanX = Math.abs(normX) > 0.5 ? 0 : 1;
          const tanZ = Math.abs(normX) > 0.5 ? 1 : 0;

          for (const door of doors) {
            const dNormX = Math.sin(door.rot[1]);
            const dNormZ = Math.cos(door.rot[1]);
            if (Math.abs(dNormX - normX) >= 0.05 || Math.abs(dNormZ - normZ) >= 0.05) continue;

            // Same facade plane check
            const normalDist = Math.abs(
              (door.pos[0] - aw.pos[0]) * normX + (door.pos[2] - aw.pos[2]) * normZ,
            );
            if (normalDist >= 1.5) continue;

            const doorW = getDoorWorldDimensions(door.type).width;
            const tanDist = Math.abs(
              (door.pos[0] - aw.pos[0]) * tanX + (door.pos[2] - aw.pos[2]) * tanZ,
            );
            if (tanDist >= aw.width * 0.5 + doorW * 0.5 + 0.1) continue;

            const doorTopY = getDoorWorldTopY(door.pos[1], bCenterY, door.type);
            expect(awWorldY - AWNING_VALANCE_DROP).toBeGreaterThanOrEqual(doorTopY);

            if (door.type === 'industrial') {
              sawIndustrialDoorAwning = true;
              expect(aw.width).toBeGreaterThanOrEqual(doorW);
              expect(awWorldY).toBeGreaterThanOrEqual(6.4);
            } else {
              sawStandardOrShopDoorAwning = true;
              expect(awWorldY).toBeLessThan(5.5);
            }
          }

          if (obj.type === 'shop') {
            for (const sf of storefronts) {
              const sNormX = Math.sin(sf.rot[1]);
              const sNormZ = Math.cos(sf.rot[1]);
              if (Math.abs(sNormX - normX) >= 0.05 || Math.abs(sNormZ - normZ) >= 0.05) continue;

              const normalDist = Math.abs(
                (sf.pos[0] - aw.pos[0]) * normX + (sf.pos[2] - aw.pos[2]) * normZ,
              );
              if (normalDist >= 1.5) continue;

              const tanDist = Math.abs(
                (sf.pos[0] - aw.pos[0]) * tanX + (sf.pos[2] - aw.pos[2]) * tanZ,
              );
              if (tanDist >= aw.width * 0.5 + sf.width * 0.5 + 0.1) continue;

              const storefrontTopY = bCenterY + sf.pos[1] + sf.height * 0.5 + 0.13;
              expect(awWorldY - AWNING_VALANCE_DROP).toBeGreaterThanOrEqual(storefrontTopY);

              if (sf.signPos) {
                const signBottomY = bCenterY + sf.signPos[1] - 0.29;
                expect(awWorldY + AWNING_BACK_RISE).toBeLessThanOrEqual(signBottomY);
              }
            }
          }
        }
      }
    }

    expect(sawStandardOrShopDoorAwning).toBe(true);
    expect(sawIndustrialDoorAwning).toBe(true);
  });
});

describe('Hide Prop Crouching & Enter/Exit Animation', () => {
  const binProp = {
    id: 'bin-test',
    kind: 'bin' as const,
    worldX: 0,
    worldZ: 0,
    topY: 3.05,
    halfWidth: 1.25,
    halfDepth: 1.25,
  };

  it('crouches deeply inside bins/crates so only a small top part of the head peeks above the rim', () => {
    expect(HIDE_PROP_INSIDE_Y).toBeGreaterThanOrEqual(0.2);

    const binRimY = 3.06;
    const headPeekAmount = HIDE_PROP_CROUCH_HEAD_TOP_Y - binRimY;
    expect(headPeekAmount).toBeGreaterThan(0.15);
    expect(headPeekAmount).toBeLessThanOrEqual(0.4);

    const crouchedBodyTopY =
      HIDE_PROP_INSIDE_Y +
      HIDE_PROP_CROUCH_BODY_LOCAL_Y +
      2.4 * HIDE_PROP_CROUCH_BODY_SCALE_Y * 0.5;
    expect(crouchedBodyTopY).toBeLessThan(2.1);

    const tuckedDiagonal = 1.4 * HIDE_PROP_CROUCH_TUCK_XZ * Math.SQRT2;
    expect(tuckedDiagonal).toBeLessThan(1.92);
  });

  it('animates a leap over the rim and crouch into the bin when entering from the street or from on top', () => {
    expect(HIDE_PROP_ENTER_DURATION).toBeGreaterThan(0.3);

    const start = computeHidePropEnterPose(2.0, 0, 0, binProp, 0);
    expect(start.x).toBeCloseTo(2.0, 4);
    expect(start.y).toBeCloseTo(0, 4);
    expect(start.crouch).toBe(0);

    const midRim = computeHidePropEnterPose(2.0, 0, 0, binProp, 0.35);
    expect(midRim.y).toBeGreaterThan(binProp.topY);
    expect(midRim.tiltX).toBeGreaterThan(0.2);

    const settled = computeHidePropEnterPose(2.0, 0, 0, binProp, 1);
    expect(settled.x).toBeCloseTo(0, 4);
    expect(settled.z).toBeCloseTo(0, 4);
    expect(settled.y).toBeCloseTo(HIDE_PROP_INSIDE_Y, 4);
    expect(settled.crouch).toBe(1);

    const fromTopMid = computeHidePropEnterPose(0, binProp.topY, 0, binProp, 0.25);
    expect(fromTopMid.y).toBeGreaterThan(binProp.topY);
    const fromTopEnd = computeHidePropEnterPose(0, binProp.topY, 0, binProp, 1);
    expect(fromTopEnd.y).toBeCloseTo(HIDE_PROP_INSIDE_Y, 4);
    expect(fromTopEnd.crouch).toBe(1);
  });

  it('animates popping out and hopping clear onto the street when exiting the bin', () => {
    expect(HIDE_PROP_EXIT_DURATION).toBeGreaterThan(0.25);

    const start = computeHidePropExitPose(binProp, 2.2, 0, 0);
    expect(start.x).toBeCloseTo(0, 4);
    expect(start.y).toBeCloseTo(HIDE_PROP_INSIDE_Y, 4);
    expect(start.crouch).toBe(1);

    const midAir = computeHidePropExitPose(binProp, 2.2, 0, 0.5);
    expect(midAir.y).toBeGreaterThan(binProp.topY);
    expect(midAir.crouch).toBeLessThan(0.15);

    const landed = computeHidePropExitPose(binProp, 2.2, 0, 1);
    expect(landed.x).toBeCloseTo(2.2, 4);
    expect(landed.z).toBeCloseTo(0, 4);
    expect(landed.y).toBeCloseTo(0, 4);
    expect(landed.crouch).toBe(0);
    expect(landed.tiltX).toBeCloseTo(0, 4);
  });

  it('opens and closes the round metal bin lid smoothly on enter/exit without clipping the crouched head', () => {
    const closed = computeBinLidAnimState('closed', 0);
    expect(closed).toEqual({ angle: 0, liftY: 0 });

    const enterStart = computeBinLidAnimState('entering', 0);
    expect(enterStart).toEqual({ angle: 0, liftY: 0 });

    const enterPeak = computeBinLidAnimState('entering', 0.45);
    expect(enterPeak.angle).toBeCloseTo(BIN_LID_MAX_OPEN_ANGLE, 4);
    expect(enterPeak.liftY).toBeCloseTo(0.1, 4);

    const enterEnd = computeBinLidAnimState('entering', 1);
    expect(enterEnd.angle).toBeCloseTo(BIN_LID_HIDING_REST_ANGLE, 4);
    expect(enterEnd.liftY).toBeCloseTo(BIN_LID_HIDING_LIFT_Y, 4);

    const hiding = computeBinLidAnimState('hiding', 1);
    expect(hiding.angle).toBeCloseTo(BIN_LID_HIDING_REST_ANGLE, 4);
    expect(hiding.liftY).toBeCloseTo(BIN_LID_HIDING_LIFT_Y, 4);

    // At the rear edge of the crouched head (z = -0.63), the lid's inner rim sits strictly above HIDE_PROP_CROUCH_HEAD_TOP_Y
    const binCenterY = 3.05 / 2;
    const lidPivotY = binCenterY + BIN_LID_HINGE_LOCAL_Y + hiding.liftY;
    const lidInnerSkirtOffset = -0.06;
    const rearHeadEdgeRimY =
      lidPivotY +
      Math.cos(hiding.angle) * lidInnerSkirtOffset +
      Math.sin(hiding.angle) * (1.18 - 0.63);
    expect(rearHeadEdgeRimY).toBeGreaterThan(HIDE_PROP_CROUCH_HEAD_TOP_Y);

    const exitStart = computeBinLidAnimState('exiting', 0);
    expect(exitStart).toEqual(hiding);

    const exitOpen = computeBinLidAnimState('exiting', 0.25);
    expect(exitOpen.angle).toBeCloseTo(BIN_LID_MAX_OPEN_ANGLE, 4);

    const exitClosed = computeBinLidAnimState('exiting', 1);
    expect(exitClosed).toEqual({ angle: 0, liftY: 0 });

    const level = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize: 96,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        riverWidth: 2,
        riverFlow: 2,
        ratios: {
          farm: 6,
          house: 24,
          shop: 20,
          highrise: 40,
          factory: 6,
          ruins: 4,
          bushes: 5,
          foliage: 10,
        },
      },
      77,
    );
    const metalBins = level.objects.filter((o) => o.type === 'bin');
    expect(metalBins.length).toBeGreaterThan(0);
    expect(metalBins[0].color).toBe('#94a3b8');
    expect(metalBins[0].accentColor).toBe('#cbd5e1');
    const extracted = extractHideProps(metalBins);
    expect(extracted[0].rotation).toBe(metalBins[0].rotation ?? 0);
  });
});

describe('Awning Ceiling Collision - Jumping Under Awnings', () => {
  const worldSize = 40;
  const camera = new THREE.PerspectiveCamera();

  const makeAwningTestRefs = (x: number, y: number, z: number) => ({
    pos: new THREE.Vector3(x, y, z),
    vel: new THREE.Vector3(0, 0, 0),
    isGrounded: { current: y === 0 },
    isCharging: { current: false },
    landingAnimTimer: { current: 0 },
    jumpDelayTimer: { current: 0 },
    airTimeHighPoint: { current: y },
    stamina: { current: STAMINA_MAX },
    stunTimer: { current: 0 },
    keys: { current: {} },
    lastDir: { current: new THREE.Vector2(0, 0) },
    jumpPressedPrev: { current: false },
    rollTimer: { current: 0 },
    jumpBufferTimer: { current: 0 },
    isRolling: { current: false },
    stumbleTimer: { current: 0 },
    stumbleVelocity: { current: new THREE.Vector3(0, 0, 0) },
    lastFallDist: { current: 0 },
    ladderState: {
      current: {
        isClimbing: false,
        isLadderSliding: false,
        isLadderHanging: false,
        isLadderMounting: false,
        ladderMountTimer: 0,
        isWallClimbing: false,
        wallClimbProgress: 0,
        wallClimbDir: new THREE.Vector2(0, 0),
      } as LadderState,
    },
  });

  const stepPhysics = (
    refs: ReturnType<typeof makeAwningTestRefs>,
    grid: SpatialHashGrid,
    bGrid: number[][],
    wGrid: number[][],
    dt: number,
    aiInput: {
      moveDir: THREE.Vector3;
      jump: boolean;
      run: boolean;
      climb?: boolean;
    },
  ) =>
    updatePlayerPhysics(
      dt,
      refs.pos,
      refs.vel,
      refs.isGrounded,
      refs.isCharging,
      refs.landingAnimTimer,
      refs.jumpDelayTimer,
      refs.airTimeHighPoint,
      refs.stamina,
      refs.stunTimer,
      false,
      refs.keys,
      refs.lastDir,
      refs.jumpPressedPrev,
      1.0,
      grid,
      bGrid,
      wGrid,
      worldSize,
      true,
      refs.rollTimer,
      refs.jumpBufferTimer,
      refs.isRolling,
      refs.stumbleTimer,
      refs.stumbleVelocity,
      camera,
      refs.lastFallDist,
      -1,
      0,
      [],
      aiInput,
      refs.ladderState,
    );

  it('blocks upward jump cleanly under a standard awning without clipping or sideways push-out', () => {
    const grid = new SpatialHashGrid(worldSize);
    const awningMinY = 4.45;
    grid.insert({
      minX: -1.6,
      minY: awningMinY,
      minZ: -1.05,
      maxX: 1.6,
      maxY: 5.18,
      maxZ: 1.05,
      cushionFall: true,
      bounceStrength: 1.0,
    });
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);
    const refs = makeAwningTestRefs(0, 0, 0);

    let maxHeadY = 0;
    let sawUpwardLaunch = false;
    let bonked = false;

    for (let f = 0; f < 60; f++) {
      stepPhysics(refs, grid, bGrid, wGrid, 1 / 60, {
        moveDir: new THREE.Vector3(0, 0, 0),
        jump: f === 0,
        run: false,
      });
      if (f === 0) {
        expect(refs.isGrounded.current).toBe(false);
        sawUpwardLaunch = refs.pos.y > 0;
      }
      const headY = refs.pos.y + PLAYER_HEIGHT;
      maxHeadY = Math.max(maxHeadY, headY);
      expect(headY).toBeLessThanOrEqual(awningMinY);
      expect(Math.abs(refs.pos.x)).toBeLessThan(0.01);
      expect(Math.abs(refs.pos.z)).toBeLessThan(0.01);
      if (f > 0 && headY >= awningMinY - 0.05 && refs.vel.y <= 0) {
        bonked = true;
      }
    }

    expect(sawUpwardLaunch).toBe(true);
    expect(bonked).toBe(true);
    expect(maxHeadY).toBeLessThanOrEqual(awningMinY);
    expect(refs.pos.y).toBe(0);
    expect(refs.isGrounded.current).toBe(true);
  });

  it('enforces ceiling collision at awning edges within PLAYER_RADIUS and on taller industrial awnings', () => {
    const grid = new SpatialHashGrid(worldSize);
    const awningMinY = 4.45;
    grid.insert({
      minX: -1.6,
      minY: awningMinY,
      minZ: -1.05,
      maxX: 1.6,
      maxY: 5.18,
      maxZ: 1.05,
      cushionFall: true,
      bounceStrength: 1.0,
    });
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);

    // Character center 0.35m outside the front edge (1.05 + 0.35 = 1.40), still overlapping via PLAYER_RADIUS (0.8)
    expect(getCeilingHeight(0, 1.4, 0, grid, bGrid, worldSize, PLAYER_RADIUS)).toBeCloseTo(
      awningMinY,
      5,
    );

    const edgeRefs = makeAwningTestRefs(0, 0, 1.4);
    for (let f = 0; f < 45; f++) {
      stepPhysics(edgeRefs, grid, bGrid, wGrid, 1 / 60, {
        moveDir: new THREE.Vector3(0, 0, 0),
        jump: f < 20,
        run: false,
      });
      expect(edgeRefs.pos.y + PLAYER_HEIGHT).toBeLessThanOrEqual(awningMinY);
    }

    // Taller industrial awning above a 6.0m door (underside ~6.05m): full jump arc (~6.7m head) must stop below 6.05m
    const tallGrid = new SpatialHashGrid(worldSize);
    const tallMinY = 6.05;
    tallGrid.insert({
      minX: -2.4,
      minY: tallMinY,
      minZ: -1.05,
      maxX: 2.4,
      maxY: 6.78,
      maxZ: 1.05,
      cushionFall: true,
      bounceStrength: 1.0,
    });
    const tallRefs = makeAwningTestRefs(0, 0, 0);
    let maxTallHead = 0;
    for (let f = 0; f < 60; f++) {
      stepPhysics(tallRefs, tallGrid, bGrid, wGrid, 1 / 60, {
        moveDir: new THREE.Vector3(0, 0, 0),
        jump: f < 25,
        run: false,
      });
      const headY = tallRefs.pos.y + PLAYER_HEIGHT;
      maxTallHead = Math.max(maxTallHead, headY);
      expect(headY).toBeLessThanOrEqual(tallMinY);
      expect(Math.abs(tallRefs.pos.x)).toBeLessThan(0.01);
      expect(Math.abs(tallRefs.pos.z)).toBeLessThan(0.01);
    }
    expect(maxTallHead).toBeGreaterThan(5.9);
    expect(maxTallHead).toBeLessThanOrEqual(tallMinY);
  });

  it('prevents tunneling on large frame deltas, prevents climbing walls through awnings, and keeps walking/bouncing intact', () => {
    const grid = new SpatialHashGrid(worldSize);
    const awningMinY = 4.45;
    // Building wall along -Z, awning protruding over Z in [0, 2.1]
    grid.insert({
      minX: -4,
      minY: 0,
      minZ: -4,
      maxX: 4,
      maxY: 6.3,
      maxZ: 0,
    });
    grid.insert({
      minX: -1.6,
      minY: awningMinY,
      minZ: 0,
      maxX: 1.6,
      maxY: 5.18,
      maxZ: 2.1,
      cushionFall: true,
      bounceStrength: 1.0,
    });
    const bGrid = createEmptyGrid(worldSize);
    const wGrid = createEmptyGrid(worldSize);

    // 1. Large lag-spike dt jump must never tunnel above awningMinY
    const lagRefs = makeAwningTestRefs(0, 0, 1.05);
    stepPhysics(lagRefs, grid, bGrid, wGrid, 0.2, {
      moveDir: new THREE.Vector3(0, 0, 0),
      jump: true,
      run: false,
    });
    expect(lagRefs.pos.y + PLAYER_HEIGHT).toBeLessThanOrEqual(awningMinY);

    // 2. Pressing jump/climb toward the building wall under an awning cannot wall-climb through the awning
    const climbRefs = makeAwningTestRefs(0, 0.85, 1.05);
    climbRefs.pos.z = 0.85;
    climbRefs.pos.y = 0;
    for (let f = 0; f < 45; f++) {
      stepPhysics(climbRefs, grid, bGrid, wGrid, 1 / 60, {
        moveDir: new THREE.Vector3(0, 0, -1),
        jump: true,
        run: false,
        climb: true,
      });
      expect(climbRefs.pos.y + PLAYER_HEIGHT).toBeLessThanOrEqual(awningMinY);
      expect(climbRefs.ladderState.current.isWallClimbing).toBe(false);
    }

    // 3. Walking smoothly under the awning passes unobstructed at y = 0
    const walkRefs = makeAwningTestRefs(-3.0, 0, 1.1);
    for (let f = 0; f < 50; f++) {
      stepPhysics(walkRefs, grid, bGrid, wGrid, 1 / 60, {
        moveDir: new THREE.Vector3(1, 0, 0),
        jump: false,
        run: false,
      });
    }
    expect(walkRefs.pos.x).toBeGreaterThan(2.0);
    expect(walkRefs.pos.y).toBe(0);

    // 4. Generated city map awnings align minY with AWNING_VALANCE_DROP and block upward jumps cleanly
    const level = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize: 80,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        riverWidth: 0,
        riverFlow: 0,
        ratios: {
          farm: 0,
          house: 35,
          shop: 35,
          highrise: 30,
          factory: 0,
          ruins: 0,
          bushes: 0,
          foliage: 0,
        },
      },
      42,
    );
    const awningHost = level.objects.find((o) => (o.awnings?.length ?? 0) > 0);
    expect(awningHost).toBeDefined();
    const aw = awningHost!.awnings![0];
    const awWorldX = awningHost!.position[0] + aw.pos[0];
    const awWorldY = awningHost!.position[1] + aw.pos[1];
    const awWorldZ = awningHost!.position[2] + aw.pos[2];
    const expectedMinY = awWorldY - AWNING_VALANCE_DROP;
    const boxes = level.collisionGrid.query(awWorldX, awWorldZ, 0.2);
    const awBox = boxes.find((b) => b.cushionFall && Math.abs(b.maxY - (awWorldY + 0.3)) < 1e-4);
    expect(awBox).toBeDefined();
    expect(awBox!.minY).toBeCloseTo(expectedMinY, 4);

    // Jump right underneath that real awning (offset slightly outward along awning front normal to be clear of the wall)
    const rotY = aw.rot[1];
    const testX = awWorldX + Math.sin(rotY) * 0.25;
    const testZ = awWorldZ + Math.cos(rotY) * 0.25;
    const genGridRadius = level.worldSize;
    const genRefs = {
      ...makeAwningTestRefs(testX, 0, testZ),
    };
    for (let f = 0; f < 50; f++) {
      updatePlayerPhysics(
        1 / 60,
        genRefs.pos,
        genRefs.vel,
        genRefs.isGrounded,
        genRefs.isCharging,
        genRefs.landingAnimTimer,
        genRefs.jumpDelayTimer,
        genRefs.airTimeHighPoint,
        genRefs.stamina,
        genRefs.stunTimer,
        false,
        genRefs.keys,
        genRefs.lastDir,
        genRefs.jumpPressedPrev,
        1.0,
        level.collisionGrid,
        level.bGrid,
        level.wGrid,
        genGridRadius,
        true,
        genRefs.rollTimer,
        genRefs.jumpBufferTimer,
        genRefs.isRolling,
        genRefs.stumbleTimer,
        genRefs.stumbleVelocity,
        camera,
        genRefs.lastFallDist,
        -1,
        0,
        level.ladderZones,
        { moveDir: new THREE.Vector3(0, 0, 0), jump: f < 25, run: false },
        genRefs.ladderState,
      );
      expect(genRefs.pos.y + PLAYER_HEIGHT).toBeLessThanOrEqual(expectedMinY);
    }
  });
});

describe('Bin Stealth - Close & Non-Running AI Detection', () => {
  it('only spots a player hiding in a metal bin when AI is close, not running, and has clear LOS (crates keep normal spot range)', () => {
    const worldSize = 40;
    const grid = new SpatialHashGrid(worldSize);
    // Insert the real bin collision box (2.5 x 3.05 x 2.5 centered at origin)
    grid.insert({
      minX: -1.25,
      minY: 0,
      minZ: -1.25,
      maxX: 1.25,
      maxY: 3.05,
      maxZ: 1.25,
    });

    const binProp = {
      id: 'bin-stealth',
      kind: 'bin' as const,
      worldX: 0,
      worldZ: 0,
      topY: 3.05,
      halfWidth: 1.25,
      halfDepth: 1.25,
      rotation: 0,
    };
    const crateProp = {
      ...binProp,
      id: 'crate-stealth',
      kind: 'crate' as const,
    };

    // 1. AI running close to the bin -> CANNOT spot the player
    expect(canAiSpotPlayerInHideProp(binProp, 3.0, 0, 0, true, 12.0, false, grid)).toBe(false);

    // 2. AI moving at sprint speed or rolling close to the bin -> CANNOT spot
    expect(
      canAiSpotPlayerInHideProp(binProp, 3.0, 0, 0, false, BIN_SPOT_MAX_SPEED, false, grid),
    ).toBe(false);
    expect(canAiSpotPlayerInHideProp(binProp, 3.0, 0, 0, false, 6.0, true, grid)).toBe(false);

    // 3. AI walking calmly but too far away -> CANNOT spot
    expect(
      canAiSpotPlayerInHideProp(binProp, BIN_SPOT_RANGE + 1.5, 0, 0, false, 6.5, false, grid),
    ).toBe(false);

    // 4. AI walking right next to or near the bin -> CAN spot (3.0m & near max BIN_SPOT_RANGE)
    expect(canAiSpotPlayerInHideProp(binProp, 3.0, 0, 0, false, 6.5, false, grid)).toBe(true);
    expect(
      canAiSpotPlayerInHideProp(binProp, BIN_SPOT_RANGE - 0.2, 0, 0, false, 6.0, false, grid),
    ).toBe(true);

    // 5. Blocked by a tall wall even when walking nearby -> CANNOT spot
    const blockedGrid = new SpatialHashGrid(worldSize);
    blockedGrid.insert({ minX: -1.25, minY: 0, minZ: -1.25, maxX: 1.25, maxY: 3.05, maxZ: 1.25 });
    blockedGrid.insert({ minX: 2.0, minY: 0, minZ: -2.0, maxX: 3.0, maxY: 6.0, maxZ: 2.0 });
    expect(canAiSpotPlayerInHideProp(binProp, 5.0, 0, 0, false, 5.5, false, blockedGrid)).toBe(
      false,
    );

    // 6. Slatted crate keeps HIDE_PROP_SPOT_RANGE even while running
    expect(
      canAiSpotPlayerInHideProp(
        crateProp,
        HIDE_PROP_SPOT_RANGE - 1.5,
        0,
        0,
        true,
        12.0,
        false,
        grid,
      ),
    ).toBe(true);
  });

  it('prevents AI Seeker from spotting a concealed player in a bin even inside 2.8m, and engages once spotted', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const empty = createEmptyGrid(worldSize);
    const graph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      sGrid: empty,
      tGrid: empty,
      ladderZones: [],
      worldSize,
    });

    const aiSpawn = new THREE.Vector3(2.4, 0, 0);
    const ai = createTestAIContext(aiSpawn);
    resetAIStateForRound(ai, aiSpawn, graph);

    const common = {
      dt: 0.2,
      status: GameStatus.PLAYING,
      mode: GameMode.HIDE_AND_SEEK,
      currentRound: 1, // AI is Seeker
      worldSize,
      addDestinationMode: false,
      playerPos: new THREE.Vector3(0, 0, 0),
      playerVel: new THREE.Vector3(0, 0, 0),
      playerNoiseLevel: 0,
      collisionGrid,
      bGrid: empty,
      wGrid: empty,
      ladderZones: [],
      navGraph: graph,
      onEmojiChange: () => {},
      assist: 0,
    };

    // Concealed inside a bin at 2.4m (closer than 2.8m wheat sprint radius): stays hidden
    for (let f = 0; f < 5; f++) {
      const hiddenDec = updateAIDecisionAndInput(ai, {
        ...common,
        playerHidePropVisibility: 'concealed',
      });
      expect(hiddenDec.aiHasVisualContact).toBe(false);
    }

    // Once spotted close while not running: AI Seeker acquires visual contact and reacts
    let spottedDec = updateAIDecisionAndInput(ai, {
      ...common,
      playerHidePropVisibility: 'spotted',
    });
    for (let f = 0; f < 4 && !spottedDec.aiHasVisualContact; f++) {
      spottedDec = updateAIDecisionAndInput(ai, {
        ...common,
        playerHidePropVisibility: 'spotted',
      });
    }
    expect(spottedDec.aiHasVisualContact).toBe(true);
  });
});

describe('Collectible Flag Transparency on Occluded Buildings', () => {
  it('binds elevated flags to their exact supporting building/detail and skips ground flags', () => {
    const entries: BuildingOcclusionEntry[] = [
      {
        id: 'bldg-short',
        outerBox: { minX: -10, minY: 0, minZ: -6, maxX: 0, maxY: 6.3, maxZ: 6 },
        boxes: [{ minX: -10, minY: 0, minZ: -6, maxX: 0, maxY: 6.3, maxZ: 6 }],
      },
      {
        id: 'bldg-tall',
        outerBox: { minX: 0, minY: 0, minZ: -6, maxX: 10, maxY: 12.3, maxZ: 6 },
        boxes: [{ minX: 0, minY: 0, minZ: -6, maxX: 10, maxY: 12.3, maxZ: 6 }],
      },
    ];
    const objects: VoxelObject[] = [
      {
        id: 'bldg-short',
        type: 'shop',
        position: [-5, 3, 0],
        scale: [10, 6, 12],
        color: '#94a3b8',
        awnings: [
          {
            pos: [0, 1.9, 7.05],
            rot: [0, 0, 0],
            width: 3.2,
            depth: 2.1,
            color: '#e11d48',
            stripeColor: '#fff1f2',
          },
        ],
      },
      {
        id: 'bldg-tall',
        type: 'highrise',
        position: [5, 6, 0],
        scale: [10, 12, 12],
        color: '#64748b',
        acs: [
          {
            pos: [0, 6.5, 0],
            scale: [1.6, 1.0, 1.6],
            color: '#475569',
            rotation: 0,
            type: 'roof',
          },
        ],
      },
    ];

    // 1. Ground flag never binds to a building
    expect(findSupportingBuildingId({ x: -5, y: 0, z: 8 }, entries, objects)).toBeNull();
    expect(findSupportingBuildingId({ x: -0.05, y: 0, z: 8 }, entries, objects)).toBeNull();

    // 2. Rooftop flags resolve to their exact host (boundary 12.3m near x=0 picks tall building, never short!)
    expect(findSupportingBuildingId({ x: -5, y: 6.3, z: 0 }, entries, objects)).toBe('bldg-short');
    expect(findSupportingBuildingId({ x: 0.05, y: 12.3, z: 0 }, entries, objects)).toBe(
      'bldg-tall',
    );

    // 3. Elevated roof AC & facade awning resolve cleanly to their host building
    expect(findSupportingBuildingId({ x: 5, y: 13.0, z: 0 }, entries, objects)).toBe('bldg-tall');
    expect(findSupportingBuildingId({ x: -5, y: 5.2, z: 7.05 }, entries, objects)).toBe(
      'bldg-short',
    );
  });

  it('marks flags transparent when their host building is occluded, unless the player stands on it or the flag is on the ground', () => {
    const occluded = new Set<string>(['bldg-tall']);
    const standingEmpty = new Set<string>();
    const standingTall = new Set<string>(['bldg-tall']);

    expect(isFlagHostBuildingOccluded(null, occluded, standingEmpty)).toBe(false);
    expect(isFlagHostBuildingOccluded('bldg-short', occluded, standingEmpty)).toBe(false);
    expect(isFlagHostBuildingOccluded('bldg-tall', occluded, standingEmpty)).toBe(true);
    expect(isFlagHostBuildingOccluded('bldg-tall', occluded, standingTall)).toBe(false);

    // Integration with real generated city map + flags
    const level = generateCityLevel(
      new THREE.Vector2(0, 0),
      {
        worldSize: 80,
        playerSpeed: 0.85,
        staminaDuration: 2.0,
        cameraZoom: 15,
        cameraFollow: true,
        riverWidth: 2,
        riverFlow: 2,
        ratios: {
          farm: 4,
          house: 26,
          shop: 20,
          highrise: 40,
          factory: 6,
          ruins: 4,
          bushes: 5,
          foliage: 10,
        },
      },
      99,
    );
    const graph = new NavigationGraph({
      objects: level.objects,
      collisionGrid: level.collisionGrid,
      bGrid: level.bGrid,
      wGrid: level.wGrid,
      sGrid: level.sGrid,
      tGrid: level.tGrid,
      ladderZones: level.ladderZones,
      worldSize: level.worldSize,
    });
    const entries: BuildingOcclusionEntry[] = level.objects
      .filter(
        (o) =>
          o.type === 'box' || o.type === 'shop' || o.type === 'factory' || o.type === 'highrise',
      )
      .map((obj) => {
        const [w, h, d] = obj.scale;
        const [px, py, pz] = obj.position;
        const outerBox = {
          minX: px - w / 2,
          minY: py - h / 2,
          minZ: pz - d / 2,
          maxX: px + w / 2,
          maxY: py + h / 2 + 0.3,
          maxZ: pz + d / 2,
        };
        return { id: obj.id, outerBox, boxes: [outerBox] };
      });
    const flags = generateDistributedFlags(
      graph,
      level.spawnPos,
      new THREE.Vector3(-level.spawnPos.x, 0, -level.spawnPos.z),
    );
    expect(flags.length).toBeGreaterThan(0);

    for (const f of flags) {
      const host = findSupportingBuildingId(f, entries, level.objects);
      if (f.y <= 0.5) {
        expect(host).toBeNull();
      } else if (f.y >= 6.0) {
        expect(host).not.toBeNull();
        expect(isFlagHostBuildingOccluded(host, new Set([host!]), standingEmpty)).toBe(true);
      }
    }
  });
});
