// 併用軌道の道路の区画線（1969年、2026-11-02）。
//
// 寸法と範囲の正本は `reference/annotations/REF-RTE-ROAD-MARKINGS-1969.json`。
// 寸法は道路標識、区画線及び道路標示に関する命令の図の範囲から選び、位置は走る車と
// 同じ式から引く：
//   - 車線の境界の破線は、各側の内側と外側の車線の中心のちょうど間。島の横で車線を
//     外へ寄せる量（safetyZoneBulgeAt）も同じに足すので、車が線を踏まない。引くのは安全地帯の
//     前後（交差点の側を長く）で、2本の車線がどちらも走る所だけ。写真で線が無いと分かる所
//     （大坂、0113）と横断歩道の前後は外す。
//   - 軌道敷の縁（外側のレールから0.61 m、軌道建設規程 第11条）の実線は、安全地帯の
//     ある停留場ごとに、島の両端の先まで（長さは宣言値）。島が立っている間は引かない。
//   - 停止線は横断歩道の島の側（Sassy 0115・0112）。そちらから横断歩道へ近づく車線と
//     軌道を、縁石から道路の中央（2本の軌道のあいだ）まで横切る。大橋は反対の側にもある（0114）。
// 横断歩道と停止線の位置もここで決め、安全地帯（safetyZones.ts）が塗る。
//
// ここは純関数だけを持つ（描くのは TrainSimulator、確かめるのは test）。
import markingsDocument from "../reference/annotations/REF-RTE-ROAD-MARKINGS-1969.json" with { type: "json" };
import safetyZoneDocument from "../data/world/safety-zone-1969.json" with { type: "json" };
import periodTraffic from "../data/world/period-traffic-1969.json" with { type: "json" };
import { axisKerbsAt } from "./axisKerbs.ts";
import { laneLateralAt, type TrafficSide } from "./periodTrafficMotion.ts";
import { islandSidesFor, islandSpanFor } from "./safetyZoneLayout.ts";
import { STOPS, trackCentreSpacing_m } from "./tamadenRoute.ts";
import { EMBEDDED_PAVING, RAIL_HALF_GAUGE_M } from "./trackGeometry.ts";

export const ROAD_MARKINGS_SOURCE_ID = markingsDocument.id;

type Span = readonly [number, number];
type Stop = Readonly<{ id: string; distance: number }>;

const LANE_LINE = markingsDocument.laneLine;
const EDGE_LINE = markingsDocument.trackBedEdgeLine;
const STOP_LINE = markingsDocument.stopLine;

/** 軌道中心から軌道敷の縁まで（併用軌道の舗装の縁、外側のレールから0.61 m）。 */
export const TRACK_BED_HALF_WIDTH_M = trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;

/**
 * 停留場の島の距離程 [from, to] と、島の立つ側（+1 は下り＝距離程の増える向きの左）。
 * 島が向きごとに前後にずれる停留場（大橋）では、from〜to は2つの島を合わせた範囲。
 * 1つの島の範囲は safetyZoneSpanOnSide。
 */
export function safetyZoneSpan(stop: Stop) {
  const sides = islandSidesFor(stop) as TrafficSide[];
  const spans = sides.map((side) => islandSpanFor(stop, side));
  return {
    from: Math.min(...spans.map((span) => span.from)),
    to: Math.max(...spans.map((span) => span.to)),
    sides,
  };
}

/** その側の島の距離程 [from, to]。その側に島の無い停留場は null。 */
export function safetyZoneSpanOnSide(stop: Stop, side: TrafficSide) {
  return islandSidesFor(stop).includes(side) ? islandSpanFor(stop, side) : null;
}

