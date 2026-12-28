// turn PLATEAU's road SURFACES into an actual road
// NETWORK — centrelines, junction nodes, and per-edge width — because the
// source data has none of that (no lod0 network, no junctions; verified
// 2026-08-19). "道路・交差点を密に" needs the junctions specifically.
//
// Pipeline: rasterise road polygons -> Zhang-Suen thinning to a 1-cell
// skeleton -> trace the skeleton into a graph (nodes where a skeleton pixel
// has other than exactly 2 neighbours) -> simplify each edge with
// Douglas-Peucker -> width per edge from the inverted distance transform.
//
// Then every edge is scored against the 1961-69 aerial photo. Read the
// calibration note on `photoEvidence` below before trusting that number: it
// is triage, not a verdict.
//
//   node content/tamaden-1969/scripts/build-road-network.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { createGrid, fillRing, distanceTransform, thin, close, pruneSpurs } from "./lib/raster.mjs";
import { luminanceAt } from "./lib/aerial-sampler.mjs";
import { geoFromEnu, routeReferenceFor } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const TRAN_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-tran-v1.json");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-road-network-v1.json");

const CELL_M = 1;
const SIMPLIFY_TOLERANCE_M = 1.5;
// A dead-end branch shorter than this off a junction is a thinning artefact
// from an irregular carriageway boundary, not a street. Junction-to-junction
// edges are kept at ANY length - short links between adjacent junctions are
// exactly what a dense urban network is made of, and filtering them by length
// (the first attempt) destroyed the junction structure entirely.
const SPUR_MAX_LENGTH_M = 12;
const MIN_DEADEND_LENGTH_M = 10;
const JUNCTION_MERGE_RADIUS_M = 5;

const tran = JSON.parse(readFileSync(TRAN_PATH, "utf8"));
const bounds = tran.provenance.corridorBoundsM;

// ---- rasterise ----
// 都市高速道路 (tran:function 5) is excluded outright: the Shuto Expressway
// over Ohashi is decades later than 1969 and would otherwise dominate the
// network right at the depot end of the corridor.
const grid = createGrid(bounds, CELL_M);
let excludedExpressway = 0;
for (const road of tran.roads) {
  if (road.functionCode === "5") { excludedExpressway += 1; continue; }
  for (const ring of road.rings) fillRing(grid, ring, 1);
}
console.log(`grid ${grid.width}x${grid.height} @${CELL_M}m, excluded ${excludedExpressway} expressway roads`);

// Close hairline gaps between abutting PLATEAU surfaces before thinning,
// otherwise every seam becomes a false branch (measured 2026-08-19: without
// closing, 53,952 skeleton cells produced 20,513 degree!=2 nodes - i.e. the
// skeleton was almost entirely bristle).
close(grid, 1);
const halfWidthCells = distanceTransform(grid, { invert: true });
const skeleton = thin(grid);
console.log(`skeleton cells before pruning: ${skeleton.reduce((sum, v) => sum + v, 0)}`);
pruneSpurs(skeleton, grid.width, grid.height, Math.round(SPUR_MAX_LENGTH_M / CELL_M));
console.log(`skeleton cells after pruning: ${skeleton.reduce((sum, v) => sum + v, 0)}`);

// ---- trace skeleton into a graph ----
const { width, height } = grid;
const idx = (col, row) => row * width + col;
const NEIGHBOURS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
function neighboursOf(col, row) {
  const out = [];
  for (const [dc, dr] of NEIGHBOURS) {
    const c = col + dc;
    const r = row + dr;
    if (c < 0 || r < 0 || c >= width || r >= height) continue;
    if (skeleton[idx(c, r)]) out.push([c, r]);
  }
  return out;
}

