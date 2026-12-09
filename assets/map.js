/* 单张攻略地图：地图、列表、详情与收藏。 */
const { esc, $, isMobileLayout, filterChip, spatialOrder } = window.TravelCore;
const { pinHtml, legendIcon } = window.TravelCategories;
const { amapUrl } = window.TravelData;
const IS_MOBILE = window.TravelCore.isMobileDevice;

const params = new URLSearchParams(location.search);
const FROM_TAB = params.get('from');
if (FROM_TAB === 'collections' || FROM_TAB === 'routes') {
  const back = document.querySelector('.map-back');
  if (back) back.href = `maps.html?tab=${FROM_TAB}`;
}
const EMBEDDED_DATA = window.__MAP_DATA__ || null;
let MAP_ID = window.__MAP_ID__ || params.get('id') || (EMBEDDED_DATA && EMBEDDED_DATA.id) || null;
const LOCAL_ID = MAP_ID && MAP_ID.indexOf('local:') === 0 ? MAP_ID.slice(6) : null;
const STANDALONE = !!window.__STANDALONE__;
const GROUP_KEY = `travel-groups-collapsed:${MAP_ID}`;
let collapsedGroups = new Set();
try {
  collapsedGroups = new Set(JSON.parse(localStorage.getItem(GROUP_KEY) || '[]'));
} catch (e) {
  collapsedGroups = new Set();
}

const LIB = window.TravelLibrary;
let migratedCount = 0;
try { migratedCount = LIB ? LIB.migrateLegacy() : 0; } catch (e) { migratedCount = 0; }

let DATA = null;
let map = null;
let geo = null;
const markers = {};
const allEntries = [];
const entryNumbers = new Map();
const routeAltIds = new Set();
let routeLayer = null;

const sidebarEl = document.getElementById('sidebar');
const sheetBar = document.getElementById('sheetBar');
const sheet = window.TravelSheet.create({
  sidebar: sidebarEl,
  handle: sheetBar,
  peers: ['sheet-peek', 'detail-mode', 'dragging'],
  onDesktop: () => closeDetail(true),
  onLayout: () => { if (map) setTimeout(() => map.invalidateSize(), 80); },
});

let detailEntry = null;
let selectMode = false;
const selected = new Set();
const activeCats = new Set();
let pickerEl = null;
let pickerEntry = null;
let pickerAnchor = null;
let openPopupEntry = null;

function isCollected(e) { return !!LIB && LIB.isCollected(e); }

function noteKey(e) {
  if (e && e.note_key) return e.note_key;
  const id = LIB ? LIB.placeId(e) : (e.poi_id || e.name);
  return `${MAP_ID}:${id}`;
}

function placeAmapUrl(e) {
  return amapUrl(e, { native: IS_MOBILE });
}

function updateCollectedStat() {
  const el = document.getElementById('collectedStat');
  if (!el) return;
  const done = allEntries.filter((e) => isCollected(e)).length;
  el.innerHTML = `<b>${done}</b> / ${allEntries.length} 已收藏`;
}

function updateMarkButton(btn, e) {
  if (!btn) return;
  const cols = LIB ? LIB.collectionsOf(e) : [];
  const real = LIB ? LIB.realCollectionsOf(e) : [];
  const done = cols.length > 0;
  btn.innerHTML = window.TravelCollectionsUI.starLabel(real.length, done);
  btn.classList.toggle('done', done);
  const names = (real.length ? real : cols).map((c) => c.name).join('、');
  btn.title = done ? `已收藏：${names}` : '收藏到收藏夹';
  btn.setAttribute('aria-label', done ? `已收藏在${names}` : '收藏到收藏夹');
}

function chipsFor(e) {
  const cols = LIB ? LIB.collectionsOf(e) : [];
  const real = LIB ? LIB.realCollectionsOf(e) : [];
  return window.TravelCollectionsUI.chips(real.length ? real : cols, 'popover');
}

function renderPicker() {
  if (!pickerEl || !pickerEntry) return;
  const cols = LIB.collections().filter((c) => !LIB.isDefaultCollection(c));
  const list = pickerEl.querySelector('.cp-list');
  list.innerHTML = cols.length
    ? window.TravelCollectionsUI.listHtml(LIB, pickerEntry, { variant: 'popover' })
    : '<p class="cp-empty">还没有收藏夹，新建一个吧。</p>';
  window.TravelCollectionsUI.bindList(list, {
    lib: LIB,
    place: pickerEntry,
    sourceMap: MAP_ID,
    city: DATA && DATA.city,
    onError: (err) => banner(err.message, true),
    onChange: () => afterMembershipChange(pickerEntry),
  });
  const remove = pickerEl.querySelector('.cp-remove');
  if (remove) remove.hidden = !LIB.collectionsOf(pickerEntry).length;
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
  const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.right - width));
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
  window.TravelCollectionsUI.ensureDefault(LIB);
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
  host.innerHTML = '<div class="pop-col-title">收藏夹</div>'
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
    host.hidden = !cols.length;
    host.innerHTML = cols.length ? `<div class="pop-col-chips">${chipsFor(e)}</div>` : '';
  }
  const btn = panel.querySelector('.detail-star');
  if (btn) {
    btn.textContent = cols.length ? '★' : '☆';
    btn.classList.toggle('done', cols.length > 0);
    btn.setAttribute('aria-label', cols.length ? '已收藏' : '收藏到收藏夹');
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
    btn.textContent = selectMode ? '退出选择' : '选择';
    btn.classList.toggle('active', selectMode);
  }
  const bar = document.getElementById('selectBar');
  if (bar) bar.hidden = !selectMode;
  if (!selectMode) selected.clear();
  allEntries.forEach((e) => {
    const marker = markers[e.id];
    if (!marker) return;
    if (selectMode) marker.unbindPopup();
    else marker.bindPopup(() => popupHtml(e), { maxWidth: 320, autoPan: false });
  });
  if (selectMode && isMobileLayout()) sheet?.set('half');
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
  window.TravelCollectionsUI.ensureDefault(LIB);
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
  const ids = [...new Set(LIB.upsertMany(entries, MAP_ID, DATA && DATA.city))];
  if (useNew) targets.push(LIB.createCollection(newName).id);
  targets.forEach((id) => LIB.addToCollection(ids, id));
  dlg.close();
  setSelectMode(false);
  updateCollectedStat();
  entries.forEach((e) => refreshMarks(e));
  const names = targets.map((id) => LIB.collection(id)?.name).filter(Boolean);
  banner(`已把 ${ids.length} 个地点加入「${names.join('、')}」`, true);
}

