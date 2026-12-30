// 画面（React）の操作と描画ループが共有する状態。操作が書き、描画ループが毎frame読む。
// React の state にしないのは、変えるたびに描き直さないため。画面に出す値は別に state で持つ。
import type { DoorGlide } from "./doorView.ts";
import type { GuideWalk } from "./guideWalk.ts";
import type { FilmFrame } from "./openingFilm.ts";
import { createFilmLook, type FilmLook } from "./filmLook.ts";
import { CANONICAL_VEHICLE_VIEWS } from "./deha200Geometry";
import { DEFAULT_CAMERA_FOCAL_LENGTH_MM, MAP_ORBIT_DEFAULT, REVIEW_DEFAULT_HEIGHT_M, type CameraMode } from "./cameraControls";
import type { DebugMetricsSample } from "./debugMetrics";
import { createTractionState, type TractionState } from "./tractionModel.ts";
import type { SimulationState } from "./simulationStep.ts";
import { createDoorState } from "./doorControl.ts";
import { createStopArrival } from "./stopArrival.ts";
import type { PassengerSeat } from "./passengerView.ts";
import type { PassengerStickInput } from "./PassengerStick";
import type { AudioRig } from "./audioRig.ts";
import { DEFAULT_SCENARIO_ID, type ScenarioId } from "./scenarioRuntime";
import type { Viewpoint } from "./viewpoint.ts";
import { createSightNudge, type SightNudge } from "./sightsView.ts";
import { DEFAULT_SIGHT_AID_CHOICE, type SightAids } from "./modernSightAids";

export type CanonicalView = (typeof CANONICAL_VEHICLE_VIEWS)[number];
export const INSPECTION_VIEWS = [...CANONICAL_VEHICLE_VIEWS, "left-window-normal", "right-window-normal"] as const;
export type InspectionView = (typeof INSPECTION_VIEWS)[number];

export type RuntimeControls = {
  /** 自列車の運転の状態。固定stepで進む（simulationStep.ts）。 */
  sim: SimulationState;
  traction: TractionState;
  // ツーハンドル。左の主幹制御器（0〜4）と右のブレーキ弁（0〜1、
  // セルフラップ）。片方を入れると、もう片方は戻る（handleCoupling.ts）。
  powerNotch: number;
  /** 停留場を発車したところか（runDirection.ts の departingFrom）。 */
  departing: boolean;
  brakeCommand: number;
  cameraMode: CameraMode;
  /** 運転席・客席・追尾の見回しと焦点距離。 */
  orbit: { yaw: number; pitch: number; focalLengthMm: number };
  /** 追尾の寄り引きの倍率（1 = 既定の23 m）。`followZoomFromWheel` を参照。 */
  followZoom: number;
  /**
   * 追尾の前後の切り替えで、いま回り込んでいる途中（cameraSwing.ts）。null なら回っていない。
   * 見回し・寄り引きで乗る人が触ったら、そこで回り込みをやめて手に渡す。
   */
  followSwing: {
    from: { yaw: number; pitch: number; zoom: number };
    to: { yaw: number; pitch: number; zoom: number };
    seconds: number;
    elapsedS: number;
    /** 最後に回り込みが書いた yaw・俯仰・寄り引き。違っていれば乗る人が触った。 */
    wrote: { yaw: number; pitch: number; zoom: number };
    /** 着くまで、見回し・寄り引きを受け付けない（ガイドが見せる構図まで。practiceView.ts）。 */
    held?: boolean;
  } | null;
  /** 次の視点の切り替えを、扉を見せる物にする（doorView.ts）。null ならふだんの切り替え。 */
  doorGlide: DoorGlide | null;
  /**
   * 扉を外から見せているあいだ、戻る先の運転席の向きとレンズ。null なら、今の視点は乗る人が選んだ物。
   * 練習と乗り直しは、これがあるあいだ「運転席に居る」とみなす（chosenCameraMode）。
   */
  doorReturn: { yaw: number; pitch: number; focalLengthMm: number } | null;
  /** ガイドで、引いた街からホームへ降りて運転席へ行く途中（guideWalk.ts）。 */
  walk: GuideWalk | null;
  // 俯瞰（周回カメラ）。方位はワールド固定、距離で寄り引きする。`detached` は
  // パンで電車から注視点を離した状態。`aimBehind` は入った直後に電車の後ろへ
  // 向けるための印。
  mapOrbit: {
    yaw: number;
    elevation: number;
    distanceM: number;
    detached: boolean;
    aimBehind: boolean;
    focus: { x: number; y: number; z: number };
  };
  // 客席（passengerView.ts）。位置は列車local（連接中心が原点）の床の上。
  // `seat` があれば座っている。`eye` は画面に出す目の位置で、立つ・座るの間を
  // なめらかにつなぐ。歩くのは左下のスティックと W・A・S・D（PassengerStick.tsx）。
  passenger: {
    X: number;
    Z: number;
    seat: PassengerSeat | null;
    eye: { X: number; Y: number; Z: number } | null;
  };
  passengerStick: PassengerStickInput;
  passengerKeys: { w: boolean; a: boolean; s: boolean; d: boolean };
  /** 見どころの手のずれ（sightsView.ts）。見回しと寄り引きを構図に重ね、見どころが替わると消える。 */
  sightsNudge: SightNudge;
  /** 定点の高さのボタン（▲ 1・▼ −1・離して 0）。前後と回るのは客席と同じスティックとキー。 */
  fixedRise: number;
  /** レビュー視点の注視点と高さ。ドラッグでパン、ホイールで高さが変わる。 */
  reviewFocus: { x: number; z: number; heightM: number };
  /**
   * 定点の視点（viewpoint.ts）。null のときは、次の frame の描いているカメラから作る
   * （定点に入ると、その場の構図で止まる）。焦点距離は `orbit.focalLengthMm` が正。
   */
  fixedView: Viewpoint | null;
  /** 透過ビューで乗る人が入・切した物（modernSightAids.ts の `sightAidsFor`）。 */
  sightAidChoice: SightAids;
  /** 開いた直後の画（openingFilm.ts）。流れていなければ null。 */
  film: FilmFrame | null;
  /** その画に重ねる、手のずれ（filmLook.ts）。 */
  filmLook: FilmLook;
  inspecting: boolean;
  inspectionView: InspectionView;
  /** いまの版。描画ループの中で、場面を組んだときの値を握ったままにしないため。 */
  scenarioId: ScenarioId;
  showDebugMetrics: boolean;
  debugRecording: boolean;
  /** 増えたら、描画ループが frame の記録を捨てて測り直す。 */
  debugFrameReset: number;
  debugSamples: DebugMetricsSample[];
  audioRig: AudioRig | null;
};

