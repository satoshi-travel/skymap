// Travelpayouts (Aviasales) の Data API から運賃を集め、fares.json に書き出す
// 実行: TRAVELPAYOUTS_TOKEN=... node scripts/fares.mjs out/fares.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const TOKEN = process.env.TRAVELPAYOUTS_TOKEN;
const API = process.env.FARES_API || 'https://api.travelpayouts.com/aviasales/v3/prices_for_dates';
const WAIT = Number(process.env.FARES_WAIT ?? 250);
const out = process.argv[2] || 'fares.json';
const { origins, detail } = JSON.parse(readFileSync(new URL('./routes.json', import.meta.url), 'utf8'));

const now = new Date(Date.now() + 9 * 3600e3);
const today = now.toISOString().slice(0, 10);
const months = Array.from({ length: 7 }, (_, i) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1)).toISOString().slice(0, 7),
);
const ow = {};
const rt = {};
// 経由便も含めた最安値。値は [価格, 乗り継ぎ回数]
const anyOw = {};
const anyRt = {};
let calls = 0;
let failed = 0;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const keep = (table, route, key, price) => {
  const days = (table[route] ??= {});
  if (!days[key] || price < days[key]) days[key] = price;
};
const keepAny = (table, route, key, price, stops) => {
  const days = (table[route] ??= {});
  if (!days[key] || price < days[key][0]) days[key] = [price, stops];
};

const ask = async (params) => {
  const url = `${API}?${new URLSearchParams({ currency: 'jpy', limit: 1000, sorting: 'price', ...params })}`;
  for (let turn = 0; turn < 3; turn++) {
    calls++;
    await sleep(WAIT * (1 + turn * 8));
    try {
      const res = await fetch(url, {
        headers: { 'X-Access-Token': TOKEN },
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 401 || res.status === 403) {
        throw Object.assign(new Error(`キーが受け付けられませんでした (${res.status})`), { stop: true });
      }
      if (!res.ok) continue;
      const body = await res.json();
      if (body.success === false) break;
      return Array.isArray(body.data) ? body.data : [];
    } catch (error) {
      if (error.stop) throw error;
    }
  }
  failed++;
  return [];
};

const read = (rows) => {
  for (const row of rows) {
    const from = row.origin_airport || row.origin;
    const to = row.destination_airport || row.destination;
    const price = Math.round(Number(row.price));
    const leave = String(row.departure_at || '').slice(0, 10);
    const stops = Math.max(Number(row.transfers) || 0, Number(row.return_transfers) || 0);
    if (!from || !to || !(price > 0) || leave < today) continue;
    if (row.currency && String(row.currency).toLowerCase() !== 'jpy') continue;
    const back = String(row.return_at || '').slice(0, 10);
    if (!back) {
      if (stops) keepAny(anyOw, `${from}-${to}`, leave, price, stops);
      else keep(ow, `${from}-${to}`, leave, price);
      continue;
    }
    const nights = Math.round((Date.parse(back) - Date.parse(leave)) / 864e5);
    if (nights < 1 || nights > 14) continue;
    if (stops) keepAny(anyRt, `${from}-${to}`, `${leave}-${nights}`, price, stops);
    else keep(rt, `${from}-${to}`, `${leave}-${nights}`, price);
  }
};

if (!TOKEN) {
  console.log('TRAVELPAYOUTS_TOKEN がまだ登録されていないため、何もせず終わります。');
  process.exit(0);
}

for (const month of months) {
  for (const oneWay of ['true', 'false']) {
    for (const direct of ['true', 'false']) {
      const when = { departure_at: month, one_way: oneWay, direct };
      for (const origin of origins) read(await ask({ origin, ...when }));
      for (const origin of detail.origins) {
        for (const destination of detail.destinations) {
          if (origin !== destination) read(await ask({ origin, destination, ...when }));
        }
      }
    }
  }
}

const count = (table) => Object.values(table).reduce((sum, days) => sum + Object.keys(days).length, 0);
console.log(
  `呼び出し ${calls}回、失敗 ${failed}回、片道 ${count(ow)}件、往復 ${count(rt)}件、経由 ${count(anyOw) + count(anyRt)}件`,
);
if (!count(ow) && !count(rt) && !count(anyOw) && !count(anyRt)) {
  console.error('運賃が1件も取れなかったため、前回のデータを残します。');
  process.exit(1);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ updated: new Date().toISOString(), source: 'Aviasales', ow, rt, anyOw, anyRt }),
);
