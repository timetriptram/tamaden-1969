// B12 Phase "DEM extraction": pull the corridor's real terrain out of the
// PLATEAU CityGML relief (dem) data and write it as a compact triangle mesh
// in the SAME runtime frame (tamaden-local-enu-v1) that world assets now use.
//
// Why: `runtime/tamadenRoute.ts` elevationFor() is a hand-authored profile —
// MASTER_INDEX.md calls it "旧REC-2縦断の弦長比率継承で暫定" (a provisional
// carry-over, not PLATEAU DEM). Phase 1 placed every world asset in absolute
// (x,z), but their vertical position still comes from projecting onto the
// route and asking elevationFor() — a route-distance-only approximation that
// only makes sense for things sitting right on the line. Anything traced off
// to the side (Phase 2 roads, Phase 3 buildings) needs a real heightAt(x,z).
//
// Source: REF-GEO-PLATEAU-13113-2025 / REF-GEO-PLATEAU-13110-2025, both
// already registered in docs/reference/MASTER_INDEX.md and hashed in
// data/geospatial/tokyo-plateau-2025-v5.json (terrainOwnership). This script
// only extracts a corridor slice from data already on disk; it does not
// download anything.
//
//   node content/tamaden-1969/scripts/extract-plateau-dem.mjs
//
// Method:
//   1. Stream each ward's `udx/dem/533935_dem_6697_op.gml` straight out of
//      its zip (never fully decompressed to disk — the file is 378-845 MB).
//   2. Each <dem:ReliefFeature> is one third-mesh (gml:name = 8-digit code).
//      Keep only third-meshes this ward OWNS per terrainSelectionPolicy
//      ("select the DEM feature belonging to its official administrative
//      area, do not infer coverage from the envelope alone") — the same 7
//      meshes already vetted for bldg/tran in `corridor.selectedThirdMeshes`.
//      A third-mesh can physically appear in BOTH ward files (ward packages
//      overlap at boundaries); taking it from only its owning ward avoids
//      extracting the same ground twice.
//   3. Within a kept mesh, each <gml:posList> is one triangle: 4 points
//      (lat, lon, elevM), closed (4th repeats the 1st). Convert every vertex
//      through the project's own plateauToRuntime() — the identical
//      transform world assets and the route already use — then keep the
//      triangle only if it overlaps the route corridor (+ margin).
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createHash } from "node:crypto";
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { plateauToRuntime } from "../runtime/geospatialTransform.ts";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const ZIP_PATH = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025/shibuya-ohashi-plateau-source-subset-v3.zip");
// NOT under data/: data/ is what the build bundles into the site
// (data/world/*.json is statically imported by TrainSimulator.tsx), and this
// file is far too large for that. The site gets a 10 m grid cut from it
// (build-runtime-corridor.mjs). Load this only from Node scripts
// (readFileSync), never via a static import.
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-dem-v1.json");

// Which third-mesh each ward's dem file is authoritative for, from
// data/geospatial/tokyo-plateau-2025-v5.json meshOwnership (already vetted in
// B03 for bldg/tran; reused here rather than re-deriving mesh selection).
const REGIONS = [
  {
    masterId: "REF-GEO-PLATEAU-13113-2025",
    entry: "13113/udx/dem/533935_dem_6697_op.gml",
    expectedSha256: "08dd2a06bdb5ea7eb1423cca6e9f06ad7516b270412068afe2a078f650bf9d40",
    ownedMeshes: new Set(["53393575", "53393585", "53393586", "53393595", "53393596"]),
  },
  {
    masterId: "REF-GEO-PLATEAU-13110-2025",
    entry: "13110/udx/dem/533935_dem_6697_op.gml",
    expectedSha256: "d138665eb20da31aab2f9e86da6464c5fe01053d9f6d16a2a9a4932e8dcb390b",
    ownedMeshes: new Set(["53393574", "53393584"]),
  },
];

