"use client";

// 視点の操作。視点の切り替え（運転席・客席・追尾・俯瞰・レビュー）、焦点距離、客席で座る・歩く、
// 俯瞰のパン、車体の点検の視点。値は描画ループと共有する controlsRef へ書き、
// 画面の表示に要る分だけ state に持つ。カメラを据えるのは描画ループ（cameraRig.ts）、
// 指の入力は pointerInput.ts。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import {
  CAB_DEFAULT_PITCH,
  DEFAULT_CAMERA_FOCAL_LENGTH_MM,
  MAP_ORBIT_DEFAULT,
  REVIEW_DEFAULT_HEIGHT_M,
  cameraFocalLengthBySteps,
  clampCameraFocalLength,
  type CameraMode,
} from "./cameraControls";
import { SPINE_LENGTH, TRAIN_START_OFFSET, elevationFor, routeX, routeZ } from "./tamadenRoute";
import { defaultPassengerSeat, nearestSeat } from "./passengerView.ts";
import type { PassengerStickInput } from "./PassengerStick";
import type { InspectionView, RuntimeControls } from "./runtimeControls.ts";
import type { Viewpoint } from "./viewpoint.ts";
import { FOLLOW_FLIP_SECONDS, swingDelta } from "./cameraSwing.ts";
import { doorPlaceAt, doorViewFor, doorViewMove } from "./doorView.ts";
import type { DoorPhase } from "./doorControl.ts";

/**
 * 追尾の向き（2026-11-11 作者）。後ろは電車の右後ろから進む先（渋谷では坂の上）を見る既定、
 * 前は前の右から前の端の顔を見る。どちらも周回の yaw で、見回せばそこから回る。
 */
export type FollowPreset = "rear" | "front";
export const FOLLOW_PRESET_YAW: Readonly<Record<FollowPreset, number>> = { rear: 0, front: Math.PI };

