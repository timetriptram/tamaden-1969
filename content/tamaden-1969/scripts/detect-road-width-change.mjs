// Road rebuild step 7 (no longer run; the road review is now by eye over the aerial): use the 1961-69 aerial as a CHANGE DETECTOR, and build the
// review queue.
//
// Why the aerial does not measure width here
// ------------------------------------------
// It was tried, twice, and measured against the PLATEAU surface widths:
//
//   luminance (a road is the bright band)   median diff -1.3 m, 49% within 2 m
//   texture   (a road is the smooth band)   median diff +0.4 m, 45% within 2 m
//
// Both agree in central tendency and neither is usable per street: the
// per-edge spread of the texture estimate is 15 m at p90, and on the widest
// arterials it fails outright - 宮益坂 29.5 m read as 3.5 m, 道玄坂 21.7 m read
// as 1.0 m by luminance. The causes belong to the source, not the method:
// 0.97 m/px, monochrome, one side of the street in shadow, and parked vehicles,
// the tram and the pavement all indistinguishable from carriageway. In a 1969
// low-rise district the roofs are as bright as the road, which is the same
// reason the project's two earlier aerial auto-trace attempts broke down.
//
// The decisive argument is asymmetry of failure. The PLATEAU width is wrong in
// one direction and consistently - it is the 2025 road - so it can be looked
// for and corrected. The aerial estimate is wrong by scatter, so mixing it in
// would make the error untraceable.
//
// What it IS good for
// -------------------
// Aggregated to the named street, the same estimate stops being noise:
//
//   玉川通り   PLATEAU 10.1  aerial 10.0   agree
//   道玄坂     PLATEAU 20.3  aerial 14.5
//   旧山手通り  PLATEAU 21.9  aerial 12.5   <- widened after 1969?
//   明治通り    PLATEAU 15.3  aerial  6.0   <- widened after 1969?
//
// So the aerial is asked one question only: DID THIS STREET CHANGE? It never
// sets a width. A street it flags goes to a human, who reads the photograph and
// declares the 1969 width for the whole street.
//
// This script writes a QUEUE, not a decision. Nothing downstream reads it
// except the review UI and a person.
//
//   node content/tamaden-1969/scripts/detect-road-width-change.mjs [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { luminanceAt } from "./lib/aerial-sampler.mjs";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");
const CONSTANTS_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json");
const OSM_LAYER_PATH = resolve(REPO_ROOT, "public/tamaden-1969/corridor-streets-osm-v1.json");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-ROAD-REVIEW-QUEUE.json");
const WRITE = process.argv.includes("--write");

const K = JSON.parse(readFileSync(CONSTANTS_PATH, "utf8")).constants;
const DISAGREE_M = K.aerialDisagreeM.value;
const SPREAD_MAX_M = K.aerialSpreadMaxM.value;
const WIDTH_SPREAD_REVIEW_M = K.widthSpreadReviewM.value;
const MIN_SAMPLES = K.aerialMinSamples.value;

const BUILDINGS_PATH = resolve(REPO_ROOT, "public/tamaden-1969/buildings-runtime-v1.json");
const layer = JSON.parse(readFileSync(OSM_LAYER_PATH, "utf8"));
const roads = layer.roads;
const spans = layer.routeRibbonSpans ?? [];

const streetOf = (r) => (r.ref ? `ref:${r.ref}` : r.name ? `name:${String(r.name).replace(/\(.*\)/, "").trim()}` : null);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
/**
 * Length-weighted median.
 *
 * A plain median over a street's ways gives a 5 m slip road the same vote as a
 * 200 m main carriageway, and on 山手通り - which OSM splits into many short
 * links - that returned 8 m for a road whose main carriageways are twice that.
 * The question being asked is about the STREET, so the ways are weighted by how
 * much street they are.
 */
