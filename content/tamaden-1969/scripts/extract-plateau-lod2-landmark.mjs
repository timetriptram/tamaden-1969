// LOD2（実写テクスチャつき）の建物をPLATEAU CityGMLから取り出す。
//
// 対象は `REF-WRD-LANDMARK-LOD2-SELECTION` が宣言する。宣言は**面**で、
// 「軌道中心から `criteria.area.lateralHalfWidthM` 以内に footprint の重心が
// あり、PLATEAUに lod2 の実写テクスチャがある建物すべて」である。1棟ずつ
// 名前で挙げるのは、演出上の理由があるもの（`landmarks`）だけにする。
// 面から外れた建物はLOD1の押し出しのまま（`extract-plateau-bldg.mjs`）。
//
//   node content/tamaden-1969/scripts/extract-plateau-lod2-landmark.mjs [--write]
//
// 方法：
//   1. 対象のgml:idを持つ `<bldg:Building>` の塊をzipから流し取る。原本は
//      meshごとに1回だけ流す——棟ごとに流し直すと100棟で100回になる。
//   2. `bldg:lod2MultiSurface` と `bldg:lod2Geometry` の中の `gml:Polygon` を
//      集める。lod1Solid・lod0RoofEdgeの多角形は取らない——同じ建物の別の
//      表現であって、LOD2の外皮ではない。
//   3. 文書全体の `app:ParameterizedTexture` を走査し、集めた多角形を指す
//      `app:target` から画像URIと環ごとのテクスチャ座標を拾う。テクスチャは
//      多角形ごとではなく**面種ごと**（Wall／Roof／各BuildingInstallation）に
//      1枚なので、材質は画像の数だけで済む。
//   4. 各多角形を自分の平面へ落として耳切りで三角形分割し、頂点のUVを一緒に
//      運ぶ。穴（gml:interior）も同じ環の並びでUVを持つ。
//   5. 重心相対のcmと1/4096刻みのUVへ量子化して書く。画像はそのまま複製する
//      （すでにJPEGなので再圧縮しても縮まない。縮小する手段は持っていない）。
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import * as THREE from "three";
import { plateauToRuntime } from "../runtime/geospatialTransform.ts";
// the whole traced line (渋谷—三軒茶屋).
// 軌道ではなく道路の中央に沿った線で切る。街は動かないので、軌道を引き直しても出す棟は変わらない。
import { ROAD_AREA_LENGTH_M as ROUTE_LENGTH, roadAreaReferenceFor as routeReferenceFor } from "./lib/road-area-centre.mjs";
// `portal` の判定はLOD1のタイルと共有する。食い違うと、LOD2へ
// 回した棟だけ印が消える。
import { insideStationDisc, nearestWallM, routeInsideLengthM, routePassesThrough } from "./lib/route-footprint.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const RAW_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
const OUT_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern/landmarks");
const WRITE = process.argv.includes("--write");
/**
 * 階高は PLATEAU の bldg:measuredHeight ÷ bldg:storeysAboveGround。LOD2の形は
 * 棟の一部だけのことがある（低層部だけ等）ので、形の高さではなく棟の実測高で
 * 割る。この幅を外れる値（例：18.9 m で 24 階）は属性の取り違えとみて出さない。
 * 出さない棟は runtime が `MODERN_DEFAULT_FLOOR_HEIGHT_M` を使う。
 */
const FLOOR_HEIGHT_RANGE_M = [2.4, 6.5];
const floorHeightFor = (building) => {
  if (!building.storeysAboveGround || !building.heightM) return null;
  const floorHeightM = building.heightM / building.storeysAboveGround;
  return floorHeightM >= FLOOR_HEIGHT_RANGE_M[0] && floorHeightM <= FLOOR_HEIGHT_RANGE_M[1]
    ? Number(floorHeightM.toFixed(2)) : null;
};

const selection = JSON.parse(readFileSync(
  resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-LANDMARK-LOD2-SELECTION.json"), "utf8",
));
const WARD_ZIP = {
  "13113": "13113_shibuya-ku_pref_2025_citygml_1_op.zip",
  "13110": "13110_meguro-ku_pref_2025_citygml_1_op.zip",
  "13112": "13112_setagaya-ku_pref_2025_citygml_1_op.zip",
};
const WARD_MASTER = {
  "13113": "REF-GEO-PLATEAU-13113-2025",
  "13110": "REF-GEO-PLATEAU-13110-2025",
};

