/* 共用的真实地图缩略图：高德瓦片 + SVG 点位/路线。 */
(function (global) {
  'use strict';

  const CAT_HEX = {
    sight: '#0072B2', food: '#C24E00', stay: '#007A5A', shop: '#A34E7E',
    play: '#9A6400', transit: '#4B5563', other: '#6B7280',
  };
  const CAT_CN = {
    景点: 'sight', 美食: 'food', 住宿: 'stay', 购物: 'shop',
    玩乐: 'play', 交通: 'transit', 其他: 'other',
  };
  const REAL_MAP_MAX_KM = 120;
  const TILE_SIZE = 256;
  const DEFAULT_W = 320;
  const DEFAULT_H = 138;

  function normalizeEntry(entry) {
    if (!entry || entry.lng === null || entry.lng === undefined || entry.lng === ''
        || entry.lat === null || entry.lat === undefined || entry.lat === '') return null;
    const lng = Number(entry.lng);
    const lat = Number(entry.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    return { ...entry, lng, lat };
  }

  function categoryColor(entry, catSlug) {
    const slug = (catSlug && catSlug[entry.category]) || entry.cat
      || CAT_CN[entry.category] || 'other';
    return CAT_HEX[slug] || CAT_HEX.other;
  }

  function optionSize(opts) {
    const o = opts || {};
    return {
      width: o.width || DEFAULT_W,
      height: o.height || DEFAULT_H,
      pad: o.pad === undefined ? 16 : o.pad,
    };
  }

  function miniMapSvg(entries, opts) {
    const options = opts || {};
    if (!entries.length) return '';
    const { width: W, height: H, pad: PAD } = optionSize(options);
    const lngs = entries.map((entry) => entry.lng);
    const lats = entries.map((entry) => entry.lat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const scale = Math.min(
      (W - PAD * 2) / Math.max(maxLng - minLng, 0.00001),
      (H - PAD * 2) / Math.max(maxLat - minLat, 0.00001),
    );
    const drawnW = (maxLng - minLng) * scale;
    const drawnH = (maxLat - minLat) * scale;
    const offsetX = (W - drawnW) / 2;
    const offsetY = (H - drawnH) / 2;
    const points = new Map();
    entries.forEach((entry) => {
      points.set(String(entry.id || entry.placeId), {
        x: offsetX + (entry.lng - minLng) * scale,
        y: offsetY + (maxLat - entry.lat) * scale,
        entry,
      });
    });

    let line = '';
    const order = Array.isArray(options.routeOrder) ? options.routeOrder : [];
    const routePoints = order.map((id) => points.get(String(id))).filter(Boolean);
    if (routePoints.length > 1) {
      const raw = options.routeColor;
      const color = /^#[0-9a-f]{6}$/i.test(raw || '') ? raw : '#1f6f6b';
      const path = routePoints.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
      line = `<polyline points="${path}" fill="none" stroke="#fffdf8" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/>`
        + `<polyline points="${path}" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`;
    }

    const radius = options.radius
      || (entries.length > 14 ? 3.4 : entries.length > 6 ? 4 : 4.8);
    const dots = [...points.values()].map(({ x, y, entry }) => (
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius}" fill="${categoryColor(entry, options.catSlug)}" stroke="#fffdf8" stroke-width="1.1"/>`
    )).join('');
    return `<svg class="mp-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${line}${dots}</svg>`;
  }

  function distanceKm(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const s = Math.sin(dLat / 2) ** 2
      + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, s)));
  }

  function farthestKm(entries) {
    let max = 0;
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        max = Math.max(max, distanceKm(entries[i], entries[j]));
      }
    }
    return max;
  }

  function project(lng, lat, zoom) {
    const size = TILE_SIZE * 2 ** zoom;
    const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
    const sin = Math.sin(clamped * Math.PI / 180);
    return {
      x: (lng + 180) / 360 * size,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
    };
  }

  function tileMosaic(entries, opts) {
    if (!entries.length) return '';
    const options = opts || {};
    const { width: W, height: H, pad } = optionSize(options);
    const maxKm = options.maxKm || REAL_MAP_MAX_KM;
    if (farthestKm(entries) > maxKm) return '';

    const lngs = entries.map((entry) => entry.lng);
    const lats = entries.map((entry) => entry.lat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    let zoom = 13;

    if (entries.length > 1) {
      for (zoom = 15; zoom >= 4; zoom -= 1) {
        const nw = project(minLng, maxLat, zoom);
        const se = project(maxLng, minLat, zoom);
        if (se.x - nw.x <= W - pad * 2 && se.y - nw.y <= H - pad * 2) break;
      }
      if (zoom < 4) return '';
    }

    const center = project((minLng + maxLng) / 2, (minLat + maxLat) / 2, zoom);
    const offsetX = center.x - W / 2;
    const offsetY = center.y - H / 2;
    const maxIndex = 2 ** zoom - 1;
    const startX = Math.max(0, Math.floor(offsetX / TILE_SIZE));
    const endX = Math.min(maxIndex, Math.floor((offsetX + W) / TILE_SIZE));
    const startY = Math.max(0, Math.floor(offsetY / TILE_SIZE));
    const endY = Math.min(maxIndex, Math.floor((offsetY + H) / TILE_SIZE));

    let tiles = '';
    const loading = options.eager ? 'eager' : 'lazy';
    for (let y = startY; y <= endY; y += 1) {
      for (let x = startX; x <= endX; x += 1) {
        const left = Math.round((x * TILE_SIZE - offsetX) * 10) / 10;
        const top = Math.round((y * TILE_SIZE - offsetY) * 10) / 10;
        const sub = 1 + ((x + y) % 4);
        const src = `https://webrd0${sub}.is.autonavi.com/appmaptile?lang=zh_cn&amp;size=1&amp;scale=1&amp;style=8&amp;x=${x}&amp;y=${y}&amp;z=${zoom}`;
        tiles += `<img src="${src}" alt="" loading="${loading}" decoding="async" draggable="false" style="left:${left}px;top:${top}px" onerror="var r=this.closest('[data-map-preview]');if(r)r.classList.remove('has-basemap');var t=this.closest('.mp-tiles');if(t)t.remove();">`;
      }
    }
    return `<div class="mp-tiles" aria-hidden="true">${tiles}</div>`;
  }

  function layers(entries, opts) {
    const svg = miniMapSvg(entries, opts);
    const tiles = tileMosaic(entries, opts);
    return {
      svg,
      tiles,
      html: tiles + svg + (tiles ? '<span class="mp-attrib">© 高德地图</span>' : ''),
    };
  }

  global.TravelMapPreview = {
    REAL_MAP_MAX_KM,
    normalizeEntry,
    categoryColor,
    distanceKm,
    farthestKm,
    miniMapSvg,
    tileMosaic,
    layers,
  };
})(window);