/** 停留場の横断歩道の距離程 [near, far]。置かない停留場は null。 */
export function crosswalkSpan(stop: Stop): Span | null {
  const crosswalk = safetyZoneDocument.crosswalk;
  const end = (crosswalk.endByStop as Record<string, { end: number }>)[stop.id]?.end ?? 1;
  if (end === 0) return null;
  const width = (crosswalk.widthByStop_m as Record<string, number>)[stop.id] ?? crosswalk.widthM;
  // 島のあいだに横断歩道がある停留場（大橋）は、停留場の距離程からの距離で中心を決める。
  const centreOffset = (crosswalk.centreOffsetByStop_m as Record<string, number>)[stop.id];
  if (centreOffset !== undefined) {
    const centre = stop.distance + centreOffset;
    return [centre - width / 2, centre + width / 2];
  }
  const { from, to } = safetyZoneSpan(stop);
  const gapByStop = ((crosswalk as { gapFromSafetyZoneEndByStop_m?: unknown }).gapFromSafetyZoneEndByStop_m ?? {}) as Record<string, number>;
  const gap = gapByStop[stop.id] ?? crosswalk.gapFromSafetyZoneEnd_m;
  const near = end > 0 ? to + gap : from - gap - width;
  return [near, near + width];
}

/** 停止線。距離程 [from, to] と、横断歩道へ近づく車の向き（+1 は距離程の増える向きに走る下りの車線の側）。 */
export type StopLine = { from: number; to: number; approachSide: TrafficSide; lateral: Span };

/** 停止線の横の範囲を付ける：近づく側の縁石の0.3 m内（横断歩道と同じ）から道路の中央まで。縁石の表が無い所は11 m。 */
function stopLineAt(from: number, to: number, approachSide: TrafficSide): StopLine {
  const kerbs = axisKerbsAt((from + to) / 2) ?? { leftM: 11, rightM: 11 };
  const kerb = approachSide > 0 ? kerbs.leftM - 0.3 : -(kerbs.rightM - 0.3);
  return { from, to, approachSide, lateral: [Math.min(kerb, 0), Math.max(kerb, 0)] };
}

/**
 * 横断歩道の横棒の、横の範囲 [from, to]（left は + の側の端、right は − の側の端）。
 * ふつうは縁石から縁石まで等間隔に並べ、レールの所は描く側が抜く。写真で並びを読んだ停留場（大橋、
 * Sassy 0112・0114・0115）では、軌道の中は `inTracks_m` を中心に1本ずつ、その外は
 * `outsideFrom_m` から縁石へ等間隔に並べ、棒がレールに掛からない。
 */
export function crosswalkBarSpans(stop: Stop, left: number, right: number): Span[] {
  const { barWidthM: width, barGapM: gap, barLayoutByStop } = safetyZoneDocument.crosswalk;
  const pitch = width + gap;
  const layout = (barLayoutByStop as Record<string, { inTracks_m: number[]; outsideFrom_m: number }>)[stop.id];
  if (!layout) {
    const usable = left - right;
    const count = Math.floor((usable + gap) / pitch);
    const start = right + (usable - (count * pitch - gap)) / 2;
    return Array.from({ length: count }, (_, i) => [start + i * pitch, start + i * pitch + width] as Span);
  }
  const bars = layout.inTracks_m.map((centre) => [centre - width / 2, centre + width / 2] as Span);
  for (let from = layout.outsideFrom_m; from + width <= left; from += pitch) bars.push([from, from + width]);
  for (let from = layout.outsideFrom_m; from + width <= -right; from += pitch) bars.push([-from - width, -from]);
  return bars.sort((a, b) => a[0] - b[0]);
}

/**
 * 停留場の停止線。横の範囲は、近づく側の縁石から道路の中央（軌道中心、横位置0）まで。近づく側の
 * 軌道は横切り、走り去る側の軌道には引かない（Sassy 0114。標識令の停止線の図も、縁石から道路の
 * 中央まで）。横断歩道の島の側に1本。反対の側にも写真で読めた停留場（大橋、`otherSideByStop`）は2本。
 * 横断歩道を置かない停留場と、写真で停止線が無い停留場（上通、`absentAt`）は空。
 */
