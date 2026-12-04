const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const ICONS = window.TRAVEL_ICONS || {};
function iconBody(name) {
  return ICONS[name] || ICONS['maki:marker'] || { v: '0 0 15 15', b: '' };
}
function legendIcon(name, slug) {
  const ic = iconBody(name);
  return `<i class="legend-icon legend-${slug}" style="background:var(--${slug})">`
    + `<svg viewBox="${ic.v}" aria-hidden="true">${ic.b}</svg></i>`;
}
function pinHtml(e) {
  const ic = iconBody(e.icon);
  return `<span class="pin pin-${e.cat}">`
    + `<svg class="pin-glyph" viewBox="${ic.v}" aria-hidden="true">${ic.b}</svg>`
    + `<b class="pin-num">${e.num}</b></span>`;
}

const params = new URLSearchParams(location.search);
const MAP_ID = params.get('id');
const GROUP_KEY = `travel-groups-collapsed:${MAP_ID}`;
let collapsedGroups = new Set();
try {
  collapsedGroups = new Set(JSON.parse(localStorage.getItem(GROUP_KEY) || '[]'));
} catch (e) {
  collapsedGroups = new Set();
}

const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const LIB = window.TravelLibrary;
let migratedCount = 0;
try { migratedCount = LIB ? LIB.migrateLegacy() : 0; } catch (e) { migratedCount = 0; }

let DATA = null;
let map = null;
let userMarker = null;
let userCircle = null;
const markers = {};
const allEntries = [];

const MOBILE_Q = window.matchMedia('(max-width: 840px)');
const isMobileLayout = () => MOBILE_Q.matches;
const sidebarEl = document.getElementById('sidebar');
const sheetBar = document.getElementById('sheetBar');
let sheetState = 'half';
let sheetDrag = null;
let detailEntry = null;
let selectMode = false;
const selected = new Set();
let pickerEl = null;
let pickerEntry = null;
let pickerAnchor = null;
let openPopupEntry = null;

function viewportHeight() {
  return (window.visualViewport && window.visualViewport.height) || window.innerHeight;
}

function sheetHeights() {
  const h = viewportHeight();
  return { peek: 52, half: Math.round(h * 0.48), full: Math.round(h * 0.88) };
}

function applySheetHeight(height, state) {
  sidebarEl.style.height = height + 'px';
  document.documentElement.style.setProperty('--sheet-h', height + 'px');
  if (state) {
    sheetState = state;
    sidebarEl.classList.toggle('sheet-peek', state === 'peek');
  }
}

function setSheet(state) {
  if (!isMobileLayout()) return;
  const heights = sheetHeights();
  applySheetHeight(heights[state] ?? heights.half, state);
}

function setupSheet() {
  if (!sheetBar) return;
  sheetBar.addEventListener('pointerdown', (ev) => {
    if (!isMobileLayout()) return;
    sheetDrag = {
      startY: ev.clientY,
      startH: sidebarEl.getBoundingClientRect().height,
      moved: false,
    };
    sidebarEl.classList.add('dragging');
    try { sheetBar.setPointerCapture(ev.pointerId); } catch (e) {}
  });
  sheetBar.addEventListener('pointermove', (ev) => {
    if (!sheetDrag) return;
    const dy = ev.clientY - sheetDrag.startY;
    if (Math.abs(dy) > 4) sheetDrag.moved = true;
    const { peek, full } = sheetHeights();
    const height = Math.min(full, Math.max(peek, sheetDrag.startH - dy));
    applySheetHeight(height);
  });
  const finish = () => {
    if (!sheetDrag) return;
    sidebarEl.classList.remove('dragging');
    const { peek, half, full } = sheetHeights();
    const height = sidebarEl.getBoundingClientRect().height;
    const moved = sheetDrag.moved;
    sheetDrag = null;
    if (!moved) {
      setSheet(sheetState === 'full' ? 'half' : 'full');
      return;
    }
    const target = height < (peek + half) / 2 ? 'peek'
      : height < (half + full) / 2 ? 'half' : 'full';
    setSheet(target);
  };
  sheetBar.addEventListener('pointerup', finish);
  sheetBar.addEventListener('pointercancel', finish);
  sheetBar.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      setSheet(sheetState === 'full' ? 'half' : 'full');
    }
  });
}

function applyLayout() {
  if (!sidebarEl) return;
  if (isMobileLayout()) {
    setSheet(sheetState);
  } else {
    sidebarEl.style.height = '';
    sidebarEl.classList.remove('sheet-peek', 'detail-mode', 'dragging');
    document.documentElement.style.setProperty('--sheet-h', '0px');
    closeDetail(true);
  }
  if (map) setTimeout(() => map.invalidateSize(), 80);
}

function isCollected(e) { return !!LIB && LIB.isCollected(e); }

function noteKey(e) {
  const id = (typeof LIB !== 'undefined' && LIB.placeId) ? LIB.placeId(e) : (e.poi_id || e.name);
  return `${MAP_ID}:${id}`;
}

