// F03-2a / F03-R1: trace the track centreline from 大坂 (CP-006) through
// Ohashi to Sangenjaya and turn it into alignment patches in the route file's
// own shape - one for the running 渋谷—大橋 route, one for the extension.
//
//   node content/tamaden-1969/scripts/trace-ohashi-sangenjaya.mjs [--profile] [--write]
//
// Why this is not the 2026-08-13 method. Two automatic corridor extractors
// already failed on the 1961-69 aerial (REF-RTE-AERIAL-TRACK-TRACE
// negativeResults: ridge search and texture smoothness both jumped ±50 m),
// and the OpenCV edge trace that did run picked up the edges of a road under
// widening. This stretch is easier in one decisive way: all of it
// is street track on 玉川通り (Wikipedia 東急玉川線; 1965-68 topographic map
// draws the tram inside the road band end to end), and that road was widened
// in 1962 to a corridor that has not moved since. Measured 2026-10-14/15:
//
//  - PLATEAU tran (2025) is a 40 m road area through 大坂 and from Ohashi to
//    just short of Sangenjaya, its midline within ±3 m of the OSM
//    carriageway midline.
//  - On the aerial, the frontage of the already-widened stretches and the
//    edges of the cleared widening strips elsewhere both sit on those PLATEAU
//    edges to 1–2 m.
//
// So the corridor is measured, not detected: OSM gives a guide line to walk
// along, PLATEAU gives the two road edges across it, and the track centre is
// taken as the middle of the widened road (Review 1 decision 1a — Wikipedia
// says the track bed was paved with the c.1964 widening, and trams on the
// widened stretches of the aerial run at the middle). The pre-widening paved
// band on the aerial runs 3.5–5 m north of it; that is recorded as the
// alternative, not used.
//
// The joints are solved with the same rules as propose-route-from-trace.mjs:
// straights the photo cannot tell apart are not split, a traced curve becomes
// the inscribed circle that best fits its own points, an untraced gap gets the
// gentlest circle the straights leave room for (and is marked derived).
//
// The trace starts at CP-006 because the lateral error found on 2026-10-15 starts there; the route
// before it (道玄坂, the 上通 junction) measured within 0–3 m and is kept,
// and the first curve leaves CP-006 on the kept segment's own end tangent.
// The chain is cut at Ohashi so the running route still ends there until
// F03-4 joins the extension on.
//
// 三軒茶屋の交差点の手前から先は、軌道が道路の中央から北西へ寄る（2026-12-23）。その分は
// shift-sangenjaya-track.mjs が、この当てはめの結果に足す。--write で書き直したら、続けて走らせる。
//
// Without --write nothing is written; the proposal is printed for review.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { fitLine, inscribedCurve } from "./lib/fit-alignment.mjs";
import { pointInRing } from "./lib/geometry2d.mjs";
import { enuFromGeo, geoFromEnu } from "../runtime/worldPlacement.ts";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const WRITE = process.argv.includes("--write");

// F03-R1 widened the trace back to 大坂: the Shibuya–Ohashi OSM
// extract supplies the guide east of Ohashi, the Shibuya-ward PLATEAU meshes
// the road area under it.
const OSM_PATHS = ["reference/raw/osm/shibuya-ohashi-highways.json", "reference/raw/osm/ohashi-sangenjaya-highways.json"].map((p) => resolve(CONTENT_ROOT, p));
const PLATEAU_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
// 53393574 and 53393584 are also in the Meguro package; the two copies are
// byte-identical (checked 2026-10-14), so the Setagaya ones cover both wards.
const PLATEAU_SOURCES = [
  { zip: "13112_setagaya-ku_pref_2025_citygml_1_op.zip", entries: ["53393573", "53393574", "53393583", "53393584"].map((mesh) => `udx/tran/${mesh}_tran_6697_op.gml`) },
  { zip: "shibuya-ohashi-plateau-source-subset-v3.zip", entries: ["53393575", "53393585", "53393586"].map((mesh) => `13113/udx/tran/${mesh}_tran_6697_op.gml`) },
];
// The trace starts here and keeps everything before it. CP-006 (913.8 m) is
// where that lateral error begins; 道玄坂 and the 上通 junction before it
// measured within 0–3 m of the road middle and stay as they are.
const START_CP = "CP-006";
const ROUTE_PATH = resolve(CONTENT_ROOT, "data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json");
const TRACE_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-RTE-AERIAL-TRACK-TRACE.json");

// GEO-GSI-ORT-02 ground sample distance; the yardstick for "is it real?".
const PIXEL_M = 0.97;

