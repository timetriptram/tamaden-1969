// 開いた直後に、選ぶ札（StartGuide.tsx）の前に流れる画（2026-12-27 作者「先に街を出してあとから電車をかく、それでエモーショナルな
// きどうにしたい」）。2025年の渋谷 → 玉電ビル → 線路と駅 → デハ200形。用意が済んだら、そのまま乗る人の画面へ溶けて移る（2026-12-28
// 作者「この流れは良い。ロードが終わったら自動で電車の画面に行かせてほしい。年代切り替えは本編でやれば良い」。前は引いて1969年と
// 2025年を1度ずつ見せていた）。ガイド付きでもガイドなしでも同じ物が流れ、下の帯かキーで飛ばせる。
//
// 大きく引いた所から渋谷を回り込み、9秒ほどで線画のデハ200形に着く（2026-12-28 作者「はやめにくるっとまわして玉電線画のカッコイイ
// シーンにすぐにいきたい」「渋谷にかつて、はもっとひきからはじまってほしい」）。前は、電車が出るまで Mac で16秒、スマホ相当で28秒かかり、
// そのうち13秒は写した1枚のまま止まっていた。
//
// 読み込みの幕は、2025年の街と、線路・電車のシェーダが揃った所で開ける。1969年版の用意（層を作り、1度描く）は、デハ200形が実物に
// なったあとにまとめて frameLoop.ts が進める。進めているあいだは画がつかえるので、描き終えた画を写して重ね、ブラウザの合成の側で動かす
// （filmProps.ts）。長く掛かる端末では、電車と線路の絵を何枚か、溶かして替えながら待つ。
//
// カメラは止めない（2026-12-27 作者「視点はたえずうごかしてもよい 止まると飽きる」）。場面ごとに緩めて止めず、通る所を1本の曲線で
// つなぐ。線画の効果は街全体には掛けず、玉電ビルと玉電（線路・駅・電車）が現れる所だけに使う（同日作者）。
//
// 構図は、横長（PC）と縦（スマホ）で別に持ち、あいだの形はその中ほどに据える（同日作者「スマホの場合はもっとひいてもいい」
// 「横の PC 両方で見て」）。電車が出る所は、アプリの絵（public/icon-512.png）と同じ、線路の西から玉電ビルを見返す向き。
import { smootherstep } from "./cameraSwing.ts";
import { TRAM_DRAWING } from "./editionStyle.ts";

type Vec3 = readonly [x: number, y: number, z: number];
/** 作品の座標でのカメラ。`focalMm` は35 mm 判換算（縦 24 mm）。 */
export interface FilmPose { eye: Vec3; look: Vec3; focalMm: number }
export type FilmBeatId = "today" | "building" | "approach" | "tram" | "home";
export interface FilmBeat {
  id: FilmBeatId;
  /** 長さ [s]。`waits` なら、用意が済むまで延びる。 */
  s: number;
  waits?: true;
  /** 頭で、前の場面の終わりの1枚から溶けて替わる [s]。電車が現れる所と、乗る人の視点へ移る所。 */
  dissolveS?: number;
}

export const FILM: readonly FilmBeat[] = [
  { id: "today", s: 2.6 },
  { id: "building", s: 3.4 },
  { id: "approach", s: 3.4 },
  { id: "tram", s: 4.8, waits: true, dissolveS: 0.5 },
  { id: "home", s: 0.8, dissolveS: 0.8 },
];
const startOf = (id: FilmBeatId, share = 0) => {
  const index = FILM.findIndex((beat) => beat.id === id);
  return FILM.slice(0, index).reduce((sum, beat) => sum + beat.s, 0) + FILM[index].s * share;
};

type Key = { at: number; wide: FilmPose; tall: FilmPose };
const pose = (eye: Vec3, look: Vec3, focalMm: number): FilmPose => ({ eye, look, focalMm });
/** 通る所。駅の北東の空から、線路と交差点の上を反時計回りに回り込み、西の線路へ降りる（2025年の建物の中を通らない）。 */
const PATH: readonly Key[] = [
  { at: 0, wide: pose([235, 158, -190], [30, 18, -15], 21), tall: pose([235, 158, -190], [38, 12, -15], 19) },
  { at: startOf("today", 0.6), wide: pose([165, 122, -172], [33, 23, -11], 20.5), tall: pose([165, 122, -172], [40, 18, -12], 19) },
  { at: startOf("building"), wide: pose([112, 96, -147], [35, 26, -8], 19.7), tall: pose([112, 96, -147], [42, 24, -8.5], 18.2) },
  { at: startOf("building", 0.55), wide: pose([52, 70, -102], [37, 29, -3], 19), tall: pose([52, 70, -102], [44, 28, -4], 17.5) },
  { at: startOf("approach"), wide: pose([20, 56, -58], [39, 27, 0], 19), tall: pose([18, 57, -58], [42, 27, -1], 18.5) },
  { at: startOf("approach", 0.55), wide: pose([8, 44, -25], [41, 24, 2], 20.5), tall: pose([5, 45, -26], [42, 24, 1.5], 20.5) },
  { at: startOf("tram"), wide: pose([6, 27, -6], [42, 23, 3], 22), tall: pose([2, 28, -6], [42, 22.5, 2.6], 22) },
  { at: startOf("tram", 0.6), wide: pose([19, 20.8, -2.4], [43, 23.4, 3.3], 22), tall: pose([15.5, 20.9, -2.6], [43, 23.4, 2.8], 20.5) },
  { at: startOf("home"), wide: pose([25, 22.4, -1.2], [43, 23.4, 3.4], 22), tall: pose([20.5, 22.6, -1.5], [43, 23.4, 2.8], 20) },
];