function amapUrl(e) {
  if (e.poi_id) {
    return `https://uri.amap.com/poidetail?poiid=${encodeURIComponent(e.poi_id)}`
      + `&src=travel-viewer&callnative=${IS_MOBILE ? 1 : 0}`;
  }
  return e.link || '#';
}

function updateCollectedStat() {
  const el = document.getElementById('collectedStat');
  if (!el) return;
  const done = allEntries.filter((e) => isCollected(e)).length;
  el.innerHTML = `<b>${done}</b> / ${allEntries.length} 已收藏`;
}

function collectionNames(e) {
  return LIB ? LIB.collectionsOf(e).map((c) => c.name) : [];
}

function updateMarkButton(btn, e) {
  if (!btn) return;
  const cols = LIB ? LIB.collectionsOf(e) : [];
  const done = cols.length > 0;
  btn.innerHTML = done
    ? `★${cols.length > 1 ? `<span class="mark-count">${cols.length}</span>` : ''}`
    : '☆';
  btn.classList.toggle('done', done);
  btn.title = done ? `已收藏：${cols.map((c) => c.name).join('、')}` : '收藏到收藏夹';
  btn.setAttribute('aria-label', done ? `已收藏在${cols.map((c) => c.name).join('、')}` : '收藏到收藏夹');
}

function chipsFor(e) {
  const cols = LIB ? LIB.collectionsOf(e) : [];
  return cols.map((c) =>
    `<span class="pop-col-chip"><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span>`
  ).join('');
}

function renderPicker() {
  if (!pickerEl || !pickerEntry) return;
  const cols = LIB.collections();
  const member = new Set(LIB.collectionsOf(pickerEntry).map((c) => c.id));
  const list = pickerEl.querySelector('.cp-list');
  list.innerHTML = cols.length
    ? cols.map((c) =>
      `<label class="cp-opt">`
      + `<input type="checkbox" data-col="${esc(c.id)}"${member.has(c.id) ? ' checked' : ''}>`
      + `<i class="cp-dot" style="background:${esc(c.color)}"></i>`
      + `<span>${esc(c.name)}</span><em>${c.poi_ids.length}</em></label>`).join('')
    : '<p class="cp-empty">还没有收藏夹，新建一个吧。</p>';
  list.querySelectorAll('input[data-col]').forEach((input) => {
    input.addEventListener('change', () => {
      try {
        LIB.setMembership(pickerEntry, MAP_ID, DATA && DATA.city, input.dataset.col, input.checked);
      } catch (err) {
        input.checked = !input.checked;
        banner(err.message, true);
      }
      afterMembershipChange(pickerEntry);
      const remove = pickerEl.querySelector('.cp-remove');
      if (remove) remove.hidden = !LIB.collectionsOf(pickerEntry).length;
    });
  });
  const remove = pickerEl.querySelector('.cp-remove');
  if (remove) remove.hidden = !member.size;
}

function positionPicker() {
  if (!pickerEl || pickerEl.hidden) return;
  if (isMobileLayout()) {
    pickerEl.classList.add('mobile');
    pickerEl.style.left = '';
    pickerEl.style.top = '';
    return;
  }
  pickerEl.classList.remove('mobile');
  const rect = pickerAnchor.getBoundingClientRect();
  const width = pickerEl.offsetWidth || 280;
  const height = pickerEl.offsetHeight || 300;
  let left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.right - width));
  let top = rect.bottom + 8;
  if (top + height > window.innerHeight - 12) top = Math.max(12, rect.top - height - 8);
  pickerEl.style.left = `${left}px`;
  pickerEl.style.top = `${top}px`;
}

function closePicker() {
  if (!pickerEl) return;
  pickerEl.hidden = true;
  pickerEntry = null;
  pickerAnchor = null;
}

function ensurePicker() {
  if (pickerEl) return pickerEl;
  pickerEl = document.createElement('div');
  pickerEl.className = 'collection-picker';
  pickerEl.hidden = true;
  pickerEl.innerHTML = `
    <div class="cp-head"><strong>收藏到</strong><button class="cp-close" type="button" aria-label="关闭">×</button></div>
    <div class="cp-list"></div>
    <div class="cp-new">
      <input class="cp-input" type="text" maxlength="40" placeholder="新建收藏夹名称">
      <button class="cp-create" type="button">新建</button>
    </div>
    <button class="cp-remove" type="button">从所有收藏夹移除</button>`;
  document.body.appendChild(pickerEl);
  pickerEl.addEventListener('click', (ev) => ev.stopPropagation());
  pickerEl.querySelector('.cp-close').addEventListener('click', closePicker);
  pickerEl.querySelector('.cp-create').addEventListener('click', createFromPicker);
  pickerEl.querySelector('.cp-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      createFromPicker();
    }
  });
  pickerEl.querySelector('.cp-remove').addEventListener('click', () => {
    if (!pickerEntry) return;
    LIB.removeEverywhere(pickerEntry);
    renderPicker();
    afterMembershipChange(pickerEntry);
  });
  document.addEventListener('click', (ev) => {
    if (!pickerEl || pickerEl.hidden) return;
    if (pickerEl.contains(ev.target)) return;
    if (pickerAnchor && pickerAnchor.contains(ev.target)) return;
    closePicker();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closePicker();
  });
  window.addEventListener('resize', positionPicker);
  return pickerEl;
}

