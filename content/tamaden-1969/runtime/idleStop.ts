// 手の空いた裏方（Worker）を止める。
//
// 止めないと、仕事が無くても Worker の中の wasm とヒープが、ページを閉じるまで残る。iPhone を名のらせた
// WebKit では、写真の変換（KTX2）の4本と先取りの1本を止めると、ページのメモリが 47〜49 MB 減った（2026-12-27）。

/**
 * 仕事を `run` に通し、最後の1つが終わって `idleMs` たっても次が来なければ `stop` を呼ぶ。
 * そのあとで仕事が来たら、`stop` が片づけた物は使う側が作り直す。
 */
export function createIdleStop(stop: () => void, idleMs: number) {
  let running = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      running += 1;
      clearTimeout(timer);
      try {
        return await task();
      } finally {
        running -= 1;
        if (running === 0) timer = setTimeout(stop, idleMs);
      }
    },
  };
}
