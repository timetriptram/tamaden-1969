// Write the vertical profile of the whole line (渋谷—大橋 and its extension to
// 三軒茶屋/駒沢) as constant grades joined by vertical curves, fitted to the
// PLATEAU DEM outside the spans the route data declares the DEM is not the
// 1969 rail surface. The method and its constants are in lib/vertical-profile.mjs.
//
// Runs at author time only (the site does not load the DEM): it writes
// plain elevations into each route document's `geometry.verticalProfile`
// (10 m storage, linear in between, as tamadenRoute.ts reads it).
//
//   node content/tamaden-1969/scripts/fit-vertical-profile.mjs [--write]

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { buildTerrainIndex, heightAtLenient } from "../runtime/terrainMesh.ts";
import { routeX, routeZ, SPINE_LENGTH, BASE_ROUTE_LENGTH, routeControlPointDistancesM } from "../runtime/tamadenRoute.ts";
import {
  SAMPLE_INTERVAL_M, SPIKE_RADIUS_M, FIT_TOLERANCE_M, PVI_STEP_M, MIN_GRADE_SECTION_M, VERTICAL_CURVE_RADIUS_M,
  fillGaps, removeSpikes, douglasPeucker, fitGradeLine, gradeLineElevation,
} from "./lib/vertical-profile.mjs";

const CONTENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WRITE = process.argv.includes("--write");
const BASE_PATH = resolve(CONTENT_ROOT, "data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
const EXTENSION_PATH = resolve(CONTENT_ROOT, "data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json");
const DEM_PATHS = ["tamaden-corridor-dem-v1.json", "tamaden-ohashi-sangenjaya-dem-v1.json"]
  .map((name) => resolve(CONTENT_ROOT, "reference/geospatial-derived", name));

const base = JSON.parse(readFileSync(BASE_PATH, "utf8"));
const extension = JSON.parse(readFileSync(EXTENSION_PATH, "utf8"));
const authoredSpans = base.geometry.authoredVerticalSpans ?? [];
const exclusions = base.geometry.verticalExclusions ?? [];
if (authoredSpans.length !== 1 || authoredSpans[0].pviM[0][0] !== 0) {
  throw new Error("expected one authored span starting at the 渋谷 terminal (distance 0)");
}
const authored = authoredSpans[0];
const authoredEnd = authored.pviM.at(-1)[0];

// ---- 1. the DEM under the line, 1 m apart ----
const index = buildTerrainIndex({ triangles: DEM_PATHS.flatMap((p) => JSON.parse(readFileSync(p, "utf8")).triangles) });
const distances = [];
for (let d = 0; d <= SPINE_LENGTH; d += SAMPLE_INTERVAL_M) distances.push(d);
const raw = fillGaps(distances, distances.map((d) => heightAtLenient(index, routeX(d), routeZ(d))));

// ---- 2. what the 1969 rail surface is, where the DEM is not it ----
const target = [...raw];
for (const span of exclusions) {
  if (span.kind !== "bridge") throw new Error(`unknown exclusion kind ${span.kind}`);
  // A bridge deck is one straight grade between its abutments.
  const a = Math.round(span.fromM / SAMPLE_INTERVAL_M);
  const b = Math.round(span.toM / SAMPLE_INTERVAL_M);
  for (let i = a; i <= b; i += 1) target[i] = raw[a] + (raw[b] - raw[a]) * (i - a) / (b - a);
}
const firstFitted = Math.round(authoredEnd / SAMPLE_INTERVAL_M);
const { elevations: cleaned, spikes } = removeSpikes(target.slice(firstFitted), Math.round(SPIKE_RADIUS_M / SAMPLE_INTERVAL_M));
const fitX = distances.slice(firstFitted);
const fitY = cleaned;

// ---- 3. PVIs: authored ones in 渋谷, Douglas–Peucker beyond, on the 10 m grid ----
let pviX = [...new Set([
  ...authored.pviM.map(([d]) => d),
  ...douglasPeucker(fitX, fitY, FIT_TOLERANCE_M).map((i) => Math.round(fitX[i] / PVI_STEP_M) * PVI_STEP_M),
  Math.round(SPINE_LENGTH * 10) / 10,
])].filter((d) => d >= 0 && d <= SPINE_LENGTH).sort((p, q) => p - q);
// No grade section shorter than MIN_GRADE_SECTION_M past 渋谷: drop the later PVI of the first short one.
for (;;) {
  const short = pviX.findIndex((d, i) => i < pviX.length - 1 && d >= authoredEnd && pviX[i + 1] - d < MIN_GRADE_SECTION_M);
  if (short < 0) break;
  pviX.splice(short + 1 < pviX.length - 1 ? short + 1 : short, 1);
}
const pinned = new Map(pviX.flatMap((d, i) => {
  const a = authored.pviM.find(([pd]) => pd === d);
  return a ? [[i, a[1]]] : [];
}));
const pviY = fitGradeLine([...distances.slice(0, firstFitted), ...fitX], [...target.slice(0, firstFitted), ...fitY], pviX, pinned);
const pvi = pviX.map((d, i) => [d, Math.round(pviY[i] * 100) / 100]);

const elevationAt = (d) => (d <= authoredEnd
  ? gradeLineElevation(authored.pviM, d, { curveLengthM: authored.verticalCurveM })
  : gradeLineElevation(pvi.filter(([pd]) => pd >= authoredEnd), d, { radiusM: VERTICAL_CURVE_RADIUS_M }));

// ---- report ----
const excluded = (d) => d <= authoredEnd || exclusions.some((s) => d >= s.fromM && d <= s.toM);
const residuals = distances.filter((d) => !excluded(d)).map((d) => elevationAt(d) - raw[Math.round(d / SAMPLE_INTERVAL_M)]);
const rms = Math.sqrt(residuals.reduce((s, r) => s + r * r, 0) / residuals.length);
console.log(`PVIs ${pvi.length}, spikes replaced ${spikes.length} m`);
for (let i = 0; i < pvi.length - 1; i += 1) {
  const g = (pvi[i + 1][1] - pvi[i][1]) / (pvi[i + 1][0] - pvi[i][0]) * 1000;
  console.log(`  ${String(pvi[i][0]).padStart(7)} – ${String(pvi[i + 1][0]).padStart(7)} m  ${g.toFixed(1).padStart(6)}‰`);
}
console.log(`vs DEM outside declared spans: rms ${rms.toFixed(2)} m, max ${Math.max(...residuals.map(Math.abs)).toFixed(2)} m`);

// ---- 4. store at 10 m in each document (extension distances run from its own start) ----
const stored = (docDistances, offsetM) => docDistances.map((d) => Math.round(elevationAt(d + offsetM) * 100) / 100);
const method = "content/tamaden-1969/scripts/fit-vertical-profile.mjs";
const common = {
  method,
  fittedAt: new Date().toISOString(),
  form: "constant grades joined by parabolic vertical curves",
  fitToleranceM: FIT_TOLERANCE_M,
  verticalCurveRadiusM: VERTICAL_CURVE_RADIUS_M,
  verticalCurveRadiusNote: "仮。規程にも資料にも無い。資料か当時の道路構造令で決め直す。",
  pviM: pvi,
};
const baseDistances = base.geometry.verticalProfile.distancesM;
const extensionDistances = extension.geometry.verticalProfile.distancesM;
base.geometry.verticalProfile = {
  sourceMasterId: "REF-GEO-PLATEAU-DEM-CORRIDOR-V1",
  ...common,
  intervalM: 10,
  distancesM: baseDistances,
  elevationsM: stored(baseDistances, 0),
};
extension.geometry.verticalProfile = {
  sourceMasterId: "REF-GEO-PLATEAU-DEM-OHASHI-SANGENJAYA-V1",
  ...common,
  pviM: undefined,
  pviNote: "PVI は渋谷—大橋の文書の geometry.verticalProfile.pviM に全線分ある（距離程は渋谷から）。",
  intervalM: 10,
  distancesM: extensionDistances,
  elevationsM: stored(extensionDistances, BASE_ROUTE_LENGTH),
};
// Control point elevations are kept only for reading the data by eye; the
// runtime takes heights from verticalProfile.
for (const cp of [...base.geometry.controlPoints, ...extension.geometry.controlPoints]) {
  const d = routeControlPointDistancesM[cp.id];
  if (d !== undefined) cp.elevationM = Math.round(elevationAt(d) * 100) / 100;
}
if (WRITE) {
  writeFileSync(BASE_PATH, `${JSON.stringify(base, null, 2)}\n`);
  writeFileSync(EXTENSION_PATH, `${JSON.stringify(extension, null, 2)}\n`);
  console.log("wrote both route documents");
} else {
  console.log("--write で2つの route の文書へ書き込みます。");
}