/** zip memberを流しながら `onChunk` へ渡す。原本は数百MBなので展開しない。 */
function streamMember(zipPath, member, onChunk) {
  return new Promise((res, rej) => {
    const proc = spawn("unzip", ["-p", zipPath, member], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    proc.stdout.on("data", (chunk) => onChunk(decoder.write(chunk)));
    proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
    proc.on("error", rej);
    proc.on("close", (code) => (code === 0 ? (onChunk(decoder.end()), res()) : rej(new Error(`unzip ${code} for ${member}`))));
  });
}

const BUILDING_CLOSE = "</bldg:Building>";

/**
 * 対象の `<bldg:Building>` の塊を、原本1回の走査でまとめて取り出す。
 *
 * `<bldg:Building` の次が空白であることまで見るので、`<bldg:BuildingPart` や
 * `<bldg:BuildingInstallation` は開始タグとして拾わない。閉じタグも
 * `</bldg:Building>` と `</bldg:BuildingPart>` は別物なので混ざらない。
 */
async function readBuildingBlocks(zipPath, member, gmlIds) {
  const blocks = new Map();
  // 閉じタグがchunkの境目で割れても取りこぼさないだけ残す。
  const KEEP = BUILDING_CLOSE.length * 2;
  let buffer = "";
  let current = null;
  await streamMember(zipPath, member, (chunk) => {
    buffer += chunk;
    for (;;) {
      if (current === null) {
        const open = /<bldg:Building\s+gml:id="([^"]+)"/.exec(buffer);
        if (!open) { buffer = buffer.slice(-4000); return; }
        buffer = buffer.slice(open.index);
        current = { id: open[1], wanted: gmlIds.has(open[1]), text: "" };
      }
      const close = buffer.indexOf(BUILDING_CLOSE);
      if (close === -1) {
        if (current.wanted) current.text += buffer.slice(0, Math.max(0, buffer.length - KEEP));
        buffer = buffer.slice(-KEEP);
        return;
      }
      if (current.wanted) {
        current.text += buffer.slice(0, close + BUILDING_CLOSE.length);
        blocks.set(current.id, current.text);
      }
      buffer = buffer.slice(close + BUILDING_CLOSE.length);
      current = null;
    }
  });
  return blocks;
}

const POS_LIST = /<gml:posList[^>]*>([^<]+)<\/gml:posList>/;

/**
 * 塊の中の `<tag …>` から `</tag>` までを順に返す。
 *
 * 属性つきの開始タグ（`<app:target uri="#…">`）を落とさないよう、タグ名の次が
 * `>` か空白であることまでを見る。`<app:target>` だけを探して0件になった。
 */
function* blocksOf(source, tag) {
  const close = `</${tag}>`;
  let at = 0;
  for (;;) {
    const start = source.indexOf(`<${tag}`, at);
    if (start === -1) return;
    const next = source[start + tag.length + 1];
    if (next !== ">" && next !== " " && next !== "\n" && next !== "\t" && next !== "\r") { at = start + 1; continue; }
    const end = source.indexOf(close, start);
    if (end === -1) return;
    yield source.slice(start, end + close.length);
    at = end + close.length;
  }
}