export function stopLineSpans(stop: Stop): StopLine[] {
  const crosswalk = crosswalkSpan(stop);
  if (!crosswalk || STOP_LINE.absentAt.some((entry) => entry.stop === stop.id)) return [];
  const width = STOP_LINE.widthM.value;
  // 停止線は横断歩道の島の側。島が横断歩道より先（距離程の大きい側）なら、そちらから
  // 来る車は距離程の減る向きに走る（左側通行なので上りの車線）。大橋は横断歩道の両側に島があり、
  // 東の側（Sassy 0115・0123、下りの車線）を先に、西の側（0114、上りの車線）を後に並べる。
  const first: TrafficSide = safetyZoneSpan(stop).from >= crosswalk[1] ? -1 : 1;
  const line = (approachSide: TrafficSide, setback: number): StopLine => {
    const [from, to] = approachSide < 0
      ? [crosswalk[1] + setback, crosswalk[1] + setback + width]
      : [crosswalk[0] - setback - width, crosswalk[0] - setback];
    return stopLineAt(from, to, approachSide);
  };
  const lines = [line(first, STOP_LINE.setbackFromCrosswalk_m.value)];
  const other = (STOP_LINE.otherSideByStop as Record<string, { setbackFromCrosswalk_m: number }>)[stop.id];
  if (other) lines.push(line(first > 0 ? -1 : 1, other.setbackFromCrosswalk_m));
  return lines;
}

type Crossing = Readonly<{ span: Span; bars: boolean; stopLines: StopLine[] }>;

/**
 * 停留場の交差点の向こう側にもう1本ある横断歩道と、その先の停止線（玉電池尻、1968年2月の写真）。
 * 停止線は横断歩道の外側（島と反対の側）で、交差点へ入ってくる車線と軌道に引く。無い停留場は null。
 */
export function crossingAcrossIntersection(stop: Stop): Crossing | null {
  const across = (safetyZoneDocument.crosswalk.acrossIntersectionByStop as Record<string, { centreOffsetM: number; stopLineSetbackM: number }>)[stop.id];
  if (!across) return null;
  const half = safetyZoneDocument.crosswalk.widthM / 2;
  const centre = stop.distance + across.centreOffsetM;
  const span: Span = [centre - half, centre + half];
  const outward: TrafficSide = across.centreOffsetM > 0 ? 1 : -1;
  const near = centre + outward * (half + across.stopLineSetbackM);
  const far = near + outward * STOP_LINE.widthM.value;
  return { span, bars: hasBars(stop), stopLines: [stopLineAt(Math.min(near, far), Math.max(near, far), outward > 0 ? -1 : 1)] };
}

/** 縁の線の間に横棒を引く停留場か（玉電池尻は縁の線2本だけ）。 */
const hasBars = (stop: Stop) => !(safetyZoneDocument.crosswalk.withoutBarsByStop as readonly string[]).includes(stop.id);

/** 停留場の横断歩道と停止線のすべて（島の端の先と、あれば交差点の向こう側）。 */
export function crossingsFor(stop: Stop): Crossing[] {
  const span = crosswalkSpan(stop);
  const across = crossingAcrossIntersection(stop);
  return [...(span ? [{ span, bars: hasBars(stop), stopLines: stopLineSpans(stop) }] : []), ...(across ? [across] : [])];
}

/** 横断歩道と停止線の距離程（ほかの線を抜く所）。 */
function crossingCuts(margin: number): Span[] {
  return SAFETY_ZONE_STOPS.flatMap(crossingsFor).flatMap(({ span, stopLines }): Span[] => [
    [span[0] - margin, span[1] + margin],
    ...stopLines.map((line): Span => [line.from - margin, line.to + margin]),
  ]);
}

/** 安全地帯のある停留場（渋谷は島が無い）。 */
const SAFETY_ZONE_STOPS = STOPS.filter((stop) => stop.distance > 0);

