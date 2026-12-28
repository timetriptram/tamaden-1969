// Turn a saved /trace reading into a tangent-continuous alignment and a
// concrete proposal for the route file.
//
//   node content/tamaden-1969/scripts/propose-route-from-trace.mjs [traceId]
//
// What this has to resolve. The reviewer declares straights and curves while
// reading the photo, so consecutive declared runs generally do NOT meet
// tangentially - a hand reading cannot place a tangent point to the
// centimetre, and it should not have to. The saved TRACE-SHIBUYA-THROAT has
// four such discontinuities: two straights meeting at 4.56 deg with nothing
// between them, two more meeting at 0.309 deg, and a traced curve that misses
// tangency with the straights either side by 1.55 m and 1.87 m.
//
// The rules applied here, in order, and why each is the source's own standard
// rather than a preference:
//
//  1. Merge two straights when ONE straight fits all their clicks within the
//     aerial's ground resolution. At 0.97 m/px a 0.309 deg kink is not
//     something the photograph can assert; keeping it would be inventing
//     geometry from click jitter.
//  2. Where a genuine deflection remains and the curve itself was traced,
//     replace the free circle fit with a curve inscribed between the two
//     straights, choosing the radius that best fits the traced arc points.
//     This keeps the measurement and makes tangency exact instead of
//     approximate.
//  3. Where a genuine deflection remains and the curve was NOT traced, inscribe
//     the gentlest curve the traced straights leave room for - unless the
//     reviewer named a radius in the tool, which wins.
//
// Nothing is written to data/. The output is a proposal for review.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { fitLine, fitCircle, inscribedCurve } from "./lib/fit-alignment.mjs";
import { geoFromEnu } from "../runtime/worldPlacement.ts";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");

// GEO-GSI-ORT-02 ground sample distance at this latitude. Every "is this
// difference real?" decision below is measured against it.
const PIXEL_M = 0.97;

const traceId = process.argv[2] ?? "TRACE-SHIBUYA-THROAT";
const doc = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/annotations/REF-RTE-AERIAL-TRACK-TRACE.json"), "utf8"));
const trace = doc.traces[traceId];
if (!trace) throw new Error(`trace ${traceId} not found`);

const norm360 = (d) => ((d % 360) + 360) % 360;
const headingOf = (dir) => norm360((Math.atan2(dir[1], dir[0]) * 180) / Math.PI);
const angleDiff = (a, b) => { const d = Math.abs(norm360(a) - norm360(b)); return Math.min(d, 360 - d); };

// ---- 1. rebuild the reviewer's runs ---------------------------------------
const runs = [];
for (const [x, z, kind, run] of trace.centre) {
  const last = runs[runs.length - 1];
  if (last && last.kind === kind && last.run === run) last.points.push([x, z]);
  else runs.push({ kind, run, runIds: [run], points: [[x, z]] });
}

function orientedLine(points) {
  const fit = fitLine(points);
  const a = points[0];
  const b = points[points.length - 1];
  if ((b[0] - a[0]) * fit.dir[0] + (b[1] - a[1]) * fit.dir[1] < 0) fit.dir = [-fit.dir[0], -fit.dir[1]];
  return fit;
}

console.log(`trace ${traceId}  (${trace.centre.length}点 / ${runs.length}区間)  note=${JSON.stringify(trace.note ?? "")}`);
console.log(`\n--- 読み取り直後の区間 ---`);
runs.forEach((r, i) => {
  const len = Math.hypot(r.points[r.points.length - 1][0] - r.points[0][0], r.points[r.points.length - 1][1] - r.points[0][1]);
  console.log(`  ${i}: ${r.kind === "arc" ? "曲線" : "直線"} run=${r.run} ${r.points.length}点 端点間 ${len.toFixed(1)} m`);
});

