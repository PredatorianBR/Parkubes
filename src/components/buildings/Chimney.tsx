import React, { useRef, useMemo, useLayoutEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GridMaterial } from '../GridMaterial';
import { FLOOR_HEIGHT } from '../../utils/physics';

export const Chimney: React.FC<{
  position: THREE.Vector3 | [number, number, number];
  scale: [number, number, number];
  color: string;
  smoke?: boolean;
  rotation?: number;
  isIndustrial?: boolean;
  showGrid?: boolean;
}> = React.memo(
  ({
    position,
    scale,
    color,
    smoke = true,
    rotation = 0,
    isIndustrial = false,
    showGrid = false,
  }) => {
    const particlesRef = useRef<THREE.InstancedMesh>(null!);
    const count = 5;
    const dummy = useMemo(() => new THREE.Object3D(), []);
    const particles = useMemo(
      () =>
        new Array(count).fill(0).map(() => ({
          y: Math.random() * 3,
          speed: 0.5 + Math.random() * 0.5,
          offset: Math.random() * 100,
        })),
      [],
    );

    // Intensity of smoke (0 to 1) for transition
    const intensity = useRef(smoke ? 1.0 : 0.0);

    useLayoutEffect(() => {
      if (!particlesRef.current) return;
      dummy.position.set(0, -100, 0);
      dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      for (let i = 0; i < count; i++) {
        particlesRef.current.setMatrixAt(i, dummy.matrix);
      }
      particlesRef.current.instanceMatrix.needsUpdate = true;
    }, [dummy]);

    useFrame((state, delta) => {
      if (!particlesRef.current) return;
      if (!smoke && intensity.current <= 0.005) {
        if (particlesRef.current.visible) particlesRef.current.visible = false;
        return;
      }

      const dt = Math.min(delta, 0.1);
      // Smoothly transition intensity based on smoke prop
      const target = smoke ? 1.0 : 0.0;
      // Lerp speed determines dissipation time (approx 2-3 seconds to fully vanish)
      intensity.current = THREE.MathUtils.lerp(intensity.current, target, Math.min(1, dt * 1.5));

      if (intensity.current < 0.01) {
        intensity.current = 0;
        particlesRef.current.visible = false;
        return;
      }

      particlesRef.current.visible = true;
      const t = state.clock.elapsedTime;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const y = (t * p.speed + p.offset) % 4;
        dummy.position.set(
          Math.sin(t * 2 + p.offset) * 0.2 * y,
          scale[1] / 2 + y,
          Math.cos(t * 1.5 + p.offset) * 0.2 * y,
        );

        const s = (0.3 + y * 0.2) * intensity.current;
        dummy.scale.set(s, s, s);

        dummy.updateMatrix();
        particlesRef.current.setMatrixAt(i, dummy.matrix);
      }
      particlesRef.current.instanceMatrix.needsUpdate = true;
    });

    return (
      <group position={position} rotation={[0, rotation, 0]} userData={{ type: 'detail-fade' }}>
        {/* Main Chimney Shaft */}
        <mesh castShadow receiveShadow userData={{ type: 'detail-fade' }}>
          {isIndustrial ? (
            <cylinderGeometry args={[(scale[0] / 2) * 0.9, scale[0] / 2, scale[1], 16]} />
          ) : (
            <boxGeometry args={scale} />
          )}
          <GridMaterial
            color={color}
            roughness={0.7}
            metalness={isIndustrial ? 0.3 : 0}
            showGrid={showGrid}
            floorHeight={FLOOR_HEIGHT}
          />
        </mesh>

        {/* Industrial details: Metal rings and base */}
        {isIndustrial && (
          <group>
            {/* Top Ring */}
            <mesh position={[0, scale[1] / 2 - 0.2, 0]} castShadow userData={{ type: 'detail-fade' }}>
              <cylinderGeometry args={[(scale[0] / 2) * 1.05, (scale[0] / 2) * 1.05, 0.2, 16]} />
              <meshStandardMaterial color="#475569" metalness={0.6} roughness={0.3} />
            </mesh>

            {/* Industrial Base (Square plate at the bottom) */}
            <mesh
              position={[0, -scale[1] / 2 + 0.1, 0]}
              receiveShadow
              userData={{ type: 'detail-fade' }}
            >
              <boxGeometry args={[scale[0] * 1.2, 0.2, scale[2] * 1.2]} />
              <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.4} />
            </mesh>

            {/* Middle Ring */}
            {scale[1] > 5 && (
              <mesh position={[0, 0, 0]} castShadow userData={{ type: 'detail-fade' }}>
                <cylinderGeometry args={[(scale[0] / 2) * 1.02, (scale[0] / 2) * 1.02, 0.15, 16]} />
                <meshStandardMaterial color="#475569" metalness={0.6} roughness={0.4} />
              </mesh>
            )}
          </group>
        )}

        {/* Top Vent Hole (black plane) */}
        <mesh
          position={[0, scale[1] / 2 + 0.005, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
          userData={{ type: 'detail-fade' }}
        >
          {isIndustrial ? (
            <circleGeometry args={[(scale[0] / 2) * 0.7, 16]} />
          ) : (
            <planeGeometry args={[scale[0] * 0.6, scale[2] * 0.6]} />
          )}
          <meshStandardMaterial color="#1a1a1a" />
        </mesh>

        {/* Smoke particles (hidden when smoke is disabled) */}
        <instancedMesh
          ref={particlesRef}
          args={[undefined, undefined, count]}
          position={[0, 0, 0]}
          visible={smoke}
          userData={{ type: 'detail-fade' }}
        >
          <sphereGeometry args={[0.5, 8, 8]} />
          <meshBasicMaterial color="#aaaaaa" transparent opacity={0.4} />
        </instancedMesh>
      </group>
    );
  },
);
