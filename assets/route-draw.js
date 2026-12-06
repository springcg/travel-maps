/* 路线连线：折线 + 方向箭头。攻略地图页和路线页共用。 */
(function (global) {
  'use strict';

  function safeColor(value) {
    return /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#1f6f6b';
  }

  function drawLine(map, entries, color) {
    if (!map) return null;
    const points = (Array.isArray(entries) ? entries : [])
      .filter((entry) => entry && Number.isFinite(entry.lat) && Number.isFinite(entry.lng));
    if (points.length < 2) return null;
    const stroke = safeColor(color);

    const group = L.layerGroup().addTo(map);
    L.polyline(points.map((entry) => [entry.lat, entry.lng]), {
      color: stroke, weight: 3, opacity: 0.9, lineCap: 'round', lineJoin: 'round',
    }).addTo(group);

    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      if (a.lat === b.lat && a.lng === b.lng) continue;
      const pa = map.latLngToContainerPoint([a.lat, a.lng]);
      const pb = map.latLngToContainerPoint([b.lat, b.lng]);
      const mid = map.containerPointToLatLng([(pa.x + pb.x) / 2, (pa.y + pb.y) / 2]);
      const angle = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
      const icon = L.divIcon({
        className: 'route-arrow-wrap',
        html: `<svg class="route-arrow" viewBox="0 0 12 12" style="transform:rotate(${angle}deg)"><path d="M2 1.5 L10.5 6 L2 10.5 Z" fill="${stroke}"/></svg>`,
        iconSize: [14, 14], iconAnchor: [7, 7],
      });
      L.marker(mid, { icon, interactive: false, keyboard: false }).addTo(group);
    }
    return group;
  }

  /* 重画时先移除上一层的连线，复用同一条图层引用。 */
  function redraw(map, current, entries, color) {
    if (!map) return null;
    if (current) map.removeLayer(current);
    return drawLine(map, entries, color);
  }

  global.TravelRouteDraw = { drawLine, redraw, safeColor };
})(window);
