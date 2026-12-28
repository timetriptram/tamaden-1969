// give the adopted street network OSM's centreline
// geometry wherever OSM and the PLATEAU skeleton describe the same street.
//
// Why
// ---
// Everything about a street's POSITION in this corridor has so far come from
// skeletonising PLATEAU 2025 road surfaces (build-road-network.mjs): rasterise
// at 1 m, Zhang-Suen thin, Douglas-Peucker at 1.5 m. That pipeline recovers the
// topology well and the shape badly. Measured on this corridor 2026-08-25, at
// essentially identical vertex density:
//
//   OSM ways        median 0.211 deg/m of turning, vertex spacing 20.0 m
//   PLATEAU skeleton median 1.779 deg/m,           vertex spacing 19.7 m
//
// - 8.4x more turning per metre for the same number of points, which is the
// "ギザギザ" the review started from. It is thinning noise, not street shape.
//
// What this step does NOT change
// ------------------------------
// Not the ADOPTION decision. Whether a street existed in 1969 is settled by the
// 1961-69 aerial photo review and the standing persistence assumption, all
// keyed to the PLATEAU edge id; this step only swaps the line an already
// adopted edge is drawn along, and only when OSM clearly describes the same
// street. An edge with no confident match keeps its PLATEAU geometry, so no
// street silently disappears.
//
// Not the epoch problem either. OSM is 2025, exactly like PLATEAU: this buys
// SHAPE, not historical position. It is worth doing because the back streets
// are adopted on the standing assumption that this district's fine street
// pattern is largely pre-war and persisted - and if a lane persisted, OSM's
// hand-drawn line for it is a better description of that lane than a raster
// skeleton of a merged 2025 surface.
//
// Licence: this step copies OSM geometry, so its output is a Derivative
// Database under ODbL 1.0. build-runtime-corridor.mjs keeps it in its own
// distribution file (Collective Database) so the obligation does not reach the
// PLATEAU terrain, the aerial-traced buildings, the route or the vehicle.
//
//   node content/tamaden-1969/scripts/match-osm-street-geometry.mjs [--write]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { enuFromGeo } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const NETWORK_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-road-network-v1.json");
const OSM_PATH = resolve(CONTENT_ROOT, "reference/raw/osm/shibuya-ohashi-highways.json");
const DECISIONS_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-ROAD-ADOPTION-DECISIONS.json");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-osm-street-match-v1.json");
const WRITE = process.argv.includes("--write");

// A match has to be close AND consistently close: a mean of 6 m with an
// excursion of 40 m is two different streets that happen to touch.
const MEAN_TOLERANCE_M = 6;
const MAX_TOLERANCE_M = 14;
// How much of the edge has to be explained by the one way. Below this the edge
// spans a junction that OSM splits differently, and stitching across it would
// invent a corner.
const MIN_COVERAGE = 0.7;
const SAMPLE_STEP_M = 4;
const PARALLEL_COS = 0.75;
// 首都高 did not exist in 1969 and runs directly over 玉川通り; it must never be
// matched to a street. Same exclusion as reconstruct-route-carriageway.mjs.
const DRIVEABLE = new Set([
  "trunk", "primary", "secondary", "tertiary",
  "unclassified", "residential", "living_street", "service", "pedestrian",
]);

if (!existsSync(OSM_PATH)) {
  console.error(`missing ${OSM_PATH}\nOSM is git-ignored under ODbL; re-fetch before running this step.`);
  process.exit(1);
}
const network = JSON.parse(readFileSync(NETWORK_PATH, "utf8"));
const overrides = JSON.parse(readFileSync(DECISIONS_PATH, "utf8")).decisions ?? {};
const osmRaw = readFileSync(OSM_PATH);
const osm = JSON.parse(osmRaw);

