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

  function spatialOrder(places) {
    const list = Array.isArray(places) ? places : [];
    const located = [];
    list.forEach((place) => {
      if (hasCoord(place)) located.push(place);
    });
    if (located.length < 2) return list.slice();
    const meanLat = located.reduce((sum, place) => sum + place.lat, 0) / located.length;
    const kx = Math.cos(meanLat * Math.PI / 180);
    const points = located.map((place) => ({
      place,
      x: place.lng * kx,
      y: place.lat,
    }));
    let start = 0;
    points.forEach((point, index) => {
      const best = points[start];
      if (point.y > best.y || (point.y === best.y && point.x < best.x)) start = index;
    });
    const used = new Array(points.length).fill(false);
    const order = [];
    let current = start;
    while (order.length < points.length) {
      used[current] = true;
      order.push(points[current]);
      let next = -1;
      let bestDist = Infinity;
      points.forEach((point, index) => {
        if (used[index]) return;
        const dx = point.x - points[current].x;
        const dy = point.y - points[current].y;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          next = index;
        }
      });
      if (next === -1) break;
      current = next;
    }
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    if (order.length <= 120) {
      let improved = true;
      let passes = 0;
      while (improved && passes < 8) {
        improved = false;
        passes += 1;
        for (let i = 1; i < order.length - 1; i += 1) {
          for (let j = i + 1; j < order.length; j += 1) {
            const before = dist(order[i - 1], order[i])
              + (j + 1 < order.length ? dist(order[j], order[j + 1]) : 0);
            const after = dist(order[i - 1], order[j])
              + (j + 1 < order.length ? dist(order[i], order[j + 1]) : 0);
            if (after + 1e-10 < before) {
              let left = i;
              let right = j;
              while (left < right) {
                const swap = order[left];
                order[left] = order[right];
                order[right] = swap;
                left += 1;
                right -= 1;
              }
              improved = true;
            }
          }
        }
      }
    }
    const missing = list.filter((place) => !hasCoord(place));
    return order.map((point) => point.place).concat(missing);
  }

  function isMobileLayout() { return MOBILE_Q.matches; }

  function filterChip(options) {
    const opts = options || {};
    const attrs = Object.entries(opts.attrs || {})
      .map(([key, value]) => ` ${key}="${esc(value)}"`).join('');
    const icon = opts.icon || (opts.dot ? `<i style="background:${esc(opts.dot)}" aria-hidden="true"></i>` : '');
    const count = opts.count === undefined || opts.count === null ? '' : ` <b>${esc(opts.count)}</b>`;
    const check = opts.active ? '<span class="filter-check" aria-hidden="true">✓</span>' : '';
    return `<button class="filter-chip${opts.active ? ' on' : ''}" type="button"${attrs} aria-pressed="${opts.active ? 'true' : 'false'}">${check}${icon}${esc(opts.label)}${count}</button>`;
  }

  const isMobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  global.TravelCore = { esc, $, $$, num, hasCoord, spatialOrder, isMobileLayout, isMobileDevice, filterChip };
})(window);
