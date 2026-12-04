/* 手动添加地点：只写入本机收藏，不修改攻略地图。 */
(function (global) {
  'use strict';

  const { esc } = global.TravelCore;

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
      <p class="dialog-hint">只加入你的收藏夹，不会修改这张攻略地图。</p>
      <label class="mp-field">名称<input id="mpName" maxlength="60" autocomplete="off" placeholder="例如：阿婆牛杂"></label>
      <div class="mp-row">
        <label class="mp-field">分类<select id="mpCategory">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
        <label class="mp-field">城市<input id="mpCity" maxlength="20" autocomplete="off" placeholder="可留空"></label>
      </div>
      <label class="mp-field">地址<input id="mpAddress" maxlength="80" autocomplete="off" placeholder="可留空"></label>
      <label class="mp-field">备注<textarea id="mpNote" rows="2" maxlength="300" placeholder="招牌、营业时间、注意事项…"></textarea></label>
      <div class="mp-loc">
        <button class="tool-btn" type="button" data-role="pick">在地图上选点</button>
        <span id="mpCoord">尚未选择位置</span>
      </div>
      <label class="mp-field">或粘贴高德链接<input id="mpLink" autocomplete="off" placeholder="含经纬度的高德分享链接"></label>
      <label class="mp-field">加入收藏夹<select id="mpCollection"></select></label>
      <div class="dialog-actions">
        <button class="tool-btn" type="button" data-role="cancel">取消</button>
        <button class="primary-btn" type="button" data-role="confirm">添加</button>
      </div>`;
    document.body.appendChild(dlg);
    dlg.querySelector('[data-role="cancel"]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    return dlg;
  }

  function open(opts) {
    const o = opts || {};
    const lib = o.lib;
    if (!lib) return;
    const dlg = ensureDialog();
    const name = dlg.querySelector('#mpName');
    const category = dlg.querySelector('#mpCategory');
    const city = dlg.querySelector('#mpCity');
    const address = dlg.querySelector('#mpAddress');
    const note = dlg.querySelector('#mpNote');
    const link = dlg.querySelector('#mpLink');
    const colSelect = dlg.querySelector('#mpCollection');
    const coordEl = dlg.querySelector('#mpCoord');
    const pickBtn = dlg.querySelector('[data-role="pick"]');
    const confirm = dlg.querySelector('[data-role="confirm"]');

    const cols = lib.collections();
    colSelect.innerHTML = cols.map((col) => `<option value="${esc(col.id)}">${esc(col.name)}</option>`).join('');
    colSelect.value = o.defaultCollectionId && cols.some((col) => col.id === o.defaultCollectionId)
      ? o.defaultCollectionId : (cols[0] ? cols[0].id : '');

    name.value = '';
    category.value = '其他';
    city.value = o.city || '';
    address.value = '';
    note.value = '';
    link.value = '';
    let coords = null;
    const setCoords = (value) => {
      coords = value;
      coordEl.textContent = value
        ? `${value.lng.toFixed(5)}, ${value.lat.toFixed(5)}`
        : '尚未选择位置';
      coordEl.classList.toggle('done', !!value);
    };
    setCoords(null);

    pickBtn.onclick = async () => {
      if (!o.pickLocation) { toast('当前页面不能选点'); return; }
      dlg.close();
      try {
        const picked = await o.pickLocation();
        if (picked) setCoords(picked);
      } finally {
        dlg.showModal();
        name.focus();
      }
    };
    link.oninput = () => {
      const parsed = parseCoords(link.value);
      if (parsed) setCoords(parsed);
    };
    confirm.onclick = () => {
      const fields = {
        name: name.value,
        category: category.value,
        city: city.value,
        address: address.value,
        note: note.value,
      };
      if (!fields.name.trim()) { alert('请填写地点名称'); name.focus(); return; }
      if (!coords) { alert('请先在地图上选点，或粘贴高德链接'); return; }
      fields.lat = coords.lat;
      fields.lng = coords.lng;
      try {
        const saved = lib.addManualPlace(fields, colSelect.value);
        dlg.close();
        toast(`已加入「${saved.collection.name}」`);
        if (o.onSaved) o.onSaved(saved, saved.collection);
      } catch (err) {
        alert(err.message);
      }
    };
    dlg.showModal();
    name.focus();
  }

  global.TravelManualPlace = { open, pickOnMap, parseCoords, toast };
})(window);
