/* 统一的「分享与数据」入口：JSON 备份/迁移，HTML 地图分享。 */
(function (global) {
  'use strict';

  const LIB = global.TravelLibrary;
  if (!LIB) return;

  function countData(lib) {
    const data = lib && lib.data ? lib.data : lib;
    return {
      places: Object.keys((data && data.places) || {}).length,
      collections: ((data && data.collections) || []).length,
      routes: ((data && data.routes) || []).length,
      maps: ((data && data.maps) || []).length,
    };
  }

  function summaryHtml(counts, notes) {
    return `<span class="chip"><b>${counts.places}</b> 个地点</span>`
      + `<span class="chip"><b>${counts.collections}</b> 个收藏夹</span>`
      + `<span class="chip"><b>${counts.routes}</b> 条路线</span>`
      + (counts.maps ? `<span class="chip"><b>${counts.maps}</b> 张我的地图</span>` : '')
      + (notes && notes.length ? `<span class="chip"><b>${notes.length}</b> 条备注</span>` : '');
  }

  /* 按钮忙碌态：成功时由调用方决定最终文案，失败时恢复原文案并抛出。 */
  async function runButton(btn, busyText, fn) {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = busyText;
    try {
      return await fn();
    } catch (err) {
      btn.textContent = label;
      throw err;
    } finally {
      btn.disabled = false;
    }
  }

  function ensureShareDialog() {
    let dlg = document.getElementById('shareDataDialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'shareDataDialog';
    dlg.className = 'collect-dialog share-dialog';
    dlg.innerHTML = `
      <h3>分享与数据</h3>
      <p class="dialog-hint">JSON 用来备份和换设备；HTML 用来把地图直接发给朋友。</p>
      <div class="export-summary" id="shareSummary"></div>

      <section class="share-section">
        <div class="share-sec-head"><strong>数据备份</strong><span>JSON</span></div>
        <p class="share-sec-note">包含收藏夹、路线、手动添加的地点和「我的备注」里的文字与图片。</p>
        <div class="share-sec-actions">
          <button class="primary-btn" type="button" data-role="export-json">导出数据</button>
          <label class="tool-btn">导入数据<input class="visually-hidden" type="file" accept="application/json,.json" data-role="import-input"></label>
        </div>
      </section>

      <section class="share-section" data-role="link-section" hidden>
        <div class="share-sec-head"><strong>分享链接</strong><span>URL</span></div>
        <p class="share-sec-note" data-role="link-note">把这条路线放进链接里，朋友打开就能看，还能一键存成自己的路线。</p>
        <div class="share-sec-actions">
          <button class="primary-btn" type="button" data-role="copy-link">复制分享链接</button>
          <button class="tool-btn" type="button" data-role="show-qr">显示二维码</button>
        </div>
        <div class="share-qr" data-role="qr-box" hidden></div>
      </section>

      <section class="share-section" data-role="poster-section" hidden>
        <div class="share-sec-head"><strong>分享海报</strong><span>PNG</span></div>
        <p class="share-sec-note" data-role="poster-note">把路线做成一张图片，微信里最容易转发。</p>
        <div class="share-sec-actions">
          <button class="primary-btn" type="button" data-role="gen-poster">生成并下载海报</button>
        </div>
        <div class="share-poster" data-role="poster-preview" hidden></div>
      </section>

      <section class="share-section" data-role="submit-section" hidden>
        <div class="share-sec-head"><strong>提交到地图库</strong><span>GitHub</span></div>
        <p class="share-sec-note" data-role="submit-note">下载地图包，打开投稿页，把文件拖进 Issue；维护者合并后这张地图就会出现在地图库。</p>
        <div class="share-sec-actions">
          <button class="primary-btn" type="button" data-role="download-pack">下载地图包并打开投稿页</button>
          <a class="tool-btn" data-role="open-issue" target="_blank" rel="noopener">只打开投稿页</a>
        </div>
      </section>

      <section class="share-section" data-role="html-section">
        <div class="share-sec-head"><strong>分享地图</strong><span>HTML</span></div>
        <p class="share-sec-note" data-role="html-note">把当前地图打包成一个可以离线打开的单文件网页。</p>
        <div class="share-sec-actions">
          <button class="tool-btn" type="button" data-role="export-html">导出当前地图 HTML</button>
        </div>
      </section>

      <div class="dialog-actions">
        <a class="share-help" href="guide.html#storage">两种文件的区别</a>
        <button class="tool-btn" type="button" data-role="close">关闭</button>
      </div>`;
    document.body.appendChild(dlg);

    dlg.querySelector('[data-role="close"]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });

    dlg.querySelector('[data-role="export-json"]').addEventListener('click', () => {
      dlg.close();
      LIB.openExportDialog();
    });

    const fileInput = dlg.querySelector('[data-role="import-input"]');
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      dlg.close();
      handleFile(file);
    });

    dlg.querySelector('[data-role="export-html"]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const opts = dlg._opts || {};
      if (!opts.htmlExport) return;
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '导出中…';
      try {
        await opts.htmlExport();
        dlg.close();
      } catch (err) {
        alert('导出失败：' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    dlg.querySelector('[data-role="copy-link"]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const opts = dlg._opts || {};
      if (!opts.linkBuild) return;
      try {
        const url = await runButton(btn, '生成中…', () => opts.linkBuild());
        const copied = global.TravelShareLink ? await global.TravelShareLink.copyText(url) : false;
        if (copied) {
          dlg.close();
          global.TravelShareLink.toast('链接已复制，发给朋友即可');
        } else {
          global.prompt('自动复制失败，请手动复制链接：', url);
        }
      } catch (err) {
        alert('生成链接失败：' + err.message);
      }
    });
    dlg.querySelector('[data-role="show-qr"]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const opts = dlg._opts || {};
      const box = dlg.querySelector('[data-role="qr-box"]');
      const build = opts.qrBuild || opts.linkBuild;
      if (!build) return;
      if (!box.hidden) {
        box.hidden = true;
        box.innerHTML = '';
        btn.textContent = '显示二维码';
        return;
      }
      try {
        const url = await runButton(btn, '生成中…', () => build());
        if (!global.TravelQr) throw new Error('二维码模块未加载');
        let code;
        try {
          code = global.TravelQr.svg(url);
        } catch (err) {
          code = '';
        }
        if (!code) {
          box.innerHTML = '<p class="share-qr-tip">路线较长，二维码放不下，请用「复制分享链接」。</p>';
        } else {
          box.innerHTML = code
            + '<p class="share-qr-tip">扫码打开这条路线（精简版）；完整地址和备注请复制链接。</p>';
        }
        box.hidden = false;
        btn.textContent = '隐藏二维码';
      } catch (err) {
        btn.textContent = '显示二维码';
        alert('生成二维码失败：' + err.message);
      }
    });
    dlg.querySelector('[data-role="gen-poster"]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const opts = dlg._opts || {};
      if (!opts.posterBuild) return;
      const box = dlg.querySelector('[data-role="poster-preview"]');
      try {
        const result = await runButton(btn, '生成中…', () => opts.posterBuild());
        box.innerHTML = `<img src="${result.dataUrl}" alt="路线海报">`;
        box.hidden = false;
        const link = document.createElement('a');
        link.href = result.dataUrl;
        link.download = result.filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        btn.textContent = '重新生成';
      } catch (err) {
        alert('生成海报失败：' + err.message);
      }
    });
    dlg.querySelector('[data-role="download-pack"]').addEventListener('click', async (ev) => {
      const btn = ev.currentTarget;
      const opts = dlg._opts || {};
      if (!opts.submitBuild) return;
      const issueWin = opts.issueUrl ? window.open(opts.issueUrl, '_blank') : null;
      try {
        const result = await runButton(btn, '打包中…', () => opts.submitBuild());
        btn.textContent = '重新下载';
        if (global.TravelShareLink) global.TravelShareLink.toast(`已下载 ${result.filename || '地图包'}，拖进投稿页即可`);
      } catch (err) {
        if (issueWin) issueWin.close();
        alert('生成地图包失败：' + err.message);
      }
    });
    return dlg;
  }

  function open(opts) {
    const o = opts || {};
    const dlg = ensureShareDialog();
    dlg._opts = o;
    const qrBox = dlg.querySelector('[data-role="qr-box"]');
    qrBox.hidden = true;
    qrBox.innerHTML = '';
    const posterBox = dlg.querySelector('[data-role="poster-preview"]');
    posterBox.hidden = true;
    posterBox.innerHTML = '';
    dlg.querySelector('[data-role="gen-poster"]').textContent = '生成并下载海报';
    dlg.querySelector('[data-role="show-qr"]').textContent = '显示二维码';
    dlg.querySelector('#shareSummary').innerHTML = summaryHtml(countData(LIB.get()));

    const htmlBtn = dlg.querySelector('[data-role="export-html"]');
    const note = dlg.querySelector('[data-role="html-note"]');
    const htmlSection = dlg.querySelector('[data-role="html-section"]');
    htmlSection.hidden = !(o.htmlExport || o.htmlDisabled);
    if (o.htmlExport) {
      htmlBtn.hidden = false;
      htmlBtn.disabled = false;
      htmlBtn.textContent = o.htmlLabel || '导出当前地图 HTML';
      note.textContent = o.htmlNote || '把当前地图打包成一个可以离线打开的单文件网页。';
    } else {
      htmlBtn.hidden = true;
      if (o.htmlDisabled) note.textContent = o.htmlDisabled;
    }
    const linkSection = dlg.querySelector('[data-role="link-section"]');
    const linkBtn = dlg.querySelector('[data-role="copy-link"]');
    const linkNote = dlg.querySelector('[data-role="link-note"]');
    const qrBtn = dlg.querySelector('[data-role="show-qr"]');
    linkSection.hidden = !(o.linkBuild || o.linkDisabled);
    qrBtn.hidden = !o.linkBuild;
    qrBtn.disabled = false;
    if (o.linkBuild) {
      linkBtn.hidden = false;
      linkBtn.disabled = false;
      linkNote.textContent = o.linkNote || '把这条路线放进链接里，朋友打开就能看，还能一键存成自己的路线。';
    } else {
      linkBtn.hidden = true;
      if (o.linkDisabled) linkNote.textContent = o.linkDisabled;
    }
    const posterSection = dlg.querySelector('[data-role="poster-section"]');
    const posterBtn = dlg.querySelector('[data-role="gen-poster"]');
    const posterNote = dlg.querySelector('[data-role="poster-note"]');
    posterSection.hidden = !(o.posterBuild || o.posterDisabled);
    if (o.posterBuild) {
      posterBtn.hidden = false;
      posterBtn.disabled = false;
      posterNote.textContent = o.posterNote || '把路线做成一张图片，微信里最容易转发。';
    } else {
      posterBtn.hidden = true;
      if (o.posterDisabled) posterNote.textContent = o.posterDisabled;
    }
    const submitSection = dlg.querySelector('[data-role="submit-section"]');
    const submitBtn = dlg.querySelector('[data-role="download-pack"]');
    const submitNote = dlg.querySelector('[data-role="submit-note"]');
    const issueLink = dlg.querySelector('[data-role="open-issue"]');
    submitSection.hidden = !(o.submitBuild || o.submitDisabled);
    if (o.submitBuild) {
      submitBtn.hidden = false;
      submitBtn.disabled = false;
      submitBtn.textContent = '下载地图包并打开投稿页';
      issueLink.hidden = !o.issueUrl;
      issueLink.href = o.issueUrl || '#';
      submitNote.textContent = o.submitNote || '下载地图包，打开投稿页，把文件拖进 Issue；维护者合并后这张地图就会出现在地图库。';
    } else {
      submitBtn.hidden = true;
      issueLink.hidden = true;
      if (o.submitDisabled) submitNote.textContent = o.submitDisabled;
    }
    dlg.showModal();
  }

  async function handleFile(file) {
    let text;
    try {
      text = await file.text();
    } catch (err) {
      alert('读取文件失败：' + err.message);
      return;
    }
    let parsed;
    try {
      parsed = LIB.parseLibrary(text);
    } catch (err) {
      alert('导入失败：' + err.message);
      return;
    }
    openImportDialog(parsed, file.name);
  }

  function ensureImportDialog() {
    let dlg = document.getElementById('importDataDialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'importDataDialog';
    dlg.className = 'collect-dialog import-dialog';
    dlg.innerHTML = `
      <h3>导入数据</h3>
      <p class="dialog-hint">先确认怎么处理当前浏览器里的数据。</p>
      <p class="import-file" id="importFile"></p>
      <div class="export-summary" id="importSummary"></div>

      <div class="import-choices" role="radiogroup" aria-label="导入方式">
        <label class="import-opt">
          <input type="radio" name="importMode" value="merge" checked>
          <span><strong>合并</strong><small>保留现有数据，把文件里的内容补充进来</small></span>
        </label>
        <label class="import-opt">
          <input type="radio" name="importMode" value="replace">
          <span><strong>替换</strong><small>清空当前收藏、路线和地点，再导入文件</small></span>
        </label>
      </div>

      <label class="import-notes" id="importNotesRow">
        <input type="checkbox" id="importNotes" checked>
        <span>同时导入备注与图片 <small id="importNotesInfo"></small></span>
      </label>
      <p class="import-warn" id="importWarn" hidden>替换会清空当前浏览器里的收藏、路线和地点，无法撤销。</p>
      <p class="import-hint" id="importHint">导入的收藏夹、路线和新地点会标上「来自导入」。</p>

      <div class="dialog-actions">
        <button class="tool-btn" type="button" data-role="cancel">取消</button>
        <button class="primary-btn" type="button" data-role="confirm">导入</button>
      </div>`;
    document.body.appendChild(dlg);

    dlg.querySelector('[data-role="cancel"]').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (ev) => { if (ev.target === dlg) dlg.close(); });
    dlg.querySelectorAll('input[name="importMode"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        const replace = dlg.querySelector('input[name="importMode"]:checked').value === 'replace';
        dlg.querySelector('#importWarn').hidden = !replace;
      });
    });
    dlg.querySelector('[data-role="confirm"]').addEventListener('click', () => applyImport(dlg));
    return dlg;
  }

  function openImportDialog(parsed, fileName) {
    const dlg = ensureImportDialog();
    dlg._parsed = parsed;
    const counts = countData(parsed);
    const notes = parsed.notes || [];
    const images = notes.reduce((sum, note) => sum + note.images.length, 0);
    dlg.querySelector('#importFile').textContent = fileName ? `文件：${fileName}` : '';
    dlg.querySelector('#importSummary').innerHTML = summaryHtml(counts, notes);

    const notesRow = dlg.querySelector('#importNotesRow');
    const notesInput = dlg.querySelector('#importNotes');
    const notesInfo = dlg.querySelector('#importNotesInfo');
    if (notes.length) {
      notesRow.hidden = false;
      notesInput.checked = true;
      notesInput.disabled = false;
      notesInfo.textContent = `（${notes.length} 条${images ? ` / ${images} 张图片` : ''}）`;
    } else {
      notesRow.hidden = true;
      notesInput.checked = false;
      notesInput.disabled = true;
      notesInfo.textContent = '';
    }

    dlg.querySelector('input[name="importMode"][value="merge"]').checked = true;
    dlg.querySelector('#importWarn').hidden = true;
    const confirmBtn = dlg.querySelector('[data-role="confirm"]');
    confirmBtn.disabled = false;
    confirmBtn.textContent = '导入';
    dlg.showModal();
  }

  async function applyImport(dlg) {
    const parsed = dlg._parsed;
    if (!parsed) return;
    const mode = dlg.querySelector('input[name="importMode"]:checked').value;
    const withNotes = dlg.querySelector('#importNotes').checked && parsed.notes.length;
    const confirmBtn = dlg.querySelector('[data-role="confirm"]');
    confirmBtn.disabled = true;
    confirmBtn.textContent = '导入中…';
    try {
      LIB.importLibrary(parsed, { mode });
      if (withNotes && global.PlaceNotes && global.PlaceNotes.putMany) {
        await global.PlaceNotes.putMany(parsed.notes);
      }
      const counts = countData(parsed);
      const msg = mode === 'replace'
        ? `已替换为导入的数据：${counts.collections} 个收藏夹、${counts.routes} 条路线`
        : `导入完成：${counts.collections} 个收藏夹、${counts.routes} 条路线`;
      sessionStorage.setItem('travel-import-flash', msg);
      location.reload();
    } catch (err) {
      alert('导入失败：' + err.message);
      confirmBtn.disabled = false;
      confirmBtn.textContent = '导入';
    }
  }

  function showFlash() {
    let msg;
    try { msg = sessionStorage.getItem('travel-import-flash'); } catch (e) { return; }
    if (!msg) return;
    sessionStorage.removeItem('travel-import-flash');
    const el = document.createElement('div');
    el.className = 'share-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 300);
    }, 2800);
  }

  function bind(selector, opts) {
    const btn = document.querySelector(selector);
    if (!btn || btn.dataset.shareBound === '1') return btn;
    btn.dataset.shareBound = '1';
    btn.addEventListener('click', () => {
      open(typeof opts === 'function' ? opts() : (opts || {}));
    });
    return btn;
  }

  global.TravelShare = { open, bind };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', showFlash);
  } else {
    showFlash();
  }
})(window);