function openCollectionPicker(e, anchor) {
  if (!LIB) return;
  if (!LIB.collections().length) LIB.createCollection('默认收藏');
  if (pickerEl && !pickerEl.hidden && pickerEntry
      && LIB.placeId(pickerEntry) === LIB.placeId(e) && pickerAnchor === anchor) {
    closePicker();
    return;
  }
  pickerEntry = e;
  pickerAnchor = anchor;
  ensurePicker();
  renderPicker();
  pickerEl.hidden = false;
  positionPicker();
}

function createFromPicker() {
  if (!pickerEl || !pickerEntry) return;
  const input = pickerEl.querySelector('.cp-input');
  const name = input.value.trim();
  if (!name) {
    input.focus();
    return;
  }
  try {
    const col = LIB.createCollection(name);
    LIB.setMembership(pickerEntry, MAP_ID, DATA && DATA.city, col.id, true);
  } catch (err) {
    banner(err.message, true);
    return;
  }
  input.value = '';
  renderPicker();
  afterMembershipChange(pickerEntry);
}

function afterMembershipChange(e) {
  updateCollectedStat();
  refreshMarks(e);
  if (pickerEntry && LIB.placeId(pickerEntry) === LIB.placeId(e)) renderPicker();
}

function renderPopupCollections(e, root) {
  const host = root && root.querySelector('.pop-cols');
  if (!host) return;
  const cols = LIB ? LIB.collectionsOf(e) : [];
  host.innerHTML = `<div class="pop-col-title">收藏夹</div>`
    + (cols.length
      ? `<div class="pop-col-chips">${chipsFor(e)}</div>`
      : '<div class="muted">还未收藏</div>')
    + `<button class="pop-col-edit" type="button">${cols.length ? '编辑收藏夹' : '收藏到…'}</button>`;
  host.querySelector('.pop-col-edit').addEventListener('click', (ev) => {
    ev.stopPropagation();
    openCollectionPicker(e, ev.currentTarget);
  });
}

function refreshPopupCollections(e) {
  if (!openPopupEntry || LIB.placeId(openPopupEntry) !== LIB.placeId(e)) return;
  const popup = document.querySelector('.leaflet-popup');
  if (popup) renderPopupCollections(e, popup);
}

function updateDetailCollect(e) {
  if (!detailEntry || LIB.placeId(detailEntry) !== LIB.placeId(e)) return;
  const panel = document.getElementById('detail');
  if (!panel) return;
  const cols = LIB ? LIB.collectionsOf(e) : [];
  const host = panel.querySelector('.detail-cols');
  if (host) {
    host.innerHTML = cols.length
      ? `<div class="pop-col-chips">${chipsFor(e)}</div>`
      : '<span class="muted">还未收藏</span>';
  }
  const btn = panel.querySelector('.detail-collect');
  if (btn) {
    btn.textContent = cols.length ? `★ 收藏夹 (${cols.length})` : '☆ 收藏到收藏夹';
    btn.classList.toggle('done', cols.length > 0);
  }
}

function refreshSelectionUI() {
  allEntries.forEach((e) => {
    const on = selected.has(LIB.placeId(e));
    const row = document.querySelector(`.spot-row[data-eid="${e.id}"]`);
    if (row) {
      row.classList.toggle('selected', on);
      const box = row.querySelector('.sel');
      if (box) box.classList.toggle('on', on);
    }
    const marker = markers[e.id];
    const el = marker && marker.getElement();
    if (el) el.classList.toggle('selected', on);
  });
  const info = document.getElementById('selectInfo');
  if (info) info.textContent = `已选 ${selected.size} 个`;
  const add = document.getElementById('selectAdd');
  if (add) add.disabled = selected.size === 0;
}

function setSelectMode(on) {
  selectMode = !!on;
  if (selectMode) closePicker();
  document.body.classList.toggle('select-mode', selectMode);
  const btn = document.getElementById('selectBtn');
  if (btn) {
    btn.textContent = selectMode ? '退出选择' : '选择地点';
    btn.classList.toggle('active', selectMode);
  }
  const bar = document.getElementById('selectBar');
  if (bar) bar.hidden = !selectMode;
  if (!selectMode) selected.clear();
  allEntries.forEach((e) => {
    const marker = markers[e.id];
    if (!marker) return;
    if (selectMode) marker.unbindPopup();
    else marker.bindPopup(popupHtml(e), { maxWidth: 320 });
  });
  if (selectMode && isMobileLayout()) setSheet('half');
  refreshSelectionUI();
}

function toggleSelect(e) {
  const id = LIB.placeId(e);
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
  refreshSelectionUI();
}

