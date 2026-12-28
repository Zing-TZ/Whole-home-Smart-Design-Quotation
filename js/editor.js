/* editor.js — SVG 图纸编辑器：绘制房间、放置/拖动设备、选择与删除 */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};
  var S = App.SCALE, SNAP = App.SNAP;
  var plan, roomsLayer, devicesLayer, draftLayer, blueprintLayer, leadersLayer;
  var wallsLayer, doorsLayer, windowsLayer, glassLayer, railingsLayer, yardsLayer, scrollHost;
  // 五种可绘制线段的统一配置：颜色与 2D 类名一一对应（防护栏在 3D 中立为栏杆）
  var SEG = {
    wall: { field: 'walls', color: '#e03131', cls: 'wall' },
    door: { field: 'doors', color: '#1e6cff', cls: 'door' },
    window: { field: 'windows', color: '#0ca678', cls: 'win' },
    glass: { field: 'glassDoors', color: '#a855f7', cls: 'glass' },
    railing: { field: 'railings', color: '#f08c00', cls: 'rail' }
  };
  function segCfg(kind) { return SEG[kind] || SEG.wall; }
  var lineTools = ['wall', 'door', 'window', 'glass', 'railing'];
  var selection = null;          // {type:'room'|'device', id}
  var tool = 'select';
  var pendingProduct = null;     // 待放置的产品 id
  var drag = null;               // 当前拖动状态
  var zoom = 1;
  var pan = { x: 0, y: 0 };      // 画布平移（屏幕像素）
  var spaceDown = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function snap(v) { return Math.round(v / SNAP) * SNAP; }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function capturePointer(e) {
    try { if (plan.setPointerCapture) plan.setPointerCapture(e.pointerId); } catch (err) { /* 忽略不支持的指针 */ }
  }
  // 绘制拖拽期间冻结滚动容器：放大画布后拖到边缘时，浏览器会自动滚动
  // .canvas-scroll 去"追"指针，导致画布跟着画墙方向跑、看不清落点。
  function holdScroll() {
    if (!drag || !scrollHost) return;
    drag.scrollX = scrollHost.scrollLeft;
    drag.scrollY = scrollHost.scrollTop;
  }
  function keepScrollStill() {
    if (!drag || !scrollHost) return;
    if (scrollHost.scrollLeft !== drag.scrollX) scrollHost.scrollLeft = drag.scrollX;
    if (scrollHost.scrollTop !== drag.scrollY) scrollHost.scrollTop = drag.scrollY;
  }
  function refresh() { if (App.ui) App.ui.refresh(); else render(); }

  // 统一的屏幕坐标 ↔ 图纸坐标换算。
  // 必须用 getScreenCTM()：#plan 是 flex 子项，可能被压缩，viewBox 会按
  // preserveAspectRatio 居中留白；再叠加 CSS translate/scale 后，元素外框
  // getBoundingClientRect() 与 SVG 内部坐标系并不是同一个线性映射。
  function clientToSvg(clientX, clientY) {
    var ctm = plan.getScreenCTM && plan.getScreenCTM();
    if (ctm && ctm.inverse) {
      var p;
      if (typeof DOMPoint === 'function') p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
      else if (plan.createSVGPoint) {
        p = plan.createSVGPoint(); p.x = clientX; p.y = clientY;
        p = p.matrixTransform(ctm.inverse());
      }
      if (p) return { x: p.x, y: p.y };
    }
    var r = plan.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0, y: 0 };
    return {
      x: (clientX - r.left) * App.CANVAS_W / r.width,
      y: (clientY - r.top) * App.CANVAS_H / r.height
    };
  }
  function svgToClient(x, y) {
    var ctm = plan.getScreenCTM && plan.getScreenCTM();
    if (!ctm) return null;
    if (typeof DOMPoint === 'function') {
      var q = new DOMPoint(x, y).matrixTransform(ctm);
      return { x: q.x, y: q.y };
    }
    if (plan.createSVGPoint) {
      var s = plan.createSVGPoint(); s.x = x; s.y = y;
      s = s.matrixTransform(ctm);
      return { x: s.x, y: s.y };
    }
    return null;
  }
  function toSvg(e) { return clientToSvg(e.clientX, e.clientY); }
  function meters(px) { return +(px / S).toFixed(3); }
  function applyTransform() {
    plan.style.transformOrigin = '0 0';
    plan.style.transform = 'translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ')';
  }
  function savePan() {
    if (App.store && App.store.state) {
      App.store.setCanvasView({ zoom: zoom, grid: document.getElementById('gridToggle').checked, pan: pan });
    }
  }

  /* ---------- 渲染 ---------- */
  function roomSvg(r) {
    var sel = selection && selection.type === 'room' && selection.id === r.id;
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    var area = (r.w * r.h / (S * S)).toFixed(1);
    var dims = (r.w / S).toFixed(1) + ' × ' + (r.h / S).toFixed(1) + ' m';
    return '<g data-kind="room" data-id="' + esc(r.id) + '">' +
      '<rect class="room-rect' + (sel ? ' selected' : '') + '" x="' + r.x + '" y="' + r.y +
      '" width="' + r.w + '" height="' + r.h + '" rx="3" fill="' + esc(r.color || '#f3f4f6') + '"/>' +
      '<text class="room-label" x="' + cx + '" y="' + cy + '">' + esc(r.name) + '</text>' +
      '<text class="room-area" x="' + cx + '" y="' + (cy + 19) + '">' + area + ' ㎡ · ' + dims + '</text>' +
      (sel ? '<rect class="selection-only" x="' + (r.x + r.w - 9) + '" y="' + (r.y + r.h - 9) + '" width="8" height="8" fill="#5ec58c"/>' : '') +
      '</g>';
  }
  // 无墙区（院子）：只在地面标记一片开放区域，不生成墙；3D 中铺成草坪/庭院并沿用区域名
  function yardSvg(y) {
    var sel = selection && selection.type === 'yard' && selection.id === y.id;
    var cx = y.x + y.w / 2, cy = y.y + y.h / 2;
    var area = (y.w * y.h / (S * S)).toFixed(1);
    return '<g class="yard" data-kind="yard" data-id="' + esc(y.id) + '">' +
      '<rect class="yard-rect' + (sel ? ' selected' : '') + '" x="' + y.x + '" y="' + y.y +
      '" width="' + y.w + '" height="' + y.h + '" rx="4"/>' +
      '<text class="yard-label" x="' + cx + '" y="' + cy + '">' + esc(y.name || '院子') + '</text>' +
      '<text class="room-area" x="' + cx + '" y="' + (cy + 19) + '">' + area + ' ㎡ · 无墙区</text>' +
      '</g>';
  }
  function lineEnds(d) {
    var a = { x: d.x * S, y: d.y * S };
    var rad = (Number(d.angle) || 0) * Math.PI / 180;
    var len = (Number(d.len) || 2) * S;
    return { a: a, b: { x: a.x + len * Math.cos(rad), y: a.y + len * Math.sin(rad) } };
  }
  function deviceAnchor(d) {
    var p = App.store.productById(d.productId);
    if (p && p.shape === 'line') {
      var e = lineEnds(d);
      return { x: (e.a.x + e.b.x) / 2 / S, y: (e.a.y + e.b.y) / 2 / S };
    }
    return { x: d.x, y: d.y };
  }
  function linearSvg(d, p, sel) {
    var e = lineEnds(d), a = e.a, b = e.b;
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    var name = p.name.length > 8 ? p.name.slice(0, 7) + '…' : p.name;
    var k = isFinite(Number(d.scale)) ? clamp(Number(d.scale), 0.5, 3) : 1;
    var stroke = sel ? '#5ec58c' : '#5b7cfa';
    return '<g class="device-node linear' + (sel ? ' selected' : '') + '" data-kind="device" data-id="' + esc(d.id) + '">' +
      '<line class="line-glow" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + stroke + '" stroke-width="' + (11 * k) + '" stroke-linecap="round" opacity=".22"/>' +
      '<line class="line-body" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="' + stroke + '" stroke-width="' + (6 * k) + '" stroke-linecap="round"/>' +
      '<line class="line-core" x1="' + a.x + '" y1="' + a.y + '" x2="' + b.x + '" y2="' + b.y + '" stroke="#fff" stroke-width="' + (2 * k) + '" stroke-linecap="round" opacity=".75" pointer-events="none"/>' +
      '<circle class="line-end" data-handle="a" cx="' + a.x + '" cy="' + a.y + '" r="' + (7 * k) + '" fill="#fff" stroke="' + stroke + '" stroke-width="2.5"/>' +
      '<circle class="line-end" data-handle="b" cx="' + b.x + '" cy="' + b.y + '" r="' + (7 * k) + '" fill="#fff" stroke="' + stroke + '" stroke-width="2.5"/>' +
      (Number(d.qty) > 1 ? '<circle class="selection-only" cx="' + (mx + 16) + '" cy="' + (my - 14) + '" r="9" fill="#f59e0b"/>' +
        '<text class="selection-only" x="' + (mx + 16) + '" y="' + (my - 11) + '" fill="#fff" font-size="10" font-weight="bold" text-anchor="middle">' + d.qty + '</text>' : '') +
      '<text class="device-name line-label" x="' + mx + '" y="' + (my - 14) + '">' + esc(name) + ' · ' + (Number(d.len) || 2).toFixed(1) + 'm</text>' +
      '</g>';
  }
  // 按产品类型自动匹配的矢量图形（优先于 Emoji 图标）
  function symbolSvg(p, cx, cy, k) {
    var body = App.SYMBOLS && p.symbol && App.SYMBOLS[p.symbol];
    if (!body) return '';
    return '<g transform="translate(' + cx + ' ' + cy + ') scale(' + (k * 1.05).toFixed(2) + ')" ' +
      'fill="none" stroke="#3253f5" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" pointer-events="none">' +
      body + '</g>';
  }
  function deviceSvg(d) {
    var p = App.store.productById(d.productId);
    if (!p) return '';
    var cx = d.x * S, cy = d.y * S;
    var sel = selection && selection.type === 'device' && selection.id === d.id;
    if (p.shape === 'line') return linearSvg(d, p, sel);
    var k = isFinite(Number(d.scale)) ? clamp(Number(d.scale), 0.5, 3) : 1;
    var rad = 17 * k;
    var icon = p.image
      ? '<image class="dev-icon" x="' + (cx - 12 * k) + '" y="' + (cy - 12 * k) + '" width="' + (24 * k) + '" height="' + (24 * k) + '" href="' + esc(p.image) + '" preserveAspectRatio="xMidYMid slice"/>'
      : (symbolSvg(p, cx, cy, k) || '<text class="dev-icon" x="' + cx + '" y="' + (cy + 1) + '" style="font-size:' + (17 * k).toFixed(1) + 'px">' + esc(p.icon || '●') + '</text>');
    var name = p.name.length > 7 ? p.name.slice(0, 6) + '…' : p.name;
    return '<g class="device-node' + (sel ? ' selected' : '') + '" data-kind="device" data-id="' + esc(d.id) + '">' +
      '<circle class="dev-circle" cx="' + cx + '" cy="' + cy + '" r="' + rad + '" fill="#ffffff" stroke="' + (sel ? '#5ec58c' : '#bcc6f8') + '"/>' +
      icon +
      (Number(d.qty) > 1 ? '<circle class="selection-only" cx="' + (cx + 15 * k) + '" cy="' + (cy - 14 * k) + '" r="9" fill="#f59e0b"/>' +
        '<text class="selection-only" x="' + (cx + 15 * k) + '" y="' + (cy - 11 * k) + '" fill="#fff" font-size="10" font-weight="bold" text-anchor="middle">' + d.qty + '</text>' : '') +
      '<text class="device-name" x="' + cx + '" y="' + (cy + rad + 13) + '">' + esc(name) + '</text>' +
      '</g>';
  }
  /* 底图：导入的图纸/图片，铺在网格下方，可缩放平移 */
  function blueprintSvg(bp) {
    if (!bp || !bp.visible || !bp.data) return '';
    return '<image id="blueprintImg" x="' + bp.x + '" y="' + bp.y + '" width="' + bp.w + '" height="' + bp.h +
      '" href="' + esc(bp.data) + '" preserveAspectRatio="none" opacity="' + bp.opacity + '" pointer-events="none"/>';
  }
  /* 引线标注：虚线 + 可自由拖动的备注标签 */
  function leaderWidth(text) {
    var w = 0;
    for (var i = 0; i < text.length; i++) w += text.charCodeAt(i) > 255 ? 13 : 7;
    return Math.max(70, Math.min(220, w + 20));
  }
  // 未自定义坐标时，按左右侧与 ty 计算默认标签中心
  function leaderDefaultPos(l, w) {
    var side = l.side === 'right' ? 'right' : 'left';
    var ty = clamp(Number(l.ty) || 56, 20, App.CANVAS_H - 20);
    var cx = side === 'left' ? 18 + w / 2 : App.CANVAS_W - 18 - w / 2;
    return { x: cx, y: ty };
  }
  function leaderPos(l, w) {
    var def = leaderDefaultPos(l, w);
    return {
      x: typeof l.lx === 'number' && isFinite(l.lx) ? clamp(l.lx, 30, App.CANVAS_W - 30) : def.x,
      y: typeof l.ly === 'number' && isFinite(l.ly) ? clamp(l.ly, 22, App.CANVAS_H - 22) : def.y
    };
  }
  function leadersSvg() {
    var st = App.store.active(), out = [];
    st.devices.forEach(function (d) {
      if (!d.leaders || !d.leaders.length) return;
      var anchor = deviceAnchor(d), cx = anchor.x * S, cy = anchor.y * S;
      d.leaders.forEach(function (l) {
        var text = l.text || (App.store.productById(d.productId) || {}).name || '设备';
        var w = leaderWidth(text), pos = leaderPos(l, w);
        var attachX = cx <= pos.x ? pos.x - w / 2 : pos.x + w / 2;
        var bendX = attachX + (cx <= pos.x ? -Math.min(46, Math.abs(cx - attachX) * 0.35) : Math.min(46, Math.abs(cx - attachX) * 0.35));
        // 直角折线：设备 → 水平引出 → 竖直 → 水平接入标签
        var path = 'M ' + cx + ' ' + cy + ' L ' + bendX + ' ' + cy + ' L ' + bendX + ' ' + pos.y + ' L ' + attachX + ' ' + pos.y;
        out.push(
          '<g class="leader-group" data-leader="' + esc(l.id) + '" data-dev="' + esc(d.id) + '">' +
          '<path d="' + path + '" fill="none" stroke="transparent" stroke-width="14" pointer-events="stroke"/>' +
          '<path d="' + path + '" fill="none" stroke="#ef7a52" stroke-width="1.6" stroke-dasharray="6 5" pointer-events="none"/>' +
          '<circle cx="' + cx + '" cy="' + cy + '" r="4" fill="#ef7a52" pointer-events="none"/>' +
          '<rect x="' + (pos.x - w / 2) + '" y="' + (pos.y - 15) + '" width="' + w + '" height="30" rx="15" fill="#fff3ec" stroke="#f7c4a8" stroke-width="1"/>' +
          '<text x="' + pos.x + '" y="' + (pos.y + 4) + '" fill="#b4502a" font-size="12" font-weight="600" text-anchor="middle" pointer-events="none">' + esc(text) + '</text>' +
          '</g>'
        );
      });
    });
    return out.join('');
  }
  /* 墙 / 门 / 窗 / 玻璃门线段：2D 用不同颜色区分，3D 中立体化为不同构件 */
  function segmentsSvg(kind) {
    var st = App.store.active(), cfg = segCfg(kind);
    return (st[cfg.field] || []).map(function (s) {
      var a = [s.x1 * S, s.y1 * S, s.x2 * S, s.y2 * S];
      var d = 'M ' + a[0] + ' ' + a[1] + ' L ' + a[2] + ' ' + a[3];
      return '<g class="' + cfg.cls + '-seg" data-kind="' + kind + '" data-id="' + esc(s.id) + '">' +
        '<path class="seg-hit" d="' + d + '" fill="none" stroke="transparent" stroke-width="16"/>' +
        '<path d="' + d + '" fill="none" stroke="' + cfg.color + '" stroke-width="7" stroke-linecap="square" pointer-events="none"/>' +
        '<path d="' + d + '" fill="none" stroke="#ffffff" stroke-width="1.6" opacity=".6" pointer-events="none"/>' +
        '</g>';
    }).join('');
  }
  function render() {
    var st = App.store.active();
    blueprintLayer.innerHTML = blueprintSvg(st.blueprint);
    yardsLayer.innerHTML = (st.yards || []).map(yardSvg).join('');
    roomsLayer.innerHTML = st.rooms.map(roomSvg).join('');
    wallsLayer.innerHTML = segmentsSvg('wall');
    doorsLayer.innerHTML = segmentsSvg('door');
    windowsLayer.innerHTML = segmentsSvg('window');
    glassLayer.innerHTML = segmentsSvg('glass');
    railingsLayer.innerHTML = segmentsSvg('railing');
    devicesLayer.innerHTML = st.devices.map(deviceSvg).join('');
    leadersLayer.innerHTML = leadersSvg();
  }

  /* ---------- 工具 / 选择 ---------- */
  function setTool(t) {
    tool = t;
    plan.classList.remove('tool-room', 'tool-wall', 'tool-door', 'tool-window', 'tool-glass', 'tool-railing', 'tool-yard', 'tool-device', 'tool-delete');
    if (t !== 'select') plan.classList.add('tool-' + t);
    if (t !== 'device') pendingProduct = null;
    document.querySelectorAll('#toolGrid .tool-card').forEach(function (b) {
      b.classList.toggle('active', b.dataset.tool === t);
    });
    if (App.ui) App.ui.toolChanged(t);
  }
  function setPending(id) {
    pendingProduct = id;
    setTool('device');
    pendingProduct = id;
    if (App.ui) App.ui.toolChanged('device');
  }
  function select(type, id) {
    selection = type ? { type: type, id: id } : null;
    render();
    if (App.ui) App.ui.selectionChanged(selection);
  }
  function deleteById(type, id) {
    var st = App.store.active();
    if (type === 'wall' || type === 'door' || type === 'window' || type === 'glass' || type === 'railing') {
      var okS = App.store.removeSegment(type, id);
      if (okS) {
        if (selection && selection.id === id) select(null);
        refresh();
      }
      return okS;
    }
    if (type === 'yard') {
      var okY = App.store.removeYard(id);
      if (okY) {
        if (selection && selection.id === id) select(null);
        refresh();
      }
      return okY;
    }
    var key = type === 'room' ? 'rooms' : 'devices';
    var idx = st[key].findIndex(function (x) { return x.id === id; });
    if (idx < 0) return false;
    st[key].splice(idx, 1);
    App.store.commit();
    if (selection && selection.id === id) select(null);
    refresh();
    return true;
  }
  function deleteSelected() {
    if (!selection) return false;
    var ok = deleteById(selection.type, selection.id);
    if (ok) select(null);
    return ok;
  }

  /* ---------- 添加对象 ---------- */
  function addRoom(x, y, w, h) {
    var st = App.store.active();
    var names = [{ n: '客厅', t: '客厅' }, { n: '主卧', t: '卧室' }, { n: '次卧', t: '卧室' },
      { n: '厨房', t: '厨房' }, { n: '卫生间', t: '卫生间' }, { n: '餐厅', t: '餐厅' }];
    var pick = names[st.rooms.length] || { n: '房间' + (st.rooms.length + 1), t: '其他' };
    var type = App.ROOM_TYPES.filter(function (t) { return t.name === pick.t; })[0];
    var room = {
      id: App.store.uid('room'), name: pick.n, type: pick.t,
      color: (type && type.color) || '#f3f4f6', x: x, y: y, w: w, h: h
    };
    st.rooms.push(room);
    App.store.commit();
    setTool('select'); select('room', room.id);
    refresh();
    return room;
  }
  function addYard(x, y, w, h) {
    var st = App.store.active();
    var names = ['院子', '庭院', '露台', '花园', '无墙区'];
    var name = names[(st.yards || []).length] || ('院子' + ((st.yards || []).length + 1));
    App.store.addYard({ name: name, x: x, y: y, w: w, h: h });
    setTool('select'); select('yard', (st.yards[st.yards.length - 1] || {}).id);
    refresh();
    return st.yards[st.yards.length - 1];
  }
  function addDevice(productId, xMeters, yMeters) {
    var st = App.store.active();
    var p = App.store.productById(productId);
    if (!p) return null;
    var d = {
      id: App.store.uid('dev'), productId: productId, qty: 1, note: '', scale: 1,
      x: +clamp(xMeters, 0.2, (App.CANVAS_W / S) - 0.2).toFixed(3),
      y: +clamp(yMeters, 0.2, (App.CANVAS_H / S) - 0.2).toFixed(3)
    };
    if (p.shape === 'line') { d.len = Number(p.length) || 2; d.angle = 0; }
    st.devices.push(d);
    App.store.commit();
    select('device', d.id);
    refresh();
    return d;
  }

  /* ---------- 指针交互 ---------- */
  // 手绘墙线：以起点为锚，按拖动主轴正交化为水平/垂直直线
  function wallPreview(x0, y0, px, py) {
    var x = snap(clamp(px, 0, App.CANVAS_W)), y = snap(clamp(py, 0, App.CANVAS_H));
    var dx = Math.abs(x - x0), dy = Math.abs(y - y0);
    var ex = dx >= dy ? x : x0, ey = dx >= dy ? y0 : y;
    return {
      x1: x0, y1: y0, x2: ex, y2: ey,
      len: Math.sqrt(Math.pow(ex - x0, 2) + Math.pow(ey - y0, 2)) / S
    };
  }
  function updateLinearNode(el, d, p) {
    if (!el) return;
    var e = lineEnds(d), mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    var lines = el.querySelectorAll('line');
    ['x1', 'y1', 'x2', 'y2'].forEach(function (attr, i) {
      var v = i % 2 === 0 ? (i < 2 ? e.a.x : e.b.x) : (i < 2 ? e.a.y : e.b.y);
      for (var k = 0; k < lines.length; k++) lines[k].setAttribute(attr, v);
    });
    var ends = el.querySelectorAll('[data-handle]');
    if (ends[0]) { ends[0].setAttribute('cx', e.a.x); ends[0].setAttribute('cy', e.a.y); }
    if (ends[1]) { ends[1].setAttribute('cx', e.b.x); ends[1].setAttribute('cy', e.b.y); }
    var label = el.querySelector('.line-label');
    if (label) {
      label.setAttribute('x', mx); label.setAttribute('y', my - 14);
      label.textContent = p.name.slice(0, 7) + (p.name.length > 7 ? '…' : '') + ' · ' + (Number(d.len) || 2).toFixed(1) + 'm';
    }
  }
  function pointerDownInner(e) {
    if (e.button !== 0 && e.button !== 1) return;
    // 中键 / 空格 + 左键：任意位置平移画布
    if (e.button === 1 || spaceDown) {
      drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false };
      capturePointer(e); e.preventDefault(); return;
    }
    var pt = toSvg(e);
    // 引线标签/虚线：点选设备，且可自由拖动标签位置
    var lg = e.target.closest ? e.target.closest('[data-leader]') : null;
    if (lg && tool === 'select') {
      var devId = lg.dataset.dev, leaderId = lg.dataset.leader;
      var ld = App.store.active().devices.filter(function (x) { return x.id === devId; })[0];
      var lObj = ld && (ld.leaders || []).filter(function (x) { return x.id === leaderId; })[0];
      select('device', devId);
      if (lObj) {
        var lw = leaderWidth(lObj.text || (App.store.productById(ld.productId) || {}).name || '设备');
        var lp = leaderPos(lObj, lw);
        drag = {
          mode: 'leader', devId: devId, leaderId: leaderId, sx: pt.x, sy: pt.y,
          ox: lp.x, oy: lp.y, hadCustom: typeof lObj.lx === 'number', moved: false
        };
        capturePointer(e);
        if (App.ui) App.ui.toast('拖动标签可自由摆放位置', 'ok');
      }
      e.preventDefault();
      return;
    }
    var target = e.target.closest ? e.target.closest('[data-kind]') : null;
    var kind = target && target.dataset.kind, id = target && target.dataset.id;

    if (tool === 'delete') {
      if (kind) { deleteById(kind, id); e.preventDefault(); }
      return;
    }
    if (tool === 'room') {
      drag = { mode: 'draw', sx: snap(clamp(pt.x, 0, App.CANVAS_W)), sy: snap(clamp(pt.y, 0, App.CANVAS_H)) };
      capturePointer(e);
      e.preventDefault();
      return;
    }
    if (tool === 'yard') {
      drag = { mode: 'yard-draw', sx: snap(clamp(pt.x, 0, App.CANVAS_W)), sy: snap(clamp(pt.y, 0, App.CANVAS_H)) };
      capturePointer(e);
      e.preventDefault();
      return;
    }
    // 手绘直线：墙默认成为墙段，门/窗/玻璃门为贴墙线段；正交吸附为水平/垂直
    if (lineTools.indexOf(tool) >= 0) {
      drag = { mode: tool + '-line', sx: snap(clamp(pt.x, 0, App.CANVAS_W)), sy: snap(clamp(pt.y, 0, App.CANVAS_H)) };
      capturePointer(e);
      e.preventDefault();
      return;
    }
    if (tool === 'device') {
      if (!pendingProduct) {
        if (App.ui) App.ui.toast('请先在产品库选择一个产品，或直接拖入图纸', 'err');
        return;
      }
      // 不做网格吸附，保证点位精确落在鼠标位置（与拖拽放置一致）
      addDevice(pendingProduct, meters(pt.x), meters(pt.y));
      e.preventDefault();
      return;
    }
    // select
    if (kind) {
      var st = App.store.active();
      // 无墙区与房间一样：点击选中并在右侧编辑属性，拖动 = 平移画布
      if (kind === 'yard') {
        var yard = (st.yards || []).filter(function (o) { return o.id === id; })[0];
        if (!yard) return;
        select('yard', id);
        drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false };
        capturePointer(e);
        e.preventDefault();
        return;
      }
      var obj = (kind === 'room' ? st.rooms : st.devices).filter(function (o) { return o.id === id; })[0];
      if (!obj) return;
      // 房间不再单独移动：按住房间拖动 = 平移整个画布（仍可选中并在右侧编辑属性）
      if (kind === 'room') {
        select('room', id);
        drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false };
        capturePointer(e);
        e.preventDefault();
        return;
      }
      var handle = e.target.closest ? e.target.closest('[data-handle]') : null;
      select(kind, id);
      // select() 会重绘一次，从重绘后的节点中取到当前对象，拖动期间只做位移不重建
      var layer = kind === 'room' ? roomsLayer : devicesLayer;
      var el = layer.querySelector('[data-id="' + id + '"]');
      if (kind === 'device' && handle) {
        var ends = lineEnds(obj);
        drag = {
          mode: 'line-end', id: id, handle: handle.dataset.handle, sx: pt.x, sy: pt.y,
          bx: ends.b.x, by: ends.b.y, ox: obj.x, oy: obj.y,
          olen: obj.len, oangle: obj.angle, el: el, moved: false
        };
      } else {
        drag = {
          mode: 'move', kind: kind, id: id, sx: pt.x, sy: pt.y,
          ox: kind === 'room' ? obj.x : obj.x * S,
          oy: kind === 'room' ? obj.y : obj.y * S,
          el: el, moved: false
        };
      }
      capturePointer(e);
      e.preventDefault();
    } else {
      select(null);
      // 空白处按住拖动 = 平移画布（滚轮缩放，空格/中键也可平移）
      drag = { mode: 'pan', sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false };
      capturePointer(e);
      e.preventDefault();
    }
  }
  function onPointerDown(e) {
    pointerDownInner(e);
    holdScroll();
  }
  function onPointerMove(e) {
    if (!drag) return;
    keepScrollStill();
    var pt = toSvg(e);
    if (drag.mode === 'pan') {
      var pdx = e.clientX - drag.sx, pdy = e.clientY - drag.sy;
      if (!drag.moved && Math.abs(pdx) + Math.abs(pdy) < 3) return;
      drag.moved = true;
      pan.x = drag.ox + pdx; pan.y = drag.oy + pdy;
      applyTransform();
      plan.classList.add('panning');
      e.preventDefault();
      return;
    }
    if (drag.mode === 'leader') {
      var dxL = pt.x - drag.sx, dyL = pt.y - drag.sy;
      if (!drag.moved && Math.abs(dxL) + Math.abs(dyL) < 3) return;
      drag.moved = true;
      var devL = App.store.active().devices.filter(function (x) { return x.id === drag.devId; })[0];
      var objL = devL && (devL.leaders || []).filter(function (x) { return x.id === drag.leaderId; })[0];
      if (objL) {
        objL.lx = +clamp(drag.ox + dxL, 30, App.CANVAS_W - 30).toFixed(1);
        objL.ly = +clamp(drag.oy + dyL, 22, App.CANVAS_H - 22).toFixed(1);
        objL.side = objL.lx < App.CANVAS_W / 2 ? 'left' : 'right';
        objL.ty = objL.ly;
        leadersLayer.innerHTML = leadersSvg();
      }
      e.preventDefault();
      return;
    }
    if (drag.mode === 'line-end') {
      var stL = App.store.active();
      var dL = stL.devices.filter(function (o) { return o.id === drag.id; })[0];
      var pL = dL && App.store.productById(dL.productId);
      if (!dL || !pL) return;
      var dx2, dy2;
      if (drag.handle === 'b') {
        dx2 = pt.x - dL.x * S; dy2 = pt.y - dL.y * S;
      } else {
        dL.x = +clamp(pt.x / S, 0.2, App.CANVAS_W / S - 0.2).toFixed(3);
        dL.y = +clamp(pt.y / S, 0.2, App.CANVAS_H / S - 0.2).toFixed(3);
        dx2 = drag.bx - pt.x; dy2 = drag.by - pt.y;
      }
      dL.len = +clamp(Math.sqrt(dx2 * dx2 + dy2 * dy2) / S, 0.25, 20).toFixed(3);
      dL.angle = Math.round(Math.atan2(dy2, dx2) * 180 / Math.PI);
      drag.moved = true;
      updateLinearNode(drag.el, dL, pL);
      e.preventDefault();
      return;
    }
    if (drag.mode.indexOf('-line') >= 0) {
      var lineMode = drag.mode.replace('-line', '');
      var wl = wallPreview(drag.sx, drag.sy, pt.x, pt.y);
      var mxW = (wl.x1 + wl.x2) / 2, myW = (wl.y1 + wl.y2) / 2;
      var cls = 'draft-' + (lineMode === 'glass' ? 'glass' : lineMode === 'window' ? 'window' : lineMode);
      var lbl = cls + '-label';
      draftLayer.innerHTML =
        '<path class="' + cls + '" d="M ' + wl.x1 + ' ' + wl.y1 + ' L ' + wl.x2 + ' ' + wl.y2 + '"/>' +
        '<text class="' + lbl + '" x="' + mxW + '" y="' + (myW - 12) + '">' + wl.len.toFixed(2) + ' m</text>';
      e.preventDefault();
      keepScrollStill();
      return;
    }
    if (drag.mode === 'draw') {
      var x = snap(clamp(pt.x, 0, App.CANVAS_W)), y = snap(clamp(pt.y, 0, App.CANVAS_H));
      var rx = Math.min(drag.sx, x), ry = Math.min(drag.sy, y);
      var rw = Math.abs(x - drag.sx), rh = Math.abs(y - drag.sy);
      draftLayer.innerHTML = '<rect class="draft-rect" x="' + rx + '" y="' + ry + '" width="' + rw + '" height="' + rh + '"/>';
      e.preventDefault();
      keepScrollStill();
      return;
    }
    if (drag.mode === 'yard-draw') {
      var yx = snap(clamp(pt.x, 0, App.CANVAS_W)), yy = snap(clamp(pt.y, 0, App.CANVAS_H));
      var yrx = Math.min(drag.sx, yx), yry = Math.min(drag.sy, yy);
      var yrw = Math.abs(yx - drag.sx), yrh = Math.abs(yy - drag.sy);
      draftLayer.innerHTML = '<rect class="draft-yard" x="' + yrx + '" y="' + yry + '" width="' + yrw + '" height="' + yrh + '"/>';
      e.preventDefault();
      keepScrollStill();
      return;
    }
    if (drag.mode === 'move') {
      var dx = pt.x - drag.sx, dy = pt.y - drag.sy;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && !drag.moved) return;
      drag.moved = true;
      var st = App.store.active();
      var arr = drag.kind === 'room' ? st.rooms : st.devices;
      var obj = arr.filter(function (o) { return o.id === drag.id; })[0];
      if (!obj) return;
      var nx = snap(drag.ox + dx), ny = snap(drag.oy + dy);
      if (drag.kind === 'room') {
        obj.x = clamp(nx, 0, App.CANVAS_W - obj.w);
        obj.y = clamp(ny, 0, App.CANVAS_H - obj.h);
      } else {
        obj.x = +clamp(nx / S, 0.2, App.CANVAS_W / S - 0.2).toFixed(3);
        obj.y = +clamp(ny / S, 0.2, App.CANVAS_H / S - 0.2).toFixed(3);
      }
      // 仅平移已有节点，避免每帧重建 DOM 导致选中框/hover 闪烁
      var curX = drag.kind === 'room' ? obj.x : obj.x * S;
      var curY = drag.kind === 'room' ? obj.y : obj.y * S;
      if (drag.el) drag.el.setAttribute('transform', 'translate(' + (curX - drag.ox) + ' ' + (curY - drag.oy) + ')');
      e.preventDefault();
    }
  }
  function cancelDrag() {
    if (!drag) return;
    if (drag.mode === 'leader' && drag.moved) {
      var devC = App.store.active().devices.filter(function (x) { return x.id === drag.devId; })[0];
      var objC = devC && (devC.leaders || []).filter(function (x) { return x.id === drag.leaderId; })[0];
      if (objC) {
        if (drag.hadCustom) { objC.lx = drag.ox; objC.ly = drag.oy; }
        else { delete objC.lx; delete objC.ly; }
      }
    }
    if ((drag.mode === 'move' || drag.mode === 'line-end') && drag.moved) {
      var st = App.store.active();
      var arr = drag.kind === 'room' ? st.rooms : st.devices;
      var obj = arr.filter(function (o) { return o.id === drag.id; })[0];
      if (obj) {
        if (drag.kind === 'room') { obj.x = drag.ox; obj.y = drag.oy; }
        else { obj.x = +(drag.ox / S).toFixed(3); obj.y = +(drag.oy / S).toFixed(3); }
        if (drag.mode === 'line-end') { obj.len = drag.olen; obj.angle = drag.oangle; }
      }
    }
    if (drag.mode === 'pan' && drag.moved) {
      pan.x = drag.ox; pan.y = drag.oy; applyTransform();
    }
    if (drag.el) drag.el.removeAttribute('transform');
    plan.classList.remove('panning');
    draftLayer.innerHTML = '';
    drag = null;
    render();
  }
  function onPointerUp(e) {
    if (!drag) return;
    keepScrollStill();
    // 释放指针捕获，避免下一次操作时坐标目标错乱
    try {
      if (plan.hasPointerCapture && plan.hasPointerCapture(e.pointerId)) plan.releasePointerCapture(e.pointerId);
    } catch (err) { /* 某些浏览器在 pointerup 后已自动释放 */ }
    if (drag.mode.indexOf('-line') >= 0) {
      var kind = drag.mode.replace('-line', '');
      var ptW = toSvg(e);
      var w = wallPreview(drag.sx, drag.sy, ptW.x, ptW.y);
      draftLayer.innerHTML = '';
      var minLen = 0.35;
      if (w.len >= minLen) {
        var seg = {
          x1: +(w.x1 / S).toFixed(3), y1: +(w.y1 / S).toFixed(3),
          x2: +(w.x2 / S).toFixed(3), y2: +(w.y2 / S).toFixed(3)
        };
        App.store.addSegment(kind, seg);
        refresh();
        var names = { wall: '墙段', door: '门洞', window: '窗户', glass: '玻璃门', railing: '防护栏' };
        var tips = {
          wall: '3D 场景自动立体化',
          door: '3D 场景会在该墙上开门',
          window: '3D 场景会生成带玻璃的半高窗',
          glass: '3D 场景会生成落地玻璃推拉门',
          railing: '3D 场景会立成带立柱的防护栏杆'
        };
        if (App.ui) App.ui.toast('已画 ' + w.len.toFixed(2) + ' m ' + names[kind] + '，' + tips[kind] + '（可继续画）', 'ok');
      } else if (App.ui) App.ui.toast('线段太短，请拖出至少 ' + minLen + ' 米的直线', 'err');
    } else if (drag.mode === 'draw') {
      var pt = toSvg(e);
      var x = snap(clamp(pt.x, 0, App.CANVAS_W)), y = snap(clamp(pt.y, 0, App.CANVAS_H));
      var rx = Math.min(drag.sx, x), ry = Math.min(drag.sy, y);
      var rw = Math.abs(x - drag.sx), rh = Math.abs(y - drag.sy);
      draftLayer.innerHTML = '';
      if (rw >= 30 && rh >= 30) addRoom(rx, ry, rw, rh);
      else if (App.ui) App.ui.toast('房间太小，请拖拽绘制更大的区域', 'err');
    } else if (drag.mode === 'yard-draw') {
      var yp = toSvg(e);
      var yx = snap(clamp(yp.x, 0, App.CANVAS_W)), yy = snap(clamp(yp.y, 0, App.CANVAS_H));
      var yrx = Math.min(drag.sx, yx), yry = Math.min(drag.sy, yy);
      var yrw = Math.abs(yx - drag.sx), yrh = Math.abs(yy - drag.sy);
      draftLayer.innerHTML = '';
      if (yrw >= 30 && yrh >= 30) addYard(yrx, yry, yrw, yrh);
      else if (App.ui) App.ui.toast('无墙区太小，请拖拽绘制更大的区域', 'err');
    } else if (drag.mode === 'move' || drag.mode === 'line-end' || drag.mode === 'leader') {
      if (drag.moved) {
        App.store.commit();
        refresh();
      }
    } else if (drag.mode === 'pan') {
      if (drag.moved) savePan();
      plan.classList.remove('panning');
    }
    drag = null;
  }

  function setZoom(z) {
    zoom = clamp(z, 0.3, 3);
    applyTransform();
    if (App.ui) App.ui.zoomChanged(zoom);
  }
  function getZoom() { return zoom; }
  function getPan() { return pan; }
  function setPan(p) {
    pan = { x: Number(p && p.x) || 0, y: Number(p && p.y) || 0 };
    applyTransform();
  }
  // 以光标位置为锚点缩放
  function zoomAt(clientX, clientY, factor) {
    var anchor = clientToSvg(clientX, clientY);      // 缩放前光标下的图纸坐标
    var target = clamp(zoom * factor, 0.3, 3);
    zoom = target; applyTransform();
    var after = svgToClient(anchor.x, anchor.y);     // 缩放后该图纸点落到屏幕的位置
    if (after) {
      pan.x += clientX - after.x;
      pan.y += clientY - after.y;
      applyTransform();
    }
    savePan();
    if (App.ui) App.ui.zoomChanged(zoom);
  }

  App.editor = {
    init: function () {
      plan = document.getElementById('plan');
      roomsLayer = document.getElementById('roomsLayer');
      devicesLayer = document.getElementById('devicesLayer');
      draftLayer = document.getElementById('draftLayer');
      blueprintLayer = document.getElementById('blueprintLayer');
      leadersLayer = document.getElementById('leadersLayer');
      wallsLayer = document.getElementById('wallsLayer');
      doorsLayer = document.getElementById('doorsLayer');
      windowsLayer = document.getElementById('windowsLayer');
      glassLayer = document.getElementById('glassLayer');
      railingsLayer = document.getElementById('railingsLayer');
      yardsLayer = document.getElementById('yardsLayer');
      scrollHost = document.getElementById('canvasScroll');
      if (scrollHost) scrollHost.addEventListener('scroll', function () { if (drag) keepScrollStill(); });
      plan.addEventListener('pointerdown', onPointerDown);
      plan.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', cancelDrag);
      window.addEventListener('blur', cancelDrag);
      plan.addEventListener('dblclick', function (e) {
        var t = e.target.closest ? e.target.closest('[data-kind]') : null;
        if (t) { select(t.dataset.kind, t.dataset.id); if (App.ui) App.ui.openTab('props'); }
      });
      window.addEventListener('keydown', function (e) {
        var tag = (e.target.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (e.code === 'Space') { spaceDown = true; plan.classList.add('space-pan'); e.preventDefault(); }
      });
      window.addEventListener('keyup', function (e) {
        if (e.code === 'Space') { spaceDown = false; plan.classList.remove('space-pan'); }
      });
      setZoom(App.store.active().view.zoom || 1);
      setPan(App.store.active().view.pan);
      render();
    },
    render: render,
    refresh: refresh,
    setTool: setTool,
    getTool: function () { return tool; },
    setPending: setPending,
    getPending: function () { return pendingProduct; },
    select: select,
    cancelDrag: cancelDrag,
    getSelection: function () { return selection; },
    deleteSelected: deleteSelected,
    deleteById: deleteById,
    addDevice: addDevice,
    addRoom: addRoom,
    addYard: addYard,
    setZoom: setZoom,
    getZoom: getZoom,
    setPan: setPan,
    getPan: getPan,
    zoomAt: zoomAt,
    clientToSvg: clientToSvg,
    // 选中设备后用滚轮调整该产品的显示尺寸
    scaleSelected: function (delta) {
      if (!selection || selection.type !== 'device') return null;
      var d = App.store.active().devices.filter(function (x) { return x.id === selection.id; })[0];
      if (!d) return null;
      d.scale = +clamp((isFinite(Number(d.scale)) ? Number(d.scale) : 1) + delta, 0.5, 3).toFixed(2);
      App.store.commit();
      refresh();
      return d.scale;
    },
    resetView: function () { setPan({ x: 0, y: 0 }); setZoom(1); },
    clearPending: function () { pendingProduct = null; if (App.ui) App.ui.toolChanged(tool); }
  };
})(window);
