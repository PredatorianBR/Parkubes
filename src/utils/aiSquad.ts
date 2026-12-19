import React from 'react';
import * as THREE from 'three';
import { GameMode, LadderState, VisualState } from '../types';
import { AIContext, AIWaypoint, WhiskerHit } from './aiController';
import { BuildingDoorInfo } from './doors';
import { MovementAudioTracker, createMovementAudioTracker } from './soundEffects';
import { EntityPowerupState, createEmptyPowerupState } from './powerups';

export const MIN_AI_COUNT = 1;
export const MAX_AI_COUNT = 4;

export const AI_PALETTE: readonly string[] = ['#ef4444', '#f97316', '#a855f7', '#ec4899'];
export const AI_LABELS: readonly string[] = ['Bento', 'Lina', 'Kadu', 'Mila'];

export type ParticipantId = 'player' | `ai-${number}`;

export function getParticipantIds(aiCount: number): ParticipantId[] {
  const count = clampAiCount(aiCount);
  const ids: ParticipantId[] = ['player'];
  for (let i = 0; i < count; i++) {
    ids.push(`ai-${i}`);
  }
  return ids;
}

export function getParticipantLabel(id: ParticipantId): string {
  if (id === 'player') return 'Você';
  const idx = Number(id.slice(3));
  return AI_LABELS[idx] ?? `IA ${idx + 1}`;
}

/**
 * Total scheduled rounds in multi-AI free-for-all mode so that every participant
 * (player + all AIs) gets to be the seeker at least once.
 */
export function computeMultiAiMaxRounds(aiCount: number): number {
  return 1 + clampAiCount(aiCount);
}

/**
 * Returns the single seeker for the given 1-based round, rotating through
 * player and every active AI slot.
 */
export function getSeekerForRound(currentRound: number, aiCount: number): ParticipantId {
  const ids = getParticipantIds(aiCount);
  const safeRound = Math.max(1, Math.round(currentRound));
  return ids[(safeRound - 1) % ids.length];
}

/**
 * Survival points awarded to a runner based on how many seconds they escaped.
 */
export function computeHiderSurvivalPoints(secondsSurvived: number): number {
  return Math.max(0, Math.round(Number.isFinite(secondsSurvived) ? secondsSurvived : 0));
}

/**
 * Catch points awarded to the seeker proportional to how many seconds remained
 * when catching a runner (faster catch = more points).
 */
export function computeSeekerCatchPoints(secondsRemaining: number): number {
  return Math.max(0, Math.round(Number.isFinite(secondsRemaining) ? secondsRemaining : 0));
}

export function createInitialParticipantScores(aiCount: number): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const id of getParticipantIds(aiCount)) {
    scores[id] = 0;
  }
  return scores;
}

export function rankParticipantsByScore(
  scores: Record<string, number>,
  aiCount: number,
): { id: ParticipantId; label: string; score: number }[] {
  return getParticipantIds(aiCount)
    .map((id) => ({
      id,
      label: getParticipantLabel(id),
      score: scores[id] ?? 0,
    }))
    .sort((a, b) => b.score - a.score);
}

export function clampAiCount(n?: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return MIN_AI_COUNT;
  return Math.max(MIN_AI_COUNT, Math.min(MAX_AI_COUNT, Math.round(n)));
}

export function computeRoundDurationSeconds(
  mode: GameMode,
  currentRound: number,
  aiCount: number,
): number {
  const count = clampAiCount(aiCount);
  if (mode === GameMode.HIDE_AND_SEEK && (count > 1 || currentRound % 2 === 0)) {
    return 30 + (count - 1) * 10;
  }
  return 30;
}

