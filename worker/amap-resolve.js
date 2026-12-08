/* 高德短链解析：读取 302 的 Location，返回店名、地址和经纬度。
   部署：Cloudflare Dashboard → Workers & Pages → Create Worker → 粘贴本文件 → Deploy。*/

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

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': status === 200 ? 'public, max-age=86400' : 'no-store',
      ...CORS,
    },
  });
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
    // 兼容个别链接把经纬度写反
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
  const direct = parse(target);
  if (direct) return direct;

  let current = target;
  for (let i = 0; i < 5; i += 1) {
    const res = await fetch(current, {
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
          + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    });
    const location = res.headers.get('location');
    if (!location) return null;
    current = new URL(location, current).href;
    const parsed = parse(current);
    if (parsed) return parsed;
  }
  return null;
}

export default {
  async fetch(request) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS });
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === '/') {
      return json({ ok: true, hint: 'GET /resolve?url=<高德分享链接>' });
    }
    if (reqUrl.pathname !== '/resolve') {
      return json({ ok: false, error: 'not found' }, 404);
    }

    const target = reqUrl.searchParams.get('url');
    if (!target) return json({ ok: false, error: 'missing url' }, 400);

    let host;
    try { host = new URL(target).hostname; } catch (e) {
      return json({ ok: false, error: 'bad url' }, 400);
    }
    if (!ALLOWED.has(host)) {
      return json({ ok: false, error: 'host not allowed' }, 400);
    }

    const cache = caches.default;
    const cacheKey = new Request(`https://resolve.cache/${encodeURIComponent(target)}`);
    try {
      const hit = await cache.match(cacheKey);
      if (hit) return hit;
    } catch (e) { /* 缓存不可用时直接请求 */ }

    try {
      const data = await resolve(target);
      if (!data) return json({ ok: false, error: 'no coordinates in link' }, 422);
      const response = json({ ok: true, ...data });
      try { await cache.put(cacheKey, response.clone()); } catch (e) { /* 忽略缓存失败 */ }
      return response;
    } catch (err) {
      return json({ ok: false, error: String((err && err.message) || err) }, 502);
    }
  },
};
