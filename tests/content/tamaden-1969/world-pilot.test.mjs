import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);

async function readPilot() {
  return JSON.parse(await readFile(new URL("data/world/uemichi-world-pilot-rec3.json", contentDirectory), "utf8"));
}

test("B06 pilotは上通を含む区間をREC-3として資料追跡可能にする", async () => {
  const pilot = await readPilot();
  // 2026-08-20の渋谷スロート再traceで、この区間より手前の線形が7.41m伸びた。
  // 区間が指すのは地面であって距離ではないので、旧512.8/892.8の世界座標を測って
  // 新線形上で距離を引き直している（apply-route-proposal.mjs --phase=rechain）。
  // 2026-12-24 に上通の先のクランクで線が短くなり、同じ場所の区間が 380 m → 377.64 m になった。
  assert.deepEqual(pilot.routeRangeM, { start: 520.21, end: 898.39 });
  assert.ok(pilot.routeRangeM.start < 712.8 && pilot.routeRangeM.end > 712.8);
  assert.equal(pilot.reconstruction.level, "REC-3");
  assert.ok(pilot.reconstruction.sourceIds.length >= 4);
  assert.ok(pilot.reconstruction.limitations.some((item) => item.includes("個別建物の同定ではない")));
});

test("道路・歩道・宅地面は道路際60mを連続被覆する", async () => {
  const pilot = await readPilot();
  const { roadHalfWidthM, sidewalkOuterOffsetM, parcelOuterOffsetM } = pilot.surfaces;
  assert.equal(roadHalfWidthM, 12);
  assert.ok(sidewalkOuterOffsetM > roadHalfWidthM);
  assert.ok(parcelOuterOffsetM >= pilot.acceptance.forbidExposedGreenTerrainWithinRoadsideM);
  assert.ok(parcelOuterOffsetM > sidewalkOuterOffsetM);
});

test("横道はpilot内で順序・件数・重複なしを満たす", async () => {
  const pilot = await readPilot();
  assert.ok(!pilot.surfaces.crossStreetDistancesM, "crossStreetDistancesMはB12で廃止。intersection assetを使う");
  const crossStreets = pilot.assets.filter(({ type }) => type === "intersection");
  assert.equal(crossStreets.length, pilot.acceptance.crossStreetCount);
  assert.equal(new Set(crossStreets.map(({ id }) => id)).size, crossStreets.length);
  const distances = crossStreets.map(({ placement }) => routeReferenceFor(placement.x, placement.z).distanceM);
  assert.deepEqual(distances, [...distances].sort((left, right) => left - right));
  assert.ok(distances.every((distance) => distance > pilot.routeRangeM.start && distance < pilot.routeRangeM.end));
  // 横道は軌道に直角ではない。B12より前はplacementに相当する角度が無く、描画側が
  // 全ての横道を直角へ倒していた（写真と交差点が合わない原因のひとつ）。
  assert.ok(crossStreets.every(({ placement }) => Number.isFinite(placement.headingDeg)));
});

test("TRF-0は5車種8台を軌道外・道路内へ静的配置する", async () => {
  const pilot = await readPilot();
  const vehicles = pilot.traffic.vehicles;
  assert.equal(pilot.traffic.level, "TRF-0");
  assert.equal(pilot.traffic.dynamic, false);
  assert.equal(vehicles.length, pilot.acceptance.staticVehicleCount);
  assert.equal(new Set(vehicles.map(({ id }) => id)).size, vehicles.length);
  const types = new Set(vehicles.map(({ type }) => type));
  assert.ok(pilot.acceptance.requiredVehicleTypes.every((type) => types.has(type)));
  assert.ok(vehicles.every(({ distanceM }) => distanceM >= pilot.routeRangeM.start && distanceM <= pilot.routeRangeM.end));
  assert.ok(vehicles.every(({ laneOffsetM }) => Math.abs(laneOffsetM) >= 7.5 && Math.abs(laneOffsetM) < pilot.surfaces.roadHalfWidthM));
});

test("1969年版の層は上通の pilot を置き、道路信号は静的（現示も鉄道信号も無い）で、道路の車を時計につなぐ", async () => {
  const worldIndex = JSON.parse(await readFile(new URL("data/world/index.json", contentDirectory), "utf8"));
  const historicalWorld = worldIndex.worlds.find(({ id }) => id === "tokyo-1969-historical-overlay");
  assert.ok(historicalWorld.assets.some(({ id, path }) => id === "uemichi-world-pilot-rec3" && path === "uemichi-world-pilot-rec3.json"));
  servePublicFiles();
  let trafficUpdate = null;
  const harness = await createEditionLayerContext("tamaden-1969", { setTrafficUpdate: (update) => { trafficUpdate = update; } });
  const { buildAssets1969Layer } = await loadRuntime("layers/assets1969.ts");
  buildAssets1969Layer(harness.ctx);
  await settle();
  const pilot = JSON.parse(await readFile(new URL("data/world/uemichi-world-pilot-rec3.json", contentDirectory), "utf8"));
  assert.ok(harness.worldRoot.getObjectByName(pilot.id), "上通の pilot が無い");
  const signals = [];
  harness.worldRoot.traverse((object) => { if (object.userData.partClass === "road-signal-static") signals.push(object); });
  assert.ok(signals.length > 0, "道路信号が無い");
  for (const signal of signals) {
    assert.equal(signal.userData.phaseImplemented, false);
    assert.equal(signal.userData.railwaySignal, false);
  }
  // 写真で読んだ信号だけが立つ（国道246号の口の先の角、Sassy 0195）。柱は車道の外、灯箱は車道の側へ出る。
  assert.deepEqual(signals.map((signal) => signal.name), pilot.roadSignals.map(({ id }) => `road-signal-${id}`));
  const { kerbOffsetAt } = await loadRuntime("routeFrame.ts");
  for (const { distanceM, poleLateralM, headLateralM } of pilot.roadSignals) {
    assert.ok(Math.abs(poleLateralM) > kerbOffsetAt(distanceM, Math.sign(poleLateralM)) + 0.3);
    assert.ok(Math.abs(headLateralM) < Math.abs(poleLateralM));
  }
  // ひさしは、灯の上半分を覆う。
  for (const signal of signals) {
    const hoods = [];
    signal.traverse((part) => { if (part.geometry?.parameters?.openEnded) hoods.push(part); });
    assert.equal(hoods.length, 3);
    for (const { geometry } of hoods) {
      geometry.computeBoundingBox();
      assert.ok(geometry.boundingBox.min.y > -0.01 && geometry.boundingBox.max.y > 0.1);
    }
  }
  // 道路の車は全線を1層で置き、運転の時計で動かす口を渡す。
  assert.ok(harness.worldRoot.getObjectByName("period-traffic-1969"), "道路の車の層が無い");
  assert.equal(typeof trafficUpdate, "function");
});
