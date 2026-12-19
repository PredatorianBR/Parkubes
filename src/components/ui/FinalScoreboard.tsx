import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GameMode, MatchState } from '../../types';
import { BASE_MAX_ROUNDS, MatchWinner, determineMatchWinner } from '../../utils/matchResult';
import { computeMatchMedals, createEmptyMatchPlayerStats } from '../../utils/medals';
import { AI_PALETTE, clampAiCount, rankParticipantsByScore } from '../../utils/aiSquad';
import { soundEffects } from '../../utils/soundEffects';
import { readWindowViewport } from '../../utils/viewport';
import { useViewport } from '../../hooks/useViewport';

interface FinalScoreboardProps {
  mode: GameMode;
  match: MatchState;
  aiCount?: number;
  aiColors?: string[];
  playAgain: () => void;
  resetToMenu: () => void;
  onOpenFullReplay?: (roundNumber?: number) => void;
}

const CONFETTI_COLORS = [
  '#fbbf24', // gold
  '#38bdf8', // sky blue
  '#f43f5e', // rose red
  '#4ade80', // emerald green
  '#c084fc', // violet
  '#fb923c', // orange
  '#facc15', // bright yellow
  '#ffffff', // sparkle white
];

const PLAYER_COLOR = '#3b82f6';
const AI_COLOR = '#ef4444';

/**
 * Responsive perspective camera framing the celebrating voxel character(s)
 * big and centered across portrait mobile, compact landscape split, and widescreen desktop.
 */
const ResponsiveVictoryCamera: React.FC<{ characterCount: number }> = ({ characterCount }) => {
  const { camera, size } = useThree();

  useFrame((state) => {
    const aspect = size.width / Math.max(1, size.height);
    const t = state.clock.elapsedTime;

    const isWideGroup = characterCount >= 3;
    const isPair = characterCount === 2;
    const baseDist = isWideGroup ? 10.6 + (characterCount - 2) * 1.45 : isPair ? 11.4 : 9.2;
    const portraitBoost =
      aspect < 0.85 ? (0.85 - aspect) * (isWideGroup ? 11.5 : isPair ? 9.5 : 5.2) : 0;
    const wideAdjust =
      aspect > 1.65 ? Math.min(2.4, (aspect - 1.65) * 1.2) : aspect > 1.4 ? -0.45 : 0;
    const targetZ = baseDist + portraitBoost + wideAdjust;

    camera.position.x = Math.sin(t * 0.65) * 0.35;
    camera.position.y = 3.05 + Math.sin(t * 0.9) * 0.12;
    camera.position.z = targetZ;
    camera.lookAt(0, 2.55, 0);
  });

  return null;
};

/**
 * Authentic Parkubes voxel character performing an energetic jumping,
 * spinning, squash-and-stretch victory celebration with a golden voxel crown.
 */
