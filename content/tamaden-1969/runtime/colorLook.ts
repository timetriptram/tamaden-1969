// 色の見え方（ルック）。画面全体の色の整え方と、霧の濃さ・色、空の色をルックごとに1つの組で持つ。
//
// 既定は「アニメ」（2026-12-01 作者）。「なし」のときは後処理を足さず、霧と空も素のまま
// （nodePostProcessing.ts・nodeSkyFog.ts・renderPipeline.ts）。写真と照らすときは ?look=none で始める。グレーディングはトーンマッピングと sRGB 変換の後、
// 表示する色（0〜1）にかける。値はスクリーンショットに Python で試した値（2026-11-11 の引き継ぎ）。
// 試作の「霞抜き」はコマごとの自動レベル補正だったので、ここでは固定のレベル補正と、霧を
// ルックごとに薄くすることに置き換えた。levels の黒・白は推定値で、目で見て直す所。
//
// この file は three を読まない。画面（TrainSimulator.tsx）も読むので、データと切り替えだけを持つ。

export type ColorLookId = "none" | "film" | "toy" | "anime" | "cinema";

type Rgb = readonly [number, number, number];

export interface ColorGrade {
  /** 固定のレベル補正（霞抜きの代わり）。黒・白・元と混ぜる割合。 */
  levels: { black: number; white: number; mix: number };
  /** 表示の色に掛ける冪。1未満で中間調が明るくなる。 */
  gamma?: number;
  /** 中間調だけ強めるコントラスト。 */
  sCurve: number;
  /**
   * 影の戻し（0〜1）。暗い所だけを、整える前の色へ戻す割合。整える前の輝度が SHADOW_LIFT_FULL より
   * 暗ければいっぱいに効き、SHADOW_LIFT_END 以上ではまったく効かない（影のほかの見え方を変えない。2026-12-26 作者）。
   */
  shadowLift?: number;
  /** ホワイトバランス（R・G・B に掛ける）。 */
  whiteBalance?: Rgb;
  /** スプリットトーン。影と光に載せる色（0.5 が無彩色）と強さ。 */
  split: { shadow: Rgb; highlight: Rgb; amount: number };
  /** 彩度と、彩度の低い所ほど強く上げる分。 */
  saturation: { k: number; vibrance: number };
  /**
   * 車内の画素（vehicleLookMask.ts）での彩度。無ければ街と同じ。街の値は霧で色の抜けた画に
   * 合わせてあり、霧を挟まない車内の淡い色（壁・モケット・木）には強すぎる（2026-12-20 作者）。
   */
  interiorSaturation?: { k: number; vibrance: number };
  /** 黒浮かせ：lift + c × gain。 */
  lift?: { lift: number; gain: number };
  /** 明るい所のにじみ（フィルムの赤いハレーション）。σ は画面の高さに対する割合。 */
  halation?: { color: Rgb; sigma: number };
  /** ブルーム。しきい値・強さ・σ（画面の高さに対する割合）。 */
  bloom?: { threshold: number; strength: number; sigma: number };
  /** ティルトシフト。ピントの中心（画面上端からの割合）、シャープな幅、ぼけきるまでの幅、最大の σ。 */
  tiltShift?: { center: number; sharp: number; ramp: number; sigma: number };
  /** 周辺減光の強さ。 */
  vignette?: number;
  /** モノクロの粒子の標準偏差。毎 frame 変わる。 */
  grain?: number;
}

export interface ColorLook {
  label: Readonly<Record<"ja" | "en", string>>;
  /** null は「なし」：後処理を足さない。 */
  grade: ColorGrade | null;
  /** 霧の濃さに掛ける倍率。 */
  fogDensityScale: number;
  /** 霧の色（その向きの空の色 × 版の色味）にさらに掛ける色。 */
  fogTint: Rgb;
  /**
   * 空を塗り替えるときの天頂と地平の色（sRGB）と、線形にした色に掛ける明るさ（トーンマッピングの
   * 前の値。画で見て、表示がおおむね指定の色になる値）。null は今の空のまま。霧はこの地平の色へ
   * 溶けるので、地平が暗いと遠くが霞まずに青く沈む（2026-11-11）。地平は天頂より明るくする。
   */
  sky: { zenith: Rgb; horizon: Rgb; zenithBrightness: number; horizonBrightness: number } | null;
}

export const COLOR_LOOK_IDS: readonly ColorLookId[] = ["none", "film", "toy", "anime", "cinema"];

/** 開いたときのルック（2026-12-01 作者が「アニメ」に決めた）。 */
export const DEFAULT_COLOR_LOOK: ColorLookId = "anime";

