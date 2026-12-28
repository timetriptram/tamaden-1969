// Road rebuild step 9: fit the traced 1969 buildings to the finished road network.
//
// Which way the fitting goes, and why it reversed
// ----------------------------------------------
// Until 2026-08-27 the roads yielded: a carriageway was clipped until it
// cleared the aerial-traced footprints, because a footprint is measured and a
// road's width is a 2025 assumption. The principle is right; the axis it was
// applied to was wrong.
//
// Measured, the 1961-69 orthophoto's own registration in this frame is off by
// 4-13 m, and the best shift REVERSES SIGN between regions ((-10,-6), (-4,-2),
// (+12,-4), (-2,-6)). A footprint digitised off that raster inherits the error,
// so its ABSOLUTE POSITION is good to about ten metres - while an OSM way's
// vertices are internally consistent to a tenth of one. The lower-precision
// raster trace was overwriting the higher-precision vector.
//
// So the aerial keeps what it actually measures well - that a building existed,
// how big it was, which way it faced, which block it sat in - and gives up the
// one thing it measures badly: exactly where. Buildings translate first, and
// are never rotated and never grown.
//
// Translation is not always enough (revised 2026-09-04). 236 footprints stand
// on paved surface after the whole translation stage, and 87 of those have half
// or more of their area in a carriageway; there is no free ground within the
// aerial's own error to move them to. B6 therefore cuts a footprint back to the
// kerb, and drops what is left when it is too small to be a building. Every cut
// and every drop is recorded with the original dimensions in
// REF-WRD-BUILDING-FIT-REPORT, so the measurement survives the decision.
//
// Run order: this consumes what build-runtime-buildings.mjs ships and rewrites
// it in place, so it must run AFTER that script, and again whenever the street
// layer is rebuilt. It was never run against the network at all before
// 2026-09-04 - the package carried no `provenance.position` and no report
// existed - which is why the shipped corridor had houses standing in roads.
//
// The rules are B1-B6 and the constants are declared in
// REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json, not written here.
//
//   node content/tamaden-1969/scripts/build-runtime-buildings.mjs --write
//   node content/tamaden-1969/scripts/fit-buildings-to-roads.mjs [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, SPINE_LENGTH } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { pointInRing } from "./lib/geometry2d.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");
const CONSTANTS_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json");
const ENVELOPE_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json");
const OSM_LAYER_PATH = resolve(REPO_ROOT, "public/tamaden-1969/corridor-streets-osm-v1.json");
const BUILDINGS_PATH = resolve(REPO_ROOT, "public/tamaden-1969/buildings-runtime-v1.json");
const REPORT_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-BUILDING-FIT-REPORT.json");
const WRITE = process.argv.includes("--write");
// `--extension-only` fits the rows build-runtime-buildings.mjs appended
// for 大橋—三軒茶屋 (package `extension.fromIndex` on) and writes the 渋谷—大橋
// rows back untouched. Each run of this script moves what it fits (the B0
// registration field is re-estimated), so fitting the reviewed rows again
// would move them for no reason. They still occupy the ground the new rows are
// fitted against.
const EXTENSION_ONLY = process.argv.includes("--extension-only");
// `--hold-field` は、当てはめ済みの建物に対して、道を1本引き直したあとに使う。B0（ブロックごとの
// 位置合わせ）を飛ばし、新しい舗装に掛かった建物だけを B1〜B6 で外へ出す。B0 は、ブロックの建物の
// 舗装に掛かる面積が少しでも減る平行移動を探すので、1〜2棟の小さな重なりのためにブロックの全部が
// 動く（2026-12-15、三宿の先の道を引き直したとき：2棟のために 78棟が 0.5 m 以上、最大 2.2 m）。
// 当てはめの記録（package の provenance・extension.fit と REF-WRD-BUILDING-FIT-REPORT*）は、
// 最初の当てはめの記録なので書き換えない。
const HOLD_FIELD = process.argv.includes("--hold-field");
// `--route-range=600-1010` は、引き直した道の距離程の範囲。外の棟には触らない。写真で場所を測って置いた棟
// （REF-WRD-PHOTO-MATCHED-BUILDINGS）には舗装に少し掛かる物があり、範囲を付けないと、離れた所でも動く。
// 範囲を付けたときは、線路の通る道では、車道だけでなく、描く歩道の幅も空ける。空けないと、壁が縁石に着いて
// 歩道と電柱を塞ぐ（2026-12-24、上通の先の道を広げたとき）。
const ROUTE_RANGE = process.argv.find((arg) => arg.startsWith("--route-range="))?.split("=")[1].split("-").map(Number) ?? null;

const K = JSON.parse(readFileSync(CONSTANTS_PATH, "utf8")).constants;
const MAX_SHIFT_M = K.maxShiftM.value;
const SETBACK_M = K.setbackM.value;
const FRONTAGE_REACH_M = K.frontageReachM.value;

// The tram's own space. Roads and track are two different claims on the same
// ground and only one of them was tested here before: on the reserved track
// north of 道玄坂上 no carriageway is drawn at all, so a house standing on the
// rails passed every check this script made. The envelope is declared once in
// REF-INT-CLEARANCE-ENVELOPE-1969 and already governs the modern-structure
// sweep; reusing it means the two interference tools cannot drift apart.
const ENVELOPE = JSON.parse(readFileSync(ENVELOPE_PATH, "utf8")).envelope;
const TRACK_HALF_M = ENVELOPE.halfWidthM;

const layer = JSON.parse(readFileSync(OSM_LAYER_PATH, "utf8"));
const bpkg = JSON.parse(readFileSync(BUILDINGS_PATH, "utf8"));
const roads = layer.roads;
const junctions = layer.junctions ?? [];

// The centreline as short spans, so the track can go through the same band
// test as a road. 4 m is well under the tightest radius on the line, so a span
// chord never departs from the arc by more than a few centimetres.
const TRACK_STEP_M = 4;
const trackSpans = [];
for (let d = 0; d + TRACK_STEP_M <= SPINE_LENGTH; d += TRACK_STEP_M) {
  trackSpans.push([[routeX(d), routeZ(d)], [routeX(d + TRACK_STEP_M), routeZ(d + TRACK_STEP_M)]]);
}