const weightedMedian = (pairs) => {
  const s = [...pairs].sort((a, b) => a.value - b.value);
  const total = s.reduce((sum, p) => sum + p.weight, 0);
  if (!total) return null;
  let acc = 0;
  for (const p of s) { acc += p.weight; if (acc >= total / 2) return p.value; }
  return s[s.length - 1].value;
};
const lengthOf = (road) => road.polyline.reduce((t, p, i, a) => (i ? t + Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) : 0), 0);
const iqr = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)] : 0; };
const round = (v) => Math.round(v * 10) / 10;

// ---- the aerial estimate: the smooth band across the road ------------------
// Texture, not brightness. See the header for why, and for what this can and
// cannot answer.
const REACH_M = 40;
const STEP_M = 0.5;
const TEXTURE_WINDOW_M = 2;
function textureAt(x, z, tx, tz) {
  const v = [];
  for (let s = -TEXTURE_WINDOW_M; s <= TEXTURE_WINDOW_M; s += 1) {
    const l = luminanceAt(x + tx * s, z + tz * s);
    if (l !== null) v.push(l);
  }
  if (v.length < 4) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
}
function bandWidthAt(x, z, ux, uz, tx, tz) {
  const profile = [];
  for (let l = -REACH_M; l <= REACH_M; l += STEP_M) profile.push({ l, v: textureAt(x + ux * l, z + uz * l, tx, tz) });
  const vals = profile.map((p) => p.v).filter((v) => v !== null);
  if (vals.length < profile.length * 0.8) return null;
  const sorted = [...vals].sort((a, b) => a - b);
  const threshold = (sorted[Math.floor(sorted.length * 0.25)] + sorted[Math.floor(sorted.length * 0.75)]) / 2;
  let run = null;
  let containing = null;
  for (const p of profile) {
    if (p.v !== null && p.v <= threshold) { if (!run) run = { a: p.l, b: p.l }; else run.b = p.l; }
    else if (run) { if (run.a <= 0 && run.b >= 0) containing = run; run = null; }
  }
  if (run && run.a <= 0 && run.b >= 0) containing = run;
  if (!containing) return null;
  const width = containing.b - containing.a + STEP_M;
  return width < REACH_M * 1.8 ? width : null;
}

// ---- the strongest change detector we have: displaced buildings -------------
//
// The aerial's texture estimate is noisy because it has to infer where the road
// is. This does not infer anything: it asks how much MEASURED 1969 building area
// is standing under the 2025 carriageway. Both sides of that comparison are
// measurements, so it is a far better signal than the texture estimate, and it
// points the same way - the streets it ranks highest are the ones that were
// widened.
//
// Measured 2026-08-27: 14.2% of all traced building area sits on modern
// carriageway, and it concentrates on 国道246号 (4,741 m2), 道玄坂 (3,126 m2)
// and 山手通り (1,952 m2).
const buildingsPkg = JSON.parse(readFileSync(BUILDINGS_PATH, "utf8"));
const displacedByStreet = new Map();
{
  const CELL = 25;
  const cells = new Map();
  const put = (k, v) => { if (!cells.has(k)) cells.set(k, []); cells.get(k).push(v); };
  for (const road of roads) {
    const half = Math.max(1.2, road.widthM / 2) + Math.abs(road.lateralOffsetM ?? 0);
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      for (let cx = Math.floor((Math.min(ax, bx) - half) / CELL); cx <= Math.floor((Math.max(ax, bx) + half) / CELL); cx += 1) {
        for (let cz = Math.floor((Math.min(az, bz) - half) / CELL); cz <= Math.floor((Math.max(az, bz) + half) / CELL); cz += 1) put(`${cx},${cz}`, { road, i });
      }
    }
  }
  const roadAt = (x, z) => {
    for (const { road, i } of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const half = Math.max(1.2, road.widthM / 2);
      const offset = road.lateralOffsetM ?? 0;
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      if (!len2) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      const len = Math.sqrt(len2);
      const px = ax + dx * t;
      const pz = az + dz * t;
      const lateral = (x - px) * (-dz / len) + (z - pz) * (dx / len);
      if (Math.abs(lateral - offset) <= half) return road;
    }
    return null;
  };
  for (const [bx, bz, headingHalf, bw, bd] of buildingsPkg.buildings) {
    const rad = (headingHalf * 0.5 * Math.PI) / 180;
    // runtime basis: width (hx, hz), depth (-hz, hx) - mirrored until 2026-10-16
    const hx = -Math.cos(rad);
    const hz = -Math.sin(rad);
    const x0 = bx / 100;
    const z0 = bz / 100;
    const w = bw / 100;
    const d = bd / 100;
    const nx = Math.max(2, Math.ceil(w));
    const nz = Math.max(2, Math.ceil(d));
    const cellArea = (w / nx) * (d / nz);
    for (let i = 0; i < nx; i += 1) {
      for (let j = 0; j < nz; j += 1) {
        const lx = -w / 2 + (w * (i + 0.5)) / nx;
        const lz = -d / 2 + (d * (j + 0.5)) / nz;
        const road = roadAt(x0 + lx * hx + lz * -hz, z0 + lx * hz + lz * hx);
        if (!road) continue;
        const key = streetOf(road);
        if (!key) continue;
        displacedByStreet.set(key, (displacedByStreet.get(key) ?? 0) + cellArea);
      }
    }
  }
}
const DISPLACED_REVIEW_M2 = 200;

