/**
 * 3D 向量、矩阵与射线数学库（纯 TypeScript，零外部依赖）
 * 严格实现计算机图形学标准：
 * - 模型变换矩阵 M = T · Rz · Ry · Rx · S（列主序）
 * - 观察变换矩阵 V = LookAt(eye, target, up)
 * - 透视投影 / 正交投影射线生成与薄透镜景深模型
 */

export type Vec3 = [number, number, number];

export function v3(x = 0, y = 0, z = 0): Vec3 { return [x, y, z]; }
export function add3(a: Vec3, b: Vec3): Vec3 { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function sub3(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function scale3(a: Vec3, s: number): Vec3 { return [a[0] * s, a[1] * s, a[2] * s]; }
export function dot3(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function len3(a: Vec3): number { return Math.hypot(a[0], a[1], a[2]); }
export function norm3(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

export function hexToRgbLinear(hex: string): Vec3 {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0');
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return [Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2)];
}

/** 根据 TRS 欧拉角（度）构建 4×4 模型矩阵与 3×3 法线逆转置矩阵 */
export function buildTRS(pos: Vec3, rotDeg: Vec3, scl: Vec3): {
  transformPoint: (p: Vec3) => Vec3;
  transformNormal: (n: Vec3) => Vec3;
} {
  const rx = rotDeg[0] * Math.PI / 180;
  const ry = rotDeg[1] * Math.PI / 180;
  const rz = rotDeg[2] * Math.PI / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cy * cz;
  const r01 = cz * sx * sy - cx * sz;
  const r02 = cx * cz * sy + sx * sz;
  const r10 = cy * sz;
  const r11 = cx * cz + sx * sy * sz;
  const r12 = cx * sy * sz - cz * sx;
  const r20 = -sy;
  const r21 = cy * sx;
  const r22 = cx * cy;

  const [sxv, syv, szv] = scl;
  const isx = sxv !== 0 ? 1 / sxv : 1;
  const isy = syv !== 0 ? 1 / syv : 1;
  const isz = szv !== 0 ? 1 / szv : 1;

  return {
    transformPoint(p: Vec3): Vec3 {
      const px = p[0] * sxv;
      const py = p[1] * syv;
      const pz = p[2] * szv;
      return [
        r00 * px + r01 * py + r02 * pz + pos[0],
        r10 * px + r11 * py + r12 * pz + pos[1],
        r20 * px + r21 * py + r22 * pz + pos[2],
      ];
    },
    transformNormal(n: Vec3): Vec3 {
      const nx = n[0] * isx;
      const ny = n[1] * isy;
      const nz = n[2] * isz;
      return norm3([
        r00 * nx + r01 * ny + r02 * nz,
        r10 * nx + r11 * ny + r12 * nz,
        r20 * nx + r21 * ny + r22 * nz,
      ]);
    },
  };
}

export interface CameraBasis {
  pos: Vec3;
  target: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  fov: number;
  projection: 'perspective' | 'orthographic';
  orthoHalfHeight: number;
}

export function computeCameraBasis(
  pos: Vec3,
  target: Vec3,
  fov: number,
  projection: 'perspective' | 'orthographic',
  orthoHalfHeight: number
): CameraBasis {
  const forward = norm3(sub3(target, pos));
  const worldUp: Vec3 = Math.abs(forward[1]) > 0.985 ? [0, 0, -1] : [0, 1, 0];
  const right = norm3(cross3(forward, worldUp));
  const up = norm3(cross3(right, forward));
  return { pos, target, forward, right, up, fov, projection, orthoHalfHeight };
}

/** 射线与 AABB 求交（用于鼠标点击拾取物体） */
export function intersectRayAABB(
  ro: Vec3,
  rd: Vec3,
  bmin: Vec3,
  bmax: Vec3
): number {
  let tmin = -Infinity;
  let tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    const invD = 1 / (Math.abs(rd[i]) < 1e-8 ? 1e-8 : rd[i]);
    let t0 = (bmin[i] - ro[i]) * invD;
    let t1 = (bmax[i] - ro[i]) * invD;
    if (invD < 0) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tmin) tmin = t0;
    if (t1 < tmax) tmax = t1;
    if (tmax < tmin) return -1;
  }
  return tmax >= 0 ? (tmin >= 0 ? tmin : tmax) : -1;
}
