/**
 * 将 GameObjectData[] 转换为光追引擎可用的三角形 + 材质
 * 新材质系统参考 Material.ts
 */

import { GameObjectData } from '../scene/GameObject';
import { Vec3, Triangle } from './Geometry';
import { RTMaterial, Material, createMaterial } from './Material';
import { Logger } from '../utils/Logger';
import { EXP2_GENERATORS, Exp2Kind } from '../models/exp2';

export interface SceneData {
  triangles: Triangle[];
  materials: RTMaterial[];       // GPU 兼容
  cpuMaterials: Material[];      // CPU 路径追踪
}

const toRad = (deg: number) => deg * Math.PI / 180;

// ══════════════════════════════════════════════════════════
// 旋转矩阵
// ══════════════════════════════════════════════════════════

function buildRotationMatrix(rx: number, ry: number, rz: number): (v: Vec3) => Vec3 {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  const m00 = cy * cz + sx * sy * sz, m01 = -cy * sz + sx * sy * cz, m02 = cx * sy;
  const m10 = cx * sz,                    m11 = cx * cz,                     m12 = -sx;
  const m20 = -sy * cz + sx * cy * sz,    m21 = sy * sz + sx * cy * cz,     m22 = cx * cy;

  return (v: Vec3): Vec3 => new Vec3(
    m00 * v.x + m01 * v.y + m02 * v.z,
    m10 * v.x + m11 * v.y + m12 * v.z,
    m20 * v.x + m21 * v.y + m22 * v.z
  );
}

// ══════════════════════════════════════════════════════════
// 三角形生成
// ══════════════════════════════════════════════════════════

function addTri(tris: Triangle[], a: Vec3, b: Vec3, c: Vec3, matIdx: number): void {
  const n = b.sub(a).cross(c.sub(a)).normalize();
  tris.push(new Triangle(a, b, c, n, n, n, matIdx));
}

/** UV Sphere */
function buildSphere(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const r = 0.5, segs = Math.max(4, Math.round(subd)), rings = Math.max(4, Math.round(subd / 2));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));

  const verts: Vec3[][] = [];
  for (let j = 0; j <= rings; j++) {
    const phi = (j / rings) * Math.PI;
    const row: Vec3[] = [];
    for (let i = 0; i <= segs; i++) {
      const theta = (i / segs) * Math.PI * 2;
      row.push(rotM(new Vec3(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta))).mul(scl).add(pos));
    }
    verts.push(row);
  }

  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = verts[j][i], b = verts[j][i + 1], c = verts[j + 1][i], d = verts[j + 1][i + 1];
      if (j > 0) addTri(tris, a, b, c, matIdx);
      if (j < rings - 1) addTri(tris, b, d, c, matIdx);
    }
  }
  return tris;
}

/** 立方体 */
function buildCube(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const h = 0.5, n = Math.max(1, Math.round(Math.min(subd, 32)));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));

  const faces: { o: Vec3; u: Vec3; v: Vec3 }[] = [
    { o: new Vec3(h, -h, -h), u: new Vec3(0, 1, 0), v: new Vec3(0, 0, 1) },
    { o: new Vec3(-h, -h, h), u: new Vec3(0, 1, 0), v: new Vec3(0, 0, -1) },
    { o: new Vec3(-h, h, -h), u: new Vec3(0, 0, 1), v: new Vec3(1, 0, 0) },
    { o: new Vec3(-h, -h, h), u: new Vec3(0, 0, -1), v: new Vec3(1, 0, 0) },
    { o: new Vec3(-h, -h, h), u: new Vec3(1, 0, 0), v: new Vec3(0, 1, 0) },
    { o: new Vec3(h, -h, -h), u: new Vec3(-1, 0, 0), v: new Vec3(0, 1, 0) },
  ];

  const step = 1 / n;
  for (const face of faces) {
    const rows: Vec3[][] = [];
    for (let j = 0; j <= n; j++) {
      const row: Vec3[] = [];
      for (let i = 0; i <= n; i++) {
        row.push(rotM(face.o.add(face.u.mul(2 * h * i * step)).add(face.v.mul(2 * h * j * step))).mul(scl).add(pos));
      }
      rows.push(row);
    }
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const a = rows[j][i], b = rows[j][i + 1], c = rows[j + 1][i], d = rows[j + 1][i + 1];
        addTri(tris, a, b, c, matIdx);
        addTri(tris, b, d, c, matIdx);
      }
    }
  }
  return tris;
}