// ---- streets stranded off the main network ---------------------------------
//
// After the later-road and centre rules, a handful of clusters are not reachable
// from the rest of the corridor. Measured, they are 6.8 to 27.3 m from their
// nearest neighbour - real gaps, where the way that used to carry the junction
// was a footway, a structure or simply outside the extract. Bridging 20 m of
// nothing would be inventing street, so they are reported to the review instead.
const strandedNodes = new Set();
{
  const adjacency = new Map();
  for (const r of roads) {
    if (!adjacency.has(r.startNode)) adjacency.set(r.startNode, []);
    if (!adjacency.has(r.endNode)) adjacency.set(r.endNode, []);
    adjacency.get(r.startNode).push(r.endNode);
    adjacency.get(r.endNode).push(r.startNode);
  }
  const seen = new Set();
  const groups = [];
  for (const node of adjacency.keys()) {
    if (seen.has(node)) continue;
    const stack = [node];
    seen.add(node);
    const members = [node];
    while (stack.length) {
      const here = stack.pop();
      for (const next of adjacency.get(here) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        members.push(next);
        stack.push(next);
      }
    }
    groups.push(members);
  }
  groups.sort((a, b) => b.length - a.length);
  for (const g of groups.slice(1)) for (const n of g) strandedNodes.add(n);
}

const byStreet = new Map();
for (const road of roads) {
  const key = streetOf(road);
  if (!key) continue;
  if (!byStreet.has(key)) byStreet.set(key, []);
  byStreet.get(key).push(road);
}
console.log(`named streets in the shipped network: ${byStreet.size}`);

