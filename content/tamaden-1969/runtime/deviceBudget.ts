// 画質の4つの段（軽さ優先・標準・高画質・最高画質）と、それで決まるメモリの予算。
//
// 試し（2026-11-11、作者）。iPad の Safari で、2025年版の渋谷を寄り引きしているうちに絵が
// 止まった。ページの処理が iPad の上限に当たっているとみている。端末を自動で見分けると、
// iPad の Safari は Mac を名乗り、指の数で見分けるとタッチの Mac を取り違える。そこで
// 読み込みの画面で人に選んでもらう。選ぶのは「軽さ優先・標準・高画質・最高画質」の4つのボタンで、
// スマホには「最高画質」のほかの3つを出す（2026-12-28 作者）。始めの段は画面の大きさで決め、前に選んだ物があればそれ
// （2026-12-18 作者：読み込みの間に替えてもらうのは難しい。名前も指も見ず、大きさだけで決める）。
//
// 段で変えるのは、描く画素の数の上限と、下の2段の描く回数（30 回/秒）と、「最高画質」のほかの段で写真つきで読む棟の
// 奥行き（2026-12-27）。「軽さ優先」だけは、影と、写真と、電車の形も粗くし（2026-12-27 作者「落ちたら全てが
// 終わり」）、AO も切る（2027-01-01 作者）。スマホはこの段から始め、もっときれいに見たい人は「標準」を選ぶ（2026-12-28 作者）。
// bloom・MSAA・材質はどれも同じ（MSAA を切ると、透けるはずの棟と高架が不透明になって画面をふさぐ）。描く回数は、スマホが Android も iPhone も約3分で熱で落ちたための試し
// （2026-11-14、作者）。画素を約50万に減らしても落ちたので、1枚ごとに決まってかかる仕事
// （影マップ3段・AO・bloom）を回数で減らす。選べるのは読み込みの間だけで、
// 描き始める（描画ループが動き出す）ときに固める。走っている間に描画先を作り直すと、
// 古い描画先を指したままの材質が残って絵が止まる（11-07 の真っ黒、11-10 の影マップ）。

import { canUnpackMesh } from "./packedMesh.ts";

/** 段の名前。`light` 軽さ優先、`phone` 標準、`tablet` 高画質、`pc` 最高画質。`light` のほかは、向いている端末の名前。 */
export type DeviceKind = "light" | "phone" | "tablet" | "pc";

/** 4つの段（軽さ優先・標準・高画質・最高画質）の並び。左から、描く画素の少ない順。画面に出すのは deviceKindStepsForScreen。 */
export const DEVICE_KIND_STEPS: readonly DeviceKind[] = ["light", "phone", "tablet", "pc"];
/** 画面の大きさが分からないとき（server が描くとき）の段（高画質）。 */
export const DEFAULT_DEVICE_KIND: DeviceKind = "tablet";

/** 短い辺がこれより小さい画面はスマホ（CSS の px）。大きいスマホで約 480、小さいタブレットで約 600。 */
export const PHONE_SHORT_SIDE_MAX_PX = 600;
/**
 * 何も選んでいないときの段を、画面（窓ではなく端末の画面）の大きさだけで決める。スマホは「軽さ優先」、
 * それより大きい画面はどれも「高画質」（2026-12-28 作者）。スマホは機種の性能を見分けられず、落ちると乗れなくなるので、軽い方から始める。最新世代の無印の
 * iPhone でも「軽さ優先」でぎりぎりだったので、スマホの始めの段をこれより重くしない（2026-12-28 作者）。「最高画質」は性能の高い PC に向けた段で、
 * 画面の大きさでは性能が分からないので、始めには選ばず、人が選ぶ。
 */
export function deviceKindForScreen(width_px: number, height_px: number): DeviceKind {
  return isPhoneScreen(width_px, height_px) ? "light" : "tablet";
}

/**
 * 読み込みの画面に出す段。スマホには「最高画質」を出さず、3つにする。それより大きい画面は4つ（2026-12-28 作者）。
 * タッチの有無では分けない。タッチの無い高性能の PC などを取り違える（同）。
 */
