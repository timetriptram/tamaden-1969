"use client";

// 運転の操作。ツーハンドル（主幹制御器とブレーキ弁）・非常・一時停止・
// 行き先の転線・停留場へのワープ・時間倍率。値は描画ループと共有する controlsRef へ書き、
// 運転台の表示に要る分だけ state に持つ。運転そのもの（運動・折り返し）は simulationStep.ts。
import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { BRAKE_COMMAND_LADDER } from "./CabInstruments";
import { ROUTE_LENGTH, STOPS, TRAIN_START_OFFSET, gradeFor } from "./tamadenRoute";
import { RAIL_TOP_Y } from "./trackGeometry.ts";
import { vehicleTrackPoint } from "./routeFrame";
import type { RunDirection } from "./runDirection.ts";
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { createTractionState } from "./tractionModel.ts";
import type { SimSnapshot } from "./frameLoop.ts";
import { reverserBlock, type ReverserPosition } from "./reverser.ts";
import { coupleHandles } from "./handleCoupling.ts";
import type { RuntimeControls } from "./runtimeControls.ts";
import { canOpenDoors, doorPhase, shutDoorsAtOnce } from "./doorControl.ts";
import { createStopArrival } from "./stopArrival.ts";
import { doorHoldFor } from "./doorView.ts";