console.log(`roads ${roads.length}, junction faces ${junctions.length}, buildings ${bpkg.buildings.length}`);
console.log(`constants: maxShift ${MAX_SHIFT_M} m (${K.maxShiftM.basis})`);
console.log(`track envelope: +-${TRACK_HALF_M} m over ${trackSpans.length} spans of ${TRACK_STEP_M} m (${ENVELOPE.datum})`);
// B2 (frontage) is deliberately NOT implemented yet. Its constant SETBACK_M
// (${SETBACK_M} m, basis "${K.setbackM.basis}") has no evidence behind it, and
// snapping every building in the corridor to an invented setback would be a
// larger claim than the interference fix it would ride along with. It waits on
// the 1969 ground photographs. FRONTAGE_REACH_M (${FRONTAGE_REACH_M} m) waits
// with it.

// ---- decode, keeping the quantisation the package ships in -----------------
const frozenBelow = EXTENSION_ONLY ? bpkg.extension?.fromIndex : 0;
if (frozenBelow === undefined) throw new Error("--extension-only: the package has no appended extension (build-runtime-buildings.mjs --append-extension --write)");
const buildings = bpkg.buildings.map((row, index) => {
  const [x, z, headingHalf, w, d] = row;
  const rad = (headingHalf * 0.5 * Math.PI) / 180;
  return {
    index,
    row,
    x: x / 100,
    z: z / 100,
    w: w / 100,
    d: d / 100,
    // local axes: hx/hz is the building's own +X, the width direction, in the
    // runtime's basis (buildBuildingMeshes): width (-cos h, -sin h), depth
    // (-hz, hx) = (sin h, -cos h). Until 2026-10-16 this was (cos h, -sin h),
    // the MIRROR of what is drawn, so every fit since 2026-09-04 moved and cut
    // the mirror image of each building.
    hx: -Math.cos(rad),
    hz: -Math.sin(rad),
    shiftX: 0,
    shiftZ: 0,
  };
});

// ---- occupied-surface index -------------------------------------------------
const CELL = 25;
const cells = new Map();
const push = (key, value) => { if (!cells.has(key)) cells.set(key, []); cells.get(key).push(value); };
/** One straight band: centreline a→b, half-width, lateral offset, what it is. */
const addBand = (ax, az, bx, bz, half, offset, kind) => {
  const reach = half + Math.abs(offset);
  for (let cx = Math.floor((Math.min(ax, bx) - reach) / CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / CELL); cx += 1) {
    for (let cz = Math.floor((Math.min(az, bz) - reach) / CELL); cz <= Math.floor((Math.max(az, bz) + reach) / CELL); cz += 1) {
      push(`${cx},${cz}`, { kind, ax, az, bx, bz, half, offset });
    }
  }
};
for (const road of roads) {
  const footwayM = ROUTE_RANGE && road.id.startsWith("route-carriageway") && road.widthM >= layer.footway.minStreetWidthM
    ? layer.footway.kerbStandoffM + (road.footwayWidthM ?? layer.footway.widthM) : 0;
  const offset = road.lateralOffsetM ?? 0;
  // 両側の縁石を測った道は、両端で幅が違う。
  const [fromW, toW] = footwayM ? [road.widthStartM ?? road.widthM, road.widthEndM ?? road.widthM] : [road.widthM, road.widthM];
  const last = road.polyline.length - 1;
  for (let i = 1; i < road.polyline.length; i += 1) {
    const half = Math.max(1.2, Math.max(fromW + ((toW - fromW) * (i - 1)) / last, fromW + ((toW - fromW) * i) / last) / 2) + footwayM;
    const [ax, az] = road.polyline[i - 1];
    const [bx, bz] = road.polyline[i];
    addBand(ax, az, bx, bz, half, offset, "road");
  }
}
for (const [[ax, az], [bx, bz]] of trackSpans) addBand(ax, az, bx, bz, TRACK_HALF_M, 0, "track");
for (const junction of junctions) {
  if (!junction.polygon) continue;
  const r = junction.radiusM ?? 8;
  for (let cx = Math.floor((junction.x - r) / CELL); cx <= Math.floor((junction.x + r) / CELL); cx += 1) {
    for (let cz = Math.floor((junction.z - r) / CELL); cz <= Math.floor((junction.z + r) / CELL); cz += 1) {
      push(`${cx},${cz}`, { kind: "junction", junction });
    }
  }
}
// 範囲を付けたときは、なぞった広場（国道246号の口など）の車道と歩道も空ける。道路網には入っていない。
if (ROUTE_RANGE) {
  const { plazas } = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-AERIAL-TRACED-STREETS.json"), "utf8"));
  for (const polygon of plazas.flatMap((plaza) => [...(plaza.apron ?? []), ...(plaza.paving ?? [])])) {
    const [px, pz] = [polygon.map((p) => p[0]), polygon.map((p) => p[1])];
    for (let cx = Math.floor(Math.min(...px) / CELL); cx <= Math.floor(Math.max(...px) / CELL); cx += 1) {
      for (let cz = Math.floor(Math.min(...pz) / CELL); cz <= Math.floor(Math.max(...pz) / CELL); cz += 1) push(`${cx},${cz}`, { kind: "area", polygon });
    }
  }
}
const near = (x, z) => {
  const out = [];
  const cx = Math.floor(x / CELL);
  const cz = Math.floor(z / CELL);
  for (let i = -1; i <= 1; i += 1) for (let j = -1; j <= 1; j += 1) out.push(...(cells.get(`${cx + i},${cz + j}`) ?? []));
  return out;
};


/**
 * How deep into occupied surface a point is, and which way is out.
 *
 * Returns null when the point is clear. The escape direction is away from the
 * offending centreline, which is the shortest way out of a straight-sided band.
 *
 * A band ENDS where its span ends. That is the whole of the correction made on
 * 2026-09-04, and it was not a detail: the previous test clamped the projection
 * to the span and then measured only the PERPENDICULAR offset from it, so for a
 * point past the end of a span the along-track distance fell out of the answer
 * and every span behaved as an infinitely long road. With 1,769 OSM ways cut
 * into 3,675 spans - median length 15.8 m, many under 5 m - the corridor was
 * effectively criss-crossed by full-width roads reaching to the horizon.
 * Measured against the same shipped packages: 1,392 buildings "on pavement"
 * under the old test, 601 under this one. The 791 difference were not standing
 * in any road. They were also being pushed around by phantom escape vectors,
 * which is why 874 could not be resolved and 366 moves landed inside a
 * neighbour - failures of the instrument, not of the data.
 */
