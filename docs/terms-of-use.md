# 利用の条件

玉電1969 のコード・形・データ・文章・画像を使うときの条件です。どのファイルがどの条件かは、この文書の表が正本です。要点は [README](../README.md#利用の条件) にあります。

全体に1つの条件はかぶせていません。コードはオープンソースです。形・データ・文章は、元にしたデータの条件を継ぐ物と、作者が非営利での利用を認める物に分かれます。

下の表は、上から順に見て、最初に当てはまった行の条件に従ってください。`P/` は `public/tamaden-1969/`、`C/` は `content/tamaden-1969/` の略です。

| 物 | 置き場 | 条件 | 表示すること |
|---|---|---|---|
| ほかの方の書体とソフトウェア | `C/assets/fonts/`、`public/licenses/`、`C/runtime/nodeSkyMesh.js` | それぞれの条件（本文は `public/licenses/`） | それぞれの著作権の表示 |
| 行先板と「出口」の札の絵 | `P/vehicle/` | 利用を認める対象に含めません。保存車の実物の札を作者が撮り、切り出した物です | — |
| 道の網と路面（1969年・2025年）、2025年の首都高の桁・橋脚・遮音壁、2025年の駅の入口、国鉄と東横線の線路 | `P/corridor-streets-osm-v1.json`、`P/historical/streets-*`、`P/historical/surface-*`、`P/modern/streets-*`、`C/data/world/shibuya-jnr-1969-osm.json`、`C/data/world/shibuya-toyoko-1969-osm.json`、`C/data/world/period-traffic-1969.json`、`C/reference/geospatial-derived/` の `tamaden-corridor-osm-*`・`tamaden-corridor-road-network-v1.json`・`tamaden-corridor-route-carriageway-v1.json`・`tamaden-axis-kerbs-1969-v1.json`・`tamaden-modern-interference-v1.json`・`tamaden-station-entrance-lidar-v1.json`、`C/reference/annotations/` の `REF-WRD-OSM-ERA-OVERRIDES.json`・`REF-WRD-AERIAL-TRACED-STREETS.json`・`REF-RTE-SHIMOTAKAIDO-CURRENT-CONTROL.geojson` | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | © OpenStreetMap contributors。`tamaden-station-entrance-lidar-v1.json` は、下の東京都の点群の表示も |
| 地形（両方の年）、2025年の建物・道路の面・高架 | `P/corridor-runtime-v1.json`、`P/modern/` の残り、`C/reference/geospatial-derived/` の `tamaden-corridor-dem-v1.json`・`tamaden-ohashi-sangenjaya-dem-v1.json`・`tamaden-corridor-tran-v1.json`・`tamaden-corridor-bldg-2025-v1.json`・`tamaden-corridor-brid-2025-v1.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja) | 「3D都市モデル（Project PLATEAU）渋谷区・目黒区・世田谷区（2025年度）」（国土交通省）を加工して作成。`P/modern/ohashi-loop-v1.json` だけは、下の行の東京都の表示。`P/modern/road-area/` は、下の行の道路台帳附図の表示も |
| 点群と道路台帳附図から測った、2025年の高架と縁石 | `C/reference/geospatial-derived/` の残りの `*-lidar-v1.json`・`tamaden-expressway-piers-ledger-v1.json`、`C/reference/annotations/tamaden-route246-cross-section-2025-v1.json` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja) | 「東京都デジタルツイン実現プロジェクト 区部点群データ」（東京都）から測って作成。橋脚と縁石の位置は「道路台帳附図」（国土交通省 全国道路基盤地図等データベース）を参照して作成 |
| 車両と1969年の街の形を書いたコード | `C/runtime/` の `deha200*.ts`・`eidan2000.ts`・`periodRoadVehicle*.ts`・`vehicleLettering.ts`・`shibuyaTerminalFittings.ts`・`dogenzakaCornerShop.ts`・`dogenzakaExitNorth.ts`・`depotCutting.ts`・`historicalLandmarks.ts`・`sites/*1969.ts`・`sites/ohashiDepotTracks.ts`・`sites/shibuyaTerminalGhost.ts` | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja) | 作品の名前・作った人・このリポジトリの URL（下の1行） |
| そのほかのコード（画面、描画、運転、音、道具、テスト） | `.ts`・`.tsx`・`.mjs`・`.js`・`.py`・`.sh`・`.css`、`packages/`、`package.json` など設定のファイル | [Apache License 2.0](../LICENSE-APACHE-2.0) | [NOTICE](../NOTICE) |
| そのほかの中身：1969年の建物・線路・停留場、車両のデータ、焼いたテクスチャ、文書、作成録、画像 | 上のどれにも当てはまらない物すべて | [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja) | 作品の名前・作った人・このリポジトリの URL（下の1行）。1969年の建物のうち、渋谷・道玄坂・上通・大橋の物（`C/data/world/` の `shibuya-terminal-rec2.json`・`dogenzaka-1969.json`・`uemichi-frontage-1969.json`・`ohashi-roadside-1969.json`）は、PLATEAU から位置か外形を取った棟を含むので、「3D都市モデル（Project PLATEAU）東京都23区（2020年度）」と「同 渋谷区・目黒区・世田谷区（2025年度）」（国土交通省）を加工して作成、も添える |

- 作品の名前・作った人・URL は、次の1行をそのまま写せます：「TimeTripTram 玉電1969」作：tabitoland（CC BY-NC 4.0）https://github.com/timetriptram/tamaden-1969
- 画面を写した画像や動画を使うときは、PLATEAU と OpenStreetMap の表示も添えてください。どちらの年の画面にも、この2つから作った物が写っています。
- 非営利でない使い方（展示・商品・放送など）は、先に作者へご相談ください（[お問い合わせのフォーム](https://docs.google.com/forms/d/e/1FAIpQLScgGAqFT18XGnpGYMNiyqMDAgT9DisnopgpDUSmDnobIvUO3Q/viewform)）。
- 「玉電」「東急」などの名前と、参考にした写真・映像・図・文章は、この条件の対象ではありません。資料を使いたいときは、[出典と謝辞](../content/tamaden-1969/docs/sources.md) から持ち主の頁をたどり、持ち主の条件に従ってください。