function openCollectionDialog() {
  const dlg = document.getElementById('collectionDialog');
  const list = document.getElementById('collectionList');
  if (!dlg || !list || !selected.size) return;
  if (!LIB.collections().length) LIB.createCollection('默认收藏');
  const cols = LIB.collections();
  const options = cols.map((c, i) =>
    `<label class="col-opt"><input type="checkbox" name="col" value="${esc(c.id)}"${i === 0 ? ' checked' : ''}>`
    + `<i class="cp-dot" style="background:${esc(c.color)}"></i>`
    + `<span>${esc(c.name)}</span><em>${c.poi_ids.length}</em></label>`);
  options.push('<label class="col-opt"><input type="checkbox" name="col" value="__new__">'
    + '<span>新建收藏夹</span></label>');
  list.innerHTML = options.join('');
  const nameInput = document.getElementById('newCollectionName');
  if (nameInput) nameInput.value = '';
  if (!cols.length) {
    const first = list.querySelector('input[value="__new__"]');
    if (first) first.checked = true;
  }
  const syncNew = () => {
    const fresh = list.querySelector('input[value="__new__"]');
    if (nameInput) nameInput.classList.toggle('show', !!fresh && fresh.checked);
  };
  list.querySelectorAll('input[name="col"]').forEach((r) => r.addEventListener('change', syncNew));
  syncNew();
  dlg.showModal();
}

function confirmAddToCollection() {
  const dlg = document.getElementById('collectionDialog');
  const list = document.getElementById('collectionList');
  if (!dlg || !list) return;
  const checked = [...list.querySelectorAll('input[name="col"]:checked')].map((i) => i.value);
  const nameInput = document.getElementById('newCollectionName');
  const useNew = checked.includes('__new__');
  let newName = '';
  if (useNew) {
    newName = nameInput ? nameInput.value.trim() : '';
    if (!newName) {
      if (nameInput) nameInput.focus();
      return;
    }
  }
  const targets = checked.filter((v) => v !== '__new__');
  if (!targets.length && !useNew) {
    banner('请至少选择一个收藏夹', true);
    return;
  }
  const entries = allEntries.filter((e) => selected.has(LIB.placeId(e)));
  const ids = [...new Set(entries.map((e) => LIB.placeId(e)))];
  LIB.upsertMany(entries, MAP_ID, DATA && DATA.city);
  if (useNew) targets.push(LIB.createCollection(newName).id);
  targets.forEach((id) => LIB.addToCollection(ids, id));
  dlg.close();
  setSelectMode(false);
  updateCollectedStat();
  entries.forEach((e) => refreshMarks(e));
  const names = targets.map((id) => LIB.collection(id)?.name).filter(Boolean);
  banner(`已把 ${ids.length} 个地点加入「${names.join('、')}」`, true);
}

function setupCollectTools() {
  const selectBtn = document.getElementById('selectBtn');
  if (selectBtn) selectBtn.addEventListener('click', () => setSelectMode(!selectMode));
  const cancel = document.getElementById('selectCancel');
  if (cancel) cancel.addEventListener('click', () => setSelectMode(false));
  const add = document.getElementById('selectAdd');
  if (add) add.addEventListener('click', openCollectionDialog);
  const dlgCancel = document.getElementById('collectionCancel');
  if (dlgCancel) dlgCancel.addEventListener('click', () => document.getElementById('collectionDialog').close());
  const dlgOk = document.getElementById('collectionConfirm');
  if (dlgOk) dlgOk.addEventListener('click', confirmAddToCollection);
  if (LIB) LIB.bindIO('#libExport', '#libImport');
}

function banner(text, autoHide) {
  const el = $('#banner');
  el.textContent = text;
  el.hidden = false;
  if (banner._timer) clearTimeout(banner._timer);
  if (autoHide) banner._timer = setTimeout(() => { el.hidden = true; }, 4000);
}

function renderHeader() {
  document.title = (DATA.city ? DATA.city + ' · ' : '') + '攻略地图';
  $('#title').textContent = DATA.title || (DATA.city + ' 攻略地图');
  $('#city').textContent = DATA.city ? '城市：' + DATA.city : '';
  $('#source').textContent = DATA.source ? '来源：' + DATA.source : '';
  $('#source').title = DATA.source || '';

  const s = DATA.stats;
  $('#stats').innerHTML =
    `<span class="chip"><b>${s.located}</b> / ${s.total} 个地点</span>` +
    `<span class="chip"><b>${s.groups}</b> ${DATA.group_mode === 'category' ? '个类别' : '片区域'}</span>` +
    (s.pending ? `<span class="chip"><b>${s.pending}</b> 个未定位</span>` : '') +
    `<span class="chip" id="collectedStat" title="收藏到收藏夹，可在收藏地图里统一查看"><b>0</b> / ${s.total} 已收藏</span>`;
  updateCollectedStat();

  const counts = {};
  allEntries.forEach((e) => { counts[e.category] = (counts[e.category] || 0) + 1; });
  const cats = [...new Set(allEntries.map((e) => e.category))];
  $('#legend').innerHTML = cats.map((c) => {
    const slug = (DATA.cat_slug && DATA.cat_slug[c]) || 'other';
    const icon = (DATA.category_icons && DATA.category_icons[c]) || 'maki:marker';
    return `<span>${legendIcon(icon, slug)}${esc(c)} <b>${counts[c]}</b></span>`;
  }).join('');

  const topCity = document.getElementById('topCity');
  if (topCity) topCity.textContent = DATA.city ? `${DATA.city} · 攻略地图` : '攻略地图';
  const mini = document.getElementById('sheetMini');
  if (mini) mini.textContent = `${allEntries.length} 个地点`;
}

