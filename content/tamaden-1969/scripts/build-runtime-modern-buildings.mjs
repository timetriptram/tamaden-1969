// the modern edition's buildings, tiled along the route.
//
// 1969年の建物は矩形なので `InstancedMesh`（単位ボックスを幅・奥行・向きで
// スケール）で描けている。PLATEAU LOD1 の footprint は任意多角形なので同じ手が
// 使えない。代わりにタイル単位でマージした押し出しジオメトリを使う（計画書§1）。
//
// **三角形は配らない。** 量子化した多角形と地盤高・頂部高だけを配り、押し出しと
// 三角形化はruntimeで行う。理由は実測：
//
//   回廊120m以内 869棟 / 7,080頂点
//   三角形にすると頂点が約3倍。描画側は 18.5k triangle（予算300万の0.6%）で
//   まったく問題にならないが、転送量は転送の予算に直接効く。
//
// 律速は描画ではなく転送なので、転送の小さい形を選ぶ。1969年の
// buildings-runtime-v1.json が「量子化した矩形パラメータのみ」を配っているのと
// 同じ考え方。
//
// ODbLは及ばない。この派生物はPLATEAU（CC BY 4.0相当）由来で、OSMの座標も属性も
// 含まない。だから街路（ODbL）とは別ファイルにする。
//
//   node content/tamaden-1969/scripts/build-runtime-modern-buildings.mjs [--write]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

// the modern edition covers the whole traced line (渋谷—三軒茶屋).
// 軌道ではなく道路の中央に沿った線で切る。街は動かないので、軌道を引き直しても出す建物は変わらない。
import { ROAD_AREA_LENGTH_M as ROUTE_LENGTH, roadAreaPointAt } from "./lib/road-area-centre.mjs";
import { reportPackageBytes } from "./lib/corridor-package.mjs";
// `portal` の判定はLOD2の抽出と共有する。写しを増やさない。
import { CLEARANCE_HALF_WIDTH_M, STATION_DISC, insideStationDisc, routePassesThrough } from "./lib/route-footprint.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const OUT_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern");
const WRITE = process.argv.includes("--write");

/**
 * How far from the line a building still has to be drawn.
 *
 * 2026-09-08、120 → 250 m。120 mでは**街がそこで終わって白い空になる**。霧は
 * FogExp2 密度0.00072で、250 mでも減衰は約3%、500 mで12%しかない——見えない
 * から出していなかったのではなく、出していなかったから見えなかった。
 *
 * 実測（回廊±に入る棟数 / ring頂点数）：
 *   120 m   870 / 7,086     150 m 1,203 /  9,619
 *   250 m 2,119 / 16,888    300 m 2,509 / 20,284
 * 転送はring頂点数にほぼ比例する。250 mで初回 gzip 7,285 → 約17,000 byte、
 * これはタイル2枚ぶんで、走行中は250 mごとに1枚が増えるだけである。
 *
 * 250 mに留めたのは地形の都合：DEM回廊を320 mへ広げた結果、帯250 m内の地形
 * 被覆は99.6%になった（300 mでも99.6%だが、街路レイヤがまだ120 m相当のまま
 * なので、建物だけ先に遠くまで出しても道が付いてこない）。
 */
const CORRIDOR_HALF_WIDTH_M = 250;
/** Route 250 m tiles, the same step as the street and road-surface tiles. */
const TILE_M = 250;

const source = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json"), "utf8"));

// Coarse route index. 2 m is finer than the tolerance anything here needs and
// keeps the whole selection pass under a second.
const samples = [];
for (let d = 0; d <= ROUTE_LENGTH; d += 2) samples.push({ d, ...roadAreaPointAt(d) });
function nearestRoute(x, z) {
  let best = { offsetM: Infinity, distanceM: 0 };
  for (const sample of samples) {
    const offsetM = Math.hypot(x - sample.x, z - sample.z);
    if (offsetM < best.offsetM) best = { offsetM, distanceM: sample.d };
  }
  return best;
}

const tileCount = Math.ceil(ROUTE_LENGTH / TILE_M);
const tiles = Array.from({ length: tileCount }, () => []);
let considered = 0;
let selected = 0;
let vertices = 0;

