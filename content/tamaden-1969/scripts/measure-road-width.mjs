// measure each OSM graph edge's carriageway width off the PLATEAU
// road surfaces, perpendicular to the OSM centreline.
//
// Why not OSM's own width
// -----------------------
// OSM cannot be the width master here. This extract carries `width` on 8 ways
// out of 1,908 and `lanes` on 243; a network built on those would be four
// fifths guesswork. PLATEAU, by contrast, publishes the road SURFACE as a
// polygon for the whole corridor - 1,710 of them - which is a measurement of
// something real, even if the something is 2025.
//
// Why not the old distance transform
// ----------------------------------
// build-road-network.mjs took width from the inverted distance transform of a
// 1 m raster of those polygons, at the skeleton cell. That measures the radius
// of the largest circle fitting inside the surface at that point, which is the
// same as half the width only where the road is straight and alone. At a
// junction the circle grows into the cross street and the "width" balloons; at
// a seam between two abutting PLATEAU polygons it collapses. Casting a ray
// perpendicular to a known centreline measures the width of THAT road, in the
// direction the road is actually crossed.
//
// Marching, not ray-crossing: a wide arterial in PLATEAU is several abutting
// polygons, so the first boundary crossed is often an internal seam rather
// than the kerb. The march steps outward and asks "am I still on road
// surface?", which walks straight over a seam and stops at the real edge.
//
// Marching over seams alone is not enough, and measuring it showed why: down
// 玉川通り the surface is continuous from the main carriageway across the slip
// roads to the far frontage, so the march ran to a median of 39 m - the width
// of the whole 2025 road corridor, not of the street. The march therefore also
// stops where the surface stops belonging to THIS road: at each step it asks
// which carriageway centreline is nearest, and halts as soon as the answer is
// some other edge. Each road gets its own share of the surface, so a divided
// arterial reports its carriageways separately instead of as one slab, and a
// street next to a plaza does not annex it.
//
// The consequence matters downstream and is deliberate: because neighbouring
// carriageways stop at the same boundary, their measured widths TILE the
// surface rather than overlapping or leaving a gap. OSM splits 玉川通り into a
// way per direction plus slip roads - 9.35 m each - and the mesher draws them
// at those widths abutting, which comes out as one continuous ~19 m of asphalt
// with no seam. So no "these two ways are really one 1969 street" merge rule is
// needed, and none is invented here.
//
// What the number is, and is not
// ------------------------------
// It is the 2025 road surface, measured. It is NOT a 1969 measurement and must
// never be promoted to one: `widthBasis` travels with every value and says so.
// `lanes` is carried alongside as an INDEPENDENT cross-check and the two are
// never averaged - where they disagree the edge is reported, because a
// disagreement means one of them is describing a different road.
//
// 都市高速道路 (tran functionCode 5) is excluded from the surface, as it is
// everywhere else in this pipeline: the Shuto Expressway is 1971 and later and
// its deck would otherwise be measured as part of the street beneath it.
//
//   node content/tamaden-1969/scripts/measure-road-width.mjs [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { pointInRing } from "./lib/geometry2d.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const GRAPH_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json");
const TRAN_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-tran-v1.json");
const WRITE = process.argv.includes("--write");

const SAMPLE_STEP_M = 5;
// Do not sample within this of either end: at a junction the perpendicular ray
// runs down the cross street's throat and measures it instead.
const END_CLEARANCE_M = 6;
const MARCH_STEP_M = 0.5;
const MARCH_REFINE_M = 0.0625;
const MAX_HALF_WIDTH_M = 30;
// Below this the "road" is a footway edge or a polygon gap, not a carriageway.
const MIN_WIDTH_M = 1.6;
// A lane on a 1960s-70s Japanese arterial. Used ONLY to cross-check, never to
// set the width.
const LANE_WIDTH_M = 3.25;
const LANE_DISAGREEMENT_M = 6;

const graph = JSON.parse(readFileSync(GRAPH_PATH, "utf8"));
const tran = JSON.parse(readFileSync(TRAN_PATH, "utf8"));

