// 運転間隔で流れる列車群（F05-3b。F05-2の1本を置き換えた）。
//
// 列車ごとの時刻表は作らない。1969年4月の時刻表の要約欄から導いた
// 「日中5分おき・渋谷—三軒茶屋 約9分」（`REF-RTE-TAMAGAWA-1969-TIMETABLE`）を、
// 全列車に共通の1本の運転曲線（ループ）として持ち、各列車をそのループの上で
// 運転間隔ずつずらして置く。
//
// ループは渋谷を出て三軒茶屋を過ぎ、線の先端（駒沢方面）から画面外へ出て、
// 先の終端（二子玉川園・下高井戸）を回ったぶんの時分だけ画面外に居て、
// 先端から入ってきて渋谷で折り返す。三軒茶屋で全列車が折り返すことはない。
//
// 位置は**時計の純関数**のまま残す（F05-2と同じ理由：ワープしても、年代を
// 切り替えても、frameが飛んでもずれず、数として検査できる）。運転整理は列車
// ごとの時計を停車中だけ止め・進めることで行い、走っている電車が急に止まる
// ことはない。
//
// 数値はここに書かない。`REF-RTE-TAMAGAWA-1969-SERVICE-PATTERN` が正本。
import { SHIBUYA_STOP_CENTER_M, stopCentreFor } from "./safetyZoneLayout.ts";
import { ROUTE_LENGTH, SPINE_LENGTH, STOPS } from "./tamadenRoute.ts";
import { DOWN, UP, trainLateralFor, type RunDirection } from "./runDirection.ts";
import servicePattern from "../reference/annotations/REF-RTE-TAMAGAWA-1969-SERVICE-PATTERN.json" with { type: "json" };
import { VEHICLE_LENGTH } from "./deha200SideLayout.ts";

const service = servicePattern.service;
const HEADWAY_S = service.trunkHeadwayS.value;
const TARGET_RUN_S = service.shibuyaSangenjayaRunS.value;
const ACCEL_MS2 = service.accelerationMs2.value;
const BRAKE_MS2 = service.brakingMs2.value;
const STOP_DWELL_S = service.stopDwellS.value;
const TERMINUS_DWELL_S = service.terminusDwellS.value;
const OFF_ROUTE_LOOP_S = service.offRouteLoopS.value;
const START_OFFSET_S = servicePattern.scenario.startOffsetS.value;
const SYSTEMS = service.systems.value;

export const TRAIN_SERVICE_ID = service.id;
export const TRAIN_SERVICE_SOURCE_ID = servicePattern.id;
export const OTHER_TRAIN_HEADWAY_S = HEADWAY_S;

/**
 * 編成長。描いている車体と同じ正本（形式図の全長21,000 mm）から取る。二次資料の
 * 車体長10,200 mm×2は連接部の0.6 mを含まず、2車体の連接車でしか成り立たない。
 */
export const UNIT_LENGTH_M = VEHICLE_LENGTH;
/** 同じ線路で前後に並ぶときの、車体中心どうしの最小間隔。 */
export const MIN_FOLLOWING_GAP_M = UNIT_LENGTH_M + servicePattern.dispatch.followingMarginM.value;
const RELEASE_DISTANCE_M = servicePattern.dispatch.releaseDistanceM.value;
const WARP_LEAD_SHARE = servicePattern.dispatch.warpLeadShareOfHeadway.value;

/**
 * 画面外と行き来する位置。線の先端（駒沢方面の`SPINE_LENGTH`）から、車体の
 * 端が線の端を越えないところ。
 */
export const ROUTE_EDGE_M = SPINE_LENGTH - UNIT_LENGTH_M / 2 - 2;

/** 対向列車が停留場 `index` で止まる車体中心の距離程。 */
const stopCenterM = (index: number, direction: RunDirection) => stopCentreFor(STOPS[index], direction);

interface Leg {
  fromM: number;
  toM: number;
  direction: RunDirection;
  towardsStopName: string;
  /** 走行の所要時分。停車時分は含まない。 */
  runS: number;
  /** この leg の後に置く停車時分。 */
  dwellS: number;
  /** ループの頭からの開始時刻。 */
  startS: number;
  /** 画面外から巡航速度のまま入ってくる。 */
  entersAtSpeed: boolean;
  /** 巡航速度のまま画面外へ出ていく。 */
  leavesAtSpeed: boolean;
  /** この leg の後の停車は画面外（三軒茶屋の先を回っている時分）。 */
  offRouteAfter: boolean;
}

