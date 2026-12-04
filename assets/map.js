const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const params = new URLSearchParams(location.search);
const MAP_ID = params.get('id');

const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const STORAGE_KEY = 'travel-viewer-collected:' + MAP_ID;

let collected = {};
try {
  collected = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
} catch (e) {
  collected = {};
}

let DATA = null;
let map = null;
let userMarker = null;
let userCircle = null;
const markers = {};
const allEntries = [];

function collectedKey(e) { return e.poi_id || e.name; }
function isCollected(e) { return !!collected[collectedKey(e)]; }

function amapUrl(e) {
  if (e.poi_id) {
    return `https://uri.amap.com/poidetail?poiid=${encodeURIComponent(e.poi_id)}`
      + `&src=travel-viewer&callnative=${IS_MOBILE ? 1 : 0}`;
  }
  return e.link || '#';
}

function updateCollectedStat() {
  const el = document.getElementById('collectedStat');
  if (!el) return;
  const done = allEntries.filter((e) => isCollected(e)).length;
  el.innerHTML = `<b>${done}</b> / ${allEntries.length} 已收藏`;
}

function toggleCollected(e, btn) {
  const key = collectedKey(e);
  if (collected[key]) delete collected[key];
  else collected[key] = true;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(collected)); } catch (err) {}
  const done = !!collected[key];
  btn.textContent = done ? '✓' : '☆';
  btn.classList.toggle('done', done);
  btn.title = done ? '本地已收藏，点击取消' : '本地标记已收藏（不会同步高德账号）';
  updateCollectedStat();
}

function banner(text) {
  const el = $('#banner');
  el.textContent = text;
  el.hidden = false;
}

function renderHeader() {
  document.title = (DATA.city ? DATA.city + ' · ' : '') + '攻略地图';
  $('#title').textContent = DATA.title || (DATA.city + ' 攻略地图');
  $('#city').textContent = DATA.city ? '城市：' + DATA.city : '';
  $('#source').textContent = DATA.source ? '来源：' + DATA.source : '';
  $('#source').title = DATA.source || '';

  const s = DATA.stats;
  $('#stats').innerHTML =
    `<span class="chip"><b>${s.located}</b> / ${s.total} 个地点</span>` +
    `<span class="chip"><b>${s.groups}</b> 片区域</span>` +
    (s.pending ? `<span class="chip"><b>${s.pending}</b> 个未定位</span>` : '') +
    `<span class="chip" id="collectedStat" title="本地记录，不会同步到高德账号"><b>0</b> / ${s.total} 已收藏</span>`;
  updateCollectedStat();

  const cats = [...new Set(allEntries.map((e) => e.category))];
  $('#legend').innerHTML = cats.map((c) => {
    const slug = (DATA.cat_slug && DATA.cat_slug[c]) || 'other';
    return `<span><i style="background:var(--${slug})"></i>${esc(c)}</span>`;
  }).join('');
}

function renderGroups() {
  const root = $('#groups');
  root.innerHTML = '';
  DATA.groups.forEach((g) => {
    const sec = document.createElement('section');
    sec.className = 'group';
    const h = document.createElement('h2');
    h.innerHTML = `<span>${esc(g.title)}</span><em>${g.entries.length}</em>`;
    sec.appendChild(h);

    const list = document.createElement('div');
    g.entries.forEach((e) => {
      const row = document.createElement('div');
      row.className = 'spot-row';

      const btn = document.createElement('button');
      btn.className = 'spot';
      btn.dataset.id = e.id;
      btn.innerHTML =
        `<span class="pin pin-${e.cat}">${e.num}</span>` +
        `<span class="spot-text"><strong>${esc(e.name)}</strong>` +
        `<small>${esc(e.address || e.adname || '')}</small></span>`;
      btn.addEventListener('click', () => focusSpot(e.id));

      const amap = document.createElement('a');
      amap.className = 'amap-mini';
      amap.href = amapUrl(e);
      amap.target = '_blank';
      amap.rel = 'noopener';
      amap.textContent = '高德';
      amap.title = '在高德打开；详情页点星收藏';
      amap.addEventListener('click', (ev) => ev.stopPropagation());

      const done = isCollected(e);
      const mark = document.createElement('button');
      mark.type = 'button';
      mark.className = 'mark' + (done ? ' done' : '');
      mark.textContent = done ? '✓' : '☆';
      mark.title = done ? '本地已收藏，点击取消' : '本地标记已收藏（不会同步高德账号）';
      mark.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleCollected(e, mark);
      });

      row.append(btn, amap, mark);
      list.appendChild(row);
    });
    sec.appendChild(list);
    root.appendChild(sec);
  });

  const box = $('#pending');
  if (DATA.pending.length) {
    box.className = 'pending';
    box.innerHTML = '<h2>未定位</h2>' + DATA.pending.map((p) =>
      `<p><strong>${esc(p.name)}</strong> — ${esc(p.reason || '高德未搜到')}</p>`
    ).join('');
  } else {
    box.className = '';
    box.innerHTML = '';
  }
}

