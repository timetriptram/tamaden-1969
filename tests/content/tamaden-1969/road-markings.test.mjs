// 併用軌道の道路の区画線（REF-RTE-ROAD-MARKINGS-1969、roadMarkings1969.ts）。
//
// 寸法が標識令の図の範囲に入ること、車線の境界の破線が走る車の車線と食い違わない
// こと（車が線を踏まない）、線を引かない所（写真で線が無い所・横断歩道・島の横）に
// 線が入らないことを確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

import { STOPS, trackCentreSpacing_m } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { RAIL_HALF_GAUGE_M } from "../../../content/tamaden-1969/runtime/trackGeometry.ts";
import { laneLateralAt } from "../../../content/tamaden-1969/runtime/periodTrafficMotion.ts";
import { ROAD_VEHICLE_ARCHETYPES } from "../../../content/tamaden-1969/runtime/periodRoadVehicles.ts";
import {
  TRACK_BED_HALF_WIDTH_M,
  centreLineSpans,
  crossingAcrossIntersection,
  crossingsFor,
  crosswalkSpan,
  safetyZoneSpan,
  safetyZoneSpanOnSide,
  laneLineDashes,
  laneLineLateralAt,
  laneLineReach,
  stopLineSpans,
  crosswalkBarSpans,
  trackBedEdgeLineLateralAt,
  trackBedEdgeLineSpans,
} from "../../../content/tamaden-1969/runtime/roadMarkings1969.ts";
import markings from "../../../content/tamaden-1969/reference/annotations/REF-RTE-ROAD-MARKINGS-1969.json" with { type: "json" };
import placement from "../../../content/tamaden-1969/data/world/period-traffic-1969.json" with { type: "json" };

const SIDES = [1, -1];
const within = ([a, b], [c, d]) => a >= c - 1e-6 && b <= d + 1e-6;
const overlaps = ([a, b], [c, d]) => a < d - 1e-6 && b > c + 1e-6;
const safetyZoneStops = STOPS.filter((stop) => stop.distance > 0);

test("寸法は標識令の図の範囲に入る", () => {
  const { laneLine, trackBedEdgeLine, stopLine } = markings;
  const inRange = ({ value, legalRange: [lo, hi] }) => value >= lo && value <= hi;
  assert.ok(inRange(laneLine.widthM));
  assert.ok(inRange(laneLine.dashM));
  // 間は線の長さの1.0〜2.0倍。
  assert.ok(laneLine.gapM.value >= laneLine.dashM.value && laneLine.gapM.value <= 2 * laneLine.dashM.value);
  assert.ok(inRange(trackBedEdgeLine.widthM));
  assert.ok(inRange(stopLine.widthM));
});

test("軌道敷の縁は外側のレールから0.61 m（軌道建設規程 第11条）", () => {
  assert.ok(Math.abs(TRACK_BED_HALF_WIDTH_M - (trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M + 0.61)) < 1e-9);
});

test("車線の境界の破線は、走る車の2本の車線のあいだにあり、一番幅の広い車も踏まない", () => {
  const widestHalfM = Math.max(...ROAD_VEHICLE_ARCHETYPES.map((vehicle) => vehicle.dimensions.widthM)) / 2;
  const halfLine = markings.laneLine.widthM.value / 2;
  for (const side of SIDES) {
    const lanes = placement.lanes.filter((lane) => lane.side === side);
    const dashes = laneLineDashes(side);
    assert.ok(dashes.length > 0, `side ${side}`);
    for (const [d0, d1] of dashes) {
      for (let d = d0; d <= d1; d += 0.5) {
        const line = laneLineLateralAt(side, d);
        for (const lane of lanes) {
          assert.ok(Math.abs(line - laneLateralAt(lane, d)) >= widestHalfM + halfLine, `side ${side} ${lane.id} at ${d}`);
        }
        // 線を引くのは、その側の2本の車線がどちらも走っている所だけ。
        for (const lane of lanes) assert.ok(lane.runs.some((run) => d >= run[0] - 1e-6 && d <= run[1] + 1e-6), `${lane.id} not running at ${d}`);
      }
    }
  }
});