async function exportMapHtml(btn) {
  if (!window.TravelExport) {
    banner('导出模块未加载，请刷新页面重试。', true);
    throw new Error('导出模块未加载');
  }
  const label = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '导出中…';
  }
  try {
    await window.TravelExport.download({ data: DATA, id: MAP_ID, title: DATA.title });
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = label;
    }
  }
}

/* 手机端把抽屉头部的操作收进地图右上角「…」菜单，桌面仍用原按钮。 */
function setupMapMenu() {
  window.TravelCore.bindOverflowMenu({
    button: '#mapMenuBtn',
    menu: '#mapMenu',
    source: '.side-top .side-actions > *',
  });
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

  const shareBtn = document.getElementById('shareDataBtn');
  if (shareBtn) {
    if (STANDALONE) {
      shareBtn.hidden = true;
    } else if (window.TravelShare) {
      const shareOpts = {
        htmlExport: () => exportMapHtml(null),
        htmlLabel: '导出当前地图 HTML',
        htmlNote: '把这张攻略地图打包成单文件网页，发给朋友可以直接打开。',
      };
      if (LOCAL_ID && LIB && window.TravelLocalMap) {
        const lm = LIB.localMap(LOCAL_ID);
        if (lm) {
          shareOpts.submitBuild = () => submitLocalMap(lm);
          shareOpts.issueUrl = window.TravelLocalMap.issueUrl(window.__SITE_META__ || null, lm);
          shareOpts.submitNote = '下载地图包后，把文件拖进打开的 GitHub Issue；维护者合并后这张地图就会出现在地图库。';
        }
      }
      TravelShare.bind('#shareDataBtn', shareOpts);
    }
  }

  const addPlaceBtn = document.getElementById('addPlaceBtn');
  if (addPlaceBtn && LOCAL_ID) addPlaceBtn.hidden = true;
  if (addPlaceBtn) {
    addPlaceBtn.addEventListener('click', () => {
      if (!LIB || !window.TravelManualPlace) {
        banner('手动添加模块未加载，请刷新页面重试。', true);
        return;
      }
      if (!LIB.collections().length) LIB.defaultCollection();
      window.TravelManualPlace.open({
        lib: LIB,
        city: DATA.city || '',
        mapAddTarget: !LOCAL_ID && !STANDALONE && !SHARED,
        pickLocation: () => window.TravelManualPlace.pickOnMap(map, '在地图上点一下选择位置'),
        onSaved: (saved, col, opts) => {
          if (opts && opts.addToMap) addPlaceToCurrentMap(saved.id);
          banner(`已加入「${col.name}」，可在我的收藏里继续编辑。`, true);
        },
        onUndo: (item, col, opts) => {
          if (opts && opts.addToMap && LIB.removeMapAddition(MAP_ID, item.id)) {
            location.reload();
            return;
          }
          banner('已撤销添加。', true);
        },
      });
    });
  }
}

function setupLocalTools() {
  if (!LOCAL_ID || !LIB || STANDALONE) return;
  const host = document.querySelector('.side-top .side-actions');
  if (host) {
    const edit = document.createElement('button');
    edit.id = 'editLocalBtn';
    edit.className = 'side-action';
    edit.type = 'button';
    edit.textContent = '编辑地图';
    edit.title = '改名、搜索添加地点或移除地点';
    edit.addEventListener('click', () => {
      if (!window.TravelLocalMapEditor) {
        banner('地图编辑器未加载，请刷新页面重试。', true);
        return;
      }
      window.TravelLocalMapEditor.open({ mapId: LOCAL_ID });
    });
    host.insertBefore(edit, host.firstChild);
  }
  if (!allEntries.length) {
    banner('这张地图还是空的，点「编辑地图」搜索添加地点。');
  }
}

async function submitLocalMap(lm) {
  if (!window.TravelLocalMap) throw new Error('本地地图模块未加载');
  const doc = await window.TravelLocalMap.pack(lm);
  const filename = window.TravelLocalMap.packFileName(lm);
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { filename };
}

function banner(text, autoHide) {
  const el = $('#banner');
  el.textContent = text;
  el.hidden = false;
  if (banner._timer) clearTimeout(banner._timer);
  if (autoHide) banner._timer = setTimeout(() => { el.hidden = true; }, 4000);
}

function entryCategoryKeys(e) {
  const labels = (DATA && DATA.tag_labels) || {};
  const keys = new Set();
  if (e.category) keys.add(e.category);
  (e.tags || []).forEach((tag) => keys.add(labels[tag] || tag));
  return keys;
}

