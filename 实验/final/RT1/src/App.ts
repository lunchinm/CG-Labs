import { Scene } from './scene/Scene';
import { GameObjectData } from './scene/GameObject';
import { createLogger, AppLogger, Logger } from './utils/Logger';
import { SceneEditor } from './components/SceneEditor';
import { RayTracer } from './raytracer/RayTracer';
import { GPURayTracer } from './raytracer/GPURayTracer';
import { GalaxySky } from './raytracer/GalaxySky';
import { RayCamera } from './raytracer/Camera';
import { Vec3, Color } from './raytracer/Geometry';
import { buildSceneData, SceneData } from './raytracer/SceneBuilder';
import { PRESETS } from './presets';

const SCENE_STORAGE_KEY = 'raytracer_scene';
const SETTINGS_STORAGE_KEY = 'raytracer_settings';

const SETTINGS_KEYS = [
  'resolution', 'maxDepth', 'aa', 'energy', 'bvh', 'gpu', 'accumFrames', 'renderTier',
  'lightColor', 'lightIntensity', 'lightDirX', 'lightDirY', 'lightDirZ',
  'ambientColor', 'ambientIntensity',
];

const LIGHT_DIR_KEYS = ['lightDirX', 'lightDirY', 'lightDirZ'];

interface SeaMountain {
  x: number; z: number; height: number; radius: number;
}

interface RTOptions {
  camera: RayCamera; width: number; height: number;
  aaSamples: number; maxDepth: number; energyThreshold: number;
  bgColor: Color; lightDir: Vec3;
  lightColor: Color; lightIntensity: number;
  ambientColor: Color; ambientIntensity: number;
  renderTier: number;
  skyMode: number;
  /** 山与海 raymarch 参数：海面高度 + 山峰锚点 */
  seaY: number;
  seaMountains: SeaMountain[];
}

export class App {
  private scene!: Scene;
  private sceneEditor!: SceneEditor;
  private logger!: AppLogger;
  private rayTracer!: RayTracer;
  private gpuTracer!: GPURayTracer;
  private galaxySky = new GalaxySky();
  private renderCancelled = false;
  private store = window.UI.store;

  init(): void {
    this.scene = new Scene();
    this.rayTracer = new RayTracer();
    this.gpuTracer = new GPURayTracer();

    this.setupSceneEditor();
    this.bindLog();
    this.setupResultButtons();

    this.scene.onChange(() => this.onSceneChanged());

    this.restoreSettings();
    this.restoreScene();

    if (!GPURayTracer.isSupported()) {
      this.store.set('gpu', false);
      this.logger.warn('浏览器不支持 WebGL2，GPU 加速已禁用');
    }

    // 预加载银河背景：CPU 采样表 + GPU 纹理（skyMode=0 太空场景）
    this.galaxySky.load('/textures/milkyway_gen_2k.png', 512).then(() => {
      this.logger.info('银河背景采样表就绪 (CPU)');
    }).catch(() => {
      this.logger.warn('银河背景加载失败，回退程序化星空');
    });
    this.gpuTracer.loadSkyTexture('/textures/milkyway_gen_2k.png').then(() => {
      this.logger.info('银河背景纹理就绪 (GPU)');
    }).catch(() => {
      this.logger.warn('GPU 银河纹理加载失败，回退程序化星空');
    });

    this.store.subscribe((_state, changed) => this.onStoreChanged(changed));

    Logger.init();
    this.logger.info('RayTracer Web 初始化完成');
    this.setStatus('就绪 - 请添加物体');
  }

  /* ==================== 视口与日志 ==================== */

  private setupSceneEditor(): void {
    const container = document.getElementById('viewport-container')!;
    const canvas = document.getElementById('viewport') as HTMLCanvasElement;
    this.sceneEditor = new SceneEditor(container, canvas, this.scene);
  }

  private bindLog(): void {
    const elLog = document.getElementById('log-content')!;
    this.logger = createLogger(elLog);
  }