test("車道の中央の実線は三軒茶屋の島の南東にだけあり、両方の向きの車が踏まない（東急フォトミュージアム 品番02088000793）", () => {
  const stop = STOPS.find(({ id }) => id === "sangenjaya");
  const spans = centreLineSpans();
  assert.ok(spans.length > 0);
  const widestHalfM = Math.max(...ROAD_VEHICLE_ARCHETYPES.map((vehicle) => vehicle.dimensions.widthM)) / 2;
  const { to, sides } = safetyZoneSpan(stop);
  assert.deepEqual(sides, [1]);
  for (const span of spans) {
    // 写真の読み：複線の中心から破線 8.1 m、中央の実線 11.3 m。
    assert.ok(Math.abs(span.lateral - 11.3) < 0.3, `${span.lateral}`);
    assert.ok(Math.abs(laneLineLateralAt(-1, span.from) - 8.1) < 0.3);
    assert.ok(span.from > stop.distance - 60 && span.to <= to + 30 + 1e-6, `${span.from}–${span.to}`);
    for (const lane of placement.lanes) {
      const lateral = laneLateralAt(lane, (span.from + span.to) / 2);
      assert.ok(Math.abs(lateral - span.lateral) >= widestHalfM + markings.centreLine.widthM.value / 2, lane.id);
      // 左側通行：三軒茶屋ゆきは進む向きに見て中央線の左（正の側）、渋谷ゆきはその反対。
      assert.equal(Math.sign(lateral - span.lateral), lane.side, lane.id);
    }
  }
});

test("三軒茶屋の上り線と歩道のあいだには、軌道敷の縁の線が無い（東急フォトミュージアム 品番02088000778・02088000793）", () => {
  const { from, to } = safetyZoneSpan(STOPS.find(({ id }) => id === "sangenjaya"));
  const beyond = markings.trackBedEdgeLine.beyondSafetyZone_m.value;
  for (const span of trackBedEdgeLineSpans(-1)) assert.ok(!overlaps(span, [from - beyond, to + beyond]), `${span}`);
  assert.ok(trackBedEdgeLineSpans(1).some((span) => overlaps(span, [from - beyond, to + beyond])));
});

test("破線は安全地帯の前後にだけ引き、交差点の側へ長く延ばす", () => {
  const { towardIntersectionM, awayFromIntersectionM } = markings.laneLine;
  assert.ok(towardIntersectionM.value > awayFromIntersectionM.value);
  for (const stop of safetyZoneStops) {
    const [before, after] = laneLineReach(stop);
    // 横断歩道のある停留場では、長い側が横断歩道の側。
    const crosswalk = crosswalkSpan(stop);
    if (crosswalk) assert.equal(crosswalk[0] > stop.distance ? after > before : before > after, true, stop.id);
  }
  for (const side of SIDES) {
    for (const dash of laneLineDashes(side)) {
      const near = safetyZoneStops.some((stop) => {
        const { from, to } = safetyZoneSpan(stop);
        const [before, after] = laneLineReach(stop);
        return within(dash, [from - before, to + after]);
      });
      assert.ok(near, `side ${side} dash ${dash} away from every island`);
    }
  }
});

test("大橋の横断歩道の棒は、レールに掛からず、軌道の中では線路の真ん中と2本の線路のあいだに1本ずつ（Sassy 0112・0114・0115）", () => {
  const ohashi = safetyZoneStops.find((stop) => stop.id === "ohashi");
  const bars = crosswalkBarSpans(ohashi, 14, -13);
  const rails = [-1, 1].flatMap((track) => [-1, 1].map((rail) => (track * trackCentreSpacing_m) / 2 + rail * RAIL_HALF_GAUGE_M));
  for (const bar of bars) {
    assert.ok(bar[0] >= -13 && bar[1] <= 14, "縁石の外へ出ない");
    for (const rail of rails) assert.ok(!overlaps(bar, [rail - 0.05, rail + 0.05]), `棒 ${bar} がレール ${rail} に掛かる`);
  }
  const inTracks = bars.map(([a, b]) => (a + b) / 2).filter((centre) => Math.abs(centre) < TRACK_BED_HALF_WIDTH_M);
  assert.equal(inTracks.length, 3);
  [-trackCentreSpacing_m / 2, 0, trackCentreSpacing_m / 2].forEach((centre, i) => assert.ok(Math.abs(inTracks[i] - centre) < 0.15, `${inTracks[i]}`));
  for (let i = 1; i < bars.length; i += 1) assert.ok(bars[i][0] > bars[i - 1][1], "棒どうしが重ならない");
});

