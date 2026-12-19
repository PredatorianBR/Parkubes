import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { VoxelObject } from '../../types';
import {
  ActiveBinLidState,
  BIN_LID_HINGE_LOCAL_Y,
  BIN_LID_HINGE_RADIUS,
  CAR_ALARM_DURATION,
  STREETLAMP_LIGHT_DECAY,
  STREETLAMP_LIGHT_DISTANCE,
  STREETLAMP_LIGHT_HEIGHT_OFFSET,
  STREETLAMP_LIGHT_INTENSITY,
  STREETLAMP_LIGHT_POOL_SIZE,
  computeBinLidAnimState,
  isCarAlarmHonkActive,
  selectNearestStreetlampIndices,
} from '../../utils/interactiveProps';

const tempObj = new THREE.Object3D();
const parentMat = new THREE.Matrix4();
const localMat = new THREE.Matrix4();
const lidHingeMat = new THREE.Matrix4();
const lidPartMat = new THREE.Matrix4();
const finalMat = new THREE.Matrix4();
const parentPos = new THREE.Vector3();
const parentQuat = new THREE.Quaternion();
const lidHingePos = new THREE.Vector3();
const lidHingeQuat = new THREE.Quaternion();
const oneScale = new THREE.Vector3(1, 1, 1);
const yAxis = new THREE.Vector3(0, 1, 0);
const xAxis = new THREE.Vector3(1, 0, 0);
const tempEuler = new THREE.Euler();
const tempColor = new THREE.Color();
const lampCamDir = new THREE.Vector3();
const lampLightSlotKeys = Array.from({ length: STREETLAMP_LIGHT_POOL_SIZE }, (_, idx) => idx);
const lampNearestIndices = new Int32Array(STREETLAMP_LIGHT_POOL_SIZE);
const lampNearestDistSq = new Float64Array(STREETLAMP_LIGHT_POOL_SIZE);

function setPartMatrix(
  mesh: THREE.InstancedMesh,
  idx: number,
  px: number,
  py: number,
  pz: number,
  rotY: number,
  lx: number,
  ly: number,
  lz: number,
  sx: number,
  sy: number,
  sz: number,
  rx = 0,
  ry = 0,
  rz = 0,
) {
  parentPos.set(px, py, pz);
  parentQuat.setFromAxisAngle(yAxis, rotY);
  parentMat.compose(parentPos, parentQuat, oneScale);

  tempObj.position.set(lx, ly, lz);
  tempEuler.set(rx, ry, rz);
  tempObj.quaternion.setFromEuler(tempEuler);
  tempObj.scale.set(sx, sy, sz);
  tempObj.updateMatrix();
  localMat.copy(tempObj.matrix);

  finalMat.multiplyMatrices(parentMat, localMat);
  mesh.setMatrixAt(idx, finalMat);
}

function setBinLidPartMatrix(
  mesh: THREE.InstancedMesh,
  idx: number,
  px: number,
  py: number,
  pz: number,
  lidYaw: number,
  angle: number,
  liftY: number,
  ox: number,
  oy: number,
  oz: number,
  sx: number,
  sy: number,
  sz: number,
) {
  parentPos.set(px, py, pz);
  parentQuat.setFromAxisAngle(yAxis, lidYaw);
  parentMat.compose(parentPos, parentQuat, oneScale);

  lidHingePos.set(0, BIN_LID_HINGE_LOCAL_Y + liftY, -BIN_LID_HINGE_RADIUS);
  lidHingeQuat.setFromAxisAngle(xAxis, -angle);
  lidHingeMat.compose(lidHingePos, lidHingeQuat, oneScale);

  tempObj.position.set(ox, oy, BIN_LID_HINGE_RADIUS + oz);
  tempObj.quaternion.identity();
  tempObj.scale.set(sx, sy, sz);
  tempObj.updateMatrix();
  lidPartMat.copy(tempObj.matrix);

  finalMat.multiplyMatrices(parentMat, lidHingeMat).multiply(lidPartMat);
  mesh.setMatrixAt(idx, finalMat);
}

