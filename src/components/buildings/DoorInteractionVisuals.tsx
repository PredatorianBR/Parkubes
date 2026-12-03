import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { BuildingDoorInfo } from '../../utils/doors';
import { VoxelObject } from '../../types';

export interface ActiveDoorAnimation {
  door: BuildingDoorInfo;
  /** 0 = closed, 1 = fully open */
  openAmount: number;
}

interface DoorInteractionVisualsProps {
  /** Active animated door overlay (player or AI entering/exiting) */
  activeDoorAnimRef: React.MutableRefObject<ActiveDoorAnimation | null>;
  /** Currently selected exit door when player is inside a building */
  selectedExitDoorRef: React.MutableRefObject<BuildingDoorInfo | null>;
  /** Ref to currently occupied/lit building ID (updated without React re-renders) */
  litBuildingIdRef?: React.MutableRefObject<string | null>;
  /** All buildings in the map for precomputing ground-floor grawlix emission points */
  buildings?: VoxelObject[];
  /** Event pulse incremented each time homeowner voice plays, carrying its anger/volume level (0..1) */
  homeownerPulseRef?: React.MutableRefObject<{ seq: number; anger: number; doorIndex?: number }>;
}

const GRAWLIX_TEXTS = ['#&¥@!!', '@#$%!', '!?#&*', '¥@#!!', '&%$#!', '#@!*?'];
const GRAWLIX_COLORS = ['#fde047', '#fb923c', '#f87171', '#facc15', '#fbbf24', '#f472b6'];
const GRAWLIX_POOL_SIZE = 48;

interface GrawlixParticle {
  active: boolean;
  age: number;
  lifetime: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  texIdx: number;
  wobblePhase: number;
  baseScale: number;
}

interface EmissionPoint {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}

