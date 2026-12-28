// build the corridor's road graph from OpenStreetMap.
//
// Why this replaces the PLATEAU skeleton as the GEOMETRY source
// -------------------------------------------------------------
// Until now every street position came from skeletonising PLATEAU 2025 road
// SURFACES (build-road-network.mjs). That pipeline recovers topology well and
// shape badly - measured on this corridor, 1.779 deg/m of turning against
// OSM's 0.211 for the same vertex density - and B12 already swapped 718 of 916
// adopted centrelines over to OSM lines for exactly that reason.
//
// The half-measure left the real problem in place: the corridor still had no
// road NETWORK. Each street was an independent strip of quads. Streets that
// meet in the world did not share a vertex, a node or anything else, so a
// junction could not be built as a surface and every street simply stopped at
// a butt end. That is what the 2026-08-26 review reported as
// "ぐにゃぐにゃで途切れていて全く道路に見えない".
//
// OSM has what is missing. Every way in reference/raw/osm/*.json carries its
// `nodes` array, and 2,444 of the 6,973 nodes in this extract are shared
// between two or more ways. Those shared nodes ARE the junctions. Splitting
// each way at them yields a graph, not a pile of strips.
//
// What this step decides and what it does NOT
// -------------------------------------------
// Decides: where a street runs, what it connects to, what it is called.
// Does NOT decide: whether the street existed in 1969 (adopt-road-network.mjs,
// off the 1965-68 sheet), nor how wide it was (measure-road-width.mjs, off the
// PLATEAU surfaces - OSM carries a `width` tag on 8 ways out of 1,908 and can
// never be the width master here).
//
// Every way in the corridor is kept in the graph, including footways and the
// Shuto Expressway, because DEGREE HAS TO BE COMPUTED OVER ALL OF THEM for the
// node classification to mean anything. Each edge carries `osmKind` so the
// adoption step downstream can filter without recomputing topology.
//
// Epoch caveat, unchanged from B12: OSM is 2025. This buys shape, connection
// and identity - not 1969 position. Where the ground was rebuilt (the 246 and
// the Shuto Expressway on the Shibuya side, where the modern arterial stands
// 164 m off the traced tram axis) the era filter must OVERRIDE this geometry,
// which is why the override table lives in the adoption step and not here.
//
// Licence: this copies OSM geometry, so the output is a Derivative Database
// under ODbL 1.0. See build-runtime-corridor.mjs for how it is
// kept in its own distribution file.
//
//   node content/tamaden-1969/scripts/build-osm-road-graph.mjs [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { enuFromGeo, geoFromEnu, routeReferenceFor } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
// the Ohashi–Sangenjaya extract is read after the original one. A way
// in both keeps the first extract's copy, so nothing on the 渋谷—大橋 side
// changes because a second file was fetched later.
const OSM_FILES = ["reference/raw/osm/shibuya-ohashi-highways.json", "reference/raw/osm/ohashi-sangenjaya-highways.json"];
const TRAN_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-tran-v1.json");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json");
const WRITE = process.argv.includes("--write");

// The extract reaches 2,377 m either side of the route because the Overpass
// bounding box is rectangular and the route is not. Clip to the corridor the
// terrain grid actually covers, plus a margin so a street that leaves and
// re-enters is not cut into two disconnected pieces.
const BOUNDS_MARGIN_M = 60;
// Two ways that touch at a node are one street through a junction only if the
// node is shared. A node used once is interior; used twice or more it is a
// split point. Way endpoints always split, so a way that dead-ends inside
// another way's run does not silently absorb it.
const round = (v) => Math.round(v * 100) / 100;
const round7 = (v) => Math.round(v * 1e7) / 1e7;

const sources = OSM_FILES.map((file) => {
  const raw = readFileSync(resolve(CONTENT_ROOT, file));
  return { file, osm: JSON.parse(raw.toString("utf8")), sha256: createHash("sha256").update(raw).digest("hex") };
});
const tran = JSON.parse(readFileSync(TRAN_PATH, "utf8"));
const bounds = tran.provenance.corridorBoundsM;
const boundsList = [bounds, tran.provenance.extensionBoundsM].filter(Boolean);

const seenWays = new Set();
const ways = [];
for (const { file, osm } of sources) {
  let added = 0;
  for (const element of osm.elements) {
    if (element.type !== "way" || !element.geometry || !element.nodes || seenWays.has(element.id)) continue;
    seenWays.add(element.id);
    ways.push(element);
    added += 1;
  }
  console.log(`osm extract ${file}: ${osm.elements.length} elements, ${added} new ways with geometry`);
}
for (const b of boundsList) console.log(`corridor bounds: x ${b.minX.toFixed(0)}..${b.maxX.toFixed(0)}, z ${b.minZ.toFixed(0)}..${b.maxZ.toFixed(0)} (+${BOUNDS_MARGIN_M} m margin)`);

