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

  const pad = (n) => String(n).padStart(2, '0');
  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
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
  function weatherBlock(city) {
    const key = String(city || '').trim();
    if (!key) return '';
    const doc = (STATIC && STATIC[key]) || RESOLVED.get(key);
    return doc ? blockHTML(doc) : '';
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

  function dayLabel(cast) {
    if (cast.date === todayKey()) return '今天';
    return weekOf(cast);
  }

  function pickToday(doc) {
    const casts = (doc && doc.casts) || [];
    if (!casts.length) return null;
    return casts.find((c) => c.date === todayKey()) || casts[0];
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
    return String(entry.adname || entry.cityname || '').trim();
  }

  function renderListSpan(span, doc) {
    const cast = pickToday(doc);
    if (!cast) { span.remove(); return; }
    span.className = 'spot-wx ' + kindOf(cast.day);
    span.innerHTML = `${esc(dayLabel(cast))}·${esc(cast.day)} <b>${esc(cast.high)}°/${esc(cast.low)}°</b>`;
    span.title = `${doc.city || ''} ${doc.report || ''} 更新`;
  }

  function blockHTML(doc) {
    const casts = (doc && doc.casts) || [];
    if (!casts.length) return '';
    const rows = casts.map((c) => `<div class="wx-day ${kindOf(c.day)}">
        <span class="wx-d">${esc(c.date === todayKey() ? '今天' : weekOf(c) || c.date)}</span>
        <span class="wx-w">${esc(c.day)}</span>
        <span class="wx-t">${esc(c.high)}°/${esc(c.low)}°</span>
      </div>`).join('');
    return `<div class="pop-wx">
      <div class="pop-wx-h">${esc(doc.city || '')}<span>${esc(reportLabel(doc.report))} 更新</span></div>
      ${rows}
    </div>`;
  }

  function annotate(el, entry) {
    if (!el || el.dataset.wx) return;
    const city = cityOf(entry);
    if (!city || disabled) return;
    el.dataset.wx = '1';

    if (el.classList.contains('spot-row')) {
      const text = el.querySelector('.spot-text');
      if (!text) return;
      const span = document.createElement('span');
      span.className = 'spot-wx loading';
      span.textContent = '天气…';
      text.appendChild(span);
      fetchCity(city).then((doc) => {
        if (!doc) { span.remove(); return; }
        renderListSpan(span, doc);
      });
      return;
    }

    // 弹窗 / 详情面板：插在地址行后面
    fetchCity(city).then((doc) => {
      if (!doc) return;
      const html = blockHTML(doc);
      if (!html) return;
      const anchor = el.querySelector('.addr') || el.querySelector('.tag');
      if (!anchor) return;
      anchor.insertAdjacentHTML('afterend', html);
    });
  }

  function sweep() {
    if (disabled) return;
    const byId = entriesById();
    document.querySelectorAll('.spot-row[data-eid]').forEach((row) => {
      annotate(row, byId.get(String(row.dataset.eid)));
    });
  }

  // map.js 生成弹窗/详情 HTML 时同步取天气，避免打开后再插入造成跳动。
  window.TravelWeather = { block: weatherBlock };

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