export function useDriving(controlsRef: RefObject<RuntimeControls>, { setSnapshot, closeStartGuide, closeAllGuides, startSound }: {
  setSnapshot: Dispatch<SetStateAction<SimSnapshot>>;
  /** 走り出したら、練習するかを聞くカードを閉じる（練習はそのまま続く）。 */
  closeStartGuide: () => void;
  /** 撮影の道具が場所を移すとき、練習も含めて閉じる。 */
  closeAllGuides: () => void;
  /** 走り出すときに音を入れる（人が消していれば、入れない）。 */
  startSound: () => void;
}) {
  const notchRef = useRef(0);
  /**
   * 非常ブレーキの入り切り。運転の状態と、把手を描く snapshot を一緒に替える
   * （snapshot は描画ループが90 msごとにも替えるが、操作の手応えを待たせない）。
   * 緩めたら、詰めすぎの非常停止の記録も消す。
   */
  const setEmergency = useCallback((on: boolean) => {
    const sim = controlsRef.current.sim;
    sim.emergency = on;
    if (!on) sim.collidedAtS = null;
    setSnapshot((current) => (current.emergency === on ? current : { ...current, emergency: on }));
  }, [controlsRef, setSnapshot]);
  const [powerNotch, setPowerNotchState] = useState(0);
  const [brakeCommand, setBrakeCommandState] = useState(0);
  const [, setNotchState] = useState(0);
  const [timeScale, setTimeScaleState] = useState(1);
  /**
   * 人が一時停止しているか。`sim.running` が偽になるのは、ほかに走り出す前（開いた直後・停留場へ移ったあと・
   * 行き先を替えたあと・終端の折り返しのあと）がある。そこで再開（▶）を出すと、押しても力行が入っていないので
   * 電車は動かない。画面は、人が止めたときだけ ▶ を出す（2026-12-25 作者）。
   */
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  useEffect(() => { pausedRef.current = paused; }, [paused]);

  const setNotch = useCallback((value: number) => {
    const next = Math.max(-5, Math.min(4, value));
    notchRef.current = next;
    setNotchState(next);
    setEmergency(next === -5);
    // 1本の値を2つのハンドルへ写す：正は力行、負は制動（B1〜B4＝常用の1/4〜最大、E＝非常）。
    const power = Math.max(0, next);
    const brake = next < 0 && next > -5 ? -next / 4 : next === -5 ? 1 : 0;
    controlsRef.current.powerNotch = power;
    controlsRef.current.brakeCommand = brake;
    setPowerNotchState(power);
    setBrakeCommandState(brake);
  }, [controlsRef, setEmergency]);
  /** 主幹制御器（0〜4）。ブレーキ弁は動かさない。 */
  const setPowerNotch = useCallback((value: number) => {
    const next = Math.max(0, Math.min(4, Math.round(value)));
    controlsRef.current.powerNotch = next;
    setPowerNotchState(next);
  }, [controlsRef]);
  /** ブレーキ弁（0＝運転〜1＝常用最大）。非常は別。 */
  const setBrakeCommand = useCallback((value: number) => {
    const next = Math.max(0, Math.min(1, value));
    controlsRef.current.brakeCommand = next;
    setBrakeCommandState(next);
    setEmergency(false);
  }, [controlsRef, setEmergency]);
  /** ブレーキ弁を非常位置へ。 */
  const applyEmergencyBrake = useCallback(() => {
    setEmergency(true);
    controlsRef.current.brakeCommand = 1;
    setBrakeCommandState(1);
  }, [controlsRef, setEmergency]);

  const setTimeScale = useCallback((value: number) => {
    const next = Math.max(1, Math.min(8, Math.round(value * 2) / 2));
    controlsRef.current.sim.timeScale = next;
    setTimeScaleState(next);
  }, [controlsRef]);

  /** 運転を最初の状態へ戻す（渋谷、停車、模擬時計0）。視点は呼ぶ側が戻す。 */
  const resetRun = useCallback(() => {
    controlsRef.current.sim.speed = 0;
    controlsRef.current.sim.distance = 0;
    controlsRef.current.sim.running = false;
    controlsRef.current.sim.emergency = false;
    controlsRef.current.sim.direction = 1;
    controlsRef.current.sim.reverser = 1;
    controlsRef.current.sim.reversedAtM = null;
    controlsRef.current.sim.elapsedS = 0;
    controlsRef.current.sim.waitingForDepartureTrack = false;
    controlsRef.current.sim.collidedAtS = null;
    controlsRef.current.sim.stopArrival = createStopArrival();
    shutDoorsAtOnce(controlsRef.current.sim.doors);
    controlsRef.current.traction = createTractionState();
    setNotch(0);
    setPaused(false);
    setSnapshot({ speed: 0, distance: 0, grade: 0, running: false, departing: false, direction: 1, reverser: 1, cabClear: true, cabGeometryClear: true, cabOpticalClear: true, emergency: false, doors: "closed", doorsOperable: canOpenDoors(0, TRAIN_START_OFFSET), stopNotice: null, waitingForDepartureTrack: false, reversedAtM: null });
  }, [controlsRef, setNotch, setSnapshot]);

  const warpToStop = useCallback((distance: number) => {
    // 停留場へは車体の中心を停留場の距離程（安全地帯の中心）に合わせて置く。
    // sim.distance は車体中心から TRAIN_START_OFFSET 渋谷寄り（simulationStep の centerOf）。
    // 島が向きごとに前後にずれる停留場（大橋）では、今の向きの島の中心へ置く。
    const stop = distance > 0 ? STOPS.find((candidate) => candidate.distance === distance) : undefined;
    controlsRef.current.sim.speed = 0;
    controlsRef.current.sim.distance = Math.max(0, Math.min(ROUTE_LENGTH, stop ? stopCentreFor(stop, controlsRef.current.sim.direction) - TRAIN_START_OFFSET : distance));
    controlsRef.current.sim.running = false;
    controlsRef.current.sim.emergency = false;
    controlsRef.current.sim.reversedAtM = null;
    controlsRef.current.sim.reverser = 1;
    controlsRef.current.sim.stopArrival = createStopArrival();
    shutDoorsAtOnce(controlsRef.current.sim.doors);
    setNotch(0);
    setPaused(false);
    setSnapshot((current) => ({
      ...current,
      reverser: 1,
      speed: 0,
      distance: controlsRef.current.sim.distance,
      doors: "closed",
      stopNotice: null,
      grade: gradeFor(distance),
      running: false,
    }));
  }, [controlsRef, setNotch, setSnapshot]);

  // 任意の距離程へ置く（証跡撮影用）。駅でない地点の見え方を確かめるのに使う。
  useEffect(() => {
    const hooks = window as Window & { __tamadenWarp?: (distanceM: number) => void; __tamadenRoutePoint?: (distanceM: number, lateralM?: number) => number[] };
    // 撮る画に、開いた直後の案内が残らないようにする。
    hooks.__tamadenWarp = (distanceM) => { closeAllGuides(); warpToStop(distanceM); };
    // 写真と同じ位置からの撮り直し用：距離程・横位置のレール面の座標（route 0より手前も延ばす）。
    hooks.__tamadenRoutePoint = (distanceM, lateralM = 0) => {
      const p = vehicleTrackPoint(distanceM, lateralM);
      return [p.x, p.y + RAIL_TOP_Y, p.z];
    };
    return () => { delete hooks.__tamadenWarp; delete hooks.__tamadenRoutePoint; };
  }, [closeAllGuides, warpToStop]);

  /**
   * 進行方向を選ぶ（(b)）。走行中でも選べ、その場で止めてから向きを変える
   * （2026-10-31 作者）。「渡り線で転線して、反対のcabへ移った」と読む。
   */
  const changeDirection = useCallback((direction: RunDirection) => {
    const sim = controlsRef.current.sim;
    if (sim.direction === direction) return;
    // 走行中でも切り替えられる（2026-10-31 作者）。停留場へ移るのと同じく、その場で止めてから向きを変える。
    sim.direction = direction;
    sim.reverser = 1;
    sim.speed = 0;
    sim.running = false;
    sim.emergency = false;
    sim.reversedAtM = null;
    sim.stopArrival = createStopArrival();
    // 反対の運転台へ移るので、開いていた戸はその場で閉めた姿へ戻す。
    shutDoorsAtOnce(sim.doors);
    setNotch(0);
    setPaused(false);
    setSnapshot((current) => ({
      ...current,
      speed: 0,
      running: false,
      direction,
      reverser: 1,
      doors: "closed",
      stopNotice: null,
    }));
  }, [controlsRef, setNotch, setSnapshot]);

  const toggleRunning = useCallback(() => {
    const next = !controlsRef.current.sim.running;
    if (next) {
      startSound();
      closeStartGuide();
    }
    controlsRef.current.sim.running = next;
    setPaused(!next);
    setSnapshot((current) => ({ ...current, running: next }));
  }, [controlsRef, closeStartGuide, setSnapshot, startSound]);

  /** 一時停止中に把手（主幹制御器・ブレーキ弁）を動かしたら、再開を押さなくても続きから動く（2026-12-25 作者）。 */
  const resumeOnHandle = useCallback(() => {
    if (pausedRef.current && !controlsRef.current.sim.running) toggleRunning();
  }, [controlsRef, toggleRunning]);

  // 出発ボタンは置かない。力行へ入れれば走り出し、止めたいときだけ一時停止
  // （右上・Esc・P）を使う。止まっていても制動は効かせるだけで走らせない。
  // ツーハンドルの操作。片方を入れたら、もう片方は戻る（coupleHandles）。
  const operatePower = useCallback((power: number) => {
    const { powerNotch: now, brakeCommand: command, sim } = controlsRef.current;
    const brake = sim.emergency ? 1 : command;
    const next = coupleHandles("power", power, { power: now, brake });
    setPowerNotch(next.power);
    // 非常も、ブレーキ弁を切へ戻すと解ける。
    if (next.brake !== brake) setBrakeCommand(next.brake);
    resumeOnHandle();
    if (next.power > 0 && !controlsRef.current.sim.running) toggleRunning();
  }, [controlsRef, resumeOnHandle, setBrakeCommand, setPowerNotch, toggleRunning]);
  const operateBrake = useCallback((command: number) => {
    setBrakeCommand(command);
    setPowerNotch(coupleHandles("brake", command, { power: controlsRef.current.powerNotch, brake: controlsRef.current.brakeCommand }).power);
    resumeOnHandle();
  }, [controlsRef, resumeOnHandle, setBrakeCommand, setPowerNotch]);
  /** 運動の側がひとりでに非常を掛けたとき（前の電車に追いついた）・終点に着いて待つとき・折り返したとき（simulationStep.ts）も、マスコンは断へ戻す。 */
  const cutPower = useCallback(() => setPowerNotch(0), [setPowerNotch]);
  const operateEmergency = useCallback(() => {
    applyEmergencyBrake();
    setPowerNotch(0);
    resumeOnHandle();
  }, [applyEmergencyBrake, resumeOnHandle, setPowerNotch]);
  // キー（↑↓）と下のボタンの1段操作。↑はまずブレーキを緩め、緩みきってから
  // 力行を上げる。↓は力行を下げきってから、電制1→2→3、その先は空気を1段ずつ。
  const stepHandles = useCallback((direction: 1 | -1) => {
    const brake = controlsRef.current.sim.emergency ? 1 : controlsRef.current.brakeCommand;
    if (direction > 0) {
      if (brake > 0.005) operateBrake([...BRAKE_COMMAND_LADDER].reverse().find((c) => c < brake - 0.005) ?? 0);
      else operatePower(controlsRef.current.powerNotch + 1);
    } else if (controlsRef.current.powerNotch > 0) operatePower(controlsRef.current.powerNotch - 1);
    else operateBrake(BRAKE_COMMAND_LADDER.find((c) => c > brake + 0.005) ?? 1);
  }, [controlsRef, operateBrake, operatePower]);

  /** 前後のレバー（reverser.ts）。動かせなければ、何もせずに理由を返す。 */
  const operateReverser = useCallback((to: ReverserPosition) => {
    const { sim, brakeCommand: command } = controlsRef.current;
    const block = reverserBlock(to, { speedKmh: sim.speed, brakeCommand: command, emergency: sim.emergency, distanceM: sim.distance, direction: sim.direction });
    if (block) return block;
    sim.reverser = to;
    setPowerNotch(0);
    setSnapshot((current) => ({ ...current, reverser: to }));
    return null;
  }, [controlsRef, setPowerNotch, setSnapshot]);

  /** 動画の流し直し（filmTape.ts）：把手を記録の始めの位置へ。非常は運転の状態が持つ。 */
  const restoreHandles = useCallback((power: number, brake: number) => {
    controlsRef.current.powerNotch = power;
    controlsRef.current.brakeCommand = brake;
    setPowerNotchState(power);
    setBrakeCommandState(brake);
  }, [controlsRef]);

  /**
   * 側扉のボタン（2026-11-14 作者）。開いている・開く途中なら閉める。閉めてあれば、停留場の窓
   * （±18 m）の中で止まっているときだけ開ける。閉まり切るまで力行は効かない（simulationStep.ts）。
   */
  const toggleDoors = useCallback(() => {
    const sim = controlsRef.current.sim;
    if (sim.doors.command === "open") sim.doors.command = "closed";
    else if (canOpenDoors(sim.speed, Math.min(ROUTE_LENGTH, sim.distance + TRAIN_START_OFFSET))) {
      // 運転席からは、画が外へ替わったと分かってから開ける（doorView.ts）。
      sim.doors.holdS = doorHoldFor(sim.doors, controlsRef.current.cameraMode, sim.timeScale);
      sim.doors.command = "open";
    } else return;
    setSnapshot((current) => ({ ...current, doors: doorPhase(sim.doors), doorsOperable: true }));
  }, [controlsRef, setSnapshot]);

  return {
    toggleDoors,
    powerNotch, brakeCommand, timeScale, paused, restoreHandles,
    setTimeScale, resetRun, warpToStop, changeDirection, toggleRunning,
    operatePower, operateBrake, operateEmergency, operateReverser, cutPower, stepHandles,
  };
}
