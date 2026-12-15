import { PresetDefinition, SceneMode, SceneObject } from './types';
import { Vec3 } from '../geometry/math';

function orbitPos(center: Vec3, radius: number, phaseDeg: number, yOffset = 0): Vec3 {
  const a = (phaseDeg * Math.PI) / 180;
  return [center[0] + radius * Math.cos(a), center[1] + yOffset, center[2] + radius * Math.sin(a)];
}

/**
 * 1. 流光展馆 · 全局光照（Atelier Cornell-Gallery）
 * 集齐课程大作业要求的 4 大造型范式 + 全部着色特效：
 * - 样条曲面：双三次 Bézier 黄金茶壶 + 样条水晶高脚杯
 * - 切面/机械网格：16 瓣明亮式切工钻石 + 动态咬合黄铜齿轮组
 * - 分形几何：六棱分形水晶簇
 * - 全局光照：顶部面光源软阴影 + 暖陶/冷青双色侧墙色溢 + 大理石凹凸地台 + 玻璃折射 + 景深
 */
function buildGalleryScene(): SceneObject[] {
  let n = 0;
  const obj = (o: Omit<SceneObject, 'id'>): SceneObject => ({ id: `gal_${++n}`, ...o });

  return [
    // 展馆建筑围合：大理石纹凹凸地台、米白后墙与顶棚、暖陶左墙、冷青右墙（经典 GI 色溢）
    obj({
      name: '大理石展台地面', kind: 'cube', modelingTag: '基础网格',
      position: [0, -1.15, 0], rotation: [0, 0, 0], scale: [12.0, 0.3, 10.0],
      subdivision: 1, material: 'diffuse', color: '#dcd6ca', roughness: 0.28, ior: 1.5,
      emission: 0, texture: 'marble', bumpStrength: 0.35, visible: true, locked: true,
    }),
    obj({
      name: '展馆后墙', kind: 'cube', modelingTag: '基础网格',
      position: [0, 2.2, -3.6], rotation: [0, 0, 0], scale: [12.0, 7.0, 0.3],
      subdivision: 1, material: 'diffuse', color: '#e6e0d4', roughness: 0.85, ior: 1.5,
      emission: 0, texture: 'stone', bumpStrength: 0.22, visible: true, locked: true,
    }),
    obj({
      name: '暖陶色左墙', kind: 'cube', modelingTag: '基础网格',
      position: [-5.2, 2.2, 0.2], rotation: [0, 0, 0], scale: [0.3, 7.0, 9.0],
      subdivision: 1, material: 'diffuse', color: '#c45b3e', roughness: 0.88, ior: 1.5,
      emission: 0, texture: 'stone', bumpStrength: 0.18, visible: true, locked: true,
    }),
    obj({
      name: '青釉色右墙', kind: 'cube', modelingTag: '基础网格',
      position: [5.2, 2.2, 0.2], rotation: [0, 0, 0], scale: [0.3, 7.0, 9.0],
      subdivision: 1, material: 'diffuse', color: '#3b7a75', roughness: 0.88, ior: 1.5,
      emission: 0, texture: 'stone', bumpStrength: 0.18, visible: true, locked: true,
    }),
    obj({
      name: '展馆顶棚', kind: 'cube', modelingTag: '基础网格',
      position: [0, 5.5, 0.2], rotation: [0, 0, 0], scale: [12.0, 0.3, 9.5],
      subdivision: 1, material: 'diffuse', color: '#ece7dd', roughness: 0.9, ior: 1.5,
      emission: 0, texture: 'none', bumpStrength: 0, visible: true, locked: true,
    }),
    obj({
      name: '顶部柔光面光源', kind: 'cube', modelingTag: '区域光源',
      position: [0, 5.28, -0.3], rotation: [0, 0, 0], scale: [4.4, 0.12, 2.8],
      subdivision: 1, material: 'emissive', color: '#fff3df', roughness: 0.2, ior: 1.5,
      emission: 7.5, texture: 'none', bumpStrength: 0, visible: true, locked: true,
    }),

    // 核心陈列展品（4 种几何建模方法齐聚一堂）
    obj({
      name: '镀金茶壶', kind: 'teapot', modelingTag: '双三次 Bézier 样条',
      position: [-2.15, -0.15, 0.15], rotation: [0, 34, 0], scale: [1.35, 1.35, 1.35],
      subdivision: 24, material: 'metal', color: '#dfb165', roughness: 0.10, ior: 1.5,
      emission: 0, texture: 'none', bumpStrength: 0, visible: true,
      spinSpeed: [0, 14, 0],
    }),
    obj({
      name: '折射水晶球', kind: 'sphere', modelingTag: '参数曲面',
      position: [0.10, -0.22, 0.70], rotation: [0, 0, 0], scale: [1.55, 1.55, 1.55],
      subdivision: 28, material: 'glass', color: '#eefaff', roughness: 0.015, ior: 1.52,
      emission: 0, texture: 'none', bumpStrength: 0, visible: true,
    }),
    obj({
      name: '明亮式钻石', kind: 'diamond', modelingTag: '多面体切面网格',
      position: [-0.25, -0.45, -1.35], rotation: [12, 22, 0], scale: [1.25, 1.25, 1.25],
      subdivision: 16, material: 'glass', color: '#d9f2ff', roughness: 0.01, ior: 2.15,
      emission: 0, texture: 'none', bumpStrength: 0, visible: true,
      spinSpeed: [0, 22, 0],
    }),
    obj({
      name: '分形水晶簇', kind: 'crystal', modelingTag: '分形晶体几何',
      position: [2.25, -0.22, 0.35], rotation: [0, -24, 0], scale: [1.50, 1.50, 1.50],
      subdivision: 16, material: 'glass', color: '#a8d8ff', roughness: 0.04, ior: 1.58,
      emission: 0, texture: 'none', bumpStrength: 0, visible: true,
    }),
    obj({
      name: '啮合齿轮组', kind: 'gearTrain', modelingTag: '精密机械网格',
      position: [2.35, 0.35, -1.65], rotation: [90, -20, 0], scale: [1.10, 1.10, 1.10],
      subdivision: 16, material: 'metal', color: '#c9a66b', roughness: 0.22, ior: 1.5,
      emission: 0, texture: 'none', bumpStrength: 0.12, visible: true,
      spinSpeed: [0, 0, 18],
    }),
    obj({
      name: '古典胡桃木花瓶', kind: 'vase', modelingTag: '样条旋转曲面',
      position: [-2.45, -0.22, -1.75], rotation: [0, 0, 0], scale: [1.40, 1.40, 1.40],
      subdivision: 24, material: 'diffuse', color: '#b57b4c', roughness: 0.36, ior: 1.5,
      emission: 0, texture: 'wood', bumpStrength: 0.28, visible: true,
    }),
  ];
}

