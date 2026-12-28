// the corridor's elevated structures, with the 1969 clearance envelope
// already applied to each surface.
//
// The dominant one is 首都高速3号渋谷線. It opened in 1971, two years after the
// tram was abolished, and the interference sweep measured what that means:
//
//   route 666–852 m   橋脚 が建築限界を 全幅6.28m・全高0–5.8m で塞ぐ
//   桁                電車の上を通り、干渉しない
//
// Those two want opposite treatment. The piers have to go translucent, because
// the tram cannot pass through them and pretending otherwise is the "家が道路に
// 埋まっている" failure again. The deck must stay SOLID: the tram running under
// the expressway is the single strongest image the modern edition has, and
// fading it out would throw that away to solve a problem the deck does not have.
//
// So the split is not by feature and not by year - it is by whether a surface
// enters the 1969 clearance envelope. That is a measurement, made here, once,
// against REF-INT-CLEARANCE-ENVELOPE-1969, and shipped as a per-surface flag so
// the renderer does not re-derive it.
//
// Meguro is absent from THIS package: PLATEAU 13110 has no `brid` layer at
// all. The viaduct west of route 939 m is built elsewhere (build-runtime-
// modern.mjs, from OSM centrelines with the Tokyo point cloud and the road
// ledger), and the package says where its own coverage ends.
//
//   node content/tamaden-1969/scripts/build-runtime-modern-elevated.mjs [--write]
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

// the whole traced line (渋谷—三軒茶屋).
import { routeX, routeZ, elevationFor, SPINE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";
import { reportPackageBytes } from "./lib/corridor-package.mjs";
import { readLidarDeck, liftBridRoadSurface } from "./lib/lidar-deck.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const OUT_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern");
const ZIP_PATH = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025/13113_shibuya-ku_pref_2025_citygml_1_op.zip");
// a bridge's textures are in the zip its mesh was read from (the brid
// extraction records it per mesh).
const WRITE = process.argv.includes("--write");
const readJson = (rel) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, rel), "utf8"));