export function selectDistinctAiQuadrants(
  playerQuad: 1 | 2 | 3 | 4,
  count: number,
): (1 | 2 | 3 | 4)[] {
  const opp: Record<1 | 2 | 3 | 4, (1 | 2 | 3 | 4)[]> = {
    1: [3, 2, 4, 3],
    2: [4, 1, 3, 4],
    3: [1, 4, 2, 1],
    4: [2, 3, 1, 2],
  };
  const order = opp[playerQuad];
  const total = clampAiCount(count);
  const out: (1 | 2 | 3 | 4)[] = [];
  for (let i = 0; i < total; i++) {
    out.push(order[i % order.length]);
  }
  return out;
}

export interface AIDoorState {
  phase: 'outside' | 'entering' | 'inside' | 'exiting';
  buildingId: string | null;
  door: BuildingDoorInfo | null;
  exitDoor: BuildingDoorInfo | null;
  timer: number;
  holdDuration: number;
  cooldown: number;
  evicted: boolean;
}

export interface AISlot {
  index: number;
  color: string;
  label: string;
  context: AIContext;
  doorState: AIDoorState;
  audioTracker: MovementAudioTracker;
  powerups: EntityPowerupState;
  characterGroupRef: React.RefObject<THREE.Group>;
  staminaGroupRef: React.RefObject<HTMLDivElement>;
  staminaFillRef: React.RefObject<HTMLDivElement>;
  xrayActiveRef: React.MutableRefObject<boolean>;
  playerSeesRef: React.MutableRefObject<boolean>;
  caught: boolean;
  caughtAnimTimer: number;
  binSpottedPlayer: boolean;
  fallLookTarget: THREE.Vector3;
  outDir: THREE.Vector3;
  radarPulseTimer: number;
}

export function createEmptyAIDoorState(): AIDoorState {
  return {
    phase: 'outside',
    buildingId: null,
    door: null,
    exitDoor: null,
    timer: 0,
    holdDuration: 0.25,
    cooldown: 0,
    evicted: false,
  };
}

export function createDefaultAIVisualState(): Partial<VisualState> {
  return {
    isCharging: false,
    isRolling: false,
    isGrounded: true,
    isRunning: false,
    isMoving: false,
    moveSpeed: 0,
    isStumbling: false,
    stunned: false,
    landingFactor: 0,
    currentSurface: 0,
    fallDistance: 0,
    justLanded: false,
    isHiding: false,
    isClimbing: false,
    isLadderSliding: false,
    isNearLadder: false,
    isLadderHanging: false,
    isLadderMounting: false,
    ladderFaceAngle: 0,
    isWallClimbing: false,
    wallClimbProgress: 0,
    isCaught: false,
    ghostAlpha: 1.0,
    velY: 0,
    isCushionBouncing: false,
    activePowerups: {},
  };
}

export function createAIContext(spawn = new THREE.Vector3(0, 0, 0)): AIContext {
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
    visualStateRef: { current: createDefaultAIVisualState() },
    lookAtTarget: { current: null },
    emojiRef: { current: '' },
  };
}

export function createAISlot(index: number): AISlot {
  const safeIdx = Math.max(0, Math.min(AI_PALETTE.length - 1, index));
  return {
    index,
    color: AI_PALETTE[safeIdx],
    label: AI_LABELS[safeIdx] ?? `IA ${index + 1}`,
    context: createAIContext(),
    doorState: createEmptyAIDoorState(),
    audioTracker: createMovementAudioTracker(),
    powerups: createEmptyPowerupState(),
    characterGroupRef: { current: null! } as React.RefObject<THREE.Group>,
    staminaGroupRef: { current: null! } as React.RefObject<HTMLDivElement>,
    staminaFillRef: { current: null! } as React.RefObject<HTMLDivElement>,
    xrayActiveRef: { current: false },
    playerSeesRef: { current: false },
    caught: false,
    caughtAnimTimer: 0,
    binSpottedPlayer: false,
    fallLookTarget: new THREE.Vector3(),
    outDir: new THREE.Vector3(0, 0, 1),
    radarPulseTimer: 0,
  };
}