// Junction detection uses the CROSSING NUMBER (count of 0->1 transitions
// around the 8-ring), not the raw neighbour count.
//
// Measured 2026-08-19: raw neighbour count reported 171 endpoints but 12,854
// "degree 3" and 6,550 "degree 4" pixels on a 52k-cell skeleton - i.e. it
// claimed a junction every ~3 cells. Those are not junctions: a thinned line
// that steps diagonally has three 8-neighbours at every staircase corner. The
// crossing number is invariant to that and gives 1 = endpoint, 2 = ordinary
// line pixel, >=3 = real branch point. Using neighbour count here previously
// caused 95% of traced edges to be discarded as "inside one junction" and
// rendered the network as disconnected stubs.
const RING = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
function crossingNumber(col, row) {
  const ring = RING.map(([dc, dr]) => {
    const c = col + dc;
    const r = row + dr;
    return c < 0 || r < 0 || c >= width || r >= height ? 0 : skeleton[idx(c, r)];
  });
  let transitions = 0;
  for (let i = 0; i < 8; i += 1) if (ring[i] === 0 && ring[(i + 1) % 8] === 1) transitions += 1;
  return transitions;
}
const degree = new Uint8Array(skeleton.length);
for (let row = 0; row < height; row += 1) {
  for (let col = 0; col < width; col += 1) {
    if (!skeleton[idx(col, row)]) continue;
    degree[idx(col, row)] = crossingNumber(col, row);
  }
}
const isNode = new Uint8Array(skeleton.length);
const nodeCells = [];
for (let i = 0; i < skeleton.length; i += 1) {
  if (skeleton[i] && degree[i] !== 2) { isNode[i] = 1; nodeCells.push(i); }
}
const endpointCount = nodeCells.filter((i) => degree[i] === 1).length;
console.log(`graph nodes by crossing number: ${nodeCells.length} (endpoints ${endpointCount}, branch points ${nodeCells.length - endpointCount})`);

// Walk from every node along each of its skeleton branches until the next
// node. `consumed` marks interior (non-node) cells already claimed by an
// edge, which does two jobs: it stops the same street being emitted twice
// from both ends, and it terminates walks around a closed loop that contains
// no branch point at all - without it those walks never end and the process
// runs out of memory (hit 2026-08-19 once crossing-number node detection made
// edges long enough for loops to appear).
const consumed = new Uint8Array(skeleton.length);
const MAX_EDGE_CELLS = 20000;
const rawEdges = [];
let abandonedWalks = 0;
for (const nodeIndex of nodeCells) {
  const col0 = nodeIndex % width;
  const row0 = Math.floor(nodeIndex / width);
  for (const [c1, r1] of neighboursOf(col0, row0)) {
    if (consumed[idx(c1, r1)]) continue;
    const path = [[col0, row0]];
    let prev = [col0, row0];
    let cur = [c1, r1];
    let ok = true;
    for (;;) {
      path.push(cur);
      const curIndex = idx(cur[0], cur[1]);
      if (isNode[curIndex]) break;
      if (consumed[curIndex]) break;
      consumed[curIndex] = 1;
      if (path.length > MAX_EDGE_CELLS) { ok = false; abandonedWalks += 1; break; }
      const next = neighboursOf(cur[0], cur[1]).find(([c, r]) => !(c === prev[0] && r === prev[1]) && !consumed[idx(c, r)]);
      if (!next) {
        const fallback = neighboursOf(cur[0], cur[1]).find(([c, r]) => isNode[idx(c, r)] && !(c === prev[0] && r === prev[1]));
        if (fallback) { path.push(fallback); cur = fallback; }
        break;
      }
      prev = cur;
      cur = next;
    }
    if (!ok) continue;
    rawEdges.push({ startIndex: nodeIndex, endIndex: idx(cur[0], cur[1]), path });
  }
}
console.log(`raw edges traced: ${rawEdges.length}${abandonedWalks ? ` (${abandonedWalks} walks abandoned at the ${MAX_EDGE_CELLS}-cell cap)` : ""}`);

// A walk can stop on a cell that is not a crossing-number node: it ran into
// another edge's already-consumed cells. Register those terminals as nodes so
// every edge has two endpoints the clustering step knows about.
let impliedTerminals = 0;
for (const edge of rawEdges) {
  if (isNode[edge.endIndex]) continue;
  isNode[edge.endIndex] = 1;
  nodeCells.push(edge.endIndex);
  impliedTerminals += 1;
}
if (impliedTerminals) console.log(`implied terminal nodes where walks met an existing edge: ${impliedTerminals}`);

// ---- to world coordinates, simplify, measure ----
function perpendicularDistance(point, lineStart, lineEnd) {
  const [px, pz] = point;
  const [ax, az] = lineStart;
  const [bx, bz] = lineEnd;
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared === 0) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function douglasPeucker(points, tolerance) {
  if (points.length <= 2) return points;
  let worst = 0;
  let worstIndex = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const distance = perpendicularDistance(points[i], points[0], points[points.length - 1]);
    if (distance > worst) { worst = distance; worstIndex = i; }
  }
  if (worst <= tolerance) return [points[0], points[points.length - 1]];
  return [
    ...douglasPeucker(points.slice(0, worstIndex + 1), tolerance).slice(0, -1),
    ...douglasPeucker(points.slice(worstIndex), tolerance),
  ];
}
const polylineLength = (points) => {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return total;
};
const round = (v) => Math.round(v * 100) / 100;

