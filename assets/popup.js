/* 地点弹窗：所有地点页与收藏页共用。 */
(function (global) {
  'use strict';

  const { esc } = global.TravelCore;

  function place(place, opts) {
    const o = opts || {};
    const cols = o.lib ? o.lib.collectionsOf(place.placeId) : [];
    const real = o.lib ? o.lib.realCollectionsOf(place.placeId) : [];
    const shownCols = real.length ? real : cols;
    const amap = global.TravelData.amapUrl(place);
    const meta = [place.category || '其他', place.subtype, (place.sources || [])[0]?.title]
      .filter(Boolean).map(esc).join(' · ');
    const manual = place.manual ? '<span class="manual-tag">手动添加</span>' : '';
    return `<div class="all-pop" data-pid="${esc(place.placeId || '')}">
      <h3>${esc(place.name)}</h3>
      <div class="pop-meta">${meta}${manual}</div>
      ${place.address ? `<p class="pop-addr">${esc(place.address)}</p>` : ''}
      ${place.note ? `<p class="pop-note">${esc(place.note)}</p>` : ''}
      <div class="pop-cols">${shownCols.length ? global.TravelCollectionsUI.chips(shownCols) : '<span class="pop-none">还没收藏</span>'}</div>
      <div class="pop-actions">
        <button class="primary-btn" type="button" data-act="${esc(o.action || 'members')}">${esc(o.actionLabel || '收藏夹')}</button>
        ${amap ? `<a class="tool-btn" href="${esc(amap)}" target="_blank" rel="noopener">高德打开</a>` : ''}
      </div>
    </div>`;
  }

  global.TravelPopup = { place };
})(window);
