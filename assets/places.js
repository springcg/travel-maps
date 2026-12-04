/* 所有地点：汇总 data/index.json 里所有公开攻略地图的地点，检索 + 地图 + 收藏入口。 */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

  const LIB = window.TravelLibrary;
  if (!LIB) {
    $('#allMeta').textContent = '收藏数据脚本未加载，请刷新页面重试。';
    return;
  }
  LIB.migrateLegacy();

  const CAT_ORDER = ['美食', '景点', '住宿', '购物', '玩乐', '交通', '其他'];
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
    q: '',
    cats: new Set(),
    source: 'all',
    places: [],
    visible: [],
    byId: new Map(),
    markerById: new Map(),
    indexMaps: [],
  };

  let map = null;
  let dialogPlace = null;
  let searchTimer = 0;

  function numOrNull(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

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

  function sourceTag(title) {
    return `<span class="all-tag">${esc(title)}</span>`;
  }

  function collectionTags(cols) {
    return cols.map((col) => `<span class="all-tag col"><i style="background:${esc(col.color)}"></i>${esc(col.name)}</span>`).join('');
  }

  function starLabel(count) {
    if (!count) return '☆';
    return `★${count > 1 ? `<span class="mark-count">${count}</span>` : ''}`;
  }

  function placeRow(place) {
    const cols = LIB.collectionsOf(place.placeId);
    const amap = amapUrl(place);
    const srcs = (place.sources || []).slice(1).map((s) => sourceTag(s.title)).join('');
    const sub = [place.category || '其他', place.subtype, place.address].filter(Boolean).map(esc).join(' · ');
    return `<article class="all-row" data-pid="${esc(place.placeId)}">
      <i class="pl-dot" style="background:var(--${catSlug(place.category)})"></i>
      <div class="all-row-main">
        <strong>${esc(place.name)}</strong>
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
        <button class="primary-btn" type="button" data-act="collect">收藏夹</button>
        ${amap ? `<a class="tool-btn" href="${esc(amap)}" target="_blank" rel="noopener">高德打开</a>` : ''}
      </div>
    </div>`;
  }

  async function loadAll() {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('index.json');
    const index = await res.json();
    state.indexMaps = (index.maps || []).filter((m) => !m.private && m.file);

    const byId = new Map();
    await Promise.all(state.indexMaps.map(async (meta, mi) => {
      try {
        const r = await fetch(`data/${meta.file}`, { cache: 'no-cache' });
        if (!r.ok) return;
        const doc = await r.json();
        const title = meta.title || doc.title || meta.city || doc.city || meta.id;
        (doc.groups || []).forEach((group, gi) => {
          (group.entries || []).forEach((entry, ei) => {
            if (!entry || !entry.name) return;
            const id = LIB.placeId(entry);
            const source = { id: meta.id, title };
            const found = byId.get(id);
            if (found) {
              if (!found.sources.some((s) => s.id === meta.id)) found.sources.push(source);
              ['address', 'category', 'subtype', 'note', 'poi_id'].forEach((key) => {
                if ((found[key] == null || found[key] === '') && entry[key] != null && entry[key] !== '') {
                  found[key] = entry[key];
                }
              });
              if (!hasCoord(found) && numOrNull(entry.lng) != null && numOrNull(entry.lat) != null) {
                found.lng = numOrNull(entry.lng);
                found.lat = numOrNull(entry.lat);
              }
              return;
            }
            byId.set(id, Object.assign({}, entry, {
              placeId: id,
              lng: numOrNull(entry.lng),
              lat: numOrNull(entry.lat),
              sources: [source],
              _ord: [mi, gi, ei],
            }));
          });
        });
      } catch (err) {
        console.warn('读取地图失败', meta.id, err);
      }
    }));

    state.byId = byId;
    state.places = [...byId.values()].sort((a, b) => (
      a._ord[0] - b._ord[0] || a._ord[1] - b._ord[1] || a._ord[2] - b._ord[2]
    ));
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
        html: pinHtml(place),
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

  function ensureCollections() {
    if (!LIB.collections().length) LIB.createCollection(LIB.DEFAULT_NAME || '默认收藏');
    return LIB.collections();
  }

  function drawDialog() {
    const place = dialogPlace;
    if (!place) return;
    const cols = ensureCollections();
    const held = new Set(LIB.collectionsOf(place.placeId).map((c) => c.id));
    $('#placeCollectionsList').innerHTML = cols.map((col) => `<label class="col-opt">
      <input type="checkbox" value="${esc(col.id)}"${held.has(col.id) ? ' checked' : ''}>
      <i style="background:${esc(col.color)}"></i>
      <span>${esc(col.name)}</span>
      <b>${(col.poi_ids || []).length}</b>
    </label>`).join('');
    $$('#placeCollectionsList input').forEach((input) => {
      input.addEventListener('change', () => {
        LIB.setMembership(place, place.sources?.[0]?.id || '', place.city || '', input.value, input.checked);
        drawDialog();
        updateRowMarks();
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
    map = L.map('allMap', {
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
    window.TravelGeo?.attach(map);
  }

  function setupDialog() {
    const dlg = $('#placeCollectionsDialog');
    $('#placeCollectionsClose').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { dialogPlace = null; });
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) dlg.close();
    });
    $('#placeNewCollectionBtn').addEventListener('click', () => {
      const name = (prompt('新收藏夹名称', '') || '').trim();
      if (!name || !dialogPlace) return;
      const col = LIB.createCollection(name);
      LIB.setMembership(dialogPlace, dialogPlace.sources?.[0]?.id || '', dialogPlace.city || '', col.id, true);
      drawDialog();
      updateRowMarks();
    });
  }

  async function boot() {
    setupMap();
    setupDialog();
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
