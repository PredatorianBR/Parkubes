import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';

export const GridMaterial: React.FC<{
  color: string;
  showGrid?: boolean;
  floorHeight?: number;
  transparent?: boolean;
  opacity?: number;
  roughness?: number;
  metalness?: number;
}> = React.memo(
  ({
    color,
    showGrid = false,
    floorHeight = 6.0,
    transparent,
    opacity,
    roughness = 1.0,
    metalness = 0.0,
  }) => {
    const material = useMemo(() => {
      const mat = new THREE.MeshStandardMaterial({
        color,
        transparent: transparent ?? false,
        opacity: opacity ?? 1.0,
        roughness,
        metalness,
      });
      mat.userData = {
        showGrid: { value: showGrid ? 1.0 : 0.0 },
        floorHeight: { value: floorHeight },
      };
      mat.customProgramCacheKey = () => 'parkubes-grid-v1';
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.showGrid = mat.userData.showGrid;
        shader.uniforms.floorHeight = mat.userData.floorHeight;

        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>
                varying vec3 vWorldPos;`,
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
                vec4 gridLocalPos = vec4(transformed, 1.0);
                #ifdef USE_INSTANCING
                  gridLocalPos = instanceMatrix * gridLocalPos;
                #endif
                vWorldPos = (modelMatrix * gridLocalPos).xyz;`,
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
                uniform float showGrid;
                uniform float floorHeight;
                varying vec3 vWorldPos;`,
          )
          .replace(
            '#include <fog_fragment>',
            `#include <fog_fragment>
                if (showGrid > 0.5) {
                    vec3 fractPos = fract(vWorldPos);
                    vec3 rawCross = cross(dFdx(vWorldPos), dFdy(vWorldPos));
                    float crossLen = length(rawCross);
                    vec3 wNorm = crossLen > 1e-6 ? abs(rawCross / crossLen) : vec3(0.0, 1.0, 0.0);
                    float lineThickness = 0.05;
                    float isXEdge = (step(fractPos.x, lineThickness) + step(1.0 - lineThickness, fractPos.x)) * step(wNorm.x, 0.5);
                    float isYEdge = (step(fractPos.y, lineThickness) + step(1.0 - lineThickness, fractPos.y)) * step(wNorm.y, 0.5);
                    float isZEdge = (step(fractPos.z, lineThickness) + step(1.0 - lineThickness, fractPos.z)) * step(wNorm.z, 0.5);

                    // Floor division logic
                    float floorMod = mod(vWorldPos.y + 0.01, floorHeight);
                    float isFloor = (step(floorMod, 0.15) + step(floorHeight - 0.15, floorMod)) * step(wNorm.y, 0.5);

                    float grid = clamp(isXEdge + isYEdge + isZEdge, 0.0, 1.0);

                    // Background grid is dark
                    gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.0), grid * 0.8);

                    // Floor lines are distinct (e.g., slightly blue or just brighter)
                    if (isFloor > 0.5) {
                        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.2, 0.5, 1.0), 0.6);
                    }
                }`,
          );
      };
      return mat;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      material.color.set(color);
      if (transparent !== undefined && material.transparent !== transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
      if (opacity !== undefined) material.opacity = opacity;
      material.roughness = roughness;
      material.metalness = metalness;
      material.userData.showGrid.value = showGrid ? 1.0 : 0.0;
      material.userData.floorHeight.value = floorHeight;
    }, [material, color, showGrid, floorHeight, transparent, opacity, roughness, metalness]);

    useEffect(() => {
      return () => {
        material.dispose();
      };
    }, [material]);

    // Attach material to parent mesh
    return <primitive object={material} attach="material" />;
  },
);
