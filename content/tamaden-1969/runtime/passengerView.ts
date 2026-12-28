import { DEHA200_INTERIOR_LAYOUT as layout, INTERIOR_FLOOR_TOP_Y, seatEndBoxRanges, shellHalfWidthAt } from "./deha200Interior.ts";

/*
 * 客席ビュー（2026-10-24、「乗客視点の客席ビュー、車内移動可能なものとして」）。
 *
 * 乗客は列車local（連接中心が原点、前位車の前が −Z）の床の上に居る。第2車体は
 * 第1車体を連接中心まわりに180°回したもの（deha200Interior.ts）なので、車体の
 * 寸法（station・運転士側 −x）はどちらの車体でも同じ式で読める。
 *
 * 運転台とちがい、乗客は折り返しても席を移らない。進行方向が変われば、同じ席の
 * まま背中から街が流れていく。
 *
 * 寸法の正本は REF-VEH-DEHA200-INTERIOR-LAYOUT.json。人の寸法だけここで決める。
 */

/** 第1車体の前面先端の列車local z（−(CAR_CENTER_OFFSET + CAR_BODY_LENGTH/2 + NOSE_LOWER_RADIUS)）。 */
export const PASSENGER_TIP_Z = -10.5;
/** 車体端（連接側）の station。ここから連接中心までは渡り板。 */
const BODY_END_STATION = 10.2;
/** 渡り板の上を歩ける半幅（板の幅1.1 mから人の肩ぶんを引く）。 */
const GANGWAY_HALF_WIDTH_M = 0.4;
/** 人の胴の半径。壁・座席の前へこれだけ離れて立つ。 */
const BODY_RADIUS_M = 0.22;
/** 座った人の膝が座席の前の縁から出るぶん。立っている人は座席の前のここまで。 */
const KNEE_M = 0.12;

/**
 * 目の高さ。1969年の成人男子の平均身長は約1.65 m（文部省・国民栄養調査）で、
 * 目は頭頂から約0.11 m下。立てば床から約1.54 m、座れば座面から約0.78 m。
 * 立った目（y 2.21）は運転士の目 D-VEH-EYE（y 2.2）とほぼ同じ高さになる。
 * 座った目（y 1.89）は客窓（1.39〜2.29 m）のほぼ真ん中。
 */
export const PASSENGER_STANDING_EYE_Y = INTERIOR_FLOOR_TOP_Y + 1.54;
export const PASSENGER_SEATED_EYE_Y = INTERIOR_FLOOR_TOP_Y + layout.seats.cushionTopAboveFloorM + 0.78;
/** 座った人の目は背ずりの面から約0.36 m前（腰が背ずりに付き、頭はその上）。 */
const SEATED_EYE_FROM_WALL_M = 0.36;
/** 歩く速さ（車内なのでゆっくり）。 */
export const PASSENGER_WALK_SPEED_MPS = 1.1;
/** 後ろへ下がる速さは前の6割。 */
const PASSENGER_BACK_SPEED_RATIO = 0.6;
/** スティックを左右へ倒しきったときの回る速さ（90°/秒）。 */
export const PASSENGER_TURN_RATE_RAD_PER_S = Math.PI / 2;
/** スティックの遊び。中心からこの割合までは動かない。 */
export const PASSENGER_STICK_DEAD_ZONE = 0.15;
/** 「座る」を出す、席の前の通路からの距離。 */
export const PASSENGER_SEAT_REACH_M = 1.2;

type Side = 1 | -1;
type SeatRun = Readonly<{ side: Side; from: number; to: number }>;

/** 座席の区間。乗客側（前を向いて右）が +x、運転士側が −x。 */
const SEAT_RUNS: ReadonlyArray<SeatRun> = [
  ...layout.seats.passengerSide.map((run) => ({ side: 1 as Side, from: run.from, to: run.to })),
  ...layout.seats.driverSide.map((run) => ({ side: -1 as Side, from: run.from, to: run.to })),
];

/** 運転台の仕切（パイプ枠）の station。運転士側はここより前へ入らない。 */
const CAB_PARTITION_STATION = layout.cab.partitionFrame.posts[0][1];
/** 乗客側で前へ行ける限り（前面の窓まで座席が延びる。先頭の席の前の縁）。 */
const FRONT_LIMIT_STATION = layout.seats.passengerSide[0].from + 0.15;

export type BodyPoint = Readonly<{ body: "front" | "rear"; station: number; x: number }>;