test("停止線は横断歩道の手前にあり、そちらから近づく車線（左側通行）の側に引く", () => {
  let count = 0;
  for (const stop of safetyZoneStops) {
    const crosswalk = crosswalkSpan(stop);
    const lines = stopLineSpans(stop);
    // 写真で停止線が無い停留場（上通、Sassy 0185）には、横断歩道だけを置く。
    const absent = markings.stopLine.absentAt.some((entry) => entry.stop === stop.id);
    assert.equal(lines.length === 0, crosswalk === null || absent, stop.id);
    for (const line of lines) {
      count += 1;
      assert.ok(Math.abs(line.to - line.from - markings.stopLine.widthM.value) < 1e-9);
      // 東（距離程の小さい側）の停止線には下りの車が、西の停止線には上りの車が止まる。
      const setback = line.approachSide > 0 ? crosswalk[0] - line.to : line.from - crosswalk[1];
      assert.ok(setback >= 1 && setback <= 5, `${stop.id} 横断歩道から ${setback} m（標識令の図は1〜5 m）`);
      // 停止線の引いてある側に、島は無い（電車と車の前に島の端が来ない）。
      const island = safetyZoneSpanOnSide(stop, line.approachSide);
      if (island) assert.ok(!overlaps([line.from, line.to], [island.from, island.to]), `${stop.id} の停止線が島に掛かる`);
      // 横は近づく側の縁石から道路の中央まで：近づく側の軌道は横切り、走り去る側には入らない（Sassy 0114）。
      const [l0, l1] = line.lateral;
      const outer = line.approachSide > 0 ? l1 : -l0;
      assert.equal(line.approachSide > 0 ? l0 : l1, 0, stop.id);
      assert.ok(outer > trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M, `${stop.id} reaches past the approach track`);
    }
    assert.equal(new Set(lines.map((line) => line.approachSide)).size, lines.length, stop.id);
  }
  assert.ok(count > 0);
});

test("大橋の軌道敷の縁の線は、北の側の横断歩道の西にだけあり、軌道敷より外を通る（Sassy 0114・0115）", () => {
  const ohashi = safetyZoneStops.find((stop) => stop.id === "ohashi");
  const [near, far] = crosswalkSpan(ohashi);
  // 0115：横断歩道の東の約55 m、南の側に線は無い。
  for (const span of trackBedEdgeLineSpans(1)) assert.ok(!overlaps(span, [near - 55, near]), `南の側 ${span}`);
  // 0114：西の停止線から約55 m、北の側に続く。
  const north = trackBedEdgeLineSpans(-1).find((span) => overlaps(span, [far + 5, far + 45]));
  assert.ok(north && north[0] < far + 5 && north[1] > far + 45, `北の側 ${north}`);
  const lateral = -trackBedEdgeLineLateralAt(-1, far + 20);
  assert.ok(lateral > 3.33 && lateral < 3.5, `${lateral} m（写真 3.33〜3.50 m）`);
});

test("破線は、写真で線が無い所と横断歩道・停止線の上に入らない", () => {
  const clear = markings.laneLine.clearOfCrosswalkM;
  const cuts = [
    ...markings.laneLine.withoutLine.map(({ fromM, toM }) => [fromM, toM]),
    ...safetyZoneStops.flatMap(crossingsFor).flatMap(({ span: [a, b], stopLines }) => [[a - clear, b + clear], ...stopLines.map(({ from, to }) => [from - clear, to + clear])]),
  ];
  for (const side of SIDES) {
    for (const dash of laneLineDashes(side)) {
      for (const cut of cuts) assert.ok(!overlaps(dash, cut), `side ${side} dash ${dash} in ${cut}`);
    }
  }
});