// The reviewer's chosen radii are keyed by joint index in the saved file, and
// merging renumbers the joints. Map them to the pair of ORIGINAL run ids they
// sat between, so a merge elsewhere in the trace cannot silently discard a
// radius the reviewer decided on.
const reviewerRadiusByRunPair = new Map();
for (const [key, radius] of Object.entries(trace.inscribedCurves ?? {})) {
  const i = Number(key);
  if (runs[i] && runs[i + 1]) reviewerRadiusByRunPair.set(`${runs[i].run}>${runs[i + 1].run}`, Number(radius));
}

// ---- 2. merge straights the photograph cannot tell apart -------------------
console.log(`\n--- 補正1: 写真の分解能(${PIXEL_M} m/px)で区別できない折れを併合 ---`);
const mergeLog = new Map();
let merged = true;
while (merged) {
  merged = false;
  for (let i = 0; i < runs.length - 1; i += 1) {
    if (runs[i].kind !== "line" || runs[i + 1].kind !== "line") continue;
    const combined = [...runs[i].points, ...runs[i + 1].points];
    const fit = fitLine(combined);
    const deflection = angleDiff(headingOf(orientedLine(runs[i].points).dir), headingOf(orientedLine(runs[i + 1].points).dir));
    const key = `${runs[i].runIds.join("+")}>${runs[i + 1].runIds.join("+")}`;
    if (fit.maxResidualM < PIXEL_M) {
      mergeLog.set(key, `  run ${key.replace(">", " と ")} を併合: 折れ角 ${deflection.toFixed(3)}° / 1本の直線での最大残差 ${fit.maxResidualM.toFixed(2)} m < ${PIXEL_M} m`);
      runs.splice(i, 2, { kind: "line", run: runs[i].run, runIds: [...runs[i].runIds, ...runs[i + 1].runIds], points: combined, mergedFrom: key });
      merged = true;
      break;
    }
    // Re-evaluated on every pass; keep only the last verdict per pair so a
    // merge elsewhere does not print a stale deflection for this one.
    mergeLog.set(key, `  run ${key.replace(">", " → ")} は併合せず: 折れ角 ${deflection.toFixed(3)}° / 1本にすると最大残差 ${fit.maxResidualM.toFixed(2)} m ≥ ${PIXEL_M} m → 実在の曲線`);
  }
}
for (const line of mergeLog.values()) console.log(line);

// ---- 3. build the alternating line / curve chain ---------------------------
// After merging, a valid alignment is straight-curve-straight-...; every gap
// between two straights carries a curve, traced or not.
const chain = [];
for (let i = 0; i < runs.length; i += 1) {
  if (runs[i].kind === "line") chain.push({ type: "line", run: runs[i], fit: orientedLine(runs[i].points) });
  else chain.push({ type: "arcPoints", run: runs[i] });
}
if (chain[0].type !== "line" || chain[chain.length - 1].type !== "line") {
  console.log("\n注意: 端が曲線区間で終わっている。両端は直線で挟む必要がある。");
}

/** Distance from a point to the arc of an inscribed curve. */
function arcResidual(curve, points) {
  let sumSq = 0;
  let max = 0;
  for (const [x, z] of points) {
    const r = Math.abs(Math.hypot(x - curve.center[0], z - curve.center[1]) - curve.radiusM);
    sumSq += r * r;
    max = Math.max(max, r);
  }
  return { rms: Math.sqrt(sumSq / points.length), max };
}

