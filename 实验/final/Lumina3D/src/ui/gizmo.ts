import { computeCameraBasis, dot3, sub3 } from '../geometry/math';
import type { CameraParams } from '../scene/types';
import type { Vec3 } from '../geometry/math';

export type AxisIndex = 0 | 1 | 2;

export interface OrientationHit {
  label: string;
  dir: Vec3;
}

interface AxisSpec {
  axis: AxisIndex;
  label: string;
  dir: Vec3;
  color: string;
  hoverColor: string;
}

const POS_AXES: AxisSpec[] = [
  { axis: 0, label: 'X', dir: [1, 0, 0], color: '#B84A39', hoverColor: '#D65A47' },
  { axis: 1, label: 'Y', dir: [0, 1, 0], color: '#4B7B58', hoverColor: '#5D986D' },
  { axis: 2, label: 'Z', dir: [0, 0, 1], color: '#3E6B9C', hoverColor: '#4E85C2' },
];

interface ProjectedTransform {
  origin: [number, number];
  tips: [number, number][];
  worldLen: number;
}

interface OrientTipScreen {
  x: number;
  y: number;
  z: number;
  label: string;
  dir: Vec3;
  color: string;
  positive: boolean;
}

/**
 * 复用原 CG-Labs 角落方框三轴锥形箭头 Gizmo 设计，统一为 Lakeside Archive 细线纸底审美；
 * 同时保留选中物体的三轴平移手柄。
 */
export class ViewportGizmo {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;

  private orientBox = { x: 0, y: 0, size: 92 };
  private orientTips: OrientTipScreen[] = [];

