// rebuild the carriageway the tram ran in, along the
// shared-track section, from the ROUTE AXIS - and say correctly WHICH STREET
// each stretch of it is.
//
// What this replaces, and why
// ---------------------------
// The first version of this step (reconstruct-246-mainline.mjs, 2026-08-24)
// treated the whole shared section, 369.29-1691.7 m, as one carriageway of the
// 国道246号 at one width. That was wrong, and the error was found by asking OSM
// a question the PLATEAU skeleton could not answer: which named street is the
// route actually inside?
//
//   route 350-430 m : an unnamed service street, 0.6-14 m off the axis
//   route 450-630 m : 道玄坂 (tertiary, 2-4 lanes), 0.3-3.3 m off the axis
//   route 650 m on  : 246 玉川通り (trunk), 0.7-8.5 m off the axis
//
// and, measuring the distance from the tram route to OSM's 246 mainline:
// 164 m at route 340-400 m, closing steadily to 35 m at 610 m and 0-14 m from
// 660 m onward. A 164 m post-war realignment of a national route over that
// distance is not credible; the straightforward reading is that the tram was
// not on the 246 there at all. Two independent things agree: the route
// document annotates the 上通 stop (661.4 m) as 「玉川通り」, and that is
// exactly where OSM's 玉川通り reaches the axis.
//
// So the tram climbed 道玄坂 and joined the 国道246号 near 上通. Calling the
// whole run "the 246" overstated ~270 m of it.
//
// What each part of the output rests on
// -------------------------------------
// CENTRELINE - measured. The route axis, traced off 1961-69 imagery
//   (REF-RTE-OPENCV-EDGE-TRACE-2026-08-13; the Shibuya throat from
//   REF-RTE-AERIAL-TRACK-TRACE). The tram ran in the street, so track centre
//   and carriageway centre are the same line. Unchanged by this revision - it
//   was always the part that was right.
// STREET IDENTITY - OSM, used as a modern control. Street names and
//   classifications are the one thing OSM can answer that neither PLATEAU nor
//   the photograph can, and identity is far more stable across 60 years than
//   position: 道玄坂 is still 道玄坂.
// WIDTH - declared assumption. No source resolves a 1969 kerb line. The value
//   per segment is the median of the PLATEAU road surfaces that lie on the axis
//   in that segment and are still a 1969-plausible size, falling back to the
//   standing REC-3 `roadHalfWidthM` where there are none.
//
// OSM licence: this step copies no OSM geometry. It reads name/highway/lanes to
// label segments, and those labels DO reach the output, so the fields that
// carry them are marked as OSM-derived and travel under ODbL - see
// `licence` in the emitted document and the Collective Database split in
// build-runtime-corridor.mjs.
//
//   node content/tamaden-1969/scripts/reconstruct-route-carriageway.mjs [--write] [--fromM] [--toM]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH, SPINE_LENGTH, SHARED_TRACK_START } from "../runtime/tamadenRoute.ts";
import { enuFromGeo } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const NETWORK_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-road-network-v1.json");
// the second extract covers 大橋—三軒茶屋. A way in both is read once.
const OSM_PATHS = ["shibuya-ohashi-highways.json", "ohashi-sangenjaya-highways.json"].map((f) => resolve(CONTENT_ROOT, "reference/raw/osm", f));
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-route-carriageway-v1.json");
// Where the carriageway half-width is already declared. Read, never written.
const WORLD_REC3_PATH = resolve(CONTENT_ROOT, "data/world/uemichi-ohashi-world-rec3.json");

const argv = process.argv.slice(2);
const WRITE = argv.includes("--write");
const argValue = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? Number(argv[i + 1]) : fallback;
};
const FROM_M = Math.max(SHARED_TRACK_START, argValue("--fromM", SHARED_TRACK_START));
// The whole traced line: past 大橋 the tram is in 玉川通り to 三軒茶屋.
const TO_M = Math.min(SPINE_LENGTH, argValue("--toM", SPINE_LENGTH));

