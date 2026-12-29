# スカイマップ

拠点空港から世界の空港への航空券価格を見る個人用サイトです。

- 公開先: https://satoshi-travel.github.io/skymap/
- 「約」が付いた価格は距離と時期からの推定で、実際の運賃ではありません。
- `運賃を更新`(GitHub Actions)が1日1回、Travelpayouts (Aviasales) の運賃を `data` ブランチの `fares.json` に書き出します。
  動かすには、リポジトリの Settings → Secrets and variables → Actions に `TRAVELPAYOUTS_TOKEN` を登録します。
- 運賃は直行便と経由便の両方を集めます。推定は直行便がある路線だけです。直行便と乗り継ぎ地の一覧は [airline-route-data](https://github.com/Jonty/airline-route-data) から作っています。
- 取得する路線は `scripts/routes.json` で変えられます。
