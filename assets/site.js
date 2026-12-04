/* 对外页面：复制 JSON 模板、首页最近地图。 */
(function () {
  'use strict';

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      area.remove();
      return ok;
    }
  }

  document.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-copy]');
    if (!btn) return;
    const target = document.querySelector(btn.dataset.copy);
    if (!target) return;
    const label = btn.textContent;
    const ok = await copyText(target.textContent);
    btn.textContent = ok ? '已复制' : '复制失败';
    setTimeout(() => { btn.textContent = label; }, 1600);
  });

  const latest = document.getElementById('latestMaps');
  if (!latest) return;
  const section = latest.closest('[data-latest]');
  fetch('data/index.json', { cache: 'no-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const maps = ((data && data.maps) || []).filter((m) => !m.private).slice(0, 2);
      if (!maps.length) return;
      latest.innerHTML = maps.map((m) => {
        const chips = (m.categories || []).slice(0, 5).map((c) => `<span>${esc(c)}</span>`).join('');
        const title = m.title && m.title !== m.id ? m.title : (m.city ? `${m.city}攻略地图` : m.id);
        return `<a class="map-card" href="map.html?id=${encodeURIComponent(m.id)}">
          <div class="mc-top"><span>${esc(m.city || '未标注城市')}</span><span>${esc(m.date || '')}</span></div>
          <h3>${esc(title)}</h3>
          <p>${m.count || 0} 个地点 · ${m.groups || 0} 个分组${m.pending ? ` · ${m.pending} 个未定位` : ''}</p>
          <div class="mc-chips">${chips}</div>
        </a>`;
      }).join('');
      if (section) section.hidden = false;
    })
    .catch(() => {});
})();