// ---- road surface, indexed ------------------------------------------------
const CELL = 20;
const cells = new Map();
const rings = [];
let excludedExpressway = 0;
for (const road of tran.roads) {
  if (road.functionCode === "5") { excludedExpressway += 1; continue; }
  for (const ring of road.rings) {
    if (ring.length < 4) continue;
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (const [x, z] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const index = rings.length;
    rings.push({ ring, minX, maxX, minZ, maxZ });
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx += 1) {
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz += 1) {
        const key = `${cx},${cz}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(index);
      }
    }
  }
}
console.log(`PLATEAU surface: ${rings.length} rings (excluded ${excludedExpressway} expressway roads), ${cells.size} index cells`);


function onRoadSurface(x, z) {
  const candidates = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
  if (!candidates) return false;
  for (const index of candidates) {
    const entry = rings[index];
    if (x < entry.minX || x > entry.maxX || z < entry.minZ || z > entry.maxZ) continue;
    if (pointInRing(x, z, entry.ring)) return true;
  }
  return false;
}

// ---- carriageway centrelines, indexed: who owns which piece of surface ----
// Footways and indoor ways are deliberately absent. A pavement running beside
// a street would otherwise claim the near half of it and halve the width.
const CARRIAGEWAY_KINDS = new Set([
  "motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "road",
  "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link",
]);
// 地面を走る道か。高架の首都高（`layer` が正の motorway・motorway_link）とトンネルは、地面の路面を使わない。
// 首都高でない `layer` が正の道（川の橋、立体交差の取付）は地面の道として描くので、地面の道に数える
// （build-runtime-modern.mjs の「高架」と同じ分け方）。
const isAtGrade = (edge) => {
  const tunnel = edge.attributes.tunnel && edge.attributes.tunnel !== "no";
  const elevatedExpressway = Number(edge.attributes.layer ?? 0) > 0 && (edge.osmKind === "motorway" || edge.osmKind === "motorway_link");
  return !tunnel && !elevatedExpressway;
};
const centreSegments = [];
const centreCells = new Map();
for (const edge of graph.edges) {
  if (!CARRIAGEWAY_KINDS.has(edge.osmKind)) continue;
  for (let i = 1; i < edge.polyline.length; i += 1) {
    const index = centreSegments.length;
    const a = edge.polyline[i - 1];
    const b = edge.polyline[i];
    centreSegments.push({ edgeId: edge.id, wayId: edge.osmWayId, a, b, atGrade: isAtGrade(edge) });
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minZ = Math.min(a[1], b[1]);
    const maxZ = Math.max(a[1], b[1]);
    for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx += 1) {
      for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz += 1) {
        const key = `${cx},${cz}`;
        if (!centreCells.has(key)) centreCells.set(key, []);
        centreCells.get(key).push(index);
      }
    }
  }
}
console.log(`carriageway centrelines: ${centreSegments.length} segments indexed for ownership`);

function pointSegmentDistance(px, pz, [ax, az], [bx, bz]) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  let t = lengthSquared === 0 ? 0 : ((px - ax) * dx + (pz - az) * dz) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Is this point still nearer to `wayId`'s centreline than to any other road's? */
function ownedBy(x, z, wayId, ownDistance, atGradeOnly = false) {
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      for (const index of centreCells.get(`${cx + dx},${cz + dz}`) ?? []) {
        const segment = centreSegments[index];
        if (segment.wayId === wayId) continue; // the same street, including its own other segments
        if (atGradeOnly && !segment.atGrade) continue; // 上を渡る高架・下を通るトンネルは、地面の路面を取り合わない
        if (pointSegmentDistance(x, z, segment.a, segment.b) < ownDistance) return false;
      }
    }
  }
  return true;
}

/**
 * Distance from (x,z) to where this road's surface ends along (nx,nz):
 * whichever comes first, the edge of the paved surface or the point where a
 * different street's centreline is nearer than this one.
 */
function marchToEdge(x, z, nx, nz, wayId) {
  let last = 0;
  for (let d = MARCH_STEP_M; d <= MAX_HALF_WIDTH_M; d += MARCH_STEP_M) {
    const px = x + nx * d;
    const pz = z + nz * d;
    if (!onRoadSurface(px, pz) || !ownedBy(px, pz, wayId, d)) {
      // bisect between the last point known to be ours and this one
      let lo = last;
      let hi = d;
      while (hi - lo > MARCH_REFINE_M) {
        const mid = (lo + hi) / 2;
        const mx = x + nx * mid;
        const mz = z + nz * mid;
        if (onRoadSurface(mx, mz) && ownedBy(mx, mz, wayId, mid)) lo = mid; else hi = mid;
      }
      return lo;
    }
    last = d;
  }
  return null; // still ours at MAX_HALF_WIDTH_M: a plaza, forecourt or interchange
}

/**
 * 地面の道どうしだけで路面を分け合ったときの、(x,z) から (nx,nz) の向きの取り分。
 *
 * 上の `marchToEdge` は、高架やトンネルの中心線にも路面を譲る。玉川通りでは、真上の首都高3号線の中心線が
 * 道路の真ん中の約 18 m を取り、地面の上下線は外側の約 9 m ずつしか取れなかった（高架は地面に描かないので、
 * 真ん中は道の無い地面になった）。こちらは地面の道の中心線とだけ比べる。
 * `edge` は止まった訳："surface" は PLATEAU の道路の面の縁、"neighbour" は隣の地面の道との境。
 */
function marchAtGrade(x, z, nx, nz, wayId) {
  const mine = (d) => {
    const px = x + nx * d;
    const pz = z + nz * d;
    if (!onRoadSurface(px, pz)) return "surface";
    return ownedBy(px, pz, wayId, d, true) ? null : "neighbour";
  };
  let last = 0;
  for (let d = MARCH_STEP_M; d <= MAX_HALF_WIDTH_M; d += MARCH_STEP_M) {
    const stop = mine(d);
    if (stop) {
      let lo = last;
      let hi = d;
      while (hi - lo > MARCH_REFINE_M) {
        const mid = (lo + hi) / 2;
        if (mine(mid)) hi = mid; else lo = mid;
      }
      return { reachM: lo, edge: stop };
    }
    last = d;
  }
  return null;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const round = (v) => Math.round(v * 100) / 100;

// ---- measure ---------------------------------------------------------------
const counts = { measured: 0, offSurface: 0, unbounded: 0, tooNarrow: 0 };
const laneDisagreements = [];

for (const edge of graph.edges) {
  const widths = [];
  const shares = [];
  const atGrade = isAtGrade(edge);
  let offSurface = 0;
  let unbounded = 0;

  // walk the polyline, skipping the ends
  let travelled = 0;
  const total = edge.lengthM;
  for (let i = 1; i < edge.polyline.length; i += 1) {
    const [ax, az] = edge.polyline[i - 1];
    const [bx, bz] = edge.polyline[i];
    const dx = bx - ax;
    const dz = bz - az;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const nx = -dz / length;
    const nz = dx / length;
    for (let t = 0; t < length; t += SAMPLE_STEP_M) {
      const along = travelled + t;
      if (along < END_CLEARANCE_M || along > total - END_CLEARANCE_M) continue;
      const x = ax + (dx / length) * t;
      const z = az + (dz / length) * t;
      if (!onRoadSurface(x, z)) { offSurface += 1; continue; }
      if (atGrade) {
        const shareLeft = marchAtGrade(x, z, nx, nz, edge.osmWayId);
        const shareRight = marchAtGrade(x, z, -nx, -nz, edge.osmWayId);
        if (shareLeft && shareRight) shares.push([shareLeft, shareRight]);
      }
      const left = marchToEdge(x, z, nx, nz, edge.osmWayId);
      const right = marchToEdge(x, z, -nx, -nz, edge.osmWayId);
      if (left === null || right === null) { unbounded += 1; continue; }
      widths.push(left + right);
    }
    travelled += length;
  }

  // 地面の道どうしで分け合った取り分。`widthM`（1969年版も読む）は変えず、別の欄に持つ。
  // 左は中心線の進む向きの左（runtime の `lateralOffsetM` と同じ向き）。
  delete edge.atGradeShare;
  if (shares.length) {
    const side = (k) => {
      const reachM = median(shares.map((pair) => pair[k].reachM));
      const surface = shares.filter((pair) => pair[k].edge === "surface").length;
      return { reachM: round(reachM), edge: surface * 2 >= shares.length ? "surface" : "neighbour" };
    };
    const left = side(0);
    const right = side(1);
    if (left.reachM + right.reachM >= MIN_WIDTH_M) {
      edge.atGradeShare = { leftM: left.reachM, rightM: right.reachM, leftEdge: left.edge, rightEdge: right.edge, sampleCount: shares.length };
    }
  }

  const measured = median(widths);
  const lanes = Number.parseInt(edge.attributes.lanes ?? "", 10);
  const laneWidthM = Number.isFinite(lanes) ? round(lanes * LANE_WIDTH_M) : null;

  if (measured === null) {
    // Nothing usable. An edge with no PLATEAU surface under it is normally a
    // footway or an indoor way; either way it has no measured width and must
    // say so rather than inherit a default.
    edge.widthM = laneWidthM;
    edge.widthBasis = laneWidthM === null ? "unmeasured" : "osm-lanes-only";
    edge.widthEvidence = { sampleCount: 0, offSurfaceSamples: offSurface, unboundedSamples: unbounded, laneWidthM };
    if (laneWidthM === null) counts.offSurface += 1; else counts.unbounded += 1;
    continue;
  }
  if (measured < MIN_WIDTH_M) {
    edge.widthM = laneWidthM ?? round(measured);
    edge.widthBasis = laneWidthM === null ? "plateau-surface-implausibly-narrow" : "osm-lanes-surface-implausibly-narrow";
    edge.widthEvidence = { medianM: round(measured), sampleCount: widths.length, laneWidthM };
    counts.tooNarrow += 1;
    continue;
  }

  edge.widthM = round(measured);
  edge.widthBasis = "median-of-perpendicular-plateau-surface-crossings";
  edge.widthEvidence = {
    medianM: round(measured),
    minM: round(Math.min(...widths)),
    maxM: round(Math.max(...widths)),
    sampleCount: widths.length,
    offSurfaceSamples: offSurface,
    unboundedSamples: unbounded,
    laneWidthM,
    // Never averaged with the measurement. A large gap means the OSM way and
    // the PLATEAU polygon are describing different roads, which is a finding.
    laneCrossCheck: laneWidthM === null ? null : round(measured - laneWidthM),
  };
  counts.measured += 1;
  if (laneWidthM !== null && Math.abs(measured - laneWidthM) > LANE_DISAGREEMENT_M) {
    laneDisagreements.push({ id: edge.id, name: edge.attributes.name ?? null, kind: edge.osmKind, measuredM: round(measured), laneWidthM, lanes });
  }
}

// ---- one width per OSM way ---------------------------------------------
//
// The edge is the unit of CONNECTION, not the unit a street's character lives
// in. Drawn per edge, one street's width jumps by a few metres every time the
// graph splits it at a junction, and in plan that reads as a street breaking up.
//
// The OSM way is the unit a mapper drew as one continuous stretch, and measured
// on this corridor it behaves like one: within a way the per-edge widths have a
// median IQR of 0.7 m. Rolling them up to a single robust median costs almost
// nothing. The named street is NOT the right unit - 道玄坂 genuinely runs from
// 6.5 m at the bottom to 21 m at the top, and only 40% of adopted edges carry a
// name at all.
//
// The spread travels with the value as `widthSpreadM`. It is the declared
// uncertainty of the measurement: the renderer ignores it, the review reads it.
{
  const byWay = new Map();
  for (const edge of graph.edges) {
    if (edge.widthBasis !== "median-of-perpendicular-plateau-surface-crossings") continue;
    if (!byWay.has(edge.osmWayId)) byWay.set(edge.osmWayId, []);
    byWay.get(edge.osmWayId).push(edge);
  }
  let rolled = 0;
  let maxShift = 0;
  for (const [, edges] of byWay) {
    const widths = edges.map((e) => e.widthM).sort((a, b) => a - b);
    const wayWidth = round(median(widths));
    const spread = round(widths[Math.floor(widths.length * 0.75)] - widths[Math.floor(widths.length * 0.25)]);
    for (const edge of edges) {
      maxShift = Math.max(maxShift, Math.abs(edge.widthM - wayWidth));
      edge.widthEvidence = { ...edge.widthEvidence, edgeMedianM: edge.widthM };
      edge.widthM = wayWidth;
      edge.widthSpreadM = spread;
      edge.widthUnit = "osm-way";
    }
    if (edges.length > 1) rolled += 1;
  }
  const spreads = [...byWay.values()].filter((e) => e.length > 1)
    .map((e) => e[0].widthSpreadM).sort((a, b) => a - b);
  console.log(`\nwidth rolled up to the OSM way: ${byWay.size} ways (${rolled} with more than one edge)`);
  console.log(`  within-way spread (IQR): median ${spreads.length ? spreads[spreads.length >> 1] : 0} m, p90 ${spreads.length ? spreads[Math.floor(spreads.length * 0.9)] : 0} m`);
  console.log(`  largest single edge moved by the roll-up: ${round(maxShift)} m`);
}

// 取り分も OSM way ごとに1つにする（幅と同じ訳）。縁の種類は、way の中で多い方。
{
  const byWay = new Map();
  for (const edge of graph.edges) {
    if (!edge.atGradeShare) continue;
    if (!byWay.has(edge.osmWayId)) byWay.set(edge.osmWayId, []);
    byWay.get(edge.osmWayId).push(edge);
  }
  let wider = 0;
  for (const [, edges] of byWay) {
    const of = (key) => round(median(edges.map((e) => e.atGradeShare[key])));
    const kind = (key) => (edges.filter((e) => e.atGradeShare[key] === "surface").length * 2 >= edges.length ? "surface" : "neighbour");
    const share = { leftM: of("leftM"), rightM: of("rightM"), leftEdge: kind("leftEdge"), rightEdge: kind("rightEdge"), sampleCount: edges.reduce((sum, e) => sum + e.atGradeShare.sampleCount, 0), unit: "osm-way" };
    for (const edge of edges) edge.atGradeShare = share;
    if (typeof edges[0].widthM === "number" && share.leftM + share.rightM > edges[0].widthM + 1) wider += 1;
  }
  console.log(`\nat-grade share: ${byWay.size} ways; ${wider} are more than 1 m wider than the width that yields to elevated and tunnel centrelines`);
}

const measuredWidths = graph.edges.filter((e) => e.widthBasis === "median-of-perpendicular-plateau-surface-crossings").map((e) => e.widthM);
measuredWidths.sort((a, b) => a - b);
const pct = (p) => (measuredWidths.length ? measuredWidths[Math.floor(measuredWidths.length * p)] : null);

console.log(`\nwidth measured for ${counts.measured} edges of ${graph.edges.length}`);
console.log(`  no surface under the edge : ${counts.offSurface} (no width at all)`);
console.log(`  lanes only / unbounded    : ${counts.unbounded}`);
console.log(`  surface implausibly narrow: ${counts.tooNarrow}`);
console.log(`  measured width percentiles: p10=${pct(0.1)} p25=${pct(0.25)} p50=${pct(0.5)} p75=${pct(0.75)} p90=${pct(0.9)} max=${measuredWidths.at(-1)}`);
console.log(`\nlanes disagrees with the surface by >${LANE_DISAGREEMENT_M} m on ${laneDisagreements.length} edges (reported, not averaged)`);
for (const d of laneDisagreements.slice(0, 10)) console.log(`  ${d.id} ${d.name ?? "(unnamed)"} ${d.kind}: surface ${d.measuredM} m vs ${d.lanes} lanes = ${d.laneWidthM} m`);

for (const name of ["玉川通り", "道玄坂"]) {
  const es = graph.edges.filter((e) => (e.attributes.name ?? "").startsWith(name) && e.widthBasis === "median-of-perpendicular-plateau-surface-crossings");
  console.log(`  ${name}: ${es.length} measured, median width ${round(median(es.map((e) => e.widthM)) ?? 0)} m`);
}

graph.widthSummary = {
  method: "content/tamaden-1969/scripts/measure-road-width.mjs",
  measuredAt: new Date().toISOString(),
  sourceMasterIds: tran.provenance.sourceMasterIds,
  sourceRepresentedYear: 2025,
  sampleStepM: SAMPLE_STEP_M,
  endClearanceM: END_CLEARANCE_M,
  maxHalfWidthM: MAX_HALF_WIDTH_M,
  minWidthM: MIN_WIDTH_M,
  laneWidthM: LANE_WIDTH_M,
  laneDisagreementM: LANE_DISAGREEMENT_M,
  excludedExpresswayRoadCount: excludedExpressway,
  counts,
  percentiles: { p10: pct(0.1), p25: pct(0.25), p50: pct(0.5), p75: pct(0.75), p90: pct(0.9) },
  widthUnit: "osm-way",
  widthUnitNote: "幅はOSM way単位で1つ。edgeは接続の単位であって街路の性格の単位ではない。way内の実測のロバスト中央値を採り、IQRを widthSpreadM として持ち回る。",
  laneDisagreementCount: laneDisagreements.length,
  laneDisagreements,
  note: "幅は2025年のPLATEAU路面をOSM中心線に直交して実測した値であり、1969年の実測ではない。`widthBasis`を必ず持ち回り、宣言値へ格上げしない。OSMの`lanes`は独立のクロスチェックにのみ使い、実測値と平均しない。都市高速道路(functionCode 5)は路面から除外している。",
};

if (!WRITE) {
  console.log("\n(dry run - pass --write to save)");
} else {
  writeFileSync(GRAPH_PATH, `${JSON.stringify(graph)}\n`, "utf8");
  console.log(`\nwrote ${GRAPH_PATH}`);
}
