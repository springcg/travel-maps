(function () {
  "use strict";

  const T = window.TRIP;
  const PROV = Object.fromEntries(T.provinces.map(p => [p.id, p]));
  const DAYS = T.days;
  const byN = Object.fromEntries(DAYS.map(d => [d.n, d]));
  const STOPS = Object.fromEntries(T.stops.map(s => [s.id, s]));
  const ORDER = new Map(T.stops.map((s, i) => [s.id, i + 1]));

  // 低缩放时聚合，否则滇西北六个点会叠在一起
  const CLUSTERS = [
    { label: "滇西北", ids: ["dali", "lijiang", "tiger", "shangrila", "feilai", "yubeng"], color: "#1f6f6b", anchor: [54, 15] },
    { label: "成都平原", ids: ["chengdu", "leshan", "emei"], color: "#7d5a8c", anchor: [102, 15] },
  ];

  // 飞来寺与雨崩只差十来公里，标记沿真实方向略微错开，避免重叠
  const OFFSET = { feilai: [0.05, 0.04], yubeng: [-0.04, -0.04] };

  const STOP_REGION = {
    jinghong: "xsbn", dali: "dali", lijiang: "lijiang", tiger: "lijiang",
    shangrila: "shangrila", feilai: "meili", yubeng: "meili",
    chongqing: "cq", chengdu: "cd", leshan: "ls", emei: "ls",
    enshi: "es", wuhan: "wh",
  };

  const DAY_REGION = {
    2: "xsbn", 3: "xsbn", 4: "xsbn", 5: "xsbn", 6: "xsbn",
    7: "dali", 8: "dali",
    9: "lijiang", 10: "lijiang",
    11: "shangrila", 12: "shangrila", 13: "shangrila",
    14: "meili", 15: "meili", 16: "meili", 17: "meili", 18: "meili",
    19: "cq", 20: "cq", 21: "cq", 22: "cq",
    23: "cd", 27: "cd", 28: "cd",
    24: "ls", 25: "ls", 26: "ls",
    29: "es", 30: "es", 31: "es",
    32: "wh", 33: "wh",
  };

  const LEG_STYLE = {
    walk: { color: "#1f6f6b", dash: null, weight: 3 },
    drive: { color: "#a02c2c", dash: null, weight: 4 },
    train: { color: "#2f6fb3", dash: "8 6", weight: 3 },
    plane: { color: "#7a5aa6", dash: "10 7", weight: 3 },
    hike: { color: "#2f8f5b", dash: "5 6", weight: 3 },
    link: { color: "#8a8580", dash: "4 6", weight: 2 },
  };

  const MODE = {
    train: { label: "动车 / 普速", color: "#2f6fb3" },
    bus: { label: "大巴 / 班车", color: "#b8721f" },
    plane: { label: "飞机", color: "#7a5aa6" },
    car: { label: "包车 / 接驳", color: "#8a6a4f" },
    hike: { label: "徒步", color: "#1f6f6b" },
  };

  const view = document.getElementById("view");
  let map = null;

  /* ---------- 工具 ---------- */
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  function weatherIcon(text) {
    if (!text) return "🌡️";
    if (text.includes("雨")) return "🌧️";
    if (text.includes("雪")) return "🌨️";
    if (text.includes("云")) return "⛅";
    if (text.includes("晴")) return "☀️";
    return "🌡️";
  }

  const IS_APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

  function navHref(p) {
    return `https://uri.amap.com/marker?position=${p.lng},${p.lat}&name=${encodeURIComponent(p.label)}&src=itinerary&coordinate=gaode&callnative=1`;
  }

  function navRow(dayN, title) {
    const key = (window.NAV_MAP[dayN] || {})[title];
    const p = key && window.PLACES[key];
    if (!p) return "";
    const amap = navHref(p);
    const apple = `https://maps.apple.com/?ll=${p.lat},${p.lng}&q=${encodeURIComponent(p.label)}`;
    return `<div class="nav-row">
      <a class="nav-btn" href="${amap}" target="_blank" rel="noopener">看地点</a>
      ${IS_APPLE ? `<a class="nav-btn ghost" href="${apple}" target="_blank" rel="noopener">苹果地图</a>` : ""}
    </div>`;
  }

  function todayInfo() {
    const start = new Date(2026, 11, 11);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((today - start) / 86400000);
    if (diff < 0) return { phase: "before", days: -diff };
    if (diff > 33) return { phase: "after" };
    return { phase: "during", n: diff + 1 };
  }

  const DT_KEY = "itinerary.daytodo.v1";
  function readDayDone() {
    try { return JSON.parse(localStorage.getItem(DT_KEY) || "{}"); } catch (e) { return {}; }
  }
  function writeDayDone(o) {
    try { localStorage.setItem(DT_KEY, JSON.stringify(o)); } catch (e) { /* 忽略 */ }
  }

  function saveScroll() { return window.scrollY; }

  function go(hash, keepScroll) {
    const y = keepScroll ? saveScroll() : 0;
    location.hash = hash;
    if (keepScroll) requestAnimationFrame(() => window.scrollTo(0, y));
  }

  function todoKey() { return "itinerary.todo.v1"; }
  function readDone() {
    try { return JSON.parse(localStorage.getItem(todoKey()) || "{}"); } catch (e) { return {}; }
  }
  function writeDone(obj) {
    try { localStorage.setItem(todoKey(), JSON.stringify(obj)); } catch (e) { /* 隐私模式忽略 */ }
  }

  /* ---------- 顶部导航 ---------- */
  function renderNav(active) {
    document.querySelectorAll(".topnav a").forEach(a => {
      a.classList.toggle("on", a.dataset.nav === active);
    });
  }

  function renderDayJump() {
    const sel = document.getElementById("dayJump");
    if (!sel) return;
    sel.innerHTML = '<option value="">跳到某一天…</option>' + DAYS.map(d =>
      `<option value="#/day/${d.n}">D${d.n} · ${d.date} ${d.title}</option>`
    ).join("");
    sel.value = "";
  }

  /* ---------- 首页 ---------- */
  function homeHTML() {
    const strip = [];
    const seen = new Set();
    T.legs.forEach(l => {
      if (!seen.has(l.from)) { seen.add(l.from); strip.push(l.from); }
    });
    strip.push(T.legs[T.legs.length - 1].to);

    const stripHTML = strip.map((id, i) => {
      const s = STOPS[id];
      const last = i === strip.length - 1;
      const pc = PROV[s.province].color;
      return `<a class="route-stop${s.home ? " home" : ""}" href="#/day/${s.day}" style="--pc:${pc}">
        <span class="dot">${ORDER.get(id)}</span><span class="nm">${esc(s.label)}</span>
        ${last ? "" : '<span class="line"></span>'}
      </a>`;
    }).join("");

    const stats = T.stats.map(s => `<span class="stat"><b>${s.k}</b><span>${s.v}</span></span>`).join("");

    return `
      <section class="hero wrap">
        <div class="hero-kicker">${esc(T.en)}</div>
        <h1>${esc(T.title)}</h1>
        <p class="hero-sub">${esc(T.sub)}</p>
        <div class="hero-row">
          <span class="date-pill">🗓 ${esc(T.dates)}</span>
        </div>
        <div class="stat-row">${stats}</div>
      </section>

      <section class="map-section wrap">
        <div class="map-card">
          <div id="map"></div>
          <div class="map-tip">点圆点看当天行程</div>
          <div class="map-legend">
            ${T.legend.map(l => `<span><i style="background:${MODE[l.mode].color}"></i>${esc(l.label)}</span>`).join("")}
          </div>
        </div>
        <div class="route-strip">${stripHTML}</div>
        <div class="region-chips">
          ${(window.REGIONS || []).map(r => `<a class="region-chip" href="#/region/${r.id}" style="--pc:${r.color}">${esc(r.name)}</a>`).join("")}
        </div>
      </section>

      <section class="entry-grid wrap">
        <a class="entry" href="#/todo">
          <div class="k">Before you go</div>
          <h2>出发前必办</h2>
          <p>车票、机票、住宿、景区预约和现场要确认的事，按时间排好了。</p>
          <span class="go">看清单 →</span>
        </a>
        <a class="entry" href="#/days">
          <div class="k">34 days</div>
          <h2>逐日行程</h2>
          <p>从 12/11 桂林北上车，到 1/13 到家，每天怎么走、住哪、花多少。</p>
          <span class="go">看日程 →</span>
        </a>
      </section>`;
  }

  function initMap() {
    const el = document.getElementById("map");
    if (!el || typeof L === "undefined") return;
    if (map) { map.remove(); map = null; }

    map = L.map(el, {
      zoomControl: true,
      scrollWheelZoom: false,
      zoomSnap: 0.1,
    });

    const tileOpts = {
      subdomains: ["1", "2", "3", "4"],
      maxZoom: 18,
      detectRetina: true,
      attribution: "© 高德地图",
    };
    // 高德低层级用 style 7 有地形，放大后 style 8 才有路网
    const tileLow = L.tileLayer("https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x={x}&y={y}&z={z}", tileOpts);
    const tileHigh = L.tileLayer("https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}", tileOpts);
    let tileNow = null;
    function syncTiles() {
      const want = map.getZoom() < 8 ? tileLow : tileHigh;
      if (tileNow === want) return;
      if (tileNow) map.removeLayer(tileNow);
      want.addTo(map);
      tileNow = want;
    }

    const pos = {};
    T.stops.forEach(s => { pos[s.id] = [s.lat, s.lng]; });

    const latlngs = [];
    T.legs.forEach((leg, idx) => {
      const a = pos[leg.from], b = pos[leg.to];
      if (!a || !b) return;
      let p1 = a, p2 = b;
      // 返程线与去程重叠时错开一点，两条都能看见
      const twin = T.legs.find((o, j) => j !== idx && o.from === leg.to && o.to === leg.from);
      if (twin) {
        const dx = b[1] - a[1], dy = b[0] - a[0];
        const len = Math.hypot(dx, dy) || 1;
        const ox = (-dy / len) * 0.18, oy = (dx / len) * 0.18;
        p1 = [a[0] + oy, a[1] + ox];
        p2 = [b[0] + oy, b[1] + ox];
      }
      latlngs.push(p1, p2);
      L.polyline([p1, p2], {
        color: MODE[leg.mode].color,
        weight: leg.mode === "car" ? 2.5 : 3,
        opacity: .85,
        dashArray: leg.dash ? "5 7" : (leg.mode === "plane" ? "10 7" : null),
        lineCap: "round",
      }).addTo(map);
    });

    const markerLayer = L.layerGroup().addTo(map);

    function drawMarkers() {
      markerLayer.clearLayers();
      const z = map.getZoom();
      const grouped = new Set();

      if (z < 7) {
        CLUSTERS.forEach(c => {
          c.ids.forEach(id => grouped.add(id));
          const pts = c.ids.map(id => pos[id]);
          const lat = pts.reduce((a, p) => a + p[0], 0) / pts.length;
          const lng = pts.reduce((a, p) => a + p[1], 0) / pts.length;
          const icon = L.divIcon({
            className: "",
            html: `<div class="cluster" style="--pc:${c.color}"><b>${c.ids.length}</b><span>${esc(c.label)}</span></div>`,
            iconSize: [108, 30],
            iconAnchor: c.anchor || [54, 15],
          });
          L.marker([lat, lng], { icon, title: c.label })
            .addTo(markerLayer)
            .on("click", () => map.fitBounds(L.latLngBounds(pts), { padding: [80, 80], maxZoom: 9 }));
        });
      }

      T.stops.forEach(s => {
        if (grouped.has(s.id)) return;
        const pc = PROV[s.province].color;
        const icon = L.divIcon({
          className: "",
          html: `<div class="pin${s.home ? " home" : ""}" style="--pc:${pc}">${ORDER.get(s.id)}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
          popupAnchor: [0, -14],
        });
        const d = byN[s.day];
        const off = OFFSET[s.id] || [0, 0];
        L.marker([s.lat + off[0], s.lng + off[1]], { icon, title: s.name })
          .addTo(markerLayer)
          .bindPopup(() => {
            const w = window.Weather && Weather.get(d.n);
            const wx = w ? `<div class="popup-wx">${w.icon} ${Math.round(w.tmax)}° / ${Math.round(w.tmin)}° ${esc(w.text)}</div>` : "";
            const reg = STOP_REGION[s.id];
            const regLink = reg ? `<a class="popup-link" href="#/region/${reg}">看这一片 →</a>` : "";
            return `<div class="popup-name">${esc(s.name)}</div>
              <div class="popup-title">第 ${ORDER.get(s.id)} 站 · D${d.n} ${esc(d.date)} ${esc(d.title)}</div>
              ${wx}
              ${regLink}
              <a class="popup-link secondary" href="#/day/${d.n}">当天行程</a>`;
          });
      });
    }

    map.fitBounds(L.latLngBounds(latlngs.length ? latlngs : [[22, 99], [34, 114]]), { padding: [46, 46] });
    syncTiles();
    drawMarkers();
    map.on("zoomend", () => { syncTiles(); drawMarkers(); });
    setTimeout(() => map && map.invalidateSize(), 60);
  }

  /* ---------- 地区 ---------- */
  function regionVisits(reg) {
    const out = {};
    reg.days.forEach(n => {
      const r = window.DAY_ROUTES && window.DAY_ROUTES[n];
      if (!r) return;
      r.stops.forEach(s => { (out[s.name] = out[s.name] || []).push(n); });
    });
    return out;
  }

  function regionHTML(reg) {
    const visits = regionVisits(reg);
    const days = reg.days.map(n => byN[n]).filter(Boolean);
    const rows = reg.stops.map((name, i) => {
      const p = window.PLACES[name];
      const ds = visits[name] || [];
      return `<div class="place-row">
        <span class="place-n" style="--pc:${reg.color}">${i + 1}</span>
        <div class="place-main">
          <b>${esc(p ? p.label : name)}</b>
          <span>${ds.length ? ds.map(n => `D${n}`).join(" · ") : "—"}</span>
        </div>
        ${p ? `<a class="nav-btn" target="_blank" rel="noopener" href="${navHref(p)}">看地点</a>` : ""}
      </div>`;
    }).join("");

    return `
      <div class="wrap" style="padding-top:26px">
        <a class="back" href="#/">← 回到全程地图</a>
        <div class="hero-kicker">Area map</div>
        <h1 class="region-title">${esc(reg.name)}</h1>
        <p class="region-sub">${esc(reg.sub)} · ${days.length} 天 · ${reg.stops.length} 个点</p>
      </div>
      <div class="wrap">
        <div class="map-card">
          <div id="regionMap"></div>
          <div class="map-tip">点圆点看是哪几天</div>
          <div class="map-legend">
            <span><i style="background:#1f6f6b"></i>步行</span>
            <span><i style="background:#c96f4a"></i>打车 / 包车</span>
            <span><i style="background:#2f6fb3"></i>火车（直线）</span>
            <span><i style="background:#2f8f5b"></i>徒步（直线）</span>
          </div>
        </div>
        <div class="region-summary" id="regionSummary"></div>
      </div>
      <div class="wrap days-section">
        <div class="province-head" style="--pc:${reg.color}">
          <span class="province-dot"></span><h3>这一片的日子</h3><span>${days.length} 天</span>
        </div>
        <div class="day-grid">
          ${days.map(d => `<a class="day-card" href="#/day/${d.n}">
            <span class="d"><span>D${d.n} · ${esc(d.date)}</span><em>${esc(d.wd)}</em></span>
            <span class="t">${esc(d.emoji)} ${esc(d.title)}</span>
            <span class="s">${esc(d.sub)}</span>
          </a>`).join("")}
        </div>
        <h2 class="sub-h">地点</h2>
        <div class="place-list">${rows}</div>
      </div>`;
  }

  function initRegionMap(reg) {
    const el = document.getElementById("regionMap");
    if (!el || typeof L === "undefined") return;
    if (map) { map.remove(); map = null; }

    map = L.map(el, { scrollWheelZoom: false, zoomSnap: 0.1 });
    L.tileLayer("https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}", {
      subdomains: ["1", "2", "3", "4"], maxZoom: 18, detectRetina: true, attribution: "© 高德地图",
    }).addTo(map);

    const pts = [];
    const km = { walk: 0, drive: 0, train: 0, hike: 0 };
    let segs = 0;

    reg.days.forEach(n => {
      const dr = window.DAY_ROUTES && window.DAY_ROUTES[n];
      if (!dr) return;
      dr.legs.forEach((leg, i) => {
        const a = dr.stops[i].name, b = dr.stops[i + 1].name;
        if (!reg.stops.includes(a) || !reg.stops.includes(b)) return;
        const st = LEG_STYLE[leg.mode] || LEG_STYLE.link;
        segs++;
        if (km[leg.mode] != null) km[leg.mode] += leg.distance || 0;
        L.polyline(leg.path, {
          color: st.color, weight: st.weight, opacity: .88,
          dashArray: st.dash, lineCap: "round",
        }).addTo(map);
        leg.path.forEach(p => pts.push(p));
      });
    });

    const visits = regionVisits(reg);
    const base = reg.stops.map((name, i) => ({ name, i, p: window.PLACES[name] })).filter(x => x.p);
    base.forEach(b => pts.push([b.p.lat, b.p.lng]));

    if (pts.length) {
      map.fitBounds(L.latLngBounds(pts), { padding: [50, 50], maxZoom: 13 });
    }

    // 近处的点按屏幕距离散开，避免互相盖住
    const markerLayer = L.layerGroup().addTo(map);
    function drawMarkers() {
      markerLayer.clearLayers();
      const z = map.getZoom();
      const items = base.map(b => ({ ...b, pt: map.project([b.p.lat, b.p.lng], z) }));
      // 传递式分组：A 近 B、B 近 C 就算一组
      const parent = items.map((_, i) => i);
      const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      const TH = 32;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          if (items[i].pt.distanceTo(items[j].pt) < TH) parent[find(i)] = find(j);
        }
      }
      const gmap = new Map();
      items.forEach((_, i) => {
        const r = find(i);
        if (!gmap.has(r)) gmap.set(r, []);
        gmap.get(r).push(i);
      });
      const groups = [...gmap.values()];
      const pos = {};
      groups.forEach(g => {
        if (g.length === 1) { pos[g[0]] = items[g[0]].pt; return; }
        const cx = g.reduce((a, i) => a + items[i].pt.x, 0) / g.length;
        const cy = g.reduce((a, i) => a + items[i].pt.y, 0) / g.length;
        const r = 26 + 3 * g.length;
        // 按实际方位排序再环上铺开，保持左右上下关系
        const ang = g.map(i => Math.atan2(items[i].pt.y - cy, items[i].pt.x - cx));
        const order = ang.map((_, k) => k).sort((p, q) => ang[p] - ang[q]);
        const start = ang[order[0]];
        const step = (2 * Math.PI) / g.length;
        order.forEach((k, m) => {
          const a = start + step * m;
          pos[g[k]] = L.point(cx + r * Math.cos(a), cy + r * Math.sin(a));
        });
      });

      const final = items.map((_, idx) => pos[idx]);
      // 散开后的点可能撞到旁边的真实点位，推挤几轮
      const movable = new Set(groups.filter(g => g.length > 1).flat());
      for (let round = 0; round < 12; round++) {
        let moved = false;
        for (let i = 0; i < final.length; i++) {
          if (!movable.has(i)) continue;
          for (let j = 0; j < final.length; j++) {
            if (i === j) continue;
            const dx = final[i].x - final[j].x;
            const dy = final[i].y - final[j].y;
            const d = Math.hypot(dx, dy);
            if (d >= 34) continue;
            const ux = d > 0.01 ? dx / d : Math.cos(i * 2.4);
            const uy = d > 0.01 ? dy / d : Math.sin(i * 2.4);
            final[i] = L.point(final[i].x + ux * (35 - d), final[i].y + uy * (35 - d));
            moved = true;
          }
        }
        if (!moved) break;
      }

      items.forEach((it, idx) => {
        const ll = map.unproject(final[idx], z);
        const icon = L.divIcon({
          className: "",
          html: `<div class="pin" style="--pc:${reg.color}">${it.i + 1}</div>`,
          iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14],
        });
        const ds = visits[it.name] || [];
        L.marker(ll, { icon, title: it.p.label })
          .addTo(markerLayer)
          .bindPopup(`
            <div class="popup-name">${esc(it.p.label)}</div>
            <div class="popup-title">${ds.length ? ds.map(n => `D${n} · ${esc(byN[n].date)}`).join("　") : "路过"}</div>
            ${ds.length ? `<a class="popup-link" href="#/day/${ds[0]}">看 D${ds[0]} →</a>` : ""}
          `);
      });
    }
    drawMarkers();
    map.on("zoomend", drawMarkers);

    const sum = document.getElementById("regionSummary");
    if (sum) {
      const chips = [];
      chips.push(`<span>${segs} 段路</span>`);
      if (km.walk >= 0.1) chips.push(`<span>步行 ${km.walk.toFixed(1)} km</span>`);
      if (km.drive >= 0.1) chips.push(`<span>车 ${Math.round(km.drive)} km</span>`);
      if (km.train >= 1) chips.push(`<span>火车直线 ${Math.round(km.train)} km</span>`);
      if (km.hike >= 0.1) chips.push(`<span>徒步直线 ${km.hike.toFixed(1)} km</span>`);
      sum.innerHTML = chips.join("");
    }
    setTimeout(() => map && map.invalidateSize(), 60);
  }

  /* ---------- 待办 ---------- */
  function todoColumn(title, ico, rows, kind, done) {
    return `
      <section class="todo-card">
        <h2>${ico} ${esc(title)}</h2>
        <p class="cnt">${rows.length} 项</p>
        ${rows.map((r, i) => {
          const id = kind + "-" + i;
          const checked = done[id] ? " checked" : "";
          return `<div class="todo-row${checked}" data-id="${id}" role="checkbox" aria-checked="${!!done[id]}" tabindex="0">
            <span class="box"></span>
            <span class="when">${esc(r.when)}</span>
            <span class="what"><b>${esc(r.what)}</b><span>${esc(r.note || "")}</span></span>
          </div>`;
        }).join("")}
      </section>`;
  }

  function daysGridHTML() {
    const ti = todayInfo();
    return T.provinces.map(p => {
      const list = DAYS.filter(d => d.n >= p.from && d.n <= p.to);
      return `<div class="province-block" style="--pc:${p.color}">
        <div class="province-head">
          <span class="province-dot"></span>
          <h3>${esc(p.name)}</h3>
          <span>${esc(p.range)}</span>
        </div>
        <div class="day-grid">
          ${list.map(d => {
            const today = ti.phase === "during" && ti.n === d.n;
            return `<a class="day-card${today ? " today" : ""}" href="#/day/${d.n}">
            <span class="d"><span>D${d.n} · ${esc(d.date)}</span><em>${today ? "今天" : esc(d.wd)}</em></span>
            <span class="t">${esc(d.emoji)} ${esc(d.title)}</span>
            <span class="s">${esc(d.sub)}</span>
          </a>`;
          }).join("")}
        </div>
      </div>`;
    }).join("");
  }

  function todoHTML() {
    const done = readDone();
    return `
      <section class="page-head wrap">
        <div class="hero-kicker">Before you go</div>
        <h1>出发前必办</h1>
        <p>${T.todo.tickets.length + T.todo.bookings.length + T.todo.checks.length} 件事。点一下可以打勾，记在这台设备的浏览器里。</p>
      </section>

      <div class="wrap">
        <div class="todo-grid">
          ${todoColumn("车票闹钟", "🚄", T.todo.tickets, "ticket", done)}
          ${todoColumn("机票与住宿", "🏨", T.todo.bookings, "book", done)}
          ${todoColumn("现场确认", "⚠️", T.todo.checks, "check", done)}
        </div>

        <div class="todo-foot">
          <span>开售日按 12306 提前 15 天估算，以实际开售为准。</span>
          <span id="todoCount"></span>
        </div>
      </div>`;
  }

  function daysHTML() {
    return `
      <section class="page-head wrap">
        <div class="hero-kicker">Day by day</div>
        <h1>逐日行程</h1>
        <p>34 天，从 12/11 桂林北上车，到 1/13 到家。点任意一天看时间轴和交通。</p>
      </section>
      <section class="days-section wrap">${daysGridHTML()}</section>`;
  }

  function bindTodos() {
    const done = readDone();
    const rows = Array.from(document.querySelectorAll(".todo-row"));
    const count = document.getElementById("todoCount");
    const total = rows.length;

    function refresh() {
      const n = rows.filter(r => r.classList.contains("checked")).length;
      if (count) count.textContent = `已办 ${n} / ${total}`;
    }

    rows.forEach(row => {
      row.addEventListener("click", () => {
        row.classList.toggle("checked");
        const on = row.classList.contains("checked");
        row.setAttribute("aria-checked", on ? "true" : "false");
        if (on) done[row.dataset.id] = 1; else delete done[row.dataset.id];
        writeDone(done);
        refresh();
      });
      row.addEventListener("keydown", (e) => {
        if (e.key === " " || e.key === "Enter") { e.preventDefault(); row.click(); }
      });
    });
    refresh();
  }

  /* ---------- 每日 ---------- */
  function tabsHTML(n) {
    return DAYS.map(d => `<a class="tab${d.n === n ? " on" : ""}" href="#/day/${d.n}" data-n="${d.n}">
      <b>${esc(d.date)}</b><span>${esc(d.title)}</span>
    </a>`).join("");
  }

  function legsHTML(d) {
    if (!d.legs || !d.legs.length) {
      return '<p class="empty">这天没有城际交通，市内怎么走看左边时间轴。</p>';
    }
    return d.legs.map(leg => `
      <article class="leg">
        <div class="leg-head">
          <span class="from">${esc(leg.from)}</span>
          <span class="arrow">→</span>
          <span class="to">${esc(leg.to)}</span>
          <span class="dep">${esc(leg.dep)}</span>
        </div>
        ${leg.options.map((o, i) => `
          <div class="opt${i === 0 ? " recommended" : ""}">
            <div class="opt-top">
              <span class="mode ${o.mode}">${esc(MODE[o.mode].label)}</span>
              ${o.tag ? `<span class="tag">${esc(o.tag)}</span>` : ""}
              <span class="name">${esc(o.name)}</span>
            </div>
            <p>${esc(o.detail)}</p>
            <div class="meta"><span>⏱ ${esc(o.dur)}</span><span>💰 ${esc(o.cost)}</span></div>
          </div>`).join("")}
        ${(leg.notes && leg.notes.length) ? `<ul class="notes">${leg.notes.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      </article>`).join("");
  }

  function dayHTML(d) {
    const p = PROV[d.province];
    const prev = byN[d.n - 1], next = byN[d.n + 1];
    let chipInner;
    if (d.weather) chipInner = `${weatherIcon(d.weather.text)} ${d.weather.hi}° / ${d.weather.lo}° ${esc(d.weather.text)}`;
    else if (d.n === 1) chipInner = "🚂 全天在车上";
    else chipInner = "🌡️ 超出预报期";
    const weather = `<span class="chip weather" id="wxChip">${chipInner}</span>`;
    const dd = readDayDone();

    return `
      <div class="day-tabs"><div class="day-tabs-inner" id="dayTabs">${tabsHTML(d.n)}</div></div>
      <div class="wrap day-page">
        <a class="back" href="#/days">← 回到日程总览</a>

        <header class="day-hero">
          <div class="day-emoji">${esc(d.emoji)}</div>
          <div class="day-hero-main">
            <div class="day-meta">
              <span class="num">DAY ${String(d.n).padStart(2, "0")} / 34</span>
              <span>${esc(d.date)} ${esc(d.wd)}</span>
              <span style="color:${p.color};font-weight:650">${esc(p.name)}</span>
            </div>
            <h1>${esc(d.title)}</h1>
            <p class="day-sub">${esc(d.sub)}</p>
            <div class="chips">
              ${weather}
              <span class="chip">🛏 住 ${esc(d.stay)}</span>
              ${DAY_REGION[d.n] ? `<a class="chip link" href="#/region/${DAY_REGION[d.n]}">🗺 看这一片</a>` : ""}
            </div>
          </div>
        </header>

        <div class="day-cols">
          <section class="panel">
            <h2>当日行程</h2>
            <div class="timeline">
              ${d.items.map(it => `<div class="tl-item k-${esc(it.k)}">
                <div class="tl-time">${esc(it.t)}</div>
                <h4>${esc(it.h)}</h4>
                ${it.p ? `<p>${esc(it.p)}</p>` : ""}
                ${navRow(d.n, it.h)}
              </div>`).join("")}
            </div>
          </section>

          <section class="panel">
            <h2>怎么动</h2>
            ${legsHTML(d)}
            ${d.budget && d.budget.length ? `<div class="budget">${d.budget.map(b => `<div>${esc(b.k)} <b>${esc(b.v)}</b></div>`).join("")}</div>` : ""}
            ${d.todo && d.todo.length ? `<div class="day-todo"><h3>今天要办</h3><ul>${d.todo.map((t, i) => {
              const id = `${d.n}-${i}`;
              return `<li class="dt${dd[id] ? " checked" : ""}" data-id="${id}" role="checkbox" tabindex="0">${esc(t)}</li>`;
            }).join("")}</ul></div>` : ""}
          </section>
        </div>

        <section class="wx-card" id="wxCard" data-n="${d.n}">
          <div class="wx-loading">正在取天气…</div>
        </section>

        <nav class="pager">
          ${prev ? `<a href="#/day/${prev.n}"><span>← D${prev.n} · ${esc(prev.date)}</span>${esc(prev.emoji)} ${esc(prev.title)}</a>` : "<span></span>"}
          ${next ? `<a class="next" href="#/day/${next.n}"><span>D${next.n} · ${esc(next.date)} →</span>${esc(next.emoji)} ${esc(next.title)}</a>` : "<span></span>"}
        </nav>
      </div>`;
  }

  /* ---------- 天气卡 ---------- */
  function fmtUpdated() {
    const t = window.Weather && Weather.updatedAt();
    if (!t) return "";
    const p = v => String(v).padStart(2, "0");
    return `${p(t.getMonth() + 1)}/${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
  }

  function wxCardHTML(n, w) {
    const up = fmtUpdated();
    const elevNote = Math.abs(w.elev - w.apiElev) >= 200
      ? `已按 ${Math.round(w.elev)}m 折算（格点 ${Math.round(w.apiElev)}m）`
      : `格点海拔 ${Math.round(w.apiElev)}m`;
    const tip = Weather.tip(w);
    const mini = [1, 2].map(k => {
      const x = Weather.getFor(w.pid, n + k);
      if (!x) return "";
      const dd = byN[n + k];
      return `<div class="wx-mini"><span>${dd ? esc(dd.date) : ""}</span><b>${x.icon}</b><em>${Math.round(x.tmax)}° / ${Math.round(x.tmin)}°</em></div>`;
    }).join("");
    return `
      <div class="wx-head">
        <div class="wx-icon">${w.icon}</div>
        <div class="wx-now">
          <div class="wx-temp">${Math.round(w.tmax)}°<span> / ${Math.round(w.tmin)}°</span></div>
          <div class="wx-desc">${esc(w.text)} · ${esc(w.place)}</div>
        </div>
        <div class="wx-stats">
          <div><b>${w.prob}%</b><span>降水概率</span></div>
          <div><b>${w.precip}</b><span>mm 降水</span></div>
          <div><b>${Math.round(w.wind)}</b><span>km/h 风</span></div>
          <div><b>${w.sunrise || "—"}</b><span>日出</span></div>
          <div><b>${w.sunset || "—"}</b><span>日落</span></div>
        </div>
      </div>
      ${tip ? `<div class="wx-tip">${esc(tip)}</div>` : ""}
      ${mini ? `<div class="wx-minirow">${mini}</div>` : ""}
      <div class="wx-foot"><span>Open-Meteo${up ? " · " + up + " 更新" : ""} · ${elevNote}</span><button type="button" class="wx-refresh" id="wxRefresh">刷新</button></div>`;
  }

  function wxFallbackHTML(d) {
    if (d.weather) {
      return `<div class="wx-static">${weatherIcon(d.weather.text)} ${d.weather.hi}° / ${d.weather.lo}° ${esc(d.weather.text)}<span>离线快照，截至 12/10；联网后自动更新</span></div>`;
    }
    if (d.n === 1) return `<div class="wx-static">今天全天在车上，到昆明再看。<span>临近时打开这页会自动更新</span></div>`;
    return `<div class="wx-static">${esc(d.date)} 还没进预报期。<span>出发前 2–3 天再打开这页，会自动更新</span></div>`;
  }

  function paintWeather() {
    const card = document.getElementById("wxCard");
    if (!card) return;
    const n = Number(card.dataset.n);
    const d = byN[n];
    const w = window.Weather && Weather.get(n);
    const chip = document.getElementById("wxChip");

    if (w) {
      if (chip) chip.innerHTML = `${w.icon} ${Math.round(w.tmax)}° / ${Math.round(w.tmin)}° ${esc(w.text)}`;
      card.innerHTML = wxCardHTML(n, w);
    } else {
      card.innerHTML = wxFallbackHTML(d) + `<div class="wx-foot"><span>Open-Meteo</span><button type="button" class="wx-refresh" id="wxRefresh">重试</button></div>`;
    }

    const btn = document.getElementById("wxRefresh");
    if (btn) btn.addEventListener("click", () => {
      btn.disabled = true;
      btn.textContent = "刷新中…";
      Weather.ensure(true).then(() => {
        const c = document.getElementById("wxCard");
        if (c && Number(c.dataset.n) === n) paintWeather();
      });
    });
  }

  function bindDayTodos() {
    const done = readDayDone();
    document.querySelectorAll(".day-todo .dt").forEach(li => {
      const toggle = () => {
        li.classList.toggle("checked");
        if (li.classList.contains("checked")) done[li.dataset.id] = 1;
        else delete done[li.dataset.id];
        writeDayDone(done);
      };
      li.addEventListener("click", toggle);
      li.addEventListener("keydown", e => {
        if (e.key === " " || e.key === "Enter") { e.preventDefault(); toggle(); }
      });
    });
  }

  function updateTodayBtn() {
    const btn = document.getElementById("todayBtn");
    if (!btn) return;
    const ti = todayInfo();
    if (ti.phase === "during") {
      btn.hidden = false;
      btn.textContent = `今天 · D${ti.n}`;
      btn.onclick = () => { location.hash = `#/day/${ti.n}`; };
    } else if (ti.phase === "before") {
      btn.hidden = false;
      btn.textContent = ti.days === 1 ? "明天出发" : `距出发 ${ti.days} 天`;
      btn.onclick = () => { location.hash = "#/day/1"; };
    } else {
      btn.hidden = true;
    }
  }

  /* ---------- 路由 ---------- */
  function parse() {
    const h = location.hash.replace(/^#\/?/, "").split("#")[0];
    const parts = h.split("/");
    if (parts[0] === "day" && parts[1]) return { view: "day", n: parseInt(parts[1], 10) };
    if (parts[0] === "todo") return { view: "todo" };
    if (parts[0] === "days") return { view: "days" };
    if (parts[0] === "region" && parts[1]) return { view: "region", id: parts[1] };
    return { view: "home" };
  }

  function render() {
    const r = parse();
    if (map) { map.remove(); map = null; }
    updateTodayBtn();

    if (r.view === "day" && byN[r.n]) {
      const d = byN[r.n];
      renderNav("days");
      document.title = `D${d.n} ${d.date} · ${d.title} · ${T.title}`;
      view.innerHTML = dayHTML(d);
      const active = document.querySelector("#dayTabs .tab.on");
      if (active) active.scrollIntoView({ block: "nearest", inline: "center" });
      const strip = document.getElementById("dayTabs");
      if (strip) {
        strip.addEventListener("wheel", (e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            strip.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }, { passive: false });
      }
      bindDayTodos();
      if (window.Weather) {
        const p = Weather.ensure();
        paintWeather();
        p.then(() => {
          const c = document.getElementById("wxCard");
          if (c && Number(c.dataset.n) === d.n) paintWeather();
        });
      } else {
        paintWeather();
      }
      window.scrollTo(0, 0);
    } else if (r.view === "region") {
      const reg = (window.REGIONS || []).find(x => x.id === r.id);
      if (!reg) { location.hash = "#/"; return; }
      renderNav("home");
      document.title = `${reg.name} · ${T.title}`;
      view.innerHTML = regionHTML(reg);
      requestAnimationFrame(() => { initRegionMap(reg); window.scrollTo(0, 0); });
    } else if (r.view === "days") {
      renderNav("days");
      document.title = `逐日行程 · ${T.title}`;
      view.innerHTML = daysHTML();
      window.scrollTo(0, 0);
    } else if (r.view === "todo") {
      renderNav("todo");
      document.title = `出发前必办 · ${T.title}`;
      view.innerHTML = todoHTML();
      bindTodos();
      window.scrollTo(0, 0);
    } else {
      renderNav("home");
      document.title = `${T.title} · ${T.dates}`;
      view.innerHTML = homeHTML();
      requestAnimationFrame(() => { initMap(); window.scrollTo(0, 0); });
    }
  }

  document.getElementById("dayJump").addEventListener("change", (e) => {
    if (e.target.value) location.hash = e.target.value;
  });

  window.addEventListener("hashchange", render);
  window.addEventListener("resize", () => {
    const a = document.querySelector("#dayTabs .tab.on");
    if (a) a.scrollIntoView({ inline: "center", block: "nearest" });
  });
  renderDayJump();
  if (window.Weather) Weather.ensure();
  render();
})();