console.log(`\n--- 補正2: すべての継ぎ目を接線連続にする ---`);
const pieces = [];
const lineIdx = chain.map((c, i) => (c.type === "line" ? i : -1)).filter((i) => i >= 0);
for (let k = 0; k < lineIdx.length; k += 1) {
  const cur = chain[lineIdx[k]];
  pieces.push(cur);
  if (k === lineIdx.length - 1) break;
  const next = chain[lineIdx[k + 1]];
  const between = chain.slice(lineIdx[k] + 1, lineIdx[k + 1]).find((c) => c.type === "arcPoints");
  const endA = cur.run.points[cur.run.points.length - 1];
  const startB = next.run.points[0];
  const probe = inscribedCurve(cur.fit, next.fit, endA, startB, null);
  if (!probe.ok) { console.log(`  継ぎ目${k}: 曲線を置けない (${probe.reason})`); continue; }

  let chosen;
  let basis;
  if (between) {
    // Rule 2: the curve was traced. Search the radius that best fits its own
    // clicked points, subject to being tangent to both straights.
    const free = fitCircle(between.run.points);
    let best = null;
    for (let R = 5; R <= probe.maxRadiusM; R += 0.25) {
      const c = inscribedCurve(cur.fit, next.fit, endA, startB, R);
      if (!c.ok) continue;
      const res = arcResidual(c, between.run.points);
      if (!best || res.rms < best.res.rms) best = { c, res };
    }
    chosen = best.c;
    basis = "measured-inscribed";
    console.log(`  継ぎ目${k}: 折れ角 ${probe.deflectionDeg.toFixed(3)}° ${probe.turn === "left" ? "左" : "右"}`);
    console.log(`      traceした曲線の自由フィット R${free.radius.toFixed(2)} は両側の直線と接していなかった`);
    console.log(`      → 接する条件下でtrace点に最も合う R${chosen.radiusM.toFixed(2)} を採用 (点への残差 RMS ${best.res.rms.toFixed(2)} m / 最大 ${best.res.max.toFixed(2)} m)`);
  } else if (reviewerRadiusByRunPair.has(`${cur.run.runIds[cur.run.runIds.length - 1]}>${next.run.runIds[0]}`)) {
    const R = reviewerRadiusByRunPair.get(`${cur.run.runIds[cur.run.runIds.length - 1]}>${next.run.runIds[0]}`);
    chosen = inscribedCurve(cur.fit, next.fit, endA, startB, R);
    basis = "reviewer-specified";
    console.log(`  継ぎ目${k}: 折れ角 ${probe.deflectionDeg.toFixed(3)}° ${probe.turn === "left" ? "左" : "右"} → tool上で指定された R${chosen.radiusM} を採用（置ける最大は R${probe.maxRadiusM.toFixed(1)}）`);
  } else {
    // Rule 3: nothing was traced in the gap. Two tangents leave the radius
    // free, so take the gentlest one the trace leaves room for and mark it
    // derived - it is a construction, not a reading.
    chosen = inscribedCurve(cur.fit, next.fit, endA, startB, probe.maxRadiusM);
    basis = "derived-max-radius";
    console.log(`  継ぎ目${k}: 折れ角 ${probe.deflectionDeg.toFixed(3)}° ${probe.turn === "left" ? "左" : "右"} / 曲線は未trace → 置ける最大 R${chosen.radiusM.toFixed(1)} を採用（導出）`);
  }
  pieces.push({ type: "curve", curve: chosen, basis });
}

// ---- 4. emit the alignment and check continuity ---------------------------
const segments = [];
for (let i = 0; i < pieces.length; i += 1) {
  const p = pieces[i];
  if (p.type === "curve") {
    const prevHeading = segments[segments.length - 1].endTangentDeg;
    segments.push({
      type: "arc", basis: p.basis,
      start: p.curve.ts, end: p.curve.st,
      radiusM: p.curve.radiusM, center: p.curve.center, turn: p.curve.turn,
      sweepDeg: p.curve.sweepDeg, lengthM: p.curve.lengthM,
      startTangentDeg: prevHeading,
      endTangentDeg: norm360(prevHeading + (p.curve.turn === "left" ? p.curve.sweepDeg : -p.curve.sweepDeg)),
    });
    continue;
  }
  const prevCurve = pieces[i - 1];
  const nextCurve = pieces[i + 1];
  const proj = (pt) => {
    const s = (pt[0] - p.fit.point[0]) * p.fit.dir[0] + (pt[1] - p.fit.point[1]) * p.fit.dir[1];
    return [p.fit.point[0] + p.fit.dir[0] * s, p.fit.point[1] + p.fit.dir[1] * s];
  };
  const start = prevCurve?.type === "curve" ? prevCurve.curve.st : proj(p.run.points[0]);
  const end = nextCurve?.type === "curve" ? nextCurve.curve.ts : proj(p.run.points[p.run.points.length - 1]);
  segments.push({
    type: "line", basis: "measured",
    start, end,
    lengthM: Math.hypot(end[0] - start[0], end[1] - start[1]),
    startTangentDeg: headingOf(p.fit.dir), endTangentDeg: headingOf(p.fit.dir),
    rmsResidualM: p.fit.rmsResidualM, maxResidualM: p.fit.maxResidualM,
  });
}