function renderGroups() {
  const root = $('#groups');
  root.innerHTML = '';
  DATA.groups.forEach((g, index) => {
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.dataset.category = g.category;
    const h = document.createElement('h2');
    const gslug = (DATA.cat_slug && DATA.cat_slug[g.category]) || 'other';
    const gicon = (DATA.category_icons && DATA.category_icons[g.category]) || 'maki:marker';
    const listId = `group-${index}`;
    const collapsed = collapsedGroups.has(g.category);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'group-toggle';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-controls', listId);
    toggle.title = collapsed ? '展开地点列表' : '收起地点列表';
    toggle.setAttribute('aria-label', `${toggle.title}：${g.title}`);
    toggle.innerHTML = `<span class="g-name">${legendIcon(gicon, gslug)}${esc(g.title)}</span>`
      + `<span class="g-right"><em>${g.entries.length}</em><span class="chev" aria-hidden="true"></span></span>`;
    h.appendChild(toggle);
    sec.appendChild(h);

    const list = document.createElement('div');
    list.className = 'group-list';
    list.id = listId;
    list.hidden = collapsed;
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      list.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.title = open ? '收起地点列表' : '展开地点列表';
      toggle.setAttribute('aria-label', `${toggle.title}：${g.title}`);
      if (open) collapsedGroups.delete(g.category);
      else collapsedGroups.add(g.category);
      try {
        localStorage.setItem(GROUP_KEY, JSON.stringify([...collapsedGroups]));
      } catch (e) {}
    });
    g.entries.forEach((e) => {
      const row = document.createElement('div');
      row.className = 'spot-row';
      row.dataset.eid = e.id;

      const sel = document.createElement('span');
      sel.className = 'sel';
      sel.setAttribute('aria-hidden', 'true');

      const btn = document.createElement('button');
      btn.className = 'spot';
      btn.dataset.id = e.id;
      const sub = e.subtype && e.subtype !== e.category ? e.subtype + ' · ' : '';
      btn.innerHTML =
        pinHtml(e) +
        `<span class="spot-text"><strong>${esc(e.name)}</strong>` +
        `<small>${esc(sub + (e.address || e.adname || ''))}</small></span>`;
      btn.addEventListener('click', () => {
        if (selectMode) toggleSelect(e);
        else focusSpot(e.id);
      });

      const amap = document.createElement('a');
      amap.className = 'amap-mini';
      amap.href = amapUrl(e);
      amap.target = '_blank';
      amap.rel = 'noopener';
      amap.textContent = '高德';
      amap.title = '在高德打开；详情页点星收藏';
      amap.addEventListener('click', (ev) => ev.stopPropagation());

      const mark = document.createElement('button');
      mark.type = 'button';
      mark.className = 'mark';
      updateMarkButton(mark, e);
      mark.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openCollectionPicker(e, mark);
      });

      row.append(sel, btn, amap, mark);
      list.appendChild(row);
    });
    sec.appendChild(list);
    root.appendChild(sec);
  });

  const box = $('#pending');
  if (DATA.pending.length) {
    box.className = 'pending';
    box.innerHTML = '<h2>未定位</h2>' + DATA.pending.map((p) =>
      `<p><strong>${esc(p.name)}</strong> — ${esc(p.reason || '高德未搜到')}</p>`
    ).join('');
  } else {
    box.className = '';
    box.innerHTML = '';
  }
}

function popupHtml(e) {
  const original = e.original_name && e.original_name !== e.name
    ? `<div class="muted">攻略里叫「${esc(e.original_name)}」</div>` : '';
  const note = e.note ? `<div class="note">${esc(e.note)}</div>` : '';
  const link = (e.poi_id || e.link)
    ? `<a class="link" href="${esc(amapUrl(e))}" target="_blank" rel="noopener">在高德打开 →</a>`
      + `<div class="muted" style="font-size:11px;margin-top:4px">打开后点详情页的收藏星标</div>`
    : '';
  return `<div class="pop">
    <div class="pop-top">
      ${pinHtml(e)}
      <div><h3>${esc(e.name)}</h3>${original}</div>
    </div>
    <div class="tag">${esc(e.category)}${e.subtype && e.subtype !== e.category ? ' · ' + esc(e.subtype) : ''}</div>
    <div class="addr">${esc(e.address || e.adname || '')}</div>
    ${note}${link}
    <div class="pop-cols"></div>
    <div class="note-host"></div>
  </div>`;
}