interface Profile {
  peakMs: number;
  accelS: number;
  cruiseS: number;
  brakeS: number;
  accelDistance: number;
  cruiseDistance: number;
}

/**
 * 台形の運転曲線。距離 `d` を、加速度・減速度・巡航速度 `cruiseMs` で走る。
 * 画面外と行き来する leg は、端で止まらず巡航速度のまま出入りする。巡航に
 * 達しない短い区間では三角形になる。
 */
function runProfile(distanceM: number, cruiseMs: number, entersAtSpeed = false, leavesAtSpeed = false): Profile {
  const accelDistance = entersAtSpeed ? 0 : (cruiseMs * cruiseMs) / (2 * ACCEL_MS2);
  const brakeDistance = leavesAtSpeed ? 0 : (cruiseMs * cruiseMs) / (2 * BRAKE_MS2);
  if (accelDistance + brakeDistance <= distanceM) {
    return {
      peakMs: cruiseMs,
      accelS: entersAtSpeed ? 0 : cruiseMs / ACCEL_MS2,
      cruiseS: (distanceM - accelDistance - brakeDistance) / cruiseMs,
      brakeS: leavesAtSpeed ? 0 : cruiseMs / BRAKE_MS2,
      accelDistance,
      cruiseDistance: distanceM - accelDistance - brakeDistance,
    };
  }
  // 三角形。頂点速度は 1/2·a·t² の和が距離に等しくなる速度。出入りの leg は
  // 線の先端まで200 m以上あるので、ここには来ない。
  const peakMs = Math.sqrt((2 * distanceM * ACCEL_MS2 * BRAKE_MS2) / (ACCEL_MS2 + BRAKE_MS2));
  return {
    peakMs,
    accelS: peakMs / ACCEL_MS2,
    cruiseS: 0,
    brakeS: peakMs / BRAKE_MS2,
    accelDistance: (peakMs * peakMs) / (2 * ACCEL_MS2),
    cruiseDistance: 0,
  };
}

const profileRunS = (profile: Profile) => profile.accelS + profile.cruiseS + profile.brakeS;

/** 巡航速度 `cruiseMs` で渋谷から三軒茶屋まで走ったときの所要（途中の停車を含む）。 */
function shibuyaSangenjayaRunS(cruiseMs: number) {
  let total = 0;
  for (let index = 0; index < STOPS.length - 1; index += 1) {
    total += profileRunS(runProfile(stopCenterM(index + 1, 1) - stopCenterM(index, 1), cruiseMs));
  }
  return total + (STOPS.length - 2) * STOP_DWELL_S;
}

/**
 * 巡航速度は宣言しない。渋谷—三軒茶屋の所要（約9分）に合うように解く。
 * 所要は巡航速度について単調に減るので二分法で足りる。
 */
function solveCruiseMs() {
  let slow = 1;
  let fast = 40 / 3.6;
  for (let iteration = 0; iteration < 60; iteration += 1) {
    const middle = (slow + fast) / 2;
    if (shibuyaSangenjayaRunS(middle) > TARGET_RUN_S) slow = middle;
    else fast = middle;
  }
  return (slow + fast) / 2;
}

const CRUISE_MS = solveCruiseMs();
export const OTHER_TRAIN_CRUISE_KMH = CRUISE_MS * 3.6;

/**
 * 1本の列車が回るループ。渋谷を出て三軒茶屋を過ぎ、先端から画面外へ出て、
 * 画面外を回って先端から入り、渋谷に着いて折り返すまで。停留場の距離程から
 * 組むので、停留場が増えれば自動で増える。
 */
