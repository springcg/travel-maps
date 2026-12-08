/* 对外页面：首页真实地图预览、最近地图，教程/分享页复制按钮。 */
(function () {
  'use strict';

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      area.remove();
      return ok;
    }
  }

  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-copy]');
    if (!btn) return;
    const target = document.querySelector(btn.dataset.copy);
    if (!target) return;
    const label = btn.textContent;
    const ok = await copyText(target.textContent);
    btn.textContent = ok ? '已复制' : '复制失败';
    setTimeout(() => { btn.textContent = label; }, 1600);
  });

  const guideToc = document.querySelector('.guide-toc');

  function setupGuideToc() {
    const links = [...guideToc.querySelectorAll('a[href^="#"]')];
    const targets = links
      .map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))))
      .filter(Boolean);
    if (!targets.length) return;
    const nav = guideToc.querySelector('nav');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let active = '';
    let ticking = false;

    function update() {
      const line = window.scrollY + window.innerHeight * 0.3;
      let id = targets[0].id;
      targets.forEach((el) => {
        if (el.getBoundingClientRect().top + window.scrollY <= line) id = el.id;
      });
      if (id === active) return;
      active = id;
      links.forEach((a) => a.classList.toggle('active', a.hash === `#${id}`));
      if (!nav || !window.matchMedia('(max-width: 900px)').matches) return;
      if (nav.scrollWidth <= nav.clientWidth) return;
      const current = links.find((a) => a.classList.contains('active'));
      if (!current) return;
      const navRect = nav.getBoundingClientRect();
      const linkRect = current.getBoundingClientRect();
      nav.scrollTo({
        left: nav.scrollLeft + linkRect.left - navRect.left - (nav.clientWidth - linkRect.width) / 2,
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    }

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { update(); ticking = false; });
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
  }

  if (guideToc) setupGuideToc();

  const heroHost = document.getElementById('heroMap');
  const heroCanvas = document.getElementById('heroMapCanvas');
  const latestHost = document.getElementById('latestMaps');
  const latestSection = document.getElementById('latestSection');
  const Preview = window.TravelMapPreview;
  if (!heroHost || !heroCanvas || !latestHost || !Preview) return;

  let featured = null;
  let heroSize = '';
  let resizeTimer = null;

  function mapTitle(meta) {
    if (meta.title && meta.title !== meta.id) return meta.title;
    return meta.city ? `${meta.city}攻略地图` : meta.id;
  }

  function entriesOf(doc) {
    const out = [];
    (doc.groups || []).forEach((group) => {
      (group.entries || []).forEach((entry) => {
        const normalized = Preview.normalizeEntry(entry);
        if (normalized) out.push(normalized);
      });
    });
    return out;
  }

  async function loadDoc(id) {
    const res = await fetch(`data/maps/${encodeURIComponent(id)}.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function loadWeatherChip(city) {
    if (!city) return '';
    try {
      const res = await fetch('data/weather.json', { cache: 'no-cache' });
      if (!res.ok) return '';
      const doc = await res.json();
      const entry = doc.cities && doc.cities[city];
      if (!entry || !entry.casts || !entry.casts.length) return '';
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const cast = entry.casts.find((c) => c.date === today) || entry.casts[0];
      return `今天 ${cast.day} ${cast.high}°/${cast.low}°`;
    } catch (err) {
      return '';
    }
  }

  function pickFeatured(items) {
    const compact = items.filter((item) => item.entries.length >= 4);
    const pool = compact.length ? compact : items.filter((item) => item.entries.length);
    return pool.sort((a, b) => b.entries.length - a.entries.length)[0] || null;
  }

  /* 首页优先展示本机「我的路线」里的那条路线，编辑后刷新即可同步。 */
  async function localFeatured(showcase) {
    if (!window.TravelLibrary) return null;
    try {
      if (window.TravelStarterRoute) await window.TravelStarterRoute.ensure();
    } catch (err) {}
    const routes = TravelLibrary.routes();
    if (!routes.length) return null;
    const named = showcase && showcase.title
      ? routes.find((route) => route.name === showcase.title)
      : null;
    const route = named || routes.slice().sort((a, b) => (
      String(b.updated_at || b.created_at || '')
        .localeCompare(String(a.updated_at || a.created_at || ''))
    ))[0];
    if (!route) return null;
    const entries = (route.entries || []).map(Preview.normalizeEntry).filter(Boolean);
    if (!entries.length) return null;
    const cityEntry = (route.entries || []).find((entry) => entry.city) || {};
    const wxEntry = (route.entries || []).find((entry) => entry.adname || entry.city) || {};
    return {
      weatherCity: wxEntry.adname || wxEntry.city || '',
      item: {
        meta: { id: route.id, city: cityEntry.city || '', count: entries.length, title: route.name },
        doc: { route: { order: route.order, color: route.color } },
        entries,
        showcase,
        localRoute: route,
      },
    };
  }

  function heroFallback() {
    const layer = document.getElementById('heroMapLayer');
    if (layer) layer.innerHTML = '<span class="mp-empty">地图预览暂时不可用，去地图库看看吧</span>';
    const city = document.getElementById('heroCity');
    if (city) city.textContent = '地图库';
    const meta = document.getElementById('heroMeta');
    if (meta) meta.textContent = '';
    const title = document.getElementById('heroTitle');
    if (title) title.textContent = '打开地图库';
    heroHost.href = 'maps.html';
  }

  function renderHero() {
    if (!featured) return;
    const rect = heroCanvas.getBoundingClientRect();
    const width = Math.max(280, Math.round(rect.width));
    const height = Math.max(220, Math.round(rect.height));
    const size = `${width}x${height}`;
    if (size === heroSize) return;
    heroSize = size;

    const meta = featured.meta;
    const layers = Preview.layers(featured.entries, {
      width,
      height,
      pad: 28,
      radius: 5.4,
      eager: true,
      routeOrder: featured.doc.route && featured.doc.route.order,
      routeColor: featured.doc.route && featured.doc.route.color,
      catSlug: featured.doc.cat_slug,
    });
    const layer = document.getElementById('heroMapLayer');
    if (!layer) return;
    if (layers.svg) {
      layer.innerHTML = layers.html;
      heroCanvas.classList.add('has-preview');
      heroCanvas.classList.toggle('has-basemap', !!layers.tiles);
    } else {
      layer.innerHTML = '<span class="mp-empty">这张地图没有可预览的坐标</span>';
      heroCanvas.classList.remove('has-preview', 'has-basemap');
    }
    if (featured.localRoute) {
      heroHost.href = `routes.html?route=${encodeURIComponent(featured.localRoute.id)}`;
      heroHost.setAttribute('aria-label', `打开路线：${featured.localRoute.name}`);
    } else {
      heroHost.href = featured.showcase
        ? 'routes.html?open=1'
        : `map.html?id=${encodeURIComponent(meta.id)}`;
      heroHost.setAttribute('aria-label', `打开${featured.showcase ? '路线' : '地图'}：${mapTitle(meta)}`);
    }
    const city = document.getElementById('heroCity');
    if (city) city.textContent = meta.city || '地图库';
    const metaEl = document.getElementById('heroMeta');
    if (metaEl) {
      const count = featured.entries.length || meta.count || 0;
      const isRoute = !!(featured.doc.route && featured.doc.route.order);
      const bits = [`${count} ${isRoute ? '站' : '个地点'}`];
      if (featured.weather) bits.push(featured.weather);
      else if (meta.date) bits.push(meta.date.slice(5));
      metaEl.textContent = bits.join(' · ');
    }
    const title = document.getElementById('heroTitle');
    if (title) {
      title.textContent = featured.localRoute
        ? featured.localRoute.name
        : ((featured.showcase && featured.showcase.title) || mapTitle(meta));
    }
  }

  function renderLatest(items) {
    latestHost.innerHTML = items.map((item) => {
      const meta = item.meta;
      const layers = Preview.layers(item.entries, {
        eager: true,
        routeOrder: item.doc.route && item.doc.route.order,
        routeColor: item.doc.route && item.doc.route.color,
        catSlug: item.doc.cat_slug,
      });
      const cats = (meta.categories || []).slice(0, 3).join(' · ');
      return `<a class="home-card" href="map.html?id=${encodeURIComponent(meta.id)}">
        <div class="map-preview${layers.svg ? ' has-preview' : ''}${layers.tiles ? ' has-basemap' : ''}" data-map-preview>
          <span class="mp-city">${esc(meta.city || '未标注城市')}</span>
          ${meta.date ? `<span class="mp-date">${esc(meta.date)}</span>` : ''}
          ${layers.html || '<span class="mp-empty">暂无预览</span>'}
        </div>
        <div class="home-card-body">
          <h3>${esc(mapTitle(meta))}</h3>
          <p>${item.entries.length || meta.count || 0} 个地点${cats ? ` · ${esc(cats)}` : ''}</p>
        </div>
      </a>`;
    }).join('');
    if (latestSection) latestSection.hidden = !items.length;
  }

  Promise.all([
    fetch('data/index.json', { cache: 'no-cache' }).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    }),
    fetch('data/showcase.json', { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null),
  ])
    .then(async ([data, showcase]) => {
      const allMetas = ((data && data.maps) || []).filter((m) => !m.private && m.file);
      const metas = allMetas.slice(0, 6);
      const showMeta = showcase && showcase.map
        ? allMetas.find((m) => m.id === showcase.map)
        : null;
      if (showMeta && !metas.some((m) => m.id === showMeta.id)) metas.push(showMeta);
      const items = (await Promise.all(metas.map(async (meta) => {
        try {
          const doc = await loadDoc(meta.id);
          return { meta, doc, entries: entriesOf(doc) };
        } catch (err) {
          return null;
        }
      }))).filter(Boolean);
      const local = await localFeatured(showcase);
      if (local) {
        featured = local.item;
        featured.weather = await loadWeatherChip(local.weatherCity);
      } else if (items.length) {
        const showItem = showMeta ? items.find((item) => item.meta.id === showMeta.id) : null;
        featured = showItem || pickFeatured(items);
        if (showItem && showcase) {
          featured.showcase = showcase;
          if (showcase.route) featured.doc.route = showcase.route;
          featured.weather = await loadWeatherChip(showcase.weather_city);
        }
      }
      if (!featured) {
        heroFallback();
        return;
      }
      renderHero();
      renderLatest(items.slice(0, 3));
    })
    .catch(() => { heroFallback(); });

  window.addEventListener('resize', () => {
    if (!featured) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderHero, 180);
  });
})();