  private projectedTransform: ProjectedTransform | null = null;
  public hoverOrient: string | null = null;
  public hoverAxis: AxisIndex | null = null;
  public activeAxis: AxisIndex | null = null;
  public dragDelta = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建 Gizmo 2D 画布上下文');
    this.ctx = ctx;
  }

  private projectPoint(
    p: Vec3,
    basis: ReturnType<typeof computeCameraBasis>,
    w: number,
    h: number
  ): [number, number, number] | null {
    const rel = sub3(p, basis.pos);
    const z = dot3(rel, basis.forward);
    const aspect = w / Math.max(1, h);
    const halfH = basis.projection === 'orthographic'
      ? basis.orthoHalfHeight
      : Math.tan((basis.fov * Math.PI) / 360);
    const halfW = halfH * aspect;

    const xCam = dot3(rel, basis.right);
    const yCam = dot3(rel, basis.up);

    let ndcX: number;
    let ndcY: number;
    if (basis.projection === 'orthographic') {
      ndcX = xCam / Math.max(1e-4, halfW);
      ndcY = yCam / Math.max(1e-4, halfH);
    } else {
      if (z <= 0.05) return null;
      ndcX = xCam / (z * halfW);
      ndcY = yCam / (z * halfH);
    }
    return [(ndcX * 0.5 + 0.5) * w, (0.5 - ndcY * 0.5) * h, z];
  }

  render(camera: CameraParams, selectedPos: Vec3 | null, showTransform: boolean): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (w !== this.cssW || h !== this.cssH || dpr !== this.dpr) {
      this.cssW = w;
      this.cssH = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const basis = computeCameraBasis(
      camera.position,
      camera.target,
      camera.fov,
      camera.projection,
      camera.orthoHalfHeight
    );

    // 1. 选中物体三轴平移手柄
    this.projectedTransform = null;
    if (showTransform && selectedPos) {
      const originP = this.projectPoint(selectedPos, basis, w, h);
      if (originP) {
        const dist = basis.projection === 'orthographic'
          ? basis.orthoHalfHeight * 2.1
          : Math.max(0.5, originP[2]);
        const worldLen = Math.max(0.28, dist * 0.16);
        const tips: [number, number][] = [];
        let valid = true;
        for (const a of POS_AXES) {
          const tipWorld: Vec3 = [
            selectedPos[0] + a.dir[0] * worldLen,
            selectedPos[1] + a.dir[1] * worldLen,
            selectedPos[2] + a.dir[2] * worldLen,
          ];
          const tp = this.projectPoint(tipWorld, basis, w, h);
          if (!tp) {
            valid = false;
            break;
          }
          tips.push([tp[0], tp[1]]);
        }
        if (valid) {
          this.projectedTransform = {
            origin: [originP[0], originP[1]],
            tips,
            worldLen,
          };
          this.drawTransformGizmo(ctx, this.projectedTransform);
        }
      }
    }

    // 2. 右下角方框朝向 Gizmo（复用原项目方框 + 三色锥形箭头 + X/Y/Z 标识，Lakeside 细线纸底风格）
    this.drawCornerGizmo(ctx, basis, w, h);
  }

  private drawCornerGizmo(
    ctx: CanvasRenderingContext2D,
    basis: ReturnType<typeof computeCameraBasis>,
    w: number,
    h: number
  ): void {
    const size = 92;
    const margin = 14;
    const bx = w - size - margin;
    const by = h - size - margin;
    this.orientBox = { x: bx, y: by, size };

    const cx = bx + size * 0.5;
    const cy = by + size * 0.5;
    const axisLen = 29;

    ctx.save();
    // Lakeside Archive 纸底小方框（1px 细边 + 四角微刻线）
    ctx.fillStyle = 'rgba(248, 245, 238, 0.86)';
    ctx.fillRect(bx, by, size, size);
    ctx.strokeStyle = 'rgba(35, 33, 27, 0.20)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, size - 1, size - 1);

    // 极淡的内部十字准线
    ctx.beginPath();
    ctx.moveTo(cx - 10, cy);
    ctx.lineTo(cx + 10, cy);
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 10);
    ctx.strokeStyle = 'rgba(35, 33, 27, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 计算正负 6 个轴端点并按深度排序
    const items: OrientTipScreen[] = [];
    for (const a of POS_AXES) {
      const rx = dot3(a.dir, basis.right);
      const ry = dot3(a.dir, basis.up);
      const rz = -dot3(a.dir, basis.forward);
      items.push({
        x: cx + rx * axisLen,
        y: cy - ry * axisLen,
        z: rz,
        label: a.label,
        dir: a.dir,
        color: a.color,
        positive: true,
      });
      items.push({
        x: cx - rx * (axisLen * 0.55),
        y: cy + ry * (axisLen * 0.55),
        z: -rz,
        label: `-${a.label}`,
        dir: [-a.dir[0], -a.dir[1], -a.dir[2]],
        color: a.color,
        positive: false,
      });
    }
    items.sort((a, b) => a.z - b.z);
    this.orientTips = items;

    for (const it of items) {
      const isHover = this.hoverOrient === it.label;
      const dx = it.x - cx;
      const dy = it.y - cy;
      const len = Math.hypot(dx, dy);

      if (!it.positive) {
        // 负半轴：细虚线短杆，hover 时亮起方便点击切背面视图
        if (len > 3) {
          ctx.save();
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(it.x, it.y);
          ctx.strokeStyle = it.color;
          ctx.globalAlpha = isHover ? 0.85 : 0.28;
          ctx.lineWidth = isHover ? 1.5 : 1.0;
          ctx.stroke();
          ctx.restore();
        }
        if (isHover) {
          ctx.beginPath();
          ctx.arc(it.x, it.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = it.color;
          ctx.fill();
        }
        continue;
      }

      // 正半轴：原项目风格的实线轴杆 + 锥形箭头 + 独立 X/Y/Z 字体标识
      ctx.globalAlpha = it.z >= -0.25 || isHover ? 1.0 : 0.45;
      if (len > 2.5) {
        const ux = dx / len;
        const uy = dy / len;
        const tipBack = Math.min(7.5, len * 0.45);
        const shaftX = it.x - ux * tipBack;
        const shaftY = it.y - uy * tipBack;

        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(shaftX, shaftY);
        ctx.strokeStyle = it.color;
        ctx.lineWidth = isHover ? 2.4 : 1.75;
        ctx.lineCap = 'round';
        ctx.stroke();

        // 锥形箭头
        const headW = isHover ? 4.4 : 3.4;
        const px = -uy;
        const py = ux;
        ctx.beginPath();
        ctx.moveTo(it.x, it.y);
        ctx.lineTo(shaftX + px * headW, shaftY + py * headW);
        ctx.lineTo(shaftX - px * headW, shaftY - py * headW);
        ctx.closePath();
        ctx.fillStyle = it.color;
        ctx.fill();

        // 轴端标识（严格夹在方框内）
        const lx = Math.max(bx + 10, Math.min(bx + size - 10, it.x + ux * 9.5));
        const ly = Math.max(by + 10, Math.min(by + size - 10, it.y + uy * 9.5));
        ctx.font = isHover
          ? '700 11px ui-monospace, SFMono-Regular, Menlo, monospace'
          : '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = it.color;
        ctx.fillText(it.label, lx, ly);
      } else {
        // 轴正对相机时在中心绘一个小圆点与标签
        ctx.beginPath();
        ctx.arc(cx, cy, isHover ? 4.5 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = it.color;
        ctx.fill();
      }
    }

    // 中心原点圆点
    ctx.globalAlpha = 1.0;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = '#23211B';
    ctx.fill();
    ctx.restore();
  }

  private drawTransformGizmo(ctx: CanvasRenderingContext2D, tr: ProjectedTransform): void {
    const [ox, oy] = tr.origin;
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const spec = POS_AXES[i];
      const [tx, ty] = tr.tips[i];
      const dx = tx - ox;
      const dy = ty - oy;
      const len = Math.hypot(dx, dy);
      if (len < 6) continue;

      const isActive = this.activeAxis === i;
      const isHover = this.hoverAxis === i;
      const color = isActive || isHover ? spec.hoverColor : spec.color;
      const ux = dx / len;
      const uy = dy / len;

      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = 'rgba(250, 248, 242, 0.76)';
      ctx.lineWidth = isActive || isHover ? 5.0 : 3.6;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(tx, ty);
      ctx.strokeStyle = color;
      ctx.lineWidth = isActive || isHover ? 2.8 : 2.0;
      ctx.stroke();

      const headLen = isActive || isHover ? 10.5 : 8.8;
      const headW = isActive || isHover ? 4.8 : 3.9;
      const bx = tx - ux * headLen;
      const by = ty - uy * headLen;
      const px = -uy;
      const py = ux;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(bx + px * headW, by + py * headW);
      ctx.lineTo(bx - px * headW, by - py * headW);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      const lx = tx + ux * 11;
      const ly = ty + uy * 11;
      ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(250, 248, 242, 0.9)';
      ctx.strokeText(spec.label, lx, ly);
      ctx.fillStyle = color;
      ctx.fillText(spec.label, lx, ly);
    }

    ctx.beginPath();
    ctx.arc(ox, oy, 4.0, 0, Math.PI * 2);
    ctx.fillStyle = '#FAF8F2';
    ctx.fill();
    ctx.strokeStyle = '#23211B';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (this.activeAxis !== null) {
      const spec = POS_AXES[this.activeAxis];
      const sign = this.dragDelta >= 0 ? '+' : '';
      const text = `Δ${spec.label} ${sign}${this.dragDelta.toFixed(2)}`;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(text).width + 12;
      const rx = ox + 12;
      const ry = oy - 26;
      ctx.fillStyle = 'rgba(250, 248, 242, 0.94)';
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = 1.2;
      ctx.fillRect(rx, ry, tw, 20);
      ctx.strokeRect(rx, ry, tw, 20);
      ctx.fillStyle = '#23211B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, rx + 6, ry + 10.5);
    }
    ctx.restore();
  }

  hitTestOrientation(localX: number, localY: number): OrientationHit | null {
    const b = this.orientBox;
    if (localX < b.x || localX > b.x + b.size || localY < b.y || localY > b.y + b.size) return null;
    for (let i = this.orientTips.length - 1; i >= 0; i--) {
      const n = this.orientTips[i];
      const r = n.positive ? 13 : 9;
      if (Math.hypot(localX - n.x, localY - n.y) <= r) {
        return { label: n.label, dir: n.dir };
      }
    }
    return null;
  }

  hitTestTransform(localX: number, localY: number): AxisIndex | null {
    if (!this.projectedTransform) return null;
    const [ox, oy] = this.projectedTransform.origin;
    let bestAxis: AxisIndex | null = null;
    let bestDist = 11;
    for (let i = 0; i < 3; i++) {
      const [tx, ty] = this.projectedTransform.tips[i];
      const vx = tx - ox;
      const vy = ty - oy;
      const l2 = vx * vx + vy * vy;
      if (l2 < 36) continue;
      const t = Math.max(0.12, Math.min(1.15, ((localX - ox) * vx + (localY - oy) * vy) / l2));
      const px = ox + vx * t;
      const py = oy + vy * t;
      const d = Math.hypot(localX - px, localY - py);
      if (d < bestDist) {
        bestDist = d;
        bestAxis = i as AxisIndex;
      }
    }
    return bestAxis;
  }

  computeAxisDelta(axis: AxisIndex, dxPx: number, dyPx: number): number {
    if (!this.projectedTransform) return 0;
    const [ox, oy] = this.projectedTransform.origin;
    const [tx, ty] = this.projectedTransform.tips[axis];
    const vx = tx - ox;
    const vy = ty - oy;
    const l2 = vx * vx + vy * vy;
    if (l2 < 16) return 0;
    const projRatio = (dxPx * vx + dyPx * vy) / l2;
    return projRatio * this.projectedTransform.worldLen;
  }
}