/** 画面の形がこの範囲のあいだは、縦と横の構図のあいだに据える（スマホの縦 0.46、iPad の縦 0.75・横 1.33、PC 1.6）。 */
const TALL_ASPECT = 0.5;
const WIDE_ASPECT = 1.5;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const flat = ({ eye, look, focalMm }: FilmPose) => [...eye, ...look, focalMm];
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * 通る所をつなぐ曲線（単調な3次。Fritsch–Carlson）。行き過ぎて建物に入らず、通る所でも速さが切れない。全部の値が同時に
 * 止まる所は無いので、カメラは最後まで動き続ける。
 */
function along(values: readonly number[], at: number): number {
  const last = PATH.length - 1;
  const x = Math.min(PATH[last].at, Math.max(0, at));
  let i = 0;
  while (i < last - 1 && x > PATH[i + 1].at) i += 1;
  const slope = (k: number) => (values[k + 1] - values[k]) / (PATH[k + 1].at - PATH[k].at);
  const tangent = (k: number) => {
    if (k === 0) return slope(0);
    if (k === last) return slope(last - 1);
    const a = slope(k - 1);
    const b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = PATH[i + 1].at - PATH[i].at;
  const t = (x - PATH[i].at) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * values[i] + (t3 - 2 * t2 + t) * h * tangent(i) + (3 * t2 - 2 * t3) * values[i + 1] + (t3 - t2) * h * tangent(i + 1);
}

/** 画の頭から `at` 秒の所のカメラ。 */
export function filmPoseAt(at: number, aspect: number): FilmPose {
  const wideness = clamp01((aspect - TALL_ASPECT) / (WIDE_ASPECT - TALL_ASPECT));
  const keys = PATH.map(({ wide, tall }) => { const w = flat(wide); return flat(tall).map((value, i) => mix(value, w[i], wideness)); });
  const [ex, ey, ez, lx, ly, lz, focalMm] = keys[0].map((_, i) => along(keys.map((key) => key[i]), at));
  return { eye: [ex, ey, ez], look: [lx, ly, lz], focalMm };
}

/** 玉電ビルの見せ方。線の描けた割合と濃さ、膜の濃さ、実体の建った割合（どれも 0〜1）。 */
export interface BuildingLook { lines: number; ink: number; veil: number; solid: number }
const NO_BUILDING: BuildingLook = { lines: 0, ink: 0, veil: 0, solid: 0 };
const VEILED: BuildingLook = { lines: 1, ink: 1, veil: 1, solid: 0 };

/** 描画ループ（frameLoop.ts・cameraRig.ts）が毎コマ読む。 */
export interface FilmFrame extends FilmPose {
  /** このカメラの効き。1 で画のカメラ、0 で乗る人の視点。 */
  weight: number;
  /** 出しておく物。玉電ビル、線路と駅の描けた割合（0〜1）、電車。 */
  building: BuildingLook;
  track: number;
  tram: boolean;
  /** 写した1枚の裏で描く所。手のずれ（filmLook.ts）を重ねない。 */
  behind?: true;
}

/** 玉電ビルが、線で描かれてから建ち切るまで [s]。 */
const BUILDING_DRAWN_S = 1.9;
/** 線が先に走り、壁が下から追いかけて建つ。建ち切ったら線を消す。 */
const buildUp = (s: number): BuildingLook => ({
  lines: clamp01(s / 1.1), ink: 1 - clamp01((s - 1.5) / 0.4), veil: 0, solid: smootherstep((s - 0.35) / (BUILDING_DRAWN_S - 0.35)),
});
/** 線路へ寄るあいだに、壁が上から解けて、いつもの膜に戻る。中のホームと線路が見える。 */
const openUp = (share: number): BuildingLook => ({
  lines: 1, ink: clamp01(share / 0.12), veil: clamp01((share - 0.1) / 0.4), solid: 1 - smootherstep((share - 0.08) / 0.5),
});
const at = (id: FilmBeatId) => FILM.findIndex((beat) => beat.id === id);

/** 出だしは、幕が薄れるあいだ静かに動き出す。着く速さは次の場面と同じ。 */
const easeOff = (t: number) => 0.5 * (t ** 3 - 2 * t ** 2 + t) + (3 * t ** 2 - 2 * t ** 3) + (t ** 3 - t ** 2);
/** `index` 番目の場面の `elapsedS` 秒の所。 */
export function filmFrameAt(index: number, elapsedS: number, aspect: number): FilmFrame {
  const beat = FILM[index];
  const share = Math.min(1, elapsedS / beat.s);
  return {
    ...filmPoseAt(startOf(beat.id, index === 0 ? easeOff(share) : share), aspect),
    weight: beat.id === "home" ? 0 : 1,
    building: index < at("building") ? NO_BUILDING : index === at("building") ? buildUp(elapsedS) : index === at("approach") ? openUp(elapsedS / beat.s) : VEILED,
    track: index < at("approach") ? 0 : index > at("approach") ? 1 : clamp01(elapsedS / (beat.s * 0.85)),
    tram: index >= at("tram"),
  };
}

/** 電車が線画で現れてから、実物になり切るまで [s]（editionStyle.ts の TRAM_DRAWING）。 */
const TRAM_DRAWN_S = TRAM_DRAWING.delayS + TRAM_DRAWING.seconds + 0.1;
/** 1969年版の用意を進めてよいか。デハ200形が実物になったあと。 */
export const filmMayPrepare = (clock: FilmClock): boolean => FILM[clock.index].id === "tram" && clock.elapsedS >= TRAM_DRAWN_S;

/** 用意を始めてよくなるまでの、待ちの済んだ割合（0〜1）。帯（FilmCaption.tsx）が、待つあいだも進む。 */
export const filmPrepareWait = (clock: FilmClock): number =>
  clamp01((startOf(FILM[clock.index].id) + clock.elapsedS) / (startOf("tram") + TRAM_DRAWN_S));

const ALL = { building: VEILED, track: 1, tram: true, weight: 1, behind: true } as const;
/** 幕の下で1度ずつ描いておく所。線路と電車のシェーダを揃え、線画の所でつかえないようにする。 */
export const filmFirstFrames = (aspect: number): FilmFrame[] => (["approach", "tram"] as const).map((id) => ({ ...filmPoseAt(startOf(id, 0.6), aspect), ...ALL }));
/**
 * 用意を待つあいだに、電車の画のあとへ溶かして替えながらくり返す所：上から・線路すれすれ・高い空から・遠くから。渋谷の
 * ホームを出た線路の上なので、どれも2025年の建物に入らない（2026-12-28、PC と縦の画で写して選んだ）。絵を広げて流すので
 * （filmProps.ts）、レンズは広めに取る。
 */
export const filmStills = (): FilmFrame[] => [
  pose([20, 33, -9], [33, 21, 3.5], 20), pose([22, 20.6, -1.2], [36, 22.8, 3.4], 14), pose([10, 47, -20], [37, 21, 3], 24), pose([-4, 23, -3], [40, 23, 3], 38),
].map((still) => ({ ...still, ...ALL }));

/** 縦の画面でも、ガイドが1969年へ替えたあとに回り込む所（ハチ公前の広場）まで入る広さ。 */
const STATION_VIEW: FilmFrame = { ...pose([-28, 108, -134], [18, 20, -25], 14), ...ALL };
/**
 * 画を写して重ねているあいだに、年代ごとに1度ずつ描いておく所：交差点の上から駅のまわりを広く入れた所と、乗る人の視点。
 * 初めて年代を替えたときと、このあとに映る物の、シェーダとテクスチャを揃える。乗る人の視点では、運転席から見える物も
 * 一緒に描く（cabWarm.ts）。
 */
export const filmWarmFrames = (): FilmFrame[] => [STATION_VIEW, { ...STATION_VIEW, weight: 0 }];

/** 1コマで進める長さの上限 [s]。用意で画が止まったあとに、場面を飛ばさない。 */
const MAX_STEP_S = 0.1;
export interface FilmClock { index: number; elapsedS: number }
export const FILM_START: FilmClock = { index: 0, elapsedS: 0 };
/** `ready` は、用意が済んだか。返す `null` は、終わったこと。 */
export function stepFilm(clock: FilmClock, dtS: number, ready: boolean): FilmClock | null {
  const beat = FILM[clock.index];
  const elapsedS = clock.elapsedS + Math.min(MAX_STEP_S, Math.max(0, dtS));
  if (elapsedS < beat.s || (beat.waits && !ready)) return { index: clock.index, elapsedS };
  return clock.index + 1 < FILM.length ? { index: clock.index + 1, elapsedS: 0 } : null;
}

/** 次のコマで、溶けて替わる場面に入る（か、飛ばして終わる）。描いたいまの1枚を写しておく合図。 */
export function filmEnds(clock: FilmClock, skipped: boolean): boolean {
  return skipped || (FILM[clock.index + 1]?.dissolveS !== undefined && clock.elapsedS >= FILM[clock.index].s - MAX_STEP_S);
}

/**
 * 画を流すか。年代・題の撮影など、開く所を URL で決めているとき（`scenario`・`title`）と、動きを減らす設定では流さない。
 * 落ちたあとの乗り直しでも流さない（TrainSimulator.tsx の `resume`）。
 */
export function filmWanted(search: string, reducedMotion: boolean): boolean {
  const asked = new URLSearchParams(search);
  return !reducedMotion && !asked.has("scenario") && !asked.has("title");
}