// ---- aerial evidence -------------------------------------------------------
// Calibration finding, 2026-08-19: an isotropic brightness/texture patch
// classifier separates "modern road interior" from "far from any modern road"
// at only ~67% per patch (and ~81% aggregated over a 40 m segment), which is
// nowhere near good enough to ADOPT or REJECT a street unattended. Part of
// that is unavoidable circularity - the labels come from the 2025 network
// while the imagery is 1961-69, so genuinely post-war roads are mislabelled
// as positives.
//
// So the score below deliberately measures the thing a road actually looks
// like rather than absolute tone: the carriageway should be brighter and
// smoother than the ground immediately either side of it. Being a local
// contrast it is self-normalising against exposure differences between tiles.
// It is recorded as EVIDENCE for human review and for ordering that review -
// never as an automatic verdict.
const FLANK_OFFSET_EXTRA_M = 6;
function sampleAerialEvidence(points, halfWidthM) {
  const step = 4;
  const centre = [];
  const flank = [];
  for (let i = 1; i < points.length; i += 1) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    const segLength = Math.hypot(bx - ax, bz - az);
    if (segLength === 0) continue;
    const ux = (bx - ax) / segLength;
    const uz = (bz - az) / segLength;
    const px = uz;
    const pz = -ux;
    const flankOffset = halfWidthM + FLANK_OFFSET_EXTRA_M;
    for (let t = 0; t < segLength; t += step) {
      const x = ax + ux * t;
      const z = az + uz * t;
      const c = luminanceAt(x, z);
      if (c !== null) centre.push(c);
      for (const side of [-1, 1]) {
        const f = luminanceAt(x + px * flankOffset * side, z + pz * flankOffset * side);
        if (f !== null) flank.push(f);
      }
    }
  }
  if (centre.length < 3 || flank.length < 6) return null;
  const mean = (arr) => arr.reduce((sum, v) => sum + v, 0) / arr.length;
  const centreMean = mean(centre);
  const flankMean = mean(flank);
  let roughSum = 0;
  for (let i = 1; i < centre.length; i += 1) roughSum += Math.abs(centre[i] - centre[i - 1]);
  return {
    centreMeanLuma: round(centreMean),
    flankMeanLuma: round(flankMean),
    centreMinusFlank: round(centreMean - flankMean),
    centreRoughness: round(roughSum / Math.max(1, centre.length - 1)),
    sampleCount: centre.length,
  };
}

// ---- merge junction clusters ----
// Thinning renders a real crossroads as a little knot of several degree-3
// pixels a few cells apart, not as one point. Left alone that turns one
// intersection into three or four, which is exactly the "交差点" count we
// care about getting right. Union-find over nodes within
// JUNCTION_MERGE_RADIUS_M collapses each knot to a single node.
const parent = new Map();
const find = (a) => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
for (const nodeIndex of nodeCells) parent.set(nodeIndex, nodeIndex);
const mergeRadiusCells = Math.round(JUNCTION_MERGE_RADIUS_M / CELL_M);
const nodeBuckets = new Map();
const bucketKey = (col, row) => `${Math.floor(col / mergeRadiusCells)},${Math.floor(row / mergeRadiusCells)}`;
for (const nodeIndex of nodeCells) {
  const key = bucketKey(nodeIndex % width, Math.floor(nodeIndex / width));
  if (!nodeBuckets.has(key)) nodeBuckets.set(key, []);
  nodeBuckets.get(key).push(nodeIndex);
}
for (const nodeIndex of nodeCells) {
  const col = nodeIndex % width;
  const row = Math.floor(nodeIndex / width);
  const bc = Math.floor(col / mergeRadiusCells);
  const br = Math.floor(row / mergeRadiusCells);
  for (let dbc = -1; dbc <= 1; dbc += 1) {
    for (let dbr = -1; dbr <= 1; dbr += 1) {
      for (const other of nodeBuckets.get(`${bc + dbc},${br + dbr}`) ?? []) {
        if (other === nodeIndex) continue;
        const oc = other % width;
        const or = Math.floor(other / width);
        if (Math.hypot(oc - col, or - row) * CELL_M <= JUNCTION_MERGE_RADIUS_M) union(nodeIndex, other);
      }
    }
  }
}
const clusterMembers = new Map();
for (const nodeIndex of nodeCells) {
  const root = find(nodeIndex);
  if (!clusterMembers.has(root)) clusterMembers.set(root, []);
  clusterMembers.get(root).push(nodeIndex);
}
console.log(`node clusters after merging within ${JUNCTION_MERGE_RADIUS_M}m: ${clusterMembers.size}`);