function createGrawlixTexture(text: string, color: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = '900 48px "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeText(text, canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = color;
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export const DoorInteractionVisuals: React.FC<DoorInteractionVisualsProps> = React.memo(
  ({ activeDoorAnimRef, selectedExitDoorRef, litBuildingIdRef, buildings = [], homeownerPulseRef }) => {
    const animGroupRef = useRef<THREE.Group>(null!);
    const hingeRef = useRef<THREE.Group>(null!);
    const voidMeshRef = useRef<THREE.Mesh>(null!);
    const panelMeshRef = useRef<THREE.Mesh>(null!);
    const exitGroupRef = useRef<THREE.Group>(null!);
    const exitArrowRef = useRef<THREE.Mesh>(null!);

    const spriteRefs = useRef<(THREE.Sprite | null)[]>([]);
    const lastSeenPulseSeqRef = useRef(0);
    const lastLitIdRef = useRef<string | null>(null);
    const buildingPulseIdxRef = useRef(0);
    const particlesRef = useRef<GrawlixParticle[]>(
      Array.from({ length: GRAWLIX_POOL_SIZE }, () => ({
        active: false,
        age: 0,
        lifetime: 1.1,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        texIdx: 0,
        wobblePhase: 0,
        baseScale: 1,
      })),
    );

    const grawlixMaterials = useMemo(() => {
      return GRAWLIX_TEXTS.map((txt, idx) => {
        const tex = createGrawlixTexture(txt, GRAWLIX_COLORS[idx % GRAWLIX_COLORS.length]);
        return new THREE.SpriteMaterial({
          map: tex ?? undefined,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          depthTest: false,
        });
      });
    }, []);

    useEffect(() => {
      return () => {
        for (let i = 0; i < grawlixMaterials.length; i++) {
          grawlixMaterials[i].map?.dispose();
          grawlixMaterials[i].dispose();
        }
      };
    }, [grawlixMaterials]);

    // Precompute ground-floor emission points (doors + windows) once for all buildings
    const emissionPointsByBuilding = useMemo(() => {
      const map = new Map<string, EmissionPoint[]>();
      for (let bi = 0; bi < buildings.length; bi++) {
        const b = buildings[bi];
        const pts: EmissionPoint[] = [];
        const [bx, by, bz] = b.position;

        if (b.doors) {
          for (let i = 0; i < b.doors.length; i++) {
            const d = b.doors[i];
            const rotY = d.rot[1];
            pts.push({
              x: bx + d.pos[0],
              y: Math.max(2.2, by + d.pos[1] + 0.8),
              z: bz + d.pos[2],
              nx: Math.sin(rotY),
              nz: Math.cos(rotY),
            });
          }
        }
        if (b.windows) {
          for (let i = 0; i < b.windows.length; i++) {
            const w = b.windows[i];
            const wy = by + w.pos[1];
            if (wy > 4.2) continue; // Ground floor only
            const rotY = w.rot[1];
            pts.push({
              x: bx + w.pos[0],
              y: Math.max(1.8, wy),
              z: bz + w.pos[2],
              nx: Math.sin(rotY),
              nz: Math.cos(rotY),
            });
          }
        }
        if (pts.length === 0) {
          pts.push({ x: bx, y: by + b.scale[1] * 0.5, z: bz, nx: 0, nz: 1 });
        }
        map.set(b.id, pts);
      }
      return map;
    }, [buildings]);

    useFrame((state, delta) => {
      const dt = Math.min(delta, 0.05);
      const anim = activeDoorAnimRef.current;
      if (animGroupRef.current) {
        if (anim && anim.openAmount > 0.01) {
          const { door, openAmount } = anim;
          animGroupRef.current.visible = true;
          animGroupRef.current.position.set(door.worldX, door.worldY, door.worldZ);
          animGroupRef.current.rotation.set(0, door.rotY, 0);

          const isInd = door.type === 'industrial';
          const doorW = isInd ? 3.5 : 1.7;
          const doorH = isInd ? 5.6 : 4.2;

          if (voidMeshRef.current) {
            voidMeshRef.current.scale.set(doorW, doorH, 1);
            voidMeshRef.current.position.set(0, 0, 0.14);
          }

          if (hingeRef.current && panelMeshRef.current) {
            const mat = panelMeshRef.current.material as THREE.MeshStandardMaterial;
            if (isInd) {
              // Factory shutter rolls upward anchored at the top lintel
              hingeRef.current.position.set(0, 0, 0.16);
              hingeRef.current.rotation.y = 0;
              const visibleH = Math.max(0.06, doorH * (1 - openAmount * 0.92));
              panelMeshRef.current.scale.set(doorW, visibleH, 0.14);
              panelMeshRef.current.position.set(0, (doorH - visibleH) / 2, 0);
              mat.color.set('#475569');
            } else {
              // Standard wooden door swings outward on its left hinge
              hingeRef.current.position.set(-doorW / 2, 0, 0.16);
              hingeRef.current.rotation.y = -openAmount * 1.65;
              panelMeshRef.current.scale.set(doorW, doorH, 0.14);
              panelMeshRef.current.position.set(doorW / 2, 0, 0);
              mat.color.set('#78350f');
            }
          }
        } else {
          animGroupRef.current.visible = false;
        }
      }

      const exitDoor = selectedExitDoorRef.current;
      if (exitGroupRef.current) {
        if (exitDoor) {
          const pulse = Math.sin(state.clock.elapsedTime * 7.5);
          const slide = 0.55 + (pulse * 0.5 + 0.5) * 0.45;
          exitGroupRef.current.visible = true;
          exitGroupRef.current.position.set(exitDoor.worldX, 0.11, exitDoor.worldZ);
          exitGroupRef.current.rotation.set(0, exitDoor.rotY, 0);
          if (exitArrowRef.current) {
            exitArrowRef.current.position.set(0, 0, slide);
            const s = 1.05 + pulse * 0.15;
            exitArrowRef.current.scale.set(s, s, s);
          }
        } else {
          exitGroupRef.current.visible = false;
        }
      }

      // Spawn & animate homeowner grawlix: one word per voice pulse, rotating across ground-floor doors & windows
      const activeLitId = litBuildingIdRef?.current ?? null;
      if (activeLitId !== lastLitIdRef.current) {
        lastLitIdRef.current = activeLitId;
        buildingPulseIdxRef.current = 0;
      }
      const emissionPoints = activeLitId ? emissionPointsByBuilding.get(activeLitId) : undefined;
      const particles = particlesRef.current;
      const pulse = homeownerPulseRef?.current;
      if (pulse && pulse.seq !== lastSeenPulseSeqRef.current) {
        lastSeenPulseSeqRef.current = pulse.seq;
        if (emissionPoints && emissionPoints.length > 0) {
          const anger = Math.max(0, Math.min(1, pulse.anger));
          const speedBoost = 0.8 + anger * 0.75;
          // Grows clearly with voice volume/anger: 0.55x when soft -> 1.7x when loud/furious
          const wordScale = 0.55 + anger * 1.15;
          const sharedTexIdx = Math.floor(Math.random() * grawlixMaterials.length);
          const slot = particles.find((p) => !p.active);
          if (slot) {
            const startIdx = Math.max(0, pulse.doorIndex ?? 0);
            const count = buildingPulseIdxRef.current;
            const offset = count < 3 ? 0 : count - 2;
            const ep = emissionPoints[(startIdx + offset) % emissionPoints.length];
            buildingPulseIdxRef.current = count + 1;
            slot.active = true;
            slot.age = 0;
            slot.lifetime = 0.95;
            slot.x = ep.x + ep.nx * 0.55;
            slot.y = ep.y;
            slot.z = ep.z + ep.nz * 0.55;
            slot.vx = ep.nx * 1.45 * speedBoost;
            slot.vy = 1.65 * speedBoost;
            slot.vz = ep.nz * 1.45 * speedBoost;
            slot.texIdx = sharedTexIdx;
            slot.wobblePhase = 0;
            slot.baseScale = wordScale;
          }
        }
      }

      for (let i = 0; i < GRAWLIX_POOL_SIZE; i++) {
        const p = particles[i];
        const sprite = spriteRefs.current[i];
        if (!sprite) continue;
        if (!p.active) {
          sprite.visible = false;
          continue;
        }
        p.age += dt;
        if (p.age < 0) {
          sprite.visible = false;
          continue;
        }
        if (p.age >= p.lifetime) {
          p.active = false;
          sprite.visible = false;
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vx *= 0.95;
        p.vz *= 0.95;

        const progress = p.age / p.lifetime;
        const popScale =
          (progress < 0.18 ? progress / 0.18 : 1.0 + Math.sin(progress * Math.PI) * 0.15) *
          p.baseScale;
        const fade = progress < 0.7 ? 1.0 : Math.max(0, 1 - (progress - 0.7) / 0.3);
        const wobble = Math.sin(p.age * 16 + p.wobblePhase) * 0.14;

        sprite.visible = true;
        sprite.position.set(p.x + wobble, p.y, p.z);
        sprite.scale.set(2.3 * popScale, 0.86 * popScale, 1);

        const mat = sprite.material as THREE.SpriteMaterial;
        const targetTex = grawlixMaterials[p.texIdx]?.map ?? null;
        if (mat.map !== targetTex) {
          mat.map = targetTex;
          mat.needsUpdate = true;
        }
        mat.opacity = fade;
      }
    });

    return (
      <>
        {/* Swinging door overlay + lit interior threshold */}
        <group ref={animGroupRef} visible={false}>
          <mesh ref={voidMeshRef}>
            <planeGeometry args={[1, 1]} />
            <meshBasicMaterial color="#fef08a" side={THREE.DoubleSide} />
          </mesh>
          <group ref={hingeRef}>
            <mesh ref={panelMeshRef} castShadow>
              <boxGeometry args={[1, 1, 1]} />
              <meshStandardMaterial color="#78350f" roughness={0.75} />
            </mesh>
          </group>
        </group>

        {/* Animated ground-level outward arrow on the selected exit door while player is indoors */}
        <group ref={exitGroupRef} visible={false}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[1.9, 0.38]} />
            <meshBasicMaterial
              color="#fde047"
              transparent
              opacity={0.95}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh ref={exitArrowRef} position={[0, 0, 0.55]} rotation={[-Math.PI / 2, 0, -Math.PI / 2]}>
            <circleGeometry args={[0.42, 3]} />
            <meshBasicMaterial
              color="#fde047"
              transparent
              opacity={0.98}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
        </group>

        {/* Homeowner angry grawlix sprites bursting from windows and doors */}
        {Array.from({ length: GRAWLIX_POOL_SIZE }, (_, idx) => (
          <sprite
            key={`grawlix-${idx}`}
            ref={(el) => {
              spriteRefs.current[idx] = el;
            }}
            visible={false}
            renderOrder={20}
          >
            <spriteMaterial transparent opacity={0} depthWrite={false} depthTest={false} />
          </sprite>
        ))}
      </>
    );
  },
);
