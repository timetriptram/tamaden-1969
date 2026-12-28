// cut the Ohashi–Sangenjaya terrain out of PLATEAU DEM, in the same
// runtime frame and triangle format as tamaden-corridor-dem-v1.json.
//
//   node content/tamaden-1969/scripts/extract-plateau-dem-f03.mjs
//
// Why a second file instead of widening extract-plateau-dem.mjs. That script
// sizes its window from the running route (渋谷—大橋) and its output is the
// shipped terrain for that part; re-cutting it would move every height there.
// F03-3 ships this file next to it: build-runtime-corridor.mjs reads both.
//
// Clip. Since F03-3 the slice is the band within MARGIN_M of the traced line
// (the same margin as the corridor DEM), not its bounding box: the line runs
// diagonally and the box was three quarters off-corridor (26 MB, untracked).
//
// Ward ownership. PLATEAU cuts relief per ward, and two of the four F03
// third-meshes (53393574, 53393584) straddle the Meguro/Setagaya boundary
//. Each ward's ReliefFeature for a shared mesh covers only that
// ward's land, so for those two meshes both are taken - the union is the
// mesh. 53393573 and 53393583 are Setagaya only; 53393563 holds the end of
// the Komazawa-side stub past Sangenjaya.
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { plateauToRuntime } from "../runtime/geospatialTransform.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PLATEAU_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
const PROPOSAL_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-dem-v1.json");

const REGIONS = [
  {
    masterId: "REF-GEO-PLATEAU-13112-2025",
    zip: "13112_setagaya-ku_pref_2025_citygml_1_op.zip",
    // The Setagaya package splits second-mesh 533935 in two by row; rows 5-9
    // (which hold 7x and 8x) are in the _50_ file.
    entry: "udx/dem/533935_dem_6697_50_op.gml",
    meshes: new Set(["53393563", "53393573", "53393574", "53393583", "53393584"]),
  },
  {
    masterId: "REF-GEO-PLATEAU-13110-2025",
    zip: "shibuya-ohashi-plateau-source-subset-v3.zip",
    entry: "13110/udx/dem/533935_dem_6697_op.gml",
    meshes: new Set(["53393574", "53393584"]),
  },
];

// The approved alignment's extent plus a margin wide enough for the world
// band F03-3 will build (the shipped corridor uses 320 m for a 250 m band).
const MARGIN_M = 320;
const proposal = JSON.parse(readFileSync(PROPOSAL_PATH, "utf8"));
const xs = proposal.segments.flatMap((s) => [s.start[0], s.end[0]]);
const zs = proposal.segments.flatMap((s) => [s.start[1], s.end[1]]);
const BOUNDS = { minX: Math.min(...xs) - MARGIN_M, maxX: Math.max(...xs) + MARGIN_M, minZ: Math.min(...zs) - MARGIN_M, maxZ: Math.max(...zs) + MARGIN_M };
// The traced chain at 5 m, bucketed, for the band test.
const chainPoints = [];
for (const seg of proposal.segments) {
  const n = Math.max(1, Math.ceil(seg.lengthM / 5));
  for (let k = 0; k <= n; k += 1) {
    const t = k / n;
    if (seg.type === "line") { chainPoints.push([seg.start[0] + (seg.end[0] - seg.start[0]) * t, seg.start[1] + (seg.end[1] - seg.start[1]) * t]); continue; }
    const a0 = Math.atan2(seg.start[1] - seg.center[1], seg.start[0] - seg.center[0]);
    let d = Math.atan2(seg.end[1] - seg.center[1], seg.end[0] - seg.center[0]) - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    chainPoints.push([seg.center[0] + Math.cos(a0 + d * t) * seg.radiusM, seg.center[1] + Math.sin(a0 + d * t) * seg.radiusM]);
  }
}
const BUCKET_M = 100;
const chainBuckets = new Map();
for (const p of chainPoints) {
  const k = `${Math.floor(p[0] / BUCKET_M)},${Math.floor(p[1] / BUCKET_M)}`;
  if (!chainBuckets.has(k)) chainBuckets.set(k, []);
  chainBuckets.get(k).push(p);
}
// A triangle is kept when its centroid is within MARGIN_M (+ the 5 m chord) of the line.
const reach = Math.ceil((MARGIN_M + 5) / BUCKET_M);
function nearChain(x, z) {
  const bx = Math.floor(x / BUCKET_M);
  const bz = Math.floor(z / BUCKET_M);
  for (let i = bx - reach; i <= bx + reach; i += 1) {
    for (let j = bz - reach; j <= bz + reach; j += 1) {
      for (const [px, pz] of chainBuckets.get(`${i},${j}`) ?? []) if ((x - px) ** 2 + (z - pz) ** 2 <= (MARGIN_M + 5) ** 2) return true;
    }
  }
  return false;
}
const round = (v) => Math.round(v * 100) / 100;

