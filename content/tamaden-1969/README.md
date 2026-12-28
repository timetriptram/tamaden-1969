# Content Pack: 玉電1969

- Content ID: `tamaden-1969`
- 状態: 渋谷から三軒茶屋まで、1969年版と2025年版の両方を通して運転できる。制作を続けながら公開し、直していく
- 対象: 1969年5月の廃止直前の玉川線（渋谷〜三軒茶屋）とデハ200形。同じ線路を2025年の街に重ねた2025年版もある
- Runtime entry: `runtime/TrainSimulator.tsx`

## 固有文書

目次は [docs/README.md](docs/README.md) にある。まず読むのは [基本方針（作品の芯・範囲と完成）](docs/principles.md)。出典と謝辞は [sources.md](docs/sources.md) にある。

## ディレクトリ

- [`data/`](data/README.md): machine-readableな車両、路線、world、scenario。1969年版と2025年版をscenario IDで分ける。
- [`assets/`](assets/README.md): 書体。
- `reference/`: 資料から判読した値の記録（[`annotations/`](reference/annotations/README.md)）、公開データから作った位置と高さのデータ（`geospatial-derived/`）、資料ごとの利用の条件の記録（[`licenses/`](reference/licenses/README.md)）。資料の写しに手を加えた物は入れていない（[`derived/`](reference/derived/README.md)）。
- `runtime/`: 動かすコード。運転・描画・音のエンジンも、まだここにある。必要な分ずつ `packages/` へ分ける。
- [`tests/`](tests/README.md): 形を直したときに見比べる図と、見る所の一覧。走らせるテストは、リポジトリの頭の `tests/content/tamaden-1969/` にある。
