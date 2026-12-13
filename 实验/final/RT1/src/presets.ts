/**
 * 预设场景：太阳系（公转/自转动画）、山与海。
 *
 * 动画只运行在预览层（SceneEditor.render），数据里的 position 保存 t=0 时刻的
 * 快照，因此光追渲染（CPU/GPU）得到的是与预览一致的静态构图。
 */

import { GameObjectData } from './scene/GameObject';

export interface ScenePreset {
  label: string;
  build: () => { objects: GameObjectData[]; nextId: number };
  /** 加载预设时同步写入的渲染/光照设置 */
  settings?: Record<string, unknown>;
}

interface Builder {
  objs: GameObjectData[];
  n: number;
}

const DEFAULT_SUB: Record<GameObjectData['type'], number> = {
  sphere: 32, cube: 1, plane: 1, cylinder: 24, capsule: 16,
  planet: 32, ring: 48, terrain: 48,
  teapot: 8, hat: 24, torusKnot: 1, gearTrain: 1,
};

/** 以父对象世界位置（或原点）为圆心，计算公转 t=0 时刻的位置 */
function orbitPos(
  parent: { x: number; y: number; z: number } | null,
  orbit: { radius: number; phase: number }
): { x: number; y: number; z: number } {
  const center = parent ?? { x: 0, y: 0, z: 0 };
  const a = orbit.phase * Math.PI / 180;
  return {
    x: center.x + orbit.radius * Math.cos(a),
    y: center.y,
    z: center.z + orbit.radius * Math.sin(a),
  };
}

interface ObjOpts {
  position?: { x: number; y: number; z: number };
  rotation?: { x: number; y: number; z: number };
  scale?: { x: number; y: number; z: number };
  subdivision?: number;
  materialType?: GameObjectData['materialType'];
  color?: string;
  orbit?: { radius: number; speed: number; phase: number; parentId?: string };
  spinSpeed?: number;
  anchor?: boolean;
}

function makeObject(
  b: Builder,
  type: GameObjectData['type'],
  name: string,
  opts: ObjOpts = {}
): GameObjectData {
  const obj: GameObjectData = {
    id: `obj_${++b.n}`,
    name,
    type,
    position: opts.position ?? { x: 0, y: 0, z: 0 },
    rotation: opts.rotation ?? { x: 0, y: 0, z: 0 },
    scale: opts.scale ?? { x: 1, y: 1, z: 1 },
    subdivision: opts.subdivision ?? DEFAULT_SUB[type],
    materialType: opts.materialType ?? 'diffuse',
    color: opts.color ?? '#ffffff',
    visible: true,
    // 预设内容一律锁定：材质/颜色/变换/细分/名称不可改，保证参考构图不被改乱
    locked: true,
  };
  if (opts.orbit) obj.orbit = opts.orbit;
  if (opts.spinSpeed !== undefined) obj.spinSpeed = opts.spinSpeed;
  if (opts.anchor !== undefined) obj.anchor = opts.anchor;
  b.objs.push(obj);
  return obj;
}

function makePlanet(
  b: Builder,
  name: string,
  orbit: { radius: number; speed: number; phase: number },
  opts: ObjOpts = {}
): GameObjectData {
  return makeObject(b, 'planet', name, {
    materialType: 'planet',
    ...opts,
    orbit,
    position: orbitPos(null, orbit),
  });
}

