import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { Position } from '../../types';
import { buildMergedBoxesGeometry, TransformedBoxSpec } from '../../utils/geometryBatch';

const doorPosScratch = new THREE.Vector3();
const doorEulerScratch = new THREE.Euler();
const doorQuatScratch = new THREE.Quaternion();
const doorScaleScratch = new THREE.Vector3(2, 2, 2);

const STD_FRAME_COLOR = new THREE.Color('#4a3018');
const IND_FRAME_COLOR = new THREE.Color('#334155');
const IND_RIB_COLOR = new THREE.Color('#64748b');
const SHOP_FRAME_COLOR = new THREE.Color('#1e293b');
const SHOP_KICKPLATE_COLOR = new THREE.Color('#334155');
const SHOP_BAR_COLOR = new THREE.Color('#e2e8f0');
const IND_RIB_YS = [0.25, 0.75, 1.25, -0.25, -0.75, -1.25];

export const BuildingDoors: React.FC<{
  doors: {
    pos: Position;
    rot: [number, number, number];
    type?: 'standard' | 'industrial' | 'shop';
  }[];
}> = React.memo(({ doors }) => {
  const { frameGeom, woodPanelGeom, handleGeom, indPanelGeom, shopGlassGeom } = useMemo(() => {
    if (doors.length === 0) {
      return {
        frameGeom: null,
        woodPanelGeom: null,
        handleGeom: null,
        indPanelGeom: null,
        shopGlassGeom: null,
      };
    }

    const frameBoxes: TransformedBoxSpec[] = [];
    const woodPanelBoxes: TransformedBoxSpec[] = [];
    const handleBoxes: TransformedBoxSpec[] = [];
    const indPanelBoxes: TransformedBoxSpec[] = [];
    const shopGlassBoxes: TransformedBoxSpec[] = [];

    for (let i = 0; i < doors.length; i++) {
      const door = doors[i];
      doorPosScratch.set(door.pos[0], door.pos[1], door.pos[2]);
      doorEulerScratch.set(door.rot[0], door.rot[1], door.rot[2]);
      doorQuatScratch.setFromEuler(doorEulerScratch);
      const m = new THREE.Matrix4().compose(doorPosScratch, doorQuatScratch, doorScaleScratch);

      if (door.type === 'industrial') {
        const frameDepth = 0.06;
        const frameWidth = 0.1;
        const frameZ = frameDepth / 2;
        frameBoxes.push(
          {
            lx: -0.95,
            ly: 0,
            lz: frameZ,
            sx: frameWidth,
            sy: 3.0,
            sz: frameDepth,
            matrix: m,
            r: IND_FRAME_COLOR.r,
            g: IND_FRAME_COLOR.g,
            b: IND_FRAME_COLOR.b,
          },
          {
            lx: 0.95,
            ly: 0,
            lz: frameZ,
            sx: frameWidth,
            sy: 3.0,
            sz: frameDepth,
            matrix: m,
            r: IND_FRAME_COLOR.r,
            g: IND_FRAME_COLOR.g,
            b: IND_FRAME_COLOR.b,
          },
          {
            lx: 0,
            ly: 1.5 - frameWidth / 2,
            lz: frameZ,
            sx: 1.8 + frameWidth * 2,
            sy: frameWidth,
            sz: frameDepth,
            matrix: m,
            r: IND_FRAME_COLOR.r,
            g: IND_FRAME_COLOR.g,
            b: IND_FRAME_COLOR.b,
          },
        );
        for (let r = 0; r < IND_RIB_YS.length; r++) {
          frameBoxes.push({
            lx: 0,
            ly: IND_RIB_YS[r] - 0.2,
            lz: 0.035,
            sx: 1.7,
            sy: 0.02,
            sz: 0.01,
            matrix: m,
            r: IND_RIB_COLOR.r,
            g: IND_RIB_COLOR.g,
            b: IND_RIB_COLOR.b,
          });
        }
        indPanelBoxes.push({
          lx: 0,
          ly: -0.025,
          lz: 0.015,
          sx: 1.8,
          sy: 2.95,
          sz: 0.03,
          matrix: m,
        });
      } else if (door.type === 'shop') {
        const frameDepth = 0.06;
        const frameWidth = 0.06;
        const frameZ = frameDepth / 2;
        frameBoxes.push(
          {
            lx: -0.48,
            ly: 0,
            lz: frameZ,
            sx: frameWidth,
            sy: 2.2,
            sz: frameDepth,
            matrix: m,
            r: SHOP_FRAME_COLOR.r,
            g: SHOP_FRAME_COLOR.g,
            b: SHOP_FRAME_COLOR.b,
          },
          {
            lx: 0.48,
            ly: 0,
            lz: frameZ,
            sx: frameWidth,
            sy: 2.2,
            sz: frameDepth,
            matrix: m,
            r: SHOP_FRAME_COLOR.r,
            g: SHOP_FRAME_COLOR.g,
            b: SHOP_FRAME_COLOR.b,
          },
          {
            lx: 0,
            ly: 1.07,
            lz: frameZ,
            sx: 1.02,
            sy: frameWidth,
            sz: frameDepth,
            matrix: m,
            r: SHOP_FRAME_COLOR.r,
            g: SHOP_FRAME_COLOR.g,
            b: SHOP_FRAME_COLOR.b,
          },
          {
            lx: 0,
            ly: -1.07,
            lz: frameZ,
            sx: 1.02,
            sy: frameWidth,
            sz: frameDepth,
            matrix: m,
            r: SHOP_FRAME_COLOR.r,
            g: SHOP_FRAME_COLOR.g,
            b: SHOP_FRAME_COLOR.b,
          },
          {
            lx: 0,
            ly: -0.78,
            lz: 0.015,
            sx: 0.9,
            sy: 0.54,
            sz: 0.03,
            matrix: m,
            r: SHOP_KICKPLATE_COLOR.r,
            g: SHOP_KICKPLATE_COLOR.g,
            b: SHOP_KICKPLATE_COLOR.b,
          },
          {
            lx: 0,
            ly: -0.08,
            lz: 0.035,
            sx: 0.72,
            sy: 0.055,
            sz: 0.03,
            matrix: m,
            r: SHOP_BAR_COLOR.r,
            g: SHOP_BAR_COLOR.g,
            b: SHOP_BAR_COLOR.b,
          },
          {
            lx: 0.34,
            ly: -0.05,
            lz: 0.038,
            sx: 0.045,
            sy: 0.32,
            sz: 0.03,
            matrix: m,
            r: SHOP_BAR_COLOR.r,
            g: SHOP_BAR_COLOR.g,
            b: SHOP_BAR_COLOR.b,
          },
        );
        shopGlassBoxes.push({
          lx: 0,
          ly: 0.28,
          lz: 0.015,
          sx: 0.88,
          sy: 1.5,
          sz: 0.02,
          matrix: m,
        });
      } else {
        const frameDepth = 0.05;
        const frameWidth = 0.06;
        const frameZ = frameDepth / 2;
        frameBoxes.push(
          {
            lx: -0.48,
            ly: 0,
            lz: frameZ,
            sx: frameWidth,
            sy: 2.2,
            sz: frameDepth,
            matrix: m,
            r: STD_FRAME_COLOR.r,
            g: STD_FRAME_COLOR.g,
            b: STD_FRAME_COLOR.b,
          },
          {
            lx: 0.48,
            ly: 0,
            lz: frameZ,
            sx: frameWidth,
            sy: 2.2,
            sz: frameDepth,
            matrix: m,
            r: STD_FRAME_COLOR.r,
            g: STD_FRAME_COLOR.g,
            b: STD_FRAME_COLOR.b,
          },
          {
            lx: 0,
            ly: 1.1 - frameWidth / 2,
            lz: frameZ,
            sx: 0.9 + frameWidth * 2,
            sy: frameWidth,
            sz: frameDepth,
            matrix: m,
            r: STD_FRAME_COLOR.r,
            g: STD_FRAME_COLOR.g,
            b: STD_FRAME_COLOR.b,
          },
        );
        woodPanelBoxes.push({
          lx: 0,
          ly: -0.025,
          lz: 0.01,
          sx: 0.9,
          sy: 2.15,
          sz: 0.02,
          matrix: m,
        });
        handleBoxes.push({
          lx: 0.35,
          ly: -0.1,
          lz: 0.025,
          sx: 0.1,
          sy: 0.2,
          sz: 0.02,
          matrix: m,
        });
      }
    }

    return {
      frameGeom: frameBoxes.length > 0 ? buildMergedBoxesGeometry(frameBoxes, true) : null,
      woodPanelGeom:
        woodPanelBoxes.length > 0 ? buildMergedBoxesGeometry(woodPanelBoxes, false) : null,
      handleGeom: handleBoxes.length > 0 ? buildMergedBoxesGeometry(handleBoxes, false) : null,
      indPanelGeom:
        indPanelBoxes.length > 0 ? buildMergedBoxesGeometry(indPanelBoxes, false) : null,
      shopGlassGeom:
        shopGlassBoxes.length > 0 ? buildMergedBoxesGeometry(shopGlassBoxes, false) : null,
    };
  }, [doors]);

  const frameMaterial = useMemo(() => new THREE.MeshStandardMaterial({ vertexColors: true }), []);
  const woodMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#8b5a2b', roughness: 0.8 }),
    [],
  );
  const handleMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#fcd34d', metalness: 0.8, roughness: 0.2 }),
    [],
  );
  const indPanelMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.6, roughness: 0.4 }),
    [],
  );
  const shopGlassMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        emissive: '#bae6fd',
        emissiveIntensity: 0.26,
        roughness: 0.1,
        metalness: 0.35,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      frameGeom?.dispose();
      woodPanelGeom?.dispose();
      handleGeom?.dispose();
      indPanelGeom?.dispose();
      shopGlassGeom?.dispose();
    };
  }, [frameGeom, woodPanelGeom, handleGeom, indPanelGeom, shopGlassGeom]);

  useEffect(() => {
    return () => {
      frameMaterial.dispose();
      woodMaterial.dispose();
      handleMaterial.dispose();
      indPanelMaterial.dispose();
      shopGlassMaterial.dispose();
    };
  }, [frameMaterial, woodMaterial, handleMaterial, indPanelMaterial, shopGlassMaterial]);

  if (doors.length === 0) return null;

  return (
    <group userData={{ ignoreRaycast: true, type: 'detail-fade' }}>
      {frameGeom && (
        <mesh
          geometry={frameGeom}
          material={frameMaterial}
          receiveShadow
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
      {woodPanelGeom && (
        <mesh
          geometry={woodPanelGeom}
          material={woodMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
      {handleGeom && (
        <mesh
          geometry={handleGeom}
          material={handleMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
      {indPanelGeom && (
        <mesh
          geometry={indPanelGeom}
          material={indPanelMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
      {shopGlassGeom && (
        <mesh
          geometry={shopGlassGeom}
          material={shopGlassMaterial}
          userData={{ ignoreRaycast: true, type: 'detail-fade' }}
        />
      )}
    </group>
  );
});

export const DoorBlock: React.FC<{
  position: [number, number, number];
  rotation: [number, number, number];
}> = React.memo(({ position, rotation }) => {
  // UPDATED: Darker brown frame, door remains original wood brown
  const frameColor = '#4a3018'; // Darker brown
  const frameDepth = 0.05;
  const frameWidth = 0.06;
  const frameZ = frameDepth / 2;

  return (
    <group
      position={position}
      rotation={rotation}
      scale={[2, 2, 2]}
      userData={{ ignoreRaycast: true, type: 'detail-fade' }}
    >
      {/* Left Jamb */}
      <mesh position={[-0.48, 0, frameZ]} receiveShadow userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[frameWidth, 2.2, frameDepth]} />
        <meshStandardMaterial color={frameColor} />
      </mesh>
      {/* Right Jamb */}
      <mesh position={[0.48, 0, frameZ]} receiveShadow userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[frameWidth, 2.2, frameDepth]} />
        <meshStandardMaterial color={frameColor} />
      </mesh>
      {/* Top Header - Bottom at 1.04 */}
      <mesh
        position={[0, 1.1 - frameWidth / 2, frameZ]}
        receiveShadow
        userData={{ type: 'detail-fade' }}
      >
        <boxGeometry args={[0.9 + frameWidth * 2, frameWidth, frameDepth]} />
        <meshStandardMaterial color={frameColor} />
      </mesh>

      <mesh position={[0, -0.025, 0.01]} userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[0.9, 2.15, 0.02]} />
        {/* Changed to brown wood color and increased roughness */}
        <meshStandardMaterial color="#8b5a2b" roughness={0.8} />
      </mesh>

      {/* Handle */}
      <mesh position={[0.35, -0.1, 0.025]} userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[0.1, 0.2, 0.02]} />
        <meshStandardMaterial color="#fcd34d" metalness={0.8} roughness={0.2} />
      </mesh>
    </group>
  );
});

export const IndustrialDoorBlock: React.FC<{
  position: [number, number, number];
  rotation: [number, number, number];
}> = React.memo(({ position, rotation }) => {
  // UPDATED: Taller door panel
  const frameColor = '#334155';
  const frameDepth = 0.06;
  const frameWidth = 0.1;
  const frameZ = frameDepth / 2;

  return (
    <group
      position={position}
      rotation={rotation}
      scale={[2, 2, 2]}
      userData={{ ignoreRaycast: true, type: 'detail-fade' }}
    >
      {/* Left Jamb */}
      <mesh position={[-0.95, 0, frameZ]} receiveShadow userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[frameWidth, 3.0, frameDepth]} />
        <meshStandardMaterial color={frameColor} />
      </mesh>
      {/* Right Jamb */}
      <mesh position={[0.95, 0, frameZ]} receiveShadow userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[frameWidth, 3.0, frameDepth]} />
        <meshStandardMaterial color={frameColor} />
      </mesh>
      {/* Header - Bottom at 1.4 */}
      <mesh
        position={[0, 1.5 - frameWidth / 2, frameZ]}
        receiveShadow
        userData={{ type: 'detail-fade' }}
      >
        <boxGeometry args={[1.8 + frameWidth * 2, frameWidth, frameDepth]} />
        <meshStandardMaterial color={frameColor} />
      </mesh>

      {/* Panel - Increased Height to 2.95 (Top 1.425) */}
      <mesh position={[0, -0.025, 0.015]} userData={{ type: 'detail-fade' }}>
        <boxGeometry args={[1.8, 2.95, 0.03]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
      </mesh>

      {[0.25, 0.75, 1.25, -0.25, -0.75, -1.25].map((y, i) => (
        <mesh key={i} position={[0, y - 0.2, 0.035]} userData={{ type: 'detail-fade' }}>
          <boxGeometry args={[1.7, 0.02, 0.01]} />
          <meshStandardMaterial color="#64748b" />
        </mesh>
      ))}
    </group>
  );
});
