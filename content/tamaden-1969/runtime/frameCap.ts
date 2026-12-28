// 描く回数の上限。どの端末も 60 回/秒より多くは描かない（2026-11-06、作者）。
// 画質の下の2段（「軽さ優先」と「標準」）は 30 回/秒（2026-11-14、作者の試し。deviceBudget.ts）。
//
// requestAnimationFrame は画面の更新に合わせて呼ばれるので、120 Hz の画面の
// Android（Dimensity 9000 など）では 120 回/秒描いていた。GPU の仕事が倍になり、
// 1〜3分で熱で落ちていた。Safari は 60 で止めるので、iPhone・iPad では出ない。
//
// 次に描く時刻を1つ持ち、それより前の呼び出しは飛ばす。描いたら次の時刻を
// 1回ぶんの間隔だけ先へ進める（今の時刻からではなく、前の予定から）。90 Hz・144 Hz のように
// 上限で割り切れない画面でも、平均で上限の回数に揃う。
// three.js にも DOM にも依存しない。

/** 1秒あたりに描く回数の上限（既定）。 */
export const MAX_FRAMES_PER_S = 60;
/**
 * 予定より少し早い呼び出しも描く幅。60 Hz の画面では rAF の間隔が ±1 ms ほど
 * 揺れるので、幅が無いと 60 Hz の画面で1回おきに飛ばしてしまう。120 Hz の
 * 間隔（8.3 ms）より十分小さくする。
 */
const EARLY_TOLERANCE_MS = 2;

export interface FrameCap {
  /** この rAF の呼び出しで描くなら true。 */
  shouldRender(nowMs: number): boolean;
}

export function createFrameCap(maxFramesPerS = MAX_FRAMES_PER_S): FrameCap {
  const FRAME_INTERVAL_MS = 1000 / maxFramesPerS;
  let dueMs = -Infinity;
  let lastCallMs = NaN;
  return {
    shouldRender(nowMs) {
      // 時計が前の呼び出しから進んでいなければ描く。描画の検査（check-render.mjs）は
      // 撮り比べの間 performance.now を止めて画を描き続けさせるので、止めた時刻が
      // 次の予定より前だと、ずっと飛ばし続けてしまう。
      const clockStopped = nowMs === lastCallMs;
      lastCallMs = nowMs;
      if (clockStopped) return true;
      if (nowMs < dueMs - EARLY_TOLERANCE_MS) return false;
      // 予定より早く来たときは今から数える。画面がわずかに 60 Hz より速いと、
      // 予定が少しずつ先へずれて、ときどき1回飛ばすため。
      // 背面から戻ったときなど、1回ぶんより遅れたときも今から数え直す
      // （遅れを取り戻すために続けて描かない）。
      const restart = nowMs < dueMs || nowMs - dueMs > FRAME_INTERVAL_MS;
      dueMs = (restart ? nowMs : dueMs) + FRAME_INTERVAL_MS;
      return true;
    },
  };
}
