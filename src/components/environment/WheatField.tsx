import React, { useRef, useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { VoxelObject } from '../../types';
import { buildMergedBoxesGeometry } from '../../utils/geometryBatch';

export const WheatField: React.FC<{
  wheatObjects: VoxelObject[];
  playerPos: React.MutableRefObject<THREE.Vector3>;
  aiPos?: React.MutableRefObject<THREE.Vector3>;
  aiVisibleRef?: React.MutableRefObject<boolean>;
  playerSpeedRef?: React.MutableRefObject<number>;
}> = React.memo(({ wheatObjects, playerPos, aiPos, aiVisibleRef, playerSpeedRef }) => {
  const meshRef = useRef<THREE.InstancedMesh>(null!);

  const geometry = useMemo(() => {
    return buildMergedBoxesGeometry([
      { lx: -0.25, ly: 2.1 / 2, lz: -0.1, sx: 0.4, sy: 2.1, sz: 0.4 },
      { lx: 0.25, ly: 2.05 / 2, lz: -0.1, sx: 0.4, sy: 2.05, sz: 0.4 },
      { lx: 0.0, ly: 2.2 / 2, lz: 0.25, sx: 0.4, sy: 2.2, sz: 0.4 },
    ]);
  }, []);

  const { material, uniforms } = useMemo(() => {
    const u = {
      uTime: { value: 0 },
      uPlayerPos: { value: new THREE.Vector3() },
      uPlayerPartRadius: { value: 1.4 },
      uAiPos: { value: new THREE.Vector3(9999, 0, 9999) },
      uAiPartStrength: { value: 0 },
    };
    const mat = new THREE.MeshStandardMaterial({
      color: '#eab308',
      transparent: false,
      opacity: 1.0,
    });
    mat.customProgramCacheKey = () => 'parkubes-wheat-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = u.uTime;
      shader.uniforms.uPlayerPos = u.uPlayerPos;
      shader.uniforms.uPlayerPartRadius = u.uPlayerPartRadius;
      shader.uniforms.uAiPos = u.uAiPos;
      shader.uniforms.uAiPartStrength = u.uAiPartStrength;

      shader.vertexShader = `
            uniform float uTime;
            uniform vec3 uPlayerPos;
            uniform float uPlayerPartRadius;
            uniform vec3 uAiPos;
            uniform float uAiPartStrength;
            ${shader.vertexShader}
        `;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
            #include <begin_vertex>
            vec3 instanceCenter = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
            float h = max(0.0, transformed.y);
            float normH = clamp(h / 2.2, 0.0, 1.0);
            float bendFactor = normH * normH;
            float windStrength = 0.15;
            float windSpeed = 2.5;
            float swayX = sin(uTime * windSpeed + instanceCenter.x * 0.5 + instanceCenter.z * 0.3);
            float swayZ = cos(uTime * (windSpeed * 0.85) + instanceCenter.x * 0.3 + instanceCenter.z * 0.5);
            transformed.x += swayX * windStrength * bendFactor;
            transformed.z += swayZ * windStrength * bendFactor;

            float dist = distance(instanceCenter.xz, uPlayerPos.xz);
            float radius = uPlayerPartRadius;

            if (dist < radius && dist > 0.001) {
                vec2 dir = (instanceCenter.xz - uPlayerPos.xz) / dist;
                float t = 1.0 - (dist / radius);
                float pushForce = t * t * 0.85;
                transformed.x += dir.x * pushForce * bendFactor;
                transformed.z += dir.y * pushForce * bendFactor;
                transformed.y -= pushForce * bendFactor * 0.22;
            }

            if (uAiPartStrength > 0.001) {
                float aiDist = distance(instanceCenter.xz, uAiPos.xz);
                float aiRadius = 1.9;
                if (aiDist < aiRadius && aiDist > 0.001) {
                    vec2 aiDir = (instanceCenter.xz - uAiPos.xz) / aiDist;
                    float at = 1.0 - (aiDist / aiRadius);
                    float aiPush = at * at * 1.1 * uAiPartStrength;
                    transformed.x += aiDir.x * aiPush * bendFactor;
                    transformed.z += aiDir.y * aiPush * bendFactor;
                    transformed.y -= aiPush * bendFactor * 0.35;
                }
            }
            `,
      );
    };
    return { material: mat, uniforms: u };
  }, []);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useEffect(() => {
    if (!meshRef.current || wheatObjects.length === 0) return;

    const dummy = new THREE.Object3D();
    for (let i = 0; i < wheatObjects.length; i++) {
      const obj = wheatObjects[i];
      dummy.position.set(obj.position[0], obj.position[1], obj.position[2]);
      // Wheat instances internally have heights around ~2.1.
      // We apply the scale from levelGen, but divided by the base height.
      dummy.scale.set(obj.scale[0], obj.scale[1] / 2.15, obj.scale[2]);
      dummy.rotation.set(0, obj.rotation || 0, 0);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;
  }, [wheatObjects]);

  useFrame((state, rawDelta) => {
    if (wheatObjects.length === 0) return;
    const dt = Math.min(rawDelta, 0.05);
    uniforms.uTime.value = state.clock.elapsedTime;
    uniforms.uPlayerPos.value.copy(playerPos.current);

    const pSpeed = playerSpeedRef?.current ?? 8.5;
    const targetPlayerRadius = pSpeed <= 5.5 ? 1.95 : 1.4;
    uniforms.uPlayerPartRadius.value +=
      (targetPlayerRadius - uniforms.uPlayerPartRadius.value) * Math.min(1, dt * 8);

    if (aiPos) {
      uniforms.uAiPos.value.copy(aiPos.current);
      const shouldPartForAi = Boolean(aiVisibleRef?.current) && aiPos.current.y < 0.8;
      const targetStrength = shouldPartForAi ? 1.0 : 0.0;
      uniforms.uAiPartStrength.value +=
        (targetStrength - uniforms.uAiPartStrength.value) * Math.min(1, dt * 10);
    }
  });

  if (wheatObjects.length === 0) return null;

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, material, wheatObjects.length]}
      castShadow
      receiveShadow
      frustumCulled={false}
    />
  );
});