function pavedAt(x, z) {
  let worst = null;
  for (const entry of near(x, z)) {
    if (entry.kind === "area") {
      if (!pointInRing(x, z, entry.polygon)) continue;
      // いちばん近い縁へ出る。
      let edge = { depth: Infinity, ux: 0, uz: 0 };
      entry.polygon.forEach(([ax, az], i) => {
        const [bx, bz] = entry.polygon[(i + 1) % entry.polygon.length];
        const [dx, dz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const [ex, ez] = [ax + dx * t - x, az + dz * t - z];
        const depth = Math.hypot(ex, ez);
        if (depth < edge.depth) edge = { depth, ux: ex / (depth || 1), uz: ez / (depth || 1), kind: "area" };
      });
      if (!worst || edge.depth > worst.depth) worst = edge;
      continue;
    }
    if (entry.kind === "junction") {
      const j = entry.junction;
      if (!pointInRing(x, z, j.polygon)) continue;
      const d = Math.hypot(x - j.x, z - j.z);
      const depth = (j.radiusM ?? 8) - d;
      if (!worst || depth > worst.depth) {
        const len = d || 1;
        worst = { depth, ux: (x - j.x) / len, uz: (z - j.z) / len, kind: "junction" };
      }
      continue;
    }
    const { ax, az, bx, bz, half, offset, kind } = entry;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len === 0) continue;
    const ux = dx / len;
    const uz = dz / len;
    // Along the span, and across it. Outside [0, len] the point is beyond the
    // span's end and this band does not cover it at all.
    const along = (x - ax) * ux + (z - az) * uz;
    if (along < 0 || along > len) continue;
    // signed lateral, so an off-centre band (a median fill) is tested where it is
    const nx = -uz;
    const nz = ux;
    const lateral = (x - ax) * nx + (z - az) * nz;
    const depth = half - Math.abs(lateral - offset);
    if (depth <= 0) continue;
    if (!worst || depth > worst.depth) {
      const sign = lateral - offset >= 0 ? 1 : -1;
      worst = { depth, ux: nx * sign, uz: nz * sign, kind };
    }
  }
  return worst;
}

// ---- occupancy raster --------------------------------------------------------
//
// `pavedAt` answers "how deep, and which way out", which B1 needs. B0's search
// asks a far smaller question - occupied or not - 27x27 times per cell over
// every sample of every building in it, and paying the spatial-hash walk for it
// took eleven minutes per dry run. Bake the one bit once instead. 0.5 m is an
// order finer than the aerial's 0.97 m/px and finer than the 1 m search step,
// so the raster costs the answer nothing.
const RASTER_M = 0.5;
const rasterBounds = (() => {
  let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
  for (const b of buildings) {
    const reach = Math.hypot(b.w, b.d) / 2 + MAX_SHIFT_M + 5;
    minX = Math.min(minX, b.x - reach); maxX = Math.max(maxX, b.x + reach);
    minZ = Math.min(minZ, b.z - reach); maxZ = Math.max(maxZ, b.z + reach);
  }
  return { minX, maxX, minZ, maxZ };
})();
const RW = Math.ceil((rasterBounds.maxX - rasterBounds.minX) / RASTER_M) + 1;
const RH = Math.ceil((rasterBounds.maxZ - rasterBounds.minZ) / RASTER_M) + 1;
const raster = new Uint8Array(RW * RH);
{
  const stamp = (ax, az, bx, bz, half, offset) => {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len === 0) return;
    const ux = dx / len;
    const uz = dz / len;
    const nx = -uz;
    const nz = ux;
    const pad = half + Math.abs(offset);
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - pad - rasterBounds.minX) / RASTER_M));
    const i1 = Math.min(RW - 1, Math.ceil((Math.max(ax, bx) + pad - rasterBounds.minX) / RASTER_M));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - pad - rasterBounds.minZ) / RASTER_M));
    const j1 = Math.min(RH - 1, Math.ceil((Math.max(az, bz) + pad - rasterBounds.minZ) / RASTER_M));
    for (let j = j0; j <= j1; j += 1) {
      const z = rasterBounds.minZ + j * RASTER_M;
      for (let i = i0; i <= i1; i += 1) {
        const x = rasterBounds.minX + i * RASTER_M;
        const along = (x - ax) * ux + (z - az) * uz;
        if (along < 0 || along > len) continue;
        if (Math.abs((x - ax) * nx + (z - az) * nz - offset) > half) continue;
        raster[j * RW + i] = 1;
      }
    }
  };
  for (const road of roads) {
    const half = Math.max(1.2, road.widthM / 2);
    const offset = road.lateralOffsetM ?? 0;
    for (let i = 1; i < road.polyline.length; i += 1) {
      stamp(road.polyline[i - 1][0], road.polyline[i - 1][1], road.polyline[i][0], road.polyline[i][1], half, offset);
    }
  }
  for (const [[ax, az], [bx, bz]] of trackSpans) stamp(ax, az, bx, bz, TRACK_HALF_M, 0);
  for (const junction of junctions) {
    if (!junction.polygon || junction.polygon.length < 3) continue;
    const px = junction.polygon.map((p) => p[0]);
    const pz = junction.polygon.map((p) => p[1]);
    const i0 = Math.max(0, Math.floor((Math.min(...px) - rasterBounds.minX) / RASTER_M));
    const i1 = Math.min(RW - 1, Math.ceil((Math.max(...px) - rasterBounds.minX) / RASTER_M));
    const j0 = Math.max(0, Math.floor((Math.min(...pz) - rasterBounds.minZ) / RASTER_M));
    const j1 = Math.min(RH - 1, Math.ceil((Math.max(...pz) - rasterBounds.minZ) / RASTER_M));
    for (let j = j0; j <= j1; j += 1) {
      const z = rasterBounds.minZ + j * RASTER_M;
      for (let i = i0; i <= i1; i += 1) {
        const x = rasterBounds.minX + i * RASTER_M;
        if (pointInRing(x, z, junction.polygon)) raster[j * RW + i] = 1;
      }
    }
  }
}
const occupiedAt = (x, z) => {
  const i = Math.round((x - rasterBounds.minX) / RASTER_M);
  const j = Math.round((z - rasterBounds.minZ) / RASTER_M);
  if (i < 0 || i >= RW || j < 0 || j >= RH) return false;
  return raster[j * RW + i] === 1;
};
{
  let cells = 0;
  for (let i = 0; i < raster.length; i += 1) cells += raster[i];
  console.log(`occupancy raster ${RW}x${RH} at ${RASTER_M} m: ${Math.round(cells * RASTER_M * RASTER_M).toLocaleString()} m2 of road, junction and track`);
}

