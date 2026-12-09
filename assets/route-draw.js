/* 路线连线：折线 + 方向箭头 + 交通标签。攻略地图页和路线页共用。 */
(function (global) {
  'use strict';

  const MODE_COLORS = {
    walk: '#2f7d5c',
    ebike: '#2f6fb3',
    bike: '#7a5aa6',
    taxi: '#b23a2f',
  };

  function safeColor(value) {
    return /^#[0-9a-f]{6}$/i.test(value || '') ? value : '#1f6f6b';
  }

  function modeColor(leg, fallback) {
    return MODE_COLORS[(leg && leg.mode) || ''] || safeColor(fallback);
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function validPoints(points) {
    return (Array.isArray(points) ? points : []).filter(
      (point) => Array.isArray(point)
        && point.length >= 2
        && Number.isFinite(Number(point[0]))
        && Number.isFinite(Number(point[1]))
    ).map((point) => [Number(point[0]), Number(point[1])]);
  }

  function pointAtFraction(points, fraction) {
    if (points.length < 2) return points[0] || null;
    const lengths = [];
    let total = 0;
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      lengths.push(length);
      total += length;
    }
    if (!total) return points[0];
    let target = total * fraction;
    for (let i = 0; i < lengths.length; i += 1) {
      if (target <= lengths[i]) {
        const ratio = lengths[i] ? target / lengths[i] : 0;
        return [
          points[i][0] + (points[i + 1][0] - points[i][0]) * ratio,
          points[i][1] + (points[i + 1][1] - points[i][1]) * ratio,
        ];
      }
      target -= lengths[i];
    }
    return points[points.length - 1];
  }

  function arrowIcon(map, points, fraction, color) {
    const mid = pointAtFraction(points, fraction);
    if (!mid) return null;
    const before = pointAtFraction(points, Math.max(0, fraction - 0.02));
    const after = pointAtFraction(points, Math.min(1, fraction + 0.02));
    if (!before || !after) return null;
    const pa = map.latLngToContainerPoint(before);
    const pb = map.latLngToContainerPoint(after);
    const angle = Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180 / Math.PI;
    return L.marker(mid, {
      icon: L.divIcon({
        className: 'route-arrow-wrap',
        html: `<svg class="route-arrow" viewBox="0 0 12 12" style="transform:rotate(${angle}deg)"><path d="M2 1.5 L10.5 6 L2 10.5 Z" fill="${color}"/></svg>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      }),
      interactive: false,
      keyboard: false,
    });
  }

  function labelMarker(map, leg, midpoint, color, dashed, placed) {
    const text = String(leg.label || '').trim();
    if (!text) return null;
    const zoom = map.getZoom();
    const distance = Number(leg.distance || 0);
    if (zoom < 15 && distance < 50) return null;
    const show = zoom >= 12 || distance >= 1000;
    if (!show) return null;
    const center = map.latLngToContainerPoint(midpoint);
    const width = text.length * 10.5 + 24;
    const rect = {
      left: center.x - width / 2,
      right: center.x + width / 2,
      top: center.y - 10,
      bottom: center.y + 10,
    };
    if (placed && placed.some((other) => !(
      rect.right < other.left - 4 || rect.left > other.right + 4
      || rect.bottom < other.top - 3 || rect.top > other.bottom + 3
    ))) return null;
    if (placed) placed.push(rect);
    return L.marker(midpoint, {
      icon: L.divIcon({
        className: 'route-leg-label-wrap',
        html: `<span class="route-leg-label${dashed ? ' alt' : ''}" style="--route-color:${color}">${escapeHtml(dashed ? '备选 · ' + text : text)}</span>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      }),
      interactive: false,
      keyboard: false,
    });
  }

  function drawLeg(map, group, leg, color, dashed) {
    const points = validPoints(leg && leg.polyline);
    if (points.length < 2) return null;
    const stroke = modeColor(leg, color);
    L.polyline(points, {
      color: stroke,
      weight: dashed ? 2.5 : 4,
      opacity: dashed ? 0.65 : 0.9,
      dashArray: dashed ? '6 7' : null,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(group);
    const arrow = arrowIcon(map, points, 0.85, stroke);
    if (arrow) arrow.addTo(group);
    return { leg, points, stroke, dashed };
  }

  function drawLegs(map, route, color) {
    const group = L.layerGroup().addTo(map);
    const main = (route && route.legs || []).map((leg) => drawLeg(map, group, leg, color, false)).filter(Boolean);
    const alts = (route && route.alternatives || []).map((leg) => drawLeg(map, group, leg, color, true)).filter(Boolean);
    const placed = [];
    const byDistance = (a, b) => Number(b.leg.distance || 0) - Number(a.leg.distance || 0);
    [...main].sort(byDistance).forEach((item) => {
      const label = labelMarker(map, item.leg, pointAtFraction(item.points, 0.5), item.stroke, false, placed);
      if (label) label.addTo(group);
    });
    [...alts].sort(byDistance).forEach((item) => {
      const label = labelMarker(map, item.leg, pointAtFraction(item.points, 0.5), item.stroke, true, placed);
      if (label) label.addTo(group);
    });
    return group;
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
  function redraw(map, current, entries, color, route) {
    if (!map) return null;
    if (current) map.removeLayer(current);
    if (route && Array.isArray(route.legs) && route.legs.length) {
      return drawLegs(map, route, color);
    }
    return drawLine(map, entries, color);
  }

  global.TravelRouteDraw = { drawLine, drawLegs, redraw, safeColor, modeColor, MODE_COLORS };
})(window);