function buildLoop() {
  const sangenjaya = STOPS[STOPS.length - 1];
  const specs: Array<Omit<Leg, "runS" | "startS">> = [];
  for (let index = 0; index < STOPS.length - 1; index += 1) {
    specs.push({
      fromM: stopCenterM(index, 1),
      toM: stopCenterM(index + 1, 1),
      direction: 1,
      towardsStopName: STOPS[index + 1].name,
      dwellS: STOP_DWELL_S,
      entersAtSpeed: false,
      leavesAtSpeed: false,
      offRouteAfter: false,
    });
  }
  // 画面外の時分は、ループの長さが運転間隔の整数倍になるよう後で決める。
  specs.push({
    fromM: sangenjaya.distance,
    toM: ROUTE_EDGE_M,
    direction: 1,
    towardsStopName: sangenjaya.name,
    dwellS: 0,
    entersAtSpeed: false,
    leavesAtSpeed: true,
    offRouteAfter: true,
  });
  specs.push({
    fromM: ROUTE_EDGE_M,
    toM: sangenjaya.distance,
    direction: -1,
    towardsStopName: sangenjaya.name,
    dwellS: STOP_DWELL_S,
    entersAtSpeed: true,
    leavesAtSpeed: false,
    offRouteAfter: false,
  });
  for (let index = STOPS.length - 1; index > 0; index -= 1) {
    specs.push({
      fromM: stopCenterM(index, -1),
      toM: stopCenterM(index - 1, -1),
      direction: -1,
      towardsStopName: STOPS[index - 1].name,
      dwellS: index - 1 === 0 ? TERMINUS_DWELL_S : STOP_DWELL_S,
      entersAtSpeed: false,
      leavesAtSpeed: false,
      offRouteAfter: false,
    });
  }

  const legs: Leg[] = specs.map((spec) => ({
    ...spec,
    runS: profileRunS(runProfile(Math.abs(spec.toM - spec.fromM), CRUISE_MS, spec.entersAtSpeed, spec.leavesAtSpeed)),
    startS: 0,
  }));
  const onRouteS = legs.reduce((sum, leg) => sum + leg.runS + leg.dwellS, 0);
  // 運用数。系統が交互なので偶数にそろえ、各編成がいつも同じ系統を回るようにする。
  let unitCount = Math.ceil((onRouteS + OFF_ROUTE_LOOP_S) / HEADWAY_S);
  if (unitCount % SYSTEMS.length !== 0) unitCount += SYSTEMS.length - (unitCount % SYSTEMS.length);
  const cycleS = unitCount * HEADWAY_S;
  const exitLeg = legs.find((leg) => leg.offRouteAfter)!;
  exitLeg.dwellS = cycleS - onRouteS;

  let startS = 0;
  for (const leg of legs) {
    leg.startS = startS;
    startS += leg.runS + leg.dwellS;
  }
  return { legs, cycleS, unitCount, onRouteS };
}

const LOOP = buildLoop();
export const OTHER_TRAIN_CYCLE_SECONDS = LOOP.cycleS;
export const OTHER_TRAIN_UNIT_COUNT = LOOP.unitCount;
/** 画面内に居る時分（ループのうち画面外を除いた長さ）。 */
export const OTHER_TRAIN_ON_ROUTE_SECONDS = LOOP.onRouteS;
export const OTHER_TRAIN_LEGS = LOOP.legs.map((leg) => Object.freeze({ ...leg }));

/** leg の中の経過時分 `t` における、始点からの走行距離と速度。 */
function travelInLeg(leg: Leg, t: number) {
  const distance = Math.abs(leg.toM - leg.fromM);
  const profile = runProfile(distance, CRUISE_MS, leg.entersAtSpeed, leg.leavesAtSpeed);
  if (t <= profile.accelS) {
    return { travelled: 0.5 * ACCEL_MS2 * t * t, speedMs: ACCEL_MS2 * t };
  }
  const afterAccel = t - profile.accelS;
  if (afterAccel <= profile.cruiseS) {
    return { travelled: profile.accelDistance + profile.peakMs * afterAccel, speedMs: profile.peakMs };
  }
  const braking = Math.min(profile.brakeS, afterAccel - profile.cruiseS);
  const speedMs = Math.max(0, profile.peakMs - BRAKE_MS2 * braking);
  const travelled = profile.accelDistance + profile.cruiseDistance
    + profile.peakMs * braking - 0.5 * BRAKE_MS2 * braking * braking;
  return { travelled: Math.min(distance, travelled), speedMs };
}

const wrapLoop = (clockS: number) => ((clockS % LOOP.cycleS) + LOOP.cycleS) % LOOP.cycleS;