function popupHtml(e) {
  const original = e.original_name && e.original_name !== e.name
    ? `<div class="muted">攻略里叫「${esc(e.original_name)}」</div>` : '';
  const note = e.note ? `<div class="note">${esc(e.note)}</div>` : '';
  const link = (e.poi_id || e.link)
    ? `<a class="link" href="${esc(amapUrl(e))}" target="_blank" rel="noopener">在高德打开 →</a>`
      + `<div class="muted" style="font-size:11px;margin-top:4px">打开后点详情页的收藏星标</div>`
    : '';
  return `<div class="pop">
    <div class="pop-top">
      <span class="pin pin-${e.cat}">${e.num}</span>
      <div><h3>${esc(e.name)}</h3>${original}</div>
    </div>
    <div class="tag">${esc(e.category)}</div>
    <div class="addr">${esc(e.address || e.adname || '')}</div>
    ${note}${link}
  </div>`;
}

function initMap() {
  if (typeof L === 'undefined') {
    banner('地图库未能加载，当前只能查看左侧列表。请检查网络后刷新。');
    return;
  }
  map = L.map('map', { zoomControl: true, scrollWheelZoom: true })
    .setView(DATA.center || [23.1291, 113.2644], 11);

  const gaode = L.tileLayer(
    'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    { subdomains: '1234', maxZoom: 19, attribution: '© 高德地图' }
  );
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap contributors'
  });
  gaode.addTo(map);
  L.control.layers({ '高德地图': gaode, 'OpenStreetMap': osm }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  allEntries.forEach((e) => {
    const icon = L.divIcon({
      className: 'pin-wrap',
      html: `<span class="pin pin-${e.cat}">${e.num}</span>`,
      iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -16]
    });
    const marker = L.marker([e.lat, e.lng], { icon, title: e.name }).addTo(map);
    marker.bindPopup(popupHtml(e), { maxWidth: 320 });
    marker.on('click', () => {
      const btn = document.querySelector(`.spot[data-id="${e.id}"]`);
      if (btn) btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    markers[e.id] = marker;
  });

  if (allEntries.length) {
    const bounds = L.latLngBounds(allEntries.map((e) => [e.lat, e.lng]));
    map.fitBounds(bounds.pad(0.16));
  } else {
    banner('暂无可定位地点，左侧保留来源和未定位项。');
  }
}

function focusSpot(id) {
  const e = allEntries.find((x) => x.id === id);
  if (!e) return;
  if (map && markers[id]) {
    map.flyTo([e.lat, e.lng], 16, { duration: 0.55 });
    markers[id].openPopup();
  } else {
    banner('地图未加载，无法定位。');
  }
}

function geoMessage(text, isError) {
  const el = $('#geoMsg');
  el.textContent = text;
  el.className = 'geo-msg' + (isError ? ' error' : '');
  el.hidden = false;
  clearTimeout(geoMessage._timer);
  geoMessage._timer = setTimeout(() => { el.hidden = true; }, isError ? 8000 : 3500);
}

function setUserLocation(lat, lng, accuracy, label) {
  if (!map) return;
  const latlng = [lat, lng];
  if (accuracy && accuracy > 0) {
    if (!userCircle) {
      userCircle = L.circle(latlng, {
        radius: accuracy, color: '#2f6fed', weight: 1,
        fillColor: '#2f6fed', fillOpacity: 0.12,
      }).addTo(map);
    } else {
      userCircle.setLatLng(latlng);
      userCircle.setRadius(accuracy);
    }
    if (userCircle.bringToBack) userCircle.bringToBack();
  }
  if (!userMarker) {
    userMarker = L.circleMarker(latlng, {
      radius: 8, color: '#fff', weight: 3,
      fillColor: '#2f6fed', fillOpacity: 1,
    }).addTo(map);
    userMarker.bindTooltip('我的位置', { direction: 'top' });
  } else {
    userMarker.setLatLng(latlng);
  }
  if (userMarker.bringToFront) userMarker.bringToFront();
  map.flyTo(latlng, Math.max(map.getZoom(), 15), { duration: 0.6 });
  geoMessage(label || '已定位到当前位置', false);
}

function locateMe() {
  const btn = $('#locateBtn');
  if (!map) {
    geoMessage('地图未加载，无法显示位置。', true);
    return;
  }
  if (!navigator.geolocation) {
    geoMessage('浏览器不支持定位。', true);
    return;
  }
  if (!window.isSecureContext) {
    geoMessage('当前地址不是 HTTPS / localhost，浏览器不允许定位。请使用 HTTPS 地址。', true);
    return;
  }
  btn.disabled = true;
  btn.textContent = '定位中…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setUserLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      btn.disabled = false;
      btn.textContent = '定位我';
    },
    (err) => {
      geoMessage('定位失败：' + err.message + '。请在浏览器设置里允许位置权限。', true);
      btn.disabled = false;
      btn.textContent = '定位我';
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
}

function setupGeolocation() {
  $('#locateBtn').addEventListener('click', locateMe);
  const query = new URLSearchParams(location.search);
  const lat = parseFloat(query.get('lat'));
  const lng = parseFloat(query.get('lng'));
  const acc = parseFloat(query.get('acc'));
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    setUserLocation(lat, lng, Number.isFinite(acc) ? acc : 0, '已按链接坐标定位');
  }
}

