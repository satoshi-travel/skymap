(async () => {
  try {
    await loadAirports();
  } catch {
    document.getElementById('favs').innerHTML =
      '<p style="padding:120px 16px">空港データを読み込めませんでした。ページを開き直してください。</p>';
    return;
  }

  /* 直行便の一覧: DIR[日本の空港][相手の空港] = 所要時間(分) */
  let DIR = {},
    VIA = {};
  try {
    const x = await fetch('direct.json').then((r) => r.json());
    DIR = x.routes || {};
    VIA = x.via || {};
  } catch {}
  const flies = (o, d) => DIR[o]?.[d] !== undefined || DIR[d]?.[o] !== undefined;

  const $ = (i) => document.getElementById(i),
    A = AIRPORTS,
    ALL = Object.values(A),
    DAYS = 180,
    yen = (n) => '¥' + n.toLocaleString('ja-JP');
  const pad = (n) => String(n).padStart(2, '0'),
    day0 = new Date();
  day0.setHours(12, 0, 0, 0);
  const D = Array.from({ length: DAYS + 31 }, (_, i) => {
    const d = new Date(day0);
    d.setDate(d.getDate() + i);
    return {
      y: d.getFullYear(),
      m: d.getMonth() + 1,
      d: d.getDate(),
      w: d.getDay(),
      iso: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    };
  });
  const WD = '日月火水木金土',
    md = (i) => `${D[i].m}/${D[i].d}(${WD[D[i].w]})`,
    MK = D.map((x) => x.iso.slice(0, 7)),
    mk = (i) => MK[i],
    MONTHS = [...new Set(D.slice(0, DAYS).map((_, i) => mk(i)))];
  const BASES = ALL.filter((a) => a.region === '日本').map((a) => a.code);

  /* 画面の状態。saved は保存されるデータ、S は見ている条件 */
  let saved = {
    homes: [],
    active: '',
    mode: 'ow',
    nights: 4,
    stops: 'all',
    any: { ow: {}, rt: {} },
    favs: [],
    ids: {},
    quotes: {},
    fares: {},
    rt: {},
    got: '',
  };
  let S = {
    v: 'home',
    shown: 24,
    area: '',
    date: '',
    q: '',
    allk: false,
    path: [],
    tags: [],
    max: 300000,
    tz: 13,
    month: '',
    sort: 'r',
    gr: '',
    gsel: '',
    open: '',
    mon: '',
    sel: -1,
    draft: '',
  };
  const NIGHTS = [1, 2, 3, 4, 5, 6, 7, 10, 14];
  const example = () => !saved.homes.length && !saved.favs.length;
  const homes = () => (saved.homes.length ? saved.homes : example() ? ['HND', 'KIX'] : ['HND']),
    home = () => (homes().includes(saved.active) ? saved.active : homes()[0]);
  const favs = () => (example() ? ['TSA', 'FRA', 'HNL', 'BKK'] : saved.favs);
  const same = (o, d) => A[o].cc === A[d].cc;

  /* 価格: 自分の記録(q) → 取得した運賃(f) → 距離と時期からの推定(s) の順に使う */
  const rad = (x) => (x * Math.PI) / 180,
    dist = (a, b) => {
      const p = A[a],
        q = A[b];
      return (
        6371 *
        Math.acos(
          Math.min(
            1,
            Math.sin(rad(p.lat)) * Math.sin(rad(q.lat)) +
              Math.cos(rad(p.lat)) * Math.cos(rad(q.lat)) * Math.cos(rad(p.lon - q.lon)),
          ),
        )
      );
    };
  const hash = (s) => {
    let h = 2166136261;
    for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    h ^= h >>> 15;
    h = Math.imul(h, 2246822507);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
  const season = (x) => {
    const n = x.m * 100 + x.d;
    return n >= 1227 || n <= 103
      ? 1.8
      : n >= 428 && n <= 505
        ? 1.6
        : n >= 808 && n <= 816
          ? 1.6
          : n >= 718 && n <= 831
            ? 1.25
            : n >= 320 && n <= 405
              ? 1.2
              : 1;
  };
  let memo = {},
    bmemo = {};
  const F = D.map((x) => season(x) * [1, 0.95, 0.9, 0.9, 1, 1.15, 1.15][x.w]),
    routes = {};
  /* 推定の基準額。国際線は近距離でも税金や空港使用料の分だけ高くなる */
  const route = (o, d) =>
    (routes[o + d] ??= (() => {
      const k = dist(o, d);
      if (A[o].region === '日本' && A[d].region === '日本') return 4500 + k * 5;
      return 14000 + Math.min(k, 4500) * 3 + Math.max(0, k - 4500) * 6;
    })());
  const sample = (o, d, i) => route(o, d) * F[i];
  /* 記録や取得データがある路線だけ、日付ごとに詳しく調べる。記録がある路線は、その差を推定にも反映する */
  let live = new Set(),
    ratio = {};
  const index = () => {
    live = new Set([
      ...Object.keys(saved.quotes).map((k) => k.slice(0, 7)),
      ...Object.keys(saved.fares),
      ...Object.keys(saved.rt),
      ...Object.keys(saved.any.ow),
      ...Object.keys(saved.any.rt),
    ]);
    const sum = {};
    for (const k in saved.quotes) {
      const m = k.match(/^(...)-(...)-(\d{4}-\d\d-\d\d)(?:-r(\d+))?$/),
        i = m ? D.findIndex((x) => x.iso === m[3]) : -1;
      if (i < 0 || !A[m[1]] || !A[m[2]] || (m[4] && !D[i + +m[4]])) continue;
      const e = sample(m[1], m[2], i) + (m[4] ? sample(m[2], m[1], i + +m[4]) : 0),
        z = (sum[m[1] + m[2] + (m[4] ? 'rt' : 'ow')] ??= [0, 0]);
      z[0] += saved.quotes[k] / e;
      z[1]++;
    }
    ratio = {};
    for (const k in sum) ratio[k] = Math.max(0.3, Math.min(4, sum[k][0] / sum[k][1]));
  };
  const isLive = (o, d) => live.has(o + '-' + d) || (saved.mode === 'rt' && live.has(d + '-' + o)),
    near = (p) => Math.round(p / 1000) * 1000,
    kind = (o, d) => (flies(o, d) ? 's' : 'n'),
    guessed = (b) => b.s === 's' || b.s === 'n',
    quick = (o, d, i) =>
      !flies(o, d)
        ? Infinity
        : near(
            (saved.mode === 'rt' ? sample(o, d, i) + sample(d, o, i + saved.nights) : sample(o, d, i)) *
              (ratio[o + d + saved.mode] || 1),
          );
  const one = (o, d, i) => {
    const r = o + '-' + d,
      q = saved.quotes[`${r}-${D[i].iso}`],
      f = saved.fares[r]?.[D[i].iso];
    return q ? { p: q, s: 'q' } : f ? { p: f, s: 'f' } : null;
  };
  const key = (o, d, i) => `${o}-${d}-${D[i].iso}${saved.mode === 'rt' ? '-r' + saved.nights : ''}`;
  const price = (o, d, i) => {
    if (!isLive(o, d)) return { p: quick(o, d, i), s: kind(o, d) };
    const k = key(o, d, i);
    if (memo[k]) return memo[k];
    const guess = { p: quick(o, d, i), s: kind(o, d) };
    /* 「経由も含む」のときは、直行と経由の安いほう。自分の記録があればそれを優先 */
    const v =
        saved.stops === 'all' &&
        saved.any[saved.mode][o + '-' + d]?.[D[i].iso + (saved.mode === 'rt' ? `-${saved.nights}` : '')],
      cheap = (b) => (v && (!b || (b.s !== 'q' && v[0] < b.p)) ? { p: v[0], s: 'f', t: v[1] } : b);
    if (saved.mode === 'ow') return (memo[k] = cheap(one(o, d, i)) || guess);
    const q = saved.quotes[k];
    if (q) return (memo[k] = { p: q, s: 'q' });
    const f = saved.rt[o + '-' + d]?.[`${D[i].iso}-${saved.nights}`];
    if (f) return (memo[k] = cheap({ p: f, s: 'f' }));
    const a = one(o, d, i),
      b = one(d, o, i + saved.nights);
    return (memo[k] = cheap(a && b ? { p: a.p + b.p, s: 'f' } : null) || guess);
  };
  const best = (o, d, mon = '') => {
    const bk = o + d + mon;
    if (bmemo[bk]) return bmemo[bk];
    let b = null;
    if (!isLive(o, d)) {
      let p = Infinity,
        n = Math.max(0, mon ? MK.indexOf(mon) : 0);
      for (let i = 0; i < DAYS; i++)
        if (!mon || MK[i] === mon) {
          const x = quick(o, d, i);
          if (x < p) {
            p = x;
            n = i;
          }
        }
      return (bmemo[bk] = { p, s: kind(o, d), i: n });
    }
    for (let i = 0; i < DAYS; i++)
      if (!mon || mk(i) === mon) {
        const x = price(o, d, i);
        if (!b || guessed(b) - guessed(x) > 0 || (guessed(b) === guessed(x) && x.p < b.p)) b = { ...x, i };
      }
    return (bmemo[bk] = b);
  };
  const dayOf = (iso) => D.findIndex((x, i) => i < DAYS && x.iso === iso),
    pick = (o, d) => {
      const i = S.date ? dayOf(S.date) : -1;
      return i >= 0 ? { ...price(o, d, i), i } : best(o, d, S.month);
    };
  const off = {},
    offset = (tz) =>
      (off[tz] ??= (() => {
        const f = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
          }),
          p = Object.fromEntries(f.formatToParts(day0).map((x) => [x.type, +x.value]));
        return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - day0) / 9e5) / 4;
      })());
  const tdiff = (o, d) => offset(A[d].tz) - offset(A[o].tz),
    tdt = (x) => `時差 ${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}時間`;
  const shown = (o, d) => saved.stops === 'all' || flies(o, d) || !Object.keys(DIR).length;
  const mins = (o, d) => DIR[o]?.[d] || DIR[d]?.[o] || 0;
  /* 直行便がない路線は、1回の乗り継ぎで行ける空港と、直行便がある国内空港を出す */
  const inJapan = (c) => A[c].region === '日本',
    hubName = (c) => (inJapan(c) ? A[c].port : A[c].city),
    byDetour = (o, d, l) => [
      ...new Set(l.sort((x, y) => dist(o, x) + dist(x, d) - dist(o, y) - dist(y, d)).map(hubName)),
    ],
    viaOf = (o, d) =>
      byDetour(
        o,
        d,
        (inJapan(d) ? Object.keys(DIR[d] || {}).filter((h) => A[h] && inJapan(h)) : VIA[d] || []).filter(
          (h) => A[h] && !same(o, h) && !same(h, d) && flies(o, h),
        ),
      ),
    fromOf = (o, d) =>
      inJapan(d)
        ? []
        : byDetour(
            o,
            d,
            Object.keys(DIR).filter((h) => A[h] && inJapan(h) && DIR[h][d] !== undefined),
          );
  const list3 = (l) => l.slice(0, 3).join('、') + (l.length > 3 ? 'など' : ''),
    hrs = (o, d) => {
      if (!flies(o, d)) {
        const v = viaOf(o, d),
          f = fromOf(o, d);
        return (
          (v.length ? `経由便 ${list3(v)}で乗り継ぎ` : '乗り継ぎ2回以上、または定期便の情報なし') +
          (f.length ? ` ・ ${list3(f)}からは直行便あり` : '')
        );
      }
      const m = mins(o, d);
      return m ? `直行${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : '直行便あり';
    };
  const CT = ALL.reduce((m, x) => {
      const k = x.city + x.region;
      m[k] = (m[k] || 0) + 1;
      return m;
    }, {}),
    multi = (c) => CT[A[c].city + A[c].region] > 1,
    name = (c) => (!multi(c) ? A[c].city : `${A[c].city}(${A[c].port})`);
  const label = () => (saved.mode === 'rt' ? `往復・${saved.nights}泊` : '片道'),
    srcName = (s) =>
      s === 'q'
        ? '自分の記録'
        : s === 'n'
          ? '経由便。推定なし'
          : s === 'f'
            ? `Aviasalesの最安値(${saved.got}取得)`
            : '推定。実際の価格は未確認',
    money = (b) => (b.s === 'n' ? '料金未取得' : (b.s === 's' ? '約' : '') + yen(b.p));

  /* 保存: db が使えればdb、だめならこの端末 */
  let db = null,
    ready = false;
  const LS = 'fare-memo';
  const local = () => {
    try {
      localStorage.setItem(LS, JSON.stringify({ ...saved, fares: {}, rt: {}, got: '' }));
    } catch {}
  };
  const toast = (t) => {
    $('toast').textContent = t;
    $('toast').hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => ($('toast').hidden = true), 2600);
  };
  const can = () => ready || (toast('保存データを読み込み中です。少し待ってください'), false);
  const put = async (path, val) => {
    if (!db) return local();
    try {
      val === null ? await db.doc(path).delete() : await db.doc(path).set(val);
    } catch {
      toast('保存できませんでした。もう一度お試しください');
    }
  };
  const conf = () =>
    put('settings/main', {
      homes: saved.homes,
      active: saved.active,
      mode: saved.mode,
      stops: saved.stops,
      nights: saved.nights,
    });
  const okRoute = (r) => {
      const [o, d] = String(r).split('-');
      return A[o] && A[d] && o !== d;
    },
    destOf = (r) => {
      const c = String(r).split('-').pop();
      return A[c] ? c : '';
    },
    takeFavs = (l) => {
      saved.favs = [];
      saved.ids = {};
      for (const id of l) {
        const c = destOf(id);
        if (!c) continue;
        if (!saved.ids[c]) saved.favs.push(c);
        (saved.ids[c] ??= []).push(id);
      }
    },
    okP = (n) => Number.isFinite(n) && n > 0 && n < 1e8;
  const takeConf = (x) => {
    if (!x) return;
    saved.homes = (Array.isArray(x.homes) ? x.homes : []).filter((c) => BASES.includes(c));
    saved.active = String(x.active || '');
    saved.mode = x.mode === 'rt' ? 'rt' : 'ow';
    saved.nights = NIGHTS.includes(x.nights) ? x.nights : 4;
    saved.stops = x.stops === 'direct' ? 'direct' : 'all';
  };
  const changed = () => {
    memo = {};
    bmemo = {};
    index();
    draw();
  };
  const adoptData = (x) => {
    if (!x || typeof x !== 'object') return false;
    takeConf(x);
    takeFavs(Array.isArray(x.favs) ? x.favs : []);
    saved.quotes = {};
    for (const k in x.quotes || {})
      if (okP(x.quotes[k]) && okRoute(k.slice(0, 7))) saved.quotes[k] = x.quotes[k];
    return true;
  };
  const readLocal = () => {
    try {
      adoptData(JSON.parse(localStorage.getItem(LS)));
    } catch {}
  };
  const pack = () =>
      btoa(
        JSON.stringify({
          homes: saved.homes,
          active: saved.active,
          mode: saved.mode,
          stops: saved.stops,
          nights: saved.nights,
          favs: saved.favs,
          quotes: saved.quotes,
        }),
      ),
    unpack = (s) => {
      try {
        const x = JSON.parse(atob(s.trim()));
        return x && Array.isArray(x.homes) ? x : null;
      } catch {
        return null;
      }
    };
  const ALONE = !window.claude;
  const connect = async () => {
    if (ALONE) {
      readLocal();
      const m = location.hash.match(/^#s=(.+)$/),
        x = m && unpack(decodeURIComponent(m[1]));
      if (m) history.replaceState(null, '', location.pathname);
      if (x && !saved.homes.length && !saved.favs.length) {
        adoptData(x);
        local();
        toast('登録内容を読み込みました');
      }
      ready = true;
      changed();
      return;
    }
    const t = setTimeout(() => {
      if (ready) return;
      readLocal();
      ready = true;
      changed();
      toast('保存先につながらないため、この端末だけに保存します');
    }, 10000);
    try {
      const x = await window.claude?.use?.('db');
      if (!x) return;
      const got = {},
        mark = (k) => {
          got[k] = 1;
          if (got.c && got.f && got.q) {
            clearTimeout(t);
            db = x;
            ready = true;
          }
          changed();
        },
        bad = () => {};
      x.doc('settings/main').onSnapshot((s) => {
        if (s.exists) takeConf(s.data());
        mark('c');
      }, bad);
      x.collection('favs').onSnapshot((s) => {
        takeFavs(
          s.docs
            .map((d) => ({ id: d.id, at: +d.data().at || 0 }))
            .sort((a, b) => a.at - b.at)
            .map((d) => d.id),
        );
        mark('f');
      }, bad);
      x.collection('quotes').onSnapshot((s) => {
        saved.quotes = {};
        for (const d of s.docs) if (okP(d.data().price)) saved.quotes[d.id] = d.data().price;
        mark('q');
      }, bad);
      x.collection('fares').onSnapshot((s) => {
        saved.fares = {};
        for (const d of s.docs)
          if (okRoute(d.id)) {
            const o = {},
              z = d.data().days || {};
            for (const k in z) if (okP(z[k])) o[k] = z[k];
            saved.fares[d.id] = o;
          }
        changed();
      }, bad);
    } catch {}
  };
  /* GitHub Actionsが1日1回書き出す運賃。まだ無ければ推定のまま */
  const FARES = 'https://raw.githubusercontent.com/satoshi-travel/skymap/data/fares.json';
  const loadDirect = async () => {
    try {
      const x = await fetch(FARES.replace('fares.json', 'direct.json'), { cache: 'no-cache' }).then((r) =>
        r.ok ? r.json() : null,
      );
      if (x?.routes?.HND) {
        DIR = x.routes;
        VIA = x.via || VIA;
        changed();
      }
    } catch {}
  };
  const loadFares = async () => {
    try {
      const x = await fetch(FARES, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null));
      if (!x) return;
      const take = (t) => {
        const o = {};
        for (const k in t || {})
          if (okRoute(k)) o[k] = Object.fromEntries(Object.entries(t[k]).filter((z) => okP(z[1])));
        return o;
      };
      saved.fares = take(x.ow);
      saved.rt = take(x.rt);
      const takeAny = (t) => {
        const o = {};
        for (const k in t || {})
          if (okRoute(k))
            o[k] = Object.fromEntries(
              Object.entries(t[k]).filter((z) => okP(z[1]?.[0]) && z[1][1] > 0 && z[1][1] < 9),
            );
        return o;
      };
      saved.any = { ow: takeAny(x.anyOw), rt: takeAny(x.anyRt) };
      const d = new Date(x.updated);
      saved.got = `${d.getMonth() + 1}/${d.getDate()}`;
      changed();
    } catch {}
  };
  const adopt = () => {
    if (!saved.homes.length) {
      saved.homes = [...homes()];
      saved.active = saved.homes[0];
      conf();
    }
  };
  const toggle = (c) => {
    if (!can()) return;
    const has = saved.favs.includes(c);
    if (!has) {
      adopt();
      saved.favs.push(c);
      saved.ids[c] = [c];
      put('favs/' + c, { at: Date.now() });
    } else {
      const ids = saved.ids[c] || [c];
      saved.favs = saved.favs.filter((x) => x !== c);
      delete saved.ids[c];
      for (const id of ids) put('favs/' + id, null);
    }
    toast(has ? `${name(c)}をお気に入りから外しました` : `${name(c)}をお気に入りに追加しました`);
    draw();
  };

  /* 部品 */
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const star = (c) => {
    const on = saved.favs.includes(c);
    return `<button class="star" data-star="${c}" aria-pressed="${on}" aria-label="${esc(name(c))}を${on ? 'お気に入りから外す' : 'お気に入りに追加'}"><svg viewBox="0 0 24 24"><path d="M12 3.500l2.600 5.600 6.100.700-4.500 4.200 1.200 6L12 17l-5.400 3 1.200-6-4.500-4.200 6.100-.700z"/></svg></button>`;
  };
  const place = (d) => (A[d].region === '日本' ? '日本' : A[d].country),
    purpose = (d) => [...A[d].tags].map((t) => TAGS[t]).join(' / ');
  const card = (o, d, b, day) => {
    const tag = { s: '推定', n: '経由便', q: '自分の記録', f: b.t ? `取得価格(乗継${b.t}回)` : '取得価格' }[
        b.s
      ],
      date = b.s !== 'n' && (day || b.s !== 's') ? ` ${D[b.i].m}/${D[b.i].d}発` : '';
    return `<article class="card${day ? ' day' : ''}"><button class="inf" data-open="${o}-${d}"><span class="rt">${o} → ${d}　${place(d)}</span><strong>${esc(name(d))}</strong><span class="rt">${hrs(o, d)} ・ ${tdt(tdiff(o, d))}${purpose(d) ? ' ・ ' + purpose(d) : ''}</span></button><div class="pr${guessed(b) ? ' est' : ''}${b.s === 'n' ? ' no' : ''}"><span class="n">${money(b)}</span><span>${tag}${date}</span></div><button class="by" data-open="${o}-${d}">日付別</button>${day ? `<a class="by tc" target="_blank" rel="noopener" href="${esc(link(o, d, b.i))}">Trip.com</a>` : ''}${star(d)}</article>`;
  };
  const dirChip = () =>
    [
      ['all', '経由も含む'],
      ['direct', '直行便だけ'],
    ]
      .map(
        ([k, t]) => `<button class="chip" data-dir="${k}" aria-pressed="${saved.stops === k}">${t}</button>`,
      )
      .join('');
  const homeChips = () =>
    homes()
      .map(
        (c) => `<button class="chip" data-home="${c}" aria-pressed="${c === home()}">${A[c].port}</button>`,
      )
      .join('') + `<button class="chip" data-v="setup" aria-label="拠点を追加・変更">＋</button>`;
  const monSel = (v) =>
    `<option value="">今後半年</option>` +
    MONTHS.map((m) => `<option value="${m}"${m === v ? ' selected' : ''}>${+m.slice(5)}月</option>`).join('');

  /* 画面 */
  const sampleNote = () => '「約」は距離と時期から計算した推定で、実際の運賃ではありません。';
  const drawBases = () =>
    document.querySelectorAll('[data-homes]').forEach((e) => (e.innerHTML = homeChips()));
  const span = (i) => `${md(i)}発${saved.mode === 'rt' ? ` → ${md(i + saved.nights)}帰り` : ''}`;
  const nightSel = () =>
    NIGHTS.map((n) => `<option value="${n}"${n === saved.nights ? ' selected' : ''}>${n}泊</option>`).join(
      '',
    );
  const drawHome = () => {
    const o = home(),
      i = S.date ? dayOf(S.date) : -1,
      all = favs().filter((d) => !same(o, d)),
      L = all
        .map((d) => ({ d, b: i >= 0 ? { ...price(o, d, i), i } : best(o, d) }))
        .sort((x, y) => x.b.p - y.b.p),
      skip = favs().length - all.length;
    $('hopt').innerHTML =
      [
        ['ow', '片道'],
        ['rt', '往復'],
      ]
        .map(
          ([m, t]) =>
            `<button class="chip" data-mode="${m}" aria-pressed="${saved.mode === m}">${t}</button>`,
        )
        .join('') +
      (saved.mode === 'rt' ? `<select id="hn" aria-label="泊数">${nightSel()}</select>` : '') +
      dirChip();
    $('hd').value = S.date;
    $('hd').min = D[0].iso;
    $('hd').max = D[DAYS - 1].iso;
    $('hprev').disabled = i <= 0;
    $('hnext').disabled = i < 0 || i >= DAYS - 1;
    $('hclr').hidden = i < 0;
    $('when').textContent =
      i >= 0
        ? `${span(i)}の料金を安い順に比較中`
        : `日付を選ぶと、お気に入り全部の料金をその日で比べられます`;
    $('note').textContent =
      (example() ? '例として4つの行き先を表示しています。お気に入りを追加すると入れ替わります。' : '') +
      (L.some((x) => x.b.s === 's') ? sampleNote() : '') +
      (skip ? ` ${A[o].port}と同じ都市の行き先は省いています。` : '');
    $('favs').innerHTML =
      L.map((x) => card(o, x.d, x.b, i >= 0)).join('') ||
      '<p style="padding:24px 0">お気に入りの行き先がまだありません。検索で☆を押すと、ここに並びます。</p>';
  };
  const homeDate = (v) => {
    S.date = v && dayOf(v) >= 0 ? v : '';
    if (v && !S.date) toast('今日から半年先までの日付を選んでください');
    if (S.date) S.month = '';
    drawHome();
  };
  const inPath = (a, p) => p.every((x, i) => a.path[i] === x);
  const kana = (s) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96))
      .replace(/[\s・ー]/g, '');
  const KEY = new Map(
    ALL.map((a) => [a.code, kana([a.city, a.en, a.port, a.country, a.sub, a.kw].join('|'))]),
  );
  const drawFilters = () => {
    $('fdir').innerHTML = dirChip();
    $('tags').innerHTML = Object.entries(TAGS)
      .map(
        ([k, t]) => `<button class="chip" data-tag="${k}" aria-pressed="${S.tags.includes(k)}">${t}</button>`,
      )
      .join('');
    $('q').value = S.q;
    $('fp').value = S.max;
    $('ft').value = S.tz;
    $('fs').value = S.sort;
    $('fm').innerHTML = monSel(S.month);
    $('fd').value = S.date;
    $('fd').min = D[0].iso;
    $('fd').max = D[DAYS - 1].iso;
  };
  const drawSearch = () => {
    const o = home(),
      q = kana(S.q);
    $('lp').textContent = S.max >= 300000 ? '上限なし' : yen(S.max) + 'まで';
    $('lt').textContent = S.tz >= 13 ? '指定なし' : S.tz ? `${S.tz}時間以内` : 'なし';
    const hit = ALL.filter(
      (a) =>
        !same(o, a.code) &&
        shown(o, a.code) &&
        (q ? a.code.toLowerCase() === q || KEY.get(a.code).includes(q) : inPath(a, S.path)) &&
        S.tags.every((t) => a.tags.includes(t)),
    )
      .map((a) => ({ a, b: pick(o, a.code), t: Math.abs(tdiff(o, a.code)), k: dist(o, a.code) }))
      .filter((x) => (S.max >= 300000 || x.b.p <= S.max) && (S.tz >= 13 || x.t <= S.tz));
    const n = S.path.length,
      g = {};
    if (!q)
      for (const x of hit) {
        const k = x.a.path[n];
        if (k && k !== x.a.code) {
          (g[k] ??= { c: 0, p: Infinity }).c++;
          g[k].p = Math.min(g[k].p, x.b.p);
        }
      }
    $('crumb').hidden = !!q || !n;
    $('crumb').innerHTML =
      `<button data-cut="0">世界</button>` +
      S.path.map((p, i) => `<span>／</span><button data-cut="${i + 1}">${p}</button>`).join('');
    const all = Object.keys(g).sort((a, b) =>
        n ? g[a].p - g[b].p : REGIONS.indexOf(a) - REGIONS.indexOf(b),
      ),
      ks = S.allk ? all : all.slice(0, 12),
      sig = ks.map((k) => k + g[k].c + g[k].p).join();
    $('allk').hidden = ks.length === all.length;
    $('allk').textContent = `残り${all.length - ks.length}の国・地域も表示`;
    if (drawSearch.sig !== sig) {
      drawSearch.sig = sig;
      $('kids').innerHTML = ks
        .map(
          (k) => `<button data-in="${k}"><strong>${k}</strong><span class="rt">${g[k].c}空港</span></button>`,
        )
        .join('');
    }
    hit.sort((x, y) =>
      S.sort === 't'
        ? x.t - y.t || x.b.p - y.b.p
        : S.sort === 'k'
          ? x.k - y.k
          : S.sort === 'p'
            ? x.b.p - y.b.p
            : x.a.t - y.a.t || x.b.p - y.b.p,
    );
    $('cnt').textContent = `${A[o].port}発 ${hit.length.toLocaleString()}空港`;
    $('cnd').textContent =
      `${label()}、${S.date ? md(dayOf(S.date)) + '出発' : S.month ? +S.month.slice(5) + '月' : '今後半年'}。${sampleNote()}`;
    $('more').hidden = hit.length <= S.shown;
    $('res').innerHTML =
      hit
        .slice(0, S.shown)
        .map(({ a, b }) => card(o, a.code, b, !!S.date))
        .join('') ||
      '<p style="padding:24px 0">条件に合う空港がありません。別の言葉で探すか、条件をゆるめてください。</p>';
  };
  const AREAS = ['北海道', '東北', '関東', '中部', '近畿', '中国地方', '四国', '九州', '沖縄'];
  const drawSetup = () => {
    $('bases').innerHTML = AREAS.map(
      (r) =>
        `<div class="ar"><b>${r}</b><div class="chips">${BASES.filter((c) => A[c].country === r)
          .map(
            (c) =>
              `<button class="chip" data-base="${c}" aria-pressed="${saved.homes.includes(c)}">${A[c].port}</button>`,
          )
          .join('')}</div></div>`,
    ).join('');
    $('fl').innerHTML =
      saved.favs
        .map(
          (c) =>
            `<button class="chip" data-star="${c}" aria-label="${esc(name(c))}を外す">${esc(name(c))} ×</button>`,
        )
        .join('') + `<button class="chip" data-v="search">＋ 追加</button>`;
    $('code').value = pack();
    $('modes').innerHTML =
      `<button class="chip" data-mode="ow" aria-pressed="${saved.mode === 'ow'}">片道</button>` +
      NIGHTS.map(
        (n) =>
          `<button class="chip" data-mode="rt" data-n="${n}" aria-pressed="${saved.mode === 'rt' && saved.nights === n}">往復 ${n}泊</button>`,
      ).join('');
    const q = Object.keys(saved.quotes).length,
      f = new Set([saved.fares, saved.rt, saved.any.ow, saved.any.rt].flatMap(Object.keys)).size;
    $('srcs').textContent =
      `自分の記録 ${q}件、取得した運賃 ${f}路線${saved.got ? `(${saved.got}更新、Aviasales)` : ''}。それ以外は「約」を付けた推定です。推定は直行便がある路線だけに出し、経由便の路線は「料金未取得」と表示します。推定は距離と時期から計算した目安です。実際の運賃ではありません。価格を記録した路線は、その額に合わせて推定も補正します。`;
  };

  /* 日付別カレンダー */
  /* 空港を指定して開く。city が true なら都市全体で開く */
  const link = (o, d, i, city) => {
    const q = new URLSearchParams({
      dcity: (city ? A[o].cc : o).toLowerCase(),
      acity: (city ? A[d].cc : d).toLowerCase(),
      ddate: D[i].iso,
    });
    if (saved.mode === 'rt') q.set('rdate', D[i + saved.nights].iso);
    if (!city) {
      q.set('dairport', o.toLowerCase());
      q.set('aairport', d.toLowerCase());
    }
    for (const [k, v] of Object.entries({
      triptype: saved.mode,
      class: 'y',
      quantity: '1',
      locale: 'ja-JP',
      curr: 'JPY',
      nonstoponly: saved.stops === 'direct' ? 'on' : 'off',
    }))
      q.set(k, v);
    return 'https://jp.trip.com/flights/showfarefirst?' + q;
  };
  const short = (b) =>
    b.s === 'n'
      ? 'ー'
      : b.s === 's'
        ? `約${(b.p / 10000).toFixed(1)}万`
        : b.p < 100000
          ? b.p.toLocaleString('ja-JP')
          : (b.p / 10000).toFixed(1) + '万';
  const drawDlg = () => {
    const g = $('dlg');
    if (!S.open) {
      if (g.open) g.close();
      return;
    }
    const [o, d] = S.open.split('-'),
      b = best(o, d),
      ix = D.slice(0, DAYS)
        .map((_, i) => i)
        .filter((i) => mk(i) === S.mon),
      bm = best(o, d, S.mon),
      v = ix
        .map((i) => price(o, d, i))
        .filter((x) => !guessed(x))
        .map((x) => x.p)
        .sort((x, y) => x - y),
      lo = v.length > 3 ? v[Math.floor(v.length / 3)] : 0,
      x = price(o, d, S.sel),
      mi = MONTHS.indexOf(S.mon);
    g.innerHTML = `<div class="dh"><div><span class="rt">${o} → ${d}　${place(d)}</span><h2>${esc(name(d))}</h2><span class="rt">${tdt(tdiff(o, d))} ・ ${hrs(o, d)}${purpose(d) ? ' ・ ' + purpose(d) : ''}</span></div>${star(d)}<button id="cl" aria-label="閉じる"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
 <div class="db"><p>${b.s === 'n' ? '経由便の路線です。乗り継ぎ方で料金が大きく変わるため、推定は出していません。Trip.comで見た額を記録すると、ここに表示されます。' : b.s === 's' ? `${label()}の実際の価格はまだありません。「約」は推定です。` : `${label()}で確認できた最安 <span class="n" style="font-size:28px">${yen(b.p)}</span> ${md(b.i)}`}</p>
 <div class="mo"><button class="chip" data-mon="${mi - 1}" ${mi ? '' : 'disabled style="opacity:.3"'}>前の月</button><h2>${+S.mon.slice(0, 4)}年${+S.mon.slice(5)}月</h2><button class="chip" data-mon="${mi + 1}" ${mi < MONTHS.length - 1 ? '' : 'disabled style="opacity:.3"'}>次の月</button></div>
 <div class="cal">${[...WD].map((w) => `<span>${w}</span>`).join('')}${'<i></i>'.repeat(D[ix[0]].w)}${ix
   .map((i) => {
     const p = price(o, d, i);
     return `<button data-day="${i}" aria-pressed="${i === S.sel}" class="${guessed(p) ? 'es' : i === bm.i ? 'best' : p.p <= lo ? 'lo' : ''} ${p.s === 'q' ? 'rec' : ''}">${D[i].d}<span class="n">${short(p)}</span></button>`;
   })
   .join('')}</div>
 <div class="pick"><div><b>${esc(name(o))} → ${esc(name(d))}</b><br><b>${md(S.sel)}出発${saved.mode === 'rt' ? `、${md(S.sel + saved.nights)}帰国` : ''}</b><p><span class="n big">${money(x)}</span> <span class="m">${srcName(x.s)}${x.t ? `・乗継${x.t}回` : ''}</span></p></div>
 <div><a class="go" target="_blank" rel="noopener" href="${link(o, d, S.sel).replace(/&/g, '&amp;')}">Trip.comで実際の価格を見る</a><p class="m" style="padding-top:8px">${o}・${d}の空港を指定して開きます。うまく出ないときは <a target="_blank" rel="noopener" href="${link(o, d, S.sel, true).replace(/&/g, '&amp;')}">都市全体で検索</a></p></div>
 <form id="rec" class="chips"><label for="rp" style="width:100%;font-weight:700">見た価格を記録(${label()}、円)</label><input class="in" id="rp" inputmode="numeric" placeholder="例 24800" style="width:150px"><button class="chip">記録する</button>${x.s === 'q' && saved.quotes[key(o, d, S.sel)] ? '<button type="button" class="chip" id="del">記録を消す</button>' : ''}</form></div></div>`;
    $('rp').value = S.draft;
    if (!g.open) g.showModal();
  };
  const open = (r) => {
    const [o, d] = r.split('-'),
      b = best(o, d, S.month);
    const i = S.date ? dayOf(S.date) : b.i;
    S.open = r;
    S.sel = i < 0 ? b.i : i;
    S.mon = mk(S.sel);
    S.draft = '';
    drawDlg();
    $('dlg').scrollTop = 0;
  };

  /* 地球儀 */
  let world = null,
    fine = null,
    jp = null,
    rot = [-128, -24],
    zoom = 1,
    hits = [],
    raf = 0,
    anim = 0;
  const cv = $('cv'),
    cx = cv.getContext('2d'),
    proj = d3.geoOrthographic().clipAngle(90);
  const calm = () => matchMedia('(prefers-reduced-motion:reduce)').matches,
    LL = (c) => [A[c].lon, A[c].lat];
  const stars = Array.from({ length: 110 }, (_, i) => [
    hash('x' + i),
    hash('y' + i),
    hash('r' + i) * 1.3 + 0.4,
  ]);
  const prep = (w, skip) =>
    topojson
      .feature(w, w.objects.countries)
      .features.filter((f) => !(skip && f.properties.name === 'Japan'))
      .map((f) => {
        const c = d3.geoCentroid(f);
        let r = 0;
        const walk = (a) =>
          typeof a[0] === 'number' ? (r = Math.max(r, d3.geoDistance(c, a))) : a.forEach(walk);
        walk(f.geometry.coordinates);
        return { f, c, r };
      });
  const base = () => {
    const W = cv.clientWidth,
      H = cv.clientHeight;
    return { W, H, R: Math.min(W * 0.45, (H - 410) * 0.5), X: W / 2, Y: 122 + (H - 410) / 2 };
  };
  const spot = (o, c) => {
    const f = d3.geoInterpolate(o, c),
      h = Math.min(0.32, d3.geoDistance(o, c) * 0.16) * Math.min(1, 2.2 / zoom);
    return (t) => {
      const g = f(t),
        k = 1 + h * Math.sin(Math.PI * t),
        p = proj(g),
        T = proj.translate();
      return [T[0] + (p[0] - T[0]) * k, T[1] + (p[1] - T[1]) * k, g];
    };
  };
  const load = () => {
    if (zoom < 2.2 || load.on) return;
    load.on = 1;
    Promise.all(
      ['./world50.json', './japan.json'].map((u) =>
        fetch(u).then((r) => {
          if (!r.ok) throw 0;
          return r.json();
        }),
      ),
    )
      .then(([w, j]) => {
        fine = prep(w, true);
        jp = j;
        tick();
      })
      .catch(() => {
        load.on = 0;
      });
  };
  const T1 = ALL.reduce((m, a) => {
      if (a.t === 1) m[a.city] = (m[a.city] || 0) + 1;
      return m;
    }, {}),
    tag = (a) =>
      a.region === '日本'
        ? multi(a.code)
          ? a.port
          : a.city
        : a.t === 1 && T1[a.city] > 1
          ? `${a.city}(${a.port})`
          : a.city;
  const wid = new Map(),
    PT = ALL.map((a) => ({ a, c: [a.lon, a.lat] }));
  const paint = () => {
    raf = 0;
    const { W, H, R: r0, X, Y } = base();
    if (!W || S.v !== 'globe') return;
    const q = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(W * q) || cv.height !== Math.round(H * q)) {
      cv.width = Math.round(W * q);
      cv.height = Math.round(H * q);
    }
    load();
    cx.setTransform(q, 0, 0, q, 0, 0);
    cx.clearRect(0, 0, W, H);
    cx.fillStyle = '#fff';
    for (const [x, y, r] of stars) {
      cx.globalAlpha = 0.2 + r * 0.3;
      cx.beginPath();
      cx.arc(x * W, y * H, r * 0.8, 0, 7);
      cx.fill();
    }
    cx.globalAlpha = 1;
    const R = r0 * zoom;
    proj
      .scale(R)
      .translate([X, Y])
      .rotate(rot)
      .clipExtent([
        [-20, -20],
        [W + 20, H + 20],
      ]);
    const gp = d3.geoPath(proj, cx),
      cen = [-rot[0], -rot[1]];
    if (zoom < 3) {
      const g = cx.createRadialGradient(X, Y, R * 0.98, X, Y, R * 1.2);
      g.addColorStop(0, '#a9c8ff80');
      g.addColorStop(0.25, '#7ea6f030');
      g.addColorStop(1, '#7ea6f000');
      cx.fillStyle = g;
      cx.beginPath();
      cx.arc(X, Y, R * 1.2, 0, 7);
      cx.fill();
    }
    {
      const g = cx.createRadialGradient(X - R * 0.4, Y - R * 0.5, R * 0.05, X, Y, R);
      g.addColorStop(0, '#2c4a78');
      g.addColorStop(0.65, '#14233f');
      g.addColorStop(1, '#0a1224');
      cx.fillStyle = zoom < 3 ? g : '#14213a';
      cx.beginPath();
      cx.arc(X, Y, R, 0, 7);
      cx.fill();
    }
    cx.beginPath();
    gp(grat);
    cx.strokeStyle = '#ffffff12';
    cx.lineWidth = 0.7;
    cx.stroke();
    const view = Math.min(
        1.56,
        Math.asin(Math.min(1, Math.hypot(Math.max(X, W - X), Math.max(Y, H - Y)) / R)) + 0.02,
      ),
      set = zoom >= 2.2 && fine && jp ? fine : world;
    if (set) {
      cx.beginPath();
      for (const x of set) if (d3.geoDistance(x.c, cen) - x.r < view) gp(x.f);
      cx.fillStyle = S.gr === '日本' && zoom >= 2.2 ? '#26344d' : '#3d5273';
      cx.fill();
      cx.strokeStyle = '#a9c0e03d';
      cx.lineWidth = 0.7;
      cx.stroke();
      if (set === fine) {
        cx.beginPath();
        gp(jp.land);
        cx.fillStyle = '#50698f';
        cx.fill();
        cx.strokeStyle = '#c4d8f580';
        cx.lineWidth = 0.8;
        cx.stroke();
        if (zoom > 4) {
          cx.beginPath();
          gp(jp.borders);
          cx.strokeStyle = '#c4d8f54d';
          cx.lineWidth = 0.8;
          cx.stroke();
        }
      }
    }
    const o = home(),
      O = LL(o),
      lim = S.gr === 'fav' ? 4 : S.gr ? 4 : zoom < 1.5 ? 1 : zoom < 2.4 ? 2 : zoom < 4 ? 3 : 4,
      seen = [],
      fv = favs(),
      cz = Math.cos(view);
    const u = (c) => {
        const l = (c[0] * Math.PI) / 180,
          p = (c[1] * Math.PI) / 180;
        return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
      },
      cu = u(cen);
    cx.fillStyle = '#bcd6ff';
    cx.globalAlpha = 0.5;
    for (const x of PT) {
      const v = (x.u ??= u(x.c));
      if (v[0] * cu[0] + v[1] * cu[1] + v[2] * cu[2] < cz) continue;
      const p = proj(x.c);
      if (!p || p[0] < -10 || p[0] > W + 10 || p[1] < -10 || p[1] > H + 10) continue;
      cx.fillRect(p[0] - 0.8, p[1] - 0.8, 1.6, 1.6);
      const a = x.a;
      if (
        !same(o, a.code) &&
        shown(o, a.code) &&
        (a.code === S.gsel ||
          (a.t <= lim &&
            (S.gr === 'fav'
              ? fv.includes(a.code)
              : S.gr
                ? a.region === S.gr && (!S.area || S.gr === '日本' || a.sub === S.area)
                : a.region !== '日本' || zoom >= 3)))
      )
        seen.push({ a, c: x.c, p, b: pick(o, a.code) });
    }
    cx.globalAlpha = 1;
    seen.sort((x, y) => (y.a.code === S.gsel) - (x.a.code === S.gsel) || x.a.t - y.a.t || x.b.p - y.b.p);
    const arc = (c, on) => {
      const at = spot(O, c);
      cx.beginPath();
      let pen = 0;
      for (let i = 0; i <= 48; i++) {
        const [x, y, g] = at(i / 48);
        if (d3.geoDistance(g, cen) < Math.PI / 2 || Math.hypot(x - X, y - Y) > R) {
          pen ? cx.lineTo(x, y) : cx.moveTo(x, y);
          pen = 1;
        } else pen = 0;
      }
      cx.strokeStyle = on ? '#ffb070' : '#dce9ff';
      cx.globalAlpha = on ? 1 : 0.26;
      cx.lineWidth = on ? 2.5 : 1;
      cx.stroke();
      cx.globalAlpha = 1;
    };
    hits = [];
    const box = [[W - 60, H - 436, W, H - 334]],
      tags = [],
      top = S.gr && AR[S.gr] ? 164 : 114,
      free = (r) => box.every((b) => r[0] > b[2] || r[2] < b[0] || r[1] > b[3] || r[3] < b[1]);
    cx.textBaseline = 'middle';
    cx.font = '500 13px Figtree,"Zen Kaku Gothic New",sans-serif';
    const place = (p, t, k) => {
      if (!wid.has(t)) wid.set(t, cx.measureText(t).width + 16);
      const w = wid.get(t);
      for (const [dx, dy] of [
        [9, -12],
        [-w - 9, -12],
        [-w / 2, 10],
        [-w / 2, -34],
      ]) {
        const r = [p[0] + dx, p[1] + dy, p[0] + dx + w, p[1] + dy + 24];
        if (r[0] > 2 && r[2] < W - 2 && r[1] > top && r[3] < H - 190 && free(r)) {
          box.push(r);
          tags.push({ r, t, k });
          return r;
        }
      }
      return null;
    };
    const near = d3.geoDistance(O, cen) < view,
      op = proj(O);
    if (near) place(op, A[o].port + '発', 2);
    if (S.gsel && A[S.gsel] && !same(o, S.gsel)) arc(LL(S.gsel), true);
    let arcs = 0;
    for (const x of seen) {
      const s = x.a.code === S.gsel,
        r = place(x.p, `${tag(x.a)}  ${x.b.s === 'n' ? '経由' : money(x.b)}`, s ? 1 : 0);
      if (r && !s && arcs++ < 40) arc(x.c, false);
      hits.push({ k: x.a.code, p: x.p, r });
      cx.beginPath();
      cx.arc(x.p[0], x.p[1], s ? 11 : r ? 6.5 : 4, 0, 7);
      cx.fillStyle = '#ffb07045';
      cx.fill();
      cx.beginPath();
      cx.arc(x.p[0], x.p[1], s ? 5 : r ? 3 : 2, 0, 7);
      cx.fillStyle = s ? '#ffb070' : '#ffe6cf';
      cx.fill();
    }
    if (near) {
      cx.beginPath();
      cx.arc(op[0], op[1], 12, 0, 7);
      cx.fillStyle = '#ffffff33';
      cx.fill();
      cx.beginPath();
      cx.arc(op[0], op[1], 5, 0, 7);
      cx.fillStyle = '#fff';
      cx.fill();
    }
    for (const g of tags) {
      cx.fillStyle = g.k === 2 ? '#fff' : g.k ? '#0b7d64' : '#0a0f1cdb';
      cx.beginPath();
      cx.roundRect(g.r[0], g.r[1], g.r[2] - g.r[0], 24, 4);
      cx.fill();
      if (!g.k) {
        cx.strokeStyle = '#ffffff2e';
        cx.lineWidth = 1;
        cx.stroke();
      }
      cx.fillStyle = g.k === 2 ? '#0b0f1a' : '#fff';
      cx.fillText(g.t, g.r[0] + 8, (g.r[1] + g.r[3]) / 2 + 1);
    }
    if (S.gsel && A[S.gsel] && !same(o, S.gsel) && !calm()) {
      const at = spot(O, LL(S.gsel)),
        t = (performance.now() / 4200) % 1,
        a = at(t),
        b = at(Math.min(1, t + 0.02));
      if (d3.geoDistance(a[2], cen) < 1.5) {
        cx.save();
        cx.translate(a[0], a[1]);
        cx.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
        cx.fillStyle = '#fff';
        cx.beginPath();
        cx.moveTo(13, 0);
        cx.lineTo(9, -2.2);
        cx.lineTo(3, -2.2);
        cx.lineTo(-4, -12);
        cx.lineTo(-7, -12);
        cx.lineTo(-3, -2.2);
        cx.lineTo(-9, -2);
        cx.lineTo(-12, -6);
        cx.lineTo(-14, -6);
        cx.lineTo(-12, 0);
        cx.lineTo(-14, 6);
        cx.lineTo(-12, 6);
        cx.lineTo(-9, 2);
        cx.lineTo(-3, 2.2);
        cx.lineTo(-7, 12);
        cx.lineTo(-4, 12);
        cx.lineTo(3, 2.2);
        cx.lineTo(9, 2.2);
        cx.closePath();
        cx.fill();
        cx.restore();
      }
      if (!document.hidden && !S.open) {
        clearTimeout(anim);
        anim = setTimeout(tick, 33);
      }
    }
  };
  const tick = () => {
    raf ||= requestAnimationFrame(paint);
  };
  document.addEventListener('visibilitychange', tick);
  const AR = Object.fromEntries(
    REGIONS.map((g) => [
      g,
      g === '日本'
        ? AREAS
        : [
            ...new Set(
              ALL.filter((a) => a.region === g)
                .map((a) => a.sub)
                .filter(Boolean),
            ),
          ],
    ]).filter((x) => x[1].length),
  );
  const drawDays = () => {
    const o = home(),
      c = S.gsel && !same(o, S.gsel) ? S.gsel : '',
      el = $('days'),
      x = el.scrollLeft,
      b = c ? D.slice(0, DAYS).map((_, i) => price(o, c, i)) : [],
      v = b.map((x) => x.p),
      mx = Math.max(...v),
      mn = Math.min(...v),
      top = c ? best(o, c) : null;
    el.innerHTML =
      `<button data-date="" aria-pressed="${!S.date}"><b>いつでも</b><span>最安の日</span></button>` +
      D.slice(0, DAYS)
        .map(
          (d, i) =>
            `<button data-date="${d.iso}" aria-pressed="${d.iso === S.date}" class="${d.w === 0 ? 'su' : ''}${c && !guessed(top) && top.i === i ? ' lo' : ''}"><span>${d.d === 1 || !i ? `<em>${d.m}月</em>` : WD[d.w]}</span><b>${d.d}</b>${c ? `<i style="height:${3 + (b[i].s === 'n' ? 0 : (v[i] - mn) / (mx - mn || 1)) * 15}px"></i><span>${short(b[i])}</span>` : ''}</button>`,
        )
        .join('');
    el.scrollLeft = x;
  };
  const showDay = () => {
    const b = $('days').querySelector('[aria-pressed=true]');
    if (b) $('days').scrollLeft = b.offsetLeft - $('days').clientWidth / 2 + b.offsetWidth / 2;
  };
  const setDate = (v, jump) => {
    S.date = v && dayOf(v) >= 0 ? v : '';
    if (v && !S.date) toast('今日から半年先までの日付を選んでください');
    if (S.date) S.month = '';
    drawGlobe();
    if (jump) showDay();
  };
  const drawGlobe = () => {
    const o = home(),
      c = S.gsel;
    $('g1').innerHTML = homeChips() + dirChip();
    $('gd').value = S.date;
    $('gd').min = D[0].iso;
    $('gd').max = D[DAYS - 1].iso;
    $('gm').innerHTML = monSel(S.month);
    $('gt').textContent = label();
    const keep = $('g2').scrollLeft,
      k3 = $('g3').scrollLeft;
    $('g2').innerHTML = [['', '世界'], ['fav', 'お気に入り'], ...REGIONS.map((r) => [r, r])]
      .map(([v, t]) => `<button class="chip" data-gr="${v}" aria-pressed="${v === S.gr}">${t}</button>`)
      .join('');
    $('g2').scrollLeft = keep;
    $('g3').innerHTML = AR[S.gr]
      ? ['', ...AR[S.gr]]
          .map(
            (v) =>
              `<button class="chip" data-ga="${v}" aria-pressed="${v === S.area}">${v || (S.gr === '日本' ? '全国' : '全体')}</button>`,
          )
          .join('')
      : '';
    $('g3').scrollLeft = k3;
    const i = S.date ? dayOf(S.date) : -1,
      when = i >= 0 ? `${md(i)}発${saved.mode === 'rt' ? `、${md(i + saved.nights)}帰国` : ''}` : '',
      sam = '(「約」は推定)';
    if (c && !same(o, c)) {
      const b = pick(o, c),
        lo = best(o, c),
        df = b.p - lo.p;
      $('gc').innerHTML =
        `<div class="g"><div><span class="rt">${o} → ${c}　${place(c)}</span><h3>${esc(name(c))}</h3><p><span class="n">${money(b)}</span> <span class="m">${when || guessed(b) ? '' : md(b.i) + 'が最安'}</span></p>${when ? `<p>${when}</p>` : ''}<p class="m">${guessed(b) ? srcName(b.s) + (b.s === 's' ? ` ・ ${hrs(o, c)}` : '') : when ? (df > 0 ? `確認できた最安より+${yen(df)}` : srcName(b.s)) : `${tdt(tdiff(o, c))} ・ ${hrs(o, c)}`}</p></div><div class="ac"><button class="by" data-open="${o}-${c}">日付別</button>${star(c)}</div></div>`;
    } else
      $('gc').innerHTML =
        `<p class="hint">${when ? `<b>${when}</b>の価格を表示中` : '日付を選ぶと、その日の価格になります'}<span class="m">${label()}${sam}</span></p>`;
    drawDays();
    tick();
  };
  const grat = d3.geoGraticule10();
  let flyId = 0;
  const fly = (to, z = zoom) => {
    const id = ++flyId;
    let l = to[0];
    while (l - rot[0] > 180) l -= 360;
    while (l - rot[0] < -180) l += 360;
    const f = d3.interpolate([...rot], [l, to[1]]),
      z0 = Math.log(zoom),
      z1 = Math.log(z),
      t0 = performance.now(),
      T = calm() ? 1 : 900,
      s = (t) => {
        if (id !== flyId) return;
        const k = d3.easeCubicInOut(Math.max(0, Math.min(1, (t - t0) / T)));
        rot = f(k);
        zoom = Math.exp(z0 + (z1 - z0) * k);
        paint();
        if (t - t0 < T) requestAnimationFrame(s);
      };
    requestAnimationFrame(s);
  };
  const fit = (cs) => {
    const P = cs.map(LL),
      lo = d3.extent(P, (p) => p[0]),
      la = d3.extent(P, (p) => p[1]);
    let c = [(lo[0] + lo[1]) / 2, (la[0] + la[1]) / 2];
    if (lo[1] - lo[0] > 180) c = d3.geoCentroid({ type: 'MultiPoint', coordinates: P });
    const g = d3.geoOrthographic().scale(1).translate([0, 0]).rotate([-c[0], -c[1]]);
    let mx = 0.02,
      my = 0.02;
    for (const p of P) {
      const q = g(p);
      mx = Math.max(mx, Math.abs(q[0]));
      my = Math.max(my, Math.abs(q[1]));
    }
    const { W, H, R } = base();
    fly([-c[0], -c[1]], Math.max(1, Math.min(26, Math.min((W * 0.4) / mx, ((H - 410) * 0.5) / my) / R)));
  };
  const go = (r) => {
    S.gr = r;
    S.area = '';
    S.gsel = '';
    drawGlobe();
    if (!r || r === 'fav') fly([-128, -24], 1);
    else {
      const l = ALL.filter((a) => a.region === r && (r !== '日本' || (a.country !== '沖縄' && a.lat > 30))),
        m = l.filter((a) => a.t < 3);
      fit((r !== '日本' && m.length > 3 ? m : l).map((a) => a.code));
    }
  };
  const area = (v) => {
    if (!v) return go(S.gr);
    S.area = v;
    S.gsel = '';
    drawGlobe();
    fit(ALL.filter((a) => a.region === S.gr && (a.country === v || a.sub === v)).map((a) => a.code));
  };
  const face = (a, b) => {
    if (zoom > 1.7) return;
    const m = d3.geoInterpolate(LL(a), LL(b))(0.5);
    fly([-m[0], Math.max(-60, Math.min(60, -m[1] * 0.7))]);
  };
  const ptr = new Map();
  let moved = 0,
    pinch = 0;
  const setZ = (z) => {
    flyId++;
    zoom = Math.max(0.8, Math.min(40, z));
    tick();
  };
  cv.addEventListener('pointerdown', (e) => {
    flyId++;
    if (!ptr.size) moved = 0;
    cv.setPointerCapture(e.pointerId);
    ptr.set(e.pointerId, [e.offsetX, e.offsetY]);
    pinch = 0;
  });
  cv.addEventListener('pointermove', (e) => {
    const a = ptr.get(e.pointerId);
    if (!a) return;
    const dx = e.offsetX - a[0],
      dy = e.offsetY - a[1];
    ptr.set(e.pointerId, [e.offsetX, e.offsetY]);
    moved += Math.abs(dx) + Math.abs(dy);
    if (ptr.size === 2) {
      const [p, q] = [...ptr.values()],
        n = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (pinch) setZ((zoom * n) / pinch);
      pinch = n;
    } else {
      const k = 57 / proj.scale();
      rot = [
        rot[0] + (dx * k) / Math.max(0.3, Math.cos(rad(rot[1]))),
        Math.max(-85, Math.min(85, rot[1] - dy * k)),
      ];
      tick();
    }
  });
  const up = (e) => {
    const one = ptr.size === 1;
    ptr.delete(e.pointerId);
    pinch = 0;
    if (e.type !== 'pointerup' || !one || moved > 8) return;
    const x = e.offsetX,
      y = e.offsetY,
      h =
        hits.find((h) => h.r && x >= h.r[0] && x <= h.r[2] && y >= h.r[1] - 6 && y <= h.r[3] + 6) ||
        hits
          .map((h) => ({ k: h.k, d: Math.hypot(h.p[0] - x, h.p[1] - y) }))
          .sort((a, b) => a.d - b.d)
          .find((h) => h.d < 20),
      g = proj.invert([x, y]);
    if (!h && S.gr !== '日本' && zoom < 4 && g && d3.geoDistance(g, [137.5, 37]) < 0.13) return go('日本');
    S.gsel = h ? h.k : '';
    drawGlobe();
    if (h) face(home(), h.k);
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      setZ(zoom * Math.exp(-e.deltaY * 0.0015));
    },
    { passive: false },
  );
  $('zi').onclick = () => setZ(zoom * 1.5);
  $('zo').onclick = () => setZ(zoom / 1.5);
  const sizeRo = new ResizeObserver(tick);
  sizeRo.observe(cv);
  fetch('world.json')
    .then((r) => r.json())
    .then((w) => {
      world = prep(w);
      tick();
    })
    .catch(() => toast('地図を読み込めませんでした'));
  document.fonts?.ready.then(tick);

  const draw = () => {
    drawBases();
    for (const v of ['home', 'search', 'globe', 'setup']) $('v-' + v).hidden = v !== S.v;
    document
      .querySelectorAll('nav button')
      .forEach((b) =>
        b.dataset.v === S.v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'),
      );
    if (S.v === 'home') drawHome();
    if (S.v === 'search') {
      drawFilters();
      drawSearch();
    }
    if (S.v === 'globe') {
      drawGlobe();
      if (S.date && !$('days').scrollLeft) showDay();
    }
    if (S.v === 'setup') drawSetup();
    drawDlg();
  };
  const moveIn = (x) => {
    const old = Object.values(saved.ids).flat();
    adoptData(x);
    if (db) {
      for (const id of old) if (!saved.favs.includes(id)) put('favs/' + id, null);
      saved.favs.forEach((c, i) => put('favs/' + c, { at: Date.now() + i }));
      for (const k in saved.quotes) put('quotes/' + k, { price: saved.quotes[k], at: Date.now() });
    }
    conf();
    $('incode').value = '';
    toast('登録内容を読み込みました');
    changed();
  };
  let inst = null;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    inst = e;
    $('inst').hidden = false;
  });
  $('app').hidden =
    !ALONE || matchMedia('(display-mode:standalone)').matches || navigator.standalone === true;
  if (ALONE && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  const setHome = (c) => {
    saved.active = c;
    S.gsel = '';
    if (ready && saved.homes.length) conf();
    draw();
  };

  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const x = t.dataset;
    if (t.disabled) return;
    if (x.v) {
      S.v = x.v;
      scrollTo(0, 0);
      draw();
    } else if (x.date !== undefined) setDate(x.date);
    else if (t.id === 'allk') {
      S.allk = true;
      drawSearch();
    } else if (t.id === 'copy') {
      $('code').select();
      (navigator.clipboard?.writeText($('code').value) || Promise.reject()).then(
        () => toast('コードをコピーしました'),
        () => toast('コードを選択しました。長押しでコピーしてください'),
      );
    } else if (t.id === 'load') {
      const y = unpack($('incode').value);
      if (!y) return toast('コードを読み取れませんでした');
      if (!can()) return;
      moveIn(y);
    } else if (t.id === 'inst') {
      inst?.prompt();
      inst = null;
      $('inst').hidden = true;
    } else if (t.id === 'hprev' || t.id === 'hnext')
      homeDate(D[dayOf(S.date) + (t.id === 'hnext' ? 1 : -1)].iso);
    else if (t.id === 'hclr') homeDate('');
    else if (x.dir) {
      saved.stops = x.dir;
      if (ready) conf();
      S.gsel = '';
      drawSearch.sig = '';
      changed();
    } else if (x.home) setHome(x.home);
    else if (x.gr !== undefined) go(x.gr);
    else if (x.ga !== undefined) area(x.ga);
    else if (x.sw) open(x.sw);
    else if (t.id === 'more') {
      S.shown += 24;
      drawSearch();
    } else if (x.star) toggle(x.star);
    else if (x.open) open(x.open);
    else if (x.tag) {
      S.tags = S.tags.includes(x.tag) ? S.tags.filter((k) => k !== x.tag) : [...S.tags, x.tag];
      t.setAttribute('aria-pressed', S.tags.includes(x.tag));
      drawSearch();
    } else if (x.cut) {
      S.path = S.path.slice(0, +x.cut);
      S.shown = 24;
      S.allk = false;
      drawSearch();
    } else if (x.in) {
      S.path.push(x.in);
      S.shown = 24;
      S.allk = false;
      drawSearch();
    } else if (x.base) {
      if (!can()) return;
      const on = saved.homes.includes(x.base);
      saved.homes = on ? saved.homes.filter((c) => c !== x.base) : [...saved.homes, x.base];
      if (!on) saved.active = x.base;
      conf();
      draw();
    } else if (x.mode) {
      saved.mode = x.mode;
      if (x.n) saved.nights = +x.n;
      if (ready) conf();
      changed();
    } else if (x.mon) {
      S.mon = MONTHS[+x.mon];
      const [o, d] = S.open.split('-');
      S.sel = best(o, d, S.mon).i;
      S.draft = '';
      drawDlg();
    } else if (x.day) {
      S.sel = +x.day;
      S.draft = '';
      drawDlg();
    } else if (t.id === 'cl') $('dlg').close();
    else if (t.id === 'reset') {
      Object.assign(S, {
        path: [],
        tags: [],
        max: 300000,
        tz: 13,
        month: '',
        date: '',
        q: '',
        sort: 'r',
        shown: 24,
      });
      draw();
    } else if (t.id === 'del') {
      if (!can()) return;
      const k = key(...S.open.split('-'), S.sel);
      delete saved.quotes[k];
      put('quotes/' + k, null);
      changed();
    }
  });
  $('dlg').addEventListener('close', () => {
    S.open = '';
    draw();
  });
  $('dlg').addEventListener('click', (e) => {
    if (e.target === $('dlg')) $('dlg').close();
  });
  document.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!can()) return;
    const p = +$('rp').value.normalize('NFKC').replace(/[^\d]/g, '');
    if (!okP(p)) return toast('価格を数字で入力してください');
    const k = key(...S.open.split('-'), S.sel);
    saved.quotes[k] = p;
    S.draft = '';
    put('quotes/' + k, { price: p, at: Date.now() });
    toast('価格を記録しました');
    changed();
  });
  document.addEventListener('input', (e) => {
    const i = e.target.id,
      v = e.target.value;
    if (i === 'rp') S.draft = v;
    if (i === 'q') {
      S.q = v;
      S.shown = 24;
      drawSearch();
    }
    if (i === 'fp') {
      S.max = +v;
      drawSearch();
    }
    if (i === 'ft') {
      S.tz = +v;
      drawSearch();
    }
  });
  document.addEventListener('change', (e) => {
    const i = e.target.id,
      v = e.target.value;
    if (i === 'fm' || i === 'gm') {
      S.month = v;
      S.date = '';
      if (S.v === 'globe') drawGlobe();
      else {
        $('fd').value = '';
        drawSearch();
      }
    }
    if (i === 'hd') homeDate(v);
    if (i === 'hn') {
      saved.nights = +v;
      if (ready) conf();
      changed();
    }
    if (i === 'gd') setDate(v, true);
    if (i === 'fd') {
      S.date = v && dayOf(v) >= 0 ? v : '';
      if (v && !S.date) {
        toast('今日から半年先までの日付を選んでください');
        e.target.value = '';
      }
      if (S.date) {
        S.month = '';
        $('fm').value = '';
      }
      drawSearch();
    }
    if (i === 'fs') {
      S.sort = v;
      drawSearch();
    }
  });

  const start = (d) => {
    if (d?.S) {
      Object.assign(S, d.S);
      if (S.sel >= DAYS || !MONTHS.includes(S.mon) || !okRoute(S.open)) S.open = '';
      if (S.date && dayOf(S.date) < 0) S.date = '';
      if (!A[S.gsel]) S.gsel = '';
    }
    draw();
    connect();
    if (ALONE) {
      loadFares();
      loadDirect();
    }
  };
  window.claude?.hot?.snapshot(() => ({ S }));
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
})();
