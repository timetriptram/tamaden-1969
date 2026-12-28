// Decide, per edge of the PLATEAU road skeleton, whether it is adopted as a
// 1969 street, and record what decided.
//
//   1. Human review on the 1961-69 aerial photo
//      (REF-WRD-ROAD-ADOPTION-DECISIONS). An entry there wins over everything
//      below. A reviewed road wider than 30 m keeps the road and drops
//      PLATEAU's width: that width measures today's surface, which carries
//      the expressway as well (`widthUsable: false`).
//   2. Width plausibility - an unreviewed 30 m+ "street" in this district is a
//      plaza, interchange or forecourt artefact, not a 1969 carriageway.
//   3. OpenStreetMap (modern control, never adopted geometry) - rejects
//      candidates that are not 1969 streets *by kind*: the Shuto Expressway
//      system, footways/steps/pedestrian decks, and parking aisles. These are
//      the main false positives created by skeletonising PLATEAU road
//      SURFACES, which include plazas, ramps and car parks.
//
// Everything that survives is adopted as `assumed-present-1969`: the working
// assumption, approved 2026-08-19, that the fine-grained street pattern of
// this district is largely pre-war and persisted. That assumption is recorded
// per edge so it can be overridden individually by review, and never silently
// upgraded to "confirmed".
//
// Until 2026-12-19 a first rule read the 1965-68 topographic sheet by pixel
// colour. The sheet is warped by about 20 m from place to place (it marked
// 道玄坂 itself as absent), so the 100 edges it alone decided were reviewed on
// the aerial photo instead and the rule was removed.
//
// This skeleton is authoring material from 2026-08. The shipped streets come
// from the OSM road graph (adopt-osm-road-graph.mjs), not from here.
//
// OSM licence discipline: OSM is used ONLY to reject candidates by their tag,
// i.e. as a boolean filter. No OSM geometry, node ordering or attribute value
// is copied into the adopted output, matching the existing project rule that
// OSM is `modern-control-not-historical-master`.
//
//   node content/tamaden-1969/scripts/adopt-road-network.mjs [--write]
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
const WRITE = process.argv.includes("--write");

const OSM_QUERY = '[out:json][timeout:90];way["highway"](35.649288,139.683232,35.660649,139.702824);out geom;';
const MATCH_RADIUS_M = 14;
const IMPLAUSIBLE_WIDTH_M = 30;

// Highway kinds that cannot be a 1969 street here.
const REJECT_HIGHWAY = new Set([
  "motorway", "motorway_link", "trunk", "trunk_link", // 首都高 system; 大橋JCT is decades later
  "footway", "steps", "path", "pedestrian", "cycleway", "elevator", "corridor", "platform",
]);

const network = JSON.parse(readFileSync(NETWORK_PATH, "utf8"));
const decisions = existsSync(DECISIONS_PATH) ? JSON.parse(readFileSync(DECISIONS_PATH, "utf8")).decisions ?? {} : {};

// ---- OSM control index ----
let osmSegments = [];
let osmMeta = null;
if (existsSync(OSM_PATH)) {
  const raw = readFileSync(OSM_PATH);
  osmMeta = {
    sourceId: "REF-GEO-OSM-CORRIDOR-CONTROL",
    attribution: "© OpenStreetMap contributors, ODbL",
    endpoint: "https://overpass-api.de/api/interpreter",
    query: OSM_QUERY,
    fetchedBytes: raw.length,
    sha256: createHash("sha256").update(raw).digest("hex"),
    role: "modern-control-not-historical-master",
    usage: "rejection filter only; no OSM geometry or attribute value is copied into adopted output",
  };
  const osm = JSON.parse(raw);
  for (const element of osm.elements) {
    if (!element.geometry || !element.tags) continue;
    const highway = element.tags.highway;
    const isParkingAisle = highway === "service" && element.tags.service === "parking_aisle";
    const kind = REJECT_HIGHWAY.has(highway) ? highway : isParkingAisle ? "parking_aisle" : null;
    const points = element.geometry.map((g) => {
      const p = enuFromGeo(g.lat, g.lon);
      return [p.x, p.z];
    });
    for (let i = 1; i < points.length; i += 1) {
      osmSegments.push({ a: points[i - 1], b: points[i], highway, reject: kind });
    }
  }
  console.log(`OSM control: ${osm.elements.length} ways -> ${osmSegments.length} segments`);
} else {
  console.warn(`OSM control not found at ${OSM_PATH}; adoption will proceed without the rejection filter.`);
}