// ============================================================================
// 1. Parked Cars with Flashing Triggerable Alarms
// ============================================================================
export const VoxelCars = React.memo(function VoxelCars({
  cars,
  activeCarAlarmsRef,
}: {
  cars: VoxelObject[];
  activeCarAlarmsRef?: React.MutableRefObject<Map<string, number>>;
}) {
  const count = cars.length;
  const bodyRef = useRef<THREE.InstancedMesh>(null);
  const cabinRef = useRef<THREE.InstancedMesh>(null);
  const glassRef = useRef<THREE.InstancedMesh>(null);
  const wheelRef = useRef<THREE.InstancedMesh>(null);
  const hubRef = useRef<THREE.InstancedMesh>(null);
  const trimRef = useRef<THREE.InstancedMesh>(null);
  const headLightRef = useRef<THREE.InstancedMesh>(null);
  const tailLightRef = useRef<THREE.InstancedMesh>(null);
  const hadActiveAlarmRef = useRef(false);

  const carMeta = useMemo(
    () =>
      cars.map((car) => ({
        id: car.id,
        px: car.position[0],
        py: car.position[1],
        pz: car.position[2],
        rotY: car.rotation ?? 0,
        color: car.color,
      })),
    [cars],
  );

  useLayoutEffect(() => {
    if (count === 0) return;

    const body = bodyRef.current;
    const cabin = cabinRef.current;
    const glass = glassRef.current;
    const wheel = wheelRef.current;
    const hub = hubRef.current;
    const trim = trimRef.current;
    const head = headLightRef.current;
    const tail = tailLightRef.current;

    if (!body || !cabin || !glass || !wheel || !hub || !trim || !head || !tail) return;

    for (let i = 0; i < count; i++) {
      const c = carMeta[i];
      tempColor.set(c.color);

      // Chassis
      setPartMatrix(body, i, c.px, c.py, c.pz, c.rotY, 0, -0.34, 0, 5.42, 1.18, 2.74);
      body.setColorAt(i, tempColor);

      // Cabin roof shell
      setPartMatrix(cabin, i, c.px, c.py, c.pz, c.rotY, -0.26, 0.84, 0, 2.92, 1.18, 2.4);
      cabin.setColorAt(i, tempColor);

      // Windshield + rear window & side windows
      setPartMatrix(glass, i * 2, c.px, c.py, c.pz, c.rotY, -0.26, 0.78, 0, 3.02, 0.78, 2.18);
      setPartMatrix(glass, i * 2 + 1, c.px, c.py, c.pz, c.rotY, -0.26, 0.78, 0, 2.18, 0.78, 2.46);

      // 4 Wheels & silver hubcaps
      const wheelOffsets: [number, number][] = [
        [1.72, 1.26],
        [1.72, -1.26],
        [-1.72, 1.26],
        [-1.72, -1.26],
      ];
      for (let w = 0; w < 4; w++) {
        const [wx, wz] = wheelOffsets[w];
        setPartMatrix(wheel, i * 4 + w, c.px, c.py, c.pz, c.rotY, wx, -0.995, wz, 1.04, 0.96, 0.36);
        setPartMatrix(hub, i * 4 + w, c.px, c.py, c.pz, c.rotY, wx, -0.995, wz, 0.52, 0.5, 0.42);
      }

      // Bumpers + front grille (3 instances per car)
      setPartMatrix(trim, i * 3, c.px, c.py, c.pz, c.rotY, 2.74, -0.74, 0, 0.24, 0.36, 2.8);
      setPartMatrix(trim, i * 3 + 1, c.px, c.py, c.pz, c.rotY, -2.74, -0.74, 0, 0.24, 0.36, 2.8);
      setPartMatrix(trim, i * 3 + 2, c.px, c.py, c.pz, c.rotY, 2.73, -0.24, 0, 0.12, 0.52, 1.32);

      // Headlights & Taillights (2 instances per car each)
      for (let s = 0; s < 2; s++) {
        const lz = s === 0 ? 0.92 : -0.92;
        setPartMatrix(head, i * 2 + s, c.px, c.py, c.pz, c.rotY, 2.72, -0.16, lz, 0.14, 0.34, 0.46);
        head.setColorAt(i * 2 + s, tempColor.set('#fef08a'));
        setPartMatrix(
          tail,
          i * 2 + s,
          c.px,
          c.py,
          c.pz,
          c.rotY,
          -2.72,
          -0.16,
          lz,
          0.14,
          0.34,
          0.46,
        );
        tail.setColorAt(i * 2 + s, tempColor.set('#dc2626'));
      }
    }

    body.instanceMatrix.needsUpdate = true;
    if (body.instanceColor) body.instanceColor.needsUpdate = true;
    cabin.instanceMatrix.needsUpdate = true;
    if (cabin.instanceColor) cabin.instanceColor.needsUpdate = true;
    glass.instanceMatrix.needsUpdate = true;
    wheel.instanceMatrix.needsUpdate = true;
    hub.instanceMatrix.needsUpdate = true;
    trim.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    if (head.instanceColor) head.instanceColor.needsUpdate = true;
    tail.instanceMatrix.needsUpdate = true;
    if (tail.instanceColor) tail.instanceColor.needsUpdate = true;
  }, [count, carMeta]);

  useFrame(() => {
    if (count === 0) return;
    const alarms = activeCarAlarmsRef?.current;
    const head = headLightRef.current;
    const tail = tailLightRef.current;
    const body = bodyRef.current;
    const cabin = cabinRef.current;
    const glass = glassRef.current;
    if (!head || !tail) return;

    let anyActive = false;
    if (alarms && alarms.size > 0) {
      for (const remaining of alarms.values()) {
        if (remaining > 0) {
          anyActive = true;
          break;
        }
      }
    }

    if (!anyActive && !hadActiveAlarmRef.current) return;
    hadActiveAlarmRef.current = anyActive;

    for (let i = 0; i < count; i++) {
      const c = carMeta[i];
      const remaining = alarms?.get(c.id) ?? 0;
      const isAlarming = remaining > 0;

      if (isAlarming) {
        const elapsedSec = Math.max(0, CAR_ALARM_DURATION - remaining);
        const honkOn = isCarAlarmHonkActive(elapsedSec);
        const bounceY = honkOn ? Math.sin(elapsedSec * 38.0) * 0.045 : 0;
        const rollZ = honkOn ? Math.sin(elapsedSec * 29.0) * 0.025 : 0;

        for (let s = 0; s < 2; s++) {
          head.setColorAt(i * 2 + s, tempColor.set(honkOn ? '#ffffff' : '#a16207'));
          tail.setColorAt(i * 2 + s, tempColor.set(honkOn ? '#facc15' : '#7f1d1d'));
        }
        if (body && cabin && glass) {
          setPartMatrix(body, i, c.px, c.py + bounceY, c.pz, c.rotY, 0, -0.34, 0, 5.42, 1.18, 2.74, 0, 0, rollZ);
          setPartMatrix(cabin, i, c.px, c.py + bounceY, c.pz, c.rotY, -0.26, 0.84, 0, 2.92, 1.18, 2.4, 0, 0, rollZ);
          setPartMatrix(glass, i * 2, c.px, c.py + bounceY, c.pz, c.rotY, -0.26, 0.78, 0, 3.02, 0.78, 2.18, 0, 0, rollZ);
          setPartMatrix(glass, i * 2 + 1, c.px, c.py + bounceY, c.pz, c.rotY, -0.26, 0.78, 0, 2.18, 0.78, 2.46, 0, 0, rollZ);
        }
      } else {
        for (let s = 0; s < 2; s++) {
          head.setColorAt(i * 2 + s, tempColor.set('#fef08a'));
          tail.setColorAt(i * 2 + s, tempColor.set('#dc2626'));
        }
        if (body && cabin && glass) {
          setPartMatrix(body, i, c.px, c.py, c.pz, c.rotY, 0, -0.34, 0, 5.42, 1.18, 2.74);
          setPartMatrix(cabin, i, c.px, c.py, c.pz, c.rotY, -0.26, 0.84, 0, 2.92, 1.18, 2.4);
          setPartMatrix(glass, i * 2, c.px, c.py, c.pz, c.rotY, -0.26, 0.78, 0, 3.02, 0.78, 2.18);
          setPartMatrix(glass, i * 2 + 1, c.px, c.py, c.pz, c.rotY, -0.26, 0.78, 0, 2.18, 0.78, 2.46);
        }
      }
    }

    if (head.instanceColor) head.instanceColor.needsUpdate = true;
    if (tail.instanceColor) tail.instanceColor.needsUpdate = true;
    if (body) body.instanceMatrix.needsUpdate = true;
    if (cabin) cabin.instanceMatrix.needsUpdate = true;
    if (glass) glass.instanceMatrix.needsUpdate = true;
  });

  if (count === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={bodyRef}
        args={[undefined, undefined, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.42} metalness={0.22} />
      </instancedMesh>
      <instancedMesh
        ref={cabinRef}
        args={[undefined, undefined, count]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.42} metalness={0.22} />
      </instancedMesh>
      <instancedMesh ref={glassRef} args={[undefined, undefined, count * 2]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#bae6fd" roughness={0.18} metalness={0.55} />
      </instancedMesh>
      <instancedMesh
        ref={wheelRef}
        args={[undefined, undefined, count * 4]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#0f172a" roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={hubRef} args={[undefined, undefined, count * 4]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.35} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={trimRef} args={[undefined, undefined, count * 3]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#64748b" roughness={0.5} metalness={0.4} />
      </instancedMesh>
      <instancedMesh
        ref={headLightRef}
        args={[undefined, undefined, count * 2]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      <instancedMesh
        ref={tailLightRef}
        args={[undefined, undefined, count * 2]}
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </group>
  );
});

// ============================================================================
// 2. Farm Tractors Near Fields
// ============================================================================
export const VoxelTractors = React.memo(function VoxelTractors({
  tractors,
}: {
  tractors: VoxelObject[];
}) {
  const count = tractors.length;
  const paintRef = useRef<THREE.InstancedMesh>(null);
  const darkRef = useRef<THREE.InstancedMesh>(null);
  const wheelRef = useRef<THREE.InstancedMesh>(null);
  const rimRef = useRef<THREE.InstancedMesh>(null);
  const glassRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    if (count === 0) return;
    const paint = paintRef.current;
    const dark = darkRef.current;
    const wheel = wheelRef.current;
    const rim = rimRef.current;
    const glass = glassRef.current;
    if (!paint || !dark || !wheel || !rim || !glass) return;

    for (let i = 0; i < count; i++) {
      const t = tractors[i];
      const [px, py, pz] = t.position;
      const rotY = t.rotation ?? 0;
      tempColor.set(t.color);

      // Paint parts: hood, rear body/fenders, cab roof (3 per tractor)
      setPartMatrix(paint, i * 3, px, py, pz, rotY, 1.12, 0.22, 0, 2.94, 1.74, 2.04);
      setPartMatrix(paint, i * 3 + 1, px, py, pz, rotY, -1.38, 0.34, 0, 2.18, 1.42, 3.12);
      setPartMatrix(paint, i * 3 + 2, px, py, pz, rotY, -1.3, 2.165, 0, 2.28, 0.32, 2.68);
      for (let p = 0; p < 3; p++) paint.setColorAt(i * 3 + p, tempColor);

      // Dark metal parts: lower frame, exhaust stack, 4 cab pillars (6 per tractor)
      setPartMatrix(dark, i * 6, px, py, pz, rotY, 0, -0.92, 0, 4.54, 0.96, 1.9);
      setPartMatrix(dark, i * 6 + 1, px, py, pz, rotY, 1.46, 1.5, 0.72, 0.32, 2.1, 0.32);
      setPartMatrix(dark, i * 6 + 2, px, py, pz, rotY, -2.26, 1.525, 1.15, 0.22, 1.06, 0.22);
      setPartMatrix(dark, i * 6 + 3, px, py, pz, rotY, -2.26, 1.525, -1.15, 0.22, 1.06, 0.22);
      setPartMatrix(dark, i * 6 + 4, px, py, pz, rotY, -0.36, 1.525, 1.15, 0.22, 1.06, 0.22);
      setPartMatrix(dark, i * 6 + 5, px, py, pz, rotY, -0.36, 1.525, -1.15, 0.22, 1.06, 0.22);

      // Large rear & smaller front tires + yellow hubs (4 per tractor)
      setPartMatrix(wheel, i * 4, px, py, pz, rotY, -1.38, -1.085, 1.48, 2.48, 2.48, 0.82);
      setPartMatrix(wheel, i * 4 + 1, px, py, pz, rotY, -1.38, -1.085, -1.48, 2.48, 2.48, 0.82);
      setPartMatrix(wheel, i * 4 + 2, px, py, pz, rotY, 1.85, -1.555, 1.38, 1.54, 1.54, 0.58);
      setPartMatrix(wheel, i * 4 + 3, px, py, pz, rotY, 1.85, -1.555, -1.38, 1.54, 1.54, 0.58);

      setPartMatrix(rim, i * 4, px, py, pz, rotY, -1.38, -1.085, 1.48, 1.26, 1.26, 0.9);
      setPartMatrix(rim, i * 4 + 1, px, py, pz, rotY, -1.38, -1.085, -1.48, 1.26, 1.26, 0.9);
      setPartMatrix(rim, i * 4 + 2, px, py, pz, rotY, 1.85, -1.555, 1.38, 0.78, 0.78, 0.66);
      setPartMatrix(rim, i * 4 + 3, px, py, pz, rotY, 1.85, -1.555, -1.38, 0.78, 0.78, 0.66);

      // Front glass windshield
      setPartMatrix(glass, i, px, py, pz, rotY, -0.36, 1.525, 0, 0.16, 0.96, 2.16);
    }

    paint.instanceMatrix.needsUpdate = true;
    if (paint.instanceColor) paint.instanceColor.needsUpdate = true;
    dark.instanceMatrix.needsUpdate = true;
    wheel.instanceMatrix.needsUpdate = true;
    rim.instanceMatrix.needsUpdate = true;
    glass.instanceMatrix.needsUpdate = true;
  }, [count, tractors]);

  if (count === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={paintRef}
        args={[undefined, undefined, count * 3]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.5} metalness={0.2} />
      </instancedMesh>
      <instancedMesh
        ref={darkRef}
        args={[undefined, undefined, count * 6]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1e293b" roughness={0.75} metalness={0.35} />
      </instancedMesh>
      <instancedMesh
        ref={wheelRef}
        args={[undefined, undefined, count * 4]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#0f172a" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={rimRef} args={[undefined, undefined, count * 4]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#facc15" roughness={0.45} metalness={0.3} />
      </instancedMesh>
      <instancedMesh ref={glassRef} args={[undefined, undefined, count]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#bae6fd" roughness={0.2} metalness={0.45} />
      </instancedMesh>
    </group>
  );
});

// ============================================================================
// 3. Shock-Absorbing Dumpsters
// ============================================================================
export const VoxelDumpsters = React.memo(function VoxelDumpsters({
  dumpsters,
}: {
  dumpsters: VoxelObject[];
}) {
  const count = dumpsters.length;
  const binRef = useRef<THREE.InstancedMesh>(null);
  const lidRef = useRef<THREE.InstancedMesh>(null);
  const bagRef = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    if (count === 0) return;
    const bin = binRef.current;
    const lid = lidRef.current;
    const bag = bagRef.current;
    if (!bin || !lid || !bag) return;

    for (let i = 0; i < count; i++) {
      const d = dumpsters[i];
      const [px, py, pz] = d.position;
      const rotY = d.rotation ?? 0;
      tempColor.set(d.color);

      // Tub body + upper collar rim (2 per dumpster)
      setPartMatrix(bin, i * 2, px, py, pz, rotY, 0, -0.18, 0, 3.74, 1.96, 2.58);
      setPartMatrix(bin, i * 2 + 1, px, py, pz, rotY, 0, 0.86, 0, 3.92, 0.24, 2.74);
      bin.setColorAt(i * 2, tempColor);
      bin.setColorAt(i * 2 + 1, tempColor);

      // Base skids + open propped rear lids (4 per dumpster)
      setPartMatrix(lid, i * 4, px, py, pz, rotY, -1.52, -1.23, 0, 0.42, 0.24, 2.6);
      setPartMatrix(lid, i * 4 + 1, px, py, pz, rotY, 1.52, -1.23, 0, 0.42, 0.24, 2.6);
      setPartMatrix(
        lid,
        i * 4 + 2,
        px,
        py,
        pz,
        rotY,
        -0.94,
        1.12,
        -1.16,
        1.76,
        0.12,
        1.12,
        -0.72,
        0,
        0,
      );
      setPartMatrix(
        lid,
        i * 4 + 3,
        px,
        py,
        pz,
        rotY,
        0.94,
        1.12,
        -1.16,
        1.76,
        0.12,
        1.12,
        -0.72,
        0,
        0,
      );

      // Soft trash bags & cardboard box mounds cushioning top (3 per dumpster)
      setPartMatrix(
        bag,
        i * 3,
        px,
        py,
        pz,
        rotY,
        -0.84,
        1.08,
        0.12,
        1.62,
        0.54,
        1.86,
        0.05,
        0.12,
        -0.04,
      );
      bag.setColorAt(i * 3, tempColor.set('#0f172a'));
      setPartMatrix(
        bag,
        i * 3 + 1,
        px,
        py,
        pz,
        rotY,
        0.8,
        1.11,
        -0.04,
        1.68,
        0.58,
        1.78,
        -0.06,
        -0.1,
        0.04,
      );
      bag.setColorAt(i * 3 + 1, tempColor.set('#1e293b'));
      setPartMatrix(
        bag,
        i * 3 + 2,
        px,
        py,
        pz,
        rotY,
        0.08,
        1.12,
        0.48,
        1.16,
        0.52,
        1.02,
        0.08,
        0.25,
        0,
      );
      bag.setColorAt(i * 3 + 2, tempColor.set('#a16207'));
    }

    bin.instanceMatrix.needsUpdate = true;
    if (bin.instanceColor) bin.instanceColor.needsUpdate = true;
    lid.instanceMatrix.needsUpdate = true;
    bag.instanceMatrix.needsUpdate = true;
    if (bag.instanceColor) bag.instanceColor.needsUpdate = true;
  }, [count, dumpsters]);

  if (count === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={binRef}
        args={[undefined, undefined, count * 2]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.62} metalness={0.28} />
      </instancedMesh>
      <instancedMesh
        ref={lidRef}
        args={[undefined, undefined, count * 4]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1e293b" roughness={0.78} />
      </instancedMesh>
      <instancedMesh
        ref={bagRef}
        args={[undefined, undefined, count * 3]}
        castShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.88} />
      </instancedMesh>
    </group>
  );
});

// ============================================================================
// 4. Hollow Semi-Effective Hide Props (Round Metal Bins & Slatted Crates)
// ============================================================================
export const VoxelHideProps = React.memo(function VoxelHideProps({
  hideProps,
  activeBinLidRef,
}: {
  hideProps: VoxelObject[];
  activeBinLidRef?: React.MutableRefObject<ActiveBinLidState | null>;
}) {
  const bins = useMemo(() => hideProps.filter((p) => p.type === 'bin'), [hideProps]);
  const crates = useMemo(() => hideProps.filter((p) => p.type === 'crate'), [hideProps]);
  const binIndexById = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < bins.length; i++) {
      map.set(bins[i].id, i);
    }
    return map;
  }, [bins]);

  const binOuterBodyRef = useRef<THREE.InstancedMesh>(null);
  const binInnerBodyRef = useRef<THREE.InstancedMesh>(null);
  const binBaseRef = useRef<THREE.InstancedMesh>(null);
  const binRimRef = useRef<THREE.InstancedMesh>(null);
  const binDetailRef = useRef<THREE.InstancedMesh>(null);
  const binLidSkirtRef = useRef<THREE.InstancedMesh>(null);
  const binLidDomeRef = useRef<THREE.InstancedMesh>(null);
  const binLidHandleRef = useRef<THREE.InstancedMesh>(null);
  const crateSlatRef = useRef<THREE.InstancedMesh>(null);
  const crateFrameRef = useRef<THREE.InstancedMesh>(null);
  const prevActiveBinIndexRef = useRef(-1);

  const applyLidPose = (
    idx: number,
    bin: VoxelObject,
    lidYaw: number,
    angle: number,
    liftY: number,
  ) => {
    const skirt = binLidSkirtRef.current;
    const dome = binLidDomeRef.current;
    const handle = binLidHandleRef.current;
    if (!skirt || !dome || !handle) return;

    const [px, py, pz] = bin.position;
    setBinLidPartMatrix(skirt, idx, px, py, pz, lidYaw, angle, liftY, 0, 0.02, 0, 1, 1, 1);
    setBinLidPartMatrix(dome, idx, px, py, pz, lidYaw, angle, liftY, 0, 0.16, 0, 1, 1, 1);
    setBinLidPartMatrix(
      handle,
      idx * 3,
      px,
      py,
      pz,
      lidYaw,
      angle,
      liftY,
      -0.24,
      0.28,
      0,
      0.07,
      0.14,
      0.07,
    );
    setBinLidPartMatrix(
      handle,
      idx * 3 + 1,
      px,
      py,
      pz,
      lidYaw,
      angle,
      liftY,
      0.24,
      0.28,
      0,
      0.07,
      0.14,
      0.07,
    );
    setBinLidPartMatrix(
      handle,
      idx * 3 + 2,
      px,
      py,
      pz,
      lidYaw,
      angle,
      liftY,
      0,
      0.35,
      0,
      0.58,
      0.07,
      0.08,
    );
  };

  useLayoutEffect(() => {
    prevActiveBinIndexRef.current = -1;
    const outer = binOuterBodyRef.current;
    const inner = binInnerBodyRef.current;
    const base = binBaseRef.current;
    const rim = binRimRef.current;
    const detail = binDetailRef.current;
    const skirt = binLidSkirtRef.current;
    const dome = binLidDomeRef.current;
    const handle = binLidHandleRef.current;
    if (bins.length > 0 && outer && inner && base && rim && detail && skirt && dome && handle) {
      let detailIdx = 0;
      for (let i = 0; i < bins.length; i++) {
        const b = bins[i];
        const [px, py, pz] = b.position;
        const rotY = b.rotation ?? 0;

        // Open-top tapered cylindrical metal barrel (solid dark interior + base)
        setPartMatrix(outer, i, px, py, pz, rotY, 0, -0.06, 0, 1, 1, 1);
        setPartMatrix(inner, i, px, py, pz, rotY, 0, -0.06, 0, 1, 1, 1);
        setPartMatrix(base, i, px, py, pz, rotY, 0, -1.455, 0, 1, 1, 1);

        // 3 rolled horizontal metallic rings (top lip, middle reinforcement bead, bottom foot)
        setPartMatrix(rim, i * 3, px, py, pz, rotY, 0, 1.38, 0, 1.17, 1.17, 1.15, Math.PI / 2);
        setPartMatrix(rim, i * 3 + 1, px, py, pz, rotY, 0, -0.05, 0, 1.12, 1.12, 0.65, Math.PI / 2);
        setPartMatrix(rim, i * 3 + 2, px, py, pz, rotY, 0, -1.46, 0, 1.04, 1.04, 0.85, Math.PI / 2);

        // 10 vertical corrugation ribs tilted along the barrel taper (YXZ order aligns Ry then Rx outward)
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2;
          const r = 1.125;
          parentPos.set(px, py, pz);
          parentQuat.setFromAxisAngle(yAxis, rotY);
          parentMat.compose(parentPos, parentQuat, oneScale);

          tempObj.position.set(Math.sin(a) * r, -0.06, Math.cos(a) * r);
          tempEuler.set(0.049, a, 0, 'YXZ');
          tempObj.quaternion.setFromEuler(tempEuler);
          tempObj.scale.set(0.09, 2.46, 0.07);
          tempObj.updateMatrix();
          localMat.copy(tempObj.matrix);

          finalMat.multiplyMatrices(parentMat, localMat);
          detail.setMatrixAt(detailIdx++, finalMat);
        }

        // 2 side carry handles (+X and -X)
        for (const side of [-1, 1]) {
          setPartMatrix(
            detail,
            detailIdx++,
            px,
            py,
            pz,
            rotY,
            side * 1.24,
            0.72,
            0,
            0.07,
            0.08,
            0.56,
          );
          setPartMatrix(
            detail,
            detailIdx++,
            px,
            py,
            pz,
            rotY,
            side * 1.18,
            0.72,
            0.24,
            0.14,
            0.08,
            0.07,
          );
          setPartMatrix(
            detail,
            detailIdx++,
            px,
            py,
            pz,
            rotY,
            side * 1.18,
            0.72,
            -0.24,
            0.14,
            0.08,
            0.07,
          );
        }

        // Initialize closed metal lid resting flush on top rim
        applyLidPose(i, b, rotY, 0, 0);
      }
      outer.instanceMatrix.needsUpdate = true;
      inner.instanceMatrix.needsUpdate = true;
      base.instanceMatrix.needsUpdate = true;
      rim.instanceMatrix.needsUpdate = true;
      detail.instanceMatrix.needsUpdate = true;
      skirt.instanceMatrix.needsUpdate = true;
      dome.instanceMatrix.needsUpdate = true;
      handle.instanceMatrix.needsUpdate = true;
    }
  }, [bins]);

  useFrame(() => {
    if (bins.length === 0) return;
    const active = activeBinLidRef?.current ?? null;
    const activeIdx = active ? (binIndexById.get(active.propId) ?? -1) : -1;
    const prevIdx = prevActiveBinIndexRef.current;

    if (prevIdx !== -1 && prevIdx !== activeIdx && prevIdx < bins.length) {
      const prevBin = bins[prevIdx];
      applyLidPose(prevIdx, prevBin, prevBin.rotation ?? 0, 0, 0);
      prevActiveBinIndexRef.current = -1;
      const skirt = binLidSkirtRef.current;
      const dome = binLidDomeRef.current;
      const handle = binLidHandleRef.current;
      if (skirt) skirt.instanceMatrix.needsUpdate = true;
      if (dome) dome.instanceMatrix.needsUpdate = true;
      if (handle) handle.instanceMatrix.needsUpdate = true;
    }

    if (active && activeIdx !== -1) {
      const bin = bins[activeIdx];
      const anim = computeBinLidAnimState(active.phase, active.progress);
      applyLidPose(activeIdx, bin, active.lidYaw, anim.angle, anim.liftY);
      prevActiveBinIndexRef.current = activeIdx;
      const skirt = binLidSkirtRef.current;
      const dome = binLidDomeRef.current;
      const handle = binLidHandleRef.current;
      if (skirt) skirt.instanceMatrix.needsUpdate = true;
      if (dome) dome.instanceMatrix.needsUpdate = true;
      if (handle) handle.instanceMatrix.needsUpdate = true;
    }
  });

  useLayoutEffect(() => {
    const slats = crateSlatRef.current;
    const frame = crateFrameRef.current;
    if (crates.length > 0 && slats && frame) {
      for (let i = 0; i < crates.length; i++) {
        const c = crates[i];
        const [px, py, pz] = c.position;
        const rotY = c.rotation ?? 0;

        // 5 dark frame parts: bottom floor + 4 tall corner posts
        setPartMatrix(frame, i * 5, px, py, pz, rotY, 0, -1.415, 0, 2.38, 0.22, 2.38);
        setPartMatrix(frame, i * 5 + 1, px, py, pz, rotY, 1.08, -0.005, 1.08, 0.34, 3.04, 0.34);
        setPartMatrix(frame, i * 5 + 2, px, py, pz, rotY, -1.08, -0.005, 1.08, 0.34, 3.04, 0.34);
        setPartMatrix(frame, i * 5 + 3, px, py, pz, rotY, 1.08, -0.005, -1.08, 0.34, 3.04, 0.34);
        setPartMatrix(frame, i * 5 + 4, px, py, pz, rotY, -1.08, -0.005, -1.08, 0.34, 3.04, 0.34);

        // 12 horizontal wooden slats (3 per face) with gaps between slats
        const slatHeights = [-0.94, 0.04, 1.06];
        let sIdx = i * 12;
        for (let hIdx = 0; hIdx < 3; hIdx++) {
          const sy = slatHeights[hIdx];
          setPartMatrix(slats, sIdx++, px, py, pz, rotY, 0, sy, 1.11, 1.94, 0.64, 0.16);
          setPartMatrix(slats, sIdx++, px, py, pz, rotY, 0, sy, -1.11, 1.94, 0.64, 0.16);
          setPartMatrix(slats, sIdx++, px, py, pz, rotY, 1.11, sy, 0, 0.16, 0.64, 1.94);
          setPartMatrix(slats, sIdx++, px, py, pz, rotY, -1.11, sy, 0, 0.16, 0.64, 1.94);
        }
      }
      frame.instanceMatrix.needsUpdate = true;
      slats.instanceMatrix.needsUpdate = true;
    }
  }, [crates]);

  if (hideProps.length === 0) return null;

  return (
    <group>
      {bins.length > 0 && (
        <>
          <instancedMesh
            ref={binOuterBodyRef}
            args={[undefined, undefined, bins.length]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <cylinderGeometry args={[1.18, 1.04, 2.86, 16, 1, true]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.34} metalness={0.72} />
          </instancedMesh>
          <instancedMesh
            ref={binInnerBodyRef}
            args={[undefined, undefined, bins.length]}
            frustumCulled={false}
          >
            <cylinderGeometry args={[1.1, 0.97, 2.84, 16, 1, true]} />
            <meshStandardMaterial
              color="#1e293b"
              roughness={0.68}
              metalness={0.42}
              side={THREE.BackSide}
            />
          </instancedMesh>
          <instancedMesh
            ref={binBaseRef}
            args={[undefined, undefined, bins.length]}
            frustumCulled={false}
          >
            <cylinderGeometry args={[1.05, 1.05, 0.14, 16]} />
            <meshStandardMaterial color="#475569" roughness={0.48} metalness={0.62} />
          </instancedMesh>
          <instancedMesh
            ref={binRimRef}
            args={[undefined, undefined, bins.length * 3]}
            frustumCulled={false}
          >
            <torusGeometry args={[1, 0.075, 8, 16]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.28} metalness={0.8} />
          </instancedMesh>
          <instancedMesh
            ref={binDetailRef}
            args={[undefined, undefined, bins.length * 16]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#b8c4d4" roughness={0.32} metalness={0.76} />
          </instancedMesh>
          <instancedMesh
            ref={binLidSkirtRef}
            args={[undefined, undefined, bins.length]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <cylinderGeometry args={[1.25, 1.27, 0.16, 16]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.32} metalness={0.76} />
          </instancedMesh>
          <instancedMesh
            ref={binLidDomeRef}
            args={[undefined, undefined, bins.length]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <cylinderGeometry args={[0.92, 1.21, 0.14, 16]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.28} metalness={0.8} />
          </instancedMesh>
          <instancedMesh
            ref={binLidHandleRef}
            args={[undefined, undefined, bins.length * 3]}
            castShadow
            frustumCulled={false}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#334155" roughness={0.42} metalness={0.7} />
          </instancedMesh>
        </>
      )}
      {crates.length > 0 && (
        <>
          <instancedMesh
            ref={crateFrameRef}
            args={[undefined, undefined, crates.length * 5]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#713f12" roughness={0.92} />
          </instancedMesh>
          <instancedMesh
            ref={crateSlatRef}
            args={[undefined, undefined, crates.length * 12]}
            castShadow
            receiveShadow
            frustumCulled={false}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshStandardMaterial color="#a16207" roughness={0.86} />
          </instancedMesh>
        </>
      )}
    </group>
  );
});

// ============================================================================
// 5. Climbable Freestanding Streetlamps with Top Lights
// ============================================================================
export const VoxelStreetlamps = React.memo(function VoxelStreetlamps({
  streetlamps,
}: {
  streetlamps: VoxelObject[];
}) {
  const count = streetlamps.length;
  const poleRef = useRef<THREE.InstancedMesh>(null);
  const rungRef = useRef<THREE.InstancedMesh>(null);
  const glowRef = useRef<THREE.InstancedMesh>(null);
  const haloRef = useRef<THREE.InstancedMesh>(null);
  const poolRef = useRef<THREE.InstancedMesh>(null);
  const lightRefs = useRef<(THREE.PointLight | null)[]>([]);

  const { haloMat, poolMat } = useMemo(() => {
    const halo = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      toneMapped: false,
      vertexShader: `
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        void main() {
          vec3 transformedNormal = normal;
          vec4 mvPosition = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            transformedNormal = mat3(instanceMatrix) * transformedNormal;
            mvPosition = instanceMatrix * mvPosition;
          #endif
          vViewNormal = normalize(normalMatrix * transformedNormal);
          mvPosition = modelViewMatrix * mvPosition;
          vViewDir = projectionMatrix[3][3] > 0.5
            ? vec3(0.0, 0.0, 1.0)
            : normalize(-mvPosition.xyz);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        void main() {
          float ndotv = clamp(dot(normalize(vViewNormal), normalize(vViewDir)), 0.0, 1.0);
          float glow = pow(ndotv, 2.4);
          gl_FragColor = vec4(vec3(1.0, 0.91, 0.48) * glow * 0.52, glow * 0.52);
        }
      `,
    });

    const pool = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 mvPosition = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          mvPosition = modelViewMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          float dist = length((vUv - vec2(0.5)) * 2.0);
          float falloff = pow(clamp(1.0 - dist, 0.0, 1.0), 2.2);
          gl_FragColor = vec4(vec3(1.0, 0.88, 0.42) * falloff * 0.24, falloff * 0.24);
        }
      `,
    });

    return { haloMat: halo, poolMat: pool };
  }, []);

  useEffect(() => {
    return () => {
      haloMat.dispose();
      poolMat.dispose();
    };
  }, [haloMat, poolMat]);

  useLayoutEffect(() => {
    if (count === 0) return;
    const pole = poleRef.current;
    const rung = rungRef.current;
    const glow = glowRef.current;
    const halo = haloRef.current;
    const pool = poolRef.current;
    if (!pole || !rung || !glow || !halo || !pool) return;

    const rungYs = [-1.7, -0.7, 0.3, 1.3, 2.0];
    for (let i = 0; i < count; i++) {
      const l = streetlamps[i];
      const [px, py, pz] = l.position;
      const rotY = l.rotation ?? 0;

      // Dark iron pole structure: wide plinth, upper plinth, tall pole shaft, neck collar, socket cup (5 parts)
      setPartMatrix(pole, i * 5, px, py, pz, rotY, 0, -3.175, 0, 0.72, 0.45, 0.72);
      setPartMatrix(pole, i * 5 + 1, px, py, pz, rotY, 0, -2.675, 0, 0.5, 0.55, 0.5);
      setPartMatrix(pole, i * 5 + 2, px, py, pz, rotY, 0, -0.15, 0, 0.26, 4.7, 0.26);
      setPartMatrix(pole, i * 5 + 3, px, py, pz, rotY, 0, 2.28, 0, 0.54, 0.16, 0.54);
      setPartMatrix(pole, i * 5 + 4, px, py, pz, rotY, 0, 2.45, 0, 0.88, 0.2, 0.88);

      // Subtle climb rings indicating ladder/pole grip
      for (let r = 0; r < rungYs.length; r++) {
        setPartMatrix(
          rung,
          i * rungYs.length + r,
          px,
          py,
          pz,
          rotY,
          0,
          rungYs[r],
          0,
          0.38,
          0.1,
          0.38,
        );
      }

      // Unobstructed stepped glowing voxel light globe on top of the socket cup (top perch = 6.80)
      setPartMatrix(glow, i * 2, px, py, pz, rotY, 0, 2.96, 0, 1.0, 0.58, 1.0);
      setPartMatrix(glow, i * 2 + 1, px, py, pz, rotY, 0, 2.975, 0, 0.76, 0.85, 0.76);

      // Soft volumetric halo around the top globe
      setPartMatrix(halo, i, px, py, pz, rotY, 0, 2.975, 0, 1.65, 1.65, 1.65);

      // Subtle warm light pool projected onto the ground below
      setPartMatrix(pool, i, px, py, pz, rotY, 0, -py + 0.04, 0, 6.0, 6.0, 1, -Math.PI / 2, 0, 0);
    }

    for (let s = 0; s < STREETLAMP_LIGHT_POOL_SIZE; s++) {
      const light = lightRefs.current[s];
      if (!light) continue;
      if (s < count) {
        const l = streetlamps[s];
        light.position.set(
          l.position[0],
          l.position[1] + STREETLAMP_LIGHT_HEIGHT_OFFSET,
          l.position[2],
        );
        light.intensity = STREETLAMP_LIGHT_INTENSITY;
      } else {
        light.intensity = 0;
      }
    }

    pole.instanceMatrix.needsUpdate = true;
    rung.instanceMatrix.needsUpdate = true;
    glow.instanceMatrix.needsUpdate = true;
    halo.instanceMatrix.needsUpdate = true;
    pool.instanceMatrix.needsUpdate = true;
  }, [count, streetlamps]);

  useFrame(({ camera, clock }) => {
    if (count === 0) return;
    const t = clock.elapsedTime;
    camera.getWorldDirection(lampCamDir);
    let focusX = camera.position.x;
    let focusZ = camera.position.z;
    if (lampCamDir.y < -1e-4) {
      const rayT = -camera.position.y / lampCamDir.y;
      focusX += lampCamDir.x * rayT;
      focusZ += lampCamDir.z * rayT;
    }

    const activeCount = selectNearestStreetlampIndices(
      streetlamps,
      focusX,
      focusZ,
      lampNearestIndices,
      lampNearestDistSq,
      STREETLAMP_LIGHT_POOL_SIZE,
    );

    for (let s = 0; s < STREETLAMP_LIGHT_POOL_SIZE; s++) {
      const light = lightRefs.current[s];
      if (!light) continue;
      if (s < activeCount) {
        const lampIdx = lampNearestIndices[s];
        const l = streetlamps[lampIdx];
        light.position.set(
          l.position[0],
          l.position[1] + STREETLAMP_LIGHT_HEIGHT_OFFSET,
          l.position[2],
        );
        const shimmer =
          0.95 +
          0.035 * Math.sin(t * 2.4 + lampIdx * 1.9) +
          0.015 * Math.sin(t * 7.3 + lampIdx * 3.1);
        light.intensity = STREETLAMP_LIGHT_INTENSITY * shimmer;
      } else {
        light.intensity = 0;
      }
    }
  });

  if (count === 0) return null;

  return (
    <group>
      <instancedMesh
        ref={poleRef}
        args={[undefined, undefined, count * 5]}
        castShadow
        receiveShadow
        frustumCulled={false}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.45} />
      </instancedMesh>
      <instancedMesh ref={rungRef} args={[undefined, undefined, count * 5]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#475569" roughness={0.6} metalness={0.35} />
      </instancedMesh>
      <instancedMesh ref={glowRef} args={[undefined, undefined, count * 2]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial
          color="#fef9c3"
          emissive="#fde047"
          emissiveIntensity={1.85}
          roughness={0.18}
        />
      </instancedMesh>
      <instancedMesh
        ref={haloRef}
        args={[undefined, undefined, count]}
        material={haloMat}
        frustumCulled={false}
      >
        <sphereGeometry args={[1, 14, 12]} />
      </instancedMesh>
      <instancedMesh
        ref={poolRef}
        args={[undefined, undefined, count]}
        material={poolMat}
        frustumCulled={false}
      >
        <planeGeometry args={[1, 1]} />
      </instancedMesh>
      {lampLightSlotKeys.map((slotIdx) => (
        <pointLight
          key={slotIdx}
          ref={(el) => {
            lightRefs.current[slotIdx] = el;
          }}
          color="#fde68a"
          intensity={0}
          distance={STREETLAMP_LIGHT_DISTANCE}
          decay={STREETLAMP_LIGHT_DECAY}
        />
      ))}
    </group>
  );
});