// Corridor bounding box in runtime metres, from the route's own extent
// (measured 2026-08-19: x -1331.76..50.06, z -4.99..842.18) plus a margin.
// 150 m comfortably covers today's 60-72 m parcelOuterOffsetM plus headroom
// for Phase 2/3 tracing further from the line than the current procedural
// frontage.
//
// 2026-09-08、150 → 320 へ広げた。現代版の街が軌道から120 mで切れて、その先が
// 白い空だったため（回廊幅を250 mへ広げる）。**bboxの余白は帯の幅ではない**：
// routeは南西へ斜めに走るので、bbox+150 mが直交方向に保証するのは実測で
// **154 m（route 0 m、渋谷）** しかない。中央部は余るが、端で足りない。
// 帯250 mを地形が確実に覆うようにmarginを320 mにした（保証は約320 m）。
// grid 170×116=19,720 → 204×150=30,600 sample（+55%）。
const MARGIN_M = 320;
function computeRouteBoundsM() {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let d = 0; d <= ROUTE_LENGTH; d += 1) {
    const x = routeX(d);
    const z = routeZ(d);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX: minX - MARGIN_M, maxX: maxX + MARGIN_M, minZ: minZ - MARGIN_M, maxZ: maxZ + MARGIN_M };
}
const BOUNDS = computeRouteBoundsM();

function triangleOverlapsBounds(v0, v1, v2) {
  const minX = Math.min(v0[0], v1[0], v2[0]);
  const maxX = Math.max(v0[0], v1[0], v2[0]);
  const minZ = Math.min(v0[2], v1[2], v2[2]);
  const maxZ = Math.max(v0[2], v1[2], v2[2]);
  return minX <= BOUNDS.maxX && maxX >= BOUNDS.minX && minZ <= BOUNDS.maxZ && maxZ >= BOUNDS.minZ;
}

const round = (v) => Math.round(v * 100) / 100; // cm — far finer than DEM accuracy, keeps output reproducible