/** 時計 `clockS`（ループの頭からの秒、周期で巻かない値でよい）における leg。 */
function legAtClock(clockS: number) {
  const loopS = wrapLoop(clockS);
  let legIndex = LOOP.legs.findLastIndex((candidate) => loopS >= candidate.startS);
  if (legIndex < 0) legIndex = 0;
  const leg = LOOP.legs[legIndex];
  const t = loopS - leg.startS;
  return {
    leg,
    next: LOOP.legs[(legIndex + 1) % LOOP.legs.length],
    t,
    dwelling: t >= leg.runS,
    /** この leg の停車が終わる＝次の leg が発車する時計の値。 */
    departureClockS: clockS + (leg.runS + leg.dwellS - t),
  };
}

/** 列車のある瞬間の姿。距離程は自列車と同じ意味（0が渋谷、増えると三軒茶屋）。 */
export interface TrainServiceState {
  /** 編成の番号（0 から `OTHER_TRAIN_UNIT_COUNT - 1`）。ループ上の並び順。 */
  unitIndex: number;
  /** 系統の行先（二子玉川園・下高井戸）。交互に割り当てる。 */
  systemDestination: string;
  /** 車体中心の距離程。 */
  distanceM: number;
  direction: RunDirection;
  speedKmh: number;
  /** 停車中か（停留場に停まっている、渋谷で折り返し中、または画面外）。 */
  dwelling: boolean;
  /** 画面内（渋谷—線の先端）に居るか。画面外のあいだは描かない。 */
  onRoute: boolean;
  /** その時点で目指している停留場の名前。 */
  towardsStopName: string;
  /** 走っている leg の終点の距離程。 */
  legToM: number;
}

/** 時計 `clockS` における、編成 `unitIndex` の姿。 */
function stateAtClock(clockS: number, unitIndex: number): TrainServiceState {
  const { leg, t, dwelling } = legAtClock(clockS);
  const base = {
    unitIndex,
    systemDestination: SYSTEMS[unitIndex % SYSTEMS.length].destination,
    towardsStopName: leg.towardsStopName,
    legToM: leg.toM,
  };
  if (dwelling) {
    // 渋谷では、次の leg の向き＝三軒茶屋方面を向いて待つ。
    const atShibuya = leg.toM === 0;
    return {
      ...base,
      distanceM: leg.toM,
      direction: atShibuya ? 1 : leg.direction,
      speedKmh: 0,
      dwelling: true,
      onRoute: !leg.offRouteAfter,
    };
  }
  const { travelled, speedMs } = travelInLeg(leg, t);
  return {
    ...base,
    distanceM: leg.fromM + leg.direction * travelled,
    direction: leg.direction,
    speedKmh: speedMs * 3.6,
    dwelling: false,
    onRoute: true,
  };
}

/**
 * ループの上で、向き `direction` の電車が距離程 `centerM` を通る（停留場なら着く）
 * ループの頭からの秒。ループの範囲の外は端へ寄せる。
 */
export function loopClockAtPosition(centerM: number, direction: RunDirection) {
  const legs = LOOP.legs.filter((leg) => leg.direction === direction);
  const lowM = SHIBUYA_STOP_CENTER_M;
  const position = Math.max(lowM, Math.min(ROUTE_EDGE_M, centerM));
  // 渋谷で下り向きに居るなら、渋谷を発車する瞬間（ループの頭）。
  if (direction > 0 && position <= lowM) return LOOP.legs[0].startS;
  for (const leg of legs) {
    const along = (position - leg.fromM) * direction;
    const length = Math.abs(leg.toM - leg.fromM);
    if (along < 0 || along > length) continue;
    // 走行距離は leg の中の時分について単調に増えるので二分法で足りる。
    let early = 0;
    let late = leg.runS;
    for (let iteration = 0; iteration < 50; iteration += 1) {
      const middle = (early + late) / 2;
      if (travelInLeg(leg, middle).travelled < along) early = middle;
      else late = middle;
    }
    return leg.startS + late;
  }
  return LOOP.legs[0].startS;
}

/** 編成 `unitIndex` の、所定（遅れの無い）時計。 */
const scheduledClockFor = (elapsedS: number, unitIndex: number) => elapsedS + START_OFFSET_S - unitIndex * HEADWAY_S;

/**
 * 経過時刻 `elapsedS` における全編成の所定の姿（運転整理なし）。
 *
 * `elapsedS` は自列車と同じ模擬時計（時間倍率を掛けた後の秒）。位相は
 * `REF-RTE-...-SERVICE-PATTERN` の `scenario.startOffsetS` が決める。
 */
