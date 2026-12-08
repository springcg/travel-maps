/* 手动添加地点：链接优先，只写入本机收藏，不修改攻略地图。 */
(function (global) {
  'use strict';

  const { esc } = global.TravelCore;
  const RESOLVER = global.TravelLinkResolver;

  let toastTimer = 0;

  function toast(message) {
    let el = document.getElementById('mpToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mpToast';
      el.className = 'mp-toast';
      el.hidden = true;
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { el.hidden = true; }, 2800);
  }

  function parseCoords(raw) {
    const parsed = RESOLVER ? RESOLVER.parseText(raw) : null;
    if (parsed) {
      return {
        lng: parsed.lng,
        lat: parsed.lat,
        name: parsed.name || '',
        address: parsed.address || '',
        poiId: parsed.poiId || '',
      };
    }
    let text = String(raw || '');
    try { text = decodeURIComponent(text); } catch (e) {}
    const param = text.match(/(?:position|location|center)=(-?\d+(?:\.\d+)?)[,，](-?\d+(?:\.\d+)?)/i);
    const pair = param || text.match(/(-?\d{2,3}\.\d{3,})\s*[,，]\s*(-?\d{1,2}\.\d{3,})/);
    if (!pair) return null;
    const lng = Number(pair[1]);
    const lat = Number(pair[2]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
    if (Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
    return { lng, lat };
  }

  function guessCategory(name) {
    const text = String(name || '');
    const order = (global.TravelCategories && global.TravelCategories.CAT_ORDER) || [];
    const pick = (cat) => (order.includes(cat) ? cat : '其他');
    if (/地铁|车站|火车站|高铁|机场|码头|客运|公交|轨道交通|站$/.test(text)) return pick('交通');
    if (/酒店|民宿|宾馆|客栈|公寓|青旅/.test(text)) return pick('住宿');
    if (/餐厅|饭店|饭馆|面|粉|火锅|烧烤|小吃|食|茶|咖啡|甜品|酒家|酒楼/.test(text)) return pick('美食');
    if (/商场|购物|超市|市场|步行街|免税/.test(text)) return pick('购物');
    if (/公园|景区|博物馆|寺|庙|塔|古镇|遗址|故居/.test(text)) return pick('景点');
    return '其他';
  }

  function catIcon(category) {
    const cats = global.TravelCategories;
    if (!cats) return '';
    const cat = cats.CAT_ORDER.includes(category) ? category : '其他';
    return cats.legendIcon(cats.CAT_ICON[cat], cats.catSlug(cat));
  }

  function pickOnMap(map, message) {
    return new Promise((resolve) => {
      if (!map) { resolve(null); return; }
      const el = map.getContainer();
      const prev = el.style.cursor;
      el.style.cursor = 'crosshair';
      toast(message || '在地图上点一下选择位置');
      const handler = (ev) => {
        el.style.cursor = prev;
        map.off('click', handler);
        resolve({ lat: ev.latlng.lat, lng: ev.latlng.lng });
      };
      map.on('click', handler);
    });
  }

  function ensureDialog() {
    let dlg = document.getElementById('manualPlaceDialog');
    if (dlg) return dlg;
    const cats = (global.TravelCategories && global.TravelCategories.CAT_ORDER) || ['其他'];
    dlg = document.createElement('dialog');
    dlg.id = 'manualPlaceDialog';
    dlg.className = 'collect-dialog manual-dialog';
    dlg.innerHTML = `
      <h3>添加地点</h3>
      <p class="dialog-hint">粘贴高德分享链接，自动识别名称、地址和位置；只加入你的收藏夹，不修改攻略地图。</p>
      <label class="mp-field mp-link-field">粘贴高德分享链接或文字
        <input id="mpLink" autocomplete="off" placeholder="短链、长链接，或整段分享文字">
      </label>
      <p class="mp-link-status" data-role="link-status" hidden></p>
      <div class="mp-quick-foot">
        <button class="mp-link-btn" type="button" data-role="manual">手动填写</button>
      </div>
      <div class="mp-preview" data-role="preview" hidden>
        <div class="mp-preview-head">
          <span class="mp-preview-icon" data-role="preview-icon"></span>
          <input id="mpName" class="mp-preview-name" maxlength="60" autocomplete="off" placeholder="地点名称">
          <select id="mpCategory" class="mp-preview-cat" aria-label="分类">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select>
        </div>
        <div class="mp-preview-meta" data-role="preview-meta"></div>
        <div class="mp-preview-coord" data-role="preview-coord"></div>
        <div class="mp-targets" data-role="targets">
          <div class="mp-targets-title">保存到</div>
          <div class="mp-target-list">
            <span class="mp-target mp-target-fixed">手动添加</span>
            <label class="mp-target" data-role="map-target" hidden><input type="checkbox" id="mpAddToMap" checked><span>这张地图</span></label>
          </div>
          <p class="mp-targets-note">已添加的地点可在下方点「收藏夹」加入其他收藏夹。</p>
        </div>
        <p class="mp-dup" data-role="dup" hidden></p>
        <div class="mp-preview-actions">
          <button class="tool-btn" type="button" data-role="pick">在地图上选点</button>
          <button class="mp-link-btn" type="button" data-role="details-toggle">编辑详情</button>
        </div>
      </div>
      <div class="mp-details" data-role="details" hidden>
        <label class="mp-field">城市<input id="mpCity" maxlength="20" autocomplete="off" placeholder="可留空"></label>
        <label class="mp-field">地址<input id="mpAddress" maxlength="80" autocomplete="off" placeholder="可留空"></label>
        <label class="mp-field">备注<textarea id="mpNote" rows="2" maxlength="300" placeholder="招牌、营业时间、注意事项…"></textarea></label>
      </div>
      <div class="mp-added" data-role="added" hidden>
        <div class="mp-added-head">本次已添加</div>
        <div class="mp-added-list" data-role="added-list"></div>
      </div>
      <div class="dialog-actions">
        <button class="tool-btn" type="button" data-role="cancel">取消</button>
        <button class="tool-btn" type="button" data-role="done" hidden>完成</button>
        <button class="primary-btn" type="button" data-role="confirm" disabled>添加到收藏</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    return dlg;
  }

  function open(opts) {
    const o = opts || {};
    const lib = o.lib;
    if (!lib) return;
    const dlg = ensureDialog();
    const q = (sel) => dlg.querySelector(sel);
    const hint = q('.dialog-hint');
    const name = q('#mpName');
    const category = q('#mpCategory');
    const city = q('#mpCity');
    const address = q('#mpAddress');
    const note = q('#mpNote');
    const link = q('#mpLink');
    const status = q('[data-role="link-status"]');
    const targets = q('[data-role="targets"]');
    const mapTargetField = q('[data-role="map-target"]');
    const mapTarget = q('#mpAddToMap');
    const preview = q('[data-role="preview"]');
    const previewIcon = q('[data-role="preview-icon"]');
    const previewMeta = q('[data-role="preview-meta"]');
    const previewCoord = q('[data-role="preview-coord"]');
    const dupEl = q('[data-role="dup"]');
    const details = q('[data-role="details"]');
    const detailsToggle = q('[data-role="details-toggle"]');
    const manualBtn = q('[data-role="manual"]');
    const pickBtn = q('[data-role="pick"]');
    const cancel = q('[data-role="cancel"]');
    const done = q('[data-role="done"]');
    const confirm = q('[data-role="confirm"]');
    const addedWrap = q('[data-role="added"]');
    const addedList = q('[data-role="added-list"]');
    const routeMode = o.mode === 'route';

    dlg.classList.toggle('mp-route-mode', routeMode);
    targets.hidden = routeMode;
    hint.textContent = routeMode
      ? '粘贴高德分享链接，自动识别名称、地址和位置；加入当前路线，并存入手动添加。'
      : '粘贴高德分享链接，自动识别名称、地址和位置；保存到「手动添加」。';

    mapTargetField.hidden = !o.mapAddTarget;
    mapTarget.checked = !!o.mapAddTarget;

    name.value = '';
    category.value = '其他';
    city.value = o.city || '';
    address.value = '';
    note.value = '';
    link.value = '';
    confirm.textContent = o.submitLabel || (routeMode ? '加入路线' : '添加到收藏');

    let coords = null;
    let linkToken = 0;
    let linkTimer = 0;
    let lastLinkText = '';
    let categoryTouched = false;
    let previewVisible = false;
    let detailsOpen = false;
    let resolving = false;
    const auto = { name: '', address: '', category: '', poiId: '' };
    const added = [];

    function setStatus(text, kind) {
      status.textContent = text || '';
      status.hidden = !text;
      status.classList.toggle('done', kind === 'done');
      status.classList.toggle('error', kind === 'error');
    }

    function renderAdded() {
      addedWrap.hidden = added.length === 0;
      const canStar = !!window.TravelCollectionsUI;
      addedList.innerHTML = added.map((item, index) => {
        const cols = lib.collectionsOf(item.id).map((col) => col.name).join(' · ');
        return `<div class="mp-added-row">
          <div class="mp-added-main"><strong>${esc(item.name)}</strong>${cols ? `<small>${esc(cols)}</small>` : ''}</div>`
          + (canStar ? `<button class="mp-col-btn" type="button" data-star="${index}">收藏夹</button>` : '')
          + `<button class="mp-undo" type="button" data-undo="${index}">撤销</button></div>`;
      }).join('');
      cancel.hidden = added.length > 0;
      done.hidden = added.length === 0;
    }

    function findDuplicate() {
      if (!coords || !name.value.trim()) return null;
      const probe = {
        name: name.value.trim(),
        city: city.value.trim(),
        lng: coords.lng,
        lat: coords.lat,
        poi_id: auto.poiId || '',
      };
      const places = lib.get().places || {};
      for (const [id, place] of Object.entries(places)) {
        if (global.TravelCore.samePlace(place, probe)) {
          return { id, place, collections: lib.collectionsOf(id) };
        }
      }
      return null;
    }

    function updateDuplicate() {
      const dup = findDuplicate();
      const dupCols = dup ? (dup.collections || []) : [];
      if (!dupCols.length) {
        dupEl.hidden = true;
        dupEl.textContent = '';
        dupEl.classList.remove('warn');
        return;
      }
      const label = dupCols.map((col) => `「${col.name}」`).join('');
      dupEl.hidden = false;
      dupEl.textContent = `这个地点已在收藏夹${label}里，仍可再添加一次`;
      dupEl.classList.remove('warn');
    }

    function updatePreview() {
      confirm.disabled = !(name.value.trim() && coords);
      if (!previewVisible) {
        preview.hidden = true;
        return;
      }
      preview.hidden = false;
      previewIcon.innerHTML = catIcon(category.value);
      previewMeta.textContent = address.value.trim() || '暂无地址';
      previewCoord.textContent = coords
        ? `坐标 ${coords.lng.toFixed(5)}, ${coords.lat.toFixed(5)}`
        : '尚未选择位置';
      previewCoord.classList.toggle('done', !!coords);
      pickBtn.textContent = coords ? '在地图上微调' : '在地图上选点';
      updateDuplicate();
    }

    function resetAuto() {
      if (name.value === auto.name) { name.value = ''; auto.name = ''; }
      if (address.value === auto.address) { address.value = ''; auto.address = ''; }
      if (!categoryTouched && category.value === auto.category) {
        category.value = '其他';
        auto.category = '';
      }
      auto.poiId = '';
      coords = null;
      if (!detailsOpen && !name.value.trim() && !coords) previewVisible = false;
      updatePreview();
    }

    function resetForNext() {
      name.value = '';
      category.value = '其他';
      address.value = '';
      note.value = '';
      link.value = '';
      coords = null;
      previewVisible = false;
      detailsOpen = false;
      details.hidden = true;
      detailsToggle.textContent = '编辑详情';
      auto.name = '';
      auto.address = '';
      auto.category = '';
      auto.poiId = '';
      categoryTouched = false;
      lastLinkText = '';
      resolving = false;
      linkToken += 1;
      window.clearTimeout(linkTimer);
      setStatus('');
      updatePreview();
    }

    function applyResolved(value) {
      if (!value || !Number.isFinite(value.lng) || !Number.isFinite(value.lat)) return false;
      coords = { lng: value.lng, lat: value.lat };
      previewVisible = true;
      auto.poiId = String(value.poiId || '');
      const nextName = String(value.name || '').trim();
      if (nextName && (!name.value.trim() || name.value === auto.name)) {
        name.value = nextName;
        auto.name = nextName;
      }
      const nextAddress = String(value.address || '').trim();
      if (nextAddress && (!address.value.trim() || address.value === auto.address)) {
        address.value = nextAddress;
        auto.address = nextAddress;
      }
      const guess = guessCategory(nextName || name.value);
      if (!categoryTouched && (category.value === '其他' || category.value === auto.category)) {
        category.value = guess;
        auto.category = guess;
      }
      updatePreview();
      return true;
    }

    name.oninput = () => {
      if (!categoryTouched && (category.value === '其他' || category.value === auto.category)) {
        const guess = guessCategory(name.value);
        category.value = guess;
        auto.category = guess;
      }
      updatePreview();
    };
    category.onchange = () => { categoryTouched = true; updatePreview(); };
    city.oninput = updatePreview;
    address.oninput = updatePreview;

    detailsToggle.onclick = () => {
      detailsOpen = !detailsOpen;
      details.hidden = !detailsOpen;
      detailsToggle.textContent = detailsOpen ? '收起详情' : '编辑详情';
    };

    manualBtn.onclick = () => {
      previewVisible = true;
      detailsOpen = true;
      details.hidden = false;
      detailsToggle.textContent = '收起详情';
      updatePreview();
      name.focus();
    };

    pickBtn.onclick = async () => {
      if (!o.pickLocation) { toast('当前页面不能选点'); return; }
      dlg.close();
      try {
        const picked = await o.pickLocation();
        if (picked) {
          coords = picked;
          previewVisible = true;
          updatePreview();
        }
      } finally {
        if (!dlg.open) dlg.showModal();
        name.focus();
      }
    };

    link.oninput = () => {
      const text = link.value.trim();
      window.clearTimeout(linkTimer);
      const token = ++linkToken;
      resolving = false;
      if (text !== lastLinkText) {
        lastLinkText = text;
        resetAuto();
      }
      if (!text) { setStatus(''); return; }

      const local = parseCoords(text);
      if (local) {
        applyResolved(local);
        setStatus(local.name ? `已识别：${local.name}` : '已识别链接中的坐标', 'done');
        if (!name.value.trim()) name.focus();
        return;
      }

      if (RESOLVER && RESOLVER.isShortLink(text)) {
        if (!RESOLVER.endpoint) {
          setStatus('短链解析服务还没配置；可打开链接后把地址栏里的 www.amap.com/?p=... 粘进来。', 'error');
          return;
        }
        setStatus('正在解析短链…');
        resolving = true;
        linkTimer = window.setTimeout(async () => {
          try {
            const data = await RESOLVER.resolve(text);
            if (token !== linkToken) return;
            resolving = false;
            if (applyResolved(data)) {
              setStatus(data.name ? `已识别：${data.name}` : '已识别短链坐标', 'done');
              if (!name.value.trim()) name.focus();
            }
          } catch (err) {
            if (token !== linkToken) return;
            resolving = false;
            setStatus(`${err.message || '短链解析失败'}；可打开链接后粘贴地址栏里的 www.amap.com/?p=...`, 'error');
          }
        }, 250);
        return;
      }

      if (RESOLVER && RESOLVER.extractUrl(text)) {
        setStatus('没有从链接里识别到坐标；点「手动填写」可在地图上选点。', 'error');
      } else {
        setStatus('');
      }
    };

    confirm.onclick = () => {
      if (!coords) {
        const parsed = parseCoords(link.value);
        if (parsed) applyResolved(parsed);
      }
      const fields = {
        name: name.value,
        category: category.value,
        city: city.value,
        address: address.value,
        note: note.value,
      };
      if (!fields.name.trim()) { name.focus(); return; }
      if (!coords) {
        if (resolving) { setStatus('短链还在解析，请稍候再点添加'); return; }
        setStatus('请先粘贴高德分享链接，或点「手动填写」在地图上选点', 'error');
        return;
      }
      fields.lat = coords.lat;
      fields.lng = coords.lng;
      try {
        const saved = lib.addManualPlace(fields, '');
        const addToMap = !!o.mapAddTarget && mapTarget.checked;
        added.push({ id: saved.id, name: fields.name.trim(), collection: saved.collection, addToMap });
        renderAdded();
        toast(`已添加「${fields.name.trim()}」，可继续粘贴下一个`);
        resetForNext();
        if (o.onSaved) o.onSaved(saved, saved.collection, { addToMap });
        link.focus();
      } catch (err) {
        alert(err.message);
      }
    };

    addedList.onclick = (ev) => {
      const star = ev.target.closest('[data-star]');
      if (star) {
        const entry = added[Number(star.dataset.star)];
        const place = entry && lib.get().places[entry.id];
        if (place && window.TravelCollectionsUI) {
          window.TravelCollectionsUI.openDialog(Object.assign({ placeId: entry.id }, place), {
            lib,
            onChange: () => renderAdded(),
          });
        }
        return;
      }
      const btn = ev.target.closest('[data-undo]');
      if (!btn) return;
      const index = Number(btn.dataset.undo);
      const item = added[index];
      if (!item) return;
      lib.removeFromCollections(item.id, [item.collection.id]);
      if (o.onUndo) o.onUndo(item, item.collection, { addToMap: !!item.addToMap });
      added.splice(index, 1);
      renderAdded();
      updatePreview();
      toast('已撤销');
    };

    cancel.onclick = () => dlg.close();
    done.onclick = () => dlg.close();
    dlg.onclose = () => {
      linkToken += 1;
      window.clearTimeout(linkTimer);
      if (resolving) {
        resolving = false;
        setStatus('');
      }
    };

    renderAdded();
    updatePreview();
    setStatus('');
    if (!dlg.open) dlg.showModal();
    link.focus();
  }

  global.TravelManualPlace = { open, pickOnMap, parseCoords, toast };
})(window);
