// 起動の先取りの裏方。電車の組み立てで本体の処理が塞がっていても、ここは止まらずに取りに行く。
// 頼む側と理由は startupPrefetch.ts。

import { DATA_ROOT_URL, dataUrl } from "./dataUrl.ts";
import { startupFileBytes, startupFirst, startupIndexes, startupPlan } from "./startupPlan.ts";
import type { PrefetchReply, PrefetchRequest } from "./startupPrefetch.ts";

/** 同時に取りに行く数。小さなファイルが多いので、往復の待ちを重ねる。 */
const MAX_IN_FLIGHT = 8;

const scope = self as unknown as {
  postMessage(message: PrefetchReply, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<PrefetchRequest>) => void) | null;
};
const skipped = new Set<string>();
let stopped = false;

async function run({ files, versions, input }: Extract<PrefetchRequest, { type: "start" }>) {
  performance.setResourceTimingBufferSize?.(4000);
  const bytes = startupFileBytes(files);
  const measuresWire = "transferSize" in PerformanceResourceTiming.prototype;
  /** 実際に回線を通った量。端末に残っていた物なら 0。 */
  const wireBytes = async (url: string, path: string) => {
    if (!measuresWire) return bytes.get(path) ?? 0;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const entry = performance.getEntriesByName(new URL(url, self.location.href).href).at(-1) as PerformanceResourceTiming | undefined;
    return entry ? entry.transferSize : bytes.get(path) ?? 0;
  };
  const load = async (path: string, keep: boolean): Promise<ArrayBuffer | null> => {
    if (stopped || skipped.has(path)) return null;
    scope.postMessage({ type: "begin", path });
    const url = dataUrl(`${DATA_ROOT_URL}${path}`, versions);
    let buffer: ArrayBuffer | null = null;
    try {
      const response = await fetch(url, { priority: "low" } as RequestInit);
      if (response.ok) buffer = await response.arrayBuffer();
    } catch { /* 届かなければ、使う側が自分で取りに行き直す（tileFetch.ts） */ }
    const wire = buffer ? await wireBytes(url, path) : 0;
    const copy = keep && buffer ? buffer.slice(0) : null;
    scope.postMessage({ type: "done", path, buffer, wireBytes: wire }, buffer ? [buffer] : []);
    return copy;
  };
  const listed = (paths: readonly string[]) => paths.map((path): [string, number] => [path, bytes.get(path) ?? 0]);
  const first = startupFirst(input, files);
  const indexPaths = startupIndexes(input);
  scope.postMessage({ type: "list", items: listed([...first, ...indexPaths]), complete: false });
  const indexes = new Map<string, unknown>();
  const queue: (() => Promise<unknown>)[] = [
    ...indexPaths.map((path) => async () => {
      const buffer = await load(path, true);
      if (buffer) try { indexes.set(path, JSON.parse(new TextDecoder().decode(buffer))); } catch { /* 途中で切れた */ }
    }),
    ...first.map((path) => () => load(path, false)),
  ];
  const drain = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await next();
  };
  await Promise.all(Array.from({ length: MAX_IN_FLIGHT * 2 }, drain));
  const plan = startupPlan(input, files, indexes);
  scope.postMessage({ type: "list", items: listed(plan), complete: true });
  queue.push(...plan.map((path) => () => load(path, false)));
  await Promise.all(Array.from({ length: MAX_IN_FLIGHT }, drain));
}

scope.onmessage = ({ data }) => {
  // 終わったら知らせて、ページの側に止めてもらう。
  if (data.type === "start") void run(data).finally(() => scope.postMessage({ type: "finished" }));
  else if (data.type === "skip") skipped.add(data.path);
  else stopped = true;
};