/** 平面（XZ 水平面，法线 +Y） */
function buildPlane(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const h = 1.0, n = Math.max(1, Math.round(Math.min(subd, 48)));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));

  const step = 1 / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x0 = -h + 2 * h * i * step, x1 = x0 + 2 * h * step;
      const z0 = -h + 2 * h * j * step, z1 = z0 + 2 * h * step;
      const a = rotM(new Vec3(x0, 0, z0)).mul(scl).add(pos);
      const b = rotM(new Vec3(x1, 0, z0)).mul(scl).add(pos);
      const c = rotM(new Vec3(x0, 0, z1)).mul(scl).add(pos);
      const d = rotM(new Vec3(x1, 0, z1)).mul(scl).add(pos);
      addTri(tris, a, c, b, matIdx);
      addTri(tris, b, c, d, matIdx);
    }
  }
  return tris;
}

/** 圆柱 */
function buildCylinder(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const r = 0.5, halfH = 0.5, segs = Math.max(4, Math.round(subd));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));

  const topCenter = rotM(new Vec3(0, halfH, 0)).mul(scl).add(pos);
  const botCenter = rotM(new Vec3(0, -halfH, 0)).mul(scl).add(pos);
  const topRing: Vec3[] = [], botRing: Vec3[] = [];
  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    topRing.push(rotM(new Vec3(r * Math.cos(theta), halfH, r * Math.sin(theta))).mul(scl).add(pos));
    botRing.push(rotM(new Vec3(r * Math.cos(theta), -halfH, r * Math.sin(theta))).mul(scl).add(pos));
  }
  for (let i = 0; i < segs; i++) {
    addTri(tris, botRing[i], topRing[i], botRing[i + 1], matIdx);
    addTri(tris, topRing[i], topRing[i + 1], botRing[i + 1], matIdx);
    addTri(tris, topCenter, topRing[i + 1], topRing[i], matIdx);
    addTri(tris, botCenter, botRing[i + 1], botRing[i], matIdx);
  }
  return tris;
}

/** 胶囊 */
function buildCapsule(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const r = 0.5, halfH = 0.5, segs = Math.max(4, Math.round(subd)), rings = Math.max(2, Math.round(subd / 4));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));

  // 上半球
  for (let j = 0; j < rings; j++) {
    const p0 = (j / rings) * (Math.PI / 2), p1 = ((j + 1) / rings) * (Math.PI / 2);
    for (let i = 0; i < segs; i++) {
      const th0 = (i / segs) * Math.PI * 2, th1 = ((i + 1) / segs) * Math.PI * 2;
      const a = rotM(new Vec3(r * Math.sin(p0) * Math.cos(th0), halfH + r * Math.cos(p0), r * Math.sin(p0) * Math.sin(th0))).mul(scl).add(pos);
      const b = rotM(new Vec3(r * Math.sin(p0) * Math.cos(th1), halfH + r * Math.cos(p0), r * Math.sin(p0) * Math.sin(th1))).mul(scl).add(pos);
      const c = rotM(new Vec3(r * Math.sin(p1) * Math.cos(th0), halfH + r * Math.cos(p1), r * Math.sin(p1) * Math.sin(th0))).mul(scl).add(pos);
      const d = rotM(new Vec3(r * Math.sin(p1) * Math.cos(th1), halfH + r * Math.cos(p1), r * Math.sin(p1) * Math.sin(th1))).mul(scl).add(pos);
      addTri(tris, a, b, c, matIdx);
      addTri(tris, b, d, c, matIdx);
    }
  }

  // 圆柱
  const topRing: Vec3[] = [], botRing: Vec3[] = [];
  for (let i = 0; i <= segs; i++) {
    const theta = (i / segs) * Math.PI * 2;
    topRing.push(rotM(new Vec3(r * Math.cos(theta), halfH, r * Math.sin(theta))).mul(scl).add(pos));
    botRing.push(rotM(new Vec3(r * Math.cos(theta), -halfH, r * Math.sin(theta))).mul(scl).add(pos));
  }
  for (let i = 0; i < segs; i++) {
    addTri(tris, botRing[i], topRing[i], botRing[i + 1], matIdx);
    addTri(tris, topRing[i], topRing[i + 1], botRing[i + 1], matIdx);
  }

  // 下半球
  for (let j = 0; j < rings; j++) {
    const p0 = Math.PI / 2 + (j / rings) * (Math.PI / 2);
    const p1 = Math.PI / 2 + ((j + 1) / rings) * (Math.PI / 2);
    for (let i = 0; i < segs; i++) {
      const th0 = (i / segs) * Math.PI * 2, th1 = ((i + 1) / segs) * Math.PI * 2;
      const a = rotM(new Vec3(r * Math.sin(p0) * Math.cos(th0), -halfH + r * Math.cos(p0), r * Math.sin(p0) * Math.sin(th0))).mul(scl).add(pos);
      const b = rotM(new Vec3(r * Math.sin(p0) * Math.cos(th1), -halfH + r * Math.cos(p0), r * Math.sin(p0) * Math.sin(th1))).mul(scl).add(pos);
      const c = rotM(new Vec3(r * Math.sin(p1) * Math.cos(th0), -halfH + r * Math.cos(p1), r * Math.sin(p1) * Math.sin(th0))).mul(scl).add(pos);
      const d = rotM(new Vec3(r * Math.sin(p1) * Math.cos(th1), -halfH + r * Math.cos(p1), r * Math.sin(p1) * Math.sin(th1))).mul(scl).add(pos);
      addTri(tris, a, b, c, matIdx);
      addTri(tris, b, d, c, matIdx);
    }
  }
  return tris;
}

