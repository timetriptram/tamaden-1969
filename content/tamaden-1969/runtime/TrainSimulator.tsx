"use client";

import { DEVICE_KIND_STEPS, SERVER_DEVICE_KIND_STATE, deviceKindStore, type DeviceKind } from "./deviceBudget.ts";
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import * as THREE from "three";
import {
  ROUTE_LENGTH,
  SHARED_TRACK_START,
  STOPS,
  TRAIN_START_OFFSET,
} from "./tamadenRoute";
import {
  BrakeValve,
  MasterController,
  PressureGauge,
  StopGauge,
  Speedometer,
} from "./CabInstruments";
import { HudIcon, type HudIconName } from "./HudIcon.tsx";
import { HudValue } from "./HudValue.tsx";
import { HUD_WIDEST, stopDistanceDigits } from "./hudWidest.ts";
import { PassengerStick } from "./PassengerStick";
import { RouteSwitch } from "./RouteSwitch";
import { cameraFocalLengthLimits, type CameraMode } from "./cameraControls";
import { createDebugMetricsExport, type DebugMetricsSample } from "./debugMetrics";
import {
  INITIAL_LOADING_STATE,
  createLoadingStore,
  loadSegments,
  loadingFraction,
  loadingLabel,
  type LoadSegmentId,
  type LoadingStore,
} from "./loadingProgress.ts";
import { createLoadingClock, createWaitingClock, readLastLoad_s, remainingLabel, saveLastLoad_s, type LoadingClock } from "./loadingTime.ts";
import { isMacSafariWithoutWebGPU } from "./renderFailure.ts";
import { ABOUT_WORK, ABOUT_WORK_URL, CONTACT_FORM_URL, DISCUSSIONS_URL, HOUSE_NAME, MAKING_NOTES_URL, SOURCE_REPOSITORY, SOURCE_REPOSITORY_URL } from "./aboutWork.ts";
import { PUBLIC_BUILD, WORK_VERSION } from "./workVersion.ts";
import { HowToRide } from "./HowToRide.tsx";
import { LOCALES, localeStore, useLocale, useTr, type Locale } from "./locale.ts";
import { DOWN, destinationFor, oppositeDirection, stopBefore, stopToShowFor, terminusStopFor } from "./runDirection.ts";
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { hasPassedStop } from "./stopGaugeScale.ts";
import { StopNotice } from "./StopNotice.tsx";
import { SIGHTS } from "./sightsView.ts";
import { SCENARIO_RUNTIME_PROFILES, scenarioProfile, type ScenarioId } from "./scenarioRuntime";
import { attachPointerInput } from "./pointerInput.ts";
import { startFrameLoop, type SimSnapshot } from "./frameLoop.ts";
import { useSound } from "./useSound.ts";
import { useCameraControls } from "./useCameraControls.ts";
import { FixedViewPanel, ViewpointRows } from "./ViewpointCaption.tsx";
import { SightCaption, loadSightCaptionMode, saveSightCaptionMode, type SightCaptionMode } from "./SightCaption.tsx";
import type { ViewpointReadout } from "./frameLoop.ts";
import { parseViewpoint, type Viewpoint } from "./viewpoint.ts";
import { touchFirst, useYearTap } from "./useYearTap.ts";
import { YearTapLabel } from "./YearTapLabel.tsx";
import { useEditionChange } from "./useEditionChange.ts";
import { useDriving } from "./useDriving.ts";
import { readResume } from "./sessionResume.ts";
import { dataUrl } from "./dataUrl.ts";
import { modernLandmarkIndexName } from "./corridorFabric";
import { startStartupPrefetch, startupTrafficStore } from "./startupPrefetch.ts";
import { useSessionResume } from "./useSessionResume.ts";
import { useRideRecord } from "./useRideRecord.ts";
import { useFullscreen } from "./useFullscreen.ts";
import { KEY_CAMERA_ORDER, KeyList } from "./KeyList.tsx";
import { useLeverGuide } from "./LeverGuide.tsx";
import { FilmCaption } from "./FilmCaption.tsx";
import { LoadingFill } from "./LoadingFill.tsx";
import { filmWanted, type FilmBeatId } from "./openingFilm.ts";
import { StartGuide } from "./StartGuide.tsx";
import { chosenCameraMode } from "./doorView.ts";
import { doorsClosed, stepsUsedAt } from "./doorControl.ts";
import { Practice, practiceStepOf, usePractice, type PracticeState } from "./Practice.tsx";
import { PRACTICE_STEPS, firstPracticeStep, isLeaveStep, isStopStep, practiceLeavingStop, practiceOnward, practiceSlopePhase, practiceStepReady, practiceStopDistances, practiceStopFor, practiceStopOffset, practiceStopPhase } from "./practiceSteps.ts";
import { openingPart, usePracticeView } from "./practiceView.ts";
import { useOpening } from "./guideOpening.ts";
import { useGuideWalk } from "./guideWalk.ts";
import { prepareGuidePictures } from "./guidePictures.ts";
import { SpeedTip, useSpeedTip } from "./SpeedTip.tsx";
import { useViewTips, ViewTips } from "./ViewTips.tsx";
import { CAMERA_MODE_ICONS, CAMERA_MODE_LABELS, CAMERA_MODE_SHORT, RIDER_VIEWS } from "./viewNames.ts";
import { INSPECTION_VIEWS, createRuntimeControls, type InspectionView } from "./runtimeControls.ts";
import { DEFAULT_SIGHT_AID_CHOICE, type SightAids } from "./modernSightAids";
import { filmTape, type Tape } from "./filmTape.ts";
import { DEFAULT_EDITION_STYLE, EDITION_STYLES, EDITION_STYLE_IDS, currentEditionStyle, isEditionStyleId, onEditionStyleChange, restoreEditionStyle, setEditionStyle } from "./editionStyle.ts";
import { COLOR_LOOK_IDS, DEFAULT_COLOR_LOOK, LOOKS, currentColorLook, isColorLookId, lookSwatch, onColorLookChange, setColorLook } from "./colorLook.ts";
import { OTHER_TRAIN_POOL_SIZE, SceneBuildCancelled, yieldToPaint, createScene } from "./createScene.ts";
import { AUTHOR_SOURCES, REFERENCE_GROUPS } from "./referenceSources.ts";

const EMPTY_DEBUG_METRICS: DebugMetricsSample = {
  timestampMs: 0,
  fps: 0,
  onePercentLowFps: 0,
  frameSampleCount: 0,
  cameraPoseErrorM: 0,
  drawCalls: 0,
  triangles: 0,
  routeDistanceM: 0,
  routeX: 0,
  routeY: 0,
  routeZ: 0,
  recordedSamples: 0,
};
// 出典の窓に出す物。地図の出典（PLATEAU・OSM・国土地理院）は規約が求める表示とリンク、
// 書体とライブラリは配る物に入れた本文（public/licenses/）へのリンク。謝辞は名前だけで、
// URL は付けない（2026-11-02 作者、principles.md「資料の権利」）。
const PLATEAU_URL = "https://www.mlit.go.jp/plateau/";
const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";
const GSI_TILE_LIST_URL = "https://maps.gsi.go.jp/development/ichiran.html";
const TOKYO_POINT_CLOUD_URL = "https://www.geospatial.jp/ckan/dataset/tokyopc-23ku-2024";
// 国道246号の道路台帳附図。橋脚の柱の位置（reference/geospatial-derived/tamaden-expressway-piers-ledger-v1.json）と、
// 玉川通りの縁石の位置（reference/annotations/tamaden-route246-cross-section-2025-v1.json）を読んだ。
// 国土交通省のサイトの条件（公共データ利用規約 PDL1.0）で、出典とページの URL、加工・参照の旨を書く。
const ROAD_BASEMAP_URL = "https://road-basemap.mlit.go.jp/JapanRoadMapWeb/";
const LICENCES = [
  { name: "Klee One", note: { ja: "停留場名の字", en: "Stop name lettering" }, licence: "SIL Open Font License 1.1", href: "/licenses/klee-one-ofl.txt" },
  { name: "Zen Maru Gothic", note: { ja: "看板の字", en: "Sign lettering" }, licence: "SIL Open Font License 1.1", href: "/licenses/zen-maru-gothic-ofl.txt" },
  { name: "Inconsolata", note: { ja: "画面の数字", en: "Numbers on screen" }, licence: "SIL Open Font License 1.1", href: "/licenses/inconsolata-ofl.txt" },
  { name: "three.js", note: { ja: "3D描画", en: "3D rendering" }, licence: "MIT License", href: "/licenses/three-mit.txt" },
  { name: "React", note: { ja: "画面", en: "Interface" }, licence: "MIT License", href: "/licenses/react-mit.txt" },
  { name: "vinext", note: { ja: "配信", en: "Serving" }, licence: "MIT License", href: "/licenses/vinext-mit.txt" },
  { name: "Basis Universal", note: { ja: "圧縮した絵の展開", en: "Texture decompression" }, licence: "Apache License 2.0", href: "/licenses/basis-universal-apache.txt" },
  { name: "meshoptimizer", note: { ja: "電車の形の間引き", en: "Tram mesh simplification" }, licence: "MIT License", href: "/licenses/meshoptimizer-mit.txt" },
];



