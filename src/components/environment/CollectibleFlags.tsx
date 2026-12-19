import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FlagObjective, VoxelObject } from '../../types';
import { SpatialHashGrid } from '../../utils/physics';
import {
  BuildingOcclusionEntry,
  findSupportingBuildingId,
  isFlagHostBuildingOccluded,
} from '../../utils/occlusion';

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
  buildingOcclusionEntries?: readonly BuildingOcclusionEntry[];
  mapObjects?: readonly VoxelObject[];
  occludedBuildingIdsRef?: React.MutableRefObject<Set<string>>;
  standingBuildingIdsRef?: React.MutableRefObject<Set<string>>;
}> = React.memo(
  ({
    flags,
    playerPos,
    collisionGrid,
    alwaysVisible = false,
    showAllRef,
    replayFlagsMaskRef,
    buildingOcclusionEntries,
    mapObjects,
    occludedBuildingIdsRef,
    standingBuildingIdsRef,
  }) => {
    const rootRefs = useRef<(THREE.Group | null)[]>([]);
    const groupRefs = useRef<(THREE.Group | null)[]>([]);
    const ringRefs = useRef<(THREE.Mesh | null)[]>([]);
    const beamRefs = useRef<(THREE.Mesh | null)[]>([]);
    const bannerRefs = useRef<(THREE.Mesh | null)[]>([]);
    const burstGroupRefs = useRef<(THREE.Group | null)[]>([]);
    const collectProgressRef = useRef<Map<string, number>>(new Map());
    const fadeValuesRef = useRef<number[]>([]);
    const unoccludeHoldRef = useRef<number[]>([]);

    const flagHostBuildingIds = useMemo(
      () =>
        buildingOcclusionEntries && buildingOcclusionEntries.length > 0
          ? flags.map((f) => findSupportingBuildingId(f, buildingOcclusionEntries, mapObjects))
          : flags.map(() => null),
      [flags, buildingOcclusionEntries, mapObjects],
    );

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

    const { sparkCyanMat, sparkGoldMat } = useMemo(() => {
      return {
        sparkCyanMat: new THREE.MeshBasicMaterial({
          color: '#22d3ee',
        }),
        sparkGoldMat: new THREE.MeshBasicMaterial({
          color: '#facc15',
        }),
      };
    }, []);

    const flagsKey = useMemo(() => flags.map((f) => f.id).join('|'), [flags]);

    const flagMaterials = useMemo(
      () =>
        flagsKey
          .split('|')
          .filter(Boolean)
          .map(() => ({
            poleMat: new THREE.MeshStandardMaterial({
              color: '#e2e8f0',
              metalness: 0.6,
              roughness: 0.25,
              transparent: true,
              opacity: 1.0,
              depthWrite: true,
            }),
            bannerMat: new THREE.MeshStandardMaterial({
              color: '#06b6d4',
              emissive: '#22d3ee',
              emissiveIntensity: 0.9,
              roughness: 0.3,
              transparent: true,
              opacity: 1.0,
              depthWrite: true,
            }),
            finialMat: new THREE.MeshStandardMaterial({
              color: '#facc15',
              emissive: '#f59e0b',
              emissiveIntensity: 1.0,
              metalness: 0.4,
              roughness: 0.2,
              transparent: true,
              opacity: 1.0,
              depthWrite: true,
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
          })),
      [flagsKey],
    );

    // Reset animation progress & fade state only when the flag set identity changes
    useEffect(() => {
      const map = collectProgressRef.current;
      const activeIds = new Set(flagsKey.split('|').filter(Boolean));
      for (const id of map.keys()) {
        if (!activeIds.has(id)) {
          map.delete(id);
        }
      }
      fadeValuesRef.current = flagsKey
        .split('|')
        .filter(Boolean)
        .map(() => 1.0);
      unoccludeHoldRef.current = flagsKey
        .split('|')
        .filter(Boolean)
        .map(() => 0);
    }, [flagsKey]);

    // Clear animation progress for uncollected flags without recreating materials
    useEffect(() => {
      const map = collectProgressRef.current;
      for (let i = 0; i < flags.length; i++) {
        if (!flags[i].collected && map.has(flags[i].id)) {
          map.delete(flags[i].id);
        }
      }
    }, [flags]);

    useEffect(() => {
      return () => {
        for (let i = 0; i < flagMaterials.length; i++) {
          const mats = flagMaterials[i];
          mats.poleMat.dispose();
          mats.bannerMat.dispose();
          mats.finialMat.dispose();
          mats.ringMat.dispose();
          mats.beamMat.dispose();
        }
      };
    }, [flagMaterials]);

    useEffect(() => {
      return () => {
        poleGeom.dispose();
        bannerGeom.dispose();
        finialGeom.dispose();
        ringGeom.dispose();
        beamGeom.dispose();
        sparkGeom.dispose();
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
        const mats = flagMaterials[i];
        if (!root || !mats) continue;

        const hostId = flagHostBuildingIds[i] ?? null;
        const isPlayerOnTop = Boolean(hostId && standingBuildingIdsRef?.current.has(hostId));
        const rawOccluded = isFlagHostBuildingOccluded(
          hostId,
          occludedBuildingIdsRef?.current,
          standingBuildingIdsRef?.current,
        );
        let hold = unoccludeHoldRef.current[i] ?? 0;
        if (isPlayerOnTop) {
          hold = 0;
        } else if (rawOccluded) {
          hold = 0.18;
        } else if (hold > 0) {
          hold = Math.max(0, hold - dt);
        }
        unoccludeHoldRef.current[i] = hold;

        const isBuildingOccluded = Boolean(hostId && !isPlayerOnTop && (rawOccluded || hold > 0));
        const targetFade = isBuildingOccluded ? 0.0 : 1.0;
        const alpha = Math.min(1, dt * (isBuildingOccluded ? 20.0 : isPlayerOnTop ? 26.0 : 13.0));
        let fade = THREE.MathUtils.lerp(fadeValuesRef.current[i] ?? 1.0, targetFade, alpha);
        if (Math.abs(fade - targetFade) < 0.02) fade = targetFade;
        fadeValuesRef.current[i] = fade;

        mats.poleMat.opacity = fade;
        mats.poleMat.depthWrite = fade >= 0.98;
        mats.bannerMat.opacity = fade;
        mats.bannerMat.depthWrite = fade >= 0.98;
        mats.finialMat.opacity = fade;
        mats.finialMat.depthWrite = fade >= 0.98;
        mats.ringMat.opacity = 0.65 * fade;
        mats.beamMat.opacity = 0.14 * fade;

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
          root.visible = inSight && next < 1.0 && fade > 0.001;
          if (!root.visible) continue;

          const easeOut = 1 - Math.pow(1 - next, 3);

          // Flag spins rapidly, shoots upward, pops slightly then shrinks to zero
          const g = groupRefs.current[i];
          if (g) {
            g.position.y = flag.y + easeOut * 4.4;
            g.rotation.y += dt * 16.0;
            const popScale =
              next < 0.2
                ? 1.0 + (next / 0.2) * 0.25
                : Math.max(0.001, 1.25 * (1 - (next - 0.2) / 0.8));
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

        const shouldShow = inSight && fade > 0.001;
        if (root.visible !== shouldShow) {
          root.visible = shouldShow;
        }
        if (!shouldShow) continue;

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
        {flags.map((flag, idx) => {
          const mats = flagMaterials[idx];
          return (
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
                material={mats.ringMat}
                position={[0, flag.y + 0.08, 0]}
              />

              {/* Subtle vertical light beam */}
              <mesh
                ref={(el) => {
                  beamRefs.current[idx] = el;
                }}
                geometry={beamGeom}
                material={mats.beamMat}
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
                <mesh
                  geometry={poleGeom}
                  material={mats.poleMat}
                  position={[0, 2.2, 0]}
                  castShadow
                />
                <mesh geometry={finialGeom} material={mats.finialMat} position={[0, 4.55, 0]} />
                <mesh
                  ref={(el) => {
                    bannerRefs.current[idx] = el;
                  }}
                  geometry={bannerGeom}
                  material={mats.bannerMat}
                  position={[0.78, 3.85, 0]}
                  castShadow
                />
              </group>
            </group>
          );
        })}
      </group>
    );
  },
);
