/// <reference types="vite/client" />
// 起動の先取り。街のデータを、開いた直後から裏で取っておく（2026-12-26 作者）。
//
// 前は、街の大きなデータを取りに行くのが、電車を組み立て終わってからだった。スマホ相当（CPU を4倍遅く、
// 4G 9 Mbps）で開いてから約25秒後で、それまで回線はほとんど空いていた。組み立ては本体の処理を長く塞ぐので、
// 取りに行くのは Worker に任せ（startupPrefetchWorker.ts）、届いた中身をここで預かって、使う所
// （tileFetch.ts・compressedTextures.ts）へ1度だけ渡す。
//
// 渡せない物（先取りの外、まだ始めていない、届かなかった）は null を返し、使う側が今までどおり自分で読む。
// Worker の無い環境でも同じ。だから、ここが働かなくても起動は変わらない。

import { registerLastingPageResume, type PageResumeTarget } from "./pageResume.ts";
import { DATA_ROOT_URL, DATA_VERSIONS, type DataVersions } from "./dataUrl.ts";
import type { StartupFiles, StartupPlanInput } from "./startupPlan.ts";

export type PrefetchRequest =
  | { type: "start"; files: StartupFiles; versions: DataVersions; input: StartupPlanInput }
  | { type: "skip"; path: string }
  | { type: "stop" };
export type PrefetchReply =
  | { type: "finished" }
  | { type: "list"; items: [path: string, bytes: number][]; complete: boolean }
  | { type: "begin"; path: string }
  | { type: "done"; path: string; buffer: ArrayBuffer | null; wireBytes: number };

export interface PrefetchPort {
  post(message: PrefetchRequest): void;
}

interface Entry {
  bytes: number;
  state: "queued" | "begun" | "done";
  buffer: ArrayBuffer | null;
  wireBytes: number;
  waiting: ((buffer: ArrayBuffer | null) => void) | null;
  taken: boolean;
  /** 読んでいる途中でスリープをまたいだ。返らないかもしれないので、これから使う側は待たない。 */
  doubtful: boolean;
}

/** 通信量。`totalBytes` は、読む物が出揃うまで null。 */
export interface StartupTraffic { doneBytes: number; totalBytes: number | null; finished: boolean }

/** 最初の一覧を待つ上限。Worker が動かないときに、起動を止めない。 */
export const PREFETCH_LIST_WAIT_MS = 3_000;
/** 途中まで届いている物を待つ上限。過ぎたら、使う側が自分で読む（tileFetch.ts の打ち切りと同じ長さ）。 */
export const PREFETCH_ITEM_WAIT_MS = 30_000;

