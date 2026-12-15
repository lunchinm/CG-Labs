/**
 * 精细 3D 程序化模型库（纯数学生成，无外部资产）
 * 每个生成器输出统一格式 { positions, normals }（每 9 个数一个三角形），
 * 直接供 Three.js 预览层与 CPU/GPU 光线追踪引擎共享，保证预览与渲染 100% 几何一致。
 *
 * 模型清单：
 *   - diamond   水晶钻石（经典明亮式 16 瓣切工，平直切面法线，配透明/镜面材质最佳）
 *   - goblet    高脚酒杯（平滑旋转曲面，含杯足、细杆、杯腹与空心杯口）
 *   - vase      古典花瓶（平滑旋转曲面，含收口瓶颈、丰满瓶肩与底座）
 *   - seashell  螺旋贝壳（对数螺线鹦鹉螺/海螺壳体 + 径向肋纹 + 平滑法线）
 *   - crystal   水晶簇（7 根六棱石英晶柱呈放射状生长，带尖顶锥面与矿石基座）
 *   - pillar    罗马石柱（带方柱础、环饰、16 槽凹纹收分柱身与多立克柱头）
 *   - asteroid  陨石（确定性分形位移 + 撞击坑雕琢的岩石小行星）
 */

export type CatalogKind =
  | 'diamond'
  | 'goblet'
  | 'vase'
  | 'seashell'
  | 'crystal'
  | 'pillar'
  | 'asteroid';

export interface CatalogMesh {
  positions: Float32Array;
  normals: Float32Array;
}

type V3 = [number, number, number];

