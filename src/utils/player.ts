import React from 'react';
import * as THREE from 'three';
import {
  updateEntityPhysics,
  SpatialHashGrid,
  EntityPhysicsState,
  PhysicsInput,
  STAMINA_EXHAUSTION_RECOVERY_THRESHOLD,
  STAMINA_EXHAUSTION_THRESHOLD,
  STAMINA_MAX,
} from './physics';
import { LadderState } from '../types';

// Wrapper to bridge Game Inputs -> Physics Engine
const globalLadderState: LadderState = {
  isClimbing: false,
  isLadderSliding: false,
  isLadderHanging: false,
  isLadderMounting: false,
  ladderMountTimer: 0,
  isWallClimbing: false,
  wallClimbProgress: 0,
  wallClimbDir: new THREE.Vector2(0, 0),
};
const playerDirScratch = new THREE.Vector3();
const aiDirScratch = new THREE.Vector3();
const inputDirScratch = new THREE.Vector3();
const camForwardScratch = new THREE.Vector3();
const camRightScratch = new THREE.Vector3();
const wallClimbDirScratch = new THREE.Vector2();
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const coyoteTimers = new WeakMap<THREE.Vector3, number>();
const inWaterStates = new WeakMap<THREE.Vector3, boolean>();
const exhaustedSprintRefs = new WeakSet<THREE.Vector3>();
const COYOTE_TIME_DURATION = 0.1;

const scratchState: EntityPhysicsState = {
  pos: new THREE.Vector3(),
  vel: new THREE.Vector3(),
  isGrounded: false,
  isCharging: false,
  isRolling: false,
  stamina: STAMINA_MAX,
  stunned: false,
  stumbleTimer: 0,
  stumbleVel: new THREE.Vector3(),
  airTimeHigh: 0,
  lastFallDistance: 0,
  lastDir: new THREE.Vector2(),
  noiseLevel: 0,
  isClimbing: false,
  ladderFaceAngle: 0,
  isLadderSliding: false,
  isNearLadder: false,
  isLadderHanging: false,
  isLadderMounting: false,
  ladderMountTimer: 0,
  isWallClimbing: false,
  wallClimbProgress: 0,
  wallClimbDir: wallClimbDirScratch,
  isInWater: false,
  didMoveHorizontally: false,
  didSprintHorizontally: false,
  landedOnCushion: false,
  cushionBounce: false,
};

const scratchActions: PhysicsInput['actions'] = {
  jump: false,
  allowCoyoteJump: false,
  charge: false,
  climb: false,
  run: false,
  attemptRoll: false,
  ladderUp: false,
  ladderDown: false,
  grabLadder: false,
};

export interface PlayerPowerupModifiers {
  speedMult?: number;
  jumpForceMult?: number;
  staminaDrainMult?: number;
  silentFootsteps?: boolean;
  fallImmune?: boolean;
}

export function resetPlayerPhysicsTracking(pos: THREE.Vector3): void {
  coyoteTimers.delete(pos);
  inWaterStates.delete(pos);
  exhaustedSprintRefs.delete(pos);
}

const scratchStats: PhysicsInput['stats'] = {
  speed: 1,
  climbSpeed: 2.5,
  jumpForceMult: 1,
  staminaDrainMult: 1,
  silentFootsteps: false,
  fallImmune: false,
};

const scratchInput: PhysicsInput = {
  dt: 0,
  moveDir: inputDirScratch,
  actions: scratchActions,
  stats: scratchStats,
  world: {
    collisionGrid: null as unknown as SpatialHashGrid,
    bGrid: [],
    wGrid: [],
    size: 0,
    ladderZones: [],
    riverOrientation: -1,
    riverFlow: 0,
  },
};

