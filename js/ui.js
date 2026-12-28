/* ui.js — 界面渲染与交互：产品库、属性面板、BOM、弹窗、导入导出 */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};
  var S = App.SCALE;
  var plan, toastRoot, modalRoot, uploadImage = null;
  var category = '全部';

  function $(sel) { return document.querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : (d || 0); }
  function toast(msg, type) {
    var el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    toastRoot.appendChild(el);
    setTimeout(function () { el.remove(); }, 2600);
  }

  /* ---------- 弹窗 ---------- */
  function closeModal() { modalRoot.innerHTML = ''; uploadImage = null; }
  function openModal(opts) {
    modalRoot.innerHTML =
      '<div class="modal-mask"><div class="modal" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h2>' + esc(opts.title || '提示') + '</h2><button class="modal-close" data-close>×</button></div>' +
      '<div class="modal-body">' + (opts.body || '') + '</div>' +
      '<div class="modal-foot">' +
      '<button class="btn" data-close>' + esc(opts.cancelText || '取消') + '</button>' +
      (opts.confirmText === null ? '' : '<button class="btn btn-primary" data-confirm>' + esc(opts.confirmText || '确定') + '</button>') +
      '</div></div></div>';
    $$('#modalRoot [data-close]').forEach(function (b) { b.onclick = closeModal; });
    $('.modal-mask').onclick = function (e) { if (e.target === this) closeModal(); };
    var confirmBtn = $('#modalRoot [data-confirm]');
    if (confirmBtn) confirmBtn.onclick = function () {
      if (!opts.onConfirm || opts.onConfirm($('.modal')) !== false) closeModal();
    };
    if (opts.onOpen) opts.onOpen($('.modal'));
  }
  function confirmModal(title, text, onYes, danger) {
    openModal({
      title: title,
      body: '<div class="confirm-text">' + text + '</div>',
      confirmText: danger ? '确认删除' : '确定',
      onConfirm: function () { onYes(); }
    });
    if (danger) {
      var b = $('#modalRoot [data-confirm]');
      if (b) { b.style.background = '#ef4444'; b.style.borderColor = '#ef4444'; }
    }
  }

  /* ---------- Tab ---------- */
  function openTab(name) {
    var page = $('#tab-' + name);
    if (!page) return;
    var tabs = page.parentNode.querySelectorAll(':scope > .tabs .tab');
    Array.prototype.forEach.call(tabs, function (t) { t.classList.toggle('active', t.dataset.tab === name); });
    $$('.tab-page').forEach(function (p) {
      if (p.parentNode === page.parentNode) p.classList.toggle('active', p === page);
    });
  }
  function bindTabs() {
    $$('.tabs .tab').forEach(function (tab) {
      tab.onclick = function () { openTab(tab.dataset.tab); };
    });
  }

  /* ---------- 产品库 ---------- */
  function categories() {
    var set = {};
    App.store.categories().forEach(function (c) { set[c] = 1; });
    App.store.state.products.forEach(function (p) { set[p.category || '未分类'] = 1; });
    return ['全部'].concat(Object.keys(set));
  }
  function hotkeyFor(tool) {
    var h = App.store.hotkeys();
    return (h[tool] || '').toUpperCase();
  }
  function renderHotkeyLabels() {
    $$('#toolGrid kbd[data-key]').forEach(function (k) { k.textContent = hotkeyFor(k.dataset.key); });
  }
  /* 通用拖拽文件区域 */
  function bindDropZone(el, onFile) {
    if (!el) return;
    ['dragenter', 'dragover'].forEach(function (ev) {
      el.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); el.classList.add('over'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      el.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); el.classList.remove('over'); });
    });
    el.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onFile(f);
    });
  }
  function renderChips() {
    $('#categoryChips').innerHTML = categories().map(function (c) {
      return '<button class="chip' + (c === category ? ' active' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
    $$('#categoryChips .chip').forEach(function (b) {
      b.onclick = function () { category = b.dataset.cat; renderProducts(); };
    });
  }
  function symbolHtml(p) {
    var body = App.SYMBOLS && p.symbol && App.SYMBOLS[p.symbol];
    if (!body) return esc(p.icon || '●');
    return '<svg viewBox="-12 -12 24 24" width="26" height="26" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + body + '</svg>';
  }
  // 产品图标的分类配色：不同品类用不同色块区分（图形形状仍按产品类型匹配）
  var CAT_STYLE = {
    '智能开关': { c: '#2563eb', bg: '#e8f0ff' },
    '照明灯具': { c: '#d97706', bg: '#fff3df' },
    '窗帘系统': { c: '#7c3aed', bg: '#f1e9ff' },
    '传感器': { c: '#0d9488', bg: '#e2f7f4' },
    '中控设备': { c: '#4f46e5', bg: '#ebebff' }
  };
  function productIconHtml(p) {
    if (p.image) return '<img src="' + esc(p.image) + '" alt="">';
    return symbolHtml(p);
  }
  function productHay(p) {
    return (p.name + ' ' + (p.model || '') + ' ' + (p.spec || '') + ' ' + (p.category || '') + ' ' + (p.brand || '')).toLowerCase();
  }
  function renderProducts() {
    renderChips();
    var kw = ($('#productSearch').value || '').trim().toLowerCase();
    var list = App.store.state.products.filter(function (p) {
      var okCat = category === '全部' || (p.category || '未分类') === category;
      var okKw = !kw || productHay(p).indexOf(kw) >= 0;
      return okCat && okKw;
    });
    var pending = App.editor.getPending();
    $('#productList').innerHTML = list.length ? list.map(function (p) {
      var cs = CAT_STYLE[p.category] || { c: 'var(--primary)', bg: '' };
      var icoStyle = cs.bg ? ' style="color:' + cs.c + ';background:' + cs.bg + '"' : '';
      var full = p.name + (p.model ? ' · ' + p.model : '') + (p.brand ? '（' + p.brand + '）' : '');
      return '<div class="product-card' + (pending === p.id ? ' pending' : '') + '" draggable="true" data-id="' + esc(p.id) + '" title="' + esc(full + ' — 拖到图纸或点击后在画布放置') + '">' +
        '<div class="product-ico"' + icoStyle + '>' + productIconHtml(p) + '</div>' +
        '<div class="product-meta"><strong>' + esc(p.name) + '</strong><small>' + esc(p.model || '—') + ' · ' + esc(p.category) + '</small></div>' +
        '<div class="product-price">¥' + num(p.price).toFixed(0) + '</div>' +
        '<div class="product-ops"><button data-edit="' + esc(p.id) + '" title="编辑">✎</button><button data-del="' + esc(p.id) + '" title="删除">🗑</button></div>' +
        '</div>';
    }).join('') : '<div class="product-empty">没有匹配的产品<br>试试其他关键词，或点击「＋ 新增」</div>';
    $('#productCount').textContent = App.store.state.products.length;

    $$('#productList .product-card').forEach(function (card) {
      var id = card.dataset.id;
      card.addEventListener('dragstart', function (e) {
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'copy';
      });
      card.onclick = function (e) {
        if (e.target.closest('[data-edit]') || e.target.closest('[data-del]')) return;
        App.editor.setPending(id);
        toast('已选择「' + App.store.productById(id).name + '」，点击画布放置点位');
      };
    });
    $$('#productList [data-edit]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); openProductModal(b.dataset.edit); }; });
    $$('#productList [data-del]').forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); deleteProduct(b.dataset.del); }; });
  }

  function openProductModal(id) {
    var p = id ? App.store.productById(id) : null;
    uploadImage = p && p.image ? p.image : null;
    var cats = categories().filter(function (c) { return c !== '全部'; });
    var body =
      '<div class="field-grid">' +
      '<div class="field"><label>产品名称 *</label><input id="fName" maxlength="24" value="' + esc(p ? p.name : '') + '" placeholder="如：智能窗帘电机"></div>' +
      '<div class="field"><label>型号</label><input id="fModel" maxlength="80" value="' + esc(p ? p.model : '') + '" placeholder="如：米家窗帘 2"></div>' +
      '</div>' +
      '<div class="field-grid">' +
      '<div class="field"><label>分类</label><select id="fCat">' + cats.map(function (c) {
        return '<option' + (p && p.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('') + '</select>' +
        '<button class="btn btn-sm" id="fNewCat" style="width:100%;margin-top:6px">＋ 新分类</button></div>' +
      '<div class="field"><label>单价（元）</label><input id="fPrice" type="number" min="0" step="0.01" value="' + (p ? num(p.price) : 199) + '"></div>' +
      '</div>' +
      '<div class="field-grid">' +
      '<div class="field"><label>绘制方式</label><select id="fShape"><option value="point"' + (p && p.shape === 'line' ? '' : ' selected') + '>点状图标</option><option value="line"' + (p && p.shape === 'line' ? ' selected' : '') + '>线段（灯带/灯条）</option></select></div>' +
      '<div class="field"><label>默认长度（米）</label><input id="fLength" type="number" min="0.25" step="0.1" value="' + (p ? num(p.length, 2) : 2) + '"></div>' +
      '</div>' +
      '<div class="field"><label>产品图形（矢量符号，按类型自动匹配）</label><select id="fSymbol">' +
      '<option value="">自动匹配（按名称 / 型号）</option>' +
      Object.keys(App.SYMBOL_NAMES).map(function (k) {
        return '<option value="' + k + '"' + (p && p.symbol === k ? ' selected' : '') + '>' + esc(App.SYMBOL_NAMES[k]) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="field"><label>图标（Emoji，未上传图片且无矢量图形时显示）</label><input id="fIcon" maxlength="4" value="' + esc(p ? (p.icon || '💡') : '💡') + '"></div>' +
      '<div class="field"><label>产品图片（可选，可直接拖入方框）</label>' +
      '<div class="upload-drop" id="upDrop">' +
      '<div class="upload-preview" id="upPreview">' + (uploadImage ? '<img src="' + esc(uploadImage) + '">' : '📷') + '</div>' +
      '<div><button class="btn btn-sm" id="btnUpload">选择本地图片</button>' +
      '<div class="modal-note" style="margin-top:8px">也可把图片文件直接拖到这个方框里。图片将内嵌保存，建议小于 200 KB。</div></div></div></div>';

    openModal({
      title: p ? '编辑产品' : '新增自定义产品',
      body: body,
      confirmText: p ? '保存修改' : '添加到产品库',
      onOpen: function (modal) {
        function takeImage(f) {
          if (!f) return;
          if (!/^image\//.test(f.type) && !/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(f.name)) {
            toast('请拖入图片文件', 'err'); return;
          }
          var r = new FileReader();
          r.onload = function () {
            uploadImage = String(r.result);
            var pv = $('#upPreview');
            if (pv) pv.innerHTML = '<img src="' + uploadImage + '">';
            toast('图片已载入', 'ok');
          };
          r.readAsDataURL(f);
        }
        $('#btnUpload').onclick = function (e) { e.stopPropagation(); $('#imageInput').click(); };
        $('#imageInput').onchange = function (e) {
          var f = e.target.files && e.target.files[0];
          takeImage(f);
          e.target.value = '';
        };
        bindDropZone($('#upDrop'), takeImage);
        $('#upDrop').onclick = function (e) { if (e.target.closest('#btnUpload')) return; $('#imageInput').click(); };
        var nc = $('#fNewCat');
        if (nc) nc.onclick = function (e) {
          e.preventDefault();
          openModal({
            title: '新增商品分类',
            body: '<div class="field"><label>分类名称</label><input id="fCatName" maxlength="12" placeholder="如：智能安防"></div>',
            confirmText: '添加',
            onConfirm: function () {
              var v = $('#fCatName').value.trim();
              if (!v) { toast('请输入分类名称', 'err'); return false; }
              if (!App.store.addCategory(v)) { toast('分类已存在或名称无效', 'err'); return false; }
              openProductModal(id);
              toast('分类「' + v + '」已添加', 'ok');
              return false;
            }
          });
        };
      },
      onConfirm: function () {
        var name = $('#fName').value.trim();
        if (!name) { toast('请填写产品名称', 'err'); return false; }
        var data = {
          name: name,
          model: $('#fModel').value.trim(),
          category: $('#fCat').value,
          price: Math.max(0, num($('#fPrice').value)),
          icon: $('#fIcon').value.trim() || '💡',
          symbol: $('#fSymbol').value || App.matchProductArt($('#fCat').value, name, $('#fModel').value.trim()).symbol,
          image: uploadImage,
          shape: $('#fShape').value === 'line' ? 'line' : 'point',
          length: Math.max(0.25, num($('#fLength').value, 2)),
          custom: true
        };
        if (p) {
          Object.keys(data).forEach(function (k) { p[k] = data[k]; });
        } else {
          data.id = App.store.uid('prod');
          App.store.state.products.push(data);
        }
        App.store.commit();
        category = data.category;
        renderProducts(); refresh();
        toast(p ? '产品已更新' : '产品已加入产品库', 'ok');
      }
    });
  }

  function deleteProduct(id) {
    var p = App.store.productById(id);
    if (!p) return;
    var used = App.store.state.canvases.reduce(function (n, c) {
      return n + c.devices.filter(function (d) { return d.productId === id; }).length;
    }, 0);
    var msg = used
      ? '产品「' + esc(p.name) + '」已被 <b>' + used + '</b> 个点位使用。<br>删除后这些点位也会一并移除，是否继续？'
      : '确定从产品库删除「' + esc(p.name) + '」吗？';
    confirmModal('删除产品', msg, function () {
      var st = App.store.state;
      st.products = st.products.filter(function (x) { return x.id !== id; });
      if (used) {
        st.canvases.forEach(function (c) {
          c.devices = c.devices.filter(function (d) { return d.productId !== id; });
        });
        App.editor.select(null);
      }
      App.store.commit();
      renderProducts(); refresh();
      toast('产品已删除', 'ok');
    }, true);
  }

  /* ---------- 多画布 ---------- */
  function applyCanvasView() {
    var v = App.store.active().view;
    App.editor.setPan(v.pan);
    App.editor.setZoom(v.zoom);
    $('#gridToggle').checked = !!v.grid;
    $('#gridRect').style.display = v.grid ? '' : 'none';
  }
  function switchCanvas(id) {
    if (id === App.store.state.activeCanvasId) return;
    App.editor.cancelDrag();
    App.editor.select(null);
    App.store.setActiveCanvas(id);
    applyCanvasView();
    refresh();
  }
  function canvasNameModal(title, value, onOK) {
    openModal({
      title: title,
      body: '<div class="field"><label>画布名称</label><input id="fCanvasName" maxlength="20" value="' + esc(value) + '" placeholder="如：一层 / 客厅方案 A"></div>',
      confirmText: '确定',
      onConfirm: function () {
        var v = $('#fCanvasName').value.trim();
        if (!v) { toast('请输入画布名称', 'err'); return false; }
        onOK(v);
      }
    });
  }
  function openCanvasMenu(id) {
    var c = App.store.state.canvases.filter(function (x) { return x.id === id; })[0];
    if (!c) return;
    openModal({
      title: '画布操作 · ' + c.name,
      body: '<div class="modal-note">右键画布标签可进行以下操作。画布之间互相独立，房间与设备不会互相影响。</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">' +
        '<button class="btn" data-op="dup">复制画布</button>' +
        '<button class="btn" data-op="left">← 左移</button>' +
        '<button class="btn" data-op="right">右移 →</button>' +
        '<button class="btn" data-op="rename">重命名</button>' +
        '<button class="btn btn-danger-ghost" data-op="del">删除画布</button></div>',
      confirmText: null,
      onOpen: function (modal) {
        $$('[data-op]', modal).forEach(function (b) {
          b.onclick = function () {
            var op = b.dataset.op;
            closeModal();
            if (op === 'dup') {
              App.store.duplicateCanvas();
              applyCanvasView(); refresh(); toast('画布已复制', 'ok');
            } else if (op === 'left' || op === 'right') {
              if (App.store.moveCanvas(id, op === 'left' ? -1 : 1)) { renderCanvasTabs(); toast('顺序已调整', 'ok'); }
            } else if (op === 'rename') {
              canvasNameModal('重命名画布', c.name, function (v) {
                App.store.renameCanvas(id, v); refresh(); toast('已重命名', 'ok');
              });
            } else if (op === 'del') {
              confirmModal('删除画布', '确定删除画布「' + esc(c.name) + '」吗？其中的房间与点位都会被删除。此操作可撤销。', function () {
                App.editor.select(null);
                if (App.store.deleteCanvas(id)) { applyCanvasView(); refresh(); toast('画布已删除', 'ok'); }
              }, true);
            }
          };
        });
      }
    });
  }
  function renderCanvasTabs() {
    var st = App.store.state;
    $('#canvasTabs').innerHTML = st.canvases.map(function (c) {
      return '<div class="canvas-tab' + (c.id === st.activeCanvasId ? ' active' : '') + '" data-id="' + esc(c.id) + '">' +
        '<span class="ct-name" title="双击重命名">' + esc(c.name) + '</span>' +
        (st.canvases.length > 1 ? '<button class="ct-x" data-del="' + esc(c.id) + '" title="删除画布">×</button>' : '') +
        '</div>';
    }).join('') +
      '<button class="canvas-tab-add" data-add="1">＋ 新建画布</button>' +
      '<span class="spacer"></span><span class="ct-hint">双击名称重命名 · 右键更多操作</span>';

    $$('#canvasTabs .canvas-tab').forEach(function (tab) {
      var id = tab.dataset.id;
      tab.onclick = function (e) {
        if (e.target.closest('[data-del]')) return;
        switchCanvas(id);
      };
      tab.oncontextmenu = function (e) { e.preventDefault(); openCanvasMenu(id); };
      var nameEl = tab.querySelector('.ct-name');
      nameEl.ondblclick = function (e) {
        e.stopPropagation();
        var c = App.store.state.canvases.filter(function (x) { return x.id === id; })[0];
        canvasNameModal('重命名画布', c.name, function (v) {
          App.store.renameCanvas(id, v); refresh(); toast('已重命名', 'ok');
        });
      };
      var del = tab.querySelector('[data-del]');
      if (del) del.onclick = function (e) {
        e.stopPropagation();
        var c = App.store.state.canvases.filter(function (x) { return x.id === id; })[0];
        confirmModal('删除画布', '确定删除画布「' + esc(c.name) + '」吗？此操作可撤销。', function () {
          App.editor.select(null);
          if (App.store.deleteCanvas(id)) { applyCanvasView(); refresh(); toast('画布已删除', 'ok'); }
        }, true);
      };
    });
    $('#canvasTabs [data-add]').onclick = function () {
      canvasNameModal('新建画布', '画布 ' + (st.canvases.length + 1), function (v) {
        var c = App.store.addCanvas(v);
        c.view.zoom = App.editor.getZoom();
        applyCanvasView(); refresh(); toast('画布「' + v + '」已创建', 'ok');
      });
    };
  }

  /* ---------- 属性面板 ---------- */
  function renderEmptyProps() {
    var st = App.store.state, bom = App.store.buildBom();
    var c = App.store.active();
    $('#propContent').innerHTML =
      '<div class="prop-empty"><span class="big">🏠</span>未选择对象<br><small>点击图纸上的房间或设备查看属性</small></div>' +
      '<div class="prop-section"><h3>项目概览 · ' + esc(c.name) + '</h3><div class="stat-cards">' +
      '<div class="stat-card"><span>画布总数</span><b>' + st.canvases.length + '</b></div>' +
      '<div class="stat-card"><span>本画布房间</span><b>' + c.rooms.length + '</b></div>' +
      '<div class="stat-card"><span>本画布点位</span><b>' + c.devices.length + '</b></div>' +
      '<div class="stat-card"><span>清单产品种类</span><b>' + bom.length + '</b></div>' +
      '<div class="stat-card"><span>预估总价</span><b class="money">' + App.exporters.money(App.store.grandTotal(bom)) + '</b></div>' +
      '</div></div>' +
      ((c.blueprint)
        ? '<div class="prop-section"><h3>图纸底图</h3>' +
          '<div class="bp-mini" id="bpMini"><img src="' + esc(c.blueprint.data) + '"><div><strong>' + esc(c.blueprint.name) + '</strong><small>点击调整透明度 / 位置 / 移除</small></div></div></div>'
        : '<div class="prop-section"><h3>图纸底图</h3>' +
          '<button class="btn btn-block" id="bpImportFromProps">＋ 导入户型图纸（图片 / PPT / 手绘）</button></div>') +
      '<div class="prop-section"><h3>操作提示</h3><div class="modal-note">' +
      '按 <kbd>' + hotkeyFor('room') + '</kbd> 画房间、<kbd>' + hotkeyFor('device') + '</kbd> 放设备、' +
      '<kbd>' + hotkeyFor('select') + '</kbd> 选择、<kbd>' + hotkeyFor('delete') + '</kbd> 删除工具；选中后按 <kbd>Delete</kbd> 删除。<br>' +
      '<kbd>' + hotkeyFor('wall') + '</kbd> 画墙、<kbd>' + hotkeyFor('door') + '</kbd> 画门、' +
      '<kbd>' + hotkeyFor('window') + '</kbd> 画窗、<kbd>' + hotkeyFor('glass') + '</kbd> 玻璃门、' +
      '<kbd>' + hotkeyFor('railing') + '</kbd> 防护栏、<kbd>' + hotkeyFor('yard') + '</kbd> 无墙区。<br>' +
      '引线标签与虚线可直接拖动摆放；空白处按住拖动可平移画布，滚轮缩放。<br>' +
      '双击图纸上的对象可快速打开属性面板。</div></div>';

      var bpBtn = $('#bpImportFromProps');
      if (bpBtn) bpBtn.onclick = openBlueprintModal;
      if (c.blueprint) {
        $('#bpMini').onclick = function () { openBlueprintProps(App.store.getBlueprint()); };
      }
  }
  function renderRoomProps(r) {
    var opts = App.ROOM_TYPES.map(function (t) {
      return '<option' + (t.name === r.type ? ' selected' : '') + '>' + t.name + '</option>';
    }).join('');
    $('#propContent').innerHTML =
      '<div class="prop-section"><h3>房间属性</h3>' +
      '<div class="prop-head"><div class="pico" style="background:' + esc(r.color) + '">▭</div><div><strong>' + esc(r.name) + '</strong><small>面积 ' + App.store.area(r).toFixed(2) + ' ㎡</small></div></div>' +
      '<div class="field"><label>房间名称</label><input id="pName" maxlength="16" value="' + esc(r.name) + '"></div>' +
      '<div class="field"><label>房间类型</label><select id="pType">' + opts + '</select></div>' +
      '<div class="field"><label>填充颜色</label><div style="display:flex;gap:6px;align-items:center">' +
      '<input type="color" id="pColor" value="' + esc(r.color || '#dbeafe') + '" style="width:42px;padding:2px;height:32px">' +
      '<span style="color:var(--muted);font-size:11px">可自定义</span></div>' +
      '<div class="swatches">' + App.ROOM_COLORS.map(function (c) {
        return '<div class="swatch' + (c === r.color ? ' active' : '') + '" data-color="' + c + '" style="background:' + c + '"></div>';
      }).join('') + '</div></div>' +
      '<div class="field-grid">' +
      '<div class="field"><label>X 位置（米）</label><input id="pX" type="number" step="0.125" value="' + (r.x / S).toFixed(2) + '"></div>' +
      '<div class="field"><label>Y 位置（米）</label><input id="pY" type="number" step="0.125" value="' + (r.y / S).toFixed(2) + '"></div>' +
      '<div class="field"><label>宽度（米）</label><input id="pW" type="number" step="0.125" min="0.5" value="' + (r.w / S).toFixed(2) + '"></div>' +
      '<div class="field"><label>高度（米）</label><input id="pH" type="number" step="0.125" min="0.5" value="' + (r.h / S).toFixed(2) + '"></div>' +
      '</div>' +
      '<button class="btn btn-block btn-danger-ghost" id="pDelete">删除该房间</button></div>';

      function bind(id, fn) { var el = $('#' + id); if (el) el.onchange = fn; }
      bind('pName', function () { r.name = $('#pName').value.trim() || r.name; changed(); });
      bind('pType', function () {
        r.type = $('#pType').value;
        var t = App.ROOM_TYPES.filter(function (x) { return x.name === r.type; })[0];
        if (t) r.color = t.color;
        changed();
      });
      bind('pColor', function () { r.color = $('#pColor').value; changed(); });
      bind('pX', function () { r.x = Math.max(0, num($('#pX').value) * S); changed(); });
      bind('pY', function () { r.y = Math.max(0, num($('#pY').value) * S); changed(); });
      bind('pW', function () { r.w = Math.max(20, num($('#pW').value, r.w / S) * S); changed(); });
      bind('pH', function () { r.h = Math.max(20, num($('#pH').value, r.h / S) * S); changed(); });
      $$('#propContent .swatch').forEach(function (s) {
        s.onclick = function () { r.color = s.dataset.color; changed(); };
      });
      $('#pDelete').onclick = function () {
        confirmModal('删除房间', '确定删除房间「' + esc(r.name) + '」吗？房间内的设备点位不会被删除。', function () {
          App.editor.select(null); App.editor.deleteById('room', r.id); toast('房间已删除', 'ok');
        }, true);
      };
  }
  function renderLeaders(d, product) {
    var ls = d.leaders || [];
    if (!ls.length) return '<div class="leader-empty">暂无引线。添加后可在图纸外侧标注产品型号/备注。</div>';
    return ls.map(function (l) {
      var side = l.side === 'right' ? 'right' : 'left';
      return '<div class="leader-row" data-lid="' + esc(l.id) + '">' +
        '<input class="leader-text" data-k="text" maxlength="40" value="' + esc(l.text || (product ? product.name + (product.model ? ' ' + product.model : '') : '设备')) + '" placeholder="标注文字">' +
        '<select class="leader-side" data-k="side"><option value="left"' + (side === 'left' ? ' selected' : '') + '>左侧</option><option value="right"' + (side === 'right' ? ' selected' : '') + '>右侧</option></select>' +
        '<button class="leader-del" title="删除引线">×</button></div>';
    }).join('');
  }
  function bindLeaders(d) {
    function reRender() { renderProps(); App.editor.render(); }
    // 事件一律以「当前选中设备」为准，避免属性面板与选中状态不同步时把引线加到旧设备上
    function devId() {
      var sel = App.editor.getSelection();
      return sel && sel.type === 'device' ? sel.id : d.id;
    }
    function curDevice() {
      var id = devId();
      return App.store.active().devices.filter(function (x) { return x.id === id; })[0] || d;
    }
    $$('#leaderList .leader-text').forEach(function (inp) {
      inp.onchange = function () {
        var row = inp.closest('[data-lid]');
        App.store.updateLeader(devId(), row.dataset.lid, { text: inp.value.trim() });
        reRender();
      };
    });
    $$('#leaderList .leader-side').forEach(function (sel) {
      sel.onchange = function () {
        var row = sel.closest('[data-lid]');
        App.store.updateLeader(devId(), row.dataset.lid, { side: sel.value });
        reRender();
      };
    });
    $$('#leaderList .leader-del').forEach(function (btn) {
      btn.onclick = function () {
        var row = btn.closest('[data-lid]');
        App.store.removeLeader(devId(), row.dataset.lid);
        reRender(); toast('引线已删除', 'ok');
      };
    });
    var add = $('#addLeader');
    if (add) add.onclick = function () {
      var dev = curDevice();
      var p = App.store.productById(dev.productId);
      var label = p ? p.name + (p.model ? ' ' + p.model : '') : '设备';
      App.store.addLeader(dev.id, label);
      reRender(); toast('已添加引线，可在图纸上查看', 'ok');
    };
  }
  function renderDeviceProps(d) {
    var p = App.store.productById(d.productId);
    if (!p) { renderEmptyProps(); return; }
    var room = App.store.roomAt(d.x * S, d.y * S);
    var opts = App.store.state.products.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (x.id === d.productId ? ' selected' : '') + '>' + esc(x.name) + '</option>';
    }).join('');
    var ico = p.image ? '<img src="' + esc(p.image) + '">' : esc(p.icon || '●');
    var linearFields = '';
    if (p.shape === 'line') {
      var rad0 = (Number(d.angle) || 0) * Math.PI / 180;
      linearFields =
        '<div class="field-grid">' +
        '<div class="field"><label>长度（米）</label><input id="dLen" type="number" min="0.25" step="0.1" value="' + (Number(d.len) || 2).toFixed(2) + '"></div>' +
        '<div class="field"><label>角度（°）</label><input id="dAngle" type="number" step="1" value="' + (Number(d.angle) || 0) + '"></div>' +
        '</div>' +
        '<div class="modal-note">线性产品在图纸上以线段显示，可拖拽两端圆点调整长度与方向；终点约在 (' +
        (d.x + (Number(d.len) || 2) * Math.cos(rad0)).toFixed(2) + ', ' +
        (d.y + (Number(d.len) || 2) * Math.sin(rad0)).toFixed(2) + ') 米。</div>';
    }
    $('#propContent').innerHTML =
      '<div class="prop-section"><h3>设备点位属性</h3>' +
      '<div class="prop-head"><div class="pico">' + ico + '</div><div><strong>' + esc(p.name) + '</strong><small>' + esc(p.model || '') + '</small></div></div>' +
      '<div class="field"><label>关联产品</label><select id="dProduct">' + opts + '</select></div>' +
      '<div class="field-grid">' +
      '<div class="field"><label>数量</label><input id="dQty" type="number" min="1" max="999" step="1" value="' + num(d.qty, 1) + '"></div>' +
      '<div class="field"><label>单价（元）</label><input id="dPrice" type="number" min="0" step="0.01" value="' + num(p.price) + '"></div>' +
      '<div class="field"><label>X 位置（米）</label><input id="dX" type="number" step="0.125" value="' + d.x.toFixed(2) + '"></div>' +
      '<div class="field"><label>Y 位置（米）</label><input id="dY" type="number" step="0.125" value="' + d.y.toFixed(2) + '"></div>' +
      '</div>' + linearFields +
      '<div class="field"><label>显示尺寸（选中该点位后滚轮可实时缩放）</label><input id="dScale" type="number" min="0.5" max="3" step="0.1" value="' + (isFinite(Number(d.scale)) ? Number(d.scale) : 1).toFixed(1) + '"></div>' +
      '<div class="field"><label>备注</label><textarea id="dNote" maxlength="120" placeholder="如：床头左侧 / 需预留插座">' + esc(d.note || '') + '</textarea></div>' +
      '<div class="leader-sec"><h4>图纸引线标注</h4>' +
      '<div class="leader-hint">用虚线把该产品引到图纸外侧并备注型号</div>' +
      '<div id="leaderList">' + renderLeaders(d, p) + '</div>' +
      '<button class="btn btn-block" id="addLeader">＋ 添加引线标注</button></div>' +
      '<div class="info-line"><span>所在房间</span><b>' + esc(room ? room.name : '未分区') + '</b></div>' +
      '<div class="info-line"><span>小计金额</span><b style="color:var(--accent)">' + App.exporters.money(num(d.qty, 1) * num(p.price)) + '</b></div>' +
      '<button class="btn btn-block btn-danger-ghost" id="dDelete">删除该点位</button></div>';

      function bind(id, fn) { var el = $('#' + id); if (el) el.onchange = fn; }
      bind('dProduct', function () { d.productId = $('#dProduct').value; changed(); });
      bind('dQty', function () { d.qty = Math.max(1, Math.min(999, Math.round(num($('#dQty').value, 1)))); changed(); });
      bind('dPrice', function () { p.price = Math.max(0, num($('#dPrice').value)); changed(); });
      bind('dX', function () { d.x = +Math.max(0, num($('#dX').value)).toFixed(3); changed(); });
      bind('dY', function () { d.y = +Math.max(0, num($('#dY').value)).toFixed(3); changed(); });
      bind('dScale', function () { d.scale = +Math.max(0.5, Math.min(3, num($('#dScale').value, 1))).toFixed(2); changed(); });
      if (p.shape === 'line') {
        bind('dLen', function () { d.len = Math.max(0.25, num($('#dLen').value, 2)); changed(); });
        bind('dAngle', function () { d.angle = num($('#dAngle').value, 0); changed(); });
      }
      bind('dNote', function () { d.note = $('#dNote').value.trim(); changed(); });
      $('#dDelete').onclick = function () {
        App.editor.select(null); App.editor.deleteById('device', d.id); toast('点位已删除', 'ok');
      };
      bindLeaders(d);
  }
  function changed() {
    App.store.commit();
    App.editor.render(); refresh();
  }
  function renderYardProps(y) {
    $('#propContent').innerHTML =
      '<div class="prop-section"><h3>无墙区（院子）</h3>' +
      '<div class="prop-head"><div class="pico" style="background:#2f9e44">▧</div><div><strong>' + esc(y.name || '院子') + '</strong><small>开放区域 ' + ((y.w * y.h / (S * S))).toFixed(2) + ' ㎡</small></div></div>' +
      '<div class="field"><label>区域名称</label><input id="yName" maxlength="12" value="' + esc(y.name || '院子') + '"></div>' +
      '<div class="field-grid">' +
      '<div class="field"><label>X 位置（米）</label><input id="yX" type="number" step="0.125" value="' + (y.x / S).toFixed(2) + '"></div>' +
      '<div class="field"><label>Y 位置（米）</label><input id="yY" type="number" step="0.125" value="' + (y.y / S).toFixed(2) + '"></div>' +
      '<div class="field"><label>宽度（米）</label><input id="yW" type="number" step="0.125" min="0.5" value="' + (y.w / S).toFixed(2) + '"></div>' +
      '<div class="field"><label>高度（米）</label><input id="yH" type="number" step="0.125" min="0.5" value="' + (y.h / S).toFixed(2) + '"></div>' +
      '</div>' +
      '<div class="modal-note">无墙区在 3D 场景中只铺草坪地面，不生成任何墙体，适合表示院子、庭院、露台等开放空间。</div>' +
      '<button class="btn btn-block btn-danger-ghost" id="yDelete">删除该无墙区</button></div>';
    function changed() { App.store.commit(); refresh(); }
    function bind(id, fn) { var el = $('#' + id); if (el) el.onchange = fn; }
    bind('yName', function () { App.store.updateYard(y.id, { name: $('#yName').value.trim() || '院子' }); changed(); });
    bind('yX', function () { App.store.updateYard(y.id, { x: num($('#yX').value) * S }); changed(); });
    bind('yY', function () { App.store.updateYard(y.id, { y: num($('#yY').value) * S }); changed(); });
    bind('yW', function () { App.store.updateYard(y.id, { w: Math.max(20, num($('#yW').value, y.w / S) * S) }); changed(); });
    bind('yH', function () { App.store.updateYard(y.id, { h: Math.max(20, num($('#yH').value, y.h / S) * S) }); changed(); });
    var del = $('#yDelete');
    if (del) del.onclick = function () {
      App.store.removeYard(y.id); App.editor.select(null); refresh(); toast('无墙区已删除', 'ok');
    };
  }
  function renderProps() {
    var sel = App.editor.getSelection();
    if (!sel) { renderEmptyProps(); return; }
    var st = App.store.active();
    if (sel.type === 'yard') {
      var yard = (st.yards || []).filter(function (o) { return o.id === sel.id; })[0];
      if (!yard) { renderEmptyProps(); return; }
      renderYardProps(yard); return;
    }
    var arr = sel.type === 'room' ? st.rooms : st.devices;
    var obj = arr.filter(function (o) { return o.id === sel.id; })[0];
    if (!obj) { renderEmptyProps(); return; }
    if (sel.type === 'room') renderRoomProps(obj); else renderDeviceProps(obj);
  }

  /* ---------- BOM ---------- */
  function renderBom() {
    var scope = App.store.state.bomScope;
    var bom = App.store.buildBom(scope);
    var qty = bom.reduce(function (a, b) { return a + b.qty; }, 0);
    var total = App.store.total(bom, scope);
    $('#bomScope').value = scope;
    $('#bomScopeTip').textContent = scope === 'all'
      ? '全部 ' + App.store.state.canvases.length + ' 张画布'
      : App.store.active().name;
    $('#bomBadge').textContent = bom.length;
    $('#bomMeta').textContent = '共 ' + bom.length + ' 项产品 · ' + qty + ' 件设备';
    if (!bom.length) {
      $('#bomTable').innerHTML = '<tr><td><div class="bom-empty">暂无设备点位<br><small>从左侧产品库拖入产品开始设计</small></div></td></tr>';
    } else {
      var html = '<thead><tr><th>产品 / 型号</th><th>房间</th><th style="text-align:right">数量</th><th style="text-align:right">单价</th><th style="text-align:right">小计</th></tr></thead><tbody>';
      bom.forEach(function (row, i) {
        var ico = row.product.image ? '<img src="' + esc(row.product.image) + '">' : esc(row.product.icon || '●');
        html += '<tr>' +
          '<td><div class="bom-prod"><div class="bi">' + ico + '</div><div><strong>' + esc(row.product.name) + '</strong><small>' + esc(row.product.model || row.product.category) + '</small></div></div></td>' +
          '<td><div class="bom-loc">' + esc(row.locations) + '</div></td>' +
          '<td class="num">' + row.qty + '</td>' +
          '<td class="num"><input class="price-input" type="number" min="0" step="0.01" data-price="' + esc(row.product.id) + '" value="' + num(row.product.price) + '" title="修改单价"></td>' +
          '<td class="num" style="font-weight:600;color:var(--accent)">' + App.exporters.money(row.subtotal) + '</td>' +
          '</tr>';
      });
      $('#bomTable').innerHTML = html + '</tbody>';
      $$('#bomTable [data-price]').forEach(function (inp) {
        inp.onchange = function () {
          var p = App.store.productById(inp.dataset.price);
          if (p) { p.price = Math.max(0, num(inp.value)); App.store.commit(); refresh(); toast('单价已更新', 'ok'); }
        };
      });
    }
    // 服务费 = 产品小计 × 服务点位 ÷ 100（默认 25 点位，例：小计 100 元 → 服务费 100×0.25 = 25 元）
    var sf = App.store.state.serviceFee || { rate: 25 };
    var rate = Math.max(0, Number(sf.rate) || 0);
    var fee = App.store.serviceFee(bom, scope);
    var points = App.store.pointCount(scope);
    if ($('#feeRate')) $('#feeRate').value = rate;
    if ($('#feeUnit')) $('#feeUnit').textContent = '点（服务费 = 产品小计 × ' + rate + ' ÷ 100）';
    $('#bomTotal').innerHTML =
      '<div class="line"><span>产品种类</span><b>' + bom.length + '</b></div>' +
      '<div class="line"><span>设备点位</span><b>' + points + '</b></div>' +
      '<div class="line"><span>产品小计</span><b>' + App.exporters.money(total) + '</b></div>' +
      '<div class="line"><span>服务费（产品小计 × ' + rate + ' ÷ 100）</span><b style="color:#d97706">' + App.exporters.money(fee) + '</b></div>' +
      '<div class="line final"><span>合计费用</span><b>' + App.exporters.money(total + fee) + '</b></div>';
  }
  function updateStats() {
    var c = App.store.active(), nw = (c.walls || []).length, nd = (c.doors || []).length;
    var nwin = (c.windows || []).length, ng = (c.glassDoors || []).length;
    var nrail = (c.railings || []).length, nyard = (c.yards || []).length;
    $('#statRooms').textContent = c.rooms.length;
    $('#statDevices').textContent = c.devices.length;
    if ($('#statWalls')) $('#statWalls').textContent = nw;
    if ($('#statOrient')) $('#statOrient').textContent = ORIENT[App.store.orientation()];
    if ($('#wallCount')) $('#wallCount').textContent =
      '当前 ' + nw + ' 段墙 · ' + nd + ' 扇门 · ' + nwin + ' 扇窗 · ' + ng + ' 扇玻璃门 · ' +
      nrail + ' 段防护栏 · ' + nyard + ' 片无墙区';
    $('#statTotal').textContent = App.exporters.money(App.store.grandTotal(null, App.store.state.bomScope));
    if ($('#projectName').value !== App.store.state.projectName) $('#projectName').value = App.store.state.projectName;
  }

  function refresh() {
    var o = App.store.orientation();
    updateOrientationLabels(o);
    if (App.iso3d && App.iso3d.getOrientation() !== o) App.iso3d.setOrientation(o);
    App.editor.render();
    if (App.iso3d && App.iso3d.isActive()) App.iso3d.render();
    syncView3dAngle();
    renderCanvasTabs();
    renderProps();
    renderBom();
    updateStats();
  }

  /* ---------- 2D / 3D 视图切换 ---------- */
  var currentView = '2d';
  /* 3D 放大视图：进入 3D 时自动收起左右面板，把 3D 画布按原比例放大到铺满工作区；
     退出 3D 或点「⛶ 放大 / ⤡ 还原面板」时恢复用户原本的面板状态。 */
  var large3d = false, savedSide = null;
  var CANVAS_3D_W = 1200, CANVAS_3D_H = 800;
  // 放大视图下让 3D 画布按工作区实际宽高铺满（不再被固定 3:2 比例限制），窗口尺寸变化时同步；
  // 退出放大视图后恢复默认 1200×800（3:2）逻辑画布。
  function fit3dCanvas() {
    var host = $('#canvasScroll'), cv = $('#plan3d');
    if (!host || !cv || !App.iso3d || !App.iso3d.resize) return;
    if (!large3d) {
      cv.style.width = ''; cv.style.height = '';
      App.iso3d.resize(CANVAS_3D_W, CANVAS_3D_H);
      return;
    }
    var w = Math.max(320, Math.floor(host.clientWidth - 8));
    var h = Math.max(240, Math.floor(host.clientHeight - 8));
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    App.iso3d.resize(w, h);
  }
  function setView3dLarge(on) {
    var next = !!on;
    if (next === large3d) return;
    large3d = next;
    if (large3d) {
      savedSide = { left: collapsed.left, right: collapsed.right };
      toggleSide('left', true); toggleSide('right', true);
    } else if (savedSide) {
      toggleSide('left', savedSide.left); toggleSide('right', savedSide.right);
      savedSide = null;
    }
    document.body.classList.toggle('view3d-large', large3d);
    var b = $('#expand3dBtn');
    if (b) {
      b.textContent = large3d ? '⤡ 还原面板' : '⛶ 放大视图';
      b.title = large3d ? '退出 3D 放大视图，恢复顶栏与两侧面板' : '隐藏顶栏与两侧面板，把 3D 视图铺满整个窗口（约 4 倍）';
    }
    if (App.iso3d) fit3dCanvas();
    // 布局稳定后再量一次（避免首帧读到旧的面板/滚动条宽度）
    if (large3d && global.requestAnimationFrame) global.requestAnimationFrame(function () { if (large3d) fit3dCanvas(); });
  }
  function setView(v) {
    currentView = v;
    var is3d = v === '3d';
    // SVG 根元素没有 HTML 的 hidden IDL 属性，必须用 setAttribute，否则 2D 画布仍会叠在 3D 上
    if (is3d) $('#plan').setAttribute('hidden', '');
    else $('#plan').removeAttribute('hidden');
    $('#plan3d').hidden = !is3d;
    $('#tools3d').hidden = !is3d;
    // 3D 场景下隐藏 2D 图纸专属的罗盘等浮层，避免两套画面叠在一起
    $('#canvasScroll').classList.toggle('view-3d', is3d);
    $('#stageName').textContent = is3d ? '3D 场景' : '户型图纸';
    document.querySelectorAll('#viewSwitch .vs-btn').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === v);
    });
    App.iso3d.setMode(v);
    setView3dLarge(is3d);
    if (is3d) App.iso3d.render();
    syncView3dAngle();
    // 入场动画：本会话第一次进入 3D 时，从平视旋转一整圈并抬升到立体视角；可随时重播或交互中断
    if (is3d && App.iso3d.playIntro) {
      var played = false;
      try { played = global.sessionStorage && global.sessionStorage.getItem('whole-home-design:introPlayed:v1') === '1'; } catch (e) { }
      if (!played) {
        try { global.sessionStorage.setItem('whole-home-design:introPlayed:v1', '1'); } catch (e) { }
        global.requestAnimationFrame(function () { if (currentView === '3d') App.iso3d.playIntro(); });
      }
    }
  }

  /* ---------- 模板弹窗 ---------- */
  function miniSvg(tpl) {
    var maxX = 1, maxY = 1;
    tpl.rooms.forEach(function (r) { maxX = Math.max(maxX, r.x + r.w); maxY = Math.max(maxY, r.y + r.h); });
    var sc = Math.min(150 / maxX, 78 / maxY);
    var rooms = tpl.rooms.map(function (r) {
      var t = App.ROOM_TYPES.filter(function (x) { return x.name === r.type; })[0];
      return '<rect x="' + (r.x * sc + 5) + '" y="' + (r.y * sc + 5) + '" width="' + (r.w * sc - 1) + '" height="' + (r.h * sc - 1) +
        '" fill="' + ((t && t.color) || '#f3f4f6') + '" stroke="#94a3b8" stroke-width="1"/>';
    }).join('');
    var dots = (tpl.devices || []).map(function (d) {
      return '<circle cx="' + (d.x * sc + 5) + '" cy="' + (d.y * sc + 5) + '" r="1.8" fill="#5ec58c"/>';
    }).join('');
    return '<svg viewBox="0 0 160 90" xmlns="http://www.w3.org/2000/svg">' + rooms + dots + '</svg>';
  }
  function openProjectsModal() {
    var projects = App.store.projects();
    var activeId = App.store.activeProjectId();
    var body =
      '<div class="modal-note">当前为<b>本地工作空间</b>：项目保存在本机浏览器，不会跨设备自动同步。可用「导出项目包 / 导入项目包」通过 U 盘或网盘手动迁移。</div>' +
      '<div class="project-list" style="margin-top:14px">' + projects.map(function (p) {
        return '<div class="project-row' + (p.id === activeId ? ' active' : '') + '" data-id="' + esc(p.id) + '">' +
          '<div class="project-row-main"><strong>' + esc(p.name) + '</strong><small>' + new Date(p.updatedAt || Date.now()).toLocaleString('zh-CN') + '</small></div>' +
          (p.id === activeId ? '<span class="project-current">当前</span>' : '<button class="btn btn-sm" data-open="' + esc(p.id) + '">打开</button>') +
          '<button class="btn btn-sm" data-rename="' + esc(p.id) + '">改名</button>' +
          (projects.length > 1 ? '<button class="btn btn-sm btn-danger-ghost" data-remove="' + esc(p.id) + '">删除</button>' : '') +
          '</div>';
      }).join('') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">' +
      '<button class="btn btn-primary btn-sm" data-act="create">＋ 新建项目</button>' +
      '<button class="btn btn-sm" data-act="pack-export">导出项目包</button>' +
      '<button class="btn btn-sm" data-act="pack-import">导入项目包</button></div>';
    openModal({
      title: '本地项目库 · ' + projects.length + ' 套设计',
      body: body,
      confirmText: null,
      onOpen: function (modal) {
        $$('[data-open]', modal).forEach(function (b) {
          b.onclick = function () {
            if (App.store.switchProject(b.dataset.open)) {
              closeModal(); App.editor.select(null); applyCanvasView(); renderProducts(); refresh();
              toast('已切换到「' + App.store.state.projectName + '」', 'ok');
            }
          };
        });
        $$('[data-rename]', modal).forEach(function (b) {
          b.onclick = function () {
            var p = projects.filter(function (x) { return x.id === b.dataset.rename; })[0];
            canvasNameModal('重命名项目', p.name, function (v) {
              App.store.renameProject(p.id, v); refresh(); toast('已重命名', 'ok');
              setTimeout(openProjectsModal, 0);
            });
          };
        });
        $$('[data-remove]', modal).forEach(function (b) {
          b.onclick = function () {
            var p = projects.filter(function (x) { return x.id === b.dataset.remove; })[0];
            confirmModal('删除项目', '确定删除本地项目「' + esc(p.name) + '」吗？此操作不可撤销，建议先导出项目包备份。', function () {
              if (App.store.deleteProject(p.id)) {
                App.editor.select(null); applyCanvasView(); renderProducts(); refresh();
                toast('项目已删除', 'ok'); setTimeout(openProjectsModal, 0);
              }
            }, true);
          };
        });
        var act = {
          create: function () {
            canvasNameModal('新建本地项目', '未命名项目', function (v) {
              App.store.createProject(v);
              closeModal(); App.editor.select(null); applyCanvasView(); renderProducts(); refresh();
              toast('项目「' + v + '」已创建', 'ok');
            });
          },
          'pack-export': function () {
            var blob = new Blob([App.store.exportWorkspacePack()], { type: 'application/json' });
            App.exporters.download(blob, '全屋智能设计-项目包.json');
            toast('项目包已导出', 'ok');
          },
          'pack-import': function () {
            closeModal();
            $('#jsonInput').dataset.mode = 'pack';
            $('#jsonInput').click();
          }
        };
        $$('[data-act]', modal).forEach(function (b) { b.onclick = function () { act[b.dataset.act](); }; });
      }
    });
  }

  function openTemplates() {
    var chosen = null;
    openModal({
      title: '选择户型模板',
      body: '<div class="modal-note">模板会替换当前画布中的房间与点位，产品库保留。也可以选择「新建」从空白画布开始。</div>' +
        '<div class="tpl-grid" style="margin-top:14px">' + App.TEMPLATES.map(function (t) {
          return '<div class="tpl-card" data-tpl="' + t.id + '">' + miniSvg(t) + '<strong>' + esc(t.name) + '</strong><small>' + esc(t.desc) + '</small></div>';
        }).join('') + '</div>',
      confirmText: '使用模板',
      onOpen: function (modal) {
        $$('.tpl-card', modal).forEach(function (card) {
          card.onclick = function () {
            chosen = card.dataset.tpl;
            $$('.tpl-card', modal).forEach(function (c) { c.classList.toggle('selected', c === card); });
          };
        });
      },
      onConfirm: function () {
        if (!chosen) { toast('请先选择一个户型模板', 'err'); return false; }
        var tpl = App.TEMPLATES.filter(function (t) { return t.id === chosen; })[0];
        App.store.applyTemplate(tpl);
        App.editor.select(null);
        refresh();
        toast('已载入「' + tpl.name + '」模板', 'ok');
      }
    });
  }

  /* ---------- 导入导出 ---------- */
  function exportJson() {
    var blob = new Blob([App.store.exportProject()], { type: 'application/json' });
    App.exporters.download(blob, App.exporters.safeName(App.store.state.projectName) + '-项目备份.json');
    toast('项目备份已导出', 'ok');
  }
  function handleImport(file) {
    var r = new FileReader();
    r.onload = function () {
      var raw;
      try {
        var parsed = JSON.parse(String(r.result));
        if (parsed.app === 'whole-home-designer-workspace') {
          confirmModal('导入项目包', '导入项目包将替换本地项目库中的全部项目，确定继续吗？', function () {
            if (App.store.importWorkspacePack(parsed)) {
              App.editor.select(null); applyCanvasView(); renderProducts(); refresh();
              toast('已导入 ' + App.store.projects().length + ' 套项目', 'ok');
            } else toast('项目包内容无效', 'err');
          });
          return;
        }
        raw = parsed.data && parsed.app === 'whole-home-designer' ? parsed.data : parsed;
      } catch (e) { toast('JSON 文件解析失败', 'err'); return; }
      confirmModal('导入项目', '导入将覆盖当前项目的全部画布，确定继续吗？', function () {
        App.store.replace(raw);
        App.editor.select(null);
        applyCanvasView();
        $('#bomScope').value = App.store.state.bomScope;
        renderProducts(); refresh();
        toast('项目已导入 · ' + App.store.state.canvases.length + ' 张画布', 'ok');
      });
    };
    r.readAsText(file);
  }

  /* ---------- 产品清单导入：按产品类型自动匹配图形 ---------- */
  var CAT_COL_RULES = {
    type: /产品类型|品类|类别|分类|类型|大类/,
    name: /^(名称|产品名|产品名称|系列|产品系列|品名)$/,
    model: /型号|规格/,
    price: /单价|价格|售价|金额/,
    unit: /单位|计量/,
    brand: /品牌/,
    status: /销售状态|状态|在售/
  };
  var CAT_COL_NAMES = {
    type: '产品类型', name: '名称', model: '型号', price: '单价',
    unit: '单位', brand: '品牌', status: '销售状态'
  };
  function detectCatalogCols(header) {
    var cols = {};
    header.forEach(function (h, i) {
      var v = String(h == null ? '' : h).trim().replace(/\s+/g, '');
      if (!v) return;
      Object.keys(CAT_COL_RULES).forEach(function (k) {
        if (cols[k] == null && CAT_COL_RULES[k].test(v)) cols[k] = i;
      });
    });
    return cols;
  }
  function catalogRecords(rows, cols) {
    function cell(row, k) {
      return cols[k] == null ? '' : String(row[cols[k]] == null ? '' : row[cols[k]]).trim();
    }
    var out = [];
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      var name = cell(r, 'name').replace(/\s+/g, ' ').trim();
      var model = cell(r, 'model').replace(/\s+/g, ' ').trim();
      var type = cell(r, 'type').replace(/\s+/g, ' ').trim();
      var price = Number(cell(r, 'price').replace(/[¥,，\s]/g, '')) || 0;
      if (!name && !model) continue;
      if (!name) name = model.slice(0, 24);
      var art = App.matchProductArt(type, name, model, cell(r, 'unit'));
      out.push({
        name: name, model: model, type: art.category, price: price,
        brand: cell(r, 'brand'), unit: cell(r, 'unit'), status: cell(r, 'status'),
        icon: art.icon, symbol: art.symbol, shape: art.shape, length: art.length, matched: art.matched
      });
    }
    return out;
  }
  function openCatalogModal() {
    openModal({
      title: '导入产品清单 · 自动匹配图形',
      body: '<div class="modal-note">支持 <b>XLSX / CSV / TSV</b> 产品清单。读取「<b>产品类型</b>」列（无此列时按名称/型号推断），' +
        '自动为每件产品匹配图纸上的图形符号：智能开关→开关面板/插座，照明灯具→吸顶灯/筒射灯/灯带线段，窗帘系统→窗帘，传感器→传感器，中控设备→中控屏/音箱等。</div>' +
        '<div class="bp-actions"><button class="btn btn-primary" id="catPick">选择 XLSX / CSV 文件</button></div>' +
        '<div class="drop-zone" id="catDrop"><span class="dz-ico">📋</span><b>把产品清单拖到这里上传</b><br>表头建议含：产品类型、名称、型号、单价（列顺序不限）</div>' +
        '<div class="modal-note" style="margin-top:12px">单位为「米」或名称含灯带/灯条/轨道的产品会自动变成<b>线段图形</b>，可在图纸上拉出长度；「下市」产品默认跳过。</div>',
      confirmText: null,
      onOpen: function () {
        $('#catPick').onclick = function () { $('#catalogInput').click(); };
        bindDropZone($('#catDrop'), handleCatalogFile);
        $('#catDrop').onclick = function () { $('#catalogInput').click(); };
      }
    });
  }
  function handleCatalogFile(file) {
    toast('正在读取清单…');
    App.importer.readCatalog(file).then(function (res) {
      var rows = (res.rows || []).filter(function (r) {
        return r && r.some(function (v) { return String(v || '').trim(); });
      });
      if (rows.length < 2) { toast('清单为空或格式无法识别', 'err'); return; }
      var cols = detectCatalogCols(rows[0]);
      if (cols.name == null && cols.model == null) { toast('未识别到「名称 / 型号」列，请检查表头', 'err'); return; }
      var records = catalogRecords(rows, cols);
      if (!records.length) { toast('未读取到有效产品行', 'err'); return; }
      showCatalogPreview(records, cols, res.source, rows.length);
    }).catch(function (e) { toast('清单读取失败：' + (e.message || '未知错误'), 'err'); });
  }
  function showCatalogPreview(records, cols, source, totalRows) {
    var byType = {}, symbolsByType = {};
    records.forEach(function (r) {
      byType[r.type] = (byType[r.type] || 0) + 1;
      if (!symbolsByType[r.type]) symbolsByType[r.type] = {};
      symbolsByType[r.type][App.SYMBOL_NAMES[r.symbol] || '通用点位'] = 1;
    });
    var off = records.filter(function (r) { return r.status === '下市'; }).length;
    var guessed = records.filter(function (r) { return r.matched === 'guess'; }).length;
    var typeCards = Object.keys(byType).map(function (t) {
      var syms = Object.keys(symbolsByType[t] || {}).slice(0, 4).join(' / ');
      return '<div class="cat-chip"><span>' + (App.TYPE_ICONS[t] || '●') + '</span><div><b>' + esc(t) + ' × ' + byType[t] +
        '</b><small>匹配图形：' + esc(syms || '通用点位') + '</small></div></div>';
    }).join('');
    var sample = records.slice(0, 6).map(function (r) {
      return '<tr><td>' + esc(r.type) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.model.slice(0, 26)) + '</td>' +
        '<td>¥' + r.price + '</td><td>' + r.icon + ' ' + esc(App.SYMBOL_NAMES[r.symbol] || '通用') +
        (r.shape === 'line' ? ' · 线段' : '') + '</td></tr>';
    }).join('');
    var colNames = Object.keys(cols).map(function (k) { return CAT_COL_NAMES[k]; });
    var body =
      '<div class="modal-note">已读取 <b>' + esc(source) + '</b>：' + (totalRows - 1) + ' 行数据 · 有效产品 <b>' + records.length +
      '</b> 件 · 识别列：' + esc(colNames.join('、') || '名称/型号') +
      (guessed ? ' · <b>' + guessed + '</b> 件按名称推断类型' : ' · 全部按「产品类型」列匹配') + '</div>' +
      '<div class="cat-grid">' + typeCards + '</div>' +
      '<div class="cat-sample"><table class="cat-table"><thead><tr><th>产品类型</th><th>名称</th><th>型号</th><th>单价</th><th>自动匹配图形</th></tr></thead>' +
      '<tbody>' + sample + '</tbody></table></div>' +
      '<div class="cat-opts">' +
      '<label><input type="checkbox" id="catSkipOff" checked> 跳过「下市」产品（' + off + ' 件）</label>' +
      '<label>导入方式 <select id="catMode"><option value="append">追加到现有产品库（同名同型号自动去重）</option>' +
      '<option value="replace">替换产品库</option></select></label></div>';
    openModal({
      title: '清单预览 · 按产品类型匹配图形',
      body: body,
      confirmText: '导入 ' + records.length + ' 件产品',
      onConfirm: function () { importCatalog(records); }
    });
  }
  function importCatalog(records) {
    var skipOff = !$('#catSkipOff') || $('#catSkipOff').checked;
    var mode = $('#catMode') ? $('#catMode').value : 'append';
    var list = records.filter(function (r) { return !skipOff || r.status !== '下市'; });
    var existing = mode === 'append' ? App.store.state.products.slice() : [];
    var seen = {}, added = 0, lineCount = 0;
    existing.forEach(function (p) { seen[(p.name + '|' + (p.model || '')).trim()] = 1; });
    list.forEach(function (r) {
      var key = (r.name + '|' + r.model).trim();
      if (seen[key]) return;
      seen[key] = 1;
      existing.push({
        id: App.store.uid('prod'), name: r.name, model: r.model.slice(0, 60),
        category: r.type, price: r.price, icon: r.icon, symbol: r.symbol,
        shape: r.shape, length: r.length, custom: true,
        brand: r.brand, unit: r.unit, status: r.status
      });
      added++;
      if (r.shape === 'line') lineCount++;
    });
    App.store.state.products = existing;
    var cats = {};
    existing.forEach(function (p) { cats[p.category || '未分类'] = 1; });
    Object.keys(cats).forEach(function (c) { App.store.addCategory(c); });
    App.store.commit();
    renderProducts(); refresh();
    toast('已导入 ' + added + ' 件产品（' + lineCount + ' 件为线段图形），按产品类型自动匹配', 'ok');
  }

  /* ---------- 图纸底图导入 ---------- */
  function fitBlueprint(w, h) {
    // 保持比例，尽量放大铺满画布（留极小边距），并居中
    var maxW = App.CANVAS_W - 8, maxH = App.CANVAS_H - 8;
    var sc = Math.min(maxW / w, maxH / h);
    var bw = Math.round(w * sc), bh = Math.round(h * sc);
    return { x: Math.round((App.CANVAS_W - bw) / 2), y: Math.round((App.CANVAS_H - bh) / 2), w: bw, h: bh };
  }
  function applyBlueprint(url, name, w, h, opts) {
    var box = fitBlueprint(w, h);
    App.store.setBlueprint({
      data: url, name: name || '图纸',
      x: box.x, y: box.y, w: box.w, h: box.h,
      opacity: (opts && opts.opacity) || 1, visible: true
    });
    refresh();
    toast('图纸已导入并高清铺满画布', 'ok');
  }
  function openBlueprintModal() {
    openModal({
      title: '导入本地图纸',
      body: '<div class="modal-note">' +
        '支持 <b>图片</b>（PNG/JPG/WEBP/BMP，越清晰越好）、<b>PDF</b>（自动提取其中的高清图片）、' +
        '<b>SVG</b> 矢量图、<b>PPTX</b>（提取其中的图纸图片），以及<b>手绘草图</b>（自动增强成规整线稿）。' +
        '导入后图纸会高清铺满画布，可在属性面板调节透明度与位置。</div>' +
        '<div class="bp-actions">' +
        '<button class="btn btn-primary" id="bpPick">选择图片 / PDF / SVG / PPT 文件</button>' +
        '<button class="btn" id="bpDraw">手绘草图导入（自动增强）</button>' +
        '</div>' +
        '<div class="drop-zone" id="bpDrop"><span class="dz-ico">📥</span>' +
        '<b>把图纸文件拖到这里上传</b><br>支持 PNG / JPG / WEBP / BMP / PDF / SVG / PPTX<br>也可点击此框选择文件</div>' +
        '<div class="drop-zone" id="bpSketchDrop" style="padding:12px"><span class="dz-ico">✏️</span>' +
        '<b>手绘草图拖到这里（自动增强成线稿）</b></div>' +
        '<div class="bp-tip" id="bpTip">提示：可先把 CAD / PPT 里的户型图导出为图片，再导入此处作为描图底图。</div>',
      confirmText: null,
      onOpen: function () {
        $('#bpPick').onclick = function () { $('#blueprintInput').removeAttribute('data-sketch'); $('#blueprintInput').click(); };
        $('#bpDraw').onclick = function () { $('#blueprintInput').dataset.sketch = '1'; $('#blueprintInput').click(); };
        bindDropZone($('#bpDrop'), function (f) { handleBlueprintFile(f, false); });
        bindDropZone($('#bpSketchDrop'), function (f) { handleBlueprintFile(f, true); });
        $('#bpDrop').onclick = function () { $('#blueprintInput').removeAttribute('data-sketch'); $('#blueprintInput').click(); };
        $('#bpSketchDrop').onclick = function () { $('#blueprintInput').dataset.sketch = '1'; $('#blueprintInput').click(); };
      }
    });
  }
  function handleBlueprintFile(file, sketch) {
    var sketchMode = sketch === true || $('#blueprintInput').dataset.sketch === '1';
    $('#blueprintInput').removeAttribute('data-sketch');
    var rawUrl = null;
    var flow = (App.importer.isPptx(file) || App.importer.isPdf(file) || App.importer.isSvg(file))
      ? (App.importer.isPdf(file) ? App.importer.extractPdf(file)
        : App.importer.isSvg(file) ? App.importer.svgToImage(file) : App.importer.extractPptx(file)).then(function (imgs) {
          if (imgs.length === 1) return imgs[0];
          // 多张图片时让用户选择
          return new Promise(function (resolve) {
            openModal({
              title: '文件中找到 ' + imgs.length + ' 张图片',
              body: '<div class="modal-note">选择要作为图纸底图的一张（已按大小排序，通常最大的就是户型图）：</div>' +
                '<div class="ppt-pick">' + imgs.map(function (im, i) {
                  return '<div class="ppt-opt" data-i="' + i + '"><img src="' + esc(im.url) + '"><span>' + esc(im.name) + '</span></div>';
                }).join('') + '</div>',
              confirmText: null,
              onOpen: function (modal) {
                $$('.ppt-opt', modal).forEach(function (o) {
                  o.onclick = function () {
                    $$('.ppt-opt', modal).forEach(function (x) { x.classList.remove('selected'); });
                    o.classList.add('selected');
                    resolve(imgs[Number(o.dataset.i)]);
                    closeModal();
                  };
                });
              }
            });
          });
        })
      : App.importer.fileToDataURL(file).then(function (url) {
          return { url: url, name: file.name };
        });

    flow.then(function (chosen) {
      if (!chosen) return;
      closeModal();
      $('#bpTip') && ($('#bpTip').textContent = '正在处理图纸…');
      var url = chosen.url;
      var finish = function (finalUrl, mode) {
        App.importer.imageSize(finalUrl).then(function (sz) {
          if (!sz.w || !sz.h) { toast('无法读取图片尺寸', 'err'); return; }
          applyBlueprint(finalUrl, chosen.name || '图纸', sz.w, sz.h, {});
          if (mode) toast('手绘草图已增强为规整线稿', 'ok');
        });
      };
      if (sketchMode) {
        // 手绘：让用户先选增强方式，默认线稿二值化
        openModal({
          title: '手绘草图增强',
          body: '<div class="modal-note">选择增强方式：<br>· <b>线稿模式</b>：二值化处理，把手绘变成黑白规整线稿<br>· <b>清晰模式</b>：提升对比度，保留灰度层次</div>' +
            '<div class="sketch-mode"><label><input type="radio" name="skmode" value="binary" checked> 线稿模式</label>' +
            '<label><input type="radio" name="skmode" value="contrast"> 清晰模式</label></div>',
          confirmText: '增强并导入',
          onConfirm: function (modal) {
            var checked = modal.querySelector('input[name="skmode"]:checked');
            var mode = checked ? checked.value : 'binary';
            App.importer.enhanceSketch(url, mode).then(function (enhanced) { finish(enhanced, true); })
              .catch(function (e) { toast('草图增强失败：' + e.message, 'err'); });
          }
        });
      } else finish(url, null);
    }).catch(function (e) { toast('图纸导入失败：' + (e.message || '未知错误'), 'err'); });
  }
  function openBlueprintProps(bp) {
    var box = bp;
    $('#propContent').innerHTML =
      '<div class="prop-section"><h3>图纸底图</h3>' +
      '<div class="prop-head"><div class="pico">🗺️</div><div><strong>' + esc(box.name) + '</strong><small>导入的图纸底图</small></div></div>' +
      '<div class="field"><label>透明度：<span id="bpOpVal">' + Math.round(box.opacity * 100) + '%</span></label>' +
      '<input type="range" id="bpOpacity" min="10" max="100" value="' + Math.round(box.opacity * 100) + '"></div>' +
      '<div class="field-grid">' +
      '<div class="field"><label>X（画布单位）</label><input id="bpX" type="number" value="' + box.x + '"></div>' +
      '<div class="field"><label>Y（画布单位）</label><input id="bpY" type="number" value="' + box.y + '"></div>' +
      '<div class="field"><label>宽度</label><input id="bpW" type="number" value="' + box.w + '"></div>' +
      '<div class="field"><label>高度</label><input id="bpH" type="number" value="' + box.h + '"></div>' +
      '</div>' +
      '<button class="btn btn-block" id="bpFit">重新铺满画布</button>' +
      '<button class="btn btn-block" id="bpToggle">' + (box.visible ? '隐藏底图' : '显示底图') + '</button>' +
      '<button class="btn btn-block btn-danger-ghost" id="bpRemove">移除底图</button>' +
      '<div class="modal-note" style="margin-top:12px">底图仅作描图参考。在其上绘制房间、放置设备后，导出 PNG/PDF 会包含底图。</div>' +
      '</div>';
    function patch() { App.store.updateBlueprint({ opacity: num($('#bpOpacity').value, 100) / 100, x: num($('#bpX').value), y: num($('#bpY').value), w: Math.max(20, num($('#bpW').value)), h: Math.max(20, num($('#bpH').value)) }); refresh(); }
    $('#bpOpacity').oninput = function () { $('#bpOpVal').textContent = this.value + '%'; };
    $('#bpOpacity').onchange = patch;
    ['bpX', 'bpY', 'bpW', 'bpH'].forEach(function (id) { $('#' + id).onchange = patch; });
    $('#bpFit').onclick = function () {
      App.importer.imageSize(box.data).then(function (sz) {
        var f = fitBlueprint(sz.w, sz.h);
        App.store.updateBlueprint(f); refresh(); openBlueprintProps(App.store.getBlueprint()); toast('已重新铺满', 'ok');
      });
    };
    $('#bpToggle').onclick = function () { App.store.updateBlueprint({ visible: !box.visible }); refresh(); openBlueprintProps(App.store.getBlueprint()); };
    $('#bpRemove').onclick = function () {
      confirmModal('移除底图', '确定移除当前图纸底图吗？房间与设备点位不受影响。', function () {
        App.store.clearBlueprint(); refresh(); toast('底图已移除', 'ok');
      }, true);
    };
  }

  /* ---------- 分类管理 / 快捷键设置 ---------- */
  function openCategoriesModal() {
    function body() {
      return '<div class="modal-note">自定义商品分类：可新增、改名、删除。删除分类时，该分类下的产品会自动归入「未分类」，产品本身不会被删除。</div>' +
        '<div class="cat-list">' + App.store.categories().map(function (c) {
          var n = App.store.state.products.filter(function (p) { return (p.category || '未分类') === c; }).length;
          return '<div class="cat-row" data-cat="' + esc(c) + '">' +
            '<input value="' + esc(c) + '" maxlength="12" title="改名后按回车或点「改」">' +
            '<span style="color:var(--muted);font-size:11px;white-space:nowrap">' + n + ' 件</span>' +
            '<button class="btn btn-sm" data-op="rename">改</button>' +
            '<button class="btn btn-sm btn-danger-ghost" data-op="del">删</button></div>';
        }).join('') + '</div>' +
        '<div class="cat-add"><input id="catNew" maxlength="12" placeholder="新分类名称"><button class="btn btn-primary" id="catAdd">＋ 添加</button></div>';
    }
    function bind() {
      $$('#modalRoot .cat-row').forEach(function (row) {
        var old = row.dataset.cat, inp = row.querySelector('input');
        var rename = function () {
          var v = inp.value.trim();
          if (!v || v === old) return;
          if (App.store.renameCategory(old, v)) {
            renderProducts(); refresh(); openCategoriesModal(); toast('分类已改名', 'ok');
          } else toast('名称无效或已存在', 'err');
        };
        inp.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); rename(); } };
        row.querySelector('[data-op="rename"]').onclick = rename;
        row.querySelector('[data-op="del"]').onclick = function () {
          confirmModal('删除分类', '确定删除分类「' + esc(old) + '」吗？其中的产品会归入「未分类」。', function () {
            if (App.store.removeCategory(old)) {
              if (category === old) category = '全部';
              renderProducts(); refresh(); openCategoriesModal(); toast('分类已删除', 'ok');
            } else toast('至少保留一个分类', 'err');
          }, true);
        };
      });
      $('#catAdd').onclick = function () {
        var v = $('#catNew').value.trim();
        if (!v) { toast('请输入分类名称', 'err'); return; }
        if (App.store.addCategory(v)) { renderProducts(); refresh(); openCategoriesModal(); toast('分类已添加', 'ok'); }
        else toast('分类已存在或名称无效', 'err');
      };
      $('#catNew').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('#catAdd').click(); } };
    }
    openModal({ title: '管理商品分类', body: body(), confirmText: null, onOpen: bind });
  }
  function openHotkeyModal() {
    var h = App.store.hotkeys();
    var names = {
      select: '选择移动', device: '放设备', delete: '删除', room: '画房间',
      wall: '画墙体', door: '画门', window: '画窗户', glass: '画玻璃门',
      railing: '防护栏', yard: '无墙区'
    };
    var body = '<div class="modal-note">设置十个工具的快捷键（单个字母或数字）。默认：选择 <b>Z</b>、设备 <b>X</b>、删除 <b>C</b>、房间 <b>V</b>、墙体 <b>B</b>、门 <b>G</b>、窗户 <b>N</b>、玻璃门 <b>T</b>、防护栏 <b>R</b>、无墙区 <b>Y</b>。设置立即生效并随项目保存。</div>' +
      '<div class="hk-grid">' + Object.keys(names).map(function (k) {
        return '<div><label>' + names[k] + '</label><input data-hk="' + k + '" maxlength="1" value="' + esc(h[k]) + '"></div>';
      }).join('') + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:16px"><button class="btn" id="hkReset">恢复默认</button>' +
      '<button class="btn btn-primary" id="hkSave">保存设置</button></div>';
    openModal({
      title: '自定义快捷键', body: body, confirmText: null,
      onOpen: function (modal) {
        function save() {
          var out = {}, seen = {}, bad = false;
          $$('[data-hk]', modal).forEach(function (i) {
            var v = i.value.trim().toLowerCase();
            if (!/^[a-z0-9]$/.test(v) || seen[v]) bad = true;
            seen[v] = 1; out[i.dataset.hk] = v;
          });
          if (bad) { toast('请使用互不重复的单个字母或数字', 'err'); return; }
          App.store.setHotkeys(out);
          renderHotkeyLabels(); refresh();
          closeModal(); toast('快捷键已更新', 'ok');
        }
        $('#hkSave').onclick = save;
        $('#hkReset').onclick = function () {
          App.store.setHotkeys(App.store.defaultHotkeys());
          renderHotkeyLabels(); refresh(); closeModal(); toast('已恢复默认快捷键', 'ok');
        };
      }
    });
  }

  /* ---------- 侧栏缩进 + 悬浮设备选择器 ---------- */
  var collapsed = { left: false, right: false };
  function toggleSide(side, force) {
    collapsed[side] = typeof force === 'boolean' ? force : !collapsed[side];
    var el = side === 'left' ? $('#sideLeft') : $('#sideRight');
    el.classList.toggle('collapsed', collapsed[side]);
    var ws = $('.workspace');
    ws.classList.toggle('lc', collapsed.left);
    ws.classList.toggle('rc', collapsed.right);
    updateFloatPicker();
    if (App.iso3d && App.iso3d.isActive()) App.iso3d.render();
  }
  function renderFloatList() {
    var kw = ($('#fpSearch').value || '').trim().toLowerCase();
    var list = App.store.state.products.filter(function (p) {
      return !kw || (p.name + ' ' + (p.model || '') + ' ' + (p.category || '')).toLowerCase().indexOf(kw) >= 0;
    });
    var pending = App.editor.getPending();
    $('#fpList').innerHTML = list.length ? list.map(function (p) {
      var ico = p.image ? '<img src="' + esc(p.image) + '">' : esc(p.icon || '●');
      return '<div class="fp-item' + (pending === p.id ? ' active' : '') + '" data-pid="' + esc(p.id) + '">' +
        '<span class="fi">' + ico + '</span><span>' + esc(p.name) + '</span><small>¥' + num(p.price).toFixed(0) + '</small></div>';
    }).join('') : '<div class="fp-empty">没有匹配的产品</div>';
    $$('#fpList .fp-item').forEach(function (it) {
      it.onclick = function () {
        App.editor.setPending(it.dataset.pid);
        renderFloatList();
        toast('已选择「' + App.store.productById(it.dataset.pid).name + '」，点击画布放置');
      };
    });
  }
  function updateFloatPicker() {
    var fp = $('#floatPicker');
    if (!fp) return;
    var show = collapsed.left && App.editor.getTool() === 'device';
    fp.hidden = !show;
    if (show) { fp.classList.remove('min'); renderFloatList(); }
  }
  function bindFloatPicker() {
    var fp = $('#floatPicker'), head = $('#fpHead');
    $('#fpMin').onclick = function (e) { e.stopPropagation(); fp.classList.toggle('min'); };
    head.ondblclick = function () { fp.classList.remove('min'); };
    $('#fpSearch').addEventListener('input', renderFloatList);
    // 悬浮窗可拖动到不遮挡画布的位置
    var pd = null;
    head.addEventListener('pointerdown', function (e) {
      if (e.target.closest('#fpMin')) return;
      pd = { sx: e.clientX, sy: e.clientY, ox: fp.offsetLeft, oy: fp.offsetTop };
      try { head.setPointerCapture(e.pointerId); } catch (err) { }
      e.preventDefault();
    });
    head.addEventListener('pointermove', function (e) {
      if (!pd) return;
      var stage = $('.stage').getBoundingClientRect();
      fp.style.left = Math.max(0, Math.min(stage.width - fp.offsetWidth, pd.ox + e.clientX - pd.sx)) + 'px';
      fp.style.top = Math.max(88, Math.min(stage.height - 60, pd.oy + e.clientY - pd.sy)) + 'px';
    });
    window.addEventListener('pointerup', function () { pd = null; });
  }

  /* ---------- 图纸方向 & 3D 墙体 ---------- */
  var ORIENT = ['北', '东', '南', '西'];
  var DIR8 = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  // 画布四边方位标识：给定「画布上边」对应的方位角，四边按 上/右/下/左 = +0/+90/+180/+270 排布。
  // 北字高亮，让当前正北方向一眼可辨。2D 由图纸朝向驱动、3D 由视角偏航角驱动。
  function updateEdgeCompass(upDeg) {
    var up = ((Math.round(upDeg / 45) % 8) + 8) % 8;
    var slots = { top: up, right: (up + 2) % 8, bottom: (up + 4) % 8, left: (up + 6) % 8 };
    Object.keys(slots).forEach(function (k) {
      var el = document.querySelector('#edgeCompass [data-edge="' + k + '"]');
      if (!el) return;
      el.textContent = DIR8[slots[k]];
      el.classList.toggle('ec-n', slots[k] === 0);
    });
  }
  function updateOrientationLabels(o) {
    var deg = o * 90;
    $('#dirName').textContent = ORIENT[o];
    $('#dirNeedle').style.transform = 'rotate(' + deg + 'deg)';
    var dial = $('#compassDial');
    if (dial) dial.setAttribute('transform', 'rotate(' + deg + ' 36 36)');
    $('#compassLabel').textContent = '朝向 ' + ORIENT[o];
    if ($('#statOrient')) $('#statOrient').textContent = ORIENT[o];
    // 2D 图纸：画布上边 = 当前朝向方位
    updateEdgeCompass(deg);
  }
  function applyOrientationUI() {
    var o = App.store.orientation();
    updateOrientationLabels(o);
    if (App.iso3d) App.iso3d.setOrientation(o);
    syncView3dAngle();
  }
  // 视角已改为「画布上按住左右拖动」直接旋转，底部滑块已移除。
  // 这里把当前偏航角同步到 3D 画布左下角的水平方位陀螺仪：刻度环反向转、中心文字给出方位。
  function syncView3dAngle() {
    if (!App.iso3d || !App.iso3d.getYaw) return;
    var deg = ((Math.round(App.iso3d.getYaw()) % 360) + 360) % 360;
    var dial = document.getElementById('gyroDial');
    if (dial) dial.setAttribute('transform', 'rotate(' + (-deg) + ' 50 50)');
    var lab = document.getElementById('gyroDir');
    if (lab) lab.textContent = DIR8[Math.round(deg / 45) % 8] + ' ' + deg + '°';
    // 3D 画布四边：上边对齐当前观察方位（与陀螺仪一致），随视角拖动实时转动
    updateEdgeCompass(deg);
  }
  function wallsFromRooms() {
    var n = App.store.generateWallsFromRooms();
    if (!n) { toast('请先在 2D 图纸中绘制房间', 'err'); return; }
    refresh();
    toast('已生成 ' + n + ' 段墙线，切到「3D 场景」即可看到立体墙体', 'ok');
  }
  function wallsFromBlueprint() {
    var bp = App.store.getBlueprint();
    if (!bp || !bp.data) { toast('请先通过「导入图纸」载入户型底图', 'err'); return; }
    toast('正在识别图纸中的墙线并吸附小缝隙…');
    App.importer.detectWallLines(bp.data).then(function (res) {
      if (!res.lines.length) { toast('未识别到横竖墙线，请改用「从房间边界生成墙体」', 'err'); return; }
      var sx = (bp.w / S) / res.w, sy = (bp.h / S) / res.h;
      var ox = bp.x / S, oy = bp.y / S;
      var raw = res.lines.map(function (l) {
        return {
          x1: +(ox + l.x1 * sx).toFixed(3), y1: +(oy + l.y1 * sy).toFixed(3),
          x2: +(ox + l.x2 * sx).toFixed(3), y2: +(oy + l.y2 * sy).toFixed(3)
        };
      });
      // 识别结果默认吸附：几厘米的小缝隙、紧贴的平行墙、T 形接头都对齐到旁边墙体，
      // 3D 里不会再出现细长条缝；手绘墙不受影响。
      var list = App.importer.snapWalls(raw);
      var n = App.store.setWalls(list);
      refresh();
      var merged = raw.length - list.length;
      toast('已识别 ' + n + ' 段墙线' + (merged > 0 ? '，吸附合并 ' + merged + ' 处小缝隙' : '') + '，切到「3D 场景」查看立体墙体', 'ok');
    }).catch(function (err) { toast('墙线识别失败：' + err.message, 'err'); });
  }

  /* ---------- 工具按钮长按拖拽排序 ----------
   * 绘图工具里的全部工具卡都可「按住 260ms 后拖动」换位；拖动时插入占位块，
   * 其余图标随 CSS grid 自动补位；松手后顺序写入 localStorage（与项目数据分开保存）。 */
  var TOOL_ORDER_KEY = 'whole-home-design:toolOrder:v1';
  var sortState = null, suppressToolClick = false;
  function toolCards() { return $$('#toolGrid .tool-card'); }
  function readToolOrder() {
    try {
      var a = JSON.parse(localStorage.getItem(TOOL_ORDER_KEY) || 'null');
      return Array.isArray(a) ? a : null;
    } catch (e) { return null; }
  }
  function saveToolOrder() {
    try {
      localStorage.setItem(TOOL_ORDER_KEY, JSON.stringify(toolCards().map(function (b) { return b.dataset.tool; })));
    } catch (e) { /* 隐私模式下忽略 */ }
  }
  function applyToolOrder() {
    var grid = $('#toolGrid'), saved = readToolOrder();
    if (!grid || !saved) return;
    var cards = toolCards(), map = {}, seen = {};
    cards.forEach(function (c) { map[c.dataset.tool] = c; });
    saved.forEach(function (id) {
      if (map[id] && !seen[id]) { grid.appendChild(map[id]); seen[id] = 1; }
    });
    // 新增或未知的工具按默认顺序补在末尾，保证不丢图标
    cards.forEach(function (c) { if (!seen[c.dataset.tool]) grid.appendChild(c); });
  }
  function moveToolGhost(s, x, y) {
    s.card.style.left = (x - s.offX) + 'px';
    s.card.style.top = (y - s.offY) + 'px';
  }
  function endToolSort() {
    var s = sortState;
    if (!s) return;
    clearTimeout(s.timer);
    if (s.active) {
      document.body.classList.remove('tool-sorting');
      s.card.classList.remove('tool-ghost');
      s.card.style.width = s.card.style.height = s.card.style.left = s.card.style.top = '';
      if (s.placeholder && s.placeholder.parentNode) s.placeholder.parentNode.insertBefore(s.card, s.placeholder);
      if (s.placeholder && s.placeholder.parentNode) s.placeholder.parentNode.removeChild(s.placeholder);
      saveToolOrder();
      // 抑制拖拽结束时紧随其后的 click，避免误切换工具
      suppressToolClick = true;
      setTimeout(function () { suppressToolClick = false; }, 0);
      toast('工具顺序已保存', 'ok');
    }
    sortState = null;
  }
  function initToolSort() {
    var grid = $('#toolGrid');
    if (!grid) return;
    grid.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      var card = e.target.closest('.tool-card');
      if (!card) return;
      // 新的一次按下即清除「抑制 click」标记，避免影响之后正常的工具点击
      suppressToolClick = false;
      var start = { x: e.clientX, y: e.clientY };
      sortState = { card: card, start: start, timer: 0, active: false, placeholder: null };
      sortState.timer = setTimeout(function () {
        var s = sortState;
        if (!s || s.card !== card || s.active) return;
        s.active = true;
        document.body.classList.add('tool-sorting');
        var rect = card.getBoundingClientRect();
        s.offX = start.x - rect.left; s.offY = start.y - rect.top;
        s.w = card.offsetWidth; s.h = card.offsetHeight;
        var ph = document.createElement('div');
        ph.className = 'tool-placeholder';
        ph.style.height = s.h + 'px';
        card.parentNode.insertBefore(ph, card);
        s.placeholder = ph;
        card.classList.add('tool-ghost');
        card.style.width = s.w + 'px'; card.style.height = s.h + 'px';
        moveToolGhost(s, start.x, start.y);
        try { card.setPointerCapture(e.pointerId); } catch (err) { }
        toast('拖到目标位置后松手，其余工具自动补位', 'ok');
      }, 260);
    });
    grid.addEventListener('pointermove', function (e) {
      var s = sortState;
      if (!s) return;
      if (!s.active) {
        // 长按未生效就大幅移动 = 普通点击/误触，取消拖拽
        if (Math.abs(e.clientX - s.start.x) + Math.abs(e.clientY - s.start.y) > 6) endToolSort();
        return;
      }
      moveToolGhost(s, e.clientX, e.clientY);
      var target = document.elementFromPoint(e.clientX, e.clientY);
      var over = target && target.closest ? target.closest('.tool-card') : null;
      if (!over || over === s.card || !s.placeholder) return;
      var r = over.getBoundingClientRect();
      // 指针落在卡片左半或上半 → 插到它前面；右下半 → 插到它后面
      var before = (e.clientX < r.left + r.width / 2) || (e.clientY < r.top + r.height / 2);
      if (before) {
        if (over.previousSibling !== s.placeholder) grid.insertBefore(s.placeholder, over);
      } else {
        if (over.nextSibling !== s.placeholder) grid.insertBefore(s.placeholder, over.nextSibling);
      }
    });
    window.addEventListener('pointerup', endToolSort);
    window.addEventListener('pointercancel', endToolSort);
  }

  /* ---------- 事件绑定 ---------- */
  function bindActions() {
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var a = btn.dataset.action;
      if (a === 'projects') openProjectsModal();
      else if (a === 'new') confirmModal('新建项目', '将清空当前房间与点位（产品库保留），确定继续吗？', function () {
        App.store.reset(); App.editor.select(null); renderProducts(); refresh(); toast('已新建空白项目', 'ok');
      });
      else if (a === 'templates') openTemplates();
      else if (a === 'import-catalog') openCatalogModal();
      else if (a === 'import-blueprint') openBlueprintModal();
      else if (a === 'export-xlsx') {
        var sc = App.store.state.bomScope;
        App.exporters.exportXlsx(App.store.state, App.store.buildBom(sc));
        toast('Excel 清单已导出（' + (sc === 'all' ? '全部画布' : '当前画布') + '）', 'ok');
      }
      else if (a === 'export-png') App.exporters.exportPng(plan, App.store.state.projectName, function (ok) {
        toast(ok ? '图纸 PNG 已导出' : '图纸导出失败，请重试', ok ? 'ok' : 'err');
      });
      else if (a === 'export-pdf') App.exporters.exportPdf(plan, App.store.state, App.store.buildBom(App.store.state.bomScope), function (ok) {
        toast(ok ? 'PDF 方案已导出' : 'PDF 导出失败，请重试', ok ? 'ok' : 'err');
      });
      else if (a === 'add-product') openProductModal(null);
      else if (a === 'categories') openCategoriesModal();
      else if (a === 'hotkeys') openHotkeyModal();
      else if (a === 'orientation') {
        var o = App.store.setOrientation(App.store.orientation() + 1);
        // 房屋朝向一并跟着转：默认 o=0 时 facing=180（坐北朝南），每转 90° 太阳进光方向同步转 90°，
        // 让太阳光角度随「房屋角度」实时变动，而不是只转视角/罗盘。
        if (App.iso3d && App.iso3d.setScene) App.iso3d.setScene('facing', (o * 90 + 180) % 360);
        applyOrientationUI(); refresh(); syncScenePanel();
        toast('图纸与房屋朝向已调整为「' + ORIENT[o] + '」，罗盘、3D 视角与太阳进光同步', 'ok');
      }
      else if (a === 'walls-draw') {
        App.editor.setTool('wall');
        setView('2d');
        toast('手绘墙线：在图纸上按住拖出红色直线，松手即成为墙段，可连续绘制', 'ok');
      }
      else if (a === 'doors-draw') {
        App.editor.setTool('door');
        setView('2d');
        toast('画门：在红色墙线上拖出蓝色直线，3D 场景只会在该位置开门，可连续绘制', 'ok');
      }
      else if (a === 'windows-draw') {
        App.editor.setTool('window');
        setView('2d');
        toast('画窗户：在红色墙线上拖出青绿色直线，3D 场景生成带窗台与玻璃的半高窗，可连续绘制', 'ok');
      }
      else if (a === 'glass-draw') {
        App.editor.setTool('glass');
        setView('2d');
        toast('画玻璃门：在红色墙线上拖出紫色直线，3D 场景生成落地玻璃推拉门，可连续绘制', 'ok');
      }
      else if (a === 'railings-draw') {
        App.editor.setTool('railing');
        setView('2d');
        toast('画防护栏：在画布上拖出橙色直线，3D 场景生成带立柱的栏杆，可连续绘制', 'ok');
      }
      else if (a === 'yards-draw') {
        App.editor.setTool('yard');
        setView('2d');
        toast('画无墙区：在画布上拖出矩形，标记院子/庭院，3D 场景只铺草坪不生成墙', 'ok');
      }
      else if (a === 'walls-rooms') wallsFromRooms();
      else if (a === 'walls-blueprint') wallsFromBlueprint();
      else if (a === 'walls-clear') { App.store.clearWalls(); refresh(); toast('墙体已清除', 'ok'); }
      else if (a === 'doors-clear') {
        App.store.clearOpenings();
        refresh(); toast('门 / 窗 / 玻璃门已清除', 'ok');
      }
      else if (a === 'railings-clear') { App.store.clearSegments('railing'); refresh(); toast('防护栏已清除', 'ok'); }
      else if (a === 'yards-clear') { App.store.clearYards(); refresh(); toast('院子 / 无墙区已清除', 'ok'); }
      else if (a === 'undo') { if (App.store.undo()) { App.editor.select(null); renderProducts(); refresh(); toast('已撤销'); } }
      else if (a === 'redo') { if (App.store.redo()) { App.editor.select(null); renderProducts(); refresh(); toast('已重做'); } }
      else if (a === 'clear') confirmModal('清空画布', '将删除所有房间与设备点位，此操作可通过「撤销」恢复。确定继续吗？', function () {
        App.store.clear(); App.editor.select(null); refresh(); toast('画布已清空', 'ok');
      }, true);
      else if (a === 'zoom-in') App.editor.setZoom(App.editor.getZoom() + 0.1);
      else if (a === 'zoom-out') App.editor.setZoom(App.editor.getZoom() - 0.1);
      else if (a === 'fit') App.editor.resetView();
      else if (a === '3d-rot-left') App.iso3d.rotate(-1);
      else if (a === '3d-rot-right') App.iso3d.rotate(1);
      else if (a === '3d-zoom-in') $('#zoom3dLabel').textContent = Math.round(App.iso3d.zoomBy(0.15) * 100) + '%';
      else if (a === '3d-zoom-out') $('#zoom3dLabel').textContent = Math.round(App.iso3d.zoomBy(-0.15) * 100) + '%';
      else if (a === '3d-reset') { App.iso3d.resetView(); $('#zoom3dLabel').textContent = '100%'; syncView3dAngle(); }
      else if (a === '3d-expand') setView3dLarge(!large3d);
      else if (a === '3d-labels') {
        var on = App.iso3d.toggleLabels();
        $('#label3dBtn').style.color = on ? 'var(--primary)' : 'var(--muted)';
      }
      else if (a === '3d-wall-mode') {
        var m = App.iso3d.setWallMode(App.iso3d.getWallMode() === 'solid' ? 'cutaway' : 'solid');
        $('#wallModeBtn').textContent = m === 'solid' ? '▣ 全高墙' : '▤ 剖切墙';
        toast(m === 'solid' ? '图纸墙线已全部立成整面墙（近墙透视）' : '已切换为近墙剖切视图', 'ok');
      }
    });
    // 2D / 3D 视图切换
    $('#viewSwitch').addEventListener('click', function (e) {
      var b = e.target.closest('[data-view]');
      if (!b) return;
      setView(b.dataset.view);
    });
    $('#toolGrid').addEventListener('click', function (e) {
      if (suppressToolClick) { e.preventDefault(); e.stopPropagation(); return; }
      var b = e.target.closest('[data-tool]');
      if (b) App.editor.setTool(b.dataset.tool);
    });
    initToolSort();
    document.addEventListener('click', function (e) {
      var c = e.target.closest('[data-collapse]');
      if (c) { toggleSide(c.dataset.collapse); return; }
      var x = e.target.closest('[data-expand]');
      if (x) toggleSide(x.dataset.expand, false);
    });
    $('#projectName').addEventListener('change', function () {
      App.store.state.projectName = $('#projectName').value.trim() || '未命名项目';
      App.store.save(); updateStats(); toast('项目名称已更新', 'ok');
    });
    $('#productSearch').addEventListener('input', renderProducts);
    $('#jsonInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) handleImport(e.target.files[0]);
      e.target.value = '';
    });
    $('#blueprintInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) handleBlueprintFile(e.target.files[0]);
      e.target.value = '';
    });
    $('#catalogInput').addEventListener('change', function (e) {
      if (e.target.files && e.target.files[0]) handleCatalogFile(e.target.files[0]);
      e.target.value = '';
    });
    $('#gridToggle').addEventListener('change', function () {
      var on = $('#gridToggle').checked;
      $('#gridRect').style.display = on ? '' : 'none';
      App.store.setCanvasView({ zoom: App.editor.getZoom(), grid: on });
    });
    $('#bomScope').addEventListener('change', function () {
      App.store.setBomScope($('#bomScope').value);
      refresh();
    });
    if ($('#feeRate')) $('#feeRate').addEventListener('change', function () {
      var v = Math.max(0, Math.min(100, num($('#feeRate').value, 25)));
      App.store.setServiceFee({ rate: v });
      refresh();
      toast('服务点位已设为 ' + v + '，服务费 = 产品小计 × ' + v + ' ÷ 100', 'ok');
    });
    // 视角改由画布按住左右拖动；开阔度已移入右侧面板（见 bindScenePanel / syncScenePanel）。
    // 滚轮：选中设备时调整该产品显示尺寸；否则 2D 以光标为锚点缩放、3D 缩放场景
    $('#canvasScroll').addEventListener('wheel', function (e) {
      // 右侧「实时场景」面板内滚轮交给面板自身 overflow-y 滚动，不能拦截（否则面板无法上下滑动）
      if (e.target.closest && e.target.closest('#scenePanel')) return;
      e.preventDefault();
      var sel = App.editor.getSelection();
      if (sel && sel.type === 'device') {
        var k = App.editor.scaleSelected(e.deltaY < 0 ? 0.1 : -0.1);
        if (k != null) $('#statusHint').textContent = '产品显示尺寸 ' + Math.round(k * 100) + '%（滚轮调整，取消选中后滚轮缩放画布）';
        return;
      }
      if (App.iso3d && App.iso3d.isActive()) {
        var z = App.iso3d.zoomBy(e.deltaY < 0 ? 0.08 : -0.08);
        $('#zoom3dLabel').textContent = Math.round(z * 100) + '%';
      } else {
        App.editor.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.1 : 1 / 1.1);
      }
    }, { passive: false });
  }
  function bindCanvasDrop() {
    plan.addEventListener('dragover', function (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    plan.addEventListener('drop', function (e) {
      e.preventDefault();
      var id = e.dataTransfer.getData('text/plain');
      if (!id || !App.store.productById(id)) return;
      // 与点击放置使用同一套换算，避免 CSS 平移/缩放后坐标偏移
      var p = App.editor.clientToSvg(e.clientX, e.clientY);
      App.editor.addDevice(id, +(p.x / S).toFixed(3), +(p.y / S).toFixed(3));
      toast('已放置「' + App.store.productById(id).name + '」', 'ok');
    });
  }
  function bindKeys() {
    document.addEventListener('keydown', function (e) {
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (modalRoot.children.length && e.key !== 'Escape') return;
      if (e.key === 'Escape') { closeModal(); App.editor.cancelDrag(); App.editor.clearPending(); App.editor.select(null); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) App.store.redo(); else App.store.undo();
        renderProducts(); refresh(); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault(); App.store.redo(); renderProducts(); refresh(); return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); App.editor.deleteSelected(); return; }
      var k = e.key.toLowerCase();
      var hk = App.store.hotkeys();
      if (k === hk.select) App.editor.setTool('select');
      else if (k === hk.device) App.editor.setTool('device');
      else if (k === hk.delete) App.editor.setTool('delete');
      else if (k === hk.room) App.editor.setTool('room');
      else if (k === hk.wall) App.editor.setTool('wall');
      else if (k === hk.door) App.editor.setTool('door');
      else if (k === hk.window) App.editor.setTool('window');
      else if (k === hk.glass) App.editor.setTool('glass');
      else if (k === hk.railing) App.editor.setTool('railing');
      else if (k === hk.yard) App.editor.setTool('yard');
      else if (k === '+' || k === '=') App.editor.setZoom(App.editor.getZoom() + 0.1);
      else if (k === '-') App.editor.setZoom(App.editor.getZoom() - 0.1);
    });
  }

  /* ---------- 3D 右侧实时场景操控面板 / 写实透视图灯箱 ---------- */
  var RENDER_SHOTS = [
    { src: 'assets/interior-living.png', cap: '客厅 · 午后斜射光｜照片级写实室内透视图' },
    { src: 'assets/interior-bedroom.png', cap: '主卧 · 清晨进光｜照片级写实室内透视图' },
    { src: 'assets/interior-dining.png', cap: '餐厅 · 黄昏暖光｜照片级写实室内透视图' }
  ];
  var shotIndex = 0;
  function fmtHour(v) {
    var h = Math.floor(v), m = Math.round((v - h) * 60);
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  function sunTip(v) {
    if (v < 6.5) return '日出 · 低角度暖光刚照进窗';
    if (v < 10) return '清晨 · 东侧进光，光影较长';
    if (v < 14) return '正午前后 · 天顶光，光影最短';
    if (v < 16.5) return '午后 · 光影斜射进室内';
    if (v < 18.5) return '黄昏 · 西侧暖光拉出长影';
    return '夜晚 · 太阳落山，室内以环境光为主';
  }
  var FACE_NAMES = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  function faceName(v) { return FACE_NAMES[Math.round((((+v || 0) % 360 + 360) % 360) / 45) % 8]; }
  function facingTip(v) {
    var d = faceName(v);
    return '朝' + d + ' · 正午光从' + d + '面射入' + (v >= 135 && v <= 225 ? '（坐北朝南）' : '');
  }
  function syncScenePanel() {
    if (!App.iso3d || !App.iso3d.getScene) return;
    var c = App.iso3d.getScene();
    $$('#scenePanel [data-opt]').forEach(function (el) {
      var opt = el.dataset.opt, v = opt === 'openness' ? App.iso3d.getOpenness() : c[opt];
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    });
    $$('#scenePanel [data-val]').forEach(function (el) {
      var k = el.dataset.val, v = k === 'openness' ? App.iso3d.getOpenness() : c[k];
      if (k === 'sunHour') el.textContent = fmtHour(v);
      else if (k === 'wallHeight') el.textContent = (+v).toFixed(2) + ' M';
      else if (k === 'facing') el.textContent = faceName(v) + ' ' + Math.round(v) + '°';
      else el.textContent = Math.round(v) + (k === 'doorOpen' ? '°' : '%');
    });
    var tip = $('#sunHourTip'); if (tip) tip.textContent = sunTip(c.sunHour);
    var ftip = $('#facingTip'); if (ftip) ftip.textContent = facingTip(c.facing);
    $$('#frameSeg [data-frame]').forEach(function (b) { b.classList.toggle('active', b.dataset.frame === c.frameStyle); });
    var e = App.iso3d.getElevation();
    $$('#elevSeg [data-elev]').forEach(function (b) {
      b.classList.toggle('active', Math.abs(+b.dataset.elev - e) < 1.5);
    });
  }
  function showShot(i) {
    shotIndex = (i + RENDER_SHOTS.length) % RENDER_SHOTS.length;
    var s = RENDER_SHOTS[shotIndex];
    $('#rlImg').src = s.src;
    $('#rlCap').textContent = s.cap + '（' + (shotIndex + 1) + '/' + RENDER_SHOTS.length + '）';
    $('#renderLightbox').hidden = false;
  }
  function closeShot() { $('#renderLightbox').hidden = true; }
  function bindScenePanel() {
    $$('#scenePanel [data-opt]').forEach(function (el) {
      var evt = (el.type === 'checkbox' || el.tagName === 'SELECT') ? 'change' : 'input';
      el.addEventListener(evt, function () {
        var v = el.type === 'checkbox' ? el.checked : (el.type === 'range' ? Number(el.value) : el.value);
        if (el.dataset.opt === 'openness') App.iso3d.setOpenness(v);
        else App.iso3d.setScene(el.dataset.opt, v);
        syncScenePanel();
      });
      // 面板内滚轮只滚面板，不触发画布缩放
      el.addEventListener('wheel', function (e) { e.stopPropagation(); }, { passive: true });
    });
    // 开阔度双击复位到 70%
    var openSlider = $('#open3dSlider');
    if (openSlider) openSlider.addEventListener('dblclick', function () {
      App.iso3d.setOpenness(70); syncScenePanel(); toast('空间开阔度已复位为 70%', 'ok');
    });
    $$('#frameSeg [data-frame]').forEach(function (b) {
      b.addEventListener('click', function () { App.iso3d.setScene('frameStyle', b.dataset.frame); syncScenePanel(); });
    });
    $$('#elevSeg [data-elev]').forEach(function (b) {
      b.addEventListener('click', function () {
        App.iso3d.setElevation(+b.dataset.elev);
        syncScenePanel();
        toast('已切到「' + b.textContent + '」视角（俯仰 ' + b.dataset.elev + '°）', 'ok');
      });
    });
    $('#scenePanel').addEventListener('click', function (e) {
      var a = e.target.closest('[data-scene-action]');
      if (!a) return;
      if (a.dataset.sceneAction === 'intro') { App.iso3d.playIntro(); toast('正在播放入场动画：平视旋转一圈 → 立体视角', 'ok'); }
      else if (a.dataset.sceneAction === 'reset') { App.iso3d.resetScene(); syncScenePanel(); toast('场景参数已恢复默认', 'ok'); }
    });
    var fold = $('#sceneFold'), open = $('#scenePanelOpen'), panel = $('#scenePanel');
    fold.addEventListener('click', function () {
      var on = !panel.classList.contains('folded');
      panel.classList.toggle('folded', on);
      fold.textContent = on ? '+' : '−'; fold.title = on ? '展开面板' : '收起面板';
      open.hidden = !on;
    });
    open.addEventListener('click', function () {
      panel.classList.remove('folded'); open.hidden = true;
      fold.textContent = '−'; fold.title = '收起面板';
    });
    $$('#renderGallery [data-shot]').forEach(function (b) {
      b.addEventListener('click', function () { showShot(+b.dataset.shot); });
    });
    $('#rlClose').addEventListener('click', closeShot);
    $('#rlPrev').addEventListener('click', function () { showShot(shotIndex - 1); });
    $('#rlNext').addEventListener('click', function () { showShot(shotIndex + 1); });
    $('#renderLightbox').addEventListener('click', function (e) { if (e.target.id === 'renderLightbox') closeShot(); });
    document.addEventListener('keydown', function (e) {
      if ($('#renderLightbox').hidden) return;
      if (e.key === 'Escape') closeShot();
      else if (e.key === 'ArrowLeft') showShot(shotIndex - 1);
      else if (e.key === 'ArrowRight') showShot(shotIndex + 1);
    });
    syncScenePanel();
  }

  App.ui = {
    init: function () {
      plan = document.getElementById('plan');
      toastRoot = document.getElementById('toastRoot');
      modalRoot = document.getElementById('modalRoot');
      applyToolOrder();
      bindTabs(); bindActions(); bindCanvasDrop(); bindKeys(); bindFloatPicker(); bindScenePanel();
      renderHotkeyLabels();
      App.iso3d.init($('#plan3d'));
      // 窗口尺寸变化时，放大视图下的 3D 画布跟着铺满工作区
      window.addEventListener('resize', function () {
        if (large3d && currentView === '3d') fit3dCanvas();
      });
      applyOrientationUI();
      App.store.listen(function (msg) {
        var el = $('#saveState');
        el.textContent = msg;
        el.classList.toggle('saving', msg !== '已自动保存');
      });
      $('#bomScope').value = App.store.state.bomScope;
      applyCanvasView();
      renderProducts(); refresh();
    },
    refresh: refresh,
    toast: toast,
    openTab: openTab,
    toolChanged: function (t) {
      $('#toolTip').textContent = App.TOOL_TIPS[t] || '';
      $$('#productList .product-card').forEach(function (c) {
        c.classList.toggle('pending', c.dataset.id === App.editor.getPending());
      });
      updateFloatPicker();
      if (t === 'device' && !App.editor.getPending()) $('#statusHint').textContent = '点击产品库（或悬浮选择窗）中的产品后再放置点位';
      else $('#statusHint').textContent = App.TOOL_TIPS[t] || '就绪 · 粗格 = 1 米';
    },
    selectionChanged: function (sel) {
      // 切换选中对象必须重绘属性面板，否则「添加引线」等按钮仍绑定在上一个设备上
      renderProps();
      if (App.iso3d && App.iso3d.isActive()) App.iso3d.render();
      var st = App.store.active();
      if (!sel) { $('#stageSub').textContent = '未选择对象'; return; }
      var arr = sel.type === 'room' ? st.rooms : st.devices;
      var obj = arr.filter(function (o) { return o.id === sel.id; })[0];
      if (!obj) return;
      var name = sel.type === 'room' ? obj.name : (App.store.productById(obj.productId) || {}).name;
      $('#stageSub').textContent = (sel.type === 'room' ? '房间：' : '设备：') + name;
      openTab('props');
    },
    zoomChanged: function (z) {
      var pct = Math.round(z * 100) + '%';
      $('#zoomLabel').textContent = pct;
      $('#zoomMini').textContent = pct;
      if (App.store && App.store.state) {
        App.store.setCanvasView({ zoom: z, grid: $('#gridToggle').checked });
      }
    },
    syncView3dAngle: syncView3dAngle
  };
})(window);
