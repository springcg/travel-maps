const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function setupLibrary() {
  if (!window.TravelLibrary) return;
  TravelLibrary.migrateLegacy();
  const countEl = document.getElementById('collectedCount');
  if (countEl) countEl.textContent = TravelLibrary.totalCollected();
  TravelLibrary.bindIO('#libExport', '#libImport');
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
