/* 路线链接分享：把一条路线压缩后放进链接的 # 部分，不需要后端。 */
(function (global) {
  'use strict';

  const VERSION = 1;
  const KEY = 'r';
  const MAX_PLACES = 200;
  const MAX_NOTE = 200;
  const COMPACT_NOTE = 40;
  const COMPACT_NOTE_TOTAL = 400;

  function canCompress() {
    return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  }

  function toBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin).split('+').join('-').split('/').join('_').split('=').join('');
  }

  function fromBase64Url(text) {
    let s = String(text).split('-').join('+').split('_').join('/');
    while (s.length % 4) s += '=';
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function pipe(bytes, stream) {
    const out = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(out).arrayBuffer());
  }

  function round5(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n * 1e5) / 1e5 : null;
  }

  function round4(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : null;
  }

  function located(entry) {
    return round5(entry.lng) !== null && round5(entry.lat) !== null;
  }

  /* 路线 -> 紧凑对象。每个地点是一行数组：名称、经度、纬度、类别、高德 id、地址、备注文字、城市。
     compact 模式用于二维码：去掉地址和城市，坐标保留 4 位，备注限总长，控制二维码密度。 */
  function pack(route, opts) {
    const compact = !!(opts && opts.compact);
    const entries = ((route && route.entries) || []).filter(located).slice(0, MAX_PLACES);
    const byId = new Map(entries.map((e) => [e.placeId, e]));
    const order = Array.isArray(route && route.order) ? route.order : [];
    const ordered = order.map((id) => byId.get(id)).filter(Boolean);
    const used = new Set(ordered.map((e) => e.placeId));
    const rest = entries.filter((e) => !used.has(e.placeId));
    let noteBudget = COMPACT_NOTE_TOTAL;
    const rows = [...ordered, ...rest].map((e) => {
      let note = String(e.note || '').slice(0, MAX_NOTE);
      if (compact) {
        note = note.slice(0, Math.min(COMPACT_NOTE, Math.max(0, noteBudget)));
        noteBudget -= note.length;
      }
      const row = [
        e.name,
        compact ? round4(e.lng) : round5(e.lng),
        compact ? round4(e.lat) : round5(e.lat),
        e.category || '',
        e.poi_id || '',
        compact ? '' : (e.address || ''),
        note,
        compact ? '' : (e.city || ''),
      ];
      while (row.length > 3 && row[row.length - 1] === '') row.pop();
      return row;
    });
    return { v: VERSION, n: (route && route.name) || '我的路线', c: (route && route.color) || '', s: ordered.length, p: rows };
  }

  /* 紧凑对象 -> 和库里 route 同形状的对象（entries 用 placeId 作主键）。 */
  function unpack(obj) {
    if (!obj || obj.v !== VERSION || !Array.isArray(obj.p)) throw new Error('链接格式不对，或来自更新版本');
    const seen = new Set();
    const entries = [];
    obj.p.slice(0, MAX_PLACES).forEach((row) => {
      if (!Array.isArray(row)) return;
      const name = String(row[0] || '').trim();
      const lng = round5(row[1]);
      const lat = round5(row[2]);
      if (!name || lng === null || lat === null) return;
      const poiId = String(row[4] || '');
      const placeId = poiId || 'name:' + name;
      if (seen.has(placeId)) return;
      seen.add(placeId);
      entries.push({
        placeId, name, lng, lat,
        category: String(row[3] || '其他'),
        poi_id: poiId,
        address: String(row[5] || ''),
        note: String(row[6] || ''),
        city: String(row[7] || ''),
      });
    });
    if (!entries.length) throw new Error('链接里没有可用的地点');
    const count = Math.max(0, Math.min(entries.length, Number(obj.s) || 0));
    return {
      id: 'shared',
      name: String(obj.n || '分享的路线'),
      color: String(obj.c || ''),
      entries,
      order: entries.slice(0, count).map((e) => e.placeId),
    };
  }

  /* 前缀 1. 表示 deflate 压缩，0. 表示未压缩（浏览器不支持压缩流时的兜底）。 */
  async function encode(route, opts) {
    const raw = new TextEncoder().encode(JSON.stringify(pack(route, opts)));
    if (canCompress()) return '1.' + toBase64Url(await pipe(raw, new CompressionStream('deflate-raw')));
    return '0.' + toBase64Url(raw);
  }

  async function decode(payload) {
    const text = String(payload || '');
    const mode = text.slice(0, 2);
    if (mode !== '0.' && mode !== '1.') throw new Error('链接格式不对');
    let bytes = fromBase64Url(text.slice(2));
    if (mode === '1.') {
      if (!canCompress()) throw new Error('当前浏览器太旧，打不开压缩过的链接');
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    }
    return unpack(JSON.parse(new TextDecoder().decode(bytes)));
  }

  async function buildUrl(route, baseUrl, opts) {
    const url = new URL('map.html', baseUrl || location.href);
    url.search = '';
    url.hash = KEY + '=' + (await encode(route, opts));
    return url.href;
  }

  function payloadFromHash(hash) {
    let h = String(hash || '');
    if (h.startsWith('#')) h = h.slice(1);
    return h.startsWith(KEY + '=') ? h.slice(KEY.length + 1) : '';
  }

  function hasShared() {
    return !!payloadFromHash(location.hash);
  }

  async function readShared() {
    const payload = payloadFromHash(location.hash);
    return payload ? decode(payload) : null;
  }

  /* 存进本地路线库：只用库里已有的 createRoute / addRoutePlaces / setRouteOrder。 */
  function saveToLibrary(shared) {
    const LIB = global.TravelLibrary;
    if (!LIB) throw new Error('本地库未加载，请刷新页面重试');
    const route = LIB.createRoute(shared.name);
    LIB.addRoutePlaces(route.id, shared.entries);
    LIB.setRouteOrder(route.id, shared.order);
    return route;
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {}
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;left:-9999px';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) {}
    area.remove();
    return ok;
  }

  function toast(message) {
    const el = document.createElement('div');
    el.className = 'share-toast';
    el.textContent = message;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 2200);
  }

  global.TravelShareLink = {
    VERSION, pack, unpack, encode, decode, buildUrl, hasShared, readShared, saveToLibrary, copyText, toast,
  };
})(window);
