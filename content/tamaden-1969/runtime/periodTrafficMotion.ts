// 道路の車の走り方（TRF-1、B08、2026-10-29 作者承認）。
//
// 車線ごとのベルト：同じ車線の車は同じ速さで進み、車線は変えず、止まらない。
// 車線は縁石に入る所だけの区間をつないだ1本の輪で、車は輪の上の位置
// `offsetM` に並ぶ。時刻 t の位置は (offsetM + 速さ × t) を輪の長さで割った
// 余りなので、車間は変わらず、同じ車線でぶつからない。位置は運転の時計だけで
// 決まる（一時停止・倍速・ワープでも同じ所に居る、対向列車と同じ考え方）。
//
// 区間と並びは scripts/build-period-traffic.mjs が data/world/period-traffic-1969.json
// へ出す。この file は生成と runtime と test が同じ式を使うための純関数だけを持つ。
import { STOPS } from "./tamadenRoute.ts";
import periodRoadVehicleDocument from "../data/vehicles/period-road-vehicles.json" with { type: "json" };
import { islandSidesFor, islandSpanFor } from "./safetyZoneLayout.ts";

export type TrafficSide = 1 | -1;

/** 車線。`runs` は距離程の小さい順の区間 [from, to]、`loopM` はその長さの合計。 */
export type TrafficLane = Readonly<{
  id: string;
  side: TrafficSide;
  index: number;
  centreM: number;
  speedKmh: number;
  runs: ReadonlyArray<readonly [number, number]>;
  loopM: number;
}>;

export type TrafficVehicleSlot = Readonly<{ laneId: string; offsetM: number; lengthM: number }>;

export type TrafficVehiclePose = { distanceM: number; lateralM: number; heading: TrafficSide; visible: boolean };

const ISLAND = periodRoadVehicleDocument.placement.motion.safetyZone;

/** 島の [from, to, 立つ側]。渋谷は島が無い。大橋は向きごとに前後にずれる（safetyZoneLayout.ts）。 */
const ISLANDS: ReadonlyArray<readonly [number, number, TrafficSide]> = STOPS.filter((stop) => stop.id !== "shibuya").flatMap((stop) => (
  islandSidesFor(stop).map((side) => {
    const { from, to } = islandSpanFor(stop, side);
    return [from, to, side] as const;
  })
));

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** 島の横で、その側の車線を外へ寄せる量（m）。島の長さの間は bulgeM、端から taperM かけて0へ。 */
export function safetyZoneBulgeAt(distanceM: number, side: TrafficSide): number {
  let best = 0;
  for (const [from, to, islandSide] of ISLANDS) {
    if (islandSide !== side) continue;
    const beyond = Math.max(from - distanceM, distanceM - to);
    const share = beyond <= 0 ? 1 : beyond >= ISLAND.taperM ? 0 : 1 - smoothstep(beyond / ISLAND.taperM);
    best = Math.max(best, ISLAND.bulgeM * share);
  }
  return best;
}

/** 軌道が道路の中央を走らない区間の、車線の置き方（placement.lanes.offCentreSection）。 */
const OFF_CENTRE = periodRoadVehicleDocument.placement.lanes.offCentreSection;

/**
 * 車線の中心の、軌道中心からの横位置（正＝距離程の増える向きの左）。車が走らない所は null。
 *
 * ふだんは軌道の両側に対称で、島の横だけ外へ寄せる。三軒茶屋では軌道が北西の歩道に寄るので、
 * 東急フォトミュージアム 品番02088000793 のとおり、渋谷ゆきの車線も島の南東の側に移る。同じ側に残る三軒茶屋ゆきは、交差点の中で
 * なめらかに移る。渋谷ゆきは軌道を渡ることになるので、交差点の中では走らせない（車は電車を
 * 待たないので、渡らせると電車の中を通り抜ける）。
 */
export function laneLateralAt(lane: Pick<TrafficLane, "id" | "centreM" | "side">, distanceM: number): number | null {
  const beside = lane.side * (lane.centreM + safetyZoneBulgeAt(distanceM, lane.side));
  if (distanceM <= OFF_CENTRE.fromM) return beside;
  const target = (OFF_CENTRE.lateralM as Record<string, number>)[lane.id];
  if (distanceM >= OFF_CENTRE.fullFromM) return target;
  if (Math.sign(target) !== lane.side) return null;
  return beside + (target - beside) * smoothstep((distanceM - OFF_CENTRE.fromM) / (OFF_CENTRE.fullFromM - OFF_CENTRE.fromM));
}

const mod = (value: number, length: number) => ((value % length) + length) % length;

/**
 * 時刻 `clockS`（運転の時計、秒）の車の位置。輪の上の位置を区間へ戻し、車体
 * 全体が区間に入っているときだけ見せる（区間の端では消え、次の区間から出る）。
 * 三軒茶屋ゆき（side 1）は距離程の増える向き、渋谷ゆき（side -1）は減る向きに区間をたどる。
 */
export function trafficPoseAt(lane: TrafficLane, slot: TrafficVehicleSlot, clockS: number): TrafficVehiclePose {
  const along = mod(slot.offsetM + (lane.speedKmh / 3.6) * clockS, lane.loopM);
  const halfLengthM = slot.lengthM / 2;
  let rest = along;
  const ordered = lane.side === 1 ? lane.runs : [...lane.runs].reverse();
  for (const [from, to] of ordered) {
    const length = to - from;
    if (rest < length) {
      const distanceM = lane.side === 1 ? from + rest : to - rest;
      const visible = rest >= halfLengthM && rest <= length - halfLengthM;
      return { distanceM, lateralM: laneLateralAt(lane, distanceM) ?? 0, heading: lane.side, visible };
    }
    rest -= length;
  }
  // 丸めで輪の長さちょうどになったとき。
  const [from] = ordered[0];
  return { distanceM: from, lateralM: laneLateralAt(lane, from) ?? 0, heading: lane.side, visible: false };
}
