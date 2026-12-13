import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { Scene } from '../scene/Scene';
import { GameObjectData } from '../scene/GameObject';
import { Logger } from '../utils/Logger';
import { EXP2_GENERATORS, MeshData } from '../models/exp2';

function meshDataToGeometry(data: MeshData): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(data.normals, 3));
  return geo;
}

type MeshMapEntry = {
  object3D: THREE.Object3D;
  outlineHelper?: THREE.LineSegments;
};

/** 与 SceneBuilder.terrainHeight 保持一致的确定性高度场 */
function terrainHeight(x: number, z: number): number {
  return 0.35
    + 0.30 * Math.sin(x * 1.6 + 0.7) * Math.cos(z * 1.4 + 1.1)
    + 0.20 * Math.sin(x * 0.7 + z * 0.9 + 2.3)
    + 0.15 * Math.cos((x - 0.4) * 2.2) * Math.sin((z + 0.3) * 1.8);
}

export class SceneEditor {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene3D: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private orbitControls: OrbitControls;
  private transformControls: TransformControls;
  private raycaster: THREE.Raycaster;
  private gridHelper: THREE.GridHelper;

  private meshMap: Map<string, MeshMapEntry> = new Map();
  private dataScene: Scene;
  /** 当前 Gizmo 吸附的物体 id（拖拽结束写回数据用） */
  private gizmoObjId: string | null = null;

  // 方向光（供外部实时调节）
  private dirLight!: THREE.DirectionalLight;

  // 场景主题：星空 / 地面 / 网格 / 太阳光晕
  private ground!: THREE.Mesh;
  private starField!: THREE.Points;
  private sunGlowSprites: Map<string, THREE.Sprite> = new Map();
  private glowTexture: THREE.CanvasTexture | null = null;
  /** 当前场景主题: 'default' | 'space' | 'sea' */
  private isSpaceTheme: string = 'default';
  /** 黄昏天空球：预览层海景背景（懒创建，sea 主题可见） */
  private seaSkyDome: THREE.Mesh | null = null;
  /** 太阳系主题下位于原点的点光源（代替平行光照亮行星） */
  private sunPointLight!: THREE.PointLight;
  /** 海面 shader 材质（用于每帧更新波浪时间 + 太阳方向） */
  private seaMaterials: THREE.ShaderMaterial[] = [];
  private seaSunDir = new THREE.Vector3(0.85, 0.12, -0.5).normalize();

  // 公转/自转动画累计时间（秒），仅预览层
  private animTime = 0;
  private prevTime = 0;

  // 坐标方向指示器（3D 渲染，跟随相机旋转，透明背景）
  private axesScene: THREE.Scene;
  private axesCamera: THREE.PerspectiveCamera;
  private vpW = 0;
  private vpH = 0;

  constructor(container: HTMLElement, canvas: HTMLCanvasElement, dataScene: Scene) {
    this.container = container;
    this.canvas = canvas;
    this.dataScene = dataScene;

    // 渲染器
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    // 场景
    this.scene3D = new THREE.Scene();
    this.scene3D.background = new THREE.Color(0xc8ccd4);
    this.scene3D.fog = new THREE.Fog(0xc8ccd4, 20, 60);

    // 相机（far 需覆盖远山 z≈-205 与天空球半径 420，否则山被远裁剪面切掉）
    this.camera = new THREE.PerspectiveCamera(50, 2, 0.1, 1200);
    this.camera.position.set(5, 3, 7);
    this.camera.lookAt(0, 0, 0);

    // OrbitControls - 标准映射：左键旋转, 右键平移, 中键缩放, 滚轮缩放
    this.orbitControls = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbitControls.enableDamping = true;
    this.orbitControls.dampingFactor = 0.08;
    this.orbitControls.target.set(0, 0, 0);
    this.orbitControls.minDistance = 1;
    this.orbitControls.maxDistance = 60;
    this.orbitControls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN
    };

    // Raycaster（点击选择用）
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = 600; // 需覆盖远山（z≈-205），否则点选不到山峰

    // 网格（动态 - 随相机距离自动缩放）
    this.gridHelper = new THREE.GridHelper(40, 40, 0x999999, 0xcccccc);
    this.scene3D.add(this.gridHelper);

    // TransformControls（Gizmo 移动/旋转/缩放）
    this.transformControls = new TransformControls(this.camera, this.renderer.domElement);
    this.transformControls.addEventListener('dragging-changed', (event) => {
      this.orbitControls.enabled = !event.value;
    });
    this.transformControls.addEventListener('objectChange', () => {
      this.onGizmoChange();
    });
    // TransformControls 本体是 Controls，视觉部分通过 getHelper() 加入场景
    this.scene3D.add(this.transformControls.getHelper());

    // 环境光 + 半球光（天空/地面双色，解决背光面过暗）
    const ambient = new THREE.AmbientLight(0x888899, 0.5);
    this.scene3D.add(ambient);
    const hemiLight = new THREE.HemisphereLight(0x8899cc, 0x445566, 0.4);
    this.scene3D.add(hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
    this.dirLight.position.set(5, 10, 3);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(512, 512);
    this.dirLight.shadow.camera.near = 0.5;
    this.dirLight.shadow.camera.far = 50;
    this.dirLight.shadow.camera.left = -15;
    this.dirLight.shadow.camera.right = 15;
    this.dirLight.shadow.camera.top = 15;
    this.dirLight.shadow.camera.bottom = -15;
    this.scene3D.add(this.dirLight);

    // 地面
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 30),
      new THREE.ShadowMaterial({ opacity: 0.3 })
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -1;
    this.ground.receiveShadow = true;
    this.scene3D.add(this.ground);

    // 星空（太阳系场景显示）
    this.starField = this.buildStarField();
    this.starField.visible = false;
    this.scene3D.add(this.starField);

    // 太阳点光源（太阳系主题下从原点照亮行星）
    this.sunPointLight = new THREE.PointLight(0xfff0cc, 0, 0, 0);
    this.sunPointLight.position.set(0, 0, 0);
    this.scene3D.add(this.sunPointLight);

    // 坐标方向指示器（3D 渲染，透明背景，跟随主相机旋转）
    this.axesScene = new THREE.Scene();
    this.axesCamera = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
    this.axesCamera.position.set(0, 0, 2.5);
    this.buildAxesGizmo();

