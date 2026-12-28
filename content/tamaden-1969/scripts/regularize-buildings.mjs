// Square the 1969 buildings to their streets and take out the overlaps (trial,
// 2026-10-16 author direction: "案Aで整える").
//
//   node content/tamaden-1969/scripts/regularize-buildings.mjs --from 1380 --to 1620 [--out path] [--write]
//
// What was wrong. The extraction snaps a building parallel to its street only
// when it is already within 32 deg of it, and only pulls it to the building line
// when it is within 3 m; fit-buildings-to-roads.mjs then translates buildings
// off the carriageway without looking at their neighbours again. Measured on
// the shipped package (correct basis, 2026-10-16): 45% of the 渋谷—大橋
// buildings and 22% of the extension's sit more than 10 deg off the nearest
// street, and 645 + 427 pairs interpenetrate. A town of shophouses does not
// look like that: a building has one side on its street, and neighbours share
// a wall rather than pass through one another.
//
// The rules, in order, applied to the buildings whose centre lies in the range:
//   R1 square: every building is turned so its sides run parallel and
//      perpendicular to the street it is nearest to (within INTERIOR_REACH_M of
//      the street's edge). No angle limit - the 32 deg tolerance is what left a
//      third of them askew. Buildings with no street that near keep their angle.
//   R2 front: a building whose near face is within FRONT_SNAP_M of its street's
//      building line (edge + footway where the street has one + setback) is
//      moved along the street normal onto that line. One standing in front of
//      the line is always moved back.
//   R3 no road: a corner left on a carriageway, junction or the track envelope
//      is cut back (the face toward the road moves in), never rotated again.
//   R4 no overlap: two buildings that interpenetrate are cut back along the
//      axis of least penetration until a MIN_GAP_M gap remains. The one cut is
//      the one further from its street (the back building yields to the
//      frontage), else the smaller. A building is not grown and not moved by R4.
//   Anything left narrower than MIN_SIDE_M or smaller than MIN_AREA_M2 is not
//   drawn (same floor as fit-buildings-to-roads.mjs B6).
//
// Relation to fit-buildings-to-roads.mjs. The fit translates and never rotates, holding that the
// aerial measures which way a building faced. R1 overrides that for the range
// given, by the author's decision; the report records every rotation with the measured
// heading so the trace survives the decision.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, SPINE_LENGTH, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { pointInRing } from "./lib/geometry2d.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");
const STREETS_PATH = resolve(REPO_ROOT, "public/tamaden-1969/corridor-streets-osm-v1.json");
const BUILDINGS_PATH = resolve(REPO_ROOT, "public/tamaden-1969/buildings-runtime-v1.json");
const ENVELOPE_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json");
const EXTENSION_BUILDINGS_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-extension-buildings-v1.json");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const FROM_M = Number(arg("from", 0));
const TO_M = Number(arg("to", SPINE_LENGTH));
const OUT_PATH = resolve(process.cwd(), arg("out", BUILDINGS_PATH));
const REPORT_PATH = arg("report", null);
const WRITE = process.argv.includes("--write");

const INTERIOR_REACH_M = 30;   // R1: a street this close to a building's edge sets its grid
const FRONT_REACH_M = 6;       // R2: within this of the street edge a building fronts it
const FRONT_SNAP_M = 4;        // R2: and is moved onto the line if this close to it
const SETBACK_M = 0.6;         // as extract-buildings-1969.mjs rule 3
const MIN_GAP_M = 0.15;        // as extract-buildings-1969.mjs rule 5
// A cut that leaves a 2 m slab reads as a wall, not a house; 2.6 m is the
// extraction's own floor (extract-buildings-1969.mjs MIN_KEPT_WIDTH_M).
const MIN_SIDE_M = 2.6;
const MIN_AREA_M2 = 8;
const PASSES = 8;

