// photos.js に載っている Wikimedia Commons の写真を縮小版で取得し、photos/ に保存する
// 実行: node scripts/photos.mjs (すでにある写真は取り直さない)
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const PHOTOS = new Function(`${readFileSync(new URL('photos.js', root), 'utf8')}; return PHOTOS;`)();
// app.js の photoId と同じ計算
const id = (path) => {
  let h = 5381;
  for (const c of path) h = ((h * 33) ^ c.codePointAt(0)) >>> 0;
  return h.toString(36);
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const dir = new URL('photos/', root);
mkdirSync(dir, { recursive: true });

// 地域・国・都市は大きめ、空港(3文字のコード)だけで使う写真は小さめ
const width = {};
for (const [key, path] of Object.entries(PHOTOS)) {
  width[path] = Math.max(width[path] || 0, /^[A-Z]{3}$/.test(key) ? 330 : 500);
}
const paths = Object.keys(width);
const names = new Set(paths.map((path) => `${id(path)}.jpg`));
if (names.size !== paths.length) throw new Error('写真の番号が重なっています');
for (const file of readdirSync(dir)) if (!names.has(file)) unlinkSync(new URL(file, dir));

const get = async (path, w) => {
  const file = path.slice(5);
  const thumb = `https://upload.wikimedia.org/wikipedia/commons/thumb/${path.slice(0, 5)}${encodeURIComponent(file)}/${w}px-${encodeURIComponent(file)}`;
  for (let turn = 0; turn < 6; turn++) {
    const res = await fetch(thumb, {
      headers: { 'User-Agent': 'skymap-photos/1.0 (https://github.com/satoshi-travel/skymap)' },
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (res.status !== 429 && res.status < 500) return w > 250 ? get(path, 250) : null;
    await sleep(15000 * (turn + 1));
  }
  return null;
};

let saved = 0;
const missed = [];
for (const path of paths) {
  const out = new URL(`${id(path)}.jpg`, dir);
  if (existsSync(out)) continue;
  const data = await get(path, width[path]);
  if (data?.length > 500) {
    writeFileSync(out, data);
    saved++;
  } else missed.push(path);
  await sleep(1200);
}
console.log(`写真 ${paths.length}枚、新しく保存 ${saved}枚、取れなかった ${missed.length}枚`, missed);