// ---- project once, clip to the corridor -----------------------------------
const inCorridor = (p) => boundsList.some((b) =>
  p.x >= b.minX - BOUNDS_MARGIN_M && p.x <= b.maxX + BOUNDS_MARGIN_M &&
  p.z >= b.minZ - BOUNDS_MARGIN_M && p.z <= b.maxZ + BOUNDS_MARGIN_M);

const kept = [];
for (const way of ways) {
  if (way.geometry.length !== way.nodes.length) continue; // Overpass truncated it; unusable as a graph
  const points = way.geometry.map((g) => {
    const p = enuFromGeo(g.lat, g.lon);
    return { x: round(p.x), z: round(p.z) };
  });
  if (!points.some(inCorridor)) continue;
  kept.push({ way, points });
}
console.log(`ways inside the corridor: ${kept.length}`);

// ---- node usage across every kept way = the junction structure -------------
const nodeUse = new Map();
for (const { way } of kept) {
  for (const nodeId of way.nodes) nodeUse.set(nodeId, (nodeUse.get(nodeId) ?? 0) + 1);
}
const sharedNodes = [...nodeUse.values()].filter((n) => n > 1).length;
console.log(`nodes: ${nodeUse.size} distinct, ${sharedNodes} shared by 2+ ways`);

// ---- split each way at shared nodes and at its own endpoints ---------------
const KIND_FIELDS = ["name", "name:ja", "ref", "highway", "lanes", "oneway", "bridge", "tunnel", "layer", "service", "surface", "maxspeed", "width"];
const nodePosition = new Map();
const edges = [];
let degenerate = 0;

for (const { way, points } of kept) {
  const tags = way.tags ?? {};
  const attributes = {};
  for (const field of KIND_FIELDS) if (tags[field] !== undefined) attributes[field] = tags[field];

  // split indices: first, last, and every interior node another way also uses
  const splits = [0];
  for (let i = 1; i < way.nodes.length - 1; i += 1) {
    if ((nodeUse.get(way.nodes[i]) ?? 0) > 1) splits.push(i);
  }
  splits.push(way.nodes.length - 1);

  for (let s = 0; s < splits.length - 1; s += 1) {
    const from = splits[s];
    const to = splits[s + 1];
    const polyline = [];
    let lengthM = 0;
    for (let i = from; i <= to; i += 1) {
      const p = points[i];
      if (polyline.length) {
        const previous = polyline[polyline.length - 1];
        const step = Math.hypot(p.x - previous[0], p.z - previous[1]);
        if (step < 0.05) continue; // duplicate vertex in the source
        lengthM += step;
      }
      polyline.push([p.x, p.z]);
    }
    if (polyline.length < 2 || lengthM < 0.5) { degenerate += 1; continue; }

    const startNode = way.nodes[from];
    const endNode = way.nodes[to];
    nodePosition.set(startNode, points[from]);
    nodePosition.set(endNode, points[to]);

    const midpoint = polyline[Math.floor(polyline.length / 2)];
    const routeRef = routeReferenceFor(midpoint[0], midpoint[1]);
    edges.push({
      id: `road-w${way.id}-${s}`,
      osmWayId: way.id,
      osmSegmentIndex: s,
      startNode: `road-n${startNode}`,
      endNode: `road-n${endNode}`,
      polyline,
      lengthM: round(lengthM),
      osmKind: tags.highway,
      attributes,
      routeRef: { distanceM: round(routeRef.distanceM), lateralM: round(routeRef.lateralM), offsetM: round(routeRef.offsetM) },
    });
  }
}
console.log(`edges: ${edges.length} (dropped ${degenerate} degenerate splits)`);

// ---- node table, degree over the whole graph -------------------------------
const degree = new Map();
for (const edge of edges) {
  degree.set(edge.startNode, (degree.get(edge.startNode) ?? 0) + 1);
  degree.set(edge.endNode, (degree.get(edge.endNode) ?? 0) + 1);
}
const nodes = [];
for (const [osmNodeId, point] of nodePosition) {
  const id = `road-n${osmNodeId}`;
  const geo = geoFromEnu(point.x, point.z);
  const routeRef = routeReferenceFor(point.x, point.z);
  nodes.push({
    id,
    osmNodeId,
    x: point.x,
    z: point.z,
    geo: { latitudeDeg: round7(geo.latitudeDeg), longitudeDeg: round7(geo.longitudeDeg) },
    edgeCount: degree.get(id) ?? 0,
    routeRef: { distanceM: round(routeRef.distanceM), lateralM: round(routeRef.lateralM), offsetM: round(routeRef.offsetM) },
  });
}
nodes.sort((a, b) => a.id.localeCompare(b.id));
edges.sort((a, b) => a.id.localeCompare(b.id));

