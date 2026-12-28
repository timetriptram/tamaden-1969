import assert from "node:assert/strict";
import test from "node:test";

import ohashiWorld from "../../../content/tamaden-1969/data/world/uemichi-ohashi-world-rec3.json" with { type: "json" };
import safetyZones from "../../../content/tamaden-1969/data/world/safety-zone-1969.json" with { type: "json" };
import { canOpenDoors } from "../../../content/tamaden-1969/runtime/doorControl.ts";
import { crosswalkSpan } from "../../../content/tamaden-1969/runtime/roadMarkings1969.ts";
import { DOWN, UP, nextStopFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { islandInnerSetback, islandSidesFor, islandSpanFor, islandWidthFor, nameBoardEndsFor, stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { sampleDepotTrack } from "../../../content/tamaden-1969/runtime/sites/ohashiDepotTracks.ts";
import { routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { STOPS } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

const islandStops = STOPS.filter((stop) => stop.distance > 0);

/** デハ200 の全長（工芸ニュース 1955）。 */
const DEHA200_LENGTH_M = 21.3;

test("停止位置に停まったデハ200 は全長が島に収まり、横断歩道は停留場ごとの間だけ離れる", () => {
  for (const stop of islandStops) {
    const crosswalk = crosswalkSpan(stop);
    const gap = safetyZones.crosswalk.gapFromSafetyZoneEndByStop_m[stop.id] ?? safetyZones.crosswalk.gapFromSafetyZoneEnd_m;
    for (const side of islandSidesFor(stop)) {
      const island = islandSpanFor(stop, side);
      const centre = stopCentreFor(stop, side);
      assert.ok(centre - DEHA200_LENGTH_M / 2 >= island.from && centre + DEHA200_LENGTH_M / 2 <= island.to, `${stop.id} ${side}`);
      if (!crosswalk) continue;
      const clear = Math.max(crosswalk[0] - island.to, island.from - crosswalk[1]);
      assert.ok(clear >= gap - 1e-9, `${stop.id} ${side}：島と横断歩道のあいだ ${clear} m`);
    }
  }
});

test("大橋の島は横断歩道をはさんで前後にずれる：渋谷行きは東、二子玉川行きは西（Sassy 0114・0115・0123）", () => {
  const ohashi = STOPS.find((stop) => stop.id === "ohashi");
  const crosswalk = crosswalkSpan(ohashi);
  const up = islandSpanFor(ohashi, UP);
  const down = islandSpanFor(ohashi, DOWN);
  assert.ok(up.to < crosswalk[0], "渋谷行きの島は横断歩道の東（距離程の小さい側）");
  assert.ok(down.from > crosswalk[1], "二子玉川行きの島は横断歩道の西");
  // 上通のほかの停留場は、2つの島が同じ距離程に横に並ぶ。
  for (const stop of islandStops.filter((candidate) => !["ohashi", "uemichi"].includes(candidate.id))) {
    assert.equal(stopCentreFor(stop, DOWN), stopCentreFor(stop, UP), stop.id);
  }
});

test("上通の2つの島は前後にずれ、どちらも横断歩道の渋谷側に立つ：渋谷行きが渋谷寄り（泉麻人 1969-05-10、Sassy 0185）", () => {
  const uemichi = STOPS.find((stop) => stop.id === "uemichi");
  const up = islandSpanFor(uemichi, UP);
  const down = islandSpanFor(uemichi, DOWN);
  assert.ok(up.to < down.from, "2つの島は横に並ばない");
  assert.ok(down.to < crosswalkSpan(uemichi)[0], "二子玉川行きの島は横断歩道の手前で終わる");
  assert.ok(canOpenDoors(0, stopCentreFor(uemichi, DOWN)) && canOpenDoors(0, stopCentreFor(uemichi, UP)));
});

test("大橋の島：横断歩道のすぐ際から始まり、二子玉川行きの方が長く、その西の端は線路の側が細い（空中写真 MKT666X、Sassy 0103・0112・0114）", () => {
  const ohashi = STOPS.find((stop) => stop.id === "ohashi");
  const crosswalk = crosswalkSpan(ohashi);
  const up = islandSpanFor(ohashi, UP);
  const down = islandSpanFor(ohashi, DOWN);
  for (const gap of [crosswalk[0] - up.to, down.from - crosswalk[1]]) assert.ok(gap >= 0.4 && gap <= 0.9, `横断歩道との間 ${gap} m（写真 0.4〜0.9 m）`);
  assert.ok(up.to - up.from >= 31 && up.to - up.from <= 37, `渋谷行き ${up.to - up.from} m（1966年 33〜34 m、±3 m）`);
  assert.ok(down.to - down.from >= 33 && down.to - down.from <= 39, `二子玉川行き ${down.to - down.from} m（1966年 約36 m、±3 m）`);
  // 平板3列と縁石2本（0103）。切り欠きは二子玉川行きの島の西の端にだけあり、平板1列ぶん。
  const setbacks = islandInnerSetback(ohashi, DOWN);
  assert.equal(setbacks[0][1], 0);
  assert.equal(setbacks.at(-1)[0], down.to);
  assert.ok(Math.abs(setbacks.at(-1)[1] - 0.3) < 0.05);
  assert.ok(islandInnerSetback(ohashi, UP).every(([, setback]) => setback === 0));
  assert.ok(islandWidthFor(ohashi) - 2 * safetyZones.safetyZone.kerbWidthM - setbacks.at(-1)[1] > 0.5, "細い所にも平板2列が残る");
  // 渡り線の分かれる所（二子玉川行きの線の側の端）が、斜めの所の近く（写真の読みは ±3 m）。
  const crossoverEnd = sampleDepotTrack(ohashiWorld.landmarks.depot.tracks.find(({ id }) => id === "crossover"), 1).at(-1);
  const joinM = routeReferenceFor(crossoverEnd.x, crossoverEnd.z).distanceM;
  assert.ok(setbacks[1][0] - 3 <= joinM && setbacks[2][0] + 3 >= joinM, `斜めの所 ${setbacks[1][0]}〜${setbacks[2][0]} m、渡り線の端 ${joinM} m`);
});

test("三宿の島：渋谷側の端は上下でそろい、どちらも30 m より長く、渋谷行きの方が長い（空中写真 MKT666X、東急フォトミュージアム 02088000796）", () => {
  const mishuku = STOPS.find((stop) => stop.id === "mishuku");
  const up = islandSpanFor(mishuku, UP);
  const down = islandSpanFor(mishuku, DOWN);
  assert.ok(Math.abs(up.from - down.from) <= 4, "渋谷側の端（0796 で ±4 m）");
  const upLength = up.to - up.from;
  const downLength = down.to - down.from;
  assert.ok(upLength >= 55 && upLength <= 65, `渋谷行き ${upLength} m（1966年 58〜64 m、±5 m）`);
  assert.ok(downLength >= 50 && downLength < upLength, `三軒茶屋行き ${downLength} m（1966年 45〜49 m、0796 で約53 m 以上、±5 m）`);
  // 0796 の107号は、出ていく側（渋谷側）の端に前面を寄せて停まる。
  const front = stopCentreFor(mishuku, UP) - DEHA200_LENGTH_M / 2;
  assert.ok(front - up.from < 12, `渋谷側の端から前面まで ${front - up.from} m`);
});

test("玉電池尻の島：三軒茶屋側の端は上下でそろい、三軒茶屋行きの方が渋谷側へ長い（空中写真 MKT666X、8ミリ）", () => {
  const ikejiri = STOPS.find((stop) => stop.id === "tamaden-ikejiri");
  const up = islandSpanFor(ikejiri, UP);
  const down = islandSpanFor(ikejiri, DOWN);
  assert.ok(Math.abs(up.to - down.to) <= 3, "三軒茶屋側の端（8ミリで ±3 m）");
  assert.ok(Math.abs(up.from - 2060) <= 5, `渋谷行きの渋谷側の端 ${up.from} m（1966年 約2,060 m、±5 m）`);
  assert.ok(Math.abs(down.from - 2033) <= 5, `三軒茶屋行きの渋谷側の端 ${down.from} m（1966年 約2,033 m、±5 m）`);
  // 8ミリでは、島の端のすぐ先（1〜3 m）を横断歩道の縁が通る。横断歩道は1971年の空中写真で約2,102〜2,107 m。
  const [near, far] = crosswalkSpan(ikejiri);
  assert.ok(near - up.to >= 1 && near - up.to <= 3, `端から横断歩道まで ${near - up.to} m`);
  assert.ok(Math.abs(near - 2102) <= 3 && Math.abs(far - 2107) <= 3, `横断歩道 ${near}〜${far} m`);
});

test("電車は、向きごとにその向きの島を次の停留場として目指し、どちらの島でも戸が開く", () => {
  const ohashi = STOPS.find((stop) => stop.id === "ohashi");
  const downCentre = stopCentreFor(ohashi, DOWN);
  const upCentre = stopCentreFor(ohashi, UP);
  // 下りは、渋谷行きの島の横を過ぎても、まだ大橋が次の停留場（二子玉川行きの島は先にある）。
  assert.equal(nextStopFor(upCentre, DOWN).id, "ohashi");
  assert.notEqual(nextStopFor(downCentre + 10, DOWN).id, "ohashi");
  // 上りは、二子玉川行きの島の横を過ぎても、まだ大橋が次の停留場。
  assert.equal(nextStopFor(downCentre, UP).id, "ohashi");
  assert.notEqual(nextStopFor(upCentre - 10, UP).id, "ohashi");
  assert.ok(canOpenDoors(0, downCentre) && canOpenDoors(0, upCentre));
  // 2つの島のあいだ（横断歩道の上）では、戸は開かない。
  assert.equal(canOpenDoors(0, ohashi.distance), false);
});

test("縞の円柱と名板の端：三軒茶屋は両端（東急 0793）、大橋は入ってくる側（Sassy 0114・0112）、三宿は入ってくる側（東急 0796）", () => {
  const endsOf = (id) => [...nameBoardEndsFor(STOPS.find((stop) => stop.id === id))].sort();
  assert.deepEqual(endsOf("sangenjaya"), ["approach", "depart"]);
  assert.deepEqual(endsOf("ohashi"), ["approach"]);
  assert.deepEqual(endsOf("mishuku"), ["approach"]);
});

test("三軒茶屋の円柱と名板：南西の箱は幅の約5倍・円柱の約1.9倍の高さ、北東の箱はそれより低い（東急 0793 の画素の比）", () => {
  const { bollard, approach, depart } = safetyZones.furniture.endFurnitureByStop.sangenjaya;
  const near = (value, expected) => assert.ok(Math.abs(value / expected - 1) <= 0.1, `${value} は ${expected} の±1割の外`);
  // 0793 の手前（南西）：円柱 222 × 190、箱 85 × 415 画素。
  near(bollard.heightM / bollard.diameterM, 190 / 222);
  near(depart.nameBox.widthM / bollard.diameterM, 85 / 222);
  near(depart.nameBox.heightM / bollard.diameterM, 415 / 222);
  // 0793 の奥（北東）：円柱の幅 375、箱の高さ 620（拡大の画素）。
  near(approach.nameBox.heightM / bollard.diameterM, 620 / 375);
  assert.ok(approach.nameBox.heightM < depart.nameBox.heightM);
  // 円い台は島の端の丸みなので、島の幅を越えない。
  assert.ok(approach.roundBase.diameterM <= safetyZones.safetyZone.widthM.value);
});