export const updatePlayerPhysics = (
  dt: number,
  pos: THREE.Vector3,
  velocity: THREE.Vector3,
  isGrounded: React.MutableRefObject<boolean>,
  isChargingRef: React.MutableRefObject<boolean>,
  landingAnimTimer: React.MutableRefObject<number>,
  jumpDelayTimer: React.MutableRefObject<number>,
  airTimeHighPoint: React.MutableRefObject<number>,
  stamina: React.MutableRefObject<number>,
  stunTimer: React.MutableRefObject<number>,
  stunned: boolean,
  keys: React.MutableRefObject<{ [key: string]: boolean | { x: number; y: number } | undefined }>,
  playerLastDir: React.MutableRefObject<THREE.Vector2>,
  jumpPressedPrev: React.MutableRefObject<boolean>,
  speedSettings: number,
  collisionGrid: SpatialHashGrid,
  bridgeGrid: number[][],
  waterGrid: number[][],
  worldSize: number,
  canMove: boolean,
  rollTimer: React.MutableRefObject<number>,
  jumpBufferTimer: React.MutableRefObject<number>,
  isRollingRef: React.MutableRefObject<boolean>,
  stumbleTimer: React.MutableRefObject<number>,
  stumbleVelocityRef: React.MutableRefObject<THREE.Vector3>,
  camera: THREE.Camera, // ADDED: Camera for relative movement
  lastFallDistRef: React.MutableRefObject<number>,
  riverOrientation: number,
  riverFlow: number,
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
  }[],
  aiInput?: {
    moveDir: THREE.Vector3;
    jump: boolean;
    run: boolean;
    climb?: boolean;
    charge?: boolean;
    ladderUp?: boolean;
    ladderDown?: boolean;
    grabLadder?: boolean;
    attemptRoll?: boolean;
  },
  ladderStateRef?: React.MutableRefObject<LadderState>,
  isInWheat?: boolean,
  powerupMods?: PlayerPowerupModifiers,
  outDirOverride?: THREE.Vector3,
) => {
  const activeLadderState = ladderStateRef?.current ?? globalLadderState;
  const speedMult = powerupMods?.speedMult ?? 1.0;
  const jumpForceMult = powerupMods?.jumpForceMult ?? 1.0;
  const staminaDrainMult = powerupMods?.staminaDrainMult ?? 1.0;
  const silentFootsteps = Boolean(powerupMods?.silentFootsteps);
  const fallImmune = Boolean(powerupMods?.fallImmune);

  // 1. Handle Stun Timer first so all input checks use consistent effectiveStunned
  let effectiveStunned = stunned;
  if (stunTimer.current > 0) {
    stunTimer.current -= dt;
    effectiveStunned = true;
    if (stunTimer.current <= 0) {
      effectiveStunned = false;
      stumbleTimer.current = 0;
    }
  } else {
    effectiveStunned = stunned;
  }

  // 2. Calculate Input Direction
  const inputDir = inputDirScratch.set(0, 0, 0);
  let isAnalogRunning = false;

  if (canMove && !effectiveStunned && rollTimer.current <= 0) {
    if (aiInput) {
      // AI Movement
      inputDir.copy(aiInput.moveDir);
      isAnalogRunning = aiInput.run;
      if (inputDir.lengthSq() > 1) inputDir.normalize();
    } else {
      // Get Camera Direction projected to XZ plane (with top-down fallback)
      camera.getWorldDirection(camForwardScratch);
      camForwardScratch.y = 0;
      if (camForwardScratch.lengthSq() < 1e-6) {
        camForwardScratch.set(0, 0, -1).applyQuaternion(camera.quaternion);
        camForwardScratch.y = 0;
        if (camForwardScratch.lengthSq() < 1e-6) {
          camForwardScratch.set(0, 0, -1);
        }
      }
      camForwardScratch.normalize();

      // Calculate Right Vector (Forward x Up)
      camRightScratch.crossVectors(camForwardScratch, WORLD_UP).normalize();

      // Analog Input Priority
      const analogInput = keys.current.analog as { x: number; y: number } | undefined;
      if (analogInput && (analogInput.x !== 0 || analogInput.y !== 0)) {
        const joyX = analogInput.x;
        const joyY = -analogInput.y; // Invert Y (Screen Y is down, World Z is forward/back)

        // Check magnitude for running
        const mag = Math.sqrt(joyX * joyX + joyY * joyY);
        if (mag > 0.9) isAnalogRunning = true;

        // In screen space, Up (-Y) means Forward. Right (+X) means Right.
        inputDir.addScaledVector(camForwardScratch, joyY);
        inputDir.addScaledVector(camRightScratch, joyX);
      } else {
        // Keyboard Fallback
        if (keys.current['w'] || keys.current['arrowup']) inputDir.add(camForwardScratch);
        if (keys.current['s'] || keys.current['arrowdown']) inputDir.sub(camForwardScratch);
        if (keys.current['d'] || keys.current['arrowright']) inputDir.add(camRightScratch);
        if (keys.current['a'] || keys.current['arrowleft']) inputDir.sub(camRightScratch);
      }

      if ((!aiInput && isAnalogRunning && inputDir.lengthSq() > 1e-6) || inputDir.lengthSq() > 1) {
        // Clamp magnitude to 1.0 (and ensure sprinting beyond 0.9 analog threshold runs at full sprint speed)
        inputDir.normalize();
      }
    }
  }

  // Input Detection (gated on canMove so frozen entities cannot jump/charge/climb ladders)
  const rawJumpDown = aiInput ? aiInput.jump : !!keys.current[' '];
  const isJumpDown = canMove && rawJumpDown;
  const justPressedJump = canMove && isJumpDown && !jumpPressedPrev.current;

  // --- JUMP BUFFER (For Roll) ---
  if (justPressedJump) {
    jumpBufferTimer.current = 0.2;
  }
  if (jumpBufferTimer.current > 0) {
    jumpBufferTimer.current -= dt;
    if (jumpBufferTimer.current < 0) jumpBufferTimer.current = 0;
  }

  // Capture previous grounded state & update Coyote Time
  const wasGrounded = isGrounded.current;
  let coyoteRemaining = coyoteTimers.get(pos) ?? 0;
  if (isGrounded.current) {
    coyoteRemaining = COYOTE_TIME_DURATION;
  } else {
    coyoteRemaining = Math.max(0, coyoteRemaining - dt);
  }
  coyoteTimers.set(pos, coyoteRemaining);

  const canCoyoteJump = coyoteRemaining > 0 && velocity.y <= 0.5;
  let performJump = false;

  // --- PRE-JUMP LOGIC (Unified immediate jump for player and AI) ---
  if (
    canMove &&
    justPressedJump &&
    (isGrounded.current || canCoyoteJump) &&
    !effectiveStunned &&
    rollTimer.current <= 0
  ) {
    performJump = true;
  }
  jumpDelayTimer.current = 0;

  // --- TIMERS ---
  if (rollTimer.current > 0) {
    rollTimer.current -= dt;
    if (rollTimer.current < 0) rollTimer.current = 0;
  }

  const prevAirTimeHigh = airTimeHighPoint.current;

  // 3. Populate reusable Physics State (zero per-frame wrapper allocations)
  scratchState.pos = pos;
  scratchState.vel = velocity;
  scratchState.isGrounded = isGrounded.current;
  scratchState.isCharging = isChargingRef.current;
  scratchState.isRolling = rollTimer.current > 0;
  scratchState.stamina = stamina.current;
  scratchState.stunned = effectiveStunned;
  scratchState.stumbleTimer = stumbleTimer.current;
  scratchState.stumbleVel = stumbleVelocityRef.current;
  scratchState.airTimeHigh = prevAirTimeHigh;
  scratchState.lastFallDistance = 0;
  scratchState.lastDir = playerLastDir.current;
  scratchState.noiseLevel = 0;
  scratchState.isClimbing = activeLadderState.isClimbing;
  scratchState.ladderFaceAngle = 0;
  scratchState.isLadderSliding = activeLadderState.isLadderSliding;
  scratchState.isNearLadder = false;
  scratchState.isLadderHanging = activeLadderState.isLadderHanging;
  scratchState.isLadderMounting = activeLadderState.isLadderMounting;
  scratchState.ladderMountTimer = activeLadderState.ladderMountTimer;
  scratchState.isWallClimbing = activeLadderState.isWallClimbing;
  scratchState.wallClimbProgress = activeLadderState.wallClimbProgress;
  scratchState.wallClimbDir = wallClimbDirScratch.copy(activeLadderState.wallClimbDir);
  scratchState.isInWater = inWaterStates.get(pos) ?? false;

  const analogIn = keys.current.analog as { x: number; y: number } | null | undefined;
  const isJoyUp = !!analogIn && analogIn.y < -0.3; // y < 0 is UP on thumbstick
  const isJoyDown = !!analogIn && analogIn.y > 0.3;

  const isLadderState =
    scratchState.isClimbing || scratchState.isLadderSliding || scratchState.isLadderHanging;

  const allowActions = canMove && !effectiveStunned;
  scratchActions.jump =
    allowActions &&
    (scratchState.isGrounded || canCoyoteJump
      ? (performJump && !isLadderState) || (justPressedJump && isLadderState)
      : isJumpDown);
  scratchActions.allowCoyoteJump = allowActions && canCoyoteJump && !isLadderState;
  scratchActions.charge = allowActions && !!(aiInput ? aiInput.charge : keys.current['c']);
  scratchActions.climb = allowActions && !!(aiInput ? aiInput.climb : isJumpDown);
  scratchActions.run =
    allowActions &&
    !!((keys.current['shift'] && !aiInput) || isAnalogRunning || (aiInput && aiInput.run));
  scratchActions.attemptRoll =
    allowActions && (jumpBufferTimer.current > 0 || !!(aiInput && aiInput.attemptRoll));
  scratchActions.ladderUp =
    allowActions &&
    (!!(!aiInput && (keys.current['w'] || keys.current['arrowup'] || isJoyUp)) ||
      !!(aiInput && aiInput.ladderUp));
  scratchActions.ladderDown =
    allowActions &&
    (!!(!aiInput && (keys.current['s'] || keys.current['arrowdown'] || isJoyDown)) ||
      !!(aiInput && aiInput.ladderDown));
  scratchActions.grabLadder =
    allowActions && !!(aiInput ? (aiInput.grabLadder ?? isJumpDown) : isJumpDown);

  scratchStats.speed = speedSettings * speedMult;
  scratchStats.climbSpeed = 2.5 * Math.min(1.25, speedMult);
  scratchStats.jumpForceMult = jumpForceMult;
  scratchStats.staminaDrainMult = staminaDrainMult;
  scratchStats.silentFootsteps = silentFootsteps;
  scratchStats.fallImmune = fallImmune;

  scratchInput.dt = dt;
  scratchInput.moveDir = inputDir;
  scratchInput.world.collisionGrid = collisionGrid;
  scratchInput.world.bGrid = bridgeGrid;
  scratchInput.world.wGrid = waterGrid;
  scratchInput.world.size = worldSize;
  scratchInput.world.ladderZones = ladderZones;
  scratchInput.world.riverOrientation = riverOrientation;
  scratchInput.world.riverFlow = riverFlow;

  // Exhaustion hysteresis: when stamina hits 0, disable sprint until it regenerates to 15%
  // (Bypassed while a stamina-free powerup such as Turbo is active.)
  if (staminaDrainMult <= 0) {
    exhaustedSprintRefs.delete(pos);
  } else if (stamina.current <= STAMINA_EXHAUSTION_THRESHOLD) {
    exhaustedSprintRefs.add(pos);
  } else if (stamina.current >= STAMINA_EXHAUSTION_RECOVERY_THRESHOLD) {
    exhaustedSprintRefs.delete(pos);
  }
  const isSprintExhausted = staminaDrainMult > 0 && exhaustedSprintRefs.has(pos);
  if (isSprintExhausted || isInWheat) {
    scratchActions.run = false;
  }

  // 4. Run Physics Engine
  const nextState = updateEntityPhysics(scratchState, scratchInput);
  inWaterStates.set(pos, !!nextState.isInWater);
  if (staminaDrainMult > 0 && nextState.stamina <= STAMINA_EXHAUSTION_THRESHOLD) {
    exhaustedSprintRefs.add(pos);
  }

  // Consume coyote timer once airborne with upward velocity
  if (!nextState.isGrounded && nextState.vel.y > 1.0) {
    coyoteTimers.set(pos, 0);
  }

  // Update Input History
  jumpPressedPrev.current = isJumpDown;

  // CHECK IF WE ENTERED ROLL STATE
  if (nextState.isRolling && rollTimer.current <= 0) {
    rollTimer.current = 0.6;
    jumpBufferTimer.current = 0;
    landingAnimTimer.current = 0;
  }

  // 5. Apply Results back to Mutable Refs
  isGrounded.current = nextState.isGrounded;
  isChargingRef.current = nextState.isCharging;
  isRollingRef.current = nextState.isRolling;
  stamina.current = nextState.stamina;
  airTimeHighPoint.current = nextState.airTimeHigh;
  stumbleTimer.current = nextState.stumbleTimer;

  activeLadderState.isClimbing = nextState.isClimbing;
  activeLadderState.isLadderSliding = nextState.isLadderSliding;
  activeLadderState.isLadderHanging = nextState.isLadderHanging;
  activeLadderState.isLadderMounting = nextState.isLadderMounting;
  activeLadderState.ladderMountTimer = nextState.ladderMountTimer;
  activeLadderState.isWallClimbing = nextState.isWallClimbing;
  activeLadderState.wallClimbProgress = nextState.wallClimbProgress;
  activeLadderState.wallClimbDir.copy(nextState.wallClimbDir);

  // Cancel jump delay timer when on a ladder to prevent delayed performJump from releasing
  if (nextState.isClimbing || nextState.isLadderSliding || nextState.isLadderHanging) {
    jumpDelayTimer.current = 0;
  }

  // Handle Landing Event (use recorded fall distance before airTimeHigh was reset on landing)
  let justLanded = false;
  const landedFallDist =
    nextState.lastFallDistance && nextState.lastFallDistance > 0
      ? nextState.lastFallDistance
      : Math.max(0, prevAirTimeHigh - nextState.pos.y);

  if (!wasGrounded && nextState.isGrounded) {
    landingAnimTimer.current = 0.3;
    lastFallDistRef.current = landedFallDist;
    justLanded = true;
  }

  if (landingAnimTimer.current > 0) {
    landingAnimTimer.current -= dt;
    if (landingAnimTimer.current < 0) landingAnimTimer.current = 0;
  }

  // Handle Fall Damage (scale stun duration with actual fall distance, clamped to [1.0s, 5.0s])
  if (nextState.stunned && !effectiveStunned) {
    const fallSeverity = Math.max(0, landedFallDist - 4.0);
    stunTimer.current = Math.min(5.0, Math.max(1.0, fallSeverity * 0.35));
    stumbleTimer.current = 0.15;
    effectiveStunned = true;
  }

  const outDir = outDirOverride ?? (aiInput ? aiDirScratch : playerDirScratch);

  return {
    isRunning:
      scratchActions.run &&
      inputDir.lengthSq() > 0 &&
      (!nextState.isGrounded || !!nextState.didSprintHorizontally) &&
      (staminaDrainMult <= 0 ||
        (stamina.current > STAMINA_EXHAUSTION_THRESHOLD && !exhaustedSprintRefs.has(pos))),
    isCharging: nextState.isCharging,
    isRolling: nextState.isRolling,
    pMoving: inputDir.lengthSq() > 0,
    pDir: outDir.set(nextState.lastDir.x, 0, nextState.lastDir.y),
    effectiveStunned,
    isStumbling: stumbleTimer.current > 0,
    isGrounded: nextState.isGrounded,
    isClimbing: nextState.isClimbing,
    ladderFaceAngle: nextState.ladderFaceAngle,
    isLadderSliding: nextState.isLadderSliding,
    isNearLadder: nextState.isNearLadder,
    isLadderHanging: nextState.isLadderHanging,
    isLadderMounting: nextState.isLadderMounting,
    noiseLevel: nextState.noiseLevel,
    landingFactor: landingAnimTimer.current / 0.3,
    fallDistance: lastFallDistRef.current,
    justLanded,
    isWallClimbing: nextState.isWallClimbing,
    wallClimbProgress: nextState.wallClimbProgress,
    landedOnCushion: !!nextState.landedOnCushion,
    cushionBounce: !!nextState.cushionBounce,
  };
};
