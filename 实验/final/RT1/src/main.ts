// 顺序敏感：先挂载 ui-system（设置 window.UI），再注册命令与面板，最后启动 App。
import '../../../../ui-system/system.js';
import '../../../../ui-system/system.css';
import '../page.css';
import '../commands.js';
import '../ui.js';
import { App } from './App';

const app = new App();
app.init();

// 暴露给 commands.js / ui.js 的动作桥接
window.RT_APP = {
  addObject: (type: string) => app.addObject(type),
  removeSelected: () => app.removeSelected(),
  removeObject: (id: string) => app.removeObject(id),
  selectObject: (id: string | null) => app.selectObject(id),
  setMaterial: (type: string) => app.setMaterial(type),
  setColor: (hex: string) => app.setColor(hex),
  setTransform: (field: string, value: number) => app.setTransform(field, value),
  setSubdivision: (value: number) => app.setSubdivision(value),
  renameSelected: (name: string) => app.renameSelected(name),
  setGizmoMode: (mode: 'translate' | 'rotate' | 'scale') => app.setGizmoMode(mode),
  duplicateObject: () => app.duplicateObject(),
  setVisible: (visible: boolean) => app.setVisible(visible),
  focusObject: () => app.focusObject(),
  setCameraView: (view: string) => app.setCameraView(view),
  resetCamera: () => app.resetCamera(),
  loadPreset: (id: string) => app.loadPreset(id),
  render: () => app.render(),
  exportLog: () => { void app.exportLog(); },
};