const STATION_STEP_M = 5;
const PARALLEL_SEARCH_M = 18;
const PARALLEL_COS = 0.8;
const PLAUSIBLE_WIDTH_M = { min: 12, max: 30 };
// A street change has to persist before it is believed, or a single stray
// nearest-way hit chops the run into fragments.
const MIN_SEGMENT_STATIONS = 4;
// Streets OSM models as something a vehicle drives on. Footways, steps and
// platforms are not candidates for "which street was the tram in".
//
// motorway/motorway_link are excluded outright, and the reason is the whole
// point of this step. 首都高速3号渋谷線 was driven along this corridor in the
// early 1970s, ON TOP of 玉川通り. In plan it is therefore the nearest way for
// long stretches of the route, and a first run of this script duly reported the
// tram as having run in the Shuto Expressway for 695 m of its length. It did
// not exist in 1969. adopt-road-network.mjs already rejects the same system for
// the same reason.
const DRIVEABLE = new Set([
  "trunk", "primary", "secondary", "tertiary",
  "unclassified", "residential", "living_street", "service",
]);

const network = JSON.parse(readFileSync(NETWORK_PATH, "utf8"));
const declaredHalfWidthM = JSON.parse(readFileSync(WORLD_REC3_PATH, "utf8")).surfaces.roadHalfWidthM;
const DECLARED_WIDTH_M = declaredHalfWidthM * 2;

