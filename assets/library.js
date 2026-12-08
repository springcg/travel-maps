/* 全局收藏数据层：一份 localStorage，多个页面共用。 */
(function (global) {
  'use strict';

  const KEY = 'travel-library:v1';
  const VERSION = 1;
  const DEFAULT_NAME = '默认收藏';
  const MANUAL_NAME = '手动添加';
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
    return { version: VERSION, places: {}, collections: [], routes: [], maps: [], map_extras: {} };
  }

  const CORE = global.TravelCore || {};

  function placeMatches(a, b) {
    return !!(CORE.samePlace && CORE.samePlace(a, b));
  }

  function mergeStoredPlace(target, source) {
    if (CORE.mergePlaceData) CORE.mergePlaceData(target, source);
  }

  /* 旧数据里同一地点可能同时以 POI id 和名字存在：合并并重写收藏夹/路线/地图里的引用。 */
  function dedupeStoredPlaces(lib) {
    const kept = [];
    const remap = new Map();
    Object.keys(lib.places).forEach((id) => {
      const place = Object.assign({ placeId: id }, lib.places[id]);
      const found = kept.find((item) => placeMatches(item.place, place));
      if (!found) {
        kept.push({ id, place: lib.places[id] });
        return;
      }
      remap.set(id, found.id);
      mergeStoredPlace(found.place, place);
      delete lib.places[id];
    });
    if (!remap.size) return;
    const mapId = (id) => remap.get(id) || id;
    lib.collections.forEach((col) => {
      col.poi_ids = [...new Set(col.poi_ids.map(mapId))];
    });
    const fixEntries = (entries) => {
      const out = [];
      const byId = new Map();
      (entries || []).forEach((entry) => {
        entry.placeId = mapId(entry.placeId);
        const seen = byId.get(entry.placeId);
        if (seen) {
          mergeStoredPlace(seen, entry);
          return;
        }
        byId.set(entry.placeId, entry);
        out.push(entry);
      });
      return out;
    };
    lib.routes.forEach((route) => {
      route.entries = fixEntries(route.entries);
      const ids = new Set(route.entries.map((entry) => entry.placeId));
      route.order = [...new Set(route.order.map(mapId).filter((id) => ids.has(id)))];
    });
    lib.maps.forEach((map) => {
      map.entries = fixEntries(map.entries);
    });
    if (lib.map_extras) {
      Object.keys(lib.map_extras).forEach((key) => {
        const seen = new Set();
        lib.map_extras[key] = lib.map_extras[key]
          .map((entry) => Object.assign({}, entry, { placeId: mapId(entry.placeId) }))
          .filter((entry) => {
            if (seen.has(entry.placeId)) return false;
            seen.add(entry.placeId);
            return true;
          });
      });
    }
  }

  function normalizeLegacyRoute(route, ids) {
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

  function normalizeRouteEntry(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const name = String(entry.name || entry.display_name || '').trim();
    if (!name) return null;
    const pid = String(entry.placeId || entry.poi_id || entry.id || '').trim()
      || placeId({ name });
    return {
      placeId: pid,
      name,
      city: String(entry.city || ''),
      adname: String(entry.adname || ''),
      lng: num(entry.lng),
      lat: num(entry.lat),
      category: String(entry.category || '其他'),
      subtype: String(entry.subtype || ''),
      address: String(entry.address || entry.adname || ''),
      note: String(entry.note || ''),
      poi_id: String(entry.poi_id || ''),
      manual: !!entry.manual,
      source_label: String(entry.source_label || (entry.manual ? '手动添加' : '')),
      source_map: String(entry.source_map || ''),
      imported: !!entry.imported,
    };
  }

  function normalizeRoutes(raw) {
    const out = [];
    const seenRoutes = new Set();
    (Array.isArray(raw) ? raw : []).forEach((r, index) => {
      if (!r || typeof r !== 'object') return;
      let id = String(r.id || uid());
      if (seenRoutes.has(id)) id = uid();
      seenRoutes.add(id);
      const entries = [];
      (Array.isArray(r.entries) ? r.entries : []).forEach((e) => {
        const entry = normalizeRouteEntry(e);
        if (!entry) return;
        const twin = entries.find((existing) => existing.placeId === entry.placeId || placeMatches(existing, entry));
        if (twin) {
          mergeStoredPlace(twin, entry);
          return;
        }
        entries.push(entry);
      });
      const entryIds = new Set(entries.map((e) => e.placeId));
      const order = Array.isArray(r.order)
        ? [...new Set(r.order.filter((id) => typeof id === 'string' && entryIds.has(id)))]
        : entries.map((e) => e.placeId);
      out.push({
        id,
        name: String(r.name || '未命名路线'),
        color: /^#[0-9a-f]{6}$/i.test(r.color || '') ? r.color : COLORS[index % COLORS.length],
        collectionId: String(r.collectionId || ''),
        created_at: String(r.created_at || ''),
        updated_at: String(r.updated_at || r.created_at || ''),
        start_date: /^\d{4}-\d{2}-\d{2}$/.test(r.start_date || '') ? r.start_date : '',
        entries,
        order,
        imported: !!r.imported,
      });
    });
    return out;
  }

  function normalizeLocalMaps(raw) {
    const out = [];
    const seenMaps = new Set();
    (Array.isArray(raw) ? raw : []).forEach((m, index) => {
      if (!m || typeof m !== 'object') return;
      let id = String(m.id || uid());
      if (seenMaps.has(id)) id = uid();
      seenMaps.add(id);
      const entries = [];
      (Array.isArray(m.entries) ? m.entries : []).forEach((e) => {
        const entry = normalizeRouteEntry(e);
        if (!entry) return;
        const twin = entries.find((existing) => existing.placeId === entry.placeId || placeMatches(existing, entry));
        if (twin) {
          mergeStoredPlace(twin, entry);
          return;
        }
        entries.push(entry);
      });
      out.push({
        id,
        name: String(m.name || '未命名地图'),
        color: /^#[0-9a-f]{6}$/i.test(m.color || '') ? m.color : COLORS[index % COLORS.length],
        created_at: String(m.created_at || ''),
        updated_at: String(m.updated_at || m.created_at || ''),
        source_collection: String(m.source_collection || ''),
        source_route: String(m.source_route || ''),
        entries,
        imported: !!m.imported,
      });
    });
    return out;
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
        adname: String(p.adname || ''),
        lng: num(p.lng),
        lat: num(p.lat),
        category: String(p.category || ''),
        address: String(p.address || ''),
        source_map: String(p.source_map || ''),
        note: String(p.note || ''),
        poi_id: String(p.poi_id || (id.startsWith('name:') ? '' : id)),
        manual: !!p.manual,
        source_label: String(p.source_label || ''),
        imported: !!p.imported,
      };
    });
    (Array.isArray(data.collections) ? data.collections : []).forEach((c, index) => {
      if (!c || typeof c !== 'object') return;
      const ids = Array.isArray(c.poi_ids) ? c.poi_ids.filter((x) => typeof x === 'string' && x) : [];
      const col = {
        id: String(c.id || uid()),
        name: String(c.name || '未命名收藏夹'),
        color: /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : COLORS[index % COLORS.length],
        created_at: String(c.created_at || ''),
        poi_ids: [...new Set(ids)],
        imported: !!c.imported,
      };
      if (c.route) col.route = normalizeLegacyRoute(c.route, [...new Set(ids)]);
      lib.collections.push(col);
    });
    lib.routes = normalizeRoutes(data.routes);
    lib.maps = normalizeLocalMaps(data.maps);
    const extras = data.map_extras && typeof data.map_extras === 'object' ? data.map_extras : {};
    Object.keys(extras).forEach((key) => {
      const list = (Array.isArray(extras[key]) ? extras[key] : []).map(normalizeRouteEntry).filter(Boolean);
      if (list.length) lib.map_extras[key] = list;
    });
    dedupeStoredPlaces(lib);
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

  migrateCollectionRoutes();
  migrateDefaultCollections();
  save();

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch (e) {
      console.warn('收藏数据保存失败', e);
    }
  }

  // 其他标签页改了数据时重新读入内存，避免这边用旧数据把对方的改动覆盖掉。
  window.addEventListener('storage', (ev) => {
    if (ev.key !== KEY || !ev.newValue) return;
    try {
      current = normalize(JSON.parse(ev.newValue));
      migrateDefaultCollections();
    } catch (e) {
      console.warn('收藏数据同步失败', e);
    }
  });

  function ensureManualCollection() {
    let col = current.collections.find((c) => c.name === MANUAL_NAME);
    if (!col) {
      col = {
        id: 'manual', name: MANUAL_NAME, color: nextColor(),
        created_at: new Date().toISOString(), poi_ids: [],
      };
      if (current.collections.some((c) => c.id === 'manual')) col.id = uid();
      current.collections.unshift(col);
    }
    return col;
  }

  /* 「默认收藏」已取消：只存在于它里面的地点并入「手动添加」，其余收藏夹不受影响。 */
  function migrateDefaultCollections() {
    const manual = ensureManualCollection();
    const masters = current.collections.filter((c) => c.name === DEFAULT_NAME);
    if (!masters.length) return;
    const masterIds = new Set();
    masters.forEach((m) => (m.poi_ids || []).forEach((id) => masterIds.add(id)));
    const elsewhere = new Set();
    current.collections.forEach((c) => {
      if (masters.includes(c)) return;
      (c.poi_ids || []).forEach((id) => elsewhere.add(id));
    });
    masterIds.forEach((id) => {
      if (!elsewhere.has(id) && !manual.poi_ids.includes(id)) manual.poi_ids.push(id);
    });
    current.collections = current.collections.filter((c) => !masters.includes(c));
  }

  function get() { return current; }

  function collections() {
    return current.collections;
  }

  function isDefaultCollection(value) {
    const id = typeof value === 'string' ? value : value && value.id;
    const col = current.collections.find((c) => c.id === id);
    return !!(col && col.name === DEFAULT_NAME);
  }

  function isManualCollection(value) {
    const id = typeof value === 'string' ? value : value && value.id;
    const col = current.collections.find((c) => c.id === id);
    return !!(col && col.name === MANUAL_NAME);
  }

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
    return ensureManualCollection();
  }

  function collectionsOf(entryOrId) {
    const id = resolvePlaceId(entryOrId);
    return current.collections.filter((c) => c.poi_ids.includes(id));
  }

  function realCollectionsOf(entryOrId) {
    return collectionsOf(entryOrId).filter((c) => c.name !== DEFAULT_NAME);
  }

  function isCollected(entry) {
    return collectionsOf(entry).length > 0;
  }

  function canonicalPlaceId(entry) {
    if (!entry) return '';
    const direct = placeId(entry);
    if (current.places[direct]) return direct;
    const twin = Object.keys(current.places).find((id) => placeMatches(current.places[id], entry));
    return twin || direct;
  }

  function resolvePlaceId(value) {
    if (typeof value !== 'string') return canonicalPlaceId(value);
    if (current.places[value]) return value;
    const byPoi = Object.keys(current.places).find((id) => current.places[id].poi_id === value);
    if (byPoi) return byPoi;
    if (value.indexOf('name:') === 0) return canonicalPlaceId({ name: value.slice(5) });
    return value;
  }

  function upsert(entry, sourceMap, city) {
    const id = canonicalPlaceId(entry);
    const prev = current.places[id] || {};
    const name = entry.name || entry.display_name || entry.original_name || prev.name || id;
    current.places[id] = {
      name: String(name),
      city: String(entry.city || city || prev.city || ''),
      adname: String(entry.adname || prev.adname || ''),
      lng: num(entry.lng, prev.lng),
      lat: num(entry.lat, prev.lat),
      category: String(entry.category || prev.category || ''),
      address: String(entry.address || entry.adname || prev.address || ''),
      source_map: String(sourceMap || entry.source_map || prev.source_map || ''),
      note: String(entry.note || prev.note || ''),
      poi_id: String(entry.poi_id || prev.poi_id || ''),
      imported: !!prev.imported,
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
    ids = (Array.isArray(ids) ? ids : []).map(resolvePlaceId);
    let col = null;
    if (collectionId === 'new') {
      const name = String(newName || '').trim();
      if (!name) throw new Error('收藏夹名称不能为空');
      col = current.collections.find((c) => c.name === name) || null;
      if (!col) {
        col = {
          id: uid(), name, color: nextColor(),
          created_at: new Date().toISOString(), poi_ids: [],
        };
        current.collections.push(col);
      }
    } else {
      col = current.collections.find((c) => c.id === collectionId) || null;
      if (!col && newName) {
        col = {
          id: uid(), name: String(newName).trim(), color: nextColor(),
          created_at: new Date().toISOString(), poi_ids: [],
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
    if (trimmed === DEFAULT_NAME) throw new Error('「默认收藏」已取消，请用其他名字');
    if (trimmed === MANUAL_NAME) throw new Error('「手动添加」是常驻收藏夹');
    const existing = current.collections.find((c) => c.name === trimmed);
    if (existing) return existing;
    const col = {
      id: uid(), name: trimmed, color: nextColor(),
      created_at: new Date().toISOString(), poi_ids: [],
    };
    current.collections.push(col);
    save();
    return col;
  }

  function renameCollection(id, name) {
    const col = collection(id);
    if (!col) throw new Error('收藏夹不存在');
    if (col.name === MANUAL_NAME) throw new Error('「手动添加」是常驻收藏夹，不能改名');
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('收藏夹名称不能为空');
    if (trimmed === DEFAULT_NAME) throw new Error('「默认收藏」已取消，请用其他名字');
    if (trimmed === MANUAL_NAME) throw new Error('「手动添加」是常驻收藏夹');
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
    if (current.collections[index].name === MANUAL_NAME) throw new Error('「手动添加」是常驻收藏夹，不能删除');
    const [col] = current.collections.splice(index, 1);
    col.poi_ids.forEach((pid) => {
      pruneIfUnused(pid);
    });
    save();
    return col;
  }

  function setMembership(entry, sourceMap, city, collectionId, on) {
    const col = collection(collectionId);
    if (!col) throw new Error('收藏夹不存在');
    const id = resolvePlaceId(entry);
    if (on) upsert(entry, sourceMap, city);
    const i = col.poi_ids.indexOf(id);
    if (on && i === -1) col.poi_ids.push(id);
    if (!on && i !== -1) {
      col.poi_ids.splice(i, 1);
      pruneIfUnused(id);
    }
    save();
    return !!on;
  }

  function snapshotPlace(place, fallbackId) {
    if (!place || typeof place !== 'object') return null;
    const name = String(place.name || place.display_name || '').trim();
    if (!name) return null;
    const pid = String(place.placeId || place.poi_id || fallbackId || '').trim() || placeId({ name });
    return {
      placeId: pid,
      name,
      city: String(place.city || ''),
      adname: String(place.adname || ''),
      lng: num(place.lng),
      lat: num(place.lat),
      category: String(place.category || '其他'),
      subtype: String(place.subtype || ''),
      address: String(place.address || place.adname || ''),
      note: String(place.note || ''),
      poi_id: String(place.poi_id || ''),
      manual: !!place.manual,
      source_label: String(place.source_label || (place.manual ? '手动添加' : '')),
      source_map: String(place.source_map || (place.sources && place.sources[0] && place.sources[0].id) || ''),
      imported: !!place.imported,
    };
  }

  function migrateCollectionRoutes() {
    let changed = false;
    const hasRoutes = current.routes.length > 0;
    current.collections.forEach((col) => {
      const order = col.route && Array.isArray(col.route.order) ? col.route.order : [];
      if (!hasRoutes && order.length >= 2) {
        const entries = [];
        const seen = new Set();
        order.forEach((id) => {
          const entry = snapshotPlace(current.places[id], id);
          if (entry && !seen.has(entry.placeId)) {
            seen.add(entry.placeId);
            entries.push(entry);
          }
        });
        if (entries.length >= 2) {
          current.routes.push({
            id: uid(),
            name: col.name || '收藏路线',
            color: col.color,
            created_at: col.created_at || new Date().toISOString(),
            updated_at: new Date().toISOString(),
            entries,
          });
          changed = true;
        }
      }
      if ('route' in col) {
        delete col.route;
        changed = true;
      }
    });
    if (changed) save();
  }

  function routes() { return current.routes; }

  function route(id) {
    return current.routes.find((r) => r.id === id) || null;
  }

  function nextRouteColor() {
    const used = new Set(current.routes.map((r) => r.color));
    return COLORS.find((c) => !used.has(c)) || COLORS[current.routes.length % COLORS.length];
  }

  function touchRoute(r) {
    r.updated_at = new Date().toISOString();
  }

  function createRoute(name, opts) {
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('路线名称不能为空');
    const o = opts || {};
    const r = {
      id: uid(),
      name: trimmed,
      color: /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : nextRouteColor(),
      collectionId: String(o.collectionId || ''),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      start_date: '',
      entries: [],
      order: [],
    };
    current.routes.unshift(r);
    save();
    return r;
  }

  function renameRoute(id, name) {
    const r = route(id);
    if (!r) throw new Error('路线不存在');
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('路线名称不能为空');
    r.name = trimmed;
    touchRoute(r);
    save();
    return r;
  }

  function setRouteStartDate(id, value) {
    const r = route(id);
    if (!r) return null;
    r.start_date = /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '';
    touchRoute(r);
    save();
    return r;
  }

  function deleteRoute(id) {
    const index = current.routes.findIndex((r) => r.id === id);
    if (index === -1) throw new Error('路线不存在');
    const [r] = current.routes.splice(index, 1);
    save();
    return r;
  }

  function addRoutePlaces(routeId, places) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    (Array.isArray(places) ? places : []).forEach((place) => {
      const entry = snapshotPlace(place, place && place.placeId);
      if (!entry) return;
      const twin = r.entries.find((existing) => existing.placeId === entry.placeId || placeMatches(existing, entry));
      if (twin) {
        mergeStoredPlace(twin, entry);
        return;
      }
      r.entries.push(entry);
    });
    touchRoute(r);
    save();
    return r;
  }

  function insertRoutePlaceAt(routeId, place, index) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    const raw = typeof place === 'string'
      ? Object.assign({ placeId: place }, current.places[place] || {})
      : place;
    const entry = snapshotPlace(raw, raw && raw.placeId);
    if (!entry) return r;
    const twin = r.entries.find((e) => e.placeId === entry.placeId || placeMatches(e, entry));
    if (twin) {
      mergeStoredPlace(twin, entry);
      return r;
    }
    const at = Math.max(0, Math.min(r.entries.length, Number.isInteger(index) ? index : r.entries.length));
    r.entries.splice(at, 0, entry);
    touchRoute(r);
    save();
    return r;
  }

  function appendToRouteOrder(routeId, placeIdValue) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    if (!r.entries.some((e) => e.placeId === placeIdValue)) return r;
    if (!r.order.includes(placeIdValue)) r.order.push(placeIdValue);
    touchRoute(r);
    save();
    return r;
  }

  function removeFromRouteOrder(routeId, placeIdValue) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    r.order = r.order.filter((id) => id !== placeIdValue);
    touchRoute(r);
    save();
    return r;
  }

  function clearRouteOrder(routeId) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    r.order = [];
    touchRoute(r);
    save();
    return r;
  }

  function setRouteOrder(routeId, ids) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    const entryIds = new Set(r.entries.map((e) => e.placeId));
    r.order = [...new Set((Array.isArray(ids) ? ids : [])
      .filter((id) => typeof id === 'string' && entryIds.has(id)))];
    touchRoute(r);
    save();
    return r;
  }

  function moveRoutePlaceTo(routeId, placeIdValue, index) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    const from = r.order.indexOf(placeIdValue);
    if (from === -1) return r;
    const target = Math.max(0, Math.min(r.order.length - 1, Number(index)));
    if (!Number.isFinite(target)) return r;
    r.order.splice(from, 1);
    const at = Math.max(0, Math.min(r.order.length, target));
    r.order.splice(at, 0, placeIdValue);
    touchRoute(r);
    save();
    return r;
  }

  function removeRoutePlace(routeId, placeIdValue) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    r.entries = r.entries.filter((e) => e.placeId !== placeIdValue);
    r.order = r.order.filter((id) => id !== placeIdValue);
    touchRoute(r);
    save();
    return r;
  }

  function moveRoutePlace(routeId, placeIdValue, delta) {
    const r = route(routeId);
    if (!r) throw new Error('路线不存在');
    const from = r.order.indexOf(placeIdValue);
    if (from === -1) return r;
    const to = Math.max(0, Math.min(r.order.length - 1, from + delta));
    if (to === from) return r;
    const [id] = r.order.splice(from, 1);
    r.order.splice(to, 0, id);
    touchRoute(r);
    save();
    return r;
  }

  function localMaps() {
    return current.maps;
  }

  function localMap(id) {
    return current.maps.find((m) => m.id === id) || null;
  }

  function touchLocalMap(m) {
    m.updated_at = new Date().toISOString();
  }

  function createLocalMap(name, opts) {
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('地图名称不能为空');
    const o = opts || {};
    const entries = [];
    (Array.isArray(o.entries) ? o.entries : []).forEach((place) => {
      const entry = snapshotPlace(place, place && place.placeId);
      if (!entry) return;
      const twin = entries.find((existing) => existing.placeId === entry.placeId || placeMatches(existing, entry));
      if (twin) {
        mergeStoredPlace(twin, entry);
        return;
      }
      entries.push(entry);
    });
    const m = {
      id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      name: trimmed,
      color: /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : COLORS[current.maps.length % COLORS.length],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      source_collection: String(o.collectionId || ''),
      source_route: String(o.routeId || ''),
      entries,
    };
    current.maps.unshift(m);
    save();
    return m;
  }

  function renameLocalMap(id, name) {
    const m = localMap(id);
    if (!m) throw new Error('地图不存在');
    const trimmed = String(name || '').trim();
    if (!trimmed) throw new Error('地图名称不能为空');
    m.name = trimmed;
    touchLocalMap(m);
    save();
    return m;
  }

  function deleteLocalMap(id) {
    const index = current.maps.findIndex((m) => m.id === id);
    if (index === -1) throw new Error('地图不存在');
    const [m] = current.maps.splice(index, 1);
    save();
    return m;
  }

  function addLocalMapPlaces(id, places) {
    const m = localMap(id);
    if (!m) throw new Error('地图不存在');
    (Array.isArray(places) ? places : []).forEach((place) => {
      const entry = snapshotPlace(place, place && place.placeId);
      if (!entry) return;
      const twin = m.entries.find((existing) => existing.placeId === entry.placeId || placeMatches(existing, entry));
      if (twin) {
        mergeStoredPlace(twin, entry);
        return;
      }
      m.entries.push(entry);
    });
    touchLocalMap(m);
    save();
    return m;
  }

  function removeLocalMapPlace(id, placeIdValue) {
    const m = localMap(id);
    if (!m) throw new Error('地图不存在');
    m.entries = m.entries.filter((e) => e.placeId !== placeIdValue);
    touchLocalMap(m);
    save();
    return m;
  }

  function mapAdditions(mapIdValue) {
    const key = String(mapIdValue || '');
    if (!key || !current.map_extras) return [];
    return current.map_extras[key] || [];
  }

  function addMapAddition(mapIdValue, placeIdValue) {
    const key = String(mapIdValue || '');
    const pid = String(placeIdValue || '');
    if (!key) throw new Error('地图不存在');
    const place = current.places[pid];
    if (!place) throw new Error('地点不存在');
    current.map_extras = current.map_extras || {};
    const list = current.map_extras[key] || [];
    if (!list.some((entry) => entry.placeId === pid)) {
      list.push({
        placeId: pid,
        name: String(place.name || ''),
        city: String(place.city || ''),
        adname: String(place.adname || ''),
        lng: num(place.lng),
        lat: num(place.lat),
        category: String(place.category || '其他'),
        subtype: '',
        address: String(place.address || ''),
        note: String(place.note || ''),
        poi_id: String(place.poi_id || ''),
        manual: !!place.manual,
        source_label: String(place.source_label || '手动添加'),
        source_map: '',
        imported: false,
      });
      current.map_extras[key] = list;
      save();
    }
    return list;
  }

  function removeMapAddition(mapIdValue, placeIdValue) {
    const key = String(mapIdValue || '');
    const pid = String(placeIdValue || '');
    if (!key || !current.map_extras || !current.map_extras[key]) return false;
    const before = current.map_extras[key].length;
    const next = current.map_extras[key].filter((entry) => entry.placeId !== pid);
    if (next.length === before) return false;
    if (next.length) current.map_extras[key] = next;
    else delete current.map_extras[key];
    save();
    return true;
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
    const id = resolvePlaceId(entryOrId);
    let removed = 0;
    current.collections.forEach((c) => {
      const i = c.poi_ids.indexOf(id);
      if (i !== -1) {
        c.poi_ids.splice(i, 1);
        removed += 1;
      }
    });
    pruneIfUnused(id);
    save();
    return removed;
  }

  function removeFromCollections(id, collectionIds) {
    id = resolvePlaceId(id);
    const cols = collectionIds && collectionIds.length
      ? current.collections.filter((c) => collectionIds.includes(c.id))
      : current.collections;
    cols.forEach((c) => {
      const i = c.poi_ids.indexOf(id);
      if (i !== -1) c.poi_ids.splice(i, 1);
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
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `travel-library-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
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

  function sanitizeNote(note) {
    if (!note || typeof note.id !== 'string' || !note.id) return null;
    const images = Array.isArray(note.images)
      ? note.images
        .filter((img) => img && typeof img.data === 'string' && /^data:image\//i.test(img.data))
        .map((img) => ({
          id: String(img.id || `img${Math.random().toString(36).slice(2, 8)}`),
          data: img.data,
        }))
      : [];
    const text = String(note.text || '').slice(0, 2000);
    if (!text && !images.length) return null;
    return { id: note.id, text, images, updated: Number(note.updated) || Date.now() };
  }

  function sanitizeNotes(raw) {
    return (Array.isArray(raw) ? raw : []).map(sanitizeNote).filter(Boolean);
  }

  function exportJSON(name, notes) {
    const payload = Object.assign({}, current);
    const list = sanitizeNotes(notes);
    if (list.length) payload.notes = list;
    const text = JSON.stringify(payload, null, 2);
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
      <h3>导出数据备份</h3>
      <p class="dialog-hint">包含收藏夹、路线、手动添加的地点和「我的备注」里的文字与图片。文件只保存在你的设备上，不会上传。</p>
      <div class="export-summary" id="exportSummary"></div>
      <p class="export-notes-hint" id="exportNotesHint"></p>
      <label class="export-name-label" for="exportName">文件名<span>（.json 会自动补上）</span></label>
      <input id="exportName" class="export-name" type="text" maxlength="80" autocomplete="off" spellcheck="false">
      <div class="dialog-actions">
        <button class="tool-btn" type="button" data-role="cancel">取消</button>
        <button class="primary-btn" type="button" data-role="confirm">导出</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-role="cancel"]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.querySelector('[data-role="confirm"]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const name = dlg.querySelector('#exportName').value;
      btn.disabled = true;
      btn.textContent = '打包中…';
      try {
        const notes = dlg._notesReady ? await dlg._notesReady : [];
        dlg.close();
        exportJSON(name, notes);
      } finally {
        btn.disabled = false;
        btn.textContent = '导出';
      }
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
    const summary = dlg.querySelector('#exportSummary');
    const hint = dlg.querySelector('#exportNotesHint');
    summary.innerHTML =
      `<span class="chip"><b>${current.collections.length}</b> 个收藏夹</span>`
      + `<span class="chip"><b>${totalCollected()}</b> 个地点</span>`
      + (current.routes.length ? `<span class="chip"><b>${current.routes.length}</b> 条路线</span>` : '')
      + (current.maps.length ? `<span class="chip"><b>${current.maps.length}</b> 张我的地图</span>` : '');
    hint.textContent = '';
    dlg._notes = [];
    dlg._notesReady = null;
    if (global.PlaceNotes && global.PlaceNotes.getAll) {
      dlg._notesReady = global.PlaceNotes.getAll().then((list) => {
        const notes = sanitizeNotes(list);
        dlg._notes = notes;
        const images = notes.reduce((sum, note) => sum + note.images.length, 0);
        if (notes.length) {
          summary.insertAdjacentHTML('beforeend',
            `<span class="chip"><b>${notes.length}</b> 条备注</span>`
            + (images ? `<span class="chip"><b>${images}</b> 张图片</span>` : ''));
          hint.textContent = images ? '备注图片会让文件变大，备份可能需要几秒。' : '';
        }
        return notes;
      }).catch(() => []);
    }
    const input = dlg.querySelector('#exportName');
    input.value = exportFileName();
    dlg.showModal();
    input.focus();
    input.select();
  }

  function parseLibrary(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('不是有效的 JSON 文件');
    }
    validate(data);
    return { data: normalize(data), notes: sanitizeNotes(data.notes) };
  }

  function markAllImported(lib) {
    Object.keys(lib.places).forEach((id) => { lib.places[id].imported = true; });
    lib.collections.forEach((col) => { col.imported = true; });
    lib.routes.forEach((route) => {
      route.imported = true;
      route.entries.forEach((entry) => { entry.imported = true; });
    });
    lib.maps.forEach((map) => {
      map.imported = true;
      map.entries.forEach((entry) => { entry.imported = true; });
    });
  }

  function mergeImported(lib, incoming) {
    Object.keys(incoming.places).forEach((id) => {
      const source = incoming.places[id];
      const target = lib.places[id];
      if (!target) {
        lib.places[id] = Object.assign({}, source, { imported: true });
        return;
      }
      ['name', 'city', 'adname', 'category', 'address', 'source_map', 'note', 'poi_id', 'source_label'].forEach((key) => {
        if (!target[key] && source[key]) target[key] = source[key];
      });
      if (target.lng == null && source.lng != null) target.lng = source.lng;
      if (target.lat == null && source.lat != null) target.lat = source.lat;
      if (source.manual) target.manual = true;
    });

    incoming.collections.forEach((source) => {
      const target = lib.collections.find((col) => col.id === source.id);
      if (!target) {
        lib.collections.push(Object.assign({}, source, { imported: true }));
        return;
      }
      source.poi_ids.forEach((id) => {
        if (!target.poi_ids.includes(id)) target.poi_ids.push(id);
      });
      if (!target.name && source.name) target.name = source.name;
    });

    incoming.routes.forEach((source) => {
      const target = lib.routes.find((route) => route.id === source.id);
      if (!target) {
        lib.routes.push(Object.assign({}, source, { imported: true }));
        return;
      }
      const seen = new Set(target.entries.map((entry) => entry.placeId));
      source.entries.forEach((entry) => {
        if (seen.has(entry.placeId)) return;
        seen.add(entry.placeId);
        target.entries.push(entry);
      });
      if (!Array.isArray(target.order)) target.order = [];
      source.order.forEach((id) => {
        if (!target.order.includes(id)) target.order.push(id);
      });
      touchRoute(target);
    });

    incoming.maps.forEach((source) => {
      const target = lib.maps.find((map) => map.id === source.id);
      if (!target) {
        lib.maps.push(Object.assign({}, source, { imported: true }));
        return;
      }
      const seen = new Set(target.entries.map((entry) => entry.placeId));
      source.entries.forEach((entry) => {
        if (seen.has(entry.placeId)) return;
        seen.add(entry.placeId);
        target.entries.push(entry);
      });
      touchLocalMap(target);
    });
  }

  function importLibrary(parsed, opts) {
    const incoming = parsed && parsed.data;
    if (!incoming) throw new Error('没有可导入的数据');
    if (opts && opts.mode === 'replace') {
      current = incoming;
      markAllImported(current);
    } else {
      mergeImported(current, incoming);
    }
    migrateCollectionRoutes();
    migrateDefaultCollections();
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

  global.TravelLibrary = {
    KEY,
    VERSION,
    DEFAULT_NAME,
    MANUAL_NAME,
    get,
    save,
    placeId,
    collections,
    collection,
    collectionsOf,
    realCollectionsOf,
    isCollected,
    isDefaultCollection,
    isManualCollection,
    migrateDefaultCollections,
    toggle,
    upsert,
    upsertMany,
    defaultCollection,
    addToCollection,
    createCollection,
    renameCollection,
    deleteCollection,
    setMembership,
    routes,
    route,
    createRoute,
    renameRoute,
    setRouteStartDate,
    deleteRoute,
    addRoutePlaces,
    insertRoutePlaceAt,
    appendToRouteOrder,
    removeFromRouteOrder,
    clearRouteOrder,
    setRouteOrder,
    moveRoutePlaceTo,
    removeRoutePlace,
    moveRoutePlace,
    localMaps,
    localMap,
    createLocalMap,
    renameLocalMap,
    deleteLocalMap,
    addLocalMapPlaces,
    removeLocalMapPlace,
    mapAdditions,
    addMapAddition,
    removeMapAddition,
    addManualPlace,
    removeEverywhere,
    removeFromCollections,
    totalCollected,
    exportJSON,
    openExportDialog,
    parseLibrary,
    importLibrary,
    migrateLegacy,
  };
})(window);