function initMap() {
  if (typeof L === 'undefined') {
    banner('地图库未能加载，当前只能查看左侧列表。请检查网络后刷新。');
    return;
  }
  map = L.map('map', {
    zoomControl: true,
    scrollWheelZoom: false,
    touchZoom: false,
    zoomSnap: 0.1,
  })
    .setView(DATA.center || [23.1291, 113.2644], 11);

  const gaode = L.tileLayer(
    'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    { subdomains: '1234', maxZoom: 19, attribution: '© 高德地图' }
  );
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap contributors'
  });
  gaode.addTo(map);
  L.control.layers({ '高德地图': gaode, 'OpenStreetMap': osm }).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  allEntries.forEach((e) => {
    const icon = L.divIcon({
      className: 'pin-wrap',
      html: pinHtml(e),
      iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -18]
    });
    const marker = L.marker([e.lat, e.lng], { icon, title: e.name }).addTo(map);
    marker.bindPopup(popupHtml(e), { maxWidth: 320 });
    marker.on('popupopen', (ev) => {
      openPopupEntry = e;
      const el = ev.popup.getElement();
      const host = el?.querySelector('.note-host');
      if (host && window.PlaceNotes) window.PlaceNotes.mount(host, noteKey(e));
      if (el) renderPopupCollections(e, el);
    });
    marker.on('popupclose', () => {
      if (openPopupEntry && LIB.placeId(openPopupEntry) === LIB.placeId(e)) openPopupEntry = null;
    });
    marker.on('click', () => {
      if (selectMode) {
        toggleSelect(e);
        return;
      }
      if (isMobileLayout()) {
        marker.closePopup();
        openDetail(e);
        return;
      }
      const btn = document.querySelector(`.spot[data-id="${e.id}"]`);
      if (btn) btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    markers[e.id] = marker;
  });

  if (allEntries.length) {
    const bounds = L.latLngBounds(allEntries.map((e) => [e.lat, e.lng]));
    const fitOptions = isMobileLayout()
      ? { paddingBottomRight: [0, sheetHeights().half] }
      : {};
    map.fitBounds(bounds.pad(0.16), fitOptions);
  } else {
    banner('暂无可定位地点，左侧保留来源和未定位项。');
  }
}

function setupTwoFingerGestures() {
  if (!map) return;
  const container = map.getContainer();
  let gesture = null;

  ['gesturestart', 'gesturechange', 'gestureend'].forEach((type) => {
    container.addEventListener(type, (ev) => ev.preventDefault(), { passive: false });
  });

  const measure = (touches) => {
    const a = touches[0];
    const b = touches[1];
    return {
      dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
    };
  };

  container.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) return;
    const { dist, mid } = measure(e.touches);
    gesture = { mode: null, startDist: dist, startZoom: map.getZoom(), lastMid: mid };
    map.dragging.disable();
  }, { passive: true });

  container.addEventListener('touchmove', (e) => {
    if (!gesture || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const { dist, mid } = measure(e.touches);
    const scale = dist / gesture.startDist;

    if (!gesture.mode) {
      const moved = Math.hypot(mid.x - gesture.lastMid.x, mid.y - gesture.lastMid.y);
      if (Math.abs(scale - 1) > 0.18) gesture.mode = 'zoom';
      else if (moved > 8) gesture.mode = 'pan';
      else return;
    }

    if (gesture.mode === 'pan') {
      map.panBy([gesture.lastMid.x - mid.x, gesture.lastMid.y - mid.y], { animate: false });
    } else {
      const zoom = gesture.startZoom + Math.log2(scale);
      const pin = map.containerPointToLatLng(L.point(mid.x, mid.y));
      map.setZoomAround(pin, zoom, { animate: false });
    }
    gesture.lastMid = mid;
  }, { passive: false });

  const finish = (e) => {
    if (!gesture) return;
    if (!e.touches || e.touches.length < 2) {
      gesture = null;
      map.dragging.enable();
    }
  };
  container.addEventListener('touchend', finish);
  container.addEventListener('touchcancel', finish);
}

function setupWheelGestures() {
  if (!map) return;
  const container = map.getContainer();
  let gestureZoom = null;

  container.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) {
      const pin = map.mouseEventToLatLng(ev);
      map.setZoomAround(pin, map.getZoom() - ev.deltaY * 0.02, { animate: false });
      return;
    }
    map.panBy([ev.deltaX, ev.deltaY], { animate: false });
  }, { passive: false });

  container.addEventListener('gesturestart', (ev) => {
    if (isMobileLayout()) return;
    ev.preventDefault();
    gestureZoom = map.getZoom();
  }, { passive: false });
  container.addEventListener('gesturechange', (ev) => {
    if (isMobileLayout()) return;
    ev.preventDefault();
    if (gestureZoom == null) return;
    map.setZoomAround(map.getCenter(), gestureZoom + Math.log2(ev.scale), { animate: false });
  }, { passive: false });
  container.addEventListener('gestureend', (ev) => {
    if (isMobileLayout()) return;
    ev.preventDefault();
    gestureZoom = null;
  }, { passive: false });
}

function focusSpot(id) {
  const e = allEntries.find((x) => x.id === id);
  if (!e) return;
  if (isMobileLayout()) {
    openDetail(e);
    return;
  }
  if (map && markers[id]) {
    map.panTo([e.lat, e.lng], { animate: true, duration: 0.45 });
    markers[id].openPopup();
  } else {
    banner('地图未加载，无法定位。');
  }
}