function renderLegend() {
  const legend = $('#legend');
  if (!legend) return;
  const counts = {};
  allEntries.forEach((e) => {
    entryCategoryKeys(e).forEach((cat) => { counts[cat] = (counts[cat] || 0) + 1; });
  });
  const cats = [...new Set(allEntries.flatMap((e) => [...entryCategoryKeys(e)]))];
  const allOn = activeCats.size === 0;
  legend.innerHTML = filterChip({ label: '全部', count: allEntries.length, active: allOn, attrs: { 'data-cat': '' } })
    + cats.map((cat) => {
      const slug = (DATA.cat_slug && DATA.cat_slug[cat]) || 'other';
      const icon = (DATA.category_icons && DATA.category_icons[cat]) || 'maki:marker';
      return filterChip({
        label: cat,
        count: counts[cat],
        active: activeCats.has(cat),
        icon: legendIcon(icon, slug),
        attrs: { 'data-cat': cat },
      });
    }).join('');
}

function renderHeader() {
  document.title = DATA.document_title || ((DATA.city ? DATA.city + ' · ' : '') + '攻略地图');
  $('#title').textContent = DATA.title || (DATA.city + ' 攻略地图');
  $('#city').textContent = DATA.city ? '城市：' + DATA.city : '';
  $('#source').textContent = DATA.source ? '来源：' + DATA.source : '';
  $('#source').title = DATA.source || '';

  const notices = Array.isArray(DATA.notice) ? DATA.notice : (DATA.notice ? [DATA.notice] : []);
  const routeNotes = Array.isArray(DATA.route_notes) ? DATA.route_notes : [];
  const guideBtn = $('#guideBtn');
  if (guideBtn) {
    guideBtn.hidden = !notices.length && !routeNotes.length;
    const icon = (window.TRAVEL_ICONS || {})['iconpark:guide-board'];
    if (icon && !guideBtn.firstChild) {
      guideBtn.innerHTML = `<svg viewBox="${icon.v}" aria-hidden="true">${icon.b}</svg>`;
    }
  }
  const guideDialog = $('#guideDialog');
  if (guideDialog) {
    const sub = $('#guideSub');
    if (sub) sub.textContent = DATA.title || '';
    const noticeSection = $('#guideNoticeSection');
    const noticeList = $('#guideNotice');
    if (noticeSection && noticeList) {
      noticeSection.hidden = !notices.length;
      noticeList.innerHTML = notices.map((item) => `<li>${esc(item)}</li>`).join('');
    }
    const routeSection = $('#guideRouteSection');
    const routeList = $('#guideRoute');
    if (routeSection && routeList) {
      routeSection.hidden = !routeNotes.length;
      routeList.innerHTML = routeNotes.map((item) => `<li>${esc(item)}</li>`).join('');
    }
  }

  renderLegend();

  const topCity = document.getElementById('topCity');
  if (topCity) topCity.textContent = DATA.city ? `${DATA.city} · 攻略地图` : '攻略地图';
  const mini = document.getElementById('sheetMini');
  if (mini) mini.textContent = `${allEntries.length} 个地点`;
}

function setupGuideDialog() {
  const dlg = $('#guideDialog');
  const btn = $('#guideBtn');
  if (!dlg || !btn) return;
  btn.addEventListener('click', () => {
    if (!dlg.open) dlg.showModal();
  });
  const close = $('#guideClose');
  if (close) close.addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (ev) => {
    if (ev.target === dlg) dlg.close();
  });
}

function entryRole(e) {
  const route = DATA && DATA.route;
  if (!route || !Array.isArray(route.order) || !route.order.length) return '';
  if (entryNumbers.has(e.id)) return 'route-main';
  if (routeAltIds.has(e.id)) return 'route-alt';
  return 'route-unselected';
}

