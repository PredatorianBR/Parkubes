import React, { useState, useMemo, useRef, useEffect, useLayoutEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Position } from '../../types';
import {
  buildMergedBoxesGeometry,
  sharedWindowTimeUniform,
  TransformedBoxSpec,
} from '../../utils/geometryBatch';

const scratchMat = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchEuler = new THREE.Euler();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3(2, 2, 2);
const scratchOffset = new THREE.Vector3();
const scratchLocalMat = new THREE.Matrix4();
const scratchColor = new THREE.Color();

export const BuildingWindows: React.FC<{
  windows: {
    pos: Position;
    rot: [number, number, number];
    flowerBox?: { color: string; accentColor: string };
  }[];
  size?: number;
  type: 'residential' | 'industrial';
  forceLit?: boolean;
  forceLitUniform?: { value: number };
}> = React.memo(({ windows, size = 1.0, type, forceLit = false, forceLitUniform }) => {
  const instancedGlassRef = useRef<THREE.InstancedMesh>(null);
  const internalForceLitRef = useRef({ value: forceLit ? 1 : 0 });
  const activeForceLitUniform = forceLitUniform ?? internalForceLitRef.current;
  const count = windows.length;

  const { frameGeometry, industrialGlassGeometry, residentialGlassGeometry, instanceMatrices } =
    useMemo(() => {
      if (count === 0) {
        return {
          frameGeometry: null,
          industrialGlassGeometry: null,
          residentialGlassGeometry: null,
          instanceMatrices: [] as THREE.Matrix4[],
        };
      }

      const frameColorHex = type === 'residential' ? '#4a3018' : '#1f2937';
      const grillColorHex = type === 'residential' ? '#4a3018' : '#334155';
      const fc = scratchColor.set(frameColorHex);
      const fr = fc.r;
      const fg = fc.g;
      const fb = fc.b;
      const gc = scratchColor.set(grillColorHex);
      const gr = gc.r;
      const gg = gc.g;
      const gb = gc.b;

      const frameDepth = 0.05;
      const frameThickness = 0.06;
      const zPos = frameDepth / 2;
      const w = type === 'residential' ? size : 2.0;
      const h = type === 'residential' ? size : 1.0;

      const frameBoxes: TransformedBoxSpec[] = [];
      const glassBoxes: TransformedBoxSpec[] = [];
      const matrices: THREE.Matrix4[] = [];
      const scheduleArray = type === 'residential' ? new Float32Array(count * 3) : null;

      for (let i = 0; i < count; i++) {
        const win = windows[i];
        scratchPos.set(win.pos[0], win.pos[1], win.pos[2]);
        scratchEuler.set(win.rot[0], win.rot[1], win.rot[2]);
        scratchQuat.setFromEuler(scratchEuler);
        const parentMatrix = new THREE.Matrix4().compose(scratchPos, scratchQuat, scratchScale);

        // 4 Frame bars
        frameBoxes.push(
          {
            lx: 0,
            ly: h / 2 + frameThickness / 2,
            lz: zPos,
            sx: w + frameThickness * 2,
            sy: frameThickness,
            sz: frameDepth,
            matrix: parentMatrix,
            r: fr,
            g: fg,
            b: fb,
          },
          {
            lx: 0,
            ly: -h / 2 - frameThickness / 2,
            lz: zPos,
            sx: w + frameThickness * 2,
            sy: frameThickness,
            sz: frameDepth,
            matrix: parentMatrix,
            r: fr,
            g: fg,
            b: fb,
          },
          {
            lx: -w / 2 - frameThickness / 2,
            ly: 0,
            lz: zPos,
            sx: frameThickness,
            sy: h,
            sz: frameDepth,
            matrix: parentMatrix,
            r: fr,
            g: fg,
            b: fb,
          },
          {
            lx: w / 2 + frameThickness / 2,
            ly: 0,
            lz: zPos,
            sx: frameThickness,
            sy: h,
            sz: frameDepth,
            matrix: parentMatrix,
            r: fr,
            g: fg,
            b: fb,
          },
        );

        // 2 Grill bars
        if (type === 'residential') {
          frameBoxes.push(
            {
              lx: 0,
              ly: 0,
              lz: 0.022,
              sx: 0.04,
              sy: h,
              sz: 0.02,
              matrix: parentMatrix,
              r: gr,
              g: gg,
              b: gb,
            },
            {
              lx: 0,
              ly: 0,
              lz: 0.022,
              sx: w,
              sy: 0.04,
              sz: 0.02,
              matrix: parentMatrix,
              r: gr,
              g: gg,
              b: gb,
            },
          );

          if (win.flowerBox) {
            scratchColor.set('#b45309');
            const pr = scratchColor.r;
            const pg = scratchColor.g;
            const pb = scratchColor.b;
            scratchColor.set('#7c2d12');
            const rr = scratchColor.r;
            const rg = scratchColor.g;
            const rb = scratchColor.b;
            scratchColor.set('#15803d');
            const lr = scratchColor.r;
            const lg = scratchColor.g;
            const lb = scratchColor.b;
            scratchColor.set(win.flowerBox.color);
            const f1r = scratchColor.r;
            const f1g = scratchColor.g;
            const f1b = scratchColor.b;
            scratchColor.set(win.flowerBox.accentColor);
            const f2r = scratchColor.r;
            const f2g = scratchColor.g;
            const f2b = scratchColor.b;

            frameBoxes.push(
              // Terracotta planter
              {
                lx: 0,
                ly: -h / 2 - 0.14,
                lz: 0.14,
                sx: w * 0.96,
                sy: 0.22,
                sz: 0.24,
                matrix: parentMatrix,
                r: pr,
                g: pg,
                b: pb,
              },
              // Planter rim
              {
                lx: 0,
                ly: -h / 2 - 0.03,
                lz: 0.14,
                sx: w * 1.04,
                sy: 0.06,
                sz: 0.28,
                matrix: parentMatrix,
                r: rr,
                g: rg,
                b: rb,
              },
              // Green foliage bed
              {
                lx: 0,
                ly: -h / 2 + 0.04,
                lz: 0.14,
                sx: w * 0.88,
                sy: 0.12,
                sz: 0.2,
                matrix: parentMatrix,
                r: lr,
                g: lg,
                b: lb,
              },
              // Left flower tuft
              {
                lx: -0.28,
                ly: -h / 2 + 0.12,
                lz: 0.14,
                sx: 0.13,
                sy: 0.11,
                sz: 0.13,
                matrix: parentMatrix,
                r: f1r,
                g: f1g,
                b: f1b,
              },
              // Center accent flower tuft
              {
                lx: 0,
                ly: -h / 2 + 0.12,
                lz: 0.14,
                sx: 0.13,
                sy: 0.11,
                sz: 0.13,
                matrix: parentMatrix,
                r: f2r,
                g: f2g,
                b: f2b,
              },
              // Right flower tuft
              {
                lx: 0.28,
                ly: -h / 2 + 0.12,
                lz: 0.14,
                sx: 0.13,
                sy: 0.11,
                sz: 0.13,
                matrix: parentMatrix,
                r: f1r,
                g: f1g,
                b: f1b,
              },
            );
          }

          // Instance transform for residential glass pane at local (0, 0, 0.01)
          scratchOffset.set(0, 0, 0.01);
          scratchLocalMat.makeTranslation(scratchOffset.x, scratchOffset.y, scratchOffset.z);
          scratchMat.multiplyMatrices(parentMatrix, scratchLocalMat);
          matrices.push(scratchMat.clone());

          if (scheduleArray) {
            scheduleArray[i * 3] = Math.random() * 1000;
            scheduleArray[i * 3 + 1] = 0.05 + Math.random() * 0.1;
            scheduleArray[i * 3 + 2] = Math.random() * 0.6;
          }
        } else {
          frameBoxes.push(
            {
              lx: 0,
              ly: h * 0.25,
              lz: 0.022,
              sx: w,
              sy: 0.04,
              sz: 0.02,
              matrix: parentMatrix,
              r: gr,
              g: gg,
              b: gb,
            },
            {
              lx: 0,
              ly: -h * 0.25,
              lz: 0.022,
              sx: w,
              sy: 0.04,
              sz: 0.02,
              matrix: parentMatrix,
              r: gr,
              g: gg,
              b: gb,
            },
          );
          glassBoxes.push({
            lx: 0,
            ly: 0,
            lz: 0.01,
            sx: w,
            sy: h,
            sz: 0.02,
            matrix: parentMatrix,
          });
        }
      }

      const fGeom = buildMergedBoxesGeometry(frameBoxes, true);
      let indGlassGeom: THREE.BufferGeometry | null = null;
      let resGlassGeom: THREE.BufferGeometry | null = null;

      if (type === 'industrial') {
        indGlassGeom = buildMergedBoxesGeometry(glassBoxes, false);
      } else {
        resGlassGeom = new THREE.BoxGeometry(w, h, 0.02);
        if (scheduleArray) {
          resGlassGeom.setAttribute(
            'aSchedule',
            new THREE.InstancedBufferAttribute(scheduleArray, 3),
          );
        }
      }

      return {
        frameGeometry: fGeom,
        industrialGlassGeometry: indGlassGeom,
        residentialGlassGeometry: resGlassGeom,
        instanceMatrices: matrices,
      };
    }, [windows, size, type, count]);

  // Per-building materials so Building occlusion fade remains completely independent
  const frameMaterial = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true }), []);

  const glassMaterial = useMemo(() => {
    if (type === 'industrial') {
      const mat = new THREE.MeshStandardMaterial({
        color: '#1e293b',
        emissive: '#e2e8f0',
        emissiveIntensity: 4.0,
        roughness: 0.1,
        metalness: 0.1,
      });
      mat.customProgramCacheKey = () => 'parkubes-industrial-window-v2';
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uForceLit = activeForceLitUniform;
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uForceLit;`,
          )
          .replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
            totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.996, 0.941, 0.541) * 5.5, uForceLit);`,
          );
      };
      return mat;
    }
    const mat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      emissive: '#fbbf24',
      emissiveIntensity: 1.0,
      roughness: 0.1,
      metalness: 0.1,
    });
    mat.customProgramCacheKey = () => 'parkubes-blinking-window-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindowTime = sharedWindowTimeUniform;
      shader.uniforms.uForceLit = activeForceLitUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec3 aSchedule;
          uniform float uWindowTime;
          uniform float uForceLit;
          varying float vWindowGlow;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float wWave = sin(uWindowTime * aSchedule.y + aSchedule.x);
          float baseGlow = smoothstep(aSchedule.z - 0.04, aSchedule.z + 0.06, wWave) * 4.0;
          vWindowGlow = mix(baseGlow, 4.5, uForceLit);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying float vWindowGlow;`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance *= vWindowGlow;`,
        );
    };
    return mat;
  }, [type, activeForceLitUniform]);

  useEffect(() => {
    if (!forceLitUniform) {
      internalForceLitRef.current.value = forceLit ? 1 : 0;
    }
  }, [forceLit, forceLitUniform]);

  useLayoutEffect(() => {
    const mesh = instancedGlassRef.current;
    if (!mesh || instanceMatrices.length === 0) return;
    for (let i = 0; i < instanceMatrices.length; i++) {
      mesh.setMatrixAt(i, instanceMatrices[i]);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere?.();
  }, [instanceMatrices]);

  useEffect(() => {
    return () => {
      frameGeometry?.dispose();
      industrialGlassGeometry?.dispose();
      residentialGlassGeometry?.dispose();
    };
  }, [frameGeometry, industrialGlassGeometry, residentialGlassGeometry]);

  useEffect(() => {
    return () => {
      frameMaterial.dispose();
      glassMaterial.dispose();
    };
  }, [frameMaterial, glassMaterial]);

  if (count === 0 || !frameGeometry) return null;

  return (
    <group userData={{ ignoreRaycast: true, type: 'detail-fade' }}>
      <mesh
        geometry={frameGeometry}
        material={frameMaterial}
        userData={{ ignoreRaycast: true, type: 'detail-fade' }}
      />
      {type === 'industrial' && industrialGlassGeometry && (
        <mesh
          geometry={industrialGlassGeometry}
          material={glassMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
      {type === 'residential' && residentialGlassGeometry && (
        <instancedMesh
          ref={instancedGlassRef}
          args={[residentialGlassGeometry, glassMaterial, count]}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
    </group>
  );
});

export const BlinkingWindow: React.FC<{
  position: [number, number, number];
  rotation: [number, number, number];
  size: number;
  color: string;
  type: 'residential' | 'industrial';
  isCorner?: boolean;
  forceOn?: boolean;
}> = React.memo(({ position, rotation, size, type }) => {
  const groupRef = useRef<THREE.Group>(null!);

  // FIXED: Material properties adjusted to allow emissive light to shine through
  const [material] = useState(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#1e293b'),
        emissive: new THREE.Color(type === 'residential' ? '#fbbf24' : '#e2e8f0'),
        emissiveIntensity: type === 'industrial' ? 4.0 : 0,
        roughness: 0.1,
        metalness: 0.1,
      }),
  );

  // Independent Random Life Cycle
  const schedule = useMemo(() => {
    return {
      offset: Math.random() * 1000,
      speed: type === 'residential' ? 0.05 + Math.random() * 0.1 : 0.0,
      threshold: Math.random() * 0.6,
    };
  }, [type]);

  useFrame((state, delta) => {
    if (material && type === 'residential') {
      const dt = Math.min(delta, 0.1);
      const t = state.clock.elapsedTime;
      const noise = Math.sin(t * schedule.speed + schedule.offset);
      const targetIntensity = noise > schedule.threshold ? 4.0 : 0.0;
      const speed = targetIntensity < 0.1 ? 20.0 : 2.0;
      material.emissiveIntensity = THREE.MathUtils.lerp(
        material.emissiveIntensity,
        targetIntensity,
        Math.min(1, dt * speed),
      );
    }
  });

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  const frameColor = type === 'residential' ? '#4a3018' : '#1f2937';
  const grillColor = type === 'residential' ? '#4a3018' : '#334155';

  const frameDepth = 0.05;
  const frameThickness = 0.06;
  const zPos = frameDepth / 2;

  const w = type === 'residential' ? size : 2.0;
  const h = type === 'residential' ? size : 1.0;

  return (
    <group
      ref={groupRef}
      position={[position[0], position[1], position[2]]}
      rotation={rotation}
      scale={[2, 2, 2]}
      userData={{ ignoreRaycast: true, type: 'detail-fade' }}
    >
      <group position={[0, 0, 0]}>
        <group>
          <mesh position={[0, h / 2 + frameThickness / 2, zPos]} userData={{ type: 'detail-fade' }}>
            <boxGeometry args={[w + frameThickness * 2, frameThickness, frameDepth]} />
            <meshStandardMaterial color={frameColor} />
          </mesh>
          <mesh
            position={[0, -h / 2 - frameThickness / 2, zPos]}
            userData={{ type: 'detail-fade' }}
          >
            <boxGeometry args={[w + frameThickness * 2, frameThickness, frameDepth]} />
            <meshStandardMaterial color={frameColor} />
          </mesh>
          <mesh
            position={[-w / 2 - frameThickness / 2, 0, zPos]}
            userData={{ type: 'detail-fade' }}
          >
            <boxGeometry args={[frameThickness, h, frameDepth]} />
            <meshStandardMaterial color={frameColor} />
          </mesh>
          <mesh position={[w / 2 + frameThickness / 2, 0, zPos]} userData={{ type: 'detail-fade' }}>
            <boxGeometry args={[frameThickness, h, frameDepth]} />
            <meshStandardMaterial color={frameColor} />
          </mesh>
        </group>
        <mesh material={material} position={[0, 0, 0.01]} userData={{ type: 'detail-fade' }}>
          <boxGeometry args={[w, h, 0.02]} />
        </mesh>
        <group position={[0, 0, 0.022]}>
          {type === 'residential' ? (
            <>
              <mesh position={[0, 0, 0]} userData={{ type: 'detail-fade' }}>
                <boxGeometry args={[0.04, h, 0.02]} />
                <meshStandardMaterial color={grillColor} />
              </mesh>
              <mesh position={[0, 0, 0]} userData={{ type: 'detail-fade' }}>
                <boxGeometry args={[w, 0.04, 0.02]} />
                <meshStandardMaterial color={grillColor} />
              </mesh>
            </>
          ) : (
            <>
              <mesh position={[0, h * 0.25, 0]} userData={{ type: 'detail-fade' }}>
                <boxGeometry args={[w, 0.04, 0.02]} />
                <meshStandardMaterial color={grillColor} />
              </mesh>
              <mesh position={[0, -h * 0.25, 0]} userData={{ type: 'detail-fade' }}>
                <boxGeometry args={[w, 0.04, 0.02]} />
                <meshStandardMaterial color={grillColor} />
              </mesh>
            </>
          )}
        </group>
      </group>
    </group>
  );
});