function refreshMarks(e) {
  document.querySelectorAll(`.spot-row[data-eid="${e.id}"] .mark`).forEach((mark) => {
    updateMarkButton(mark, e);
  });
  updateDetailCollect(e);
  refreshPopupCollections(e);
}

function detailHtml(e) {
  const original = e.original_name && e.original_name !== e.name
    ? `<div class="muted">攻略里叫「${esc(e.original_name)}」</div>` : '';
  const note = e.note ? `<div class="note">${esc(e.note)}</div>` : '';
  const link = (e.poi_id || e.link)
    ? `<a class="detail-link" href="${esc(amapUrl(e))}" target="_blank" rel="noopener">在高德打开 →</a>`
    : '';
  const cols = LIB ? LIB.collectionsOf(e) : [];
  return `<button class="detail-back" type="button">← 返回列表</button>
    <div class="detail-top">
      ${pinHtml(e)}
      <div><h3>${esc(e.name)}</h3>${original}</div>
    </div>
    <div class="tag">${esc(e.category)}${e.subtype && e.subtype !== e.category ? ' · ' + esc(e.subtype) : ''}</div>
    <div class="addr">${esc(e.address || e.adname || '')}</div>
    ${note}
    <div class="detail-cols">${cols.length
      ? `<div class="pop-col-chips">${chipsFor(e)}</div>`
      : '<span class="muted">还未收藏</span>'}</div>
    <div class="detail-actions">
      ${link}
      <button class="detail-collect${cols.length ? ' done' : ''}" type="button">${cols.length ? `★ 收藏夹 (${cols.length})` : '☆ 收藏到收藏夹'}</button>
    </div>
    <div class="detail-hint">点高德详情页的星标可同步到高德账号；这里的收藏存进全局收藏夹，可在收藏地图查看。</div>
    <div class="note-host"></div>`;
}

function focusOn(e) {
  if (!map) return;
  const zoom = map.getZoom();
  const point = map.project(L.latLng(e.lat, e.lng), zoom);
  if (!isMobileLayout()) {
    map.panTo([e.lat, e.lng], { animate: true, duration: 0.45 });
    if (markers[e.id]) markers[e.id].openPopup();
    return;
  }
  if (markers[e.id]) markers[e.id].closePopup();
  const offset = Math.round(viewportHeight() * 0.22);
  const center = map.unproject(point.add([0, offset]), zoom);
  map.panTo(center, { animate: true, duration: 0.45 });
}

function openDetail(e) {
  const panel = document.getElementById('detail');
  if (!panel) return;
  detailEntry = e;
  panel.innerHTML = detailHtml(e);
  panel.hidden = false;
  sidebarEl.classList.add('detail-mode');
  setSheet('half');
  panel.querySelector('.detail-back')?.addEventListener('click', () => closeDetail());
  const collectBtn = panel.querySelector('.detail-collect');
  if (collectBtn) {
    collectBtn.addEventListener('click', () => openCollectionPicker(e, collectBtn));
  }
  const noteHost = panel.querySelector('.note-host');
  if (noteHost && window.PlaceNotes) window.PlaceNotes.mount(noteHost, noteKey(e));
  focusOn(e);
}

function closeDetail(silent) {
  const panel = document.getElementById('detail');
  if (panel) {
    panel.hidden = true;
    panel.innerHTML = '';
  }
  if (sidebarEl) sidebarEl.classList.remove('detail-mode');
  detailEntry = null;
  if (!silent && isMobileLayout()) setSheet('half');
}

function geoMessage(text, isError) {
  const el = $('#geoMsg');
  el.textContent = text;
  el.className = 'geo-msg' + (isError ? ' error' : '');
  el.hidden = false;
  clearTimeout(geoMessage._timer);
  geoMessage._timer = setTimeout(() => { el.hidden = true; }, isError ? 8000 : 3500);
}

function setUserLocation(lat, lng, accuracy, label) {
  if (!map) return;
  const latlng = [lat, lng];
  if (accuracy && accuracy > 0) {
    if (!userCircle) {
      userCircle = L.circle(latlng, {
        radius: accuracy, color: '#2f6fed', weight: 1,
        fillColor: '#2f6fed', fillOpacity: 0.12,
      }).addTo(map);
    } else {
      userCircle.setLatLng(latlng);
      userCircle.setRadius(accuracy);
    }
    if (userCircle.bringToBack) userCircle.bringToBack();
  }
  if (!userMarker) {
    userMarker = L.circleMarker(latlng, {
      radius: 8, color: '#fff', weight: 3,
      fillColor: '#2f6fed', fillOpacity: 1,
    }).addTo(map);
    userMarker.bindTooltip('我的位置', { direction: 'top' });
  } else {
    userMarker.setLatLng(latlng);
  }
  if (userMarker.bringToFront) userMarker.bringToFront();
  map.flyTo(latlng, Math.max(map.getZoom(), 15), { duration: 0.6 });
  geoMessage(label || '已定位到当前位置', false);
}

