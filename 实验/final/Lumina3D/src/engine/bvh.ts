/**
 * SAH-BVH 加速结构构建器与 GPU RGBA32F 纹理打包器
 * - 每个三角形打包 7 个 RGBA32F 像素（v0, v1, v2, n0, n1, n2, matIdx/extra）
 * - 每个 BVH 节点打包 2 个 RGBA32F 像素（min+leftFirst, max+count）
 * - 每个材质打包 3 个 RGBA32F 像素（albedo+type, rough+ior+emission+tex, bump+0+0+0）
 * - 同时输出物体世界包围盒，供画布点击拾取零开销复用
 */

import { buildGeometry } from '../geometry';
import { Vec3, buildTRS, hexToRgbLinear } from '../geometry/math';
import { MaterialType, SceneObject, TextureMode } from '../scene/types';

const MAT_TYPE_ID: Record<MaterialType, number> = {
  diffuse: 0,
  metal: 1,
  glass: 2,
  emissive: 3,
  planet: 4,
};

const TEX_TYPE_ID: Record<TextureMode, number> = {
  none: 0,
  checker: 1,
  marble: 2,
  wood: 3,
  stone: 4,
};

export interface PackedTex {
  data: Float32Array;
  width: number;
  height: number;
}

export interface ObjectBounds {
  id: string;
  min: Vec3;
  max: Vec3;
}

export interface PackedScene {
  triTex: PackedTex;
  bvhTex: PackedTex;
  matTex: PackedTex;
  triCount: number;
  bvhNodeCount: number;
  matCount: number;
  objectBounds: ObjectBounds[];
  seaY: number;
  seaMountains: Float32Array; // 6 * 4 floats: [0]=seaY,seaVisible; [1..5]=x,z,h,r
  rasterData: Float32Array;
  rasterVertCount: number;
}

interface Tri {
  v0: Vec3; v1: Vec3; v2: Vec3;
  n0: Vec3; n1: Vec3; n2: Vec3;
  cx: number; cy: number; cz: number;
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  matIdx: number;
}

interface BVHNode {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  leftFirst: number;
  count: number; // >0 叶子节点，0 内部节点
}

function makeTex(totalTexels: number, maxW: number): PackedTex {
  const safe = Math.max(1, totalTexels);
  const width = Math.min(maxW, Math.max(1, safe));
  const height = Math.ceil(safe / width);
  return { data: new Float32Array(width * height * 4), width, height };
}

