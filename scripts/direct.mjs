// 日本の空港から直行便がある空港と所要時間(分)、乗り継ぎに使える空港を、公開データから direct.json に書き出す
// 元データ: https://github.com/Jonty/airline-route-data (毎週更新)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const SOURCE = 'https://raw.githubusercontent.com/Jonty/airline-route-data/main/airline_routes.json';
const out = process.argv[2] || 'direct.json';
const res = await fetch(SOURCE, { signal: AbortSignal.timeout(120000) });
if (!res.ok) throw new Error(`直行便データを取得できませんでした (${res.status})`);
const airports = await res.json();

const routes = {};
const add = (from, to, minutes) => {
  const list = (routes[from] ??= {});
  if (!list[to]) list[to] = minutes || 0;
};
for (const from of Object.values(airports)) {
  for (const route of from.routes || []) {
    if (from.country_code === 'JP') add(from.iata, route.iata, route.min);
    if (airports[route.iata]?.country_code === 'JP') add(route.iata, from.iata, route.min);
  }
}
// 乗り継ぎ1回で行ける空港: via[行き先] = 日本から直行便がある空港のうち、行き先へ直行便があるもの
const via = {};
const hubs = new Set(Object.entries(routes).flatMap(([from, list]) => [from, ...Object.keys(list)]));
const link = (hub, to) => {
  if (!hubs.has(hub) || !airports[to] || airports[to].country_code === 'JP' || hub === to) return;
  const list = (via[to] ??= []);
  if (!list.includes(hub)) list.push(hub);
};
for (const from of Object.values(airports)) {
  for (const route of from.routes || []) {
    link(from.iata, route.iata);
    link(route.iata, from.iata);
  }
}
const total = Object.values(routes).reduce((sum, list) => sum + Object.keys(list).length, 0);
if (total < 500) throw new Error(`直行便が少なすぎます (${total}件)。前回のデータを残します`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), routes, via }));
console.log(`直行便 ${total}件`);
