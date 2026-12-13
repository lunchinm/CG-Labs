/**
 * CPU 路径追踪引擎 — 参考 "Ray Tracing in One Weekend" 重写
 *
 * 核心：pathTrace 递归 → material.scatter() → 累积辐射度
 * 统一处理所有材质类型，不使用 Phong 直接光照。
 * 集成 BVH 加速结构。
 */

import { Vec3, Ray, Color, Triangle, HitRecord, emptyHit, setFaceNormal, Interval } from './Geometry';
import { Material, Lambertian, Metal, Dielectric, Emissive, Sea } from './Material';
import { RayCamera } from './Camera';
import { BVH } from './BVH';
import { SceneData } from './SceneBuilder';
import { GalaxySky } from './GalaxySky';
import { Logger } from '../utils/Logger';

// ══════════════════════════════════════════════════════════
// 常量
// ══════════════════════════════════════════════════════════

const MAX_DEPTH = 10;
const RAY_EPSILON = 1e-6;

// ══════════════════════════════════════════════════════════
// RayTracer
// ══════════════════════════════════════════════════════════

export class RayTracer {
  // 配置
  private camera: RayCamera | null = null;
  private renderWidth = 640;
  private renderHeight = 480;
  private aaSamples = 4;
  private maxDepth = MAX_DEPTH;
  private backgroundColor = new Color(0.2, 0.25, 0.35);

  // 场景
  private triangles: Triangle[] = [];
  private materials: Material[] = [];
  private bvh: BVH | null = null;
  private useBVH = true;
  private bvhTestCount = { count: 0 };

  // 光照
  private lightDir = new Vec3(0, -1, 0);
  private lightColor = new Color(1, 1, 1);
  private lightIntensity = 1.0;
  /** 渲染模式档位：0=光线投射, 1=Whitted, 2=路径追踪 */
  private renderTier = 2;
  /** 天空模式：0=太空星空, 1=黄昏海景, 2=默认白天 */
  private skyMode = 0;
  /** 山与海 raymarch 参数（skyMode==1 时与 GPU shader 对齐） */
  private seaY = 0;
  private seaMountains: { x: number; z: number; height: number; radius: number }[] = [];
  /** 银河背景采样器（skyMode=0 时优先查表，未就绪回退程序化星空） */
  private galaxySky: GalaxySky | null = null;

  // 渲染状态
  private pixelBuffer: Color[] = [];
  private isRendering = false;
  private totalRays = 0;

  // 回调
  onProgress?: (percent: number, rays: number, tests: number) => void;

  // ══════════════════════════════════════════════════════
  // 公开 API
  // ══════════════════════════════════════════════════════

  configure(opts: {
    camera: RayCamera;
    width: number; height: number;
    aaSamples: number; maxDepth: number;
    energyThreshold: number; bgColor: Color;
    lightDir: Vec3; lightColor: Color; lightIntensity: number;
    ambientColor: Color; ambientIntensity: number;
    renderTier: number;
    skyMode: number;
    seaY?: number;
    seaMountains?: { x: number; z: number; height: number; radius: number }[];
  }): void {
    this.camera = opts.camera;
    this.renderWidth = opts.width;
    this.renderHeight = opts.height;
    this.aaSamples = opts.aaSamples;
    this.maxDepth = opts.maxDepth;
    this.backgroundColor = opts.bgColor;
    this.lightDir = opts.lightDir;
    this.lightColor = opts.lightColor;
    this.lightIntensity = opts.lightIntensity;
    this.renderTier = Math.min(2, Math.max(0, Math.round(opts.renderTier)));
    this.skyMode = Math.min(2, Math.max(0, Math.round(opts.skyMode)));
    this.seaY = opts.seaY ?? 0;
    this.seaMountains = opts.seaMountains ?? [];
  }

  setGalaxySky(sky: GalaxySky | null): void {
    this.galaxySky = sky;
  }

  setScene(scene: SceneData, useBVH: boolean = true): void {
    this.triangles = scene.triangles;
    this.materials = scene.cpuMaterials;
    this.useBVH = useBVH;

    if (useBVH && scene.triangles.length > 0) {
      this.bvh = new BVH();
      this.bvh.build(scene.triangles);
      Logger.info('RT', `${scene.triangles.length} 三角形, ${scene.cpuMaterials.length} 材质, ${this.bvh.getSummary()}`);
    } else {
      this.bvh = null;
      Logger.info('RT', `${scene.triangles.length} 三角形, ${scene.cpuMaterials.length} 材质 (无 BVH)`);
    }
  }

