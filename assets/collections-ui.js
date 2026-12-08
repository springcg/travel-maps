/* 收藏夹 UI：勾选列表、收藏标签、☆/★ 标记、单地点收藏弹窗。 */
(function (global) {
  'use strict';

  const { esc } = global.TravelCore;
  const DEFAULT_NAME = '默认收藏';
  const MANUAL_NAME = '手动添加';
  let current = null;

  function ensureDefault(lib) {
    if (lib && !lib.collections().length) lib.defaultCollection();
    return lib ? lib.collections() : [];
  }

  function chips(cols, variant) {
    const cls = variant === 'popover' ? 'pop-col-chip' : 'all-tag col';
    return cols.map((c) =>
      `<span class="${cls}"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>`
    ).join('');
  }

  function starLabel(count, collected) {
    const done = collected === undefined ? count > 0 : collected;
    if (!done) return '☆';
    return `★${count > 1 ? `<span class="mark-count">${count}</span>` : ''}`;
  }

  function listHtml(lib, place, opts) {
    const popover = !!(opts && opts.variant === 'popover');
    const member = new Set(lib.collectionsOf(place).map((c) => c.id));
    return lib.collections()
      .filter((c) => c.name !== DEFAULT_NAME)
      .filter((c) => c.name !== MANUAL_NAME || member.has(c.id))
      .map((c) => {
        const locked = c.name === MANUAL_NAME;
        const checked = member.has(c.id) || locked;
        return `<label class="${popover ? 'cp-opt' : 'col-opt'}">`
          + `<input type="checkbox" value="${esc(c.id)}" data-col="${esc(c.id)}"${checked ? ' checked' : ''}${locked ? ' disabled' : ''}>`
          + `<i class="${popover ? 'cp-dot' : ''}" style="background:${esc(c.color)}"></i>`
          + `<span>${esc(c.name)}</span>`
          + `<${popover ? 'em' : 'b'}>${(c.poi_ids || []).length}</${popover ? 'em' : 'b'}>`
          + '</label>';
      }).join('');
  }

  function bindList(host, opts) {
    host.querySelectorAll('input[type="checkbox"]').forEach((input) => {
      input.addEventListener('change', () => {
        try {
          opts.lib.setMembership(opts.place, opts.sourceMap || '', opts.city || '', input.value, input.checked);
        } catch (err) {
          input.checked = !input.checked;
          if (opts.onError) opts.onError(err);
          return;
        }
        if (opts.onChange) opts.onChange();
      });
    });
  }

  function renderDialog() {
    if (!current) return;
    const { lib, place } = current;
    const list = document.getElementById('placeCollectionsList');
    if (!list) return;
    list.innerHTML = listHtml(lib, place);
    bindList(list, {
      lib,
      place,
      sourceMap: current.sourceMap,
      city: current.city,
      onError: (err) => alert(err.message),
      onChange: () => {
        renderDialog();
        if (current.onChange) current.onChange();
      },
    });
  }

  function ensureDialog() {
    let dlg = document.getElementById('placeCollectionsDialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'placeCollectionsDialog';
    dlg.className = 'collect-dialog';
    dlg.innerHTML = `
      <h3 id="placeCollectionsTitle">收藏到收藏夹</h3>
      <p class="dialog-hint">勾选后立即生效，一个地点可以同时在多个收藏夹</p>
      <div id="placeCollectionsList" class="collection-list"></div>
      <div class="dialog-actions">
        <button id="placeNewCollectionBtn" class="tool-btn" type="button">＋ 新建</button>
        <button id="placeCollectionsClose" class="primary-btn" type="button">完成</button>
      </div>`;
    document.body.appendChild(dlg);

    dlg.querySelector('#placeCollectionsClose').addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { current = null; });
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.querySelector('#placeNewCollectionBtn').addEventListener('click', () => {
      if (!current) return;
      const name = (prompt('新收藏夹名称，如 广州3日游', '') || '').trim();
      if (!name) return;
      try {
        const col = current.lib.createCollection(name);
        current.lib.setMembership(current.place, current.sourceMap || '', current.city || '', col.id, true);
      } catch (err) {
        alert(err.message);
        return;
      }
      renderDialog();
      if (current && current.onChange) current.onChange();
    });
    return dlg;
  }

  function openDialog(place, opts) {
    const o = opts || {};
    ensureDefault(o.lib);
    current = {
      lib: o.lib,
      place,
      sourceMap: o.sourceMap || '',
      city: o.city || '',
      onChange: o.onChange,
    };
    const dlg = ensureDialog();
    document.getElementById('placeCollectionsTitle').textContent = `收藏「${place.name}」`;
    renderDialog();
    if (!dlg.open) dlg.showModal();
  }

  global.TravelCollectionsUI = { ensureDefault, chips, starLabel, listHtml, bindList, openDialog };
})(window);
