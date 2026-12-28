// Take the slivers off 玉川通り's building line and move the buildings behind
// them forward to it.
//
//   node content/tamaden-1969/scripts/merge-frontage-slivers.mjs [--write]
//
// What a sliver is and why each side is treated as it is: lib/frontage.mjs
// `frontageSlivers`. Works on the SHIPPED package, as the other late
// corrections do. Afterwards: apply-frontage-to-package.mjs (the rows brought
// forward now face the street), then build-runtime-historical-tiles.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { frontageSlivers } from "./lib/frontage.mjs";
import { makeHeightSampler } from "../runtime/corridorFabric.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { routeX, routeZ } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, "../../../public/tamaden-1969");
const PKG_PATH = resolve(PUBLIC_DIR, "buildings-runtime-v1.json");
const WRITE = process.argv.includes("--write");

const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const streets = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-streets-osm-v1.json"), "utf8"));
const heightAt = makeHeightSampler(JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-runtime-v1.json"), "utf8")).heightGrid);

const { drop, forward } = frontageSlivers({ pkg, streets, routeRef: routeReferenceFor });

const describe = (row) => {
  const ref = routeReferenceFor(row[0] / 100, row[1] / 100);
  return `距離程 ${ref.distanceM.toFixed(0)} m ${ref.lateralM >= 0 ? "南" : "北"}側 ${(row[3] / 100).toFixed(1)}×${(row[4] / 100).toFixed(1)} m ${pkg.types[row[6]].id}`;
};
console.log(`${drop.length} slivers to take out, ${forward.length} rows behind them to move forward`);
for (const index of drop) console.log(`  外す  ${describe(pkg.buildings[index])}`);

for (const { index, byM } of forward) {
  const row = pkg.buildings[index];
  const before = describe(row);
  const x = row[0] / 100;
  const z = row[1] / 100;
  const ref = routeReferenceFor(x, z);
  const dx = routeX(ref.distanceM) - x;
  const dz = routeZ(ref.distanceM) - z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = x + (dx / len) * byM;
  const nz = z + (dz / len) * byM;
  row[0] = Math.round(nx * 100);
  row[1] = Math.round(nz * 100);
  // Ground it again where it now stands, as build-runtime-buildings.mjs does.
  const rad = ((row[2] / 2) * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const hw = row[3] / 200;
  const hd = row[4] / 200;
  const heights = [];
  for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]]) {
    const h = heightAt(nx + hz * lx + hx * lz, nz - hx * lx + hz * lz);
    if (h !== null) heights.push(h);
  }
  if (heights.length) {
    row[5] = Math.round(Math.max(...heights) * 20);
    row[8] = Math.round((Math.max(...heights) - Math.min(...heights)) * 20);
  }
  console.log(`  前へ ${byM.toFixed(1)} m  ${before}`);
}

if (!WRITE) {
  console.log("dry run; pass --write to update the package");
  process.exit(0);
}
if (!drop.length && !forward.length) process.exit(0);
const dropped = new Set(drop);
const from = pkg.extension?.fromIndex ?? pkg.buildings.length;
const droppedBefore = drop.filter((i) => i < from).length;
pkg.buildings = pkg.buildings.filter((_, i) => !dropped.has(i));
if (pkg.extension) {
  pkg.extension.fromIndex -= droppedBefore;
  pkg.extension.count -= drop.length - droppedBefore;
}
const previous = pkg.provenance.frontageSlivers ?? { droppedCount: 0, droppedBeforeExtensionCount: 0, movedForwardCount: 0 };
pkg.provenance.frontageSlivers = {
  basis: "rule-from-the-1963-aerial",
  by: "content/tamaden-1969/scripts/merge-frontage-slivers.mjs",
  droppedCount: previous.droppedCount + drop.length,
  droppedBeforeExtensionCount: previous.droppedBeforeExtensionCount + droppedBefore,
  movedForwardCount: previous.movedForwardCount + forward.length,
  note: "玉川通りの建物線に立つ、道に直角な奥行が 4 m に満たない行を外した。南側は建物の影の帯と屋根の前の端、北側は拡幅で空いた地面を、屋根の切り出しが別の矩形に取った物。南側は、そのすぐうしろの行を、大きさは変えずに建物線まで前へ動かした（隣に重なる行は動かしていない）。",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
