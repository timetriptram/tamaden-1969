// pull the corridor's 2025 BUILDINGS out of PLATEAU CityGML
// into the runtime frame.
//
// This is the modern edition's building master. It is NOT a 1969 source and
// must never be mixed into the historical world: the 1969 buildings come from
// the 1961-69 aerial trace (extract-buildings-1969.mjs) and this file
// is the other side of the same corridor, 56 years later.
//
// Inspected 2026-09-01 on 53393585: every bldg:Building carries
//   bldg:lod0RoofEdge      - the footprint outline PLATEAU extrudes LOD1 from,
//                            carried at elevation 0 (the same flattening the
//                            tran extraction found), so it gives the PLAN only
//   bldg:lod1Solid         - the same outline with real elevations: base and
//                            top, which is where ground level has to come from
//   bldg:measuredHeight    - metres, ground to top
//   bldg:storeysAboveGround, bldg:usage, bldg:class
// and NO bldg:yearOfConstruction. The construction year - which the
// interference work needs, because "this did not exist in 1969" is the whole
// point - is therefore not derivable from PLATEAU and has to come from a
// separate chronology master. Do not invent it here.
//
//   node content/tamaden-1969/scripts/extract-plateau-bldg.mjs [--mesh 53393585]
import { spawn, spawnSync } from "node:child_process";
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
const OUT_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json");

// 読む相手を区の原本zipにし、mesh→区の対応を手書きしないようにした。
//
// 以前は派生subsetの中から「meshごとに1区」を手書きで並べていた。それが正しい
// のは、**PLATEAUが区界をまたぐ第3次meshを区ごとに切らず、同じfileを両区の
// packageへそのまま入れているから**である。2026-09-08に実測して確かめた：
// 53393575 / 53393585 / 53393595 は渋谷区版と目黒区版のSHA-256が一致する
// （それぞれ f1270e13… / b15701ce… / f510af46…）。つまり1区ぶん読めば足りる。
//
// ただしそれは前提であって保証ではない。前提のまま手書きの表に埋めておくと、
// PLATEAUが将来ward-clipへ変えたときに片側が黙って落ちる。そこで
//   1. 区の原本zipに実在する `udx/bldg/<mesh>_bldg_*.gml` を列挙し、
//   2. 回廊のmesh集合と突き合わせ、
//   3. 同じmeshを複数の区がpublishしていたらSHA-256の一致を**検査**して、
//      一致するときだけ1区ぶんを読む
// ようにした。一致しなければ落ちる。前提を表ではなく検査で持つ。
const WARD_PACKAGES = [
  { masterId: "REF-GEO-PLATEAU-13113-2025", districtCode: "13113", zip: "13113_shibuya-ku_pref_2025_citygml_1_op.zip" },
  { masterId: "REF-GEO-PLATEAU-13110-2025", districtCode: "13110", zip: "13110_meguro-ku_pref_2025_citygml_1_op.zip" },
  // 大橋—三軒茶屋。53393574・84は目黒区と同じfileで、SHA-256で検査する。
  { masterId: "REF-GEO-PLATEAU-13112-2025", districtCode: "13112", zip: "13112_setagaya-ku_pref_2025_citygml_1_op.zip" },
];

const SELECTED_MESHES = new Set(
  JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/geospatial/tokyo-plateau-2025-v5.json"), "utf8"))
    .corridor.selectedThirdMeshes,
);

