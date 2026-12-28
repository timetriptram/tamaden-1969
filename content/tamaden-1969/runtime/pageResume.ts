// スリープ・アプリの切り替え・回線の切れから戻ったことを、読み込みの側へ知らせる。
//
// 2026-12-03、iPad で途中まで乗ってスリープさせ、起こして続きを走ると、先の街が
// 読まれないままになった。iOS の Safari は、隠れているあいだページを止める。止める
// 直前に出した要求は、起きても成功も失敗も返さずに止まったままになることがある。
// tileStreamer はその1枚を「取りに行っている途中」として持ち続けるので、同時に取りに
// 行く数に上限のある層（高架・ランドマーク）は次を投げず、揃ってからまとめて組む層
// （街路・1969年の建物）は永久に組み直さない。
//
// ここは「隠れた回数」を数え、見えるように戻ったとき・回線が戻ったときに、登録した
// 物へ知らせるだけ。隠れる前に出した要求を打ち切るのは tileFetch、取りに行き直すのは
// tileStreamer。
//
// 登録した物は弱く持つ（loadingProgress.ts の streamer と同じ理由）。年代を替えて捨てた
// 層を強く持つと、載せていたタイルごと残る。

export type PageResumeReason = "visible" | "online";

export interface PageResumeTarget {
  resumed(reason: PageResumeReason): void;
}

const targets = new Set<WeakRef<PageResumeTarget>>();
/** ページが開いているあいだ、ずっと要る物。 */
const lasting = new Set<PageResumeTarget>();
let hiddenEpoch = 0;
let installed = false;

/** 隠れた回数。読み込みを始めたときの値と比べて、スリープをまたいだかを見る。 */
export function pageHiddenEpoch(): number {
  return hiddenEpoch;
}

/** ページが隠れた（スリープ・ほかのアプリへの切り替え・タブの切り替え）。 */
export function pageWentHidden(): void {
  hiddenEpoch += 1;
}

/** 見えるように戻った、または回線が戻った。登録した物へ知らせる。 */
export function pageResumed(reason: PageResumeReason): void {
  for (const ref of targets) {
    const target = ref.deref();
    if (!target) { targets.delete(ref); continue; }
    try {
      target.resumed(reason);
    } catch (error) {
      console.error("[resume]", error);
    }
  }
}

function install(): void {
  if (installed || typeof document === "undefined" || typeof window === "undefined") return;
  installed = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") pageWentHidden();
    else pageResumed("visible");
  });
  window.addEventListener("online", () => pageResumed("online"));
}

/**
 * ページが開いているあいだ、ずっと知らせる物を登録する。モジュールの直下に置いた物はこちら。どの関数からも
 * 使われない変数は、モジュールの直下にあってもエンジンが手放すので（2026-12-27、node と Safari の JavaScriptCore で
 * 確かめた）、弱く持つだけでは、最初のメモリの回収のあと知らせが届かなくなる。
 */
export function registerLastingPageResume(target: PageResumeTarget): void {
  lasting.add(target);
  registerPageResume(target);
}

/** 登録した物は、呼ぶ側が持ち続ける（ここは弱くしか持たない）。 */
export function registerPageResume(target: PageResumeTarget): void {
  install();
  // 年代を替えるたびに層の数だけ増える。集められた物の殻をここで捨てる。
  for (const ref of targets) if (!ref.deref()) targets.delete(ref);
  targets.add(new WeakRef(target));
}
