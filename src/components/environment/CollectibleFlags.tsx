import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FlagObjective } from '../../types';
import { SpatialHashGrid } from '../../utils/physics';

const MAX_FLAG_VISION_DIST_SQ = 40 * 40;
const COLLECT_ANIM_DURATION = 0.75;
const BURST_PARTICLE_COUNT = 8;

const BURST_DIRS: readonly [number, number, number][] = Array.from(
  { length: BURST_PARTICLE_COUNT },
  (_, idx) => {
    const angle = (idx / BURST_PARTICLE_COUNT) * Math.PI * 2;
    const speed = 2.6 + (idx % 2) * 1.0;
    return [Math.cos(angle) * speed, 3.8 + (idx % 3) * 0.9, Math.sin(angle) * speed];
  },
);

export const CollectibleFlags: React.FC<{
  flags: FlagObjective[];
  playerPos: React.MutableRefObject<THREE.Vector3>;
  collisionGrid: SpatialHashGrid;
  alwaysVisible?: boolean;
  showAllRef?: React.MutableRefObject<boolean>;
  replayFlagsMaskRef?: React.MutableRefObject<number | null>;
}> = React.memo(
  ({ flags, playerPos, collisionGrid, alwaysVisible = false, showAllRef, replayFlagsMaskRef }) => {
  const rootRefs = useRef<(THREE.Group | null)[]>([]);
  const groupRefs = useRef<(THREE.Group | null)[]>([]);
  const ringRefs = useRef<(THREE.Mesh | null)[]>([]);
  const beamRefs = useRef<(THREE.Mesh | null)[]>([]);
  const bannerRefs = useRef<(THREE.Mesh | null)[]>([]);
  const burstGroupRefs = useRef<(THREE.Group | null)[]>([]);
  const collectProgressRef = useRef<Map<string, number>>(new Map());

  const { poleGeom, bannerGeom, finialGeom, ringGeom, beamGeom, sparkGeom } = useMemo(() => {
    const pole = new THREE.CylinderGeometry(0.08, 0.1, 4.4, 8);
    const banner = new THREE.BoxGeometry(1.5, 0.9, 0.08);
    const finial = new THREE.OctahedronGeometry(0.24, 0);
    const ring = new THREE.RingGeometry(0.75, 1.15, 24);
    ring.rotateX(-Math.PI / 2);
    const beam = new THREE.CylinderGeometry(0.35, 0.65, 6.5, 12, 1, true);
    const spark = new THREE.OctahedronGeometry(0.18, 0);
    return {
      poleGeom: pole,
      bannerGeom: banner,
      finialGeom: finial,
      ringGeom: ring,
      beamGeom: beam,
      sparkGeom: spark,
    };
  }, []);

  const { poleMat, bannerMat, finialMat, ringMat, beamMat, sparkCyanMat, sparkGoldMat } =
    useMemo(() => {
      return {
        poleMat: new THREE.MeshStandardMaterial({
          color: '#e2e8f0',
          metalness: 0.6,
          roughness: 0.25,
        }),
        bannerMat: new THREE.MeshStandardMaterial({
          color: '#06b6d4',
          emissive: '#22d3ee',
          emissiveIntensity: 0.9,
          roughness: 0.3,
        }),
        finialMat: new THREE.MeshStandardMaterial({
          color: '#facc15',
          emissive: '#f59e0b',
          emissiveIntensity: 1.0,
          metalness: 0.4,
          roughness: 0.2,
        }),
        ringMat: new THREE.MeshBasicMaterial({
          color: '#22d3ee',
          transparent: true,
          opacity: 0.65,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
        beamMat: new THREE.MeshBasicMaterial({
          color: '#22d3ee',
          transparent: true,
          opacity: 0.14,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
        sparkCyanMat: new THREE.MeshBasicMaterial({
          color: '#22d3ee',
        }),
        sparkGoldMat: new THREE.MeshBasicMaterial({
          color: '#facc15',
        }),
      };
    }, []);

  // Reset animation progress when a fresh set of flags is generated
  useEffect(() => {
    const map = collectProgressRef.current;
    const activeIds = new Set(flags.map((f) => f.id));
    for (const id of map.keys()) {
      if (!activeIds.has(id)) {
        map.delete(id);
      }
    }
    for (let i = 0; i < flags.length; i++) {
      if (!flags[i].collected) {
        map.delete(flags[i].id);
      }
    }
  }, [flags]);

  useEffect(() => {
    return () => {
      poleGeom.dispose();
      bannerGeom.dispose();
      finialGeom.dispose();
      ringGeom.dispose();
      beamGeom.dispose();
      sparkGeom.dispose();
      poleMat.dispose();
      bannerMat.dispose();
      finialMat.dispose();
      ringMat.dispose();
      beamMat.dispose();
      sparkCyanMat.dispose();
      sparkGoldMat.dispose();
    };
  }, [
    poleGeom,
    bannerGeom,
    finialGeom,
    ringGeom,
    beamGeom,
    sparkGeom,
    poleMat,
    bannerMat,
    finialMat,
    ringMat,
    beamMat,
    sparkCyanMat,
    sparkGoldMat,
  ]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    const px = playerPos.current.x;
    const py = playerPos.current.y + 1.5;
    const pz = playerPos.current.z;

    const inReplay = Boolean(showAllRef?.current);
    const replayMask = replayFlagsMaskRef?.current ?? null;

    for (let i = 0; i < flags.length; i++) {
      const flag = flags[i];
      const root = rootRefs.current[i];
      if (!root) continue;

      if (inReplay) {
        const collectedAtReplayTime =
          replayMask !== null ? (replayMask & (1 << i)) !== 0 : flag.collected;
        if (collectedAtReplayTime) {
          if (root.visible) root.visible = false;
          continue;
        }
      } else if (flag.collected) {
        const prev = collectProgressRef.current.get(flag.id) ?? 0;
        if (prev >= 1.0) {
          if (root.visible) root.visible = false;
          continue;
        }

        const next = Math.min(1.0, prev + dt / COLLECT_ANIM_DURATION);
        collectProgressRef.current.set(flag.id, next);

        // Only render the collection burst if the player has line of sight (or alwaysVisible)
        let inSight = alwaysVisible;
        if (!inSight) {
          const dx = flag.x - px;
          const dz = flag.z - pz;
          if (dx * dx + dz * dz <= MAX_FLAG_VISION_DIST_SQ) {
            inSight =
              collisionGrid.hasLineOfSight3D(px, py, pz, flag.x, flag.y + 1.2, flag.z) ||
              collisionGrid.hasLineOfSight3D(px, py, pz, flag.x, flag.y + 3.5, flag.z);
          }
        }
        root.visible = inSight && next < 1.0;
        if (!root.visible) continue;

        const easeOut = 1 - Math.pow(1 - next, 3);

        // Flag spins rapidly, shoots upward, pops slightly then shrinks to zero
        const g = groupRefs.current[i];
        if (g) {
          g.position.y = flag.y + easeOut * 4.4;
          g.rotation.y += dt * 16.0;
          const popScale =
            next < 0.2 ? 1.0 + (next / 0.2) * 0.25 : Math.max(0.001, 1.25 * (1 - (next - 0.2) / 0.8));
          g.scale.setScalar(popScale);
        }

        // Expanding shockwave ring on the ground
        const r = ringRefs.current[i];
        if (r) {
          const ringScale = 1.0 + easeOut * 3.6;
          r.scale.set(ringScale, 1, ringScale);
          r.visible = next < 0.85;
        }

        // Hide vertical beacon beam during burst
        const beam = beamRefs.current[i];
        if (beam) {
          beam.visible = false;
        }

        // Radial voxel particle burst with gravity arc
        const burst = burstGroupRefs.current[i];
        if (burst) {
          burst.visible = true;
          const elapsedSec = next * COLLECT_ANIM_DURATION;
          const pScale = Math.max(0.001, 1.0 - next);
          for (let p = 0; p < burst.children.length; p++) {
            const child = burst.children[p];
            const dir = BURST_DIRS[p];
            child.position.set(
              dir[0] * elapsedSec,
              1.6 + dir[1] * elapsedSec - 4.8 * elapsedSec * elapsedSec,
              dir[2] * elapsedSec,
            );
            child.rotation.set(elapsedSec * 7 + p, elapsedSec * 9 + p, 0);
            child.scale.setScalar(pScale);
          }
        }
        continue;
      }

      let inSight = alwaysVisible || inReplay;
      if (!inSight) {
        const dx = flag.x - px;
        const dz = flag.z - pz;
        if (dx * dx + dz * dz <= MAX_FLAG_VISION_DIST_SQ) {
          inSight =
            collisionGrid.hasLineOfSight3D(px, py, pz, flag.x, flag.y + 1.2, flag.z) ||
            collisionGrid.hasLineOfSight3D(px, py, pz, flag.x, flag.y + 3.5, flag.z);
        }
      }

      if (root.visible !== inSight) {
        root.visible = inSight;
      }
      if (!inSight) continue;

      const g = groupRefs.current[i];
      if (g) {
        g.position.y = flag.y + Math.sin(t * 2.5 + i * 1.3) * 0.14;
        g.rotation.y = 0;
        g.scale.setScalar(1);
      }
      const b = bannerRefs.current[i];
      if (b) {
        b.rotation.y = Math.sin(t * 3.5 + i * 0.9) * 0.28;
      }
      const r = ringRefs.current[i];
      if (r) {
        r.visible = true;
        const s = 1.0 + Math.sin(t * 3.0 + i) * 0.14;
        r.scale.set(s, 1, s);
      }
      const beam = beamRefs.current[i];
      if (beam) {
        beam.visible = true;
      }
      const burst = burstGroupRefs.current[i];
      if (burst && burst.visible) {
        burst.visible = false;
      }
    }
  });

  if (flags.length === 0) return null;

  return (
    <group>
      {flags.map((flag, idx) => (
        <group
          key={flag.id}
          ref={(el) => {
            rootRefs.current[idx] = el;
          }}
          position={[flag.x, 0, flag.z]}
          visible={alwaysVisible && !flag.collected}
        >
          {/* Ground beacon ring */}
          <mesh
            ref={(el) => {
              ringRefs.current[idx] = el;
            }}
            geometry={ringGeom}
            material={ringMat}
            position={[0, flag.y + 0.08, 0]}
          />

          {/* Subtle vertical light beam */}
          <mesh
            ref={(el) => {
              beamRefs.current[idx] = el;
            }}
            geometry={beamGeom}
            material={beamMat}
            position={[0, flag.y + 3.25, 0]}
          />

          {/* Collection particle burst (hidden until collected) */}
          <group
            ref={(el) => {
              burstGroupRefs.current[idx] = el;
            }}
            position={[0, flag.y, 0]}
            visible={false}
          >
            {BURST_DIRS.map((_, pIdx) => (
              <mesh
                key={pIdx}
                geometry={sparkGeom}
                material={pIdx % 2 === 0 ? sparkGoldMat : sparkCyanMat}
              />
            ))}
          </group>

          {/* Animated flag pole + waving banner + glowing finial */}
          <group
            ref={(el) => {
              groupRefs.current[idx] = el;
            }}
            position={[0, flag.y, 0]}
          >
            <mesh geometry={poleGeom} material={poleMat} position={[0, 2.2, 0]} castShadow />
            <mesh geometry={finialGeom} material={finialMat} position={[0, 4.55, 0]} />
            <mesh
              ref={(el) => {
                bannerRefs.current[idx] = el;
              }}
              geometry={bannerGeom}
              material={bannerMat}
              position={[0.78, 3.85, 0]}
              castShadow
            />
          </group>
        </group>
      ))}
    </group>
  );
});
