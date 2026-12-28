// 停留場の島（安全地帯）が、向きごとに線路のどこに立つか。
//
// 停留場の距離程（STOPS の `distance`）は1つ。三宿と玉電池尻は、島の両端を `islandEndsByStop_m` で持つ（空中写真で測った。
// 三宿では電車が長い島の中心でなく、出ていく側に寄って停まる。東急フォトミュージアム 02088000796）。ほとんどの停留場では、上り・下りの島がその距離程を中心に
// 横に並ぶ。大橋だけは、横断歩道をはさんで前後にずれる（Sassy 0114・0115・0123、東急フォトミュージアム
// 02088000579）：渋谷行きの島は横断歩道の東、二子玉川行きの島は西。ずれは `safety-zone-1969.json` の
// `safetyZone.centreOffsetByStop_m`（停留場の距離程から、その向きの島の中心まで）。上通も前後にずれ（渋谷行きの島が
// 渋谷寄り。Sassy 0185）、島の両端を `islandEndsByStop_m` で持つ。
//
// この2つのほかでは、電車は、その向きの島の中心に車体の中心を合わせて停まる。島・区画線・道を走る車・対向の電車・戸の扱いが、
// 同じ値をここから読む。three を読まないので、テストからも使える。
import safetyZoneDocument from "../data/world/safety-zone-1969.json" with { type: "json" };
import shibuyaTerminalDocument from "../data/world/shibuya-terminal-rec2.json" with { type: "json" };

/** +1 は下り（三軒茶屋ゆき、距離程の増える向き。島は正の側）、−1 は上り（渋谷ゆき）。 */
export type StopSide = 1 | -1;
type Stop = Readonly<{ id: string; distance: number }>;

const centreOffsets = safetyZoneDocument.safetyZone.centreOffsetByStop_m as Readonly<Record<string, { down: number; up: number }>>;
const lengthByStop = safetyZoneDocument.safetyZone.lengthByStop as Readonly<Record<string, number>>;
const sidesByStop = safetyZoneDocument.safetyZonesByStop as Readonly<Record<string, readonly string[]>>;

/**
 * 渋谷で停まる車体の中心（自列車も対向列車も同じ）。玉電ビルの中、車止めの手前に 21 m の車体が収まる位置。停留場の
 * 距離程（0 m）は駅の位置で、車体の中心ではない。そこに中心を止めると、先頭が車止め（−3.5 m）と改札（−6.5 m）を越えて
 * 約7 m 行き過ぎる。計器と扉が 0 m を停まる位置と読んでいたので、車止めまで進んで止まっても「あと 11 m」と出て、
 * 扉の開く範囲も 11 m ずれていた。
 */
export const SHIBUYA_STOP_CENTER_M = shibuyaTerminalDocument.stopDatum.vehicleCenterRouteDistanceM;

/** その向きの電車が停まる、車体の中心の距離程（その向きの島の中心。渋谷は車止めの手前）。 */
export function stopCentreFor(stop: Stop, side: StopSide): number {
  if (stop.id === "shibuya") return SHIBUYA_STOP_CENTER_M;
  const offset = centreOffsets[stop.id];
  return stop.distance + (offset ? (side > 0 ? offset.down : offset.up) : 0);
}

/** 島の両端を、停留場の距離程からの距離 [東の端, 西の端] で持つ停留場。停止位置が島の中心に無い所に使う。 */
const islandEndsByStop = ((safetyZoneDocument.safetyZone as { islandEndsByStop_m?: unknown }).islandEndsByStop_m ?? {}) as Readonly<Record<string, { down: readonly number[]; up: readonly number[] }>>;

export type IslandEnd = "approach" | "depart";
const boardEndByStop = safetyZoneDocument.furniture.nameBoardEndByStop as Readonly<Record<string, string>>;

/**
 * 縞の円柱と停留場名の板を立てる、島の端（approach＝その向きの電車が入ってくる側、depart＝出ていく側）。
 * 書いていない停留場は出ていく側だけ。`both` は両端（三軒茶屋、東急フォトミュージアム 品番02088000793）。
 */
export function nameBoardEndsFor(stop: Stop): readonly IslandEnd[] {
  const end = boardEndByStop[stop.id] ?? "depart";
  if (end === "both") return ["approach", "depart"];
  return [end as IslandEnd];
}

/** 島の長さ（島の端を向きごとに持つ停留場は islandSpanFor から）。 */
export const islandLengthFor = (stop: Stop) => lengthByStop[stop.id] ?? safetyZoneDocument.safetyZone.lengthM.value;

/** その停留場で島の立つ側。 */
export function islandSidesFor(stop: Stop): StopSide[] {
  return (sidesByStop[stop.id] ?? sidesByStop.default).map((direction) => (direction === "down" ? 1 : -1));
}

/** その向きの島の距離程 [from, to]。 */
export function islandSpanFor(stop: Stop, side: StopSide): { from: number; to: number } {
  const ends = islandEndsByStop[stop.id];
  if (ends) {
    const [from, to] = side > 0 ? ends.down : ends.up;
    return { from: stop.distance + from, to: stop.distance + to };
  }
  const centre = stopCentreFor(stop, side);
  const half = islandLengthFor(stop) / 2;
  return { from: centre - half, to: centre + half };
}

/** 島の幅（停留場ごとに測った物が無ければ全線の宣言値）。 */
const widthByStop = safetyZoneDocument.safetyZone.widthByStop_m as Readonly<Record<string, number>>;
export const islandWidthFor = (stop: Stop) => widthByStop[stop.id] ?? safetyZoneDocument.safetyZone.widthM.value;

type TrackSideNotch = { narrowM: number; taperM: number; depthM: number };
const notchByStop = safetyZoneDocument.safetyZone.trackSideNotchByStop as Readonly<Record<string, { down?: TrackSideNotch; up?: TrackSideNotch }>>;

/**
 * その向きの島の、線路の側の縁を引っ込める量の折れ点 [距離程, 引っ込める長さ]（距離程の小さい順）。
 * 大橋の二子玉川行きの島は、電車が出ていく側の端で、線路の側が平板1列ぶん細い（Sassy 0103）。
 */
export function islandInnerSetback(stop: Stop, side: StopSide): Array<readonly [distanceM: number, setbackM: number]> {
  const { from, to } = islandSpanFor(stop, side);
  const notch = notchByStop[stop.id]?.[side > 0 ? "down" : "up"];
  if (!notch) return [[from, 0], [to, 0]];
  const { narrowM, taperM, depthM } = notch;
  return side > 0
    ? [[from, 0], [to - narrowM - taperM, 0], [to - narrowM, depthM], [to, depthM]]
    : [[from, depthM], [from + narrowM, depthM], [from + narrowM + taperM, 0], [to, 0]];
}
