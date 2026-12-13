/**
 * BVH (Bounding Volume Hierarchy) 加速结构
 * 使用 SAH (Surface Area Heuristic) 最长轴分割
 * 参考 RayTracer.cs BVHNode 实现
 */
import { Vec3, Ray, AABB, Triangle, HitRecord, emptyHit } from './Geometry';

export interface BVHStats {
  nodeCount: number;
  maxDepth: number;
  buildTimeMs: number;
  trianglesInLeaf: number[]; // 每叶子三角形数的分布
}

export class BVHNode {
  public bbox: AABB;
  public left: BVHNode | null = null;
  public right: BVHNode | null = null;
  public triangles: Triangle[] = []; // 仅叶子节点
  public isLeaf: boolean = false;

  constructor(min: Vec3, max: Vec3) {
    this.bbox = new AABB(min, max);
  }
}

/** BVH 构建选项 */
export interface BVHOptions {
  maxLeafTriangles?: number;  // 叶子最大三角形数，默认 4
  maxDepth?: number;           // 最大深度限制，默认 32
}

const DEFAULT_OPTIONS: BVHOptions = {
  maxLeafTriangles: 4,
  maxDepth: 32
};

/** 递归构建 BVH */
function buildRecursive(
  triangles: Triangle[],
  depth: number,
  options: BVHOptions
): BVHNode {
  // 计算当前包围盒
  const bbox = computeBoundingBox(triangles);

  // 终止条件：三角形数量少 或 达到最大深度
  if (triangles.length <= (options.maxLeafTriangles ?? 4) || depth >= (options.maxDepth ?? 32)) {
    const node = new BVHNode(bbox.min.clone(), bbox.max.clone());
    node.triangles = triangles;
    node.isLeaf = true;
    return node;
  }

  // SAH 分割：沿最长轴找最优切分位置
  const split = sahSplit(triangles, bbox);

  if (split === null) {
    // 无法分割，创建叶子
    const node = new BVHNode(bbox.min.clone(), bbox.max.clone());
    node.triangles = triangles;
    node.isLeaf = true;
    return node;
  }

  const leftTriangles = triangles.filter(t => centroid(t).getComponent(split.axis) < split.position);
  const rightTriangles = triangles.filter(t => centroid(t).getComponent(split.axis) >= split.position);

  // 避免空子节点
  if (leftTriangles.length === 0 || rightTriangles.length === 0) {
    const node = new BVHNode(bbox.min.clone(), bbox.max.clone());
    node.triangles = triangles;
    node.isLeaf = true;
    return node;
  }

  const node = new BVHNode(bbox.min.clone(), bbox.max.clone());
  node.left = buildRecursive(leftTriangles, depth + 1, options);
  node.right = buildRecursive(rightTriangles, depth + 1, options);
  node.isLeaf = false;

  return node;
}

/** 计算三角形数组的 AABB */
function computeBoundingBox(triangles: Triangle[]): AABB {
  const bbox = new AABB();
  for (const tri of triangles) {
    bbox.expand(tri.v0);
    bbox.expand(tri.v1);
    bbox.expand(tri.v2);
  }
  return bbox;
}

/** 计算三角形重心 */
function centroid(tri: Triangle): Vec3 {
  return tri.v0.add(tri.v1).add(tri.v2).mul(1 / 3);
}

/** SAH 分割
 * 沿最长轴枚举多个候选切分面，计算 SAH 代价
 */
interface SplitResult {
  axis: 0 | 1 | 2; // x=0, y=1, z=2
  position: number;
  cost: number;
}

