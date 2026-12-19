import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GameMode } from '../types';
import {
  MAX_AI_COUNT,
  MIN_AI_COUNT,
  clampAiCount,
  computeHiderSurvivalPoints,
  computeMultiAiMaxRounds,
  computeRoundDurationSeconds,
  computeSeekerCatchPoints,
  createAIContext,
  getSeekerForRound,
  rankParticipantsByScore,
  selectDistinctAiQuadrants,
} from './aiSquad';
import { computeHidePropExitPos, HidePropInfo } from './interactiveProps';
import { PLAYER_RADIUS, SpatialHashGrid } from './physics';
import { BuildingOcclusionEntry, findSupportingBuildingId } from './occlusion';
import { advanceMovementAudioTracker, createMovementAudioTracker } from './soundEffects';
import { LadderZone, NavigationGraph } from './navigation';

function makeFlatGrid(size: number, fill = 0): number[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => fill));
}

describe('aiSquad helpers', () => {
  it('clamps AI count to [MIN_AI_COUNT, MAX_AI_COUNT] and handles invalid input', () => {
    expect(clampAiCount(undefined)).toBe(MIN_AI_COUNT);
    expect(clampAiCount(Number.NaN)).toBe(MIN_AI_COUNT);
    expect(clampAiCount(0)).toBe(MIN_AI_COUNT);
    expect(clampAiCount(2.4)).toBe(2);
    expect(clampAiCount(99)).toBe(MAX_AI_COUNT);
  });

  it('adds 10 seconds per extra AI for all rounds in multi-AI Hide & Seek', () => {
    expect(computeRoundDurationSeconds(GameMode.HIDE_AND_SEEK, 1, 1)).toBe(30);
    expect(computeRoundDurationSeconds(GameMode.HIDE_AND_SEEK, 1, 4)).toBe(60);
    expect(computeRoundDurationSeconds(GameMode.HIDE_AND_SEEK, 2, 1)).toBe(30);
    expect(computeRoundDurationSeconds(GameMode.HIDE_AND_SEEK, 2, 2)).toBe(40);
    expect(computeRoundDurationSeconds(GameMode.HIDE_AND_SEEK, 2, 4)).toBe(60);
    expect(computeRoundDurationSeconds(GameMode.FREE, 2, 4)).toBe(30);
  });

  it('rotates seeker across all participants with 1 round per participant as seeker', () => {
    expect(computeMultiAiMaxRounds(2)).toBe(3);
    expect(computeMultiAiMaxRounds(3)).toBe(4);
    expect(computeMultiAiMaxRounds(4)).toBe(5);

    expect(getSeekerForRound(1, 3)).toBe('player');
    expect(getSeekerForRound(2, 3)).toBe('ai-0');
    expect(getSeekerForRound(3, 3)).toBe('ai-1');
    expect(getSeekerForRound(4, 3)).toBe('ai-2');
    expect(getSeekerForRound(5, 3)).toBe('player');
  });

  it('scores hiders by survival time and seekers by remaining seconds, and ranks descending', () => {
    expect(computeHiderSurvivalPoints(27.4)).toBe(27);
    expect(computeHiderSurvivalPoints(0)).toBe(0);
    expect(computeSeekerCatchPoints(42.6)).toBe(43);
    expect(computeSeekerCatchPoints(-3)).toBe(0);

    const ranking = rankParticipantsByScore(
      { player: 55, 'ai-0': 80, 'ai-1': 30 },
      2,
    );
    expect(ranking.map((r) => r.id)).toEqual(['ai-0', 'player', 'ai-1']);
    expect(ranking.map((r) => r.score)).toEqual([80, 55, 30]);
  });

  it('selects distinct spawn quadrants away from player quadrant first', () => {
    const q1 = selectDistinctAiQuadrants(1, 3);
    expect(q1).toHaveLength(3);
    expect(new Set(q1).size).toBe(3);
    expect(q1).not.toContain(1);
    expect(q1[0]).toBe(3);

    const q4 = selectDistinctAiQuadrants(4, 4);
    expect(q4).toHaveLength(4);
    expect(q4).not.toContain(4);
  });

  it('creates isolated per-AI contexts without shared mutable refs', () => {
    const a = createAIContext(new THREE.Vector3(1, 0, 1));
    const b = createAIContext(new THREE.Vector3(-5, 0, -5));
    a.pos.current.set(10, 2, 3);
    a.whiskerCenterDir.current.set(1, 0, 0);
    expect(b.pos.current.x).toBe(-5);
    expect(b.whiskerCenterDir.current.z).toBe(1);
  });
});

