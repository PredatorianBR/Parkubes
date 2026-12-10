import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { VoxelObject } from '../../types';
import { buildMergedBoxesGeometry, TransformedBoxSpec } from '../../utils/geometryBatch';

const sfPosScratch = new THREE.Vector3();
const sfEulerScratch = new THREE.Euler();
const sfQuatScratch = new THREE.Quaternion();
const unitScaleScratch = new THREE.Vector3(1, 1, 1);
const glareOffsetScratch = new THREE.Vector3();
const glareEulerScratch = new THREE.Euler(0, 0, -0.48);
const glareQuatScratch = new THREE.Quaternion().setFromEuler(glareEulerScratch);
const glareLocalMatScratch = new THREE.Matrix4();
const colorScratch = new THREE.Color();

export const ShopStorefronts: React.FC<{
  storefronts: NonNullable<VoxelObject['storefronts']>;
  forceLit?: boolean;
  forceLitUniform?: { value: number };
}> = React.memo(({ storefronts, forceLit = false, forceLitUniform }) => {
  const internalForceLitRef = useRef({ value: forceLit ? 1 : 0 });
  const activeForceLitUniform = forceLitUniform ?? internalForceLitRef.current;

  useEffect(() => {
    if (!forceLitUniform) {
      internalForceLitRef.current.value = forceLit ? 1 : 0;
    }
  }, [forceLit, forceLitUniform]);

  const { frameAndDecorGeom, glassGeom, glareGeom } = useMemo(() => {
    if (storefronts.length === 0) {
      return {
        frameAndDecorGeom: null,
        glassGeom: null,
        glareGeom: null,
      };
    }

    const decorBoxes: TransformedBoxSpec[] = [];
    const glassBoxes: TransformedBoxSpec[] = [];
    const glareBoxes: TransformedBoxSpec[] = [];

    for (let i = 0; i < storefronts.length; i++) {
      const sf = storefronts[i];
      const w = sf.width;
      const h = sf.height;

      sfPosScratch.set(sf.pos[0], sf.pos[1], sf.pos[2]);
      sfEulerScratch.set(sf.rot[0], sf.rot[1], sf.rot[2]);
      sfQuatScratch.setFromEuler(sfEulerScratch);
      const parentMatrix = new THREE.Matrix4().compose(
        sfPosScratch,
        sfQuatScratch,
        unitScaleScratch,
      );

      const pushDecor = (
        matrix: THREE.Matrix4,
        lx: number,
        ly: number,
        lz: number,
        sx: number,
        sy: number,
        sz: number,
        hex: string,
      ) => {
        colorScratch.set(hex);
        decorBoxes.push({
          lx,
          ly,
          lz,
          sx,
          sy,
          sz,
          matrix,
          r: colorScratch.r,
          g: colorScratch.g,
          b: colorScratch.b,
        });
      };

      // Warm cream interior backing
      pushDecor(
        parentMatrix,
        0,
        0,
        0.016,
        Math.max(0.4, w - 0.14),
        Math.max(0.4, h - 0.14),
        0.02,
        '#fef3c7',
      );

      // Display counter plinth at bottom + mid shelf
      pushDecor(
        parentMatrix,
        0,
        -h / 2 + 0.38,
        0.036,
        Math.max(0.4, w - 0.22),
        0.64,
        0.035,
        '#78350f',
      );
      pushDecor(parentMatrix, 0, 0.16, 0.036, Math.max(0.3, w - 0.32), 0.08, 0.035, '#92400e');

      // Display merchandise tufts sitting on the plinth and mid shelf
      const goodsCount = w >= 4.8 ? 5 : w >= 3.6 ? 4 : 3;
      for (let g = 0; g < goodsCount; g++) {
        const frac = g / (goodsCount - 1) - 0.5;
        const gx = frac * (w * 0.72);
        const col = sf.displayColors[g % sf.displayColors.length];
        const lowerW = 0.26 + (g % 2) * 0.1;
        const lowerH = 0.32 + ((g + 1) % 3) * 0.11;
        pushDecor(parentMatrix, gx, -h / 2 + 0.7 + lowerH * 0.5, 0.048, lowerW, lowerH, 0.032, col);

        const upperCol = sf.displayColors[(g + 1) % sf.displayColors.length];
        const upperW = 0.22 + ((g + 1) % 2) * 0.08;
        const upperH = 0.26 + (g % 2) * 0.12;
        pushDecor(
          parentMatrix,
          gx * 0.92,
          0.2 + upperH * 0.5,
          0.048,
          upperW,
          upperH,
          0.032,
          upperCol,
        );
      }

      // Dark aluminum storefront perimeter & mullions
      pushDecor(parentMatrix, 0, h / 2 + 0.06, 0.08, w + 0.18, 0.14, 0.16, '#1e293b');
      pushDecor(parentMatrix, -(w / 2 + 0.03), 0, 0.08, 0.12, h + 0.12, 0.16, '#1e293b');
      pushDecor(parentMatrix, w / 2 + 0.03, 0, 0.08, 0.12, h + 0.12, 0.16, '#1e293b');
      pushDecor(parentMatrix, 0, h / 2 - 0.56, 0.075, w, 0.07, 0.11, '#1e293b');

      if (w >= 5.6) {
        pushDecor(parentMatrix, -w / 6, 0, 0.075, 0.07, h, 0.11, '#1e293b');
        pushDecor(parentMatrix, w / 6, 0, 0.075, 0.07, h, 0.11, '#1e293b');
      } else if (w >= 4.0) {
        pushDecor(parentMatrix, 0, 0, 0.075, 0.07, h, 0.11, '#1e293b');
      }

      // Protruding windowsill ledge & painted stallriser down to ground
      pushDecor(parentMatrix, 0, -h / 2 - 0.08, 0.12, w + 0.24, 0.16, 0.24, '#334155');
      pushDecor(parentMatrix, 0, -h / 2 - 0.455, 0.05, w + 0.12, 0.59, 0.1, sf.accentColor);

      // Commercial fascia signboard above storefront + door
      if (sf.signPos && sf.signWidth) {
        sfPosScratch.set(sf.signPos[0], sf.signPos[1], sf.signPos[2]);
        const signMatrix = new THREE.Matrix4().compose(
          sfPosScratch,
          sfQuatScratch,
          unitScaleScratch,
        );
        const sw = sf.signWidth;
        pushDecor(signMatrix, 0, 0, 0.07, sw, 0.52, 0.14, sf.accentColor);
        pushDecor(signMatrix, 0, 0.26, 0.085, sw + 0.08, 0.06, 0.17, '#1e293b');
        pushDecor(signMatrix, 0, -0.26, 0.085, sw + 0.08, 0.06, 0.17, '#1e293b');

        const plaqueW = Math.max(1.8, sw * 0.58);
        pushDecor(signMatrix, 0, 0, 0.145, plaqueW, 0.32, 0.04, '#fefce8');
        pushDecor(
          signMatrix,
          0,
          0,
          0.17,
          Math.max(1.2, sw * 0.38),
          0.09,
          0.02,
          sf.displayColors[0],
        );
      }

      // Translucent front vitrine glass pane
      glassBoxes.push({
        lx: 0,
        ly: 0,
        lz: 0.074,
        sx: Math.max(0.4, w - 0.08),
        sy: Math.max(0.4, h - 0.08),
        sz: 0.02,
        matrix: parentMatrix,
      });

      // Two diagonal glass reflection streaks kept well inside the pane
      const streakLen = Math.min(1.85, (w - 0.6) * 0.72, (h - 0.8) * 0.78);
      if (streakLen > 0.35) {
        const streakOffsets = [-Math.min(0.45, w * 0.12), Math.min(0.45, w * 0.12)];
        for (let s = 0; s < streakOffsets.length; s++) {
          glareOffsetScratch.set(streakOffsets[s], s === 0 ? 0.15 : -0.15, 0.088);
          glareLocalMatScratch.compose(glareOffsetScratch, glareQuatScratch, unitScaleScratch);
          const streakMat = new THREE.Matrix4().multiplyMatrices(
            parentMatrix,
            glareLocalMatScratch,
          );
          glareBoxes.push({
            lx: 0,
            ly: 0,
            lz: 0,
            sx: 0.11,
            sy: streakLen,
            sz: 0.01,
            matrix: streakMat,
          });
        }
      }
    }

    return {
      frameAndDecorGeom: decorBoxes.length > 0 ? buildMergedBoxesGeometry(decorBoxes, true) : null,
      glassGeom: glassBoxes.length > 0 ? buildMergedBoxesGeometry(glassBoxes, false) : null,
      glareGeom: glareBoxes.length > 0 ? buildMergedBoxesGeometry(glareBoxes, false) : null,
    };
  }, [storefronts]);

  const frameMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 }),
    [],
  );

  const glassMaterial = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: '#7dd3fc',
      emissive: '#bae6fd',
      emissiveIntensity: 0.22,
      roughness: 0.08,
      metalness: 0.28,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    mat.customProgramCacheKey = () => 'parkubes-shop-glass-v1';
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
          totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.996, 0.941, 0.541) * 4.2, uForceLit);`,
        );
    };
    return mat;
  }, [activeForceLitUniform]);

  const glareMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      frameAndDecorGeom?.dispose();
      glassGeom?.dispose();
      glareGeom?.dispose();
    };
  }, [frameAndDecorGeom, glassGeom, glareGeom]);

  useEffect(() => {
    return () => {
      frameMaterial.dispose();
      glassMaterial.dispose();
      glareMaterial.dispose();
    };
  }, [frameMaterial, glassMaterial, glareMaterial]);

  if (storefronts.length === 0 || !frameAndDecorGeom) return null;

  return (
    <group userData={{ ignoreRaycast: true, type: 'detail-fade' }}>
      <mesh
        geometry={frameAndDecorGeom}
        material={frameMaterial}
        receiveShadow
        userData={{ ignoreRaycast: true, type: 'detail-fade' }}
      />
      {glassGeom && (
        <mesh
          geometry={glassGeom}
          material={glassMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
      {glareGeom && (
        <mesh
          geometry={glareGeom}
          material={glareMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
    </group>
  );
});