function sahSplit(triangles: Triangle[], bbox: AABB): SplitResult | null {
  if (triangles.length <= 1) return null;

  // 找最长轴
  const extent = bbox.max.sub(bbox.min);
  const axis: 0 | 1 | 2 = extent.x >= extent.y && extent.x >= extent.z ? 0
    : extent.y >= extent.z ? 1 : 2;

  // 计算该轴上的范围
  const centroids = triangles.map(t => centroid(t));
  const axisMin = Math.min(...centroids.map(c => c.getComponent(axis)));
  const axisMax = Math.max(...centroids.map(c => c.getComponent(axis)));

  if (axisMax - axisMin < 1e-8) return null;

  // 枚举 8 个候选切分位置
  const numBins = 8;
  let bestCost = Infinity;
  let bestPos = (axisMin + axisMax) * 0.5;
  const bboxArea = surfaceArea(bbox);

  for (let i = 1; i < numBins; i++) {
    const position = axisMin + (axisMax - axisMin) * (i / numBins);

    let leftCount = 0, rightCount = 0;
    for (const c of centroids) {
      if (c.getComponent(axis) < position) leftCount++;
      else rightCount++;
    }

    // SAH 代价: P(left)*N(left) + P(right)*N(right)
    // P = 表面积 / 父节点表面积
    const leftArea = estimateArea(bbox, axis, position, true);
    const rightArea = estimateArea(bbox, axis, position, false);
    const cost = (leftArea / bboxArea) * leftCount + (rightArea / bboxArea) * rightCount;

    if (cost < bestCost) {
      bestCost = cost;
      bestPos = position;
    }
  }

  // 如果最优代价不比叶子代价好，返回 null
  const leafCost = triangles.length;
  if (bestCost >= leafCost) return null;

  return { axis, position: bestPos, cost: bestCost };
}

/** 估算分割后子包围盒的表面积 */
function estimateArea(bbox: AABB, axis: 0 | 1 | 2, position: number, isLeft: boolean): number {
  const extent = bbox.max.sub(bbox.min);
  const parts = [
    extent.x, extent.y, extent.z
  ];

  if (isLeft) {
    parts[axis] = position - bbox.min.getComponent(axis);
  } else {
    parts[axis] = bbox.max.getComponent(axis) - position;
  }

  const a = parts[0] * parts[1];
  const b = parts[1] * parts[2];
  const c = parts[2] * parts[0];
  return 2 * (a + b + c);
}

/** AABB 表面积 */
function surfaceArea(bbox: AABB): number {
  const d = bbox.max.sub(bbox.min);
  return 2 * (d.x * d.y + d.y * d.z + d.z * d.x);
}

/** BVH 与射线求交 */
function intersectBVHRecursive(node: BVHNode, ray: Ray, testCount: { count: number }): HitRecord | null {
  // 先测 AABB
  const hit = node.bbox.intersectRay(ray);
  if (!hit) return null;

  if (node.isLeaf) {
    // 叶子节点：逐三角形测试
    let best: HitRecord = emptyHit();
    for (const tri of node.triangles) {
      testCount.count++;
      const result = intersectTriangle(ray, tri);
      if (result !== null && result.t > 1e-6 && result.t < best.t) {
        result.materialIndex = tri.materialIndex;
        best = result;
      }
    }
    return best.t < Infinity ? best : null;
  }

  // 内部节点：先测近的子节点
  const leftHit = node.left ? intersectBVHRecursive(node.left, ray, testCount) : null;
  const rightHit = node.right ? intersectBVHRecursive(node.right, ray, testCount) : null;

  if (!leftHit) return rightHit;
  if (!rightHit) return leftHit;
  return leftHit.t < rightHit.t ? leftHit : rightHit;
}