export function trainServiceStatesAt(elapsedS: number): TrainServiceState[] {
  return Array.from({ length: LOOP.unitCount }, (_, unitIndex) => stateAtClock(scheduledClockFor(elapsedS, unitIndex), unitIndex));
}

// ---------------------------------------------------------------------------
// 運転整理（対向の1本だけだった物をN本へ広げた）。
//
// 上の所定の姿は自列車も他の編成も知らない。位置は所定の運転曲線の純関数の
// まま残し、編成ごとの**時計**だけを停車中に止めたり進めたりする。規則は
// `REF-RTE-...-SERVICE-PATTERN` の `dispatch` が正本：
//
//  - 発車は、次の停留場までの同じ線路に、ほかの電車（自列車・他の編成）が
//    居ないときだけ。停留場間を1区間とする閉塞と同じで、編成どうしも自列車とも
//    同じ線路で重ならない。
//  - 自列車が同じ線路の後ろから近づいたら停車時分を切り上げて発車する。
//  - 渋谷では、出発線が空いていればすぐ移り、塞がっていれば到着線に留まる。
//  - 画面外に居るあいだに、所定の位相との遅れ・早着をならす。
// ---------------------------------------------------------------------------

/** 自列車の位置。距離程は車体中心（`sim.distance + TRAIN_START_OFFSET`）。 */
export interface PlayerTrainPosition {
  centerM: number;
  direction: RunDirection;
}

export interface OtherTrainDispatchState extends TrainServiceState {
  lateralM: number;
  /** 発車を待たされている（前の区間に電車が居る）。 */
  held: boolean;
  /** 前の電車に詰まらないよう、所定の運転曲線より遅く走っている（続行運転）。 */
  restrained: boolean;
  /**
   * 描くか。画面外のあいだと、自列車と同じ線路で重なっているあいだ（ワープ・
   * 方向切替といった瞬間移動の直後だけ起きる）は描かない。
   */
  visible: boolean;
}

/** 線路の上のある位置。 */
interface TrackPosition {
  centerM: number;
  lateralM: number;
}

const isTerminus = (distanceM: number) => distanceM === SHIBUYA_STOP_CENTER_M;

/** `position` が、`leg` の走る線路の上で、その区間の前方に居るか。 */
export function positionBlocksLeg(leg: Pick<Leg, "fromM" | "toM" | "direction">, position: TrackPosition) {
  if (position.lateralM !== trainLateralFor(leg.direction)) return false;
  const along = (position.centerM - leg.fromM) * leg.direction;
  const beyondEnd = (position.centerM - leg.toM) * leg.direction;
  // 発車点にぴったり重なっている（終端で車体中心が張り付く）場合も塞ぐ。
  return along > -1 && beyondEnd < MIN_FOLLOWING_GAP_M;
}

/** 自列車が `leg` の前方に居るか。 */
export function playerBlocksLeg(leg: Pick<Leg, "fromM" | "toM" | "direction">, player: PlayerTrainPosition) {
  return positionBlocksLeg(leg, { centerM: player.centerM, lateralM: trainLateralFor(player.direction) });
}

/** 停車中の編成を、自列車のために早く出すか。 */
function shouldRelease(stopM: number, lateralM: number, player: PlayerTrainPosition) {
  const ahead = (stopM - player.centerM) * player.direction;
  if (ahead <= 0 || ahead > RELEASE_DISTANCE_M) return false;
  // 渋谷は自列車が着いて折り返す場所なので、どちらの線路に居ても空ける。
  // 途中の停留場では、同じ線路の後ろから来たときだけ。
  return isTerminus(stopM) || trainLateralFor(player.direction) === lateralM;
}

interface UnitDispatch {
  clockS: number;
  /** 渋谷で使っている番線（横距離）。発車まで保つ。 */
  platformLateralM: number | null;
  state: OtherTrainDispatchState | null;
  /** 続行運転で所定より遅く走っているときの速さ（m/s）。所定どおりなら null。 */
  restrainedSpeedMs: number | null;
}

