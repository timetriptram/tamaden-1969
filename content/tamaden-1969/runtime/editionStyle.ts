// 年代の切り替えの見せ方。どれも、押したその場で街を新しい年代に替え、そのあと 0.8 秒ほどの余韻で
// 見せる。街を隠さないので、見えない間が無い。違うのは余韻の色だけで、形・位置・根拠は変えない。
//
// 既定は「くぐる」（2026-12-26 作者「デフォルト C。A と D も捨てがたいから、どこかで切り替えられるように」）。
// 描き方は editionSweep.ts。この file は three を読まない（画面も読むので、名前と切り替えだけを持つ）。

export type EditionStyleId = "gate" | "drawing" | "ring";

export const EDITION_STYLE_IDS: readonly EditionStyleId[] = ["gate", "drawing", "ring"];

export const DEFAULT_EDITION_STYLE: EditionStyleId = "gate";

export const EDITION_STYLES: Readonly<Record<EditionStyleId, {
  /** 絵の下の名前。 */
  label: Readonly<Record<"ja" | "en", string>>;
  /** 読み上げと title に出す説明。 */
  hint: Readonly<Record<"ja" | "en", string>>;
  /** 余韻の長さ（秒）。 */
  seconds: number;
}>> = {
  gate: {
    label: { ja: "くぐる", en: "Gate" },
    hint: { ja: "線路の先から来る境目をくぐる", en: "Pass through a gate from up the line" },
    seconds: 0.8,
  },
  drawing: {
    label: { ja: "図面", en: "Drawing" },
    hint: { ja: "図面から実物になる", en: "A drawing turns into the real street" },
    seconds: 0.8,
  },
  ring: {
    label: { ja: "サークル", en: "Circle" },
    hint: { ja: "電車から輪が広がって色が戻る", en: "A circle of colour spreads from the tram" },
    seconds: 0.8,
  },
};

/** 開いた直後の画（openingFilm.ts）で電車が現れるとき：電車だけに掛け、しばらく図面のまま見せてから、前の端から実物になる。 */
export const TRAM_DRAWING = { style: "drawing", delayS: 1.7, seconds: 1.9, onlyTrain: true } as const;

const STORAGE_KEY = "tamaden.editionStyle";

export const isEditionStyleId = (value: unknown): value is EditionStyleId => (
  typeof value === "string" && (EDITION_STYLE_IDS as readonly string[]).includes(value)
);

let current: EditionStyleId = DEFAULT_EDITION_STYLE;
const listeners = new Set<() => void>();

export const currentEditionStyle = () => current;

/** 選ぶ。この端末に覚えておく（覚えられない環境では、今回だけ効く）。 */
export function setEditionStyle(id: EditionStyleId) {
  try { window.localStorage.setItem(STORAGE_KEY, id); } catch { /* 覚えられない環境 */ }
  if (id === current) return;
  current = id;
  listeners.forEach((listener) => listener());
}

/** 前に選んだ物へ戻す。画面を組んだあとに1度呼ぶ。 */
export function restoreEditionStyle() {
  let saved: string | null = null;
  try { saved = window.localStorage.getItem(STORAGE_KEY); } catch { /* 覚えられない環境 */ }
  if (isEditionStyleId(saved) && saved !== current) {
    current = saved;
    listeners.forEach((listener) => listener());
  }
}

export function onEditionStyleChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
