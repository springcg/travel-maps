/* 所有地点：汇总所有公开攻略地图的地点，检索 + 地图 + 收藏入口。 */
(() => {
  'use strict';

  const { esc, $, $$, hasCoord, filterChip, spatialOrder } = window.TravelCore;
  const { CAT_ORDER, CAT_ICON, catSlug, legendIcon, pinHtml } = window.TravelCategories;
  const { amapUrl } = window.TravelData;

  const LIB = window.TravelLibrary;
  if (!LIB) {
    const meta = $('#allMeta');
    if (meta) { meta.hidden = false; meta.textContent = '收藏数据脚本未加载，请刷新页面重试。'; }
    return;
  }
  LIB.migrateLegacy();

  (function applyBackSource() {
    const from = new URLSearchParams(location.search).get('from');
    const back = document.querySelector('.map-back');
    if (back && (from === 'collections' || from === 'routes')) {
      back.href = `maps.html?tab=${from}`;
    }
  })();

  const state = {
    q: '',
    cats: new Set(),
    sources: new Set(),
    places: [],
    visible: [],
    byId: new Map(),
    markerById: new Map(),
    indexMaps: [],
    numbers: new Map(),
  };

  let map = null;
  let sheet = null;
  let searchTimer = 0;

  const GROUPS_KEY = 'allplaces:collapsed';
  const collapsedGroups = new Set();
  try {
    JSON.parse(localStorage.getItem(GROUPS_KEY) || '[]').forEach((key) => collapsedGroups.add(key));
  } catch (err) {}

  if (window.TravelSheet) {
    sheet = window.TravelSheet.create({
      sidebar: document.getElementById('sidebar'),
      handle: document.getElementById('sheetBar'),
      onLayout: () => { if (map) setTimeout(() => map.invalidateSize(), 80); },
    });
  }

  function collectionTags(cols) {
    return window.TravelCollectionsUI.chips(cols);
  }

  function starLabel(count, collected) {
    return window.TravelCollectionsUI.starLabel(count, collected);
  }

  function numbersFor(places) {
    const numbers = new Map();
    spatialOrder(places).forEach((place, index) => {
      numbers.set(place.placeId, index + 1);
    });
    return numbers;
  }

  function placeRow(place) {
    const cols = LIB.collectionsOf(place);
    const real = LIB.realCollectionsOf(place);
    const amap = amapUrl(place);
    const no = state.numbers.get(place.placeId);
    const stored = LIB.get().places[place.placeId];
    const manual = (place.manual || (stored && stored.manual) ? '<span class="manual-tag">手动添加</span>' : '')
      + (place.imported || (stored && stored.imported) ? '<span class="import-tag">来自导入</span>' : '');
    const sub = [place.category || '其他', place.subtype, place.address || place.adname]
      .filter(Boolean).map(esc).join(' · ');
    return `<div class="spot-row" data-pid="${esc(place.placeId)}">
      <button class="spot" type="button">
        ${pinHtml(place, no ? { number: no } : undefined)}
        <span class="spot-text">
          <strong>${no ? `<span class="spot-no">${no}</span>` : ''}${esc(place.name)}${manual}</strong>
          <small>${sub || '暂无地址'}</small>
        </span>
      </button>
      <button class="mark${cols.length ? ' done' : ''}" type="button" data-act="collect" title="收藏到收藏夹">${starLabel(real.length, cols.length > 0)}</button>
      ${amap ? `<a class="amap-mini" href="${esc(amap)}" target="_blank" rel="noopener" title="在高德打开">高德</a>` : ''}
    </div>`;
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
    const allSources = allSourcesSelected();
    return state.places.filter((place) => {
      if (state.cats.size && !state.cats.has(place.category || '其他')) return false;
      if (!allSources && !(place.sources || []).some((source) => state.sources.has(source.id))) return false;
      if (!q) return true;
      const hay = [
        place.name, place.display_name, place.original_name, place.category, place.subtype,
        place.address, place.adname, place.note, (place.sources || []).map((s) => s.title).join(' '),
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function groupTitle(place) {
    const sources = place.sources || [];
    const chosen = allSourcesSelected()
      ? null
      : sources.find((source) => state.sources.has(source.id));
    return (chosen || sources[0])?.title || place.city || '未分类攻略';
  }

  function renderList(places) {
    const wrap = $('#groups');
    if (!places.length) {
      wrap.innerHTML = '<div class="all-empty">没有匹配的地点。<span>换个关键词，或调整类型/攻略筛选。</span></div>';
      return;
    }
    const groups = new Map();
    places.forEach((place) => {
      const title = groupTitle(place);
      if (!groups.has(title)) groups.set(title, []);
      groups.get(title).push(place);
    });
    wrap.innerHTML = [...groups.entries()].map(([title, items], index) => {
      const sorted = items.sort((a, b) => (
        (state.numbers.get(a.placeId) ?? Infinity) - (state.numbers.get(b.placeId) ?? Infinity)
      ));
      const key = esc(title);
      const collapsed = collapsedGroups.has(title);
      const listId = `all-group-${index}`;
      const action = collapsed ? '展开地点列表' : '收起地点列表';
      return `<section class="group" data-gkey="${key}">
      <h2><button type="button" class="group-toggle" aria-expanded="${!collapsed}" aria-controls="${listId}" aria-label="${action}：${key}" title="${action}：${key}">
        <span class="g-name">${legendIcon('maki:monument', 'other')}${key}</span>
        <span class="g-right"><em>${sorted.length}</em><span class="chev" aria-hidden="true"></span></span>
      </button></h2>
      <div class="group-list" id="${listId}"${collapsed ? ' hidden' : ''}>
        ${sorted.map(placeRow).join('')}
      </div>
    </section>`;
    }).join('');

    $$('.group-toggle', wrap).forEach((toggle) => {
      toggle.addEventListener('click', () => {
        const group = toggle.closest('.group');
        const list = group.querySelector('.group-list');
        const open = toggle.getAttribute('aria-expanded') !== 'true';
        list.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        const action = open ? '收起地点列表' : '展开地点列表';
        const title = group.dataset.gkey;
        toggle.title = `${action}：${title}`;
        toggle.setAttribute('aria-label', toggle.title);
        if (open) collapsedGroups.delete(title);
        else collapsedGroups.add(title);
        try {
          localStorage.setItem(GROUPS_KEY, JSON.stringify([...collapsedGroups]));
        } catch (err) {}
      });
    });

    $$('.spot-row', wrap).forEach((row) => {
      const place = state.byId.get(row.dataset.pid);
      if (!place) return;
      row.querySelector('.spot')?.addEventListener('click', () => locate(place));
      row.querySelector('[data-act="collect"]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openDialog(place);
      });
      row.querySelector('.amap-mini')?.addEventListener('click', (ev) => ev.stopPropagation());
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
      marker.on('popupopen', (ev) => {
        if (window.TravelWeather) {
          const stopWatch = window.TravelWeather.watchPopup(ev.popup);
          marker.on('popupclose', stopWatch, { once: true });
        }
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
    const mini = document.getElementById('sheetMini');
    if (mini) mini.textContent = `${places.length} 个地点`;
  }

  function render({ fit = false } = {}) {
    state.visible = filtered();
    state.numbers = numbersFor(state.visible);
    renderList(state.visible);
    renderMap(state.visible, fit);
    updateMeta();
  }

  function updateRowMarks() {
    $$('.spot-row').forEach((row) => {
      const place = state.byId.get(row.dataset.pid);
      if (!place) return;
      const cols = LIB.collectionsOf(place);
      const real = LIB.realCollectionsOf(place);
      const btn = row.querySelector('[data-act="collect"]');
      if (btn) {
        btn.classList.toggle('done', cols.length > 0);
        btn.innerHTML = starLabel(real.length, cols.length > 0);
      }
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
    $('#allCats').innerHTML = filterChip({
      label: '全部',
      count: state.places.length,
      active: !state.cats.size,
      attrs: { 'data-cat': '' },
    }) + cats.map((cat) => filterChip({
      label: cat,
      count: counts.get(cat),
      active: state.cats.has(cat),
      icon: legendIcon(CAT_ICON[cat] || 'maki:marker', catSlug(cat)),
      attrs: { 'data-cat': cat },
    })).join('');
    $$('#allCats [data-cat]').forEach((btn) => btn.addEventListener('click', () => {
      const cat = btn.dataset.cat;
      if (!cat) state.cats.clear();
      else if (state.cats.has(cat)) state.cats.delete(cat);
      else state.cats.add(cat);
      renderCategories();
      render({ fit: true });
    }));
  }

  function allSourcesSelected() {
    return !state.sources.size || state.sources.size >= state.indexMaps.length;
  }

  function sourceSummary() {
    if (allSourcesSelected()) return '全部攻略';
    if (state.sources.size === 1) {
      const id = [...state.sources][0];
      const meta = state.indexMaps.find((item) => item.id === id);
      return meta ? (meta.title || meta.city || meta.id) : '1 个攻略';
    }
    return `${state.sources.size} 个攻略`;
  }

  function updateSourceButton() {
    const btn = document.getElementById('allSourceBtn');
    const label = document.getElementById('allSourceLabel');
    if (label) label.textContent = sourceSummary();
    if (btn) {
      btn.disabled = !state.indexMaps.length;
      btn.setAttribute('aria-label', `按来源攻略筛选，当前：${sourceSummary()}`);
    }
  }

  function sourceCounts() {
    const counts = new Map();
    state.places.forEach((place) => {
      new Set((place.sources || []).map((source) => source.id)).forEach((id) => {
        counts.set(id, (counts.get(id) || 0) + 1);
      });
    });
    return counts;
  }

  function renderSourceList() {
    const list = document.getElementById('sourceList');
    if (!list) return;
    if (!state.indexMaps.length) {
      list.innerHTML = '<p class="src-empty">暂无攻略地图</p>';
      updateSourceButton();
      return;
    }
    const counts = sourceCounts();
    const all = allSourcesSelected();
    const allByDefault = !state.sources.size;
    const scrollTop = list.scrollTop;
    const allRow = `<label class="src-opt src-all${all ? ' on' : ''}">
      <input type="checkbox" data-source-all${all ? ' checked' : ''}>
      <span class="src-title"><strong>全部攻略</strong><small>${state.places.length} 个地点</small></span>
    </label>`;
    const rows = state.indexMaps.map((meta) => {
      const title = meta.title || meta.city || meta.id;
      const count = counts.get(meta.id) || 0;
      const checked = allByDefault ? false : state.sources.has(meta.id);
      return `<label class="src-opt${checked ? ' on' : ''}">
        <input type="checkbox" data-source="${esc(meta.id)}"${checked ? ' checked' : ''}>
        <span class="src-title"><strong>${esc(title)}</strong><small>${count} 个地点</small></span>
      </label>`;
    }).join('');
    list.innerHTML = allRow + rows;
    list.scrollTop = scrollTop;
    updateSourceButton();
  }

  function setupSourcePicker() {
    const btn = document.getElementById('allSourceBtn');
    const dlg = document.getElementById('sourceDialog');
    const list = document.getElementById('sourceList');
    const done = document.getElementById('sourceDone');
    if (!btn || !dlg || !list) return;

    btn.addEventListener('click', () => {
      renderSourceList();
      if (!dlg.open) dlg.showModal();
    });

    list.addEventListener('change', (ev) => {
      const input = ev.target.closest('input[data-source], input[data-source-all]');
      if (!input) return;
      if (input.hasAttribute('data-source-all')) {
        state.sources.clear();
        renderSourceList();
        render({ fit: true });
        return;
      }
      const id = input.dataset.source;
      if (!id) return;
      if (input.checked) state.sources.add(id);
      else state.sources.delete(id);
      renderSourceList();
      render({ fit: true });
    });

    done?.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    updateSourceButton();
  }

  function setupMap() {
    const created = window.TravelMapBase.create('map', {
      center: [35, 105],
      zoom: 4,
      geolocate: true,
      geoOptions: {
        onLocate: () => { if (sheet && window.TravelCore.isMobileLayout()) sheet.set('peek'); },
      },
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
    if (!allSourcesSelected()) {
      const titles = state.indexMaps
        .filter((item) => state.sources.has(item.id))
        .map((item) => item.title || item.city || item.id);
      if (titles.length === 1) parts.push(titles[0]);
      else if (titles.length > 1) parts.push(`${titles.length} 个攻略`);
    }
    if (state.cats.size) parts.push([...state.cats].join('、'));
    if (state.q.trim()) parts.push(`“${state.q.trim()}”`);
    const title = parts.join(' · ');
    const label = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '导出中…';
    }
    try {
      const data = window.TravelExport.fromPlaces(state.visible, {
        title,
        id: `places-${Date.now()}`,
      });
      await window.TravelExport.download({ data, id: data.id, title: data.title });
    } catch (err) {
      alert('导出失败：' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = label;
      }
    }
  }

  async function boot() {
    setupMap();
    window.TravelCore.bindOverflowMenu({
      button: '#mapMenuBtn',
      menu: '#mapMenu',
      source: '.side-head .tool-row > *',
    });
    try {
      await loadAll();
    } catch (err) {
      console.error(err);
      const meta = $('#allMeta');
      if (meta) { meta.hidden = false; meta.textContent = '地点数据加载失败，请确认 data/index.json 可访问。'; }
      return;
    }
    setupSourcePicker();
    renderCategories();
    if (window.TravelWeather) {
      window.TravelWeather.register({ resolve: (id) => state.byId.get(String(id)) || null });
    }
    render({ fit: true });
    if (window.TravelShare) {
      TravelShare.bind('#shareDataBtn', {
        htmlExport: () => exportCurrent(null),
        htmlLabel: '导出当前地点 HTML',
        htmlNote: '把当前筛选出的地点打包成单文件网页，发给朋友可以直接打开。',
      });
    }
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
