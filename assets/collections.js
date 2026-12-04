/* 我的收藏：按收藏夹分组展示收藏地点，地图可同时显示一个或多个收藏夹。 */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  const LIB = window.TravelLibrary;
  if (!LIB) {
    $('#colStats').textContent = '收藏数据脚本未加载，请刷新页面重试。';
    return;
  }
  LIB.migrateLegacy();

  const CAT_SLUG = {
    美食: 'food', 景点: 'sight', 住宿: 'stay', 购物: 'shop', 玩乐: 'play', 交通: 'transit', 其他: 'other',
  };
  const catSlug = (cat) => CAT_SLUG[cat] || 'other';
  const ICONS = window.TRAVEL_ICONS || {};
  const CAT_ICON = {
    美食: 'maki:restaurant', 景点: 'maki:attraction', 住宿: 'maki:lodging', 购物: 'maki:shop',
    玩乐: 'maki:amusement-park', 交通: 'maki:rail', 其他: 'maki:marker',
  };

  function iconBody(name) {
    return ICONS[name] || ICONS['maki:marker'] || { v: '0 0 15 15', b: '' };
  }

  function pinHtml(place) {
    const ic = iconBody(place.icon || CAT_ICON[place.category || '其他']);
    const slug = place.cat || catSlug(place.category);
    const num = place.num != null && place.num !== '' ? `<b class="pin-num">${esc(place.num)}</b>` : '';
    return `<span class="pin pin-${slug}">`
      + `<svg class="pin-glyph" viewBox="${ic.v}" aria-hidden="true">${ic.b}</svg>${num}</span>`;
  }

  const state = {
    active: null,
    live: new Map(),
    indexMaps: [],
    markerById: new Map(),
  };

  let map = null;
  let dialogPlace = null;

  const MOBILE_Q = window.matchMedia('(max-width: 840px)');
  const isMobileLayout = () => MOBILE_Q.matches;
  const sidebarEl = document.getElementById('sidebar');
  const sheetBar = document.getElementById('sheetBar');
  let sheetState = 'half';
  let sheetDrag = null;

  function viewportHeight() {
    return (window.visualViewport && window.visualViewport.height) || window.innerHeight;
  }

  function sheetHeights() {
    const h = viewportHeight();
    return { peek: 52, half: Math.round(h * 0.48), full: Math.round(h * 0.88) };
  }

  function applySheetHeight(height, stateName) {
    if (!sidebarEl) return;
    sidebarEl.style.height = height + 'px';
    document.documentElement.style.setProperty('--sheet-h', height + 'px');
    if (stateName) {
      sheetState = stateName;
      sidebarEl.classList.toggle('sheet-peek', stateName === 'peek');
    }
  }

  function setSheet(stateName) {
    if (!isMobileLayout()) return;
    const heights = sheetHeights();
    applySheetHeight(heights[stateName] ?? heights.half, stateName);
  }

  function setupSheet() {
    if (!sheetBar) return;
    sheetBar.addEventListener('pointerdown', (ev) => {
      if (!isMobileLayout()) return;
      sheetDrag = {
        startY: ev.clientY,
        startH: sidebarEl.getBoundingClientRect().height,
        moved: false,
      };
      sidebarEl.classList.add('dragging');
      try { sheetBar.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    sheetBar.addEventListener('pointermove', (ev) => {
      if (!sheetDrag) return;
      const dy = ev.clientY - sheetDrag.startY;
      if (Math.abs(dy) > 4) sheetDrag.moved = true;
      const { peek, full } = sheetHeights();
      const height = Math.min(full, Math.max(peek, sheetDrag.startH - dy));
      applySheetHeight(height);
    });
    const finish = () => {
      if (!sheetDrag) return;
      sidebarEl.classList.remove('dragging');
      const { peek, half, full } = sheetHeights();
      const height = sidebarEl.getBoundingClientRect().height;
      const moved = sheetDrag.moved;
      sheetDrag = null;
      if (!moved) {
        setSheet(sheetState === 'full' ? 'half' : 'full');
        return;
      }
      const target = height < (peek + half) / 2 ? 'peek'
        : height < (half + full) / 2 ? 'half' : 'full';
      setSheet(target);
    };
    sheetBar.addEventListener('pointerup', finish);
    sheetBar.addEventListener('pointercancel', finish);
    sheetBar.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        setSheet(sheetState === 'full' ? 'half' : 'full');
      }
    });
  }

  function applyLayout() {
    if (!sidebarEl) return;
    if (isMobileLayout()) {
      setSheet(sheetState);
    } else {
      sidebarEl.style.height = '';
      sidebarEl.classList.remove('sheet-peek', 'dragging');
      document.documentElement.style.setProperty('--sheet-h', '0px');
    }
    if (map) setTimeout(() => map.invalidateSize(), 80);
  }

  function sheetOffset() {
    if (!isMobileLayout()) return 0;
    const heights = sheetHeights();
    return heights[sheetState] ?? heights.half;
  }

  const numOrNull = (value) => {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };
  const hasCoord = (place) => Number.isFinite(place.lng) && Number.isFinite(place.lat);

  function amapUrl(place) {
    if (place.poi_id) {
      return `https://uri.amap.com/poidetail?poiid=${encodeURIComponent(place.poi_id)}&src=travel-viewer&callnative=1`;
    }
    if (hasCoord(place)) {
      return `https://uri.amap.com/marker?position=${place.lng},${place.lat}`
        + `&name=${encodeURIComponent(place.name)}&src=travel-viewer&callnative=1`;
    }
    return '';
  }

  function sourceTitle(id) {
    return state.indexMaps.find((m) => m.id === id)?.title || '';
  }

  async function loadLive() {
    try {
      const res = await fetch('data/index.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('index.json');
      const index = await res.json();
      state.indexMaps = (index.maps || []).filter((m) => !m.private && m.file);
      const live = new Map();
      await Promise.all(state.indexMaps.map(async (meta) => {
        try {
          const r = await fetch(`data/${meta.file}`, { cache: 'no-cache' });
          if (!r.ok) return;
          const doc = await r.json();
          const title = meta.title || doc.title || meta.city || doc.city || meta.id;
          (doc.groups || []).forEach((group) => {
            (group.entries || []).forEach((entry) => {
              if (!entry || !entry.name) return;
              const id = LIB.placeId(entry);
              const source = { id: meta.id, title };
              const found = live.get(id);
              if (found) {
                if (!found.sources.some((s) => s.id === meta.id)) found.sources.push(source);
                return;
              }
              live.set(id, Object.assign({}, entry, {
                placeId: id,
                lng: numOrNull(entry.lng),
                lat: numOrNull(entry.lat),
                sources: [source],
                city: doc.city || meta.city || '',
              }));
            });
          });
        } catch (err) {
          console.warn('读取地图失败', meta.id, err);
        }
      }));
      state.live = live;
    } catch (err) {
      console.warn('地点数据加载失败，仅显示本地收藏快照', err);
      state.live = new Map();
    }
  }

  function resolvePlace(id) {
    const live = state.live.get(id);
    if (live) return live;
    const stored = LIB.get()?.places?.[id];
    if (stored) {
      const mapId = stored.source_map || '';
      return Object.assign({}, stored, {
        placeId: id,
        lng: numOrNull(stored.lng),
        lat: numOrNull(stored.lat),
        sources: mapId ? [{ id: mapId, title: sourceTitle(mapId) || mapId }] : [],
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
    return cols.map((col) => `<span class="all-tag col"><i style="background:${esc(col.color)}"></i>${esc(col.name)}</span>`).join('');
  }

  function collectionRow(place, current) {
    const others = LIB.collectionsOf(place.placeId).filter((col) => col.id !== current.id);
    const amap = amapUrl(place);
    const sub = [place.category || '其他', place.subtype, place.address].filter(Boolean).map(esc).join(' · ');
    return `<div class="col-place" data-pid="${esc(place.placeId)}">
      ${pinHtml(place)}
      <div class="col-place-main">
        <strong>${esc(place.name)}</strong>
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
    return `<section class="col-section" data-cid="${esc(col.id)}">
      <header class="col-sec-head">
        <i class="col-dot" style="background:${esc(col.color)}"></i>
        <h2>${esc(col.name)}</h2>
        <span class="col-sec-count">${places.length} 个地点</span>
        <div class="col-sec-actions">
          <button class="pl-btn" type="button" data-act="map">只看地图</button>
          <button class="pl-btn" type="button" data-act="rename">改名</button>
          <button class="pl-btn danger" type="button" data-act="delete">删除</button>
        </div>
      </header>
      <div class="col-sec-body">${places.map((place) => collectionRow(place, col)).join('')
        || '<div class="col-sec-empty">这个收藏夹还没有地点。</div>'}</div>
    </section>`;
  }

  function renderSections() {
    const wrap = $('#groups');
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
      section.querySelector('[data-act="map"]')?.addEventListener('click', () => {
        state.active = new Set([col.id]);
        writeUrl();
        if (isMobileLayout()) setSheet('peek');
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

  function renderMap(fit) {
    if (!map) return;
    state.markerById.forEach((marker) => map.removeLayer(marker));
    state.markerById.clear();
    const points = [];

    visibleIds().map(resolvePlace).filter(hasCoord).forEach((place) => {
      const icon = L.divIcon({
        className: 'pin-wrap',
        html: pinHtml(place),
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
      if (isMobileLayout()) options.paddingBottomRight = [0, sheetOffset()];
      map.fitBounds(L.latLngBounds(points).pad(0.15), options);
    } else {
      map.setView([35, 105], 4, { animate: false });
    }
  }

  function popupHtml(place) {
    const cols = LIB.collectionsOf(place.placeId);
    const amap = amapUrl(place);
    const meta = [place.category || '其他', place.subtype, (place.sources || [])[0]?.title].filter(Boolean).map(esc).join(' · ');
    return `<div class="all-pop">
      <h3>${esc(place.name)}</h3>
      <div class="pop-meta">${meta}</div>
      ${place.address ? `<p class="pop-addr">${esc(place.address)}</p>` : ''}
      ${place.note ? `<p class="pop-note">${esc(place.note)}</p>` : ''}
      <div class="pop-cols">${cols.length ? collectionTags(cols) : '<span class="pop-none">还没收藏</span>'}</div>
      <div class="pop-actions">
        <button class="primary-btn" type="button" data-act="members">收藏夹</button>
        ${amap ? `<a class="tool-btn" href="${esc(amap)}" target="_blank" rel="noopener">高德打开</a>` : ''}
      </div>
    </div>`;
  }

  function updateMeta() {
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

  function ensureCollections() {
    if (!LIB.collections().length) LIB.createCollection(LIB.DEFAULT_NAME || '默认收藏');
    return LIB.collections();
  }

  function drawDialog() {
    const place = dialogPlace;
    if (!place) return;
    const cols = ensureCollections();
    const held = new Set(LIB.collectionsOf(place.placeId).map((col) => col.id));
    $('#placeCollectionsList').innerHTML = cols.map((col) => `<label class="col-opt">
      <input type="checkbox" value="${esc(col.id)}"${held.has(col.id) ? ' checked' : ''}>
      <i style="background:${esc(col.color)}"></i>
      <span>${esc(col.name)}</span>
      <b>${(col.poi_ids || []).length}</b>
    </label>`).join('');
    $$('#placeCollectionsList input').forEach((input) => {
      input.addEventListener('change', () => {
        try {
          LIB.setMembership(place, place.sources?.[0]?.id || place.source_map || '', place.city || '', input.value, input.checked);
        } catch (err) {
          alert(err.message);
        }
        renderAll({ fit: false });
        drawDialog();
      });
    });
  }

  function openDialog(place) {
    dialogPlace = place;
    $('#placeCollectionsTitle').textContent = `收藏「${place.name}」`;
    drawDialog();
    const dlg = $('#placeCollectionsDialog');
    if (!dlg.open) dlg.showModal();
  }

  function locate(place) {
    if (!map || !hasCoord(place)) return;
    if (isMobileLayout()) setSheet('peek');
    map.panTo([place.lat, place.lng], { animate: true, duration: 0.45 });
    const marker = state.markerById.get(place.placeId);
    if (marker) marker.openPopup();
  }

  function setupMap() {
    map = L.map('map', {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,
      touchZoom: false,
      zoomSnap: 0.1,
    });
    L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
      subdomains: ['1', '2', '3', '4'],
      maxZoom: 18,
      attribution: '© 高德地图',
    }).addTo(map);
    map.setView([35, 105], 4);
    window.TravelMapGestures?.attach(map);
    window.TravelGeo?.attach(map, {
      onLocate: () => { if (isMobileLayout()) setSheet('peek'); },
    });
  }

  function setupDialog() {
    const dlg = $('#placeCollectionsDialog');
    $('#placeCollectionsClose').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { dialogPlace = null; });
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) dlg.close();
    });
    $('#placeNewCollectionBtn').addEventListener('click', () => {
      const name = (prompt('新收藏夹名称，如 广州3日游', '') || '').trim();
      if (!name || !dialogPlace) return;
      let col;
      try {
        col = LIB.createCollection(name);
      } catch (err) {
        alert(err.message);
        return;
      }
      LIB.setMembership(dialogPlace, dialogPlace.sources?.[0]?.id || dialogPlace.source_map || '', dialogPlace.city || '', col.id, true);
      renderAll({ fit: false });
      drawDialog();
    });
  }

  async function boot() {
    setupMap();
    setupSheet();
    applyLayout();
    setupDialog();
    window.addEventListener('resize', applyLayout);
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

    if (LIB.bindIO) LIB.bindIO('#libExport', '#libImport');
    window.addEventListener('storage', (ev) => {
      if (ev.key && ev.key.startsWith('travel-library')) renderAll({ fit: false });
    });
  }

  boot();
})();
