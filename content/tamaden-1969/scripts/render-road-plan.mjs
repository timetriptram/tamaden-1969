// Plan view of what the renderer actually lays on the ground.
//
// Every road defect this project has had was found by looking at the corridor
// from directly above, and every one was invisible from inside the cab: the
// streets culled from every viewpoint, the 112 m cross-street slabs
// standing on traced buildings, the pavement running 12 m from the tarmac it
// belongs to. A screenshot of the 3D view cannot settle any of those, because
// what is wrong is where things are in plan.
//
// So this draws the SHIPPED packages - not the authoring data - as an SVG: the
// same road polygons, junction faces, footways and route-relative ribbon spans
// the runtime builds, with the aerial-traced building footprints over them. If
// it looks like a street network here it is one; if a building sits in the
// middle of a road here, it does in the simulator too.
//
// Since F01B-2 it draws either edition. The modern edition's streets come from
// the same pipeline stopped before the 1969-isations,
// so the two plans are directly comparable: what differs between them is what
// the 1969-isation does, plus the roads that did not exist in 1969.
//
//   node content/tamaden-1969/scripts/render-road-plan.mjs [--from 150] [--to 700] [--out plan.svg]
//   node content/tamaden-1969/scripts/render-road-plan.mjs --edition modern
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { pointInRing } from "./lib/geometry2d.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const FROM_M = Number(arg("from", 150));
const TO_M = Number(arg("to", 700));
const LATERAL_M = Number(arg("lateral", 70));
const SCALE = Number(arg("scale", 2.6));
const OUT_PATH = resolve(process.cwd(), arg("out", "road-plan.svg"));
const EDITION = arg("edition", "historical");
if (EDITION !== "historical" && EDITION !== "modern") throw new Error(`--edition は historical か modern（受け取った値: ${EDITION}）`);

// Terrain is shared by both editions, so only the
// street layer swaps.
const main = JSON.parse(readFileSync(resolve(REPO_ROOT, "public/tamaden-1969/corridor-runtime-v1.json"), "utf8"));
const STREETS_PATH = EDITION === "modern"
  ? "public/tamaden-1969/modern/streets-osm-v1.json"
  : "public/tamaden-1969/corridor-streets-osm-v1.json";
const osm = JSON.parse(readFileSync(resolve(REPO_ROOT, STREETS_PATH), "utf8"));
// The 1969 buildings are an aerial trace of 1969 and have no business in a 2025
// plan. The modern edition's own buildings arrive in F01B-3; until then the
// modern plan draws streets only, which is honest about what has been built.
const bpkg = EDITION === "modern"
  ? null
  : JSON.parse(readFileSync(resolve(REPO_ROOT, "public/tamaden-1969/buildings-runtime-v1.json"), "utf8"));

const roads = [...(main.roads ?? []), ...(osm.roads ?? [])];
const junctions = osm.junctions ?? main.junctions ?? [];
const spans = osm.routeRibbonSpans ?? [];
const footway = osm.footway ?? null;
const profile = main.mainline?.widthProfile ?? [];

// Same width lookup as the renderer, so the ribbon spans are drawn at the width
// they are actually swept at rather than at a nominal one.
const runs = [...profile].sort((a, b) => a.fromM - b.fromM);
const bounds = runs.slice(0, -1).map((r, i) => (r.toM + runs[i + 1].fromM) / 2);
const BLEND_M = 12;
const smooth = (t) => t * t * (3 - 2 * t);
const CARRIAGEWAY_HALF_M = 12;
function halfWidthAt(d) {
  if (!runs.length) return CARRIAGEWAY_HALF_M;
  let i = 0;
  while (i < bounds.length && d >= bounds[i]) i += 1;
  const here = runs[i].widthM / 2;
  if (i > 0 && d < bounds[i - 1] + BLEND_M / 2) {
    const prev = runs[i - 1].widthM / 2;
    const t = (d - (bounds[i - 1] - BLEND_M / 2)) / BLEND_M;
    return prev + (here - prev) * smooth(Math.max(0, Math.min(1, t)));
  }
  if (i < bounds.length && d > bounds[i] - BLEND_M / 2) {
    const next = runs[i + 1].widthM / 2;
    const t = (d - (bounds[i] - BLEND_M / 2)) / BLEND_M;
    return here + (next - here) * smooth(Math.max(0, Math.min(1, t)));
  }
  return here;
}
function pointAt(d, lateral) {
  const a = { x: routeX(d), z: routeZ(d) };
  const ahead = { x: routeX(Math.min(ROUTE_LENGTH, d + 0.5)), z: routeZ(Math.min(ROUTE_LENGTH, d + 0.5)) };
  const behind = { x: routeX(Math.max(0, d - 0.5)), z: routeZ(Math.max(0, d - 0.5)) };
  let dx = ahead.x - behind.x;
  let dz = ahead.z - behind.z;
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  return { x: a.x + -dz * lateral, z: a.z + dx * lateral };
}

