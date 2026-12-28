/* importer.js — 本地图纸导入：图片 / 手绘增强 / PPTX 内嵌图片提取（零依赖） */
(function (global) {
  'use strict';

  var App = global.App = global.App || {};

  function ext(name) { return (name.split('.').pop() || '').toLowerCase(); }
  function isImageName(name) {
    return /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
  }
  function mimeOf(name) {
    var e = ext(name);
    return e === 'jpg' ? 'image/jpeg' : e === 'jpeg' ? 'image/jpeg'
      : e === 'png' ? 'image/png' : e === 'webp' ? 'image/webp'
      : e === 'gif' ? 'image/gif' : e === 'bmp' ? 'image/bmp' : 'application/octet-stream';
  }
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('读取失败')); };
      fr.readAsDataURL(blob);
    });
  }

  /* ---------- 最小 ZIP 读取（用于 PPTX） ---------- */
  function readZip(buffer) {
    var dv = new DataView(buffer), bytes = new Uint8Array(buffer);
    var eocd = -1, min = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= min; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 PPTX / ZIP 文件');
    var count = dv.getUint16(eocd + 10, true);
    var p = dv.getUint32(eocd + 16, true);
    var entries = [];
    var td = new TextDecoder('utf-8');
    for (var n = 0; n < count; n++) {
      if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true);
      var compSize = dv.getUint32(p + 20, true);
      var nameLen = dv.getUint16(p + 28, true);
      var extraLen = dv.getUint16(p + 30, true);
      var commentLen = dv.getUint16(p + 32, true);
      var local = dv.getUint32(p + 42, true);
      var name = td.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      entries.push({ name: name, method: method, compSize: compSize, local: local });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { dv: dv, bytes: bytes, entries: entries };
  }
  function unzipEntry(z, e) {
    var p = e.local;
    if (p + 30 > z.bytes.length || z.dv.getUint32(p, true) !== 0x04034b50) {
      return Promise.reject(new Error('PPTX 内部数据损坏'));
    }
    var nameLen = z.dv.getUint16(p + 26, true);
    var extraLen = z.dv.getUint16(p + 28, true);
    var start = p + 30 + nameLen + extraLen;
    var data = z.bytes.subarray(start, start + e.compSize);
    if (e.method === 0) return Promise.resolve(data);
    if (e.method === 8) {
      if (typeof DecompressionStream === 'undefined') {
        return Promise.reject(new Error('当前浏览器不支持解压 PPTX，请改用图片导入'));
      }
      try {
        var ds = new DecompressionStream('deflate-raw');
        var stream = new Blob([data]).stream().pipeThrough(ds);
        return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
      } catch (err) { return Promise.reject(err); }
    }
    return Promise.reject(new Error('PPTX 使用不支持的压缩方式'));
  }
  function extractPptx(file) {
    return file.arrayBuffer().then(function (ab) {
      var z = readZip(ab);
      var media = z.entries.filter(function (e) {
        return /^ppt\/media\//i.test(e.name) && isImageName(e.name) && e.compSize > 100;
      });
      if (!media.length) throw new Error('PPT 中没有找到可导入的图片，请在 PPT 中右键另存为图片后导入');
      // 按尺寸优先：依次解压，记录字节大小，返回一个候选列表
      var tasks = media.slice(0, 12).map(function (e) {
        return unzipEntry(z, e).then(function (data) {
          return blobToDataURL(new Blob([data], { type: mimeOf(e.name) }))
            .then(function (url) {
              return { name: e.name.split('/').pop(), url: url, size: data.length };
            });
        }).catch(function () { return null; });
      });
      return Promise.all(tasks).then(function (list) {
        var imgs = list.filter(Boolean).sort(function (a, b) { return b.size - a.size; });
        if (!imgs.length) throw new Error('PPT 图片读取失败');
        return imgs;
      });
    });
  }

  /* ---------- 手绘草图增强：灰度 + Otsu 自动二值化 ---------- */
  function otsu(hist, total) {
    var sum = 0;
    for (var t = 0; t < 256; t++) sum += t * hist[t];
    var sumB = 0, wB = 0, max = -1, threshold = 0;
    for (var k = 0; k < 256; k++) {
      wB += hist[k];
      if (!wB) continue;
      var wF = total - wB;
      if (!wF) break;
      sumB += k * hist[k];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; threshold = k; }
    }
    return threshold;
  }
  function enhanceSketch(url, mode) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () {
        try {
          var cv = document.createElement('canvas');
          cv.width = im.naturalWidth; cv.height = im.naturalHeight;
          var cx = cv.getContext('2d', { willReadFrequently: true });
          cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
          cx.drawImage(im, 0, 0);
          var id = cx.getImageData(0, 0, cv.width, cv.height), d = id.data;
          var hist = new Uint32Array(256);
          var gray = new Uint8Array(d.length / 4);
          for (var i = 0, j = 0; i < d.length; i += 4, j++) {
            var g = Math.round(d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
            gray[j] = g; hist[g]++;
          }
          var total = gray.length;
          var th = otsu(hist, total);
          // 手绘模式：保留灰度层次但增强对比；线稿模式：二值化
          for (var k = 0; k < total; k++) {
            var g2 = gray[k], v;
            if (mode === 'binary') v = g2 >= th ? 255 : 0;
            else {
              var lo = Math.max(0, th - 45), hi = Math.min(255, th + 45);
              v = g2 <= lo ? 0 : g2 >= hi ? 255 : Math.round((g2 - lo) / (hi - lo) * 255);
            }
            d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v;
          }
          cx.putImageData(id, 0, 0);
          resolve(cv.toDataURL('image/png'));
        } catch (e) { reject(e); }
      };
      im.onerror = function () { reject(new Error('图片加载失败')); };
      im.src = url;
    });
  }
  function imageSize(url) {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve({ w: im.naturalWidth, h: im.naturalHeight }); };
      im.onerror = function () { resolve({ w: 0, h: 0 }); };
      im.src = url;
    });
  }

  /* ---------- PDF 内嵌位图提取（零依赖） ---------- */
  function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('当前浏览器不支持解压 PDF 图像，请改用图片导入'));
    }
    try {
      var ds = new DecompressionStream('deflate');
      var stream = new Blob([data]).stream().pipeThrough(ds);
      return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    } catch (e) { return Promise.reject(e); }
  }
  function paeth(a, b, c) {
    var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
  }
  // PDF Flate 图像常见 PNG 预测器：逐行反滤波
  function unFilterRows(data, w, h, ch, parms) {
    var predictor = parms && /\/Predictor\s+(\d+)/.exec(parms);
    predictor = predictor ? Number(predictor[1]) : 1;
    if (predictor <= 1) return data;
    var colors = parms && /\/Colors\s+(\d+)/.exec(parms);
    var bpc = parms && /\/BitsPerComponent\s+(\d+)/.exec(parms);
    var bpp = Math.max(1, Math.round(((colors ? Number(colors[1]) : ch) * (bpc ? Number(bpc[1]) : 8)) / 8));
    var stride = w * bpp, out = new Uint8Array(h * stride), pos = 0;
    for (var y = 0; y < h; y++) {
      if (pos >= data.length) break;
      var ft = data[pos++];
      for (var x = 0; x < stride; x++) {
        var raw = data[pos + x] || 0;
        var left = x >= bpp ? out[y * stride + x - bpp] : 0;
        var up = y > 0 ? out[(y - 1) * stride + x] : 0;
        var ul = (x >= bpp && y > 0) ? out[(y - 1) * stride + x - bpp] : 0;
        var v;
        if (ft === 0) v = raw;
        else if (ft === 1) v = raw + left;
        else if (ft === 2) v = raw + up;
        else if (ft === 3) v = raw + ((left + up) >> 1);
        else if (ft === 4) v = raw + paeth(left, up, ul);
        else v = raw;
        out[y * stride + x] = v & 255;
      }
      pos += stride;
    }
    return out;
  }
  function pixelsToPng(px, w, h, channels) {
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var cx = cv.getContext('2d');
    var id = cx.createImageData(w, h), dst = id.data;
    for (var i = 0, j = 0; i < w * h; i++) {
      var r, g, b;
      if (channels === 1) { r = g = b = px[j]; j += 1; }
      else if (channels === 4) {
        var c = px[j] / 255, m = px[j + 1] / 255, y = px[j + 2] / 255, k = px[j + 3] / 255;
        r = 255 * (1 - Math.min(1, c * (1 - k))); g = 255 * (1 - Math.min(1, m * (1 - k))); b = 255 * (1 - Math.min(1, y * (1 - k))); j += 4;
      } else { r = px[j]; g = px[j + 1]; b = px[j + 2]; j += 3; }
      dst[i * 4] = r; dst[i * 4 + 1] = g; dst[i * 4 + 2] = b; dst[i * 4 + 3] = 255;
    }
    cx.putImageData(id, 0, 0);
    return cv.toDataURL('image/png');
  }
  /* 纯矢量 PDF（CAD 导出的户型图）里没有内嵌位图，此时把页面内容流解压、解析 PDF 图形指令的
     一个子集，重画到 canvas 上生成高清黑白线稿。只描边、不填充（避免斜线填充图案糊成黑块），
     得到干净的线稿底图，最适合「识别墙线」，也避免用户还要先把 PDF 另存为图片。 */
  function renderVectorPdf(bytes, text) {
    var pg = /\/Type\s*\/Page\b[\s\S]{0,3000}?\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text);
    var box = pg ? [Number(pg[1]), Number(pg[2]), Number(pg[3]), Number(pg[4])] : [0, 0, 612, 792];
    var pw = box[2] - box[0], ph = box[3] - box[1];
    if (!(pw > 0 && ph > 0) || pw > 20000 || ph > 20000) throw new Error('PDF 页面尺寸异常，请导出为图片后导入');
    // 长边约 2400px：足够清晰，同时控制 dataURL 体积（底图要存进 localStorage）
    var scale = Math.min(2, Math.max(0.5, 2400 / Math.max(pw, ph)));
    var ids = [], m, re, one;
    var cont = /\/Contents\s*\[([\s\S]*?)\]/.exec(text);
    if (cont) { re = /(\d+)\s+0\s+R/g; while ((m = re.exec(cont[1]))) ids.push(Number(m[1])); }
    if (!ids.length && (one = /\/Contents\s+(\d+)\s+0\s+R/.exec(text))) ids.push(Number(one[1]));
    if (!ids.length) throw new Error('未找到 PDF 页面内容流');
    var jobs = ids.map(function (id) {
      var om = new RegExp('(?:^|[\\r\\n])' + id + '\\s+0\\s+obj\\b([\\s\\S]*?)endobj').exec(text);
      if (!om) return Promise.resolve('');
      var body = om[1], bodyIndex = om.index + om[0].length - 'endobj'.length - body.length;
      var si = body.indexOf('stream');
      if (si < 0) return Promise.resolve('');
      var ds = si + 6;
      if (body.charAt(ds) === '\r') ds++;
      if (body.charAt(ds) === '\n') ds++;
      var lm = /\/Length\s+(\d+)/.exec(body.slice(0, si));
      var abs = bodyIndex + ds;
      var end = lm ? Math.min(bytes.length, abs + Number(lm[1])) : bodyIndex + body.indexOf('endstream', ds);
      if (end <= abs) return Promise.resolve('');
      var data = bytes.subarray(abs, end);
      var flat = /\/Filter\s*\/FlateDecode/.test(body.slice(0, si)) ? inflateRaw(data) : Promise.resolve(data);
      return flat.then(function (u) { return new TextDecoder('latin1').decode(u); }).catch(function () { return ''; });
    });
    return Promise.all(jobs).then(function (parts) {
      var content = parts.join('\n');
      if (!/\s(m|l|re)\s/.test(content)) throw new Error('PDF 矢量内容无法解析，请在阅读器中导出为 PNG/JPG 后导入');
      var cv = document.createElement('canvas');
      cv.width = Math.round(pw * scale); cv.height = Math.round(ph * scale);
      var cx = cv.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
      drawPdfOperators(cx, content, ph, scale);
      // 自动裁掉页面四周空白：CAD 导出的 PDF 页面（如 A1）往往比图纸内容大很多，
      // 不裁剪的话底图里户型只占一小块，铺进 2D 画布后识别出的墙线又小又挤。
      var src = getTrimmedCanvas(cv);
      return [{ url: src.toDataURL('image/png'), name: '矢量图纸（已转为高清线稿）',
        size: src.width * src.height, width: src.width, height: src.height }];
    });
  }
  // 找线稿内容的包围盒并裁掉四周空白（保留少量留边），返回新的 canvas
  function getTrimmedCanvas(cv) {
    var cx = cv.getContext('2d'), w = cv.width, h = cv.height;
    var d;
    try { d = cx.getImageData(0, 0, w, h).data; } catch (e) { return cv; }
    var x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (d[(y * w + x) * 4] < 200) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 <= x0 || y1 <= y0) return cv;
    var pad = Math.round(Math.max(w, h) * 0.012);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(w, x1 + pad); y1 = Math.min(h, y1 + pad);
    var out = document.createElement('canvas');
    out.width = x1 - x0; out.height = y1 - y0;
    var oc = out.getContext('2d');
    oc.fillStyle = '#fff'; oc.fillRect(0, 0, out.width, out.height);
    oc.drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }
  // PDF 图形指令子集：q/Q/cm、路径 m/l/h/re、描边 S/s/b/b*、颜色 RG/rg/G/g、线宽 w，文本块与填充忽略
  function drawPdfOperators(cx, content, pageH, scale) {
    function mul(A, B) {
      return [A[0] * B[0] + A[1] * B[2], A[0] * B[1] + A[1] * B[3],
        A[2] * B[0] + A[3] * B[2], A[2] * B[1] + A[3] * B[3],
        A[4] * B[0] + A[5] * B[2] + B[4], A[4] * B[1] + A[5] * B[3] + B[5]];
    }
    var ctm = [1, 0, 0, 1, 0, 0], stack = [], lw = 0, stroke = '#000';
    var inText = false, pathOpen = false;
    function applyT() {
      // PDF y 向上、canvas y 向下，故 b/d 取负、f 用 pageH 翻转
      cx.setTransform(ctm[0] * scale, -ctm[1] * scale, ctm[2] * scale, -ctm[3] * scale,
        ctm[4] * scale, (pageH - ctm[5]) * scale);
      var k = Math.max(0.01, Math.hypot(ctm[0], ctm[1]) * scale);
      cx.lineWidth = Math.max(1.8 / k, lw);   // 0 w = hairline，按画布像素给个可见的最小值
      cx.strokeStyle = stroke;
      cx.lineJoin = 'miter'; cx.lineCap = 'butt';
    }
    function rgb(n) {
      var v = [n[0] || 0, n[1] || 0, n[2] || 0].map(function (x) { return Math.round(Math.max(0, Math.min(1, x)) * 255); });
      return 'rgb(' + v.join(',') + ')';
    }
    function op(o, n) {
      switch (o) {
        case 'q': stack.push({ ctm: ctm.slice(), lw: lw, stroke: stroke }); break;
        case 'Q': if (stack.length) { var s = stack.pop(); ctm = s.ctm; lw = s.lw; stroke = s.stroke; applyT(); } break;
        case 'cm': if (n.length >= 6) { ctm = mul(n.slice(0, 6), ctm); applyT(); } break;
        case 'w': lw = n[0] || 0; applyT(); break;
        case 'RG': case 'rg': stroke = rgb(n); applyT(); break;
        case 'G': case 'g': var g = Math.round(Math.max(0, Math.min(1, n[0] || 0)) * 255); stroke = 'rgb(' + g + ',' + g + ',' + g + ')'; applyT(); break;
        case 'm': if (n.length >= 2) { if (!pathOpen) { cx.beginPath(); pathOpen = true; } cx.moveTo(n[0], n[1]); } break;
        case 'l': if (n.length >= 2 && pathOpen) cx.lineTo(n[0], n[1]); break;
        case 'h': if (pathOpen) cx.closePath(); break;
        case 're': if (n.length >= 4) { if (!pathOpen) { cx.beginPath(); pathOpen = true; } cx.rect(n[0], n[1], n[2], n[3]); } break;
        case 'S': case 's': case 'b': case 'b*': case 'B': case 'B*':
          if (pathOpen) { if (o === 's' || o === 'b' || o === 'b*') cx.closePath(); cx.stroke(); }  // 填充一律忽略
          pathOpen = false; break;
        case 'n': case 'f': case 'F': case 'f*': pathOpen = false; break;
        case 'BT': inText = true; break;
        case 'ET': inText = false; break;
        default: break;   // cs/CS/gs/BDC/EMC/Do/J/j/M/d/W/W* 等无需处理
      }
    }
    applyT();
    var lines = content.split(/\r?\n/);
    for (var li = 0; li < lines.length; li++) {
      var toks = lines[li].trim().split(/\s+/), nums = [];
      for (var i = 0; i < toks.length; i++) {
        var t = toks[i];
        if (!t) continue;
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(t)) { nums.push(Number(t)); continue; }
        if (t.charAt(0) === '/') continue;
        if (!inText || t === 'ET') op(t, nums);
        nums = [];
      }
    }
  }

  function extractPdf(file) {
    return file.arrayBuffer().then(function (ab) {
      var bytes = new Uint8Array(ab);
      var text = new TextDecoder('latin1').decode(bytes);
      var found = [], re = /\/Subtype\s*\/Image\b/g, m;
      while ((m = re.exec(text))) {
        var start = text.lastIndexOf('<<', m.index), end = text.indexOf('>>', m.index);
        if (start < 0 || end < 0 || end < start) continue;
        var dict = text.slice(start, end + 2);
        var wm = /\/Width\s+(\d+)/.exec(dict), hm = /\/Height\s+(\d+)/.exec(dict);
        var fm = /\/Filter\s*\/([A-Za-z0-9]+)/.exec(dict);
        var cm = /\/ColorSpace\s*\/([A-Za-z0-9]+)/.exec(dict);
        var bm = /\/BitsPerComponent\s+(\d+)/.exec(dict);
        if (!wm || !hm) continue;
        var w = Number(wm[1]), h = Number(hm[1]);
        if (!w || !h || w > 10000 || h > 10000) continue;
        var filter = fm ? fm[1] : '';
        var cs = cm ? cm[1] : 'DeviceRGB';
        var bpc = bm ? Number(bm[1]) : 8;
        if (bpc !== 8 || (cs !== 'DeviceRGB' && cs !== 'DeviceGray' && cs !== 'DeviceCMYK' && cs !== 'RGB' && cs !== 'G')) continue;
        if (filter && filter !== 'DCTDecode' && filter !== 'FlateDecode' && filter !== 'Fl') continue;
        var sp = text.indexOf('stream', end);
        if (sp < 0) continue;
        var ds = sp + 6;
        if (text.charAt(ds) === '\r') ds++;
        if (text.charAt(ds) === '\n') ds++;
        var lm = /\/Length\s+(\d+)/.exec(dict);
        var de = lm ? Math.min(bytes.length, ds + Number(lm[1])) : text.indexOf('endstream', ds);
        if (de <= ds) continue;
        var data = bytes.subarray(ds, de);
        if (data.length < 500) continue; // 跳过小图标
        found.push({ w: w, h: h, filter: filter, cs: cs, data: data,
          parms: /\/DecodeParms/.test(dict) ? dict.slice(dict.indexOf('/DecodeParms')) : null });
      }
      if (!found.length) {
        // 没有内嵌位图 = 纯矢量图纸（CAD 导出的户型 PDF 大多是这种），改走矢量内容流渲染
        return renderVectorPdf(bytes, text);
      }
      found.sort(function (a, b) { return (b.w * b.h) - (a.w * a.h); });
      var tasks = found.slice(0, 8).map(function (im, i) {
        var channels = (im.cs === 'DeviceGray' || im.cs === 'G') ? 1 : (im.cs === 'DeviceCMYK' ? 4 : 3);
        var done = im.filter === 'DCTDecode'
          ? Promise.resolve(blobToDataURL(new Blob([im.data], { type: 'image/jpeg' })))
          : inflateRaw(im.data).then(function (raw) {
              var flat = unFilterRows(raw, im.w, im.h, channels, im.parms);
              return pixelsToPng(flat, im.w, im.h, channels);
            });
        return done.then(function (url) {
          return { url: url, name: 'PDF 图像 ' + (i + 1) + ' (' + im.w + '×' + im.h + ')', size: im.w * im.h, width: im.w, height: im.h };
        }).catch(function () { return null; });
      });
      return Promise.all(tasks).then(function (list) {
        var imgs = list.filter(Boolean).sort(function (a, b) { return b.size - a.size; });
        if (!imgs.length) throw new Error('PDF 图像解码失败，请导出为 PNG 后导入');
        return imgs;
      });
    });
  }
  function isSvg(file) { return /\.svg$/i.test(file.name) || /image\/svg\+xml/.test(file.type); }
  function svgToImage(file) {
    return file.text().then(function (text) {
      // 去掉脚本与事件属性，避免执行外来代码
      text = text.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*"[^"]*"/gi, '').replace(/\son\w+\s*=\s*'[^']*'/gi, '');
      if (!/\b(width|viewBox)\s*=/.test(text)) text = text.replace(/<svg([^>]*)>/i, '<svg$1 width="1200" height="800" viewBox="0 0 1200 800">');
      var url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
      return imageSize(url).then(function (sz) {
        return [{ url: url, name: file.name, size: (sz.w || 1200) * (sz.h || 800), width: sz.w, height: sz.h }];
      });
    });
  }

  /* 识别结果清洗：CAD 户型图的墙通常画成两条平行边线，同一面墙还会被门洞切成几段。
     ① 去掉贴边的图纸外框/贯穿尺寸线；② 合并共线且间隙很小的段；
     ③ 把间距在一堵墙厚度内的平行双线合并成一条中线——避免 3D 里出现两堵紧贴的墙，看起来厚重又拥挤。 */
  function cleanWallLines(lines, w, h) {
    function norm(l) {
      var horiz = Math.abs(l.y2 - l.y1) < 1;
      return {
        h: horiz, f: horiz ? (l.y1 + l.y2) / 2 : (l.x1 + l.x2) / 2,
        a: horiz ? Math.min(l.x1, l.x2) : Math.min(l.y1, l.y2),
        b: horiz ? Math.max(l.x1, l.x2) : Math.max(l.y1, l.y2)
      };
    }
    var arr = lines.map(norm).filter(function (s) {
      var span = s.h ? w : h;
      if ((s.f < 14 || s.f > span - 14) && (s.b - s.a) > span * 0.88) return false;
      return (s.b - s.a) >= 20;
    });
    var pair = Math.max(7, Math.min(18, Math.max(w, h) * 0.016));  // 墙双线间距上限（像素）
    var gap = Math.max(6, Math.min(14, Math.max(w, h) * 0.012));   // 同线可合并的间隙
    var out = [];
    [arr.filter(function (s) { return s.h; }), arr.filter(function (s) { return !s.h; })].forEach(function (g0) {
      var g = g0;
      for (var pass = 0; pass < 4; pass++) {
        g.sort(function (p, q) { return p.f - q.f || p.a - q.a; });
        var used = new Array(g.length), next = [], changed = false;
        for (var i = 0; i < g.length; i++) {
          if (used[i]) continue;
          var baseF = g[i].f, cur = { h: g[i].h, f: baseF, a: g[i].a, b: g[i].b, n: 1, tw: false };
          for (var j = i + 1; j < g.length; j++) {
            if (used[j]) continue;
            if (g[j].f - baseF > pair) break;
            var q = g[j];
            var ov = Math.min(q.b, cur.b) - Math.max(q.a, cur.a);
            var shorter = Math.min(q.b - q.a, cur.b - cur.a);
            var sameLine = Math.abs(q.f - cur.f) <= 3 && (ov > 0 || q.a - cur.b <= gap || cur.a - q.b <= gap);
            var twin = ov >= shorter * 0.55;   // 平行双线：大部分区间重叠
            if (sameLine || twin) {
              cur.f = (cur.f + q.f) / 2;
              cur.a = Math.min(cur.a, q.a); cur.b = Math.max(cur.b, q.b);
              cur.n += q.n || 1; cur.tw = cur.tw || twin || !!(q.tw);
              used[j] = true; changed = true;
            }
          }
          used[i] = true; next.push(cur);
        }
        g = next;
        if (!changed) break;
      }
      out = out.concat(g);
    });
    // ④ 去掉孤立短线：CAD 图纸里的餐桌椅、柜体、尺寸引出线多为孤零零一条短线，
    //    真实墙线要么成对（墙的双边线）、要么被门洞切出的墙垛会与相邻段共线合并、要么足够长。
    //    只保留「合并过 / 成过双线 / 长度达到 minWallPx」的线段，3D 里就不会被一堆假墙挤满。
    var minWallPx = Math.max(70, Math.max(w, h) * 0.075);
    return out.filter(function (s) {
      return s.n >= 2 || s.tw || (s.b - s.a) >= minWallPx;
    }).map(function (s) {
      return s.h
        ? { x1: Math.round(s.a), y1: Math.round(s.f), x2: Math.round(s.b), y2: Math.round(s.f) }
        : { x1: Math.round(s.f), y1: Math.round(s.a), x2: Math.round(s.f), y2: Math.round(s.b) };
    });
  }

  /* 墙线吸附：识别出的墙段常差几厘米没接上（门洞边、CAD 双线端点、两堵紧贴的墙），
     3D 里就会显出一条极窄的缝或细长条。以「米」为单位把小缝隙默认吸附到旁边的墙体：
       ① 共线、间隙 ≤ tol 的段延长接上；② 间距 ≤ tol 的近平行墙合并到中线；
       ③ 端点距垂直墙线 ≤ tol 时把端点吸附到该墙线（T 形接头闭合）。
     只在「从导入图纸识别墙线」的结果上调用，手绘墙保持原样；几何数据会真正对齐，2D 也能看到。 */
  function snapWalls(list, tol) {
    tol = Number(tol) > 0 ? Number(tol) : 0.18;      // 吸附阈值（米），约 18cm 内的小缝隙
    var eps = Math.max(0.02, tol * 0.35);            // 视为「同一条线」的坐标偏差
    function norm(l) {
      var h = Math.abs(l.y2 - l.y1) <= Math.abs(l.x2 - l.x1);
      return {
        h: h, f: h ? (l.y1 + l.y2) / 2 : (l.x1 + l.x2) / 2,
        a: h ? Math.min(l.x1, l.x2) : Math.min(l.y1, l.y2),
        b: h ? Math.max(l.x1, l.x2) : Math.max(l.y1, l.y2)
      };
    }
    var arr = (list || []).map(norm).filter(function (s) { return s.b - s.a > 0.02; });
    for (var pass = 0; pass < 4; pass++) {
      var changed = false;
      // ③ 端点吸附到相邻垂直墙线：小缝隙自动接到旁边物体上
      arr.forEach(function (s) {
        arr.forEach(function (t) {
          if (t === s || t.h === s.h) return;
          if (s.f < t.a - tol || s.f > t.b + tol) return;   // 垂直墙需覆盖交点附近
          if (Math.abs(t.f - s.a) <= tol) { s.a = t.f; changed = true; }
          if (Math.abs(t.f - s.b) <= tol) { s.b = t.f; changed = true; }
        });
      });
      arr.forEach(function (s) { if (s.a > s.b) { var v = s.a; s.a = s.b; s.b = v; } });
      // ①② 共线小间隙闭合 / 近平行双线吸附成一条中线
      var used = new Array(arr.length), next = [];
      for (var i = 0; i < arr.length; i++) {
        if (used[i]) continue;
        var cur = arr[i];
        for (var j = i + 1; j < arr.length; j++) {
          if (used[j] || arr[j].h !== cur.h) continue;
          var q = arr[j], df = Math.abs(q.f - cur.f);
          var ov = Math.min(q.b, cur.b) - Math.max(q.a, cur.a);
          var shorter = Math.min(q.b - q.a, cur.b - cur.a);
          var near = df <= eps && ov >= -tol;              // 几乎共线、间隙很小
          var twin = df <= tol && ov >= shorter * 0.55;    // 两堵紧贴的平行墙
          if (near || twin) {
            cur = { h: cur.h, f: (cur.f + q.f) / 2, a: Math.min(cur.a, q.a), b: Math.max(cur.b, q.b) };
            used[j] = true; changed = true;
          }
        }
        used[i] = true; next.push(cur);
      }
      arr = next.filter(function (s) { return s.b - s.a > 0.02; });
      if (!changed) break;
    }
    return arr.map(function (s) {
      var x1 = s.h ? s.a : s.f, y1 = s.h ? s.f : s.a, x2 = s.h ? s.b : s.f, y2 = s.h ? s.f : s.b;
      return { x1: +x1.toFixed(3), y1: +y1.toFixed(3), x2: +x2.toFixed(3), y2: +y2.toFixed(3) };
    });
  }

  /* 从图纸底图中识别水平/垂直长直线（墙线），返回像素坐标线段 */
  function detectWallLines(dataUrl) {
    return new Promise(function (resolve, reject) {
      var im = new Image();
      im.onload = function () {
        var maxSide = 900, sc = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
        var w = Math.max(1, Math.round(im.naturalWidth * sc)), h = Math.max(1, Math.round(im.naturalHeight * sc));
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var cx = cv.getContext('2d'); cx.drawImage(im, 0, 0, w, h);
        var data;
        try { data = cx.getImageData(0, 0, w, h).data; } catch (e) { reject(new Error('图纸读取失败')); return; }
        var dark = new Uint8Array(w * h);
        for (var i = 0, p = 0; i < dark.length; i++, p += 4) {
          var lum = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114);
          dark[i] = (lum < 165 && data[p + 3] > 100) ? 1 : 0;
        }
        function at(x, y) { return dark[y * w + x]; }
        // 候选行/列：暗像素占比够高的直线。
        // CAD 图纸里内墙/短墙往往只占画面 10%~30%，旧阈值 0.42 只会留下几条贯穿全图的尺寸线/外框线，
        // 导致「识别墙线」只得到几段孤立长墙。0.12 能覆盖真实户型的内外墙，再交给 cleanWallLines 清洗。
        var rows = [], cols = [];
        for (var y = 0; y < h; y++) {
          var c1 = 0; for (var x = 0; x < w; x++) c1 += at(x, y);
          if (c1 / w > 0.12) rows.push(y);
        }
        for (var x2 = 0; x2 < w; x2++) {
          var c2 = 0; for (var y2 = 0; y2 < h; y2++) c2 += at(x2, y2);
          if (c2 / h > 0.12) cols.push(x2);
        }
        function cluster(arr) {
          var out = [], cur = [];
          arr.forEach(function (v) {
            if (!cur.length || v - cur[cur.length - 1] <= 3) cur.push(v);
            else { out.push(Math.round(cur.reduce(function (a, b) { return a + b; }, 0) / cur.length)); cur = [v]; }
          });
          if (cur.length) out.push(Math.round(cur.reduce(function (a, b) { return a + b; }, 0) / cur.length));
          return out;
        }
        // 在一条直线上找连续暗段（允许小间隙）。短墙也要保留：下限按图像尺寸取 4.5% 且至少 24px
        function segments(fixed, len, isH) {
          var minSeg = Math.max(24, len * 0.045), gapMax = Math.max(4, len * 0.012);
          var segs = [], start = -1, gap = 0;
          for (var k = 0; k < len; k++) {
            var on = isH ? at(k, fixed) : at(fixed, k);
            if (on) {
              if (start < 0) start = k;
              gap = 0;
            } else if (start >= 0) {
              gap++;
              if (gap > gapMax) {
                if (k - gap - start >= minSeg) segs.push([start, k - gap]);
                start = -1; gap = 0;
              }
            }
          }
          if (start >= 0 && len - start >= minSeg) segs.push([start, len - 1]);
          return segs;
        }
        var lines = [];
        cluster(rows).forEach(function (yy) {
          segments(yy, w, true).forEach(function (s) { lines.push({ x1: s[0], y1: yy, x2: s[1], y2: yy }); });
        });
        cluster(cols).forEach(function (xx) {
          segments(xx, h, false).forEach(function (s) { lines.push({ x1: xx, y1: s[0], x2: xx, y2: s[1] }); });
        });
        resolve({ w: w, h: h, lines: cleanWallLines(lines, w, h).slice(0, 220) });
      };
      im.onerror = function () { reject(new Error('图纸图片无法读取')); };
      im.src = dataUrl;
    });
  }

  /* ---------- 产品清单导入：XLSX / CSV / TSV（零依赖） ---------- */
  function colIndex(ref) {
    var m = /^([A-Z]+)/.exec(ref || '');
    if (!m) return -1;
    var n = 0;
    for (var i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  function xmlDoc(text) { return new DOMParser().parseFromString(text, 'application/xml'); }
  function nodeText(n) { return n ? (n.textContent || '') : ''; }
  // 带引号转义的 CSV / TSV / 分号分隔解析
  function parseDelimited(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var first = text.split(/\r?\n/)[0] || '';
    var delim = ',';
    if (first.split('\t').length > first.split(',').length) delim = '\t';
    else if (first.split(';').length > first.split(',').length) delim = ';';
    var rows = [], row = [], cur = '', quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (quoted) {
        if (c === '"') {
          if (text.charAt(i + 1) === '"') { cur += '"'; i++; }
          else quoted = false;
        } else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text.charAt(i + 1) === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    var max = 0;
    rows.forEach(function (r) { max = Math.max(max, r.length); });
    return rows.map(function (r) {
      var o = r.slice();
      for (var k = 0; k < max; k++) if (o[k] == null) o[k] = '';
      return o;
    });
  }
  // 读取 xlsx：解压 sharedStrings.xml 与第一个工作表，还原为二维数组
  function readXlsx(file) {
    return file.arrayBuffer().then(function (ab) {
      var z = readZip(ab), td = new TextDecoder('utf-8');
      function find(name) { return z.entries.filter(function (e) { return e.name === name; })[0]; }
      function textOf(e) { return unzipEntry(z, e).then(function (d) { return td.decode(d); }); }
      var relEntry = find('xl/_rels/workbook.xml.rels'), wbEntry = find('xl/workbook.xml');
      var sheetPath = 'xl/worksheets/sheet1.xml';
      var relTask = (relEntry && wbEntry)
        ? Promise.all([textOf(relEntry), textOf(wbEntry)]).then(function (arr) {
          var rels = xmlDoc(arr[0]), wb = xmlDoc(arr[1]);
          var sheets = wb.getElementsByTagName('sheet');
          var rid = sheets.length ? sheets[0].getAttribute('r:id') : null;
          var relsArr = rels.getElementsByTagName('Relationship');
          for (var i = 0; i < relsArr.length; i++) {
            if (relsArr[i].getAttribute('Id') === rid) {
              var t = relsArr[i].getAttribute('Target') || '';
              sheetPath = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
              break;
            }
          }
        }).catch(function () { }) : Promise.resolve();
      return relTask.then(function () {
        var sheet = find(sheetPath) || z.entries.filter(function (e) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name); })[0];
        if (!sheet) throw new Error('未在 XLSX 中找到工作表');
        var sstEntry = find('xl/sharedStrings.xml');
        var jobs = [textOf(sheet)];
        if (sstEntry) jobs.push(textOf(sstEntry));
        return Promise.all(jobs).then(function (arr) {
          var shared = [];
          if (arr[1]) {
            var sst = xmlDoc(arr[1]), si = sst.getElementsByTagName('si');
            for (var i = 0; i < si.length; i++) {
              var ts = si[i].getElementsByTagName('t'), s = '';
              for (var j = 0; j < ts.length; j++) s += nodeText(ts[j]);
              shared.push(s);
            }
          }
          var doc = xmlDoc(arr[0]), rows = [], maxCol = 0;
          var rowNodes = doc.getElementsByTagName('row');
          for (var r = 0; r < rowNodes.length; r++) {
            var cells = rowNodes[r].getElementsByTagName('c'), row = [];
            for (var c = 0; c < cells.length; c++) {
              var cell = cells[c], ci = colIndex(cell.getAttribute('r'));
              if (ci < 0) ci = c;
              var t = cell.getAttribute('t'), val = '';
              if (t === 'inlineStr') {
                var is = cell.getElementsByTagName('is')[0], it = is && is.getElementsByTagName('t');
                if (it) for (var q = 0; q < it.length; q++) val += nodeText(it[q]);
              } else {
                var raw = nodeText(cell.getElementsByTagName('v')[0]);
                if (t === 's') val = shared[Number(raw)] || '';
                else if (t === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
                else val = raw;
              }
              row[ci] = val;
              if (ci + 1 > maxCol) maxCol = ci + 1;
            }
            rows.push(row);
          }
          return rows.map(function (rr) {
            var o = rr.slice();
            for (var k = 0; k < maxCol; k++) if (o[k] == null) o[k] = '';
            return o;
          });
        });
      });
    });
  }
  function readCatalog(file) {
    if (/\.xlsx$/i.test(file.name)) {
      return readXlsx(file).then(function (rows) { return { rows: rows, source: file.name }; });
    }
    return new Response(file).text().then(function (txt) {
      return { rows: parseDelimited(txt), source: file.name };
    });
  }

  App.importer = {
    isImage: function (file) { return /^image\//.test(file.type) || isImageName(file.name); },
    isPptx: function (file) { return /\.pptx$/i.test(file.name); },
    isPdf: function (file) { return /\.pdf$/i.test(file.name) || /application\/pdf/.test(file.type); },
    isSvg: isSvg,
    fileToDataURL: function (file) { return blobToDataURL(file); },
    extractPptx: extractPptx,
    extractPdf: extractPdf,
    svgToImage: svgToImage,
    enhanceSketch: enhanceSketch,
    imageSize: imageSize,
    detectWallLines: detectWallLines,
    snapWalls: snapWalls,
    readCatalog: readCatalog,
    parseDelimited: parseDelimited
  };
})(window);