    // 事件
    this.setupResize();
    this.resize();
    // Edge/浏览器默认右键菜单阻止；画布右键 → 拾取物体并交 ui.js 弹菜单
    this.canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const me = e as MouseEvent;
      const hits = this.pickObjects(me);
      if (hits.length > 0) {
        this.dataScene.selectObject(hits[0].id);
        window.dispatchEvent(new CustomEvent('rt-contextmenu', {
          detail: { x: me.clientX, y: me.clientY, id: hits[0].id, name: hits[0].name, visible: hits[0].visible }
        }));
      } else {
        window.dispatchEvent(new CustomEvent('rt-contextmenu', { detail: null }));
      }
    }, true);
    window.addEventListener('contextmenu', (e) => {
      if (e.target === this.canvas || (e.target instanceof Node && this.canvas.contains(e.target))) {
        e.preventDefault();
      }
    }, true);
    this.setupPicking();
    this.render();

    // 监听场景数据变化 → 同步网格
    this.dataScene.onChange(() => this.syncScene());
    // 选中变化 → 吸附 / 解除 Gizmo
    this.dataScene.onSelectionChange(() => this.updateSelection());
  }

  private setupResize(): void {
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(this.container);
  }

  resize(): void {
    const rect = this.container.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    if (w <= 0 || h <= 0) return;
    this.vpW = w;
    this.vpH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* ==================== 鼠标交互 ==================== */

  getCanvasPoint(event: MouseEvent): THREE.Vector2 {
    const rect = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  pickObject(event: MouseEvent): { object: GameObjectData | null; point: THREE.Vector3 | null } {
    const ndc = this.getCanvasPoint(event);
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes: THREE.Object3D[] = [];
    this.meshMap.forEach(entry => meshes.push(entry.object3D));
    const intersections = this.raycaster.intersectObjects(meshes, true);
    if (intersections.length > 0) {
      let obj3d = intersections[0].object;
      while (obj3d && !obj3d.userData.objId) obj3d = obj3d.parent!;
      const objId = obj3d?.userData.objId as string | undefined;
      if (objId) {
        const obj = this.dataScene.getObject(objId);
        if (obj) return { object: obj, point: intersections[0].point };
      }
    }
    return { object: null, point: null };
  }

  /** 命中列表（由近到远、去重）：供循环选中与右键菜单使用 */
  pickObjects(event: MouseEvent): GameObjectData[] {
    const ndc = this.getCanvasPoint(event);
    this.raycaster.setFromCamera(ndc, this.camera);
    const meshes: THREE.Object3D[] = [];
    this.meshMap.forEach(entry => meshes.push(entry.object3D));
    const intersections = this.raycaster.intersectObjects(meshes, true);
    const seen = new Set<string>();
    const out: GameObjectData[] = [];
    for (const hit of intersections) {
      let obj3d = hit.object;
      while (obj3d && !obj3d.userData.objId) obj3d = obj3d.parent!;
      const objId = obj3d?.userData.objId as string | undefined;
      if (objId && !seen.has(objId)) {
        seen.add(objId);
        const obj = this.dataScene.getObject(objId);
        if (obj) out.push(obj);
      }
    }
    return out;
  }

  /** 画布点选：位移阈值区分「点击选择」与「拖拽相机/Gizmo」 */
  private setupPicking(): void {
    let downX = 0, downY = 0, downTime = 0;
    const lastPick = { x: -1e9, y: -1e9, index: 0 };
    this.canvas.addEventListener('pointerdown', (e) => {
      downX = e.clientX;
      downY = e.clientY;
      downTime = performance.now();
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      if (this.transformControls.dragging) return;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      const dt = performance.now() - downTime;
      if (dist > 4 || dt > 400) return; // 是拖拽或长按，不是点击
      const hits = this.pickObjects(e);
      const ids = hits.map(o => o.id);
      const nearLast = Math.hypot(e.clientX - lastPick.x, e.clientY - lastPick.y) < 6;
      if (nearLast && ids.length > 0) {
        lastPick.index = (lastPick.index + 1) % ids.length; // 循环选中：由近到远
      } else {
        lastPick.index = 0;
      }
      lastPick.x = e.clientX;
      lastPick.y = e.clientY;
      this.dataScene.selectObject(ids.length > 0 ? ids[lastPick.index] : null);
    });

    // 双击聚焦选中物体
    this.canvas.addEventListener('dblclick', (e) => {
      const pick = this.pickObject(e);
      if (pick.object) {
        this.dataScene.selectObject(pick.object.id);
        this.focusObject(pick.object.id);
      }
    });

    // 键盘微调：方向键按 Gizmo 模式微调选中物体（焦点在输入框时跳过）
    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
                     target.isContentEditable)) return;
      if (!this.dataScene.getSelected()) return;
      if (this.transformControls.dragging) return;

      const shift = e.shiftKey;
      const mode = this.transformControls.getMode();
      let axis: 'x' | 'y' | 'z' | null = null;
      let amount = 0;

      if (mode === 'rotate') {
        // 旋转模式：←→ 绕 Y ±5°，↑↓ 绕 X ±5°，Shift+↑↓ 绕 Z ±5°
        if (e.key === 'ArrowLeft') { axis = 'y'; amount = -5; }
        else if (e.key === 'ArrowRight') { axis = 'y'; amount = 5; }
        else if (e.key === 'ArrowUp' && shift) { axis = 'z'; amount = 5; }
        else if (e.key === 'ArrowDown' && shift) { axis = 'z'; amount = -5; }
        else if (e.key === 'ArrowUp') { axis = 'x'; amount = 5; }
        else if (e.key === 'ArrowDown') { axis = 'x'; amount = -5; }
      } else if (mode === 'scale') {
        // 缩放模式：方向键整体 ±0.1（axis 仅作占位）
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { axis = 'x'; amount = -0.1; }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { axis = 'x'; amount = 0.1; }
      } else {
        // 移动模式：←→ X ±0.1，↑↓ Z ±0.1，Shift+↑↓ Y ±0.1
        if (e.key === 'ArrowLeft') { axis = 'x'; amount = -0.1; }
        else if (e.key === 'ArrowRight') { axis = 'x'; amount = 0.1; }
        else if (e.key === 'ArrowUp' && shift) { axis = 'y'; amount = 0.1; }
        else if (e.key === 'ArrowDown' && shift) { axis = 'y'; amount = -0.1; }
        else if (e.key === 'ArrowUp') { axis = 'z'; amount = 0.1; }
        else if (e.key === 'ArrowDown') { axis = 'z'; amount = -0.1; }
      }

      if (!axis) return;
      e.preventDefault();
      this.nudgeSelected(axis, amount, mode);
    });
  }

  /** 按 Gizmo 模式微调选中物体 */
  nudgeSelected(axis: 'x' | 'y' | 'z', amount: number, mode: string): void {
    const sel = this.dataScene.getSelected();
    if (!sel) return;
    if (mode === 'rotate') {
      const rot = sel.rotation;
      this.dataScene.updateTransform(sel.id, undefined, { [axis]: rot[axis] + amount } as Partial<GameObjectData['rotation']>);
    } else if (mode === 'scale') {
      const s = Math.max(0.1, sel.scale.x + amount);
      this.dataScene.updateTransform(sel.id, undefined, undefined, { x: s, y: s, z: s });
    } else {
      const pos = sel.position;
      this.dataScene.updateTransform(sel.id, { [axis]: pos[axis] + amount } as Partial<GameObjectData['position']>);
    }
  }

  /** 选中变化：吸附/解除 Gizmo，并更新选中高亮 */
  private updateSelection(): void {
    const sel = this.dataScene.getSelected();
    const entry = sel ? this.meshMap.get(sel.id) : undefined;
    if (entry && entry.object3D && !sel!.locked) {
      this.gizmoObjId = sel!.id;
      this.transformControls.attach(entry.object3D);
    } else {
      // 未选中，或预设锁定物体：不挂 Gizmo，防止拖动改乱参考构图
      this.gizmoObjId = null;
      this.transformControls.detach();
    }
    this.applySelectionHighlight(sel ? sel.id : null);
  }

  /** 选中高亮：在物体固有色自发光基础上叠加微弱高亮，不覆盖原有 emissive */
  private applySelectionHighlight(selectedId: string | null): void {
    for (const [id, entry] of this.meshMap) {
      entry.object3D.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          const mat = child.material as THREE.MeshStandardMaterial;
          if (!('emissive' in mat)) return; // 太阳/自定义 Shader 材质无 emissive，跳过
          // 首次访问时记录基色自发光，之后只做叠加，避免选中/取消选中把固有色抹掉
          if (!child.userData.baseEmissive) {
            child.userData.baseEmissive = mat.emissive.clone();
          }
          const base = child.userData.baseEmissive as THREE.Color;
          const active = id === selectedId;
          mat.emissive = active
            ? base.clone().add(new THREE.Color(0x223344))
            : base.clone();
        }
      });
    }
  }

  /** Gizmo 拖拽结束：把预览层变换反向写回数据层 */
  private onGizmoChange(): void {
    if (!this.gizmoObjId) return;
    const entry = this.meshMap.get(this.gizmoObjId);
    if (!entry) return;
    const t = entry.object3D;
    this.dataScene.updateTransform(
      this.gizmoObjId,
      { x: t.position.x, y: t.position.y, z: t.position.z },
      {
        x: THREE.MathUtils.radToDeg(t.rotation.x),
        y: THREE.MathUtils.radToDeg(t.rotation.y),
        z: THREE.MathUtils.radToDeg(t.rotation.z),
      },
      { x: t.scale.x, y: t.scale.y, z: t.scale.z }
    );
  }

  /** 供底部属性栏切换 Gizmo 模式 */
  setTransformMode(mode: 'translate' | 'rotate' | 'scale'): void {
    this.transformControls.setMode(mode);
  }

  /* ==================== 场景同步 ==================== */

  syncScene(): void {
    const sceneObjIds = new Set(this.dataScene.objects.map(o => o.id));

    // 移除多余的 mesh
    for (const [id] of this.meshMap) {
      if (!sceneObjIds.has(id)) {
        this.removeMesh(id);
      }
    }

    // 添加/更新 mesh
    for (const obj of this.dataScene.objects) {
      this.upsertMesh(obj);
    }
    // 太阳系 vs 普通场景主题
    this.applySceneTheme();
    // 注意：updateSelection() 不再在此调用，改为由 onSelectionChange 触发
    // 避免 Gizmo 拖拽结束后 syncScene 重新 attach 导致物体丢失
  }

  private removeMesh(id: string): void {
    const entry = this.meshMap.get(id);
    if (!entry) return;
    entry.object3D.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const m = child.material as THREE.ShaderMaterial;
        if (m && m.uniforms && m.uniforms.u_time) {
          this.seaMaterials = this.seaMaterials.filter(x => x !== m);
        }
      }
    });
    this.scene3D.remove(entry.object3D);
    if (entry.outlineHelper) this.scene3D.remove(entry.outlineHelper);
    this.meshMap.delete(id);
    this.sunGlowSprites.delete(id);
  }

  private upsertMesh(obj: GameObjectData): void {
    let entry = this.meshMap.get(obj.id);
    const geometryChanged = entry && entry.object3D.userData.subdivision !== obj.subdivision;
    if (!entry || geometryChanged) {
      if (entry) this.removeMesh(obj.id);
      const object3D = this.createMesh(obj);
      object3D.userData.objId = obj.id;
      object3D.userData.subdivision = obj.subdivision;
      this.scene3D.add(object3D);
      entry = { object3D };
      this.meshMap.set(obj.id, entry);
    }
    // 同步变换
    const t = entry.object3D;
    t.position.set(obj.position.x, obj.position.y, obj.position.z);
    t.rotation.set(
      THREE.MathUtils.degToRad(obj.rotation.x),
      THREE.MathUtils.degToRad(obj.rotation.y),
      THREE.MathUtils.degToRad(obj.rotation.z)
    );
    t.scale.set(obj.scale.x, obj.scale.y, obj.scale.z);
    t.visible = obj.visible;

    // 更新材质外观
    this.updateMeshAppearance(entry.object3D, obj);
  }

  private createMesh(obj: GameObjectData): THREE.Object3D {
    let geometry: THREE.BufferGeometry;
    const sub = Math.max(1, Math.min(96, Math.round(obj.subdivision || 1)));
    switch (obj.type) {
      case 'sphere':
        geometry = new THREE.SphereGeometry(0.5, sub, Math.max(4, Math.round(sub / 2)));
        break;
      case 'cube':
        geometry = new THREE.BoxGeometry(1, 1, 1, sub, sub, sub);
        break;
      case 'plane':
        geometry = new THREE.PlaneGeometry(2, 2, sub, sub);
        geometry.rotateX(-Math.PI / 2); // XY→XZ 水平面, 与光追 buildPlane 一致
        break;
      case 'cylinder':
        geometry = new THREE.CylinderGeometry(0.5, 0.5, 1.5, sub);
        break;
      case 'capsule':
        geometry = new THREE.CapsuleGeometry(0.5, 1.0, Math.max(4, Math.round(sub / 4)), sub);
        break;
      case 'planet':
        geometry = new THREE.SphereGeometry(0.5, sub, Math.max(4, Math.round(sub / 2)));
        break;
      case 'ring':
        geometry = new THREE.RingGeometry(0.6, 1.0, Math.max(4, Math.round(sub)));
        geometry.rotateX(-Math.PI / 2); // XY → XZ 水平环带，与光追 buildRing 一致
        break;
      case 'terrain': {
        geometry = new THREE.PlaneGeometry(2, 2, sub, sub);
        geometry.rotateX(-Math.PI / 2); // XY → XZ 水平面
        const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
        if (obj.anchor) {
          // 山锚点：高斯主峰（与 path-tracer.frag seaTerrainHeight 的 exp(-r²·2.0) 对齐）
          // + 脊状起伏：避免纯高斯形成规则圆锥，峰线出现峰谷与锯齿山脊。
          // 全部用确定性三角函数实现（无随机数，重复加载结果一致）。
          const seed = obj.position.x * 0.37 + obj.position.z * 0.61;
          for (let i = 0; i < posAttr.count; i++) {
            const x = posAttr.getX(i);
            const z = posAttr.getZ(i);
            const g = Math.exp(-(x * x + z * z) * 2.0);
            // ridged：1-|noise| 在 0..1 间形成脊线
            const n1 = Math.sin(x * 5.1 + z * 3.3 + seed) * 0.5
                     + Math.sin(x * 9.7 - z * 6.1 + seed * 1.7) * 0.3
                     + Math.sin(x * 17.3 + z * 13.7 - seed) * 0.2;
            const ridge = 1.0 - Math.abs(n1);
            const n2 = Math.sin(x * 12.7 - z * 8.9 + seed * 2.3) * 0.5
                     + Math.sin(x * 21.1 + z * 17.3) * 0.5;
            // 主轮廓：脊线抬高峰、谷线压低鞍部；g 作衰减保证山脚收敛到 0
            const h = g * (0.62 + 0.62 * ridge) + g * n2 * 0.10;
            posAttr.setY(i, Math.max(0, h));
          }
        } else {
          for (let i = 0; i < posAttr.count; i++) {
            posAttr.setY(i, terrainHeight(posAttr.getX(i), posAttr.getZ(i)));
          }
        }
        posAttr.needsUpdate = true;
        geometry.computeVertexNormals();
        break;
      }
      case 'teapot':
        geometry = meshDataToGeometry(EXP2_GENERATORS.teapot());
        break;
      case 'hat':
        geometry = meshDataToGeometry(EXP2_GENERATORS.hat());
        break;
      case 'torusKnot':
        geometry = meshDataToGeometry(EXP2_GENERATORS.torusKnot());
        break;
      case 'gearTrain':
        geometry = meshDataToGeometry(EXP2_GENERATORS.gearTrain());
        break;
      default:
        geometry = new THREE.SphereGeometry(0.5, sub, Math.max(4, Math.round(sub / 2)));
    }
    const material = this.createPreviewMaterial(obj);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = obj.materialType !== 'emissive' && obj.materialType !== 'sea'; // 太阳与海面（自定义 Shader）不投影
    mesh.receiveShadow = true;

    // 太阳日冕光晕：作为子对象跟随太阳
    if (obj.materialType === 'emissive') {
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.makeGlowTexture(),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const s = Math.max(obj.scale.x, obj.scale.y, obj.scale.z) || 1;
      glow.scale.set(s * 3, s * 3, 1);
      glow.userData.baseScale = s * 3;
      mesh.add(glow);
      this.sunGlowSprites.set(obj.id, glow);
    }
    return mesh;
  }

  /** 预览层材质：漫反射/镜面/透明走标准光照；太阳/行星用程序化纹理 */
  private createPreviewMaterial(obj: GameObjectData): THREE.Material {
    // 程序化锚点（山与海）实体化，所见即所得：
    // 海面 = 波纹 ShaderMaterial（菲涅尔+高光+距离雾，与设计文档 §7 一致）；
    // 山 = 高斯单峰实体网格（与 raymarch 山峰位置/高度/半径对齐）。
    if (obj.anchor) {
      if (obj.materialType === 'sea') return this.createSeaMaterial(obj);
      if (obj.type === 'terrain') {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(obj.color),
          roughness: 0.85,
          metalness: 0.0,
          fog: false, // 远山保持本色（山距 55~95 超出雾程，否则整座被雾染成橙色）
          // 极弱自发光：逆光下山体呈深色剪影，仅保留一丝固有色避免死黑
          emissive: new THREE.Color(obj.color).multiplyScalar(0.10),
        });
      }
      // 其他锚点兜底：线框参考
      return new THREE.MeshBasicMaterial({
        color: new THREE.Color(obj.color),
        wireframe: true,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
    }
    if (obj.materialType === 'emissive') {
      const tex = this.makeSunTexture();
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xfff2cc });
      mat.toneMapped = false; // 太阳保持高亮，不受 ACES 压暗
      return mat;
    }
    if (obj.materialType === 'planet') {
      const tex = this.makePlanetTexture(obj.color, obj.id);
      return new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.85,
        metalness: 0.05,
        // 微弱自发光模拟大气/星光散射，避免背阳面全黑
        emissive: new THREE.Color(obj.color).multiplyScalar(0.32),
      });
    }
    if (obj.materialType === 'sea') {
      return this.createSeaMaterial(obj);
    }
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(obj.color),
      roughness: 0.6,
      metalness: 0.1,
    });
  }

  private updateMeshAppearance(object3D: THREE.Object3D, obj: GameObjectData): void {
    object3D.traverse((child: THREE.Object3D) => {
      if (child instanceof THREE.Mesh) {
        // 程序化锚点（山与海）实体化：按类型更新对应材质
        if (obj.anchor) {
          if (obj.materialType === 'sea') {
            const sm = child.material as THREE.ShaderMaterial;
            if (sm.uniforms && sm.uniforms.u_waterColor) {
              (sm.uniforms.u_waterColor.value as THREE.Color).set(obj.color);
            }
            return;
          }
          if (obj.type === 'terrain') {
            const mat = child.material as THREE.MeshStandardMaterial;
            mat.color.set(obj.color);
            return;
          }
          const bm = child.material as THREE.MeshBasicMaterial;
          if (bm.color) bm.color.set(obj.color);
          return;
        }
        // 太阳（自发光）：MeshBasicMaterial，仅更新色调
        if (obj.materialType === 'emissive') {
          const basic = child.material as THREE.MeshBasicMaterial;
          basic.color.set(obj.color);
          basic.needsUpdate = true;
          return;
        }
        // 行星：程序化纹理随颜色重建
        if (obj.materialType === 'planet') {
          const std = child.material as THREE.MeshStandardMaterial;
          const oldMap = std.map;
          std.map = this.makePlanetTexture(obj.color, obj.id);
          std.emissive = new THREE.Color(obj.color).multiplyScalar(0.32);
          std.needsUpdate = true;
          if (oldMap) oldMap.dispose();
          return;
        }
        // 海面：更新水体色
        if (obj.materialType === 'sea') {
          const sm = child.material as THREE.ShaderMaterial;
          if (sm.uniforms && sm.uniforms.u_waterColor) {
            (sm.uniforms.u_waterColor.value as THREE.Color).set(obj.color);
          }
          return;
        }
        const mat = child.material as THREE.MeshStandardMaterial;
        mat.color.set(obj.color);
        switch (obj.materialType) {
          case 'diffuse':
            mat.roughness = 0.6;
            mat.metalness = 0.1;
            mat.transparent = false;
            mat.opacity = 1;
            mat.depthWrite = true;
            mat.side = THREE.FrontSide;
            break;
          case 'specular':
            mat.roughness = 0.05;
            mat.metalness = 0.3;    // 不用 1.0（无 envMap 时纯金属=全黑）
            mat.transparent = false;
            mat.opacity = 1;
            mat.depthWrite = true;
            mat.side = THREE.FrontSide;
            break;
          case 'transparent':
            mat.roughness = 0.1;
            mat.metalness = 0.05;
            mat.transparent = true;
            mat.opacity = 0.4;
            mat.depthWrite = false;      // 不通写深度，让背面可见
            mat.side = THREE.DoubleSide; // 渲染正面+背面
            break;
        }
        mat.needsUpdate = true;
      }
    });
  }

  /* ==================== 坐标指示器 ==================== */

  private buildAxesGizmo(): void {
    const len = 0.7, headLen = 0.18, headW = 0.08;
    const tip = len + headLen; // 0.88

    // X（红）Y（绿）Z（蓝）三色箭头
    this.axesScene.add(new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 0),
      tip, 0xff4444, headLen, headW
    ));
    this.axesScene.add(new THREE.ArrowHelper(
      new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 0),
      tip, 0x44cc44, headLen, headW
    ));
    this.axesScene.add(new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 0),
      tip, 0x4488ff, headLen, headW
    ));

    // 原点白色小球
    this.axesScene.add(new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    ));

    // XYZ 文字标签（Sprite）
    const labelOffset = 0.15;
    this.axesScene.add(this.makeLabel('X', '#ff4444', new THREE.Vector3( tip + labelOffset, 0, 0)));
    this.axesScene.add(this.makeLabel('Y', '#44cc44', new THREE.Vector3( 0, tip + labelOffset, 0)));
    this.axesScene.add(this.makeLabel('Z', '#4488ff', new THREE.Vector3( 0, 0, tip + labelOffset)));
  }

  private makeLabel(text: string, color: string, position: THREE.Vector3): THREE.Sprite {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.font = 'bold 72px "Iosevka", "LXGW WenKai", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, size / 2, size / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(position);
    sprite.scale.set(0.35, 0.35, 1);
    return sprite;
  }

  /* ==================== 太阳系预览层 ==================== */

  /** 星空：随机星点分布在大球壳上 */
  private buildStarField(): THREE.Points {
    const count = 2600;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      // 球面均匀随机
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const r = 70 + Math.random() * 30;
      const s = Math.sqrt(1 - u * u);
      positions[i * 3] = r * s * Math.cos(theta);
      positions[i * 3 + 1] = r * u;
      positions[i * 3 + 2] = r * s * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff, size: 0.6, sizeAttenuation: true,
      map: this.makeStarPointTexture(),
      transparent: true, opacity: 0.9, depthWrite: false,
      alphaTest: 0.02,
    });
    return new THREE.Points(geo, mat);
  }

  /** 星点圆斑纹理：让 Points 显示为圆形亮点而非方形 */
  private starPointTexture: THREE.CanvasTexture | null = null;
  private makeStarPointTexture(): THREE.CanvasTexture {
    if (this.starPointTexture) return this.starPointTexture;
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.75, 'rgba(255,255,255,0.25)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    this.starPointTexture = new THREE.CanvasTexture(canvas);
    return this.starPointTexture;
  }

  /** 行星表面：程序化 fBm 色带纹理（Canvas 生成，自转时可见表面移动） */
  private makePlanetTexture(hex: string, seedStr: string): THREE.CanvasTexture {
    const w = 256, h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const base = new THREE.Color(hex);
    // 用 id 生成确定性种子
    let seed = 0;
    for (let i = 0; i < seedStr.length; i++) seed = (seed * 31 + seedStr.charCodeAt(i)) & 0xffff;

    const noise = (x: number, y: number): number => {
      const v = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453;
      return v - Math.floor(v);
    };
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const u = i / w, v = j / h;
        // 多层噪声 + 纬向色带
        const n1 = noise(u * 6, v * 4);
        const n2 = noise(u * 12 + 7.3, v * 8 + 3.1);
        const n3 = noise(u * 24 + 1.7, v * 16 + 8.9);
        let n = n1 * 0.5 + n2 * 0.3 + n3 * 0.2;
        // 木星式纬向条纹
        const bands = Math.sin(v * Math.PI * 7 + n * 2.2) * 0.5 + 0.5;
        const banded = 0.35 + 0.65 * (n * 0.55 + bands * 0.45);
        const o = (j * w + i) * 4;
        img.data[o] = Math.min(255, Math.round(base.r * 255 * banded));
        img.data[o + 1] = Math.min(255, Math.round(base.g * 255 * banded));
        img.data[o + 2] = Math.min(255, Math.round(base.b * 255 * banded));
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /** 太阳表面：亮黄 + 颗粒状米粒组织 */
  private makeSunTexture(): THREE.CanvasTexture {
    const w = 256, h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const noise = (x: number, y: number): number => {
      const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      return v - Math.floor(v);
    };
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const u = i / w, v = j / h;
        const n1 = noise(u * 18, v * 10);
        const n2 = noise(u * 40 + 5.1, v * 22 + 2.7);
        const n3 = noise(u * 80 + 9.9, v * 44 + 6.3);
        const n = n1 * 0.5 + n2 * 0.32 + n3 * 0.18;
        const grain = 0.82 + 0.36 * n;
        const o = (j * w + i) * 4;
        img.data[o] = Math.min(255, Math.round(255 * grain));
        img.data[o + 1] = Math.min(255, Math.round(232 * grain));
        img.data[o + 2] = Math.min(255, Math.round(180 * grain));
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /** 太阳日冕光晕：径向渐变 sprite 纹理（懒加载缓存） */
  private makeGlowTexture(): THREE.CanvasTexture {
    if (this.glowTexture) return this.glowTexture;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,240,210,0.85)');
    g.addColorStop(0.25, 'rgba(255,210,140,0.45)');
    g.addColorStop(0.6, 'rgba(255,160,80,0.14)');
    g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    this.glowTexture = new THREE.CanvasTexture(canvas);
    this.glowTexture.colorSpace = THREE.SRGBColorSpace;
    return this.glowTexture;
  }

  /**
   * 银河背景：懒加载 + 缓存（太阳系太空主题）
   * 贴图：public/textures/milkyway_gen_2k.png
   * = scripts/gen_milkyway.py 程序化生成（黑深空 + 银河带 + 星点，确定性种子，无版权依赖）。
   */
  private galaxyTexture: THREE.Texture | null = null;
  private galaxyLoading = false;

  private ensureGalaxyBackground(): void {
    if (this.galaxyTexture) {
      this.scene3D.background = this.galaxyTexture;
      return;
    }
    // 加载期间用深色占位
    this.scene3D.background = new THREE.Color(0x05070d);
    if (this.galaxyLoading) return;
    this.galaxyLoading = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      // 贴图 milkyway_gen_2k.png（scripts/gen_milkyway.py 程序化生成）：
      // 全图即天球（v=0 顶行=天顶、v=0.5 赤道=银河带），直接整体作为背景，
      // 无需裁带。原 dikhololo_night 无银河星带（0-40% 为无星灰蓝天空），已弃用。
      const tex = new THREE.CanvasTexture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.mapping = THREE.EquirectangularReflectionMapping;
      this.galaxyTexture = tex;
      if (this.isSpaceTheme === 'space') this.scene3D.background = tex;
    };
    img.onerror = () => { /* 加载失败保持深色占位 */ };
    img.src = '/textures/milkyway_gen_2k.png';
  }

  /** 太阳系 vs 海景 vs 普通场景主题：背景/雾/网格/地面/星空 */
  private applySceneTheme(): void {
    const objs = this.dataScene.objects;
    const theme = objs.some(o => o.materialType === 'emissive') ? 'space'
      : objs.some(o => o.materialType === 'sea') ? 'sea' : 'default';
    if (theme === this.isSpaceTheme) return;
    this.isSpaceTheme = theme;
    if (theme === 'space') {
      if (this.seaSkyDome) this.seaSkyDome.visible = false;
      this.ensureGalaxyBackground();
      this.scene3D.fog = null;
      this.gridHelper.visible = false;
      this.ground.visible = false;
      this.starField.visible = true;
      this.dirLight.intensity = 0;
      this.sunPointLight.intensity = 6;
    } else if (theme === 'sea') {
      // 黄昏：程序化天空球（与渲染端 seaSky 对齐：暖橙地平线 → 深蓝天顶 + 太阳光晕），
      // 让锚点线框有剪影氛围可读；海面自带波纹着色，参考网格出戏，关闭
      if (!this.seaSkyDome) {
        this.seaSkyDome = this.buildSeaSkyDome();
        this.scene3D.add(this.seaSkyDome);
      }
      this.seaSkyDome.visible = true;
      this.scene3D.background = null;
      // 距离雾（设计文档 §7）：海面 MeshStandardMaterial 远处渐入地平线暖橙色；
      // 天空球为自定义 ShaderMaterial（默认不受 fog 影响），不受此设置干扰
      this.scene3D.fog = new THREE.Fog(0xfa8f47, 14, 40);
      this.gridHelper.visible = false;
      this.ground.visible = false; // 海面实体 ShaderMaterial 已覆盖，且渲染端海面无限延伸，隐藏参考地面
      this.starField.visible = false;
      this.dirLight.intensity = 1.0;
      this.sunPointLight.intensity = 0;
    } else {
      if (this.seaSkyDome) this.seaSkyDome.visible = false;
      this.scene3D.background = new THREE.Color(0xc8ccd4);
      this.scene3D.fog = new THREE.Fog(0xc8ccd4, 20, 60);
      this.gridHelper.visible = true;
      this.ground.visible = true;
      this.starField.visible = false;
      this.dirLight.intensity = 1.0;
      this.sunPointLight.intensity = 0;
    }
  }

  /** 黄昏天空球：预览层海景背景（大球 BackSide + 竖直渐变 shader） */
  private buildSeaSkyDome(): THREE.Mesh {
    // 半径 420：需包住远山（z≈-205）且小于相机 far(1200)；depthWrite=false 不影响山体遮挡
    const geo = new THREE.SphereGeometry(420, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { uSunDir: { value: new THREE.Vector3(0.24, 0.05, -0.969).normalize() } },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float t = clamp(d.y, 0.0, 1.0);
          // 三段渐变。注意：Three.js 对 ShaderMaterial 输出做线性→sRGB 转换，
          // 所以这里必须写【线性值】= 参考色sRGB^2.2，否则会被二次提亮成惨白。
          //   地平线 (253,230,152)sRGB → 线性 (0.98,0.79,0.32)
          //   中段云带 (235,209,174)   → 线性 (0.83,0.65,0.42)
          //   天顶暖棕 (184,154,104)   → 线性 (0.48,0.32,0.13)
          vec3 horizonC = vec3(0.98, 0.79, 0.32);
          vec3 midC     = vec3(0.83, 0.65, 0.42);
          vec3 topC     = vec3(0.48, 0.32, 0.13);
          // 0..0.12 由地平线过渡到浅米，0.12..1 由浅米过渡到暖棕
          vec3 sky = mix(horizonC, midC, smoothstep(0.0, 0.12, t));
          sky = mix(sky, topC, smoothstep(0.10, 0.85, t));
          // 太阳光晕：压低太阳高度后，光晕沿地平线铺开成一片暖金
          float sd = max(dot(d, uSunDir), 0.0);
          float glow = pow(sd, 12.0) * 0.30 + pow(sd, 90.0) * 0.55 + pow(sd, 1200.0) * 2.2;
          sky += vec3(1.0, 0.86, 0.58) * glow;
          // 海平面以下：与海面远雾同色，避免海面平面远端与天空球之间出现色带/硬边
          vec3 seaCol = horizonC;
          vec3 col = d.y < 0.0 ? seaCol : sky;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -10;
    return mesh;
  }

  /** 加载预设后重置相机取景 */
  framePreset(id: string): void {
    if (id === 'solar') {
      this.camera.position.set(16, 7, 16);
      this.orbitControls.target.set(0, 0, 0);
    } else if (id === 'sea') {
      // 参考画面复刻机位：低机位（水面附近）近乎平视，地平线落在画面中部偏下，
      // 天空约占上 55%、海面下 45%，太阳贴着地平线 → 拉出长条金色光路。
      // 注：设计文档 T3 原写 (0.5,3,9)→(0,-0.2,-6)（俯角 11.6°，海面占 2/3），
      // 与用户提供的参考效果图不一致，此处以参考图为准。
      this.camera.position.set(0.5, 1.6, 9);
      this.orbitControls.target.set(0, 1.45, -14);
    } else if (id === 'exp2') {
      // 实验二物体：横排陈列，正面平视
      this.camera.position.set(0, 2.2, 10);
      this.orbitControls.target.set(0, 0.6, 0);
    } else {
      this.camera.position.set(5, 3, 7);
      this.orbitControls.target.set(0, 0, 0);
    }
    this.orbitControls.update();
  }

  /** 相机机位切换（右侧「相机」页签）：只移动相机，不改动场景物体 */
  setCameraView(view: string): void {
    if (view === 'solar-panorama') {
      this.camera.position.set(16, 7, 16);
      this.orbitControls.target.set(0, 0, 0);
    } else if (view === 'solar-closeup') {
      // 贴近太阳：距离 ≈ 太阳直径（3.2）× 2 ≈ 6.4，能看到日冕与表面起伏
      this.camera.position.set(4.5, 1.2, 4.5);
      this.orbitControls.target.set(0, 0, 0);
    } else if (view === 'sea-cinematic') {
      // 与 framePreset('sea') 一致的参考复刻机位
      this.camera.position.set(0.5, 1.6, 9);
      this.orbitControls.target.set(0, 1.45, -14);
    } else if (view === 'free') {
      // 自由相机：保持当前机位，交给 OrbitControls 漫游
    }
    this.orbitControls.update();
  }

  /** 双击聚焦：相机对准物体包围盒中心，保持方向、拉近到合适距离 */
  focusObject(id: string): void {
    const entry = this.meshMap.get(id);
    if (!entry || !entry.object3D) return;
    const box = new THREE.Box3().setFromObject(entry.object3D);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() * 0.5, 0.4);
    const dir = this.camera.position.clone().sub(center);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0.4, 1);
    dir.normalize();
    const dist = Math.max(radius * 2.6, 1.2);
    this.orbitControls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.orbitControls.update();
  }

  /** 相机前方指定距离的生成点（新物体不重叠，U13） */
  spawnPoint(distance: number): { x: number; y: number; z: number } {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const p = this.camera.position.clone().addScaledVector(dir, distance);
    return { x: p.x, y: p.y, z: p.z };
  }

  /** 重置相机到默认视角（属性页签「场景总览」快捷按钮） */
  resetCamera(): void {
    this.camera.position.set(5, 3, 7);
    this.orbitControls.target.set(0, 0, 0);
    this.orbitControls.update();
  }

  /** 每帧把选中物体世界坐标投影为屏幕坐标，通知 ui.js 更新悬浮信息卡 */
  private updateInfoCard(): void {
    const sel = this.dataScene.getSelected();
    const entry = sel ? this.meshMap.get(sel.id) : undefined;
    if (!sel || !entry || !entry.object3D) {
      window.dispatchEvent(new CustomEvent('rt-info', { detail: null }));
      return;
    }
    const box = new THREE.Box3().setFromObject(entry.object3D);
    const center = box.isEmpty()
      ? entry.object3D.position.clone()
      : box.getCenter(new THREE.Vector3());
    const v = center.clone().project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    let detail: { id: string; x: number; y: number } | null = null;
    if (v.z <= 1) {
      // 投影到视口内并钳制到边界（信息卡约 100×28，留余量防溢出到侧栏）
      const px = rect.left + (v.x * 0.5 + 0.5) * rect.width;
      const py = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
      detail = {
        id: sel.id,
        x: Math.min(Math.max(px, rect.left + 8), rect.right - 108),
        y: Math.min(Math.max(py, rect.top + 8), rect.bottom - 36),
      };
    }
    window.dispatchEvent(new CustomEvent('rt-info', { detail }));
  }

  /* ==================== 渲染循环 ==================== */

  private render = (): void => {
    requestAnimationFrame(this.render);

    const now = performance.now();
    const deltaSec = this.prevTime > 0 ? Math.min((now - this.prevTime) / 1000, 0.05) : 0;
    this.prevTime = now;
    if (deltaSec > 0) this.animTime += deltaSec;

    this.orbitControls.update();

    // 公转/自转动画（仅预览层；Gizmo 拖拽期间暂停，避免与数据写回互相打架）
    this.updateOrbitAnimation(deltaSec);

    // 太阳日冕光晕呼吸动画
    this.updateSunGlowAnimation(deltaSec);

    // 海面波浪时间推进
    for (const m of this.seaMaterials) m.uniforms.u_time.value = this.animTime;

    // 动态网格：随相机距离自动缩放
    this.updateDynamicGrid();

    // 选中物体悬浮信息卡（投影到屏幕坐标）
    this.updateInfoCard();

    // 主场景
    this.renderer.autoClear = true;
    this.renderer.render(this.scene3D, this.camera);

    // 右上角坐标指示器（透明背景，中心圆点始终固定不动）
    if (this.vpW > 0 && this.vpH > 0) {
      const margin = 12;
      const gizmoSize = Math.round(Math.min(this.vpW, this.vpH) * 0.14);
      const x = this.vpW - gizmoSize - margin;
      const y = this.vpH - gizmoSize - margin;

      // axesCamera 绕原点轨道，始终 lookAt 原点 → 中心圆点不动
      const rotQ = this.camera.quaternion;
      this.axesCamera.position.set(0, 0, 2.5).applyQuaternion(rotQ);
      this.axesCamera.up.set(0, 1, 0).applyQuaternion(rotQ);
      this.axesCamera.lookAt(0, 0, 0);

      this.renderer.autoClear = false;
      this.renderer.setViewport(x, y, gizmoSize, gizmoSize);
      this.renderer.setScissor(x, y, gizmoSize, gizmoSize);
      this.renderer.setScissorTest(true);
      this.renderer.render(this.axesScene, this.axesCamera);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, this.vpW, this.vpH);
    }
  };

  /** 公转/自转动画：仅作用于预览层网格，不改写数据层 */
  private updateOrbitAnimation(deltaSec: number): void {
    if (deltaSec <= 0) return;
    const hasAnimation = this.dataScene.objects.some(o => o.orbit || o.spinSpeed);
    if (!hasAnimation) return;
    if (this.transformControls.dragging) return;

    const world = new Map<string, THREE.Vector3>();
    // 两遍处理：保证带 parentId 的对象在父对象就位后再计算
    for (let pass = 0; pass < 2; pass++) {
      for (const obj of this.dataScene.objects) {
        const mesh = this.meshMap.get(obj.id);
        if (!obj.orbit) {
          if (mesh && !world.has(obj.id)) world.set(obj.id, mesh.object3D.position.clone());
          continue;
        }
        const parent = obj.orbit.parentId ? world.get(obj.orbit.parentId) : undefined;
        const center = parent ?? new THREE.Vector3(0, 0, 0);
        const angle = THREE.MathUtils.degToRad(obj.orbit.phase + obj.orbit.speed * this.animTime);
        const pos = new THREE.Vector3(
          center.x + obj.orbit.radius * Math.cos(angle),
          center.y,
          center.z + obj.orbit.radius * Math.sin(angle)
        );
        world.set(obj.id, pos);
        if (mesh) mesh.object3D.position.copy(pos);
      }
    }

    // 自转
    for (const obj of this.dataScene.objects) {
      if (!obj.spinSpeed) continue;
      const mesh = this.meshMap.get(obj.id);
      if (mesh) mesh.object3D.rotateY(THREE.MathUtils.degToRad(obj.spinSpeed) * deltaSec);
    }
  }

  /**
   * 海面预览材质（设计文档 §7：ShaderMaterial 菲涅尔 + 波纹 + 高光 + 距离雾）。
   * 本机浏览器 WebGL 是软件渲染器，片段阶段的内置 uniform（cameraPosition/viewMatrix）
   * 取值异常导致逐片段菲涅尔/反射计算错误。故把全部光照计算放在【顶点着色器】完成
   * （Gouraud 插值），片段着色器只输出插值颜色：
   * - 顶点阶段 viewMatrix/modelMatrix 已验证可靠（gl_Position 正常）
   * - 自定义 uniform（u_horizon/u_zenith/u_sunDir/u_sunColor/u_waterColor/u_time）
   *   由 Three.js WebGLUniforms 上传，顶点/片段共用
   * 海面网格 72×72 顶点密集，Gouraud 插值视觉平滑。
   */
  private createSeaMaterial(obj: GameObjectData): THREE.ShaderMaterial {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        u_time: { value: 0 },
        // 全部按【线性值】配置（= 参考色 sRGB^2.2），Three.js 输出时再转回 sRGB
        u_waterColor: { value: new THREE.Color().setRGB(0.023, 0.007, 0.001) }, // 参考暗部 (44,26,12)
        u_horizon: { value: new THREE.Color(0.98, 0.79, 0.32) },  // 参考地平线 (253,230,152)
        u_zenith: { value: new THREE.Color(0.48, 0.32, 0.13) },   // 参考天顶 (184,154,104)
        u_sunDir: { value: this.seaSunDir.clone() },
        u_sunColor: { value: new THREE.Color(1.0, 0.62, 0.16) },  // 光路金色（线性）
      },
      vertexShader: `
        uniform float u_time;
        varying vec3 vWXZ;   // 世界坐标 xz（片元算波面法线）
        varying vec3 vVW;    // 世界空间视线方向（指向相机）
        varying float vDist; // 到相机距离
        float waveH(vec2 p) {
          return sin(p.x * 0.16 + u_time * 1.05) * 0.30
               + sin(p.y * 0.23 + u_time * 0.75) * 0.22
               + sin((p.x + p.y) * 0.11 - u_time * 0.55) * 0.26
               + sin(p.x * 0.34 - u_time * 1.55) * 0.10
               + sin(p.y * 0.42 + u_time * 2.05) * 0.07;
        }
        void main() {
          vec4 wpBase = modelMatrix * vec4(position, 1.0);
          float h = waveH(wpBase.xz);
          vec3 pos = position;
          pos.y += h; // scale.y = 1，局部 y 位移即世界 y 位移（波峰轮廓）
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          vec4 mv = viewMatrix * wp;
          vWXZ = wp.xyz;
          // cameraPosition 在顶点阶段可靠（片段阶段才异常），这里算好传下去
          vVW = cameraPosition - wp.xyz;
          vDist = length(mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float u_time;
        uniform vec3 u_waterColor;
        uniform vec3 u_horizon;
        uniform vec3 u_zenith;
        uniform vec3 u_sunDir;
        uniform vec3 u_sunColor;
        varying vec3 vWXZ;
        varying vec3 vVW;
        varying float vDist;

        // 波面高度（世界坐标，与顶点同族但多两档细波用于高光闪烁）
        float waveH(vec2 p) {
          return sin(p.x * 0.16 + u_time * 1.05) * 0.30
               + sin(p.y * 0.23 + u_time * 0.75) * 0.22
               + sin((p.x + p.y) * 0.11 - u_time * 0.55) * 0.26
               + sin(p.x * 0.34 - u_time * 1.55) * 0.10
               + sin(p.y * 0.42 + u_time * 2.05) * 0.07
               + sin(p.x * 1.30 + p.y * 0.90 + u_time * 2.6) * 0.022
               + sin(p.y * 1.70 - u_time * 3.1) * 0.015;
        }

        void main() {
          vec2 p = vWXZ.xz;
          // 解析导数 → 波面法线（世界空间，逐像素，不受顶点密度限制）
          float e = 0.05;
          float hx = waveH(p + vec2(e, 0.0));
          float hz = waveH(p + vec2(0.0, e));
          float h0 = waveH(p);
          vec3 N = normalize(vec3(-(hx - h0) / e, 1.0, -(hz - h0) / e));

          vec3 V = normalize(vVW);
          float cosT = max(dot(V, N), 0.0);
          // 菲涅尔 F0 = ((1-1.33)/(1+1.33))^2 = 0.02（GLSL pow 不接受负底数，用常量）
          float r0 = 0.0198;
          float F = r0 + (1.0 - r0) * pow(1.0 - cosT, 5.0);
          vec3 R = reflect(-V, N);
          float t = clamp(R.y, 0.0, 1.0);
          vec3 refl = mix(u_horizon, u_zenith, pow(t, 0.65));
          // 太阳光路（参考画面的核心特征）：
          // 太阳贴近海平面时，反射向量与太阳方向夹角极小，形成一条从地平线铺到近处的
          // 金色光带；宽频项给出整条带子的底色，窄频项给出波峰上的碎金闪点。
          vec3 sunDir = normalize(u_sunDir);
          float rs = max(dot(R, sunDir), 0.0);
          float band = pow(rs, 6.0) * 0.30 + pow(rs, 42.0) * 0.55 + pow(rs, 400.0) * 1.6;
          // 水体：暗褐，波峰略亮（参考画面远离太阳处近黑棕 44,26,12）
          vec3 water = u_waterColor * (0.85 + 0.55 * clamp(h0 * 0.9 + 0.5, 0.0, 1.0));
          vec3 col = mix(water, refl, F * 0.55) + u_sunColor * band;
          // 距离雾：远处融入地平线亮金
          float fog = smoothstep(60.0, 240.0, vDist) * 0.85;
          col = mix(col, u_horizon, fog);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    mat.side = THREE.DoubleSide;
    this.seaMaterials.push(mat);
    return mat;
  }

  /** 更新海面太阳方向（由 App 在光照变化时调用，与光追层保持一致） */
  setSeaSun(x: number, y: number, z: number): void {
    this.seaSunDir.set(x, y, z).normalize();
    for (const m of this.seaMaterials) {
      (m.uniforms.u_sunDir.value as THREE.Vector3).copy(this.seaSunDir);
    }
    // 天空球的太阳光晕方向同步，否则光晕位置与海面高光对不上
    if (this.seaSkyDome) {
      const mat = this.seaSkyDome.material as THREE.ShaderMaterial;
      if (mat.uniforms && mat.uniforms.uSunDir) {
        (mat.uniforms.uSunDir.value as THREE.Vector3).copy(this.seaSunDir);
      }
    }
  }

  /** 太阳日冕光晕呼吸动画 */
  private updateSunGlowAnimation(deltaSec: number): void {
    if (this.sunGlowSprites.size === 0 || deltaSec <= 0) return;
    const pulse = 1 + 0.09 * Math.sin(this.animTime * 2.2);
    for (const [, glow] of this.sunGlowSprites) {
      const base = glow.userData.baseScale as number;
      if (!base) continue;
      const s = base * pulse;
      glow.scale.set(s, s, 1);
    }
  }

  private updateDynamicGrid(): void {
    // 网格固定在原点，是世界的坐标参考系
    // 尺寸基于相机到视线目标(target)的距离：旋转时不变，缩放时平滑变化
    const dist = this.camera.position.distanceTo(this.orbitControls.target);
    const targetSize = Math.max(10, Math.ceil(Math.pow(dist, 1.3) * 2.5));
    const prevSize = (this.gridHelper.userData.gridSize as number) || targetSize;
    // 指数平滑，避免旋转/平移时网格大小突变
    const smoothSize = prevSize + (targetSize - prevSize) * 0.15;
    // 仅当平滑后的尺寸与当前差异 ≥0.5 时才重建，确保变化细腻连续
    if (Math.abs(prevSize - smoothSize) < 0.5) return;
    const size = Math.round(smoothSize);
    const divisions = Math.max(10, Math.min(80, Math.round(size * 0.8)));
    this.gridHelper.userData.gridSize = size;

    this.scene3D.remove(this.gridHelper);
    const mats = Array.isArray(this.gridHelper.material) ? this.gridHelper.material : [this.gridHelper.material];
    mats.forEach(m => m.dispose());
    this.gridHelper.geometry.dispose();
    this.gridHelper = new THREE.GridHelper(size, divisions, 0x999999, 0xcccccc);
    this.gridHelper.userData.gridSize = size;
    this.scene3D.add(this.gridHelper);
  }

  /** 导出相机状态（供光追引擎使用） */
  getCameraState(): { position: THREE.Vector3; target: THREE.Vector3; up: THREE.Vector3; fov: number; aspect: number } {
    // 从 Three.js 相机世界矩阵中提取真正的 up 向量（OrbitControls 会改变相机朝向）
    this.camera.updateMatrixWorld();
    const r = new THREE.Vector3(), u = new THREE.Vector3(), f = new THREE.Vector3();
    this.camera.matrixWorld.extractBasis(r, u, f);
    Logger.info('Three.js', 'extractBasis right=(' + r.x.toFixed(3) + ',' + r.y.toFixed(3) + ',' + r.z.toFixed(3) + ')'
      + ' up=(' + u.x.toFixed(3) + ',' + u.y.toFixed(3) + ',' + u.z.toFixed(3) + ')'
      + ' forward=(' + f.x.toFixed(3) + ',' + f.y.toFixed(3) + ',' + f.z.toFixed(3) + ')'
      + ' rightX=' + (r.x > 0 ? 'RIGHT(+)' : 'LEFT(-)'));
    return {
      position: this.camera.position.clone(),
      target: this.orbitControls.target.clone(),
      up: u,
      fov: this.camera.fov,
      aspect: this.camera.aspect
    };
  }

  /** 实时更新方向光朝向（供 UI 滑块调用） */
  setLightDirection(x: number, y: number, z: number): void {
    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    const dist = 12;
    this.dirLight.position.set(x / len * dist, y / len * dist, z / len * dist);
  }

  dispose(): void {
    this.renderer.dispose();
  }
}