console.log(`\n--- 補正後の線形 ---`);
let worstKink = 0;
let worstGap = 0;
segments.forEach((s, i) => {
  const spec = s.type === "arc"
    ? `曲線 R${s.radiusM.toFixed(1)} ${s.turn === "left" ? "左" : "右"} ${s.sweepDeg.toFixed(2)}°`
    : `直線                    `;
  console.log(`  ${String(i).padStart(2)}: ${spec}  長 ${s.lengthM.toFixed(1).padStart(6)} m  方位 ${s.startTangentDeg.toFixed(3)}→${s.endTangentDeg.toFixed(3)}  ${s.basis}${s.type === "line" ? `  残差RMS ${s.rmsResidualM.toFixed(2)} m` : ""}`);
  if (i === 0) return;
  worstKink = Math.max(worstKink, angleDiff(segments[i - 1].endTangentDeg, s.startTangentDeg));
  worstGap = Math.max(worstGap, Math.hypot(s.start[0] - segments[i - 1].end[0], s.start[1] - segments[i - 1].end[1]));
});
const totalLengthM = segments.reduce((a, s) => a + s.lengthM, 0);
console.log(`  総延長 ${totalLengthM.toFixed(2)} m / 継ぎ目の折れ角 最大 ${worstKink.toFixed(6)}° / 位置の隙間 最大 ${worstGap.toFixed(6)} m`);

// ---- 5. compare with the current route ------------------------------------
const routeSamples = [];
for (let d = 0; d <= ROUTE_LENGTH; d += 1) routeSamples.push({ d, x: routeX(d), z: routeZ(d) });
function nearestRoute(x, z) {
  let best = Infinity;
  let at = 0;
  for (let i = 0; i < routeSamples.length - 1; i += 1) {
    const a = routeSamples[i];
    const b = routeSamples[i + 1];
    const ax = b.x - a.x;
    const az = b.z - a.z;
    const L = ax * ax + az * az || 1;
    const u = Math.max(0, Math.min(1, ((x - a.x) * ax + (z - a.z) * az) / L));
    const d = Math.hypot(x - (a.x + ax * u), z - (a.z + az * u));
    if (d < best) { best = d; at = a.d + u * Math.hypot(ax, az); }
  }
  return { distM: best, routeDistanceM: at };
}
function polyline(seg, stepM = 1) {
  if (seg.type === "line") {
    const n = Math.max(1, Math.ceil(seg.lengthM / stepM));
    return Array.from({ length: n + 1 }, (_, i) => [seg.start[0] + (seg.end[0] - seg.start[0]) * i / n, seg.start[1] + (seg.end[1] - seg.start[1]) * i / n]);
  }
  const a0 = Math.atan2(seg.start[1] - seg.center[1], seg.start[0] - seg.center[0]);
  const sweep = (seg.turn === "left" ? 1 : -1) * (seg.sweepDeg * Math.PI) / 180;
  const n = Math.max(2, Math.ceil(seg.lengthM / stepM));
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + sweep * i / n;
    return [seg.center[0] + Math.cos(a) * seg.radiusM, seg.center[1] + Math.sin(a) * seg.radiusM];
  });
}
console.log(`\n--- 現routeとの差 ---`);
let maxDiff = 0;
let maxAt = 0;
let sumSq = 0;
let n = 0;
const profile = [];
for (const seg of segments) {
  for (const [x, z] of polyline(seg, 2)) {
    const r = nearestRoute(x, z);
    profile.push({ routeDistanceM: r.routeDistanceM, distM: r.distM });
    if (r.distM > maxDiff) { maxDiff = r.distM; maxAt = r.routeDistanceM; }
    sumSq += r.distM * r.distM;
    n += 1;
  }
}
console.log(`  最大 ${maxDiff.toFixed(1)} m (route ${maxAt.toFixed(0)} m 地点) / RMS ${Math.sqrt(sumSq / n).toFixed(1)} m`);
for (let d = 0; d <= 550; d += 50) {
  const near = profile.filter((p) => Math.abs(p.routeDistanceM - d) < 12);
  if (!near.length) continue;
  const worst = Math.max(...near.map((p) => p.distM));
  console.log(`    route ${String(d).padStart(3)} m : ${worst.toFixed(1)} m`);
}

