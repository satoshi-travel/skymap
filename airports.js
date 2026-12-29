/* 空港データは airports.json(1行1空港)。列: コード,都市,英語名,空港名,国・地方,地域,小地域,緯度,経度,目的,都市コード,タイムゾーン,規模(1が主要),検索用の別名 */
const REGIONS = [
  '日本',
  'アジア',
  'オセアニア',
  'ハワイ',
  'ヨーロッパ',
  '北米',
  '中米・カリブ',
  '南米',
  'アフリカ',
];
const TAGS = {
  b: 'ビーチ',
  f: '食',
  w: '世界遺産',
  n: '自然',
  c: '街歩き',
  s: '買い物',
  a: 'アート',
  o: 'オーロラ',
};
const AIRPORTS = {};
const loadAirports = async () => {
  const r = await fetch('airports.json');
  if (!r.ok) throw Error(r.status);
  for (const [code, city, en, port, country, region, sub, lat, lon, tags, cc, tz, t, kw] of await r.json())
    AIRPORTS[code] = {
      code,
      city,
      en,
      port: port || city,
      country,
      region,
      sub,
      lat,
      lon,
      tags,
      cc,
      tz,
      t,
      kw,
      path: [region, sub, country, code].filter(Boolean),
    };
};
