const T = process.env.TRAVELPAYOUTS_TOKEN, H = 'https://api.travelpayouts.com';
const now = new Date(), today = now.toISOString().slice(0, 10);
const months = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i, 1)).toISOString().slice(0, 7));
const get = async (path, q) => {
  await new Promise((r) => setTimeout(r, 200));
  try {
    const r = await fetch(`${H}${path}?${new URLSearchParams({ currency: 'jpy', ...q })}`, { headers: { 'X-Access-Token': T }, signal: AbortSignal.timeout(20000) });
    const t = await r.text();
    if (!r.ok) return { err: r.status + ' ' + t.slice(0, 80) };
    return JSON.parse(t);
  } catch (e) { return { err: String(e).slice(0, 80) }; }
};
const flat = (d) => (Array.isArray(d) ? d : d && typeof d === 'object' ? Object.entries(d).flatMap(([k, v]) => (v && typeof v === 'object' && !v.price && !v.value ? flat(v) : [{ k, ...v }])) : []);
const dates = (b, set) => { for (const r of flat(b.data)) { const d = String(r.departure_at || r.depart_date || r.k || '').slice(0, 10); if (d >= today && /^\d{4}-/.test(d)) set.add(d); } };
const routes = [['OSA', 'TPE'], ['OSA', 'BKK'], ['OSA', 'KHH'], ['TYO', 'OKA'], ['TYO', 'HNL'], ['OSA', 'KMI'], ['OSA', 'NAN'], ['TYO', 'CDG']];
const eps = {
  forDates: (o, d, m, mo) => ['/aviasales/v3/prices_for_dates', { origin: o, destination: d, departure_at: mo, one_way: 'true', limit: 1000, market: m }],
  latest: (o, d, m, mo) => ['/aviasales/v3/get_latest_prices', { origin: o, destination: d, beginning_of_period: mo + '-01', period_type: 'month', one_way: 'true', limit: 1000, market: m }],
  matrix: (o, d, m, mo) => ['/v2/prices/month-matrix', { origin: o, destination: d, month: mo + '-01', one_way: 'true', limit: 31, market: m, show_to_affiliates: 'false' }],
  calendar: (o, d, m, mo) => ['/v1/prices/calendar', { origin: o, destination: d, depart_date: mo, calendar_type: 'departure_date', market: m }],
  grouped: (o, d, m, mo) => ['/aviasales/v3/grouped_prices', { origin: o, destination: d, departure_at: mo, group_by: 'departure_at', market: m }],
};
for (const [o, d] of routes) {
  const all = new Set();
  for (const [n, f] of Object.entries(eps)) {
    const line = [];
    for (const m of n === 'forDates' || n === 'latest' ? ['ru', 'jp', 'us', 'kr', 'tw', 'th', 'hk', 'sg', 'au', 'de', 'gb', 'kz'] : ['ru', 'jp', 'us', 'kr']) {
      const s = new Set(); let e = '';
      for (const mo of months) { const b = await get(...f(o, d, m, mo)); if (b.err) e = b.err; else dates(b, s); }
      s.forEach((x) => all.add(x));
      line.push(`${m}:${s.size}${e ? '!' + e : ''}`);
    }
    console.log('PROBE', o + '-' + d, n, line.join(' '), '累計', all.size);
  }
}
const s = await get('/aviasales/v3/get_latest_prices', { origin: 'OSA', destination: 'TPE', beginning_of_period: months[1] + '-01', period_type: 'month', one_way: 'true', limit: 3, market: 'jp' });
console.log('PROBE sample', JSON.stringify(s).slice(0, 900));