// ---- connectivity: the whole point of this step ---------------------------
// A graph that falls into many components is a graph that will still draw
// butt ends. Report the components so the number is on the record rather than
// discovered later on screen.
const adjacency = new Map();
for (const edge of edges) {
  if (!adjacency.has(edge.startNode)) adjacency.set(edge.startNode, []);
  if (!adjacency.has(edge.endNode)) adjacency.set(edge.endNode, []);
  adjacency.get(edge.startNode).push(edge.endNode);
  adjacency.get(edge.endNode).push(edge.startNode);
}
const seen = new Set();
const components = [];
for (const start of adjacency.keys()) {
  if (seen.has(start)) continue;
  const stack = [start];
  seen.add(start);
  let size = 0;
  while (stack.length) {
    const here = stack.pop();
    size += 1;
    for (const next of adjacency.get(here) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(next);
    }
  }
  components.push(size);
}
components.sort((a, b) => b - a);

const junctionCount = nodes.filter((n) => n.edgeCount >= 3).length;
const endpointCount = nodes.filter((n) => n.edgeCount === 1).length;
const totalLengthM = round(edges.reduce((sum, e) => sum + e.lengthM, 0));
const byKind = new Map();
for (const edge of edges) byKind.set(edge.osmKind, (byKind.get(edge.osmKind) ?? 0) + 1);

console.log(`nodes: ${nodes.length} (junctions 3+: ${junctionCount}, endpoints: ${endpointCount})`);
console.log(`connected components: ${components.length}, largest holds ${components[0]} of ${nodes.length} nodes (${((components[0] / nodes.length) * 100).toFixed(1)}%)`);
console.log(`total edge length: ${totalLengthM} m`);
console.log(`by osmKind: ${[...byKind.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(" ")}`);

const named = edges.filter((e) => e.attributes.name);
const alongRoute = edges.filter((e) => e.routeRef.offsetM < 20);
console.log(`edges with a name: ${named.length}, edges within 20 m of the route axis: ${alongRoute.length}`);

const out = {
  schemaVersion: "0.1.0",
  id: "REF-GEO-OSM-ROAD-GRAPH-V1",
  frame: "tamaden-local-enu-v1",
  licence: {
    licenceId: "ODbL-1.0",
    url: "https://www.openstreetmap.org/copyright",
    attribution: "© OpenStreetMap contributors",
    note: "edges[].polyline と nodes[].x/z は OpenStreetMap のジオメトリを複製したものであり、この文書は派生データベース（Derivative Database）として ODbL 1.0 に従う。採否判定・幅・route線形はOSM由来ではない。配布時の分離は build-runtime-corridor.mjs。",
  },
  provenance: {
    sourceMasterId: "REF-GEO-OSM-CORRIDOR-CONTROL",
    sourceFile: OSM_FILES[0],
    sourceSha256: sources[0].sha256,
    additionalSources: sources.slice(1).map(({ file, sha256 }) => ({ file, sha256 })),
    sourceRepresentedYear: 2025,
    endpoint: "https://overpass-api.de/api/interpreter",
    builtBy: "content/tamaden-1969/scripts/build-osm-road-graph.mjs",
    builtAt: new Date().toISOString(),
    boundsMarginM: BOUNDS_MARGIN_M,
    corridorBoundsM: bounds,
    extensionBoundsM: tran.provenance.extensionBoundsM,
    geometry: {
      basis: "osm-copied",
      note: "線形と接続関係はOSMをそのまま採る。これが買うのは形状・接続・同定であって1969年の位置ではない。",
    },
    topology: {
      basis: "osm-shared-nodes",
      note: "wayが共有するnodeを分割点として辺を切り出す。degreeは除外予定のway（歩道・首都高）も含む全wayで数える。除外してから数えると交差点の次数が下がり、node分類が意味を失うため。",
    },
    adoption: {
      basis: "not-decided-here",
      note: "1969年に存在したかは adopt-road-network.mjs、幅は measure-road-width.mjs が決める。この文書は全wayを保持し osmKind だけを付ける。",
    },
    runtimeDistribution: "odbl-layer-only",
  },
  metrics: {
    osmWaysInExtract: ways.length,
    waysInCorridor: kept.length,
    distinctNodes: nodeUse.size,
    sharedNodes,
    nodeCount: nodes.length,
    junctionCount,
    endpointCount,
    edgeCount: edges.length,
    degenerateSplitsDropped: degenerate,
    connectedComponents: components.length,
    largestComponentNodes: components[0] ?? 0,
    totalLengthM,
    edgesByKind: Object.fromEntries([...byKind.entries()].sort((a, b) => b[1] - a[1])),
  },
  nodes,
  edges,
};

if (!WRITE) {
  console.log("\n(dry run - pass --write to save)");
} else {
  writeFileSync(OUT_PATH, `${JSON.stringify(out)}\n`, "utf8");
  const bytes = readFileSync(OUT_PATH).length;
  console.log(`\nwrote ${OUT_PATH}  (${(bytes / 1048576).toFixed(2)} MB, ODbL 1.0, © OpenStreetMap contributors)`);
}