// Coarse grid index so nearest-segment lookup is not O(edges x segments).
const CELL = 25;
const osmIndex = new Map();
osmSegments.forEach((segment, i) => {
  const minX = Math.min(segment.a[0], segment.b[0]);
  const maxX = Math.max(segment.a[0], segment.b[0]);
  const minZ = Math.min(segment.a[1], segment.b[1]);
  const maxZ = Math.max(segment.a[1], segment.b[1]);
  for (let cx = Math.floor(minX / CELL); cx <= Math.floor(maxX / CELL); cx += 1) {
    for (let cz = Math.floor(minZ / CELL); cz <= Math.floor(maxZ / CELL); cz += 1) {
      const key = `${cx},${cz}`;
      if (!osmIndex.has(key)) osmIndex.set(key, []);
      osmIndex.get(key).push(i);
    }
  }
});

function pointSegmentDistance(px, pz, [ax, az], [bx, bz]) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  let t = lengthSquared === 0 ? 0 : ((px - ax) * dx + (pz - az) * dz) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Modal OSM highway kind along an edge, and whether it is a rejecting kind. */
function matchOsm(polyline) {
  if (osmSegments.length === 0) return null;
  const votes = new Map();
  let sampled = 0;
  let matched = 0;
  for (let i = 1; i < polyline.length; i += 1) {
    const [ax, az] = polyline[i - 1];
    const [bx, bz] = polyline[i];
    const length = Math.hypot(bx - ax, bz - az);
    if (length === 0) continue;
    for (let t = 0; t <= length; t += 5) {
      const x = ax + ((bx - ax) / length) * t;
      const z = az + ((bz - az) / length) * t;
      sampled += 1;
      let best = MATCH_RADIUS_M;
      let bestSegment = null;
      const cx = Math.floor(x / CELL);
      const cz = Math.floor(z / CELL);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          for (const index of osmIndex.get(`${cx + dx},${cz + dz}`) ?? []) {
            const segment = osmSegments[index];
            const d = pointSegmentDistance(x, z, segment.a, segment.b);
            if (d < best) { best = d; bestSegment = segment; }
          }
        }
      }
      if (!bestSegment) continue;
      matched += 1;
      const key = bestSegment.reject ?? `keep:${bestSegment.highway}`;
      votes.set(key, (votes.get(key) ?? 0) + 1);
    }
  }
  if (matched === 0) return { matchedFraction: 0, kind: null, reject: null };
  const [topKey, topCount] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    matchedFraction: Math.round((matched / Math.max(1, sampled)) * 100) / 100,
    kind: topKey.startsWith("keep:") ? topKey.slice(5) : topKey,
    reject: topKey.startsWith("keep:") ? null : topKey,
    agreement: Math.round((topCount / matched) * 100) / 100,
  };
}