// ---- 6. control points, in the route file's own shape ----------------------
const controlPoints = [];
segments.forEach((s, i) => {
  if (i === 0) controlPoints.push({ position: s.start, tangentDeg: s.startTangentDeg, at: "start" });
  controlPoints.push({ position: s.end, tangentDeg: s.endTangentDeg, at: s.type === "arc" ? "curve-end" : "line-end" });
});
console.log(`\n--- 制御点（現route schemaへの反映案） ---`);
const proposedControlPoints = controlPoints.map((cp, i) => {
  const geo = geoFromEnu(cp.position[0], cp.position[1]);
  const near = nearestRoute(cp.position[0], cp.position[1]);
  const row = {
    id: `CP-T${String(i).padStart(3, "0")}`,
    longitudeDeg: Math.round(geo.longitudeDeg * 1e7) / 1e7,
    latitudeDeg: Math.round(geo.latitudeDeg * 1e7) / 1e7,
    localEnu: [Math.round(cp.position[0] * 100) / 100, Math.round(cp.position[1] * 100) / 100],
    tangentDeg: Math.round(cp.tangentDeg * 1e4) / 1e4,
    nearestCurrentRouteM: Math.round(near.routeDistanceM),
    offsetFromCurrentRouteM: Math.round(near.distM * 100) / 100,
  };
  console.log(`  ${row.id}  ${row.latitudeDeg.toFixed(7)}, ${row.longitudeDeg.toFixed(7)}  tangent ${row.tangentDeg.toFixed(3)}°  現routeから ${row.offsetFromCurrentRouteM.toFixed(1)} m (route ${row.nearestCurrentRouteM} m)`);
  return row;
});

const out = {
  schemaVersion: "0.1.0",
  id: "REF-RTE-THROAT-ALIGNMENT-PROPOSAL",
  displayName: "渋谷スロート 軌道線形の反映案（traceから導出）",
  generatedAt: new Date().toISOString(),
  generatedBy: "content/tamaden-1969/scripts/propose-route-from-trace.mjs",
  sourceTraceId: traceId,
  frame: "tamaden-local-enu-v1",
  status: "proposal-not-applied",
  aerialGroundSampleDistanceM: PIXEL_M,
  corrections: {
    mergedStraights: "1本の直線での最大残差が航空写真の分解能未満になる折れは併合した",
    tangencyEnforced: "すべての継ぎ目を接線点として解いた。補正後の折れ角最大は下記 continuity を参照",
  },
  continuity: {
    worstKinkDeg: Number(worstKink.toFixed(6)),
    worstGapM: Number(worstGap.toFixed(6)),
  },
  totalLengthM: Number(totalLengthM.toFixed(2)),
  differenceFromCurrentRoute: {
    maxM: Number(maxDiff.toFixed(2)),
    maxAtRouteDistanceM: Number(maxAt.toFixed(0)),
    rmsM: Number(Math.sqrt(sumSq / n).toFixed(2)),
  },
  segments: segments.map((s) => ({
    ...s,
    start: s.start.map((v) => Math.round(v * 100) / 100),
    end: s.end.map((v) => Math.round(v * 100) / 100),
    center: s.center ? s.center.map((v) => Math.round(v * 100) / 100) : undefined,
    lengthM: Math.round(s.lengthM * 100) / 100,
    startTangentDeg: Math.round(s.startTangentDeg * 1e4) / 1e4,
    endTangentDeg: Math.round(s.endTangentDeg * 1e4) / 1e4,
  })),
  controlPoints: proposedControlPoints,
};
const outPath = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-throat-alignment-proposal.json");
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, "utf8");
console.log(`\nwrote ${outPath}`);

