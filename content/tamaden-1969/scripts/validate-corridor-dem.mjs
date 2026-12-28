// Node-only tool: how far is the hand-authored route profile
// (runtime/tamadenRoute.ts elevationFor) from the real PLATEAU terrain
// (reference/geospatial-derived/tamaden-corridor-dem-v1.json)?
//
// MASTER_INDEX.md already admits the vertical profile is provisional
// ("標高は旧REC-2縦断の弦長比率継承で暫定、PLATEAU DEM直接統合は別作業").
// This script turns "provisional" into a measured number, and is the first
// concrete link between the absolute placements from B12 Phase 1 and the
// real ground PLATEAU describes — every world asset's placement.x/z now
// shares the exact coordinate frame this DEM is expressed in, so this
// comparison is not approximate.
//
//   node content/tamaden-1969/scripts/validate-corridor-dem.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { buildTerrainIndex, heightAtLenient } from "../runtime/terrainMesh.ts";
import { routeX, routeZ, elevationFor, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-dem-v1.json");

const dem = JSON.parse(readFileSync(DEM_PATH, "utf8"));
console.log(`DEM: ${dem.triangleCount} triangles, elevation ${dem.elevationRangeM.min}..${dem.elevationRangeM.max}m, extracted ${dem.provenance.extractedAt}`);
const index = buildTerrainIndex({ triangles: dem.triangles });

const STEP_M = 5;
const samples = [];
for (let d = 0; d <= ROUTE_LENGTH; d += STEP_M) {
  const x = routeX(d);
  const z = routeZ(d);
  const modeled = elevationFor(d);
  const real = heightAtLenient(index, x, z);
  samples.push({ d, x, z, modeled, real });
}

const covered = samples.filter((s) => s.real !== null);
const uncovered = samples.filter((s) => s.real === null);
console.log(`route samples every ${STEP_M}m: ${samples.length} total, ${covered.length} covered by DEM, ${uncovered.length} uncovered`);

if (covered.length === 0) {
  console.error("No route sample fell inside the extracted DEM corridor — check that the DEM was extracted for the current route, or widen MARGIN_M in extract-plateau-dem.mjs.");
  process.exit(1);
}

const residuals = covered.map((s) => s.modeled - s.real);
const abs = residuals.map(Math.abs);
const rms = Math.sqrt(residuals.reduce((sum, r) => sum + r * r, 0) / residuals.length);
const mean = residuals.reduce((sum, r) => sum + r, 0) / residuals.length;
const maxAbs = Math.max(...abs);
const worst = covered[abs.indexOf(maxAbs)];

console.log("\n--- modeled (elevationFor) vs real (PLATEAU DEM), modeled - real ---");
console.log(`mean:  ${mean.toFixed(3)} m`);
console.log(`rms:   ${rms.toFixed(3)} m`);
console.log(`max|.|: ${maxAbs.toFixed(3)} m at distanceM=${worst.d.toFixed(0)} (modeled=${worst.modeled.toFixed(2)}m, real=${worst.real.toFixed(2)}m)`);

// MASTER_INDEX.md declares the route's own vertical uncertainty as ±1.5–2.5m.
// A residual within that band is "the profile is about as good as it claims
// to be"; well outside it means real re-integration of the DEM is warranted,
// not just noting a caveat.
const DECLARED_TOLERANCE_M = 2.5;
const outliers = covered.filter((s) => Math.abs(s.modeled - s.real) > DECLARED_TOLERANCE_M);
console.log(`\nsamples exceeding declared ±${DECLARED_TOLERANCE_M}m tolerance: ${outliers.length} / ${covered.length} (${((outliers.length / covered.length) * 100).toFixed(1)}%)`);

if (outliers.length > 0) {
  console.log("\ndistanceM ranges exceeding tolerance:");
  let rangeStart = null;
  let prevD = null;
  for (const s of outliers) {
    if (rangeStart === null) rangeStart = s.d;
    else if (s.d - prevD > STEP_M * 1.5) {
      console.log(`  ${rangeStart.toFixed(0)}m .. ${prevD.toFixed(0)}m`);
      rangeStart = s.d;
    }
    prevD = s.d;
  }
  console.log(`  ${rangeStart.toFixed(0)}m .. ${prevD.toFixed(0)}m`);
}

if (uncovered.length > 0) {
  console.log(`\nuncovered distanceM (no DEM triangle found, even with neighbour-bin fallback):`);
  console.log(`  ${uncovered.map((s) => s.d.toFixed(0)).join(", ")}`);
}
