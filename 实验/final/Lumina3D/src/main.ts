import './ui/system.css';
import './ui/app.css';
import { LuminaEngine, OffscreenPTState } from './engine/LuminaEngine';
import { AxisIndex, ViewportGizmo } from './ui/gizmo';
import { PRESETS } from './scene/presets';
import { CameraParams, LightParams, MaterialType, RenderParams, RenderStyle, SceneMode, SceneObject, TextureMode } from './scene/types';
import { GeometryKind } from './geometry';
import { add3, cross3, norm3, scale3, sub3, Vec3 } from './geometry/math';

declare global {
  interface Window {
    LUMINA?: {
      switchPreset: (id: SceneMode) => void;
      setProjection: (mode: 'perspective' | 'orthographic') => void;
      setAnimation: (on: boolean) => void;
      setAperture: (a: number) => void;
      setStyle: (s: RenderStyle) => void;
      addObject: (kind: GeometryKind) => void;
      focusObject: (id?: string) => void;
      startExport: (spp?: number) => void;
      setPreviewDenoise: (v: number) => void;
      getStats: () => { mode: SceneMode; spp: number; tris: number; objects: number; projection: string };
    };
  }
}

class LuminaApp {
  private engine: LuminaEngine;
  private shellEl = document.getElementById('app')!;
  private canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  private gizmoCanvas = document.getElementById('gizmo-canvas') as HTMLCanvasElement;
  private gizmo!: ViewportGizmo;
  private ptModalEl = document.getElementById('pt-modal')!;
  private ptModalMetaEl = document.getElementById('pt-modal-meta')!;
  private ptPreviewImgEl = document.getElementById('pt-preview-img') as HTMLImageElement;
  private ptModalControlsEl = document.getElementById('pt-modal-controls')!;
  private ptModalCloseBtn = document.getElementById('pt-modal-close') as HTMLButtonElement;
  private ptModalSaveBtn = document.getElementById('pt-modal-save') as HTMLButtonElement;
  private ptPreviewUrl = '';
  private ptPreviewExp = 1.25;
  private ptPreviewDenoise = 0.85;
  private ptPreviewStyle: RenderStyle = 'realistic';
  private ptPreviewSpp = 128;
  private ptPreviewMode: SceneMode = 'gallery';
  private ptPreviewIsSea = false;
  private treeEl = document.getElementById('scene-tree')!;
  private inspectorEl = document.getElementById('inspector-body')!;
  private countEl = document.getElementById('obj-count')!;
  private hudModeEl = document.getElementById('hud-mode')!;
  private hudStatsEl = document.getElementById('hud-stats')!;
  private stSceneEl = document.getElementById('st-scene')!;
  private stTrisEl = document.getElementById('st-tris')!;
  private stSppEl = document.getElementById('st-spp')!;
  private stFpsEl = document.getElementById('st-fps')!;
  private stProjEl = document.getElementById('st-proj')!;
  private stMsgEl = document.getElementById('st-msg')!;
  private btnAnim = document.getElementById('btn-anim') as HTMLButtonElement;
  private btnProj = document.getElementById('btn-proj') as HTMLButtonElement;
  private btnSnapshot = document.getElementById('btn-snapshot') as HTMLButtonElement;
  private btnImmersive = document.getElementById('btn-immersive') as HTMLButtonElement;
  private btnExitImmersive = document.getElementById('btn-exit-immersive') as HTMLButtonElement;
  private addMenu = document.getElementById('add-menu')!;

  private mode: SceneMode = 'gallery';
  private objects: SceneObject[] = [];
  private selectedId: string | null = null;
  private activeTab: 'props' | 'render' | 'light' | 'camera' = 'props';
  private camera!: CameraParams;
  private renderParams!: RenderParams;
  private lightParams!: LightParams;

  private animating = false;
  private animTime = 0;
  private lastTick = performance.now();
  private fpsFrames = 0;
  private fpsTimer = performance.now();
  private currentFps = 0;
  private triCount = 0;
  private addCounter = 0;
  private ready = false;
  private hdExporting = false;
  private hdTargetSpp = 128;
  private resumeAnimAfterExport = false;

  constructor() {
    this.engine = new LuminaEngine(this.canvas);
    this.gizmo = new ViewportGizmo(this.gizmoCanvas);
    this.bindEvents();
    this.exposeApi();
    // 延迟至首帧绘制后初始化场景与着色器，消除打开页面时的白屏等待
    this.loadPreset('gallery');
    this.ready = true;
    requestAnimationFrame(this.tick);
  }

  private exposeApi(): void {
    window.LUMINA = {
      switchPreset: (id) => {
        this.loadPreset(id);
        this.ready = true;
      },
      setProjection: (mode) => this.setProjection(mode),
      setAnimation: (on) => this.setAnimation(on),
      setAperture: (a) => {
        this.renderParams.aperture = a;
        this.engine.setParams(this.camera, this.renderParams, this.lightParams);
        this.renderInspector();
      },
      setStyle: (s) => {
        this.renderParams.style = s;
        this.engine.setParams(this.camera, this.renderParams, this.lightParams);
        if (this.activeTab === 'render') this.renderInspector();
      },
      addObject: (kind) => this.addObject(kind),
      focusObject: (id) => this.focusObject(id ?? this.selectedId ?? undefined),
      startExport: (spp = 128) => {
        this.hdTargetSpp = spp;
        this.hdExporting = true;
        this.engine.startOffscreenPathTrace(spp);
      },
      setPreviewDenoise: (v) => {
        this.ptPreviewDenoise = v;
        this.refreshPreviewImage();
      },
      getStats: () => ({
        mode: this.mode,
        spp: this.ready ? this.engine.getSampleCount() : 0,
        tris: this.triCount,
        objects: this.objects.length,
        projection: this.camera?.projection || 'perspective',
      }),
    };
  }

  private cancelHdExport(returnToWhitted = true): void {
    if (this.hdExporting) {
      this.hdExporting = false;
      this.engine.cancelOffscreenPathTrace();
      const lbl = this.btnSnapshot.querySelector('.ui-key__label');
      if (lbl) lbl.textContent = '路径追踪出图';
      if (this.resumeAnimAfterExport) {
        this.resumeAnimAfterExport = false;
        this.setAnimation(true);
      }
    }
    if (returnToWhitted && this.engine.getRenderMode() !== 'whitted') {
      this.engine.setRenderMode('whitted');
    }
  }

