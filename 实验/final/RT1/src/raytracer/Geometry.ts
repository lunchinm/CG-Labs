/**
 * 光追基础类型 — RTIOW 风格
 * Vec3 / Point3 / Ray / Interval / HitRecord / Triangle / AABB
 */

// ══════════════════════════════════════════════════════════
// Vec3 — 三维向量，双重身份：方向 + 颜色 (Color)
// ══════════════════════════════════════════════════════════

export class Vec3 {
  constructor(
    public x: number = 0,
    public y: number = 0,
    public z: number = 0
  ) {}

  // ── 工厂 ──
  static from(v: { x: number; y: number; z: number }): Vec3 {
    return new Vec3(v.x, v.y, v.z);
  }

  // ── 算术 ──
  clone(): Vec3 { return new Vec3(this.x, this.y, this.z); }

  add(v: Vec3): Vec3 { return new Vec3(this.x + v.x, this.y + v.y, this.z + v.z); }
  sub(v: Vec3): Vec3 { return new Vec3(this.x - v.x, this.y - v.y, this.z - v.z); }
  mul(t: number | Vec3): Vec3 {
    if (typeof t === 'number') return new Vec3(this.x * t, this.y * t, this.z * t);
    return new Vec3(this.x * t.x, this.y * t.y, this.z * t.z);
  }
  div(t: number): Vec3 { return this.mul(1 / t); }

  negate(): Vec3 { return new Vec3(-this.x, -this.y, -this.z); }

  // ── 向量运算 ──
  dot(v: Vec3): number { return this.x * v.x + this.y * v.y + this.z * v.z; }
  cross(v: Vec3): Vec3 {
    return new Vec3(
      this.y * v.z - this.z * v.y,
      this.z * v.x - this.x * v.z,
      this.x * v.y - this.y * v.x
    );
  }

  length(): number { return Math.sqrt(this.lengthSq()); }
  lengthSq(): number { return this.x * this.x + this.y * this.y + this.z * this.z; }

  normalize(): Vec3 {
    const len = this.length();
    return len > 1e-10 ? this.div(len) : new Vec3(0, 0, 0);
  }

  nearZero(): boolean {
    const s = 1e-8;
    return Math.abs(this.x) < s && Math.abs(this.y) < s && Math.abs(this.z) < s;
  }

  // ── 反射 ──
  reflect(n: Vec3): Vec3 {
    return this.sub(n.mul(2 * this.dot(n)));
  }

  /** 折射 (Snell 定律)，返回 null 表示全反射 */
  refract(n: Vec3, etaiOverEtat: number): Vec3 | null {
    const cosTheta = Math.min(this.negate().dot(n), 1.0);
    const rOutPerp = n.mul(cosTheta).add(this).mul(etaiOverEtat);
    const rOutParallel = n.mul(-Math.sqrt(Math.abs(1.0 - rOutPerp.lengthSq())));
    return rOutPerp.add(rOutParallel);
  }

  // ── 静态 ──
  static max(a: Vec3, b: Vec3): Vec3 {
    return new Vec3(Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z));
  }
  static min(a: Vec3, b: Vec3): Vec3 {
    return new Vec3(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.min(a.z, b.z));
  }
  static lerp(a: Vec3, b: Vec3, t: number): Vec3 {
    return new Vec3(
      a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t
    );
  }
  static random(): Vec3 {
    return new Vec3(Math.random(), Math.random(), Math.random());
  }
  static randomRange(min: number, max: number): Vec3 {
    const r = () => min + (max - min) * Math.random();
    return new Vec3(r(), r(), r());
  }

  // ── 诊断 ──
  equals(v: Vec3, eps = 1e-8): boolean {
    return Math.abs(this.x - v.x) < eps && Math.abs(this.y - v.y) < eps && Math.abs(this.z - v.z) < eps;
  }
  toString(): string { return `(${this.x.toFixed(3)}, ${this.y.toFixed(3)}, ${this.z.toFixed(3)})`; }
}

// ══════════════════════════════════════════════════════════
// Ray — P(t) = origin + t * direction
// ══════════════════════════════════════════════════════════

export class Ray {
  constructor(
    public origin: Vec3,
    public direction: Vec3
  ) {}

  at(t: number): Vec3 {
    return this.origin.add(this.direction.mul(t));
  }

  /** 兼容旧 API */
  getPoint(t: number): Vec3 { return this.at(t); }
}

// ══════════════════════════════════════════════════════════
// Interval — [min, max] 区间
// ══════════════════════════════════════════════════════════

export class Interval {
  constructor(public min: number, public max: number) {}

  contains(x: number): boolean { return x >= this.min && x <= this.max; }
  surrounds(x: number): boolean { return x > this.min && x < this.max; }
  clamp(x: number): number { return Math.max(this.min, Math.min(this.max, x)); }

  static readonly empty = new Interval(Infinity, -Infinity);
  static readonly universe = new Interval(-Infinity, Infinity);
}

// ══════════════════════════════════════════════════════════
// HitRecord — 命中记录
// ══════════════════════════════════════════════════════════

export interface HitRecord {
  t: number;
  point: Vec3;
  normal: Vec3;       // 始终指向入射介质侧（与射线方向相反）
  frontFace: boolean; // 光线从外部命中正面
  materialIndex: number;
  /** 诊断用：命中来自哪个 BVH 叶子（-1=未命中/暴力遍历） */
  leafIndex?: number;
}

/** 兼容旧 API：HitResult */
export type HitResult = HitRecord;

export function emptyHit(): HitRecord {
  return {
    t: Infinity, point: new Vec3(),
    normal: new Vec3(), frontFace: true,
    materialIndex: -1, leafIndex: -1,
  };
}

