// 把文本渲染成体积很小的二维码 SVG（依赖 assets/qrcode.js 提供的全局 qrcode）。
// 同一行里连续的深色模块合并成一段 path，避免逐格一个 <rect>。
(function (global) {
  'use strict';

  function svg(text, opts) {
    const o = opts || {};
    const margin = Number.isInteger(o.margin) ? o.margin : 4;
    if (typeof global.qrcode !== 'function') throw new Error('二维码模块未加载');
    const qr = global.qrcode(0, 'L');
    qr.addData(String(text));
    qr.make();
    const n = qr.getModuleCount();
    const size = n + margin * 2;
    let d = '';
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) { c++; continue; }
        const start = c;
        while (c < n && qr.isDark(r, c)) c++;
        const w = c - start;
        d += 'M' + (start + margin) + ' ' + (r + margin) + 'h' + w + 'v1h-' + w + 'z';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size
      + '" shape-rendering="crispEdges" role="img" aria-label="分享二维码">'
      + '<rect width="' + size + '" height="' + size + '" fill="#fff"/>'
      + '<path fill="#000" d="' + d + '"/></svg>';
  }

  global.TravelQr = { svg };
})(window);