// 床面は点群の路面へ動かしてから使う（scripts/lib/lidar-deck.mjs。PLATEAU の床面は「天端 − 2.00 m」で
// 作ってあり、測った値ではない）。build-runtime-modern.mjs・sweep-modern-interference.mjs も同じ写しを使う。
const bridges = liftBridRoadSurface(readJson("reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json"), readLidarDeck(resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json")));
for (const entry of bridges.roadSurfaceLift) console.log(`brid road surface lifted: ${entry.id} ${JSON.stringify(entry.liftM)} (${entry.measuredVertices}/${entry.floorVertices} measured, ${entry.wallVerticesRaised} wall vertices raised)`);
const envelopeDoc = readJson("reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json");
const HALF_WIDTH_M = envelopeDoc.envelope.halfWidthM;
const ENVELOPE_HEIGHT_M = envelopeDoc.envelope.heightM;

/**
 * 軌道からこの距離までを出す。
 *
 * 90 mだった。首都高3号線は route 181–542 m で軌道から113–167 m離れるので、
 * **そこだけ高架が消えていた**（「高速が途中で途切れている」の実体）。高架は
 * 高いところにあり、離れていてもよく見える。現代版の街（回廊±250 m）と同じ
 * 幅にそろえた。
 */
const KEEP_WITHIN_M = 250;

const samples = [];
for (let d = 0; d <= ROUTE_LENGTH; d += 2) samples.push({ d, x: routeX(d), z: routeZ(d) });
function nearestRoute(x, z, among = samples) {
  let best = { offsetM: Infinity, distanceM: 0 };
  for (const sample of among) {
    const offsetM = Math.hypot(x - sample.x, z - sample.z);
    if (offsetM < best.offsetM) best = { offsetM, distanceM: sample.d };
  }
  return best;
}

/** 1969年の建築限界の中か。 */
const inEnvelope = (route, y) => {
  if (route.offsetM > HALF_WIDTH_M) return false;
  const aboveRail = y - elevationFor(route.distanceM);
  return aboveRail >= 0 && aboveRail <= ENVELOPE_HEIGHT_M;
};
/** 面の中を見る点の間隔（m）。 */
const FACE_STEP_M = 0.5;
/**
 * 面の途中を、柱の面（幅 COLUMN_FACE_MAX_M まで）だけで見る構造物。しぶにしデッキへ渡る歩行者デッキ（route 20〜62 m）の壁は、
 * 2本の線路のあいだに約 40 m 立ち、建築限界に入る。半透明にすると渋谷の駅前の画が大きく変わるので、
 * 作者が見て決めるまで今の見え方で置く。
 */
const SMALL_FACES_ONLY = new Set(["brid_bd5e7fe1-da73-494d-83a9-2dfdb790bb3d"]);
const COLUMN_FACE_MAX_M = 4;
/**
 * 三角形のどこかが建築限界に入るか。角だけでは決まらない：柱の面や坂の側壁は、角が地面の下と限界の上、
 * あるいは限界の手前と先にあって、面の途中だけが中を通ることがある（渋谷入口の坂、route 655〜715 m）。
 */
function triangleEntersEnvelope(a, b, c) {
  const edge = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  const longest = Math.max(edge(a, b), edge(b, c), edge(c, a));
  const along = samples.filter((sample) => Math.hypot(sample.x - a[0], sample.z - a[2]) <= longest + HALF_WIDTH_M + 2);
  if (!along.length) return false;
  const steps = Math.max(1, Math.ceil(longest / FACE_STEP_M));
  for (let i = 0; i <= steps; i += 1) {
    for (let j = 0; j <= steps - i; j += 1) {
      const [x, y, z] = a.map((value, axis) => value + ((b[axis] - value) * i + (c[axis] - value) * j) / steps);
      if (inEnvelope(nearestRoute(x, z, along), y)) return true;
    }
  }
  return false;
}

const structures = [];
let polygonsSeen = 0;
let polygonsKept = 0;
let phasePolygons = 0;
let texturedPolygons = 0;
const usedImages = new Set();

for (const bridge of bridges.bridges) {
  const kept = [];
  const far = [];
  let anyWithinBand = false;
  let minRoute = Infinity;
  let maxRoute = -Infinity;
  for (const surface of bridge.surfaces) {
    for (const polygon of surface.polygons) {
      polygonsSeen += 1;
      let nearest = Infinity;
      let entersEnvelope = false;
      let fromM = Infinity;
      let toM = -Infinity;
      for (const [x, y, z] of polygon.points) {
        const route = nearestRoute(x, z);
        if (route.offsetM < nearest) nearest = route.offsetM;
        if (route.offsetM <= KEEP_WITHIN_M) {
          fromM = Math.min(fromM, route.distanceM);
          toM = Math.max(toM, route.distanceM);
        }
        if (inEnvelope(route, y)) entersEnvelope = true;
      }
      // 角が入らない面は、面の途中も見る。
      const points = polygon.points;
      const widthM = Math.hypot(...[0, 2].map((axis) => Math.max(...points.map((point) => point[axis])) - Math.min(...points.map((point) => point[axis]))));
      if (!entersEnvelope && (widthM <= COLUMN_FACE_MAX_M || !SMALL_FACES_ONLY.has(bridge.id))) {
        for (let i = 1; i + 1 < points.length && !entersEnvelope; i += 1) entersEnvelope = triangleEntersEnvelope(points[0], points[i], points[i + 1]);
      }
      const entry = { role: surface.role, polygon, entersEnvelope, fromM, toM };
      // **構造物ごとに採るか捨てるかを決める。** 多角形ごとに切ると、長い高架が
      // 帯の境目で真っ直ぐ切り落とされ、桁が空中で終わって見える（実指摘）。
      // 1本でも帯の中に入っていれば、その構造物は丸ごと出す。
      if (nearest > KEEP_WITHIN_M) { far.push(entry); continue; }
      anyWithinBand = true;
      kept.push(entry);
    }
  }
  if (!anyWithinBand) continue;
  // 帯からはみ出した分も同じ構造物なので足す。切り口を作らないためである。
  for (const entry of far) kept.push(entry);

  // ---- 面を材質のまとまりへ分ける ----
  //
  // まとまりの鍵は「実写テクスチャ ＋ 建築限界へ入るか」。テクスチャの無い面は
  // 面種でまとめ、実測した色（`REF-WRD-MODERN-SURFACE-TONE`）で描く。
  const groups = new Map();
  const vertices = [];
  for (const entry of kept) {
    polygonsKept += 1;
    if (entry.entersEnvelope) phasePolygons += 1;
    if (entry.fromM < minRoute) minRoute = entry.fromM;
    if (entry.toM > maxRoute) maxRoute = entry.toM;
    const points = entry.polygon.points;
    if (points.length < 3) continue;
    // 実写テクスチャは、UVが頂点数と合っているものだけ使う。合わないものは
    // 面種の色で描く——UVを詰めたり伸ばしたりすると、貼り位置が嘘になる。
    const uv = entry.polygon.texture && entry.polygon.uv && entry.polygon.uv.length >= points.length * 2
      ? entry.polygon.uv : null;
    const texture = uv ? entry.polygon.texture : null;
    if (texture) { texturedPolygons += 1; usedImages.add(texture); }
    const key = `${texture ?? `role:${entry.role}`}|${entry.entersEnvelope ? 1 : 0}`;
    let group = groups.get(key);
    if (!group) {
      group = { texture: texture ? texture.split("/").pop() : null, role: entry.role, phase: entry.entersEnvelope ? 1 : 0, positions: [], uvs: [] };
      groups.set(key, group);
    }
    // 扇分割。PLATEAUのbrid面は四角形か三角形で、凹多角形は出てこない。
    for (let i = 1; i + 1 < points.length; i += 1) {
      for (const index of [0, i, i + 1]) {
        group.positions.push(points[index]);
        group.uvs.push(uv ? [uv[index * 2], uv[index * 2 + 1]] : [0, 0]);
        vertices.push(points[index]);
      }
    }
  }
  if (!vertices.length) continue;
  if (!Number.isFinite(minRoute)) { minRoute = 0; maxRoute = 0; }

  // 重心。位置はここからの相対でcm整数にする。
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const [x, y, z] of vertices) { cx += x; cy += y; cz += z; }
  cx /= vertices.length;
  cy /= vertices.length;
  cz /= vertices.length;

  structures.push({
    id: bridge.id,
    mesh: bridge.mesh,
    routeRangeM: [Math.round(minRoute * 10) / 10, Math.round(maxRoute * 10) / 10],
    centroid: [Math.round(cx * 100), Math.round(cy * 100), Math.round(cz * 100)],
    groups: [...groups.values()].map((group) => ({
      texture: group.texture,
      role: group.role,
      phase: group.phase,
      triangleCount: group.positions.length / 3,
      positions: group.positions.flatMap(([x, y, z]) => [
        Math.round((x - cx) * 100), Math.round((y - cy) * 100), Math.round((z - cz) * 100),
      ]),
      uvs: group.uvs.flatMap(([u, v]) => [Math.round(u * 4096), Math.round(v * 4096)]),
    })),
  });
}

// Identification comes from the interference register, which took it from OSM
// (PLATEAU's brid features are function=99 with no name). Names are copied, not
// re-derived, so the two cannot disagree.
const register = readJson("reference/geospatial-derived/tamaden-modern-interference-v1.json");
const namesByRef = new Map(register.entries
  .filter((entry) => entry.sourceLayer === "brid" && entry.identifiedAs)
  .map((entry) => [entry.modernRef.replace("plateau:brid/", ""), entry.identifiedAs]));
for (const structure of structures) {
  const identified = namesByRef.get(structure.id);
  if (identified) structure.identifiedAs = { name: identified.name, ref: identified.ref, via: identified.via };
}
structures.sort((a, b) => a.routeRangeM[0] - b.routeRangeM[0] || a.id.localeCompare(b.id));

// ---- 実写テクスチャを原本から出す ----
const textureFiles = new Map();
if (usedImages.size) {
  const byMesh = new Map();
  for (const structure of structures) {
    for (const group of structure.groups) {
      if (!group.texture) continue;
      if (!byMesh.has(structure.mesh)) byMesh.set(structure.mesh, new Set());
      byMesh.get(structure.mesh).add(group.texture);
    }
  }
  for (const [mesh, names] of byMesh) {
    const dir = mkdtempSync(join(tmpdir(), "brid-texture-"));
    const members = [...names].map((name) => `udx/brid/${mesh}_brid_6697_appearance/${name}`);
    const zipName = bridges.provenance.entries?.find((entry) => entry.mesh === mesh)?.zip;
    const zipPath = zipName ? resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025", zipName) : ZIP_PATH;
    const proc = spawnSync("unzip", ["-o", "-j", "-q", zipPath, ...members, "-d", dir], { encoding: "utf8" });
    if (proc.status !== 0) throw new Error(`unzip が失敗した（mesh ${mesh}）\n${proc.stderr}`);
    for (const name of names) {
      const buffer = readFileSync(join(dir, name));
      textureFiles.set(name, { bytes: buffer.length, sha256: createHash("sha256").update(buffer).digest("hex"), buffer });
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- 出荷 ----
const OUT_ELEVATED = join(OUT_DIR, "elevated");
if (WRITE) {
  mkdirSync(OUT_ELEVATED, { recursive: true });
  for (const [name, texture] of textureFiles) writeFileSync(join(OUT_ELEVATED, name), texture.buffer);
}

const manifest = structures.map((structure) => {
  const json = JSON.stringify({
    schemaVersion: "0.2.0",
    id: `tamaden-modern-elevated-${structure.id}`,
    frame: "tamaden-local-enu-v1",
    edition: "2025",
    structureId: structure.id,
    centroid: structure.centroid,
    quantisation: { position: "cm, relative to the centroid", uv: "1/4096" },
    groups: structure.groups,
  });
  if (WRITE) writeFileSync(join(OUT_ELEVATED, `${structure.id}.json`), json, "utf8");
  const textures = [...new Set(structure.groups.map((group) => group.texture).filter(Boolean))]
    .map((name) => ({ name, bytes: textureFiles.get(name).bytes, sha256: textureFiles.get(name).sha256 }));
  return {
    id: structure.id,
    path: `${structure.id}.json`,
    routeRangeM: structure.routeRangeM,
    identifiedAs: structure.identifiedAs ?? null,
    triangleCount: structure.groups.reduce((sum, group) => sum + group.triangleCount, 0),
    phaseTriangleCount: structure.groups.filter((group) => group.phase).reduce((sum, group) => sum + group.triangleCount, 0),
    drawCalls: structure.groups.length,
    textureCount: textures.length,
    textureBytes: textures.reduce((sum, texture) => sum + texture.bytes, 0),
    geometryGzipBytes: gzipSync(json, { level: 9 }).length,
    textures,
  };
});

// 走行中に同時に載る量。読み込みの窓で実測する。
const APPROACH_M = 200;
let peakBytes = 0;
let peakCount = 0;
let peakDraws = 0;
let peakAtM = 0;
for (let d = 0; d <= ROUTE_LENGTH; d += 5) {
  const near = manifest.filter((entry) => d >= entry.routeRangeM[0] - APPROACH_M && d <= entry.routeRangeM[1] + APPROACH_M);
  const bytes = near.reduce((sum, entry) => sum + entry.textureBytes + entry.geometryGzipBytes, 0);
  if (bytes > peakBytes) { peakBytes = bytes; peakAtM = d; }
  if (near.length > peakCount) peakCount = near.length;
  const draws = near.reduce((sum, entry) => sum + entry.drawCalls, 0);
  if (draws > peakDraws) peakDraws = draws;
}

const index = {
  schemaVersion: "0.2.0",
  id: "tamaden-modern-elevated-v1",
  frame: "tamaden-local-enu-v1",
  edition: "2025",
  quantisation: { position: "cm, relative to each structure's centroid", uv: "1/4096" },
  approachM: APPROACH_M,
  clearanceEnvelope: {
    id: envelopeDoc.id,
    halfWidthM: HALF_WIDTH_M,
    heightM: ENVELOPE_HEIGHT_M,
    note: "各面の `phase` は、その面が1969年の建築限界へ入るかどうかの測定結果である。演出の都合ではない。",
  },
  coverage: {
    modelledRangeM: [0, 939],
    note: "route 939 m で渋谷区を出る。PLATEAU 13110（目黒区）には brid 層が無いので、この package は 939 m までである。939 m から西の高架は、OSM の中心線に東京都の区部点群と道路台帳附図で測った床と橋脚を付けて、街路の package（ODbL）の側で起こしている。なお距離程 182–597 m に高架が無いのは正しい——玉電は道玄坂を上り、首都高3号線は国道246号の上を通るので、その区間は実際に113–167 m離れる。",
    outOfScopeReason: "PLATEAU 13110 2025 has no brid layer; the viaduct there is built from OSM, the Tokyo point cloud and the road ledger in the streets package.",
    followUp: "ADD-06",
  },
  measured: {
    structureCount: manifest.length,
    triangleCount: manifest.reduce((sum, entry) => sum + entry.triangleCount, 0),
    texturedPolygons,
    untexturedPolygons: polygonsKept - texturedPolygons,
    textureCount: textureFiles.size,
    textureBytes: [...textureFiles.values()].reduce((sum, texture) => sum + texture.bytes, 0),
    geometryGzipBytes: manifest.reduce((sum, entry) => sum + entry.geometryGzipBytes, 0),
    concurrent: { approachM: APPROACH_M, maxStructures: peakCount, maxBytes: peakBytes, maxDrawCalls: peakDraws, atRouteM: peakAtM },
  },
  attribution: {
    sourceMasterIds: bridges.provenance.sourceMasterIds,
    credit: "3D都市モデル（Project PLATEAU）国土交通省",
    processing: `渋谷区の brid LOD2 面から軌道${KEEP_WITHIN_M}m以内に届く構造物を丸ごと抜き出し、1969年建築限界へ入る面へ phase を立て、重心相対のcm・1/4096のUVへ量子化した加工済み派生成果。実写テクスチャは再符号化していない。`,
    identification: "OSM（© OpenStreetMap contributors）。名称のみを干渉台帳経由で引用し、座標・属性は複製していない",
    licence: "PLATEAU Site Policy 3.（CC BY 4.0相当）",
  },
  structures: manifest,
};

console.log(`bridges: ${bridges.bridges.length} in corridor -> ${structures.length} within ${KEEP_WITHIN_M} m of the line`);
console.log(`polygons: ${polygonsSeen} -> ${polygonsKept} kept, of which ${phasePolygons} enter the 1969 envelope (phase), ${texturedPolygons} textured`);
for (const entry of manifest) {
  console.log(`  ${String(entry.routeRangeM[0]).padStart(5)}–${String(entry.routeRangeM[1]).padEnd(5)} ${String(entry.triangleCount).padStart(5)}tri ${String(entry.drawCalls).padStart(2)}draw ${String(entry.textureCount).padStart(2)}枚 ${String(entry.textureBytes.toLocaleString()).padStart(10)}  ${entry.identifiedAs?.name ?? "未同定"}`);
}
console.log(`\nテクスチャ ${textureFiles.size} 枚 ${index.measured.textureBytes.toLocaleString()} byte、ジオメトリ gzip ${index.measured.geometryGzipBytes.toLocaleString()} byte`);
console.log(`同時に載る最大（approach ${APPROACH_M} m）: ${peakCount}件 / ${peakBytes.toLocaleString()} byte / draw call ${peakDraws}（route ${peakAtM} m）`);
const indexBytes = reportPackageBytes("index", index);

if (WRITE) {
  mkdirSync(OUT_ELEVATED, { recursive: true });
  writeFileSync(join(OUT_ELEVATED, "index.json"), `${indexBytes.json}`, "utf8");
  console.log(`\nwrote ${OUT_ELEVATED}`);
} else {
  console.log("\n--write を付けると public/tamaden-1969/modern/elevated/ へ書き込みます。");
}
