const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const LIB = window.TravelLibrary;
const CAT_SLUG = { '美食': 'food', '景点': 'sight', '住宿': 'stay' };
const catSlug = (category) => CAT_SLUG[category] || 'other';
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
const hasCoords = (p) => isNum(p.lat) && isNum(p.lng);

let migrated = 0;
try { migrated = LIB ? LIB.migrateLegacy() : 0; } catch (e) { migrated = 0; }

let map = null;
let cluster = null;
let active = null;
const live = {};
const mapTitles = {};

function activeCollections() {
  const cols = LIB.collections();
  if (active === null) return cols;
  return cols.filter((c) => active.has(c.id));
}

function idsFor(cols) {
  const set = new Set();
  cols.forEach((c) => c.poi_ids.forEach((id) => set.add(id)));
  return [...set];
}

function allIds() {
  return idsFor(LIB.collections());
}

function resolvePlace(id) {
  const snap = LIB.get().places[id] || {};
  const l = live[id] || {};
  const p = Object.assign({}, snap, l);
  p.id = id;
  p.name = l.name || snap.name || id;
  p.category = l.category || snap.category || '';
  p.address = l.address || snap.address || '';
  p.note = l.note || snap.note || '';
  p.city = l.city || snap.city || '';
  p.source_map = l.source_map || snap.source_map || '';
  p.lat = isNum(l.lat) ? l.lat : snap.lat;
  p.lng = isNum(l.lng) ? l.lng : snap.lng;
  return p;
}

function renderChips() {
  const cols = LIB.collections();
  const chips = [
    `<button type="button" class="col-chip${active === null ? ' active' : ''}" data-col="__all__">全部 <b>${allIds().length}</b></button>`
  ];
  cols.forEach((c) => {
    const on = active !== null && active.has(c.id);
    chips.push(`<button type="button" class="col-chip${on ? ' active' : ''}" data-col="${esc(c.id)}">`
      + `${esc(c.name)} <b>${new Set(c.poi_ids).size}</b></button>`);
  });
  const root = $('#collectionChips');
  root.innerHTML = chips.join('');
  root.querySelectorAll('.col-chip').forEach((btn) => {
    btn.addEventListener('click', () => onChip(btn.dataset.col));
  });
}

function onChip(key) {
  if (key === '__all__') {
    active = null;
  } else if (active === null) {
    active = new Set([key]);
  } else if (active.has(key)) {
    active.delete(key);
    if (!active.size) active = null;
  } else {
    active.add(key);
  }
  renderChips();
  renderPlaces();
}

function popupHtml(p) {
  const slug = catSlug(p.category);
  const url = p.poi_id
    ? `https://uri.amap.com/poidetail?poiid=${encodeURIComponent(p.poi_id)}&src=travel-viewer&callnative=1`
    : (p.link || '');
  const source = mapTitles[p.source_map] || p.source_map || '';
  return `<div class="pop">
    <div class="pop-top">
      <span class="pin pin-${slug}"></span>
      <div><h3>${esc(p.name)}</h3></div>
    </div>
    <div class="tag">${esc(p.category || '其他')}</div>
    <div class="addr">${esc(p.address || '')}</div>
    ${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}
    ${source ? `<div class="muted">来源攻略：${esc(source)}</div>` : ''}
    ${url ? `<a class="link" href="${esc(url)}" target="_blank" rel="noopener">在高德打开 →</a>` : ''}
    <button class="pop-remove" type="button" data-id="${esc(p.id)}">从收藏夹移除</button>
  </div>`;
}

function makeMarker(p) {
  const slug = catSlug(p.category);
  const icon = L.divIcon({
    className: 'pin-wrap',
    html: `<span class="pin pin-${slug}"></span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -16],
  });
  const marker = L.marker([p.lat, p.lng], { icon, title: p.name });
  marker.bindPopup(popupHtml(p), { maxWidth: 320 });
  marker.on('popupopen', (ev) => {
    const el = ev.popup.getElement();
    const btn = el && el.querySelector('.pop-remove');
    if (!btn) return;
    btn.addEventListener('click', () => {
      LIB.removeFromCollections(p.id, active === null ? null : [...active]);
      renderChips();
      renderPlaces();
    });
  });
  return marker;
}

function renderPlaces() {
  if (!map || !cluster) return;
  cluster.clearLayers();
  const places = idsFor(activeCollections()).map(resolvePlace);
  const located = places.filter(hasCoords);
  const missing = places.length - located.length;

  $('#placesMeta').textContent = `${places.length} 个收藏 · ${located.length} 个已定位`;
  $('#noCoord').textContent = missing ? `${missing} 个收藏没有坐标，未显示在地图上` : '';
  $('#placesEmpty').hidden = places.length > 0;

  located.forEach((p) => cluster.addLayer(makeMarker(p)));

  if (located.length === 1) {
    map.setView([located[0].lat, located[0].lng], 13);
  } else if (located.length > 1) {
    map.fitBounds(L.latLngBounds(located.map((p) => [p.lat, p.lng])).pad(0.18));
  } else {
    map.setView([35, 105], 4);
  }
}

async function loadLive() {
  let index;
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (!res.ok) return;
    index = await res.json();
  } catch (e) {
    return;
  }
  const maps = (index.maps || []).filter((m) => !m.private);
  maps.forEach((m) => { mapTitles[m.id] = m.title || m.city || m.id; });
  await Promise.all(maps.map(async (m) => {
    if (!m.file) return;
    try {
      const res = await fetch('data/' + m.file, { cache: 'no-cache' });
      if (!res.ok) return;
      const doc = await res.json();
      const city = doc.city || m.city || '';
      (doc.groups || []).forEach((g) => (g.entries || []).forEach((e) => {
        const id = LIB.placeId(e);
        live[id] = Object.assign({}, e, { source_map: m.id, city });
      }));
    } catch (e) {}
  }));
}

function hydrateStored() {
  const places = LIB.get().places;
  let changed = false;
  Object.keys(live).forEach((id) => {
    if (!places[id]) return;
    LIB.upsert(live[id], live[id].source_map, live[id].city);
    changed = true;
  });
  if (changed) LIB.save();
}

function initMap() {
  if (typeof L === 'undefined') {
    $('#placesMeta').textContent = '地图组件加载失败，请检查网络后刷新';
    return;
  }
  map = L.map('placesMap', {
    zoomControl: true,
    scrollWheelZoom: true,
    zoomSnap: 0.1,
  }).setView([35, 105], 4);

  const gaode = L.tileLayer(
    'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    { subdomains: '1234', maxZoom: 19, attribution: '© 高德地图' }
  );
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap contributors'
  });
  gaode.addTo(map);
  L.control.layers({ '高德地图': gaode, 'OpenStreetMap': osm }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 46 });
  map.addLayer(cluster);
}

async function boot() {
  if (!LIB) {
    $('#placesMeta').textContent = '收藏数据加载失败，请刷新重试';
    return;
  }
  initMap();
  renderChips();
  renderPlaces();
  LIB.bindIO('#libExport', '#libImport');

  await loadLive();
  hydrateStored();
  renderChips();
  renderPlaces();
}

boot();