/** LOD2の外皮を作っている多角形。lod1/lod0の同じ建物の別表現は取らない。 */
function lod2Polygons(buildingBlock) {
  const polygons = new Map();
  const perContainer = {};
  for (const container of ["bldg:lod2MultiSurface", "bldg:lod2Geometry"]) {
    perContainer[container] = 0;
    for (const block of blocksOf(buildingBlock, container)) {
      perContainer[container] += 1;
      let at = 0;
      for (;;) {
        const start = block.indexOf("<gml:Polygon ", at);
        if (start === -1) break;
        const end = block.indexOf("</gml:Polygon>", start);
        if (end === -1) break;
        const polygon = block.slice(start, end);
        at = end + 1;
        const id = polygon.match(/gml:id="([^"]+)"/)?.[1];
        if (!id || polygons.has(id)) continue;
        const rings = [];
        for (const part of ["gml:exterior", "gml:interior"]) {
          for (const ringBlock of blocksOf(polygon, part)) {
            const ringId = ringBlock.match(/<gml:LinearRing gml:id="([^"]+)"/)?.[1] ?? null;
            const list = ringBlock.match(POS_LIST)?.[1];
            if (!list) continue;
            const numbers = list.trim().split(/\s+/).map(Number);
            const points = [];
            for (let i = 0; i + 2 < numbers.length; i += 3) {
              const p = plateauToRuntime({ latitudeDeg: numbers[i], longitudeDeg: numbers[i + 1], elevationM: numbers[i + 2] });
              points.push([p.x, p.y, p.z]);
            }
            // GMLの環は最後が最初と同じ。頂点として二度持たない。
            if (points.length > 1) points.pop();
            if (points.length >= 3) rings.push({ id: ringId, points, hole: part === "gml:interior" });
          }
        }
        if (rings.length) polygons.set(id, rings);
      }
    }
  }
  polygons.containerCounts = perContainer;
  return polygons;
}

/** 文書全体を1回走査して、対象多角形のテクスチャを拾う。 */
async function readTextures(zipPath, member, wanted) {
  const byPolygon = new Map();
  const images = new Set();
  let buffer = "";
  await streamMember(zipPath, member, (chunk) => {
    buffer += chunk;
    for (;;) {
      const start = buffer.indexOf("<app:ParameterizedTexture");
      if (start === -1) { buffer = buffer.slice(-2000); break; }
      const end = buffer.indexOf("</app:ParameterizedTexture>", start);
      if (end === -1) { buffer = buffer.slice(start); break; }
      const block = buffer.slice(start, end);
      buffer = buffer.slice(end + "</app:ParameterizedTexture>".length);
      const image = block.match(/<app:imageURI>([^<]+)</)?.[1];
      if (!image) continue;
      for (const target of blocksOf(block, "app:target")) {
        const polygonId = target.match(/uri="#([^"]+)"/)?.[1];
        if (!polygonId || !wanted.has(polygonId)) continue;
        const rings = new Map();
        for (const m of target.matchAll(/<app:textureCoordinates ring="#([^"]+)">([^<]+)</g)) {
          rings.set(m[1], m[2].trim().split(/\s+/).map(Number));
        }
        byPolygon.set(polygonId, { image, rings });
        images.add(image);
      }
    }
    if (buffer.length > 8_000_000) buffer = buffer.slice(-2_000_000);
  });
  return { byPolygon, images: [...images].sort() };
}

/** 多角形を自分の平面へ落として耳切りで三角形へ。UVは頂点について運ぶ。 */
function triangulatePolygon(rings, uvRings) {
  const outer = rings.find((ring) => !ring.hole) ?? rings[0];
  const holes = rings.filter((ring) => ring !== outer);
  const normal = new THREE.Vector3();
  {
    // Newell。凹でも自己交差していなければ正しい法線が出る。
    const p = outer.points;
    for (let i = 0; i < p.length; i += 1) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      normal.x += (a[1] - b[1]) * (a[2] + b[2]);
      normal.y += (a[2] - b[2]) * (a[0] + b[0]);
      normal.z += (a[0] - b[0]) * (a[1] + b[1]);
    }
  }
  if (normal.lengthSq() === 0) return null;
  normal.normalize();
  const up = Math.abs(normal.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const axisU = new THREE.Vector3().crossVectors(up, normal).normalize();
  const axisV = new THREE.Vector3().crossVectors(normal, axisU).normalize();
  const origin = new THREE.Vector3(...outer.points[0]);
  const flatten = (ring) => ring.points.map((point) => {
    const v = new THREE.Vector3(...point).sub(origin);
    return new THREE.Vector2(v.dot(axisU), v.dot(axisV));
  });

  const outerFlat = flatten(outer);
  const holeFlats = holes.map(flatten);
  const faces = THREE.ShapeUtils.triangulateShape(outerFlat, holeFlats);
  const vertices = [outer, ...holes].flatMap((ring) => ring.points);
  const uvs = [outer, ...holes].flatMap((ring) => {
    const list = uvRings?.get(ring.id);
    if (!list) return ring.points.map(() => [0, 0]);
    const out = [];
    for (let i = 0; i < ring.points.length; i += 1) out.push([list[i * 2] ?? 0, list[i * 2 + 1] ?? 0]);
    return out;
  });
  return { faces, vertices, uvs, textured: Boolean(uvRings) };
}

