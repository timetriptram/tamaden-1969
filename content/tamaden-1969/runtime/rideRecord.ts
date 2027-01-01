// 遊べるサイトで数える事（どこから来たか・動いたか・何分遊んだか・どこまで乗ったか）。
//
// 数えるのは件数だけ。1回の訪問で同じ事は1度だけ送り、受ける側（site/functions/ride.ts）は「日・来た所・端末・出来事」
// ごとの数に1を足す。人や訪問を見分ける番号は作らず、送らない。だから「3分より長く遊んだ人のうち何人が大橋に着いたか」の
// ような、出来事どうしの掛け合わせは分からない。
// 何分・どこまでは、閉じるときにまとめて送らず、届いたところで送る。iPhone がページを落とすと、閉じる知らせは来ない。
//
// 送る側と受ける側が同じ言葉を使うよう、言葉はここに1つだけ置く。three.js にも道のデータにも依存しない。
import type { RunDirection } from "./runDirection.ts";

/** 遊んだ時間の区切り [分]。走り出せる画面が出てから、画面が見えていた時間で数える。 */
export const MINUTE_MARKS = [1, 3, 5, 10, 20, 30, 60] as const;

export const DEVICES = ["iphone", "ipad", "android-phone", "android-tablet", "mac", "windows", "other"] as const;
export type Device = (typeof DEVICES)[number];
/** `in-app` は X や LINE などの中で開く画面、`home-screen` はホーム画面に置いたアイコンから開いた画面。 */
export const BROWSERS = ["safari", "chrome", "edge", "firefox", "samsung", "in-app", "home-screen", "other"] as const;
export type Browser = (typeof BROWSERS)[number];

/**
 * うまくいかなかった事。`build` は場面を組めなかった、`drawing` は途中で描けなくなった、`crash-…` は画面が見えている
 * あいだにページが落ちて読み直された（読み込みの間か、走り出してからか）。裏に回っているあいだに捨てられたのは数えない。
 */
export const FAILURES = ["build", "drawing", "crash-loading", "crash-riding"] as const;
export type Failure = (typeof FAILURES)[number];

/**
 * 読み込みの区切り（loadingProgress.ts の区間の名前、起こる順）。その区間に入ったところで数えるので、次の区切りとの差が、
 * その間に閉じた（か落ちた）数になる。`town` が済むと幕が開き、`started` を数える。
 */
export const LOADING_MARKS = ["base", "train", "frame", "town"] as const;

/**
 * 数える出来事。`started` の値は描き方と段（webgpu/phone など）、`loading` は読み込みの区切り、`stop` は向きと停留場
 * （outbound/ohashi など）、`screen` は開いた・走り出した・うまくいかなかった事と、その画面の大きさ（open/375x812@3 など）。件数は出来事ごとに別なので、
 * どの大きさの端末で落ちたかを見るには、大きさと出来事を1つの値にしておく。
 */
export type MarkKind = "open" | "loading" | "started" | "failed" | "minutes" | "stop" | "year" | "screen";
export type Mark = readonly [kind: MarkKind, value: string];

export interface RideMessage {
  from: string;
  device: Device;
  browser: Browser;
  marks: readonly Mark[];
}

/** 受けてよい値。決まった言葉のほかは受けない。 */
const VALUE_RULES: Readonly<Record<MarkKind, RegExp>> = {
  open: /^$/,
  loading: new RegExp(`^(${LOADING_MARKS.join("|")})$`),
  started: /^(webgpu|webgl2)\/(light|phone|tablet|pc)$/,
  failed: new RegExp(`^(${FAILURES.join("|")})$`),
  minutes: new RegExp(`^(${MINUTE_MARKS.join("|")})$`),
  stop: /^(outbound|inbound)\/[a-z0-9-]{1,40}$/,
  year: /^switched$/,
  screen: new RegExp(`^(open|started|${FAILURES.join("|")})/\\d{2,5}x\\d{2,5}@\\d{1,2}(\\.\\d{1,2})?$`),
};
/** 告知ごとの目印（?from=x）か、直前のサイトの名前。目印には点が入らないので、見分けられる。空は分からない。 */
const FROM_RULE = /^[a-z0-9.-]{0,80}$/;
const MARKS_PER_MESSAGE = 8;

