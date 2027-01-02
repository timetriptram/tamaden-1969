// 返事の来ない待ちに、上限を付ける。
//
// 回線や GPU の用意は、成功も失敗もさせないまま返らないことがある。読み込みの画面では光だけが動き続け、待てば進むのか
// やり直すのかが分からない（2027-01-02 作者）。上限を過ぎたら失敗として投げ、「表示できませんでした」と「読み直す」を出す。
//
// 数えるのは、ページが見えていて、本体の処理が空いている時間だけ。1秒ごとの拍を数えるので、シェーダの組み立てなどで
// 何秒塞がっても1拍にしかならず、遅いだけの端末を失敗とみなさない。スリープの間も数えない。

/** 1つの用意を待つ上限 [秒]（assumed）。電車のファイル（trainAsset.ts）と同じ長さ。 */
export const ANSWER_LIMIT_S = 90;
/** GPU の用意を待つ上限 [秒]（assumed）。WebKit が GPU の process の返事を待つのは 15 秒まで。 */
export const GPU_ANSWER_LIMIT_S = 30;

interface Beat {
  /** 1秒ごとに呼ぶ。止める関数を返す。 */
  every(tick: () => void): () => void;
  visible(): boolean;
}
const pageBeat: Beat = {
  every(tick) {
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  },
  visible: () => typeof document === "undefined" || document.visibilityState === "visible",
};

export function answered<T>(work: Promise<T>, what: string, limitS = ANSWER_LIMIT_S, beat: Beat = pageBeat): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let waitedS = 0;
    const stop = beat.every(() => {
      if (!beat.visible()) return;
      waitedS += 1;
      if (waitedS < limitS) return;
      stop();
      reject(new Error(`${what}が ${limitS} 秒たっても返らなかった`));
    });
    work.then((value) => { stop(); resolve(value); }, (error: unknown) => { stop(); reject(error); });
  });
}