// ---- 対象を決める ----
//
// 宣言は面である。回廊の抽出（LOD0外形と標高）から重心の横位置で絞り、
// LOD2の実写テクスチャが原本にあるものだけが残る。
// 選定のプロファイル（`--profile all`）。既定は宣言（`criteria.area`）。
// `all` は「回廊の帯でLOD2を持つものを全部」——最適化の前と後を比べるための
// 基準で、宣言を置き換えるものではない。出荷先は同じディレクトリで、indexと
// 目録だけをプロファイルごとに分ける（1棟ごとのpackageと画像は共用する）。
const profileAt = process.argv.indexOf("--profile");
const PROFILE = profileAt === -1 ? "declared" : process.argv[profileAt + 1];
const profileSpec = PROFILE === "declared" ? {} : selection.profiles?.[PROFILE];
if (!profileSpec) throw new Error(`プロファイル ${PROFILE} は REF-WRD-LANDMARK-LOD2-SELECTION の profiles に無い`);
const INDEX_NAME = PROFILE === "declared" ? "index.json" : `index-${PROFILE}.json`;
const TEXTURES_NAME = PROFILE === "declared" ? "textures.json" : `textures-${PROFILE}.json`;

// 試算用の上書き（`--band 120 --min-height 0 --min-area 0`）。宣言を変える前に
// 費用を測るためのもので、`--write` とは併用できない。
const overrideArg = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : Number(process.argv[at + 1]);
};
const overrides = {
  lateralHalfWidthM: overrideArg("--band"),
  minHeightM: overrideArg("--min-height"),
  minFootprintAreaM2: overrideArg("--min-area"),
};
if (WRITE && Object.values(overrides).some((value) => value !== null)) {
  throw new Error("--band / --min-height / --min-area は試算用。宣言を変えてから --write すること");
}
const area = {
  ...selection.criteria.area,
  ...(profileSpec.area ?? {}),
  ...Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== null)),
};
const named = new Map(selection.landmarks.map((entry) => [entry.gmlId, entry]));
const corridor = JSON.parse(readFileSync(
  resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json"), "utf8",
));