async function extractRegion(region, onTriangle) {
  const stats = { meshesSeen: new Set(), meshesKept: new Set(), trianglesKept: 0 };
  const hash = createHash("sha256");
  await new Promise((resolvePromise, reject) => {
    const proc = spawn("unzip", ["-p", resolve(PLATEAU_DIR, region.zip), region.entry], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    let keep = null;
    const OPEN = "<dem:ReliefFeature";
    const CLOSE = "</dem:ReliefFeature>";
    const POS = /<gml:posList>([^<]+)<\/gml:posList>/g;
    function triangles(text) {
      POS.lastIndex = 0;
      let m;
      while ((m = POS.exec(text))) {
        const n = m[1].trim().split(/\s+/).map(Number);
        if (n.length < 9) continue;
        const v = [0, 3, 6].map((i) => { const p = plateauToRuntime({ latitudeDeg: n[i], longitudeDeg: n[i + 1], elevationM: n[i + 2] }); return [p.x, p.y, p.z]; });
        const minX = Math.min(v[0][0], v[1][0], v[2][0]), maxX = Math.max(v[0][0], v[1][0], v[2][0]);
        const minZ = Math.min(v[0][2], v[1][2], v[2][2]), maxZ = Math.max(v[0][2], v[1][2], v[2][2]);
        if (maxX < BOUNDS.minX || minX > BOUNDS.maxX || maxZ < BOUNDS.minZ || minZ > BOUNDS.maxZ) continue;
        if (!nearChain((v[0][0] + v[1][0] + v[2][0]) / 3, (v[0][2] + v[1][2] + v[2][2]) / 3)) continue;
        stats.trianglesKept += 1;
        onTriangle(v.flat().map(round));
      }
    }
    // A ReliefFeature is hundreds of MB; never hold one whole. Decide keep/skip
    // from its gml:name, then consume posLists as they stream past.
    function pump(final = false) {
      for (;;) {
        if (keep === null) {
          const start = buffer.indexOf(OPEN);
          if (start === -1) { buffer = buffer.slice(-64); return; }
          const nameMatch = buffer.slice(start).match(/<gml:name>(\d{8})<\/gml:name>/);
          if (!nameMatch) { buffer = buffer.slice(start); return; }
          stats.meshesSeen.add(nameMatch[1]);
          keep = region.meshes.has(nameMatch[1]);
          if (keep) stats.meshesKept.add(nameMatch[1]);
          buffer = buffer.slice(start + nameMatch.index + nameMatch[0].length);
          continue;
        }
        const end = buffer.indexOf(CLOSE);
        const cut = end === -1 ? buffer.lastIndexOf("</gml:posList>") : end;
        if (cut === -1) { if (final) buffer = ""; return; }
        if (keep) triangles(buffer.slice(0, cut + (end === -1 ? "</gml:posList>".length : 0)));
        if (end === -1) { buffer = buffer.slice(cut + "</gml:posList>".length); return; }
        buffer = buffer.slice(end + CLOSE.length);
        keep = null;
      }
    }
    proc.stdout.on("data", (chunk) => { hash.update(chunk); buffer += decoder.write(chunk); pump(); });
    proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", reject);
    proc.on("close", (code) => {
      buffer += decoder.end();
      pump(true);
      if (code !== 0) return reject(new Error(`unzip exited ${code} for ${region.entry}`));
      resolvePromise();
    });
  });
  return { masterId: region.masterId, entry: region.entry, sha256: hash.digest("hex"), meshesInFile: stats.meshesSeen.size, meshesTaken: [...stats.meshesKept].sort(), trianglesKept: stats.trianglesKept };
}

const triangles = [];
const regions = [];
for (const region of REGIONS) {
  const r = await extractRegion(region, (t) => triangles.push(t));
  console.log(`${r.masterId} ${r.entry}: meshes ${r.meshesTaken.join(",")} / ${r.trianglesKept} triangles`);
  regions.push(r);
}
let minY = Infinity, maxY = -Infinity;
for (const t of triangles) for (const y of [t[1], t[4], t[7]]) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
writeFileSync(OUT_PATH, `${JSON.stringify({
  schemaVersion: "0.1.0",
  id: "REF-GEO-PLATEAU-DEM-OHASHI-SANGENJAYA-V1",
  frame: "tamaden-local-enu-v1",
  provenance: {
    sourceMasterIds: REGIONS.map((r) => r.masterId),
    extractedBy: "content/tamaden-1969/scripts/extract-plateau-dem-f03.mjs",
    extractedAt: new Date().toISOString(),
    regions,
    boundsM: Object.fromEntries(Object.entries(BOUNDS).map(([k, v]) => [k, round(v)])),
    marginM: MARGIN_M,
    note: `大坂（CP-006）から三軒茶屋の先までの線形から${MARGIN_M} m以内（三角形の重心）。build-runtime-corridor.mjs が回廊DEMと合わせて地形格子にする。目黒区・世田谷区にまたがるmesh（53393574・53393584）は両区のReliefFeatureを合わせている`,
  },
  elevationRangeM: { min: minY, max: maxY },
  triangleCount: triangles.length,
  triangles,
})}\n`);
console.log(`wrote ${OUT_PATH} (${triangles.length} triangles, ${minY}–${maxY} m)`);
