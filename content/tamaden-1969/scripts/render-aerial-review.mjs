// The person's road review: render the sheets a person reviews the road network on.
//
// The review is a human reading the 1961-69 photograph against the modern
// network, so the sheet has to carry both, at a scale where a kerb is legible,
// with the numbers being judged printed on the thing being judged. Reading a
// width off a screenshot without the modelled value beside it is guesswork.
//
// OUTPUT GOES OUTSIDE THE REPOSITORY by default. The GSI 1961-69 orthophoto is
// reference-only-not-distributed imagery (reference/raw/maps/README.md: not
// redistributed, not bundled), and these sheets have it baked in. Same rule the
// world-compare capture endpoint already follows.
//
//   node content/tamaden-1969/scripts/render-aerial-review.mjs \
//     --from 300 --to 470 --lateral 90 --out /tmp/review.svg
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { luminanceAt } from "./lib/aerial-sampler.mjs";
import { encodePng } from "./lib/png.mjs";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH, SHARED_TRACK_START } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const FROM_M = Number(arg("from", 300));
const TO_M = Number(arg("to", 470));
const LATERAL_M = Number(arg("lateral", 90));
const SCALE = Number(arg("scale", 3.2));
const TITLE = arg("title", `route ${FROM_M}-${TO_M} m`);
const OUT = resolve(process.cwd(), arg("out", "aerial-review.svg"));
const PNG_OUT = `${OUT.replace(/\.svg$/, "")}-base.png`;

const layer = JSON.parse(readFileSync(resolve(REPO_ROOT, "public/tamaden-1969/corridor-streets-osm-v1.json"), "utf8"));
const roads = layer.roads;
const junctions = layer.junctions ?? [];
const spans = layer.routeRibbonSpans ?? [];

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

let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
for (let d = FROM_M; d <= TO_M; d += 4) {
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

// ---- the photograph ---------------------------------------------------------
const rgb = Buffer.alloc(W * H * 3);
let missing = 0;
for (let py = 0; py < H; py += 1) {
  for (let px = 0; px < W; px += 1) {
    const l = luminanceAt(minX + px / SCALE, minZ + py / SCALE);
    const v = l === null ? (missing += 1, 30) : Math.max(0, Math.min(255, Math.round(l)));
    const i = (py * W + px) * 3;
    rgb[i] = v; rgb[i + 1] = v; rgb[i + 2] = v;
  }
}
writeFileSync(PNG_OUT, encodePng(W, H, rgb));
const base64 = readFileSync(PNG_OUT).toString("base64");

const visible = (pts) => pts.some((p) => {
  const ref = routeReferenceFor(p.x, p.z);
  return ref.distanceM > FROM_M - 60 && ref.distanceM < TO_M + 60 && Math.abs(ref.lateralM) < LATERAL_M + 60;
});
const pathOf = (pts) => `M${pts.map((p) => `${X(p.x)},${Z(p.z)}`).join("L")}Z`;

const parts = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
  `<image href="data:image/png;base64,${base64}" x="0" y="0" width="${W}" height="${H}"/>`,
];

// ---- the modelled network, translucent so the photo reads through ----------
const labelled = [];
for (const road of roads) {
  const half = Math.max(1.2, road.widthM / 2);
  const offset = road.lateralOffsetM ?? 0;
  let drew = false;
  for (let i = 1; i < road.polyline.length; i += 1) {
    const [ax, az] = road.polyline[i - 1];
    const [bx, bz] = road.polyline[i];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const ux = -(bz - az) / len;
    const uz = (bx - ax) / len;
    const nx = ux * half;
    const nz = uz * half;
    const ox = ux * offset;
    const oz = uz * offset;
    const pts = [
      { x: ax + nx + ox, z: az + nz + oz }, { x: bx + nx + ox, z: bz + nz + oz },
      { x: bx - nx + ox, z: bz - nz + oz }, { x: ax - nx + ox, z: az - nz + oz },
    ];
    if (!visible(pts)) continue;
    const colour = road.level === "verified" ? "#00e5ff" : "#ff5aa8";
    parts.push(`<path d="${pathOf(pts)}" fill="${colour}" fill-opacity="0.32" stroke="${colour}" stroke-opacity="0.75" stroke-width="1"/>`);
    drew = true;
  }
  if (drew) labelled.push(road);
}
for (const junction of junctions) {
  if (!junction.polygon) continue;
  const pts = junction.polygon.map(([x, z]) => ({ x, z }));
  if (!visible(pts)) continue;
  parts.push(`<path d="${pathOf(pts)}" fill="#ffd23c" fill-opacity="0.25"/>`);
}

