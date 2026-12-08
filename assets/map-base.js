/* Leaflet 底图初始化：高德瓦片 + 统一手势 + 可选 OSM/比例尺/定位。 */
(function (global) {
  'use strict';

  const AMAP_URL = 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
  // 标准瓦片只到 18 级；19 级要换 wprd 的 style=7 才有图，否则是空白占位图
  const AMAP_DEEP_URL = 'https://wprd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x={x}&y={y}&z={z}';

  function createAmapLayer(options) {
    const AmapTiles = L.TileLayer.extend({
      getTileUrl(coords) {
        const z = this._getZoomForUrl();
        const tpl = z >= 19 ? AMAP_DEEP_URL : AMAP_URL;
        const s = ((coords.x + coords.y) % 4) + 1;
        return tpl
          .replace('{s}', String(s))
          .replace('{x}', String(coords.x))
          .replace('{y}', String(coords.y))
          .replace('{z}', String(z));
      },
    });
    return new AmapTiles(AMAP_URL, options);
  }

  /* 缩得很小时，站点图标跟着缩小，再小就只留彩色圆点，避免密集处挤成一团。
     手机上屏幕小、路线页初始缩放通常在 11–12 级，阈值要更早。 */
  function setupPinScale(map, el) {
    const container = typeof el === 'string' ? document.getElementById(el) : el;
    if (!container) return;
    const narrow = window.matchMedia('(max-width: 840px)');
    const update = () => {
      const z = map.getZoom();
      const scale = Math.min(1, Math.max(0.45, 0.5 + (z - 4) * 0.1));
      container.style.setProperty('--pin-scale', String(scale));
      container.classList.toggle('pin-dots', z <= (narrow.matches ? 12 : 5));
    };
    map.on('zoom', update);
    map.on('zoomend', update);
    narrow.addEventListener('change', update);
    update();
  }

  function create(el, opts) {
    const o = opts || {};
    if (typeof L === 'undefined') return null;

    const map = L.map(el, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: false,
      touchZoom: false,
      zoomSnap: 0.1,
    });

    const gaode = createAmapLayer({
      subdomains: ['1', '2', '3', '4'],
      maxZoom: 19,
      detectRetina: true,
      attribution: '© 高德地图',
    }).addTo(map);

    if (o.osm) {
      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap contributors',
      });
      L.control.layers({ '高德地图': gaode, 'OpenStreetMap': osm }).addTo(map);
    }
    if (o.scale) L.control.scale({ imperial: false }).addTo(map);

    map.setView(o.center || [35, 105], o.zoom || 4);
    setupPinScale(map, el);

    if (global.TravelMapGestures) global.TravelMapGestures.attach(map);
    const geo = (o.geolocate !== false && global.TravelGeo)
      ? global.TravelGeo.attach(map, o.geoOptions || {}) : null;

    return { map, geo, baseLayer: gaode };
  }

  global.TravelMapBase = { create, AMAP_URL };
})(window);
