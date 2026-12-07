import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { VisualState } from '../types';
import { WATER_SURFACE_Y } from '../utils/physics';
import {
  WATER_SPLASH_DROPLET_BASE_Y,
  WATER_SPLASH_DROPLET_COLORS,
  WATER_SPLASH_RING_COLORS,
  WATER_SPLASH_RING_Y,
  WATER_SPLASH_SWIM_Y,
  WaterParticleStepState,
  computeWaterRingScale,
  computeWaterSplashImpactFactor,
  isCharacterInWaterForSplash,
  stepWaterSplashParticle,
} from '../utils/waterSplash';

const scratchSpawnPos = new THREE.Vector3();
const scratchVel = new THREE.Vector3();
const scratchDir = new THREE.Vector3();
const scratchForward = new THREE.Vector3();
const scratchRight = new THREE.Vector3();
const scratchArmPos = new THREE.Vector3();
const scratchLegPos = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const MAX_PARTICLES = 260;

type ParticleKind = 'default' | 'wheat' | 'waterDroplet' | 'waterRing';

export const ParticleEffects: React.FC<{
  visible?: boolean;
  isRunning: boolean;
  isMoving: boolean;
  isGrounded: boolean;
  currentSurface: number;
  staminaRef?: React.MutableRefObject<number>;
  playerGroup: React.RefObject<THREE.Group>;
  stunned: boolean;
  fallDistance: number;
  justLanded: boolean;
  isTiredBreathingRef?: React.MutableRefObject<boolean>;
  isRolling: boolean;
  moveSpeed: number;
  visualStateRef?: React.MutableRefObject<Partial<VisualState> | null | undefined>;
}> = React.memo(
  ({
    visible = true,
    isRunning: _isRunning,
    isMoving: _isMoving,
    isGrounded: _isGrounded,
    currentSurface: _currentSurface,
    staminaRef,
    playerGroup,
    stunned: _stunned,
    fallDistance: _fallDistance,
    justLanded: _justLanded,
    isTiredBreathingRef,
    isRolling: _isRolling,
    moveSpeed: _moveSpeed,
    visualStateRef,
  }) => {
    const meshRef = useRef<THREE.InstancedMesh>(null!);
    const particles = useRef<
      {
        pos: THREE.Vector3;
        vel: THREE.Vector3;
        life: number;
        maxLife: number;
        color: THREE.Color;
        scale: number;
        active: boolean;
        kind: ParticleKind;
        yaw: number;
      }[]
    >([]);
    const dummy = React.useMemo(() => new THREE.Object3D(), []);
    const activeCountRef = useRef(0);
    const spawnCursorRef = useRef(0);
    const colorDirtyRef = useRef(false);

    // Initialize particles pool & zero out initial instance matrices
    React.useEffect(() => {
      particles.current = new Array(MAX_PARTICLES).fill(0).map(() => ({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        color: new THREE.Color(),
        scale: 0,
        active: false,
        kind: 'default' as ParticleKind,
        yaw: 0,
      }));
      activeCountRef.current = 0;
      spawnCursorRef.current = 0;
      if (meshRef.current) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        for (let i = 0; i < MAX_PARTICLES; i++) {
          meshRef.current.setMatrixAt(i, dummy.matrix);
        }
        meshRef.current.instanceMatrix.needsUpdate = true;
      }
    }, [dummy]);

    const spawnParticle = (
      pos: THREE.Vector3,
      vel: THREE.Vector3,
      color: string,
      scale: number,
      life: number,
      kind: ParticleKind = 'default',
      yaw: number = Math.random() * Math.PI * 2,
    ) => {
      const pool = particles.current;
      const len = pool.length;
      if (len === 0 || activeCountRef.current >= len) return;
      let idx = spawnCursorRef.current;
      for (let n = 0; n < len; n++) {
        const p = pool[idx];
        if (!p.active) {
          p.active = true;
          p.pos.copy(pos);
          p.vel.copy(vel);
          p.life = life;
          p.maxLife = life;
          p.color.set(color);
          p.scale = scale;
          p.kind = kind;
          p.yaw = yaw;
          activeCountRef.current++;
          spawnCursorRef.current = (idx + 1) % len;
          if (meshRef.current) {
            meshRef.current.setColorAt(idx, p.color);
            colorDirtyRef.current = true;
          }
          return;
        }
        idx = (idx + 1) % len;
      }
    };

    const wasInWater = useRef(false);
    const wasInWheat = useRef(false);
    const wetTimer = useRef(0);
    const lastBreathCycle = useRef(0);
    const swimPhase = useRef(0);
    const peakAirYRef = useRef<number | null>(null);
    const prevPlayerYRef = useRef<number | null>(null);

    const spawnWheatBurst = (origin: THREE.Vector3, count: number, upBoost: number) => {
      const wheatColors = ['#eab308', '#facc15', '#ca8a04', '#fde047', '#d97706'];
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const r = 0.25 + Math.random() * 0.9;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        scratchSpawnPos.set(
          origin.x + cosA * r,
          origin.y + 0.4 + Math.random() * 1.2,
          origin.z + sinA * r,
        );
        const radialSpeed = 2.0 + Math.random() * 3.6;
        const upSpeed = 3.4 + Math.random() * 3.6 + upBoost;
        scratchVel.set(cosA * radialSpeed, upSpeed, sinA * radialSpeed);
        spawnParticle(
          scratchSpawnPos,
          scratchVel,
          wheatColors[i % wheatColors.length],
          0.26 + Math.random() * 0.16,
          0.7 + Math.random() * 0.45,
          'wheat',
        );
      }
    };

    useFrame((state, delta) => {
      if (!meshRef.current || !playerGroup.current) return;
      const dt = Math.min(delta, 0.1);
      const isVisible = visible && playerGroup.current.visible !== false;
      meshRef.current.visible = isVisible;

      // Skip spawning when hidden, but continue expiring any remaining active particles
      if (isVisible) {
        const vs = visualStateRef?.current || {};
        const isRunning = vs.isRunning ?? _isRunning;
        const isMoving = vs.isMoving ?? _isMoving;
        const isGrounded = vs.isGrounded ?? _isGrounded;
        const currentSurface = vs.currentSurface ?? _currentSurface;
        const stunned = vs.stunned ?? _stunned;
        const fallDistance = vs.fallDistance ?? _fallDistance;
        const justLanded = vs.justLanded ?? _justLanded;
        const isRolling = vs.isRolling ?? _isRolling;
        const moveSpeed = vs.moveSpeed ?? _moveSpeed;
        const playerPos = playerGroup.current.position;
        const playerY = playerPos.y;
        const isInWater = isCharacterInWaterForSplash(currentSurface, playerY);
        const isWaterSurface = isInWater || currentSurface === 1;

        if (!isInWater) {
          if (isGrounded) {
            peakAirYRef.current = playerY;
          } else {
            peakAirYRef.current =
              peakAirYRef.current === null ? playerY : Math.max(peakAirYRef.current, playerY);
          }
        }
        const downwardSpeed =
          prevPlayerYRef.current !== null && dt > 0.0001
            ? Math.max(0, (prevPlayerYRef.current - playerY) / dt)
            : 0;

        // 1. Running Particles
        if (!isInWater && isRunning && isGrounded && Math.random() < 0.6) {
          scratchSpawnPos.set(
            playerPos.x + (Math.random() - 0.5) * 0.8,
            currentSurface === 1 ? Math.max(playerPos.y, WATER_SPLASH_SWIM_Y) : playerPos.y,
            playerPos.z + (Math.random() - 0.5) * 0.8,
          );

          let color = '#a8a29e';
          if (currentSurface === 0) color = '#4ade80';
          else if (currentSurface === 1) color = '#e0f2fe';
          else if (currentSurface === 3) color = '#d6d3d1';

          scratchVel.set(
            (Math.random() - 0.5) * 1.5,
            Math.random() * 1.5 + 0.5,
            (Math.random() - 0.5) * 1.5,
          );
          spawnParticle(
            scratchSpawnPos,
            scratchVel,
            color,
            0.2 + Math.random() * 0.2,
            0.6 + Math.random() * 0.4,
            currentSurface === 1 ? 'waterDroplet' : 'default',
          );
        }

        // 1.5 Roll Dust Particles
        if (!isInWater && isRolling && isGrounded && Math.random() < 0.5) {
          const angle = Math.random() * Math.PI * 2;
          const radius = 0.3 + Math.random() * 0.4;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          scratchSpawnPos.set(
            playerPos.x + cosA * radius,
            currentSurface === 1
              ? Math.max(playerPos.y + 0.1, WATER_SPLASH_SWIM_Y)
              : playerPos.y + 0.1,
            playerPos.z + sinA * radius,
          );

          let color = '#a8a29e';
          if (currentSurface === 0) color = '#86efac';
          else if (currentSurface === 1) color = '#e0f2fe';
          else if (currentSurface === 3) color = '#e7e5e4';

          const horizSpeed = 1.5 + Math.random() * 2;
          scratchVel.set(cosA * horizSpeed, Math.random() * 2.5 + 1, sinA * horizSpeed);
          spawnParticle(
            scratchSpawnPos,
            scratchVel,
            color,
            0.12 + Math.random() * 0.1,
            0.4 + Math.random() * 0.3,
            currentSurface === 1 ? 'waterDroplet' : 'default',
          );
        }

        // 2. Sweat Particles
        if (staminaRef && staminaRef.current < 25 && Math.random() < 0.15) {
          const angle = Math.random() * Math.PI * 2;
          const radius = 0.72 + Math.random() * 0.1;
          const cosA = Math.cos(angle);
          const sinA = Math.sin(angle);
          scratchSpawnPos.set(
            playerPos.x + cosA * radius,
            playerPos.y + 3.2 + (Math.random() - 0.5) * 0.8,
            playerPos.z + sinA * radius,
          );
          scratchVel.set(cosA * 0.2, -3, sinA * 0.2);
          spawnParticle(scratchSpawnPos, scratchVel, '#38bdf8', 0.25 + Math.random() * 0.15, 0.6);
        }

        // 3. Landing Particles & Fast Wheat Entry/Exit Burst
        const isInWheatNow = !!vs.isInWheat;
        if (isInWheatNow !== wasInWheat.current) {
          const isFastTransition =
            moveSpeed > 5.0 || isRunning || isRolling || !isGrounded || justLanded;
          if (isFastTransition && !(justLanded && isInWheatNow)) {
            spawnWheatBurst(playerPos, 16, Math.min(2.0, moveSpeed * 0.12));
          }
          wasInWheat.current = isInWheatNow;
        }

        if (justLanded && isInWheatNow) {
          spawnWheatBurst(
            playerPos,
            Math.min(36, 20 + Math.floor(fallDistance * 3)),
            Math.min(2.5, fallDistance * 0.35),
          );
        } else if (justLanded && fallDistance > 1.5) {
          if (isWaterSurface) {
            if (fallDistance > 2.2) {
              const extraDrops = Math.min(26, 12 + Math.floor((fallDistance - 2.0) * 2.5));
              const plungeBoost = Math.min(3.5, (fallDistance - 2.0) * 0.45);
              for (let i = 0; i < extraDrops; i++) {
                const angle = Math.random() * Math.PI * 2;
                const radius = 0.2 + Math.random() * 0.7;
                const cosA = Math.cos(angle);
                const sinA = Math.sin(angle);
                const radialSpeed = 1.8 + Math.random() * 2.7;
                scratchSpawnPos.set(
                  playerPos.x + cosA * radius,
                  WATER_SPLASH_DROPLET_BASE_Y + Math.random() * 0.35,
                  playerPos.z + sinA * radius,
                );
                scratchVel.set(
                  cosA * radialSpeed,
                  4.6 + Math.random() * 3.8 + plungeBoost,
                  sinA * radialSpeed,
                );
                spawnParticle(
                  scratchSpawnPos,
                  scratchVel,
                  WATER_SPLASH_DROPLET_COLORS[i % WATER_SPLASH_DROPLET_COLORS.length],
                  0.28 + Math.random() * 0.22,
                  0.6 + Math.random() * 0.3,
                  'waterDroplet',
                  angle,
                );
              }
              for (let i = 0; i < 12; i++) {
                const angle = (i / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.15;
                scratchDir.set(Math.cos(angle), 0, Math.sin(angle));
                scratchSpawnPos.set(
                  playerPos.x + scratchDir.x * 0.3,
                  WATER_SPLASH_RING_Y,
                  playerPos.z + scratchDir.z * 0.3,
                );
                const speed = 3.2 + Math.random() * 2.2;
                scratchVel.set(scratchDir.x * speed, 0, scratchDir.z * speed);
                spawnParticle(
                  scratchSpawnPos,
                  scratchVel,
                  WATER_SPLASH_RING_COLORS[i % WATER_SPLASH_RING_COLORS.length],
                  0.34 + Math.random() * 0.16,
                  0.45 + Math.random() * 0.2,
                  'waterRing',
                  angle,
                );
              }
            }
          } else {
            let count = 12;
            let scaleBase = 0.25;
            let spread = 0.8;
            let color = '#a8a29e';

            if (currentSurface === 0) color = '#4ade80';
            else if (currentSurface === 3) color = '#d6d3d1';

            if (stunned) {
              count = 30;
              scaleBase = 0.45;
              spread = 1.2;
              color = '#78716c';
            }

            for (let i = 0; i < count; i++) {
              scratchSpawnPos.set(
                playerPos.x + (Math.random() - 0.5) * spread,
                playerPos.y,
                playerPos.z + (Math.random() - 0.5) * spread,
              );
              scratchVel.set(
                (Math.random() - 0.5) * 3,
                Math.random() * 3,
                (Math.random() - 0.5) * 3,
              );
              spawnParticle(
                scratchSpawnPos,
                scratchVel,
                color,
                scaleBase + Math.random() * 0.15,
                0.6,
              );
            }
          }
        }

        // 4. Water Splash & Dripping
        if (isInWater && !wasInWater.current) {
          const dropHeight =
            peakAirYRef.current !== null ? Math.max(0, peakAirYRef.current - WATER_SURFACE_Y) : 0;
          const impact = computeWaterSplashImpactFactor(dropHeight, downwardSpeed);
          const dropCount = 28 + Math.round(impact * 16);
          const centralThreshold = Math.ceil(dropCount * 0.35);

          for (let i = 0; i < dropCount; i++) {
            const isCentral = i < centralThreshold;
            const angle = Math.random() * Math.PI * 2;
            const radius = isCentral ? 0.15 + Math.random() * 0.35 : 0.3 + Math.random() * 0.65;
            const cosA = Math.cos(angle);
            const sinA = Math.sin(angle);
            scratchSpawnPos.set(
              playerPos.x + cosA * radius,
              WATER_SPLASH_DROPLET_BASE_Y + Math.random() * 0.35,
              playerPos.z + sinA * radius,
            );
            const radialSpeed =
              (isCentral ? 0.8 + Math.random() * 1.6 : 1.6 + Math.random() * 3.2) *
              (0.85 + impact * 0.45);
            const upSpeed =
              4.2 +
              Math.random() * 3.6 +
              impact * (2.0 + Math.random() * 2.2) +
              (isCentral ? 1.4 : 0);
            scratchVel.set(cosA * radialSpeed, upSpeed, sinA * radialSpeed);
            spawnParticle(
              scratchSpawnPos,
              scratchVel,
              WATER_SPLASH_DROPLET_COLORS[i % WATER_SPLASH_DROPLET_COLORS.length],
              0.26 + Math.random() * 0.22 + impact * 0.08,
              0.65 + Math.random() * 0.3,
              'waterDroplet',
              angle,
            );
          }

          const ringCount = 22 + Math.round(impact * 8);
          for (let i = 0; i < ringCount; i++) {
            const angle = (i / ringCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
            const radius = 0.35 + Math.random() * 0.25;
            scratchDir.set(Math.cos(angle), 0, Math.sin(angle));
            scratchSpawnPos.set(
              playerPos.x + scratchDir.x * radius,
              WATER_SPLASH_RING_Y,
              playerPos.z + scratchDir.z * radius,
            );
            const speed = (4.2 + Math.random() * 2.4) * (0.85 + impact * 0.4);
            scratchVel.set(scratchDir.x * speed, 0, scratchDir.z * speed);
            spawnParticle(
              scratchSpawnPos,
              scratchVel,
              WATER_SPLASH_RING_COLORS[i % WATER_SPLASH_RING_COLORS.length],
              0.34 + Math.random() * 0.18 + impact * 0.06,
              0.55 + Math.random() * 0.25,
              'waterRing',
              angle,
            );
          }
        }

        if (wasInWater.current && !isInWater) {
          wetTimer.current = 3.0;

          for (let i = 0; i < 22; i++) {
            const angle = Math.random() * Math.PI * 2;
            const radius = 0.15 + Math.random() * 0.55;
            const cosA = Math.cos(angle);
            const sinA = Math.sin(angle);
            scratchSpawnPos.set(
              playerPos.x + cosA * radius,
              WATER_SPLASH_DROPLET_BASE_Y + 0.05 + Math.random() * 0.25,
              playerPos.z + sinA * radius,
            );
            const radialSpeed = 1.4 + Math.random() * 2.4;
            scratchVel.set(cosA * radialSpeed, 3.6 + Math.random() * 4.2, sinA * radialSpeed);
            spawnParticle(
              scratchSpawnPos,
              scratchVel,
              WATER_SPLASH_DROPLET_COLORS[i % WATER_SPLASH_DROPLET_COLORS.length],
              0.24 + Math.random() * 0.22,
              0.55 + Math.random() * 0.25,
              'waterDroplet',
              angle,
            );
          }

          for (let i = 0; i < 18; i++) {
            const angle = (i / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.15;
            scratchDir.set(Math.cos(angle), 0, Math.sin(angle));
            scratchSpawnPos.set(
              playerPos.x + scratchDir.x * 0.25,
              WATER_SPLASH_RING_Y,
              playerPos.z + scratchDir.z * 0.25,
            );
            const speed = 3.2 + Math.random() * 2.0;
            scratchVel.set(scratchDir.x * speed, 0, scratchDir.z * speed);
            spawnParticle(
              scratchSpawnPos,
              scratchVel,
              WATER_SPLASH_RING_COLORS[i % WATER_SPLASH_RING_COLORS.length],
              0.3 + Math.random() * 0.14,
              0.45 + Math.random() * 0.2,
              'waterRing',
              angle,
            );
          }
        }

        // 4.5 Swimming Splashes
        if (isInWater && isMoving && !stunned) {
          const speedFact = Math.min(moveSpeed / 6, 1.5);
          swimPhase.current += dt * 9 * speedFact;
          const t = swimPhase.current;

          const cycle = Math.sin(t);
          const prevCycle = Math.sin(t - dt * 9 * speedFact);

          if ((cycle > 0.8 && prevCycle <= 0.8) || (cycle < -0.8 && prevCycle >= -0.8)) {
            const side = cycle > 0 ? 1 : -1;
            const rotY = playerGroup.current.rotation.y;
            scratchForward.set(0, 0, 1).applyAxisAngle(WORLD_UP, rotY);
            scratchRight.set(1, 0, 0).applyAxisAngle(WORLD_UP, rotY);

            scratchArmPos
              .copy(playerPos)
              .addScaledVector(scratchForward, 0.4)
              .addScaledVector(scratchRight, side * 0.6);
            scratchArmPos.y = WATER_SPLASH_SWIM_Y;

            scratchLegPos
              .copy(playerPos)
              .addScaledVector(scratchForward, -0.6)
              .addScaledVector(scratchRight, -side * 0.4);
            scratchLegPos.y = WATER_SPLASH_SWIM_Y;

            for (let i = 0; i < 5; i++) {
              scratchSpawnPos.set(
                scratchArmPos.x + (Math.random() - 0.5) * 0.35,
                WATER_SPLASH_SWIM_Y + Math.random() * 0.1,
                scratchArmPos.z + (Math.random() - 0.5) * 0.35,
              );
              scratchVel.set(
                (Math.random() - 0.5) * 1.8,
                2.4 + Math.random() * 2.2,
                (Math.random() - 0.5) * 1.8,
              );
              spawnParticle(
                scratchSpawnPos,
                scratchVel,
                WATER_SPLASH_DROPLET_COLORS[i % WATER_SPLASH_DROPLET_COLORS.length],
                0.22 + Math.random() * 0.18,
                0.48 + Math.random() * 0.24,
                'waterDroplet',
              );
            }

            for (let i = 0; i < 3; i++) {
              const angle = Math.random() * Math.PI * 2;
              scratchDir.set(Math.cos(angle), 0, Math.sin(angle));
              scratchSpawnPos.set(
                scratchArmPos.x + scratchDir.x * 0.2,
                WATER_SPLASH_RING_Y,
                scratchArmPos.z + scratchDir.z * 0.2,
              );
              const speed = 1.8 + Math.random() * 1.0;
              scratchVel.set(scratchDir.x * speed, 0, scratchDir.z * speed);
              spawnParticle(
                scratchSpawnPos,
                scratchVel,
                WATER_SPLASH_RING_COLORS[i % WATER_SPLASH_RING_COLORS.length],
                0.24 + Math.random() * 0.1,
                0.35 + Math.random() * 0.15,
                'waterRing',
                angle,
              );
            }

            for (let i = 0; i < 4; i++) {
              scratchSpawnPos.set(
                scratchLegPos.x + (Math.random() - 0.5) * 0.35,
                WATER_SPLASH_SWIM_Y + Math.random() * 0.08,
                scratchLegPos.z + (Math.random() - 0.5) * 0.35,
              );
              scratchVel.set(
                (Math.random() - 0.5) * 1.4,
                1.8 + Math.random() * 1.6,
                (Math.random() - 0.5) * 1.4,
              );
              spawnParticle(
                scratchSpawnPos,
                scratchVel,
                WATER_SPLASH_DROPLET_COLORS[(i + 1) % WATER_SPLASH_DROPLET_COLORS.length],
                0.18 + Math.random() * 0.14,
                0.4 + Math.random() * 0.22,
                'waterDroplet',
              );
            }
          }
        } else {
          swimPhase.current = 0;
        }

        wasInWater.current = isInWater;
        prevPlayerYRef.current = playerY;

        // 5. Dripping Logic
        if (wetTimer.current > 0) {
          wetTimer.current -= dt;
          if (Math.random() < 0.4) {
            const angle = Math.random() * Math.PI * 2;
            const radius = 0.75 + Math.random() * 0.15;
            const cosA = Math.cos(angle);
            const sinA = Math.sin(angle);
            scratchSpawnPos.set(
              playerPos.x + cosA * radius,
              playerPos.y + Math.random() * 3.8,
              playerPos.z + sinA * radius,
            );
            scratchVel.set(cosA * 0.8, -3 - Math.random() * 3, sinA * 0.8);
            spawnParticle(
              scratchSpawnPos,
              scratchVel,
              '#38bdf8',
              0.2 + Math.random() * 0.15,
              0.5 + Math.random() * 0.3,
            );
          }
        }

        // 6. Tired Breath
        if (isTiredBreathingRef?.current) {
          const breathCycle = Math.sin(state.clock.elapsedTime * 8.0);
          if (breathCycle > 0.8 && lastBreathCycle.current <= 0.8) {
            const rotY = playerGroup.current.rotation.y;
            scratchForward.set(0, 0, 1).applyAxisAngle(WORLD_UP, rotY);
            scratchSpawnPos.copy(playerPos).addScaledVector(scratchForward, 0.85);
            scratchSpawnPos.y += 2.9;
            scratchVel.copy(scratchForward).multiplyScalar(0.8);
            scratchVel.y += 0.4;

            spawnParticle(scratchSpawnPos, scratchVel, '#f3f4f6', 0.2 + Math.random() * 0.15, 0.8);
          }
          lastBreathCycle.current = breathCycle;
        } else {
          lastBreathCycle.current = 0;
        }
      } else {
        const vs = visualStateRef?.current || {};
        const currentSurface = vs.currentSurface ?? _currentSurface;
        const playerY = playerGroup.current.position.y;
        wasInWheat.current = !!vs.isInWheat;
        wasInWater.current = isCharacterInWaterForSplash(currentSurface, playerY);
        prevPlayerYRef.current = playerY;
        peakAirYRef.current = playerY;
        wetTimer.current = 0;
        swimPhase.current = 0;
        lastBreathCycle.current = 0;
      }

      // UPDATE ACTIVE PARTICLES ONLY (skip full-pool zeroing when idle)
      if (activeCountRef.current === 0) return;

      const pool = particles.current;
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i];
        if (!p.active) continue;

        if (p.kind === 'waterRing' || p.kind === 'waterDroplet') {
          const alive = stepWaterSplashParticle(p as WaterParticleStepState, dt);
          if (!alive) {
            p.active = false;
            activeCountRef.current--;
            dummy.scale.set(0, 0, 0);
          } else if (p.kind === 'waterRing') {
            dummy.position.copy(p.pos);
            computeWaterRingScale(p.scale, p.life, p.maxLife, dummy.scale);
            dummy.rotation.set(0, p.yaw, 0);
          } else {
            const lifeRatio = p.maxLife > 0 ? Math.max(0, p.life / p.maxLife) : 0;
            const s = p.scale * Math.min(1.0, lifeRatio * 1.6);
            const stretchY = 1 + Math.min(0.55, Math.abs(p.vel.y) * 0.055);
            dummy.position.copy(p.pos);
            dummy.scale.set(s, s * stretchY, s);
            dummy.rotation.set(p.vel.z * 0.08, p.yaw, -p.vel.x * 0.08);
          }
        } else {
          p.life -= dt;
          p.vel.y -= (p.kind === 'wheat' ? 6.2 : 8.0) * dt;
          p.pos.addScaledVector(p.vel, dt);

          if (p.life <= 0 || p.pos.y < -2) {
            p.active = false;
            activeCountRef.current--;
            dummy.scale.set(0, 0, 0);
          } else {
            const s = p.scale * Math.min(1.0, p.life / 0.5);
            dummy.position.copy(p.pos);
            if (p.kind === 'wheat') {
              dummy.scale.set(s * 0.55, s * 2.8, s * 0.55);
            } else {
              dummy.scale.set(s, s, s);
            }
            dummy.rotation.set(Math.random(), Math.random(), Math.random());
          }
        }
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
      }

      meshRef.current.instanceMatrix.needsUpdate = true;
      if (colorDirtyRef.current && meshRef.current.instanceColor) {
        meshRef.current.instanceColor.needsUpdate = true;
        colorDirtyRef.current = false;
      }
    });

    return (
      <instancedMesh
        ref={meshRef}
        args={[undefined, undefined, MAX_PARTICLES]}
        frustumCulled={false}
        renderOrder={2}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial transparent opacity={0.9} depthWrite={false} />
      </instancedMesh>
    );
  },
);
