/* 我的地图：把本地地图快照转成和 data/maps/*.json 相同结构的地图文档。 */
(function (global) {
  'use strict';

  const CAT_ORDER = (global.TravelCategories && global.TravelCategories.CAT_ORDER) || [];
  const LIB = global.TravelLibrary;

  function noteKey(mapId, placeId) {
    return `local:${mapId}:${placeId}`;
  }

  function docId(mapId) {
    return `local-${mapId}`;
  }

  function groupPlaces(entries) {
    const byCat = new Map();
    (entries || []).forEach((entry) => {
      const cat = entry.category || '其他';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(entry);
    });
    const cats = [...byCat.keys()].sort((a, b) => {
      const ia = CAT_ORDER.indexOf(a);
      const ib = CAT_ORDER.indexOf(b);
      return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
    });
    return cats.map((cat) => ({
      title: cat,
      category: cat,
      key: `cat:${cat}`,
      places: byCat.get(cat),
    }));
  }

  function entriesWithIds(entries) {
    const seen = new Set();
    const out = [];
    (entries || []).forEach((entry) => {
      const pid = String(entry.placeId || entry.poi_id || entry.name || '').trim();
      if (!pid || seen.has(pid)) return;
      seen.add(pid);
      out.push(Object.assign({}, entry, { id: pid, placeId: pid }));
    });
    return out;
  }

  function toDoc(localMap) {
    if (!localMap) throw new Error('地图不存在');
    const entries = entriesWithIds(localMap.entries);
    const city = (entries.find((entry) => entry.city) || {}).city || '';
    const doc = global.TravelExport.buildData({
      title: localMap.name,
      city,
      source: '我的地图',
      groups: groupPlaces(entries),
      groupMode: 'category',
      id: docId(localMap.id),
      generated: new Date().toISOString().slice(0, 10),
    });
    doc.local = { id: localMap.id, name: localMap.name };
    if (!doc.center && entries.length) doc.center = [23.1291, 113.2644];
    return doc;
  }

  function notesById() {
    const byId = new Map();
    if (!global.PlaceNotes || !global.PlaceNotes.getAll) return Promise.resolve(byId);
    return global.PlaceNotes.getAll().then((list) => {
      (list || []).forEach((note) => {
        if (!note || !note.id) return;
        const text = String(note.text || '');
        const images = Array.isArray(note.images) ? note.images : [];
        if (!text && !images.length) return;
        byId.set(note.id, { text, images });
      });
      return byId;
    }).catch(() => byId);
  }

  async function pack(localMap) {
    const doc = toDoc(localMap);
    const byId = await notesById();
    doc.notes = [];
    doc.groups.forEach((group) => {
      group.entries.forEach((entry) => {
        const candidates = [entry.note_key, noteKey(localMap.id, entry.placeId)].filter(Boolean);
        const found = candidates.map((key) => ({ key, note: byId.get(key) })).find((item) => item.note);
        if (!found) return;
        doc.notes.push({ key: found.key, placeId: entry.placeId, name: entry.name, text: found.note.text, images: found.note.images });
        entry.user_note = { text: found.note.text, images: found.note.images };
      });
    });
    doc.submitted_from = 'my-map';
    return doc;
  }

  function safeName(value) {
    return String(value || '我的地图')
      .replace(/[\\/:*?"<>|#\s]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || '我的地图';
  }

  function packFileName(localMap) {
    return `${safeName(localMap.name)}-地图包.json`;
  }

  function issueUrl(meta, localMap) {
    const repo = String((meta && meta.repo_url) || 'https://github.com/springcg/travel-maps').replace(/\/+$/, '');
    const title = `[地图投稿] ${localMap.name}`;
    return `${repo}/issues/new?template=map-submission.md&title=${encodeURIComponent(title)}`;
  }

  global.TravelLocalMap = {
    noteKey,
    docId,
    toDoc,
    pack,
    packFileName,
    issueUrl,
  };
})(window);