// ---- route frame ----
function frameAt(d) {
  const a = Math.max(0, d - 2);
  const b = Math.min(SPINE_LENGTH, d + 2);
  const dx = routeX(b) - routeX(a);
  const dz = routeZ(b) - routeZ(a);
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len;
  const tz = dz / len;
  return { x: routeX(d), z: routeZ(d), tx, tz, nx: tz, nz: -tx };
}
function segmentDistance(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const l2 = vx * vx + vz * vz;
  let t = l2 ? ((px - ax) * vx + (pz - az) * vz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return { distance: Math.hypot(px - (ax + vx * t), pz - (az + vz * t)), t };
}
const ROUTE_INDEX = [];
for (let d = 0; d <= SPINE_LENGTH; d += 1) ROUTE_INDEX.push({ d, x: routeX(d), z: routeZ(d) });
function nearestStation(x, z) {
  let best = Infinity;
  let bestD = 0;
  for (const s of ROUTE_INDEX) {
    const dist = (x - s.x) ** 2 + (z - s.z) ** 2;
    if (dist < best) { best = dist; bestD = s.d; }
  }
  const f = frameAt(bestD);
  return { distanceM: bestD, lateralM: (x - f.x) * f.nx + (z - f.z) * f.nz, offsetM: Math.sqrt(best) };
}
const median = (values) => {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

// ---- OSM: which street is the axis inside? ----
for (const path of OSM_PATHS) {
  if (existsSync(path)) continue;
  console.error(`missing ${path}\nOSM is git-ignored under ODbL; re-fetch it before running this step.`);
  process.exit(1);
}
const osmRaws = OSM_PATHS.map((path) => readFileSync(path));
const osmWays = [];
const seenWayIds = new Set();
for (const w of osmRaws.flatMap((raw) => JSON.parse(raw).elements)) {
  if (w.type !== "way" || seenWayIds.has(w.id)) continue;
  seenWayIds.add(w.id);
  if (!w.geometry || !w.tags || !DRIVEABLE.has(w.tags.highway)) continue;
  if (w.tags.highway === "service" && w.tags.service === "parking_aisle") continue;
  osmWays.push({
    id: w.id,
    highway: w.tags.highway,
    name: w.tags.name ?? w.tags["name:ja"] ?? null,
    ref: w.tags.ref ?? null,
    lanes: w.tags.lanes ? Number(w.tags.lanes) : null,
    points: w.geometry.map((g) => { const p = enuFromGeo(g.lat, g.lon); return [p.x, p.z]; }),
  });
}
const osmMeta = {
  sourceId: "REF-GEO-OSM-CORRIDOR-CONTROL",
  attribution: "© OpenStreetMap contributors",
  licence: "ODbL 1.0",
  licenceUrl: "https://www.openstreetmap.org/copyright",
  fetchedBytes: osmRaws.reduce((a, raw) => a + raw.length, 0),
  sha256: osmRaws.map((raw) => createHash("sha256").update(raw).digest("hex")).join(","),
  usage: "street identity (name / highway class / lane count) only; no OSM geometry is copied by this step",
};

function streetAt(d) {
  const f = frameAt(d);
  let best = null;
  for (const w of osmWays) {
    for (let i = 1; i < w.points.length; i += 1) {
      const a = w.points[i - 1];
      const b = w.points[i];
      // A street the tram ran ALONG, not one it crossed. Without this the
      // nearest way at a junction is the cross street - 山手通り was being
      // reported as the tram's own street for 15 m either side of where it
      // crosses 玉川通り.
      const ex = b[0] - a[0];
      const ez = b[1] - a[1];
      const el = Math.hypot(ex, ez) || 1;
      if (Math.abs((ex / el) * f.tx + (ez / el) * f.tz) < PARALLEL_COS) continue;
      const r = segmentDistance(f.x, f.z, a[0], a[1], b[0], b[1]);
      if (!best || r.distance < best.distance) best = { distance: r.distance, way: w };
    }
  }
  return best;
}

// ---- 1. label every station, then group into segments ----
const stations = [];
for (let d = FROM_M; d <= TO_M + 1e-9; d += STATION_STEP_M) {
  const hit = streetAt(d);
  const w = hit?.way;
  // A run never crosses 大橋, the old end of the line: the extension's runs are
  // measured on their own, so the 渋谷—大橋 segments keep what they measured.
  const key = `${w ? `${w.ref ?? ""}|${w.name ?? ""}|${w.highway}` : "none"}${d > ROUTE_LENGTH ? "|extension" : ""}`;
  stations.push({
    d,
    key,
    name: w?.name ?? null,
    ref: w?.ref ?? null,
    highway: w?.highway ?? null,
    lanes: w?.lanes ?? null,
    offsetM: hit ? Math.round(hit.distance * 100) / 100 : null,
  });
}
// collapse runs shorter than MIN_SEGMENT_STATIONS into their neighbour
const runs = [];
for (const s of stations) {
  const last = runs[runs.length - 1];
  if (last && last.key === s.key) last.items.push(s);
  else runs.push({ key: s.key, items: [s] });
}
// Absorb any run too short to be believed into whichever neighbour is longer,
// repeatedly, until every remaining run stands on its own.
for (let changed = true; changed; ) {
  changed = false;
  for (let i = 0; i < runs.length && runs.length > 1; i += 1) {
    if (runs[i].items.length >= MIN_SEGMENT_STATIONS) continue;
    const prev = runs[i - 1];
    const next = runs[i + 1];
    const into = !prev ? next : !next ? prev : (prev.items.length >= next.items.length ? prev : next);
    into.items.push(...runs[i].items);
    into.items.sort((a, b) => a.d - b.d);
    runs.splice(i, 1);
    // merging can leave two identical neighbours touching
    for (let k = 1; k < runs.length; ) {
      if (runs[k].key === runs[k - 1].key) {
        runs[k - 1].items.push(...runs[k].items);
        runs[k - 1].items.sort((a, b) => a.d - b.d);
        runs.splice(k, 1);
      } else k += 1;
    }
    changed = true;
    break;
  }
}

// ---- 2. width per segment ----
// Widths of PLATEAU road surfaces that lie ON the axis inside the segment and
// are still a 1969-plausible size. The modern surface is only usable as a
// sanity check, never as a 1969 measurement - see the header.
function plausibleWidthsIn(fromM, toM) {
  const out = [];
  for (let d = fromM; d <= toM; d += STATION_STEP_M) {
    const f = frameAt(d);
    let best = null;
    for (const edge of network.edges) {
      const pl = edge.polyline;
      for (let i = 1; i < pl.length; i += 1) {
        const r = segmentDistance(f.x, f.z, pl[i - 1][0], pl[i - 1][1], pl[i][0], pl[i][1]);
        if (r.distance > PARALLEL_SEARCH_M) continue;
        const ex = pl[i][0] - pl[i - 1][0];
        const ez = pl[i][1] - pl[i - 1][1];
        const el = Math.hypot(ex, ez) || 1;
        if (Math.abs((ex / el) * f.tx + (ez / el) * f.tz) < PARALLEL_COS) continue;
        if (edge.widthM < PLAUSIBLE_WIDTH_M.min || edge.widthM > PLAUSIBLE_WIDTH_M.max) continue;
        if (!best || r.distance < best.distance) best = { distance: r.distance, widthM: edge.widthM };
      }
    }
    if (best) out.push(best.widthM);
  }
  return out;
}

/** The label a run should carry: the most frequent named way in it. */
function dominantLabel(items) {
  const counts = new Map();
  for (const it of items) {
    if (!it.name && !it.ref) continue;
    const k = `${it.ref ?? ""}|${it.name ?? ""}|${it.highway ?? ""}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (!counts.size) {
    const fallback = items.find((it) => it.highway) ?? items[0];
    return { name: null, ref: null, highway: fallback?.highway ?? null };
  }
  const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const [ref, name, highway] = best[0].split("|");
  return { name: name || null, ref: ref || null, highway: highway || null };
}

const segments = runs.map((run) => {
  const first = run.items[0];
  const last = run.items[run.items.length - 1];
  const label = dominantLabel(run.items);
  const fromM = Math.round(first.d * 100) / 100;
  const toM = Math.round(last.d * 100) / 100;
  const widths = plausibleWidthsIn(fromM, toM);
  const fromSurface = widths.length ? Math.round(median(widths) * 10) / 10 : null;
  const lanes = [...new Set(run.items.map((s) => s.lanes).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  return {
    fromM,
    toM,
    lengthM: Math.round((toM - fromM) * 10) / 10,
    street: {
      name: label.name,
      ref: label.ref,
      highway: label.highway,
      lanes,
      basis: "osm-identity",
      meanOffsetM: Math.round((run.items.reduce((a, s) => a + (s.offsetM ?? 0), 0) / run.items.length) * 100) / 100,
    },
    widthM: fromSurface ?? DECLARED_WIDTH_M,
    widthBasis: fromSurface ? "median-of-plausible-plateau-surfaces-on-axis" : "standing-rec3-declared-assumption",
    plausibleSurfaceWidthsM: [...new Set(widths)].sort((a, b) => a - b),
  };
});

// ---- 3. centreline, superseded edges, side-street joins (unchanged in kind) ----
const centreline = [];
for (let d = FROM_M; d <= TO_M + 1e-9; d += STATION_STEP_M) {
  const f = frameAt(d);
  centreline.push([Math.round(f.x * 100) / 100, Math.round(f.z * 100) / 100]);
}
const widthAtStation = (d) => {
  for (const seg of segments) if (d >= seg.fromM - 1e-6 && d <= seg.toM + 1e-6) return seg.widthM;
  return DECLARED_WIDTH_M;
};

const supersededEdgeIds = [];
for (const edge of network.edges) {
  const pl = edge.polyline;
  let along = 0;
  let total = 0;
  for (let i = 1; i < pl.length; i += 1) {
    const mx = (pl[i - 1][0] + pl[i][0]) / 2;
    const mz = (pl[i - 1][1] + pl[i][1]) / 2;
    const segLen = Math.hypot(pl[i][0] - pl[i - 1][0], pl[i][1] - pl[i - 1][1]);
    total += segLen;
    const st = nearestStation(mx, mz);
    if (st.distanceM < FROM_M || st.distanceM > TO_M || st.offsetM > PARALLEL_SEARCH_M) continue;
    const f = frameAt(st.distanceM);
    const ex = pl[i][0] - pl[i - 1][0];
    const ez = pl[i][1] - pl[i - 1][1];
    const el = Math.hypot(ex, ez) || 1;
    if (Math.abs((ex / el) * f.tx + (ez / el) * f.tz) < PARALLEL_COS) continue;
    along += segLen;
  }
  if (total > 0 && along / total > 0.5) supersededEdgeIds.push(edge.id);
}

const superseded = new Set(supersededEdgeIds);
const sideStreetJoins = [];
for (const edge of network.edges) {
  if (superseded.has(edge.id) || edge.adoption.status !== "adopted") continue;
  for (const end of ["start", "end"]) {
    const pl = edge.polyline;
    const p = end === "start" ? pl[0] : pl[pl.length - 1];
    const inner = end === "start" ? pl[1] : pl[pl.length - 2];
    if (!inner) continue;
    const st = nearestStation(p[0], p[1]);
    if (st.distanceM < FROM_M || st.distanceM > TO_M) continue;
    const half = widthAtStation(st.distanceM) / 2;
    if (st.offsetM > half + 12) continue;
    if (nearestStation(inner[0], inner[1]).offsetM <= st.offsetM) continue;
    const side = Math.sign(st.lateralM) || 1;
    const f = frameAt(st.distanceM);
    const targetX = f.x + f.nx * half * side;
    const targetZ = f.z + f.nz * half * side;
    const movedM = Math.hypot(targetX - p[0], targetZ - p[1]);
    if (movedM < 0.5) continue;
    sideStreetJoins.push({
      edgeId: edge.id,
      end,
      fromPoint: [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100],
      toPoint: [Math.round(targetX * 100) / 100, Math.round(targetZ * 100) / 100],
      movedM: Math.round(movedM * 100) / 100,
      shortfallM: Math.round((st.offsetM - half) * 100) / 100,
    });
  }
}

const out = {
  schemaVersion: "0.2.0",
  id: "REF-GEO-ROUTE-CARRIAGEWAY-V1",
  frame: network.frame,
  supersedes: "REF-GEO-246-MAINLINE-RECONSTRUCTION-V1",
  licence: {
    note:
      "street.name / street.ref / street.highway / street.lanes は OpenStreetMap 由来である。"
      + "これらを含むこの文書と、これを取り込んだ配布物のうちOSM由来部分は ODbL 1.0 に従う。"
      + "中心線・幅・superseded・接続点はOSM由来ではない。",
    osmDerivedFields: ["segments[].street.name", "segments[].street.ref", "segments[].street.highway", "segments[].street.lanes"],
    attribution: "© OpenStreetMap contributors",
    licenceId: "ODbL-1.0",
  },
  provenance: {
    centreline: {
      basis: "measured",
      source: "route axis (TAMAGAWA_GEOREFERENCED_ROUTE)",
      sourceMasterIds: ["REF-RTE-OPENCV-EDGE-TRACE-2026-08-13", "REF-RTE-AERIAL-TRACK-TRACE", "GEO-GSI-ORT-02"],
      note: "1961-69年航空写真からtraceした軌道中心線。軌道は街路の中を走ったので軌道中心＝車道中心として扱える。",
    },
    streetIdentity: {
      basis: "osm-modern-control",
      note:
        "route軸に最も近いOSMの車道wayの name / highway / lanes を採る。"
        + "位置ではなく『どの街路か』を問うている。街路の同一性は位置より60年の変化に強く、道玄坂は今も道玄坂である。",
      osm: osmMeta,
    },
    width: {
      basis: "declared-assumption",
      note:
        "1969年の車道端を解像できる資料はない。区間ごとに、その区間で軸上にありなお1969年として妥当な幅に収まるPLATEAU道路面の中央値を採り、"
        + "該当が無い区間は world REC-3 が既に宣言している roadHalfWidthM×2 を使う。現況からの傍証であって1969年の計測値ではない。",
      standingDeclaredM: DECLARED_WIDTH_M,
      standingDeclaredBy: "data/world/uemichi-ohashi-world-rec3.json surfaces.roadHalfWidthM",
    },
    correction: {
      note:
        "2026-08-25、旧 REF-GEO-246-MAINLINE-RECONSTRUCTION-V1 が併用区間 369.29-1691.7m の全体を国道246号として単一幅で扱っていた誤りを正した。"
        + "OSM照会により、route軸上にあるのは 450-630m が道玄坂、650m以降が246玉川通りであると判明。"
        + "現代の246本線はroute 340-400mで164m離れており、660m以降で0-14mに収束する。約270mを246と称していたことになる。",
    },
    generatedBy: "content/tamaden-1969/scripts/reconstruct-route-carriageway.mjs",
    generatedAt: new Date().toISOString(),
  },
  carriageway: {
    id: "route-carriageway",
    fromM: Math.round(FROM_M * 100) / 100,
    toM: TO_M,
    stationStepM: STATION_STEP_M,
    polyline: centreline,
    segments,
  },
  supersededEdgeIds,
  sideStreetJoins,
  metrics: {
    stations: stations.length,
    segments: segments.length,
    supersededEdges: supersededEdgeIds.length,
    sideStreetJoins: sideStreetJoins.length,
  },
};

console.log(`scope ${out.carriageway.fromM}-${TO_M} m, ${stations.length} stations\n`);
console.log(`street identity along the axis (OSM):`);
for (const s of segments) {
  const label = [s.street.ref, s.street.name].filter(Boolean).join(" ") || `(unnamed ${s.street.highway ?? "-"})`;
  console.log(
    `  ${String(s.fromM).padStart(7)} - ${String(s.toM).padStart(7)} m  ${String(s.lengthM).padStart(6)} m  `
    + `${label.padEnd(22)} ${String(s.street.highway ?? "-").padEnd(12)} lanes=${s.street.lanes.join("/") || "-"}  `
    + `off=${s.street.meanOffsetM}m  width=${s.widthM}m (${s.widthBasis === "standing-rec3-declared-assumption" ? "declared" : "surface median"})`,
  );
}
console.log(`\nsuperseded edges ${supersededEdgeIds.length}, side-street joins ${sideStreetJoins.length}`);

if (WRITE) {
  writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
} else {
  console.log(`\n(dry run; pass --write)`);
}
