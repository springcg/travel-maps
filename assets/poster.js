/* 路线海报：生成一张带真实底图、站点清单和二维码的 PNG，方便在微信里转发。 */
(function (global) {
  'use strict';

  const W = 720;
  const PAD = 44;
  const CARD_GAP = 16;
  const MAP_H = 340;
  const SCALE = 2;
  const QR_MIN = 200;
  const QR_MAX = 280;
  const QR_MODULE_PX = 4;
  const TILE = 256;
  const INK = '#1f2d33';
  const MUTED = '#6b7280';
  const LINE = '#e6dfd2';
  const PAPER = '#f6f2ea';
  const CARD = '#fffdf8';
  const TEAL = '#1f6f6b';
  const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

  const tileCache = new Map();

  function font(size, weight) {
    return `${weight || 400} ${size}px ${FONT}`;
  }

  function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function measureCtx() {
    return document.createElement('canvas').getContext('2d');
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const chars = [...String(text || '')];
    const lines = [];
    let line = '';
    for (const ch of chars) {
      const next = line + ch;
      if (ctx.measureText(next).width > maxWidth && line) {
        lines.push(line);
        line = ch;
        if (maxLines && lines.length === maxLines) break;
      } else {
        line = next;
      }
    }
    if (line && (!maxLines || lines.length < maxLines)) lines.push(line);
    if (maxLines && lines.length === maxLines && lines.join('').length < chars.length) {
      let last = lines[maxLines - 1];
      while (last && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = last + '…';
    }
    return lines;
  }

  function fitText(ctx, text, maxWidth) {
    const value = String(text || '');
    if (ctx.measureText(value).width <= maxWidth) return value;
    let out = value;
    while (out && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
    return out + '…';
  }

  function loadImage(src, cors) {
    if (tileCache.has(src)) return tileCache.get(src);
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      if (cors) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片加载失败'));
      img.src = src;
    });
    tileCache.set(src, promise);
    return promise;
  }

  function project(lng, lat, zoom) {
    const size = TILE * 2 ** zoom;
    const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
    const sin = Math.sin(clamped * Math.PI / 180);
    return {
      x: (lng + 180) / 360 * size,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
    };
  }

  function posterStops(route) {
    const entries = ((route && route.entries) || []).filter((entry) => (
      Number.isFinite(entry.lng) && Number.isFinite(entry.lat)
    ));
    const byId = new Map(entries.map((entry) => [entry.placeId, entry]));
    const order = Array.isArray(route && route.order) ? route.order : [];
    const ordered = order.map((id) => byId.get(id)).filter(Boolean);
    return ordered.length ? ordered : entries;
  }

  function planTiles(stops, w, h) {
    if (!stops.length) return null;
    const lngs = stops.map((entry) => entry.lng);
    const lats = stops.map((entry) => entry.lat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const pad = 36;
    let zoom = 16;
    if (stops.length > 1) {
      for (; zoom >= 4; zoom -= 1) {
        const nw = project(minLng, maxLat, zoom);
        const se = project(maxLng, minLat, zoom);
        if (se.x - nw.x <= w - pad * 2 && se.y - nw.y <= h - pad * 2) break;
      }
      if (zoom < 4) return null;
    }
    const center = project((minLng + maxLng) / 2, (minLat + maxLat) / 2, zoom);
    const offsetX = center.x - w / 2;
    const offsetY = center.y - h / 2;
    const maxIndex = 2 ** zoom - 1;
    const startX = Math.max(0, Math.floor(offsetX / TILE));
    const endX = Math.min(maxIndex, Math.floor((offsetX + w) / TILE));
    const startY = Math.max(0, Math.floor(offsetY / TILE));
    const endY = Math.min(maxIndex, Math.floor((offsetY + h) / TILE));
    const tiles = [];
    for (let ty = startY; ty <= endY; ty += 1) {
      for (let tx = startX; tx <= endX; tx += 1) {
        const sub = 1 + ((tx + ty) % 4);
        tiles.push({
          x: Math.round(tx * TILE - offsetX),
          y: Math.round(ty * TILE - offsetY),
          src: `https://webrd0${sub}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${tx}&y=${ty}&z=${zoom}`,
        });
      }
    }
    return { zoom, offsetX, offsetY, tiles };
  }

  function toPoint(stop, plan) {
    const p = project(stop.lng, stop.lat, plan.zoom);
    return { x: p.x - plan.offsetX, y: p.y - plan.offsetY };
  }

  function fallbackPoints(stops, w, h) {
    if (stops.length < 1) return [];
    const lngs = stops.map((stop) => stop.lng);
    const lats = stops.map((stop) => stop.lat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const pad = 46;
    const scale = Math.min(
      (w - pad * 2) / Math.max(maxLng - minLng, 0.00001),
      (h - pad * 2) / Math.max(maxLat - minLat, 0.00001),
    );
    const offsetX = (w - (maxLng - minLng) * scale) / 2;
    const offsetY = (h - (maxLat - minLat) * scale) / 2;
    return stops.map((stop) => ({
      x: offsetX + (stop.lng - minLng) * scale,
      y: offsetY + (maxLat - stop.lat) * scale,
    }));
  }

  function drawFallbackMap(ctx, w, h) {
    ctx.fillStyle = '#eef1ec';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(31,45,51,.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  }

  async function drawMap(ctx, stops, x, y, w, h, color, plan) {
    ctx.save();
    roundRect(ctx, x, y, w, h, 18);
    ctx.clip();

    let basemapOk = false;
    if (plan) {
      try {
        const imgs = await Promise.all(plan.tiles.map((tile) => loadImage(tile.src, true)));
        plan.tiles.forEach((tile, index) => {
          ctx.drawImage(imgs[index], x + tile.x, y + tile.y, TILE, TILE);
        });
        basemapOk = true;
      } catch (err) {
        basemapOk = false;
      }
    }
    if (!basemapOk) drawFallbackMap(ctx, w, h);

    const points = plan ? stops.map((stop) => {
      const p = toPoint(stop, plan);
      return { x: x + p.x, y: y + p.y };
    }) : fallbackPoints(stops, w, h).map((p) => ({ x: x + p.x, y: y + p.y }));

    if (points.length > 1) {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,253,248,.85)';
      ctx.lineWidth = 9;
      ctx.beginPath();
      points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
    }

    points.forEach((p, index) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 15, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fffdf8';
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.font = font(16, 700);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(index + 1), p.x, p.y + 0.5);
    });

    ctx.restore();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 18);
    ctx.stroke();
    return basemapOk;
  }

  function layoutStops(ctx, stops, maxWidth) {
    return stops.map((stop) => {
      ctx.font = font(25, 600);
      const name = fitText(ctx, stop.name, maxWidth);
      ctx.font = font(19);
      const sub = [stop.category || '其他', stop.address || ''].filter(Boolean).join(' · ');
      const subLines = sub ? wrapLines(ctx, sub, maxWidth, 2) : [];
      let note = '';
      if (stop.note) {
        ctx.font = font(18);
        note = fitText(ctx, '· ' + stop.note, maxWidth);
      }
      const height = Math.max(54, 34 + subLines.length * 25) + (note ? 25 : 0) + 18;
      return { stop, name, subLines, note, height };
    });
  }

  function safeName(value) {
    return String(value || '路线海报')
      .replace(/[\\/:*?"<>|#·\s]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || '路线海报';
  }

  /* 二维码显示尺寸：先按每模块 4 个设备像素估算，再限制在海报宽度的合理范围。
     最终尺寸取模块整数倍，避免缩放后格子忽宽忽窄。 */
  function qrPlan(link) {
    if (!link || !global.TravelQr) return null;
    try {
      const built = global.TravelQr.build(link, { margin: 4, level: 'L' });
      const preferred = built.size * (QR_MODULE_PX / SCALE);
      const target = Math.min(QR_MAX, Math.max(QR_MIN, preferred));
      const modulePx = Math.max(2, Math.floor((target * SCALE) / built.size));
      return Object.assign({}, built, { modulePx, cssSize: built.size * modulePx / SCALE });
    } catch (err) {
      return null;
    }
  }

  async function drawQr(ctx, x, y, plan) {
    const pad = 10;
    ctx.fillStyle = '#fff';
    roundRect(ctx, x - pad, y - pad, plan.cssSize + pad * 2, plan.cssSize + pad * 2, 10);
    ctx.fill();
    try {
      const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(plan.svg);
      const img = await loadImage(src, false);
      const smooth = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, x, y, plan.cssSize, plan.cssSize);
      ctx.imageSmoothingEnabled = smooth;
      return true;
    } catch (err) {
      return false;
    }
  }

  async function render(route, opts) {
    const o = opts || {};
    const stops = posterStops(route);
    if (!stops.length) throw new Error('这条路线还没有可显示的地点');
    const color = /^#[0-9a-f]{6}$/i.test((route && route.color) || '') ? route.color : TEAL;
    const title = String((route && route.name) || o.title || '我的路线');
    const city = o.city || (stops.find((stop) => stop.city) || {}).city || '';
    const date = o.date || new Date().toISOString().slice(0, 10);
    const contentW = W - CARD_GAP * 2 - PAD * 2;

    const measure = measureCtx();
    const rows = layoutStops(measure, stops, contentW - 62);
    const rowsH = rows.reduce((sum, row) => sum + row.height, 0);
    const headerH = 58 + 44 + 64;
    const qr = qrPlan(o.link);
    const footerH = qr ? qr.cssSize + 76 : 190;
    const H = CARD_GAP * 2 + PAD * 2 + headerH + MAP_H + 40 + 34 + rowsH + footerH;

    const canvas = document.createElement('canvas');
    canvas.width = W * SCALE;
    canvas.height = Math.ceil(H) * SCALE;
    const ctx = canvas.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = CARD;
    roundRect(ctx, CARD_GAP, CARD_GAP, W - CARD_GAP * 2, H - CARD_GAP * 2, 24);
    ctx.fill();

    const left = CARD_GAP + PAD;
    let y = CARD_GAP + PAD + 22;

    ctx.textAlign = 'left';
    ctx.fillStyle = TEAL;
    ctx.font = font(15, 700);
    ctx.fillText('游玩攻略 · 路线', left, y);

    y += 48;
    ctx.fillStyle = INK;
    ctx.font = font(40, 700);
    ctx.fillText(fitText(ctx, title, contentW), left, y);

    y += 36;
    ctx.fillStyle = MUTED;
    ctx.font = font(20);
    const meta = [city, `${stops.length} 个地点`, date].filter(Boolean).join(' · ');
    ctx.fillText(fitText(ctx, meta, contentW), left, y);

    y += 26;
    const plan = planTiles(stops, contentW, MAP_H);
    try {
      await drawMap(ctx, stops, left, y, contentW, MAP_H, color, plan);
    } catch (err) {
      ctx.save();
      roundRect(ctx, left, y, contentW, MAP_H, 18);
      ctx.clip();
      drawFallbackMap(ctx, contentW, MAP_H);
      ctx.restore();
    }
    y += MAP_H + 40;

    ctx.fillStyle = INK;
    ctx.font = font(22, 700);
    ctx.fillText('行程', left, y);
    ctx.fillStyle = MUTED;
    ctx.font = font(17);
    ctx.textAlign = 'right';
    ctx.fillText(`${stops.length} 站`, left + contentW, y);
    ctx.textAlign = 'left';
    y += 34;

    rows.forEach((row, index) => {
      const rowTop = y;
      ctx.beginPath();
      ctx.arc(left + 17, rowTop + 18, 17, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = font(17, 700);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(index + 1), left + 17, rowTop + 19);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';

      ctx.fillStyle = INK;
      ctx.font = font(25, 600);
      ctx.fillText(row.name, left + 46, rowTop + 26);

      let lineY = rowTop + 50;
      ctx.fillStyle = MUTED;
      ctx.font = font(19);
      row.subLines.forEach((line) => {
        ctx.fillText(line, left + 46, lineY);
        lineY += 25;
      });
      if (row.note) {
        ctx.fillStyle = '#8a9498';
        ctx.font = font(18);
        ctx.fillText(row.note, left + 46, lineY);
      }
      y += row.height;
    });

    y += 26;
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + contentW, y);
    ctx.stroke();

    const qrSize = qr ? qr.cssSize : 0;
    const qrY = y + 26;
    const hasQr = qr ? await drawQr(ctx, left + contentW - qrSize, qrY, qr) : false;
    const tooLong = !!o.link && !qr;
    const textW = qr ? Math.max(180, contentW - qrSize - 36) : contentW;
    const textTop = qr ? qrY : y + 4;

    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = font(22, 700);
    ctx.fillText(hasQr ? '扫码打开这条路线' : (tooLong ? '路线较长，请复制链接分享' : '游玩攻略 · 路线'), left, textTop + 30);
    ctx.fillStyle = MUTED;
    ctx.font = font(18);
    const desc = hasQr
      ? '朋友扫一扫，可以直接存成自己的路线，再按自己的节奏调整。'
      : (tooLong ? '二维码装不下这条路线，请用「复制分享链接」发给朋友。' : '');
    const lines = wrapLines(ctx, desc, textW, 3);
    lines.forEach((line, i) => {
      ctx.fillText(line, left, textTop + 64 + i * 26);
    });
    ctx.fillStyle = '#9aa3a6';
    ctx.font = font(16);
    const site = String(o.siteUrl || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const siteY = lines.length ? textTop + 64 + lines.length * 26 + 26 : textTop + 118;
    if (site) ctx.fillText(fitText(ctx, site, textW), left, siteY);

    return canvas;
  }

  async function build(route, opts) {
    const canvas = await render(route, opts);
    const name = safeName(`${(route && route.name) || '路线'} 路线海报`);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      filename: `${name}.png`,
      width: canvas.width / SCALE,
      height: canvas.height / SCALE,
    };
  }

  global.TravelPoster = { render, build, posterStops };
})(window);
