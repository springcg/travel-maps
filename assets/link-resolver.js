/* 高德分享链接解析：长链接和坐标在本地解析，短链走 Cloudflare Worker。 */
(function (global) {
  'use strict';

  const DEFAULT_ENDPOINT = 'https://amap-resolve-rrltaoigzv.cn-hangzhou.fcapp.run/'; // 阿里云 FC 公网地址
  const ENDPOINT = String(global.TRAVEL_RESOLVE_ENDPOINT || DEFAULT_ENDPOINT).trim();

  function extractUrl(text) {
    const match = String(text || '').match(/https?:\/\/[^\s]+/);
    if (!match) return '';
    let url = match[0];
    const short = /^https?:\/\/surl\.amap\.com\//i.test(url);
    if (short) url = url.replace(/[^\x21-\x7E]+$/g, '');
    url = url.replace(/["'<>，,。；;、]+$/g, '');
    if (short) url = url.replace(/[）)]+$/g, '');
    return url;
  }

  function coords(lat, lng) {
    const la = Number(lat);
    const ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
    if (Math.abs(la) > 90 || Math.abs(ln) > 180) return null;
    return { lat: la, lng: ln };
  }

  function parseUrl(input) {
    let url;
    try { url = new URL(input, 'https://www.amap.com'); } catch (e) { return null; }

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

  function parseText(text) {
    const url = extractUrl(text);
    if (url) {
      const parsed = parseUrl(url);
      if (parsed) return { ...parsed, url };
    }
    const pair = String(text || '').match(/(-?\d{2,3}\.\d{2,})\s*[,，]\s*(-?\d{1,2}\.\d{2,})/);
    if (pair) {
      const c = coords(pair[2], pair[1]);
      if (c) return { ...c, poiId: '', name: '', address: '' };
    }
    return null;
  }

  function isShortLink(text) {
    const url = extractUrl(text);
    return !!url && /^https?:\/\/surl\.amap\.com\//i.test(url);
  }

  async function resolve(text, options) {
    const local = parseText(text);
    if (local) return local;

    const url = extractUrl(text);
    if (!url) throw new Error('没有找到链接');
    if (!isShortLink(url)) throw new Error('没有从链接里识别到坐标');
    if (!ENDPOINT) throw new Error('短链解析服务未配置');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res;
    try {
      res = await fetch(`${ENDPOINT}?url=${encodeURIComponent(url)}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (e) {
      throw new Error(e && e.name === 'AbortError' ? '解析服务超时' : '短链解析服务连接失败');
    } finally {
      clearTimeout(timer);
    }

    let data;
    try { data = await res.json(); } catch (e) {
      throw new Error(`解析服务返回异常（${res.status}）`);
    }
    if (!data || !data.ok) {
      throw new Error((data && data.error) || `解析失败（${res.status}）`);
    }
    return data;
  }

  global.TravelLinkResolver = {
    endpoint: ENDPOINT,
    extractUrl,
    parseUrl,
    parseText,
    isShortLink,
    resolve,
  };
})(window);
