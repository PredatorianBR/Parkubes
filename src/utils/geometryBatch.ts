import * as THREE from 'three';

/**
 * Shared time uniform updated once per frame from VoxelSeek so all residential
 * blinking windows animate on the GPU with zero per-window useFrame callbacks.
 */
export const sharedWindowTimeUniform = { value: 0 };

// Unit cube face definitions with verified CCW outward-facing winding
const BOX_FACES: ReadonlyArray<{
  normal: readonly [number, number, number];
  corners: ReadonlyArray<readonly [number, number, number]>;
}> = [
  {
    normal: [1, 0, 0],
    corners: [
      [0.5, 0.5, 0.5],
      [0.5, -0.5, 0.5],
      [0.5, -0.5, -0.5],
      [0.5, 0.5, -0.5],
    ],
  },
  {
    normal: [-1, 0, 0],
    corners: [
      [-0.5, 0.5, -0.5],
      [-0.5, -0.5, -0.5],
      [-0.5, -0.5, 0.5],
      [-0.5, 0.5, 0.5],
    ],
  },
  {
    normal: [0, 1, 0],
    corners: [
      [-0.5, 0.5, -0.5],
      [-0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
      [0.5, 0.5, -0.5],
    ],
  },
  {
    normal: [0, -1, 0],
    corners: [
      [-0.5, -0.5, 0.5],
      [-0.5, -0.5, -0.5],
      [0.5, -0.5, -0.5],
      [0.5, -0.5, 0.5],
    ],
  },
  {
    normal: [0, 0, 1],
    corners: [
      [-0.5, 0.5, 0.5],
      [-0.5, -0.5, 0.5],
      [0.5, -0.5, 0.5],
      [0.5, 0.5, 0.5],
    ],
  },
  {
    normal: [0, 0, -1],
    corners: [
      [0.5, 0.5, -0.5],
      [0.5, -0.5, -0.5],
      [-0.5, -0.5, -0.5],
      [-0.5, 0.5, -0.5],
    ],
  },
];

export interface TransformedBoxSpec {
  /** Local box center before parent transform */
  lx: number;
  ly: number;
  lz: number;
  /** Local box dimensions */
  sx: number;
  sy: number;
  sz: number;
  /** Parent transform matrix (optional; identity if omitted) */
  matrix?: THREE.Matrix4;
  /** Optional vertex color components (linear RGB 0..1) */
  r?: number;
  g?: number;
  b?: number;
}

/**
 * Merges an array of boxes (with optional per-box parent transform and vertex colors)
 * into a single indexed BufferGeometry without allocating temporary BoxGeometry objects.
 */
export function buildMergedBoxesGeometry(
  boxes: TransformedBoxSpec[],
  useVertexColors = false,
): THREE.BufferGeometry {
  const count = boxes.length;
  const vertCount = count * 24;
  const indexCount = count * 36;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const colors = useVertexColors ? new Float32Array(vertCount * 3) : null;
  const indices =
    vertCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);

  let vOffset = 0;
  let iOffset = 0;

  for (let b = 0; b < count; b++) {
    const spec = boxes[b];
    const { lx, ly, lz, sx, sy, sz, matrix } = spec;
    const r = spec.r ?? 1;
    const g = spec.g ?? 1;
    const bl = spec.b ?? 1;

    const e = matrix ? matrix.elements : null;

    for (let f = 0; f < 6; f++) {
      const face = BOX_FACES[f];
      const baseVertex = vOffset;

      let nx = face.normal[0];
      let ny = face.normal[1];
      let nz = face.normal[2];
      if (e) {
        const tnx = e[0] * nx + e[4] * ny + e[8] * nz;
        const tny = e[1] * nx + e[5] * ny + e[9] * nz;
        const tnz = e[2] * nx + e[6] * ny + e[10] * nz;
        const invLen = 1 / (Math.hypot(tnx, tny, tnz) || 1);
        nx = tnx * invLen;
        ny = tny * invLen;
        nz = tnz * invLen;
      }

      for (let c = 0; c < 4; c++) {
        const corner = face.corners[c];
        const px = lx + corner[0] * sx;
        const py = ly + corner[1] * sy;
        const pz = lz + corner[2] * sz;

        const outIdx = vOffset * 3;
        if (e) {
          positions[outIdx] = e[0] * px + e[4] * py + e[8] * pz + e[12];
          positions[outIdx + 1] = e[1] * px + e[5] * py + e[9] * pz + e[13];
          positions[outIdx + 2] = e[2] * px + e[6] * py + e[10] * pz + e[14];
        } else {
          positions[outIdx] = px;
          positions[outIdx + 1] = py;
          positions[outIdx + 2] = pz;
        }

        normals[outIdx] = nx;
        normals[outIdx + 1] = ny;
        normals[outIdx + 2] = nz;

        if (colors) {
          colors[outIdx] = r;
          colors[outIdx + 1] = g;
          colors[outIdx + 2] = bl;
        }

        vOffset++;
      }

      indices[iOffset++] = baseVertex;
      indices[iOffset++] = baseVertex + 1;
      indices[iOffset++] = baseVertex + 2;
      indices[iOffset++] = baseVertex;
      indices[iOffset++] = baseVertex + 2;
      indices[iOffset++] = baseVertex + 3;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (colors) {
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

export interface GreedyRect {
  x: number;
  z: number;
  w: number;
  d: number;
  val: number;
}

/**
 * 2D greedy meshing over a grid[x][z] (size x size).
 * Merges maximal contiguous axis-aligned rectangles sharing the same value
 * for cells where `include(val)` is true.
 */
export function greedyMesh2D(
  size: number,
  getValue: (x: number, z: number) => number,
  include: (val: number) => boolean,
): GreedyRect[] {
  const visited = new Uint8Array(size * size);
  const rects: GreedyRect[] = [];

  for (let x = 0; x < size; x++) {
    const rowOff = x * size;
    for (let z = 0; z < size; z++) {
      if (visited[rowOff + z]) continue;
      const val = getValue(x, z);
      if (!include(val)) continue;

      // Expand along Z
      let d = 1;
      while (z + d < size && !visited[rowOff + z + d] && getValue(x, z + d) === val) {
        d++;
      }

      // Expand along X while entire Z span matches
      let w = 1;
      outer: while (x + w < size) {
        const nextRow = (x + w) * size;
        for (let dz = 0; dz < d; dz++) {
          if (visited[nextRow + z + dz] || getValue(x + w, z + dz) !== val) {
            break outer;
          }
        }
        w++;
      }

      // Mark rectangle visited
      for (let dx = 0; dx < w; dx++) {
        const rOff = (x + dx) * size;
        for (let dz = 0; dz < d; dz++) {
          visited[rOff + z + dz] = 1;
        }
      }

      rects.push({ x, z, w, d, val });
    }
  }

  return rects;
}
