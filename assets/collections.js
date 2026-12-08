/* 我的收藏：按收藏夹分组展示收藏地点，地图可同时显示一个或多个收藏夹。 */
(() => {
  'use strict';

  const { esc, $, $$, hasCoord, isMobileLayout, filterChip } = window.TravelCore;
  const { pinHtml } = window.TravelCategories;
  const { amapUrl } = window.TravelData;

  const LIB = window.TravelLibrary;
  if (!LIB) {
    const meta = $('#colStats');
    if (meta) { meta.hidden = false; meta.textContent = '收藏数据脚本未加载，请刷新页面重试。'; }
    return;
  }
  LIB.migrateLegacy();

  const state = {
    active: null,
    q: '',
    live: new Map(),
    titles: new Map(),
    markerById: new Map(),
    numbers: new Map(),
  };

  let map = null;

  const sidebarEl = document.getElementById('sidebar');
  const sheetBar = document.getElementById('sheetBar');
  const sheet = window.TravelSheet.create({
    sidebar: sidebarEl,
    handle: sheetBar,
    onLayout: () => { if (map) setTimeout(() => map.invalidateSize(), 80); },
  });

  async function loadLive() {
    try {
      const loaded = await window.TravelData.loadAllPlaces();
      state.live = loaded.places;
      state.titles = loaded.titles;
    } catch (err) {
      console.warn('地点数据加载失败，仅显示本地收藏快照', err);
      state.live = new Map();
      state.titles = new Map();
    }
  }

  function resolvePlace(id) {
    return window.TravelData.resolvePlace(id, {
      places: state.live,
      lib: LIB,
      titles: state.titles,
    });
  }

  function visibleCollections() {
    const cols = LIB.collections();
    if (!state.active) return cols;
    return cols.filter((col) => state.active.has(col.id));
  }

  function assignNumbers() {
    const numbers = new Map();
    const seen = new Set();
    let n = 1;
    visibleCollections().forEach((col) => {
      (col.poi_ids || []).forEach((id) => {
        if (seen.has(id)) return;
        seen.add(id);
        numbers.set(id, n);
        n += 1;
      });
    });
    state.numbers = numbers;
  }

  function visibleIds() {
    const ids = new Set();
    visibleCollections().forEach((col) => (col.poi_ids || []).forEach((id) => ids.add(id)));
    return [...ids].filter((id) => matchesQuery(resolvePlace(id) || {}));
  }

  function matchesQuery(place) {
    const q = state.q.trim().toLowerCase();
    if (!q) return true;
    const cols = LIB.collectionsOf(place).map((col) => col.name).join(' ');
    return [place.name, place.category, place.subtype, place.address, cols]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  }

  function allCollectedIds() {
    const ids = new Set();
    LIB.collections().forEach((col) => (col.poi_ids || []).forEach((id) => ids.add(id)));
    return [...ids];
  }

  function readActiveFromUrl() {
    const raw = new URLSearchParams(location.search).get('cols');
    if (!raw) return null;
    const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
    return ids.length ? new Set(ids) : null;
  }

  function normalizeActive() {
    if (!state.active) return;
    const valid = new Set(LIB.collections().filter((c) => !LIB.isDefaultCollection(c)).map((c) => c.id));
    state.active = new Set([...state.active].filter((id) => valid.has(id)));
    if (!state.active.size) state.active = null;
  }

  function writeUrl() {
    const url = new URL(location.href);
    if (state.active) url.searchParams.set('cols', [...state.active].join(','));
    else url.searchParams.delete('cols');
    history.replaceState(null, '', url);
  }

  function collectionTags(cols) {
    return window.TravelCollectionsUI.chips(cols);
  }

  function collectionRow(place, current, options) {
    const opts = options || {};
    const others = LIB.collectionsOf(place)
      .filter((col) => col.id !== current.id && !LIB.isDefaultCollection(col));
    const stored = LIB.get().places[place.placeId];
    const imported = place.imported || (stored && stored.imported);
    const amap = amapUrl(place);
    const sub = [place.category || '其他', place.subtype, place.address].filter(Boolean).map(esc).join(' · ');
    return `<div class="col-place" data-pid="${esc(place.placeId)}">
      ${pinHtml(place, { number: state.numbers.get(place.placeId) })}
      <div class="col-place-main">
        <strong>${esc(place.name)}</strong>${place.manual ? '<span class="manual-tag">手动添加</span>' : ''}${imported ? '<span class="import-tag">来自导入</span>' : ''}
        <small>${sub || '暂无地址'}</small>
        ${others.length ? `<div class="all-tags">${collectionTags(others)}</div>` : ''}
      </div>
      <div class="col-place-actions">
        <button class="pl-btn" type="button" data-act="members">收藏夹</button>
        ${opts.readOnly ? '' : '<button class="pl-btn" type="button" data-act="remove" title="从本收藏夹移除">移除</button>'}
        ${amap ? `<a class="pl-btn" href="${esc(amap)}" target="_blank" rel="noopener">高德</a>` : ''}
      </div>
    </div>`;
  }

  function collectionSection(col) {
    const all = (col.poi_ids || []).map(resolvePlace).filter(Boolean);
    const places = all.filter(matchesQuery);
    const master = LIB.isDefaultCollection(col);
    const title = master ? '全部收藏' : col.name;
    const searching = !!state.q.trim();
    if (searching && !places.length) return '';
    return `<section class="col-section" data-cid="${esc(col.id)}">
      <header class="col-sec-head">
        <i class="col-dot" style="background:${esc(col.color)}"></i>
        <h2>${esc(title)}</h2>${col.imported ? '<span class="import-tag">来自导入</span>' : ''}
        <span class="col-sec-count">${searching ? `${places.length} / ${all.length} 个地点` : `${all.length} 个地点`}</span>
        <div class="col-sec-actions">
          ${master ? '' : '<button class="pl-btn" type="button" data-act="rename">改名</button>'}
          ${master ? '' : '<button class="pl-btn danger" type="button" data-act="delete">删除</button>'}
        </div>
      </header>
      <div class="col-sec-body">${places.map((place) => collectionRow(place, col, { readOnly: master })).join('')
        || '<div class="col-sec-empty">这个收藏夹还没有地点。</div>'}</div>
    </section>`;
  }

  function renderSections() {
    const wrap = $('#groups');
    const cols = visibleCollections();
    if (!allCollectedIds().length) {
      wrap.innerHTML = '<div class="col-empty">还没有收藏地点。<br><span>在任意攻略地图点 ★，或从“所有地点”里收藏，就会出现在这里。</span><a class="primary-btn" href="places.html?from=collections">去所有地点看看</a></div>';
      return;
    }
    if (!cols.length) {
      wrap.innerHTML = LIB.collections().length
        ? '<div class="col-empty">没有选中的收藏夹。<br><button class="pl-btn" type="button" id="colShowAll">显示全部收藏夹</button></div>'
        : '<div class="col-empty">还没有收藏夹。<br><span>在任意攻略地图点 ★，或从“所有地点”里收藏，就会出现在这里。</span><a class="primary-btn" href="places.html?from=collections">去所有地点看看</a></div>';
      const showAll = $('#colShowAll');
      if (showAll) showAll.addEventListener('click', () => {
        state.active = null;
        writeUrl();
        renderAll({ fit: true });
      });
      return;
    }

    const html = cols.map(collectionSection).join('');
    if (!html) {
      wrap.innerHTML = `<div class="col-empty">没有找到匹配的地点。<br><button class="pl-btn" type="button" id="colClearSearch">清除搜索</button></div>`;
      $('#colClearSearch')?.addEventListener('click', () => {
        state.q = '';
        const input = $('#colSearch');
        if (input) input.value = '';
        renderAll({ fit: true });
      });
      return;
    }
    wrap.innerHTML = html;
    $$('.col-section', wrap).forEach((section) => {
      const col = LIB.collection(section.dataset.cid);
      if (!col) return;
      section.querySelector('[data-act="rename"]')?.addEventListener('click', () => {
        const name = (prompt('重命名收藏夹', col.name) || '').trim();
        if (!name || name === col.name) return;
        try {
          LIB.renameCollection(col.id, name);
        } catch (err) {
          alert(err.message);
          return;
        }
        renderAll({ fit: false });
      });
      section.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
        if (!confirm(`删除收藏夹「${col.name}」？其中的地点会从这个收藏夹移除，其他收藏夹不受影响。`)) return;
        LIB.deleteCollection(col.id);
        normalizeActive();
        writeUrl();
        renderAll({ fit: true });
      });
      $$('.col-place', section).forEach((row) => {
        const place = resolvePlace(row.dataset.pid);
        row.addEventListener('click', (ev) => {
          if (ev.target.closest('button, a')) return;
          locate(place);
        });
        row.querySelector('[data-act="members"]')?.addEventListener('click', () => openDialog(place));
        row.querySelector('[data-act="remove"]')?.addEventListener('click', () => {
          LIB.setMembership(place, place.sources?.[0]?.id || place.source_map || '', place.city || '', col.id, false);
          renderAll({ fit: false });
        });
      });
    });
  }

  function renderMap(fit) {
    if (!map) return;
    state.markerById.forEach((marker) => map.removeLayer(marker));
    state.markerById.clear();
    const points = [];

    visibleIds().map(resolvePlace).filter(Boolean).filter(hasCoord).forEach((place) => {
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
        el?.querySelector('[data-act="members"]')?.addEventListener('click', () => openDialog(place));
      });
      state.markerById.set(place.placeId, marker);
      points.push([place.lat, place.lng]);
    });

    if (!fit) return;
    if (points.length) {
      const options = { maxZoom: 14, animate: false };
      if (isMobileLayout()) options.paddingBottomRight = [0, sheet ? sheet.offset() : 0];
      map.fitBounds(L.latLngBounds(points).pad(0.15), options);
    } else {
      map.setView([35, 105], 4, { animate: false });
    }
  }

  function popupHtml(place) {
    return window.TravelPopup.place(place, { lib: LIB, action: 'members', actionLabel: '收藏夹' });
  }

  function updateMeta() {
    const cols = visibleCollections();
    const ids = visibleIds();
    const located = ids.map(resolvePlace).filter(hasCoord).length;
    $('#sheetMini').textContent = `${cols.length} 个收藏夹 · ${ids.length} 个地点`;
    const noCoord = ids.length - located;
    const note = $('#colNoCoord');
    if (noCoord > 0) {
      note.hidden = false;
      note.textContent = `另有 ${noCoord} 个收藏地点没有坐标，未显示在地图上。`;
    } else {
      note.hidden = true;
    }
  }

  function renderFilter() {
    const cols = LIB.collections();
    const master = cols.find((c) => LIB.isDefaultCollection(c)) || null;
    const rest = cols.filter((c) => c !== master);
    const total = allCollectedIds().length;
    const wrap = $('#colFilter');
    wrap.innerHTML = filterChip({
      label: '全部收藏',
      count: total,
      active: !state.active,
      dot: master ? master.color : '',
      attrs: { 'data-all': '1' },
    }) + rest.map((col) => filterChip({
      label: col.name,
      count: (col.poi_ids || []).length,
      active: !!state.active?.has(col.id),
      dot: col.color,
      attrs: { 'data-cid': col.id },
    })).join('');

    $('[data-all]', wrap).addEventListener('click', () => {
      state.active = null;
      writeUrl();
      renderAll({ fit: true });
    });
    $$('[data-cid]', wrap).forEach((btn) => btn.addEventListener('click', () => {
      const id = btn.dataset.cid;
      if (!state.active) state.active = new Set([id]);
      else if (state.active.has(id)) {
        state.active.delete(id);
        if (!state.active.size) state.active = null;
      } else {
        state.active.add(id);
      }
      writeUrl();
      renderAll({ fit: true });
    }));
  }

  function renderAll({ fit = false } = {}) {
    normalizeActive();
    assignNumbers();
    renderFilter();
    renderSections();
    renderMap(fit);
    updateMeta();
  }

  function openDialog(place) {
    window.TravelCollectionsUI.openDialog(place, {
      lib: LIB,
      sourceMap: place.sources?.[0]?.id || place.source_map || '',
      city: place.city || '',
      onChange: () => renderAll({ fit: false }),
    });
  }

  function locate(place) {
    if (!map || !hasCoord(place)) return;
    if (isMobileLayout()) sheet?.set('peek');
    map.panTo([place.lat, place.lng], { animate: true, duration: 0.45 });
    const marker = state.markerById.get(place.placeId);
    if (marker) marker.openPopup();
  }

  function setupMap() {
    const created = window.TravelMapBase.create('map', {
      center: [35, 105],
      zoom: 4,
      geolocate: true,
      geoOptions: {
        onLocate: () => { if (isMobileLayout()) sheet?.set('peek'); },
      },
    });
    map = created ? created.map : null;
  }

  function openManualAdd(defaultCollectionId) {
    if (!window.TravelManualPlace) {
      alert('手动添加模块未加载，请刷新页面重试。');
      return;
    }
    if (!LIB.collections().length) LIB.defaultCollection();
    const firstCol = state.active && state.active.size === 1
      ? LIB.collection([...state.active][0])
      : null;
    const first = firstCol ? resolvePlace((firstCol.poi_ids || [])[0] || '') : null;
    window.TravelManualPlace.open({
      lib: LIB,
      city: (first && first.city) || '',
      defaultCollectionId: defaultCollectionId
        || (firstCol ? firstCol.id : null),
      pickLocation: () => window.TravelManualPlace.pickOnMap(map, '在地图上点一下选择位置'),
      onSaved: (saved, col) => {
        state.active = new Set([col.id]);
        writeUrl();
        renderAll({ fit: true });
      },
      onUndo: (item, col) => {
        LIB.removeFromCollections(item.id, [col.id]);
        renderAll({ fit: true });
      },
    });
  }

  async function exportCurrent(btn) {
    if (!window.TravelExport) {
      alert('导出模块未加载，请刷新页面重试。');
      return;
    }
    const cols = visibleCollections();
    const ids = visibleIds();
    if (!ids.length) {
      alert('当前没有可导出的地点。');
      return;
    }
    const places = ids.map(resolvePlace).filter(Boolean);
    const city = (places.find((place) => place.city) || {}).city || '';
    const title = state.active
      ? (cols.length === 1 ? cols[0].name : `我的收藏 · ${cols.length} 个收藏夹`)
      : '我的收藏';
    const label = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '导出中…';
    }
    try {
      const data = window.TravelExport.fromCollections(cols, resolvePlace, {
        title,
        city,
        id: `favorites-${Date.now()}`,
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
    sheet?.applyLayout();
    window.TravelCore.bindOverflowMenu({
      button: '#mapMenuBtn',
      menu: '#mapMenu',
      source: '.side-head .tool-row > *',
    });
    if (window.TravelWeather) {
      window.TravelWeather.register({ resolve: (id) => resolvePlace(id) });
    }
    await loadLive();
    state.active = readActiveFromUrl();
    normalizeActive();
    writeUrl();
    renderAll({ fit: true });

    $('#colSearch')?.addEventListener('input', (ev) => {
      state.q = ev.target.value;
      renderAll({ fit: true });
    });

    $('#colNew').addEventListener('click', () => {
      const name = (prompt('新收藏夹名称，如 广州3日游', '') || '').trim();
      if (!name) return;
      let col;
      try {
        col = LIB.createCollection(name);
      } catch (err) {
        alert(err.message);
        return;
      }
      state.active = new Set([col.id]);
      writeUrl();
      renderAll({ fit: true });
    });

    $('#addPlaceBtn')?.addEventListener('click', () => openManualAdd(null, false));

    if (window.TravelShare) {
      TravelShare.bind('#shareDataBtn', {
        htmlExport: () => exportCurrent(null),
        htmlLabel: '导出当前收藏 HTML',
        htmlNote: '把当前看到的收藏夹打包成单文件网页，发给朋友可以直接打开。',
      });
    }
    window.addEventListener('storage', (ev) => {
      if (ev.key && ev.key.startsWith('travel-library')) renderAll({ fit: false });
    });
  }

  boot();
})();