const targets = [];
let tooSmall = 0;
for (const building of corridor.buildings) {
  const ring = building.rings?.[0];
  if (!ring || ring.length < 4) continue;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of ring) { cx += x; cz += z; }
  const centre = routeReferenceFor(cx / ring.length, cz / ring.length);
  const declared = named.get(building.id) ?? null;
  // 全棟プロファイルでは、帯の外でも渋谷駅の円（`STATION_DISC`）の中なら対象。
  const inStationDisc = area.stationDisc === true && insideStationDisc(cx / ring.length, cz / ring.length);
  if (!declared && centre.offsetM > area.lateralHalfWidthM && !inStationDisc) continue;
  // 小さい建物は出さない。LOD2は1棟が独立したメッシュで、テクスチャ1枚に
  // つき1 draw call かかる。高さ5 mの小屋に2 draw call 払っても絵は変わらない。
  const heightM = building.topElevationM === null || building.groundElevationM === null
    ? null : building.topElevationM - building.groundElevationM;
  let footprintM2 = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % ring.length];
    footprintM2 += x1 * z2 - x2 * z1;
  }
  footprintM2 = Math.abs(footprintM2 / 2);
  if (!declared && (heightM === null || heightM < area.minHeightM || footprintM2 < area.minFootprintAreaM2)) {
    tooSmall += 1;
    continue;
  }
  let fromM = Infinity;
  let toM = -Infinity;
  for (const [x, z] of ring) {
    const reference = routeReferenceFor(x, z);
    if (reference.distanceM < fromM) fromM = reference.distanceM;
    if (reference.distanceM > toM) toM = reference.distanceM;
  }
  const wallM = nearestWallM(ring, routeReferenceFor);
  targets.push({
    // 名前があるものはその名前で。無いものはgml:idの頭8桁で、軌道の距離が
    // 変わってもファイル名が動かないようにする。
    id: declared ? declared.id : `b-${building.id.slice(5, 13)}`,
    gmlId: building.id,
    mesh: building.mesh,
    districtCode: building.districtCode,
    declared,
    lateralM: Number(centre.offsetM.toFixed(1)),
    wallM: Number(wallM.toFixed(1)),
    routeRangeM: [Number(fromM.toFixed(2)), Number(toM.toFixed(2))],
    heightM: heightM === null ? null : Number(heightM.toFixed(1)),
    // 斜面に建つ棟は、選定台帳に床の標高を宣言してあればそれを使う（`floors`）。
    floorHeightM: declared?.floors?.heightM ?? floorHeightFor(building),
    floorLevelsM: declared?.floors?.levelsM ?? null,
    footprintM2: Number(footprintM2.toFixed(0)),
    portal: routePassesThrough(ring),
    // 「包絡に触れる」と「中を通る」は別の問いである。裏面だけの殻は後者だけに
    // 足す——脇をかすめるだけの棟に足すと、透けた外皮の向こうに暗い殻が見える。
    routeInsideM: routeInsideLengthM(ring),
  });
}
targets.sort((a, b) => a.routeRangeM[0] - b.routeRangeM[0] || a.gmlId.localeCompare(b.gmlId));
{
  const seen = new Set();
  for (const target of targets) {
    if (seen.has(target.id)) throw new Error(`landmark id ${target.id} が重複している`);
    seen.add(target.id);
  }
}
for (const [gmlId, entry] of named) {
  if (!targets.some((target) => target.gmlId === gmlId)) throw new Error(`宣言した ${entry.id} が回廊の抽出に無い`);
}
console.log(`帯 ±${area.lateralHalfWidthM} m ／ 高さ${area.minHeightM} m以上 ／ 底面積${area.minFootprintAreaM2} m²以上 で ${targets.length} 棟`
  + `（小さくて外した ${tooSmall} 棟、名前つき ${named.size}、portal ${targets.filter((t) => t.portal).length}、軌道が中を通る ${targets.filter((t) => t.routeInsideM > 0).length}）`);

/** 1棟ぶんの塊とテクスチャから、出荷するpackageを作る。 */
function buildPackage(target, block, byPolygon) {
  const polygons = lod2Polygons(block);
  if (polygons.size === 0) return null;

  const images = [...new Set([...polygons.keys()]
    .map((id) => byPolygon.get(id)?.image)
    .filter(Boolean))].sort();
  if (images.length === 0) return null;

  const groups = images.map((image) => ({ image, positions: [], uvs: [] }));
  const untexturedGroup = { image: null, positions: [], uvs: [] };
  let triangles = 0;
  let untexturedPolygons = 0;
  let degenerate = 0;
  let emptyTriangulation = 0;
  for (const [id, rings] of polygons) {
    const texture = byPolygon.get(id);
    const built = triangulatePolygon(rings, texture?.rings);
    if (!built) { degenerate += 1; continue; }
    if (built.faces.length === 0) emptyTriangulation += 1;
    const target_ = texture ? groups[images.indexOf(texture.image)] : untexturedGroup;
    if (!texture) untexturedPolygons += 1;
    for (const face of built.faces) {
      for (const index of face) {
        target_.positions.push(built.vertices[index]);
        target_.uvs.push(built.uvs[index]);
      }
      triangles += 1;
    }
  }
  if (untexturedGroup.positions.length) groups.push(untexturedGroup);

  // 重心。位置はここからの相対でcm整数にする。
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let n = 0;
  for (const group of groups) for (const [x, y, z] of group.positions) { cx += x; cy += y; cz += z; n += 1; }
  if (n === 0) return null;
  cx /= n;
  cy /= n;
  cz /= n;

  const pkg = {
    schemaVersion: "0.1.0",
    id: `tamaden-modern-landmark-${target.id}`,
    frame: "tamaden-local-enu-v1",
    edition: "2025",
    landmarkId: target.id,
    gmlId: target.gmlId,
    centroid: [Math.round(cx * 100), Math.round(cy * 100), Math.round(cz * 100)],
    quantisation: { position: "cm, relative to the centroid", uv: "1/4096" },
    attribution: {
      sourceMasterIds: [WARD_MASTER[target.districtCode]],
      selectionId: selection.id,
      representedYear: 2025,
      credit: "3D都市モデル（Project PLATEAU）国土交通省",
      processing: "bldg LOD2の境界面と実写テクスチャを、平面へ落として耳切りで三角形分割し、重心相対のcm・1/4096のUVへ量子化した加工済み派生成果。画像は再符号化していない。",
      licence: "PLATEAU Site Policy 3.（CC BY 4.0相当）。OpenStreetMap由来の座標・属性を含まないため ODbL は及ばない",
    },
    provenance: {
      geometry: { basis: "measured", note: "bldg:lod2MultiSurface / bldg:lod2Geometry。2025年の実測" },
      texture: { basis: "measured", note: "app:ParameterizedTexture の実写テクスチャ。面種ごとに1枚" },
      identification: {
        basis: "not-identified",
        note: target.declared ? target.declared.identificationNote
          : "PLATEAUに `gml:name` は無く、OSMとの同定も行っていない。面で選んだものなので固有名は主張しない。",
      },
      extractedBy: "content/tamaden-1969/scripts/extract-plateau-lod2-landmark.mjs",
      extractedAt: new Date().toISOString(),
    },
    groups: groups.map((group) => ({
      texture: group.image ? group.image.split("/").pop() : null,
      triangleCount: group.positions.length / 3,
      positions: group.positions.flatMap(([x, y, z]) => [
        Math.round((x - cx) * 100), Math.round((y - cy) * 100), Math.round((z - cz) * 100),
      ]),
      uvs: group.uvs.flatMap(([u, v]) => [Math.round(u * 4096), Math.round(v * 4096)]),
    })),
  };
  return { pkg, images, triangles, untexturedPolygons, degenerate, emptyTriangulation, polygonCount: polygons.size };
}