const layer = JSON.parse(readFileSync(STREETS_PATH, "utf8"));
const pkg = JSON.parse(readFileSync(BUILDINGS_PATH, "utf8"));
const envelopeHalfM = JSON.parse(readFileSync(ENVELOPE_PATH, "utf8")).envelope.halfWidthM;
const footway = layer.footway;
// The extension's 玉川通り building line is the measured road-area edge.
const roadArea = JSON.parse(readFileSync(EXTENSION_BUILDINGS_PATH, "utf8")).provenance.roadArea.stations;
const roadAreaHalfAt = (d, lateral) => {
  const i = Math.max(0, Math.min(roadArea.length - 1, Math.round((d - roadArea[0][0]) / (roadArea[1][0] - roadArea[0][0]))));
  return lateral >= 0 ? roadArea[i][1] : roadArea[i][2];
};

// ---- streets as segments ------------------------------------------------------
const segments = [];
for (const road of layer.roads) {
  const half = Math.max(1.2, road.widthM / 2);
  const generated = road.centrelineSource === "route-trace";
  // Where the runtime lays a footway, the building line is beyond it.
  // A street wide enough to have footways has them both sides; the building
  // stands behind them, not on them (the runtime draws them there).
  const footwayM = road.widthM >= footway.minStreetWidthM ? footway.kerbStandoffM + (road.footwayWidthM ?? footway.widthM) : 0;
  const lineM = half + footwayM + SETBACK_M;
  for (let i = 1; i < road.polyline.length; i += 1) {
    const [ax, az] = road.polyline[i - 1];
    const [bx, bz] = road.polyline[i];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.5) continue;
    // `half` is what R3 keeps buildings off: carriageway and footway together.
    segments.push({ ax, az, bx, bz, len, ux: (bx - ax) / len, uz: (bz - az) / len, half: half + footwayM, offset: road.lateralOffsetM ?? 0, lineM, generated, id: road.id });
  }
}
const CELL = 30;
const segGrid = new Map();
segments.forEach((s, i) => {
  for (let cx = Math.floor((Math.min(s.ax, s.bx) - s.half) / CELL); cx <= Math.floor((Math.max(s.ax, s.bx) + s.half) / CELL); cx += 1) {
    for (let cz = Math.floor((Math.min(s.az, s.bz) - s.half) / CELL); cz <= Math.floor((Math.max(s.az, s.bz) + s.half) / CELL); cz += 1) {
      const k = `${cx},${cz}`;
      if (!segGrid.has(k)) segGrid.set(k, []);
      segGrid.get(k).push(i);
    }
  }
});
const segmentsNear = (x, z, reach) => {
  const out = new Set();
  const r = Math.ceil(reach / CELL);
  for (let i = -r; i <= r; i += 1) for (let j = -r; j <= r; j += 1) for (const s of segGrid.get(`${Math.floor(x / CELL) + i},${Math.floor(z / CELL) + j}`) ?? []) out.add(s);
  return [...out].map((i) => segments[i]);
};
/** Signed position of a point against a segment: along it, across it (left +). */
const frameOf = (s, x, z) => {
  const along = (x - s.ax) * s.ux + (z - s.az) * s.uz;
  // Measured from the paved band's own middle: a carriageway may be drawn off
  // its centreline (`lateralOffsetM`), and the runtime and the test honour it.
  const across = (x - s.ax) * -s.uz + (z - s.az) * s.ux - (s.offset ?? 0);
  return { along, across };
};
const edgeDistance = (s, x, z) => {
  const { along, across } = frameOf(s, x, z);
  const t = Math.max(0, Math.min(s.len, along));
  return Math.hypot(along - t, across) - s.half;
};