/** Stream one region's dem GML, yielding kept triangles as they complete. */
async function extractRegion(region, onTriangle) {
  const stats = { meshesSeen: new Set(), meshesKept: new Set(), trianglesSeen: 0, trianglesKept: 0 };
  const hash = createHash("sha256");

  await new Promise((resolvePromise, reject) => {
    const proc = spawn("unzip", ["-p", ZIP_PATH, region.entry], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    let state = "seek"; // seek -> name -> body
    let keep = false;
    let meshCode = null;

    const RELIEF_OPEN = "<dem:ReliefFeature";
    const NAME_OPEN = "<gml:name>";
    const NAME_CLOSE = "</gml:name>";
    const RELIEF_CLOSE = "</dem:ReliefFeature>";
    const POS_LIST_RE = /<gml:posList>([^<]+)<\/gml:posList>/g;

    function extractTriangles(blockText) {
      POS_LIST_RE.lastIndex = 0;
      let match;
      while ((match = POS_LIST_RE.exec(blockText))) {
        const nums = match[1].trim().split(/\s+/).map(Number);
        // Closed ring: 4 points (lat,lon,elev) x 4, 4th repeats 1st.
        if (nums.length < 9) continue;
        stats.trianglesSeen += 1;
        const verts = [];
        for (let i = 0; i < 3; i += 1) {
          const [latitudeDeg, longitudeDeg, elevationM] = nums.slice(i * 3, i * 3 + 3);
          const p = plateauToRuntime({ latitudeDeg, longitudeDeg, elevationM });
          verts.push([p.x, p.y, p.z]);
        }
        if (!triangleOverlapsBounds(verts[0], verts[1], verts[2])) continue;
        stats.trianglesKept += 1;
        onTriangle(verts.map(([x, y, z]) => [round(x), round(y), round(z)]));
      }
    }

    function pump() {
      for (;;) {
        if (state === "seek") {
          const startIdx = buffer.indexOf(RELIEF_OPEN);
          if (startIdx === -1) {
            if (buffer.length > 64) buffer = buffer.slice(-64);
            return;
          }
          buffer = buffer.slice(startIdx);
          state = "name";
          continue;
        }
        if (state === "name") {
          const nameOpen = buffer.indexOf(NAME_OPEN);
          const nameClose = buffer.indexOf(NAME_CLOSE);
          if (nameOpen === -1 || nameClose === -1 || nameClose < nameOpen) return;
          meshCode = buffer.slice(nameOpen + NAME_OPEN.length, nameClose);
          keep = region.ownedMeshes.has(meshCode);
          stats.meshesSeen.add(meshCode);
          if (keep) stats.meshesKept.add(meshCode);
          state = "body";
          continue;
        }
        // state === "body"
        const endIdx = buffer.indexOf(RELIEF_CLOSE);
        if (endIdx === -1) return; // wait for more data; a mesh block can run tens of MB
        const blockEnd = endIdx + RELIEF_CLOSE.length;
        if (keep) extractTriangles(buffer.slice(0, blockEnd));
        buffer = buffer.slice(blockEnd);
        state = "seek";
      }
    }

    proc.stdout.on("data", (chunk) => {
      hash.update(chunk);
      buffer += decoder.write(chunk);
      pump();
    });
    proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", reject);
    proc.on("close", (code) => {
      buffer += decoder.end();
      pump();
      if (code !== 0) return reject(new Error(`unzip exited ${code} for ${region.entry}`));
      const actualSha256 = hash.digest("hex");
      if (actualSha256 !== region.expectedSha256) {
        return reject(new Error(
          `${region.entry}: sha256 mismatch — expected ${region.expectedSha256} (registered in tokyo-plateau-2025-v5.json), got ${actualSha256}. Source file changed since B03 registration; do not proceed without re-verifying provenance.`,
        ));
      }
      resolvePromise();
    });
  });

  return stats;
}

async function main() {
  const triangles = [];
  const report = [];

  for (const region of REGIONS) {
    const stats = await extractRegion(region, (tri) => triangles.push(tri));
    const missingOwned = [...region.ownedMeshes].filter((m) => !stats.meshesKept.has(m));
    if (missingOwned.length > 0) {
      throw new Error(`${region.entry}: expected meshes ${missingOwned.join(",")} not found in source (mesh naming or file assumption changed)`);
    }
    report.push({
      masterId: region.masterId,
      entry: region.entry,
      sha256: region.expectedSha256,
      meshesInFile: stats.meshesSeen.size,
      meshesOwned: [...region.ownedMeshes],
      trianglesSeenInOwnedMeshes: stats.trianglesSeen,
      trianglesKeptAfterCorridorClip: stats.trianglesKept,
    });
    console.log(`${region.masterId}: ${stats.meshesSeen.size} meshes in file, kept ${region.ownedMeshes.size} owned -> ${stats.trianglesKept} corridor triangles`);
  }

  let minY = Infinity, maxY = -Infinity;
  for (const tri of triangles) for (const [, y] of tri) { if (y < minY) minY = y; if (y > maxY) maxY = y; }

  const out = {
    schemaVersion: "0.1.0",
    id: "tamaden-corridor-dem-v1",
    frame: "tamaden-local-enu-v1",
    provenance: {
      sourceMasterIds: REGIONS.map((r) => r.masterId),
      geospatialBaseId: "tokyo-plateau-2025-v5",
      extractedBy: "content/tamaden-1969/scripts/extract-plateau-dem.mjs",
      extractedAt: new Date().toISOString(),
      regions: report,
      corridorBoundsM: BOUNDS,
      marginM: MARGIN_M,
      note: "PLATEAU relief (dem) LOD1 TIN, ward-clipped to the two adopted Geospatial Base masters, restricted to the third-meshes each ward owns (data/geospatial/tokyo-plateau-2025-v5.json meshOwnership) so boundary meshes present in both ward packages are not double-counted, then clipped to the route corridor + margin. Height datum: Tokyo Peil orthometric (EPSG:6697 vertical component), same convention as runtime +Y.",
      runtimeDistribution: false,
      runtimeDistributionNote: "Cut out of the PLATEAU original and processed; may be redistributed with the credit (terms: reference/licenses/PLATEAU_2025_V5_2026-08-12.md). The site does not load this file: only the Node build scripts read it.",
    },
    elevationRangeM: { min: round(minY), max: round(maxY) },
    triangleCount: triangles.length,
    // Flat [x,y,z, x,y,z, x,y,z] per triangle — smaller on disk than nested
    // arrays and trivial to re-chunk into Float32Array at load time.
    triangles: triangles.map((tri) => tri.flat()),
  };

  writeFileSync(OUT_PATH, JSON.stringify(out), "utf8");
  const bytes = readFileSync(OUT_PATH).length;
  console.log(`\nwrote ${OUT_PATH}`);
  console.log(`triangles: ${triangles.length}, bytes: ${bytes} (${(bytes / 1048576).toFixed(2)} MB), elevation range: ${out.elevationRangeM.min}m .. ${out.elevationRangeM.max}m`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
