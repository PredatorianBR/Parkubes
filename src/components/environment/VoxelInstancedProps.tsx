import React, { useLayoutEffect, useMemo, useRef, useEffect } from 'react';
import * as THREE from 'three';
import { VoxelObject } from '../../types';
import { FLOOR_HEIGHT } from '../../utils/physics';
import { sharedWindowTimeUniform } from '../../utils/geometryBatch';
import { GridMaterial } from '../GridMaterial';

export const VoxelRuins: React.FC<{ ruins: VoxelObject[]; showGrid?: boolean }> = React.memo(
  ({ ruins, showGrid }) => {
    const meshRef = useRef<THREE.InstancedMesh>(null!);
    const meshTopsRef = useRef<THREE.InstancedMesh>(null!);

    useLayoutEffect(() => {
      if (!meshRef.current || !meshTopsRef.current || ruins.length === 0) return;

      const dummy = new THREE.Object3D();
      const color = new THREE.Color();
      let topIdx = 0;
      for (let i = 0; i < ruins.length; i++) {
        const obj = ruins[i];
        const [sx, sy, sz] = obj.scale;
        color.set(obj.color || '#4b5563');

        dummy.position.set(obj.position[0], obj.position[1], obj.position[2]);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(i, dummy.matrix);
        meshRef.current.setColorAt(i, color);

        dummy.scale.set(sx * 0.4, sy * 0.4, sz * 0.4);
        dummy.position.set(
          obj.position[0] + sx * 0.25,
          obj.position[1] + sy * 0.5,
          obj.position[2] + sz * 0.25,
        );
        dummy.updateMatrix();
        meshTopsRef.current.setMatrixAt(topIdx, dummy.matrix);
        meshTopsRef.current.setColorAt(topIdx++, color);

        dummy.scale.set(sx * 0.3, sy * 0.3, sz * 0.3);
        dummy.position.set(
          obj.position[0] - sx * 0.2,
          obj.position[1] + sy * 0.5,
          obj.position[2] - sz * 0.2,
        );
        dummy.updateMatrix();
        meshTopsRef.current.setMatrixAt(topIdx, dummy.matrix);
        meshTopsRef.current.setColorAt(topIdx++, color);
      }

      meshRef.current.instanceMatrix.needsUpdate = true;
      meshTopsRef.current.instanceMatrix.needsUpdate = true;
      if (meshRef.current.instanceColor) meshRef.current.instanceColor.needsUpdate = true;
      if (meshTopsRef.current.instanceColor) meshTopsRef.current.instanceColor.needsUpdate = true;
    }, [ruins]);

    if (ruins.length === 0) return null;

    return (
      <group>
        <instancedMesh
          ref={meshRef}
          args={[undefined, undefined, ruins.length]}
          castShadow
          receiveShadow
          frustumCulled={false}
        >
          <boxGeometry args={[1, 1, 1]} />
          <GridMaterial
            color="#ffffff"
            showGrid={showGrid}
            floorHeight={FLOOR_HEIGHT}
            transparent={false}
            opacity={1.0}
          />
        </instancedMesh>
        <instancedMesh
          ref={meshTopsRef}
          args={[undefined, undefined, ruins.length * 2]}
          castShadow
          receiveShadow
          frustumCulled={false}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#ffffff" transparent={false} opacity={1.0} />
        </instancedMesh>
      </group>
    );
  },
);

const BUSH_CROWN_PALETTE = ['#16a34a', '#15803d', '#1d6f3c', '#22c55e'] as const;
const BUSH_ACCENT_PALETTE = ['#ef4444', '#f97316', '#facc15', '#f472b6', '#86efac'] as const;

