// 声明 ui-system 与页面桥接的全局对象（均为原生脚本，不参与 TS 编译）。

interface UIStore {
  get(key?: string): any;
  set(key: string, value: any): any;
  patch(next: Record<string, any>): void;
  batch(fn: () => void): void;
  subscribe(listener: (state: Record<string, any>, changed: Record<string, any>) => void): () => void;
  snapshot(): Record<string, any>;
}

interface UICommandDef {
  id: string;
  group?: string;
  label?: string;
  keys?: string[];
  run?: (store: UIStore, payload?: any) => void;
  detail?: ((store: UIStore) => string) | string;
  when?: (store: UIStore) => boolean;
  closeLayer?: boolean;
}

interface UIStatic {
  store: UIStore;
  on(event: 'command' | 'layout', listener: (payload: any) => void): () => void;
  register(type: string, factory: (row: any, ctx: any) => Node): void;
  registerCommand(def: UICommandDef): UICommandDef;
  getCommand(id: string): UICommandDef | null;
  execute(command: UICommandDef, payload?: any): boolean;
  displayKey(spec: string): string;
  mount(root?: Document | Element): (() => void) | undefined;
  buildPanel(root: Element, schema: any[], state?: any): (() => void) | undefined;
  setDrawer(groupId: string, open: boolean): void;
  toggleArea(name: string): void;
  toggleFocus(): void;
  openCommandIndex(): void;
  openKeyLedger(): void;
  getLayout(): { topbar: boolean; rack: boolean; ledge: boolean; focus: boolean; drawers: string[] };
}

/** App 暴露给 commands.js / ui.js 的动作桥接 */
interface RTAppBridge {
  addObject(type: string): void;
  removeSelected(): void;
  removeObject(id: string): void;
  selectObject(id: string | null): void;
  setMaterial(type: string): void;
  setColor(hex: string): void;
  setTransform(field: string, value: number): void;
  setSubdivision(value: number): void;
  renameSelected(name: string): void;
  setGizmoMode(mode: 'translate' | 'rotate' | 'scale'): void;
  duplicateObject(): void;
  setVisible(visible: boolean): void;
  focusObject(): void;
  setCameraView(view: string): void;
  resetCamera(): void;
  loadPreset(id: string): void;
  render(): void;
  exportLog(): void;
}

declare global {
  interface Window {
    UI: UIStatic;
    RT_APP: RTAppBridge;
  }
}

export {};