/**
 * cm整数の平坦なring [x0,z0,x1,z1,...] から、重複点と共線点を落とす。
 *
 * 距離の閾値は1 cm＝量子化の刻みそのもの。共線の閾値は三角形の面積 0.5 cm²で、
 * これはcm格子で表せる最小の面積より小さい——つまり「丸めの結果として一直線に
 * なった点」だけが落ちる。
 */
function cleanRingCm(flat) {
  const pts = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const x = flat[i];
    const z = flat[i + 1];
    const last = pts[pts.length - 1];
    if (last && last[0] === x && last[1] === z) continue;
    pts.push([x, z]);
  }
  while (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  // 共線点を落とす。落とすたびに前後の関係が変わるので、変化がなくなるまで回す。
  for (let changed = true; changed && pts.length > 3;) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i += 1) {
      const a = pts[(i - 1 + pts.length) % pts.length];
      const b = pts[i];
      const c = pts[(i + 1) % pts.length];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      // b の、a–c を結ぶ線からの距離 [cm]。外積そのもの（面積の2倍）で切ると、
      // 長い辺の上の点ほど残ってしまう（F03-5で世田谷区の外形から面積0の屋根が
      // 3枚出た）。距離で1.5 cm以下なら辺の上に乗っているだけとみなす。
      const span = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (span === 0 || Math.abs(cross) / span <= 1.5) { pts.splice(i, 1); changed = true; i -= 1; }
    }
  }
  return pts.flat();
}

let degenerateVerticesDropped = 0;
let stationDiscAdded = 0;
let portalBuildings = 0;
// LOD2でも描く建物は、LOD1にも**残して印を付ける**。
//
// 以前はLOD1から外していた（同じ建物が二重に立ち、LOD1側が `lod1Solid` の
// 高さでLOD2に埋まってz-fightingするため）。だがLOD2は軌道の前後200 mしか
// 読まないので、その外ではどちらでも描かれず、建物が形ごと消えていた。
// runtimeはLOD2が立っているあいだだけLOD1側の三角形を外す。
//
// 印はLOD2のプロファイル（宣言 `index.json`、全棟 `index-all.json`、駅の円を足した
// `index-station.json`）の和で付ける。どれを読んでいても、読まれた棟のidで引ける。
const landmarkIndexPaths = ["index.json", "index-all.json", "index-station.json"]
  .map((name) => resolve(CONTENT_ROOT, `../../public/tamaden-1969/modern/landmarks/${name}`));
