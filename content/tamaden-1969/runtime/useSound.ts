"use client";

// 走行音の入り切り。音の器（audioRig.ts）を作り、iOS で音を開け、画面に状態を出す。
// 器は場面ではなくシミュレータに属するので、版を替えても閉じない。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { type AudioRig, createAudioRig, isAppleTouchDevice, pausePlaybackAudioSession, unlockAudioRig } from "./audioRig.ts";
import type { RuntimeControls } from "./runtimeControls.ts";

/** 音を消した事を、同じタブの読み直し（描画が落ちたあとの乗り直し）のあいだ覚えておく鍵。 */
const SILENCED_KEY = "tamaden-1969-silenced";

export function useSound(controlsRef: RefObject<RuntimeControls>) {
  const soundOnRef = useRef(false);
  /** 人がボタンで音を消したか。消した人には、発車や再開で勝手に鳴らさない。 */
  const silencedRef = useRef(false);
  const [soundOn, setSoundOn] = useState(false);
  const [audioContextState, setAudioContextState] = useState<AudioContextState | "idle">("idle");

  useEffect(() => {
    try { silencedRef.current = window.sessionStorage.getItem(SILENCED_KEY) === "1"; } catch { /* 覚えられない環境 */ }
  }, []);

  // Closing the AudioContext is an unmount concern. Keeping it out of the
  // scene effect is what lets sound survive a scenario switch.
  useEffect(() => () => {
    const rig = controlsRef.current.audioRig;
    if (rig && rig.context.state !== "closed") void rig.context.close();
    controlsRef.current.audioRig = null;
  }, [controlsRef]);

  const publishAudioState = useCallback((rig: AudioRig) => {
    setAudioContextState(rig.context.state);
    (window as Window & { __tamadenAudioState?: object }).__tamadenAudioState = {
      enabled: soundOnRef.current,
      contextState: rig.context.state,
      unlocked: rig.unlocked,
      engine: "Web Audio / motor slot tone + cardan gear mesh + cam controller + SME-D brake + rail + compressor",
    };
  }, []);

  const ensureAudioRig = useCallback(() => {
    if (!controlsRef.current.audioRig) {
      const created = createAudioRig();
      controlsRef.current.audioRig = created;
      created.context.addEventListener("statechange", () => publishAudioState(created));
    }
    return controlsRef.current.audioRig;
  }, [controlsRef, publishAudioState]);

  // 音の器は読み込みのあいだに作っておく。最初の new AudioContext() は
  // ブラウザが音の出口を開けるので約85 ms掛かり、発車の操作の中で作ると走り出しが
  // 止まっていた。操作の外で作った AudioContext は suspended のまま待ち、発車の
  // 操作で unlockAudioRig が開ける（iPhone で音を開ける手順はそのまま）。
  // iPhone・iPadでは先に作らない。操作の外で作った AudioContext は
  // 音声セッションが環境音のまま決まり、あとの操作で resume() しても鳴らなかった
  // （iPadのSafariで無音）。発車の操作の中で作る、iPhone の実機で確かめた手順に戻す。
  useEffect(() => {
    if (isAppleTouchDevice()) return;
    const timer = window.setTimeout(() => { ensureAudioRig(); }, 0);
    return () => window.clearTimeout(timer);
  }, [ensureAudioRig]);

  const setSoundEnabled = useCallback(async (enabled: boolean) => {
    const rig = ensureAudioRig();
    // 先にONにしてから resume() する。iOSでは操作の外からの resume() が
    // 次の操作まで保留されるので、それを待つと無音のままONにならない。
    // 保留されても、下の操作の監視が次の pointerup・click で開ける。
    soundOnRef.current = enabled;
    setSoundOn(enabled);
    if (enabled) unlockAudioRig(rig);
    else pausePlaybackAudioSession();
    rig.master.gain.setTargetAtTime(enabled ? 0.95 : 0, rig.context.currentTime, 0.025);
    rig.low.gain.setTargetAtTime(enabled ? 0.95 : 0, rig.context.currentTime, 0.025);
    if (!enabled) {
      await new Promise((resolve) => window.setTimeout(resolve, 110));
      if (!soundOnRef.current && rig.context.state === "running") await rig.context.suspend();
    }
    publishAudioState(rig);
  }, [ensureAudioRig, publishAudioState]);

  // iPhoneで音を開ける。主幹制御器はタッチの pointerdown で
  // 走り出させるが、iOSはそれを音声開始の操作と認めない。そこで同じタッチの
  // pointerup（や click・keydown）で開け直す。着信・画面ロック・別アプリから
  // 戻ったとき（"interrupted"）も、次の操作で戻る。
  useEffect(() => {
    const onGesture = () => {
      const rig = controlsRef.current.audioRig;
      if (!rig || !soundOnRef.current || rig.context.state === "closed") return;
      if (rig.context.state !== "running" || !rig.unlocked) unlockAudioRig(rig);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const rig = controlsRef.current.audioRig;
      if (rig && soundOnRef.current && rig.context.state !== "running" && rig.context.state !== "closed") {
        void rig.context.resume().catch(() => undefined);
      }
    };
    const gestures = ["pointerup", "touchend", "click", "keydown"] as const;
    gestures.forEach((type) => window.addEventListener(type, onGesture, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      gestures.forEach((type) => window.removeEventListener(type, onGesture, { capture: true }));
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [controlsRef]);

  const toggleSound = useCallback(() => {
    silencedRef.current = soundOnRef.current;
    try { window.sessionStorage.setItem(SILENCED_KEY, silencedRef.current ? "1" : "0"); } catch { /* 覚えられなくても、今は消える */ }
    return setSoundEnabled(!soundOnRef.current);
  }, [setSoundEnabled]);
  /** 走り出すときに音を入れる。人が消していれば、消えたまま。 */
  const startSound = useCallback(() => {
    if (!soundOnRef.current && !silencedRef.current) void setSoundEnabled(true);
  }, [setSoundEnabled]);
  /** 音が入っているか。描き直しを待たずに読む。 */
  const isSoundOn = useCallback(() => soundOnRef.current, []);

  return { soundOn, audioContextState, setSoundEnabled, startSound, toggleSound, isSoundOn };
}