/** 确定性正弦叠加高度场（无噪声库），取值范围约 [-0.3, 1.0] */
function terrainHeight(x: number, z: number): number {
  return 0.35
    + 0.30 * Math.sin(x * 1.6 + 0.7) * Math.cos(z * 1.4 + 1.1)
    + 0.20 * Math.sin(x * 0.7 + z * 0.9 + 2.3)
    + 0.15 * Math.cos((x - 0.4) * 2.2) * Math.sin((z + 0.3) * 1.8);
}

/** 扁平环带（内 0.6 / 外 1.0，XZ 平面，双面） */
function buildRing(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const rIn = 0.6, rOut = 1.0;
  const radial = Math.max(1, Math.round(subd / 8));
  const circ = Math.max(4, Math.round(subd));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));
  const pt = (x: number, y: number, z: number) => rotM(new Vec3(x, y, z)).mul(scl).add(pos);

  const grid: Vec3[][] = [];
  for (let i = 0; i <= radial; i++) {
    const r = rIn + (rOut - rIn) * (i / radial);
    const row: Vec3[] = [];
    for (let j = 0; j <= circ; j++) {
      const theta = (j / circ) * Math.PI * 2;
      row.push(pt(r * Math.cos(theta), 0, r * Math.sin(theta)));
    }
    grid.push(row);
  }
  for (let i = 0; i < radial; i++) {
    for (let j = 0; j < circ; j++) {
      const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j], d = grid[i + 1][j + 1];
      addTri(tris, a, b, c, matIdx);
      addTri(tris, b, d, c, matIdx);
      addTri(tris, a, c, b, matIdx);
      addTri(tris, b, c, d, matIdx);
    }
  }
  return tris;
}

/** 地形：正弦叠加高度场，高度由 scl.y 控制 */
function buildTerrain(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, subd: number): Triangle[] {
  const tris: Triangle[] = [];
  const n = Math.max(1, Math.round(Math.min(subd, 96)));
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));

  const verts: Vec3[][] = [];
  for (let j = 0; j <= n; j++) {
    const v = -1 + 2 * (j / n);
    const row: Vec3[] = [];
    for (let i = 0; i <= n; i++) {
      const u = -1 + 2 * (i / n);
      row.push(rotM(new Vec3(u, terrainHeight(u, v), v)).mul(scl).add(pos));
    }
    verts.push(row);
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = verts[j][i], b = verts[j][i + 1], c = verts[j + 1][i], d = verts[j + 1][i + 1];
      addTri(tris, a, c, b, matIdx);
      addTri(tris, b, c, d, matIdx);
    }
  }
  return tris;
}

