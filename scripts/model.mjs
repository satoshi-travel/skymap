// 見つかった運賃から、運賃がない日と路線の目安を計算するための係数を作る。
// log(価格) = 路線の水準 + 季節 + 曜日 + 出発までの日数 + 近い日の実績とのずれ
export const LEAD = [7, 14, 28, 60];
const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
};
const rad = Math.PI / 180;
export const km = (a, b) => {
  const h =
    Math.sin(((b[7] - a[7]) * rad) / 2) ** 2 +
    Math.cos(a[7] * rad) * Math.cos(b[7] * rad) * Math.sin(((b[8] - a[8]) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
// 0 国内、1 近距離の国際線、2 長距離
export const kind = (a, b) => (a[5] === '日本' && b[5] === '日本' ? 0 : km(a, b) < 5000 ? 1 : 2);
const zone = (b) => (b[5] === '日本' ? '日本' : b[6] || b[5]);
export const parts = (iso, today) => {
  const t = Date.parse(iso) / 864e5;
  const d = new Date(iso);
  const lead = Math.round(t - today);
  const half = d.getUTCMonth() * 2 + (d.getUTCDate() > 15 ? 1 : 0);
  return { t, s: half, w: d.getUTCDay(), l: LEAD.findIndex((x) => lead < x) + 1 || 5 };
};

// rows: [{ route:'OSA-TPE', a, b, iso, p }]
export const fit = (rows, today, flies) => {
  const data = rows.map((r) => ({ ...r, ...parts(r.iso, today), k: kind(r.a, r.b), y: Math.log(r.p) }));
  const S = [0, 1, 2].map(() => Array(24).fill(0));
  const W = [0, 1, 2].map(() => Array(7).fill(0));
  const L = [0, 1, 2].map(() => Array(6).fill(0));
  const routes = {};
  for (const r of data) (routes[r.route] ??= []).push(r);
  const base = {};
  const eff = (r) => S[r.k][r.s] + W[r.k][r.w] + L[r.k][r.l];
  const tune = (table, field, prior) => {
    const box = {};
    for (const r of data) (box[`${r.k}|${r[field]}`] ??= []).push(r.y - base[r.route] - eff(r));
    for (const id in box) {
      const [k, i] = id.split('|').map(Number);
      const n = box[id].length;
      table[k][i] += (median(box[id]) * n) / (n + prior);
    }
  };
  for (let turn = 0; turn < 12; turn++) {
    for (const route in routes) base[route] = median(routes[route].map((r) => r.y - eff(r)));
    tune(S, 's', 20);
    tune(W, 'w', 20);
    tune(L, 'l', 20);
  }
  // 路線の水準を、距離・地域・直行便の有無・出発都市から見積もる(実績が少ない路線用)
  const list = Object.keys(routes).map((route) => {
    const { a, b, k } = routes[route][0];
    return {
      route,
      k,
      o: route.slice(0, 3),
      z: zone(b),
      c: b[4],
      x: Math.log(km(a, b)),
      f: flies(route) ? 1 : 0,
      y: base[route],
      n: routes[route].length,
    };
  });
  const G = { m: [0, 0, 0], b: [0, 0, 0], f: [0, 0, 0], z: {}, c: {}, o: {} };
  const guess = (r) =>
    G.m[r.k] + G.b[r.k] * r.x + G.f[r.k] * r.f + (G.z[r.z] || 0) + (G.c[r.c] || 0) + (G.o[r.o] || 0);
  const weight = (r) => Math.min(r.n, 8);
  for (let turn = 0; turn < 60; turn++) {
    for (const k of [0, 1, 2]) {
      const g = list.filter((r) => r.k === k);
      if (g.length < 3) continue;
      const sw = g.reduce((t, r) => t + weight(r), 0);
      const e = g.map((r) => r.y - guess(r));
      G.m[k] += g.reduce((t, r, i) => t + weight(r) * e[i], 0) / sw;
      const mx = g.reduce((t, r) => t + weight(r) * r.x, 0) / sw;
      const mf = g.reduce((t, r) => t + weight(r) * r.f, 0) / sw;
      const e2 = g.map((r) => r.y - guess(r));
      const vx = g.reduce((t, r) => t + weight(r) * (r.x - mx) ** 2, 0) + 4;
      const db = g.reduce((t, r, i) => t + weight(r) * (r.x - mx) * e2[i], 0) / vx;
      G.b[k] += db;
      G.m[k] -= db * mx;
      const e3 = g.map((r) => r.y - guess(r));
      const vf = g.reduce((t, r) => t + weight(r) * (r.f - mf) ** 2, 0) + 4;
      const df = g.reduce((t, r, i) => t + weight(r) * (r.f - mf) * e3[i], 0) / vf;
      G.f[k] += df;
      G.m[k] -= df * mf;
    }
    for (const [field, prior] of [
      ['z', 10],
      ['c', 12],
      ['o', 20],
    ]) {
      const box = {};
      for (const r of list) (box[r[field]] ??= []).push(r);
      for (const id in box) {
        const sw = box[id].reduce((t, r) => t + weight(r), 0);
        const now = G[field][id] || 0;
        const res = box[id].reduce((t, r) => t + weight(r) * (r.y - guess(r) + now), 0);
        G[field][id] = res / (sw + prior);
      }
    }
  }
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const R = {};
  for (const r of list) R[r.route] = r3((r.y * r.n + guess(r) * 1.5) / (r.n + 1.5));
  const tidy = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r3(v)]));
  return {
    S: S.map((x) => x.map(r3)),
    W: W.map((x) => x.map(r3)),
    L: L.map((x) => x.map(r3)),
    R,
    m: G.m.map(r3),
    b: G.b.map(r3),
    f: G.f.map(r3),
    z: tidy(G.z),
    c: tidy(G.c),
    o: tidy(G.o),
  };
};

