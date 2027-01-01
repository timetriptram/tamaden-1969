// 描画が死んだことに、描けなかったコマが続くことで気づく。
//
// GPU の process が落ちると、Chrome は device.lost で知らせるが、Safari（WebKit）は知らせずに、描くたびに
// 例外（GPUDevice.createCommandEncoder: Unable to make command encoder）を投げ続ける。描画ループはそこで
// 毎コマ抜けるので、画と速度計と残りの距離が止まり、把手と音だけが生きていた（iPhone、2026-12-26 作者。
// WebKit の窓で GPU の process を落として、同じ形になることを確かめた）。
//
// 1コマだけの失敗は、次のコマで直ることがある（描き物を組み直している最中など）ので、続いたときだけ数える。

import { rideDevice } from "./rideRecord.ts";

/**
 * WebGPU の無い Mac の Safari（macOS 26 より前）か。予備の WebGL2 で描くことになり、組めない・途中で止まる事が続いた
 * （2026-12-31 の記録）。描き方は分けず、止まったときに出す案内の文だけを選ぶ。
 */
export function isMacSafariWithoutWebGPU({ userAgent, maxTouchPoints, hasWebGPU }: { userAgent: string; maxTouchPoints: number; hasWebGPU: boolean }): boolean {
  const { device, browser } = rideDevice(userAgent, maxTouchPoints, false);
  return !hasWebGPU && device === "mac" && browser === "safari";
}

/** 描けないコマがこれだけ続いたら、もう戻らないとみる長さ [ms]（assumed）。 */
export const RENDER_DEAD_AFTER_MS = 1000;
/** 長い止まりのあとの1〜2回の失敗を数えないための、続けて失敗したコマの数（assumed）。 */
export const RENDER_DEAD_MIN_FRAMES = 5;

export interface RenderFailureWatch {
  /** 描けた。 */
  drawn(): void;
  /** 描けなかった。もう戻らないとみたら true（1度だけ）。 */
  failed(now_ms: number): boolean;
}

export function createRenderFailureWatch(): RenderFailureWatch {
  let since_ms: number | null = null;
  let frames = 0;
  let reported = false;
  return {
    drawn() { since_ms = null; frames = 0; },
    failed(now_ms) {
      since_ms ??= now_ms;
      frames += 1;
      if (reported || frames < RENDER_DEAD_MIN_FRAMES || now_ms - since_ms < RENDER_DEAD_AFTER_MS) return false;
      reported = true;
      return true;
    },
  };
}
