// 落ちたあとに、同じ所から乗り直す。
//
// iPhone の Safari は、メモリが足りなくなるとページを落として読み直す（「問題が繰り返し
// 起きました」）。GPU を失ったとき（device lost）も、three は描けなくなるだけで何も戻さない。
// どちらも読み直すと渋谷の始発に戻っていた。
//
// 走っているあいだ、年代・距離程・向き・視点を数秒おきに sessionStorage へ書いておき、
// ページを普通に閉じたとき（pagehide）は消す。次に開いたとき残っていれば、閉じずに
// 落ちたということなので、そこへ戻す。人が自分で読み直したときは pagehide が来るので
// 戻さない（始発から乗り直したい人の邪魔をしない）。
//
// GPU を失ったときは、こちらから読み直す。ただし読み直してすぐまた失うなら、
// 端末がもたない。そのときは読み直さずに止める（読み直しを繰り返して電池を食わない）。

import type { RunDirection } from "./runDirection.ts";

export const SESSION_RESUME_KEY = "tamaden:resume";

export type ResumeState = {
  scenarioId: string;
  distance_m: number;
  direction: RunDirection;
  cameraMode: string;
  saved_ms: number;
  /** GPU を失って、こちらから読み直したときの時刻。続けて失ったかを見る。 */
  deviceLostReload_ms?: number;
};

/**
 * これより古い記録では戻さない。翌日に開いたら始発からでよい。スリープさせて何時間か置き、
 * そのあいだに Safari がページを捨てても続きから乗れるよう、半日にした（2026-12-03 作者、
 * 前は 30 分）。
 */
export const RESUME_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/**
 * GPU を失って読み直してから、これより早くまた失ったら、もう読み直さない（assumed）。時計は読み直したときから進むので、
 * 読み込みの約1分と、熱で落ちるまでの約3分（2026-11-14）より長くする。前は 60 秒で、読み込みだけで過ぎてしまい、
 * 「読み込む・少し乗る・落ちる」をいつまでも繰り返せた（2027-01-02）。
 */
export const DEVICE_LOST_RELOAD_GAP_MS = 10 * 60 * 1000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const parse = (storage: Store): ResumeState | null => {
  try {
    const raw = storage.getItem(SESSION_RESUME_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as ResumeState;
    if (typeof value.scenarioId !== "string" || !Number.isFinite(value.distance_m) || !Number.isFinite(value.saved_ms)) return null;
    return value;
  } catch {
    return null;
  }
};

/** いまの状態を書く。前の読み直しの時刻は、置き場に在る物だけを残す（渡された状態に付いていても使わない）。 */
export function saveResume(storage: Store, state: Omit<ResumeState, "deviceLostReload_ms">): void {
  try {
    const previous = parse(storage);
    const next: ResumeState = { ...state, deviceLostReload_ms: undefined };
    if (previous?.deviceLostReload_ms !== undefined) next.deviceLostReload_ms = previous.deviceLostReload_ms;
    storage.setItem(SESSION_RESUME_KEY, JSON.stringify(next));
  } catch {
    // 書けない（プライベートブラウズ・容量）ときは戻せないだけ。
  }
}

/** 画質が替わった。前の画質で GPU を失った時刻は当てはまらないので、消す。 */
export function forgetDeviceLoss(storage: Store): void {
  const state = parse(storage);
  if (state?.deviceLostReload_ms === undefined) return;
  try { storage.setItem(SESSION_RESUME_KEY, JSON.stringify({ ...state, deviceLostReload_ms: undefined })); } catch { /* 同上 */ }
}

/** 普通に閉じた。次に開いたときは始発から。 */
export function clearResume(storage: Store): void {
  try { storage.removeItem(SESSION_RESUME_KEY); } catch { /* 同上 */ }
}

/** 開いたときに戻す先。閉じずに落ちていて、古すぎなければ返す。 */
export function readResume(storage: Store, now_ms: number): ResumeState | null {
  const state = parse(storage);
  if (!state) return null;
  if (now_ms - state.saved_ms > RESUME_MAX_AGE_MS) return null;
  return state;
}

/**
 * GPU を失った。状態を書いて、読み直してよければ true。直前にも同じ理由で読み直して
 * いたら false（呼ぶ側は読み直さずに、その旨を出す）。
 */
export function prepareDeviceLostReload(storage: Store, state: Omit<ResumeState, "deviceLostReload_ms">, now_ms: number): boolean {
  const previous = parse(storage);
  if (previous?.deviceLostReload_ms !== undefined && now_ms - previous.deviceLostReload_ms < DEVICE_LOST_RELOAD_GAP_MS) {
    saveResume(storage, state);
    return false;
  }
  try {
    storage.setItem(SESSION_RESUME_KEY, JSON.stringify({ ...state, deviceLostReload_ms: now_ms }));
  } catch {
    return false;
  }
  return true;
}