/** 设置命中面朝向：normal 始终指向入射介质侧 */
export function setFaceNormal(rec: HitRecord, ray: Ray, outwardNormal: Vec3): void {
  rec.frontFace = ray.direction.dot(outwardNormal) < 0;
  rec.normal = rec.frontFace ? outwardNormal : outwardNormal.negate();
}

// ══════════════════════════════════════════════════════════
// Color — 即 Vec3，提供一些便利方法
// ══════════════════════════════════════════════════════════

export class Color extends Vec3 {
  constructor(r: number = 0, g: number = 0, b: number = 0) {
    super(r, g, b);
  }

  // 重写 mul 确保返回 Color
  mul(t: number | Vec3): Color {
    if (typeof t === 'number') return new Color(this.x * t, this.y * t, this.z * t);
    return new Color(this.x * t.x, this.y * t.y, this.z * t.z);
  }
  add(v: Vec3): Color {
    return new Color(this.x + v.x, this.y + v.y, this.z + v.z);
  }

  static black(): Color { return new Color(0, 0, 0); }
  static white(): Color { return new Color(1, 1, 1); }

  static fromHex(hex: string): Color {
    const h = hex.replace('#', '');
    return new Color(
      parseInt(h.substring(0, 2), 16) / 255,
      parseInt(h.substring(2, 4), 16) / 255,
      parseInt(h.substring(4, 6), 16) / 255
    );
  }

  clone(): Color { return new Color(this.x, this.y, this.z); }

  /** sRGB 伽马校正 */
  toSRGB(): Color {
    const gamma = 1 / 2.2;
    const g = (v: number) => Math.pow(Math.max(0, Math.min(1, v)), gamma);
    return new Color(g(this.x), g(this.y), g(this.z));
  }

  /** 线性空间 clamp */
  clamp(): Color {
    return new Color(
      Math.max(0, Math.min(1, this.x)),
      Math.max(0, Math.min(1, this.y)),
      Math.max(0, Math.min(1, this.z))
    );
  }

  maxChannel(): number { return Math.max(this.x, this.y, this.z); }
  sum(): number { return this.x + this.y + this.z; }
  luminance(): number {
    return 0.2126 * this.x + 0.7152 * this.y + 0.0722 * this.z;
  }
}

// ══════════════════════════════════════════════════════════
// Triangle — 世界空间三角形（预计算边和面法线）
// ══════════════════════════════════════════════════════════

export class Triangle {
  public edge1: Vec3;
  public edge2: Vec3;
  public faceNormal: Vec3;

  constructor(
    public v0: Vec3,
    public v1: Vec3,
    public v2: Vec3,
    public n0: Vec3,
    public n1: Vec3,
    public n2: Vec3,
    public materialIndex: number
  ) {
    this.edge1 = v1.sub(v0);
    this.edge2 = v2.sub(v0);
    this.faceNormal = this.edge1.cross(this.edge2).normalize();
  }
}

// ══════════════════════════════════════════════════════════
// AABB — 轴对齐包围盒
// ══════════════════════════════════════════════════════════

export class AABB {
  constructor(
    public min: Vec3 = new Vec3(Infinity, Infinity, Infinity),
    public max: Vec3 = new Vec3(-Infinity, -Infinity, -Infinity)
  ) {}

  get center(): Vec3 { return this.min.add(this.max).mul(0.5); }

  expand(v: Vec3): void {
    this.min = Vec3.min(this.min, v);
    this.max = Vec3.max(this.max, v);
  }

  /** 合并两个 AABB */
  static merge(a: AABB, b: AABB): AABB {
    return new AABB(Vec3.min(a.min, b.min), Vec3.max(a.max, b.max));
  }

  /** 12 条边中最长的轴 */
  longestAxis(): 0 | 1 | 2 {
    const d = this.max.sub(this.min);
    if (d.x >= d.y && d.x >= d.z) return 0;
    if (d.y >= d.z) return 1;
    return 2;
  }

  /** Slab 方法：射线-AABB 求交 [tMin, tMax] */
  intersect(ray: Ray, rayT: Interval): boolean {
    let tmin = rayT.min;
    let tmax = rayT.max;

    for (let a = 0; a < 3; a++) {
      const origin = a === 0 ? ray.origin.x : a === 1 ? ray.origin.y : ray.origin.z;
      const dir = a === 0 ? ray.direction.x : a === 1 ? ray.direction.y : ray.direction.z;
      const bMin = a === 0 ? this.min.x : a === 1 ? this.min.y : this.min.z;
      const bMax = a === 0 ? this.max.x : a === 1 ? this.max.y : this.max.z;

      // 方向分量为 0 时射线平行于该轴：必须落在范围内
      if (Math.abs(dir) < 1e-12) {
        if (origin < bMin || origin > bMax) return false;
        continue;
      }

      const invD = 1.0 / dir;
      let t0 = (bMin - origin) * invD;
      let t1 = (bMax - origin) * invD;
      if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }

      if (t0 > tmin) tmin = t0;
      if (t1 < tmax) tmax = t1;
      // 用严格小于，允许零厚度薄片（如海面平面）在区间退化为单点时继续判断
      if (tmax < tmin) return false;
    }
    return true;
  }

  /** 兼容旧接口 */
  intersectRay(ray: Ray): { tMin: number; tMax: number } | null {
    const interval = new Interval(-Infinity, Infinity);
    if (this.intersect(ray, interval)) {
      return { tMin: interval.min, tMax: interval.max };
    }
    return null;
  }
}