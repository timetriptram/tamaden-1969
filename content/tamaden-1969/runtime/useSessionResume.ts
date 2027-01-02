// 落ちたあとに同じ所から乗り直す（sessionResume.ts）。React の側のつなぎ。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { RuntimeControls } from "./runtimeControls.ts";
import type { CameraMode } from "./cameraControls.ts";
import { chosenCameraMode } from "./doorView.ts";
import type { RunDirection } from "./runDirection.ts";
import { deviceKindStore, noteQualityTrial, type DeviceKind } from "./deviceBudget.ts";
import { RESTART_GIVE_UP_MS, afterPaint, loadAfresh, openAgain } from "./pageRestart.ts";
import { clearResume, forgetDeviceLoss, prepareDeviceLostReload, saveResume, type ResumeState } from "./sessionResume.ts";

/** 書く間隔。落ちたときに失うのは、長くてもこの間に走った分。 */
const SAVE_INTERVAL_MS = 3000;

export function useSessionResume(options: {
  controlsRef: RefObject<RuntimeControls>;
  resume: ResumeState | null;
  scenarioId: string;
  worldLifecycle: string;
  warpToStop: (distance_m: number) => void;
  changeDirection: (direction: RunDirection) => void;
  changeCamera: (mode: CameraMode) => void;
}) {
  const { controlsRef, resume, scenarioId, worldLifecycle, warpToStop, changeDirection, changeCamera } = options;
  const scenarioRef = useRef(scenarioId);
  useEffect(() => { scenarioRef.current = scenarioId; }, [scenarioId]);
  const reloadingRef = useRef(false);
  const appliedRef = useRef(resume === null);

  const current = useCallback(() => {
    const controls = controlsRef.current;
    return {
      scenarioId: scenarioRef.current,
      distance_m: controls.sim.distance,
      direction: controls.sim.direction,
      cameraMode: chosenCameraMode(controls.cameraMode, controls.doorReturn),
      saved_ms: Date.now(),
    };
  }, [controlsRef]);

  // 戻す。年代が揃ってから（URL の指定と同じ道で替わる、useEditionChange）。
  useEffect(() => {
    if (appliedRef.current || !resume || worldLifecycle !== "ready") return;
    if (scenarioId !== resume.scenarioId) return;
    appliedRef.current = true;
    changeDirection(resume.direction);
    warpToStop(resume.distance_m);
    // 点検（review）には戻さない。走るための画面ではないので、追尾で始める。
    if (resume.cameraMode !== "review") changeCamera(resume.cameraMode as CameraMode);
  }, [resume, scenarioId, worldLifecycle, warpToStop, changeDirection, changeCamera]);

  // 走っているあいだ書く。普通に閉じたら消す。
  //
  // 隠れたとき（スリープ・ほかのアプリへの切り替え）は、その場で書く。iOS は裏に回した
  // ページをメモリのために捨て、起こしたときに読み直す。そのとき戻す先が、隠れる直前の
  // 位置になるように（2026-12-03）。消すのは、見えているあいだに来た pagehide（人が
  // 読み直した・閉じた）だけ。裏に回ったあとに来た pagehide で消すと、捨てられて読み
  // 直したときに渋谷の始発へ戻る。
  //
  // 読み直す・閉じるときは、pagehide のあとに「隠れた」が来る。消したあとはもう書かない
  // （書くと、人が読み直したのに戻ってしまう）。戻る・進むでページがそのまま戻った
  // （pageshow）ら、また書く。
  useEffect(() => {
    let storage: Storage;
    try { storage = window.sessionStorage; } catch { return; }
    let leaving = false;
    const save = () => {
      if (leaving || !appliedRef.current || reloadingRef.current) return;
      saveResume(storage, current());
    };
    const timer = window.setInterval(save, SAVE_INTERVAL_MS);
    // 隠れている間に捨てられても、落ちたとはみなさない（deviceBudget.ts の試しの段）。開き直している間は触らない。
    const noteShown = (shown: boolean) => { if (!reloadingRef.current) noteQualityTrial(storage, shown); };
    const onVisibility = () => {
      const hidden = document.visibilityState === "hidden";
      if (hidden) save();
      if (!leaving) noteShown(!hidden);
    };
    const onPageHide = () => {
      if (reloadingRef.current || document.visibilityState === "hidden") return;
      leaving = true;
      clearResume(storage);
      noteShown(false);
    };
    const onPageShow = () => { leaving = false; noteShown(document.visibilityState !== "hidden"); };
    // 開き直してすぐほかのアプリへ移ると、始めから隠れている。「隠れた」の知らせは来ないので、ここで見る。
    noteShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [current]);

  // 読み込みの画面で画質を選び直したときも、自動の乗り直しを、また1回使えるようにする。
  useEffect(() => {
    let { kind } = deviceKindStore.get();
    return deviceKindStore.subscribe(() => {
      const next = deviceKindStore.get().kind;
      if (next === kind) return;
      kind = next;
      try { forgetDeviceLoss(window.sessionStorage); } catch { /* 置き場が使えない */ }
    });
  }, []);

  const [restarting, setRestarting] = useState(false);
  /** 開き直している間に GPU も失ったとき、開き直せなかったら知らせを出す。知らせは1度しか来ないので、取っておく。 */
  const lostMeanwhileRef = useRef<(() => void) | null>(null);
  /**
   * 「再起動中」の字を出してから、ページを開き直す。記録は呼ぶ前に書き終えておく（ここから先は書かない・消さない）。
   * 開き直せずにまだ居るときは、移動をやめ、字を消して元の画面へ戻す。黙って待たせ続けない。
   */
  const restart = useCallback((stayed?: () => void, open: (location: Location) => void = openAgain) => {
    reloadingRef.current = true;
    setRestarting(true);
    afterPaint(() => open(window.location));
    window.setTimeout(() => {
      window.stop();
      reloadingRef.current = false;
      stayed?.();
      // リセットで下ろした印を立て直す。まだ同じ段で乗っている。
      try { noteQualityTrial(window.sessionStorage, document.visibilityState !== "hidden"); } catch { /* 置き場が使えない */ }
      setRestarting(false);
      lostMeanwhileRef.current?.();
      lostMeanwhileRef.current = null;
    }, RESTART_GIVE_UP_MS);
  }, []);

  /** 戻す先。まだ戻す前なら、持っている戻す先をそのまま持ち越す。 */
  const place = useCallback(
    () => (appliedRef.current || !resume ? current() : { ...resume, saved_ms: Date.now() }),
    [current, resume],
  );

  /** GPU を失った。開き直すなら true。開き直せなかったら `stayed` を呼ぶ。 */
  const restartAfterDeviceLoss = useCallback((stayed: () => void) => {
    // もう開き直している。ここで場所を書くと、リセットなのに戻ってしまう。
    if (reloadingRef.current) {
      lostMeanwhileRef.current = stayed;
      return true;
    }
    let storage: Storage;
    try { storage = window.sessionStorage; } catch { return false; }
    if (!prepareDeviceLostReload(storage, place(), Date.now())) return false;
    restart(stayed);
    return true;
  }, [place, restart]);

  /** 描画が止まった知らせから、人が押して同じ所へ開き直す。閉じたのではないので、書いた所を消さない。 */
  const restartHere = useCallback((stayed?: () => void) => {
    try { saveResume(window.sessionStorage, place()); } catch { /* 戻せないだけ */ }
    restart(stayed);
  }, [place, restart]);

  /** 走り出したあとに画質を替える。描画の設定は読み込みで決まるので、同じ所へ開き直す（deviceBudget.ts）。 */
  const restartWithQuality = useCallback((kind: DeviceKind) => {
    const putBack = deviceKindStore.chooseForReload(kind);
    // 画質が替われば、GPU を失った前の記録は当てはまらない。自動の乗り直しを、また1回使えるようにする。
    const to = place();
    try { clearResume(window.sessionStorage); saveResume(window.sessionStorage, to); } catch { /* 戻せないだけ */ }
    restart(putBack);
  }, [place, restart]);

  /** リセット。始発から乗り直す。 */
  const restartFromStart = useCallback(() => {
    try {
      clearResume(window.sessionStorage);
      noteQualityTrial(window.sessionStorage, false);
    } catch { /* 置き場が使えなければ、もともと書けていない */ }
    restart();
  }, [restart]);

  /**
   * 場面を組めなかったあとの「読み直す」。落ちたあとの乗り直しだったなら、その続きへ。初めて開いた人の記録は消す
   * （残すと乗り直しとみなされ、始まりの画とガイドが出ない）。
   */
  const retryAfterFailure = useCallback(() => {
    try {
      if (resume) saveResume(window.sessionStorage, { ...resume, saved_ms: Date.now() });
      else clearResume(window.sessionStorage);
      // 通信が切れただけかもしれないので、選んだ画質は替えない。軽い段は、この画面のボタンで選べる。
      noteQualityTrial(window.sessionStorage, false);
    } catch { /* 戻せないだけ */ }
    restart(undefined, loadAfresh);
  }, [resume, restart]);

  return { restarting, restartAfterDeviceLoss, restartHere, restartWithQuality, restartFromStart, retryAfterFailure };
}
