// B13, road rebuild step 3: decide, per OSM graph edge, whether it was a street in
// 1969 — from the OSM tags alone.
//
// The 1965-68 topographic sheet used to decide this and no longer does.
// Measured 2026-08-27 by cross-correlating its ochre against OSM's named major
// arterials, the sheet's registration in this frame is off by 21-27 m and the
// best shift REVERSES SIGN between regions ((-22,+14), (+26,-6), (-18,+10),
// (0,+4)). That is warp, not an offset to subtract, and in the 450-900 m band
// its score on real arterials (0.19) is indistinguishable from block interiors.
//
// It was not a harmless inaccuracy. Six of 道玄坂's widest segments - the street
// the tram climbs, one of them 114 m long and 20 m wide - were being rejected as
// "the sheet would have drawn this and did not". So the sheet was removed
// from adoption entirely rather than widening its tolerance again.
//
// What decides what, now:
//
//   what a thing IS        -> the OSM tag. A footway is a footway; a viaduct is
//                             a structure; a driveway is not a public street.
//   what a thing DATES FROM -> the 1961-69 aerial, read by a HUMAN in the
//                             review step, recorded in REF-WRD-OSM-ERA-OVERRIDES.
//
// Nothing automatic claims a date any more. An edge that survives the tag
// filter is `assumed`: adopted on the standing assumption that this district's
// street pattern is largely pre-war and persisted. An edge a reviewer has
// checked against the aerial becomes `verified`. Those are the only two levels;
// the old REC-2/REC-3 split came from the sheet and goes with it.
//
//   node content/tamaden-1969/scripts/adopt-osm-road-graph.mjs [--write]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const GRAPH_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json");
const OVERRIDES_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-OSM-ERA-OVERRIDES.json");
const DECISIONS_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-ROAD-ADOPTION-DECISIONS.json");
const WRITE = process.argv.includes("--write");

// Not a carriageway at all, whatever any map says.
//
// This list is absolute and the 1965-68 sheet does NOT overrule it. That is a
// change from the old script and the exact tags are the reason. There, an
// edge's kind came from matching a PLATEAU skeleton against OSM within 14 m and
// taking a modal vote, so a contemporaneous source overruling a possibly
// mismatched modern tag was right. Here the edge IS the OSM way: a way tagged
// `footway` is a footway, and there is nothing for the sheet to overrule.
// Leaving the old order in place adopted pavements wholesale - a footway laid
// along 玉川通り samples the road's own ochre and scored 0.95 to 1.00, so it was
// "confirmed" as a 1969 carriageway.
const NOT_A_CARRIAGEWAY = new Set([
  "footway", "steps", "path", "pedestrian", "cycleway", "elevator", "corridor", "platform", "bus_stop",
]);

// Not a street SURFACE, whatever the way is called.
//
// This is the second half of the same rule and it was missing. `indoor`/`level`
// caught ways inside buildings, but nothing caught a way that is a structure:
// a bridge deck, a viaduct, an underpass. Measured 2026-08-27 on the shipped
// package, 47 such edges totalling 3.02 km were being drawn as 1969 street.
// 1.39 km of that is 玉川通り's own grade separation, and the worst of it is
// specific and damaging:
//
//   road-w23661426-0  640 m  tunnel=yes layer=-1  2 m from the tram axis
//   road-w23661423-0  354 m  tunnel=yes layer=-1  9 m from the tram axis
//   road-w215957049-0 170 m  tunnel=yes layer=-1  5 m from the tram axis
//
// That is the 玉川通り地下車道 - a 1970s underpass - laid as surface tarmac on
// top of the surface 玉川通り for over a kilometre. Two versions of the same
// street on slightly different alignments, alternating: which is exactly what
// the 2026-08-27 review saw as the main street breaking up.
//
// An underpass and the road above it are separate OSM ways, so keeping both
// always doubles the street. Rejecting the structure keeps the surface way,
// which is the one that has a 1969 ancestor.
const isStructure = (tags) =>
  (tags.layer !== undefined && tags.layer !== "0")
  || tags.bridge !== undefined
  || tags.tunnel !== undefined
  || tags.covered === "yes";

