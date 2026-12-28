// 読み込みの画面に出す、残りのおよその時間（2026-12-26 作者「時間が見えないと分かりにくい」）。
//
// 区切りの重み（loadingProgress.ts）は秒数の割合なので、済んだ区切りに掛かった時間から、重み1あたりの
// 秒数（歩み）が分かる。残りの重みに掛ければ、残りの時間になる。始めは済んだ分が少なくて歩みが
// 当てにならないので、前に開いたときの全体の秒数（端末に覚えておく）を混ぜる。初めての人には、済んだ分が
// `MIN_MEASURED_WEIGHT` を超えるまで出さない。出してすぐ大きく変わる数字は、無いより困る。
//
// 組み立てのあいだは本体の処理が塞がって、数秒ごとにしか書き直せない。1秒ずつの秒読みは止まって見えるので、
// 5秒・10秒の刻みで「約」を付けて出す。
import type { LoadingState, LoadSegment } from "./loadingProgress.ts";
import type { Locale } from "./locale.ts";

/** 前に開いたときの歩みを、重みいくつ分の計測として混ぜるか。 */
const PRIOR_WEIGHT = 20;
/**
 * 覚えている歩みが無いとき、済んだ重みがこれに届いたら出す。始めの「プログラムの取得」は回線の速さで決まり、
 * そのあとの CPU の歩みが分からないので、次の「空・光・材質」まで済むのを待つ（重み 12 + 8）。
 */
export const MIN_MEASURED_WEIGHT = 20;
/** 見積もりが延びても、これより小さい延びでは数字を戻さない。 */
const RISE_TO_SHOW = 1.4;

export interface LoadingClock {
  /** いまの進みでの残りの秒数。まだ言えなければ null。 */
  remaining_s(state: LoadingState, now_ms: number): number | null;
}

/** `startedAt_ms` はページを開いた時刻、`lastTotal_s` は前に開いたときの全体の秒数。 */
export function createLoadingClock(segments: readonly LoadSegment[], startedAt_ms: number, lastTotal_s: number | null): LoadingClock {
  const total = segments.reduce((sum, segment) => sum + segment.weight, 0);
  let segmentId: LoadingState["segment"] | undefined;
  let segmentStartedAt_ms = startedAt_ms;
  let shown_s = Infinity;
  return {
    remaining_s(state, now_ms) {
      if (state.segment === null) return 0;
      if (state.segment !== segmentId) {
        segmentId = state.segment;
        segmentStartedAt_ms = now_ms;
      }
      const index = segments.findIndex((segment) => segment.id === state.segment);
      if (index < 0) return null;
      const before = segments.slice(0, index).reduce((sum, segment) => sum + segment.weight, 0);
      const current = segments[index].weight;
      if (lastTotal_s === null && before < MIN_MEASURED_WEIGHT) return null;
      const measured_s = (segmentStartedAt_ms - startedAt_ms) / 1000;
      const prior = lastTotal_s === null ? 0 : PRIOR_WEIGHT;
      const pace = (measured_s + prior * ((lastTotal_s ?? 0) / total)) / (before + prior);
      // 区切りの中は、分かる進みと、その区切りに入ってからの時間の、進んでいる方で減らす。
      const spent = Math.max(current * Math.min(1, state.within), pace > 0 ? (now_ms - segmentStartedAt_ms) / 1000 / pace : 0);
      const estimate_s = pace * (total - before - Math.min(current, spent));
      if (estimate_s < shown_s || estimate_s > shown_s * RISE_TO_SHOW) shown_s = estimate_s;
      return shown_s;
    },
  };
}

/**
 * 画面を隠していて進まなかった時間を抜いた時計。隠れると描く段（最初の画面から先）は止まって待つので、
 * そのまま数えると歩みが遅く見え、戻ったときに「あと約4分」のような数字が出る。組み立ては隠れていても進むので、
 * 隠れている間に区切りが替わったら、最後に替わったあとだけを抜く。時刻はすべて ms。
 */
export function createWaitingClock(hiddenFrom_ms: number | null) {
  let idleFrom_ms = hiddenFrom_ms;
  let idle_ms = 0;
  return {
    hide(now_ms: number) { idleFrom_ms ??= now_ms; },
    segmentChanged(now_ms: number) { if (idleFrom_ms !== null) idleFrom_ms = now_ms; },
    show(now_ms: number) {
      if (idleFrom_ms !== null) idle_ms += now_ms - idleFrom_ms;
      idleFrom_ms = null;
    },
    at: (now_ms: number) => (idleFrom_ms ?? now_ms) - idle_ms,
  };
}

/** 「あと約40秒」。10秒までは5秒、1分までは10秒の刻みに切り上げる。言えないときは空。 */
export function remainingLabel(remaining_s: number | null, locale: Locale): string {
  if (remaining_s === null || !Number.isFinite(remaining_s)) return "";
  if (remaining_s > 50) {
    const minutes = Math.max(1, Math.round(remaining_s / 60));
    return locale === "ja" ? `あと約${minutes}分` : `~${minutes} min left`;
  }
  const step = remaining_s > 10 ? 10 : 5;
  const seconds = Math.max(step, Math.ceil(remaining_s / step) * step);
  return locale === "ja" ? `あと約${seconds}秒` : `~${seconds} s left`;
}

const STORAGE_KEY = "tamaden1969.lastLoadSeconds";
/** 前に開いたときの全体の秒数。見当の外れた値（裏に回していたときなど）は使わない。 */
export function readLastLoad_s(): number | null {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return value >= 3 && value <= 300 ? value : null;
  } catch { return null; }
}
export function saveLastLoad_s(seconds: number): void {
  try { window.localStorage.setItem(STORAGE_KEY, seconds.toFixed(1)); } catch { /* 覚えられなくても、次も測り直すだけ */ }
}