// 0.6 m, not 1 m. The sample grid IS the acceptance test - a conflict between
// two sample points does not exist as far as this script is concerned - and at
// 1 m a footprint could keep a strip up to a metre wide inside a carriageway
// and still be declared clear. 0.6 m matches the grid the trim step accepts on,
// so what B6 signs off and what the residual count reports are the same thing.
const SAMPLE_M = 0.6;
/** Footprint sample points, on the building's own grid. */
function samplesOf(b, sx = 0, sz = 0) {
  const nx = Math.max(2, Math.ceil(b.w / SAMPLE_M));
  const nz = Math.max(2, Math.ceil(b.d / SAMPLE_M));
  const out = [];
  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < nz; j += 1) {
      const lx = -b.w / 2 + (b.w * (i + 0.5)) / nx;
      const lz = -b.d / 2 + (b.d * (j + 0.5)) / nz;
      out.push([b.x + sx + lx * b.hx + lz * -b.hz, b.z + sz + lx * b.hz + lz * b.hx]);
    }
  }
  return out;
}

/** Worst penetration of a footprint into occupied surface, with an escape vector. */
function conflictOf(b, sx = 0, sz = 0) {
  let deepest = 0;
  let ax = 0;
  let az = 0;
  let hits = 0;
  let onTrack = false;
  const points = samplesOf(b, sx, sz);
  for (const [x, z] of points) {
    const p = pavedAt(x, z);
    if (!p) continue;
    hits += 1;
    if (p.kind === "track") onTrack = true;
    ax += p.ux * p.depth;
    az += p.uz * p.depth;
    if (p.depth > deepest) deepest = p.depth;
  }
  if (!hits) return null;
  const len = Math.hypot(ax, az) || 1;
  return { deepest, hits, total: points.length, ux: ax / len, uz: az / len, onTrack };
}

// --extension-only also refits a reviewed row the street layer now runs over
// (a review decision applied, the extension's carriageway past 大橋), with the
// same 5% the shipped-package test allows. It takes the push and the trim, not
// the B0 field: that field is estimated from the extension's own buildings.
const thawed = new Set();
if (EXTENSION_ONLY) {
  for (const b of buildings) {
    if (b.index >= frozenBelow) continue;
    const c = conflictOf(b);
    if (c && c.hits / c.total > 0.05) thawed.add(b.index);
  }
  console.log(`reviewed rows the street layer now runs over, refitted: ${thawed.size} (${[...thawed].join(", ")})`);
}

