/* store.js — 多画布状态、持久化、撤销重做、清单计算 */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};
  var S = App.SCALE;
  var state = null;
  var history = [], future = [], last = null;
  var listeners = [], saveTimer = null;
  var WORKSPACE_KEY = 'whole-home-design:workspace:v1';
  var PROJECT_KEY = 'whole-home-design:project:';
  var workspace = null;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }
  var DEFAULT_HOTKEYS = { select: 'z', device: 'x', delete: 'c', room: 'v', wall: 'b', door: 'g', window: 'n', glass: 't', railing: 'r', yard: 'y' };
  // 可绘制线段在画布数据中的字段名与 id 前缀（含防护栏）
  var SEGMENTS = {
    wall: { field: 'walls', prefix: 'wall' },
    door: { field: 'doors', prefix: 'door' },
    window: { field: 'windows', prefix: 'win' },
    glass: { field: 'glassDoors', prefix: 'gdoor' },
    railing: { field: 'railings', prefix: 'rail' }
  };
  function segField(kind) { return (SEGMENTS[kind] || SEGMENTS.wall).field; }
  function segPrefix(kind) { return (SEGMENTS[kind] || SEGMENTS.wall).prefix; }
  function cleanHotkeys(raw) {
    var h = {};
    Object.keys(DEFAULT_HOTKEYS).forEach(function (k) {
      var v = raw && typeof raw[k] === 'string' ? raw[k].trim().toLowerCase() : '';
      h[k] = /^[a-z0-9]$/.test(v) ? v : DEFAULT_HOTKEYS[k];
    });
    var seen = {}, pool = 'qwertyuiopasdfghjklzxcvbnm0123456789';
    Object.keys(h).forEach(function (k) {
      if (!seen[h[k]]) { seen[h[k]] = 1; return; }
      var v = DEFAULT_HOTKEYS[k];
      if (seen[v]) { for (var i = 0; i < pool.length; i++) { if (!seen[pool[i]]) { v = pool[i]; break; } } }
      h[k] = v; seen[v] = 1;
    });
    return h;
  }
  function defaultCategories() {
    var seen = {}, out = [];
    App.DEFAULT_PRODUCTS.forEach(function (p) {
      var c = p.category || '未分类';
      if (!seen[c]) { seen[c] = 1; out.push(c); }
    });
    // 分类标签按产品类型固定顺序展示：智能开关 / 照明灯具 / 窗帘系统 / 传感器 / 中控设备
    var order = App.PRODUCT_TYPES || [];
    return out.sort(function (a, b) {
      var ia = order.indexOf(a), ib = order.indexOf(b);
      if (ia < 0) ia = 99;
      if (ib < 0) ib = 99;
      return ia - ib;
    });
  }
  function cleanCategories(raw, products) {
    var seen = {}, out = [];
    (Array.isArray(raw) ? raw : []).concat(products.map(function (p) { return p.category || '未分类'; }))
      .forEach(function (c) {
        c = String(c || '').trim().slice(0, 12);
        if (c && c !== '全部' && !seen[c]) { seen[c] = 1; out.push(c); }
      });
    if (!out.length) out = ['未分类'];
    return out;
  }
  function blankCanvas(name) {
    return {
      id: uid('canvas'), name: name || '画布 1', rooms: [], devices: [],
      walls: [], doors: [], windows: [], glassDoors: [], railings: [], yards: [], blueprint: null,
      view: { zoom: 1, grid: true, pan: { x: 0, y: 0 } }
    };
  }
  function blank() {
    var c = blankCanvas('一层');
    return {
      version: 2,
      catalogVersion: App.CATALOG_VERSION || 'xiaomi-2026-12-14',
      projectName: '我的全屋智能设计',
      products: clone(App.DEFAULT_PRODUCTS),
      categories: defaultCategories(),
      hotkeys: clone(DEFAULT_HOTKEYS),
      canvases: [c],
      activeCanvasId: c.id,
      bomScope: 'all',
      orientation: 0,
      serviceFee: { rate: 25 }
    };
  }
  /* 产品库迁移：旧存档里的 26 款占位产品 + 之前手动导入的清单，统一替换成 catalog.js 内置的
   * 小米产品清单（244 款）；用户自己新增/带图片的自定义产品保留；画布点位引用的旧 p01~p27
   * 自动换成清单中品类最接近的产品，避免旧项目出现空点位。 */
  function migrateCatalog(b, rawProducts) {
    var defaults = clone(App.DEFAULT_PRODUCTS);
    var legacyIds = {};
    (App.LEGACY_BUILTIN_IDS || []).forEach(function (id) { legacyIds[id] = 1; });
    var seen = {}, keep = [];
    defaults.forEach(function (p) { seen[(p.name + '|' + p.model).trim()] = 1; });
    (rawProducts || []).forEach(function (p) {
      if (!p || typeof p !== 'object' || !p.id) return;
      if (legacyIds[p.id]) return;                         // 旧版内置占位产品直接丢弃
      // 之前通过「导入清单」生成的记录（带品牌/单位/销售状态）由本次内置清单取代，避免重复
      if (p.custom && !p.image && (p.brand || p.unit || p.status)) return;
      var key = (String(p.name || '') + '|' + String(p.model || '')).trim();
      if (seen[key] || keep.some(function (k) { return k.id === p.id; })) return;
      seen[key] = 1;
      keep.push(p);
    });
    b.products = defaults.concat(keep);
    // 清单分类按固定顺序排在前面，保留的自定义产品若带新分类则追加在后
    b.categories = cleanCategories(defaultCategories(), b.products);
    var map = App.LEGACY_PID_MAP || {};
    b.canvases.forEach(function (c) {
      c.devices.forEach(function (d) { if (map[d.productId]) d.productId = map[d.productId]; });
    });
    b.catalogVersion = App.CATALOG_VERSION || 'xiaomi-2026-12-14';
  }
  // 墙段归一化：仅保留近似水平/垂直的线段，坐标单位米
  function normalizeWalls(raw, prefix) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(function (w) {
      return w && [w.x1, w.y1, w.x2, w.y2].every(function (v) { return typeof v === 'number' && isFinite(v); });
    }).map(function (w) {
      var x1 = +w.x1.toFixed(3), y1 = +w.y1.toFixed(3), x2 = +w.x2.toFixed(3), y2 = +w.y2.toFixed(3);
      if (Math.abs(y2 - y1) < 0.18) { y2 = y1; } else if (Math.abs(x2 - x1) < 0.18) { x2 = x1; }
      return {
        id: typeof w.id === 'string' ? w.id : uid(prefix || 'wall'),
        x1: Math.min(x1, x2), y1: Math.min(y1, y2),
        x2: Math.max(x1, x2), y2: Math.max(y1, y2)
      };
    }).filter(function (w) { return (w.x2 - w.x1) + (w.y2 - w.y1) > 0.3; });
  }
  // 无墙区（院子）归一化：矩形坐标单位与房间一致（图纸像素），保留 id/name/x/y/w/h
  function normalizeYards(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(function (y) {
      return y && [y.x, y.y, y.w, y.h].every(function (v) { return typeof v === 'number' && isFinite(v); });
    }).map(function (y) {
      return {
        id: typeof y.id === 'string' ? y.id : uid('yard'),
        name: typeof y.name === 'string' && y.name.trim() ? y.name.trim().slice(0, 12) : '院子',
        x: +y.x.toFixed(2), y: +y.y.toFixed(2),
        w: Math.max(1, +y.w.toFixed(2)), h: Math.max(1, +y.h.toFixed(2))
      };
    });
  }
  function normalizeCanvas(raw, index) {
    return {
      id: raw && typeof raw.id === 'string' ? raw.id : uid('canvas'),
      name: raw && typeof raw.name === 'string' && raw.name.trim() ? raw.name : '画布 ' + (index + 1),
      rooms: raw && Array.isArray(raw.rooms) ? raw.rooms.filter(function (r) { return r && typeof r.x === 'number' && typeof r.w === 'number'; }) : [],
      devices: raw && Array.isArray(raw.devices) ? raw.devices.filter(function (d) { return d && d.productId && typeof d.x === 'number'; }).map(function (d) {
        if (d.leaders && Array.isArray(d.leaders)) {
          d.leaders = d.leaders.filter(function (l) { return l && typeof l.ty === 'number'; });
        }
        d.scale = isFinite(Number(d.scale)) ? Math.max(0.5, Math.min(3, Number(d.scale))) : 1;
        return d;
      }) : [],
      walls: normalizeWalls(raw && raw.walls, 'wall'),
      doors: normalizeWalls(raw && raw.doors, 'door'),
      windows: normalizeWalls(raw && raw.windows, 'win'),
      glassDoors: normalizeWalls(raw && raw.glassDoors, 'gdoor'),
      railings: normalizeWalls(raw && raw.railings, 'rail'),
      yards: normalizeYards(raw && raw.yards),
      blueprint: raw && raw.blueprint && typeof raw.blueprint.data === 'string' ? {
        data: raw.blueprint.data,
        name: raw.blueprint.name || '图纸',
        x: Number(raw.blueprint.x) || 0,
        y: Number(raw.blueprint.y) || 0,
        w: Number(raw.blueprint.w) || App.CANVAS_W,
        h: Number(raw.blueprint.h) || App.CANVAS_H,
        opacity: raw.blueprint.opacity == null ? 1 : Math.max(0.1, Math.min(1, Number(raw.blueprint.opacity))),
        visible: raw.blueprint.visible !== false
      } : null,
      view: {
        zoom: Math.min(3, Math.max(0.3, Number(raw && raw.view && raw.view.zoom) || 1)),
        grid: !raw || !raw.view ? true : raw.view.grid !== false,
        pan: {
          x: Number(raw && raw.view && raw.view.pan && raw.view.pan.x) || 0,
          y: Number(raw && raw.view && raw.view.pan && raw.view.pan.y) || 0
        }
      }
    };
  }
  // 线性产品（灯带/灯条）补齐长度与角度
  function fixLinear(canvas, products) {
    canvas.devices.forEach(function (d) {
      var p = products.filter(function (x) { return x.id === d.productId; })[0];
      if (p && p.shape === 'line') {
        if (typeof d.len !== 'number' || !isFinite(d.len) || d.len <= 0) d.len = Number(p.length) || 2;
        if (typeof d.angle !== 'number' || !isFinite(d.angle)) d.angle = 0;
      }
    });
  }
  function normalize(raw) {
    var b = blank();
    if (!raw || typeof raw !== 'object') return b;
    b.projectName = typeof raw.projectName === 'string' && raw.projectName.trim() ? raw.projectName : b.projectName;
    b.hotkeys = cleanHotkeys(raw.hotkeys);
    b.bomScope = raw.bomScope === 'active' ? 'active' : 'all';
    b.orientation = ((Number(raw.orientation) || 0) % 4 + 4) % 4;
    // 服务费：按「服务点位」计算，服务费 = 产品小计 × 服务点位 ÷ 100（默认 25 点位 = 25%）
    var sf = raw.serviceFee || {};
    b.serviceFee = {
      rate: isFinite(Number(sf.rate)) && Number(sf.rate) >= 0 ? Number(sf.rate) : 25
    };
    var rawProducts = Array.isArray(raw.products) && raw.products.length ? raw.products : null;
    b.products = rawProducts || b.products;
    if (Array.isArray(raw.canvases) && raw.canvases.length && Number(raw.version) >= 2) {
      b.canvases = raw.canvases.map(normalizeCanvas);
    } else {
      // 兼容旧版单画布项目
      var legacy = normalizeCanvas({
        name: '一层', rooms: raw.rooms, devices: raw.devices, view: raw.view
      }, 0);
      b.canvases = [legacy];
    }
    if (raw.catalogVersion === App.CATALOG_VERSION) {
      b.catalogVersion = App.CATALOG_VERSION;
      b.categories = cleanCategories(raw.categories, b.products);
    } else {
      // 旧存档没有内置清单编号（或来自旧版清单）：迁移为 244 款小米产品清单
      migrateCatalog(b, rawProducts);
    }
    b.canvases.forEach(function (c) { fixLinear(c, b.products); });
    var found = b.canvases.some(function (c) { return c.id === raw.activeCanvasId; });
    b.activeCanvasId = found ? raw.activeCanvasId : b.canvases[0].id;
    return b;
  }

  function active() {
    if (!state) return null;
    for (var i = 0; i < state.canvases.length; i++) if (state.canvases[i].id === state.activeCanvasId) return state.canvases[i];
    state.activeCanvasId = state.canvases[0].id;
    return state.canvases[0];
  }
  function rooms() { return active().rooms; }
  function devices() { return active().devices; }

  function snapshot() {
    return {
      projectName: state.projectName,
      products: clone(state.products),
      categories: clone(state.categories),
      hotkeys: clone(state.hotkeys),
      canvases: clone(state.canvases),
      activeCanvasId: state.activeCanvasId,
      bomScope: state.bomScope,
      orientation: state.orientation,
      serviceFee: clone(state.serviceFee)
    };
  }
  function restore(snap) {
    state.projectName = snap.projectName;
    state.products = clone(snap.products);
    state.categories = cleanCategories(snap.categories, state.products);
    state.hotkeys = cleanHotkeys(snap.hotkeys);
    state.canvases = clone(snap.canvases);
    state.activeCanvasId = snap.activeCanvasId;
    state.bomScope = snap.bomScope || 'all';
    state.orientation = ((Number(snap.orientation) || 0) % 4 + 4) % 4;
    state.serviceFee = clone(snap.serviceFee || { rate: 25 });
  }
  function persist() {
    try {
      localStorage.setItem(App.STORAGE_KEY, JSON.stringify(state));
      if (workspace && workspace.activeId) {
        localStorage.setItem(PROJECT_KEY + workspace.activeId, JSON.stringify(state));
        var meta = workspace.projects.filter(function (p) { return p.id === workspace.activeId; })[0];
        if (meta) {
          meta.name = state.projectName;
          meta.updatedAt = Date.now();
          localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
        }
      }
      notify('已自动保存');
    } catch (e) { notify('本地存储不可用'); }
  }
  function notify(msg) { listeners.forEach(function (fn) { fn(msg); }); }

  function productById(id) {
    for (var i = 0; i < state.products.length; i++) if (state.products[i].id === id) return state.products[i];
    return null;
  }
  function roomAtIn(canvas, x, y) {
    for (var i = canvas.rooms.length - 1; i >= 0; i--) {
      var r = canvas.rooms[i];
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r;
    }
    return null;
  }
  function roomAt(x, y) { return roomAtIn(active(), x, y); }
  function area(r) { return (r.w / S) * (r.h / S); }

  function buildBom(scope) {
    var sc = scope || state.bomScope;
    var list = sc === 'active' ? [active()] : state.canvases;
    var multi = sc === 'all' && state.canvases.length > 1;
    var map = {};
    list.forEach(function (canvas) {
      canvas.devices.forEach(function (d) {
        var p = productById(d.productId);
        if (!p) return;
        var g = map[d.productId];
        if (!g) g = map[d.productId] = { product: p, qty: 0, counts: {}, notes: [], deviceIds: [], canvasIds: [] };
        var q = Math.max(1, Number(d.qty) || 1);
        g.qty += q;
        g.deviceIds.push(d.id);
        g.canvasIds.push(canvas.id);
        var room = roomAtIn(canvas, d.x * S, d.y * S);
        var loc = (multi ? canvas.name + ' · ' : '') + (room ? room.name : '未分区');
        g.counts[loc] = (g.counts[loc] || 0) + q;
        if (d.note && g.notes.indexOf(d.note) < 0) g.notes.push(d.note);
      });
    });
    return Object.keys(map).map(function (id) {
      var g = map[id];
      return {
        product: g.product,
        qty: g.qty,
        locations: Object.keys(g.counts).map(function (k) { return g.counts[k] > 1 ? k + '×' + g.counts[k] : k; }).join('、'),
        notes: g.notes.join('；'),
        deviceIds: g.deviceIds,
        canvasIds: g.canvasIds,
        subtotal: g.qty * (Number(g.product.price) || 0)
      };
    }).sort(function (a, b) { return b.subtotal - a.subtotal; });
  }
  function total(bom, scope) {
    return (bom || buildBom(scope)).reduce(function (sum, row) { return sum + row.subtotal; }, 0);
  }
  function scopedList(scope) {
    var sc = scope || state.bomScope;
    return sc === 'active' ? [active()] : state.canvases;
  }
  function pointCount(scope) {
    return scopedList(scope).reduce(function (n, c) {
      return n + c.devices.reduce(function (m, d) { return m + Math.max(1, Number(d.qty) || 1); }, 0);
    }, 0);
  }
  // 服务费 = 产品小计 × 服务点位 ÷ 100（默认 25 点位 → 100 元小计收 25 元服务费）
  function serviceFee(bom, scope) {
    var subtotal = total(bom, scope), sf = state.serviceFee || { rate: 25 };
    var rate = Number(sf.rate);
    if (!isFinite(rate) || rate < 0) rate = 25;
    return +(subtotal * rate / 100).toFixed(2);
  }
  function grandTotal(bom, scope) {
    return +(total(bom, scope) + serviceFee(bom, scope)).toFixed(2);
  }

  function templateOffset(tpl) {
    var maxX = 0, maxY = 0;
    tpl.rooms.forEach(function (r) { maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); });
    return {
      x: Math.round((App.CANVAS_W - maxX * S) / 2 / App.SNAP) * App.SNAP,
      y: Math.round((App.CANVAS_H - maxY * S) / 2 / App.SNAP) * App.SNAP
    };
  }

  // 从房间矩形边界提取墙段（共墙去重、共线合并），单位米
  function extractWalls(rooms) {
    var segs = [];
    rooms.forEach(function (r) {
      var x0 = r.x / S, y0 = r.y / S, x1 = (r.x + r.w) / S, y1 = (r.y + r.h) / S;
      segs.push({ x1: x0, y1: y0, x2: x1, y2: y0 }, { x1: x0, y1: y1, x2: x1, y2: y1 },
        { x1: x0, y1: y0, x2: x0, y2: y1 }, { x1: x1, y1: y0, x2: x1, y2: y1 });
    });
    var horiz = {}, vert = {};
    segs.forEach(function (s) {
      var key, a, b, bucket;
      if (Math.abs(s.y2 - s.y1) < 0.001) { key = s.y1.toFixed(2); a = s.x1; b = s.x2; bucket = horiz; }
      else { key = s.x1.toFixed(2); a = s.y1; b = s.y2; bucket = vert; }
      if (!bucket[key]) bucket[key] = [];
      bucket[key].push([Math.min(a, b), Math.max(a, b)]);
    });
    var out = [];
    function merge(bucket, isH) {
      Object.keys(bucket).forEach(function (k) {
        var arr = bucket[k].sort(function (a, b) { return a[0] - b[0]; });
        var cur = arr[0].slice();
        for (var i = 1; i < arr.length; i++) {
          if (arr[i][0] <= cur[1] + 0.02) cur[1] = Math.max(cur[1], arr[i][1]);
          else { push(cur, k, isH); cur = arr[i].slice(); }
        }
        push(cur, k, isH);
      });
    }
    function push(cur, k, isH) {
      out.push(isH ? { x1: cur[0], y1: +k, x2: cur[1], y2: +k } : { x1: +k, y1: cur[0], x2: +k, y2: cur[1] });
    }
    merge(horiz, true); merge(vert, false);
    return normalizeWalls(out);
  }

  function applyTemplate(tpl, canvas) {
    var c = canvas || active();
    var off = templateOffset(tpl), ox = off.x, oy = off.y;
    state.projectName = tpl.name + ' · 全屋智能方案';
    c.name = tpl.name;
    c.rooms = tpl.rooms.map(function (r) {
      var type = App.ROOM_TYPES.filter(function (t) { return t.name === r.type; })[0];
      return {
        id: uid('room'), name: r.name, type: r.type,
        color: (type && type.color) || '#f3f4f6',
        x: Math.round((ox + r.x * S) / App.SNAP) * App.SNAP,
        y: Math.round((oy + r.y * S) / App.SNAP) * App.SNAP,
        w: Math.round(r.w * S / App.SNAP) * App.SNAP,
        h: Math.round(r.h * S / App.SNAP) * App.SNAP
      };
    });
    c.devices = (tpl.devices || []).map(function (d) {
      return {
        id: uid('dev'), productId: d.pid, qty: d.qty || 1, note: '', scale: 1,
        x: +((ox + d.x * S) / S).toFixed(3),
        y: +((oy + d.y * S) / S).toFixed(3)
      };
    });
    c.walls = extractWalls(c.rooms);
    c.doors = []; c.windows = []; c.glassDoors = [];
    c.railings = []; c.yards = [];
    commit();
  }

  function commit() {
    var snap = snapshot();
    if (last && JSON.stringify(last) === JSON.stringify(snap)) return false;
    if (last) { history.push(last); if (history.length > 60) history.shift(); }
    future = [];
    last = snap;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 250);
    notify('未保存');
    return true;
  }
  function undo() {
    if (!history.length) return false;
    var snap = history.pop();
    future.push(last); last = snap; restore(snap);
    clearTimeout(saveTimer); persist(); notify('已撤销');
    return true;
  }
  function redo() {
    if (!future.length) return false;
    var snap = future.pop();
    history.push(last); last = snap; restore(snap);
    clearTimeout(saveTimer); persist(); notify('已重做');
    return true;
  }

  function canvasSummary() {
    return state.canvases.map(function (c) {
      return { id: c.id, name: c.name, rooms: c.rooms.length, devices: c.devices.length };
    });
  }

  /* ---------- 本地项目库（离线工作空间） ---------- */
  function loadWorkspace() {
    var ws = null;
    try { ws = JSON.parse(localStorage.getItem(WORKSPACE_KEY) || 'null'); } catch (e) { ws = null; }
    if (!ws || !Array.isArray(ws.projects)) {
      ws = { projects: [{ id: uid('proj'), name: state.projectName, updatedAt: Date.now() }], activeId: null };
      ws.activeId = ws.projects[0].id;
    }
    workspace = ws;
    var id = ws.activeId;
    var raw = null;
    try { raw = localStorage.getItem(PROJECT_KEY + id); } catch (e) { raw = null; }
    if (raw) {
      try { state = normalize(JSON.parse(raw)); } catch (e) { /* 保留当前 state */ }
    } else {
      var meta = ws.projects.filter(function (p) { return p.id === id; })[0];
      if (meta) meta.name = state.projectName;
    }
    if (!ws.projects.some(function (p) { return p.id === id; })) {
      ws.activeId = ws.projects[0].id;
      state = blank();
      state.projectName = ws.projects[0].name;
    }
  }
  function saveCurrentProject() {
    try {
      localStorage.setItem(PROJECT_KEY + workspace.activeId, JSON.stringify(state));
      var meta = workspace.projects.filter(function (p) { return p.id === workspace.activeId; })[0];
      if (meta) { meta.name = state.projectName; meta.updatedAt = Date.now(); }
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(workspace));
    } catch (e) { /* 存储不可用时忽略 */ }
  }
  function resetHistory() { history = []; future = []; last = snapshot(); }

  App.store = {
    init: function () {
      var raw = null;
      try { raw = localStorage.getItem(App.STORAGE_KEY); } catch (e) { raw = null; }
      try { state = normalize(raw ? JSON.parse(raw) : null); } catch (e) { state = blank(); }
      loadWorkspace();
      last = snapshot();
      if (!raw && state.canvases.length === 1 && !state.canvases[0].rooms.length && !state.canvases[0].devices.length) {
        var tpl = App.TEMPLATES.filter(function (t) { return t.id === 't2'; })[0];
        applyTemplate(tpl, state.canvases[0]);
      }
      persist();
    },
    get state() { return state; },
    active: active,
    rooms: rooms,
    devices: devices,
    canvasSummary: canvasSummary,
    listen: function (fn) { listeners.push(fn); },
    commit: commit,
    save: persist,
    undo: undo,
    redo: redo,
    canUndo: function () { return history.length > 0; },
    canRedo: function () { return future.length > 0; },
    uid: uid,
    productById: productById,
    roomAt: roomAt,
    area: area,
    buildBom: buildBom,
    total: total,
    pointCount: pointCount,
    serviceFee: serviceFee,
    grandTotal: grandTotal,
    setServiceFee: function (patch) {
      if (!state.serviceFee) state.serviceFee = { rate: 25 };
      if (patch.rate != null && isFinite(Number(patch.rate))) state.serviceFee.rate = Math.max(0, Math.min(100, Number(patch.rate)));
      delete state.serviceFee.mode;
      commit();
    },
    applyTemplate: applyTemplate,

    /* --- 自定义商品分类 --- */
    categories: function () { return state.categories.slice(); },
    addCategory: function (name) {
      name = String(name || '').trim().slice(0, 12);
      if (!name || name === '全部' || state.categories.indexOf(name) >= 0) return false;
      state.categories.push(name);
      commit();
      return true;
    },
    renameCategory: function (oldName, newName) {
      newName = String(newName || '').trim().slice(0, 12);
      var i = state.categories.indexOf(oldName);
      if (i < 0 || !newName || newName === '全部' || (state.categories.indexOf(newName) >= 0 && newName !== oldName)) return false;
      state.categories[i] = newName;
      state.products.forEach(function (p) { if ((p.category || '未分类') === oldName) p.category = newName; });
      commit();
      return true;
    },
    removeCategory: function (name) {
      var i = state.categories.indexOf(name);
      if (i < 0 || state.categories.length <= 1) return false;
      state.categories.splice(i, 1);
      state.products.forEach(function (p) { if ((p.category || '未分类') === name) p.category = '未分类'; });
      if (state.categories.indexOf('未分类') < 0) state.categories.push('未分类');
      commit();
      return true;
    },
    /* --- 快捷键配置 --- */
    hotkeys: function () { return clone(state.hotkeys); },
    setHotkeys: function (h) { state.hotkeys = cleanHotkeys(h); commit(); return clone(state.hotkeys); },
    defaultHotkeys: function () { return clone(DEFAULT_HOTKEYS); },

    setActiveCanvas: function (id) {
      if (!state.canvases.some(function (c) { return c.id === id; })) return false;
      state.activeCanvasId = id;
      saveTimer = setTimeout(persist, 100);
      notify('已切换画布');
      return true;
    },
    addCanvas: function (name) {
      var c = blankCanvas(name || ('画布 ' + (state.canvases.length + 1)));
      state.canvases.push(c);
      state.activeCanvasId = c.id;
      commit();
      return c;
    },
    duplicateCanvas: function () {
      var src = active();
      var c = normalizeCanvas({
        name: src.name + ' 副本', rooms: src.rooms, devices: src.devices,
        walls: src.walls, doors: src.doors, windows: src.windows, glassDoors: src.glassDoors,
        railings: src.railings, yards: src.yards,
        blueprint: src.blueprint, view: src.view
      }, state.canvases.length);
      c.rooms = c.rooms.map(function (r) { r.id = uid('room'); return r; });
      c.devices = c.devices.map(function (d) { d.id = uid('dev'); return d; });
      state.canvases.splice(state.canvases.indexOf(src) + 1, 0, c);
      state.activeCanvasId = c.id;
      commit();
      return c;
    },
    renameCanvas: function (id, name) {
      var c = state.canvases.filter(function (x) { return x.id === id; })[0];
      if (!c || !name || !name.trim()) return false;
      c.name = name.trim().slice(0, 20);
      commit();
      return true;
    },
    deleteCanvas: function (id) {
      if (state.canvases.length <= 1) return false;
      var idx = state.canvases.findIndex(function (c) { return c.id === id; });
      if (idx < 0) return false;
      state.canvases.splice(idx, 1);
      if (state.activeCanvasId === id) state.activeCanvasId = state.canvases[Math.min(idx, state.canvases.length - 1)].id;
      commit();
      return true;
    },
    moveCanvas: function (id, dir) {
      var idx = state.canvases.findIndex(function (c) { return c.id === id; });
      var to = idx + dir;
      if (idx < 0 || to < 0 || to >= state.canvases.length) return false;
      var c = state.canvases.splice(idx, 1)[0];
      state.canvases.splice(to, 0, c);
      commit();
      return true;
    },
    setBomScope: function (scope) {
      state.bomScope = scope === 'active' ? 'active' : 'all';
      saveTimer = setTimeout(persist, 100);
    },
    setCanvasView: function (view) {
      var c = active();
      if (view.zoom != null) c.view.zoom = view.zoom;
      if (view.grid != null) c.view.grid = view.grid;
      if (view.pan) c.view.pan = { x: view.pan.x, y: view.pan.y };
      saveTimer = setTimeout(persist, 100);
    },
    /* --- 图纸底图 API --- */
    setBlueprint: function (bp) {
      active().blueprint = bp;
      commit();
    },
    updateBlueprint: function (patch) {
      var c = active();
      if (!c.blueprint) return;
      for (var k in patch) if (patch.hasOwnProperty(k)) c.blueprint[k] = patch[k];
      commit();
    },
    clearBlueprint: function () { active().blueprint = null; commit(); },
    getBlueprint: function () { return active().blueprint; },

    /* --- 3D 墙体（图纸线段立体化）API --- */
    walls: function () { return active().walls.slice(); },
    setWalls: function (list) {
      active().walls = normalizeWalls(list);
      commit();
      return active().walls.length;
    },
    clearWalls: function () { active().walls = []; commit(); },
    // 手绘直线追加为墙段（坐标为米）；连续绘制时逐段调用
    addWall: function (seg) {
      var c = active();
      var list = c.walls.slice();
      list.push({
        id: uid('wall'),
        x1: Number(seg.x1) || 0, y1: Number(seg.y1) || 0,
        x2: Number(seg.x2) || 0, y2: Number(seg.y2) || 0
      });
      c.walls = normalizeWalls(list);
      commit();
      return c.walls.length;
    },
    removeWall: function (id) {
      var c = active(), n = c.walls.length;
      c.walls = c.walls.filter(function (w) { return w.id !== id; });
      if (c.walls.length === n) return false;
      commit();
      return true;
    },
    /* --- 贴墙线段：墙 / 门 / 窗 / 玻璃门，坐标单位米 --- */
    segments: function (kind) {
      var f = segField(kind), c = active();
      return (c[f] || []).slice();
    },
    setSegments: function (kind, list) {
      var f = segField(kind), c = active();
      c[f] = normalizeWalls(list, segPrefix(kind));
      commit();
      return c[f].length;
    },
    clearSegments: function (kind) { active()[segField(kind)] = []; commit(); },
    // 一次性清除三类洞口，只产生一个撤销步
    clearOpenings: function () {
      var c = active();
      c.doors = []; c.windows = []; c.glassDoors = [];
      commit();
    },
    /* --- 无墙区（院子）：矩形区域，坐标单位与房间一致（图纸像素） --- */
    yards: function () { return (active().yards || []).slice(); },
    addYard: function (rect) {
      var c = active();
      var list = (c.yards || []).slice();
      list.push({
        id: uid('yard'),
        name: typeof rect.name === 'string' && rect.name.trim() ? rect.name.trim().slice(0, 12) : '院子',
        x: +Number(rect.x) || 0, y: +Number(rect.y) || 0,
        w: Math.max(1, +Number(rect.w) || 0), h: Math.max(1, +Number(rect.h) || 0)
      });
      c.yards = normalizeYards(list);
      commit();
      return c.yards.length;
    },
    removeYard: function (id) {
      var c = active(), n = (c.yards || []).length;
      c.yards = (c.yards || []).filter(function (y) { return y.id !== id; });
      if (c.yards.length === n) return false;
      commit();
      return true;
    },
    clearYards: function () { active().yards = []; commit(); },
    updateYard: function (id, patch) {
      var y = (active().yards || []).filter(function (o) { return o.id === id; })[0];
      if (!y) return false;
      if (patch.name != null) y.name = String(patch.name).trim().slice(0, 12) || y.name;
      if (patch.x != null) y.x = Math.max(0, +patch.x || 0);
      if (patch.y != null) y.y = Math.max(0, +patch.y || 0);
      if (patch.w != null) y.w = Math.max(1, +patch.w || 0);
      if (patch.h != null) y.h = Math.max(1, +patch.h || 0);
      commit();
      return true;
    },
    addSegment: function (kind, seg) {
      var f = segField(kind), c = active();
      var list = (c[f] || []).slice();
      list.push({
        id: uid(segPrefix(kind)),
        x1: Number(seg.x1) || 0, y1: Number(seg.y1) || 0,
        x2: Number(seg.x2) || 0, y2: Number(seg.y2) || 0
      });
      c[f] = normalizeWalls(list, segPrefix(kind));
      commit();
      return c[f].length;
    },
    removeSegment: function (kind, id) {
      var f = segField(kind), c = active(), n = (c[f] || []).length;
      c[f] = (c[f] || []).filter(function (s) { return s.id !== id; });
      if (c[f].length === n) return false;
      commit();
      return true;
    },
    // 兼容旧调用名
    doors: function () { return App.store.segments('door'); },
    setDoors: function (list) { return App.store.setSegments('door', list); },
    clearDoors: function () { App.store.clearSegments('door'); },
    addDoor: function (seg) { return App.store.addSegment('door', seg); },
    removeDoor: function (id) { return App.store.removeSegment('door', id); },
    // 从已绘制的房间边界提取墙段（共墙去重、共线合并）
    generateWallsFromRooms: function () {
      var c = active();
      c.walls = extractWalls(c.rooms);
      commit();
      return c.walls.length;
    },
    /* --- 图纸朝向 API --- */
    orientation: function () { return state.orientation; },
    setOrientation: function (o) {
      state.orientation = ((Number(o) || 0) % 4 + 4) % 4;
      commit();
      return state.orientation;
    },

    /* --- 设备引线标注 API --- */
    addLeader: function (devId, text) {
      var d = devices().filter(function (x) { return x.id === devId; })[0];
      if (!d) return null;
      if (!d.leaders) d.leaders = [];
      // 自动分配纵向位置，避免重叠
      var used = devices().reduce(function (a, x) { return a.concat(x.leaders || []); }, []);
      var ty = 56;
      while (used.some(function (l) { return Math.abs(l.ty - ty) < 34; })) ty += 34;
      var leader = { id: uid('ldr'), text: text || '', side: 'left', ty: Math.min(ty, App.CANVAS_H - 40) };
      d.leaders.push(leader);
      commit();
      return leader;
    },
    updateLeader: function (devId, leaderId, patch) {
      var d = devices().filter(function (x) { return x.id === devId; })[0];
      if (!d || !d.leaders) return;
      var l = d.leaders.filter(function (x) { return x.id === leaderId; })[0];
      if (!l) return;
      for (var k in patch) if (patch.hasOwnProperty(k)) l[k] = patch[k];
      commit();
    },
    removeLeader: function (devId, leaderId) {
      var d = devices().filter(function (x) { return x.id === devId; })[0];
      if (!d || !d.leaders) return;
      d.leaders = d.leaders.filter(function (x) { return x.id !== leaderId; });
      commit();
    },
    clear: function () {
      rooms().length = 0; devices().length = 0;
      active().walls = []; active().doors = []; active().windows = []; active().glassDoors = [];
      active().railings = []; active().yards = [];
      commit();
    },
    reset: function () {
      state = blank();
      history = []; future = []; last = snapshot();
      persist(); notify('已新建项目');
    },
    replace: function (raw) {
      state = normalize(raw);
      history = []; future = []; last = snapshot();
      persist(); notify('项目已导入');
    },
    exportProject: function () {
      return JSON.stringify({ app: 'whole-home-designer', version: 2, exportedAt: new Date().toISOString(), data: state }, null, 2);
    },

    /* --- 本地项目库 API --- */
    projects: function () { return workspace ? clone(workspace.projects) : []; },
    activeProjectId: function () { return workspace ? workspace.activeId : null; },
    createProject: function (name) {
      saveCurrentProject();
      var p = { id: uid('proj'), name: name || '未命名项目', updatedAt: Date.now() };
      var next = blank();
      next.projectName = p.name;
      workspace.projects.push(p);
      workspace.activeId = p.id;
      state = next;
      resetHistory();
      persist(); notify('已新建项目');
      return p;
    },
    switchProject: function (id) {
      if (!workspace.projects.some(function (p) { return p.id === id; }) || id === workspace.activeId) return false;
      saveCurrentProject();
      var raw = null;
      try { raw = localStorage.getItem(PROJECT_KEY + id); } catch (e) { raw = null; }
      if (!raw) return false;
      try { state = normalize(JSON.parse(raw)); } catch (e) { return false; }
      workspace.activeId = id;
      resetHistory();
      persist(); notify('已切换项目');
      return true;
    },
    deleteProject: function (id) {
      if (workspace.projects.length <= 1) return false;
      var idx = workspace.projects.findIndex(function (p) { return p.id === id; });
      if (idx < 0) return false;
      workspace.projects.splice(idx, 1);
      try { localStorage.removeItem(PROJECT_KEY + id); } catch (e) { /* ignore */ }
      if (workspace.activeId === id) {
        var nextId = workspace.projects[Math.min(idx, workspace.projects.length - 1)].id;
        var raw = localStorage.getItem(PROJECT_KEY + nextId);
        if (raw) { try { state = normalize(JSON.parse(raw)); } catch (e) { /* ignore */ } }
        workspace.activeId = nextId;
        resetHistory();
      }
      persist(); notify('项目已删除');
      return true;
    },
    renameProject: function (id, name) {
      var p = workspace.projects.filter(function (x) { return x.id === id; })[0];
      if (!p || !name || !name.trim()) return false;
      p.name = name.trim().slice(0, 40);
      if (id === workspace.activeId) state.projectName = p.name;
      persist(); notify('项目已重命名');
      return true;
    },
    exportWorkspacePack: function () {
      saveCurrentProject();
      return JSON.stringify({
        app: 'whole-home-designer-workspace', version: 1, exportedAt: new Date().toISOString(),
        projects: workspace.projects.map(function (p) {
          var raw = localStorage.getItem(PROJECT_KEY + p.id);
          return { meta: p, data: raw ? JSON.parse(raw) : null };
        }).filter(function (x) { return x.data; })
      }, null, 2);
    },
    importWorkspacePack: function (obj) {
      if (!obj || !Array.isArray(obj.projects) || !obj.projects.length) return false;
      var imported = obj.projects.filter(function (x) { return x && x.data; }).map(function (x) {
        return {
          meta: { id: uid('proj'), name: (x.meta && x.meta.name) || '导入项目', updatedAt: Date.now() },
          data: x.data
        };
      });
      if (!imported.length) return false;
      imported.forEach(function (x) { localStorage.setItem(PROJECT_KEY + x.meta.id, JSON.stringify(normalize(x.data))); });
      workspace.projects = imported.map(function (x) { return x.meta; });
      workspace.activeId = workspace.projects[0].id;
      state = normalize(imported[0].data);
      resetHistory();
      persist(); notify('项目包已导入');
      return true;
    }
  };
})(window);
