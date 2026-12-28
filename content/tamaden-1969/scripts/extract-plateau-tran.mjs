// pull the corridor's road SURFACES out of PLATEAU
// CityGML transportation (tran) data into the runtime frame.
//
// What this is and is not: PLATEAU tran is the 2025 road layout. The project
// already registers it as `modern-road-control-only-not-1969-track`
// (data/geospatial/tokyo-plateau-2025-v5.json). It is NOT a 1969 source. It
// is used here as an accurate, correctly-georeferenced geometric scaffold
// which the 1969 aerial photo then arbitrates, road by road.
//
// Inspected 2026-08-19: each <tran:Road> carries a lod1MultiSurface of flat
// polygons (all vertices at elevation 0) and essentially no useful thematic
// attributes for this corridor - tran:function is 9020 ("不明"/unknown) and
// tran:usage is 9 ("不明"), so road class must come from geometry (width)
// and from the aerial photo, not from PLATEAU metadata. There is also no
// lod0 network, i.e. no centrelines and no junction nodes; deriving those is
// step 2 (build-road-network.mjs).
//
//   node content/tamaden-1969/scripts/extract-plateau-tran.mjs
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createHash } from "node:crypto";
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { plateauToRuntime } from "../runtime/geospatialTransform.ts";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH, SPINE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PLATEAU_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
const SUBSET_ZIP = "shibuya-ohashi-plateau-source-subset-v3.zip";
const SETAGAYA_ZIP = "13112_setagaya-ku_pref_2025_citygml_1_op.zip";
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-tran-v1.json");

// One file per third-mesh. A mesh on a ward boundary is in both wards'
// packages WHOLE: 53393574 and 53393584 are byte-for-byte the same road set in
// the Meguro and Setagaya packages (834 / 1,055 roads, same gml:ids, checked
// 2026-10-15). So each mesh is read once, from the ward meshOwnership names.
// F03-3 adds the Setagaya meshes the extension crosses.
const ENTRIES = [
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393575", entry: "13113/udx/tran/53393575_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393585", entry: "13113/udx/tran/53393585_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393586", entry: "13113/udx/tran/53393586_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393595", entry: "13113/udx/tran/53393595_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393596", entry: "13113/udx/tran/53393596_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13110-2025", mesh: "53393574", entry: "13110/udx/tran/53393574_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13110-2025", mesh: "53393584", entry: "13110/udx/tran/53393584_tran_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13112-2025", mesh: "53393563", entry: "udx/tran/53393563_tran_6697_op.gml", zip: SETAGAYA_ZIP },
  { masterId: "REF-GEO-PLATEAU-13112-2025", mesh: "53393573", entry: "udx/tran/53393573_tran_6697_op.gml", zip: SETAGAYA_ZIP },
  { masterId: "REF-GEO-PLATEAU-13112-2025", mesh: "53393583", entry: "udx/tran/53393583_tran_6697_op.gml", zip: SETAGAYA_ZIP },
];

// Same corridor window as the DEM extraction so the two derived datasets
// cover exactly the same ground.
const MARGIN_M = 150;
// Two boxes: the 渋谷—大橋 one as it always was (so nothing there changes), and
// one round the extension. One box over the whole line would be mostly
// off-corridor, the line running diagonally.
function computeRouteBoundsM(fromM, toM) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let d = fromM; d <= toM; d += 1) {
    const x = routeX(d);
    const z = routeZ(d);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX: minX - MARGIN_M, maxX: maxX + MARGIN_M, minZ: minZ - MARGIN_M, maxZ: maxZ + MARGIN_M };
}
const BOUNDS_LIST = [computeRouteBoundsM(0, ROUTE_LENGTH), computeRouteBoundsM(ROUTE_LENGTH, SPINE_LENGTH)];
const round = (v) => Math.round(v * 100) / 100;

function ringOverlapsBounds(ring) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return BOUNDS_LIST.some((b) => minX <= b.maxX && maxX >= b.minX && minZ <= b.maxZ && maxZ >= b.minZ);
}