export const LOOKS: Record<ColorLookId, ColorLook> = {
  none: { label: { ja: "なし", en: "None" }, grade: null, fogDensityScale: 1, fogTint: [1, 1, 1], sky: null },
  // 昭和フィルム調。色あせたプリントのように黒を浮かせ、影は青緑、明るい所に赤いにじみ。
  // 試作の値は全体が黄色く濁ったので（2026-11-11 作者「エモくて」）、霧と白の黄みを抜いた。
  film: {
    label: { ja: "フィルム", en: "Film" },
    grade: {
      levels: { black: 0.06, white: 0.97, mix: 0.6 },
      sCurve: 0.35,
      whiteBalance: [1.05, 1.0, 0.94],
      split: { shadow: [0.38, 0.54, 0.54], highlight: [0.64, 0.56, 0.42], amount: 0.5 },
      saturation: { k: 1.05, vibrance: 0.2 },
      lift: { lift: 0.07, gain: 0.9 },
      halation: { color: [0.22, 0.06, 0.0], sigma: 0.022 },
      vignette: 0.32,
      grain: 0.016,
    },
    fogDensityScale: 0.7,
    fogTint: [0.97, 0.94, 0.88],
    sky: null,
  },
  // トイ／ジオラマ調。模型に見せる：澄んだ青空と濃い色。ぼけは試作のまま（強めた案は
  // 2026-11-11 作者が前を選んだ）。
  toy: {
    label: { ja: "ジオラマ", en: "Diorama" },
    grade: {
      levels: { black: 0.08, white: 0.95, mix: 1 },
      gamma: 0.88,
      sCurve: 0.25,
      shadowLift: 1,
      whiteBalance: [1.03, 1.01, 0.97],
      split: { shadow: [0.44, 0.47, 0.62], highlight: [0.6, 0.55, 0.42], amount: 0.3 },
      saturation: { k: 1.6, vibrance: 0.6 },
      lift: { lift: 0.03, gain: 0.97 },
      tiltShift: { center: 0.58, sharp: 0.2, ramp: 0.28, sigma: 0.008 },
    },
    fogDensityScale: 0.15,
    fogTint: [1, 1, 1],
    sky: { zenith: [0.36, 0.66, 1.0], horizon: [0.84, 0.94, 1.0], zenithBrightness: 1.1, horizonBrightness: 1.8 },
  },
  // アニメ青空。空そのものを青いグラデーションに塗り替え、霧はその地平の色へ溶かす。
  // 霧は試作の3割では遠くまでくっきりしすぎたので、少し手前で霞ませる（2026-11-11 作者）。
  // 濃さを上げるだけでは霞に見えなかった：霧の色の地平が暗く、グレーディングが淡い色の彩度を
  // 上げ明るい所に暖色を乗せるので、遠くは青く沈むか黄土色に戻った。地平を天頂の 1.8 倍に
  // 明るくし、濃さは「なし」と同じにして、通りの奥が淡い水色に溶けるようにした。
  // 影が紺に沈みすぎたので、影の青を弱めて光のにじみを強めた（同日）。
  anime: {
    label: { ja: "アニメ", en: "Anime" },
    grade: {
      levels: { black: 0.1, white: 0.94, mix: 1 },
      sCurve: 0.3,
      shadowLift: 1,
      split: { shadow: [0.42, 0.46, 0.66], highlight: [0.6, 0.56, 0.44], amount: 0.35 },
      saturation: { k: 1.45, vibrance: 0.6 },
      interiorSaturation: { k: 1.0, vibrance: 0 },
      bloom: { threshold: 0.68, strength: 0.5, sigma: 0.035 },
    },
    fogDensityScale: 1,
    fogTint: [1, 1, 1],
    sky: { zenith: [0.3, 0.62, 1.0], horizon: [0.78, 0.92, 1.0], zenithBrightness: 1, horizonBrightness: 1.8 },
  },
  // ティール＆オレンジ（映画風）。霧はわずかに暖かく、今の5割。
  cinema: {
    label: { ja: "シネマ", en: "Cinema" },
    grade: {
      levels: { black: 0.06, white: 0.97, mix: 0.75 },
      sCurve: 0.45,
      shadowLift: 1,
      split: { shadow: [0.3, 0.55, 0.6], highlight: [0.72, 0.55, 0.36], amount: 0.8 },
      saturation: { k: 1.2, vibrance: 0.3 },
      vignette: 0.22,
    },
    fogDensityScale: 0.5,
    fogTint: [1.0, 0.97, 0.92],
    sky: null,
  },
};