function renderGroups() {
  window.__MAP_DOC__ = DATA;
  const root = $('#groups');
  root.innerHTML = '';
  DATA.groups.forEach((g, index) => {
    const gkey = g.key || g.category;
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.dataset.category = gkey;
    sec.dataset.cat = g.category || '';
    sec.dataset.total = String(g.entries.length);
    const h = document.createElement('h2');
    const gslug = (DATA.cat_slug && DATA.cat_slug[g.category]) || 'other';
    const gicon = (DATA.category_icons && DATA.category_icons[g.title]) || DATA.category_icons?.[g.category] || 'maki:marker';
    const listId = `group-${index}`;
    const collapsed = collapsedGroups.has(gkey);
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
      if (open) collapsedGroups.delete(gkey);
      else collapsedGroups.add(gkey);
      try {
        localStorage.setItem(GROUP_KEY, JSON.stringify([...collapsedGroups]));
      } catch (e) {}
    });
    g.entries.forEach((e) => {
      const row = document.createElement('div');
      const role = entryRole(e);
      row.className = 'spot-row' + (role ? ' ' + role : '');
      row.dataset.eid = e.id;

      const sel = document.createElement('span');
      sel.className = 'sel';
      sel.setAttribute('aria-hidden', 'true');

      const btn = document.createElement('button');
      btn.className = 'spot';
      btn.dataset.id = e.id;
      const sub = e.subtype && e.subtype !== e.category ? e.subtype + ' · ' : '';
      const no = entryNumbers.get(e.id);
      btn.innerHTML =
        pinHtml(e, no ? { number: no } : undefined) +
        `<span class="spot-text"><strong>${no ? `<span class="spot-no">${no}</span>` : ''}${esc(e.name)}</strong>` +
        `<small>${esc(sub + (e.address || e.adname || ''))}</small></span>`;
      btn.addEventListener('click', () => {
        if (selectMode) toggleSelect(e);
        else focusSpot(e.id);
      });

      const amap = document.createElement('a');
      amap.className = 'amap-mini';
      amap.href = placeAmapUrl(e);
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

      row.append(sel, btn, mark, amap);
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

function weatherHTML(e) {
  if (!e || !e.adname || !window.TravelWeather) return '';
  return window.TravelWeather.block(e.adname) || '';
}

function metaHTML(e) {
  const rating = Number(e.rating);
  const cost = Number(e.cost);
  const meta = [
    rating > 0 ? `★ ${esc(String(e.rating))}` : '',
    cost > 0 ? `人均 ¥${esc(String(e.cost).replace(/\.00$/, ''))}` : '',
    e.open_time ? esc(e.open_time) : '',
  ].filter(Boolean).join(' · ');
  return meta ? `<div class="pop-meta">${meta}</div>` : '';
}

function popupHtml(e) {
  const original = e.original_name && e.original_name !== e.name
    ? `<div class="muted">攻略里叫「${esc(e.original_name)}」</div>` : '';
  const note = e.note ? `<div class="note">${esc(e.note)}</div>` : '';
  const link = (e.poi_id || e.link)
    ? `<a class="link" href="${esc(placeAmapUrl(e))}" target="_blank" rel="noopener">在高德打开 →</a>`
      + `<div class="muted" style="font-size:11px;margin-top:4px">打开后点详情页的收藏星标</div>`
    : '';
  const pid = String(e.placeId || e.poi_id || e.id || '');
  const added = !!LIB && !LOCAL_ID && LIB.mapAdditions(MAP_ID).some((entry) => entry.placeId === pid);
  const remove = added ? '<button class="pop-remove" type="button">从这张地图移除</button>' : '';
  return `<div class="pop" data-eid="${esc(e.id)}">
    <div class="pop-top">
      ${pinHtml(e)}
      <div><h3>${esc(e.name)}</h3>${original}</div>
    </div>
    <div class="tag">${esc(e.category)}${e.subtype && e.subtype !== e.category ? ' · ' + esc(e.subtype) : ''}${e.manual ? ' <span class="manual-tag">手动添加</span>' : ''}</div>
    <div class="addr">${esc(e.address || e.adname || '')}</div>
    ${metaHTML(e)}
    ${weatherHTML(e)}
    ${note}
    <div class="pop-cols"></div>
    <div class="note-host"></div>
    ${link}
    ${remove}
  </div>`;
}

function addEntryMarker(e, routeMode) {
  if (!map || markers[e.id]) return;
  const pid = String(e.placeId || e.poi_id || e.id || '');
  const no = entryNumbers.get(e.id);
  const icon = L.divIcon({
    className: 'pin-wrap',
    html: routeMode
      ? pinHtml(e, no ? { routeNumber: no, routeColor: DATA.route.color } : undefined)
      : pinHtml(e, { number: no }),
    iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -18],
  });
  const marker = L.marker([e.lat, e.lng], { icon, title: e.name }).addTo(map);
  marker.bindPopup(() => popupHtml(e), { maxWidth: 320, autoPan: false });
  marker.on('popupopen', (ev) => {
    openPopupEntry = e;
    const el = ev.popup.getElement();
    const host = el?.querySelector('.note-host');
    if (host && window.PlaceNotes) window.PlaceNotes.mount(host, noteKey(e));
    if (el) renderPopupCollections(e, el);
    const removeBtn = el?.querySelector('.pop-remove');
    if (removeBtn) {
      removeBtn.addEventListener('click', () => {
        if (!LIB.removeMapAddition(MAP_ID, pid)) return;
        marker.closePopup();
        location.reload();
      });
    }
    schedulePopupPan(marker);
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
  const role = entryRole(e);
  if (role && marker.getElement()) marker.getElement().classList.add(role);
}

function additionEntry(extra) {
  const pid = String(extra.placeId || extra.poi_id || '').trim();
  if (!pid) return null;
  return {
    id: pid,
    placeId: pid,
    name: String(extra.name || '未命名地点'),
    display_name: String(extra.name || ''),
    category: String(extra.category || '其他'),
    subtype: String(extra.subtype || ''),
    address: String(extra.address || extra.adname || ''),
    adname: String(extra.adname || ''),
    city: String(extra.city || ''),
    lng: Number(extra.lng),
    lat: Number(extra.lat),
    note: String(extra.note || ''),
    poi_id: String(extra.poi_id || ''),
    manual: extra.manual !== false,
    source_label: String(extra.source_label || '手动添加'),
  };
}

function pushEntryToGroup(entry) {
  const cat = entry.category || '其他';
  let group = DATA.groups.find((g) => (g.category || g.title) === cat);
  if (!group) {
    group = { title: cat, category: cat, key: `cat:${cat}`, entries: [] };
    DATA.groups.push(group);
  }
  group.entries.push(entry);
}

/* 已发布地图只读，本地新增的地点按地图 id 存在收藏数据里，打开时并进这张地图。 */
function mergeMapAdditions() {
  if (!LIB || !MAP_ID || LOCAL_ID || SHARED || EMBEDDED_DATA || !LIB.mapAdditions) return;
  LIB.mapAdditions(MAP_ID).forEach((extra) => {
    const entry = additionEntry(extra);
    if (!entry || !Number.isFinite(entry.lng) || !Number.isFinite(entry.lat)) return;
    pushEntryToGroup(entry);
  });
}

function addPlaceToCurrentMap(placeIdValue) {
  const pid = String(placeIdValue || '');
  const place = LIB && LIB.get().places[pid];
  if (!place) return;
  const probe = { name: place.name, lng: place.lng, lat: place.lat, poi_id: place.poi_id || '', placeId: pid };
  const twin = allEntries.find((e) => window.TravelCore.samePlace(e, probe));
  if (twin) {
    banner('这张地图里已经有这个地点了。', true);
    focusOn(twin);
    return;
  }
  const list = LIB.addMapAddition(MAP_ID, pid);
  const extra = list.find((entry) => entry.placeId === pid);
  const entry = extra && additionEntry(extra);
  if (!entry || !Number.isFinite(entry.lng) || !Number.isFinite(entry.lat)) return;
  pushEntryToGroup(entry);
  allEntries.push(entry);
  entryNumbers.set(entry.id, allEntries.length);
  renderGroups();
  renderLegend();
  applyFilters();
  addEntryMarker(entry, !!(DATA.route && Array.isArray(DATA.route.order) && DATA.route.order.length));
  if (map) map.flyTo([entry.lat, entry.lng], Math.max(map.getZoom(), 13), { duration: 0.6 });
}

function initMap() {
  const created = window.TravelMapBase.create('map', {
    center: DATA.center || [23.1291, 113.2644],
    zoom: 11,
    osm: true,
    scale: true,
    geolocate: true,
    geoOptions: {
      button: '#locateBtn',
      message: '#geoMsg',
      onLocate: () => { if (isMobileLayout()) sheet?.set('peek'); },
    },
  });
  if (!created) {
    banner('地图库未能加载，当前只能查看左侧列表。请检查网络后刷新。');
    return;
  }
  map = created.map;
  geo = created.geo;

  const routeMode = !!(DATA && DATA.route && Array.isArray(DATA.route.order) && DATA.route.order.length);
  allEntries.forEach((e) => addEntryMarker(e, routeMode && entryNumbers.has(e.id)));

  const boundsPoints = allEntries.map((e) => [e.lat, e.lng]);
  if (DATA.route) {
    [...(DATA.route.legs || []), ...(DATA.route.alternatives || [])].forEach((leg) => {
      (leg.polyline || []).forEach((point) => {
        if (Array.isArray(point) && point.length >= 2
          && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))) {
          boundsPoints.push([Number(point[0]), Number(point[1])]);
        }
      });
    });
  }
  if (boundsPoints.length) {
    const bounds = L.latLngBounds(boundsPoints);
    const fitOptions = isMobileLayout()
      ? { paddingBottomRight: [0, sheet ? sheet.heights().half : 0] }
      : {};
    map.fitBounds(bounds.pad(0.16), fitOptions);
  } else {
    banner('暂无可定位地点，左侧保留来源和未定位项。');
  }
  drawRouteLayer();
  map.on('zoomend', () => { if (DATA && DATA.route) drawRouteLayer(); });
}

function drawRouteLayer() {
  if (!map || !DATA || !DATA.route) return;
  const byId = new Map(allEntries.map((e) => [e.id, e]));
  const order = Array.isArray(DATA.route.order) ? DATA.route.order : [];
  const entries = order.map((id) => byId.get(id)).filter(Boolean);
  routeLayer = window.TravelRouteDraw
    ? window.TravelRouteDraw.redraw(map, routeLayer, entries, DATA.route.color, DATA.route)
    : null;
}

function schedulePopupPan(marker) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (!map || !marker || !marker.isPopupOpen()) return;
    panToPopup(marker);
  }));
}

