import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { PowerupPickup, PowerupType, VoxelObject } from '../../types';
import { POWERUP_META } from '../../utils/powerups';
import {
  BuildingOcclusionEntry,
  CharacterOcclusionGrid,
  CHARACTER_XRAY_OCCLUSION_THRESHOLD,
  computeCharacterOcclusionFraction,
  findSupportingBuildingId,
  isFlagHostBuildingOccluded,
} from '../../utils/occlusion';
import { ActiveDoorAnimation } from '../buildings/DoorInteractionVisuals';

const BURST_POOL_SIZE = 4;
const BURST_SPARK_COUNT = 10;
const BURST_DURATION = 0.65;

const BURST_DIRS: readonly [number, number, number][] = Array.from(
  { length: BURST_SPARK_COUNT },
  (_, idx) => {
    const angle = (idx / BURST_SPARK_COUNT) * Math.PI * 2;
    const speed = 2.8 + (idx % 2) * 1.1;
    return [Math.cos(angle) * speed, 3.2 + (idx % 3) * 0.85, Math.sin(angle) * speed];
  },
);

interface BurstSlot {
  active: boolean;
  elapsed: number;
  x: number;
  y: number;
  z: number;
  color: string;
}

export interface PowerupBurstEvent {
  seq: number;
  x: number;
  y: number;
  z: number;
  color: string;
}

interface PowerupPickupsProps {
  pickups: PowerupPickup[];
  buildingOcclusionEntries?: readonly BuildingOcclusionEntry[];
  mapObjects?: readonly VoxelObject[];
  occludedBuildingIdsRef?: React.MutableRefObject<Set<string>>;
  standingBuildingIdsRef?: React.MutableRefObject<Set<string>>;
  burstEventRef?: React.MutableRefObject<PowerupBurstEvent>;
  characterOcclusionGrid?: CharacterOcclusionGrid | null;
  activeDoorAnimsRef?: React.MutableRefObject<ActiveDoorAnimation[]>;
}

const PowerupGlyph: React.FC<{ type: PowerupType; mainMat: THREE.MeshStandardMaterial }> = React.memo(
  ({ type, mainMat }) => {
    switch (type) {
      case 'speed':
        // Voxel lightning bolt
        return (
          <group rotation={[0, 0, -0.18]}>
            <mesh position={[0.1, 0.34, 0]} rotation={[0, 0, -0.35]} material={mainMat}>
              <boxGeometry args={[0.3, 0.56, 0.24]} />
            </mesh>
            <mesh position={[0.02, 0.0, 0]} material={mainMat}>
              <boxGeometry args={[0.56, 0.22, 0.24]} />
            </mesh>
            <mesh position={[-0.1, -0.34, 0]} rotation={[0, 0, -0.35]} material={mainMat}>
              <boxGeometry args={[0.3, 0.56, 0.24]} />
            </mesh>
          </group>
        );
      case 'jump':
        // Upward spring chevron
        return (
          <group>
            <mesh position={[0, -0.34, 0]} material={mainMat}>
              <boxGeometry args={[0.72, 0.14, 0.26]} />
            </mesh>
            <mesh position={[0, -0.12, 0]} material={mainMat}>
              <boxGeometry args={[0.54, 0.12, 0.26]} />
            </mesh>
            <mesh position={[0, 0.12, 0]} rotation={[0, 0, Math.PI / 4]} material={mainMat}>
              <boxGeometry args={[0.42, 0.42, 0.26]} />
            </mesh>
            <mesh position={[0, 0.36, 0]} rotation={[0, 0, Math.PI / 4]} material={mainMat}>
              <boxGeometry args={[0.36, 0.36, 0.28]} />
            </mesh>
          </group>
        );
      case 'invisibility':
        // Translucent ghost prism
        return (
          <group>
            <mesh position={[0, 0.1, 0]} material={mainMat}>
              <boxGeometry args={[0.62, 0.62, 0.44]} />
            </mesh>
            <mesh position={[-0.2, -0.3, 0]} material={mainMat}>
              <boxGeometry args={[0.18, 0.22, 0.38]} />
            </mesh>
            <mesh position={[0, -0.34, 0]} material={mainMat}>
              <boxGeometry args={[0.18, 0.26, 0.38]} />
            </mesh>
            <mesh position={[0.2, -0.3, 0]} material={mainMat}>
              <boxGeometry args={[0.18, 0.22, 0.38]} />
            </mesh>
          </group>
        );
      case 'radar':
        // Spinning radar dish / ring
        return (
          <group>
            <mesh rotation={[Math.PI / 3, 0, 0]} material={mainMat}>
              <torusGeometry args={[0.46, 0.08, 8, 20]} />
            </mesh>
            <mesh rotation={[0, Math.PI / 3, Math.PI / 4]} material={mainMat}>
              <torusGeometry args={[0.3, 0.06, 8, 16]} />
            </mesh>
            <mesh material={mainMat}>
              <octahedronGeometry args={[0.19, 0]} />
            </mesh>
          </group>
        );
      case 'shield':
      default:
        // Faceted crystal diamond shield
        return (
          <group>
            <mesh material={mainMat} scale={[1, 1.25, 0.72]}>
              <octahedronGeometry args={[0.5, 0]} />
            </mesh>
            <mesh rotation={[0, Math.PI / 4, 0]} material={mainMat}>
              <boxGeometry args={[0.62, 0.62, 0.14]} />
            </mesh>
          </group>
        );
    }
  },
);