// ---- meshごとに、原本を1回ずつ流して取り出す ----
const byMesh = new Map();
for (const target of targets) {
  if (!byMesh.has(target.mesh)) byMesh.set(target.mesh, []);
  byMesh.get(target.mesh).push(target);
}

const manifest = [];
const textureFiles = new Map();
let withoutLod2 = 0;
for (const [mesh, list] of [...byMesh].sort((a, b) => a[0].localeCompare(b[0]))) {
  const zip = resolve(RAW_DIR, WARD_ZIP[list[0].districtCode]);
  if (!existsSync(zip)) throw new Error(`missing ${zip}`);
  const member = `udx/bldg/${mesh}_bldg_6697_op.gml`;

  const blocks = await readBuildingBlocks(zip, member, new Set(list.map((target) => target.gmlId)));
  // 多角形idの束をまとめてから、テクスチャの走査を1回で済ませる。
  const polygonsByTarget = new Map();
  const wantedPolygons = new Set();
  for (const target of list) {
    const block = blocks.get(target.gmlId);
    if (!block) throw new Error(`building ${target.gmlId} not found in ${member}`);
    const polygons = lod2Polygons(block);
    polygonsByTarget.set(target.gmlId, polygons);
    for (const id of polygons.keys()) wantedPolygons.add(id);
  }
  const { byPolygon } = await readTextures(zip, member, wantedPolygons);

  const meshImages = new Set();
  for (const target of list) {
    const built = buildPackage(target, blocks.get(target.gmlId), byPolygon);
    if (!built) { withoutLod2 += 1; continue; }
    for (const image of built.images) meshImages.add(image);
    manifest.push({ target, built, zip, json: JSON.stringify(built.pkg) });
  }

  // テクスチャはmeshごとに一括で出す。1枚ずつ `unzip -p` を起こすと、
  // 数百 MB のzipの目録をそのたびに読み直すことになる。
  if (meshImages.size) {
    const dir = mkdtempSync(resolve(tmpdir(), "plateau-lod2-"));
    await new Promise((res, rej) => {
      const proc = spawn("unzip", ["-o", "-j", zip, ...[...meshImages].map((image) => `udx/bldg/${image}`), "-d", dir],
        { stdio: ["ignore", "ignore", "pipe"] });
      proc.stderr.on("data", (chunk) => process.stderr.write(chunk));
      proc.on("error", rej);
      proc.on("close", (code) => (code === 0 ? res() : rej(new Error(`unzip ${code} for ${mesh} textures`))));
    });
    for (const image of meshImages) {
      const name = image.split("/").pop();
      const buffer = readFileSync(resolve(dir, name));
      const sha256 = createHash("sha256").update(buffer).digest("hex");
      // 画像はファイル名だけで1つのディレクトリへ出すので、別のmeshに同じ名前で
      // 中身の違う画像があると上書きされる。そうなったら止める。
      const seen = textureFiles.get(name);
      if (seen && seen.sha256 !== sha256) throw new Error(`テクスチャ ${name} が別のmeshで別の中身を持つ`);
      textureFiles.set(name, { bytes: buffer.length, sha256, buffer });
    }
    rmSync(dir, { recursive: true, force: true });
  }
  process.stderr.write(`  mesh ${mesh}: ${list.length}棟 → ${meshImages.size}枚\n`);
}