/** 完整太阳系：太阳 + 8 行星 + 土星环 + 月球（绕地球公转） */
function buildSolarSystemPreset(): { objects: GameObjectData[]; nextId: number } {
  const b: Builder = { objs: [], n: 0 };

  makeObject(b, 'planet', '太阳', {
    scale: { x: 1.6, y: 1.6, z: 1.6 },
    color: '#ffd76e',
    materialType: 'emissive',
    spinSpeed: 8,
    subdivision: 48,
  });

  makePlanet(b, '水星', { radius: 3.0, speed: 16, phase: 0 }, { scale: { x: 0.4, y: 0.4, z: 0.4 }, color: '#b0a89a' });
  makePlanet(b, '金星', { radius: 4.2, speed: 13, phase: 40 }, { scale: { x: 0.6, y: 0.6, z: 0.6 }, color: '#e8d0a0' });
  const earth = makePlanet(b, '地球', { radius: 5.6, speed: 10, phase: 120 }, {
    scale: { x: 0.65, y: 0.65, z: 0.65 }, color: '#4a7fb5', spinSpeed: 30,
  });
  makeObject(b, 'planet', '月球', {
    orbit: { radius: 0.95, speed: 40, phase: 60, parentId: earth.id },
    position: orbitPos(earth.position, { radius: 0.95, phase: 60 }),
    scale: { x: 0.22, y: 0.22, z: 0.22 },
    color: '#c0c0c0',
    materialType: 'planet',
  });
  makePlanet(b, '火星', { radius: 7.2, speed: 8, phase: 200 }, { scale: { x: 0.5, y: 0.5, z: 0.5 }, color: '#c1664a' });
  makePlanet(b, '木星', { radius: 9.5, speed: 5.5, phase: 280 }, { scale: { x: 1.4, y: 1.4, z: 1.4 }, color: '#d9b68c', spinSpeed: 20 });
  const saturn = makePlanet(b, '土星', { radius: 12.0, speed: 4.2, phase: 30 }, {
    scale: { x: 1.2, y: 1.2, z: 1.2 }, color: '#e3d2a8', spinSpeed: 18,
  });
  makeObject(b, 'ring', '土星环', {
    orbit: { radius: 0, speed: 0, phase: 0, parentId: saturn.id },
    position: orbitPos(saturn.position, { radius: 0, phase: 0 }),
    scale: { x: 1.15, y: 1.15, z: 1.15 },
    color: '#cbb87e',
    materialType: 'planet',
  });
  makePlanet(b, '天王星', { radius: 14.5, speed: 3.2, phase: 150 }, { scale: { x: 0.9, y: 0.9, z: 0.9 }, color: '#9fd4dd' });
  makePlanet(b, '海王星', { radius: 16.8, speed: 2.5, phase: 320 }, { scale: { x: 0.85, y: 0.85, z: 0.85 }, color: '#6d8fd1' });

  return { objects: b.objs, nextId: b.n };
}

/** 山与海：程序化 raymarch 海景（对标 douyin WebGL 海景教程，0 三角形）
 *  场景内对象为「锚点」：不参与光追求交，位置/缩放作为 raymarch 参数传入 shader。
 *  海面 y = 海面高度；5 座山峰 (x, z, scale.y=高度, max(scale.x,scale.z)=半径)。
 */
function buildSeaPreset(): { objects: GameObjectData[]; nextId: number } {
  const b: Builder = { objs: [], n: 0 };

  makeObject(b, 'plane', '海面', {
    position: { x: 0, y: 0, z: 0 },
    // 预览平面需覆盖到远山之外并延伸至地平线（山在 z=-125~-205），
    // scale=260 → 世界 520×520，远边 z=-260 已在雾程尽头，视觉等同无限海面
    scale: { x: 260, y: 1, z: 260 },
    // 水体固有色取参考画面「远离太阳处」的深暖褐 (44,26,12)：
    // 参考海面并非蓝青，而是暗褐水面 + 太阳方向的金色高光/反射
    color: '#2c1a0c',
    materialType: 'sea',
    subdivision: 96,
    anchor: true,
  });

  // 山群布置（按参考画面）：
  // ① 左侧近景巨岩：贴近相机左前方，形成参考图左侧那块近黑岩壁（切割画面左缘）
  // ② 远处岛屿群：沿地平线散布的锯齿剪影，明显更小更淡
  const mountains: Array<[number, number, number, number, string]> = [
    // 左侧近景巨岩（近、高、宽）——参考画面里约占左侧 1/4，不遮挡太阳
    [-42.0, -26.0, 26.0, 34.0, '#2a2b26'],
    // 远处岛屿群（远山剪影）
    [-6.0, -150.0, 15.0, 16.0, '#6b6350'],
    [26.0, -168.0, 13.0, 13.0, '#6b6350'],
    [52.0, -140.0, 12.0, 11.0, '#6b6350'],
    [-40.0, -175.0, 14.0, 14.0, '#6b6350'],
  ];
  mountains.forEach(([x, z, size, height, color], i) => {
    makeObject(b, 'terrain', `山峰 ${i + 1}`, {
      position: { x, y: 0, z },
      scale: { x: size, y: height, z: size },
      color,
      materialType: 'planet',
      subdivision: 40,
      anchor: true,
    });
  });

  return { objects: b.objs, nextId: b.n };
}