export const PowerupPickups: React.FC<PowerupPickupsProps> = React.memo(
  ({
    pickups,
    buildingOcclusionEntries,
    mapObjects,
    occludedBuildingIdsRef,
    standingBuildingIdsRef,
    burstEventRef,
    characterOcclusionGrid,
    activeDoorAnimsRef,
  }) => {
    const rootRefs = useRef<(THREE.Group | null)[]>([]);
    const iconRefs = useRef<(THREE.Group | null)[]>([]);
    const ringRefs = useRef<(THREE.Mesh | null)[]>([]);
    const moteARefs = useRef<(THREE.Mesh | null)[]>([]);
    const moteBRefs = useRef<(THREE.Mesh | null)[]>([]);
    const fadeValuesRef = useRef<number[]>([]);
    const unoccludeHoldRef = useRef<number[]>([]);

    const burstGroupRefs = useRef<(THREE.Group | null)[]>([]);
    const burstSlotsRef = useRef<BurstSlot[]>(
      Array.from({ length: BURST_POOL_SIZE }, () => ({
        active: false,
        elapsed: 0,
        x: 0,
        y: 0,
        z: 0,
        color: '#facc15',
      })),
    );
    const lastBurstSeqRef = useRef(0);

    const pickupsKey = useMemo(() => pickups.map((p) => `${p.id}:${p.type}`).join('|'), [pickups]);

    const hostBuildingIds = useMemo(
      () =>
        buildingOcclusionEntries && buildingOcclusionEntries.length > 0
          ? pickups.map((p) => findSupportingBuildingId(p, buildingOcclusionEntries, mapObjects))
          : pickups.map(() => null),
      [pickups, buildingOcclusionEntries, mapObjects],
    );

    const { ringGeom, beamGeom, moteGeom, sparkGeom } = useMemo(() => {
      const ring = new THREE.RingGeometry(0.68, 0.96, 24);
      ring.rotateX(-Math.PI / 2);
      const beam = new THREE.CylinderGeometry(0.24, 0.52, 4.2, 10, 1, true);
      const mote = new THREE.OctahedronGeometry(0.11, 0);
      const spark = new THREE.OctahedronGeometry(0.17, 0);
      return { ringGeom: ring, beamGeom: beam, moteGeom: mote, sparkGeom: spark };
    }, []);
    const camForwardRef = useRef(new THREE.Vector3());
    const targetPosRef = useRef({ x: 0, y: 0, z: 0 });

    const burstMaterials = useMemo(
      () =>
        Array.from(
          { length: BURST_POOL_SIZE },
          () =>
            new THREE.MeshBasicMaterial({
              color: '#facc15',
              transparent: true,
              opacity: 1,
            }),
        ),
      [],
    );

    const pickupMaterials = useMemo(() => {
      return pickupsKey
        .split('|')
        .filter(Boolean)
        .map((entry) => {
          const type = entry.split(':')[1] as PowerupType;
          const meta = POWERUP_META[type] ?? POWERUP_META.speed;
          const isGhost = type === 'invisibility';
          return {
            mainMat: new THREE.MeshStandardMaterial({
              color: meta.color,
              emissive: meta.emissive,
              emissiveIntensity: 0.95,
              metalness: 0.3,
              roughness: 0.25,
              transparent: true,
              opacity: isGhost ? 0.72 : 1.0,
              depthWrite: !isGhost,
            }),
            ringMat: new THREE.MeshBasicMaterial({
              color: meta.color,
              transparent: true,
              opacity: 0.7,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
            beamMat: new THREE.MeshBasicMaterial({
              color: meta.color,
              transparent: true,
              opacity: 0.14,
              side: THREE.DoubleSide,
              depthWrite: false,
            }),
            moteMat: new THREE.MeshBasicMaterial({
              color: meta.emissive,
              transparent: true,
              opacity: 0.9,
            }),
            baseOpacity: isGhost ? 0.72 : 1.0,
          };
        });
    }, [pickupsKey]);

    useEffect(() => {
      const len = pickupsKey.split('|').filter(Boolean).length;
      fadeValuesRef.current = new Array(len).fill(1.0);
      unoccludeHoldRef.current = new Array(len).fill(0);
    }, [pickupsKey]);

    useEffect(() => {
      return () => {
        for (let i = 0; i < pickupMaterials.length; i++) {
          const m = pickupMaterials[i];
          m.mainMat.dispose();
          m.ringMat.dispose();
          m.beamMat.dispose();
          m.moteMat.dispose();
        }
      };
    }, [pickupMaterials]);

    useEffect(() => {
      return () => {
        ringGeom.dispose();
        beamGeom.dispose();
        moteGeom.dispose();
        sparkGeom.dispose();
        for (let i = 0; i < burstMaterials.length; i++) {
          burstMaterials[i].dispose();
        }
      };
    }, [ringGeom, beamGeom, moteGeom, sparkGeom, burstMaterials]);

    useFrame((state, delta) => {
      const dt = Math.min(delta, 0.05);
      const t = state.clock.elapsedTime;
      const camPos = state.camera.position;
      const camForward = camForwardRef.current;
      state.camera.getWorldDirection(camForward);
      const isOrtho = (state.camera as THREE.OrthographicCamera).isOrthographicCamera === true;
      const targetPos = targetPosRef.current;
      const openAnims = activeDoorAnimsRef?.current;

      // Update active pickups
      for (let i = 0; i < pickups.length; i++) {
        const p = pickups[i];
        const root = rootRefs.current[i];
        const mats = pickupMaterials[i];
        if (!root || !mats) continue;

        if (!p.active) {
          if (root.visible) root.visible = false;
          continue;
        }

        // Indoor powerups appear as soon as a door of their building opens.
        if (p.buildingId) {
          let doorOpen = false;
          if (openAnims) {
            for (let d = 0; d < openAnims.length; d++) {
              const anim = openAnims[d];
              if (anim.door.buildingId === p.buildingId && anim.openAmount > 0.01) {
                doorOpen = true;
                break;
              }
            }
          }
          const targetFade = doorOpen ? 1.0 : 0.0;
          fadeValuesRef.current[i] = targetFade;
          if (targetFade <= 0.01) {
            if (root.visible) root.visible = false;
            continue;
          }
          if (!root.visible) root.visible = true;
          mats.mainMat.opacity = mats.baseOpacity;
          mats.ringMat.opacity = 0.55 + Math.sin(t * 4.0 + i) * 0.2;
          mats.beamMat.opacity = 0.1 + Math.sin(t * 2.8 + i) * 0.04;
          mats.moteMat.opacity = 0.9;

          const icon = iconRefs.current[i];
          if (icon) {
            icon.position.y = 1.35 + Math.sin(t * 3.1 + i * 1.4) * 0.2;
            icon.rotation.y = t * 2.1 + i * 0.8;
          }
          const ring = ringRefs.current[i];
          if (ring) {
            const rs = 0.95 + Math.sin(t * 3.6 + i) * 0.14;
            ring.scale.set(rs, 1, rs);
          }
          const moteA = moteARefs.current[i];
          if (moteA) {
            const a = t * 3.4 + i;
            moteA.position.set(Math.cos(a) * 0.78, 1.35 + Math.sin(a * 1.5) * 0.28, Math.sin(a) * 0.78);
            moteA.rotation.y = -a * 2;
          }
          const moteB = moteBRefs.current[i];
          if (moteB) {
            const b = t * 3.4 + i + Math.PI;
            moteB.position.set(Math.cos(b) * 0.78, 1.35 - Math.sin(b * 1.5) * 0.28, Math.sin(b) * 0.78);
            moteB.rotation.x = b * 2;
          }
          continue;
        }

        const hostId = hostBuildingIds[i] ?? null;
        const isPlayerOnTop = Boolean(hostId && standingBuildingIdsRef?.current.has(hostId));
        const rawOccluded = isFlagHostBuildingOccluded(
          hostId,
          occludedBuildingIdsRef?.current,
          standingBuildingIdsRef?.current,
        );
        let losOccluded = false;
        if (characterOcclusionGrid) {
          targetPos.x = p.x;
          targetPos.y = p.y;
          targetPos.z = p.z;
          losOccluded =
            computeCharacterOcclusionFraction(
              targetPos,
              camPos,
              camForward,
              isOrtho,
              characterOcclusionGrid,
              occludedBuildingIdsRef?.current,
            ) >= CHARACTER_XRAY_OCCLUSION_THRESHOLD;
        }
        let hold = unoccludeHoldRef.current[i] ?? 0;
        if (isPlayerOnTop) {
          hold = 0;
        } else if (rawOccluded) {
          hold = 0.18;
        } else if (hold > 0) {
          hold = Math.max(0, hold - dt);
        }
        unoccludeHoldRef.current[i] = hold;

        const isOccluded =
          losOccluded || Boolean(hostId && !isPlayerOnTop && (rawOccluded || hold > 0));
        const targetFade = isOccluded ? 0.0 : 1.0;
        const alpha = Math.min(1, dt * (isOccluded ? 20.0 : 14.0));
        let fade = THREE.MathUtils.lerp(fadeValuesRef.current[i] ?? 1.0, targetFade, alpha);
        if (Math.abs(fade - targetFade) < 0.02) fade = targetFade;
        fadeValuesRef.current[i] = fade;

        if (fade <= 0.01) {
          if (root.visible) root.visible = false;
          continue;
        }

        if (!root.visible) root.visible = true;
        mats.mainMat.opacity = mats.baseOpacity * fade;
        mats.ringMat.opacity = (0.55 + Math.sin(t * 4.0 + i) * 0.2) * fade;
        mats.beamMat.opacity = (0.1 + Math.sin(t * 2.8 + i) * 0.04) * fade;
        mats.moteMat.opacity = 0.9 * fade;

        const icon = iconRefs.current[i];
        if (icon) {
          icon.position.y = 1.35 + Math.sin(t * 3.1 + i * 1.4) * 0.2;
          icon.rotation.y = t * 2.1 + i * 0.8;
        }
        const ring = ringRefs.current[i];
        if (ring) {
          const rs = 0.95 + Math.sin(t * 3.6 + i) * 0.14;
          ring.scale.set(rs, 1, rs);
        }
        const moteA = moteARefs.current[i];
        if (moteA) {
          const a = t * 3.4 + i;
          moteA.position.set(Math.cos(a) * 0.78, 1.35 + Math.sin(a * 1.5) * 0.28, Math.sin(a) * 0.78);
          moteA.rotation.y = -a * 2;
        }
        const moteB = moteBRefs.current[i];
        if (moteB) {
          const b = t * 3.4 + i + Math.PI;
          moteB.position.set(Math.cos(b) * 0.78, 1.35 - Math.sin(b * 1.5) * 0.28, Math.sin(b) * 0.78);
          moteB.rotation.x = b * 2;
        }
      }

      // Trigger radial collection burst pool
      const ev = burstEventRef?.current;
      if (ev && ev.seq !== lastBurstSeqRef.current) {
        lastBurstSeqRef.current = ev.seq;
        let slot = burstSlotsRef.current.find((s) => !s.active);
        if (!slot) {
          slot = burstSlotsRef.current[0];
          for (let k = 1; k < BURST_POOL_SIZE; k++) {
            if (burstSlotsRef.current[k].elapsed > slot.elapsed) slot = burstSlotsRef.current[k];
          }
        }
        slot.active = true;
        slot.elapsed = 0;
        slot.x = ev.x;
        slot.y = ev.y;
        slot.z = ev.z;
        slot.color = ev.color;
      }

      for (let b = 0; b < BURST_POOL_SIZE; b++) {
        const slot = burstSlotsRef.current[b];
        const grp = burstGroupRefs.current[b];
        if (!grp) continue;
        if (!slot.active) {
          if (grp.visible) grp.visible = false;
          continue;
        }
        slot.elapsed += dt;
        const progress = slot.elapsed / BURST_DURATION;
        if (progress >= 1.0) {
          slot.active = false;
          grp.visible = false;
          continue;
        }
        grp.visible = true;
        grp.position.set(slot.x, slot.y, slot.z);
        const mat = burstMaterials[b];
        mat.color.set(slot.color);
        mat.opacity = Math.max(0, 1.0 - progress);
        const elapsedSec = slot.elapsed;
        const pScale = Math.max(0.001, 1.0 - progress);
        for (let s = 0; s < grp.children.length; s++) {
          const child = grp.children[s];
          const dir = BURST_DIRS[s];
          child.position.set(
            dir[0] * elapsedSec,
            1.2 + dir[1] * elapsedSec - 5.2 * elapsedSec * elapsedSec,
            dir[2] * elapsedSec,
          );
          child.rotation.set(elapsedSec * 9 + s, elapsedSec * 11 + s, 0);
          child.scale.setScalar(pScale);
        }
      }
    });

    if (pickups.length === 0) return null;

    return (
      <group>
        {pickups.map((p, idx) => {
          const mats = pickupMaterials[idx];
          if (!mats) return null;
          return (
            <group
              key={p.id}
              ref={(el) => {
                rootRefs.current[idx] = el;
              }}
              position={[p.x, p.y, p.z]}
              visible={p.active}
            >
              <mesh
                ref={(el) => {
                  ringRefs.current[idx] = el;
                }}
                geometry={ringGeom}
                material={mats.ringMat}
                position={[0, 0.08, 0]}
              />
              <mesh geometry={beamGeom} material={mats.beamMat} position={[0, 2.1, 0]} />
              <group
                ref={(el) => {
                  iconRefs.current[idx] = el;
                }}
                position={[0, 1.35, 0]}
              >
                <PowerupGlyph type={p.type} mainMat={mats.mainMat} />
              </group>
              <mesh
                ref={(el) => {
                  moteARefs.current[idx] = el;
                }}
                geometry={moteGeom}
                material={mats.moteMat}
              />
              <mesh
                ref={(el) => {
                  moteBRefs.current[idx] = el;
                }}
                geometry={moteGeom}
                material={mats.moteMat}
              />
            </group>
          );
        })}

        {/* Pre-allocated collection burst pool */}
        {Array.from({ length: BURST_POOL_SIZE }, (_, bIdx) => (
          <group
            key={`powerup-burst-${bIdx}`}
            ref={(el) => {
              burstGroupRefs.current[bIdx] = el;
            }}
            visible={false}
          >
            {BURST_DIRS.map((_, sIdx) => (
              <mesh key={sIdx} geometry={sparkGeom} material={burstMaterials[bIdx]} />
            ))}
          </group>
        ))}
      </group>
    );
  },
);
