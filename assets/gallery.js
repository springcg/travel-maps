/* 地图库首页：攻略卡片 + 收藏夹入口。 */
(() => {
  'use strict';

  const { esc } = window.TravelCore;

  function renderCollectionCards() {
    const root = document.getElementById('collectionCards');
    if (!root || !window.TravelLibrary) return;
    const cols = TravelLibrary.collections();
    const total = TravelLibrary.totalCollected();
    const allCard = `<a class="col-card" href="collections.html">
      <div class="col-card-top">
        <i class="col-card-dot" style="background:var(--teal)"></i>
        <h3>全部收藏</h3><b>${total}</b>
      </div>
      <p>所有收藏夹里的地点</p>
      <span class="col-card-open">打开 →</span>
    </a>`;
    const cards = cols.map((c) => {
      const ids = [...new Set(c.poi_ids)];
      const samples = ids.slice(0, 3)
        .map((id) => (TravelLibrary.get().places[id] || {}).name)
        .filter(Boolean).join(' · ');
      return `<a class="col-card" href="collections.html?cols=${encodeURIComponent(c.id)}">
        <div class="col-card-top">
          <i class="col-card-dot" style="background:${esc(c.color)}"></i>
          <h3>${esc(c.name)}</h3><b>${ids.length}</b>
        </div>
        <p>${samples ? esc(samples) : '空收藏夹'}</p>
        <span class="col-card-open">打开 →</span>
      </a>`;
    }).join('');
    const hint = cols.length ? '' : '<div class="col-card col-card-empty">还没有收藏夹。<br>在地图里点 ☆ 选收藏夹，这里就会出现。</div>';
    root.innerHTML = allCard + cards + hint;
  }

  function setupLibrary() {
    if (!window.TravelLibrary) return;
    TravelLibrary.migrateLegacy();
    const countEl = document.getElementById('collectedCount');
    if (countEl) countEl.textContent = TravelLibrary.totalCollected();
    TravelLibrary.bindIO('#libExport', '#libImport');
    renderCollectionCards();

    const newBtn = document.getElementById('newCollectionBtn');
    if (newBtn && !newBtn.dataset.bound) {
      newBtn.dataset.bound = '1';
      newBtn.addEventListener('click', () => {
        const name = prompt('新建收藏夹名称');
        if (name === null) return;
        try {
          TravelLibrary.createCollection(name);
          renderCollectionCards();
        } catch (e) {
          alert(e.message);
        }
      });
    }

    window.addEventListener('storage', (ev) => {
      if (ev.key === TravelLibrary.KEY) {
        if (countEl) countEl.textContent = TravelLibrary.totalCollected();
        renderCollectionCards();
      }
    });
  }

  async function boot() {
    const grid = document.getElementById('cards');
    const meta = document.getElementById('gMeta');
    const empty = document.getElementById('empty');
    const foot = document.getElementById('gFoot');

    let data;
    try {
      const res = await fetch('data/index.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = await res.json();
    } catch (err) {
      grid.innerHTML = `<div class="empty">地图库加载失败：${esc(err.message)}。请确认 data/index.json 存在。</div>`;
      meta.textContent = '';
      return;
    }

    const siteTitle = data.site_title || '攻略地图库';
    document.title = siteTitle;
    document.getElementById('gTitle').textContent = siteTitle;

    const maps = (data.maps || []).filter((m) => !m.private);
    meta.textContent = `${maps.length} 张地图 · 更新于 ${data.updated || '—'}`;

    if (!maps.length) {
      empty.hidden = false;
    } else {
      grid.innerHTML = maps.map((m) => {
        const chips = (m.categories || []).map((c) => `<span>${esc(c)}</span>`).join('');
        const pending = m.pending ? `<span><b>${m.pending}</b> 个未定位</span>` : '';
        return `<a class="card" href="map.html?id=${encodeURIComponent(m.id)}">
          <div class="card-top">
            <span class="card-city">${esc(m.city || '未标注城市')}</span>
            <span class="card-date">${esc(m.date || '')}</span>
          </div>
          <h2>${esc(m.title || '未命名地图')}</h2>
          <div class="card-meta">
            <span><b>${m.count || 0}</b> 个地点</span>
            <span><b>${m.groups || 0}</b> ${m.group_mode === 'category' ? '个类别' : '片区域'}</span>
            ${pending}
          </div>
          <div class="chips">${chips}</div>
        </a>`;
      }).join('');
    }

    if (data.repo_url) {
      foot.innerHTML = `数据来源：<a href="${esc(data.repo_url)}" target="_blank" rel="noopener">GitHub 仓库</a> · 更新于 ${esc(data.updated || '')}`;
    } else {
      foot.textContent = `本地预览 · 数据来自 data/ 目录 · 更新于 ${data.updated || ''}`;
    }
  }

  boot();
  setupLibrary();
})();
