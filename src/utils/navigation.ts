import * as THREE from 'three';
import {
  worldToIndex,
  getTerrainHeight,
  getCeilingHeight,
  isPositionBlocked,
  checkLineOfSight,
  SpatialHashGrid,
  CollisionBox,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  CLIMB_THRESHOLD,
  FLOOR_HEIGHT,
  calculateMaxJumpDistance,
} from './physics';
import { VoxelObject } from '../types';
import { MinBinaryHeap, NumberMinHeap } from './heap';

export { MinBinaryHeap };

export const MAX_SCALABLE_HEIGHT = FLOOR_HEIGHT + 0.5; // 6.5m (1 floor height limit: only <= 1 floor is scalable without ladder)

export type EdgeType = 'walk' | 'climb' | 'drop' | 'ladder' | 'jump';

const EDGE_TYPE_TO_CODE: Record<EdgeType, number> = {
  walk: 1,
  climb: 2,
  drop: 3,
  ladder: 4,
  jump: 5,
};
const CODE_TO_EDGE_TYPE: (EdgeType | undefined)[] = [
  undefined,
  'walk',
  'climb',
  'drop',
  'ladder',
  'jump',
];

const NEIGHBOR_OFFSETS: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
];

const CORRIDOR_SAMPLES = [0.25, 0.5, 0.75] as const;

export interface LadderZone {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  faceAngle: number;
  railX: number;
  railZ: number;
  isPole?: boolean;
}

export interface NavNode {
  id: string; // Format: "gx,gz,y"
  gx: number;
  gz: number;
  x: number; // world X
  y: number; // world Y
  z: number; // world Z
  isWater: boolean;
  isCorner: boolean; // close to walls/corners
  isEdge: boolean; // on a roof ledge/edge
  edgeType?: EdgeType;
}

export interface NavEdge {
  target: NavNode;
  type: EdgeType;
  cost: number;
}

interface IndexedNavEdge {
  targetIdx: number;
  target: NavNode;
  type: EdgeType;
  typeCode: number;
  cost: number;
}

interface ScoredCandidate {
  node: NavNode;
  score: number;
}

function insertTopK(list: ScoredCandidate[], node: NavNode, score: number, maxK: number): void {
  const len = list.length;
  if (len === maxK && score <= list[len - 1].score) return;

  let pos = len < maxK ? len : maxK - 1;
  if (len < maxK) {
    list.push({ node, score });
  } else {
    list[pos].node = node;
    list[pos].score = score;
  }

  while (pos > 0 && list[pos].score > list[pos - 1].score) {
    const tmp = list[pos];
    list[pos] = list[pos - 1];
    list[pos - 1] = tmp;
    pos--;
  }
}

export function getMapCornerFactor(x: number, z: number, halfSize: number): number {
  const safeHalf = Math.max(1, halfSize);
  const cornerZone = Math.min(9.5, Math.max(5.5, safeHalf * 0.3));
  const marginX = Math.max(0, safeHalf - Math.abs(x));
  const marginZ = Math.max(0, safeHalf - Math.abs(z));
  const cx = Math.max(0, 1 - marginX / cornerZone);
  const cz = Math.max(0, 1 - marginZ / cornerZone);
  return cx * cz;
}

export function isPointInMapCorner(
  x: number,
  z: number,
  halfSize: number,
  threshold = 0.12,
): boolean {
  return getMapCornerFactor(x, z, halfSize) >= threshold;
}

export function isSeekerPinningCorner(
  aiX: number,
  aiZ: number,
  seekerX: number,
  seekerZ: number,
  halfSize: number,
): boolean {
  const safeHalf = Math.max(1, halfSize);
  const pinZone = Math.min(13.0, Math.max(6.5, safeHalf * 0.42));
  const marginX = Math.max(0, safeHalf - Math.abs(aiX));
  const marginZ = Math.max(0, safeHalf - Math.abs(aiZ));
  if (marginX >= pinZone || marginZ >= pinZone) return false;
  const cornerX = aiX >= 0 ? safeHalf : -safeHalf;
  const cornerZ = aiZ >= 0 ? safeHalf : -safeHalf;
  const distAiCorner = Math.hypot(cornerX - aiX, cornerZ - aiZ);
  const distSeekerCorner = Math.hypot(cornerX - seekerX, cornerZ - seekerZ);
  const distBetween = Math.hypot(seekerX - aiX, seekerZ - aiZ);
  return distBetween < 26.0 && distSeekerCorner > distAiCorner - 2.5;
}

