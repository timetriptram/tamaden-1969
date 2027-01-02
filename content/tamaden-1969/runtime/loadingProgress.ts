// 起動の待ち画面の進み具合（B10、2026-10-28、作者承認：待つだけなら長くてよい、
// プログレスバーを出してよい）。
//
// 起動の大半はCPUで場面を組む時間で、回線ではない（basic-performance-budget.json の loadMeasurements）。2026-12-27に、
// 書き出した版をスマホ相当（iPhone の大きさ、CPU×4、4G 9 Mbps、「軽さ優先」）で測った区切りごとの秒数：
//
//                                  初めて    2回目
//   プログラムの取得と実行          3.8 s    0.5 s
//   空・光・材質                    2.3 s    1.5 s
//   年代の街の層                    0.8 s    0.6 s
//   デハ200形（自列車）             1.7 s    1.6 s
//   対向列車（複製と簡略化、2本）   1.6 s    1.5 s
//   仕上げ                          0.1 s    0.0 s
//   最初の1frame（shaderなど）      4.7 s    4.3 s
//   起点の街のタイル                2.2 s    2.2 s
//   1969年版の用意                  3.4 s    3.2 s
//   もう一方の年代を描く            7.5 s    6.5 s
//   ひととおり描く                  0.4 s    0.4 s
//                             計   28.5 s   22.3 s
//
// 電車を組んで配るようにする前（同じ日の公開中の版）は、電車が 14.7 秒、全部で 43.4 秒だった（trainAsset.ts）。
// 2027-01-02 に、街の層の区切り（world）を、線路を敷く手前へ動かした。線路の分だけ base が短く world が長くなるが、秒数と重みは
// まだ測り直していない（2つの和は同じ）。
// 重みは初めて開いたときの秒数の割合（百分率）。残り時間（loadingTime.ts）もこの重みから出すので、起動の中身を大きく
// 変えたら測り直す。
// 終わりの2つの大きな区間（1969年版の用意・もう一方の年代を描く）だけは、上の秒数でなく、始まりの画（openingFilm.ts）の裏で
// 掛かる時間で分ける。用意は電車の場面まで待つので、CPU×4 で、用意が約20秒、描くのが約2秒だった（2026-12-31）。2つの和は同じ。
//
// 各区間の中は、分かる区間（タイルの数）だけ細かく進め、分からない区間は終わった
// ときに進める。止まって見えないよう、帯の光は compositor で流す（CSS）——
// 組み立て中はメインスレッドが塞がり、JSからは描き直せない。

import type { Locale } from "./locale.ts";

export type LoadSegmentId = "program" | "base" | "world" | "train" | `oncoming-${number}` | "finish" | "frame" | "town" | "prepare" | "other" | "warm";

export interface LoadSegment {
  id: LoadSegmentId;
  label: string;
  /** 帯の右に、残りの時間の代わりに出す添え書き。シェーダは端末が取っておくので、長いのは初めて開いたときだけ（2027-01-02 作者）。 */
  note?: string;
  /** 実測（上の表）での秒数の割合。合計は100。 */
  weight: number;
}

/** 対向列車は本数で割る。 */
const OTHER_TRAIN_WEIGHT = 6;

/**
 * 帯に出す「いましていること」（2027-01-02 作者が選んだ言葉）。「読み込み中」は受け取って広げる段、「準備中」はそのほか。
 * 街が出るのは年代の2回だけにする。短くて読めない段（finish）は、前の段の言葉のまま通す。
 */
const LOAD_LABELS = {
  ja: {
    program: "プログラムを読み込み中", base: "空と光を準備中", world: "線路と架線を準備中",
    train: "デハ200形を読み込み中", oncoming: "対向電車を準備中", shaders: "GPUシェーダーを準備中", shadersNote: "初回のみ",
    town: (year: string) => `${year}年の街を準備中`, warm: "仕上げ中", done: "準備ができました",
  },
  en: {
    program: "Loading the app", base: "Preparing sky and light", world: "Preparing the tracks",
    train: "Loading the Deha 200", oncoming: "Preparing other trams", shaders: "Preparing GPU shaders", shadersNote: "First visit",
    town: (year: string) => `Preparing ${year}`, warm: "Finishing", done: "Ready",
  },
} satisfies Record<Locale, Record<string, string | ((year: string) => string)>>;

export function loadSegments(otherTrainUnits: number, locale: Locale = "ja", startYear: "2025" | "1969" = "2025"): LoadSegment[] {
  const units = Math.max(1, otherTrainUnits);
  const text = LOAD_LABELS[locale];
  const otherYear = startYear === "2025" ? "1969" : "2025";
  return [
    { id: "program", label: text.program, weight: 12 },
    { id: "base", label: text.base, weight: 8 },
    { id: "world", label: text.world, weight: 3 },
    { id: "train", label: text.train, weight: 6 },
    ...Array.from({ length: units }, (_, index): LoadSegment => ({
      id: `oncoming-${index}`,
      label: text.oncoming,
      weight: OTHER_TRAIN_WEIGHT / units,
    })),
    { id: "finish", label: text.oncoming, weight: 1 },
    { id: "frame", label: text.shaders, note: text.shadersNote, weight: 17 },
    { id: "town", label: text.town(startYear), weight: 8 },
    { id: "prepare", label: text.town(otherYear), weight: 26 },
    { id: "other", label: text.town(otherYear), weight: 12 },
    { id: "warm", label: text.warm, weight: 1 },
  ];
}