/** 列車localの床の点 → 車体の station と横位置（運転士側 −x）。 */
export function toBodyFrame(X: number, Z: number): BodyPoint {
  return Z <= 0
    ? { body: "front", station: Z - PASSENGER_TIP_Z, x: X }
    : { body: "rear", station: -Z - PASSENGER_TIP_Z, x: -X };
}

export function fromBodyFrame(point: BodyPoint) {
  const z = PASSENGER_TIP_Z + point.station;
  return point.body === "front" ? { X: point.x, Z: z } : { X: -point.x, Z: -z };
}

function wallHalfWidth(station: number) {
  // 腰の高さで測る。前頭部は平面も断面も絞られるので、前ほど狭い。
  return shellHalfWidthAt(Math.max(0, station), INTERIOR_FLOOR_TOP_Y + 0.5);
}

function seatRunAt(side: Side, station: number) {
  return SEAT_RUNS.find((run) => run.side === side && station >= run.from && station <= run.to) ?? null;
}

/** 座席の端の箱と低い段（seats.endBox）。箱の前では、段の縁より壁の側へ入らない。 */
const SEAT_END_BOXES = seatEndBoxRanges().map((box) => {
  return { side: box.side as Side, from: Math.min(box.seatEnd, box.doorFace), to: Math.max(box.seatEnd, box.doorFace) };
});

/** 立って居られる横位置の限り（片側）。座席の前なら膝の先まで。 */
function lateralLimit(station: number, side: Side) {
  const wall = wallHalfWidth(station);
  if (SEAT_END_BOXES.some((box) => box.side === side && station >= box.from - BODY_RADIUS_M && station <= box.to + BODY_RADIUS_M)) {
    return layout.seats.endBox.faceFromCenterlineM - layout.seats.endBox.step.projectionM - BODY_RADIUS_M;
  }
  return seatRunAt(side, station)
    ? wall - layout.seats.depthM - KNEE_M
    : wall - BODY_RADIUS_M;
}

/** 列車localの床の点に、立っていられるか。 */
export function isWalkable(X: number, Z: number) {
  if (Math.abs(Z) < -(PASSENGER_TIP_Z + BODY_END_STATION)) return Math.abs(X) <= GANGWAY_HALF_WIDTH_M;
  const { station, x } = toBodyFrame(X, Z);
  if (station > BODY_END_STATION) return Math.abs(x) <= GANGWAY_HALF_WIDTH_M;
  if (station < FRONT_LIMIT_STATION) return false;
  // 運転台（前を向いて左の隅）。仕切より前は乗客側の半分だけ。
  if (station < CAB_PARTITION_STATION + BODY_RADIUS_M && x < layout.cab.consoleInnerX + BODY_RADIUS_M) return false;
  const side: Side = x >= 0 ? 1 : -1;
  return Math.abs(x) <= lateralLimit(station, side);
}

/**
 * `from` から `to` へ歩く1歩。まっすぐ行けなければ前後・左右の片方だけ動かす
 * （座席の角や運転台の仕切に沿って滑る）。どちらも行けなければその場に居る。
 */
export function stepToward(from: { X: number; Z: number }, to: { X: number; Z: number }, maxStepM: number) {
  const dx = to.X - from.X;
  const dz = to.Z - from.Z;
  const distance = Math.hypot(dx, dz);
  if (distance < 1e-6) return { X: from.X, Z: from.Z, arrived: true };
  const k = Math.min(1, maxStepM / distance);
  const candidates = [
    { X: from.X + dx * k, Z: from.Z + dz * k },
    { X: from.X, Z: from.Z + Math.sign(dz) * Math.min(Math.abs(dz), maxStepM) },
    { X: from.X + Math.sign(dx) * Math.min(Math.abs(dx), maxStepM), Z: from.Z },
  ];
  const next = candidates.find((candidate) => isWalkable(candidate.X, candidate.Z));
  if (!next) return { X: from.X, Z: from.Z, arrived: true };
  const arrived = k >= 1 && next === candidates[0];
  return { ...next, arrived };
}

export type PassengerSeat = Readonly<{
  body: "front" | "rear";
  side: Side;
  station: number;
  /** 座った目の位置（列車local）。 */
  eye: Readonly<{ X: number; Y: number; Z: number }>;
  /** 座って立ち上がる所（座席の前の通路、列車local）。 */
  aisle: Readonly<{ X: number; Z: number }>;
  /** 向かいの窓を向く方位（列車local、0が −Z、正が +X）。 */
  facingYaw: number;
}>;

