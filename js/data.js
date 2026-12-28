/* data.js — 常量、内置产品库、户型模板 */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};

  App.SCALE = 56;               // 1 米 = 56 个画布单位
  App.SNAP = 7;                 // 吸附步长（0.125 米）
  App.STORAGE_KEY = 'whole-home-design:v1';
  App.CANVAS_W = 1040;
  App.CANVAS_H = 720;

  App.ROOM_TYPES = [
    { name: '客厅', color: '#dbeafe' },
    { name: '卧室', color: '#ede9fe' },
    { name: '厨房', color: '#fef3c7' },
    { name: '卫生间', color: '#d1fae5' },
    { name: '餐厅', color: '#ffedd5' },
    { name: '阳台', color: '#e0f2fe' },
    { name: '书房', color: '#f3e8ff' },
    { name: '玄关', color: '#f1f5f9' },
    { name: '其他', color: '#f3f4f6' }
  ];

  App.ROOM_COLORS = ['#dbeafe', '#ede9fe', '#fef3c7', '#d1fae5', '#ffedd5', '#e0f2fe', '#f3e8ff', '#f1f5f9', '#fee2e2'];

  // 内置产品库：数据来自 js/catalog.js（《小米产品清单12.14.xlsx》，244 款），
  // 在文件末尾由 App.matchProductArt 按产品品类自动匹配图纸图形后写入 App.DEFAULT_PRODUCTS。
  // 户型模板的 devices[].pid 会通过 App.LEGACY_PID_MAP 自动换成清单里的对应产品。

  // 户型模板：房间以米为单位 {x,y,w,h}，设备 {pid, x, y, qty} 同以米为单位
  App.TEMPLATES = [
    {
      id: 't1', name: '一室一厅', desc: '约 45㎡ · 紧凑单身公寓',
      rooms: [
        { name: '客厅', type: '客厅', x: 0, y: 0, w: 4.5, h: 4 },
        { name: '卧室', type: '卧室', x: 4.5, y: 0, w: 3.5, h: 4 },
        { name: '厨房', type: '厨房', x: 0, y: 4, w: 2.5, h: 2.5 },
        { name: '卫生间', type: '卫生间', x: 2.5, y: 4, w: 2, h: 2.5 },
        { name: '玄关', type: '玄关', x: 4.5, y: 4, w: 3.5, h: 2.5 }
      ],
      devices: [
        { pid: 'p01', x: 2.2, y: 2 }, { pid: 'p15', x: 0.5, y: 2 },
        { pid: 'p23', x: 3.4, y: 0.5 }, { pid: 'p22', x: 3.4, y: 3.3 },
        { pid: 'p09', x: 4.2, y: 2 }, { pid: 'p01', x: 6.2, y: 2 },
        { pid: 'p16', x: 6.2, y: 0.4 }, { pid: 'p11', x: 7.4, y: 3.4 },
        { pid: 'p05', x: 5, y: 6.2 }, { pid: 'p08', x: 1.2, y: 5.2 },
        { pid: 'p25', x: 6, y: 6 }
      ]
    },
    {
      id: 't2', name: '两室一厅', desc: '约 80㎡ · 刚需家庭',
      rooms: [
        { name: '客厅', type: '客厅', x: 0, y: 0, w: 5, h: 4.5 },
        { name: '餐厅', type: '餐厅', x: 5, y: 0, w: 3, h: 4.5 },
        { name: '厨房', type: '厨房', x: 8, y: 0, w: 3.5, h: 4.5 },
        { name: '主卧', type: '卧室', x: 0, y: 4.5, w: 4, h: 3.5 },
        { name: '次卧', type: '卧室', x: 4, y: 4.5, w: 3.5, h: 3.5 },
        { name: '卫生间', type: '卫生间', x: 7.5, y: 4.5, w: 2, h: 3.5 },
        { name: '阳台', type: '阳台', x: 9.5, y: 4.5, w: 2, h: 3.5 }
      ],
      devices: [
        { pid: 'p01', x: 2.5, y: 2.2 }, { pid: 'p23', x: 4, y: 0.5 },
        { pid: 'p22', x: 0.5, y: 3.8 }, { pid: 'p09', x: 4.7, y: 2.2 },
        { pid: 'p20', x: 1.2, y: 3.6 }, { pid: 'p15', x: 6.5, y: 2 },
        { pid: 'p01', x: 6.5, y: 0.5 }, { pid: 'p08', x: 9.2, y: 1 },
        { pid: 'p19', x: 10.5, y: 2.5 }, { pid: 'p01', x: 2, y: 6.2 },
        { pid: 'p16', x: 1, y: 5 }, { pid: 'p11', x: 3.5, y: 7.4 },
        { pid: 'p01', x: 5.7, y: 6.2 }, { pid: 'p16', x: 4.4, y: 5 },
        { pid: 'p05', x: 7.8, y: 6 }, { pid: 'p10', x: 7.6, y: 5 },
        { pid: 'p17', x: 10.5, y: 6.2 }, { pid: 'p25', x: 8.4, y: 7.6 }
      ]
    },
    {
      id: 't3', name: '三室两厅', desc: '约 110㎡ · 改善型住宅',
      rooms: [
        { name: '客厅', type: '客厅', x: 0, y: 0, w: 5, h: 4.5 },
        { name: '餐厅', type: '餐厅', x: 5, y: 0, w: 3, h: 4.5 },
        { name: '厨房', type: '厨房', x: 8, y: 0, w: 4, h: 4.5 },
        { name: '主卧', type: '卧室', x: 0, y: 4.5, w: 4, h: 3.5 },
        { name: '次卧', type: '卧室', x: 4, y: 4.5, w: 3.5, h: 3.5 },
        { name: '书房', type: '书房', x: 7.5, y: 4.5, w: 2.5, h: 3.5 },
        { name: '卫生间', type: '卫生间', x: 10, y: 4.5, w: 2, h: 3.5 }
      ],
      devices: [
        { pid: 'p01', x: 2.5, y: 2.2 }, { pid: 'p02', x: 1, y: 1 },
        { pid: 'p02', x: 4, y: 1 }, { pid: 'p23', x: 4, y: 0.5 },
        { pid: 'p22', x: 0.5, y: 3.8 }, { pid: 'p09', x: 4.7, y: 2.2 },
        { pid: 'p20', x: 1.2, y: 3.6 }, { pid: 'p18', x: 3.2, y: 3.8 },
        { pid: 'p15', x: 6.5, y: 2 }, { pid: 'p03', x: 6.5, y: 0.4 },
        { pid: 'p08', x: 9.2, y: 1 }, { pid: 'p19', x: 11.2, y: 2.5 },
        { pid: 'p21', x: 10.2, y: 3.5 }, { pid: 'p01', x: 2, y: 6.2 },
        { pid: 'p16', x: 1, y: 5 }, { pid: 'p11', x: 3.5, y: 7.4 },
        { pid: 'p13', x: 0.4, y: 5 }, { pid: 'p01', x: 5.7, y: 6.2 },
        { pid: 'p16', x: 4.4, y: 5 }, { pid: 'p01', x: 8.7, y: 6.2 },
        { pid: 'p14', x: 7.8, y: 5 }, { pid: 'p24', x: 8.4, y: 7.6 },
        { pid: 'p05', x: 10.3, y: 5.2 }, { pid: 'p26', x: 11.4, y: 6.8 }
      ]
    },
    {
      id: 't4', name: '四室两厅', desc: '约 140㎡ · 大平层',
      rooms: [
        { name: '客厅', type: '客厅', x: 0, y: 0, w: 6, h: 5 },
        { name: '餐厅', type: '餐厅', x: 6, y: 0, w: 3.5, h: 5 },
        { name: '厨房', type: '厨房', x: 9.5, y: 0, w: 4.5, h: 5 },
        { name: '主卧', type: '卧室', x: 0, y: 5, w: 4.5, h: 4 },
        { name: '次卧', type: '卧室', x: 4.5, y: 5, w: 3.5, h: 4 },
        { name: '儿童房', type: '卧室', x: 8, y: 5, w: 3, h: 4 },
        { name: '书房', type: '书房', x: 11, y: 5, w: 3, h: 4 },
        { name: '卫生间', type: '卫生间', x: 6, y: 5, w: 2, h: 4 }
      ],
      devices: [
        { pid: 'p01', x: 3, y: 2.5 }, { pid: 'p02', x: 1, y: 1 },
        { pid: 'p02', x: 5, y: 1 }, { pid: 'p23', x: 5, y: 0.5 },
        { pid: 'p22', x: 0.5, y: 4.2 }, { pid: 'p09', x: 5.7, y: 2.5 },
        { pid: 'p20', x: 1.2, y: 4 }, { pid: 'p18', x: 3.8, y: 4.2 },
        { pid: 'p15', x: 7.7, y: 2.5 }, { pid: 'p03', x: 7.7, y: 0.4 },
        { pid: 'p08', x: 11, y: 1 }, { pid: 'p19', x: 13.2, y: 2.5 },
        { pid: 'p21', x: 11.2, y: 3.8 }, { pid: 'p01', x: 2.2, y: 7 },
        { pid: 'p16', x: 1, y: 5.5 }, { pid: 'p11', x: 4, y: 8.4 },
        { pid: 'p13', x: 0.4, y: 5.5 }, { pid: 'p01', x: 6.2, y: 7 },
        { pid: 'p16', x: 5, y: 5.5 }, { pid: 'p01', x: 9.5, y: 7 },
        { pid: 'p09', x: 8.2, y: 6 }, { pid: 'p01', x: 12.5, y: 7 },
        { pid: 'p24', x: 12.2, y: 8.4 }, { pid: 'p05', x: 6.3, y: 5.4 },
        { pid: 'p26', x: 7.4, y: 8.4 }, { pid: 'p25', x: 10.5, y: 8.4 }
      ]
    }
  ];

  // 产品类型 → 矢量图形符号（SVG 片段，坐标以 0,0 为中心，stroke 由外层 g 继承）
  App.SYMBOLS = {
    switch: '<rect x="-8" y="-10" width="16" height="20" rx="3" fill="#fff"/><rect x="-4.5" y="-6.5" width="9" height="13" rx="2"/><circle cx="0" cy="0" r="1.4" fill="#3253f5" stroke="none"/>',
    socket: '<rect x="-9" y="-9" width="18" height="18" rx="3" fill="#fff"/><path d="M-4 -3v3 M4 -3v3 M-2 4h4"/>',
    panel: '<rect x="-9" y="-11" width="18" height="22" rx="3" fill="#fff"/><rect x="-6" y="-8" width="12" height="12" rx="1"/><circle cx="0" cy="8" r="1.2" fill="#3253f5" stroke="none"/>',
    scene: '<rect x="-9" y="-9" width="18" height="18" rx="3" fill="#fff"/><path d="M-1 -9v18 M-9 -1h18"/><circle cx="-5" cy="-5" r="1" fill="#3253f5" stroke="none"/><circle cx="5" cy="5" r="1" fill="#3253f5" stroke="none"/>',
    ceiling: '<circle r="9" fill="#fff"/><circle r="4.5"/><path d="M0 -9v-2 M0 9v2 M-9 0h-2 M9 0h2 M-6.4 -6.4l-1.4 -1.4 M6.4 6.4l1.4 1.4 M6.4 -6.4l1.4 -1.4 M-6.4 6.4l-1.4 1.4"/>',
    spotlight: '<circle cy="-3" r="5" fill="#fff"/><path d="M-5 -3l-2 9h14l-2 -9 M-2 9l-1 3 M2 9l1 3"/>',
    panelLight: '<rect x="-10" y="-7" width="20" height="14" rx="2" fill="#fff"/><rect x="-7" y="-4" width="14" height="8" rx="1"/>',
    driver: '<rect x="-9" y="-7" width="18" height="14" rx="2" fill="#fff"/><path d="M1 -4l-4 5h4l-2 4 5 -6H0l1 -3"/>',
    strip: '<path d="M-10 0h20"/><path d="M-10 -3v6 M-5 -2v4 M0 -3v6 M5 -2v4 M10 -3v6"/>',
    curtain: '<path d="M-10 -8h20 M-8 -8v14 M8 -8v14 M-8 -8c2 6 2 10 0 14 M-3 -8c2 6 2 10 0 14 M2 -8c2 6 2 10 0 14 M7 -8c2 6 2 10 0 14"/>',
    sensor: '<path d="M0 -10l9 10-9 10-9 -10z" fill="#fff"/><circle r="2.2"/><path d="M-4 -6a6 6 0 0 1 3 -2"/>',
    door: '<path d="M-7 10v-18h14v18 M-7 -8h14 M3 1h.5" fill="#fff"/><circle cx="3" cy="1" r=".8" fill="#3253f5" stroke="none"/>',
    water: '<path d="M0 -10c4 5 6 8 6 11a6 6 0 0 1 -12 0c0 -3 2 -6 6 -11z" fill="#fff"/><path d="M-3 3a3 3 0 0 0 2 3"/>',
    smoke: '<circle r="8" fill="#fff"/><path d="M-4 1c0 -3 3 -3 3 -6 M0 2c0 -3 3 -3 3 -6 M4 1c0 -3 3 -3 3 -6"/>',
    gas: '<path d="M0 -10l10 18h-20z" fill="#fff"/><path d="M0 -3v5"/><circle cy="4" r=".9" fill="#3253f5" stroke="none"/>',
    speaker: '<rect x="-7" y="-10" width="14" height="20" rx="4" fill="#fff"/><circle cy="2" r="3.5"/><circle cy="-5" r="1.2" fill="#3253f5" stroke="none"/>',
    gateway: '<circle r="5" fill="#fff"/><path d="M-9 -5a10 10 0 0 0 0 10 M9 -5a10 10 0 0 1 0 10 M-4 -9a13 13 0 0 0 0 0"/>',
    default: '<circle r="8" fill="#fff"/><circle r="2.5" fill="#3253f5" stroke="none"/>'
  };
  App.SYMBOL_NAMES = {
    switch: '开关面板', socket: '插座', panel: '中控屏', scene: '情景开关',
    ceiling: '吸顶灯', spotlight: '筒射灯', panelLight: '面板灯', driver: '驱动/配件',
    strip: '灯带/轨道', curtain: '窗帘', sensor: '传感器', door: '门窗传感器',
    water: '水浸卫士', smoke: '烟感卫士', gas: '燃气卫士', speaker: '智能音箱',
    gateway: '网关', default: '通用点位'
  };
  App.PRODUCT_TYPES = ['智能开关', '照明灯具', '窗帘系统', '传感器', '中控设备'];
  App.TYPE_ICONS = {
    '智能开关': '🔘', '照明灯具': '💡', '窗帘系统': '🪟', '传感器': '🧍', '中控设备': '📱'
  };
  // 没有「产品类型」列或取值不在枚举内时，按名称/型号关键词推断类型
  function guessType(s) {
    if (/灯带|灯条|吸顶灯|筒灯|射灯|面板灯|轨道灯|泛光灯|格栅灯|照明|灯具|落地灯|风扇灯|吊顶灯|驱动器|反光杯|预埋件/.test(s)) return '照明灯具';
    if (/窗帘|卷帘|罗马杆|开合帘|轨道加工/.test(s)) return '窗帘系统';
    if (/传感器|卫士|水浸|水侵|烟感|人体|人在|门窗/.test(s)) return '传感器';
    if (/网关|中枢|音箱|中控|家庭面板|全面屏|屏显/.test(s)) return '中控设备';
    if (/开关|插座|墙插|网口|网插|空白板|空白面板|遥控/.test(s)) return '智能开关';
    return '';
  }
  // 从「文字 + 型号」里解析长度（米），用于磁吸轨道 / 灯带等线段产品
  function parseMeters(s) {
    var m = String(s || '').match(/(\d+(?:\.\d+)?)\s*(?:m|米)(?!m|[a-zA-Z])/);
    return m ? Number(m[1]) || 0 : 0;
  }
  // 按「产品类型」+ 名称/型号关键词自动匹配产品图形（产品库图标、2D 图纸符号、3D 图标共用）
  App.matchProductArt = function (type, name, model, unit) {
    var t = String(type || '').trim();
    var s = (String(name || '') + ' ' + String(model || '')).replace(/\s+/g, ' ');
    var u = String(unit || '').trim();
    var known = App.PRODUCT_TYPES.indexOf(t) >= 0;
    if (!known) t = guessType(s);
    var art = { category: t || '未分类', icon: '●', symbol: 'default', shape: 'point', length: 2, matched: known ? 'type' : 'guess' };
    function set(icon, symbol, shape, length) {
      art.icon = icon; art.symbol = symbol;
      art.shape = shape || 'point'; art.length = length || 2;
    }
    var isAccessory = /加工费|配件|驱动器|驱动电源|电源|模块|连接器|连接件|转角|预埋件|反光杯|转接器|端头|遥控器|传动箱|发射器/.test(s);
    var isLightHead = /射灯|筒灯|筒射|格栅灯|泛光灯|折叠射灯/.test(s);
    // 1) 线段类：单位为「米」的灯带 / 窗帘轨道，以及磁吸轨道（1m / 1.5m / 2m 标准段）
    if (!isAccessory) {
      var trackPiece = /磁吸轨道/.test(s) && !isLightHead && /磁吸轨道[^|]{0,16}\d(?:\.\d+)?\s*(?:m|米)|磁吸轨道.*标准版/.test(s);
      if (u === '米' || /灯带|灯条/.test(s) || trackPiece) {
        if (t === '窗帘系统' || /窗帘轨道/.test(s)) {
          set('🪟', 'curtain', 'line', 3);
        } else if (trackPiece) {
          var ls = parseMeters(s) || 1;
          set('✨', 'strip', 'line', Math.max(0.5, Math.min(8, ls)));
        } else {
          set('✨', 'strip', 'line', 2);
        }
        return art;
      }
    }
    // 2) 按产品类型匹配对应图形
    if (t === '智能开关') {
      if (/插座|墙插|网口|网插|空白|电视插座|三孔|五孔|A\+C|USB|Type-C/.test(s)) set('🔌', 'socket');
      else if (/全面屏|屏显|中控屏|家庭面板/.test(s)) set('📱', 'panel');
      else if (/情景|场景|无线开关/.test(s)) set('🎛️', 'scene');
      else set('🔘', 'switch');
    } else if (t === '照明灯具') {
      if (/驱动器|驱动电源|电源|模块|连接器|连接件|转角|预埋件|反光杯配件|配件|转接器|GaN|DC模块/.test(s)) set('🔋', 'driver');
      else if (/射灯|筒灯|筒射|格栅灯|折叠射灯|Z1非智能射灯/.test(s)) set('🔦', 'spotlight');
      else if (/面板灯/.test(s)) set('▦', 'panelLight');
      else if (/磁吸轨道|轨道灯|泛光灯/.test(s)) set('✧', 'strip');
      else set('💡', 'ceiling');
    } else if (t === '窗帘系统') {
      if (!/加工费/.test(s) && /窗帘轨道|轨道扩展|隐藏款/.test(s)) {
        var lc = parseMeters(s);
        set('🪟', 'curtain', 'line', lc ? Math.max(1, Math.min(8, lc)) : 3);
      } else set('🪟', 'curtain');
    } else if (t === '传感器') {
      if (/门窗/.test(s)) set('🚪', 'door');
      else if (/水浸|水侵/.test(s)) set('💧', 'water');
      else if (/烟感|烟雾/.test(s)) set('🚨', 'smoke');
      else if (/天然气|燃气/.test(s)) set('⚠️', 'gas');
      else set('🧍', 'sensor');
    } else if (t === '中控设备') {
      if (/音箱|小爱/.test(s)) set('🔊', 'speaker');
      else if (/网关|中枢/.test(s)) set('🌐', 'gateway');
      else set('📱', 'panel');
    } else {
      set(App.TYPE_ICONS[art.category] || '●', 'default');
    }
    return art;
  };

  /* ---------- 由产品清单生成内置产品库，并按产品品类匹配图形 ---------- */
  App.DEFAULT_PRODUCTS = (App.CATALOG_PRODUCTS || []).map(function (raw) {
    var art = App.matchProductArt(raw.category, raw.name, (raw.model || '') + ' ' + (raw.spec || ''), raw.unit);
    return {
      id: raw.id, name: raw.name, model: raw.model || '', spec: raw.spec || raw.model || '',
      category: raw.category, price: Number(raw.price) || 0, brand: raw.brand || '',
      unit: raw.unit || '', status: raw.status || '',
      icon: art.icon, symbol: art.symbol, shape: art.shape, length: art.length
    };
  });
  // 户型模板里沿用的旧产品编号（p01~p27）自动换成清单中品类/用途最接近的产品
  (function () {
    var map = App.LEGACY_PID_MAP || {};
    App.TEMPLATES.forEach(function (t) {
      (t.devices || []).forEach(function (d) { if (map[d.pid]) d.pid = map[d.pid]; });
    });
  })();

  // 工具提示文案
  App.TOOL_TIPS = {
    select: '拖动房间或空白处可平移整个画布，拖动设备调整点位，点击选中后在右侧编辑属性。',
    room: '在画布空白处按住鼠标拖拽，即可绘制一个房间。',
    wall: '在画布上按住并拖出一条红色直线，自动吸附水平/垂直并成为墙段；可连续绘制，切到「3D 场景」即立体化为墙体。用「删除」工具点击红线可删除。',
    door: '在已画好的红色墙线上按住并拖出蓝色直线，3D 场景只在该位置开真实门洞（不再自动生成门）；用「删除」工具点击蓝线可删除。',
    window: '在红色墙线上拖出青绿色直线，3D 场景中生成带窗台、窗框与半透明玻璃的窗户（离地 0.85m），效果与门洞不同。',
    glass: '在红色墙线上拖出紫色直线，3D 场景中生成落地的半透明玻璃推拉门（带竖梃、把手与地轨），效果与窗、普通门都不同。',
    railing: '在画布上拖出橙色直线，3D 场景中生成带立柱与横杆的防护栏杆（约 1.1 米高），适合阳台、院边、楼梯口；不会挡住视线。可连续绘制，用「删除」工具点橙线可删除。',
    yard: '在画布空白处按住拖出一个矩形，标记一片无墙的开放区域（院子 / 庭院 / 露台）。3D 场景中只铺成草坪地面，不生成任何墙体。用「删除」工具点区域可删除。',
    device: '先在产品库点选产品（或直接从产品库拖入），再点击画布放置点位。',
    delete: '点击画布上的房间、设备、墙线、门线、窗线、玻璃门线、防护栏或无墙区即可删除。'
  };
})(window);
