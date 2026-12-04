/* 全局收藏数据层：一份 localStorage，多个页面共用。 */
(function (global) {
  'use strict';

  const KEY = 'travel-library:v1';
  const VERSION = 1;
  const DEFAULT_NAME = '默认收藏';
  const LEGACY_PREFIXES = ['travel-viewer-collected:', 'travel-ui-collected:'];
  const COLORS = ['#1f6f6b', '#c96f4a', '#2a6f97', '#8a5a9e', '#b08a2e', '#4b7f52', '#9e5a5a', '#4f6d8a'];

  function uid() {
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function num(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback ?? null;
    const n = Number(value);
    return Number.isFinite(n) ? n : (fallback ?? null);
  }

  function emptyLibrary() {
    return { version: VERSION, places: {}, collections: [] };
  }

  function normalizeRoute(route, ids) {
    const raw = route && Array.isArray(route.order) ? route.order : [];
    const seen = new Set();
    const order = [];
    raw.forEach((id) => {
      if (typeof id !== 'string' || !ids.includes(id) || seen.has(id)) return;
      seen.add(id);
      order.push(id);
    });
    return { order };
  }

  function normalize(data) {
    const lib = emptyLibrary();
    if (!data || typeof data !== 'object') return lib;
    const places = data.places && typeof data.places === 'object' ? data.places : {};
    Object.keys(places).forEach((id) => {
      const p = places[id];
      if (!p || typeof p !== 'object') return;
      lib.places[id] = {
        name: String(p.name || id),
        city: String(p.city || ''),
        lng: num(p.lng),
        lat: num(p.lat),
        category: String(p.category || ''),
        address: String(p.address || ''),
        source_map: String(p.source_map || ''),
        note: String(p.note || ''),
        poi_id: String(p.poi_id || (id.startsWith('name:') ? '' : id)),
        manual: !!p.manual,
        source_label: String(p.source_label || ''),
      };
    });
    (Array.isArray(data.collections) ? data.collections : []).forEach((c, index) => {
      if (!c || typeof c !== 'object') return;
      const ids = Array.isArray(c.poi_ids) ? c.poi_ids.filter((x) => typeof x === 'string' && x) : [];
      lib.collections.push({
        id: String(c.id || uid()),
        name: String(c.name || '未命名收藏夹'),
        color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : COLORS[index % COLORS.length],
        created_at: String(c.created_at || ''),
        poi_ids: [...new Set(ids)],
        route: normalizeRoute(c.route, [...new Set(ids)]),
      });
    });
    if (data.version !== VERSION) return emptyLibrary();
    return lib;
  }

  let current = (function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return emptyLibrary();
      return normalize(JSON.parse(raw));
    } catch (e) {
      return emptyLibrary();
    }
  })();

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch (e) {}
  }

  function get() { return current; }

  function collections() { return current.collections; }

  function collection(id) {
    return current.collections.find((c) => c.id === id) || null;
  }

  function nextColor() {
    const used = new Set(current.collections.map((c) => c.color));
    return COLORS.find((c) => !used.has(c)) || COLORS[current.collections.length % COLORS.length];
  }

  function placeId(entry) {
    if (entry && entry.poi_id) return String(entry.poi_id);
    const name = (entry && (entry.name || entry.display_name || entry.original_name)) || '';
    return 'name:' + String(name).trim();
  }

  function normalizeLegacyKey(key) {
    return /^B[0-9A-Z]{6,}$/i.test(key) ? key : 'name:' + key;
  }

  function defaultCollection() {
    let col = current.collections.find((c) => c.name === DEFAULT_NAME);
    if (!col) {
      col = {
        id: 'default', name: DEFAULT_NAME, color: nextColor(),
        created_at: new Date().toISOString(), poi_ids: [], route: { order: [] },
      };
      if (current.collections.some((c) => c.id === 'default')) col.id = uid();
      current.collections.unshift(col);
    }
    return col;
  }

  function collectionsOf(entryOrId) {
    const id = typeof entryOrId === 'string' ? entryOrId : placeId(entryOrId);
    return current.collections.filter((c) => c.poi_ids.includes(id));
  }

  function isCollected(entry) {
    return collectionsOf(entry).length > 0;
  }

  function upsert(entry, sourceMap, city) {
    const id = placeId(entry);
    const prev = current.places[id] || {};
    const name = entry.name || entry.display_name || entry.original_name || prev.name || id;
    current.places[id] = {
      name: String(name),
      city: String(entry.city || city || prev.city || ''),
      lng: num(entry.lng, prev.lng),
      lat: num(entry.lat, prev.lat),
      category: String(entry.category || prev.category || ''),
      address: String(entry.address || entry.adname || prev.address || ''),
      source_map: String(sourceMap || entry.source_map || prev.source_map || ''),
      note: String(entry.note || prev.note || ''),
      poi_id: String(entry.poi_id || prev.poi_id || ''),
    };
    return id;
  }

  function upsertMany(entries, sourceMap, city) {
    const ids = entries.map((e) => upsert(e, sourceMap, city));
    save();
    return ids;
  }

  function toggle(entry, sourceMap, city) {
    const id = upsert(entry, sourceMap, city);
    const col = defaultCollection();
    const i = col.poi_ids.indexOf(id);
    const on = i === -1;
    if (on) col.poi_ids.push(id);
    else {
      col.poi_ids.splice(i, 1);
      pruneIfUnused(id);
    }
    save();
    return on;
  }

  function pruneIfUnused(id) {
    if (current.collections.some((c) => c.poi_ids.includes(id))) return;
    delete current.places[id];
  }

  function addToCollection(ids, collectionId, newName) {
    let col = null;
    if (collectionId === 'new') {
      const name = String(newName || '').trim();
      if (!name) throw new Error('收藏夹名称不能为空');
      col = current.collections.find((c) => c.name === name) || null;
      if (!col) {
        col = {
          id: uid(), name, color: nextColor(),
          created_at: new Date().toISOString(), poi_ids: [], route: { order: [] },
        };
        current.collections.push(col);
      }
    } else {
      col = current.collections.find((c) => c.id === collectionId) || null;
      if (!col && newName) {
        col = {
          id: uid(), name: String(newName).trim(), color: nextColor(),
          created_at: new Date().toISOString(), poi_ids: [], route: { order: [] },
        };
        current.collections.push(col);
      }
    }
    if (!col) throw new Error('收藏夹不存在');
    ids.forEach((id) => {
      if (!col.poi_ids.includes(id)) col.poi_ids.push(id);
    });
    save();
    return col;
  }

  function createCollection(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('收藏夹名称不能为空');
    const existing = current.collections.find((c) => c.name === trimmed);
    if (existing) return existing;
    const col = {
      id: uid(), name: trimmed, color: nextColor(),
      created_at: new Date().toISOString(), poi_ids: [], route: { order: [] },
    };
    current.collections.push(col);
    save();
    return col;
  }

  function renameCollection(id, name) {
    const col = collection(id);
    if (!col) throw new Error('收藏夹不存在');
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('收藏夹名称不能为空');
    if (current.collections.some((c) => c.id !== id && c.name === trimmed)) {
      throw new Error('已有同名收藏夹');
    }
    col.name = trimmed;
    save();
    return col;
  }

  function deleteCollection(id) {
    const index = current.collections.findIndex((c) => c.id === id);
    if (index === -1) throw new Error('收藏夹不存在');
    const [col] = current.collections.splice(index, 1);
    col.poi_ids.forEach((pid) => pruneIfUnused(pid));
    save();
    return col;
  }

  function setMembership(entry, sourceMap, city, collectionId, on) {
    const col = collection(collectionId);
    if (!col) throw new Error('收藏夹不存在');
    const id = typeof entry === 'string' ? entry : placeId(entry);
    if (on) upsert(entry, sourceMap, city);
    const i = col.poi_ids.indexOf(id);
    if (on && i === -1) col.poi_ids.push(id);
    if (!on && i !== -1) {
      col.poi_ids.splice(i, 1);
      dropFromRoute(col, id);
      pruneIfUnused(id);
    }
    save();
    return !!on;
  }

  function dropFromRoute(col, id) {
    if (!col.route || !Array.isArray(col.route.order)) return;
    col.route.order = col.route.order.filter((x) => x !== id);
  }

  function routeOf(col) {
    return col && col.route && Array.isArray(col.route.order) ? col.route.order.slice() : [];
  }

  function setRouteOrder(collectionId, order) {
    const col = collection(collectionId);
    if (!col) throw new Error('收藏夹不存在');
    const valid = new Set(col.poi_ids);
    const seen = new Set();
    const next = [];
    (Array.isArray(order) ? order : []).forEach((id) => {
      if (typeof id !== 'string' || !valid.has(id) || seen.has(id)) return;
      seen.add(id);
      next.push(id);
    });
    col.route = { order: next };
    save();
    return next;
  }

  function addToRoute(collectionId, id) {
    const col = collection(collectionId);
    if (!col) throw new Error('收藏夹不存在');
    if (!col.poi_ids.includes(id)) throw new Error('地点不在收藏夹里');
    const order = routeOf(col);
    if (!order.includes(id)) {
      order.push(id);
      col.route = { order };
      save();
    }
    return routeOf(col);
  }

  function removeFromRoute(collectionId, id) {
    const col = collection(collectionId);
    if (!col) throw new Error('收藏夹不存在');
    dropFromRoute(col, id);
    save();
    return routeOf(col);
  }

  function moveRoute(collectionId, id, delta) {
    const col = collection(collectionId);
    if (!col) throw new Error('收藏夹不存在');
    const order = routeOf(col);
    const from = order.indexOf(id);
    if (from === -1) return order;
    const to = Math.max(0, Math.min(order.length - 1, from + delta));
    if (to === from) return order;
    order.splice(from, 1);
    order.splice(to, 0, id);
    col.route = { order };
    save();
    return order;
  }

  function addManualPlace(fields, collectionId) {
    const f = fields || {};
    const name = String(f.name || '').trim();
    if (!name) throw new Error('地点名称不能为空');
    const lat = num(f.lat);
    const lng = num(f.lng);
    if (lat === null || lng === null) throw new Error('请先在地图上选一个位置');
    const id = `manual:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    current.places[id] = {
      name,
      city: String(f.city || ''),
      lng,
      lat,
      category: String(f.category || '其他'),
      address: String(f.address || ''),
      source_map: '',
      note: String(f.note || ''),
      poi_id: id,
      manual: true,
      source_label: '手动添加',
    };
    const col = collectionId ? collection(collectionId) : defaultCollection();
    if (!col) throw new Error('收藏夹不存在');
    if (!col.poi_ids.includes(id)) col.poi_ids.push(id);
    save();
    return { id, collection: col };
  }

  function removeEverywhere(entryOrId) {
    const id = typeof entryOrId === 'string' ? entryOrId : placeId(entryOrId);
    let removed = 0;
    current.collections.forEach((c) => {
      const i = c.poi_ids.indexOf(id);
      if (i !== -1) {
        c.poi_ids.splice(i, 1);
        dropFromRoute(c, id);
        removed += 1;
      }
    });
    pruneIfUnused(id);
    save();
    return removed;
  }

  function removeFromCollections(id, collectionIds) {
    const cols = collectionIds && collectionIds.length
      ? current.collections.filter((c) => collectionIds.includes(c.id))
      : current.collections;
    cols.forEach((c) => {
      const i = c.poi_ids.indexOf(id);
      if (i !== -1) c.poi_ids.splice(i, 1);
      dropFromRoute(c, id);
    });
    pruneIfUnused(id);
    save();
  }

  function totalCollected() {
    const ids = new Set();
    current.collections.forEach((c) => c.poi_ids.forEach((id) => ids.add(id)));
    return ids.size;
  }

  function exportFileName() {
    return `travel-library-${new Date().toISOString().slice(0, 10)}.json`;
  }

  function sanitizeFileName(value) {
    const cleaned = String(value || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '')
      .slice(0, 80);
    if (!cleaned) return exportFileName();
    return /\.json$/i.test(cleaned) ? cleaned : `${cleaned}.json`;
  }

  function exportJSON(name) {
    const text = JSON.stringify(current, null, 2);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeFileName(name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function ensureExportDialog() {
    let dlg = document.getElementById('exportDialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'exportDialog';
    dlg.className = 'collect-dialog export-dialog';
    dlg.innerHTML = `
      <h3>导出收藏</h3>
      <p class="dialog-hint">将把本机浏览器里的全部收藏保存为 JSON 文件。文件只保存在你的设备上，不会上传到任何服务器。</p>
      <div class="export-summary" id="exportSummary"></div>
      <label class="export-name-label" for="exportName">文件名<span>（.json 会自动补上）</span></label>
      <input id="exportName" class="export-name" type="text" maxlength="80" autocomplete="off" spellcheck="false">
      <div class="dialog-actions">
        <button class="tool-btn" type="button" data-role="cancel">取消</button>
        <button class="primary-btn" type="button" data-role="confirm">导出</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-role="cancel"]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.querySelector('[data-role="confirm"]').addEventListener('click', () => {
      const name = dlg.querySelector('#exportName').value;
      dlg.close();
      exportJSON(name);
    });
    dlg.querySelector('#exportName').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        dlg.querySelector('[data-role="confirm"]').click();
      }
    });
    return dlg;
  }

  function openExportDialog() {
    const dlg = ensureExportDialog();
    dlg.querySelector('#exportSummary').innerHTML =
      `<span class="chip"><b>${current.collections.length}</b> 个收藏夹</span>`
      + `<span class="chip"><b>${totalCollected()}</b> 个地点</span>`;
    const input = dlg.querySelector('#exportName');
    input.value = exportFileName();
    dlg.showModal();
    input.focus();
    input.select();
  }

  function importJSON(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('不是有效的 JSON 文件');
    }
    validate(data);
    current = normalize(data);
    save();
    return current;
  }

  function validate(data) {
    if (!data || data.version !== VERSION) {
      throw new Error('文件版本不认识（需要 version: 1）');
    }
    if (!data.places || typeof data.places !== 'object' || !Array.isArray(data.collections)) {
      throw new Error('文件缺少 places 或 collections');
    }
    return data;
  }

  function migrateLegacy() {
    const keys = [];
    let found = false;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !LEGACY_PREFIXES.some((p) => key.startsWith(p))) continue;
      found = true;
      let obj;
      try {
        obj = JSON.parse(localStorage.getItem(key) || '{}');
      } catch (e) {
        continue;
      }
      if (!obj || typeof obj !== 'object') continue;
      Object.keys(obj).forEach((k) => {
        if (obj[k]) keys.push(normalizeLegacyKey(k));
      });
    }
    if (!found) return 0;
    const def = defaultCollection();
    let added = 0;
    [...new Set(keys)].forEach((id) => {
      if (!current.places[id]) {
        const isName = id.startsWith('name:');
        current.places[id] = {
          name: isName ? id.slice(5) : id,
          city: '', lng: null, lat: null, category: '', address: '',
          source_map: '', note: '', poi_id: isName ? '' : id,
        };
      }
      if (!def.poi_ids.includes(id)) {
        def.poi_ids.push(id);
        added += 1;
      }
    });
    LEGACY_PREFIXES.forEach((prefix) => {
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith(prefix)) localStorage.removeItem(key);
      }
    });
    save();
    return added;
  }

  function bindIO(exportSelector, importSelector) {
    const ex = document.querySelector(exportSelector);
    if (ex) {
      ex.addEventListener('click', (ev) => {
        ev.preventDefault();
        openExportDialog();
      });
    }
    const im = document.querySelector(importSelector);
    if (im) {
      im.addEventListener('change', async () => {
        const file = im.files && im.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          try { validate(JSON.parse(text)); } catch (e) {
            throw e instanceof SyntaxError ? new Error('不是有效的 JSON 文件') : e;
          }
          if (!confirm('导入会替换当前浏览器里的全部收藏，确定继续？')) {
            im.value = '';
            return;
          }
          importJSON(text);
          location.reload();
        } catch (err) {
          alert('导入失败：' + err.message);
          im.value = '';
        }
      });
    }
  }

  global.TravelLibrary = {
    KEY,
    VERSION,
    DEFAULT_NAME,
    get,
    save,
    placeId,
    collections,
    collection,
    collectionsOf,
    isCollected,
    toggle,
    upsert,
    upsertMany,
    defaultCollection,
    addToCollection,
    createCollection,
    renameCollection,
    deleteCollection,
    setMembership,
    routeOf,
    setRouteOrder,
    addToRoute,
    removeFromRoute,
    moveRoute,
    addManualPlace,
    removeEverywhere,
    removeFromCollections,
    totalCollected,
    exportJSON,
    openExportDialog,
    importJSON,
    migrateLegacy,
    bindIO,
  };
})(window);
