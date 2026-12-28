// Put the shipped 1969 buildings back on the ground after the corridor terrain
// (public/tamaden-1969/corridor-runtime-v1.json) has changed, without
// rebuilding the package. build-runtime-buildings.mjs alone would drop the rows
// later steps add (photo-matched buildings, the extension), so this only
// re-measures groundY and plinth — the same way that script does — for the
// rows whose ground moved between the two terrains.
//
//   node content/tamaden-1969/scripts/reground-buildings.mjs <previous corridor json> [--write]

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { makeHeightSampler } from "../runtime/corridorFabric.ts";

const CONTENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json");
const CORRIDOR_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-runtime-v1.json");
const previousPath = process.argv[2];
if (!previousPath || previousPath.startsWith("--")) throw new Error("usage: reground-buildings.mjs <previous corridor json> [--write]");
const WRITE = process.argv.includes("--write");

const pkg = JSON.parse(readFileSync(PACKAGE_PATH, "utf8"));
const heightAt = makeHeightSampler(JSON.parse(readFileSync(CORRIDOR_PATH, "utf8")).heightGrid);
const previousAt = makeHeightSampler(JSON.parse(readFileSync(previousPath, "utf8")).heightGrid);

// Corners plus edge midpoints, as build-runtime-buildings.mjs samples them.
function footprint(row) {
  const [xCm, zCm, headingHalfDeg, widthCm, depthCm] = row;
  const rad = (headingHalfDeg / 2) * Math.PI / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const hw = widthCm / 200;
  const hd = depthCm / 200;
  const x = xCm / 100;
  const z = zCm / 100;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]]
    .map(([lx, lz]) => [x + hz * lx + hx * lz, z - hx * lx + hz * lz]);
}

let moved = 0;
let worst = 0;
for (const row of pkg.buildings) {
  const points = footprint(row);
  const now = points.map(([x, z]) => heightAt(x, z)).filter((h) => h !== null);
  const before = points.map(([x, z]) => previousAt(x, z)).filter((h) => h !== null);
  if (now.length === 0 || now.length !== before.length) continue;
  if (now.every((h, i) => Math.abs(h - before[i]) < 0.005)) continue;
  const groundY5Cm = Math.round(Math.max(...now) * 20);
  const plinth5Cm = Math.round((Math.max(...now) - Math.min(...now)) * 20);
  if (groundY5Cm === row[5] && plinth5Cm === (row[8] ?? 0)) continue;
  worst = Math.max(worst, Math.abs(groundY5Cm - row[5]) / 20);
  row[5] = groundY5Cm;
  row[8] = plinth5Cm;
  moved += 1;
}
console.log(`regrounded ${moved} of ${pkg.buildings.length} buildings where the terrain moved (largest change ${worst.toFixed(2)} m)`);
if (WRITE) {
  writeFileSync(PACKAGE_PATH, JSON.stringify(pkg));
  console.log(`wrote ${PACKAGE_PATH}`);
}
