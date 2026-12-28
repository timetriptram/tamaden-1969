// 電車とレールが、折れ線でなく円曲線そのものに乗ること（tamadenRoute.ts の trackAlignmentAt・trackStations）。
import assert from "node:assert/strict";
import test from "node:test";

import { BOGIE_CENTER_OFFSET } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { framesAtStations } from "../../../content/tamaden-1969/runtime/trackGeometry.ts";
import {
  SPINE_LENGTH,
  TRACK_CHORD_TOLERANCE_M,
  TRAIN_TRACK_OFFSET,
  routeCurvatureAt,
  routeX,
  routeZ,
  trackAlignmentAt,
  trackStations,
} from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { routeDistanceAtChord, trackPoint, vehicleTrackPoint, worldPoint } = await loadRuntime("routeFrame.ts");

const DEG = 180 / Math.PI;
const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** 編成の半分（約7 m）と余裕がその中に収まる、円曲線の範囲。 */
const arcs = (() => {
  const found = [];
  for (let m = 0; m < SPINE_LENGTH; m += 0.25) {
    const curvature = routeCurvatureAt(m);
    const last = found.at(-1);
    if (last && last.curvature === curvature && m - last.endM < 0.3) last.endM = m;
    else found.push({ curvature, startM: m, endM: m });
  }
  return found.filter((arc) => arc.curvature !== 0);
})();

test("円曲線を一定の速さで走ると、車体の向きは一定の速さで変わる（線路が震えて見えない）", () => {
  const stepM = 40 / 3.6 / 60;
  let checked = 0;
  for (const { curvature, startM, endM } of arcs) {
    if (endM - startM < BOGIE_CENTER_OFFSET + 4) continue;
    const headings = [];
    for (let m = startM + 0.5; m < endM - BOGIE_CENTER_OFFSET - 0.5; m += stepM) {
      const pivot = vehicleTrackPoint(m, TRAIN_TRACK_OFFSET);
      const bogie = vehicleTrackPoint(routeDistanceAtChord(m, 1, BOGIE_CENTER_OFFSET, TRAIN_TRACK_OFFSET), TRAIN_TRACK_OFFSET);
      headings.push(Math.atan2(bogie.z - pivot.z, bogie.x - pivot.x));
    }
    const expected = curvature * stepM;
    for (let i = 1; i < headings.length; i += 1) {
      const got = turn(headings[i - 1], headings[i]);
      assert.ok(Math.abs(got - expected) < Math.abs(expected) * 0.01 + 1e-6, `${startM} m からの曲線：1コマに ${(got * DEG).toFixed(4)}°、円なら ${(expected * DEG).toFixed(4)}°`);
    }
    checked += 1;
  }
  assert.ok(checked >= 5);
});

test("線路は途切れず、直線と円の継ぎ目で折れず、沿道の物が使う折れ線から 1 cm と離れない", () => {
  let before = trackAlignmentAt(0);
  for (let m = 0.05; m < SPINE_LENGTH; m += 0.05) {
    const here = trackAlignmentAt(m);
    assert.ok(Math.abs(Math.hypot(here.x - before.x, here.z - before.z) - 0.05) < 1e-4, `${m.toFixed(2)} m で途切れた`);
    // 制御点の座標の丸め（約1 cm）の分だけ、継ぎ目で向きが跳ぶ。
    assert.ok(Math.abs(turn(before.headingRad, here.headingRad)) * DEG < 0.05 * DEG / 80 + 0.02, `${m.toFixed(2)} m で折れた`);
    assert.ok(Math.hypot(here.x - routeX(m), here.z - routeZ(m)) < 0.01, `${m.toFixed(2)} m で折れ線から離れた`);
    before = here;
  }
  for (const m of [100, 430, 640, 2000]) assert.ok(trackPoint(m, TRAIN_TRACK_OFFSET).distanceTo(worldPoint(m, TRAIN_TRACK_OFFSET)) < 0.01);
});

test("レールの短い辺は、車輪の通る円から離れない", () => {
  const stations = trackStations(0, SPINE_LENGTH, 2);
  assert.equal(stations[0], 0);
  assert.ok(Math.abs(stations.at(-1) - SPINE_LENGTH) < 1e-6);
  assert.ok(stations.every((m, i) => i === 0 || (m > stations[i - 1] && m - stations[i - 1] < 2 + 1e-6)), "距離程が順に並ばない");
  const frames = framesAtStations(trackPoint, stations, TRAIN_TRACK_OFFSET);
  for (let i = 1; i < frames.length; i += 1) {
    const middle = frames[i - 1].origin.clone().add(frames[i].origin).multiplyScalar(0.5);
    const wheel = vehicleTrackPoint((frames[i - 1].distanceM + frames[i].distanceM) / 2, TRAIN_TRACK_OFFSET);
    const gapM = Math.hypot(middle.x - wheel.x, middle.z - wheel.z);
    assert.ok(gapM < TRACK_CHORD_TOLERANCE_M * 1.5, `${frames[i].distanceM.toFixed(1)} m でレールと車輪が ${(gapM * 1000).toFixed(2)} mm ずれた`);
  }
});