/** 届いた物が決まりどおりなら返す。どこか1つでも外れていれば null。 */
export function readRideMessage(value: unknown): RideMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const { from, device, browser, marks } = value as Record<string, unknown>;
  if (typeof from !== "string" || !FROM_RULE.test(from)) return null;
  if (!DEVICES.some((item) => item === device) || !BROWSERS.some((item) => item === browser)) return null;
  if (!Array.isArray(marks) || marks.length === 0 || marks.length > MARKS_PER_MESSAGE) return null;
  const known = marks.every((mark: unknown) => Array.isArray(mark) && mark.length === 2
    && typeof mark[0] === "string" && Object.hasOwn(VALUE_RULES, mark[0])
    && typeof mark[1] === "string" && VALUE_RULES[mark[0] as MarkKind].test(mark[1]));
  return known ? { from, device: device as Device, browser: browser as Browser, marks: marks as Mark[] } : null;
}

/** 来た所。告知の目印があればそれ、無ければ直前のサイトの名前（ページの名前は取らない）。自分のサイトは空。 */
export function rideSource(search: string, referrer: string, ownHost: string): string {
  const tag = new URLSearchParams(search).get("from")?.toLowerCase() ?? "";
  if (/^[a-z0-9-]{1,24}$/.test(tag)) return tag;
  try {
    const { hostname } = new URL(referrer);
    return hostname !== ownHost && FROM_RULE.test(hostname) ? hostname : "";
  } catch {
    return "";
  }
}

/**
 * 端末の画面（窓ではない）の大きさ。CSS の px で、短い辺を先に書く（持つ向きで変わらないように）。@ の後は画素比。
 * iPhone は機種を名乗らないので、どの世代で動かないかを見る手がかりにする（2027-01-01 作者）。
 */
export function screenSize(width_px: number, height_px: number, pixelRatio: number): string {
  const [short, long] = [Math.round(width_px), Math.round(height_px)].sort((a, b) => a - b);
  return `${short}x${long}@${Math.round(pixelRatio * 100) / 100}`;
}

