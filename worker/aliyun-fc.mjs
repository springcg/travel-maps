/* 高德短链解析：阿里云函数计算 FC 3.0（Node.js 18/20）。
   函数入口：index.handler
   HTTP 触发器：无需认证，请求方法 ANY（或 GET）
   建议配置：内存 512MB、超时 10s、实例上限 1、单实例并发度 1 */

const ALLOWED = new Set([
  'surl.amap.com',
  'wb.amap.com',
  'uri.amap.com',
  'www.amap.com',
  'm.amap.com',
  'ditu.amap.com',
]);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const CACHE = new Map();
const CACHE_TTL = 60 * 60 * 1000;
const CACHE_MAX = 200;

const RATE = new Map();
const RATE_WINDOW = 60 * 1000;
const RATE_LIMIT = 60;

function json(data, status = 200) {
  return {
    statusCode: status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 ? 'public, max-age=3600' : 'no-store',
      ...CORS,
    },
    body: JSON.stringify(data),
    isBase64Encoded: false,
  };
}

function coords(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
  return { lat: la, lng: ln };
}

function parse(input) {
  let url;
  try { url = new URL(input, 'https://www.amap.com'); } catch (e) { return null; }

  // wb.amap.com/?p=poiid,纬度,经度,店名,地址
  const p = url.searchParams.get('p');
  if (p) {
    const parts = p.split(',');
    let lat = parts[1];
    let lng = parts[2];
    if (Math.abs(Number(lat)) > 90 || (Number(lat) > 54 && Number(lng) < 54)) {
      [lat, lng] = [lng, lat];
    }
    const c = coords(lat, lng);
    if (c) {
      return {
        poiId: parts[0] || '',
        ...c,
        name: parts[3] || '',
        address: parts.slice(4).join(',') || '',
      };
    }
  }

  // uri.amap.com/marker?position=经度,纬度
  const pos = url.searchParams.get('position')
    || url.searchParams.get('location')
    || url.searchParams.get('center');
  if (pos) {
    const [lng, lat] = pos.split(',').map(Number);
    const c = coords(lat, lng);
    if (c) {
      return {
        poiId: url.searchParams.get('poiid') || '',
        ...c,
        name: url.searchParams.get('name') || '',
        address: url.searchParams.get('address') || '',
      };
    }
  }

  // m.amap.com/...?lat=..&lng=..
  const lat = url.searchParams.get('lat') || url.searchParams.get('latitude');
  const lng = url.searchParams.get('lng') || url.searchParams.get('lon') || url.searchParams.get('longitude');
  if (lat && lng) {
    const c = coords(lat, lng);
    if (c) {
      return {
        poiId: url.searchParams.get('poiid') || '',
        ...c,
        name: url.searchParams.get('name') || url.searchParams.get('poiname') || '',
        address: url.searchParams.get('address') || '',
      };
    }
  }

  return null;
}

async function resolve(target) {
  const now = Date.now();
  const cached = CACHE.get(target);
  if (cached && cached.expire > now) return cached.data;

  const direct = parse(target);
  if (direct) return direct;

  let current = target;
  for (let i = 0; i < 5; i += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
            + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
      });
    } finally {
      clearTimeout(timer);
    }
    const location = res.headers.get('location');
    if (!location) return null;
    current = new URL(location, current).href;
    const parsed = parse(current);
    if (parsed) {
      if (CACHE.size >= CACHE_MAX) CACHE.clear();
      CACHE.set(target, { data: parsed, expire: now + CACHE_TTL });
      return parsed;
    }
  }
  return null;
}

function readEvent(event) {
  if (!event) return {};
  if (typeof event === 'string') return JSON.parse(event);
  if (Buffer.isBuffer(event)) return JSON.parse(event.toString('utf8'));
  if (typeof event === 'object') return event;
  return JSON.parse(String(event));
}

function rateAllowed(ip) {
  const now = Date.now();
  const rec = RATE.get(ip);
  if (!rec || now > rec.reset) {
    RATE.set(ip, { count: 1, reset: now + RATE_WINDOW });
    if (RATE.size > 2000) {
      for (const [key, value] of RATE) {
        if (now > value.reset) RATE.delete(key);
      }
    }
    return true;
  }
  rec.count += 1;
  return rec.count <= RATE_LIMIT;
}

export const handler = async (event) => {
  let req;
  try {
    req = readEvent(event);
  } catch (e) {
    return json({ ok: false, error: 'bad event' }, 400);
  }

  const http = (req.requestContext && req.requestContext.http) || {};
  const method = String(http.method || '').toUpperCase();
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: CORS, body: '', isBase64Encoded: false };
  }
  if (method && method !== 'GET') {
    return json({ ok: false, error: 'method not allowed' }, 405);
  }

  const headers = req.headers || {};
  const ip = http.sourceIp
    || headers['x-forwarded-for']
    || headers['X-Forwarded-For']
    || 'unknown';
  if (!rateAllowed(String(ip))) {
    return json({ ok: false, error: 'too many requests' }, 429);
  }

  const query = req.queryParameters || {};
  let target = String(query.url || '');
  if (!/^https?:\/\//i.test(target)) {
    try { target = decodeURIComponent(target); } catch (e) { /* 保持原值 */ }
  }
  if (!target) return json({ ok: false, error: 'missing url' }, 400);

  let host;
  try { host = new URL(target).hostname; } catch (e) {
    return json({ ok: false, error: 'bad url' }, 400);
  }
  if (!ALLOWED.has(host)) {
    return json({ ok: false, error: 'host not allowed' }, 400);
  }

  try {
    const data = await resolve(target);
    if (!data) return json({ ok: false, error: 'no coordinates in link' }, 422);
    return json({ ok: true, ...data });
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) }, 502);
  }
};
