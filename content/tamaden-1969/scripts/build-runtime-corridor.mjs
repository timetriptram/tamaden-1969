// build the SHIPPABLE corridor package from the PLATEAU-derived working
// data, and measure it against the performance budget.
//
// The working artefacts under reference/geospatial-derived/ are authoring
// material and are deliberately not shippable: the DEM alone is 9.4 MB of raw
// TIN triangles and the road network carries per-edge evidence, provenance and
// review fields that the runtime has no use for. Shipping those would both
// blow the client budget and redistribute far more source geometry than the
// simulator needs.
//
// This script emits the minimum the runtime actually requires:
//   - a regular height grid over the corridor (not the source TIN)
//   - adopted road centrelines with width only (no evidence, no OSM fields,
//     no rejected edges)
// both already in the runtime frame, both attributed.
//
//   node content/tamaden-1969/scripts/build-runtime-corridor.mjs [--write]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { buildTerrainIndex, heightAtLenient } from "../runtime/terrainMesh.ts";
import { routeX, routeZ, elevationFor, BASE_ROUTE_LENGTH as ROUTE_LENGTH, SPINE_LENGTH, SHARED_TRACK_START as SHARED_TRACK_START_M } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { buildJunctionFaces, odblLicence } from "./lib/corridor-package.mjs";
import { carriagewayWidthProfile } from "./lib/approved-carriageway.mjs";
import { measuredCarriageway, roadAreaCentreAt, roadAreaCentreLateralAt } from "./lib/road-area-centre.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-dem-v1.json");
// the 大坂—三軒茶屋 band, cut by extract-plateau-dem-f03.mjs. Read with
// the corridor DEM as one TIN; where the two overlap they are the same source.
const EXTENSION_DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-dem-v1.json");
// the road layer's master. The PLATEAU skeleton
// (tamaden-corridor-road-network-v1.json) is no longer the source of shipped
// street geometry and stays only as authoring material.
const GRAPH_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json");
// The corridor's back streets have no photographic evidence of their surface at
// all, and they are 95% of the adopted network. The assumption is declared once,
// in an annotation, rather than being spread through the drawing code - see
// REF-WRD-MINOR-STREET-SURFACE.json and the inventory entry it answers.
const MINOR_STREET_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-MINOR-STREET-SURFACE.json");
// The 246 carriageway rebuilt off the traced route axis. Optional: without it
// the package still builds, it just ships the PLATEAU-positioned network as
// before. See reconstruct-246-mainline.mjs for why the arterial cannot come
// from the 2025 road surfaces the way the back streets can.
const CARRIAGEWAY_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-route-carriageway-v1.json");
// Collective Database split (approved 2026-08-25). Anything carrying OSM-derived
// content goes in its OWN distribution file with its own licence notice, so ODbL
// attaches to that file and not to the PLATEAU terrain, the aerial-traced
// buildings, the route, or the vehicle. ODbL 1.0 share-alike applies to a
// Derivative DATABASE - which a shipped coordinate/attribute file is - while a
// rendering made from it is a Produced Work and needs attribution only.
const OSM_LAYER_OUT_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-streets-osm-v1.json");
// public/ because this is the DISTRIBUTION artifact, not authored data. The
// app runs on Cloudflare Workers, where the runtime has no filesystem: only
// the ASSETS binding can serve a file, and only files under public/ reach it.
// Putting it here also keeps it out of the client chunk (areas/
// rendering-performance.md「配るデータの置き場所」).
const OUT_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-runtime-v1.json");
const WRITE = process.argv.includes("--write");

// 10 m grid. The corridor's real terrain varies smoothly at this scale (the
// integrated vertical profile needed a 32 m smoothing window to stay rideable),
// so a finer grid would cost bytes without carrying information.
const GRID_STEP_M = 10;

const dem = JSON.parse(readFileSync(DEM_PATH, "utf8"));
const graph = JSON.parse(readFileSync(GRAPH_PATH, "utf8"));
if (!graph.adoptionSummary) throw new Error("OSM road graph has no adoption. Run build-osm-road-graph -> measure-road-width -> adopt-osm-road-graph with --write.");
const minorStreet = JSON.parse(readFileSync(MINOR_STREET_PATH, "utf8"));
const standingWidthM = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/world/uemichi-ohashi-world-rec3.json"), "utf8")).surfaces.roadHalfWidthM * 2;
const carriageway = existsSync(CARRIAGEWAY_PATH) ? JSON.parse(readFileSync(CARRIAGEWAY_PATH, "utf8")) : null;
const extensionDem = JSON.parse(readFileSync(EXTENSION_DEM_PATH, "utf8"));
const terrain = buildTerrainIndex({ triangles: [...dem.triangles, ...extensionDem.triangles] });

// ---- height grid ----
// The corridor DEM's box, widened by whole grid steps to take in the extension
// band. Whole steps keep every node of the 渋谷—大橋 grid where it was, so its
// heights do not move; nodes outside both DEMs stay null (noData).
const baseBounds = dem.provenance.corridorBoundsM;
const extensionBounds = extensionDem.provenance.boundsM;
const widen = (from, to, sign) => sign * Math.max(0, Math.ceil((sign * (to - from)) / GRID_STEP_M)) * GRID_STEP_M;
const bounds = {
  minX: baseBounds.minX + widen(baseBounds.minX, extensionBounds.minX, -1),
  maxX: baseBounds.maxX + widen(baseBounds.maxX, extensionBounds.maxX, 1),
  minZ: baseBounds.minZ + widen(baseBounds.minZ, extensionBounds.minZ, -1),
  maxZ: baseBounds.maxZ + widen(baseBounds.maxZ, extensionBounds.maxZ, 1),
};
const cols = Math.ceil((bounds.maxX - bounds.minX) / GRID_STEP_M) + 1;
const rows = Math.ceil((bounds.maxZ - bounds.minZ) / GRID_STEP_M) + 1;
const heights = new Array(cols * rows);
let missing = 0;
for (let row = 0; row < rows; row += 1) {
  for (let col = 0; col < cols; col += 1) {
    const x = bounds.minX + col * GRID_STEP_M;
    const z = bounds.minZ + row * GRID_STEP_M;
    const height = heightAtLenient(terrain, x, z);
    if (height === null) missing += 1;
    // 5 cm quantisation: far finer than the source DEM's own accuracy, and it
    // roughly halves the gzipped size versus full float text.
    heights[row * cols + col] = height === null ? null : Math.round(height * 20) / 20;
  }
}
console.log(`height grid ${cols}x${rows} @${GRID_STEP_M}m (${cols * rows} samples, ${missing} outside DEM coverage)`);

// ---- 小さな穴を埋める ----
//
// PLATEAUのDEMは地表面で、**大きな構造物の下には点が無い**。回廊では大橋JCTの
// あたりに帯状の欠測があり、軌道から21 mのところで地形が抜けていた。
//
// 誤診を2つ捨てたうえでの結論である：(1)「目黒区のDEMが要る」——目黒区は
// 取得済みで最初から入っている。(2)「区界をまたぐmeshは区ごとに切ってある」
// ——実測すると `dem` も `bldg` も、そのmeshに掛かる区の**どのpackageにも同じ
// 全体が入っている**（53393584は目黒区85,069／世田谷区85,085三角形、範囲は
// どちらも lat 35.65000..35.65833 / lon 139.67500..139.68750 の全体）。
// 欠測は配布の切り方ではなく、**資料そのものの穴**である。
//
// したがって埋めるしかない。周囲の実測から距離の逆数で重み付けして埋め、
// **`FILL_RADIUS_CELLS` セルより遠い穴は埋めない**——資料が無い場所を作らない
// ため。埋めた点は測量値ではないので数を記録し、パッケージの来歴へ書く。
const FILL_RADIUS_CELLS = 3;
let filled = 0;
{
  const source = heights.slice();
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const index = row * cols + col;
      if (source[index] !== null && source[index] !== undefined) continue;
      let weight = 0;
      let sum = 0;
      for (let dr = -FILL_RADIUS_CELLS; dr <= FILL_RADIUS_CELLS; dr += 1) {
        for (let dc = -FILL_RADIUS_CELLS; dc <= FILL_RADIUS_CELLS; dc += 1) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
          const value = source[r * cols + c];
          if (value === null || value === undefined) continue;
          const distance = Math.hypot(dr, dc);
          if (distance > FILL_RADIUS_CELLS) continue;
          const w = 1 / distance;
          weight += w;
          sum += value * w;
        }
      }
      // 4点未満で埋めない。1点の外挿は「測ったふり」になる。
      if (weight === 0 || sum === 0) continue;
      let known = 0;
      for (let dr = -1; dr <= 1; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          const r = row + dr;
          const c = col + dc;
          if (r < 0 || c < 0 || r >= rows || c >= cols) continue;
          const value = source[r * cols + c];
          if (value !== null && value !== undefined) known += 1;
        }
      }
      if (known < 3) continue;
      heights[index] = Math.round((sum / weight) * 20) / 20;
      filled += 1;
    }
  }
}
console.log(`  filled ${filled} no-data samples from within ${FILL_RADIUS_CELLS} cells (${missing - filled} left as no-data)`);

// ---- reconcile the grid with the line's own formation ----
//
// The tramway and its road are engineered surfaces: the carriageway is built
// level across, and the rails sit in it. The DEM is 2025 ground, sampled
// independently and smoothed into the route's vertical profile with a 1.0 m
// RMS residual. Ship the two unreconciled and they disagree exactly where they
// are most visible — the terrain cuts through the road, or leaves a lip along
// its edge — because each is a different measurement of the same ground.
//
// Real earthworks resolve this by cutting the ground to the formation, so do
// the same: inside FULL_M of the centreline the grid takes the route's own
// surface height, then feathers back to the surveyed DEM by FEATHER_M. The
// feather is smoothstep so no crease is introduced at either edge.
//
// This runs here rather than in the browser because it is a 19,720 x 1,692
// nearest-point search, and because the result should be reviewable offline
// rather than recomputed per page load.
const FULL_M = 14;      // carriageway + footway: fully cut to the formation
const FEATHER_M = 40;   // batter back to surveyed ground
// The carriageway ribbon in TrainSimulator sits 0.18 m below the rails, so the
// ground has to be cut BELOW that, not to it. Cutting to exactly 0.18 made the
// terrain and the road coplanar: they z-fought, and which one won varied across
// the surface, which is what put light and dark islands across the carriageway.
// 0.30 leaves the road 0.12 m of cover, enough that no depth precision at this
// range can flip it, and far too little to see as a step at the kerb.
const ROAD_SURFACE_BELOW_RAIL_M = 0.30;

const routeSamples = [];
// The whole traced line: the formation is cut to 三軒茶屋 as well.
for (let d = 0; d <= SPINE_LENGTH; d += 2) routeSamples.push({ d, x: routeX(d), z: routeZ(d) });
// Where the route's profile is authored from records (渋谷: the terminal's 2nd
// floor and the 専用軌道 on its embankment) the track is not on the ground, so
// cutting the ground to it would lift the land beside the embankment by up to
// ~5 m. The shipped ground there was cut to the profile from before that span
// was authored, and the buildings and walls beside it stand on it.
// Until that ground is reviewed, keep the shipped heights there.
// The runtime lowers the ground under the 専用軌道 itself (corridorFabricLayer).
const offTheGround = (JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/routes/tamagawa-shibuya-ohashi-georeferenced.json"), "utf8"))
  .geometry.authoredVerticalSpans ?? []).map((span) => [span.pviM[0][0], span.pviM.at(-1)[0]]);
const shippedGrid = existsSync(OUT_PATH) ? JSON.parse(readFileSync(OUT_PATH, "utf8")).heightGrid : null;
const keepShipped = shippedGrid && shippedGrid.cols === cols && shippedGrid.rows === rows
  && Math.abs(shippedGrid.originX - bounds.minX) < 1e-6 && Math.abs(shippedGrid.originZ - bounds.minZ) < 1e-6;
if (!keepShipped) console.warn("WARNING: no shipped grid of the same shape — the ground beside the 渋谷 embankment is left as surveyed");

function nearestRoute(x, z) {
  let best = Infinity;
  let bestD = 0;
  for (const sample of routeSamples) {
    const distance = (x - sample.x) ** 2 + (z - sample.z) ** 2;
    if (distance < best) { best = distance; bestD = sample.d; }
  }
  return { distanceM: Math.sqrt(best), routeDistanceM: bestD };
}

let cut = 0;
let maxRaise = 0;
let maxLower = 0;
for (let row = 0; row < rows; row += 1) {
  for (let col = 0; col < cols; col += 1) {
    const index = row * cols + col;
    const surveyed = heights[index];
    if (surveyed === null) continue;
    const x = bounds.minX + col * GRID_STEP_M;
    const z = bounds.minZ + row * GRID_STEP_M;
    const near = nearestRoute(x, z);
    if (near.distanceM >= FEATHER_M) continue;
    if (offTheGround.some(([from, to]) => near.routeDistanceM >= from && near.routeDistanceM <= to)) {
      if (keepShipped) heights[index] = shippedGrid.heightsM[index];
      continue;
    }
    const formation = elevationFor(near.routeDistanceM) - ROAD_SURFACE_BELOW_RAIL_M;
    const t = near.distanceM <= FULL_M
      ? 0
      : (near.distanceM - FULL_M) / (FEATHER_M - FULL_M);
    const blend = t * t * (3 - 2 * t); // smoothstep: 0 at the formation, 1 at surveyed ground
    const height = formation * (1 - blend) + surveyed * blend;
    const delta = height - surveyed;
    if (delta > maxRaise) maxRaise = delta;
    if (delta < maxLower) maxLower = delta;
    heights[index] = Math.round(height * 20) / 20;
    cut += 1;
  }
}
console.log(`formation cut: ${cut} samples within ${FEATHER_M}m of the line adjusted (raise max ${maxRaise.toFixed(2)}m, lower max ${Math.abs(maxLower).toFixed(2)}m)`);