export function buildPackedScene(objects: SceneObject[], maxTexSize = 2048): PackedScene {
  const tris: Tri[] = [];
  const matData: number[] = [];
  const objectBounds: ObjectBounds[] = [];
  const seaMountains = new Float32Array(24);
  let seaY = 0;
  let seaVisible = 0;
  let mtSlot = 1;

  for (const obj of objects) {
    if (!obj.visible) continue;
    if (obj.seaAnchor === 'water') {
      seaY = obj.position[1];
      seaVisible = 1;
      continue;
    }
    if (obj.seaAnchor === 'mountain') {
      if (mtSlot <= 5) {
        seaMountains[mtSlot * 4 + 0] = obj.position[0];
        seaMountains[mtSlot * 4 + 1] = obj.position[2];
        seaMountains[mtSlot * 4 + 2] = obj.scale[1];
        seaMountains[mtSlot * 4 + 3] = Math.max(obj.scale[0], obj.scale[2]);
        mtSlot++;
      }
      continue;
    }

    const matIdx = matData.length / 12;
    const rgb = hexToRgbLinear(obj.color);
    // 3 texels = 12 floats per material
    matData.push(
      rgb[0], rgb[1], rgb[2], MAT_TYPE_ID[obj.material],
      obj.roughness, obj.ior, obj.emission, TEX_TYPE_ID[obj.texture],
      obj.bumpStrength, 0, 0, 0
    );

    const mesh = buildGeometry(obj.kind, obj.subdivision);
    const { transformPoint, transformNormal } = buildTRS(obj.position, obj.rotation, obj.scale);
    const pos = mesh.positions;
    const nor = mesh.normals;
    const bmin: Vec3 = [Infinity, Infinity, Infinity];
    const bmax: Vec3 = [-Infinity, -Infinity, -Infinity];

    for (let i = 0; i < pos.length; i += 9) {
      const v0 = transformPoint([pos[i], pos[i + 1], pos[i + 2]]);
      const v1 = transformPoint([pos[i + 3], pos[i + 4], pos[i + 5]]);
      const v2 = transformPoint([pos[i + 6], pos[i + 7], pos[i + 8]]);
      const n0 = transformNormal([nor[i], nor[i + 1], nor[i + 2]]);
      const n1 = transformNormal([nor[i + 3], nor[i + 4], nor[i + 5]]);
      const n2 = transformNormal([nor[i + 6], nor[i + 7], nor[i + 8]]);

      const minX = Math.min(v0[0], v1[0], v2[0]);
      const minY = Math.min(v0[1], v1[1], v2[1]);
      const minZ = Math.min(v0[2], v1[2], v2[2]);
      const maxX = Math.max(v0[0], v1[0], v2[0]);
      const maxY = Math.max(v0[1], v1[1], v2[1]);
      const maxZ = Math.max(v0[2], v1[2], v2[2]);

      if (minX < bmin[0]) bmin[0] = minX;
      if (minY < bmin[1]) bmin[1] = minY;
      if (minZ < bmin[2]) bmin[2] = minZ;
      if (maxX > bmax[0]) bmax[0] = maxX;
      if (maxY > bmax[1]) bmax[1] = maxY;
      if (maxZ > bmax[2]) bmax[2] = maxZ;

      tris.push({
        v0, v1, v2, n0, n1, n2,
        cx: (v0[0] + v1[0] + v2[0]) / 3,
        cy: (v0[1] + v1[1] + v2[1]) / 3,
        cz: (v0[2] + v1[2] + v2[2]) / 3,
        minX, minY, minZ, maxX, maxY, maxZ,
        matIdx,
      });
    }
    if (bmin[0] < Infinity) {
      objectBounds.push({ id: obj.id, min: bmin, max: bmax });
    }
  }

  seaMountains[0] = seaY;
  seaMountains[1] = seaVisible;

  // 构建 SAH-BVH（8 桶分箱近似，毫秒级构建）
  const triCount = tris.length;
  const indices = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) indices[i] = i;

  const nodes: BVHNode[] = [];
  if (triCount > 0) {
    const allocNode = (): number => {
      nodes.push({
        minX: Infinity, minY: Infinity, minZ: Infinity,
        maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity,
        leftFirst: 0, count: 0,
      });
      return nodes.length - 1;
    };

    const updateBounds = (nodeIdx: number, start: number, count: number) => {
      const nd = nodes[nodeIdx];
      let mnx = Infinity, mny = Infinity, mnz = Infinity;
      let mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
      for (let i = start; i < start + count; i++) {
        const t = tris[indices[i]];
        if (t.minX < mnx) mnx = t.minX;
        if (t.minY < mny) mny = t.minY;
        if (t.minZ < mnz) mnz = t.minZ;
        if (t.maxX > mxx) mxx = t.maxX;
        if (t.maxY > mxy) mxy = t.maxY;
        if (t.maxZ > mxz) mxz = t.maxZ;
      }
      nd.minX = mnx; nd.minY = mny; nd.minZ = mnz;
      nd.maxX = mxx; nd.maxY = mxy; nd.maxZ = mxz;
    };

    const BINS = 8;
    const binMin = new Float32Array(BINS * 3);
    const binMax = new Float32Array(BINS * 3);
    const binCnt = new Int32Array(BINS);

    const subdivide = (nodeIdx: number, start: number, count: number, depth: number) => {
      const nd = nodes[nodeIdx];
      updateBounds(nodeIdx, start, count);
      if (count <= 4 || depth >= 26) {
        nd.leftFirst = start;
        nd.count = count;
        return;
      }

      const ex = nd.maxX - nd.minX;
      const ey = nd.maxY - nd.minY;
      const ez = nd.maxZ - nd.minZ;
      const parentArea = ex * ey + ey * ez + ez * ex;
      let bestCost = count * parentArea;
      let bestAxis = -1;
      let bestSplit = 0;

      for (let axis = 0; axis < 3; axis++) {
        const bMin = axis === 0 ? nd.minX : axis === 1 ? nd.minY : nd.minZ;
        const bMax = axis === 0 ? nd.maxX : axis === 1 ? nd.maxY : nd.maxZ;
        const span = bMax - bMin;
        if (span < 1e-5) continue;

        binCnt.fill(0);
        for (let b = 0; b < BINS; b++) {
          binMin[b * 3] = binMin[b * 3 + 1] = binMin[b * 3 + 2] = Infinity;
          binMax[b * 3] = binMax[b * 3 + 1] = binMax[b * 3 + 2] = -Infinity;
        }
        const scale = BINS / span;
        for (let i = start; i < start + count; i++) {
          const t = tris[indices[i]];
          const c = axis === 0 ? t.cx : axis === 1 ? t.cy : t.cz;
          const b = Math.min(BINS - 1, Math.max(0, Math.floor((c - bMin) * scale)));
          binCnt[b]++;
          const o = b * 3;
          if (t.minX < binMin[o]) binMin[o] = t.minX;
          if (t.minY < binMin[o + 1]) binMin[o + 1] = t.minY;
          if (t.minZ < binMin[o + 2]) binMin[o + 2] = t.minZ;
          if (t.maxX > binMax[o]) binMax[o] = t.maxX;
          if (t.maxY > binMax[o + 1]) binMax[o + 1] = t.maxY;
          if (t.maxZ > binMax[o + 2]) binMax[o + 2] = t.maxZ;
        }

        for (let s = 1; s < BINS; s++) {
          let lCnt = 0, rCnt = 0;
          let lnx = Infinity, lny = Infinity, lnz = Infinity, lxx = -Infinity, lxy = -Infinity, lxz = -Infinity;
          let rnx = Infinity, rny = Infinity, rnz = Infinity, rxx = -Infinity, rxy = -Infinity, rxz = -Infinity;
          for (let b = 0; b < s; b++) {
            if (!binCnt[b]) continue;
            lCnt += binCnt[b];
            const o = b * 3;
            if (binMin[o] < lnx) lnx = binMin[o];
            if (binMin[o + 1] < lny) lny = binMin[o + 1];
            if (binMin[o + 2] < lnz) lnz = binMin[o + 2];
            if (binMax[o] > lxx) lxx = binMax[o];
            if (binMax[o + 1] > lxy) lxy = binMax[o + 1];
            if (binMax[o + 2] > lxz) lxz = binMax[o + 2];
          }
          for (let b = s; b < BINS; b++) {
            if (!binCnt[b]) continue;
            rCnt += binCnt[b];
            const o = b * 3;
            if (binMin[o] < rnx) rnx = binMin[o];
            if (binMin[o + 1] < rny) rny = binMin[o + 1];
            if (binMin[o + 2] < rnz) rnz = binMin[o + 2];
            if (binMax[o] > rxx) rxx = binMax[o];
            if (binMax[o + 1] > rxy) rxy = binMax[o + 1];
            if (binMax[o + 2] > rxz) rxz = binMax[o + 2];
          }
          if (!lCnt || !rCnt) continue;
          const la = (lxx - lnx) * (lxy - lny) + (lxy - lny) * (lxz - lnz) + (lxz - lnz) * (lxx - lnx);
          const ra = (rxx - rnx) * (rxy - rny) + (rxy - rny) * (rxz - rnz) + (rxz - rnz) * (rxx - rnx);
          const cost = 0.5 * parentArea + lCnt * la + rCnt * ra;
          if (cost < bestCost) {
            bestCost = cost;
            bestAxis = axis;
            bestSplit = bMin + (s / BINS) * span;
          }
        }
      }

      if (bestAxis < 0) {
        nd.leftFirst = start;
        nd.count = count;
        return;
      }

      let i = start;
      let j = start + count - 1;
      while (i <= j) {
        const t = tris[indices[i]];
        const c = bestAxis === 0 ? t.cx : bestAxis === 1 ? t.cy : t.cz;
        if (c < bestSplit) i++;
        else {
          const tmp = indices[i]; indices[i] = indices[j]; indices[j] = tmp;
          j--;
        }
      }
      const leftCount = i - start;
      if (leftCount === 0 || leftCount === count) {
        nd.leftFirst = start;
        nd.count = count;
        return;
      }
      const leftIdx = allocNode();
      const rightIdx = allocNode();
      nd.leftFirst = leftIdx;
      nd.count = 0;
      subdivide(leftIdx, start, leftCount, depth + 1);
      subdivide(rightIdx, i, count - leftCount, depth + 1);
    };

    allocNode();
    subdivide(0, 0, triCount, 0);
  }

  // 打包三角形纹理（每三角形 7 个 RGBA32F texel）
  const triTex = makeTex(triCount * 7, maxTexSize);
  for (let k = 0; k < triCount; k++) {
    const t = tris[indices[k]];
    const o = k * 28;
    triTex.data[o + 0] = t.v0[0]; triTex.data[o + 1] = t.v0[1]; triTex.data[o + 2] = t.v0[2]; triTex.data[o + 3] = t.matIdx;
    triTex.data[o + 4] = t.v1[0]; triTex.data[o + 5] = t.v1[1]; triTex.data[o + 6] = t.v1[2]; triTex.data[o + 7] = 0;
    triTex.data[o + 8] = t.v2[0]; triTex.data[o + 9] = t.v2[1]; triTex.data[o + 10] = t.v2[2]; triTex.data[o + 11] = 0;
    triTex.data[o + 12] = t.n0[0]; triTex.data[o + 13] = t.n0[1]; triTex.data[o + 14] = t.n0[2]; triTex.data[o + 15] = 0;
    triTex.data[o + 16] = t.n1[0]; triTex.data[o + 17] = t.n1[1]; triTex.data[o + 18] = t.n1[2]; triTex.data[o + 19] = 0;
    triTex.data[o + 20] = t.n2[0]; triTex.data[o + 21] = t.n2[1]; triTex.data[o + 22] = t.n2[2]; triTex.data[o + 23] = 0;
    triTex.data[o + 24] = t.matIdx;
  }

  // 打包 BVH 节点纹理（每节点 2 个 RGBA32F texel）
  const bvhTex = makeTex(nodes.length * 2, maxTexSize);
  for (let i = 0; i < nodes.length; i++) {
    const nd = nodes[i];
    const o = i * 8;
    bvhTex.data[o + 0] = nd.minX; bvhTex.data[o + 1] = nd.minY; bvhTex.data[o + 2] = nd.minZ; bvhTex.data[o + 3] = nd.leftFirst;
    bvhTex.data[o + 4] = nd.maxX; bvhTex.data[o + 5] = nd.maxY; bvhTex.data[o + 6] = nd.maxZ; bvhTex.data[o + 7] = nd.count;
  }

  // 打包材质纹理（每材质 3 个 RGBA32F texel）
  const matCount = Math.max(1, matData.length / 12);
  const matTex = makeTex(matCount * 3, maxTexSize);
  matTex.data.set(matData);

  // 同步打包极简光栅化首帧预览 VBO（每顶点 9 float: pos3 + nor3 + col3）
  const rasterVertCount = triCount * 3;
  const rasterData = new Float32Array(rasterVertCount * 9);
  for (let k = 0; k < triCount; k++) {
    const t = tris[k];
    const mBase = t.matIdx * 12;
    const cr = matData[mBase + 0] ?? 0.7;
    const cg = matData[mBase + 1] ?? 0.7;
    const cb = matData[mBase + 2] ?? 0.7;
    const o = k * 27;
    rasterData[o + 0] = t.v0[0]; rasterData[o + 1] = t.v0[1]; rasterData[o + 2] = t.v0[2];
    rasterData[o + 3] = t.n0[0]; rasterData[o + 4] = t.n0[1]; rasterData[o + 5] = t.n0[2];
    rasterData[o + 6] = cr; rasterData[o + 7] = cg; rasterData[o + 8] = cb;

    rasterData[o + 9] = t.v1[0]; rasterData[o + 10] = t.v1[1]; rasterData[o + 11] = t.v1[2];
    rasterData[o + 12] = t.n1[0]; rasterData[o + 13] = t.n1[1]; rasterData[o + 14] = t.n1[2];
    rasterData[o + 15] = cr; rasterData[o + 16] = cg; rasterData[o + 17] = cb;

    rasterData[o + 18] = t.v2[0]; rasterData[o + 19] = t.v2[1]; rasterData[o + 20] = t.v2[2];
    rasterData[o + 21] = t.n2[0]; rasterData[o + 22] = t.n2[1]; rasterData[o + 23] = t.n2[2];
    rasterData[o + 24] = cr; rasterData[o + 25] = cg; rasterData[o + 26] = cb;
  }

  return {
    triTex, bvhTex, matTex,
    triCount, bvhNodeCount: nodes.length, matCount,
    objectBounds, seaY, seaMountains,
    rasterData, rasterVertCount,
  };
}
