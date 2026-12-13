/**
 * 光追相机模型
 * 从 Three.js PerspectiveCamera 同步参数生成世界空间射线
 */
import { Vec3, Ray } from './Geometry';
import { Logger } from '../utils/Logger';

export class RayCamera {
  /** 世界空间相机位置 */
  position: Vec3;
  /** 世界空间相机前方向（单位向量） */
  forward: Vec3;
  /** 世界空间相机右方向（单位向量） */
  right: Vec3;
  /** 世界空间相机上方向（单位向量） */
  up: Vec3;

  /** 焦距（屏幕平面到相机的距离） */
  focalLength: number;
  /** 半视口高度 */
  halfHeight: number;
  /** 半视口宽度 */
  halfWidth: number;

  constructor(
    position: Vec3,
    fovDeg: number,
    aspect: number,
    lookAt: Vec3,
    worldUp: Vec3 = new Vec3(0, 1, 0),
    focalLength: number = 1.0
  ) {
    this.position = position;
    this.forward = lookAt.sub(position).normalize();

    // Three.js 使用右手坐标系：camera 的 right/up 满足 right × up = backward（指向相机后方）
    // 我们让 Camera.ts 的 right、up 分别与 Three.js extractBasis 的 r、u 对齐
    let right = this.forward.cross(worldUp);
    if (right.lengthSq() < 1e-12) {
      const altUp = new Vec3(0, 0, Math.abs(this.forward.y) > 0.99 ? -1 : 1);
      right = this.forward.cross(altUp);
    }
    this.right = right.normalize();
    this.up = this.right.cross(this.forward).normalize();

    const fovRad = fovDeg * Math.PI / 180;
    this.focalLength = focalLength;
    this.halfHeight = Math.tan(fovRad / 2);
    this.halfWidth = this.halfHeight * aspect;

    // 调试输出
    Logger.info('Camera', '相机参数:', {
      position: position.toString(),
      forward: this.forward.toString(),
      right: this.right.toString(),
      up: this.up.toString(),
      fovDeg, aspect,
      rightX_sign: this.right.x > 0 ? 'RIGHT (+X)' : 'LEFT (-X)',
    });
    const ray0 = this.getRay(0, 0);
    const rayLast = this.getRay(0.9999, 0.9999);
    Logger.info('Camera', '像素(0,0)射线方向:', ray0.direction.toString(), '→ X方向:', ray0.direction.x > 0 ? 'RIGHT' : 'LEFT');
    Logger.info('Camera', '像素(last,last)射线方向:', rayLast.direction.toString(), '→ X方向:', rayLast.direction.x > 0 ? 'RIGHT' : 'LEFT');
  }

  /**
   * 从视口坐标 (vpX, vpY) ∈ [0,1]² 生成世界空间射线
   * vpY: 0=顶部, 1=底部
   */
  getRay(vpX: number, vpY: number): Ray {
    // 屏幕平面固定在 position + forward*focalLength 处（与 forward 垂直）
    const px = (vpX - 0.5) * 2 * this.halfWidth;   // -halfWidth ~ +halfWidth
    const py = (0.5 - vpY) * 2 * this.halfHeight;  // +halfHeight ~ -halfHeight

    const screenPos = this.position
      .add(this.forward.mul(this.focalLength))
      .add(this.right.mul(px))
      .add(this.up.mul(py));

    const dir = screenPos.sub(this.position).normalize();
    return new Ray(this.position, dir);
  }
}