// ---- the road network, from the OSM graph ----
// The shipped streets no longer come from skeletonising PLATEAU road surfaces.
// They are the adopted edges of REF-GEO-OSM-ROAD-GRAPH-V1: OSM's own lines and,
// crucially, OSM's own node sharing, so the corridor ships a GRAPH and the
// renderer can build a junction as a surface instead of butting two strips of
// tarmac against each other.
//
// The route-relative carriageway is still built for the section beyond 上通,
// which has not been converted yet, so `mainline` survives below. Within
// 0-661 m the tram's street is now an ordinary edge of this network.
const buildingsForPiercing = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json"), "utf8")).buildings;
const adoptedEdges = graph.edges.filter((edge) => edge.adoption.status === "adopted");
// ---- a width nobody measured comes from the street's own kind (2026-10-29) ----
//
// An edge with nothing paved under it in PLATEAU has no measured width. It used
// to be drawn at the one minor-street width the annotation declares, 8 m, for
// every kind of street. Measured in this corridor the alleys (service=alley)
// run 3.1 m at the median and residential streets 4.5 m (the build prints the
// table), so 686 of them were drawn at twice or more the width of their kind - which is most of why the
// back streets read as roads rather than as the lanes between houses.
//
// So the fallback is the median MEASURED width of the same kind (highway plus
// the service subtype) in this corridor, then of the same highway value, then
// the declared minor-street width. Still an assumption - `widthBasis` says so -
// but one taken from this corridor's own streets of that kind.
const kindKeyOf = (edge) => `${edge.osmKind}${edge.attributes?.service ? `/${edge.attributes.service}` : ""}`;
const isMeasuredEdge = (edge) => typeof edge.widthM === "number" && edge.widthBasis === "median-of-perpendicular-plateau-surface-crossings";
const medianOf = (values) => { const v = [...values].sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const KIND_MIN_SAMPLES = 10;
const kindWidths = new Map();
const highwayWidths = new Map();
for (const edge of adoptedEdges) {
  if (!isMeasuredEdge(edge)) continue;
  for (const [map, key] of [[kindWidths, kindKeyOf(edge)], [highwayWidths, edge.osmKind]]) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(edge.widthM);
  }
}
// Minor kinds only. An arterial's width feeds the divided-arterial rules below
// (which outer carriageway was a 1969 street), and giving unmeasured arterials
// their kind median instead of 8 m changed those decisions: nine fewer outer
// carriageways were dropped and one at route 1242 m came back over three 1969
// houses. Arterials keep the declared width here and are evened out by the
// run stage afterwards.
const KIND_DEFAULT_KINDS = new Set(["residential", "unclassified", "service", "living_street"]);
const kindDefaultOf = (edge) => {
  if (!KIND_DEFAULT_KINDS.has(edge.osmKind)) return { widthM: minorStreet.assumption.widthThresholdM, basis: "unmeasured" };
  for (const [map, key, basis] of [[kindWidths, kindKeyOf(edge), "kind"], [highwayWidths, edge.osmKind, "highway"]]) {
    const values = map.get(key) ?? [];
    if (values.length >= KIND_MIN_SAMPLES) return { widthM: Math.round(medianOf(values) * 100) / 100, basis: `unmeasured+${basis}-median-of-corridor-measurements` };
  }
  return { widthM: minorStreet.assumption.widthThresholdM, basis: "unmeasured" };
};
const kindDefaultReport = Object.fromEntries([...kindWidths].filter(([k, v]) => v.length >= KIND_MIN_SAMPLES && KIND_DEFAULT_KINDS.has(k.split("/")[0])).map(([k, v]) => [k, { medianM: medianOf(v), samples: v.length }]));
// Widths that are not a measurement of this street: the kind default above,
// the lane count, and PLATEAU readings already flagged as implausible. The run
// stage below lets these take the street's measured width.
const weakWidth = new WeakSet();
const roads = [];
for (const edge of adoptedEdges) {
  const measured = isMeasuredEdge(edge);
  const fallback = measured || typeof edge.widthM === "number" ? null : kindDefaultOf(edge);
  const widthM = measured ? edge.widthM : (typeof edge.widthM === "number" ? edge.widthM : fallback.widthM);
  roads.push({
    id: edge.id,
    startNode: edge.startNode,
    endNode: edge.endNode,
    polyline: edge.polyline,
    widthM,
    widthBasis: measured ? "plateau-surface-measured" : (fallback?.basis ?? edge.widthBasis ?? "declared"),
    surface: widthM <= minorStreet.assumption.widthThresholdM ? minorStreet.assumption.surface : "arterial-asphalt",
    // `assumed` (the tag filter let it through, on the standing persistence
    // assumption) or `verified` (a reviewer checked it against the 1961-69
    // aerial). Two levels only, since the 1965-68 sheet was removed and
    // with it the REC-2/REC-3 split it used to supply.
    level: edge.adoption.level ?? "assumed",
    // OSM's, and the reason the whole road layer is the ODbL file.
    name: edge.attributes.name ?? null,
    ref: edge.attributes.ref ?? null,
    osmKind: edge.osmKind,
    oneway: edge.attributes.oneway === "yes" ? true : undefined,
  });
}
for (const road of roads) if (!/^plateau-surface-measured$/.test(road.widthBasis)) weakWidth.add(road);
console.log(`kind defaults for unmeasured widths: ${Object.entries(kindDefaultReport).map(([k, v]) => `${k} ${v.medianM} m (${v.samples})`).join(", ")}`);
const measuredCount = roads.filter((r) => r.widthBasis === "plateau-surface-measured").length;
console.log(`road network: ${roads.length} adopted edges (${measuredCount} with a measured width, ${roads.length - measuredCount} from the kind default, the lane count or a flagged reading)`);

// ---- roads do not yield to buildings ----------------------------------
//
// What used to be here: a road's half-width was clipped until it cleared the
// aerial-traced 1969 footprints, on the reasoning that a footprint is measured
// while a road's width is a 2025 assumption.
//
// The principle was right and it was applied to the wrong axis. Measured
// 2026-08-27, the 1961-69 orthophoto's own registration in this frame is off by
// 4-13 m and the best shift REVERSES SIGN between regions, so a traced
// footprint's ABSOLUTE POSITION carries that error - while an OSM way's
// vertices are internally consistent to a tenth of a metre. The lower-precision
// raster trace was overwriting the higher-precision vector.
//
// It also failed on its own terms. Because the clip shrank the whole road to
// clear its single worst conflict, one building intruding at one point collapsed
// an entire arterial: 32 of the 179 roads measured at 10 m or more shipped at
// less than half that, most at the 4 m floor - 道玄坂 34.25 -> 4 m, 神宮通り
// 24.69 -> 4, 旧大山街道 24.56 -> 4. That is what read in plan as the main
// streets breaking up.
//
// Roads now keep their measured width. Buildings are fitted to the finished
// network instead - same size, same orientation, position adjusted - by
// fit-buildings-to-roads.mjs.


// ---- the tram's own street, generated from the track ------------------
//
// For 玉川通り this is the only source that knows 1969.
//
// OSM draws it as it is today: 84 ways, every one `oneway=true`, a carriageway
// per direction with the central reservation the Shuto Expressway's piers stand
// in. Three separate rules were written to fold that back into one 1969 street
// and all three broke differently - the fill cascaded outward through the slip
// roads to a 56 m cross-section; holding back left the tram axis bare; and the
// reviewer's 22.02 m, being declared for the STREET but applied per WAY, landed
// on both carriageways at once and produced two 22 m roads side by side. That
// last one is what the 2026-08-27 full-corridor review saw as "a post-war
// divided highway shown in 1969".
//
// The tram axis is the way out. It is traced from the 1961-69 aerial, so unlike
// everything else in the road layer it is a measurement WITH A 1969 DATE, and
// on shared track the tram ran in the street - so the axis is the best evidence
// of where that street's centre was. OSM can only ever describe the road that
// replaced it.
//
// Scope is deliberately narrow (approved 2026-08-27): 玉川通り from the mouth of
// 国道246号, just past 上通, to the end. 道玄坂 below that sits well on the
// photograph and keeps its measured OSM geometry, including its real taper from
// 18 m at the bottom to 21 m at the top.
//
// Centreline measured, width declared. The two are different claims and the
// record keeps them apart. Past 上通 the widened road is not centred on the
// tram at all (author, 2026-12-24): there both kerbs were measured and the
// carriageway is what lies between them (road-area-centre.mjs).
const GENERATED_STEP_M = 4;
const round2 = (v) => Math.round(v * 100) / 100;
const constants = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json"), "utf8"));
const generatedSpec = constants.generatedCarriageway ?? { runs: [] };
// 玉川通り itself starts later than the first run: beside 上通 the run is still 道玄坂, and the 246 mainline
// 150 m to the south projects onto that stretch without being replaced by it.
const TAMAGAWA_FROM_M = Math.min(...(generatedSpec.runs ?? []).filter((run) => run.ref).map((run) => run.fromM));
const trackOffsetM = constants.constants.trackCentreOffsetFromStreetCentreM?.value ?? 0;
const GENERATED_FROM_M = Math.min(...(generatedSpec.runs ?? []).map((run) => run.fromM));
const measuredRoad = measuredCarriageway();
const MEASURED_PIECE_POINTS = 5;
/** The width between the two measured kerbs at a point on the carriageway's centreline. */
const measuredWidthAt = ([x, z]) => {
  let best = { d2: Infinity, widthM: 0 };
  for (let i = 1; i < measuredRoad.length; i += 1) {
    const [a, b] = [measuredRoad[i - 1], measuredRoad[i]];
    const [dx, dz] = [b.x - a.x, b.z - a.z];
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
    const d2 = (a.x + dx * t - x) ** 2 + (a.z + dz * t - z) ** 2;
    if (d2 < best.d2) best = { d2, widthM: a.widthM + (b.widthM - a.widthM) * t };
  }
  return round2(best.widthM);
};
const generatedRoads = [];
for (const [runIndex, run] of (generatedSpec.runs ?? []).entries()) {
  const from = Math.max(run.fromM, GENERATED_FROM_M);
  const to = Math.min(run.toM, SPINE_LENGTH);
  if (to - from < GENERATED_STEP_M) continue;
  if (run.kerbs) {
    // A road has one width, or eases between two, so the measured stretch is a
    // chain of short pieces that share their nodes.
    const nearest = (m) => measuredRoad.reduce((best, p, i) => (Math.abs(p.distanceM - m) < Math.abs(measuredRoad[best].distanceM - m) ? i : best), 0);
    const [first, end] = [nearest(run.fromM), nearest(run.toM)];
    for (let i = first, k = 0; i < end; i += MEASURED_PIECE_POINTS, k += 1) {
      const piece = measuredRoad.slice(i, Math.min(end, i + MEASURED_PIECE_POINTS) + 1);
      const last = i + MEASURED_PIECE_POINTS >= end;
      const next = generatedSpec.runs[runIndex + 1];
      generatedRoads.push({
        id: `route-carriageway-${runIndex}k${k}`,
        startNode: `road-ngen${runIndex}k${k}`,
        endNode: last && next ? `road-ngen${runIndex + 1}${next.kerbs ? "k0" : "a"}` : `road-ngen${runIndex}k${k + 1}`,
        polyline: piece.map(({ x, z }) => [round2(x), round2(z)]),
        widthM: round2(piece.reduce((sum, p) => sum + p.widthM, 0) / piece.length),
        ...(run.footwayWidthM ? { footwayWidthM: run.footwayWidthM } : {}),
        widthBasis: run.widthBasis,
        widthSpreadM: 0,
        surface: "arterial-asphalt",
        level: "verified",
        name: run.street ?? null,
        ref: run.ref ?? null,
        osmKind: "trunk",
        centrelineSource: "route-trace",
        fromKerbs: true,
      });
    }
    continue;
  }
  const polyline = [];
  for (let d = from; d <= to; d += GENERATED_STEP_M) {
    // The middle of the road area. It is the track axis itself until the
    // track leaves the middle at 三軒茶屋 (road-area-centre.mjs).
    const [cx, cz] = roadAreaCentreAt(d);
    if (trackOffsetM === 0) { polyline.push([round2(cx), round2(cz)]); continue; }
    // shift off the axis by the declared track-to-street-centre offset
    const ahead = { x: routeX(Math.min(SPINE_LENGTH, d + 0.5)), z: routeZ(Math.min(SPINE_LENGTH, d + 0.5)) };
    const behind = { x: routeX(Math.max(0, d - 0.5)), z: routeZ(Math.max(0, d - 0.5)) };
    const len = Math.hypot(ahead.x - behind.x, ahead.z - behind.z) || 1;
    polyline.push([round2(cx + (-(ahead.z - behind.z) / len) * trackOffsetM), round2(cz + ((ahead.x - behind.x) / len) * trackOffsetM)]);
  }
  if (generatedSpec.runs[runIndex - 1]?.kerbs) polyline[0] = [round2(measuredRoad.at(-1).x), round2(measuredRoad.at(-1).z)];
  const last = roadAreaCentreAt(to).map(round2);
  if (Math.hypot(last[0] - polyline.at(-1)[0], last[1] - polyline.at(-1)[1]) > 0.5) polyline.push(last);
  if (polyline.length < 2) continue;
  generatedRoads.push({
    id: `route-carriageway-${runIndex}`,
    startNode: `road-ngen${runIndex}a`,
    endNode: `road-ngen${runIndex}b`,
    polyline,
    widthM: run.widthM,
    ...(run.footwayWidthM ? { footwayWidthM: run.footwayWidthM } : {}),
    // The centreline is a 1969 measurement; the width is not. Downstream must
    // never collapse the two into "measured".
    widthBasis: run.widthBasis ?? "declared-by-review",
    widthSpreadM: 0,
    surface: "arterial-asphalt",
    level: "verified",
    name: run.street ?? null,
    ref: run.ref ?? null,
    osmKind: "trunk",
    centrelineSource: "route-trace",
    fromM: from,
    toM: to,
  });
}
// The OSM ways this replaces. Scoped by NAME as well as position: 山手通り has
// 13 ways running within 35 m of the axis for most of their length, and a purely
// geometric test would delete it.
let supersededOsm = 0;
if (generatedRoads.length) {
  const isTamagawa = (road) => road.ref === "246" || String(road.name ?? "").startsWith("玉川通り");
  // ...and, whatever it is called, anything lying INSIDE the generated
  // carriageway and pointing the same way. 道玄坂 does not stop at 道玄坂上 in
  // OSM: way w215956959 carries the name on past it and was running at
  // lateral +8 to +25 m for 30 m alongside the generated street, so the paved
  // band across the tram axis reached 42 m at route 670 m with ten traced 1969
  // buildings underneath it. Two streets cannot occupy the same tarmac.
  //
  // The heading test is what makes this safe to do without a name. 山手通り
  // crosses the axis at roughly a right angle, as does every other street that
  // merely meets 玉川通り; only a way sharing the carriageway runs along it.
  // The road drawn from its measured kerbs (上通の先) is wider than the rest and only for 400 m, so its width
  // counts where it is; taken as the widest anywhere, it removed a street beyond the end of the line.
  const declaredHalfM = Math.max(...generatedRoads.filter((r) => !r.fromKerbs).map((r) => r.widthM)) / 2;
  const measuredM = measuredRoad.map((p) => routeReferenceFor(p.x, p.z).distanceM);
  const [measuredFromM, measuredToM] = [Math.min(...measuredM), Math.max(...measuredM)];
  const generatedHalfAt = (distanceM, point) => (distanceM >= measuredFromM && distanceM <= measuredToM
    ? Math.max(declaredHalfM, measuredWidthAt(point) / 2) : declaredHalfM);
  // Distance from the middle of the carriageway. offsetM, not |lateralM|: past
  // the end of the line (the 駒沢 stub) a way straight ahead has no lateral
  // offset but is not in the carriageway.
  const offCarriagewayCentre = (ref) => ref.offsetM - Math.abs(ref.lateralM)
    + Math.abs(ref.lateralM - roadAreaCentreLateralAt(ref.distanceM));
  const runsInsideGenerated = (road) => {
    let along = 0;
    let total = 0;
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      total += len;
      const middle = [(ax + bx) / 2, (az + bz) / 2];
      const ref = routeReferenceFor(...middle);
      if (ref.distanceM < GENERATED_FROM_M - 20) continue;
      if (offCarriagewayCentre(ref) > generatedHalfAt(ref.distanceM, middle) + 6) continue;
      const d = ref.distanceM;
      const tx = routeX(d + 1) - routeX(d - 1);
      const tz = routeZ(d + 1) - routeZ(d - 1);
      const tl = Math.hypot(tx, tz) || 1;
      const cos = Math.abs(((bx - ax) * tx + (bz - az) * tz) / (len * tl));
      if (cos > Math.cos((30 * Math.PI) / 180)) along += len;
    }
    return total > 0 && along / total > 0.5 && along > 12;
  };
  const candidates = roads.filter((road) => {
    if (runsInsideGenerated(road)) return true;
    if (!isTamagawa(road)) return false;
    let along = 0;
    for (const [x, z] of road.polyline) {
      const ref = routeReferenceFor(x, z);
      if (ref.distanceM >= TAMAGAWA_FROM_M - 20 && offCarriagewayCentre(ref) < 35) along += 1;
    }
    return along / road.polyline.length > 0.6;
  });
  const removed = dropWithoutDisconnecting(candidates, "OSM 玉川通り superseded by the generated carriageway");
  supersededOsm = removed.length;
  // A superseded way the connectivity guard had to keep is a remnant, not the
  // street: the street is the generated carriageway now. Marking it stops the
  // review's street-wide 22.02 m being applied to it as well, which would put a
  // second 22 m band alongside the first - the very thing this stage exists to
  // remove. It keeps its own measured width, which is what a slip road was.
  // Everything of this street inside the generated range is a remnant now,
  // whether the connectivity guard kept it or the geometric test never picked
  // it up. Marking them all is what stops the later rules re-inflating them.
  //
  // Measured before this: a kept 玉川通り way had been widened to 29.39 m by the
  // median fill and another had taken the declared 22.02 m, so at route 1090 to
  // 1115 m the band containing the tram axis bulged to 35-49 m against the 22 m
  // either side of it - the "bump" the 2026-08-28 review asked about. The street
  // there is the generated carriageway; a remnant beside it is a slip road and
  // must keep the width it was measured at.
  for (const road of roads) {
    if (!isTamagawa(road) && !candidates.includes(road)) continue;
    const mid = road.polyline[Math.floor(road.polyline.length / 2)];
    const ref = routeReferenceFor(mid[0], mid[1]);
    if (ref.distanceM < (isTamagawa(road) ? TAMAGAWA_FROM_M : GENERATED_FROM_M) - 20) continue;
    if (removed.includes(road)) continue;
    road.supersededButKept = true;
    road.widthBasis = `${road.widthBasis}+remnant-of-a-street-now-generated-from-the-track`;
  }
  roads.push(...generatedRoads);
}
console.log(`generated carriageway: ${generatedRoads.length} run(s) swept off the traced tram axis from ${GENERATED_FROM_M} m (${generatedRoads.map((r) => `${r.name ?? r.ref} ${r.widthM}m`).join(", ") || "none"}); ${supersededOsm} OSM ways superseded`);