const norm360 = (d) => ((d % 360) + 360) % 360;
const headingOf = (v) => norm360((Math.atan2(v[1], v[0]) * 180) / Math.PI);
const toEnu = (lat, lon) => { const p = enuFromGeo(lat, lon); return [p.x, p.z]; };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---- 1. guide line: middle of the two OSM carriageways ----------------------
const trunkById = new Map();
for (const path of OSM_PATHS) {
  for (const w of JSON.parse(readFileSync(path, "utf8")).elements) {
    if (w.type === "way" && w.tags.highway === "trunk" && (w.tags.name ?? "").startsWith("玉川通り")) trunkById.set(w.id, w);
  }
}
const trunk = [...trunkById.values()];
function chainWays(ways) {
  const pool = [...ways];
  const chains = [];
  while (pool.length) {
    const first = pool.shift();
    let seq = first.nodes.map((id, i) => [id, first.geometry[i]]);
    for (let grown = true; grown;) {
      grown = false;
      for (const w of pool) {
        const pairs = w.nodes.map((id, i) => [id, w.geometry[i]]);
        if (w.nodes[0] === seq.at(-1)[0]) { seq = seq.concat(pairs.slice(1)); }
        else if (w.nodes.at(-1) === seq[0][0]) { seq = pairs.slice(0, -1).concat(seq); }
        else continue;
        pool.splice(pool.indexOf(w), 1);
        grown = true;
        break;
      }
    }
    chains.push(seq.map(([, g]) => toEnu(g.lat, g.lon)));
  }
  return chains.sort((a, b) => b.length - a.length);
}
const [carriageA, carriageB] = chainWays(trunk);
function resample(poly, step) {
  const out = [poly[0]];
  let carry = 0;
  for (let i = 1; i < poly.length; i += 1) {
    const L = dist(poly[i - 1], poly[i]);
    let t = step - carry;
    while (t <= L) { out.push([poly[i - 1][0] + ((poly[i][0] - poly[i - 1][0]) * t) / L, poly[i - 1][1] + ((poly[i][1] - poly[i - 1][1]) * t) / L]); t += step; }
    carry = L - (t - step);
  }
  return out;
}
function nearestOn(poly, q) {
  let best = { d: Infinity, p: null };
  for (let i = 1; i < poly.length; i += 1) {
    const a = poly[i - 1], b = poly[i];
    const ab = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * ab[0] + (q[1] - a[1]) * ab[1]) / (ab[0] ** 2 + ab[1] ** 2 || 1)));
    const p = [a[0] + ab[0] * t, a[1] + ab[1] * t];
    const d = dist(p, q);
    if (d < best.d) best = { d, p };
  }
  return best;
}
// Walk the carriageway that starts on the Shibuya side so the guide runs
// toward Sangenjaya, the direction of increasing route distance. u stays
// measured from CP-010's foot (the Ohashi end), negative back toward 大坂.
const routeDoc = JSON.parse(readFileSync(ROUTE_PATH, "utf8"));
const cpEnu = (id) => { const cp = routeDoc.geometry.controlPoints.find((c) => c.id === id); return toEnu(cp.latitudeDeg, cp.longitudeDeg); };
const cp10 = cpEnu("CP-010");
const startCp = cpEnu(START_CP);
const walk = dist(carriageA[0], startCp) < dist(carriageB[0], startCp) ? carriageA : carriageB;
const other = walk === carriageA ? carriageB : carriageA;
const rawGuide = resample(walk, 2).map((q) => {
  const { p } = nearestOn(other, q);
  return [(q[0] + p[0]) / 2, (q[1] + p[1]) / 2];
});
// ±30 m box smoothing: lane changes and merge tapers shift a carriageway line
// by metres without the road itself moving.
const guideSmooth = rawGuide.map((_, i) => {
  const s = rawGuide.slice(Math.max(0, i - 15), i + 16);
  return [s.reduce((a, p) => a + p[0], 0) / s.length, s.reduce((a, p) => a + p[1], 0) / s.length];
});
const guide = resample(guideSmooth, 1);
const guideS = [0];
for (let i = 1; i < guide.length; i += 1) guideS.push(guideS[i - 1] + dist(guide[i - 1], guide[i]));
let iCp10 = 0;
guide.forEach((p, i) => { if (dist(p, cp10) < dist(guide[iCp10], cp10)) iCp10 = i; });
const U0 = guideS[iCp10];
const guideAt = (u) => {
  const s = u + U0;
  let i = guideS.findIndex((v) => v >= s);
  if (i <= 0) i = 1;
  const t = (s - guideS[i - 1]) / (guideS[i] - guideS[i - 1]);
  const p = [guide[i - 1][0] + (guide[i][0] - guide[i - 1][0]) * t, guide[i - 1][1] + (guide[i][1] - guide[i - 1][1]) * t];
  const d = [guide[i][0] - guide[i - 1][0], guide[i][1] - guide[i - 1][1]];
  const L = Math.hypot(d[0], d[1]);
  return { p, n: [-d[1] / L, d[0] / L] };
};
console.log(`OSM guide: ${guide.length} m, CP-010 lies ${dist(guide[iCp10], cp10).toFixed(2)} m off it`);