/** spans から cuts を抜いた区間（どちらも距離程の小さい順でなくてよい）。 */
function subtract(spans: readonly Span[], cuts: readonly Span[]): Span[] {
  let out: Span[] = [...spans];
  for (const [c0, c1] of cuts) {
    out = out.flatMap(([a, b]): Span[] => {
      if (c1 <= a || c0 >= b) return [[a, b]];
      return ([[a, Math.min(b, c0)], [Math.max(a, c1), b]] as Span[]).filter(([x, y]) => y - x > 1e-6);
    });
  }
  return out.sort((p, q) => p[0] - q[0]);
}

function intersect(a: readonly Span[], b: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const [a0, a1] of a) for (const [b0, b1] of b) {
    const from = Math.max(a0, b0);
    const to = Math.min(a1, b1);
    if (to > from) out.push([from, to]);
  }
  return out.sort((p, q) => p[0] - q[0]);
}

const lanesOnSide = (side: TrafficSide) => periodTraffic.lanes.filter((lane) => lane.side === side).sort((p, q) => p.index - q.index);

/** 車線の境界の破線の中心の、軌道中心からの横位置（符号つき）。 */
export function laneLineLateralAt(side: TrafficSide, distanceM: number) {
  const [inner, outer] = lanesOnSide(side);
  return ((laneLateralAt(inner, distanceM) ?? 0) + (laneLateralAt(outer, distanceM) ?? 0)) / 2;
}

/**
 * 車道の中央の実線の、軌道中心からの横位置と区間。両方の向きの車が軌道の同じ側を走る所
 * （三軒茶屋の停留場のあたり、東急フォトミュージアム 品番02088000793）にだけ引く。ほかでは軌道が両方の向きを分けている。
 * 区間は車線の境界の破線と同じ。
 */
export function centreLineSpans(): Array<{ from: number; to: number; lateral: number }> {
  const [out] = lanesOnSide(1);
  const [inward] = lanesOnSide(-1);
  return intersect(laneLineSpans(1), laneLineSpans(-1)).flatMap(([from, to]) => {
    const [a, b] = [laneLateralAt(out, (from + to) / 2), laneLateralAt(inward, (from + to) / 2)];
    return a !== null && b !== null && a * b > 0 ? [{ from, to, lateral: (a + b) / 2 }] : [];
  });
}

/**
 * 島の交差点の側（+1 は距離程の増える側）。横断歩道のある側で、横断歩道の無い
 * 停留場は intersectionSideByStop から引く。
 */
export function intersectionSide(stop: Stop): 1 | -1 {
  const override = (LANE_LINE.intersectionSideByStop as Record<string, { side: number }>)[stop.id];
  if (override) return override.side > 0 ? 1 : -1;
  const end = (safetyZoneDocument.crosswalk.endByStop as Record<string, { end: number }>)[stop.id]?.end ?? 1;
  return end < 0 ? -1 : 1;
}

/** 島の端から、距離程の小さい側へ before m、大きい側へ after m 先までの区間。重なった所はまとめる。 */
function aroundSafetyZones(reach: (stop: Stop) => readonly [before: number, after: number]): Span[] {
  const merged: Span[] = [];
  const spans = SAFETY_ZONE_STOPS.map((stop) => {
    const { from, to } = safetyZoneSpan(stop);
    const [before, after] = reach(stop);
    return [from - before, to + after] as Span;
  });
  for (const [a, b] of spans.sort((p, q) => p[0] - q[0])) {
    const last = merged.at(-1);
    if (last && a <= last[1]) merged[merged.length - 1] = [last[0], Math.max(last[1], b)];
    else merged.push([a, b]);
  }
  return merged;
}

/** 破線を島の端から延ばす長さ [距離程の小さい側, 大きい側]。交差点の側を長くする。 */
export function laneLineReach(stop: Stop): readonly [number, number] {
  const toward = LANE_LINE.towardIntersectionM.value;
  const away = LANE_LINE.awayFromIntersectionM.value;
  return intersectionSide(stop) > 0 ? [away, toward] : [toward, away];
}

