import { GameObjectData } from './GameObject';

export class Scene {
  objects: GameObjectData[] = [];
  selectedId: string | null = null;
  private _idCounter = 0;

  private listeners: Array<() => void> = [];
  private selListeners: Array<() => void> = [];

  onChange(cb: () => void) {
    this.listeners.push(cb);
  }

  onSelectionChange(cb: () => void) {
    this.selListeners.push(cb);
  }

  private notify() {
    for (const cb of this.listeners) cb();
  }

  private notifySelection() {
    for (const cb of this.selListeners) cb();
  }

  /** 从快照恢复场景（用于 localStorage 持久化） */
  restoreSnapshot(objects: GameObjectData[], nextId: number): void {
    this.objects = objects;
    this._idCounter = nextId;
    this.selectedId = objects.length > 0 ? objects[objects.length - 1].id : null;
    this.notify();
    if (!this.selectedId) this.notifySelection();
  }

  get idCounter(): number { return this._idCounter; }

  addObject(type: GameObjectData['type'], name?: string, position?: { x: number; y: number; z: number }): GameObjectData {
    const typeNames: Record<string, string> = {
      sphere: '球体', cube: '立方体', plane: '平面',
      cylinder: '圆柱', capsule: '胶囊体',
      planet: '行星', ring: '行星环', terrain: '地形',
      teapot: '茶壶', hat: '墨西哥帽', torusKnot: '环面纽结', gearTrain: '齿轮组'
    };
    // 曲面几何体默认细分度（数值越大越平滑，三角形越多）
    const defaultSubdivision: Record<GameObjectData['type'], number> = {
      sphere: 32,
      cube: 1,
      plane: 1,
      cylinder: 24,
      capsule: 16,
      planet: 32,
      ring: 48,
      terrain: 48,
      teapot: 8, hat: 24, torusKnot: 1, gearTrain: 1,
    };
    const obj: GameObjectData = {
      id: `obj_${++this._idCounter}`,
      name: name || `${typeNames[type]}_${this._idCounter}`,
      type,
      position: position
        ? { x: position.x, y: position.y, z: position.z }
        : { x: 0, y: (type === 'plane' || type === 'terrain') ? -1 : 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      subdivision: defaultSubdivision[type],
      materialType: 'diffuse',
      color: '#ffffff',
      visible: true,
    };
    this.objects.push(obj);
    this.selectedId = obj.id;
    this.notify();
    return obj;
  }

  removeObject(id: string): void {
    const idx = this.objects.findIndex(o => o.id === id);
    if (idx === -1) return;
    this.objects.splice(idx, 1);
    if (this.selectedId === id) {
      this.selectedId = this.objects.length > 0 ? this.objects[this.objects.length - 1].id : null;
    }
    this.notify();
  }

  selectObject(id: string | null): void {
    this.selectedId = id;
    this.notifySelection();
    this.notify();
  }

  getSelected(): GameObjectData | null {
    if (!this.selectedId) return null;
    return this.objects.find(o => o.id === this.selectedId) || null;
  }

  getObject(id: string): GameObjectData | undefined {
    return this.objects.find(o => o.id === id);
  }

  updateTransform(
    id: string,
    pos?: Partial<GameObjectData['position']>,
    rot?: Partial<GameObjectData['rotation']>,
    scl?: Partial<GameObjectData['scale']>
  ): void {
    const obj = this.getObject(id);
    if (!obj) return;
    if (pos) Object.assign(obj.position, pos);
    if (rot) Object.assign(obj.rotation, rot);
    if (scl) Object.assign(obj.scale, scl);
    this.notify();
  }

  updateMaterial(id: string, materialType: GameObjectData['materialType'], color?: string): void {
    const obj = this.getObject(id);
    if (!obj) return;
    obj.materialType = materialType;
    if (color !== undefined) obj.color = color;
    this.notify();
  }

  updateSubdivision(id: string, subdivision: number): void {
    const obj = this.getObject(id);
    if (!obj) return;
    // 按类型限定最大细分度，防止 TDR (GPU 暴力遍历三角形)
    // cube:   12×N² 三角形 → max 32 (12,288 tris)
    // plane:   2×N² 三角形 → max 48 ( 4,608 tris)
    // 曲面物体: max 96 (原值不变)
    const typeMax: Record<GameObjectData['type'], number> = {
      cube: 32, plane: 48, sphere: 96, cylinder: 96, capsule: 96,
      planet: 96, ring: 96, terrain: 96,
      teapot: 16, hat: 48, torusKnot: 1, gearTrain: 1,
    };
    const max = typeMax[obj.type] ?? 96;
    obj.subdivision = Math.max(1, Math.min(max, Math.round(subdivision)));
    this.notify();
  }

  renameObject(id: string, newName: string): void {
    const obj = this.getObject(id);
    if (!obj) return;
    const trimmed = newName.trim();
    if (trimmed.length === 0) return;
    obj.name = trimmed;
    this.notify();
  }

  cloneObject(id: string): GameObjectData | null {
    const src = this.getObject(id);
    if (!src) return null;
    const copy: GameObjectData = JSON.parse(JSON.stringify(src));
    copy.id = `obj_${++this._idCounter}`;
    copy.name = `${src.name}_副本`;
    copy.position = {
      x: src.position.x + 0.8,
      y: src.position.y,
      z: src.position.z,
    };
    this.objects.push(copy);
    this.selectedId = copy.id;
    this.notify();
    return copy;
  }

  setVisible(id: string, visible: boolean): void {
    const obj = this.getObject(id);
    if (!obj) return;
    obj.visible = visible;
    this.notify();
  }
}