  private setupResultButtons(): void {
    const saveBtn = document.getElementById('btn-save-image');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        const resultCanvas = document.getElementById('result-canvas') as HTMLCanvasElement;
        const link = document.createElement('a');
        link.download = `raytrace_${resultCanvas.width}x${resultCanvas.height}.png`;
        link.href = resultCanvas.toDataURL('image/png');
        link.click();
      });
    }
  }

  /* ==================== 设置持久化 ==================== */

  private restoreSettings(): void {
    const defaults = {
      resolution: '640x480', maxDepth: 5, aa: 4, energy: 0.01,
      bvh: true, gpu: false, accumFrames: 1, renderTier: 2,
      lightColor: '#ffffff', lightIntensity: 3,
      lightDirX: 0.5, lightDirY: 1, lightDirZ: 0.3,
      ambientColor: '#404060', ambientIntensity: 0.3,
    };
    let saved: Record<string, unknown> = {};
    try {
      saved = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
    } catch { /* 忽略损坏数据 */ }
    this.store.patch({ ...defaults, ...saved });
    this.applyLightDirection();
  }

  private persistSettings(): void {
    const data = {
      resolution: String(this.store.get('resolution')),
      maxDepth: Number(this.store.get('maxDepth')),
      aa: Number(this.store.get('aa')),
      energy: Number(this.store.get('energy')),
      bvh: !!this.store.get('bvh'),
      gpu: !!this.store.get('gpu'),
      accumFrames: Number(this.store.get('accumFrames')),
      renderTier: Number(this.store.get('renderTier')),
      lightColor: String(this.store.get('lightColor')),
      lightIntensity: Number(this.store.get('lightIntensity')),
      lightDirX: Number(this.store.get('lightDirX')),
      lightDirY: Number(this.store.get('lightDirY')),
      lightDirZ: Number(this.store.get('lightDirZ')),
      ambientColor: String(this.store.get('ambientColor')),
      ambientIntensity: Number(this.store.get('ambientIntensity')),
    };
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(data));
    } catch { /* 存储满或不可用 */ }
  }

  private applyLightDirection(): void {
    const ldx = Number(this.store.get('lightDirX'));
    const ldy = Number(this.store.get('lightDirY'));
    const ldz = Number(this.store.get('lightDirZ'));
    this.sceneEditor.setLightDirection(ldx, ldy, ldz);
    this.sceneEditor.setSeaSun(ldx, ldy, ldz);
  }

  private onStoreChanged(changed: Record<string, unknown>): void {
    const keys = Object.keys(changed || {});
    if (keys.some(k => SETTINGS_KEYS.includes(k))) {
      this.persistSettings();
    }
    if (keys.some(k => LIGHT_DIR_KEYS.includes(k))) {
      this.applyLightDirection();
    }
  }

  /* ==================== 场景同步与持久化 ==================== */

  private onSceneChanged(): void {
    this.syncSceneToStore();
    this.saveScene();
  }

  private syncSceneToStore(): void {
    this.store.batch(() => {
      this.store.set('objects', this.scene.objects.map(o => ({ ...o })));
      this.store.set('selectedId', this.scene.selectedId);
      this.store.set('objectCount', this.scene.objects.length);
    });
  }

  private saveScene(): void {
    try {
      const data = { objects: this.scene.objects, idCounter: this.scene.idCounter };
      localStorage.setItem(SCENE_STORAGE_KEY, JSON.stringify(data));
    } catch { /* 存储满或不可用 */ }
  }

  private restoreScene(): void {
    try {
      const raw = localStorage.getItem(SCENE_STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (data && Array.isArray(data.objects) && typeof data.idCounter === 'number') {
        const defaultSub: Record<GameObjectData['type'], number> = {
          sphere: 32, cube: 1, plane: 1, cylinder: 24, capsule: 16,
          planet: 32, ring: 48, terrain: 48,
          teapot: 8, hat: 24, torusKnot: 1, gearTrain: 1,
        };
        for (const obj of data.objects) {
          if (typeof obj.subdivision !== 'number') {
            obj.subdivision = defaultSub[obj.type as GameObjectData['type']] ?? 16;
          }
        }
        this.scene.restoreSnapshot(data.objects, data.idCounter);
        this.logger.info(`恢复场景: ${data.objects.length} 个物体`);
      }
    } catch { /* 损坏数据 */ }
  }

  /* ==================== 动作桥接（window.RT_APP） ==================== */

  addObject(type: string): void {
    const spawn = this.sceneEditor.spawnPoint(3);
    // 前方 3 单位处 + 轻微平面抖动，连续添加也不堆叠（U13）
    const jitter = 0.45;
    spawn.x += (Math.random() * 2 - 1) * jitter;
    spawn.z += (Math.random() * 2 - 1) * jitter;
    const obj = this.scene.addObject(type as GameObjectData['type'], undefined, spawn);
    this.logger.info(`添加物体: ${obj.name}`);
    this.setStatus(`已添加 ${obj.name}`);
  }

  removeSelected(): void {
    const sel = this.scene.getSelected();
    if (sel) this.removeObject(sel.id);
  }

  removeObject(id: string): void {
    const obj = this.scene.getObject(id);
    if (!obj) return;
    this.scene.removeObject(id);
    this.logger.info(`删除物体: ${obj.name}`);
  }

  selectObject(id: string | null): void {
    this.scene.selectObject(id);
  }

  /** 预设物体（太阳系 / 山与海）锁定：参数不可修改，只允许选中/聚焦/显隐 */
  private rejectLocked(obj: GameObjectData, what: string): boolean {
    if (!obj.locked) return false;
    this.logger.warn(`「${obj.name}」是预设内容，${what}已锁定不可修改`);
    this.setStatus(`预设物体不可修改${what}`);
    return true;
  }

  setMaterial(type: string): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    if (this.rejectLocked(sel, '材质')) return;
    this.scene.updateMaterial(sel.id, type as GameObjectData['materialType']);
    this.logger.info(`材质变更: ${sel.name} → ${this.getMaterialLabel(type)}`);
  }

  setColor(hex: string): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    if (this.rejectLocked(sel, '颜色')) return;
    this.scene.updateMaterial(sel.id, sel.materialType, hex);
  }

  setTransform(field: string, value: number): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    if (this.rejectLocked(sel, '变换参数')) return;
    const [cat, axis] = field.split('.') as [string, string];
    if (cat === 'pos') this.scene.updateTransform(sel.id, { [axis]: value });
    else if (cat === 'rot') this.scene.updateTransform(sel.id, undefined, { [axis]: value });
    else if (cat === 'scl') this.scene.updateTransform(sel.id, undefined, undefined, { [axis]: value });
  }

  setSubdivision(value: number): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    if (this.rejectLocked(sel, '细分')) return;
    this.scene.updateSubdivision(sel.id, value);
  }

  renameSelected(name: string): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    if (this.rejectLocked(sel, '名称')) return;
    this.scene.renameObject(sel.id, name);
  }

  setGizmoMode(mode: 'translate' | 'rotate' | 'scale'): void {
    this.sceneEditor.setTransformMode(mode);
  }

  duplicateObject(): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    const copy = this.scene.cloneObject(sel.id);
    if (copy) {
      // 复制出来的副本解锁，允许自由编辑；预设原件保持锁定
      copy.locked = false;
      this.logger.info(`复制物体: ${sel.name} → ${copy.name}`);
      this.setStatus(`已复制 ${copy.name}`);
    }
  }

  setVisible(visible: boolean): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    this.scene.setVisible(sel.id, visible);
    this.logger.info(`${visible ? '显示' : '隐藏'}物体: ${sel.name}`);
  }

  focusObject(): void {
    const sel = this.scene.getSelected();
    if (!sel) return;
    this.sceneEditor.focusObject(sel.id);
    this.logger.info(`聚焦物体: ${sel.name}`);
  }

  setCameraView(view: string): void {
    this.sceneEditor.setCameraView(view);
    this.logger.info(`切换相机机位: ${view}`);
  }

  resetCamera(): void {
    this.sceneEditor.resetCamera();
    this.logger.info('重置相机视角');
  }

  loadPreset(id: string): void {
    // 清空场景：不是预设，是场景动作（设计文档 §4.1 场景菜单）
    if (id === 'clear') {
      this.scene.restoreSnapshot([], 0);
      this.sceneEditor.framePreset('default');
      this.logger.info('清空场景');
      this.setStatus('场景已清空');
      return;
    }
    const preset = PRESETS[id];
    if (!preset) {
      this.logger.warn(`未知预设: ${id}`);
      return;
    }
    const { objects, nextId } = preset.build();
    this.scene.restoreSnapshot(objects, nextId);
    if (preset.settings) {
      for (const [key, value] of Object.entries(preset.settings)) {
        this.store.set(key, value);
      }
      this.applyLightDirection();
    }
    this.sceneEditor.framePreset(id);
    this.logger.info(`加载预设场景: ${preset.label}（${objects.length} 个物体）`);
    this.setStatus(`已加载 ${preset.label}`);
  }

  render(): void {
    this.startRender();
  }

  async exportLog(): Promise<void> {
    const result = await Logger.exportToDir();
    if (result.ok) this.logger.success(`导出日志成功: ${result.message}`);
    else this.logger.warn(`导出日志: ${result.message}`);
  }

  /* ==================== 渲染触发 ==================== */

  private startRender(): void {
    if (this.scene.objects.length === 0) {
      this.logger.warn('场景为空，无法渲染');
      this.setStatus('场景为空');
      return;
    }

    this.setStatus('正在准备渲染...');
    this.renderCancelled = false;

    const renderBtn = document.querySelector<HTMLButtonElement>('[data-rt-action="render"]');
    if (renderBtn) renderBtn.disabled = true;

    const resText = String(this.store.get('resolution') || '640x480');
    const [wStr, hStr] = resText.split('x');
    const width = parseInt(wStr, 10);
    const height = parseInt(hStr, 10);
    const maxDepth = Number(this.store.get('maxDepth')) || 5;
    const aaSamples = Number(this.store.get('aa')) || 1;
    const energy = Number(this.store.get('energy')) || 0.01;
    const lightColor = Color.fromHex(String(this.store.get('lightColor') || '#ffffff'));
    const lightIntensity = Number(this.store.get('lightIntensity'));
    const ambientColor = Color.fromHex(String(this.store.get('ambientColor') || '#404060'));
    const ambientIntensity = Number(this.store.get('ambientIntensity'));

    const camState = this.sceneEditor.getCameraState();
    const rayCam = new RayCamera(
      new Vec3(camState.position.x, camState.position.y, camState.position.z),
      camState.fov, width / height,
      new Vec3(camState.target.x, camState.target.y, camState.target.z),
      new Vec3(camState.up.x, camState.up.y, camState.up.z)
    );

    const sceneData = buildSceneData(this.scene.objects);
    this.logger.info(`场景: ${sceneData.triangles.length} 三角形, ${sceneData.materials.length} 材质`);
    this.store.set('triangleCount', sceneData.triangles.length);

    const ldx = Number(this.store.get('lightDirX'));
    const ldy = Number(this.store.get('lightDirY'));
    const ldz = Number(this.store.get('lightDirZ'));
    const lightDir = new Vec3(-ldx, -ldy, -ldz).normalize();

    const useGPU = !!this.store.get('gpu') && GPURayTracer.isSupported();
    const accumFrames = Number(this.store.get('accumFrames')) || 1;
    const useBVH = !!this.store.get('bvh');

    if (useGPU) {
      const workPerPixel = sceneData.triangles.length * aaSamples * aaSamples * maxDepth;
      const tileSize = this.estimateGPUTileSize(sceneData.triangles.length, aaSamples, maxDepth);

      if (workPerPixel > 80_000_000) {
        this.logger.error(`⚠ 极高GPU负载: ${sceneData.triangles.length}△ × AA${aaSamples}² × 深度${maxDepth} = ${(workPerPixel / 1e6).toFixed(1)}M测试/像素`);
        this.logger.warn(`  将使用极小分块${tileSize}×${tileSize}防止单次TDR，但总耗时可能极长`);
      } else if (workPerPixel > 20_000_000) {
        this.logger.warn(`⚠ 高GPU负载: ${(workPerPixel / 1e6).toFixed(1)}M测试/像素, 分块${tileSize}×${tileSize}`);
      }

      if (sceneData.triangles.length > 50000) {
        this.logger.warn(`⚠ GPU 暴力遍历 ${sceneData.triangles.length} 三角形无 BVH 加速`);
      }
    }

    const isSpace = this.scene.objects.some(o => o.materialType === 'emissive');
    const isSea = this.scene.objects.some(o => o.materialType === 'sea');
    const skyMode = isSpace ? 0 : (isSea ? 1 : 2);

    // 山与海 raymarch 参数：海面高度 = 海面锚点 y；山峰 = terrain 锚点位置/高度/半径
    const seaAnchor = this.scene.objects.find(o => o.materialType === 'sea');
    const seaY = seaAnchor ? seaAnchor.position.y : 0;
    const seaMountains = this.scene.objects
      .filter(o => o.type === 'terrain' && o.anchor)
      .map(o => ({
        x: o.position.x, z: o.position.z,
        height: o.scale.y,
        radius: Math.max(o.scale.x, o.scale.z),
      }));

    const rtOpts: RTOptions = {
      camera: rayCam, width, height, aaSamples, maxDepth,
      energyThreshold: energy, bgColor: new Color(0.2, 0.25, 0.35),
      lightDir, lightColor, lightIntensity, ambientColor, ambientIntensity,
      renderTier: Math.min(2, Math.max(0, Number(this.store.get('renderTier')) || 2)),
      skyMode,
      seaY,
      seaMountains,
    };

    const modeLabel = useGPU ? 'GPU (WebGL2)' : `CPU${useBVH ? ' (BVH)' : ''}`;
    this.logger.info(`开始渲染 ${width}×${height} | ${modeLabel} | AA: ${aaSamples}× | 深度: ${maxDepth} | 三角: ${sceneData.triangles.length}`);
    this.setStatus('渲染中... 0%');

    const startTime = performance.now();

    if (useGPU) {
      this.renderGPU(sceneData, rtOpts, startTime, renderBtn, accumFrames);
    } else {
      this.renderCPU(sceneData, useBVH, rtOpts, startTime, renderBtn);
    }
  }

  private async renderGPU(
    sceneData: SceneData,
    opts: RTOptions,
    startTime: number,
    btnRender: HTMLButtonElement | null,
    accumFrames: number = 1
  ): Promise<void> {
    try {
      await this.gpuTracer.init();
      this.gpuTracer.configure({
        camera: opts.camera, width: opts.width, height: opts.height,
        aaSamples: opts.aaSamples, maxDepth: opts.maxDepth, bgColor: opts.bgColor,
        lightDir: opts.lightDir, lightColor: opts.lightColor, lightIntensity: opts.lightIntensity,
        renderTier: opts.renderTier, skyMode: opts.skyMode,
        seaY: opts.seaY, seaMountains: opts.seaMountains,
      });
      this.gpuTracer.setAccumFrames(accumFrames);
      this.gpuTracer.setScene(sceneData);

      const sceneAtOrigin = sceneData.triangles.some(t =>
        Math.abs(t.v0.x) < 10 && Math.abs(t.v0.y) < 10 && Math.abs(t.v0.z) < 10
      );
      this.logger.info(`GPU诊断-场景三角在原点附近: ${sceneAtOrigin ? '是' : '否'}`);

      let lastLogPct = -1;
      this.gpuTracer.onProgress = (pct: number, elapsed: number) => {
        if (this.renderCancelled) return;
        const step = Math.floor(pct / 5) * 5;
        if (step > lastLogPct) {
          lastLogPct = step;
          this.logger.info(`渲染中... ${pct}% | 已用 ${elapsed.toFixed(1)}s`);
        }
        this.setStatus(`渲染中... ${pct}%`);
      };

      const imageData = await this.gpuTracer.render(opts);
      if (this.renderCancelled) return;

      const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
      this.logger.success(`GPU渲染完成 | 耗时 ${elapsed}s`);

      this.showResult(imageData, opts.width, opts.height, elapsed, btnRender);
    } catch (err: any) {
      this.logger.error(`GPU渲染失败: ${err.message}`);
      this.setStatus('渲染失败');
      if (btnRender) btnRender.disabled = false;
    }
  }

  private renderCPU(
    sceneData: SceneData,
    useBVH: boolean,
    opts: RTOptions,
    startTime: number,
    btnRender: HTMLButtonElement | null
  ): void {
    this.rayTracer.configure({
      camera: opts.camera,
      width: opts.width, height: opts.height,
      aaSamples: opts.aaSamples,
      maxDepth: opts.maxDepth,
      energyThreshold: opts.energyThreshold,
      bgColor: opts.bgColor,
      lightDir: opts.lightDir,
      lightColor: opts.lightColor,
      lightIntensity: opts.lightIntensity,
      ambientColor: opts.ambientColor,
      ambientIntensity: opts.ambientIntensity,
      renderTier: opts.renderTier,
      skyMode: opts.skyMode,
      seaY: opts.seaY,
      seaMountains: opts.seaMountains,
    });
    this.rayTracer.setGalaxySky(this.galaxySky);
    this.rayTracer.setScene(sceneData, useBVH);

    this.rayTracer.onProgress = (percent, rays, tests) => {
      if (this.renderCancelled) return;
      this.setStatus(`渲染中... ${percent}%`);
      if (percent % 10 === 0 || percent >= 100) {
        const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
        this.logger.info(`${percent}% | 射线: ${rays} | 求交: ${tests} | 已用 ${elapsed}s`);
      }
    };

    this.rayTracer.render().then(imageData => {
      if (this.renderCancelled) return;

      const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
      const stats = this.rayTracer.getStats();
      this.logger.success(`渲染完成 | 耗时 ${elapsed}s | 射线 ${stats.rays} | 求交 ${stats.tests}`);

      this.showResult(imageData, opts.width, opts.height, elapsed, btnRender);
    }).catch(err => {
      this.logger.error(`渲染失败: ${err.message}`);
      this.setStatus('渲染失败');
      if (btnRender) btnRender.disabled = false;
    });
  }

  private showResult(
    imageData: ImageData,
    width: number, height: number,
    elapsed: string,
    btnRender: HTMLButtonElement | null
  ): void {
    const resultLayer = document.querySelector<HTMLElement>('[data-rt-result]');
    if (resultLayer) resultLayer.hidden = false;

    const resultCanvas = document.getElementById('result-canvas') as HTMLCanvasElement;
    resultCanvas.width = width;
    resultCanvas.height = height;
    const ctx = resultCanvas.getContext('2d')!;
    ctx.putImageData(imageData, 0, 0);

    this.setStatus(`完成 (${elapsed}s)`);
    if (btnRender) btnRender.disabled = false;
  }

  /* ==================== 工具方法 ==================== */

  private estimateGPUTileSize(triCount: number, aaSamples: number, maxDepth: number): number {
    const workPerPixel = triCount * aaSamples * aaSamples * maxDepth;
    if (workPerPixel > 80_000_000) return 4;
    if (workPerPixel > 20_000_000) return 8;
    if (workPerPixel > 5_000_000) return 16;
    if (workPerPixel > 1_000_000) return 32;
    if (workPerPixel > 200_000) return 64;
    return 128;
  }

  private getMaterialLabel(type: string): string {
    const labels: Record<string, string> = {
      diffuse: '漫反射',
      specular: '镜面反射',
      transparent: '透明折射',
      emissive: '自发光',
      planet: '行星起伏',
      sea: '海面',
    };
    return labels[type] || type;
  }

  private setStatus(msg: string): void {
    this.store.set('renderMode', msg);
  }
}
