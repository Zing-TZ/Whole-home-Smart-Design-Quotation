/* exporters.js — 零依赖导出引擎：Excel(.xlsx) / PDF / PNG
 * 不依赖任何第三方库，可被 file:// 直接打开使用。
 */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};
  var enc = new TextEncoder();

  /* ============ 通用工具 ============ */
  function escapeXml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function colName(n) {
    var s = '';
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  function download(blob, filename) {
    var a = document.createElement('a');
    var url = URL.createObjectURL(blob);
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
  }
  function safeName(s) { return String(s || '全屋智能设计').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40); }
  function money(n) { return '¥' + Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function scopedCanvases(state) {
    if (state.bomScope === 'active' && App.store) return [App.store.active()];
    if (Array.isArray(state.canvases) && state.canvases.length) return state.canvases;
    return [{ name: '画布 1', rooms: state.rooms || [], devices: state.devices || [] }];
  }

  /* ============ ZIP（store 模式，无压缩） ============ */
  var CRC_TABLE = null;
  function crc32(buf) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c >>> 0;
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function u16(a, o, v) { a[o] = v & 255; a[o + 1] = (v >>> 8) & 255; }
  function u32(a, o, v) { a[o] = v & 255; a[o + 1] = (v >>> 8) & 255; a[o + 2] = (v >>> 16) & 255; a[o + 3] = (v >>> 24) & 255; }

  function makeZip(files) {
    var d = new Date();
    var time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    var date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var chunks = [], central = [], offset = 0;
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = f.data, crc = crc32(data);
      var local = new Uint8Array(30 + name.length);
      u32(local, 0, 0x04034b50); u16(local, 4, 20); u16(local, 6, 0); u16(local, 8, 0);
      u16(local, 10, time); u16(local, 12, date);
      u32(local, 14, crc); u32(local, 18, data.length); u32(local, 22, data.length);
      u16(local, 26, name.length); u16(local, 28, 0);
      local.set(name, 30);
      chunks.push(local, data);

      var cd = new Uint8Array(46 + name.length);
      u32(cd, 0, 0x02014b50); u16(cd, 4, 20); u16(cd, 6, 20);
      u16(cd, 8, 0); u16(cd, 10, 0); u16(cd, 12, time); u16(cd, 14, date);
      u32(cd, 16, crc); u32(cd, 20, data.length); u32(cd, 24, data.length);
      u16(cd, 28, name.length); u16(cd, 30, 0); u16(cd, 32, 0);
      u16(cd, 34, 0); u16(cd, 36, 0); u32(cd, 38, 0); u32(cd, 42, offset);
      cd.set(name, 46);
      central.push(cd);
      offset += local.length + data.length;
    });
    var cdSize = central.reduce(function (s, c) { return s + c.length; }, 0);
    var eocd = new Uint8Array(22);
    u32(eocd, 0, 0x06054b50); u16(eocd, 4, 0); u16(eocd, 6, 0);
    u16(eocd, 8, files.length); u16(eocd, 10, files.length);
    u32(eocd, 12, cdSize); u32(eocd, 16, offset); u16(eocd, 20, 0);
    return new Blob(chunks.concat(central, [eocd]), { type: 'application/zip' });
  }

  /* ============ XLSX 生成 ============ */
  var XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  var NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  var NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

  function sheetXml(cols, rows) {
    var html = [XML_HEAD, '<worksheet xmlns="' + NS_MAIN + '">'];
    html.push('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>');
    html.push('<sheetFormatPr defaultRowHeight="20"/>');
    if (cols && cols.length) {
      html.push('<cols>');
      cols.forEach(function (w, i) { html.push('<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'); });
      html.push('</cols>');
    }
    html.push('<sheetData>');
    rows.forEach(function (row, ri) {
      html.push('<row r="' + (ri + 1) + '">');
      row.forEach(function (cell, ci) {
        if (cell == null || cell.v == null || cell.v === '') return;
        var ref = colName(ci + 1) + (ri + 1);
        var st = cell.s ? ' s="' + cell.s + '"' : '';
        if (cell.t === 'n' || typeof cell.v === 'number') {
          html.push('<c r="' + ref + '"' + st + '><v>' + cell.v + '</v></c>');
        } else {
          html.push('<c r="' + ref + '"' + st + ' t="inlineStr"><is><t xml:space="preserve">' + escapeXml(cell.v) + '</t></is></c>');
        }
      });
      html.push('</row>');
    });
    html.push('</sheetData></worksheet>');
    return enc.encode(html.join(''));
  }

  var STYLES_XML = XML_HEAD +
    '<styleSheet xmlns="' + NS_MAIN + '">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0.00"/></numFmts>' +
    '<fonts count="3">' +
      '<font><sz val="11"/><color rgb="FF1F2937"/><name val="微软雅黑"/></font>' +
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="微软雅黑"/></font>' +
      '<font><b/><sz val="11"/><color rgb="FF1F2937"/><name val="微软雅黑"/></font>' +
    '</fonts>' +
    '<fills count="4">' +
      '<fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF2563EB"/><bgColor indexed="64"/></patternFill></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
      '<border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border><left style="thin"><color rgb="FFD5DCE8"/></left><right style="thin"><color rgb="FFD5DCE8"/></right>' +
      '<top style="thin"><color rgb="FFD5DCE8"/></top><bottom style="thin"><color rgb="FFD5DCE8"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="6">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="right"/></xf>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
      '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
      '<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '</cellXfs>' +
    '</styleSheet>';

  function makeXlsx(sheets) {
    var files = [];
    var types = [XML_HEAD + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Part PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Part PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'];
    var wbSheets = [], wbRels = [];
    sheets.forEach(function (sheet, i) {
      var n = i + 1;
      files.push({ name: 'xl/worksheets/sheet' + n + '.xml', data: sheetXml(sheet.cols, sheet.rows) });
      types.push('<Part PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
      wbSheets.push('<sheet name="' + escapeXml(sheet.name) + '" sheetId="' + n + '" r:id="rId' + n + '"/>');
      wbRels.push('<Relationship Id="rId' + n + '" Type="' + NS_REL + '/worksheet" Target="worksheets/sheet' + n + '.xml"/>');
    });
    types.push('</Types>');
    files.unshift({ name: '[Content_Types].xml', data: enc.encode(types.join('')) });
    files.push({ name: '_rels/.rels', data: enc.encode(XML_HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + NS_REL + '/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>') });
    files.push({ name: 'xl/workbook.xml', data: enc.encode(XML_HEAD +
      '<workbook xmlns="' + NS_MAIN + '" xmlns:r="' + NS_REL + '"><sheets>' + wbSheets.join('') + '</sheets></workbook>') });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: enc.encode(XML_HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + wbRels.join('') +
      '<Relationship Id="rIdStyles" Type="' + NS_REL + '/styles" Target="styles.xml"/>' +
      '</Relationships>') });
    files.push({ name: 'xl/styles.xml', data: enc.encode(STYLES_XML) });
    return makeZip(files);
  }

  /* ============ 画布渲染 ============ */
  function svgToCanvas(svg, scale, cb) {
    var clone = svg.cloneNode(true);
    clone.classList.add('exporting');
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    clone.setAttribute('width', App.CANVAS_W);
    clone.setAttribute('height', App.CANVAS_H);
    clone.removeAttribute('style');
    clone.removeAttribute('hidden');   // 3D 视图下 2D SVG 带 hidden，导出时必须去掉
    var text = new XMLSerializer().serializeToString(clone);
    var img = new Image();
    img.onload = function () {
      var cv = document.createElement('canvas');
      cv.width = Math.round(App.CANVAS_W * (scale || 1));
      cv.height = Math.round(App.CANVAS_H * (scale || 1));
      var ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      cb(cv);
    };
    img.onerror = function () { cb(null); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  }

  function bomToCanvas(state, bom) {
    var widths = [60, 280, 220, 130, 300, 80, 120, 150];
    var W = widths.reduce(function (a, b) { return a + b; }, 0) + 60;
    var rowH = 38, headH = 116, tailH = 132;
    var H = headH + (bom.length + 1) * rowH + tailH + 50;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    c.fillStyle = '#1f2937'; c.font = 'bold 28px "Microsoft YaHei",sans-serif';
    c.fillText('全屋智能设备材料清单', 30, 48);
    c.fillStyle = '#7b8798'; c.font = '16px "Microsoft YaHei",sans-serif';
    c.fillText('项目：' + state.projectName + '    生成日期：' + new Date().toLocaleDateString('zh-CN'), 30, 78);
    var scoped = scopedCanvases(state);
    var roomCount = scoped.reduce(function (n, c) { return n + c.rooms.length; }, 0);
    var devCount = scoped.reduce(function (n, c) { return n + c.devices.length; }, 0);
    c.fillText('画布 ' + scoped.length + ' 张 · 房间 ' + roomCount + ' 个 · 点位 ' + devCount + ' 个 · 产品 ' + bom.length + ' 项', 30, 100);

    var x0 = 30, y0 = headH + 16;
    var heads = ['序号', '产品名称', '型号', '分类', '所在房间', '数量', '单价', '小计'];
    function colX(i) { var x = x0; for (var k = 0; k < i; k++) x += widths[k]; return x; }
    c.fillStyle = '#5ec58c'; c.fillRect(x0, y0, W - 60, rowH);
    c.fillStyle = '#fff'; c.font = 'bold 15px "Microsoft YaHei",sans-serif';
    heads.forEach(function (h, i) { c.textAlign = (i === 5 || i === 6 || i === 7) ? 'right' : 'left'; c.fillText(h, colX(i) + (i === 5 || i === 6 || i === 7 ? widths[i] - 12 : 10), y0 + 25); });
    c.textAlign = 'left';

    var qtyTotal = 0, amountTotal = 0;
    bom.forEach(function (row, i) {
      var y = y0 + rowH * (i + 1);
      if (i % 2 === 0) { c.fillStyle = '#f8fafc'; c.fillRect(x0, y, W - 60, rowH); }
      c.fillStyle = '#e5e9f0'; c.fillRect(x0, y + rowH - 1, W - 60, 1);
      c.fillStyle = '#374151'; c.font = '14px "Microsoft YaHei",sans-serif';
      var vals = [
        String(i + 1), row.product.name, row.product.model || '-', row.product.category || '-',
        row.locations, String(row.qty), money(row.product.price), money(row.subtotal)
      ];
      c.textAlign = 'left';
      vals.forEach(function (v, k) {
        if (k === 5 || k === 6 || k === 7) c.textAlign = 'right';
        var tx = colX(k) + (k === 5 || k === 6 || k === 7 ? widths[k] - 12 : 10);
        var maxW = widths[k] - 20;
        var text = String(v);
        while (c.measureText(text).width > maxW && text.length > 2) text = text.slice(0, -2) + '…';
        c.fillText(text, tx, y + 25);
        c.textAlign = 'left';
      });
      qtyTotal += row.qty; amountTotal += row.subtotal;
    });
    var fy = y0 + rowH * (bom.length + 1) + 24;
    c.fillStyle = '#eaf7f0'; c.fillRect(x0, fy - 20, W - 60, rowH);
    c.fillStyle = '#1f2937'; c.font = 'bold 17px "Microsoft YaHei",sans-serif';
    c.fillText('产品小计', x0 + 10, fy + 6);
    c.textAlign = 'right';
    c.fillText('设备 ' + qtyTotal + ' 件', x0 + widths[0] + widths[1] + widths[2] + widths[3] + widths[4] + widths[5] - 10, fy + 6);
    var sf = state.serviceFee || { rate: 25 };
    var feeRate = isFinite(Number(sf.rate)) && Number(sf.rate) >= 0 ? Number(sf.rate) : 25;
    var fee = App.store ? App.store.serviceFee(bom, state.bomScope) : 0;
    c.fillStyle = '#334155'; c.font = '15px "Microsoft YaHei",sans-serif';
    c.fillText('服务费（产品小计 × ' + feeRate + ' ÷ 100）', x0 + 10, fy + 34);
    c.textAlign = 'right'; c.fillStyle = '#d97706'; c.fillText(money(fee), W - 42, fy + 34);
    c.textAlign = 'left'; c.fillStyle = '#1f2937'; c.font = 'bold 18px "Microsoft YaHei",sans-serif';
    c.fillText('合计费用', x0 + 10, fy + 64);
    c.textAlign = 'right'; c.fillStyle = '#d97706'; c.font = 'bold 24px "Microsoft YaHei",sans-serif';
    c.fillText(money(amountTotal + fee), W - 42, fy + 64);
    c.textAlign = 'left';
    return cv;
  }

  /* ============ PDF 生成（内嵌 JPEG） ============ */
  function base64Bytes(b64) {
    var bin = atob(b64), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function canvasJpeg(cv) {
    return base64Bytes(cv.toDataURL('image/jpeg', 0.92).split(',')[1]);
  }
  function makePdf(canvases) {
    var maxId = 2 + canvases.length * 3;
    var objects = new Array(maxId + 1).fill(null);
    var pageIds = [], contentIds = [], imageIds = [];
    canvases.forEach(function (_, i) { pageIds.push(3 + i * 3); contentIds.push(4 + i * 3); imageIds.push(5 + i * 3); });
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = '<< /Type /Pages /Kids [' + pageIds.map(function (id) { return id + ' 0 R'; }).join(' ') + '] /Count ' + canvases.length + ' >>';
    var PW = 842, PH = 595;
    canvases.forEach(function (cv, i) {
      var s = Math.min(PW / cv.width, PH / cv.height);
      var w = (cv.width * s).toFixed(2), h = (cv.height * s).toFixed(2);
      var x = ((PW - cv.width * s) / 2).toFixed(2), y = ((PH - cv.height * s) / 2).toFixed(2);
      objects[pageIds[i]] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /XObject << /Im1 ' + imageIds[i] + ' 0 R >> >> /Contents ' + contentIds[i] + ' 0 R >>';
      objects[contentIds[i]] = 'q\n' + w + ' 0 0 ' + h + ' ' + x + ' ' + y + ' cm\n/Im1 Do\nQ\n';
      var jpg = canvasJpeg(cv);
      objects[imageIds[i]] = {
        head: '<< /Type /XObject /Subtype /Image /Width ' + cv.width + ' /Height ' + cv.height +
          ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpg.length + ' >>\nstream\n',
        data: jpg, tail: '\nendstream'
      };
    });
    var chunks = [], offset = 0, xref = [];
    function push(b) { chunks.push(b); offset += b.length; }
    push(enc.encode('%PDF-1.4\n'));
    for (var i = 1; i < objects.length; i++) {
      xref[i] = offset;
      push(enc.encode(i + ' 0 obj\n'));
      var o = objects[i];
      if (typeof o === 'string') push(enc.encode(o + '\nendobj\n'));
      else { push(enc.encode(o.head)); push(o.data); push(enc.encode(o.tail + '\nendobj\n')); }
    }
    var xrefPos = offset;
    function pad10(n) { var s = String(n); while (s.length < 10) s = '0' + s; return s; }
    var x = 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n';
    for (var j = 1; j < objects.length; j++) x += pad10(xref[j]) + ' 00000 n \n';
    x += 'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\nstartxref\n' + xrefPos + '\n%%EOF';
    push(enc.encode(x));
    return new Blob(chunks, { type: 'application/pdf' });
  }

  /* ============ 对外接口 ============ */
  App.exporters = {
    download: download,
    safeName: safeName,
    money: money,
    svgToCanvas: svgToCanvas,
    bomToCanvas: bomToCanvas,

    exportXlsx: function (state, bom) {
      var S = { h: 1, m: 2, c: 3, tl: 4, tm: 5 };
      // 明细汇总
      var rows = [[
        { v: '序号', s: S.h }, { v: '产品名称', s: S.h }, { v: '型号', s: S.h }, { v: '分类', s: S.h },
        { v: '所在房间', s: S.h }, { v: '数量', s: S.h }, { v: '单价', s: S.h }, { v: '小计金额', s: S.h }, { v: '备注', s: S.h }
      ]];
      bom.forEach(function (row, i) {
        rows.push([
          { v: i + 1, s: S.c }, { v: row.product.name }, { v: row.product.model || '-' }, { v: row.product.category || '-' },
          { v: row.locations }, { v: row.qty, s: S.c }, { v: Number(row.product.price) || 0, s: S.m },
          { v: Number(row.subtotal) || 0, s: S.m }, { v: row.notes || '' }
        ]);
      });
      var qty = bom.reduce(function (a, b) { return a + b.qty; }, 0);
      var total = bom.reduce(function (a, b) { return a + b.subtotal; }, 0);
      var sf = state.serviceFee || { rate: 25 };
      var feeRate = isFinite(Number(sf.rate)) && Number(sf.rate) >= 0 ? Number(sf.rate) : 25;
      var fee = App.store ? App.store.serviceFee(bom, state.bomScope) : 0;
      var feeLabel = '服务费（产品小计 × ' + feeRate + ' ÷ 100）';
      rows.push([
        { v: '产品小计', s: S.tl }, { v: '' }, { v: '' }, { v: '' }, { v: '' },
        { v: qty, s: S.c }, { v: '' }, { v: total, s: S.tm }, { v: '' }
      ]);
      rows.push([
        { v: feeLabel, s: S.tl }, { v: '' }, { v: '' }, { v: '' }, { v: '' },
        { v: '' }, { v: '' }, { v: fee, s: S.m }, { v: '' }
      ]);
      rows.push([
        { v: '合计费用', s: S.tl }, { v: '' }, { v: '' }, { v: '' }, { v: '' },
        { v: '' }, { v: '' }, { v: +(total + fee).toFixed(2), s: S.tm }, { v: '' }
      ]);
      rows.push([{ v: '项目名称：' + state.projectName }, { v: '生成时间：' + new Date().toLocaleString('zh-CN') }]);

      // 房间明细（按导出范围遍历所有画布）
      var scoped = scopedCanvases(state);
      var roomRows = [[{ v: '画布', s: S.h }, { v: '房间', s: S.h }, { v: '类型', s: S.h }, { v: '宽度(米)', s: S.h }, { v: '高度(米)', s: S.h }, { v: '面积(㎡)', s: S.h }, { v: '设备数', s: S.h }]];
      scoped.forEach(function (canvas) {
        canvas.rooms.forEach(function (r) {
          var count = canvas.devices.filter(function (d) {
            var x = d.x * App.SCALE, y = d.y * App.SCALE;
            return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
          }).length;
          roomRows.push([
            { v: canvas.name }, { v: r.name }, { v: r.type, s: S.c }, { v: +(r.w / App.SCALE).toFixed(2), s: S.c },
            { v: +(r.h / App.SCALE).toFixed(2), s: S.c }, { v: +(r.w * r.h / (App.SCALE * App.SCALE)).toFixed(2), s: S.c }, { v: count, s: S.c }
          ]);
        });
      });

      // 产品库
      var prodRows = [[{ v: '产品名称', s: S.h }, { v: '型号', s: S.h }, { v: '分类', s: S.h }, { v: '单价(元)', s: S.h }, { v: '来源', s: S.h }]];
      state.products.forEach(function (p) {
        prodRows.push([{ v: p.name }, { v: p.model || '-' }, { v: p.category || '-' }, { v: Number(p.price) || 0, s: S.m }, { v: p.custom ? '自定义' : '内置', s: S.c }]);
      });

      var blob = makeXlsx([
        { name: '设备清单', cols: [7, 22, 22, 14, 30, 8, 13, 14, 24], rows: rows },
        { name: '房间明细', cols: [16, 18, 14, 12, 12, 12, 10], rows: roomRows },
        { name: '产品库', cols: [24, 24, 16, 14, 12], rows: prodRows }
      ]);
      download(blob, safeName(state.projectName) + '-设备清单.xlsx');
    },

    exportPng: function (svg, projectName, cb) {
      svgToCanvas(svg, 2, function (cv) {
        if (!cv) { cb && cb(false); return; }
        cv.toBlob(function (blob) {
          if (blob) download(blob, safeName(projectName) + '-户型图纸.png');
          cb && cb(!!blob);
        }, 'image/png');
      });
    },

    exportPdf: function (svg, state, bom, cb) {
      svgToCanvas(svg, 2, function (plan) {
        if (!plan) { cb && cb(false); return; }
        var listCv = bomToCanvas(state, bom);
        try {
          download(makePdf([plan, listCv]), safeName(state.projectName) + '-设计方案.pdf');
          cb && cb(true);
        } catch (e) {
          console.error(e); cb && cb(false);
        }
      });
    }
  };
})(window);