const ways = [];
for (const w of osm.elements) {
  if (!w.geometry || !w.tags || !DRIVEABLE.has(w.tags.highway)) continue;
  if (w.tags.highway === "service" && w.tags.service === "parking_aisle") continue;
  const points = w.geometry.map((g) => { const p = enuFromGeo(g.lat, g.lon); return [p.x, p.z]; });
  if (points.length < 2) continue;
  ways.push({
    id: w.id,
    highway: w.tags.highway,
    name: w.tags.name ?? w.tags["name:ja"] ?? null,
    lanes: w.tags.lanes ? Number(w.tags.lanes) : null,
    points,
  });
}
console.log(`OSM driveable ways: ${ways.length}`);

// ---- spatial index over OSM segments ----
const CELL = 40;
const bins = new Map();
const key = (i, j) => `${i},${j}`;
for (const w of ways) {
  for (let i = 1; i < w.points.length; i += 1) {
    const a = w.points[i - 1];
    const b = w.points[i];
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minZ = Math.min(a[1], b[1]);
    const maxZ = Math.max(a[1], b[1]);
    for (let ci = Math.floor(minX / CELL); ci <= Math.floor(maxX / CELL); ci += 1) {
      for (let cj = Math.floor(minZ / CELL); cj <= Math.floor(maxZ / CELL); cj += 1) {
        const k = key(ci, cj);
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push({ way: w, a, b, i });
      }
    }
  }
}
function nearbySegments(x, z) {
  const out = [];
  const ci = Math.floor(x / CELL);
  const cj = Math.floor(z / CELL);
  for (let di = -1; di <= 1; di += 1) {
    for (let dj = -1; dj <= 1; dj += 1) {
      const b = bins.get(key(ci + di, cj + dj));
      if (b) out.push(...b);
    }
  }
  return out;
}
function project(px, pz, a, b) {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const l2 = vx * vx + vz * vz;
  let t = l2 ? ((px - a[0]) * vx + (pz - a[1]) * vz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return { distance: Math.hypot(px - (a[0] + vx * t), pz - (a[1] + vz * t)), t };
}
/** Arc length from a way's start to (segmentIndex, t). */
function arcLength(w, i, t) {
  let s = 0;
  for (let k = 1; k < i; k += 1) s += Math.hypot(w.points[k][0] - w.points[k - 1][0], w.points[k][1] - w.points[k - 1][1]);
  const a = w.points[i - 1];
  const b = w.points[i];
  return s + Math.hypot(b[0] - a[0], b[1] - a[1]) * t;
}
/** The way's own vertices between two arc lengths, endpoints interpolated. */
function sliceWay(w, fromS, toS) {
  const [s0, s1] = fromS <= toS ? [fromS, toS] : [toS, fromS];
  const out = [];
  let acc = 0;
  const at = (i, t) => [
    w.points[i - 1][0] + (w.points[i][0] - w.points[i - 1][0]) * t,
    w.points[i - 1][1] + (w.points[i][1] - w.points[i - 1][1]) * t,
  ];
  for (let i = 1; i < w.points.length; i += 1) {
    const segLen = Math.hypot(w.points[i][0] - w.points[i - 1][0], w.points[i][1] - w.points[i - 1][1]);
    const segStart = acc;
    const segEnd = acc + segLen;
    if (segEnd >= s0 && segStart <= s1) {
      const tA = segLen ? Math.max(0, (s0 - segStart) / segLen) : 0;
      const tB = segLen ? Math.min(1, (s1 - segStart) / segLen) : 1;
      if (!out.length) out.push(at(i, tA));
      out.push(at(i, tB));
    }
    acc = segEnd;
  }
  return out.length >= 2 ? out : null;
}
const round2 = (p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];

function headingChangePerM(points) {
  let turned = 0;
  let length = 0;
  for (let i = 2; i < points.length; i += 1) {
    const a = Math.atan2(points[i - 1][1] - points[i - 2][1], points[i - 1][0] - points[i - 2][0]);
    const b = Math.atan2(points[i][1] - points[i - 1][1], points[i][0] - points[i - 1][0]);
    let d = Math.abs(b - a);
    while (d > Math.PI) d = Math.abs(d - 2 * Math.PI);
    turned += (d * 180) / Math.PI;
    length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return length > 0 ? turned / length : 0;
}
const median = (a) => { if (!a.length) return null; const v = [...a].sort((x, y) => x - y); return v[v.length >> 1]; };

// ---- match every adopted edge ----
const matches = [];
const unmatched = [];
let adoptedCount = 0;
let reinstatedCount = 0;
for (const edge of network.edges) {
  const override = overrides[edge.id];
  const status = override ? override.status : edge.adoption.status;
  if (status !== "adopted") continue;
  adoptedCount += 1;
  // Adopted on the sheet's evidence but with an unusable PLATEAU width, because
  // the modern surface it was measured from is the rebuilt road. Tracked here
  // only so the run reports how many such arterials got an OSM line; the width
  // substitution itself happens in build-runtime-corridor.mjs.
  const widthUnusable = edge.adoption.widthUsable === false;
  if (widthUnusable) reinstatedCount += 1;

  // sample the edge and ask which way each sample belongs to
  const samples = [];
  for (let i = 1; i < edge.polyline.length; i += 1) {
    const a = edge.polyline[i - 1];
    const b = edge.polyline[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(len / SAMPLE_STEP_M));
    for (let k = 0; k < steps; k += 1) {
      const t = k / steps;
      samples.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / (len || 1), (b[1] - a[1]) / (len || 1)]);
    }
  }
  samples.push([...edge.polyline[edge.polyline.length - 1], 0, 0]);

  const perWay = new Map();
  for (const [px, pz, tx, tz] of samples) {
    let best = null;
    for (const seg of nearbySegments(px, pz)) {
      const ex = seg.b[0] - seg.a[0];
      const ez = seg.b[1] - seg.a[1];
      const el = Math.hypot(ex, ez) || 1;
      if (tx || tz) {
        if (Math.abs((ex / el) * tx + (ez / el) * tz) < PARALLEL_COS) continue;
      }
      const r = project(px, pz, seg.a, seg.b);
      if (r.distance > MAX_TOLERANCE_M) continue;
      if (!best || r.distance < best.distance) best = { distance: r.distance, seg, t: r.t };
    }
    if (!best) continue;
    const wid = best.seg.way.id;
    if (!perWay.has(wid)) perWay.set(wid, { way: best.seg.way, hits: [] });
    perWay.get(wid).hits.push({ distance: best.distance, s: arcLength(best.seg.way, best.seg.i, best.t) });
  }

  let chosen = null;
  for (const { way, hits } of perWay.values()) {
    const coverage = hits.length / samples.length;
    if (coverage < MIN_COVERAGE) continue;
    const mean = hits.reduce((a, h) => a + h.distance, 0) / hits.length;
    const max = Math.max(...hits.map((h) => h.distance));
    if (mean > MEAN_TOLERANCE_M || max > MAX_TOLERANCE_M) continue;
    if (!chosen || coverage > chosen.coverage || (coverage === chosen.coverage && mean < chosen.mean)) {
      chosen = { way, coverage, mean, max, hits };
    }
  }
  if (!chosen) { unmatched.push({ id: edge.id, reason: perWay.size ? "no way explains enough of it" : "nothing within tolerance" }); continue; }

  const arcs = chosen.hits.map((h) => h.s);
  const line = sliceWay(chosen.way, Math.min(...arcs), Math.max(...arcs));
  if (!line) { unmatched.push({ id: edge.id, reason: "slice degenerate" }); continue; }

  matches.push({
    edgeId: edge.id,
    widthUnusable: widthUnusable || undefined,
    osmWayId: chosen.way.id,
    osmHighway: chosen.way.highway,
    osmName: chosen.way.name,
    osmLanes: chosen.way.lanes,
    polyline: line.map(round2),
    meanOffsetM: Math.round(chosen.mean * 100) / 100,
    maxOffsetM: Math.round(chosen.max * 100) / 100,
    coverage: Math.round(chosen.coverage * 1000) / 1000,
    plateauJaggednessDegPerM: Math.round(headingChangePerM(edge.polyline) * 1000) / 1000,
    osmJaggednessDegPerM: Math.round(headingChangePerM(line) * 1000) / 1000,
  });
}