// ...except a short street bridge (2026-10-30, author: 「橋は必要」). The rule
// above is about grade SEPARATION - a second copy of a street on a deck or in
// an underpass. A 15 m residential bridge over a river is the street itself:
// dropping it cut 南部橋・東山橋・氷川橋・万代橋・常盤橋 over the 目黒川 out of
// the network, so the street stopped dead on both banks. Kept when it is a
// bridge (not a tunnel or a covered way), at layer 0/1, of a street kind, and
// shorter than SHORT_BRIDGE_MAX_M. The 10 m terrain grid does not resolve the
// channel under them (sag 0.0-0.5 m), so they are drawn as ordinary street.
// Service ways stay out: in this corridor the short service bridges are the
// layer-2 ramps of a 2000s car park and an emergency-phone stub.
const SHORT_BRIDGE_MAX_M = 40;
const SHORT_BRIDGE_KINDS = new Set(["residential", "unclassified", "tertiary", "secondary", "living_street"]);
const isShortStreetBridge = (tags, edge) =>
  tags.bridge !== undefined && tags.bridge !== "no" && tags.tunnel === undefined && tags.covered !== "yes"
  && (tags.layer === undefined || tags.layer === "0" || tags.layer === "1")
  && SHORT_BRIDGE_KINDS.has(edge.osmKind) && (edge.lengthM ?? Infinity) < SHORT_BRIDGE_MAX_M;

// Not a public street. `driveway` and `parking_aisle` are how a car reaches a
// modern building; `access=private|no` says the way is not a public street at
// all. Both arrive as `service` and both were being adopted.
const isPrivateAccess = (tags) =>
  tags.access === "private" || tags.access === "no"
  || tags.service === "driveway" || tags.service === "parking_aisle" || tags.service === "busstop";

// A car park ramp or a turning circle, found by its shape. Nothing in a 1969
// street pattern turns this hard for this long; these are the little gear-shaped
// blobs the plan review picked out. 20 edges, 0.89 km.
const RAMP_TURN_DEG_PER_M = 2.5;
const RAMP_MIN_LENGTH_M = 25;
function turningRate(polyline, lengthM) {
  if (polyline.length < 3 || lengthM <= 0) return 0;
  let turn = 0;
  for (let i = 2; i < polyline.length; i += 1) {
    const [ax, az] = polyline[i - 2];
    const [bx, bz] = polyline[i - 1];
    const [cx, cz] = polyline[i];
    const t1 = Math.atan2(bz - az, bx - ax);
    const t2 = Math.atan2(cz - bz, cx - bx);
    let d = Math.abs(t2 - t1);
    if (d > Math.PI) d = 2 * Math.PI - d;
    turn += (d * 180) / Math.PI;
  }
  return turn / lengthM;
}

// Built after 1969, whatever any map says. 首都高速3号渋谷線 flies directly over
// 玉川通り, so the ochre the sheet inks underneath it is the surface road - and
// reading that as confirmation of the viaduct would put a 1971 structure into a
// 1969 world.
//
// `trunk` is deliberately NOT here: it is 玉川通り itself (ref 246), and OSM
// keeps it separate from the expressway. Nor is `trunk_link` blanket-rejected
// any more. 33 of this extract's 55 trunk_link edges carry the name 玉川通り and
// ref 246 - they are that arterial's own surface turns at 道玄坂上, and
// rejecting them opened a hole in the street exactly where the tram joins the
// 246. The ramps that ARE expressway infrastructure are identified by TOPOLOGY
// instead: a link way that shares a node with a motorway way is part of the
// interchange, and now that the corridor is a graph, that is a fact we hold
// rather than a name we pattern-match.
const EXPRESSWAY_KINDS = new Set(["motorway", "motorway_link"]);
const EXPRESSWAY_NAME = /首都高|出口|入口|ランプ/;

const graph = JSON.parse(readFileSync(GRAPH_PATH, "utf8"));
console.log(`graph: ${graph.edges.length} edges, ${graph.nodes.length} nodes (${graph.id})`);

const overrides = existsSync(OVERRIDES_PATH)
  ? JSON.parse(readFileSync(OVERRIDES_PATH, "utf8"))
  : { overrides: {} };
const overrideCount = Object.keys(overrides.overrides ?? {}).length;
console.log(`era overrides on file: ${overrideCount}`);

const decisions = existsSync(DECISIONS_PATH)
  ? JSON.parse(readFileSync(DECISIONS_PATH, "utf8")).decisions ?? {}
  : {};