export function createOtherTrainDispatcher() {
  let elapsedS = 0;
  /**
   * 所定の位相に足すずれ（秒）。ワープ・転線のとき、自列車が同じ向きの前後の
   * 編成のあいだの決まった所に入るように、時刻表ごとずらす（`rephaseAround`）。
   */
  let phaseS = 0;
  const scheduledFor = (unitIndex: number) => scheduledClockFor(elapsedS + phaseS, unitIndex);
  const units: UnitDispatch[] = Array.from({ length: LOOP.unitCount }, () => ({ clockS: 0, platformLateralM: null, state: null, restrainedSpeedMs: null }));

  const reset = () => {
    elapsedS = 0;
    phaseS = 0;
    units.forEach((unit, unitIndex) => {
      unit.clockS = scheduledFor(unitIndex);
      unit.platformLateralM = null;
      unit.state = null;
      unit.restrainedSpeedMs = null;
    });
  };
  reset();

  /** `unitIndex` 以外で、線路の上に居る電車（画面外は数えない）。 */
  const othersOnTrack = (unitIndex: number, player: PlayerTrainPosition): TrackPosition[] => {
    const positions: TrackPosition[] = [{ centerM: player.centerM, lateralM: trainLateralFor(player.direction) }];
    units.forEach((other, otherIndex) => {
      if (otherIndex === unitIndex || !other.state?.onRoute) return;
      positions.push({ centerM: other.state.distanceM, lateralM: other.state.lateralM });
    });
    return positions;
  };

  /**
   * 続行運転（2026-11-07 作者：わざと追突されたように見えるのはどんな場合でも嫌）。
   * 走っている編成は、同じ線路の前に居る電車（自列車・ほかの編成）の
   * `MIN_FOLLOWING_GAP_M` 手前で常用の減速度で止まりきれる速さまでしか出さない。
   * 前が空けば加速度の範囲で所定の速さへ戻る。運転曲線はそのままで、時計の進みを
   * 遅らせて速さを落とす（遅れは画面外で戻す）。止まりきれない近さに居たときは、
   * その位置で止める——重ならないことを先にする。
   */
  const restrainForTrainAhead = (unitIndex: number, fromClockS: number, toClockS: number, dtS: number, player: PlayerTrainPosition) => {
    const unit = units[unitIndex];
    const now = stateAtClock(fromClockS, unitIndex);
    if (dtS <= 0 || now.dwelling || !now.onRoute) {
      unit.restrainedSpeedMs = null;
      return { clockS: toClockS, restrained: false };
    }
    const lateral = trainLateralFor(now.direction);
    let roomM = Infinity;
    for (const position of othersOnTrack(unitIndex, player)) {
      if (position.lateralM !== lateral) continue;
      const ahead = (position.centerM - now.distanceM) * now.direction;
      if (ahead > 0) roomM = Math.min(roomM, ahead - MIN_FOLLOWING_GAP_M);
    }
    if (roomM === Infinity && unit.restrainedSpeedMs === null) return { clockS: toClockS, restrained: false };
    const scheduledMs = now.speedKmh / 3.6;
    // この step で v·dt 進んだあとも、残りで止まりきれる速さ：v²/2b + v·dt = 残り。
    const brakeStepM = BRAKE_MS2 * dtS;
    let allowedMs = Math.sqrt(brakeStepM * brakeStepM + 2 * BRAKE_MS2 * Math.max(0, roomM)) - brakeStepM;
    if (unit.restrainedSpeedMs !== null) allowedMs = Math.min(allowedMs, unit.restrainedSpeedMs + ACCEL_MS2 * dtS);
    let clockS = toClockS;
    let restrained = false;
    if (allowedMs < scheduledMs) {
      clockS = fromClockS + (toClockS - fromClockS) * (allowedMs / scheduledMs);
      restrained = true;
    }
    // 止まりきれない近さ：前の電車の手前を越える時計は使わない。
    const limitM = now.distanceM + now.direction * Math.max(0, roomM);
    const beyondLimit = (candidateS: number) => (stateAtClock(candidateS, unitIndex).distanceM - limitM) * now.direction > 1e-9;
    if (beyondLimit(clockS)) {
      let early = fromClockS;
      let late = clockS;
      for (let iteration = 0; iteration < 40; iteration += 1) {
        const middle = (early + late) / 2;
        if (beyondLimit(middle)) late = middle;
        else early = middle;
      }
      clockS = early;
      restrained = true;
    }
    const movedMs = Math.abs(stateAtClock(clockS, unitIndex).distanceM - now.distanceM) / dtS;
    unit.restrainedSpeedMs = restrained ? movedMs : null;
    return { clockS, restrained };
  };

  const advanceUnit = (unitIndex: number, dtS: number, player: PlayerTrainPosition): OtherTrainDispatchState => {
    const unit = units[unitIndex];
    let target = unit.clockS + dtS;
    let held = false;
    const current = legAtClock(unit.clockS);
    // 時計を進めない呼び出し（一時停止中・並べ直し）では、発車も待ちも決めない。
    if (current.dwelling && dtS > 0) {
      if (current.leg.offRouteAfter) {
        // 画面外：所定の時計へ寄せる。遅れは画面外の時分の範囲で取り戻し、
        // 早着は画面外で待つ。
        const scheduled = scheduledFor(unitIndex);
        target = Math.max(unit.clockS, Math.min(scheduled, current.departureClockS));
      } else {
        const lateralNow = unit.platformLateralM ?? trainLateralFor(isTerminus(current.leg.toM) ? 1 : current.leg.direction);
        if (shouldRelease(current.leg.toM, lateralNow, player)) target = Math.max(target, current.departureClockS);
      }
      if (target >= current.departureClockS
        && othersOnTrack(unitIndex, player).some((position) => positionBlocksLeg(current.next, position))) {
        target = current.departureClockS - 1e-6;
        held = true;
      } else if (target >= current.departureClockS) {
        // 発車の時計ちょうどに寄せただけだと、周期で巻いた値が丸めで次の leg の
        // 頭に届かず、停車のまま毎 tick 丸め誤差ぶんしか進まないことがある
        // （画面外から遅れて出る編成が、後ろの編成ごと出られなくなる）。
        target = Math.max(target, current.departureClockS + 1e-6);
      }
    }
    const restraint = restrainForTrainAhead(unitIndex, unit.clockS, target, dtS, player);
    unit.clockS = restraint.clockS;

    const stateNow = stateAtClock(unit.clockS, unitIndex);
    const service = restraint.restrained && unit.restrainedSpeedMs !== null
      ? { ...stateNow, speedKmh: unit.restrainedSpeedMs * 3.6 }
      : stateNow;
    let lateralM = trainLateralFor(service.direction);
    if (service.dwelling && service.onRoute && isTerminus(service.distanceM)) {
      if (unit.platformLateralM === null) {
        // 着いた瞬間に番線を決める。出発線に自列車か他の編成が居れば到着線に留まる。
        const departureLateral = trainLateralFor(DOWN);
        const occupied = othersOnTrack(unitIndex, player).some((position) => (
          position.lateralM === departureLateral && Math.abs(position.centerM - service.distanceM) < MIN_FOLLOWING_GAP_M
        ));
        unit.platformLateralM = occupied ? trainLateralFor(UP) : departureLateral;
      }
      lateralM = unit.platformLateralM;
    } else {
      unit.platformLateralM = null;
    }

    const overlapping = service.onRoute
      && trainLateralFor(player.direction) === lateralM
      && Math.abs(player.centerM - service.distanceM) < UNIT_LENGTH_M;
    const state = { ...service, lateralM, held, restrained: restraint.restrained, visible: service.onRoute && !overlapping };
    unit.state = state;
    return state;
  };

  /** 全編成を `dtS` だけ進める。戻り値は編成の番号順。 */
  const advance = (dtS: number, player: PlayerTrainPosition): OtherTrainDispatchState[] => {
    elapsedS += dtS;
    return units.map((_, unitIndex) => advanceUnit(unitIndex, dtS, player));
  };

  /**
   * 時刻表ごとずらして、自列車が同じ向きの前後の編成のあいだに入るようにする。
   * 前の編成までは運転間隔の `WARP_LEAD_SHARE`、後ろの編成までは残り。ワープ・転線のあとに呼ぶ。編成どうしの間隔は
   * 変わらず、遅れは消える。反対向きの編成も同じ時刻表で一緒にずれる。
   * ずらす量は、今の位相から先へ運転間隔未満で済む値にする。
   */
  const rephaseAround = (player: PlayerTrainPosition): OtherTrainDispatchState[] => {
    const playerClockS = loopClockAtPosition(player.centerM, player.direction);
    // 編成0の時計が自列車の位置の時計から運転間隔の `WARP_LEAD_SHARE` だけ先へ
    // 行っていれば、前の編成はその分、後ろの編成は残りの分だけ離れる（編成は
    // 運転間隔ずつずれているので）。
    const wanted = playerClockS + HEADWAY_S * WARP_LEAD_SHARE - (elapsedS + START_OFFSET_S);
    phaseS += (((wanted - phaseS) % HEADWAY_S) + HEADWAY_S) % HEADWAY_S;
    units.forEach((unit, unitIndex) => {
      unit.clockS = scheduledFor(unitIndex);
      unit.platformLateralM = null;
      unit.state = null;
      unit.restrainedSpeedMs = null;
    });
    // 1回目で全編成の姿を埋め、2回目で渋谷の番線をほかの編成の位置から決め直す。
    advance(0, player);
    units.forEach((unit) => { unit.platformLateralM = null; });
    return advance(0, player);
  };

  return {
    advance,
    reset,
    rephaseAround,
    /** 所定の時計からの遅れ（秒）。編成の番号順。 */
    get delaysS() { return units.map((unit, unitIndex) => scheduledFor(unitIndex) - unit.clockS); },
    get elapsedS() { return elapsedS; },
    /** 運転整理の状態を丸ごと写す（動画の撮影の記録、filmTape.ts）。restore で同じ所から続けられる。 */
    snapshot: () => structuredClone({ elapsedS, phaseS, units }),
    restore(saved: { elapsedS: number; phaseS: number; units: UnitDispatch[] }) {
      elapsedS = saved.elapsedS;
      phaseS = saved.phaseS;
      structuredClone(saved.units).forEach((unit, index) => { units[index] = unit; });
    },
  };
}

