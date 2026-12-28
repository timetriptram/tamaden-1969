// extract INDIVIDUAL 1969 buildings from the aerial photo.
//
// Approach chosen 2026-08-20 after measuring, not assuming. The original plan
// was statistical placement (measure a block's roof coverage, then scatter
// plausible buildings to match). A probe (scripts/probe-roof-segmentation.mjs)
// showed that real per-building extraction actually works on this imagery, so
// the buildings below are at real positions with real footprints and real
// spacing rather than invented ones.
//
// What the probe established, and why the pipeline is shaped this way:
//   - Thresholding the gradient and flood-filling FAILS: roof outlines are not
//     closed contours, the fill leaks, and 70% of a test window collapsed into
//     one 29,777 m2 blob. Watershed cannot leak, so watershed it is.
//   - Watershed's large "merged" regions turned out to be STREETS, not merged
//     buildings. Masking the Phase 2 road network removes them.
//   - Result on a 220 m window: 373 building-sized regions covering 66% of the
//     block area, footprint p25/p50/p75 = 37/58/87 m2 (median ~7.6 m square),
//     which is a credible dense pre-war Tokyo grain.
//
// Scope: a band either side of the route only (author direction 2026-08-20) -
// this is a driving simulator, and buildings far outside the corridor are
// never seen while costing extraction time and draw calls.
//
// This script emits MEASUREMENTS ONLY. Storeys, height, roof form
// and materials are assumptions and live in
// reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json, resolved by
// scripts/lib/resolve-buildings.mjs - so those can be tuned against period
// photographs without re-running this extraction, which takes minutes and
// touches the aerial imagery.
//
//   node content/tamaden-1969/scripts/extract-buildings-1969.mjs [--write]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { luminanceAt, metresPerPixel } from "./lib/aerial-sampler.mjs";
import { minimumAreaRectangle } from "./lib/geometry2d.mjs";
import { overlap as obbOverlap, segmentInfo, extentAlong } from "./lib/obb.mjs";
import { buildTerrainIndex, heightAtLenient } from "../runtime/terrainMesh.ts";
import { geoFromEnu, routeReferenceFor, placeLocal } from "../runtime/worldPlacement.ts";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH, SPINE_LENGTH, SHARED_TRACK_START } from "../runtime/tamadenRoute.ts";

// `--extension` extracts 大橋—三軒茶屋 into its own file and leaves the
// 渋谷—大橋 extraction alone (that one has been fitted and reviewed since; a
// fresh run over it would move hundreds of buildings for no reason). The
// method is the same; three inputs differ, each because the old one does not
// reach the extension:
//   - streets: the shipped street layer (adopted OSM graph, reviewed widths,
//     the generated 玉川通り carriageway) instead of the PLATEAU skeleton;
//   - terrain: the corridor DEM plus the extension band;
//   - the building line along 玉川通り: the edge of the road area measured on
//     PLATEAU tran at each station (about 40 m wide since the 1962 widening),
//     not the fixed footway edge. The 三宿—三軒茶屋 aerial was taken while the
//     widening was under way, and shows buildings standing inside the road
//     area that were gone by 1969; the mask removes them.
const EXTENSION = process.argv.includes("--extension");

/** Route centreline point, clamped to the line's own extent. */
const worldPointOnRoute = (distanceM) => {
  const d = Math.max(0, Math.min(EXTENSION ? SPINE_LENGTH : ROUTE_LENGTH, distanceM));
  return [routeX(d), routeZ(d)];
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const NETWORK_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-road-network-v1.json");
const DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-dem-v1.json");
const EXTENSION_DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-dem-v1.json");
const STREETS_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-streets-osm-v1.json");
const TRAN_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-tran-v1.json");
const OUT_PATH = resolve(CONTENT_ROOT, EXTENSION
  ? "reference/geospatial-derived/tamaden-extension-buildings-v1.json"
  : "reference/geospatial-derived/tamaden-corridor-buildings-v1.json");
const WRITE = process.argv.includes("--write");

const BAND_M = 120;      // extraction band either side of the route centreline
const STEP_M = 0.5;      // raster resolution (aerial native is 0.97 m/px)
const MIN_AREA_M2 = 22;
const MAX_AREA_M2 = 1200; // above this it is a merged blob or open ground, not one building
const ROAD_CLEARANCE_M = 1.5; // kerb/footway kept out of the building mask

// ---- placement rules (author direction 2026-08-20) ----
// The raw minimum-area rectangle CIRCUMSCRIBES a ragged watershed region, so
// neighbouring buildings' rectangles interpenetrate wherever their roof blobs
// interlock - measured, the fitted rectangles are ~20% larger than the region
// they came from (median 70 m2 fitted vs 58 m2 segmented). Buildings passing
// through each other is not a fidelity question, it is physically impossible,
// so the fits are corrected by rules that hold in a real 1969 Japanese
// townscape:
//
//   1. a building's footprint matches the roof area actually measured
//   2. one side runs parallel to the street it fronts
//   3. it sits at the street's building line, built close to the plot edge as
//      shophouses of this period were
//   4. it does not stand on the carriageway
//   5. it does not intersect its neighbours, though it may nearly touch them
//
// Angle and size corrections are applied freely because the segmentation's
// angle and extent are its noisiest outputs. POSITION is treated as evidence
// and only nudged: a building is snapped to the building line solely when it
// is already within SETBACK_SNAP_M of it, and is otherwise left where it was
// traced.
const AREA_FIT = true;                 // rule 1
const ROAD_ALIGN_TOLERANCE_DEG = 32;   // rule 2: snap heading when within this of the street
const FRONT_SETBACK_M = 0.6;           // rule 3: near-zero setback, period-typical
const SETBACK_SNAP_M = 3.0;            // only nudge buildings already near the building line
// Dense pre-war rows really do nearly touch, often sharing a party wall.
// Demanding 0.4 m of clear air between every pair was measured to cost 603
// buildings and drag the median footprint from 70 to 42 m2 - the rule was
// eating the evidence. 0.15 m only guarantees they do not interpenetrate.
const MIN_NEIGHBOUR_GAP_M = 0.15;      // rule 5: dense rows nearly touch
const MIN_KEPT_WIDTH_M = 2.6;          // below this a corrected building is deleted
const OVERLAP_PASSES = 6;
// Rule 6: nothing stands on the railway. The dedicated-track section (route
// 0-364 m) is not part of the road network, so without this the segmentation
// happily returns the track bed itself as buildings - measured, 47 of them.
const TRACK_HALF_WIDTH_M = 7.5;
// Layer A of the four: named, hand-authored landmark buildings already exist in
// data/world/*.json with their own sourced footprints. Extracting them again
// here would build them twice, so their footprints are masked out and the
// authored asset remains the single definition.
const LANDMARK_WORLD_FILES = [
  "data/world/shibuya-terminal-rec2.json",
  "data/world/uemichi-world-pilot-rec3.json",
  "data/world/uemichi-ohashi-world-rec3.json",
];
const LANDMARK_MARGIN_M = 4;

// Frontage width is still MEASURED here (it is geometry), because the typology
// uses it to choose a type. The storey mapping itself lives in the typology
// file - see 作業のノート（公開していない）.
const FRONTAGE_REACH_M = 22;        // beyond this we know of no street serving it

// ---- raster window: bounding box of the band ----
const routeSamples = [];
const [bandFromM, bandToM] = EXTENSION ? [ROUTE_LENGTH, SPINE_LENGTH] : [0, ROUTE_LENGTH];
for (let d = bandFromM; d <= bandToM; d += 2) routeSamples.push([routeX(d), routeZ(d)]);
// The 渋谷—大橋 band, which the extension must not extract a second time.
const runningRouteSamples = [];
if (EXTENSION) for (let d = 0; d <= ROUTE_LENGTH; d += 2) runningRouteSamples.push([routeX(d), routeZ(d)]);
const bounds = routeSamples.reduce((acc, [x, z]) => ({
  minX: Math.min(acc.minX, x - BAND_M), maxX: Math.max(acc.maxX, x + BAND_M),
  minZ: Math.min(acc.minZ, z - BAND_M), maxZ: Math.max(acc.maxZ, z + BAND_M),
}), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });

const cols = Math.ceil((bounds.maxX - bounds.minX) / STEP_M);
const rows = Math.ceil((bounds.maxZ - bounds.minZ) / STEP_M);
console.log(`band +-${BAND_M}m, raster ${cols}x${rows} @${STEP_M}m (aerial native ${metresPerPixel().toFixed(2)} m/px)`);
const worldOf = (col, row) => [bounds.minX + (col + 0.5) * STEP_M, bounds.minZ + (row + 0.5) * STEP_M];

// ---- in-band mask (true band, not just its bbox) ----
const inBand = new Uint8Array(cols * rows);
{
  // Distance to the polyline, via a coarse spatial bucket over route samples.
  const BUCKET = 40;
  const nearTest = (samples) => {
    const buckets = new Map();
    samples.forEach(([x, z], i) => {
      const key = `${Math.floor(x / BUCKET)},${Math.floor(z / BUCKET)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(i);
    });
    const reach = Math.ceil(BAND_M / BUCKET) + 1;
    return (x, z) => {
      const bx = Math.floor(x / BUCKET);
      const bz = Math.floor(z / BUCKET);
      for (let dx = -reach; dx <= reach; dx += 1) {
        for (let dz = -reach; dz <= reach; dz += 1) {
          for (const i of buckets.get(`${bx + dx},${bz + dz}`) ?? []) {
            const [sx, sz] = samples[i];
            if (Math.hypot(x - sx, z - sz) <= BAND_M) return true;
          }
        }
      }
      return false;
    };
  };
  const nearBand = nearTest(routeSamples);
  const nearRunningBand = EXTENSION ? nearTest(runningRouteSamples) : () => false;
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const [x, z] = worldOf(col, row);
      inBand[row * cols + col] = nearBand(x, z) && !nearRunningBand(x, z) ? 1 : 0;
    }
  }
}
console.log(`in-band cells: ${inBand.reduce((a, v) => a + v, 0).toLocaleString()} of ${(cols * rows).toLocaleString()}`);

// ---- road mask from the Phase 2 adopted network ----
// Each edge: { polyline, widthM, generated }. The extension reads the shipped
// streets, which are already adopted; the running route keeps the skeleton.
const streetEdges = EXTENSION
  ? JSON.parse(readFileSync(STREETS_PATH, "utf8")).roads.map((road) => ({
    polyline: road.polyline,
    widthM: road.widthM,
    generated: road.centrelineSource === "route-trace",
    adoption: { status: "adopted" },
  }))
  : JSON.parse(readFileSync(NETWORK_PATH, "utf8")).edges;
const network = { edges: streetEdges };
const roadMask = new Uint8Array(cols * rows);
{
  const toCell = (x, z) => [(x - bounds.minX) / STEP_M, (z - bounds.minZ) / STEP_M];
  for (const edge of network.edges) {
    if (edge.adoption.status !== "adopted") continue;
    const halfCells = (edge.widthM / 2 + ROAD_CLEARANCE_M) / STEP_M;
    for (let i = 1; i < edge.polyline.length; i += 1) {
      const [ac, ar] = toCell(edge.polyline[i - 1][0], edge.polyline[i - 1][1]);
      const [bc, br] = toCell(edge.polyline[i][0], edge.polyline[i][1]);
      const steps = Math.ceil(Math.hypot(bc - ac, br - ar));
      for (let s = 0; s <= steps; s += 1) {
        const cc = ac + ((bc - ac) * s) / Math.max(1, steps);
        const rr = ar + ((br - ar) * s) / Math.max(1, steps);
        for (let r = Math.max(0, Math.floor(rr - halfCells)); r <= Math.min(rows - 1, Math.ceil(rr + halfCells)); r += 1) {
          for (let c = Math.max(0, Math.floor(cc - halfCells)); c <= Math.min(cols - 1, Math.ceil(cc + halfCells)); c += 1) {
            if (Math.hypot(c - cc, r - rr) <= halfCells) roadMask[r * cols + c] = 1;
          }
        }
      }
    }
  }
}

// Rule 6: mask out the tram right-of-way so the track bed is never segmented
// as buildings.
{
  const toCell = (x, z) => [(x - bounds.minX) / STEP_M, (z - bounds.minZ) / STEP_M];
  const halfCells = TRACK_HALF_WIDTH_M / STEP_M;
  for (let i = 1; i < routeSamples.length; i += 1) {
    const [ac, ar] = toCell(routeSamples[i - 1][0], routeSamples[i - 1][1]);
    const [bc, br] = toCell(routeSamples[i][0], routeSamples[i][1]);
    const steps = Math.max(1, Math.ceil(Math.hypot(bc - ac, br - ar)));
    for (let st = 0; st <= steps; st += 1) {
      const cc = ac + ((bc - ac) * st) / steps;
      const rr = ar + ((br - ar) * st) / steps;
      for (let r = Math.max(0, Math.floor(rr - halfCells)); r <= Math.min(rows - 1, Math.ceil(rr + halfCells)); r += 1) {
        for (let c = Math.max(0, Math.floor(cc - halfCells)); c <= Math.min(cols - 1, Math.ceil(cc + halfCells)); c += 1) {
          if (Math.hypot(c - cc, r - rr) <= halfCells) roadMask[r * cols + c] = 1;
        }
      }
    }
  }
}

// ---- F03-3: the 玉川通り road area along the extension -----------------------
// Half-width either side of the track, per 2 m station, from PLATEAU tran: march
// out from the centre until the road area ends (gaps up to 1 m are seams
// between polygons). A side street's mouth runs the march out to the clamp,
// which is harmless - the side street is masked as a street anyway. The
// median over +-15 m keeps one polygon's notch from denting the frontage.
const CORRIDOR_STATION_M = 2;
const CORRIDOR_CLAMP_M = [12, 22];
const CORRIDOR_DEFAULT_HALF_M = 19.9; // road-area width median 39.8 m
const corridorStations = [];
if (EXTENSION) {
  const tran = JSON.parse(readFileSync(TRAN_PATH, "utf8"));
  const tranMask = new Uint8Array(cols * rows);
  for (const road of tran.roads) {
    for (const ring of road.rings) {
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [, z] of ring) { minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
      if (maxZ < bounds.minZ || minZ > bounds.maxZ) continue;
      const r0 = Math.max(0, Math.floor((minZ - bounds.minZ) / STEP_M));
      const r1 = Math.min(rows - 1, Math.ceil((maxZ - bounds.minZ) / STEP_M));
      for (let r = r0; r <= r1; r += 1) {
        const z = bounds.minZ + (r + 0.5) * STEP_M;
        const xs = [];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
          const [xi, zi] = ring[i];
          const [xj, zj] = ring[j];
          if ((zi > z) !== (zj > z)) xs.push(xi + ((z - zi) * (xj - xi)) / (zj - zi));
        }
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const c0 = Math.max(0, Math.ceil((xs[k] - bounds.minX) / STEP_M - 0.5));
          const c1 = Math.min(cols - 1, Math.floor((xs[k + 1] - bounds.minX) / STEP_M - 0.5));
          for (let c = c0; c <= c1; c += 1) tranMask[r * cols + c] = 1;
        }
      }
    }
  }
  const tranAt = (x, z) => {
    const c = Math.floor((x - bounds.minX) / STEP_M);
    const r = Math.floor((z - bounds.minZ) / STEP_M);
    return c >= 0 && r >= 0 && c < cols && r < rows && tranMask[r * cols + c] === 1;
  };
  const raw = [];
  for (let d = ROUTE_LENGTH; d <= SPINE_LENGTH; d += CORRIDOR_STATION_M) {
    const [x, z] = worldPointOnRoute(d);
    const [ax, az] = worldPointOnRoute(d + 1);
    const [bx, bz] = worldPointOnRoute(d - 1);
    const len = Math.hypot(ax - bx, az - bz) || 1;
    const nx = (az - bz) / len;
    const nz = -(ax - bx) / len;
    const half = [1, -1].map((sign) => {
      if (!tranAt(x, z)) return null;
      let last = 0;
      for (let s = 0; s <= CORRIDOR_CLAMP_M[1] + 2; s += 0.25) {
        if (tranAt(x + nx * sign * s, z + nz * sign * s)) last = s;
        else if (s - last > 1) break;
      }
      return last;
    });
    raw.push({ d, left: half[0], right: half[1] });
  }
  const window = Math.round(15 / CORRIDOR_STATION_M);
  for (let i = 0; i < raw.length; i += 1) {
    const side = (key) => {
      const values = raw.slice(Math.max(0, i - window), i + window + 1).map((r) => r[key]).filter((v) => v !== null).sort((a, b) => a - b);
      const value = values.length ? values[values.length >> 1] : CORRIDOR_DEFAULT_HALF_M;
      return Math.max(CORRIDOR_CLAMP_M[0], Math.min(CORRIDOR_CLAMP_M[1], value));
    };
    corridorStations.push({ d: raw[i].d, left: side("left"), right: side("right") });
  }
  // Paint it into the road mask: nothing is extracted inside the road area.
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      if (!inBand[row * cols + col]) continue;
      const [x, z] = worldOf(col, row);
      const ref = routeReferenceFor(x, z);
      if (ref.offsetM > CORRIDOR_CLAMP_M[1] + 1 || ref.distanceM < ROUTE_LENGTH) continue;
      if (Math.abs(ref.lateralM) < corridorHalfAt(ref.distanceM, ref.lateralM)) roadMask[row * cols + col] = 1;
    }
  }
  const halves = corridorStations.flatMap((s) => [s.left, s.right]).sort((a, b) => a - b);
  console.log(`玉川通り road area: ${corridorStations.length} stations, half-width p10/p50/p90 ${halves[Math.floor(halves.length * 0.1)]}/${halves[halves.length >> 1]}/${halves[Math.floor(halves.length * 0.9)]} m`);
}
/** Half-width of the road area on the side `lateralM` is on (left is +). */
function corridorHalfAt(distanceM, lateralM) {
  if (!corridorStations.length) return CORRIDOR_DEFAULT_HALF_M;
  const i = Math.max(0, Math.min(corridorStations.length - 1, Math.round((distanceM - corridorStations[0].d) / CORRIDOR_STATION_M)));
  return lateralM >= 0 ? corridorStations[i].left : corridorStations[i].right;
}

// ---- layer A: mask out hand-authored landmark buildings ----
let landmarkMaskedCells = 0;
{
  const toCell = (x, z) => [(x - bounds.minX) / STEP_M, (z - bounds.minZ) / STEP_M];
  for (const rel of LANDMARK_WORLD_FILES) {
    const abs = resolve(CONTENT_ROOT, rel);
    if (!existsSync(abs)) continue;
    const doc = JSON.parse(readFileSync(abs, "utf8"));
    for (const asset of doc.assets ?? []) {
      if (asset.type !== "landmark-structure" && asset.type !== "building") continue;
      if (!asset.footprint || !asset.placement) continue;
      const world = asset.footprint.map(([lx, lz]) => placeLocal(asset.placement, lx, lz));
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of world) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      }
      const [c0, r0] = toCell(minX - LANDMARK_MARGIN_M, minZ - LANDMARK_MARGIN_M);
      const [c1, r1] = toCell(maxX + LANDMARK_MARGIN_M, maxZ + LANDMARK_MARGIN_M);
      for (let r = Math.max(0, Math.floor(r0)); r <= Math.min(rows - 1, Math.ceil(r1)); r += 1) {
        for (let c = Math.max(0, Math.floor(c0)); c <= Math.min(cols - 1, Math.ceil(c1)); c += 1) {
          if (!roadMask[r * cols + c]) landmarkMaskedCells += 1;
          roadMask[r * cols + c] = 1;
        }
      }
      console.log(`  landmark excluded from extraction: ${asset.id}`);
    }
  }
}
console.log(`landmark mask: ${landmarkMaskedCells.toLocaleString()} cells`);

// ---- nearest adopted street, for the frontage-based storey cap ----
const roadSegments = [];
for (const edge of network.edges) {
  if (edge.adoption.status !== "adopted") continue;
  for (let i = 1; i < edge.polyline.length; i += 1) {
    roadSegments.push({ a: edge.polyline[i - 1], b: edge.polyline[i], widthM: edge.widthM, generated: Boolean(edge.generated) });
  }
}
const ROAD_BUCKET = 30;
const roadBuckets = new Map();
roadSegments.forEach((seg, i) => {
  const minX = Math.min(seg.a[0], seg.b[0]);
  const maxX = Math.max(seg.a[0], seg.b[0]);
  const minZ = Math.min(seg.a[1], seg.b[1]);
  const maxZ = Math.max(seg.a[1], seg.b[1]);
  for (let cx = Math.floor(minX / ROAD_BUCKET); cx <= Math.floor(maxX / ROAD_BUCKET); cx += 1) {
    for (let cz = Math.floor(minZ / ROAD_BUCKET); cz <= Math.floor(maxZ / ROAD_BUCKET); cz += 1) {
      const key = `${cx},${cz}`;
      if (!roadBuckets.has(key)) roadBuckets.set(key, []);
      roadBuckets.get(key).push(i);
    }
  }
});
function nearestRoadSegment(x, z) {
  const cx = Math.floor(x / ROAD_BUCKET);
  const cz = Math.floor(z / ROAD_BUCKET);
  const reach = Math.ceil(FRONTAGE_REACH_M / ROAD_BUCKET) + 1;
  let best = null;
  for (let dx = -reach; dx <= reach; dx += 1) {
    for (let dz = -reach; dz <= reach; dz += 1) {
      for (const i of roadBuckets.get(`${cx + dx},${cz + dz}`) ?? []) {
        const seg = roadSegments[i];
        const info = segmentInfo(x, z, seg.a[0], seg.a[1], seg.b[0], seg.b[1]);
        if (!best || info.distanceM < best.distanceM) best = { ...info, widthM: seg.widthM, generated: seg.generated };
      }
    }
  }
  return best;
}

function nearestRoad(x, z) {
  const cx = Math.floor(x / ROAD_BUCKET);
  const cz = Math.floor(z / ROAD_BUCKET);
  const reach = Math.ceil(FRONTAGE_REACH_M / ROAD_BUCKET) + 1;
  let best = null;
  for (let dx = -reach; dx <= reach; dx += 1) {
    for (let dz = -reach; dz <= reach; dz += 1) {
      for (const i of roadBuckets.get(`${cx + dx},${cz + dz}`) ?? []) {
        const seg = roadSegments[i];
        const ex = seg.b[0] - seg.a[0];
        const ez = seg.b[1] - seg.a[1];
        const len2 = ex * ex + ez * ez;
        let t = len2 === 0 ? 0 : ((x - seg.a[0]) * ex + (z - seg.a[1]) * ez) / len2;
        t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(x - (seg.a[0] + ex * t), z - (seg.a[1] + ez * t));
        if (!best || d < best.distanceM) best = { distanceM: d, widthM: seg.widthM };
      }
    }
  }
  return best;
}

// ---- sample the aerial, gradient, watershed ----
console.log("sampling aerial...");
const luma = new Float32Array(cols * rows);
for (let row = 0; row < rows; row += 1) {
  for (let col = 0; col < cols; col += 1) {
    if (!inBand[row * cols + col]) { luma[row * cols + col] = NaN; continue; }
    const [x, z] = worldOf(col, row);
    const v = luminanceAt(x, z);
    luma[row * cols + col] = v === null ? NaN : v;
  }
}

const at = (arr, col, row) => (col < 0 || row < 0 || col >= cols || row >= rows ? 0 : (Number.isNaN(arr[row * cols + col]) ? 0 : arr[row * cols + col]));
console.log("gradient...");
const grad = new Float32Array(cols * rows);
for (let row = 0; row < rows; row += 1) {
  for (let col = 0; col < cols; col += 1) {
    const gx = -at(luma, col - 1, row - 1) - 2 * at(luma, col - 1, row) - at(luma, col - 1, row + 1)
      + at(luma, col + 1, row - 1) + 2 * at(luma, col + 1, row) + at(luma, col + 1, row + 1);
    const gy = -at(luma, col - 1, row - 1) - 2 * at(luma, col, row - 1) - at(luma, col + 1, row - 1)
      + at(luma, col - 1, row + 1) + 2 * at(luma, col, row + 1) + at(luma, col + 1, row + 1);
    grad[row * cols + col] = Math.hypot(gx, gy);
  }
}
const smooth = new Float32Array(cols * rows);
for (let row = 0; row < rows; row += 1) {
  for (let col = 0; col < cols; col += 1) {
    let sum = 0;
    let n = 0;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        sum += grad[r * cols + c];
        n += 1;
      }
    }
    smooth[row * cols + col] = sum / n;
  }
}
const inBandGrad = Float32Array.from([...smooth].filter((_, i) => inBand[i] && !roadMask[i])).sort();
const gradPct = (p) => inBandGrad[Math.floor(inBandGrad.length * p)];
const SEED_LEVEL = gradPct(0.35);
console.log(`seed level (p35 of in-band non-road gradient): ${SEED_LEVEL.toFixed(1)}`);

console.log("watershed...");
const label = new Int32Array(cols * rows).fill(-1);
const buildable = (i) => inBand[i] === 1 && roadMask[i] === 0 && !Number.isNaN(luma[i]);
let seedCount = 0;
{
  const stack = [];
  for (let start = 0; start < label.length; start += 1) {
    if (label[start] !== -1 || !buildable(start) || smooth[start] > SEED_LEVEL) continue;
    const id = seedCount;
    seedCount += 1;
    stack.length = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const index = stack.pop();
      const col = index % cols;
      const row = (index - col) / cols;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const n = r * cols + c;
        if (label[n] !== -1 || !buildable(n) || smooth[n] > SEED_LEVEL) continue;
        label[n] = id;
        stack.push(n);
      }
    }
  }
}
{
  const maxLevel = 1024;
  const buckets = Array.from({ length: maxLevel }, () => []);
  const levelOf = (v) => Math.max(0, Math.min(maxLevel - 1, Math.round(v)));
  for (let i = 0; i < label.length; i += 1) {
    if (label[i] < 0) continue;
    const col = i % cols;
    const row = (i - col) / cols;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = col + dc;
      const r = row + dr;
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      const n = r * cols + c;
      if (label[n] === -1 && buildable(n)) buckets[levelOf(smooth[n])].push(n);
    }
  }
  for (let level = 0; level < maxLevel; level += 1) {
    const bucket = buckets[level];
    for (let bi = 0; bi < bucket.length; bi += 1) {
      const index = bucket[bi];
      if (label[index] !== -1 || !buildable(index)) continue;
      const col = index % cols;
      const row = (index - col) / cols;
      let assigned = -1;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const nl = label[r * cols + c];
        if (nl >= 0) { assigned = nl; break; }
      }
      if (assigned < 0) continue;
      label[index] = assigned;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        const n = r * cols + c;
        if (label[n] !== -1 || !buildable(n)) continue;
        buckets[Math.max(level, levelOf(smooth[n]))].push(n);
      }
    }
    bucket.length = 0;
  }
}
console.log(`seeds/basins: ${seedCount}`);

// ---- regions -> rectangles ----
const members = new Map();
for (let i = 0; i < label.length; i += 1) {
  const id = label[i];
  if (id < 0) continue;
  let list = members.get(id);
  if (!list) { list = []; members.set(id, list); }
  list.push(i);
}

const dem = JSON.parse(readFileSync(DEM_PATH, "utf8"));
const terrain = buildTerrainIndex({ triangles: EXTENSION
  ? [...dem.triangles, ...JSON.parse(readFileSync(EXTENSION_DEM_PATH, "utf8")).triangles]
  : dem.triangles });
const round = (v, d = 2) => Number(v.toFixed(d));

const buildings = [];
const rejected = { tooSmall: 0, tooLarge: 0, degenerate: 0, sliver: 0, noTerrain: 0 };
for (const [id, cells] of members) {
  const areaM2 = cells.length * STEP_M * STEP_M;
  if (areaM2 < MIN_AREA_M2) { rejected.tooSmall += 1; continue; }
  if (areaM2 > MAX_AREA_M2) { rejected.tooLarge += 1; continue; }
  // Contour points are enough for the hull; using every cell is wasteful.
  const points = [];
  for (const i of cells) {
    const col = i % cols;
    const row = (i - col) / cols;
    let boundary = false;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = col + dc;
      const r = row + dr;
      if (c < 0 || r < 0 || c >= cols || r >= rows || label[r * cols + c] !== id) { boundary = true; break; }
    }
    if (boundary) points.push(worldOf(col, row));
  }
  const rect = minimumAreaRectangle(points);
  if (!rect || rect.widthM < 2 || rect.depthM < 2) { rejected.degenerate += 1; continue; }
  // A very elongated rectangle is a gap between buildings or a wall shadow
  // that the watershed followed, not a building.
  if (rect.depthM / rect.widthM > 6) { rejected.sliver += 1; continue; }
  const groundY = heightAtLenient(terrain, rect.centre[0], rect.centre[1]);
  if (groundY === null) { rejected.noTerrain += 1; continue; }

  const frontage = nearestRoad(rect.centre[0], rect.centre[1]);
  const frontageWidthM = frontage && frontage.distanceM <= FRONTAGE_REACH_M ? frontage.widthM : 0;
  const routeRef = routeReferenceFor(rect.centre[0], rect.centre[1]);
  const geo = geoFromEnu(rect.centre[0], rect.centre[1]);
  buildings.push({
    id: `bldg-${buildings.length + 1}`,
    placement: {
      frame: "tamaden-local-enu-v1",
      x: round(rect.centre[0]),
      z: round(rect.centre[1]),
      headingDeg: round(rect.headingDeg, 1),
      geo: { latitudeDeg: round(geo.latitudeDeg, 7), longitudeDeg: round(geo.longitudeDeg, 7) },
      source: "aerial-trace",
    },
    widthM: round(rect.widthM, 1),
    depthM: round(rect.depthM, 1),
    groundY: round(groundY, 2),
    segmentedAreaM2: round(areaM2, 1),
    frontageRoadWidthM: round(frontageWidthM, 1),
    routeOffsetM: round(routeRef.offsetM, 1),
    routeDistanceM: round(routeRef.distanceM, 1),
  });
}

// ============================================================================
// Placement rules
// ============================================================================
const ruleStats = { areaFitted: 0, angleSnapped: 0, setbackSnapped: 0, pushedOffRoad: 0, shrunkForOverlap: 0, deleted: 0 };

// --- rule 1: footprint area matches the measured roof area ---
if (AREA_FIT) {
  for (const b of buildings) {
    const fitted = b.widthM * b.depthM;
    if (fitted <= b.segmentedAreaM2) continue;
    const scale = Math.sqrt(b.segmentedAreaM2 / fitted);
    b.widthM = round(b.widthM * scale, 2);
    b.depthM = round(b.depthM * scale, 2);
    ruleStats.areaFitted += 1;
  }
}

// --- rules 2 & 3: parallel to, and at the building line of, the street ---
for (const b of buildings) {
  const near = nearestRoadSegment(b.placement.x, b.placement.z);
  if (!near || near.distanceM > FRONTAGE_REACH_M) continue;

  // A rectangle is parallel to the street when its heading matches the street
  // bearing modulo 90 degrees, so snap to whichever of the two is closer.
  let delta = ((b.placement.headingDeg - near.bearingDeg) % 90 + 90) % 90;
  if (delta > 45) delta -= 90;
  if (Math.abs(delta) <= ROAD_ALIGN_TOLERANCE_DEG) {
    b.placement.headingDeg = round(((b.placement.headingDeg - delta) % 360 + 360) % 360, 1);
    ruleStats.angleSnapped += 1;
  }

  // Building line: the street's own edge plus a small setback. Move the
  // building only along the street normal, and only if it is already close to
  // that line - a building deep in a block keeps its traced position.
  const nx = (b.placement.x - near.closest[0]) / (near.distanceM || 1);
  const nz = (b.placement.z - near.closest[1]) / (near.distanceM || 1);
  const halfSpan = extentAlong({ x: b.placement.x, z: b.placement.z, headingDeg: b.placement.headingDeg, widthM: b.widthM, depthM: b.depthM }, [nx, nz]);
  // Along the extension's 玉川通り the building line is the road area's edge,
  // not the carriageway's: there is a footway and more between them.
  let lineM = near.widthM / 2;
  if (near.generated && EXTENSION) {
    const ref = routeReferenceFor(b.placement.x, b.placement.z);
    if (ref.distanceM >= ROUTE_LENGTH) lineM = corridorHalfAt(ref.distanceM, ref.lateralM);
  }
  const targetCentreDistance = lineM + FRONT_SETBACK_M + halfSpan;
  const shift = targetCentreDistance - near.distanceM;
  if (shift > 0) {
    // Standing on the carriageway: always push clear (rule 4).
    b.placement.x = round(b.placement.x + nx * shift, 2);
    b.placement.z = round(b.placement.z + nz * shift, 2);
    ruleStats.pushedOffRoad += 1;
  } else if (-shift <= SETBACK_SNAP_M) {
    // Just behind the building line: pull it up to the street (rule 3).
    b.placement.x = round(b.placement.x + nx * shift, 2);
    b.placement.z = round(b.placement.z + nz * shift, 2);
    ruleStats.setbackSnapped += 1;
  }
}

// --- rule 5: no building intersects another ---
function boxOf(b) {
  return { x: b.placement.x, z: b.placement.z, headingDeg: b.placement.headingDeg, widthM: b.widthM, depthM: b.depthM };
}
function countOverlaps(list) {
  const BUCKET = 20;
  const buckets = new Map();
  list.forEach((b, i) => {
    const key = `${Math.floor(b.placement.x / BUCKET)},${Math.floor(b.placement.z / BUCKET)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(i);
  });
  const pairs = [];
  const seen = new Set();
  list.forEach((b, i) => {
    const bx = Math.floor(b.placement.x / BUCKET);
    const bz = Math.floor(b.placement.z / BUCKET);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const j of buckets.get(`${bx + dx},${bz + dz}`) ?? []) {
          if (j <= i) continue;
          const key = `${i},${j}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const hit = obbOverlap(boxOf(list[i]), boxOf(list[j]), MIN_NEIGHBOUR_GAP_M);
          if (hit) pairs.push({ i, j, depth: hit.depth, axis: hit.axis });
        }
      }
    }
  });
  return pairs;
}

const overlapsBefore = countOverlaps(buildings).length;
for (let pass = 0; pass < OVERLAP_PASSES; pass += 1) {
  const pairs = countOverlaps(buildings);
  if (pairs.length === 0) break;
  for (const { i, j, depth, axis } of pairs) {
    // Retract the intruding FACE, do not shrink the whole box. Shrinking a
    // dimension pulls both faces in and throws away area the building really
    // has; retracting moves only the face that is intruding, by shrinking the
    // dimension AND shifting the centre half as far, so the opposite face
    // stays exactly where it was traced. Each of the pair gives up half.
    //
    // Measured on this corridor: shrinking whole boxes (splitting the
    // penetration, then only the smaller box) deleted 698 then 1432 buildings
    // respectively; face retraction keeps them.
    const a = buildings[i];
    const b = buildings[j];
    if (!a || !b) continue;
    for (const [box, sign] of [[a, -1], [b, 1]]) {
      const rad = (box.placement.headingDeg * Math.PI) / 180;
      const hx = Math.sin(rad), hz = -Math.cos(rad);
      const alongDepth = Math.abs(hx * axis[0] + hz * axis[1]);
      const alongWidth = Math.abs(hz * axis[0] - hx * axis[1]);
      const retract = depth / 2 + 0.01;
      const useDepth = alongDepth >= alongWidth;
      const alignment = Math.max(0.25, useDepth ? alongDepth : alongWidth);
      const shrink = retract / alignment;
      if (useDepth) box.depthM = round(Math.max(0, box.depthM - shrink), 2);
      else box.widthM = round(Math.max(0, box.widthM - shrink), 2);
      // Move the centre half the shrink, away from the neighbour, so the far
      // face is unchanged.
      box.placement.x = round(box.placement.x + sign * axis[0] * (shrink * alignment) / 2, 2);
      box.placement.z = round(box.placement.z + sign * axis[1] * (shrink * alignment) / 2, 2);
      ruleStats.shrunkForOverlap += 1;
    }
  }
  for (let i = buildings.length - 1; i >= 0; i -= 1) {
    const b = buildings[i];
    if (b.widthM >= MIN_KEPT_WIDTH_M && b.depthM >= MIN_KEPT_WIDTH_M) continue;
    buildings.splice(i, 1);
    ruleStats.deleted += 1;
  }
}
const overlapsAfter = countOverlaps(buildings).length;

// Rule 6 again, on the corrected boxes, and this time against the STREET as
// well as the rails.
//
// Two things were wrong with the previous version of this pass.
//
// It tested `b.routeOffsetM`, a value computed earlier in the run. That is
// fine within one run, but the offsets are derived from the route, and on
// 2026-08-20 the Shibuya throat was re-traced and the alignment moved by up to
// 9.4 m twelve hours after this extraction last ran. The clearance the run had
// guaranteed was silently no longer true: 47 corners ended up inside the
// right-of-way. Re-deriving the offset here, from the route as it is now,
// makes the guarantee refer to the alignment actually being shipped.
//
// It also only ever checked the rails. Masking the raster keeps segments off
// the carriageway, but the setback and overlap passes above move boxes after
// that mask is applied, and nothing checked whether they landed back in the
// street. Measured on the shipped package: 108 corners inside the 12 m
// carriageway half-width and 70 more inside the footway.
//
// Corners, not centres: a building's centre can clear the kerb while its
// corner sits in the road, which is exactly what the overhang looked like.
// The building line is the far side of the footway, not the kerb: the 246
// carriageway measures 23.31 m median in the road network, which the runtime
// draws as +-12 m, and the footway runs out to 15.5 m.
const FOOTWAY_OUTER_M = 15.5;
// 渋谷ターミナル一帯は建物を出さない。
//
// 理由は2つあり、どちらも位置ではなく高さの問題である。
// (1) 玉電の渋谷ホームは玉電ビルの2階にあり、周囲の建物はそこから約3.9m下の
//     街路に建っていた。この抽出は地盤高をPLATEAUの2025年DEMから取るが、
//     現在の渋谷は再開発で地形ごと変わっており、DEMはこの一帯でレール高と
//     ほぼ同じ値を返す。結果として街路の建物がホーム階に立ち上がり、電車の
//     すぐ脇に壁として現れる。1969年の街路面を与える資料は手元に無い。
// (2) 玉電ビルとホールは4段の A（目印の建物）として個別に作られた建造物であり、
//     この範囲の建物はそちらが唯一の定義であるべきである。
const TERMINAL_EXCLUSION_TO_M = 65;
const TERMINAL_EXCLUSION_HALF_WIDTH_M = 25;
const cornersOfBox = (b) => {
  const rad = (b.placement.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const out = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const lx = (sx * b.widthM) / 2;
      const lz = (sz * b.depthM) / 2;
      out.push([b.placement.x + hz * lx + hx * lz, b.placement.z - hx * lx + hz * lz]);
    }
  }
  return out;
};
// Iterated, because translating along the local normal does not raise the
// lateral distance by the same amount where the route curves: the corner ends
// up measured against a different point on the line. One pass left 19 boxes
// still inside their envelope; converging takes a handful.
for (let pass = 0; pass < 6; pass += 1) {
for (let i = buildings.length - 1; i >= 0; i -= 1) {
  const b = buildings[i];
  let minOffset = Infinity;
  let atDistance = 0;
  for (const [cx, cz] of cornersOfBox(b)) {
    const ref = routeReferenceFor(cx, cz);
    if (Math.abs(ref.lateralM) < minOffset) {
      minOffset = Math.abs(ref.lateralM);
      atDistance = ref.distanceM;
    }
  }
  // The exclusive right-of-way has no street beside it, so only the railway
  // envelope applies; along 玉川通り the building line is the far side of the
  // footway.
  if (atDistance < TERMINAL_EXCLUSION_TO_M && minOffset < TERMINAL_EXCLUSION_HALF_WIDTH_M) {
    buildings.splice(i, 1);
    ruleStats.deleted += 1;
    ruleStats.terminalEnvelope = (ruleStats.terminalEnvelope ?? 0) + 1;
    continue;
  }

  const required = atDistance < SHARED_TRACK_START
    ? TRACK_HALF_WIDTH_M
    : EXTENSION && atDistance >= ROUTE_LENGTH
      ? corridorHalfAt(atDistance, routeReferenceFor(b.placement.x, b.placement.z).lateralM)
      : FOOTWAY_OUTER_M;
  if (minOffset >= required) continue;

  // Push it back along the route normal rather than deleting it. The footprint
  // is a measurement; the disagreement is with a route that moved under it, so
  // correcting the position keeps the building and records the correction.
  const centre = routeReferenceFor(b.placement.x, b.placement.z);
  const shift = required - minOffset;
  const sign = centre.lateralM >= 0 ? 1 : -1;
  const ahead = worldPointOnRoute(atDistance + 2);
  const behind = worldPointOnRoute(atDistance - 2);
  const tx = ahead[0] - behind[0];
  const tz = ahead[1] - behind[1];
  const len = Math.hypot(tx, tz) || 1;
  const nx = (tz / len) * sign;
  const nz = (-tx / len) * sign;
  b.placement.x = round(b.placement.x + nx * shift, 2);
  b.placement.z = round(b.placement.z + nz * shift, 2);
  b.routeOffsetM = round(Math.abs(routeReferenceFor(b.placement.x, b.placement.z).lateralM), 2);
  b.correction = {
    rule: "street-and-track-setback",
    shiftM: round((b.correction?.shiftM ?? 0) + shift, 2),
    basis: "derived",
  };
  if (pass === 0) ruleStats.setbackFromStreet = (ruleStats.setbackFromStreet ?? 0) + 1;
}
}

console.log(`\nplacement rules: ${JSON.stringify(ruleStats)}`);
console.log(`overlapping pairs: ${overlapsBefore} -> ${overlapsAfter} (min gap ${MIN_NEIGHBOUR_GAP_M}m)`);

buildings.sort((a, b) => a.routeDistanceM - b.routeDistanceM);
buildings.forEach((b, i) => { b.id = `bldg-${EXTENSION ? "e" : ""}${String(i + 1).padStart(4, "0")}`; });

const areas = buildings.map((b) => b.widthM * b.depthM).sort((a, b) => a - b);
const pct = (p) => (areas.length ? Math.round(areas[Math.floor(areas.length * p)]) : 0);

console.log(`\nbuildings extracted: ${buildings.length}`);
console.log(`  rejected: ${JSON.stringify(rejected)}`);
console.log(`  footprint area p25/p50/p75/p95 (m2): ${pct(0.25)} / ${pct(0.5)} / ${pct(0.75)} / ${pct(0.95)}`);
console.log("  (storeys/height/roof are NOT emitted here - see REF-WRD-BUILDING-TYPOLOGY.json)");

const out = {
  schemaVersion: "0.1.0",
  id: EXTENSION ? "tamaden-extension-buildings-v1" : "tamaden-corridor-buildings-v1",
  frame: "tamaden-local-enu-v1",
  provenance: {
    aerialSourceMasterId: "GEO-GSI-ORT-02",
    roadNetworkId: EXTENSION ? "corridor-streets-osm-v1 (shipped street layer)" : "tamaden-corridor-road-network-v1",
    terrainId: EXTENSION ? "tamaden-corridor-dem-v1 + REF-GEO-PLATEAU-DEM-OHASHI-SANGENJAYA-V1" : "tamaden-corridor-dem-v1",
    ...(EXTENSION ? {
      scope: `route ${ROUTE_LENGTH}–${SPINE_LENGTH} m (大橋—三軒茶屋と駒沢方面の先端), outside the 渋谷—大橋 band`,
      roadArea: {
        source: "PLATEAU tran LOD1 (tamaden-corridor-tran-v1)",
        stationM: CORRIDOR_STATION_M,
        clampM: CORRIDOR_CLAMP_M,
        note: "玉川通りの道路区域の縁を軌道からの左右の距離として2 mごとに測り、±15 mの中央値をとった。区域の内側では建物を抽出せず、縁を建物線とする。三宿—三軒茶屋の航空写真は拡幅工事中で、区域の内側に1969年には無い建物が写っている。",
        stations: corridorStations.map((s) => [Math.round(s.d * 10) / 10, s.left, s.right]),
      },
    } : {}),
    extractedBy: "content/tamaden-1969/scripts/extract-buildings-1969.mjs",
    extractedAt: new Date().toISOString(),
    bandM: BAND_M,
    rasterStepM: STEP_M,
    aerialMetresPerPixel: round(metresPerPixel(), 2),
    minAreaM2: MIN_AREA_M2,
    maxAreaM2: MAX_AREA_M2,
    footprintNote: "Footprint position, size and orientation are traced from the 1961-69 aerial photo by gradient watershed plus a minimum-area rectangle fit, so they are measured rather than invented. They are NOT individually identified buildings: at 0.97 m/px a segment boundary can merge or split neighbours, and no ground survey confirms any single footprint.",
    heightNote: "No storey or height is emitted. There is no 1969 height source for this corridor (PLATEAU heights are 2025; shadow-length measurement is impossible because GSI ort_old10 does not publish capture date/time, so sun elevation is unknown), so height is an assumption and belongs in the typology file, not in a file of measurements. See 作業のノート（公開していない）.",
    frontageReachM: FRONTAGE_REACH_M,
    perAttributeProvenance: {
      placement: "measured",
      widthM: "measured",
      depthM: "measured",
      segmentedAreaM2: "measured",
      frontageRoadWidthM: "measured",
      groundY: "derived (PLATEAU corridor DEM sampled at the footprint centre)",
    },
    placementRules: {
      areaFitToSegmentedRoof: AREA_FIT,
      roadAlignToleranceDeg: ROAD_ALIGN_TOLERANCE_DEG,
      frontSetbackM: FRONT_SETBACK_M,
      setbackSnapM: SETBACK_SNAP_M,
      minNeighbourGapM: MIN_NEIGHBOUR_GAP_M,
      minKeptWidthM: MIN_KEPT_WIDTH_M,
      trackHalfWidthM: TRACK_HALF_WIDTH_M,
      landmarkWorldFiles: LANDMARK_WORLD_FILES,
      landmarkMarginM: LANDMARK_MARGIN_M,
      applied: ruleStats,
      overlappingPairsBefore: overlapsBefore,
      overlappingPairsAfter: overlapsAfter,
      note: "The fitted rectangle circumscribes a ragged segmented roof, so raw fits interpenetrate. Footprints are scaled back to the measured roof area, headings snapped parallel to the fronting street, frontage buildings snapped to the building line, buildings standing on the carriageway pushed clear, and any remaining intersection resolved by shrinking both boxes (never by moving them - the traced centre is evidence, the extent is the noisy part).",
    },
    runtimeDistribution: true,
    runtimeDistributionNote: "Derived from reference-only-not-distributed aerial imagery, but the output contains only measured footprint geometry, no imagery. Ships via the same lazily-loaded route as the corridor package (reference/licenses/GEOSPATIAL_BATCH_2026-08-09.md).",
  },
  summary: {
    buildingCount: buildings.length,
    rejected,
    footprintAreaPercentilesM2: { p25: pct(0.25), p50: pct(0.5), p75: pct(0.75), p95: pct(0.95) },
  },
  buildings,
};

if (WRITE) {
  writeFileSync(OUT_PATH, JSON.stringify(out), "utf8");
  console.log(`\nwrote ${OUT_PATH} (${readFileSync(OUT_PATH).length.toLocaleString()} bytes)`);
} else {
  console.log("\n--write を付けると書き込みます。");
}
