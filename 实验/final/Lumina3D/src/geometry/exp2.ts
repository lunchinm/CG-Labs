/**
 * 实验二物体的三角形网格生成器（纯几何，无 Three.js 依赖）
 * 数据与算法移植自 实验\2\2\models-data.js + teapot-data.js，
 * 输出 { positions, normals } 数组（每顶点一份，三角形按 0-1-2 顺序）。
 * 坐标系统一为 Y 轴向上（与 RT1 一致）。
 */

export interface MeshData {
  positions: number[]; // [x0,y0,z0, x1,y1,z1, ...]
  normals: number[];   // [nx0,ny0,nz0, ...] 与 positions 同长
}

function pushTri(
  pos: number[], nor: number[],
  p0: number[], p1: number[], p2: number[],
  n0: number[], n1: number[], n2: number[]
): void {
  pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
  nor.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2]);
}

function norm(v: number[]): number[] {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross(a: number[], b: number[]): number[] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function faceNormal(p0: number[], p1: number[], p2: number[]): number[] {
  return norm(cross(
    [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
    [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]],
  ));
}

/* ==================================================================
 * 1) 墨西哥帽 y = sin(πr)/(πr)
 * ================================================================== */
export function generateHat(rows = 44, cols = 44): MeshData {
  const pos: number[] = [], nor: number[] = [];
  const data: number[][] = [];
  for (let i = 0; i < rows; i++) {
    data[i] = [];
    for (let j = 0; j < cols; j++) {
      const x = (j * 2) / (cols - 1) - 1;
      const z = (i * 2) / (rows - 1) - 1;
      const r = Math.sqrt(x * x + z * z);
      data[i][j] = r === 0 ? 1 : Math.sin(Math.PI * r) / (Math.PI * r);
    }
  }
  const hatNormal = (x: number, z: number): number[] => {
    const r = Math.sqrt(x * x + z * z);
    let dydr = 0;
    if (r > 1e-6) dydr = (Math.PI * r * Math.cos(Math.PI * r) - Math.sin(Math.PI * r)) / (Math.PI * r * r);
    if (r > 1e-6) return norm([-dydr * x / r, 1, -dydr * z / r]);
    return [0, 1, 0];
  };
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const xA = (j * 2) / (cols - 1) - 1;
      const xB = ((j + 1) * 2) / (cols - 1) - 1;
      const zA = (i * 2) / (rows - 1) - 1;
      const zC = ((i + 1) * 2) / (rows - 1) - 1;
      const A = [xA, data[i][j], zA];
      const B = [xB, data[i][j + 1], zA];
      const C = [xB, data[i + 1][j + 1], zC];
      const D = [xA, data[i + 1][j], zC];
      pushTri(pos, nor, A, D, C, hatNormal(xA, zA), hatNormal(xA, zC), hatNormal(xB, zC));
      pushTri(pos, nor, A, C, B, hatNormal(xA, zA), hatNormal(xB, zC), hatNormal(xB, zA));
    }
  }
  return { positions: pos, normals: nor };
}

/* ==================================================================
 * 2) 环面纽结 (p=2, q=3)
 * ================================================================== */