// ---- 7. the patch, in the route file's own schema --------------------------
// 曲線は円曲線（interpolation "arc"）として、半径と両端の向きで持つ。2026-11-11 までは
// 区間ごとのエルミート曲線で近似していて、道玄坂の出口（R 96.5 m）で円から最大 0.18 m 外れていた。

const routeDoc = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/routes/tamagawa-shibuya-ohashi-georeferenced.json"), "utf8"));
const currentCps = routeDoc.geometry.controlPoints.map((cp) => {
  const near = nearestRoute(...(() => {
    // control points are stored geodetically; find them on the sampled route
    let best = Infinity;
    let bestSample = routeSamples[0];
    for (const s of routeSamples) {
      const g = geoFromEnu(s.x, s.z);
      const d = Math.hypot((g.latitudeDeg - cp.latitudeDeg) * 111320, (g.longitudeDeg - cp.longitudeDeg) * 90000);
      if (d < best) { best = d; bestSample = s; }
    }
    return [bestSample.x, bestSample.z];
  })());
  return { id: cp.id, routeDistanceM: Math.round(near.routeDistanceM) };
});
const spanEnd = proposedControlPoints[proposedControlPoints.length - 1].nearestCurrentRouteM;
const replaced = currentCps.filter((c) => c.routeDistanceM <= spanEnd);
const kept = currentCps.filter((c) => c.routeDistanceM > spanEnd);
console.log(`\n--- 差し替え範囲 ---`);
console.log(`  置き換え: ${replaced.map((c) => `${c.id}(route ${c.routeDistanceM}m)`).join(", ")}`);
console.log(`  据え置き: ${kept.map((c) => c.id).join(", ")}`);
console.log(`  現route ${spanEnd} m 分 → 提案 ${totalLengthM.toFixed(1)} m（${(totalLengthM - spanEnd >= 0 ? "+" : "")}${(totalLengthM - spanEnd).toFixed(1)} m）`);

const patchControlPoints = proposedControlPoints.map((cp) => ({
  id: cp.id,
  longitudeDeg: cp.longitudeDeg,
  latitudeDeg: cp.latitudeDeg,
  // Elevation is NOT proposed here. The vertical profile is DEM-derived and
  // keyed by chainage, and this patch changes chainage, so it has to be
  // rebuilt by integrate-dem-elevation.mjs after the horizontal change lands
  // rather than carried across by hand.
  elevationM: null,
  reconstructionLevel: "REC-2",
  // Same class as the sources this was traced from, NOT the fit's own
  // residual. The straights close on their clicks to 0.00-0.11 m RMS, but that
  // is internal consistency; absolute accuracy is set by the aerial's
  // georeferencing, which has not been measured here. 6 m is what the building
  // trace on the same imagery already declares.
  // The angular claim is far stronger than the positional one: a uniform
  // georeferencing shift moves the line without rotating it, so the 9.6 deg
  // change in the platform-exit tangent does not rest on this figure.
  horizontalUncertaintyM: 6,
  sourceIds: ["REF-RTE-AERIAL-TRACK-TRACE", "GEO-GSI-ORT-02"],
}));
const patchSegments = [];
for (let i = 0; i < segments.length; i += 1) {
  const s = segments[i];
  const a = patchControlPoints[i].id;
  const b = patchControlPoints[i + 1].id;
  patchSegments.push(s.type === "line"
    ? { id: `ALG-${a}-${b}-LINEAR`, startControlPointId: a, endControlPointId: b, interpolation: "linear" }
    : {
      id: `ALG-${a}-${b}-ARC`, startControlPointId: a, endControlPointId: b, interpolation: "arc",
      radiusM: Math.round(s.radiusM * 100) / 100,
      startTangentDeg: Math.round(s.startTangentDeg * 1e4) / 1e4,
      endTangentDeg: Math.round(s.endTangentDeg * 1e4) / 1e4,
    });
}

