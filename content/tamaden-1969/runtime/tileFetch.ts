// 街のタイルと索引を読む。読めなかったときに「無い」と「今は届かない」を分ける。
//
// 2026-12-01、iPad をモバイル回線で走らせて、途中で建物も街路も消えたまま戻らなく
// なった。それまでの読み込みは 404 も接続の切れも同じ null にしていたので、
// tileStreamer は通信の失敗を「そのタイルは無い」と受け取り、電車が次の刻み
// （125 m）まで進むまで取りに行き直さなかった。止まっていれば、回線が戻っても
// 街は空のまま。
//
//   - 404・410：本当に無い。null を返す。
//   - 接続の切れ・時間切れ・5xx・途中で切れた本文（JSON が読めない）：今は届かない。
//     `TileFetchError` を投げる。tileStreamer が間をあけて取りに行き直す。
//
// 画面には何も出さない。通信が途切れるのはモバイルでは普通のことで、止まった
// 電車の上に失敗の札を浮かべても、乗っている人にできることは無い。理由は
// console にだけ残す。
//
// 返らないまま止まった要求も「今は届かない」にする（2026-12-03、iPad をスリープさせて
// 起こすと先の街が読まれなかった。pageResume.ts の頭）。
//   - 隠れる前に出して、見えるように戻ったときにまだ返っていない要求は打ち切る。
//   - 隠れなくても、本文まで読み終わらないまま `TILE_FETCH_TIMEOUT_MS` たったら打ち切る。

import { dataUrl } from "./dataUrl.ts";
import { takePrefetched } from "./startupPrefetch.ts";
import { pageHiddenEpoch, registerLastingPageResume, type PageResumeTarget } from "./pageResume.ts";

/**
 * 1つの要求を打ち切るまで。街の物でいちばん大きい物（渋谷駅の街区のランドマーク、
 * 約 400 KB）を、0.15 Mbps ほどの細い回線でも読み終える長さにした。止まった要求を
 * 見切るのは、スリープのときは復帰の知らせが先にするので、これは隠れずに止まったときの網。
 * もっと大きい物（組んだ電車、約 3 MB）は、`timeoutMs` で長く待つ。
 */
export const TILE_FETCH_TIMEOUT_MS = 30_000;

type ActiveFetch = { controller: AbortController; epoch: number };
const activeFetches = new Set<ActiveFetch>();

/** 隠れる前に出した要求を、見えるように戻ったときに打ち切る。 */
const fetchResume: PageResumeTarget = {
  resumed(reason) {
    if (reason !== "visible") return;
    const epoch = pageHiddenEpoch();
    for (const active of activeFetches) {
      if (active.epoch < epoch) active.controller.abort(new Error("スリープをまたいで返らなかったので打ち切った"));
    }
  },
};
registerLastingPageResume(fetchResume);

export class TileFetchError extends Error {
  readonly url: string;
  readonly reason: string;
  constructor(url: string, reason: string) {
    super(`${url}: ${reason}`);
    this.name = "TileFetchError";
    this.url = url;
    this.reason = reason;
  }
}

export interface TileFetchOptions {
  /**
   * 1枚 15 KB ほどのタイルは "high"、1棟で数百 KB ある LOD2 や高架の写真は "low"。
   * モバイルの細い回線で、大きな物の後ろに小さなタイルが並ばないようにする。
   * fetch の priority を知らないブラウザは無視する。
   */
  priority?: "high" | "low" | "auto";
  /** 打ち切るまで（既定は `TILE_FETCH_TIMEOUT_MS`）。先取りの途中の物を待つ上限も、これに合わせる。 */
  timeoutMs?: number;
}

const fetchInit = (signal: AbortSignal, options?: TileFetchOptions): RequestInit =>
  (options?.priority ? { priority: options.priority, signal } : { signal }) as RequestInit;

const reasonOf = (error: unknown, signal: AbortSignal): string => {
  // 打ち切ったときは、打ち切った理由を出す（"The operation was aborted" では分からない）。
  if (signal.aborted && signal.reason instanceof Error) return signal.reason.message;
  return error instanceof Error ? error.message : String(error);
};

const untilAborted = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => new Promise((resolve, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  promise.then(resolve, reject);
});

/** 1つ読む。無ければ null、今は届かなければ `TileFetchError`。 */
export const fetchTileJson = <T>(url: string, options?: TileFetchOptions): Promise<T | null> =>
  fetchTile(url, (response) => response.json() as Promise<T>, options);

/** JSON でない物（packedMesh.ts で詰めた形）を1つ読む。失敗の分け方は同じ。 */
export const fetchTileBytes = (url: string, options?: TileFetchOptions): Promise<ArrayBuffer | null> =>
  fetchTile(url, (response) => response.arrayBuffer(), options);

async function fetchTile<T>(url: string, read: (response: Response) => Promise<T>, options?: TileFetchOptions): Promise<T | null> {
  const active: ActiveFetch = { controller: new AbortController(), epoch: pageHiddenEpoch() };
  const { signal } = active.controller;
  const timeoutMs = options?.timeoutMs ?? TILE_FETCH_TIMEOUT_MS;
  const timer = setTimeout(() => active.controller.abort(new Error(`${timeoutMs / 1000} 秒たっても返らなかった`)), timeoutMs);
  activeFetches.add(active);
  try {
    let response: Response;
    try {
      // 起動の先取りに在ればそれを使う。待っている間も、見切り（スリープ・時間切れ）は同じに効かせる。
      const prefetched = await untilAborted(takePrefetched(url, options?.timeoutMs), signal);
      response = prefetched ? new Response(prefetched) : await fetch(dataUrl(url), fetchInit(signal, options));
    } catch (error) {
      throw new TileFetchError(url, reasonOf(error, signal));
    }
    if (response.status === 404 || response.status === 410) return null;
    if (!response.ok) throw new TileFetchError(url, `HTTP ${response.status}`);
    try {
      return await read(response);
    } catch (error) {
      throw new TileFetchError(url, `本文が読めない（${reasonOf(error, signal)}）`);
    }
  } finally {
    clearTimeout(timer);
    activeFetches.delete(active);
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 索引のように、読めないと層ごと出ない物。今は届かないときは、その場で
 * 1・2・4・8 秒あけて取りに行き直し、それでも届かなければ null を返す。
 * 呼ぶ側は null を覚えておかず、次に組むときにもう一度読む。
 */
export async function fetchIndexJson<T>(url: string, options?: TileFetchOptions): Promise<T | null> {
  const delaysMs = [1_000, 2_000, 4_000, 8_000];
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchTileJson<T>(url, options);
    } catch (error) {
      if (attempt >= delaysMs.length) {
        console.warn(`[tiles] 索引を読めなかった：${error instanceof Error ? error.message : String(error)}`);
        return null;
      }
      await wait(delaysMs[attempt]);
    }
  }
}

/** 一度だけ読む物の覚え方。届かなかった（null）ときは覚えず、次に呼ばれたら読み直す。 */
export function memoizeUnlessNull<T>(load: () => Promise<T | null>): () => Promise<T | null> {
  let pending: Promise<T | null> | null = null;
  return () => {
    if (!pending) {
      const current = load().then((value) => {
        if (value === null && pending === current) pending = null;
        return value;
      });
      pending = current;
    }
    return pending;
  };
}