// ---- streets traced by hand off the 1961-69 aerial (2026-10-30) -------------
//
// Where OSM has no 1969 street at all - the 2025 station forecourts rebuilt
// over it - the review traces the centreline from the photograph instead
// (REF-WRD-AERIAL-TRACED-STREETS). The OSM ways that stood there are rejected
// in REF-WRD-OSM-ERA-OVERRIDES. Both ends are existing graph nodes, so the
// street joins the network there; anything meeting it on the way is joined by
// the weld below. Like the generated carriageway, its centreline is a 1969
// reading and its width a declared one, so no automatic rule may move either.
const TRACED_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-AERIAL-TRACED-STREETS.json");
const tracedSpec = existsSync(TRACED_PATH) ? JSON.parse(readFileSync(TRACED_PATH, "utf8")).streets ?? [] : [];
for (const street of tracedSpec) {
  roads.push({
    id: `traced-${street.id}`,
    startNode: street.startNode,
    endNode: street.endNode,
    polyline: street.polyline.map(([x, z]) => [round2(x), round2(z)]),
    widthM: street.widthM,
    widthBasis: street.widthBasis ?? "aerial-traced",
    widthSpreadM: 0,
    widthDeclared: true,
    surface: street.widthM <= minorStreet.assumption.widthThresholdM ? minorStreet.assumption.surface : "arterial-asphalt",
    level: "verified",
    name: street.name ?? null,
    ref: null,
    osmKind: street.osmKind ?? "tertiary",
    centrelineSource: "aerial-trace",
  });
}
console.log(`aerial-traced streets: ${tracedSpec.length} (${tracedSpec.map((s) => `${s.id} ${s.widthM}m`).join(", ") || "none"})`);

// ---- widths a reviewer declared, street by street ---------------------------
//
// The person's road review. A street the review has ruled on takes the declared width
// for its whole length: the point of deciding at street level is that the
// street comes out continuous, so a per-way measurement must not survive
// alongside a per-street decision.
//
// The value is not promoted to a measurement. `widthBasis` says who declared it
// and when, and REF-WRD-OSM-ERA-OVERRIDES carries the reasoning.
const OVERRIDES_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-OSM-ERA-OVERRIDES.json");
const reviewed = existsSync(OVERRIDES_PATH) ? (JSON.parse(readFileSync(OVERRIDES_PATH, "utf8")).streets ?? {}) : {};
const streetKeyOfRoad = (road) => (road.ref ? `ref:${road.ref}` : road.name ? `name:${String(road.name).replace(/\(.*\)/, "").trim()}` : null);
let declaredWidths = 0;
for (const road of roads) {
  if (road.supersededButKept) continue;
  // A `*_link` is not the street. The 2026-08-27 review decided that a link is
  // not to be used for the through route's width; the same reasoning runs the
  // other way. w215956959 is a `tertiary_link` peeling away from 道玄坂上, and
  // giving it the street's declared 19 m spread the fork to 42 m across the
  // tram axis with ten traced 1969 buildings under the tarmac. It takes what it
  // was measured at here, and the rule below decides whether it earns more.
  if (road.osmKind?.endsWith("_link")) continue;
  // The carriageway generated off the track carries its own width, declared
  // run by run in REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS (2026-10-16: the 1962
  // cross-section, 30 m from 大坂 to 三軒茶屋). The street-wide decision for
  // ref:246 (22.02 m, 2026-08-27) is older and coarser; until 2026-10-16 it
  // silently overwrote every run. A run that declares its own basis keeps it.
  if (road.centrelineSource === "route-trace" && road.widthBasis !== "declared-by-review-2026-08-27") {
    road.widthDeclared = true;
    continue;
  }
  // `way:<osmId>` declares one way and comes before its street: 山手通り carries
  // one ref over 旧道, ramps and the 30 m carriageway, so a street-wide width
  // cannot say what one of them was.
  const wayId = /^road-w(\d+)-/.exec(road.id)?.[1];
  const decision = reviewed[`way:${wayId}`] ?? reviewed[streetKeyOfRoad(road) ?? ""];
  if (!decision || typeof decision.widthM !== "number") continue;
  road.widthM = decision.widthM;
  road.widthBasis = decision.widthBasis ?? "declared-by-review";
  // 1969年の道は、今の中心線の真ん中にあるとは限らない（世田谷通りは後の拡幅で北へ寄った）。
  // 中心の寄り（進む向きの左が＋）と歩道の幅も、線ごとに宣言できる。
  if (typeof decision.lateralOffsetM === "number") road.lateralOffsetM = decision.lateralOffsetM;
  if (typeof decision.footwayWidthM === "number") road.footwayWidthM = decision.footwayWidthM;
  road.widthSpreadM = 0;
  road.level = "verified";
  // A reviewer's decision is final for that street. Every automatic width rule
  // below asks this first - otherwise the turn-stub rule, the median fill or
  // the centre rule quietly overwrite it, which is how 246 came out at 27.47 m
  // after being declared 22.02 m.
  road.widthDeclared = true;
  declaredWidths += 1;
}
if (declaredWidths) console.log(`review decisions: ${declaredWidths} ways took a width declared for their street`);

