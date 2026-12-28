import type { TimberFront } from "./timberFronts1969.ts";

// 1969年の名前の無い家並みの、壁の仕上げ・色・窓の割りの表。描くのは proceduralTextures.ts と timberFronts1969.ts、
// どの家に当てるかを決めるのは corridorFabric.ts。どの家がどれかは分からないので、位置からの乱数で配る（assumed）。
//
// 2026-12-24、1966〜69年の沿線の写真（東急フォトミュージアム、Sassy の1969年2月・5月、『よみがえる玉電』）で、道沿いの
// 棟を2人ずつ別々に読んで数えた。明るい塗りは半分に届かず、灰の塗り・暗い灰・タイルが混ざる。道に面した正面で、
// 板張りとはっきり読めたのは大橋の1棟だけ。側面は黒に近い焦茶が写る（上通 1969-05）。日陰の正面は板の筋が沈むので、板が
// 無かったとは言えない。1978年の東京でも木造の住宅の4割強は防火の外壁でなかった（住宅統計）。
//
// 色は、写真の色かぶりを路面と白い塗りで直して読み、色を整えない画（`?look=none`）で写真と合わせる。画面の色の
// 整え（colorLook.ts）でどう見えるかに合わせて、値を動かさない（作者 2026-12-24）。

const LIGHT = [222, 214, 196] as const;
const WHITE = [232, 229, 220] as const;
const GREY = [150, 143, 130] as const;
const GREY_BROWN = [116, 107, 100] as const;
const GREY_YELLOW = [172, 168, 146] as const;
const DARK_BOARD = [58, 50, 42] as const;
const RED_BROWN_BOARD = [101, 75, 57] as const;
const WEATHERED_BOARD = [106, 105, 104] as const;

/**
 * 木造の店の2階の正面。窓の割りは、写真で読めた型（名前の後ろ）を1枚ずつにした。割合は、明るい塗りと灰の塗りを
 * およそ半々（写真の木造と看板建築で、2人の延べで明るい25棟・灰26棟・暗い9棟）、板張りを3〜4割（写真で数えたより多い。上の理由と、作者「木造の板張りが多かった当時」による。assumed）。
 */
