/* iso3d.js — 等距(isometric)3D 场景渲染器
 * 核心：把 2D 图纸中的墙段（横线/竖线）立体化成有高度、有厚度、带顶面与侧面明暗的墙体。
 * 墙段严格来自 st.walls（2D 红色墙线，可手绘、从房间边界生成或从导入图纸识别，见 importer.detectWallLines）。
 * 另有带厚度的地板基座、剖切近墙、独立成品门窗框、发光设备点位，与图纸数据实时联动；
 * 在 3D 画布上按住左右拖动即可连续旋转视角（Shift / 中键拖动才是平移场景），
 * 右侧「实时场景」面板可调颜色/亮度、太阳时刻与房屋朝向（进光角度）、开阔度、镜像、门窗与外景，
 * 这些只改显示层、不改几何与点击落点。纯 Canvas 2D 实现，零第三方依赖。
 */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};
  var canvas, ctx, W = 1200, H = 800, dpr = 1;
  var ELEV = 30;            // 俯仰角（度）：3°≈人视平视，30°=等距立体，62°≈俯视；入场动画会临时改变它
  var COS = Math.cos(ELEV * Math.PI / 180), SIN = Math.sin(ELEV * Math.PI / 180);
  var TILE = 46;            // 每米对应的等距缩放基准
  var ZPIX = 36;            // 每米高度对应的像素基准（普通户型）；密集/上传图纸由 sceneZPix() 拉高
  var SCENE_SCALE = 1;      // 场景缩放基准；3D 画面本身通过收起侧栏等比放大显示，避免裁切模型
  var introFit = null, introRaf = 0, introPlaying = false;  // 入场动画期间冻结自动适配，避免画面忽大忽小
  var SPREAD_DENSE_WALLS = 18;   // 墙段数达到该值（没有底图时）也按密集户型处理
  /* 让 3D 空间「不拥挤」的显示层系数（不改几何数据）：
     · 平面舒展：把米坐标 x/y 放大后再投影，房间地面相对墙体与设备圆牌更开阔；
     · 墙体减薄：把墙厚按开阔度收窄，墙只占很细的一条边，室内大片地面露出；
     · 墙高放大：拉高「每米墙高对应像素」，让墙挺拔而不再像矮边框；因为墙很薄，高墙并不造成拥挤。
     `sceneHeightScale()` 不再压低墙高（恒为 1.0）。反投影（地面 z=0）不受影响，点击放置仍精确。 */
  // 「空间开阔度」0~100：控制水平面舒展、墙体厚度与墙高像素基准，右侧面板滑块实时调节并记住选择。
  // 0=紧凑（墙较厚、地面较窄），100=极开阔（墙薄如细线、墙更高、地面大幅铺开）；默认 70 已明显偏开阔。
  var OPEN_KEY = 'whole-home-design:3dOpenness:v1';
  var openness = 70;
  try {
    var rawOpen = global.localStorage && global.localStorage.getItem(OPEN_KEY);
    var savedOpen = (rawOpen === null || rawOpen === undefined || rawOpen === '') ? NaN : Number(rawOpen);
    if (isFinite(savedOpen) && savedOpen >= 0 && savedOpen <= 100) openness = savedOpen;
  } catch (e) { }
  var WALL_H = 2.65;        // 墙高（米）——图纸墙线一律立成整面墙
  var WALL_T = 0.22;        // 墙厚基准上限（米）；实际厚度由 sceneWallT() 按开阔度收窄
  var SLAB = 0.15;          // 整体 150mm 厚柔光砖地面（一整块，不再为每个房间生成凸起台子）
  var STUB_H = 0.42;        // 「剖切墙」模式下近侧矮墙高度
  var DOOR_H = 2.05;        // 普通门洞高
  var WIN_B = 0.85, WIN_T = 2.15; // 窗台高 / 窗顶高（半高窗，离地）
  var GLASS_H = 2.35;       // 玻璃门高（落地、比普通门更高）
  var wallMode = 'solid';   // solid=图纸墙线全高立体化（近墙透视）; cutaway=近墙剖切矮墙
  var rot = 0;              // 0/1/2/3 → 四个朝向（与图纸 orientation 同步，决定默认 3D 视角）
  var yaw = 0;              // 3D 视角偏航角（度，0~360），画布上按住左右拖动连续旋转；rot*90 为其基准值
  var cosY = 1, sinY = 0;   // 缓存的 cos/sin(-yaw)，用于把原始坐标旋转到当前视角
  var zoom = 1;
  var showLabels = true;
  var mode = '2d';
  var drag = null;         // 设备拖动
  var panDrag = null;      // 中键 / Shift 按住拖动 = 平移整个 3D 场景
  var orbitDrag = null;    // 左键在画布上按住滑动 = 连续旋转视角（偏航角）
  var ORBIT_SENS = 0.35;   // 每 1 画布像素对应的偏航角（度）；拖约 260px 转 90°
  var pan = { x: 0, y: 0 };
  var hitList = [];
  var imgCache = {};
  var M = null;
  var S = App.SCALE;

  var C = {
    bgTop: '#0b1124', bgBottom: '#1d2544', glow: 'rgba(74,104,208,.26)',
    floorTop: '#2d3760',
    floorX: '#1a2240', floorY: '#141b36', floorEdge: 'rgba(150,174,255,.30)',
    // 实墙：紫灰不透明、两侧面明暗分明、亮墙顶；透视墙（近侧）半透明以便看清室内
    wallX: '#6b76ad', wallY: '#4a5488', wallTop: '#cdd9ff', wallEdge: 'rgba(226,238,255,.85)',
    wallFoot: 'rgba(12,18,42,.55)',
    ghostX: 'rgba(150,166,225,.34)', ghostY: 'rgba(112,130,200,.34)', ghostTop: 'rgba(206,220,255,.62)',
    stubX: 'rgba(96,112,178,.72)', stubY: 'rgba(70,86,148,.78)',
    light: '#ffc06a', point: '#5b7cfa', pointGlow: 'rgba(82,116,255,.55)',
    // 窗：青绿框 + 淡青半透明玻璃 + 亮窗台；玻璃门：紫框 + 淡紫玻璃 + 地轨 / 把手
    doorFrame: 'rgba(120,190,255,.95)',
    winFrame: 'rgba(96,232,190,.95)', winPane: 'rgba(110,225,200,.28)', winSill: 'rgba(186,250,230,.92)',
    glassFrame: 'rgba(198,152,255,.95)', glassTrack: 'rgba(224,206,255,.9)',
    text: '#e6ecff', textDim: '#96a4cc'
  };

  /* ---------- 实时场景配置（右侧操控面板，只改显示层，不写入项目数据） ---------- */
  var SCENE_KEY = 'whole-home-design:3dScene:v1';
  var CFG_DEF = {
    wallColor: '#d8dae2', floorColor: '#e9e3d6', doorColor: '#b98a5e',
    brightness: 100, sunHour: 14, sunIntensity: 78, wallHeight: 2.65,
    facing: 180, // 房屋朝向（度，0=北 90=东 180=南 270=西），决定太阳从哪面墙射入，默认坐北朝南
    mirror: false, doorOpen: 60, frameStyle: 'alu',
    layerWalls: true, layerFloor: true, layerOpenings: true, layerLabels: true,
    layerOutdoor: true, layerSun: true, layerRailings: true, layerYards: true
  };
  var cfg = {};
  function loadScene() {
    Object.keys(CFG_DEF).forEach(function (k) { cfg[k] = CFG_DEF[k]; });
    try {
      var raw = global.localStorage && global.localStorage.getItem(SCENE_KEY);
      var saved = raw ? JSON.parse(raw) : null;
      if (saved) Object.keys(CFG_DEF).forEach(function (k) {
        var v = saved[k];
        if (typeof CFG_DEF[k] === 'boolean' && typeof v === 'boolean') cfg[k] = v;
        else if (typeof CFG_DEF[k] === 'number' && typeof v === 'number' && isFinite(v)) cfg[k] = v;
        else if (typeof CFG_DEF[k] === 'string' && typeof v === 'string' && v.length < 32) cfg[k] = v;
      });
    } catch (e) { }
    clampScene();
  }
  function clampScene() {
    cfg.brightness = Math.max(40, Math.min(160, +cfg.brightness || 100));
    cfg.sunIntensity = Math.max(0, Math.min(100, +cfg.sunIntensity || 0));
    cfg.sunHour = Math.max(5, Math.min(21, +cfg.sunHour || 14));
    cfg.facing = ((+cfg.facing || 0) % 360 + 360) % 360;
    cfg.wallHeight = Math.max(2.4, Math.min(3.0, +cfg.wallHeight || 2.65));
    cfg.doorOpen = Math.max(0, Math.min(90, +cfg.doorOpen || 0));
    cfg.frameStyle = cfg.frameStyle === 'pvc' ? 'pvc' : 'alu';
    if (!/^#[0-9a-fA-F]{6}$/.test(cfg.wallColor)) cfg.wallColor = CFG_DEF.wallColor;
    if (!/^#[0-9a-fA-F]{6}$/.test(cfg.floorColor)) cfg.floorColor = CFG_DEF.floorColor;
    if (!/^#[0-9a-fA-F]{6}$/.test(cfg.doorColor)) cfg.doorColor = CFG_DEF.doorColor;
    WALL_H = cfg.wallHeight;
    showLabels = !!cfg.layerLabels;
  }
  function saveScene() { try { global.localStorage.setItem(SCENE_KEY, JSON.stringify(cfg)); } catch (e) { } }

  // 颜色工具：把用户选的颜色按亮度/日照冷暖调成 3D 里的各面明暗（兼容 #hex 与 rgb(...)）
  function rgbOf(col) {
    if (col.charAt(0) === '#') {
      var n = parseInt(col.slice(1), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    var m = (col.match(/[\d.]+/g) || [0, 0, 0]).map(Number);
    return [m[0] || 0, m[1] || 0, m[2] || 0];
  }
  function shade(col, f, warm, alpha) {
    var c = rgbOf(col), w = warm || 0;
    var r = Math.max(0, Math.min(255, c[0] * f + w * 26));
    var g = Math.max(0, Math.min(255, c[1] * f + w * 9));
    var b = Math.max(0, Math.min(255, c[2] * f - w * 22));
    return alpha == null ? 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')'
      : 'rgba(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ',' + alpha + ')';
  }
  function mixHex(a, b, t) {
    var x = rgbOf(a), y = rgbOf(b);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' + Math.round(x[1] + (y[1] - x[1]) * t) + ',' + Math.round(x[2] + (y[2] - x[2]) * t) + ')';
  }
  // 太阳状态：时刻 → 高度角 / 方位 / 冷暖 / 光照强度。6:00 东、12:00 南、18:00 西。
  // 房屋朝向 facing（0=北 90=东 180=南 270=西）决定太阳相对墙面从哪一侧射入：
  // 默认坐北朝南(180°)时保持原有光线方向；朝向旋转后，光线在地面上的行进方向整体随之旋转。
  function sunState() {
    var h = cfg.sunHour;
    var daylight = Math.max(0, Math.sin((h - 6) / 12 * Math.PI));   // 0=日出日落/夜晚，1=正午
    var az = (h - 6) / 12 * Math.PI;
    var lx = -Math.cos(az), ly = -Math.sin(az);                     // 未计朝向时的光线行进方向
    var r = (cfg.facing - 180) * Math.PI / 180;                     // 朝向修正：南向(180°)不偏移
    var cr = Math.cos(r), sr = Math.sin(r);
    var L = { x: lx * cr - ly * sr, y: lx * sr + ly * cr };         // 按房屋朝向旋转后的光线方向
    var intensity = cfg.sunIntensity / 100;
    var lit = (0.28 + 0.72 * daylight) * (0.72 + 0.28 * intensity) * (cfg.brightness / 100);
    return {
      daylight: daylight, az: az, facing: cfg.facing, L: L, intensity: intensity,
      warm: Math.pow(1 - daylight, 1.6), lit: lit,
      elevDeg: 7 + 63 * daylight,                                   // 太阳高度角（度）
      sunRgb: rgbOf(mixHex('#fff4dc', '#ffab5e', Math.pow(1 - daylight, 1.4)))
    };
  }
  // 按当前配置重算整套配色（原有绘制代码统一读 C / SOLO_COL，无需改动）
  // 「太阳光影」开关是整套光照的总开关：关→冷暗无暖光、屋内明显变暗；开→明亮日照、
  // 受光面/背光面反差加大，让两种场景一眼可辨。
  function refreshPalette() {
    var s = sunState(), sunOn = !!cfg.layerSun;
    var lit = sunOn ? s.lit : 0, warm = sunOn ? s.warm : 0;
    var wallLit = sunOn ? (0.42 + 0.82 * lit) : 0.46;   // 无光照时墙面整体压暗、无方向明暗
    C.bgTop = mixHex(mixHex('#0b1124', '#bcd8f2', Math.min(1, lit * 1.05)), '#f6c9a0', warm * 0.35);
    C.bgBottom = mixHex(mixHex('#1d2544', '#e7efe4', Math.min(1, lit * 0.95)), '#f4c9a2', warm * 0.42);
    C.glow = sunOn
      ? 'rgba(' + s.sunRgb.map(Math.round).join(',') + ',' + (0.10 + 0.22 * s.intensity * s.daylight).toFixed(3) + ')'
      : 'rgba(74,104,208,.10)';
    // 地面：白天随日照提亮，夜间整体压到一半以下，柔光砖从暖白变成冷灰
    C.floorTop = shade(cfg.floorColor, sunOn ? (0.90 + 0.30 * lit) : 0.58, 0);
    C.floorX = shade(cfg.floorColor, sunOn ? (0.66 + 0.18 * lit) : 0.44, 0);
    C.floorY = shade(cfg.floorColor, sunOn ? (0.56 + 0.16 * lit) : 0.38, 0);
    C.floorEdge = 'rgba(255,255,255,.42)';
    // 墙面：白天拉开受光面(X)/背光面(Y)反差，立体感更强；夜间两面接近、整体沉下去
    C.wallX = shade(cfg.wallColor, wallLit * (sunOn ? 0.92 : 0.64), warm * 0.25);
    C.wallY = shade(cfg.wallColor, wallLit * (sunOn ? 0.60 : 0.56), warm * 0.25);
    C.wallTop = shade(cfg.wallColor, wallLit * (sunOn ? 1.20 : 0.82), warm * 0.3);
    C.wallEdge = 'rgba(255,255,255,.82)';
    // 近侧墙不再用「深灰渐变玻璃板」——那会让整圈墙看起来像畸形玻璃盒。
    // 改成很淡的浅色薄雾 + 细亮边，只起到「这里有墙」的提示，室内一览无余。
    C.ghostX = shade(cfg.wallColor, 1.06 * wallLit, warm * 0.15, 0.13);
    C.ghostY = shade(cfg.wallColor, 1.00 * wallLit, warm * 0.15, 0.11);
    C.ghostTop = shade(cfg.wallColor, 1.18 * wallLit, warm * 0.15, 0.30);
    C.wallFoot = 'rgba(30,34,48,.42)';
    C.stubX = shade(cfg.wallColor, 0.82 * wallLit, warm * 0.2, 0.78);
    C.stubY = shade(cfg.wallColor, 0.62 * wallLit, warm * 0.2, 0.82);
    C.winFrame = cfg.frameStyle === 'pvc' ? 'rgba(250,251,249,.98)' : 'rgba(112,124,140,.98)';
    C.glassFrame = cfg.frameStyle === 'pvc' ? 'rgba(238,240,242,.98)' : 'rgba(92,104,120,.98)';
    C.doorFrame = cfg.frameStyle === 'pvc' ? 'rgba(248,249,250,.95)' : 'rgba(124,136,152,.95)';
    C.winPane = 'rgba(168,214,226,.28)';
    C.winSill = cfg.frameStyle === 'pvc' ? 'rgba(255,255,255,.95)' : 'rgba(178,190,202,.95)';
    var f = cfg.frameStyle === 'pvc' ? '#eef0f2' : '#78879b';
    SOLO_COL.glass = { x: shade(f, 1.0), y: shade(f, 0.72), top: shade(f, 1.18), edge: 'rgba(255,255,255,.8)' };
    SOLO_COL.track = { x: shade(f, 0.86), y: shade(f, 0.62), top: shade(f, 1.1), edge: 'rgba(255,255,255,.6)' };
    SOLO_COL.window = { x: shade(f, 1.0), y: shade(f, 0.74), top: shade(f, 1.2), edge: 'rgba(255,255,255,.82)' };
    SOLO_COL.door = { x: shade(f, 0.96), y: shade(f, 0.70), top: shade(f, 1.16), edge: 'rgba(255,255,255,.8)' };
  }

  function productImage(p) {
    if (!p.image) return null;
    if (imgCache[p.id]) return imgCache[p.id].ok ? imgCache[p.id].img : null;
    var im = new Image(), rec = imgCache[p.id] = { img: im, ok: false };
    im.onload = function () { rec.ok = true; if (mode === '3d') render(); };
    im.onerror = function () { rec.ok = false; };
    im.src = p.image;
    return null;
  }
  function linearEnd(d) {
    var rad = (Number(d.angle) || 0) * Math.PI / 180, len = Number(d.len) || 2;
    return { x: d.x + len * Math.cos(rad), y: d.y + len * Math.sin(rad) };
  }
  function deviceScale(d) {
    var k = Number(d && d.scale);
    return isFinite(k) ? Math.max(0.5, Math.min(3, k)) : 1;
  }
  // 上传的图纸（带底图）或墙段密集的户型按「密集档」处理，舒展更多、墙压得更矮
  function isDenseScene(st) {
    if (!st) return false;
    var hasBp = !!(st.blueprint && st.blueprint.data);
    return hasBp || (st.walls || []).length >= SPREAD_DENSE_WALLS;
  }
  // 当前场景的平面舒展系数：由空间开阔度与场景密度共同决定
  function sceneSpread(st) {
    var k = openness / 100;
    return isDenseScene(st) ? 2.0 + k * 2.0 : 1.5 + k * 1.2;
  }
  // 墙高不再压缩：保留 2.65m 的实际比例，靠「拉高每米像素」让墙挺拔（见 sceneZPix）
  function sceneHeightScale(st) { return 1.0; }
  // 每米墙高对应的像素：密集/上传图纸档明显拉高，墙才不会像一圈矮边框。
  // 注意 fit 会把墙高计入纵向跨度重新适配，所以只有提高该基准才能真的改变「墙高 : 地面跨度」的比例。
  // 默认 70% 时密集档约 68（普通档约 43），墙在屏幕上的高度约为之前的 2 倍，而地面只缩小约 5%。
  function sceneZPix(st) {
    var k = openness / 100;
    return isDenseScene(st) ? ZPIX + k * 46 : ZPIX + k * 10;
  }
  // 墙体厚度（米）：「不拥挤」主要靠把墙做薄，而不是压矮。
  // 默认 70% 时约 0.07m（仅为最早 0.22m 的 1/3），墙顶面收成细亮线、侧面只剩很淡的一条阴影，
  // 像参考图那样只用细线勾出房间边界，室内地面大片留白。0% → 0.14m，100% → 0.04m 极薄。
  function sceneWallT(st) {
    var k = openness / 100;
    return isDenseScene(st) ? Math.max(0.04, WALL_T - 0.08 - k * 0.10) : Math.max(0.04, WALL_T - 0.10 - k * 0.08);
  }
  // 场景范围只由「用户真正画过的几何」决定：房间、墙段、门/窗/玻璃门、设备点位。
  // 导入的图纸底图只在 2D 里描图用，绝不进入 3D：否则一张大幅底图会把 3D 模型挤得很小、还会在地面上翻转变形。
  function computeMetrics() {
    var st = App.store.active(), b = null;
    function grow(x0, y0, x1, y1) {
      if (!b) b = { x0: x0, y0: y0, x1: x1, y1: y1 };
      else { b.x0 = Math.min(b.x0, x0); b.y0 = Math.min(b.y0, y0); b.x1 = Math.max(b.x1, x1); b.y1 = Math.max(b.y1, y1); }
    }
    if (st) {
      (st.rooms || []).forEach(function (r) { grow(r.x / S, r.y / S, (r.x + r.w) / S, (r.y + r.h) / S); });
      // 无墙区（院子）也纳入场景范围，否则只有院子时 3D 里会被算成空场景
      (st.yards || []).forEach(function (y) { grow(y.x / S, y.y / S, (y.x + y.w) / S, (y.y + y.h) / S); });
      ['walls', 'doors', 'windows', 'glassDoors', 'railings'].forEach(function (field) {
        (st[field] || []).forEach(function (w) { grow(w.x1, w.y1, w.x2, w.y2); });
      });
      (st.devices || []).forEach(function (d) {
        var e = (App.store.productById(d.productId) || {}).shape === 'line' ? linearEnd(d) : d;
        grow(Math.min(d.x, e.x), Math.min(d.y, e.y), Math.max(d.x, e.x), Math.max(d.y, e.y));
      });
    }
    if (!b) b = { x0: 0, y0: 0, x1: App.CANVAS_W / S, y1: App.CANVAS_H / S };
    // 墙体/房间/设备的紧凑范围（不含地面留边）——缩放按它算，模型才能真的顶到画布边缘
    var tight = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
    // 四周只留很小一圈地面（上传的大图纸铺满画布，墙体紧贴画布边缘，不浪费空间）
    var pad = Math.max(0.12, Math.min(0.24, (b.x1 - b.x0 + b.y1 - b.y0) * 0.015 || 0.15));
    b = { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad };
    var c = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
    var sp = sceneSpread(st), hs = sceneHeightScale(st), wt = sceneWallT(st), zp = sceneZPix(st);
    // 墙体自身有厚度（外缘比墙线多出半个墙厚），适配尺寸按「紧贴墙体外缘」的范围算：
    // 既让模型铺满画布，又保证任意视角（含 45° 纵向受限时）都不会把外墙裁掉。
    var edge = wt / 2 + 0.02;
    var fit0 = { x0: tight.x0 - edge, y0: tight.y0 - edge, x1: tight.x1 + edge, y1: tight.y1 + edge };
    var pts = [rotate(fit0.x0, fit0.y0, c), rotate(fit0.x1, fit0.y0, c), rotate(fit0.x1, fit0.y1, c), rotate(fit0.x0, fit0.y1, c)];
    // 按墙体外缘四角在当前视角下的实际投影跨度计算缩放（含房间平面舒展系数）。
    // 模型横向/纵向都直接铺到画布边缘（约 100% 铺满，任意视角都不裁墙）。
    var xs = pts.map(function (p) { var rx = (p.x - c.x) * sp, ry = (p.y - c.y) * sp; return (rx - ry) * COS * TILE; });
    var ys = pts.map(function (p) { var rx = (p.x - c.x) * sp, ry = (p.y - c.y) * sp; return (rx + ry) * SIN * TILE; });
    var spanX = Math.max.apply(null, xs) - Math.min.apply(null, xs);
    var spanY = Math.max.apply(null, ys) - Math.min.apply(null, ys);
    // 墙高按拉高后的像素基准计入纵向跨度：墙更挺拔，地面仍铺到约 94% 画布，任意视角不裁墙
    var fit = Math.min((W * 0.94) / Math.max(1, spanX), (H * 0.94) / Math.max(1, spanY + WALL_H * zp * hs));
    // 入场动画期间固定用「立体视角」算出的适配值，避免俯仰角变化导致画面忽大忽小
    if (introFit) fit = introFit;
    fit = Math.max(0.2, Math.min(9, fit));
    return { bounds: b, c: c, fit: fit, spread: sp, hs: hs, wt: wt, zp: zp };
  }
  function metrics() { if (!M) M = computeMetrics(); return M; }
  function centerMeters() { return metrics().c; }
  // 设置偏航角（度）：缓存 cos/sin 并让场景度量重新计算
  function applyYaw(deg) {
    yaw = ((Number(deg) || 0) % 360 + 360) % 360;
    var a = -yaw * Math.PI / 180;
    cosY = Math.cos(a); sinY = Math.sin(a);
    M = null;
  }
  // 设置俯仰角（度）：人视 3° / 立体 30° / 俯视 62°；入场动画也从近平视抬升到立体
  function setElevation(deg) {
    ELEV = Math.max(2, Math.min(70, Number(deg) || 30));
    COS = Math.cos(ELEV * Math.PI / 180); SIN = Math.sin(ELEV * Math.PI / 180);
    M = null;
  }
  function rotate(x, y, c) {
    var dx = x - c.x, dy = y - c.y;
    return { x: c.x + dx * cosY - dy * sinY, y: c.y + dx * sinY + dy * cosY };
  }
  function unrotate(x, y, c) {
    var dx = x - c.x, dy = y - c.y;
    return { x: c.x + dx * cosY + dy * sinY, y: c.y - dx * sinY + dy * cosY };
  }
  // 几何一律使用「原始米坐标」，旋转只在投影时发生，避免二次旋转
  // 画面纵向基准线：把地面菱形与墙高作为一个整体在画布内垂直居中（墙只向上长，所以地面中心要略下移）
  function baseY(m) {
    return H / 2 - 4 + WALL_H * m.zp * m.hs * m.fit * zoom * SCENE_SCALE / 2;
  }
  function project(x, y, z) {
    var m = metrics(), c = m.c, p = rotate(x, y, c), t = TILE * m.fit * zoom * SCENE_SCALE;
    var px = (p.x - c.x) * m.spread, py = (p.y - c.y) * m.spread;
    var ix = (px - py) * COS * t;
    var iy = (px + py) * SIN * t - (z || 0) * m.zp * m.hs * m.fit * zoom * SCENE_SCALE;
    // 左右镜像：只翻转屏幕横向坐标（纯显示变换），反投影同步取反，点击落点依旧精确
    return { x: W / 2 + (cfg.mirror ? -ix : ix) + pan.x, y: baseY(m) + iy + pan.y };
  }
  function unproject(sx, sy) {
    var m = metrics(), c = m.c, t = TILE * m.fit * zoom * SCENE_SCALE;
    var ix = (sx - pan.x - W / 2) / (COS * t);
    if (cfg.mirror) ix = -ix;
    var iy = (sy - pan.y - baseY(m)) / (SIN * t);
    // ix/iy 是舒展后的平面坐标，除以舒展系数还原回原始米坐标
    var rx = (ix + iy) / 2 / m.spread, ry = (iy - ix) / 2 / m.spread;
    return unrotate(c.x + rx, c.y + ry, c);
  }
  function poly(points, fill, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (var i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }
  function label(text, x, y, color, size, weight) {
    ctx.font = (weight || 600) + ' ' + (size || 13) + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = color || C.text;
    ctx.fillText(text, x, y);
  }
  /* 立体盒体：两个可见侧面 + 顶面 */
  // 侧面填充：墙面用顶亮底暗的渐变模拟光照，其他盒体用纯色
  function boxFace(points, col, side) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (var i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    if (col.grad) {
      var ys = points.map(function (p) { return p.y; });
      var g = ctx.createLinearGradient(0, Math.min.apply(null, ys) - 1, 0, Math.max.apply(null, ys) + 1);
      g.addColorStop(0, col.grad[side][0]); g.addColorStop(1, col.grad[side][1]);
      ctx.fillStyle = g;
    } else ctx.fillStyle = side === 0 ? col.x : col.y;
    ctx.fill();
  }
  function box(x0, y0, x1, y1, z0, z1, col) {
    var A = project(x0, y0, z1), B = project(x1, y0, z1), Cc = project(x1, y1, z1), D = project(x0, y1, z1);
    var a = project(x0, y0, z0), b = project(x1, y0, z0), c = project(x1, y1, z0), d = project(x0, y1, z0);
    boxFace([B, Cc, c, b], col, 0);
    boxFace([D, Cc, c, d], col, 1);
    poly([A, B, Cc, D], col.top, col.edge || null, 1);
    if (col.edge) {
      ctx.beginPath();
      [[B, b], [Cc, c], [D, d]].forEach(function (pair) {
        ctx.moveTo(pair[0].x, pair[0].y); ctx.lineTo(pair[1].x, pair[1].y);
      });
      ctx.strokeStyle = col.edge; ctx.lineWidth = 0.9; ctx.stroke();
    }
  }
  // wallBox 现在接受高度区间 [z0,z1]，便于把一面墙拆成「左右墙垛 + 过梁 + 窗台下墙」，形成真实门窗洞口
  function wallColors(kind) {
    if (kind === 'ghost') return {
      x: C.ghostX, y: C.ghostY, top: C.ghostTop, edge: 'rgba(255,255,255,.55)',
      grad: [[shade(cfg.wallColor, 1.08, 0, 0.20), shade(cfg.wallColor, 1.02, 0, 0.10)],
             [shade(cfg.wallColor, 1.00, 0, 0.18), shade(cfg.wallColor, 0.94, 0, 0.10)]]
    };
    if (kind === 'stub') return { x: C.stubX, y: C.stubY, top: C.wallTop, edge: C.wallEdge };
    return {
      x: C.wallX, y: C.wallY, top: C.wallTop, edge: C.wallEdge,
      grad: [[shade(C.wallTop, 0.96), shade(C.wallY, 0.80)], [shade(C.wallX, 0.92), shade(C.wallY, 0.70)]]
    };
  }
  function wallBox(x0, y0, x1, y1, z0, z1, kind) {
    box(x0, y0, x1, y1, z0, z1, wallColors(kind));
    var a = project(x0, y0, z1), b = project(x1, y0, z1), c = project(x1, y1, z1), d = project(x0, y1, z1);
    ctx.save();
    // 墙顶亮边：把图纸里的一条横线变成「有厚度、有顶面」的整面墙
    if (z1 >= WALL_H - 0.02) {
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
      ctx.strokeStyle = kind === 'ghost' ? 'rgba(226,238,255,.55)' : 'rgba(240,248,255,.85)';
      ctx.lineWidth = 1.4; ctx.stroke();
    }
    // 落地墙脚线
    if (z0 <= 0.001 && z1 > 0.5) {
      var f1 = project(x0, y0, 0.02), f2 = project(x1, y0, 0.02), f3 = project(x1, y1, 0.02), f4 = project(x0, y1, 0.02);
      ctx.beginPath(); ctx.moveTo(f1.x, f1.y); ctx.lineTo(f2.x, f2.y); ctx.lineTo(f3.x, f3.y); ctx.lineTo(f4.x, f4.y); ctx.closePath();
      ctx.strokeStyle = C.wallFoot; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.restore();
  }
  /* 洞口绘制：普通门＝蓝色门套的可穿行空洞；
     窗户＝离地的青绿玻璃窗（窗台 / 分格 / 反光）；
     玻璃门＝落地的紫色玻璃推拉门（分扇 / 交接框 / 双把手 / 地轨）。
     三者由 open.kind 决定，3D 效果互不相同；solo=true 表示不依附墙体的独立门窗（画在墙线缺口上）。 */
  // 判断门/窗朝向室内的一侧：在洞口两侧各探 0.45m，看哪边落在房间矩形里
  function inwardNormal(horiz, fixed, s0, s1) {
    var st = App.store.active() || {}, mid = (s0 + s1) / 2;
    function score(sign) {
      var px = horiz ? mid : fixed + sign * 0.45;
      var py = horiz ? fixed + sign * 0.45 : mid;
      var n = 0;
      (st.rooms || []).forEach(function (r) {
        var rx = r.x / S, ry = r.y / S;
        if (px > rx && px < rx + r.w / S && py > ry && py < ry + r.h / S) n++;
      });
      return n;
    }
    var sign = score(-1) > score(1) ? -1 : 1;
    return horiz ? { x: 0, y: sign } : { x: sign, y: 0 };
  }
  function openingFrame(x0, y0, x1, y1, open, origHoriz, solo) {
    var s0 = origHoriz ? x0 + (x1 - x0) * open.t0 : y0 + (y1 - y0) * open.t0;
    var s1 = origHoriz ? x0 + (x1 - x0) * open.t1 : y0 + (y1 - y0) * open.t1;
    function P(s, z) { return origHoriz ? project(s, (y0 + y1) / 2, z) : project((x0 + x1) / 2, s, z); }
    var kind = open.kind || 'door';
    var frame = kind === 'window' ? C.winFrame : kind === 'glass' ? C.glassFrame : C.doorFrame;
    var A = P(s0, open.top), B = P(s1, open.top), D = P(s1, open.bottom), E = P(s0, open.bottom);
    var span = s1 - s0;
    ctx.save();
    // 1) 玻璃面板（普通门没有，保持真正的空洞）：上亮下深的半透明玻璃 + 斜向白色反光带
    if (kind !== 'door') {
      var pTop = P((s0 + s1) / 2, open.top), pBot = P((s0 + s1) / 2, open.bottom);
      var pg = ctx.createLinearGradient(pTop.x, pTop.y, pBot.x, pBot.y);
      if (kind === 'glass') {
        pg.addColorStop(0, 'rgba(232,214,255,.56)');
        pg.addColorStop(0.42, 'rgba(160,132,255,.36)');
        pg.addColorStop(1, 'rgba(204,174,255,.50)');
      } else {
        pg.addColorStop(0, 'rgba(170,245,225,.42)');
        pg.addColorStop(0.5, C.winPane);
        pg.addColorStop(1, 'rgba(170,245,225,.40)');
      }
      poly([A, B, D, E], pg, frame, kind === 'glass' ? 2.4 : 1.8);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.lineTo(D.x, D.y); ctx.lineTo(E.x, E.y);
      ctx.closePath(); ctx.clip();
      // 斜向反光：宽窄交替的白色光带，玻璃质感的关键
      [[0.10, 0.30, 6, 0.34], [0.20, 0.34, 2.4, 0.28], [0.42, 0.62, 7, 0.26], [0.54, 0.66, 2.4, 0.24], [0.72, 0.90, 5, 0.22]].forEach(function (r) {
        var u = P(s0 + span * r[0], open.top), v = P(s0 + span * Math.min(1, r[1]), open.bottom);
        ctx.strokeStyle = 'rgba(255,255,255,' + r[3] + ')'; ctx.lineWidth = r[2];
        ctx.beginPath(); ctx.moveTo(u.x, u.y); ctx.lineTo(v.x, v.y); ctx.stroke();
      });
      ctx.restore();
    }
    // 2) 洞口边框
    ctx.strokeStyle = frame; ctx.lineWidth = kind === 'door' ? 2 : (solo ? 3 : 2.4);
    ctx.beginPath();
    ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.lineTo(D.x, D.y); ctx.lineTo(E.x, E.y);
    ctx.closePath(); ctx.stroke();
    // 3) 各类专属构件
    if (kind === 'window') {
      /* 真实窗框：外框 + 内嵌玻璃口 + 上下左右四条带明暗的框料 + 中竖梃/中横梃 + 挑出窗台。
         框料颜色由面板「窗框样式」（白色塑钢 / 灰铝合金）决定，带高光边和背光边模拟金属/塑钢型材。 */
      var fw = Math.max(2.4, Math.min(6, Math.abs(B.x - A.x) * 0.045 + 2));
      // 外框：用四条粗线勾边，左上高光、右下背光
      ctx.lineCap = 'square';
      ctx.strokeStyle = frame; ctx.lineWidth = fw;
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.lineTo(D.x, D.y); ctx.lineTo(E.x, E.y); ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.72)'; ctx.lineWidth = Math.max(1, fw * 0.24);
      ctx.beginPath(); ctx.moveTo(A.x, A.y - fw * 0.28); ctx.lineTo(B.x, B.y - fw * 0.28);
      ctx.moveTo(A.x - fw * 0.2, A.y); ctx.lineTo(E.x - fw * 0.2, E.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(24,32,44,.42)'; ctx.lineWidth = Math.max(1, fw * 0.22);
      ctx.beginPath(); ctx.moveTo(E.x, E.y + fw * 0.3); ctx.lineTo(D.x, D.y + fw * 0.3);
      ctx.moveTo(B.x + fw * 0.2, B.y); ctx.lineTo(D.x + fw * 0.2, D.y); ctx.stroke();
      // 玻璃内口（比外框小一圈），中竖梃 + 中横梃形成四格
      var iA = P(s0 + span * 0.035, open.top - 0.05), iB = P(s1 - span * 0.035, open.top - 0.05);
      var iD = P(s1 - span * 0.035, open.bottom + 0.05), iE = P(s0 + span * 0.035, open.bottom + 0.05);
      ctx.strokeStyle = frame; ctx.lineWidth = Math.max(1.4, fw * 0.42);
      ctx.beginPath(); ctx.moveTo(iA.x, iA.y); ctx.lineTo(iB.x, iB.y); ctx.lineTo(iD.x, iD.y); ctx.lineTo(iE.x, iE.y); ctx.closePath(); ctx.stroke();
      var mv = P((s0 + s1) / 2, open.top - 0.05), mv2 = P((s0 + s1) / 2, open.bottom + 0.05);
      var mh = P(s0 + span * 0.035, (open.top + open.bottom) / 2), mh2 = P(s1 - span * 0.035, (open.top + open.bottom) / 2);
      ctx.strokeStyle = frame; ctx.lineWidth = Math.max(1.6, fw * 0.55);
      ctx.beginPath(); ctx.moveTo(mv.x, mv.y); ctx.lineTo(mv2.x, mv2.y);
      ctx.moveTo(mh.x, mh.y); ctx.lineTo(mh2.x, mh2.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(mv.x - 1, mv.y); ctx.lineTo(mv2.x - 1, mv2.y); ctx.stroke();
      // 挑出窗台：带厚度的台面 + 下沿阴影
      var sill = [E, D, { x: D.x, y: D.y + 6 }, { x: E.x, y: E.y + 6 }];
      poly(sill, C.winSill, 'rgba(30,38,52,.35)', 1);
      ctx.strokeStyle = 'rgba(20,30,44,.38)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(E.x, E.y + 8); ctx.lineTo(D.x, D.y + 8); ctx.stroke();
    } else if (kind === 'glass') {
      // 竖向分扇（推拉门）
      var n = span > 2.2 ? 4 : 2;
      ctx.strokeStyle = frame; ctx.lineWidth = 2.2;
      for (var i = 1; i < n; i++) {
        if (Math.abs(i / n - 0.5) < 0.01) continue;      // 正中由交接框（双竖框）代替
        var s = s0 + span * i / n, u = P(s, open.top), v = P(s, open.bottom);
        ctx.beginPath(); ctx.moveTo(u.x, u.y); ctx.lineTo(v.x, v.y); ctx.stroke();
      }
      // 两扇门正中的交接框（双竖框 + 填色）
      var sm = (s0 + s1) / 2, gap = 0.04;
      [[sm - gap, sm - gap + 0.016], [sm + gap - 0.016, sm + gap]].forEach(function (pair) {
        var u1 = P(pair[0], open.top), v1 = P(pair[0], open.bottom), u2 = P(pair[1], open.top), v2 = P(pair[1], open.bottom);
        ctx.beginPath(); ctx.moveTo(u1.x, u1.y); ctx.lineTo(v1.x, v1.y); ctx.lineTo(v2.x, v2.y); ctx.lineTo(u2.x, u2.y); ctx.closePath();
        ctx.fillStyle = 'rgba(226,208,255,.9)'; ctx.fill();
      });
      // 交接框两侧的双把手
      ctx.strokeStyle = 'rgba(255,246,220,.96)'; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
      [sm - 0.09, sm + 0.09].forEach(function (hs) {
        var h1 = P(hs, 0.98), h2 = P(hs, 1.52);
        ctx.beginPath(); ctx.moveTo(h1.x, h1.y); ctx.lineTo(h2.x, h2.y); ctx.stroke();
      });
      ctx.lineCap = 'butt';
      // 底部地轨
      var t1 = P(s0, 0.03), t2 = P(s1, 0.03);
      ctx.strokeStyle = C.glassTrack; ctx.lineWidth = 3.4;
      ctx.beginPath(); ctx.moveTo(t1.x, t1.y + 1); ctx.lineTo(t2.x, t2.y + 1); ctx.stroke();
      if (solo) {
        // 独立玻璃门：顶部还有一条亮色上轨，与地轨呼应
        var r1 = P(s0, open.top), r2 = P(s1, open.top);
        ctx.strokeStyle = C.glassFrame; ctx.lineWidth = 3.4;
        ctx.beginPath(); ctx.moveTo(r1.x, r1.y); ctx.lineTo(r2.x, r2.y); ctx.stroke();
      }
    } else {
      /* 可开关的内开门：门扇以左侧为合页，按面板「开启角度」向室内旋转 0~90°。
         0° = 门扇贴合门洞（关闭），90° = 完全打开垂直于墙；门色、开启角度都实时可调。 */
      var fx = origHoriz ? (y0 + y1) / 2 : (x0 + x1) / 2;
      var N = inwardNormal(origHoriz, fx, s0, s1);
      var ang = (cfg.doorOpen || 0) * Math.PI / 180;
      var dep = span * Math.sin(ang), sh = span * Math.cos(ang);
      function LP(s, d, z) {
        var bx = origHoriz ? s : fx, by = origHoriz ? fx : s;
        return project(bx + N.x * d, by + N.y * d, z);
      }
      // 门套：左右门套 + 门楣（带高光）
      ctx.strokeStyle = frame; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(E.x, E.y);
      ctx.moveTo(B.x, B.y); ctx.lineTo(D.x, D.y);
      ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(A.x, A.y - 2); ctx.lineTo(B.x, B.y - 2); ctx.stroke();
      // 地面上的开启轨迹（虚线圆弧），直观表示「内开」
      if (cfg.doorOpen > 4) {
        ctx.save(); ctx.setLineDash([4, 5]);
        ctx.strokeStyle = 'rgba(255,238,205,.55)'; ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (var ai = 0; ai <= 14; ai++) {
          var t = cfg.doorOpen * ai / 14 * Math.PI / 180;
          var ap = LP(s0 + span * Math.cos(t), span * Math.sin(t), 0.012);
          if (ai === 0) ctx.moveTo(ap.x, ap.y); else ctx.lineTo(ap.x, ap.y);
        }
        ctx.stroke(); ctx.restore();
      }
      // 门扇（有厚度的板的可见面）+ 门芯压线 + 把手
      var leaf = [LP(s0, 0, 0.02), LP(s0 + sh, dep, 0.02), LP(s0 + sh, dep, DOOR_H - 0.03), LP(s0, 0, DOOR_H - 0.03)];
      poly(leaf, shade(cfg.doorColor, 0.92), 'rgba(40,30,20,.55)', 1.6);
      var panelIn = [LP(s0 + span * 0.09, dep * 0.09, 0.22), LP(s0 + span * 0.09 + sh * 0.82, dep * 0.91, 0.22),
                     LP(s0 + span * 0.09 + sh * 0.82, dep * 0.91, DOOR_H - 0.26), LP(s0 + span * 0.09, dep * 0.09, DOOR_H - 0.26)];
      ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(panelIn[0].x, panelIn[0].y);
      for (var pi = 1; pi < 4; pi++) ctx.lineTo(panelIn[pi].x, panelIn[pi].y);
      ctx.closePath(); ctx.stroke();
      var h1 = LP(s0 + sh * 0.88, dep * 0.88, 1.02), h2 = LP(s0 + sh * 0.88, dep * 0.88, 1.16);
      ctx.strokeStyle = 'rgba(255,248,226,.95)'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(h1.x, h1.y); ctx.lineTo(h2.x, h2.y); ctx.stroke();
      ctx.lineCap = 'butt';
      var hinge = LP(s0, 0, 1.0);
      ctx.beginPath(); ctx.arc(hinge.x, hinge.y, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(60,52,42,.8)'; ctx.fill();
    }
    ctx.restore();
  }

  /* 独立门窗（solo）：上传的图纸在识别墙线时会把门窗位置的墙线断开（缺口），用户把玻璃门 / 窗户 / 门
     画在缺口上时，它与任何墙段都不重叠——这里按「立柱 + 上梁/地轨 + 玻璃面」的成品门窗框直接立进 3D，
     不再出现「2D 画了玻璃门、3D 里什么都没有」的情况。 */
  var SOLO_COL = {
    glass: { x: '#a78bfa', y: '#7a5bd0', top: '#e6d8ff', edge: 'rgba(244,236,255,.88)' },
    track: { x: '#8d80dc', y: '#665cb8', top: '#d9ccff', edge: 'rgba(230,220,255,.62)' },
    window: { x: '#5fd3b0', y: '#3ea688', top: '#ccfbec', edge: 'rgba(232,255,246,.88)' },
    door: { x: '#6ea9e8', y: '#4a7fc2', top: '#d2e8ff', edge: 'rgba(234,245,255,.88)' }
  };
  function soloOpening(scene, kind, horiz, fixed, g0, g1, bottom, top) {
    var t = Math.max(0.025, Math.min(0.055, metrics().wt / 2));  // 独立门窗框半厚跟随墙体厚度，接缝才自然
    var bx0, bx1, by0, by1;
    if (horiz) { bx0 = g0; bx1 = g1; by0 = fixed - t; by1 = fixed + t; }
    else { by0 = g0; by1 = g1; bx0 = fixed - t; bx1 = fixed + t; }
    var rc = centerMeters();
    var r1 = rotate(horiz ? g0 : fixed, horiz ? fixed : g0, rc);
    var r2 = rotate(horiz ? g1 : fixed, horiz ? fixed : g1, rc);
    scene.push({ d: Math.max(r1.x + r1.y, r2.x + r2.y) + 0.03, fn: function () {
      var col = SOLO_COL[kind] || SOLO_COL.door;
      function endBox(sa, sb, z0, z1, c) {      // 沿洞口方向的盒子（水平洞口→x 方向；竖直洞口→y 方向）
        if (horiz) box(sa, by0, sb, by1, z0, z1, c);
        else box(bx0, sa, bx1, sb, z0, z1, c);
      }
      openingFrame(bx0, by0, bx1, by1, { t0: 0, t1: 1, bottom: bottom, top: top, kind: kind }, horiz, true);
      if (kind === 'glass') {
        endBox(g0, g1, 0, 0.05, SOLO_COL.track);                 // 地轨
        endBox(g0, g1, top, top + 0.085, col);                   // 上轨 / 横梁
        endBox(g0, g0 + 0.07, 0, top, col);                      // 左立柱
        endBox(g1 - 0.07, g1, 0, top, col);                      // 右立柱
      } else if (kind === 'window') {
        endBox(g0, g1, top, top + 0.07, col);                    // 上框
        endBox(g0, g0 + 0.06, bottom, top, col);                 // 左窗框
        endBox(g1 - 0.06, g1, bottom, top, col);                 // 右窗框
        if (horiz) box(g0 - 0.03, by0 - 0.05, g1 + 0.03, by1 + 0.05, bottom - 0.06, bottom, SOLO_COL.window);
        else box(bx0 - 0.05, g0 - 0.03, bx1 + 0.05, g1 + 0.03, bottom - 0.06, bottom, SOLO_COL.window);
      } else {
        endBox(g0, g1, top, top + 0.08, col);                    // 门楣
        endBox(g0, g0 + 0.08, 0, top, col);                      // 左门套
        endBox(g1 - 0.08, g1, 0, top, col);                      // 右门套
      }
    } });
  }

  /* ---------- 墙体：把图纸里的横线/竖线立体化 ---------- */
  // 3D 墙体严格 1:1 对应 2D 里画出来的红色墙线（st.walls）。
  // 不再在「没有墙线」时从房间边界兜底生成墙体——那样会让 2D 里根本没画墙的地方在 3D 中凭空冒出整圈墙。
  // 需要把房间边界变成墙体时，用工具栏「从房间边界生成墙体」，生成的墙线会同时显示在 2D 上，所见即所得。
  function wallSegments(st) {
    return ((st && st.walls) || []).slice();
  }
  function pushScene(scene, x, y, fn) {
    var p = rotate(x, y, centerMeters());
    scene.push({ d: p.x + p.y, fn: fn });
  }
  // 洞口只由用户画的贴墙线段决定：门 / 窗 / 玻璃门分别与该墙段共线且重叠时生成，
  // 并带上各自的高度区间，让 3D 中三者呈现不同效果。不再自动生成任何门窗。
  function openingsFor(w, st) {
    var horiz = Math.abs(w.y2 - w.y1) < 0.02;
    var a0 = horiz ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2);
    var a1 = horiz ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2);
    var fixed = horiz ? w.y1 : w.x1;
    var L = a1 - a0;
    if (L < 0.3) return [];
    var out = [];
    [['door', 'doors', 0, DOOR_H], ['window', 'windows', WIN_B, WIN_T], ['glass', 'glassDoors', 0, GLASS_H]]
      .forEach(function (cfg) {
        (st[cfg[1]] || []).forEach(function (d) {
          var dHoriz = Math.abs(d.y2 - d.y1) < 0.02;
          if (dHoriz !== horiz) return;
          var dFixed = dHoriz ? d.y1 : d.x1;
          if (Math.abs(dFixed - fixed) > 0.45) return;         // 线段需贴在同一条墙上
          var b0 = dHoriz ? Math.min(d.x1, d.x2) : Math.min(d.y1, d.y2);
          var b1 = dHoriz ? Math.max(d.x1, d.x2) : Math.max(d.y1, d.y2);
          var s0 = Math.max(a0, b0), s1 = Math.min(a1, b1);
          if (s1 - s0 < 0.25) return;
          out.push({ t0: (s0 - a0) / L, t1: (s1 - a0) / L, bottom: cfg[2], top: cfg[3], kind: cfg[0] });
        });
      });
    out.sort(function (p, q) { return p.t0 - q.t0; });
    var merged = [];
    out.forEach(function (o) {
      o.t0 = Math.max(0, Math.min(1, o.t0));
      o.t1 = Math.max(0, Math.min(1, o.t1));
      var last = merged[merged.length - 1];
      if (last && last.kind === o.kind && o.t0 <= last.t1 + 0.002) { last.t1 = Math.max(last.t1, o.t1); return; }
      // 不同类型的洞口重叠时只保留先出现的，避免同种墙块重复绘制
      if (merged.some(function (m) { return o.t0 < m.t1 - 0.002 && o.t1 > m.t0 + 0.002; })) return;
      merged.push(o);
    });
    return merged.filter(function (o) { return o.t1 - o.t0 > 0.02 && o.t0 < 0.95 && o.t1 > 0.05 && o.top <= WALL_H; });
  }
  function buildWalls(scene, st) {
    var segs = wallSegments(st), c = centerMeters(), b = metrics().bounds;
    if (!segs.length) return;
    segs.forEach(function (w) {
      // 墙体数据始终保存在原始坐标系里（水平/垂直），只在投影时按当前偏航角旋转，
      // 因此任意视角角度下墙段、门窗洞口都保持正确。
      var wx0 = Math.min(w.x1, w.x2), wx1 = Math.max(w.x1, w.x2);
      var wy0 = Math.min(w.y1, w.y2), wy1 = Math.max(w.y1, w.y2);
      var origHoriz = (wy1 - wy0) < 0.02;
      var mx = (wx0 + wx1) / 2, my = (wy0 + wy1) / 2;
      // 近侧墙判定：位于场景外轮廓（距包围盒边界 0.8m 内）且处于朝向镜头的一半（旋转后深度更大）
      var onOuter = (wx0 - b.x0 < 0.8) || (b.x1 - wx1 < 0.8) || (wy0 - b.y0 < 0.8) || (b.y1 - wy1 < 0.8);
      var rm = rotate(mx, my, c);
      var near = onOuter && ((rm.x + rm.y) > (c.x + c.y));
      // 全高模式：所有图纸墙线一律立成整面墙，朝向镜头的近侧外墙半透明以看清室内；剖切模式才用矮墙
      var cut = wallMode === 'cutaway' && near;
      var h = cut ? STUB_H : WALL_H;
      var kind = cut ? 'stub' : (near ? 'ghost' : 'solid');
      var bx0 = wx0, bx1 = wx1, by0 = wy0, by1 = wy1;
      var t = metrics().wt / 2;   // 薄墙：随「空间开阔度」收窄，墙顶面成为细亮线
      if (origHoriz) { by0 -= t; by1 += t; } else { bx0 -= t; bx1 += t; }
      var L = origHoriz ? (bx1 - bx0) : (by1 - by0);
      var opens = (!cut && L > 0 && cfg.layerOpenings) ? openingsFor(w, st) : [];
      var pieces = [];
      function addPiece(u0, v0, u1, v1, z0, z1) {
        if (u1 - u0 < 0.002 || v1 - v0 < 0.002 || z1 - z0 < 0.002) return;
        pieces.push([u0, v0, u1, v1, z0, z1]);
      }
      var axis0 = origHoriz ? bx0 : by0, axis1 = origHoriz ? bx1 : by1;
      function pieceRange(s0, s1, z0, z1) {
        if (origHoriz) addPiece(s0, by0, s1, by1, z0, z1);
        else addPiece(bx0, s0, bx1, s1, z0, z1);
      }
      if (!opens.length) {
        addPiece(bx0, by0, bx1, by1, 0, h);
      } else {
        var cursor = axis0;
        opens.forEach(function (op) {
          var s0 = axis0 + (axis1 - axis0) * op.t0, s1 = axis0 + (axis1 - axis0) * op.t1;
          pieceRange(cursor, s0, 0, h);                       // 门左侧墙垛
          if (op.top < h) pieceRange(s0, s1, op.top, h);       // 门过梁
          if (op.bottom > 0) pieceRange(s0, s1, 0, op.bottom);// 窗台下墙
          cursor = s1;
        });
        pieceRange(cursor, axis1, 0, h);                      // 门右侧墙垛
      }
      pieces.forEach(function (pc) {
        var mx = (pc[0] + pc[2]) / 2, my = (pc[1] + pc[3]) / 2;
        pushScene(scene, mx + 0.004, my + 0.004, function () {
          wallBox(pc[0], pc[1], pc[2], pc[3], pc[4], pc[5], kind);
        });
      });
      // 玻璃/框线排在该墙所有墙块之后，保证半透明玻璃完整可见（深度取该墙两端点在当前视角下的最大深度）
      var ra = rotate(w.x1, w.y1, c), rz = rotate(w.x2, w.y2, c);
      var od = Math.max(ra.x + ra.y, rz.x + rz.y) + 0.02;
      opens.forEach(function (op) {
        scene.push({ d: od, fn: function () {
          openingFrame(bx0, by0, bx1, by1, op, origHoriz, false);
        } });
      });
    });
  }

  /* 画在墙线缺口上的门 / 窗 / 玻璃门：墙段与它重叠不足 0.25m 时，openingsFor 不会把它当墙洞处理，
     这里把「没被墙段覆盖」的部分按独立门窗立进场景；部分被墙覆盖的（比如玻璃门一半搭在墙上、一半伸到缺口），
     墙内那段仍由墙洞渲染，缺口那段由这里补上，两段视觉上接成一整扇。 */
  function buildLooseOpenings(scene, st) {
    var walls = (st && st.walls) || [];
    [['door', 'doors', 0, DOOR_H], ['window', 'windows', WIN_B, WIN_T], ['glass', 'glassDoors', 0, GLASS_H]]
      .forEach(function (cfg) {
        (st[cfg[1]] || []).forEach(function (d) {
          var dHoriz = Math.abs(d.y2 - d.y1) < 0.02;
          var a0 = dHoriz ? Math.min(d.x1, d.x2) : Math.min(d.y1, d.y2);
          var a1 = dHoriz ? Math.max(d.x1, d.x2) : Math.max(d.y1, d.y2);
          var fixed = dHoriz ? (d.y1 + d.y2) / 2 : (d.x1 + d.x2) / 2;
          if (a1 - a0 < 0.22) return;
          // 同一直线上与墙段重叠 ≥ 0.25m 的区间（判定阈值与 openingsFor 保持一致）
          var covered = [];
          walls.forEach(function (w) {
            var wHoriz = Math.abs(w.y2 - w.y1) < 0.02;
            if (wHoriz !== dHoriz) return;
            var wFixed = wHoriz ? (w.y1 + w.y2) / 2 : (w.x1 + w.x2) / 2;
            if (Math.abs(wFixed - fixed) > 0.45) return;
            var b0 = wHoriz ? Math.min(w.x1, w.x2) : Math.min(w.y1, w.y2);
            var b1 = wHoriz ? Math.max(w.x1, w.x2) : Math.max(w.y1, w.y2);
            var s0 = Math.max(a0, b0), s1 = Math.min(a1, b1);
            if (s1 - s0 >= 0.25) covered.push([s0, s1]);
          });
          covered.sort(function (p, q) { return p[0] - q[0]; });
          var gaps = [], cur = a0;
          covered.forEach(function (iv) {
            if (iv[0] > cur + 0.02) gaps.push([cur, Math.min(iv[0], a1)]);
            cur = Math.max(cur, iv[1]);
          });
          if (cur < a1 - 0.02) gaps.push([cur, a1]);
          gaps.forEach(function (g) {
            if (g[1] - g[0] < 0.22) return;
            soloOpening(scene, cfg[0], dHoriz, fixed, g[0], g[1], cfg[2], cfg[3]);
          });
        });
      });
  }

  /* ---------- 场景构建 ----------
   * 3D 只显示用户真正绘制的东西：一整块平整地面 + 网格 + 墙/门/窗/玻璃门 + 产品点位。
   * 已移除按房间类型自动生成的家具盒、每个房间凸起的地板台、房间名面积标签、
   * 「没有墙线时自动补一圈墙」这类从未画过的装饰，以及导入图纸底图在地面上的贴图：
   * 底图只在 2D 供描图，贴到 3D 地面会翻转变形、并把模型挤小。 */
  function floorQuad(b, z) {
    return [project(b.x0, b.y0, z), project(b.x1, b.y0, z), project(b.x1, b.y1, z), project(b.x0, b.y1, z)];
  }
  /* 整体 150mm 厚柔光砖：一整块带厚度的板，顶面是哑光柔光砖而非硬网格，
     只留很淡的 0.8m 大规格砖缝与一层柔和的线性高光。 */
  function drawFloorSlab(b) {
    box(b.x0, b.y0, b.x1, b.y1, -SLAB, 0, {
      x: C.floorX, y: C.floorY, top: C.floorTop, edge: C.floorEdge
    });
    var q = floorQuad(b, 0.002);
    var g = ctx.createLinearGradient(q[0].x, q[0].y, q[2].x, q[2].y);
    g.addColorStop(0, 'rgba(255,255,255,.12)');
    g.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,.06)');
    poly(q, g);
    ctx.save();
    ctx.lineWidth = 1;
    for (var x = Math.ceil(b.x0 / 0.8) * 0.8; x <= b.x1; x += 0.8) {
      var p1 = project(x, b.y0, 0.004), p2 = project(x, b.y1, 0.004);
      ctx.strokeStyle = 'rgba(60,58,50,.10)';
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.14)';
      ctx.beginPath(); ctx.moveTo(p1.x + 1, p1.y); ctx.lineTo(p2.x + 1, p2.y); ctx.stroke();
    }
    for (var y = Math.ceil(b.y0 / 0.8) * 0.8; y <= b.y1; y += 0.8) {
      var q1 = project(b.x0, y, 0.004), q2 = project(b.x1, y, 0.004);
      ctx.strokeStyle = 'rgba(60,58,50,.10)';
      ctx.beginPath(); ctx.moveTo(q1.x, q1.y); ctx.lineTo(q2.x, q2.y); ctx.stroke();
    }
    ctx.restore();
  }
  // 室外整片草坪（低饱和绿，随太阳时刻变亮/变暖），让花草树木有落脚的地面
  function drawOutdoorGround(b) {
    var g = { x0: b.x0 - 6, y0: b.y0 - 6, x1: b.x1 + 6, y1: b.y1 + 6 };
    var q = floorQuad(g, -SLAB - 0.05), s = sunState();
    var sunOn = !!cfg.layerSun, lit = sunOn ? s.lit : 0, warm = sunOn ? s.warm : 0;
    var k = sunOn ? (0.42 + 0.55 * lit) : 0.36;
    var lg = ctx.createLinearGradient(q[0].x, q[0].y, q[2].x, q[2].y);
    lg.addColorStop(0, shade('#9dc187', k, warm * 0.3));
    lg.addColorStop(1, shade('#6f9b62', k, warm * 0.3));
    poly(q, lg);
  }
  // 房屋落在草坪上的柔和接触阴影（在地板绘制之前，不会把柔光砖压暗）
  function drawGroundShadow() {
    var cb = metrics().bounds;
    var pts = [project(cb.x0, cb.y0, -SLAB - 0.02), project(cb.x1, cb.y0, -SLAB - 0.02),
      project(cb.x1, cb.y1, -SLAB - 0.02), project(cb.x0, cb.y1, -SLAB - 0.02)];
    var sxs = pts.map(function (p) { return p.x; }), sys = pts.map(function (p) { return p.y; });
    var sx0 = Math.min.apply(null, sxs), sx1 = Math.max.apply(null, sxs);
    var sy0 = Math.min.apply(null, sys), sy1 = Math.max.apply(null, sys);
    ctx.save();
    var sg = ctx.createRadialGradient((sx0 + sx1) / 2, (sy0 + sy1) / 2, 4,
      (sx0 + sx1) / 2, (sy0 + sy1) / 2, Math.max(80, (sx1 - sx0) * 0.72));
    sg.addColorStop(0, 'rgba(18,32,24,.40)'); sg.addColorStop(1, 'rgba(18,32,24,0)');
    ctx.fillStyle = sg; ctx.fillRect(sx0 - 60, sy0 - 60, sx1 - sx0 + 120, sy1 - sy0 + 120);
    ctx.restore();
  }
  /* ---------- 无墙区（院子）与防护栏 ---------- */
  // 院子只铺一片草地地面：沿无墙区矩形在地板之上盖一层草坪色，加一圈虚线边与名字，
  // 不生成任何墙体。院子里的几丛草/花用现有的室外园艺函数按区域生成。
  function drawYards(st) {
    if (!cfg.layerYards) return;
    var list = (st && st.yards) || [];
    if (!list.length) return;
    var s = sunState(), sunOn = !!cfg.layerSun, lit = sunOn ? s.lit : 0, warm = sunOn ? s.warm : 0;
    var k = sunOn ? (0.62 + 0.42 * lit) : 0.40;
    list.forEach(function (y) {
      var x0 = y.x / S, y0 = y.y / S, x1 = (y.x + y.w) / S, y1 = (y.y + y.h) / S;
      var q = [project(x0, y0, 0.006), project(x1, y0, 0.006), project(x1, y1, 0.006), project(x0, y1, 0.006)];
      var g = ctx.createLinearGradient(q[0].x, q[0].y, q[2].x, q[2].y);
      g.addColorStop(0, shade('#a7cf8b', k, warm * 0.28));
      g.addColorStop(1, shade('#74a862', k * 0.96, warm * 0.24));
      poly(q, g, 'rgba(255,255,255,.42)', 1.2);
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(q[0].x, q[0].y);
      for (var i = 1; i < q.length; i++) ctx.lineTo(q[i].x, q[i].y);
      ctx.closePath(); ctx.stroke();
      ctx.restore();
      if (showLabels) {
        var c = project((x0 + x1) / 2, (y0 + y1) / 2, 0.02);
        label(y.name || '院子', c.x, c.y, 'rgba(24,66,34,.92)', 13, 700);
      }
    });
  }
  // 防护栏：把橙色线段立成带立柱 + 上下横杆的栏杆（约 1.1m 高），不是墙、不挡视线。
  // 立柱每 ~1.1m 一根，两端各一根；横杆用细长盒体，颜色随日照取暖金属色。
  function buildRailings(scene, st) {
    if (!cfg.layerRailings) return;
    var segs = (st && st.railings) || [];
    if (!segs.length) return;
    var H = 1.1, POST = 0.06, BAR = 0.045;
    var metal = {
      x: shade('#d9dde6', 0.92, 0.05), y: shade('#aeb6c6', 0.86, 0.05),
      top: shade('#f2f5fb', 1.0, 0.06), edge: 'rgba(255,255,255,.85)'
    };
    segs.forEach(function (w) {
      var x0 = Math.min(w.x1, w.x2), x1 = Math.max(w.x1, w.x2);
      var y0 = Math.min(w.y1, w.y2), y1 = Math.max(w.y1, w.y2);
      var horiz = (y1 - y0) < 0.02;
      var L = horiz ? (x1 - x0) : (y1 - y0);
      if (L < 0.25) return;
      var n = Math.max(1, Math.ceil(L / 1.1));
      function P(s, z) { return horiz ? project(x0 + s, (y0 + y1) / 2, z) : project((x0 + x1) / 2, y0 + s, z); }
      // 立柱
      for (var i = 0; i <= n; i++) {
        var s = L * i / n;
        (function (s) {
          pushScene(scene, horiz ? x0 + s : (x0 + x1) / 2, horiz ? (y0 + y1) / 2 : y0 + s, function () {
            var px = horiz ? x0 + s : (x0 + x1) / 2, py = horiz ? (y0 + y1) / 2 : y0 + s;
            box(px - POST, py - POST, px + POST, py + POST, 0, H, metal);
          });
        })(s);
      }
      // 上下横杆：沿线段方向的一整条细盒体，放在最深处统一排序，保证不被立柱切线
      (function () {
        var ra = rotate(x0, y0, centerMeters()), rb = rotate(x1, y1, centerMeters());
        var d = Math.max(ra.x + ra.y, rb.x + rb.y) + 0.01;
        scene.push({ d: d, fn: function () {
          if (horiz) {
            box(x0, (y0 + y1) / 2 - BAR, x1, (y0 + y1) / 2 + BAR, H - BAR * 2, H, metal);
            box(x0, (y0 + y1) / 2 - BAR * 0.7, x1, (y0 + y1) / 2 + BAR * 0.7, H * 0.48, H * 0.48 + BAR * 1.4, metal);
          } else {
            box((x0 + x1) / 2 - BAR, y0, (x0 + x1) / 2 + BAR, y1, H - BAR * 2, H, metal);
            box((x0 + x1) / 2 - BAR * 0.7, y0, (x0 + x1) / 2 + BAR * 0.7, y1, H * 0.48, H * 0.48 + BAR * 1.4, metal);
          }
        } });
      })();
    });
  }
  /* ---------- 太阳光：不同时刻的进光效果 ---------- */
  // 汇总所有用户画的门/窗/玻璃门线段（米坐标），供地面光斑使用
  function allOpenings(st) {
    var out = [];
    [['door', 'doors', 0, DOOR_H], ['window', 'windows', WIN_B, WIN_T], ['glass', 'glassDoors', 0, GLASS_H]]
      .forEach(function (cfg2) {
        (st[cfg2[1]] || []).forEach(function (d) {
          var horiz = Math.abs(d.y2 - d.y1) < 0.02;
          var s0 = horiz ? Math.min(d.x1, d.x2) : Math.min(d.y1, d.y2);
          var s1 = horiz ? Math.max(d.x1, d.x2) : Math.max(d.y1, d.y2);
          if (s1 - s0 < 0.2) return;
          out.push({ kind: cfg2[0], horiz: horiz, s0: s0, s1: s1,
            fixed: horiz ? (d.y1 + d.y2) / 2 : (d.x1 + d.x2) / 2,
            bottom: cfg2[2], top: cfg2[3] });
        });
      });
    return out;
  }
  // 从每个洞口向室内投一块阳光：窗台/窗顶高度 ÷ tan(太阳高度角) 决定光斑长度，
  // 方位角决定它往房间哪边斜，窗框中梃在光斑上留下暗线；时刻/强度实时可调。
  function drawSunPatches(st) {
    var s = sunState();
    if (!cfg.layerSun || !cfg.layerFloor || s.daylight < 0.03 || !s.intensity) return;
    var b = metrics().bounds, fp = floorQuad(b, 0.008), i;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(fp[0].x, fp[0].y);
    for (i = 1; i < 4; i++) ctx.lineTo(fp[i].x, fp[i].y);
    ctx.closePath(); ctx.clip();
    var tanE = Math.tan(s.elevDeg * Math.PI / 180);
    var alpha = (0.16 + 0.46 * s.daylight) * s.intensity;
    var sunStr = s.sunRgb.map(Math.round).join(',');
    var ops = allOpenings(st);
    // 演示场景 / 上传图纸往往没有画门窗：此时沿房屋四周生成「假想落地采光面」，
    // 让任意户型在从早到晚拖动时刻滑块时都能看到阳光斜射进屋、方位随朝向改变。
    if (!ops.length) {
      var hTop = WALL_H * 0.86;
      alpha *= 0.82;
      ops = [
        { kind: 'window', horiz: true, s0: b.x0, s1: b.x1, fixed: b.y0, bottom: 0, top: hTop, N: { x: 0, y: 1 } },
        { kind: 'window', horiz: true, s0: b.x0, s1: b.x1, fixed: b.y1, bottom: 0, top: hTop, N: { x: 0, y: -1 } },
        { kind: 'window', horiz: false, s0: b.y0, s1: b.y1, fixed: b.x0, bottom: 0, top: hTop, N: { x: 1, y: 0 } },
        { kind: 'window', horiz: false, s0: b.y0, s1: b.y1, fixed: b.x1, bottom: 0, top: hTop, N: { x: -1, y: 0 } }
      ];
    }
    ops.forEach(function (op) {
      var T = { x: op.horiz ? 1 : 0, y: op.horiz ? 0 : 1 };
      var N = op.N || inwardNormal(op.horiz, op.fixed, op.s0, op.s1);
      var dot = s.L.x * N.x + s.L.y * N.y;
      if (dot <= 0.06) return;                 // 太阳在墙的另一面，室内没有进光
      var tanDot = s.L.x * T.x + s.L.y * T.y;
      function at(sc, h) {
        var d = Math.min(9, (h + 0.02) / Math.max(0.16, tanE));
        var bx = op.horiz ? sc : op.fixed, by = op.horiz ? op.fixed : sc;
        return project(bx + N.x * d * dot + T.x * d * tanDot, by + N.y * d * dot + T.y * d * tanDot, 0.009);
      }
      var q = [at(op.s0, op.bottom), at(op.s1, op.bottom), at(op.s1, op.top), at(op.s0, op.top)];
      var g = ctx.createLinearGradient(q[0].x, q[0].y, q[2].x, q[2].y);
      g.addColorStop(0, 'rgba(' + sunStr + ',' + (alpha * 0.42).toFixed(3) + ')');
      g.addColorStop(0.45, 'rgba(' + sunStr + ',' + alpha.toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + sunStr + ',' + (alpha * 0.18).toFixed(3) + ')');
      poly(q, g);
      // 窗框中梃 / 推拉门分扇在光斑里留下的细暗线
      if (op.kind !== 'door') {
        var fr = op.kind === 'glass' ? [0.25, 0.5, 0.75] : [0.5];
        fr.forEach(function (f) {
          var sc = op.s0 + (op.s1 - op.s0) * f;
          var a = at(sc, op.bottom), z = at(sc, op.top);
          ctx.strokeStyle = 'rgba(70,58,42,.13)'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(z.x, z.y); ctx.stroke();
        });
      }
    });
    ctx.restore();
  }
  // 全屏暖光晕 + 太阳圆盘：随时刻在画布上移动，与地面光斑一起表现「不同时刻的进光」
  function drawSunGlow() {
    var s = sunState();
    if (!cfg.layerSun || s.daylight < 0.03 || !s.intensity) return;
    // 把光线行进方向按当前视角偏航角旋转到屏幕：yaw=0 时 Lr.x===L.x，与原行为完全一致；
    // 转动视角或房屋朝向后，太阳圆盘随场景转到正确的进光一侧，不再钉在原地。
    var lrx = s.L.x * cosY - s.L.y * sinY;
    var sx = W / 2 - lrx * W * 0.42, sy = H * (0.10 + 0.14 * (1 - s.daylight));
    var col = s.sunRgb.map(Math.round).join(',');
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    var g = ctx.createRadialGradient(sx, sy, 4, sx, sy, Math.max(W, H) * 0.62);
    g.addColorStop(0, 'rgba(' + col + ',' + (0.22 * s.intensity * s.daylight).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + col + ',0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    var r = 13 + 7 * s.daylight;
    var sg = ctx.createRadialGradient(sx, sy, 1, sx, sy, r * 3.4);
    sg.addColorStop(0, 'rgba(' + col + ',' + (0.92 * s.intensity).toFixed(3) + ')');
    sg.addColorStop(0.3, 'rgba(' + col + ',' + (0.48 * s.intensity).toFixed(3) + ')');
    sg.addColorStop(1, 'rgba(' + col + ',0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, r * 3.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  /* ---------- 室外花草树木 ---------- */
  var outdoorKey = '', outdoorList = [];
  function outdoorObjects(b) {
    var key = [b.x0, b.y0, b.x1, b.y1].map(function (v) { return v.toFixed(2); }).join(',');
    if (key === outdoorKey) return outdoorList;
    outdoorKey = key; outdoorList = [];
    var seed = 0;
    for (var i = 0; i < key.length; i++) seed = (seed * 31 + key.charCodeAt(i)) >>> 0;
    function rand() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    var spanX = b.x1 - b.x0, spanY = b.y1 - b.y0;
    for (var n = 0; n < 34; n++) {
      var side = Math.floor(rand() * 4), t = rand(), off = 0.55 + rand() * 3.1, x, y;
      if (side === 0) { x = b.x0 + spanX * t; y = b.y0 - off; }
      else if (side === 1) { x = b.x1 + off; y = b.y0 + spanY * t; }
      else if (side === 2) { x = b.x0 + spanX * t; y = b.y1 + off; }
      else { x = b.x0 - off; y = b.y0 + spanY * t; }
      var r = rand();
      outdoorList.push({ x: x, y: y, s: 0.7 + rand() * 0.8, v: rand(),
        type: r < 0.20 ? 'conifer' : r < 0.44 ? 'round' : r < 0.70 ? 'shrub' : r < 0.88 ? 'flower' : 'grass' });
    }
    return outdoorList;
  }
  function buildOutdoor(scene, st) {
    var b = metrics().bounds;
    outdoorObjects(b).forEach(function (o) {
      pushScene(scene, o.x, o.y, function () { drawOutdoorObject(o); });
    });
  }
  function drawOutdoorObject(o) {
    var m = metrics(), uh = m.zp * m.hs * m.fit * zoom * SCENE_SCALE * 1.25;
    var g = project(o.x, o.y, 0.012), k = o.s, s = sunState();
    var lk = 0.55 + 0.6 * (cfg.layerSun ? s.lit : 0);
    function blob(cx, cy, rx, ry, col) {
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    }
    function tri(cx, cy, w, h, col) {
      ctx.beginPath(); ctx.moveTo(cx, cy - h); ctx.lineTo(cx + w, cy); ctx.lineTo(cx - w, cy); ctx.closePath();
      ctx.fillStyle = col; ctx.fill();
    }
    ctx.save();
    blob(g.x, g.y + 2, 0.34 * uh * k, 0.12 * uh * k, 'rgba(26,44,32,.20)');
    if (o.type === 'conifer') {
      var h = 2.5 * uh * k;
      ctx.fillStyle = '#6b533c'; ctx.fillRect(g.x - 0.055 * uh, g.y - h * 0.30, 0.11 * uh, h * 0.30);
      tri(g.x, g.y - h * 0.28, 0.44 * uh * k, 0.72 * uh * k, shade('#3f6b46', lk, s.warm * 0.2));
      tri(g.x, g.y - h * 0.55, 0.35 * uh * k, 0.68 * uh * k, shade('#4d7d50', lk, s.warm * 0.2));
      tri(g.x, g.y - h * 0.78, 0.24 * uh * k, 0.58 * uh * k, shade('#598c58', lk * 1.06, s.warm * 0.2));
    } else if (o.type === 'round') {
      var h2 = 2.0 * uh * k;
      ctx.fillStyle = '#6b533c'; ctx.fillRect(g.x - 0.05 * uh, g.y - h2 * 0.55, 0.1 * uh, h2 * 0.55);
      blob(g.x - 0.22 * uh * k, g.y - h2 * 0.70, 0.40 * uh * k, 0.36 * uh * k, shade('#4b814b', lk, s.warm * 0.2));
      blob(g.x + 0.22 * uh * k, g.y - h2 * 0.72, 0.40 * uh * k, 0.36 * uh * k, shade('#568f53', lk, s.warm * 0.2));
      blob(g.x, g.y - h2 * 0.92, 0.42 * uh * k, 0.40 * uh * k, shade('#6aa264', lk * 1.06, s.warm * 0.2));
    } else if (o.type === 'shrub') {
      blob(g.x - 0.20 * uh * k, g.y - 0.22 * uh * k, 0.32 * uh * k, 0.24 * uh * k, shade('#4d854f', lk));
      blob(g.x + 0.20 * uh * k, g.y - 0.20 * uh * k, 0.30 * uh * k, 0.22 * uh * k, shade('#5d9a5a', lk));
      blob(g.x, g.y - 0.34 * uh * k, 0.30 * uh * k, 0.24 * uh * k, shade('#6cab68', lk * 1.05));
    } else if (o.type === 'flower') {
      var hf = 0.38 * uh * k, cols = ['#f2a0b8', '#f6d36b', '#eee0f6', '#f39c82', '#ffffff'];
      ctx.strokeStyle = '#5d8d54'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(g.x, g.y - hf); ctx.stroke();
      for (var a = 0; a < 5; a++) {
        var th = a / 5 * Math.PI * 2;
        blob(g.x + Math.cos(th) * 4 * k, g.y - hf + Math.sin(th) * 3 * k, 2.4 * k, 2.4 * k, cols[Math.floor(o.v * 5) % 5]);
      }
      blob(g.x, g.y - hf, 2 * k, 2 * k, '#f7c95a');
    } else {
      ctx.strokeStyle = shade('#6f9b62', lk); ctx.lineWidth = 1.6; ctx.lineCap = 'round';
      for (var q = -2; q <= 2; q++) {
        ctx.beginPath(); ctx.moveTo(g.x + q * 3 * k, g.y);
        ctx.lineTo(g.x + q * 5 * k, g.y - (0.16 + 0.05 * Math.abs(q)) * uh * k); ctx.stroke();
      }
      ctx.lineCap = 'butt';
    }
    ctx.restore();
  }
  function buildBase(scene, st) {
    var b = metrics().bounds;
    if (cfg.layerFloor) drawFloorSlab(b);
    // 无墙区（院子）铺在地板之上、阳光光斑之下，作为一片开放草坪
    drawYards(st);
    drawSunPatches(st);
    if (cfg.layerWalls) buildWalls(scene, st);
    if (cfg.layerOpenings) buildLooseOpenings(scene, st);
    if (cfg.layerRailings) buildRailings(scene, st);
    if (cfg.layerOutdoor) buildOutdoor(scene, st);
  }

  /* ---------- 设备 ---------- */
  function drawLineDevice(dev, sel, scene) {
    var p = App.store.productById(dev.productId), e = linearEnd(dev);
    var k = deviceScale(dev);
    pushScene(scene, (dev.x + e.x) / 2, (dev.y + e.y) / 2, function () {
      var la = project(dev.x, dev.y, 0.14), lb = project(e.x, e.y, 0.14);
      var lw = Math.max(4, Math.min(30, 10 * metrics().fit * zoom * Math.sqrt(SCENE_SCALE))) * k;
      ctx.save(); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(la.x, la.y); ctx.lineTo(lb.x, lb.y);
      ctx.strokeStyle = 'rgba(91,124,250,.30)'; ctx.lineWidth = lw + 12; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(la.x, la.y); ctx.lineTo(lb.x, lb.y);
      ctx.strokeStyle = sel ? '#5ec58c' : '#7d9cff'; ctx.lineWidth = lw; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(la.x, la.y); ctx.lineTo(lb.x, lb.y);
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = Math.max(1.5, lw * 0.28); ctx.stroke();
      [la, lb].forEach(function (pt) {
        ctx.beginPath(); ctx.arc(pt.x, pt.y, Math.max(3.5, lw * 0.45), 0, Math.PI * 2);
        ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = sel ? '#5ec58c' : '#7d9cff'; ctx.lineWidth = 2; ctx.stroke();
      });
      ctx.restore();
      hitList.push({ id: dev.id, type: 'line', x1: la.x, y1: la.y, x2: lb.x, y2: lb.y, r: lw + 10 });
      if (showLabels) label(p.name.slice(0, 6) + ' · ' + (Number(dev.len) || 2).toFixed(1) + 'm',
        (la.x + lb.x) / 2, (la.y + lb.y) / 2 - 18, '#c8d6ff', 11, 600);
    });
  }
  function drawDevice(dev, sel, scene) {
    var p = App.store.productById(dev.productId);
    if (!p) return;
    if (p.shape === 'line') { drawLineDevice(dev, sel, scene); return; }
    var k = deviceScale(dev);
    pushScene(scene, dev.x, dev.y, function () {
      var base = project(dev.x, dev.y, 0.02);
      var lift = 30 * zoom * k, cy = base.y - lift;
      // 圆牌/文字的基准大小随场景密度自适应：小户型放大到 1.4 倍，密集的大图纸缩小到 0.62 倍，房间更透气
      var bs = Math.max(0.62, Math.min(1.4, Math.sqrt(metrics().fit * SCENE_SCALE)));
      var r = 16 * zoom * k * bs;
      hitList.push({ id: dev.id, x: base.x, y: cy, r: r + 8 });
      var g = ctx.createRadialGradient(base.x, base.y, 1, base.x, base.y, 22 * zoom * k);
      g.addColorStop(0, 'rgba(120,150,255,.75)'); g.addColorStop(1, 'rgba(82,116,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(base.x, base.y, 22 * zoom * k, 9 * zoom * k, 0, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(base.x, cy + 6);
      ctx.strokeStyle = 'rgba(130,160,255,.55)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]); ctx.stroke();
      ctx.restore();
      ctx.beginPath(); ctx.ellipse(base.x, cy + r + 3, r * 0.9, r * 0.32, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(4,8,24,.45)'; ctx.fill();
      ctx.beginPath(); ctx.arc(base.x, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = sel ? '#5ec58c' : '#9fb0fa'; ctx.lineWidth = sel ? 3 : 2; ctx.stroke();
      if (sel) {
        ctx.beginPath(); ctx.arc(base.x, cy, r + 6 * zoom, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(94,197,140,.65)'; ctx.lineWidth = 2; ctx.stroke();
      }
      var pic = productImage(p);
      if (pic) {
        ctx.save(); ctx.beginPath(); ctx.arc(base.x, cy, r - 3, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(pic, base.x - r + 3, cy - r + 3, (r - 3) * 2, (r - 3) * 2);
        ctx.restore();
      } else label(p.icon || '●', base.x, cy + 1, '#1a1f28', Math.round(18 * zoom * k * bs), 500);
      if (Number(dev.qty) > 1) {
        ctx.beginPath(); ctx.arc(base.x + r - 2, cy - r + 2, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#f59e0b'; ctx.fill();
        label(String(dev.qty), base.x + r - 2, cy - r + 2, '#fff', 10, 700);
      }
      if (showLabels) {
        var name = p.name.length > 7 ? p.name.slice(0, 6) + '…' : p.name;
        var fs = Math.max(8, Math.min(13, 11 * bs));
        ctx.font = '600 ' + fs + 'px "PingFang SC","Microsoft YaHei",sans-serif';
        var tw = ctx.measureText(name).width, lh = Math.round(fs + 6);
        ctx.fillStyle = 'rgba(14,20,44,.72)';
        ctx.fillRect(base.x - tw / 2 - 5, cy + r + 3, tw + 10, lh);
        label(name, base.x, cy + r + 3 + lh / 2, '#e6ecff', fs, 600);
      }
    });
  }

  function render() {
    if (!ctx) return;
    refreshPalette();
    // 任何导致视角变化并重绘的路径（拖动/动画/setYaw/朝向切换/复位）都统一驱动陀螺仪
    if (mode === '3d' && App.ui && App.ui.syncView3dAngle) App.ui.syncView3dAngle();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, C.bgTop); bg.addColorStop(1, C.bgBottom);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(W / 2, H * 0.44, 30, W / 2, H * 0.44, W * 0.62);
    glow.addColorStop(0, C.glow); glow.addColorStop(1, 'rgba(20,28,60,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    var st = App.store.active();
    if (!st) return;
    M = computeMetrics();
    hitList = [];
    var sel = App.editor.getSelection();
    var scene = [];
    drawOutdoorGround(metrics().bounds);
    drawGroundShadow();          // 接触阴影画在草坪上、地板之下，不再压暗柔光砖地面
    buildBase(scene, st);
    st.devices.forEach(function (d) { drawDevice(d, !!(sel && sel.type === 'device' && sel.id === d.id), scene); });
    scene.sort(function (a, b) { return a.d - b.d; });
    scene.forEach(function (item) { item.fn(); });
    drawSunGlow();
    if (!st.rooms.length && !st.devices.length && !wallSegments(st).length &&
        !(st.railings || []).length && !(st.yards || []).length) {
      label('暂无房间与设备', W / 2, H / 2 - 10, '#9aa8d4', 18, 600);
      label('切换到 2D 图纸绘制房间，或从产品库拖入设备', W / 2, H / 2 + 20, '#7888b8', 13, 500);
    }
  }

  /* ---------- 交互 ---------- */
  function toCanvas(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width * W, y: (e.clientY - rect.top) / rect.height * H };
  }
  function segDist(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
    var t = L ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L)) : 0;
    var qx = x1 + t * dx, qy = y1 + t * dy;
    return Math.sqrt((px - qx) * (px - qx) + (py - qy) * (py - qy));
  }
  function hit(sx, sy) {
    for (var i = hitList.length - 1; i >= 0; i--) {
      var h = hitList[i];
      if (h.type === 'line') { if (segDist(sx, sy, h.x1, h.y1, h.x2, h.y2) <= h.r / 2) return h.id; }
      else { var dx = sx - h.x, dy = sy - h.y; if (dx * dx + dy * dy <= h.r * h.r) return h.id; }
    }
    return null;
  }
  // 光标 → 地面坐标。拖动已有设备时补偿浮起圆牌的高度；放置新点位时直接用光标位置，保证「点哪落哪」
  function groundAt(p) { return unproject(p.x, p.y + 30 * zoom); }
  function groundExact(p) { return unproject(p.x, p.y); }
  function clampXY(w) {
    return {
      x: Math.max(0.2, Math.min(App.CANVAS_W / S - 0.2, w.x)),
      y: Math.max(0.2, Math.min(App.CANVAS_H / S - 0.2, w.y))
    };
  }
  function startDrag(e, rec, cls) {
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
    canvas.classList.add(cls);
    e.preventDefault();
    return rec;
  }
  // 按住左键在画布上滑动：按水平位移连续改变偏航角
  function startOrbit(e, p) {
    orbitDrag = startDrag(e, { sx: p.x, sy: p.y, oyaw: yaw, moved: false }, 'orbiting');
  }
  // 平移只保留在中键 / Shift+左键，与「拖动旋转视角」互不干扰
  function startPan(e, p) {
    panDrag = startDrag(e, { sx: p.x, sy: p.y, ox: pan.x, oy: pan.y, moved: false }, 'panning');
  }
  function onDown(e) {
    if (e.button !== 0 && e.button !== 1) return;
    // 用户一上手就中断入场动画，避免动画与拖动视角打架
    if (introPlaying) stopIntro(true);
    var p = toCanvas(e), tool = App.editor.getTool(), pending = App.editor.getPending();
    // 中键：任意位置平移 3D 场景
    if (e.button === 1) { startPan(e, p); return; }
    if (tool === 'device' && pending) {
      var w = clampXY(groundExact(p));
      App.editor.addDevice(pending, +w.x.toFixed(3), +w.y.toFixed(3));
      if (App.ui) App.ui.toast('已在 3D 场景放置「' + App.store.productById(pending).name + '」', 'ok');
      return;
    }
    /* 左键在画布上「点击滑动」= 连续旋转视角；只有中键或 Shift+左键才是平移场景。
       命中已有设备时仍保留拖动设备、删除工具、放置设备等原有交互，二者互不干扰。 */
    if (e.shiftKey) { App.editor.select(null); startPan(e, p); return; }
    var id = hit(p.x, p.y);
    if (tool === 'delete') { if (id) App.editor.deleteById('device', id); return; }
    if (id) {
      App.editor.select('device', id);
      drag = { id: id, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault();
    } else {
      App.editor.select(null);
      startOrbit(e, p);
    }
  }
  function onMove(e) {
    if (orbitDrag) {
      var op = toCanvas(e), dx = op.x - orbitDrag.sx, dy = op.y - orbitDrag.sy;
      if (!orbitDrag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      orbitDrag.moved = true;
      applyYaw(orbitDrag.oyaw + dx * ORBIT_SENS);
      render();
      if (App.ui && App.ui.syncView3dAngle) App.ui.syncView3dAngle();
      e.preventDefault();
      return;
    }
    if (panDrag) {
      var pp = toCanvas(e), dxP = pp.x - panDrag.sx, dyP = pp.y - panDrag.sy;
      if (!panDrag.moved && Math.abs(dxP) + Math.abs(dyP) < 3) return;
      panDrag.moved = true;
      pan.x = panDrag.ox + dxP; pan.y = panDrag.oy + dyP;
      render();
      e.preventDefault();
      return;
    }
    if (!drag) return;
    var p = toCanvas(e), w = clampXY(groundAt(p));
    var d = App.store.active().devices.filter(function (x) { return x.id === drag.id; })[0];
    if (!d) return;
    d.x = +w.x.toFixed(3); d.y = +w.y.toFixed(3);
    drag.moved = true;
    render();
    e.preventDefault();
  }
  function onUp(e) {
    if (orbitDrag) {
      try { if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch (err) { }
      canvas.classList.remove('orbiting');
      orbitDrag = null;
      if (App.ui && App.ui.syncView3dAngle) App.ui.syncView3dAngle();
      return;
    }
    if (panDrag) {
      try { if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch (err) { }
      canvas.classList.remove('panning');
      panDrag = null;
      return;
    }
    if (!drag) return;
    try { if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch (err) { }
    if (drag.moved) { App.store.commit(); if (App.ui) App.ui.refresh(); }
    drag = null;
  }
  function onDrop(e) {
    e.preventDefault();
    var id = e.dataTransfer.getData('text/plain');
    if (!id || !App.store.productById(id)) return;
    var w = clampXY(groundExact(toCanvas(e)));
    App.editor.addDevice(id, +w.x.toFixed(3), +w.y.toFixed(3));
    if (App.ui) App.ui.toast('已在 3D 场景放置「' + App.store.productById(id).name + '」', 'ok');
  }

  /* ---------- 入场动画：从平视（俯仰 3°）旋转一整圈并抬升到立体视角（30°） ---------- */
  function stopIntro(restore) {
    if (introRaf) { try { global.cancelAnimationFrame(introRaf); } catch (e) { } introRaf = 0; }
    introPlaying = false; introFit = null;
    if (restore) setElevation(30);
    M = null;
    if (mode === '3d') render();
    if (App.ui && App.ui.syncView3dAngle) App.ui.syncView3dAngle();
  }
  function playIntro() {
    if (!global.requestAnimationFrame) return;
    stopIntro(false);
    setElevation(30); M = null;
    introFit = computeMetrics().fit;   // 动画期间冻结自动适配，避免画面忽大忽小
    var endYaw = yaw, t0 = null;
    introPlaying = true;
    setElevation(3);
    function frame(ts) {
      if (!introPlaying) return;
      if (t0 === null) t0 = ts;
      var t = Math.min(1, (ts - t0) / 2800);
      var e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      applyYaw(endYaw + 360 * e);
      setElevation(3 + 27 * e);
      render();
      if (App.ui && App.ui.syncView3dAngle) App.ui.syncView3dAngle();
      if (t < 1) introRaf = global.requestAnimationFrame(frame);
      else {
        introPlaying = false; introFit = null; introRaf = 0;
        setElevation(30); applyYaw(endYaw); render();
        if (App.ui && App.ui.syncView3dAngle) App.ui.syncView3dAngle();
      }
    }
    introRaf = global.requestAnimationFrame(frame);
  }
  // 面板统一入口：改一项配置 → 校验 → 记忆 → 立即重绘（不写项目数据）
  function setScene(key, val) {
    if (!(key in CFG_DEF)) return null;
    cfg[key] = val;
    clampScene(); saveScene(); M = null;
    // 房屋朝向与视角联动：朝向是「房子转了多少」，方位罗盘跟着一起转才符合直觉。
    // 与顶部方向按钮 setOrientation(o)→yaw=o*90、facing=o*90+180 的规则保持一致，
    // 即 yaw = facing - 180（默认朝南 180° → yaw=0，陀螺仪指北）。
    // 这样拖动右侧「房屋朝向」滑块时，陀螺仪刻度、中心方位、画布四边方位会同步变化。
    if (key === 'facing') applyYaw(cfg.facing - 180);
    if (mode === '3d') render();
    return cfg[key];
  }
  function getScene() { var o = {}; Object.keys(cfg).forEach(function (k) { o[k] = cfg[k]; }); return o; }
  function resetScene() {
    Object.keys(CFG_DEF).forEach(function (k) { cfg[k] = CFG_DEF[k]; });
    clampScene(); saveScene(); M = null;
    if (mode === '3d') render();
    return getScene();
  }
  // 变量都已声明完毕后再载入持久化配置（clampScene 会覆盖 WALL_H / showLabels 的默认值）
  loadScene();

  App.iso3d = {
    init: function (el) {
      canvas = el;
      ctx = canvas.getContext('2d');
      dpr = Math.min(2, global.devicePixelRatio || 1);
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.addEventListener('pointerdown', onDown);
      canvas.addEventListener('pointermove', onMove);
      global.addEventListener('pointerup', onUp);
      global.addEventListener('pointercancel', onUp);
      canvas.addEventListener('dragover', function (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
      canvas.addEventListener('drop', onDrop);
    },
    render: render,
    isActive: function () { return mode === '3d'; },
    setMode: function (m) {
      mode = m;
      if (m !== '3d') { orbitDrag = null; panDrag = null; if (canvas) canvas.classList.remove('orbiting', 'panning'); }
      if (m === '3d') { M = null; render(); }
    },
    // 调整 3D 画布的逻辑尺寸（放大视图铺满工作区时由 ui.js 调用；传入 1200×800 恢复默认 3:2 画布）
    resize: function (w, h) {
      w = Math.max(320, Math.round(Number(w) || 1200));
      h = Math.max(240, Math.round(Number(h) || 800));
      if (w === W && h === H) return;
      W = w; H = h;
      if (canvas) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
      M = null;
      if (mode === '3d') render();
    },
    // 按 90° 步进旋转（同时更新图纸朝向基准）
    rotate: function (delta) { rot = (rot + delta + 4) & 3; applyYaw(rot * 90); if (mode === '3d') render(); return rot; },
    setOrientation: function (o) { rot = ((Number(o) || 0) % 4 + 4) % 4; applyYaw(rot * 90); if (mode === '3d') render(); return rot; },
    getOrientation: function () { return rot; },
    // 连续视角（度，0~360）：画布拖动旋转调用，不影响 2D 图纸朝向
    setYaw: function (deg) { applyYaw(deg); if (mode === '3d') render(); return yaw; },
    getYaw: function () { return yaw; },
    zoomBy: function (delta) { zoom = Math.max(0.3, Math.min(6, +(zoom * (1 + delta)).toFixed(3))); render(); return zoom; },
    resetView: function () { if (introPlaying) stopIntro(false); zoom = 1; pan = { x: 0, y: 0 }; applyYaw(rot * 90); if (mode === '3d') render(); },
    toggleLabels: function () { showLabels = !showLabels; cfg.layerLabels = showLabels; saveScene(); render(); return showLabels; },
    setWallMode: function (m) { wallMode = m === 'cutaway' ? 'cutaway' : 'solid'; render(); return wallMode; },
    getWallMode: function () { return wallMode; },
    getZoom: function () { return zoom; },
    getPan: function () { return { x: pan.x, y: pan.y }; },
    // 空间开阔度：0~100，拖动右侧面板滑块即时改变平面舒展与墙高压缩，并记住选择
    setOpenness: function (v) {
      openness = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
      try { global.localStorage.setItem(OPEN_KEY, String(openness)); } catch (e) { }
      M = null;
      if (mode === '3d') render();
      return openness;
    },
    getOpenness: function () { return openness; },
    getMetrics: function () { var m = metrics(); return { fit: m.fit, spread: m.spread, hs: m.hs, wt: m.wt, zp: m.zp }; },
    // 右侧实时操控面板
    setScene: setScene, getScene: getScene, resetScene: resetScene,
    setElevation: function (d) { stopIntro(false); setElevation(d); if (mode === '3d') render(); return ELEV; },
    getElevation: function () { return ELEV; },
    playIntro: playIntro, stopIntro: stopIntro,
    isIntroPlaying: function () { return introPlaying; },
    wallSegmentCount: function () { return wallSegments(App.store.active() || { rooms: [], walls: [] }).length; },
    deleteSelected: function () { return App.editor.deleteSelected(); }
  };
})(window);
