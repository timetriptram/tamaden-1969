// 運転の時間刻み：固定step（0.02 s）で進め、描画はstepの間を補間する。
//
// なぜ別モジュールにしたか：以前は描画の1 frameぶんの経過をそのまま積分して
// いた。そのため次の3つが frame rate に左右されていた。
//
//  1. 1 frame の実時間を 0.05 s で頭打ちにしていたので、20 FPS を切ると模擬時間
//     そのものが遅れた（10 FPS なら時計が半分の速さで進む）。
//  2. 0.02 s に刻んでいたのは自列車の運動だけで、対向列車の運転整理・詰めすぎの
//     判定・終端の折り返しは 1 frame に1回だった。×8 では1回に 0.4 s ぶん動く。
//  3. 最後の刻みが端数になるので、同じ操作でも frame rate によって結果が変わり、
//     replayの前提が立たなかった。
//
// ここでは運転にかかわる状態の更新を全部1つの step に入れ、frame はその step を
// 何回回すかを決めるだけにする。three.js には依存しない。
import { createCurveRoll, stepCurveRoll, type CurveRoll } from "./bodyRollSpring.ts";
import type { PivotKnock } from "./pivotSlack.ts";
import { settledBody, sprungPose, stepSprungBody, type SprungBody, type SprungPose } from "./sprungBody.ts";
import { ROUTE_LENGTH, TRAIN_START_OFFSET, gradeFor } from "./tamadenRoute.ts";
import { RUN_END_M, atFrontEnd, oppositeDirection, shouldReverseAtTerminus, type RunDirection } from "./runDirection.ts";
import { atRearEnd, travelSign, type ReverserPosition } from "./reverser.ts";
import { stepTraction, type TractionState } from "./tractionModel.ts";
import { doorsClosed, stepDoors, stepsUsedAt, type DoorState } from "./doorControl.ts";
import { createStopArrival, stepStopArrival, type StopArrival } from "./stopArrival.ts";
import {
  createOtherTrainDispatcher,
  followingLimitFor,
  trackClearFor,
  type OtherTrainDispatchState,
} from "./trainService.ts";

/** 1 step の模擬時間。運動モデルの検査（traction-model.test.mjs）と同じ刻み。 */
export const SIM_STEP_S = 0.02;
/**
 * 1 frame で受け取る実時間の上限。タブが背面に回って戻ったときなどに、
 * 何秒ぶんもまとめて進めないため。これを超える frame だけは模擬時間が遅れる。
 */
export const MAX_FRAME_REAL_S = 0.25;
/** 1 frame で回す step 数の上限（×8 で 0.25 s のとき 100）。 */
export const MAX_STEPS_PER_FRAME = 200;
/** 補間をやめて瞬間移動として扱う、1 step での移動量（40 km/h で 0.22 m）。 */
const TELEPORT_M = 5;
/** 端数の比較で、0.02 の倍数がわずかに足りずに1 step 落とすのを防ぐ。 */
const STEP_EPSILON_S = 1e-9;

export interface SimulationState {
  speed: number;
  distance: number;
  running: boolean;
  emergency: boolean;
  timeScale: number;
  direction: RunDirection;
  /** 前後のレバー（reverser.ts）。-1 のあいだは、同じ線路を後ろへ動く。 */
  reverser: ReverserPosition;
  /** 終端で自動的に折り返した距離程。同じ終端で二度反転しないための記録。 */
  reversedAtM: number | null;
  /**
   * 模擬時計（秒）。時間倍率を掛けた後の経過。リセットで0へ戻る。対向列車の
   * 運転は、自列車が走っていない（`running` が偽：一時停止中、ワープ・転線・
   * 折り返しのあと走り出す前）あいだは止まる（2026-11-07 作者）。
   */
  elapsedS: number;
  /** 終端で、出発線が空くのを待っている。 */
  waitingForDepartureTrack: boolean;
  /** 前の電車に速いまま詰めて非常停止した模擬時刻。 */
  collidedAtS: number | null;
  /** 側扉（doorControl.ts）。閉まり切るまで力行は効かない。 */
  doors: DoorState;
  /**
   * 停留場に着いたときの知らせと、終点での待ち（stopArrival.ts）。無かったころの撮影の記録（filmTape.ts）には無い。
   * そのときは知らせを出さず、終点では止まった step で折り返す（記録したときと同じ走りにする）。
   */
  stopArrival?: StopArrival;
}

export interface SimulationControls {
  /** 主幹制御器。0＝切、1〜4。 */
  notch: number;
  /** ブレーキ弁。0＝運転、1＝常用最大。 */
  brakeCommand: number;
}