export const VoxelBushes: React.FC<{ bushes: VoxelObject[] }> = React.memo(({ bushes }) => {
  const baseRef = useRef<THREE.InstancedMesh>(null!);
  const crownRef = useRef<THREE.InstancedMesh>(null!);
  const accentRef = useRef<THREE.InstancedMesh>(null!);

  const bushMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({ transparent: false, opacity: 1.0 });
    mat.customProgramCacheKey = () => 'parkubes-bush-sway-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = sharedWindowTimeUniform;
      shader.vertexShader = `uniform float uWindTime;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 bInstPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float bH = max(0.0, transformed.y + 0.5);
        float bPhase = bInstPos.x * 0.37 + bInstPos.z * 0.43;
        transformed.x += sin(uWindTime * 1.9 + bPhase) * 0.045 * bH;
        transformed.z += cos(uWindTime * 1.5 + bPhase * 0.8) * 0.03 * bH;`,
      );
    };
    return mat;
  }, []);

  useEffect(() => () => bushMat.dispose(), [bushMat]);

  useLayoutEffect(() => {
    if (!baseRef.current || !crownRef.current || !accentRef.current || bushes.length === 0) return;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let crownIdx = 0;
    let accentIdx = 0;

    for (let i = 0; i < bushes.length; i++) {
      const obj = bushes[i];
      const [x, , z] = obj.position;
      const [sx, sy, sz] = obj.scale;

      let seed = 0;
      for (let c = 0; c < obj.id.length; c++) {
        seed = (seed * 31 + obj.id.charCodeAt(c)) % 100000;
      }
      const pseudoRandom = (offset: number) => {
        const s = Math.sin(seed + offset * 17.3) * 10000;
        return s - Math.floor(s);
      };

      // Main stepped deep-green voxel bush body
      dummy.position.set(x, sy * 0.39, z);
      dummy.scale.set(sx, sy * 0.78, sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      baseRef.current.setMatrixAt(i, dummy.matrix);
      baseRef.current.setColorAt(i, color.set(obj.color || '#15803d'));

      // Sunlit stepped top crown (top sits flush at sy)
      dummy.position.set(x, sy * 0.79, z);
      dummy.scale.set(sx * 0.78, sy * 0.42, sz * 0.78);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      crownRef.current.setMatrixAt(crownIdx, dummy.matrix);
      crownRef.current.setColorAt(
        crownIdx,
        color.set(BUSH_CROWN_PALETTE[Math.floor(pseudoRandom(1) * BUSH_CROWN_PALETTE.length)]),
      );
      crownIdx++;

      // Two organic side leaf tufts around the bush
      for (let t = 0; t < 2; t++) {
        const ang = pseudoRandom(10 + t) * Math.PI * 2;
        const offR = 0.28 + pseudoRandom(20 + t) * 0.14;
        const tx = x + Math.cos(ang) * sx * offR;
        const tz = z + Math.sin(ang) * sz * offR;
        const tScale = 0.4 + pseudoRandom(30 + t) * 0.1;
        const tH = sy * (0.4 + pseudoRandom(40 + t) * 0.12);
        dummy.position.set(tx, tH * 0.55, tz);
        dummy.scale.set(sx * tScale, tH, sz * tScale);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        crownRef.current.setMatrixAt(crownIdx, dummy.matrix);
        crownRef.current.setColorAt(
          crownIdx,
          color.set(
            BUSH_CROWN_PALETTE[Math.floor(pseudoRandom(50 + t) * BUSH_CROWN_PALETTE.length)],
          ),
        );
        crownIdx++;
      }

      // Subtle berries / blossoms on ~65% of bushes
      if (pseudoRandom(70) < 0.65) {
        const accentCount = pseudoRandom(71) > 0.45 ? 3 : 2;
        const accentColor =
          BUSH_ACCENT_PALETTE[Math.floor(pseudoRandom(72) * BUSH_ACCENT_PALETTE.length)];
        for (let a = 0; a < accentCount; a++) {
          const ang = pseudoRandom(80 + a) * Math.PI * 2;
          const onTop = a === 0 && pseudoRandom(85 + a) > 0.4;
          const ax = onTop
            ? x + (pseudoRandom(90 + a) - 0.5) * sx * 0.42
            : x + Math.cos(ang) * sx * 0.46;
          const az = onTop
            ? z + (pseudoRandom(95 + a) - 0.5) * sz * 0.42
            : z + Math.sin(ang) * sz * 0.46;
          const ay = onTop ? sy * 0.96 : sy * (0.55 + pseudoRandom(99 + a) * 0.25);
          dummy.position.set(ax, ay, az);
          dummy.scale.set(0.16, 0.16, 0.16);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          accentRef.current.setMatrixAt(accentIdx, dummy.matrix);
          accentRef.current.setColorAt(accentIdx, color.set(accentColor));
          accentIdx++;
        }
      }
    }

    baseRef.current.count = bushes.length;
    crownRef.current.count = crownIdx;
    accentRef.current.count = accentIdx;

    baseRef.current.instanceMatrix.needsUpdate = true;
    crownRef.current.instanceMatrix.needsUpdate = true;
    accentRef.current.instanceMatrix.needsUpdate = true;

    if (baseRef.current.instanceColor) baseRef.current.instanceColor.needsUpdate = true;
    if (crownRef.current.instanceColor) crownRef.current.instanceColor.needsUpdate = true;
    if (accentRef.current.instanceColor) accentRef.current.instanceColor.needsUpdate = true;
  }, [bushes]);

  if (bushes.length === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={baseRef}
        args={[undefined, undefined, bushes.length]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial transparent={false} opacity={1.0} />
      </instancedMesh>
      <instancedMesh
        ref={crownRef}
        args={[undefined, undefined, bushes.length * 3]}
        castShadow
        receiveShadow
        frustumCulled={false}
        material={bushMat}
      >
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      <instancedMesh
        ref={accentRef}
        args={[undefined, undefined, bushes.length * 3]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial transparent={false} opacity={1.0} />
      </instancedMesh>
    </group>
  );
});

export const VoxelFences: React.FC<{ fences: VoxelObject[] }> = React.memo(({ fences }) => {
  const postRef = useRef<THREE.InstancedMesh>(null!);
  const railsRef = useRef<THREE.InstancedMesh>(null!);

  useLayoutEffect(() => {
    if (!postRef.current || !railsRef.current || fences.length === 0) return;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let postIdx = 0;
    let railIdx = 0;

    for (let i = 0; i < fences.length; i++) {
      const f = fences[i];
      color.set(f.color || '#d4a373');
      const isPost = f.isPost;
      const railLength = isPost ? 0.25 : 0.5;
      const nPosZ = isPost ? -0.375 : -0.25;
      const sPosZ = isPost ? 0.375 : 0.25;
      const ePosX = isPost ? 0.375 : 0.25;
      const wPosX = isPost ? -0.375 : -0.25;

      if (isPost) {
        dummy.position.set(f.position[0], f.position[1] + 0.75, f.position[2]);
        dummy.scale.set(0.5, 1.5, 0.5);
        dummy.updateMatrix();
        postRef.current.setMatrixAt(postIdx++, dummy.matrix);
      }

      const neighbors = f.neighbors;
      if (neighbors?.n) {
        dummy.scale.set(0.15, 0.15, railLength);
        dummy.position.set(f.position[0], f.position[1] + 1.0, f.position[2] + nPosZ);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
        dummy.position.set(f.position[0], f.position[1] + 0.5, f.position[2] + nPosZ);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
      }
      if (neighbors?.s) {
        dummy.scale.set(0.15, 0.15, railLength);
        dummy.position.set(f.position[0], f.position[1] + 1.0, f.position[2] + sPosZ);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
        dummy.position.set(f.position[0], f.position[1] + 0.5, f.position[2] + sPosZ);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
      }
      if (neighbors?.e) {
        dummy.scale.set(railLength, 0.15, 0.15);
        dummy.position.set(f.position[0] + ePosX, f.position[1] + 1.0, f.position[2]);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
        dummy.position.set(f.position[0] + ePosX, f.position[1] + 0.5, f.position[2]);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
      }
      if (neighbors?.w) {
        dummy.scale.set(railLength, 0.15, 0.15);
        dummy.position.set(f.position[0] + wPosX, f.position[1] + 1.0, f.position[2]);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
        dummy.position.set(f.position[0] + wPosX, f.position[1] + 0.5, f.position[2]);
        dummy.updateMatrix();
        railsRef.current.setMatrixAt(railIdx, dummy.matrix);
        railsRef.current.setColorAt(railIdx++, color);
      }
    }

    postRef.current.count = postIdx;
    railsRef.current.count = railIdx;
    postRef.current.instanceMatrix.needsUpdate = true;
    railsRef.current.instanceMatrix.needsUpdate = true;
    if (railsRef.current.instanceColor) railsRef.current.instanceColor.needsUpdate = true;
  }, [fences]);

  if (fences.length === 0) return null;

  const postColor = '#a16207';

  return (
    <group>
      <instancedMesh
        ref={postRef}
        args={[undefined, undefined, fences.length]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color={postColor} />
      </instancedMesh>
      <instancedMesh
        ref={railsRef}
        args={[undefined, undefined, fences.length * 8]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" />
      </instancedMesh>
    </group>
  );
});

export const VoxelFoliage: React.FC<{ objects: VoxelObject[] }> = React.memo(({ objects }) => {
  const grassRef = useRef<THREE.InstancedMesh>(null!);
  const flowersRef = useRef<THREE.InstancedMesh>(null!);

  const grassMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#3f6212',
      transparent: false,
      opacity: 1.0,
    });
    mat.customProgramCacheKey = () => 'parkubes-grass-sway-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = sharedWindowTimeUniform;
      shader.vertexShader = `uniform float uWindTime;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 gInstPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float gTip = max(0.0, transformed.y + 0.5);
        float gPhase = gInstPos.x * 0.65 + gInstPos.z * 0.55;
        transformed.x += sin(uWindTime * 2.4 + gPhase) * 0.09 * gTip;
        transformed.z += cos(uWindTime * 2.0 + gPhase * 0.9) * 0.06 * gTip;`,
      );
    };
    return mat;
  }, []);

  useEffect(() => () => grassMat.dispose(), [grassMat]);

  const { maxGrass, maxFlowers } = useMemo(() => {
    let g = 0;
    let fl = 0;
    for (let i = 0; i < objects.length; i++) {
      const [sW, , sD] = objects[i].scale;
      const area = Math.max(1, sW * sD);
      const bladesMax = Math.ceil(8 * area + 4);
      const flowersMax = Math.ceil(1 + area * 0.5 + 2);
      g += bladesMax + flowersMax;
      fl += flowersMax;
    }
    return { maxGrass: Math.max(1, g), maxFlowers: Math.max(1, fl) };
  }, [objects]);

  useLayoutEffect(() => {
    if (!grassRef.current || !flowersRef.current || objects.length === 0) return;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let flowerIdx = 0;
    let grassIdx = 0;

    for (let i = 0; i < objects.length; i++) {
      const obj = objects[i];
      const [x, y, z] = obj.position;
      const [sW, sH, sD] = obj.scale;
      let seed = 0;
      for (let c = 0; c < obj.id.length; c++) {
        seed += obj.id.charCodeAt(c);
      }
      const pseudoRandom = (offset: number) => {
        const s = Math.sin(seed + offset) * 10000;
        return s - Math.floor(s);
      };

      const area = sW * sD;
      const blades = Math.floor(8 * area + pseudoRandom(1) * 4);

      for (let b = 0; b < blades && grassIdx < maxGrass; b++) {
        const offX = (pseudoRandom(b * 3) - 0.5) * sW;
        const offZ = (pseudoRandom(b * 3 + 1) - 0.5) * sD;
        const bladeH = (0.3 + pseudoRandom(b + 5) * 0.7) * sH;

        dummy.position.set(x + offX, y + bladeH / 2, z + offZ);
        dummy.scale.set(0.12, bladeH, 0.12);
        dummy.rotation.set(0, pseudoRandom(b + 10) * Math.PI, 0);
        dummy.updateMatrix();
        grassRef.current.setMatrixAt(grassIdx++, dummy.matrix);
      }

      const numFlowers = Math.floor(1 + area * 0.5 + pseudoRandom(20) * 2);
      for (let f = 0; f < numFlowers && flowerIdx < maxFlowers; f++) {
        const offX = (pseudoRandom(f * 4 + 40) - 0.5) * sW * 0.8;
        const offZ = (pseudoRandom(f * 4 + 41) - 0.5) * sD * 0.8;
        const fH = (0.5 + pseudoRandom(f + 42) * 0.5) * sH;

        if (grassIdx < maxGrass) {
          dummy.position.set(x + offX, y + fH / 2, z + offZ);
          dummy.scale.set(0.12, fH, 0.12);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          grassRef.current.setMatrixAt(grassIdx++, dummy.matrix);
        }

        dummy.position.set(x + offX, y + fH + 0.115, z + offZ);
        dummy.scale.set(0.25, 0.25, 0.25);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        flowersRef.current.setMatrixAt(flowerIdx, dummy.matrix);
        flowersRef.current.setColorAt(flowerIdx, color.set(obj.color));
        flowerIdx++;
      }
    }

    grassRef.current.count = grassIdx;
    flowersRef.current.count = flowerIdx;
    grassRef.current.instanceMatrix.needsUpdate = true;
    flowersRef.current.instanceMatrix.needsUpdate = true;
    if (flowersRef.current.instanceColor) flowersRef.current.instanceColor.needsUpdate = true;
  }, [objects, maxGrass, maxFlowers]);

  if (objects.length === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={grassRef}
        args={[undefined, undefined, maxGrass]}
        castShadow
        receiveShadow
        frustumCulled={false}
        material={grassMat}
      >
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      <instancedMesh
        ref={flowersRef}
        args={[undefined, undefined, maxFlowers]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial transparent={false} opacity={1.0} />
      </instancedMesh>
    </group>
  );
});
