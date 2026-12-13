# RayTracer Web

> 基于浏览器的路径追踪渲染器 — 使用 WebGPU Compute Shader 在浏览器中实时渲染全局光照

**在线体验**: [lunchinm.github.io/RayTracer](https://lunchinm.github.io/RayTracer/)

---

## 项目概述

一个纯前端的光线追踪/路径追踪渲染器，用户可以通过 Web UI 创建 3D 场景、设置材质与光照，一键启动渲染并查看结果。支持 CPU（TypeScript）与 GPU（WebGPU + WGSL Compute Shader）两种渲染管线，集成 SAH-BVH 加速结构。

### 技术栈

| 模块 | 技术 | 
|------|------|
| 构建工具 | Vite 6 + TypeScript 5.7 |
| 3D 预览视口 | Three.js 0.170 |
| CPU 渲染 | 纯 TypeScript（渐进式 + 分块） |
| GPU 渲染 | WebGPU API + WGSL Compute Shader |
| BVH 加速 | SAH-BVH（最长轴分割） |
| 材质系统 | Diffuse / Specular / Transparent（Fresnel + Beer-Lambert） |
| 部署 | GitHub Pages |

---

## 功能特性

### 场景编辑器
- **5 种预设几何体**: 球体、立方体、平面（地面）、圆柱、胶囊体
- **3D 预览**: Three.js 实时渲染，OrbitControls 旋转/缩放/平移
- **Gizmo 变换**: 拖拽平移/旋转/缩放，或输入框精确修改 Position/Rotation/Scale
- **场景层级面板**: 列表管理物体，支持选中、添加、删除、重命名
- **材质系统**: 3 种材质（漫反射/镜面/透明），可拖拽到物体上实时切换
- **颜色选择器**: 快速改色，Three.js 预览即时同步

### 路径追踪核心
- **完整光照方程**: `I = I_local + ks·I_reflect + kt·I_refract`
- **Möller-Trumbore** 三角形求交 + 球体解析解 + AABB Slab 方法
- **BVH 加速**: SAH-BVH，可切换暴力/加速模式对比
- **CPU & GPU**: TypeScript 逐像素 + WebGPU 并行 Compute Shader
- **反射/折射**: 递归弹射，折射 Snell 定律 + 全反射
- **Fresnel 效应**: Schlick 近似（透明材质侧面更反射）
- **Beer-Lambert 吸收**: 透明介质内部光程衰减
- **阴影**: Shadow Ray 直接光照采样
- **反走样**: 超采样（1x/2x/4x/8x）

### 渲染设置
- 输出分辨率（9 档：320×240 ~ 2560×1600）
- 最大弹射深度 / AA 采样数 / 终止能量阈值
- 方向光颜色+亮度+方向 / 环境光颜色+强度
- BVH 开关 / GPU 开关
- 渐进式渲染 + 实时进度 + 日志面板
- 保存 PNG / 导出日志

### 持久化
- 场景物体 + 渲染参数 localStorage 持久化
- 刷新页面保留工作进度

---

## 快速开始

```bash
# 安装依赖
npm install

# 启动开发服务器
npm run dev

# 构建生产版本
npm run build

# 预览生产版本
npm run preview
```

### 操作说明

| 操作 | 快捷键 |
|------|--------|
| 开始渲染 | `R` |
| 删除选中物体 | `Delete` / `Backspace` |
| 左键拖拽 | 平移 |
| 右键拖拽 | 旋转视角 |
| 滚轮 | 缩放 |
| 保存图片 | 点击渲染完成后「保存图片」按钮 |

### 浏览器兼容性

- **GPU 渲染**: Chrome / Edge（需 WebGPU 支持）
- **CPU 渲染**: 所有现代浏览器
- GPU 不可用时自动回退 CPU

---

## 架构

```
RayTracer/
├── index.html              # 入口页面
├── package.json
├── vite.config.ts
├── public/
├── src/
│   ├── main.ts             # 应用入口
│   ├── App.ts              # 主应用逻辑 / UI
│   ├── components/
│   │   ├── SceneEditor.ts  # 左栏：场景编辑器
│   │   ├── RenderPanel.ts  # 右栏：渲染设置与结果
│   │   └── Toolbar.ts      # 顶部工具栏
│   ├── raytracer/
│   │   ├── RayTracer.ts    # CPU 光追引擎
│   │   ├── GPURayTracer.ts # WebGPU + WGSL 引擎
│   │   ├── BVH.ts          # SAH-BVH 加速结构
│   │   ├── Geometry.ts     # 几何体生成与求交
│   │   ├── Material.ts     # 材质定义
│   │   └── Camera.ts       # 相机模型
│   ├── scene/
│   │   ├── Scene.ts        # 场景管理
│   │   └── GameObject.ts   # 场景物体
│   ├── shaders/
│   │   └── raytracer.wgsl  # WGSL Compute Shader
│   └── utils/
│       └── Logger.ts       # 日志工具
└── dist/                   # 构建输出
```

---

## 性能参考

| 指标 | 渲染 1 | 渲染 2 | 渲染 3 |
|------|--------|--------|--------|
| 分辨率 | 320×240 | 640×480 | 1280×720 |
| 渲染耗时 | 1.87s | 3.40s | 40.86s |
| BVH 构建 | — | 5ms / 253 节点 | — |
| 三角形数 | 2 | 10 | 3758 |
| GPU | NVIDIA Lovelace | NVIDIA Lovelace | NVIDIA Lovelace |

---

## 部署

项目通过 GitHub Actions 自动部署到 GitHub Pages：

- 推送到 `main` 分支 → 自动构建 → 部署到 `gh-pages` 分支
- 访问: https://lunchinm.github.io/RayTracer/

---

## 注意事项

- WebGPU 目前仅 Chrome/Edge 稳定支持，Safari 实验性支持
- 高分辨率 + 高 AA 采样 + 大场景 GPU 渲染可能触发 TDR（已内置自适应分块与工作量预警）
- 后续可扩展：OBJ 模型导入、WASM 加速（C++ 核心 → WASM，预期 5-10x 提速）

---

_虚拟现实与图形生成技术 实验项目 · 2026_