// ---- expressway infrastructure, found through the graph --------------------
const nameOf = (edge) => `${edge.attributes.name ?? ""} ${edge.attributes["name:ja"] ?? ""}`;
const isExpressway = (edge) => EXPRESSWAY_KINDS.has(edge.osmKind) || EXPRESSWAY_NAME.test(nameOf(edge));
const expresswayNodes = new Set();
for (const edge of graph.edges) {
  if (!isExpressway(edge)) continue;
  expresswayNodes.add(edge.startNode);
  expresswayNodes.add(edge.endNode);
}
const rampCount = graph.edges.filter((e) => !isExpressway(e) && e.osmKind?.endsWith("_link")
  && (expresswayNodes.has(e.startNode) || expresswayNodes.has(e.endNode))).length;
console.log(`expressway edges touch ${expresswayNodes.size} nodes; ${rampCount} link edges hang off them`);

const counts = {};
const bump = (key) => { counts[key] = (counts[key] ?? 0) + 1; };

for (const edge of graph.edges) {
  const tags = edge.attributes;
  // Absolute rejections, in the order they are absolute.
  const notCarriageway =
    NOT_A_CARRIAGEWAY.has(edge.osmKind) ? `not-a-carriageway:${edge.osmKind}`
      : tags.indoor === "yes" || tags.level !== undefined ? "indoor-or-levelled"
        : isStructure(tags) && !isShortStreetBridge(tags, edge) ? `grade-separated-structure:${tags.tunnel ? "tunnel" : tags.bridge ? "bridge" : "layer" + tags.layer}`
          : isPrivateAccess(tags) ? `not-a-public-street:${tags.service ?? tags.access}`
            : turningRate(edge.polyline, edge.lengthM) > RAMP_TURN_DEG_PER_M && edge.lengthM > RAMP_MIN_LENGTH_M
              ? "ramp-or-turning-circle-by-shape"
              : null;
  const expressway =
    isExpressway(edge) ? `expressway:${edge.osmKind}`
      : edge.osmKind?.endsWith("_link") && (expresswayNodes.has(edge.startNode) || expresswayNodes.has(edge.endNode))
        ? "expressway-ramp-by-topology"
        : null;

  let status;
  let reason;
  // Kind first, then the sheet. What a thing IS cannot be overturned by how
  // much ochre happens to lie under it; what a thing DATES FROM can only be
  // settled by a contemporaneous source.
  if (notCarriageway) {
    status = "rejected";
    reason = notCarriageway;
  } else if (expressway) {
    status = "rejected";
    reason = expressway;
  } else {
    // Everything the tags do not rule out. This is a declared assumption, not
    // evidence: the district's fine street pattern is taken to be largely
    // pre-war and to have persisted. The aerial review is what turns it into
    // evidence, one street at a time.
    status = "adopted";
    reason = isStructure(tags) ? "assumed-present-1969:short-street-bridge" : "assumed-present-1969";
  }

  // Human review, in this order: the era override table (a measurement against
  // the 1961-69 aerial) then the standing adoption decisions file.
  const override = overrides.overrides?.[edge.id] ?? overrides.overrides?.[`w${edge.osmWayId}`];
  const decision = decisions[edge.id];
  let reviewedBy = null;
  let verified = false;
  if (override) {
    status = override.status ?? status;
    reason = `override:${override.reason ?? "reviewed"}`;
    reviewedBy = override.reviewedBy ?? "REF-WRD-OSM-ERA-OVERRIDES";
    verified = true;
  } else if (decision?.status) {
    status = decision.status;
    reason = `review:${decision.reason ?? "reviewed"}`;
    reviewedBy = decision.reviewedBy ?? "REF-WRD-ROAD-ADOPTION-DECISIONS";
  }

  edge.adoption = {
    status,
    reason,
    // Confirmed by a contemporaneous source, versus adopted on the standing
    // assumption that this district's fine street pattern persisted. Only the
    // first is evidence.
    // Two levels only. `verified` is set by the aerial review
    // below; nothing automatic can award it.
    level: verified ? "verified" : "assumed",
    // Set by the aerial review; nothing here guesses it.
    positionVerifiedAgainstAerial: verified,
    reviewedBy,
  };
  bump(`${status}:${reason.split(":")[0]}`);
}

const adopted = graph.edges.filter((e) => e.adoption.status === "adopted");
const rejected = graph.edges.filter((e) => e.adoption.status === "rejected");
const lengthOf = (list) => Math.round(list.reduce((sum, e) => sum + e.lengthM, 0));
const verifiedEdges = adopted.filter((e) => e.adoption.level === "verified");