/** zipの中央ディレクトリから `udx/bldg/<mesh>_bldg_*.gml` を列挙する。 */
function bldgMembers(zipPath) {
  const listed = spawnSync("unzip", ["-Z1", zipPath], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (listed.status !== 0) throw new Error(`unzip -Z1 failed for ${zipPath}: ${listed.stderr}`);
  return listed.stdout.split("\n")
    .map((line) => line.trim())
    .filter((line) => /^udx\/bldg\/\d{8}_bldg_\d+_op\.gml$/.test(line))
    .map((line) => ({ member: line, mesh: line.slice("udx/bldg/".length, "udx/bldg/".length + 8) }));
}

/** そのzip memberのSHA-256。中身を読まずに前提だけ検査するために使う。 */
function memberSha256(zipPath, member) {
  const piped = spawnSync("unzip", ["-p", zipPath, member], { maxBuffer: 1 << 30 });
  if (piped.status !== 0) throw new Error(`unzip -p failed for ${member} in ${zipPath}`);
  return createHash("sha256").update(piped.stdout).digest("hex");
}

const candidates = WARD_PACKAGES.flatMap((pkg) => {
  const zipPath = resolve(RAW_DIR, pkg.zip);
  return bldgMembers(zipPath)
    .filter(({ mesh }) => SELECTED_MESHES.has(mesh))
    .map(({ member, mesh }) => ({ masterId: pkg.masterId, districtCode: pkg.districtCode, mesh, zipPath, entry: member }));
});

const byMesh = new Map();
for (const candidate of candidates) {
  if (!byMesh.has(candidate.mesh)) byMesh.set(candidate.mesh, []);
  byMesh.get(candidate.mesh).push(candidate);
}

const sharedMeshChecks = [];
const ENTRIES = [...byMesh.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([mesh, publishers]) => {
  const ordered = [...publishers].sort((a, b) => a.districtCode.localeCompare(b.districtCode));
  if (ordered.length > 1) {
    const hashes = ordered.map((candidate) => memberSha256(candidate.zipPath, candidate.entry));
    const distinct = new Set(hashes);
    if (distinct.size !== 1) {
      throw new Error(
        `mesh ${mesh} differs between wards (${ordered.map((c, i) => `${c.districtCode}=${hashes[i].slice(0, 12)}`).join(", ")}). `
        + "PLATEAU used to ship the identical file to every ward that touches a mesh; if that has changed, every ward's share must be read and merged.",
      );
    }
    sharedMeshChecks.push({ mesh, districtCodes: ordered.map((c) => c.districtCode), sha256: hashes[0], identical: true });
  }
  return { ...ordered[0], publishedByDistrictCodes: ordered.map((c) => c.districtCode) };
});

if (ENTRIES.length === 0) throw new Error("no bldg members matched the corridor meshes - are the ward CityGML zips present?");

// Same corridor window as the DEM extraction so both cover the same ground.
// 2026-09-08に150→320へ広げた（理由は extract-plateau-dem.mjs のMARGIN_M）。
// `tran` はまだ150のまま——街路レイヤはタイル化していないので、広げると初回
// 転送が予算を割る（contentStreamed）。地形と建物だけ先に広げる。
const MARGIN_M = 320;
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

const meshFilter = (() => {
  const index = process.argv.indexOf("--mesh");
  return index === -1 ? null : process.argv[index + 1];
})();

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

const text = (block, tag) => {
  const match = block.match(new RegExp(`<${tag}[^>]*>([^<]+)<`));
  return match ? match[1] : null;
};

async function extractEntry(spec, onBuilding) {
  const stats = { buildingsSeen: 0, buildingsKept: 0, missingRoofEdge: 0, missingHeight: 0, missingSolid: 0 };
  const hash = createHash("sha256");
  await new Promise((resolvePromise, reject) => {
    const proc = spawn("unzip", ["-p", spec.zipPath, spec.entry], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    const OPEN = "<bldg:Building ";
    const CLOSE = "</bldg:Building>";

    function handleBuilding(block) {
      stats.buildingsSeen += 1;
      // Only the lod0RoofEdge posLists, never the LOD2 wall surfaces: this is
      // the outline PLATEAU itself extrudes LOD1 from, so taking it keeps the
      // footprint consistent with the height attribute below.
      const edgeStart = block.indexOf("<bldg:lod0RoofEdge>");
      if (edgeStart === -1) { stats.missingRoofEdge += 1; return; }
      const edgeEnd = block.indexOf("</bldg:lod0RoofEdge>", edgeStart);
      const edgeBlock = block.slice(edgeStart, edgeEnd === -1 ? undefined : edgeEnd);

      const rings = [];
      const POS_LIST_RE = /<gml:posList>([^<]+)<\/gml:posList>/g;
      let match;
      while ((match = POS_LIST_RE.exec(edgeBlock))) {
        const nums = match[1].trim().split(/\s+/).map(Number);
        const ring = [];
        for (let i = 0; i + 2 < nums.length; i += 3) {
          const p = plateauToRuntime({ latitudeDeg: nums[i], longitudeDeg: nums[i + 1], elevationM: nums[i + 2] });
          ring.push([round(p.x), round(p.z)]);
        }
        if (ring.length >= 4) rings.push(ring);
      }
      if (rings.length === 0 || !ringOverlapsBounds(rings[0])) return;

      // -9999 is PLATEAU's "unknown" for measuredHeight, the same sentinel
      // convention as storeysAboveGround's 9999 below.
      const measuredHeightRaw = Number(text(block, "bldg:measuredHeight"));
      const measuredHeight = Number.isFinite(measuredHeightRaw) && measuredHeightRaw > 0 ? measuredHeightRaw : NaN;
      if (!Number.isFinite(measuredHeight)) stats.missingHeight += 1;

      // lod0RoofEdge is flattened to elevation 0 in this dataset, so it cannot
      // say where the building stands vertically. lod1Solid carries the real
      // base and top, and is the outline PLATEAU extruded, so its minimum is
      // this building's ground level on PLATEAU's own datum - the same datum
      // the route's DEM-integrated profile uses.
      let groundElevationM = null;
      let topElevationM = null;
      const solidStart = block.indexOf("<bldg:lod1Solid>");
      if (solidStart !== -1) {
        const solidEnd = block.indexOf("</bldg:lod1Solid>", solidStart);
        const solidBlock = block.slice(solidStart, solidEnd === -1 ? undefined : solidEnd);
        const SOLID_POS_RE = /<gml:posList>([^<]+)<\/gml:posList>/g;
        let sm;
        while ((sm = SOLID_POS_RE.exec(solidBlock))) {
          const nums = sm[1].trim().split(/\s+/);
          for (let i = 2; i < nums.length; i += 3) {
            const elevation = Number(nums[i]);
            if (!Number.isFinite(elevation)) continue;
            if (groundElevationM === null || elevation < groundElevationM) groundElevationM = elevation;
            if (topElevationM === null || elevation > topElevationM) topElevationM = elevation;
          }
        }
      }
      if (groundElevationM === null) stats.missingSolid += 1;

      // 9999 is PLATEAU's "unknown" for storeys, not a 9,999-storey building.
      const storeysRaw = Number(text(block, "bldg:storeysAboveGround"));
      const storeysAboveGround = Number.isFinite(storeysRaw) && storeysRaw > 0 && storeysRaw < 200 ? storeysRaw : null;

      stats.buildingsKept += 1;
      onBuilding({
        id: block.match(/gml:id="([^"]+)"/)?.[1] ?? `bldg-${stats.buildingsSeen}`,
        mesh: spec.mesh,
        districtCode: spec.districtCode,
        // Ring 0 is the outer boundary; PLATEAU courtyards arrive as further
        // rings and are kept so a footprint test does not fill a hole in.
        rings,
        heightM: Number.isFinite(measuredHeight) ? round(measuredHeight) : null,
        groundElevationM: groundElevationM === null ? null : round(groundElevationM),
        topElevationM: topElevationM === null ? null : round(topElevationM),
        /** lod1Solid's own extent. Diverging from measuredHeight is a source
         *  disagreement worth seeing, so both are kept rather than reconciled. */
        solidHeightM: groundElevationM === null ? null : round(topElevationM - groundElevationM),
        storeysAboveGround,
        usageCode: text(block, "bldg:usage"),
        classCode: text(block, "bldg:class"),
      });
    }

    function pump() {
      for (;;) {
        const start = buffer.indexOf(OPEN);
        if (start === -1) { if (buffer.length > 64) buffer = buffer.slice(-64); return; }
        const end = buffer.indexOf(CLOSE, start);
        if (end === -1) { if (start > 0) buffer = buffer.slice(start); return; }
        const blockEnd = end + CLOSE.length;
        handleBuilding(buffer.slice(start, blockEnd));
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
  const buildings = [];
  const report = [];
  for (const spec of ENTRIES) {
    if (meshFilter && spec.mesh !== meshFilter) continue;
    const started = Date.now();
    const stats = await extractEntry(spec, (b) => buildings.push(b));
    report.push({ masterId: spec.masterId, districtCode: spec.districtCode, publishedByDistrictCodes: spec.publishedByDistrictCodes, mesh: spec.mesh, entry: spec.entry, sha256: stats.sha256, buildingsSeen: stats.buildingsSeen, buildingsKept: stats.buildingsKept, missingRoofEdge: stats.missingRoofEdge, missingHeight: stats.missingHeight, missingSolid: stats.missingSolid });
    console.log(`${spec.mesh} (read from ${spec.districtCode}; published by ${spec.publishedByDistrictCodes.join("+")}): ${stats.buildingsSeen} buildings -> ${stats.buildingsKept} in corridor (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  }
  console.log(`\nshared-mesh identity checks: ${sharedMeshChecks.length} mesh, all identical across wards`);

  const out = {
    schemaVersion: "0.1.0",
    id: "tamaden-corridor-bldg-2025-v1",
    frame: "tamaden-local-enu-v1",
    provenance: {
      sourceMasterIds: [...new Set(ENTRIES.map((e) => e.masterId))],
      geospatialBaseId: "tokyo-plateau-2025-v5",
      extractedBy: "content/tamaden-1969/scripts/extract-plateau-bldg.mjs",
      extractedAt: new Date().toISOString(),
      entries: report,
      containers: WARD_PACKAGES.map((pkg) => ({ masterId: pkg.masterId, districtCode: pkg.districtCode, file: pkg.zip })),
      sharedMeshChecks,
      meshWardNote: "PLATEAUは区界をまたぐ第3次meshを区ごとに切らず、同じfileを両区のpackageへそのまま入れる（2026-09-08にSHA-256で確認）。したがって1区ぶん読めば足りるが、それは前提なので毎回検査する。区ごとに切られるようになったら、この抽出は落ちる。",
      corridorBoundsM: BOUNDS,
      extensionBoundsM: BOUNDS_LIST[1],
      marginM: MARGIN_M,
      representedYear: 2025,
      note: "PLATEAU bldg lod0RoofEdge plan outlines (flattened to elevation 0 at source) with ground/top elevations taken from lod1Solid, plus measuredHeight, corridor-clipped, in the runtime local-ENU frame. The MODERN edition's building master. Not a 1969 source; the 1969 corridor's buildings are the aerial trace in tamaden-corridor-buildings-v1.json. bldg:yearOfConstruction is absent from this dataset, so construction dates must come from a separate chronology master.",
      runtimeDistribution: false,
      runtimeDistributionNote: "Working artefact. The shippable modern package is built from this by a later step; what may ship is in reference/licenses/PLATEAU_2025_V5_2026-08-12.md.",
    },
    buildingCount: buildings.length,
    buildings,
  };
  writeFileSync(OUT_PATH, JSON.stringify(out), "utf8");
  const bytes = readFileSync(OUT_PATH).length;
  console.log(`\nwrote ${OUT_PATH}`);
  console.log(`buildings: ${buildings.length}, bytes: ${bytes} (${(bytes / 1048576).toFixed(2)} MB)`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