// ---- decide ----
const counts = {};
const bump = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
for (const edge of network.edges) {
  const osm = matchOsm(edge.polyline);
  edge.osmControl = osm;

  let status;
  let reason;
  let widthUsable = true;
  const reviewed = decisions[edge.id];
  if (reviewed && (reviewed.status === "adopted" || reviewed.status === "rejected")) {
    status = reviewed.status;
    reason = "aerial-photo-review";
    // The road is there; PLATEAU's width for it is today's surface.
    if (status === "adopted" && edge.widthM >= IMPLAUSIBLE_WIDTH_M) widthUsable = false;
  } else if (edge.widthM >= IMPLAUSIBLE_WIDTH_M) {
    status = "rejected";
    reason = `implausible-width:${edge.widthM}m`;
  } else if (osm?.reject) {
    status = "rejected";
    reason = `osm-kind:${osm.reject}`;
  } else {
    status = "adopted";
    reason = "assumed-present-1969";
  }
  edge.adoption = {
    status,
    reason,
    // Seen on the 1961-69 aerial photo by a person, vs adopted on the standing
    // assumption that the fine street pattern persisted. Only the first is
    // evidence; the second is a declared assumption.
    reconstructionLevel: reason === "aerial-photo-review" ? "REC-2" : "REC-3",
    // False when PLATEAU's width measures the rebuilt road rather than the 1969
    // one. The edge is still adopted; only its width has to come from elsewhere.
    widthUsable,
    reviewedBy: reason === "aerial-photo-review" ? "author" : null,
    reviewedAt: reason === "aerial-photo-review" ? reviewed.decidedAt : undefined,
    reviewNote: reason === "aerial-photo-review" ? reviewed.note : undefined,
  };
  bump(`${status}:${reason.split(":")[0]}`);
}

const adopted = network.edges.filter((e) => e.adoption.status === "adopted");
const rejected = network.edges.filter((e) => e.adoption.status === "rejected");
const lengthOf = (list) => Math.round(list.reduce((sum, e) => sum + e.lengthM, 0));

console.log("\nadoption:");
for (const [key, value] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${key}: ${value}`);
console.log(`\nadopted ${adopted.length} edges / ${lengthOf(adopted)}m`);
console.log(`rejected ${rejected.length} edges / ${lengthOf(rejected)}m`);
const confirmed = adopted.filter((e) => e.adoption.reason === "aerial-photo-review");
console.log(`  of adopted: ${confirmed.length} reviewed on the 1961-69 aerial photo (REC-2), ${adopted.length - confirmed.length} assumed (REC-3)`);

network.adoptionSummary = {
  method: "content/tamaden-1969/scripts/adopt-road-network.mjs",
  decidedAt: new Date().toISOString(),
  osmControl: osmMeta,
  matchRadiusM: MATCH_RADIUS_M,
  implausibleWidthM: IMPLAUSIBLE_WIDTH_M,
  rejectHighwayKinds: [...REJECT_HIGHWAY, "parking_aisle"],
  counts,
  adoptedEdgeCount: adopted.length,
  adoptedLengthM: lengthOf(adopted),
  rejectedEdgeCount: rejected.length,
  rejectedLengthM: lengthOf(rejected),
  confirmedEdgeCount: confirmed.length,
  assumedEdgeCount: adopted.length - confirmed.length,
  note: "`assumed-present-1969` is a declared assumption (approved 2026-08-19), not evidence: nothing at hand resolves 4-6 m lanes for 1969, so the fine street pattern is adopted on the basis that this district's street grid largely predates 1969 and persisted. Each such edge is REC-3 and individually overridable by a review on the 1961-69 aerial photo, recorded in reference/annotations/REF-WRD-ROAD-ADOPTION-DECISIONS.json.",
};

if (WRITE) {
  writeFileSync(NETWORK_PATH, JSON.stringify(network), "utf8");
  console.log(`\nwrote ${NETWORK_PATH}`);
  if (!existsSync(DECISIONS_PATH)) {
    writeFileSync(DECISIONS_PATH, `${JSON.stringify({
      schemaVersion: "0.1.0",
      id: "REF-WRD-ROAD-ADOPTION-DECISIONS",
      note: "Human review overrides for the B12 Phase 2 road network. Keyed by edge id; each entry wins over the automatic decision in adopt-road-network.mjs. Written by the world-compare review UI.",
      decisions: {},
    }, null, 2)}\n`, "utf8");
    console.log(`created ${DECISIONS_PATH}`);
  }
} else {
  console.log("\n--write を付けると road network JSON へ書き込みます。");
}
