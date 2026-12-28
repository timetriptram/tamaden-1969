import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadRuntime } from "./runtimeModule.mjs";

// 銀座線の車庫の掘割の西の続き（『よみがえる玉電』26頁下、1968年10月）。
const { DEPOT_CUTTING_WEST, depotCuttingWestHoles, depotCuttingWestGeometries, inDepotCuttingWest } = await loadRuntime("depotCutting.ts");
const { buildTerrainGeometry, makeTerrainPlaneSampler } = await loadRuntime("corridorFabric.ts");
const { elevationFor } = await loadRuntime("tamadenRoute.ts");
const { worldPoint } = await loadRuntime("routeFrame.ts");
const { PRIVATE_TRACK_SINGLE_POLE_OFFSET_M, ginzaDepotFloorY } = await loadRuntime("sites/shibuya1969.ts");
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const grid = (await readJson("../../../public/tamaden-1969/corridor-runtime-v1.json")).heightGrid;
const buildings = (await readJson("../../../public/tamaden-1969/buildings-runtime-v1.json")).buildings;

const polygonArea = (p) => Math.abs(p.reduce((sum, [x, z], i) => { const [u, v] = p[(i + 1) % p.length]; return sum + x * v - u * z; }, 0)) / 2;
const planArea = (geometry) => {
  const p = geometry.getAttribute("position");
  let area = 0;
  for (let i = 0; i < p.count; i += 3) {
    area += Math.abs((p.getX(i + 1) - p.getX(i)) * (p.getZ(i + 2) - p.getZ(i)) - (p.getZ(i + 1) - p.getZ(i)) * (p.getX(i + 2) - p.getX(i))) / 2;
  }
  return area;
};

test("辺を共有する多角形で地面を抜いても、抜いた形のほかに穴が開かない", () => {
  const holes = depotCuttingWestHoles();
  const removed = planArea(buildTerrainGeometry(grid)) - planArea(buildTerrainGeometry(grid, undefined, undefined, holes));
  const wanted = holes.reduce((sum, hole) => sum + polygonArea(hole), 0);
  assert.ok(Math.abs(removed - wanted) < 1, `抜けた面積 ${removed.toFixed(1)} m²、掘割の面積 ${wanted.toFixed(1)} m²`);
});

test("掘割の縁は電車と架線柱の外にあり、底は玉電のレール面より低い", () => {
  assert.ok(DEPOT_CUTTING_WEST.lipLatM > PRIVATE_TRACK_SINGLE_POLE_OFFSET_M);
  const { floor } = depotCuttingWestGeometries(makeTerrainPlaneSampler(grid), ginzaDepotFloorY() - 0.45);
  const p = floor.getAttribute("position");
  for (let i = 0; i < p.count; i += 1) {
    assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)));
    assert.ok(p.getY(i) < elevationFor(DEPOT_CUTTING_WEST.fromM) - 1);
  }
});

test("掘割の中に、出荷パッケージの建物の中心が無い", () => {
  const middle = worldPoint(379, 11);
  assert.ok(inDepotCuttingWest(middle.x, middle.z), "掘割の中の点を中と判じない");
  for (const row of buildings) assert.ok(!inDepotCuttingWest(row[0] / 100, row[1] / 100), `(${row[0] / 100}, ${row[1] / 100})`);
});
