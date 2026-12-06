/* 地图库首页：攻略地图、收藏夹和路线三块同级展示。 */
(() => {
  'use strict';

  const { esc } = window.TravelCore;

  const Preview = window.TravelMapPreview;

  function libraryEntries(ids) {
    const places = window.TravelLibrary ? TravelLibrary.get().places : {};
    return ids.map((id) => Preview.normalizeEntry({ ...(places[id] || {}), id, placeId: id }))
      .filter(Boolean);
  }

  function mapEntries(doc) {
    const entries = [];
    (doc.groups || []).forEach((group) => {
      (group.entries || []).forEach((entry) => {
        const normalized = Preview.normalizeEntry(entry);
        if (normalized) entries.push(normalized);
      });
    });
    return entries;
  }

  function staticPreview(kind, meta, entries, opts, emptyLabel) {
    const layers = Preview.layers(entries, opts);
    return `<div class="map-preview${layers.svg ? ' has-preview' : ''}${layers.tiles ? ' has-basemap' : ''}" data-map-preview aria-hidden="true">
      <span class="mp-city">${esc(kind)}</span>
      <span class="mp-date">${esc(meta)}</span>
      ${layers.html || `<span class="mp-empty">${esc(emptyLabel || '暂无预览')}</span>`}
    </div>`;
  }

  function tileBody(name, color, metaHtml, note, tag) {
    return `<div class="map-body">
      <h2><i class="tile-dot" style="background:${esc(color)}" aria-hidden="true"></i>${esc(name)}${tag ? '<span class="import-tag">来自导入</span>' : ''}</h2>
      <div class="map-meta">${metaHtml}</div>
      <div class="library-note">${esc(note)}</div>
    </div>`;
  }

  function renderCollectionCards() {
    const root = document.getElementById('collectionCards');
    const metaEl = document.getElementById('collectionMeta');
    if (!root || !window.TravelLibrary) return;

    const cols = TravelLibrary.collections();
    const realCols = cols.filter((c) => !TravelLibrary.isDefaultCollection(c));
    const allIds = [...new Set(cols.flatMap((c) => c.poi_ids))];
    const allNote = allIds.length ? '所有收藏夹里的地点' : '先去地图里收藏地点';
    const allCard = `<a class="map-tile" href="collections.html" title="${esc(allNote)}">
      ${staticPreview('收藏夹', `${allIds.length} 个地点`, libraryEntries(allIds), null, allIds.length ? '暂无坐标' : '还没有地点')}
      ${tileBody('全部收藏', '#1f6f6b', `<span><b>${allIds.length}</b> 个地点</span>`, allNote)}
    </a>`;

    const cards = realCols.map((c) => {
      const ids = [...new Set(c.poi_ids)];
      const samples = ids.slice(0, 3)
        .map((id) => (TravelLibrary.get().places[id] || {}).name)
        .filter(Boolean).join(' · ');
      const note = samples || (ids.length ? '收藏夹里的地点' : '空收藏夹，去地图里点 ☆');
      return `<a class="map-tile" href="collections.html?cols=${encodeURIComponent(c.id)}" title="${esc(note)}">
        ${staticPreview('收藏夹', `${ids.length} 个地点`, libraryEntries(ids), null, ids.length ? '暂无坐标' : '还没有地点')}
        ${tileBody(c.name, c.color, `<span><b>${ids.length}</b> 个地点</span>`, note, c.imported)}
      </a>`;
    }).join('');

    root.innerHTML = allCard + cards;
    if (metaEl) metaEl.textContent = `${cols.length} 个收藏夹 · ${allIds.length} 个地点`;
    setTabCount('collections', cols.length);
  }

  function shortDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[2]}-${match[3]}` : '';
  }

  function renderRouteCards() {
    const root = document.getElementById('routeCards');
    const metaEl = document.getElementById('routeMeta');
    if (!root || !window.TravelLibrary) return;

    const routes = TravelLibrary.routes();
    if (metaEl) metaEl.textContent = `${routes.length} 条路线`;
    setTabCount('routes', routes.length);

    const createHint = routes.length
      ? '把收藏地点排成一条行程'
      : '先建一条，再加收藏地点';
    root.innerHTML = `<button class="route-create-tile" type="button" id="newRouteTile">
      <span class="route-create-plus" aria-hidden="true">＋</span>
      <strong>新建路线</strong>
      <span class="route-create-hint">${createHint}</span>
    </button>` + routes.map((r) => {
      const all = Array.isArray(r.entries) ? r.entries : [];
      const entries = all.map((entry) => Preview.normalizeEntry(entry)).filter(Boolean);
      const order = Array.isArray(r.order) ? r.order : all.map((entry) => entry.placeId || entry.id).filter(Boolean);
      const color = /^#[0-9a-f]{6}$/i.test(r.color || '') ? r.color : '#1f6f6b';
      const names = order.map((id) => (all.find((entry) => entry.placeId === id) || {}).name).filter(Boolean);
      const note = names.length
        ? (names.length === 1 ? names[0] : `${names[0]} → ${names[names.length - 1]}`)
        : (all.length ? '还没有串顺序' : '还没有地点');
      const date = shortDate(r.updated_at || r.created_at);
      const meta = `<span><b>${all.length}</b> 个地点</span>${order.length ? `<span>已串 ${order.length}</span>` : ''}${date ? `<span>更新于 ${esc(date)}</span>` : ''}`;
      return `<a class="map-tile" href="routes.html?route=${encodeURIComponent(r.id)}" title="${esc(note)}">
        ${staticPreview('路线', `${order.length}/${all.length} 已串`, entries, { routeOrder: order, routeColor: color }, all.length ? '暂无坐标' : '还没有地点')}
        ${tileBody(r.name, color, meta, note, r.imported)}
      </a>`;
    }).join('');

    root.querySelector('#newRouteTile')?.addEventListener('click', () => {
      const name = (prompt('路线名称，如 广州一日', '') || '').trim();
      if (!name) return;
      try {
        const route = TravelLibrary.createRoute(name);
        location.href = `routes.html?route=${encodeURIComponent(route.id)}`;
      } catch (err) {
        alert(err.message);
      }
    });
  }

  function renderLibrary() {
    renderCollectionCards();
    renderRouteCards();
  }

  const TAB_IDS = ['maps', 'collections', 'routes'];
  let activeTab = 'maps';

  function setTabCount(tab, value) {
    const ids = {
      maps: 'tabCountMaps',
      collections: 'tabCountCollections',
      routes: 'tabCountRoutes',
    };
    const el = document.getElementById(ids[tab]);
    if (el) el.textContent = value;
  }

  function tabFromUrl() {
    const value = new URLSearchParams(location.search).get('tab');
    return TAB_IDS.includes(value) ? value : 'maps';
  }

  function activateTab(tab, { push = false, scroll = false } = {}) {
    activeTab = tab;
    document.querySelectorAll('.library-bar .work-tab').forEach((el) => {
      const on = el.dataset.tab === tab;
      el.classList.toggle('active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.library-panel').forEach((panel) => {
      panel.hidden = panel.id !== tab;
    });
    if (push) {
      const url = new URL(location.href);
      if (tab === 'maps') url.searchParams.delete('tab');
      else url.searchParams.set('tab', tab);
      history.pushState({ tab }, '', url.pathname + url.search);
    }
    if (scroll) {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }

  function setupTabs() {
    const tabs = [...document.querySelectorAll('.library-bar .work-tab')];
    if (!tabs.length) return;
    tabs.forEach((tab) => {
      tab.addEventListener('click', (ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        const next = tab.dataset.tab;
        if (!TAB_IDS.includes(next)) return;
        ev.preventDefault();
        if (next === activeTab) {
          window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
          return;
        }
        activateTab(next, { push: true, scroll: true });
      });
    });
    window.addEventListener('popstate', () => activateTab(tabFromUrl()));
    activateTab(tabFromUrl());
  }

  function setupPlaceSearch() {
    const input = document.getElementById('placeSearchInput');
    const results = document.getElementById('placeResults');
    if (!input || !results || !window.TravelData) return;

    let allPlaces = null;
    let token = 0;
    let timer = null;

    async function loadPlaces() {
      if (allPlaces) return allPlaces;
      const loaded = await TravelData.loadAllPlaces();
      allPlaces = loaded.list || [];
      return allPlaces;
    }

    function renderResults(query) {
      const q = query.toLowerCase();
      const matches = allPlaces.filter((place) => (
        [place.name, place.city, place.category, place.address]
          .filter(Boolean).join(' ').toLowerCase().includes(q)
      ));
      if (!matches.length) {
        results.innerHTML = '<div class="place-noresult">没有找到这个地点。试试只输入店名里的两三个字。</div>';
        return;
      }
      const shown = matches.slice(0, 20);
      results.innerHTML = shown.map((place) => {
        const source = (place.sources && place.sources[0]) || {};
        const href = source.id
          ? `map.html?id=${encodeURIComponent(source.id)}&q=${encodeURIComponent(place.name)}`
          : 'places.html';
        const meta = [place.city, place.category, source.title].filter(Boolean).map(esc).join(' · ');
        return `<a class="place-result" href="${href}">
          <span class="place-result-main">
            <strong>${esc(place.name)}</strong>
            <small>${meta || '暂无更多信息'}</small>
          </span>
          <span class="place-result-go">${source.id ? '打开地图 →' : '查看 →'}</span>
        </a>`;
      }).join('') + (matches.length > shown.length
        ? `<div class="place-noresult">还有 ${matches.length - shown.length} 个结果，继续输入可缩小范围。</div>`
        : '');
    }

    input.addEventListener('input', () => {
      const q = input.value.trim();
      clearTimeout(timer);
      const current = ++token;
      if (!q) {
        results.hidden = true;
        results.innerHTML = '';
        return;
      }
      results.hidden = false;
      results.innerHTML = '<div class="place-noresult">搜索中…</div>';
      timer = setTimeout(async () => {
        try {
          await loadPlaces();
          if (current !== token) return;
          renderResults(q);
        } catch (err) {
          if (current !== token) return;
          results.innerHTML = '<div class="place-noresult">地点数据加载失败，请刷新页面重试。</div>';
        }
      }, 150);
    });

    input.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      input.value = '';
      results.hidden = true;
      results.innerHTML = '';
    });

    document.addEventListener('click', (ev) => {
      if (!ev.target.closest('.place-search')) results.hidden = true;
    });
  }

  function setupLibrary() {
    if (!window.TravelLibrary) return;
    TravelLibrary.migrateLegacy();
    if (window.TravelShare) TravelShare.bind('#shareDataBtn', {});
    renderLibrary();

    const newBtn = document.getElementById('newCollectionBtn');
    if (newBtn && !newBtn.dataset.bound) {
      newBtn.dataset.bound = '1';
      newBtn.addEventListener('click', () => {
        const name = prompt('新建收藏夹名称');
        if (name === null) return;
        try {
          TravelLibrary.createCollection(name);
          renderLibrary();
        } catch (e) {
          alert(e.message);
        }
      });
    }

    window.addEventListener('storage', (ev) => {
      if (ev.key === TravelLibrary.KEY) renderLibrary();
    });
  }

  function mapDisplayTitle(map) {
    const raw = String(map.title || '').trim();
    if (raw && !/^transcript[-_ ]?\d{8}[-_ ]?\d{6}$/i.test(raw)) return raw;
    const city = String(map.city || '').trim();
    const date = String(map.date || '').trim();
    const suffix = date ? ` · ${date.slice(5)}` : '';
    return city ? `${city}攻略${suffix}` : `未命名攻略${suffix}`;
  }

  function previewHtml(map) {
    return `<div class="map-preview" data-map-preview data-preview="${esc(map.id)}" aria-hidden="true">
      <span class="mp-city">${esc(map.city || '未标注城市')}</span>
      ${map.date ? `<span class="mp-date">${esc(map.date)}</span>` : ''}
      <span class="mp-empty">地图预览</span>
    </div>`;
  }

  async function loadPreviews(maps) {
    const hosts = new Map(
      [...document.querySelectorAll('[data-preview]')].map((host) => [host.dataset.preview, host]),
    );
    const docs = new Map();
    await Promise.all(maps.map(async (map) => {
      const host = hosts.get(map.id);
      try {
        const res = await fetch(`data/maps/${encodeURIComponent(map.id)}.json`, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const doc = await res.json();
        docs.set(map.id, doc);
        if (!host) return;
        const layers = Preview.layers(mapEntries(doc), {
          routeOrder: doc.route && doc.route.order,
          routeColor: doc.route && doc.route.color,
          catSlug: doc.cat_slug,
        });
        if (!layers.svg) throw new Error('没有坐标');
        host.insertAdjacentHTML('beforeend', layers.html);
        host.classList.add('has-preview');
        if (layers.tiles) host.classList.add('has-basemap');
        host.querySelector('.mp-empty')?.remove();
      } catch (err) {
        const empty = host?.querySelector('.mp-empty');
        if (empty) empty.textContent = '暂无地图预览';
      }
    }));

    const allHost = hosts.get('__all__');
    if (allHost) {
      const entries = [];
      const seen = new Set();
      docs.forEach((doc) => mapEntries(doc).forEach((entry) => {
        const key = entry.poi_id || entry.name;
        if (seen.has(key)) return;
        seen.add(key);
        entries.push(entry);
      }));
      const countEl = document.querySelector('[data-all-count]');
      if (countEl) countEl.textContent = entries.length;
      const layers = Preview.layers(entries, {});
      if (layers.svg) {
        allHost.insertAdjacentHTML('beforeend', layers.html);
        allHost.classList.add('has-preview');
        if (layers.tiles) allHost.classList.add('has-basemap');
        allHost.querySelector('.mp-empty')?.remove();
      }
    }
  }

  async function boot() {
    const grid = document.getElementById('cards');
    const meta = document.getElementById('gMeta');
    const empty = document.getElementById('empty');
    const foot = document.getElementById('gFoot');

    let data;
    try {
      const res = await fetch('data/index.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (err) {
      grid.innerHTML = `<div class="empty">地图库加载失败：${esc(err.message)}。请确认 data/index.json 存在。</div>`;
      meta.textContent = '';
      return;
    }

    const siteTitle = data.site_title || '攻略地图库';
    document.title = siteTitle;
    document.getElementById('gTitle').textContent = siteTitle;

    const maps = (data.maps || []).filter((m) => !m.private);
    meta.textContent = `${maps.length} 张地图 · 更新于 ${data.updated || '—'}`;
    setTabCount('maps', maps.length);

    if (!maps.length) {
      empty.hidden = false;
    } else {
      const total = maps.reduce((sum, map) => sum + (map.count || 0), 0);
      const allCard = `<a class="map-tile" href="places.html">
        <div class="map-preview" data-map-preview data-preview="__all__" aria-hidden="true">
          <span class="mp-city">所有攻略</span>
          <span class="mp-empty">全部地点地图</span>
        </div>
        <div class="map-body">
          <h2>所有地点</h2>
          <div class="map-meta">
            <span><b data-all-count>${total}</b> 个地点</span>
            <span><b>${maps.length}</b> 张攻略</span>
          </div>
          <div class="map-chips"><span>跨地图浏览</span></div>
        </div>
      </a>`;
      grid.innerHTML = allCard + maps.map((m) => {
        const chips = (m.categories || []).map((c) => `<span>${esc(c)}</span>`).join('');
        const pending = m.pending ? `<span class="map-pending"><b>${m.pending}</b> 个未定位</span>` : '';
        const groupLabel = m.group_mode === 'route'
          ? '条路线'
          : (m.group_mode === 'category' ? '个类别' : '片区域');
        return `<a class="map-tile" href="map.html?id=${encodeURIComponent(m.id)}">
          ${previewHtml(m)}
          <div class="map-body">
            <h2>${esc(mapDisplayTitle(m))}</h2>
            <div class="map-meta">
              <span><b>${m.count || 0}</b> 个地点</span>
              <span><b>${m.groups || 0}</b> ${groupLabel}</span>
              ${pending}
            </div>
            <div class="map-chips">${chips}</div>
          </div>
        </a>`;
      }).join('');
      loadPreviews(maps);
    }

    if (data.repo_url) {
      foot.innerHTML = `数据来源：<a href="${esc(data.repo_url)}" target="_blank" rel="noopener">GitHub 仓库</a> · 更新于 ${esc(data.updated || '')}`;
    } else {
      foot.textContent = `本地预览 · 数据来自 data/ 目录 · 更新于 ${data.updated || ''}`;
    }
  }

  setupTabs();
  setupPlaceSearch();
  boot();
  setupLibrary();
})();