// ---- B0: the registration field, estimated before anything is nudged -------
//
// Measured on the first run of this script: 1,507 of 2,576 buildings - 59% -
// overlapped the road network, and per-building translation could only clear
// 207 of them, because in a district this dense pushing a house out of the
// street puts it inside its neighbour.
//
// That number is the diagnosis. A 59% overlap rate is not a scatter of badly
// traced footprints; it is the aerial's georeferencing, which the same
// measurement puts at 4-13 m with the sign reversing between regions. The error
// belongs to the PHOTOGRAPH, so it has to be taken out of the photograph's whole
// output at once - a block at a time - before any individual building is touched.
//
// The 2026-08-27 review rejected "correct the aerial's registration" on the grounds
// that a rigid shift cannot express a non-rigid warp. That is still true, and it
// is why this estimates a shift PER CELL and blends between cells rather than
// applying one number to the corridor. What it buys: whole blocks move together,
// keeping the street pattern the photograph actually recorded, instead of houses
// being shuffled apart one by one.
//
// The shift is found by direct search - the translation that minimises how much
// of the cell's building area lands on paved surface. Same instrument as the
// registration measurements, applied to the thing being corrected.
const FIELD_CELL_M = 150;
const FIELD_SEARCH_M = 13;   // the measured registration error, as the budget
const FIELD_STEP_M = 1;
if (HOLD_FIELD) {
  console.log("\nB0 registration field: held (--hold-field)");
} else {
  const cellKey = (x, z) => `${Math.floor(x / FIELD_CELL_M)},${Math.floor(z / FIELD_CELL_M)}`;
  const groups = new Map();
  for (const b of buildings) {
    if (b.index < frozenBelow) continue; // --extension-only: reviewed rows stay put
    const k = cellKey(b.x, b.z);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  // The search evaluates 27x27 offsets per cell over every sample of every
  // building in it, and `pavedAt` walks a spatial hash on each call - eleven
  // minutes for one dry run, which is long enough that the tool stopped being
  // used. The search only ever asks "paved or not", never how deep, so bake
  // that one bit into a raster once and read it back in constant time. 0.5 m is
  // an order finer than the aerial resolves and finer than the 1 m search step.
  const cost = (list, sx, sz) => {
    let paved = 0;
    let total = 0;
    for (const b of list) {
      for (const [x, z] of samplesOf(b, sx, sz)) { total += 1; if (occupiedAt(x, z)) paved += 1; }
    }
    return total ? paved / total : 0;
  };
  const field = new Map();
  let improvedCells = 0;
  for (const [key, list] of groups) {
    if (list.length < 8) continue;             // too few to estimate from
    const base = cost(list, 0, 0);
    let best = { c: base, sx: 0, sz: 0 };
    for (let sx = -FIELD_SEARCH_M; sx <= FIELD_SEARCH_M; sx += FIELD_STEP_M) {
      for (let sz = -FIELD_SEARCH_M; sz <= FIELD_SEARCH_M; sz += FIELD_STEP_M) {
        const c = cost(list, sx, sz);
        if (c < best.c - 1e-9) best = { c, sx, sz };
      }
    }
    if (best.sx || best.sz) improvedCells += 1;
    field.set(key, { ...best, base, n: list.length });
  }
  // Blend between cell centres so a block boundary is not a tear in the fabric.
  const centreOf = (key) => {
    const [i, j] = key.split(",").map(Number);
    return { x: (i + 0.5) * FIELD_CELL_M, z: (j + 0.5) * FIELD_CELL_M };
  };
  const entries = [...field.entries()].map(([k, v]) => ({ ...centreOf(k), ...v }));
  for (const b of buildings) {
    if (b.index < frozenBelow) continue; // --extension-only: reviewed rows stay put
    let wsum = 0;
    let sx = 0;
    let sz = 0;
    for (const e of entries) {
      const d = Math.hypot(b.x - e.x, b.z - e.z);
      if (d > FIELD_CELL_M * 1.6) continue;
      const w = 1 / (d * d + 1);
      wsum += w;
      sx += e.sx * w;
      sz += e.sz * w;
    }
    if (!wsum) continue;
    b.fieldX = sx / wsum;
    b.fieldZ = sz / wsum;
    b.x += b.fieldX;
    b.z += b.fieldZ;
  }
  const mags = buildings.filter((b) => b.fieldX !== undefined).map((b) => Math.hypot(b.fieldX, b.fieldZ)).sort((a, b) => a - b);
  const beforePaved = entries.reduce((s, e) => s + e.base * e.n, 0) / entries.reduce((s, e) => s + e.n, 0);
  const afterPaved = entries.reduce((s, e) => s + e.c * e.n, 0) / entries.reduce((s, e) => s + e.n, 0);
  console.log(`\nB0 registration field: ${field.size} cells of ${FIELD_CELL_M} m (${improvedCells} moved), search +-${FIELD_SEARCH_M} m`);
  console.log(`  building area on paved surface, cell-weighted: ${(beforePaved * 100).toFixed(1)}% -> ${(afterPaved * 100).toFixed(1)}%`);
  if (mags.length) console.log(`  applied shift: median ${mags[mags.length >> 1].toFixed(2)} m, p90 ${mags[Math.floor(mags.length * 0.9)].toFixed(2)} m, max ${mags.at(-1).toFixed(2)} m`);
}

/** 触らない棟か：--extension-only の、見直しの済んだ行と、--route-range の外の行。 */
const staysPut = (b) => {
  if (b.index < frozenBelow && !thawed.has(b.index)) return true;
  if (!ROUTE_RANGE) return false;
  const { distanceM } = routeReferenceFor(b.x, b.z);
  return distanceM < ROUTE_RANGE[0] || distanceM > ROUTE_RANGE[1];
};

// ---- B1: push each building out of the carriageway -------------------------
const STEP_M = 0.25;
// After B0 the field has taken out what the photograph got wrong; what is left
// is a genuine local disagreement, so the per-building budget is small. Letting
// it run to the full registration error again would just re-create the shuffle
// B0 exists to avoid.
const RESIDUAL_SHIFT_M = 4;
let moved = 0;
let unresolved = 0;
let totalShift = 0;
const unresolvedList = [];
const before = { any: 0, quarter: 0, half: 0 };
for (const b of buildings) {
  if (staysPut(b)) continue;
  const c0 = conflictOf(b);
  if (!c0) continue;
  before.any += 1;
  if (c0.hits / c0.total >= 0.25) before.quarter += 1;
  if (c0.hits / c0.total >= 0.5) before.half += 1;
  // walk out along the escape direction until clear, or until the budget runs out
  let solved = false;
  let sx = 0;
  let sz = 0;
  let dir = { ux: c0.ux, uz: c0.uz };
  const steps = Math.round(RESIDUAL_SHIFT_M / STEP_M);
  for (let step = 1; step <= steps; step += 1) {
    const travelled = step * STEP_M;
    sx = dir.ux * travelled;
    sz = dir.uz * travelled;
    const c = conflictOf(b, sx, sz);
    if (!c) { solved = true; break; }
    // Re-aim every 8 steps: a building leaving one road may graze another. This
    // counted in metres before (`travelled / STEP_M % 8`), and 0.25 m steps
    // accumulate float error, so the test almost never fired and the walk was
    // committed to its first direction however wrong that turned out.
    if (step % 8 === 0) dir = { ux: c.ux, uz: c.uz };
  }
  if (solved) {
    b.shiftX = sx;
    b.shiftZ = sz;
    moved += 1;
    totalShift += Math.hypot(sx, sz);
  } else {
    // B3: a building that cannot be cleared inside the aerial's own registration
    // error is a disagreement between the photograph and OSM about the same
    // ground. It is not moved, not deleted, and not silently squashed.
    unresolved += 1;
    unresolvedList.push({ index: b.index, x: b.x, z: b.z, widthM: b.w, depthM: b.d, deepestM: Math.round(c0.deepest * 100) / 100, coveredFraction: Math.round((c0.hits / c0.total) * 100) / 100 });
  }
}
console.log(`\nB1 interference:`);
console.log(`  buildings overlapping paved surface before: ${before.any} (>=25% of footprint: ${before.quarter}, >=50%: ${before.half})`);
console.log(`  moved clear: ${moved} (mean shift ${(totalShift / Math.max(1, moved)).toFixed(2)} m)`);
console.log(`  could not be cleared within ${RESIDUAL_SHIFT_M} m of residual and left alone: ${unresolved}`);

// ---- B4: do not make the packing worse -------------------------------------
// Checked after the fact rather than during: the shifts are small (see the mean
// above) and re-solving a chain of buildings would move footprints that had no
// conflict of their own, which is a bigger claim than the one being fixed.
//
// The test is "does this move increase the overlap with neighbours", not "does
// the moved building touch a neighbour". Measured 2026-09-04 on the shipped
// package: 1,389 of 2,576 footprints - 53.9% - ALREADY overlap another
// footprint before anything is moved, median 13% of their area. A watershed
// segmentation of a dense district produces that; adjoining 長屋 share a wall,
// and the rectangle fitted to each roof cannot help but reach into the next.
// Against an absolute test more than half the corridor is in violation from the
// start, so it rejected 247 of 382 otherwise good moves - not because they made
// anything worse, but because the building was already touching a neighbour.
const BCELL = 20;
const bcells = new Map();
const bpush = (k, v) => { if (!bcells.has(k)) bcells.set(k, []); bcells.get(k).push(v); };
const indexBuildings = () => { bcells.clear(); for (const b of buildings) {
  if (b.dropped) continue;
  const reach = Math.hypot(b.w, b.d) / 2;
  const x = b.x + b.shiftX;
  const z = b.z + b.shiftZ;
  for (let cx = Math.floor((x - reach) / BCELL); cx <= Math.floor((x + reach) / BCELL); cx += 1) {
    for (let cz = Math.floor((z - reach) / BCELL); cz <= Math.floor((z + reach) / BCELL); cz += 1) bpush(`${cx},${cz}`, b);
  }
} };
indexBuildings();
const insideBuilding = (x, z, self) => {
  for (const b of bcells.get(`${Math.floor(x / BCELL)},${Math.floor(z / BCELL)}`) ?? []) {
    if (b === self) continue;
    const dx = x - (b.x + b.shiftX);
    const dz = z - (b.z + b.shiftZ);
    const lx = dx * b.hx + dz * b.hz;
    const lz = dx * -b.hz + dz * b.hx;
    if (Math.abs(lx) <= b.w / 2 && Math.abs(lz) <= b.d / 2) return true;
  }
  return false;
};
/** Fraction of a footprint's samples standing inside another footprint. */
const neighbourOverlap = (b, sx, sz) => {
  const points = samplesOf(b, sx, sz);
  let hits = 0;
  for (const [x, z] of points) if (insideBuilding(x, z, b)) hits += 1;
  return hits / points.length;
};
// What a move is allowed to cost. A footprint reaching into the next
// footprint is invisible from the street - the two walls meet, which in this
// district they very often did. A footprint standing in the carriageway is the
// defect being fixed. So a move is kept when it removes more road than it adds
// neighbour, and rejected when it does not; the previous rule compared the
// neighbour term against zero and never weighed the two.
let collided = 0;
for (const b of buildings) {
  if (staysPut(b)) continue;
  if (!b.shiftX && !b.shiftZ) continue;
  const was = neighbourOverlap(b, 0, 0);
  const now = neighbourOverlap(b, b.shiftX, b.shiftZ);
  const c0 = conflictOf(b, 0, 0);
  const pavedGain = c0 ? c0.hits / c0.total : 0;   // the whole conflict, since the move cleared it
  if (now - was <= pavedGain + 1e-9) continue;
  // the move made the packing worse: undo it and report rather than cascade
  collided += 1;
  unresolvedList.push({
    index: b.index,
    x: b.x,
    z: b.z,
    widthM: b.w,
    depthM: b.d,
    reason: "moving-it-clear-of-the-road-would-push-it-further-into-a-neighbour-than-the-road-it-left",
    neighbourOverlapBefore: Math.round(was * 100) / 100,
    neighbourOverlapAfter: Math.round(now * 100) / 100,
  });
  b.shiftX = 0;
  b.shiftZ = 0;
  moved -= 1;
}
console.log(`\nB4 building collisions: ${collided} moves undone and reported (test: the move must not cost more neighbour than the road it wins)`);

// ---- B6: a building loses the ground the carriageway has taken -------------
//
// The original rule (2026-08-27) was that a footprint is measured and therefore never
// resized and never deleted; only its position, which the aerial measures
// badly, could give way. That held while the residual was small. It is not: 236
// footprints still stand on paved surface after B0-B4, and 87 of them have half
// or more of their area in a carriageway or over the rails. Those are not
// buildings that can be nudged - they are buildings whose ground is claimed by
// the road network the author has accepted as correct, and no translation inside
// the aerial's own error budget reaches ground that is free.
//
// So the rule gains its missing half. The aerial measured that a building
// EXISTED, how big it was and which way it faced; where the road network says
// part of that ground is carriageway, the building is drawn without that part.
// The rectangle keeps its heading and one edge and is cut back on the other -
// never rotated, never grown, never moved by this step - and when what is left
// is too small to be a building it is not drawn at all. Both are recorded per
// building in the fit report with the original dimensions, so nothing measured
// is lost and the whole step can be read back or reversed.
//
// What this does NOT claim: that the 2025 carriageway is where the 1969 one
// was. Where the two disagree the road wins here because the road is the
// surface the simulator runs on and the one the review has been iterating on;
// the disagreement itself stays visible in REF-WRD-BUILDING-FIT-REPORT.
const MIN_SIDE_M = 2.0;      // narrower than this is not a building, it is a wall
const MIN_AREA_M2 = 8;       // a 2 x 4 m outbuilding is the smallest thing kept
const TRIM_STEP_M = 0.25;

/** Does a rectangle (centre offset in the building's own axes) stand clear? */
function rectClear(b, cx, cz, w, d, blocked = () => false) {
  const nx = Math.max(2, Math.ceil(w / SAMPLE_M));
  const nz = Math.max(2, Math.ceil(d / SAMPLE_M));
  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < nz; j += 1) {
      const lx = cx - w / 2 + (w * (i + 0.5)) / nx;
      const lz = cz - d / 2 + (d * (j + 0.5)) / nz;
      const x = b.x + b.shiftX + lx * b.hx + lz * -b.hz;
      const z = b.z + b.shiftZ + lx * b.hz + lz * b.hx;
      // pavedAt, not the raster: this is the acceptance test for the result, so
      // it has to be the same instrument the residual is measured with. The
      // raster's 0.5 m rounding would otherwise leave slivers it cannot see.
      if (pavedAt(x, z) || blocked(x, z)) return false;
    }
  }
  return true;
}

