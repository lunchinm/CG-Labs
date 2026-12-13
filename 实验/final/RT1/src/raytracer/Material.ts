/**
 * 光追材质系统 — 基于 "Ray Tracing in One Weekend" 完整重写
 *
 * 三种材质：
 *   Lambertian — 漫反射，随机半球散射
 *   Metal      — 镜面反射 + 模糊度 (fuzz)
 *   Dielectric — 透明/折射 (Schlick Fresnel + Monte Carlo)
 *
 * GPU 兼容接口 RTMaterial 保留用于 GPU 纹理上传。
 */

import { Vec3, Ray, Color, HitRecord, emptyHit } from './Geometry';

// ══════════════════════════════════════════════════════════
// 随机数工具
// ══════════════════════════════════════════════════════════

function randomVec3(min: number, max: number): Vec3 {
  return new Vec3(
    Math.random() * (max - min) + min,
    Math.random() * (max - min) + min,
    Math.random() * (max - min) + min
  );
}

function randomUnitVector(): Vec3 {
  while (true) {
    const p = randomVec3(-1, 1);
    if (p.lengthSq() <= 1) return p.normalize();
  }
}

function randomOnHemisphere(normal: Vec3): Vec3 {
  const onUnit = randomUnitVector();
  return onUnit.dot(normal) > 0 ? onUnit : onUnit.negate();
}

// ══════════════════════════════════════════════════════════
// ScatterResult — 散射结果
// ══════════════════════════════════════════════════════════

export interface ScatterResult {
  scattered: Ray | null;   // null = 完全吸收
  attenuation: Color;       // 衰减颜色
}

// ══════════════════════════════════════════════════════════
// 抽象材质基类
// ══════════════════════════════════════════════════════════

export abstract class Material {
  abstract scatter(rIn: Ray, rec: HitRecord): ScatterResult;
}

// ══════════════════════════════════════════════════════════
// Lambertian — 漫反射
// ══════════════════════════════════════════════════════════

export class Lambertian extends Material {
  albedo: Color;

  constructor(albedo: Color) {
    super();
    this.albedo = albedo;
  }

  scatter(_rIn: Ray, rec: HitRecord): ScatterResult {
    let scatterDir = rec.normal.add(randomUnitVector());
    // 防止零向量
    if (scatterDir.nearZero()) scatterDir = rec.normal;
    return {
      scattered: new Ray(rec.point.add(rec.normal.mul(1e-4)), scatterDir),
      attenuation: this.albedo,
    };
  }
}

// ══════════════════════════════════════════════════════════
// Metal — 镜面反射 + fuzz
// ══════════════════════════════════════════════════════════

export class Metal extends Material {
  albedo: Color;
  fuzz: number;  // [0, 1]

  constructor(albedo: Color, fuzz: number = 0) {
    super();
    this.albedo = albedo;
    this.fuzz = Math.min(1, fuzz);
  }

  scatter(rIn: Ray, rec: HitRecord): ScatterResult {
    const reflected = rIn.direction.normalize().reflect(rec.normal);
    const scattered = new Ray(
      rec.point.add(rec.normal.mul(1e-4)),
      reflected.add(randomUnitVector().mul(this.fuzz))
    );
    const isValid = scattered.direction.dot(rec.normal) > 0;
    return {
      scattered: isValid ? scattered : null,
      attenuation: this.albedo,
    };
  }
}

// ══════════════════════════════════════════════════════════
// Dielectric — 透明/折射 (玻璃、水等)
// ══════════════════════════════════════════════════════════

export class Dielectric extends Material {
  refractionIndex: number;  // 材质折射率 IOR (1.0=空气, 1.5=玻璃)
  absorptionColor: Color;   // 吸收颜色（白色=全透明，红色=红玻璃）

  constructor(refractionIndex: number = 1.5, absorptionColor: Color = Color.white()) {
    super();
    this.refractionIndex = refractionIndex;
    this.absorptionColor = absorptionColor;
  }

  scatter(rIn: Ray, rec: HitRecord): ScatterResult {
    const ri = rec.frontFace ? (1.0 / this.refractionIndex) : this.refractionIndex;

    const unitDir = rIn.direction.normalize();
    const cosTheta = Math.min(unitDir.negate().dot(rec.normal), 1.0);
    const sinTheta = Math.sqrt(1.0 - cosTheta * cosTheta);

    const cannotRefract = ri * sinTheta > 1.0;

    let direction: Vec3;
    if (cannotRefract || this.reflectance(cosTheta, ri) > Math.random()) {
      direction = unitDir.reflect(rec.normal);
    } else {
      direction = unitDir.refract(rec.normal, ri)!;
    }

    // 沿散射方向微移 origin 防止自交
    const epsilon = 1e-4;
    const bias = rec.normal.mul(direction.dot(rec.normal) > 0 ? epsilon : -epsilon);

    return {
      scattered: new Ray(rec.point.add(bias), direction),
      attenuation: this.absorptionColor,
    };
  }

  /** Schlick 近似 Fresnel 反射率 */
  private reflectance(cosine: number, refIdx: number): number {
    let r0 = (1 - refIdx) / (1 + refIdx);
    r0 = r0 * r0;
    return r0 + (1 - r0) * Math.pow(1 - cosine, 5);
  }
}

