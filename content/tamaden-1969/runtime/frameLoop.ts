/// <reference types="vite/client" />
// 描画ループ。場面（createScene）と操作の状態（runtimeControls.ts）を受け取り、
// 1 frame ごとに運転を固定stepで進め、自列車と他列車を据え、カメラを据えて（cameraRig.ts）描く。
// 画面（React）へは ui の関数を通して、間引いた値だけを渡す。React には依存しない。
import * as THREE from "three";
import { createClearanceAudit } from "./clearanceAudit.ts";
import type { RuntimeControls } from "./runtimeControls.ts";
import { CAB_CLEAR_VOLUME, CANONICAL_VEHICLE_VIEWS, D_VEH_EYE, END_BOGIE_CENTER_STATION, NOSE_LOWER_RADIUS } from "./deha200Geometry";
import { BOGIE_CENTER_OFFSET, CAR_BODY_LENGTH, CAR_CENTER_OFFSET } from "./deha200SideLayout";
import { applyOtherTrainLod, otherTrainFarOpacity, otherTrainLodLevel, projectedLengthPx } from "./otherTrainLod";
import { type Deha200MaterialContract } from "./deha200Materials";
import {
  ROUTE_LENGTH,
  SHARED_TRACK_START,
  TRAIN_START_OFFSET,
  TRAIN_TRACK_OFFSET,
  gradeFor,
  routeCurvatureAt,
} from "./tamadenRoute";
import { heldReach, MAP_LOD2_MAX_REACH_M, mapSightRadiusM, worldFogOff, type HeldReach } from "./cameraControls";
import { appendFrameDuration, summarizeFrameDurations, type DebugMetricsSample } from "./debugMetrics";
import {
  STUDIO_BACKGROUND_COLOR,
  applyLightingMode,
  renderPixelRatio,
  shadeEmissiveByVertexColour,
  applyInteriorSkin,
  syncShadowCasters,
} from "./renderPipeline.ts";
import { endStartupPrefetch } from "./startupPrefetch.ts";
import { STARTUP_FINISH_LIMIT_MS, advanceStartupFinish, behindProgress, canDismissLoading, startupLoadProgress, townArriving, townWithin, type LoadingStore, type OtherPhase, type StartupFinishStage } from "./loadingProgress.ts";
import { townRebuilding } from "./slicedJob.ts";
import { drawEverything, warmsOffscreen, warmsShadersOnly } from "./startupWarm.ts";
import { createCabWarm } from "./cabWarm.ts";
import { createDoorStepLight } from "./doorStepLight.ts";
import { focalLengthForFov, viewpointFromCamera, type Viewpoint, type ViewpointEdition } from "./viewpoint.ts";
import { prepareTrackIrregularity } from "./trackIrregularity.ts";
import { MAX_FRAME_REAL_S, SIM_STEP_S, createSimulationStepper } from "./simulationStep.ts";
import { MAX_FRAMES_PER_S_BY_KIND, deviceKindStore } from "./deviceBudget.ts";
import { createFrameCap } from "./frameCap.ts";
import { applyRunningSound, runningSoundMix } from "./runningSound.ts";
import { wheelSquealLevel } from "./wheelSqueal.ts";
import { axleRouteDistances, railJointGain, railJointHits } from "./railJoints.ts";
import { bodyRollRad, huntingPhases } from "./rideMotion.ts";

/** 端台車の蛇行動で車体が左右へ振れる大きさ（m）。前から置いてある値（根拠は無い）。 */
const BODY_SWAY_END_BOGIE_M = 0.018;
import { TRAIN_SERVICE_SOURCE_ID } from "./trainService.ts";
import periodTraffic from "../data/world/period-traffic-1969.json" with { type: "json" };
import { type ReverserPosition } from "./reverser.ts";
import { departingFrom, terminusStopFor, trainLateralFor, type RunDirection } from "./runDirection.ts";
import { poseCabControls, poseCabGauges, type Deha200Interior } from "./deha200Interior.ts";
import { collectDoorLeaves, collectDoorSteps, poseDoorLeaves, poseDoorSteps } from "./deha200Door.ts";
import { DOOR_TRAVEL_S, canOpenDoors, doorArrivals, doorLeafSpeed, doorPhase, doorValveSwitches, doorsClosed, type DoorPhase } from "./doorControl.ts";
import type { StopNotice } from "./stopArrival.ts";
import { ammeterCurrentA } from "./tractionModel.ts";
import { TS302_WHEELBASE } from "./deha200Running.ts";
import { SCENARIO_RUNTIME_PROFILES, scenarioProfile, type ScenarioId } from "./scenarioRuntime";
import { SHIBUYA_TERMINAL, initialVehicleRouteEnvelope, isVehicleContainedAtShibuyaStop } from "./terminalDatum";
import uemichiWorldPilot from "../data/world/uemichi-world-pilot-rec3.json" with { type: "json" };
import uemichiOhashiWorld from "../data/world/uemichi-ohashi-world-rec3.json" with { type: "json" };
import { routeReferenceFor } from "./worldPlacement";
import { placementRouteRef, intersectionsIn, orientLocalZ } from "./routeFrame";
import { periodTrafficPoseAt } from "./periodTrafficLayer";
import { CAB_SIGHTLINE_NOT_MEASURED, createCabSightlineAudit, createCabViewGlass } from "./cabView.ts";
import { createCameraRig, placeCabCameras } from "./cameraRig.ts";
import { walkBlocked } from "./guideWalk.ts";
import { filmLookOnPicture, settleFilmLook, type FilmLook } from "./filmLook.ts";
import { FILM, FILM_START, filmEnds, filmFirstFrames, filmFrameAt, filmMayPrepare, filmPrepareWait, filmStills, filmWarmFrames, stepFilm, type FilmBeatId, type FilmClock, type FilmFrame } from "./openingFilm.ts";
import { createFilmBuilding } from "./filmBuilding.ts";
import { BUILDING_LINES, STATION_LINES, TRACK_PARTS, createDrawing, createHeldPicture } from "./filmProps.ts";
import { sightAidsFor, trackTraceShownFor } from "./modernSightAids";
import { articulatedUnitFrom, poseArticulatedUnit, rollUnitWheels } from "./articulatedUnit.ts";
import { createScene } from "./createScene.ts";
import { filmTape } from "./filmTape.ts";
import { createRewindHistory } from "./rewindHistory.ts";
import { createRenderFailureWatch } from "./renderFailure.ts";
import {
  playCamStep,
  playDoorStop,
  playDoorValve,
  playGearTakeUp,
  playLineBreaker,
  playPivotKnock,
  playRailJoint,
  playSqueal,
} from "./audioRig.ts";

/**
 * 発電ブレーキの間、カム軸が1段進む間隔 [s]。『三菱電機』1959年2月号 p.22 図3.3（デハ200形の制動の記録）で
 * 約 0.7 秒ごとに1段（observed）。運転の模型（tractionModel.ts）は電制の強さを3段でしか持たないので、
 * 音だけ、この間隔で鳴らす。
 */
const DYNAMIC_BRAKE_CAM_STEP_S = 0.7;
/** 発電ブレーキの段が進み終わる速さ [km/h]。同じ図で、最後の段のあと約 10→2 km/h で電流が消える。 */
const DYNAMIC_BRAKE_CAM_END_KMH = 8;

/** 画面に出す運転の状態。描画ループが90 msごとに渡す。 */
export type SimSnapshot = {
  speed: number;
  distance: number;
  grade: number;
  running: boolean;
  direction: RunDirection;
  /** 前後のレバー（reverser.ts）。 */
  reverser: ReverserPosition;
  cabClear: boolean;
  cabGeometryClear: boolean;
  cabOpticalClear: boolean;
  /**
   * 非常ブレーキが掛かっているか。運転台のブレーキ弁は、操作だけでなくこれも見て
   * 非常位置に描く（前の電車に詰めすぎたとき、運転の側で掛かる）。
   */
  emergency: boolean;
  /** 側扉の状態（doorControl.ts）。 */
  doors: DoorPhase;
  /** 扉のボタンを押せるか：開いている・動いている、または停留場の窓の中で止まっている。 */
  doorsOperable: boolean;
  /** 停留場を発車したところか（runDirection.ts の departingFrom）。札を次の停留場へ替える。 */
  departing: boolean;
  /** 停留場に着いて止まったときの知らせ（stopArrival.ts）。出していないときは null。 */
  stopNotice: StopNotice | null;
  /** 終点で、出発線が空くのを待っている。 */
  waitingForDepartureTrack: boolean;
  /** 終点でひとりでに折り返した所（simulationStep.ts）。 */
  reversedAtM: number | null;
};

/** 描画ループが画面（React）へ値を渡す口。 */
export type FrameLoopUi = {
  setWorldLifecycle: (state: "ready") => void;
  /** 開いた直後の画（openingFilm.ts）の、いまの場面。終わったら null。 */
  setFilmBeat: (beat: FilmBeatId | null) => void;
  /** 起動の用意が全部済んだ。画のあいだの「読み込み中」を消す。 */
  setSnapshot: (snapshot: SimSnapshot) => void;
  setDebugMetrics: (metrics: DebugMetricsSample) => void;
  setCabGauges: (gauges: { bcKpa: number; mrKpa: number; camStep: number; dynamicBrakeStage: number; lineBreakerClosed: boolean; compressorOn: boolean }) => void;
  setPassengerSeated: (seated: boolean) => void;
  setPassengerSeatNearby: (nearby: boolean) => void;
  /** 見どころの視点で、いま見せている見どころの id（SightCaption.tsx）。 */
  setSightShot: (id: string | null) => void;
  /** 右下の視点の表示（ViewpointCaption.tsx）。描いているカメラの値。 */
  setViewpointReadout: (readout: ViewpointReadout) => void;
  loadingStore: LoadingStore;
  /** 5 秒戻せるようになった・戻せなくなった（rewindHistory.ts）。変わったときだけ呼ぶ。 */
  setRewindReady: (ready: boolean) => void;
  /** 描けないコマが続き、もう戻らない（renderFailure.ts）。1度だけ呼ぶ。 */
  onRenderDead: () => void;
};