manifest.sort((a, b) => a.target.routeRangeM[0] - b.target.routeRangeM[0] || a.target.id.localeCompare(b.target.id));

if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const [name, texture] of textureFiles) writeFileSync(resolve(OUT_DIR, name), texture.buffer);
  for (const entry of manifest) writeFileSync(resolve(OUT_DIR, `${entry.target.id}.json`), entry.json, "utf8");
}

const landmarks = manifest.map((entry) => {
  const textures = entry.built.images.map((image) => {
    const name = image.split("/").pop();
    const texture = textureFiles.get(name);
    return { name, bytes: texture.bytes, sha256: texture.sha256 };
  });
  return {
    id: entry.target.id,
    gmlId: entry.target.gmlId,
    path: `${entry.target.id}.json`,
    triangleCount: entry.built.triangles,
    geometryGzipBytes: gzipSync(entry.json, { level: 9 }).length,
    // 出荷するindexには枚数と容量だけを入れる。1枚ずつの名前とsha256は
    // `textures.json` にある——runtimeは使わないのに、123棟ぶんを載せると
    // indexだけで28 KB（初回転送の17%）になった。
    textureCount: textures.length,
    textureBytes: textures.reduce((sum, texture) => sum + texture.bytes, 0),
    textures,
    routeRangeM: entry.target.routeRangeM,
    lateralM: entry.target.lateralM,
    // いちばん近い壁まで。大きな棟は、重心が遠くても壁が軌道のそばに来る（runtime の deviceBudget.ts）。
    wallM: entry.target.wallM,
    heightM: entry.target.heightM,
    floorHeightM: entry.target.floorHeightM,
    ...(entry.target.floorLevelsM ? { floorLevelsM: entry.target.floorLevelsM } : {}),
    footprintM2: entry.target.footprintM2,
    // 軌道がその中を通る建物だけ、裏面だけの殻を足す（中に入ったとき
    // 建物が消えないように）。他の棟は外から見るだけなので要らない。
    portal: entry.target.portal,
    routeInsideM: entry.target.routeInsideM,
    interior: entry.target.routeInsideM > 0,
    named: Boolean(entry.target.declared),
  };
});

const totalTextureBytes = [...textureFiles.values()].reduce((sum, texture) => sum + texture.bytes, 0);
const totalGeometryGzip = landmarks.reduce((sum, entry) => sum + entry.geometryGzipBytes, 0);
const totalTriangles = landmarks.reduce((sum, entry) => sum + entry.triangleCount, 0);
const covered = landmarks.length
  ? [Math.min(...landmarks.map((entry) => entry.routeRangeM[0])), Math.max(...landmarks.map((entry) => entry.routeRangeM[1]))]
  : [0, 0];

console.log(`\nLOD2で描く ${landmarks.length}棟（LOD2かテクスチャが無くて外した ${withoutLod2}棟）`);
console.log(`  距離程 ${covered[0].toFixed(1)} – ${covered[1].toFixed(1)} m`);
console.log(`  三角形 ${totalTriangles.toLocaleString()}、ジオメトリ gzip ${totalGeometryGzip.toLocaleString()} byte`);
console.log(`  テクスチャ ${textureFiles.size}枚 ${totalTextureBytes.toLocaleString()} byte（JPEGなので gzip しても縮まない）`);
for (const entry of landmarks) {
  const bytes = entry.textures.reduce((sum, texture) => sum + texture.bytes, 0);
  console.log(
    `  ${String(entry.routeRangeM[0].toFixed(0)).padStart(5)}–${String(entry.routeRangeM[1].toFixed(0)).padEnd(5)}`
    + ` ${String(entry.heightM ?? "?").padStart(5)} m  三角形${String(entry.triangleCount).padStart(6)}`
    + `  ${String(entry.textures.length).padStart(2)}枚 ${String(bytes.toLocaleString()).padStart(10)}`
    + `${entry.portal ? "  portal" : ""}${entry.interior ? `(中 ${entry.routeInsideM} m)` : ""}${entry.named ? "  ★" : ""}  ${entry.id}`,
  );
}