export const TIMBER_FRONTS: readonly TimberFront[] = [
  // 大橋の大衆食堂（Sassy 0117・0119）：幅の3/4の横長の窓1つ、小庇、低い手すり。
  { name: "one-wide-hood", width: "narrow", weight: 0.16, wall: "plaster", colour: LIGHT, hood: true, rail: "wood",
    windows: [{ from: 0.12, to: 0.88, sillM: 0.7, headM: 1.85, sashes: 4, bars: [0.5], mullions: 0, kick: 0, behind: ["dark", "curtain", "dark", "dark"] }] },
  // 上通の瓦屋根の家（東急フォトミュージアム 品番02088000788 の右端）：左2枚と右3枚。上は素通し、下は明るいすりガラス。
  { name: "two-and-three", width: "wide", weight: 0.16, wall: "lap", colour: DARK_BOARD,
    windows: [
      { from: 0.07, to: 0.37, sillM: 0.4, headM: 1.85, sashes: 2, bars: [0.42, 0.72], mullions: 1, kick: 0, pale: 0.42, behind: ["dark"] },
      { from: 0.47, to: 0.92, sillM: 0.4, headM: 1.85, sashes: 3, bars: [0.42, 0.72], mullions: 1, kick: 0, pale: 0.42, behind: ["dark", "dark", "shoji"] },
    ] },
  // その隣の家（同）：下の7割が明るいガラス戸と、右の脇の戸袋。
  { name: "pale-doors-box", width: "narrow", weight: 0.13, wall: "plaster", colour: LIGHT, shutterBoxes: [[0.72, 0.94]],
    windows: [{ from: 0.1, to: 0.7, sillM: 0.15, headM: 1.85, sashes: 3, bars: [0.7], mullions: 0, kick: 0.12, pale: 0.7, behind: ["dark", "dark", "dark"] }] },
  // 上通停留場の脇の家（Sassy 0185）：木枠の窓1つに横桟が細かく入り、下に暗い板の段と横木。
  { name: "fine-bars", width: "narrow", weight: 0.15, wall: "lap", colour: RED_BROWN_BOARD, hood: true, rail: "wood",
    windows: [{ from: 0.13, to: 0.87, sillM: 0.75, headM: 1.8, sashes: 4, bars: [0.34, 0.67], mullions: 0, kick: 0, behind: ["curtain", "frosted", "curtain", "dark"] }] },
  // 大橋の瓦屋根の家（Sassy 0113・0066）：間口いっぱいの明るい無地の戸が並び、1枚だけ開いて低い手すりが見える。
  { name: "plain-panels", width: "wide", weight: 0.2, wall: "plaster", colour: GREY_BROWN,
    windows: [{ from: 0.06, to: 0.94, sillM: 0.12, headM: 1.9, sashes: 5, bars: [], mullions: 0, kick: 0.1, behind: ["boards", "boards", "frosted", "dark", "boards"] }] },
  // 大橋の北側の2階（Sassy 0117）：間口いっぱいのガラス戸に欄間、横木2段の手すり。
  { name: "full-glass-transom", width: "wide", weight: 0.16, wall: "vertical", colour: WEATHERED_BOARD, rail: "wood",
    windows: [{ from: 0.05, to: 0.95, sillM: 0.2, headM: 2.0, sashes: 6, bars: [0.36, 0.78], mullions: 0, kick: 0.16, behind: ["dark", "frosted", "dark", "curtain", "dark", "frosted"] }] },
  // 三軒茶屋の停留場の脇の店（東急フォトミュージアム 品番02088000793）：離れた窓2つ、手すり無し。
  { name: "two-apart", width: "narrow", weight: 0.16, wall: "plaster", colour: GREY_YELLOW,
    windows: [
      { from: 0.1, to: 0.43, sillM: 0.8, headM: 1.8, sashes: 2, bars: [0.5], mullions: 0, kick: 0, behind: ["dark", "curtain"] },
      { from: 0.58, to: 0.9, sillM: 0.8, headM: 1.8, sashes: 2, bars: [0.5], mullions: 0, kick: 0, behind: ["frosted", "dark"] },
    ] },
  // 雨戸を半分閉めた窓と戸袋（大橋の瓦屋根の家、Sassy 0119 の奥）。
  { name: "half-shuttered", width: "narrow", weight: 0.16, wall: "lap", colour: WEATHERED_BOARD, shutterBoxes: [[0.05, 0.25]],
    windows: [{ from: 0.27, to: 0.9, sillM: 0.45, headM: 1.85, sashes: 3, bars: [0.5], mullions: 0, kick: 0, behind: ["boards", "dark", "curtain"] }] },
  // 小さな窓1つと広い壁（Sassy 0114 の木枠2×2、東急フォトミュージアム 品番02088001900 の妻の小窓）。
  { name: "small-window", width: "narrow", weight: 0.1, wall: "plaster", colour: WHITE, hood: true,
    windows: [{ from: 0.52, to: 0.84, sillM: 0.9, headM: 1.75, sashes: 2, bars: [0.5], mullions: 0, kick: 0, behind: ["dark", "frosted"] }] },
  // 縦の格子の奥まった窓（大橋の薬店、Sassy 0110）。
  { name: "lattice", width: "narrow", weight: 0.14, wall: "plaster", colour: GREY,
    windows: [{ from: 0.14, to: 0.86, sillM: 0.65, headM: 1.75, sashes: 2, bars: [], mullions: 7, kick: 0, behind: ["dark"] }] },
  // 広い家：左の大きな窓と戸袋、右の小窓。
  { name: "wide-and-small", width: "wide", weight: 0.22, wall: "plaster", colour: LIGHT, shutterBoxes: [[0.5, 0.63]], rail: "iron",
    windows: [
      { from: 0.08, to: 0.49, sillM: 0.35, headM: 1.85, sashes: 4, bars: [0.4], mullions: 0, kick: 0, pale: 0.4, behind: ["dark", "dark", "curtain", "dark"] },
      { from: 0.73, to: 0.9, sillM: 0.95, headM: 1.75, sashes: 2, bars: [], mullions: 0, kick: 0, behind: ["frosted"] },
    ] },
  // 大橋の低い店の列（Sassy 0117 ほか）：ほぼ全幅の引き違い5枚にカーテン。
  { name: "curtained-row", width: "wide", weight: 0.18, wall: "plaster", colour: LIGHT,
    windows: [{ from: 0.1, to: 0.9, sillM: 0.65, headM: 1.75, sashes: 5, bars: [], mullions: 0, kick: 0, behind: ["curtain", "dark", "curtain", "curtain", "dark"] }] },
  // 暗い縦板の壁（大橋の長寿司 1968-10。読めたのは壁の仕上げで、窓の割りは assumed）。
  { name: "dark-vertical", width: "wide", weight: 0.14, wall: "vertical", colour: DARK_BOARD, hood: true, shutterBoxes: [[0.78, 0.92]],
    windows: [{ from: 0.3, to: 0.77, sillM: 0.7, headM: 1.8, sashes: 4, bars: [0.5], mullions: 0, kick: 0, behind: ["frosted", "dark", "dark", "curtain"] }] },
  // 広い家：離れた窓2つ、枚数が違う（三軒茶屋の停留場の脇、奥の瓦屋根の家）。
  { name: "wide-two-apart", width: "wide", weight: 0.18, wall: "plaster", colour: GREY, hood: true,
    windows: [
      { from: 0.08, to: 0.4, sillM: 0.7, headM: 1.8, sashes: 2, bars: [0.5], mullions: 1, kick: 0, behind: ["curtain", "dark"] },
      { from: 0.52, to: 0.92, sillM: 0.7, headM: 1.8, sashes: 4, bars: [0.5], mullions: 0, kick: 0, behind: ["dark", "dark", "frosted", "dark"] },
    ] },
];