/**
 * Cut back from one edge until the rest is clear.
 * `axis` is "w" or "d"; `sign` is which edge moves in (+1 cuts the +local end).
 * Returns the surviving rectangle, or null if it never comes clear in size.
 */
function trimFrom(b, w, d, cx, cz, axis, sign, blocked) {
  const span = axis === "w" ? w : d;
  const limit = span - MIN_SIDE_M;
  for (let cut = TRIM_STEP_M; cut <= limit + 1e-9; cut += TRIM_STEP_M) {
    const nw = axis === "w" ? w - cut : w;
    const nd = axis === "d" ? d - cut : d;
    const ncx = axis === "w" ? cx - (sign * cut) / 2 : cx;
    const ncz = axis === "d" ? cz - (sign * cut) / 2 : cz;
    if (nw * nd < MIN_AREA_M2) return null;
    if (rectClear(b, ncx, ncz, nw, nd, blocked)) return { w: nw, d: nd, cx: ncx, cz: ncz, cut };
  }
  return null;
}

// 範囲を付けたときは、道から外へ動かした棟が隣の棟へ入った分を、隣の壁で切る。55% より多く失う棟は、動かさずに、次の B6 で
// 道の側を切る。
if (ROUTE_RANGE) {
  const cutAtNeighbour = [];
  indexBuildings();
  for (const b of buildings) {
    if (staysPut(b) || (!b.shiftX && !b.shiftZ)) continue;
    if (neighbourOverlap(b, b.shiftX, b.shiftZ) * b.w * b.d <= 1) continue;
    const blocked = (x, z) => insideBuilding(x, z, b);
    let best = null;
    for (const [axis, sign] of [["w", 1], ["w", -1], ["d", 1], ["d", -1]]) {
      const one = trimFrom(b, b.w, b.d, 0, 0, axis, sign, blocked);
      if (one && (!best || one.w * one.d > best.w * best.d)) best = one;
    }
    if (!best || best.w * best.d < 0.45 * b.w * b.d) { cutAtNeighbour.push(`${b.index} put back`); b.shiftX = 0; b.shiftZ = 0; continue; }
    cutAtNeighbour.push(`${b.index} ${b.w}x${b.d} -> ${best.w}x${best.d}`);
    b.shiftX += best.cx * b.hx + best.cz * -b.hz;
    b.shiftZ += best.cx * b.hz + best.cz * b.hx;
    b.w = best.w;
    b.d = best.d;
  }
  console.log(`\ncut at a neighbour's wall after the move: ${cutAtNeighbour.join(", ") || "none"}`);
}
for (const b of buildings) { b.translateX = b.shiftX; b.translateZ = b.shiftZ; }
let trimmed = 0;
let dropped = 0;
let trimmedArea = 0;
const trimList = [];
const dropList = [];
for (const b of buildings) {
  if (staysPut(b)) continue;
  if (!conflictOf(b, b.shiftX, b.shiftZ)) continue;
  // Try each of the four edges, then pairs of them, and keep the survivor with
  // the most area left. A corner over a kerb is cleared by one cut; a building
  // on the inside of a junction needs two.
  let best = null;
  for (const [axis, sign] of [["w", 1], ["w", -1], ["d", 1], ["d", -1]]) {
    const one = trimFrom(b, b.w, b.d, 0, 0, axis, sign);
    if (one && (!best || one.w * one.d > best.w * best.d)) best = one;
  }
  if (!best) {
    // Two cuts: a building on the inside of a junction is reached from two
    // sides at once and no single edge frees it.
    for (const widthSign of [1, -1]) {
      for (const depthSign of [1, -1]) {
        for (let cut = TRIM_STEP_M; cut <= b.w - MIN_SIDE_M + 1e-9; cut += TRIM_STEP_M) {
          const w1 = b.w - cut;
          if (w1 * b.d < MIN_AREA_M2) break;
          const cx1 = -(widthSign * cut) / 2;
          const two = trimFrom(b, w1, b.d, cx1, 0, "d", depthSign);
          if (two && (!best || two.w * two.d > best.w * best.d)) best = two;
        }
      }
    }
  }
  const originalArea = b.w * b.d;
  if (best) {
    trimmed += 1;
    trimmedArea += originalArea - best.w * best.d;
    trimList.push({
      index: b.index,
      widthM: b.w,
      depthM: b.d,
      trimmedWidthM: Math.round(best.w * 100) / 100,
      trimmedDepthM: Math.round(best.d * 100) / 100,
      lostFraction: Math.round((1 - (best.w * best.d) / originalArea) * 100) / 100,
    });
    // move the centre to the surviving rectangle's centre, in world axes
    b.shiftX += best.cx * b.hx + best.cz * -b.hz;
    b.shiftZ += best.cx * b.hz + best.cz * b.hx;
    b.w = best.w;
    b.d = best.d;
  } else {
    dropped += 1;
    b.dropped = true;
    const c = conflictOf(b, b.shiftX, b.shiftZ);
    dropList.push({
      index: b.index,
      x: Math.round((b.x + b.shiftX) * 10) / 10,
      z: Math.round((b.z + b.shiftZ) * 10) / 10,
      widthM: b.w,
      depthM: b.d,
      coveredFraction: c ? Math.round((c.hits / c.total) * 100) / 100 : 1,
      onTrack: c ? c.onTrack : false,
    });
  }
}
console.log(`\nB6 ground taken by the carriageway:`);
console.log(`  trimmed back to the kerb: ${trimmed} buildings, ${Math.round(trimmedArea).toLocaleString()} m2 of footprint given up`);
console.log(`  too little left to be a building, not drawn: ${dropped}`);

