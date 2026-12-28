// pull the corridor's ELEVATED STRUCTURES (PLATEAU brid) into the
// runtime frame.
//
// This is where 首都高速3号渋谷線 lives. It matters more than its size suggests:
// the expressway was opened in 1971, two years AFTER the tram was abolished,
// and its piers stand on the central reservation of 玉川通り - which in 1969
// was the tram's own track bed. It is the single largest source of "the modern
// city is standing in the 1969 alignment", so the interference sweep needs its
// real geometry, not a box.
//
// Two things this extraction does NOT resolve, deliberately:
//
//   1. IDENTITY. brid:function is 99 ("その他") on every feature in this
//      corridor and there is no gml:name, so PLATEAU says "a bridge is here"
//      and nothing more. Which structure it is has to come from OSM, exactly
//      as the source-by-axis rule already assigns road identification to OSM while
//      keeping PLATEAU as the authority for the shape.
//   2. DATE. There is no year of construction here either. See the note in
//      extract-plateau-bldg.mjs.
//
// The source is the FULL ward package, not the corridor subset: the subset
// (shibuya-ohashi-plateau-source-subset-v3.zip) carries bldg/dem/tran only.
// Meguro's 2025 package has NO brid directory at all, which is why 大橋JCT
// (2010) cannot be extracted here and needs its own decision.
//
//   node content/tamaden-1969/scripts/extract-plateau-brid.mjs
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
const RAW_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
const ZIP_PATH = resolve(RAW_DIR, "13113_shibuya-ku_pref_2025_citygml_1_op.zip");
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json");

const ENTRIES = [
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393585", entry: "udx/brid/53393585_brid_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393586", entry: "udx/brid/53393586_brid_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393595", entry: "udx/brid/53393595_brid_6697_op.gml" },
  { masterId: "REF-GEO-PLATEAU-13113-2025", mesh: "53393596", entry: "udx/brid/53393596_brid_6697_op.gml" },
  // 世田谷区のbridは延伸区間では53393573だけ（三軒茶屋の首都高）。
  // 53393574・84（池尻—三宿）は世田谷区にも目黒区にもbridが無い。そこの首都高は
  // build-runtime-modern.mjs がOSMの層から外挿する。
  { masterId: "REF-GEO-PLATEAU-13112-2025", mesh: "53393573", entry: "udx/brid/53393573_brid_6697_op.gml", zip: "13112_setagaya-ku_pref_2025_citygml_1_op.zip" },
];
const zipOf = (spec) => (spec.zip ? resolve(RAW_DIR, spec.zip) : ZIP_PATH);

const MARGIN_M = 150;
// Two boxes: the 渋谷—大橋 one as it always was, and one round the extension
//. One box over the whole line would be mostly off-corridor - the line
// runs diagonally to 三軒茶屋.
function computeRouteBoundsM(fromM = 0, toM = ROUTE_LENGTH) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let d = fromM; d <= toM; d += 1) {
    const x = routeX(d), z = routeZ(d);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX: minX - MARGIN_M, maxX: maxX + MARGIN_M, minZ: minZ - MARGIN_M, maxZ: maxZ + MARGIN_M };
}
const BOUNDS_LIST = [computeRouteBoundsM(), computeRouteBoundsM(ROUTE_LENGTH, SPINE_LENGTH)];
const BOUNDS = BOUNDS_LIST[0];
const round = (v) => Math.round(v * 100) / 100;

// The surface roles CityGML gives a bridge. Kept because they are exactly the
// distinction the interference policy needs: a deck 12 m up is `keep` (the
// tram runs under it) while a pier standing in the track is not.
const SURFACE_ROLES = [
  "brid:WallSurface", "brid:RoofSurface", "brid:GroundSurface",
  "brid:OuterFloorSurface", "brid:OuterCeilingSurface", "brid:ClosureSurface",
  "brid:BridgeConstructionElement",
];

