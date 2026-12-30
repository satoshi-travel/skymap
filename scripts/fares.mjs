// Travelpayouts (Aviasales) の Data API から運賃を集め、fares.json に書き出す
// 実行: TRAVELPAYOUTS_TOKEN=... node scripts/fares.mjs out/fares.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { estimate } from './model.mjs';

const TOKEN = process.env.TRAVELPAYOUTS_TOKEN;
const HOST = process.env.FARES_API || 'https://api.travelpayouts.com';
const WAIT = Number(process.env.FARES_WAIT ?? 100);
const out = process.argv[2] || 'fares.json';
const { origins, detail, cities } = JSON.parse(
  readFileSync(new URL('./routes.json', import.meta.url), 'utf8'),
);

const now = new Date(Date.now() + 9 * 3600e3);
const today = now.toISOString().slice(0, 10);
const months = Array.from({ length: 7 }, (_, i) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1)).toISOString().slice(0, 7),
);
const ow = {};
const rt = {};
// 値はどれも [価格, 乗り継ぎ回数, 航空会社, 見つかった日(1970年からの日数)]。
// ow・rt は直行便、anyOw・anyRt は経由便、cityOw・cityAny は都市単位の片道、
// cityRt・cityRtAny は都市単位の往復(どちらも月ごとの一覧から)
const anyOw = {};
const anyRt = {};
const cityOw = {};
const cityAny = {};
const cityRt = {};
const cityRtAny = {};
const DAY = Math.floor((Date.now() + 9 * 3600e3) / 864e5);
const KEEP = 14; // 見つからなくなった運賃を残しておく日数
let calls = 0;
let failed = 0;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const keep = (table, route, key, value) => {
  const days = (table[route] ??= {});
  if (!days[key] || value[0] < days[key][0]) days[key] = value;
};

const ask = async (params, path = '/aviasales/v3/prices_for_dates') => {
  const url = `${HOST}${path}?${new URLSearchParams({ currency: 'jpy', ...params })}`;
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
    const value = [price, stops, String(row.airline || ''), DAY];
    if (!from || !to || !(price > 0) || leave < today) continue;
    if (row.currency && String(row.currency).toLowerCase() !== 'jpy') continue;
    const back = String(row.return_at || '').slice(0, 10);
    if (!back) {
      keep(stops ? anyOw : ow, `${from}-${to}`, leave, value);
      continue;
    }
    const nights = Math.round((Date.parse(back) - Date.parse(leave)) / 864e5);
    if (nights < 1 || nights > 14) continue;
    keep(stops ? anyRt : rt, `${from}-${to}`, `${leave}-${nights}`, value);
  }
};

if (!TOKEN) {
  console.log('TRAVELPAYOUTS_TOKEN がまだ登録されていないため、何もせず終わります。');
  process.exit(0);
}

// 空港ごとの運賃(航空会社つき)。1回で直行も経由も返る
const wide = { limit: 1000, sorting: 'price' };
for (const month of months) {
  for (const oneWay of ['true', 'false']) {
    for (const origin of origins) {
      for (const direct of ['true', 'false']) {
        read(await ask({ ...wide, origin, departure_at: month, one_way: oneWay, direct }));
      }
    }
    for (const origin of detail.origins) {
      for (const destination of detail.destinations) {
        if (origin === destination) continue;
        read(await ask({ ...wide, origin, destination, departure_at: month, one_way: oneWay }));
      }
    }
  }
}

// 都市ごとの片道を、月ごとの一覧で広く集める
const airports = JSON.parse(readFileSync(new URL('../airports.json', import.meta.url), 'utf8'));
const cityOf = Object.fromEntries(airports.map((a) => [a[0], a[10]]));
const directFile = new URL('../direct.json', import.meta.url);
const direct = JSON.parse(readFileSync(directFile, 'utf8')).routes;
const main = airports.filter((a) => a[5] !== '日本' && a[12] === 1).map((a) => a[10]);
const TURN = 12;
const second = [...new Set(airports.filter((a) => a[5] !== '日本' && a[12] === 2).map((a) => a[10]))].filter(
  (c) => !main.includes(c),
);
const matrix = async (city, destination, month, oneWay) => {
  const rows = await ask(
    {
      origin: city,
      destination,
      month: `${month}-01`,
      one_way: String(oneWay),
      limit: 31,
      show_to_affiliates: 'false',
    },
    '/v2/prices/month-matrix',
  );
  for (const row of rows) {
    const price = Math.round(Number(row.value));
    const leave = String(row.depart_date || '').slice(0, 10);
    const back = String(row.return_date || '').slice(0, 10);
    const stops = Number(row.number_of_changes) || 0;
    const found = Math.floor((Date.parse(row.found_at) + 9 * 3600e3) / 864e5) || DAY;
    if (!(price > 0) || leave < today || !back !== oneWay) continue;
    const nights = oneWay ? 0 : Math.round((Date.parse(back) - Date.parse(leave)) / 864e5);
    if (!oneWay && (nights < 1 || nights > 14)) continue;
    const table = oneWay ? (stops ? cityAny : cityOw) : stops ? cityRtAny : cityRt;
    keep(table, `${city}-${destination}`, oneWay ? leave : `${leave}-${nights}`, [
      price,
      stops,
      '',
      Math.min(DAY, found),
    ]);
  }
};
for (const [city, wideCity] of Object.entries(cities.origins)) {
  const list = new Set(wideCity ? [...main, ...cities.extra] : []);
  for (const from in direct) {
    if (cityOf[from] === city) for (const to in direct[from]) if (cityOf[to]) list.add(cityOf[to]);
  }
  // 海外の中規模の都市は数が多いので、TURN日で一巡するように分けて調べる
  const more = wideCity ? second.filter((c, i) => i % TURN === DAY % TURN && !list.has(c)) : [];
  list.delete(city);
  for (const destination of [...list, ...more]) {
    for (const month of months) {
      await matrix(city, destination, month, true);
      if (wideCity && list.has(destination)) await matrix(city, destination, month, false);
    }
  }
}

// 前回までに見つかった運賃を、今日見つからなかった日だけ引き継ぐ
const tables = { ow, rt, anyOw, anyRt, cityOw, cityAny, cityRt, cityRtAny };
let kept = 0;
if (existsSync(out)) {
  const old = JSON.parse(readFileSync(out, 'utf8'));
  const oldDay = Math.floor((Date.parse(old.updated) + 9 * 3600e3) / 864e5);
  for (const [name, table] of Object.entries(tables)) {
    for (const route in old[name] || {}) {
      for (const [key, value] of Object.entries(old[name][route])) {
        const [price, stops = 0, airline = '', day = oldDay] = [value].flat();
        if (key.slice(0, 10) < today || day < DAY - KEEP || table[route]?.[key]) continue;
        (table[route] ??= {})[key] = [price, stops, airline, day];
        kept++;
      }
    }
  }
}

const count = (table) => Object.values(table).reduce((sum, days) => sum + Object.keys(days).length, 0);
const sizes = Object.entries(tables).map(([name, table]) => `${name} ${count(table)}`);
console.log(`呼び出し ${calls}回、失敗 ${failed}回、引き継ぎ ${kept}件、${sizes.join('、')}`);
if (!Object.values(tables).some(count)) {
  console.error('運賃が1件も取れなかったため、前回のデータを残します。');
  process.exit(1);
}
const est = estimate(tables, airports, direct, DAY);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({ updated: new Date().toISOString(), source: 'Aviasales', ...tables, est }),
);