test("軌道敷の縁の実線は、島の立つ側では島の横に入らず、横断歩道も横切らず、島の前後の範囲に収まる", () => {
  const beyond = markings.trackBedEdgeLine.beyondSafetyZone_m.value;
  for (const side of SIDES) {
    const spans = trackBedEdgeLineSpans(side);
    assert.ok(spans.length > 0);
    for (const span of spans) {
      const around = safetyZoneStops.some((stop) => {
        const island = safetyZoneSpan(stop);
        return within(span, [island.from - beyond, island.to + beyond]) || overlaps(span, [island.from - beyond, island.to + beyond]);
      });
      assert.ok(around, `side ${side} ${span} not near an island`);
      for (const stop of safetyZoneStops) {
        const island = safetyZoneSpanOnSide(stop, side);
        if (island) assert.ok(!overlaps(span, [island.from, island.to]), `side ${side} ${span} beside the ${stop.id} island`);
        for (const crossing of crossingsFor(stop)) {
          assert.ok(!overlaps(span, crossing.span), `side ${side} ${span} over a ${stop.id} crosswalk`);
          for (const line of crossing.stopLines) assert.ok(!overlaps(span, [line.from, line.to]), `side ${side} ${span} over a ${stop.id} stop line`);
        }
      }
    }
  }
});

test("玉電池尻：交差点の向こう側にも横断歩道があり、停止線はその先で渋谷行きの軌道を横切る（『よみがえる玉電』1968年2月）", () => {
  const ikejiri = STOPS.find((stop) => stop.id === "tamaden-ikejiri");
  const first = crosswalkSpan(ikejiri);
  const { span, stopLines: [stopLine] } = crossingAcrossIntersection(ikejiri);
  // 1971年の空中写真で約2,124〜2,129 m、1968年の写真で中心が約2,117〜2,126 m。
  assert.ok(span[0] >= 2115 && span[1] <= 2129, `${span}`);
  // 太子堂道の口（2,107.96 m〜）をはさんで、島の端の横断歩道とは重ならない。
  assert.ok(span[0] - first[1] > 8, `2本のあいだ ${span[0] - first[1]} m`);
  // 渋谷へ向かう車と電車（距離程の減る向き）が、横断歩道の手前で止まる側。
  assert.ok(stopLine.from > span[1]);
  assert.equal(stopLine.approachSide, -1);
  const upTrack = -trackCentreSpacing_m / 2;
  assert.ok(stopLine.lateral[0] < upTrack - RAIL_HALF_GAUGE_M && stopLine.lateral[1] > upTrack + RAIL_HALF_GAUGE_M);
  // 縁の線だけの横断歩道は、写真と8ミリで確かめた玉電池尻だけ。大橋（Sassy 0112）ははしご型。
  assert.ok(crossingsFor(ikejiri).every(({ bars }) => !bars));
  assert.ok(crossingsFor(STOPS.find((stop) => stop.id === "ohashi")).every(({ bars }) => bars));
});

test("破線は、車線が横へ寄る所でも1本につながり、幅が変わらない", async () => {
  installFakeDom();
  const { roadPaintStrip } = await loadRuntime("routeBed.ts");
  const width = markings.laneLine.widthM.value;
  for (const side of SIDES) {
    for (const [d0, d1] of laneLineDashes(side)) {
      const dl = roadPaintStrip(d0, d1, (d) => laneLineLateralAt(side, d), width).getAttribute("routeDL");
      // 距離程ごとの横の範囲。割り目の両側で違えば、範囲が線の幅より広くなる。
      const spans = new Map();
      for (let i = 0; i < dl.count; i += 1) {
        const key = dl.getX(i).toFixed(3);
        const [lo, hi] = spans.get(key) ?? [Infinity, -Infinity];
        spans.set(key, [Math.min(lo, dl.getY(i)), Math.max(hi, dl.getY(i))]);
      }
      for (const [d, [lo, hi]] of spans) assert.ok(Math.abs(hi - lo - width) < 1e-4, `side ${side} ${d} m：${hi - lo}`);
    }
  }
});