// ---- buildings: the runtime's basis -----------------------------------------
// headingDeg is the compass bearing of the depth axis: depth (sin h, -cos h),
// width (-cos h, -sin h) - corridorFabric.ts buildBuildingMeshes.
const axesOf = (h) => {
  const r = (h * Math.PI) / 180;
  return { dx: Math.sin(r), dz: -Math.cos(r), wx: -Math.cos(r), wz: -Math.sin(r) };
};
const cornersOf = (b) => {
  const { dx, dz, wx, wz } = axesOf(b.h);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sw, sd]) => [b.x + wx * sw * b.w / 2 + dx * sd * b.d / 2, b.z + wz * sw * b.w / 2 + dz * sd * b.d / 2]);
};
/** Half-extent of the box along a unit direction. */
const halfAlong = (b, ux, uz) => {
  const { dx, dz, wx, wz } = axesOf(b.h);
  return Math.abs(wx * ux + wz * uz) * b.w / 2 + Math.abs(dx * ux + dz * uz) * b.d / 2;
};
const project = (corners, ax, az) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of corners) { const v = x * ax + z * az; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return [lo, hi];
};
/** Overlap of two boxes: null if apart (by MIN_GAP_M), else the separating-axis depths. */
function overlapOf(a, b) {
  const ca = cornersOf(a);
  const cb = cornersOf(b);
  let least = null;
  for (const box of [a, b]) {
    const { dx, dz, wx, wz } = axesOf(box.h);
    for (const [ax, az, axis] of [[wx, wz, "w"], [dx, dz, "d"]]) {
      const [p, q] = project(ca, ax, az);
      const [r, s] = project(cb, ax, az);
      const depth = Math.min(q, s) - Math.max(p, r) + MIN_GAP_M;
      if (depth <= 0) return null;
      if (!least || depth < least.depth) least = { depth, ax, az, owner: box, axis, aFirst: (p + q) / 2 < (r + s) / 2 };
    }
  }
  return least;
}
/** Cut a box back on the side facing direction (ux,uz) by `by` metres along its own axis. */
function cutBack(b, axis, sign, by) {
  const { dx, dz, wx, wz } = axesOf(b.h);
  const [ux, uz] = axis === "w" ? [wx, wz] : [dx, dz];
  if (axis === "w") b.w -= by; else b.d -= by;
  b.x -= ux * sign * by / 2;
  b.z -= uz * sign * by / 2;
}

const rows = pkg.buildings;
const buildings = rows.map((row, index) => {
  const [x, z, hh, w, d] = row;
  const ref = routeReferenceFor(x / 100, z / 100);
  return { index, row, x: x / 100, z: z / 100, h: hh / 2, w: w / 100, d: d / 100, inRange: ref.distanceM >= FROM_M && ref.distanceM <= TO_M && ref.offsetM < 200, routeM: ref.distanceM, lateral: ref.lateralM, frontGap: Infinity };
});
const target = buildings.filter((b) => b.inRange);
const orig = new Map(target.map((b) => [b.index, { x: b.x, z: b.z, h: b.h, w: b.w, d: b.d }]));

// ---- measure before ------------------------------------------------------------
const skewOf = (b) => {
  const near = segmentsNear(b.x, b.z, INTERIOR_REACH_M).map((s) => ({ s, e: edgeDistance(s, b.x, b.z) - Math.max(b.w, b.d) / 2 })).filter((n) => n.e <= INTERIOR_REACH_M).sort((p, q) => p.e - q.e)[0];
  if (!near) return null;
  const street = (Math.atan2(near.s.uz, near.s.ux) * 180) / Math.PI;
  const depthDir = b.h - 90;
  let delta = ((street - depthDir) % 90 + 90) % 90;
  if (delta > 45) delta -= 90;
  return { delta, seg: near.s, edge: near.e };
};
const bucketGrid = (list) => {
  const g = new Map();
  for (const b of list) {
    const k = `${Math.floor(b.x / 20)},${Math.floor(b.z / 20)}`;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(b);
  }
  return g;
};
const overlapPairs = (list, pool) => {
  const g = bucketGrid(pool);
  const pairs = [];
  for (const a of list) {
    if (a.dropped) continue;
    for (let i = -1; i <= 1; i += 1) for (let j = -1; j <= 1; j += 1) {
      for (const b of g.get(`${Math.floor(a.x / 20) + i},${Math.floor(a.z / 20) + j}`) ?? []) {
        if (b === a || b.dropped || (b.inRange && b.index < a.index)) continue;
        const o = overlapOf(a, b);
        if (o && o.depth > MIN_GAP_M + 0.01) pairs.push([a, b, o]);
      }
    }
  }
  return pairs;
};
const stats = (label) => {
  const skews = target.filter((b) => !b.dropped).map(skewOf).filter(Boolean).map((s) => Math.abs(s.delta));
  const over10 = skews.filter((v) => v > 10).length;
  const pairs = overlapPairs(target, buildings).length;
  console.log(`${label}: ${target.filter((b) => !b.dropped).length} buildings, ${(over10 / skews.length * 100).toFixed(0)}% more than 10 deg off their street, ${pairs} overlapping pairs`);
  return { buildings: target.filter((b) => !b.dropped).length, skewedOver10Pct: Math.round(over10 / skews.length * 100), overlappingPairs: pairs };
};
console.log(`range ${FROM_M}-${TO_M} m`);
const before = stats("before");

