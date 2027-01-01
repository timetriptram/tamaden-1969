// 遊べるサイトの記録（rideRecord.ts）を、画面の出来事につなぐ。配る版だけで動く。
import { useCallback, useEffect, useRef } from "react";
import { deviceKindStore } from "./deviceBudget.ts";
import { loadSegments, type LoadingStore } from "./loadingProgress.ts";
import {
  addPlayed, createStopWatch, loadingMarks, openVisit, rideDevice, rideSource, saveVisit, screenSize, takeUnsent, type Failure, type Mark, type Visit,
} from "./rideRecord.ts";
import { stopWithinWindow, type RunDirection } from "./runDirection.ts";
import { PUBLIC_BUILD } from "./workVersion.ts";

const TICK_MS = 5000;
const OPT_OUT_KEY = "tamaden1969.rideRecordOff";

/** `?record=off` で開いた端末は、そのあとも数えない（`?record=on` で戻す）。作り手が確かめる端末に使う。 */
function recordingOff(search: string): boolean {
  try {
    const choice = new URLSearchParams(search).get("record");
    if (choice === "off") window.localStorage.setItem(OPT_OUT_KEY, "1");
    if (choice === "on") window.localStorage.removeItem(OPT_OUT_KEY);
    return window.localStorage.getItem(OPT_OUT_KEY) === "1";
  } catch {
    return false;
  }
}

/** 告知の目印を、開いたあとのアドレスから外す。人がアドレスを写して渡したとき、告知から来た事にならないように。 */
function dropFromTag(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("from")) return;
  url.searchParams.delete("from");
  window.history.replaceState(window.history.state, "", url);
}

export function useRideRecord({ loadingStore, buildFailed, riding, centreM, direction }: {
  loadingStore: LoadingStore;
  buildFailed: boolean;
  /** 人が走らせているか。始まりの画のあいだは false。 */
  riding: boolean;
  centreM: number;
  direction: RunDirection;
}) {
  const markRef = useRef<((marks: readonly Mark[]) => void) | null>(null);

  useEffect(() => {
    // 画面の無い Chrome（撮影と検査の道具）は数えない。
    if (!PUBLIC_BUILD || navigator.webdriver || navigator.userAgent.includes("Headless") || recordingOff(window.location.search)) return;
    let storage: Storage;
    try { storage = window.sessionStorage; } catch { return; }
    const homeScreen = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const kind = rideDevice(navigator.userAgent, navigator.maxTouchPoints, homeScreen);
    const opened = openVisit(storage, rideSource(window.location.search, document.referrer, window.location.hostname), Date.now());
    const visit: Visit = opened.visit;
    dropFromTag();

    const size = screenSize(window.screen.width, window.screen.height, window.devicePixelRatio);
    const withScreen = (mark: Mark): readonly Mark[] => {
      const event = mark[0] === "failed" ? mark[1] : mark[0];
      return mark[0] === "open" || mark[0] === "started" || mark[0] === "failed" ? [mark, ["screen", `${event}/${size}`]] : [mark];
    };
    const mark = (marks: readonly Mark[]) => {
      const unsent = takeUnsent(visit, marks.flatMap(withScreen));
      saveVisit(storage, visit, Date.now());
      if (unsent.length > 0) navigator.sendBeacon("/ride", JSON.stringify({ from: visit.from, ...kind, marks: unsent }));
    };
    markRef.current = mark;
    mark(opened.crash ? [["open", ""], ["failed", opened.crash]] : [["open", ""]]);

    let countedAt = performance.now();
    const count = () => {
      const now = performance.now();
      const seconds = (now - countedAt) / 1000;
      countedAt = now;
      mark(visit.started && visit.page === "visible" ? addPlayed(visit, seconds) : []);
    };
    const segmentIds = loadSegments(1).map((segment) => segment.id);
    let lastSegment: string | null = null;
    const onLoading = () => {
      const { segment } = loadingStore.get();
      if (visit.started) return;
      if (segment !== null) {
        // 区間の中の進みでも呼ばれるので、区間が替わったときだけ見る。
        if (segment !== lastSegment) mark(loadingMarks(segmentIds, segment));
        lastSegment = segment;
        return;
      }
      countedAt = performance.now();
      visit.started = true;
      const backend = (window as Window & { __tamadenRendererBackend?: string }).__tamadenRendererBackend ?? "";
      mark([["started", `${backend}/${deviceKindStore.get().kind}`]]);
    };
    const onVisibility = () => {
      count();
      // 閉じるときは、pagehide のあとに「隠れた」が来る。
      if (visit.page !== "left") visit.page = document.visibilityState === "hidden" ? "hidden" : "visible";
      saveVisit(storage, visit, Date.now());
    };
    const onPageHide = () => {
      count();
      visit.page = "left";
      saveVisit(storage, visit, Date.now());
    };
    const onPageShow = () => {
      countedAt = performance.now();
      visit.page = document.visibilityState === "hidden" ? "hidden" : "visible";
      saveVisit(storage, visit, Date.now());
    };
    const timer = window.setInterval(count, TICK_MS);
    const unsubscribe = loadingStore.subscribe(onLoading);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      markRef.current = null;
      window.clearInterval(timer);
      unsubscribe();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [loadingStore]);

  const watchRef = useRef<ReturnType<typeof createStopWatch> | null>(null);
  useEffect(() => {
    const watch = (watchRef.current ??= createStopWatch());
    if (!riding) { watch.forget(); return; }
    const reached = watch.step({ centreM, direction, stopId: stopWithinWindow(centreM, direction)?.stop.id ?? null });
    if (reached) markRef.current?.([reached]);
  }, [riding, centreM, direction]);

  const recordFailure = useCallback((failure: Failure) => markRef.current?.([["failed", failure]]), []);
  useEffect(() => { if (buildFailed) recordFailure("build"); }, [buildFailed, recordFailure]);
  /** 人が年代を替えた。始まりの画が替えたときは呼ばない。 */
  const recordYearSwitch = useCallback(() => markRef.current?.([["year", "switched"]]), []);
  return { recordFailure, recordYearSwitch };
}
