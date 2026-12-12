/* 实时天气：Open-Meteo 一次请求取全部点位，缓存 3 小时，失败回落静态数据 */
window.Weather = (function () {
  "use strict";

  const POINTS = {
    guilin:    { lat: 25.32902, lng: 110.30173, elev: 150,  name: "桂林" },
    kunming:   { lat: 25.01526, lng: 102.72228, elev: 1892, name: "昆明" },
    jinghong:  { lat: 21.98369, lng: 100.77337, elev: 560,  name: "景洪" },
    dali:      { lat: 25.694836, lng: 100.164,  elev: 1976, name: "大理" },
    lijiang:   { lat: 26.870507, lng: 100.235517, elev: 2418, name: "丽江" },
    tiger:     { lat: 27.236626, lng: 100.135515, elev: 2300, name: "虎跳峡高路" },
    shangrila: { lat: 27.810532, lng: 99.708514, elev: 3280, name: "香格里拉" },
    feilai:    { lat: 28.437962, lng: 98.87664, elev: 3400, name: "飞来寺" },
    yubeng:    { lat: 28.39341, lng: 98.793,    elev: 3150, name: "上雨崩" },
    binghu:    { lat: 28.40544, lng: 98.74649,  elev: 4066, name: "冰湖" },
    chongqing: { lat: 29.55725, lng: 106.57533, elev: 250,  name: "重庆" },
    chengdu:   { lat: 30.66387, lng: 104.05331, elev: 500,  name: "成都" },
    leshan:    { lat: 29.5441,  lng: 103.77139, elev: 400,  name: "乐山" },
    emei:      { lat: 29.5764,  lng: 103.46648, elev: 550,  name: "峨眉山市区" },
    jinding:   { lat: 29.52007, lng: 103.33729, elev: 3079, name: "峨眉山金顶" },
    enshi:     { lat: 30.34883, lng: 109.48471, elev: 450,  name: "恩施" },
    wuhan:     { lat: 30.54465, lng: 114.30247, elev: 30,   name: "武汉" },
  };

  const DAY_POINT = {
    1: "guilin", 2: "jinghong", 3: "jinghong", 4: "jinghong", 5: "jinghong", 6: "jinghong",
    7: "dali", 8: "dali", 9: "lijiang", 10: "tiger", 11: "tiger",
    12: "shangrila", 13: "feilai", 14: "feilai", 15: "yubeng", 16: "binghu",
    17: "yubeng", 18: "yubeng", 19: "chongqing", 20: "chongqing", 21: "chongqing",
    22: "chengdu", 23: "chengdu", 24: "leshan", 25: "jinding", 26: "emei",
    27: "chengdu", 28: "chengdu", 29: "enshi", 30: "enshi", 31: "enshi",
    32: "wuhan", 33: "wuhan",
  };

  const WMO = {
    0: ["晴", "☀️"], 1: ["晴间多云", "🌤️"], 2: ["多云", "⛅"], 3: ["阴", "☁️"],
    45: ["雾", "🌫️"], 48: ["雾凇", "🌫️"],
    51: ["毛毛雨", "🌦️"], 53: ["毛毛雨", "🌦️"], 55: ["毛毛雨", "🌦️"],
    56: ["冻雨", "🌧️"], 57: ["冻雨", "🌧️"],
    61: ["小雨", "🌦️"], 63: ["中雨", "🌧️"], 65: ["大雨", "🌧️"],
    66: ["冻雨", "🌧️"], 67: ["冻雨", "🌧️"],
    71: ["小雪", "🌨️"], 73: ["中雪", "🌨️"], 75: ["大雪", "❄️"], 77: ["米雪", "🌨️"],
    80: ["阵雨", "🌦️"], 81: ["阵雨", "🌧️"], 82: ["强阵雨", "⛈️"],
    85: ["阵雪", "🌨️"], 86: ["强阵雪", "❄️"],
    95: ["雷阵雨", "⛈️"], 96: ["雷暴冰雹", "⛈️"], 99: ["雷暴冰雹", "⛈️"],
  };

  const START = new Date(2026, 11, 11);
  const KEY = "itinerary.wx.v1";
  const TTL = 3 * 3600 * 1000;

  let data = null;
  let updated = null;
  let pending = null;

  function pad(n) { return String(n).padStart(2, "0"); }
  function iso(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function dayDate(n) {
    const d = new Date(START);
    d.setDate(d.getDate() + n - 1);
    return iso(d);
  }

  function readCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || "null");
      if (raw && raw.ts && raw.data && Date.now() - raw.ts < TTL) {
        data = raw.data;
        updated = new Date(raw.ts);
      }
    } catch (e) { /* 存储不可用时忽略 */ }
  }

  function writeCache() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ts: Date.now(), data }));
    } catch (e) { /* 忽略配额错误 */ }
  }

  function normalize(res, p) {
    const out = { days: {}, apiElev: res.elevation, elev: p.elev, adj: 0 };
    const d = res && res.daily;
    if (!d || !d.time) return out;
    out.adj = (p.elev - res.elevation) * -0.0065;
    for (let i = 0; i < d.time.length; i++) {
      out.days[d.time[i]] = {
        tmax: d.temperature_2m_max[i] + out.adj,
        tmin: d.temperature_2m_min[i] + out.adj,
        precip: d.precipitation_sum[i],
        prob: d.precipitation_probability_max[i],
        code: d.weather_code[i],
        wind: d.wind_speed_10m_max[i],
        sunrise: (d.sunrise[i] || "").slice(11, 16),
        sunset: (d.sunset[i] || "").slice(11, 16),
      };
    }
    return out;
  }

  function fetchAll() {
    const ids = Object.keys(POINTS);
    const lat = ids.map(id => POINTS[id].lat).join(",");
    const lng = ids.map(id => POINTS[id].lng).join(",");
    const url = "https://api.open-meteo.com/v1/forecast"
      + `?latitude=${lat}&longitude=${lng}`
      + "&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weather_code,wind_speed_10m_max,sunrise,sunset"
      + "&timezone=Asia%2FShanghai&forecast_days=16";

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);

    return fetch(url, { signal: ctrl.signal })
      .then(r => r.json())
      .then(json => {
        const arr = Array.isArray(json) ? json : [json];
        const next = {};
        ids.forEach((id, i) => { next[id] = normalize(arr[i], POINTS[id]); });
        data = next;
        updated = new Date();
        writeCache();
        return data;
      })
      .finally(() => clearTimeout(timer));
  }

  function ensure(force) {
    readCache();
    if (!force && data) return Promise.resolve(data);
    if (pending) return pending;
    pending = fetchAll()
      .catch(() => null)
      .finally(() => { pending = null; });
    return pending;
  }

  function getFor(pid, dayN) {
    if (!data || !pid || !data[pid]) return null;
    const rec = data[pid].days[dayDate(dayN)];
    if (!rec) return null;
    const [text, icon] = WMO[rec.code] || ["—", "🌡️"];
    return Object.assign({}, rec, {
      text, icon, pid,
      place: POINTS[pid].name,
      elev: data[pid].elev,
      apiElev: data[pid].apiElev,
      adj: data[pid].adj,
    });
  }

  function get(dayN) {
    return getFor(DAY_POINT[dayN], dayN);
  }

  function updatedAt() { return updated; }

  function tip(w) {
    if (!w) return "";
    const out = [];
    if (w.precip >= 5 || w.prob >= 60) out.push("有雨，带雨具");
    else if (w.precip > 0.5) out.push("可能有零星降水");
    if ((w.code >= 71 && w.code <= 77) || w.code === 85 || w.code === 86) out.push("有雪，路面可能结冰");
    if (w.tmin <= -10) out.push("夜里 -10℃ 以下，保暖要够");
    else if (w.tmin <= -3) out.push("夜里到零下，羽绒别省");
    if (w.tmax >= 25) out.push("白天热，短袖加防晒");
    if (w.wind >= 40) out.push("风大");
    return out.slice(0, 2).join("；");
  }

  return { ensure, get, getFor, updatedAt, tip, dayDate, POINTS };
})();
