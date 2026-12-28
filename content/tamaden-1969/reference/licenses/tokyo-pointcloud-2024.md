# 東京都デジタルツイン実現プロジェクト 区部点群データ（2024年度）

- 出所：東京都デジタルサービス局。[G空間情報センター tokyopc-23ku-2024](https://www.geospatial.jp/ckan/dataset/tokyopc-23ku-2024)
- 中身：航空レーザ測量の点群（16点/m² 以上）。1/500 図郭ごとの zip（LAS 1.2、平面直角座標系 IX系、標高）。
- 権利：クリエイティブ・コモンズ 表示 4.0。用途を問わず二次利用できる。
- 取り方：`https://gic-tokyo.s3.ap-northeast-1.amazonaws.com/2024/dig/lp/<図郭>.zip`（図郭の番号は索引のタイル `…/2024/dig/Vectortile/23ku/lp/{z}/{x}/{y}.pbf` に入っている）。
- 置き場：`reference/raw/geospatial/tokyo-pointcloud-2024/`（git の対象外、1区画 約110 MB）。
- 使い方：点群そのものはリポジトリにも配布物にも入れない。測った値だけを入れる。
  - 首都高の床の上の面（0.5 m 升）：`reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json`（`scripts/measure-expressway-deck-lidar.py`）。使った図郭はこのファイルの `source.tiles`。
- 出典の書き方：「東京都デジタルツイン実現プロジェクト 区部点群データ」（東京都）から測って作成。画面では「出典と謝辞」の窓に出す。
