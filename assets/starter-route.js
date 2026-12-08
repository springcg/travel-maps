/* 首次访问时给本机放入示例路线、示例收藏夹和「手动添加」收藏夹。 */
(function (global) {
  'use strict';

  const ROUTE_KEY = 'travel-route-seed:v2';
  const COLLECTION_KEY = 'travel-collection-seed:v1';
  const COLLECTION_NAME = '郑州一日游';

  function flagged(key) {
    try { return localStorage.getItem(key) === '1'; } catch (err) { return true; }
  }

  function mark(key) {
    try { localStorage.setItem(key, '1'); } catch (err) {}
  }

  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function ensure() {
    const LIB = global.TravelLibrary;
    if (!LIB) return false;
    const manualName = LIB.MANUAL_NAME || '手动添加';
    const needManual = !LIB.collections().some((col) => col.name === manualName);
    const configNeeded = !flagged(ROUTE_KEY) || !flagged(COLLECTION_KEY);
    if (!configNeeded && !needManual) return false;
    try {
      if (configNeeded) {
        const cfg = await getJson('data/showcase.json');
        if (!cfg || !cfg.map) return false;
        const spec = cfg.route || {};
        const routeTitle = String(spec.title || cfg.title || '示例路线');
        // 已有别的路线时也要补上示例路线，首页只认这一条。
        const needRoute = !flagged(ROUTE_KEY) && !LIB.routes().some((route) => route.name === routeTitle);
        const needCollection = !flagged(COLLECTION_KEY)
          && !LIB.collections().some((col) => col.name === COLLECTION_NAME);
        if (needRoute || needCollection) {
          const doc = await getJson(`data/maps/${encodeURIComponent(cfg.map)}.json`);
          const index = new Map();
          const places = [];
          (doc.groups || []).forEach((group) => {
            (group.entries || []).forEach((entry) => {
              const lng = Number(entry.lng);
              const lat = Number(entry.lat);
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
              index.set(String(entry.id), places.length);
              places.push({
                name: entry.name,
                city: entry.city || doc.city || '',
                adname: entry.adname || '',
                lng,
                lat,
                category: entry.category || '其他',
                address: entry.address || '',
              });
            });
          });
          if (!places.length) return false;

          const ids = LIB.upsertMany(places);
          const order = (Array.isArray(spec.order) ? spec.order : [])
            .map((pid) => {
              const i = index.get(String(pid));
              return i === undefined ? '' : ids[i];
            })
            .filter(Boolean);

          if (needRoute) {
            const route = LIB.createRoute(routeTitle, { color: spec.color });
            LIB.addRoutePlaces(route.id, places.map((place, i) => ({ ...place, placeId: ids[i] })));
            if (order.length) LIB.setRouteOrder(route.id, order);
          }
          if (needCollection) {
            const col = LIB.createCollection(COLLECTION_NAME);
            LIB.addToCollection(order.length ? order : ids, col.id);
          }
        }
        mark(ROUTE_KEY);
        mark(COLLECTION_KEY);
      }
      if (needManual) LIB.createCollection(manualName);
      return true;
    } catch (err) {
      return false;
    }
  }

  global.TravelStarterRoute = { ensure };
})(window);
