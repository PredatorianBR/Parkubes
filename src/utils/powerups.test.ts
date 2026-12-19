import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  ALL_POWERUP_TYPES,
  POWERUP_META,
  applyPowerup,
  consumeShield,
  createEmptyPowerupState,
  generatePowerupSpawns,
  getPowerupSpotKey,
  getActivePowerupHudItems,
  getPowerupModifiers,
  hasPowerup,
  resetPowerupState,
  stepPowerupState,
  writeActivePowerupsToVisual,
} from './powerups';
import { computeMatchMedals, createEmptyMatchPlayerStats } from './medals';
import { GameMode, PowerupType } from '../types';
import { NavigationGraph } from './navigation';
import { SpatialHashGrid } from './physics';

function makeFlatGrid(size: number, fill = 0): number[][] {
  return Array.from({ length: size }, () => Array.from({ length: size }, () => fill));
}

describe('powerups lifecycle and modifiers', () => {
  it('starts empty with neutral modifiers', () => {
    const state = createEmptyPowerupState();
    for (const type of ALL_POWERUP_TYPES) {
      expect(hasPowerup(state, type)).toBe(false);
    }
    expect(getPowerupModifiers(state)).toEqual({
      speedMult: 1.0,
      jumpForceMult: 1.0,
      staminaDrainMult: 1.0,
      silentFootsteps: false,
      fallImmune: false,
    });
    expect(getActivePowerupHudItems(state)).toEqual([]);
  });

  it('applies, steps, expires, and resets timers', () => {
    const state = createEmptyPowerupState();
    applyPowerup(state, 'speed');
    applyPowerup(state, 'jump');
    applyPowerup(state, 'invisibility');

    expect(hasPowerup(state, 'speed')).toBe(true);
    expect(getPowerupModifiers(state)).toEqual({
      speedMult: 1.35,
      jumpForceMult: 1.35,
      staminaDrainMult: 0.0,
      silentFootsteps: true,
      fallImmune: true,
    });

    const hudItems = getActivePowerupHudItems(state);
    expect(hudItems.map((i) => i.type)).toEqual(['speed', 'jump', 'invisibility']);

    stepPowerupState(state, 6.5);
    expect(hasPowerup(state, 'invisibility')).toBe(false);
    expect(hasPowerup(state, 'speed')).toBe(true);
    expect(state.timers.speed).toBeCloseTo(POWERUP_META.speed.duration - 6.5, 4);

    resetPowerupState(state);
    for (const type of ALL_POWERUP_TYPES) {
      expect(hasPowerup(state, type)).toBe(false);
    }
    expect(state.shieldInvulnTimer).toBe(0);
  });

  it('consumes shield once and grants temporary invulnerability timer', () => {
    const state = createEmptyPowerupState();
    expect(consumeShield(state)).toBe(false);

    applyPowerup(state, 'shield');
    expect(consumeShield(state)).toBe(true);
    expect(hasPowerup(state, 'shield')).toBe(false);
    expect(state.shieldInvulnTimer).toBe(1.5);
    expect(consumeShield(state)).toBe(false);

    stepPowerupState(state, 1.0);
    expect(state.shieldInvulnTimer).toBeCloseTo(0.5, 4);
    stepPowerupState(state, 1.0);
    expect(state.shieldInvulnTimer).toBe(0);
  });

  it('writes active powerup timers into VisualState map', () => {
    const state = createEmptyPowerupState();
    applyPowerup(state, 'radar');
    applyPowerup(state, 'shield');
    const visual: Partial<Record<PowerupType, number>> = {};

    writeActivePowerupsToVisual(state, visual);

    expect(visual.radar).toBe(POWERUP_META.radar.duration);
    expect(visual.shield).toBe(POWERUP_META.shield.duration);
    expect(visual.speed).toBe(0);
    expect(visual.jump).toBe(0);
    expect(visual.invisibility).toBe(0);
  });
});