  private closePreviewModal(): void {
    this.ptModalEl.hidden = true;
    if (this.resumeAnimAfterExport) {
      this.resumeAnimAfterExport = false;
      this.setAnimation(true);
    }
  }

  private refreshPreviewImage(): void {
    if (this.ptPreviewIsSea) return;
    const url = this.engine.renderOffscreenPreview(this.ptPreviewExp, this.ptPreviewDenoise, this.ptPreviewStyle);
    if (url) {
      this.ptPreviewUrl = url;
      this.ptPreviewImgEl.src = url;
    }
  }

  private openPreviewModal(st: OffscreenPTState, directUrl?: string): void {
    this.ptPreviewSpp = st.spp;
    this.ptPreviewMode = this.mode;
    this.ptPreviewExp = this.renderParams.exposure;
    this.ptPreviewDenoise = 0.85;
    this.ptPreviewStyle = this.renderParams.style ?? 'realistic';
    this.ptPreviewIsSea = Boolean(directUrl);
    this.ptModalMetaEl.textContent = `${st.spp} SPP · ${st.width}×${st.height}`;

    this.ptModalControlsEl.innerHTML = '';
    if (!directUrl) {
      const expWrap = document.createElement('div');
      expWrap.className = 'lum-modal__ctrl-item';
      expWrap.appendChild(
        this.makeGauge('曝光', 0.4, 2.4, 0.02, this.ptPreviewExp, (v) => v.toFixed(2), (v) => {
          this.ptPreviewExp = v;
          this.refreshPreviewImage();
        }, this.renderParams.exposure)
      );
      const dnWrap = document.createElement('div');
      dnWrap.className = 'lum-modal__ctrl-item';
      dnWrap.appendChild(
        this.makeGauge('降噪强度', 0.0, 1.0, 0.02, this.ptPreviewDenoise, (v) => `${Math.round(v * 100)}%`, (v) => {
          this.ptPreviewDenoise = v;
          this.refreshPreviewImage();
        }, 0.85)
      );
      const stWrap = document.createElement('div');
      stWrap.appendChild(
        this.makeBankField<RenderStyle>(
          '风格',
          [['realistic', '写实'], ['pixel', '像素'], ['toon', '卡通'], ['oil', '油画'], ['ink', '水墨']],
          this.ptPreviewStyle,
          (val) => {
            this.ptPreviewStyle = val;
            this.refreshPreviewImage();
          }
        )
      );
      this.ptModalControlsEl.append(expWrap, dnWrap, stWrap);
      this.refreshPreviewImage();
    } else {
      this.ptPreviewUrl = directUrl;
      this.ptPreviewImgEl.src = directUrl;
    }
    this.ptModalEl.hidden = false;
    this.setStatus(`路径追踪成图已就绪（${st.spp} SPP），可微调曝光与降噪后保存`);
  }

