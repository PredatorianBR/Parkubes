import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

export interface CatchImpactState {
  active: boolean;
  elapsed: number;
  x: number;
  y: number;
  z: number;
  isPlayerCatcher: boolean;
}

const IMPACT_DURATION = 0.7;
const SPARK_COUNT = 10;

const SPARK_DIRS: readonly [number, number, number][] = Array.from({ length: SPARK_COUNT }, (_, i) => {
  const angle = (i / SPARK_COUNT) * Math.PI * 2;
  const speed = 3.2 + (i % 3) * 1.1;
  const vy = 2.4 + (i % 2) * 1.8;
  return [Math.cos(angle) * speed, vy, Math.sin(angle) * speed];
});

export const CatchImpactEffect: React.FC<{
  impactRef: React.MutableRefObject<CatchImpactState>;
}> = React.memo(({ impactRef }) => {
  const rootRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const flashRef = useRef<THREE.Mesh>(null);
  const sparksRef = useRef<THREE.Group>(null);

  const { ringGeom, flashGeom, sparkGeom } = useMemo(() => {
    const ring = new THREE.RingGeometry(0.45, 0.85, 28);
    ring.rotateX(-Math.PI / 2);
    const flash = new THREE.IcosahedronGeometry(0.85, 0);
    const spark = new THREE.OctahedronGeometry(0.22, 0);
    return { ringGeom: ring, flashGeom: flash, sparkGeom: spark };
  }, []);

  const { ringMat, flashMat, sparkGoldMat, sparkRedMat } = useMemo(() => {
    return {
      ringMat: new THREE.MeshBasicMaterial({
        color: '#facc15',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      flashMat: new THREE.MeshBasicMaterial({
        color: '#fef08a',
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      }),
      sparkGoldMat: new THREE.MeshBasicMaterial({ color: '#facc15' }),
      sparkRedMat: new THREE.MeshBasicMaterial({ color: '#f97316' }),
    };
  }, []);

  useEffect(() => {
    return () => {
      ringGeom.dispose();
      flashGeom.dispose();
      sparkGeom.dispose();
      ringMat.dispose();
      flashMat.dispose();
      sparkGoldMat.dispose();
      sparkRedMat.dispose();
    };
  }, [ringGeom, flashGeom, sparkGeom, ringMat, flashMat, sparkGoldMat, sparkRedMat]);

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root) return;
    const st = impactRef.current;

    if (!st.active) {
      if (root.visible) root.visible = false;
      return;
    }

    const dt = Math.min(delta, 0.05);
    st.elapsed += dt;
    const progress = st.elapsed / IMPACT_DURATION;

    if (progress >= 1.0) {
      st.active = false;
      root.visible = false;
      return;
    }

    root.visible = true;
    root.position.set(st.x, st.y, st.z);

    const easeOut = 1 - Math.pow(1 - progress, 3);

    // Expanding horizontal shockwave ring
    if (ringRef.current) {
      const s = 0.7 + easeOut * 4.5;
      ringRef.current.scale.set(s, 1, s);
      ringMat.color.set(st.isPlayerCatcher ? '#34d399' : '#f97316');
      ringMat.opacity = Math.max(0, (1 - progress) * 0.9);
    }

    // Brief central impact flash sphere
    if (flashRef.current) {
      const flashP = Math.min(1, progress / 0.35);
      flashRef.current.visible = progress < 0.35;
      const fs = 0.6 + flashP * 1.6;
      flashRef.current.scale.setScalar(fs);
      flashRef.current.rotation.y += dt * 10;
      flashMat.opacity = Math.max(0, (1 - flashP) * 0.7);
    }

    // Radial sparks with gravity arc
    if (sparksRef.current) {
      const elapsedSec = st.elapsed;
      const pScale = Math.max(0.001, 1 - progress);
      for (let i = 0; i < sparksRef.current.children.length; i++) {
        const child = sparksRef.current.children[i];
        const dir = SPARK_DIRS[i];
        child.position.set(
          dir[0] * elapsedSec,
          1.4 + dir[1] * elapsedSec - 6.0 * elapsedSec * elapsedSec,
          dir[2] * elapsedSec,
        );
        child.rotation.set(elapsedSec * 9 + i, elapsedSec * 11 + i, 0);
        child.scale.setScalar(pScale);
      }
    }
  });

  return (
    <group ref={rootRef} visible={false}>
      <mesh ref={ringRef} geometry={ringGeom} material={ringMat} position={[0, 0.25, 0]} />
      <mesh ref={flashRef} geometry={flashGeom} material={flashMat} position={[0, 1.5, 0]} />
      <group ref={sparksRef}>
        {SPARK_DIRS.map((_, i) => (
          <mesh
            key={i}
            geometry={sparkGeom}
            material={i % 2 === 0 ? sparkGoldMat : sparkRedMat}
          />
        ))}
      </group>
    </group>
  );
});