out.routePatch = {
  status: "proposal-not-applied",
  replacesControlPointIds: replaced.map((c) => c.id),
  keepsControlPointIds: kept.map((c) => c.id),
  chainageChangeM: Number((totalLengthM - spanEnd).toFixed(2)),
  followUpRequired: [
    "integrate-dem-elevation.mjs を再実行して verticalProfile を新しい chainage で作り直す（elevationM は意図的に null）",
    "distanceM で位置決めしている資産（停留場・渡り線・横道・車庫）の再アンカー",
    "lengthM の更新",
  ],
  controlPoints: patchControlPoints,
  horizontalSegments: patchSegments,
};
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, "utf8");
console.log(`\nrewrote ${outPath} (routePatch を追加)`);

// ---- 8. the seam back into the untouched route -----------------------------
// The whole point of this pass is tangent continuity, so the one joint the
// patch creates but does not own - where the traced alignment hands back to
// the control points that stay - has to be checked too.
const firstKept = routeDoc.geometry.controlPoints.find((cp) => cp.id === kept[0].id);
const nextSegment = routeDoc.geometry.horizontalSegments.find((s) => s.startControlPointId === firstKept.id);
const lastCp = proposedControlPoints[proposedControlPoints.length - 1];
const keptEnu = (() => {
  let best = Infinity;
  let at = routeSamples[0];
  for (const s of routeSamples) {
    const g = geoFromEnu(s.x, s.z);
    const d = Math.hypot((g.latitudeDeg - firstKept.latitudeDeg) * 111320, (g.longitudeDeg - firstKept.longitudeDeg) * 90000);
    if (d < best) { best = d; at = s; }
  }
  return at;
})();
const spliceHeading = headingOf([keptEnu.x - lastCp.localEnu[0], keptEnu.z - lastCp.localEnu[1]]);
const spliceLengthM = Math.hypot(keptEnu.x - lastCp.localEnu[0], keptEnu.z - lastCp.localEnu[1]);
const kinkAtPatchEnd = angleDiff(lastCp.tangentDeg, spliceHeading);
const kinkAtKept = nextSegment?.startTangentDeg !== undefined ? angleDiff(spliceHeading, nextSegment.startTangentDeg) : null;
console.log(`\n--- 継ぎ戻し (${lastCp.id} → ${firstKept.id}) ---`);
console.log(`  接続直線 ${spliceLengthM.toFixed(1)} m 方位 ${spliceHeading.toFixed(3)}°`);
console.log(`  ${lastCp.id} 側の折れ角 ${kinkAtPatchEnd.toFixed(3)}°  /  ${firstKept.id} 側の折れ角 ${kinkAtKept === null ? "—" : kinkAtKept.toFixed(3) + "°"}`);
console.log(`  ${spliceLengthM.toFixed(0)} m にわたる横ずれに直すと 最大 ${(spliceLengthM * Math.sin((Math.max(kinkAtPatchEnd, kinkAtKept ?? 0) * Math.PI) / 180)).toFixed(2)} m`);

out.routePatch.splice = {
  fromControlPointId: lastCp.id,
  toControlPointId: firstKept.id,
  interpolation: "linear",
  lengthM: Number(spliceLengthM.toFixed(2)),
  headingDeg: Number(spliceHeading.toFixed(4)),
  kinkAtPatchEndDeg: Number(kinkAtPatchEnd.toFixed(4)),
  kinkAtKeptControlPointDeg: kinkAtKept === null ? null : Number(kinkAtKept.toFixed(4)),
  note: "traceはここまで。継ぎ戻しの折れ角は、写真の分解能に照らして許容できるかで判断する。",
};
out.routePatch.horizontalSegments.push({
  id: `ALG-${lastCp.id}-${firstKept.id}-LINEAR`,
  startControlPointId: lastCp.id,
  endControlPointId: firstKept.id,
  interpolation: "linear",
});
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, "utf8");
console.log(`\nrewrote ${outPath} (継ぎ戻しを追加)`);