/** 車線の境界の破線を引く区間（線の切れ目は含まない）。 */
export function laneLineSpans(side: TrafficSide): Span[] {
  const [inner, outer] = lanesOnSide(side);
  const both = intersect(intersect(inner.runs as unknown as Span[], outer.runs as unknown as Span[]), aroundSafetyZones(laneLineReach));
  const cuts: Span[] = [
    ...LANE_LINE.withoutLine.map(({ fromM, toM }) => [fromM, toM] as Span),
    ...crossingCuts(LANE_LINE.clearOfCrosswalkM),
  ];
  return subtract(both, cuts);
}

/**
 * 破線の1本ずつの距離程 [d0, d1]。線と間の並びは距離程0から数えて両側でそろえ、
 * 区間の端で切れた短い線（線の長さの半分未満）は描かない。
 */
export function laneLineDashes(side: TrafficSide): Span[] {
  const dash = LANE_LINE.dashM.value;
  const period = dash + LANE_LINE.gapM.value;
  const out: Span[] = [];
  for (const [from, to] of laneLineSpans(side)) {
    for (let start = Math.floor(from / period) * period; start < to; start += period) {
      const d0 = Math.max(from, start);
      const d1 = Math.min(to, start + dash);
      if (d1 - d0 >= dash / 2) out.push([d0, d1]);
    }
  }
  return out;
}

/** 軌道敷の縁の実線を、写真で読んだとおりに置く停留場。距離は停留場の距離程から（m）。 */
type EdgeLineReading = { side: "down" | "up"; from_m: number; to_m: number; line?: false; centreFromRouteM?: number };
const EDGE_LINE_READINGS = SAFETY_ZONE_STOPS.flatMap((stop) =>
  ((EDGE_LINE.readByStop as unknown as Record<string, EdgeLineReading[]>)[stop.id] ?? []).map((reading) => ({
    ...reading, side: (reading.side === "down" ? 1 : -1) as TrafficSide, from: stop.distance + reading.from_m, to: stop.distance + reading.to_m,
  })));

/** 軌道敷の縁の実線の中心の、軌道中心からの横位置（符号つき）。写真で読んだ所のほかは、軌道敷の縁のすぐ外。 */
export function trackBedEdgeLineLateralAt(side: TrafficSide, distanceM: number) {
  const reading = EDGE_LINE_READINGS.find((item) => item.side === side && item.centreFromRouteM && distanceM >= item.from && distanceM <= item.to);
  return side * (reading?.centreFromRouteM ?? TRACK_BED_HALF_WIDTH_M + EDGE_LINE.widthM.value / 2);
}

/** 軌道敷の縁の実線の区間（side ごと）。島の前後に引き、島の横・横断歩道・停止線の上と、写真で無いと分かる側（absentAt・readByStop）は抜く。 */
export function trackBedEdgeLineSpans(side: TrafficSide): Span[] {
  const cuts: Span[] = crossingCuts(0);
  for (const reading of EDGE_LINE_READINGS) if (reading.side === side && reading.line === false) cuts.push([reading.from, reading.to]);
  for (const stop of SAFETY_ZONE_STOPS) {
    const island = safetyZoneSpanOnSide(stop, side);
    if (island) cuts.push([island.from, island.to]);
    if (EDGE_LINE.absentAt.some((entry) => entry.stop === stop.id && entry.side === side)) {
      const { from, to } = safetyZoneSpan(stop);
      cuts.push([from - EDGE_LINE.beyondSafetyZone_m.value, to + EDGE_LINE.beyondSafetyZone_m.value]);
    }
  }
  return subtract(aroundSafetyZones(() => [EDGE_LINE.beyondSafetyZone_m.value, EDGE_LINE.beyondSafetyZone_m.value]), cuts).filter(([a, b]) => b - a >= 2);
}

export const CENTRE_LINE_WIDTH_M = markingsDocument.centreLine.widthM.value;
export const LANE_LINE_WIDTH_M = LANE_LINE.widthM.value;
export const TRACK_BED_EDGE_LINE_WIDTH_M = EDGE_LINE.widthM.value;