async function extractEntry(spec, onBridge) {
  const stats = { bridgesSeen: 0, bridgesKept: 0, polygons: 0 };
  const hash = createHash("sha256");
  await new Promise((resolvePromise, reject) => {
    const proc = spawn("unzip", ["-p", zipOf(spec), spec.entry], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    const OPEN = "<brid:Bridge ";
    const CLOSE = "</brid:Bridge>";

    function handleBridge(block) {
      stats.bridgesSeen += 1;
      const surfaces = [];
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      let minY = Infinity, maxY = -Infinity;

      for (const role of SURFACE_ROLES) {
        const OPEN_RE = new RegExp(`<${role}[ >]`, "g");
        const closeTag = `</${role}>`;
        let m;
        while ((m = OPEN_RE.exec(block))) {
          const end = block.indexOf(closeTag, m.index);
          if (end === -1) continue;
          const sub = block.slice(m.index, end);
          const polygons = [];
          // 多角形のidと環のidを持って出る。実写テクスチャは `app:target` が
          // 多角形idを、`app:textureCoordinates` が環idを指すので、これが無いと
          // 後から貼れない（2026-09-10、貼るために足した）。
          const POLYGON_RE = /<gml:Polygon gml:id="([^"]+)"/g;
          let pm;
          while ((pm = POLYGON_RE.exec(sub))) {
            const polyEnd = sub.indexOf("</gml:Polygon>", pm.index);
            const polyBlock = sub.slice(pm.index, polyEnd === -1 ? undefined : polyEnd);
            const ringId = polyBlock.match(/<gml:LinearRing gml:id="([^"]+)"/)?.[1] ?? null;
            const list = polyBlock.match(/<gml:posList[^>]*>([^<]+)<\/gml:posList>/)?.[1];
            if (!list) continue;
            const nums = list.trim().split(/\s+/).map(Number);
            const poly = [];
            for (let i = 0; i + 2 < nums.length; i += 3) {
              const q = plateauToRuntime({ latitudeDeg: nums[i], longitudeDeg: nums[i + 1], elevationM: nums[i + 2] });
              poly.push([round(q.x), round(q.y), round(q.z)]);
              if (q.x < minX) minX = q.x;
              if (q.x > maxX) maxX = q.x;
              if (q.z < minZ) minZ = q.z;
              if (q.z > maxZ) maxZ = q.z;
              if (q.y < minY) minY = q.y;
              if (q.y > maxY) maxY = q.y;
            }
            if (poly.length >= 4) {
              polygons.push({ id: pm[1], ringId, points: poly });
              stats.polygons += 1;
            }
          }
          if (polygons.length) surfaces.push({ role: role.replace("brid:", ""), polygons });
        }
      }
      if (!surfaces.length) return;
      if (!BOUNDS_LIST.some((b) => minX <= b.maxX && maxX >= b.minX && minZ <= b.maxZ && maxZ >= b.minZ)) return;

      stats.bridgesKept += 1;
      onBridge({
        id: block.match(/gml:id="([^"]+)"/)?.[1] ?? `brid-${stats.bridgesSeen}`,
        mesh: spec.mesh,
        functionCode: block.match(/<brid:function[^>]*>([^<]+)</)?.[1] ?? null,
        boundsM: { minX: round(minX), maxX: round(maxX), minZ: round(minZ), maxZ: round(maxZ), minY: round(minY), maxY: round(maxY) },
        surfaces,
      });
    }

    function pump() {
      for (;;) {
        const start = buffer.indexOf(OPEN);
        if (start === -1) { if (buffer.length > 64) buffer = buffer.slice(-64); return; }
        const end = buffer.indexOf(CLOSE, start);
        if (end === -1) { if (start > 0) buffer = buffer.slice(start); return; }
        const blockEnd = end + CLOSE.length;
        handleBridge(buffer.slice(start, blockEnd));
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

/**
 * 実写テクスチャを1回の走査で拾う。
 *
 * `app:ParameterizedTexture` の中で `app:target` が多角形idを、
 * `app:textureCoordinates ring="#…"` が環idごとのUVを持つ。建物のLOD2抽出
 * （`extract-plateau-lod2-landmark.mjs`）と同じ形である。
 */
async function readTextures(member, wantedPolygons, zipPath = ZIP_PATH) {
  const byPolygon = new Map();
  const images = new Set();
  let buffer = "";
  await new Promise((res, rej) => {
    const proc = spawn("unzip", ["-p", zipPath, member], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    const consume = (chunk) => {
      buffer += chunk;
      for (;;) {
        const start = buffer.indexOf("<app:ParameterizedTexture");
        if (start === -1) { buffer = buffer.slice(-2000); return; }
        const end = buffer.indexOf("</app:ParameterizedTexture>", start);
        if (end === -1) { buffer = buffer.slice(start); return; }
        const block = buffer.slice(start, end);
        buffer = buffer.slice(end + "</app:ParameterizedTexture>".length);
        const image = block.match(/<app:imageURI>([^<]+)</)?.[1];
        if (!image) continue;
        for (const target of block.split("<app:target ").slice(1)) {
          const polygonId = target.match(/uri="#([^"]+)"/)?.[1];
          if (!polygonId || !wantedPolygons.has(polygonId)) continue;
          const rings = {};
          for (const t of target.matchAll(/<app:textureCoordinates ring="#([^"]+)">([^<]+)</g)) {
            rings[t[1]] = t[2].trim().split(/\s+/).map(Number);
          }
          byPolygon.set(polygonId, { image, rings });
          images.add(image);
        }
      }
    };
    proc.stdout.on("data", (chunk) => consume(decoder.write(chunk)));
    proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", rej);
    proc.on("close", (code) => {
      consume(decoder.end());
      if (code === 0) res();
      else rej(new Error(`unzip ${code} for ${member}`));
    });
  });
  return { byPolygon, images: [...images].sort() };
}

async function main() {
  const bridges = [];
  const report = [];
  for (const spec of ENTRIES) {
    const meshBridges = [];
    const stats = await extractEntry(spec, (b) => { meshBridges.push(b); bridges.push(b); });
    // 対象の多角形だけを集めてから、appearance を1回流す。
    const wantedPolygons = new Set();
    for (const bridge of meshBridges) for (const surface of bridge.surfaces) for (const polygon of surface.polygons) wantedPolygons.add(polygon.id);
    const { byPolygon, images } = await readTextures(spec.entry, wantedPolygons, zipOf(spec));
    let textured = 0;
    for (const bridge of meshBridges) {
      for (const surface of bridge.surfaces) {
        for (const polygon of surface.polygons) {
          const found = byPolygon.get(polygon.id);
          if (!found) continue;
          const uv = polygon.ringId ? found.rings[polygon.ringId] : null;
          if (!uv) continue;
          polygon.texture = found.image;
          // GMLの環は最後が最初と同じ。頂点と同じ数に切り詰める。
          polygon.uv = uv.slice(0, polygon.points.length * 2);
          textured += 1;
        }
      }
    }
    stats.textures = images.length;
    stats.texturedPolygons = textured;
    console.log(`  textures: ${images.length} images, ${textured} polygons`);
    report.push({ masterId: spec.masterId, mesh: spec.mesh, zip: spec.zip ?? "13113_shibuya-ku_pref_2025_citygml_1_op.zip", entry: spec.entry, sha256: stats.sha256, bridgesSeen: stats.bridgesSeen, bridgesKept: stats.bridgesKept, polygons: stats.polygons, textures: stats.textures, texturedPolygons: stats.texturedPolygons });
    console.log(`${spec.mesh}: ${stats.bridgesSeen} bridges -> ${stats.bridgesKept} in corridor, ${stats.polygons} polygons`);
  }

  const out = {
    schemaVersion: "0.1.0",
    id: "tamaden-corridor-brid-2025-v1",
    frame: "tamaden-local-enu-v1",
    provenance: {
      sourceMasterIds: [...new Set(ENTRIES.map((e) => e.masterId))],
      geospatialBaseId: "tokyo-plateau-2025-v5",
      extractedBy: "content/tamaden-1969/scripts/extract-plateau-brid.mjs",
      extractedAt: new Date().toISOString(),
      entries: report,
      corridorBoundsM: BOUNDS,
      extensionBoundsM: BOUNDS_LIST[1],
      marginM: MARGIN_M,
      representedYear: 2025,
      note: "PLATEAU brid LOD2 surfaces with their photo textures (image URI and per-ring UV), corridor-clipped, in the runtime local-ENU frame. Shape only: brid:function is 99 (その他) throughout and there is no gml:name, so identification must come from OSM. Meguro's 2025 package has no brid directory, so 大橋JCT is absent from this extraction.",
      runtimeDistribution: false,
    },
    bridgeCount: bridges.length,
    bridges,
  };
  writeFileSync(OUT_PATH, JSON.stringify(out), "utf8");
  const bytes = readFileSync(OUT_PATH).length;
  console.log(`\nwrote ${OUT_PATH}`);
  console.log(`bridges: ${bridges.length}, bytes: ${bytes} (${(bytes / 1048576).toFixed(2)} MB)`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