function locateMe() {
  const btn = $('#locateBtn');
  if (!map) {
    geoMessage('地图未加载，无法显示位置。', true);
    return;
  }
  if (!navigator.geolocation) {
    geoMessage('浏览器不支持定位。', true);
    return;
  }
  if (!window.isSecureContext) {
    geoMessage('当前地址不是 HTTPS / localhost，浏览器不允许定位。请使用 HTTPS 地址。', true);
    return;
  }
  btn.disabled = true;
  btn.textContent = '定位中…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      setUserLocation(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      btn.disabled = false;
      btn.textContent = '定位我';
    },
    (err) => {
      geoMessage('定位失败：' + err.message + '。请在浏览器设置里允许位置权限。', true);
      btn.disabled = false;
      btn.textContent = '定位我';
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
}

function setupGeolocation() {
  $('#locateBtn').addEventListener('click', locateMe);
  const query = new URLSearchParams(location.search);
  const lat = parseFloat(query.get('lat'));
  const lng = parseFloat(query.get('lng'));
  const acc = parseFloat(query.get('acc'));
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    setUserLocation(lat, lng, Number.isFinite(acc) ? acc : 0, '已按链接坐标定位');
  }
}

function setupSearch() {
  const input = $('#search');
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    document.querySelectorAll('.group').forEach((group) => {
      let visible = 0;
      group.querySelectorAll('.spot').forEach((spot) => {
        const hit = !q || spot.textContent.toLowerCase().includes(q);
        spot.style.display = hit ? '' : 'none';
        if (hit) visible += 1;
      });
      group.style.display = visible ? '' : 'none';
      const list = group.querySelector('.group-list');
      const toggle = group.querySelector('.group-toggle');
      if (list && toggle && visible) {
        if (q) {
          list.hidden = false;
          toggle.setAttribute('aria-expanded', 'true');
        } else {
          const collapsed = collapsedGroups.has(group.dataset.category || '');
          list.hidden = collapsed;
          toggle.setAttribute('aria-expanded', String(!collapsed));
        }
      }
    });
    allEntries.forEach((e) => {
      const text = [e.name, e.original_name, e.address, e.adname, e.category, e.subtype]
        .join(' ').toLowerCase();
      const hit = !q || text.includes(q);
      if (markers[e.id]) markers[e.id].setOpacity(hit ? 1 : 0.18);
    });
  });
}

function fail(message) {
  const title = document.getElementById('title');
  if (title) title.textContent = '地图加载失败';
  const groups = document.getElementById('groups');
  if (groups) groups.innerHTML = `<p class="load-error">${message}<br><a href="./">返回地图库</a></p>`;
  banner(message);
}

async function loadSiteMeta() {
  const el = document.getElementById('dataSource');
  if (!el) return;
  let index = null;
  try {
    const res = await fetch('data/index.json', { cache: 'no-cache' });
    if (res.ok) index = await res.json();
  } catch (e) {}
  const updated = DATA.generated ? ` · 生成于 ${esc(DATA.generated)}` : '';
  if (index && index.repo_url) {
    el.innerHTML = `数据来源：<a href="${esc(index.repo_url)}" target="_blank" rel="noopener">GitHub</a>${updated}`;
  } else {
    el.textContent = `本地预览${DATA.generated ? ' · 生成于 ' + DATA.generated : ''}`;
  }
}

async function boot() {
  if (!MAP_ID) {
    location.replace('./');
    return;
  }
  try {
    const res = await fetch(`data/maps/${encodeURIComponent(MAP_ID)}.json`, { cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(res.status === 404 ? '没有找到这张地图' : `请求失败（HTTP ${res.status}）`);
    }
    DATA = await res.json();
  } catch (err) {
    fail(`地图「${esc(MAP_ID)}」加载失败：${esc(err.message)}。`);
    return;
  }

  DATA.groups = DATA.groups || [];
  DATA.pending = DATA.pending || [];
  DATA.stats = DATA.stats || { total: 0, located: 0, groups: 0, pending: 0 };
  DATA.cat_slug = DATA.cat_slug || {};
  DATA.groups.forEach((g) => (g.entries || []).forEach((e) => allEntries.push(e)));

  if (LIB) {
    let hydrated = false;
    allEntries.forEach((e) => {
      if (LIB.get().places[LIB.placeId(e)]) {
        LIB.upsert(e, MAP_ID, DATA.city);
        hydrated = true;
      }
    });
    if (hydrated) LIB.save();
  }

  renderHeader();
  renderGroups();
  setupSearch();
  setupCollectTools();
  initMap();
  setupTwoFingerGestures();
  setupWheelGestures();
  setupSheet();
  applyLayout();
  setupGeolocation();
  loadSiteMeta();
  if (migratedCount > 0) {
    banner(`已把 ${migratedCount} 个旧收藏迁移到「默认收藏」`, true);
  }
}

window.addEventListener('resize', () => {
  if (!isMobileLayout() || sheetDrag) return;
  setSheet(sheetState);
});
if (MOBILE_Q.addEventListener) MOBILE_Q.addEventListener('change', applyLayout);

boot();