/**
 * 2. 山与海 · 黄金时刻（Dedicated Sea Raymarching Shader）
 */
function buildSeaScene(): SceneObject[] {
  let n = 0;
  const obj = (o: Omit<SceneObject, 'id'>): SceneObject => ({ id: `sea_${++n}`, ...o });
  const peaks: Array<[string, number, number, number, number]> = [
    ['左岸岬角', -52, -26, 32, 30],
    ['海中孤岛', 26, -78, 14, 16],
    ['远岸主峰', -82, -185, 42, 52],
    ['连绵山脊', -28, -225, 28, 44],
    ['右岸群峰', 92, -180, 38, 48],
  ];
  return [
    obj({
      name: '物理海面（6阶波浪+焦散）', kind: 'plane', modelingTag: '解析隐式场 SDF',
      position: [0, 0, 0], rotation: [0, 0, 0], scale: [280, 1, 280],
      subdivision: 1, material: 'glass', color: '#1b4f5c', roughness: 0.075, ior: 1.333,
      emission: 0, texture: 'none', bumpStrength: 0, visible: true, locked: true, seaAnchor: 'water',
    }),
    ...peaks.map(([name, x, z, h, r]) => obj({
      name, kind: 'cube', modelingTag: '分形山脉 Ridged fBm',
      position: [x, 0, z], rotation: [0, 0, 0], scale: [r, h, r],
      subdivision: 1, material: 'diffuse', color: '#3b332a', roughness: 0.85, ior: 1.5,
      emission: 0, texture: 'stone', bumpStrength: 0.4, visible: true, locked: true, seaAnchor: 'mountain',
    })),
  ];
}