// ---- result -----------------------------------------------------------------
// Frozen rows go back exactly as they came in, whatever the passes did to them.
for (const b of buildings) {
  if (!staysPut(b)) continue;
  b.dropped = false;
  b.frozen = true;
}
const kept = buildings.filter((b) => !b.dropped);
const fittedHere = (b) => !b.frozen;
const shifted = kept.filter((b) => fittedHere(b) && (b.translateX || b.translateZ));
const shifts = shifted.map((b) => Math.hypot(b.translateX, b.translateZ)).sort((a, b) => a - b);
console.log(`\nfitted: ${shifted.length} buildings translated`);
if (shifts.length) {
  console.log(`  shift: median ${shifts[shifts.length >> 1].toFixed(2)} m, p90 ${shifts[Math.floor(shifts.length * 0.9)].toFixed(2)} m, max ${shifts.at(-1).toFixed(2)} m`);
}
let after = 0;
const residual = { graze: 0, quarter: 0, half: 0, buried: 0, track: 0 };
const residualDetail = [];
for (const b of kept) {
  if (!fittedHere(b)) continue;
  const c = conflictOf(b, b.shiftX, b.shiftZ);
  if (!c) continue;
  after += 1;
  const covered = c.hits / c.total;
  if (c.onTrack) residual.track += 1;
  if (covered >= 0.9) residual.buried += 1;
  else if (covered >= 0.5) residual.half += 1;
  else if (covered >= 0.25) residual.quarter += 1;
  else residual.graze += 1;
  residualDetail.push({
    index: b.index,
    x: Math.round((b.x + b.shiftX) * 10) / 10,
    z: Math.round((b.z + b.shiftZ) * 10) / 10,
    widthM: b.w,
    depthM: b.d,
    coveredFraction: Math.round(covered * 100) / 100,
    deepestM: Math.round(c.deepest * 100) / 100,
    onTrack: c.onTrack,
  });
}
console.log(`  buildings still overlapping paved surface: ${after} (was ${before.any})`);
console.log(`    <25% of footprint (a corner over the kerb): ${residual.graze}`);
console.log(`    25-50%: ${residual.quarter}   50-90%: ${residual.half}   >=90% (standing in the road): ${residual.buried}`);
console.log(`    inside the tram's clearance envelope: ${residual.track}`);
console.log(`  reported for review (unmovable or would collide): ${unresolvedList.length}`);