export function createStartupPrefetch(port: PrefetchPort) {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let listComplete = false;
  let ended = false;
  let openList = () => {};
  const listed = new Promise<void>((resolve) => { openList = resolve; });
  const listTimer = setTimeout(openList, PREFETCH_LIST_WAIT_MS);
  const changed = () => listeners.forEach((listener) => listener());

  const receive = (message: PrefetchReply) => {
    if (message.type === "finished") return;
    if (message.type === "list") {
      for (const [path, bytes] of message.items) {
        if (!entries.has(path)) entries.set(path, { bytes, state: "queued", buffer: null, wireBytes: 0, waiting: null, taken: false, doubtful: false });
      }
      listComplete ||= message.complete;
      clearTimeout(listTimer);
      openList();
    } else {
      const entry = entries.get(message.path);
      if (!entry) return;
      if (message.type === "begin") entry.state = "begun";
      else {
        entry.state = "done";
        entry.wireBytes = message.wireBytes;
        if (entry.waiting) entry.waiting(message.buffer);
        // 閉じたあとに届いて、誰も待っていない物は持たない。
        else if (!ended && !entry.taken) entry.buffer = message.buffer;
        entry.waiting = null;
      }
    }
    changed();
  };

  /** 先取りした中身。1度だけ渡す。先取りに無ければ null（使う側が自分で読む）。 */
  const take = async (url: string, waitMs = PREFETCH_ITEM_WAIT_MS): Promise<ArrayBuffer | null> => {
    if (ended || !url.startsWith(DATA_ROOT_URL)) return null;
    await listed;
    const path = url.slice(DATA_ROOT_URL.length);
    const entry = entries.get(path);
    if (!entry || entry.taken || ended) return null;
    entry.taken = true;
    if (entry.state === "done") {
      const { buffer } = entry;
      entry.buffer = null;
      return buffer;
    }
    if (entry.state === "queued") {
      // まだ始めていない。後ろの順番を待つより、使う側が今すぐ読む方が早い。通信量は、使う側の分として数える。
      port.post({ type: "skip", path });
      return null;
    }
    if (entry.doubtful) { entry.state = "queued"; return null; }
    return new Promise((resolve) => {
      const timer = setTimeout(() => letGo(entry), waitMs);
      entry.waiting = (buffer) => { clearTimeout(timer); resolve(buffer); };
    });
  };

  /** 待っている使う側に、自分で読んでもらう。 */
  const letGo = (entry: Entry) => {
    const { waiting } = entry;
    if (!waiting) return;
    entry.waiting = null;
    entry.state = "queued";
    waiting(null);
    changed();
  };

  /**
   * スリープから戻ったとき。iOS は、隠れる前に出した要求を、成功も失敗もさせないまま残すことがある（pageResume.ts）。
   * 写真（compressedTextures.ts）には打ち切りが無いので、待たせたままだと、その層の読み込みが止まる。
   */
  const resumed = () => {
    for (const entry of entries.values()) {
      if (entry.state !== "begun") continue;
      if (entry.waiting) letGo(entry);
      else entry.doubtful = true;
    }
  };

  /** 読み込みの画面を閉じるとき。始めていない物はやめ、使われなかった物は手放す。 */
  const end = () => {
    if (ended) return;
    ended = true;
    port.post({ type: "stop" });
    clearTimeout(listTimer);
    openList();
    for (const entry of entries.values()) entry.buffer = null;
    changed();
  };

  const traffic = (): StartupTraffic => {
    let doneBytes = 0;
    let restBytes = 0;
    let finished = listComplete;
    for (const entry of entries.values()) {
      if (entry.state === "done") { doneBytes += entry.wireBytes; continue; }
      // 使う側が自分で読む物（taken のまま queued）は、ページの側の分として数える（下の pageWireBytes）。
      if (entry.state === "queued" && entry.taken) continue;
      restBytes += entry.bytes;
      finished = false;
    }
    return { doneBytes, totalBytes: listComplete ? doneBytes + restBytes : null, finished };
  };

  return {
    receive, take, end, resumed, traffic,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

// ---- 読み込みの画面の「通信 8.2 / 18 MB」（2026-12-26 作者：今のバーの下に小さな数字で） ----
// 2026-12-27 に画面から外した（作者「通信の部分はそんな関係ない」）。今は、どこにも出していない。

const MEGABYTE = 1_000_000;
/** 10 MB より小さい間だけ小数を1桁出す。 */
const megabytes = (bytes: number) => (bytes < 9.95 * MEGABYTE ? (bytes / MEGABYTE).toFixed(1) : String(Math.round(bytes / MEGABYTE)));

/** 画面に出す数字。全体の量が分かるまでは空。`pageBytes` は、プログラムなどページの側が読んだ量。 */
export function trafficLabel(traffic: StartupTraffic | null, pageBytes: number, locale: "ja" | "en"): string {
  if (!traffic || traffic.totalBytes === null) return "";
  // 2回目からは、ほとんどが端末に残っている。
  if (traffic.finished && traffic.totalBytes + pageBytes < 0.05 * MEGABYTE) return locale === "ja" ? "保存済み" : "Saved on this device";
  const total = megabytes(traffic.totalBytes + pageBytes);
  if (traffic.finished) return `${total} MB ${locale === "ja" ? "完了" : "done"}`;
  return `${megabytes(traffic.doneBytes + pageBytes)} / ${total} MB`;
}

/** ページの側（Worker の外）で回線を通った量。端末に残っていた物は 0 になる。 */
const pageWireBytes = () => performance.getEntriesByType("resource")
  .reduce((sum, entry) => sum + ((entry as PerformanceResourceTiming).transferSize ?? 0), 0);

const trafficListeners = new Set<() => void>();
export const startupTrafficStore = {
  subscribe(listener: () => void) { trafficListeners.add(listener); return () => { trafficListeners.delete(listener); }; },
  label: (locale: "ja" | "en") => current ? trafficLabel(current.traffic(), pageWireBytes(), locale) : "",
};

type StartupPrefetch = ReturnType<typeof createStartupPrefetch>;
let current: StartupPrefetch | null = null;
const prefetchResume: PageResumeTarget = { resumed(reason) { if (reason === "visible") current?.resumed(); } };

/** 場面を組み始める前に1度だけ呼ぶ。待たない。 */
export function startStartupPrefetch(input: StartupPlanInput): void {
  if (current || typeof Worker === "undefined") return;
  // Worker が立ち上がるまでは、送る物をためておく。
  let worker: Worker | null = null;
  const unsent: PrefetchRequest[] = [];
  const post = (message: PrefetchRequest) => { if (worker) worker.postMessage(message); else unsent.push(message); };
  const prefetch = createStartupPrefetch({ post });
  current = prefetch;
  registerLastingPageResume(prefetchResume);
  prefetch.subscribe(() => trafficListeners.forEach((listener) => listener()));
  // `new Worker(new URL(…, import.meta.url))` の形では、静的に書き出したときに URL が file:// になり動かない。
  void Promise.all([import("./startupPrefetchWorker.ts?worker"), import("virtual:startup-files")]).then(([{ default: PrefetchWorker }, { default: files }]) => {
    worker = new PrefetchWorker();
    worker.onmessage = (event: MessageEvent<PrefetchReply>) => {
      prefetch.receive(event.data);
      // 取りに行く物が無くなった Worker は、残しておいてもメモリを持つだけ（idleStop.ts）。
      if (event.data.type === "finished") worker?.terminate();
    };
    worker.onerror = () => prefetch.end();
    worker.postMessage({ type: "start", files, versions: DATA_VERSIONS, input } satisfies PrefetchRequest);
    for (const message of unsent) worker.postMessage(message);
  }).catch(() => prefetch.end());
}

export const takePrefetched = (url: string, waitMs?: number): Promise<ArrayBuffer | null> => current?.take(url, waitMs) ?? Promise.resolve(null);
export const endStartupPrefetch = () => current?.end();