// ══════════════════════════════════════════════════════════
// 实验二模型（茶壶 / 墨西哥帽 / 环面纽结 / 齿轮组）
// ══════════════════════════════════════════════════════════

function buildExp2(pos: Vec3, rot: { x: number; y: number; z: number }, scl: Vec3, matIdx: number, kind: Exp2Kind): Triangle[] {
  const tris: Triangle[] = [];
  const mesh = EXP2_GENERATORS[kind]();
  const rotM = buildRotationMatrix(toRad(rot.x), toRad(rot.y), toRad(rot.z));
  const posArr = mesh.positions, norArr = mesh.normals;
  for (let i = 0; i < posArr.length; i += 9) {
    const a = rotM(new Vec3(posArr[i], posArr[i + 1], posArr[i + 2])).mul(scl).add(pos);
    const b = rotM(new Vec3(posArr[i + 3], posArr[i + 4], posArr[i + 5])).mul(scl).add(pos);
    const c = rotM(new Vec3(posArr[i + 6], posArr[i + 7], posArr[i + 8])).mul(scl).add(pos);
    const na = rotM(new Vec3(norArr[i], norArr[i + 1], norArr[i + 2])).normalize();
    const nb = rotM(new Vec3(norArr[i + 3], norArr[i + 4], norArr[i + 5])).normalize();
    const nc = rotM(new Vec3(norArr[i + 6], norArr[i + 7], norArr[i + 8])).normalize();
    tris.push(new Triangle(a, b, c, na, nb, nc, matIdx));
  }
  return tris;
}

// ══════════════════════════════════════════════════════════
// 场景构建
// ══════════════════════════════════════════════════════════

export function buildSceneData(objects: GameObjectData[]): SceneData {
  const triangles: Triangle[] = [];
  const materials: RTMaterial[] = [];
  const cpuMaterials: Material[] = [];

  for (const obj of objects) {
    if (!obj.visible || obj.anchor) continue;

    const { cpu, gpu } = createMaterial(obj.materialType, obj.color);
    const matIdx = materials.length;
    materials.push(gpu);
    cpuMaterials.push(cpu);

    const pos = new Vec3(obj.position.x, obj.position.y, obj.position.z);
    const rot = obj.rotation;
    const scl = new Vec3(obj.scale.x, obj.scale.y, obj.scale.z);

    let objTris: Triangle[];
    switch (obj.type) {
      case 'sphere':   objTris = buildSphere(pos, rot, scl, matIdx, obj.subdivision); break;
      case 'cube':     objTris = buildCube(pos, rot, scl, matIdx, Math.min(obj.subdivision, 32)); break;
      case 'plane':    objTris = buildPlane(pos, rot, scl, matIdx, Math.min(obj.subdivision, 48)); break;
      case 'cylinder': objTris = buildCylinder(pos, rot, scl, matIdx, obj.subdivision); break;
      case 'capsule':  objTris = buildCapsule(pos, rot, scl, matIdx, obj.subdivision); break;
      case 'planet':   objTris = buildSphere(pos, rot, scl, matIdx, obj.subdivision); break;
      case 'ring':     objTris = buildRing(pos, rot, scl, matIdx, obj.subdivision); break;
      case 'terrain':  objTris = buildTerrain(pos, rot, scl, matIdx, obj.subdivision); break;
      case 'teapot':   objTris = buildExp2(pos, rot, scl, matIdx, 'teapot'); break;
      case 'hat':      objTris = buildExp2(pos, rot, scl, matIdx, 'hat'); break;
      case 'torusKnot': objTris = buildExp2(pos, rot, scl, matIdx, 'torusKnot'); break;
      case 'gearTrain': objTris = buildExp2(pos, rot, scl, matIdx, 'gearTrain'); break;
      default: continue;
    }

    for (const tri of objTris) triangles.push(tri);
  }

  return { triangles, materials, cpuMaterials };
}