const queue = [];
let measuredStreets = 0;
for (const [street, list] of byStreet) {
  const aerial = [];
  for (const road of list) {
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 12) continue;
      const tx = (bx - ax) / len;
      const tz = (bz - az) / len;
      for (let t = 6; t < len - 6; t += 5) {
        const w = bandWidthAt(ax + tx * t, az + tz * t, -tz, tx, tx, tz);
        if (w !== null) aerial.push(w);
      }
    }
  }
  const plateau = round(weightedMedian(list.map((r) => ({ value: r.widthM, weight: lengthOf(r) }))) ?? 0);
  const reasons = [];
  let aerialMedian = null;
  let aerialSpread = null;
  if (aerial.length >= 6) {
    measuredStreets += 1;
    aerialMedian = round(median(aerial));
    aerialSpread = round(iqr(aerial));
    if (aerial.length >= MIN_SAMPLES && Math.abs(plateau - aerialMedian) >= DISAGREE_M && aerialSpread <= SPREAD_MAX_M) {
      reasons.push(plateau > aerialMedian ? "aerial-narrower-widened-after-1969?" : "aerial-wider-narrowed-after-1969?");
    }
  }
  // the other three triggers of the old review queue
  if (list.some((r) => (r.widthSpreadM ?? 0) > WIDTH_SPREAD_REVIEW_M)) reasons.push("width-spread-within-a-way-too-large");
  if (list.some((r) => r.medianAmbiguous)) reasons.push("three-or-more-parallel-carriageways-median-rule-skipped");
  if (list.some((r) => strandedNodes.has(r.startNode) || strandedNodes.has(r.endNode))) reasons.push("not-reachable-from-the-rest-of-the-network");
  if (list.some((r) => typeof r.piercesBuildings === "number")) reasons.push("crosses-many-traced-1969-buildings-widening-or-later-road?");
  const nearSpan = list.some((r) => r.polyline.some(([x, z]) => {
    const ref = routeReferenceFor(x, z);
    return ref.offsetM < 40 && spans.some(([from, to]) => ref.distanceM >= from - 30 && ref.distanceM <= to + 30);
  }));
  if (nearSpan) reasons.push("adjacent-to-a-bare-stretch-of-the-tram-axis");
  const displacedM2 = Math.round(displacedByStreet.get(street) ?? 0);
  if (displacedM2 >= DISPLACED_REVIEW_M2) reasons.push("traced-1969-buildings-stand-under-this-carriageway");
  if (!reasons.length) continue;
  queue.push({
    street,
    reasons,
    ways: list.length,
    lengthM: Math.round(list.reduce((s, r) => s + lengthOf(r), 0)),
    plateauWidthM: plateau,
    aerialWidthM: aerialMedian,
    aerialSpreadM: aerialSpread,
    aerialSamples: aerial.length,
    displacedBuildingAreaM2: displacedM2,
    status: "unreviewed",
  });
}
queue.sort((a, b) => b.lengthM - a.lengthM);

console.log(`streets with enough aerial samples to compare: ${measuredStreets}`);
console.log(`\nreview queue: ${queue.length} streets`);
for (const q of queue.slice(0, 25)) {
  console.log(` ${q.street.padEnd(24)} ${String(q.lengthM).padStart(5)} m  PLATEAU ${String(q.plateauWidthM).padStart(6)}  aerial ${String(q.aerialWidthM ?? "-").padStart(6)} (spread ${q.aerialSpreadM ?? "-"}, n=${q.aerialSamples})`);
  console.log(`   displaced 1969 building area ${q.displacedBuildingAreaM2} m2 | ${q.reasons.join(", ")}`);
}
const byReason = new Map();
for (const q of queue) for (const r of q.reasons) byReason.set(r, (byReason.get(r) ?? 0) + 1);
console.log(`\nby reason: ${[...byReason].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join("  ")}`);

const out = {
  schemaVersion: "0.1.0",
  id: "REF-WRD-ROAD-REVIEW-QUEUE",
  builtBy: "content/tamaden-1969/scripts/detect-road-width-change.mjs",
  builtAt: new Date().toISOString(),
  aerialSourceMasterId: "GEO-GSI-ORT-02",
  method: {
    estimator: "texture (local luminance std-dev along the road), smooth band containing the centreline",
    unit: "named street",
    note: "航空写真は幅の値を決めない。街路単位で「変化したか」だけを問い、閾値を超えたものを人手へ回す。edge単位の推定ばらつきはp90で15mあり、値として採るには使えない。",
  },
  thresholds: { displacedReviewM2: DISPLACED_REVIEW_M2, disagreeM: DISAGREE_M, spreadMaxM: SPREAD_MAX_M, widthSpreadReviewM: WIDTH_SPREAD_REVIEW_M, minSamples: MIN_SAMPLES },
  streetsCompared: measuredStreets,
  queue,
};

if (!WRITE) console.log("\n(dry run - pass --write to save)");
else {
  writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
}