// ---- extent ----
let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
for (let d = FROM_M; d <= TO_M; d += 5) {
  for (const lateral of [-LATERAL_M, LATERAL_M]) {
    const p = pointAt(d, lateral);
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
}
const W = Math.round((maxX - minX) * SCALE);
const H = Math.round((maxZ - minZ) * SCALE);
const X = (x) => ((x - minX) * SCALE).toFixed(1);
const Z = (z) => ((z - minZ) * SCALE).toFixed(1);
const pathOf = (pts) => `M${pts.map((p) => `${X(p.x)},${Z(p.z)}`).join("L")}Z`;
const visible = (pts) => pts.some((p) => {
  const ref = routeReferenceFor(p.x, p.z);
  return ref.distanceM > FROM_M - 40 && ref.distanceM < TO_M + 40 && Math.abs(ref.lateralM) < LATERAL_M + 40;
});

const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
  `<rect width="100%" height="100%" fill="#cfc9bd"/>`];


// Same rule as the runtime mesher: a pavement stops at a side street's mouth.
const FW_CELL = 25;
const fwIndex = new Map();
for (const r of roads) {
  const reach = Math.max(1.2, r.widthM / 2) + Math.abs(r.lateralOffsetM ?? 0);
  for (let i = 1; i < r.polyline.length; i += 1) {
    const [ax, az] = r.polyline[i - 1];
    const [bx, bz] = r.polyline[i];
    for (let cx = Math.floor((Math.min(ax, bx) - reach) / FW_CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / FW_CELL); cx += 1) {
      for (let cz = Math.floor((Math.min(az, bz) - reach) / FW_CELL); cz <= Math.floor((Math.max(az, bz) + reach) / FW_CELL); cz += 1) {
        const k = `${cx},${cz}`;
        if (!fwIndex.has(k)) fwIndex.set(k, []);
        fwIndex.get(k).push({ r, i });
      }
    }
  }
}
function pavedByOther(x, z, self) {
  for (const { r, i } of fwIndex.get(`${Math.floor(x / FW_CELL)},${Math.floor(z / FW_CELL)}`) ?? []) {
    if (r === self) continue;
    const half = Math.max(1.2, r.widthM / 2);
    const offset = r.lateralOffsetM ?? 0;
    const [ax, az] = r.polyline[i - 1];
    const [bx, bz] = r.polyline[i];
    const dx = bx - ax; const dz = bz - az; const l2 = dx * dx + dz * dz;
    if (!l2) continue;
    const t = ((x - ax) * dx + (z - az) * dz) / l2;
    if (t < 0 || t > 1) continue;
    const len = Math.sqrt(l2); const px = ax + dx * t; const pz = az + dz * t;
    const lat = (x - px) * (-dz / len) + (z - pz) * (dx / len);
    if (Math.abs(lat - offset) <= half) return true;
  }
  for (const j of junctions) if (j.polygon && pointInRing(x, z, j.polygon)) return true;
  return false;
}
// footways first, so tarmac sits on top of them exactly as the lifts order it
let footwayQuads = 0;
if (footway) {
  for (const road of roads) {
    if (road.widthM < footway.minStreetWidthM) continue;
    const half = road.widthM / 2;
    const offset = road.lateralOffsetM ?? 0;
    for (let k = 0; k < road.polyline.length - 1; k += 1) {
      const [ax, az] = road.polyline[k];
      const [bx, bz] = road.polyline[k + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const ux = -dz / len;
      const uz = dx / len;
      for (const side of [1, -1]) {
        const inner = half + side * offset + footway.kerbStandoffM;
        const outer = inner + footway.widthM;
        const pts = [
          { x: ax + ux * inner * side, z: az + uz * inner * side },
          { x: bx + ux * inner * side, z: bz + uz * inner * side },
          { x: bx + ux * outer * side, z: bz + uz * outer * side },
          { x: ax + ux * outer * side, z: az + uz * outer * side },
        ];
        if (!visible(pts)) continue;
        if (pavedByOther((pts[0].x + pts[3].x) / 2, (pts[0].z + pts[3].z) / 2, road)
          || pavedByOther((pts[1].x + pts[2].x) / 2, (pts[1].z + pts[2].z) / 2, road)) continue;
        parts.push(`<path d="${pathOf(pts)}" fill="#e6e2d6"/>`);
        footwayQuads += 1;
      }
    }
  }
}

// streets
let streetQuads = 0;
for (const road of roads) {
  const half = Math.max(1.2, road.widthM / 2);
  const offset = road.lateralOffsetM ?? 0;
  // Mitred vertex normals, same rule as the runtime mesher, so the review sheet
  // shows the joint the simulator actually draws.
  const MITRE_LIMIT = 3;
  const dirOf = (a, b) => { const dx = b[0] - a[0]; const dz = b[1] - a[1]; const l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  const vn = road.polyline.map((here, k) => {
    const inDir = k > 0 ? dirOf(road.polyline[k - 1], here) : null;
    const outDir = k < road.polyline.length - 1 ? dirOf(here, road.polyline[k + 1]) : null;
    let d;
    if (inDir && outDir) {
      const sx = inDir[0] + outDir[0]; const sz = inDir[1] + outDir[1];
      const l = Math.hypot(sx, sz);
      d = l < 1e-6 ? outDir : [sx / l, sz / l];
    } else d = inDir ?? outDir ?? [1, 0];
    const ref = inDir ?? outDir ?? d;
    const cos = Math.abs(d[0] * ref[0] + d[1] * ref[1]);
    const scale = Math.min(MITRE_LIMIT, cos > 1e-3 ? 1 / cos : MITRE_LIMIT);
    return [-d[1] * scale, d[0] * scale];
  });
  for (let k = 0; k < road.polyline.length - 1; k += 1) {
    const [ax, az] = road.polyline[k];
    const [bx, bz] = road.polyline[k + 1];
    if (Math.hypot(bx - ax, bz - az) < 0.01) continue;
    const [n0x, n0z] = vn[k];
    const [n1x, n1z] = vn[k + 1];
    const pts = [
      { x: ax + n0x * (half + offset), z: az + n0z * (half + offset) },
      { x: bx + n1x * (half + offset), z: bz + n1z * (half + offset) },
      { x: bx - n1x * (half - offset), z: bz - n1z * (half - offset) },
      { x: ax - n0x * (half - offset), z: az - n0z * (half - offset) },
    ];
    if (!visible(pts)) continue;
    parts.push(`<path d="${pathOf(pts)}" fill="${road.level === "verified" ? "#232322" : "#43433f"}"/>`);
    streetQuads += 1;
  }
}

// junction faces, in a slightly different tone so they can be told apart while
// reviewing. They are the same asphalt in the simulator.
let junctionFaces = 0;
for (const junction of junctions) {
  if (!junction.polygon || junction.polygon.length < 3) continue;
  const pts = junction.polygon.map(([x, z]) => ({ x, z }));
  if (!visible(pts)) continue;
  parts.push(`<path d="${pathOf(pts)}" fill="#2f2f4a"/>`);
  junctionFaces += 1;
}

// the route-relative ribbon, only where the network leaves the axis bare
let spansDrawn = 0;
for (const [from, to] of spans) {
  if (to < FROM_M - 40 || from > TO_M + 40) continue;
  const left = [];
  const right = [];
  const steps = Math.max(8, Math.round((to - from) / 2));
  for (let i = 0; i <= steps; i += 1) {
    const d = from + ((to - from) * i) / steps;
    const half = halfWidthAt(d);
    left.push(pointAt(d, -half));
    right.push(pointAt(d, half));
  }
  parts.push(`<path d="${pathOf([...left, ...right.reverse()])}" fill="#6b2f2f"/>`);
  spansDrawn += 1;
}

// Building footprints, drawn last so any road on top of one is obvious.
//
// The two editions carry different SHAPES, not just different buildings: 1969
// is a rectangle per building (aerial trace) and 2025 is a polygon
// (PLATEAU lod0RoofEdge). Drawing both from their own form is what makes the
// plan comparable - a rectangle standing in for an L-shaped block would hide
// exactly the kind of mismatch this board exists to show.
if (EDITION === "modern") {
  // 高架。1969年の建築限界へ入る面（＝橋脚）と、その上を通る桁を描き分ける。
  // 平面図では両者が重なるので、橋脚を後に描いて上に出す。
  // 2026-09-10、高架は構造物ごとのファイルへ分かれた（実写テクスチャを貼るため）。
  // 平面図は板の輪郭さえ出れば足りるので、三角形をそのまま描く。
  const elevatedIndex = JSON.parse(readFileSync(resolve(REPO_ROOT, "public/tamaden-1969/modern/elevated/index.json"), "utf8"));
  for (const pass of [0, 1]) {
    for (const spec of elevatedIndex.structures) {
      if (spec.routeRangeM[1] < FROM_M - 60 || spec.routeRangeM[0] > TO_M + 60) continue;
      const structure = JSON.parse(readFileSync(resolve(REPO_ROOT, `public/tamaden-1969/modern/elevated/${spec.path}`), "utf8"));
      const [ox, , oz] = structure.centroid.map((value) => value / 100);
      const triangles = [];
      for (const group of structure.groups) {
        if (group.phase !== pass) continue;
        for (let i = 0; i + 8 < group.positions.length; i += 9) {
          triangles.push([0, 1, 2].map((k) => ({
            x: ox + group.positions[i + k * 3] / 100,
            z: oz + group.positions[i + k * 3 + 2] / 100,
          })));
        }
      }
      for (const pts of triangles) {
        const ref = routeReferenceFor(pts[0].x, pts[0].z);
        if (ref.distanceM < FROM_M - 40 || ref.distanceM > TO_M + 40 || Math.abs(ref.lateralM) > LATERAL_M + 40) continue;
        parts.push(pass
          ? `<path d="${pathOf(pts)}" fill="#e0483c" fill-opacity="0.55" stroke="#8c1c12" stroke-width="1.2"/>`
          : `<path d="${pathOf(pts)}" fill="#5b6570" fill-opacity="0.16" stroke="#3b434c" stroke-width="0.5"/>`);
      }
    }
  }

  const index = JSON.parse(readFileSync(resolve(REPO_ROOT, "public/tamaden-1969/modern/buildings-index.json"), "utf8"));
  for (const tile of index.tiles) {
    if (tile.toM < FROM_M - 60 || tile.fromM > TO_M + 60) continue;
    const payload = JSON.parse(readFileSync(resolve(REPO_ROOT, `public/tamaden-1969/modern/${tile.path}`), "utf8"));
    payload.headers.forEach(([xCm, zCm], i) => {
      const cx = xCm / 100;
      const cz = zCm / 100;
      const ref = routeReferenceFor(cx, cz);
      if (ref.distanceM < FROM_M - 40 || ref.distanceM > TO_M + 40 || Math.abs(ref.lateralM) > LATERAL_M + 40) return;
      const flat = payload.rings[i];
      const pts = [];
      for (let k = 0; k + 1 < flat.length; k += 2) pts.push({ x: cx + flat[k] / 100, z: cz + flat[k + 1] / 100 });
      if (pts.length < 3) return;
      parts.push(`<path d="${pathOf(pts)}" fill="#3a6ed9" fill-opacity="0.24" stroke="#1a3fa8" stroke-width="0.9"/>`);
    });
  }
}

const buildings = (bpkg?.buildings ?? []).map(([x, z, heading, w, d]) => ({
  x: x / 100, z: z / 100, headingDeg: heading / 2, w: w / 100, d: d / 100,
}));
for (const b of buildings) {
  const ref = routeReferenceFor(b.x, b.z);
  if (ref.distanceM < FROM_M - 40 || ref.distanceM > TO_M + 40 || Math.abs(ref.lateralM) > LATERAL_M + 40) continue;
  // The runtime's basis (corridorFabric buildBuildingMeshes): headingDeg is the
  // compass bearing of the depth axis (sin h, -cos h); width runs along
  // (-cos h, -sin h). This drew the mirror image (-h) until 2026-10-16, so every
  // plan board showed buildings turned the wrong way off their street.
  const rad = (b.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const pts = [[-b.w / 2, -b.d / 2], [b.w / 2, -b.d / 2], [b.w / 2, b.d / 2], [-b.w / 2, b.d / 2]]
    .map(([lx, lz]) => ({ x: b.x + hz * lx + hx * lz, z: b.z - hx * lx + hz * lz }));
  parts.push(`<path d="${pathOf(pts)}" fill="#d94b3a" fill-opacity="0.26" stroke="#a8291a" stroke-width="0.9"/>`);
}

// route axis and distance marks
const axis = [];
for (let d = FROM_M; d <= TO_M; d += 2) axis.push(pointAt(d, 0));
parts.push(`<polyline points="${axis.map((p) => `${X(p.x)},${Z(p.z)}`).join(" ")}" fill="none" stroke="#ffcf3a" stroke-width="2" stroke-dasharray="8 5"/>`);
for (let d = Math.ceil(FROM_M / 25) * 25; d <= TO_M; d += 25) {
  const p = pointAt(d, LATERAL_M * 0.9);
  parts.push(`<text x="${X(p.x)}" y="${Z(p.z)}" font-size="13" fill="#7b2ea8" font-family="monospace">${d}</text>`);
}
parts.push("</svg>");

writeFileSync(OUT_PATH, parts.join("\n"), "utf8");
console.log(`[${EDITION}] route ${FROM_M}-${TO_M} m, +-${LATERAL_M} m: ${streetQuads} street quads, ${junctionFaces} junction faces, ${footwayQuads} footway quads, ${spansDrawn} route-ribbon span(s)`);
console.log(`black/grey = street, navy = junction face, cream = footway, dark red = route-relative ribbon, red outline = 1969 traced building (航空写真trace・矩形), blue outline = 2025 PLATEAU building (LOD1・多角形), grey = 高架の桁 (電車が下をくぐる), red = 1969年の建築限界へ入る面＝橋脚 (半透明で描く対象)`);
console.log(`wrote ${OUT_PATH}  (${W}x${H})`);
