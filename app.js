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
    city: { ow: {}, any: {} },
    est: null,
    adults: 1,
    cabin: 'y',
    favs: [],
    ids: {},
    quotes: {},
    seen: {},
    fares: {},
    rt: {},
    got: '',
    old: false,
    load: 'wait',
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
    unk: false,
  };
  const NIGHTS = [1, 2, 3, 4, 5, 6, 7, 10, 14],
    CABIN = { y: 'エコノミー', c: 'ビジネス' };
  const example = () => !saved.homes.length && !saved.favs.length;
  const homes = () => (saved.homes.length ? saved.homes : example() ? ['HND', 'KIX'] : ['HND']),
    home = () => (homes().includes(saved.active) ? saved.active : homes()[0]);
  const favs = () => (example() ? ['TSA', 'FRA', 'HNL', 'BKK'] : saved.favs);
  const same = (o, d) => A[o].cc === A[d].cc;

  /* 価格: 自分の記録(q) → 見つかった運賃(f) → 実際の運賃から計算した目安(e) の順に使う。
     目安も出せないときは未取得(n) */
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
  let memo = {},
    bmemo = {};
  /* 記録や取得データがある路線だけ、日付ごとに詳しく調べる */
  let live = new Set();
  const index = () => {
    live = new Set(
      [saved.quotes, saved.fares, saved.rt, saved.any.ow, saved.any.rt, ...Object.values(saved.city)]
        .flatMap(Object.keys)
        .map((k) => k.slice(0, 7)),
    );
    nearBy = {};
    effs = {};
  };
  const NONE = { p: Infinity, s: 'n' },
    cityKey = (o, d) => `${A[o].cc}-${A[d].cc}`,
    isLive = (o, d) => live.has(o + '-' + d) || live.has(cityKey(o, d)),
    guessed = (b) => b.s === 'n';
  const key = (o, d, i) =>
    `${o}-${d}-${D[i].iso}${saved.mode === 'rt' ? '-r' + saved.nights : ''}${saved.cabin === 'y' ? '' : '-' + saved.cabin}`;
  /* 片道と往復、泊数、クラスがすべて同じ価格だけを使う。片道2つを足して往復にはしない */
  /* 都市単位の価格は、同じ都市の別の空港(羽田と成田など)の便かもしれない。
     別の組み合わせにも直行便があるときだけ、そのことを表示する */
  const mates = {},
    twins = {},
    twin = (o, d) =>
      (twins[o + d] ??= (mates[A[o].cc] || []).some((x) =>
        (mates[A[d].cc] || []).some((y) => (x !== o || y !== d) && flies(x, y)),
      ));
  for (const x of ALL) if (x.t < 4) (mates[x.cc] ??= []).push(x.code);
  const oneWay = (o, d, iso) => {
    const r = o + '-' + d,
      c = cityKey(o, d),
      all = saved.stops === 'all',
      less = (x, y) => (y && (!x || y[0] < x[0]) ? y : x);
    const f = less(saved.fares[r]?.[iso], all && saved.any.ow[r]?.[iso]);
    if (f) return { p: f[0], s: 'f', t: f[1], air: f[2], at: f[3] };
    const g = less(saved.city.ow[c]?.[iso], all && saved.city.any[c]?.[iso]);
    return g ? { p: g[0], s: 'f', t: g[1], at: g[3], town: twin(o, d) } : null;
  };
  /* 目安。係数は scripts/model.mjs が毎日、見つかった運賃から作る。式もそちらと同じ */
  let nearBy = {},
    effs = {};
  const LEAD = [7, 14, 28, 60],
    kindOf = (o, d) => (A[o].region === '日本' && A[d].region === '日本' ? 0 : dist(o, d) < 5000 ? 1 : 2),
    effOf = (M, k) =>
      (effs[k + saved.stops] ??= D.map((x, i) => {
        const l = LEAD.findIndex((n) => i < n) + 1 || 5;
        return M.S[k][(x.m - 1) * 2 + (x.d > 15 ? 1 : 0)] + M.W[k][x.w] + M.L[k][l];
      })),
    /* 日本のどこかから実績がある都市 */
    reach = (M) => (effs['to' + saved.stops] ??= new Set(Object.keys(M.R).map((k) => k.slice(4)))),
    model = (o, d) => {
      const id = o + d;
      if (nearBy[id] !== undefined) return nearBy[id];
      const M = saved.est?.[saved.stops === 'all' ? 'all' : 'dir'],
        c = cityKey(o, d),
        k = kindOf(o, d),
        known = M?.R[c],
        far = A[d];
      if (
        !M ||
        (known === undefined &&
          ((far.t > 2 && !reach(M).has(far.cc)) || !(far.country in M.c) || (!k && !flies(o, d))))
      )
        return (nearBy[id] = null);
      const e = effOf(M, k),
        base =
          known ??
          M.m[k] +
            M.b[k] * Math.log(dist(o, d)) +
            M.f[k] * (flies(o, d) ? 1 : 0) +
            (M.z[far.region === '日本' ? '日本' : far.sub || far.region] || 0) +
            (M.c[far.country] || 0) +
            (M.o[A[o].cc] || 0),
        seen = [];
      if (isLive(o, d))
        for (let i = 0; i < D.length; i++) {
          const f = oneWay(o, d, D[i].iso);
          if (f) seen.push([i, Math.log(f.p) - base - e[i]]);
        }
      return (nearBy[id] = { base, e, k, seen, known: known !== undefined });
    },
    level = (m, i) => {
      let s = 0,
        w = 1;
      for (const [j, x] of m.seen) {
        const gap = Math.abs(j - i);
        if (gap <= 21) {
          const u = Math.exp(-gap / 5);
          s += u * x;
          w += u;
        }
      }
      return Math.exp(m.base + m.e[i] + s / w);
    },
    rough = (p) =>
      p < 10000
        ? Math.round(p / 100) * 100
        : p < 100000
          ? Math.round(p / 1000) * 1000
          : Math.round(p / 5000) * 5000;
  const guess = (o, d, i) => {
    const m = model(o, d);
    if (!m) return NONE;
    let p = level(m, i);
    if (saved.mode === 'rt') {
      const q = saved.est.rt[saved.stops === 'all' ? 'all' : 'dir'];
      p = (p + level(m, i + saved.nights)) * Math.exp(q.c[m.k] + (q.r[cityKey(o, d)] || 0));
    }
    return { p: rough(p), s: 'e', known: m.known };
  };
  /* 片道と往復、泊数、クラスが同じ価格だけを実際の運賃として使う */
  const price = (o, d, i) => {
    const k = key(o, d, i);
    if (memo[k]) return memo[k];
    if (saved.quotes[k]) return (memo[k] = { p: saved.quotes[k], s: 'q', at: saved.seen[k] || 0 });
    if (saved.cabin !== 'y') return (memo[k] = NONE);
    let z = null;
    if (isLive(o, d)) {
      if (saved.mode === 'ow') z = oneWay(o, d, D[i].iso);
      else {
        const id = `${D[i].iso}-${saved.nights}`,
          f = saved.rt[o + '-' + d]?.[id],
          v = saved.stops === 'all' && saved.any.rt[o + '-' + d]?.[id],
          x = v && (!f || v[0] < f[0]) ? v : f;
        if (x) z = { p: x[0], s: 'f', t: x[1], air: x[2], at: x[3] };
        else {
          const c = cityKey(o, d),
            g = saved.city.rt?.[c]?.[id],
            h = saved.stops === 'all' && saved.city.anyRt?.[c]?.[id],
            y = h && (!g || h[0] < g[0]) ? h : g;
          if (y) z = { p: y[0], s: 'f', t: y[1], at: y[3], town: twin(o, d) };
        }
      }
    }
    return (memo[k] = z || guess(o, d, i));
  };
  const best = (o, d, mon = '') => {
    const bk = o + d + mon;
    if (bmemo[bk]) return bmemo[bk];
    let b = null;
    const n0 = mon ? Math.max(0, MK.indexOf(mon)) : 30;
    /* 見つかった運賃があればその中の最安、なければ目安の最安 */
    const all = [];
    for (let i = 0; i < DAYS; i++) if (!mon || mk(i) === mon) all.push(i);
    if (isLive(o, d))
      for (const i of all) {
        const x = price(o, d, i);
        if (x.s !== 'e' && x.p < (b?.p ?? Infinity)) b = { ...x, i };
      }
    if (!b && saved.cabin === 'y') {
      const m = model(o, d);
      if (m) {
        const at = (i) => (saved.mode === 'rt' ? Math.exp(m.e[i]) + Math.exp(m.e[i + saved.nights]) : m.e[i]),
          i = m.seen.length
            ? all.reduce((x, y) => (guess(o, d, y).p < guess(o, d, x).p ? y : x))
            : (effs[`${m.k}${saved.stops}${mon}${saved.mode}${saved.nights}`] ??= all.reduce((x, y) =>
                at(y) < at(x) ? y : x,
              ));
        b = { ...guess(o, d, i), i };
      }
    }
    return (bmemo[bk] = b || { ...NONE, i: n0 });
  };
  const dayOf = (iso) => D.findIndex((x, i) => i < DAYS && x.iso === iso),
    pick = (o, d) => {
      const i = S.date ? dayOf(S.date) : -1;
      return i >= 0 ? { ...price(o, d, i), i } : best(o, d, S.month);
    };
  const fmtTz = {},
    off = {},
    offset = (tz, i) =>
      (off[tz + i] ??= (() => {
        const f = (fmtTz[tz] ??= new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
          })),
          at = new Date(D[i].iso + 'T12:00:00+09:00'),
          p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, +x.value]));
        return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - at) / 6e4);
      })());
  const at0 = () => (S.date ? Math.max(0, dayOf(S.date)) : S.month ? Math.max(0, MK.indexOf(S.month)) : 0);
  /* 時差は分で持つ。夏時間があるので、選んだ出発日で計算する */
  const tdiff = (o, d, i = at0()) =>
      A[d].tz && A[o].tz ? (offset(A[d].tz, i) - offset(A[o].tz, i)) / 60 : NaN,
    tdt = (x) => {
      if (Number.isNaN(x)) return '時差 不明';
      const m = Math.round(Math.abs(x) * 60);
      return `時差 ${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}`;
    };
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
  const nightsT = (n) => (n ? `${n}泊` : '日帰り'),
    label = () =>
      (saved.mode === 'rt' ? `往復・${nightsT(saved.nights)}` : '片道') +
      (saved.cabin === 'y' ? '' : `・${CABIN[saved.cabin]}`),
    AIR = {
      NH: 'ANA',
      JL: 'JAL',
      MM: 'ピーチ',
      GK: 'ジェットスター・ジャパン',
      BC: 'スカイマーク',
      '7G': 'スターフライヤー',
      IJ: 'スプリング・ジャパン',
      ZG: 'ZIPAIR',
      HD: 'エア・ドゥ',
      '6J': 'ソラシドエア',
      NU: 'JTA',
      FW: 'アイベックス',
      JH: 'フジドリームエアラインズ',
      OC: 'オリエンタルエアブリッジ',
      CI: 'チャイナエアライン',
      BR: 'エバー航空',
      IT: 'タイガーエア台湾',
      JX: 'スターラックス航空',
      KE: '大韓航空',
      OZ: 'アシアナ航空',
      '7C': 'チェジュ航空',
      TW: 'ティーウェイ航空',
      LJ: 'ジンエアー',
      BX: 'エアプサン',
      RS: 'エアソウル',
      ZE: 'イースター航空',
      YP: 'エアプレミア',
      CX: 'キャセイパシフィック航空',
      UO: '香港エクスプレス',
      HX: '香港航空',
      NX: 'マカオ航空',
      CA: '中国国際航空',
      MU: '中国東方航空',
      CZ: '中国南方航空',
      HO: '吉祥航空',
      '9C': '春秋航空',
      FM: '上海航空',
      HU: '海南航空',
      ZH: '深圳航空',
      MF: '厦門航空',
      '3U': '四川航空',
      TG: 'タイ国際航空',
      XJ: 'タイ・エアアジアX',
      FD: 'タイ・エアアジア',
      SL: 'タイ・ライオンエア',
      VZ: 'タイ・ベトジェット',
      VN: 'ベトナム航空',
      VJ: 'ベトジェット',
      SQ: 'シンガポール航空',
      TR: 'スクート',
      MH: 'マレーシア航空',
      AK: 'エアアジア',
      D7: 'エアアジアX',
      OD: 'バティック・エア・マレーシア',
      GA: 'ガルーダ・インドネシア航空',
      PR: 'フィリピン航空',
      '5J': 'セブパシフィック航空',
      AI: 'エア・インディア',
      QF: 'カンタス航空',
      JQ: 'ジェットスター',
      VA: 'ヴァージン・オーストラリア',
      NZ: 'ニュージーランド航空',
      FJ: 'フィジー・エアウェイズ',
      SB: 'エアカラン',
      PX: 'ニューギニア航空',
      TN: 'エア・タヒチ・ヌイ',
      UA: 'ユナイテッド航空',
      DL: 'デルタ航空',
      AA: 'アメリカン航空',
      HA: 'ハワイアン航空',
      AS: 'アラスカ航空',
      AC: 'エア・カナダ',
      WS: 'ウエストジェット',
      AM: 'アエロメヒコ航空',
      LH: 'ルフトハンザ',
      AF: 'エールフランス',
      KL: 'KLM',
      BA: 'ブリティッシュ・エアウェイズ',
      AY: 'フィンエアー',
      SK: 'スカンジナビア航空',
      LX: 'スイス航空',
      OS: 'オーストリア航空',
      AZ: 'ITAエアウェイズ',
      IB: 'イベリア航空',
      LO: 'LOTポーランド航空',
      TK: 'ターキッシュエアラインズ',
      EK: 'エミレーツ航空',
      QR: 'カタール航空',
      EY: 'エティハド航空',
      ET: 'エチオピア航空',
      SU: 'アエロフロート',
    },
    air = (c) => (c ? AIR[c] || c : ''),
    dm = (t) => {
      const d = new Date(t);
      return `${d.getMonth() + 1}/${d.getDate()}`;
    },
    fresh = (b) =>
      b.s === 'q'
        ? !b.at || Date.now() - b.at > 7 * 864e5
        : b.s === 'f' && (saved.old || (b.at && Date.now() - (b.at + 1) * 864e5 > 7 * 864e5)),
    money = (b) =>
      b.s !== 'n'
        ? (b.s === 'e' ? '約' : '') + yen(b.p)
        : saved.load === 'wait' && saved.cabin === 'y'
          ? '読み込み中'
          : saved.load === 'err' && saved.cabin === 'y'
            ? '読み込み失敗'
            : '未取得',
    srcName = (b) =>
      b.s === 'q'
        ? `自分の記録${b.at ? `(${dm(b.at)}確認)` : '(確認日は不明)'}`
        : b.s === 'f'
          ? `Aviasales、${b.at ? dm(b.at * 864e5) : saved.got}確認`
          : b.s === 'e'
            ? b.known
              ? 'この路線の実際の運賃から計算'
              : '似た路線の運賃から計算'
            : saved.cabin !== 'y'
              ? 'ビジネスクラスは自動取得の対象外です'
              : 'この条件の価格はまだありません',
    note = (b) =>
      b.s === 'n'
        ? ''
        : [
            b.s === 'e' ? (b.known ? '目安' : '大まかな目安') : '',
            b.s === 'f' ? (b.t ? `乗継${b.t}回` : '直行') : '',
            air(b.air),
            b.s === 'f' && b.town ? '別空港の場合あり' : '',
            fresh(b) ? '要再確認' : '',
          ]
            .filter(Boolean)
            .join('・');

  /* 保存: db が使えればdb、だめならこの端末 */
  let db = null,
    ready = false;
  const LS = 'fare-memo';
  const local = () => {
    try {
      localStorage.setItem(
        LS,
        JSON.stringify({
          ...saved,
          fares: {},
          rt: {},
          any: { ow: {}, rt: {} },
          city: { ow: {}, any: {} },
          est: null,
          got: '',
          load: 'wait',
        }),
      );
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
      adults: saved.adults,
      cabin: saved.cabin,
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
    saved.nights = Number.isInteger(x.nights) && x.nights >= 0 && x.nights <= 30 ? x.nights : 4;
    saved.adults = Number.isInteger(x.adults) && x.adults > 0 && x.adults < 10 ? x.adults : 1;
    saved.cabin = CABIN[x.cabin] ? x.cabin : 'y';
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
    saved.seen = {};
    for (const k in x.quotes || {})
      if (okP(x.quotes[k]) && okRoute(k.slice(0, 7))) {
        saved.quotes[k] = x.quotes[k];
        if (Number.isFinite(x.seen?.[k])) saved.seen[k] = x.seen[k];
      }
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
          adults: saved.adults,
          cabin: saved.cabin,
          favs: saved.favs,
          quotes: saved.quotes,
          seen: saved.seen,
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
        saved.seen = {};
        for (const d of s.docs)
          if (okP(d.data().price)) {
            saved.quotes[d.id] = d.data().price;
            saved.seen[d.id] = +d.data().at || 0;
          }
        mark('q');
      }, bad);
      x.collection('fares').onSnapshot((s) => {
        saved.fares = {};
        for (const d of s.docs)
          if (okRoute(d.id)) {
            const o = {},
              z = d.data().days || {};
            for (const k in z) if (okP(z[k])) o[k] = [z[k], 0, '', 0];
            saved.fares[d.id] = o;
          }
        changed();
      }, bad);
    } catch {}
  };
  /* GitHub Actionsが1日1回書き出す運賃。値は [価格, 乗り継ぎ回数, 航空会社] */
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
      if (!x?.ow) throw 0;
      const take = (t, ok = okRoute) => {
        const o = {};
        for (const k in t || {})
          if (ok(k)) {
            o[k] = {};
            for (const d in t[k]) {
              const [p, n, c, at] = [t[k][d]].flat();
              if (okP(p))
                o[k][d] = [p, Math.max(0, Math.min(9, +n || 0)), /^[A-Z0-9]{2}$/.test(c) ? c : '', +at || 0];
            }
          }
        return o;
      };
      saved.fares = take(x.ow);
      saved.rt = take(x.rt);
      saved.any = { ow: take(x.anyOw), rt: take(x.anyRt) };
      const town = (k) => /^[A-Z]{3}-[A-Z]{3}$/.test(k); // 都市コードどうし(OSA-TPEなど)
      saved.city = {
        ow: take(x.cityOw, town),
        any: take(x.cityAny, town),
        rt: take(x.cityRt, town),
        anyRt: take(x.cityRtAny, town),
      };
      saved.est = x.est?.all?.S && x.est.rt ? x.est : null;
      saved.got = dm(x.updated);
      saved.old = Date.now() - new Date(x.updated) > 3 * 864e5;
      saved.load = 'ok';
    } catch {
      saved.load = Object.keys(saved.fares).length ? 'ok' : 'err';
    }
    changed();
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
  /* 写真はサイト内に保存したものを使い、なければ配信元から読む(番号は scripts/photos.mjs と同じ計算) */
  const photoId = (p) => {
    let h = 5381;
    for (const c of p) h = ((h * 33) ^ c.codePointAt(0)) >>> 0;
    return h.toString(36);
  };
  const photoUrl = (p, w = 500) =>
      `https://upload.wikimedia.org/wikipedia/commons/thumb/${p.split('/').map(encodeURIComponent).join('/')}/${w}px-${encodeURIComponent(p.slice(5))}`,
    photo = (k, w) =>
      PHOTOS[k]
        ? `<img src="photos/${photoId(PHOTOS[k])}.jpg" data-far="${photoUrl(PHOTOS[k], w).replace(/'/g, '%27')}" alt="" loading="lazy" decoding="async">`
        : '';
  /* 行き先の写真: 都市 → 国 → 小地域 → 地域 の順に、あるものを使う */
  const thumb = (d, w = 250) => {
    const x = A[d],
      k = [d, x.city, x.country, x.sub, x.region].find((k) => k && PHOTOS[k]);
    return `<span class="th">${ICON(PLANE)}${k ? photo(k, w) : ''}</span>`;
  };
  const ICON = (p) => `<svg class="ic" viewBox="0 0 24 24">${p}</svg>`,
    PLANE = '<path d="M21 3L3 10.500l6.500 3L12.500 20z"/><path d="M21 3L9.500 13.500"/>',
    TAGI = {
      b: '<path d="M12.500 9.500c.8 4 .6 7.500-.8 11M4 20.500h16M12.500 9.500C10 6.500 6.500 6.500 4 9.500M12.500 9.500c-3.500.500-5.500 2.500-5.500 5.500M12.500 9.500c2.500-3 6-3 8.500 0M12.500 9.500c3.500.500 5.500 2.500 5.500 5.500M12.500 9.500C12 6.500 13 4.500 15.500 3.500"/>',
      f: '<path d="M6 3v6a2.500 2.500 0 0 0 5 0V3M8.500 3v18M17.500 21v-7.500H15V7c0-2.500 1-4 2.500-4z"/>',
      w: '<path d="M3.500 9L12 3.500 20.500 9zM5 20.500h14M4 18h16M6.500 9v9M10.200 9v9M13.800 9v9M17.500 9v9"/>',
      n: '<path d="M2.500 19.500l6.500-12 4 7 2.500-4 6 9zM6.800 11.500l2.200 1.500 2.200-1.500"/><circle cx="17.500" cy="5.500" r="1.800"/>',
      c: '<path d="M3.500 20.500h17M5.500 20.500V9h5v11.500M10.500 20.500V4h8v16.500M13.300 7.500h2.400M13.300 11h2.400M13.300 14.500h2.400M7.300 12h1.400M7.300 15.500h1.400"/>',
      s: '<path d="M5 8.500h14l1 12H4zM8.500 11V7a3.500 3.500 0 0 1 7 0v4"/>',
      a: '<path d="M12 3.500a8.700 8.700 0 1 0 0 17.300c1.600 0 1.900-1.100 1.400-2.200-.6-1.400.2-2.700 1.800-2.700h2.300c2 0 3.300-1.400 3.300-3.500C20.800 7.300 17 3.500 12 3.500z"/><circle cx="7.800" cy="11.500" r="1"/><circle cx="11" cy="7.500" r="1"/><circle cx="15.700" cy="8.500" r="1"/>',
      o: '<path d="M3.500 16C6 7 9 13 11.500 7.500S17 4 20.500 6.500M3.500 19.500c3-7 6-1.500 9-6.500s5-3.500 8-2.500M7 13v5M12 9v6M17 6.500V12"/>',
    };
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const star = (c) => {
    const on = saved.favs.includes(c);
    return `<button class="star" data-star="${c}" aria-pressed="${on}" aria-label="${esc(name(c))}を${on ? 'お気に入りから外す' : 'お気に入りに追加'}"><svg viewBox="0 0 24 24"><path d="M12 20.300C6 16 3 12.700 3 9.100a4.700 4.700 0 0 1 9-2 4.700 4.700 0 0 1 9 2c0 3.600-3 6.900-9 11.200z"/></svg></button>`;
  };
  const place = (d) => (A[d].region === '日本' ? '日本' : A[d].country),
    purpose = (d) => [...A[d].tags].map((t) => TAGS[t]).join(' / ');
  /* 条件どおりの価格がないとき、別の日や泊数で分かっている最安を条件つきで添える */
  const other = (o, d) => {
    if (saved.cabin !== 'y') return '';
    const rt = saved.mode === 'rt',
      r = o + '-' + d;
    let b = null;
    for (const t of [rt ? saved.rt : saved.fares, saved.stops === 'all' ? saved.any[saved.mode] : {}])
      for (const [k, v] of Object.entries(t[r] || {}))
        if (k.slice(0, 10) >= D[0].iso && (!b || v[0] < b.p)) b = { p: v[0], k };
    if (!b) return '';
    return `${+b.k.slice(5, 7)}/${+b.k.slice(8, 10)}発${rt ? `・${nightsT(+b.k.slice(11))}` : ''}なら${yen(b.p)}`;
  };
  /* 日付が決まっていれば外部検索へ、決まっていなければ日付選びへ */
  const trip = (o, d, b, day) =>
    day || b.s !== 'n'
      ? `<a class="by tc" target="_blank" rel="noopener noreferrer" href="${esc(link(o, d, b.i))}" aria-label="Trip.comで${esc(name(d))}の最新料金を確認">Trip.com</a>`
      : `<button class="by tc" data-open="${o}-${d}" aria-label="日付を選んでTrip.comで${esc(name(d))}の最新料金を確認">Trip.com</button>`;
  /* 金額の「約」は小さく出す */
  const cash = (b) => money(b).replace(/^約/, '<i>約</i>');
  const card = (o, d, b, day) =>
    `<article class="card">${thumb(d)}<button class="inf" data-open="${o}-${d}"><span class="rt">${o} → ${d}　${place(d)}</span><strong>${esc(name(d))}</strong><span class="rt">${hrs(o, d)} ・ ${tdt(tdiff(o, d, day ? b.i : undefined))}</span></button>${star(d)}<div class="bt"><div class="pr${b.s === 'n' ? ' est no' : b.s === 'e' ? ' est' : ''}"><span class="n">${cash(b)}</span><span>${b.s === 'n' ? (saved.load === 'ok' || saved.cabin !== 'y' ? other(o, d) || 'Trip.comで検索できます' : '') : `${D[b.i].m}/${D[b.i].d}発 ・ ${b.s === 'q' ? srcName(b) + (fresh(b) ? '・要再確認' : '') : note(b)}`}</span></div><button class="by" data-open="${o}-${d}">日付別</button>${trip(o, d, b, day)}</div></article>`;
  /* ホームの表: 行が行き先、列が登録した拠点。押すと、その拠点からの日付別を開く */
  const cell = (o, d, b, low) => {
    if (!b) return '<span class="pz no" style="display:grid;align-content:center">同じ都市</span>';
    const sub =
      b.s === 'n'
        ? ''
        : [
            S.date ? '' : `${D[b.i].m}/${D[b.i].d}`,
            b.s === 'e'
              ? b.known
                ? '目安'
                : '大まかな目安'
              : b.s === 'q'
                ? '自分の記録'
                : b.t
                  ? `乗継${b.t}回`
                  : '直行',
            b.s === 'f' && b.town ? '別空港の場合あり' : '',
            fresh(b) ? '要再確認' : '',
          ]
            .filter(Boolean)
            .join(' ');
    return `<button class="pz${b.s === 'n' ? ' no' : b.s === 'e' ? ' es' : ''}${low ? ' lo' : ''}" data-open="${o}-${d}" aria-label="${A[o].port}から${esc(name(d))} ${money(b)} ${sub}"><span class="n">${cash(b)}</span><small>${sub.replace(' 別空港', '<br>別空港')}</small></button>`;
  };
  const row = (hs, d, bs) => {
    const lo = Math.min(...bs.map((b) => b?.p ?? Infinity)),
      o = home(),
      from = same(o, d) ? hs.find((h) => !same(h, d)) : o;
    return `<div class="tr"><button class="ds" ${S.edit ? `data-star="${d}"` : `data-open="${from}-${d}"`} aria-label="${esc(name(d))}${S.edit ? 'をお気に入りから外す' : 'の日付別の価格'}"><span style="position:relative;flex:none">${thumb(d)}${S.edit ? '<span class="rm" style="border-radius:8px">×</span>' : ''}</span><span><strong>${esc(A[d].city)}</strong><small>${multi(d) ? esc(A[d].port) : place(d)}</small></span></button>${hs.map((h, j) => cell(h, d, bs[j], bs[j] && bs[j].p === lo && lo < Infinity)).join('')}</div>`;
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
    `<option value="">いつでも(最安)</option>` +
    MONTHS.map((m) => `<option value="${m}"${m === v ? ' selected' : ''}>${+m.slice(5)}月</option>`).join('');

  /* 画面 */
  /* 写真の作者とライセンスは、開いたときにWikimedia Commonsから読む */
  const drawCredits = async () => {
    const by = {};
    for (const k in PHOTOS) (by[PHOTOS[k].slice(5)] ??= []).push(k);
    const files = Object.keys(by),
      page = (f) => 'https://commons.wikimedia.org/wiki/File:' + encodeURIComponent(f),
      put = (info = {}) =>
        ($('cr').innerHTML = files
          .map(
            (f) =>
              `<li>${by[f].map((k) => (A[k] ? A[k].port : k)).join('・')}: <a target="_blank" rel="noopener noreferrer" href="${esc(page(f))}">${esc(f.replace(/_/g, ' '))}</a>${info[f] ? ` ${esc(info[f])}` : ''}</li>`,
          )
          .join(''));
    put();
    const info = {},
      plain = (h) =>
        new DOMParser()
          .parseFromString(h || '', 'text/html')
          .body.textContent.trim()
          .slice(0, 80);
    for (let i = 0; i < files.length; i += 40)
      try {
        const x = await fetch(
          'https://commons.wikimedia.org/w/api.php?' +
            new URLSearchParams({
              action: 'query',
              format: 'json',
              formatversion: 2,
              origin: '*',
              prop: 'imageinfo',
              iiprop: 'extmetadata',
              iiextmetadatafilter: 'Artist|LicenseShortName',
              titles: files
                .slice(i, i + 40)
                .map((f) => 'File:' + f)
                .join('|'),
            }),
        ).then((r) => r.json());
        for (const p of x.query.pages) {
          const m = p.imageinfo?.[0]?.extmetadata;
          if (m)
            info[p.title.slice(5).replace(/ /g, '_')] =
              `${plain(m.Artist?.value)} / ${plain(m.LicenseShortName?.value)}`;
        }
        put(info);
      } catch {}
  };
  const rank = (b) => (b.s === 'n' ? 2 : b.s === 'e' && !b.known ? 1 : 0);
  const drawBases = () =>
    document.querySelectorAll('[data-homes]').forEach((e) => (e.innerHTML = homeChips()));
  const span = (i) => `${md(i)}出発${saved.mode === 'rt' ? `、${md(i + saved.nights)}復路出発` : ''}`;
  const perHead = () => (saved.adults > 1 ? '価格は1人分です。' : '');
  /* 条件はホームと検索で同じ部品を使い回し、地球儀とも同じ値を使う */
  const drawCond = () => {
    const i = S.date ? dayOf(S.date) : -1,
      rt = saved.mode === 'rt',
      slot = $('v-' + S.v).querySelector('[data-slot]');
    if (slot && $('cmp').parentNode !== slot) slot.append($('cmp'));
    $('hopt').innerHTML = [
      ['ow', '片道'],
      ['rt', '往復'],
    ]
      .map(
        ([m, t]) => `<button class="chip" data-mode="${m}" aria-pressed="${saved.mode === m}">${t}</button>`,
      )
      .join('');
    $('hdir').innerHTML = dirChip();
    $('hd').value = S.date;
    $('hd').min = D[0].iso;
    $('hd').max = D[DAYS - 1].iso;
    $('cb').classList.toggle('nd', i < 0);
    $('hprev').disabled = i <= 0;
    $('hnext').disabled = i < 0 || i >= DAYS - 1;
    $('hrl').hidden = $('hnl').hidden = !rt;
    $('hr').value = rt && i >= 0 ? D[i + saved.nights].iso : '';
    $('hr').disabled = i < 0;
    $('hr').min = S.date;
    $('hr').max = i >= 0 ? D[i + 30].iso : '';
    $('hn').innerHTML = [...new Set([...NIGHTS, saved.nights])]
      .sort((x, y) => x - y)
      .map((n) => `<option value="${n}"${n === saved.nights ? ' selected' : ''}>${nightsT(n)}</option>`)
      .join('');
    $('hm').innerHTML = monSel(S.month);
    $('ha').value = saved.adults;
    $('hc').value = saved.cabin;
    $('hs1').textContent =
      i >= 0
        ? rt
          ? `${D[i].m}/${D[i].d} → ${D[i + saved.nights].m}/${D[i + saved.nights].d}`
          : `${md(i)}出発`
        : `${S.month ? +S.month.slice(5) + '月' : '半年以内'}の最安・${rt ? '往復' : '片道'}`;
    $('hs2').textContent = [
      i >= 0 ? (rt ? '往復' : '片道') : '',
      rt ? nightsT(saved.nights) : '',
      saved.stops === 'direct' ? '直行便だけ' : '経由も含む',
      `大人${saved.adults}人`,
      saved.cabin === 'y' ? '' : CABIN[saved.cabin],
    ]
      .filter(Boolean)
      .join('・');
    $('hsum').setAttribute('aria-expanded', !!S.cond);
    $('cond').hidden = !S.cond;
    $('hclr').hidden = i < 0;
    $('hbad').hidden = !S.bad;
    $('hbad').textContent = S.bad || '';
    $('when').textContent =
      (i >= 0
        ? `${span(i)}の価格`
        : `${S.month ? +S.month.slice(5) + '月' : '今後半年'}の中で一番安い日の価格`) +
      `(${label()}、大人1人)。${perHead()}`;
    $('fail').hidden = saved.load !== 'err' || saved.cabin !== 'y';
  };
  const drawHome = () => {
    const o = home(),
      hs = homes(),
      L = favs()
        .filter((d) => hs.some((h) => !same(h, d)))
        .map((d) => ({ d, bs: hs.map((h) => (same(h, d) ? null : pick(h, d))) })),
      at = hs.indexOf(o),
      p = (x) => x.bs[at]?.p ?? Infinity;
    L.sort((x, y) => p(x) - p(y) || 0);
    drawCond();
    $('edit').hidden = !S.edit;
    $('pen').setAttribute('aria-pressed', !!S.edit);
    $('note').textContent =
      (example() ? '例として4つの行き先を表示しています。お気に入りを追加すると入れ替わります。' : '') +
      (hs.length > 1 && L.length ? '青は、その行き先で一番安い拠点です。' : '') +
      (L.some((x) => x.bs.some((b) => b?.s === 'e')) ? '「約」は、実際の運賃から計算した目安です。' : '') +
      perHead();
    $('favs').innerHTML = L.length
      ? `<div class="tb" style="--k:${hs.length}"><div class="tr hh"><span>目的地</span>${hs
          .map(
            (h) =>
              `<button data-home="${h}" aria-pressed="${h === o}" aria-label="${A[h].port}発の安い順に並べる"><u>${A[h].port} ${h}</u></button>`,
          )
          .join('')}</div>${L.map((x) => row(hs, x.d, x.bs)).join('')}</div>`
      : '<p style="padding:24px 0">お気に入りの行き先がまだありません。検索で♡を押すと、ここに並びます。</p>';
  };
  const setWhen = (v) => {
    S.bad = '';
    S.date = v && dayOf(v) >= 0 ? v : '';
    if (v && !S.date) S.bad = '出発日は、今日から半年先までの日付を選んでください。';
    if (S.date) S.month = '';
  };
  const setBack = (v) => {
    const i = dayOf(S.date),
      n = D.findIndex((x) => x.iso === v) - i;
    S.bad = '';
    if (i < 0 || !v) return;
    if (v < S.date) S.bad = '復路の出発日が、往路より前になっています。日付を選び直してください。';
    else if (n < 0 || n > 30) S.bad = '復路は、往路から30日以内で選んでください。';
    else saved.nights = n;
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
    drawCond();
    if ($('tags').children.length)
      for (const x of $('tags').children) x.setAttribute('aria-pressed', S.tags.includes(x.dataset.tag));
    else
      $('tags').innerHTML = Object.entries(TAGS)
        .map(
          ([k, t]) =>
            `<button class="tg" data-tag="${k}" aria-pressed="${S.tags.includes(k)}">${ICON(TAGI[k])}<span>${t}</span></button>`,
        )
        .join('');
    $('q').value = S.q;
    $('fp').value = S.max;
    $('ft').value = S.tz;
    $('fs').value = S.sort;
  };
  const drawSearch = () => {
    const o = home(),
      q = kana(S.q);
    $('lp').textContent = S.max >= 300000 ? '上限なし' : yen(S.max);
    $('lt').textContent = S.tz >= 13 ? '指定なし' : S.tz ? `${S.tz}時間以内` : 'なし';
    const pool = ALL.filter(
      (a) =>
        !same(o, a.code) &&
        shown(o, a.code) &&
        (q ? a.code.toLowerCase() === q || KEY.get(a.code).includes(q) : inPath(a, S.path)) &&
        S.tags.every((t) => a.tags.includes(t)),
    )
      .map((a) => ({ a, b: pick(o, a.code), t: Math.abs(tdiff(o, a.code)), k: dist(o, a.code) }))
      .filter((x) => S.tz >= 13 || x.t <= S.tz);
    /* 上限があるときは、価格が分かっている空港だけで予算内を判断する。未取得は別枠 */
    const cap = S.max < 300000,
      none = cap ? pool.filter((x) => x.b.s === 'n') : [],
      hit = cap ? pool.filter((x) => x.b.p <= S.max) : pool;
    const n = S.path.length,
      g = {};
    if (!q)
      for (const x of [...hit, ...none]) {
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
          (k) =>
            `<button data-in="${k}" class="ph${PHOTOS[k] ? '' : ' np'}">${photo(k)}<strong>${k}</strong><span class="rt">${g[k].c}空港</span></button>`,
        )
        .join('');
    }
    const by = (x, y) =>
      S.sort === 't'
        ? x.t - y.t || x.b.p - y.b.p
        : S.sort === 'k'
          ? x.k - y.k
          : S.sort === 'p'
            ? x.b.p - y.b.p || x.a.t - y.a.t
            : x.a.t - y.a.t || x.b.p - y.b.p || 0;
    hit.sort(by);
    none.sort(by);
    const known = hit.filter((x) => x.b.s !== 'n').length,
      found = hit.filter((x) => x.b.s === 'f' || x.b.s === 'q').length;
    $('cnt').textContent = cap
      ? `${A[o].port}発 ${yen(S.max)}以内 ${hit.length.toLocaleString()}空港`
      : `${A[o].port}発 ${hit.length.toLocaleString()}空港`;
    $('cnd').textContent = cap
      ? `見つかった運賃 ${found.toLocaleString()}、目安 ${(known - found).toLocaleString()}。価格未取得の${none.length.toLocaleString()}空港は含みません。`
      : `見つかった運賃 ${found.toLocaleString()}、目安 ${(known - found).toLocaleString()}、未取得 ${(hit.length - known).toLocaleString()}`;
    $('more').hidden = hit.length <= S.shown;
    const cards = (l) => l.map(({ a, b }) => card(o, a.code, b, !!S.date)).join('');
    $('res').innerHTML =
      cards(hit.slice(0, S.shown)) ||
      `<p style="padding:24px 0">${cap ? '価格が分かっている中では、予算内の空港がありません。' : '条件に合う空港がありません。別の言葉で探すか、条件をゆるめてください。'}</p>`;
    $('unk').hidden = !none.length;
    $('unkb').textContent =
      `${S.unk ? '価格未取得の空港を隠す' : `価格未取得の空港も見る(${none.length.toLocaleString()})`}`;
    $('unkb').setAttribute('aria-expanded', S.unk);
    $('unkl').innerHTML = S.unk
      ? cards(none.slice(0, 24)) +
        (none.length > 24
          ? '<p class="m">主要な24空港を表示しています。地域や空港名でしぼると、ほかの空港も出ます。</p>'
          : '')
      : '';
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
    const q = Object.keys(saved.quotes).length,
      f = new Set(
        [saved.fares, saved.rt, saved.any.ow, saved.any.rt, ...Object.values(saved.city)].flatMap(
          Object.keys,
        ),
      ).size;
    $('srcs').textContent =
      (saved.load === 'ok'
        ? `Aviasalesの運賃 ${f}路線(${saved.got}取得${saved.old ? '、要再確認' : ''})、`
        : saved.load === 'err'
          ? 'Aviasalesの運賃は読み込めませんでした。'
          : 'Aviasalesの運賃を読み込んでいます。') + `自分の記録 ${q}件。`;
  };

  /* 日付別カレンダー */
  /* 都市コードと空港コードの両方を渡すと、Trip.comが空港まで指定して開く(2026-12-29に実際の検索で確認)。
     city が true なら都市全体で開く */
  const link = (o, d, i, city) => {
    const q = new URLSearchParams({
      dcity: A[o].cc.toLowerCase(),
      acity: A[d].cc.toLowerCase(),
      ddate: D[i].iso,
    });
    if (saved.mode === 'rt') q.set('rdate', D[i + saved.nights].iso);
    if (!city) {
      q.set('dairport', o.toLowerCase());
      q.set('aairport', d.toLowerCase());
    }
    for (const [k, v] of Object.entries({
      triptype: saved.mode,
      class: saved.cabin,
      quantity: saved.adults,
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
      : b.s === 'e'
        ? '約' + (b.p < 100000 ? (b.p / 10000).toFixed(1) : Math.round(b.p / 10000)) + '万'
        : b.p < 100000
          ? b.p.toLocaleString('ja-JP')
          : (b.p / 10000).toFixed(1) + '万';
  /* 同じ行き先・同じ条件で、登録した拠点を並べる */
  const rival = (o, d) => {
    const l = homes()
      .filter((h) => !same(h, d))
      .map((h) => ({ h, b: price(h, d, S.sel) }))
      .sort((x, y) => x.b.p - y.b.p || 0);
    return l.length < 2
      ? ''
      : `<div class="rv"><h3>拠点で比べる</h3><p class="m">${span(S.sel)}、${label()}</p>${l
          .map(
            ({ h, b }) =>
              `<div class="rw${h === o ? ' me' : ''}"><b>${A[h].port}</b><span><span class="n${b.s === 'n' || b.s === 'e' ? ' no' : ''}">${money(b)}</span> <span class="m">${note(b)}</span></span><a class="chip" target="_blank" rel="noopener noreferrer" href="${esc(link(h, d, S.sel))}" aria-label="${A[h].port}発をTrip.comで確認">Trip.com</a></div>`,
          )
          .join('')}</div>`;
  };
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
    g.innerHTML = `<div class="dh">${thumb(d)}<div><span class="rt">${o} → ${d}　${place(d)}</span><h2>${esc(name(d))}</h2><span class="rt">${tdt(tdiff(o, d, S.sel))} ・ ${hrs(o, d)}${purpose(d) ? ' ・ ' + purpose(d) : ''}</span></div>${star(d)}<button id="cl" aria-label="閉じる"><svg class="ic" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
 <div class="db"><p>${b.s === 'n' ? `${label()}の価格はまだありません。日付を選ぶと、その日の条件でTrip.comを開けます。${other(o, d) ? `ほかの条件では、${other(o, d)}です。` : ''}` : `${label()}${b.s === 'e' ? 'の最安の目安' : 'で見つかった最安'} <span class="n" style="font-size:28px">${money(b)}</span> ${md(b.i)}出発`}</p>
 <div class="mo"><button class="chip" data-mon="${mi - 1}" ${mi ? '' : 'disabled style="opacity:.3"'}>前の月</button><h2>${+S.mon.slice(0, 4)}年${+S.mon.slice(5)}月</h2><button class="chip" data-mon="${mi + 1}" ${mi < MONTHS.length - 1 ? '' : 'disabled style="opacity:.3"'}>次の月</button></div>
 <p class="m">数字だけの日は見つかった運賃、「約」の日は目安です。</p><div class="cal">${[...WD].map((w) => `<span>${w}</span>`).join('')}${'<i></i>'.repeat(D[ix[0]].w)}${ix
   .map((i) => {
     const p = price(o, d, i);
     return `<button data-day="${i}" aria-pressed="${i === S.sel}" class="${p.s === 'e' ? 'es' + (p.p <= lo ? ' lo' : '') : guessed(p) ? 'es' : i === bm.i ? 'best' : p.p <= lo ? 'lo' : ''} ${p.s === 'q' ? 'rec' : ''}">${D[i].d}<span class="n">${short(p)}</span></button>`;
   })
   .join('')}</div>
 <div class="pick"><div><b>${esc(name(o))} → ${esc(name(d))}</b><br><b>${span(S.sel)}</b><p><span class="n big">${money(x)}</span> <span class="m">${[note(x), srcName(x)].filter(Boolean).join('・')}</span></p>${x.s === 'n' ? '' : x.s === 'e' ? `<p class="m">この日の運賃はまだ見つかっていません。${x.known ? '同じ路線の近い日や季節、曜日' : '距離や地域が似た路線'}の運賃から計算した1人分の目安なので、実際とは差があります。</p>` : '<p class="m">見つかったときの1人分の価格です。荷物や手数料の条件は分かりません。予約前にTrip.comで確認してください。</p>'}</div>
 <div><a class="go" target="_blank" rel="noopener noreferrer" href="${link(o, d, S.sel).replace(/&/g, '&amp;')}">Trip.comで最新料金を確認</a><p class="m" style="padding-top:8px">${span(S.sel)}、大人${saved.adults}人、${CABIN[saved.cabin]}で${o}→${d}を検索します。空港や日付が違って表示されたら、Trip.comで選び直してください。 <a target="_blank" rel="noopener noreferrer" href="${link(o, d, S.sel, true).replace(/&/g, '&amp;')}">都市全体で検索</a></p></div>
 ${rival(o, d)}
 <form id="rec" class="chips"><label for="rp" style="width:100%;font-weight:700">見た価格を記録(${label()}、1人分、円)</label><input class="in" id="rp" inputmode="numeric" placeholder="例 24800" style="width:150px"><button class="chip">記録する</button>${x.s === 'q' && saved.quotes[key(o, d, S.sel)] ? '<button type="button" class="chip" id="del">記録を消す</button>' : ''}</form></div></div>`;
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
  /* 地球は、上の操作欄と下のカードの間に収める */
  const base = () => {
    const W = cv.clientWidth,
      H = cv.clientHeight,
      t = $('gp').offsetHeight,
      b = $('dock').offsetTop || H - 230,
      h = Math.max(160, b - t - 44);
    return {
      W,
      H,
      R: Math.min(W * 0.46, h * 0.5 - 6, 330),
      X: W / 2,
      Y: t + 44 + h / 2,
      top: t + 52,
      low: b,
      h,
    };
  };
  /* 衛星写真の地球(WebGL)。使えない端末では、下の paint が単色の地図だけを描く */
  /* 昼と夜。夜は濃紺の地球に街明かりが灯る */
  let dark = false;
  try {
    dark = localStorage.getItem('skymap-night') === '1';
  } catch {}
  const INK = {
    day: { q: '#0c8f72', f: '#1236c4', e: '#4f8df0', n: '#8b95a8' },
    night: { q: '#4fe0b5', f: '#ffc45e', e: '#8fbcff', n: '#7484a6' },
  };
  const ink = (k) => INK[dark ? 'night' : 'day'][k];
  const mood = () => {
    const on = dark && S.v === 'globe';
    document.body.classList.toggle('nt', on);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', on ? '#0a1326' : '#ffffff');
    $('dn').setAttribute('aria-pressed', dark);
    $('dn').setAttribute('aria-label', dark ? '昼のモードにする' : '夜のモードにする');
    $('dn').innerHTML = ICON(
      dark
        ? '<circle cx="12" cy="12" r="4.300"/><path d="M12 2.500v2.600M12 18.900v2.600M2.500 12h2.600M18.900 12h2.600M5.300 5.300l1.800 1.800M16.900 16.900l1.800 1.800M18.700 5.300l-1.800 1.800M7.100 16.900l-1.800 1.800"/>'
        : '<path d="M20 14.200A8.300 8.300 0 0 1 9.800 4a8.300 8.300 0 1 0 10.200 10.200z"/>',
    );
  };
  const STARS = Array.from({ length: 110 }, (_, i) => [
    (i * 0.61803) % 1,
    (i * i * 0.013 + i * 0.317) % 1,
    ((i * 7) % 10) / 10,
  ]);
  let sky = null;
  const wake = () => {
    if (sky !== null) return;
    sky = false;
    const c = document.createElement('canvas'); // 画面には出さず、描いた結果を cv に写す
    c.width = cv.width;
    c.height = cv.height;
    const g = c.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
    });
    if (!g) return;
    const sh = (t, s) => {
        const x = g.createShader(t);
        g.shaderSource(x, s);
        g.compileShader(x);
        return x;
      },
      pr = g.createProgram();
    g.attachShader(pr, sh(g.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'));
    g.attachShader(
      pr,
      sh(
        g.FRAGMENT_SHADER,
        `precision highp float;uniform vec3 c;uniform vec2 r;uniform float px,fade,nt;uniform sampler2D t;
void main(){vec2 q=(gl_FragCoord.xy-c.xy)/c.z;float d=length(q);
if(d>1.){float a=exp(-(d-1.)*16.)*.55*(1.-smoothstep(1.12,1.22,d));gl_FragColor=vec4(mix(vec3(.42,.74,1.),vec3(.36,.56,1.),nt)*a*fade,a*fade);return;}
float z=sqrt(1.-d*d),s=sin(r.y),k=cos(r.y);float la=asin(clamp(z*s+q.y*k,-1.,1.)),lo=r.x+atan(q.x,z*k-q.y*s);
vec3 e=texture2D(t,vec2(fract(lo/6.2831853+.5),.5-la/3.1415927)).rgb;
float l=clamp(dot(normalize(vec3(-.42,.5,.76)),vec3(q,z)),0.,1.);
e*=mix(.9+.24*l,.86+.3*l,nt);e+=pow(l,14.)*mix(.13,.05,nt);e=mix(e,mix(vec3(.62,.86,1.),vec3(.34,.52,.92),nt),pow(1.-z,2.6)*.75);
float a=smoothstep(0.,px,1.-d);vec3 h=mix(vec3(.42,.74,1.),vec3(.36,.56,1.),nt)*.55;gl_FragColor=vec4(mix(h,min(e,1.),a),mix(.55,1.,a))*fade;}`,
      ),
    );
    g.linkProgram(pr);
    if (!g.getProgramParameter(pr, g.LINK_STATUS)) return;
    g.useProgram(pr);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    g.enableVertexAttribArray(0);
    g.bindAttribLocation(pr, 0, 'p');
    g.vertexAttribPointer(g.getAttribLocation(pr, 'p'), 2, g.FLOAT, false, 0, 0);
    const u = (n) => g.getUniformLocation(pr, n),
      U = [u('c'), u('r'), u('px'), u('fade'), u('nt')],
      tex = {};
    /* 使う方の画像だけを読み込む */
    const need = (k) => {
      if (tex[k] !== undefined) return tex[k];
      tex[k] = null;
      const im = new Image();
      im.onload = () => {
        const x = g.createTexture();
        g.bindTexture(g.TEXTURE_2D, x);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGB, g.RGB, g.UNSIGNED_BYTE, im);
        for (const [k, v] of [
          [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE],
          [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE],
          [g.TEXTURE_MIN_FILTER, g.LINEAR],
          [g.TEXTURE_MAG_FILTER, g.LINEAR],
        ])
          g.texParameteri(g.TEXTURE_2D, k, v);
        tex[k] = x;
        tick();
      };
      im.src = k + '.jpg';
      return null;
    };
    sky = {
      ready: () => !!need(dark ? 'night' : 'earth'),
      draw: (W, H, q, X, Y, R) => {
        if (c.width !== Math.round(W * q) || c.height !== Math.round(H * q)) {
          c.width = Math.round(W * q);
          c.height = Math.round(H * q);
        }
        g.viewport(0, 0, c.width, c.height);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT);
        g.bindTexture(g.TEXTURE_2D, need(dark ? 'night' : 'earth'));
        g.uniform3f(U[0], X * q, (H - Y) * q, R * q);
        g.uniform2f(U[1], rad(-rot[0]), rad(-rot[1]));
        g.uniform1f(U[2], 1.5 / (R * q));
        g.uniform1f(U[3], 1);
        g.uniform1f(U[4], dark ? 1 : 0);
        g.drawArrays(g.TRIANGLES, 0, 3);
        cx.drawImage(c, 0, 0, W, H);
      },
    };
    c.addEventListener('webglcontextlost', () => {
      sky = false;
      tick();
    });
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
  let lamp = null;
  const glow = () => {
    if (lamp) return lamp;
    lamp = document.createElement('canvas');
    lamp.width = lamp.height = 48;
    const x = lamp.getContext('2d'),
      g = x.createRadialGradient(24, 24, 0, 24, 24, 24);
    g.addColorStop(0, '#fff1c8');
    g.addColorStop(0.16, '#ffcf73e0');
    g.addColorStop(0.45, '#ff9f3a4d');
    g.addColorStop(1, '#ff8a1f00');
    x.fillStyle = g;
    x.fillRect(0, 0, 48, 48);
    return lamp;
  };
  const paint = () => {
    raf = 0;
    if (S.v !== 'globe') return;
    const { W, H, R: r0, X, Y, top: hi, low } = base();
    if (!W) return;
    const q = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(W * q) || cv.height !== Math.round(H * q)) {
      cv.width = Math.round(W * q);
      cv.height = Math.round(H * q);
    }
    wake();
    load();
    cx.setTransform(q, 0, 0, q, 0, 0);
    cx.clearRect(0, 0, W, H);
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
    /* 引きは衛星写真、寄ると線の地図に切り替わる */
    const near0 = sky && sky.ready() ? Math.max(0, Math.min(1, (zoom - 2.2) / 1.6)) : 1;
    if (dark && zoom < 3) {
      cx.fillStyle = '#dfe9ff';
      for (const [x, y, s] of STARS) {
        cx.globalAlpha = 0.25 + s * 0.55;
        cx.beginPath();
        cx.arc(x * W, y * H, 0.5 + s * 0.7, 0, 7);
        cx.fill();
      }
      cx.globalAlpha = 1;
    }
    if (near0 < 1) sky.draw(W, H, q, X, Y, R);
    if (!dark && zoom < 1.6) {
      cx.save();
      cx.translate(X, Y + R * 1.05);
      cx.scale(1, 0.09);
      const g = cx.createRadialGradient(0, 0, 0, 0, 0, R * 0.7);
      g.addColorStop(0, '#2f7fd64d');
      g.addColorStop(1, '#2f7fd600');
      cx.fillStyle = g;
      cx.fillRect(-R, -R, R * 2, R * 2);
      cx.restore();
    }
    if (near0) {
      cx.globalAlpha = near0;
      cx.fillStyle = dark ? '#0e1a34' : '#a9dcf7';
      cx.beginPath();
      cx.arc(X, Y, R, 0, 7);
      cx.fill();
      cx.beginPath();
      gp(grat);
      cx.strokeStyle = dark ? '#ffffff14' : '#ffffff70';
      cx.lineWidth = 0.7;
      cx.stroke();
    }
    const view = Math.min(
        1.56,
        Math.asin(Math.min(1, Math.hypot(Math.max(X, W - X), Math.max(Y, H - Y)) / R)) + 0.02,
      ),
      set = zoom >= 2.2 && fine && jp ? fine : world;
    if (set && near0) {
      cx.beginPath();
      for (const x of set) if (d3.geoDistance(x.c, cen) - x.r < view) gp(x.f);
      cx.fillStyle =
        S.gr === '日本' && zoom >= 2.2 ? (dark ? '#1d2a44' : '#dfe6e3') : dark ? '#2a3b5c' : '#d3e6bd';
      cx.fill();
      cx.strokeStyle = dark ? '#a9c0e040' : '#7f9b7a80';
      cx.lineWidth = 0.7;
      cx.stroke();
      if (set === fine) {
        cx.beginPath();
        gp(jp.land);
        cx.fillStyle = dark ? '#35496f' : '#c5e2a4';
        cx.fill();
        cx.strokeStyle = dark ? '#c4d8f580' : '#6f9460';
        cx.lineWidth = 0.8;
        cx.stroke();
        if (zoom > 4) {
          cx.beginPath();
          gp(jp.borders);
          cx.strokeStyle = dark ? '#c4d8f54d' : '#6f946080';
          cx.lineWidth = 0.8;
          cx.stroke();
        }
      }
    }
    cx.globalAlpha = 1;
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
    cx.fillStyle = dark ? '#ffd58a' : near0 > 0.5 ? '#3b5c8a' : '#ffffff';
    cx.globalAlpha = dark ? 0.8 : 0.5;
    for (const x of PT) {
      const v = (x.u ??= u(x.c));
      if (v[0] * cu[0] + v[1] * cu[1] + v[2] * cu[2] < cz) continue;
      const p = proj(x.c);
      if (!p || p[0] < -10 || p[0] > W + 10 || p[1] < -10 || p[1] > H + 10) continue;
      const a = x.a;
      if (a.t <= lim + 1 && (!dark || near0 > 0.3)) {
        if (dark) {
          /* 寄った地図では、空港のある街を灯りで表す */
          const s = [0, 9, 6, 4, 3][a.t] * Math.min(1.7, 0.7 + zoom / 12);
          cx.globalAlpha = near0;
          cx.drawImage(glow(), p[0] - s, p[1] - s, s * 2, s * 2);
        } else cx.fillRect(p[0] - 0.8, p[1] - 0.8, 1.6, 1.6);
      }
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
      ) {
        const b = pick(o, a.code);
        if (a.code === S.gsel || b.s === 'n' || S.max >= 300000 || b.p <= S.max)
          seen.push({ a, c: x.c, p, b });
      }
    }
    cx.globalAlpha = 1;
    seen.sort(
      (x, y) =>
        (y.a.code === S.gsel) - (x.a.code === S.gsel) ||
        rank(x.b) - rank(y.b) ||
        x.a.t - y.a.t ||
        x.b.p - y.b.p ||
        0,
    );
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
      cx.globalAlpha = on ? 1 : 0.5;
      if (on) {
        cx.strokeStyle = dark ? '#ff9f3a59' : '#ffffffd9';
        cx.lineWidth = dark ? 8 : 5.5;
        cx.stroke();
      }
      cx.strokeStyle = dark ? (on ? '#ffd27a' : '#cfe0ff') : '#1236c4';
      cx.lineWidth = on ? 3 : 1.4;
      cx.stroke();
      cx.globalAlpha = 1;
    };
    hits = [];
    const zb = document.querySelector('.zm'),
      box = [
        [W - 62, low - zb.offsetHeight - 16, W, low],
        [0, low - 60, 62, low],
      ],
      tags = [],
      two = zoom < 2.2,
      lh = two ? 40 : 25,
      top = hi + (AR[S.gr] ? 50 : 0),
      free = (r) => box.every((b) => r[0] > b[2] || r[2] < b[0] || r[1] > b[3] || r[3] < b[1]);
    cx.textBaseline = 'middle';
    const F1 = '700 12px "Zen Kaku Gothic New",sans-serif',
      F2 = '700 13px Figtree,"Zen Kaku Gothic New",sans-serif';
    cx.font = F2;
    const width = (t, f) => {
      const k = f + t;
      if (!wid.has(k)) {
        cx.font = f;
        wid.set(k, cx.measureText(t).width);
      }
      return wid.get(k);
    };
    /* 札: 引きでは名前と価格の2段、寄ったときは1段 */
    const place = (p, t, v, k) => {
      const wn = width(t, F1),
        wv = v ? width(v, F2) : 0,
        w = (two ? Math.max(wn, wv) : wn + (v ? wv + 7 : 0)) + 18,
        h = v ? lh : 25;
      for (const [dx, dy] of [
        [9, -h / 2],
        [-w - 9, -h / 2],
        [-w / 2, 10],
        [-w / 2, -h - 10],
      ]) {
        const r = [p[0] + dx, p[1] + dy, p[0] + dx + w, p[1] + dy + h];
        if (r[0] > 2 && r[2] < W - 2 && r[1] > top && r[3] < low - 6 && free(r)) {
          box.push([r[0] - 2, r[1] - 2, r[2] + 2, r[3] + 2]);
          tags.push({ r, t, v, k, wn });
          return r;
        }
      }
      return null;
    };
    const near = d3.geoDistance(O, cen) < view,
      op = proj(O);
    if (near) place(op, A[o].port + '発', '', 2);
    if (S.gsel && A[S.gsel] && !same(o, S.gsel)) arc(LL(S.gsel), true);
    let arcs = 0,
      named = 0;
    for (const x of seen) {
      const s = x.a.code === S.gsel,
        r =
          s || (x.b.s === 'n' ? !two : S.gr || zoom > 1.35 || named++ < 11)
            ? place(x.p, tag(x.a), x.b.s === 'n' ? '' : money(x.b), s ? 1 : 0)
            : null;
      if (r && !s && x.b.s !== 'n' && arcs++ < 40) arc(x.c, false);
      hits.push({ k: x.a.code, p: x.p, r });
      const z = s ? 7 : r ? 4.5 : x.b.s === 'n' ? 1.8 : 3;
      cx.beginPath();
      cx.arc(x.p[0], x.p[1], z, 0, 7);
      cx.fillStyle = ink(x.b.s);
      cx.fill();
      if (s || x.b.s !== 'n') {
        cx.strokeStyle = dark ? '#0b1428' : '#fff';
        cx.lineWidth = s ? 2.5 : 1.5;
        cx.stroke();
      }
    }
    if (near) {
      cx.beginPath();
      cx.arc(op[0], op[1], 6, 0, 7);
      cx.fillStyle = dark ? '#ff9b45' : '#1236c4';
      cx.fill();
      cx.strokeStyle = '#fff';
      cx.lineWidth = 3;
      cx.stroke();
    }
    for (const g of tags) {
      const [x0, y0, x1, y1] = g.r;
      cx.save();
      cx.shadowColor = '#0b153345';
      cx.shadowBlur = 6;
      cx.shadowOffsetY = 1.5;
      cx.fillStyle = g.k ? (dark ? '#ffc45e' : '#1141d6') : dark ? '#14213df2' : '#fff';
      cx.beginPath();
      cx.roundRect(x0, y0, x1 - x0, y1 - y0, 7);
      cx.fill();
      cx.restore();
      if (dark && !g.k) {
        cx.strokeStyle = '#8fb0ea59';
        cx.lineWidth = 1;
        cx.stroke();
      }
      const m = (y0 + y1) / 2 + 1;
      cx.font = F1;
      cx.fillStyle = dark ? (g.k ? '#1a1206' : '#f1f5ff') : g.k ? '#fff' : '#0b1533';
      cx.fillText(g.t, x0 + 9, g.v && two ? m - 8.5 : m);
      if (g.v) {
        cx.font = F2;
        cx.fillStyle = dark ? (g.k ? '#1a1206' : '#ffd27a') : g.k ? '#fff' : '#1141d6';
        cx.fillText(g.v, two ? x0 + 9 : x0 + 16 + g.wn, two ? m + 8 : m);
      }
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
        cx.strokeStyle = '#1236c4';
        cx.lineWidth = 1.5;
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
        cx.stroke();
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
      w = v.filter(Number.isFinite),
      mx = Math.max(...w),
      mn = Math.min(...w),
      top = c ? best(o, c) : null;
    el.innerHTML =
      `<button data-date="" aria-pressed="${!S.date}"><b>いつでも</b><span>最安の日</span></button>` +
      D.slice(0, DAYS)
        .map(
          (d, i) =>
            `<button data-date="${d.iso}" aria-pressed="${d.iso === S.date}" class="${d.w === 0 ? 'su' : ''}${c && !guessed(top) && top.i === i ? ' lo' : ''}"><span>${d.d === 1 || !i ? `<em>${d.m}月</em>` : WD[d.w]}</span><b>${d.d}</b>${c ? `<i style="height:${3 + (b[i].s === 'n' ? -0.2 : (v[i] - mn) / (mx - mn || 1)) * 15}px"></i><span>${short(b[i])}</span>` : ''}</button>`,
        )
        .join('');
    el.scrollLeft = x;
  };
  const showDay = () => {
    const b = $('days').querySelector('[aria-pressed=true]');
    if (b) $('days').scrollLeft = b.offsetLeft - $('days').clientWidth / 2 + b.offsetWidth / 2;
  };
  const setDate = (v, jump) => {
    setWhen(v);
    if (S.bad) toast(S.bad);
    S.bad = '';
    drawGlobe();
    if (jump) showDay();
  };
  const drawGlobe = () => {
    const o = home(),
      c = S.gsel;
    drawCond();
    $('gh').innerHTML =
      homes()
        .map((h) => `<option value="${h}"${h === o ? ' selected' : ''}>${A[h].port}発</option>`)
        .join('') + '<option value="+">拠点を変更…</option>';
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
      when = i >= 0 ? span(i) : '';
    if (c && !same(o, c)) {
      const b = pick(o, c),
        lo = best(o, c),
        df = b.p - lo.p;
      $('gc').innerHTML =
        `<div class="g">${thumb(c)}<div><span class="rt">${o} → ${c}　${place(c)}</span><h3>${esc(name(c))}</h3><p><span class="n">${cash(b)}</span> <span class="m">${when || guessed(b) ? '' : md(b.i) + 'が最安'}</span></p><p class="m">${[when, label(), note(b), when && !guessed(b) && df > 0 ? `最安より+${yen(df)}` : ''].filter(Boolean).join('・')}</p></div><div class="ac">${star(c)}<button class="by tc" data-open="${o}-${c}">日付別</button></div></div>`;
    } else
      $('gc').innerHTML =
        `<p class="hint">${when ? `<b>${when}</b>の価格を表示中` : '日付を選ぶと、その日の価格になります'}<span class="m">${label()}${S.max < 300000 ? `・${yen(S.max)}以内` : ''}</span><span class="lg"><i style="background:${ink('f')}"></i>見つかった運賃<i style="background:${ink('e')}"></i>目安<i style="background:${ink('q')}"></i>自分の記録</span><span class="m">線は位置関係で、直行便とは限りません</span></p>`;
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
    const { W, h, R } = base();
    fly([-c[0], -c[1]], Math.max(1, Math.min(26, Math.min((W * 0.4) / mx, (h * 0.48) / my) / R)));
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
  $('dn').onclick = () => {
    dark = !dark;
    try {
      localStorage.setItem('skymap-night', dark ? '1' : '0');
    } catch {}
    mood();
    drawGlobe();
  };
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
    mood();
    drawBases();
    for (const v of ['home', 'search', 'globe', 'setup']) $('v-' + v).hidden = v !== S.v;
    document
      .querySelectorAll('.tab')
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
      for (const k in saved.quotes) put('quotes/' + k, { price: saved.quotes[k], at: saved.seen[k] || 0 });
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

  $('crd').addEventListener('toggle', () => $('crd').open && !$('cr').innerHTML && drawCredits());
  document.addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (!t.matches?.('.ph img,.th img')) return;
      const far = t.dataset.far;
      if (!far) return t.remove();
      delete t.dataset.far;
      t.crossOrigin = 'anonymous';
      t.src = far;
    },
    true,
  );
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const x = t.dataset;
    if (t.disabled) return;
    if (t.id === 'pen') {
      S.edit = !S.edit;
      drawHome();
    } else if (t.id === 'find') $('hit').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth' });
    else if (x.v) {
      S.v = x.v;
      S.cond = S.edit = false;
      scrollTo(0, 0);
      /* 地球儀を初めて開いたときは、お気に入りの1つ目を選んでおく */
      if (x.v === 'globe' && !S.gsel && !S.gr && !S.seenGlobe) {
        const o = home(),
          c = favs()
            .filter((d) => !same(o, d))
            .sort((p, q) => pick(o, p).p - pick(o, q).p || 0)
            .find((d) => dist(o, d) > 1500);
        S.seenGlobe = true;
        if (c) {
          S.gsel = c;
          draw();
          face(o, c);
          return;
        }
      }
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
      (setWhen(D[dayOf(S.date) + (t.id === 'hnext' ? 1 : -1)].iso), draw());
    else if (t.closest('#hsum') || t.id === 'hok') {
      S.cond = !S.cond;
      drawCond();
    } else if (t.id === 'hclr') (setWhen(''), draw());
    else if (t.id === 'unkb') {
      S.unk = !S.unk;
      drawSearch();
    } else if (t.id === 'retry') {
      saved.load = 'wait';
      draw();
      loadFares();
    } else if (x.dir) {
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
      S.bad = '';
      if (ready) conf();
      changed();
    } else if (x.mon) {
      S.mon = MONTHS[+x.mon];
      const [o, d] = S.open.split('-');
      S.sel = best(o, d, S.mon).i;
      S.draft = '';
      drawDlg();
    } else if (x.day) {
      /* 詳細で選んだ日付は、ほかの画面にも反映する */
      S.sel = +x.day;
      S.draft = '';
      if (S.sel < DAYS) setWhen(D[S.sel].iso);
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
      delete saved.seen[k];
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
    saved.seen[k] = Date.now();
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
    if (i === 'gh') {
      if (v === '+') {
        S.v = 'setup';
        draw();
      } else setHome(v);
    }
    if (i === 'hm') {
      S.month = v;
      S.date = '';
      S.bad = '';
      draw();
    }
    if (i === 'hd') (setWhen(v), draw());
    if (i === 'hr') {
      setBack(v);
      if (ready) conf();
      changed();
    }
    if (i === 'hn' || i === 'ha' || i === 'hc') {
      if (i === 'hn') saved.nights = +v;
      if (i === 'ha') saved.adults = +v;
      if (i === 'hc') saved.cabin = v;
      S.bad = '';
      if (ready) conf();
      changed();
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
    loadFares();
    if (ALONE) loadDirect();
  };
  window.claude?.hot?.snapshot(() => ({ S }));
  window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data);
})();
