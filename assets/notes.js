(function () {
  const DB_NAME = 'travel-viewer-notes';
  const STORE = 'notes';
  const LS_PREFIX = 'travel-note:';
  const MAX_IMAGES = 6;
  const MAX_SIDE = 1280;
  let dbPromise = null;

  function openDB() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        let req;
        try { req = indexedDB.open(DB_NAME, 1); } catch (e) { resolve(null); return; }
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) {
            db.createObjectStore(STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      });
    }
    return dbPromise;
  }

  async function readNote(id) {
    const db = await openDB();
    if (db) {
      return new Promise((resolve) => {
        try {
          const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (e) { resolve(null); }
      });
    }
    try { return JSON.parse(localStorage.getItem(LS_PREFIX + id) || 'null'); }
    catch (e) { return null; }
  }

  async function writeNote(note) {
    const db = await openDB();
    if (db) {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(note);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (e) { resolve(false); }
      });
    }
    try {
      localStorage.setItem(LS_PREFIX + note.id, JSON.stringify(note));
      return true;
    } catch (e) { return false; }
  }

  async function getAll() {
    const db = await openDB();
    if (db) {
      return new Promise((resolve) => {
        try {
          const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => resolve([]);
        } catch (e) { resolve([]); }
      });
    }
    const out = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(LS_PREFIX)) continue;
      try {
        const note = JSON.parse(localStorage.getItem(key) || 'null');
        if (note && note.id) out.push(note);
      } catch (e) {}
    }
    return out;
  }

  function mergeImages(a, b) {
    const seen = new Set();
    return [...(a || []), ...(b || [])].filter((img) => {
      if (!img || !img.data || seen.has(img.data)) return false;
      seen.add(img.data);
      return true;
    });
  }

  async function putMany(notes) {
    const list = Array.isArray(notes) ? notes.filter((n) => n && n.id) : [];
    if (!list.length) return true;
    const merged = [];
    for (const note of list) {
      const prev = await readNote(note.id);
      if (!prev) { merged.push(note); continue; }
      const text = [prev.text, note.text]
        .filter(Boolean)
        .filter((value, index, arr) => arr.indexOf(value) === index)
        .join('\n\n');
      merged.push({
        id: note.id,
        text,
        images: mergeImages(prev.images, note.images),
        updated: Date.now(),
      });
    }
    const db = await openDB();
    if (db) {
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(STORE, 'readwrite');
          const store = tx.objectStore(STORE);
          merged.forEach((note) => store.put(note));
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch (e) { resolve(false); }
      });
    }
    let ok = true;
    merged.forEach((note) => {
      try { localStorage.setItem(LS_PREFIX + note.id, JSON.stringify(note)); }
      catch (e) { ok = false; }
    });
    return ok;
  }

  function compress(file) {
    return new Promise((resolve, reject) => {
      if (!file.type || !file.type.startsWith('image/')) {
        reject(new Error('not-image')); return;
      }
      if (file.size > 20 * 1024 * 1024) {
        reject(new Error('too-large')); return;
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
          const width = Math.max(1, Math.round(img.naturalWidth * scale));
          const height = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        } catch (e) {
          reject(e);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('decode'));
      };
      img.src = url;
    });
  }

  function imageId() {
    return 'img' + Date.now() + Math.random().toString(36).slice(2, 6);
  }

  function openPreview(src) {
    let dlg = document.getElementById('notePreview');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'notePreview';
      dlg.className = 'note-preview';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', () => dlg.close());
    }
    dlg.innerHTML = '<img alt="备注图片">';
    dlg.querySelector('img').src = src;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  function mount(host, id) {
    if (!host || !id) return;
    host.innerHTML = `
      <div class="note-editor">
        <div class="note-head">
          <span>我的备注</span>
          <span class="note-local">仅保存在本机</span>
        </div>
        <textarea class="note-text" rows="3" maxlength="2000"
          placeholder="记下交通、排队时间、想点的菜…"></textarea>
        <div class="note-images" hidden></div>
        <div class="note-actions">
          <label class="note-add">添加图片
            <input class="visually-hidden" type="file" accept="image/*" multiple>
          </label>
          <button class="note-clear" type="button">清空</button>
          <span class="note-status"></span>
        </div>
      </div>`;

    const ta = host.querySelector('.note-text');
    const imagesEl = host.querySelector('.note-images');
    const fileInput = host.querySelector('.note-add input');
    const statusEl = host.querySelector('.note-status');
    const clearBtn = host.querySelector('.note-clear');

    let note = { id, text: '', images: [] };
    let dirty = false;
    let timer = null;

    const status = (text) => { statusEl.textContent = text; };
    const renderImages = () => {
      imagesEl.hidden = !note.images.length;
      imagesEl.innerHTML = note.images.map((img) =>
        `<figure class="note-thumb"><img src="${img.data}" alt="">`
        + `<button type="button" class="note-del" data-id="${img.id}" aria-label="删除图片">×</button></figure>`
      ).join('');
    };

    async function save() {
      clearTimeout(timer);
      note.updated = Date.now();
      const ok = await writeNote(note);
      status(ok ? '已保存' : '保存失败，可能空间不足');
      clearTimeout(status._timer);
      if (ok) status._timer = setTimeout(() => { if (statusEl.textContent === '已保存') status(''); }, 1600);
    }

    function schedule() {
      dirty = true;
      status('保存中…');
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    }

    readNote(id).then((saved) => {
      if (!saved) return;
      if (!dirty) {
        note.text = saved.text || '';
        ta.value = note.text;
      }
      if (!note.images.length && Array.isArray(saved.images)) {
        note.images = saved.images;
        renderImages();
      }
    });

    ta.addEventListener('input', () => {
      note.text = ta.value;
      schedule();
    });
    ta.addEventListener('blur', () => {
      if (dirty) save();
    });

    fileInput.addEventListener('change', async () => {
      const files = Array.from(fileInput.files || []);
      fileInput.value = '';
      if (!files.length) return;
      if (note.images.length >= MAX_IMAGES) {
        status(`最多 ${MAX_IMAGES} 张图片`);
        return;
      }
      status('处理图片…');
      let failed = false;
      for (const file of files) {
        if (note.images.length >= MAX_IMAGES) { status(`最多 ${MAX_IMAGES} 张图片`); break; }
        try {
          const data = await compress(file);
          note.images.push({ id: imageId(), data });
          renderImages();
          dirty = true;
        } catch (e) {
          failed = true;
        }
      }
      if (failed) status('有图片读取失败，已跳过');
      await save();
    });

    imagesEl.addEventListener('click', (ev) => {
      const del = ev.target.closest('.note-del');
      if (del) {
        note.images = note.images.filter((img) => img.id !== del.dataset.id);
        renderImages();
        save();
        return;
      }
      const img = ev.target.closest('img');
      if (img) openPreview(img.src);
    });

    clearBtn.addEventListener('click', async () => {
      if (!note.text && !note.images.length) return;
      if (!window.confirm('清空这个地点的备注和图片？')) return;
      note = { id, text: '', images: [] };
      ta.value = '';
      renderImages();
      await save();
      status('已清空');
    });
  }

  window.PlaceNotes = { mount, getAll, putMany };
})();