  async render(): Promise<ImageData> {
    if (!this.camera) throw new Error('Camera not configured');
    if (this.isRendering) throw new Error('Already rendering');

    this.isRendering = true;
    this.totalRays = 0;

    const w = this.renderWidth;
    const h = this.renderHeight;
    this.pixelBuffer = new Array(w * h);

    Logger.info('RT', `渲染 ${w}x${h} AA=${this.aaSamples} depth=${this.maxDepth}`);

    // 逐行逐像素渲染
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let pixelColor = Color.black();

        if (this.aaSamples > 1) {
          const invN = 1.0 / (this.aaSamples * this.aaSamples);
          for (let sy = 0; sy < this.aaSamples; sy++) {
            for (let sx = 0; sx < this.aaSamples; sx++) {
              const u = (x + (sx + Math.random()) / this.aaSamples) / w;
              const v = (y + (sy + Math.random()) / this.aaSamples) / h;
              pixelColor = pixelColor.add(this.samplePixel(u, v));
            }
          }
          pixelColor = pixelColor.mul(invN);
        } else {
          pixelColor = this.samplePixel((x + 0.5) / w, (y + 0.5) / h);
        }

        this.pixelBuffer[y * w + x] = pixelColor.clamp();
      }

      if (y % 4 === 0 || y === h - 1) {
        const pct = Math.round(((y + 1) / h) * 100);
        this.onProgress?.(pct, this.totalRays, this.bvhTestCount.count);
        await this.yield_();
      }
    }

    this.isRendering = false;
    return this.toImageData();
  }

  cancel(): void {
    this.isRendering = false;
  }

  getStats(): { rays: number; tests: number } {
    return { rays: this.totalRays, tests: this.bvhTestCount.count };
  }

  // ══════════════════════════════════════════════════════
  // 像素采样
  // ══════════════════════════════════════════════════════

  private samplePixel(vpX: number, vpY: number): Color {
    const ray = this.camera!.getRay(vpX, vpY);
    this.totalRays++;
    return this.pathTrace(ray, this.maxDepth);
  }

  // ══════════════════════════════════════════════════════
  // 路径追踪核心 — RTIOW 风格
  // ══════════════════════════════════════════════════════

  private pathTrace(ray: Ray, depth: number): Color {
    if (depth <= 0) return Color.black();

    // 场景求交
    const rec = this.intersectScene(ray);
    if (!rec || rec.t >= Infinity) {
      if (this.skyMode === 1) {
        return this.renderSea(ray.origin, ray.direction);
      }
      return this.skyColor(ray.direction);
    }

    const mat = this.materials[rec.materialIndex];
    if (!mat) return Color.black();

    // 自发光（太阳）：表面起伏 + 直接返回发光色，不散射
    if (mat instanceof Emissive) {
      const p = rec.point;
      const n = Math.sin(p.x * mat.seed + p.y * 1.3 + p.z * 0.7) * 0.5 + 0.5;
      const relief = 1 + mat.relief * (n * 2 - 1);
      return mat.emitColor.mul(mat.strength * relief);
    }

    // 海面（Sea）：波纹法线 + 菲涅耳天空反射 + 太阳高光，不递归
    if (mat instanceof Sea) {
      const N = rec.normal;
      const p = rec.point;
      const e = 0.06;
      const h = (pt: Vec3) => Math.sin(pt.x * mat.freq + pt.z * mat.freq * 0.9)
        + 0.5 * Math.sin(pt.x * mat.freq * 2.3 + pt.z * mat.freq * 1.7);
      const h0 = h(p);
      const hx = h(p.add(new Vec3(e, 0, 0)));
      const hz = h(p.add(new Vec3(0, 0, e)));
      const waveN = N.add(new Vec3(-(hx - h0), 0, -(hz - h0)).mul(mat.waveStrength * 5)).normalize();
      const V = ray.direction.normalize().negate();
      const cosTheta = Math.max(0, V.dot(waveN));
      const r0 = Math.pow((1 - mat.ior) / (1 + mat.ior), 2);
      const F = r0 + (1 - r0) * Math.pow(1 - cosTheta, 5);
      const reflDir = ray.direction.normalize().reflect(waveN);
      const skyRefl = this.skyColor(reflDir);
      const sunDir = this.lightDir.negate().normalize();
      const spec = Math.pow(Math.max(0, reflDir.dot(sunDir)), 120) * mat.specPower;
      const waterCol = mat.waterColor.mul(0.9);
      return waterCol.mul(1 - F).add(skyRefl.mul(F)).add(new Color(1, 0.8, 0.55).mul(spec));
    }

    const directLight = this.directLightFor(rec, mat);

    // 档位 0：光线投射（只做直接光，无弹射）
    if (this.renderTier === 0) return directLight;

    // 档位 1：Whitted（确定性反射/折射；漫反射终止于直接光）
    if (this.renderTier === 1) {
      if (mat instanceof Lambertian) return directLight;
      if (mat instanceof Metal) {
        const reflected = ray.direction.normalize().reflect(rec.normal);
        const scattered = new Ray(rec.point.add(rec.normal.mul(RAY_EPSILON)), reflected);
        return mat.albedo.mul(this.pathTrace(scattered, depth - 1));
      }
      if (mat instanceof Dielectric) {
        const ri = rec.frontFace ? 1.0 / mat.refractionIndex : mat.refractionIndex;
        const unitDir = ray.direction.normalize();
        const cosTheta = Math.min(unitDir.negate().dot(rec.normal), 1.0);
        const sinTheta = Math.sqrt(1.0 - cosTheta * cosTheta);
        const cannotRefract = ri * sinTheta > 1.0;
        const r0 = Math.pow((1 - ri) / (1 + ri), 2);
        const reflectance = r0 + (1 - r0) * Math.pow(1 - cosTheta, 5);
        let dir: Vec3;
        if (cannotRefract || reflectance > 0.5) {
          dir = unitDir.reflect(rec.normal);
        } else {
          dir = unitDir.refract(rec.normal, ri)!;
        }
        const bias = rec.normal.mul(dir.dot(rec.normal) > 0 ? RAY_EPSILON : -RAY_EPSILON);
        return mat.absorptionColor.mul(this.pathTrace(new Ray(rec.point.add(bias), dir), depth - 1));
      }
      return directLight;
    }

    // 档位 2：路径追踪（蒙特卡洛散射）
    const result = mat.scatter(ray, rec);
    if (!result.scattered) return Color.black();

    // 递归追踪 + 直接光照
    const indirect = this.pathTrace(result.scattered, depth - 1);
    return directLight.add(result.attenuation.mul(indirect));
  }

  /** 直接光（漫反射 + 阴影射线）。Dielectric 无漫反射直接光；路径追踪档仅 Lambertian。 */
  private directLightFor(rec: HitRecord, mat: Material): Color {
    let albedo: Color | null = null;
    if (mat instanceof Lambertian) albedo = mat.albedo;
    else if (this.renderTier < 2 && mat instanceof Metal) albedo = mat.albedo;
    if (!albedo) return Color.black();

    const L = this.lightDir.negate(); // 方向指向光源
    const NdotL = Math.max(0, rec.normal.dot(L));
    if (NdotL <= 0) return Color.black();

    const shadowOrigin = rec.point.add(rec.normal.mul(RAY_EPSILON));
    const shadowHit = this.intersectScene(new Ray(shadowOrigin, L));
    if (shadowHit && shadowHit.t < Infinity) return Color.black();

    // 未被遮挡 → 添加直接漫反射光照
    const brdf = albedo.mul(1.0 / Math.PI);
    return brdf.mul(this.lightColor).mul(NdotL * this.lightIntensity);
  }

  // ══════════════════════════════════════════════════════
  // 天空/背景
  // ══════════════════════════════════════════════════════

  // ── 程序化海景（skyMode==1，与 path-tracer.frag 的 renderSea/seaSky 对齐）──

  private noise2(x: number, y: number): number {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const h = (a: number, b: number) => {
      const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    return h(xi, yi) * (1 - u) * (1 - v)
         + h(xi + 1, yi) * u * (1 - v)
         + h(xi, yi + 1) * (1 - u) * v
         + h(xi + 1, yi + 1) * u * v;
  }

  private fbm2(x: number, y: number): number {
    let a = 0, amp = 0.5;
    for (let i = 0; i < 4; i++) {
      a += amp * this.noise2(x, y);
      x = x * 2.17 + 11.7;
      y = y * 2.17 + 5.3;
      amp *= 0.5;
    }
    return a;
  }

  private static sstep(e0: number, e1: number, x: number): number {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  /** 山体高度场：只存在于山峰锚点高斯包内 + ridged 山脊细节；海上严格为 0 */
  private seaTerrainHeight(x: number, z: number): number {
    let h = 0;
    this.seaMountains.forEach((m, i) => {
      const dx = (x - m.x) / m.radius, dz = (z - m.z) / m.radius;
      const g = Math.exp(-(dx * dx + dz * dz) * 2.0);
      if (g > 0.003) {
        h += m.height * g;
        let ridge = this.fbm2(x * 0.13 + i * 17.3, z * 0.13 + i * 17.3);
        ridge = 1 - Math.abs(ridge * 2 - 1);
        h += m.height * g * (ridge - 0.5) * 0.9;
        h += g * (this.fbm2(x * 0.5 + i * 5.1, z * 0.5 + i * 5.1) - 0.5) * m.height * 0.25;
      }
    });
    return h;
  }

  /** 大气天空：瑞利黄昏渐变 + 米氏光晕 + 太阳盘 + 单层近似云 */
  private seaSky(d: Vec3): Color {
    const dd = d.normalize();
    const sunDir = this.lightDir.negate().normalize();
    const sd = Math.max(0, dd.dot(sunDir));
    const t = Math.max(0, Math.min(1, dd.y));
    const horizon = new Color(0.92, 0.45, 0.18);
    const zenith = new Color(0.015, 0.025, 0.08);
    let sky = horizon.mul(1 - Math.pow(t, 0.5)).add(zenith.mul(Math.pow(t, 0.5)));
    const mie = Math.pow(sd, 3);
    sky = sky.add(new Color(0.55, 0.32, 0.14).mul(mie * 0.35));
    const glow = Math.pow(sd, 900) * 10 + Math.pow(sd, 48) * 0.9;
    sky = sky.add(new Color(1.0, 0.80, 0.50).mul(glow));
    // 太阳盘
    const disk = RayTracer.sstep(0.99975, 0.99995, sd) * 6;
    sky = sky.add(new Color(1.0, 0.93, 0.78).mul(disk));
    // 单层近似云（GPU 端为低步数体积累积）
    if (dd.y > 0.05) {
      const cx = dd.x / dd.y, cz = dd.z / dd.y;
      const dens = this.fbm2(cx * 0.035 + 13.7, cz * 0.035) * 1.2;
      let cloud = RayTracer.sstep(0.40, 0.85, dens) * (1 - 0.55 * this.fbm2(cx * 0.14, cz * 0.14));
      cloud = Math.min(1, cloud * 0.6);
      const cloudCol = new Color(0.42, 0.22, 0.14).mul(1 - t).add(new Color(0.72, 0.68, 0.78).mul(t));
      sky = sky.mul(1 - cloud * 0.75).add(cloudCol.mul((0.9 + 0.5 * sd) * cloud * 0.75));
    }
    return sky;
  }

  /** 海面波浪高度场：多 octave fbm */
  private seaWaveHeight(x: number, z: number): number {
    return this.fbm2(x * 0.14, z * 0.14) * 1.0
         + this.fbm2(x * 0.45 + 3.1, z * 0.45 + 3.1) * 0.35
         + this.fbm2(x * 1.6 + 7.7, z * 1.6 + 7.7) * 0.10
         + this.fbm2(x * 5.0 + 13.1, z * 5.0 + 13.1) * 0.02;
  }

  /** 海景全场景：地形 raymarch / 海面菲涅耳 / 天空（miss 射线入口） */
  private renderSea(ro: Vec3, rd: Vec3): Color {
    const d = rd.normalize();
    const sunDir = this.lightDir.negate().normalize();
    // 与 path-tracer.frag 对齐：不提前返回向上射线——山体锚点（高 21~30）远高于
    // 相机（y≈3），看向山的射线 y 分量为正，必须 raymarch 才能命中；开阔海面/天空
    // 方向 diff 快速递增，几步后耗尽步数落入天空分支。

    const tSea = d.y < -1e-4 ? (this.seaY - ro.y) / d.y : -1;
    const tMax = tSea > 0 ? tSea : 600;
    const maxSteps = this.renderTier === 2 ? 64 : (this.renderTier === 1 ? 40 : 24);

    let t = 0;
    for (let i = 0; i < maxSteps; i++) {
      if (t > tMax) break;
      const p = ro.add(d.mul(t));
      const diff = p.y - this.seaTerrainHeight(p.x, p.z);
      if (diff < 0) {
        // 命中地形：坡向材质 + 阴影 + 距离雾
        const e = 0.3;
        const h0 = this.seaTerrainHeight(p.x, p.z);
        const hx = this.seaTerrainHeight(p.x + e, p.z);
        const hz = this.seaTerrainHeight(p.x, p.z + e);
        const N = new Vec3(h0 - hx, e, h0 - hz).normalize();
        const slope = 1 - Math.max(0, Math.min(1, N.y));
        const grass = new Color(0.10, 0.14, 0.08);
        const rock = new Color(0.16, 0.14, 0.12);
        const wSlope = RayTracer.sstep(0.15, 0.55, slope);
        let albedo = grass.mul(1 - wSlope).add(rock.mul(wSlope));
        const wH = RayTracer.sstep(0.0, 2.5, h0);
        albedo = new Color(0.06, 0.08, 0.05).mul(1 - wH).add(albedo.mul(wH));
        const NdotL = Math.max(0, N.dot(sunDir));
        let shadow = 1;
        let st = 0.3;
        for (let s = 0; s < 24; s++) {
          const sp = p.add(N.mul(0.4)).add(sunDir.mul(st));
          if (st > 90) break;
          const sh = this.seaTerrainHeight(sp.x, sp.z);
          if (sp.y < sh) { shadow = 0.25; break; }
          st += Math.max(0.8, (sp.y - sh) * 0.6);
        }
        const sunCol = new Color(1.0, 0.85, 0.62);
        const ambSky = this.seaSky(N);
        let lit = albedo.mul(sunCol.mul(NdotL * 1.6 * shadow)
          .add(ambSky.mul(0.55)).add(new Color(0.10, 0.08, 0.06)));
        const fog = 1 - Math.exp(-t * t * 1.6e-5);
        lit = lit.mul(1 - fog).add(this.seaSky(d).mul(fog));
        return lit;
      }
      t += Math.max(0.05, diff * 0.5);
    }

    if (tSea > 0) {
      const p = ro.add(d.mul(tSea));
      const e = 0.12 + tSea * 0.004;
      const h0 = this.seaWaveHeight(p.x, p.z);
      const hx = this.seaWaveHeight(p.x + e, p.z);
      const hz = this.seaWaveHeight(p.x, p.z + e);
      const N = new Vec3(-(hx - h0) / e, 1, -(hz - h0) / e).normalize();
      const V = d.negate();
      const cosTheta = Math.max(0, V.dot(N));
      const F = 0.033 + 0.967 * Math.pow(1 - cosTheta, 5);
      const refl = d.reflect(N).normalize();
      const skyRefl = this.seaSky(refl);
      const depth = Math.max(0, Math.min(1, -p.y / 6));
      const waterCol = new Color(0.04, 0.13, 0.14).mul(1 - depth)
        .add(new Color(0.010, 0.028, 0.045).mul(depth));
      const rs = Math.max(0, refl.dot(sunDir));
      const spec = Math.pow(rs, 900) * 3.5;
      const glitter = Math.pow(rs, 90) * 0.42;
      let seaCol = waterCol.mul(1 - F * 0.62).add(skyRefl.mul(F * 0.62))
        .add(new Color(1, 0.78, 0.5).mul(spec + glitter));
      const fog = 1 - Math.exp(-tSea * tSea * 4e-5);
      seaCol = seaCol.mul(1 - fog * 0.55).add(this.seaSky(d).mul(fog * 0.55));
      return seaCol;
    }

    return this.seaSky(d);
  }

  private skyColor(dir: Vec3): Color {
    const d = dir.normalize();

    // 黄昏海景
    if (this.skyMode === 1) {
      const t = Math.max(0, Math.min(1, d.y));
      const horizon = new Color(0.98, 0.56, 0.28);
      const zenith = new Color(0.16, 0.22, 0.42);
      const base = horizon.mul(1 - Math.pow(t, 0.6)).add(zenith.mul(Math.pow(t, 0.6)));
      const sunDir = this.lightDir.negate().normalize();
      const sunDot = Math.max(0, d.dot(sunDir));
      const glow = Math.pow(sunDot, 600) * 6 + Math.pow(sunDot, 24) * 0.7;
      return base.add(new Color(1, 0.75, 0.45).mul(glow));
    }

    // 默认白天渐变
    if (this.skyMode === 2) {
      const t = 0.5 * (d.y + 1.0);
      return new Color(1, 1, 1).mul(1 - t).add(new Color(0.5, 0.7, 1.0).mul(t));
    }

    // 太空：银河贴图优先，未加载完成回退程序化星空
    if (this.galaxySky?.isReady) {
      const sky = this.galaxySky.sample(d);
      if (sky) return sky;
    }

    // 程序化深空星空（贴图缺失或加载中的回退）
    const t = Math.max(0, Math.min(1, d.y));
    const base = new Color(0.05, 0.06, 0.09).mul(1 - t).add(new Color(0.015, 0.02, 0.035).mul(t));
    // 用方向哈希生成稀疏星点
    const starHash = Math.sin(d.x * 321.7 + d.y * 127.3 + d.z * 57.1) * 43758.5453;
    const star = starHash - Math.floor(starHash) > 0.995 ? 1.0 : 0.0;
    const sunDir = this.lightDir.negate().normalize();
    const sunDot = Math.max(0, d.dot(sunDir));
    const glow = Math.pow(sunDot, 900) * 8 + Math.pow(sunDot, 64) * 0.4;
    return base.add(new Color(0.9, 0.95, 1.0).mul(star * 1.4)).add(new Color(1, 0.86, 0.62).mul(glow));
  }

  // ══════════════════════════════════════════════════════
  // 场景求交（BVH 或暴力遍历）
  // ══════════════════════════════════════════════════════

  private intersectScene(ray: Ray): HitRecord | null {
    if (this.bvh && this.useBVH) {
      const result = this.bvh.intersect(ray, this.bvhTestCount);
      return result;
    }
    return this.bruteForceIntersect(ray);
  }

  private bruteForceIntersect(ray: Ray): HitRecord | null {
    let best = emptyHit();

    for (const tri of this.triangles) {
      this.bvhTestCount.count++;
      const result = this.intersectTriangle(ray, tri);
      if (result && result.t > RAY_EPSILON && result.t < best.t) {
        result.materialIndex = tri.materialIndex;
        best = result;
      }
    }

    return best.t < Infinity ? best : null;
  }

  // ══════════════════════════════════════════════════════
  // Möller-Trumbore 三角形求交
  // ══════════════════════════════════════════════════════

  private intersectTriangle(ray: Ray, tri: Triangle): HitRecord | null {
    const h = ray.direction.cross(tri.edge2);
    const a = tri.edge1.dot(h);
    if (Math.abs(a) < 1e-7) return null;

    const f = 1.0 / a;
    const s = ray.origin.sub(tri.v0);
    const u = f * s.dot(h);
    if (u < 0 || u > 1) return null;

    const q = s.cross(tri.edge1);
    const v = f * ray.direction.dot(q);
    if (v < 0 || u + v > 1) return null;

    const t = f * tri.edge2.dot(q);
    if (t < RAY_EPSILON) return null;

    const w = 1 - u - v;
    const interpNormal = tri.n0.mul(w).add(tri.n1.mul(u)).add(tri.n2.mul(v)).normalize();

    const rec: HitRecord = {
      t,
      point: ray.at(t),
      normal: new Vec3(),  // 由 setFaceNormal 设置
      frontFace: false,
      materialIndex: tri.materialIndex,
    };

    setFaceNormal(rec, ray, interpNormal);
    return rec;
  }

  // ══════════════════════════════════════════════════════
  // 输出
  // ══════════════════════════════════════════════════════

  private toImageData(): ImageData {
    const w = this.renderWidth;
    const h = this.renderHeight;
    const data = new Uint8ClampedArray(w * h * 4);

    // 海景后期与 path-tracer.frag 保持一致：曝光 0.45 + ACES 近似，
    // 否则 CPU（仅 gamma）与 GPU（ACES+gamma）两档成图明暗/饱和度不一致
    const isSea = this.skyMode === 1;
    const aces = (v: number): number => {
      const x = v * 0.45;
      return (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
    };

    for (let i = 0; i < w * h; i++) {
      let col = this.pixelBuffer[i] ?? Color.black();
      if (isSea) col = new Color(aces(col.x), aces(col.y), aces(col.z));
      const c = col.clamp().toSRGB();
      const off = i * 4;
      data[off] = Math.round(Math.max(0, Math.min(1, c.x)) * 255);
      data[off + 1] = Math.round(Math.max(0, Math.min(1, c.y)) * 255);
      data[off + 2] = Math.round(Math.max(0, Math.min(1, c.z)) * 255);
      data[off + 3] = 255;
    }
    return new ImageData(data, w, h);
  }

  private yield_(): Promise<void> {
    return new Promise(r => setTimeout(r, 0));
  }
}