async function extractEntry(spec, onPolygon) {
  const stats = { roadsSeen: 0, polygonsSeen: 0, polygonsKept: 0 };
  const hash = createHash("sha256");
  await new Promise((resolvePromise, reject) => {
    const proc = spawn("unzip", ["-p", resolve(PLATEAU_DIR, spec.zip ?? SUBSET_ZIP), spec.entry], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    const ROAD_OPEN = "<tran:Road";
    const ROAD_CLOSE = "</tran:Road>";
    const POS_LIST_RE = /<gml:posList>([^<]+)<\/gml:posList>/g;

    function handleRoad(blockText) {
      stats.roadsSeen += 1;
      const idMatch = blockText.match(/gml:id="([^"]+)"/);
      const roadId = idMatch ? idMatch[1] : `road-${stats.roadsSeen}`;
      const functionMatch = blockText.match(/<tran:function[^>]*>([^<]+)</);
      const usageMatch = blockText.match(/<tran:usage[^>]*>([^<]+)</);
      const sectionMatch = blockText.match(/<uro:sectionType[^>]*>([^<]+)</);
      const rings = [];
      POS_LIST_RE.lastIndex = 0;
      let match;
      while ((match = POS_LIST_RE.exec(blockText))) {
        stats.polygonsSeen += 1;
        const nums = match[1].trim().split(/\s+/).map(Number);
        const ring = [];
        for (let i = 0; i + 2 < nums.length; i += 3) {
          const p = plateauToRuntime({ latitudeDeg: nums[i], longitudeDeg: nums[i + 1], elevationM: nums[i + 2] });
          ring.push([round(p.x), round(p.z)]);
        }
        if (ring.length < 4) continue;
        if (!ringOverlapsBounds(ring)) continue;
        stats.polygonsKept += 1;
        rings.push(ring);
      }
      if (rings.length === 0) return;
      onPolygon({
        id: roadId,
        mesh: spec.mesh,
        functionCode: functionMatch ? functionMatch[1] : null,
        usageCode: usageMatch ? usageMatch[1] : null,
        sectionTypeCode: sectionMatch ? sectionMatch[1] : null,
        rings,
      });
    }

    function pump() {
      for (;;) {
        const start = buffer.indexOf(ROAD_OPEN);
        if (start === -1) { if (buffer.length > 64) buffer = buffer.slice(-64); return; }
        const end = buffer.indexOf(ROAD_CLOSE, start);
        if (end === -1) { buffer = buffer.slice(start); return; }
        const blockEnd = end + ROAD_CLOSE.length;
        handleRoad(buffer.slice(start, blockEnd));
        buffer = buffer.slice(blockEnd);
      }
    }

    proc.stdout.on("data", (chunk) => { hash.update(chunk); buffer += decoder.write(chunk); pump(); });
    proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", reject);
    proc.on("close", (code) => {
      buffer += decoder.end();
      pump();
      if (code !== 0) return reject(new Error(`unzip exited ${code} for ${spec.entry}`));
      stats.sha256 = hash.digest("hex");
      resolvePromise();
    });
  });
  return stats;
}

async function main() {
  const roads = [];
  const report = [];
  for (const spec of ENTRIES) {
    const stats = await extractEntry(spec, (road) => roads.push(road));
    report.push({ masterId: spec.masterId, mesh: spec.mesh, entry: spec.entry, sha256: stats.sha256, roadsSeen: stats.roadsSeen, polygonsSeen: stats.polygonsSeen, polygonsKept: stats.polygonsKept });
    console.log(`${spec.mesh}: ${stats.roadsSeen} roads, ${stats.polygonsSeen} polygons -> ${stats.polygonsKept} in corridor`);
  }

  const functionHistogram = {};
  for (const road of roads) functionHistogram[road.functionCode ?? "none"] = (functionHistogram[road.functionCode ?? "none"] ?? 0) + 1;

  const out = {
    schemaVersion: "0.1.0",
    id: "tamaden-corridor-tran-v1",
    frame: "tamaden-local-enu-v1",
    provenance: {
      sourceMasterIds: [...new Set(ENTRIES.map((e) => e.masterId))],
      geospatialBaseId: "tokyo-plateau-2025-v5",
      extractedBy: "content/tamaden-1969/scripts/extract-plateau-tran.mjs",
      extractedAt: new Date().toISOString(),
      entries: report,
      corridorBoundsM: BOUNDS_LIST[0],
      extensionBoundsM: BOUNDS_LIST[1],
      marginM: MARGIN_M,
      representedYear: 2025,
      note: "PLATEAU tran LOD1 road surface polygons, corridor-clipped, converted to the runtime local-ENU frame. 2025 layout - a geometric scaffold and modern control, NOT a 1969 source. tran:function/usage are 不明 (9020/9) across this corridor so road class is not available from PLATEAU metadata.",
      runtimeDistribution: false,
      runtimeDistributionNote: "Cut out of the PLATEAU original and processed; may be redistributed with the credit (terms: reference/licenses/PLATEAU_2025_V5_2026-08-12.md). The site does not load this file: only the Node build scripts read it.",
    },
    functionHistogram,
    roadCount: roads.length,
    roads,
  };
  writeFileSync(OUT_PATH, JSON.stringify(out), "utf8");
  const bytes = readFileSync(OUT_PATH).length;
  console.log(`\nwrote ${OUT_PATH}`);
  console.log(`roads: ${roads.length}, bytes: ${bytes} (${(bytes / 1048576).toFixed(2)} MB)`);
  console.log(`tran:function histogram: ${JSON.stringify(functionHistogram)}`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
