import { Vec3, Color } from './Geometry';

/**
 * 银河背景采样器（CPU 光追 miss 射线查表）
 *
 * 加载 equirectangular 银河贴图 → 降采样到低位宽像素表 →
 * 方向 → 双线性采样，sRGB 解码为线性色。
 * 未就绪时 sample() 返回 null，调用方回退程序化星空。
 *
 * 贴图来源：public/textures/milkyway_gen_2k.png
 * = scripts/gen_milkyway.py 程序化生成（黑深空 + 银河带 + 星点，确定性随机种子）。
 * 原 dikhololo_night（Poly Haven CC0）经行统计验证无银河星带，已弃用。
 */
export class GalaxySky {
  private pixels: Uint8ClampedArray | null = null;
  private w = 0;
  private h = 0;
  private ready = false;

  get isReady(): boolean { return this.ready; }

  async load(url: string, targetW = 512): Promise<void> {
    try {
      const img = await this.loadImage(url);
      const tw = Math.max(8, Math.round(targetW));
      const th = Math.max(4, Math.round(targetW / 2));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, tw, th);
      this.pixels = ctx.getImageData(0, 0, tw, th).data;
      this.w = tw;
      this.h = th;
      this.ready = true;
    } catch {
      this.ready = false;
    }
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('galaxy texture load failed'));
      img.src = url;
    });
  }

  /** 方向 → 线性色（sRGB 解码 + 双线性插值）；未就绪返回 null */
  sample(dir: Vec3): Color | null {
    if (!this.ready || !this.pixels) return null;
    const d = dir.normalize();
    // equirectangular：v=0 是图像顶行 = 天顶，v=0.5 = 赤道（银河带中心），
    // v=1 = 天底。贴图 milkyway_gen_2k.png 是程序化生成的纯星空全景，
    // 全图即天球，无需裁带（原 dikhololo_night 无银河星带，已弃用）。
    let u = 0.5 + Math.atan2(d.x, -d.z) / (2 * Math.PI);
    const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, d.y))) / Math.PI;
    u -= Math.floor(u);
    const fx = u * this.w - 0.5;
    const fy = Math.max(0, Math.min(1, v)) * this.h - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;

    const px = (x: number, y: number): [number, number, number] => {
      const xx = ((x % this.w) + this.w) % this.w;
      const yy = Math.max(0, Math.min(this.h - 1, y));
      const i = (yy * this.w + xx) * 4;
      return [this.pixels![i], this.pixels![i + 1], this.pixels![i + 2]];
    };
    const b00 = px(x0, y0);
    const b10 = px(x0 + 1, y0);
    const b01 = px(x0, y0 + 1);
    const b11 = px(x0 + 1, y0 + 1);
    const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
    const r = lerp(lerp(b00[0], b10[0], tx), lerp(b01[0], b11[0], tx), ty);
    const g = lerp(lerp(b00[1], b10[1], tx), lerp(b01[1], b11[1], tx), ty);
    const b = lerp(lerp(b00[2], b10[2], tx), lerp(b01[2], b11[2], tx), ty);
    const toLin = (c: number): number => Math.pow(c / 255, 2.2);
    return new Color(toLin(r), toLin(g), toLin(b));
  }
}
