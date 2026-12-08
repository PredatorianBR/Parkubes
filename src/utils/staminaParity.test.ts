import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { PLAYER_RADIUS, SpatialHashGrid, STAMINA_EXHAUSTION_RECOVERY_THRESHOLD } from './physics';
import { updatePlayerPhysics } from './player';
import { LadderState } from '../types';

const WORLD = 128;
const grid = new SpatialHashGrid(WORLD);
const zeroGrid = Array.from({ length: WORLD }, () => new Array<number>(WORLD).fill(0));
const camera = new THREE.PerspectiveCamera();
camera.position.set(0, 10, 10);
camera.lookAt(0, 10, 0);
camera.updateMatrixWorld();

type Keys = { [key: string]: boolean | { x: number; y: number } | undefined };
type AiIn = { moveDir: THREE.Vector3; jump: boolean; run: boolean };

function makeEntity(stamina: number) {
  return {
    pos: new THREE.Vector3(0, 0, 0),
    vel: new THREE.Vector3(),
    isGrounded: { current: true },
    isCharging: { current: false },
    landingAnimTimer: { current: 0 },
    jumpDelayTimer: { current: 0 },
    airTimeHighPoint: { current: 0 },
    stamina: { current: stamina },
    stunTimer: { current: 0 },
    lastDir: { current: new THREE.Vector2(0, -1) },
    jumpPressedPrev: { current: false },
    rollTimer: { current: 0 },
    jumpBufferTimer: { current: 0 },
    isRolling: { current: false },
    stumbleTimer: { current: 0 },
    stumbleVel: { current: new THREE.Vector3() },
    lastFallDist: { current: 0 },
    ladder: {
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
  };
}

function step(
  e: ReturnType<typeof makeEntity>,
  keys: Keys,
  ai?: AiIn,
  dt = 1 / 60,
  collisionGrid = grid,
) {
  return updatePlayerPhysics(
    dt,
    e.pos,
    e.vel,
    e.isGrounded,
    e.isCharging,
    e.landingAnimTimer,
    e.jumpDelayTimer,
    e.airTimeHighPoint,
    e.stamina,
    e.stunTimer,
    false,
    { current: keys },
    e.lastDir,
    e.jumpPressedPrev,
    1.0,
    collisionGrid,
    zeroGrid,
    zeroGrid,
    WORLD,
    true,
    e.rollTimer,
    e.jumpBufferTimer,
    e.isRolling,
    e.stumbleTimer,
    e.stumbleVel,
    camera,
    e.lastFallDist,
    -1,
    0,
    [],
    ai,
    e.ladder,
  );
}

const fwd = () => new THREE.Vector3(0, 0, -1);

describe('stamina parity player vs AI', () => {
  it('sprint drains identically and exhaustion recovers at the same threshold', () => {
    const p = makeEntity(100);
    const a = makeEntity(100);
    p.pos.set(0, 0, 60);
    a.pos.set(0, 0, 60);
    for (let i = 0; i < 60 * 120 && p.stamina.current > 0.1; i++) {
      step(p, { w: true, shift: true });
      step(a, {}, { moveDir: fwd(), jump: false, run: true });
      expect(p.stamina.current).toBeCloseTo(a.stamina.current, 5);
      expect(p.stamina.current).toBeGreaterThanOrEqual(0);
    }
    expect(p.stamina.current).toBeLessThanOrEqual(0.1);
    // Recovery while still holding sprint
    let pResumed = -1;
    let aResumed = -1;
    for (let i = 0; i < 60 * 20; i++) {
      const pr = step(p, { w: true, shift: true });
      const ar = step(a, {}, { moveDir: fwd(), jump: false, run: true });
      if (pResumed < 0 && pr.isRunning) pResumed = i;
      if (aResumed < 0 && ar.isRunning) aResumed = i;
    }
    expect(pResumed).toBe(aResumed);
    expect(pResumed).toBeGreaterThan(0);
    expect(STAMINA_EXHAUSTION_RECOVERY_THRESHOLD).toBe(15);
  });

  it('running jump costs the same for both', () => {
    for (const start of [100, 15.5]) {
      const p = makeEntity(start);
      const a = makeEntity(start);
      for (let i = 0; i < 30; i++) {
        const jump = i === 5;
        step(p, { w: true, shift: true, ' ': jump });
        step(a, {}, { moveDir: fwd(), jump, run: true });
        expect(p.stamina.current).toBeCloseTo(a.stamina.current, 5);
        expect(p.pos.y).toBeCloseTo(a.pos.y, 5);
      }
    }
  });

  it('walk and idle recovery match', () => {
    const p = makeEntity(20);
    const a = makeEntity(20);
    for (let i = 0; i < 120; i++) {
      step(p, { w: true });
      step(a, {}, { moveDir: fwd(), jump: false, run: false });
    }
    expect(p.stamina.current).toBeCloseTo(a.stamina.current, 5);
    for (let i = 0; i < 120; i++) {
      step(p, {});
      step(a, {}, { moveDir: new THREE.Vector3(), jump: false, run: false });
    }
    expect(p.stamina.current).toBeCloseTo(a.stamina.current, 5);
  });

  it('analog full-tilt sprint matches keyboard speed and cost', () => {
    const p = makeEntity(100);
    const k = makeEntity(100);
    for (let i = 0; i < 60; i++) {
      step(p, { analog: { x: 0, y: 0.92 } });
      step(k, { w: true, shift: true });
    }
    expect(p.stamina.current).toBeCloseTo(k.stamina.current, 5);
    expect(p.pos.distanceTo(new THREE.Vector3())).toBeCloseTo(
      k.pos.distanceTo(new THREE.Vector3()),
      3,
    );
  });

  it('never drains stamina for player (keyboard/analog) or AI when blocked against an obstacle', () => {
    const blockedGrid = new SpatialHashGrid(WORLD);
    blockedGrid.insert({ minX: -5, maxX: 5, minY: 0, maxY: 6, minZ: -2.0, maxZ: -0.82 });

    const kb = makeEntity(60);
    const analog = makeEntity(60);
    const ai = makeEntity(60);

    for (let i = 0; i < 60; i++) {
      const kbRes = step(kb, { w: true, shift: true }, undefined, 1 / 60, blockedGrid);
      const analogRes = step(
        analog,
        { analog: { x: 0, y: -0.95 } },
        undefined,
        1 / 60,
        blockedGrid,
      );
      const aiRes = step(ai, {}, { moveDir: fwd(), jump: false, run: true }, 1 / 60, blockedGrid);

      expect(kbRes.isRunning).toBe(false);
      expect(analogRes.isRunning).toBe(false);
      expect(aiRes.isRunning).toBe(false);
    }

    expect(kb.stamina.current).toBeGreaterThanOrEqual(60);
    expect(analog.stamina.current).toBeCloseTo(kb.stamina.current, 5);
    expect(ai.stamina.current).toBeCloseTo(kb.stamina.current, 5);
  });

  it('maintains parity with zero stamina drain when pushing a wall at 15°-30° angles under isometric camera', () => {
    const wallGrid = new SpatialHashGrid(WORLD);
    wallGrid.insert({
      minX: 15,
      maxX: 35,
      minY: 0,
      maxY: 6,
      minZ: -35,
      maxZ: -25 - PLAYER_RADIUS - 0.01,
    });

    const isoCam = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 1000);
    isoCam.position.set(100, 100, 100);
    isoCam.lookAt(25, 0, -25);
    isoCam.updateMatrixWorld(true);

    const runIsoStep = (e: ReturnType<typeof makeEntity>, keys: Keys, ai?: AiIn) => {
      isoCam.lookAt(e.pos.x, 0, e.pos.z);
      isoCam.updateMatrixWorld(true);
      return updatePlayerPhysics(
        1 / 60,
        e.pos,
        e.vel,
        e.isGrounded,
        e.isCharging,
        e.landingAnimTimer,
        e.jumpDelayTimer,
        e.airTimeHighPoint,
        e.stamina,
        e.stunTimer,
        false,
        { current: keys },
        e.lastDir,
        e.jumpPressedPrev,
        1.0,
        wallGrid,
        zeroGrid,
        zeroGrid,
        WORLD,
        true,
        e.rollTimer,
        e.jumpBufferTimer,
        e.isRolling,
        e.stumbleTimer,
        e.stumbleVel,
        isoCam,
        e.lastFallDist,
        -1,
        0,
        [],
        ai,
        e.ladder,
      );
    };

    const kb = makeEntity(60);
    const analog = makeEntity(60);
    const ai = makeEntity(60);
    kb.pos.set(25, 0, -25);
    analog.pos.set(25, 0, -25);
    ai.pos.set(25, 0, -25);

    const angRad = (25 * Math.PI) / 180;
    const angledMoveDir = new THREE.Vector3(Math.sin(angRad), 0, -Math.cos(angRad)).normalize();

    for (let i = 0; i < 60; i++) {
      const kbRes = runIsoStep(kb, { w: true, d: true, shift: true });
      const analogRes = runIsoStep(analog, {
        analog: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
      });
      const aiRes = runIsoStep(ai, {}, { moveDir: angledMoveDir, jump: false, run: true });

      expect(kbRes.isRunning).toBe(false);
      expect(analogRes.isRunning).toBe(false);
      expect(aiRes.isRunning).toBe(false);
    }

    expect(kb.stamina.current).toBeGreaterThan(60);
    expect(analog.stamina.current).toBeCloseTo(kb.stamina.current, 5);
    expect(ai.stamina.current).toBeCloseTo(kb.stamina.current, 5);
  });
});