export function deviceKindStepsForScreen(width_px: number, height_px: number): readonly DeviceKind[] {
  return isPhoneScreen(width_px, height_px) ? DEVICE_KIND_STEPS.slice(0, -1) : DEVICE_KIND_STEPS;
}

function isPhoneScreen(width_px: number, height_px: number) {
  const shortSide = Math.min(width_px, height_px);
  return shortSide > 0 && shortSide < PHONE_SHORT_SIDE_MAX_PX;
}

/**
 * どの端末でも、描く画素比はこれを超えない。2では画素が1.8倍になり、MSAA 4倍の上では見分けがつかないまま
 * 1 frameに約17 ms足していた（2026-10-26計測）。
 */
export const MAX_PIXEL_RATIO = 1.5;

/**
 * 種類ごとの、描く画素の数の上限。iPad 11インチ（1194×834）で約 1.25 倍、iPhone（393×852）では、
 * 「標準」で約 1.22 倍、「軽さ優先」で約 1.02 倍になる大きさ。iPad では、1.25 倍で描画先が約 71 MB 減った（2025年版の渋谷）。
 */
export const PIXEL_BUDGET: Readonly<Record<DeviceKind, number>> = {
  pc: Infinity,
  tablet: 1_600_000,
  phone: 500_000,
  light: 350_000,
};

/** 描く画素比。画面の画素比と上限 1.5 の小さい方を、種類の画素の数の上限に収める。 */
export function pixelRatioFor(kind: DeviceKind, devicePixelRatio: number, cssWidth: number, cssHeight: number) {
  const ratio = Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
  const cssPixels = Math.max(1, cssWidth) * Math.max(1, cssHeight);
  const budget = PIXEL_BUDGET[kind];
  return Math.min(ratio, Math.sqrt(budget / cssPixels));
}

/** 種類ごとの、1秒に描く回数の上限（frameCap.ts）。 */
export const MAX_FRAMES_PER_S_BY_KIND: Readonly<Record<DeviceKind, number>> = {
  pc: 60,
  tablet: 60,
  phone: 30,
  light: 30,
};

const FULL_SHADOW_MAP_SIZES = [4096, 2048, 2048] as const;
/** 影の段ごとの影マップの大きさ（手前・中・遠く）。手前は、段に分けないときの1枚にも使う。
 * 「軽さ優先」は、どの段も半分にする。引き換えに、電車のおでこに細かい網目（面が拾う自分の影）と、透ける高架の下の
 * 地面に点々が出る（2026-12-27。手前の段を 3072 にしても点々が薄く残る）。 */
export const SHADOW_MAP_SIZES: Readonly<Record<DeviceKind, readonly number[]>> = {
  pc: FULL_SHADOW_MAP_SIZES,
  tablet: FULL_SHADOW_MAP_SIZES,
  phone: FULL_SHADOW_MAP_SIZES,
  light: [2048, 1024, 1024],
};

/**
 * 隅の陰（GTAO）を描くか。「軽さ優先」は切る（2027-01-01 作者が前後の絵で選んだ）。法線の描き先も要らなくなる。
 * 引き換えに、運転台の窓枠の下と床の隅の陰が消える。外からの絵はほぼ変わらない。
 */
export const DRAWS_CORNER_SHADE: Readonly<Record<DeviceKind, boolean>> = { pc: true, tablet: true, phone: true, light: false };

/**
 * 頂点の位置（街と電車）と街の面の向きを、粗い目盛りで持つか（coarsePositions.ts）。元のデータは1つで、描く直前に丸める。
 * 丸めのずれは街で 2 mm まで。「軽さ優先」の画（縦 870 画素ほど）では4 m 先で半画素だが、縦 2160 画素の画面では9 m 先まで
 * 半画素を超える。重なった面の前後が入れ替わって、細いすき間になることもある（2025年版の高架の壁、作者 2027-01-02 可）。
 */