export default function TrainSimulator() {
  const tr = useTr();
  const locale = useLocale();
  // タブの題。server が出すのは日本語の題（app/layout.tsx）で、英語の画面ではここで替え、日本語へ戻したら元へ戻す。
  const serverTitleRef = useRef<string | null>(null);
  useEffect(() => {
    serverTitleRef.current ??= document.title;
    document.title = locale === "en" ? `2025 ⇔ 1969 — ${ABOUT_WORK.en.subtitle} | ${HOUSE_NAME}` : serverTitleRef.current;
  }, [locale]);
  const titleCapture = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("title") === "1";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // 描画ループが読む操作の状態（runtimeControls.ts）。
  const [initialControls] = useState(() => createRuntimeControls(titleCapture));
  const controlsRef = useRef(initialControls);
  // 閉じずに落ちたときの続き（sessionResume.ts）。開いたときに1回だけ読む。
  const [resume] = useState(() => {
    if (typeof window === "undefined") return null;
    try { return readResume(window.sessionStorage, Date.now()); } catch { return null; }
  });
  const { soundOn, audioContextState, setSoundEnabled, startSound, toggleSound, isSoundOn } = useSound(controlsRef);
  const {
    cameraMode, mapDetached, setMapDetached, passengerSeated, setPassengerSeated, passengerSeatNearby, setPassengerSeatNearby,
    focalLengthMm, focalHintVisible, inspectionMode, inspectionView,
    followPreset, changeFollowPreset, swingFollow, defaultViewFor, changeCamera, followDoors, keepChosenView, doorOutside, applyViewpoint, setPassengerStick, setFixedRise, togglePassengerSeat, returnMapToTrain,
    applyCameraFocalLength, stepCameraFocalLength, changeInspectionView, toggleInspectionMode, resetView,
  } = useCameraControls(controlsRef);
  const {
    scenarioId, worldLifecycle, setWorldLifecycle, changeScenario,
    reviewLayers, toggleReviewLayer, connectScene,
  } = useEditionChange(controlsRef, canvasRef, resume?.scenarioId);
  /** 左上の視点の値（ViewpointCaption.tsx の ViewpointRows）。 */
  const [viewpointReadout, setViewpointReadout] = useState<ViewpointReadout | null>(null);
  /** 定点を貼った視点へ据える。年代が違えば年代も替える。 */
  const applyViewpointWithEdition = useCallback((view: Viewpoint) => {
    const profile = SCENARIO_RUNTIME_PROFILES.find((item) => scenarioProfile(item.id as ScenarioId).edition === view.edition);
    if (profile && profile.id !== scenarioId) changeScenario(profile.id as ScenarioId);
    applyViewpoint(view);
  }, [applyViewpoint, changeScenario, scenarioId]);
  // 撮影道具（scripts/film-capture.mjs）から、定点を1行の視点の値で据える。画面の「視点の値」の
  // 画面と同じ入口（applyViewpointWithEdition）を通る。読めなければ理由を返す。
  useEffect(() => {
    const hooks = window as Window & { __tamadenSetViewpoint?: (text: string) => string | null };
    hooks.__tamadenSetViewpoint = (text) => {
      const parsed = parseViewpoint(text);
      if ("error" in parsed) return parsed.error;
      applyViewpointWithEdition(parsed);
      return null;
    };
    return () => { delete hooks.__tamadenSetViewpoint; };
  }, [applyViewpointWithEdition]);
  /** 運転台の計器（ブレーキシリンダー圧・元空気だめ圧・カム軸の段など）。 */
  const [cabGauges, setCabGauges] = useState({ bcKpa: 150, mrKpa: 780, camStep: 0, dynamicBrakeStage: 0, lineBreakerClosed: false, compressorOn: false });
  const [showSources, setShowSources] = useState(false);
  const [showHowTo, setShowHowTo] = useState(false);
  /** 場面を組めなかった（描けない端末・切れた通信）。読み込みの画面に、そう書く。 */
  const [buildFailed, setBuildFailed] = useState(false);
  /** 走っている途中で描けなくなり、自動では読み直さなかった。読み込みの画面を出し直して、人に選んでもらう。 */
  const [renderDead, setRenderDead] = useState(false);
  /** 見どころの視点で、いま見せている見どころ（cameraRig.ts から）。 */
  const [sightShotId, setSightShot] = useState<string | null>(null);
  /** 見どころの名前の出し方（SightCaption.tsx）。端末に覚えておく。 */
  const [sightCaptionMode, setSightCaptionModeState] = useState<SightCaptionMode>("on");
  useEffect(() => { setSightCaptionModeState(loadSightCaptionMode()); }, []);
  const changeSightCaptionMode = (mode: SightCaptionMode) => {
    setSightCaptionModeState(mode);
    saveSightCaptionMode(mode);
  };
  /** 開いた直後の案内（StartGuide.tsx）。落ちたあとの乗り直しでは出さない。 */
  const [showGuide, setShowGuide] = useState(resume === null);
  const closeStartGuide = useCallback(() => setShowGuide(false), []);
  /** 開いた直後の画（openingFilm.ts）の、いまの場面。流れていなければ null。 */
  const [filmBeat, setFilmBeat] = useState<FilmBeatId | null>(null);
  const [filmSkipped, setFilmSkipped] = useState(false);
  const skipFilm = useCallback(() => { setFilmSkipped(true); frameLoopRef.current?.skipFilm(); }, []);
  /** 練習（Practice.tsx）。していないときは null。 */
  const [practice, setPractice] = useState<PracticeState | null>(null);
  const [practised, setPractised] = useState(false);
  const finishPractice = useCallback(() => setPractised(true), []);
  const closeAllGuides = useCallback(() => { setShowGuide(false); setPractice(null); }, []);
  const { walking, walked, start: startWalk, curtainRef: walkCurtainRef } = useGuideWalk(controlsRef);
  /** 乗る人が選んだ視点。扉を見せるために外へ出ているあいだも、運転席のまま（doorView.ts）。 */
  const chosenMode = chosenCameraMode(cameraMode, doorOutside);
  const startPractice = () => {
    // 車体の点検と街の点検では、把手が画面に無い。電車を追う視点に戻してから始める。
    if (inspectionMode) toggleInspectionMode();
    if (chosenMode === "review") changeCamera("follow");
    setShowGuide(false);
    setShowHowTo(false);
    prepareGuidePictures();
    const { distance, direction, speed } = controlsRef.current.sim;
    const centreM = Math.min(ROUTE_LENGTH, distance + TRAIN_START_OFFSET);
    const leaving = practiceLeavingStop(centreM, direction);
    const first = firstPracticeStep({
      year: scenarioProfile(scenarioId).representedYearLabel, cameraMode: chosenMode === "review" ? "follow" : chosenMode,
      speedKmh: speed, trainCentreM: centreM, direction,
    });
    setPractice({ leaving, fromM: practiceStopDistances(centreM, direction, leaving).aheadM, index: PRACTICE_STEPS.indexOf(first), praise: false });
  };
  const viewTips = useViewTips(chosenMode, practised && practice === null);
  const fullscreen = useFullscreen();
  const fullscreenToggle = fullscreen.toggle;
  // 幅 360 未満では、上の段などを 360 の幅で組んだまま縮める（globals.css の --ui-zoom）。
  useEffect(() => {
    const apply = () => document.documentElement.style.setProperty("--ui-zoom", String(Math.min(1, window.innerWidth / 360)));
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, []);
  // 右上の 4 つが年代・視点と1段に入らない幅では、4 つのすき間を詰め、足りない分だけ横幅を縮める
  // （globals.css の --actions-gap・--actions-zoom）。年代・視点が別の段なら変えない。
  useEffect(() => {
    const root = document.documentElement;
    const fit = () => {
      const camera = document.querySelector(".camera-controls");
      const buttons = [...document.querySelectorAll<HTMLElement>(".top-actions > .hud-button")].filter((button) => button.getClientRects().length);
      if (!camera || !buttons.length) return;
      const cameraRect = camera.getBoundingClientRect();
      const last = buttons[buttons.length - 1].getBoundingClientRect();
      const sameRow = cameraRect.top < last.bottom && cameraRect.bottom > last.top;
      // 4 つの右端は画面の右に留めてあるので、使える幅は升の大きさに依らない。年代・視点との間は 10 空ける。
      // 幅 360 未満では上の段ごと --ui-zoom で縮めてあるので、升の寸法（縮める前の px）に直す。
      const uiZoom = Number.parseFloat(getComputedStyle(buttons[0].parentElement ?? buttons[0]).zoom) || 1;
      const room = (last.right - cameraRect.right - 10) / uiZoom;
      const count = buttons.length;
      // 入るなら元のまま（升 40・すき間 6）。入らなければ、すき間を 2 に詰め、それでも足りない分だけ升の幅を縮める。
      const fits = !sameRow || room >= count * 40 + (count - 1) * 6;
      const gap = fits ? 6 : 2;
      const zoom = fits ? 1 : Math.min(1, (room - (count - 1) * gap) / (count * 40));
      root.style.setProperty("--actions-gap", `${gap}px`);
      root.style.setProperty("--actions-zoom", zoom.toFixed(3));
    };
    fit();
    const observer = new ResizeObserver(fit);
    const camera = document.querySelector(".camera-controls");
    if (camera) observer.observe(camera);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);
  const [titleCaptureMode, setTitleCaptureMode] = useState(false);
  const [showDebugMetrics, setShowDebugMetrics] = useState(false);
  const [debugRecording, setDebugRecording] = useState(false);
  const [debugMetrics, setDebugMetrics] = useState<DebugMetricsSample>(EMPTY_DEBUG_METRICS);
  // 透過ビュー（線画・透過）の入・切。描画ループは controls を読む。
  const [sightAidChoice, setSightAidChoice] = useState<SightAids>(DEFAULT_SIGHT_AID_CHOICE);
  // 色の見え方（colorLook.ts）。既定は「アニメ」。URL の ?look=none で始められ、G で順に送る。
  // 今のルックは colorLook.ts が持つ（描く側も同じ所を読む）。サーバで組む画面も既定のルック。
  const colorLook = useSyncExternalStore(onColorLookChange, currentColorLook, () => DEFAULT_COLOR_LOOK);
  // URL は描いた後で読む（サーバで組んだ画面と最初の画面を揃える）。
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("look");
    if (isColorLookId(fromUrl)) setColorLook(fromUrl);
  }, []);
  // 年代の切り替えの見せ方（editionStyle.ts）。前に選んだ物は、描いた後で読む（サーバで組んだ画面と最初の画面を揃える）。
  useEffect(restoreEditionStyle, []);
  const applySightAidChoice = useCallback((next: SightAids) => {
    controlsRef.current.sightAidChoice = next;
    setSightAidChoice(next);
  }, []);
  const [toolPanelOpen, setToolPanelOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const qualityState = useSyncExternalStore(deviceKindStore.subscribe, deviceKindStore.get, () => SERVER_DEVICE_KIND_STATE);
  /** 視点の一覧（視点ボタンから開く。視点・線画と透過・色）。 */
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  /** 視点の一覧の中で、定点の「視点の値」の画面へ下りているか。一覧を閉じたら戻す。 */
  const [viewValuesOpen, setViewValuesOpen] = useState(false);
  const [viewValuesMenu, setViewValuesMenu] = useState(viewMenuOpen);
  if (viewValuesMenu !== viewMenuOpen) {
    setViewValuesMenu(viewMenuOpen);
    if (!viewMenuOpen) setViewValuesOpen(false);
  }
  // 一覧の外を触ったら閉じる（画面をドラッグして見回し始めたときも）。
  useEffect(() => {
    if (!viewMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".view-switch")) setViewMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [viewMenuOpen]);
  // 起動の待ち画面。server が描く最初の HTML から出ている。進みは待ち画面
  // だけが読む（運転画面は描き直さない）。
  const [loadingStore] = useState(() => createLoadingStore());
  // 組み終えた場面。three の物は走らせながら書き換えるので state には置かず、
  // 組み終えたことだけを数で知らせる。走らせる effect が片付けるときに空にする
  // ——開発時の Fast Refresh は effect を作り直すので、捨てた renderer でもう一度
  // 走り出さないように。
  const builtSceneRef = useRef<{ scene: Awaited<ReturnType<typeof createScene>>; scenarioId: ScenarioId; sceneBuildMs: number } | null>(null);
  const [sceneBuildCount, setSceneBuildCount] = useState(0);
  const [snapshot, setSnapshot] = useState<SimSnapshot>({
    speed: 0,
    distance: 0,
    grade: 0,
    running: false,
    direction: DOWN,
    reverser: 1,
    cabClear: true,
    cabGeometryClear: true,
    cabOpticalClear: true,
    doors: "closed",
    doorsOperable: false,
    departing: false,
    stopNotice: null,
    waitingForDepartureTrack: false,
    reversedAtM: null,
    emergency: false,
  });
  const {
    powerNotch, brakeCommand, timeScale, paused, restoreHandles,
    setTimeScale, resetRun, warpToStop, changeDirection, toggleRunning,
    operatePower, operateBrake, operateEmergency, operateReverser, cutPower, stepHandles, toggleDoors,
  } = useDriving(controlsRef, { setSnapshot, closeStartGuide, closeAllGuides, startSound });
  // 運転席で扉を開けたら外から見せ、閉まり切ったら運転席へ戻す（doorView.ts）。
  useEffect(() => followDoors(snapshot.doors), [snapshot.doors, cameraMode, followDoors]);
  const practiceAtM = Math.min(ROUTE_LENGTH, snapshot.distance + TRAIN_START_OFFSET);
  const practiceLeaving = practice?.leaving ?? null;
  const { recordFailure, recordYearSwitch } = useRideRecord({ loadingStore, buildFailed, riding: filmBeat === null, centreM: practiceAtM, direction: snapshot.direction });
  /** 人が年代を替えた（年代のボタンとキー）。 */
  const chooseYear = useCallback((id: ScenarioId) => {
    if (id !== scenarioId) recordYearSwitch();
    changeScenario(id);
  }, [changeScenario, recordYearSwitch, scenarioId]);
  const practiceStops = practiceStopDistances(practiceAtM, snapshot.direction, practiceLeaving);
  const openingNow = openingPart({
    step: practice && (PRACTICE_STEPS[practice.index] ?? null), praise: practice?.praise ?? false, again: practice?.again ?? false,
    following: chosenMode === "follow" && followPreset === "rear", standing: powerNotch === 0 && Math.abs(snapshot.speed) < 0.3,
    trainCentreM: practiceAtM, direction: snapshot.direction,
  });
  const opening = useOpening(openingNow);
  const { missed: missedTown, arriving } = usePracticeView(controlsRef, opening, followPreset === "rear", swingFollow);
  // ホームへ降りて歩いているあいだは、まだ運転席に着いていない（guideWalk.ts）。
  const { looks: practiceLooks, lookSince } = usePractice(practice, setPractice, { cameraMode: walking ? "follow" : chosenMode, year: scenarioProfile(scenarioId).representedYearLabel, power: powerNotch, brake: brakeCommand, emergency: snapshot.emergency, speedKmh: snapshot.speed, doors: snapshot.doors, doorsOperable: snapshot.doorsOperable, worldReady: worldLifecycle === "ready", trainCentreM: practiceAtM, direction: snapshot.direction, ...practiceStops }, openingNow === "after" && !missedTown, arriving, finishPractice);
  const practiceStep = practiceStepOf(practice);
  /** 視点のボタンとキーから、その視点へ移る。ガイドで初めて運転席へ行くときだけ、渋谷のホームへ降りて、歩いて乗る（guideWalk.ts）。 */
  const goToView = (mode: CameraMode) => {
    const { distance, speed, direction, doors } = controlsRef.current.sim;
    const boards = mode === "cab" && practiceStep === "cab" && !walked.current && chosenMode === "follow" && !inspectionMode && speed === 0
      && scenarioProfile(scenarioId).edition === "1969" && worldLifecycle === "ready" && doorsClosed(doors)
      && direction === DOWN && Math.abs(distance + TRAIN_START_OFFSET - stopCentreFor(STOPS[0], DOWN)) < 1
      && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    changeCamera(mode);
    if (boards) startWalk();
  };
  const goToViewRef = useRef(goToView);
  useEffect(() => { goToViewRef.current = goToView; });
  const practiceStop = practiceStopPhase({ power: powerNotch, brake: brakeCommand, speedKmh: snapshot.speed, ...practiceStops });
  const practiceWaiting = practiceStep !== null && !practiceStepReady(practiceStep, practiceAtM, snapshot.direction);
  // 待っているあいだは、発車したばかりの遅さを「止まってしまった」と間違えないように、止まり切ったときだけ言う。
  const practiceStalled = practiceWaiting && Math.abs(snapshot.speed) < 0.3;
  const slopePhase = practiceSlopePhase(snapshot.speed);
  const onSlope = practiceStep === "slope" && !practiceWaiting;
  const practiceLever = practiceStep === "go" || isLeaveStep(practiceStep) || practiceStalled ? "go"
    : onSlope ? (slopePhase === "fast" ? "stop" : null)
      : !isStopStep(practiceStep) || practiceStop === "ride" ? null : practiceStop === "short" ? "go" : "stop";
  // 色を選んだ一覧は、扉を閉める所で閉じる。開けたまま発車しても閉じる（画面を触らずキーで運転する人には、前が隠れたままになる）。
  const menuOver = practiceStep === "shut" || practice?.praise === true && (PRACTICE_STEPS[practice.index] === "go" || isLeaveStep(PRACTICE_STEPS[practice.index]));
  const [wasOver, setWasOver] = useState(false);
  if (wasOver !== menuOver) {
    setWasOver(menuOver);
    if (menuOver) setViewMenuOpen(false);
  }
  // 大坂で速さの目安を聞いた人には、ガイドのあとにもう1度は言わない（SpeedTip.tsx）。
  const [slopeTaught, setSlopeTaught] = useState(false);
  if (onSlope && !slopeTaught) setSlopeTaught(true);
  const { phases: leverGuide, learned: leverGuideLearned, setLearned: setLeverGuideLearned } = useLeverGuide(loadingStore, practiceLever, resume !== null);
  const speedTip = useSpeedTip(snapshot.speed, practised && !slopeTaught && practice === null && !viewTips.shown);
  const { restarting, restartAfterDeviceLoss, restartHere, restartWithQuality, restartFromStart, retryAfterFailure } = useSessionResume({ controlsRef, resume, scenarioId, worldLifecycle, warpToStop, changeDirection, changeCamera });
  /**
   * もう描けない（GPU を失った知らせか、描けないコマの続き。renderFailure.ts）。同じ所から読み直す。続けて失うときは
   * 端末がもたないので、音と電車を止めて、そう書く（前は何も出さず、把手と音だけが生きて固まって見えた。2026-12-26 作者）。
   */
  const onRenderDeadRef = useRef<() => void>(() => undefined);
  /** 知らせと描けないコマの両方から来るので、はじめの1度だけ受ける。 */
  const renderDeadHandledRef = useRef(false);
  useEffect(() => {
    onRenderDeadRef.current = () => {
      if (renderDeadHandledRef.current) return;
      renderDeadHandledRef.current = true;
      recordFailure("drawing");
      const giveUp = () => {
        controlsRef.current.sim.running = false;
        if (isSoundOn()) void setSoundEnabled(false);
        setRenderDead(true);
        // 描けないまま回し続けて、端末を熱くしない。ここから先は、ページごと開き直すしかない。
        frameLoopRef.current?.stop();
      };
      if (!restartAfterDeviceLoss(giveUp)) giveUp();
    };
  }, [restartAfterDeviceLoss, isSoundOn, setSoundEnabled, recordFailure]);
  // 5 秒戻す（rewindHistory.ts、2026-12-03 作者）。記録は描画ループが持ち、再生ボタンの左のボタンが使う。
  // 戻せないとき（走った時間が 5 秒に満たない・撮影の記録の間）はボタンが薄くなり、押しても何もしない。
  const frameLoopRef = useRef<ReturnType<typeof startFrameLoop> | null>(null);
  // キーの一覧（? で開く）。Esc は開いている間だけ一時停止ではなく閉じるに使うので、今の値を ref でも持つ。
  const [keyListOpen, setKeyListOpen] = useState(false);
  const keyListOpenRef = useRef(false);
  useEffect(() => { keyListOpenRef.current = keyListOpen; }, [keyListOpen]);
  // 景色を短くタップすると、もう一方の年代へ（2027-01-02 作者。yearTap.ts）。キーの 1・2 と年代のボタンは、押した方の年代にするまま。
  // ガイドの途中では、タップを教えてから効く。「乗り方」を開いた人も、そこで読んでいる（絵の出る端末だけ）。
  const [tapTaught, setTapTaught] = useState(false);
  const onTapTaught = useCallback(() => setTapTaught(true), []);
  if (showHowTo && !tapTaught && touchFirst()) setTapTaught(true);
  const { canTap, onTap, mark: yearTapMark, open: tapOpen, used: tapUsed } = useYearTap({
    riding: filmBeat === null && !showGuide,
    dismissing: walking || viewMenuOpen || menuOpen || toolPanelOpen || keyListOpen || showHowTo || showSources || viewTips.shown !== null,
    cameraMode, mapDetached, inspecting: inspectionMode,
    guide: practice && { taught: tapTaught, ended: practice.index >= PRACTICE_STEPS.length },
  }, () => {
    const other = SCENARIO_RUNTIME_PROFILES.find((profile) => profile.id !== scenarioId);
    if (other) chooseYear(other.id as ScenarioId);
  });
  const [rewindReady, setRewindReady] = useState(false);
  const rewindFiveSeconds = useCallback(() => {
    const restored = frameLoopRef.current?.rewind(paused);
    if (!restored) return;
    restoreHandles(restored.powerNotch, restored.brakeCommand);
    const sim = controlsRef.current.sim;
    setSnapshot((current) => ({ ...current, running: sim.running, speed: sim.speed, distance: sim.distance, direction: sim.direction, emergency: sim.emergency }));
  }, [paused, restoreHandles]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setTitleCaptureMode(titleCapture));
    return () => window.cancelAnimationFrame(frame);
  }, [titleCapture]);







  // 行き先のメニューの停留場。渋谷を押すと、場所と一緒に衝突の状態・経過時間も戻す（リセットの代わり、
  // 2026-11-12 作者）。行き先（上り・下り）は戻さない。視点・向き・レンズも替えない。
  const moveToStop = useCallback((distanceM: number) => {
    if (distanceM > 0) {
      warpToStop(distanceM);
      return;
    }
    const direction = controlsRef.current.sim.direction;
    resetRun();
    if (direction !== DOWN) changeDirection(direction);
  }, [changeDirection, resetRun, warpToStop]);




  useEffect(() => {
    if (!titleCapture) return;
    const frame = window.requestAnimationFrame(() => warpToStop(SHARED_TRACK_START));
    return () => window.cancelAnimationFrame(frame);
  }, [titleCapture, warpToStop]);


  const toggleDebugMetrics = useCallback(() => {
    setShowDebugMetrics((current) => {
      const next = !current;
      controlsRef.current.showDebugMetrics = next;
      return next;
    });
  }, []);

  const toggleDebugRecording = useCallback(() => {
    const next = !controlsRef.current.debugRecording;
    controlsRef.current.debugRecording = next;
    if (next) {
      controlsRef.current.debugSamples = [];
      controlsRef.current.debugFrameReset += 1;
    }
    setDebugRecording(next);
    setDebugMetrics((current) => ({ ...current, recordedSamples: next ? 0 : controlsRef.current.debugSamples.length }));
  }, []);

  // 動画の撮影の記録（filmTape.ts）。ツールの段の映画のカメラで始め、もう一度押すと止めて、
  // 記録を JSON でダウンロードのフォルダへ書く。書き出しは scripts/film-capture.mjs --tape。
  const filmRecording = useSyncExternalStore(filmTape.subscribe, () => filmTape.recording, () => false);
  const toggleFilmRecording = useCallback(() => {
    if (!filmTape.recording) {
      filmTape.startRecording();
      return;
    }
    const tape = filmTape.stopRecording();
    if (!tape) return;
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(tape)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `tamaden-rec-${stamp}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, []);

  const saveDebugMetrics = useCallback(() => {
    const payload = createDebugMetricsExport(controlsRef.current.debugSamples, new Date().toISOString());
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `tamaden-debug-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 0);
  }, []);



  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // ⌘・Ctrl・Option を押しているときは、ブラウザと OS のキー（⌘R の再読み込み・⌘P の印刷・
      // ⌘C のコピー・⌘+ の拡大）に任せる。Mac が本番（2026-12-03 作者）。
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      // 窓を開いているあいだは、電車のキーを効かせない。Esc は窓を閉じるだけ。
      if (showSources || showHowTo) {
        if (event.key === "Escape") { event.preventDefault(); setShowSources(false); setShowHowTo(false); }
        // 「乗り方」に「? キーで一覧」と書いてあるので、読みながら押したら一覧へ移る。
        else if (event.key === "?" && showHowTo) { event.preventDefault(); setShowHowTo(false); setKeyListOpen(true); }
        return;
      }
      // 時間倍率のつまみや視点の値の欄を選んでいるときは、そちらのキーにする。
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "ArrowUp") {
        event.preventDefault();
        stepHandles(1);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        stepHandles(-1);
      } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && controlsRef.current.cameraMode === "sights") {
        // 見どころで、前・次の構図へ（sightsView.ts）。停車中の渋谷のように、走らずに構図を替える所で使う。
        event.preventDefault();
        if (!event.repeat) controlsRef.current.sightsNudge.step = event.key === "ArrowRight" ? 1 : -1;
      } else if (event.code === "Space") {
        event.preventDefault();
        operateEmergency();
      } else if (event.key === "?") {
        // キーの一覧（2026-12-03 作者）。もう一度 ? か Esc で閉じる。
        event.preventDefault();
        setKeyListOpen((open) => !open);
      } else if (event.key === "Escape" && keyListOpenRef.current) {
        event.preventDefault();
        setKeyListOpen(false);
      } else if (event.key === "Escape" || event.key.toLowerCase() === "p") {
        event.preventDefault();
        toggleRunning();
      } else if (event.key.toLowerCase() === "z" && !event.repeat) {
        // 5 秒戻す。押した回数だけ戻る（押しっぱなしでは続けて戻らない）。2026-12-03 作者が Z に決めた。
        event.preventDefault();
        rewindFiveSeconds();
      } else if (event.key === "1" || event.key === "2") {
        // 年代。1 が 1969年、2 が 2025年。入れ替えではなく、押した方の年代にする（2026-12-03 作者）。
        event.preventDefault();
        const profile = SCENARIO_RUNTIME_PROFILES.find((item) => item.representedYearLabel === (event.key === "1" ? "1969" : "2025"));
        if (profile && profile.id !== scenarioId) chooseYear(profile.id as ScenarioId);
      } else if (event.key === "3") {
        // 数字の段は見え方（2026-12-03 作者）。3 は透過ビューの入・切。年代の枠の金のボタンと同じ。
        event.preventDefault();
        applySightAidChoice(sightAidChoice.portal || sightAidChoice.sightTube
          ? { portal: false, sightTube: false }
          : { portal: true, sightTube: true });
      } else if (event.key >= "4" && event.key <= "8") {
        // 4〜8 は視点。一覧と同じ順。定点はキーを持たない（視点の値を選んでから入る物なので）。
        event.preventDefault();
        keepChosenView();
        goToViewRef.current(KEY_CAMERA_ORDER[Number(event.key) - 4]);
      } else if (event.key.toLowerCase() === "h" && controlsRef.current.cameraMode === "map") {
        // 俯瞰で、パンして離した注視点を電車へ戻す。右下の「電車へ戻る」と同じ。
        event.preventDefault();
        returnMapToTrain();
      } else if (event.key.toLowerCase() === "f") {
        // メニューの「全画面」と同じ（useFullscreen.ts）。
        event.preventDefault();
        fullscreenToggle();
      } else if (event.key === "," || event.key === ".") {
        // 時間倍率を 0.5 ずつ。どの配列でも隣り合う2つにした（US の [ ] は JIS では離れる）。
        event.preventDefault();
        setTimeScale(controlsRef.current.sim.timeScale + (event.key === "." ? 0.5 : -0.5));
      } else if (event.key.toLowerCase() === "r") {
        // 加速手段。入口は主幹制御器の行き先ボタンで、そちらが正。
        event.preventDefault();
        changeDirection(oppositeDirection(controlsRef.current.sim.direction));
      } else if (event.key.toLowerCase() === "o") {
        // 加速手段。入口は左下の扉のボタンで、そちらが正。
        event.preventDefault();
        toggleDoors();
      } else if (event.key.toLowerCase() === "c") {
        goToViewRef.current(KEY_CAMERA_ORDER[(KEY_CAMERA_ORDER.indexOf(controlsRef.current.cameraMode) + 1) % KEY_CAMERA_ORDER.length]);
      } else if (event.key === "+" || event.key === "=" || event.key === "^") {
        // US は − と = が隣。JIS は = が Shift＋− なので、− の右隣の ^ でも長くする。
        event.preventDefault();
        stepCameraFocalLength(1);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        stepCameraFocalLength(-1);
      } else if (event.key === "0") {
        event.preventDefault();
        applyCameraFocalLength(defaultViewFor(controlsRef.current.cameraMode).focalLengthMm);
      } else if (event.key.toLowerCase() === "g") {
        setColorLook(COLOR_LOOK_IDS[(COLOR_LOOK_IDS.indexOf(currentColorLook()) + 1) % COLOR_LOOK_IDS.length]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [applyCameraFocalLength, applySightAidChoice, changeCamera, keepChosenView, chooseYear, defaultViewFor, changeDirection, fullscreenToggle, operateEmergency, returnMapToTrain, rewindFiveSeconds, scenarioId, setTimeScale, showHowTo, showSources, sightAidChoice, stepCameraFocalLength, stepHandles, toggleDoors, toggleRunning]);


  // 場面を組む（B10、2026-10-28）。組み立ては区切りごとに待ち画面を描き直させ、
  // 組み終えたら下の effect が走らせる。区切りのあいだに unmount されたら止める。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setWorldLifecycle("loading");
    const step = async (segment: LoadSegmentId) => {
      // effect の中から直接 flushSync しない（React が警告する）。1度抜けてから描く。
      await Promise.resolve();
      if (cancelled) throw new SceneBuildCancelled();
      flushSync(() => loadingStore.set({ segment, within: 0 }));
      await yieldToPaint();
      if (cancelled) throw new SceneBuildCancelled();
    };
    // What a scenario switch actually costs has to be a number before
    // it can be argued about. Since B10 this includes the few frames the
    // loading screen is given between steps.
    const sceneBuildStartedAt = performance.now();
    // 街のデータは、組み立てている間に裏で取っておく。
    startStartupPrefetch({ distanceM: resume?.distance_m ?? 0, landmarkIndexName: modernLandmarkIndexName(), deviceKind: deviceKindStore.get().kind });
    void createScene(canvas, scenarioId, step).then(async (scene) => {
      const sceneBuildMs = performance.now() - sceneBuildStartedAt;
      // 最初の1frame（shader の用意など、スマホ相当で約4 s）の前に札を替えておく。
      await step("frame");
      builtSceneRef.current = { scene, scenarioId, sceneBuildMs };
      setSceneBuildCount((count) => count + 1);
    }).catch((error: unknown) => {
      if (error instanceof SceneBuildCancelled) return;
      // 描けない端末や、途中で切れた通信。「読み込み中」のまま止めない。
      console.error(error);
      setBuildFailed(true);
    });
    return () => {
      cancelled = true;
    };
    // 組むのは mount のときだけ。年代の切り替えは changeEdition が受け持つ。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const builtScene = builtSceneRef.current;
    if (!canvasRef.current || !builtScene) return;
    const canvas = canvasRef.current;
    const { sceneBuildMs } = builtScene;
    const { camera, composer, renderer, scene } = builtScene.scene;
    const disconnectScene = connectScene(builtScene.scene, builtScene.scenarioId, scenarioId);
    // GPU を失うと three は描けなくなるだけで、何も戻さない。Safari はここへ知らせて来ないので、描画ループの側でも気づく。
    (renderer as unknown as { onDeviceLost: (info: { message?: string; reason?: string | null }) => void }).onDeviceLost = (info) => {
      console.error(`[GPU] 描けなくなった：${info.reason ?? ""} ${info.message ?? ""}`);
      onRenderDeadRef.current();
    };
    const loop = startFrameLoop({
      canvas,
      built: builtScene.scene,
      sceneBuildMs,
      scenarioId,
      controls: controlsRef.current,
      playFilm: resume === null && filmWanted(window.location.search, window.matchMedia("(prefers-reduced-motion: reduce)").matches),
      resumed: resume !== null,
      ui: { setWorldLifecycle, setFilmBeat, setSnapshot, setDebugMetrics, setCabGauges, setPassengerSeated, setPassengerSeatNearby, setSightShot, setViewpointReadout, loadingStore, setRewindReady, onRenderDead: () => onRenderDeadRef.current() },
    });
    frameLoopRef.current = loop;
    // 場面を組んでいる間に失っていたら、three は黙って何も描かないので、幕が開いても何も映らない。
    if ((renderer as unknown as { _isDeviceLost?: boolean })._isDeviceLost) onRenderDeadRef.current();
    const detachPointerInput = attachPointerInput({
      canvas,
      camera,
      controls: controlsRef.current,
      applyCameraFocalLength,
      onMapDetached: setMapDetached,
      followBaseElevation: loop.followBaseElevation,
      canTap,
      onTap,
    });
    return () => {
      disconnectScene();
      loop.stop();
      if (frameLoopRef.current === loop) frameLoopRef.current = null;
      setRewindReady(false);
      detachPointerInput();
      // The audio rig is NOT torn down here. This effect re-runs on a
      // scenario change, and closing the AudioContext there left the simulator
      // silent until the driver pressed 走行音 again - a browser will not let
      // `resume()` run without a fresh user gesture. The rig belongs to the
      // simulator, not to a world edition, so it is closed on unmount only
      // (see the effect below).
      if (builtSceneRef.current === builtScene) builtSceneRef.current = null;
      composer.dispose();
      renderer.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((material) => material.dispose());
        }
      });
      (window as Window & { __tamadenWorldState?: object }).__tamadenWorldState = {
        lifecycle: "disposed",
        scenarioId,
        worldEditionId: scenarioProfile(scenarioId).worldProfile.id,
      };
    };
    // `scenarioId` is deliberately NOT a dependency. Rebuilding this
    // effect for a world swap threw away the renderer, every texture, the sky
    // bake and the vehicle - 2,344 ms of work that is identical in both
    // editions - and closed the AudioContext with them. The swap now
    // goes through changeEdition in the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyCameraFocalLength, canTap, onTap, sceneBuildCount]);

  // 停留場までの距離は車体の中心から測る（安全地帯の中心に車体の中心を合わせて停まる）。
  const trainCentreM = Math.min(ROUTE_LENGTH, snapshot.distance + TRAIN_START_OFFSET);
  const nextStop = stopToShowFor(trainCentreM, snapshot.direction, snapshot.reverser, snapshot.departing);
  // 停まる位置の手前が正、行き過ぎると負。
  const stopRemainingM = (stopCentreFor(nextStop, snapshot.direction) - trainCentreM) * snapshot.direction;
  const stopDistance = Math.abs(stopRemainingM);
  const passedStop = hasPassedStop(stopRemainingM);
  const previousStop = stopBefore(nextStop, snapshot.direction);
  const atTerminus = snapshot.stopNotice?.terminus ?? false;
  const stopNotice = practice && !atTerminus ? null : snapshot.stopNotice;
  const activeScenario = scenarioProfile(scenarioId);
  const onward = practice && practiceOnward(trainCentreM, snapshot.direction, practice.doorsShown);
  // レンズのスライダ（35mm判換算）。対数で動かすので、広角も望遠も同じ指の幅で細かく選べる。
  const lensLimits = cameraFocalLengthLimits(cameraMode);
  // 左の端が −（広く）、右の端が ＋（寄る）。幅は行き先と同じ。
  const lensSlider = (
    <label className="lens-slider" title={tr("レンズ（35mm判換算）。左が広角、右が望遠", "Lens (35 mm equivalent). Wide on the left, telephoto on the right")}>
      <HudIcon name="zoom-out" size={14} />
      <input
        type="range"
        aria-label={tr("レンズの焦点距離（35mm判換算）", "Focal length (35 mm equivalent)")}
        min={Math.log(lensLimits.min)}
        max={Math.log(lensLimits.max)}
        step={0.01}
        value={Math.log(focalLengthMm)}
        onChange={(event) => applyCameraFocalLength(Math.exp(Number(event.currentTarget.value)))}
      />
      <HudIcon name="zoom-in" size={14} />
    </label>
  );
  useEffect(() => { if (snapshot.emergency) cutPower(); }, [snapshot.emergency, cutPower]);
  // 終点に着いて待つあいだは、マスコンを断へ戻しておく。
  useEffect(() => { if (atTerminus) cutPower(); }, [atTerminus, cutPower]);
  // 折り返したら、反対の運転台のマスコンは断にある。走り出す前だけで、人が一時停止したとき・5 秒戻したときの把手は動かさない。
  const turnedBack = snapshot.reversedAtM !== null && !snapshot.running && !paused;
  useEffect(() => { if (turnedBack) cutPower(); }, [turnedBack, snapshot.reversedAtM, cutPower]);

  /** 透過ビューのどれか1つでも入っているか。年代の右のボタンはこれで金色になる。 */
  const sightAidsOn = sightAidChoice.portal || sightAidChoice.sightTube;

  // 動画の撮影の記録（filmTape.ts）。記録の始めに、画面（React）の側の状態を記録へ書く口と、
  // メニューの開け閉め（書き出しの側は、記録を始めて閉じた所から撮る）。
  useEffect(() => {
    filmTape.setUiReader(() => ({
      scenarioId,
      ui: { colorLook: currentColorLook(), editionStyle: currentEditionStyle(), sightAidChoice, sightCaptionMode, leverGuideLearned, soundOn, timeScale, followPreset, passengerSeated, mapDetached },
    }));
  }, [scenarioId, sightAidChoice, sightCaptionMode, leverGuideLearned, soundOn, timeScale, followPreset, passengerSeated, mapDetached]);
  useEffect(() => { filmTape.noteMenu(menuOpen || toolPanelOpen); }, [menuOpen, toolPanelOpen]);
  // 書き出しの側（scripts/film-capture.mjs --tape）から、画面を記録の始めの状態へ揃えて、流し直しを始める。
  // 年代は書き出しの側が URL で先に揃える。運転とカメラの状態は、描画ループが次の frame で記録から入れる。
  useEffect(() => {
    const hooks = window as Window & { __tamadenFilmStart?: (tape: Tape) => void };
    hooks.__tamadenFilmStart = (tape) => {
      const { ui, controls } = tape.start;
      if (isColorLookId(ui.colorLook as string)) setColorLook(ui.colorLook as Parameters<typeof setColorLook>[0]);
      setEditionStyle(isEditionStyleId(ui.editionStyle) ? ui.editionStyle : DEFAULT_EDITION_STYLE);
      applySightAidChoice(ui.sightAidChoice as SightAids);
      changeSightCaptionMode(ui.sightCaptionMode as SightCaptionMode);
      // 動画に、練習するかを聞くカードと練習の札は入れない。
      closeAllGuides();
      setLeverGuideLearned((ui.leverGuideLearned as typeof leverGuideLearned | undefined) ?? { go: true, stop: true });
      if (Boolean(ui.soundOn) !== isSoundOn()) void setSoundEnabled(Boolean(ui.soundOn));
      setTimeScale(Number(ui.timeScale));
      changeFollowPreset(ui.followPreset as typeof followPreset);
      setPassengerSeated(Boolean(ui.passengerSeated));
      setMapDetached(Boolean(ui.mapDetached));
      changeDirection(tape.start.sim.direction);
      changeCamera(controls.cameraMode);
      restoreHandles(controls.powerNotch, controls.brakeCommand);
      setMenuOpen(false);
      setToolPanelOpen(false);
      setViewMenuOpen(false);
      filmTape.armReplay(tape);
    };
    return () => { delete hooks.__tamadenFilmStart; };
  });
  return (
    <main id="top" className="sim-shell" data-title-capture={titleCaptureMode} data-film={filmBeat !== null} data-tools-open={toolPanelOpen}>
      {/* 画面の上には走らせるのに要るものだけを置く。題字・系統板・説明文は
          運転中に読まないので出さない（2026-10-04、UI整理）。 */}
      <nav className="top-actions" aria-label={tr("運転操作", "Driving controls")}>
        <button
          className={soundOn ? "hud-button audio-button active" : "hud-button audio-button"}
          onClick={() => void toggleSound()}
          aria-label={soundOn ? tr("実走行音を停止", "Turn the sound off") : tr("実走行音を再生", "Turn the sound on")}
          title={soundOn ? tr("走行音 ON", "Sound on") : tr("走行音 OFF", "Sound off")}
          data-audio-enabled={soundOn}
          data-audio-context={audioContextState}
          data-audio-engine="motor-rail-suspension-brake"
        ><HudIcon name={soundOn ? "sound" : "sound-off"} /></button>
        {/* 5 秒戻す（2026-12-03 作者）。押すたびに 5 秒ずつ前へ。戻れないときは薄くして何もしない。
            再生と同じ仲間なので、再生の左に1列で並べる（近い物は1列に、2026-12-03 作者）。音もすぐ消せるよう
            上の段に残し、入らない幅では4つの横幅だけを縮める（--actions-zoom）。 */}
        <button
          className="hud-button rewind-button"
          onClick={rewindFiveSeconds}
          disabled={!rewindReady}
          aria-label={tr("5秒戻す", "Rewind 5 seconds")}
          title={tr("5秒戻す", "Rewind 5 seconds")}
        ><HudIcon name="rewind" /></button>
        {/* ▶ は人が一時停止したときだけ。走り出す前は止める物が無いので、薄い ‖ にする（useDriving.ts の paused）。
            走らせる入口は力行の ▲ と主幹制御器だけ。 */}
        <button
          className={paused ? "hud-button pause-button paused" : "hud-button pause-button"}
          onClick={toggleRunning}
          disabled={!paused && !snapshot.running}
          aria-label={paused ? tr("運転再開", "Resume") : tr("一時停止", "Pause")}
          title={paused ? tr("運転再開（P）", "Resume (P)") : tr("一時停止（P）", "Pause (P)")}
        ><HudIcon name={paused ? "play" : "pause"} /></button>
        <button
          className={menuOpen || toolPanelOpen ? "hud-button menu-button active" : "hud-button menu-button"}
          onClick={() => {
            setViewMenuOpen(false);
            // ツールを開いている間は、このボタンが閉じる（×）。メニューごと閉じる。
            if (toolPanelOpen) { setToolPanelOpen(false); setMenuOpen(false); return; }
            setMenuOpen((open) => !open);
          }}
          aria-expanded={menuOpen || toolPanelOpen}
          aria-controls="hud-menu"
          aria-label={menuOpen || toolPanelOpen ? tr("メニューを閉じる", "Close the menu") : tr("メニュー", "Menu")}
        ><HudIcon name={menuOpen || toolPanelOpen ? "close" : "menu"} /></button>
        {/* 右上のメニュー：リセット・全画面・乗り方・出典の絵の升と、早送り、年代の変わり方。手元の版だけツールが付く。ツールはその1段下で、
            これより深くしない。リセットの升が要る訳は、下の升に書いた。 */}
        <div id="hud-menu" className="hud-menu" role="menu" hidden={!menuOpen && !toolPanelOpen}>
          {toolPanelOpen ? (
            /* 道具層。運転に要らないものを1枚へ畳む。畳んであるだけでゲートではない——モードもURL flagも
               要らない。LOD2 の切り替えは外した（使っていない。ページを読み直す作りで、
               決まりに合わない。2026-11-12 作者）。 */
            <div id="tool-drawer" className="tool-drawer" role="group" aria-label={tr("ツール", "Tools")}>
              <div className="menu-header">
                <button type="button" className="menu-tile" aria-label={tr("メニューへ戻る", "Back to the menu")} title={tr("戻る", "Back")} onClick={() => { setToolPanelOpen(false); setMenuOpen(true); }}><HudIcon name="back" /></button>
                <HudIcon name="tools" size={20} className="menu-header-icon" />
              </div>
              <div className="tool-row">
                {/* 街として何が生成されたかを上から点検する視点。運転の視点ではないので、視点の一覧ではなく道具に置く
                    （2026-10-25。2026-12-26 に作者が右上のメニューからここへ移した）。入っている間は、視点のボタンが金色の虫眼鏡になる。 */}
                <button type="button" className={cameraMode === "review" ? "menu-tile active" : "menu-tile"} onClick={() => { setToolPanelOpen(false); changeCamera(cameraMode === "review" ? "follow" : "review"); }} aria-pressed={cameraMode === "review"} aria-label={cameraMode === "review" ? tr("レビューを終える", "Leave review") : tr("レビュー（街の点検）", "Review (inspect the city)")} title={tr("レビュー（街の点検）", "Review (inspect the city)")}><HudIcon name="review" size={20} /></button>
                <button type="button" className={inspectionMode ? "menu-tile active" : "menu-tile"} onClick={toggleInspectionMode} aria-pressed={inspectionMode} aria-label={inspectionMode ? tr("車体検査モードを終了", "Leave car inspection") : tr("車体検査モードを開始", "Start car inspection")} title={tr("車体検査", "Car inspection")}><HudIcon name="inspect" size={20} /></button>
                <button type="button" className={showDebugMetrics ? "menu-tile active" : "menu-tile"} onClick={toggleDebugMetrics} aria-pressed={showDebugMetrics} aria-controls="debug-metrics-panel" aria-label={tr("計測", "Metrics")} title={tr("計測", "Metrics")}><HudIcon name="metrics" size={20} /></button>
                {/* 動画の撮影の記録（filmTape.ts）。記録の間は升が金色（レビューの間の視点のボタンと同じ合図）。 */}
                <button type="button" data-film-record className={filmRecording ? "menu-tile film-recording" : "menu-tile"} onClick={toggleFilmRecording} aria-pressed={filmRecording} aria-label={filmRecording ? tr("撮影の記録を止めて保存", "Stop recording and save") : tr("撮影の記録を始める", "Start recording")} title={tr("撮影の記録", "Recording")}><HudIcon name="film" size={20} /></button>
                {inspectionMode && (
                  <select className="tool-select" aria-label={tr("車体検査視点", "Inspection view")} value={inspectionView} onChange={(event) => changeInspectionView(event.target.value as InspectionView)}>
                    {INSPECTION_VIEWS.map((view) => <option key={view} value={view}>{view}</option>)}
                  </select>
                )}
              </div>
            </div>
          ) : (<>
            <div className="menu-tiles">
            {/* 読み込みの画面へ戻る。全画面やホーム画面から開いたときは、ブラウザの読み直しが使えない（2026-12-25 作者）。
                読み込みは長いので、押し間違えないよう長押しにし、
                ☰ を続けて押した指からいちばん遠い左端に置く。乗り直しの記録も消え、始発から始まる。 */}
            <HoldTile role="menuitem" icon="restart" name={tr("リセット", "Reset")} holdName={tr("長押し", "Hold")} label={tr("リセット（長押しで、読み込みの画面からやり直す）", "Reset (hold to go back to the loading screen)")} onHold={() => { setMenuOpen(false); restartFromStart(); }} />
            {/* ブラウザの枠を消す。できない端末（iPhone の Safari・ホーム画面から開いたとき）では、消さずに
                薄くして押せなくする。全画面では Esc がブラウザに取られるので、一時停止の案内は P にしてある。 */}
            <button
              type="button"
              role="menuitem"
              className="menu-tile"
              disabled={!fullscreen.supported}
              aria-label={fullscreen.active ? tr("全画面を終える", "Exit full screen") : tr("全画面", "Full screen")}
              title={fullscreen.supported ? (fullscreen.active ? tr("全画面を終える", "Exit full screen") : tr("全画面", "Full screen")) : tr("この端末では全画面にできない", "Full screen is not available on this device")}
              onClick={() => { setMenuOpen(false); fullscreen.toggle(); }}
            ><HudIcon name={fullscreen.active ? "fsexit" : "fullscreen"} size={20} /><span className="tile-name" aria-hidden="true">{tr("全画面", "Full")}</span></button>
            <button type="button" role="menuitem" className="menu-tile" aria-label={tr("乗り方", "How to ride")} title={tr("乗り方", "How to ride")} onClick={() => { setMenuOpen(false); setShowHowTo(true); }}><HudIcon name="how-to" size={20} /><span className="tile-name" aria-hidden="true">{tr("乗り方", "Help")}</span></button>
            <button type="button" role="menuitem" className="menu-tile" aria-label={tr("出典", "Sources")} title={tr("出典と謝辞", "Sources & thanks")} onClick={() => { setMenuOpen(false); setShowSources(true); }}><HudIcon name="credits" size={20} /><span className="tile-name" aria-hidden="true">{tr("出典", "Sources")}</span></button>
            {/* 道具層への入口。入口はここだけ（D のキーは 2026-12-03 に外した。客席・定点では右へ回るキーで、視点で意味が変わっていた）。
                作り手の道具なので、配る版（build:static）では出さない（2026-12-26 作者）。 */}
            {!PUBLIC_BUILD && <button
              type="button"
              role="menuitem"
              className="menu-tile tool-toggle"
              onClick={() => { setMenuOpen(false); setToolPanelOpen(true); }}
              aria-controls="tool-drawer"
              aria-label={tr("ツールパネルを開く", "Open the tools")}
              title={tr("ツール", "Tools")}
            ><HudIcon name="tools" size={20} /><span className="tile-name" aria-hidden="true">{tr("ツール", "Tools")}</span></button>}
            </div>
            {/* 直線を待つ時間を縮める物。乗る人も使うので、ツールでなくここに置く（2026-12-26 作者）。 */}
            <label className="time-scale-control" title={tr("早送り（時間倍率）", "Fast forward (time scale)")}>
              <span aria-hidden="true">{tr("早送り", "Speed")}</span>
              <input aria-label={tr("早送り（時間倍率）", "Fast forward (time scale)")} type="range" min="1" max="8" step="0.5" value={timeScale} onInput={(event) => setTimeScale(Number(event.currentTarget.value))} onChange={(event) => setTimeScale(Number(event.target.value))} />
              <output>×{timeScale.toFixed(1)}</output>
            </label>
            <EditionStyleSwitch />
            {/* 画質。読み込みの画面のボタンは、速い端末では選ぶ前に締め切られる（PC で約3秒）ので、走り出してからも
                替えられる口を置く。描画の設定は読み込みで決まるので、替えるのは再起動（同じ所へ読み直す）。 */}
            <div className="menu-quality" role="group" aria-label={tr("画質", "Graphics")}>
              <span aria-hidden="true">{tr("画質", "Graphics")}<small>{tr("長押しで再起動", "Hold to restart")}</small></span>
              {qualityState.steps.map((value) => (
                <HoldTile key={value} icon={QUALITY_ICONS[value]} name={LOADING_TEXT[locale].deviceKinds[value][1]} holdName={tr("長押し", "Hold")} current={value === qualityState.kind} label={tr(`画質 ${LOADING_TEXT.ja.deviceKinds[value][1]}（長押しで、いまの場所から再起動）`, `Graphics: ${LOADING_TEXT.en.deviceKinds[value][1]} (hold to restart from where you are)`)} onHold={() => { setMenuOpen(false); restartWithQuality(value); }} />
              ))}
            </div>
          </>)}
        </div>
      </nav>

      <section className="sim-stage" aria-label={tr("デハ200形 運転画面", "Deha 200 driving view")} data-camera-mode={cameraMode} data-time-scale={timeScale} data-distance={Math.round(snapshot.distance)} data-running={snapshot.running} data-run-direction={snapshot.direction > 0 ? "outbound" : "inbound"} data-inspection={inspectionMode} data-focal-length-mm={focalLengthMm.toFixed(1)} data-scenario-id={scenarioId} data-world-edition-id={activeScenario.worldProfile.id} data-world-lifecycle={worldLifecycle}>
        <canvas ref={canvasRef} className="three-canvas" aria-label={tr("渋谷から三軒茶屋までを走行するデハ200形の3D表示。ドラッグで視点変更、ホイールまたはピンチで焦点距離変更", "3D view of the Deha 200 running from Shibuya to Sangen-jaya. Drag to look around; use the wheel or pinch to change the focal length")} />
        <div className="vignette" aria-hidden="true" />
        {/* キーの一覧は上の段の流れの外に置き、画面の真ん中に重ねる。 */}
        {keyListOpen && <KeyList onClose={() => setKeyListOpen(false)} />}
        <div className="grain" aria-hidden="true" />
        {filmBeat !== null && !renderDead && <FilmCaption beat={filmBeat} store={loadingStore} segments={loadSegments(OTHER_TRAIN_POOL_SIZE, locale, scenarioProfile(scenarioId).edition)} skipped={filmSkipped} onSkip={skipFilm} />}
        {showGuide && filmBeat === null && <StartGuide store={loadingStore} onPractice={startPractice} onRide={closeStartGuide} />}
        {walking && <div ref={walkCurtainRef} className="walk-curtain" aria-hidden="true" />}
        {practice && !walking && !menuOpen && !toolPanelOpen && !keyListOpen && (
          <Practice
            practice={practice}
            arriving={arriving}
            lookSince={lookSince}
            opening={openingNow}
            tower={(opening?.id === "tower" || opening?.id === "town") && !missedTown}
            year={activeScenario.representedYearLabel}
            waiting={practiceWaiting}
            slopePhase={slopePhase}
            looks={practiceLooks}
            powered={powerNotch > 0}
            doors={snapshot.doors}
            stepsUsed={stepsUsedAt(trainCentreM)}
            doorOutside={doorOutside}
            viewMenuOpen={viewMenuOpen}
            tapOpen={tapOpen}
            tapUsed={tapUsed}
            onTapTaught={onTapTaught}
            bound={destinationFor(snapshot.direction)}
            runEnd={terminusStopFor(snapshot.direction).name}
            returnTo={destinationFor(oppositeDirection(snapshot.direction))}
            stopName={practiceStopFor(trainCentreM, snapshot.direction, isLeaveStep(practiceStep) ? practiceLeavingStop(trainCentreM, snapshot.direction) : practiceLeaving).name}
            stopAwayM={practiceStops.aheadM}
            stopOffset={practiceStopOffset(trainCentreM, snapshot.direction, practiceLeaving)}
            stopPhase={practiceWaiting ? (practiceStalled ? "short" : "ride") : practiceStop}
            trainCentreM={trainCentreM}
            direction={snapshot.direction}
            soundOn={soundOn}
            onward={onward && { name: onward.stop.name, toEndM: onward.toEndM }}
            onClose={closeAllGuides}
          />
        )}
        {speedTip && !practice && !viewTips.shown && !menuOpen && !viewMenuOpen && !toolPanelOpen && !keyListOpen && <SpeedTip />}
        {yearTapMark && <YearTapLabel key={yearTapMark.id} mark={yearTapMark} year={activeScenario.representedYearLabel} />}
        {viewTips.shown && <ViewTips key={viewTips.shown} view={viewTips.shown} onClose={viewTips.close} />}
        {cameraMode === "sights" && <SightCaption shotId={sightShotId} edition={scenarioProfile(scenarioId).edition} mode={sightCaptionMode} />}
        {/* 上段は1本の横並び：左に現在地、中央の列に年代・視点とその下に出る
            もの（レビューのレイヤ・計測）、右は右上ボタンの分を空ける。
            それぞれを別々に絶対配置していたころは、互いの幅を知らずに重なった。 */}
        <div className="hud-top">
        {/* 左上：現在地（1行、2026-10-25）。行き先と停留場は主幹制御器の上へ移した（2026-10-31 作者、B2）。
            スマホ縦では上の段の下へ、薄い帯で重ねる。 */}
        <div className="hud-left">
        <div className="scene-label" data-run-direction={snapshot.direction > 0 ? "outbound" : "inbound"}>
          {/* 走っている区間（前の停留場 → 次の停留場）と、次の停留場までの残り、勾配、カメラの値。通りの名前は
              出さない：道玄坂上から先がほとんど同じ字で、どこを走っているか分からなかった（2026-12-25 作者）。
              駅名は、街の停留場の名板と同じ字。 */}
          <b aria-label={previousStop ? tr(`${previousStop.name}から${nextStop.name}へ`, `${previousStop.name} to ${nextStop.name}`) : nextStop.name}>{previousStop && <>{previousStop.name}<HudIcon name="arrow-right" size={13} /></>}{nextStop.name}</b>
          <span className="stop-remaining" style={{ minWidth: `calc(${stopDistanceDigits(previousStop, nextStop, snapshot.direction)}ch + ${locale === "ja" ? 33 : 29}px)` }} role="img" aria-label={passedStop ? tr(`${nextStop.name}を ${Math.round(stopDistance)} m 行き過ぎ`, `${Math.round(stopDistance)} m past ${nextStop.name}`) : tr(`${nextStop.name}まで、あと ${Math.round(stopDistance)} m`, `${Math.round(stopDistance)} m to ${nextStop.name}`)}>{locale === "ja" && !passedStop && <small>あと</small>}{Math.round(stopDistance)}m{(locale === "en" || passedStop) && <small>{passedStop ? tr("過ぎ", "past") : "left"}</small>}</span>
          {/* 勾配は運転士が受ける向きで出す。datumは片方向のままで、ここで
              符号を掛けるだけ——線形を方向ごとに持たないのと同じ理由。 */}
          <span aria-label={tr("勾配", "Gradient")}><HudIcon name="grade" size={13} /><HudValue widest={HUD_WIDEST.grade} align="left">{snapshot.grade * snapshot.direction >= 0 ? "+" : "−"}{Math.abs(snapshot.grade * snapshot.direction * 10).toFixed(1)}‰</HudValue></span>
          <ViewpointRows readout={viewpointReadout} place="label" />
        </div>
        </div>

        <div className="hud-center">
        {/* 上の段は「年代・視点」の2つだけ（2026-10-25、UI整理 案A）。どの幅でも
            1段に収め、2段にしない。その視点だけの物は左下の段、
            レビュー（街の点検）はツールの中。 */}
        <div className="camera-controls" aria-label={tr("カメラ操作", "Camera controls")}>
          {/* 年代トグル。どちらの年代があるかが一目で分かるよう、2つとも出す
              （2026-10-25、作者が「大事なので残す」）。scenario IDも実装状況も
              見せない。2026-09-06に公開した。それまでは `?scenarioDev=1` が要り、
              スマホから開いた人には切替が存在しないのと同じだった。 */}
          <div className="era-switch" role="group" aria-label={tr("年代切り替え", "Year")}>
            {SCENARIO_RUNTIME_PROFILES.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className={scenarioId === profile.id ? "active" : ""}
                aria-pressed={scenarioId === profile.id}
                onClick={() => chooseYear(profile.id as ScenarioId)}
              >{profile.representedYearLabel}</button>
            ))}
          {/* 透過ビュー（modernSightAids.ts）の入・切。今の街のビルを透かして1969年の電車と
              軌道を見せるのがこの作品の鍵なので、一覧の中ではなく年代の右に出す（2026-11-11 作者）。
              年代と同じ枠の中に置き、金色の高さを年代と揃える（同日「アイコンの高さを揃えて」）。
              透かすのは2025年の街なので、2025年に付く物として年代の枠に置く。一度視点の右へ
              移したが、同日作者「2025につくものなので」で戻した。
              押すと線画・透過をまとめて入・切する。項目ごとの入・切と「自動」は視点の一覧。 */}
          <button
            type="button"
            className={sightAidsOn ? "sight-aid-button active" : "sight-aid-button"}
            aria-pressed={sightAidsOn}
            aria-label={sightAidsOn ? tr("透過ビューを切る", "Turn the overlay off") : tr("透過ビューを入れる", "Turn the overlay on")}
            title={sightAidsOn ? tr("透過 入", "Overlay on") : tr("透過 切", "Overlay off")}
            onClick={() => applySightAidChoice(sightAidsOn
              ? { portal: false, sightTube: false }
              : { portal: true, sightTube: true })}
          ><HudIcon name="see" /></button>
          </div>
          <div className="view-switch">
            <button
              type="button"
              className={["view-button", viewMenuOpen && "active", cameraMode === "review" && "reviewing"].filter(Boolean).join(" ")}
              onClick={() => { setMenuOpen(false); setViewMenuOpen((open) => !open); }}
              aria-expanded={viewMenuOpen}
              aria-controls="view-menu"
              aria-label={tr(`視点：${CAMERA_MODE_LABELS.ja[cameraMode]}。視点を選ぶ`, `View: ${CAMERA_MODE_LABELS.en[cameraMode]}. Choose a view`)}
              title={CAMERA_MODE_LABELS[locale][cameraMode]}
            ><HudIcon name={CAMERA_MODE_ICONS[cameraMode]} /><span className="view-caret" aria-hidden="true">▾</span></button>
            <div id="view-menu" className="view-menu" role="menu" aria-label={tr("視点", "View")} hidden={!viewMenuOpen}>
              {viewValuesOpen && cameraMode === "fixed" ? (
                <FixedViewPanel readout={viewpointReadout} onApply={applyViewpointWithEdition} onBack={() => setViewValuesOpen(false)} />
              ) : (<>
              {/* 一覧に入れるのは、どの視点でも使う物だけ：視点の6つ、線画と透過、色の5つ（2026-11-12 作者）。
                  その視点だけの物（電車へ戻る・視点の値・字幕）は左下に出すので、一覧の形は視点で
                  変わらない。レンズの行は置かない（値はカメラの値にいつも出ていて、動かすのはピンチ・ホイールか、
                  追尾と俯瞰のスライダ）。今の視点をもう一度押すと、向きとレンズを正面に戻す。 */}
              <div className="view-menu-tiles">
                {RIDER_VIEWS.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    role="menuitemradio"
                    aria-checked={cameraMode === mode}
                    aria-label={CAMERA_MODE_LABELS[locale][mode]}
                    title={cameraMode === mode ? tr(`${CAMERA_MODE_LABELS.ja[mode]}（もう一度押すと正面に戻す）`, `${CAMERA_MODE_LABELS.en[mode]} (press again to face forward)`) : CAMERA_MODE_LABELS[locale][mode]}
                    className={cameraMode === mode ? "menu-tile active" : "menu-tile"}
                    onClick={() => { keepChosenView(); if (cameraMode === mode) resetView(); else goToView(mode); setViewMenuOpen(false); }}
                  ><HudIcon name={CAMERA_MODE_ICONS[mode]} size={20} /><span className="tile-name" aria-hidden="true">{CAMERA_MODE_SHORT[locale][mode]}</span></button>
                ))}
              </div>
              <i className="menu-separator" aria-hidden="true" />
              {/* 透過ビュー（modernSightAids.ts）。線画と透過を1つずつ入・切する。視点を変えても
                  選んだ物は残る。「自動」は 2026-11-12 にやめた。動画でも同じ名前で選ぶ。 */}
              <SightAidSwitch
                choice={sightAidChoice}
                onToggle={(key, on) => applySightAidChoice({ ...sightAidChoice, [key]: on })}
              />
              {/* 色の見え方（colorLook.ts）。G キーでも順に送る。札は空の色と地面の色の2色で、基準の2色に
                  そのルックの色の整え方を実際に掛けた色（押した結果の色と合わせる）。 */}
              <div className="color-look-switch" role="radiogroup" aria-label={tr("色の見え方", "Colour look")}>
                {COLOR_LOOK_IDS.map((id) => {
                  const { sky, ground } = lookSwatch(id);
                  const css = (c: readonly number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")})`;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={colorLook === id}
                      aria-label={LOOKS[id].label[locale]}
                      className={colorLook === id ? "look-swatch active" : "look-swatch"}
                      style={{ background: `linear-gradient(${css(sky)} 55%, ${css(ground)} 55%)` }}
                      title={id === "none" ? tr("色を整えない（G キーで順に送る）", "No colour grading (G cycles)") : tr(`${LOOKS[id].label.ja}（G キーで順に送る）`, `${LOOKS[id].label.en} (G cycles)`)}
                      onClick={() => setColorLook(id)}
                    ><span className="tile-name" aria-hidden="true">{LOOKS[id].label[locale]}</span></button>
                  );
                })}
              </div>
              </>)}
            </div>
          </div>
        </div>
        {focalHintVisible && !viewMenuOpen && (
          <output className="focal-hint" aria-live="polite"><HudValue widest={HUD_WIDEST.focalHint}>{Math.round(focalLengthMm)}</HudValue><small>mm</small></output>
        )}


        {showDebugMetrics && (
          <aside id="debug-metrics-panel" className="debug-metrics-panel" aria-label={tr("必須計測", "Metrics")} data-recording={debugRecording}>
            <header><span>B02A / LIVE METRICS</span><b>{debugRecording ? "REC" : "READY"}</b></header>
            <dl>
              <div><dt>FPS</dt><dd>{debugMetrics.fps.toFixed(1)}</dd></div>
              <div><dt>1% LOW</dt><dd>{debugMetrics.onePercentLowFps.toFixed(1)}</dd></div>
              <div><dt>CAM ERR</dt><dd>{debugMetrics.cameraPoseErrorM.toFixed(4)} m</dd></div>
              <div><dt>DRAW</dt><dd>{debugMetrics.drawCalls}</dd></div>
              <div><dt>TRI</dt><dd>{debugMetrics.triangles.toLocaleString()}</dd></div>
              <div><dt>ROUTE s</dt><dd>{debugMetrics.routeDistanceM.toFixed(2)} m</dd></div>
              <div className="debug-coordinate"><dt>LOCAL XYZ</dt><dd>{debugMetrics.routeX.toFixed(3)} / {debugMetrics.routeY.toFixed(3)} / {debugMetrics.routeZ.toFixed(3)}</dd></div>
            </dl>
            <footer>
              <span>{debugMetrics.recordedSamples} samples · tamaden-local-enu-v1</span>
              <button type="button" onClick={toggleDebugRecording}>{debugRecording ? tr("記録停止", "Stop recording") : tr("記録開始", "Start recording")}</button>
              <button type="button" onClick={saveDebugMetrics} disabled={debugMetrics.recordedSamples === 0}>{tr("JSON保存", "Save JSON")}</button>
            </footer>
          </aside>
        )}

        </div>
        </div>

        {/* 計器と把手は実車の並び（2026-10-30）：左に主幹制御器、右にブレーキ弁を並べ、
            眉型の速度計はブレーキ弁の上（実車もブレーキ弁の奥）、圧力計と行き先・ワープは
            主幹制御器の上。力行・制動のボタンはそれぞれの把手の真下。左下は空けて、客席の
            スティックを置く。 */}
        <div className="cab-console">
          {/* 左下：その視点だけの物（2026-11-12 作者）。下から行き先、切り替えと動作の段（押して切り替える物）、
              動かす物の段（押し続けて動かす物）。段の高さと位置はどの視点でも同じで、左端を行き先にそろえる。
              使えない物は消さずに薄くして押せなくする。運転席には無い。
              レンズのスライダは追尾と俯瞰だけ——どちらもピンチ・ホイールが距離なので、画角を変える
              所がほかに無い（ほかの視点はピンチ・ホイールがレンズ）。
              扉のボタンだけは運転の操作なので、運転席を含むどの視点でも段の左端に出す（2026-11-14 作者
              「マスコンの左側、ビューの当たり」）。 */}
          {cameraMode !== "review" && (
            <div className="view-aux">
              {/* 停止目標。停留場の 250 m 手前から濃くなって出る。印を緑（±18 m）に入れて止まれば、扉が開く。安全地帯と扉の
                  ボタンのある左に置く。着いて止まったら、しばらく「三宿 停車」に入れ替わる。練習の札が「できた」を言う
                  あいだは出さない。折り返す所では、折り返すまで「お疲れさまでした」を出す。 */}
              <div className="stop-guide">
                {stopNotice ? <StopNotice notice={stopNotice} direction={snapshot.direction} doorsOpen={snapshot.doors !== "closed"} trackBusy={snapshot.waitingForDepartureTrack} /> : <StopGauge stopName={nextStop.name} remainingM={stopRemainingM} />}
              </div>
              {(cameraMode === "passenger" || cameraMode === "fixed") && (
                <div className="view-aux-row view-aux-movers">
                  <PassengerStick
                    onInput={setPassengerStick}
                    label={cameraMode === "fixed" ? tr("定点を動かす（上下で前後、左右で回る）。キーボードは W・S で前後、A・D で回る", "Move the fixed view (up/down to go forward/back, left/right to turn). Keyboard: W/S forward/back, A/D turn") : undefined}
                  />
                  {cameraMode === "fixed" && (
                    // 高さの上下は1つの枠に上と下を入れた1つの部品。上を上、下を下に縦に並べる。
                    <div className="fixed-rise" role="group" aria-label={tr("定点の高さ", "Fixed view height")}>
                      {([[1, "height-up", "上げる", "Raise"], [-1, "height-down", "下げる", "Lower"]] as const).map(([rise, icon, name, nameEn]) => (
                        <button
                          key={rise}
                          type="button"
                          aria-label={tr(`定点を${name}（押しているあいだ）`, `${nameEn} the fixed view (while held)`)}
                          onPointerDown={(event) => {
                            setFixedRise(rise);
                            // 指が少し外へずれても、離すまで押したままにする。
                            try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 合成の入力など */ }
                          }}
                          onPointerUp={() => setFixedRise(0)}
                          onPointerCancel={() => setFixedRise(0)}
                          onLostPointerCapture={() => setFixedRise(0)}
                        ><HudIcon name={icon} /></button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div className="view-aux-row view-aux-toggles">
                {/* 側扉（戸扉扱い）。扱えるとき（停留場の窓 ±18 m の中で止まっている、または戸が開いている・動いて
                    いる）だけ出す（2026-11-16 作者「扱いの時だけ」）。本当は車掌が扱うが、便宜的に運転士が扱う。
                    閉まり切るまで力行は効かない（戸閉め連動）。絵は、押すと
                    どうなるか（開ける・閉める）を、エレベーターと同じ向き合う三角で言う。 */}
                {snapshot.doorsOperable && (<span className="door-control">
                  <button
                    type="button"
                    className={snapshot.doors === "closed" ? "aux-button" : "aux-button active"}
                    aria-pressed={snapshot.doors !== "closed"}
                    aria-label={snapshot.doors === "open" || snapshot.doors === "opening" ? tr("扉を閉める", "Close the doors") : tr("扉を開ける", "Open the doors")}
                    title={snapshot.doors === "open" || snapshot.doors === "opening" ? tr("扉を閉める（O）", "Close the doors (O)") : tr("扉を開ける（O）", "Open the doors (O)")}
                    onClick={toggleDoors}
                  ><HudIcon name={snapshot.doors === "open" || snapshot.doors === "opening" ? "door-close" : "door-open"} /></button>
                  {/* 扉が開いたままでは力行が効かない（戸閉め連動）。入れるたびに、理由を少しのあいだ出す。 */}
                  <span className="door-note" role="status">
                    {powerNotch > 0 && (snapshot.doors === "open" || snapshot.doors === "opening") && <span key={powerNotch} className="start-tip" data-side="above">{tr("扉を閉めてから", "Close the doors first")}<small>{tr("閉まると走り出す", "Then the tram starts")}</small></span>}
                  </span>
                </span>)}
                {cameraMode === "passenger" && (
                  // 座る＝席に掛けた人、立つ＝上の棒をつかんで立つ人。押すとその姿になる。席から遠いときは薄く。
                  <button
                    type="button"
                    className="aux-button"
                    disabled={!passengerSeated && !passengerSeatNearby}
                    aria-label={passengerSeated ? tr("立つ", "Stand up") : tr("座る（席の近くで）", "Sit down (near a seat)")}
                    title={passengerSeated ? tr("立つ", "Stand up") : tr("座る", "Sit down")}
                    onClick={togglePassengerSeat}
                  ><HudIcon name={passengerSeated ? "stand" : "sit"} /></button>
                )}
                {(cameraMode === "follow" || cameraMode === "map") && lensSlider}
                {cameraMode === "follow" && (
                  <button
                    type="button"
                    className="aux-button follow-flip"
                    aria-label={tr(`追尾の向きを替える（今は${followPreset === "rear" ? "後ろから" : "前から"}）`, `Switch the chase side (now from ${followPreset === "rear" ? "behind" : "ahead"})`)}
                    title={tr("追尾の向きを替える（後ろから⇄前から）", "Switch the chase side (behind ⇄ ahead)")}
                    onClick={() => changeFollowPreset(followPreset === "rear" ? "front" : "rear")}
                  ><HudIcon name="flip" /></button>
                )}
                {cameraMode === "map" && (<>
                  {/* 電車へ戻るはここの1か所だけ（ダブルタップでも戻る）。電車から離れていないときは薄く。 */}
                  <button type="button" className="aux-button" disabled={!mapDetached} aria-label={tr("電車へ戻る", "Back to the tram")} title={tr("電車へ戻る", "Back to the tram")} onClick={returnMapToTrain}><HudIcon name="locate-train" /></button>
                </>)}
                {cameraMode === "fixed" && (
                  <button
                    type="button"
                    className={viewMenuOpen && viewValuesOpen ? "aux-button active" : "aux-button"}
                    aria-label={tr("視点の値", "View values")}
                    title={tr("視点の値", "View values")}
                    onClick={() => { setMenuOpen(false); setViewMenuOpen(true); setViewValuesOpen(true); }}
                  ><HudIcon name="values" /></button>
                )}
                {cameraMode === "sights" && (<>
                  {/* 構図を前・次へ（← → と同じ。sightsView.ts）。端と、戻る向き（追尾の構図だけ）では薄く。 */}
                  <button type="button" className="aux-button" disabled={snapshot.direction !== DOWN || sightShotId === SIGHTS.shots[0].id} aria-label={tr("前の構図", "Previous shot")} title={tr("前の構図（←）", "Previous shot (←)")} onClick={() => { controlsRef.current.sightsNudge.step = -1; }}><HudIcon name="arrow-left" /></button>
                  <button type="button" className="aux-button" disabled={snapshot.direction !== DOWN || sightShotId === SIGHTS.shots[SIGHTS.shots.length - 1].id} aria-label={tr("次の構図", "Next shot")} title={tr("次の構図（→）", "Next shot (→)")} onClick={() => { controlsRef.current.sightsNudge.step = 1; }}><HudIcon name="arrow-right" /></button>
                </>)}
                {cameraMode === "sights" && (
                  <button
                    type="button"
                    className={sightCaptionMode === "on" ? "aux-button active" : "aux-button"}
                    aria-pressed={sightCaptionMode === "on"}
                    aria-label={tr("見どころの名前の字幕", "Sight captions")}
                    title={tr("見どころの名前の字幕", "Sight captions")}
                    onClick={() => changeSightCaptionMode(sightCaptionMode === "on" ? "off" : "on")}
                  ><HudIcon name={sightCaptionMode === "on" ? "caption-on" : "caption-off"} /></button>
                )}
              </div>
            </div>
          )}
          {/* ツーハンドル。左の主幹制御器は力行だけ、右のブレーキ弁は制動だけを
              動かす。運転系のノッチは1本の値なので、制動を入れれば力行は切れる。 */}
          <section className="controller cab-handles" aria-label={tr("主幹制御器とブレーキ弁", "Controller and brake valve")}>
            <div className="handle-column">
              <div className="handle-instruments master-instruments">
                {/* 行き先と停留場は主幹制御器のすぐ上（2026-10-31 作者、B2）。運転にかかわる操作は左手の側。 */}
                <RouteSwitch direction={snapshot.direction} distanceM={snapshot.distance + TRAIN_START_OFFSET} onDirection={changeDirection} onStop={moveToStop} />
                {/* 運転台の圧力計2つ。赤針がブレーキシリンダー、黒針が元空気だめ。 */}
                <div className="air-gauges">
                  <PressureGauge label="BC" kpa={cabGauges.bcKpa} needle="#c23a2c" />
                  <PressureGauge label="MR" kpa={cabGauges.mrKpa} />
                </div>
              </div>
              <MasterController power={powerNotch} onSelect={operatePower} guide={leverGuide.go} reverser={snapshot.reverser} onReverser={operateReverser} />
              {/* 力行は緑の ▲、制動は赤茶の ▼（2026-11-12 作者）。字は読み上げにだけ。 */}
              <button className="power-button" onClick={() => stepHandles(1)} aria-label={tr("力行（1段）", "Throttle (one notch)")} title={tr("力行（↑）", "Throttle (↑)")}><HudIcon name="power" size={16} /></button>
            </div>
            <div className="handle-column">
              <div className="handle-instruments brake-instruments">
                {/* 計器を載せるメーター板（1999年の写真のねじ止めの灰色の鋼板）。タブレット・大きな
                    画面では圧力計2つと速度計をこの1枚に、実車と同じ左から圧力計・圧力計・速度計の順で並べる。 */}
                <i className="meter-plate" aria-hidden="true" />
                <Speedometer speed={snapshot.speed} />
              </div>
              <BrakeValve command={brakeCommand} emergency={snapshot.emergency} onCommand={operateBrake} onEmergency={operateEmergency} guide={leverGuide.stop} />
              <button className="brake-button" onClick={() => stepHandles(-1)} aria-label={tr("制動（1段）", "Brake (one notch)")} title={tr("制動（↓）", "Brake (↓)")}><HudIcon name="brake" size={16} /></button>
            </div>
          </section>
        </div>

        {cameraMode === "review" && (
          /* レビュー中だけ出るレイヤ切替。年代トグルはそのまま効くので、同じ場所・同じ縮尺で1969年と2025年を
             往復できる。運転台を畳むので、左下の段の所に置く。絵は 2026-11-12 作者：地形＝起伏の線、街路＝道、
             建物、高架＝橋脚の上の桁、手作業asset＝鉛筆、OSM参照＝折った地図。OSM を出している間は、その表示を
             横に添える（ODbL）。 */
          <div className="review-layers" role="group" aria-label={tr("レビュー表示レイヤ", "Review layers")}>
            {([["terrain", tr("地形", "Terrain"), "terrain"], ["streets", tr("街路", "Streets"), "street"], ["buildings", tr("建物", "Buildings"), "bldg"], ["elevated", tr("高架", "Viaduct"), "viaduct"], ["authored", tr("手作業asset", "Hand-built assets"), "pencil"], ["osm", tr("OSM参照", "OSM reference"), "osm"]] as Array<[string, string, HudIconName]>)
              .map(([kind, label, icon]) => (
                <button
                  key={kind}
                  type="button"
                  className={reviewLayers[kind] ? "menu-tile active" : "menu-tile"}
                  aria-pressed={reviewLayers[kind]}
                  aria-label={label}
                  title={label}
                  onClick={() => toggleReviewLayer(kind)}
                ><HudIcon name={icon} size={20} /></button>
              ))}
            {reviewLayers.osm && <span className="review-hint">© OpenStreetMap contributors（ODbL 1.0）</span>}
          </div>
        )}
        {/* 左上の地の文字：視点の値（座標）と出典。出典は、データそのものを加工して絵の中に入れている物だけを
            常に出す（2026-12-25 作者）。見て読んだだけの資料（空中写真・空撮など）は「出典と謝辞」の窓に
            まとめ、1969年の句でそこを指す。書き方は1969年版と2025年版で同じ。リンクは置かず、地の文字だけ
            （隅のリンクは押し間違える、2026-11-02 作者）。折れるのは句の切れ目だけ。
            PLATEAU：両方の版の地形と道路の範囲、2025年の建物・高架。OpenStreetMap：両方の版の街路と通り名。 */}
        <div className="map-credit">
          <ViewpointRows readout={viewpointReadout} place="below" />
          <p className="credit-line">
            <span className="credit-house">{HOUSE_NAME}</span>
            <span className="credit-item"><small>{tr("建物（1969）・車両", "1969 bldgs, trams")}</small><span className="credit-more">{tr("資料から復元　出典一覧は", "restored, sources in")}<HudIcon name="menu" size={12} /></span></span>
            <span className="credit-item"><small>建物（2025）・地形</small><span>PLATEAU（国土交通省）を加工</span></span>
            <span className="credit-item"><small>街路</small><span>© OpenStreetMap</span></span>
          </p>
        </div>
        {/* どの版の画か。スクショからたどるためだけの字なので、右下に小さく置く（2026-12-25 作者）。 */}
        {WORK_VERSION && <p className="work-version">v{WORK_VERSION}</p>}
      </section>


      {showHowTo && <HowToRide years={SCENARIO_RUNTIME_PROFILES.map((profile) => profile.representedYearLabel)} onPractice={startPractice} onClose={() => setShowHowTo(false)} />}
      {showSources && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowSources(false); }}>
          <section className="sources-modal" role="dialog" aria-modal="true" aria-labelledby="sources-title">
            <button className="modal-close" onClick={() => setShowSources(false)} aria-label={tr("出典の窓を閉じる", "Close sources")}>×</button>
            <h2 id="sources-title">{tr("出典と謝辞", "Sources & thanks")}</h2>
            <LocaleChoice />
            <AboutWorkSection />
            <h3>{tr("使ったデータ", "Data used")}</h3>
            <h4>{tr("加工して、配る物に入れているデータ", "Processed and included in this work")}</h4>
            <dl className="credit-list">
              <div><dt>{"地形と道路の範囲（1969・2025）、建物（2025）、上通の先から三軒茶屋までの今も立つ建物（1969）"}</dt><dd><a href={PLATEAU_URL} target="_blank" rel="noreferrer"><Phrases text={"「3D都市モデル\u200b（Project PLATEAU）\u200b渋谷区・\u200b目黒区・\u200b世田谷区（2025年度）」\u200b（国土交通省）\u200bを加工して作成"} /></a></dd></div>
              <div><dt>{"玉電ビルの位置、渋谷駅前の建物の外形（1969）"}</dt><dd><a href={PLATEAU_URL} target="_blank" rel="noreferrer"><Phrases text={"「3D都市モデル\u200b（Project PLATEAU）\u200b東京都23区（2020年度）」\u200b（国土交通省）\u200bを加工して作成"} /></a></dd></div>
              <div><dt>{"街路・通り名"}</dt><dd><a href={OSM_COPYRIGHT_URL} target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>{"（Open Database License）"}</dd></div>
              <div><dt>{"高架の高さ（2025）"}</dt><dd><a href={TOKYO_POINT_CLOUD_URL} target="_blank" rel="noreferrer">{"「東京都デジタルツイン実現プロジェクト 区部点群データ」（東京都）から測って作成"}</a></dd></div>
            </dl>
            <p className="credit-note">{tr("左上の視点の緯度・経度は JGD2011、標高は東京湾平均海面からの高さ。どちらも PLATEAU と同じ基準です。", "The viewpoint at the top left is given in JGD2011 latitude and longitude, with elevation above mean sea level in Tokyo Bay. PLATEAU uses the same datums.")}</p>
            <h4>{tr("参照して作り、そのものは入れていないデータ", "Consulted, but not itself included")}</h4>
            <dl className="credit-list">
              <div><dt>{"線路・建物（1969）"}</dt><dd><a href={GSI_TILE_LIST_URL} target="_blank" rel="noreferrer"><Phrases text={"空中写真（1961〜1969年）\u200b（国土地理院）\u200bを参照して作成"} /></a><small>{"渋谷の駅前の道と広場の一部は、この写真から形を得た"}</small></dd></div>
              <div><dt>{"橋脚の位置、玉川通りの縁石の位置（2025）"}</dt><dd><a href={ROAD_BASEMAP_URL} target="_blank" rel="noreferrer">{"「道路台帳附図」（国土交通省 全国道路基盤地図等データベース）を参照して作成"}</a></dd></div>
            </dl>
            <h3>{tr("寸法や形を判読した資料", "Sources read for sizes and shapes")}</h3>
            <p className="sources-lead">{tr("1969年の街と電車を復元できたのは、当時の姿を撮り、調べ、残してくださった方々のおかげです。ありがとうございます。", "The 1969 city and trams could be reconstructed thanks to the people who photographed, researched and preserved a record of them. Thank you.")}</p>
            <p className="sources-lead">{tr("寸法や位置、色、形などを参考にして作り、出来た物を資料と見比べました。ここに挙げた写真・映像・図・録音そのものは作品に入れていません。", "Details such as sizes, positions, colours and shapes were used as reference in making this work, and the results were compared with the sources. None of the photographs, footage, drawings or recordings listed here is itself included.")}</p>
            <p className="sources-lead">{tr("名前は参考にした資料を示すもので、協力や監修を受けたという意味ではありません。資料の権利は持ち主にあります。ぜひ持ち主の頁や元の本でご覧ください。", "Names show which sources were consulted and do not imply cooperation or supervision. Rights in the sources belong to their owners. Please do visit their pages and the original books.")}</p>
            {REFERENCE_GROUPS.map((group) => (
              <Fragment key={group.title.ja}>
                <h4>{group.title[locale]}</h4>
                <SourceList entries={group.entries} />
              </Fragment>
            ))}
            <h3>{tr("作者の資料", "The author’s own material")}</h3>
            <SourceList entries={AUTHOR_SOURCES} />
            <p className="credit-note">{tr("プログラムの実装には AI の支援を受けました。何がどこに在ったか、どんな形だったかは、作者が資料から決めています。", "AI assisted with the programming. What stood where, and what it looked like, was decided by the author from the sources.")}</p>
            <h3>{tr("謝辞", "Thanks")}</h3>
            <p className="acknowledgements">
              <b>{tr("電車とバスの博物館", "Train and Bus Museum (電車とバスの博物館)")}</b>
              {tr("デハ204を保存し、公開してくださっていることに感謝します。実物を間近に見られたおかげで、車内と運転台を形にできました。", "I am grateful to the museum for preserving Deha 204 and keeping it on public display. Seeing the real car up close made it possible to model its interior and cab.")}
            </p>
            <h3>{tr("書体とソフトウェア", "Typefaces and software")}</h3>
            <dl className="credit-list">
              {LICENCES.map((entry) => (
                <div key={entry.name}><dt>{entry.name}</dt><dd>{entry.note[locale]}{tr("・", " · ")}<a href={entry.href} target="_blank" rel="noreferrer">{entry.licence}</a></dd></div>
              ))}
            </dl>
          </section>
        </div>
      )}
      <LoadingScreen store={loadingStore} startYear={scenarioProfile(scenarioId).edition} failed={buildFailed} onRetry={retryAfterFailure} stopped={renderDead ? restartHere : null} onQuality={restartWithQuality} />
      {restarting && <div className="restarting" role="status">{tr("再起動中", "Restarting")}</div>}
    </main>
  );
}

/** 「出典と謝辞」の窓の、何に使ったか（左）と出典（右）の表。 */
function SourceList({ entries }: { entries: (typeof AUTHOR_SOURCES) }) {
  return (
    <dl className="credit-list">
      {entries.map((entry) => (
        <div key={entry.source}><dt>{entry.use}</dt><dd>{entry.href ? <a href={entry.href} target="_blank" rel="noreferrer">{entry.source}</a> : entry.source}</dd></div>
      ))}
    </dl>
  );
}

/**
 * 出典の文を、\u200b で区切った句ごとに折り返さずに並べる。句の中（「東京ヘリ撮50年」など）で
 * 行が折れると読みにくいので、折れるのは句の切れ目だけにする（2026-11-12）。
 */
function Phrases({ text }: { text: string }) {
  const parts = text.split("\u200b");
  if (parts.length === 1) return <>{text}</>;
  // 句と句のあいだには <wbr> を置く。かぎかっこが続く所（」（）は、それが無いと折れない。
  return <>{parts.map((part, index) => <Fragment key={index}>{index > 0 && <wbr />}<span className="phrase">{part}</span></Fragment>)}</>;
}

/**
 * 起動の待ち画面（B10、2026-10-28）。server が描く最初の HTML から出ているので、
 * プログラムが届く前（低速4Gで数秒）から見える。そのあいだは進みが分からないので
 * 帯の光だけを流し、組み立てに入ってからは区切りごとに帯を伸ばす。光と回る輪は
 * compositor で動くので、組み立て中にメインスレッドが塞がっても止まらない。
 * 題の画面で止まっていると取られないよう、帯の上に「読み込み中」と百分率を大きく出し、
 * 終わると何ができるかを書く（2026-12-18・12-25 作者）。
 */
/** 残りのおよその時間（loadingTime.ts）。区切りが替わったときと、手の空いた 0.5 秒ごとに見直す。 */
function useRemainingLabel(store: LoadingStore, locale: Locale): string {
  const [remaining_s, setRemaining_s] = useState<number | null>(null);
  useEffect(() => {
    if (store.get().segment === null) return;
    // 時計の 0 はページを開いた時（performance.now の原点）。
    const clock: LoadingClock = createLoadingClock(loadSegments(OTHER_TRAIN_POOL_SIZE), 0, readLastLoad_s());
    const waiting = createWaitingClock(document.hidden ? performance.now() : null);
    // 途中で隠れた回の全体の秒数は、次の見当に使わない。
    let wentHidden = document.hidden;
    let segment = store.get().segment;
    const onHidden = () => {
      wentHidden ||= document.hidden;
      if (document.hidden) waiting.hide(performance.now());
      else waiting.show(performance.now());
    };
    let timer = 0;
    const update = () => {
      const state = store.get();
      if (state.segment === null) {
        window.clearInterval(timer);
        // 幕が開いても裏の用意は残っているので、開くまでの歩みで全体に直す。
        if (!wentHidden) saveLastLoad_s(performance.now() / 1000 / loadingFraction(state, loadSegments(OTHER_TRAIN_POOL_SIZE)));
        return;
      }
      if (state.segment !== segment) {
        segment = state.segment;
        waiting.segmentChanged(performance.now());
      }
      setRemaining_s(clock.remaining_s(state, waiting.at(performance.now())));
    };
    timer = window.setInterval(update, 500);
    const unsubscribe = store.subscribe(update);
    document.addEventListener("visibilitychange", onHidden);
    update();
    return () => {
      window.clearInterval(timer);
      unsubscribe();
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [store]);
  return remainingLabel(remaining_s, locale);
}

/** 帯がここまで進んだら（まわりの街を読み込む段に入ったら。時間のほぼ半分）、地の絵を運転席の眺めに替える。 */
const CAB_PICTURE_FROM = 0.48;
function LoadingScreen({ store, startYear, failed, onRetry, stopped, onQuality }: {
  store: LoadingStore;
  /** 始めに乗る年代。帯の「2025年の街を準備中」に使う。 */
  startYear: "2025" | "1969";
  failed: boolean;
  /** 組めなかったとき、ボタンで読み直す。 */
  onRetry: () => void;
  /** 画質が締め切られたあとに、ボタンを押した。その画質で読み直す。 */
  onQuality: (kind: DeviceKind) => void;
  /** 走っている途中で描けなくなったとき、同じ所から読み直す。そうでなければ null。 */
  stopped: (() => void) | null;
}) {
  const state = useSyncExternalStore(store.subscribe, store.get, () => INITIAL_LOADING_STATE);
  const locale = useLocale();
  const text = LOADING_TEXT[locale];
  const about = ABOUT_WORK[locale];
  const segments = loadSegments(OTHER_TRAIN_POOL_SIZE, locale, startYear);
  const fraction = loadingFraction(state, segments);
  const done = state.segment === null && !stopped;
  const remaining = useRemainingLabel(store, locale);
  // 途中で1回だけ、地の絵を運転席の眺めに替える。絵が届いて開き終わるまでは替えない。
  const cabRef = useRef<HTMLImageElement>(null);
  const [cabReady, setCabReady] = useState(false);
  useEffect(() => {
    let live = true;
    cabRef.current?.decode().then(() => { if (live) setCabReady(true); }, () => { /* 届かなければ、始めの絵のまま */ });
    return () => { live = false; };
  }, []);
  // いちばん大きい字（2026-12-31 作者）。日本語は題、英語は副題を、読点の後ろで2行に分ける。
  const headline = about.tagline ?? about.subtitle;
  const headlineCut = headline.search(/[、,]/) + 1;
  const headlineLines = <>{headline.slice(0, headlineCut)}<br />{headline.slice(headlineCut).trim()}</>;
  const cabShown = cabReady && fraction >= CAB_PICTURE_FROM;
  // 始めの大きな題（2026-12-30 作者）。約2秒で CSS が自分で消すので、プログラムが届く前でも進む。触るか鍵盤で移ると、すぐ詳しい字へ。
  const [introSkipped, setIntroSkipped] = useState(false);
  // 古い Mac の Safari で止まったときは、いつもの確かめる事でなく、動くブラウザを言う（2026-12-31 作者）。
  const oldMacSafari = (failed || stopped !== null) && isMacSafariWithoutWebGPU({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, hasWebGPU: "gpu" in navigator });
  const progressLine = <LoadingFill state={state} segments={segments} label={loadingLabel(state, segments, locale)} note={segments.find(({ id }) => id === state.segment)?.note ?? remaining} />;
  return (
    <div className="loading-screen" lang={locale} data-done={done} data-load-phase={state.segment ?? "done"} data-intro={introSkipped || stopped || failed ? "skipped" : "shown"} aria-hidden={done} onFocusCapture={() => setIntroSkipped(true)}>
      <img className="loading-kv" src={dataUrl("/tamaden-1969/loading/kv.jpg")} alt="" />
      <img ref={cabRef} className="loading-kv loading-cab" src={dataUrl("/tamaden-1969/loading/cab.jpg")} alt="" fetchPriority="low" data-shown={cabShown} />
      <div className="loading-shade" />
      <div className="loading-scroll">
        <div className="loading-head">
          {/* 頭は屋号と発表の題（2026-12-28 作者。principles.md「作品の題」の順）。12-23 には屋号を下の行の右に小さく
              置いていた。サイト名（渋谷玉電タイムトリップ）を頭に置く案は、催しの名前に聞こえて東急や区の物に
              見えやすく、「玉電」を題の看板に使うことにもなるので採らなかった。 */}
          <p className="loading-title"><span className="loading-house">{HOUSE_NAME}</span><span className="loading-years"><b>2025</b><i>⇔</i><b><em>1969</em></b></span></p>
          <p className="loading-tagline">{headlineLines}</p>
          {about.tagline && <p className="loading-sub"><span aria-hidden="true">─</span>{about.subtitle}</p>}
        </div>
        <div className="loading-card">
          {stopped ? <div className="loading-failed" role="alert"><p className="loading-now">{text.stopped}</p>{(oldMacSafari ? text.oldMacSafariHints : text.stoppedHints).map((hint) => <p key={hint}>{hint}</p>)}{!oldMacSafari && deviceKindStore.get().kind !== DEVICE_KIND_STEPS[0] && <p>{text.stoppedLighter}</p>}<button type="button" className="loading-again" onClick={() => stopped()}>{text.again}</button></div>
          : failed ? <div className="loading-failed" role="alert"><p className="loading-now">{text.failed}</p>{(oldMacSafari ? text.oldMacSafariHints : text.failedHints).map((hint) => <p key={hint}>{hint}</p>)}{!oldMacSafari && <button type="button" className="loading-again" onClick={onRetry}>{text.retry}</button>}</div> : null}
          <div className="loading-pitch">
            <p>{about.story}</p>
            <p className="loading-own">{about.independent}</p>
          </div>
          <div>
            <div className="loading-row-head"><h2 className="loading-label">{text.quality}</h2><p className="loading-needs"><b>{text.needs[0]}</b>{text.needs[1]}</p><p className="loading-needs wide">{text.needsWide}</p></div>
            <DeviceKindChoice label={text.quality} kinds={text.deviceKinds} onQuality={onQuality} />
          </div>
          {/* 進み具合は1本の帯に重ね、動きと画質のすぐ下に置く（2026-12-27 作者「読み込み中とかこっちの技術上なんだけど、
              玉電とは何かの方が時間とってもいい」）。 */}
          {!stopped && !failed && <div className="loading-bar" role="progressbar" aria-label={text.progress} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)} aria-valuetext={loadingLabel(state, segments, locale)}>{progressLine}</div>}
          {/* 詳しい断りと資料は GitHub に任せ、同じ文は走り始めたあとの「出典と謝辞」の窓でも読める（2026-12-31 作者）。
              右は言葉を替える口（2026-12-23 作者）。自動の判定が外れた人のため。働きは窓のボタンと同じ。 */}
          <div className="loading-foot"><a href={ABOUT_WORK_URL[locale]} target="_blank" rel="noreferrer">{text.aboutLink}<span aria-hidden="true">↗</span></a><LocaleChoice quiet /></div>
          <p className="loading-thanks">{about.thanks}</p>
        </div>
      </div>
      {/* 読み上げには、下にある詳しい画面の同じ題と帯だけを渡す。 */}
      <div className="loading-intro" aria-hidden="true" onClick={() => setIntroSkipped(true)}>
        <img src={dataUrl("/tamaden-1969/loading/kv.jpg")} alt="" />
        <div className="loading-intro-title">
          <p className="loading-intro-house">{HOUSE_NAME}<span>2025<i>⇔</i><em>1969</em></span></p>
          <p className="loading-intro-tagline">{headlineLines}</p>
          <p className="loading-intro-what">{about.what.map((line) => <span key={line}>{line}</span>)}</p>
          <p className="loading-intro-own">{about.independent}</p>
        </div>
        <div className="loading-bar">{progressLine}</div>
      </div>
    </div>
  );
}

/** 読み込みの画面の字。操作の説明は置かず、開いた直後の案内（StartGuide.tsx）に任せる（2026-12-25 作者）。 */
const LOADING_TEXT = {
  ja: {
    failed: "表示できませんでした", retry: "読み直す", failedHints: ["通信が切れていないかを確かめて、ページを読み直してください。", "それでも同じなら、この端末かブラウザが 3D の表示（WebGPU・WebGL2）に対応していないようです。新しい Safari・Chrome・Edge でお試しください。"],
    stopped: "3D の表示が止まりました", stoppedHints: ["端末が 3D の描画を続けられなくなりました。ほかのアプリやタブを閉じると止まりにくくなることがあります。"],
    oldMacSafariHints: ["Mac の Safari は macOS 26 から対応しています。", "Chrome か Firefox なら、このままの Mac で乗れることがあります。"],
    stoppedLighter: "次の画面の「動きと画質」で1つ左のボタンを選ぶと、軽くなります。", again: "続きから乗る",
    progress: "起動の進み具合",
    quality: "動きと画質", needs: ["動作環境：メモリ8GB以上", "（iOS 26・Android 12〜）"], needsWide: "推奨：Chrome（Safari は macOS 26〜、iPad は iPadOS 26〜）",
    deviceKinds: { light: ["スマホ", "軽さ優先"], phone: ["ハイエンドスマホ", "標準"], tablet: ["タブレット・PC", "高画質"], pc: ["高性能PC", "最高画質"] },
    aboutLink: "この作品について・資料と権利（GitHub）",
  },
  en: {
    failed: "Could not start", retry: "Reload", failedHints: ["Check your connection and reload the page.", "If it still fails, this device or browser may not support 3D graphics (WebGPU or WebGL2). Please try a recent Safari, Chrome or Edge."],
    stopped: "The 3D view has stopped", stoppedHints: ["Your device could not keep drawing in 3D. Closing other apps and tabs may help."],
    oldMacSafariHints: ["On a Mac, Safari is supported from macOS 26.", "Chrome or Firefox may run it on this Mac as it is."],
    stoppedLighter: "On the next screen, choose the Graphics button one step to the left for a lighter picture.", again: "Continue the ride",
    progress: "Loading progress",
    quality: "Graphics", needs: ["Needs 8 GB+ memory", " (iOS 26, Android 12+)"], needsWide: "Best in Chrome (Safari: macOS 26+, iPad: iPadOS 26+)",
    deviceKinds: { light: ["Phones", "Light"], phone: ["Fast phones", "Standard"], tablet: ["Tablets, PCs", "High"], pc: ["Fast PCs", "Best"] },
    aboutLink: "About, sources & rights (GitHub)",
  },
} as const satisfies Record<Locale, unknown>;

const SOURCES_TEXT = {
  ja: { about: "この作品について", language: "言葉", maker: "制作：", version: "いま見ている版：" },
  en: { about: "About", language: "Language", maker: "Made by ", version: "This version: " },
} as const satisfies Record<Locale, unknown>;

/** 「出典と謝辞」の窓の頭の「この作品について」。作者への連絡先と、制作者の屋号とソースの置き場と、いま見ている版を足す。 */
function AboutWorkSection() {
  const locale = useLocale();
  return (
    <>
      <h3>{SOURCES_TEXT[locale].about}</h3>
      <ul className="about-work" lang={locale}>
        <li>{ABOUT_WORK[locale].independence}</li>
        {ABOUT_WORK[locale].lines.map((line) => <li key={line}>{line}</li>)}
        <li>{ABOUT_WORK[locale].ongoing}</li>
        <li>
          {ABOUT_WORK[locale].contactLead}<br />
          <a href={DISCUSSIONS_URL} target="_blank" rel="noreferrer">GitHub Discussions</a><br />
          <a href={CONTACT_FORM_URL} target="_blank" rel="noreferrer">{ABOUT_WORK[locale].formContact}</a>
        </li>
        {PUBLIC_BUILD && <li>{ABOUT_WORK[locale].analytics}</li>}
      </ul>
      <p className="credit-note">{SOURCES_TEXT[locale].maker}{HOUSE_NAME}{locale === "ja" ? "（" : " ("}<a href={SOURCE_REPOSITORY_URL} target="_blank" rel="noreferrer">GitHub {SOURCE_REPOSITORY}</a>{locale === "ja" ? "）" : ")"}</p>
      <p className="credit-note"><a href={MAKING_NOTES_URL} target="_blank" rel="noreferrer">{ABOUT_WORK[locale].makingNotes}</a></p>
      {WORK_VERSION && <p className="credit-note">{SOURCES_TEXT[locale].version}v{WORK_VERSION}</p>}
    </>
  );
}

/** 言葉を手で替える口。運転の画面にボタンを増やさないよう、「出典と謝辞」の窓の中に置く。 */
function LocaleChoice({ quiet = false }: { quiet?: boolean }) {
  const locale = useLocale();
  return (
    <p className={quiet ? "locale-choice quiet" : "locale-choice"} role="group" aria-label={SOURCES_TEXT[locale].language}>
      {LOCALES.map(([value, name]) => (
        <button key={value} type="button" lang={value} className={locale === value ? "active" : ""} aria-pressed={locale === value} onClick={() => localeStore.choose(value)}>{name}</button>
      ))}
    </p>
  );
}

/**
 * 軽さと画質のボタン（deviceBudget.ts の段）。スマホは3つ、大きい画面は4つ。左から軽い順。初めて開いた人が自分の端末の
 * 名前だけで決められるよう、大きな字は端末、下の小さな字は画質（2026-12-30 作者）。古い・新しいでは分けない（2026-12-28 作者）。
 * 描き始める時（描画ループが動き出す時）に選ばれている物で決まる。速い端末では選ぶ前にそこへ来る（PC で約3秒）ので、
 * そのあとに押したら、その画質で読み直す（2027-01-01 作者「環境選ぶ前にもう選べなくなってることがある」）。
 */
function DeviceKindChoice({ label, kinds, onQuality }: { label: string; kinds: Readonly<Record<DeviceKind, readonly [string, string]>>; onQuality: (kind: DeviceKind) => void }) {
  const state = useSyncExternalStore(deviceKindStore.subscribe, deviceKindStore.get, () => SERVER_DEVICE_KIND_STATE);
  const { kind, locked, steps } = state;
  // server は端末の大きさを知らないので「タブレット・PC」を選んで描く。スマホでは、届くまで CSS が左を選んだ見た目にする。
  const fromServer = state === SERVER_DEVICE_KIND_STATE;
  return (
    <div className="device-kind-choice" role="group" aria-label={label} data-from-server={fromServer}>
      {steps.map((value) => (
        <button key={value} type="button" className={kind === value ? "active" : ""} aria-pressed={kind === value} onClick={() => { if (!locked) deviceKindStore.choose(value); else if (value !== kind) onQuality(value); }}>{kinds[value][0]}<small>{kinds[value][1]}</small></button>
      ))}
    </div>
  );
}

const QUALITY_ICONS: Readonly<Record<DeviceKind, HudIconName>> = { light: "quality-1", phone: "quality-2", tablet: "quality-3", pc: "quality-4" };
/** 押し続ける長さ [ms]。升の色が左から満ちるのと同じ長さ（globals.css の `.menu-tile.hold`）。 */
const HOLD_MS = 900;

/**
 * 押し続けると働く升。再起動のように、押し間違えると乗っている所が切れる物に使う。押している間は升の色が左から
 * 満ち、満ちたら働く。短く押しただけのときは、下の名前が少しのあいだ「長押し」に替わる（升も段も動かさない）。
 * いま選ばれている物（current）は、塗ってあるだけで働かない。
 */
function HoldTile({ icon, name, holdName, label, current = false, role, onHold }: { icon: HudIconName; name: string; holdName: string; label: string; current?: boolean; role?: "menuitem"; onHold: () => void }) {
  const [phase, setPhase] = useState<"idle" | "holding" | "hint">("idle");
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const start = () => {
    if (current || phase === "holding") return;
    window.clearTimeout(timer.current);
    setPhase("holding");
    timer.current = window.setTimeout(onHold, HOLD_MS);
  };
  const stop = () => {
    if (phase !== "holding") return;
    window.clearTimeout(timer.current);
    setPhase("hint");
    timer.current = window.setTimeout(() => setPhase("idle"), 1600);
  };
  const byKey = (event: { key: string }) => event.key === "Enter" || event.key === " ";
  return (
    <button
      type="button" role={role} aria-label={label} title={label} aria-pressed={role ? undefined : current}
      className={current ? "menu-tile hold active" : phase === "holding" ? "menu-tile hold holding" : "menu-tile hold"}
      onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={(event) => { if (byKey(event) && !event.repeat) start(); }} onKeyUp={(event) => { if (byKey(event)) stop(); }}
      onContextMenu={(event) => event.preventDefault()}
    ><HudIcon name={icon} size={20} /><span className="tile-name" aria-live="polite">{phase === "idle" ? name : holdName}</span></button>
  );
}

/** 線画＝点線の四角の奥に塗った四角、透過＝線の四角に点線の丸（2026-11-12 作者）。名前は読み上げと動画の道具が使う。 */
const SIGHT_AID_ITEMS: Array<[keyof SightAids, string, HudIconName, string]> = [
  ["portal", "線画", "aid-portal", "軌道が中を通る建物を、近づくほど薄い面と輪郭の線で描く"],
  ["sightTube", "透過", "aid-tube", "カメラと電車のあいだの建物を薄くする"],
];
const SIGHT_AID_ITEMS_EN: Readonly<Record<keyof SightAids, readonly [string, string]>> = {
  portal: ["Outline", "Buildings the track passes through are drawn as faint faces and outlines as you approach"],
  sightTube: ["See-through", "Buildings between the camera and the tram are faded"],
};

/** 年代の切り替えの見せ方の3つ（editionStyle.ts）。押した絵が既定になり、この端末に覚える。 */
function EditionStyleSwitch() {
  const locale = useLocale();
  const tr = useTr();
  const style = useSyncExternalStore(onEditionStyleChange, currentEditionStyle, () => DEFAULT_EDITION_STYLE);
  return (
    <div className="edition-style-switch" role="radiogroup" aria-label={tr("年代の変わり方", "How the year changes")}>
      <span aria-hidden="true">{tr("年代の変わり方", "Year change")}</span>
      {EDITION_STYLE_IDS.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={style === id}
          aria-label={EDITION_STYLES[id].hint[locale]}
          title={EDITION_STYLES[id].hint[locale]}
          className={style === id ? "menu-tile active" : "menu-tile"}
          onClick={() => setEditionStyle(id)}
        ><HudIcon name={`edition-${id}`} size={20} /><span className="tile-name" aria-hidden="true">{EDITION_STYLES[id].label[locale]}</span></button>
      ))}
    </div>
  );
}

function SightAidSwitch({ choice, onToggle }: {
  choice: SightAids;
  onToggle: (key: keyof SightAids, on: boolean) => void;
}) {
  const locale = useLocale();
  const tr = useTr();
  return (
    <div className="sight-aid-switch" role="group" aria-label={tr("透過ビュー", "Overlay")}>
      {SIGHT_AID_ITEMS.map(([key, labelJa, icon, descriptionJa]) => {
        const [label, description] = locale === "en" ? SIGHT_AID_ITEMS_EN[key] : [labelJa, descriptionJa];
        return (
        <button
          key={key}
          type="button"
          className={choice[key] ? "menu-tile active" : "menu-tile"}
          aria-pressed={choice[key]}
          aria-label={label}
          title={tr(`${label}：${description}`, `${label}: ${description}`)}
          onClick={() => onToggle(key, !choice[key])}
        ><HudIcon name={icon} size={20} /><span className="tile-name" aria-hidden="true">{label}</span></button>
        );
      })}
    </div>
  );
}