/**
 * 最初の状態。`titleCapture`（`?title=1`）は題字・OG画像用の決まった構図で、
 * 実際の場面から撮る——別に描いた絵では、デハ200でない車両を描きかねないので。
 */
export function createRuntimeControls(titleCapture: boolean): RuntimeControls {
  return {
    sim: {
      speed: 0,
      distance: 0,
      running: false,
      emergency: false,
      timeScale: 1,
      direction: 1,
      reverser: 1,
      reversedAtM: null,
      elapsedS: 0,
      waitingForDepartureTrack: false,
      collidedAtS: null,
      doors: createDoorState(),
      stopArrival: createStopArrival(),
    },
    traction: createTractionState(),
    powerNotch: 0,
    departing: false,
    brakeCommand: 0,
    cameraMode: "follow",
    orbit: titleCapture
      ? { yaw: Math.PI, pitch: -0.4, focalLengthMm: 28 }
      : { yaw: 0, pitch: 0, focalLengthMm: DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow },
    followZoom: 1,
    followSwing: null,
    doorGlide: null,
    doorReturn: null,
    walk: null,
    mapOrbit: {
      yaw: 0,
      elevation: MAP_ORBIT_DEFAULT.elevation,
      distanceM: MAP_ORBIT_DEFAULT.distanceM,
      detached: false,
      aimBehind: true,
      focus: { x: 0, y: 0, z: 0 },
    },
    passenger: { X: 0, Z: -7.5, seat: null, eye: null },
    passengerStick: { forward: 0, turn: 0 },
    passengerKeys: { w: false, a: false, s: false, d: false },
    sightsNudge: createSightNudge(),
    fixedRise: 0,
    film: null,
    filmLook: createFilmLook(),
    reviewFocus: { x: 0, z: 0, heightM: REVIEW_DEFAULT_HEIGHT_M },
    fixedView: null,
    sightAidChoice: { ...DEFAULT_SIGHT_AID_CHOICE },
    inspecting: false,
    inspectionView: "right-30",
    scenarioId: DEFAULT_SCENARIO_ID,
    showDebugMetrics: false,
    debugRecording: false,
    debugFrameReset: 0,
    debugSamples: [],
    audioRig: null,
  };
}
