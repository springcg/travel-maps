/* 攻略数据：索引、跨图地点合并、地点快照回退、高德链接。 */
(function (global) {
  'use strict';

  const { num, spatialOrder } = global.TravelCore;
  const FILL_FIELDS = ['address', 'adname', 'category', 'subtype', 'note', 'poi_id', 'display_name', 'original_name'];

  function amapUrl(place, opts) {
    if (!place) return '';
    const native = !opts || opts.native !== false ? 1 : 0;
    if (place.poi_id && !place.manual) {
      return `https://uri.amap.com/poidetail?poiid=${encodeURIComponent(place.poi_id)}&src=travel-viewer&callnative=${native}`;
    }
    if (Number.isFinite(place.lng) && Number.isFinite(place.lat)) {
      return `https://uri.amap.com/marker?position=${place.lng},${place.lat}`
        + `&name=${encodeURIComponent(place.name || '')}&src=travel-viewer&callnative=${native}`;
    }
    return place.link || '';
  }

  function placeKey(entry) {
    const lib = global.TravelLibrary;
    if (lib && lib.placeId) return lib.placeId(entry);
    if (entry && entry.poi_id) return String(entry.poi_id);
    return 'name:' + String((entry && entry.name) || '').trim();
  }

  async function loadIndex() {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function loadAllPlaces() {
    const index = await loadIndex();
    const maps = (index.maps || []).filter((m) => !m.private && m.file);
    const places = new Map();
    const titles = new Map();

    await Promise.all(maps.map(async (meta, mi) => {
      try {
        const res = await fetch(`data/${meta.file}`, { cache: 'no-cache' });
        if (!res.ok) return;
        const doc = await res.json();
        const title = meta.title || doc.title || meta.city || doc.city || meta.id;
        titles.set(meta.id, title);
        const city = doc.city || meta.city || '';

        const flat = [];
        (doc.groups || []).forEach((group) => {
          (group.entries || []).forEach((entry) => {
            if (entry && entry.name) flat.push(entry);
          });
        });
        let ordered = flat;
        const routeOrder = Array.isArray(doc.route && doc.route.order) ? doc.route.order : [];
        if (routeOrder.length) {
          const byId = new Map(flat.map((entry) => [placeKey(entry), entry]));
          const used = new Set();
          const head = [];
          routeOrder.forEach((id) => {
            const entry = byId.get(String(id));
            if (entry && !used.has(String(id))) {
              head.push(entry);
              used.add(String(id));
            }
          });
          ordered = head.concat(flat.filter((entry) => !used.has(placeKey(entry))));
        } else {
          ordered = spatialOrder(flat);
        }
        const guideNoById = new Map(ordered.map((entry, index) => [placeKey(entry), index + 1]));

        (doc.groups || []).forEach((group, gi) => {
          (group.entries || []).forEach((entry, ei) => {
            if (!entry || !entry.name) return;
            const id = placeKey(entry);
            const guideNo = guideNoById.get(id) || null;
            const source = { id: meta.id, title };
            const found = places.get(id);
            if (found) {
              if (!found.sources.some((s) => s.id === meta.id)) found.sources.push(source);
              found.guide_nos[meta.id] = guideNo;
              if (!Number.isFinite(found.guide_no) || mi < (found._guideMi ?? Infinity)) {
                found.guide_no = guideNo;
                found.guide_map = meta.id;
                found._guideMi = mi;
              }
              FILL_FIELDS.forEach((key) => {
                if ((found[key] == null || found[key] === '') && entry[key] != null && entry[key] !== '') {
                  found[key] = entry[key];
                }
              });
              if (!Number.isFinite(found.lng) && num(entry.lng) !== null && num(entry.lat) !== null) {
                found.lng = num(entry.lng);
                found.lat = num(entry.lat);
              }
              if (!found.city && city) found.city = city;
              return;
            }
            places.set(id, Object.assign({}, entry, {
              placeId: id,
              lng: num(entry.lng),
              lat: num(entry.lat),
              city: entry.city || city,
              sources: [source],
              guide_no: guideNo,
              guide_map: meta.id,
              guide_nos: { [meta.id]: guideNo },
              _guideMi: mi,
              _ord: [mi, gi, ei],
            }));
          });
        });
      } catch (err) {
        console.warn('读取地图失败', meta.id, err);
      }
    }));

    const sorted = [...places.values()].sort((a, b) => (
      a._ord[0] - b._ord[0] || a._ord[1] - b._ord[1] || a._ord[2] - b._ord[2]
    ));
    const list = global.TravelCore && global.TravelCore.dedupePlaces
      ? global.TravelCore.dedupePlaces(sorted)
      : sorted;
    const merged = new Map(list.map((place) => [place.placeId, place]));
    return { site: index, maps, places: merged, list, titles };
  }

  function resolvePlace(id, ctx) {
    const found = ctx.places && ctx.places.get(id);
    if (found) return found;

    const stored = ctx.lib && ctx.lib.get().places[id];
    if (stored) {
      const mapId = stored.source_map || '';
      return Object.assign({}, stored, {
        placeId: id,
        lng: num(stored.lng),
        lat: num(stored.lat),
        sources: mapId
          ? [{ id: mapId, title: (ctx.titles && ctx.titles.get(mapId)) || mapId }]
          : [],
      });
    }
    return {
      placeId: id,
      name: id.startsWith('name:') ? id.slice(5) : id,
      category: '其他',
      lng: null,
      lat: null,
      sources: [],
    };
  }

  global.TravelData = { loadIndex, loadAllPlaces, resolvePlace, amapUrl };
})(window);