// ---- a turn stub is not the street's width ----------------------------------
//
// OSM models a junction's turning movements as `*_link` ways, and the PLATEAU
// surface under one of those is the turn lane alone. Measured on the tram's own
// route, that produced a 15 m cliff: 道玄坂 runs 21.21 m up to 610 m, then
// 道玄坂(道玄坂上) - a `tertiary_link` stub - takes over at 620-630 m carrying
// 6.5 m, then 18.3 m resumes. The tram ran straight through; what it ran in was
// the street, not the turn lane.
//
// A `*_link` is modern junction geometry in the first place. In 1969 the ground
// it covers was part of the carriageway it belongs to, so it takes that
// carriageway's width: the length-weighted median of the street's THROUGH ways.
// Streets with no through way of their own are left alone - there is nothing to
// borrow from, and inventing a width for an orphan link would be worse than the
// stub.
const streetKeyOf = (road) => (road.ref ? `ref:${road.ref}` : road.name ? `name:${String(road.name).replace(/\(.*\)/, "").trim()}` : null);
const distanceToPolyline = (px, pz, polyline) => {
  let best = Infinity;
  for (let i = 1; i < polyline.length; i += 1) {
    const [ax, az] = polyline[i - 1];
    const [bx, bz] = polyline[i];
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    if (!l2) continue;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    best = Math.min(best, Math.hypot(px - (ax + dx * t), pz - (az + dz * t)));
  }
  return best;
};
const lengthOfRoad = (road) => road.polyline.reduce((t, p, i, a) => (i ? t + Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) : 0), 0);
let linkWidened = 0;
{
  const through = new Map();
  for (const road of roads) {
    if (road.osmKind?.endsWith("_link")) continue;
    const key = streetKeyOf(road);
    if (!key) continue;
    if (!through.has(key)) through.set(key, []);
    through.get(key).push({ value: road.widthM, weight: lengthOfRoad(road) });
  }
  const weightedMedian = (pairs) => {
    const sorted = [...pairs].sort((a, b) => a.value - b.value);
    const total = sorted.reduce((sum, p) => sum + p.weight, 0);
    if (!total) return null;
    let acc = 0;
    for (const p of sorted) { acc += p.weight; if (acc >= total / 2) return p.value; }
    return sorted.at(-1).value;
  };
  // ...but only where the link actually lies in that carriageway. The 道玄坂上
  // stub does: it sits on the street's own line and the tram ran through it. A
  // link that peels off to one side is a slip road onto somewhere else, and
  // widening it to the arterial paves whatever it passes over.
  const byStreet = new Map();
  for (const key of through.keys()) byStreet.set(key, []);
  for (const road of roads) {
    if (road.osmKind?.endsWith("_link")) continue;
    const key = streetKeyOf(road);
    if (key && byStreet.has(key)) byStreet.get(key).push(road);
  }
  const liesInCarriageway = (link, ways) => {
    let inside = 0;
    let total = 0;
    for (let i = 1; i < link.polyline.length; i += 1) {
      const [ax, az] = link.polyline[i - 1];
      const [bx, bz] = link.polyline[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      total += len;
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      if (ways.some((w) => distanceToPolyline(mx, mz, w.polyline) <= Math.max(1.2, w.widthM / 2))) inside += len;
    }
    return total > 0 && inside / total >= 0.6;
  };
  for (const road of roads) {
    if (road.widthDeclared || road.supersededButKept) continue;
    if (!road.osmKind?.endsWith("_link")) continue;
    const key = streetKeyOf(road);
    if (!key || !through.has(key)) continue;
    if (!liesInCarriageway(road, byStreet.get(key) ?? [])) continue;
    const w = weightedMedian(through.get(key));
    if (w === null || Math.abs(w - road.widthM) < 0.5) continue;
    road.widthM = Math.round(w * 100) / 100;
    road.widthBasis = `${road.widthBasis}+link-takes-its-street-width`;
    linkWidened += 1;
  }
}
console.log(`turn stubs: ${linkWidened} *_link ways given their own street's through width instead of the turn lane's`);

// ---- a divided arterial was one street in 1969 ----
//
// OSM draws 玉川通り the way it is today: a carriageway per direction, with
// slip roads outside them and a central reservation between. Measured across
// the tram axis, that leaves the model with two strips of tarmac either side of
// the line and about 20 m of nothing in the middle - at route 900 m, -16..-11
// and +10..+21. The tram runs down the gap. On the 1961-69 aerial the same
// stretch is one broad street.
//
// The central reservation, the slip roads and the separation are all of a piece
// with the expressway works: 首都高速3号線 (1971) stands on that median. Before
// them 国道246号 was a single undivided carriageway, which is what the tram ran
// in. So: where two carriageways of the SAME NAMED STREET run parallel within
// reach of each other, the ground between them was carriageway in 1969, and
// each of them grows to the midline to cover it.
//
// This is a declared assumption - "the central reservation is post-1969" -
// approved 2026-08-27, not a measurement. It is recorded as such on every road
// it touches. It is deliberately keyed on the street NAME: two different
// streets running parallel are two streets, and nothing is filled between them.
//
// Growing the band rather than merging the pair into a new centreline keeps the
// graph intact - same nodes, same junctions - so `lateralOffsetM` shifts a
// road's band off its own centreline and `widthM` covers outer kerb to midline.
// Guards, all of them added after the first attempt filled 272,513 m2 - a
// seventh of the whole corridor - by pairing any two same-named roads within
// 45 m, including a street and its own continuation on the far side of a block.
// A central reservation is narrow, it separates two ONE-WAY carriageways of an
// arterial, and there is nothing in it.
const MEDIAN_MAX_SEPARATION_M = 40;
const MEDIAN_PARALLEL_DEG = 20;
const MEDIAN_MAX_REACH_M = 12;
const MEDIAN_MAX_STREET_WIDTH_M = 30;
// `*_link` is deliberately absent. A slip road is not one carriageway of a
// divided arterial, so filling "its" central reservation is filling a gap that
// was never a reservation. Measured: including links let the fill take
// w215956959 - the tertiary_link peeling off 道玄坂上 - from its measured width
// out to 18.3 m, which put the fork back to 41 m across the tram axis after the
// declared-width fix had already narrowed it.
const MEDIAN_KINDS = new Set(["trunk", "primary", "secondary", "tertiary"]);
const streetKey = (road) => (road.ref ? `ref:${road.ref}` : road.name ? `name:${road.name.replace(/\(.*\)/, "").trim()}` : null);
function tangentOf(polyline) {
  const [ax, az] = polyline[0];
  const [bx, bz] = polyline[polyline.length - 1];
  const len = Math.hypot(bx - ax, bz - az) || 1;
  return [(bx - ax) / len, (bz - az) / len];
}
let medianFilled = 0;
let medianAmbiguous = 0;
let medianAreaM2 = 0;
{
  const groups = new Map();
  for (const road of roads) {
    const key = streetKey(road);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(road);
  }
  for (const [, group] of groups) {
    if (group.length < 2) continue;
    for (const road of group) {
      if (road.widthDeclared || road.supersededButKept) continue;
      if (!MEDIAN_KINDS.has(road.osmKind)) continue;
      const [tx, tz] = tangentOf(road.polyline);
      const mid = road.polyline[Math.floor(road.polyline.length / 2)];
      const half = Math.max(1.2, road.widthM / 2);
      let bestLeft = 0;
      let bestRight = 0;
      let partners = 0;
      const partnerOffsets = [];
      for (const other of group) {
        if (other === road) continue;
        if (other.supersededButKept) continue;
        if (!MEDIAN_KINDS.has(other.osmKind)) continue;
        // A divided arterial is one-way each way. Two-way pairs of the same
        // name are a street and its continuation, not two halves of one.
        if (!road.oneway || !other.oneway) continue;
        const [ox, oz] = tangentOf(other.polyline);
        const dot = Math.abs(tx * ox + tz * oz);
        if (dot < Math.cos((MEDIAN_PARALLEL_DEG * Math.PI) / 180)) continue;
        // signed perpendicular offset of the other road's nearest point
        let nearest = null;
        for (let i = 1; i < other.polyline.length; i += 1) {
          const [ax, az] = other.polyline[i - 1];
          const [bx, bz] = other.polyline[i];
          const dx = bx - ax;
          const dz = bz - az;
          const len2 = dx * dx + dz * dz;
          if (len2 === 0) continue;
          const t = Math.max(0, Math.min(1, ((mid[0] - ax) * dx + (mid[1] - az) * dz) / len2));
          const px = ax + dx * t;
          const pz = az + dz * t;
          const d = Math.hypot(mid[0] - px, mid[1] - pz);
          if (!nearest || d < nearest.d) nearest = { d, px, pz };
        }
        if (!nearest) continue;
        const sep = nearest.d;
        const otherHalf = Math.max(1.2, other.widthM / 2);
        // already touching, or too far to be the same street's other side
        if (sep <= half + otherHalf || sep > MEDIAN_MAX_SEPARATION_M) continue;
        if (sep / 2 - half > MEDIAN_MAX_REACH_M) continue;
        // Nothing may already be in the gap. If a third road runs down the
        // middle, this is not a central reservation.
        const midX = (mid[0] + nearest.px) / 2;
        const midZ = (mid[1] + nearest.pz) / 2;
        let occupied = false;
        for (const third of roads) {
          if (third === road || third === other) continue;
          const thirdHalf = Math.max(1.2, third.widthM / 2);
          for (let i = 1; i < third.polyline.length && !occupied; i += 1) {
            const [ax, az] = third.polyline[i - 1];
            const [bx, bz] = third.polyline[i];
            const dx = bx - ax;
            const dz = bz - az;
            const len2 = dx * dx + dz * dz;
            if (len2 === 0) continue;
            const t = Math.max(0, Math.min(1, ((midX - ax) * dx + (midZ - az) * dz) / len2));
            if (Math.hypot(midX - (ax + dx * t), midZ - (az + dz * t)) <= thirdHalf) occupied = true;
          }
          if (occupied) break;
        }
        if (occupied) continue;
        // which side is it on? +1 = left of the tangent
        const side = Math.sign((nearest.px - mid[0]) * -tz + (nearest.pz - mid[1]) * tx) || 1;
        const reach = sep / 2 - half; // from this road's kerb to the midline
        // The NEAREST partner on each side, not the farthest. Taking the max
        // let 玉川通り cascade outward through its own slip roads - main to
        // slip to frontage - and the cross-section came out 56 m wide against
        // the 25.7 m B12 measured on the axis. A central reservation is the gap
        // to the carriageway next to you.
        partners += 1;
        partnerOffsets.push({ other, signedOffset: side * sep });
        if (side > 0) bestLeft = bestLeft > 0 ? Math.min(bestLeft, reach) : reach;
        else bestRight = bestRight > 0 ? Math.min(bestRight, reach) : reach;
      }
      // Exactly one parallel partner is a divided road: two carriageways and
      // the reservation between them, which is the case this rule reconstructs.
      //
      // Three or more is the modern arrangement - two mains plus slip roads,
      // which is what 玉川通り has at 大坂. Filling every gap in that produced a
      // 43-51 m cross-section against the 25.7 m the reconstruction measured,
      // so it used to be left alone and reported. Reviewed 2026-08-27, the
      // decision is: **keep only the carriageway that fits the centre.**
      //
      // The reasoning is the one already accepted for the central reservation.
      // In 1969 国道246号 was one undivided street with no service roads beside
      // it; today's outer carriageways are the slip roads that came with the
      // expressway. Of a parallel group, the member nearest the group's centre
      // is the one standing where that single street ran - and it is the member
      // the tram axis runs along. The outer members are dropped rather than
      // widened, which is what "側道のない一本" means.
      if (partners > 1) {
        medianAmbiguous += 1;
        // Offsets are measured from THIS road, so the group's centre in that
        // frame is the mean of 0 (this road) and each partner's signed offset.
        const centre = partnerOffsets.reduce((sum, p) => sum + p.signedOffset, 0) / (partnerOffsets.length + 1);
        const ownDistance = Math.abs(centre);
        const nearestPartner = Math.min(...partnerOffsets.map((p) => Math.abs(p.signedOffset - centre)));
        if (ownDistance > nearestPartner) {
          // a partner sits closer to the centre; this one is an outer carriageway
          road.dropAsOuterCarriageway = true;
        } else {
          // this is the centre member: it becomes the street, spanning the group
          const extent = Math.max(...partnerOffsets.map((p) => Math.abs(p.signedOffset - centre))) + half;
          road.widthM = Math.min(MEDIAN_MAX_STREET_WIDTH_M, Math.round(extent * 2 * 100) / 100);
          road.lateralOffsetM = Math.round(centre * 100) / 100;
          road.widthBasis = `${road.widthBasis}+centre-carriageway-of-a-street-with-no-1969-service-roads`;
          medianFilled += 1;
        }
        continue;
      }
      if (bestLeft <= 0.5 && bestRight <= 0.5) continue;
      let newWidth = road.widthM + bestLeft + bestRight;
      // A declared ceiling. 国道246号's own reconstruction measured 25.7 m on
      // the axis (REF-GEO-ROUTE-CARRIAGEWAY-V1); nothing in this corridor was a
      // 40 m street in 1969, so the fill stops there rather than running on.
      if (newWidth > MEDIAN_MAX_STREET_WIDTH_M) {
        const scale = (MEDIAN_MAX_STREET_WIDTH_M - road.widthM) / (bestLeft + bestRight);
        if (scale <= 0) continue;
        bestLeft *= scale;
        bestRight *= scale;
        newWidth = MEDIAN_MAX_STREET_WIDTH_M;
      }
      road.lateralOffsetM = Math.round(((bestLeft - bestRight) / 2) * 100) / 100;
      medianAreaM2 += (bestLeft + bestRight) * road.polyline.reduce((sum, p, i, a) => (i ? sum + Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) : 0), 0);
      road.widthM = Math.round(newWidth * 100) / 100;
      road.widthBasis = `${road.widthBasis}+median-assumed-post-1969`;
      medianFilled += 1;
    }
  }
}
// ---- a road is never dropped if it is the only way through -----------------
//
// The centre rule and the later-road rule both delete streets, and both were
// measured doing collateral damage: after them the network fell from 10
// connected components to 13 and the largest held 86.7% instead of 92.4%, with
// two of the new islands sitting 3 m and 12 m from the tram axis.
//
// Deleting a road is a claim about 1969. Cutting the network in two is not - it
// is a side effect, and it is always wrong, because whatever those streets
// connected to they connected to it in 1969 as well. So a candidate is dropped
// only if the network still holds together without it.
//
// Applied one candidate at a time against the CURRENT survivors, not all at
// once: three roads can each be redundant on their own and jointly essential.
// Greedy, and therefore safe in the direction that matters.
function dropWithoutDisconnecting(candidates, label) {
  const kept = [];
  const dropped = [];
  for (const road of candidates) {
    const survivors = roads.filter((r) => r !== road && !dropped.includes(r));
    const adjacency = new Map();
    for (const r of survivors) {
      if (!adjacency.has(r.startNode)) adjacency.set(r.startNode, []);
      if (!adjacency.has(r.endNode)) adjacency.set(r.endNode, []);
      adjacency.get(r.startNode).push(r.endNode);
      adjacency.get(r.endNode).push(r.startNode);
    }
    const a = road.startNode;
    const b = road.endNode;
    // An end with nothing left on it is a stub disappearing, not a severed
    // connection - there is nothing on the far side to strand.
    const stillConnected = !adjacency.has(a) || !adjacency.has(b) || (() => {
      const seen = new Set([a]);
      const stack = [a];
      while (stack.length) {
        const here = stack.pop();
        if (here === b) return true;
        for (const next of adjacency.get(here) ?? []) if (!seen.has(next)) { seen.add(next); stack.push(next); }
      }
      return false;
    })();
    if (stillConnected) dropped.push(road); else kept.push(road);
  }
  for (const road of dropped) roads.splice(roads.indexOf(road), 1);
  if (kept.length) console.log(`  ${label}: ${kept.length} kept because dropping them would have cut the network in two`);
  return dropped;
}

const droppedOuter = roads.filter((r) => r.dropAsOuterCarriageway);
for (const road of droppedOuter) roads.splice(roads.indexOf(road), 1);
for (const road of roads) delete road.dropAsOuterCarriageway;
console.log(`outer carriageways dropped (no 1969 service roads): ${droppedOuter.length}`);
console.log(`divided arterials: ${medianFilled} carriageways grown to the midline of their own street (${Math.round(medianAreaM2)} m2 of central reservation treated as 1969 carriageway); ${medianAmbiguous} carriageways were in a group of three or more, resolved by the centre rule`);