// ---- the route-relative ribbon, where the network leaves the axis bare -----
for (const [from, to] of spans) {
  if (to < FROM_M - 40 || from > TO_M + 40) continue;
  const left = []; const right = [];
  const steps = Math.max(8, Math.round((to - from) / 2));
  for (let i = 0; i <= steps; i += 1) {
    const d = from + ((to - from) * i) / steps;
    left.push(pointAt(d, -12));
    right.push(pointAt(d, 12));
  }
  parts.push(`<path d="${pathOf([...left, ...right.reverse()])}" fill="#ff3b30" fill-opacity="0.22" stroke="#ff3b30" stroke-dasharray="8 5" stroke-width="2"/>`);
  const mid = pointAt((from + to) / 2, 20);
  parts.push(`<text x="${X(mid.x)}" y="${Z(mid.z)}" font-size="15" fill="#ff6b60" font-family="monospace">軌道軸に街路なし ${Math.round(from)}-${Math.round(to)}m</text>`);
}

// ---- the numbers being judged, printed on the thing being judged -----------
// Placed once per way, at its midpoint, offset clear of its own carriageway.
const placed = [];
for (const road of labelled) {
  const mid = road.polyline[Math.floor(road.polyline.length / 2)];
  const ref = routeReferenceFor(mid[0], mid[1]);
  if (ref.distanceM < FROM_M - 20 || ref.distanceM > TO_M + 20) continue;
  if (road.widthM < 6) continue;                       // labelling every alley is noise
  const p = { x: mid[0], z: mid[1] };
  if (placed.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 26)) continue;
  placed.push(p);
  const label = `${road.name ?? road.osmKind ?? ""} ${road.widthM}m${road.widthSpreadM ? ` ±${road.widthSpreadM}` : ""}`;
  parts.push(`<text x="${X(p.x)}" y="${Z(p.z)}" font-size="14" fill="#000" stroke="#fff" stroke-width="3" paint-order="stroke" font-family="monospace">${label}</text>`);
}

// ---- route axis, the shared-track boundary, ticks and a scale bar -----------
const axis = [];
for (let d = FROM_M; d <= TO_M; d += 2) axis.push(pointAt(d, 0));
parts.push(`<polyline points="${axis.map((p) => `${X(p.x)},${Z(p.z)}`).join(" ")}" fill="none" stroke="#39ff88" stroke-width="2.5" stroke-dasharray="11 7"/>`);
if (SHARED_TRACK_START > FROM_M && SHARED_TRACK_START < TO_M) {
  const a = pointAt(SHARED_TRACK_START, -30);
  const b = pointAt(SHARED_TRACK_START, 30);
  parts.push(`<line x1="${X(a.x)}" y1="${Z(a.z)}" x2="${X(b.x)}" y2="${Z(b.z)}" stroke="#39ff88" stroke-width="3"/>`);
  parts.push(`<text x="${X(b.x)}" y="${Z(b.z)}" font-size="15" fill="#39ff88" font-family="monospace">専用/併用 境界 ${SHARED_TRACK_START}m</text>`);
}
for (let d = Math.ceil(FROM_M / 25) * 25; d <= TO_M; d += 25) {
  const p = pointAt(d, 0);
  const q = pointAt(d, 10);
  parts.push(`<line x1="${X(p.x)}" y1="${Z(p.z)}" x2="${X(q.x)}" y2="${Z(q.z)}" stroke="#39ff88" stroke-width="1.5"/>`);
  parts.push(`<text x="${X(q.x)}" y="${Z(q.z)}" font-size="14" fill="#39ff88" font-family="monospace">${d}</text>`);
}
// scale bar: 50 m along the route at this zoom
const barPx = 50 * SCALE;
parts.push(`<rect x="16" y="${H - 46}" width="${barPx + 16}" height="30" fill="#000" fill-opacity="0.55"/>`);
parts.push(`<rect x="24" y="${H - 26}" width="${barPx}" height="5" fill="#fff"/>`);
parts.push(`<text x="24" y="${H - 32}" font-size="14" fill="#fff" font-family="monospace">50 m</text>`);
parts.push(`<rect x="16" y="14" width="${Math.max(360, TITLE.length * 11)}" height="58" fill="#000" fill-opacity="0.55"/>`);
parts.push(`<text x="24" y="36" font-size="17" fill="#fff" font-family="monospace">${TITLE}</text>`);
parts.push(`<text x="24" y="58" font-size="13" fill="#bbb" font-family="monospace">桃=assumed 水=verified 黄=交差点 赤破線=軌道軸に街路なし 緑=軌道軸</text>`);
parts.push("</svg>");

writeFileSync(OUT, parts.join("\n"), "utf8");
console.log(`${TITLE}: ${W}x${H} px at ${SCALE} px/m, ${missing} px outside the photo`);
console.log(`wrote ${OUT}`);
console.log("NOTE: the 1961-69 orthophoto is baked into this file. Keep it out of the repository.");
