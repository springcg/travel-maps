/* 导出当前页面为单文件 HTML：内联查看器资源，并带上当前地点的地图数据。 */
(function (global) {
  'use strict';

  const CAT_SLUG = (global.TravelCategories && global.TravelCategories.CAT_SLUG) || {};
  const CAT_ICON = (global.TravelCategories && global.TravelCategories.CAT_ICON) || {};
  const TAG_LABELS = { hike: '徒步', view: '自然风光', cult: '人文', photo: '摄影' };

  function siteBase(meta) {
    const explicit = meta && meta.site_url;
    if (explicit) return String(explicit).replace(/\/+$/, '') + '/';
    const match = meta && String(meta.repo_url || '').match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+)/i);
    if (match) {
      const repo = match[2].replace(/\.git$/i, '');
      return `https://${match[1]}.github.io/${repo}/`;
    }
    return '';
  }

  async function loadMeta() {
    if (global.__SITE_META__) return global.__SITE_META__;
    try {
      const res = await fetch('data/index.json', { cache: 'no-cache' });
      if (res.ok) return await res.json();
    } catch (err) {}
    return null;
  }

  async function siteUrl() {
    return siteBase(await loadMeta()) || '';
  }

  async function fetchText(url) {
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`读取 ${url} 失败（HTTP ${res.status}）`);
    return res.text();
  }

  function coord(value) {
    if (value === null || value === undefined || value === '') return NaN;
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  }

  function entryFrom(place, index) {
    const category = place.category || '其他';
    const placeId = place.placeId || place.poi_id || '';
    const sourceId = place.source_map || (place.sources && place.sources[0] && place.sources[0].id) || '';
    const noteKey = place.note_key || (sourceId && placeId ? `${sourceId}:${placeId}` : '');
    return {
      id: place.id || placeId || `export-${index + 1}`,
      placeId,
      name: place.name || place.display_name || '未命名地点',
      display_name: place.display_name || place.name || '',
      original_name: place.original_name || '',
      category,
      cat: place.cat || CAT_SLUG[category] || 'other',
      icon: place.icon || CAT_ICON[category] || 'maki:marker',
      subtype: place.subtype || '',
      address: place.address || '',
      adname: place.adname || '',
      lng: coord(place.lng),
      lat: coord(place.lat),
      poi_id: place.poi_id || '',
      link: place.link || '',
      note: place.note || '',
      note_key: noteKey,
      tags: Array.isArray(place.tags) ? place.tags : [],
      manual: !!place.manual,
      source_label: place.source_label || (place.manual ? '手动添加' : ''),
    };
  }

  function safeName(value, fallback) {
    const name = String(value || fallback || '攻略地图')
      .replace(/[\\/:*?"<>|#\s]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    return name || '攻略地图';
  }

  function buildData({ title, city, source, groups, groupMode, id, generated, route }) {
    const outGroups = [];
    const pending = [];
    const seen = new Set();
    const acceptedPlaces = [];
    const categoryCounts = {};
    let total = 0;
    let located = 0;
    let sumLat = 0;
    let sumLng = 0;

    (groups || []).forEach((group) => {
      const entries = [];
      (group.places || []).forEach((place) => {
        if (!place) return;
        const key = place.placeId || place.poi_id || `name:${place.name || ''}`;
        if (seen.has(key)) return;
        if (global.TravelCore && global.TravelCore.samePlace
            && acceptedPlaces.some((item) => global.TravelCore.samePlace(item, place))) return;
        seen.add(key);
        acceptedPlaces.push(place);
        total += 1;
        const entry = entryFrom(place, total);
        categoryCounts[entry.category] = (categoryCounts[entry.category] || 0) + 1;
        if (Number.isFinite(entry.lng) && Number.isFinite(entry.lat)) {
          entries.push(entry);
          located += 1;
          sumLat += entry.lat;
          sumLng += entry.lng;
        } else {
          pending.push({
            name: entry.name,
            category: entry.category,
            reason: place.reason || '没有坐标',
          });
        }
      });
      if (entries.length) {
        outGroups.push({
          title: group.title || '未分组',
          category: group.category || entries[0].category || '其他',
          key: group.key || `group:${outGroups.length}`,
          entries,
        });
      }
    });

    const categoryIcons = {};
    Object.keys(categoryCounts).forEach((cat) => {
      categoryIcons[cat] = CAT_ICON[cat] || 'maki:marker';
    });
    outGroups.forEach((group) => {
      if (!categoryIcons[group.title]) categoryIcons[group.title] = CAT_ICON[group.category] || 'maki:marker';
    });

    return {
      id: id || `export-${Date.now()}`,
      title: title || '攻略地图',
      document_title: title || '攻略地图',
      city: city || '',
      source: source || '',
      generated: generated || new Date().toISOString().slice(0, 10),
      cat_slug: CAT_SLUG,
      category_icons: categoryIcons,
      tag_labels: TAG_LABELS,
      group_mode: groupMode || 'category',
      stats: {
        total,
        located,
        groups: outGroups.length,
        pending: pending.length,
        categories: categoryCounts,
      },
      groups: outGroups,
      pending,
      center: located ? [Number((sumLat / located).toFixed(6)), Number((sumLng / located).toFixed(6))] : null,
      ...(route ? { route } : {}),
    };
  }

  function fromCollections(cols, resolvePlace, opts) {
    const groups = (cols || []).map((col) => {
      const places = (col.poi_ids || []).map(resolvePlace).filter(Boolean);
      const first = places.find((place) => place.category) || places[0];
      return {
        title: col.name,
        category: first ? first.category : '其他',
        key: `col:${col.id}`,
        places,
      };
    });
    const found = opts || {};
    return buildData({
      title: found.title || (groups.length === 1 ? groups[0].title : '我的收藏'),
      city: found.city || '',
      source: found.source || '我的收藏',
      groups,
      groupMode: 'collection',
      id: found.id,
      generated: found.generated,
    });
  }

  function fromRoute(route, opts) {
    const found = opts || {};
    const title = found.title || (route && route.name) || '我的路线';
    const entries = ((route && route.entries) || []).map((entry) => ({
      ...entry,
      id: entry.placeId,
      placeId: entry.placeId,
    }));
    const city = found.city || (entries.find((entry) => entry.city) || {}).city || '';
    const ids = new Set(entries.map((entry) => entry.placeId));
    const order = Array.isArray(route && route.order)
      ? route.order.filter((id) => ids.has(id))
      : entries.map((entry) => entry.placeId);
    return buildData({
      title,
      city,
      source: found.source || '我的路线',
      groups: [{ title, category: '其他', key: `route:${route ? route.id : ''}`, places: entries }],
      groupMode: 'route',
      id: found.id || `route-${route ? route.id : Date.now()}`,
      generated: found.generated,
      route: { color: (route && route.color) || '#1f6f6b', title, order },
    });
  }

  function fromPlaces(places, opts) {
    const found = opts || {};
    const bySource = new Map();
    (places || []).forEach((place) => {
      const title = (place.sources && place.sources[0] && place.sources[0].title) || place.city || '未分类攻略';
      if (!bySource.has(title)) bySource.set(title, []);
      bySource.get(title).push(place);
    });
    const groups = [...bySource.entries()].map(([title, items], index) => ({
      title,
      category: (items.find((place) => place.category) || {}).category || '其他',
      key: `source:${index}`,
      places: items,
    }));
    return buildData({
      title: found.title || '所有地点',
      city: found.city || '',
      source: found.source || '所有地点',
      groups,
      groupMode: 'source',
      id: found.id,
      generated: found.generated,
    });
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  async function inlineStyles(html, baseUrl) {
    const tags = [...html.matchAll(/<link\b[^>]*href="(assets\/[^"]+)"[^>]*>/g)];
    for (const tag of tags) {
      const css = await fetchText(new URL(tag[1], baseUrl).href);
      const safe = css.replace(/<\/style/gi, '<\\/style');
      html = html.replace(tag[0], () => `<style>\n${safe}\n</style>`);
    }
    return html;
  }

  async function inlineScripts(html, baseUrl) {
    const tags = [...html.matchAll(/<script\b[^>]*src="(assets\/[^"]+)"[^>]*><\/script>/g)];
    for (const tag of tags) {
      const js = await fetchText(new URL(tag[1], baseUrl).href);
      const safe = js.replace(/<\/script/gi, '<\\/script');
      html = html.replace(tag[0], () => `<script>\n${safe}\n</script>`);
    }
    return html;
  }

  function downloadBlob(html, filename) {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function download({ data, id, title, fileName }) {
    const doc = data;
    doc.id = id || doc.id || `export-${Date.now()}`;
    const meta = await loadMeta();
    const base = siteBase(meta);
    const templateUrl = new URL('map.html', location.href).href;
    let html = await fetchText(templateUrl);

    const payload = JSON.stringify(doc).replace(/</g, '\\u003c');
    const site = JSON.stringify({
      site_url: base,
      repo_url: (meta && meta.repo_url) || '',
    }).replace(/</g, '\\u003c');
    const inject = `<script>window.__MAP_DATA__=${payload};`
      + `window.__MAP_ID__=${JSON.stringify(doc.id)};`
      + `window.__SITE_META__=${site};window.__STANDALONE__=true;</script>`;
    if (html.includes('<script src="assets/map.js')) {
      html = html.replace('<script src="assets/map.js', () => `${inject}\n<script src="assets/map.js`);
    } else {
      html = html.replace('</head>', () => `${inject}\n</head>`);
    }

    html = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(doc.title || title || '攻略地图')}</title>`);
    if (base) {
      html = html.replace(/href="\.\/"/g, () => `href="${base}"`);
      html = html.replace(/href="(maps|collections|places|map)\.html([^"]*)"/g, (all, page, rest) => `href="${base}${page}.html${rest}"`);
    }
    html = html.replace('</head>', () => '<style>#shareDataBtn{display:none!important}</style>\n</head>');

    html = await inlineStyles(html, templateUrl);
    html = await inlineScripts(html, templateUrl);

    const name = safeName(fileName || doc.title || title, `攻略地图-${doc.generated || ''}`);
    downloadBlob(html, `${name}.html`);
    return { title: doc.title, groups: doc.stats.groups, total: doc.stats.total };
  }

  global.TravelExport = { buildData, fromCollections, fromRoute, fromPlaces, download, siteBase, loadMeta, siteUrl };
})(window);