export const COARSE_VERTICES: Readonly<Record<DeviceKind, boolean>> = { pc: false, tablet: false, phone: false, light: true };

/** 強くぼかす光の、ぼかす前の絵の大きさ（画面に対する割合）。 */
export const BLUR_SOURCE_SCALES: Readonly<Record<DeviceKind, number>> = { pc: 1, tablet: 1, phone: 1, light: 0.5 };

/** 写真のいちばん細かい段を、何段まで捨てるか。1段で一辺が半分になる（compressedTextures.ts）。 */
export const DROPPED_PHOTO_LEVELS: Readonly<Record<DeviceKind, number>> = { pc: 0, tablet: 0, phone: 0, light: 2 };

interface TrainAsset {
  /** 組んで間引いた電車のファイル（trainAsset.ts、scripts/bake-train.mjs が書き出す）。 */
  path: string;
  /** 間引いてよい誤差 [m]。meshoptimizer が見積もる誤差（2乗の平均の根）の上限で、1点ごとの離れの上限ではない。 */
  toleranceM: number;
}
/** 運転台の机（目から約 0.6 m）で1画素に届かない細かさ。運転士の手元は、どの電車もこの細かさ（trainSlim.ts）。 */
export const CAB_TOLERANCE_M = 0.0005;
const FULL_TRAIN: TrainAsset = { path: "vehicle/deha200.tree", toleranceM: CAB_TOLERANCE_M };
/** 「軽さ優先」の電車。頂点が約3分の2になる。 */
const LIGHT_TRAIN: TrainAsset = { path: "vehicle/deha200-light.tree", toleranceM: 0.004 };
/** 読み込みの、電車の段（createScene.ts）で選ばれている物を読む。そのあとに段を替えると、電車だけは次に開いたときから替わる。 */
export const TRAIN_ASSETS: Readonly<Record<DeviceKind, TrainAsset>> = { pc: FULL_TRAIN, tablet: FULL_TRAIN, phone: FULL_TRAIN, light: LIGHT_TRAIN };

/** 「最高画質」のほかの段で、1棟ずつの写真つきを読むのは、いちばん近い壁が軌道からここまでの棟 [m]。 */
const LANDMARK_DEPTH_M = 50;
/** それより奥でも、奥行き（底面の重心まで）に対してこれより高い棟は読む（手前の棟の上に大きく見える塔）。 */
const LANDMARK_RISE = 0.8;

/**
 * 2025年版の棟を、1棟ずつの写真つき（landmarks2025.ts）で読むか。読まない棟は消えず、もう載っている遠景用の形と
 * 写真（landmarksFar2025.ts、写真の一辺が約4分の1）が立ったままになる。遠景用を読めないブラウザ（packedMesh.ts）では、
 * 代わりに立つ物が無いので全部読む。
 *
 * 奥行きは壁まで。大きな棟は、重心が遠くても壁が軌道のそばに来る。遠景用には内側の殻も膜も無いので、カメラが中へ
 * 入れる棟を任せると、壁が急に消えて見える。追尾のカメラは電車から 23 m で、2倍まで引いても約 46 m。
 */
export function readsLandmarkAlone(
  kind: DeviceKind, { lateralM = 0, wallM = lateralM, heightM, portal }: { lateralM?: number; wallM?: number; heightM?: number | null; portal?: boolean },
) {
  return kind === "pc" || !canUnpackMesh() || Boolean(portal) || wallM <= LANDMARK_DEPTH_M || (heightM ?? 0) >= lateralM * LANDMARK_RISE;
}

const STORAGE_KEY = "tamaden1969.qualityStep";
/** 段が3つだった版（2026-12-28 まで）で選んだ物。`phone` は、いちばん軽い段の名前だった。 */
const THREE_STEP_KEY = "tamaden1969.deviceKind";

