/* 地点分类：顺序、slug、图标、地图标记 HTML。单一来源。 */
(function (global) {
  'use strict';

  const { esc } = global.TravelCore;

  const CAT_ORDER = ['徒步', '自然风光', '人文', '摄影', '美食', '景点', '住宿', '购物', '玩乐', '交通', '其他'];
  const CAT_SLUG = {
    徒步: 'hike', 自然风光: 'view', 人文: 'cult', 摄影: 'photo',
    美食: 'food', 景点: 'sight', 住宿: 'stay', 购物: 'shop', 玩乐: 'play', 交通: 'transit', 其他: 'other',
  };
  const CAT_ICON = {
    徒步: 'iconpark:mountain', 自然风光: 'iconpark:outdoor', 人文: 'iconpark:city-gate', 摄影: 'iconpark:camera',
    美食: 'maki:restaurant', 景点: 'iconpark:outdoor', 住宿: 'maki:lodging', 购物: 'maki:shop',
    玩乐: 'maki:amusement-park', 交通: 'maki:rail', 其他: 'maki:marker',
  };

  function catSlug(cat) { return CAT_SLUG[cat] || 'other'; }

  function iconBody(name) {
    const icons = global.TRAVEL_ICONS || {};
    return icons[name] || icons['maki:marker'] || { v: '0 0 15 15', b: '' };
  }

  function legendIcon(name, slug) {
    const ic = iconBody(name);
    return `<i class="legend-icon legend-${slug}" style="background:var(--${slug})">`
      + `<svg viewBox="${ic.v}" aria-hidden="true">${ic.b}</svg></i>`;
  }

  function pinHtml(place, opts) {
    const o = opts || {};
    const ic = iconBody(place.icon || CAT_ICON[place.category || '其他']);
    const slug = place.cat || catSlug(place.category);
    const light = o.light ? ' pin-light' : '';
    const guide = o.number ? `<b class="pin-no">${o.number}</b>` : '';
    const color = /^#[0-9a-f]{6}$/i.test(String(o.routeColor || '')) ? o.routeColor : '#1f6f6b';
    const route = o.routeNumber
      ? `<b class="pin-route-no" style="background:${color}">${o.routeNumber}</b>`
      : '';
    return `<span class="pin pin-${slug}${light}">`
      + `<svg class="pin-glyph" viewBox="${ic.v}" aria-hidden="true">${ic.b}</svg>${guide}${route}</span>`;
  }

  global.TravelCategories = {
    CAT_ORDER, CAT_SLUG, CAT_ICON, catSlug, iconBody, legendIcon, pinHtml,
  };
})(window);