// Centroid of each merged cluster, in world metres. Edge polylines snap their
// first/last vertex to these so the network is actually CONNECTED: without
// snapping, every edge stops at whichever pixel of the junction knot it
// happened to reach and the rendered network is a field of disconnected
// stubs (observed 2026-08-19 before this was added).
const clusterCentroid = new Map();
for (const [root, members] of clusterMembers) {
  const col = members.reduce((sum, i) => sum + (i % width), 0) / members.length;
  const row = members.reduce((sum, i) => sum + Math.floor(i / width), 0) / members.length;
  const w = grid.worldOf(col, row);
  clusterCentroid.set(root, [w.x, w.z]);
}

const edges = [];
const dropReasons = { intraJunction: 0, shortDeadEnd: 0 };
let dropped = 0;
for (const raw of rawEdges) {
  const worldPath = raw.path.map(([col, row]) => {
    const w = grid.worldOf(col, row);
    return [w.x, w.z];
  });
  const lengthM = polylineLength(worldPath);
  const startRoot = find(raw.startIndex);
  const endRoot = find(raw.endIndex);
  if (startRoot === endRoot) { dropped += 1; dropReasons.intraJunction += 1; continue; } // collapsed inside one junction knot
  // Only DEAD ENDS are length-filtered. A short edge joining two distinct
  // junctions is a real link in a dense street grid and must survive.
  const startDegree = clusterMembers.get(startRoot).reduce((sum, i) => sum + degree[i], 0);
  const endDegree = clusterMembers.get(endRoot).reduce((sum, i) => sum + degree[i], 0);
  const isDeadEnd = startDegree <= 1 || endDegree <= 1;
  if (isDeadEnd && lengthM < MIN_DEADEND_LENGTH_M) { dropped += 1; dropReasons.shortDeadEnd += 1; continue; }
  const simplified = douglasPeucker(worldPath, SIMPLIFY_TOLERANCE_M).map(([x, z]) => [round(x), round(z)]);
  // Snap the ends onto the merged junction centroids so edges meeting at one
  // intersection share an exact endpoint.
  const startCentroid = clusterCentroid.get(startRoot);
  const endCentroid = clusterCentroid.get(endRoot);
  if (startCentroid) simplified[0] = [round(startCentroid[0]), round(startCentroid[1])];
  if (endCentroid) simplified[simplified.length - 1] = [round(endCentroid[0]), round(endCentroid[1])];
  const halfWidths = raw.path.map(([col, row]) => halfWidthCells[idx(col, row)] * CELL_M);
  halfWidths.sort((a, b) => a - b);
  const medianHalfWidth = halfWidths[Math.floor(halfWidths.length / 2)];
  const widthM = round(medianHalfWidth * 2);
  const mid = simplified[Math.floor(simplified.length / 2)];
  const routeRef = routeReferenceFor(mid[0], mid[1]);
  edges.push({
    id: `road-e${edges.length + 1}`,
    startNode: startRoot,
    endNode: endRoot,
    polyline: simplified,
    lengthM: round(lengthM),
    widthM,
    midpoint: { x: mid[0], z: mid[1], geo: (() => { const g = geoFromEnu(mid[0], mid[1]); return { latitudeDeg: Math.round(g.latitudeDeg * 1e7) / 1e7, longitudeDeg: Math.round(g.longitudeDeg * 1e7) / 1e7 }; })() },
    routeRef: { distanceM: round(routeRef.distanceM), offsetM: round(routeRef.offsetM) },
    photoEvidence: sampleAerialEvidence(simplified, medianHalfWidth),
  });
}
console.log(`edges kept: ${edges.length} (dropped ${dropped}: ${dropReasons.intraJunction} intra-junction, ${dropReasons.shortDeadEnd} short dead-ends)`);