/** 木造の家の横・裏・妻の板壁の色。焦茶・赤茶・雨ざらしの灰（中里の平屋、三宿、上通の側面）。割合は assumed。 */
export const TIMBER_WALL_COLOURS: Array<{ weight: number; colour: readonly [number, number, number] }> = [
  { weight: 0.36, colour: DARK_BOARD },
  { weight: 0.26, colour: RED_BROWN_BOARD },
  { weight: 0.38, colour: WEATHERED_BOARD },
];

/**
 * RC の正面の窓割り（createFacadeDetailTexture の "rc-1969" の列の順）。1966〜69年の沿線の写真で、道に面した正面の窓は
 * 1階を除く面積の0.2〜0.6倍、真ん中は約0.4。柱から柱までの横長の連窓が一番多い。小さな窓を2つずつ並べた割り（2025年版と
 * 共用していた絵）は、正面には使わない（作者 2026-12-24）。
 */
export const RC_LAYOUTS = [
  // 横に続く窓：Sassy 0115・0117（1969-05 大橋）。
  { name: "ribbon", weight: 0.34 },
  // 横に続く窓で、下に低い段が付く2段の割り：大橋・三宿・玉電池尻の4階建て。
  { name: "ribbon-two-tier", weight: 0.24 },
  // 柱の間に幅の広い窓1つ：Sassy 0119（1969-05 大橋）の3階建て。
  { name: "wide", weight: 0.27 },
  // 縦長の窓：三軒茶屋の茶色の4階建て（『よみがえる玉電』46頁）。
  { name: "tall", weight: 0.15 },
];
/** 横と裏の壁の列。側壁は窓が無いか、各階に小窓が1つ、縦1列に並ぶ（Sassy 0104・0115・0119）。 */
export const RC_BLANK_VARIANT = 4;
export const RC_SMALL_WINDOW_VARIANT = 5;
/** 正面の窓割り（RC_LAYOUTS）の、奥の見え方を変えたもう1組が始まる列。 */
export const RC_ALTERNATE_FROM = 6;
export const RC_VARIANTS = RC_ALTERNATE_FROM + RC_LAYOUTS.length;

/**
 * RC の正面の色。読めた棟（1966〜69年の沿線、2人の延べで111棟）は、白・淡い塗り42、灰35、タイル24、暗い灰10。
 * 値はカラー写真（東急フォトミュージアム 品番02088001900、『よみがえる玉電』42・46頁）から読んだ（inferred）。
 */
export const RC_FRONT_COLOURS: Array<{ weight: number; colours: number[] }> = [
  { weight: 0.4, colours: [0xe4e2da, 0xe2d9c0, 0xd8d5cc] },
  { weight: 0.3, colours: [0xb4a89c, 0xaea69c, 0xc6b896] },
  { weight: 0.3, colours: [0x7d6a58, 0x9a6348, 0x6f6865] },
];