function sub3(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross3(a: V3, b: V3): V3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
function norm3(v: V3): V3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function pushFlatTri(pos: number[], nor: number[], a: V3, b: V3, c: V3): void {
  const n = norm3(cross3(sub3(b, a), sub3(c, a)));
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  nor.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
}

function pushSmoothTri(
  pos: number[],
  nor: number[],
  a: V3, b: V3, c: V3,
  na: V3, nb: V3, nc: V3
): void {
  pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  nor.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
}

/** 通用平滑旋转体（Lathe）：profile 为 [r, y] 点列，自动按切线方向计算解析平滑法线 */
function buildLathe(profile: [number, number][], segs: number): CatalogMesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const m = profile.length;

  // 计算剖面各点的 2D 外法线 (nr, ny)
  const pNor: [number, number][] = [];
  for (let i = 0; i < m; i++) {
    const prev = profile[Math.max(0, i - 1)];
    const next = profile[Math.min(m - 1, i + 1)];
    const dr = next[0] - prev[0];
    const dy = next[1] - prev[1];
    // 沿剖面从底到顶（y 递增），外法线指向右侧 (dy, -dr)
    const len = Math.hypot(dy, dr) || 1;
    pNor.push([dy / len, -dr / len]);
  }

  for (let i = 0; i < m - 1; i++) {
    const [r0, y0] = profile[i];
    const [r1, y1] = profile[i + 1];
    const [nr0, ny0] = pNor[i];
    const [nr1, ny1] = pNor[i + 1];

    for (let j = 0; j < segs; j++) {
      const a0 = (j / segs) * Math.PI * 2;
      const a1 = ((j + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);

      const p00: V3 = [r0 * c0, y0, r0 * s0];
      const p01: V3 = [r0 * c1, y0, r0 * s1];
      const p10: V3 = [r1 * c0, y1, r1 * s0];
      const p11: V3 = [r1 * c1, y1, r1 * s1];

      const n00: V3 = norm3([nr0 * c0, ny0, nr0 * s0]);
      const n01: V3 = norm3([nr0 * c1, ny0, nr0 * s1]);
      const n10: V3 = norm3([nr1 * c0, ny1, nr1 * s0]);
      const n11: V3 = norm3([nr1 * c1, ny1, nr1 * s1]);

      if (r0 > 1e-4) {
        pushSmoothTri(pos, nor, p00, p10, p01, n00, n10, n01);
      }
      if (r1 > 1e-4) {
        pushSmoothTri(pos, nor, p01, p10, p11, n01, n10, n11);
      }
    }
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

// ══════════════════════════════════════════════════════════
// 1. 水晶钻石（Brilliant Cut Diamond）
// ══════════════════════════════════════════════════════════

function buildDiamond(): CatalogMesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const N = 16;

  const yTable = 0.36;
  const rTable = 0.34;
  const yCrownMid = 0.24;
  const rCrownMid = 0.46;
  const yGirdleTop = 0.10;
  const yGirdleBot = 0.05;
  const rGirdle = 0.56;
  const yCulet = -0.52;

  const tableCenter: V3 = [0, yTable, 0];
  const culet: V3 = [0, yCulet, 0];

  const ring = (r: number, y: number, offset = 0): V3[] => {
    const arr: V3[] = [];
    for (let i = 0; i < N; i++) {
      const a = ((i + offset) / N) * Math.PI * 2;
      arr.push([r * Math.cos(a), y, r * Math.sin(a)]);
    }
    return arr;
  };

  const tRing = ring(rTable, yTable, 0);
  const mRing = ring(rCrownMid, yCrownMid, 0.5);
  const gtRing = ring(rGirdle, yGirdleTop, 0);
  const gbRing = ring(rGirdle, yGirdleBot, 0);

  for (let i = 0; i < N; i++) {
    const ni = (i + 1) % N;
    // 顶部台面（法线 +Y）
    pushFlatTri(pos, nor, tableCenter, tRing[ni], tRing[i]);
    // 星形切面与风筝切面
    pushFlatTri(pos, nor, tRing[i], tRing[ni], mRing[i]);
    pushFlatTri(pos, nor, tRing[ni], gtRing[ni], mRing[i]);
    pushFlatTri(pos, nor, tRing[i], mRing[i], gtRing[i]);
    pushFlatTri(pos, nor, mRing[i], gtRing[ni], gtRing[i]);
    // 腰棱（薄带）
    pushFlatTri(pos, nor, gtRing[i], gtRing[ni], gbRing[i]);
    pushFlatTri(pos, nor, gtRing[ni], gbRing[ni], gbRing[i]);
    // 亭部切面至底尖
    pushFlatTri(pos, nor, gbRing[i], gbRing[ni], culet);
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

// ══════════════════════════════════════════════════════════
// 2. 高脚酒杯（Wine Goblet）
// ══════════════════════════════════════════════════════════

function buildGoblet(): CatalogMesh {
  // 从底座中心向外、向上、绕过杯口、再向杯底内壁闭合
  const profile: [number, number][] = [
    [0.001, -0.58],
    [0.28, -0.58],
    [0.30, -0.56],
    [0.29, -0.53],
    [0.18, -0.51],
    [0.07, -0.47],
    [0.042, -0.40],
    [0.036, -0.18],
    [0.045, -0.06],
    [0.085, 0.00],
    [0.19, 0.06],
    [0.30, 0.16],
    [0.36, 0.28],
    [0.38, 0.40],
    [0.365, 0.50],
    [0.345, 0.58],
    // 杯口圆润过渡到内壁
    [0.332, 0.592],
    [0.320, 0.578],
    [0.338, 0.49],
    [0.352, 0.39],
    [0.332, 0.28],
    [0.275, 0.17],
    [0.175, 0.085],
    [0.07, 0.035],
    [0.001, 0.02],
  ];
  return buildLathe(profile, 56);
}

// ══════════════════════════════════════════════════════════
// 3. 古典花瓶（Classical Amphora / Baluster Vase）
// ══════════════════════════════════════════════════════════

function buildVase(): CatalogMesh {
  const profile: [number, number][] = [
    [0.001, -0.55],
    [0.22, -0.55],
    [0.25, -0.52],
    [0.21, -0.47],
    [0.19, -0.42],
    [0.27, -0.32],
    [0.37, -0.16],
    [0.42, 0.02],
    [0.40, 0.16],
    [0.32, 0.27],
    [0.21, 0.35],
    [0.165, 0.42],
    [0.175, 0.49],
    [0.23, 0.54],
    [0.26, 0.57],
    // 瓶口翻沿至内腔
    [0.245, 0.585],
    [0.20, 0.555],
    [0.145, 0.48],
    [0.135, 0.40],
    [0.18, 0.30],
    [0.26, 0.16],
    [0.001, -0.46],
  ];
  return buildLathe(profile, 56);
}

// ══════════════════════════════════════════════════════════
// 4. 螺旋贝壳（Logarithmic Spiral Seashell）
// ══════════════════════════════════════════════════════════

function buildSeashell(): CatalogMesh {
  const uSteps = 96; // 沿螺线方向
  const vSteps = 28; // 管截面方向
  const turns = 2.65;

  const evalPt = (u: number, v: number): V3 => {
    const theta = u * turns * Math.PI * 2;
    const growth = Math.exp(0.165 * theta);
    // 径向肋纹
    const rib = 1.0 + 0.085 * Math.sin(theta * 9.0) * Math.sin(v);
    const tubeR = 0.042 * growth * rib;
    const spiralR = 0.068 * growth;
    const zLift = -0.32 + 0.032 * growth * 0.65;

    const phi = v; // [0, 2pi]
    const cx = spiralR * Math.cos(theta);
    const cz = spiralR * Math.sin(theta);
    const radial = tubeR * Math.cos(phi);
    const vertical = tubeR * Math.sin(phi);

    return [
      (cx + radial * Math.cos(theta)) * 0.52,
      (zLift + vertical) * 0.52,
      (cz + radial * Math.sin(theta)) * 0.52,
    ];
  };

  // 先采样网格点并按中心差分求平滑法线
  const grid: V3[][] = [];
  const normGrid: V3[][] = [];
  for (let iu = 0; iu <= uSteps; iu++) {
    const u = iu / uSteps;
    const row: V3[] = [];
    const nrow: V3[] = [];
    for (let iv = 0; iv <= vSteps; iv++) {
      const v = (iv / vSteps) * Math.PI * 2;
      const p = evalPt(u, v);
      const du = 0.002;
      const dv = 0.01;
      const pu = sub3(evalPt(Math.min(1, u + du), v), evalPt(Math.max(0, u - du), v));
      const pv = sub3(evalPt(u, v + dv), evalPt(u, v - dv));
      row.push(p);
      nrow.push(norm3(cross3(pv, pu)));
    }
    grid.push(row);
    normGrid.push(nrow);
  }

  const pos: number[] = [];
  const nor: number[] = [];
  for (let iu = 0; iu < uSteps; iu++) {
    for (let iv = 0; iv < vSteps; iv++) {
      const p00 = grid[iu][iv], p10 = grid[iu + 1][iv];
      const p01 = grid[iu][iv + 1], p11 = grid[iu + 1][iv + 1];
      const n00 = normGrid[iu][iv], n10 = normGrid[iu + 1][iv];
      const n01 = normGrid[iu][iv + 1], n11 = normGrid[iu + 1][iv + 1];
      pushSmoothTri(pos, nor, p00, p01, p10, n00, n01, n10);
      pushSmoothTri(pos, nor, p10, p01, p11, n10, n01, n11);
    }
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

// ══════════════════════════════════════════════════════════
// 5. 水晶簇（Quartz Crystal Cluster）
// ══════════════════════════════════════════════════════════

function addCrystalPrism(
  pos: number[],
  nor: number[],
  base: V3,
  dir: V3,
  radius: number,
  bodyLen: number,
  tipLen: number,
  twist: number
): void {
  const up = norm3(dir);
  const ref: V3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const right = norm3(cross3(ref, up));
  const fwd = cross3(up, right);

  const sides = 6;
  const botRing: V3[] = [];
  const topRing: V3[] = [];
  for (let i = 0; i < sides; i++) {
    const a = twist + (i / sides) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const rad: V3 = [
      (right[0] * ca + fwd[0] * sa) * radius,
      (right[1] * ca + fwd[1] * sa) * radius,
      (right[2] * ca + fwd[2] * sa) * radius,
    ];
    botRing.push([base[0] + rad[0], base[1] + rad[1], base[2] + rad[2]]);
    topRing.push([
      base[0] + rad[0] * 0.92 + up[0] * bodyLen,
      base[1] + rad[1] * 0.92 + up[1] * bodyLen,
      base[2] + rad[2] * 0.92 + up[2] * bodyLen,
    ]);
  }
  const apex: V3 = [
    base[0] + up[0] * (bodyLen + tipLen),
    base[1] + up[1] * (bodyLen + tipLen),
    base[2] + up[2] * (bodyLen + tipLen),
  ];

  for (let i = 0; i < sides; i++) {
    const ni = (i + 1) % sides;
    // 六棱柱侧面（硬边切面，折射高光锐利）
    pushFlatTri(pos, nor, botRing[i], botRing[ni], topRing[i]);
    pushFlatTri(pos, nor, botRing[ni], topRing[ni], topRing[i]);
    // 尖顶六棱锥面
    pushFlatTri(pos, nor, topRing[i], topRing[ni], apex);
    // 底面封闭
    pushFlatTri(pos, nor, base, botRing[ni], botRing[i]);
  }
}

function buildCrystal(): CatalogMesh {
  const pos: number[] = [];
  const nor: number[] = [];

  const specs: { base: V3; dir: V3; r: number; body: number; tip: number; twist: number }[] = [
    // 主晶柱
    { base: [0.00, -0.42, 0.00], dir: [0.05, 1.0, -0.04], r: 0.145, body: 0.72, tip: 0.24, twist: 0.2 },
    // 周围 6 根斜向晶柱
    { base: [0.16, -0.44, 0.06], dir: [0.34, 0.92, 0.15], r: 0.11, body: 0.56, tip: 0.20, twist: 0.7 },
    { base: [-0.15, -0.44, 0.10], dir: [-0.32, 0.90, 0.26], r: 0.105, body: 0.52, tip: 0.19, twist: 1.1 },
    { base: [-0.12, -0.45, -0.15], dir: [-0.26, 0.88, -0.38], r: 0.10, body: 0.48, tip: 0.18, twist: 0.4 },
    { base: [0.13, -0.45, -0.14], dir: [0.30, 0.86, -0.34], r: 0.095, body: 0.44, tip: 0.17, twist: 1.5 },
    { base: [0.02, -0.46, 0.20], dir: [0.08, 0.76, 0.62], r: 0.08, body: 0.36, tip: 0.15, twist: 0.9 },
    { base: [-0.24, -0.46, -0.02], dir: [-0.58, 0.78, -0.08], r: 0.078, body: 0.34, tip: 0.14, twist: 0.1 },
  ];

  for (const s of specs) {
    addCrystalPrism(pos, nor, s.base, s.dir, s.r, s.body, s.tip, s.twist);
  }

  // 矿石底座（低矮八棱台）
  const baseSides = 8;
  const rTop = 0.36, rBot = 0.44, yTop = -0.38, yBot = -0.52;
  const cTop: V3 = [0, yTop, 0], cBot: V3 = [0, yBot, 0];
  const topR: V3[] = [], botR: V3[] = [];
  for (let i = 0; i < baseSides; i++) {
    const a = (i / baseSides) * Math.PI * 2;
    const jitter = 0.92 + 0.16 * Math.sin(i * 2.7);
    topR.push([rTop * jitter * Math.cos(a), yTop, rTop * jitter * Math.sin(a)]);
    botR.push([rBot * jitter * Math.cos(a), yBot, rBot * jitter * Math.sin(a)]);
  }
  for (let i = 0; i < baseSides; i++) {
    const ni = (i + 1) % baseSides;
    pushFlatTri(pos, nor, cTop, topR[ni], topR[i]);
    pushFlatTri(pos, nor, botR[i], botR[ni], topR[i]);
    pushFlatTri(pos, nor, botR[ni], topR[ni], topR[i]);
    pushFlatTri(pos, nor, cBot, botR[i], botR[ni]);
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

// ══════════════════════════════════════════════════════════
// 6. 罗马石柱（Classical Fluted Pillar）
// ══════════════════════════════════════════════════════════

function addBox(pos: number[], nor: number[], cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): void {
  const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
  const v = (x: number, y: number, z: number): V3 => [cx + x, cy + y, cz + z];
  const faces: [V3, V3, V3, V3][] = [
    [v(-hx, -hy, hz), v(hx, -hy, hz), v(hx, hy, hz), v(-hx, hy, hz)],
    [v(hx, -hy, -hz), v(-hx, -hy, -hz), v(-hx, hy, -hz), v(hx, hy, -hz)],
    [v(hx, -hy, hz), v(hx, -hy, -hz), v(hx, hy, -hz), v(hx, hy, hz)],
    [v(-hx, -hy, -hz), v(-hx, -hy, hz), v(-hx, hy, hz), v(-hx, hy, -hz)],
    [v(-hx, hy, hz), v(hx, hy, hz), v(hx, hy, -hz), v(-hx, hy, -hz)],
    [v(-hx, -hy, -hz), v(hx, -hy, -hz), v(hx, -hy, hz), v(-hx, -hy, hz)],
  ];
  for (const [a, b, c, d] of faces) {
    pushFlatTri(pos, nor, a, b, c);
    pushFlatTri(pos, nor, a, c, d);
  }
}

function buildPillar(): CatalogMesh {
  const pos: number[] = [];
  const nor: number[] = [];

  // 方形柱础（Plinth）与方形柱顶盖板（Abacus）
  addBox(pos, nor, 0, -0.56, 0, 0.54, 0.08, 0.54);
  addBox(pos, nor, 0, 0.56, 0, 0.52, 0.07, 0.52);

  // 环饰底座与多立克柱头（平滑旋转体）
  const baseMold = buildLathe([
    [0.26, -0.52],
    [0.27, -0.49],
    [0.24, -0.46],
    [0.25, -0.43],
    [0.21, -0.40],
  ], 48);
  const capMold = buildLathe([
    [0.18, 0.41],
    [0.20, 0.44],
    [0.25, 0.49],
    [0.26, 0.525],
  ], 48);
  for (let i = 0; i < baseMold.positions.length; i++) {
    pos.push(baseMold.positions[i]);
    nor.push(baseMold.normals[i]);
  }
  for (let i = 0; i < capMold.positions.length; i++) {
    pos.push(capMold.positions[i]);
    nor.push(capMold.normals[i]);
  }

  // 16 槽凹纹收分柱身（Fluted shaft with subtle entasis）
  const flutes = 16;
  const segs = flutes * 4; // 64
  const yRings = 12;
  const y0 = -0.40, y1 = 0.41;

  const evalShaft = (iy: number, ia: number): [V3, V3] => {
    const t = iy / yRings;
    const y = y0 + (y1 - y0) * t;
    // 古典收分曲线：下粗上略细，中下微鼓
    const baseR = 0.21 - 0.03 * t + 0.008 * Math.sin(t * Math.PI);
    // 凹槽只在柱身中间段落生效，两端渐平
    const fluteFade = Math.sin(Math.min(1, Math.max(0, (t - 0.04) / 0.92)) * Math.PI);
    const a = (ia / segs) * Math.PI * 2;
    const fluteWave = Math.max(0, Math.cos(a * flutes));
    const r = baseR - 0.016 * fluteFade * Math.pow(fluteWave, 1.4);

    // 切向求导得到准确平滑法线
    const da = 0.004;
    const aPlus = a + da;
    const rPlus = baseR - 0.016 * fluteFade * Math.pow(Math.max(0, Math.cos(aPlus * flutes)), 1.4);
    const drda = (rPlus - r) / da;
    const c = Math.cos(a), s = Math.sin(a);
    const tx = -r * s + drda * c;
    const tz = r * c + drda * s;
    const n = norm3([tz, 0.035, -tx]);
    return [[r * c, y, r * s], n];
  };

  for (let iy = 0; iy < yRings; iy++) {
    for (let ia = 0; ia < segs; ia++) {
      const [p00, n00] = evalShaft(iy, ia);
      const [p01, n01] = evalShaft(iy, ia + 1);
      const [p10, n10] = evalShaft(iy + 1, ia);
      const [p11, n11] = evalShaft(iy + 1, ia + 1);
      pushSmoothTri(pos, nor, p00, p10, p01, n00, n10, n01);
      pushSmoothTri(pos, nor, p01, p10, p11, n01, n10, n11);
    }
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

// ══════════════════════════════════════════════════════════
// 7. 陨石（Cratered Rocky Asteroid）
// ══════════════════════════════════════════════════════════

function asteroidDisp(x: number, y: number, z: number): number {
  // 多频三角分形脊线
  const f1 = Math.sin(x * 3.1 + 0.4) * Math.cos(y * 2.7 - 0.8) * Math.sin(z * 2.9 + 1.2);
  const f2 = Math.sin(x * 6.5 - z * 5.2 + 0.9) * Math.cos(y * 5.8 + x * 3.1);
  const f3 = Math.cos(x * 11.3 + y * 9.7 - z * 10.1);
  let r = 0.46 + 0.095 * f1 + 0.042 * f2 + 0.018 * f3;

  // 4 个特征撞击坑（中心凹陷 + 边缘微微隆起）
  const craters: [V3, number, number][] = [
    [norm3([0.6, 0.5, 0.6]), 0.48, 0.085],
    [norm3([-0.7, 0.2, 0.65]), 0.38, 0.068],
    [norm3([0.1, -0.8, 0.55]), 0.42, 0.072],
    [norm3([-0.3, 0.45, -0.82]), 0.40, 0.065],
  ];
  for (const [c, rad, depth] of craters) {
    const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
    if (d < rad * 1.25) {
      const q = d / rad;
      if (q < 1.0) {
        r -= depth * (1.0 - q * q);
      } else {
        const rim = 1.0 - (q - 1.0) / 0.25;
        r += depth * 0.22 * rim * rim;
      }
    }
  }
  // 轻微非球形拉伸，呈现真实小行星轮廓
  return r;
}

function buildAsteroid(): CatalogMesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const segs = 28;
  const rings = 16;

  const evalRock = (phi: number, theta: number): V3 => {
    const ux = Math.sin(phi) * Math.cos(theta);
    const uy = Math.cos(phi);
    const uz = Math.sin(phi) * Math.sin(theta);
    const r = asteroidDisp(ux, uy, uz);
    return [ux * r * 1.15, uy * r * 0.88, uz * r * 1.02];
  };

  const verts: V3[][] = [];
  for (let j = 0; j <= rings; j++) {
    const phi = (j / rings) * Math.PI;
    const row: V3[] = [];
    for (let i = 0; i <= segs; i++) {
      const theta = (i / segs) * Math.PI * 2;
      row.push(evalRock(phi, theta));
    }
    verts.push(row);
  }

  // 计算平滑顶点法线（略微保留岩石硬朗感）
  const vNor: V3[][] = Array.from({ length: rings + 1 }, () =>
    Array.from({ length: segs + 1 }, () => [0, 0, 0] as V3)
  );
  const accum = (j0: number, i0: number, j1: number, i1: number, j2: number, i2: number) => {
    const a = verts[j0][i0], b = verts[j1][i1], c = verts[j2][i2];
    const fn = cross3(sub3(b, a), sub3(c, a));
    for (const [jj, ii] of [[j0, i0], [j1, i1], [j2, i2]]) {
      vNor[jj][ii][0] += fn[0];
      vNor[jj][ii][1] += fn[1];
      vNor[jj][ii][2] += fn[2];
    }
  };
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      if (j > 0) accum(j, i, j, i + 1, j + 1, i);
      if (j < rings - 1) accum(j, i + 1, j + 1, i + 1, j + 1, i);
    }
  }
  for (let j = 0; j <= rings; j++) {
    // 缝合接缝 i=0 与 i=segs
    const sx = vNor[j][0][0] + vNor[j][segs][0];
    const sy = vNor[j][0][1] + vNor[j][segs][1];
    const sz = vNor[j][0][2] + vNor[j][segs][2];
    vNor[j][0] = [sx, sy, sz];
    vNor[j][segs] = [sx, sy, sz];
    for (let i = 0; i <= segs; i++) {
      vNor[j][i] = norm3(vNor[j][i]);
    }
  }

  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      if (j > 0) {
        pushSmoothTri(
          pos, nor,
          verts[j][i], verts[j][i + 1], verts[j + 1][i],
          vNor[j][i], vNor[j][i + 1], vNor[j + 1][i]
        );
      }
      if (j < rings - 1) {
        pushSmoothTri(
          pos, nor,
          verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i],
          vNor[j][i + 1], vNor[j + 1][i + 1], vNor[j + 1][i]
        );
      }
    }
  }

  return { positions: new Float32Array(pos), normals: new Float32Array(nor) };
}

// 缓存，避免每次构建场景重复计算
const cache = new Map<CatalogKind, CatalogMesh>();

function cached(kind: CatalogKind, fn: () => CatalogMesh): () => CatalogMesh {
  return () => {
    let m = cache.get(kind);
    if (!m) {
      m = fn();
      cache.set(kind, m);
    }
    return m;
  };
}

export const CATALOG_GENERATORS: Record<CatalogKind, () => CatalogMesh> = {
  diamond: cached('diamond', buildDiamond),
  goblet: cached('goblet', buildGoblet),
  vase: cached('vase', buildVase),
  seashell: cached('seashell', buildSeashell),
  crystal: cached('crystal', buildCrystal),
  pillar: cached('pillar', buildPillar),
  asteroid: cached('asteroid', buildAsteroid),
};

export const CATALOG_NAMES: Record<CatalogKind, string> = {
  diamond: '水晶钻石',
  goblet: '高脚酒杯',
  vase: '古典花瓶',
  seashell: '螺旋贝壳',
  crystal: '水晶簇',
  pillar: '罗马石柱',
  asteroid: '陨石',
};