function panToPopup(marker) {
  const popup = marker.getPopup();
  const el = popup && popup.getElement();
  const size = map.getSize();
  if (!el || !size.y) return;
  const popupH = el.getBoundingClientRect().height || 0;
  const markerEl = marker.getElement();
  const markerRect = markerEl && markerEl.getBoundingClientRect();
  const popupGap = markerRect
    ? (markerRect.top + markerRect.height / 2) - el.getBoundingClientRect().bottom
    : 32;
  const topPad = 14;
  const bottomPad = 90;
  let markerY = popupH + topPad + Math.max(0, popupGap);
  markerY = Math.max(markerY, size.y * 0.46);
  markerY = Math.min(markerY, size.y - bottomPad);
  const point = map.project(marker.getLatLng(), map.getZoom());
  const center = point.subtract([0, markerY - size.y / 2]);
  map.panTo(map.unproject(center, map.getZoom()), { animate: true, duration: 0.45 });
}

function focusSpot(id) {
  const e = allEntries.find((x) => x.id === id);
  if (!e) return;
  if (isMobileLayout()) {
    openDetail(e);
    return;
  }
  if (map && markers[id]) {
    if (markers[id].isPopupOpen()) schedulePopupPan(markers[id]);
    else markers[id].openPopup();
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
  const no = entryNumbers.get(e.id);
  const original = e.original_name && e.original_name !== e.name
    ? `<div class="muted">攻略里叫「${esc(e.original_name)}」</div>` : '';
  const note = e.note ? `<div class="note">${esc(e.note)}</div>` : '';
  const link = (e.poi_id || e.link)
    ? `<a class="detail-amap" href="${esc(placeAmapUrl(e))}" target="_blank" rel="noopener">在高德打开 →</a>`
    : '';
  const pid = String(e.placeId || e.poi_id || e.id || '');
  const removable = !!LOCAL_ID || (!!LIB && LIB.mapAdditions(MAP_ID).some((entry) => entry.placeId === pid));
  const remove = removable
    ? '<button class="detail-remove" type="button">从这张地图移除</button>'
    : '';
  const cols = LIB ? LIB.collectionsOf(e) : [];
  return `<button class="detail-back" type="button">← 返回列表</button>
    <div class="detail-top" data-eid="${esc(e.id)}">
      ${pinHtml(e, no ? { number: no } : undefined)}
      <div class="detail-name"><h3>${esc(e.name)}</h3>${original}</div>
      <button class="detail-star${cols.length ? ' done' : ''}" type="button" aria-label="${cols.length ? '已收藏' : '收藏到收藏夹'}" title="收藏进全局收藏夹，可在收藏地图统一查看">${cols.length ? '★' : '☆'}</button>
    </div>
    <div class="tag">${esc(e.category)}${e.subtype && e.subtype !== e.category ? ' · ' + esc(e.subtype) : ''}${e.manual ? ' <span class="manual-tag">手动添加</span>' : ''}</div>
    <div class="addr">${esc(e.address || e.adname || '')}</div>
    ${metaHTML(e)}
    ${weatherHTML(e)}
    ${note}
    <div class="detail-cols"${cols.length ? '' : ' hidden'}>${cols.length ? `<div class="pop-col-chips">${chipsFor(e)}</div>` : ''}</div>
    ${link}
    ${remove}
    <div class="note-host"></div>`;
}

function focusOn(e) {
  if (!map) return;
  const zoom = map.getZoom();
  const point = map.project(L.latLng(e.lat, e.lng), zoom);
  if (!isMobileLayout()) {
    focusSpot(e.id);
    return;
  }
  if (markers[e.id]) markers[e.id].closePopup();
  const offset = Math.round(((window.visualViewport && window.visualViewport.height) || window.innerHeight) * 0.22);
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
  sheet?.set('half');
  panel.querySelector('.detail-back')?.addEventListener('click', () => closeDetail());
  const collectBtn = panel.querySelector('.detail-star');
  if (collectBtn) {
    collectBtn.addEventListener('click', () => openCollectionPicker(e, collectBtn));
  }
  const removeBtn = panel.querySelector('.detail-remove');
  if (removeBtn) {
    removeBtn.addEventListener('click', () => {
      try {
        if (LOCAL_ID) LIB.removeLocalMapPlace(LOCAL_ID, e.placeId);
        else LIB.removeMapAddition(MAP_ID, e.placeId || e.poi_id || e.id);
        closeDetail();
        banner('已从这张地图移除。', true);
        location.reload();
      } catch (err) {
        banner(err.message, true);
      }
    });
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
  if (!silent && isMobileLayout()) sheet?.set('half');
}

function setupGeolocation() {
  const query = new URLSearchParams(location.search);
  const lat = parseFloat(query.get('lat'));
  const lng = parseFloat(query.get('lng'));
  const acc = parseFloat(query.get('acc'));
  if (geo && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    geo.setUserLocation(lat, lng, Number.isFinite(acc) ? acc : 0, '已按链接坐标定位');
  }
}

function entrySearchText(e) {
  const labels = (DATA && DATA.tag_labels) || {};
  const tags = (e.tags || []).map((tag) => labels[tag] || tag);
  return [e.name, e.original_name, e.address, e.adname, e.category, e.subtype, ...tags, DATA?.city]
    .join(' ').toLowerCase();
}

function applyFilters() {
  const q = ($('#search')?.value || '').trim().toLowerCase();
  const filtering = !!q || activeCats.size > 0;
  const byId = new Map(allEntries.map((e) => [e.id, e]));
  document.querySelectorAll('.group').forEach((group) => {
    let visible = 0;
    group.querySelectorAll('.spot-row').forEach((row) => {
      const entry = byId.get(row.dataset.eid);
      const text = entry ? entrySearchText(entry) : row.textContent.toLowerCase();
      const keys = entry ? entryCategoryKeys(entry) : new Set();
      const catOk = !activeCats.size || [...keys].some((cat) => activeCats.has(cat));
      const hit = catOk && (!q || text.includes(q));
      row.style.display = hit ? '' : 'none';
      if (hit) visible += 1;
    });
    group.style.display = visible ? '' : 'none';
    const count = group.querySelector('.g-right em');
    if (count) count.textContent = String(filtering ? visible : Number(group.dataset.total || visible));
    const list = group.querySelector('.group-list');
    const toggle = group.querySelector('.group-toggle');
    if (list && toggle && visible) {
      if (filtering) {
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
    const keys = entryCategoryKeys(e);
    const catOk = !activeCats.size || [...keys].some((cat) => activeCats.has(cat));
    const hit = catOk && (!q || entrySearchText(e).includes(q));
    const marker = markers[e.id];
    if (!marker) return;
    marker.setOpacity(catOk ? (hit ? 1 : 0.18) : 0);
    const el = marker.getElement();
    if (el) el.style.pointerEvents = catOk ? '' : 'none';
  });
}

function setupSearch() {
  const input = $('#search');
  if (input) {
    const initialQuery = params.get('q');
    if (initialQuery) input.value = initialQuery;
    input.addEventListener('input', applyFilters);
  }
  const legend = $('#legend');
  if (!legend) return;
  legend.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cat]');
    if (!btn) return;
    const cat = btn.dataset.cat || '';
    if (!cat) activeCats.clear();
    else if (activeCats.has(cat)) activeCats.delete(cat);
    else activeCats.add(cat);
    renderLegend();
    applyFilters();
  });
}

function fail(message) {
  const title = document.getElementById('title');
  if (title) title.textContent = '地图加载失败';
  const groups = document.getElementById('groups');
  const home = (window.__SITE_META__ && window.__SITE_META__.site_url)
    ? `${window.__SITE_META__.site_url.replace(/\/?$/, '/')}maps.html`
    : 'maps.html';
  if (groups) groups.innerHTML = `<p class="load-error">${message}<br><a href="${home}">返回地图库</a></p>`;
  banner(message);
}

async function loadSiteMeta() {
  const el = document.getElementById('dataSource');
  if (!el) return;
  let index = window.__SITE_META__ || null;
  if (!index && !STANDALONE) {
    try {
      const res = await fetch('data/index.json', { cache: 'no-cache' });
      if (res.ok) index = await res.json();
    } catch (e) {}
  }
  const updated = DATA.generated ? ` · 生成于 ${esc(DATA.generated)}` : '';
  if (index && index.repo_url) {
    el.innerHTML = `数据来源：<a href="${esc(index.repo_url)}" target="_blank" rel="noopener">GitHub</a>${updated}`;
  } else {
    el.textContent = `本地预览${DATA.generated ? ' · 生成于 ' + DATA.generated : ''}`;
  }
}

let SHARED = null;

function setupSharedBar() {
  const host = document.querySelector('.side-top');
  if (!host || !SHARED || !window.TravelShareLink) return;
  const bar = document.createElement('div');
  bar.className = 'shared-bar';
  bar.innerHTML = `<span>朋友分享的路线 · ${SHARED.entries.length} 个地点</span>`
    + '<button id="saveSharedBtn" class="primary-btn" type="button">保存到我的路线</button>';
  host.insertAdjacentElement('afterend', bar);
  const btn = bar.querySelector('#saveSharedBtn');
  btn.addEventListener('click', () => {
    try {
      const saved = window.TravelShareLink.saveToLibrary(SHARED);
      btn.disabled = true;
      btn.textContent = '已保存';
      bar.insertAdjacentHTML('beforeend', `<a class="side-action" href="routes.html?route=${encodeURIComponent(saved.id)}&edit=1">去编辑</a>`);
      banner('已保存到「我的路线」，可以接着编辑。', true);
    } catch (err) {
      banner('保存失败：' + err.message, true);
    }
  });
}

/* 同一地点在攻略里出现多次时只保留一个图标和一行，并修正路线顺序引用。 */
function dedupeDocEntries() {
  if (!window.TravelCore || !TravelCore.samePlace) {
    DATA.groups.forEach((group) => (group.entries || []).forEach((entry) => allEntries.push(entry)));
    return;
  }
  const kept = [];
  const alias = new Map();
  DATA.groups.forEach((group) => {
    const next = [];
    (group.entries || []).forEach((entry) => {
      const twin = kept.find((item) => TravelCore.samePlace(item, entry));
      if (twin) {
        TravelCore.mergePlaceData(twin, entry);
        if (entry.id) alias.set(entry.id, twin.id);
        return;
      }
      kept.push(entry);
      next.push(entry);
    });
    group.entries = next;
  });
  DATA.groups = DATA.groups.filter((group) => group.entries.length);
  allEntries.length = 0;
  kept.forEach((entry) => allEntries.push(entry));
  if (DATA.route && Array.isArray(DATA.route.order)) {
    DATA.route.order = [...new Set(DATA.route.order.map((id) => alias.get(id) || id))];
  }
  const located = kept.filter((entry) => Number.isFinite(entry.lng) && Number.isFinite(entry.lat)).length;
  DATA.stats.total = kept.length + (DATA.pending || []).length;
  DATA.stats.located = located;
  DATA.stats.groups = DATA.groups.length;
}

function renderRoutePanel() {
  const host = document.getElementById('routePanel');
  if (!host) return;
  const route = DATA && DATA.route;
  if (!route || !Array.isArray(route.legs) || !route.legs.length) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  const byId = new Map(allEntries.map((e) => [e.id, e]));
  const start = route.start || {};
  const end = route.end || {};
  const totalM = Number((route.summary || {}).distance
    || route.legs.reduce((sum, leg) => sum + Number(leg.distance || 0), 0));
  const totalMin = Number((route.summary || {}).duration
    || route.legs.reduce((sum, leg) => sum + Number(leg.duration || 0), 0));
  const fmtM = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);
  const fmtMin = (m) => {
    const h = Math.floor(m / 60);
    const rest = Math.round(m % 60);
    return h ? `${h}小时${rest ? rest + '分' : ''}` : `${rest}分钟`;
  };
  const rows = [];
  const MODE_LABELS = { walk: '步行', ebike: '共享电车', bike: '单车', taxi: '打车' };
  const colorFor = (leg) => (
    window.TravelRouteDraw && TravelRouteDraw.modeColor
      ? TravelRouteDraw.modeColor(leg, route.color)
      : (route.color || '#1f6f6b')
  );
  const addStop = (name, sub, eid, kind, color) => {
    rows.push(`<li class="day-route-stop${kind ? ' ' + kind : ''}"${eid ? ` data-eid="${esc(eid)}"` : ''}`
      + `${color ? ` style="--mode-color:${color}"` : ''}>`
      + `<span class="day-route-dot"></span><div><strong>${esc(name)}</strong>`
      + `${sub ? `<small>${esc(sub)}</small>` : ''}</div></li>`);
  };
  addStop(start.name || '起点', '起点', '', 'start');
  route.legs.forEach((leg) => {
    const color = colorFor(leg);
    rows.push(`<li class="day-route-leg${leg.dashed ? ' alt' : ''}" style="--mode-color:${color}"><span class="day-route-legbar"></span>`
      + `<div><b>${esc(leg.label || '')}</b></div></li>`);
    const entry = byId.get(leg.to);
    const no = entryNumbers.get(leg.to);
    addStop(leg.to_name || (entry && entry.name) || '', no ? `第 ${no} 站` : '', leg.to, '', color);
  });
  const last = route.legs[route.legs.length - 1] || {};
  if (end.name && end.name !== last.to_name) addStop(end.name, '终点', '', 'end');
  const modes = [...new Set(route.legs.map((leg) => leg.mode).filter((mode) => MODE_LABELS[mode]))];
  const selectedIds = new Set([
    ...(route.order || []),
    ...(route.alternatives || []).map((leg) => leg.to),
  ]);
  const hasUnselected = allEntries.some((e) => !selectedIds.has(e.id));
  const legend = [
    ...modes.map((mode) => `<span class="route-mode-chip" style="--mode-color:${colorFor({ mode })}">`
      + `${esc(MODE_LABELS[mode])}</span>`),
    (route.alternatives || []).length
      ? `<span class="route-mode-chip alt" style="--mode-color:#b8721f">备选（虚线）</span>` : '',
    hasUnselected
      ? `<span class="route-mode-chip unselected" style="--mode-color:#b9c0c3">未选（浅色）</span>` : '',
  ].filter(Boolean).join('');
  const alts = (route.alternatives || []).map((leg) => (
    `<div class="day-route-alt" style="--mode-color:${colorFor(leg)}"><i class="day-route-altbar"></i>`
    + `<b>${esc(leg.to_name || '')}</b>`
    + `<span>${esc(leg.label || '')}</span>`
    + `${leg.reason ? `<small>${esc(leg.reason)}</small>` : ''}</div>`
  )).join('');
  const notes = (route.notes || []).map((note) => `<li>${esc(note)}</li>`).join('');
  host.innerHTML = `<details class="day-route-details"${isMobileLayout() ? '' : ' open'}>
    <summary><span><b>今日路线</b><small>${esc(route.title || '')}</small></span>`
    + `<em>${fmtM(totalM)} · 约 ${fmtMin(totalMin)}</em></summary>
    ${legend ? `<div class="day-route-legend">${legend}</div>` : ''}
    <ol class="day-route-list">${rows.join('')}</ol>
    ${alts ? `<div class="day-route-alts"><h3>备选</h3>${alts}</div>` : ''}
    ${notes ? `<ul class="day-route-notes">${notes}</ul>` : ''}
  </details>`;
  host.hidden = false;
  host.onclick = (ev) => {
    const row = ev.target.closest('[data-eid]');
    if (row && row.dataset.eid) focusSpot(row.dataset.eid);
  };
}

