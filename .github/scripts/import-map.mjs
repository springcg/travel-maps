/* 地图投稿导入：从 Issue 附件读取地图包，写入 data/maps 并更新 data/index.json。 */
import fs from 'node:fs';
import path from 'node:path';

const ISSUE_NUMBER = String(process.env.ISSUE_NUMBER || '').trim();
const ISSUE_BODY = process.env.ISSUE_BODY || '';
const MAP_FILE = process.env.MAP_FILE || '';
const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const MAPS_DIR = path.join(DATA_DIR, 'maps');
const INDEX_FILE = path.join(DATA_DIR, 'index.json');
const RESULT_FILE = path.join(ROOT, '.map-import-result.json');

function today() {
  return new Date().toISOString().slice(0, 10);
}

function actualUrl(url) {
  return String(url || '').replace(/&amp;/g, '&');
}

function attachmentUrls(body) {
  const urls = new Set();
  const re = /https:\/\/github\.com\/user-attachments\/assets\/[A-Za-z0-9-]+/g;
  let match;
  while ((match = re.exec(body))) urls.add(actualUrl(match[0]));
  const linkRe = /\((https?:\/\/[^)\s]+\.json[^)\s]*)\)/g;
  while ((match = linkRe.exec(body))) {
    const url = actualUrl(match[1]);
    if (/^https:\/\/github\.com\//.test(url)) urls.add(url);
  }
  return [...urls];
}

async function readPack() {
  if (MAP_FILE) {
    const text = fs.readFileSync(MAP_FILE, 'utf8');
    return { text, source: MAP_FILE };
  }
  const urls = attachmentUrls(ISSUE_BODY);
  if (!urls.length) throw new Error('NO_ATTACHMENT');
  let lastError = null;
  for (const url of urls) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > 4 * 1024 * 1024) throw new Error('地图包超过 4MB，请精简备注图片后再试');
      if (!text.trim().startsWith('{')) continue;
      return { text, source: url };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('附件不是 JSON 文件');
}

function pickDoc(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('地图包不是有效的 JSON 对象');
  const doc = parsed.map && typeof parsed.map === 'object' ? parsed.map : parsed;
  if (!Array.isArray(doc.groups)) throw new Error('地图包缺少 groups 数组');
  return doc;
}

function hasCoord(entry) {
  return Number.isFinite(Number(entry.lng)) && Number.isFinite(Number(entry.lat))
    && entry.lng !== '' && entry.lat !== '' && entry.lng !== null && entry.lat !== null;
}

function normalizeDoc(raw) {
  const doc = Object.assign({}, raw);
  doc.title = String(doc.title || doc.name || `地图投稿 #${ISSUE_NUMBER}`).trim();
  doc.city = String(doc.city || '');
  doc.group_mode = String(doc.group_mode || 'category');
  doc.cat_slug = doc.cat_slug && typeof doc.cat_slug === 'object' ? doc.cat_slug : {};
  doc.category_icons = doc.category_icons && typeof doc.category_icons === 'object' ? doc.category_icons : {};
  doc.pending = Array.isArray(doc.pending) ? doc.pending : [];

  const used = new Set();
  const categoryCounts = {};
  let total = 0;
  let located = 0;
  let sumLat = 0;
  let sumLng = 0;

  doc.groups = (doc.groups || []).filter((group) => group && typeof group === 'object').map((group) => {
    const out = Object.assign({}, group);
    out.title = String(group.title || group.category || '未分组');
    out.category = String(group.category || group.title);
    out.key = String(group.key || `group:${out.title}`);
    out.entries = (Array.isArray(group.entries) ? group.entries : []).filter((entry) => (
      entry && typeof entry === 'object' && String(entry.name || entry.display_name || '').trim()
    )).map((entry, index) => {
      const e = Object.assign({}, entry);
      e.name = String(entry.name || entry.display_name).trim();
      e.display_name = String(entry.display_name || e.name);
      e.category = String(entry.category || out.category);
      let id = String(entry.id || entry.poi_id || entry.placeId || `entry-${index + 1}`);
      if (used.has(id)) id = `${id}-${index + 1}`;
      used.add(id);
      e.id = id;
      e.placeId = String(entry.placeId || entry.poi_id || id);
      if (hasCoord(e)) {
        e.lng = Number(e.lng);
        e.lat = Number(e.lat);
        located += 1;
        sumLat += e.lat;
        sumLng += e.lng;
      }
      total += 1;
      categoryCounts[e.category] = (categoryCounts[e.category] || 0) + 1;
      return e;
    });
    out.entries.sort((a, b) => Number(a.num || 0) - Number(b.num || 0));
    return out;
  }).filter((group) => group.entries.length);

  doc.stats = {
    total: total + doc.pending.length,
    located,
    groups: doc.groups.length,
    pending: doc.pending.length,
    categories: categoryCounts,
  };
  doc.center = located
    ? [Number((sumLat / located).toFixed(6)), Number((sumLng / located).toFixed(6))]
    : (Array.isArray(doc.center) ? doc.center : null);
  doc.id = `map-issue-${ISSUE_NUMBER}`;
  doc.submitted_issue = Number(ISSUE_NUMBER) || null;
  doc.submitted_at = new Date().toISOString();
  if (!doc.generated) doc.generated = today();
  return doc;
}

function indexEntry(doc) {
  const categories = [...new Set(doc.groups.map((group) => group.category).filter(Boolean))];
  return {
    id: doc.id,
    city: doc.city,
    title: doc.title,
    date: today(),
    count: doc.stats.total,
    located: doc.stats.located,
    groups: doc.stats.groups,
    group_mode: doc.group_mode,
    pending: doc.stats.pending,
    categories,
    file: `maps/${doc.id}.json`,
    private: false,
  };
}

async function main() {
  let pack;
  try {
    pack = await readPack();
  } catch (err) {
    if (err.message === 'NO_ATTACHMENT') {
      console.log('Issue 里没有找到地图包附件，跳过。');
      return;
    }
    throw err;
  }
  const doc = normalizeDoc(pickDoc(JSON.parse(pack.text)));
  if (!doc.stats.total && !doc.pending.length) throw new Error('地图包里没有地点');

  fs.mkdirSync(MAPS_DIR, { recursive: true });
  fs.writeFileSync(path.join(MAPS_DIR, `${doc.id}.json`), `${JSON.stringify(doc, null, 2)}\n`);

  const index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
  index.maps = Array.isArray(index.maps) ? index.maps : [];
  const entry = indexEntry(doc);
  const at = index.maps.findIndex((item) => item.id === doc.id);
  const previous = at === -1 ? null : index.maps[at];
  if (at === -1) index.maps.unshift(entry);
  else index.maps[at] = Object.assign(previous, entry);
  index.updated = today();
  fs.writeFileSync(INDEX_FILE, `${JSON.stringify(index, null, 2)}\n`);

  const result = { id: doc.id, title: doc.title, total: doc.stats.total, source: pack.source };
  fs.writeFileSync(RESULT_FILE, JSON.stringify(result));
  console.log(`已导入 ${doc.title}（${doc.stats.total} 个地点）→ ${entry.file}`);
}

main().catch((err) => {
  console.error(`导入失败：${err.message}`);
  process.exit(1);
});