if (!existsSync(landmarkIndexPaths[0])) {
  throw new Error(`${landmarkIndexPaths[0]} が無い。先に extract-plateau-lod2-landmark.mjs --write を走らせること。`);
}
const landmarkIdByGml = new Map();
for (const path of landmarkIndexPaths) {
  if (!existsSync(path)) continue;
  for (const landmark of JSON.parse(readFileSync(path, "utf8")).landmarks) {
    const seen = landmarkIdByGml.get(landmark.gmlId);
    if (seen && seen !== landmark.id) throw new Error(`${landmark.gmlId} のLOD2 idがプロファイルで食い違う（${seen} / ${landmark.id}）`);
    landmarkIdByGml.set(landmark.gmlId, landmark.id);
  }
}
let lod2Marked = 0;
for (const building of source.buildings) {
  considered += 1;
  const ring = building.rings[0];
  if (!ring || ring.length < 4) continue;
  if (building.groundElevationM === null || building.topElevationM === null) continue;

  let cx = 0;
  let cz = 0;
  for (const [x, z] of ring) { cx += x; cz += z; }
  cx /= ring.length;
  cz /= ring.length;

  const route = nearestRoute(cx, cz);
  // 帯の外でも、渋谷駅の円（半径400 m）の中なら出す。
  const inStationDisc = insideStationDisc(cx, cz);
  if (route.offsetM > CORRIDOR_HALF_WIDTH_M && !inStationDisc) continue;
  if (route.offsetM > CORRIDOR_HALF_WIDTH_M) stationDiscAdded += 1;

  const heightM = building.topElevationM - building.groundElevationM;
  if (!(heightM > 0.5)) continue; // a 0.5 m "building" is a source artefact, not a building

  // The last vertex of a GML ring repeats the first. Drawing it doubles a wall.
  const closed = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  const outline = closed ? ring.slice(0, -1) : ring;
  if (outline.length < 3) continue;

  // Centimetres relative to the centroid: the offsets are small numbers, which
  // is most of why this compresses.
  const flat = [];
  for (const [x, z] of outline) {
    flat.push(Math.round((x - cx) * 100), Math.round((z - cz) * 100));
  }

  // cm量子化のあとで潰れた点を落とす。
  //
  // PLATEAUの外形には2 cm以下しか離れていない頂点や、一直線に並んだ頂点がある。
  // cmへ丸めると前者は重なり、耳切り三角形分割は面積ゼロや符号の反転した薄片を
  // 出す。回廊を250 mへ広げたときに、屋根が下を向いた三角形が2枚出た（面積
  // 0 m²と0.00024 m²）。見えない大きさだが、法線の向きは意味を失っている。
  //
  // ここで落とすのは形の情報ではない：残す点は元の外形の頂点そのままで、
  // 重なった点と、辺の上に乗っているだけの点を捨てるだけである。
  const cleaned = cleanRingCm(flat);
  if (cleaned.length < 6) continue;
  degenerateVerticesDropped += (flat.length - cleaned.length) / 2;
  flat.length = 0;
  flat.push(...cleaned);

  selected += 1;
  vertices += flat.length / 2;
  const portal = routePassesThrough(outline);
  if (portal) portalBuildings += 1;
  const tile = Math.min(tileCount - 1, Math.floor(route.distanceM / TILE_M));
  tiles[tile].push({
    // [centroid x cm, centroid z cm, ground elevation 5cm, height dm, storeys]
    header: [
      Math.round(cx * 100),
      Math.round(cz * 100),
      Math.round(building.groundElevationM * 20),
      Math.round(heightM * 10),
      building.storeysAboveGround ?? 0,
    ],
    ring: flat,
    portal,
    lod2Id: landmarkIdByGml.get(building.id) ?? null,
  });
  if (landmarkIdByGml.has(building.id)) lod2Marked += 1;
}

const attribution = {
  sourceMasterIds: source.provenance.sourceMasterIds,
  geospatialBaseId: source.provenance.geospatialBaseId,
  representedYear: 2025,
  credit: "3D都市モデル（Project PLATEAU）国土交通省",
  processing: "回廊内の建物を lod0RoofEdge（平面形）と lod1Solid（地盤高・頂部高）から取り出し、軌道120m以内を選び、重心相対のcm・5cm・dmへ量子化してroute 250mごとに分割した加工済み派生成果",
  licence: "PLATEAU Site Policy 3.（CC BY 4.0相当）。OpenStreetMap由来の座標・属性を含まないため ODbL は及ばない",
};

const provenance = {
  footprint: { basis: "measured", sourceId: "REF-GEO-PLATEAU-13113-2025 / REF-GEO-PLATEAU-13110-2025", note: "PLATEAU bldg:lod0RoofEdge。2025年の実測" },
  groundElevation: { basis: "measured", note: "bldg:lod1Solid の最小標高。lod0RoofEdgeは標高0へ平坦化されて出荷されるため使えない" },
  height: { basis: "measured", note: "lod1Solid の頂部−地盤。bldg:measuredHeight は -9999 の欠測sentinelを含むため従属" },
  storeys: { basis: "measured", note: "bldg:storeysAboveGround。9999 は欠測として0で出す" },
  portal: {
    basis: "derived",
    note: `軌道がその建物の中を通るか。外形が1969年の建築限界（REF-INT-CLEARANCE-ENVELOPE-1969、半幅${CLEARANCE_HALF_WIDTH_M}m）へ入るか、軌道上の点が外形の中に入るかで決める。実測の外形とrouteから導いた判定であって、PLATEAUが言っていることではない。`,
    clearanceHalfWidthM: CLEARANCE_HALF_WIDTH_M,
  },
};

