/*
 * commands.js
 * 唯一的动作来源：所有键盘、顶栏、面板之外的动作都通过命令注册表执行。
 * 渲染设置存于 UI.store；场景动作委托给 App 暴露的 window.RT_APP 桥接。
 */

// 渲染设置与视图状态默认值（App 启动后会用 localStorage 覆盖）
var RT_DEFAULTS = {
  resolution: '640x480',
  maxDepth: 5,
  aa: 4,
  energy: 0.01,
  bvh: true,
  gpu: false,
  accumFrames: 1,
  renderTier: 2,
  lightColor: '#ffffff',
  lightIntensity: 3,
  lightDirX: 0.5,
  lightDirY: 1,
  lightDirZ: 0.3,
  ambientColor: '#404060',
  ambientIntensity: 0.3,
  objects: [],
  selectedId: null,
  objectCount: 0,
  triangleCount: 0,
  subdivision: 1,
  renderMode: '就绪'
};

UI.store.patch(RT_DEFAULTS);

function rt() { return window.RT_APP; }

// ---------------------------------------------------------------- 01 场景

[
  ['scene.add.sphere', '添加球体', 'sphere', '1'],
  ['scene.add.cube', '添加立方体', 'cube', '2'],
  ['scene.add.plane', '添加平面', 'plane', '3'],
  ['scene.add.cylinder', '添加圆柱', 'cylinder', '4'],
  ['scene.add.capsule', '添加胶囊体', 'capsule', '5'],
  ['scene.add.planet', '添加行星', 'planet', '6'],
  ['scene.add.ring', '添加行星环', 'ring', '7'],
  ['scene.add.terrain', '添加地形', 'terrain', '8'],
  ['scene.add.teapot', '添加茶壶', 'teapot', 'Shift+1'],
  ['scene.add.hat', '添加墨西哥帽', 'hat', 'Shift+2'],
  ['scene.add.torusKnot', '添加环面纽结', 'torusKnot', 'Shift+3'],
  ['scene.add.gearTrain', '添加齿轮组', 'gearTrain', 'Shift+4']
].forEach(function (entry) {
  UI.registerCommand({
    id: entry[0], group: '01 场景', label: entry[1], keys: entry[3] ? [entry[3]] : [],
    run: function () { if (rt()) rt().addObject(entry[2]); },
    detail: function () { return entry[1]; }
  });
});

UI.registerCommand({
  id: 'scene.remove', group: '01 场景', label: '删除选中物体', keys: ['Delete'],
  run: function () { if (rt()) rt().removeSelected(); },
  detail: function () { return '删除选中物体'; }
});

[
  ['scene.preset.solar', '加载太阳系预设', 'solar'],
  ['scene.preset.sea', '加载山与海预设', 'sea'],
  ['scene.preset.exp2', '加载实验二物体预设', 'exp2'],
  ['scene.preset.clear', '清空场景', 'clear']
].forEach(function (entry) {
  UI.registerCommand({
    id: entry[0], group: '01 场景', label: entry[1], keys: [],
    run: function () { if (rt()) rt().loadPreset(entry[2]); },
    detail: function () { return entry[1]; }
  });
});

[
  ['scene.gizmo.translate', 'Gizmo 移动', 'translate'],
  ['scene.gizmo.rotate', 'Gizmo 旋转', 'rotate'],
  ['scene.gizmo.scale', 'Gizmo 缩放', 'scale']
].forEach(function (entry) {
  UI.registerCommand({
    id: entry[0], group: '01 场景', label: entry[1], keys: [],
    run: function () { if (rt()) rt().setGizmoMode(entry[2]); },
    detail: function () { return entry[1]; }
  });
});

// ---------------------------------------------------------------- 02 材质

[
  ['material.diffuse', '漫反射', 'diffuse'],
  ['material.specular', '镜面反射', 'specular'],
  ['material.transparent', '透明折射', 'transparent'],
  ['material.emissive', '自发光', 'emissive'],
  ['material.planet', '行星起伏', 'planet'],
  ['material.sea', '海面', 'sea']
].forEach(function (entry) {
  UI.registerCommand({
    id: entry[0], group: '02 材质', label: entry[1], keys: [],
    run: function () { if (rt()) rt().setMaterial(entry[2]); },
    detail: function () { return '材质 ' + entry[1]; }
  });
});

// ---------------------------------------------------------------- 04 渲染

UI.registerCommand({
  id: 'render.start', group: '04 渲染', label: '开始渲染', keys: ['R'],
  run: function () { if (rt()) rt().render(); },
  detail: function () { return '开始渲染'; }
});

UI.registerCommand({
  id: 'render.tier', group: '04 渲染', label: '渲染模式', keys: [],
  run: function (s) { s.set('renderTier', (Number(s.get('renderTier')) + 1) % 3); },
  detail: function (s) { return ['光线投射', 'Whitted', '路径追踪'][Number(s.get('renderTier')) % 3]; }
});

UI.registerCommand({
  id: 'render.gpu', group: '04 渲染', label: 'GPU 加速', keys: [],
  run: function (s) { s.set('gpu', !s.get('gpu')); },
  detail: function (s) { return 'GPU 加速 ' + (s.get('gpu') ? '开' : '关'); }
});

UI.registerCommand({
  id: 'render.bvh', group: '04 渲染', label: '启用 BVH', keys: [],
  run: function (s) { s.set('bvh', !s.get('bvh')); },
  detail: function (s) { return 'BVH ' + (s.get('bvh') ? '开' : '关'); }
});

// ---------------------------------------------------------------- 03 视图

UI.registerCommand({
  id: 'view.focus', group: '03 视图', label: '沉浸模式', keys: ['F'],
  run: function () { UI.toggleFocus(); },
  detail: function () { return UI.getLayout().focus ? '沉浸 开' : '沉浸 关'; }
});

UI.registerCommand({
  id: 'view.left', group: '03 视图', label: '收起 / 展开层级', keys: ['L'],
  run: function () { if (window.__RT_UI) window.__RT_UI.toggleLeft(); },
  detail: function () { return '收起 / 展开层级'; }
});

UI.registerCommand({
  id: 'view.settings', group: '03 视图', label: '收起 / 展开设置面板', keys: [],
  run: function () { if (window.__RT_UI) window.__RT_UI.toggleRight(); },
  detail: function () { return '设置面板'; }
});

// ---------------------------------------------------------------- 05 相机

[
  ['camera.solar-panorama', '太阳系全景', 'solar-panorama', '9'],
  ['camera.solar-closeup', '太阳特写', 'solar-closeup', '0'],
  ['camera.sea-cinematic', '海景电影机位', 'sea-cinematic', '['],
  ['camera.free', '自由相机', 'free', ']']
].forEach(function (entry) {
  UI.registerCommand({
    id: entry[0], group: '05 相机', label: entry[1], keys: [entry[3]],
    run: function () { if (rt()) rt().setCameraView(entry[2]); },
    detail: function () { return entry[1]; }
  });
});

// ---------------------------------------------------------------- 06 系统

UI.registerCommand({
  id: 'ui.commandIndex', group: '06 系统', label: '命令索引', keys: ['Ctrl+K', '/'],
  closeLayer: false,
  run: function () { UI.openCommandIndex(); },
  detail: function () { return '命令索引'; }
});

UI.registerCommand({
  id: 'ui.help', group: '06 系统', label: '快捷键', keys: ['?'],
  closeLayer: false,
  run: function () { UI.openKeyLedger(); },
  detail: function () { return '快捷键'; }
});
