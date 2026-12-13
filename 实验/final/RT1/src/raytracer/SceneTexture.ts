/**
 * 场景数据 → RGBA32F 纹理打包
 * WebGL2 无 SSBO，三角形/材质数组须打包进浮点纹理，片元着色器用 texelFetch 读取。
 *
 * 布局（与 path-tracer.frag 的 fetchTri / fetchMat 一一对应）：
 *   三角形：每三角形 8 texel（v0 / e1 / e2 / face_norm / n0 / n1 / n2 / data）
 *   材质：  每材质 3 texel（type_albedo / fuzz_ior / absorption）
 * 线性 texel 索引 = 元素索引 * 每元素 texel 数 + field，
 * 再由纹理宽度换算为二维坐标 (linear % width, linear / width)。
 */

import { SceneData } from './SceneBuilder';

export const TRI_TEXELS = 8;
export const MAT_TEXELS = 3;

export interface PackedTexture {
  width: number;
  height: number;
  data: Float32Array;
}

export interface PackedSceneTextures {
  triangle: PackedTexture;
  material: PackedTexture;
  triCount: number;
  matCount: number;
}

/** 把线性 texel 索引写入二维纹理对应的 4 个浮点分量 */
function writeVec4(
  data: Float32Array,
  width: number,
  linear: number,
  a: number, b: number, c: number, d: number,
): void {
  const x = linear % width;
  const y = Math.floor(linear / width);
  const o = (y * width + x) * 4;
  data[o] = a; data[o + 1] = b; data[o + 2] = c; data[o + 3] = d;
}

/** 尽量接近方形的纹理宽度，且不超过 GL 最大纹理尺寸 */
function chooseWidth(texels: number, maxWidth: number): number {
  const w = Math.ceil(Math.sqrt(texels));
  return Math.max(1, Math.min(w, maxWidth));
}

export function packSceneTextures(scene: SceneData, maxWidth: number): PackedSceneTextures {
  const triCount = scene.triangles.length;
  const matCount = scene.materials.length;

  // ── 三角形纹理 ──
  const triTexels = Math.max(1, triCount) * TRI_TEXELS;
  const triWidth = chooseWidth(triTexels, maxWidth);
  const triHeight = Math.ceil(triTexels / triWidth);
  const triangle: PackedTexture = {
    width: triWidth,
    height: triHeight,
    data: new Float32Array(triWidth * triHeight * 4),
  };

  for (let i = 0; i < triCount; i++) {
    const t = scene.triangles[i];
    const b = i * TRI_TEXELS;
    writeVec4(triangle.data, triWidth, b + 0, t.v0.x, t.v0.y, t.v0.z, 0);
    writeVec4(triangle.data, triWidth, b + 1, t.edge1.x, t.edge1.y, t.edge1.z, 0);
    writeVec4(triangle.data, triWidth, b + 2, t.edge2.x, t.edge2.y, t.edge2.z, 0);
    writeVec4(triangle.data, triWidth, b + 3, t.faceNormal.x, t.faceNormal.y, t.faceNormal.z, 0);
    writeVec4(triangle.data, triWidth, b + 4, t.n0.x, t.n0.y, t.n0.z, 0);
    writeVec4(triangle.data, triWidth, b + 5, t.n1.x, t.n1.y, t.n1.z, 0);
    writeVec4(triangle.data, triWidth, b + 6, t.n2.x, t.n2.y, t.n2.z, 0);
    writeVec4(triangle.data, triWidth, b + 7, t.materialIndex, 0, 0, 0);
  }

  // ── 材质纹理 ──
  const matTexels = Math.max(1, matCount) * MAT_TEXELS;
  const matWidth = chooseWidth(matTexels, maxWidth);
  const matHeight = Math.ceil(matTexels / matWidth);
  const material: PackedTexture = {
    width: matWidth,
    height: matHeight,
    data: new Float32Array(matWidth * matHeight * 4),
  };

  for (let i = 0; i < matCount; i++) {
    const m = scene.materials[i];
    const b = i * MAT_TEXELS;
    writeVec4(material.data, matWidth, b + 0, m.type, m.albedo.x, m.albedo.y, m.albedo.z);
    writeVec4(material.data, matWidth, b + 1, m.fuzz, m.ior, m.absorption.x, 0);
    writeVec4(material.data, matWidth, b + 2, m.absorption.x, m.absorption.y, m.absorption.z, 0);
  }

  return { triangle, material, triCount, matCount };
}