// junction nodes actually referenced by kept edges
const usedNodes = new Set();
for (const edge of edges) { usedNodes.add(edge.startNode); usedNodes.add(edge.endNode); }
const nodeDegree = new Map();
for (const edge of edges) {
  nodeDegree.set(edge.startNode, (nodeDegree.get(edge.startNode) ?? 0) + 1);
  nodeDegree.set(edge.endNode, (nodeDegree.get(edge.endNode) ?? 0) + 1);
}
const nodes = [...usedNodes].map((nodeIndex) => {
  const centroid = clusterCentroid.get(nodeIndex);
  const w = { x: centroid[0], z: centroid[1] };
  const g = geoFromEnu(w.x, w.z);
  const routeRef = routeReferenceFor(w.x, w.z);
  return {
    id: `road-n${nodeIndex}`,
    x: round(w.x),
    z: round(w.z),
    geo: { latitudeDeg: Math.round(g.latitudeDeg * 1e7) / 1e7, longitudeDeg: Math.round(g.longitudeDeg * 1e7) / 1e7 },
    edgeCount: nodeDegree.get(nodeIndex) ?? 0,
    routeRef: { distanceM: round(routeRef.distanceM), offsetM: round(routeRef.offsetM) },
  };
});
const junctions = nodes.filter((n) => n.edgeCount >= 3);
console.log(`nodes: ${nodes.length} (junctions with 3+ edges: ${junctions.length}, endpoints: ${nodes.length - junctions.length})`);

const withEvidence = edges.filter((e) => e.photoEvidence);
const contrasts = withEvidence.map((e) => e.photoEvidence.centreMinusFlank).sort((a, b) => a - b);
const pct = (p) => contrasts.length ? contrasts[Math.floor(contrasts.length * p)] : null;

const out = {
  schemaVersion: "0.1.0",
  id: "tamaden-corridor-road-network-v1",
  frame: "tamaden-local-enu-v1",
  provenance: {
    scaffoldSourceMasterIds: tran.provenance.sourceMasterIds,
    scaffoldRepresentedYear: 2025,
    aerialSourceMasterId: "GEO-GSI-ORT-02",
    builtBy: "content/tamaden-1969/scripts/build-road-network.mjs",
    builtAt: new Date().toISOString(),
    cellSizeM: CELL_M,
    simplifyToleranceM: SIMPLIFY_TOLERANCE_M,
    spurMaxLengthM: SPUR_MAX_LENGTH_M,
    minDeadEndLengthM: MIN_DEADEND_LENGTH_M,
    junctionMergeRadiusM: JUNCTION_MERGE_RADIUS_M,
    excludedExpresswayRoadCount: excludedExpressway,
    adoptionStatus: "unreviewed-scaffold",
    note: "Centrelines/junctions/widths derived by skeletonising PLATEAU 2025 tran road surfaces; PLATEAU publishes no road network for this corridor. Geometry is therefore the 2025 layout and is NOT yet a 1969 reconstruction. photoEvidence records how each centreline looks in the 1961-69 aerial (GEO-GSI-ORT-02) as review triage. Calibration on this corridor showed an isotropic aerial classifier reaches only ~67% per patch / ~81% per 40m segment, so no edge may be adopted or rejected on the score alone - a human decides, and adoptionStatus tracks that.",
    runtimeDistribution: false,
    runtimeDistributionNote: "Derived from PLATEAU and from reference-only-not-distributed aerial imagery; holds measured shapes only, no imagery. May be redistributed under the terms in README.md. The site does not load this file: only the Node build scripts read it.",
  },
  dropReasons,
  photoEvidenceSummary: {
    edgesWithEvidence: withEvidence.length,
    centreMinusFlankPercentiles: { p10: pct(0.1), p25: pct(0.25), p50: pct(0.5), p75: pct(0.75), p90: pct(0.9) },
  },
  nodeCount: nodes.length,
  junctionCount: junctions.length,
  edgeCount: edges.length,
  totalLengthM: round(edges.reduce((sum, e) => sum + e.lengthM, 0)),
  nodes,
  edges,
};
writeFileSync(OUT_PATH, JSON.stringify(out), "utf8");
const bytes = readFileSync(OUT_PATH).length;
console.log(`\nwrote ${OUT_PATH}`);
console.log(`total road length: ${out.totalLengthM}m, bytes: ${bytes} (${(bytes / 1048576).toFixed(2)} MB)`);
console.log(`centre-minus-flank luma percentiles: ${JSON.stringify(out.photoEvidenceSummary.centreMinusFlankPercentiles)}`);
