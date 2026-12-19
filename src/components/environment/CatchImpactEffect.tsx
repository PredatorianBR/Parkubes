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
  color?: string;
}

export const CATCH_IMPACT_POOL_SIZE = 4;

const IMPACT_DURATION = 0.7;
const SPARK_COUNT = 10;

const SPARK_DIRS: readonly [number, number, number][] = Array.from({ length: SPARK_COUNT }, (_, i) => {
  const angle = (i / SPARK_COUNT) * Math.PI * 2;
  const speed = 3.2 + (i % 3) * 1.1;
  const vy = 2.4 + (i % 2) * 1.8;
  return [Math.cos(angle) * speed, vy, Math.sin(angle) * speed];
});

interface BurstResources {
  ringGeom: THREE.BufferGeometry;
  flashGeom: THREE.BufferGeometry;
  sparkGeom: THREE.BufferGeometry;
}

const CatchImpactSlot: React.FC<{
  stateRef: { current: CatchImpactState };
  poolRef?: React.MutableRefObject<CatchImpactState[]>;
  poolIndex?: number;
  resources: BurstResources;
}> = React.memo(({ stateRef, poolRef, poolIndex, resources }) => {
  const rootRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const flashRef = useRef<THREE.Mesh>(null);
  const sparksRef = useRef<THREE.Group>(null);

  const { ringMat, flashMat, sparkPrimaryMat, sparkAltMat } = useMemo(() => {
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
      sparkPrimaryMat: new THREE.MeshBasicMaterial({ color: '#facc15' }),
      sparkAltMat: new THREE.MeshBasicMaterial({ color: '#f97316' }),
    };
  }, []);

  useEffect(() => {
    return () => {
      ringMat.dispose();
      flashMat.dispose();
      sparkPrimaryMat.dispose();
      sparkAltMat.dispose();
    };
  }, [ringMat, flashMat, sparkPrimaryMat, sparkAltMat]);

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root) return;
    const st = poolRef && poolIndex !== undefined ? poolRef.current[poolIndex] : stateRef.current;

    if (!st || !st.active) {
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
    const accent = st.color ?? (st.isPlayerCatcher ? '#34d399' : '#f97316');

    if (ringRef.current) {
      const s = 0.7 + easeOut * 4.5;
      ringRef.current.scale.set(s, 1, s);
      ringMat.color.set(accent);
      ringMat.opacity = Math.max(0, (1 - progress) * 0.9);
    }

    if (flashRef.current) {
      const flashP = Math.min(1, progress / 0.35);
      flashRef.current.visible = progress < 0.35;
      const fs = 0.6 + flashP * 1.6;
      flashRef.current.scale.setScalar(fs);
      flashRef.current.rotation.y += dt * 10;
      flashMat.color.set(st.color ?? '#fef08a');
      flashMat.opacity = Math.max(0, (1 - flashP) * 0.7);
    }

    if (sparksRef.current) {
      sparkAltMat.color.set(accent);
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
      <mesh ref={ringRef} geometry={resources.ringGeom} material={ringMat} position={[0, 0.25, 0]} />
      <mesh
        ref={flashRef}
        geometry={resources.flashGeom}
        material={flashMat}
        position={[0, 1.5, 0]}
      />
      <group ref={sparksRef}>
        {SPARK_DIRS.map((_, i) => (
          <mesh
            key={i}
            geometry={resources.sparkGeom}
            material={i % 2 === 0 ? sparkPrimaryMat : sparkAltMat}
          />
        ))}
      </group>
    </group>
  );
});

export const CatchImpactEffect: React.FC<{
  impactRef: React.MutableRefObject<CatchImpactState>;
  impactPoolRef?: React.MutableRefObject<CatchImpactState[]>;
}> = React.memo(({ impactRef, impactPoolRef }) => {
  const resources = useMemo<BurstResources>(() => {
    const ring = new THREE.RingGeometry(0.45, 0.85, 28);
    ring.rotateX(-Math.PI / 2);
    const flash = new THREE.IcosahedronGeometry(0.85, 0);
    const spark = new THREE.OctahedronGeometry(0.22, 0);
    return { ringGeom: ring, flashGeom: flash, sparkGeom: spark };
  }, []);

  useEffect(() => {
    return () => {
      resources.ringGeom.dispose();
      resources.flashGeom.dispose();
      resources.sparkGeom.dispose();
    };
  }, [resources]);

  return (
    <>
      <CatchImpactSlot stateRef={impactRef} resources={resources} />
      {impactPoolRef &&
        Array.from({ length: CATCH_IMPACT_POOL_SIZE }, (_, idx) => (
          <CatchImpactSlot
            key={idx}
            stateRef={impactRef}
            poolRef={impactPoolRef}
            poolIndex={idx}
            resources={resources}
          />
        ))}
    </>
  );
});
