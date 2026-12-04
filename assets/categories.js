/* 地点分类：顺序、slug、图标、地图标记 HTML。单一来源。 */
(function (global) {
  'use strict';

  const { esc } = global.TravelCore;

  const CAT_ORDER = ['美食', '景点', '住宿', '购物', '玩乐', '交通', '其他'];
  const CAT_SLUG = {
    美食: 'food', 景点: 'sight', 住宿: 'stay', 购物: 'shop', 玩乐: 'play', 交通: 'transit', 其他: 'other',
  };
  const CAT_ICON = {
    美食: 'maki:restaurant', 景点: 'maki:attraction', 住宿: 'maki:lodging', 购物: 'maki:shop',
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

  function pinHtml(place) {
    const ic = iconBody(place.icon || CAT_ICON[place.category || '其他']);
    const slug = place.cat || catSlug(place.category);
    const num = place.num !== null && place.num !== undefined && place.num !== ''
      ? `<b class="pin-num">${esc(place.num)}</b>` : '';
    return `<span class="pin pin-${slug}">`
      + `<svg class="pin-glyph" viewBox="${ic.v}" aria-hidden="true">${ic.b}</svg>${num}</span>`;
  }

  global.TravelCategories = {
    CAT_ORDER, CAT_SLUG, CAT_ICON, catSlug, iconBody, legendIcon, pinHtml,
  };
})(window);
