# TimeTripTram　2025&nbsp;⇔&nbsp;1969<br>あの路面電車が、今もこの街を走っていたら

**PLATEAUの渋谷と消えた玉電**

[遊べるサイト](https://timetriptram-tamaden.pages.dev)　｜　[English](README.en.md)

![2025年と1969年の渋谷を重ねた画。透けたビルの前の線路を、緑とクリーム色のデハ200形が走る。右の高架には銀座線](public/tamaden-1969/loading/kv.jpg)

1969年廃止の路面電車、玉電（たまでん）に乗ってみたかった作者が、渋谷〜三軒茶屋の路線と名車デハ200形を街ごと3Dで復元したシミュレーターです。2025年にも玉電の線路が復活し、令和と昭和の東京を見比べて走れます。街と線路は空中写真や空撮など、デハ200形は当時の資料や図面、保存車などから考証しています。

走れるのは、1969年5月に廃止された玉電（東急玉川線）の渋谷〜三軒茶屋です。TimeTripTram は作品をまとめる屋号で、この作品は短く「玉電1969」と呼びます。

![動く画：走っている電車のまわりで、街が1969年から2025年へ、また1969年へ替わる。線路の先から色の境目が走ってくる](content/tamaden-1969/notes/images/era-switch.gif)

画は作品のキャプチャです。地形と今の建物、1969年の建物の一部の位置と外形は、国土交通省 Project PLATEAU の3D都市モデル（2020年度・2025年度）、道は © OpenStreetMap contributors のデータを加工して作りました。

- 遊べるサイト：<https://timetriptram-tamaden.pages.dev>
- 使うとき：車両と街の形・データ・文章・画像は [CC BY-NC 4.0](LICENSE-CC-BY-NC-4.0)（非営利）、プログラムは [Apache License 2.0](LICENSE-APACHE-2.0)。地図などから作った物は元の条件（[ODbL 1.0](LICENSE-ODBL-1.0)・[CC BY 4.0](LICENSE-CC-BY-4.0)）です。くわしくは [利用の条件](#利用の条件)。
- 気づいたことを伝えるとき：[この公開について](#この公開について)

## 読む

- [基本方針](content/tamaden-1969/docs/principles.md)：何を大事にし、どう判断して作るか。この作品の決まりの正本
- [時代考証](content/tamaden-1969/docs/principles.md#時代考証)：1969年の姿をどう裏付けるか。確かさを観測・推定・仮定・未詳の4語で書き分ける（基本方針の中の節）
- [憲章・基準との対応](content/tamaden-1969/docs/heritage-charters-and-standards.md)：[ロンドン憲章](https://londoncharter.org/)、[文化庁の復元の基準](https://www.bunka.go.jp/seisaku/bunkazai/92199502.html)、保存鉄道の[リガ憲章](https://fedecrail.org/about-fedecrail/the-riga-charter/)と、この作品のやり方を項ごとに照らした表
- [出典と謝辞](content/tamaden-1969/docs/sources.md)：使ったデータと、寸法や形を判読した資料。持ち主へのリンク付き
- [作成録](https://timetriptram.github.io/tamaden-1969/)：どう作ったかの記録。はじめに・街・電車・遊ぶの14章

## 現在の状態

渋谷から三軒茶屋まで、1969年版と2025年版の両方を通して運転できます。形・色・音には、資料で確かめた所と推定の所があり、今も直し続けています。

## 玉電1969の出典

1969年の街と電車は、写真・映像・図・文章を残してくださった方々の資料を判読して作りました。資料の名前、持ち主へのリンク、どこに使ったかは、[出典と謝辞](content/tamaden-1969/docs/sources.md) にまとめています。

- 個人の作品です。東急グループの公認・監修は受けておらず、関係はありません。
- この作品について、東急グループ各社や「電車とバスの博物館」へのお問い合わせはご遠慮ください。お気づきの点は、作者へお知らせください（GitHub の [Discussions](https://github.com/timetriptram/tamaden-1969/discussions)。公開の場に書きにくい事は [お問い合わせのフォーム](https://docs.google.com/forms/d/e/1FAIpQLScgGAqFT18XGnpGYMNiyqMDAgT9DisnopgpDUSmDnobIvUO3Q/viewform)）。
- 「玉電」「東急」などの名称は史実を示すために使っています。名称および出典の資料の権利は各権利者にあります。
- 1969年の渋谷とデハ200形は、当時の写真・映像・図面と文献、保存車から考証して復元した物で、推定を含みます。史実についてのご指摘は確かめます。直すかどうかは、資料と照らして決めます。

## 構成

```text
tamaden-1969/
├── app/                         # 画面の入口
├── packages/
│   └── content-schema/          # 作品のデータの形の決まり（JSON Schema）
├── content/
│   └── tamaden-1969/            # 作品「玉電1969」
│       ├── runtime/             # 動かすコード（エンジンも、今はここ）
│       ├── data/                # 線路・車両・街のデータ
│       ├── assets/              # 書体など
│       ├── reference/           # 資料から作ったデータと、資料ごとの条件の記録
│       ├── docs/                # 考え方、出典と謝辞
│       └── notes/               # 作成録
├── public/                      # 画面が読み込むデータと絵
├── site/                        # 遊べるサイトで、件数を受ける口
├── docs/                        # 文書の目次と、どの作品にも共通の言葉と名前
└── tests/                       # テスト
```

運転・描画・音のエンジンは、まだ作品のコードと分かれておらず、`content/tamaden-1969/runtime/` に一緒に入っています。エンジンは `packages/`、作品は `content/` という形へ、これから必要な分ずつ分けていきます。

文書の目次は [文書索引](docs/README.md) にあります。

## 起動

Node.js 22.13以上が必要です。

```bash
pnpm install
pnpm run dev
```

`http://localhost:3000/` を開きます。現時点では `tamaden-1969` を既定コンテンツとして起動します。

## テスト

```bash
pnpm test
```

## 利用の条件

全体に1つの条件はかぶせていません。要点は次の表のとおりです。どのファイルがどの条件かは、[利用の条件](docs/terms-of-use.md) の表が正本です。

| 物 | 条件 |
|---|---|
| プログラム | [Apache License 2.0](LICENSE-APACHE-2.0) |
| 車両と1969年の街の形（形を書いたコードも含む）、1969年のデータ、文章、画像 | [CC BY-NC 4.0](LICENSE-CC-BY-NC-4.0)（非営利） |
| OpenStreetMap から作った、道の網・路面・線路 | [ODbL 1.0](LICENSE-ODBL-1.0) |
| Project PLATEAU などの公開データから作った、地形と2025年の街 | [CC BY 4.0](LICENSE-CC-BY-4.0) |

- 行先板と「出口」の札の絵は、利用を認める対象に含めません。書体とほかの方のソフトウェアは、それぞれの条件です。
- 作品の名前・作った人・URL は、次の1行をそのまま写せます：「TimeTripTram 玉電1969」作：tabitoland（CC BY-NC 4.0）https://github.com/timetriptram/tamaden-1969
- 画面を写した画像や動画を使うときは、国土交通省 Project PLATEAU と © OpenStreetMap contributors の表示も添えてください。
- 非営利でない使い方（展示・商品・放送など）は、先に作者へご相談ください（[お問い合わせのフォーム](https://docs.google.com/forms/d/e/1FAIpQLScgGAqFT18XGnpGYMNiyqMDAgT9DisnopgpDUSmDnobIvUO3Q/viewform)）。
- 参考にした資料と「玉電」「東急」などの名前は、この条件の対象ではありません。

## この公開について

- 制作を続けながら公開しています。新しい資料が見つかれば街も電車も直していきます。
- 個人が作っている物なので、動作の保証と、使い方のサポートはありません。
- お気づきの点は、GitHub の Discussions へお寄せください。Issue と Pull Request は受け付けていません。続きを作りたい方は、上の条件の中で、写し（フォーク）を作って進めてください。
- 公開しているのは、履歴を含まない写しです。