const index = {
  schemaVersion: "0.1.0",
  id: "tamaden-modern-buildings-v1",
  frame: "tamaden-local-enu-v1",
  edition: "2025",
  tileLengthM: TILE_M,
  corridorHalfWidthM: CORRIDOR_HALF_WIDTH_M,
  stationDisc: STATION_DISC,
  quantisation: {
    centroid: "cm",
    ringVertices: "cm, relative to the centroid",
    groundElevation: "5 cm",
    height: "dm",
  },
  attribution,
  provenance,
  tiles: tiles.map((entries, i) => ({
    id: i,
    fromM: i * TILE_M,
    toM: Math.min(ROUTE_LENGTH, (i + 1) * TILE_M),
    path: `buildings-${i}.json`,
    buildingCount: entries.length,
    portalCount: entries.filter((entry) => entry.portal).length,
  })),
};

console.log(`source: ${considered} buildings in the corridor bbox`);
console.log(`station disc (route ${STATION_DISC.routeM} m, r ${STATION_DISC.radiusM} m): +${stationDiscAdded} beyond the band`);
console.log(`selected: ${selected} within ${CORRIDOR_HALF_WIDTH_M} m of the line, ${vertices} footprint vertices (${degenerateVerticesDropped} degenerate vertices dropped)`);
console.log(`portal buildings (the route passes through them): ${portalBuildings}`);
console.log(`marked as also drawn in LOD2: ${lod2Marked} (LOD2 indexes list ${landmarkIdByGml.size} buildings)`);
console.log(`tiles (${TILE_M} m): ${tiles.map((t, i) => `${i}:${t.length}`).join(" ")}`);
// Walls are 2 triangles per edge, the roof fan is (n-2). Reported so the choice
// of shipping polygons rather than triangles stays checkable.
console.log(`runtime triangles once extruded: ~${(vertices * 2 + (vertices - 2 * selected)).toLocaleString()}`);

let total = 0;
const tileGzip = [];
const payloads = tiles.map((entries, i) => {
  const tile = {
    schemaVersion: "0.1.0",
    id: `tamaden-modern-buildings-v1-tile-${i}`,
    frame: "tamaden-local-enu-v1",
    attribution,
    headers: entries.map((entry) => entry.header),
    rings: entries.map((entry) => entry.ring),
    // 軌道がその中を通る建物の番号（干渉の policy の `portal`）。runtimeは
    // これだけを別の材質へ回し、電車が近づくと半透明にする。番号の配列なのは
    // 該当が少ないためで、headerを1列増やすより軽い。
    portal: entries.map((entry, index) => (entry.portal ? index : -1)).filter((index) => index >= 0),
    // LOD2でも描く建物の番号と、そのLOD2の棟id。runtimeはLOD2が立っている
    // あいだだけ、この建物の三角形を外す。
    lod2Buildings: entries.map((entry, index) => (entry.lod2Id ? index : -1)).filter((index) => index >= 0),
    lod2Ids: entries.filter((entry) => entry.lod2Id).map((entry) => entry.lod2Id),
  };
  const bytes = reportPackageBytes(`  tile ${i} (${entries.length} buildings)`, tile);
  total += bytes.gzip;
  tileGzip.push(bytes.gzip);
  return { tile, json: bytes.json };
});
const indexBytes = reportPackageBytes("  index", index);
total += indexBytes.gzip;
console.log(`\nmodern buildings total: gzip ${total.toLocaleString()} bytes across ${tiles.length} tiles + index`);
// 転送の予算の contentInitial に乗るのはこれだけ。残りは走行に応じて取る。
console.log(`初回転送（index + 起点タイル）: gzip ${(indexBytes.gzip + tileGzip[0]).toLocaleString()} bytes`);
console.log(`走行中の追加転送: 最大 gzip ${Math.max(...tileGzip).toLocaleString()} bytes / タイル（route ${TILE_M} m あたり）`);

if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "buildings-index.json"), `${indexBytes.json}\n`, "utf8");
  payloads.forEach(({ json }, i) => writeFileSync(join(OUT_DIR, `buildings-${i}.json`), `${json}\n`, "utf8"));
  console.log(`\nwrote ${OUT_DIR}/buildings-index.json および buildings-0..${tiles.length - 1}.json`);
} else {
  console.log("\n--write を付けると public/tamaden-1969/modern/ へ書き込みます。");
}