/**
 * 3. 星海漫游 · 太阳系（实时公转与自转 + 真实 ESO 银河）
 */
function buildSolarScene(): SceneObject[] {
  let n = 0;
  const obj = (o: Omit<SceneObject, 'id'>): SceneObject => ({ id: `sol_${++n}`, ...o });

  const sun = obj({
    name: '太阳', kind: 'sphere', modelingTag: '程序化对流发光体',
    position: [0, 0, 0], rotation: [0, 0, 0], scale: [4.8, 4.8, 4.8],
    subdivision: 44, material: 'emissive', color: '#ff9a2e', roughness: 0.5, ior: 1.5,
    emission: 5.5, texture: 'none', bumpStrength: 0, visible: true, locked: true,
    spinSpeed: [0, 8, 0],
  });

  const planet = (name: string, r: number, spd: number, ph: number, s: number, color: string) =>
    obj({
      name, kind: 'sphere', modelingTag: '参数球面 + 分形纹理',
      position: orbitPos([0, 0, 0], r, ph), rotation: [0, 0, 0], scale: [s, s, s],
      subdivision: 32, material: 'planet', color, roughness: 0.8, ior: 1.5,
      emission: 0, texture: 'none', bumpStrength: 0.25, visible: true, locked: true,
      orbit: { radius: r, speed: spd, phase: ph }, spinSpeed: [0, 22, 0],
    });

  const mercury = planet('水星', 4.4, 24, 22, 0.48, '#a89f91');
  const venus = planet('金星', 6.1, 18, 58, 0.76, '#e6c88e');
  const earth = planet('地球', 8.2, 14, 315, 0.88, '#3b73b8');
  const moon = obj({
    name: '月球', kind: 'sphere', modelingTag: '参数球面',
    position: orbitPos(earth.position, 1.35, 45), rotation: [0, 0, 0], scale: [0.26, 0.26, 0.26],
    subdivision: 20, material: 'planet', color: '#c4c6ca', roughness: 0.9, ior: 1.5,
    emission: 0, texture: 'none', bumpStrength: 0.3, visible: true, locked: true,
    orbit: { radius: 1.35, speed: 55, phase: 45, parentId: earth.id },
  });
  const mars = planet('火星', 10.2, 11, 118, 0.65, '#c45e3e');
  const jupiter = planet('木星', 14.0, 7.5, 20, 2.0, '#d4ab7c');
  const saturn = planet('土星', 18.0, 5.5, 248, 1.68, '#dfca98');
  const saturnRing = obj({
    name: '土星环', kind: 'ring', modelingTag: '参数环带',
    position: [...saturn.position] as Vec3, rotation: [18, 0, 12], scale: [1.7, 1.7, 1.7],
    subdivision: 48, material: 'planet', color: '#cbb682', roughness: 0.75, ior: 1.5,
    emission: 0, texture: 'none', bumpStrength: 0, visible: true, locked: true,
    orbit: { radius: 0, speed: 0, phase: 0, parentId: saturn.id },
  });
  const uranus = planet('天王星', 21.6, 4.2, 155, 1.15, '#8ccad6');
  const neptune = planet('海王星', 24.8, 3.2, 335, 1.08, '#537ac9');

  const rockSpecs: Array<[number, number, number, number, number]> = [
    [11.4, 35, 0.55, 0.66, 9.0],
    [11.9, 52, -0.40, 0.48, 8.2],
    [12.2, 18, 0.90, 0.44, 7.8],
    [11.6, 76, -0.65, 0.56, 8.5],
    [12.0, 142, -0.35, 0.52, 8.1],
    [11.8, 235, -0.50, 0.50, 8.7],
    [12.1, 285, 0.42, 0.58, 7.9],
    [16.2, 46, -1.10, 0.82, 5.8],
  ];
  const rocks = rockSpecs.map(([r, ph, y, s, spd], idx) => obj({
    name: `分形陨石 ${idx + 1}`, kind: 'asteroid', modelingTag: '分形位移网格',
    position: orbitPos([0, 0, 0], r, ph, y), rotation: [idx * 31, idx * 47, idx * 19],
    scale: [s, s, s], subdivision: 16, material: 'diffuse', color: '#7e7165',
    roughness: 0.92, ior: 1.5, emission: 0, texture: 'stone', bumpStrength: 0.45,
    visible: true, locked: true,
    orbit: { radius: r, speed: spd, phase: ph, yOffset: y }, spinSpeed: [12, 18, 8],
  }));

  return [sun, mercury, venus, earth, moon, mars, jupiter, saturn, saturnRing, uranus, neptune, ...rocks];
}

