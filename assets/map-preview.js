/* 共用的真实地图缩略图：高德瓦片 + SVG 点位/路线。 */
(function (global) {
  'use strict';

  const CAT_HEX = {
    sight: '#0072B2', food: '#C24E00', stay: '#007A5A', shop: '#A34E7E',
    hike: '#B4560B', view: '#17794A', cult: '#4B3FB0', photo: '#A3205A',
    play: '#9A6400', transit: '#4B5563', other: '#6B7280',
  };
  const CAT_CN = {
    景点: 'sight', 美食: 'food', 住宿: 'stay', 购物: 'shop',
    玩乐: 'play', 交通: 'transit', 其他: 'other',
  };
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

    const lines = [];
    const routeSpecs = Array.isArray(options.routes) && options.routes.length
      ? options.routes
      : (Array.isArray(options.routeOrder)
        ? [{ order: options.routeOrder, color: options.routeColor }]
        : []);
    routeSpecs.forEach((spec) => {
      const order = Array.isArray(spec && spec.order) ? spec.order : [];
      const routePoints = order.map((id) => points.get(String(id))).filter(Boolean);
      if (routePoints.length < 2) return;
      const raw = spec && spec.color;
      const color = /^#[0-9a-f]{6}$/i.test(raw || '') ? raw : '#1f6f6b';
      const path = routePoints.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
      lines.push(`<polyline points="${path}" fill="none" stroke="#fffdf8" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/>`
        + `<polyline points="${path}" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>`);
      routePoints.slice(0, -1).forEach((point, index) => {
        const next = routePoints[index + 1];
        const dx = next.x - point.x;
        const dy = next.y - point.y;
        const len = Math.hypot(dx, dy);
        if (len < 22) return;
        const angle = Math.atan2(dy, dx) * 180 / Math.PI;
        const spots = len > 140 ? [0.38, 0.72] : [0.55];
        spots.forEach((t) => {
          const x = point.x + dx * t;
          const y = point.y + dy * t;
          lines.push(`<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(1)})">`
            + `<path d="M-4.6 -3.8 L5 0 L-4.6 3.8 Z" fill="${color}" stroke="#fffdf8" stroke-width="1" stroke-linejoin="round"/>`
            + '</g>');
        });
      });
    });
    const line = lines.join('');

    const cats = global.TravelCategories;
    const iconPins = !!options.iconPins && !!cats;
    const iconSize = options.iconSize || 17;
    const radius = options.radius
      || (entries.length > 14 ? 3.4 : entries.length > 6 ? 4 : 4.8);
    const dots = [...points.values()].map(({ x, y, entry }) => {
      const color = categoryColor(entry, options.catSlug);
      if (!iconPins) {
        return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${radius}" fill="${color}" stroke="#fffdf8" stroke-width="1.1"/>`;
      }
      const ic = cats.iconBody(entry.icon || cats.CAT_ICON[entry.category || '其他']);
      const glyph = String(ic.b || '').replace(/currentColor/g, '#fff');
      const size = iconSize;
      return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)})">`
        + `<circle r="${(size / 2).toFixed(1)}" fill="${color}" stroke="#fffdf8" stroke-width="1.6"/>`
        + `<svg x="${(-size * 0.31).toFixed(1)}" y="${(-size * 0.31).toFixed(1)}" width="${(size * 0.62).toFixed(1)}" height="${(size * 0.62).toFixed(1)}" viewBox="${ic.v}">${glyph}</svg>`
        + '</g>';
    }).join('');
    return `<svg class="mp-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${line}${dots}</svg>`;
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

    const lngs = entries.map((entry) => entry.lng);
    const lats = entries.map((entry) => entry.lat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    let zoom = 13;

    if (entries.length > 1) {
      for (zoom = 15; zoom >= 1; zoom -= 1) {
        const nw = project(minLng, maxLat, zoom);
        const se = project(maxLng, minLat, zoom);
        if (se.x - nw.x <= W - pad * 2 && se.y - nw.y <= H - pad * 2) break;
      }
      if (zoom < 1) zoom = 1;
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
    normalizeEntry,
    categoryColor,
    miniMapSvg,
    tileMosaic,
    layers,
  };
})(window);