// ---- R1 square, R2 front -------------------------------------------------------
let rotated = 0;
let fronted = 0;
const rotations = [];
for (const b of target) {
  const s = skewOf(b);
  if (!s) continue;
  if (Math.abs(s.delta) > 0.05) {
    rotations.push(Math.abs(s.delta));
    b.h = ((b.h + s.delta) % 360 + 360) % 360;
    rotated += 1;
  }
  // Front: the street normal toward the building.
  const { across } = frameOf(s.seg, b.x, b.z);
  const sign = across >= 0 ? 1 : -1;
  const nx = -s.seg.uz * sign;
  const nz = s.seg.ux * sign;
  let lineM = s.seg.lineM;
  if (s.seg.generated && b.routeM > ROUTE_LENGTH) lineM = roadAreaHalfAt(b.routeM, b.lateral) + SETBACK_M;
  const nearFace = Math.abs(across) - halfAlong(b, nx, nz);
  b.frontGap = nearFace - lineM;
  if (nearFace - lineM > FRONT_REACH_M + FRONT_SNAP_M) continue;
  if (nearFace < lineM || nearFace - lineM <= FRONT_SNAP_M) {
    const shift = lineM - nearFace;
    b.x += nx * shift;
    b.z += nz * shift;
    b.frontGap = 0;
    if (Math.abs(shift) > 0.05) fronted += 1;
  }
}

// ---- R3 no road ------------------------------------------------------------------
const trackSegments = [];
for (let d = 0; d + 4 <= SPINE_LENGTH; d += 4) {
  const ax = routeX(d); const az = routeZ(d); const bx = routeX(d + 4); const bz = routeZ(d + 4);
  const len = Math.hypot(bx - ax, bz - az);
  trackSegments.push({ ax, az, bx, bz, len, ux: (bx - ax) / len, uz: (bz - az) / len, half: envelopeHalfM });
}
const junctions = layer.junctions ?? [];
/** The deepest paved point of a box's outline, with the way out. */
function pavedHit(b) {
  const samples = [];
  const c = cornersOf(b);
  for (let i = 0; i < 4; i += 1) {
    const [ax, az] = c[i];
    const [bx, bz] = c[(i + 1) % 4];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.6));
    for (let k = 0; k < n; k += 1) samples.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
  }
  let worst = null;
  const near = [...segmentsNear(b.x, b.z, Math.max(b.w, b.d) + 15), ...trackSegments.filter((s) => Math.abs(s.ax - b.x) < 60 && Math.abs(s.az - b.z) < 60)];
  for (const [x, z] of samples) {
    for (const s of near) {
      const { along, across } = frameOf(s, x, z);
      if (along < 0 || along > s.len) continue;
      const depth = s.half - Math.abs(across);
      if (depth > 0.05 && (!worst || depth > worst.depth)) {
        const sign = across >= 0 ? 1 : -1;
        worst = { depth, ux: -s.uz * sign, uz: s.ux * sign };
      }
    }
    for (const j of junctions) {
      if (!j.polygon || Math.abs(j.x - x) > 40 || Math.abs(j.z - z) > 40 || !pointInRing(x, z, j.polygon)) continue;
      const d = Math.hypot(x - j.x, z - j.z) || 1;
      const depth = Math.min(1.5, (j.radiusM ?? 8) - d);
      if (depth > 0.05 && (!worst || depth > worst.depth)) worst = { depth, ux: (x - j.x) / d, uz: (z - j.z) / d };
    }
  }
  return worst;
}
let roadCuts = 0;
for (const b of target) {
  for (let pass = 0; pass < 6; pass += 1) {
    const hit = pavedHit(b);
    if (!hit) break;
    // The way out points away from the road; the face to cut faces the road.
    const { dx, dz, wx, wz } = axesOf(b.h);
    const onW = Math.abs(wx * hit.ux + wz * hit.uz);
    const onD = Math.abs(dx * hit.ux + dz * hit.uz);
    const axis = onW >= onD ? "w" : "d";
    const [ax, az] = axis === "w" ? [wx, wz] : [dx, dz];
    const sign = ax * hit.ux + az * hit.uz >= 0 ? -1 : 1; // the face toward the road
    cutBack(b, axis, sign, hit.depth + 0.05);
    if (pass === 0) roadCuts += 1;
    if (b.w < MIN_SIDE_M || b.d < MIN_SIDE_M) { b.dropped = true; break; }
  }
}