/**
 * 自列車が同じ線路の前方の電車に詰めすぎないための限界。前に居なければ null。
 * 返す値は、一番近い電車について、自列車の車体中心が進んでよい最遠の距離程。
 * `travel` は動く向き。前後のレバーで後ろへ動くあいだは、同じ線路の後ろの電車を見る（reverser.ts）。
 */
export function followingLimitFor(
  player: PlayerTrainPosition,
  others: ReadonlyArray<Pick<OtherTrainDispatchState, "distanceM" | "lateralM" | "visible">>,
  travel: RunDirection = player.direction,
) {
  let nearest: { gapM: number; limitCenterM: number } | null = null;
  for (const other of others) {
    if (!other.visible || trainLateralFor(player.direction) !== other.lateralM) continue;
    const ahead = (other.distanceM - player.centerM) * travel;
    if (ahead <= 0 || (nearest && ahead >= nearest.gapM)) continue;
    nearest = { gapM: ahead, limitCenterM: other.distanceM - travel * MIN_FOLLOWING_GAP_M };
  }
  return nearest;
}

/**
 * 自列車が `player` の位置・向きに居てよいか。終端の折り返しはこれが真になる
 * まで到着線で待つ。同じ線路で編成長より近くに電車が居るとき、また、その
 * 線路を自列車の居る場所へ向かって走ってくる電車がいるときは偽。後者は
 * 三軒茶屋で、先端から入ってくる渋谷ゆきの前へ折り返さないため。
 */
