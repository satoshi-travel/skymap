# スカイマップ

拠点空港から世界の空港への航空券価格を見る個人用サイトです。

- 公開先: https://satoshi-travel.github.io/skymap/
- 価格は、自分の記録、Aviasalesで見つかった運賃、目安(「約」)の順に使います。目安は `scripts/model.mjs` が毎日、見つかった運賃から路線の水準・季節・曜日の係数を作って計算します。同じ国の実績がない行き先は「未取得」です。
- 往復の見つかった運賃は、出発日・泊数・クラスが同じものだけです。
- Trip.comへのリンクは、都市コードと空港コードの両方を渡します(2026-12-29に実際の検索で確認)。
- `運賃を更新`(GitHub Actions)が1日1回、Travelpayouts (Aviasales) の運賃を `data` ブランチの `fares.json` に書き出します。
  動かすには、リポジトリの Settings → Secrets and variables → Actions に `TRAVELPAYOUTS_TOKEN` を登録します。
- 運賃は直行便と経由便の両方を集めます。直行便と乗り継ぎ地の一覧は [airline-route-data](https://github.com/Jonty/airline-route-data) から作っています。
- 取得する路線は `scripts/routes.json` で変えられます。
- 地域・国・旅の目的の写真は Wikimedia Commons の作品です。作者とライセンスは設定画面の「写真の出典」に表示します。一覧は `photos.js`。