export type ViewpointReadout = {
  view: Viewpoint;
  routeDistanceM: number;
  cameraMode: string;
};

/** 車体の中心（連接の枢軸）から先端までの距離 [m]。deha200Body.ts の `tipZ` と同じ。 */
const CAR_TIP_FROM_PIVOT_M = CAR_CENTER_OFFSET + CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS;

export function writeWorldDataset(canvas: HTMLCanvasElement, runtimeScenario: ReturnType<typeof scenarioProfile>) {
  const historicalPilotLoaded = runtimeScenario.edition === "1969";
  canvas.dataset.worldPilotId = historicalPilotLoaded ? uemichiWorldPilot.id : "not-loaded";
  canvas.dataset.worldPilotReconstructionLevel = historicalPilotLoaded ? uemichiWorldPilot.reconstruction.level : "not-loaded";
  canvas.dataset.worldPilotTrafficLevel = historicalPilotLoaded ? uemichiWorldPilot.traffic.level : "not-loaded";
  // 道路の車は全線ぶんを1層で置く。区間ごとの数は、時刻0にその区間に見えている台数。
  const periodTrafficIn = (range: { start: number; end: number }) => periodTraffic.vehicles.filter((vehicle) => {
    const pose = periodTrafficPoseAt(vehicle, 0);
    return pose.visible && pose.distanceM >= range.start && pose.distanceM <= range.end;
  }).length;
  canvas.dataset.periodTrafficCount = historicalPilotLoaded ? String(periodTraffic.vehicles.length) : "0";
  canvas.dataset.worldPilotTrafficCount = historicalPilotLoaded ? String(periodTrafficIn(uemichiWorldPilot.routeRangeM)) : "0";
  canvas.dataset.worldPilotCrossStreetCount = historicalPilotLoaded ? String(intersectionsIn(uemichiWorldPilot, uemichiWorldPilot.routeRangeM.start, uemichiWorldPilot.routeRangeM.end).length) : "0";
  canvas.dataset.worldCorridorId = historicalPilotLoaded ? uemichiOhashiWorld.id : "not-loaded";
  canvas.dataset.worldCorridorReconstructionLevel = historicalPilotLoaded ? uemichiOhashiWorld.reconstruction.level : "not-loaded";
  canvas.dataset.worldCorridorZoneCount = historicalPilotLoaded ? String(uemichiOhashiWorld.zones.length) : "0";
  canvas.dataset.worldCorridorTrafficCount = historicalPilotLoaded ? String(periodTrafficIn(uemichiOhashiWorld.routeRangeM)) : "0";
  canvas.dataset.worldCorridorSupplementalTrafficCount = "0";
  canvas.dataset.worldCorridorCrossStreetCount = historicalPilotLoaded ? String(intersectionsIn(uemichiOhashiWorld, uemichiOhashiWorld.routeRangeM.start, uemichiOhashiWorld.routeRangeM.end).length) : "0";
  canvas.dataset.worldCorridorRiverDistanceM = historicalPilotLoaded ? String(placementRouteRef(uemichiOhashiWorld.surfaces.river.placement).distanceM.toFixed(1)) : "0";
  canvas.dataset.worldCorridorSharedApproachRange = historicalPilotLoaded ? `${uemichiOhashiWorld.supplementalRanges[0].startM}-${uemichiOhashiWorld.supplementalRanges[0].endM}` : "not-loaded";
}

/**
 * 組み終えた場面で描画ループを始める。返り値の stop() で止める（場面の片付けは呼ぶ側）。
 * `scenarioId` は場面を組んだときの版で、起動時の dataset と準備の知らせに書く。
 * 走っている間の版は `controls.scenarioId` を読む。
 */