export function useCameraControls(controlsRef: RefObject<RuntimeControls>) {
  const [cameraMode, setCameraModeState] = useState<CameraMode>("follow");
  const [mapDetached, setMapDetached] = useState(false);
  const [followPreset, setFollowPresetState] = useState<FollowPreset>("rear");
  const followPresetRef = useRef<FollowPreset>("rear");
  const [passengerSeated, setPassengerSeated] = useState(true);
  const [passengerSeatNearby, setPassengerSeatNearby] = useState(false);
  const [focalLengthMm, setFocalLengthMm] = useState(DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow);
  // 焦点距離は常には出さない。ピンチ・ホイール・キー・レンズの±で変えたときだけ、
  // 画面の上に1.2秒ほど出す（2026-10-25、上の段を1段にするUI整理）。
  const [focalHintVisible, setFocalHintVisible] = useState(false);
  const focalHintTimerRef = useRef<number | null>(null);
  const [inspectionMode, setInspectionMode] = useState(false);
  const [inspectionView, setInspectionView] = useState<InspectionView>("right-30");

  /** 扉を見せるために外へ出ているか（doorView.ts）。戻る先は controls.doorReturn。 */
  const [doorOutside, setDoorOutside] = useState(false);
  const setDoorReturn = useCallback((orbit: RuntimeControls["doorReturn"]) => {
    controlsRef.current.doorReturn = orbit;
    setDoorOutside(orbit !== null);
  }, [controlsRef]);
  /** 乗る人が自分で視点を選んだ。扉が閉まっても、運転席へは戻さない。 */
  const keepChosenView = useCallback(() => setDoorReturn(null), [setDoorReturn]);

  /** 視点に入ったときの俯仰とレンズ。運転席だけ少し下を向く（CAB_DEFAULT_PITCH）。 */
  const defaultViewFor = useCallback((mode: CameraMode) => ({
    pitch: mode === "cab" ? CAB_DEFAULT_PITCH : 0,
    focalLengthMm: DEFAULT_CAMERA_FOCAL_LENGTH_MM[mode],
  }), []);

  const changeCamera = useCallback((mode: CameraMode) => {
    // 客席と定点はスティックを分け合う。視点を替えたら倒したままの値を残さない。
    Object.assign(controlsRef.current.passengerStick, { forward: 0, turn: 0 });
    controlsRef.current.fixedRise = 0;
    controlsRef.current.followSwing = null;
    controlsRef.current.doorGlide = null;
    if (mode === "review") {
      // 電車の真上から始める。いきなり回廊の端に放り出されると、どこを見て
      // いるのか分からなくなる。
      controlsRef.current.reviewFocus = {
        x: routeX(controlsRef.current.sim.distance),
        z: routeZ(controlsRef.current.sim.distance),
        heightM: REVIEW_DEFAULT_HEIGHT_M,
      };
    }
    if (mode === "map") {
      Object.assign(controlsRef.current.mapOrbit, {
        elevation: MAP_ORBIT_DEFAULT.elevation,
        distanceM: MAP_ORBIT_DEFAULT.distanceM,
        detached: false,
        aimBehind: true,
      });
      setMapDetached(false);
    }
    if (mode === "follow") controlsRef.current.followZoom = 1;
    if (mode === "fixed") {
      // 定点は、いま見ている構図のまま止める（位置と向きは次の frame に cameraRig.ts が
      // 描いているカメラから取る）。レンズも引き継ぐ。
      controlsRef.current.fixedView = null;
      controlsRef.current.cameraMode = mode;
      setCameraModeState(mode);
      return;
    }
    controlsRef.current.cameraMode = mode;
    const { pitch: nextPitch, focalLengthMm: nextFocalLengthMm } = defaultViewFor(mode);
    controlsRef.current.orbit = { yaw: mode === "follow" ? FOLLOW_PRESET_YAW[followPresetRef.current] : 0, pitch: nextPitch, focalLengthMm: nextFocalLengthMm };
    if (mode === "passenger") {
      // 進行方向の先頭の車体、乗客側の長い座席に座って入る。
      const { seat, yaw } = defaultPassengerSeat(controlsRef.current.sim.direction);
      Object.assign(controlsRef.current.passenger, { X: seat.aisle.X, Z: seat.aisle.Z, seat, eye: null });
      controlsRef.current.orbit.yaw = yaw;
      controlsRef.current.orbit.pitch = -0.06;
      setPassengerSeated(true);
    }
    setCameraModeState(mode);
    setFocalLengthMm(nextFocalLengthMm);
  }, [controlsRef, defaultViewFor]);

  const doorsBeforeRef = useRef<DoorPhase>("closed");
  /** 扉の動きに合わせて、外へ出る・運転席へ戻る。 */
  const followDoors = useCallback((doors: DoorPhase) => {
    const controls = controlsRef.current;
    // ガイドで歩いて乗る扉（guideWalk.ts）は、外から見せない。
    const move = controls.walk ? null : doorViewMove({ before: doorsBeforeRef.current, doors, mode: controls.cameraMode, outside: controls.doorReturn !== null });
    doorsBeforeRef.current = doors;
    if (move === "outside") {
      setDoorReturn({ ...controls.orbit });
      changeCamera("follow");
      const place = doorPlaceAt(controls.sim.distance + TRAIN_START_OFFSET, controls.sim.direction);
      const { zoom, ...orbit } = doorViewFor(window.innerWidth, window.innerHeight, place);
      Object.assign(controls.orbit, orbit);
      setFocalLengthMm(orbit.focalLengthMm);
      controls.followZoom = zoom;
      controls.doorGlide = place;
    } else if (move === "back" && controls.doorReturn) {
      const orbit = controls.doorReturn;
      setDoorReturn(null);
      changeCamera("cab");
      controls.orbit = orbit;
      controls.doorGlide = "back";
      setFocalLengthMm(orbit.focalLengthMm);
    } else if (move === "forget") {
      setDoorReturn(null);
    }
  }, [changeCamera, controlsRef, setDoorReturn]);
  /** 追尾のカメラを、その構図へゆっくり回り込ませる（cameraRig.ts が動かす）。なぞると、そこで止まる。`held` なら、着くまで触っても止まらない。 */
  const swingFollow = useCallback((to: { yaw: number; pitch: number; zoom: number }, seconds: number, held = false) => {
    const controls = controlsRef.current;
    const from = { yaw: controls.orbit.yaw, pitch: controls.orbit.pitch, zoom: controls.followZoom };
    controls.followSwing = { from, to, seconds, elapsedS: 0, wrote: { ...from }, held };
  }, [controlsRef]);
  /** 追尾の向きを替える。見回した分は捨て、その向きの既定へ回り込んで据え直す。レンズはそのまま。 */
  const changeFollowPreset = useCallback((preset: FollowPreset) => {
    followPresetRef.current = preset;
    setFollowPresetState(preset);
    const controls = controlsRef.current;
    if (controls.cameraMode !== "follow") return;
    keepChosenView();
    // 急に跳ばさず、電車の右側を回り込んで向きを替える（cameraSwing.ts、2026-11-11 作者）。
    const { yaw } = controls.orbit;
    swingFollow({ yaw: yaw + swingDelta(yaw, FOLLOW_PRESET_YAW[preset]), pitch: 0, zoom: 1 }, FOLLOW_FLIP_SECONDS);
  }, [controlsRef, keepChosenView, swingFollow]);

  /** 定点を、その視点（viewpoint.ts）へ据える。年代の切り替えは呼ぶ側でする。 */
  const applyViewpoint = useCallback((view: Viewpoint) => {
    const focal = clampCameraFocalLength("fixed", view.focalLengthMm);
    controlsRef.current.fixedView = { ...view, focalLengthMm: focal };
    controlsRef.current.orbit = { ...controlsRef.current.orbit, focalLengthMm: focal };
    controlsRef.current.doorGlide = null;
    controlsRef.current.cameraMode = "fixed";
    setCameraModeState("fixed");
    setFocalLengthMm(focal);
  }, [controlsRef]);

  /** 客席の座る・立つ。座るのは近くの席で、向かいの窓を向く。 */
  const setPassengerStick = useCallback((input: PassengerStickInput) => {
    Object.assign(controlsRef.current.passengerStick, input);
  }, [controlsRef]);
  /** 定点の高さのボタン。押しているあいだ上がる（1）・下がる（−1）、離して 0。 */
  const setFixedRise = useCallback((rise: number) => {
    controlsRef.current.fixedRise = rise;
  }, [controlsRef]);
  const togglePassengerSeat = useCallback(() => {
    const passenger = controlsRef.current.passenger;
    if (passenger.seat) {
      passenger.X = passenger.seat.aisle.X;
      passenger.Z = passenger.seat.aisle.Z;
      passenger.seat = null;
      setPassengerSeated(false);
      return;
    }
    const seat = nearestSeat(passenger.X, passenger.Z);
    if (!seat) return;
    Object.assign(passenger, { X: seat.aisle.X, Z: seat.aisle.Z, seat });
    controlsRef.current.orbit.yaw = seat.facingYaw;
    controlsRef.current.orbit.pitch = -0.06;
    setPassengerSeated(true);
  }, [controlsRef]);

  /** 俯瞰で、パンして離した注視点を電車へ戻す。 */
  const returnMapToTrain = useCallback(() => {
    controlsRef.current.mapOrbit.detached = false;
    setMapDetached(false);
  }, [controlsRef]);

  const applyCameraFocalLength = useCallback((valueMm: number) => {
    const next = clampCameraFocalLength(controlsRef.current.cameraMode, valueMm);
    controlsRef.current.orbit.focalLengthMm = next;
    setFocalLengthMm(next);
    setFocalHintVisible(true);
    if (focalHintTimerRef.current !== null) window.clearTimeout(focalHintTimerRef.current);
    focalHintTimerRef.current = window.setTimeout(() => setFocalHintVisible(false), 1200);
  }, [controlsRef]);

  const stepCameraFocalLength = useCallback((steps: number) => {
    applyCameraFocalLength(cameraFocalLengthBySteps(
      controlsRef.current.cameraMode,
      controlsRef.current.orbit.focalLengthMm,
      steps,
    ));
  }, [applyCameraFocalLength, controlsRef]);

  const changeInspectionView = useCallback((value: InspectionView) => {
    controlsRef.current.inspectionView = value;
    setInspectionView(value);
  }, [controlsRef]);

  const toggleInspectionMode = useCallback(() => {
    const next = !controlsRef.current.inspecting;
    keepChosenView();
    controlsRef.current.inspecting = next;
    controlsRef.current.orbit = { yaw: 0, pitch: 0, focalLengthMm: DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow };
    setFocalLengthMm(DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow);
    if (next) {
      controlsRef.current.cameraMode = "follow";
      setCameraModeState("follow");
      controlsRef.current.inspectionView = "right-30";
      setInspectionView("right-30");
    }
    setInspectionMode(next);
  }, [controlsRef, keepChosenView]);

  /**
   * 今の視点の向きとレンズを正面に戻す（視点の一覧で、今の視点をもう一度押したとき。2026-11-12 作者）。
   * 場所は戻さない：客席は立っている所・座っている席のまま、定点は据えた位置のまま、俯瞰は注視点のまま。
   */
  const resetView = useCallback(() => {
    const controls = controlsRef.current;
    const mode = controls.cameraMode;
    const { pitch, focalLengthMm } = defaultViewFor(mode);
    const yaw = mode === "follow"
      ? FOLLOW_PRESET_YAW[followPresetRef.current]
      : mode === "passenger"
        ? (controls.passenger.seat?.facingYaw ?? controls.orbit.yaw)
        : 0;
    controls.orbit = { yaw, pitch: mode === "passenger" && controls.passenger.seat ? -0.06 : pitch, focalLengthMm };
    if (mode === "follow") controls.followZoom = 1;
    if (mode === "map") Object.assign(controls.mapOrbit, { elevation: MAP_ORBIT_DEFAULT.elevation, distanceM: MAP_ORBIT_DEFAULT.distanceM });
    if (mode === "fixed" && controls.fixedView) controls.fixedView = { ...controls.fixedView, pitchDeg: 0, rollDeg: 0, focalLengthMm };
    // 見どころは、手で外した先から今の構図へ回り込んで戻す（sightsView.ts）。
    if (mode === "sights") controls.sightsNudge.recentre = true;
    setFocalLengthMm(focalLengthMm);
  }, [controlsRef, defaultViewFor]);

  // 俯瞰の注視点を任意の距離程へ置く（証跡撮影用）。電車は動かさないので、電車が
  // 走らない区間（F03-3の延伸区間など）の街もこれで見られる。
  useEffect(() => {
    const hooks = window as Window & { __tamadenMapFocus?: (distanceM: number, viewDistanceM?: number) => void };
    hooks.__tamadenMapFocus = (distanceM, viewDistanceM) => {
      const mapOrbit = controlsRef.current.mapOrbit;
      const d = Math.max(0, Math.min(SPINE_LENGTH, distanceM));
      mapOrbit.detached = true;
      mapOrbit.focus = { x: routeX(d), y: elevationFor(d), z: routeZ(d) };
      if (viewDistanceM !== undefined) mapOrbit.distanceM = viewDistanceM;
      setMapDetached(true);
    };
    return () => { delete hooks.__tamadenMapFocus; };
  }, [controlsRef]);

  // 客席と定点の W・A・S・D（前・左回り・後・右回り）、客席の E（座る・立つ）。↑↓はノッチのまま。
  useEffect(() => {
    const keys = controlsRef.current.passengerKeys;
    const onKey = (event: KeyboardEvent) => {
      const mode = controlsRef.current.cameraMode;
      if ((mode !== "passenger" && mode !== "fixed") || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement) return;
      const key = event.key.toLowerCase();
      const down = event.type === "keydown";
      // 「乗り方」「出典と謝辞」の窓の後ろで歩かせない。離した方は通し、押したまま開いても止まるようにする。
      if (down && document.querySelector("[aria-modal=true]")) return;
      if (key === "w" || key === "a" || key === "s" || key === "d") {
        event.preventDefault();
        keys[key] = down;
      } else if (key === "e" && down && !event.repeat && mode === "passenger") {
        event.preventDefault();
        togglePassengerSeat();
      }
    };
    const releaseAll = () => Object.assign(keys, { w: false, a: false, s: false, d: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", releaseAll);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", releaseAll);
    };
  }, [controlsRef, togglePassengerSeat]);

  return {
    cameraMode, mapDetached, setMapDetached, passengerSeated, setPassengerSeated, passengerSeatNearby, setPassengerSeatNearby,
    focalLengthMm, focalHintVisible, inspectionMode, inspectionView,
    followPreset, changeFollowPreset, swingFollow, defaultViewFor, changeCamera, followDoors, keepChosenView, doorOutside, applyViewpoint, setPassengerStick, setFixedRise, togglePassengerSeat, returnMapToTrain,
    applyCameraFocalLength, stepCameraFocalLength, changeInspectionView, toggleInspectionMode, resetView,
  };
}