function seatFor(body: "front" | "rear", run: SeatRun, station: number): PassengerSeat {
  // 端の席は肘掛けの内側に座る。
  const s = Math.min(run.to - 0.28, Math.max(run.from + 0.28, station));
  const wall = wallHalfWidth(s);
  const eye = fromBodyFrame({ body, station: s, x: run.side * (wall - SEATED_EYE_FROM_WALL_M) });
  const aisle = fromBodyFrame({ body, station: s, x: run.side * (lateralLimit(s, run.side) - 0.02) });
  // 車体localで −side を向く。第2車体は180°回っているので列車localでは逆。
  const facingSign = (body === "front" ? -run.side : run.side);
  return {
    body,
    side: run.side,
    station: s,
    eye: { X: eye.X, Y: PASSENGER_SEATED_EYE_Y, Z: eye.Z },
    aisle,
    facingYaw: facingSign * Math.PI / 2,
  };
}

/**
 * 入ったときの席。進行方向の先頭の車体、乗客側の長い座席の中ほど（station 3）。
 * 向かいの窓を見ながら、少し前を向く。
 */
export function defaultPassengerSeat(direction: 1 | -1) {
  const body = direction > 0 ? "front" : "rear";
  const run = SEAT_RUNS[0];
  const seat = seatFor(body, run, 3);
  // 進行方向（列車localで direction>0 なら −Z＝yaw 0、逆なら yaw π）へ30°振る。
  const forwardYaw = direction > 0 ? 0 : Math.PI;
  const turn = Math.sign(wrapAngle(forwardYaw - seat.facingYaw)) * (Math.PI / 6);
  return { seat, yaw: seat.facingYaw + turn };
}

export function wrapAngle(radians: number) {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

/** 方位・俯仰 → 列車localの視線（yaw 0 が −Z、正が +X）。 */
export function passengerViewDirection(yaw: number, pitch: number) {
  const c = Math.cos(pitch);
  return { x: Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/** スティックの1軸（−1〜1）から遊びを引き、残りを0〜1へ広げ直す。 */
export function stickAxis(value: number) {
  const magnitude = Math.min(1, Math.abs(value));
  if (magnitude <= PASSENGER_STICK_DEAD_ZONE) return 0;
  return Math.sign(value) * (magnitude - PASSENGER_STICK_DEAD_ZONE) / (1 - PASSENGER_STICK_DEAD_ZONE);
}

/**
 * スティック（2026-10-30、タップで歩くのを置き換えた）の1コマ。左右（`turn`、
 * 正が右）でその場を回り、上下（`forward`、正が前）で向いている方へ歩く。
 * どちらも遊びを引いたあとの −1〜1。壁や座席に当たれば `stepToward` と同じく
 * 前後・左右の片方へ滑る。
 */
export function walkStep(from: { X: number; Z: number }, yaw: number, forward: number, turn: number, dtS: number) {
  const nextYaw = yaw + turn * PASSENGER_TURN_RATE_RAD_PER_S * dtS;
  const distance = forward * PASSENGER_WALK_SPEED_MPS * (forward < 0 ? PASSENGER_BACK_SPEED_RATIO : 1) * dtS;
  if (Math.abs(distance) < 1e-6) return { X: from.X, Z: from.Z, yaw: nextYaw };
  const to = { X: from.X + Math.sin(nextYaw) * distance, Z: from.Z - Math.cos(nextYaw) * distance };
  const step = stepToward(from, to, Math.abs(distance));
  return { X: step.X, Z: step.Z, yaw: nextYaw };
}

/** 立っている所からいちばん近い席（その車体の中、席の前の通路まで `reachM` 以内）。 */
export function nearestSeat(X: number, Z: number, reachM = PASSENGER_SEAT_REACH_M): PassengerSeat | null {
  const point = toBodyFrame(X, Z);
  if (point.station > BODY_END_STATION) return null;
  let best: PassengerSeat | null = null;
  let bestDistance = reachM;
  for (const run of SEAT_RUNS) {
    const seat = seatFor(point.body, run, point.station);
    const distance = Math.hypot(seat.aisle.X - X, seat.aisle.Z - Z);
    if (distance <= bestDistance) {
      best = seat;
      bestDistance = distance;
    }
  }
  return best;
}