// ---- a street that pierces many 1969 houses is a later road ----------------
//
// Reviewed 2026-08-27. A road running across house after house is not something
// a 1969 street plan contains; it is a road driven through a block afterwards,
// or a service road that came with a widening. The traced footprints are the
// measurement here, and they say so.
//
// This is NOT the clearance rule that was removed on 2026-08-27. That one narrowed a road
// until it cleared a footprint - the low-precision trace pushing the
// high-precision vector around - and it destroyed 32 arterials. This asks a
// different question with a different answer: not "how wide was this road" but
// "did this road exist at all". A road that crosses a dozen houses along its
// length is answered by the photograph, and the answer is no.
//
// The measure is deliberately COUNT-and-LENGTH, not fraction. Fraction alone
// puts a 6 m stub with one house on it at the top of the list, which is the
// aerial's 4-13 m registration error, not a finding. Piercing a dozen distinct
// buildings over tens of metres cannot be a registration error.
//
// Two protections, and they matter more than the rule:
//   - a road the tram runs on is never dropped. The tram had to run somewhere,
//     and 玉川通り and 道玄坂 pierce houses precisely because they were WIDENED -
//     the modern width covers 1969 frontage. That is a width question, already
//     answered by the review, not an existence question.
//   - a street a reviewer ruled on is never dropped.
//   - a NAMED street is never dropped. Measured, the rule caught 山手通り and
//     大橋通り alongside four unnamed ways, and those two pierce houses for the
//     same reason 玉川通り does: they were widened, and the modern width covers
//     1969 frontage. A street that carried a name is a street; whether it was
//     this wide is a different question and belongs to the review. Named
//     candidates are reported instead of dropped.
// ---- a street does not change width in the middle of a block ----------------
//
// The 2026-08-28 plan review pointed at a side street that necked down just
// before its junction and stopped short of the road it was meeting, and said
// what is obviously true of a real street: its width does not change, and
// certainly not right at a junction.
//
// Measured: of 297 continuous runs, 136 swing by 3 m or more along their own
// length - 31,008 m of street. The shape of the defect names its cause. Runs
// read 15.3 -> 6.5 -> 6.5 -> 6.5 -> 15.3, or 6.5 -> 19.72 -> 6.5, with the odd
// value on the SHORT ways next to junctions, and values of 3.25 m and 0.63 m
// that no street ever had. The PLATEAU road surface is cut up at junctions, so
// the fragment measured there is a fragment of the carriageway, not its width.
// The width is a property of the street; measuring it per way was the error.
//
// So the width is decided per RUN. A run is built by walking the graph and,
// at each node, continuing into the arm that deviates least - under 45 degrees,
// and within the same class of road - which is how a person reads which street
// they are still on. Every way in the run takes the run's length-weighted
// median.
//
// What this must not do is invent a widening nobody looked at. A short way
// snapping to the run it sits in is a measurement being repaired; a 150 m way
// doubling from 6.5 m to 15.3 m is a claim about 1969 that wants a photograph.
// So the automatic rule is bounded, and everything past the bound is reported
// for the aerial review instead of being applied.
const STROKE_MAX_DEFLECTION_DEG = 45;
const STROKE_LONG_WAY_M = 40;
const STROKE_LONG_WAY_MAX_CHANGE_M = 6;
const STROKE_REVIEW_SPREAD_M = 8;
const strokeReview = [];
let strokeUnified = 0;
{
  const classOf = (kind) => (/trunk|primary|secondary/.test(kind ?? "") ? "arterial"
    : /tertiary|unclassified/.test(kind ?? "") ? "local"
    : /residential|living/.test(kind ?? "") ? "residential" : "service");
  // A street traced off the aerial is a street of its own with a declared
  // width. Chained into the OSM street it meets end-on, it became that
  // street's anchor: 神宮通り 2.6 km north went from 24.69 m to its 11 m.
  const chainable = roads.filter((r) => r.startNode && r.endNode && r.centrelineSource !== "aerial-trace");
  const atNode = new Map();
  for (const road of chainable) {
    for (const n of [road.startNode, road.endNode]) {
      if (!atNode.has(n)) atNode.set(n, []);
      atNode.get(n).push(road);
    }
  }
  // unit vector pointing INTO the way, away from the node it is asked about
  const dirAt = (road, node) => {
    const P = road.polyline;
    const a = road.startNode === node ? P[0] : P[P.length - 1];
    const b = road.startNode === node ? P[1] : P[P.length - 2];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const away = (road, node) => (road.startNode === node ? road.endNode : road.startNode);
  const minCos = Math.cos((STROKE_MAX_DEFLECTION_DEG * Math.PI) / 180);
  const taken = new Set();
  const strokes = [];
  for (const seed of chainable) {
    if (taken.has(seed.id)) continue;
    taken.add(seed.id);
    const chain = [seed];
    for (const from of [seed.startNode, seed.endNode]) {
      let current = seed;
      let node = from;
      for (let guard = 0; guard < 400; guard += 1) {
        const arms = (atNode.get(node) ?? []).filter((r) => r !== current && !taken.has(r.id)
          && classOf(r.osmKind) === classOf(current.osmKind));
        if (!arms.length) break;
        const incoming = dirAt(current, node);
        let best = null;
        let bestCos = -2;
        for (const arm of arms) {
          const d = dirAt(arm, node);
          const cos = -(d[0] * incoming[0] + d[1] * incoming[1]);
          if (cos > bestCos) { bestCos = cos; best = arm; }
        }
        if (bestCos < minCos) break;
        taken.add(best.id);
        if (from === seed.startNode) chain.unshift(best); else chain.push(best);
        node = away(best, node);
        current = best;
      }
    }
    strokes.push(chain);
  }
  const weightedMedianOf = (chain) => {
    const sorted = chain.map((r) => ({ v: r.widthM, w: lengthOfRoad(r) })).sort((a, b) => a.v - b.v);
    const total = sorted.reduce((sum, p) => sum + p.w, 0);
    if (!total) return null;
    let acc = 0;
    for (const p of sorted) { acc += p.w; if (acc >= total / 2) return p.v; }
    return sorted.at(-1).v;
  };
  // 2026-10-29: the run decides from what is MEASURED. A width that is not a
  // measurement of this street (the kind default, a lane count, a reading
  // flagged implausible) used to vote in the median with the same weight as a
  // measurement, and a run holding a reviewer's width, the generated
  // carriageway or a `*_link` was skipped whole - which left 道玄坂上 at 19 m
  // on one side of a node and 6.5 m on the other. Now:
  //  - fixed widths (reviewer, route trace, `*_link`, remnant) never move, but
  //    they anchor the run;
  //  - a short measured way far off the run (more than OUTLIER_M or
  //    OUTLIER_SHARE of it) is a fragment of the carriageway measured at a
  //    junction or under a structure, and takes the run's width;
  //  - weak widths take the run's width;
  //  - the measured ways keep the old bounded rule.
  const OUTLIER_M = 3;
  const OUTLIER_SHARE = 0.4;
  const ANCHOR_MIN_M = 30;
  const ANCHOR_MIN_SHARE = 0.3;
  // A width an earlier rule decided is fixed too: the centre carriageway of a
  // street with no 1969 service roads is grown to the whole street on purpose
  // (山手通り route 1270 m, 30 m), and reading it as a measured fragment put it
  // back to 9.7 m, which opened an island and moved the kerb onto five houses.
  const DECIDED_BY_EARLIER_RULE = /centre-carriageway|median-assumed|link-takes-its-street-width|declared-by-review/;
  const fixedWidth = (r) => r.widthDeclared || r.centrelineSource === "route-trace" || r.osmKind?.endsWith("_link") || r.supersededButKept
    || DECIDED_BY_EARLIER_RULE.test(r.widthBasis ?? "");
  const weightedMedian = (list) => weightedMedianOf(list);
  for (const chain of strokes) {
    if (chain.length < 2) continue;
    const name = chain.find((r) => r.name)?.name ?? chain[0].osmKind;
    const runLength = chain.reduce((sum, r) => sum + lengthOfRoad(r), 0);
    const anchors = chain.filter((r) => !weakWidth.has(r) || fixedWidth(r));
    // A weak width follows the run only where the run is mostly evidence. One
    // short measured piece - a forecourt read as carriageway - must not pull a
    // whole service lane out to 16.5 m (route 343 m did, into three houses).
    const anchorLength = anchors.reduce((sum, r) => sum + lengthOfRoad(r), 0);
    const anchored = anchorLength >= Math.max(ANCHOR_MIN_M, ANCHOR_MIN_SHARE * runLength);
    let median = weightedMedian(anchors.length ? anchors : chain);
    if (median === null) continue;
    // Outliers among the measured, then the median again without them.
    // A short piece WIDER than its run is a junction mouth or a forecourt read as
    // carriageway, and goes back to the run. A NARROWER one is only put right
    // when it is implausibly narrow for its run (under OUTLIER_SHARE of it) -
    // the 3.25 m read on the bridge at 神泉 in a 13 m street. Widening a
    // plausible 11.8 m section of 神宮通り to 24.7 m ran it into a 1969 house,
    // and an absolute floor of 4 m widened 2.2 m alleys, which is what an alley
    // of the period was.
    const outliers = chain.filter((r) => !fixedWidth(r) && !weakWidth.has(r) && lengthOfRoad(r) < STROKE_LONG_WAY_M
      && (r.widthM > median
        ? r.widthM - median > Math.max(OUTLIER_M, OUTLIER_SHARE * median)
        : r.widthM < OUTLIER_SHARE * median));
    const trusted = anchors.filter((r) => !outliers.includes(r));
    if (outliers.length && trusted.length) median = weightedMedian(trusted) ?? median;
    const settle = (road, suffix) => {
      if (Math.abs(median - road.widthM) < 0.5) return;
      road.widthM = Math.round(median * 100) / 100;
      road.widthBasis = `${road.widthBasis}+${suffix}`;
      strokeUnified += 1;
    };
    for (const road of chain) {
      if (fixedWidth(road)) continue;
      if (weakWidth.has(road)) { if (anchored) settle(road, "width-taken-from-its-run"); continue; }
      if (outliers.includes(road)) { settle(road, "measured-fragment-replaced-by-its-run"); continue; }
    }
    const measured = trusted.filter((r) => !fixedWidth(r));
    const widths = trusted.map((r) => r.widthM);
    if (!measured.length || widths.length < 2) continue;
    const spread = Math.max(...widths) - Math.min(...widths);
    if (spread < 0.5) continue;
    if (spread >= STROKE_REVIEW_SPREAD_M) {
      // Too far apart to call. Something here is either a real change of street
      // or a bad measurement, and only the photograph can say which.
      strokeReview.push({ name, ways: chain.length, lengthM: Math.round(runLength), minM: Math.min(...widths), maxM: Math.max(...widths), medianM: median, reason: "spread-too-wide-for-an-automatic-median" });
      continue;
    }
    for (const road of measured) {
      const change = median - road.widthM;
      if (Math.abs(change) < 0.5) continue;
      if (lengthOfRoad(road) >= STROKE_LONG_WAY_M && Math.abs(change) > STROKE_LONG_WAY_MAX_CHANGE_M) {
        strokeReview.push({ name, id: road.id, ways: 1, lengthM: Math.round(lengthOfRoad(road)), minM: road.widthM, maxM: median, medianM: median, reason: "a-long-way-would-move-too-far-to-apply-unreviewed" });
        continue;
      }
      settle(road, "width-decided-per-continuous-run");
    }
  }
}
console.log(`continuous runs: ${strokeUnified} ways took their run's width instead of a per-way measurement; ${strokeReview.length} left for the aerial review`);
for (const r of strokeReview) {
  console.log(`   review ${String(r.name).padEnd(16)} ${String(r.lengthM).padStart(5)} m  ${r.minM}-${r.maxM} m (run median ${r.medianM} m) : ${r.reason}`);
}

const PIERCE_MIN_BUILDINGS = 6;
const PIERCE_MIN_LENGTH_M = 25;
let piercingDropped = 0;
const piercingReport = [];
// Traced 1969 footprints, binned once: the piercing rule below asks what a road
// runs over, and the weld stage asks whether a gap it wants to close has a house
// standing in it.
const BCELL = 20;
const bins = new Map();
const footprints = buildingsForPiercing.map(([x, z, headingHalf, w, d], index) => {
  const rad = (headingHalf * 0.5 * Math.PI) / 180;
  // Width axis (hx, hz) and depth axis (-hz, hx) in the runtime's basis
  // (buildBuildingMeshes). This was the mirror image until 2026-10-16.
  return { index, x: x / 100, z: z / 100, w: w / 100, d: d / 100, hx: -Math.cos(rad), hz: -Math.sin(rad) };
});
for (const f of footprints) {
  const reach = Math.hypot(f.w, f.d) / 2;
  for (let cx = Math.floor((f.x - reach) / BCELL); cx <= Math.floor((f.x + reach) / BCELL); cx += 1) {
    for (let cz = Math.floor((f.z - reach) / BCELL); cz <= Math.floor((f.z + reach) / BCELL); cz += 1) {
      const k = `${cx},${cz}`;
      if (!bins.has(k)) bins.set(k, []);
      bins.get(k).push(f);
    }
  }
}
const footprintAt = (x, z) => {
  for (const f of bins.get(`${Math.floor(x / BCELL)},${Math.floor(z / BCELL)}`) ?? []) {
    const dx = x - f.x;
    const dz = z - f.z;
    const lx = dx * f.hx + dz * f.hz;
    const lz = dx * -f.hz + dz * f.hx;
    if (Math.abs(lx) <= f.w / 2 && Math.abs(lz) <= f.d / 2) return f;
  }
  return null;
};
{
  const doomed = [];
  for (const road of roads) {
    if (road.level === "verified") continue;
    const half = Math.max(1.2, road.widthM / 2);
    const offset = road.lateralOffsetM ?? 0;
    // does the tram run on this one?
    let onAxis = false;
    for (const [x, z] of road.polyline) {
      if (routeReferenceFor(x, z).offsetM <= Math.max(6, half)) { onAxis = true; break; }
    }
    if (onAxis) continue;
    const pierced = new Set();
    let piercedM = 0;
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      const tx = (bx - ax) / len;
      const tz = (bz - az) / len;
      const ux = -tz;
      const uz = tx;
      for (let t = 0; t < len; t += 2) {
        const cx = ax + tx * t + ux * offset;
        const cz = az + tz * t + uz * offset;
        // count the sample only when a building covers the CARRIAGEWAY, not
        // when one merely touches its kerb
        let covered = 0;
        let n = 0;
        for (let o = -half + 0.5; o <= half - 0.5; o += Math.max(1, half / 3)) {
          n += 1;
          const f = footprintAt(cx + ux * o, cz + uz * o);
          if (f) { covered += 1; pierced.add(f.index); }
        }
        if (n && covered / n >= 0.5) piercedM += 2;
      }
    }
    if (pierced.size < PIERCE_MIN_BUILDINGS || piercedM < PIERCE_MIN_LENGTH_M) continue;
    const entry = {
      id: road.id, name: road.name ?? null, kind: road.osmKind,
      widthM: road.widthM, buildingsPierced: pierced.size, piercedLengthM: Math.round(piercedM),
    };
    if (road.name) {
      entry.action = "reported-not-dropped-because-it-is-a-named-street";
      road.piercesBuildings = pierced.size;
      piercingReport.push(entry);
      continue;
    }
    entry.action = "dropped";
    doomed.push(road);
    piercingReport.push(entry);
  }
  const actuallyDropped = dropWithoutDisconnecting(doomed, "later roads");
  for (const entry of piercingReport) {
    if (entry.action !== "dropped") continue;
    if (!actuallyDropped.some((r) => r.id === entry.id)) entry.action = "kept-it-is-the-only-connection";
  }
  piercingDropped = actuallyDropped.length;
}
console.log(`later roads: ${piercingDropped} streets dropped for crossing ${PIERCE_MIN_BUILDINGS}+ traced 1969 buildings over ${PIERCE_MIN_LENGTH_M}+ m (tram-axis and reviewer-decided streets exempt)`);
for (const p of piercingReport) console.log(`   ${p.action === "dropped" ? "DROP  " : "report"} ${p.id} ${(p.name ?? "(unnamed)")} ${p.kind} w=${p.widthM} : ${p.buildingsPierced} buildings, ${p.piercedLengthM} m`);