describe('bug fix regressions', () => {
  it('computeHidePropExitPos falls back to a diagonal when cardinal exits are blocked', () => {
    const worldSize = 40;
    const grid = new SpatialHashGrid(worldSize);
    const prop: HidePropInfo = {
      id: 'bin_1',
      kind: 'bin',
      worldX: 0,
      worldZ: 0,
      topY: 1.0,
      halfWidth: 0.6,
      halfDepth: 0.6,
    };
    const exitDist = Math.max(prop.halfWidth, prop.halfDepth) + PLAYER_RADIUS + 0.35;
    // Block all 4 cardinal positions while leaving diagonals clear
    const cardinal: [number, number][] = [
      [0, exitDist],
      [exitDist, 0],
      [0, -exitDist],
      [-exitDist, 0],
    ];
    for (const [cx, cz] of cardinal) {
      grid.insert({
        minX: cx - 0.25,
        maxX: cx + 0.25,
        minY: 0,
        maxY: 2,
        minZ: cz - 0.25,
        maxZ: cz + 0.25,
      });
    }

    const exit = computeHidePropExitPos(prop, 0, 0, worldSize, grid);
    expect(Math.abs(exit.dirX)).toBeGreaterThan(0.5);
    expect(Math.abs(exit.dirZ)).toBeGreaterThan(0.5);
  });

  it('findSupportingBuildingId enforces an upper Y bound above the roof', () => {
    const entry: BuildingOcclusionEntry = {
      id: 'b_short',
      outerBox: { minX: -2, maxX: 2, minY: 0, maxY: 4, minZ: -2, maxZ: 2 },
      boxes: [{ minX: -2, maxX: 2, minY: 0, maxY: 4, minZ: -2, maxZ: 2 }],
    };

    expect(findSupportingBuildingId({ x: 0, y: 4.1, z: 0 }, [entry])).toBe('b_short');
    expect(findSupportingBuildingId({ x: 0, y: 12.0, z: 0 }, [entry])).toBeNull();
  });

  it('advanceMovementAudioTracker suppresses ladder steps while wall-climbing', () => {
    const tracker = createMovementAudioTracker();
    const ev = advanceMovementAudioTracker(tracker, {
      dt: 0.4,
      moveSpeed: 0,
      velY: 3.5,
      isGrounded: false,
      isMoving: false,
      isRunning: false,
      isRolling: false,
      isStunned: false,
      isClimbing: true,
      isLadderSliding: false,
      isWallClimbing: true,
      justLanded: false,
      fallDistance: 0,
      surface: 'concrete',
    });
    expect(ev.ladderStep).toBe(false);
    expect(ev.wallClimb).toBe(true);
  });

  it('findLadderForBuilding ignores pole climb zones', () => {
    const worldSize = 20;
    const grid = new SpatialHashGrid(worldSize);
    const pole: LadderZone = {
      minX: -0.2,
      maxX: 0.2,
      minY: 0,
      maxY: 6,
      minZ: -0.2,
      maxZ: 0.2,
      faceAngle: 0,
      railX: 0,
      railZ: 0,
      isPole: true,
    };
    const nav = new NavigationGraph({
      objects: [],
      collisionGrid: grid,
      bGrid: makeFlatGrid(worldSize, 0),
      wGrid: makeFlatGrid(worldSize, 0),
      sGrid: makeFlatGrid(worldSize, 0),
      tGrid: makeFlatGrid(worldSize, 0),
      ladderZones: [pole],
      worldSize,
    });
    expect(nav.findLadderForBuilding(new THREE.Vector3(0, 6, 0), 10)).toBeNull();
  });
});
