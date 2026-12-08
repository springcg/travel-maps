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

  function normPlaceName(value) {
    return String(value || '').normalize('NFKC').toLowerCase()
      .replace(/[\s　()（）[\]【】·・•\-—_,，.。:：/\\]/g, '');
  }

  function distanceMeters(a, b) {
    if (!hasCoord(a) || !hasCoord(b)) return Infinity;
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const s = Math.sin(dLat / 2) ** 2
      + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, s)));
  }

  /* 同一个地点：同 POI、同 id，或同名且同城/相距很近（用于合并不同攻略的重复推荐）。 */
  function samePlace(a, b, opts) {
    if (!a || !b) return false;
    const poiA = String(a.poi_id || '').trim();
    const poiB = String(b.poi_id || '').trim();
    if (poiA && poiB && poiA === poiB) return true;
    const idA = String(a.placeId || a.id || '').trim();
    const idB = String(b.placeId || b.id || '').trim();
    if (idA && idB && idA === idB) return true;
    const nameA = normPlaceName(a.name || a.display_name || a.original_name);
    const nameB = normPlaceName(b.name || b.display_name || b.original_name);
    if (!nameA || nameA !== nameB) return false;
    const cityA = String(a.city || '').trim();
    const cityB = String(b.city || '').trim();
    if (cityA && cityB && cityA !== cityB) return false;
    if (hasCoord(a) && hasCoord(b)) {
      return distanceMeters(a, b) <= ((opts && opts.radiusMeters) || 80);
    }
    return true;
  }

  function mergePlaceData(target, source) {
    if (!target || !source) return target;
    ['name', 'display_name', 'original_name', 'city', 'category', 'subtype', 'address', 'adname',
      'note', 'poi_id', 'link', 'source_map', 'source_label'].forEach((key) => {
      if ((target[key] == null || target[key] === '') && source[key] != null && source[key] !== '') {
        target[key] = source[key];
      }
    });
    if (!hasCoord(target) && hasCoord(source)) {
      target.lng = source.lng;
      target.lat = source.lat;
    }
    if (source.manual) target.manual = true;
    if (source.imported) target.imported = true;
    if (Array.isArray(source.sources)) {
      if (!Array.isArray(target.sources)) target.sources = [];
      source.sources.forEach((item) => {
        if (item && item.id && !target.sources.some((x) => x.id === item.id)) target.sources.push(item);
      });
    }
    if (source.guide_nos && typeof source.guide_nos === 'object') {
      target.guide_nos = Object.assign({}, source.guide_nos, target.guide_nos || {});
    }
    return target;
  }

  function dedupePlaces(list, opts) {
    const out = [];
    const byPoi = new Map();
    const byName = new Map();
    (Array.isArray(list) ? list : []).forEach((item) => {
      if (!item) return;
      const poi = String(item.poi_id || '').trim();
      let found = poi ? byPoi.get(poi) : null;
      if (!found) {
        const name = normPlaceName(item.name || item.display_name || item.original_name);
        if (!name) {
          out.push(item);
          return;
        }
        const bucket = byName.get(name) || [];
        found = bucket.find((candidate) => samePlace(candidate, item, opts)) || null;
      }
      if (found) {
        mergePlaceData(found, item);
        return;
      }
      out.push(item);
      if (poi) byPoi.set(poi, item);
      const name = normPlaceName(item.name || item.display_name || item.original_name);
      if (name) {
        if (!byName.has(name)) byName.set(name, []);
        byName.get(name).push(item);
      }
    });
    return out;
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

  /* 手机端把抽屉里的次要操作收进地图右上角「…」菜单；桌面端仍显示原按钮。 */
  const MENU_ICONS = {
    share: '<svg class="menu-ic" viewBox="0 0 16 16" aria-hidden="true">'
      + '<path d="M8 1.8 10.8 4.6M8 1.8 5.2 4.6M8 1.8v7.4" fill="none" stroke="currentColor"'
      + ' stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>'
      + '<path d="M4.2 7.2H2.6v6.6h10.8V7.2h-1.6" fill="none" stroke="currentColor"'
      + ' stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };

  function bindOverflowMenu(options) {
    const opts = options || {};
    const btn = typeof opts.button === 'string' ? $(opts.button) : opts.button;
    const menu = typeof opts.menu === 'string' ? $(opts.menu) : opts.menu;
    if (!btn || !menu) return;

    const close = () => {
      menu.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    };
    const open = () => {
      menu.innerHTML = '';
      const acts = (typeof opts.source === 'string' ? $$(opts.source) : opts.source || [])
        .filter((act) => !act.hidden);
      acts.forEach((act) => {
        const href = act.tagName === 'A' ? act.getAttribute('href') : '';
        const item = document.createElement(href ? 'a' : 'button');
        item.className = 'map-menu-item';
        item.setAttribute('role', 'menuitem');
        item.innerHTML = MENU_ICONS[act.dataset.menuIcon] || '';
        item.appendChild(document.createTextNode(act.textContent.trim()));
        if (href) {
          item.href = href;
          if (act.target) item.target = act.target;
          if (act.rel) item.rel = act.rel;
          item.addEventListener('click', close);
        } else {
          item.type = 'button';
          item.addEventListener('click', () => {
            close();
            act.click();
          });
        }
        menu.appendChild(item);
      });
      if (!menu.children.length) return close();
      menu.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    };

    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (menu.hidden) open(); else close();
    });
    document.addEventListener('click', (ev) => {
      if (!menu.hidden && !menu.contains(ev.target) && !btn.contains(ev.target)) close();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') close();
    });
  }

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

  global.TravelCore = {
    esc, $, $$, num, hasCoord, spatialOrder, isMobileLayout, isMobileDevice, filterChip,
    bindOverflowMenu,
    normPlaceName, distanceMeters, samePlace, mergePlaceData, dedupePlaces,
  };
})(window);
