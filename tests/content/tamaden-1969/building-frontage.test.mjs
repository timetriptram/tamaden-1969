// 幹線の建物線に立つ建物が、幹線に面した建物として階数を決められていること。
//
// 作業データの frontageRoadWidthM は「建物の中心にいちばん近い中心線の道」の幅で、
// 幅の広い玉川通りでは建物線の建物に届かない（scripts/lib/frontage.mjs）。
// 配信する建物は、外形と建物線の間で取り直した幅で類型を決める。
// build-runtime-buildings.mjs や延伸の足し直しのあとに apply-frontage-to-package.mjs を
// 通し忘れると、沿道の列が裏通りの家に戻る。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { frontageChanges, frontageWidthOf, makeFrontageIndex } from "../../../content/tamaden-1969/scripts/lib/frontage.mjs";
import { routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";

const repoRoot = new URL("../../../", import.meta.url);
const readJson = async (rel) => JSON.parse(await readFile(new URL(rel, repoRoot), "utf8"));

const inputs = async () => ({
  pkg: await readJson("public/tamaden-1969/buildings-runtime-v1.json"),
  streets: await readJson("public/tamaden-1969/corridor-streets-osm-v1.json"),
  tracedRunning: (await readJson("content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-buildings-v1.json")).buildings,
  tracedExtension: (await readJson("content/tamaden-1969/reference/geospatial-derived/tamaden-extension-buildings-v1.json")).buildings,
  typology: await readJson("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json"),
  overrides: (await readJson("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-OVERRIDES.json")).overrides ?? {},
  evidence: { ...(await readJson("content/tamaden-1969/reference/annotations/REF-WRD-FRONTAGE-EVIDENCE.json")), street: "玉川通り", minStreetWidthM: 24 },
  routeRef: routeReferenceFor,
});
/** 道幅の正本の、距離程 distanceM の玉川通りの車道の幅。 */
const streetWidthAt = async (distanceM) => {
  const { generatedCarriageway } = await readJson("content/tamaden-1969/reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json");
  return generatedCarriageway.runs.find((run) => distanceM >= run.fromM && distanceM < run.toM).widthM;
};
const footprintOf = (row) => ({ x: row[0] / 100, z: row[1] / 100, headingDeg: row[2] / 2, widthM: row[3] / 100, depthM: row[4] / 100 });

test("配信する建物は、面する道の幅で決めた類型と高さになっている", async () => {
  const { changes } = frontageChanges(await inputs());
  assert.deepEqual(
    changes.map((c) => `${c.id}: 接道 ${c.recordedM} -> ${c.facedM} m, ${c.from} -> ${c.to}`),
    [],
    "apply-frontage-to-package.mjs --write を通していない建物がある",
  );
});

test("玉川通りの建物線に立つ建物は玉川通りに面し、1列うしろの建物は面さない", async () => {
  const { pkg, streets } = await inputs();
  const facing = makeFrontageIndex(streets);
  // 三宿交差点（距離程 2489 m）から三軒茶屋の手前（3155 m）までの、玉川通りの区間。
  const rows = pkg.buildings
    .map((row) => ({ row, ref: routeReferenceFor(row[0] / 100, row[1] / 100) }))
    .filter(({ ref }) => ref.distanceM > 2489 && ref.distanceM < 3155);
  const front = rows.filter(({ row }) => facing(footprintOf(row)).some((s) => s.name === "玉川通り" && s.widthM >= 24));
  assert.ok(front.length > 60, `建物線の列が ${front.length} 棟しか無い`);
  // 建物線は中心線から 20.75 m。その列の建物の縁は、線路の中心から 26 m より内側に来る。
  for (const { row, ref } of front) {
    const f = footprintOf(row);
    const nearEdgeM = ref.offsetM - Math.hypot(f.widthM, f.depthM) / 2;
    assert.ok(nearEdgeM < 26, `線路から ${ref.offsetM.toFixed(1)} m の建物が玉川通りに面している`);
  }
  // 線路の中心から 45〜60 m に中心がある建物は、玉川通りの幅を取らない。
  const behind = rows.filter(({ ref }) => ref.offsetM > 45 && ref.offsetM < 60);
  assert.ok(behind.length > 50);
  for (const { row } of behind) {
    const street = facing(footprintOf(row)).find((s) => s.name === "玉川通り" && s.widthM >= 24);
    assert.equal(street, undefined, "建物線から 20 m 以上うしろの建物が玉川通りに面している");
  }
});

test("建物線の列を作業データの幅に戻すと、直しの対象として挙がる", async () => {
  const all = await inputs();
  const { resolveBuilding } = await import("../../../content/tamaden-1969/scripts/lib/resolve-buildings.mjs");
  // bldg-e0124：大橋と玉電池尻のあいだ、玉川通りの北側の建物線に立つ、間口 4.8 m・奥行 14.5 m の建物。
  // 作業データの接道は幅 6.9 m の裏の道。
  const traced = all.tracedExtension.find((b) => b.id === "bldg-e0124");
  assert.equal(traced.frontageRoadWidthM, 6.9);
  const from = all.pkg.extension.fromIndex;
  let index = -1;
  let best = 6;
  all.pkg.buildings.forEach((row, i) => {
    if (i < from) return;
    const d = Math.hypot(row[0] / 100 - traced.placement.x, row[1] / 100 - traced.placement.z);
    if (d < best) { best = d; index = i; }
  });
  assert.ok(index >= 0);
  const streetWidthM = await streetWidthAt(routeReferenceFor(traced.placement.x, traced.placement.z).distanceM);
  assert.equal(frontageWidthOf(makeFrontageIndex(all.streets), footprintOf(all.pkg.buildings[index])), streetWidthM);
  const asRecorded = resolveBuilding(traced, all.typology, all.overrides);
  const row = [...all.pkg.buildings[index]];
  row[6] = all.pkg.types.findIndex((t) => t.id === asRecorded.typeId);
  row[7] = Math.round(asRecorded.heightM * 10);
  const pkg = { ...all.pkg, buildings: all.pkg.buildings.map((r, i) => (i === index ? row : r)) };
  const { changes } = frontageChanges({ ...all, pkg });
  // どの型になるかは類型の仮定（面積の閾値）で変わるので、玉川通りの幅で解いた答えと比べる。
  const asFaced = resolveBuilding({ ...traced, frontageRoadWidthM: streetWidthM }, all.typology, all.overrides);
  assert.notEqual(asFaced.heightM, asRecorded.heightM);
  assert.deepEqual(changes.map((c) => [c.id, c.facedM, c.to]), [["bldg-e0124", streetWidthM, `${asFaced.typeId} ${asFaced.heightM} m`]]);
});

test("1966年の写真で影の長い区間の南側の列は、面積が小さくても4階になる", async () => {
  const all = await inputs();
  // bldg-e0086：類型の決まりでは木造2階（屋根が小さい）。南側の、影が車道の中ほどまで届く区間に立つ。
  const traced = all.tracedExtension.find((b) => b.id === "bldg-e0086");
  const ref = routeReferenceFor(traced.placement.x, traced.placement.z);
  const span = all.evidence.spans.find((sp) => sp.side === "south" && ref.distanceM >= sp.fromM && ref.distanceM < sp.toM);
  assert.equal(span?.reading, "tall", `距離程 ${ref.distanceM.toFixed(0)} m は高い区間ではない`);
  assert.ok(ref.lateralM > 0, "南側ではない");
  const from = all.pkg.extension.fromIndex;
  let index = -1;
  let best = 6;
  all.pkg.buildings.forEach((row, i) => {
    if (i < from) return;
    const d = Math.hypot(row[0] / 100 - traced.placement.x, row[1] / 100 - traced.placement.z);
    if (d < best) { best = d; index = i; }
  });
  assert.equal(all.pkg.types[all.pkg.buildings[index][6]].id, "rc-mid");
  // 面積の決まりだけなら低い建物になる棟。
  const { resolveBuilding } = await import("../../../content/tamaden-1969/scripts/lib/resolve-buildings.mjs");
  const byArea = resolveBuilding({ ...traced, frontageRoadWidthM: await streetWidthAt(ref.distanceM) }, all.typology, all.overrides);
  assert.ok(!byArea.typeId.startsWith("rc-"), `面積の決まりでも ${byArea.typeId}`);
});

test("玉川通りの建物線に、奥行 4 m に満たない行が残っていない", async () => {
  const { pkg, streets } = await inputs();
  const { frontageSlivers } = await import("../../../content/tamaden-1969/scripts/lib/frontage.mjs");
  const { drop, forward } = frontageSlivers({ pkg, streets, routeRef: routeReferenceFor });
  const where = (index) => {
    const ref = routeReferenceFor(pkg.buildings[index][0] / 100, pkg.buildings[index][1] / 100);
    return `距離程 ${ref.distanceM.toFixed(0)} m ${ref.lateralM >= 0 ? "南" : "北"}側`;
  };
  assert.deepEqual(drop.map(where), [], "merge-frontage-slivers.mjs --write を通していない");
  assert.deepEqual(forward.map((f) => where(f.index)), []);
});
