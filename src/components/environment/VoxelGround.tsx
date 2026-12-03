import React, { useMemo } from 'react';
import * as THREE from 'three';
import { GRID_SCALE, GROUND_DEPTH } from '../../utils/physics';
import {
  buildMergedBoxesGeometry,
  greedyMesh2D,
  TransformedBoxSpec,
} from '../../utils/geometryBatch';

const COLOR_GRASS = new THREE.Color('#22c55e');
const COLOR_STREET = new THREE.Color('#334155');
const COLOR_HARD = new THREE.Color('#475569');

export const VoxelGround: React.FC<{
  size: number;
  waterGrid?: number[][];
  sGrid?: number[][];
  debugMode?: boolean;
  showGrid?: boolean;
}> = React.memo(({ size, waterGrid, sGrid, showGrid }) => {
  const halfSize = Math.floor(size / 2);
  const gridSize = size * GRID_SCALE;
  const cellSize = 1.0 / GRID_SCALE;

  const mergedGeometry = useMemo(() => {
    if (!waterGrid || !sGrid) return null;

    const rects = greedyMesh2D(
      gridSize,
      (x, z) => {
        if (waterGrid[x][z] === 1) return -1;
        const t = sGrid[x][z];
        return t === 3 ? 3 : t === 2 ? 2 : 0;
      },
      (val) => val >= 0,
    );

    if (rects.length === 0) return null;

    const specs: TransformedBoxSpec[] = new Array(rects.length);
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i];
      const tileColor =
        rect.val === 3 ? COLOR_HARD : rect.val === 2 ? COLOR_STREET : COLOR_GRASS;
      const sx = rect.w * cellSize;
      const sz = rect.d * cellSize;
      const lx = (rect.x + rect.w * 0.5) / GRID_SCALE - halfSize;
      const lz = (rect.z + rect.d * 0.5) / GRID_SCALE - halfSize;

      specs[i] = {
        lx,
        ly: -GROUND_DEPTH / 2,
        lz,
        sx,
        sy: GROUND_DEPTH,
        sz,
        r: tileColor.r,
        g: tileColor.g,
        b: tileColor.b,
      };
    }

    return buildMergedBoxesGeometry(specs, true);
  }, [halfSize, waterGrid, sGrid, gridSize, cellSize]);

  React.useEffect(() => {
    return () => {
      if (mergedGeometry) {
        mergedGeometry.dispose();
      }
    };
  }, [mergedGeometry]);

  if (!mergedGeometry) return null;

  return (
    <>
      <mesh geometry={mergedGeometry} receiveShadow frustumCulled={false}>
        <meshStandardMaterial vertexColors={true} />
      </mesh>
      {showGrid && <gridHelper args={[size, size, 0xffffff, 0x555555]} position={[0, 0.05, 0]} />}
    </>
  );
});