// ---- weld the ends the structure removal left hanging ----
//
// Rejecting bridges, underpasses and ramps (the 2026-08-26 switch to OSM, and the 2026-08-27 plan
// review that found 玉川通り's 1970s underpass drawn as surface tarmac for over
// a kilometre) is right, but it cuts the graph where those structures were the
// modelled connection. Measured straight afterwards: 48 streets ended at a free
// end lying 0 m from another street's carriageway - touching it on the ground,
// sharing no node, so no junction face was built and the pair read as two
// streets stopping beside each other.
//
// They do meet. 37 of the 48 removed structures have a surviving SURFACE way of
// the same street within 25 m, so what was deleted was a duplicate of a road
// that is still here, and the stub's continuation is that road. Welding is
// therefore recovering a connection the source states, not inventing one: the
// free end is snapped onto the road it already touches and that road is split
// there, so both share a node and the junction face follows.
//
// Tolerance was 4 m, which was too tight to be the whole rule. Measured after
// the 2026-08-28 review: 69 free ends stand 4 to 15 m short of a carriageway,
// which is what the reviewer saw as a side street that does not reach the road
// it obviously joins. A street that stops 10 m short of an arterial is not a
// cul-de-sac; it is a way that ends where the modern junction was rebuilt.
//
// Closing that distance does move geometry, so it is gated twice. The end has
// to be POINTING at the road it would join - within 30 degrees of the bearing
// to it - so a cul-de-sac lying alongside an arterial is not dragged into it.
// And nothing may stand in the gap: if a traced 1969 building occupies the
// ground the connection would cross, the connection did not exist in 1969 and
// the end stays where it is. Ends that fail either gate are reported.
const WELD_M = 15;
const WELD_DIRECT_FROM_M = 4;
const WELD_MAX_DEFLECTION_DEG = 30;
const weldRejected = [];
let welded = 0;
{
  const degree = new Map();
  for (const road of roads) {
    degree.set(road.startNode, (degree.get(road.startNode) ?? 0) + 1);
    degree.set(road.endNode, (degree.get(road.endNode) ?? 0) + 1);
  }
  const freeEnds = [];
  for (const road of roads) {
    if (degree.get(road.startNode) === 1) freeEnds.push({ road, end: "start", point: road.polyline[0] });
    if (degree.get(road.endNode) === 1) freeEnds.push({ road, end: "end", point: road.polyline[road.polyline.length - 1] });
  }
  let nextNode = 0;
  for (const { road, end, point } of freeEnds) {
    let nearest = null;
    let aligned = null;
    const P0 = road.polyline;
    const behind = end === "start" ? P0[1] : P0[P0.length - 2];
    const heading = [point[0] - behind[0], point[1] - behind[1]];
    const hl = Math.hypot(heading[0], heading[1]) || 1;
    const pointsAt = (from, to) => {
      const toward = [to[0] - from[0], to[1] - from[1]];
      const tl = Math.hypot(toward[0], toward[1]) || 1;
      return (heading[0] * toward[0] + heading[1] * toward[1]) / (hl * tl)
        >= Math.cos((WELD_MAX_DEFLECTION_DEG * Math.PI) / 180);
    };
    for (const target of roads) {
      if (target === road) continue;
      for (let i = 1; i < target.polyline.length; i += 1) {
        const [ax, az] = target.polyline[i - 1];
        const [bx, bz] = target.polyline[i];
        const dx = bx - ax;
        const dz = bz - az;
        const len2 = dx * dx + dz * dz;
        if (len2 === 0) continue;
        const t = Math.max(0, Math.min(1, ((point[0] - ax) * dx + (point[1] - az) * dz) / len2));
        const px = ax + dx * t;
        const pz = az + dz * t;
        const d = Math.hypot(point[0] - px, point[1] - pz);
        // Gate on the distance to the target's KERB, not to its centreline. A
        // side street that runs into the flank of a 20 m arterial has a free
        // end sitting inside that arterial's carriageway while being 10 m from
        // its centreline; gating on the centreline missed exactly those, which
        // are the most visible breaks. The weld itself still goes to the
        // centreline, because that is where OSM puts a junction node and where
        // the junction face has to be keyed.
        const gap = d - Math.max(1.2, target.widthM / 2);
        if (gap > WELD_M) continue;
        const candidate = { gap, d, target, i, t, px, pz };
        if (!nearest || gap < nearest.gap) nearest = candidate;
        // Aim is judged per candidate, not once on the winner. Picking the
        // closest road first and then asking whether the end points at it threw
        // away the right answer whenever a road ran ALONGSIDE the free end: the
        // parallel road 5 m to the side won on distance, failed the aim test,
        // and the arterial 9 m straight ahead - the one the street obviously
        // joins - was never considered. Measured, that rejected 55 of 66 ends.
        if (pointsAt(point, [px, pz]) && (!aligned || gap < aligned.gap)) aligned = candidate;
      }
    }
    // Under the old tolerance the nearest road is a road the end is already
    // touching, and no aim is asked of it. Past that, only a road the end aims
    // at will do.
    let best = nearest && nearest.gap <= WELD_DIRECT_FROM_M ? nearest : aligned;
    if (!best && nearest) {
      weldRejected.push({ id: road.id, name: road.name ?? road.osmKind, gapM: Math.round(nearest.gap * 10) / 10, reason: "the-end-points-at-nothing-within-reach" });
      continue;
    }
    if (!best) continue;
    if (best.gap > WELD_DIRECT_FROM_M) {
      // nothing may be standing in the gap
      const toward = [best.px - point[0], best.pz - point[1]];
      const steps = Math.max(2, Math.ceil(Math.hypot(toward[0], toward[1]) / 2));
      let blocked = null;
      for (let k = 0; k <= steps; k += 1) {
        const f = footprintAt(point[0] + (toward[0] * k) / steps, point[1] + (toward[1] * k) / steps);
        if (f) { blocked = f; break; }
      }
      if (blocked) {
        weldRejected.push({ id: road.id, name: road.name ?? road.osmKind, gapM: Math.round(best.gap * 10) / 10, reason: "a-traced-1969-building-stands-in-the-gap" });
        continue;
      }
    }
    // Snapping to a vertex the target already has keeps the geometry untouched;
    // otherwise the target gains one vertex at the projection point. Either way
    // the two now share a node id, which is what a junction face is keyed by.
    const nodeId = `road-nweld${nextNode += 1}`;
    const { target, i, t } = best;
    const lastIndex = target.polyline.length - 1;
    if (t <= 0.02 && i - 1 === 0) {
      // the free end meets the target's own start; adopt that node
      target.startNode = nodeId;
    } else if (t >= 0.98 && i === lastIndex) {
      target.endNode = nodeId;
    } else {
      // Split the target so both halves share the new node. A projection that
      // lands on an interior vertex splits there rather than duplicating it.
      const splitAt = t <= 0.02 ? i - 1 : t >= 0.98 ? i : null;
      const head = splitAt === null
        ? { ...target, polyline: [...target.polyline.slice(0, i), [best.px, best.pz]] }
        : { ...target, polyline: target.polyline.slice(0, splitAt + 1) };
      const tail = splitAt === null
        ? { ...target, polyline: [[best.px, best.pz], ...target.polyline.slice(i)] }
        : { ...target, polyline: target.polyline.slice(splitAt) };
      if (head.polyline.length < 2 || tail.polyline.length < 2) continue;
      head.id = `${target.id}w${nextNode}a`;
      head.endNode = nodeId;
      tail.id = `${target.id}w${nextNode}b`;
      tail.startNode = nodeId;
      const at = roads.indexOf(target);
      roads.splice(at, 1, head, tail);
      best.px = head.polyline[head.polyline.length - 1][0];
      best.pz = head.polyline[head.polyline.length - 1][1];
    }
    if (end === "start") { road.startNode = nodeId; road.polyline[0] = [best.px, best.pz]; }
    else { road.endNode = nodeId; road.polyline[road.polyline.length - 1] = [best.px, best.pz]; }
    welded += 1;
  }
}
console.log(`topology repair: welded ${welded} hanging street ends onto the carriageway they meet (tolerance ${WELD_M} m; past ${WELD_DIRECT_FROM_M} m the end must point at it over clear ground)`);
if (weldRejected.length) {
  const byReason = new Map();
  for (const r of weldRejected) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
  console.log(`   left unconnected: ${[...byReason].map(([k, v]) => `${v} ${k}`).join(", ")}`);
}

const nearestPointOnPolyline = (px, pz, polyline) => {
  let best = { d: Infinity, x: px, z: pz, index: 1 };
  for (let i = 1; i < polyline.length; i += 1) {
    const [ax, az] = polyline[i - 1];
    const [bx, bz] = polyline[i];
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz;
    if (!l2) continue;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    const qx = ax + dx * t;
    const qz = az + dz * t;
    const d = Math.hypot(px - qx, pz - qz);
    if (d < best.d) best = { d, x: qx, z: qz, index: i };
  }
  return best;
};

// Where a ray leaving `from` along `dir` first crosses a polyline, if it does so
// within `maxDistance`. Used to carry a street out on its own bearing rather
// than snapping it sideways to the nearest point on the road it is joining.
const rayMeetsPolyline = (from, dir, polyline, maxDistance) => {
  let best = null;
  for (let i = 1; i < polyline.length; i += 1) {
    const [ax, az] = polyline[i - 1];
    const [bx, bz] = polyline[i];
    const ex = bx - ax;
    const ez = bz - az;
    const denominator = dir[0] * ez - dir[1] * ex;
    if (Math.abs(denominator) < 1e-9) continue;
    const t = ((ax - from[0]) * ez - (az - from[1]) * ex) / denominator;
    // u は線分上の位置（0〜1）。from + dir·t = a + e·u を dir との外積で解くと
    // u = ((a − from) × dir) / (dir × e) で、分母は denominator そのもの。2026-10-28まで
    // 符号が逆（/ −denominator）で、本当に交わる区間の1つ後ろの区間を「交わった」と
    // 判定していた。本線をそこで切ると折れ線が接続点を行き過ぎて戻り、戻る区間の面が
    // 裏返って車道に三角形の穴が開いた（三宿 2,525 m など4か所）。
    const u = ((ax - from[0]) * dir[1] - (az - from[1]) * dir[0]) / denominator;
    if (t <= 0.01 || t > maxDistance || u < 0 || u > 1) continue;
    if (!best || t < best.distance) best = { distance: t, x: from[0] + dir[0] * t, z: from[1] + dir[1] * t, index: i };
  }
  return best;
};