/** 描画が使う、step の間を補間した位置。 */
export interface SimulationView {
  /** 自列車の距離程（`sim.distance` と同じ意味）。 */
  distanceM: number;
  /** 自列車の車体の、曲線の遠心力による傾き（rad、bodyRollSpring.ts）。 */
  curveRollRad: number;
  /** 自列車の車体が、ばねの上で上下・前後・左右に揺れている量（sprungBody.ts）。 */
  body: SprungPose;
  /** この frame の間に、心皿まわりのすき間が詰まって当たった所。`atS` は frame の始めの step からの模擬時間（s）。 */
  knocks: PivotKnock[];
  /** 対向列車の全編成（画面外の編成も含む）。まだ1 stepも回っていなければ null。 */
  otherTrains: OtherTrainDispatchState[] | null;
}

const centerOf = (sim: SimulationState) => Math.min(ROUTE_LENGTH, sim.distance + TRAIN_START_OFFSET);

const lerpWithin = (from: number, to: number, alpha: number) => (
  Math.abs(to - from) > TELEPORT_M ? to : from + (to - from) * alpha
);

export function createSimulationStepper() {
  const dispatcher = createOtherTrainDispatcher();
  let accumulatorS = 0;
  let lastElapsedS = 0;
  let otherTrains: OtherTrainDispatchState[] | null = null;
  let previousOtherTrains: OtherTrainDispatchState[] | null = null;
  /** 直前の step の前と後の距離程。frameの外で書き換えられたかの判定にも使う。 */
  let previousDistanceM: number | null = null;
  let steppedDistanceM: number | null = null;
  let steppedDirection: RunDirection | null = null;
  let curveRoll = createCurveRoll();
  let previousCurveRollRad = 0;
  /** ばねの上の車体。null なら、次に据えるときに線路の上へ落ち着かせる。 */
  let body: SprungBody | null = null;
  let previousBody: SprungPose | null = null;
  let knocks: PivotKnock[] = [];
  let stepsThisFrame = 0;
  const settleCurveRoll = () => {
    curveRoll = createCurveRoll();
    previousCurveRollRad = 0;
    body = null;
    previousBody = null;
  };

  const reverseAtTerminus = (sim: SimulationState) => {
    // 出発線に対向列車がまだ居る、またはそこへ向かって走ってくるなら到着線で待つ。
    if (otherTrains && !trackClearFor({ centerM: centerOf(sim), direction: oppositeDirection(sim.direction) }, otherTrains)) {
      sim.waitingForDepartureTrack = true;
      return;
    }
    sim.waitingForDepartureTrack = false;
    sim.running = false;
    sim.reversedAtM = sim.distance;
    sim.direction = oppositeDirection(sim.direction);
    // 反対の運転台のレバーは、前にある。
    sim.reverser = 1;
    if (sim.stopArrival) sim.stopArrival = createStopArrival();
  };

  /** 運転を `SIM_STEP_S` だけ進める。運転にかかわる状態の更新はすべてここを通る。 */
  const step = (sim: SimulationState, traction: TractionState, controls: SimulationControls) => {
    sim.elapsedS += SIM_STEP_S;
    // 戸は一時停止中も動かす（ワープした先で止まったまま開け閉めする）。
    stepDoors(sim.doors, SIM_STEP_S, stepsUsedAt(centerOf(sim)));
    // 積分の**前**にも見るのは、終端へワープした電車に力行を入れた場合の保険。
    // 判定を積分の後だけに置くと、1 stepで 0.2 km/h を超えてしまい二度と成立せず、
    // 車止めを押し続けるだけになる。
    // 走って着いて待っている（stopArrival.ts）あいだと、戸が閉まり切るまでは、ここでは折り返さない。
    sim.waitingForDepartureTrack = false;
    const outerEndM = sim.stopArrival ? RUN_END_M : ROUTE_LENGTH;
    const mayReverseNow = !sim.stopArrival || (!sim.stopArrival.notice?.terminus && doorsClosed(sim.doors));
    if (sim.running && mayReverseNow && shouldReverseAtTerminus(sim.distance, sim.speed, sim.direction, outerEndM)) reverseAtTerminus(sim);
    const travel = travelSign(sim);
    /** 前へ進んで、線路の端に着いているか。昔の撮影の記録では見ない。 */
    const atBuffer = () => sim.stopArrival !== undefined && travel === sim.direction && atFrontEnd(sim.distance, sim.direction);
    if (sim.running) {
      // 外から速度を0にされた場合（追突の代わりの停止・ワープ）に合わせる。
      traction.speedKmh = sim.speed;
      stepTraction(traction, {
        // 戸閉め連動：戸が閉まり切るまで、主幹制御器を入れても力行しない。終点の端では、車止めを押さない。
        notch: doorsClosed(sim.doors) && !atBuffer() ? controls.notch : 0,
        brakeCommand: controls.brakeCommand,
        emergency: sim.emergency,
        gradePercent: gradeFor(sim.distance),
        direction: travel,
      }, SIM_STEP_S);
      // 速度は常に正で、向きは距離程の積み方が持つ。
      sim.speed = traction.speedKmh;
      sim.distance = Math.max(0, Math.min(outerEndM, sim.distance + travel * (sim.speed / 3.6) * SIM_STEP_S));
      // 線路の端に着いたら、そこで止まる。
      if ((sim.reverser === -1 && atRearEnd(sim.distance, sim.direction)) || atBuffer()) sim.speed = 0;
      // 到着。停車の判定は 0.2 km/h。
      if (!sim.stopArrival && shouldReverseAtTerminus(sim.distance, sim.speed, sim.direction, outerEndM)) reverseAtTerminus(sim);
    }
    if (sim.stopArrival && stepStopArrival(sim.stopArrival, {
      centreM: centerOf(sim), direction: sim.direction, speedKmh: sim.speed, running: sim.running, doorsShut: doorsClosed(sim.doors), viewerS: SIM_STEP_S / sim.timeScale,
    })) reverseAtTerminus(sim);

    // 対向列車を進め、同じ線路の前に居れば一番近い電車に詰めすぎない。ここで
    // 止めるのは追突の代わりで、速いまま当たれば非常ブレーキを掛ける（ブレーキ弁を
    // 動かして緩めるまで残り、運転台の把手も非常の位置に描く）。
    // 自列車が走っていないあいだは、対向列車の時計も止める（2026-11-07 作者）。
    otherTrains = dispatcher.advance(sim.running ? SIM_STEP_S : 0, { centerM: centerOf(sim), direction: sim.direction });
    const leadLimit = followingLimitFor({ centerM: centerOf(sim), direction: sim.direction }, otherTrains, travel);
    if (leadLimit && (centerOf(sim) - leadLimit.limitCenterM) * travel > 0) {
      sim.distance = Math.max(0, Math.min(ROUTE_LENGTH, leadLimit.limitCenterM - TRAIN_START_OFFSET));
      if (sim.speed > 5) {
        sim.emergency = true;
        sim.collidedAtS = sim.elapsedS;
      }
      sim.speed = 0;
    }
    // 曲線の傾きは、この step で動いたあとの位置と速さから。一時停止のあいだは、傾いたまま止める。
    if (sim.running) {
      stepCurveRoll(curveRoll, centerOf(sim), sim.speed / 3.6, SIM_STEP_S);
      body ??= settledBody(centerOf(sim), sim.direction);
      // 止まった step の加速度は、止まる直前のブレーキの分が残っているので、速さが無ければ 0 と見る。
      const frameS = stepsThisFrame * SIM_STEP_S;
      stepSprungBody(body, centerOf(sim), sim.direction, sim.speed > 0 ? traction.accelerationMs2 * travel : 0, SIM_STEP_S)
        .forEach((knock) => knocks.push({ ...knock, atS: frameS + knock.atS }));
    }
  };

  /**
   * 1 frame ぶん。実時間に倍率を掛けた模擬時間を貯め、`SIM_STEP_S` ごとに
   * `step` を回す。戻り値は回した step 数と、補間した描画用の位置。
   */
  const advanceFrame = (
    sim: SimulationState,
    traction: TractionState,
    controls: SimulationControls,
    realDeltaS: number,
  ) => {
    // リセットで模擬時計が戻ったら、運転整理と貯めた時間も一緒に戻す。
    if (sim.elapsedS < lastElapsedS) {
      dispatcher.reset();
      otherTrains = null;
      previousOtherTrains = null;
      accumulatorS = 0;
      steppedDistanceM = null;
      steppedDirection = null;
      settleCurveRoll();
    } else if (steppedDistanceM !== null && (sim.distance !== steppedDistanceM || sim.direction !== steppedDirection)) {
      // ワープ・転線で自列車が step の外から動いた。走っていた編成は区間の途中で
      // 止まれないので、そのままだと移った先で後ろから自列車をすり抜ける。時刻表
      // ごとずらして、同じ向きの前後の編成のちょうど真ん中に入れる。
      otherTrains = dispatcher.rephaseAround({ centerM: centerOf(sim), direction: sim.direction });
      previousOtherTrains = otherTrains;
      // 移った先は、揺れの無い所から始める。
      settleCurveRoll();
    }
    // ワープ・リセット・追突の代わりの停止など、step の外で距離程が書き換え
    // られていたら、補間の始点もそこへ揃える（前の位置から滑らせない）。
    if (steppedDistanceM === null || sim.distance !== steppedDistanceM) {
      previousDistanceM = sim.distance;
      steppedDistanceM = sim.distance;
    }

    accumulatorS += Math.max(0, Math.min(realDeltaS, MAX_FRAME_REAL_S)) * sim.timeScale;
    let steps = 0;
    knocks = [];
    while (accumulatorS + STEP_EPSILON_S >= SIM_STEP_S && steps < MAX_STEPS_PER_FRAME) {
      previousDistanceM = sim.distance;
      previousOtherTrains = otherTrains;
      previousCurveRollRad = curveRoll.rollRad;
      previousBody = body && sprungPose(body);
      stepsThisFrame = steps;
      step(sim, traction, controls);
      accumulatorS -= SIM_STEP_S;
      steps += 1;
    }
    if (steps === MAX_STEPS_PER_FRAME) accumulatorS = Math.min(accumulatorS, SIM_STEP_S);
    accumulatorS = Math.max(0, accumulatorS);
    steppedDistanceM = sim.distance;
    steppedDirection = sim.direction;
    lastElapsedS = sim.elapsedS;

    const alpha = Math.min(1, accumulatorS / SIM_STEP_S);
    return { steps, alpha, view: viewAt(sim, alpha) };
  };

  const viewAt = (sim: SimulationState, alpha: number): SimulationView => {
    const distanceM = lerpWithin(previousDistanceM ?? sim.distance, sim.distance, alpha);
    const otherTrainView = otherTrains?.map((current, index) => {
      const previous = previousOtherTrains?.[index];
      if (!previous || previous.direction !== current.direction || previous.lateralM !== current.lateralM) return current;
      return { ...current, distanceM: lerpWithin(previous.distanceM, current.distanceM, alpha) };
    }) ?? null;
    const curveRollRad = previousCurveRollRad + (curveRoll.rollRad - previousCurveRollRad) * alpha;
    const now = sprungPose(body ?? settledBody(centerOf(sim), sim.direction));
    const from = previousBody ?? now;
    const between = (key: keyof SprungPose) => from[key] + (now[key] - from[key]) * alpha;
    const bodyView = { frontLiftM: between("frontLiftM"), centreLiftM: between("centreLiftM"), rearLiftM: between("rearLiftM"), rollRad: between("rollRad"), frontAlongM: between("frontAlongM"), rearAlongM: between("rearAlongM") };
    return { distanceM, curveRollRad, body: bodyView, knocks, otherTrains: otherTrainView };
  };

  /** まだ1 stepも回っていないときの対向列車の全編成（時計は進めない）。 */
  const peekOtherTrains = (sim: SimulationState) => (
    otherTrains ?? dispatcher.advance(0, { centerM: centerOf(sim), direction: sim.direction })
  );

  return {
    step,
    advanceFrame,
    peekOtherTrains,
    /**
     * 運転の時計と運転整理の状態を丸ごと写す（動画の撮影の記録、filmTape.ts）。restore した所から
     * 同じ操作で同じ step を回せば、同じ走りになる。
     */
    snapshot: () => structuredClone({
      accumulatorS, lastElapsedS, otherTrains, previousOtherTrains, previousDistanceM, steppedDistanceM, steppedDirection,
      curveRoll, previousCurveRollRad, body, previousBody,
      dispatcher: dispatcher.snapshot(),
    }),
    restore(saved: SimulationStepperSnapshot) {
      const copy = structuredClone(saved);
      ({ accumulatorS, lastElapsedS, otherTrains, previousOtherTrains, previousDistanceM, steppedDistanceM, steppedDirection } = copy);
      // 2026-12-29 より前の撮影の記録には、曲線の傾きが無い。
      curveRoll = copy.curveRoll ?? createCurveRoll();
      previousCurveRollRad = copy.previousCurveRollRad ?? 0;
      // 2026-12-30 より前の記録には、ばねの上の車体が無い。線路の上に落ち着いた所から始める。
      body = copy.body ?? null;
      previousBody = copy.previousBody ?? null;
      dispatcher.restore(copy.dispatcher);
    },
    get accumulatorS() { return accumulatorS; },
    get otherTrainClockS() { return dispatcher.elapsedS; },
  };
}

export type SimulationStepper = ReturnType<typeof createSimulationStepper>;
export type SimulationStepperSnapshot = {
  accumulatorS: number;
  lastElapsedS: number;
  otherTrains: OtherTrainDispatchState[] | null;
  previousOtherTrains: OtherTrainDispatchState[] | null;
  previousDistanceM: number | null;
  steppedDistanceM: number | null;
  steppedDirection: RunDirection | null;
  curveRoll?: CurveRoll;
  previousCurveRollRad?: number;
  body?: SprungBody | null;
  previousBody?: SprungPose | null;
  dispatcher: ReturnType<ReturnType<typeof createOtherTrainDispatcher>["snapshot"]>;
};