export const isColorLookId = (value: unknown): value is ColorLookId => typeof value === "string" && (COLOR_LOOK_IDS as readonly string[]).includes(value);

// 今のルック。描く側（霧・空・後処理）は毎 frame これを読み、空の写しの描き直しは購読で受ける。
let current: ColorLookId = DEFAULT_COLOR_LOOK;
const listeners = new Set<(id: ColorLookId) => void>();

export const currentColorLook = () => current;
export const currentLook = () => LOOKS[current];

/** 今と同じ色を選んだときも知らせる。ガイドが、押された色として数える（Practice.tsx）。 */
export function setColorLook(id: ColorLookId) {
  current = id;
  listeners.forEach((listener) => listener(id));
}

export function onColorLookChange(listener: (id: ColorLookId) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** sRGB（0〜1）を線形へ。空の色を塗るときに使う（空は線形 HDR で描かれる）。 */
export const srgbToLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);

/** 表示の色（sRGB、0〜1）の明るさ。後処理の luma（Rec. 709）と同じ重み。 */
const luma = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** 影の戻しが効かなくなる輝度（整える前の表示の色、0〜1）。日なたの車道（約 0.42）より下。 */
export const SHADOW_LIFT_END = 0.38;
/** この輝度より暗い所は、まるごと整える前の色へ戻す。 */
export const SHADOW_LIFT_FULL = 0.12;

/**
 * 1つの色に、ルックの整え方の色の部分（レベル → ガンマ → S字 → ホワイトバランス → スプリットトーン →
 * 影の戻し → 彩度 → 黒浮かせ）を掛ける。nodePostProcessing.ts の gradeDisplay の tone と同じ式。にじみ・ぼけ・
 * 周辺減光・粒子は1色では決まらないので掛けない。視点の一覧の色の札に、押した結果の色を出すのに使う。
 */
export function gradeColor(color: Rgb, grade: ColorGrade | null): Rgb {
  if (!grade) return color;
  let c = [...color] as [number, number, number];
  const { black, white, mix } = grade.levels;
  c = c.map((v) => v + (clamp01((v - black) / (white - black)) - v) * mix) as typeof c;
  if (grade.gamma) c = c.map((v) => v ** grade.gamma!) as typeof c;
  c = c.map((v) => clamp01((v - 0.5) * ((1 - Math.abs(v * 2 - 1)) * grade.sCurve + 1) + 0.5)) as typeof c;
  if (grade.whiteBalance) c = c.map((v, i) => v * grade.whiteBalance![i]) as typeof c;
  {
    const l = luma(c);
    const { shadow, highlight, amount } = grade.split;
    c = c.map((v, i) => clamp01(v + ((1 - l) * (1 - l) * (shadow[i] - 0.5) + l * l * (highlight[i] - 0.5)) * amount)) as typeof c;
  }
  if (grade.shadowLift) {
    const t = clamp01((luma(color) - SHADOW_LIFT_FULL) / (SHADOW_LIFT_END - SHADOW_LIFT_FULL));
    const back = grade.shadowLift * (1 - t * t * (3 - 2 * t));
    c = c.map((v, i) => v + (color[i] - v) * back) as typeof c;
  }
  {
    const l = luma(c);
    const chroma = Math.max(...c) - Math.min(...c);
    const gain = (1 - chroma) * grade.saturation.vibrance + grade.saturation.k;
    c = c.map((v) => clamp01(l + (v - l) * gain)) as typeof c;
  }
  if (grade.lift) c = c.map((v) => v * grade.lift!.gain + grade.lift!.lift) as typeof c;
  return c;
}

/**
 * 色の札の基準の2色（sRGB）。空は霞んだ昼の空、地面はアスファルトと敷石の灰色（2026-11-12 の模型と同じ値）。
 * 空を塗り替えるルック（ジオラマ・アニメ）は、その天頂と地平のあいだの色を空にする。
 */
export const SWATCH_SKY: Rgb = [0x8f / 255, 0xa3 / 255, 0xad / 255];
export const SWATCH_GROUND: Rgb = [0x77 / 255, 0x80 / 255, 0x7a / 255];

/** そのルックの色の札の2色（上が空、下が地面）。 */
export function lookSwatch(id: ColorLookId): { sky: Rgb; ground: Rgb } {
  const look = LOOKS[id];
  const sky = look.sky ? look.sky.zenith.map((v, i) => (v + look.sky!.horizon[i]) / 2) as unknown as Rgb : SWATCH_SKY;
  return { sky: gradeColor(sky, look.grade), ground: gradeColor(SWATCH_GROUND, look.grade) };
}
