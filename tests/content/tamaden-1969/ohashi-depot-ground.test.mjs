// 大橋の車庫の構内の地面（1969年版だけの地形の格子）。
//
// 確かめたいのは：構内の線路が、地面から浮いた台に乗らないこと。Sassy 0122 では、地面がレールの底まで
// 平らに続く。今の地形（2025年の DEM）は構内の南の半分が約1.3 m 低く、前は線路だけが台に乗っていた。
// 元の格子（2025年版と共有）は書き換えない。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { makeTerrainPlaneSampler, raiseHeightGrid } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { loadRuntime } from "./runtimeModule.mjs";

const { ohashiDepotGroundNodes } = await loadRuntime("sites/ohashi1969.ts");
const { sampleDepotTrack } = await loadRuntime("sites/ohashiDepotTracks.ts");
const world = JSON.parse(readFileSync(new URL("../../../content/tamaden-1969/data/world/uemichi-ohashi-world-rec3.json", import.meta.url), "utf8"));
const grid = JSON.parse(readFileSync(new URL("../../../public/tamaden-1969/corridor-runtime-v1.json", import.meta.url), "utf8")).heightGrid;
const depot = world.landmarks.depot;
const raised = raiseHeightGrid(grid, ohashiDepotGroundNodes(grid));
/** 構内の範囲（多角形）の縁までの距離。 */
function edgeDistanceM(x, z) {
  const polygon = depot.grounds.polygon;
  let best = Infinity;
  for (let k = 0; k < polygon.length; k += 1) {
    const [ax, az] = polygon[k];
    const [bx, bz] = polygon[(k + 1) % polygon.length];
    const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
    best = Math.min(best, Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t));
  }
  return best;
}
const leadEnd = sampleDepotTrack(depot.tracks.find((track) => track.id === "lead"), 2).at(-1);

test("構内の線路は、地面から 0.5 m より高く浮かない", () => {
  const groundAt = makeTerrainPlaneSampler(raised);
  const before = makeTerrainPlaneSampler(grid);
  let worstBefore = 0;
  for (const track of depot.tracks) {
    // 庫と構内の線。本線から縁石までの線（引込線の2本と渡り線）と、縁石から下る坂の途中は、
    // 車道と縁石からの勾配で別に決まるので見ない：引込線の直線の終わり（構内の最初の分かれ目）より先だけ。
    if (track.id.startsWith("lead") || track.id === "crossover") continue;
    for (const { x, z } of sampleDepotTrack(track, 2)) {
      if (Math.hypot(x - leadEnd.x, z - leadEnd.z) < 12 && x < leadEnd.x) continue;
      const ground = groundAt(x, z);
      if (ground === null) continue;
      const gapM = depot.yardLevelM - ground;
      // 範囲の縁から格子1目（10 m）の内は、外の今の地面へ下る途中（第二車庫の奥の端が、南の道の際に掛かる）。
      // そこは、今の地形より悪くなっていなければよい。
      const limitM = edgeDistanceM(x, z) < grid.stepM ? depot.yardLevelM - before(x, z) + 1e-6 : 0.5;
      assert.ok(gapM < limitM, `${track.id} (${x.toFixed(0)}, ${z.toFixed(0)}) で地面がレール面の ${gapM.toFixed(2)} m 下`);
      assert.ok(gapM > -0.05, `${track.id} (${x.toFixed(0)}, ${z.toFixed(0)}) で地面がレール面より上`);
      worstBefore = Math.max(worstBefore, depot.yardLevelM - before(x, z));
    }
  }
  // 前提：今の地形のままだと、1 m を超えて浮く所がある（これが無くなったら、この上げ方は要らない）。
  assert.ok(worstBefore > 1, `今の地形での最大の浮き ${worstBefore.toFixed(2)} m`);
});

test("元の格子は書き換えない（2025年版と共有）", () => {
  const nodes = ohashiDepotGroundNodes(grid);
  assert.ok(nodes.length > 0);
  const changed = [];
  for (let k = 0; k < nodes.length; k += 2) if (raised.heightsM[nodes[k]] !== grid.heightsM[nodes[k]]) changed.push(nodes[k]);
  assert.ok(changed.length > 0);
  assert.notEqual(raised.heightsM, grid.heightsM);
});