export function trackClearFor(
  player: PlayerTrainPosition,
  others: ReadonlyArray<Pick<OtherTrainDispatchState, "distanceM" | "lateralM" | "onRoute" | "dwelling" | "direction" | "legToM">>,
) {
  const lateral = trainLateralFor(player.direction);
  return others.every((other) => {
    if (!other.onRoute || other.lateralM !== lateral) return true;
    if (Math.abs(other.distanceM - player.centerM) < MIN_FOLLOWING_GAP_M) return false;
    if (other.dwelling) return true;
    const approaching = (player.centerM - other.distanceM) * other.direction > 0;
    const stopsShortOfPlayer = (player.centerM - other.legToM) * other.direction > MIN_FOLLOWING_GAP_M;
    return !approaching || stopsShortOfPlayer;
  });
}

/**
 * 画面内に居うる編成の数の上限。所定ならループの画面内の時分を運転間隔で割った
 * 数（切り上げ）で、団子になったときのために1本足す。実際に描くのはこのうち
 * 自列車に近い `OTHER_TRAIN_DRAWN_MAX`（otherTrainLod.ts、2026-10-27から2本・600 m
 * 以内）までで、器の数はその小さい方。
 */
export const OTHER_TRAIN_RENDER_POOL = Math.ceil(OTHER_TRAIN_ON_ROUTE_SECONDS / HEADWAY_S) + 1;