// 走行中に同時に載る量。読み込みの窓（`approachM`）で実測する。
const approachM = selection.criteria.area.approachM;
let peakBytes = 0;
let peakCount = 0;
let peakDrawCalls = 0;
let peakAtM = 0;
for (let d = 0; d <= ROUTE_LENGTH; d += 5) {
  const near = landmarks.filter((entry) => d >= entry.routeRangeM[0] - approachM && d <= entry.routeRangeM[1] + approachM);
  const bytes = near.reduce((sum, entry) => sum + entry.textures.reduce((s, t) => s + t.bytes, 0) + entry.geometryGzipBytes, 0);
  if (bytes > peakBytes) { peakBytes = bytes; peakAtM = d; }
  if (near.length > peakCount) peakCount = near.length;
  // 裏面だけの殻は全棟に足す（中に入ったとき建物が消えないように）。
  const draws = near.reduce((sum, entry) => sum + entry.textures.length + 1, 0);
  if (draws > peakDrawCalls) peakDrawCalls = draws;
}
console.log(`\n同時に載る最大（approach ${approachM} m）: ${peakCount}棟 / ${peakBytes.toLocaleString()} byte / draw call ${peakDrawCalls}（route ${peakAtM} m）`);

const index = {
  schemaVersion: "0.2.0",
  id: "tamaden-modern-landmarks-v1",
  edition: "2025",
  selectionId: selection.id,
  profile: PROFILE,
  note: "運転位置がこの範囲に近づいたときだけ読む。テクスチャが大きいので、editionの初回転送には入れない。",
  area: {
    lateralHalfWidthM: area.lateralHalfWidthM,
    minHeightM: area.minHeightM,
    minFootprintAreaM2: area.minFootprintAreaM2,
    approachM,
    coveredRouteRangeM: [Number(covered[0].toFixed(1)), Number(covered[1].toFixed(1))],
    routeLengthM: ROUTE_LENGTH,
    note: area.rule,
  },
  measured: {
    buildingCount: landmarks.length,
    tooSmall,
    withoutLod2,
    triangleCount: totalTriangles,
    geometryGzipBytes: totalGeometryGzip,
    textureCount: textureFiles.size,
    textureBytes: totalTextureBytes,
    concurrent: { approachM, maxBuildings: peakCount, maxBytes: peakBytes, maxDrawCalls: peakDrawCalls, atRouteM: peakAtM },
  },
  landmarks,
};
// 出荷するindexからは1枚ずつのテクスチャ目録を落とす。証跡は別ファイルへ。
const shipped = {
  ...index,
  landmarks: index.landmarks.map((entry) => {
    const rest = { ...entry };
    delete rest.textures;
    return rest;
  }),
};
const textureManifest = {
  schemaVersion: "0.1.0",
  id: "tamaden-modern-landmark-textures-v1",
  note: "出荷したテクスチャの目録。runtimeは読まない（初回転送に載せないため）。中身が変わっていないことを検査するためにある。",
  landmarks: index.landmarks.map((entry) => ({ id: entry.id, textures: entry.textures })),
};
if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, INDEX_NAME), JSON.stringify(shipped), "utf8");
  writeFileSync(resolve(OUT_DIR, TEXTURES_NAME), JSON.stringify(textureManifest), "utf8");
  console.log(`  index gzip ${gzipSync(JSON.stringify(shipped), { level: 9 }).length.toLocaleString()} byte`);
  console.log(`\nwrote ${OUT_DIR}`);
} else {
  console.log("\n--write を付けると public/tamaden-1969/modern/landmarks/ へ書き込みます。");
}
