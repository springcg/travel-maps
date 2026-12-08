/* 地点天气：列表行、地图弹窗与详情面板显示高德 4 日预报。
   数据由本地工作台的 /api/weather 代理提供，前端不接触高德 key。
   静态打开（导出 HTML / GitHub Pages）时接口不存在，会自动静默停用。 */
(function () {
  'use strict';

  const TTL = 30 * 60 * 1000;
  const MAX_WORKERS = 2;
  const QUEUE = [];
  const SEEN = new Map();
  let workers = 0;
  let disabled = false;
  let provider = null;

  const pad = (n) => String(n).padStart(2, '0');
  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const mmdd = (date) => String(date || '').slice(5).replace('-', '/');
  const dateLabel = (date) => (date === todayKey() ? '今天' : mmdd(date));
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function readCache(city) {
    try {
      const raw = localStorage.getItem(`travel-wx:v2:${city}`);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || Date.now() - obj.t > TTL) return null;
      return obj.data;
    } catch (e) { return null; }
  }

  function writeCache(city, data) {
    try { localStorage.setItem(`travel-wx:v2:${city}`, JSON.stringify({ t: Date.now(), data })); } catch (e) {}
  }

  function pump() {
    if (disabled) {
      while (QUEUE.length) QUEUE.shift().resolve(null);
      return;
    }
    while (workers < MAX_WORKERS && QUEUE.length) {
      const job = QUEUE.shift();
      workers++;
      fetch('/api/weather?city=' + encodeURIComponent(job.city), { cache: 'no-store' })
        .then(async (res) => {
          const type = res.headers.get('content-type') || '';
          if (!type.includes('json')) {
            disabled = true;
            throw new Error('weather api unavailable');
          }
          if (!res.ok) throw new Error('weather api error');
          return res.json();
        })
        .then((data) => { writeCache(job.city, data); job.resolve(data); })
        .catch(() => job.resolve(null))
        .finally(() => {
          workers--;
          if (disabled) { while (QUEUE.length) QUEUE.shift().resolve(null); }
          pump();
        });
    }
  }

  // 优先读仓库里的静态数据（GitHub Actions 每 3 小时生成一次），
  // 没有再退回本地工作台的 /api/weather 代理。
  let STATIC = null;
  const RESOLVED = new Map();
  const staticReady = fetch('data/weather.json', { cache: 'no-cache' })
    .then((res) => {
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.includes('json')) return null;
      return res.json();
    })
    .then((doc) => {
      if (!doc || !doc.cities) return null;
      STATIC = doc.cities;
      return STATIC;
    })
    .catch(() => null);

  function viaProxy(city) {
    if (disabled) return Promise.resolve(null);
    if (SEEN.has(city)) return SEEN.get(city);
    const cached = readCache(city);
    if (cached) {
      const ready = Promise.resolve(cached);
      SEEN.set(city, ready);
      return ready;
    }
    const promise = new Promise((resolve) => {
      QUEUE.push({ city, resolve });
      pump();
    });
    SEEN.set(city, promise);
    return promise;
  }

  function fetchCity(city) {
    if (!city) return Promise.resolve(null);
    return staticReady.then((staticMap) => {
      const hit = (staticMap && staticMap[city]) || RESOLVED.get(city);
      if (hit) return hit;
      return viaProxy(city).then((doc) => {
        if (doc) RESOLVED.set(city, doc);
        return doc;
      });
    });
  }

  // 供 map.js 在生成弹窗 HTML 时同步取用，避免打开后再插入导致弹窗跳动。
  function weatherBlock(city, date) {
    const key = String(city || '').trim();
    if (!key) return '';
    const doc = (STATIC && STATIC[key]) || RESOLVED.get(key);
    return doc ? blockHTML(doc, date) : '';
  }

  function kindOf(text) {
    const t = String(text || '');
    if (/雪|冰|冻/.test(t)) return 'snow';
    if (/雨|雷|阵雨/.test(t)) return 'rain';
    if (/晴/.test(t)) return 'sun';
    if (/霾|沙|尘|雾/.test(t)) return 'haze';
    return 'cloud';
  }

  const WEEK = { 1: '周一', 2: '周二', 3: '周三', 4: '周四', 5: '周五', 6: '周六', 7: '周日' };
  const weekOf = (cast) => WEEK[String(cast.week)] || '';

  function reportLabel(value) {
    const m = /^\d{4}-(\d{2}-\d{2} \d{2}:\d{2})/.exec(String(value || ''));
    return m ? m[1] : String(value || '');
  }

  function castOf(doc, date) {
    return ((doc && doc.casts) || []).find((c) => c.date === date) || null;
  }

  function chipOf(doc, date, exact) {
    const casts = (doc && doc.casts) || [];
    if (!casts.length) return null;
    const cast = castOf(doc, date) || (exact ? null : casts[0]);
    if (cast) {
      return {
        kind: kindOf(cast.day),
        text: `${esc(dateLabel(cast.date))}·${esc(cast.day)} <b>${esc(cast.high)}°/${esc(cast.low)}°</b>`,
      };
    }
    if (date > casts[casts.length - 1].date) {
      return { kind: 'pending', text: `${esc(mmdd(date))} · 未到预报期` };
    }
    return null;
  }

  function renderChip(span, doc, date, exact) {
    const chip = chipOf(doc, date, exact);
    if (!chip) { span.remove(); return; }
    span.className = 'spot-wx ' + chip.kind;
    span.innerHTML = chip.text;
    span.title = `${doc.city || ''} ${doc.report || ''} 更新`;
  }

  function blockHTML(doc, date) {
    const casts = (doc && doc.casts) || [];
    if (!casts.length) return '';
    const first = casts[0].date;
    const last = casts[casts.length - 1].date;
    if (date && date < first) return '';
    if (date && date > last) {
      return `<div class="pop-wx">
        <div class="pop-wx-h">${esc(doc.city || '')}<span>${esc(reportLabel(doc.report))} 更新</span></div>
        <div class="wx-pending">${esc(mmdd(date))} · 未到预报期，出发前 4 天内可查看</div>
      </div>`;
    }
    const rows = casts.map((c) => {
      const visit = !!(date && c.date === date);
      const label = c.date === todayKey() ? '今天' : visit ? mmdd(c.date) : (weekOf(c) || mmdd(c.date));
      return `<div class="wx-day ${kindOf(c.day)}${visit ? ' wx-visit' : ''}">
        <span class="wx-d">${esc(label)}</span>
        <span class="wx-w">${esc(c.day)}</span>
        <span class="wx-t">${esc(c.high)}°/${esc(c.low)}°</span>
      </div>`;
    }).join('');
    return `<div class="pop-wx">
      <div class="pop-wx-h">${esc(doc.city || '')}<span>${esc(reportLabel(doc.report))} 更新</span></div>
      ${rows}
    </div>`;
  }

  function entriesById() {
    const doc = window.__MAP_DOC__;
    const map = new Map();
    if (!doc) return map;
    (doc.groups || []).forEach((g) => {
      (g.entries || []).forEach((e) => { if (e && e.id) map.set(String(e.id), e); });
    });
    return map;
  }

  function cityOf(entry) {
    if (!entry) return '';
    return String(entry.adname || entry.cityname || entry.city || '').trim();
  }

  function findEntry(el) {
    const id = el.dataset.eid || el.dataset.pid;
    if (!id) return null;
    if (provider && provider.resolve) {
      const entry = provider.resolve(String(id));
      if (entry) return entry;
    }
    return entriesById().get(String(id)) || null;
  }

  function startDate() {
    const value = provider && provider.startDate ? provider.startDate() : '';
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : todayKey();
  }

  function addLoading(parent, before) {
    const span = document.createElement('span');
    span.className = 'spot-wx loading';
    span.textContent = '天气…';
    if (before && before.parentNode === parent) before.after(span);
    else parent.appendChild(span);
    return span;
  }

  function annotate(el, entry) {
    if (!el || el.dataset.wx) return;
    const city = cityOf(entry);
    if (!city) return;
    el.dataset.wx = '1';

    if (el.classList.contains('spot-row')) {
      const text = el.querySelector('.spot-text');
      if (!text) return;
      const span = addLoading(text, null);
      fetchCity(city).then((doc) => {
        if (!doc) { span.remove(); return; }
        renderChip(span, doc, todayKey(), false);
      });
      return;
    }

    // 收藏行：地址下面补一行「今天」天气
    if (el.classList.contains('col-place')) {
      const main = el.querySelector('.col-place-main');
      if (!main) return;
      const span = addLoading(main, main.querySelector('small'));
      fetchCity(city).then((doc) => {
        if (!doc) { span.remove(); return; }
        renderChip(span, doc, todayKey(), false);
      });
      return;
    }

    // 路线行：所有站点显示所选出发日的天气
    if (el.classList.contains('route-row')) {
      const main = el.querySelector('.route-main');
      if (!main) return;
      const date = startDate();
      const span = addLoading(main, null);
      fetchCity(city).then((doc) => {
        if (!doc) { span.remove(); return; }
        renderChip(span, doc, date, true);
      });
      return;
    }

    // 弹窗：插在地址行后面
    if (el.classList.contains('all-pop')) {
      const date = el.dataset.wxDate || '';
      fetchCity(city).then((doc) => {
        if (!doc) return;
        const html = blockHTML(doc, date);
        if (!html) return;
        const anchor = el.querySelector('.pop-addr') || el.querySelector('.pop-meta')
          || el.querySelector('.addr') || el.querySelector('.tag');
        if (!anchor) return;
        anchor.insertAdjacentHTML('afterend', html);
      });
    }
  }

  function sweep() {
    const selector = '.spot-row[data-eid], .spot-row[data-pid], .col-place[data-pid], '
      + '.route-row[data-index], .all-pop[data-pid]';
    document.querySelectorAll(selector).forEach((el) => annotate(el, findEntry(el)));
  }

  // map.js 生成弹窗/详情 HTML 时同步取天气，避免打开后再插入造成跳动。
  window.TravelWeather = {
    block: weatherBlock,
    // 天气块是弹窗打开后才插入的，高度变化后让 Leaflet 重新平移地图，避免弹窗顶部被裁掉。
    watchPopup(popup) {
      const host = popup && popup.getElement && popup.getElement();
      if (!host || typeof popup._adjustPan !== 'function') return () => {};
      const observer = new MutationObserver(() => popup._adjustPan());
      observer.observe(host, { childList: true, subtree: true });
      return () => observer.disconnect();
    },
    register(opts) { provider = opts || null; schedule(); },
    refresh() {
      document.querySelectorAll('.spot-wx, .pop-wx').forEach((node) => node.remove());
      document.querySelectorAll('[data-wx]').forEach((node) => { delete node.dataset.wx; });
      schedule();
    },
  };

  let timer = 0;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(sweep, 120);
  }

  function start() {
    ['#groups', '#map', '#detail'].forEach((sel) => {
      const node = document.querySelector(sel);
      if (!node) return;
      new MutationObserver(schedule).observe(node, { childList: true, subtree: true });
    });
    schedule();
    window.addEventListener('load', schedule);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