/** 端末とブラウザの大まかな種類。機種の名前や版は、人の見分けに近づくので取らない。 */
export function rideDevice(userAgent: string, touchPoints: number, homeScreen: boolean): { device: Device; browser: Browser } {
  const has = (pattern: RegExp) => pattern.test(userAgent);
  // iPad の Safari は Mac を名乗る。指で触れる Mac は無いので、指の数で分ける。
  const device: Device = has(/iPhone|iPod/) ? "iphone"
    : has(/iPad/) || (has(/Macintosh/) && touchPoints > 1) ? "ipad"
      : has(/Android/) ? (has(/Mobile/) ? "android-phone" : "android-tablet")
        : has(/Macintosh/) ? "mac" : has(/Windows/) ? "windows" : "other";
  const apple = device === "iphone" || device === "ipad";
  const browser: Browser = homeScreen ? "home-screen"
    : has(/\bLine\/|FBA[NV]|FB_IAB|Instagram|Twitter|; wv\)/) || (apple && !has(/Safari\//)) ? "in-app"
      : has(/Edg/) ? "edge" : has(/FxiOS|Firefox/) ? "firefox" : has(/SamsungBrowser/) ? "samsung"
        : has(/CriOS|Chrome/) ? "chrome" : has(/Safari/) ? "safari" : "other";
  return { device, browser };
}

/**
 * 1回の訪問。タブの中（sessionStorage）だけに置き、送らない。読み直しても、同じ事を2度数えないために持つ。
 * `page` は最後に見えていた様子で、見えているまま次に開かれたら、閉じずに落ちたということ。
 */
export interface Visit {
  from: string;
  sent: string[];
  playedS: number;
  page: "visible" | "hidden" | "left";
  started: boolean;
  savedMs: number;
}

/** これより間が空いたら、同じタブでも新しい訪問に数える。 */
export const VISIT_GAP_MS = 30 * 60 * 1000;
export const VISIT_KEY = "tamaden:ride-record";
type Store = Pick<Storage, "getItem" | "setItem">;

export function saveVisit(storage: Store, visit: Visit, nowMs: number): void {
  visit.savedMs = nowMs;
  try { storage.setItem(VISIT_KEY, JSON.stringify(visit)); } catch { /* 覚えられなければ、読み直しを新しい訪問に数えるだけ */ }
}

/** 開いたとき。続きなら、前が落ちて終わっていたかも返す。 */
export function openVisit(storage: Store, from: string, nowMs: number): { visit: Visit; crash: Failure | null } {
  let before: Visit | null = null;
  try { before = JSON.parse(storage.getItem(VISIT_KEY) ?? "null") as Visit | null; } catch { /* 読めなければ新しい訪問 */ }
  if (!before || !Array.isArray(before.sent) || !(nowMs - before.savedMs <= VISIT_GAP_MS)) {
    return { visit: { from, sent: [], playedS: 0, page: "visible", started: false, savedMs: nowMs }, crash: null };
  }
  const crash = before.page !== "visible" ? null : before.started ? "crash-riding" : "crash-loading";
  return { visit: { ...before, page: "visible", started: false }, crash };
}

/**
 * この訪問でまだ数えていない物だけを残し、数えた事にする。走り出したのは、画質を替えて読み直しても1度だけ（段は、
 * 初めに走り出したときの物）。値ごとに数えると、開いた数より多くなり、走り出せなかった訪問が隠れる。画面の大きさも、
 * 画面をまたいで窓を移しても、1つの出来事に1度だけ。
 */
export function takeUnsent(visit: Visit, marks: readonly Mark[]): Mark[] {
  return marks.filter((mark) => {
    const [kind, value] = mark;
    const key = mark.join(":");
    const once = kind === "started" ? "started:" : kind === "screen" ? `screen:${value.split("/")[0]}/` : null;
    if (visit.sent.some((sent) => sent === key || (once !== null && sent.startsWith(once)))) return false;
    visit.sent.push(key);
    return true;
  });
}

/** いま入っている区間までに通った区切り。短い区間の知らせを取りこぼしても抜けないよう、手前の分も返す。 */
export function loadingMarks(segmentIds: readonly string[], current: string): Mark[] {
  const at = segmentIds.indexOf(current);
  return LOADING_MARKS.filter((id) => at >= 0 && segmentIds.indexOf(id) <= at).map((id) => ["loading", id] as const);
}

/** 時計が止まっていた（スリープなど）とみなす長さ [s]。それより長い間は足さない。 */
export const LONGEST_TICK_S = 15;
/** 見えていた時間を足し、越えた区切りを返す。 */
export function addPlayed(visit: Visit, seconds: number): Mark[] {
  if (seconds > 0 && seconds <= LONGEST_TICK_S) visit.playedS += seconds;
  return MINUTE_MARKS.filter((minutes) => visit.playedS >= minutes * 60).map((minutes) => ["minutes", String(minutes)] as const);
}

/** 続けて走ったのではなく、移った（停留場への移動・乗り直し）とみなす離れ [m]。早送りの8倍でも、画面の1回の更新では約 20 m。 */
const JUMP_M = 60;

/**
 * 走って届いた停留場を見る。止まらずに通り過ぎても、届いたと数える。停留場へ直に移ったときは、いちど範囲を出るまで数えない。
 * `stopId` は、いま扉の開く範囲に入っている停留場（runDirection.ts の stopWithinWindow）。
 */
export function createStopWatch() {
  let last: { centreM: number; direction: RunDirection } | null = null;
  let placedAt: string | null = null;
  return {
    step(now: { centreM: number; direction: RunDirection; stopId: string | null }): Mark | null {
      const jumped = !last || last.direction !== now.direction || Math.abs(now.centreM - last.centreM) > JUMP_M;
      last = { centreM: now.centreM, direction: now.direction };
      if (jumped) placedAt = now.stopId;
      if (now.stopId === null) placedAt = null;
      if (now.stopId === null || now.stopId === placedAt) return null;
      return ["stop", `${now.direction > 0 ? "outbound" : "inbound"}/${now.stopId}`];
    },
    /** 始まりの画のあいだなど、人が走らせていないとき。 */
    forget() { last = null; },
  };
}
