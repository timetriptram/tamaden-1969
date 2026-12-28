// 2025年版のマークシティ西口の坂（sites/markCityWestRamp2025.ts）。
//
// 坂の中心線は OSM の写しなので、描いている OSM のタイルの道と同じ点であること。
// 床の高さは、宣言した上りはじめ・上りきりを通り、途中で段にならず、駐車場法施行令
// 第8条の車路の勾配（17%以下）に収まること。
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { loadRuntime } from "./runtimeModule.mjs";

const {
  MARK_CITY_WEST_RAMP,
  MARK_CITY_WEST_RAMP_POLYLINE,
  MARK_CITY_WEST_RAMP_BRANCHES,
  MARK_CITY_WEST_RAMP_OSM_PREFIXES,
  markCityWestRampElevationAt,
  densifyPolyline,
} = await loadRuntime("sites/markCityWestRamp2025.ts");

const modern = new URL("../../../public/tamaden-1969/modern/", import.meta.url);

async function modernRoads() {
  const roads = new Map();
  for (const name of await readdir(modern)) {
    if (!/^streets-(\d+|base)\.json$/.test(name)) continue;
    for (const road of JSON.parse(await readFile(new URL(name, modern), "utf8")).roads) roads.set(road.id, road);
  }
  return roads;
}

const samePoint = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;

test("坂の中心線は、置き換える OSM の道と同じ点を通る", async () => {
  const roads = await modernRoads();
  const replaced = [...roads.values()].filter((road) => MARK_CITY_WEST_RAMP_OSM_PREFIXES.some((prefix) => road.id.startsWith(prefix)));
  assert.ok(replaced.length >= 3, "置き換える OSM の道がタイルにある");
  const declared = [MARK_CITY_WEST_RAMP_POLYLINE, ...MARK_CITY_WEST_RAMP_BRANCHES].flat();
  for (const road of replaced) {
    for (const point of road.polyline) {
      assert.ok(declared.some((d) => samePoint(d, point)), `${road.id} の点 ${point} が宣言に無い`);
    }
  }
});

test("坂の床は上りはじめと上りきりを通り、段にならず、17%を超えない", () => {
  const foot = 31.62; // 上りはじめの高さ：坂の入口（交差点の中心から23 m）の PLATEAU の LOD3 の路面（2025年版で測った値）
  const { along } = densifyPolyline(MARK_CITY_WEST_RAMP_POLYLINE, 0.5);
  const ys = along.map((s) => markCityWestRampElevationAt(s, foot));
  for (let i = 0; i < along.length; i += 1) {
    if (along[i] <= MARK_CITY_WEST_RAMP.footAlongM) assert.equal(ys[i], foot);
    if (along[i] >= MARK_CITY_WEST_RAMP.topAlongM) assert.equal(ys[i], MARK_CITY_WEST_RAMP.topElevationM);
  }
  let steepest = 0;
  for (let i = 1; i < along.length; i += 1) {
    const ds = along[i] - along[i - 1];
    if (ds <= 0) continue;
    const grade = (ys[i] - ys[i - 1]) / ds;
    assert.ok(grade >= -1e-9, `下っている所がある（s=${along[i].toFixed(1)}）`);
    steepest = Math.max(steepest, grade);
  }
  assert.ok(steepest <= 0.17, `勾配 ${(steepest * 100).toFixed(1)}% が17%を超える`);
});

test("坂の壁は、上り線・下り線の車体の幅に入らない", async () => {
  const { worldPoint } = await loadRuntime("routeFrame.ts");
  const { TRAIN_TRACK_OFFSET } = await loadRuntime("tamadenRoute.ts");
  const { VEHICLE_WIDTH } = await loadRuntime("deha200SideLayout.ts");
  const { pointAlong } = await loadRuntime("sites/markCityWestRamp2025.ts");
  // 壁は本線の左右の縁に立つ。wallStartAlongM から先の縁の点を集める。
  const edge = [];
  const { points, along } = densifyPolyline(MARK_CITY_WEST_RAMP_POLYLINE, 0.25);
  for (let i = 0; i < points.length; i += 1) {
    if (along[i] < MARK_CITY_WEST_RAMP.wallStartAlongM) continue;
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(points.length - 1, i + 1)];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ox = -(b[1] - a[1]) / length;
    const oz = (b[0] - a[0]) / length;
    for (const side of [1, -1]) edge.push([points[i][0] + ox * side * MARK_CITY_WEST_RAMP.widthM / 2, points[i][1] + oz * side * MARK_CITY_WEST_RAMP.widthM / 2]);
  }
  edge.push(pointAlong(MARK_CITY_WEST_RAMP_POLYLINE, MARK_CITY_WEST_RAMP.wallStartAlongM));
  // 車体の中心線（線路の中心 ±TRAIN_TRACK_OFFSET）までの水平距離が、車体の半幅より大きいこと。
  for (const lateral of [TRAIN_TRACK_OFFSET, -TRAIN_TRACK_OFFSET]) {
    let nearest = Infinity;
    for (let d = 300; d <= 460; d += 0.25) {
      const p = worldPoint(d, lateral);
      for (const [x, z] of edge) nearest = Math.min(nearest, Math.hypot(x - p.x, z - p.z));
    }
    assert.ok(nearest > VEHICLE_WIDTH / 2, `線路 ${lateral} m：坂の壁が車体の中心から ${nearest.toFixed(2)} m（半幅 ${VEHICLE_WIDTH / 2} m）`);
  }
});