/**
 * 1階が柱だけで開いた棟（ピロティ）の割合。沿線で確かに写るのは三軒茶屋の信用金庫と三宿の4階建ての2棟で、どちらも
 * 間口の広い4階ほどの RC。間口8 m・高さ12 m 以上の棟に、この割合で配る（作者「割合で散らしてもよい」。assumed）。
 */
export const RC_PILOTIS = { share: 0.12, minWidthM: 8, minHeightM: 12, setbackM: 3, columnM: 0.45, baySpanM: 4.2 };

/**
 * 三角屋根の材料と明るさ。1棟ずつ、空中写真（1961〜69年、白黒）で測った明るさ（measure-roof-tones.mjs）から決める。
 *
 * - 明るい屋根（木造の約1割）は、瓦でなく金属の板（トタン）と見る（inferred。明るいことは observed）。葺き方は一般の
 *   瓦棒葺き（assumed）。境の135は、同じ写真の玉川通りの車道の明るさ（区間の中央値115〜141）で、金属の屋根は
 *   画面でも車道と同じか少し明るくする。それより暗い屋根は瓦（inferred）。さびた・塗ったトタンも暗く写るので、混ざっているはず。
 * - 写真の明るさは、撮り方と日の当たり方が混ざるので、色の振れ幅は写真の比より小さくする（assumed）。
 * - 色つきの屋根は付けない。1974〜78年のカラーの空中写真でも、赤い屋根は木造の1.7%、青と緑は合わせて0.3%だった。
 */
export const ROOF_SHEET_TONE = 135;
const ROOF_MEDIAN_TONE = 96;
export function roofFinish(tone: number | undefined): { sheet: boolean; colour: [number, number, number] } {
  const measured = tone ?? ROOF_MEDIAN_TONE;
  if (measured > ROOF_SHEET_TONE) {
    const v = 0.155 + Math.min(1, (measured - ROOF_SHEET_TONE) / 45) * 0.09;
    return { sheet: true, colour: [v * 0.98, v, v * 1.02] };
  }
  const v = Math.min(1.5, Math.max(0.6, measured / ROOF_MEDIAN_TONE));
  // 暗い瓦はいぶし銀の青み、明るい瓦は日に焼けた茶みへ、わずかに寄せる（assumed）。
  const warm = (v - 1) * 0.08;
  return { sheet: false, colour: [v * (1 + warm), v, v * (1 - warm)] };
}

/** モルタルの横・裏の色。『よみがえる玉電』の三宿・三軒茶屋の写真の側壁（白い塗り・ベージュ・灰）と、少しの暗い壁。 */
export const MORTAR_SIDE_COLOURS = [0xd9d5ca, 0xcdc3b2, 0xb8b0a4, 0xaaa49c, 0xc9bda2, 0x857c72];

/**
 * 布の日よけの縞。三軒茶屋の店（8ミリ、YouTube V7GWmHzqnMo 2:49〜3:09）は、斜めの面の全体が
 * 生成り・緑・赤茶の帯の繰り返しで、白は無い（observed）。色は、同じコマの路面を灰に合わせて色かぶりを除いた。
 * 明るさは露出が飛び気味で決まらず、路面を写ったままと暗い灰に合わせた2通りの間に取った（inferred）。
 * 3色の並びは描かず、写った3色のうちの2色の組にする（assumed）。
 */
const CANVAS_CREAM = 0xb8ae98;
const CANVAS_GREEN = 0x808e7a;
const CANVAS_BROWN = 0x9e8670;
export const AWNING_STRIPE_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [CANVAS_CREAM, CANVAS_GREEN], [CANVAS_CREAM, CANVAS_BROWN], [CANVAS_BROWN, CANVAS_GREEN],
];

/** 縞の帯1本の幅。同じ店を軌間と人の背丈の2通りで測って約0.95 m（0.8〜1.1 m）。布の幅3尺（0.91 m）と見た（inferred）。 */
export const AWNING_BAND_M = 0.91;

/**
 * 布の日よけのうち、太い縞にする割合（assumed）。沿線の1964〜69年の写真で読めた布の日よけ25軒のうち、
 * 帯の縞は3軒、細い筋まで入れて7軒。淡い縞は写真で読み落とすので、その間に取った。
 */
export const AWNING_STRIPED_SHARE = 0.2;

/** 日よけの幅に並べる帯の本数。端で帯が切れないよう整数にする。 */
export const awningBandCount = (widthM: number) => Math.max(2, Math.round(widthM / AWNING_BAND_M));
