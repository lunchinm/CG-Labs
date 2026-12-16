# 计算机图形学实验作业

四川大学 计算机图形学课程实验集合：三个实验与期末大作业各自独立运行，共用一套界面系统（`ui-system/`）与一套设计图纸。

## 在线体验

已通过 GitHub Pages 部署：**https://lunchinm.github.io/CG-Labs/**

| 编号 | 实验 | 页面 |
| --- | --- | --- |
| 01 | 交互式图形程序（Canvas 2D · 事件与动画） | `实验/1/1/hw1.html` |
| 02 | 三维场景建模与漫游（WebGL · MVP 变换与相机） | `实验/2/2/3d-wandering.html` |
| 03 | 光栅化场景渲染着色（WebGL2 · 冯氏着色与阴影） | `实验/3/3/Phongshading.html` |
| 04 | 期末大作业 · Lumina 3D（WebGL2 光线追踪） | `实验/final/Lumina3D/dist/index.html` |

## 界面与视觉

三个界面共用同一套外壳：顶栏（品牌、键位提示、动作）、视口（画布、角落 gizmo、徽标）、参数面板（编号抽屉组）、状态账本（底栏读数）、边轨与浮层（命令索引、快捷键）。

- 设计规范：`ui-system/design.md`，纸底墨字 + 旧金强调 + 衬线标题 + 页边注。
- 组件与交互：`ui-system/system.js` 提供 store、命令注册表、面板构建、布局与浮层；视觉 token 与组件形态在 `ui-system/base.css` + `system.css`。
- 设计图纸：每个界面一份 1:1 线稿——`设计线稿.html`（主界面）、`实验/1/设计线稿.html`、`实验/2/设计线稿.html`、`实验/3/设计线稿.html`、`实验/final/设计线稿.html`（期末 · Lumina 3D）。
- 字体全部本地打包（Spectral / IBM Plex Sans / Iosevka / Noto Serif SC / 霞鹜文楷），不引用 CDN。

## 项目结构

```
计算机图形学/
├── index.html                  # 站点入口：四次实验的索引页
├── 设计线稿.html                # 主界面图纸
├── tools/
│   ├── shots-hw12.py           # 重出实验一 / 二的报告截图（Playwright）
│   └── pack-hw3.py             # 打包实验三的提交 zip（源码 + 报告 + 截图）
├── ui-system/                  # 界面系统：规范、token、组件、检查脚本、字体
│   ├── design.md               # 设计规范（token / 组件 / 交互 / 去 AI 味 / 代码规范 / 图纸层）
│   ├── system.css              # 定稿皮肤（@import base.css + token 覆盖）
│   ├── base.css                # 结构、布局、组件骨架、字体、动效 token
│   ├── system.js               # store、命令与组件注册表、面板构建、绑定
│   ├── sheet.css               # 图纸层：图框、裁切标记、图签
│   ├── preview.html            # 组件预览与三态演示
│   ├── scripts/check.ps1       # 禁词与禁用写法检查
│   └── fonts/                  # 本地 woff2 子集与 OFL 授权
├── 实验/
│   ├── 1/
│   │   ├── 1/                  # 实验一成品：hw1.html / hw1.js / commands.js / ui.js / page.css / shaders/
│   │   ├── 设计线稿.html
│   │   └── HW1_todo/           # 作业要求与模板
│   ├── 2/
│   │   ├── 2/                  # 实验二成品：3d-wandering.html / 3d-wandering.js / models-data.js / ui.js / page.css
│   │   ├── 设计线稿.html
│   │   └── HW2_todo/
│   ├── 3/
│   │   ├── 3/                  # 实验三成品：Phongshading.html / Phongshading.js / shaders/ / skybox/ / tools/ / screenshots/
│   │   ├── 设计线稿.html
│   │   └── HW3_todo/
│   └── final/                  # 期末大作业：Lumina 3D（WebGL2 光线追踪）
│       ├── Lumina3D/           # 源码 src/ + 预构建 dist/ + 课程报告
│       └── 设计线稿.html
└── 课件/                        # 课程课件
```

## 本地运行

WebGL 着色器与模型数据通过 XHR 加载，必须走 HTTP 服务（不能双击打开 `file://`）：

```bash
# 在仓库根目录
python -m http.server 8000
```

然后访问 `http://localhost:8000/`。三个页面都只需要支持 WebGL / WebGL2 的浏览器，无构建步骤、无运行时依赖。

## 检查

```powershell
node --check ui-system\system.js
powershell -ExecutionPolicy Bypass -File ui-system\scripts\check.ps1
```

`check.ps1` 覆盖 `ui-system/`、三个实验的页面与脚本、以及五张设计线稿，检查系统字体栈、渐变、毛玻璃、外阴影、胶囊圆角、`innerHTML`、`eval`、`setInterval`、`console.log` 与硬编码时长。