export interface LoadingState {
  /** いま進んでいる区間。`null` は終わったこと。 */
  segment: LoadSegmentId | null;
  /** 区間の中の進み（0–1）。分からない区間は0のまま。 */
  within: number;
  /** 幕が開いたあと、始まりの画（openingFilm.ts）の裏で続いている区間。全部済めば無い。 */
  behind?: LoadSegmentId;
}

export const INITIAL_LOADING_STATE: LoadingState = { segment: "program", within: 0 };

/**
 * 待ち画面だけが読む小さな store。進みを React の state に置くと、区切りごとに
 * 運転画面のコンポーネント全体を描き直し、スマホ相当で組み立てが約1.3 s延びた。
 */
export interface LoadingStore {
  get(): LoadingState;
  set(next: LoadingState): void;
  subscribe(listener: () => void): () => void;
}

export function createLoadingStore(initial: LoadingState = INITIAL_LOADING_STATE): LoadingStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next) {
      if (next.segment === state.segment && next.within === state.within && next.behind === state.behind) return;
      state = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** もう一方の年代を描く段の中の順。 */
export type OtherPhase = "idle" | "loading" | "draw" | "done";

/**
 * 幕が開いたあとの用意の進み。`waited` は、画を待つ分（0–1）で、もう一方の年代の用意の前半に数える。描き終えてから次の段へ
 * 移るまでのコマでも、進みを戻さない。
 */
export function behindProgress(stage: StartupFinishStage, otherPhase: OtherPhase, waited: number): { behind: LoadSegmentId; within: number } {
  if (stage === "prepare") return { behind: "prepare", within: waited * 0.7 };
  if (stage === "other") return { behind: "other", within: otherPhase === "draw" || otherPhase === "done" ? 0.6 : 0 };
  return { behind: "warm", within: 0 };
}

/** 全体の進み（0–1）。区間の前までの重みと、区間の中の進みを足す。 */
export function loadingFraction(state: LoadingState, segments: readonly LoadSegment[]): number {
  const current = state.segment ?? state.behind;
  if (!current) return 1;
  const total = segments.reduce((sum, segment) => sum + segment.weight, 0);
  let before = 0;
  for (const segment of segments) {
    if (segment.id === current) {
      const within = Math.min(1, Math.max(0, state.within));
      return (before + segment.weight * within) / total;
    }
    before += segment.weight;
  }
  return 0;
}

/** 帯が、次の区切りの手前まで伸びていく割合と、かける長さ [s]。 */
const CREEP_SHARE = 0.85;
const CREEP_S = 14;
/** 幕が開いたあとの用意は、画を待つ分だけ長い。 */
const CREEP_BEHIND_S = 26;

/**
 * 帯の塗りの行き先と、そこまでの長さ。区切りの中では本体が塞がって書き直せないので、いまの区切りの終わりの手前へ向けて、始めは
 * 速く、だんだんゆっくり伸ばしておく（伸びはブラウザの合成の側で進む）。数字は済んだ分のまま。
 */
export function loadingFill(state: LoadingState, segments: readonly LoadSegment[]): { fraction: number; seconds: number } {
  const now = loadingFraction(state, segments);
  if ((state.segment ?? state.behind) === undefined) return { fraction: now, seconds: 0.45 };
  const end = loadingFraction({ ...state, within: 1 }, segments);
  return { fraction: now + (end - now) * CREEP_SHARE, seconds: state.behind === "prepare" ? CREEP_BEHIND_S : CREEP_S };
}

export function loadingLabel(state: LoadingState, segments: readonly LoadSegment[], locale: Locale = "ja"): string {
  const current = state.segment ?? state.behind;
  if (!current) return LOAD_LABELS[locale].done;
  return segments.find((segment) => segment.id === current)?.label ?? "";
}

/**
 * 起点の街の進み。欲しいタイルのうち、載ったか読めないと分かったものの割合。
 * まだ何も欲しがっていない（最初の `update` の前）なら0。
 */
export function townWithin(progress: { wanted: number; done: number }): number {
  if (progress.wanted <= 0) return 0;
  return Math.min(1, progress.done / progress.wanted);
}

/**
 * 待ち画面を閉じてよいか。最初の1frameを描き終え、起点の街が揃った（索引を
 * 読んでいる層も、タイルを取りに行っている途中の層も無い）とき。返ってこない
 * 回線でも閉じられるよう、ready から `TOWN_WAIT_LIMIT_MS` で打ち切る——街は
 * 走りながら後から入ってくる。
 */
export const TOWN_WAIT_LIMIT_MS = 20_000;

export function canDismissLoading(input: { firstFrameDrawn: boolean; settling: boolean; sinceReadyMs: number }): boolean {
  if (!input.firstFrameDrawn) return false;
  return !input.settling || input.sinceReadyMs >= TOWN_WAIT_LIMIT_MS;
}

/**
 * 読み込みの画面を閉じる前の仕上げ（2026-12-01）。街が揃ったら（`canDismissLoading`）、
 * 1969年版の層を作り終え（prepare）、もう一方の年代へ替えてその場の街を全部1度描いてから
 * 戻し（other）、場面の物を全部1度描き（warm、startupWarm.ts）、
 * WebGL2 経路ではシェーダのリンクが出揃うのを待って（link）、閉じる（done）。
 * 走り出してから裏で作ったり初めて組んだりすると、開いてから十数秒のあいだ走りがつかえていた。
 * 初めての年代の切り替えも、押した直後に 0.2〜0.3 秒止まっていた（2回目は止まらない。一度描いて
 * 眠らせた版は、起こすだけでシェーダを組み直さないため）。
 *
 * どの段も、決まった数の仕事を終えれば進む。速さ（コマの数）では決めない。遅い端末で条件を
 * 満たせず、いつまでも始まらなくなるため。不具合で段が終わらないときだけ、仕上げを始めてから
 * `STARTUP_FINISH_LIMIT_MS` で閉じる。残りは走りながら済ませる。
 */
export type StartupFinishStage = "town" | "prepare" | "other" | "warm" | "link" | "done";

export const STARTUP_FINISH_LIMIT_MS = 30_000;

export function advanceStartupFinish(
  stage: StartupFinishStage,
  input: { townReady: boolean; prepared: boolean; otherDrawn: boolean; warmDrawn: boolean; linked: boolean; sinceFinishStartMs: number },
): StartupFinishStage {
  if (stage === "done") return "done";
  if (stage === "town") return input.townReady ? "prepare" : "town";
  if (input.sinceFinishStartMs >= STARTUP_FINISH_LIMIT_MS) return "done";
  if (stage === "prepare") return input.prepared ? "other" : "prepare";
  if (stage === "other") return input.otherDrawn ? "warm" : "other";
  if (stage === "warm") return input.warmDrawn ? "link" : "warm";
  return input.linked ? "done" : "link";
}

// ---- 起点の街の読み込みを数える ----
//
// 街の層は、索引（package）を読み終えてからタイルの streamer を作る。だから
// 「streamer が取りに行っている途中か」だけでは、索引を読んでいるあいだの層を
// 見落とす。索引の読み込みは `trackStartupLoad` で包んで数え、streamer は
// `createTileStreamer` が自分で登録する。場面を組み直すたびに `resetStartupLoads`
// で空にする（前の場面の streamer を数えない）。

export interface StartupStreamerProbe {
  isCurrent(): boolean;
  settling(): boolean;
  /** 届くまで、代わりの形が立っている層（2025年版の建物の LOD2）。街がそろうのを待つ相手に数えない。 */
  standIn?: boolean;
  stats(): { resident: number; pending: number; failed: number; wanted: number };
}

let pendingStartupLoads = 0;
/**
 * 弱く持つ。年代を替えて捨てた版の層は、もう誰からも参照されない。ここが強く持つと、
 * その層が載せていたタイル（形・材質・テクスチャの JS 側）まで切り替えのたびに溜まる。
 * 届いた版の層は、自分の streamer が probe を持っているあいだ生きている。
 */
const startupStreamers = new Set<WeakRef<StartupStreamerProbe>>();

export function resetStartupLoads(): void {
  pendingStartupLoads = 0;
  startupStreamers.clear();
}

/** 索引などの読み込みを数える。呼ぶ側の `.then` より先に数を減らす。 */
export function trackStartupLoad<T>(promise: Promise<T>): Promise<T> {
  pendingStartupLoads += 1;
  return promise.finally(() => {
    pendingStartupLoads = Math.max(0, pendingStartupLoads - 1);
  });
}

/** 登録した probe は、呼ぶ側が持ち続ける（ここは弱くしか持たない）。 */
export function registerStartupStreamer(probe: StartupStreamerProbe): void {
  startupStreamers.add(new WeakRef(probe));
}

/** 街の形が、まだ届いていないか。代わりの形が立っている層は待たない。年代の切り替えの余韻が毎コマ読む。 */
export function townArriving(): boolean {
  if (pendingStartupLoads > 0) return true;
  for (const ref of startupStreamers) {
    const streamer = ref.deref();
    if (streamer && !streamer.standIn && streamer.isCurrent() && streamer.settling()) return true;
  }
  return false;
}

/** いまの場面の街の読み込み。年代を切り替えて場面の持ち主でなくなった層は数えない。 */
export function startupLoadProgress(): { wanted: number; done: number; settling: boolean } {
  let wanted = 0;
  let done = 0;
  let settling = pendingStartupLoads > 0;
  for (const ref of startupStreamers) {
    const streamer = ref.deref();
    if (!streamer) { startupStreamers.delete(ref); continue; }
    if (!streamer.isCurrent()) continue;
    const stats = streamer.stats();
    wanted += stats.wanted;
    done += Math.min(stats.wanted, stats.resident + stats.failed);
    if (streamer.settling()) settling = true;
  }
  return { wanted, done, settling };
}