const CelebratingVoxelCharacter: React.FC<{
  color: string;
  positionX?: number;
  phaseOffset?: number;
  showCrown?: boolean;
  facingAngle?: number;
}> = ({ color, positionX = 0, phaseOffset = 0, showCrown = true, facingAngle = 0 }) => {
  const rootRef = useRef<THREE.Group>(null!);
  const headRef = useRef<THREE.Mesh>(null!);
  const bodyRef = useRef<THREE.Mesh>(null!);
  const eyesRef = useRef<THREE.Group>(null!);
  const crownRef = useRef<THREE.Group>(null!);
  const shadowRef = useRef<THREE.Mesh>(null!);
  const shockRingRef = useRef<THREE.Mesh>(null!);

  const bodyColor = useMemo(() => new THREE.Color(color).multiplyScalar(0.8).getStyle(), [color]);
  const gemColor = color === PLAYER_COLOR ? '#38bdf8' : '#fb7185';
  const prevCycleRef = useRef(-1);
  const landRingTimerRef = useRef(1);

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.elapsedTime + phaseOffset;

    // 0.96s joyful celebration jump cycle with 3 alternating tricks
    const CYCLE_DUR = 0.96;
    const cycleIdx = Math.floor(t / CYCLE_DUR);
    const p = (t % CYCLE_DUR) / CYCLE_DUR;
    const trick = ((cycleIdx % 3) + 3) % 3;

    if (prevCycleRef.current !== -1 && prevCycleRef.current !== cycleIdx) {
      landRingTimerRef.current = 0;
    }
    prevCycleRef.current = cycleIdx;
    landRingTimerRef.current = Math.min(1, landRingTimerRef.current + dt * 2.4);

    let jumpY = 0;
    let scaleY = 1;
    let scaleXZ = 1;
    let spinY = 0;
    let tiltZ = 0;
    let tiltX = 0;
    let headBob = 0;
    let crownLag = 0;

    if (trick === 2) {
      // Trick 2: Double rapid hype hops with happy side shimmy
      const subP = (p * 2) % 1;
      const hopSign = p < 0.5 ? 1 : -1;
      if (subP < 0.16) {
        const c = subP / 0.16;
        scaleY = 1 - Math.sin(c * Math.PI) * 0.22;
        scaleXZ = 1 + Math.sin(c * Math.PI) * 0.18;
      } else if (subP < 0.86) {
        const air = (subP - 0.16) / 0.7;
        const arc = Math.sin(air * Math.PI);
        jumpY = arc * 1.45;
        scaleY = 1 + Math.sin(air * Math.PI * 2) * 0.12;
        scaleXZ = 1 / Math.sqrt(Math.max(0.65, scaleY));
        tiltZ = hopSign * arc * 0.22;
        spinY = hopSign * arc * 0.4;
        headBob = arc * 0.18;
        crownLag = Math.max(0, (air - 0.35) * 0.45);
      } else {
        const l = (subP - 0.86) / 0.14;
        scaleY = 1 - Math.sin(l * Math.PI) * 0.2;
        scaleXZ = 1 + Math.sin(l * Math.PI) * 0.16;
      }
    } else {
      // Trick 0 (360° victory spin jump) & Trick 1 (big joyful leap with celebratory wobble)
      if (p < 0.16) {
        // Elastic crouch anticipation
        const c = p / 0.16;
        const ease = Math.sin(c * Math.PI);
        scaleY = 1 - ease * 0.28;
        scaleXZ = 1 + ease * 0.22;
        tiltX = ease * 0.12;
      } else if (p < 0.84) {
        // High elastic celebratory leap
        const air = (p - 0.16) / 0.68;
        const arc = Math.sin(air * Math.PI);
        jumpY = arc * (trick === 0 ? 2.15 : 1.95);
        // Stretch at takeoff & landing, plump slightly at apex
        const stretch = Math.cos(air * Math.PI * 2) * 0.18;
        scaleY = 1 + stretch;
        scaleXZ = 1 / Math.sqrt(Math.max(0.7, scaleY));

        if (trick === 0) {
          // Smooth eased 360° celebratory spin in mid-air
          const smoothAir = air * air * (3 - 2 * air);
          spinY = smoothAir * Math.PI * 2;
          tiltX = -arc * 0.14;
        } else {
          // Proud side-to-side joy wiggle
          tiltZ = Math.sin(air * Math.PI * 3) * 0.22 * arc;
          spinY = Math.sin(air * Math.PI * 2) * 0.35;
          tiltX = -arc * 0.1;
        }
        headBob = arc * 0.22;
        crownLag = Math.sin(Math.max(0, air - 0.15) * Math.PI) * 0.38;
      } else {
        // Juicy cushion landing squash
        const l = (p - 0.84) / 0.16;
        const ease = Math.sin(l * Math.PI);
        scaleY = 1 - ease * 0.26;
        scaleXZ = 1 + ease * 0.22;
        tiltX = ease * 0.08;
      }
    }

    if (rootRef.current) {
      rootRef.current.position.set(positionX, jumpY, 0);
      rootRef.current.scale.set(scaleXZ, scaleY, scaleXZ);
      rootRef.current.rotation.set(tiltX, facingAngle + spinY, tiltZ);
    }

    const happyNod = Math.sin(t * 7.5) * 0.07;
    if (headRef.current) {
      headRef.current.position.y = 3.2 + headBob * 0.35;
      headRef.current.rotation.x = -0.06 + happyNod;
      headRef.current.rotation.z = Math.sin(t * 5.2) * 0.08;
    }

    if (eyesRef.current) {
      eyesRef.current.position.y = 3.2 + headBob * 0.35;
      eyesRef.current.rotation.x = -0.06 + happyNod;
      eyesRef.current.rotation.z = Math.sin(t * 5.2) * 0.08;
      // Happy periodic blink + excited eye widen near jump apex
      const blinkCycle = t % 3.1;
      const isBlinking = blinkCycle > 2.95;
      const eyeYScale = isBlinking ? 0.15 : 1.0 + Math.min(0.18, jumpY * 0.09);
      eyesRef.current.scale.set(1, eyeYScale, 1);
    }

    if (bodyRef.current) {
      bodyRef.current.position.y = 1.2;
    }

    if (crownRef.current) {
      crownRef.current.position.y = 4.28 + headBob * 0.45 + crownLag;
      crownRef.current.rotation.y = Math.sin(t * 2.4) * 0.22;
      crownRef.current.rotation.z = Math.sin(t * 5.2) * 0.12;
    }

    if (shadowRef.current) {
      const s = Math.max(0.42, 1.05 - jumpY * 0.24);
      shadowRef.current.scale.set(s, s, 1);
      const mat = shadowRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0.14, 0.52 - jumpY * 0.15);
    }

    if (shockRingRef.current) {
      const rp = landRingTimerRef.current;
      const ringScale = 0.7 + rp * 1.9;
      shockRingRef.current.scale.set(ringScale, ringScale, 1);
      const mat = shockRingRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = rp < 1 ? (1 - rp) * (1 - rp) * 0.65 : 0;
    }
  });

  return (
    <group>
      {/* Dynamic ground shadow disc */}
      <mesh ref={shadowRef} position={[positionX, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[1.15, 28]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.5} depthWrite={false} />
      </mesh>

      {/* Joyful golden landing sparkle ring */}
      <mesh ref={shockRingRef} position={[positionX, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.85, 1.08, 32]} />
        <meshBasicMaterial color="#fde047" transparent opacity={0} depthWrite={false} />
      </mesh>

      <group ref={rootRef} position={[positionX, 0, 0]}>
        {/* Golden Voxel Crown */}
        {showCrown && (
          <group ref={crownRef} position={[0, 4.28, 0]}>
            {/* Crown Base Band */}
            <mesh position={[0, 0, 0]} castShadow>
              <boxGeometry args={[1.02, 0.24, 1.02]} />
              <meshStandardMaterial color="#f59e0b" roughness={0.22} metalness={0.78} />
            </mesh>
            {/* 4 Corner Crown Spikes */}
            <mesh position={[-0.36, 0.24, 0.36]} castShadow>
              <boxGeometry args={[0.24, 0.28, 0.24]} />
              <meshStandardMaterial color="#fbbf24" roughness={0.2} metalness={0.82} />
            </mesh>
            <mesh position={[0.36, 0.24, 0.36]} castShadow>
              <boxGeometry args={[0.24, 0.28, 0.24]} />
              <meshStandardMaterial color="#fbbf24" roughness={0.2} metalness={0.82} />
            </mesh>
            <mesh position={[-0.36, 0.24, -0.36]} castShadow>
              <boxGeometry args={[0.24, 0.28, 0.24]} />
              <meshStandardMaterial color="#fbbf24" roughness={0.2} metalness={0.82} />
            </mesh>
            <mesh position={[0.36, 0.24, -0.36]} castShadow>
              <boxGeometry args={[0.24, 0.28, 0.24]} />
              <meshStandardMaterial color="#fbbf24" roughness={0.2} metalness={0.82} />
            </mesh>
            {/* Tall Front Center Crown Peak */}
            <mesh position={[0, 0.3, 0.38]} castShadow>
              <boxGeometry args={[0.26, 0.38, 0.24]} />
              <meshStandardMaterial color="#fde047" roughness={0.18} metalness={0.85} />
            </mesh>
            {/* Front Center Gem */}
            <mesh position={[0, 0.05, 0.53]}>
              <boxGeometry args={[0.22, 0.22, 0.06]} />
              <meshStandardMaterial
                color={gemColor}
                emissive={gemColor}
                emissiveIntensity={0.45}
                roughness={0.15}
                metalness={0.3}
              />
            </mesh>
          </group>
        )}

        {/* Canonical Parkubes Head */}
        <mesh ref={headRef} position={[0, 3.2, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 1.6, 1.4]} />
          <meshStandardMaterial color={color} roughness={0.38} metalness={0.08} />
        </mesh>

        {/* Canonical Parkubes Body + Vest + Chevron + Belt + Buckle */}
        <mesh ref={bodyRef} position={[0, 1.2, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.4, 2.4, 1.4]} />
          <meshStandardMaterial color={bodyColor} roughness={0.45} metalness={0.05} />

          {/* Front Chest Plate / Vest Detail */}
          <mesh position={[0, 0.48, 0.71]} castShadow>
            <boxGeometry args={[0.85, 0.9, 0.06]} />
            <meshStandardMaterial color={color} roughness={0.35} metalness={0.12} />
          </mesh>

          {/* Front Forward Chevron / Directional Badge */}
          <mesh position={[0, 0.58, 0.75]} rotation={[0, 0, Math.PI / 4]}>
            <boxGeometry args={[0.3, 0.3, 0.05]} />
            <meshStandardMaterial color="#ffffff" roughness={0.2} metalness={0.35} />
          </mesh>

          {/* Full Perimeter Waist Belt */}
          <mesh position={[0, -0.15, 0]} castShadow>
            <boxGeometry args={[1.44, 0.3, 1.44]} />
            <meshStandardMaterial color="#1e293b" roughness={0.5} />
          </mesh>

          {/* Front Belt Buckle Plate */}
          <mesh position={[0, -0.15, 0.73]}>
            <boxGeometry args={[0.48, 0.36, 0.05]} />
            <meshStandardMaterial color="#f59e0b" roughness={0.22} metalness={0.75} />
          </mesh>

          {/* Front Belt Buckle Core */}
          <mesh position={[0, -0.15, 0.76]}>
            <boxGeometry args={[0.22, 0.18, 0.04]} />
            <meshStandardMaterial color="#0f172a" />
          </mesh>
        </mesh>

        {/* Canonical Parkubes Eyes & Pupils with Joyful Sparkle */}
        <group ref={eyesRef} position={[0, 3.2, 0]}>
          {/* Right Eye */}
          <mesh position={[0.36, 0, 0.72]}>
            <boxGeometry args={[0.32, 0.32, 0.06]} />
            <meshStandardMaterial color="#ffffff" roughness={0.15} />
            <mesh position={[0, 0.02, 0.04]}>
              <boxGeometry args={[0.15, 0.15, 0.02]} />
              <meshStandardMaterial color="#090d16" roughness={0.2} />
            </mesh>
            {/* Tiny eye shine */}
            <mesh position={[0.05, 0.07, 0.055]}>
              <boxGeometry args={[0.055, 0.055, 0.015]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
          </mesh>

          {/* Left Eye */}
          <mesh position={[-0.36, 0, 0.72]}>
            <boxGeometry args={[0.32, 0.32, 0.06]} />
            <meshStandardMaterial color="#ffffff" roughness={0.15} />
            <mesh position={[0, 0.02, 0.04]}>
              <boxGeometry args={[0.15, 0.15, 0.02]} />
              <meshStandardMaterial color="#090d16" roughness={0.2} />
            </mesh>
            {/* Tiny eye shine */}
            <mesh position={[0.05, 0.07, 0.055]}>
              <boxGeometry args={[0.055, 0.055, 0.015]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
          </mesh>
        </group>
      </group>
    </group>
  );
};

/**
 * Festive voxel podium with glowing accent ring beneath the celebrating character(s).
 */
const CelebrationPedestal: React.FC<{ winner: MatchWinner; squadCount: number }> = ({
  winner,
  squadCount,
}) => {
  const glowRingRef = useRef<THREE.Mesh>(null!);
  const radius =
    squadCount >= 4 ? 4.35 : squadCount === 3 ? 3.85 : squadCount === 2 ? 3.5 : 2.35;
  const accentColor = winner === 'player' ? '#38bdf8' : winner === 'ai' ? '#fb7185' : '#fbbf24';

  useFrame((state) => {
    if (glowRingRef.current) {
      const mat = glowRingRef.current.material as THREE.MeshStandardMaterial;
      mat.emissiveIntensity = 0.75 + Math.sin(state.clock.elapsedTime * 3.5) * 0.25;
    }
  });

  return (
    <group position={[0, -0.32, 0]}>
      {/* Main Tier */}
      <mesh position={[0, 0, 0]} receiveShadow>
        <cylinderGeometry args={[radius, radius + 0.32, 0.64, 8]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.35} />
      </mesh>
      {/* Top Rim Plate */}
      <mesh position={[0, 0.31, 0]} receiveShadow>
        <cylinderGeometry args={[radius - 0.1, radius, 0.06, 8]} />
        <meshStandardMaterial color="#334155" roughness={0.4} metalness={0.45} />
      </mesh>
      {/* Glowing Neon Ring */}
      <mesh ref={glowRingRef} position={[0, 0.29, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[radius - 0.04, 0.065, 10, 8]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={0.85}
          roughness={0.2}
        />
      </mesh>
    </group>
  );
};

/**
 * 140 zero-GC instanced 3D voxel confetti ribbons bursting upward and fluttering around the character.
 */
const Confetti3D: React.FC = () => {
  const COUNT = 140;
  const meshRef = useRef<THREE.InstancedMesh>(null!);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  const particles = useMemo(() => {
    const px = new Float32Array(COUNT);
    const py = new Float32Array(COUNT);
    const pz = new Float32Array(COUNT);
    const vx = new Float32Array(COUNT);
    const vy = new Float32Array(COUNT);
    const vz = new Float32Array(COUNT);
    const rx = new Float32Array(COUNT);
    const ry = new Float32Array(COUNT);
    const rz = new Float32Array(COUNT);
    const vrx = new Float32Array(COUNT);
    const vry = new Float32Array(COUNT);
    const vrz = new Float32Array(COUNT);
    const flutterPhase = new Float32Array(COUNT);
    const scale = new Float32Array(COUNT);

    for (let i = 0; i < COUNT; i++) {
      // Half burst upward from podium sides at t=0, half rain gently from above
      const isBurst = i < COUNT * 0.6;
      if (isBurst) {
        const side = i % 2 === 0 ? -1 : 1;
        px[i] = side * (1.2 + Math.random() * 1.4);
        py[i] = 0.2 + Math.random() * 1.2;
        pz[i] = (Math.random() - 0.5) * 2.2;
        vx[i] = side * (0.8 + Math.random() * 3.4) + (Math.random() - 0.5) * 1.8;
        vy[i] = 5.5 + Math.random() * 6.5;
        vz[i] = (Math.random() - 0.5) * 4.0;
      } else {
        px[i] = (Math.random() - 0.5) * 11.5;
        py[i] = 2.5 + Math.random() * 7.5;
        pz[i] = (Math.random() - 0.5) * 5.0;
        vx[i] = (Math.random() - 0.5) * 0.8;
        vy[i] = -0.6 - Math.random() * 1.4;
        vz[i] = (Math.random() - 0.5) * 0.6;
      }
      rx[i] = Math.random() * Math.PI * 2;
      ry[i] = Math.random() * Math.PI * 2;
      rz[i] = Math.random() * Math.PI * 2;
      vrx[i] = (Math.random() - 0.5) * 9.0;
      vry[i] = (Math.random() - 0.5) * 9.0;
      vrz[i] = (Math.random() - 0.5) * 7.0;
      flutterPhase[i] = Math.random() * Math.PI * 2;
      scale[i] = 0.75 + Math.random() * 0.75;
    }

    return { px, py, pz, vx, vy, vz, rx, ry, rz, vrx, vry, vrz, flutterPhase, scale };
  }, []);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const c = new THREE.Color();
    for (let i = 0; i < COUNT; i++) {
      c.set(CONFETTI_COLORS[i % CONFETTI_COLORS.length]);
      mesh.setColorAt(i, c);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, []);

  useFrame((state, rawDelta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dt = Math.min(rawDelta, 0.05);
    const t = state.clock.elapsedTime;
    const { px, py, pz, vx, vy, vz, rx, ry, rz, vrx, vry, vrz, flutterPhase, scale } = particles;

    for (let i = 0; i < COUNT; i++) {
      // Gravity with gentle terminal flutter drag
      vy[i] -= 7.2 * dt;
      if (vy[i] < -2.2) vy[i] = -2.2;
      vx[i] *= Math.max(0, 1 - dt * 1.35);
      vz[i] *= Math.max(0, 1 - dt * 1.35);

      const flutterX = Math.sin(t * 3.4 + flutterPhase[i]) * 1.15;
      const flutterZ = Math.cos(t * 2.7 + flutterPhase[i]) * 0.75;

      px[i] += (vx[i] + flutterX) * dt;
      py[i] += vy[i] * dt;
      pz[i] += (vz[i] + flutterZ) * dt;

      rx[i] += vrx[i] * dt;
      ry[i] += vry[i] * dt;
      rz[i] += vrz[i] * dt;

      // Recycle smoothly at top once below stage
      if (py[i] < -1.4) {
        if (i % 5 === 0) {
          // Periodic side popper re-burst
          const side = i % 2 === 0 ? -1 : 1;
          px[i] = side * (1.8 + Math.random() * 1.2);
          py[i] = 0.0;
          pz[i] = (Math.random() - 0.5) * 2.2;
          vx[i] = side * (0.6 + Math.random() * 2.4);
          vy[i] = 6.2 + Math.random() * 4.5;
          vz[i] = (Math.random() - 0.5) * 2.5;
        } else {
          px[i] = (Math.random() - 0.5) * 11.5;
          py[i] = 7.8 + Math.random() * 2.2;
          pz[i] = (Math.random() - 0.5) * 4.8;
          vx[i] = (Math.random() - 0.5) * 0.6;
          vy[i] = -0.4 - Math.random() * 1.2;
          vz[i] = (Math.random() - 0.5) * 0.5;
        }
      }

      dummy.position.set(px[i], py[i], pz[i]);
      dummy.rotation.set(rx[i], ry[i], rz[i]);
      dummy.scale.set(scale[i], scale[i], scale[i]);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, COUNT]} frustumCulled={false}>
      <boxGeometry args={[0.26, 0.035, 0.15]} />
      <meshStandardMaterial roughness={0.35} metalness={0.2} />
    </instancedMesh>
  );
};

/**
 * Full-screen crisp 2D confetti cannon & festive rain overlay across the entire viewport.
 */
const ForegroundConfettiCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    interface ConfettiPiece {
      x: number;
      y: number;
      vx: number;
      vy: number;
      w: number;
      h: number;
      rot: number;
      vRot: number;
      tiltPhase: number;
      tiltSpeed: number;
      color: string;
      isCircle: boolean;
    }

    const pieces: ConfettiPiece[] = [];
    let width = window.innerWidth;
    let height = window.innerHeight;
    let settleRaf = 0;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const resize = () => {
      const vp = readWindowViewport();
      width = vp.width;
      height = vp.height;
      const dpr = Math.min(vp.dpr || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (let i = 0; i < pieces.length; i++) {
        if (pieces[i].x > width) pieces[i].x = width * Math.random();
        if (pieces[i].y > height + 24) pieces[i].y = -18 - Math.random() * 40;
      }
    };

    const handleSettledResize = () => {
      resize();
      if (settleRaf) cancelAnimationFrame(settleRaf);
      if (settleTimer !== null) clearTimeout(settleTimer);
      settleRaf = requestAnimationFrame(() => {
        settleRaf = 0;
        resize();
      });
      settleTimer = setTimeout(() => {
        settleTimer = null;
        resize();
      }, 150);
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('orientationchange', handleSettledResize);
    document.addEventListener('fullscreenchange', handleSettledResize);
    document.addEventListener('webkitfullscreenchange', handleSettledResize);
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener('resize', resize);
    }

    const spawnCannonBurst = (count: number) => {
      for (let i = 0; i < count; i++) {
        const fromLeft = i % 2 === 0;
        const speed = 380 + Math.random() * 520;
        const spread = fromLeft
          ? -Math.PI * (0.2 + Math.random() * 0.28)
          : -Math.PI * (0.52 + Math.random() * 0.28);
        pieces.push({
          x: fromLeft
            ? width * (0.04 + Math.random() * 0.14)
            : width * (0.82 + Math.random() * 0.14),
          y: height * (0.85 + Math.random() * 0.14),
          vx: Math.cos(spread) * speed,
          vy: Math.sin(spread) * speed,
          w: 7 + Math.random() * 7,
          h: 4 + Math.random() * 5,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 9,
          tiltPhase: Math.random() * Math.PI * 2,
          tiltSpeed: 4 + Math.random() * 6,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          isCircle: i % 7 === 0,
        });
      }
    };

    // Immediate opening twin-cannon blast + gentle ambient pieces
    spawnCannonBurst(84);
    for (let i = 0; i < 36; i++) {
      pieces.push({
        x: Math.random() * width,
        y: -Math.random() * height * 0.6,
        vx: (Math.random() - 0.5) * 40,
        vy: 55 + Math.random() * 95,
        w: 7 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 6,
        tiltPhase: Math.random() * Math.PI * 2,
        tiltSpeed: 3 + Math.random() * 5,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        isCircle: i % 6 === 0,
      });
    }

    let rafId = 0;
    let lastTime = performance.now();
    let burstTimer = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      burstTimer += dt;

      if (burstTimer >= 3.4) {
        burstTimer = 0;
        // Re-launch a festive burst by recycling oldest off-top/bottom pieces or keeping capped count
        if (pieces.length < 150) {
          spawnCannonBurst(34);
        } else {
          for (let i = 0; i < 34; i++) {
            const p = pieces[i];
            const fromLeft = i % 2 === 0;
            const speed = 360 + Math.random() * 480;
            const spread = fromLeft
              ? -Math.PI * (0.2 + Math.random() * 0.28)
              : -Math.PI * (0.52 + Math.random() * 0.28);
            p.x = fromLeft ? width * 0.08 : width * 0.92;
            p.y = height * 0.94;
            p.vx = Math.cos(spread) * speed;
            p.vy = Math.sin(spread) * speed;
          }
        }
      }

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        p.vy += 520 * dt;
        if (p.vy > 195) p.vy = 195;
        p.vx *= Math.max(0, 1 - dt * 1.4);

        p.tiltPhase += p.tiltSpeed * dt;
        p.rot += p.vRot * dt;
        p.x += (p.vx + Math.sin(p.tiltPhase) * 42) * dt;
        p.y += p.vy * dt;

        if (p.y > height + 24) {
          p.x = Math.random() * width;
          p.y = -18 - Math.random() * 60;
          p.vx = (Math.random() - 0.5) * 45;
          p.vy = 60 + Math.random() * 90;
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.max(0.22, Math.abs(Math.cos(p.tiltPhase))));
        ctx.fillStyle = p.color;
        if (p.isCircle) {
          ctx.beginPath();
          ctx.arc(0, 0, p.w * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      if (settleRaf) cancelAnimationFrame(settleRaf);
      if (settleTimer !== null) clearTimeout(settleTimer);
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', handleSettledResize);
      document.removeEventListener('fullscreenchange', handleSettledResize);
      document.removeEventListener('webkitfullscreenchange', handleSettledResize);
      if (vv) {
        vv.removeEventListener('resize', resize);
      }
    };
  }, []);

  return (
    <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none z-30" aria-hidden="true" />
  );
};

export const FinalScoreboard: React.FC<FinalScoreboardProps> = React.memo(
  ({ mode, match, aiCount = 1, aiColors, playAgain, resetToMenu, onOpenFullReplay }) => {
    const viewport = useViewport();
    const isCompactLandscape = viewport.isCompactLandscape;
    const isShortPortrait = !isCompactLandscape && viewport.height < 640;
    const isCompactUi = isCompactLandscape || isShortPortrait || viewport.isNarrow;

    const safeAiCount = clampAiCount(aiCount);
    const resolvedAiColors = useMemo(() => {
      const src = aiColors && aiColors.length > 0 ? aiColors : AI_PALETTE;
      return Array.from({ length: safeAiCount }, (_, i) => src[i] ?? AI_PALETTE[i] ?? AI_COLOR);
    }, [aiColors, safeAiCount]);
    const aiLabel = safeAiCount > 1 ? `IAs (×${safeAiCount})` : 'IA';

    const isHideAndSeek = mode === GameMode.HIDE_AND_SEEK;
    const multiAiRanking = useMemo(
      () =>
        isHideAndSeek && match.participantScores
          ? rankParticipantsByScore(match.participantScores, safeAiCount)
          : null,
      [isHideAndSeek, match.participantScores, safeAiCount],
    );

    const winner: MatchWinner = useMemo(() => {
      if (multiAiRanking && multiAiRanking.length >= 2) {
        const top = multiAiRanking[0];
        const runnerUp = multiAiRanking[1];
        if (top.score === runnerUp.score) {
          const tiedPlayers = multiAiRanking.filter((e) => e.score === top.score);
          if (tiedPlayers.some((e) => e.id === 'player')) return 'tie';
          return 'ai';
        }
        return top.id === 'player' ? 'player' : 'ai';
      }
      return determineMatchWinner(match.scorePlayer, match.scoreAI, mode);
    }, [multiAiRanking, match.scorePlayer, match.scoreAI, mode]);
    const roundWinners = match.roundWinners ?? [];
    const medals = useMemo(
      () => computeMatchMedals(match.playerStats ?? createEmptyMatchPlayerStats(), winner, mode),
      [match.playerStats, winner, mode],
    );

    const podiumCharacters = useMemo(() => {
      if (winner === 'player') {
        return [{ color: PLAYER_COLOR, x: 0, phase: 0, facing: 0, showCrown: true }];
      }
      if (winner === 'ai') {
        if (safeAiCount === 1) {
          return [{ color: resolvedAiColors[0] ?? AI_COLOR, x: 0, phase: 0, facing: 0, showCrown: true }];
        }
        const spacing = safeAiCount >= 4 ? 1.9 : safeAiCount === 3 ? 2.15 : 2.6;
        const startX = -((safeAiCount - 1) * spacing) / 2;
        return resolvedAiColors.map((color, idx) => ({
          color,
          x: startX + idx * spacing,
          phase: idx * 0.28,
          facing: -(startX + idx * spacing) * 0.08,
          showCrown: idx === Math.floor((safeAiCount - 1) / 2) || safeAiCount === 2,
        }));
      }
      return [
        { color: PLAYER_COLOR, x: -1.65, phase: 0, facing: 0.22, showCrown: true },
        { color: resolvedAiColors[0] ?? AI_COLOR, x: 1.65, phase: 0.48, facing: -0.22, showCrown: true },
      ];
    }, [winner, safeAiCount, resolvedAiColors]);

    const medalsStrip = (
      <div
        className={`${
          isCompactUi ? 'mt-2 pt-1.5' : 'mt-2.5 pt-2'
        } border-t-2 border-[#0a1222]/80 flex flex-col items-center gap-1`}
      >
        <div className="pixel-font text-[10px] text-[#ffd84d]/90 tracking-wider">🏅 MEDALHAS</div>
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {medals.map((medal, idx) =>
            isCompactUi ? (
              <div
                key={medal.id}
                title={medal.subtitle}
                style={{ animationDelay: `${idx * 90}ms` }}
                className={`game-stagger-in bg-gradient-to-br ${medal.accent} border rounded-lg px-2 py-0.5 flex items-center gap-1 shadow-sm`}
              >
                <span className="text-xs leading-none">{medal.emoji}</span>
                <span className="pixel-font text-[10px] leading-tight">{medal.title}</span>
              </div>
            ) : (
              <div
                key={medal.id}
                style={{ animationDelay: `${idx * 90}ms` }}
                className={`game-stagger-in bg-gradient-to-br ${medal.accent} border rounded-lg px-2.5 py-1 flex items-center gap-1.5 shadow-sm text-left`}
              >
                <span className="text-base leading-none">{medal.emoji}</span>
                <div className="flex flex-col leading-tight">
                  <span className="pixel-font text-[11px]">{medal.title}</span>
                  <span className="text-[10px] opacity-85">{medal.subtitle}</span>
                </div>
              </div>
            ),
          )}
        </div>
      </div>
    );

    useEffect(() => {
      soundEffects.playVictoryFanfare({ winner });
    }, [winner]);

    const theme = useMemo(() => {
      if (winner === 'player') {
        return {
          badge: isHideAndSeek ? '🏆 CAMPEÃO DA PARTIDA' : '🏆 PARKOUR COMPLETADO',
          badgeClass: 'bg-blue-500/25 border-blue-400/60 text-blue-200',
          title: 'VOCÊ VENCEU!',
          titleClass: 'text-yellow-300',
          bgStyle:
            'radial-gradient(circle at 50% 48%, rgba(59, 130, 246, 0.34) 0%, rgba(15, 23, 42, 0.92) 55%, rgba(2, 6, 23, 0.97) 100%)',
          haloColor: 'rgba(250, 204, 21, 0.24)',
          rimLight: '#38bdf8',
        };
      }
      if (winner === 'ai') {
        return {
          badge: safeAiCount > 1 ? '🤖 VITÓRIA DAS IAS' : '🤖 VITÓRIA DA IA',
          badgeClass: 'bg-red-500/25 border-red-400/60 text-red-200',
          title: safeAiCount > 1 ? 'AS IAS VENCERAM!' : 'A IA VENCEU!',
          titleClass: 'text-red-400',
          bgStyle:
            'radial-gradient(circle at 50% 48%, rgba(239, 68, 68, 0.34) 0%, rgba(24, 10, 16, 0.92) 55%, rgba(9, 4, 8, 0.97) 100%)',
          haloColor: 'rgba(248, 113, 113, 0.24)',
          rimLight: '#fb7185',
        };
      }
      return {
        badge: '🤝 EMPATE ÉPICO',
        badgeClass: 'bg-amber-500/25 border-amber-400/60 text-amber-200',
        title: 'EMPATE!',
        titleClass: 'text-amber-300',
        bgStyle:
          'radial-gradient(circle at 50% 48%, rgba(245, 158, 11, 0.3) 0%, rgba(17, 24, 39, 0.92) 55%, rgba(3, 7, 18, 0.97) 100%)',
        haloColor: 'rgba(251, 191, 36, 0.24)',
        rimLight: '#fbbf24',
      };
    }, [winner, isHideAndSeek, safeAiCount]);

    const scoreboardPanel = isHideAndSeek ? (
      <div
        className={`w-full max-w-sm game-panel ${
          isCompactUi ? 'px-3 py-2' : 'px-3.5 py-2.5 sm:px-5 sm:py-3'
        }`}
      >
        <div className={multiAiRanking ? 'w-full' : 'flex items-center justify-between gap-2.5'}>
        {multiAiRanking ? (
          <div className="w-full space-y-1.5 mt-1">
            {multiAiRanking.map((entry, idx) => {
              const isPlayer = entry.id === 'player';
              const aiIdx = isPlayer ? -1 : Number(entry.id.slice(3));
              const swatch = isPlayer
                ? PLAYER_COLOR
                : (resolvedAiColors[aiIdx] ?? AI_PALETTE[aiIdx] ?? AI_COLOR);
              const isTop = entry.score === multiAiRanking[0].score;
              return (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between game-subpanel px-3 py-1.5 ${
                    isTop
                      ? 'border-[#ffd84d] bg-[#0284c7]/35'
                      : isPlayer
                        ? 'bg-[#1f3358]/80'
                        : ''
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="pixel-font text-xs text-[#ffd84d] w-6 text-left">
                      #{idx + 1}
                    </span>
                    <span
                      className="w-3 h-3 rounded-sm border border-[#0a1222] shrink-0"
                      style={{ backgroundColor: swatch }}
                    />
                    <span
                      className={`pixel-font text-xs sm:text-sm truncate ${
                        isPlayer ? 'text-[#56ccf2]' : 'text-[#dbe7fa]'
                      }`}
                    >
                      {entry.label.toUpperCase()}
                    </span>
                    {isTop && <span className="text-xs">👑</span>}
                  </div>
                  <span className="pixel-font text-base sm:text-lg text-white leading-none game-title-stroke">
                    {entry.score} pts
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex items-center justify-center gap-3 w-full">
            {/* Player Score */}
            <div
              className={`flex-1 flex flex-col items-center game-subpanel ${
                isCompactUi ? 'py-1 px-1.5' : 'py-1.5 px-2'
              } transition-all ${winner === 'player' ? 'border-[#ffd84d] bg-[#0284c7]/35' : ''}`}
            >
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#3b82f6] border border-[#0a1222] inline-block" />
                <span className="pixel-font text-xs sm:text-sm text-[#56ccf2]">VOCÊ</span>
                {winner === 'player' && <span className="text-xs">👑</span>}
              </div>
              <span
                className={`pixel-font ${
                  isCompactUi ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl'
                } text-white leading-none game-title-stroke`}
              >
                {match.scorePlayer}
              </span>
            </div>

            <div className="pixel-font text-xl sm:text-2xl text-[#ffd84d] game-title-stroke">×</div>

            {/* AI Score */}
            <div
              className={`flex-1 flex flex-col items-center game-subpanel ${
                isCompactUi ? 'py-1 px-1.5' : 'py-1.5 px-2'
              } transition-all ${winner === 'ai' ? 'border-[#ffd84d] bg-[#e11d48]/35' : ''}`}
            >
              <div className="flex items-center gap-1 mb-0.5">
                {winner === 'ai' && <span className="text-xs">👑</span>}
                <span className="pixel-font text-xs sm:text-sm text-[#fb7185]">{aiLabel}</span>
                <span className="flex items-center gap-0.5">
                  {resolvedAiColors.map((c, idx) => (
                    <span
                      key={idx}
                      className="w-2.5 h-2.5 rounded-sm border border-[#0a1222] inline-block"
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </span>
              </div>
              <span
                className={`pixel-font ${
                  isCompactUi ? 'text-2xl sm:text-3xl' : 'text-3xl sm:text-4xl'
                } text-white leading-none game-title-stroke`}
              >
                {match.scoreAI}
              </span>
            </div>
          </div>
        )}
        </div>

        {/* Overtime callout when tiebreak rounds were played */}
        {roundWinners.length > BASE_MAX_ROUNDS && (
          <div className="mt-1.5 pixel-font text-[10px] sm:text-xs text-[#ffd84d] tracking-wide">
            ⚡ PRORROGAÇÃO ({roundWinners.length} RODADAS)
          </div>
        )}

        {/* Early clinch callout when the champion sealed the match before the final scheduled round */}
        {roundWinners.length > 0 && roundWinners.length < BASE_MAX_ROUNDS && winner !== 'tie' && (
          <div className="mt-1.5 pixel-font text-[10px] sm:text-xs text-[#ffd84d] tracking-wide">
            ⚡ CAMPEÃO ANTECIPADO ({roundWinners.length} DE {BASE_MAX_ROUNDS} RODADAS)
          </div>
        )}

        {/* Tactile per-round replay pills */}
        {roundWinners.length > 0 && (
          <div
            className={`flex flex-wrap items-center justify-center gap-1.5 ${
              isCompactUi ? 'mt-2 pt-1.5 max-h-12' : 'mt-2.5 pt-2 max-h-16'
            } border-t-2 border-[#0a1222]/80 overflow-y-auto game-scroll`}
          >
            {onOpenFullReplay && (
              <span className="text-xs mr-0.5" title="Ver replay da rodada">
                🎬
              </span>
            )}
            {roundWinners.map((rw, idx) => {
              const isOtRound = idx >= BASE_MAX_ROUNDS;
              const roundNum = idx + 1;
              const btnVariant = rw === 'player' ? 'game-btn-sky' : 'game-btn-red';
              if (onOpenFullReplay) {
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      soundEffects.playUi('select');
                      onOpenFullReplay(roundNum);
                    }}
                    title={`Ver replay do Round ${roundNum}`}
                    className={`game-btn ${btnVariant} pixel-font text-[10px] sm:text-[11px] px-2.5 py-1 rounded-lg`}
                  >
                    {isOtRound ? '⚡' : ''}R{roundNum}
                  </button>
                );
              }
              return (
                <span
                  key={idx}
                  className={`game-btn ${btnVariant} pixel-font text-[10px] sm:text-[11px] px-2.5 py-1 rounded-lg`}
                >
                  {isOtRound ? '⚡' : ''}R{roundNum}
                </span>
              );
            })}
          </div>
        )}

        {medalsStrip}
      </div>
    ) : (
      <div className="game-panel px-5 sm:px-6 py-2">
        <div className="pixel-font text-sm sm:text-base text-[#ffd84d]">
          PONTUAÇÃO FINAL: {match.scorePlayer}
        </div>
        {medalsStrip}
      </div>
    );

    const victoryCanvas = (
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [0, 3.05, 9.2], fov: 40, near: 0.1, far: 100 }}
        gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
        style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
      >
        <ResponsiveVictoryCamera characterCount={podiumCharacters.length} />

        {/* Festive Studio Lighting */}
        <ambientLight intensity={0.78} />
        <hemisphereLight args={['#e0f2fe', '#1e293b', 0.65]} />
        <directionalLight position={[5, 11, 8]} intensity={1.45} castShadow />
        <directionalLight position={[-6, 6, -5]} intensity={0.9} color={theme.rimLight} />
        <pointLight position={[0, 1.8, 3.8]} intensity={0.75} color="#fde047" />

        {/* Pedestal */}
        <CelebrationPedestal winner={winner} squadCount={podiumCharacters.length} />

        {/* Big Celebrating Character(s) */}
        {podiumCharacters.map((char, idx) => (
          <CelebratingVoxelCharacter
            key={idx}
            color={char.color}
            positionX={char.x}
            phaseOffset={char.phase}
            facingAngle={char.facing}
            showCrown={char.showCrown}
          />
        ))}

        {/* 3D Tumbling Voxel Confetti */}
        <Confetti3D />
      </Canvas>
    );

    const actionButtons = (
      <div className="w-full flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={() => {
            soundEffects.playUi('confirm');
            playAgain();
          }}
          className={`w-full game-btn game-btn-gold game-btn-sheen pixel-font ${
            isCompactUi
              ? 'text-sm sm:text-base px-5 py-2.5'
              : 'text-base sm:text-xl px-8 py-3 sm:py-3.5'
          }`}
        >
          🔄 JOGAR NOVAMENTE
        </button>
        <button
          type="button"
          onClick={() => {
            soundEffects.playUi('back');
            resetToMenu();
          }}
          className={`game-btn game-btn-slate pixel-font ${
            isCompactUi ? 'text-xs px-5 py-1.5' : 'text-xs sm:text-sm px-6 py-2'
          }`}
        >
          🏠 VOLTAR AO MENU
        </button>
      </div>
    );

    return (
      <div
        className={`fixed inset-0 z-50 flex ${
          isCompactLandscape
            ? 'flex-row items-center justify-center gap-3'
            : 'flex-col items-center justify-between'
        } text-white overflow-hidden select-none`}
        style={{
          width: 'var(--app-w, 100%)',
          height: 'var(--app-h, 100dvh)',
          background: theme.bgStyle,
          paddingTop: isCompactLandscape ? 'var(--safe-top, 0px)' : undefined,
          paddingBottom: isCompactLandscape ? 'var(--safe-bottom, 0px)' : undefined,
          paddingLeft: isCompactLandscape ? 'calc(var(--safe-left, 0px) + 12px)' : undefined,
          paddingRight: isCompactLandscape ? 'calc(var(--safe-right, 0px) + 12px)' : undefined,
        }}
      >
        {/* Full-screen foreground 2D confetti cannons */}
        <ForegroundConfettiCanvas />

        {/* Subtle golden celebratory spotlight behind the 3D character */}
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[340px] h-[340px] sm:w-[480px] sm:h-[480px] rounded-full blur-3xl z-0"
          style={{ background: theme.haloColor }}
        />

        {isCompactLandscape ? (
          <>
            {/* LEFT: 3D Celebrating Character Stage */}
            <div className="relative z-10 flex-1 h-full min-w-[180px] flex items-center justify-center">
              {victoryCanvas}
            </div>

            {/* RIGHT: Headline, Scoreboard & Actions */}
            <div className="relative z-20 w-[min(340px,54%)] max-h-full overflow-y-auto game-scroll flex flex-col items-center justify-center gap-2 py-2 pt-9 pr-1 text-center shrink-0">
              <h2
                className={`pixel-font text-2xl sm:text-3xl tracking-wider uppercase leading-none game-title-stroke ${theme.titleClass}`}
              >
                {theme.title}
              </h2>
              {scoreboardPanel}
              <div className="w-full max-w-xs">{actionButtons}</div>
            </div>
          </>
        ) : (
          <>
            {/* TOP: Winner Headline + Chunky Arcade Scoreboard */}
            <div
              className="relative z-20 w-full max-w-lg px-3 flex flex-col items-center text-center shrink-0"
              style={{
                paddingTop: `calc(var(--safe-top, 0px) + ${
                  isShortPortrait || viewport.isNarrow ? 38 : 28
                }px)`,
              }}
            >
              <h2
                className={`pixel-font ${
                  isShortPortrait ? 'text-3xl mb-1.5' : 'text-4xl sm:text-6xl mb-2.5 sm:mb-3.5'
                } tracking-wider uppercase leading-none game-title-stroke ${theme.titleClass}`}
              >
                {theme.title}
              </h2>
              {scoreboardPanel}
            </div>

            {/* CENTER: Big 3D Jumping & Celebrating Voxel Character Stage */}
            <div
              className={`relative z-10 flex-1 w-full ${
                isShortPortrait ? 'min-h-[140px]' : 'min-h-[200px]'
              } flex items-center justify-center`}
            >
              {victoryCanvas}
            </div>

            {/* BOTTOM: Action Buttons */}
            <div
              className="relative z-20 w-full max-w-sm px-4 flex flex-col items-center shrink-0"
              style={{
                paddingBottom: `calc(var(--safe-bottom, 0px) + ${isShortPortrait ? 12 : 24}px)`,
              }}
            >
              {actionButtons}
            </div>
          </>
        )}
      </div>
    );
  },
);
