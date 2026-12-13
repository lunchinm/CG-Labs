# WebGL 2.0 光线投射与光线跟踪示例

本目录包含 5 个可独立运行的浏览器示例。每个示例都在片元着色器中为屏幕像素生成相机光线，通过求交和光照计算绘制场景。RayCasting 系列用主光线确定可见表面，再用阴影光线检查遮挡。Whitted 系列还会计算镜面反射和玻璃折射。

## 运行方法

在项目根目录启动本地 HTTP 服务器。以下命令需要 Python 3。

```powershell
python -m http.server 8000
```

用支持 WebGL 2.0 的浏览器访问 [本地目录页](http://localhost:8000/)，选择对应的示例目录，或直接打开下表的页面。示例无需安装项目依赖或执行构建。

| 程序 | 实现内容 | 操作 | 本地页面 |
| --- | --- | --- | --- |
| `RayCasting` | 基础光线投射。渲染一个浅色球体和棋盘地面，展示点光源旋转产生的动态阴影。 | 固定视角 | [打开页面](http://localhost:8000/RayCasting/) |
| `RayCasting-AddTexture` | 在球体上贴图，并加入轨道相机。保留棋盘地面和旋转点光源。 | 左键拖拽旋转，滚轮拉近或拉远 | [打开页面](http://localhost:8000/RayCasting-AddTexture/) |
| `Whitted Style RT` | 渲染镜面球、玻璃球和纯色地面，展示反射、折射，以及不透明和透明材质的投影。 | 固定视角、固定光源 | [打开页面](http://localhost:8000/Whitted%20Style%20RT/) |
| `Whitted Style RT-texture` | 在 Whitted 基础场景中为地面加入由着色器生成的棋盘格。 | 固定视角、固定光源 | [打开页面](http://localhost:8000/Whitted%20Style%20RT-texture/) |
| `Whitted Style RT-texute-lightmove` | 加入旋转点光源，调整两球的位置，并使用有限大小的棋盘平面，展示移动的阴影和高光。 | 固定视角，光源自动旋转 | [打开页面](http://localhost:8000/Whitted%20Style%20RT-texute-lightmove/) |

## 各程序的实现

### 1. RayCasting

片元着色器对每个像素求相机光线与球体、无限水平面的最近交点。球体位于原点，半径为 2，地面位于 `y = -4`。JavaScript 生成棋盘纹理，着色器使用地面交点的 `x`、`z` 坐标重复采样。点光源绕 Y 轴旋转，着色器从交点向光源发射阴影光线，并结合环境光、漫反射和 Blinn–Phong 高光计算像素颜色。相机固定在 `(0, 0, 10)`。

源码见 [RayCasting/main.js](RayCasting/main.js)。

### 2. RayCasting-AddTexture

沿用基础版的球体、棋盘地面和动态阴影。页面加载 `container.png`，着色器把球面法线换算成球面 UV，再采样图片作为球体的表面颜色。左键拖拽让相机绕原点旋转，滚轮调节观察距离，范围为 4 到 25 个场景单位。

源码见 [RayCasting-AddTexture/main.js](RayCasting-AddTexture/main.js)。

### 3. Whitted Style RT

左侧是镜面球，右侧是透明玻璃球，浅灰色地面位于 `y = 0`。固定点光源照亮场景，镜面球产生硬阴影，玻璃球的投影保留部分直射光。着色器用显式栈处理反射和折射分支，主光线深度为 0，上限为 4。

场景和算法见 [Whitted Style RT/index.html](Whitted%20Style%20RT/index.html)。

### 4. Whitted Style RT-texute-lightmove

保留镜面球、玻璃球和程序生成的棋盘格，将地面改为位于 `y = 0` 的 `20 × 20` 有限平面，并为平面增加单独的求交与边界判断。点光源随时间绕 Y 轴旋转，两球的投影和表面高光随光源移动。目录名沿用原有的 `texute` 拼写。

场景和算法见 [Whitted Style RT-texute-lightmove/index.html](Whitted%20Style%20RT-texute-lightmove/index.html)。

## 文件说明

- 每个子目录的入口都是 `index.html`。对应的 `main.js` 负责初始化 WebGL、编译和链接着色器，以及更新画布和渲染帧。
- 两个 RayCasting 示例把 GLSL 写在 `main.js` 中。贴图版的 `container.png` 是球体纹理文件。
- 三个 Whitted 示例运行时使用 `index.html` 中内嵌的 GLSL。基础版用 `python build.py` 从 `main.js`、`shader.vert` 和 `shader.frag` 生成对应的内嵌代码。另外两个版本可在各自的 `index.html` 中调整运行时的着色器。