const before = matches.map((m) => m.plateauJaggednessDegPerM).filter((v) => v > 0);
const after = matches.map((m) => m.osmJaggednessDegPerM).filter((v) => v >= 0);

const out = {
  schemaVersion: "0.1.0",
  id: "REF-GEO-OSM-STREET-MATCH-V1",
  frame: network.frame,
  licence: {
    licenceId: "ODbL-1.0",
    url: "https://www.openstreetmap.org/copyright",
    attribution: "© OpenStreetMap contributors",
    note:
      "`matches[].polyline` は OpenStreetMap のジオメトリを複製したものであり、この文書は派生データベース（Derivative Database）として ODbL 1.0 に従う。"
      + "採否判定・幅・route線形はOSM由来ではないが、この文書に同梱される限り同じ配布単位に属する。"
      + "配布時は Collective Database として分離する（build-runtime-corridor.mjs）。",
  },
  provenance: {
    geometry: { basis: "osm-copied", note: "採用済みedgeに対応するOSM wayの中心線をそのまま採る。OSMもPLATEAUも2025年であり、これが買うのは形状であって1969年の位置ではない。" },
    adoption: { basis: "unchanged", note: "1969年に存在したかの判定は据え置き。この手順は採用済みedgeの線形だけを差し替える。" },
    osm: {
      sourceId: "REF-GEO-OSM-CORRIDOR-CONTROL",
      endpoint: "https://overpass-api.de/api/interpreter",
      fetchedBytes: osmRaw.length,
      sha256: createHash("sha256").update(osmRaw).digest("hex"),
    },
    thresholds: { meanToleranceM: MEAN_TOLERANCE_M, maxToleranceM: MAX_TOLERANCE_M, minCoverage: MIN_COVERAGE, parallelCos: PARALLEL_COS },
    generatedBy: "content/tamaden-1969/scripts/match-osm-street-geometry.mjs",
    generatedAt: new Date().toISOString(),
  },
  metrics: {
    adoptedEdges: adoptedCount,
    widthUnusableArterials: reinstatedCount,
    widthUnusableMatched: matches.filter((m) => m.widthUnusable).length,
    matched: matches.length,
    unmatched: unmatched.length,
    matchedFraction: Math.round((matches.length / adoptedCount) * 1000) / 1000,
    medianJaggednessBefore: before.length ? Math.round(median(before) * 1000) / 1000 : null,
    medianJaggednessAfter: after.length ? Math.round(median(after) * 1000) / 1000 : null,
    medianMeanOffsetM: Math.round(median(matches.map((m) => m.meanOffsetM)) * 100) / 100,
  },
  matches,
  unmatched,
};

console.log(`adopted edges     ${adoptedCount}`);
console.log(`adopted with an unusable PLATEAU width (arterials confirmed on the 1961-69 aerial photo): ${reinstatedCount}, of which matched to OSM ${matches.filter((m) => m.widthUnusable).length}`);
console.log(`matched to OSM    ${matches.length} (${(out.metrics.matchedFraction * 100).toFixed(1)}%)`);
console.log(`kept on PLATEAU   ${unmatched.length}`);
console.log(`median offset between the two lines: ${out.metrics.medianMeanOffsetM} m`);
console.log(`jaggedness  before ${out.metrics.medianJaggednessBefore} deg/m  ->  after ${out.metrics.medianJaggednessAfter} deg/m`);

if (WRITE) {
  writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
} else {
  console.log(`\n(dry run; pass --write)`);
}