const readSaved = (): DeviceKind | null => {
  try {
    const before = window.localStorage.getItem(THREE_STEP_KEY);
    const saved = window.localStorage.getItem(STORAGE_KEY) ?? (before === "phone" ? "light" : before);
    return DEVICE_KIND_STEPS.some((kind) => kind === saved) ? (saved as DeviceKind) : null;
  } catch {
    return null;
  }
};

/**
 * 重い段へ替えた、という印。タブを閉じるまで残る置き場（sessionStorage）に書く。替えた段は次に開くときの既定にも
 * なるので、その段で落ちる端末は、開くたびに落ちることになる。だから、替えたあと見えている間に落ちて開き直されたら、
 * 替える前の段へ戻す。軽い段へ替えたときは印を付けない。
 *
 * `opened` は「この段で開いて、いま見えている」。隠れたとき・普通に閉じたとき・リセットでは下ろし、見えたら立てる
 * （useSessionResume.ts）。立ったまま次に開かれたら、落ちたということ。隠れている間に iOS がページを捨てるのは
 * 落ちたのではないので、段を戻さない。普通に閉じても印は消さない（リセットのあとに落ちても戻せるように）。
 */
export const QUALITY_TRIAL_KEY = "tamaden1969.qualityTrial";
type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type QualityTrial = { from: DeviceKind; to: DeviceKind; opened: boolean };
const isKind = (value: unknown): value is DeviceKind => DEVICE_KIND_STEPS.some((kind) => kind === value);
const readTrial = (session: KeyValueStore): QualityTrial | null => {
  try {
    const value = JSON.parse(session.getItem(QUALITY_TRIAL_KEY) ?? "null") as QualityTrial | null;
    return value && isKind(value.from) && isKind(value.to) ? value : null;
  } catch {
    return null;
  }
};

/** 次に開くときの段を書く。いまより重い段なら、試しの印を付ける。このあと呼ぶ側が読み直す。 */
export function chooseQualityForReload(session: KeyValueStore, local: KeyValueStore, from: DeviceKind, to: DeviceKind): void {
  try {
    local.setItem(STORAGE_KEY, to);
    if (DEVICE_KIND_STEPS.indexOf(to) > DEVICE_KIND_STEPS.indexOf(from)) session.setItem(QUALITY_TRIAL_KEY, JSON.stringify({ from, to, opened: false }));
    else session.removeItem(QUALITY_TRIAL_KEY);
  } catch { /* 覚えられなければ、読み直しても前の段のまま */ }
}

/**
 * 開いたときに1度呼ぶ。試しの段で開くのが初めてなら、印に「開いた」と書くだけ。印が「開いた」のまま残っていたら、
 * 閉じずに落ちたということなので、替える前の段を既定に戻して、その段を返す。
 */
export function settleQualityTrialOnOpen(session: KeyValueStore, local: KeyValueStore): DeviceKind | null {
  const trial = readTrial(session);
  if (!trial) return null;
  try {
    if (!trial.opened) {
      session.setItem(QUALITY_TRIAL_KEY, JSON.stringify({ ...trial, opened: true }));
      return null;
    }
    session.removeItem(QUALITY_TRIAL_KEY);
    local.setItem(STORAGE_KEY, trial.from);
    return trial.from;
  } catch {
    return null;
  }
}

/** 試しの段のページが、見えている（true）か、隠れた・閉じた（false）か。印が無ければ何もしない。 */
export function noteQualityTrial(session: KeyValueStore, opened: boolean): void {
  const trial = readTrial(session);
  if (!trial || trial.opened === opened) return;
  try { session.setItem(QUALITY_TRIAL_KEY, JSON.stringify({ ...trial, opened })); } catch { /* 同上 */ }
}

/** 落ちたら戻る先。開いたときの段か、前の試しの途中なら、その前の段。開いたとき（settleQualityTrialOnOpen のあと）に1度だけ決める。 */
export const qualityToReturnTo = (session: KeyValueStore, openedWith: DeviceKind): DeviceKind => readTrial(session)?.from ?? openedWith;

