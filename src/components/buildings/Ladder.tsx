import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { buildMergedBoxesGeometry, TransformedBoxSpec } from '../../utils/geometryBatch';

/**
 * Vertical Ladder component for building walls.
 * Renders a pair of side rails with evenly-spaced rungs.
 * The ladder is always 1 voxel wide and extends upward for `height` world units.
 */
export const Ladder: React.FC<{
  position: [number, number, number];
  rotation: [number, number, number];
  height: number;
}> = React.memo(({ position, rotation, height }) => {
  const railColor = '#5a3d1e'; // Dark wood brown
  const rungColor = '#8b6a3e'; // Lighter wood brown

  const { railsGeometry, rungsGeometry } = useMemo(() => {
    // Dimensions (in half-scale since parent group has scale=[2,2,2])
    const railWidth = 0.08;
    const railDepth = 0.08;
    const rungWidth = 0.5;
    const rungHeight = 0.06;
    const rungDepth = 0.09;
    const rungSpacing = 0.28;
    const halfHeight = height / 2 / 2; // divide by 2 for parent scale

    const numRungs = Math.max(2, Math.floor(height / (rungSpacing * 2)));

    const railsGeom = buildMergedBoxesGeometry([
      { lx: -rungWidth / 2, ly: 0, lz: 0, sx: railWidth, sy: halfHeight * 2, sz: railDepth },
      { lx: rungWidth / 2, ly: 0, lz: 0, sx: railWidth, sy: halfHeight * 2, sz: railDepth },
    ]);

    const rungSpecs: TransformedBoxSpec[] = [];
    for (let i = 0; i < numRungs; i++) {
      const t = (i + 0.5) / numRungs;
      const y = -halfHeight + t * (halfHeight * 2);
      rungSpecs.push({ lx: 0, ly: y, lz: 0, sx: rungWidth, sy: rungHeight, sz: rungDepth });
    }
    const rungsGeom = buildMergedBoxesGeometry(rungSpecs);

    return { railsGeometry: railsGeom, rungsGeometry: rungsGeom };
  }, [height]);

  const railMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: railColor, roughness: 0.9 }),
    [railColor],
  );
  const rungMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: rungColor, roughness: 0.85 }),
    [rungColor],
  );

  useEffect(() => {
    return () => {
      railsGeometry.dispose();
      rungsGeometry.dispose();
    };
  }, [railsGeometry, rungsGeometry]);

  useEffect(() => {
    return () => {
      railMaterial.dispose();
      rungMaterial.dispose();
    };
  }, [railMaterial, rungMaterial]);

  return (
    <group
      position={position}
      rotation={rotation}
      scale={[2, 2, 2]}
      userData={{ ignoreRaycast: true, type: 'ladder' }}
    >
      <mesh
        geometry={railsGeometry}
        material={railMaterial}
        castShadow
        receiveShadow
        userData={{ type: 'ladder' }}
      />
      <mesh
        geometry={rungsGeometry}
        material={rungMaterial}
        castShadow
        receiveShadow
        userData={{ type: 'ladder' }}
      />
    </group>
  );
});