// R3, second half: the inside of the footprint, on the 0.6 m grid the shipped
// package is tested on (building-road-fit.test.mjs). An outline can clear a
// junction face's edge while the face still covers part of the floor.
const pavedPoint = (x, z, near) => {
  for (const s of near) {
    const { along, across } = frameOf(s, x, z);
    if (along >= 0 && along <= s.len && Math.abs(across) <= s.half) return true;
  }
  for (const j of junctions) {
    if (j.polygon && Math.abs(j.x - x) < 40 && Math.abs(j.z - z) < 40 && pointInRing(x, z, j.polygon)) return true;
  }
  return false;
};
for (const b of target) {
  if (b.dropped) continue;
  const near = [...segmentsNear(b.x, b.z, Math.max(b.w, b.d) + 15), ...trackSegments.filter((s) => Math.abs(s.ax - b.x) < 60 && Math.abs(s.az - b.z) < 60)];
  for (let step = 0; step < 40; step += 1) {
    const { dx, dz, wx, wz } = axesOf(b.h);
    const nw = Math.max(2, Math.ceil(b.w / 0.6));
    const nd = Math.max(2, Math.ceil(b.d / 0.6));
    let sw = 0;
    let sd = 0;
    let hits = 0;
    for (let i = 0; i < nw; i += 1) {
      for (let k = 0; k < nd; k += 1) {
        const lw = -b.w / 2 + (b.w * (i + 0.5)) / nw;
        const ld = -b.d / 2 + (b.d * (k + 0.5)) / nd;
        if (!pavedPoint(b.x + wx * lw + dx * ld, b.z + wz * lw + dz * ld, near)) continue;
        hits += 1;
        sw += lw / (b.w / 2);
        sd += ld / (b.d / 2);
      }
    }
    if (!hits) break;
    // Cut the face the paved points crowd toward, 0.3 m at a time.
    const axis = Math.abs(sw) >= Math.abs(sd) ? "w" : "d";
    cutBack(b, axis, (axis === "w" ? sw : sd) >= 0 ? 1 : -1, 0.3);
    if (step === 0) roadCuts += 1;
    if (b.w < MIN_SIDE_M || b.d < MIN_SIDE_M || b.w * b.d < MIN_AREA_M2) { b.dropped = true; break; }
  }
}

// ---- R4 no overlap ----------------------------------------------------------------
let overlapCuts = 0;
for (let pass = 0; pass < PASSES; pass += 1) {
  const pairs = overlapPairs(target, buildings);
  if (!pairs.length) break;
  for (const [a, b] of pairs) {
    if (a.dropped || b.dropped) continue;
    const o = overlapOf(a, b);
    if (!o) continue;
    // Who yields: a building outside the range never does; then the one
    // further from its street; then the smaller.
    let cut;
    if (!b.inRange) cut = a;
    else if (Math.abs(a.frontGap - b.frontGap) > 1) cut = a.frontGap > b.frontGap ? a : b;
    else cut = a.w * a.d <= b.w * b.d ? a : b;
    const other = cut === a ? b : a;
    // Cut along whichever of the yielding box's own axes needs the least.
    let best = null;
    for (const axis of ["w", "d"]) {
      const { dx, dz, wx, wz } = axesOf(cut.h);
      const [ux, uz] = axis === "w" ? [wx, wz] : [dx, dz];
      const [p, q] = project(cornersOf(cut), ux, uz);
      const [r, s] = project(cornersOf(other), ux, uz);
      const depth = Math.min(q, s) - Math.max(p, r) + MIN_GAP_M;
      const sign = (p + q) / 2 < (r + s) / 2 ? 1 : -1; // face toward the other box
      const loss = depth * (axis === "w" ? cut.d : cut.w);
      if (depth > 0 && (!best || loss < best.loss)) best = { axis, sign, depth, loss };
    }
    if (!best) continue;
    cutBack(cut, best.axis, best.sign, best.depth);
    overlapCuts += 1;
    if (cut.w < MIN_SIDE_M || cut.d < MIN_SIDE_M || cut.w * cut.d < MIN_AREA_M2) cut.dropped = true;
  }
}
for (const b of target) if (b.w < MIN_SIDE_M || b.d < MIN_SIDE_M || b.w * b.d < MIN_AREA_M2) b.dropped = true;