// ---- side streets were drawn to the 2015 kerb, not the 1969 one -------------
//
// The 2026-08-28 review found side streets still stopping in mid-air beside the
// tram's street and named the cause exactly: the carriageway here is the 1969
// one, generated 22.02 m wide off the tram trace, while every street joining it
// comes from OSM and was surveyed against today's road - 玉川通り widened, with
// the Metropolitan Expressway above it. The side street ends where the modern
// kerb is. That kerb is 9 to 21 m further out than the 1969 kerb, so the street
// ends in open ground.
//
// Measured: 48 ends terminate outside the generated carriageway while still
// facing it - median 9.1 m short, worst 20.9 m. Only 5 are free ends; 43 share
// a node with another street, which is why the weld above never saw them. It
// looks only at ends with nothing else attached, and a junction of two side
// streets sitting one block off the arterial is not one of those.
//
// So the missing piece is added rather than the existing geometry dragged: a
// connector is laid from the node along the arm that faces the carriageway,
// out to where that arm's own line meets it. Extending the street on its own
// bearing is what "naturally" means here - snapping the node sideways onto the
// nearest point would bend a straight street into the arterial at an angle it
// never had. The carriageway is split at the meeting point, so a junction face
// follows like any other.
//
// The added stretch is reconstruction, not survey: `level` stays `assumed` and
// `widthBasis` says what was done. Nothing is added across a traced 1969
// building - if a house stands where the connection would run, the street did
// not run there.
const CONNECT_MAX_SHORTFALL_M = 25;
const CONNECT_MAX_REACH_M = 35;
const CONNECT_FALLBACK_DEFLECTION_DEG = 60;
let connectorsAdded = 0;
const connectorReport = [];
{
  const generated = roads.filter((r) => r.centrelineSource === "route-trace");
  const endsAtNode = new Map();
  for (const road of roads) {
    for (const [node, point, inward] of [
      [road.startNode, road.polyline[0], road.polyline[1]],
      [road.endNode, road.polyline[road.polyline.length - 1], road.polyline[road.polyline.length - 2]],
    ]) {
      if (!node || !point || !inward) continue;
      if (!endsAtNode.has(node)) endsAtNode.set(node, { point, arms: [] });
      endsAtNode.get(node).arms.push({ road, inward });
    }
  }
  let nextId = 0;
  for (const [node, { point, arms }] of endsAtNode) {
    if (arms.some(({ road }) => road.centrelineSource === "route-trace")) continue;
    // A remnant of the street the carriageway replaced is not a side street
    // waiting to be joined; it is the 2025 slip road left in place for
    // connectivity, and running a connector from it lays a second approach
    // beside the one already there.
    if (arms.every(({ road }) => road.supersededButKept)) continue;
    // the node has to be outside a generated carriageway but near one
    let host = null;
    for (const carriageway of generated) {
      const d = distanceToPolyline(point[0], point[1], carriageway.polyline);
      const shortfall = d - Math.max(1.2, carriageway.widthM / 2);
      if (shortfall <= 0.5 || shortfall > CONNECT_MAX_SHORTFALL_M) continue;
      if (!host || shortfall < host.shortfall) host = { carriageway, shortfall };
    }
    if (!host) continue;
    // the arm that faces the carriageway most directly leads the extension
    let lead = null;
    for (const { road, inward } of arms) {
      const heading = [point[0] - inward[0], point[1] - inward[1]];
      const hl = Math.hypot(heading[0], heading[1]);
      if (hl < 0.01) continue;
      const hit = rayMeetsPolyline(point, [heading[0] / hl, heading[1] / hl], host.carriageway.polyline, CONNECT_MAX_REACH_M);
      if (!hit) continue;
      if (!lead || hit.distance < lead.hit.distance) lead = { road, hit, dir: [heading[0] / hl, heading[1] / hl] };
    }
    if (!lead) {
      // A street meeting the arterial at a shallow angle sends its own bearing
      // running alongside the carriageway rather than into it, so the ray finds
      // nothing. Aim at the nearest point instead, but only if that lies within
      // CONNECT_FALLBACK_DEFLECTION_DEG of the way the street is already
      // heading: past that the "connection" would be a right-angle kink onto a
      // road the street was never pointing at.
      let facing = null;
      for (const { road, inward } of arms) {
        const heading = [point[0] - inward[0], point[1] - inward[1]];
        const hl = Math.hypot(heading[0], heading[1]);
        if (hl < 0.01) continue;
        const near = nearestPointOnPolyline(point[0], point[1], host.carriageway.polyline);
        const toward = [near.x - point[0], near.z - point[1]];
        const tl = Math.hypot(toward[0], toward[1]);
        if (tl < 0.01 || tl > CONNECT_MAX_REACH_M) continue;
        const cos = (heading[0] * toward[0] + heading[1] * toward[1]) / (hl * tl);
        if (cos < Math.cos((CONNECT_FALLBACK_DEFLECTION_DEG * Math.PI) / 180)) continue;
        if (!facing || cos > facing.cos) {
          facing = { cos, road, dir: [toward[0] / tl, toward[1] / tl], hit: { distance: tl, x: near.x, z: near.z, index: near.index } };
        }
      }
      if (!facing) {
        connectorReport.push({ node, reason: "no-arm-of-this-junction-runs-into-the-carriageway" });
        continue;
      }
      lead = facing;
    }
    let blocked = false;
    const steps = Math.max(2, Math.ceil(lead.hit.distance / 2));
    for (let k = 0; k <= steps; k += 1) {
      const t = (lead.hit.distance * k) / steps;
      if (footprintAt(point[0] + lead.dir[0] * t, point[1] + lead.dir[1] * t)) { blocked = true; break; }
    }
    if (blocked) {
      connectorReport.push({ node, reason: "a-traced-1969-building-stands-where-it-would-run" });
      continue;
    }
    // It has to go IN, not along. A connector whose run is much longer than the
    // distance it had to cover is glancing down the side of the carriageway,
    // and that is a slab of invented tarmac rather than the last few metres of
    // a street: measured before this guard, two came out 31 and 33 m long
    // lying nearly parallel to the tram axis.
    const straightIn = host.shortfall + Math.max(1.2, host.carriageway.widthM / 2) + 4;
    if (lead.hit.distance > straightIn) {
      connectorReport.push({ node, reason: "it-would-run-along-the-carriageway-rather-than-into-it" });
      continue;
    }
    const meetNode = `road-nconnect${nextId += 1}`;
    // split the carriageway so the connector lands on a node it shares
    const target = host.carriageway;
    const head = { ...target, polyline: [...target.polyline.slice(0, lead.hit.index), [lead.hit.x, lead.hit.z]] };
    const tail = { ...target, polyline: [[lead.hit.x, lead.hit.z], ...target.polyline.slice(lead.hit.index)] };
    if (head.polyline.length < 2 || tail.polyline.length < 2) continue;
    head.id = `${target.id}c${nextId}a`;
    head.endNode = meetNode;
    tail.id = `${target.id}c${nextId}b`;
    tail.startNode = meetNode;
    roads.splice(roads.indexOf(target), 1, head, tail);
    generated.splice(generated.indexOf(target), 1, head, tail);
    roads.push({
      ...lead.road,
      id: `road-connect${nextId}`,
      startNode: node,
      endNode: meetNode,
      polyline: [[round2(point[0]), round2(point[1])], [round2(lead.hit.x), round2(lead.hit.z)]],
      level: "assumed",
      lateralOffsetM: 0,
      widthBasis: `${lead.road.widthBasis}+extended-to-the-1969-carriageway`,
    });
    connectorsAdded += 1;
  }
}
console.log(`1969年の縁石まで: ${connectorsAdded} side-street ends carried out to the generated carriageway they were drawn short of (up to ${CONNECT_MAX_SHORTFALL_M} m)`);
if (connectorReport.length) {
  const byReason = new Map();
  for (const r of connectorReport) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
  console.log(`   not carried: ${[...byReason].map(([k, v]) => `${v} ${k}`).join(", ")}`);
}

// ---- join components that touch but do not meet ----------------------------
//
// The weld above only looks at FREE ENDS, and that misses the case that
// actually leaves islands: two sub-networks running past each other, touching
// mid-edge, with no dangling end at the point of contact. Measured after the
// centre rule, the corridor held 13 components and two of the islands sat 3 m
// and 12 m from the tram axis - 神宮通り at 12-41 m along the route, 玉川通り and
// 旧大山街道 beyond 大坂.
//
// Those streets meet on the ground. What is missing is a node, and the reason
// it is missing is that the way which used to carry the junction was dropped as
// a post-1969 slip road. Removing the slip road was right; losing the junction
// with it was not.
//
// So: take each component that is not the largest, find where it comes closest
// to a different component, and if the two are within touching distance, split
// both roads there and give them a shared node. Nothing is moved more than the
// tolerance, and a component that has no neighbour within it is left alone and
// reported - an island that really is an island is a finding, not a defect.
const COMPONENT_JOIN_M = 6;
let componentsJoined = 0;
let componentsLeft = 0;
{
  const componentsOf = () => {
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
      const members = new Set([node]);
      while (stack.length) {
        const here = stack.pop();
        for (const next of adjacency.get(here) ?? []) {
          if (seen.has(next)) continue;
          seen.add(next);
          members.add(next);
          stack.push(next);
        }
      }
      groups.push(members);
    }
    groups.sort((a, b) => b.size - a.size);
    return groups;
  };
  let weldId = 0;
  // Islands with nothing within reach are set aside rather than retried, so one
  // genuinely isolated cluster does not stop the rest being joined.
  const givenUp = new Set();
  for (let pass = 0; pass < 40; pass += 1) {
    const groups = componentsOf();
    const island = groups.slice(1).find((g) => !givenUp.has([...g][0]));
    if (!island) break;
    const islandRoads = roads.filter((r) => island.has(r.startNode));
    const otherRoads = roads.filter((r) => !island.has(r.startNode));
    let best = null;
    for (const a of islandRoads) {
      for (const [ax, az] of a.polyline) {
        for (const b of otherRoads) {
          for (let i = 1; i < b.polyline.length; i += 1) {
            const [px, pz] = b.polyline[i - 1];
            const [qx, qz] = b.polyline[i];
            const dx = qx - px;
            const dz = qz - pz;
            const len2 = dx * dx + dz * dz;
            if (len2 === 0) continue;
            const t = Math.max(0, Math.min(1, ((ax - px) * dx + (az - pz) * dz) / len2));
            const d = Math.hypot(ax - (px + dx * t), az - (pz + dz * t));
            if (d > COMPONENT_JOIN_M) continue;
            if (!best || d < best.d) best = { d, a, ax, az, b, i, t, x: px + dx * t, z: pz + dz * t };
          }
        }
      }
    }
    if (!best) {
      // Nothing within reach. This one really is separate - the expressway, the
      // river or the edge of the extract - so set it aside and try the next.
      componentsLeft += 1;
      givenUp.add([...island][0]);
      continue;
    }
    const nodeId = `road-njoin${weldId += 1}`;
    // split the target road at the contact point
    const head = { ...best.b, id: `${best.b.id}j${weldId}a`, polyline: [...best.b.polyline.slice(0, best.i), [best.x, best.z]], endNode: nodeId };
    const tail = { ...best.b, id: `${best.b.id}j${weldId}b`, polyline: [[best.x, best.z], ...best.b.polyline.slice(best.i)], startNode: nodeId };
    if (head.polyline.length >= 2 && tail.polyline.length >= 2) {
      roads.splice(roads.indexOf(best.b), 1, head, tail);
    }
    // pull the island road's nearest vertex onto the new node
    const nearestIndex = best.a.polyline.findIndex(([x, z]) => x === best.ax && z === best.az);
    if (nearestIndex === 0) { best.a.startNode = nodeId; best.a.polyline[0] = [best.x, best.z]; }
    else if (nearestIndex === best.a.polyline.length - 1) { best.a.endNode = nodeId; best.a.polyline[nearestIndex] = [best.x, best.z]; }
    else {
      // contact in the middle of the island road: split it too
      const ha = { ...best.a, id: `${best.a.id}j${weldId}c`, polyline: [...best.a.polyline.slice(0, nearestIndex), [best.x, best.z]], endNode: nodeId };
      const ta = { ...best.a, id: `${best.a.id}j${weldId}d`, polyline: [[best.x, best.z], ...best.a.polyline.slice(nearestIndex)], startNode: nodeId };
      if (ha.polyline.length >= 2 && ta.polyline.length >= 2) roads.splice(roads.indexOf(best.a), 1, ha, ta);
    }
    componentsJoined += 1;
  }
}
console.log(`component join: ${componentsJoined} islands reconnected where they touched another street (tolerance ${COMPONENT_JOIN_M} m)${componentsLeft ? `, ${componentsLeft} left because nothing was within reach` : ""}`);

// ---- ease the width across a way boundary -----------------------------------
//
// Width is decided per OSM way, which keeps a street continuous
// along its own length but leaves a step wherever two ways of different width
// meet. Where three or more streets meet the junction face covers the joint and
// there is nothing to see. Where exactly TWO meet, there is no junction - it is
// one street carrying on - and a step there reads as the street breaking.
//
// So at a degree-2 node the two roads agree on a shared end width and each
// eases to it over its own length. Nothing is invented: the shared value is the
// mean of two measurements, and the easing happens inside the two ways that
// already own that ground.
let easedJoints = 0;
{
  const atNode = new Map();
  for (const road of roads) {
    for (const [nodeId, end] of [[road.startNode, "start"], [road.endNode, "end"]]) {
      if (!nodeId) continue;
      if (!atNode.has(nodeId)) atNode.set(nodeId, []);
      atNode.get(nodeId).push({ road, end });
    }
  }
  for (const [, list] of atNode) {
    if (list.length !== 2) continue;
    const [a, b] = list;
    if (a.road.widthDeclared && b.road.widthDeclared) continue;
    if (Math.abs(a.road.widthM - b.road.widthM) < 0.5) continue;
    const shared = Math.round(((a.road.widthM + b.road.widthM) / 2) * 100) / 100;
    for (const { road, end } of list) {
      if (end === "start") road.widthStartM = shared; else road.widthEndM = shared;
    }
    easedJoints += 1;
  }
  // Pieces of the road drawn from its measured kerbs take the width at the ends
  // they have now: the welds above may have cut them again.
  for (const road of roads) {
    if (!road.fromKerbs) continue;
    road.widthStartM = measuredWidthAt(road.polyline[0]);
    road.widthEndM = measuredWidthAt(road.polyline.at(-1));
    road.widthM = round2((road.widthStartM + road.widthEndM) / 2);
    delete road.fromKerbs;
  }
  // Only ship the ends that actually differ; the renderer falls back to widthM.
  for (const road of roads) {
    if (road.widthStartM !== undefined && Math.abs(road.widthStartM - road.widthM) < 0.05) delete road.widthStartM;
    if (road.widthEndM !== undefined && Math.abs(road.widthEndM - road.widthM) < 0.05) delete road.widthEndM;
  }
}
console.log(`way boundaries: ${easedJoints} two-way joints eased instead of stepped`);

// ---- junction faces ----
// Era-neutral, so it lives in scripts/lib/corridor-package.mjs and the modern
// edition builds its junctions with the same code.
// What differs between the two is only WHICH roads are handed to it: the 1969
// adopted streets here, the 2025 carriageways there.
const junctions = buildJunctionFaces(roads, graph.nodes);
console.log(`junction faces: ${junctions.length} nodes with 3+ adopted arms (of ${graph.nodes.length} graph nodes)`);