/** Möller-Trumbore 三角形求交（内联版本，避免函数调用开销） */
function intersectTriangle(ray: Ray, tri: Triangle): HitRecord | null {
  const h = ray.direction.cross(tri.edge2);
  const a = tri.edge1.dot(h);

  if (Math.abs(a) < 1e-7) return null;

  const f = 1 / a;
  const s = ray.origin.sub(tri.v0);
  const u = f * s.dot(h);

  if (u < 0 || u > 1) return null;

  const q = s.cross(tri.edge1);
  const v = f * ray.direction.dot(q);

  if (v < 0 || u + v > 1) return null;

  const t = f * tri.edge2.dot(q);
  if (t < 1e-6) return null;

  // 重心坐标插值法线
  const w = 1 - u - v;
  const interpolated = tri.n0.mul(w).add(tri.n1.mul(u)).add(tri.n2.mul(v)).normalize();

  // 统一法线语义：normal 始终指向与入射方向相反的一侧
  const frontFace = ray.direction.dot(tri.faceNormal) < 0;
  const normal = frontFace ? interpolated : interpolated.negate();

  return {
    t,
    point: ray.getPoint(t),
    normal,
    frontFace,
    materialIndex: tri.materialIndex
  };
}

// === Vec3 扩展：getComponent ===
declare module './Geometry' {
  interface Vec3 {
    getComponent(axis: 0 | 1 | 2): number;
  }
}
(Vec3.prototype as any).getComponent = function(axis: 0 | 1 | 2): number {
  return axis === 0 ? this.x : axis === 1 ? this.y : this.z;
};

/**
 * BVH 主类
 */
export class BVH {
  public root: BVHNode | null = null;
  public stats: BVHStats = { nodeCount: 0, maxDepth: 0, buildTimeMs: 0, trianglesInLeaf: [] };

  constructor() {}

  /**
   * 从三角形数组构建 BVH
   */
  build(triangles: Triangle[], options: BVHOptions = DEFAULT_OPTIONS): void {
    const start = performance.now();

    if (triangles.length === 0) {
      this.root = null;
      this.stats = { nodeCount: 0, maxDepth: 0, buildTimeMs: 0, trianglesInLeaf: [] };
      return;
    }

    this.root = buildRecursive(triangles, 0, options);

    const buildTimeMs = performance.now() - start;
    this.stats = this.computeStats(this.root, 0, buildTimeMs);
  }

  private computeStats(node: BVHNode, depth: number, buildTimeMs: number): BVHStats {
    let nodeCount = 1;
    let maxDepth = depth;

    if (node.isLeaf) {
      return {
        nodeCount: 1,
        maxDepth: depth,
        buildTimeMs,
        trianglesInLeaf: [node.triangles.length]
      };
    }

    const leftStats = node.left ? this.computeStats(node.left, depth + 1, 0) : { nodeCount: 0, maxDepth: 0, trianglesInLeaf: [] as number[] };
    const rightStats = node.right ? this.computeStats(node.right, depth + 1, 0) : { nodeCount: 0, maxDepth: 0, trianglesInLeaf: [] as number[] };

    nodeCount += leftStats.nodeCount + rightStats.nodeCount;
    maxDepth = Math.max(depth, leftStats.maxDepth, rightStats.maxDepth);

    return {
      nodeCount,
      maxDepth,
      buildTimeMs,
      trianglesInLeaf: [...leftStats.trianglesInLeaf, ...rightStats.trianglesInLeaf]
    };
  }

  /**
   * BVH 求交
   */
  intersect(ray: Ray, testCount: { count: number }): HitRecord | null {
    if (!this.root) return null;
    return intersectBVHRecursive(this.root, ray, testCount);
  }

  /**
   * 获取统计摘要
   */
  getSummary(): string {
    const s = this.stats;
    if (s.nodeCount === 0) return 'BVH: empty';

    const avgTriPerLeaf = s.trianglesInLeaf.length > 0
      ? s.trianglesInLeaf.reduce((a, b) => a + b, 0) / s.trianglesInLeaf.length
      : 0;

    return `BVH: nodes=${s.nodeCount}, depth=${s.maxDepth}, leaves=${s.trianglesInLeaf.length}, avgTri/leaf=${avgTriPerLeaf.toFixed(1)}, build=${s.buildTimeMs.toFixed(0)}ms`;
  }
}