/** 实验二物体陈列：茶壶 / 墨西哥帽 / 环面纽结 / 齿轮组 */
function buildExp2Preset(): { objects: GameObjectData[]; nextId: number } {
  const b: Builder = { objs: [], n: 0 };

  makeObject(b, 'teapot', '茶壶', {
    position: { x: -5.2, y: 0.2, z: 0 },
    scale: { x: 1.4, y: 1.4, z: 1.4 },
    rotation: { x: 0, y: 40, z: 0 },
    color: '#b08152',
    materialType: 'specular',
  });
  makeObject(b, 'hat', '墨西哥帽', {
    position: { x: -1.9, y: 0.2, z: -0.6 },
    scale: { x: 1.6, y: 1.6, z: 1.6 },
    color: '#5b7fb8',
    materialType: 'diffuse',
  });
  makeObject(b, 'torusKnot', '环面纽结', {
    position: { x: 1.9, y: 0.4, z: -0.4 },
    scale: { x: 1.2, y: 1.2, z: 1.2 },
    rotation: { x: 0, y: 25, z: 0 },
    color: '#6aa8b8',
    materialType: 'specular',
  });
  makeObject(b, 'gearTrain', '齿轮组', {
    position: { x: 5.4, y: 0.15, z: 0 },
    scale: { x: 1.3, y: 1.3, z: 1.3 },
    color: '#b89b6a',
    materialType: 'specular',
  });

  return { objects: b.objs, nextId: b.n };
}

export const PRESETS: Record<string, ScenePreset> = {
  solar: {
    label: '太阳系',
    build: buildSolarSystemPreset,
    settings: {
      lightColor: '#ffffff', lightIntensity: 2.4,
      lightDirX: 0.5, lightDirY: 1.0, lightDirZ: 0.3,
      ambientColor: '#223', ambientIntensity: 0.35,
      renderTier: 2,
    },
  },
  sea: {
    label: '山与海',
    build: buildSeaPreset,
    settings: {
      lightColor: '#ffcf8a', lightIntensity: 2.6,
      // 太阳压到贴近海平面的高度（仰角≈2.6°），方位偏右 10°：
      // 对应参考画面中太阳紧贴地平线、位于画面中部偏右，从而拉出长条金色光路
      lightDirX: 0.175, lightDirY: 0.045, lightDirZ: -0.984,
      ambientColor: '#2a3a5e', ambientIntensity: 0.3,
      renderTier: 2, gpu: true, maxDepth: 5, aa: 2,
    },
  },
  exp2: {
    label: '实验二物体',
    build: buildExp2Preset,
    settings: {
      lightColor: '#ffffff', lightIntensity: 2.0,
      lightDirX: 0.5, lightDirY: 0.9, lightDirZ: 0.4,
      ambientColor: '#334', ambientIntensity: 0.4,
      renderTier: 2, gpu: true, maxDepth: 4, aa: 2,
    },
  },
};
