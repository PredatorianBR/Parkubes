import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GameStatus, Position, VoxelObject } from '../../types';
import { FLOOR_HEIGHT } from '../../utils/physics';
import { WallAC, RoofAC } from './AcUnits';
import { Chimney } from './Chimney';
import { BuildingDoors } from './Doors';
import { Ladder } from './Ladder';
import { GridMaterial } from '../GridMaterial';
import { BuildingWindows } from './BlinkingWindow';
import { Roof } from './Roof';
import { ShopStorefronts } from './ShopStorefront';

const WIREFRAME_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0.02, 0.02],
  [-0.02, -0.02],
  [0.02, -0.02],
  [-0.02, 0.02],
];

function createLineSegmentsGeometry(shape: THREE.Shape): THREE.BufferGeometry {
  const points = shape.getPoints();
  const segCount = Math.max(0, points.length - 1);
  const vertices = new Float32Array(segCount * WIREFRAME_OFFSETS.length * 6);
  let idx = 0;
  for (let o = 0; o < WIREFRAME_OFFSETS.length; o++) {
    const [ox, oz] = WIREFRAME_OFFSETS[o];
    for (let i = 0; i < segCount; i++) {
      const p1 = points[i];
      const p2 = points[i + 1];
      vertices[idx++] = p1.x + ox;
      vertices[idx++] = 0;
      vertices[idx++] = p1.y + oz;
      vertices[idx++] = p2.x + ox;
      vertices[idx++] = 0;
      vertices[idx++] = p2.y + oz;
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  return geom;
}

function offsetOrthogonalPolygon(points: [number, number][], d: number): [number, number][] {
  const n = points.length;
  if (n < 3) return points;
  const offsetPoints: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const dxIn = curr[0] - prev[0];
    const dzIn = curr[1] - prev[1];
    const lenIn = Math.sqrt(dxIn * dxIn + dzIn * dzIn) || 1;
    const uxIn = dxIn / lenIn;
    const uzIn = dzIn / lenIn;

    const dxOut = next[0] - curr[0];
    const dzOut = next[1] - curr[1];
    const lenOut = Math.sqrt(dxOut * dxOut + dzOut * dzOut) || 1;
    const uxOut = dxOut / lenOut;
    const uzOut = dzOut / lenOut;

    const nxIn = uzIn;
    const nzIn = -uxIn;
    const nxOut = uzOut;
    const nzOut = -uxOut;

    const ox = curr[0] + d * (nxIn + nxOut);
    const oz = curr[1] + d * (nzIn + nzOut);
    offsetPoints.push([ox, oz]);
  }
  return offsetPoints;
}

const BAYER_DITHER_GLSL = `
#include <clipping_planes_fragment>
if (uFadeOpacity < 0.999) {
  if (uFadeOpacity <= 0.001) discard;
  vec2 dPos = floor(mod(gl_FragCoord.xy, 4.0));
  vec4 bRow = dPos.y < 0.5 ? vec4(0.0625, 0.5625, 0.1875, 0.6875)
            : dPos.y < 1.5 ? vec4(0.8125, 0.3125, 0.9375, 0.4375)
            : dPos.y < 2.5 ? vec4(0.2500, 0.7500, 0.1250, 0.6250)
                           : vec4(1.0000, 0.5000, 0.8750, 0.3750);
  float dThresh = dPos.x < 0.5 ? bRow.x
                : dPos.x < 1.5 ? bRow.y
                : dPos.x < 2.5 ? bRow.z
                               : bRow.w;
  if (uFadeOpacity < dThresh) discard;
}
`;

function injectDitherFade(mat: THREE.Material, fadeUniform: { value: number }): void {
  if (mat.userData.__ditherFadePatched) return;
  mat.userData.__ditherFadePatched = true;

  const prevOnBeforeCompile = mat.onBeforeCompile;
  const prevCacheKey = mat.customProgramCacheKey?.bind(mat);

  mat.customProgramCacheKey = () => `${prevCacheKey ? prevCacheKey() : ''}|dither-fade-v1`;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(mat, shader, renderer);
    }
    shader.uniforms.uFadeOpacity = fadeUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFadeOpacity;`,
      )
      .replace('#include <clipping_planes_fragment>', BAYER_DITHER_GLSL);
  };
  mat.needsUpdate = true;
}

export interface BuildingProps {
  id: string;
  occludedBuildingIdsRef: React.MutableRefObject<Set<string>>;
  position: [number, number, number] | THREE.Vector3;
  scale: [number, number, number];
  color: string;
  type: 'box' | 'shop' | 'factory' | 'highrise';
  playerPos?: React.MutableRefObject<THREE.Vector3>;
  playerVel?: React.MutableRefObject<THREE.Vector3>;
  playerLastDir?: React.MutableRefObject<THREE.Vector2>;
  chimney?: { position: [number, number, number]; scale: [number, number, number]; color: string };
  attachedChimneys?: {
    pos: Position;
    scale: Position;
    color: string;
    smoke?: boolean;
    rotation?: number;
  }[];
  acs?: {
    pos: Position;
    scale: Position;
    color: string;
    rotation: number;
    type: 'wall' | 'roof';
  }[];
  awnings?: VoxelObject['awnings'];
  storefronts?: VoxelObject['storefronts'];
  shape?: { active: boolean; points: [number, number][]; mask: boolean[][] };
  windows?: {
    pos: Position;
    rot: [number, number, number];
    flowerBox?: { color: string; accentColor: string };
  }[];
  doors?: {
    pos: Position;
    rot: [number, number, number];
    type?: 'standard' | 'industrial' | 'shop';
  }[];
  ladders?: { pos: Position; rot: [number, number, number]; height: number }[];
  variant?: number;
  isLit?: boolean;
  litBuildingIdRef?: React.MutableRefObject<string | null>;
  litBuildingIdsRef?: React.MutableRefObject<Set<string>>;
  isCooking?: boolean;
  showWireframe?: boolean;
  showGrid?: boolean;
  status?: GameStatus;
  debugMode?: boolean;
  activeLadderPosRef?: React.MutableRefObject<{ x: number; z: number } | null>;
  standingBuildingIdsRef?: React.MutableRefObject<Set<string>>;
}

export const Building: React.FC<BuildingProps> = React.memo(
  ({
    id,
    occludedBuildingIdsRef,
    position,
    scale,
    color,
    type,
    chimney,
    attachedChimneys = [],
    acs = [],
    awnings = [],
    storefronts = [],
    shape,
    windows = [],
    doors = [],
    ladders = [],
    isLit = false,
    litBuildingIdRef,
    litBuildingIdsRef,
    isCooking = false,
    showWireframe = true,
    showGrid = false,
    activeLadderPosRef,
    standingBuildingIdsRef,
  }) => {
    const groupRef = useRef<THREE.Group>(null!);
    const wireframeRef = useRef<THREE.LineSegments>(null!);
    const fillMeshRef = useRef<THREE.Mesh>(null!);
    const doorMarkersRef = useRef<THREE.Group>(null!);
    const detailsGroupRef = useRef<THREE.Group>(null!);
    const laddersGroupRef = useRef<THREE.Group>(null!);
    const doorArrowRefs = useRef<(THREE.Mesh | null)[]>([]);
    const fadeUniformRef = useRef({ value: 1.0 });
    const ladderFadeUniformRef = useRef({ value: 1.0 });
    const forceLitUniformRef = useRef({ value: isLit ? 1 : 0 });
    const hullMaterialsRef = useRef<THREE.Material[]>([]);
    const doorMarkerMaterial = useMemo(
      () =>
        new THREE.MeshBasicMaterial({
          color: '#facc15',
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      [],
    );
    useEffect(() => () => doorMarkerMaterial.dispose(), [doorMarkerMaterial]);
    const ladderMarkerMaterial = useMemo(
      () =>
        new THREE.MeshBasicMaterial({
          color: '#e0f2fe',
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      [],
    );
    useEffect(() => () => ladderMarkerMaterial.dispose(), [ladderMarkerMaterial]);
    const lastSettledOccludedRef = useRef<boolean | null>(null);
    const lastSettledLitRef = useRef(false);
    const lastSettledClimbingRef = useRef(false);
    const unoccludeHoldRef = useRef(0);
    const showWireframeRef = useRef(showWireframe);
    if (showWireframeRef.current !== showWireframe) {
      showWireframeRef.current = showWireframe;
      lastSettledOccludedRef.current = null;
    }
    const [w, h, d] = scale;
    const isFactory = type === 'factory';

    const posArr: [number, number, number] = Array.isArray(position)
      ? position
      : [position.x, position.y, position.z];

    const roofColor = useMemo(() => {
      if (type === 'factory') return '#1f2937';
      if (type === 'shop') return '#334155';
      if (h <= 4) return '#7f1d1d';
      if (h <= 6) return '#475569';
      return '#0f172a';
    }, [type, h]);

    const roofMaterial = useMemo(
      () => new THREE.MeshStandardMaterial({ color: roofColor }),
      [roofColor],
    );
    const roofShadowMaterial = useMemo(
      () => new THREE.MeshStandardMaterial({ color: '#000000', transparent: true, opacity: 0.2 }),
      [],
    );

    useEffect(() => {
      return () => {
        roofMaterial.dispose();
        roofShadowMaterial.dispose();
      };
    }, [roofMaterial, roofShadowMaterial]);

    const parts = useMemo(() => {
      const p: { size: [number, number, number]; pos: [number, number, number] }[] = [];
      if (shape?.active && shape.mask) {
        const { mask } = shape;
        const mWidth = mask.length;
        const mDepth = mask[0].length;

        for (let i = 0; i < mWidth; i++) {
          let j = 0;
          while (j < mDepth) {
            if (mask[i][j]) {
              let runLength = 1;
              while (j + runLength < mDepth && mask[i][j + runLength]) {
                runLength++;
              }
              const bW = 1;
              const bD = runLength;
              const cx = -w / 2 + i + bW / 2;
              const cz = -d / 2 + j + bD / 2;
              p.push({ size: [bW, h, bD], pos: [cx, 0, cz] });
              j += runLength;
            } else {
              j++;
            }
          }
        }
      } else {
        p.push({ size: [w, h, d], pos: [0, 0, 0] });
      }
      return p;
    }, [w, h, d, shape]);

    const { hullGeometry, fillGeometry, wireframeEdges, roofBaseGeometry, roofShadowGeometry } =
      useMemo(() => {
        let hGeom: THREE.BufferGeometry;
        const hw = (w || 1) / 2;
        const hd = (d || 1) / 2;

        const allAtts = [...(attachedChimneys || []), ...(acs || [])];

        interface WallBump {
          min: number;
          max: number;
          depth: number;
        }
        const rightBumps: WallBump[] = [];
        const leftBumps: WallBump[] = [];
        const backBumps: WallBump[] = [];
        const frontBumps: WallBump[] = [];

        allAtts.forEach((att) => {
          if (!att?.pos || !att?.scale) return;
          const [ax, , az] = att.pos as [number, number, number];
          const [rawW, , rawD] = att.scale as [number, number, number];
          if (rawW <= 0 || rawD <= 0) return;

          const rot = att.rotation || 0;
          const isRotated = Math.abs(Math.sin(rot)) > 0.5;
          const aw = isRotated ? rawD : rawW;
          const ad = isRotated ? rawW : rawD;
          const WALL_THRESHOLD = 2.0;

          if (ax > hw - WALL_THRESHOLD && ax + aw / 2 > hw) {
            rightBumps.push({ min: az - ad / 2, max: az + ad / 2, depth: ax + aw / 2 - hw });
          } else if (ax < -hw + WALL_THRESHOLD && ax - aw / 2 < -hw) {
            leftBumps.push({ min: az - ad / 2, max: az + ad / 2, depth: -hw - (ax - aw / 2) });
          } else if (az < -hd + WALL_THRESHOLD && az - ad / 2 < -hd) {
            backBumps.push({ min: ax - aw / 2, max: ax + aw / 2, depth: -hd - (az - ad / 2) });
          } else if (az > hd - WALL_THRESHOLD && az + ad / 2 > hd) {
            frontBumps.push({ min: ax - aw / 2, max: ax + aw / 2, depth: az + ad / 2 - hd });
          }
        });

        backBumps.sort((a, b) => a.min - b.min);
        rightBumps.sort((a, b) => a.min - b.min);
        frontBumps.sort((a, b) => b.max - a.max);
        leftBumps.sort((a, b) => b.max - a.max);

        const footprintShape = new THREE.Shape();
        if (shape?.active && shape.mask) {
          const { mask } = shape;
          const mWidth = mask.length;
          const mDepth = mask[0].length;
          const pad = 2;
          const pWidth = mWidth + 2 * pad;
          const pDepth = mDepth + 2 * pad;
          const paddedMask = Array(pWidth)
            .fill(null)
            .map(() => Array(pDepth).fill(false));
          for (let i = 0; i < mWidth; i++) {
            for (let j = 0; j < mDepth; j++) {
              paddedMask[i + pad][j + pad] = mask[i][j];
            }
          }

          if (attachedChimneys && attachedChimneys.length > 0) {
            attachedChimneys.forEach((att) => {
              if (!att?.pos || !att?.scale) return;
              const [ax, , az] = att.pos as [number, number, number];
              const [aw, , ad] = att.scale as [number, number, number];
              if (aw > 0 && ad > 0) {
                const rot = att.rotation || 0;
                const cos = Math.cos(-rot);
                const sin = Math.sin(-rot);

                for (let pi = 0; pi < pWidth; pi++) {
                  for (let pj = 0; pj < pDepth; pj++) {
                    const px = -hw + (pi - pad) + 0.5;
                    const pz = -hd + (pj - pad) + 0.5;
                    const dx = px - ax;
                    const dz = pz - az;
                    const lx = dx * cos - dz * sin;
                    const lz = dx * sin + dz * cos;
                    if (Math.abs(lx) < aw / 2 + 0.1 && Math.abs(lz) < ad / 2 + 0.1) {
                      paddedMask[pi][pj] = true;
                    }
                  }
                }
              }
            });
          }

          const outlineEdges = new Map<string, [number, number]>();
          const addEdge = (x1: number, z1: number, x2: number, z2: number) => {
            outlineEdges.set(`${x1},${z1}`, [x2, z2]);
          };
          for (let x = 0; x < pWidth; x++) {
            for (let z = 0; z < pDepth; z++) {
              if (paddedMask[x][z]) {
                if (z === 0 || !paddedMask[x][z - 1]) addEdge(x, z, x + 1, z);
                if (x === pWidth - 1 || !paddedMask[x + 1][z]) addEdge(x + 1, z, x + 1, z + 1);
                if (z === pDepth - 1 || !paddedMask[x][z + 1]) addEdge(x + 1, z + 1, x, z + 1);
                if (x === 0 || !paddedMask[x - 1][z]) addEdge(x, z + 1, x, z);
              }
            }
          }

          const points: [number, number][] = [];
          if (outlineEdges.size > 0) {
            const startKey = outlineEdges.keys().next().value;
            let currentKey = startKey;
            const visited = new Set<string>();
            let iterations = 0;
            const maxIter = outlineEdges.size + 10;
            while (currentKey && iterations < maxIter) {
              iterations++;
              if (visited.has(currentKey)) break;
              visited.add(currentKey);
              const [x, z] = currentKey.split(',').map(Number);
              points.push([x, z]);
              const nextNode = outlineEdges.get(currentKey);
              if (!nextNode) break;
              currentKey = `${nextNode[0]},${nextNode[1]}`;
              if (currentKey === startKey) break;
            }
          }

          if (points.length >= 3) {
            const startPt = points[0];
            footprintShape.moveTo(startPt[0] - hw - pad, startPt[1] - hd - pad);
            for (let i = 1; i < points.length; i++) {
              footprintShape.lineTo(points[i][0] - hw - pad, points[i][1] - hd - pad);
            }
            footprintShape.closePath();
          }
        } else if (shape?.active && shape.points && shape.points.length >= 3) {
          const startPt = shape.points[0];
          footprintShape.moveTo(startPt[0] - hw, startPt[1] - hd);
          for (let i = 1; i < shape.points.length; i++) {
            footprintShape.lineTo(shape.points[i][0] - hw, shape.points[i][1] - hd);
          }
          footprintShape.closePath();
        } else {
          footprintShape.moveTo(-hw, -hd);
          backBumps.forEach((bump) => {
            footprintShape.lineTo(bump.min, -hd);
            footprintShape.lineTo(bump.min, -hd - bump.depth);
            footprintShape.lineTo(bump.max, -hd - bump.depth);
            footprintShape.lineTo(bump.max, -hd);
          });
          footprintShape.lineTo(hw, -hd);

          rightBumps.forEach((bump) => {
            footprintShape.lineTo(hw, bump.min);
            footprintShape.lineTo(hw + bump.depth, bump.min);
            footprintShape.lineTo(hw + bump.depth, bump.max);
            footprintShape.lineTo(hw, bump.max);
          });
          footprintShape.lineTo(hw, hd);

          const sortedFrontBumps = [...frontBumps].sort((a, b) => b.min - a.min);
          sortedFrontBumps.forEach((bump) => {
            footprintShape.lineTo(bump.max, hd);
            footprintShape.lineTo(bump.max, hd + bump.depth);
            footprintShape.lineTo(bump.min, hd + bump.depth);
            footprintShape.lineTo(bump.min, hd);
          });
          footprintShape.lineTo(-hw, hd);

          const sortedLeftBumps = [...leftBumps].sort((a, b) => b.min - a.min);
          sortedLeftBumps.forEach((bump) => {
            footprintShape.lineTo(-hw, bump.max);
            footprintShape.lineTo(-hw - bump.depth, bump.max);
            footprintShape.lineTo(-hw - bump.depth, bump.min);
            footprintShape.lineTo(-hw, bump.min);
          });
          footprintShape.lineTo(-hw, -hd);
        }

        const fillGeom = new THREE.ShapeGeometry(footprintShape);
        fillGeom.rotateX(Math.PI / 2);
        const edgesGeom = createLineSegmentsGeometry(footprintShape);

        if (shape?.active && shape.points && shape.points.length >= 3) {
          try {
            const shapeObj = new THREE.Shape();
            const startPt = shape.points[0];
            shapeObj.moveTo(startPt[0], startPt[1]);
            for (let i = 1; i < shape.points.length; i++)
              shapeObj.lineTo(shape.points[i][0], shape.points[i][1]);
            shapeObj.closePath();

            hGeom = new THREE.ExtrudeGeometry(shapeObj, { depth: h || 1, bevelEnabled: false });
            hGeom.rotateX(Math.PI / 2);
            hGeom.translate(-hw, h / 2, -hd);
          } catch {
            hGeom = new THREE.BoxGeometry(w || 1, h || 1, d || 1);
          }
        } else {
          hGeom = new THREE.BoxGeometry(w || 1, h || 1, d || 1);
        }

        let roofBaseGeom: THREE.BufferGeometry | null = null;
        let roofShadowGeom: THREE.BufferGeometry | null = null;

        if (shape?.active && shape.points && shape.points.length >= 3) {
          try {
            const offsetPoints = offsetOrthogonalPolygon(shape.points, 0.2);
            const baseShapeObj = new THREE.Shape();
            baseShapeObj.moveTo(offsetPoints[0][0], offsetPoints[0][1]);
            for (let i = 1; i < offsetPoints.length; i++) {
              baseShapeObj.lineTo(offsetPoints[i][0], offsetPoints[i][1]);
            }
            baseShapeObj.closePath();

            roofBaseGeom = new THREE.ExtrudeGeometry(baseShapeObj, {
              depth: 0.3,
              bevelEnabled: false,
            });
            roofBaseGeom.rotateX(Math.PI / 2);
            roofBaseGeom.translate(-hw, h / 2 + 0.3, -hd);

            const offsetPointsShadow = offsetOrthogonalPolygon(shape.points, 0.1);
            const shadowShapeObj = new THREE.Shape();
            shadowShapeObj.moveTo(offsetPointsShadow[0][0], offsetPointsShadow[0][1]);
            for (let i = 1; i < offsetPointsShadow.length; i++) {
              shadowShapeObj.lineTo(offsetPointsShadow[i][0], offsetPointsShadow[i][1]);
            }
            shadowShapeObj.closePath();

            roofShadowGeom = new THREE.ExtrudeGeometry(shadowShapeObj, {
              depth: 0.05,
              bevelEnabled: false,
            });
            roofShadowGeom.rotateX(Math.PI / 2);
            roofShadowGeom.translate(-hw, h / 2 + 0.325, -hd);
          } catch (e) {
            console.error('Error creating custom roof geometry: ', e);
          }
        }

        return {
          hullGeometry: hGeom,
          fillGeometry: fillGeom,
          wireframeEdges: edgesGeom,
          roofBaseGeometry: roofBaseGeom,
          roofShadowGeometry: roofShadowGeom,
        };
      }, [w, h, d, shape, attachedChimneys, acs]);

    // Dispose generated BufferGeometries on unmount or regeneration to prevent GPU memory leaks
    useEffect(() => {
      return () => {
        hullGeometry.dispose();
        fillGeometry.dispose();
        wireframeEdges.dispose();
        roofBaseGeometry?.dispose();
        roofShadowGeometry?.dispose();
      };
    }, [hullGeometry, fillGeometry, wireframeEdges, roofBaseGeometry, roofShadowGeometry]);

    // Patch every child material ONCE with screen-door Bayer 4x4 dither dissolve so ALL building elements
    // (walls, roofs, lit windows, doors, ACs, chimneys, ladders) dissolve identically in the opaque pass
    // with zero Z-fighting, zero back-side bleed-through, zero emissive desync, and zero runtime recompiles.
    useLayoutEffect(() => {
      if (!groupRef.current) return;
      const hullMats: THREE.Material[] = [];

      groupRef.current.traverse((child) => {
        if (child instanceof THREE.Mesh && child.userData.type !== 'footprint') {
          let partType = child.userData.type;
          let p = child.parent;
          while (!partType && p) {
            if (p.userData && p.userData.type) {
              partType = p.userData.type;
              break;
            }
            p = p.parent;
          }

          const isLadder = partType === 'ladder' || !!child.userData.isLadder;
          const isHull = partType === 'hull';
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          const targetUniform = isLadder ? ladderFadeUniformRef.current : fadeUniformRef.current;

          for (let i = 0; i < materials.length; i++) {
            const mat = materials[i];
            if (!mat) continue;
            injectDitherFade(mat, targetUniform);
            if (isHull) {
              hullMats.push(mat);
            }
          }
        }
      });

      hullMaterialsRef.current = hullMats;
      lastSettledOccludedRef.current = null;
    }, [
      hullGeometry,
      parts,
      windows,
      doors,
      ladders,
      attachedChimneys,
      acs,
      awnings,
      storefronts,
      chimney,
      roofColor,
      type,
    ]);

    const currentOpacity = useRef(1.0);
    const currentWireframeOpacity = useRef(0.0);
    const currentFillOpacity = useRef(0.0);

    const isSingleFloor = h <= FLOOR_HEIGHT + 0.5;
    const outlineColor = isSingleFloor ? '#bae6fd' : '#3b82f6';
    const footprintFillColor = isSingleFloor ? '#7dd3fc' : '#1d4ed8';

    const wireframeMaterial = useMemo(() => {
      return new THREE.LineBasicMaterial({
        color: outlineColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    }, [outlineColor]);

    const fillMaterial = useMemo(() => {
      return new THREE.MeshBasicMaterial({
        color: footprintFillColor,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }, [footprintFillColor]);

    useEffect(() => {
      return () => {
        wireframeMaterial.dispose();
        fillMaterial.dispose();
      };
    }, [wireframeMaterial, fillMaterial]);

    const chimneyPos = useMemo<[number, number, number] | null>(
      () => (chimney ? [0, chimney.position[1] - posArr[1], 0] : null),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [chimney, posArr[1]],
    );

    useFrame((_state, delta) => {
      if (!groupRef.current) return;
      const dt = Math.min(delta, 0.1);

      const isPlayerOnTop = Boolean(standingBuildingIdsRef?.current.has(id));
      const rawOccluded = !isPlayerOnTop && occludedBuildingIdsRef.current.has(id);
      if (isPlayerOnTop) {
        unoccludeHoldRef.current = 0;
      } else if (rawOccluded) {
        unoccludeHoldRef.current = 0.18;
      } else if (unoccludeHoldRef.current > 0) {
        unoccludeHoldRef.current = Math.max(0, unoccludeHoldRef.current - dt);
      }
      const isOccluded = !isPlayerOnTop && (rawOccluded || unoccludeHoldRef.current > 0);
      const currentlyLit =
        (litBuildingIdsRef?.current.has(id) ?? false) ||
        (litBuildingIdRef ? litBuildingIdRef.current === id : isLit);
      let isClimbingThisLadder = false;
      const activeLP = activeLadderPosRef?.current;
      if (activeLP && ladders.length > 0) {
        const bx = posArr[0];
        const bz = posArr[2];
        for (let li = 0; li < ladders.length; li++) {
          const lx = bx + ladders[li].pos[0];
          const lz = bz + ladders[li].pos[2];
          if (Math.hypot(activeLP.x - lx, activeLP.z - lz) < 1.8) {
            isClimbingThisLadder = true;
            break;
          }
        }
      }
      const showWf = showWireframeRef.current;
      const targetOpacity = isOccluded ? 0.0 : 1.0;
      const targetWireframeOpacity = isOccluded && showWf ? 0.95 : 0.0;
      const targetFillOpacity = isOccluded && showWf ? 1.0 : 0.0;

      // Skip all updates when fade, lit state, and ladder climb state have completely settled
      if (
        (rawOccluded || unoccludeHoldRef.current <= 0) &&
        lastSettledOccludedRef.current === isOccluded &&
        lastSettledLitRef.current === currentlyLit &&
        lastSettledClimbingRef.current === isClimbingThisLadder &&
        Math.abs(currentOpacity.current - targetOpacity) < 0.001 &&
        Math.abs(currentWireframeOpacity.current - targetWireframeOpacity) < 0.001 &&
        Math.abs(currentFillOpacity.current - targetFillOpacity) < 0.001
      ) {
        return;
      }

      // Sync lit-windows shader uniform & ground door exit arrows (zero React re-renders)
      forceLitUniformRef.current.value = currentlyLit ? 1 : 0;
      const arrowRotZ = currentlyLit ? -Math.PI / 2 : Math.PI / 2;
      for (let i = 0; i < doorArrowRefs.current.length; i++) {
        const arrow = doorArrowRefs.current[i];
        if (arrow) arrow.rotation.z = arrowRotZ;
      }

      const alpha = Math.min(1, dt * (isOccluded ? 20.0 : isPlayerOnTop ? 26.0 : 13.0));
      const prevOpacity = currentOpacity.current;
      currentOpacity.current = THREE.MathUtils.lerp(prevOpacity, targetOpacity, alpha);
      if (Math.abs(currentOpacity.current - targetOpacity) < 0.02) {
        currentOpacity.current = targetOpacity;
      }

      const buildingVisible = currentOpacity.current > 0.001;
      fadeUniformRef.current.value = currentOpacity.current;
      ladderFadeUniformRef.current.value = isClimbingThisLadder ? 1.0 : currentOpacity.current;

      // Atomically hide/show all building details (roofs, windows, doors, ACs, chimneys) together
      if (detailsGroupRef.current && detailsGroupRef.current.visible !== buildingVisible) {
        detailsGroupRef.current.visible = buildingVisible;
      }
      const ladderVisible = isClimbingThisLadder || buildingVisible;
      if (laddersGroupRef.current && laddersGroupRef.current.visible !== ladderVisible) {
        laddersGroupRef.current.visible = ladderVisible;
      }

      // Keep hull mesh visible even at 0 opacity so its castShadow never disappears;
      // disable colorWrite/depthWrite only at 0 opacity so it stays 100% invisible without blocking depth.
      const hullMats = hullMaterialsRef.current;
      for (let i = 0; i < hullMats.length; i++) {
        const mat = hullMats[i];
        if (mat.colorWrite !== buildingVisible) mat.colorWrite = buildingVisible;
        if (mat.depthWrite !== buildingVisible) mat.depthWrite = buildingVisible;
      }

      currentWireframeOpacity.current = THREE.MathUtils.lerp(
        currentWireframeOpacity.current,
        targetWireframeOpacity,
        alpha,
      );
      if (Math.abs(currentWireframeOpacity.current - targetWireframeOpacity) < 0.01) {
        currentWireframeOpacity.current = targetWireframeOpacity;
      }
      wireframeMaterial.opacity = currentWireframeOpacity.current;
      if (wireframeRef.current) {
        wireframeRef.current.visible = currentWireframeOpacity.current > 0.001;
      }
      doorMarkerMaterial.opacity = currentlyLit
        ? 0.95
        : Math.min(1, currentWireframeOpacity.current * 1.15);
      ladderMarkerMaterial.opacity = Math.min(1, currentWireframeOpacity.current * 1.15);
      if (doorMarkersRef.current) {
        doorMarkersRef.current.visible = currentlyLit || currentWireframeOpacity.current > 0.001;
      }

      currentFillOpacity.current = THREE.MathUtils.lerp(
        currentFillOpacity.current,
        targetFillOpacity,
        alpha,
      );
      if (Math.abs(currentFillOpacity.current - targetFillOpacity) < 0.01) {
        currentFillOpacity.current = targetFillOpacity;
      }
      fillMaterial.opacity = currentFillOpacity.current;
      if (fillMeshRef.current) {
        fillMeshRef.current.visible = currentFillOpacity.current > 0.001;
      }

      if (
        currentOpacity.current === targetOpacity &&
        currentWireframeOpacity.current === targetWireframeOpacity &&
        currentFillOpacity.current === targetFillOpacity
      ) {
        lastSettledOccludedRef.current = isOccluded;
        lastSettledLitRef.current = currentlyLit;
        lastSettledClimbingRef.current = isClimbingThisLadder;
      } else {
        lastSettledOccludedRef.current = null;
      }
    });

    return (
      <group ref={groupRef} position={posArr} userData={{ buildingId: id }}>
        <mesh geometry={hullGeometry} castShadow receiveShadow userData={{ type: 'hull' }}>
          <GridMaterial color={color} showGrid={showGrid} floorHeight={FLOOR_HEIGHT} />
        </mesh>

        <lineSegments
          ref={wireframeRef}
          geometry={wireframeEdges}
          position={[0, -h / 2 + 0.06, 0]}
          visible={false}
        >
          <primitive object={wireframeMaterial} attach="material" />
        </lineSegments>

        <mesh
          ref={fillMeshRef}
          geometry={fillGeometry}
          position={[0, -h / 2 + 0.05, 0]}
          visible={false}
          userData={{ type: 'footprint' }}
        >
          <primitive object={fillMaterial} attach="material" />
        </mesh>

        {(doors.length > 0 || ladders.length > 0) && (
          <group ref={doorMarkersRef} position={[0, -h / 2 + 0.08, 0]} visible={false}>
            {doors.map((door, idx) => {
              const doorW = door.type === 'industrial' ? 3.5 : 1.8;
              return (
                <group
                  key={`door-marker-${idx}`}
                  position={[door.pos[0], 0, door.pos[2]]}
                  rotation={[0, door.rot[1], 0]}
                >
                  {/* Threshold bar along the doorway */}
                  <mesh rotation={[-Math.PI / 2, 0, 0]} userData={{ type: 'footprint' }}>
                    <planeGeometry args={[doorW, 0.36]} />
                    <primitive object={doorMarkerMaterial} attach="material" />
                  </mesh>
                  {/* Arrow pointing inward to enter (when outside) or outward to exit (when inside) */}
                  <mesh
                    ref={(el) => {
                      doorArrowRefs.current[idx] = el;
                    }}
                    position={[0, 0, 0.45]}
                    rotation={[-Math.PI / 2, 0, isLit ? -Math.PI / 2 : Math.PI / 2]}
                    userData={{ type: 'footprint' }}
                  >
                    <circleGeometry args={[0.32, 3]} />
                    <primitive object={doorMarkerMaterial} attach="material" />
                  </mesh>
                </group>
              );
            })}
            {ladders.map((ladder, idx) => (
              <group
                key={`ladder-marker-${idx}`}
                position={[ladder.pos[0], 0, ladder.pos[2]]}
                rotation={[0, ladder.rot[1], 0]}
              >
                {/* Two parallel rails extending outward from the wall */}
                <mesh
                  position={[-0.36, 0, 0.55]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  userData={{ type: 'footprint' }}
                >
                  <planeGeometry args={[0.14, 1.05]} />
                  <primitive object={ladderMarkerMaterial} attach="material" />
                </mesh>
                <mesh
                  position={[0.36, 0, 0.55]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  userData={{ type: 'footprint' }}
                >
                  <planeGeometry args={[0.14, 1.05]} />
                  <primitive object={ladderMarkerMaterial} attach="material" />
                </mesh>
                {/* Three horizontal rungs */}
                {[0.25, 0.55, 0.85].map((rz, rIdx) => (
                  <mesh
                    key={`rung-${rIdx}`}
                    position={[0, 0, rz]}
                    rotation={[-Math.PI / 2, 0, 0]}
                    userData={{ type: 'footprint' }}
                  >
                    <planeGeometry args={[0.72, 0.12]} />
                    <primitive object={ladderMarkerMaterial} attach="material" />
                  </mesh>
                ))}
              </group>
            ))}
          </group>
        )}

        <group ref={detailsGroupRef}>
          {shape?.active &&
          shape.points &&
          shape.points.length >= 3 &&
          roofBaseGeometry &&
          roofShadowGeometry ? (
            <>
              <mesh
                geometry={roofBaseGeometry}
                castShadow={false}
                receiveShadow
                userData={{ type: 'roof' }}
              >
                <primitive object={roofMaterial} attach="material" />
              </mesh>
              <mesh geometry={roofShadowGeometry} castShadow={false} userData={{ type: 'roof' }}>
                <primitive object={roofShadowMaterial} attach="material" />
              </mesh>
            </>
          ) : (
            parts.map((part, i) => (
              <group key={i} position={part.pos}>
                <group position={[0, h / 2, 0]}>
                  <Roof size={part.size} color={roofColor} />
                </group>
              </group>
            ))
          )}

          {windows.length > 0 && (
            <BuildingWindows
              windows={windows}
              size={1.0}
              type={isFactory ? 'industrial' : 'residential'}
              forceLit={isLit}
              forceLitUniform={forceLitUniformRef.current}
            />
          )}

          {doors.length > 0 && <BuildingDoors doors={doors} />}

          {storefronts.length > 0 && (
            <ShopStorefronts
              storefronts={storefronts}
              forceLit={isLit}
              forceLitUniform={forceLitUniformRef.current}
            />
          )}

          <group userData={{ type: 'detail-fade' }}>
            {attachedChimneys.map((item, i) => (
              <Chimney
                key={`chim-${i}`}
                position={item.pos}
                scale={item.scale}
                color={item.color}
                smoke={isFactory ? true : Boolean(item.smoke || isCooking)}
                rotation={item.rotation}
                isIndustrial={isFactory}
                showGrid={showGrid}
              />
            ))}
          </group>

          <group userData={{ type: 'detail-fade' }}>
            {acs.map((item, i) =>
              item.type === 'wall' ? (
                <WallAC
                  key={`ac-${i}`}
                  position={item.pos}
                  scale={item.scale}
                  color={item.color}
                  rotation={item.rotation}
                  showGrid={showGrid}
                />
              ) : (
                <RoofAC
                  key={`ac-${i}`}
                  position={item.pos}
                  scale={item.scale}
                  color={item.color}
                  rotation={item.rotation}
                  showGrid={showGrid}
                />
              ),
            )}
          </group>

          {awnings.length > 0 && (
            <group userData={{ type: 'detail-fade' }}>
              {awnings.map((aw, i) => {
                const rawStripes = Math.max(5, Math.round(aw.width / 0.65));
                const stripes = rawStripes % 2 === 0 ? rawStripes + 1 : rawStripes;
                const stripeW = aw.width / stripes;
                return (
                  <group key={`awning-${i}`} position={aw.pos} rotation={aw.rot}>
                    <group rotation={[0.24, 0, 0]}>
                      {Array.from({ length: stripes }, (_, s) => (
                        <mesh
                          key={`stripe-${s}`}
                          position={[-aw.width / 2 + stripeW * (s + 0.5), 0, 0]}
                          castShadow
                          receiveShadow
                        >
                          <boxGeometry args={[stripeW + 0.01, 0.14, aw.depth]} />
                          <meshStandardMaterial
                            color={s % 2 === 0 ? aw.color : aw.stripeColor}
                            roughness={0.78}
                          />
                        </mesh>
                      ))}
                    </group>
                    <mesh position={[0, -0.32, aw.depth / 2 - 0.05]} castShadow receiveShadow>
                      <boxGeometry args={[aw.width, 0.22, 0.08]} />
                      <meshStandardMaterial color={aw.color} roughness={0.78} />
                    </mesh>
                    <mesh
                      position={[-aw.width * 0.44, -0.25, -aw.depth * 0.14]}
                      rotation={[-0.145, 0, 0]}
                    >
                      <boxGeometry args={[0.1, 0.1, aw.depth * 0.72]} />
                      <meshStandardMaterial color="#1e293b" roughness={0.65} metalness={0.35} />
                    </mesh>
                    {aw.width >= 5.5 && (
                      <mesh position={[0, -0.25, -aw.depth * 0.14]} rotation={[-0.145, 0, 0]}>
                        <boxGeometry args={[0.1, 0.1, aw.depth * 0.72]} />
                        <meshStandardMaterial color="#1e293b" roughness={0.65} metalness={0.35} />
                      </mesh>
                    )}
                    <mesh
                      position={[aw.width * 0.44, -0.25, -aw.depth * 0.14]}
                      rotation={[-0.145, 0, 0]}
                    >
                      <boxGeometry args={[0.1, 0.1, aw.depth * 0.72]} />
                      <meshStandardMaterial color="#1e293b" roughness={0.65} metalness={0.35} />
                    </mesh>
                  </group>
                );
              })}
            </group>
          )}

          {chimney && chimneyPos && (
            <group
              position={[chimney.position[0] - posArr[0], 0, chimney.position[2] - posArr[2]]}
              userData={{ type: 'detail-fade' }}
            >
              <Chimney
                position={chimneyPos}
                scale={chimney.scale}
                color={chimney.color}
                smoke={true}
                isIndustrial={isFactory}
                showGrid={showGrid}
              />
            </group>
          )}
        </group>

        <group ref={laddersGroupRef} userData={{ type: 'detail-fade' }}>
          {ladders.map((item, i) => (
            <Ladder
              key={`ladder-${i}`}
              position={item.pos}
              rotation={item.rot}
              height={item.height}
            />
          ))}
        </group>
      </group>
    );
  },
);