export function startFrameLoop({ canvas, built, sceneBuildMs, scenarioId, controls, ui, playFilm, resumed }: {
  canvas: HTMLCanvasElement;
  built: Awaited<ReturnType<typeof createScene>>;
  sceneBuildMs: number;
  scenarioId: ScenarioId;
  controls: RuntimeControls;
  ui: FrameLoopUi;
  /** 開いた直後の画を流すか。流さないときは、用意を全部、読み込みの幕の下で済ませる。 */
  playFilm: boolean;
  /** 閉じずに落ちて、続きから開き直した（sessionResume.ts）。 */
  resumed: boolean;
}) {
  const { updateSightAids, updatePeriodTraffic, changeEdition, prepareAssets1969, revealGate, updateEditionForRoute, portalUniforms, updatePortalRoute, osmReference, osmReferenceState, scene, renderer, composer, camera, orthographicCamera, renderPass, train, otherTrainUnits, otherTrainLodRigs, otherTrainFarPaints, sun, sunCascades, bloomPass, gtaoPass, inspectionStudio, environmentObjects, worldRoot, worldBackground, worldFog, contactLineStats, auditCabRoute, sky, syncSkyLook, worldEnvironment, hemisphereLight, ambientLight, pipelineLink } = built;
  // 計測用の出口。描画の内訳（物ごと・影の pass・後処理）を、実際の場面で切り替えて測る。
  (window as Window & { __tamadenRenderDebug?: object }).__tamadenRenderDebug = { renderer, scene, camera, sun, sunCascades, worldRoot, gtaoPass, bloomPass };
  // 動画のコマ送り（scripts/film-capture.mjs）が、街のタイルを読み終えてから撮るのに読む。
  (window as Window & { __tamadenLoadProgress?: typeof startupLoadProgress }).__tamadenLoadProgress = startupLoadProgress;
  canvas.dataset.sceneBuildMs = sceneBuildMs.toFixed(1);
  const cabViewGlass = createCabViewGlass([train, ...otherTrainUnits.map((unit) => unit.root)]);
  const frontCar = train.userData.frontCar as THREE.Group;
  const rearCar = train.userData.rearCar as THREE.Group;
  // 軌道に何が入り込んでいるかを、その場で数える（clearanceAudit.ts）。頂点を読むので、開発の画面だけ（公開する束は、
  // 描いたら頂点を捨てる。gpuOnlyGeometry.ts）。下の全線の見通しも同じ。
  if (import.meta.env.DEV) (window as Window & { __tamadenClearanceAudit?: () => unknown }).__tamadenClearanceAudit = createClearanceAudit({
    scene,
    skip: [train, ...otherTrainUnits.map((unit) => unit.root), inspectionStudio],
    edition: () => scenarioProfile(controls.scenarioId).edition,
  });

  const playerUnit = articulatedUnitFrom(train);
  // 線路の凹凸の表は、走り出してからつかえないように、読み込みの幕の下で作っておく。
  prepareTrackIrregularity();
  // 自列車の戸板（停留場でボタンで開け閉めする）。対向列車は自列車の clone で、束ねてあるので動かさない。
  const playerDoorLeaves = collectDoorLeaves(train);
  const playerDoorSteps = collectDoorSteps(train);
  const lightDoorSteps = createDoorStepLight(playerDoorSteps, ambientLight);
  playerUnit.lastWheelDistanceM = controls.sim.distance;
  canvas.dataset.oncomingServiceSource = TRAIN_SERVICE_SOURCE_ID;
  const runtimeScenario = scenarioProfile(scenarioId);
  const initialEnvelope = initialVehicleRouteEnvelope();
  canvas.dataset.initialVehicleRearRouteM = initialEnvelope.rearRouteDistanceM.toFixed(2);
  canvas.dataset.initialVehicleFrontRouteM = initialEnvelope.frontRouteDistanceM.toFixed(2);
  canvas.dataset.initialVehicleContained = String(isVehicleContainedAtShibuyaStop());
  canvas.dataset.initialStopDatum = SHIBUYA_TERMINAL.id;
  writeWorldDataset(canvas, runtimeScenario);
  canvas.dataset.overheadRendering = "instanced-static";
  canvas.dataset.overheadPoleCount = String(contactLineStats.poleCount);
  canvas.dataset.overheadWireSegmentCount = String(contactLineStats.wireSegmentCount);
  canvas.dataset.overheadDrawCalls = String(contactLineStats.drawCalls);
  let readyCancelled = false;
  // WebGL2 経路では、リンク待ちの物が出揃うまで読み込みの画面を下ろさない（初回で約4秒）。
  const readyFrame = window.setTimeout(() => void (pipelineLink?.settled() ?? Promise.resolve()).then(() => {
    if (readyCancelled) return;
    ui.setWorldLifecycle("ready");
    (window as Window & { __tamadenWorldState?: object }).__tamadenWorldState = {
      lifecycle: "ready",
      scenarioId: runtimeScenario.id,
      edition: runtimeScenario.edition,
      worldEditionId: runtimeScenario.worldProfile.id,
      representedYear: runtimeScenario.representedYearLabel,
      historicalOverlayRequired: runtimeScenario.worldProfile.historicalOverlayRequired,
      implementationStatus: runtimeScenario.worldImplementation,
      singleResidentWorldEdition: scene.children.filter((child) => child.name.startsWith("world-edition:")).length === 1,
      worldRootName: worldRoot.name,
      sceneBuildMs: Math.round(sceneBuildMs),
    };
  }));
  renderer.info.autoReset = false;
  // 全線の運転席の見通し（25 mおき）は、読みに来たときに1度だけ測る。起動の
  // 0.9 s後に必ず測っていたころは、街の全meshへ ray を当てるので、スマホ相当で
  // 約8 s、desktopで約2 s画面が止まっていた（B10、2026-10-28）。読み方は同じ。
  let routeAudit: ReturnType<typeof auditCabRoute> | null = null;
  if (import.meta.env.DEV) Object.defineProperty(window, "__tamadenRouteAudit", {
    configurable: true,
    get: () => (routeAudit ??= auditCabRoute(25)),
  });
  let frame = 0;
  let lastUi = 0;
  let lastVsmCasterSync = -Infinity;
  let lastDebugUi = 0;
  // 待ち画面。最初の1frameを描き、起点の街が揃い、起動の仕上げ（loadingProgress.ts の
  // `advanceStartupFinish`）を終えたら閉じる。
  const readyAt = performance.now();
  let loadingOpen = true;
  let lastLoadingUi = -Infinity;
  let lastBehindUi = -Infinity;
  let startupStage: StartupFinishStage = "town";
  let startupFinishStartedAt = 0;
  let lastFinishCheck = readyAt;
  let warmDrawn = false;
  let linkWaiting = false;
  let linked = false;
  const startupReport = { prepareMs: 0, otherMs: 0, otherDrawMs: 0, warmMs: 0, cabMs: 0, cabFrames: 0, linkMs: 0, limited: false };
  // other の段：もう一方の年代へ替え（走りながらの切り替えと同じ changeEdition）、その場の街が揃ったら
  // 全部1度描き、元の年代へ戻す。一度描いて眠らせた版は、人が初めて押したときも起こすだけで済む
  // （revealGate.ts の markDrawn）。`controls.scenarioId` は元の年代のまま、触らない。
  let otherPhase: OtherPhase = "idle";
  let otherQuietFrames = 0;
  let otherStartedAt = 0;
  // 開いた直後の画。流すときは、2025年の街が描けた所で幕を開け、残りの用意は止まった画のあいだに進める。
  /** 歯車に電動機の力が掛かっているか（すき間が詰まる当たりを1回だけ鳴らす）。 */
  let gearLoaded = false;
  /** 発電ブレーキのカム軸が、前の段から進んだ時間 [s]。 */
  let brakeCamS = 0;
  /** 前の frame の戸とステップの位置（行き着いた時の音）。 */
  let doorsBefore = { ...controls.sim.doors };
  /** 鳴っている排気（戸・ステップ）。行き着いた時と、向きを替えた時に止める。 */
  const doorExhaust: { leaf: { stop(): void } | null; step: { stop(): void } | null } = { leaf: null, step: null };
  /** きしりの次のかたまりを鳴らしてよい時刻（AudioContext の時刻）。 */
  let squealNextS = 0;
  let film: FilmClock | null = playFilm ? FILM_START : null;
  let filmSkipped = false;
  let tramAppears = false;
  /** 用意のあいだ、写した1枚を見せている。 */
  let heldForFinish = false;
  /** 幕を開ける前に描いておく所の残り。街が揃ってから入る。 */
  let firstLeft: FilmFrame[] | null = null;
  /** 写したときの手のずれ。写した1枚には、そこからの差だけを重ねる。 */
  let lookWhenHeld: FilmLook | null = null;
  /** 写した1枚の裏で描いておく所の残り。other の段で一巡し、元の年代へ戻ってもう一巡する。 */
  let filmWarm: FilmFrame[] = [];
  /** 運転席から見える物を、いまの段で描き始めた時刻。乗る人の視点を描くまでは null。 */
  let cabRushAt: number | null = null;
  /** 用意を待つあいだに見せる絵の残り。描いたら写して重ねる。 */
  let stillsLeft: FilmFrame[] = [];
  const buildingDrawing = createDrawing(scene, BUILDING_LINES);
  const stationDrawing = createDrawing(scene, STATION_LINES);
  const trackDrawing = createDrawing(scene, TRACK_PARTS);
  const heldPicture = createHeldPicture(canvas);
  /** 玉電ビルの実体。画を流すときだけ作り、解けたら捨てる。 */
  let filmBuilding = playFilm ? createFilmBuilding(scene) : null;
  const switchBackFromOther = () => {
    if (otherPhase !== "loading" && otherPhase !== "draw") return;
    changeEdition(controls.scenarioId);
    otherPhase = "done";
  };
  (window as Window & { __tamadenStartupWarm?: typeof startupReport }).__tamadenStartupWarm = startupReport;
  /** 起動の仕上げで、運転席から見える物を描く時間の上限（年代ごと）。残りは、走りながら描く（cabWarm.ts）。 */
  const CAB_RUSH_LIMIT_MS = 6000;
  /** 1969年版の層を作り進める1 frame の予算。読み込みの画面の下なので、走りへの響きは見ない。 */
  const PREPARE_BUDGET_MS = 120;
  let lateStepTick = 0;
  let previousFrame = performance.now();
  // 追尾カメラの真下の地面の高さ。いま見えている地形（年代ごとに1枚）が持つ
  // 高さの格子から引く。地形の一覧は1秒ごとに拾い直す。格子の外は null。
  let terrainSamplers: Array<(x: number, z: number) => number | null> = [];
  let terrainSamplersAt = -Infinity;
  const terrainHeightAt = (x: number, z: number): number | null => {
    const now = performance.now();
    if (now - terrainSamplersAt > 1000) {
      terrainSamplersAt = now;
      terrainSamplers = [];
      worldRoot.traverseVisible((object) => {
        if (typeof object.userData.heightAt === "function") terrainSamplers.push(object.userData.heightAt);
      });
    }
    for (const sample of terrainSamplers) {
      const y = sample(x, z);
      if (y !== null) return y;
    }
    return null;
  };
  let lastTileBucket = "";
  let tileReach: HeldReach | null = null;
  let debugWarmupUntil = previousFrame + 2000;
  let observedDebugFrameReset = controls.debugFrameReset;
  let frameDurationsMs: number[] = [];
  // 前のframeの5軸の距離程（継目の拍。railJoints.ts）。
  let previousAxleRoutes: number[] = [];
  // 運転の固定step。対向列車の運転整理もこの中にあり、リセットで
  // 模擬時計が戻ったら一緒に戻る。
  const simulationStepper = createSimulationStepper();
  // 5 秒戻す（rewindHistory.ts）。描画ループと同じ寿命で、場面を組み直したら記録も新しくなる。
  const rewindHistory = createRewindHistory();
  let rewindReady = false;
  // 視界の監査は、作り手の点検（計測の書き出し）だけが読む。車体の約65万三角形へ当てるので、組み立てた物を配る版では
  // 測らない（2026-12-26 作者）。車体の形が視界を塞がないことは cab-view.test.mjs が見る。
  const cabSightline = import.meta.env.DEV
    ? createCabSightlineAudit({ frontCar, rearCar, frontGlassContract: train.userData.frontGlassContract as Deha200MaterialContract, canvas })
    : null;
  const forward = new THREE.Vector3();
  const readoutDirection = new THREE.Vector3();
  const readoutUp = new THREE.Vector3();
  const fixedAhead = new THREE.Vector3();
  const routeForward = new THREE.Vector3();
  const lateralVector = new THREE.Vector3();
  const cameraRig = createCameraRig({
    canvas,
    camera,
    orthographicCamera,
    renderPass,
    gtaoPass,
    train,
    frontCar,
    rearCar,
    controls,
    terrainHeightAt,
    onPassengerSeated: ui.setPassengerSeated,
    onPassengerSeatNearby: ui.setPassengerSeatNearby,
    onSightShot: ui.setSightShot,
  });

  // 端末の種類（読み込みの画面で選ぶ、deviceBudget.ts）は、描き始めるここで固める。
  const deviceKind = deviceKindStore.lock();
  const cabWarm = createCabWarm();
  /** 起動の仕上げでの描き方。WebGL2 の予備は、リンクを待つ分だけ読み込みが延び、運転席は速くならなかったので、しない。
   * 落ちて開き直したときも、読み込みのあいだに続けて落ちないよう、しない（走りながら描く）。 */
  const cabRush = pipelineLink || resumed ? null : { shadersOnly: warmsShadersOnly(deviceKind) };
  const cabCamera = new THREE.PerspectiveCamera();
  const leavingCamera = new THREE.PerspectiveCamera();
  const resize = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    // 画面をほかの画面へ移すと devicePixelRatio が変わるので、大きさと一緒に取り直す。
    renderer.setPixelRatio(renderPixelRatio(width, height));
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    const orthoHalfHeight = 5.1;
    const orthoAspect = width / Math.max(1, height);
    orthographicCamera.left = -orthoHalfHeight * orthoAspect;
    orthographicCamera.right = orthoHalfHeight * orthoAspect;
    orthographicCamera.top = orthoHalfHeight;
    orthographicCamera.bottom = -orthoHalfHeight;
    orthographicCamera.updateProjectionMatrix();
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(canvas);

  let lastRenderMs = 0;
  const renderFailure = createRenderFailureWatch();
  const frameCap = createFrameCap(MAX_FRAMES_PER_S_BY_KIND[deviceKind]);
  /** 1コマ進める。飛ばしたら false。 */
  const drawFrame = (): boolean => {
    const frameNow = performance.now();
    // 120 Hz の画面でも 60 回/秒（スマホは 30 回/秒）より多く描かない（frameCap.ts）。飛ばした呼び出しは
    // 何も進めないので、運転の時計と frame の時間の計測は描いた frame の間で測る。
    if (!frameCap.shouldRender(frameNow)) return false;
    if (observedDebugFrameReset !== controls.debugFrameReset) {
      observedDebugFrameReset = controls.debugFrameReset;
      debugWarmupUntil = frameNow + 1000;
      frameDurationsMs = [];
    }
    const frameIntervalMs = frameNow - previousFrame;
    const realDeltaSeconds = frameIntervalMs / 1000;
    frameDurationsMs = frameNow >= debugWarmupUntil
      ? appendFrameDuration(frameDurationsMs, frameNow - previousFrame)
      : [];
    previousFrame = frameNow;
    const sim = controls.sim;
    // 運転は固定step（0.02 s）で進める（simulationStep.ts）。運動・折り返し・
    // 対向列車・詰めすぎの判定はすべてstepの中にあり、frame rate と時間倍率は
    // 「何step回すか」しか変えない。描画は直前の2 stepの間を補間した位置を使う。
    // 動画の撮影の記録と流し直し（filmTape.ts）。流し直しの間は、運転を記録どおりに進める。
    const replaying = filmTape.replaying;
    filmTape.beforeAdvance(frameNow, realDeltaSeconds, controls, simulationStepper);
    const simulated = replaying
      ? filmTape.advanceReplay(frameNow, controls, simulationStepper)
      : simulationStepper.advanceFrame(sim, controls.traction, {
        notch: controls.powerNotch,
        brakeCommand: controls.brakeCommand,
      }, realDeltaSeconds);
    filmTape.afterAdvance(controls);
    // 見ていた時間（走っている間の実時間）で残す。撮影の記録・流し直しの間は残さない（戻すと記録とずれる）。
    if (!replaying && !filmTape.recording) {
      rewindHistory.note(sim.running ? Math.min(realDeltaSeconds, MAX_FRAME_REAL_S) : 0, () => ({
        sim: structuredClone(sim),
        traction: structuredClone(controls.traction),
        stepper: simulationStepper.snapshot(),
        powerNotch: controls.powerNotch,
        brakeCommand: controls.brakeCommand,
      }));
    }
    const nextRewindReady = !replaying && !filmTape.recording && rewindHistory.canRewind();
    if (nextRewindReady !== rewindReady) {
      rewindReady = nextRewindReady;
      ui.setRewindReady(rewindReady);
    }
    const traction = controls.traction;
    const simView = simulated.view;

    const rig = controls.audioRig;
    if (rig) {
      const now = rig.context.currentTime;
      const motorLoadN = traction.tractionN + traction.electricBrakeN;
      // 連続音。音程は速度だけで決まり（抵抗制御）、負荷は量に効く。
      applyRunningSound(rig.sound, runningSoundMix({
        speedKmh: sim.speed,
        motorLoadN,
        bcKpa: traction.bcKpa,
        bcFillKpaS: traction.bcFillKpaS,
        bcReleaseKpaS: traction.bcReleaseKpaS,
        braking: sim.emergency || controls.brakeCommand > 0.02,
        electricBrakeN: traction.electricBrakeN,
        compressorOn: traction.compressorOn,
        doorSpeed: sim.running ? doorLeafSpeed(sim.doors) : 0,
      }), now);
      // 断流器・カム軸は出来事の数の差で鳴らす。
      const events = traction.events;
      const last = rig.lastEvents;
      if (last) {
        if (events.lineBreakerClose > last.lineBreakerClose) playLineBreaker(rig, true);
        if (events.lineBreakerOpen > last.lineBreakerOpen) playLineBreaker(rig, false);
        if (events.camAdvance > last.camAdvance) playCamStep(rig);
      }
      rig.lastEvents = { ...events };
      if (motorLoadN > 0 && !gearLoaded) playGearTakeUp(rig);
      gearLoaded = motorLoadN > 0;
      // 発電ブレーキの間も、カム軸は段を進めている。力行の段と同じ音。
      if (sim.running && traction.electricBrakeN > 0 && sim.speed > DYNAMIC_BRAKE_CAM_END_KMH) {
        brakeCamS += Math.min(realDeltaSeconds, MAX_FRAME_REAL_S);
        if (brakeCamS >= DYNAMIC_BRAKE_CAM_STEP_S) {
          brakeCamS -= DYNAMIC_BRAKE_CAM_STEP_S;
          playCamStep(rig);
        }
      } else brakeCamS = 0;
      // 戸・ステップが行き着いて当たる音。
      // 扉：弁が切り替わると「プシュー」、戸が開く時は長い排気、行き着くと当たる音（空気は audioRig.ts、
      // 戸が走る音は上の連続音）。
      const closing = sim.doors.command === "closed";
      const valves = doorValveSwitches(doorsBefore, sim.doors);
      const arrived = doorArrivals(doorsBefore, sim.doors);
      for (const part of ["leaf", "step"] as const) {
        const step = part === "step";
        if (valves[part]) {
          doorExhaust[part]?.stop();
          // 長い排気は、戸が開く時だけ（閉めていた側の空気が抜ける）。
          doorExhaust[part] = playDoorValve(rig, step, !step && !closing ? DOOR_TRAVEL_S : 0);
        }
        if (arrived[part]) {
          doorExhaust[part]?.stop();
          doorExhaust[part] = null;
          playDoorStop(rig, step, closing);
        }
      }
      // 一気に閉めた姿へ戻したとき（ワープなど）は、残りの排気を止める。
      if (doorsClosed(sim.doors)) {
        doorExhaust.leaf?.stop();
        doorExhaust.step?.stop();
        doorExhaust.leaf = doorExhaust.step = null;
      }
    }
    doorsBefore = { ...sim.doors };

    // 据え付けは補間した距離程で行う（stepは0.02 sごとなので、そのままでは
    // 60 Hz以上の画面で0.2 m前後の段がつく）。運転の判定と表示は `sim.distance`。
    const routeDistance = Math.min(ROUTE_LENGTH, simView.distanceM + TRAIN_START_OFFSET);
    // 走る軌道は向きで決まる（左側通行）。据え付けはこの横距離1つで決まるので、
    // 車体の一部が反対の線路に残ることはない。
    const trainLateral = trainLateralFor(sim.direction);
    // 揺れ（rideMotion.ts）。左右の揺れは蛇行動の波長で、距離程で進める。車体の傾きは、
    // その揺れを入力にした定常の答えに、曲線の遠心力の傾き（bodyRollSpring.ts）と、線路の凹凸の
    // 傾き（sprungBody.ts）を足す。後の2つは運転の step で積み上げた物。
    const motionRatio = Math.min(1, sim.speed / 32);
    const hunting = huntingPhases(routeDistance + sim.direction * BOGIE_CENTER_OFFSET, routeDistance);
    const bodyRoll = bodyRollRad(sim.speed / 3.6, hunting.endBogie, BODY_SWAY_END_BOGIE_M * motionRatio) + simView.curveRollRad + simView.body.rollRad;
    // 線路の凹凸と加速・減速で、ばねの上の車体が上下・前後・左右に揺れる分（sprungBody.ts）。運転の step で積み上げてある。
    const bodyRide = { ...simView.body, rollRad: bodyRoll };
    const playerPose = poseArticulatedUnit(playerUnit, routeDistance, trainLateral, bodyRide);
    const frontBogieDistance = playerPose.frontBogieDistanceM;
    const rearBogieDistance = playerPose.rearBogieDistanceM;
    // 継目の拍は5軸それぞれが継目を越えた時に鳴らす（railJoints.ts）。frameの中で
    // 越えた時刻の割合だけ遅らせて、軸の間隔どおりの間を保つ。
    const axleRoutes = axleRouteDistances(frontBogieDistance, routeDistance, rearBogieDistance, TS302_WHEELBASE);
    const cabRouteM = routeDistance + sim.direction * (BOGIE_CENTER_OFFSET + END_BOGIE_CENTER_STATION);
    if (rig && previousAxleRoutes.length) {
      const frameS = Math.min(realDeltaSeconds, MAX_FRAME_REAL_S);
      railJointHits(previousAxleRoutes, axleRoutes).forEach((hit) => {
        const gain = railJointGain(sim.speed, Math.abs(axleRoutes[hit.axle] - cabRouteM));
        if (gain > 0) playRailJoint(rig, gain, hit.fraction * frameS, hit);
      });
    }
    // 心皿まわりのすき間が詰まった当たり。1 frame に何度か起きるので、起きた順に遅らせて鳴らす。
    if (rig) simView.knocks.forEach(({ joint, speedMs, atS }) => {
      const pivotRouteM = [frontBogieDistance, routeDistance, rearBogieDistance][joint];
      playPivotKnock(rig, speedMs, Math.abs(pivotRouteM - cabRouteM), atS / Math.max(1, sim.timeScale));
    });
    // 急な曲線のきしり。端台車（2軸）の下の線路の曲がりで決まる。途切れ途切れに、長さと間を不ぞろいに鳴らす。
    if (rig && sim.running) {
      const squeal = Math.max(wheelSquealLevel(routeCurvatureAt(frontBogieDistance), sim.speed), wheelSquealLevel(routeCurvatureAt(rearBogieDistance), sim.speed));
      if (squeal > 0 && rig.context.currentTime >= squealNextS) {
        const durationS = 0.5 + 1.6 * Math.random();
        playSqueal(rig, squeal * (0.75 + 0.5 * Math.random()), durationS);
        squealNextS = rig.context.currentTime + durationS * (0.7 + 0.9 * Math.random());
      }
    }
    previousAxleRoutes = axleRoutes;
    const p = playerPose.center;
    const frontBodyForward = playerPose.frontBodyForward;
    const frontBodyLateral = playerPose.frontBodyLateral;
    const rearBodyForward = playerPose.rearBodyForward;
    const rearBodyLateral = playerPose.rearBodyLateral;
    // `routeForward` は距離程が増える向き、`forward` は進行方向。車体の姿勢と
    // 台車は前者（車体は折り返しても回らない。運転士が反対のcabへ移るだけ）、
    // カメラと視界は後者を使う。
    routeForward.copy(playerPose.routeForward);
    forward.copy(routeForward).multiplyScalar(sim.direction);
    lateralVector.set(forward.z, 0, -forward.x).normalize();
    rollUnitWheels(playerUnit, simView.distanceM);
    // 開くのは進行方向の左（安全地帯は上下線の外側に1本ずつ）。車体 local の前は距離程の増える向きで −z、
    // その左は −x なので、左の側は −direction。
    poseDoorLeaves(playerDoorLeaves, sim.doors.openFraction, (-sim.direction) as -1 | 1);
    poseDoorSteps(playerDoorSteps, sim.doors.stepFraction, (-sim.direction) as -1 | 1);
    poseCabControls(train.userData.cabControls as Deha200Interior["cabControls"], sim.direction > 0 ? "front" : "rear", controls.powerNotch, controls.brakeCommand, sim.emergency, sim.reverser);
    poseCabGauges(train.userData.cabGauges as Deha200Interior["cabGauges"], { bcKpa: controls.traction.bcKpa, mrKpa: controls.traction.mrKpa, currentA: ammeterCurrentA(controls.traction) });

    // 対向のデハ（F05-2、F05-3b）。位置は模擬時計の純関数で、自列車が
    // 止まっていても走り続ける——運転をやめたら電車が消える路線ではないので。
    // 据え付けは自列車とまったく同じ `poseArticulatedUnit` を通る。
    // 画面内の編成を自列車に近い順に描く器へ割り当てる。
    const otherTrainFleet = simView.otherTrains ?? simulationStepper.peekOtherTrains(sim);
    const shownOtherTrains = otherTrainFleet
      .filter((otherTrain) => otherTrain.visible)
      .sort((a, b) => Math.abs(a.distanceM - routeDistance) - Math.abs(b.distanceM - routeDistance))
      .slice(0, otherTrainUnits.length);
    // 隣の線がふさがっていたら、歩くムービーを出さず、ふだんの切り替えで運転席へ移る。
    if (controls.walk?.dives === null && walkBlocked(shownOtherTrains, routeDistance, trainLateral)) controls.walk = null;
    otherTrainUnits.forEach((unit, index) => {
      const otherTrain = shownOtherTrains[index];
      unit.root.visible = Boolean(otherTrain);
      // 使っていない器は行列も辿らない。また使うときは据え付けで根が動くので、
      // 子の world 行列はそこで組み直される。
      unit.root.matrixWorldAutoUpdate = Boolean(otherTrain);
      if (!otherTrain) return;
      const otherTrainLateral = otherTrain.lateralM;
      const otherTrainPose = poseArticulatedUnit(unit, otherTrain.distanceM, otherTrainLateral);
      rollUnitWheels(unit, otherTrain.direction * otherTrain.distanceM);
      // 位置はカメラを据える前なので前frameのカメラで測る。1 frameの遅れは
      // 段階の切り替えが1 frame遅れるだけ。
      const cameraDistanceM = otherTrainPose.center.distanceTo(camera.position);
      const lengthPx = projectedLengthPx(CAR_BODY_LENGTH, cameraDistanceM, camera.getEffectiveFOV(), canvas.clientHeight);
      const rig = otherTrainLodRigs[index];
      applyOtherTrainLod(rig, otherTrainLodLevel(lengthPx, rig.level));
      // 簡略形の段階で遠ければ薄くし、OTHER_TRAIN_CUTOFF_M より先は描かない。
      const farOpacity = rig.level === "proxy" ? otherTrainFarOpacity(cameraDistanceM) : 1;
      otherTrainFarPaints[index].opacity = farOpacity;
      if (farOpacity <= 0) unit.root.visible = false;
    });

    // portal は電車のところに開く。カメラではなく車両を
    // 中心にするのは「電車がそこを通っている」ことを見せたいからで、追尾でも
    // 俯瞰でも同じ場所が透ける。
    portalUniforms.portalCentre.value.copy(p);
    portalUniforms.portalTrainFront.value.copy(frontBodyForward).multiplyScalar(CAR_TIP_FROM_PIVOT_M).add(p);
    portalUniforms.portalTrainRear.value.copy(rearBodyForward).multiplyScalar(CAR_TIP_FROM_PIVOT_M).add(p);
    updatePortalRoute(simView.distanceM);

    const inspecting = controls.inspecting;
    environmentObjects.forEach((object) => { object.visible = !inspecting; });
    inspectionStudio.visible = inspecting;
    inspectionStudio.position.copy(p);
    orientLocalZ(inspectionStudio, forward);
    // Canonical View captures (deha200-photo-criteria.test.mjs evidence) were
    // approved under the pre-IBL studio lighting. Inspection mode reverts to
    // exactly that: sky hidden, no environment map, original hemisphere/
    // ambient intensities, so a re-capture lands on the same lighting the
    // review boards were signed off under rather than a new "studio" look.
    sky.visible = !inspecting;
    scene.background = inspecting ? STUDIO_BACKGROUND_COLOR : worldBackground;
    scene.environment = inspecting ? null : worldEnvironment;
    // 車内の材質の環境mapは外さず、強さを0にする。外す（null にする）と、three の
    // NodeMaterialObserver が texture だった持ち物の null を扱えず、点検の間は毎 frame
    // 例外を投げていた（2026-11-04）。強さは uniform なので、シェーダも作り直さない。
    (train.userData.interiorSkyMaterials as THREE.MeshStandardMaterial[]).forEach((material) => {
      shadeEmissiveByVertexColour(material);
      applyInteriorSkin(material);
      if (material.envMap !== worldEnvironment) {
        material.envMap = worldEnvironment;
        material.userData.worldEnvMapIntensity = material.envMapIntensity;
        material.needsUpdate = true;
      }
      material.envMapIntensity = inspecting ? 0 : material.userData.worldEnvMapIntensity as number;
    });
    scene.fog = inspecting ? null : worldFog;
    applyLightingMode({ renderer, hemisphereLight, ambientLight, bloomPass, gtaoPass }, inspecting);

    const mode = controls.cameraMode;
    const orbit = controls.orbit;
    // 追尾の後ろへの距離（cameraRig.ts）。引いたときはタイルの窓を広げる。
    // 見どころはカメラが電車から百数十 m 離れることがある（data/sights.json）ので、その分のタイルを読む。
    // 見どころで手で引いたとき（sightsNudge）は、引いた距離まで広げる。
    const followReachM = mode === "follow" && !inspecting ? 23 * controls.followZoom : mode === "sights" ? Math.max(160, controls.sightsNudge.eyeDistanceM) : 0;
    // レビュー・点検と、俯瞰・追尾で引いたときは霧を切る（cameraControls.ts）。
    scene.fog = worldFogOff({ mode, inspecting, mapDistanceM: controls.mapOrbit.distanceM, followZoom: controls.followZoom, sightsDistanceM: controls.sightsNudge.eyeDistanceM })
      ? null
      : worldFog;
    // どちらのcabで運転しているか。1969年の既定（大橋ゆき）では前位車で、
    // 変更前とまったく同じ経路になる。
    const cabMirror = sim.direction > 0 ? 1 : -1;
    const leadingCar = sim.direction > 0 ? frontCar : rearCar;
    const leadingBodyForward = sim.direction > 0 ? frontBodyForward : rearBodyForward;
    const leadingBodyLateral = sim.direction > 0 ? frontBodyLateral : rearBodyLateral;
    // 窓ガラスは、車体検査のほかはどの視点も半透明で描く（cabView.ts）。透過のままだと、窓が
    // 画面に映るたびに街全体をもう一度描き、追尾・俯瞰で GPU の時間の半分以上を使っていた。
    const alphaGlass = !inspecting;
    cabViewGlass.show(alphaGlass);
    // 渋谷の構内と専用軌道（1）から道（0）へ、追尾の置き方を 60 m かけて移す（cameraRig.ts の CONFINED_FOLLOW）。
    const confinedWeight = Math.min(1, Math.max(0, (SHARED_TRACK_START + 35 + 60 - routeDistance) / 60));
    // タイルの出し入れ。毎フレームは要らないので125m刻みで。
    // レビュー中は列車ではなく注視点の距離程を渡す——見ているところの街が
    // 読まれてほしいので。
    {
      // 俯瞰ではパンした注視点の距離程と、引いた距離（見ている範囲）を渡す。
      const mapOrbit = controls.mapOrbit;
      if (mode === "fixed") camera.getWorldDirection(fixedAhead);
      const focusDistanceM = mode === "review"
        ? routeReferenceFor(controls.reviewFocus.x, controls.reviewFocus.z).distanceM
        : mode === "map" && mapOrbit.detached
          ? routeReferenceFor(mapOrbit.focus.x, mapOrbit.focus.z).distanceM
          : mode === "fixed"
            // 定点は電車から離れて据えられるので、カメラの60 m先の街を読む（前の frame のカメラ）。
            ? routeReferenceFor(camera.position.x + fixedAhead.x * 60, camera.position.z + fixedAhead.z * 60).distanceM
            : routeDistance;
      // 追尾で引いたときも、見ている範囲ぶんタイルの窓を広げる。
      tileReach = heldReach(tileReach, focusDistanceM, mode === "map" ? mapOrbit.distanceM : followReachM);
      const { reachM } = tileReach;
      const bucket = `${Math.floor(focusDistanceM / 125)}|${Math.ceil(reachM / 250)}|${reachM > MAP_LOD2_MAX_REACH_M}`;
      if (bucket !== lastTileBucket) {
        lastTileBucket = bucket;
        updateEditionForRoute(focusDistanceM, reachM);
      }
    }
    // 検査（check-render.mjs）が視点の切り替わりを待つのに読む。変わったときだけ書く。
    if (canvas.dataset.cameraMode !== mode) canvas.dataset.cameraMode = mode;
    if (mode === "review") {
      canvas.dataset.reviewFocusX = controls.reviewFocus.x.toFixed(1);
      canvas.dataset.reviewFocusZ = controls.reviewFocus.z.toFixed(1);
      canvas.dataset.reviewHeightM = controls.reviewFocus.heightM.toFixed(0);
    }
    // OSM参照はレビューでだけ出す。運転中の景色に線を引くものではない。
    osmReference.visible = mode === "review" && !inspecting && osmReferenceState.enabled;
    // 用意が済んだら、写した1枚から次の場面（乗る人の視点）へ溶かす。
    const releasing = heldForFinish && startupStage === "done" && (filmSkipped || heldPicture.settled());
    if (film) settleFilmLook(controls.filmLook, realDeltaSeconds);
    if (film && !loadingOpen && (!heldForFinish || releasing)) {
      const { index } = film;
      const ready = startupStage === "done";
      // 飛ばすときも、いまの1枚を写してから（このコマの終わり、filmEnds）、次のコマで溶かして終わる。
      film = filmSkipped && ready && heldPicture.shown ? null : releasing ? { index: index + 1, elapsedS: 0 } : stepFilm(film, realDeltaSeconds, ready);
      if (!film || film.index !== index) {
        const dissolveS = film ? FILM[film.index].dissolveS : filmSkipped ? 0.6 : undefined;
        if (dissolveS) heldPicture.dissolve(dissolveS);
        ui.setFilmBeat(film && FILM[film.index].id);
        // 電車は図面で現れ、前から実物になる。街には掛けない。
        if (film && FILM[film.index].id === "tram") tramAppears = true;
      }
    }
    // 描けなくても、次のコマでもう一度進めない。
    if (releasing) {
      heldForFinish = false;
      lookWhenHeld = null;
    }
    const filmFrame = !film ? null
      : loadingOpen && firstLeft?.length ? firstLeft[0]
      : !heldForFinish || releasing ? filmFrameAt(film.index, film.elapsedS, camera.aspect)
        : stillsLeft[0] ?? filmWarm[0] ?? filmFrameAt(film.index, film.elapsedS, camera.aspect);
    controls.film = filmFrame;
    if (film || !train.visible) {
      const tram = filmFrame?.tram ?? true;
      train.visible = tram;
      if (!tram) for (const unit of otherTrainUnits) unit.root.visible = false;
    }
    // 玉電ビルも駅も、線が先に描け、膜と線路があとから付く。
    buildingDrawing.update(filmFrame?.building.lines ?? 1, frameNow);
    filmBuilding?.update(filmFrame?.building.solid ?? 0, loadingOpen);
    if (filmBuilding && !loadingOpen && (!film || (!heldForFinish && filmFrame?.track === 1))) { filmBuilding.dispose(); filmBuilding = null; }
    stationDrawing.update(Math.min(1, (filmFrame?.track ?? 1) * 1.6), frameNow);
    trackDrawing.update(Math.max(0, ((filmFrame?.track ?? 1) - 0.25) / 0.75), frameNow);
    if (tramAppears) { tramAppears = false; composer.beginTramDrawing(); }
    const { poseErrorM: cameraPoseErrorM, lookTarget: resolvedLookTarget, doorStepLight, seeThrough } = cameraRig.update({
      mode, inspecting, realDeltaSeconds, center: p, forward, lateralVector, routeDistance, cabMirror,
      leadingCar, leadingBodyForward, leadingBodyLateral, frontCarWorldQuaternion: playerPose.frontCarWorldQuaternion,
      confinedWeight,
    });
    lightDoorSteps(doorStepLight);
    if (replaying && !inspecting) filmTape.placeReplayCamera(camera, p, routeForward);
    filmTape.afterCamera(camera, p, routeForward, controls);
    // 影は俯瞰だけ段に分ける。ほかの視点は電車を中心にした1枚（sunCascades.ts）。
    sunCascades.cascaded = mode === "map";
    sunCascades.focus.copy(p);
    sunCascades.subjectDistanceM = camera.position.distanceTo(resolvedLookTarget);

    const { clear: cabClear, geometryClear: cabGeometryClear, opticalClear: cabOpticalClear, firstHit: cabFirstHit } = cabSightline?.update(mode === "cab", cabMirror) ?? CAB_SIGHTLINE_NOT_MEASURED;
    // 視線の筒のカメラ側の端（portal）。投影を決めたあとの、実際に描くカメラ。
    renderPass.camera.getWorldPosition(portalUniforms.portalEye.value);
    // 線画（portal）と透過（視線の筒）を、視点ごとに入れ切りする（modernSightAids.ts）。
    // 据え置きのカメラ（Halo Visual の撮影）が指定した分は、その上に重ねる。
    const sightAids = { ...sightAidsFor(mode, controls.inspecting, controls.sightAidChoice), ...cameraRig.stillSightAids() };
    // 開いた直後の画では、線路が伸び始めるまで、今の街を実物のまま見せる（openingFilm.ts）。
    if (filmFrame && filmFrame.track === 0) sightAids.portal = sightAids.sightTube = false;
    // 2025年版の渋谷は、今の建物の中を電車が通る。透かさないと、扉のカットが壁の中になる。
    const portalWeight = scenarioProfile(controls.scenarioId).edition === "1969" ? seeThrough : 1;
    portalUniforms.portalEnabled.value = sightAids.portal ? portalWeight : 0;
    // 俯瞰は引くほど筒を太くする（30 mまで）。
    const mapView = mode === "map" && !controls.inspecting;
    portalUniforms.portalSightEnabled.value = sightAids.sightTube ? portalWeight : 0;
    portalUniforms.portalRadiusM.value = mapView ? mapSightRadiusM(controls.mapOrbit.distanceM) : 9;
    portalUniforms.portalFeatherM.value = portalUniforms.portalRadiusM.value * 0.75;
    updateSightAids(portalUniforms.portalEye.value, sightAids, trackTraceShownFor(mode, controls.inspecting) && (filmFrame?.track ?? 1) >= 1, Math.min(realDeltaSeconds, 0.1), sim.direction, filmFrame?.building);
    // The sky is a box around the camera, not around the origin. Left at the
    // origin it ended 2.25 km out, and past 大橋 toward 三軒茶屋 (2.7 km west)
    // the camera stood outside it and the sky went black.
    sky.position.copy(camera.position);
    if (frameNow - lastVsmCasterSync > 500) {
      lastVsmCasterSync = frameNow;
      syncShadowCasters(scene);
    }
    renderer.info.reset();
    // 行列は1 frameに1回だけ組む。自動のままだと、本描画とGTAOの描き直しが
    // それぞれ全体を辿り直していた（scene.matrixWorldAutoUpdate は createScene で切る）。
    scene.updateMatrixWorld();
    // 切り替えで初めて組む街を、画面に入る物から少しずつ出す。
    const revealPending = revealGate.pump(renderPass.camera, frameNow, lastRenderMs);
    if (revealPending || canvas.dataset.revealPending) canvas.dataset.revealPending = String(revealPending);
    // 道路の車は運転の時計で動く（step の間を補間した時刻）。視野に入る車だけを描くので、カメラが決まってから。
    // 読み込みの画面の下では、シェーダを揃えるために全部描く。
    const otherDraw = startupStage === "other" && otherPhase === "draw";
    const warming = (startupStage === "warm" && !warmDrawn) || otherDraw;
    updatePeriodTraffic(sim.elapsedS - SIM_STEP_S * (1 - simulated.alpha), loadingOpen || warming ? null : { camera: renderPass.camera, shadowFocus: sunCascades.cascaded ? null : sunCascades.focus });
    const renderStartedAt = performance.now();
    renderer.shadowMap.needsUpdate = true;
    syncSkyLook();
    // 起動の仕上げの warm：全部1度描く。視野の外の物も描くかは、端末のメモリで決める（startupWarm.ts）。
    const restoreCulling = warming && warmsOffscreen(deviceKindStore.get().kind) ? drawEverything(scene) : null;
    // 初めて見る所では、街はタイルが届いて組み上がるまでに少し掛かる。余韻はそれを待ってから動く。
    composer.sweepWaiting = revealPending > 0 || townRebuilding() || townArriving();
    // 追尾で街が落ち着いているあいだに、運転席から見える物を少しずつ描いておく（cabWarm.ts）。霧を切ると
    // シェーダの鍵が変わるので、大きく引いているあいだは進めない。
    let restoreCab: (() => void) | null = null;
    const mayWarmCab = mode === "follow" && !inspecting && scene.fog !== null;
    // 起動の仕上げでも、年代ごとに、乗る人の視点を描いたあとのコマから、描き終わるまで続ける。画は写した1枚か幕に隠れている。
    const rushingCab = cabRush !== null && warming && mayWarmCab && cabRushAt !== null && frameNow - cabRushAt < CAB_RUSH_LIMIT_MS;
    if (rushingCab || (mayWarmCab && !film && startupStage === "done" && !composer.sweepWaiting && !composer.sweeping())) {
      placeCabCameras(cabCamera, leavingCamera, camera, { leadingCar, leadingBodyForward, leadingBodyLateral, cabMirror });
      restoreCab = cabWarm.next(scene, camera, [cabCamera, leavingCamera], (sphere) => sunCascades.covers(sphere), frameNow, lastRenderMs, rushingCab ? cabRush! : undefined);
    }
    let drawn = false;
    try {
      composer.render();
      canvas.dataset.yearSweep = composer.sweeping() ? "1" : "0";
      drawn = true;
      renderFailure.drawn();
    } catch (error) {
      // Safari は GPU の process が落ちても知らせず、描くたびに例外を投げる（renderFailure.ts）。
      // 1コマだけの失敗は次のコマに任せ、このコマの残り（計器・残りの距離）は進める。
      if (renderFailure.failed(frameNow)) {
        console.error("[描画] 描けないコマが続いた：", error);
        ui.onRenderDead();
      }
    }
    // 描いた物を控えてから、印を戻す。切り替えたとき、控えた物はその場で全部出る（revealGate.ts）。
    if (warming && drawn) for (const memo of [revealGate, cabWarm]) memo.markDrawn(scene, renderPass.camera, restoreCulling !== null);
    restoreCulling?.();
    restoreCab?.();
    if (loadingOpen && drawn) firstLeft?.shift();
    if (heldForFinish && drawn) {
      if (stillsLeft.length) { stillsLeft.shift(); heldPicture.addStill(!stillsLeft.length); }
      // 用意で本体の処理が塞がっていても、手のずれは空いたコマごとに重ねる。
      if (film && lookWhenHeld) {
        const { yaw, pitch, zoom } = controls.filmLook;
        heldPicture.look(filmLookOnPicture({ ...controls.filmLook, yaw: yaw - lookWhenHeld.yaw, pitch: pitch - lookWhenHeld.pitch, zoom: zoom / lookWhenHeld.zoom }, filmFrameAt(film.index, film.elapsedS, camera.aspect).focalMm, camera.aspect, heldPicture.zoom()));
      }
    }
    // 次の場面へ溶けて替わるコマは、ここで写しておく。
    if (film && drawn && startupStage === "done" && !heldForFinish && filmEnds(film, filmSkipped)) heldPicture.hold(false);
    if (warming && drawn) {
      const drawMs = Math.round(performance.now() - renderStartedAt);
      if (restoreCab) { startupReport.cabMs += drawMs; startupReport.cabFrames += 1; }
      else if (otherDraw) startupReport.otherDrawMs += drawMs;
      else startupReport.warmMs += drawMs;
      if (cabRush && cabRushAt === null && mayWarmCab && !restoreCulling && (!film || filmFrame?.weight === 0)) cabRushAt = performance.now();
      else if (!restoreCab || !cabWarm.waiting()) {
        // 視野の外まで全部描いたら、もう一方の年代は1コマで足りる。
        if (otherDraw && restoreCulling) filmWarm = [];
        filmWarm.shift();
        if (!filmWarm.length) {
          cabRushAt = null;
          if (otherDraw) {
            switchBackFromOther();
            startupReport.otherMs = Math.round(performance.now() - otherStartedAt);
            if (film) filmWarm = filmWarmFrames();
          } else warmDrawn = true;
        }
      }
    }
    lastRenderMs = performance.now() - renderStartedAt;

    if (frameNow - lastDebugUi >= 250) {
      lastDebugUi = frameNow;
      const frameRate = summarizeFrameDurations(frameDurationsMs);
      const nextDebugMetrics: DebugMetricsSample = {
        timestampMs: Number(frameNow.toFixed(1)),
        fps: Number(frameRate.fps.toFixed(1)),
        onePercentLowFps: Number(frameRate.onePercentLowFps.toFixed(1)),
        frameSampleCount: frameRate.sampleCount,
        cameraPoseErrorM: Number(cameraPoseErrorM.toFixed(4)),
        // WebGPURenderer の `calls` は起動からの累計。1 frame の数は `drawCalls`。
        drawCalls: (renderer.info.render as unknown as { drawCalls: number }).drawCalls,
        triangles: renderer.info.render.triangles,
        routeDistanceM: Number(routeDistance.toFixed(2)),
        routeX: Number(p.x.toFixed(3)),
        routeY: Number(p.y.toFixed(3)),
        routeZ: Number(p.z.toFixed(3)),
        recordedSamples: controls.debugSamples.length,
      };
      if (controls.debugRecording) {
        controls.debugSamples.push({ ...nextDebugMetrics, recordedSamples: controls.debugSamples.length + 1 });
        if (controls.debugSamples.length > 2400) controls.debugSamples.shift();
        nextDebugMetrics.recordedSamples = controls.debugSamples.length;
      }
      (window as Window & { __tamadenDebugMetrics?: object }).__tamadenDebugMetrics = {
        live: nextDebugMetrics,
        recording: controls.debugRecording,
        samples: controls.debugSamples,
      };
      if (controls.showDebugMetrics || controls.debugRecording) ui.setDebugMetrics(nextDebugMetrics);
    }

    if (frameNow - lastUi > 90) {
      (window as Window & { __tamadenSimState?: object }).__tamadenSimState = {
        speedKmh: Number(sim.speed.toFixed(2)),
        distanceM: Number(sim.distance.toFixed(2)),
        timeScale: sim.timeScale,
        running: sim.running,
        cameraMode: mode,
        elapsedS: Number(sim.elapsedS.toFixed(2)),
        runDirection: sim.direction,
        doors: doorPhase(sim.doors),
        doorsOpenFraction: Number(sim.doors.openFraction.toFixed(3)),
        doorStepFraction: Number(sim.doors.stepFraction.toFixed(3)),
        destinationStop: terminusStopFor(sim.direction).name,
        leftHandTrackOffsetM: TRAIN_TRACK_OFFSET,
        runningTrackLateralM: trainLateralFor(sim.direction),
        bodyRollDeg: Number(((bodyRoll * 180) / Math.PI).toFixed(3)),
        curveRollDeg: Number(((simView.curveRollRad * 180) / Math.PI).toFixed(3)),
        bodyLiftMm: [bodyRide.frontLiftM, bodyRide.centreLiftM, bodyRide.rearLiftM].map((lift) => Number((lift * 1000).toFixed(2))),
        viewYaw: Number(orbit.yaw.toFixed(3)),
        viewPitch: Number(orbit.pitch.toFixed(3)),
        focalLengthMm: Number(orbit.focalLengthMm.toFixed(1)),
        cameraPoseErrorM: Number(cameraPoseErrorM.toFixed(4)),
        cameraFovDeg: Number(camera.fov.toFixed(2)),
        drivingCab: leadingCar.name,
        inspectionView: inspecting ? controls.inspectionView : "off",
        bogie: {
          frontRouteM: Number(frontBogieDistance.toFixed(3)),
          centerRouteM: Number(routeDistance.toFixed(3)),
          rearRouteM: Number(rearBogieDistance.toFixed(3)),
          frontConstraintErrorM: Number(playerPose.frontBogieConstraintErrorM.toFixed(5)),
          rearConstraintErrorM: Number(playerPose.rearBogieConstraintErrorM.toFixed(5)),
          articulationAngleDeg: Number(playerPose.articulationAngleDeg.toFixed(3)),
        },
        // 対向の編成。画面内の編成（自列車に近い順）と、器ごとの LOD の段。
        oncoming: {
          shown: shownOtherTrains.map((otherTrain) => ({ unit: otherTrain.unitIndex, distanceM: Number(otherTrain.distanceM.toFixed(2)), direction: otherTrain.direction, speedKmh: Number(otherTrain.speedKmh.toFixed(2)), lateralM: Number(otherTrain.lateralM.toFixed(3)) })),
          onRoute: otherTrainFleet.filter((otherTrain) => otherTrain.onRoute).length,
          held: otherTrainFleet.filter((otherTrain) => otherTrain.held).length,
          lod: otherTrainLodRigs.map((rig, index) => (otherTrainUnits[index].root.visible ? rig.level : "-")),
        },
        cabSightlineSampleCount: cabSightline?.sampleCount ?? 0,
        audioContext: controls.audioRig?.context.state ?? "idle",
        cabClear,
        cabGeometryClear,
        cabOpticalClear,
        cabFirstHit,
        cabEyeDatum: D_VEH_EYE,
        cabClearVolume: CAB_CLEAR_VOLUME,
        sightlineSamplesM: [5, 15, 30, 60],
        canonicalViews: CANONICAL_VEHICLE_VIEWS,
      };
      if (!inspecting) {
        camera.getWorldDirection(readoutDirection);
        readoutUp.setFromMatrixColumn(camera.matrixWorld, 1);
        const edition = scenarioProfile(controls.scenarioId).edition as ViewpointEdition;
        const view = viewpointFromCamera(edition, camera.position, readoutDirection, readoutUp, mode === "fixed" ? controls.orbit.focalLengthMm : focalLengthForFov(camera.fov));
        ui.setViewpointReadout({
          view,
          routeDistanceM: routeDistance,
          cameraMode: mode,
        });
      }
      controls.departing = departingFrom(controls.departing, {
        distanceM: Math.min(ROUTE_LENGTH, sim.distance + TRAIN_START_OFFSET), direction: sim.direction, reverser: sim.reverser ?? 1,
        powered: controls.powerNotch > 0, doorsClosed: doorPhase(sim.doors) === "closed", speedKmh: sim.speed,
      });
      ui.setSnapshot({ speed: sim.speed, distance: sim.distance, grade: gradeFor(sim.distance), running: sim.running, departing: controls.departing, direction: sim.direction, reverser: sim.reverser ?? 1, cabClear, cabGeometryClear, cabOpticalClear, emergency: sim.emergency, doors: doorPhase(sim.doors), doorsOperable: !doorsClosed(sim.doors) || canOpenDoors(sim.speed, Math.min(ROUTE_LENGTH, sim.distance + TRAIN_START_OFFSET)), stopNotice: sim.stopArrival?.notice ? { ...sim.stopArrival.notice } : null, waitingForDepartureTrack: sim.waitingForDepartureTrack, reversedAtM: sim.reversedAtM });
      // ここに来るのは composer.render のあとなので、1frameは描き終えている。
      const mayFinish = loadingOpen || (film !== null && (heldForFinish || filmSkipped || (filmMayPrepare(film) && !composer.sweeping())));
      // 上限（STARTUP_FINISH_LIMIT_MS）は用意に使った時間で数える。画を見せているあいだは進めない。
      if (!mayFinish) startupFinishStartedAt += frameNow - lastFinishCheck;
      lastFinishCheck = frameNow;
      // 用意に入るコマで、いま描いた1枚を写して重ねる。
      if (film && !loadingOpen && startupStage !== "done" && mayFinish && !heldForFinish && drawn) {
        heldPicture.hold(true);
        lookWhenHeld = { ...controls.filmLook };
        heldForFinish = true;
        stillsLeft = filmStills();
      }
      // 開いたあとの用意は、画（openingFilm.ts）の裏で進む。帯は幕の続きから伸ばし、画を待つ分を区間の前半に数える。
      if (film && !loadingOpen && startupStage !== "done" && frameNow - lastBehindUi >= 250) {
        lastBehindUi = frameNow;
        ui.loadingStore.set({ segment: null, ...behindProgress(startupStage, otherPhase, heldForFinish ? 1 : filmPrepareWait(film)) });
      }
      if (startupStage !== "done" && mayFinish && (startupStage !== "town" || firstLeft || frameNow - lastLoadingUi >= 250) && !stillsLeft.length) {
        lastLoadingUi = frameNow;
        const town = startupLoadProgress();
        const townSettled = startupStage !== "town" || canDismissLoading({ firstFrameDrawn: true, settling: town.settling, sinceReadyMs: frameNow - readyAt });
        if (film && startupStage === "town" && townSettled) firstLeft ??= filmFirstFrames(camera.aspect);
        const townReady = townSettled && !firstLeft?.length;
        if (startupStage === "town" && townReady) {
          startupFinishStartedAt = frameNow;
          canvas.dataset.loadingTown = `${town.done}/${town.wanted}`;
        }
        // 1969年版の層は、prepare の段のあいだ毎 frame 予算だけ進める。
        const prepared = startupStage === "prepare" ? prepareAssets1969(PREPARE_BUDGET_MS) : startupStage !== "town";
        if (startupStage === "prepare" && prepared) startupReport.prepareMs = Math.round(frameNow - startupFinishStartedAt);
        if (startupStage === "other" && otherPhase === "idle") {
          const otherId = SCENARIO_RUNTIME_PROFILES.find((profile) => profile.id !== controls.scenarioId)?.id;
          if (otherId) {
            if (film) filmWarm = filmWarmFrames();
            otherPhase = "loading";
            otherQuietFrames = 0;
            otherStartedAt = performance.now();
            changeEdition(otherId);
          } else {
            otherPhase = "done";
          }
        } else if (startupStage === "other" && otherPhase === "loading") {
          // 層は索引を読んでから streamer を作り、揃ったあとの組み立て（回廊fabric）は次の update で
          // 走るので、揃ってから3回続けて待つ。
          otherQuietFrames = town.settling ? 0 : otherQuietFrames + 1;
          if (otherQuietFrames >= 3) otherPhase = "draw";
        }
        // WebGL2 経路は、warm で組んだシェーダのリンクを待つ（webglAsyncLink.ts）。WebGPU は待つ物が無い。
        if (startupStage === "link" && !linkWaiting) {
          linkWaiting = true;
          const linkStartedAt = performance.now();
          void (pipelineLink?.settled() ?? Promise.resolve()).then(() => {
            linked = true;
            startupReport.linkMs = Math.round(performance.now() - linkStartedAt);
          });
        }
        const sinceFinishStartMs = startupStage === "town" ? 0 : frameNow - startupFinishStartedAt;
        const next = advanceStartupFinish(startupStage, { townReady, prepared, otherDrawn: otherPhase === "done", warmDrawn, linked, sinceFinishStartMs });
        if (next === "done" && sinceFinishStartMs >= STARTUP_FINISH_LIMIT_MS) startupReport.limited = true;
        startupStage = next;
        if (startupStage === "done") {
          // 上限で閉じるときも、もう一方の年代のまま閉じない。
          switchBackFromOther();
          endStartupPrefetch();
          canvas.dataset.startupDoneMs = (frameNow - readyAt).toFixed(0);
        }
        if (loadingOpen && (startupStage === "done" || (film && startupStage !== "town"))) {
          loadingOpen = false;
          // 図面から実物になる開き方は、画を流さないときだけ。流すときは、線画を玉電の現れる所に取っておく。
          if (!film) composer.beginOpening(scenarioProfile(controls.scenarioId).edition === "1969");
          canvas.dataset.loadingDismissMs = (frameNow - readyAt).toFixed(0);
          if (film) ui.setFilmBeat(FILM[film.index].id);
          ui.loadingStore.set(startupStage === "done" ? { segment: null, within: 1 } : { segment: null, within: 0, behind: "prepare" });
        } else if (!loadingOpen) {
          if (startupStage === "done") ui.loadingStore.set({ segment: null, within: 1 });
        } else if (startupStage === "town") {
          ui.loadingStore.set({ segment: "town", within: townWithin(town) });
        } else {
          ui.loadingStore.set({ segment: startupStage === "prepare" || startupStage === "other" ? startupStage : "warm", within: 0 });
        }
      }
      // 上限で閉じたときは、1969年版の層の残りを走りながら1歩ずつ進める（3回に1歩）。
      if (!loadingOpen && startupReport.limited && (lateStepTick = (lateStepTick + 1) % 3) === 0) prepareAssets1969(0);
      {
        const t = controls.traction;
        ui.setCabGauges({ bcKpa: t.bcKpa, mrKpa: t.mrKpa, camStep: t.camStep, dynamicBrakeStage: t.dynamicBrakeStage, lineBreakerClosed: t.lineBreakerClosed, compressorOn: t.compressorOn });
      }
      // 終わりまで来てから進める。途中で失敗したら次のコマでもう1度通り、失敗が続いたことに気づける（frameFailure）。
      lastUi = frameNow;
    }
    return true;
  };
  // 描く所のほかで毎コマ失敗すると、読み込みの段も計器も進まないまま、光だけが動き続ける。描けないコマと同じに扱う。
  // 終わりまで来たコマだけを、うまくいったと数える（描けただけでは、そのあとの失敗を見落とす）。
  const frameFailure = createRenderFailureWatch();
  const animate = () => {
    frame = requestAnimationFrame(animate);
    try {
      if (drawFrame()) frameFailure.drawn();
    } catch (error) {
      console.error("[描画] コマの途中で失敗した：", error);
      if (frameFailure.failed(performance.now())) ui.onRenderDead();
    }
  };
  animate();
  return {
    /** 追尾の既定の見下ろし角（指の入力が読む）。 */
    followBaseElevation: cameraRig.followBaseElevation,
    /** 開いた直後の画を飛ばす。用意が済んでいなければ、済みしだい終わる。 */
    skipFilm() { filmSkipped = true; },
    /**
     * 5 秒戻す。戻した先の主幹制御器とブレーキ弁を返す（画面の把手を合わせる）。戻せなければ null で、
     * 何も変えない。一時停止（`paused`、人が止めたとき）と時間倍率は今のまま。終点の折り返し・停留場への移動で
     * 走り出す前に戻っていたときは、戻した先と同じに走らせる（止めたままだと、戻した先で時計が進まない）。
     */
    rewind(paused: boolean): { powerNotch: number; brakeCommand: number } | null {
      if (filmTape.replaying || filmTape.recording) return null;
      const point = rewindHistory.rewind();
      if (!point) return null;
      const { running, timeScale } = controls.sim;
      Object.assign(controls.sim, point.sim, { running: running || (!paused && point.sim.running), timeScale });
      controls.traction = point.traction;
      simulationStepper.restore(point.stepper);
      controls.powerNotch = point.powerNotch;
      controls.brakeCommand = point.brakeCommand;
      // 車輪の回転・レールの継目の音は、跳んだ所から数え直す。
      playerUnit.lastWheelDistanceM = controls.sim.distance;
      return { powerNotch: point.powerNotch, brakeCommand: point.brakeCommand };
    },
    stop() {
      window.clearTimeout(readyFrame);
      readyCancelled = true;
      cancelAnimationFrame(frame);
      delete (window as Window & { __tamadenRouteAudit?: object }).__tamadenRouteAudit;
      cabSightline?.dispose();
      resizeObserver.disconnect();
    },
  };
}