/**
 * 4. 曲面雕塑 · 实验几何（经典四大几何体接地展示 + 透视/正交对比）
 */
function buildSculptureScene(): SceneObject[] {
  return [];
}

export const PRESETS: Record<SceneMode, PresetDefinition> = {
  gallery: {
    id: 'gallery',
    label: '流光展馆',
    subtitle: '室内光追场景',
    camera: {
      position: [0.0, 1.55, 8.8],
      target: [0.0, 0.35, -0.4],
      fov: 50,
      projection: 'perspective',
      orthoHalfHeight: 3.4,
    },
    render: {
      maxBounces: 6,
      aperture: 0.0,
      focusDist: 8.6,
      fogDensity: 0.005,
      exposure: 1.42,
      bloom: 0.28,
      dynamicScale: true,
      style: 'realistic',
    },
    light: {
      sunAzimuth: 32,
      sunElevation: 48,
      sunIntensity: 1.2,
      envIntensity: 0.45,
      areaIntensity: 1.0,
    },
    build: buildGalleryScene,
  },
  sea: {
    id: 'sea',
    label: '山与海',
    subtitle: '地形与海面',
    camera: {
      position: [0.5, 4.8, 14.0],
      target: [0.0, 3.6, -32.0],
      fov: 50,
      projection: 'perspective',
      orthoHalfHeight: 8.0,
    },
    render: {
      maxBounces: 4,
      aperture: 0.0,
      focusDist: 16.0,
      fogDensity: 0.014,
      exposure: 1.08,
      bloom: 0.22,
      dynamicScale: true,
      style: 'realistic',
    },
    light: {
      sunAzimuth: 8,
      sunElevation: 6,
      sunIntensity: 2.5,
      envIntensity: 1.0,
      areaIntensity: 1.0,
    },
    build: buildSeaScene,
  },
  solar: {
    id: 'solar',
    label: '太阳系',
    subtitle: '行星轨道演示',
    camera: {
      position: [18.5, 6.2, 19.5],
      target: [0.0, 0.0, 0.0],
      fov: 48,
      projection: 'perspective',
      orthoHalfHeight: 14.0,
    },
    render: {
      maxBounces: 4,
      aperture: 0.0,
      focusDist: 26.0,
      fogDensity: 0.0,
      exposure: 1.10,
      bloom: 0.42,
      dynamicScale: true,
      style: 'realistic',
    },
    light: {
      sunAzimuth: 30,
      sunElevation: 35,
      sunIntensity: 2.4,
      envIntensity: 0.9,
      areaIntensity: 1.0,
    },
    build: buildSolarScene,
  },
  sculpture: {
    id: 'sculpture',
    label: '实验几何',
    subtitle: '空白几何画布',
    camera: {
      position: [0.0, 1.85, 11.8],
      target: [0.0, -0.05, 0.0],
      fov: 48,
      projection: 'perspective',
      orthoHalfHeight: 4.8,
    },
    render: {
      maxBounces: 5,
      aperture: 0.0,
      focusDist: 11.8,
      fogDensity: 0.0,
      exposure: 1.05,
      bloom: 0.16,
      dynamicScale: true,
      style: 'realistic',
    },
    light: {
      sunAzimuth: 38,
      sunElevation: 56,
      sunIntensity: 2.2,
      envIntensity: 1.0,
      areaIntensity: 1.0,
    },
    build: buildSculptureScene,
  },
};
