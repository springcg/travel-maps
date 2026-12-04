/* 所有地点：汇总所有公开攻略地图的地点，检索 + 地图 + 收藏入口。 */
(() => {
  'use strict';

  const { esc, $, $$, hasCoord } = window.TravelCore;
  const { CAT_ORDER, catSlug, pinHtml } = window.TravelCategories;
  const { amapUrl } = window.TravelData;

  const LIB = window.TravelLibrary;
  if (!LIB) {
    $('#allMeta').textContent = '收藏数据脚本未加载，请刷新页面重试。';
    return;
  }
  LIB.migrateLegacy();

  const state = {
    q: '',
    cats: new Set(),
    source: 'all',
    places: [],
    visible: [],
    byId: new Map(),
    markerById: new Map(),
    indexMaps: [],
    numbers: new Map(),
  };

  let map = null;
  let searchTimer = 0;

  function sourceTag(title) {
    return `<span class="all-tag">${esc(title)}</span>`;
  }

  function collectionTags(cols) {
    return window.TravelCollectionsUI.chips(cols);
  }

  function starLabel(count) {
    return window.TravelCollectionsUI.starLabel(count);
  }

  function numbersFor(places) {
    const groups = new Map();
    places.forEach((place) => {
      const title = (place.sources || [])[0]?.title || place.city || '未分类攻略';
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(place);
    });
    const numbers = new Map();
    let n = 1;
    groups.forEach((items) => items.forEach((place) => {
      numbers.set(place.placeId, n);
      n += 1;
    }));
    return numbers;
  }

  function placeRow(place) {
    const cols = LIB.collectionsOf(place.placeId);
    const amap = amapUrl(place);
    const srcs = (place.sources || []).slice(1).map((s) => sourceTag(s.title)).join('');
    const sub = [place.category || '其他', place.subtype, place.address].filter(Boolean).map(esc).join(' · ');
    const no = state.numbers.get(place.placeId);
    const manual = place.manual ? '<span class="manual-tag">手动添加</span>' : '';
    return `<article class="all-row" data-pid="${esc(place.placeId)}">
      <span class="all-no" style="background:var(--${catSlug(place.category)})">${no || ''}</span>
      <div class="all-row-main">
        <strong>${esc(place.name)}</strong>${manual}
        <small>${sub || '暂无地址'}</small>
        <div class="all-tags"><span class="all-src-tags">${srcs}</span><span class="all-col-tags">${collectionTags(cols)}</span></div>
      </div>
      <div class="all-row-actions">
        <button class="mark${cols.length ? ' done' : ''}" type="button" data-act="collect" title="收藏到收藏夹">${starLabel(cols.length)}</button>
        ${amap ? `<a class="pl-btn" href="${esc(amap)}" target="_blank" rel="noopener" title="在高德打开">高德</a>` : ''}
      </div>
    </article>`;
  }

  function popupHtml(place) {
    return window.TravelPopup.place(place, { lib: LIB, action: 'collect', actionLabel: '收藏夹' });
  }

  async function loadAll() {
    const loaded = await window.TravelData.loadAllPlaces();
    state.indexMaps = loaded.maps;
    state.byId = loaded.places;
    state.places = loaded.list;
  }

  function filtered() {
    const q = state.q.trim().toLowerCase();
    return state.places.filter((place) => {
      if (state.cats.size && !state.cats.has(place.category || '其他')) return false;
      if (state.source !== 'all' && !(place.sources || []).some((s) => s.id === state.source)) return false;
      if (!q) return true;
      const hay = [
        place.name, place.display_name, place.original_name, place.category, place.subtype,
        place.address, place.adname, place.note, (place.sources || []).map((s) => s.title).join(' '),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function renderList(places) {
    const wrap = $('#allList');
    if (!places.length) {
      wrap.innerHTML = '<div class="all-empty">没有匹配的地点。<span>换个关键词，或取消类型筛选。</span></div>';
      return;
    }
    const groups = new Map();
    places.forEach((place) => {
      const title = (place.sources || [])[0]?.title || place.city || '未分类攻略';
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(place);
    });
    wrap.innerHTML = [...groups.entries()].map(([title, items]) => `<section class="all-group">
      <div class="all-group-head"><h2>${esc(title)}</h2><span>${items.length} 个</span></div>
      ${items.map(placeRow).join('')}
    </section>`).join('');

    $$('.all-row', wrap).forEach((row) => {
      const place = state.byId.get(row.dataset.pid);
      if (!place) return;
      row.addEventListener('click', (ev) => {
        if (ev.target.closest('button, a')) return;
        locate(place);
      });
      row.querySelector('[data-act="collect"]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openDialog(place);
      });
    });
  }

  function renderMap(places, fit) {
    if (!map) return;
    state.markerById.forEach((marker) => map.removeLayer(marker));
    state.markerById.clear();
    const points = [];

    places.filter(hasCoord).forEach((place) => {
      const icon = L.divIcon({
        className: 'pin-wrap',
        html: pinHtml(place, { number: state.numbers.get(place.placeId) }),
        iconSize: [34, 34],
        iconAnchor: [17, 17],
        popupAnchor: [0, -18],
      });
      const marker = L.marker([place.lat, place.lng], { icon, title: place.name }).addTo(map);
      marker.bindPopup(popupHtml(place), { maxWidth: 310 });
      marker.on('popupopen', () => {
        const el = marker.getPopup()?.getElement();
        el?.querySelector('[data-act="collect"]')?.addEventListener('click', () => openDialog(place));
      });
      state.markerById.set(place.placeId, marker);
      points.push([place.lat, place.lng]);
    });

    if (!fit) return;
    if (points.length) {
      map.fitBounds(L.latLngBounds(points).pad(0.12), { maxZoom: 14, animate: false });
    } else {
      map.setView([35, 105], 4, { animate: false });
    }
  }

  function updateMeta() {
    const places = state.visible;
    const located = places.filter(hasCoord).length;
    const collected = places.filter((p) => LIB.collectionsOf(p.placeId).length > 0).length;
    $('#allMeta').textContent = `${places.length} 个地点 · ${located} 个已定位${collected ? ` · ${collected} 个已收藏` : ''}`;
  }

  function render({ fit = false } = {}) {
    state.visible = filtered();
    state.numbers = numbersFor(state.visible);
    renderList(state.visible);
    renderMap(state.visible, fit);
    updateMeta();
  }

  function updateRowMarks() {
    $$('.all-row').forEach((row) => {
      const place = state.byId.get(row.dataset.pid);
      if (!place) return;
      const cols = LIB.collectionsOf(place.placeId);
      const btn = row.querySelector('[data-act="collect"]');
      if (btn) {
        btn.classList.toggle('done', cols.length > 0);
        btn.innerHTML = starLabel(cols.length);
      }
      const tags = row.querySelector('.all-col-tags');
      if (tags) tags.innerHTML = collectionTags(cols);
      const marker = state.markerById.get(place.placeId);
      if (marker && marker.isPopupOpen()) {
        const el = marker.getPopup()?.getElement();
        const popCols = el?.querySelector('.pop-cols');
        if (popCols) popCols.innerHTML = cols.length ? collectionTags(cols) : '<span class="pop-none">还没收藏</span>';
      }
    });
    updateMeta();
  }

  function openDialog(place) {
    window.TravelCollectionsUI.openDialog(place, {
      lib: LIB,
      sourceMap: place.sources?.[0]?.id || '',
      city: place.city || '',
      onChange: () => updateRowMarks(),
    });
  }

  function locate(place) {
    if (!map || !hasCoord(place)) return;
    map.panTo([place.lat, place.lng], { animate: true, duration: 0.45 });
    const marker = state.markerById.get(place.placeId);
    if (marker) marker.openPopup();
  }

  function renderCategories() {
    const counts = new Map();
    state.places.forEach((place) => {
      const cat = place.category || '其他';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    });
    const cats = CAT_ORDER.filter((c) => counts.has(c))
      .concat([...counts.keys()].filter((c) => !CAT_ORDER.includes(c)));
    $('#allCats').innerHTML = cats.map((cat) => `<button class="all-cat" type="button" data-cat="${esc(cat)}">
      <i style="background:var(--${catSlug(cat)})"></i>${esc(cat)} <b>${counts.get(cat)}</b>
    </button>`).join('');
    $$('.all-cat').forEach((btn) => btn.addEventListener('click', () => {
      const cat = btn.dataset.cat;
      if (state.cats.has(cat)) state.cats.delete(cat);
      else state.cats.add(cat);
      btn.classList.toggle('on', state.cats.has(cat));
      render({ fit: true });
    }));
  }

  function renderSourceSelect() {
    const select = $('#allSource');
    select.innerHTML = '<option value="all">全部攻略</option>'
      + state.indexMaps.map((m) => `<option value="${esc(m.id)}">${esc(m.title || m.city || m.id)}</option>`).join('');
    select.value = state.source;
    select.addEventListener('change', () => {
      state.source = select.value;
      render({ fit: true });
    });
  }

  function setupMap() {
    const created = window.TravelMapBase.create('allMap', {
      center: [35, 105],
      zoom: 4,
      geolocate: true,
    });
    map = created ? created.map : null;
  }

  async function exportCurrent(btn) {
    if (!window.TravelExport) {
      alert('导出模块未加载，请刷新页面重试。');
      return;
    }
    if (!state.visible.length) {
      alert('当前没有可导出的地点。');
      return;
    }
    const parts = ['所有地点'];
    if (state.source !== 'all') {
      const meta = state.indexMaps.find((item) => item.id === state.source);
      if (meta) parts.push(meta.title || meta.city || meta.id);
    }
    if (state.cats.size) parts.push([...state.cats].join('、'));
    if (state.q.trim()) parts.push(`“${state.q.trim()}”`);
    const title = parts.join(' · ');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '导出中…';
    try {
      const data = window.TravelExport.fromPlaces(state.visible, {
        title,
        id: `places-${Date.now()}`,
      });
      await window.TravelExport.download({ data, id: data.id, title: data.title });
    } catch (err) {
      alert('导出失败：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  async function boot() {
    setupMap();
    try {
      await loadAll();
    } catch (err) {
      console.error(err);
      $('#allMeta').textContent = '地点数据加载失败，请确认 data/index.json 可访问。';
      return;
    }
    renderSourceSelect();
    renderCategories();
    render({ fit: true });
    const exportBtn = $('#exportHtml');
    if (exportBtn) exportBtn.addEventListener('click', () => exportCurrent(exportBtn));
    $('#allSearch').addEventListener('input', (ev) => {
      const value = ev.target.value;
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        state.q = value;
        render({ fit: false });
      }, 160);
    });
    window.addEventListener('storage', (ev) => {
      if (ev.key && ev.key.startsWith('travel-library')) updateRowMarks();
    });
  }

  boot();
})();