describe('generatePowerupSpawns', () => {
  it('generates dry, non-ladder, well-separated spawns respecting enabled types', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const bGrid = makeFlatGrid(worldSize, 0);
    const wGrid = makeFlatGrid(worldSize, 0);
    const sGrid = makeFlatGrid(worldSize, 0);
    const tGrid = makeFlatGrid(worldSize, 0);
    // Mark a small water stripe to verify water nodes are avoided
    for (let z = 0; z < worldSize; z++) {
      wGrid[19][z] = 1;
      wGrid[20][z] = 1;
    }

    const navGraph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid,
      wGrid,
      sGrid,
      tGrid,
      ladderZones: [],
      worldSize,
    });
    const avoid = [new THREE.Vector3(-12, 0, -12)];
    const enabled: PowerupType[] = ['speed', 'shield'];
    const spawns = generatePowerupSpawns(navGraph, avoid, enabled, 5);

    expect(spawns.length).toBe(5);
    for (const sp of spawns) {
      expect(enabled).toContain(sp.type);
      expect(sp.active).toBe(true);
      expect(sp.respawnTimer).toBe(0);
      expect(sp.id.includes('ladder')).toBe(false);
      // Must not spawn directly inside the water stripe
      const gx = Math.floor(sp.x + worldSize / 2);
      const gz = Math.floor(sp.z + worldSize / 2);
      if (gx >= 0 && gx < worldSize && gz >= 0 && gz < worldSize) {
        expect(wGrid[gx][gz]).toBe(0);
      }
    }

    // Returns empty when count is 0 or no types enabled
    expect(generatePowerupSpawns(navGraph, [], enabled, 0)).toEqual([]);
    expect(generatePowerupSpawns(navGraph, [], [], 5)).toEqual([]);
  });

  it('includes random reachable indoor building spawns when buildingDoors are provided', () => {
    const worldSize = 40;
    const collisionGrid = new SpatialHashGrid(worldSize);
    const navGraph = new NavigationGraph({
      objects: [],
      collisionGrid,
      bGrid: makeFlatGrid(worldSize, 0),
      wGrid: makeFlatGrid(worldSize, 0),
      sGrid: makeFlatGrid(worldSize, 0),
      tGrid: makeFlatGrid(worldSize, 0),
      ladderZones: [],
      worldSize,
    });

    const buildingDoors = [
      {
        id: 'b1:door:0',
        buildingId: 'b1',
        doorIndex: 0,
        buildingCenterX: 5,
        buildingCenterZ: 5,
        worldX: 5,
        worldY: 1.5,
        worldZ: 7,
        rotY: 0,
        normalX: 0,
        normalZ: 1,
        outsideX: 5,
        outsideZ: 8.15,
        insideX: 5,
        insideZ: 5.95,
        type: 'standard' as const,
      },
      {
        id: 'b2:door:0',
        buildingId: 'b2',
        doorIndex: 0,
        buildingCenterX: -8,
        buildingCenterZ: -8,
        worldX: -8,
        worldY: 1.5,
        worldZ: -6,
        rotY: 0,
        normalX: 0,
        normalZ: 1,
        outsideX: -8,
        outsideZ: -4.85,
        insideX: -8,
        insideZ: -7.05,
        type: 'standard' as const,
      },
    ];

    const spawns = generatePowerupSpawns(navGraph, [], ALL_POWERUP_TYPES, 5, buildingDoors);
    expect(spawns.length).toBe(5);
    const indoorSpawns = spawns.filter((s) => Boolean(s.buildingId));
    expect(indoorSpawns.length).toBeGreaterThanOrEqual(1);
    for (const sp of indoorSpawns) {
      expect(['b1', 'b2']).toContain(sp.buildingId);
      expect(sp.active).toBe(true);
    }

    // Excluding all previously used spots ensures subsequent spawns never reuse them
    const usedKeys = new Set(
      spawns.map((s) => getPowerupSpotKey(s.x, s.y, s.z, s.buildingId)),
    );
    const respawned = generatePowerupSpawns(
      navGraph,
      [],
      ALL_POWERUP_TYPES,
      3,
      buildingDoors,
      usedKeys,
    );
    for (const r of respawned) {
      expect(usedKeys.has(getPowerupSpotKey(r.x, r.y, r.z, r.buildingId))).toBe(false);
    }
  });
});

describe('powerup and multi-AI medals', () => {
  it('awards powerup-master when collecting >= 3 powerups', () => {
    const stats = createEmptyMatchPlayerStats();
    stats.powerupsCollected = 3;
    const medals = computeMatchMedals(stats, 'player', GameMode.HIDE_AND_SEEK);
    expect(medals.some((m) => m.id === 'powerup-master')).toBe(true);
  });

  it('awards squad-hunter when catching >= 3 AIs', () => {
    const stats = createEmptyMatchPlayerStats();
    stats.aiCatches = 3;
    const medals = computeMatchMedals(stats, 'player', GameMode.HIDE_AND_SEEK);
    expect(medals.some((m) => m.id === 'squad-hunter')).toBe(true);
  });
});
