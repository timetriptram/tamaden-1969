// 重い組み直しを、描画の合間に少しずつ進める。
//
// 現代の街路は、載っている道路と交差点をまとめて組み直す（歩道の切り欠きがタイルの
// 境をまたぐため）。1回約75 ms掛かり、街路とLOD3路面の2つの層が続けて揃うと2回
// 続けて走って、そのあいだ画面が止まっていた。組み直しを段に分けた generator に
// して、1回の仕事を `budgetMs` で区切って次のタスクへ回す。途中の結果は場面に
// 載せず、最後の段でまとめて入れ替えるので、見た目は一度に変わる。
//
// 新しい組み直しを始めると、走っている途中のものは捨てる（窓が動いて欲しいものが
// 変わったら、古い窓のための残りの仕事は要らない）。

export interface SlicedJobRunner {
  /** `steps` を始める。走っている途中のものは捨てる。 */
  start(steps: Iterator<unknown>): void;
  /** 走っている途中のものを捨てる。 */
  cancel(): void;
  /** 走っている途中か。 */
  running(): boolean;
}

/** 走っている途中の組み直し。終わるか捨てられるまでのあいだだけ入る。 */
const running = new Set<object>();

/** 届いたタイルを、まだ組み直している途中か（どの層でも）。年代の切り替えの余韻が、街がそろうのを待つのに読む。 */
export const townRebuilding = () => running.size > 0;

export function createSlicedJobRunner(budgetMs = 8): SlicedJobRunner {
  let current: Iterator<unknown> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const token = {};

  const pump = () => {
    timer = null;
    const job = current;
    if (!job) return;
    const startedAt = performance.now();
    do {
      if (job.next().done) {
        if (current === job) {
          current = null;
          running.delete(token);
        }
        return;
      }
      // 段の中で新しい組み直しが始まったら、この仕事はもう続けない。
      if (current !== job) return;
    } while (performance.now() - startedAt < budgetMs);
    timer = setTimeout(pump, 0);
  };

  const cancel = () => {
    current?.return?.(undefined);
    current = null;
    running.delete(token);
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  return {
    start(steps) {
      cancel();
      current = steps;
      running.add(token);
      timer = setTimeout(pump, 0);
    },
    cancel,
    running: () => current !== null,
  };
}

export interface ResidentRebuilder {
  /** 載っているタイルが変わっていれば組み直しを始める。`now` なら、その場で組み切る。 */
  rebuild(now?: boolean): void;
  /**
   * 載せる前にやめた組み直しがあれば、やり直す。タイルの読み込みが落ち着くたびに呼ぶ（tileStreamer.ts の `idle`）。
   *
   * 組み直しの途中で年代が替わると、組み立ては場面へ載せずに終わる。その版へ戻っても、載っているタイルは同じなので
   * `settled` は鳴らず、街路が無いままになった（1969年版で途中の駅から再開すると、起動の仕上げが2025年版を一度組むので、
   * 2回に1回ほど道が出なかった。2026-12-27）。
   */
  resume(): void;
  /** 組み上がって場面へ入れ替えたときに、組み立てが受け取った `key` を渡す。 */
  rendered(key: string): void;
}

/**
 * 載っているタイル（tileStreamer.ts の `residents`）からまとめて組み直す層の、
 * 組み直しの起こし方。
 *
 * **組み始めにタイルの中身を手元へ取ってから `build` へ渡す。** generator の本体は
 * 最初の段が走るまで動かないので、`residents` を中で読むと、そのあいだに窓が
 * 動いて捨てられたタイルを読む。距離程を跳ぶと、窓は丸ごと入れ替わり、新しい
 * タイルが届くまで次の組み直しも始まらないので、古い組み立てがそのまま走る
 * （2025年版で 760 m へ跳ぶと止まっていた。34a4100 から）。取っておいた中身で
 * 組み上げた古い窓は一度載るが、新しい窓のタイルが揃えば組み直す。
 */
export function createResidentRebuilder<R>(options: {
  residents: ReadonlyMap<number, R>;
  isCurrent(): boolean;
  /** タイルのほかに組み直しの理由になるもの（LOD3の覆いなど）。鍵に足す。 */
  extraKey?(): string;
  build(tiles: ReadonlyArray<readonly [number, R]>, key: string): Iterator<unknown>;
  runner?: SlicedJobRunner;
}): ResidentRebuilder {
  const { residents, isCurrent, extraKey, build } = options;
  const runner = options.runner ?? createSlicedJobRunner();
  let renderedKey: string | null = null;
  let pendingKey = "";
  const rebuilder: ResidentRebuilder = {
    rebuild(now = false) {
      if (!isCurrent()) return;
      const tiles = [...residents].sort(([a], [b]) => a - b);
      const ids = tiles.map(([id]) => id).join(",");
      const key = extraKey ? `${ids}|${extraKey()}` : ids;
      if (key === renderedKey) { runner.cancel(); pendingKey = ""; return; }
      if (!now && key === pendingKey && runner.running()) return;
      pendingKey = key;
      const job = build(tiles, key);
      if (!now) { runner.start(job); return; }
      runner.cancel();
      while (!job.next().done) { /* その場で組み切る */ }
    },
    resume() {
      if (pendingKey && !runner.running()) rebuilder.rebuild();
    },
    rendered(key) {
      renderedKey = key;
      if (pendingKey === key) pendingKey = "";
    },
  };
  return rebuilder;
}