/**
 * 読み込みの画面で段を選んだ。読み直さずにこのまま使うので、印は始めから「開いた」。戻る先は開いたときに決めた物を
 * 渡す。印から読むと、軽い段を1度選んだときに印ごと消えて、重い段へ選び直しても守られない。
 */
export function chooseQualityWhileLoading(session: KeyValueStore, local: KeyValueStore, returnTo: DeviceKind, to: DeviceKind): void {
  chooseQualityForReload(session, local, returnTo, to);
  noteQualityTrial(session, true);
}

/** 段と試しの印を、いまの値で控える。返した関数を呼ぶと、その値へ戻る（開き直せなかったとき）。 */
export function holdQuality(session: KeyValueStore, local: KeyValueStore): () => void {
  const hold = (store: KeyValueStore, key: string) => {
    const value = store.getItem(key);
    return () => { if (value === null) store.removeItem(key); else store.setItem(key, value); };
  };
  const trial = hold(session, QUALITY_TRIAL_KEY), step = hold(local, STORAGE_KEY);
  return () => { trial(); step(); };
}

/** 固まるのを待っている仕事。 */
const waiting: ((kind: DeviceKind) => void)[] = [];

type State = { kind: DeviceKind; locked: boolean; /** ボタンに出す段。 */ steps: readonly DeviceKind[] };
let state: State | null = null;
/** 落ちたら戻る先。 */
let returnTo: DeviceKind = DEFAULT_DEVICE_KIND;
const listeners = new Set<() => void>();
const initial = (): State => {
  if (typeof window === "undefined") return SERVER_DEVICE_KIND_STATE;
  const { width = 0, height = 0 } = window.screen ?? {};
  const steps = deviceKindStepsForScreen(width, height);
  try { settleQualityTrialOnOpen(window.sessionStorage, window.localStorage); } catch { /* 置き場が使えない */ }
  const saved = readSaved();
  // 前に選んだ段がこの画面に出ないときは、出る中でいちばん上の段にする（スマホで「最高画質」を選んでいた人）。
  const kind = saved === null ? deviceKindForScreen(width, height) : steps.includes(saved) ? saved : steps[steps.length - 1];
  returnTo = kind;
  try { returnTo = qualityToReturnTo(window.sessionStorage, kind); } catch { /* 置き場が使えない */ }
  return { kind, locked: false, steps };
};
const current = (): State => (state ??= initial());
const publish = (next: State) => {
  state = next;
  listeners.forEach((listener) => listener());
};

export const deviceKindStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get: current,
  /** 読み込みの間だけ替えられる。前に選んだ物は、次に開いたときの既定にする。 */
  choose(kind: DeviceKind) {
    if (current().locked) return false;
    try { chooseQualityWhileLoading(window.sessionStorage, window.localStorage, returnTo, kind); } catch { /* 覚えられなくても今回は効く */ }
    publish({ ...current(), kind });
    return true;
  },
  /** 固まったあとに替える。次に開くときの段として書くだけで、いまの絵は変わらない。呼ぶ側が読み直す。返した関数で取り消せる。 */
  chooseForReload(kind: DeviceKind): () => void {
    try {
      const putBack = holdQuality(window.sessionStorage, window.localStorage);
      chooseQualityForReload(window.sessionStorage, window.localStorage, current().kind, kind);
      return () => { try { putBack(); } catch { /* 同上 */ } };
    } catch {
      return () => {}; // 置き場が使えない
    }
  },
  /** 描き始めるときに固める。以後は替わらない。 */
  lock() {
    const { kind, locked } = current();
    if (!locked) publish({ ...current(), locked: true });
    waiting.splice(0).forEach((work) => work(kind));
    return kind;
  },
  /** 固まってから1度だけ行う仕事。もう固まっていれば、その場で行う。 */
  whenLocked(work: (kind: DeviceKind) => void) {
    const { kind, locked } = current();
    if (locked) work(kind);
    else waiting.push(work);
  },
};

export const SERVER_DEVICE_KIND_STATE: State = { kind: DEFAULT_DEVICE_KIND, locked: false, steps: DEVICE_KIND_STEPS };