export function generateTorusKnot(nu = 180, nv = 28): MeshData {
  const pos: number[] = [], nor: number[] = [];
  const P = 2, Q = 3, R = 1.35, r = 0.4;
  const tmax = 2 * Math.PI * P;
  const curve = (t: number): number[] => {
    const rr = R + Math.cos(Q * t);
    return [rr * Math.cos(t), -Math.sin(Q * t), rr * Math.sin(t)];
  };

  for (let i = 0; i < nu; i++) {
    const t0 = (tmax * i) / nu, t1 = (tmax * (i + 1)) / nu;
    const c0 = curve(t0), c1 = curve(t1);
    const h = 1e-4;
    const tan0 = norm([curve(t0 + h)[0] - curve(t0 - h)[0], curve(t0 + h)[1] - curve(t0 - h)[1], curve(t0 + h)[2] - curve(t0 - h)[2]]);
    const tan1 = norm([curve(t1 + h)[0] - curve(t1 - h)[0], curve(t1 + h)[1] - curve(t1 - h)[1], curve(t1 + h)[2] - curve(t1 - h)[2]]);
    const ref0: [number, number, number] = Math.abs(tan0[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const ref1: [number, number, number] = Math.abs(tan1[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const N0 = norm(cross(tan0, ref0)), B0 = cross(tan0, N0);
    const N1 = norm(cross(tan1, ref1)), B1 = cross(tan1, N1);

    for (let j = 0; j < nv; j++) {
      const f0 = (2 * Math.PI * j) / nv, f1 = (2 * Math.PI * (j + 1)) / nv;
      const ring = (c: number[], N: number[], B: number[], f: number) => {
        const cs = Math.cos(f), sn = Math.sin(f);
        const nx = N[0] * cs + B[0] * sn, ny = N[1] * cs + B[1] * sn, nz = N[2] * cs + B[2] * sn;
        return { p: [c[0] + nx * r, c[1] + ny * r, c[2] + nz * r], n: [nx, ny, nz] };
      };
      const v00 = ring(c0, N0, B0, f0);
      const v01 = ring(c0, N0, B0, f1);
      const v11 = ring(c1, N1, B1, f1);
      const v10 = ring(c1, N1, B1, f0);
      pushTri(pos, nor, v00.p, v01.p, v11.p, v00.n, v01.n, v11.n);
      pushTri(pos, nor, v00.p, v11.p, v10.p, v00.n, v11.n, v10.n);
    }
  }
  // 居中 + 缩放到最大跨度 2.6
  return normalize(pos, nor, 2.6);
}

/* ==================================================================
 * 3) Newell 茶壶（32 个双三次 Bézier 补丁）
 * ================================================================== */
const TEAPOT_PATCHES: number[] = [
0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    3, 16, 17, 18, 7, 19, 20, 21, 11, 22, 23, 24, 15, 25, 26, 27,
    18, 28, 29, 30, 21, 31, 32, 33, 24, 34, 35, 36, 27, 37, 38, 39,
    30, 40, 41, 0, 33, 42, 43, 4, 36, 44, 45, 8, 39, 46, 47, 12,
    12, 13, 14, 15, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59,
    15, 25, 26, 27, 51, 60, 61, 62, 55, 63, 64, 65, 59, 66, 67, 68,
    27, 37, 38, 39, 62, 69, 70, 71, 65, 72, 73, 74, 68, 75, 76, 77,
    39, 46, 47, 12, 71, 78, 79, 48, 74, 80, 81, 52, 77, 82, 83, 56,
    56, 57, 58, 59, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95,
    59, 66, 67, 68, 87, 96, 97, 98, 91, 99, 100, 101, 95, 102, 103, 104,
    68, 75, 76, 77, 98, 105, 106, 107, 101, 108, 109, 110, 104, 111, 112, 113,
    77, 82, 83, 56, 107, 114, 115, 84, 110, 116, 117, 88, 113, 118, 119, 92,
    120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135,
    123, 136, 137, 120, 127, 138, 139, 124, 131, 140, 141, 128, 135, 142, 143, 132,
    132, 133, 134, 135, 144, 145, 146, 147, 148, 149, 150, 151, 68, 152, 153, 154,
    135, 142, 143, 132, 147, 155, 156, 144, 151, 157, 158, 148, 154, 159, 160, 68,
    161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176,
    164, 177, 178, 161, 168, 179, 180, 165, 172, 181, 182, 169, 176, 183, 184, 173,
    173, 174, 175, 176, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195, 196,
    176, 183, 184, 173, 188, 197, 198, 185, 192, 199, 200, 189, 196, 201, 202, 193,
    203, 203, 203, 203, 204, 205, 206, 207, 208, 208, 208, 208, 209, 210, 211, 212,
    203, 203, 203, 203, 207, 213, 214, 215, 208, 208, 208, 208, 212, 216, 217, 218,
    203, 203, 203, 203, 215, 219, 220, 221, 208, 208, 208, 208, 218, 222, 223, 224,
    203, 203, 203, 203, 221, 225, 226, 204, 208, 208, 208, 208, 224, 227, 228, 209,
    209, 210, 211, 212, 229, 230, 231, 232, 233, 234, 235, 236, 237, 238, 239, 240,
    212, 216, 217, 218, 232, 241, 242, 243, 236, 244, 245, 246, 240, 247, 248, 249,
    218, 222, 223, 224, 243, 250, 251, 252, 246, 253, 254, 255, 249, 256, 257, 258,
    224, 227, 228, 209, 252, 259, 260, 229, 255, 261, 262, 233, 258, 263, 264, 237,
    265, 265, 265, 265, 266, 267, 268, 269, 270, 271, 272, 273, 92, 119, 118, 113,
    265, 265, 265, 265, 269, 274, 275, 276, 273, 277, 278, 279, 113, 112, 111, 104,
    265, 265, 265, 265, 276, 280, 281, 282, 279, 283, 284, 285, 104, 103, 102, 95,
    265, 265, 265, 265, 282, 286, 287, 266, 285, 288, 289, 270, 95, 94, 93, 92,
];

const TEAPOT_VERTICES: number[] = [
1.4, 0, 2.4, 1.4, -0.784, 2.4,
    0.784, -1.4, 2.4, 0, -1.4, 2.4,
    1.3375, 0, 2.53125, 1.3375, -0.749, 2.53125,
    0.749, -1.3375, 2.53125, 0, -1.3375, 2.53125,
    1.4375, 0, 2.53125, 1.4375, -0.805, 2.53125,
    0.805, -1.4375, 2.53125, 0, -1.4375, 2.53125,
    1.5, 0, 2.4, 1.5, -0.84, 2.4,
    0.84, -1.5, 2.4, 0, -1.5, 2.4,
    -0.784, -1.4, 2.4, -1.4, -0.784, 2.4,
    -1.4, 0, 2.4, -0.749, -1.3375, 2.53125,
    -1.3375, -0.749, 2.53125, -1.3375, 0, 2.53125,
    -0.805, -1.4375, 2.53125, -1.4375, -0.805, 2.53125,
    -1.4375, 0, 2.53125, -0.84, -1.5, 2.4,
    -1.5, -0.84, 2.4, -1.5, 0, 2.4,
    -1.4, 0.784, 2.4, -0.784, 1.4, 2.4,
    0, 1.4, 2.4, -1.3375, 0.749, 2.53125,
    -0.749, 1.3375, 2.53125, 0, 1.3375, 2.53125,
    -1.4375, 0.805, 2.53125, -0.805, 1.4375, 2.53125,
    0, 1.4375, 2.53125, -1.5, 0.84, 2.4,
    -0.84, 1.5, 2.4, 0, 1.5, 2.4,
    0.784, 1.4, 2.4, 1.4, 0.784, 2.4,
    0.749, 1.3375, 2.53125, 1.3375, 0.749, 2.53125,
    0.805, 1.4375, 2.53125, 1.4375, 0.805, 2.53125,
    0.84, 1.5, 2.4, 1.5, 0.84, 2.4,
    1.75, 0, 1.875, 1.75, -0.98, 1.875,
    0.98, -1.75, 1.875, 0, -1.75, 1.875,
    2, 0, 1.35, 2, -1.12, 1.35,
    1.12, -2, 1.35, 0, -2, 1.35,
    2, 0, 0.9, 2, -1.12, 0.9,
    1.12, -2, 0.9, 0, -2, 0.9,
    -0.98, -1.75, 1.875, -1.75, -0.98, 1.875,
    -1.75, 0, 1.875, -1.12, -2, 1.35,
    -2, -1.12, 1.35, -2, 0, 1.35,
    -1.12, -2, 0.9, -2, -1.12, 0.9,
    -2, 0, 0.9, -1.75, 0.98, 1.875,
    -0.98, 1.75, 1.875, 0, 1.75, 1.875,
    -2, 1.12, 1.35, -1.12, 2, 1.35,
    0, 2, 1.35, -2, 1.12, 0.9,
    -1.12, 2, 0.9, 0, 2, 0.9,
    0.98, 1.75, 1.875, 1.75, 0.98, 1.875,
    1.12, 2, 1.35, 2, 1.12, 1.35,
    1.12, 2, 0.9, 2, 1.12, 0.9,
    2, 0, 0.45, 2, -1.12, 0.45,
    1.12, -2, 0.45, 0, -2, 0.45,
    1.5, 0, 0.225, 1.5, -0.84, 0.225,
    0.84, -1.5, 0.225, 0, -1.5, 0.225,
    1.5, 0, 0.15, 1.5, -0.84, 0.15,
    0.84, -1.5, 0.15, 0, -1.5, 0.15,
    -1.12, -2, 0.45, -2, -1.12, 0.45,
    -2, 0, 0.45, -0.84, -1.5, 0.225,
    -1.5, -0.84, 0.225, -1.5, 0, 0.225,
    -0.84, -1.5, 0.15, -1.5, -0.84, 0.15,
    -1.5, 0, 0.15, -2, 1.12, 0.45,
    -1.12, 2, 0.45, 0, 2, 0.45,
    -1.5, 0.84, 0.225, -0.84, 1.5, 0.225,
    0, 1.5, 0.225, -1.5, 0.84, 0.15,
    -0.84, 1.5, 0.15, 0, 1.5, 0.15,
    1.12, 2, 0.45, 2, 1.12, 0.45,
    0.84, 1.5, 0.225, 1.5, 0.84, 0.225,
    0.84, 1.5, 0.15, 1.5, 0.84, 0.15,
    -1.6, 0, 2.025, -1.6, -0.3, 2.025,
    -1.5, -0.3, 2.25, -1.5, 0, 2.25,
    -2.3, 0, 2.025, -2.3, -0.3, 2.025,
    -2.5, -0.3, 2.25, -2.5, 0, 2.25,
    -2.7, 0, 2.025, -2.7, -0.3, 2.025,
    -3, -0.3, 2.25, -3, 0, 2.25,
    -2.7, 0, 1.8, -2.7, -0.3, 1.8,
    -3, -0.3, 1.8, -3, 0, 1.8,
    -1.5, 0.3, 2.25, -1.6, 0.3, 2.025,
    -2.5, 0.3, 2.25, -2.3, 0.3, 2.025,
    -3, 0.3, 2.25, -2.7, 0.3, 2.025,
    -3, 0.3, 1.8, -2.7, 0.3, 1.8,
    -2.7, 0, 1.575, -2.7, -0.3, 1.575,
    -3, -0.3, 1.35, -3, 0, 1.35,
    -2.5, 0, 1.125, -2.5, -0.3, 1.125,
    -2.65, -0.3, 0.9375, -2.65, 0, 0.9375,
    -2, -0.3, 0.9, -1.9, -0.3, 0.6,
    -1.9, 0, 0.6, -3, 0.3, 1.35,
    -2.7, 0.3, 1.575, -2.65, 0.3, 0.9375,
    -2.5, 0.3, 1.125, -1.9, 0.3, 0.6,
    -2, 0.3, 0.9, 1.7, 0, 1.425,
    1.7, -0.66, 1.425, 1.7, -0.66, 0.6,
    1.7, 0, 0.6, 2.6, 0, 1.425,
    2.6, -0.66, 1.425, 3.1, -0.66, 0.825,
    3.1, 0, 0.825, 2.3, 0, 2.1,
    2.3, -0.25, 2.1, 2.4, -0.25, 2.025,
    2.4, 0, 2.025, 2.7, 0, 2.4,
    2.7, -0.25, 2.4, 3.3, -0.25, 2.4,
    3.3, 0, 2.4, 1.7, 0.66, 0.6,
    1.7, 0.66, 1.425, 3.1, 0.66, 0.825,
    2.6, 0.66, 1.425, 2.4, 0.25, 2.025,
    2.3, 0.25, 2.1, 3.3, 0.25, 2.4,
    2.7, 0.25, 2.4, 2.8, 0, 2.475,
    2.8, -0.25, 2.475, 3.525, -0.25, 2.49375,
    3.525, 0, 2.49375, 2.9, 0, 2.475,
    2.9, -0.15, 2.475, 3.45, -0.15, 2.5125,
    3.45, 0, 2.5125, 2.8, 0, 2.4,
    2.8, -0.15, 2.4, 3.2, -0.15, 2.4,
    3.2, 0, 2.4, 3.525, 0.25, 2.49375,
    2.8, 0.25, 2.475, 3.45, 0.15, 2.5125,
    2.9, 0.15, 2.475, 3.2, 0.15, 2.4,
    2.8, 0.15, 2.4, 0, 0, 3.15,
    0.8, 0, 3.15, 0.8, -0.45, 3.15,
    0.45, -0.8, 3.15, 0, -0.8, 3.15,
    0, 0, 2.85, 0.2, 0, 2.7,
    0.2, -0.112, 2.7, 0.112, -0.2, 2.7,
    0, -0.2, 2.7, -0.45, -0.8, 3.15,
    -0.8, -0.45, 3.15, -0.8, 0, 3.15,
    -0.112, -0.2, 2.7, -0.2, -0.112, 2.7,
    -0.2, 0, 2.7, -0.8, 0.45, 3.15,
    -0.45, 0.8, 3.15, 0, 0.8, 3.15,
    -0.2, 0.112, 2.7, -0.112, 0.2, 2.7,
    0, 0.2, 2.7, 0.45, 0.8, 3.15,
    0.8, 0.45, 3.15, 0.112, 0.2, 2.7,
    0.2, 0.112, 2.7, 0.4, 0, 2.55,
    0.4, -0.224, 2.55, 0.224, -0.4, 2.55,
    0, -0.4, 2.55, 1.3, 0, 2.55,
    1.3, -0.728, 2.55, 0.728, -1.3, 2.55,
    0, -1.3, 2.55, 1.3, 0, 2.4,
    1.3, -0.728, 2.4, 0.728, -1.3, 2.4,
    0, -1.3, 2.4, -0.224, -0.4, 2.55,
    -0.4, -0.224, 2.55, -0.4, 0, 2.55,
    -0.728, -1.3, 2.55, -1.3, -0.728, 2.55,
    -1.3, 0, 2.55, -0.728, -1.3, 2.4,
    -1.3, -0.728, 2.4, -1.3, 0, 2.4,
    -0.4, 0.224, 2.55, -0.224, 0.4, 2.55,
    0, 0.4, 2.55, -1.3, 0.728, 2.55,
    -0.728, 1.3, 2.55, 0, 1.3, 2.55,
    -1.3, 0.728, 2.4, -0.728, 1.3, 2.4,
    0, 1.3, 2.4, 0.224, 0.4, 2.55,
    0.4, 0.224, 2.55, 0.728, 1.3, 2.55,
    1.3, 0.728, 2.55, 0.728, 1.3, 2.4,
    1.3, 0.728, 2.4, 0, 0, 0,
    1.425, 0, 0, 1.425, 0.798, 0,
    0.798, 1.425, 0, 0, 1.425, 0,
    1.5, 0, 0.075, 1.5, 0.84, 0.075,
    0.84, 1.5, 0.075, 0, 1.5, 0.075,
    -0.798, 1.425, 0, -1.425, 0.798, 0,
    -1.425, 0, 0, -0.84, 1.5, 0.075,
    -1.5, 0.84, 0.075, -1.5, 0, 0.075,
    -1.425, -0.798, 0, -0.798, -1.425, 0,
    0, -1.425, 0, -1.5, -0.84, 0.075,
    -0.84, -1.5, 0.075, 0, -1.5, 0.075,
    0.798, -1.425, 0, 1.425, -0.798, 0,
    0.84, -1.5, 0.075, 1.5, -0.84, 0.075,
];

function bernstein(t: number, out: number[], outD: number[]): void {
  const s = 1 - t;
  out[0] = s * s * s; out[1] = 3 * t * s * s; out[2] = 3 * t * t * s; out[3] = t * t * t;
  outD[0] = -3 * s * s; outD[1] = 3 * s * s - 6 * t * s; outD[2] = 6 * t * s - 3 * t * t; outD[3] = 3 * t * t;
}

function evalPatch(cp: number[][][], u: number, v: number): { p: number[]; n: number[] } {
  const bu = [0, 0, 0, 0], du = [0, 0, 0, 0];
  const bv = [0, 0, 0, 0], dv = [0, 0, 0, 0];
  bernstein(u, bu, du); bernstein(v, bv, dv);
  const p = [0, 0, 0], pu = [0, 0, 0], pv = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const c = cp[i][j];
      const w = bu[i] * bv[j], wu = du[i] * bv[j], wv = bu[i] * dv[j];
      p[0] += c[0] * w; p[1] += c[1] * w; p[2] += c[2] * w;
      pu[0] += c[0] * wu; pu[1] += c[1] * wu; pu[2] += c[2] * wu;
      pv[0] += c[0] * wv; pv[1] += c[1] * wv; pv[2] += c[2] * wv;
    }
  }
  let n = cross(pu, pv);
  if (n[0] * p[0] + n[1] * p[1] + n[2] * p[2] < 0) n = [-n[0], -n[1], -n[2]];
  return { p, n: norm(n) };
}

export function generateTeapot(seg = 12): MeshData {
  const pos: number[] = [], nor: number[] = [];
  // 原始数据 Z 轴向上 → 世界 Y 轴向上：(x, y, z) → (x, z, y)
  const ctrl: number[][] = [];
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, minz = 1e9, maxz = -1e9;
  for (let k = 0; k < TEAPOT_VERTICES.length; k += 3) {
    const x = TEAPOT_VERTICES[k], y = TEAPOT_VERTICES[k + 2], z = TEAPOT_VERTICES[k + 1];
    ctrl.push([x, y, z]);
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  const cx = (minx + maxx) * 0.5, cy = (miny + maxy) * 0.5, cz = (minz + maxz) * 0.5;
  const span = Math.max(maxx - minx, maxy - miny, maxz - minz);
  const s = 2.6 / span;
  for (const c of ctrl) { c[0] = (c[0] - cx) * s; c[1] = (c[1] - cy) * s; c[2] = (c[2] - cz) * s; }

  for (let np = 0; np < 32; np++) {
    const cp: number[][][] = [];
    for (let i = 0; i < 4; i++) {
      const row: number[][] = [];
      for (let j = 0; j < 4; j++) row.push(ctrl[TEAPOT_PATCHES[np * 16 + i * 4 + j]]);
      cp.push(row);
    }
    for (let a = 0; a < seg; a++) {
      for (let b = 0; b < seg; b++) {
        const u0 = a / seg, u1 = (a + 1) / seg;
        const v0 = b / seg, v1 = (b + 1) / seg;
        const q00 = evalPatch(cp, u0, v0);
        const q10 = evalPatch(cp, u1, v0);
        const q11 = evalPatch(cp, u1, v1);
        const q01 = evalPatch(cp, u0, v1);
        // 与实验二一致的三角扇顺序（[0,1,2] / [0,2,3]），保证面法线与顶点法线同向
        pushTri(pos, nor, q00.p, q10.p, q11.p, q00.n, q10.n, q11.n);
        pushTri(pos, nor, q00.p, q11.p, q01.p, q00.n, q11.n, q01.n);
      }
    }
  }
  return { positions: pos, normals: nor };
}

/* ==================================================================
 * 4) 齿轮组（三个啮合齿轮，铺在 XZ 平面）
 * ================================================================== */
const GEAR_SPEC = [
  { radius: 1.0, teeth: 20, pos: [0.0, 0.0], phase: 0.0, color: [0.74, 0.62, 0.44] },
  { radius: 0.75, teeth: 15, pos: [1.75, 0.0], phase: Math.PI - Math.PI / 15, color: [0.52, 0.63, 0.78] },
  { radius: 0.6, teeth: 12, pos: [1.35, 1.2894], phase: (17.25 * Math.PI) / 180, color: [0.58, 0.7, 0.52] },
];

function generateGear(pos: number[], nor: number[], radius: number, teeth: number, thickness: number, phase: number, base: number[]): void {
  const N = teeth, pitch = (2 * Math.PI) / N;
  const rootR = radius * 0.8, h = thickness * 0.5;
  const hubR = Math.max(radius * 0.2, 0.02), hubH = thickness * 1.2;

  const prof: number[][] = [];
  for (let k = 0; k < N; k++) {
    const b0 = k * pitch + phase;
    prof.push([rootR, b0 - 0.3 * pitch]);
    prof.push([radius, b0 - 0.12 * pitch]);
    prof.push([radius, b0 + 0.12 * pitch]);
    prof.push([rootR, b0 + 0.3 * pitch]);
  }
  const P = prof.length;
  const at = (i: number, z: number): number[] => {
    const rr = prof[i][0], aa = prof[i][1];
    return [rr * Math.cos(aa), z, rr * Math.sin(aa)]; // XY 平面 → XZ 平面
  };
  const nFront = [0, 1, 0], nBack = [0, -1, 0];
  const cFront = [0, h, 0], cBack = [0, -h, 0];
  for (let i = 0; i < P; i++) {
    const j = (i + 1) % P;
    const f0 = at(i, h), f1 = at(j, h), b0v = at(i, -h), b1v = at(j, -h);
    pushTri(pos, nor, cFront, f1, f0, nFront, nFront, nFront);
    pushTri(pos, nor, cBack, b0v, b1v, nBack, nBack, nBack);
    const am = 0.5 * (prof[i][1] + prof[j][1]);
    const nSide = norm([Math.cos(am), 0, Math.sin(am)]);
    pushTri(pos, nor, b0v, f1, b1v, nSide, nSide, nSide);
    pushTri(pos, nor, b0v, f0, f1, nSide, nSide, nSide);
  }
  // 轮毂
  const HS = 24;
  for (let s = 0; s < HS; s++) {
    const a0 = (2 * Math.PI * s) / HS, a1 = (2 * Math.PI * (s + 1)) / HS;
    const n0 = norm([Math.cos(a0), 0, Math.sin(a0)]);
    const n1 = norm([Math.cos(a1), 0, Math.sin(a1)]);
    const q0 = [hubR * n0[0], -hubH, hubR * n0[2]];
    const q1 = [hubR * n1[0], -hubH, hubR * n1[2]];
    const q2 = [hubR * n1[0], hubH, hubR * n1[2]];
    const q3 = [hubR * n0[0], hubH, hubR * n0[2]];
    pushTri(pos, nor, q0, q2, q1, n0, n1, n1);
    pushTri(pos, nor, q0, q3, q2, n0, n0, n1);
    const hc0 = [0, hubH, 0], hc1 = [0, -hubH, 0];
    pushTri(pos, nor, hc0, q2, q3, nFront, nFront, nFront);
    pushTri(pos, nor, hc1, q0, q1, nBack, nBack, nBack);
  }
}

export function generateGearTrain(): MeshData {
  const pos: number[] = [], nor: number[] = [];
  let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
  for (const g of GEAR_SPEC) {
    minx = Math.min(minx, g.pos[0] - g.radius); maxx = Math.max(maxx, g.pos[0] + g.radius);
    minz = Math.min(minz, g.pos[1] - g.radius); maxz = Math.max(maxz, g.pos[1] + g.radius);
  }
  const cx = (minx + maxx) * 0.5, cz = (minz + maxz) * 0.5;
  const span = Math.max(maxx - minx, maxz - minz) || 1;
  const s = 2.6 / span;
  for (const spec of GEAR_SPEC) {
    const tx = (spec.pos[0] - cx) * s, tz = (spec.pos[1] - cz) * s;
    // 局部生成再平移到轴心位置
    const before = pos.length / 3;
    generateGear(pos, nor, spec.radius * s, spec.teeth, 0.22 * s, spec.phase, spec.color);
    for (let i = before; i < pos.length / 3; i++) {
      pos[i * 3] += tx;
      pos[i * 3 + 2] += tz;
    }
  }
  return { positions: pos, normals: nor };
}

/* ==================================================================
 * 通用：居中 + 缩放
 * ================================================================== */
function normalize(pos: number[], nor: number[], targetSpan: number): MeshData {
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, minz = 1e9, maxz = -1e9;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  const cx = (minx + maxx) * 0.5, cy = (miny + maxy) * 0.5, cz = (minz + maxz) * 0.5;
  const span = Math.max(maxx - minx, maxy - miny, maxz - minz) || 1;
  const s = targetSpan / span;
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (pos[i] - cx) * s; pos[i + 1] = (pos[i + 1] - cy) * s; pos[i + 2] = (pos[i + 2] - cz) * s;
  }
  return { positions: pos, normals: nor };
}

/** 所有实验二物体生成器 */
export const EXP2_GENERATORS = {
  teapot: generateTeapot,
  hat: generateHat,
  torusKnot: generateTorusKnot,
  gearTrain: generateGearTrain,
} as const;

export type Exp2Kind = keyof typeof EXP2_GENERATORS;

