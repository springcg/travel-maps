/* 我的路线：多条命名路线，地点以快照形式独立保存。 */
(() => {
  'use strict';

  const { esc, $, $$, hasCoord, isMobileLayout, filterChip } = window.TravelCore;
  const { pinHtml } = window.TravelCategories;
  const { amapUrl } = window.TravelData;
  const LIB = window.TravelLibrary;
  if (!LIB) {
    const h = document.querySelector('.side-head h1');
    if (h) h.textContent = '路线数据未加载，请刷新页面';
    return;
  }
  LIB.migrateLegacy();

  const state = {
    routeId: null,
    edit: false,
    live: new Map(),
    liveList: [],
    titles: new Map(),
    markerById: new Map(),
    add: {
      source: 'all',
      filters: new Set(),
    },
    pick: {
      source: 'collections',
      filters: new Set(),
      query: '',
      picked: new Set(),
      candidates: [],
      skipped: 0,
      fromPlay: false,
    },
  };

  let map = null;
  let routeLayer = null;
  let overviewMarkers = null;
  let overviewLines = [];
  let suppressRowClickUntil = 0;

  const sidebarEl = document.getElementById('sidebar');
  const sheetBar = document.getElementById('sheetBar');
  const sheet = window.TravelSheet.create({
    sidebar: sidebarEl,
    handle: sheetBar,
    onLayout: () => { if (map) setTimeout(() => map.invalidateSize(), 80); },
  });
  const picker = document.getElementById('placePicker');

  async function loadLive() {
    try {
      const loaded = await window.TravelData.loadAllPlaces();
      state.live = loaded.places;
      state.liveList = loaded.list || [...loaded.places.values()];
      state.titles = loaded.titles;
    } catch (err) {
      console.warn('地点数据加载失败，仅显示本机收藏快照', err);
      state.live = new Map();
      state.liveList = [];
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

  function allCollectedIds() {
    const ids = new Set();
    LIB.collections().forEach((col) => (col.poi_ids || []).forEach((id) => ids.add(id)));
    return [...ids];
  }

  function orderIds(route) {
    return route && Array.isArray(route.order) ? route.order : [];
  }

  function orderedEntries(route) {
    const byId = new Map(route.entries.map((entry) => [entry.placeId, entry]));
    return orderIds(route).map((id) => byId.get(id)).filter(Boolean);
  }

  function unorderedEntries(route) {
    const ids = new Set(orderIds(route));
    return route.entries.filter((entry) => !ids.has(entry.placeId));
  }

  function candidatePool(route, source) {
    if (source === 'all') {
      const inRoute = new Set(route.entries.map((entry) => entry.placeId));
      const candidates = [];
      let skipped = 0;
      state.liveList.forEach((place) => {
        if (!place || !place.placeId || inRoute.has(place.placeId)) return;
        if (!hasCoord(place)) {
          skipped += 1;
          return;
        }
        candidates.push(place);
      });
      return { candidates, skipped };
    }
    const inRoute = new Set(route.entries.map((entry) => entry.placeId));
    const candidates = [];
    let skipped = 0;
    allCollectedIds().forEach((id) => {
      if (inRoute.has(id)) return;
      const place = resolvePlace(id);
      if (!place || !hasCoord(place)) {
        skipped += 1;
        return;
      }
      candidates.push(place);
    });
    return { candidates, skipped };
  }

  function currentRoute() {
    return state.routeId ? LIB.route(state.routeId) : null;
  }

  function readRouteFromUrl() {
    const id = new URLSearchParams(location.search).get('route');
    return id && LIB.route(id) ? id : null;
  }

  function readEditFromUrl() {
    return new URLSearchParams(location.search).get('edit') === '1';
  }

  function writeUrl() {
    const url = new URL(location.href);
    if (state.routeId) {
      url.searchParams.set('route', state.routeId);
      if (state.edit) url.searchParams.set('edit', '1');
      else url.searchParams.delete('edit');
    } else {
      url.searchParams.delete('route');
      url.searchParams.delete('edit');
    }
    history.replaceState(null, '', url.pathname + url.search);
  }

  function fmtDate(value) {
    const d = new Date(value || '');
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function routeStartDate(route) {
    const value = route && route.start_date;
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : fmtDate(new Date());
  }

  function routeSub(place) {
    return [place.category || '其他', place.address].filter(Boolean).map(esc).join(' · ');
  }

  function amapNavUrl(place) {
    if (!hasCoord(place)) return '';
    return `https://uri.amap.com/navigation?to=${place.lng},${place.lat},${encodeURIComponent(place.name || '')}`
      + '&mode=car&coordinate=gaode&src=travel-viewer&callnative=1';
  }

  let toastTimer = null;

  function toast(text) {
    const el = document.getElementById('routeToast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 1700);
  }

  function rerender(options) {
    const groups = document.getElementById('groups');
    const top = groups ? groups.scrollTop : 0;
    renderAll(options);
    if (groups) requestAnimationFrame(() => { groups.scrollTop = top; });
  }

  function placeInFilters(place, filters) {
    if (!filters || !filters.size) return true;
    return LIB.collectionsOf(place).some((col) => filters.has(col.id));
  }

  function guideNoFor(entry) {
    if (Number.isFinite(entry.guide_no)) return entry.guide_no;
    const live = state.live.get(entry.placeId);
    if (!live || !live.guide_nos) return null;
    if (entry.source_map && Number.isFinite(live.guide_nos[entry.source_map])) {
      return live.guide_nos[entry.source_map];
    }
    if (Number.isFinite(live.guide_no)) return live.guide_no;
    const values = Object.values(live.guide_nos).filter((n) => Number.isFinite(n));
    return values.length ? values[0] : null;
  }

  function candidateGuideNo(place) {
    return Number.isFinite(place.guide_no) ? place.guide_no : null;
  }

  function toggleFilter(set, id) {
    if (!id) set.clear();
    else if (set.has(id)) set.delete(id);
    else set.add(id);
  }

  function collectionCount(col, route) {
    if (!route) return (col.poi_ids || []).length;
    const inRoute = new Set(route.entries.map((entry) => entry.placeId));
    return (col.poi_ids || []).filter((id) => !inRoute.has(id) && hasCoord(resolvePlace(id))).length;
  }

  function collectionTotal(col) {
    return (col.poi_ids || []).filter((id) => hasCoord(resolvePlace(id))).length;
  }

  function allCollectedTotal() {
    return allCollectedIds().filter((id) => hasCoord(resolvePlace(id))).length;
  }

  function candidateTotal() {
    return state.liveList.filter(hasCoord).length;
  }

  function chipCount(remaining, total) {
    return `${remaining}/${total}`;
  }

  function chipTitle(remaining, total) {
    return `还剩 ${remaining} 个，共 ${total} 个`;
  }

  function defaultChip(active, count, total, color) {
    return filterChip({
      label: '全部收藏',
      count: chipCount(count, total),
      active,
      dot: color || '#1f6f6b',
      attrs: { 'data-default': '1', title: chipTitle(count, total) },
    });
  }

  function allPlacesChip(active, count, total) {
    return filterChip({
      label: '全部地点',
      count: chipCount(count, total),
      active,
      dot: '#7b8794',
      attrs: { 'data-source': 'all', title: chipTitle(count, total) },
    });
  }

  function collectionChip(col, active, count, total) {
    return filterChip({
      label: col.name,
      count: chipCount(count, total),
      active,
      dot: col.color,
      attrs: { 'data-col': col.id, title: chipTitle(count, total) },
    });
  }

  function placePopup(place, options) {
    const opts = options || {};
    const amap = amapUrl(place);
    const manual = place.manual ? '<span class="manual-tag">手动添加</span>' : '';
    const actions = opts.actions || (opts.action ? [opts.action] : []);
    const actionHtml = actions.map((action, index) => (
      `<button class="${index === 0 ? 'primary-btn' : 'tool-btn'}" type="button" data-pop-action="${index}">${esc(action.label)}</button>`
    )).join('');
    return `<div class="all-pop" data-pid="${esc(place.placeId || '')}" data-wx-date="${esc(opts.weatherDate || '')}">
      <h3>${esc(place.name)}</h3>
      <div class="pop-meta">${routeSub(place) || '暂无地址'}${manual}</div>
      ${opts.status ? `<p class="pop-note">${esc(opts.status)}</p>` : ''}
      ${place.note ? `<p class="pop-note">${esc(place.note)}</p>` : ''}
      ${(actionHtml || amap) ? `<div class="pop-actions">${actionHtml}${amap ? `<a class="tool-btn" href="${esc(amap)}" target="_blank" rel="noopener">高德打开</a>` : ''}</div>` : ''}
    </div>`;
  }

  function bindPlacePopup(marker, place, options) {
    const opts = options || {};
    const actions = opts.actions || (opts.action ? [opts.action] : []);
    // 手机上地图顶部的悬浮导航会盖住弹窗，顶部多留一条避让空间。
    const topPad = isMobileLayout() ? 56 : 12;
    marker.bindPopup(placePopup(place, opts), {
      maxWidth: 310,
      autoPanPaddingTopLeft: [12, topPad],
    });
    marker.on('popupopen', (ev) => {
      const host = ev.popup.getElement();
      if (!host) return;
      if (window.TravelWeather) {
        const stopWatch = window.TravelWeather.watchPopup(ev.popup);
        marker.on('popupclose', stopWatch, { once: true });
      }
      if (!actions.length) return;
      host.querySelectorAll('[data-pop-action]').forEach((btn) => {
        const action = actions[Number(btn.dataset.popAction)];
        if (!action) return;
        btn.addEventListener('click', () => {
          marker.closePopup();
          action.onClick();
        }, { once: true });
      });
    });
  }

  function updateMeta(route) {
    if (route) {
      const count = state.edit ? route.entries.length : orderedEntries(route).length;
      const pending = state.edit ? 0 : route.entries.length - count;
      const missing = route.entries.filter((entry) => !hasCoord(entry)).length;
      $('#sheetMini').textContent = state.edit
        ? `路线 · ${count} 个地点`
        : `路线 · ${count} 站${pending ? ` · ${pending} 个待排` : ''}`;
      const note = $('#routeNoCoord');
      if (missing) {
        note.hidden = false;
        note.textContent = `${missing} 个地点没有坐标，不会显示在地图上。`;
      } else {
        note.hidden = true;
      }
      return;
    }
    $('#sheetMini').textContent = `${LIB.routes().length} 条路线`;
    $('#routeNoCoord').hidden = true;
  }

  function renderAll({ fit = false } = {}) {
    const route = currentRoute();
    if (state.routeId && !route) state.routeId = null;
    renderSidebar(route);
    renderMap(route, fit);
    updateMeta(route);
    document.body.classList.toggle('route-open', !!route);
  }

  function renderSidebar(route) {
    const wrap = $('#groups');
    if (route && state.edit) renderEditor(route, wrap);
    else if (route) renderPlay(route, wrap);
    else renderList(wrap);
  }

  function renderList(wrap) {
    const routes = LIB.routes().slice().sort((a, b) => {
      const av = String(a.updated_at || a.created_at || '');
      const bv = String(b.updated_at || b.created_at || '');
      return bv.localeCompare(av);
    });
    if (!routes.length) {
      wrap.innerHTML = `<div class="route-empty-card">
        <p><strong>还没有路线</strong></p>
        <p class="route-empty-hint">先建一条路线，再从收藏夹整批加入地点，或者搜索补点。</p>
        <button class="primary-btn" id="emptyNewRoute" type="button">＋ 新建路线</button>
      </div>`;
      $('#emptyNewRoute')?.addEventListener('click', newRoute);
      return;
    }
    wrap.innerHTML = `<div class="route-list-head">${routes.length} 条路线</div>`
      + routes.map((route) => {
        const date = fmtDate(route.updated_at || route.created_at);
        const meta = [`${route.entries.length} 个地点`, date].filter(Boolean).join(' · ');
        return `<button class="route-card" type="button" data-rid="${esc(route.id)}">
          <i class="col-dot" style="background:${esc(route.color)}"></i>
          <span class="route-card-main"><strong>${esc(route.name)}</strong>${route.imported ? '<span class="import-tag">来自导入</span>' : ''}<small>${meta}</small></span>
          <span class="route-card-go" aria-hidden="true">→</span>
        </button>`;
      }).join('');
    $$('.route-card', wrap).forEach((card) => {
      card.addEventListener('click', () => openRoute(card.dataset.rid));
    });
  }

  function orderRow(entry, index, total, color) {
    const missing = !hasCoord(entry);
    return `<div class="route-row" data-pid="${esc(entry.placeId)}" data-index="${index}" draggable="true" title="拖动排序">
      <span class="route-no" style="background:${esc(color || '#1f6f6b')}">${index + 1}</span>
      ${pinHtml(entry, { number: guideNoFor(entry) })}
      <div class="route-main">
        <strong>${esc(entry.name)}</strong>${entry.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${routeSub(entry) || '暂无地址'}</small>
        ${missing ? '<small class="route-nocoord">未定位，不会显示在地图上</small>' : ''}
      </div>
      <div class="route-actions">
        <button class="rt-btn" type="button" data-act="up" title="上移" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button class="rt-btn" type="button" data-act="down" title="下移" ${index === total - 1 ? 'disabled' : ''}>↓</button>
        <button class="rt-btn danger" type="button" data-act="unsequence">移出顺序</button>
      </div>
    </div>`;
  }

  function poolRow(entry, options) {
    const opts = options || {};
    const missing = !hasCoord(entry);
    const seq = opts.index
      ? `<span class="route-no" style="background:${esc(opts.color || '#1f6f6b')}">${opts.index}</span>`
      : '<span class="route-no ghost" aria-hidden="true">·</span>';
    const actions = opts.orderMode
      ? `<button class="rt-btn" type="button" data-act="sequence">下一站</button>
         <button class="rt-btn danger" type="button" data-act="remove">移出</button>`
      : `<span class="route-state${opts.sequenced ? ' on' : ''}">${opts.sequenced ? '已排' : '待排'}</span>
         <button class="rt-btn danger" type="button" data-act="remove">移出</button>`;
    return `<div class="route-row pool-row" data-pid="${esc(entry.placeId)}">
      ${seq}
      ${pinHtml(entry, { number: guideNoFor(entry) })}
      <div class="route-main">
        <strong>${esc(entry.name)}</strong>${entry.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${routeSub(entry) || '暂无地址'}</small>
        ${missing ? '<small class="route-nocoord">未定位，不会显示在地图上</small>' : ''}
      </div>
      <div class="route-actions">${actions}</div>
    </div>`;
  }

  function candidatePlaces(route) {
    return candidatePool(route, state.add.source).candidates.filter((place) => (
      state.add.source === 'all' || placeInFilters(place, state.add.filters)
    ));
  }

  function candidateRow(place) {
    return `<div class="route-row pool-row" data-pid="${esc(place.placeId)}">
      <span class="route-no ghost" aria-hidden="true">·</span>
      ${pinHtml(place, { number: candidateGuideNo(place) })}
      <div class="route-main">
        <strong>${esc(place.name)}</strong>${place.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${routeSub(place) || '暂无地址'}</small>
      </div>
      <div class="route-actions">
        <button class="rt-btn" type="button" data-cand-act="next">下一站</button>
        <button class="rt-btn" type="button" data-cand-act="add">选地点</button>
      </div>
    </div>`;
  }

  function renderCandidateList(route) {
    const box = document.getElementById('routeCandidates');
    if (!box || !route) return;
    const pool = candidatePool(route, state.add.source);
    const places = candidatePlaces(route);
    box.innerHTML = places.length
      ? places.map(candidateRow).join('')
      : `<p class="route-rest-empty">${state.add.source === 'all' ? '所有地点都已选进路线。' : '当前筛选下没有未选择的地点。'}</p>`;
    const count = document.getElementById('routeCandidateCount');
    if (count) count.textContent = `${places.length} 个${pool.skipped ? ` · ${pool.skipped} 个未定位` : ''}`;
  }

  function addPlaceToPool(route, place) {
    const first = route.entries.length === 0;
    LIB.addRoutePlaces(route.id, [place]);
    rerender({ fit: first });
    toast(`已选进路线：${place.name}`);
  }

  function addPlaceToOrder(route, place) {
    const first = route.entries.length === 0;
    LIB.addRoutePlaces(route.id, [place]);
    LIB.appendToRouteOrder(route.id, place.placeId);
    rerender({ fit: first });
    toast(`已加为下一站：${place.name}`);
  }

  function renderAddFilters(route) {
    const wrap = document.getElementById('routeAddFilters');
    if (!wrap) return;
    const cols = LIB.collections();
    const ids = new Set(cols.map((col) => col.id));
    [...state.add.filters].forEach((id) => { if (!ids.has(id)) state.add.filters.delete(id); });
    const collPool = candidatePool(route, 'collections');
    const allPool = candidatePool(route, 'all');
    const onCollections = state.add.source !== 'all';
    wrap.innerHTML = allPlacesChip(!onCollections, allPool.candidates.length, candidateTotal())
      + defaultChip(onCollections && !state.add.filters.size, collPool.candidates.length, allCollectedTotal())
      + cols.map((col) => collectionChip(col, onCollections && state.add.filters.has(col.id), collectionCount(col, route), collectionTotal(col))).join('');
  }

  function orderModeHtml(route) {
    const ordered = orderedEntries(route);
    const rest = unorderedEntries(route);
    const orderedRows = ordered.map((entry, index) => orderRow(entry, index, ordered.length, route.color)).join('');
    const restRows = rest.map((entry) => poolRow(entry, { orderMode: true })).join('');
    return `<div class="route-order-block">
      <div class="route-pool-head">
        <strong>路线顺序</strong>
        <span>${ordered.length} / ${route.entries.length} 已排</span>
        ${ordered.length ? '<button class="rt-btn" type="button" data-act="clear-order">清空顺序</button>' : ''}
      </div>
      <div class="route-list" id="routeStops">${orderedRows || '<p class="route-rest-empty">还没有排顺序。点地图上的深色点查看介绍，在弹窗里点「下一站」，或在下方点「下一站」。</p>'}</div>
      <div class="route-pool-head rest-head">
        <strong>待排地点</strong>
        <span>${rest.length} 个</span>
      </div>
      <div class="route-list">${restRows || '<p class="route-rest-empty">所有地点都已排好。</p>'}</div>
      <div class="route-pool-head rest-head">
        <strong>未选择地点</strong>
        <span id="routeCandidateCount"></span>
      </div>
      <div class="route-list route-candidate-list" id="routeCandidates"></div>
    </div>`;
  }

  function playRow(entry, index, route) {
    const missing = !hasCoord(entry);
    const pending = !Number.isInteger(index);
    const nav = missing ? '' : `<a class="play-nav" href="${esc(amapNavUrl(entry))}" target="_blank" rel="noopener" aria-label="高德导航到${esc(entry.name)}">导航</a>`;
    return `<div class="route-row play-row${missing ? ' no-coord' : ''}" data-pid="${esc(entry.placeId)}"${pending ? '' : ` data-index="${index}"`} role="button" tabindex="0">
      <span class="route-no${pending ? ' ghost' : ''}"${pending ? ' aria-hidden="true"' : ` style="background:${esc(route.color || '#1f6f6b')}"`}>${pending ? '·' : index + 1}</span>
      <div class="route-main">
        <span class="play-line"><b>${pending ? '还没排顺序' : `第 ${index + 1} 站`}</b></span>
        <strong>${esc(entry.name)}</strong>${entry.manual ? '<span class="manual-tag">手动添加</span>' : ''}
        <small>${routeSub(entry) || '暂无地址'}</small>
        ${missing ? '<small class="route-nocoord">未定位，不会显示在地图上</small>' : ''}
      </div>
      ${nav}
    </div>`;
  }

  function renderPlay(route, wrap) {
    const stations = orderedEntries(route);
    const pending = unorderedEntries(route);
    const start = routeStartDate(route);
    const missing = stations.filter((entry) => !hasCoord(entry)).length;
    const meta = `${stations.length} 站${pending.length ? ` · ${pending.length} 个待排` : ''}${missing ? ` · ${missing} 个未定位` : ''}`;
    wrap.innerHTML = `<section class="route-panel route-play">
      <div class="route-topline">
        <a class="route-back" href="maps.html?tab=routes">← 所有路线</a>
        <div class="route-topline-actions">
          <button class="rt-btn" type="button" data-act="add-place">＋ 添加地点</button>
          <button class="rt-btn primary" type="button" data-act="edit">编辑</button>
        </div>
      </div>
      <header class="route-head">
        <div class="route-name"><i class="col-dot" style="background:${esc(route.color)}"></i><h2>${esc(route.name)}</h2>${route.imported ? '<span class="import-tag">来自导入</span>' : ''}</div>
      </header>
      <p class="play-meta"><span>${esc(meta)}</span><label class="play-date-label" for="playStartDate">出发日期</label><input id="playStartDate" class="play-date-input" type="date" value="${esc(start)}"></p>
      <div class="route-list play-list">${stations.length
        ? stations.map((entry, index) => playRow(entry, index, route)).join('')
        : '<p class="route-rest-empty">还没有排顺序，所以还没有路线。点右上角「编辑」，把地点排成路线。</p>'}</div>
      ${pending.length ? `<div class="route-pool-head rest-head">
        <strong>还没排顺序</strong>
        <span>${pending.length} 个</span>
      </div>
      <div class="route-list play-list">${pending.map((entry) => playRow(entry, null, route)).join('')}</div>` : ''}
    </section>`;

    wrap.querySelector('#playStartDate')?.addEventListener('change', (ev) => {
      LIB.setRouteStartDate(route.id, ev.target.value);
      rerender({ fit: false });
      window.TravelWeather?.refresh();
    });

    wrap.querySelector('[data-act="edit"]')?.addEventListener('click', () => {
      state.edit = true;
      writeUrl();
      if (isMobileLayout()) sheet?.set('full');
      renderAll({ fit: false });
    });

    wrap.querySelector('[data-act="add-place"]')?.addEventListener('click', () => {
      openPicker({ fromPlay: true });
    });

    wrap.querySelectorAll('.play-row').forEach((row) => {
      const entry = route.entries.find((item) => item.placeId === row.dataset.pid);
      if (!entry) return;
      row.addEventListener('click', (ev) => {
        if (ev.target.closest('a, button')) return;
        focusRoutePlace(entry);
      });
      row.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        if (ev.target.closest('a, button')) return;
        ev.preventDefault();
        focusRoutePlace(entry);
      });
    });
  }

  function renderEditor(route, wrap) {
    const entries = route.entries;
    const ordered = orderedEntries(route);
    const missing = entries.filter((entry) => !hasCoord(entry)).length;
    const hint = `${entries.length} 个地点${missing ? ` · ${missing} 个无坐标` : ''}。筛选只控制地图上显示哪些候选；点浅色地点或下方「未选择地点」，点「选地点」先放进路线，或点「下一站」直接排在末尾。深色是路线里的地点。`;
    const sourceCol = route.collectionId ? LIB.collection(route.collectionId) : null;
    const sourceLine = sourceCol
      ? `<p class="route-source-line">候选点来自收藏夹「${esc(LIB.isDefaultCollection(sourceCol) ? '全部收藏' : sourceCol.name)}」，地图上只显示那里还没加进路线的地点。<a href="collections.html">去收藏夹</a></p>`
      : '';
    wrap.innerHTML = `<section class="route-panel route-editor">
      <div class="route-topline">
        <a class="route-back" href="maps.html?tab=routes">← 所有路线</a>
        <button class="rt-btn primary" type="button" data-act="done">完成</button>
      </div>
      <header class="route-head">
        <div class="route-name"><i class="col-dot" style="background:${esc(route.color)}"></i><h2>${esc(route.name)}</h2>${route.imported ? '<span class="import-tag">来自导入</span>' : ''}</div>
        <div class="route-head-actions">
          <button class="rt-btn" type="button" data-act="batch">批量添加</button>
          <button class="rt-btn" type="button" data-act="share">分享与数据</button>
          <button class="rt-btn" type="button" data-act="rename">改名</button>
          <button class="rt-btn danger" type="button" data-act="delete-route">删除</button>
        </div>
      </header>
      <p class="route-hint">${hint}</p>
      ${sourceLine}
      <div id="routeAddFilters" class="route-filters" role="group" aria-label="地图上显示哪些候选地点"></div>
      ${orderModeHtml(route)}
    </section>`;

    wrap.querySelector('[data-act="done"]')?.addEventListener('click', () => {
      state.edit = false;
      writeUrl();
      if (isMobileLayout()) sheet?.set('half');
      renderAll({ fit: false });
    });
    wrap.querySelector('[data-act="rename"]')?.addEventListener('click', () => {
      const name = (prompt('重命名路线', route.name) || '').trim();
      if (!name || name === route.name) return;
      try {
        LIB.renameRoute(route.id, name);
        renderAll({ fit: false });
      } catch (err) {
        alert(err.message);
      }
    });
    wrap.querySelector('[data-act="delete-route"]')?.addEventListener('click', () => {
      if (!confirm(`删除路线「${route.name}」？收藏的地点不会被删除。`)) return;
      LIB.deleteRoute(route.id);
      state.routeId = null;
      state.edit = false;
      writeUrl();
      if (isMobileLayout()) sheet?.set('half');
      renderAll({ fit: true });
    });
    wrap.querySelector('[data-act="share"]')?.addEventListener('click', () => shareRoute(route));
    wrap.querySelector('[data-act="batch"]')?.addEventListener('click', () => openPicker());

    wrap.querySelector('#routeAddFilters')?.addEventListener('click', (ev) => {
      const allBtn = ev.target.closest('[data-source]');
      const defBtn = ev.target.closest('[data-default]');
      const colBtn = ev.target.closest('[data-col]');
      if (!allBtn && !defBtn && !colBtn) return;
      if (allBtn) {
        state.add.source = 'all';
        state.add.filters.clear();
      } else if (defBtn) {
        state.add.source = 'collections';
        state.add.filters.clear();
      } else {
        state.add.source = 'collections';
        toggleFilter(state.add.filters, colBtn.dataset.col);
      }
      renderAddFilters(route);
      renderCandidateList(route);
      renderMap(route, false);
    });
    renderAddFilters(route);
    renderCandidateList(route);

    document.getElementById('routeCandidates')?.addEventListener('click', (ev) => {
      const row = ev.target.closest('.route-row');
      if (!row) return;
      const place = candidatePlaces(route).find((item) => item.placeId === row.dataset.pid);
      if (!place) return;
      const act = ev.target.closest('[data-cand-act]');
      if (!act) {
        focusRoutePlace(place);
        return;
      }
      if (act.dataset.candAct === 'add') addPlaceToPool(route, place);
      else addPlaceToOrder(route, place);
    });

    wrap.querySelectorAll('[data-act="remove"]').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.route-row');
      if (!row) return;
      LIB.removeRoutePlace(route.id, row.dataset.pid);
      rerender({ fit: true });
    }));
    wrap.querySelectorAll('[data-act="sequence"]').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.route-row');
      if (!row) return;
      LIB.appendToRouteOrder(route.id, row.dataset.pid);
      rerender({ fit: false });
      toast('已排到路线末尾');
    }));
    wrap.querySelectorAll('[data-act="unsequence"]').forEach((btn) => btn.addEventListener('click', () => {
      const row = btn.closest('.route-row');
      if (!row) return;
      LIB.removeFromRouteOrder(route.id, row.dataset.pid);
      rerender({ fit: false });
    }));
    wrap.querySelector('[data-act="clear-order"]')?.addEventListener('click', () => {
      if (!confirm('清空路线顺序？地点还会保留在这条路线里。')) return;
      LIB.clearRouteOrder(route.id);
      rerender({ fit: false });
    });

    wrap.querySelectorAll('.route-row').forEach((row) => {
      row.addEventListener('click', (ev) => {
        if (ev.target.closest('button, a')) return;
        if (Date.now() < suppressRowClickUntil) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        const entry = route.entries.find((item) => item.placeId === row.dataset.pid);
        if (entry) focusRoutePlace(entry);
      });
    });

    const stopsBox = wrap.querySelector('#routeStops');
    let dragPid = null;
    wrap.querySelectorAll('#routeStops .route-row').forEach((row) => {
      const pid = row.dataset.pid;
      row.querySelector('[data-act="up"]')?.addEventListener('click', () => {
        LIB.moveRoutePlace(route.id, pid, -1);
        rerender({ fit: false });
      });
      row.querySelector('[data-act="down"]')?.addEventListener('click', () => {
        LIB.moveRoutePlace(route.id, pid, 1);
        rerender({ fit: false });
      });
      row.addEventListener('dragstart', (ev) => {
        if (document.body.classList.contains('route-drag-active')) {
          ev.preventDefault();
          return;
        }
        dragPid = pid;
        row.classList.add('dragging');
        try {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', pid);
        } catch (err) {}
      });
      row.addEventListener('dragend', () => {
        dragPid = null;
        row.classList.remove('dragging');
      });
      row.addEventListener('dragover', (ev) => {
        if (!dragPid) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        if (pid === dragPid) return;
        const dragged = stopsBox?.querySelector(`.route-row[data-pid="${CSS.escape(dragPid)}"]`);
        if (!dragged || dragged === row) return;
        const rect = row.getBoundingClientRect();
        const after = ev.clientY >= rect.top + rect.height / 2;
        if (after ? row.nextElementSibling === dragged : row.previousElementSibling === dragged) return;
        if (after) row.after(dragged);
        else row.before(dragged);
      });
    });

    stopsBox?.addEventListener('dragover', (ev) => {
      if (dragPid) ev.preventDefault();
    });
    stopsBox?.addEventListener('drop', (ev) => {
      if (!dragPid) return;
      ev.preventDefault();
      const moved = dragPid;
      dragPid = null;
      const rows = [...stopsBox.querySelectorAll('.route-row')];
      const dragged = rows.find((row) => row.dataset.pid === moved);
      if (!dragged) return;
      dragged.classList.remove('dragging');
      LIB.moveRoutePlaceTo(route.id, moved, rows.indexOf(dragged));
      rerender({ fit: false });
    });

    setupTouchSort(route, stopsBox);
  }

  /* 手机长按拖动排序：阻止滚动，按指针位置实时调整行顺序。 */
  function setupTouchSort(route, stopsBox) {
    if (!stopsBox) return;
    let press = null;
    let dragging = null;
    let touchMoveBlocker = null;

    function clearPress() {
      if (!press) return;
      clearTimeout(press.timer);
      press = null;
    }

    function beginDrag() {
      if (!press) return;
      const { row, pid, pointerId } = press;
      clearTimeout(press.timer);
      press.timer = null;
      dragging = { row, pid, pointerId };
      clearPress();
      row.classList.add('dragging', 'touch-dragging');
      document.body.classList.add('route-drag-active');
      if (navigator.vibrate) {
        try { navigator.vibrate(12); } catch (err) {}
      }
      touchMoveBlocker = (ev) => { if (ev.cancelable) ev.preventDefault(); };
      document.addEventListener('touchmove', touchMoveBlocker, { passive: false });
    }

    function finishDrag(commit) {
      if (!dragging) return;
      const { row, pid } = dragging;
      dragging = null;
      row.classList.remove('dragging', 'touch-dragging');
      document.body.classList.remove('route-drag-active');
      if (touchMoveBlocker) {
        document.removeEventListener('touchmove', touchMoveBlocker, { passive: false });
        touchMoveBlocker = null;
      }
      suppressRowClickUntil = Date.now() + 500;
      if (commit) {
        const rows = [...stopsBox.querySelectorAll('.route-row')];
        const index = rows.indexOf(row);
        if (index !== -1) LIB.moveRoutePlaceTo(route.id, pid, index);
      }
      rerender({ fit: false });
    }

    stopsBox.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' || ev.button !== 0) return;
      if (ev.target.closest('button, a, input')) return;
      const row = ev.target.closest('.route-row');
      if (!row || !stopsBox.contains(row)) return;
      clearPress();
      const pid = row.dataset.pid;
      press = {
        row,
        pid,
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        timer: setTimeout(beginDrag, 320),
      };
    });

    stopsBox.addEventListener('pointermove', (ev) => {
      if (dragging) {
        if (ev.pointerId !== dragging.pointerId) return;
        if (ev.cancelable) ev.preventDefault();
        const row = dragging.row;
        const others = [...stopsBox.querySelectorAll('.route-row')].filter((item) => item !== row);
        const target = others.find((item) => {
          const rect = item.getBoundingClientRect();
          return ev.clientY < rect.top + rect.height / 2;
        });
        if (target) {
          if (row.nextElementSibling !== target) stopsBox.insertBefore(row, target);
        } else if (stopsBox.lastElementChild !== row) {
          stopsBox.appendChild(row);
        }
        return;
      }
      if (!press || ev.pointerId !== press.pointerId) return;
      if (Math.hypot(ev.clientX - press.startX, ev.clientY - press.startY) > 10) clearPress();
    });

    stopsBox.addEventListener('pointerup', (ev) => {
      if (dragging && ev.pointerId === dragging.pointerId) {
        finishDrag(true);
      } else {
        clearPress();
      }
    });
    stopsBox.addEventListener('pointercancel', (ev) => {
      if (dragging && ev.pointerId === dragging.pointerId) finishDrag(false);
      else clearPress();
    });
    stopsBox.addEventListener('contextmenu', (ev) => {
      if (dragging) ev.preventDefault();
    });
    stopsBox.addEventListener('click', (ev) => {
      if (Date.now() >= suppressRowClickUntil) return;
      ev.preventDefault();
      ev.stopPropagation();
    }, true);
  }

  function applyRouteDefaults(r) {
    state.add.source = 'all';
    state.add.filters.clear();
    const col = r && r.collectionId ? LIB.collection(r.collectionId) : null;
    if (col) {
      state.add.source = 'collections';
      state.add.filters.add(col.id);
    }
  }

  function openRoute(id, options) {
    const opts = options || {};
    const r = LIB.route(id);
    if (!r) return;
    state.routeId = id;
    state.edit = !!opts.edit;
    applyRouteDefaults(r);
    writeUrl();
    if (isMobileLayout()) sheet?.set(state.edit ? 'full' : 'half');
    renderAll({ fit: true });
  }

  function newRoute() {
    const name = (prompt('路线名称，如 广州一日', '') || '').trim();
    if (!name) return;
    try {
      const route = LIB.createRoute(name);
      openRoute(route.id, { edit: true });
    } catch (err) {
      alert(err.message);
    }
  }

  function focusRoutePlace(entry) {
    if (!map) return;
    if (!hasCoord(entry)) {
      toast('这个地点没有坐标，无法在地图上定位');
      return;
    }
    if (isMobileLayout()) sheet?.set('peek');
    map.panTo([entry.lat, entry.lng], { animate: true, duration: 0.45 });
    const marker = state.markerById.get(entry.placeId);
    if (marker) marker.openPopup();
  }

  function addMarker(place, number, options) {
    const opts = options || {};
    const icon = L.divIcon({
      className: 'pin-wrap',
      html: pinHtml(place, {
        ...(number ? { number } : {}),
        ...(opts.routeNumber ? { routeNumber: opts.routeNumber, routeColor: opts.routeColor } : {}),
        light: !!opts.light,
      }),
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      popupAnchor: [0, -18],
    });
    const marker = L.marker([place.lat, place.lng], { icon, title: place.name }).addTo(map);
    marker.bindTooltip(esc(place.name), { direction: 'top', offset: [0, -20], opacity: 0.9 });
    if (opts.popup) bindPlacePopup(marker, place, { status: opts.status, action: opts.action, actions: opts.actions, weatherDate: opts.weatherDate });
    state.markerById.set(place.placeId, marker);
    return marker;
  }

  function drawRouteLine(entries, color) {
    if (!map) return;
    routeLayer = window.TravelRouteDraw
      ? window.TravelRouteDraw.redraw(map, routeLayer, entries, color)
      : null;
  }

  function clearOverviewLayers() {
    if (!map) return;
    if (overviewMarkers) {
      map.removeLayer(overviewMarkers);
      overviewMarkers = null;
    }
    overviewLines.forEach((layer) => map.removeLayer(layer));
    overviewLines = [];
  }

  function drawOverviewLines(routes) {
    if (!map) return;
    overviewLines.forEach((layer) => map.removeLayer(layer));
    overviewLines = routes.map((r) => {
      const ordered = orderedEntries(r);
      if (ordered.length < 2 || !window.TravelRouteDraw) return null;
      return window.TravelRouteDraw.drawLine(map, ordered, r.color);
    }).filter(Boolean);
  }

  /* 列表页地图：把所有路线按顺序画出来；没排顺序的只画点。 */
  function renderOverview(routes) {
    clearOverviewLayers();
    if (!map) return [];
    const points = [];
    const byPlace = new Map();
    routes.forEach((r) => {
      const entries = r.entries || [];
      entries.filter(hasCoord).forEach((entry) => {
        const hit = byPlace.get(entry.placeId);
        if (hit) {
          if (!hit.routes.includes(r.name)) hit.routes.push(r.name);
          return;
        }
        byPlace.set(entry.placeId, { entry, routes: [r.name] });
      });
    });
    overviewMarkers = L.layerGroup().addTo(map);
    byPlace.forEach(({ entry, routes: names }) => {
      const icon = L.divIcon({
        className: 'pin-wrap',
        html: pinHtml(entry),
        iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -18],
      });
      const marker = L.marker([entry.lat, entry.lng], { icon, title: entry.name }).addTo(overviewMarkers);
      marker.bindPopup(placePopup(entry, { status: `路线：${names.join('、')}` }), { maxWidth: 310 });
      points.push([entry.lat, entry.lng]);
    });
    drawOverviewLines(routes);
    return points;
  }

  function renderCandidates(route) {
    const points = [];
    if (!map || !route) return points;
    const places = candidatePool(route, state.add.source).candidates.filter((place) => (
      state.add.source === 'all' || placeInFilters(place, state.add.filters)
    ));
    places.forEach((place) => {
      addMarker(place, candidateGuideNo(place), {
        light: true,
        popup: true,
        status: '还没选进这条路线',
        actions: [
          {
            label: '下一站',
            onClick: () => {
              const current = currentRoute();
              if (!current || current.id !== route.id) return;
              addPlaceToOrder(current, place);
            },
          },
          {
            label: '选地点',
            onClick: () => {
              const current = currentRoute();
              if (!current || current.id !== route.id) return;
              addPlaceToPool(current, place);
            },
          },
        ],
      });
      points.push([place.lat, place.lng]);
    });
    return points;
  }

  function renderMap(route, fit) {
    if (!map) return;
    state.markerById.forEach((marker) => map.removeLayer(marker));
    state.markerById.clear();
    if (routeLayer) {
      map.removeLayer(routeLayer);
      routeLayer = null;
    }
    clearOverviewLayers();
    const points = [];
    let candidatePoints = [];
    if (route) {
      const start = routeStartDate(route);
      if (!state.edit) {
        const order = orderIds(route);
        const position = new Map(order.map((id, index) => [id, index + 1]));
        route.entries.forEach((entry) => {
          if (!hasCoord(entry)) return;
          const pos = position.get(entry.placeId) || 0;
          addMarker(entry, guideNoFor(entry), {
            routeNumber: pos || null,
            routeColor: route.color,
            popup: true,
            weatherDate: start,
            status: pos ? `第 ${pos} 站` : '已选进路线，还没排顺序',
          });
          points.push([entry.lat, entry.lng]);
        });
        drawRouteLine(orderedEntries(route), route.color);
      } else {
        const order = orderIds(route);
        const position = new Map(order.map((id, index) => [id, index + 1]));
        route.entries.forEach((entry) => {
          if (!hasCoord(entry)) return;
          const pos = position.get(entry.placeId) || 0;
          const actions = [];
          if (!pos) {
            actions.push({
              label: '下一站',
              onClick: () => {
                LIB.appendToRouteOrder(route.id, entry.placeId);
                rerender({ fit: false });
                toast(`已加为下一站：${entry.name}`);
              },
            });
          }
          actions.push({
            label: '移出路线',
            onClick: () => {
              LIB.removeRoutePlace(route.id, entry.placeId);
              rerender({ fit: false });
              toast(`已移出路线：${entry.name}`);
            },
          });
          addMarker(entry, guideNoFor(entry), {
            routeNumber: pos || null,
            routeColor: route.color,
            popup: true,
            weatherDate: start,
            status: pos ? `已在第 ${pos} 站` : '已选进路线，还没串顺序',
            actions,
          });
          points.push([entry.lat, entry.lng]);
        });
        candidatePoints = renderCandidates(route);
        drawRouteLine(orderedEntries(route), route.color);
      }
    } else {
      points.push(...renderOverview(LIB.routes()));
    }
    if (!fit) return;
    const fitPoints = points.length ? points : candidatePoints;
    if (fitPoints.length) {
      const options = { maxZoom: 14, animate: false };
      if (isMobileLayout()) options.paddingBottomRight = [0, sheet ? sheet.offset() : 0];
      map.fitBounds(L.latLngBounds(fitPoints).pad(0.15), options);
    } else {
      map.setView([35, 105], 4, { animate: false });
    }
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
        const route = currentRoute();
        if (route) drawRouteLine(orderedEntries(route), route.color);
        else drawOverviewLines(LIB.routes());
      });
    }
  }

  function buildCandidates(route) {
    const pool = candidatePool(route, state.pick.source);
    state.pick.candidates = pool.candidates;
    state.pick.skipped = pool.skipped;
  }

  function manualCollection() {
    const name = LIB.MANUAL_NAME || '手动添加';
    return LIB.collections().find((col) => col.name === name)
      || LIB.createCollection(name);
  }

  function openPicker(opts) {
    const route = currentRoute();
    if (!route) return;
    state.pick.fromPlay = !!(opts && opts.fromPlay);
    state.pick.source = 'collections';
    state.pick.filters.clear();
    state.pick.query = '';
    state.pick.picked = new Set();
    buildCandidates(route);
    const search = $('#pickSearch');
    search.value = '';
    const confirm = $('#pickConfirm');
    if (confirm) confirm.textContent = state.pick.fromPlay ? '加入「手动添加」' : '加入';
    const hint = document.querySelector('#placePicker .dialog-hint');
    if (hint) {
      hint.textContent = state.pick.fromPlay
        ? '勾选地点收进「手动添加」收藏夹，不会直接加进路线；之后再排站。'
        : '从收藏夹勾选加入，或点「新建地点」粘贴高德分享链接。';
    }
    renderPickFilters();
    renderPickList();
    picker.showModal();
    search.focus();
  }

  function newPlaceForRoute() {
    const route = currentRoute();
    if (!route) return;
    const fromPlay = state.pick.fromPlay;
    if (!window.TravelManualPlace) {
      alert('手动添加模块未加载，请刷新页面重试。');
      return;
    }
    if (!LIB.collections().length) LIB.defaultCollection();
    const city = (route.entries || []).find((entry) => entry.city)?.city || '';
    picker.close();
    window.TravelManualPlace.open({
      lib: LIB,
      city,
      mode: fromPlay ? 'collect' : 'route',
      submitLabel: fromPlay ? '添加到收藏' : '加入路线',
      pickLocation: () => window.TravelManualPlace.pickOnMap(map, '在地图上点一下选择位置'),
      onSaved: (saved) => {
        const place = LIB.get().places[saved.id];
        if (!place) return;
        if (fromPlay) {
          toast(`已加入「${saved.collection?.name || '手动添加'}」收藏：${place.name}`);
          return;
        }
        const first = route.entries.length === 0;
        LIB.addRoutePlaces(route.id, [Object.assign({ placeId: saved.id }, place)]);
        renderAll({ fit: first });
        toast(`已加入路线：${place.name}`);
      },
      onUndo: fromPlay
        ? () => {}
        : (item) => {
          LIB.removeRoutePlace(route.id, item.id);
          renderAll({ fit: false });
        },
    });
  }

  function renderPickFilters() {
    const wrap = $('#pickFilters');
    const cols = LIB.collections();
    const ids = new Set(cols.map((col) => col.id));
    [...state.pick.filters].forEach((id) => { if (!ids.has(id)) state.pick.filters.delete(id); });
    const route = currentRoute();
    const collPool = route ? candidatePool(route, 'collections') : { candidates: state.pick.candidates };
    const allPool = route ? candidatePool(route, 'all') : { candidates: [] };
    const onCollections = state.pick.source !== 'all';
    wrap.innerHTML = allPlacesChip(!onCollections, allPool.candidates.length, candidateTotal())
      + defaultChip(onCollections && !state.pick.filters.size, collPool.candidates.length, allCollectedTotal())
      + cols.map((col) => collectionChip(col, onCollections && state.pick.filters.has(col.id), collectionCount(col, route), collectionTotal(col))).join('');
    $$('[data-source], [data-default], [data-col]', wrap).forEach((btn) => btn.addEventListener('click', () => {
      if (btn.dataset.source) {
        state.pick.source = 'all';
        state.pick.filters.clear();
      } else if (btn.dataset.default) {
        state.pick.source = 'collections';
        state.pick.filters.clear();
      } else {
        state.pick.source = 'collections';
        toggleFilter(state.pick.filters, btn.dataset.col);
      }
      buildCandidates(currentRoute());
      renderPickFilters();
      renderPickList();
    }));
  }

  function matchesQuery(place) {
    const q = state.pick.query.trim().toLowerCase();
    if (!q) return true;
    const cols = LIB.collectionsOf(place)
      .filter((col) => !LIB.isDefaultCollection(col))
      .map((col) => col.name).join(' ');
    return [place.name, place.category, place.address, cols]
      .filter(Boolean).join(' ').toLowerCase().includes(q);
  }

  function visibleCandidates() {
    return state.pick.candidates.filter((place) => {
      if (state.pick.source !== 'all' && !placeInFilters(place, state.pick.filters)) return false;
      return matchesQuery(place);
    });
  }

  function renderPickList() {
    const list = $('#pickList');
    const visible = visibleCandidates();
    if (!visible.length) {
      const msg = state.pick.candidates.length
        ? '没有符合筛选的地点。'
        : (state.pick.source === 'all'
          ? '没有可添加的地点。'
          : '没有可添加的收藏地点。可以点「全部地点」从所有攻略里选。');
      list.innerHTML = `<div class="route-pick-empty">${msg}</div>`;
    } else {
      list.innerHTML = visible.map((place) => {
        const checked = state.pick.picked.has(place.placeId);
        const cols = LIB.collectionsOf(place)
          .filter((col) => !LIB.isDefaultCollection(col))
          .map((col) => col.name).join(' · ');
        return `<label class="route-pick-row${checked ? ' on' : ''}" data-pid="${esc(place.placeId)}">
          <input type="checkbox" data-pid="${esc(place.placeId)}" ${checked ? 'checked' : ''}>
          <span class="route-pick-pin">${pinHtml(place, { number: candidateGuideNo(place) })}</span>
          <span class="route-pick-main">
            <strong>${esc(place.name)}</strong>${place.manual ? '<span class="manual-tag">手动添加</span>' : ''}
            <small>${routeSub(place) || '暂无地址'}</small>
            ${cols ? `<span class="route-pick-cols">${esc(cols)}</span>` : ''}
          </span>
        </label>`;
      }).join('');
    }
    const note = $('#pickNote');
    if (state.pick.skipped) {
      note.hidden = false;
      note.textContent = `另有 ${state.pick.skipped} 个收藏地点没有坐标，未列出。`;
    } else {
      note.hidden = true;
    }
    updatePickFooter();
  }

  function updatePickFooter() {
    const visible = visibleCandidates();
    const count = state.pick.picked.size;
    $('#pickCount').textContent = `已选 ${count} 个`;
    $('#pickConfirm').disabled = count === 0;
    const allBtn = $('#pickAll');
    allBtn.disabled = visible.length === 0;
    allBtn.textContent = visible.length && visible.every((place) => state.pick.picked.has(place.placeId))
      ? '取消全选'
      : '全选当前';
  }

  function toggleAllVisible() {
    const visible = visibleCandidates();
    if (!visible.length) return;
    const all = visible.every((place) => state.pick.picked.has(place.placeId));
    visible.forEach((place) => {
      if (all) state.pick.picked.delete(place.placeId);
      else state.pick.picked.add(place.placeId);
    });
    renderPickList();
  }

  function confirmPick() {
    const route = currentRoute();
    if (!route) { picker.close(); return; }
    if (!state.pick.picked.size) return;
    const selected = state.pick.candidates.filter((place) => state.pick.picked.has(place.placeId));
    if (state.pick.fromPlay) {
      const ids = LIB.upsertMany(selected);
      const col = manualCollection();
      LIB.addToCollection(ids, col.id);
      picker.close();
      toast(`已加入「手动添加」收藏：${selected.length} 个`);
      return;
    }
    const first = route.entries.length === 0;
    LIB.addRoutePlaces(route.id, selected);
    picker.close();
    renderAll({ fit: first });
    toast(`已选进路线：${selected.length} 个`);
  }

  async function shareBase() {
    try {
      const exporter = window.TravelExport;
      return (exporter && exporter.siteUrl && await exporter.siteUrl()) || location.href;
    } catch (err) {
      return location.href;
    }
  }

  function shareOptions(route) {
    const target = route === undefined ? currentRoute() : route;
    const located = target ? orderedEntries(target).filter(hasCoord).length : 0;
    const ready = !!target && located >= 2;
    return {
      htmlExport: ready ? () => exportRoute(target, null) : null,
      htmlLabel: '导出这条路线 HTML',
      htmlNote: ready ? '把路线连成线路图，打包成单文件网页发给朋友。' : '',
      linkBuild: ready && window.TravelShareLink
        ? async () => window.TravelShareLink.buildUrl(target, await shareBase())
        : null,
      qrBuild: ready && window.TravelShareLink
        ? async () => window.TravelShareLink.buildUrl(target, await shareBase(), { compact: true })
        : null,
      posterBuild: ready && window.TravelPoster
        ? async () => {
          const base = await shareBase();
          const url = window.TravelShareLink
            ? await window.TravelShareLink.buildUrl(target, base, { compact: true })
            : '';
          const city = (target.entries || []).find((entry) => entry.city)?.city || '';
          return window.TravelPoster.build(target, { link: url, city, siteUrl: base });
        }
        : null,
      posterNote: '把路线做成一张图片；在微信里发送原图，二维码更容易扫。',
      posterDisabled: '先打开一条路线，并把至少 2 个有坐标的地点串进顺序，才能生成海报。',
      linkDisabled: '先打开一条路线，并把至少 2 个有坐标的地点串进顺序，才能生成链接。',
      htmlDisabled: !target
        ? '先打开一条路线，再导出它的 HTML。'
        : '这条路线至少要有 2 个地点串进顺序，且都有坐标，才能导出。',
    };
  }

  function shareRoute(route) {
    if (!window.TravelShare) return;
    TravelShare.open(shareOptions(route));
  }

  async function exportRoute(route, btn) {
    if (!window.TravelExport) {
      alert('导出模块未加载，请刷新页面重试。');
      return;
    }
    const located = orderedEntries(route).filter(hasCoord).length;
    if (located < 2) {
      alert('至少要把 2 个有坐标的地点串进顺序，才能导出带线路的 HTML。');
      return;
    }
    const missing = route.entries.filter((entry) => !hasCoord(entry)).length;
    if (missing && !confirm(`有 ${missing} 个地点没有坐标，不会被导出。继续？`)) return;
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '导出中…'; }
    try {
      const data = window.TravelExport.fromRoute(route);
      await window.TravelExport.download({ data, id: data.id, title: data.title });
    } catch (err) {
      alert('导出失败：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = label; }
    }
  }

  function bindPicker() {
    $('#pickSearch').addEventListener('input', (ev) => {
      state.pick.query = ev.target.value;
      renderPickList();
    });
    $('#pickList').addEventListener('change', (ev) => {
      const pid = ev.target.dataset.pid;
      if (!pid) return;
      if (ev.target.checked) state.pick.picked.add(pid);
      else state.pick.picked.delete(pid);
      const row = ev.target.closest('.route-pick-row');
      if (row) row.classList.toggle('on', ev.target.checked);
      updatePickFooter();
    });
    $('#pickAll').addEventListener('click', toggleAllVisible);
    $('#pickNew').addEventListener('click', newPlaceForRoute);
    $('#pickCancel').addEventListener('click', () => picker.close());
    $('#pickConfirm').addEventListener('click', confirmPick);
    picker.addEventListener('click', (ev) => { if (ev.target === picker) picker.close(); });
  }

  async function boot() {
    setupMap();
    sheet?.applyLayout();
    window.TravelCore.bindOverflowMenu({
      button: '#mapMenuBtn',
      menu: '#mapMenu',
      source: '.side-head .side-actions > *',
    });
    if (window.TravelWeather) {
      window.TravelWeather.register({
        resolve: (id) => resolvePlace(id),
        startDate: () => routeStartDate(currentRoute()),
      });
    }
    await loadLive();
    if (window.TravelStarterRoute) await window.TravelStarterRoute.ensure();
    state.routeId = readRouteFromUrl();
    if (!state.routeId && new URLSearchParams(location.search).get('open') === '1') {
      const latest = LIB.routes().slice().sort((a, b) => (
        String(b.updated_at || b.created_at || '')
          .localeCompare(String(a.updated_at || a.created_at || ''))
      ))[0];
      state.routeId = latest ? latest.id : null;
    }
    state.edit = !!state.routeId && readEditFromUrl();
    writeUrl();
    applyRouteDefaults(currentRoute());
    if (state.routeId && isMobileLayout()) sheet?.set(state.edit ? 'full' : 'half');
    renderAll({ fit: true });
    $('#newRouteBtn').addEventListener('click', newRoute);
    if (window.TravelShare) TravelShare.bind('#shareDataBtn', () => shareOptions());
    bindPicker();
    window.addEventListener('storage', (ev) => {
      if (!ev.key || !ev.key.startsWith('travel-library')) return;
      const route = currentRoute();
      if (state.routeId && !route) state.routeId = null;
      renderAll({ fit: false });
    });
  }

  boot();
})();
