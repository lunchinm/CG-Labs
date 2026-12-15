# Lumina 3D — 实时交互式 WebGL2 物理渲染与全局光照引擎

《计算机图形学》期末大作业（可实时交互的 3D 场景渲染）独立交付工程。零第三方 3D 引擎依赖（无 Three.js、无 CDN 外链），基于原生 **WebGL2 (GLSL ES 3.00)** 与 **TypeScript** 从零实现，前端工作台严格遵循 `docs/design.md` 与 Lakeside Archive V2 纸墨美学规范。

## 核心特性

- **四类几何建模范式**：双三次 Bézier 样条曲面（茶壶）与样条旋转曲面（花瓶、高脚酒杯）；参数与精密机械网格（环面纽结、墨西哥帽、16 瓣明亮式切工钻石、啮合齿轮组、罗马石柱）；分形几何（六棱分形水晶簇、分形陨石带、Ridged fBm 山脉）；解析隐式场（6 阶物理海浪与连续大陆架海底）。
- **原生 WebGL2 双着色器并行管线**：
  - `src/shaders/pathtrace.frag`：8-Bin SAH-BVH GPU 浮点纹理遍历、多跳蒙特卡洛全局光照（GI + 侧墙色溢 + 俄罗斯轮盘赌）、区域面光源 NEE 软阴影、GGX 金属、斯涅耳折射与比尔–朗伯吸收玻璃、3D 程序化纹理与凹凸贴图、体积雾化、薄透镜散景景深、透视/正交双投影。
  - `src/shaders/sea.frag`：瑞利/米氏/臭氧物理大气散射、双瓣 Henyey-Greenstein 体积云、6 阶动态海浪、水下折射与海底砂纹焦散、有机海岸白沫。
  - `src/shaders/display.frag`：HDR 物理辉光、曝光控制、ACES 电影色调映射与 sRGB 伽马校正。
- **反走样与帧率优化**：`RGBA16F` Ping-Pong 帧缓冲 + R2 低差异序列时间反走样；交互拖拽与动画期间自动启用 `0.55×` 动态分辨率缩放，松手后自动恢复全分辨率渐进收敛。
- **四大主题预设**：流光展馆（默认 GI 展馆）、山与海、太阳系（ESO 2K 真实银河 + 实时公转）、实验几何（三点柔光棚 + 透视/正交对比）。

## 快速运行

### 方式一：直接运行已打包的独立静态版本（无需安装依赖）

项目已附带构建完成的 `dist/` 目录，使用任意本地 HTTP 静态服务器即可立即体验：

```bash
# Python 3 方式
python3 -m http.server 8080 --directory dist
# 浏览器打开 http://localhost:8080
```

### 方式二：开发模式与重新构建

```bash
npm install
npm run dev      # 启动本地开发服务器
npm run build    # TypeScript 类型检查 + Vite 生产构建
npm run preview  # 预览生产构建产物
```

### 自动化冷启动端到端验证

```bash
node scripts/e2e.mjs --cold                # 默认调用真机 GPU
E2E_SOFTWARE=1 node scripts/e2e.mjs --cold # 无 GPU 环境下启用 SwiftShader 验证
```

## 目录结构（提交物与工作产物分离）

- `src/`：全部核心源码（`geometry/` 几何建模、`scene/` 场景图与预设、`engine/` SAH-BVH 与 WebGL2 引擎、`shaders/` GLSL 着色器、`ui/` 纸墨工作台样式与本地开源字体）
- `public/`：静态资源（ESO 2K 真实银河全景贴图）
- `dist/`：独立跨平台静态部署包（总 JS 体积约 101 KB）
- `docs/`：UI 规范 `design.md` 与全部实机高清截图、架构图、场景图
- `scripts/e2e.mjs`：零依赖冷启动端到端质量验证脚本