console.log("\nadoption:");
for (const [key, value] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${key}: ${value}`);
console.log(`\nadopted ${adopted.length} edges / ${lengthOf(adopted)} m`);
console.log(`  of those: ${verifiedEdges.length} verified against the 1961-69 aerial by a reviewer, ${adopted.length - verifiedEdges.length} assumed (tag filter only)`);
console.log(`rejected ${rejected.length} edges / ${lengthOf(rejected)} m`);

// The named arterials are the ones a reader can check by eye, so print them.
const namedAdopted = new Map();
for (const edge of adopted) {
  const name = edge.attributes.name ?? edge.attributes["name:ja"];
  if (!name) continue;
  namedAdopted.set(name, (namedAdopted.get(name) ?? 0) + 1);
}
console.log(`\nadopted named streets (top 12): ${[...namedAdopted.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, c]) => `${n}×${c}`).join("  ")}`);
for (const name of ["玉川通り", "道玄坂"]) {
  const all = graph.edges.filter((e) => (e.attributes.name ?? "").startsWith(name));
  const on = all.filter((e) => e.adoption.status === "adopted");
  console.log(`  ${name}: ${on.length}/${all.length} edges adopted, ${Math.round(on.reduce((s, e) => s + e.lengthM, 0))} m`);
}

graph.adoptionSummary = {
  method: "content/tamaden-1969/scripts/adopt-osm-road-graph.mjs",
  decidedAt: new Date().toISOString(),
  historicalSource: "none-automatic",
  historicalSourceNote: "1965-68地形図は採否判定から外した（2026-08-27）。年代の判断は1961-69年航空写真に対する人手レビューのみが行う。",
  notACarriagewayKinds: [...NOT_A_CARRIAGEWAY],
  structureRejection: "layer!=0 | bridge | tunnel | covered",
  privateAccessRejection: "access=private|no | service=driveway|parking_aisle|busstop",
  rampTurnDegPerM: RAMP_TURN_DEG_PER_M,
  rampMinLengthM: RAMP_MIN_LENGTH_M,
  expresswayKinds: [...EXPRESSWAY_KINDS],
  expresswayNamePattern: EXPRESSWAY_NAME.source,
  expresswayRampsByTopology: rampCount,
  counts,
  adoptedEdgeCount: adopted.length,
  adoptedLengthM: lengthOf(adopted),
  rejectedEdgeCount: rejected.length,
  rejectedLengthM: lengthOf(rejected),
  verifiedEdgeCount: adopted.filter((e) => e.adoption.level === "verified").length,
  assumedEdgeCount: adopted.filter((e) => e.adoption.level !== "verified").length,
  overridesApplied: overrideCount,
  note: "`assumed-present-1969` は宣言された仮定であって証拠ではない。4〜6 m の路地が1969年にあったかを1本ずつ確かめられる資料は、手元に無い。線形はOSM（2025年）であり、1969年の位置として検証済みかどうかは adoption.positionVerifiedAgainstAerial が持つ。`trunk` を除外しないのは、OSMでは玉川通り(trunk, ref=246)と首都高速3号線(motorway, layer 3/4)が別wayとして分かれており、PLATEAU路面のスケルトンと違って両者を取り違えないため。",
};

if (!WRITE) {
  console.log("\n(dry run - pass --write to save)");
} else {
  writeFileSync(GRAPH_PATH, `${JSON.stringify(graph)}\n`, "utf8");
  console.log(`\nwrote ${GRAPH_PATH}`);
  if (!existsSync(OVERRIDES_PATH)) {
    writeFileSync(OVERRIDES_PATH, `${JSON.stringify({
      schemaVersion: "0.1.0",
      id: "REF-WRD-OSM-ERA-OVERRIDES",
      note: "OSMの線形を1969年の位置として採らないedgeを明示する表。keyは graph edge id (`road-w<wayId>-<n>`) または way単位の `w<wayId>`。値は { status, reason, reviewedBy, aerialOffsetM, sourceIds }。空で出荷する — overrideは1961-69航空写真に対する実測であって、ここでの推測ではない。",
      overrides: {},
    }, null, 2)}\n`, "utf8");
    console.log(`created ${OVERRIDES_PATH}`);
  }
}
