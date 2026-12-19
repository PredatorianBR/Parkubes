import React, { useEffect, useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

interface SoundDirectionIndicatorProps {
  playerPos: React.MutableRefObject<THREE.Vector3>;
  aiPos: React.MutableRefObject<THREE.Vector3>;
  aiNoiseLevelRef: React.MutableRefObject<number>;
  hasVisualContactRef?: React.MutableRefObject<boolean>;
  muted?: boolean;
  tintColor?: string;
}

// Generate geometry for an acoustic arc (curved sound wave segment) pointing along +Z
function createArcGeometry(
  radius: number,
  thickness: number,
  angleRad: number,
  segments: number = 36,
): THREE.BufferGeometry {
  const innerRadius = radius - thickness / 2;
  const outerRadius = radius + thickness / 2;
  const halfAngle = angleRad / 2;

  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const a = -halfAngle + (i / segments) * angleRad;
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);

    // Outer vertex (x, y=0, z)
    positions.push(sinA * outerRadius, 0, cosA * outerRadius);
    // Inner vertex (x, y=0, z)
    positions.push(sinA * innerRadius, 0, cosA * innerRadius);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

// Generate geometry for an acoustic fan/wedge on ground pointing along +Z
function createFanGeometry(
  minRadius: number,
  maxRadius: number,
  angleRad: number,
  segments: number = 36,
): THREE.BufferGeometry {
  const halfAngle = angleRad / 2;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const a = -halfAngle + (i / segments) * angleRad;
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);

    positions.push(sinA * maxRadius, 0, cosA * maxRadius);
    positions.push(sinA * minRadius, 0, cosA * minRadius);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

// Generate geometry for a directional acoustic chevron / arrow pointing along +Z
function createChevronGeometry(tipZ: number, width: number, depth: number): THREE.BufferGeometry {
  const baseZ = tipZ - depth;
  const notchZ = baseZ + depth * 0.45;

  const positions = [
    0,
    0,
    tipZ, // 0: tip
    width / 2,
    0,
    baseZ, // 1: right outer
    0,
    0,
    notchZ, // 2: center notch
    -width / 2,
    0,
    baseZ, // 3: left outer
  ];

  const indices = [0, 1, 2, 0, 2, 3];

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export const SoundDirectionIndicator: React.FC<SoundDirectionIndicatorProps> = React.memo(
  ({ playerPos, aiPos, aiNoiseLevelRef, hasVisualContactRef, muted = false, tintColor }) => {
    const rootGroup = useRef<THREE.Group>(null!);
    const fanRef = useRef<THREE.Mesh>(null!);
    const wave1Ref = useRef<THREE.Mesh>(null!);
    const wave2Ref = useRef<THREE.Mesh>(null!);
    const wave3Ref = useRef<THREE.Mesh>(null!);
    const chevron1Ref = useRef<THREE.Mesh>(null!);
    const chevron2Ref = useRef<THREE.Mesh>(null!);

    // Timing and imprecise direction state
    const soundLifeTimer = useRef(0);
    const maxSoundDuration = 1.8;
    const currentJitter = useRef(0);
    const targetJitter = useRef(0);
    const smoothedAngle = useRef(0);
    const soundIntensity = useRef(0);
    const waveAnimTime = useRef(0);
    const lastSoundTime = useRef(0);
    const smoothedProximity = useRef(0);

    // Reusable colors for zero-allocation distance interpolation: far (yellow) -> mid (orange) -> close (red)
    const colorFar = useMemo(() => new THREE.Color('#fde047'), []);
    const colorMid = useMemo(() => new THREE.Color('#fb8500'), []);
    const colorClose = useMemo(() => new THREE.Color('#ef4444'), []);
    const tempColor = useMemo(() => new THREE.Color(), []);

    // Wide cone arc ~60 degrees (1.05 rad) representing acoustic direction with natural imprecision
    const arcAngle = 1.05;

    const geomFan = useMemo(() => createFanGeometry(1.4, 4.8, arcAngle * 1.1), [arcAngle]);
    const geomWave1 = useMemo(() => createArcGeometry(2.2, 0.4, arcAngle), [arcAngle]);
    const geomWave2 = useMemo(() => createArcGeometry(3.3, 0.45, arcAngle * 1.15), [arcAngle]);
    const geomWave3 = useMemo(() => createArcGeometry(4.5, 0.5, arcAngle * 1.3), [arcAngle]);
    const geomChevron1 = useMemo(() => createChevronGeometry(3.9, 1.4, 0.8), []);
    const geomChevron2 = useMemo(() => createChevronGeometry(2.7, 1.1, 0.65), []);

    useEffect(() => {
      return () => {
        geomFan.dispose();
        geomWave1.dispose();
        geomWave2.dispose();
        geomWave3.dispose();
        geomChevron1.dispose();
        geomChevron2.dispose();
      };
    }, [geomFan, geomWave1, geomWave2, geomWave3, geomChevron1, geomChevron2]);

    useEffect(() => {
      if (muted) {
        soundLifeTimer.current = 0;
        soundIntensity.current = 0;
        if (rootGroup.current) {
          rootGroup.current.visible = false;
        }
      }
    }, [muted]);

    useFrame((_state, delta) => {
      if (!rootGroup.current) return;
      if (muted || hasVisualContactRef?.current) {
        soundLifeTimer.current = 0;
        soundIntensity.current = 0;
        rootGroup.current.visible = false;
        return;
      }
      const dt = Math.min(delta, 0.1);

      const noiseLevel = aiNoiseLevelRef.current || 0;
      const distToAi = playerPos.current.distanceTo(aiPos.current);
      const isHeard = noiseLevel > 0 && distToAi <= noiseLevel;

      const wasExpired = soundLifeTimer.current <= 0;
      if (isHeard) {
        // Refresh sound timer when noise is heard
        soundLifeTimer.current = maxSoundDuration;

        // Calculate intensity (closer and louder = stronger)
        const distRatio = Math.min(1, distToAi / Math.max(1, noiseLevel));
        soundIntensity.current = Math.max(0.6, 1.0 - distRatio * 0.5);

        // Periodically update imprecise angular jitter (e.g. ±18 degrees / ±0.32 rad)
        const now = performance.now();
        if (wasExpired || now - lastSoundTime.current > 350) {
          lastSoundTime.current = now;
          targetJitter.current = (Math.random() - 0.5) * 0.64;
        }
      }

      if (soundLifeTimer.current > 0) {
        soundLifeTimer.current -= dt;

        // Smooth proximity factor: 0 = edge of hearing range (far), 1 = right next to player (close)
        const effectiveNoise = Math.max(1, noiseLevel > 0 ? noiseLevel : 14.0);
        const rawProximity = THREE.MathUtils.clamp(1.0 - distToAi / effectiveNoise, 0, 1);
        smoothedProximity.current = THREE.MathUtils.lerp(
          smoothedProximity.current,
          rawProximity,
          Math.min(1, dt * 8.0),
        );
        const proximity = smoothedProximity.current;

        // Dynamic animation speed based on proximity: closer = much faster pulsing
        // Speed scales from 3.0 (far) up to 15.0 (close)
        const dynamicAnimSpeed = THREE.MathUtils.lerp(3.0, 15.0, Math.pow(proximity, 1.1));
        waveAnimTime.current += dt * dynamicAnimSpeed;

        // Dynamic color gradient: far (yellow) -> mid (orange) -> close (red)
        if (proximity < 0.5) {
          tempColor.copy(colorFar).lerp(colorMid, proximity * 2.0);
        } else {
          tempColor.copy(colorMid).lerp(colorClose, (proximity - 0.5) * 2.0);
        }

        // Smooth jitter interpolation
        currentJitter.current = wasExpired
          ? targetJitter.current
          : THREE.MathUtils.lerp(currentJitter.current, targetJitter.current, Math.min(1, dt * 4.0));

        // Calculate true vector from player to AI in XZ
        const dx = aiPos.current.x - playerPos.current.x;
        const dz = aiPos.current.z - playerPos.current.z;
        const trueAngle = Math.atan2(dx, dz);

        // Imprecise angle
        const impreciseTargetAngle = trueAngle + currentJitter.current;

        if (wasExpired) {
          smoothedAngle.current = impreciseTargetAngle;
        } else {
          // Smooth angle interpolation handling wrap-around
          const diff = Math.atan2(
            Math.sin(impreciseTargetAngle - smoothedAngle.current),
            Math.cos(impreciseTargetAngle - smoothedAngle.current),
          );
          smoothedAngle.current += diff * Math.min(1, dt * 10.0);
        }

        // Position at ground floor level (behind/under characters, but drawn over buildings)
        rootGroup.current.position.set(
          playerPos.current.x,
          playerPos.current.y + 0.05,
          playerPos.current.z,
        );
        rootGroup.current.rotation.y = smoothedAngle.current;

        // Dynamic indicator size reflects distance: smaller when far, larger & bolder when close
        const distanceScale = THREE.MathUtils.lerp(0.68, 1.22, proximity);
        rootGroup.current.scale.set(distanceScale, 1, distanceScale);

        // Overall opacity fade out curve
        const lifeFactor = Math.max(0, soundLifeTimer.current / maxSoundDuration);
        const overallFade = Math.pow(lifeFactor, 0.5) * soundIntensity.current;

        rootGroup.current.visible = overallFade > 0.01;

        // Progressive signal strength per wave (far = 1 arc, mid = 2 arcs, close = all 3 arcs)
        const wave1Strength = 1.0;
        const wave2Strength = THREE.MathUtils.clamp((proximity - 0.2) / 0.35, 0.15, 1.0);
        const wave3Strength = THREE.MathUtils.clamp((proximity - 0.5) / 0.35, 0.0, 1.0);

        // Dynamic pulsating ripple animation for the 3 arcs
        const t = waveAnimTime.current;
        const pulse1 = (Math.sin(t) + 1) / 2;
        const pulse2 = (Math.sin(t - 1.1) + 1) / 2;
        const pulse3 = (Math.sin(t - 2.2) + 1) / 2;
        const chevronPulse = (Math.sin(t * 1.5) + 1) / 2;

        if (fanRef.current) {
          const mat = fanRef.current.material as THREE.MeshBasicMaterial;
          if (tintColor) {
            mat.color.set(tintColor);
          } else {
            mat.color.copy(tempColor);
          }
          const fanBaseOpacity = THREE.MathUtils.lerp(0.18, 0.42, proximity);
          mat.opacity = THREE.MathUtils.clamp(overallFade * fanBaseOpacity, 0, 0.5);
        }

        if (wave1Ref.current) {
          const mat = wave1Ref.current.material as THREE.MeshBasicMaterial;
          mat.color.copy(tempColor);
          mat.opacity = THREE.MathUtils.clamp(
            overallFade * wave1Strength * (0.65 + pulse1 * 0.35),
            0,
            1.0,
          );
          const s = 1.0 + pulse1 * THREE.MathUtils.lerp(0.05, 0.12, proximity);
          wave1Ref.current.scale.set(s, 1, s);
        }

        if (wave2Ref.current) {
          const mat = wave2Ref.current.material as THREE.MeshBasicMaterial;
          mat.color.copy(tempColor);
          mat.opacity = THREE.MathUtils.clamp(
            overallFade * wave2Strength * (0.6 + pulse2 * 0.4),
            0,
            1.0,
          );
          const s = 1.0 + pulse2 * THREE.MathUtils.lerp(0.06, 0.14, proximity);
          wave2Ref.current.scale.set(s, 1, s);
        }

        if (wave3Ref.current) {
          const mat = wave3Ref.current.material as THREE.MeshBasicMaterial;
          mat.color.copy(tempColor);
          mat.opacity = THREE.MathUtils.clamp(
            overallFade * wave3Strength * (0.6 + pulse3 * 0.4),
            0,
            1.0,
          );
          const s = 1.0 + pulse3 * THREE.MathUtils.lerp(0.07, 0.16, proximity);
          wave3Ref.current.scale.set(s, 1, s);
        }

        if (chevron1Ref.current) {
          const mat = chevron1Ref.current.material as THREE.MeshBasicMaterial;
          mat.opacity = THREE.MathUtils.clamp(
            overallFade * THREE.MathUtils.lerp(0.65, 1.0, proximity) * (0.85 + chevronPulse * 0.15),
            0,
            1.0,
          );
          const s = 1.0 + chevronPulse * THREE.MathUtils.lerp(0.04, 0.12, proximity);
          chevron1Ref.current.scale.set(s, 1, s);
        }

        if (chevron2Ref.current) {
          const mat = chevron2Ref.current.material as THREE.MeshBasicMaterial;
          mat.color.copy(tempColor);
          mat.opacity = THREE.MathUtils.clamp(
            overallFade * THREE.MathUtils.lerp(0.45, 0.95, proximity),
            0,
            1.0,
          );
        }
      } else {
        rootGroup.current.visible = false;
      }
    });

    return (
      <group ref={rootGroup} visible={false}>
        {/* Translucent Acoustic Fan/Wedge */}
        <mesh ref={fanRef} geometry={geomFan} renderOrder={0.5}>
          <meshBasicMaterial
            color="#ffb703"
            transparent
            opacity={0.35}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Innermost Acoustic Wave - Bright Yellow */}
        <mesh ref={wave1Ref} geometry={geomWave1} renderOrder={0.5}>
          <meshBasicMaterial
            color="#fff000"
            transparent
            opacity={0.95}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Middle Acoustic Wave - Bright Amber */}
        <mesh ref={wave2Ref} geometry={geomWave2} renderOrder={0.5}>
          <meshBasicMaterial
            color="#ffb703"
            transparent
            opacity={0.9}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Outer Acoustic Wave - Deep Warm Orange */}
        <mesh ref={wave3Ref} geometry={geomWave3} renderOrder={0.5}>
          <meshBasicMaterial
            color="#fb8500"
            transparent
            opacity={0.85}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Main Front Directional Chevron (Large) */}
        <mesh ref={chevron1Ref} geometry={geomChevron1} renderOrder={0.5}>
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={1.0}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Secondary Trailing Directional Chevron */}
        <mesh ref={chevron2Ref} geometry={geomChevron2} renderOrder={0.5}>
          <meshBasicMaterial
            color="#ffea00"
            transparent
            opacity={0.9}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>
    );
  },
);
