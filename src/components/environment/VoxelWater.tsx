import React, { useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { GRID_SCALE, GROUND_DEPTH, WATER_SURFACE_Y } from '../../utils/physics';
import {
  buildMergedBoxesGeometry,
  greedyMesh2D,
  TransformedBoxSpec,
} from '../../utils/geometryBatch';

function buildMergedQuads(
  quads: {
    v0: [number, number, number];
    v1: [number, number, number];
    v2: [number, number, number];
    v3: [number, number, number];
    n: [number, number, number];
  }[],
): THREE.BufferGeometry | null {
  if (quads.length === 0) return null;
  const vertCount = quads.length * 4;
  const indexCount = quads.length * 6;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const indices = vertCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  let vOff = 0;
  let iOff = 0;
  for (let q = 0; q < quads.length; q++) {
    const quad = quads[q];
    const base = vOff;
    const verts = [quad.v0, quad.v1, quad.v2, quad.v3];
    for (let c = 0; c < 4; c++) {
      const o = vOff * 3;
      positions[o] = verts[c][0];
      positions[o + 1] = verts[c][1];
      positions[o + 2] = verts[c][2];
      normals[o] = quad.n[0];
      normals[o + 1] = quad.n[1];
      normals[o + 2] = quad.n[2];
      vOff++;
    }
    indices[iOff++] = base;
    indices[iOff++] = base + 1;
    indices[iOff++] = base + 2;
    indices[iOff++] = base;
    indices[iOff++] = base + 2;
    indices[iOff++] = base + 3;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

export const VoxelWater: React.FC<{
  size: number;
  waterGrid?: number[][];
  riverOrientation?: number;
  riverFlow?: number;
}> = React.memo(({ size, waterGrid, riverOrientation = -1, riverFlow = 3.0 }) => {
  const foamRef = useRef<THREE.InstancedMesh>(null!);
  const halfSize = Math.floor(size / 2);

  const gridSize = size * GRID_SCALE;
  const cellSize = 1.0 / GRID_SCALE;

  // Foam Particles State
  const maxFoam = 1000;
  const foamParticles = useRef<
    {
      pos: THREE.Vector3;
      vel: THREE.Vector3;
      life: number;
      speed: number;
      scale: number;
      offset: THREE.Vector3;
      type: 'drift' | 'source' | 'exit';
    }[]
  >([]);

  const waterTilesRef = useRef<{ x: number; z: number }[]>([]);
  const edgeTilesRef = useRef<{ x: number; z: number; side: 'N' | 'S' | 'E' | 'W' }[]>([]);
  const sourceTilesRef = useRef<{ x: number; z: number; side: string }[]>([]);
  const exitTilesRef = useRef<{ x: number; z: number; side: string }[]>([]);

  // Build greedy-merged geometries for water surface, bed, and perimeter walls
  const { surfaceGeom, bedGeom, wallGeom } = useMemo(() => {
    if (!waterGrid) return { surfaceGeom: null, bedGeom: null, wallGeom: null };

    const rects = greedyMesh2D(
      gridSize,
      (x, z) => (waterGrid[x][z] === 1 ? 1 : 0),
      (val) => val === 1,
    );

    if (rects.length === 0) {
      return { surfaceGeom: null, bedGeom: null, wallGeom: null };
    }

    const waterDepth = GROUND_DEPTH - 0.2;
    const topY = WATER_SURFACE_Y;
    const botY = topY - waterDepth;

    const surfaceQuads: Parameters<typeof buildMergedQuads>[0] = [];
    const wallQuads: Parameters<typeof buildMergedQuads>[0] = [];
    const bedSpecs: TransformedBoxSpec[] = new Array(rects.length);

    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i];
      const minX = rect.x / GRID_SCALE - halfSize;
      const maxX = (rect.x + rect.w) / GRID_SCALE - halfSize;
      const minZ = rect.z / GRID_SCALE - halfSize;
      const maxZ = (rect.z + rect.d) / GRID_SCALE - halfSize;

      // Top water surface quad (+Y normal)
      surfaceQuads.push({
        v0: [minX, topY, minZ],
        v1: [minX, topY, maxZ],
        v2: [maxX, topY, maxZ],
        v3: [maxX, topY, minZ],
        n: [0, 1, 0],
      });

      // River bed box
      bedSpecs[i] = {
        lx: (minX + maxX) * 0.5,
        ly: -GROUND_DEPTH + 0.25,
        lz: (minZ + maxZ) * 0.5,
        sx: maxX - minX,
        sy: 0.5,
        sz: maxZ - minZ,
      };

      // Map-boundary edge walls for this merged water rectangle
      if (rect.x === 0) {
        wallQuads.push({
          v0: [minX, topY, minZ],
          v1: [minX, botY, minZ],
          v2: [minX, botY, maxZ],
          v3: [minX, topY, maxZ],
          n: [-1, 0, 0],
        });
      }
      if (rect.x + rect.w === gridSize) {
        wallQuads.push({
          v0: [maxX, topY, maxZ],
          v1: [maxX, botY, maxZ],
          v2: [maxX, botY, minZ],
          v3: [maxX, topY, minZ],
          n: [1, 0, 0],
        });
      }
      if (rect.z === 0) {
        wallQuads.push({
          v0: [maxX, topY, minZ],
          v1: [maxX, botY, minZ],
          v2: [minX, botY, minZ],
          v3: [minX, topY, minZ],
          n: [0, 0, -1],
        });
      }
      if (rect.z + rect.d === gridSize) {
        wallQuads.push({
          v0: [minX, topY, maxZ],
          v1: [minX, botY, maxZ],
          v2: [maxX, botY, maxZ],
          v3: [maxX, topY, maxZ],
          n: [0, 0, 1],
        });
      }
    }

    return {
      surfaceGeom: buildMergedQuads(surfaceQuads),
      bedGeom: buildMergedBoxesGeometry(bedSpecs, false),
      wallGeom: buildMergedQuads(wallQuads),
    };
  }, [halfSize, waterGrid, gridSize]);

  useEffect(() => {
    return () => {
      surfaceGeom?.dispose();
      bedGeom?.dispose();
      wallGeom?.dispose();
    };
  }, [surfaceGeom, bedGeom, wallGeom]);

  const waterUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uFlowDir: { value: new THREE.Vector2(0, 1) },
    }),
    [],
  );

  const waterMaterial = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#60a5fa',
      transparent: true,
      opacity: 0.88,
      roughness: 0.05,
      metalness: 0.4,
      emissive: '#1e3a8a',
      emissiveIntensity: 0.3,
      side: THREE.DoubleSide,
      depthWrite: true,
    });
    mat.customProgramCacheKey = () => 'parkubes-water-shimmer-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterTime = waterUniforms.uTime;
      shader.uniforms.uFlowDir = waterUniforms.uFlowDir;
      shader.vertexShader = `varying vec3 vWaterWorldPos;\n${shader.vertexShader}`.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
      shader.fragmentShader = `uniform float uWaterTime;\nuniform vec2 uFlowDir;\nvarying vec3 vWaterWorldPos;\n${shader.fragmentShader}`.replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
        vec2 wUv = vWaterWorldPos.xz - uFlowDir * uWaterTime * 1.4;
        float r1 = sin(wUv.x * 1.7 + wUv.y * 1.1 + uWaterTime * 1.2);
        float r2 = sin(wUv.x * 0.9 - wUv.y * 2.1 - uWaterTime * 1.6);
        float shimmer = smoothstep(0.65, 1.0, (r1 + r2) * 0.5);
        gl_FragColor.rgb += vec3(0.18, 0.28, 0.42) * shimmer * 0.45;`,
      );
    };
    return mat;
  }, [waterUniforms]);

  useEffect(() => {
    return () => {
      waterMaterial.dispose();
    };
  }, [waterMaterial]);

  const currentMaxFoam = Math.min(maxFoam, Math.max(0, Math.floor(100 + riverFlow * 140)));

  const flowVector = useMemo(() => {
    switch (riverOrientation) {
      case 0:
        return new THREE.Vector2(0, 1); // North to South
      case 2:
        return new THREE.Vector2(0, -1); // South to North
      case 3:
        return new THREE.Vector2(1, 0); // West to East
      case 1:
        return new THREE.Vector2(-1, 0); // East to West
      default:
        return new THREE.Vector2(0, 0);
    }
  }, [riverOrientation]);

  // Initialize foam particles and tile refs (skip allocations completely when there is no water)
  useLayoutEffect(() => {
    if (!waterGrid) {
      waterTilesRef.current = [];
      edgeTilesRef.current = [];
      sourceTilesRef.current = [];
      exitTilesRef.current = [];
      foamParticles.current = [];
      return;
    }

    const waterTiles: { x: number; z: number }[] = [];
    const edgeTiles: { x: number; z: number; side: 'N' | 'S' | 'E' | 'W' }[] = [];

    for (let x = 0; x < gridSize; x++) {
      for (let z = 0; z < gridSize; z++) {
        if (waterGrid[x][z] === 1) {
          waterTiles.push({ x, z });
          if (x === 0) edgeTiles.push({ x, z, side: 'W' });
          else if (x === gridSize - 1) edgeTiles.push({ x, z, side: 'E' });
          if (z === 0) edgeTiles.push({ x, z, side: 'N' });
          else if (z === gridSize - 1) edgeTiles.push({ x, z, side: 'S' });
        }
      }
    }

    waterTilesRef.current = waterTiles;
    edgeTilesRef.current = edgeTiles;

    if (waterTiles.length === 0) {
      sourceTilesRef.current = [];
      exitTilesRef.current = [];
      foamParticles.current = [];
      return;
    }

    const sourceSide =
      riverOrientation === 0
        ? 'N'
        : riverOrientation === 2
          ? 'S'
          : riverOrientation === 3
            ? 'W'
            : riverOrientation === 1
              ? 'E'
              : null;
    const exitSide =
      riverOrientation === 0
        ? 'S'
        : riverOrientation === 2
          ? 'N'
          : riverOrientation === 3
            ? 'E'
            : riverOrientation === 1
              ? 'W'
              : null;

    const sourceTiles = edgeTiles.filter((t) => t.side === sourceSide);
    const exitTiles = edgeTiles.filter((t) => t.side === exitSide);
    sourceTilesRef.current = sourceTiles;
    exitTilesRef.current = exitTiles;

    // Distribution: 50% source, 12.5% exit (waterfall), the rest drift
    const sourceCount = Math.floor(currentMaxFoam * 0.5);
    const exitCount = Math.floor(currentMaxFoam * 0.125);

    foamParticles.current = new Array(currentMaxFoam).fill(0).map((_, i) => {
      let type: 'drift' | 'source' | 'exit' = 'drift';
      if (i < sourceCount && sourceTiles.length > 0) type = 'source';
      else if (i < sourceCount + exitCount && exitTiles.length > 0) type = 'exit';

      if (type === 'source') {
        const edge = sourceTiles[Math.floor(Math.random() * sourceTiles.length)];
        let vx = (Math.random() - 0.5) * 2.0;
        let vz = (Math.random() - 0.5) * 2.0;
        const vy = 0.8 + Math.random() * 1.2;

        const logicX = (edge.x + 0.5) / GRID_SCALE - halfSize;
        const logicZ = (edge.z + 0.5) / GRID_SCALE - halfSize;
        let spawnX = logicX;
        let spawnZ = logicZ;

        const push = 2.5 + Math.random() * 2;
        vx += flowVector.x * push;
        vz += flowVector.y * push;
        spawnX -= flowVector.x * 0.2;
        spawnZ -= flowVector.y * 0.2;

        return {
          pos: new THREE.Vector3(spawnX, -0.18, spawnZ),
          vel: new THREE.Vector3(vx, vy, vz),
          life: Math.random(),
          speed: 2.0 + Math.random() * 3.0,
          scale: 0.3 + Math.random() * 0.3,
          offset: new THREE.Vector3(
            (Math.random() - 0.5) * cellSize,
            0,
            (Math.random() - 0.5) * cellSize,
          ),
          type: 'source' as const,
        };
      }

      if (type === 'exit') {
        const edge = exitTiles[Math.floor(Math.random() * exitTiles.length)];
        const logicX = (edge.x + 0.5) / GRID_SCALE - halfSize;
        const logicZ = (edge.z + 0.5) / GRID_SCALE - halfSize;
        return {
          pos: new THREE.Vector3(logicX, -0.18, logicZ),
          vel: new THREE.Vector3(
            (Math.random() - 0.5) * 1.5,
            -2.0 - Math.random() * 3.0,
            (Math.random() - 0.5) * 1.5,
          ),
          life: Math.random(),
          speed: 2.0 + Math.random() * 2.0,
          scale: 0.3 + Math.random() * 0.3,
          offset: new THREE.Vector3(
            (Math.random() - 0.5) * cellSize,
            0,
            (Math.random() - 0.5) * cellSize,
          ),
          type: 'exit' as const,
        };
      }

      // Drift type (floating)
      const tile = waterTiles[Math.floor(Math.random() * waterTiles.length)] || { x: 0, z: 0 };
      return {
        pos: new THREE.Vector3(
          (tile.x + 0.5) / GRID_SCALE - halfSize,
          -0.19,
          (tile.z + 0.5) / GRID_SCALE - halfSize,
        ),
        vel: new THREE.Vector3(0, 0, 0),
        life: Math.random(),
        speed: 1.5 + Math.random() * 2.0,
        scale: 0.2 + Math.random() * 0.4,
        offset: new THREE.Vector3(
          (Math.random() - 0.5) * cellSize,
          0,
          (Math.random() - 0.5) * cellSize,
        ),
        type: 'drift' as const,
      };
    });
  }, [
    size,
    halfSize,
    waterGrid,
    gridSize,
    cellSize,
    riverOrientation,
    riverFlow,
    flowVector,
    currentMaxFoam,
  ]);

  const foamDummy = useMemo(() => new THREE.Object3D(), []);
  const foamRotation = useMemo(() => new THREE.Euler(), []);
  const foamScale = useMemo(() => new THREE.Vector3(), []);

  useFrame((state, delta) => {
    const waterTiles = waterTilesRef.current;
    if (!foamRef.current || !waterGrid || waterTiles.length === 0) return;

    const dt = Math.min(delta, 0.1);
    const elapsed = state.clock.elapsedTime;
    const dummy = foamDummy;
    const sourceTiles = sourceTilesRef.current;
    const exitTiles = exitTilesRef.current;
    const particles = foamParticles.current;

    const flowStrength = Math.max(1.0, riverFlow);
    const speedFactor = flowStrength / 3.0;
    const wobbleStep = 0.6 * dt * speedFactor;
    const count = Math.min(currentMaxFoam, particles.length);

    if (foamRef.current.count !== count) {
      foamRef.current.count = count;
    }

    for (let i = 0; i < count; i++) {
      const p = particles[i];
      p.life += dt * (p.type !== 'drift' ? 1.5 : 0.6);

      const margin = p.type === 'source' || p.type === 'exit' ? 0.5 : 0.0;
      const isOutOfBounds =
        Math.abs(p.pos.x) > halfSize + margin ||
        Math.abs(p.pos.z) > halfSize + margin ||
        p.pos.y < -GROUND_DEPTH;

      if (p.life > 1.0 || isOutOfBounds) {
        p.life = 0;
        if (p.type === 'source' && sourceTiles.length > 0) {
          const edge = sourceTiles[Math.floor(Math.random() * sourceTiles.length)];
          let vx = (Math.random() - 0.5) * 2.0;
          let vz = (Math.random() - 0.5) * 2.0;
          const vy = 0.8 + Math.random() * 1.2;

          const logicX = (edge.x + 0.5) / GRID_SCALE - halfSize;
          const logicZ = (edge.z + 0.5) / GRID_SCALE - halfSize;
          let spawnX = logicX;
          let spawnZ = logicZ;

          const push = 2.5 + Math.random() * 2;
          vx += flowVector.x * push;
          vz += flowVector.y * push;
          spawnX -= flowVector.x * 0.2;
          spawnZ -= flowVector.y * 0.2;

          p.pos.set(spawnX, -0.18, spawnZ);
          p.vel.set(vx, vy, vz);
        } else if (p.type === 'exit' && exitTiles.length > 0) {
          const edge = exitTiles[Math.floor(Math.random() * exitTiles.length)];
          p.pos.set(
            (edge.x + 0.5) / GRID_SCALE - halfSize,
            -0.18,
            (edge.z + 0.5) / GRID_SCALE - halfSize,
          );
          p.vel.set(
            (Math.random() - 0.5) * 1.5,
            -2.0 - Math.random() * 3.0,
            (Math.random() - 0.5) * 1.5,
          );
        } else {
          const tile = waterTiles[Math.floor(Math.random() * waterTiles.length)];
          p.pos.set(
            (tile.x + 0.5) / GRID_SCALE - halfSize,
            -0.17,
            (tile.z + 0.5) / GRID_SCALE - halfSize,
          );
          p.vel.set(0, 0, 0);
        }
      }

      let scaleMult = 1.0;
      if (p.type === 'source' || p.type === 'exit') {
        p.vel.y -= (p.type === 'source' ? 12.0 : 20.0) * dt;
        p.pos.addScaledVector(p.vel, dt * speedFactor);

        scaleMult = 1.1 * (1.1 - p.life * 0.7);
        p.pos.x += Math.sin(elapsed * 4 + i) * wobbleStep;
        p.pos.z += Math.cos(elapsed * 4 + i) * wobbleStep;

        foamRotation.set(0, elapsed * i * 0.1, 0);
        foamScale.set(1, 1, 1);
      } else {
        const movement = (p.speed + 1.0) * speedFactor * dt;
        p.pos.x += flowVector.x * movement;
        p.pos.z += flowVector.y * movement;

        foamRotation.set(-Math.PI / 2, 0, i);
        foamScale.set(1, 1, 0.001);
      }

      const alpha = isOutOfBounds ? 0 : Math.sin(p.life * Math.PI);
      const s = p.scale * scaleMult * (0.8 + 0.2 * Math.sin(elapsed * 4 + i));

      dummy.position.copy(p.pos).add(p.offset);
      dummy.rotation.copy(foamRotation);
      dummy.scale.set(s * alpha * foamScale.x, s * alpha * foamScale.y, s * alpha * foamScale.z);
      dummy.updateMatrix();
      foamRef.current.setMatrixAt(i, dummy.matrix);
    }

    waterUniforms.uTime.value = elapsed;
    waterUniforms.uFlowDir.value.copy(flowVector);
    foamRef.current.instanceMatrix.needsUpdate = true;
  });

  const hasWater = surfaceGeom !== null;
  if (!hasWater) return null;

  return (
    <group>
      {/* River Bed */}
      {bedGeom && (
        <mesh geometry={bedGeom} receiveShadow frustumCulled={false}>
          <meshStandardMaterial color="#5d4037" roughness={0.8} />
        </mesh>
      )}

      {/* Water surface */}
      {surfaceGeom && (
        <mesh
          geometry={surfaceGeom}
          material={waterMaterial}
          receiveShadow={false}
          frustumCulled={false}
        />
      )}

      {/* Water edge walls */}
      {wallGeom && (
        <mesh
          geometry={wallGeom}
          material={waterMaterial}
          receiveShadow={false}
          frustumCulled={false}
        />
      )}

      {/* Dynamic River Foam & Waterfall Mist */}
      <instancedMesh
        ref={foamRef}
        args={[undefined, undefined, maxFoam]}
        frustumCulled={false}
        renderOrder={1}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#bfdbfe" transparent={true} opacity={0.6} depthWrite={false} />
      </instancedMesh>
    </group>
  );
});
