/* 我的地图编辑器：改名、搜索添加地点、移除地点、删除。 */
(function (global) {
  'use strict';

  const LIB = global.TravelLibrary;
  let dlg = null;
  let mapId = null;
  let allPlaces = null;
  let searchTimer = 0;
  let token = 0;
  let changed = false;

  function map() {
    return LIB ? LIB.localMap(mapId) : null;
  }

  function esc(value) {
    return String(value || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function ensure() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'localMapEditor';
    dlg.className = 'collect-dialog local-map-editor';
    dlg.innerHTML = `
      <h3>编辑地图</h3>
      <p class="dialog-hint" data-role="hint">搜索地点加入地图；改名后记得点「保存名称」。</p>
      <label class="new-map-label" for="lmName">地图名称</label>
      <div class="lm-name-row">
        <input id="lmName" class="new-map-input" type="text" maxlength="60" autocomplete="off">
        <button class="tool-btn" type="button" data-role="rename">保存名称</button>
      </div>
      <label class="new-map-label" for="lmSearch">添加地点</label>
      <input id="lmSearch" class="new-map-input" type="search" placeholder="搜索地点、地址、攻略…" autocomplete="off">
      <div class="lm-results" data-role="results" hidden></div>
      <div class="lm-current-head">地图里的地点 <b data-role="count">0</b></div>
      <div class="lm-current" data-role="current"></div>
      <div class="dialog-actions lm-actions">
        <button class="tool-btn lm-delete" type="button" data-role="delete">删除地图</button>
        <button class="primary-btn" type="button" data-role="done">完成</button>
      </div>`;
    document.body.appendChild(dlg);

    dlg.querySelector('[data-role="done"]').addEventListener('click', closeEditor);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) closeEditor(); });
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      closeEditor();
    });
    dlg.querySelector('[data-role="rename"]').addEventListener('click', () => {
      const input = dlg.querySelector('#lmName');
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      try {
        LIB.renameLocalMap(mapId, name);
        changed = true;
        setHint('名称已保存。');
      } catch (err) {
        setHint(err.message);
      }
    });
    dlg.querySelector('[data-role="delete"]').addEventListener('click', () => {
      if (!global.confirm('删除这张地图？地图里的地点不会从收藏夹删除。')) return;
      try {
        LIB.deleteLocalMap(mapId);
        changed = false;
        location.href = 'maps.html';
      } catch (err) {
        setHint(err.message);
      }
    });
    dlg.querySelector('#lmSearch').addEventListener('input', () => {
      const q = dlg.querySelector('#lmSearch').value.trim();
      clearTimeout(searchTimer);
      if (!q) {
        hideResults();
        return;
      }
      const current = ++token;
      showResults('<div class="lm-empty">搜索中…</div>');
      searchTimer = setTimeout(async () => {
        try {
          await loadPlaces();
          if (current !== token) return;
          renderResults(q);
        } catch (err) {
          if (current !== token) return;
          showResults('<div class="lm-empty">地点数据加载失败，请刷新页面重试。</div>');
        }
      }, 160);
    });
    dlg.querySelector('[data-role="results"]').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-place]');
      if (!btn) return;
      const place = (allPlaces || []).find((item) => item.placeId === btn.dataset.place);
      if (!place) return;
      try {
        LIB.addLocalMapPlaces(mapId, [place]);
        changed = true;
        renderCurrent();
        renderResults(dlg.querySelector('#lmSearch').value.trim());
        setHint(`已加入「${place.name}」。`);
      } catch (err) {
        setHint(err.message);
      }
    });
    dlg.querySelector('[data-role="current"]').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-remove]');
      if (!btn) return;
      try {
        LIB.removeLocalMapPlace(mapId, btn.dataset.remove);
        changed = true;
        renderCurrent();
        const q = dlg.querySelector('#lmSearch').value.trim();
        if (q) renderResults(q);
        else hideResults();
        setHint('已从地图移除。');
      } catch (err) {
        setHint(err.message);
      }
    });
    return dlg;
  }

  function closeEditor() {
    if (!dlg) return;
    if (changed) {
      location.reload();
      return;
    }
    dlg.close();
  }

  function hideResults() {
    const box = dlg && dlg.querySelector('[data-role="results"]');
    if (!box) return;
    box.hidden = true;
    box.innerHTML = '';
  }

  function showResults(html) {
    const box = dlg.querySelector('[data-role="results"]');
    box.innerHTML = html;
    box.hidden = false;
  }

  function setHint(text) {
    const el = dlg.querySelector('[data-role="hint"]');
    if (el) el.textContent = text;
  }

  async function loadPlaces() {
    if (allPlaces) return allPlaces;
    const loaded = await global.TravelData.loadAllPlaces();
    const list = (loaded.list || []).slice();
    const seen = new Set(list.map((place) => place.placeId));
    Object.keys(LIB.get().places).forEach((id) => {
      if (seen.has(id)) return;
      const place = LIB.get().places[id];
      if (!place || !place.name) return;
      seen.add(id);
      list.push(Object.assign({}, place, { placeId: id, sources: [] }));
    });
    allPlaces = list;
    return allPlaces;
  }

  function resultRow(place) {
    const sub = [place.city, place.category, place.address || place.adname].filter(Boolean).join(' · ');
    return `<div class="lm-row">
      <span class="lm-row-main"><strong>${esc(place.name)}</strong><small>${esc(sub || '暂无更多信息')}</small></span>
      <button class="tool-btn lm-add" type="button" data-place="${esc(place.placeId)}">添加</button>
    </div>`;
  }

  function renderResults(query) {
    const m = map();
    if (!m) return;
    const q = query.toLowerCase();
    const have = new Set(m.entries.map((entry) => entry.placeId));
    const matches = (allPlaces || []).filter((place) => (
      !have.has(place.placeId)
      && [place.name, place.city, place.category, place.address].filter(Boolean).join(' ').toLowerCase().includes(q)
    ));
    if (!matches.length) {
      showResults('<div class="lm-empty">没有找到可添加的地点。试试只输入两三个字。</div>');
      return;
    }
    const shown = matches.slice(0, 20);
    showResults(shown.map(resultRow).join('')
      + (matches.length > shown.length
        ? `<div class="lm-empty">还有 ${matches.length - shown.length} 个结果，继续输入可缩小范围。</div>`
        : ''));
  }

  function renderCurrent() {
    const m = map();
    if (!m) return;
    dlg.querySelector('[data-role="count"]').textContent = String(m.entries.length);
    const box = dlg.querySelector('[data-role="current"]');
    if (!m.entries.length) {
      box.innerHTML = '<div class="lm-empty">还没有地点，从上面搜索添加。</div>';
      return;
    }
    box.innerHTML = m.entries.map((entry) => {
      const sub = [entry.category, entry.address || entry.city].filter(Boolean).join(' · ');
      return `<div class="lm-row">
        <span class="lm-row-main"><strong>${esc(entry.name)}</strong><small>${esc(sub || '暂无地址')}</small></span>
        <button class="tool-btn lm-remove" type="button" data-remove="${esc(entry.placeId)}">移除</button>
      </div>`;
    }).join('');
  }

  function open(opts) {
    const options = opts || {};
    if (!LIB || !options.mapId) return;
    mapId = options.mapId;
    changed = false;
    const el = ensure();
    const m = map();
    if (!m) return;
    el.querySelector('#lmName').value = m.name;
    el.querySelector('#lmSearch').value = '';
    setHint('搜索地点加入地图；改名后记得点「保存名称」。');
    hideResults();
    renderCurrent();
    el.showModal();
  }

  global.TravelLocalMapEditor = { open };
})(window);
