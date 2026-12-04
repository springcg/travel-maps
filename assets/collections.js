/* 我的收藏：按收藏夹分组展示收藏地点，地图可同时显示一个或多个收藏夹。 */
(() => {
  'use strict';

  const { esc, $, $$, hasCoord, isMobileLayout } = window.TravelCore;
  const { pinHtml } = window.TravelCategories;
  const { amapUrl } = window.TravelData;

  const LIB = window.TravelLibrary;
  if (!LIB) {
    $('#colStats').textContent = '收藏数据脚本未加载，请刷新页面重试。';
    return;
  }
  LIB.migrateLegacy();

  const state = {
    active: null,
    live: new Map(),
    titles: new Map(),
    markerById: new Map(),
    routeCol: null,
    routeTab: 'pool',
  };

  let map = null;
  let routeLayer = null;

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

  function visibleIds() {
    const ids = new Set();
    visibleCollections().forEach((col) => (col.poi_ids || []).forEach((id) => ids.add(id)));
    return [...ids];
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
    const valid = new Set(LIB.collections().map((col) => col.id));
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

  function collectionRow(place, current) {
    const others = LIB.collectionsOf(place.placeId).filter((col) => col.id !== current.id);
    const amap = amapUrl(place);
    const sub = [place.category || '其他', place.subtype, place.address].filter(Boolean).map(esc).join(' · ');
    return `<div class="col-place" data-pid="${esc(place.placeId)}">
      ${pinHtml(place)}
      <div class="col-place-main">
        <strong>${esc(place.name)}</strong>${place.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${sub || '暂无地址'}</small>
        ${others.length ? `<div class="all-tags">${collectionTags(others)}</div>` : ''}
      </div>
      <div class="col-place-actions">
        <button class="pl-btn" type="button" data-act="locate">定位</button>
        <button class="pl-btn" type="button" data-act="members">收藏夹</button>
        <button class="pl-btn" type="button" data-act="remove" title="从本收藏夹移除">移除</button>
        ${amap ? `<a class="pl-btn" href="${esc(amap)}" target="_blank" rel="noopener">高德</a>` : ''}
      </div>
    </div>`;
  }

  function collectionSection(col) {
    const places = (col.poi_ids || []).map(resolvePlace);
    const routeCount = LIB.routeOf(col).length;
    return `<section class="col-section" data-cid="${esc(col.id)}">
      <header class="col-sec-head">
        <i class="col-dot" style="background:${esc(col.color)}"></i>
        <h2>${esc(col.name)}</h2>
        <span class="col-sec-count">${places.length} 个地点</span>
        <div class="col-sec-actions">
          <button class="pl-btn" type="button" data-act="route">${routeCount ? `路线 ${routeCount}` : '规划路线'}</button>
          <button class="pl-btn" type="button" data-act="map">只看地图</button>
          <button class="pl-btn" type="button" data-act="rename">改名</button>
          <button class="pl-btn danger" type="button" data-act="delete">删除</button>
        </div>
      </header>
      <div class="col-sec-body">${places.map((place) => collectionRow(place, col)).join('')
        || '<div class="col-sec-empty">这个收藏夹还没有地点。</div>'}</div>
    </section>`;
  }

  function routeData(col) {
    const ids = LIB.routeOf(col);
    const ordered = ids.map(resolvePlace).filter(Boolean);
    const inRoute = new Set(ids);
    const pool = (col.poi_ids || []).filter((id) => !inRoute.has(id)).map(resolvePlace).filter(Boolean);
    return { ordered, pool };
  }

  function routeSub(place) {
    return [place.category || '其他', place.address].filter(Boolean).map(esc).join(' · ');
  }

  function routeRow(place, index, total) {
    return `<div class="route-row" data-pid="${esc(place.placeId)}">
      <span class="route-no">${index + 1}</span>
      ${pinHtml(place)}
      <div class="route-main">
        <strong>${esc(place.name)}</strong>${place.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${routeSub(place) || '暂无地址'}</small>
      </div>
      <div class="route-actions">
        <button class="rt-btn" type="button" data-act="up" title="上移" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button class="rt-btn" type="button" data-act="down" title="下移" ${index === total - 1 ? 'disabled' : ''}>↓</button>
        <button class="rt-btn" type="button" data-act="remove">移出</button>
        <button class="rt-btn danger" type="button" data-act="delete">删除</button>
      </div>
    </div>`;
  }

  function poolRow(place) {
    return `<div class="route-row pool-row" data-pid="${esc(place.placeId)}">
      ${pinHtml(place)}
      <div class="route-main">
        <strong>${esc(place.name)}</strong>${place.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${routeSub(place) || '暂无地址'}</small>
      </div>
      <div class="route-actions">
        <button class="rt-btn primary" type="button" data-act="add">加入</button>
        <button class="rt-btn danger" type="button" data-act="delete">删除</button>
      </div>
    </div>`;
  }

  function renderRoutePanel(col, wrap) {
    const { ordered, pool } = routeData(col);
    const tab = state.routeTab === 'route' ? 'route' : 'pool';
    const rows = tab === 'route'
      ? ordered.map((place, index) => routeRow(place, index, ordered.length)).join('')
      : pool.map(poolRow).join('');
    const empty = tab === 'route'
      ? '<div class="route-empty">还没有加入路线的地点。<br><button class="pl-btn" type="button" data-act="to-pool">去未排序里挑</button></div>'
      : '<div class="route-empty">这个收藏夹的地点都已经加入路线。</div>';
    wrap.innerHTML = `<section class="route-panel" data-cid="${esc(col.id)}">
      <header class="route-head">
        <div class="route-name"><i class="col-dot" style="background:${esc(col.color)}"></i><h2>${esc(col.name)}</h2></div>
        <button class="pl-btn" type="button" data-act="exit-route">完成</button>
      </header>
      <p class="route-hint">从未排序里一个个加入路线，再用 ↑ ↓ 调整顺序。</p>
      <div class="route-tabs">
        <button class="${tab === 'pool' ? 'on' : ''}" type="button" data-tab="pool">未排序 <b>${pool.length}</b></button>
        <button class="${tab === 'route' ? 'on' : ''}" type="button" data-tab="route">已排序 <b>${ordered.length}</b></button>
      </div>
      <div class="route-list">${rows || empty}</div>
      <footer class="route-foot">
        <button class="primary-btn" type="button" data-act="export-route" ${ordered.length < 2 ? 'disabled' : ''}>导出路线</button>
        <button class="tool-btn" type="button" data-act="add-place">＋ 添加地点</button>
      </footer>
    </section>`;

    wrap.querySelector('[data-act="exit-route"]')?.addEventListener('click', () => {
      state.routeCol = null;
      renderAll({ fit: true });
    });
    wrap.querySelector('[data-act="to-pool"]')?.addEventListener('click', () => {
      state.routeTab = 'pool';
      renderAll({ fit: false });
    });
    wrap.querySelectorAll('[data-tab]').forEach((btn) => btn.addEventListener('click', () => {
      state.routeTab = btn.dataset.tab;
      renderAll({ fit: false });
    }));
    wrap.querySelector('[data-act="export-route"]')?.addEventListener('click', (ev) => exportRoute(ev.currentTarget));
    wrap.querySelector('[data-act="add-place"]')?.addEventListener('click', () => openManualAdd(col.id, true));
    wrap.querySelectorAll('.route-row').forEach((row) => {
      const pid = row.dataset.pid;
      row.querySelector('[data-act="add"]')?.addEventListener('click', () => {
        LIB.addToRoute(col.id, pid);
        state.routeTab = 'route';
        renderAll({ fit: false });
      });
      row.querySelector('[data-act="up"]')?.addEventListener('click', () => {
        LIB.moveRoute(col.id, pid, -1);
        renderAll({ fit: false });
      });
      row.querySelector('[data-act="down"]')?.addEventListener('click', () => {
        LIB.moveRoute(col.id, pid, 1);
        renderAll({ fit: false });
      });
      row.querySelector('[data-act="remove"]')?.addEventListener('click', () => {
        LIB.removeFromRoute(col.id, pid);
        renderAll({ fit: false });
      });
      row.querySelector('[data-act="delete"]')?.addEventListener('click', () => {
        const place = resolvePlace(pid);
        if (!confirm(`从收藏夹移除「${place.name}」？`)) return;
        LIB.setMembership(pid, '', place.city || '', col.id, false);
        renderAll({ fit: false });
      });
    });
  }

  function renderSections() {
    const wrap = $('#groups');
    const routeCol = state.routeCol ? LIB.collection(state.routeCol) : null;
    if (routeCol) {
      renderRoutePanel(routeCol, wrap);
      return;
    }
    const cols = visibleCollections();
    if (!cols.length) {
      wrap.innerHTML = LIB.collections().length
        ? '<div class="col-empty">没有选中的收藏夹。<br><button class="pl-btn" type="button" id="colShowAll">显示全部收藏夹</button></div>'
        : '<div class="col-empty">还没有收藏夹。<br><span>在任意攻略地图点 ★，或从“所有地点”里收藏，就会出现在这里。</span><a class="primary-btn" href="places.html">去所有地点看看</a></div>';
      const showAll = $('#colShowAll');
      if (showAll) showAll.addEventListener('click', () => {
        state.active = null;
        writeUrl();
        renderAll({ fit: true });
      });
      return;
    }

    wrap.innerHTML = cols.map(collectionSection).join('');
    $$('.col-section', wrap).forEach((section) => {
      const col = LIB.collection(section.dataset.cid);
      if (!col) return;
      section.querySelector('[data-act="route"]')?.addEventListener('click', () => {
        state.routeCol = col.id;
        state.routeTab = 'pool';
        state.active = new Set([col.id]);
        writeUrl();
        renderAll({ fit: true });
      });
      section.querySelector('[data-act="map"]')?.addEventListener('click', () => {
        state.active = new Set([col.id]);
        writeUrl();
        if (isMobileLayout()) sheet?.set('peek');
        renderAll({ fit: true });
      });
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
        row.querySelector('[data-act="locate"]')?.addEventListener('click', () => locate(place));
        row.querySelector('[data-act="members"]')?.addEventListener('click', () => openDialog(place));
        row.querySelector('[data-act="remove"]')?.addEventListener('click', () => {
          LIB.setMembership(place, place.sources?.[0]?.id || place.source_map || '', place.city || '', col.id, false);
          renderAll({ fit: false });
        });
      });
    });
  }

  function drawRouteLine(entries, color) {
    if (!map) return;
    if (routeLayer) {
      map.removeLayer(routeLayer);
      routeLayer = null;
    }
    const points = entries.filter(hasCoord);
    if (points.length < 2) return;
    const group = L.layerGroup().addTo(map);
    L.polyline(points.map((place) => [place.lat, place.lng]), {
      color: color || '#1f6f6b', weight: 3, opacity: 0.9, lineCap: 'round', lineJoin: 'round',
    }).addTo(group);
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (a.lat === b.lat && a.lng === b.lng) continue;
      const pa = map.latLngToContainerPoint([a.lat, a.lng]);
      const pb = map.latLngToContainerPoint([b.lat, b.lng]);
      const mid = map.containerPointToLatLng([(pa.x + pb.x) / 2, (pa.y + pb.y) / 2]);
      const angle = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
      const icon = L.divIcon({
        className: 'route-arrow-wrap',
        html: `<svg class="route-arrow" viewBox="0 0 12 12" style="transform:rotate(${angle}deg)"><path d="M2 1.5 L10.5 6 L2 10.5 Z" fill="${color || '#1f6f6b'}"/></svg>`,
        iconSize: [14, 14], iconAnchor: [7, 7],
      });
      L.marker(mid, { icon, interactive: false, keyboard: false }).addTo(group);
    }
    routeLayer = group;
  }

  function renderMap(fit) {
    if (!map) return;
    state.markerById.forEach((marker) => map.removeLayer(marker));
    state.markerById.clear();
    if (routeLayer) {
      map.removeLayer(routeLayer);
      routeLayer = null;
    }
    const points = [];
    const routePoints = [];
    const routeCol = state.routeCol ? LIB.collection(state.routeCol) : null;
    let places = visibleIds().map(resolvePlace).filter(Boolean);
    let numbers = null;
    if (routeCol) {
      const data = routeData(routeCol);
      places = [...data.ordered, ...data.pool];
      numbers = new Map(data.ordered.map((place, index) => [place.placeId, index + 1]));
    }

    places.filter(hasCoord).forEach((place) => {
      const no = numbers ? numbers.get(place.placeId) : null;
      const icon = L.divIcon({
        className: 'pin-wrap',
        html: pinHtml(place, { number: no }),
        iconSize: [34, 34],
        iconAnchor: [17, 17],
        popupAnchor: [0, -18],
      });
      const marker = L.marker([place.lat, place.lng], { icon, title: place.name }).addTo(map);
      if (routeCol && !no) marker.setOpacity(0.35);
      marker.bindPopup(popupHtml(place), { maxWidth: 310 });
      marker.on('popupopen', () => {
        const el = marker.getPopup()?.getElement();
        el?.querySelector('[data-act="members"]')?.addEventListener('click', () => openDialog(place));
      });
      state.markerById.set(place.placeId, marker);
      points.push([place.lat, place.lng]);
      if (no) routePoints.push([place.lat, place.lng]);
    });

    if (routeCol) {
      const data = routeData(routeCol);
      drawRouteLine(data.ordered, routeCol.color);
    }

    if (!fit) return;
    const fitPoints = routePoints.length >= 2 ? routePoints : points;
    if (fitPoints.length) {
      const options = { maxZoom: 14, animate: false };
      if (isMobileLayout()) options.paddingBottomRight = [0, sheet ? sheet.offset() : 0];
      map.fitBounds(L.latLngBounds(fitPoints).pad(0.15), options);
    } else {
      map.setView([35, 105], 4, { animate: false });
    }
  }

  function popupHtml(place) {
    return window.TravelPopup.place(place, { lib: LIB, action: 'members', actionLabel: '收藏夹' });
  }

  function updateMeta() {
    const routeCol = state.routeCol ? LIB.collection(state.routeCol) : null;
    if (routeCol) {
      const ordered = LIB.routeOf(routeCol).length;
      const total = (routeCol.poi_ids || []).length;
      $('#colStats').innerHTML = `<span class="chip"><b>${ordered}</b> 站已排序</span>`
        + `<span class="chip"><b>${total - ordered}</b> 个待排</span>`;
      $('#sheetMini').textContent = `路线 · ${ordered}/${total}`;
      $('#colNoCoord').hidden = true;
      return;
    }
    const cols = visibleCollections();
    const ids = visibleIds();
    const located = ids.map(resolvePlace).filter(hasCoord).length;
    $('#colStats').innerHTML = `<span class="chip"><b>${cols.length}</b> 个收藏夹</span>`
      + `<span class="chip"><b>${ids.length}</b> 个地点</span>`
      + (ids.length ? `<span class="chip"><b>${located}</b> 个已定位</span>` : '');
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
    const all = LIB.collections();
    const total = allCollectedIds().length;
    const wrap = $('#colFilter');
    wrap.hidden = !!state.routeCol;
    if (state.routeCol) {
      wrap.innerHTML = '';
      return;
    }
    wrap.innerHTML = `<button class="col-chip${state.active ? '' : ' on'}" type="button" data-all>全部 <b>${total}</b></button>`
      + all.map((col) => `<button class="col-chip${state.active?.has(col.id) ? ' on' : ''}" type="button" data-cid="${esc(col.id)}">
        <i style="background:${esc(col.color)}"></i>${esc(col.name)} <b>${(col.poi_ids || []).length}</b>
      </button>`).join('');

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
    if (map) {
      map.on('zoomend', () => {
        if (!state.routeCol) return;
        const col = LIB.collection(state.routeCol);
        if (col) drawRouteLine(routeData(col).ordered, col.color);
      });
    }
  }

  function openManualAdd(defaultCollectionId, addToRoute) {
    if (!window.TravelManualPlace) {
      alert('手动添加模块未加载，请刷新页面重试。');
      return;
    }
    if (!LIB.collections().length) LIB.defaultCollection();
    const routeCol = state.routeCol ? LIB.collection(state.routeCol) : null;
    const first = routeCol ? resolvePlace((routeCol.poi_ids || [])[0] || '') : null;
    window.TravelManualPlace.open({
      lib: LIB,
      city: (first && first.city) || '',
      defaultCollectionId: defaultCollectionId
        || (routeCol ? routeCol.id : null)
        || (state.active && state.active.size === 1 ? [...state.active][0] : null),
      pickLocation: () => window.TravelManualPlace.pickOnMap(map, '在地图上点一下选择位置'),
      onSaved: (saved, col) => {
        if (addToRoute && state.routeCol && col.id === state.routeCol) {
          LIB.addToRoute(col.id, saved.id);
          state.routeTab = 'route';
        }
        state.active = new Set([col.id]);
        writeUrl();
        renderAll({ fit: true });
      },
    });
  }

  async function exportRoute(btn) {
    if (!window.TravelExport) {
      alert('导出模块未加载，请刷新页面重试。');
      return;
    }
    const col = state.routeCol ? LIB.collection(state.routeCol) : null;
    if (!col) return;
    const places = LIB.routeOf(col).map(resolvePlace).filter(Boolean);
    if (places.length < 2) {
      alert('至少加入 2 个地点才能导出路线。');
      return;
    }
    const missing = places.filter((place) => !hasCoord(place)).length;
    if (missing && !confirm(`有 ${missing} 个地点没有坐标，不会被导出。继续？`)) return;
    const city = (places.find((place) => place.city) || {}).city || '';
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '导出中…'; }
    try {
      const data = window.TravelExport.fromRoute(col, resolvePlace, {
        title: col.name,
        city,
        id: `route-${col.id}-${Date.now()}`,
      });
      await window.TravelExport.download({ data, id: data.id, title: data.title });
    } catch (err) {
      alert('导出失败：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }

  async function exportCurrent(btn) {
    if (state.routeCol) {
      await exportRoute(btn);
      return;
    }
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
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '导出中…';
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
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  async function boot() {
    setupMap();
    sheet?.applyLayout();
    await loadLive();
    state.active = readActiveFromUrl();
    normalizeActive();
    writeUrl();
    renderAll({ fit: true });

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

    if (LIB.bindIO) LIB.bindIO('#libExport', '#libImport');
    const exportBtn = $('#exportHtml');
    if (exportBtn) exportBtn.addEventListener('click', () => exportCurrent(exportBtn));
    window.addEventListener('storage', (ev) => {
      if (ev.key && ev.key.startsWith('travel-library')) renderAll({ fit: false });
    });
  }

  boot();
})();