function setupSearch() {
  const input = $('#search');
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    document.querySelectorAll('.group').forEach((group) => {
      let visible = 0;
      group.querySelectorAll('.spot').forEach((spot) => {
        const hit = !q || spot.textContent.toLowerCase().includes(q);
        spot.style.display = hit ? '' : 'none';
        if (hit) visible += 1;
      });
      group.style.display = visible ? '' : 'none';
    });
    allEntries.forEach((e) => {
      const text = [e.name, e.original_name, e.address, e.adname, e.category]
        .join(' ').toLowerCase();
      const hit = !q || text.includes(q);
      if (markers[e.id]) markers[e.id].setOpacity(hit ? 1 : 0.18);
    });
  });
}

function fail(message) {
  const title = document.getElementById('title');
  if (title) title.textContent = '地图加载失败';
  const groups = document.getElementById('groups');
  if (groups) groups.innerHTML = `<p class="load-error">${message}<br><a href="./">返回地图库</a></p>`;
  banner(message);
}

async function loadSiteMeta() {
  const el = document.getElementById('dataSource');
  if (!el) return;
  let index = null;
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (res.ok) index = await res.json();
  } catch (e) {}
  const updated = DATA.generated ? ` · 生成于 ${esc(DATA.generated)}` : '';
  if (index && index.repo_url) {
    el.innerHTML = `数据来源：<a href="${esc(index.repo_url)}" target="_blank" rel="noopener">GitHub</a>${updated}`;
  } else {
    el.textContent = `本地预览${DATA.generated ? ' · 生成于 ' + DATA.generated : ''}`;
  }
}

async function boot() {
  if (!MAP_ID) {
    location.replace('./');
    return;
  }
  try {
    const res = await fetch(`data/maps/${encodeURIComponent(MAP_ID)}.json`, { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(res.status === 404 ? '没有找到这张地图' : `请求失败（HTTP ${res.status}）`);
    }
    DATA = await res.json();
  } catch (err) {
    fail(`地图「${esc(MAP_ID)}」加载失败：${esc(err.message)}。`);
    return;
  }

  DATA.groups = DATA.groups || [];
  DATA.pending = DATA.pending || [];
  DATA.stats = DATA.stats || { total: 0, located: 0, groups: 0, pending: 0 };
  DATA.cat_slug = DATA.cat_slug || {};
  DATA.groups.forEach((g) => (g.entries || []).forEach((e) => allEntries.push(e)));

  renderHeader();
  renderGroups();
  setupSearch();
  initMap();
  setupGeolocation();
  loadSiteMeta();
}

boot();