async function boot() {
  if (EMBEDDED_DATA) {
    DATA = EMBEDDED_DATA;
  } else if (LOCAL_ID) {
    const lm = LIB && LIB.localMap(LOCAL_ID);
    if (!lm) {
      fail('这张我的地图不存在，可能已经被删除。');
      return;
    }
    if (!window.TravelLocalMap) {
      fail('本地地图模块未加载，请刷新页面重试。');
      return;
    }
    DATA = window.TravelLocalMap.toDoc(lm);
  } else if (window.TravelShareLink && window.TravelShareLink.hasShared()) {
    try {
      SHARED = await window.TravelShareLink.readShared();
      MAP_ID = 'shared';
      DATA = window.TravelExport.fromRoute(SHARED, { id: MAP_ID, source: '朋友分享的路线' });
    } catch (err) {
      fail(`分享链接打开失败：${esc(err.message)}。`);
      return;
    }
  } else {
    if (!MAP_ID) {
      location.replace('maps.html');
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
  }

  DATA.groups = DATA.groups || [];
  DATA.pending = DATA.pending || [];
  DATA.stats = DATA.stats || { total: 0, located: 0, groups: 0, pending: 0 };
  DATA.cat_slug = DATA.cat_slug || {};
  mergeMapAdditions();
  dedupeDocEntries();

  const routeOrder = DATA.route && Array.isArray(DATA.route.order) ? DATA.route.order : [];
  if (routeOrder.length) {
    const byId = new Map(allEntries.map((e) => [e.id, e]));
    const ordered = routeOrder.map((id) => byId.get(id)).filter(Boolean);
    const used = new Set(ordered.map((e) => e.id));
    const rest = allEntries.filter((e) => !used.has(e.id));
    allEntries.length = 0;
    allEntries.push(...ordered, ...rest);
    ordered.forEach((e, index) => entryNumbers.set(e.id, index + 1));
    if (!(DATA.route && Array.isArray(DATA.route.legs) && DATA.route.legs.length)) {
      rest.forEach((e, index) => entryNumbers.set(e.id, ordered.length + index + 1));
    }
  } else {
    const ordered = spatialOrder(allEntries);
    allEntries.length = 0;
    allEntries.push(...ordered);
    ordered.forEach((e, index) => entryNumbers.set(e.id, index + 1));
  }
  routeAltIds.clear();
  ((DATA.route && DATA.route.alternatives) || []).forEach((alt) => {
    if (alt && alt.to) routeAltIds.add(alt.to);
  });
  DATA.groups.forEach((group) => {
    (group.entries || []).sort((a, b) => (
      (entryNumbers.get(a.id) ?? Infinity) - (entryNumbers.get(b.id) ?? Infinity)
    ));
  });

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
  setupGuideDialog();
  renderGroups();
  renderRoutePanel();
  setupSearch();
  setupCollectTools();
  initMap();
  setupLocalTools();
  setupMapMenu();
  applyFilters();
  sheet?.applyLayout();
  setupGeolocation();
  loadSiteMeta();
  if (SHARED) setupSharedBar();
  if (migratedCount > 0) {
    banner(`已把 ${migratedCount} 个旧收藏迁移到「手动添加」`, true);
  }
}

boot();