if (!WRITE) {
  console.log("\n(dry run - pass --write to save)");
} else {
  for (const b of kept) {
    if (!fittedHere(b)) continue;
    // b.x/b.z already carry the B0 field; b.shiftX/Z is the residual nudge plus
    // the re-centring a B6 trim implies.
    b.row[0] = Math.round((b.x + b.shiftX) * 100);
    b.row[1] = Math.round((b.z + b.shiftZ) * 100);
    b.row[3] = Math.round(b.w * 100);
    b.row[4] = Math.round(b.d * 100);
  }
  bpkg.buildings = kept.map((b) => b.row);
  if (EXTENSION_ONLY) bpkg.extension.count = kept.length - frozenBelow;
  if (EXTENSION_ONLY && !HOLD_FIELD) {
    bpkg.extension.fit = {
      fittedBy: "content/tamaden-1969/scripts/fit-buildings-to-roads.mjs --extension-only",
      fittedAt: new Date().toISOString(),
      movedCount: shifted.length,
      medianShiftM: shifts.length ? Math.round(shifts[shifts.length >> 1] * 100) / 100 : 0,
      maxShiftM: shifts.length ? Math.round(shifts.at(-1) * 100) / 100 : 0,
      trimmedCount: trimmed,
      droppedCount: dropped,
      report: "reference/annotations/REF-WRD-BUILDING-FIT-REPORT-EXTENSION.json",
    };
  }
  // B5: neither the position nor, now, the plan size is a pure reading off the
  // photograph, and the package has to say so.
  bpkg.provenance = bpkg.provenance ?? {};
  if (!EXTENSION_ONLY && !HOLD_FIELD) bpkg.provenance.position = {
    basis: "aerial-trace-fitted-to-road-network",
    fittedBy: "content/tamaden-1969/scripts/fit-buildings-to-roads.mjs",
    fittedAt: new Date().toISOString(),
    movedCount: shifted.length,
    medianShiftM: shifts.length ? Math.round(shifts[shifts.length >> 1] * 100) / 100 : 0,
    maxShiftM: shifts.length ? Math.round(shifts.at(-1) * 100) / 100 : 0,
    reportedCount: unresolvedList.length,
    note: "向き・存在は1961-69年航空写真の実測のまま。位置は道路網へ合わせて平行移動している。航空写真の登録誤差の実測（4–13m、非剛体）を超える移動はしない。",
  };
  // 引き直した道に掛かった分は、最初の当てはめの記録とは別に、数だけを足していく。
  if (HOLD_FIELD) {
    const start = bpkg.extension?.fromIndex ?? Infinity;
    const droppedBefore = buildings.filter((b) => b.dropped && b.index < start).length;
    const held = bpkg.provenance.roadRedrawnClip ?? { droppedCount: 0, droppedInExtensionCount: 0 };
    bpkg.provenance.roadRedrawnClip = {
      by: "content/tamaden-1969/scripts/fit-buildings-to-roads.mjs --hold-field",
      droppedCount: held.droppedCount + dropped,
      droppedInExtensionCount: held.droppedInExtensionCount + dropped - droppedBefore,
      note: "道を引き直したあと、新しい車道に入って残らなくなった建物の数。",
    };
    if (bpkg.extension) {
      bpkg.extension.fromIndex -= droppedBefore;
      bpkg.extension.count = kept.length - bpkg.extension.fromIndex;
    }
  }
  if (!EXTENSION_ONLY && !HOLD_FIELD) bpkg.provenance.footprintClip = {
    basis: "measured-then-clipped-to-the-road-network",
    trimmedCount: trimmed,
    trimmedAreaM2: Math.round(trimmedArea),
    droppedCount: dropped,
    keptCount: kept.length,
    note:
      "平行移動では車道・軌道から出られなかった建物について、道路網が舗装だと言う部分を建物から外した。"
      + `向きは変えず、片側の辺を残して反対側を${MIN_SIDE_M} m・${MIN_AREA_M2} m2 の下限まで切り戻し、`
      + "それでも残らないものは描画しない。実測した幅・奥行は REF-WRD-BUILDING-FIT-REPORT に1棟ずつ残してある。"
      + "2025年の車道が1969年の車道と同じだと主張するものではなく、両者が食い違う場所では道路を採ったという宣言である。",
  };
  writeFileSync(BUILDINGS_PATH, `${JSON.stringify(bpkg)}\n`, "utf8");
  console.log(`\nwrote ${BUILDINGS_PATH}  (${kept.length} buildings, ${dropped} not drawn)`);
  if (HOLD_FIELD) {
    for (const b of shifted) console.log(`  moved: index ${b.index}  ${b.translateX.toFixed(2)}, ${b.translateZ.toFixed(2)} m`);
    if (trimmed || dropped) console.log(`  trimmed ${trimmed}, not drawn ${dropped}: 当てはめの記録に残らないので、コミットの本文に書くこと`);
  } else writeFileSync(EXTENSION_ONLY ? REPORT_PATH.replace(".json", "-EXTENSION.json") : REPORT_PATH, `${JSON.stringify({
    schemaVersion: "0.1.0",
    id: EXTENSION_ONLY ? "REF-WRD-BUILDING-FIT-REPORT-EXTENSION" : "REF-WRD-BUILDING-FIT-REPORT",
    builtAt: new Date().toISOString(),
    constants: {
      maxShiftM: MAX_SHIFT_M,
      setbackM: SETBACK_M,
      frontageReachM: FRONTAGE_REACH_M,
      residualShiftM: RESIDUAL_SHIFT_M,
      trackClearanceHalfWidthM: TRACK_HALF_M,
      minSideM: MIN_SIDE_M,
      minAreaM2: MIN_AREA_M2,
    },
    conflictBefore: before,
    movedCount: shifted.length,
    trimmedCount: trimmed,
    droppedCount: dropped,
    keptCount: kept.length,
    stillOverlapping: after,
    residualSeverity: residual,
    note:
      "B0-B4で平行移動し、それでも車道・軌道に残るものをB6で切り戻すか描画から外した。"
      + "trimmed/dropped は実測footprintを引いた記録であり、1棟ずつ航空写真へ戻して判断できるよう原寸を残してある。",
    residual: residualDetail,
    trimmed: trimList,
    dropped: dropList,
    reported: unresolvedList,
  }, null, 2)}\n`, "utf8");
  if (!HOLD_FIELD) console.log(`wrote ${EXTENSION_ONLY ? REPORT_PATH.replace(".json", "-EXTENSION.json") : REPORT_PATH}`);
}