const after = stats("after");
const dropped = target.filter((b) => b.dropped).length;
const areaBefore = target.reduce((a, b) => a + orig.get(b.index).w * orig.get(b.index).d, 0);
const areaAfter = target.filter((b) => !b.dropped).reduce((a, b) => a + b.w * b.d, 0);
rotations.sort((p, q) => p - q);
console.log(`R1 squared: ${rotated} (turn median ${rotations[rotations.length >> 1]?.toFixed(1)} deg, p90 ${rotations[Math.floor(rotations.length * 0.9)]?.toFixed(1)}, max ${rotations.at(-1)?.toFixed(1)})`);
console.log(`R2 onto the building line: ${fronted}`);
console.log(`R3 cut back off a road: ${roadCuts}`);
console.log(`R4 cuts between neighbours: ${overlapCuts}`);
console.log(`not drawn (too small after cuts): ${dropped}`);
console.log(`footprint area: ${areaBefore.toFixed(0)} -> ${areaAfter.toFixed(0)} m2 (${((areaAfter / areaBefore - 1) * 100).toFixed(1)}%)`);

const summary = { rangeM: [FROM_M, TO_M], before, after, squared: rotated, fronted, roadCuts, overlapCuts, dropped, footprintAreaM2: { before: Math.round(areaBefore), after: Math.round(areaAfter) } };
if (REPORT_PATH) {
  writeFileSync(resolve(process.cwd(), REPORT_PATH), `${JSON.stringify({
    ...summary,
    buildings: target.map((b) => ({ index: b.index, measured: orig.get(b.index), now: b.dropped ? null : { x: +b.x.toFixed(2), z: +b.z.toFixed(2), h: +b.h.toFixed(1), w: +b.w.toFixed(2), d: +b.d.toFixed(2) } })),
  }, null, 1)}\n`);
}
if (WRITE) {
  for (const b of target) {
    if (b.dropped) continue;
    b.row[0] = Math.round(b.x * 100);
    b.row[1] = Math.round(b.z * 100);
    b.row[2] = Math.round(b.h * 2) % 720;
    b.row[3] = Math.round(b.w * 100);
    b.row[4] = Math.round(b.d * 100);
  }
  const droppedIdx = new Set(target.filter((b) => b.dropped).map((b) => b.index));
  const fromIndex = pkg.extension?.fromIndex;
  pkg.buildings = rows.filter((_, i) => !droppedIdx.has(i));
  const lostBeforeExtension = fromIndex === undefined ? 0 : [...droppedIdx].filter((i) => i < fromIndex).length;
  if (fromIndex !== undefined) {
    pkg.extension.fromIndex = fromIndex - lostBeforeExtension;
    pkg.extension.count = pkg.buildings.length - pkg.extension.fromIndex;
  }
  pkg.provenance.regularize = {
    basis: "rule-squared-to-street-and-cleared-of-neighbours",
    by: "content/tamaden-1969/scripts/regularize-buildings.mjs",
    at: new Date().toISOString(),
    ...summary,
    droppedBeforeExtension: lostBeforeExtension,
    report: REPORT_PATH ?? null,
    note: "向きは道路に平行・直角へ回し（角度の上限なし）、道路に面した建物は建物線へ寄せ、車道・交差点・軌道と隣の建物へのめり込みは削って解消した。航空写真の分割から出た向きと外形は正確ではなかった（重なり・傾きの実測による）ので、規則の方を採った。実測の位置・向き・寸法は報告に1棟ずつ残してある。",
  };
  writeFileSync(OUT_PATH, `${JSON.stringify(pkg)}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
} else {
  console.log("\n(dry run - pass --write)");
}