// ══════════════════════════════════════════════════════════
// 向后兼容：RTMaterial (GPU buffer 接口)
// ══════════════════════════════════════════════════════════

export class Emissive extends Material {
  emitColor: Color;   // 发光颜色
  strength: number;   // 发光强度
  relief: number;     // 表面起伏强度 [0,1]
  seed: number;       // 噪声种子/频率

  constructor(emitColor: Color, strength = 4, relief = 0.15, seed = 3) {
    super();
    this.emitColor = emitColor;
    this.strength = strength;
    this.relief = relief;
    this.seed = seed;
  }

  /** 发光体不散射：返回 null 表示完全吸收，由 pathTrace 直接累加发光色 */
  scatter(_rIn: Ray, _rec: HitRecord): ScatterResult {
    return { scattered: null, attenuation: Color.black() };
  }
}

export class Planet extends Lambertian {
  relief: number;  // 起伏强度 [0,1]
  freq: number;    // 色带频率
  seed: number;    // 噪声种子

  constructor(baseColor: Color, relief = 0.3, freq = 5, seed = 1.7) {
    super(baseColor);
    this.relief = relief;
    this.freq = freq;
    this.seed = seed;
  }

  /** 行星散射：albedo 按命中点程序化调制，形成表面色带 */
  scatter(rIn: Ray, rec: HitRecord): ScatterResult {
    const p = rec.point;
    const n = Math.sin(p.x * this.freq + p.y * 1.7 + p.z * 1.1 + this.seed) * 0.5 + 0.5;
    const banded = 0.35 + 0.85 * n;
    const result = super.scatter(rIn, rec);
    return {
      scattered: result.scattered,
      attenuation: this.albedo.mul(banded),
    };
  }
}

export class Sea extends Material {
  waterColor: Color;  // 深水基色
  waveStrength: number; // 波纹法线扰动强度
  ior: number;        // 水的折射率 (1.33)
  freq: number;       // 波纹频率
  specPower: number;  // 太阳高光强度

  constructor(waterColor: Color, waveStrength = 0.35, ior = 1.33, freq = 2.2, specPower = 2.4) {
    super();
    this.waterColor = waterColor;
    this.waveStrength = waveStrength;
    this.ior = ior;
    this.freq = freq;
    this.specPower = specPower;
  }

  /** 海面在 pathTrace 中特判（菲涅耳 + 天空反射），不散射 */
  scatter(_rIn: Ray, _rec: HitRecord): ScatterResult {
    return { scattered: null, attenuation: Color.black() };
  }
}

export interface RTMaterial {
  /** 材质类型: 0=Lambertian, 1=Metal, 2=Dielectric, 3=Emissive, 4=Planet */
  type: number;
  /** albedo (Lambertian/Metal) / 未使用 (Dielectric) / 发光色 (Emissive) / 基色 (Planet) */
  albedo: Color;
  /** fuzz (Metal) / 发光强度 (Emissive) / 起伏强度 (Planet) */
  fuzz: number;
  /** 折射率 IOR (Dielectric) / 表面起伏幅度 (Emissive) / 色带频率 (Planet) */
  ior: number;
  /** 吸收颜色 (Dielectric 有色玻璃) / 噪声种子存于 x 分量 (Emissive, Planet) */
  absorption: Color;
}

export function defaultMaterial(): RTMaterial {
  return {
    type: 0,
    albedo: new Color(0.6, 0.6, 0.6),
    fuzz: 0,
    ior: 1,
    absorption: Color.white(),
  };
}

/**
 * 从 UI 材质类型和颜色创建 CPU + GPU 材质
 */
export function createMaterial(
  materialType: 'diffuse' | 'specular' | 'transparent' | 'emissive' | 'planet' | 'sea',
  colorHex: string,
): { cpu: Material; gpu: RTMaterial } {
  const color = Color.fromHex(colorHex);

  switch (materialType) {
    case 'diffuse':
      return {
        cpu: new Lambertian(color),
        gpu: { type: 0, albedo: color, fuzz: 0, ior: 1, absorption: Color.white() },
      };
    case 'specular':
      return {
        cpu: new Metal(color, 0.05),
        gpu: { type: 1, albedo: color, fuzz: 0.05, ior: 1, absorption: Color.white() },
      };
    case 'transparent':
      return {
        cpu: new Dielectric(1.5, color),
        gpu: { type: 2, albedo: Color.white(), fuzz: 0, ior: 1.5, absorption: color },
      };
    case 'emissive':
      return {
        cpu: new Emissive(color, 4.0, 0.15, 3.0),
        gpu: { type: 3, albedo: color, fuzz: 4.0, ior: 0.15, absorption: new Color(3.0, 0, 0) },
      };
    case 'planet':
      return {
        cpu: new Planet(color, 0.3, 5.0, 1.7),
        gpu: { type: 4, albedo: color, fuzz: 0.3, ior: 5.0, absorption: new Color(1.7, 0, 0) },
      };
    case 'sea':
      return {
        cpu: new Sea(color, 0.35, 1.33, 2.2, 2.4),
        gpu: {
          type: 5, albedo: color, fuzz: 0.35, ior: 1.33,
          absorption: new Color(2.2, 2.4, 0),
        },
      };
  }
}