// ---- where the network does NOT cover the tram's own street ----
//
// From the shared-track start the tram runs IN a street, so there must be
// tarmac under it the whole way. The OSM network supplies that for most of the
// climb, but not everywhere: OSM is 2025, and where the ground was rebuilt
// afterwards its street no longer lies under the 1961-69-traced axis. Measured
// on this corridor, the axis is bare from the shared-track start to about 420 m
// (渋谷駅前, rebuilt) and again around 道玄坂上, where today's 玉川通り is
// divided and the axis falls in the median the expressway piers stand in.
//
// Rather than invent a street there, the package REPORTS the gaps and the
// renderer keeps sweeping its route-relative ribbon across them - the same
// ribbon it already uses beyond 上通, which has not been converted yet. So the
// carriageway is continuous under the tram without anything being asserted
// about where a 1969 street ran. Each gap is a candidate for the aerial review
// (REF-WRD-OSM-ERA-OVERRIDES), and closing one is what makes a span disappear.
const AXIS_STEP_M = 2;
const AXIS_MIN_GAP_M = 10; // a gap shorter than this is a seam between two roads, not a hole
function axisCovered(x, z) {
  for (const road of roads) {
    const half = Math.max(1.2, road.widthM / 2);
    const offset = road.lateralOffsetM ?? 0;
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      if (len2 === 0) continue;
      const len = Math.sqrt(len2);
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
      // signed lateral distance, so an off-centre band is tested where it is
      const px = ax + dx * t;
      const pz = az + dz * t;
      const lateral = (x - px) * (dx / len) * 0 + ((x - px) * (-dz / len) + (z - pz) * (dx / len));
      if (Math.abs(lateral - offset) <= half && Math.hypot(x - px, z - pz) <= half + Math.abs(offset)) return true;
    }
  }
  for (const junction of junctions) {
    if (Math.hypot(x - junction.x, z - junction.z) <= junction.radiusM) return true;
  }
  return false;
}
// Straight run-length encoding of the axis. The first attempt tried to bridge
// short holes inside the same pass and got the bookkeeping wrong, reporting the
// axis as covered end to end; the minimum-length filter below already discards
// seams, so there is nothing for a bridging rule to do.
const axisSamples = [];
for (let d = SHARED_TRACK_START_M; d <= ROUTE_LENGTH; d += AXIS_STEP_M) {
  axisSamples.push({ d, on: axisCovered(routeX(d), routeZ(d)) });
}
const uncovered = [];
{
  let runStart = null;
  for (const { d, on } of axisSamples) {
    if (!on && runStart === null) runStart = d;
    if (on && runStart !== null) { uncovered.push([runStart, d]); runStart = null; }
  }
  if (runStart !== null) uncovered.push([runStart, ROUTE_LENGTH]);
}
const routeRibbonSpans = uncovered
  .filter(([from, to]) => to - from >= AXIS_MIN_GAP_M)
  .map(([from, to]) => [Math.round(from * 10) / 10, Math.round(to * 10) / 10]);
console.log(`route axis: ${routeRibbonSpans.length} span(s) with no street under the tram, kept on the route-relative ribbon: ${routeRibbonSpans.map(([a, b]) => `${a}-${b}m`).join(", ") || "none"}`);

const out = {
  schemaVersion: "0.1.0",
  id: "tamaden-corridor-runtime-v1",
  frame: "tamaden-local-enu-v1",
  attribution: {
    // F01B requirement: derived products must carry visible source credit.
    terrain: "3D都市モデル（Project PLATEAU）国土交通省",
    roadGeometry: "3D都市モデル（Project PLATEAU）国土交通省 を加工して作成",
    minorStreetSurface: "細街路の舗装は史料が存在せず、REF-WRD-MINOR-STREET-SURFACE の宣言された仮定による",
    eraClassification: "空中写真（1961〜1969年）（国土地理院）を参照して作成",
    note: "地形は Project PLATEAU 2025年度版 渋谷区・目黒区・世田谷区の relief(dem) から回廊分を格子化したもの。道路中心線は同 transportation(tran) の道路面を骨格化し、1961–69年航空写真を人が見て年代を判定し、採否を決めたもの。いずれも加工済みであり、原データそのものではない。",
    routeCarriageway: "軌道が走った車道の中心線は、1961–69年航空写真からtraceした軌道中心線そのもの（軌道は街路の中を走った）。幅は実測ではなく宣言された仮定。どの街路かの内訳は corridor-streets-osm-v1.json（ODbL）を参照",
    sourceMasterIds: ["REF-GEO-PLATEAU-13113-2025", "REF-GEO-PLATEAU-13110-2025", "REF-GEO-PLATEAU-13112-2025", "GEO-GSI-ORT-02", "REF-RTE-OPENCV-EDGE-TRACE-2026-08-13"],
  },
  heightGrid: {
    originX: bounds.minX,
    originZ: bounds.minZ,
    stepM: GRID_STEP_M,
    formationCut: {
      fullM: FULL_M,
      featherM: FEATHER_M,
      roadSurfaceBelowRailM: ROAD_SURFACE_BELOW_RAIL_M,
      note: "線路と道路は工学的な平面なので、地形の方を路面へ切り下げている。中心線からfullM以内は路面高、featherMでsmoothstep補間して測量値へ戻る。",
    },
    // 測量値でない点の数。PLATEAUのDEMは地表面なので大きな構造物の
    // 下に点が無く、大橋JCTのあたりに帯状の欠測がある。周囲3セル以内の実測から
    // 距離の逆数で埋めた点がこれだけある。埋めなかった穴は資料が無いままにする。
    noData: {
      samples: missing,
      filledSamples: filled,
      filledBasis: "derived",
      fillRadiusCells: FILL_RADIUS_CELLS,
      remainingSamples: missing - filled,
      note: "欠測はPLATEAU側の穴で、区ごとの切り出しではない。53393584は目黒区85,069／世田谷区85,085三角形で、範囲はどちらもmesh全体（2026-09-08実測）。",
    },
    cols,
    rows,
    heightsM: heights,
  },
  // The carriageway the route itself draws. TrainSimulator sweeps this ribbon
  // route-relative rather than meshing the polyline, because it also carries the
  // kerbs, lane markings and embedded track paving - but its WIDTH is a
  // reconstruction result, not a constant to be picked in the renderer.
  // No OSM-derived field appears here. The street identities live in the
  // separate ODbL layer named by `osmLayerUrl`.
  mainline: carriageway
    ? {
      id: carriageway.carriageway.id,
      fromM: carriageway.carriageway.fromM,
      toM: carriageway.carriageway.toM,
      widthM: standingWidthM,
      centrelineBasis: "route-axis-measured",
      widthBasis: "standing-rec3-declared-assumption",
      widthDeclaredBy: "data/world/uemichi-ohashi-world-rec3.json surfaces.roadHalfWidthM",
      osmLayerUrl: "/tamaden-1969/corridor-streets-osm-v1.json",
      // The width the carriageway actually takes, run by run: the APPROVED
      // widths (2026-10-25) - 道玄坂 19.0 m from the 2026-08-27 review,
      // then the generated 玉川通り runs (上通の先 from its two measured
      // kerbs, the 1962 30 m section, 24 m).
      // Until then this was the PLATEAU-median reconstruction (25.7 m to 大橋,
      // 16 m past it), a third width that disagreed with the kerbs and the
      // street network. None of these numbers is OSM-derived, so the profile
      // can live in the main package.
      widthProfile: await carriagewayWidthProfile(),
    }
    : null,
};

// ---- the OSM-derived layer, which is now the whole road network ----
//
// A Collective Database: ODbL 1.0 covers THIS file. Until B13 the split was
// finer - OSM supplied only the back-street centrelines and the street names,
// so the arterial, its width profile and the PLATEAU-skeleton streets stayed in
// the main package. With OSM as the geometry master every road
// coordinate in the world is derived from the OpenStreetMap database, so the
// road layer moves here entire. Approved 2026-08-26.
//
// The consequence, stated plainly because it changed: a distribution that
// declines the ODbL obligation used to lose the street NAMES and some back
// streets. It now loses EVERY road. corridor-runtime-v1.json is terrain and
// nothing else, and the renderer degrades to a town with no streets rather than
// to a town with fewer streets.
//
// What ODbL still does not reach: the PLATEAU terrain, the aerial-traced
// buildings, the route, the vehicle. Those are in other files and other
// sources, which is the whole point of keeping this one separate.
const osmLayer = {
  schemaVersion: "0.2.0",
  id: "tamaden-corridor-streets-osm-v1",
  frame: "tamaden-local-enu-v1",
  licence: odblLicence("B13以降、道路網の全体（線形・幅・交差点面）がこのファイルにある。"),
  provenance: {
    geometry: graph.provenance.geometry,
    topology: graph.provenance.topology,
    adoption: {
      basis: graph.adoptionSummary.method,
      historicalSourceMasterId: graph.adoptionSummary.historicalSourceMasterId,
      note: graph.adoptionSummary.note,
    },
    width: {
      basis: graph.widthSummary.method,
      sourceMasterIds: graph.widthSummary.sourceMasterIds,
      sourceRepresentedYear: graph.widthSummary.sourceRepresentedYear,
      note: graph.widthSummary.note,
    },
    laterRoadsRemoved: {
      basis: "many-traced-1969-buildings-pierced",
      minBuildings: PIERCE_MIN_BUILDINGS,
      minPiercedLengthM: PIERCE_MIN_LENGTH_M,
      dropped: piercingDropped,
      exemptions: ["the tram runs on it", "a reviewer decided the street", "it carries a name (reported for review instead)"],
      roads: piercingReport,
      note: "1969年の家を次々に横切る道路は当時の街路ではなく、後年に街区へ通された道路か拡幅に伴う側道である。幅を切り詰める旧クリアランス規則とは別の問いで、『どれだけ広かったか』ではなく『そもそも在ったか』を航空写真の実測footprintに問うている。判定はfractionではなく棟数と貫通長で行う — fractionだけだと6mのスタブに1棟乗っただけのものが上位に来て、それは航空写真の4–13mの登録誤差であって発見ではない。",
    },
    buildingClearance: {
      basis: "roads-do-not-yield",
      note: "道路は建物に譲らない。1961-69年航空写真の登録誤差は実測4–13mで非剛体であり、そこからtraceしたfootprintの絶対位置はその誤差を相続する一方、OSMの頂点は10cm級で相互整合している。精度の低いラスタtraceが精度の高いベクタを上書きしないよう、建物の側を道路網へ合わせる（fit-buildings-to-roads.mjs）。",
    },
    ...(carriageway ? { streetIdentity: carriageway.provenance.streetIdentity, correction: carriageway.provenance.correction } : {}),
  },
  carriagewaySegments: carriageway ? carriageway.carriageway.segments : [],
  // Declared, not measured: no photograph of this corridor resolves a footway
  // width. The renderer lays the footway from each street's own half-width
  // rather than from a fixed offset off the route axis, which is what used to
  // leave a strip of bare ground between the tarmac and the pavement wherever
  // the two disagreed - up to 12.22 m of it.
  footway: {
    widthM: 3.28,
    minStreetWidthM: 12,
    kerbStandoffM: 0.15,
    basis: "declared-assumption",
    note: "幅3.28mは従来の固定offset 12.22-15.5mの差をそのまま引き継いだ宣言値。実測ではない。街路の実幅の外側に付けるので、車道と歩道の間に素地が残らない。",
  },
  roads,
  junctions,
  // Where the network leaves the tram's street bare, and the renderer must keep
  // its route-relative ribbon. Derived from road positions, so it belongs to
  // this file rather than the main package.
  routeRibbonSpans,
};

const json = JSON.stringify(out);
const osmJson = JSON.stringify(osmLayer);
const gzipped = gzipSync(Buffer.from(json), { level: 9 });
const osmGzipped = gzipSync(Buffer.from(osmJson), { level: 9 });
console.log(`\nmain package (terrain only): raw ${json.length.toLocaleString()} / gzip ${gzipped.length.toLocaleString()} bytes`);
console.log(`ODbL road layer: ${roads.length} roads, ${junctions.length} junction faces, raw ${osmJson.length.toLocaleString()} / gzip ${osmGzipped.length.toLocaleString()} bytes`);
console.log(`both together: gzip ${(gzipped.length + osmGzipped.length).toLocaleString()} bytes`);

// Budget check against data/performance/basic-performance-budget.json.
//
// The transfer budget replaced the old check. It compared this package against the
// TrainSimulator chunk's own limit, which measured 47% of what the author
// actually downloads and was mostly three.js - so "8.5% of the budget" said
// nothing about whether the corridor had got heavier. What matters is this
// edition's TRANSFER total, chunks and fetched packages together.
const budget = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/performance/basic-performance-budget.json"), "utf8"));
const edition = budget.transferBudget.editions["tamaden-1969"];
// 2026-10-28 から転送は上限（作者承認、basic-performance-budget.json）で見る。
// 1969年editionが起点で読むpackageのうち、この script が出すのは地形と本線の
// corridor-runtime だけで、街路は route タイル（build-runtime-historical-tiles.mjs）。
const baselines = edition.packageBaselinesGzipBytes;
const othersBaseline = Object.entries(baselines)
  .filter(([name]) => name !== "corridor-runtime-v1.json")
  .reduce((sum, [, bytes]) => sum + bytes, 0);
const contentInitial = gzipped.length + othersBaseline;
const contentMax = budget.transferBudget.tiers.contentInitial.maxGzipBytes;
console.log(`\n1969 edition の起点のcontent転送: corridor-runtime gzip ${gzipped.length.toLocaleString()} byte ＋ 他のpackageの基準線 ${othersBaseline.toLocaleString()} byte ＝ ${contentInitial.toLocaleString()} byte（上限 ${contentMax.toLocaleString()} byte）`);
if (contentInitial > contentMax) {
  console.warn("WARNING: 1969年editionの起点のcontentが上限を超えた。data/performance/basic-performance-budget.json を見ること。");
}

if (WRITE) {
  writeFileSync(OUT_PATH, `${json}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
  writeFileSync(OSM_LAYER_OUT_PATH, `${JSON.stringify(osmLayer)}\n`, "utf8");
  console.log(`wrote ${OSM_LAYER_OUT_PATH}  (ODbL 1.0, © OpenStreetMap contributors)`);
} else {
  console.log("\n--write を付けると public/tamaden-1969/ へ書き込みます。");
}
