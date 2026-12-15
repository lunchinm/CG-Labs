import { EXP2_GENERATORS } from './exp2';
import { CATALOG_GENERATORS, CatalogKind } from './catalog';
import { Vec3, cross3, norm3, sub3 } from './math';

export type GeometryKind =
  | 'sphere'
  | 'cube'
  | 'plane'
  | 'ring'
  | 'torus'
  | 'cone'
  | 'cylinder'
  | 'icosahedron'
  | 'mobius'
  | 'helix'
  | 'teapot'
  | 'hat'
  | 'torusKnot'
  | 'gearTrain'
  | CatalogKind;

export interface RawMesh {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
}

function pushTri(
  pos: number[], nor: number[],
  a: Vec3, b: Vec3, c: Vec3,
  na: Vec3, nb: Vec3, nc: Vec3
): void {
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  nor.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
}

function pushFlatTri(pos: number[], nor: number[], a: Vec3, b: Vec3, c: Vec3): void {
  const n = norm3(cross3(sub3(b, a), sub3(c, a)));
  pushTri(pos, nor, a, b, c, n, n, n);
}

function buildSphere(segs: number): RawMesh {
  const s = Math.max(6, Math.min(64, Math.round(segs)));
  const rings = Math.max(5, Math.round(s * 0.55));
  const pos: number[] = [];
  const nor: number[] = [];
  const pt = (j: number, i: number): [Vec3, Vec3] => {
    const phi = (j / rings) * Math.PI;
    const theta = (i / s) * Math.PI * 2;
    const nx = Math.sin(phi) * Math.cos(theta);
    const ny = Math.cos(phi);
    const nz = Math.sin(phi) * Math.sin(theta);
    return [[nx * 0.5, ny * 0.5, nz * 0.5], [nx, ny, nz]];
  };
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < s; i++) {
      const [p00, n00] = pt(j, i);
      const [p10, n10] = pt(j + 1, i);
      const [p11, n11] = pt(j + 1, i + 1);
      const [p01, n01] = pt(j, i + 1);
      if (j > 0) pushTri(pos, nor, p00, p01, p10, n00, n01, n10);
      if (j < rings - 1) pushTri(pos, nor, p01, p11, p10, n01, n11, n10);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildCube(segs: number): RawMesh {
  const nDiv = Math.max(1, Math.min(12, Math.round(segs / 8)));
  const pos: number[] = [];
  const nor: number[] = [];
  const h = 0.5;
  const faces: [Vec3, Vec3, Vec3, Vec3][] = [
    [[-h, -h, h], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[h, -h, -h], [-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[h, -h, h], [0, 0, -1], [0, 1, 0], [1, 0, 0]],
    [[-h, -h, -h], [0, 0, 1], [0, 1, 0], [-1, 0, 0]],
    [[-h, h, h], [1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-h, -h, -h], [1, 0, 0], [0, 0, 1], [0, -1, 0]],
  ];
  for (const [orig, u, v, n] of faces) {
    for (let j = 0; j < nDiv; j++) {
      for (let i = 0; i < nDiv; i++) {
        const u0 = i / nDiv, u1 = (i + 1) / nDiv;
        const v0 = j / nDiv, v1 = (j + 1) / nDiv;
        const p = (uu: number, vv: number): Vec3 => [
          orig[0] + u[0] * uu + v[0] * vv,
          orig[1] + u[1] * uu + v[1] * vv,
          orig[2] + u[2] * uu + v[2] * vv,
        ];
        const a = p(u0, v0), b = p(u1, v0), c = p(u1, v1), d = p(u0, v1);
        pushTri(pos, nor, a, b, c, n, n, n);
        pushTri(pos, nor, a, c, d, n, n, n);
      }
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildPlane(): RawMesh {
  const n: Vec3 = [0, 1, 0];
  const pos: number[] = [];
  const nor: number[] = [];
  pushTri(pos, nor, [-1, 0, 1], [1, 0, 1], [1, 0, -1], n, n, n);
  pushTri(pos, nor, [-1, 0, 1], [1, 0, -1], [-1, 0, -1], n, n, n);
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildRing(segs: number): RawMesh {
  const s = Math.max(12, Math.min(72, Math.round(segs)));
  const pos: number[] = [];
  const nor: number[] = [];
  const rIn = 0.62, rOut = 1.05;
  const nUp: Vec3 = [0, 1, 0];
  for (let i = 0; i < s; i++) {
    const a0 = (i / s) * Math.PI * 2;
    const a1 = ((i + 1) / s) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const p00: Vec3 = [rIn * c0, 0, rIn * s0];
    const p01: Vec3 = [rOut * c0, 0, rOut * s0];
    const p11: Vec3 = [rOut * c1, 0, rOut * s1];
    const p10: Vec3 = [rIn * c1, 0, rIn * s1];
    pushTri(pos, nor, p00, p10, p11, nUp, nUp, nUp);
    pushTri(pos, nor, p00, p11, p01, nUp, nUp, nUp);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildTorus(segs: number): RawMesh {
  const uSegs = Math.max(12, Math.min(64, Math.round(segs)));
  const vSegs = Math.max(8, Math.min(36, Math.round(segs * 0.6)));
  const R = 0.42, r = 0.16;
  const pos: number[] = [];
  const nor: number[] = [];
  const pt = (i: number, j: number): [Vec3, Vec3] => {
    const u = (i / uSegs) * Math.PI * 2;
    const v = (j / vSegs) * Math.PI * 2;
    const cu = Math.cos(u), su = Math.sin(u);
    const cv = Math.cos(v), sv = Math.sin(v);
    const rr = R + r * cv;
    return [[rr * cu, r * sv, rr * su], [cv * cu, sv, cv * su]];
  };
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const [p00, n00] = pt(i, j);
      const [p10, n10] = pt(i + 1, j);
      const [p11, n11] = pt(i + 1, j + 1);
      const [p01, n01] = pt(i, j + 1);
      pushTri(pos, nor, p00, p10, p11, n00, n10, n11);
      pushTri(pos, nor, p00, p11, p01, n00, n11, n01);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildCone(segs: number): RawMesh {
  const s = Math.max(8, Math.min(64, Math.round(segs)));
  const r = 0.48, h = 1.0;
  const yBot = -0.5, yTop = 0.5;
  const pos: number[] = [];
  const nor: number[] = [];
  const apex: Vec3 = [0, yTop, 0];
  const center: Vec3 = [0, yBot, 0];
  const nDown: Vec3 = [0, -1, 0];
  const slope = r / h;
  for (let i = 0; i < s; i++) {
    const a0 = (i / s) * Math.PI * 2;
    const a1 = ((i + 1) / s) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const p0: Vec3 = [r * Math.cos(a0), yBot, r * Math.sin(a0)];
    const p1: Vec3 = [r * Math.cos(a1), yBot, r * Math.sin(a1)];
    const n0 = norm3([Math.cos(a0), slope, Math.sin(a0)]);
    const n1 = norm3([Math.cos(a1), slope, Math.sin(a1)]);
    const nm = norm3([Math.cos(am), slope, Math.sin(am)]);
    pushTri(pos, nor, p0, p1, apex, n0, n1, nm);
    pushTri(pos, nor, center, p1, p0, nDown, nDown, nDown);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildCylinder(segs: number): RawMesh {
  const s = Math.max(8, Math.min(64, Math.round(segs)));
  const r = 0.42, yBot = -0.5, yTop = 0.5;
  const pos: number[] = [];
  const nor: number[] = [];
  const cTop: Vec3 = [0, yTop, 0];
  const cBot: Vec3 = [0, yBot, 0];
  const nUp: Vec3 = [0, 1, 0];
  const nDn: Vec3 = [0, -1, 0];
  for (let i = 0; i < s; i++) {
    const a0 = (i / s) * Math.PI * 2;
    const a1 = ((i + 1) / s) * Math.PI * 2;
    const n0: Vec3 = [Math.cos(a0), 0, Math.sin(a0)];
    const n1: Vec3 = [Math.cos(a1), 0, Math.sin(a1)];
    const b0: Vec3 = [r * n0[0], yBot, r * n0[2]];
    const b1: Vec3 = [r * n1[0], yBot, r * n1[2]];
    const t0: Vec3 = [r * n0[0], yTop, r * n0[2]];
    const t1: Vec3 = [r * n1[0], yTop, r * n1[2]];
    pushTri(pos, nor, b0, b1, t1, n0, n1, n1);
    pushTri(pos, nor, b0, t1, t0, n0, n1, n0);
    pushTri(pos, nor, cTop, t0, t1, nUp, nUp, nUp);
    pushTri(pos, nor, cBot, b1, b0, nDn, nDn, nDn);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildIcosahedron(segs: number): RawMesh {
  const detail = segs < 16 ? 0 : (segs < 36 ? 1 : 2);
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawV: Vec3[] = [
    [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
    [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
    [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1],
  ].map((v) => {
    const n = norm3(v as Vec3);
    return [n[0] * 0.52, n[1] * 0.52, n[2] * 0.52] as Vec3;
  });
  let tris: [Vec3, Vec3, Vec3][] = [
    [rawV[0], rawV[11], rawV[5]], [rawV[0], rawV[5], rawV[1]], [rawV[0], rawV[1], rawV[7]],
    [rawV[0], rawV[7], rawV[10]], [rawV[0], rawV[10], rawV[11]], [rawV[1], rawV[5], rawV[9]],
    [rawV[5], rawV[11], rawV[4]], [rawV[11], rawV[10], rawV[2]], [rawV[10], rawV[7], rawV[6]],
    [rawV[7], rawV[1], rawV[8]], [rawV[3], rawV[9], rawV[4]], [rawV[3], rawV[4], rawV[2]],
    [rawV[3], rawV[2], rawV[6]], [rawV[3], rawV[6], rawV[8]], [rawV[3], rawV[8], rawV[9]],
    [rawV[4], rawV[9], rawV[5]], [rawV[2], rawV[4], rawV[11]], [rawV[6], rawV[2], rawV[10]],
    [rawV[8], rawV[6], rawV[7]], [rawV[9], rawV[8], rawV[1]],
  ];
  const mid = (a: Vec3, b: Vec3): Vec3 => {
    const n = norm3([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]);
    return [n[0] * 0.52, n[1] * 0.52, n[2] * 0.52];
  };
  for (let d = 0; d < detail; d++) {
    const next: [Vec3, Vec3, Vec3][] = [];
    for (const [a, b, c] of tris) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    tris = next;
  }
  const pos: number[] = [];
  const nor: number[] = [];
  for (const [a, b, c] of tris) pushFlatTri(pos, nor, a, b, c);
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildMobius(segs: number): RawMesh {
  const uSegs = Math.max(24, Math.min(96, Math.round(segs * 2)));
  const vSegs = 8;
  const R = 0.45, halfW = 0.16;
  const pos: number[] = [];
  const nor: number[] = [];
  const evalPt = (u: number, v: number): Vec3 => {
    const cu = Math.cos(u), su = Math.sin(u);
    const ch = Math.cos(u * 0.5), sh = Math.sin(u * 0.5);
    const r = R + v * ch;
    return [r * cu, v * sh, r * su];
  };
  for (let i = 0; i < uSegs; i++) {
    const u0 = (i / uSegs) * Math.PI * 2;
    const u1 = ((i + 1) / uSegs) * Math.PI * 2;
    for (let j = 0; j < vSegs; j++) {
      const v0 = -halfW + (j / vSegs) * (halfW * 2);
      const v1 = -halfW + ((j + 1) / vSegs) * (halfW * 2);
      const p00 = evalPt(u0, v0), p10 = evalPt(u1, v0);
      const p11 = evalPt(u1, v1), p01 = evalPt(u0, v1);
      pushFlatTri(pos, nor, p00, p10, p11);
      pushFlatTri(pos, nor, p00, p11, p01);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

function buildHelix(segs: number): RawMesh {
  const uSegs = Math.max(48, Math.min(180, Math.round(segs * 3)));
  const vSegs = Math.max(8, Math.min(20, Math.round(segs * 0.45)));
  const turns = 3.0, R = 0.36, tubeR = 0.085, height = 0.96;
  const pos: number[] = [];
  const nor: number[] = [];
  const frame = (t: number): { c: Vec3; n: Vec3; b: Vec3 } => {
    const a = t * turns * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const c: Vec3 = [R * ca, (t - 0.5) * height, R * sa];
    const T = norm3([-R * sa * turns * Math.PI * 2, height, R * ca * turns * Math.PI * 2]);
    const N = norm3([-ca, 0, -sa]);
    const B = norm3(cross3(T, N));
    return { c, n: N, b: B };
  };
  const pt = (i: number, j: number): [Vec3, Vec3] => {
    const f = frame(i / uSegs);
    const phi = (j / vSegs) * Math.PI * 2;
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const nn = norm3([f.n[0] * cp + f.b[0] * sp, f.n[1] * cp + f.b[1] * sp, f.n[2] * cp + f.b[2] * sp]);
    return [[f.c[0] + nn[0] * tubeR, f.c[1] + nn[1] * tubeR, f.c[2] + nn[2] * tubeR], nn];
  };
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const [p00, n00] = pt(i, j);
      const [p10, n10] = pt(i + 1, j);
      const [p11, n11] = pt(i + 1, j + 1);
      const [p01, n01] = pt(i, j + 1);
      pushTri(pos, nor, p00, p10, p11, n00, n10, n11);
      pushTri(pos, nor, p00, p11, p01, n00, n11, n01);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

const meshCache = new Map<string, RawMesh>();

export function buildGeometry(kind: GeometryKind, subdivision = 32): RawMesh {
  const key = `${kind}:${subdivision}`;
  const cached = meshCache.get(key);
  if (cached) return cached;

  let mesh: RawMesh;
  switch (kind) {
    case 'sphere': mesh = buildSphere(subdivision); break;
    case 'cube': mesh = buildCube(subdivision); break;
    case 'plane': mesh = buildPlane(); break;
    case 'ring': mesh = buildRing(subdivision); break;
    case 'torus': mesh = buildTorus(subdivision); break;
    case 'cone': mesh = buildCone(subdivision); break;
    case 'cylinder': mesh = buildCylinder(subdivision); break;
    case 'icosahedron': mesh = buildIcosahedron(subdivision); break;
    case 'mobius': mesh = buildMobius(subdivision); break;
    case 'helix': mesh = buildHelix(subdivision); break;
    case 'teapot': mesh = EXP2_GENERATORS.teapot(Math.max(4, Math.min(18, Math.round(subdivision / 3)))); break;
    case 'hat': mesh = EXP2_GENERATORS.hat(Math.max(12, Math.min(56, Math.round(subdivision))), Math.max(12, Math.min(56, Math.round(subdivision)))); break;
    case 'torusKnot': mesh = EXP2_GENERATORS.torusKnot(Math.max(48, Math.min(200, Math.round(subdivision * 4))), Math.max(8, Math.min(28, Math.round(subdivision * 0.6)))); break;
    case 'gearTrain': mesh = EXP2_GENERATORS.gearTrain(); break;
    default: mesh = CATALOG_GENERATORS[kind as CatalogKind](); break;
  }
  const nArr = mesh.normals;
  if (nArr.length >= 3 && Math.abs(Math.hypot(nArr[0], nArr[1], nArr[2]) - 1) > 0.1) {
    const fixed = new Float32Array(nArr.length);
    for (let i = 0; i < nArr.length; i += 3) {
      const n = norm3([nArr[i], nArr[i + 1], nArr[i + 2]]);
      fixed[i] = n[0]; fixed[i + 1] = n[1]; fixed[i + 2] = n[2];
    }
    mesh = { positions: mesh.positions, normals: fixed };
  }
  meshCache.set(key, mesh);
  return mesh;
}