// near: { iso: 価格 } その路線で見つかっている運賃。近い日の実績ほど強く効かせる
export const predict = (M, a, b, route, iso, today, direct, near = {}) => {
  const k = kind(a, b);
  const eff = (d) => {
    const q = parts(d, today);
    return M.S[k][q.s] + M.W[k][q.w] + M.L[k][q.l];
  };
  const base =
    M.R[route] ??
    M.m[k] +
      M.b[k] * Math.log(km(a, b)) +
      M.f[k] * (direct ? 1 : 0) +
      (M.z[zone(b)] || 0) +
      (M.c[b[4]] || 0) +
      (M.o[route.slice(0, 3)] || 0);
  let sum = 0;
  let w = 1;
  const t = Date.parse(iso) / 864e5;
  for (const d in near) {
    const gap = Math.abs(Date.parse(d) / 864e5 - t);
    if (gap > 21) continue;
    const u = Math.exp(-gap / 5);
    sum += u * (Math.log(near[d]) - base - eff(d));
    w += u;
  }
  return Math.exp(base + eff(iso) + sum / w);
};
// 見つかった運賃の一覧から、サイトが使う係数一式を作る
export const estimate = (tables, airports, direct, today) => {
  const A = Object.fromEntries(airports.map((a) => [a[0], a]));
  const city = {};
  for (const a of [...airports].sort((x, y) => x[12] - y[12])) city[a[10]] ??= a;
  const pairs = new Set();
  for (const o in direct) {
    for (const d in direct[o]) {
      if (!A[o] || !A[d]) continue;
      pairs.add(`${A[o][10]}-${A[d][10]}`).add(`${A[d][10]}-${A[o][10]}`);
    }
  }
  const flies = (route) => pairs.has(route);
  const gather = (byAirport, byCity) => {
    const box = {};
    const add = (table, isCity) => {
      for (const route in table) {
        let [o, d] = route.split('-');
        if (!isCity) [o, d] = [A[o]?.[10], A[d]?.[10]];
        if (!city[o] || !city[d] || o === d) continue;
        const days = (box[`${o}-${d}`] ??= {});
        for (const key in table[route]) {
          const price = table[route][key][0];
          if (!days[key] || price < days[key]) days[key] = price;
        }
      }
    };
    byAirport.forEach((t) => add(t, false));
    byCity.forEach((t) => add(t, true));
    return box;
  };
  const make = (ow, cityOw, rt, cityRt) => {
    const one = gather(ow, cityOw);
    const ends = (route) => [city[route.split('-')[0]], city[route.split('-')[1]]];
    const rows = Object.entries(one).flatMap(([route, days]) => {
      const [a, b] = ends(route);
      return Object.entries(days).map(([iso, p]) => ({ route, a, b, iso, p }));
    });
    const M = fit(rows, today, flies);
    // 往復は、行きと帰りの片道の目安の合計に対する割合で表す
    const gaps = [[], [], []];
    const byRoute = {};
    for (const [route, days] of Object.entries(gather(rt, cityRt))) {
      const [a, b] = ends(route);
      for (const [key, p] of Object.entries(days)) {
        const leave = key.slice(0, 10);
        const back = new Date(Date.parse(leave) + Number(key.slice(11)) * 864e5).toISOString().slice(0, 10);
        const near = one[route];
        const sum = [leave, back].reduce(
          (t, iso) => t + predict(M, a, b, route, iso, today, flies(route), near),
          0,
        );
        const gap = Math.log(p / sum);
        gaps[kind(a, b)].push(gap);
        (byRoute[route] ??= { k: kind(a, b), g: [] }).g.push(gap);
      }
    }
    const c = gaps.map((g) => Math.round(median(g) * 1000) / 1000);
    const r = {};
    for (const [route, { k, g }] of Object.entries(byRoute)) {
      r[route] = Math.round((((median(g) - c[k]) * g.length) / (g.length + 2)) * 1000) / 1000;
    }
    return [M, { c, r }];
  };
  const [all, rtAll] = make(
    [tables.ow, tables.anyOw],
    [tables.cityOw, tables.cityAny],
    [tables.rt, tables.anyRt],
    [tables.cityRt, tables.cityRtAny],
  );
  const [dir, rtDir] = make([tables.ow], [tables.cityOw], [tables.rt], [tables.cityRt]);
  return { all, dir, rt: { all: rtAll, dir: rtDir } };
};
