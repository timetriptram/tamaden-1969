"use client";

// 版の切り替え。いまの版と、切り替えの状態（unloading → disposed → loading → ready）、
// URL で選んだ版、LOD2 で描く範囲、照合の層を持つ。
// 場面の中の切り替えそのものは createScene の changeEdition と editionChange.ts。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { createScene } from "./createScene.ts";
import { writeWorldDataset } from "./frameLoop.ts";
import { modernLandmarkProfile, type ModernLandmarkProfile } from "./corridorFabric";
import {
  DEFAULT_SCENARIO_ID,
  canSelectScenario,
  preserveRuntimeState,
  scenarioProfile,
  worldSwapLifecycle,
  type ScenarioId,
  type WorldLifecycleState,
} from "./scenarioRuntime";
import type { RuntimeControls } from "./runtimeControls.ts";

/** `resumeScenarioId`：落ちる前に乗っていた年代（sessionResume.ts）。URL の指定があればそちらを取る。 */
export function useEditionChange(controlsRef: RefObject<RuntimeControls>, canvasRef: RefObject<HTMLCanvasElement | null>, resumeScenarioId?: string) {
  const worldSwapTokenRef = useRef(0);
  /** もう頼んだ年代。画面へ出る前に同じ年代を重ねて頼むと、替わる物が無いまま「読み込み中」で止まるので、受けない（景色を続けてタップしたとき）。 */
  const requestedRef = useRef<ScenarioId | null>(null);
  // Set by the scene effect, read by the world-swap effect below. A ref rather
  // than state because swapping the world must not re-render the component -
  // that is the loop the edition-change rework is getting out of.
  const changeEditionRef = useRef<((id: ScenarioId, paced?: boolean) => ReturnType<typeof scenarioProfile>) | null>(null);
  const setReviewLayerRef = useRef<((kind: string, visible: boolean) => void) | null>(null);
  const [reviewLayers, setReviewLayers] = useState<Record<string, boolean>>({
    terrain: true, streets: true, buildings: true, elevated: true, authored: true,
    // OSM参照は既定でオフ。読むのは初めて点けたときで、走行には要らない。
    osm: false,
  });
  const [scenarioId, setScenarioId] = useState<ScenarioId>(DEFAULT_SCENARIO_ID);
  const [worldLifecycle, setWorldLifecycle] = useState<WorldLifecycleState>("idle");

  useEffect(() => {
    const parameters = new URLSearchParams(window.location.search);
    // 開発モードのURL flag（`dev=1` / `scenarioDev=1`）は廃止した。
    // ゲートするものが無くなったので受け取っても意味が無い。付いていても無害に
    // 無視する——既存の証跡や手順書のURLを壊さないため、エラーにはしない。
    const requestedScenario = parameters.get("scenario") ?? resumeScenarioId ?? null;
    // A timer, not requestAnimationFrame. rAF does not fire at all while the
    // document is hidden, so opening the simulator in a background tab left it
    // stuck on LOADING with the URL's scenario never applied - the deferral
    // here is only to get past hydration, and nothing about it needs a frame.
    const timer = window.setTimeout(() => {
      if (requestedScenario && canSelectScenario(requestedScenario)) setScenarioId(requestedScenario as ScenarioId);
    }, 0);
    return () => window.clearTimeout(timer);
    // 開いたときの1回だけ。戻す先は mount のときに決まっている。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changeScenario = useCallback((nextId: ScenarioId) => {
    if (nextId === scenarioId || nextId === requestedRef.current || !canSelectScenario(nextId)) return;
    requestedRef.current = nextId;
    const token = worldSwapTokenRef.current + 1;
    worldSwapTokenRef.current = token;
    const preserved = preserveRuntimeState({
      routeDistanceM: controlsRef.current.sim.distance,
      speedKmh: controlsRef.current.sim.speed,
      cameraMode: controlsRef.current.cameraMode,
      cameraFocalLengthMm: controlsRef.current.orbit.focalLengthMm,
    });
    const lifecycle = worldSwapLifecycle(scenarioId, nextId);
    (window as Window & { __tamadenWorldSwap?: object }).__tamadenWorldSwap = { ...lifecycle, preserved, token };
    // Timers, not frames: this is a state machine, and rAF stops entirely
    // while the document is hidden, which left a switch half-done in a
    // background tab.
    setWorldLifecycle("unloading");
    window.setTimeout(() => {
      if (worldSwapTokenRef.current !== token) return;
      setWorldLifecycle("disposed");
      window.setTimeout(() => {
        if (worldSwapTokenRef.current !== token) return;
        setWorldLifecycle("loading");
        setScenarioId(nextId);
      }, 0);
    }, 0);
  }, [controlsRef, scenarioId]);

  // The world swap itself. Everything the two editions share -
  // renderer, textures, sky, vehicle, audio - stays exactly where it is.
  useEffect(() => {
    controlsRef.current.scenarioId = scenarioId;
    requestedRef.current = null;
    const changeEdition = changeEditionRef.current;
    if (!changeEdition) return; // first run: the scene effect has just built it
    const canvas = canvasRef.current;
    // What a swap actually costs now, next to `sceneBuildMs` which is what it
    // used to cost.
    const swapStartedAt = performance.now();
    const runtimeScenario = changeEdition(scenarioId, true);
    const editionSwapMs = performance.now() - swapStartedAt;
    if (canvas) {
      canvas.dataset.editionSwapMs = editionSwapMs.toFixed(1);
      writeWorldDataset(canvas, runtimeScenario);
    }
    const frame = window.setTimeout(() => {
      setWorldLifecycle("ready");
      (window as Window & { __tamadenWorldState?: object }).__tamadenWorldState = {
        lifecycle: "ready",
        scenarioId: runtimeScenario.id,
        edition: runtimeScenario.edition,
        worldEditionId: runtimeScenario.worldProfile.id,
        representedYear: runtimeScenario.representedYearLabel,
        historicalOverlayRequired: runtimeScenario.worldProfile.historicalOverlayRequired,
        implementationStatus: runtimeScenario.worldImplementation,
        singleResidentWorldEdition: true,
        worldRootName: `world-edition:${runtimeScenario.worldProfile.id}`,
        editionSwapMs: Math.round(editionSwapMs),
      };
    });
    return () => window.clearTimeout(frame);
  }, [canvasRef, controlsRef, scenarioId]);

  // LOD2で描く範囲（ツールパネル）。初期値はURLから読む——SSRでは既定値。
  const [landmarkProfile, setLandmarkProfile] = useState<ModernLandmarkProfile>("all");
  useEffect(() => {
    const timer = window.setTimeout(() => setLandmarkProfile(modernLandmarkProfile()), 0);
    return () => window.clearTimeout(timer);
  }, []);
  const changeLandmarkProfile = useCallback((next: ModernLandmarkProfile) => {
    const url = new URL(window.location.href);
    // 既定（all）はURLに書かない。
    if (next === "all") url.searchParams.delete("lod2");
    else url.searchParams.set("lod2", next);
    url.searchParams.set("scenario", scenarioId);
    window.location.assign(url.toString());
  }, [scenarioId]);

  /**
   * 組み終えた場面の版の切り替えの口を、この hook へつなぐ。場面を走らせる effect が呼ぶ。
   * `builtScenarioId` は場面を組んだときの版、`scenarioId` はいまの版。返り値で外す。
   */
  const connectScene = useCallback((scene: Awaited<ReturnType<typeof createScene>>, builtScenarioId: ScenarioId, scenarioId: ScenarioId) => {
    const { changeEdition, setReviewLayer } = scene;
    changeEditionRef.current = changeEdition;
    // 組んでいるあいだに URL の年代が届いていたら、ここで合わせる。年代の切り替えの
    // effect は、場面がまだ無かったので何もしていない。
    if (builtScenarioId !== scenarioId) changeEdition(scenarioId);
    setReviewLayerRef.current = setReviewLayer;
    return () => {
      changeEditionRef.current = null;
      setReviewLayerRef.current = null;
    };
  }, []);

  /** 照合の層を点け消しする（レビュー視点の道具）。 */
  const toggleReviewLayer = useCallback((kind: string) => {
    const next = !reviewLayers[kind];
    setReviewLayers((current) => ({ ...current, [kind]: next }));
    setReviewLayerRef.current?.(kind, next);
  }, [reviewLayers]);

  return {
    scenarioId, worldLifecycle, setWorldLifecycle, changeScenario,
    landmarkProfile, changeLandmarkProfile, reviewLayers, toggleReviewLayer, connectScene,
  };
}