export function getSegmentClearanceFromPoint(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  px: number,
  pz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const abLenSq = abx * abx + abz * abz;
  if (abLenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / abLenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return Math.hypot(px - cx, pz - cz);
}

const scratchPosA = new THREE.Vector3();
const scratchPosB = new THREE.Vector3();
const scratchPatrolTarget = new THREE.Vector3();
const scratchBoxes: CollisionBox[] = [];

export class NavigationGraph {
  public nodes: Map<string, NavNode> = new Map();
  public nodesArray: NavNode[] = [];
  public edges: Map<string, NavEdge[]> = new Map();
  public ladderZones: LadderZone[] = [];
  private gridBuckets: (NavNode[] | undefined)[];
  public collisionGrid?: SpatialHashGrid;
  public bGrid: number[][] = [];
  public wGrid: number[][] = [];
  private solidRoofGrid: number[][] = [];
  private nearWaterGrid: Uint8Array;
  private hasLowElevatedCell: Uint8Array;
  private mapHasWater = false;
  private mapHasLowElevated = false;
  public readonly worldSize: number;
  private halfSize: number;

  // Dense indexed graph & reusable zero-allocation A* buffers
  private nodeIndexMap: Map<string, number> = new Map();
  private indexedEdges: IndexedNavEdge[][] = [];
  private astarHeap = new NumberMinHeap(512);
  private astarGScore = new Float64Array(0);
  private astarCameFrom = new Int32Array(0);
  private astarCameFromEdge = new Uint8Array(0);
  private astarGStamp = new Int32Array(0);
  private astarClosedStamp = new Int32Array(0);
  private astarStamp = 0;

  constructor(mapData: {
    objects: VoxelObject[];
    collisionGrid: SpatialHashGrid;
    bGrid: number[][];
    wGrid: number[][];
    sGrid: number[][];
    tGrid: number[][];
    ladderZones: LadderZone[];
    worldSize: number;
  }) {
    this.worldSize = mapData.worldSize;
    this.halfSize = Math.floor(mapData.worldSize / 2);
    this.ladderZones = mapData.ladderZones || [];
    this.collisionGrid = mapData.collisionGrid;
    this.bGrid = mapData.bGrid || [];
    this.wGrid = mapData.wGrid || [];
    const totalCells = this.worldSize * this.worldSize;
    this.gridBuckets = new Array(totalCells);
    this.nearWaterGrid = new Uint8Array(totalCells);
    this.hasLowElevatedCell = new Uint8Array(totalCells);

    this.precomputeGrids(mapData.collisionGrid);
    this.buildNodes(mapData);
    this.buildEdges(mapData);
    this.finalizeIndex();
  }

  private getBucket(gx: number, gz: number): NavNode[] | undefined {
    if (gx < 0 || gx >= this.worldSize || gz < 0 || gz >= this.worldSize) return undefined;
    return this.gridBuckets[gx * this.worldSize + gz];
  }

  private addToBucket(node: NavNode): void {
    if (node.gx < 0 || node.gx >= this.worldSize || node.gz < 0 || node.gz >= this.worldSize) {
      return;
    }
    const idx = node.gx * this.worldSize + node.gz;
    let bucket = this.gridBuckets[idx];
    if (!bucket) {
      bucket = [];
      this.gridBuckets[idx] = bucket;
    }
    bucket.push(node);
    if (!node.isWater && node.y > 0.5 && node.y <= 2.5) {
      this.hasLowElevatedCell[idx] = 1;
      this.mapHasLowElevated = true;
    }
  }

  private finalizeIndex(): void {
    this.nodesArray = Array.from(this.nodes.values());
    const count = this.nodesArray.length;
    this.nodeIndexMap.clear();
    for (let i = 0; i < count; i++) {
      this.nodeIndexMap.set(this.nodesArray[i].id, i);
    }

    this.indexedEdges = new Array(count);
    for (let i = 0; i < count; i++) {
      const node = this.nodesArray[i];
      const rawEdges = this.edges.get(node.id);
      if (!rawEdges || rawEdges.length === 0) {
        this.indexedEdges[i] = [];
        continue;
      }
      const list: IndexedNavEdge[] = new Array(rawEdges.length);
      let outLen = 0;
      for (let j = 0; j < rawEdges.length; j++) {
        const e = rawEdges[j];
        const targetIdx = this.nodeIndexMap.get(e.target.id);
        if (targetIdx !== undefined) {
          list[outLen++] = {
            targetIdx,
            target: e.target,
            type: e.type,
            typeCode: EDGE_TYPE_TO_CODE[e.type],
            cost: e.cost,
          };
        }
      }
      list.length = outLen;
      this.indexedEdges[i] = list;
    }

    this.astarGScore = new Float64Array(count);
    this.astarCameFrom = new Int32Array(count);
    this.astarCameFromEdge = new Uint8Array(count);
    this.astarGStamp = new Int32Array(count);
    this.astarClosedStamp = new Int32Array(count);
    this.astarStamp = 0;
  }

  private precomputeGrids(collisionGrid: SpatialHashGrid): void {
    const size = this.worldSize;
    this.solidRoofGrid = Array.from({ length: size }, () => new Array(size).fill(0));

    // Precompute full-cell solid building heights for O(1) interior rejection
    const allBoxes = collisionGrid.getAllBoxes();
    for (let i = 0; i < allBoxes.length; i++) {
      const box = allBoxes[i];
      if (box.minY > 0.1 || box.maxY <= 0.5) continue;

      const gx0 = Math.max(0, Math.ceil(box.minX + this.halfSize));
      const gx1 = Math.min(size - 1, Math.floor(box.maxX + this.halfSize) - 1);
      const gz0 = Math.max(0, Math.ceil(box.minZ + this.halfSize));
      const gz1 = Math.min(size - 1, Math.floor(box.maxZ + this.halfSize) - 1);

      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          if (box.maxY > this.solidRoofGrid[gx][gz]) {
            this.solidRoofGrid[gx][gz] = box.maxY;
          }
        }
      }
    }

    // Precompute water presence & 7-cell dilation mask for fast ground-jump filtering
    const jumpDilate = 7;
    for (let gx = 0; gx < size; gx++) {
      const col = this.wGrid[gx];
      if (!col) continue;
      for (let gz = 0; gz < size; gz++) {
        if (col[gz] === 1) {
          this.mapHasWater = true;
          const xMin = Math.max(0, gx - jumpDilate);
          const xMax = Math.min(size - 1, gx + jumpDilate);
          const zMin = Math.max(0, gz - jumpDilate);
          const zMax = Math.min(size - 1, gz + jumpDilate);
          for (let nx = xMin; nx <= xMax; nx++) {
            const rowOffset = nx * size;
            for (let nz = zMin; nz <= zMax; nz++) {
              this.nearWaterGrid[rowOffset + nz] = 1;
            }
          }
        }
      }
    }
  }

  private hasWaterBetween(gx1: number, gz1: number, gx2: number, gz2: number): boolean {
    if (!this.mapHasWater) return false;
    const steps = Math.max(Math.abs(gx2 - gx1), Math.abs(gz2 - gz1));
    if (steps === 0) return false;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const gx = Math.round(gx1 + (gx2 - gx1) * t);
      const gz = Math.round(gz1 + (gz2 - gz1) * t);
      if (this.wGrid[gx]?.[gz] === 1) return true;
    }
    return false;
  }

  private buildNodes(mapData: {
    objects?: VoxelObject[];
    collisionGrid: SpatialHashGrid;
    bGrid: number[][];
    wGrid: number[][];
  }) {
    const { collisionGrid, bGrid, wGrid, objects } = mapData;
    const borderMargin = PLAYER_RADIUS - 0.36;
    const minBound = -this.halfSize + borderMargin;
    const maxBound = this.halfSize - borderMargin;
    const reachMin = -this.halfSize + PLAYER_RADIUS + 0.12;
    const reachMax = this.halfSize - PLAYER_RADIUS - 0.12;
    const groundTargetClearance = PLAYER_RADIUS + 0.2; // 1.00m -> centers 2-wide (2.0m) corridors cleanly
    const roofTargetClearance = PLAYER_RADIUS + 0.1; // ~0.90m on rooftops
    const uniqueHeights = new Set<number>();

    // 1. Probing nodes across the grid XZ coordinates
    for (let gx = 0; gx < this.worldSize; gx++) {
      const worldX = gx + 0.5 - this.halfSize;
      if (worldX < minBound || worldX > maxBound) continue;

      const bCol = bGrid[gx];
      const wCol = wGrid[gx];
      const solidCol = this.solidRoofGrid[gx];

      for (let gz = 0; gz < this.worldSize; gz++) {
        const worldZ = gz + 0.5 - this.halfSize;
        if (worldZ < minBound || worldZ > maxBound) continue;

        uniqueHeights.clear();

        // Check ground / water height
        const groundH = getTerrainHeight(
          worldX,
          worldZ,
          0,
          collisionGrid,
          bGrid,
          wGrid,
          this.worldSize,
        );
        if (groundH !== -Infinity) {
          const ceil = getCeilingHeight(
            worldX,
            worldZ,
            groundH,
            collisionGrid,
            bGrid,
            this.worldSize,
          );
          if (ceil === Infinity || ceil - groundH >= PLAYER_HEIGHT) {
            uniqueHeights.add(groundH);
          }
        }

        // Probe building rooftop heights using zero-allocation queryInto
        const nearbyCount = collisionGrid.queryInto(
          worldX,
          worldZ,
          groundTargetClearance + 0.25,
          scratchBoxes,
        );
        for (let b = 0; b < nearbyCount; b++) {
          const box = scratchBoxes[b];
          if (
            worldX >= box.minX &&
            worldX <= box.maxX &&
            worldZ >= box.minZ &&
            worldZ <= box.maxZ
          ) {
            const topY = box.maxY;
            if (topY >= 0.5) {
              const ceil = getCeilingHeight(
                worldX,
                worldZ,
                topY,
                collisionGrid,
                bGrid,
                this.worldSize,
              );
              if (ceil === Infinity || ceil - topY >= PLAYER_HEIGHT) {
                uniqueHeights.add(topY);
              }
            }
          }
        }

        const bVal = bCol?.[gz];
        const solidVal = solidCol?.[gz] ?? 0;
        const isWaterCell = wCol?.[gz] === 1;

        // Add NavNode for each standable height found
        for (const y of uniqueHeights) {
          // 1. Strict Building Interior Footprint Check
          if (bVal !== undefined && bVal > 0.5 && y < bVal - 0.1) continue;
          if (solidVal > 0.5 && y < solidVal - 0.1) continue;

          // Check if position itself is inside building interior volume using already-queried scratchBoxes
          let isInsideBuilding = false;
          for (let b = 0; b < nearbyCount; b++) {
            const box = scratchBoxes[b];
            if (
              y >= box.minY + 0.1 &&
              y < box.maxY - 0.35 &&
              worldX >= box.minX - 0.05 &&
              worldX <= box.maxX + 0.05 &&
              worldZ >= box.minZ - 0.05 &&
              worldZ <= box.maxZ + 0.05
            ) {
              isInsideBuilding = true;
              break;
            }
          }
          if (isInsideBuilding) continue;

          if (!isPositionBlocked(worldX, y, worldZ, collisionGrid, y >= 0.5 ? 0.15 : 0.35)) {
            const isWaterVal = isWaterCell && y < 0;
            const id = `${gx},${gz},${y.toFixed(2)}`;

            // Clamp node world coordinates so they remain physically reachable by the AI
            let nodeX = Math.max(reachMin, Math.min(reachMax, worldX));
            let nodeZ = Math.max(reachMin, Math.min(reachMax, worldZ));

            // Corner & Wall Clearance Nudging using already-queried nearby boxes
            // Track max push per cardinal direction so multi-box building strips never overpower an opposite wall
            const isGroundLevel = y <= 0.5;
            const targetClearance = isGroundLevel ? groundTargetClearance : roofTargetClearance;
            const targetClearanceSq = targetClearance * targetClearance;
            let maxPushPosX = 0;
            let maxPushNegX = 0;
            let maxPushPosZ = 0;
            let maxPushNegZ = 0;

            for (let b = 0; b < nearbyCount; b++) {
              const box = scratchBoxes[b];
              if (y + 0.1 < box.maxY && y + PLAYER_HEIGHT - 0.1 > box.minY) {
                const closeX = Math.max(box.minX, Math.min(nodeX, box.maxX));
                const closeZ = Math.max(box.minZ, Math.min(nodeZ, box.maxZ));
                const dx = nodeX - closeX;
                const dz = nodeZ - closeZ;
                const distSq = dx * dx + dz * dz;

                if (distSq < targetClearanceSq && distSq > 0.00001) {
                  const dist = Math.sqrt(distSq);
                  const pushDist = targetClearance - dist;
                  const px = (dx / dist) * pushDist;
                  const pz = (dz / dist) * pushDist;
                  if (px > maxPushPosX) maxPushPosX = px;
                  else if (-px > maxPushNegX) maxPushNegX = -px;
                  if (pz > maxPushPosZ) maxPushPosZ = pz;
                  else if (-pz > maxPushNegZ) maxPushNegZ = -pz;
                }
              }
            }

            // Include world boundary planes on ground so 2-wide border corridors center cleanly
            if (isGroundLevel) {
              const distLeftBorder = nodeX + this.halfSize;
              if (distLeftBorder < targetClearance) {
                const p = targetClearance - distLeftBorder;
                if (p > maxPushPosX) maxPushPosX = p;
              }
              const distRightBorder = this.halfSize - nodeX;
              if (distRightBorder < targetClearance) {
                const p = targetClearance - distRightBorder;
                if (p > maxPushNegX) maxPushNegX = p;
              }
              const distNorthBorder = nodeZ + this.halfSize;
              if (distNorthBorder < targetClearance) {
                const p = targetClearance - distNorthBorder;
                if (p > maxPushPosZ) maxPushPosZ = p;
              }
              const distSouthBorder = this.halfSize - nodeZ;
              if (distSouthBorder < targetClearance) {
                const p = targetClearance - distSouthBorder;
                if (p > maxPushNegZ) maxPushNegZ = p;
              }
            }

            let pushX = maxPushPosX - maxPushNegX;
            let pushZ = maxPushPosZ - maxPushNegZ;

            if (Math.abs(pushX) > 0.001 || Math.abs(pushZ) > 0.001) {
              const maxAxisPush = isGroundLevel ? 0.5 : 0.4;
              if (pushX > maxAxisPush) pushX = maxAxisPush;
              else if (pushX < -maxAxisPush) pushX = -maxAxisPush;
              if (pushZ > maxAxisPush) pushZ = maxAxisPush;
              else if (pushZ < -maxAxisPush) pushZ = -maxAxisPush;

              const candX = Math.max(reachMin, Math.min(reachMax, nodeX + pushX));
              const candZ = Math.max(reachMin, Math.min(reachMax, nodeZ + pushZ));

              if (!isPositionBlocked(candX, y, candZ, collisionGrid, 0.4)) {
                if (isGroundLevel) {
                  nodeX = candX;
                  nodeZ = candZ;
                } else {
                  const floorH = getTerrainHeight(
                    candX,
                    candZ,
                    y,
                    collisionGrid,
                    bGrid,
                    wGrid,
                    this.worldSize,
                    0.6,
                  );
                  if (Math.abs(floorH - y) <= 0.6) {
                    nodeX = candX;
                    nodeZ = candZ;
                  }
                }
              }
            }

            const nodeObj: NavNode = {
              id,
              gx,
              gz,
              x: nodeX,
              y,
              z: nodeZ,
              isWater: isWaterVal,
              isCorner: false, // computed below
              isEdge: false, // computed below
            };
            this.nodes.set(id, nodeObj);
            this.addToBucket(nodeObj);
          }
        }
      }
    }

    // 1.5 Guaranteed Rooftop Nodes for Every Building Object in the Map
    if (objects && objects.length > 0) {
      for (let oi = 0; oi < objects.length; oi++) {
        const obj = objects[oi];
        const isBuildingObj =
          obj.type === 'box' ||
          obj.type === 'shop' ||
          obj.type === 'factory' ||
          obj.type === 'highrise' ||
          obj.type === 'ruin';
        if (!isBuildingObj) continue;

        const w = obj.scale[0];
        const d = obj.scale[2];
        const minX = obj.position[0] - w / 2;
        const maxX = obj.position[0] + w / 2;
        const minZ = obj.position[2] - d / 2;
        const maxZ = obj.position[2] + d / 2;
        const roofY = obj.position[1] + obj.scale[1] / 2 + (obj.type !== 'ruin' ? 0.3 : 0);

        let countOnRoof = 0;
        const minGx = worldToIndex(minX, this.halfSize, this.worldSize);
        const maxGx = worldToIndex(maxX, this.halfSize, this.worldSize);
        const minGz = worldToIndex(minZ, this.halfSize, this.worldSize);
        const maxGz = worldToIndex(maxZ, this.halfSize, this.worldSize);
        for (let gx = minGx; gx <= maxGx && countOnRoof === 0; gx++) {
          for (let gz = minGz; gz <= maxGz; gz++) {
            const bucket = this.getBucket(gx, gz);
            if (!bucket) continue;
            for (let i = 0; i < bucket.length; i++) {
              const n = bucket[i];
              if (
                Math.abs(n.y - roofY) <= 0.6 &&
                n.x >= minX - 0.1 &&
                n.x <= maxX + 0.1 &&
                n.z >= minZ - 0.1 &&
                n.z <= maxZ + 0.1
              ) {
                countOnRoof++;
                break;
              }
            }
          }
        }

        if (countOnRoof === 0) {
          const samplePoints: { x: number; z: number }[] = [
            { x: obj.position[0], z: obj.position[2] },
          ];

          if (w >= 3.0 && d >= 3.0) {
            const offX = Math.max(0.6, w * 0.25);
            const offZ = Math.max(0.6, d * 0.25);
            samplePoints.push({ x: obj.position[0] - offX, z: obj.position[2] - offZ });
            samplePoints.push({ x: obj.position[0] + offX, z: obj.position[2] - offZ });
            samplePoints.push({ x: obj.position[0] - offX, z: obj.position[2] + offZ });
            samplePoints.push({ x: obj.position[0] + offX, z: obj.position[2] + offZ });
          }

          for (let sp = 0; sp < samplePoints.length; sp++) {
            const pt = samplePoints[sp];
            const ptX = Math.max(reachMin, Math.min(reachMax, pt.x));
            const ptZ = Math.max(reachMin, Math.min(reachMax, pt.z));

            const floorH = getTerrainHeight(
              ptX,
              ptZ,
              roofY + 0.5,
              collisionGrid,
              bGrid,
              wGrid,
              this.worldSize,
              0.6,
            );
            if (Math.abs(floorH - roofY) > 0.6) continue;

            const ceil = getCeilingHeight(ptX, ptZ, roofY, collisionGrid, bGrid, this.worldSize);
            if (ceil !== Infinity && ceil - roofY < PLAYER_HEIGHT) continue;

            if (isPositionBlocked(ptX, roofY, ptZ, collisionGrid, 0.15)) continue;

            const gx = worldToIndex(ptX, this.halfSize, this.worldSize);
            const gz = worldToIndex(ptZ, this.halfSize, this.worldSize);
            const id = `bldg_roof_${obj.id}_${ptX.toFixed(1)}_${ptZ.toFixed(1)}`;

            if (!this.nodes.has(id)) {
              const nodeObj: NavNode = {
                id,
                gx,
                gz,
                x: ptX,
                y: roofY,
                z: ptZ,
                isWater: false,
                isCorner: false,
                isEdge: true,
              };
              this.nodes.set(id, nodeObj);
              this.addToBucket(nodeObj);
            }
          }
        }
      }
    }

    // 2. Compute isCorner (proximity to walls/obstacles) & 3. Compute isEdge (near ledges on roofs)
    const checkRadius = PLAYER_RADIUS + 0.3;
    const checkRadiusSq = checkRadius * checkRadius;

    this.nodes.forEach((node) => {
      const boxCount = collisionGrid.queryInto(node.x, node.z, checkRadius, scratchBoxes);
      for (let i = 0; i < boxCount; i++) {
        const box = scratchBoxes[i];
        if (node.y + 0.1 < box.maxY && node.y + PLAYER_HEIGHT - 0.1 > box.minY) {
          const closeX = Math.max(box.minX, Math.min(node.x, box.maxX));
          const closeZ = Math.max(box.minZ, Math.min(node.z, box.maxZ));
          const dx = node.x - closeX;
          const dz = node.z - closeZ;
          if (dx * dx + dz * dz < checkRadiusSq) {
            node.isCorner = true;
            break;
          }
        }
      }

      if (node.y <= 2.0) return;

      let onEdge = false;
      for (let d = 0; d < NEIGHBOR_OFFSETS.length; d++) {
        const ngx = node.gx + NEIGHBOR_OFFSETS[d][0];
        const ngz = node.gz + NEIGHBOR_OFFSETS[d][1];
        if (ngx < 0 || ngx >= this.worldSize || ngz < 0 || ngz >= this.worldSize) {
          onEdge = true;
          break;
        }

        let foundNeighbor = false;
        const neighborBucket = this.gridBuckets[ngx * this.worldSize + ngz];
        if (neighborBucket) {
          for (let i = 0; i < neighborBucket.length; i++) {
            if (Math.abs(neighborBucket[i].y - node.y) < 1.5) {
              foundNeighbor = true;
              break;
            }
          }
        }

        if (!foundNeighbor) {
          onEdge = true;
          break;
        }
      }
      node.isEdge = onEdge;
    });
  }

  private buildEdges(mapData: { collisionGrid: SpatialHashGrid; ladderZones: LadderZone[] }) {
    const { collisionGrid, ladderZones } = mapData;
    const size = this.worldSize;

    // Initialize edge lists
    this.nodes.forEach((node) => {
      this.edges.set(node.id, []);
    });

    // 1. Establish grid-adjacent edges (Walk, Climb, Drop) using flat spatial grid buckets
    this.nodes.forEach((node) => {
      const edgeList = this.edges.get(node.id)!;

      for (let d = 0; d < NEIGHBOR_OFFSETS.length; d++) {
        const dx = NEIGHBOR_OFFSETS[d][0];
        const dz = NEIGHBOR_OFFSETS[d][1];
        const ngx = node.gx + dx;
        const ngz = node.gz + dz;

        const neighborBucket = this.getBucket(ngx, ngz);
        if (!neighborBucket) continue;

        const isDiagonal = dx !== 0 && dz !== 0;

        for (let i = 0; i < neighborBucket.length; i++) {
          const other = neighborBucket[i];
          const heightDiff = other.y - node.y;

          const isWaterBankExit =
            (node.isWater && !other.isWater && other.y <= 0.5 && Math.abs(heightDiff) <= 2.2) ||
            (!node.isWater && other.isWater && node.y <= 0.5 && Math.abs(heightDiff) <= 2.2);
          if (Math.abs(heightDiff) <= CLIMB_THRESHOLD || isWaterBankExit) {
            // WALKING transition
            // In grid navigation, diagonal movement across a building corner is forbidden
            // if either orthogonal adjacent cell is blocked (missing node at this height)
            if (isDiagonal) {
              const orth1Bucket = this.getBucket(node.gx + dx, node.gz);
              const orth2Bucket = this.getBucket(node.gx, node.gz + dz);
              let hasOrth1 = false;
              if (orth1Bucket) {
                for (let k = 0; k < orth1Bucket.length; k++) {
                  if (Math.abs(orth1Bucket[k].y - node.y) <= CLIMB_THRESHOLD) {
                    hasOrth1 = true;
                    break;
                  }
                }
              }
              let hasOrth2 = false;
              if (hasOrth1 && orth2Bucket) {
                for (let k = 0; k < orth2Bucket.length; k++) {
                  if (Math.abs(orth2Bucket[k].y - node.y) <= CLIMB_THRESHOLD) {
                    hasOrth2 = true;
                    break;
                  }
                }
              }
              if (!hasOrth1 || !hasOrth2) {
                continue; // Do not cut through building walls or corners diagonally!
              }
            }

            // Multi-point corridor sampling along the edge
            // Ground orthogonal corridors use PLAYER_RADIUS - 0.04 so impassable <1.52m gaps are rejected
            // while passable 2-wide corridors (centered at 1.0m clearance) always connect cleanly.
            const isGroundWalk = node.y <= 0.5 && other.y <= 0.5;
            const checkRadius = isDiagonal
              ? PLAYER_RADIUS
              : isGroundWalk
                ? PLAYER_RADIUS - 0.04
                : 0.55;
            let corridorBlocked = false;

            const isStepOverLow = Math.abs(heightDiff) > 0.3;
            const bothElevated = node.y > 0.5 && other.y > 0.5;
            const stepCheckY = isStepOverLow ? Math.max(node.y, other.y) : 0;

            for (let s = 0; s < CORRIDOR_SAMPLES.length; s++) {
              const t = CORRIDOR_SAMPLES[s];
              const px = node.x + (other.x - node.x) * t;
              const pz = node.z + (other.z - node.z) * t;
              const py = isStepOverLow ? stepCheckY : node.y + (other.y - node.y) * t;

              if (isPositionBlocked(px, py, pz, collisionGrid, checkRadius)) {
                corridorBlocked = true;
                break;
              }

              if (bothElevated && py > 0.5) {
                const floorH = getTerrainHeight(
                  px,
                  pz,
                  py,
                  collisionGrid,
                  this.bGrid,
                  this.wGrid,
                  size,
                  0.6,
                );
                if (Math.abs(floorH - py) > 0.6) {
                  corridorBlocked = true;
                  break;
                }
              }
            }

            if (!corridorBlocked) {
              const dist = Math.hypot(node.x - other.x, node.z - other.z);
              let cost = Math.max(0.05, dist) + (isStepOverLow ? 0.6 : 0);

              if (other.isWater || node.isWater) {
                cost += dist * 3.5 + 4.0;
              }
              if (other.isCorner || node.isCorner) cost += 0.4;

              edgeList.push({ target: other, type: 'walk', cost });
            }
          } else if (heightDiff > CLIMB_THRESHOLD && heightDiff <= MAX_SCALABLE_HEIGHT) {
            // CLIMBING transition (for any low obstacles, rooftops, or surfaces <= 1 floor)
            const midX = (node.x + other.x) * 0.5;
            const midZ = (node.z + other.z) * 0.5;
            const midY = node.y > other.y ? node.y : other.y;

            if (
              !isPositionBlocked(other.x, other.y, other.z, collisionGrid, 0.4) &&
              !isPositionBlocked(midX, midY, midZ, collisionGrid, 0.4)
            ) {
              const horizDist = Math.hypot(node.x - other.x, node.z - other.z);
              let hasLadderOnRoof = false;
              if (heightDiff > 3.0 && ladderZones.length > 0) {
                for (let lz = 0; lz < ladderZones.length; lz++) {
                  const zone = ladderZones[lz];
                  if (zone.isPole) continue;
                  if (Math.abs(other.y - zone.maxY) > 1.5) continue;
                  const ldx = other.x - zone.railX;
                  const ldz = other.z - zone.railZ;
                  if (ldx * ldx + ldz * ldz <= 324.0) {
                    hasLadderOnRoof = true;
                    break;
                  }
                }
              }
              const ladderPenalty = hasLadderOnRoof ? 50.0 : 0;
              const baseClimbCost = 16.0;
              const heightCost = heightDiff * 4.0;
              const cost = horizDist + baseClimbCost + heightCost + ladderPenalty;
              edgeList.push({ target: other, type: 'climb', cost });
            }
          } else if (heightDiff < -CLIMB_THRESHOLD) {
            // DROPPING transition: connect to adjacent lower node with safety cost
            const midX = (node.x + other.x) * 0.5;
            const midZ = (node.z + other.z) * 0.5;
            const midY = node.y > other.y ? node.y : other.y;

            if (
              !isPositionBlocked(other.x, other.y, other.z, collisionGrid, 0.4) &&
              !isPositionBlocked(midX, midY, midZ, collisionGrid, 0.4)
            ) {
              const horizDist = Math.hypot(node.x - other.x, node.z - other.z);
              const absDiff = Math.abs(heightDiff);
              const dropCost = absDiff > MAX_SCALABLE_HEIGHT ? 50.0 : absDiff * 0.5;
              const cost = horizDist + dropCost;
              edgeList.push({ target: other, type: 'drop', cost });
            }
          }
        }
      }
    });

    // 2. Establish ladder connections with explicit foot and top nodes
    for (let index = 0; index < ladderZones.length; index++) {
      const zone = ladderZones[index];
      if (zone.isPole) continue;
      const railX = zone.railX;
      const railZ = zone.railZ;
      const bottomY = zone.minY;
      const topY = zone.maxY;

      const footId = `ladder_foot_${index}`;
      const topId = `ladder_top_${index}`;
      const footY = bottomY;

      const footNode: NavNode = {
        id: footId,
        gx: worldToIndex(railX, this.halfSize, size),
        gz: worldToIndex(railZ, this.halfSize, size),
        x: railX,
        y: footY,
        z: railZ,
        isWater: false,
        isCorner: false,
        isEdge: false,
      };

      const sinFace = Math.sin(zone.faceAngle);
      const cosFace = Math.cos(zone.faceAngle);
      const topDist = 0.5;
      const topX = railX + sinFace * topDist;
      const topZ = railZ + cosFace * topDist;

      const topNode: NavNode = {
        id: topId,
        gx: worldToIndex(topX, this.halfSize, size),
        gz: worldToIndex(topZ, this.halfSize, size),
        x: topX,
        y: topY,
        z: topZ,
        isWater: false,
        isCorner: false,
        isEdge: true,
      };

      const groundApproachId = `ladder_ground_${index}`;
      const groundDist = 1.0;
      const groundApproachX = railX - sinFace * groundDist;
      const groundApproachZ = railZ - cosFace * groundDist;

      const groundApproachNode: NavNode = {
        id: groundApproachId,
        gx: worldToIndex(groundApproachX, this.halfSize, size),
        gz: worldToIndex(groundApproachZ, this.halfSize, size),
        x: groundApproachX,
        y: footY,
        z: groundApproachZ,
        isWater: false,
        isCorner: false,
        isEdge: false,
      };

      const roofId = `ladder_roof_${index}`;
      const dismountDist = 1.8;
      const roofX = railX + sinFace * dismountDist;
      const roofZ = railZ + cosFace * dismountDist;

      const roofNode: NavNode = {
        id: roofId,
        gx: worldToIndex(roofX, this.halfSize, size),
        gz: worldToIndex(roofZ, this.halfSize, size),
        x: roofX,
        y: topY,
        z: roofZ,
        isWater: false,
        isCorner: false,
        isEdge: false,
      };

      this.nodes.set(groundApproachId, groundApproachNode);
      this.nodes.set(footId, footNode);
      this.nodes.set(topId, topNode);
      this.nodes.set(roofId, roofNode);

      this.addToBucket(groundApproachNode);
      this.addToBucket(footNode);
      this.addToBucket(topNode);
      this.addToBucket(roofNode);

      const groundApproachEdges: NavEdge[] = [{ target: footNode, type: 'walk', cost: 1.0 }];
      const footEdges: NavEdge[] = [{ target: groundApproachNode, type: 'walk', cost: 1.0 }];
      const topEdges: NavEdge[] = [{ target: roofNode, type: 'walk', cost: 1.0 }];
      const roofEdges: NavEdge[] = [{ target: topNode, type: 'walk', cost: 1.0 }];

      const heightDiff = topY - bottomY;
      footEdges.push({ target: topNode, type: 'ladder', cost: heightDiff * 1.2 + 2.0 });
      topEdges.push({ target: footNode, type: 'ladder', cost: heightDiff * 0.8 + 1.0 });

      this.edges.set(groundApproachId, groundApproachEdges);
      this.edges.set(footId, footEdges);
      this.edges.set(topId, topEdges);
      this.edges.set(roofId, roofEdges);

      const scanDist = 4;
      for (let dx = -scanDist; dx <= scanDist; dx++) {
        for (let dz = -scanDist; dz <= scanDist; dz++) {
          const gBucket = this.getBucket(groundApproachNode.gx + dx, groundApproachNode.gz + dz);
          if (gBucket) {
            for (let i = 0; i < gBucket.length; i++) {
              const other = gBucket[i];
              if (
                other.id === groundApproachId ||
                other.id === footId ||
                other.id === topId ||
                other.id === roofId
              )
                continue;
              const distGround = Math.hypot(
                other.x - groundApproachNode.x,
                other.z - groundApproachNode.z,
              );
              if (distGround <= 3.5 && Math.abs(other.y - groundApproachNode.y) <= 1.5) {
                const midX = (other.x + groundApproachNode.x) * 0.5;
                const midZ = (other.z + groundApproachNode.z) * 0.5;
                const midY = (other.y + groundApproachNode.y) * 0.5;
                if (!isPositionBlocked(midX, midY, midZ, collisionGrid, 0.25)) {
                  this.edges
                    .get(other.id)
                    ?.push({ target: groundApproachNode, type: 'walk', cost: distGround });
                  groundApproachEdges.push({ target: other, type: 'walk', cost: distGround });
                }
              }
            }
          }

          const rBucket = this.getBucket(roofNode.gx + dx, roofNode.gz + dz);
          if (rBucket) {
            for (let i = 0; i < rBucket.length; i++) {
              const other = rBucket[i];
              if (
                other.id === groundApproachId ||
                other.id === footId ||
                other.id === topId ||
                other.id === roofId
              )
                continue;
              const distRoof = Math.hypot(other.x - roofNode.x, other.z - roofNode.z);
              if (distRoof <= 3.5 && Math.abs(other.y - roofNode.y) <= 1.5) {
                const midX = (other.x + roofNode.x) * 0.5;
                const midZ = (other.z + roofNode.z) * 0.5;
                const midY = (other.y + roofNode.y) * 0.5;
                const midGroundH = getTerrainHeight(
                  midX,
                  midZ,
                  midY,
                  collisionGrid,
                  this.bGrid,
                  this.wGrid,
                  this.worldSize,
                  CLIMB_THRESHOLD,
                );
                if (
                  Math.abs(midGroundH - midY) <= 1.6 &&
                  !isPositionBlocked(midX, midY, midZ, collisionGrid, 0.25)
                ) {
                  this.edges
                    .get(other.id)
                    ?.push({ target: roofNode, type: 'walk', cost: distRoof });
                  roofEdges.push({ target: other, type: 'walk', cost: distRoof });
                }
              }
            }
          }
        }
      }
    }

    // 3. Establish jump connections across gaps between buildings and across rivers/water channels
    const jumpRadius = 7; // Max jump distance is 6.2m (plus nudge <= 0.8m -> 7 grid cells)
    const maxCellDistSq = 58; // Circular scan bound for jumpRadius = 7

    this.nodes.forEach((node) => {
      if (node.isWater) return;

      const isGroundOrigin = node.y <= 0.5;
      const originNearWater =
        this.mapHasWater &&
        node.gx >= 0 &&
        node.gx < size &&
        node.gz >= 0 &&
        node.gz < size &&
        this.nearWaterGrid[node.gx * size + node.gz] === 1;

      // Fast skip: ground nodes far from water can only jump onto low elevated platforms (0.5 < y <= 2.5)
      if (isGroundOrigin && !originNearWater && !this.mapHasLowElevated) {
        return;
      }

      // Fast skip: unnudged interior rooftop nodes (>1.5m from every roof edge) cannot pass the 1.15m ledge probe
      const isCustomRoof = node.id.startsWith('bldg_roof_');
      if (!isGroundOrigin && !isCustomRoof && node.y > 2.0 && !node.isEdge && !node.isCorner) {
        return;
      }

      const edgeList = this.edges.get(node.id)!;
      const onlyLowElevatedTargets = isGroundOrigin && !originNearWater;

      const xMin = Math.max(0, node.gx - jumpRadius);
      const xMax = Math.min(size - 1, node.gx + jumpRadius);
      const zMin = Math.max(0, node.gz - jumpRadius);
      const zMax = Math.min(size - 1, node.gz + jumpRadius);

      for (let ngx = xMin; ngx <= xMax; ngx++) {
        const dx = ngx - node.gx;
        const dxSq = dx * dx;
        const rowOffset = ngx * size;

        for (let ngz = zMin; ngz <= zMax; ngz++) {
          const dz = ngz - node.gz;
          if (dx === 0 && dz === 0) continue;
          if (dxSq + dz * dz > maxCellDistSq) continue;

          const cellIdx = rowOffset + ngz;
          if (onlyLowElevatedTargets && this.hasLowElevatedCell[cellIdx] === 0) continue;

          const targetBucket = this.gridBuckets[cellIdx];
          if (!targetBucket) continue;

          for (let i = 0; i < targetBucket.length; i++) {
            const other = targetBucket[i];
            if (other.id === node.id || other.isWater) continue;

            const heightDiff = other.y - node.y;
            if (heightDiff > 2.0 || heightDiff < -4.0) continue;

            const ddx = other.x - node.x;
            const ddz = other.z - node.z;
            const distSqXZ = ddx * ddx + ddz * ddz;
            if (distSqXZ < 1.96 || distSqXZ > 38.44) continue;

            // Never generate jump edges between ground and/or auto-steppable low obstacles (fences <= CLIMB_THRESHOLD)
            // unless actually jumping across a water channel
            if (node.y <= CLIMB_THRESHOLD && other.y <= CLIMB_THRESHOLD) {
              if (!originNearWater || !this.hasWaterBetween(node.gx, node.gz, other.gx, other.gz)) {
                continue;
              }
            }

            const distXZ = Math.sqrt(distSqXZ);

            // Enforce maximum safe physical jump limit calculated from gravity, jump velocity, and sprint speed
            const maxAchievableDist = calculateMaxJumpDistance(heightDiff);
            if (distXZ < 1.4 || distXZ > maxAchievableDist) continue;

            // For elevated nodes (rooftops), only allow jumping from actual roof ledges in the jump direction
            if (!isGroundOrigin && !isCustomRoof) {
              const edgeProbeDist = 1.15;
              const edgeProbeX = node.x + (ddx / distXZ) * edgeProbeDist;
              const edgeProbeZ = node.z + (ddz / distXZ) * edgeProbeDist;
              const aheadFloor = collisionGrid.getHighestTopBelow(
                edgeProbeX,
                edgeProbeZ,
                node.y + 0.6,
              );
              if (aheadFloor >= node.y - 0.8) {
                continue;
              }
            }

            // If they are directly walkable on flat/same-roof terrain with no gap or water, prefer walking edges
            if (Math.abs(heightDiff) <= 0.6) {
              if (!isGroundOrigin || other.y > 0.5) {
                const minY = Math.min(node.y, other.y);
                const maxY = Math.max(node.y, other.y);
                const midX = node.x + ddx * 0.5;
                const midZ = node.z + ddz * 0.5;
                const midFloor = collisionGrid.getHighestTopBelow(midX, midZ, maxY + 0.6);
                const hasGapAtMid = midFloor < minY - 0.8;
                if (!hasGapAtMid && this.isDirectWalkable(node, other, collisionGrid)) {
                  continue;
                }
              } else if (this.isDirectWalkable(node, other, collisionGrid)) {
                continue;
              }
            }

            // Check clear air trajectory between node and other
            const steps = Math.max(3, Math.ceil(distXZ / 0.7));
            let trajectoryBlocked = false;

            for (let s = 1; s < steps; s++) {
              const t = s / steps;
              const px = node.x + ddx * t;
              const pz = node.z + ddz * t;
              const arcY = Math.max(node.y, other.y) + Math.sin(t * Math.PI) * 1.0;

              if (isPositionBlocked(px, arcY, pz, collisionGrid, PLAYER_RADIUS - 0.15)) {
                trajectoryBlocked = true;
                break;
              }
            }

            if (!trajectoryBlocked) {
              node.isEdge = true;
              other.isEdge = true;
              const isLowFenceJump =
                (node.y > 0.5 || other.y > 0.5) && node.y <= 2.5 && other.y <= 2.5;
              const cost = isLowFenceJump ? distXZ * 2.2 + 14.0 : distXZ * 1.6 + 1.5;
              edgeList.push({ target: other, type: 'jump', cost });
            }
          }
        }
      }
    });
  }

  /**
   * Helper to get the EdgeType connecting two nodes, if any exists.
   */
  public getEdgeType(from: NavNode, to: NavNode): EdgeType | null {
    const edges = this.edges.get(from.id);
    if (!edges) return null;
    const edge = edges.find((e) => e.target.id === to.id);
    return edge ? edge.type : null;
  }

  /**
   * Calculates the total navigation cost/distance of a path from a given starting position.
   */
  public calculatePathCost(
    startPos: { x: number; y: number; z: number },
    nodes: { x: number; y: number; z: number; edgeType?: EdgeType | null; id?: string }[],
    startIndex: number = 0,
  ): number {
    if (!nodes || nodes.length === 0 || startIndex >= nodes.length) return 0;

    let totalCost = 0;
    let prev = startPos;

    for (let i = startIndex; i < nodes.length; i++) {
      const curr = nodes[i];
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const dz = curr.z - prev.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      let stepCost = dist + Math.abs(dy);

      const edgeType = curr.edgeType;
      if (edgeType === 'climb') {
        stepCost += 16.0 + Math.abs(dy) * 4.0;
      } else if (edgeType === 'ladder') {
        stepCost += 10.0 + Math.abs(dy) * 2.5;
      } else if (edgeType === 'jump') {
        stepCost += dist * 1.6 + 2.0;
      } else if (edgeType === 'drop') {
        stepCost += Math.abs(dy) * 0.2;
      }

      totalCost += stepCost;
      prev = curr;
    }

    return totalCost;
  }

  /**
   * Finds the nearest ladder zone associated with a given building position (e.g. a rooftop node or building coordinate).
   */
  public findLadderForBuilding(
    pos: { x: number; y: number; z: number },
    maxDistance: number = 25.0,
  ): {
    zone: LadderZone;
    index: number;
    groundNode: NavNode | null;
    footNode: NavNode | null;
    topNode: NavNode | null;
    roofNode: NavNode | null;
  } | null {
    if (!this.ladderZones || this.ladderZones.length === 0) return null;

    let bestZone: LadderZone | null = null;
    let bestIndex = -1;
    let bestDist = Infinity;

    for (let i = 0; i < this.ladderZones.length; i++) {
      const zone = this.ladderZones[i];
      if (zone.isPole) continue;
      // Check height compatibility (the ladder reaches near the target height or covers its ascent)
      const heightMatch =
        Math.abs(pos.y - zone.maxY) <= 2.0 || (pos.y >= zone.minY && pos.y <= zone.maxY + 1.5);
      if (!heightMatch && pos.y >= 2.0) continue;

      const dist = Math.hypot(pos.x - zone.railX, pos.z - zone.railZ);
      if (dist < bestDist && dist <= maxDistance) {
        bestDist = dist;
        bestZone = zone;
        bestIndex = i;
      }
    }

    if (!bestZone || bestIndex === -1) return null;

    return {
      zone: bestZone,
      index: bestIndex,
      groundNode: this.nodes.get(`ladder_ground_${bestIndex}`) || null,
      footNode: this.nodes.get(`ladder_foot_${bestIndex}`) || null,
      topNode: this.nodes.get(`ladder_top_${bestIndex}`) || null,
      roofNode: this.nodes.get(`ladder_roof_${bestIndex}`) || null,
    };
  }

  /**
   * Find the closest node in the navigation graph to a 3D world position.
   */
  public findClosestNode(pos: THREE.Vector3): NavNode | null {
    let closest: NavNode | null = null;
    let minDist = Infinity;

    const size = this.worldSize;
    const gx = worldToIndex(pos.x, this.halfSize, size);
    const gz = worldToIndex(pos.z, this.halfSize, size);
    const yWeight = pos.y >= 2.0 ? 4.0 : 2.0;
    const collisionGrid = this.collisionGrid;

    // Ring search around lookup cell (up to 8 cells distance in O(1))
    for (let r = 0; r <= 8; r++) {
      let foundInRing = false;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const cx = gx + dx;
          const cz = gz + dz;

          if (cx >= 0 && cx < size && cz >= 0 && cz < size) {
            const bucket = this.gridBuckets[cx * size + cz];
            if (bucket) {
              for (let i = 0; i < bucket.length; i++) {
                const node = bucket[i];
                const dy = node.y - pos.y;
                const upPenalty = dy > 0.8 ? (dy > 2.0 ? dy * dy * 35.0 : dy * dy * 12.0) : 0;
                const ndx = pos.x - node.x;
                const ndz = pos.z - node.z;
                const baseDist = ndx * ndx + ndz * ndz + dy * dy * yWeight + upPenalty;
                // Skip expensive LOS check if geometric score is already worse than current best
                if (baseDist >= minDist) continue;

                let losPenalty = 0;
                if (collisionGrid && Math.abs(dy) <= 1.0) {
                  scratchPosA.set(pos.x, pos.y + 0.5, pos.z);
                  scratchPosB.set(node.x, node.y + 0.5, node.z);
                  if (!checkLineOfSight(scratchPosA, scratchPosB, collisionGrid)) {
                    losPenalty = 2000.0;
                  }
                }

                const d = baseDist + losPenalty;
                if (d < minDist) {
                  minDist = d;
                  closest = node;
                  foundInRing = true;
                }
              }
            }
          }
        }
      }
      if (foundInRing && closest && minDist < 100.0) break;
    }

    // Fallback: fast scan on cached nodesArray if out of grid bounds
    if (!closest && this.nodesArray.length > 0) {
      const arr = this.nodesArray;
      for (let i = 0; i < arr.length; i++) {
        const node = arr[i];
        const dy = node.y - pos.y;
        const upPenalty = dy > 0.8 ? (dy > 2.0 ? dy * dy * 35.0 : dy * dy * 12.0) : 0;
        const ndx = pos.x - node.x;
        const ndz = pos.z - node.z;
        const baseDist = ndx * ndx + ndz * ndz + dy * dy * yWeight + upPenalty;
        if (baseDist >= minDist) continue;

        let losPenalty = 0;
        if (collisionGrid && Math.abs(dy) <= 1.0) {
          scratchPosA.set(pos.x, pos.y + 0.5, pos.z);
          scratchPosB.set(node.x, node.y + 0.5, node.z);
          if (!checkLineOfSight(scratchPosA, scratchPosB, collisionGrid)) {
            losPenalty = 2000.0;
          }
        }

        const d = baseDist + losPenalty;
        if (d < minDist) {
          minDist = d;
          closest = node;
        }
      }
    }

    return closest;
  }

  /**
   * Checks whether a straight segment A -> B cuts meaningfully closer to a threat
   * than its endpoints while dipping inside the threat's danger radius.
   */
  public static isSegmentSafeFromThreat(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    threat: { x: number; z: number; radius: number; weight: number },
  ): boolean {
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 0.01) return true;
    const t = Math.max(0, Math.min(1, ((threat.x - ax) * abx + (threat.z - az) * abz) / abLenSq));
    const cx = ax + abx * t;
    const cz = az + abz * t;
    const segDist = Math.hypot(threat.x - cx, threat.z - cz);
    const minEndDist = Math.min(
      Math.hypot(threat.x - ax, threat.z - az),
      Math.hypot(threat.x - bx, threat.z - bz),
    );
    return !(segDist < threat.radius * 0.78 && segDist < minEndDist - 0.35);
  }

  /**
   * Runs A* algorithm to find the path from startPos to endPos.
   * Uses pre-allocated typed arrays and NumberMinHeap for zero-GC search.
   * Returns an array of NavNodes representing the path, or null if no path is found.
   */
  public findPath(
    startPos: THREE.Vector3,
    endPos: THREE.Vector3,
    options?: {
      avoidNodeIds?: Set<string>;
      penalizedNodeIds?: Set<string>;
      variationCost?: number;
      avoidThreat?: { x: number; z: number; radius: number; weight: number };
    },
  ): NavNode[] | null {
    const startNode = this.findClosestNode(startPos);
    const endNode = this.findClosestNode(endPos);

    if (!startNode || !endNode) return null;
    if (startNode.id === endNode.id) return [startNode];

    const startIdx = this.nodeIndexMap.get(startNode.id);
    const endIdx = this.nodeIndexMap.get(endNode.id);
    if (startIdx === undefined || endIdx === undefined) return null;

    this.astarStamp++;
    if (this.astarStamp >= 0x7fffffff) {
      this.astarGStamp.fill(0);
      this.astarClosedStamp.fill(0);
      this.astarStamp = 1;
    }
    const stamp = this.astarStamp;

    const heap = this.astarHeap;
    const gScore = this.astarGScore;
    const cameFrom = this.astarCameFrom;
    const cameFromEdge = this.astarCameFromEdge;
    const gStamp = this.astarGStamp;
    const closedStamp = this.astarClosedStamp;
    const indexedEdges = this.indexedEdges;
    const nodesArray = this.nodesArray;

    heap.clear();
    gScore[startIdx] = 0;
    gStamp[startIdx] = stamp;
    cameFrom[startIdx] = -1;
    cameFromEdge[startIdx] = 0;

    const endX = endNode.x;
    const endY = endNode.y;
    const endZ = endNode.z;

    const initialF = startPos.distanceTo(endPos);
    heap.push(startIdx, initialF);

    const avoidNodeIds = options?.avoidNodeIds;
    const penalizedNodeIds = options?.penalizedNodeIds;
    const variationCost = options?.variationCost;
    const avoidThreat = options?.avoidThreat;
    const threatX = avoidThreat ? avoidThreat.x : 0;
    const threatZ = avoidThreat ? avoidThreat.z : 0;
    const threatRadius = avoidThreat ? avoidThreat.radius : 0;
    const threatRadiusSq = threatRadius * threatRadius;
    const threatWeight = avoidThreat ? avoidThreat.weight : 0;

    let iterations = 0;
    const maxIterations = 6000;

    while (!heap.isEmpty() && iterations < maxIterations) {
      iterations++;

      const currentIdx = heap.pop();
      if (closedStamp[currentIdx] === stamp) continue;
      closedStamp[currentIdx] = stamp;

      if (currentIdx === endIdx) {
        // Reconstruct path in O(L) with push + reverse
        const revIndices: number[] = [];
        let curr = endIdx;
        let guard = 0;
        const maxPathLen = nodesArray.length;
        while (curr !== -1 && guard <= maxPathLen) {
          revIndices.push(curr);
          if (curr === startIdx) break;
          curr = cameFrom[curr];
          guard++;
        }
        revIndices.reverse();

        // Strict Accessibility Validation:
        // 1. Objects and surfaces with height difference <= 1 floor (<= MAX_SCALABLE_HEIGHT) are scalable via wall vault/climb.
        // 2. Vertical steps > 1 floor (> MAX_SCALABLE_HEIGHT) are ONLY accessible via ladders or rooftop jumps.
        // 3. If any step scales > MAX_SCALABLE_HEIGHT without a ladder, discard route.
        const path: NavNode[] = new Array(revIndices.length);
        path[0] = { ...nodesArray[revIndices[0]], edgeType: 'walk' };

        for (let i = 0; i < revIndices.length - 1; i++) {
          const fromNode = nodesArray[revIndices[i]];
          const toIdx = revIndices[i + 1];
          const toNode = nodesArray[toIdx];
          const edgeType =
            CODE_TO_EDGE_TYPE[cameFromEdge[toIdx]] ?? this.getEdgeType(fromNode, toNode);
          const heightDiff = toNode.y - fromNode.y;

          if (heightDiff > MAX_SCALABLE_HEIGHT && edgeType !== 'ladder') {
            return null;
          }

          const resolvedEdgeType: EdgeType =
            edgeType ??
            (toNode.y < fromNode.y - 1.0
              ? 'drop'
              : toNode.y > fromNode.y + CLIMB_THRESHOLD
                ? 'climb'
                : 'walk');
          path[i + 1] = { ...toNode, edgeType: resolvedEdgeType };
        }

        return path;
      }

      const currentG = gScore[currentIdx];
      const currentNode = nodesArray[currentIdx];
      const curTd = avoidThreat ? Math.hypot(currentNode.x - threatX, currentNode.z - threatZ) : 0;
      const neighbors = indexedEdges[currentIdx];
      for (let i = 0; i < neighbors.length; i++) {
        const edge = neighbors[i];
        const neighborIdx = edge.targetIdx;
        if (closedStamp[neighborIdx] === stamp) continue;

        const neighbor = edge.target;

        if (
          avoidNodeIds &&
          neighborIdx !== endIdx &&
          neighborIdx !== startIdx &&
          avoidNodeIds.has(neighbor.id)
        ) {
          continue;
        }

        let edgeCost = edge.cost;
        if (penalizedNodeIds && neighborIdx !== endIdx && penalizedNodeIds.has(neighbor.id)) {
          edgeCost += 50.0;
        }
        if (avoidThreat && neighborIdx !== startIdx) {
          const tdx = neighbor.x - threatX;
          const tdz = neighbor.z - threatZ;
          const tdSq = tdx * tdx + tdz * tdz;
          const mdx = (currentNode.x + neighbor.x) * 0.5 - threatX;
          const mdz = (currentNode.z + neighbor.z) * 0.5 - threatZ;
          const mdSq = mdx * mdx + mdz * mdz;
          const minSq = tdSq < mdSq ? tdSq : mdSq;
          if (minSq < threatRadiusSq) {
            const minD = Math.sqrt(minSq);
            const closeness = 1.0 - minD / threatRadius;
            edgeCost += threatWeight * closeness * closeness;
            const td = Math.sqrt(tdSq);
            if (td < curTd - 0.15) {
              edgeCost += threatWeight * closeness * 1.4;
            }
          }
          if (neighborIdx !== endIdx) {
            const nCorner = getMapCornerFactor(neighbor.x, neighbor.z, this.halfSize);
            if (nCorner > 0.08) {
              const cCorner = getMapCornerFactor(currentNode.x, currentNode.z, this.halfSize);
              const deepening = nCorner > cCorner ? 1.5 : 0.6;
              edgeCost += nCorner * 38.0 * deepening;
            }
          }
        }
        if (variationCost) {
          const hVar = (Math.sin(neighbor.x * 12.9898 + neighbor.z * 78.233) * 43758.5453) % 1;
          edgeCost += Math.abs(hVar) * variationCost;
        }

        const tentativeGScore = currentG + edgeCost;
        const prevG = gStamp[neighborIdx] === stamp ? gScore[neighborIdx] : Infinity;

        if (tentativeGScore < prevG) {
          cameFrom[neighborIdx] = currentIdx;
          cameFromEdge[neighborIdx] = edge.typeCode;
          gScore[neighborIdx] = tentativeGScore;
          gStamp[neighborIdx] = stamp;

          const dx = neighbor.x - endX;
          const dy = neighbor.y - endY;
          const dz = neighbor.z - endZ;
          const h = Math.sqrt(dx * dx + dy * dy + dz * dz);
          heap.push(neighborIdx, tentativeGScore + h);
        }
      }
    }

    return null;
  }

  /**
   * Checks if a straight-line corridor between two positions on flat/walkable terrain
   * is free of collision obstacles and within map boundaries.
   */
  public isDirectWalkable(
    from: { x: number; y: number; z: number },
    to: { x: number; y: number; z: number },
    collisionGrid: SpatialHashGrid,
    clearanceRadius: number = PLAYER_RADIUS + 0.05,
  ): boolean {
    if (Math.abs(from.y - to.y) > 0.8) return false;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.1) return true;

    // 1. Zero-allocation Raycast Line of Sight check at torso and knee height
    if (!collisionGrid.hasLineOfSight3D(from.x, from.y + 1.2, from.z, to.x, to.y + 1.2, to.z)) {
      return false;
    }

    if (!collisionGrid.hasLineOfSight3D(from.x, from.y + 0.4, from.z, to.x, to.y + 0.4, to.z)) {
      return false;
    }

    // 2. Fine-grained step corridor check (every 0.25m)
    const stepSize = 0.25;
    const steps = Math.ceil(dist / stepSize);
    const borderMargin = PLAYER_RADIUS - 0.35;
    const minBound = -this.halfSize + borderMargin;
    const maxBound = this.halfSize - borderMargin;
    const checkGroundWater = from.y >= -0.5 && to.y >= -0.5;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = from.x + dx * t;
      const pz = from.z + dz * t;
      const py = from.y + dy * t;

      if (px < minBound || px > maxBound || pz < minBound || pz > maxBound) {
        return false;
      }

      const ix = worldToIndex(px, this.halfSize, this.worldSize);
      const iz = worldToIndex(pz, this.halfSize, this.worldSize);
      const bVal = this.bGrid[ix]?.[iz];
      if (bVal !== undefined && bVal > 0.5 && py < bVal - 0.1) {
        return false;
      }
      const solidVal = this.solidRoofGrid[ix]?.[iz];
      if (solidVal > 0.5 && py < solidVal - 0.1) {
        return false;
      }

      // At s=0 (origin), avoid falsely rejecting an entity standing validly against a wall (e.g. 0.80-0.85m)
      const stepClearance =
        s === 0 ? Math.min(clearanceRadius, PLAYER_RADIUS - 0.04) : clearanceRadius;
      if (isPositionBlocked(px, py, pz, collisionGrid, stepClearance)) {
        return false;
      }

      if (py > CLIMB_THRESHOLD) {
        const floorH = getTerrainHeight(
          px,
          pz,
          py,
          collisionGrid,
          this.bGrid,
          this.wGrid,
          this.worldSize,
          0.6,
        );
        if (Math.abs(floorH - py) > 0.6) {
          return false;
        }
      } else if (checkGroundWater) {
        if (this.wGrid[ix]?.[iz] === 1) {
          return false;
        }
      }
    }

    return true;
  }

  /**
   * Smooths an A* path (String Pulling) by merging consecutive collinear/direct walkable
   * nodes on the same height, while strictly preserving action nodes (jumps, ladders, climbs).
   */
  public smoothPath(
    path: NavNode[],
    collisionGrid: SpatialHashGrid,
    avoidThreat?: { x: number; z: number; radius: number; weight: number },
  ): NavNode[] {
    if (path.length <= 2) return path;

    const smoothed: NavNode[] = [path[0]];
    let currIdx = 0;

    while (currIdx < path.length - 1) {
      let furthestIdx = currIdx + 1;

      // Scan forward up to 8 nodes, stopping immediately before any special transition
      const maxLookahead = Math.min(path.length - 1, currIdx + 8);
      let safeMaxIdx = currIdx + 1;
      for (let k = currIdx; k < maxLookahead; k++) {
        const edgeType = path[k + 1].edgeType ?? this.getEdgeType(path[k], path[k + 1]);
        const heightDiff = Math.abs(path[k].y - path[k + 1].y);
        if (
          (edgeType && edgeType !== 'walk') ||
          heightDiff > CLIMB_THRESHOLD ||
          path[k].id.includes('ladder') ||
          path[k + 1].id.includes('ladder')
        ) {
          break;
        }
        safeMaxIdx = k + 1;
      }

      for (let nextIdx = safeMaxIdx; nextIdx > currIdx + 1; nextIdx--) {
        if (
          this.isDirectWalkable(path[currIdx], path[nextIdx], collisionGrid) &&
          (!avoidThreat ||
            NavigationGraph.isSegmentSafeFromThreat(
              path[currIdx].x,
              path[currIdx].z,
              path[nextIdx].x,
              path[nextIdx].z,
              avoidThreat,
            ))
        ) {
          furthestIdx = nextIdx;
          break;
        }
      }

      const nextNode = { ...path[furthestIdx] };
      nextNode.edgeType =
        path[furthestIdx].edgeType ??
        this.getEdgeType(path[currIdx], path[furthestIdx]) ??
        (nextNode.y < path[currIdx].y - 1.0
          ? 'drop'
          : nextNode.y > path[currIdx].y + CLIMB_THRESHOLD
            ? 'climb'
            : 'walk');
      smoothed.push(nextNode);
      currIdx = furthestIdx;
    }

    return smoothed;
  }

  /**
   * Evaluates and selects the best hiding spot for a Hider AI based on:
   * 1. Distance from seeker and avoiding running toward the seeker
   * 2. Avoiding seeker's predicted movement trajectory
   * 3. Deep Line-of-Sight blockage (cover even against slight seeker peeks)
   * 4. Elevation, rooftop cover & escape routes (penalizing dead ends/map corners)
   */
  public evaluateHidingSpots(
    seekerPos: THREE.Vector3,
    currentAiPos: THREE.Vector3,
    collisionGrid: SpatialHashGrid,
    seekerVel?: THREE.Vector3,
    aiStamina: number = 100,
  ): NavNode | null {
    const arr = this.nodesArray;
    if (arr.length === 0) return null;

    const toSeekerX = seekerPos.x - currentAiPos.x;
    const toSeekerZ = seekerPos.z - currentAiPos.z;
    const distBetween = Math.hypot(toSeekerX, toSeekerZ);
    const dirToSeekerX = distBetween > 0.01 ? toSeekerX / distBetween : 0;
    const dirToSeekerZ = distBetween > 0.01 ? toSeekerZ / distBetween : 0;

    const hasSeekerVel =
      !!seekerVel && seekerVel.x * seekerVel.x + seekerVel.z * seekerVel.z > 0.25;
    const predSeekerX = hasSeekerVel ? seekerPos.x + seekerVel!.x * 2.0 : seekerPos.x;
    const predSeekerZ = hasSeekerVel ? seekerPos.z + seekerVel!.z * 2.0 : seekerPos.z;

    // Fast pass 1: Keep only top 24 safe candidates (strictly avoiding the Seeker's direction unless cornered)
    const topCandidates: ScoredCandidate[] = [];
    const fallbackCandidates: ScoredCandidate[] = [];
    const indexedEdges = this.indexedEdges;
    const halfSize = this.halfSize;
    const avoidCloseClimb = distBetween < 14.0 && aiStamina < 45.0;
    const aiCornerFactor = getMapCornerFactor(currentAiPos.x, currentAiPos.z, halfSize);
    const pinnedInCorner = isSeekerPinningCorner(
      currentAiPos.x,
      currentAiPos.z,
      seekerPos.x,
      seekerPos.z,
      halfSize,
    );
    const nearestCornerX = currentAiPos.x >= 0 ? halfSize : -halfSize;
    const nearestCornerZ = currentAiPos.z >= 0 ? halfSize : -halfSize;
    const aiDistToCorner = Math.hypot(
      nearestCornerX - currentAiPos.x,
      nearestCornerZ - currentAiPos.z,
    );

    for (let i = 0; i < arr.length; i++) {
      const edges = indexedEdges[i];
      if (edges.length === 0) continue;

      const node = arr[i];
      const dsx = node.x - seekerPos.x;
      const dsz = node.z - seekerPos.z;
      const distToSeekerSq = dsx * dsx + dsz * dsz;
      if (distToSeekerSq < 36.0) continue;
      const distToSeeker = Math.sqrt(distToSeekerSq);

      const dxAi = node.x - currentAiPos.x;
      const dzAi = node.z - currentAiPos.z;
      const distToAi = Math.hypot(dxAi, dzAi);
      const nodeCornerFactor = getMapCornerFactor(node.x, node.z, halfSize);
      const nodeDistToCorner = Math.hypot(nearestCornerX - node.x, nearestCornerZ - node.z);

      const distWeight = distBetween < 15.0 ? 0.65 : 0.35;
      let score = Math.min(distToSeeker, 36.0) * 4.0 - distToAi * distWeight + Math.random() * 4.0;

      if (distBetween < 24.0 && distToAi < 5.0) {
        score -= (5.0 - distToAi) * 7.5;
      }

      let isTowardSeeker = false;
      if (distToAi > 1.0 && distBetween > 0.5 && distBetween < 28.0) {
        const dotTowardsSeeker =
          (dxAi / distToAi) * dirToSeekerX + (dzAi / distToAi) * dirToSeekerZ;
        if (pinnedInCorner && nodeCornerFactor < 0.12 && nodeDistToCorner > aiDistToCorner + 2.0) {
          const segClear = getSegmentClearanceFromPoint(
            currentAiPos.x,
            currentAiPos.z,
            node.x,
            node.z,
            seekerPos.x,
            seekerPos.z,
          );
          if (dotTowardsSeeker < 0.78 && segClear >= Math.min(distBetween * 0.56, 5.0)) {
            score -= Math.max(0, dotTowardsSeeker) * 45.0;
            score += 110.0 * (1 - nodeCornerFactor);
          } else if (dotTowardsSeeker > 0.05) {
            score -= dotTowardsSeeker * 240.0;
            if (dotTowardsSeeker > 0.3 && distBetween < 22.0) {
              isTowardSeeker = true;
            }
          } else if (dotTowardsSeeker < -0.15) {
            score += -dotTowardsSeeker * 65.0;
          }
        } else if (dotTowardsSeeker > 0.05) {
          score -= dotTowardsSeeker * 240.0;
          if (dotTowardsSeeker > 0.3 && distBetween < 22.0) {
            isTowardSeeker = true;
          }
        } else if (dotTowardsSeeker < -0.15) {
          const awayScale =
            !pinnedInCorner && nodeCornerFactor > 0.12
              ? Math.max(0, 1 - nodeCornerFactor * 4)
              : 1.0;
          score += -dotTowardsSeeker * 65.0 * awayScale;
        }
      }

      if (hasSeekerVel) {
        const distToPred = Math.hypot(node.x - predSeekerX, node.z - predSeekerZ);
        if (distToPred < 9.0) {
          score -= (9.0 - distToPred) * 10.0;
        }
      }

      if (node.y >= 2.5) {
        score += avoidCloseClimb ? -35.0 : 30.0;
      }
      if (node.isCorner) score += 20.0;
      if (node.isWater) score -= 45.0;

      if (edges.length <= 2) score -= 25.0;
      else if (edges.length >= 5) score += 10.0;

      if (nodeCornerFactor > 0) {
        score -= nodeCornerFactor * 340.0 + nodeCornerFactor * nodeCornerFactor * 140.0;
      }
      if (
        pinnedInCorner &&
        (nodeCornerFactor >= Math.max(0.08, aiCornerFactor * 0.85) ||
          (nodeCornerFactor > 0.04 && nodeDistToCorner < aiDistToCorner + 1.5))
      ) {
        score -= 160.0;
      }
      const marginX = halfSize - Math.abs(node.x);
      const marginZ = halfSize - Math.abs(node.z);
      const edgeZone = 2.5;
      const minMargin = Math.min(marginX, marginZ);
      if (minMargin < edgeZone) {
        score -= (1 - minMargin / edgeZone) * 35.0;
      }

      if (isTowardSeeker) {
        insertTopK(fallbackCandidates, node, score, 12);
      } else {
        insertTopK(topCandidates, node, score, 24);
      }
    }

    const candidates = topCandidates.length > 0 ? topCandidates : fallbackCandidates;
    if (candidates.length === 0) return null;

    // Fast pass 2: Run 3D Line of Sight & deep cover check ONLY on top candidates
    let bestNode: NavNode | null = candidates[0].node;
    let highestFinalScore = -Infinity;

    for (let i = 0; i < candidates.length; i++) {
      const { node, score: initialScore } = candidates[i];
      const hasDirectLOS = collisionGrid.hasLineOfSight3D(
        seekerPos.x,
        seekerPos.y + 1.5,
        seekerPos.z,
        node.x,
        node.y + 1.0,
        node.z,
      );

      let coverBonus = !hasDirectLOS ? 120.0 : -80.0;

      if (!hasDirectLOS) {
        const vx = node.x - seekerPos.x;
        const vz = node.z - seekerPos.z;
        const len = Math.hypot(vx, vz) || 1;
        const perpX = (-vz / len) * 2.5;
        const perpZ = (vx / len) * 2.5;
        const peekLeftBlocked = !collisionGrid.hasLineOfSight3D(
          seekerPos.x + perpX,
          seekerPos.y + 1.5,
          seekerPos.z + perpZ,
          node.x,
          node.y + 1.0,
          node.z,
        );
        const peekRightBlocked =
          peekLeftBlocked &&
          !collisionGrid.hasLineOfSight3D(
            seekerPos.x - perpX,
            seekerPos.y + 1.5,
            seekerPos.z - perpZ,
            node.x,
            node.y + 1.0,
            node.z,
          );
        if (peekRightBlocked) {
          coverBonus += 45.0;
        }
      }

      const finalScore = initialScore + coverBonus;
      if (finalScore > highestFinalScore) {
        highestFinalScore = finalScore;
        bestNode = node;
      }
    }

    return bestNode;
  }

  /**
   * Selects strategic search targets / vantage points for a Seeker AI:
   * 1. If searching near last known position: looks for elevated rooftop vantage points with LOS towards the spot
   * 2. If scouting/patrolling: prioritizes elevated vantage points across unvisited quadrants
   */
  public findStrategicVantageTarget(
    currentPos: THREE.Vector3,
    lastKnownPos: THREE.Vector3 | null,
    visitedQuadrants: Set<number>,
    collisionGrid: SpatialHashGrid,
  ): NavNode | null {
    const arr = this.nodesArray;
    if (arr.length === 0) return null;

    const getQuad = (x: number, z: number): number => {
      if (x >= 0 && z >= 0) return 1;
      if (x < 0 && z >= 0) return 2;
      if (x < 0 && z < 0) return 3;
      return 4;
    };

    if (lastKnownPos) {
      const top: ScoredCandidate[] = [];
      const indexedEdges = this.indexedEdges;
      for (let i = 0; i < arr.length; i++) {
        if (indexedEdges[i].length === 0) continue;
        const node = arr[i];
        if (node.isWater) continue;
        const dx = node.x - lastKnownPos.x;
        const dz = node.z - lastKnownPos.z;
        const distSq = dx * dx + dz * dz;
        if (distSq < 4.0 || distSq > 484.0) continue;

        let score = 0;
        if (node.y >= 2.5) score += 30.0 + node.y * 2.0;
        score -= Math.hypot(node.x - currentPos.x, node.z - currentPos.z) * 0.5;
        insertTopK(top, node, score, 8);
      }

      if (top.length > 0) {
        let bestNode: NavNode | null = top[0].node;
        let highest = -Infinity;
        for (let i = 0; i < top.length; i++) {
          const item = top[i];
          const hasLOS = collisionGrid.hasLineOfSight3D(
            item.node.x,
            item.node.y + 1.5,
            item.node.z,
            lastKnownPos.x,
            lastKnownPos.y + 1.0,
            lastKnownPos.z,
          );
          const finalScore = item.score + (hasLOS ? 50.0 : 0);
          if (finalScore > highest) {
            highest = finalScore;
            bestNode = item.node;
          }
        }
        return bestNode;
      }
    }

    let bestPatrolNode: NavNode | null = null;
    let highestPatrolScore = -Infinity;
    const patrolIndexedEdges = this.indexedEdges;

    for (let i = 0; i < arr.length; i++) {
      if (patrolIndexedEdges[i].length === 0) continue;
      const node = arr[i];

      const dx = node.x - currentPos.x;
      const dz = node.z - currentPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 36.0) continue;
      const distToCurr = Math.sqrt(distSq);

      const quad = getQuad(node.x, node.z);
      let score = 0;

      if (!visitedQuadrants.has(quad)) {
        score += 50.0;
      }

      if (node.y >= 2.5) {
        score += 30.0 + node.y * 2.0;
      } else if (node.isCorner) {
        score += 35.0;
      }

      score += Math.min(distToCurr, 25.0);
      if (node.isWater) score -= 40.0;

      if (score > highestPatrolScore) {
        highestPatrolScore = score;
        bestPatrolNode = node;
      }
    }

    return bestPatrolNode;
  }

  /**
   * Finds a guaranteed reachable patrol target across quadrants and returns both
   * the target node and the precomputed smoothed path.
   */
  public findReachablePatrolTarget(
    currentPos: THREE.Vector3,
    visitedQuadrants: Set<number>,
    collisionGrid: SpatialHashGrid,
  ): { target: NavNode; path: NavNode[] } | null {
    const arr = this.nodesArray;
    if (arr.length === 0) return null;

    const getQuad = (x: number, z: number): number => {
      if (x >= 0 && z >= 0) return 1;
      if (x < 0 && z >= 0) return 2;
      if (x < 0 && z < 0) return 3;
      return 4;
    };

    const topCandidates: ScoredCandidate[] = [];
    const indexedEdges = this.indexedEdges;

    for (let i = 0; i < arr.length; i++) {
      if (indexedEdges[i].length === 0) continue;
      const node = arr[i];
      if (node.isWater) continue;

      const dx = node.x - currentPos.x;
      const dz = node.z - currentPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < 36.0) continue;
      const distToCurr = Math.sqrt(distSq);

      const quad = getQuad(node.x, node.z);
      let score = Math.random() * 14.0;

      if (!visitedQuadrants.has(quad)) {
        score += 60.0;
      }

      if (node.isCorner) score += 30.0;
      if (node.y < 2.0) score += 20.0;
      if (node.y >= 2.5) score += 15.0;

      score += Math.min(distToCurr, 28.0);

      insertTopK(topCandidates, node, score, 16);
    }

    for (let i = 0; i < topCandidates.length; i++) {
      const candidate = topCandidates[i].node;
      scratchPatrolTarget.set(candidate.x, candidate.y, candidate.z);
      const rawPath = this.findPath(currentPos, scratchPatrolTarget);
      if (rawPath && rawPath.length > 1) {
        const smoothedPath = this.smoothPath(rawPath, collisionGrid);
        return { target: candidate, path: smoothedPath };
      }
    }

    return null;
  }

  /**
   * Finds the best nearby hiding spots / corners to search when investigating
   * an area where visual contact was lost or noise was heard.
   */
  public findNearbySearchSpots(
    searchOrigin: THREE.Vector3,
    minRadius: number = 3.0,
    maxRadius: number = 18.0,
    excludeNodeIds?: Set<string>,
    preferredDir?: THREE.Vector3,
    wheatCells?: Set<number>,
  ): NavNode[] {
    const arr = this.nodesArray;
    if (arr.length === 0) return [];

    const hasPreferredDir =
      !!preferredDir && preferredDir.x * preferredDir.x + preferredDir.z * preferredDir.z > 0.01;
    let prefX = 0;
    let prefZ = 0;
    if (hasPreferredDir && preferredDir) {
      const len = Math.hypot(preferredDir.x, preferredDir.z) || 1;
      prefX = preferredDir.x / len;
      prefZ = preferredDir.z / len;
    }

    const minRadSq = minRadius * minRadius;
    const maxRadSq = maxRadius * maxRadius;
    const top: ScoredCandidate[] = [];
    const indexedEdges = this.indexedEdges;
    const hasWheat = Boolean(wheatCells && wheatCells.size > 0);
    const size = this.worldSize;
    const halfSize = this.halfSize;

    for (let i = 0; i < arr.length; i++) {
      if (indexedEdges[i].length === 0) continue;
      const node = arr[i];
      if (node.isWater) continue;
      if (excludeNodeIds && excludeNodeIds.has(node.id)) continue;

      const dx = node.x - searchOrigin.x;
      const dz = node.z - searchOrigin.z;
      const distSq = dx * dx + dz * dz;
      if (distSq < minRadSq || distSq > maxRadSq) continue;
      const dist = Math.sqrt(distSq);

      let score = Math.random() * 5.0;
      if (node.isCorner) score += 38.0;
      if (node.y >= 2.0) score += 25.0;

      if (hasWheat && node.y < 0.6) {
        const wgx = worldToIndex(node.x, halfSize, size);
        const wgz = worldToIndex(node.z, halfSize, size);
        if (wheatCells!.has(wgx * size + wgz)) {
          score += 34.0;
        }
      }

      score += (1.0 - Math.abs(dist - 8.0) / maxRadius) * 20.0;

      if (hasPreferredDir && dist > 0.5) {
        const dot = (dx / dist) * prefX + (dz / dist) * prefZ;
        if (dot > 0) score += dot * 38.0;
      }

      insertTopK(top, node, score, 4);
    }

    return top.map((c) => c.node);
  }
}
