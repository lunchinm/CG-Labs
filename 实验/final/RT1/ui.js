/*
 * ui.js
 * 界面装配：顶栏下拉菜单、左栏层级、底部属性栏、渲染设置浮层、状态文本。
 * 视觉与行为由 ui-system/system.js 提供，这里只描述“有哪些内容与交互”。
 */

(function () {
  'use strict';

  var store = UI.store;

  function q(selector) {
    return document.querySelector(selector);
  }

  function h(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (value === null || value === undefined) return;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key === 'dataset') Object.assign(node.dataset, value);
        else if (key === 'style') Object.assign(node.style, value);
        else if (key.indexOf('on') === 0 && typeof value === 'function') {
          node.addEventListener(key.slice(2).toLowerCase(), value);
        } else node.setAttribute(key, value);
      });
    }
    (children || []).forEach(function (child) {
      if (child === null || child === undefined) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  var TYPE_LABEL = {
    sphere: '球体', cube: '立方体', plane: '平面', cylinder: '圆柱', capsule: '胶囊体',
    planet: '行星', ring: '行星环', terrain: '地形',
    teapot: '茶壶', hat: '墨西哥帽', torusKnot: '环面纽结', gearTrain: '齿轮组'
  };
  var TYPE_SUB_MAX = {
    cube: 32, plane: 48, sphere: 96, cylinder: 96, capsule: 96,
    planet: 96, ring: 96, terrain: 96,
    teapot: 16, hat: 48, torusKnot: 1, gearTrain: 1
  };
  var MATERIALS = [
    ['diffuse', '漫反射'], ['specular', '镜面'], ['transparent', '透明'],
    ['emissive', '发光'], ['planet', '行星'], ['sea', '海面']
  ];

  var gizmoMode = 'translate';

  function findSelected(objects, id) {
    if (!id) return null;
    for (var i = 0; i < objects.length; i += 1) {
      if (objects[i].id === id) return objects[i];
    }
    return null;
  }

  // ---------------------------------------------------------------- 左栏层级

  function renderHierarchy() {
    var host = q('[data-ui="hierarchy"]');
    if (!host) return;
    host.textContent = '';
    var objects = store.get('objects') || [];
    var selectedId = store.get('selectedId');

    if (!objects.length) {
      host.appendChild(h('div', { class: 'rt-hierarchy__empty', text: '场景为空，请添加物体' }));
      return;
    }

    var list = h('div', { class: 'rt-hierarchy' });
    objects.forEach(function (obj) {
      var hidden = obj.visible === false;
      var eye = h('button', {
        type: 'button', class: 'rt-hierarchy__eye', text: hidden ? '◌' : '👁',
        title: hidden ? '显示' : '隐藏',
        'aria-label': hidden ? '显示' : '隐藏',
        onclick: function (event) {
          event.stopPropagation();
          if (window.RT_APP) window.RT_APP.setVisible(hidden);
        }
      });
      var del = h('button', {
        type: 'button', class: 'rt-hierarchy__del', text: '×', title: '删除',
        onclick: function (event) {
          event.stopPropagation();
          if (window.RT_APP) window.RT_APP.removeObject(obj.id);
        }
      });
      list.appendChild(h('div', {
        class: 'rt-hierarchy__item',
        dataset: { selected: obj.id === selectedId ? 'true' : 'false', hidden: hidden ? 'true' : 'false' },
        title: '单击选中 · 双击聚焦',
        onclick: function () { if (window.RT_APP) window.RT_APP.selectObject(obj.id); },
        ondblclick: function () {
          if (window.RT_APP) {
            window.RT_APP.selectObject(obj.id);
            window.RT_APP.focusObject();
          }
        }
      }, [
        h('span', { class: 'rt-hierarchy__dot' }),
        h('span', { class: 'rt-hierarchy__type', text: TYPE_LABEL[obj.type] || obj.type }),
        h('span', { class: 'rt-hierarchy__name', text: obj.name }),
        eye,
        del
      ]));
    });
    host.appendChild(list);
  }

  // ---------------------------------------------------------------- 底部属性栏

  function vecCell(axis, value, cat, obj, locked) {
    var isRot = cat === 'rotation';
    var key = { position: 'pos', rotation: 'rot', scale: 'scl' }[cat];
    return h('div', { class: 'cell' }, [
      h('b', { text: axis.toUpperCase() }),
      h('input', {
        type: 'number', value: String(value),
        step: isRot ? '1' : '0.1',
        'aria-label': cat + ' ' + axis.toUpperCase(),
        disabled: locked ? 'true' : null,
        onchange: function (event) {
          var val = parseFloat(event.target.value);
          if (Number.isNaN(val)) return;
          if (window.RT_APP) window.RT_APP.setTransform(key + '.' + axis, val);
        }
      })
    ]);
  }

  function vecGroup(title, cat, obj, locked) {
    return h('div', { class: 'ui-bottom__group' }, [
      h('span', { class: 'ui-bottom__label', text: title }),
      h('div', { class: 'ui-bottom__vec' }, [
        vecCell('x', obj[cat].x, cat, obj, locked),
        vecCell('y', obj[cat].y, cat, obj, locked),
        vecCell('z', obj[cat].z, cat, obj, locked)
      ])
    ]);
  }

  function renderSelected(obj) {
    var locked = obj.locked === true;
    var frag = document.createDocumentFragment();

    // 锁定提示：预设场景内容不允许修改材质/参数
    if (locked) {
      frag.appendChild(h('p', {
        class: 'ui-props__hint',
        text: '预设内容已锁定：材质、颜色、变换、细分不可修改'
      }));
    }

    // 名称 + 删除
    frag.appendChild(h('div', { class: 'ui-bottom__group' }, [
      h('span', { class: 'ui-bottom__label', text: '名称' }),
      h('input', {
        class: 'ui-bottom__name', type: 'text', value: obj.name,
        'aria-label': '物体名称',
        disabled: locked ? 'true' : null,
        onchange: function (event) { if (window.RT_APP) window.RT_APP.renameSelected(event.target.value); }
      }),
      h('button', {
        type: 'button', class: 'ui-bottom__del', text: '×', title: '删除',
        onclick: function () { if (window.RT_APP) window.RT_APP.removeObject(obj.id); }
      })
    ]));

    // Gizmo 模式
    var gizmo = h('div', { class: 'ui-bottom__gizmo' });
    [['translate', '移动'], ['rotate', '旋转'], ['scale', '缩放']].forEach(function (entry) {
      gizmo.appendChild(h('button', {
        type: 'button', text: entry[1],
        dataset: { active: gizmoMode === entry[0] ? 'true' : 'false' },
        disabled: locked ? 'true' : null,
        onclick: function () {
          gizmoMode = entry[0];
          if (window.RT_APP) window.RT_APP.setGizmoMode(entry[0]);
          renderProps();
        }
      }));
    });
    frag.appendChild(h('div', { class: 'ui-bottom__group' }, [
      h('span', { class: 'ui-bottom__label', text: 'Gizmo' }),
      gizmo
    ]));

    // 变换
    frag.appendChild(vecGroup('位置', 'position', obj, locked));
    frag.appendChild(vecGroup('旋转', 'rotation', obj, locked));
    frag.appendChild(vecGroup('缩放', 'scale', obj, locked));

    // 材质 + 颜色
    var mat = h('div', { class: 'ui-bottom__mat' });
    MATERIALS.forEach(function (entry) {
      mat.appendChild(h('button', {
        type: 'button', text: entry[1],
        dataset: { active: obj.materialType === entry[0] ? 'true' : 'false' },
        disabled: locked ? 'true' : null,
        onclick: function () {
          if (window.RT_APP) window.RT_APP.setMaterial(entry[0]);
          renderBottomBar();
        }
      }));
    });
    frag.appendChild(h('div', { class: 'ui-bottom__group' }, [
      h('span', { class: 'ui-bottom__label', text: '材质' }),
      mat,
      h('input', {
        class: 'ui-bottom__color', type: 'color', value: obj.color || '#ffffff',
        'aria-label': '物体颜色',
        disabled: locked ? 'true' : null,
        onchange: function (event) { if (window.RT_APP) window.RT_APP.setColor(event.target.value); }
      }),
      h('span', { class: 'ui-bottom__hex', text: obj.color || '#ffffff' })
    ]));

    // 细分：ui-system 的 .ui-gauge 组件（禁止原生 input[type=range]）
    var subMax = TYPE_SUB_MAX[obj.type] || 96;
    var sub = obj.subdivision || 1;
    // 同步当前选中物体的细分数到 store，作为 gauge 的数据源（值相同则跳过，避免选中即重建几何）
    if (store.get('subdivision') !== sub) store.set('subdivision', sub);
    var subGauge = h('div', {
      class: 'ui-gauge' + (locked ? ' ui-gauge--locked' : ''),
      dataset: {
        ui: 'gauge', min: '1', max: String(subMax), step: '1', digits: '0',
        value: String(sub)
      },
      tabindex: locked ? '-1' : '0', role: 'slider',
      'aria-valuemin': '1', 'aria-valuemax': String(subMax), 'aria-label': '三角形细分',
      'aria-disabled': locked ? 'true' : null,
      style: locked ? { pointerEvents: 'none', opacity: '0.45' } : null
    }, [
      h('div', { class: 'ui-gauge__track' }),
      h('div', { class: 'ui-gauge__fill' }),
      h('div', { class: 'ui-gauge__thumb' }),
      h('div', { class: 'ui-gauge__ticks' }, Array.from({ length: 9 }, function () { return h('span'); }))
    ]);
    // 标准 ui-field 结构：data-bind 让 UI.sync 能刷新刻度与读数
    var subField = h('div', { class: 'ui-field', dataset: { bind: 'subdivision' } }, [
      h('span', { class: 'ui-field__label', text: '细分' }),
      subGauge,
      h('span', { class: 'ui-field__value', text: String(sub) })
    ]);
    // UI.sync(root) 只扫描 root 的后代，不含 root 自身，所以套一层无标记容器
    var subWrap = h('div', { class: 'rt-props__wrap' }, [subField]);
    frag.appendChild(subWrap);
    // 绑定拖拽行为（ui-system 导出的组件工厂）；数值写回 store.subdivision，
    // store 订阅侧再转发给场景，保证“store 是唯一数据源”。锁定物体不绑定。
    if (!locked) UI.bindGauge(subGauge, { id: 'subdivision', min: 1, max: subMax, step: 1 });
    UI.sync(subWrap, store.get());

    return frag;
  }

  function renderLedger() {
    var state = store.get();
    var objects = state.objects || [];
    var selected = findSelected(objects, state.selectedId);
    var hint = selected ? '已选中 ' + selected.name : '就绪 - 请添加物体';
    var tierLabel = ['光线投射', 'Whitted', '路径追踪'][Number(state.renderTier) || 2];
    var frag = document.createDocumentFragment();
    var grid = h('div', { class: 'ui-bottom__ledger' });
    [
      ['物体', String(state.objectCount !== undefined ? state.objectCount : objects.length)],
      ['三角形', String(state.triangleCount || 0)],
      ['渲染', String(state.renderMode || '就绪')],
      ['模式', tierLabel],
      ['提示', hint]
    ].forEach(function (entry) {
      grid.appendChild(h('div', { class: 'cell' }, [
        h('label', { text: entry[0] }),
        h('span', { text: entry[1] })
      ]));
    });
    frag.appendChild(grid);
    return frag;
  }

  function renderBottomBar() {
    var host = q('[data-ui="bottom"]');
    if (!host) return;
    host.textContent = '';
    host.appendChild(renderLedger());
  }

  // ---------------------------------------------------------------- 右侧面板

  function renderProps() {
    var host = q('[data-right-panel="props"]');
    if (!host) return;
    host.textContent = '';
    var objects = store.get('objects') || [];
    var selected = findSelected(objects, store.get('selectedId'));
    if (selected) {
      host.appendChild(renderSelected(selected));
    } else {
      var state = store.get();
      var overview = h('div', { class: 'ui-props__overview' });
      overview.appendChild(h('p', { class: 'ui-props__stat', text: '物体 ' + (state.objectCount !== undefined ? state.objectCount : objects.length) + ' 个' }));
      overview.appendChild(h('p', { class: 'ui-props__stat', text: '三角形 ' + (state.triangleCount || 0) + ' 个' }));
      overview.appendChild(h('div', { class: 'ui-props__actions' }, [
        h('button', {
          type: 'button', class: 'ui-props__action', text: '清空场景',
          onclick: function () {
            var cmd = UI.getCommand('scene.clear');
            if (cmd) UI.execute(cmd);
          }
        }),
        h('button', {
          type: 'button', class: 'ui-props__action', text: '重置相机',
          onclick: function () { if (window.RT_APP) window.RT_APP.resetCamera(); }
        })
      ]));
      overview.appendChild(h('p', { class: 'ui-props__hint', text: '点击视口物体或左栏条目以编辑属性' }));
      host.appendChild(overview);
    }
  }

  function renderCamera() {
    var host = q('[data-right-panel="camera"]');
    if (!host) return;
    host.textContent = '';
    var wrap = h('div', { class: 'ui-cam' });
    [
      ['全景', 'solar-panorama', '太阳系 · 俯瞰全轨道（9）'],
      ['太阳特写', 'solar-closeup', '太阳系 · 贴近太阳（0）'],
      ['电影机位', 'sea-cinematic', '山与海 · 还原参考构图（[）'],
      ['自由相机', 'free', '任意场景 · OrbitControls 漫游（]）']
    ].forEach(function (entry) {
      wrap.appendChild(h('button', {
        type: 'button', class: 'ui-cam__btn', text: entry[0],
        title: entry[2],
        onclick: function () {
          if (window.RT_APP) window.RT_APP.setCameraView(entry[1]);
        }
      }));
    });
    wrap.appendChild(h('p', { class: 'ui-cam__note', text: '机位按钮只移动相机，不改动场景物体。' }));
    host.appendChild(wrap);
  }

  function initRightTabs() {
    var tabs = document.querySelectorAll('[data-right-tab]');
    var panels = document.querySelectorAll('[data-right-panel]');
    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        var target = tab.dataset.rightTab;
        tabs.forEach(function (t) { t.dataset.active = t === tab ? 'true' : 'false'; });
        panels.forEach(function (p) { p.hidden = p.dataset.rightPanel !== target; });
      });
    });
  }

  function switchRightTab(name) {
    var tab = q('[data-right-tab="' + name + '"]');
    if (tab) tab.click();
  }

  function initContextMenu() {
    var menu = h('div', { class: 'ui-ctx', hidden: 'true' });
    document.body.appendChild(menu);

    function close() { menu.hidden = true; }

    function item(label, danger, fn) {
      return h('button', {
        type: 'button',
        class: 'ui-ctx__item' + (danger ? ' ui-ctx__item--danger' : ''),
        text: label,
        onclick: function () { close(); fn(); }
      });
    }

    window.addEventListener('rt-contextmenu', function (event) {
      var detail = event.detail;
      if (!detail) { close(); return; }
      menu.textContent = '';
      menu.appendChild(item('重命名', false, function () {
        switchRightTab('props');
        setTimeout(function () {
          var input = q('[data-right-panel="props"] .ui-bottom__name');
          if (input) { input.focus(); input.select(); }
        }, 0);
      }));
      menu.appendChild(item('复制', false, function () {
        if (window.RT_APP) window.RT_APP.duplicateObject();
      }));
      menu.appendChild(item(detail.visible === false ? '显示' : '隐藏', false, function () {
        if (window.RT_APP) window.RT_APP.setVisible(detail.visible === false);
      }));
      menu.appendChild(item('聚焦', false, function () {
        if (window.RT_APP) window.RT_APP.focusObject();
      }));
      menu.appendChild(item('删除', true, function () {
        if (window.RT_APP) window.RT_APP.removeObject(detail.id);
      }));
      menu.style.left = Math.min(detail.x, window.innerWidth - 168) + 'px';
      menu.style.top = Math.min(detail.y, window.innerHeight - 184) + 'px';
      menu.hidden = false;
    });

    document.addEventListener('pointerdown', function (event) {
      if (!menu.hidden && !menu.contains(event.target)) close();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') close();
    });
  }

  function initInfoCard() {
    var card = h('div', { class: 'ui-info', hidden: 'true' });
    document.body.appendChild(card);

    window.addEventListener('rt-info', function (event) {
      var detail = event.detail;
      if (!detail) { card.hidden = true; return; }
      var obj = findSelected(store.get('objects') || [], detail.id);
      if (!obj || obj.visible === false) { card.hidden = true; return; }
      card.textContent = '';
      card.appendChild(h('span', {
        class: 'ui-info__label',
        text: (TYPE_LABEL[obj.type] || obj.type) + ' ' + obj.name
      }));
      card.appendChild(h('button', {
        type: 'button', class: 'ui-info__btn', text: '👁', title: '切换显隐',
        onclick: function () { if (window.RT_APP) window.RT_APP.setVisible(false); }
      }));
      card.appendChild(h('button', {
        type: 'button', class: 'ui-info__btn', text: '⧉', title: '复制',
        onclick: function () { if (window.RT_APP) window.RT_APP.duplicateObject(); }
      }));
      card.appendChild(h('button', {
        type: 'button', class: 'ui-info__btn', text: '×', title: '删除',
        onclick: function () { if (window.RT_APP) window.RT_APP.removeObject(obj.id); }
      }));
      card.style.left = Math.max(8, Math.min(detail.x + 14, window.innerWidth - 220)) + 'px';
      card.style.top = Math.max(8, detail.y - 44) + 'px';
      card.hidden = false;
    });
  }

  function setRight(open) {
    document.documentElement.dataset.right = open ? 'open' : 'closed';
  }

  function toggleRight() {
    var closed = document.documentElement.dataset.right === 'closed';
    setRight(!closed);
  }

  // ---------------------------------------------------------------- 渲染设置浮层

  var RESOLUTIONS = [
    '320x240', '480x360', '640x480', '800x600',
    '1024x768', '1280x720', '1920x1080', '2560x1440', '2560x1600'
  ].map(function (value) {
    var pair = value.split('x');
    return { value: value, label: pair[0] + '×' + pair[1] };
  });

  // 颜色行（光照颜色 / 环境光颜色，值存于 store）
  UI.register('rt-color', function (row, ctx) {
    var hh = ctx.h;
    var id = row.id;
    var input = hh('input', {
      type: 'color', value: store.get(id) || '#ffffff', 'aria-label': row.label,
      oninput: function () { store.set(id, input.value); }
    });
    var value = hh('span', { class: 'ui-field__value', text: store.get(id) || '#ffffff' });
    var field = hh('div', { class: 'ui-field', dataset: { bind: id } }, [
      hh('span', { class: 'ui-field__label', text: row.label }),
      input,
      value
    ]);
    store.subscribe(function () {
      var v = store.get(id) || '#ffffff';
      input.value = v;
      value.textContent = v;
    });
    return field;
  });

  var renderSchema = [
    {
      id: 'render', index: '01', title: '渲染',
      meta: function (s) { return s.gpu ? 'GPU 加速' : 'CPU'; },
      rows: [
        { type: 'bank', id: 'renderTier', label: '渲染模式', options: [
          { value: 0, label: '光线投射' }, { value: 1, label: 'Whitted' }, { value: 2, label: '路径追踪' }
        ] },
        { type: 'bank', id: 'resolution', label: '分辨率', options: RESOLUTIONS },
        { type: 'gauge', id: 'maxDepth', label: '弹射深度', min: 1, max: 20, step: 1, digits: 0 },
        { type: 'bank', id: 'aa', label: '抗锯齿', options: [
          { value: 1, label: '1×' }, { value: 2, label: '2×' }, { value: 4, label: '4×' }, { value: 8, label: '8×' }
        ] },
        { type: 'gauge', id: 'energy', label: '终止能量', min: 0.001, max: 0.1, step: 0.001, digits: 3 },
        { type: 'key', id: 'bvh', label: '启用 BVH', command: 'render.bvh', on: '开启', off: '关闭' },
        { type: 'key', id: 'gpu', label: 'GPU 加速', command: 'render.gpu', on: '开启', off: '关闭' },
        { type: 'gauge', id: 'accumFrames', label: '多帧累加', min: 1, max: 8, step: 1, digits: 0 }
      ]
    }
  ];

  var lightSchema = [
    {
      id: 'light', index: '02', title: '光照',
      meta: function (s) { return '强度 ' + Number(s.lightIntensity).toFixed(1); },
      rows: [
        { type: 'gauge', id: 'lightIntensity', label: '方向光亮度', min: 0, max: 5, step: 0.1, digits: 1 },
        { type: 'rt-color', id: 'lightColor', label: '方向光颜色' },
        { type: 'gauge', id: 'lightDirX', label: '方向光 X', min: -1, max: 1, step: 0.01, digits: 2 },
        { type: 'gauge', id: 'lightDirY', label: '方向光 Y', min: -1, max: 1, step: 0.01, digits: 2 },
        { type: 'gauge', id: 'lightDirZ', label: '方向光 Z', min: -1, max: 1, step: 0.01, digits: 2 },
        { type: 'gauge', id: 'ambientIntensity', label: '环境光强度', min: 0, max: 2, step: 0.05, digits: 2 },
        { type: 'rt-color', id: 'ambientColor', label: '环境光颜色' }
      ]
    }
  ];

  // ---------------------------------------------------------------- 左栏收起

  function setLeft(open) {
    document.documentElement.dataset.left = open ? 'open' : 'closed';
  }

  function toggleLeft() {
    var closed = document.documentElement.dataset.left === 'closed';
    setLeft(!closed);
    try { window.localStorage.setItem('rt1/left', closed ? 'open' : 'closed'); } catch (e) { /* ignore */ }
  }

  function restoreLeft() {
    try {
      if (window.localStorage.getItem('rt1/left') === 'closed') setLeft(false);
      else setLeft(true);
    } catch (e) { setLeft(true); }
  }

  // ---------------------------------------------------------------- 顶栏菜单

  var openMenu = null;

  function closeMenus() {
    document.querySelectorAll('[data-menu-panel]').forEach(function (panel) {
      panel.hidden = true;
    });
    openMenu = null;
  }

  function toggleMenu(name) {
    var panel = q('[data-menu-panel="' + name + '"]');
    if (!panel) return;
    var wasOpen = !panel.hidden;
    closeMenus();
    if (!wasOpen) {
      panel.hidden = false;
      openMenu = name;
    }
  }

  function initMenus() {
    document.querySelectorAll('[data-menu-trigger]').forEach(function (trigger) {
      trigger.addEventListener('click', function (event) {
        event.stopPropagation();
        toggleMenu(trigger.dataset.menuTrigger);
      });
    });

    document.querySelectorAll('[data-preset]').forEach(function (item) {
      item.addEventListener('click', function () {
        closeMenus();
        if (window.RT_APP) window.RT_APP.loadPreset(item.dataset.preset);
      });
    });

    document.querySelectorAll('[data-add]').forEach(function (item) {
      item.addEventListener('click', function () {
        closeMenus();
        if (window.RT_APP) window.RT_APP.addObject(item.dataset.add);
      });
    });

    document.addEventListener('pointerdown', function (event) {
      if (openMenu && !event.target.closest('[data-menu]')) closeMenus();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeMenus();
    });
  }

  // ---------------------------------------------------------------- 顶栏按钮

  function initTopbar() {
    var renderBtn = q('[data-rt-action="render"]');
    if (renderBtn) {
      renderBtn.addEventListener('click', function () {
        var command = UI.getCommand('render.start');
        if (command) UI.execute(command);
      });
    }

    var resultLayer = q('[data-rt-result]');
    if (resultLayer) {
      document.querySelectorAll('[data-rt-result-close]').forEach(function (btn) {
        btn.addEventListener('click', function () { resultLayer.hidden = true; });
      });
    }

    var settingsToggle = q('[data-settings-toggle]');
    if (settingsToggle) settingsToggle.addEventListener('click', toggleRight);

    var leftToggle = q('[data-left-toggle]');
    if (leftToggle) leftToggle.addEventListener('click', toggleLeft);
  }

  // ---------------------------------------------------------------- 顶栏提示

  function renderHints() {
    var host = q('[data-ui="hints"]');
    if (!host) return;
    host.textContent = '';
    [['R', '渲染'], ['Del', '删除'], ['F', '沉浸'], ['L', '左栏']].forEach(function (item) {
      var hint = h('span', { class: 'ui-hint' }, [
        h('span', { class: 'ui-kbd', text: item[0] }),
        document.createTextNode(item[1])
      ]);
      host.appendChild(hint);
    });
  }

  // ---------------------------------------------------------------- 状态文本

  function setText(selector, text) {
    var node = q(selector);
    if (node) node.textContent = String(text);
  }

  function renderStatus(state) {
    var objects = state.objects || [];
    var count = state.objectCount !== undefined ? state.objectCount : objects.length;
    setText('[data-cell="objects"]', count);
    setText('[data-cell="mode"]', state.renderMode || '就绪');
    setText('[data-cell="scene-meta"]', count ? '物体 ' + count : '就绪 - 请添加物体');
  }

  // ---------------------------------------------------------------- 首次引导

  var GUIDE_KEY = 'rt1/guide/v2';

  function initGuide() {
    var guide = q('[data-ui="guide"]');
    if (!guide) return;

    var seen = false;
    try {
      seen = window.localStorage.getItem(GUIDE_KEY) === 'done';
    } catch (error) {
      seen = false;
    }

    if (seen) {
      guide.hidden = true;
      return;
    }

    guide.hidden = false;
    var unsubscribe = null;

    function dismiss() {
      guide.hidden = true;
      try {
        window.localStorage.setItem(GUIDE_KEY, 'done');
      } catch (error) {
        /* localStorage 不可用时只关闭本次提示 */
      }
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
    }

    var button = guide.querySelector('[data-guide="dismiss"]');
    if (button) button.addEventListener('click', dismiss);
    unsubscribe = UI.on('command', dismiss);
  }

  // ---------------------------------------------------------------- 启动

  function initUI() {
    // 右侧面板：渲染 / 光照 两页签由 ui-system 构建，属性 / 相机 为自定义渲染
    var renderHost = q('[data-right-panel="render"]');
    var lightHost = q('[data-right-panel="light"]');
    if (renderHost) UI.buildPanel(renderHost, renderSchema, store);
    if (lightHost) UI.buildPanel(lightHost, lightSchema, store);

    restoreLeft();
    setRight(true);
    initMenus();
    initTopbar();
    initRightTabs();
    initContextMenu();
    initInfoCard();
    renderHints();
    renderHierarchy();
    renderProps();
    renderCamera();
    renderBottomBar();
    renderStatus(store.get());
    initGuide();

    store.subscribe(function (state, changed) {
      if (changed && (changed.objects || changed.selectedId)) {
        renderHierarchy();
        renderProps();
        if (changed.selectedId && state.selectedId) switchRightTab('props');
      }
      if (changed && (changed.objects || changed.selectedId || changed.objectCount ||
                      changed.triangleCount || changed.renderMode || changed.renderTier)) renderBottomBar();
      // 细分滑杆：store.subdivision 是唯一数据源，变化转发给场景并刷新 gauge 读数
      if (changed && changed.subdivision) {
        if (window.RT_APP) window.RT_APP.setSubdivision(Number(state.subdivision) || 1);
        var subField = q('[data-bind="subdivision"]');
        if (subField) UI.sync(subField, state);
      }
      renderStatus(state);
    });

    UI.mount(document);

    // 动作桥接给 commands.js
    window.__RT_UI = {
      toggleLeft: toggleLeft,
      toggleRight: toggleRight,
      switchRightTab: switchRightTab
    };
  }

  window.addEventListener('load', initUI);
}());