// ---- 2. PLATEAU road area --------------------------------------------------
const rings = [];
const plateauEntries = PLATEAU_SOURCES.flatMap((src) => src.entries.map((entry) => ({ zip: resolve(PLATEAU_DIR, src.zip), entry })));
for (const { zip, entry } of plateauEntries) {
  const r = spawnSync("unzip", ["-p", zip, entry], { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`unzip failed for ${entry}: ${r.stderr}`);
  for (const m of r.stdout.matchAll(/<gml:posList[^>]*>([^<]+)<\/gml:posList>/g)) {
    const v = m[1].trim().split(/\s+/).map(Number);
    const ring = [];
    for (let i = 0; i + 2 < v.length; i += 3) ring.push(toEnu(v[i], v[i + 1]));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    rings.push({ ring, minX, maxX, minZ, maxZ });
  }
}
const CELL = 50;
const grid = new Map();
for (const r of rings) {
  for (let gx = Math.floor(r.minX / CELL); gx <= Math.floor(r.maxX / CELL); gx += 1) {
    for (let gz = Math.floor(r.minZ / CELL); gz <= Math.floor(r.maxZ / CELL); gz += 1) {
      const k = `${gx},${gz}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(r);
    }
  }
}
function onRoad([x, z]) {
  for (const r of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
    if (x < r.minX || x > r.maxX || z < r.minZ || z > r.maxZ) continue;
    if (pointInRing(x, z, r.ring)) return true;
  }
  return false;
}
console.log(`PLATEAU tran: ${rings.length} polygons from ${plateauEntries.length} meshes`);

// ---- 3. measure the corridor across the guide every metre -------------------
const uOf = (q) => { let best = 0; guide.forEach((p, i) => { if (dist(p, q) < dist(guide[best], q)) best = i; }); return guideS[best] - U0; };
const U_START = Math.floor(uOf(startCp)) - 10;
// Far enough past Sangenjaya for the stub; the guide itself runs on to Komazawa.
const U_END = Math.min(1920, Math.floor(guideS.at(-1) - U0) - 1);
const HALF = 30;
const STEP = 0.25;
const across = [];
for (let u = U_START; u <= U_END; u += 1) {
  const { p, n } = guideAt(u);
  const at = (v) => onRoad([p[0] + n[0] * v, p[1] + n[1] * v]);
  if (!at(0)) { across.push({ u, mid: null }); continue; }
  // Neighbouring road polygons do not always share their edge exactly; a
  // seam under a metre is a gap in the data, not the edge of the road.
  const SEAM_M = 1;
  const walkOut = (sign) => {
    let edge = 0;
    for (let v = STEP; v <= HALF; v += STEP) {
      if (at(sign * v)) edge = v;
      else if (v - edge > SEAM_M) break;
    }
    return sign * edge;
  };
  const left = walkOut(1);
  const right = walkOut(-1);
  const width = left - right;
  // Junction mouths and side-road aprons open the road area sideways; only a
  // section that looks like the corridor itself is allowed to vote.
  const usable = left < HALF && right > -HALF && width > 28 && width < 44;
  across.push({ u, mid: usable ? (left + right) / 2 : null, width });
}
const traceU = [];
for (let u = U_START; u <= U_END - 20; u += 5) traceU.push(u);
const tracePoints = traceU.map((u) => {
  const votes = across.filter((a) => a.mid !== null && Math.abs(a.u - u) < 40).map((a) => a.mid).sort((a, b) => a - b);
  // Cross streets and junction mouths blank out whole metres; a quarter of
  // the 80 m window still pins the midline, fewer falls back to the guide.
  const off = votes.length >= 20 ? votes[Math.floor(votes.length / 2)] : 0;
  const { p, n } = guideAt(u);
  return { u, p: [p[0] + n[0] * off, p[1] + n[1] * off], offsetFromGuideM: off, source: votes.length >= 20 ? "plateau-midline" : "osm-guide" };
});
if (process.argv.includes("--profile")) {
  // Heading of the trace points over ±20 m, the reading the runs below are
  // declared from.
  for (let i = 4; i < tracePoints.length - 4; i += 4) {
    const a = tracePoints[i - 4].p, b = tracePoints[i + 4].p;
    console.log(`u ${String(tracePoints[i].u).padStart(5)}  heading ${headingOf([b[0] - a[0], b[1] - a[1]]).toFixed(2)}  offset ${tracePoints[i].offsetFromGuideM.toFixed(2)} ${tracePoints[i].source}`);
  }
  process.exit(0);
}
const widths = across.filter((a) => a.mid !== null).map((a) => a.width).sort((a, b) => a - b);
console.log(`corridor: ${widths.length} usable sections, width median ${widths[Math.floor(widths.length / 2)].toFixed(1)} m; ${tracePoints.filter((t) => t.source === "osm-guide").length} of ${tracePoints.length} trace points fell back to the guide`);

// ---- 4. declared runs (read from the heading profile, --profile) -----------
// u is metres along the guide from CP-010's foot. Back toward 大坂:
// the 大坂上 bend from 147° to 161° up to about -670, 160.8° to -510, a
// gentle easing to ~158.5°, the 目黒川 bend down to 147° by about -100.
// Forward (F03-2a Review 1): 147° to ~770, 146° to ~1,225, a dip to 141°,
// back up to 152.5° by ~1,450, then the Sangenjaya bend down to 126° and 120°.
// Each flat stretch is a straight; the stretches whose heading moves steadily
// are traced curves. The joints between flats with nothing traced get derived
// radii. Ranges stop short of the bends so the straights do not absorb them.
//
// -400..-290 (大坂下) is the one stretch where the road area cannot be
// measured: the 2025 road there carries the 首都高 大橋 JCT ramps and is wider
// than any 1962 section, so those trace points are the OSM guide itself.
const RUNS = [
  { kind: "arc", from: -768, to: -672, note: "大坂上の曲がり" },
  { kind: "line", from: -655, to: -515 },
  { kind: "arc", from: -500, to: -420 },
  { kind: "line", from: -400, to: -290, note: "大坂下。道路区域を測れずOSM案内線" },
  { kind: "arc", from: -270, to: -110, note: "目黒川を渡る曲がり" },
  { kind: "line", from: -90, to: 770 },
  { kind: "line", from: 800, to: 1225 },
  { kind: "line", from: 1265, to: 1320 },
  { kind: "arc", from: 1340, to: 1430 },
  { kind: "line", from: 1445, to: 1485 },
  { kind: "arc", from: 1500, to: 1610, note: "三軒茶屋の曲がり（玉川通りが南西へ向きを変える）" },
  { kind: "line", from: 1630, to: 1700 },
  { kind: "line", from: 1770, to: 1880, note: "三軒茶屋の先、駒沢方面への先端" },
];
const pointsIn = (run) => tracePoints.filter((t) => t.u >= run.from && t.u <= run.to).map((t) => t.p);
const oriented = (P) => {
  const f = fitLine(P);
  if ((P.at(-1)[0] - P[0][0]) * f.dir[0] + (P.at(-1)[1] - P[0][1]) * f.dir[1] < 0) f.dir = [-f.dir[0], -f.dir[1]];
  return f;
};

// What stays: the running route up to START_CP, which it leaves with the end
// tangent of its own segment into that point. A zero-length "kept" line with
// that heading makes the first joint tangent to it.
const startTangentDeg = routeDoc.geometry.horizontalSegments.find((g) => g.endControlPointId === START_CP).endTangentDeg;
const L0 = { point: startCp, dir: [Math.cos((startTangentDeg * Math.PI) / 180), Math.sin((startTangentDeg * Math.PI) / 180)] };

const lines = [{ fit: L0, first: startCp, last: startCp, kept: true }];
for (const run of RUNS) {
  if (run.kind === "line") {
    const P = pointsIn(run);
    lines.push({ fit: oriented(P), first: P[0], last: P.at(-1), run });
  } else {
    lines.at(-1).arcAfter = { ...run, P: pointsIn(run) };
  }
}

const curves = [];
for (let i = 0; i < lines.length - 1; i += 1) {
  const A = lines[i];
  const B = lines[i + 1];
  const probe = inscribedCurve(A.fit, B.fit, A.last, B.first, null);
  if (!probe.ok) throw new Error(`joint ${i}: ${probe.reason}`);
  let curve;
  let basis;
  let fitNote = "";
  if (A.arcAfter) {
    let best = null;
    for (let R = 20; R <= probe.maxRadiusM; R += 1) {
      const c = inscribedCurve(A.fit, B.fit, A.last, B.first, R);
      if (!c.ok) continue;
      let ss = 0;
      let mx = 0;
      for (const [x, z] of A.arcAfter.P) {
        const d = Math.abs(Math.hypot(x - c.center[0], z - c.center[1]) - c.radiusM);
        ss += d * d;
        mx = Math.max(mx, d);
      }
      const rms = Math.sqrt(ss / A.arcAfter.P.length);
      if (!best || rms < best.rms) best = { c, rms, mx };
    }
    curve = best.c;
    // At Ohashi the kept straight is itself 5° off the road, so no circle
    // tangent to it can sit on the traced points; the radius is still the
    // best of those that can, but it is not a reading of the photo.
    basis = best.rms <= 2 * PIXEL_M ? "measured-inscribed" : "constrained-by-kept-straight";
    fitNote = `trace点 RMS ${best.rms.toFixed(2)} m / 最大 ${best.mx.toFixed(2)} m`;
    curve.arcFit = { rmsM: Number(best.rms.toFixed(2)), maxM: Number(best.mx.toFixed(2)) };
  } else {
    curve = probe;
    basis = "derived-max-radius";
    fitNote = "曲線は未trace。置ける最大半径（導出）";
  }
  console.log(`joint ${i}: 折れ ${probe.deflectionDeg}° ${probe.turn === "left" ? "左" : "右"} → R${curve.radiusM} (${basis}) ${fitNote}`);
  curves.push({ curve, basis, note: A.arcAfter?.note });
}

// ---- 5. the chain, from START_CP -------------------------------------------
const segments = [];
let cursor = startCp;
lines.forEach((line, i) => {
  const c = curves[i];
  const end = c ? c.curve.ts : (() => {
    const t = (line.last[0] - line.fit.point[0]) * line.fit.dir[0] + (line.last[1] - line.fit.point[1]) * line.fit.dir[1];
    return [line.fit.point[0] + line.fit.dir[0] * t, line.fit.point[1] + line.fit.dir[1] * t];
  })();
  segments.push({
    type: "line",
    basis: line.kept ? "kept-current-route" : "measured",
    start: cursor, end,
    lengthM: dist(cursor, end),
    headingDeg: headingOf(line.fit.dir),
    ...(line.kept ? {} : { rmsResidualM: line.fit.rmsResidualM, maxResidualM: line.fit.maxResidualM }),
  });
  if (!c) return;
  const h0 = headingOf(line.fit.dir);
  segments.push({
    type: "arc",
    basis: c.basis,
    start: c.curve.ts, end: c.curve.st, center: c.curve.center,
    radiusM: c.curve.radiusM, turn: c.curve.turn, sweepDeg: c.curve.sweepDeg,
    lengthM: c.curve.lengthM,
    startTangentDeg: h0,
    endTangentDeg: headingOf(lines[i + 1].fit.dir),
    ...(c.curve.arcFit ? { tracePointFit: c.curve.arcFit } : {}),
    ...(c.note ? { note: c.note } : {}),
  });
  cursor = c.curve.st;
});
let chainage = 0;
for (const s of segments) { s.fromM = chainage; chainage += s.lengthM; }

function polyline(seg, step = 1) {
  const n = Math.max(2, Math.ceil(seg.lengthM / step));
  if (seg.type === "line") return Array.from({ length: n + 1 }, (_, i) => [seg.start[0] + ((seg.end[0] - seg.start[0]) * i) / n, seg.start[1] + ((seg.end[1] - seg.start[1]) * i) / n]);
  const a0 = Math.atan2(seg.start[1] - seg.center[1], seg.start[0] - seg.center[0]);
  let d = Math.atan2(seg.end[1] - seg.center[1], seg.end[0] - seg.center[0]) - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Array.from({ length: n + 1 }, (_, i) => [seg.center[0] + Math.cos(a0 + (d * i) / n) * seg.radiusM, seg.center[1] + Math.sin(a0 + (d * i) / n) * seg.radiusM]);
}
const sample = segments.flatMap((s) => polyline(s, 1));
const nearestSample = (q) => Math.min(...sample.map((s) => dist(s, q)));

// ---- 6. checks -------------------------------------------------------------
let worstKink = 0;
let worstGap = 0;
for (let i = 1; i < segments.length; i += 1) {
  const prevEnd = segments[i - 1].type === "arc" ? segments[i - 1].endTangentDeg : segments[i - 1].headingDeg;
  const nextStart = segments[i].type === "arc" ? segments[i].startTangentDeg : segments[i].headingDeg;
  const k = Math.abs(norm360(prevEnd - nextStart + 180) - 180);
  worstKink = Math.max(worstKink, k);
  worstGap = Math.max(worstGap, dist(segments[i - 1].end, segments[i].start));
}
const lastU = RUNS.at(-1).to;
const residuals = tracePoints.filter((t) => t.u >= RUNS[0].from && t.u <= lastU).map((t) => ({ u: t.u, d: nearestSample(t.p) }));
const rms = Math.sqrt(residuals.reduce((a, r) => a + r.d * r.d, 0) / residuals.length);
const worst = residuals.reduce((a, r) => (r.d > a.d ? r : a));
// How far the current route moves in the stretch this proposal replaces.
const chainageOnRoute = (q) => {
  let best = { d: Infinity, m: 0 };
  for (let m = 0; m <= ROUTE_LENGTH; m += 0.5) {
    const d = dist([routeX(m), routeZ(m)], q);
    if (d < best.d) best = { d, m };
  }
  return best.m;
};
const cp9RouteM = chainageOnRoute(startCp);
const shift = [];
for (let m = Math.ceil(cp9RouteM); m <= ROUTE_LENGTH; m += 10) shift.push({ routeM: m, shiftM: Number(nearestSample([routeX(m), routeZ(m)]).toFixed(2)) });
shift.push({ routeM: ROUTE_LENGTH, shiftM: Number(nearestSample([routeX(ROUTE_LENGTH), routeZ(ROUTE_LENGTH)]).toFixed(2)) });
const maxShift = shift.reduce((a, s) => (s.shiftM > a.shiftM ? s : a));
console.log("\n--- 線形 ---");
for (const s of segments) {
  console.log(`  ${s.fromM.toFixed(1).padStart(7)} m  ${s.type === "arc" ? `曲線 R${s.radiusM} ${s.turn === "left" ? "左" : "右"} ${s.sweepDeg}°` : `直線 方位 ${s.headingDeg.toFixed(3)}°`}  長 ${s.lengthM.toFixed(1)} m  ${s.basis}`);
}
console.log(`  総延長（${START_CP}から） ${chainage.toFixed(1)} m / 折れ角 最大 ${worstKink.toFixed(6)}° / 隙間 最大 ${worstGap.toFixed(6)} m`);
console.log(`  trace点への残差 RMS ${rms.toFixed(2)} m / 最大 ${worst.d.toFixed(2)} m (u=${worst.u})`);
console.log(`  今routeの移動: ${START_CP}(route ${cp9RouteM.toFixed(1)} m)以降、最大 ${maxShift.shiftM} m (route ${maxShift.routeM} m)`);

// ---- 7. split at Ohashi, then route-schema control points ------------------
// The running route has to keep ending at Ohashi until F03-4 joins the two
// (F03-2b decision 3), so the chain is cut where the old CP-010 - the Ohashi
// end, a place the stop and the depot lead are measured from - falls on it.
// The cut point keeps the id CP-010; the extension continues from it.
const splitAt = (() => {
  let best = { d: Infinity, seg: 0, t: 0 };
  segments.forEach((s, i) => {
    const pts = polyline(s, 0.25);
    pts.forEach((q, k) => { const d = dist(q, cp10); if (d < best.d) best = { d, seg: i, t: k / (pts.length - 1) }; });
  });
  return best;
})();
const splitSeg = segments[splitAt.seg];
if (splitSeg.type !== "line") throw new Error("Ohashi falls on a curve; splitting an arc is not implemented");
const splitPoint = [splitSeg.start[0] + (splitSeg.end[0] - splitSeg.start[0]) * splitAt.t, splitSeg.start[1] + (splitSeg.end[1] - splitSeg.start[1]) * splitAt.t];
const runningSegments = [...segments.slice(0, splitAt.seg), { ...splitSeg, end: splitPoint, lengthM: dist(splitSeg.start, splitPoint) }].filter((s) => s.lengthM > 1e-6);
const extensionSegments = [{ ...splitSeg, start: splitPoint, lengthM: dist(splitPoint, splitSeg.end) }, ...segments.slice(splitAt.seg + 1)];
const runningLengthM = runningSegments.reduce((a, s) => a + s.lengthM, 0);
console.log(`  大橋で分割: 旧CP-010から ${splitAt.d.toFixed(2)} m、${START_CP}から ${runningLengthM.toFixed(1)} m（渋谷から ${(cp9RouteM + runningLengthM).toFixed(1)} m）`);

// 直線は linear、円曲線は arc（半径と両端の向き）として route の形にする。2026-11-11 までは
// 円曲線を区間ごとのエルミート曲線で近似していた。
function toRouteSchema(segs, firstId, firstRole, idFor, lastId) {
  const controlPoints = [];
  const horizontalSegments = [];
  const pushCp = (pos, tangentDeg, role, id) => {
    const g = geoFromEnu(pos[0], pos[1]);
    controlPoints.push({
      id,
      longitudeDeg: Math.round(g.longitudeDeg * 1e7) / 1e7,
      latitudeDeg: Math.round(g.latitudeDeg * 1e7) / 1e7,
      elevationM: null,
      localEnu: [Math.round(pos[0] * 100) / 100, Math.round(pos[1] * 100) / 100],
      tangentDeg: Math.round(tangentDeg * 1e4) / 1e4,
      role,
    });
  };
  const first = segs[0];
  pushCp(first.start, first.type === "arc" ? first.startTangentDeg : first.headingDeg, firstRole, firstId);
  segs.forEach((s, i) => {
    const startId = controlPoints.at(-1).id;
    const endTangent = s.type === "arc" ? s.endTangentDeg : s.headingDeg;
    const id = i === segs.length - 1 && lastId ? lastId : idFor(controlPoints.length);
    pushCp(s.end, endTangent, s.type === "arc" ? "curve-end" : "line-end", id);
    const endId = controlPoints.at(-1).id;
    if (s.type === "line") {
      horizontalSegments.push({ id: `ALG-${startId}-${endId}-LINEAR`, startControlPointId: startId, endControlPointId: endId, interpolation: "linear" });
      return;
    }
    horizontalSegments.push({
      id: `ALG-${startId}-${endId}-ARC`, startControlPointId: startId, endControlPointId: endId, interpolation: "arc",
      radiusM: Math.round(s.radiusM * 100) / 100,
      startTangentDeg: Math.round(s.startTangentDeg * 1e4) / 1e4, endTangentDeg: Math.round(s.endTangentDeg * 1e4) / 1e4,
    });
  });
  return { controlPoints, horizontalSegments };
}
// The kept line at START_CP carries no geometry of its own: the first curve
// starts on it within centimetres (the inscribed circle's tangent point,
// solved numerically), so it is dropped and the curve starts at START_CP.
const runningOwn = runningSegments.filter((s) => s.basis !== "kept-current-route" || s.lengthM > 0.5);
runningOwn[0] = { ...runningOwn[0], start: startCp };
const running = toRouteSchema(runningOwn, START_CP, "kept-current-route", (i) => `CP-R${String(i).padStart(3, "0")}`, "CP-010");
const extension = toRouteSchema(extensionSegments, "CP-010", "ohashi-end", (i) => `CP-E${String(i).padStart(3, "0")}`);
const replacedIds = routeDoc.geometry.controlPoints.map((c) => c.id).slice(routeDoc.geometry.controlPoints.findIndex((c) => c.id === START_CP) + 1);

const round2 = (p) => p.map((v) => Math.round(v * 100) / 100);
const out = {
  schemaVersion: "0.1.0",
  id: "REF-RTE-OHASHI-SANGENJAYA-ALIGNMENT-PROPOSAL",
  displayName: "大坂—三軒茶屋 軌道線形の反映案（F03-2a、F03-R1で大坂まで延長）",
  generatedAt: new Date().toISOString(),
  generatedBy: "content/tamaden-1969/scripts/trace-ohashi-sangenjaya.mjs",
  frame: "tamaden-local-enu-v1",
  // Review R1 (2026-10-15) approved this and the running route was patched
  // from it; a re-run after that measures against the patched route.
  status: "approved-r1-applied-running-route",
  review: {
    history: [
      { id: "F03-2a Review 1", date: "2026-10-15", decisions: { lateralPosition: "1a: 拡幅（1962年）後の道路区域の中央。拡幅前の舗装帯は採らない", ohashiJoint: "2a: 大橋の継ぎ目は今routeを引き直してつなぐ" } },
      { id: "F03-R0", date: "2026-10-15", decisions: { lateralPosition: "R0-1: 同じ方法を大坂（CP-006）まで広げる" } },
    ],
  },
  method: {
    guide: "OSM玉川通り（REF-GEO-OSM-CORRIDOR-CONTROL、-OHASHI-SANGENJAYA）上下車線の中間線を±30 m平滑化。道路の同定と歩く向きにだけ使う",
    centre: "PLATEAU tran（13113・13110・13112）の道路区域を案内線の直角方向に1 mごとに測り、幅28〜44 mの断面だけで中央のずれを取り、±40 mの中央値を5 mごとのtrace点とする。測れない所（大坂下、三軒茶屋の先）は案内線そのもの",
    check: "1961–69年航空写真（GEO-GSI-ORT-02）で、拡幅済み区間の建物並びと拡幅用地の縁がPLATEAUの縁に1〜2 mで重なることを目視確認。1965–68年地形図で路面軌道記号が道路帯の中にあることを確認",
    joints: "propose-route-from-trace.mjs と同じ規則。traceした曲線は両直線に接する条件で点に最も合う半径、未traceの継ぎ目は置ける最大半径（derived）",
  },
  reconstruction: {
    level: "REC-2（線形）／REC-3（道路内の左右位置）",
    horizontalUncertaintyM: 4,
    note: "道路区域そのものは実測。軌道を道路の中央に置くのは、1964年頃の道路拡張とともに軌道敷を舗装したという記述と、拡幅済み区間で電車が中央付近を走る航空写真による推定",
  },
  corridor: {
    widthMedianM: Number(widths[Math.floor(widths.length / 2)].toFixed(1)),
    tracePointsFromPlateau: tracePoints.filter((t) => t.source === "plateau-midline").length,
    tracePointsFromGuide: tracePoints.filter((t) => t.source === "osm-guide").length,
  },
  continuity: { worstKinkDeg: Number(worstKink.toFixed(6)), worstGapM: Number(worstGap.toFixed(6)) },
  fitToTracePoints: { rmsM: Number(rms.toFixed(2)), maxM: Number(worst.d.toFixed(2)), maxAtGuideM: worst.u },
  startControlPointId: START_CP,
  lengthFromStartM: Number(chainage.toFixed(2)),
  ohashiSplit: {
    controlPointId: "CP-010",
    fromStartM: Number(runningLengthM.toFixed(2)),
    fromShibuyaM: Number((cp9RouteM + runningLengthM).toFixed(2)),
    offsetFromOldCp010M: Number(splitAt.d.toFixed(2)),
  },
  currentRouteChange: {
    fromRouteM: Number(cp9RouteM.toFixed(1)),
    maxShiftM: maxShift.shiftM,
    maxShiftAtRouteM: maxShift.routeM,
    profile: shift,
    note: `今routeは${START_CP}まで変わらない。それより先の停留場・併用軌道境界・world値は、場所を測ってから距離を引き直す（apply-route-proposal.mjs）`,
  },
  segments: segments.map((s) => ({ ...s, start: round2(s.start), end: round2(s.end), ...(s.center ? { center: round2(s.center) } : {}), lengthM: Math.round(s.lengthM * 100) / 100, fromM: Math.round(s.fromM * 100) / 100 })),
  routePatch: {
    routeId: routeDoc.id,
    replacesFromControlPointId: START_CP,
    replacesControlPointIds: replacedIds,
    controlPoints: running.controlPoints,
    horizontalSegments: running.horizontalSegments,
  },
  extensionPatch: {
    startsAtControlPointId: "CP-010",
    controlPoints: extension.controlPoints,
    horizontalSegments: extension.horizontalSegments,
    lengthM: Number(extensionSegments.reduce((a, s) => a + s.lengthM, 0).toFixed(2)),
  },
};

const traceRecord = {
  id: "TRACE-OHASHI-SANGENJAYA",
  note: "PLATEAU道路区域の中央（拡幅後）を5 mごとに読んだ点。CP-006（大坂）から三軒茶屋の先まで。種別は方位の推移から宣言（F03-2a Review 1、F03-R1）",
  tracedAt: out.generatedAt,
  basemap: "aerial",
  sectionTypesDeclaredBy: "reviewer-from-heading-profile",
  method: "content/tamaden-1969/scripts/trace-ohashi-sangenjaya.mjs",
  centre: RUNS.flatMap((run, r) => tracePoints.filter((t) => t.u >= run.from && t.u <= run.to).map((t) => [Math.round(t.p[0] * 100) / 100, Math.round(t.p[1] * 100) / 100, run.kind, r])),
  proposal: "reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json",
};

if (WRITE) {
  writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, "utf8");
  const traceDoc = JSON.parse(readFileSync(TRACE_PATH, "utf8"));
  traceDoc.traces[traceRecord.id] = traceRecord;
  traceDoc.updatedAt = out.generatedAt;
  writeFileSync(TRACE_PATH, `${JSON.stringify(traceDoc, null, 2)}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}\nupdated ${TRACE_PATH} (${traceRecord.id}, ${traceRecord.centre.length}点)`);
} else {
  console.log("\n(dry run — --write で書き出す)");
}