  private loadPreset(id: SceneMode): void {
    this.cancelHdExport(true);
    const preset = PRESETS[id];
    if (!preset) return;
    this.mode = id;
    this.objects = preset.build();
    this.selectedId = null;
    this.camera = {
      position: [...preset.camera.position] as Vec3,
      target: [...preset.camera.target] as Vec3,
      fov: preset.camera.fov,
      projection: preset.camera.projection,
      orthoHalfHeight: preset.camera.orthoHalfHeight,
    };
    this.renderParams = { ...preset.render };
    this.lightParams = { ...preset.light };
    this.animTime = 0;
    this.setAnimation(false);

    this.triCount = this.engine.setScene(this.mode, this.objects);
    this.engine.setParams(this.camera, this.renderParams, this.lightParams);

    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.dataset.active = b.dataset.preset === id ? 'true' : 'false';
    });
    this.hudModeEl.textContent = `${preset.label} · ${preset.subtitle}`;
    this.stSceneEl.textContent = preset.label;
    this.stTrisEl.textContent = String(this.triCount);
    this.syncProjButton();
    this.renderTree();
    this.renderInspector();
    this.setStatus(`场景：${preset.label}`);
  }

  private syncScene(): void {
    this.triCount = this.engine.setScene(this.mode, this.objects);
    this.stTrisEl.textContent = String(this.triCount);
    this.renderTree();
  }

  private setProjection(proj: 'perspective' | 'orthographic'): void {
    this.camera.projection = proj;
    if (proj === 'orthographic') {
      const dist = this.engine.getCameraDistance();
      this.camera.orthoHalfHeight = Math.max(1.5, dist * Math.tan((this.camera.fov * Math.PI) / 360) * 0.92);
    }
    this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    this.syncProjButton();
    if (this.activeTab === 'camera') this.renderInspector();
    this.setStatus(proj === 'orthographic' ? '正交投影' : '透视投影');
  }

  private syncProjButton(): void {
    const isOrtho = this.camera.projection === 'orthographic';
    const lbl = this.btnProj.querySelector('.ui-key__label');
    if (lbl) lbl.textContent = isOrtho ? '正交' : '透视';
    this.btnProj.dataset.active = isOrtho ? 'true' : 'false';
    this.stProjEl.textContent = isOrtho ? '正交' : '透视';
  }

  private setAnimation(on: boolean): void {
    this.animating = on;
    this.engine.setAnimating(on);
    this.btnAnim.dataset.active = on ? 'true' : 'false';
    this.setStatus(on ? '动画运行中' : '动画已暂停');
  }

  private setImmersive(on: boolean): void {
    this.shellEl.dataset.immersive = on ? 'true' : 'false';
    this.btnExitImmersive.hidden = !on;
    this.btnImmersive.dataset.active = on ? 'true' : 'false';
  }

  private addObject(kind: GeometryKind): void {
    const labels: Record<GeometryKind, [string, string]> = {
      sphere: ['球体', '参数球面'],
      cube: ['立方体', '基础网格'],
      torus: ['圆环面', '参数曲面'],
      cone: ['圆锥', '旋转曲面'],
      cylinder: ['圆柱', '旋转曲面'],
      icosahedron: ['二十面体', '测地多面体'],
      mobius: ['莫比乌斯环', '参数曲面'],
      helix: ['螺旋弹簧', '扫描曲面'],
      teapot: ['茶壶', '双三次样条'],
      hat: ['墨西哥帽', '参数曲面'],
      torusKnot: ['环面纽结', '参数曲面'],
      diamond: ['钻石', '切面网格'],
      goblet: ['酒杯', '样条旋转'],
      vase: ['花瓶', '样条旋转'],
      crystal: ['水晶簇', '分形几何'],
      asteroid: ['陨石', '分形位移'],
      gearTrain: ['齿轮组', '机械网格'],
      pillar: ['罗马石柱', '凹槽曲面'],
      plane: ['平面', '基础网格'],
      ring: ['圆环带', '参数环带'],
      seashell: ['海螺', '螺线曲面'],
    };
    const [name, tag] = labels[kind] || [kind, '网格'];
    const jitterX = (((++this.addCounter * 7) % 11) - 5) * 0.35;
    const jitterZ = (((this.addCounter * 5) % 7) - 3) * 0.25;
    const mat: MaterialType = (kind === 'diamond' || kind === 'goblet' || kind === 'crystal')
      ? 'glass'
      : (kind === 'teapot' || kind === 'gearTrain' || kind === 'torusKnot' || kind === 'helix' ? 'metal' : 'diffuse');
    const obj: SceneObject = {
      id: `usr_${Date.now()}_${this.addCounter}`,
      name: `${name} ${this.addCounter}`,
      kind,
      modelingTag: tag,
      position: [jitterX, -0.25, jitterZ],
      rotation: kind === 'gearTrain' ? [90, 0, 0] : [0, 20, 0],
      scale: [1.15, 1.15, 1.15],
      subdivision: 24,
      material: mat,
      color: kind === 'diamond' ? '#dff4ff' : (kind === 'teapot' ? '#d49a5c' : '#8aa2b8'),
      roughness: mat === 'metal' ? 0.12 : 0.2,
      ior: kind === 'diamond' ? 2.15 : 1.52,
      emission: 0,
      texture: 'none',
      bumpStrength: 0,
      visible: true,
    };
    this.objects.push(obj);
    this.selectedId = obj.id;
    this.activeTab = 'props';
    this.syncTabs();
    this.syncScene();
    this.renderInspector();
    this.setStatus(`已添加 ${obj.name}`);
  }

  private setCameraPreset(view: string): void {
    const preset = PRESETS[this.mode];
    if (view === 'default') {
      this.camera.position = [...preset.camera.position] as Vec3;
      this.camera.target = [...preset.camera.target] as Vec3;
      this.camera.fov = preset.camera.fov;
    } else {
      const dist = Math.max(4, this.engine.getCameraDistance());
      const t = this.camera.target;
      if (view === 'front') this.camera.position = [t[0], t[1] + dist * 0.12, t[2] + dist];
      if (view === 'side') this.camera.position = [t[0] + dist, t[1] + dist * 0.12, t[2]];
      if (view === 'top') this.camera.position = [t[0], t[1] + dist * 0.98, t[2] + dist * 0.08];
      if (view === 'iso') this.camera.position = [t[0] + dist * 0.62, t[1] + dist * 0.48, t[2] + dist * 0.62];
    }
    this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    this.setStatus('已切换视角');
  }

  private focusObject(id?: string): void {
    const targetId = id ?? this.selectedId;
    if (!targetId) return;
    const obj = this.objects.find((o) => o.id === targetId);
    if (!obj) return;
    const bounds = this.engine.getObjectBounds(targetId);
    const center: Vec3 = bounds ? bounds.center : [...obj.position] as Vec3;
    const radius = bounds ? bounds.radius : Math.max(0.5, Math.max(obj.scale[0], obj.scale[1], obj.scale[2]) * 0.65);
    const dir = norm3(sub3(this.camera.position, this.camera.target));
    const dist = Math.max(2.2, radius * 2.9);
    this.camera.target = center;
    this.camera.position = add3(center, scale3(dir, dist));
    if (this.camera.projection === 'orthographic') {
      this.camera.orthoHalfHeight = Math.max(1.2, radius * 1.45);
    }
    this.renderParams.focusDist = Number(dist.toFixed(1));
    this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    this.setStatus(`已聚焦：${obj.name}`);
  }

  private bindEvents(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset as SceneMode;
        if (id) this.loadPreset(id);
      });
    });

    const addToggle = document.getElementById('btn-add-toggle')!;
    addToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      this.addMenu.hidden = !this.addMenu.hidden;
    });
    this.addMenu.querySelectorAll<HTMLButtonElement>('[data-add]').forEach((b) => {
      b.addEventListener('click', () => {
        this.addMenu.hidden = true;
        this.addObject(b.dataset.add as GeometryKind);
      });
    });
    document.addEventListener('click', () => { this.addMenu.hidden = true; });

    this.btnAnim.addEventListener('click', () => {
      this.resumeAnimAfterExport = false;
      this.setAnimation(!this.animating);
    });
    this.btnProj.addEventListener('click', () => {
      this.setProjection(this.camera.projection === 'perspective' ? 'orthographic' : 'perspective');
    });

    this.ptModalCloseBtn.addEventListener('click', () => this.closePreviewModal());
    this.ptModalEl.addEventListener('click', (e) => {
      if (e.target === this.ptModalEl) this.closePreviewModal();
    });
    this.ptModalSaveBtn.addEventListener('click', () => {
      if (!this.ptPreviewUrl) return;
      const a = document.createElement('a');
      a.href = this.ptPreviewUrl;
      a.download = `Lumina3D_${this.ptPreviewMode}_${this.ptPreviewSpp}spp_pathtrace.png`;
      a.click();
      this.setStatus(`已保存 ${this.ptPreviewSpp} SPP 路径追踪 PNG`);
    });

    this.btnSnapshot.addEventListener('click', () => {
      if (this.hdExporting) {
        this.cancelHdExport(true);
        this.setStatus('已取消后台出图');
        return;
      }
      if (this.mode === 'sea') {
        const url = this.engine.exportPNG();
        this.openPreviewModal({
          active: false, compiling: false, done: true,
          spp: this.engine.getSampleCount(), targetSpp: 16,
          width: this.canvas.width, height: this.canvas.height,
        }, url);
        return;
      }
      this.resumeAnimAfterExport = this.animating;
      if (this.animating) this.setAnimation(false);
      this.hdExporting = true;
      const st = this.engine.startOffscreenPathTrace(this.hdTargetSpp);
      const lbl = this.btnSnapshot.querySelector('.ui-key__label');
      if (lbl) lbl.textContent = st.compiling ? '编译路径追踪…' : `取消 0/${this.hdTargetSpp}`;
      this.setStatus('已在后台启动路径追踪出图，主视口保持实时光追');
    });

    this.btnImmersive.addEventListener('click', () => this.setImmersive(true));
    this.btnExitImmersive.addEventListener('click', () => this.setImmersive(false));
    document.getElementById('btn-reset-scene')!.addEventListener('click', () => this.loadPreset(this.mode));

    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.activeTab = b.dataset.tab as typeof this.activeTab;
        this.syncTabs();
        this.renderInspector();
      });
    });

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        this.setAnimation(!this.animating);
      } else if (e.key === 'f' || e.key === 'F') {
        const isImm = this.shellEl.dataset.immersive === 'true';
        this.setImmersive(!isImm);
      } else if (e.key === 'Escape') {
        if (!this.ptModalEl.hidden) this.closePreviewModal();
        else this.setImmersive(false);
      }
    });

    // 轨道旋转 / 右键平移 / 滚轮缩放 / Gizmo 视角与三轴平移 / 点击射线拾取
    let dragMode: 'none' | 'orbit' | 'pan' | 'gizmo' = 'none';
    let gizmoAxis: AxisIndex | null = null;
    let gizmoStartPos: Vec3 | null = null;
    let downX = 0, downY = 0, lastX = 0, lastY = 0;
    let moved = false;

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.ready) return;
      const rect = this.canvas.getBoundingClientRect();
      const lx = e.clientX - rect.left;
      const ly = e.clientY - rect.top;

      if (e.button === 0 && this.shellEl.dataset.immersive !== 'true') {
        const orientHit = this.gizmo.hitTestOrientation(lx, ly);
        if (orientHit) {
          const dist = Math.max(1.2, this.engine.getCameraDistance());
          const d: Vec3 = [orientHit.dir[0], orientHit.dir[1], orientHit.dir[2]];
          if (Math.abs(d[1]) > 0.98) d[2] = 0.015;
          const n = norm3(d);
          this.camera.position = add3(this.camera.target, scale3(n, dist));
          this.engine.setParams(this.camera, this.renderParams, this.lightParams);
          this.setStatus(`视角对齐：${orientHit.label} 轴`);
          return;
        }
        const axisHit = this.gizmo.hitTestTransform(lx, ly);
        const selObj = this.selectedId ? this.objects.find((o) => o.id === this.selectedId) : null;
        if (axisHit !== null && selObj && !selObj.locked && this.mode !== 'sea') {
          this.canvas.setPointerCapture(e.pointerId);
          downX = lastX = e.clientX;
          downY = lastY = e.clientY;
          moved = true;
          dragMode = 'gizmo';
          gizmoAxis = axisHit;
          gizmoStartPos = [...selObj.position] as Vec3;
          this.gizmo.activeAxis = axisHit;
          this.gizmo.dragDelta = 0;
          this.engine.setInteracting(true);
          return;
        }
      }

      this.canvas.setPointerCapture(e.pointerId);
      downX = lastX = e.clientX;
      downY = lastY = e.clientY;
      moved = false;
      dragMode = e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
      this.engine.setInteracting(true);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (dragMode === 'none') {
        if (this.ready && this.shellEl.dataset.immersive !== 'true') {
          const rect = this.canvas.getBoundingClientRect();
          const lx = e.clientX - rect.left;
          const ly = e.clientY - rect.top;
          const oh = this.gizmo.hitTestOrientation(lx, ly);
          const ah = oh ? null : this.gizmo.hitTestTransform(lx, ly);
          this.gizmo.hoverOrient = oh ? oh.label : null;
          this.gizmo.hoverAxis = ah;
          this.canvas.style.cursor = (oh || ah !== null) ? 'pointer' : '';
        }
        return;
      }

      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) moved = true;

      if (dragMode === 'gizmo' && gizmoAxis !== null && gizmoStartPos) {
        const selObj = this.selectedId ? this.objects.find((o) => o.id === this.selectedId) : null;
        if (selObj) {
          const delta = this.gizmo.computeAxisDelta(gizmoAxis, e.clientX - downX, e.clientY - downY);
          const nextPos: Vec3 = [...gizmoStartPos] as Vec3;
          nextPos[gizmoAxis] = Number((gizmoStartPos[gizmoAxis] + delta).toFixed(3));
          selObj.position = nextPos;
          this.gizmo.dragDelta = delta;
          this.triCount = this.engine.setScene(this.mode, this.objects);
          this.engine.setParams(this.camera, this.renderParams, this.lightParams);
        }
        return;
      }

      if (dragMode === 'orbit') {
        const offset = sub3(this.camera.position, this.camera.target);
        const r = Math.max(0.5, Math.hypot(offset[0], offset[1], offset[2]));
        let theta = Math.atan2(offset[0], offset[2]) - dx * 0.0065;
        let phi = Math.acos(Math.max(-0.995, Math.min(0.995, offset[1] / r))) - dy * 0.0065;
        phi = Math.max(0.08, Math.min(Math.PI - 0.08, phi));
        this.camera.position = [
          this.camera.target[0] + r * Math.sin(phi) * Math.sin(theta),
          this.camera.target[1] + r * Math.cos(phi),
          this.camera.target[2] + r * Math.sin(phi) * Math.cos(theta),
        ];
      } else {
        const fwd = norm3(sub3(this.camera.target, this.camera.position));
        const right = norm3(cross3(fwd, [0, 1, 0]));
        const up = norm3(cross3(right, fwd));
        const dist = this.engine.getCameraDistance();
        const panScale = dist * 0.0014;
        const delta = add3(scale3(right, -dx * panScale), scale3(up, dy * panScale));
        this.camera.position = add3(this.camera.position, delta);
        this.camera.target = add3(this.camera.target, delta);
      }
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    });

    const endDrag = (e: PointerEvent) => {
      if (dragMode === 'none') return;
      const wasGizmo = dragMode === 'gizmo';
      try { this.canvas.releasePointerCapture(e.pointerId); } catch {}
      dragMode = 'none';
      gizmoAxis = null;
      gizmoStartPos = null;
      this.gizmo.activeAxis = null;
      this.gizmo.dragDelta = 0;
      this.engine.setInteracting(false);
      if (wasGizmo) {
        this.renderInspector();
        return;
      }

      if (!moved && e.button === 0) {
        const rect = this.canvas.getBoundingClientRect();
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = 1 - ((e.clientY - rect.top) / rect.height) * 2;
        const picked = this.engine.pickObject(ndcX, ndcY);
        this.selectedId = picked;
        if (picked) {
          this.activeTab = 'props';
          this.syncTabs();
          const obj = this.objects.find((o) => o.id === picked);
          this.setStatus(obj ? `已选：${obj.name}` : '未选中');
        }
        this.renderTree();
        this.renderInspector();
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
    this.canvas.addEventListener('dblclick', (e) => {
      if (!this.ready) return;
      const rect = this.canvas.getBoundingClientRect();
      const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ndcY = 1 - ((e.clientY - rect.top) / rect.height) * 2;
      const picked = this.engine.pickObject(ndcX, ndcY);
      if (picked) {
        this.selectedId = picked;
        this.activeTab = 'props';
        this.syncTabs();
        this.renderTree();
        this.renderInspector();
        this.focusObject(picked);
      }
    });

    let wheelTimer: number | null = null;
    this.canvas.addEventListener('wheel', (e) => {
      if (!this.ready) return;
      e.preventDefault();
      this.engine.setInteracting(true);
      const factor = e.deltaY > 0 ? 1.09 : 0.915;
      if (this.camera.projection === 'orthographic') {
        this.camera.orthoHalfHeight = Math.max(0.8, Math.min(45, this.camera.orthoHalfHeight * factor));
      } else {
        const offset = sub3(this.camera.position, this.camera.target);
        const dist = Math.hypot(offset[0], offset[1], offset[2]);
        const nextDist = Math.max(1.2, Math.min(120, dist * factor));
        this.camera.position = add3(this.camera.target, scale3(norm3(offset), nextDist));
      }
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
      if (wheelTimer !== null) window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => this.engine.setInteracting(false), 140);
    }, { passive: false });
  }

  private syncTabs(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
      b.dataset.active = b.dataset.tab === this.activeTab ? 'true' : 'false';
    });
  }

  private tick = (now: number): void => {
    const dt = Math.min(0.05, (now - this.lastTick) / 1000);
    this.lastTick = now;

    if (this.animating) {
      this.animTime += dt;
      this.engine.setAnimTime(this.animTime);
      let geometryDirty = false;
      for (const obj of this.objects) {
        if (obj.orbit) {
          const angle = ((obj.orbit.phase + this.animTime * obj.orbit.speed) * Math.PI) / 180;
          const parent = obj.orbit.parentId ? this.objects.find((p) => p.id === obj.orbit!.parentId) : null;
          const c: Vec3 = parent ? parent.position : [0, 0, 0];
          obj.position = [
            c[0] + obj.orbit.radius * Math.cos(angle),
            c[1] + (obj.orbit.yOffset ?? 0),
            c[2] + obj.orbit.radius * Math.sin(angle),
          ];
          geometryDirty = true;
        }
        if (obj.spinSpeed) {
          obj.rotation = [
            obj.rotation[0] + obj.spinSpeed[0] * dt,
            obj.rotation[1] + obj.spinSpeed[1] * dt,
            obj.rotation[2] + obj.spinSpeed[2] * dt,
          ];
          geometryDirty = true;
        }
      }
      if (geometryDirty && this.mode !== 'sea') {
        this.triCount = this.engine.setScene(this.mode, this.objects);
      }
    }

    let rendered = false;
    try {
      rendered = this.engine.renderFrame();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('渲染异常：' + msg);
      console.error(err);
      return;
    }
    if (rendered) {
      this.fpsFrames++;
    }
    if (now - this.fpsTimer >= 400) {
      this.currentFps = Math.round((this.fpsFrames * 1000) / (now - this.fpsTimer));
      this.fpsFrames = 0;
      this.fpsTimer = now;
    }

    // 渲染视角坐标轴球与选中物体三轴平移手柄
    const selObj = this.selectedId ? this.objects.find((o) => o.id === this.selectedId) : null;
    const showGizmo = this.shellEl.dataset.immersive !== 'true';
    if (showGizmo && this.camera) {
      this.gizmo.render(
        this.camera,
        selObj && !selObj.locked && this.mode !== 'sea' ? selObj.position : null,
        true
      );
    } else if (this.gizmoCanvas.width > 0) {
      const ctx2 = this.gizmoCanvas.getContext('2d');
      ctx2?.clearRect(0, 0, this.gizmoCanvas.width, this.gizmoCanvas.height);
    }

    // 后台离屏路径追踪出图（主视口始终保持 8×AA 实时光追，无突变）
    if (this.hdExporting && this.mode !== 'sea') {
      const st = this.engine.stepOffscreenPathTrace(2);
      const lbl = this.btnSnapshot.querySelector('.ui-key__label');
      if (st.compiling) {
        if (lbl) lbl.textContent = '编译路径追踪…';
      } else if (st.active) {
        if (lbl) lbl.textContent = `取消 ${Math.min(st.spp, st.targetSpp)}/${st.targetSpp}`;
        this.setStatus(`后台路径追踪出图中（${st.spp}/${st.targetSpp}）…`);
      } else if (st.done) {
        this.hdExporting = false;
        if (lbl) lbl.textContent = '路径追踪出图';
        this.openPreviewModal(st);
      }
    }

    const spp = this.engine.getSampleCount();
    const modeTag = this.engine.isUsingRasterPreview()
      ? '快速预览 · 编译光追中'
      : (this.mode === 'sea' ? `${spp} SPP` : (this.animating ? '实时光追 · 动画' : `实时光追 · ${spp}×AA`));
    this.hudStatsEl.textContent = `${modeTag} · ${this.currentFps || '--'} FPS`;
    this.stSppEl.textContent = this.mode === 'sea' ? `${spp} SPP` : `${spp}×AA`;
    this.stFpsEl.textContent = `${this.currentFps || '--'} FPS`;

    requestAnimationFrame(this.tick);
  };

  private renderTree(): void {
    this.countEl.textContent = String(this.objects.length);
    this.treeEl.innerHTML = '';
    if (this.objects.length === 0) {
      const hint = document.createElement('div');
      hint.className = 'lum-empty';
      hint.textContent = '暂无物体，点右上角「添加」创建';
      this.treeEl.appendChild(hint);
      return;
    }
    for (const obj of this.objects) {
      const row = document.createElement('div');
      row.className = 'lum-tree-item';
      row.dataset.selected = obj.id === this.selectedId ? 'true' : 'false';

      const info = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'lum-tree-name';
      name.textContent = obj.name;
      const tag = document.createElement('div');
      tag.className = 'lum-tree-tag';
      tag.textContent = obj.modelingTag;
      info.append(name, tag);

      const vis = document.createElement('button');
      vis.className = 'lum-tree-vis';
      vis.dataset.vis = obj.visible ? 'true' : 'false';
      vis.textContent = obj.visible ? '显' : '隐';
      vis.addEventListener('click', (e) => {
        e.stopPropagation();
        obj.visible = !obj.visible;
        this.syncScene();
      });

      row.addEventListener('click', () => {
        this.selectedId = obj.id;
        this.activeTab = 'props';
        this.syncTabs();
        this.renderTree();
        this.renderInspector();
      });
      row.addEventListener('dblclick', () => {
        this.selectedId = obj.id;
        this.focusObject(obj.id);
      });

      row.append(info, vis);
      this.treeEl.appendChild(row);
    }
  }

  private renderInspector(): void {
    this.inspectorEl.innerHTML = '';
    if (this.activeTab === 'props') this.renderPropsTab();
    else if (this.activeTab === 'render') this.renderRenderTab();
    else if (this.activeTab === 'light') this.renderLightTab();
    else this.renderCameraTab();
  }

  /** 标准档案抽屉（严格按 design.md §4.2：34px 编号 | 1fr 衬线标题 | 17px 页边竖线正文） */
  private makeDrawer(index: string, title: string, summary = '', open = true): { root: HTMLElement; body: HTMLElement } {
    const root = document.createElement('section');
    root.className = 'ui-drawer';
    root.dataset.open = open ? 'true' : 'false';

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'ui-drawer__head';
    head.innerHTML = `<span class="ui-drawer__index">${index}</span><span class="ui-drawer__title">${title}</span><span class="ui-drawer__summary">${summary}</span>`;
    head.addEventListener('click', () => {
      root.dataset.open = root.dataset.open === 'true' ? 'false' : 'true';
    });

    const body = document.createElement('div');
    body.className = 'ui-drawer__body';
    const inner = document.createElement('div');
    inner.className = 'ui-drawer__inner';
    body.appendChild(inner);

    root.append(head, body);
    return { root, body: inner };
  }

  /** 标准刻度滑杆（严格按 design.md §5.1：26px 高、发丝轨、11 刻度、旧金菱形游标、双击复位） */
  private makeGauge(
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    fmt: (v: number) => string,
    onChange: (v: number) => void,
    defaultValue = value
  ): HTMLElement {
    const field = document.createElement('div');
    field.className = 'ui-field';

    const lbl = document.createElement('span');
    lbl.className = 'ui-field__label';
    lbl.textContent = label;

    const gauge = document.createElement('div');
    gauge.className = 'ui-gauge';
    gauge.tabIndex = 0;
    gauge.setAttribute('role', 'slider');
    gauge.setAttribute('aria-label', label);
    gauge.setAttribute('aria-valuemin', String(min));
    gauge.setAttribute('aria-valuemax', String(max));

    const track = document.createElement('div');
    track.className = 'ui-gauge__track';
    const fill = document.createElement('div');
    fill.className = 'ui-gauge__fill';
    const ticks = document.createElement('div');
    ticks.className = 'ui-gauge__ticks';
    for (let i = 0; i < 11; i++) ticks.appendChild(document.createElement('span'));
    const thumb = document.createElement('div');
    thumb.className = 'ui-gauge__thumb';

    gauge.append(track, fill, ticks, thumb);

    const valEl = document.createElement('span');
    valEl.className = 'ui-field__value';

    let cur = value;
    const applyValue = (v: number, emit: boolean) => {
      const clamped = Math.max(min, Math.min(max, v));
      const snapped = Math.round((clamped - min) / step) * step + min;
      cur = Number(snapped.toFixed(6));
      const pct = max > min ? ((cur - min) / (max - min)) * 100 : 0;
      gauge.style.setProperty('--ui-gauge-pos', `${pct.toFixed(2)}%`);
      gauge.setAttribute('aria-valuenow', String(cur));
      valEl.textContent = fmt(cur);
      if (emit) onChange(cur);
    };
    applyValue(value, false);

    const updateFromClientX = (clientX: number) => {
      const rect = gauge.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      applyValue(min + ratio * (max - min), true);
    };

    gauge.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      gauge.setPointerCapture(e.pointerId);
      gauge.dataset.dragging = 'true';
      this.engine.setInteracting(true);
      updateFromClientX(e.clientX);
    });
    gauge.addEventListener('pointermove', (e) => {
      if (gauge.dataset.dragging !== 'true') return;
      updateFromClientX(e.clientX);
    });
    const endGauge = (e: PointerEvent) => {
      if (gauge.dataset.dragging !== 'true') return;
      try { gauge.releasePointerCapture(e.pointerId); } catch {}
      gauge.dataset.dragging = 'false';
      this.engine.setInteracting(false);
    };
    gauge.addEventListener('pointerup', endGauge);
    gauge.addEventListener('pointercancel', endGauge);

    gauge.addEventListener('dblclick', () => applyValue(defaultValue, true));
    gauge.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); applyValue(cur - step, true); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); applyValue(cur + step, true); }
      else if (e.key === 'Home') { e.preventDefault(); applyValue(min, true); }
      else if (e.key === 'End') { e.preventDefault(); applyValue(max, true); }
    });

    field.append(lbl, gauge, valEl);
    return field;
  }

  /** 标准档位选择器（严格按 design.md §5.2，零裸下拉框） */
  private makeBankField<T extends string>(
    label: string,
    options: ReadonlyArray<readonly [T, string]>,
    active: T,
    onSelect: (val: T) => void
  ): HTMLElement {
    const field = document.createElement('div');
    field.className = 'ui-field';
    field.dataset.stacked = 'true';

    const lbl = document.createElement('span');
    lbl.className = 'ui-field__label';
    lbl.textContent = label;

    const valEl = document.createElement('span');
    valEl.className = 'ui-field__value';
    valEl.textContent = options.find(([k]) => k === active)?.[1] ?? '';

    const bank = document.createElement('div');
    bank.className = 'ui-bank lum-bank-inline';
    for (const [k, text] of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      btn.dataset.active = k === active ? 'true' : 'false';
      btn.addEventListener('click', () => {
        bank.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
          b.dataset.active = b === btn ? 'true' : 'false';
        });
        valEl.textContent = text;
        onSelect(k);
      });
      bank.appendChild(btn);
    }

    field.append(lbl, valEl, bank);
    return field;
  }

  private renderPropsTab(): void {
    const obj = this.objects.find((o) => o.id === this.selectedId);
    if (!obj) {
      const empty = document.createElement('div');
      empty.className = 'lum-empty';
      empty.textContent = this.objects.length === 0 ? '当前为空画布，点右上角「添加」创建模型。' : `共 ${this.objects.length} 个物体，${this.triCount} 个三角面。点击画面或左侧列表选中物体，双击可聚焦。`;
      this.inspectorEl.appendChild(empty);
      return;
    }

    // 01 基础信息
    const d1 = this.makeDrawer('01', '基础信息', obj.modelingTag, true);
    const nameField = document.createElement('div');
    nameField.className = 'ui-field ui-field--key';
    const nameLbl = document.createElement('span');
    nameLbl.className = 'ui-field__label';
    nameLbl.textContent = '名称';
    const nameInput = document.createElement('input');
    nameInput.className = 'lum-text-input';
    nameInput.value = obj.name;
    nameInput.addEventListener('change', () => {
      obj.name = nameInput.value.trim() || obj.name;
      this.renderTree();
    });
    nameField.append(nameLbl, nameInput);
    d1.body.appendChild(nameField);
    const focusBtn = document.createElement('button');
    focusBtn.type = 'button';
    focusBtn.className = 'ui-key';
    focusBtn.innerHTML = '<span class="ui-key__led"></span><span class="ui-key__label">聚焦物体</span>';
    focusBtn.addEventListener('click', () => this.focusObject(obj.id));
    d1.body.appendChild(focusBtn);
    this.inspectorEl.appendChild(d1.root);

    // 02 几何变换
    const d2 = this.makeDrawer('02', '变换与细分', obj.locked ? '锁定' : '', true);
    if (!obj.locked) {
      d2.body.appendChild(this.makeGauge('位置 X', -12, 12, 0.05, obj.position[0], (v) => v.toFixed(2), (v) => {
        obj.position[0] = v; this.syncScene();
      }));
      d2.body.appendChild(this.makeGauge('位置 Y', -6, 10, 0.05, obj.position[1], (v) => v.toFixed(2), (v) => {
        obj.position[1] = v; this.syncScene();
      }));
      d2.body.appendChild(this.makeGauge('位置 Z', -12, 12, 0.05, obj.position[2], (v) => v.toFixed(2), (v) => {
        obj.position[2] = v; this.syncScene();
      }));
      d2.body.appendChild(this.makeGauge('旋转 Y', -180, 180, 1, obj.rotation[1], (v) => `${Math.round(v)}°`, (v) => {
        obj.rotation[1] = v; this.syncScene();
      }));
      d2.body.appendChild(this.makeGauge('缩放', 0.2, 4.0, 0.05, obj.scale[0], (v) => `${v.toFixed(2)}×`, (v) => {
        obj.scale = [v, v, v]; this.syncScene();
      }));
      const subdivKinds: GeometryKind[] = ['sphere', 'cube', 'ring', 'torus', 'cone', 'cylinder', 'icosahedron', 'mobius', 'helix', 'teapot', 'hat', 'torusKnot'];
      if (subdivKinds.includes(obj.kind)) {
        d2.body.appendChild(this.makeGauge('细分数', 6, 64, 2, obj.subdivision, (v) => `${Math.round(v)}`, (v) => {
          obj.subdivision = Math.round(v); this.syncScene();
        }));
      }
    } else {
      const note = document.createElement('p');
      note.className = 'ui-note';
      note.textContent = '该物体已锁定位置，仅可调整材质与纹理。';
      d2.body.appendChild(note);
    }
    this.inspectorEl.appendChild(d2.root);

    // 03 外观与物理材质
    const d3 = this.makeDrawer('03', '材质与纹理', '', true);
    d3.body.appendChild(this.makeBankField<MaterialType>(
      '材质类型',
      [['diffuse', '漫反射'], ['metal', '金属'], ['glass', '折射'], ['emissive', '发光']],
      obj.material === 'planet' ? 'diffuse' : obj.material,
      (m) => {
        obj.material = m;
        if (m === 'emissive' && obj.emission <= 0) obj.emission = 5.0;
        this.syncScene();
        this.renderInspector();
      }
    ));

    const colField = document.createElement('div');
    colField.className = 'ui-field ui-field--key';
    const colLbl = document.createElement('span');
    colLbl.className = 'ui-field__label';
    colLbl.textContent = '基础色';
    const colWrap = document.createElement('div');
    colWrap.className = 'lum-color-wrap';
    const colInput = document.createElement('input');
    colInput.type = 'color';
    colInput.className = 'lum-color-input';
    colInput.value = obj.color;
    const colHex = document.createElement('span');
    colHex.className = 'lum-color-hex';
    colHex.textContent = obj.color.toUpperCase();
    colInput.addEventListener('input', () => {
      obj.color = colInput.value;
      colHex.textContent = obj.color.toUpperCase();
      this.syncScene();
    });
    colWrap.append(colInput, colHex);
    colField.append(colLbl, colWrap);
    d3.body.appendChild(colField);

    if (obj.material !== 'emissive') {
      d3.body.appendChild(this.makeGauge('粗糙度', 0.01, 1.0, 0.01, obj.roughness, (v) => v.toFixed(2), (v) => {
        obj.roughness = v; this.syncScene();
      }));
    }
    if (obj.material === 'glass') {
      d3.body.appendChild(this.makeGauge('折射率', 1.05, 2.42, 0.01, obj.ior, (v) => v.toFixed(2), (v) => {
        obj.ior = v; this.syncScene();
      }));
    }

    d3.body.appendChild(this.makeBankField<TextureMode>(
      '程序纹理',
      [['none', '无'], ['checker', '棋盘'], ['marble', '大理石'], ['wood', '木纹'], ['stone', '砂岩']],
      obj.texture,
      (t) => {
        obj.texture = t;
        this.syncScene();
        this.renderInspector();
      }
    ));

    if (obj.texture !== 'none') {
      d3.body.appendChild(this.makeGauge('凹凸强度', 0, 1.0, 0.02, obj.bumpStrength, (v) => v.toFixed(2), (v) => {
        obj.bumpStrength = v; this.syncScene();
      }));
    }

    if (!obj.locked) {
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ui-key lum-danger-key';
      del.innerHTML = '<span class="ui-key__led"></span><span class="ui-key__label">删除</span>';
      del.addEventListener('click', () => {
        this.objects = this.objects.filter((o) => o.id !== obj.id);
        this.selectedId = null;
        this.syncScene();
        this.renderInspector();
        this.setStatus(`已删除 ${obj.name}`);
      });
      d3.body.appendChild(del);
    }
    this.inspectorEl.appendChild(d3.root);
  }

  private renderRenderTab(): void {
    const styleNames: Record<RenderStyle, string> = {
      realistic: '写实', pixel: '像素', toon: '卡通', oil: '油画', ink: '水墨',
    };
    const d0 = this.makeDrawer('01', '画面风格', styleNames[this.renderParams.style], true);
    d0.body.appendChild(this.makeBankField<RenderStyle>(
      '后处理',
      [['realistic', '写实'], ['pixel', '像素'], ['toon', '卡通'], ['oil', '油画'], ['ink', '水墨']],
      this.renderParams.style,
      (st) => {
        this.renderParams.style = st;
        this.engine.setParams(this.camera, this.renderParams, this.lightParams);
        this.renderInspector();
        this.setStatus(`风格：${styleNames[st]}`);
      }
    ));
    this.inspectorEl.appendChild(d0.root);

    const d1 = this.makeDrawer('02', '渲染参数', `${this.renderParams.maxBounces} 跳`, true);
    d1.body.appendChild(this.makeGauge('弹射次数', 1, 6, 1, this.renderParams.maxBounces, (v) => `${Math.round(v)}`, (v) => {
      this.renderParams.maxBounces = Math.round(v);
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d1.body.appendChild(this.makeGauge('曝光', 0.5, 2.2, 0.02, this.renderParams.exposure, (v) => `${v.toFixed(2)}`, (v) => {
      this.renderParams.exposure = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d1.body.appendChild(this.makeGauge('泛光', 0, 0.8, 0.02, this.renderParams.bloom, (v) => v.toFixed(2), (v) => {
      this.renderParams.bloom = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    this.inspectorEl.appendChild(d1.root);

    const d2 = this.makeDrawer('03', '景深与雾化', '', true);
    d2.body.appendChild(this.makeGauge('景深光圈', 0, 0.25, 0.005, this.renderParams.aperture, (v) => v.toFixed(3), (v) => {
      this.renderParams.aperture = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d2.body.appendChild(this.makeGauge('对焦距离', 1.5, 35, 0.2, this.renderParams.focusDist, (v) => `${v.toFixed(1)} m`, (v) => {
      this.renderParams.focusDist = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d2.body.appendChild(this.makeGauge('雾化浓度', 0, 0.04, 0.001, this.renderParams.fogDensity, (v) => v.toFixed(3), (v) => {
      this.renderParams.fogDensity = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    this.inspectorEl.appendChild(d2.root);
  }

  private renderLightTab(): void {
    const d1 = this.makeDrawer('01', '光照', `${this.lightParams.sunElevation}°`, true);
    d1.body.appendChild(this.makeGauge('主光方位', -180, 180, 1, this.lightParams.sunAzimuth, (v) => `${Math.round(v)}°`, (v) => {
      this.lightParams.sunAzimuth = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d1.body.appendChild(this.makeGauge('主光仰角', 2, 85, 1, this.lightParams.sunElevation, (v) => `${Math.round(v)}°`, (v) => {
      this.lightParams.sunElevation = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d1.body.appendChild(this.makeGauge('主光强度', 0.2, 4.0, 0.05, this.lightParams.sunIntensity, (v) => v.toFixed(2), (v) => {
      this.lightParams.sunIntensity = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d1.body.appendChild(this.makeGauge('面光强度', 0.2, 2.5, 0.05, this.lightParams.areaIntensity, (v) => v.toFixed(2), (v) => {
      this.lightParams.areaIntensity = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    d1.body.appendChild(this.makeGauge('环境光强', 0.1, 2.0, 0.05, this.lightParams.envIntensity, (v) => v.toFixed(2), (v) => {
      this.lightParams.envIntensity = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    this.inspectorEl.appendChild(d1.root);
  }

  private renderCameraTab(): void {
    const d1 = this.makeDrawer('01', '投影', this.camera.projection === 'orthographic' ? '正交' : '透视', true);
    d1.body.appendChild(this.makeBankField<'perspective' | 'orthographic'>(
      '投影方式',
      [['perspective', '透视投影'], ['orthographic', '正交投影']],
      this.camera.projection,
      (m) => this.setProjection(m)
    ));
    d1.body.appendChild(this.makeGauge('视场角', 24, 75, 1, this.camera.fov, (v) => `${Math.round(v)}°`, (v) => {
      this.camera.fov = v;
      this.engine.setParams(this.camera, this.renderParams, this.lightParams);
    }));
    this.inspectorEl.appendChild(d1.root);

    const d2 = this.makeDrawer('02', '预设视角', '', true);
    d2.body.appendChild(this.makeBankField<'default' | 'front' | 'side' | 'top' | 'iso'>(
      '视角预设',
      [['default', '默认'], ['front', '正视'], ['side', '侧视'], ['top', '俯视'], ['iso', '等轴']],
      'default',
      (v) => this.setCameraPreset(v)
    ));
    this.inspectorEl.appendChild(d2.root);
  }

  private setStatus(msg: string): void {
    this.stMsgEl.textContent = msg;
  }
}

new LuminaApp();
