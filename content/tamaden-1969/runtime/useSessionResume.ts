// 落ちたあとに同じ所から乗り直す（sessionResume.ts）。React の側のつなぎ。
import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { RuntimeControls } from "./runtimeControls.ts";
import type { CameraMode } from "./cameraControls.ts";
import { chosenCameraMode } from "./doorView.ts";
import type { RunDirection } from "./runDirection.ts";
import { clearQualityTrial, deviceKindStore, type DeviceKind } from "./deviceBudget.ts";
import { clearResume, prepareDeviceLostReload, saveResume, type ResumeState } from "./sessionResume.ts";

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
    const onVisibility = () => { if (document.visibilityState === "hidden") save(); };
    const onPageHide = () => {
      if (reloadingRef.current || document.visibilityState === "hidden") return;
      leaving = true;
      clearResume(storage);
      clearQualityTrial(storage);
    };
    const onPageShow = () => { leaving = false; };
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

  /** GPU を失った。読み直すなら true（もう読み直しを始めている）。 */
  const reloadAfterDeviceLoss = useCallback(() => {
    let storage: Storage;
    try { storage = window.sessionStorage; } catch { return false; }
    // まだ戻す前なら、戻す先をそのまま持ち越す。
    const state = appliedRef.current || !resume ? current() : { ...resume, saved_ms: Date.now() };
    if (!prepareDeviceLostReload(storage, state, Date.now())) return false;
    reloadingRef.current = true;
    window.location.reload();
    return true;
  }, [current, resume]);

  /** 描画が止まった知らせから、人が押して同じ所へ読み直す。閉じたのではないので、書いた所を消さない。 */
  const reloadAndContinue = useCallback(() => {
    try { saveResume(window.sessionStorage, appliedRef.current || !resume ? current() : { ...resume, saved_ms: Date.now() }); } catch { /* 戻せないだけ */ }
    reloadingRef.current = true;
    window.location.reload();
  }, [current, resume]);

  /** 走り出したあとに画質を替える。描画の設定は読み込みで決まるので、同じ所へ読み直す（deviceBudget.ts）。 */
  const reloadWithQuality = useCallback((kind: DeviceKind) => {
    deviceKindStore.chooseForReload(kind);
    reloadAndContinue();
  }, [reloadAndContinue]);

  return { reloadAfterDeviceLoss, reloadAndContinue, reloadWithQuality };
}
