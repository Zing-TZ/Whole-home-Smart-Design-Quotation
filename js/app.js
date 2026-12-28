/* app.js — 启动入口 */
(function (global) {
  'use strict';
  var App = global.App;

  function boot() {
    App.store.init();     // 读取本地存档 / 首次载入示例户型
    App.editor.init();    // 初始化 SVG 图纸编辑器
    App.ui.init();        // 初始化界面与事件
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
