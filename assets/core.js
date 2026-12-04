/* 页面公共工具：转义、选择器、坐标判断、移动端判断。 */
(function (global) {
  'use strict';

  const MOBILE_Q = global.matchMedia('(max-width: 840px)');

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function $(sel, root) { return (root || document).querySelector(sel); }

  function $$(sel, root) { return [...(root || document).querySelectorAll(sel)]; }

  function num(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function hasCoord(place) {
    return !!place && Number.isFinite(place.lng) && Number.isFinite(place.lat);
  }

  function isMobileLayout() { return MOBILE_Q.matches; }

  const isMobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  global.TravelCore = { esc, $, $$, num, hasCoord, isMobileLayout, isMobileDevice };
})(window);
