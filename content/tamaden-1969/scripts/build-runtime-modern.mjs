// the MODERN edition's street network.
//
// The modern edition is not a second world built beside
// the 1969 one, it is the same pipeline stopped earlier.
//
//   1 OSM抽出 → 2 グラフ化 → 3 種別フィルタ → 4 幅の実測 │ → 5 中央分離帯の埋立 → …
//                                                      │
//                            ここまでが2025年の街 ──────┴── ここから先が1969年化
//
// So this script reads exactly the file build-runtime-corridor.mjs reads —
// REF-GEO-OSM-ROAD-GRAPH-V1, the same nodes, the same edges, the same
// PLATEAU-measured widths — and stops before every 1969-isation:
//
//   NOT applied here          why it is a 1969 statement
//   ------------------------  ------------------------------------------------
//   era rejection by kind     the expressway is rejected for 1969 because it
//                             opened in 1971. In 2025 it is simply there.
//   track-traced carriageway  the 1969 build generates 玉川通り from the 1961-69
//                             aerial track axis. That IS the 1969 street.
//   median filling            "a divided arterial was one street in 1969"
//   later-road removal        "a street that pierces many 1969 houses is a
//                             later road"
//   era overrides             REF-WRD-OSM-ERA-OVERRIDES, by definition
//   kerb shift to the 1969 line
//
// What comes out is the corridor's streets as OpenStreetMap and PLATEAU record
// them today. The most visible difference is the 59 motorway edges — 首都高速3
// 号渋谷線, 中央環状線, 渋谷出口, 渋谷入口, 池尻入口 — which the 1969 build
// rejects in full and this one keeps in full.
//
// Terrain is NOT emitted. Both editions stand on the same PLATEAU 2025 DEM
//, so corridor-runtime-v1.json is shared rather than
// duplicated.
//
//   node content/tamaden-1969/scripts/build-runtime-modern.mjs [--write]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { gzipSync } from "node:zlib";
import { readLidarDeck, liftBridRoadSurface } from "./lib/lidar-deck.mjs";

import { buildJunctionFaces, odblLicence, reportPackageBytes } from "./lib/corridor-package.mjs";
import { routeReferenceFor, enuFromGeo } from "../runtime/worldPlacement.ts";
// the whole traced line (渋谷—三軒茶屋).
import { SPINE_LENGTH as ROUTE_LENGTH, elevationFor, routeX, routeZ } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const WRITE = process.argv.includes("--write");
const readJson = (rel) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, rel), "utf8"));

const GRAPH_PATH = "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json";
const OUT_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern");
const OUT_PATH = resolve(OUT_DIR, "streets-osm-v1.json");
/** route 250 m。建物タイルと刻みを揃えて窓を1つで済ませる。 */
const TILE_M = 250;

const graph = readJson(GRAPH_PATH);
// Reused, not re-declared: the same annotation the 1969 build falls back to for
// a street PLATEAU could not measure. The number is a width convention, not a
// claim about any year, which is why both editions may use it — but the basis
// travels on every road so nothing downstream mistakes it for a measurement.
const minorStreet = readJson("reference/annotations/REF-WRD-MINOR-STREET-SURFACE.json");
const DECLARED_MINOR_WIDTH_M = minorStreet.assumption.widthThresholdM;

// A carriageway is something a vehicle drives on. Footways, steps, paths and
// the rest are real 2025 features and belong in the modern world eventually,
// but they are a separate layer with a separate renderer, and putting them in
// `roads` would make the junction degree count wrong (a node whose third arm is
// a footway is not a road junction).
const CARRIAGEWAY_KINDS = new Set([
  "motorway", "motorway_link",
  "trunk", "trunk_link",
  "primary", "primary_link",
  "secondary", "secondary_link",
  "tertiary", "tertiary_link",
  "residential", "unclassified", "living_street", "service",
]);

/**
 * 地面の道の帯の幅と、中心線からの横ずれ。
 *
 * `edge.widthM` は、PLATEAU の道路の面を「いちばん近い中心線」で分けた取り分を、中心線の左右に同じ幅で振った値で、
 * 分けるときに高架の首都高やトンネルの中心線にも地面の路面を譲っていた。玉川通りでは、幅 約40 m の道路の区域の
 * 真ん中の約 18 m が真上の首都高の取り分になり（高架は地面に描かないので、道の無い地面になった）、上下線は外側の
 * 約 9 m ずつで、区域の縁とのあいだにも約 3 m のすき間が出た（作者 2026-12-23「現代版の道が狭くて変」）。
 * `edge.atGradeShare`（measure-road-width.mjs）は、地面の道どうしだけで分けた左右の取り分。帯はその取り分どおりに置く。
 *
 * 区境から先の玉川通りそのものは、帯でなく区域の面（build-runtime-2025-road-area.mjs）で描き、帯はその下で外れる。
 */
const atGradeBand = (edge) => {
  const share = edge.atGradeShare;
  const tunnel = edge.attributes.tunnel && edge.attributes.tunnel !== "no";
  if (!share || tunnel) return null;
  const round = (v) => Math.round(v * 100) / 100;
  const total = share.leftM + share.rightM;
  if (total <= (typeof edge.widthM === "number" ? edge.widthM : 0) + 0.5 && Math.abs(share.leftM - share.rightM) < 1) return null;
  return { widthM: round(total), lateralOffsetM: round((share.leftM - share.rightM) / 2), widthBasis: "plateau-surface-at-grade-share" };
};

const roads = [];
const excludedKinds = new Map();
for (const edge of graph.edges) {
  if (!CARRIAGEWAY_KINDS.has(edge.osmKind)) {
    excludedKinds.set(edge.osmKind, (excludedKinds.get(edge.osmKind) ?? 0) + 1);
    continue;
  }
  const measured = typeof edge.widthM === "number" && edge.widthBasis === "median-of-perpendicular-plateau-surface-crossings";
  const band = atGradeBand(edge);
  const widthM = band?.widthM ?? (typeof edge.widthM === "number" ? edge.widthM : DECLARED_MINOR_WIDTH_M);
  roads.push({
    id: edge.id,
    startNode: edge.startNode,
    endNode: edge.endNode,
    polyline: edge.polyline,
    widthM,
    lateralOffsetM: band && band.lateralOffsetM !== 0 ? band.lateralOffsetM : undefined,
    widthBasis: band?.widthBasis ?? (measured ? "plateau-surface-measured" : (edge.widthBasis ?? "declared")),
    // 2025 has no reconstruction question to answer, so there is no `level`
    // here. Its absence is the point: nothing in this file is a reconstruction.
    name: edge.attributes.name ?? null,
    ref: edge.attributes.ref ?? null,
    osmKind: edge.osmKind,
    oneway: edge.attributes.oneway === "yes" ? true : undefined,
    lanes: edge.attributes.lanes ? Number(edge.attributes.lanes) : undefined,
    // 高さの層。OSMの `layer` は「どの道が上でどの道が下か」だけを
    // 言う相対値で、メートルではない。ここでは値をそのまま運び、何メートルへ
    // 持ち上げるかは runtime が別に持つ測定値で決める。
    //
    // これが無かったので、首都高速3号渋谷線が**地面に描かれていた**。玉川通り
    // の上を通る高架が路面と同じ高さの帯になり、しかもPLATEAUのbrid（route
    // 0–939 m）と二重になっていた。
    layer: edge.attributes.layer ? Number(edge.attributes.layer) : undefined,
    bridge: edge.attributes.bridge && edge.attributes.bridge !== "no" ? true : undefined,
    // トンネル。地下を通る道が地表に描かれていた。判別の鍵は
    // `layer` ではなく `tunnel` である——実測すると、トンネル46本のうち**20本は
    // layer が0以上**（何かの下をくぐるのではなく、単に地下にある）で、
    // layer<0 の31本のうちトンネルは26本しかない。層の数だけで決めると両側で
    // 取りこぼす。
    tunnel: edge.attributes.tunnel && edge.attributes.tunnel !== "no" ? true : undefined,
  });
}

// ---- 高架（2026-10-07改訂） ----
//
// OSMの `layer` は相対的な上下関係しか言わない。描き分けは3つ：
//
//   1. 首都高（motorway / motorway_link）でPLATEAUのbrid床面の上にある部分
//      → 描かない。bridが実測で描く。
//   2. 首都高でbrid床面の外にある部分 → 桁を起こして描く。高さと縁は点群（東京都 区部点群データ
//      2024年度）で測り、測れない所だけ外挿する（2026-11-25、下の「点群で測った床の上の面」）。
//      屋根の中を通る道（tunnel、大橋JCT のループ）は描かない。
//   3. 首都高でない `layer>0`（目黒川の橋、立体交差の取付けなど）→ 地面の道と
//      して描く。6.5 mへ持ち上げていたが、それは首都高の床面高であって、
//      川を渡る生活道路の高さではない。
//
// 1と2の境は**bridの床面そのもの**で決める。以前は道路1本の中点の距離程が
// 939 m（区境）より手前かどうかで丸ごと振り分けていたため、区境をまたぐ道路
// （w203832852-1、w254992124-2：x −923／−864 まで延びる）が全部「bridが描く」
// 側へ入り、bridの終わる x≈−630 からの約260–290 mに高架が無かった（2026-10-07
// レビュー）。
const MEASURED_DECK_ABOVE_TERRAIN_M = 6.5;
const deckHeightFor = (layer) => MEASURED_DECK_ABOVE_TERRAIN_M + Math.max(0, layer - 3) * 3;

/** 外挿した桁の縦断を均す窓（片側）。地形の凹凸を高架が拾わないように。 */
const DECK_SMOOTH_HALF_WINDOW_M = 40;
/** brid の端の床面高から、外挿の高さへ戻りきるまでの長さ。 */
const DECK_ANCHOR_BLEND_M = 150;
const DECK_SAMPLE_M = 2;
/**
 * 網を均す長さ。錨の効きも、目標（均した地形＋床面高）からのずれの均しも
 * この程度になる。150 mでは坂に追従できず、池尻寄りで桁が地形の10 m下へ
 * 潜った。首都高のランプの勾配（数%）で6.5 mを降りる長さに合わせた。
 */
const DECK_SMOOTH_LENGTH_M = 70;
/** ランプの錨から網に沿ってこの距離より外では、桁は地形から最低これだけ上。 */
const RAMP_REACH_M = 150;
const MIN_CLEARANCE_M = 4.5;
const DECK_VERTEX_M = 6;

const isMotorway = (road) => road.osmKind === "motorway" || road.osmKind === "motorway_link";

// bridの床面。三角形にして10 mのバケットへ。
// 床面は点群の路面へ動かした写し（scripts/lib/lidar-deck.mjs）。描く側（build-runtime-modern-elevated.mjs）と同じ。
const lidarDeckReader = readLidarDeck(resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json"));
const brid = liftBridRoadSurface(readJson("reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json"), lidarDeckReader);
const floorBuckets = new Map();
const ceilingBuckets = new Map();
let floorTriangleCount = 0;
for (const bridge of brid.bridges) {
  for (const surface of bridge.surfaces) {
    if (surface.role !== "OuterFloorSurface" && surface.role !== "OuterCeilingSurface") continue;
    const buckets = surface.role === "OuterFloorSurface" ? floorBuckets : ceilingBuckets;
    for (const polygon of surface.polygons) {
      const ring = polygon.points.slice(0, -1);
      for (let i = 1; i + 1 < ring.length; i += 1) {
        const tri = [ring[0], ring[i], ring[i + 1]];
        if (surface.role === "OuterFloorSurface") floorTriangleCount += 1;
        const xs = tri.map((p) => p[0]); const zs = tri.map((p) => p[2]);
        for (let bx = Math.floor(Math.min(...xs) / 10); bx <= Math.floor(Math.max(...xs) / 10); bx += 1) {
          for (let bz = Math.floor(Math.min(...zs) / 10); bz <= Math.floor(Math.max(...zs) / 10); bz += 1) {
            const key = `${bx},${bz}`;
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(tri);
          }
        }
      }
    }
  }
}
/** (x,z) の真上にあるbrid床面の高さ。無ければnull。いくつもあれば一番高いもの。 */
function bridFloorAt(x, z) { return bridSurfaceAt(floorBuckets, x, z); }
/** (x,z) の真上にあるbridの下面の高さ。無ければnull。 */
function bridCeilingAt(x, z) { return bridSurfaceAt(ceilingBuckets, x, z); }
/** (x,z) の真上にあるbridの下面のうち、いちばん低いもの（下から見上げて最初に当たる面）。無ければnull。 */
function bridLowestCeilingAt(x, z) { return bridSurfaceAt(ceilingBuckets, x, z, true); }
function bridSurfaceAt(buckets, x, z, lowest = false) {
  let best = null;
  for (const [a, b, c] of buckets.get(`${Math.floor(x / 10)},${Math.floor(z / 10)}`) ?? []) {
    const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(det) < 1e-9) continue;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
    if (best === null || (lowest ? y < best : y > best)) best = y;
  }
  return best;
}
/** OSMの中心線はbrid床面の縁から少しずれる。その分だけ見る範囲を広げる。 */
const COVER_PROBE_M = 1.5;
function bridFloorNear(x, z) {
  const here = bridFloorAt(x, z);
  if (here !== null) return here;
  for (const [dx, dz] of [[COVER_PROBE_M, 0], [-COVER_PROBE_M, 0], [0, COVER_PROBE_M], [0, -COVER_PROBE_M]]) {
    const y = bridFloorAt(x + dx, z + dz);
    if (y !== null) return y;
  }
  return null;
}

const corridorGrid = readJson("../../public/tamaden-1969/corridor-runtime-v1.json").heightGrid;
function terrainAt(x, z) {
  const fx = (x - corridorGrid.originX) / corridorGrid.stepM;
  const fz = (z - corridorGrid.originZ) / corridorGrid.stepM;
  const i = Math.floor(fx); const j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= corridorGrid.cols - 1 || j >= corridorGrid.rows - 1) return null;
  const at = (a, b) => corridorGrid.heightsM[b * corridorGrid.cols + a];
  const h = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
  if (h.some((v) => v === null)) return null;
  const tx = fx - i; const tz = fz - j;
  return (h[0] * (1 - tx) + h[1] * tx) * (1 - tz) + (h[2] * (1 - tx) + h[3] * tx) * tz;
}

/** 中心線を等間隔に取り直す。[x, z, s]（sは始点からの長さ）。 */
function resample(polyline, stepM) {
  const out = [[polyline[0][0], polyline[0][1], 0]];
  let s = 0;
  for (let i = 0; i + 1 < polyline.length; i += 1) {
    const [ax, az] = polyline[i]; const [bx, bz] = polyline[i + 1];
    const length = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(length / stepM));
    for (let k = 1; k <= n; k += 1) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, s + (length * k) / n]);
    s += length;
  }
  return out;
}

// 地面の道（とトンネル）が使う節点。首都高のランプがここへ降りてくる端は、
// 床面高ではなく地面へ錨を下ろす——渋谷入口・池尻入口・大橋JCTのループは、
// layer が3でも端は地上かトンネルの口にある。
//
// 出入口の取付（2026-11-26）。OSM は、池尻入口・三軒茶屋出口などの「地面から高架へ上がる区間」を、
// layer も bridge も無い motorway_link にしている（橋ではなく擁壁の坂なので）。これを地面の道として
// 描いていたので、坂が無く、高架の端（池尻入口で地面から 4.7 m）が宙で切れていた。layer の無い
// motorway_link のうち、layer が 1 以上の首都高とつながる物を「取付」とし、つながる先の layer を持たせて
// 床を起こす側へ回す。高さは点群の低い面（lidar の lowHeightsCm）で測る。
const elevatedNodeLayer = new Map();
for (const road of roads) {
  if (!(road.layer > 0) || !isMotorway(road)) continue;
  for (const node of [road.startNode, road.endNode]) if (node) elevatedNodeLayer.set(node, Math.max(elevatedNodeLayer.get(node) ?? 0, road.layer));
}
for (const road of roads) {
  if (road.osmKind !== "motorway_link" || road.layer !== undefined || road.tunnel) continue;
  const atEnd = elevatedNodeLayer.get(road.endNode); const atStart = elevatedNodeLayer.get(road.startNode);
  if (atEnd === undefined && atStart === undefined) continue;
  // 地面の側の端。両端が高架につながる物は取付ではない。
  if (atEnd !== undefined && atStart !== undefined) continue;
  road.approach = { groundEnd: atEnd !== undefined ? "start" : "end" };
  road.layer = atEnd ?? atStart;
}
const groundNodes = new Set();
for (const road of roads) {
  if (road.layer > 0 && isMotorway(road)) continue;
  if (road.startNode) groundNodes.add(road.startNode);
  if (road.endNode) groundNodes.add(road.endNode);
}
/** 地面の道の路面の持ち上げ（runtime の buildRoadGeometries と同じ0.17 m）。 */
const GROUND_ROAD_LIFT_M = 0.17;

// ---- 点群で測った床の上の面（2026-11-25） ----
//
// brid の無い所の床の高さは、brid で測った「地面から6.5 m」を地形に沿って延ばした値だった。
// 実物は大坂を下る地面に付き合わず、標高 41〜46 m をほぼ水平に進むので、route 1000 m で約4.6 m、
// 1300 m で約10 m、1450 m で約20 m 低かった。東京都の区部点群（2024年度、航空レーザ）で床の上の面を
// 測り（scripts/measure-expressway-deck-lidar.py）、測れた点はその高さに固定する。
//
// 航空レーザは上からしか見えない。次の点は測った値を使わず、これまでどおり網で均す：
//   - トンネル（大橋JCT のループは屋根の下）
//   - 層（OSM の layer）がもっと高い首都高の床に覆われる点（上の床を拾う）
//   - brid の床面に載る点から LIDAR_BLEND_FROM_BRID_M 以内（継ぎ目は brid の実測に合わせる）
const lidarDeck = lidarDeckReader.doc;
const lidarAt = lidarDeckReader.at;
const median = (values) => { const v = [...values].sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : null; };
/** 中心線のまわり半径 1.5 m の升の中央値。車1台ぶんの升に引かれない。 */
const lidarSurfaceAt = (x, z) => lidarDeckReader.surfaceAt(x, z, 1.5);
const UPPER_DECK_NEAR_M = 9;
const UPPER_DECK_MARGIN_M = 0.5;
const LIDAR_BLEND_FROM_BRID_M = 60;
const LIDAR_SOFT_NEAR_GAP_M = 50;
/** 中心線に沿って均す窓（片側）。車の屋根と継ぎ目の段を落とす。 */
const LIDAR_MEDIAN_HALF_M = 10;
const LIDAR_MEAN_HALF_M = 6;
/** 首都高のランプの勾配の上限（道路構造令の特例値でも 10% 程度）より急なら測り違い。 */
const LIDAR_MAX_GRADE = 0.1;
/** 縁を探す：中心から LIDAR_EDGE_STEP_M ずつ外へ、直前の高さから LIDAR_EDGE_JUMP_M 以内で続くかぎり床。 */
const LIDAR_EDGE_STEP_M = 0.25;
const LIDAR_EDGE_JUMP_M = 0.4;
const LIDAR_EDGE_MAX_M = 14;
const LIDAR_WALL_BAND_M = 1.25;
/** 中央分離帯の壁の幅の上限と、向こうの路面が戻ったと見る高さの差。 */
const LIDAR_MEDIAN_SPAN_M = 2.0;
const LIDAR_MEDIAN_RETURN_M = 0.3;
/** 中央の壁の天端を測る帯（壁の真ん中から片側）。 */
const LIDAR_MEDIAN_BAND_M = 0.6;
const LIDAR_WALL_MAX_M = 3.6;
/** 測れた縁の壁の高さ（全部の道）。測れない頂点の壁は、この中央値にする。 */
const measuredWalls = [];
const LIDAR_EDGE_MIN_M = 1.5;
/** 取付の坂の面を拾う半径。OSM の中心線は実物の坂から 3 m ほど外れる所があり、点群は上の本線に隠れてまばら。 */
const APPROACH_PROBE_M = 5;
/** 地形からこれ以上高い升を坂の面と見る。これより低い所は地面の道のまま。 */
const APPROACH_MIN_RISE_M = 0.4;
const APPROACH_MIN_CELLS = 4;
const APPROACH_MIN_TOP_RISE_M = 1.5;
/** 取付の床は地面からこれより上には無い（measure-expressway-deck-lidar.py の APPROACH_MAX_ABOVE_STREET_M と同じ）。 */
const APPROACH_MAX_ABOVE_GROUND_M = 7.5;
const APPROACH_FOOT_FIT_M = 30;
/**
 * 取付の道を、地面の道のままの部分（groundRoad）と、坂として起こす部分（road・samples）に分ける。
 * 坂が測れなければ null（地面の道のまま）。
 */
function splitApproach(road, allSamples) {
  // 地面の側を先頭にそろえる。
  const samples = road.approach.groundEnd === "start" ? allSamples : [...allSamples].reverse();
  const cell = lidarDeck.grid.cellM;
  const status = samples.map((sample) => {
    if (sample.ground === null) return null;
    const risen = []; let cells = 0;
    for (let dx = -APPROACH_PROBE_M; dx <= APPROACH_PROBE_M; dx += cell) {
      for (let dz = -APPROACH_PROBE_M; dz <= APPROACH_PROBE_M; dz += cell) {
        if (dx * dx + dz * dz > APPROACH_PROBE_M * APPROACH_PROBE_M) continue;
        const h = lidarDeckReader.lowAt(sample.x + dx, sample.z + dz);
        if (h === null) continue;
        cells += 1;
        if (h >= sample.ground + APPROACH_MIN_RISE_M) risen.push(h);
      }
    }
    if (risen.length >= APPROACH_MIN_CELLS) return median(risen);
    return cells >= APPROACH_MIN_CELLS ? "grade" : null;
  });
  const firstRisen = status.findIndex((value) => typeof value === "number");
  if (firstRisen < 0) return null;
  // 坂の高さが APPROACH_MIN_TOP_RISE_M に届かない取付は、地面の道と区別がつかない（点群と地形の差、車の屋根）。
  const rises = status.map((value, i) => (typeof value === "number" ? value - samples[i].ground : null)).filter((v) => v !== null);
  if (Math.max(...rises) < APPROACH_MIN_TOP_RISE_M) return null;
  // 坂の足もと。測れた坂の面の下の方（APPROACH_FOOT_FIT_M ぶん）に直線を当て、地面の道の高さに届く所。
  // 足もとは上の本線に隠れて測れないことが多い（池尻入口は坂の始まりから約 10 m が見えない）。
  // 最初に坂の面が測れた点より先へは置かない。
  let foot = 0;
  {
    const fit = [];
    for (let i = firstRisen; i < samples.length && samples[i].s - samples[firstRisen].s <= APPROACH_FOOT_FIT_M; i += 1) {
      if (typeof status[i] === "number") fit.push([Math.abs(samples[i].s - samples[0].s), status[i]]);
    }
    const n = fit.length; const ms = fit.reduce((a, c) => a + c[0], 0) / n; const mh = fit.reduce((a, c) => a + c[1], 0) / n;
    const slope = fit.reduce((a, c) => a + (c[0] - ms) * (c[1] - mh), 0) / (fit.reduce((a, c) => a + (c[0] - ms) ** 2, 0) || 1);
    const groundLevel = samples[firstRisen].ground + GROUND_ROAD_LIFT_M;
    if (n >= 3 && slope > 0.01) {
      const at = ms - (mh - groundLevel) / slope;
      for (let i = 0; i < firstRisen; i += 1) if (Math.abs(samples[i].s - samples[0].s) <= at) foot = i;
    } else {
      for (let i = 0; i < firstRisen; i += 1) if (status[i] === "grade") foot = i;
    }
  }
  const raw = status.map((value, i) => (i > foot && typeof value === "number" ? value : null));
  // 道に沿って均す窓は、端では左右同じ長さに縮める。片側だけの窓にすると、坂の端の値が坂の中の側へ寄る。
  const windowed = (values, halfM, reduce) => samples.map((sample, i) => {
    if (values[i] === null) return null;
    const half = Math.max(DECK_SAMPLE_M, Math.min(halfM, Math.abs(sample.s - samples[foot].s), Math.abs(samples.at(-1).s - sample.s)));
    const near = [];
    for (let j = 0; j < samples.length; j += 1) if (values[j] !== null && Math.abs(samples[j].s - sample.s) <= half) near.push(values[j]);
    return reduce(near);
  });
  const surface = windowed(windowed(raw, LIDAR_MEDIAN_HALF_M, median), LIDAR_MEAN_HALF_M, (v) => v.reduce((a, c) => a + c, 0) / v.length);
  // 取付は一方向の坂。高架の側から足もとへ下りるあいだに上がり直す値（車の屋根、隣の物）は、その先の低い値で切る。
  {
    let cap = Infinity;
    for (let i = samples.length - 1; i > foot; i -= 1) {
      if (surface[i] === null) continue;
      cap = Math.min(cap, surface[i]);
      surface[i] = cap;
    }
  }
  samples.forEach((sample, i) => {
    // brid の床面に載る点は brid に任せる。
    sample.lidar = sample.floor === null ? surface[i] : null;
    sample.edge = null; sample.walls = null;
    sample.foot = i === foot;
  });
  console.log(`approach ${road.id} ${road.name}: 坂の高さ ${Math.max(...rises).toFixed(2)} m, 足もと ${Math.abs(samples[foot].s - samples[0].s).toFixed(0)} m, 長さ ${Math.abs(samples.at(-1).s - samples[0].s).toFixed(0)} m`);
  const up = samples.slice(foot);
  const down = samples.slice(0, foot + 1);
  const ordered = (list) => (road.approach.groundEnd === "start" ? list : [...list].reverse());
  const groundEndIsStart = road.approach.groundEnd === "start";
  const groundRoad = down.length >= 2 ? {
    ...road,
    id: `${road.id}~g`,
    osmEdgeId: road.id,
    layer: undefined,
    approach: undefined,
    startNode: groundEndIsStart ? road.startNode : undefined,
    endNode: groundEndIsStart ? undefined : road.endNode,
    polyline: ordered(down).map((sample) => [Math.round(sample.x * 100) / 100, Math.round(sample.z * 100) / 100]),
  } : null;
  const upRoad = {
    ...road,
    startNode: groundEndIsStart ? (groundRoad ? undefined : road.startNode) : road.startNode,
    endNode: groundEndIsStart ? road.endNode : (groundRoad ? undefined : road.endNode),
  };
  return { groundRoad, road: upRoad, samples: ordered(up) };
}

// 取付かどうかを先に決める。坂が測れず地面の道に戻る物は、高架の側の節点も「地面の道の節点」に戻す
// （つながる高架の端が地面へ錨を下ろす）。坂になる物の高架の側の節点は approachJoints。
const approachParts = new Map();
let approachAtGrade = 0;
const approachJoints = new Set();
for (const road of roads) {
  if (!road.approach) continue;
  const samples = resample(road.polyline, DECK_SAMPLE_M).map(([x, z, s]) => ({ x, z, s, floor: bridFloorNear(x, z), ground: terrainAt(x, z) }));
  // 取付の上をまたぐ本線の brid の床面を、取付の床面と取り違えない（三軒茶屋出口は本線の真下を下りる）。
  for (const sample of samples) if (sample.floor !== null && sample.ground !== null && sample.floor - sample.ground > APPROACH_MAX_ABOVE_GROUND_M) sample.floor = null;
  const part = splitApproach(road, samples);
  if (part) {
    approachParts.set(road, part);
    approachJoints.add(road.approach.groundEnd === "start" ? road.endNode : road.startNode);
    continue;
  }
  road.layer = undefined; road.approach = undefined;
  approachAtGrade += 1;
  groundNodes.add(road.startNode); groundNodes.add(road.endNode);
}
// 首都高の中心線の点（2 m ごと）を10 m の升に入れておく。上の層の有無と、隣の車道との分け目に使う。
/** 点群の床の高さ − brid の床面（同じ点で両方ある所）。測り方の確かめ。 */
const lidarVsBrid = [];
const motorwayPoints = new Map();
for (const road of roads) {
  // 取付は入れない。本線の床の下を通るので、本線の縁を「隣の車道との分け目」で切ってはいけない。
  if (!(road.layer > 0) || !isMotorway(road) || road.approach) continue;
  for (const [x, z] of resample(road.polyline, DECK_SAMPLE_M)) {
    const key = `${Math.floor(x / 10)},${Math.floor(z / 10)}`;
    if (!motorwayPoints.has(key)) motorwayPoints.set(key, []);
    motorwayPoints.get(key).push({ x, z, road });
  }
}
function motorwayPointsNear(x, z, radiusM) {
  const out = [];
  const reach = Math.ceil(radiusM / 10);
  for (let bx = Math.floor(x / 10) - reach; bx <= Math.floor(x / 10) + reach; bx += 1) {
    for (let bz = Math.floor(z / 10) - reach; bz <= Math.floor(z / 10) + reach; bz += 1) {
      for (const point of motorwayPoints.get(`${bx},${bz}`) ?? []) {
        if (Math.hypot(point.x - x, point.z - z) <= radiusM) out.push(point);
      }
    }
  }
  return out;
}
/**
 * 道1本の点に、点群の床の高さ（lidar）と左右の縁までの距離（edge）を付ける。
 * 左は進む向きの (-tz, tx) の側（buildDeckGirderGeometry の l と同じ）。
 */
function measureLidar(road, samples) {
  for (const sample of samples) {
    if (sample.floor === null || road.tunnel) continue;
    const h = lidarSurfaceAt(sample.x, sample.z);
    if (h !== null && Math.abs(h - sample.floor) < 3) lidarVsBrid.push(h - sample.floor);
  }
  // brid の床面に載る点も、縁と壁を測るために測る（高さは brid の床面を使い、点群の値は使わない）。
  const trusted = samples.map((sample) => {
    if (road.tunnel) return false;
    // 上の床に覆われている点だけ外す。覆われているかは、上の道の中心線からその道の幅の半分 + UPPER_DECK_MARGIN_M
    // 以内かで見る。中心線から 9 m 以内を一律に外していたので、上の床（幅 7〜8 m）の脇で覆われていない下の床まで
    // 測らず、前後から均した高さが点群より 1.6 m 高くなり、隣の床とのすき間も閉じなかった（route 1650 m、
    // 路上から見上げると真ん中に空が見えた、作者 2026-11-26）。
    return !motorwayPointsNear(sample.x, sample.z, UPPER_DECK_NEAR_M).some((point) => point.road.layer > road.layer
      && Math.hypot(point.x - sample.x, point.z - sample.z) <= point.road.widthM / 2 + UPPER_DECK_MARGIN_M);
  });
  const raw = samples.map((sample, i) => (trusted[i] ? lidarSurfaceAt(sample.x, sample.z) : null));
  const windowed = (values, halfM, reduce) => samples.map((sample, i) => {
    if (values[i] === null) return null;
    const near = [];
    for (let j = 0; j < samples.length; j += 1) if (values[j] !== null && Math.abs(samples[j].s - sample.s) <= halfM) near.push(values[j]);
    return reduce(near);
  });
  const mean = (values) => values.reduce((sum, v) => sum + v, 0) / values.length;
  const surface = windowed(windowed(raw, LIDAR_MEDIAN_HALF_M, median), LIDAR_MEAN_HALF_M, mean);
  // 均したあとも LIDAR_MAX_GRADE より急な所は、床の上の面ではなく、またぐ床の縁を拾っている。前後 LIDAR_MEAN_HALF_M を捨てる。
  const steep = new Set();
  for (let i = 1; i < samples.length; i += 1) {
    if (surface[i] === null || surface[i - 1] === null) continue;
    if (Math.abs(surface[i] - surface[i - 1]) / Math.max(0.5, samples[i].s - samples[i - 1].s) > LIDAR_MAX_GRADE) steep.add(i);
  }
  for (const i of steep) for (let j = 0; j < samples.length; j += 1) if (Math.abs(samples[j].s - samples[i].s) <= LIDAR_MEAN_HALF_M + DECK_SAMPLE_M) surface[j] = null;
  const edgeRaw = samples.map((sample, i) => {
    if (surface[i] === null) return null;
    const before = samples[Math.max(0, i - 1)]; const after = samples[Math.min(samples.length - 1, i + 1)];
    const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    const ox = -(after.z - before.z) / length; const oz = (after.x - before.x) / length;
    const others = motorwayPointsNear(sample.x, sample.z, 2 * LIDAR_EDGE_MAX_M).filter((point) => point.road !== road && point.road.osmEdgeId !== road.id);
    // 返すのは [縁までの距離, 中央の縁か]。中央の縁は、上り・下りが1枚の床を分け合う所（中央分離帯）。
    return [1, -1].map((side) => {
      let last = surface[i]; let reach = 0;
      for (let t = LIDAR_EDGE_STEP_M; t <= LIDAR_EDGE_MAX_M; t += LIDAR_EDGE_STEP_M) {
        const x = sample.x + ox * side * t; const z = sample.z + oz * side * t;
        // 隣の車道の中心線の方が近くなったら、そこから先は隣の車道の床。縁はその真ん中。
        if (others.some((point) => Math.hypot(point.x - x, point.z - z) <= t)) return [reach, true];
        const h = lidarAt(x, z);
        if (h === null || Math.abs(h - last) > LIDAR_EDGE_JUMP_M) {
          // 段の先 LIDAR_MEDIAN_SPAN_M までに同じ高さの路面が戻るなら、それは中央分離帯の壁で、向こうは
          // 隣の車道の床。縁を壁の真ん中まで延ばす。壁の手前で止めると、上り・下りの壁が2枚、間をあけて
          // 立ち、その間が暗い溝や下まで抜けるすき間に見えた（作者 2026-11-25、route 約900 m の継ぎ目）。
          if (h !== null || others.length) {
            for (let u = t + LIDAR_EDGE_STEP_M; u <= t + LIDAR_MEDIAN_SPAN_M; u += LIDAR_EDGE_STEP_M) {
              const h2 = lidarAt(sample.x + ox * side * u, sample.z + oz * side * u);
              if (h2 !== null && Math.abs(h2 - last) <= LIDAR_MEDIAN_RETURN_M) return [(t + u) / 2 - LIDAR_EDGE_STEP_M, true];
            }
          }
          break;
        }
        last = last * 0.7 + h * 0.3;
        reach = t;
      }
      return [reach, false];
    });
  });
  const edge = [0, 1].map((k) => windowed(edgeRaw.map((e) => (e ? e[k][0] : null)), LIDAR_MEDIAN_HALF_M, median));
  // 中央の縁かどうかは、前後 LIDAR_MEDIAN_HALF_M の多数決。
  const medianSide = [0, 1].map((k) => windowed(edgeRaw.map((e) => (e ? (e[k][1] ? 1 : 0) : null)), LIDAR_MEDIAN_HALF_M, (v) => (v.reduce((a, c) => a + c, 0) * 2 > v.length ? 1 : 0)));
  // 縁の壁（高欄・遮音壁）の天端：縁から外へ LIDAR_WALL_BAND_M の帯の、升の高い方の値の最大 − 床の上の面。
  // 点群では約1 m（高欄）と約3 m（遮音壁）に分かれ、1つの値では表せない（2026-11-25）。
  const wallRaw = samples.map((sample, i) => {
    if (surface[i] === null || edge[0][i] === null || edge[1][i] === null) return null;
    const before = samples[Math.max(0, i - 1)]; const after = samples[Math.min(samples.length - 1, i + 1)];
    const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    const ox = -(after.z - before.z) / length; const oz = (after.x - before.x) / length;
    return [[1, edge[0][i], medianSide[0][i]], [-1, edge[1][i], medianSide[1][i]]].map(([side, reach, isMedian]) => {
      let top = null;
      // 外の縁は縁の外の帯、中央の縁は縁（壁の真ん中）の前後の帯で、壁の天端を測る。
      const [from, to] = isMedian ? [reach - LIDAR_MEDIAN_BAND_M, reach + LIDAR_MEDIAN_BAND_M] : [reach + LIDAR_EDGE_STEP_M, reach + LIDAR_WALL_BAND_M];
      for (let t = Math.max(0, from); t <= to; t += LIDAR_EDGE_STEP_M) {
        const h = lidarDeckReader.topAt(sample.x + ox * side * t, sample.z + oz * side * t);
        if (h !== null && (top === null || h > top)) top = h;
      }
      // 壁は約1 m（高欄）か約3 m（遮音壁）。LIDAR_WALL_MAX_M を超えるのは、上を通る別の床や建物の庇を拾った値。
      if (top === null || top - surface[i] > LIDAR_WALL_MAX_M) return null;
      return Math.max(0, top - surface[i]);
    });
  });
  const wall = [0, 1].map((k) => windowed(wallRaw.map((w) => (w ? w[k] : null)), LIDAR_MEDIAN_HALF_M, median));
  // 片側だけ測れなかった頂点は、前後 LIDAR_MEDIAN_HALF_M の測れた値の中央値で埋める（windowed は測れない点を null のままにする）。
  for (const k of [0, 1]) {
    for (let i = 0; i < samples.length; i += 1) {
      if (wall[k][i] !== null || surface[i] === null) continue;
      const near = [];
      for (let j = 0; j < samples.length; j += 1) if (wall[k][j] !== null && Math.abs(samples[j].s - samples[i].s) <= 3 * LIDAR_MEDIAN_HALF_M) near.push(wall[k][j]);
      wall[k][i] = near.length ? median(near) : null;
    }
  }
  samples.forEach((sample, i) => {
    const left = edge[0][i]; const right = edge[1][i];
    const measured = surface[i] !== null && left >= LIDAR_EDGE_MIN_M && right >= LIDAR_EDGE_MIN_M;
    sample.lidar = measured ? surface[i] : null;
    sample.edge = measured ? [left, right] : null;
    sample.walls = measured && wall[0][i] !== null && wall[1][i] !== null ? [wall[0][i], wall[1][i]] : null;
    if (sample.walls) measuredWalls.push(...sample.walls);
    if (sample.floor !== null) {
      // brid の上：縁と壁だけを残し、高さは brid の床面（点群の路面へ動かした物）に任せる。
      sample.parapet = sample.edge && sample.walls ? { edge: sample.edge, walls: sample.walls } : null;
      sample.lidar = null; sample.edge = null; sample.walls = null;
    }
  });
  // 測れない区間の前後 LIDAR_SOFT_NEAR_GAP_M は固定せず、測った高さを目標にして網で均す。測れない区間の両端を
  // 測った高さに固定すると、短い区間に高さの差が集まって急な坂になる（大橋JCT のランプで 30%）。
  for (const [i, sample] of samples.entries()) {
    if (sample.lidar !== null || sample.floor !== null) continue;
    for (const other of samples) if (Math.abs(other.s - samples[i].s) <= LIDAR_SOFT_NEAR_GAP_M) other.lidarFixed = false;
  }
  // brid の床面に載る点の近くは固定しない（継ぎ目は brid に合わせ、その先でなだらかに移る）。
  for (const [i, sample] of samples.entries()) {
    if (sample.floor === null) continue;
    for (const other of samples) if (Math.abs(other.s - samples[i].s) <= LIDAR_BLEND_FROM_BRID_M) other.lidarFixed = false;
  }
}

const pendingPieces = [];
const parapetPieces = [];
const deckStats = { motorwayRoads: 0, lidarFixedPoints: 0, enclosed: 0, lidarVsBridM: null, fullyOnBrid: 0, derivedPieces: 0, derivedLengthM: 0, anchoredEnds: 0, groundedEnds: 0, atGrade: 0, maxGradePercent: 0, solveIterations: null };
const nextRoads = [];
if (approachAtGrade) deckStats.approachAtGrade = approachAtGrade;
for (const sourceRoad of roads) {
  let road = sourceRoad;
  if (!(road.layer > 0)) { nextRoads.push(road); continue; }
  if (!isMotorway(road)) {
    // 3. 首都高でない高さの層は地面の道として描く。
    road.deckSource = "at-grade";
    deckStats.atGrade += 1;
    nextRoads.push(road);
    continue;
  }
  deckStats.motorwayRoads += 1;
  if (road.tunnel) {
    // 屋根と壁の中を通る首都高（大橋JCT のループ）。OSM は layer を正にしているが、外からは見えない。
    // 床だけを空中の帯として描くと、PLATEAU の建物（ループの外郭）の中に帯が浮く。地下のトンネルと同じく描かない。
    road.deckSource = "enclosed";
    deckStats.enclosed += 1;
    nextRoads.push(road);
    continue;
  }
  let samples = resample(road.polyline, DECK_SAMPLE_M).map(([x, z, s]) => ({ x, z, s, floor: bridFloorNear(x, z), ground: terrainAt(x, z) }));
  if (road.approach) {
    const part = approachParts.get(road);
    if (part.groundRoad) nextRoads.push(part.groundRoad);
    road = part.road; samples = part.samples;
    deckStats.approaches = (deckStats.approaches ?? 0) + 1;
  } else {
    measureLidar(road, samples);
    // 取付とつながる端の近くは固定しない。道に沿った窓の中央値は、坂の端では片側だけの窓になり、
    // 坂の上の側へ寄る（9% の坂で約 0.45 m）。取付の側の測った値に合わせて網で均す。
    for (const [end, node] of [[0, road.startNode], [samples.length - 1, road.endNode]]) {
      if (!approachJoints.has(node)) continue;
      for (const sample of samples) if (Math.abs(sample.s - samples[end].s) <= LIDAR_MEDIAN_HALF_M) sample.lidarFixed = false;
    }
  }
  // bridの外にある連続区間。4 m未満の切れ端（床面の継ぎ目）は外挿しない。
  const runs = [];
  for (let i = 0; i < samples.length;) {
    if (samples[i].floor !== null) { i += 1; continue; }
    let j = i;
    while (j + 1 < samples.length && samples[j + 1].floor === null) j += 1;
    if (samples[j].s - samples[i].s >= 4) runs.push([i, j]);
    i = j + 1;
  }
  // brid の上の区間の縁の壁（PLATEAU の高架には路面より上の壁が無い）。点群で縁と壁を測れたひと続き。
  for (let i = 0; i < samples.length;) {
    if (!samples[i].parapet) { i += 1; continue; }
    let j = i;
    while (j + 1 < samples.length && samples[j + 1].parapet) j += 1;
    if (samples[j].s - samples[i].s >= 8) parapetPieces.push({ road, samples, from: i, to: j });
    i = j + 1;
  }
  if (!runs.length) {
    road.deckSource = "plateau-brid";
    deckStats.fullyOnBrid += 1;
    nextRoads.push(road);
    continue;
  }
  // 地形を中心線に沿って均した高さ＋層の床面高が、外挿の目標。
  const smoothGround = samples.map((sample) => {
    let sum = 0; let n = 0;
    for (const other of samples) {
      if (Math.abs(other.s - sample.s) > DECK_SMOOTH_HALF_WINDOW_M || other.ground === null) continue;
      sum += other.ground; n += 1;
    }
    return n ? sum / n : null;
  });
  const target = smoothGround.map((g) => (g === null ? null : g + deckHeightFor(road.layer)));
  // 点群で測れない点（上に別の床がある所、ランプが地面へ降りる所）のうち、同じ道の前後に高さの決まった点
  // （brid の床面・点群・地面へ降りる端）がある点は、その2点を結ぶ直線を目標にする。地形＋6.5 m へ引くと、
  // 測った高い床のあいだで桁がたるむ。
  samples.forEach((sample, index) => { if (sample.lidar !== null) target[index] = sample.lidar; });
  const known = samples.map((sample, index) => {
    if (sample.floor !== null) return sample.floor;
    if (sample.lidar !== null) return sample.lidar;
    const node = index === 0 ? road.startNode : index === samples.length - 1 ? road.endNode : null;
    return (sample.foot || (node && groundNodes.has(node))) && sample.ground !== null ? sample.ground + GROUND_ROAD_LIFT_M : null;
  });
  if (!road.tunnel && samples.some((sample) => sample.lidar !== null)) {
    let before = -1;
    for (let index = 0; index < samples.length; index += 1) {
      if (known[index] !== null) { before = index; continue; }
      let after = index + 1;
      while (after < samples.length && known[after] === null) after += 1;
      if (before >= 0 && after < samples.length) {
        const t = (samples[index].s - samples[before].s) / (samples[after].s - samples[before].s);
        target[index] = known[before] + (known[after] - known[before]) * t;
      } else if (before >= 0 || after < samples.length) {
        // 片側にしか無い端（屋根の中へ入る所）は、最後に決まった高さのまま。
        target[index] = known[before >= 0 ? before : after];
      }
    }
  }
  runs.forEach(([i0, i1], k) => {
    // 継ぎ目を作らないよう、bridの側へ1点ずつ重ねる。そこは床面高で固定。
    const from = Math.max(0, i0 - 1);
    const to = Math.min(samples.length - 1, i1 + 1);
    pendingPieces.push({ road, samples, target, from, to, k, single: runs.length === 1 });
  });
}

// ---- 外挿した首都高の高さを網全体で解く ----
//
// 片ごとに決めると、大橋JCTのように短い片がいくつもつながる所で、隣の片と
// 高さが合わず段になる（最大勾配160%）。そこで全部の片の点を1つの網にし
// （片の端は座標が同じなら同じ点）、錨を固定して、ほかの点は「均した地形＋
// 床面高」に弱く引かれながら隣の点の平均へ寄せる（Jacobi反復）。錨は：
//   - bridの床面に載っている点 → 床面の実測高
//   - 地面の道・トンネルとつながる端 → 地面＋0.17 m
// 錨の効きの長さは `DECK_ANCHOR_BLEND_M` 程度になるよう、引きの強さを決める。
const netIndex = new Map();
const net = []; // { target, fixed, ground, y, neighbours: Set }
// 同じ点にするのは道の端（OSM の節点）だけ。途中の点まで座標でまとめると、下をくぐる道が上の床の高さに
// 引き上げられる（点群で上の床が高くなってから、大橋JCT のトンネルの道が80 m で25 m 上がって下りた）。
const netPoint = (x, z, targetY, fixedY, groundY, interiorOf = null) => {
  const key = `${Math.round(x * 2)},${Math.round(z * 2)}${interiorOf ? `,${interiorOf}` : ""}`;
  let id = netIndex.get(key);
  if (id === undefined) {
    id = net.length;
    netIndex.set(key, id);
    net.push({ target: targetY, fixed: null, ground: groundY, groundAnchor: false, y: targetY, neighbours: new Set() });
  }
  const point = net[id];
  if (point.ground === null && groundY !== null) point.ground = groundY;
  if (point.target === null && targetY !== null) point.target = targetY;
  if (fixedY !== null && fixedY !== undefined) point.fixed = point.fixed === null ? fixedY : Math.max(point.fixed, fixedY);
  return id;
};
for (const piece of pendingPieces) {
  const { road, samples, target, from, to } = piece;
  piece.ids = [];
  for (let index = from; index <= to; index += 1) {
    const sample = samples[index];
    let fixed = sample.floor;
    if (fixed === null && sample.lidar !== null && sample.lidarFixed !== false) { fixed = sample.lidar; deckStats.lidarFixedPoints += 1; }
    const isStart = index === 0; const isEnd = index === samples.length - 1;
    const node = isStart ? road.startNode : isEnd ? road.endNode : null;
    let grounded = false;
    if (sample.foot && sample.ground !== null) fixed = null;
    if (fixed === null && (sample.foot || (node && groundNodes.has(node))) && sample.ground !== null) {
      fixed = sample.ground + GROUND_ROAD_LIFT_M;
      grounded = true;
      deckStats.groundedEnds += 1;
    }
    if (sample.floor !== null) deckStats.anchoredEnds += 1;
    // 取付の足もとは節点ではない。座標が近いだけの別の床の端と同じ点にしない。
    const id = netPoint(sample.x, sample.z, target[index], fixed, sample.ground, sample.foot ? `${road.id}:foot` : isStart || isEnd ? null : road.id);
    if (grounded) net[id].groundAnchor = true;
    piece.ids.push(id);
  }
  for (let k = 1; k < piece.ids.length; k += 1) {
    net[piece.ids[k]].neighbours.add(piece.ids[k - 1]);
    net[piece.ids[k - 1]].neighbours.add(piece.ids[k]);
  }
}
for (const point of net) if (point.target === null) point.target = point.fixed;
// 地面へ降りる錨から網に沿った距離。ここから RAMP_REACH_M の内側だけは、
// 地形から最低 MIN_CLEARANCE_M 上という制約を外す（ランプが降りていく所）。
const rampDistance = net.map((point) => (point.groundAnchor ? 0 : Infinity));
{
  const queue = net.map((_, id) => id).filter((id) => rampDistance[id] === 0);
  while (queue.length) {
    const id = queue.shift();
    for (const n of net[id].neighbours) {
      const d = rampDistance[id] + DECK_SAMPLE_M;
      if (d < rampDistance[n]) { rampDistance[n] = d; queue.push(n); }
    }
  }
}
const PULL = (DECK_SAMPLE_M / DECK_SMOOTH_LENGTH_M) ** 2;
for (const point of net) point.y = point.fixed ?? point.target;
for (let iteration = 0; iteration < 30000; iteration += 1) {
  let change = 0;
  for (const [id, point] of net.entries()) {
    if (point.fixed !== null || point.target === null) continue;
    let sum = PULL * point.target; let weight = PULL;
    for (const n of point.neighbours) { if (net[n].y !== null) { sum += net[n].y; weight += 1; } }
    let y = sum / weight;
    if (point.ground !== null && rampDistance[id] > RAMP_REACH_M) y = Math.max(y, point.ground + MIN_CLEARANCE_M);
    change = Math.max(change, Math.abs(y - point.y));
    point.y = y;
  }
  if (change < 1e-4) { deckStats.solveIterations = iteration + 1; break; }
}

if (lidarVsBrid.length) deckStats.lidarVsBridM = { n: lidarVsBrid.length, median: Math.round(median(lidarVsBrid) * 100) / 100, p10: Math.round([...lidarVsBrid].sort((p, q) => p - q)[Math.floor(lidarVsBrid.length * 0.1)] * 100) / 100, p90: Math.round([...lidarVsBrid].sort((p, q) => p - q)[Math.floor(lidarVsBrid.length * 0.9)] * 100) / 100 };
// 起こした桁の、床の上の面から下面までの深さ。下面はどの資料でも測っていない（航空レーザも PLATEAU も
// 上から見る）。渋谷区の brid の継ぎ目と段にならないよう、点群の路面へ動かした brid の床面と、動かして
// いない brid の下面の差の中央値にする。
const depthsBelowRoad = [];
for (const bridge of brid.bridges) {
  if (!bridge.roadSurface) continue;
  const floorPoints = bridge.surfaces.filter((surface) => surface.role === "OuterFloorSurface").flatMap((surface) => surface.polygons.flatMap((polygon) => polygon.points));
  for (const surface of bridge.surfaces) {
    if (surface.role !== "OuterCeilingSurface") continue;
    for (const polygon of surface.polygons) {
      for (const [x, y, z] of polygon.points) {
        let best = null; let bestD = 3;
        for (const f of floorPoints) { const d = Math.hypot(f[0] - x, f[2] - z); if (d < bestD) { bestD = d; best = f; } }
        if (best) depthsBelowRoad.push(best[1] - y);
      }
    }
  }
}
const DECK_GIRDER = Object.freeze({
  depthM: Math.round(median(depthsBelowRoad) * 100) / 100,
  wallTopM: Math.round(median(measuredWalls) * 100) / 100,
  depthBasis: `点群の路面へ動かした渋谷区の brid の床面 − brid の下面 の中央値（n=${depthsBelowRoad.length}）。下面は測っていない`,
  wallTopBasis: `点群で測れた縁の壁の高さの中央値（n=${measuredWalls.length}）。頂点ごとに測れた所は deckWallsM`,
});
console.log(`derived girder: ${JSON.stringify(DECK_GIRDER)}`);
/** 頂点ごとの値の列の null を、一番近い（同じ距離なら前の）null でない値で埋める。 */
function fillFromNearest(values) {
  return values.map((value, i) => {
    // 写しを返す。同じ配列を何頂点かで共有すると、あとで1頂点の縁を直したとき、ほかの頂点も変わる。
    if (value) return [...value];
    for (let d = 1; d < values.length; d += 1) {
      if (values[i - d]) return [...values[i - d]];
      if (values[i + d]) return [...values[i + d]];
    }
    return value;
  });
}
const emitted = new Set();
for (const piece of pendingPieces) {
  const { road, samples, from, to, k, single, ids } = piece;
  // 頂点は6 mごとと片の両端。
  const polyline = [];
  const profile = [];
  const edges = [];
  const walls = [];
  let last = -Infinity;
  for (let index = from; index <= to; index += 1) {
    const sample = samples[index];
    if (index !== from && index !== to && sample.s - last < DECK_VERTEX_M) continue;
    const y = net[ids[index - from]].y;
    if (y === null || !Number.isFinite(y)) continue;
    polyline.push([Math.round(sample.x * 100) / 100, Math.round(sample.z * 100) / 100]);
    profile.push(Math.round(y * 100) / 100);
    // brid の上にある端の頂点（継ぎ目）は、点群の縁と壁を brid の上の壁（parapet）の側に持っている。
    // それを使わないと、継ぎ目の頂点だけ縁が幅の半分に戻り、床・桁・壁がねじれた（作者 2026-11-25「めくれ」）。
    const edge = sample.edge ?? sample.parapet?.edge ?? null;
    const wall = sample.walls ?? sample.parapet?.walls ?? null;
    edges.push(edge ? edge.map((v) => Math.round(v * 100) / 100) : null);
    walls.push(wall ? wall.map((v) => Math.round(v * 100) / 100) : null);
    last = sample.s;
  }
  if (polyline.length < 2) continue;
  for (let v = 1; v < polyline.length; v += 1) {
    const run = Math.hypot(polyline[v][0] - polyline[v - 1][0], polyline[v][1] - polyline[v - 1][1]);
    if (run > 0.5) deckStats.maxGradePercent = Math.max(deckStats.maxGradePercent, (Math.abs(profile[v] - profile[v - 1]) / run) * 100);
  }
  emitted.add(road);
  deckStats.derivedPieces += 1;
  deckStats.derivedLengthM += samples[to].s - samples[from].s;
  const anchoredEnds = [ids[0], ids[ids.length - 1]].filter((id) => net[id].fixed !== null).length;
  nextRoads.push({
    ...road,
    id: single && from === 0 && to === samples.length - 1 ? road.id : `${road.id}~${k}`,
    // 切り分ける前のOSM辺。1969年editionとの突き合わせ（keptButRejectedFor1969）はこれで引く。
    osmEdgeId: road.id,
    startNode: from === 0 ? road.startNode : undefined,
    endNode: to === samples.length - 1 ? road.endNode : undefined,
    polyline,
    deckSource: "derived-from-osm-layer",
    // 出入口の取付（地面から上がる擁壁の坂）。桁ではなく、側壁を地面まで下ろす（下の deckDepthM）。
    approach: road.approach ? true : undefined,
    deckProfileM: profile,
    // 頂点ごとの、中心線から左右の縁までの距離（m）。点群で測れた頂点だけ。測れない頂点は widthM の半分。
    // 測れない頂点は、同じ床の一番近い測れた頂点の値で埋める（幅の半分に戻すと、そこで縁が折れる）。
    deckEdgesM: edges.some((e) => e) ? fillFromNearest(edges) : undefined,
    deckEdgeBasis: edges.some((e) => e) ? edges.map((e) => (e ? 1 : 0)) : undefined,
    // 頂点ごとの、左右の縁の壁の床からの高さ（m）。点群で測れた頂点だけ。測れない頂点は girder.wallTopM。
    deckWallsM: walls.some((w) => w) ? fillFromNearest(walls) : undefined,
    deckAboveTerrainM: Math.round(deckHeightFor(road.layer) * 100) / 100,
    deckBasis: {
      plan: "osm-copied",
      lidarVertices: edges.filter((e) => e).length,
      height: "点群（東京都 区部点群データ 2024年度）で床の上の面を測れた点はその高さに固定。測れない点（トンネル、上に別の床がある所、brid の継ぎ目の近く）は次のとおり：首都高の外挿区間を1つの網にし、bridの床面高と地面へ降りる端の地面高を錨として固定、ほかは中心線に沿って均した地形＋床面高へ弱く引きながら滑らかにした（外挿）",
      anchoredEnds,
      girder: DECK_GIRDER,
    },
  });
}
// 取付の縁と壁。点群は上の本線に隠れて縁も壁も測れないので、つながる先の高架の、継ぎ目の頂点の値を
// そのまま延ばす（向きは一方通行でそろっている：取付の終点＝高架の始点、またはその逆）。
for (const piece of nextRoads) {
  if (!piece.approach || piece.deckSource !== "derived-from-osm-layer") continue;
  const next = nextRoads.find((road) => road !== piece && road.deckSource === "derived-from-osm-layer" && road.deckEdgesM && piece.endNode && road.startNode === piece.endNode);
  const previous = nextRoads.find((road) => road !== piece && road.deckSource === "derived-from-osm-layer" && road.deckEdgesM && piece.startNode && road.endNode === piece.startNode);
  const joint = next ? { edge: next.deckEdgesM[0], wall: next.deckWallsM?.[0] } : previous ? { edge: previous.deckEdgesM.at(-1), wall: previous.deckWallsM?.at(-1) } : null;
  // つながる先が PLATEAU の brid（縁を持たない）なら、幅の半分。壁は girder.wallTopM。
  const edge = joint?.edge ?? [piece.widthM / 2, piece.widthM / 2];
  piece.deckEdgesM = piece.polyline.map(() => [...edge]);
  piece.deckEdgeBasis = piece.polyline.map(() => 0);
  if (joint?.wall) piece.deckWallsM = piece.polyline.map(() => [...joint.wall]);
  piece.deckBasis = { ...piece.deckBasis, approach: "出入口の取付。高さは点群の低い面（lowHeightsCm）で測れた点に固定し、足もとは地面。縁と壁は点群で測れず、つながる高架の継ぎ目の値を延ばした。側壁は地面まで（OSM で bridge でない＝擁壁の坂）" };
}
// brid の上の縁の壁。床・桁は PLATEAU の高架が描くので、ここは壁だけ（runtime は deckSource で分ける）。
for (const [k, piece] of parapetPieces.entries()) {
  const { road, samples, from, to } = piece;
  const polyline = []; const profile = []; const edges = []; const walls = [];
  let last = -Infinity;
  for (let index = from; index <= to; index += 1) {
    const sample = samples[index];
    if (index !== from && index !== to && sample.s - last < DECK_VERTEX_M) continue;
    polyline.push([Math.round(sample.x * 100) / 100, Math.round(sample.z * 100) / 100]);
    profile.push(Math.round(sample.floor * 100) / 100);
    edges.push(sample.parapet.edge.map((v) => Math.round(v * 100) / 100));
    walls.push(sample.parapet.walls.map((v) => Math.round(v * 100) / 100));
    last = sample.s;
  }
  if (polyline.length < 2) continue;
  deckStats.parapetPieces = (deckStats.parapetPieces ?? 0) + 1;
  nextRoads.push({
    id: `${road.osmEdgeId ?? road.id}~p${k}`,
    osmEdgeId: road.osmEdgeId ?? road.id,
    polyline,
    widthM: road.widthM,
    widthBasis: road.widthBasis,
    name: road.name, ref: road.ref, osmKind: road.osmKind, oneway: road.oneway, lanes: road.lanes, layer: road.layer, bridge: road.bridge,
    deckSource: "plateau-brid-parapet",
    deckProfileM: profile,
    deckEdgesM: edges,
    deckEdgeBasis: edges.map(() => 1),
    deckWallsM: walls,
    deckBasis: { plan: "osm-copied", height: "PLATEAU の brid の床面（点群の路面へ動かした物）", walls: "点群で縁ごとに測った壁の高さ", girder: DECK_GIRDER },
  });
}
// 取付は実物どおり玉川通りの真ん中に立つので、1969年の電車の建築限界と重なる。頂点ごとに、その断面
// （縁から縁、下面から壁の天端。取付は地面から）が建築限界へ入るかを測って持つ。runtime は入る所を、
// 軌道に立つ橋脚と同じく半透明で描く（干渉の policy の phase。作者 2026-11-26）。取付につながる桁の区間
// （三軒茶屋入口の route 2620〜2770 m：路面がレールの 3.5〜8 m 上で、桁の下面が建築限界の中）も同じ。
// 取付だけを測っていたので、ここでは電車が実体の桁の中を通り抜けていた。縁を測れていない床
// （三軒茶屋入口の route 2769〜2827 m、地面から上がる区間。OSM は layer=1 の橋）は、幅の半分ずつで測る。
const setDeckPhase = (road) => {
  const envelope = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json"), "utf8")).envelope;
  const phase = road.polyline.map(([x, z], i) => {
    const [px, pz] = road.polyline[Math.max(0, i - 1)];
    const [nx, nz] = road.polyline[Math.min(road.polyline.length - 1, i + 1)];
    const length = Math.hypot(nx - px, nz - pz) || 1;
    const ox = -(nz - pz) / length; const oz = (nx - px) / length;
    const [left, right] = road.deckEdgesM?.[i] ?? [road.widthM / 2, road.widthM / 2];
    const top = road.deckProfileM[i] + Math.max(...(road.deckWallsM?.[i] ?? [DECK_GIRDER.wallTopM]));
    for (let w = -right; w <= left + 1e-9; w += 0.25) {
      const reference = routeReferenceFor(x + ox * w, z + oz * w);
      if (Math.abs(reference.lateralM) > envelope.halfWidthM) continue;
      const rail = elevationFor(reference.distanceM);
      const ground = terrainAt(x + ox * w, z + oz * w) ?? rail;
      const bottom = road.approach ? ground : Math.max(ground, road.deckProfileM[i] - (road.deckDepthM?.[i] ?? DECK_GIRDER.depthM));
      if (top >= rail && bottom <= rail + envelope.heightM) return 1;
    }
    return 0;
  });
  if (road.approach || phase.some((value) => value)) road.deckPhase = phase;
};
// 向かい合う縁を閉じる。上り・下りが1枚の床を分け合う所（中央分離帯）で、片方の縁が壁の手前で
// 止まると、あいだにすき間が残る（作者 2026-11-25、route 約940 m で約1.4 m）。ほかの床の縁が
// MEDIAN_CLOSE_M 以内に向かい合い、そのあいだに点群の路面がある所は、両方の縁を真ん中まで延ばす。
// あいだが空（点群が地面か何も無い）なら、別々の高架なので閉じない。
{
  const MEDIAN_CLOSE_M = 2.6;
  const MEDIAN_CLOSE_DY_M = 1.5;
  const decksForClosing = nextRoads.filter((road) => road.deckEdgesM && (road.deckSource === "derived-from-osm-layer" || road.deckSource === "plateau-brid-parapet"));
  const normalAt = (polyline, i) => {
    const [px, pz] = polyline[Math.max(0, i - 1)]; const [nx, nz] = polyline[Math.min(polyline.length - 1, i + 1)];
    const length = Math.hypot(nx - px, nz - pz) || 1;
    return [-(nz - pz) / length, (nx - px) / length];
  };
  // 縁の列を整える。点群の縁は頂点ごとに測るので、1頂点だけの揺れ（合流部で 3 ↔ 4.3 m のジグザグ）や、
  // 非常駐車帯の拡幅を6 m おきの頂点で一気に広げた折れが、床・桁・壁の「めくれ」に見えた
  // （作者 2026-11-25）。隣3頂点の中央値で揺れを消し、縁が広がる・狭まる速さを EDGE_TAPER（m/m）までにする。
  const EDGE_TAPER = 0.2;
  for (const road of decksForClosing) {
    const along = [0];
    for (let i = 1; i < road.polyline.length; i += 1) along.push(along[i - 1] + Math.hypot(road.polyline[i][0] - road.polyline[i - 1][0], road.polyline[i][1] - road.polyline[i - 1][1]));
    for (const k of [0, 1]) {
      const raw = road.deckEdgesM.map((edge) => edge[k]);
      const smooth = raw.map((v, i) => (i === 0 || i === raw.length - 1 ? v : [raw[i - 1], v, raw[i + 1]].sort((a, b) => a - b)[1]));
      for (let i = 1; i < smooth.length; i += 1) smooth[i] = Math.min(smooth[i], smooth[i - 1] + EDGE_TAPER * (along[i] - along[i - 1]));
      for (let i = smooth.length - 2; i >= 0; i -= 1) smooth[i] = Math.min(smooth[i], smooth[i + 1] + EDGE_TAPER * (along[i + 1] - along[i]));
      smooth.forEach((v, i) => { road.deckEdgesM[i][k] = Math.round(v * 100) / 100; });
    }
  }
  // 相手の縁は、頂点を結んだ線分として持つ。頂点の点だけで探すと、相手の頂点が前後に約3 m ずれた所
  // （頂点は6 m おき）で、すき間が 0.5 m でも見つからなかった（route 920・1300 m）。
  const edgeSegments = new Map();
  const edgePointOf = (road, i, k) => {
    const [x, z] = road.polyline[i];
    const [ox, oz] = normalAt(road.polyline, i);
    const side = k === 0 ? 1 : -1;
    return [x + ox * side * road.deckEdgesM[i][k], z + oz * side * road.deckEdgesM[i][k], road.deckProfileM[i]];
  };
  for (const road of decksForClosing) {
    for (let i = 0; i + 1 < road.polyline.length; i += 1) {
      for (const k of [0, 1]) {
        const a = edgePointOf(road, i, k); const b = edgePointOf(road, i + 1, k);
        const key = `${Math.floor((a[0] + b[0]) / 20)},${Math.floor((a[1] + b[1]) / 20)}`;
        if (!edgeSegments.has(key)) edgeSegments.set(key, []);
        edgeSegments.get(key).push({ road, a, b });
      }
    }
  }
  const extend = [];
  for (const road of decksForClosing) {
    road.polyline.forEach(([x, z], i) => {
      if (!road.deckEdgeBasis?.[i]) return;
      const [ox, oz] = normalAt(road.polyline, i);
      road.deckEdgesM[i].forEach((reach, k) => {
        const side = k === 0 ? 1 : -1;
        const dx = ox * side; const dz = oz * side;
        const px = x + dx * reach; const pz = z + dz * reach; const py = road.deckProfileM[i];
        let best = null;
        for (let bx = Math.floor(px / 10) - 1; bx <= Math.floor(px / 10) + 1; bx += 1) {
          for (let bz = Math.floor(pz / 10) - 1; bz <= Math.floor(pz / 10) + 1; bz += 1) {
            for (const segment of edgeSegments.get(`${bx},${bz}`) ?? []) {
              if (segment.road === road) continue;
              // 縁から外向きの半直線 p + t·d と、相手の縁の線分 a + u·(b − a) の交点。
              const ex = segment.b[0] - segment.a[0]; const ez = segment.b[1] - segment.a[1];
              const den = dx * ez - dz * ex;
              if (Math.abs(den) < 1e-6) continue;
              const qx = segment.a[0] - px; const qz = segment.a[1] - pz;
              const t = (qx * ez - qz * ex) / den;
              const u = (qx * dz - qz * dx) / den;
              if (u < 0 || u > 1 || t < 0.05 || t > MEDIAN_CLOSE_M) continue;
              const y = segment.a[2] + (segment.b[2] - segment.a[2]) * u;
              // 高さの差は 1.5 m まで。上の床に覆われて測れない床は前後から均した高さで、隣の床と 1 m ほど
              // 食い違うことがある。閉じないと路上から見上げて空が見えるすき間になる（route 1650 m、2026-11-26）。
              if (Math.abs(y - py) > MEDIAN_CLOSE_DY_M) continue;
              if (!best || t < best) best = t;
            }
          }
        }
        if (best === null) return;
        const h = lidarSurfaceAt(px + dx * best / 2, pz + dz * best / 2);
        if (h === null || Math.abs(h - py) > MEDIAN_CLOSE_DY_M) return;
        extend.push({ road, i, k, by: best / 2 });
      });
    });
  }
  for (const { road, i, k, by } of extend) road.deckEdgesM[i][k] = Math.round((road.deckEdgesM[i][k] + by) * 100) / 100;
  // 床の続きを埋める。縁を外へ測るとき、隣の車道の中心線の方が近くなった所で止めるので、ランプが本線に
  // 合わさる・分かれる所では、点群では床が続くのに、模型にはどの床も無い帯が残った（三宿の route 2400 m で
  // 幅 5.2 m、route 2780〜2840 m で幅 4.6 m。運転席から見上げると空が見えた。写真 Commons「三宿交差点
  // 2025年6月1日の東京 202506011121 IMG 3939」では、桁の下は端から端まで閉じている）。縁から外へ
  // LIDAR_EDGE_STEP_M ずつ、点群の升が直前の高さから LIDAR_EDGE_JUMP_M 以内で続くかぎり進む。縁の壁の升
  // （高い）は、LIDAR_MEDIAN_SPAN_M 先までに同じ高さの床が戻れば越える。ほかの床に入ったらそこまで。
  // あいだの帯は、縁の壁が低い方の床が相手の縁まで延びる（高い壁は、そこに実物の壁が立つ）。同じなら真ん中。
  {
    const FILL_MAX_M = 9;
    const FILL_MIN_M = 0.6;
    const derived = decksForClosing.filter((road) => road.deckSource === "derived-from-osm-layer");
    // 床の区間ごとの四角（今の縁で）。
    const deckQuads = () => {
      const out = [];
      for (const road of decksForClosing) {
        for (let i = 0; i + 1 < road.polyline.length; i += 1) {
          const points = [edgePointOf(road, i, 0), edgePointOf(road, i + 1, 0), edgePointOf(road, i + 1, 1), edgePointOf(road, i, 1)];
          out.push({ road, i, points, minX: Math.min(...points.map((p) => p[0])), maxX: Math.max(...points.map((p) => p[0])), minZ: Math.min(...points.map((p) => p[1])), maxZ: Math.max(...points.map((p) => p[1])) });
        }
      }
      return out;
    };
    const quads = deckQuads();
    const insideQuad = (quad, x, z) => {
      if (x < quad.minX || x > quad.maxX || z < quad.minZ || z > quad.maxZ) return false;
      let inside = false;
      for (let a = 0, c = 3; a < 4; c = a, a += 1) {
        const [xa, za] = quad.points[a]; const [xc, zc] = quad.points[c];
        if ((za > z) !== (zc > z) && x < ((xc - xa) * (z - za)) / (zc - za) + xa) inside = !inside;
      }
      return inside;
    };
    const fills = [];
    for (const road of derived) {
      if (road.approach) continue;
      road.polyline.forEach(([x, z], i) => {
        const [ox, oz] = normalAt(road.polyline, i);
        road.deckEdgesM[i].forEach((reach, k) => {
          const side = k === 0 ? 1 : -1;
          const dx = ox * side; const dz = oz * side;
          const px = x + dx * reach; const pz = z + dz * reach;
          let last = road.deckProfileM[i]; let end = 0; let met = null;
          for (let t = LIDAR_EDGE_STEP_M; t <= FILL_MAX_M; t += LIDAR_EDGE_STEP_M) {
            const qx = px + dx * t; const qz = pz + dz * t;
            const hit = quads.find((quad) => quad.road !== road && insideQuad(quad, qx, qz));
            if (hit) { if (Math.abs(hit.road.deckProfileM[hit.i] - road.deckProfileM[i]) <= MEDIAN_CLOSE_DY_M) met = hit; break; }
            const h = lidarDeckReader.at(qx, qz);
            if (h !== null && Math.abs(h - last) <= LIDAR_EDGE_JUMP_M) { last = last * 0.7 + h * 0.3; end = t; continue; }
            if (h === null || h < last) break;
            // 壁の升。先に同じ高さの床が戻るか。
            let back = null;
            for (let u = t + LIDAR_EDGE_STEP_M; u <= t + LIDAR_MEDIAN_SPAN_M && u <= FILL_MAX_M; u += LIDAR_EDGE_STEP_M) {
              const h2 = lidarDeckReader.at(px + dx * u, pz + dz * u);
              if (h2 !== null && Math.abs(h2 - last) <= LIDAR_MEDIAN_RETURN_M) { back = u; break; }
            }
            if (back === null) break;
            t = back; end = back;
          }
          if (met) end += LIDAR_EDGE_STEP_M;
          if (end < FILL_MIN_M) return;
          fills.push({ road, i, k, end, met, wall: road.deckWallsM?.[i]?.[k] ?? 0 });
        });
      });
    }
    for (const fill of fills) {
      const { road, i, k, end, met } = fill;
      let by = end; let dropWall = false;
      if (met) {
        // 相手の、こちらを向いた縁の壁（相手の区間の両端の高い方）。
        const facing = [0, 1].map((side) => {
          const [ex, ez] = edgePointOf(met.road, met.i, side); const [fx, fz] = edgePointOf(road, i, k);
          return { side, d: Math.hypot(ex - fx, ez - fz) };
        }).sort((a, b) => a.d - b.d)[0].side;
        const theirWall = Math.max(met.road.deckWallsM?.[met.i]?.[facing] ?? 0, met.road.deckWallsM?.[met.i + 1]?.[facing] ?? 0);
        const theyFill = fills.some((other) => other.road === met.road && other.met?.road === road && other.k === facing && Math.abs(other.i - met.i) <= 1);
        if (!theyFill || fill.wall + 0.5 < theirWall) { dropWall = true; } else if (theirWall + 0.5 < fill.wall) { by = 0; } else { by = end / 2; }
      }
      if (by <= 0) continue;
      road.deckEdgesM[i][k] = Math.round((road.deckEdgesM[i][k] + by) * 100) / 100;
      if (dropWall && road.deckWallsM?.[i]) road.deckWallsM[i][k] = 0;
    }
    // 道がつながる節点の頂点：延ばす歩みが、つながる相手の床にすぐ入って止まるので、延びない。隣の頂点だけが
    // 延びると、節点へ向かって縁がすぼまり、三角の穴が残る（三宿の route 2398 m、池尻出口が上り線に合わさる所）。
    // 節点でつながる道の、同じ側の縁まで（隣の頂点の縁より外へは出さない）縁を延ばす。
    let jointFills = 0;
    for (const road of derived) {
      if (road.approach) continue;
      for (const [end, neighbour, node] of [[0, 1, road.startNode], [road.polyline.length - 1, road.polyline.length - 2, road.endNode]]) {
        if (!node || neighbour < 0 || neighbour >= road.polyline.length) continue;
        const [x, z] = road.polyline[end];
        const [ox, oz] = normalAt(road.polyline, end);
        for (const k of [0, 1]) {
          const side = k === 0 ? 1 : -1;
          let reach = road.deckEdgesM[end][k];
          for (const other of decksForClosing) {
            if (other === road || (other.startNode !== node && other.endNode !== node)) continue;
            const at = other.startNode === node ? 0 : other.polyline.length - 1;
            if (Math.abs(other.deckProfileM[at] - road.deckProfileM[end]) > MEDIAN_CLOSE_DY_M) continue;
            for (const otherSide of [0, 1]) {
              const [ex, ez] = edgePointOf(other, at, otherSide);
              reach = Math.max(reach, ((ex - x) * ox + (ez - z) * oz) * side);
            }
          }
          const capped = Math.min(reach, road.deckEdgesM[neighbour][k]);
          if (capped > road.deckEdgesM[end][k] + 0.05) { road.deckEdgesM[end][k] = Math.round(capped * 100) / 100; jointFills += 1; }
        }
      }
    }
    console.log(`床の続きを埋めた縁: ${fills.length} 頂点、節点 ${jointFills}`);
    // ほかの床と接している縁（上り・下りのあいだ、ランプが合わさる所）に印を付ける。縁の 0.3 m 外が、高さの近い
    // ほかの床の中にある頂点。描く側は、そこの桁の側面を外から見える側面（明るい板）としては描かない：床どうしの
    // 下面の高さが少し違う所で、明るい側面の切れ端が下面から下へ出て見えた（三宿の route 2400 m）。
    const finalQuads = deckQuads();
    for (const road of derived) {
      if (road.approach) continue;
      const touches = (x, z, y) => finalQuads.some((quad) => quad.road !== road && Math.abs(quad.road.deckProfileM[quad.i] - y) <= MEDIAN_CLOSE_DY_M && insideQuad(quad, x, z));
      const beyond = (i, k) => {
        const [x, z] = road.polyline[i]; const [ox, oz] = normalAt(road.polyline, i);
        const side = k === 0 ? 1 : -1; const reach = road.deckEdgesM[i][k] + 0.3;
        return [x + ox * side * reach, z + oz * side * reach];
      };
      // 区間ごと（頂点 i から i+1）。両端か、区間の真ん中が、ほかの床の中にある縁。最後の頂点は 0。
      const inner = road.polyline.map((_, i) => [0, 1].map((k) => {
        if (i + 1 >= road.polyline.length) return 0;
        const a = beyond(i, k); const b = beyond(i + 1, k);
        const y = (road.deckProfileM[i] + road.deckProfileM[i + 1]) / 2;
        return (touches(a[0], a[1], y) && touches(b[0], b[1], y)) || touches((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, y) ? 1 : 0;
      }));
      if (inner.some((pair) => pair[0] || pair[1])) road.deckEdgeInner = inner;
    }
  }
  // 横の傾き。実物の高架はカーブで横に傾けてある（点群で、幅16 m で約0.5 m）。床を幅の中で平らにして
  // いたので、横に傾いた PLATEAU の路面とつながる継ぎ目で、両端に ±0.3 m の段ができ、路面がめくれて
  // 見えた（作者 2026-11-25）。頂点ごとに、左右の縁から EDGE_RISE_INSET_M 内側の路面の高さ − 中心の高さ
  // （deckEdgeRiseM）を持たせる。brid の床面の上はその床面（点群の路面へ動かした物）、外は点群の升。
  const EDGE_RISE_INSET_M = 0.5;
  const EDGE_RISE_MAX = 0.08;
  /** brid の床面の傾きから点群の傾きへ移る長さ。 */
  const EDGE_RISE_BLEND_M = 30;
  /** 継ぎ目の brid の桁の深さから、標準の深さへ移る長さ。 */
  const DECK_DEPTH_BLEND_M = 60;
  for (const road of decksForClosing) {
    const along = [0];
    for (let i = 1; i < road.polyline.length; i += 1) along.push(along[i - 1] + Math.hypot(road.polyline[i][0] - road.polyline[i - 1][0], road.polyline[i][1] - road.polyline[i - 1][1]));
    // 縁の高さ − 中心の高さを、縁より内側の点で測り、縁まで比例で延ばす。
    const measure = (i, k, heightAt) => {
      const [x, z] = road.polyline[i];
      const [ox, oz] = normalAt(road.polyline, i);
      const side = k === 0 ? 1 : -1;
      const edge = road.deckEdgesM[i][k];
      const centre = heightAt(x, z);
      if (centre === null) return null;
      for (const inset of [EDGE_RISE_INSET_M, 1, 1.5, 2, 3]) {
        const reach = edge - inset;
        if (reach < 1) break;
        const h = heightAt(x + ox * side * reach, z + oz * side * reach);
        if (h !== null && Math.abs(h - centre) < 1) return ((h - centre) * edge) / reach;
      }
      return null;
    };
    // brid の床面の上の頂点（PLATEAU の高架の上の壁と、継ぎ目の頂点）は、描かれている brid の床面に合わせる。
    const onBrid = road.polyline.map(([x, z]) => bridFloorNear(x, z) !== null);
    const bridRise = road.polyline.map((_, i) => (onBrid[i] ? [0, 1].map((k) => measure(i, k, bridFloorAt)) : [null, null]));
    // 外は点群の升。車の屋根を拾うので、道に沿って前後2頂点の中央値。
    const lidarRaw = road.polyline.map((_, i) => [0, 1].map((k) => measure(i, k, (x, z) => lidarSurfaceAt(x, z))));
    const lidarRise = lidarRaw.map((pair, i) => pair.map((value, k) => {
      if (value === null) return null;
      const near = [];
      for (let j = Math.max(0, i - 2); j <= Math.min(lidarRaw.length - 1, i + 2); j += 1) if (lidarRaw[j][k] !== null) near.push(lidarRaw[j][k]);
      const limit = EDGE_RISE_MAX * road.deckEdgesM[i][k];
      return Math.max(-limit, Math.min(limit, median(near)));
    }));
    const rise = road.polyline.map((_, i) => [0, 1].map((k) => {
      if (onBrid[i]) return bridRise[i][k] ?? lidarRise[i][k];
      // 一番近い brid の上の頂点から EDGE_RISE_BLEND_M のあいだは、その頂点の傾きから点群の傾きへ移す。
      let nearest = null;
      for (let j = 0; j < road.polyline.length; j += 1) {
        if (!onBrid[j] || bridRise[j][k] === null) continue;
        const d = Math.abs(along[j] - along[i]);
        if (d <= EDGE_RISE_BLEND_M && (!nearest || d < nearest.d)) nearest = { d, value: bridRise[j][k] };
      }
      const target = lidarRise[i][k];
      if (!nearest) return target;
      const t = nearest.d / EDGE_RISE_BLEND_M;
      return target === null ? nearest.value : nearest.value + (target - nearest.value) * t;
    }));
    const filled = fillFromNearest(rise.map((pair) => (pair[0] === null || pair[1] === null ? null : pair)));
    road.deckEdgeRiseM = filled.map((pair) => (pair ? pair.map((v) => Math.round(v * 100) / 100) : [0, 0]));
    // 桁の深さ（路面から下面まで）。どの資料でも測れていないので、継ぎ目では隣の brid の下面に合わせ、
    // DECK_DEPTH_BLEND_M かけて DECK_GIRDER.depthM へ移す。全体の中央値（2.53 m）だけにしていたので、
    // 継ぎ目の本線の brid（下面が路面から約3.4 m 下）と 1 m 近い段になり、横壁が途切れて見えた（作者 2026-11-26）。
    if (road.deckSource === "derived-from-osm-layer") {
      const bridDepth = road.polyline.map(([x, z], i) => {
        if (!onBrid[i]) return null;
        const ceiling = bridCeilingAt(x, z);
        return ceiling === null ? null : road.deckProfileM[i] - ceiling;
      });
      road.deckDepthM = road.polyline.map((_, i) => {
        let nearest = null;
        for (let j = 0; j < road.polyline.length; j += 1) {
          if (bridDepth[j] === null || bridDepth[j] < 0.3) continue;
          const d = Math.abs(along[j] - along[i]);
          if (d <= DECK_DEPTH_BLEND_M && (!nearest || d < nearest.d)) nearest = { d, value: bridDepth[j] };
        }
        const value = nearest ? nearest.value + (DECK_GIRDER.depthM - nearest.value) * (nearest.d / DECK_DEPTH_BLEND_M) : DECK_GIRDER.depthM;
        return Math.round(value * 100) / 100;
      });
      if (road.deckDepthM.every((v) => v === DECK_GIRDER.depthM)) delete road.deckDepthM;
      // 取付は擁壁の坂。側壁を地面の下まで下ろす（runtime は下面を地面で止める）。
      if (road.approach) {
        road.deckDepthM = road.polyline.map(([x, z], i) => Math.round((road.deckProfileM[i] - (terrainAt(x, z) ?? road.deckProfileM[i]) + 0.5) * 100) / 100);
      }
      setDeckPhase(road);
    }
  }
  for (const road of nextRoads) if (road.deckSource === "derived-from-osm-layer" && road.deckProfileM && !road.deckEdgesM) setDeckPhase(road);
  deckStats.medianEdgesClosed = extend.length;

}
// 外挿できる点が1つも無かった首都高（渋谷駅の東、回廊の地形の外）は、道路
// としては残して描かない。消すと1969年editionとの突き合わせから首都高が減る。
for (const piece of pendingPieces) {
  if (emitted.has(piece.road) || nextRoads.includes(piece.road)) continue;
  piece.road.deckSource = "outside-terrain";
  deckStats.outsideTerrain = (deckStats.outsideTerrain ?? 0) + 1;
  nextRoads.push(piece.road);
}
roads.length = 0;
roads.push(...nextRoads);
const derivedDecks = roads.filter((road) => road.deckSource === "derived-from-osm-layer").length;
const plateauDecks = roads.filter((road) => road.deckSource === "plateau-brid").length;
console.log(`brid floor triangles: ${floorTriangleCount}`);
console.log(`elevated: ${JSON.stringify({ ...deckStats, derivedLengthM: Math.round(deckStats.derivedLengthM), maxGradePercent: Math.round(deckStats.maxGradePercent * 10) / 10 })}`);

const junctions = buildJunctionFaces(roads, graph.nodes);

// What the 1969 build throws away and this one keeps. Reported rather than
// merely implied: it is the evidence that the two editions really do come off
// one pipeline at a declared branch point, and it is the first thing to check
// if someone later suspects the modern world of carrying 1969 assumptions.
const keptButRejectedFor1969 = roads.filter((r) => {
  if (r.deckSource === "plateau-brid-parapet") return false;
  const edge = graph.edges.find((e) => e.id === (r.osmEdgeId ?? r.id));
  return edge && edge.adoption.status === "rejected";
});
const motorway = keptButRejectedFor1969.filter((r) => r.osmKind.startsWith("motorway"));
const namedMotorway = [...new Set(motorway.map((r) => r.name).filter(Boolean))];

const measuredCount = roads.filter((r) => r.widthBasis === "plateau-surface-measured").length;

// ---- 首都高の橋脚（PLATEAU に brid が無い所） ----------------------------------
//
// 柱の位置は道路台帳附図から読んだ値（reference/geospatial-derived/tamaden-expressway-piers-ledger-v1.json）。
// 高さは資料に無いので、柱の真上にある床（OSM から起こした高架）の下面までを柱と梁にする。
//   柱：図の四角の1辺（線の内側）＋線の太さぶん。向きは床の向き。
//   梁：同じ列（道に沿って同じ位置）の柱を結び、載せる床の両方の縁まで伸ばす。丈と奥行きは柱の1辺。
//       池尻大橋駅 北口の写真（Commons、Kansai-good 2019）で、柱の上に、柱と同じほどの丈の鋼の梁が
//       床の縁まで張り出している。先へ向かって薄くなる形は作っていない。
// 床の下面が地面から PIER_MIN_CLEAR_M に届かない床（地面へ降りるランプ）は、その柱が支える床ではない。
// 三軒茶屋（route 3062 m から西）の床は PLATEAU の brid。OSM から起こした床が真上に無い柱は、brid の床を探す
// （下の bridOver）。
// 台帳で pairUnread の柱（同じ列のもう1本を読めていない）は、柱だけを床の下まで立て、梁を床の縁へ伸ばさない
// （相手の柱が分からないまま梁を渡すと、片持ちの長い梁という、資料に無い形を作ることになる）。
const PIER_MIN_CLEAR_M = 4.0;
const PIER_DECK_MARGIN_M = 2.5;
const PIER_BENT_ALONG_M = 2.5;
const PIER_BEAM_LEVEL_M = 1.2;
const PIER_LEG_REACH_M = 12;
const PIER_LEG_MARGIN_M = 5;
const PIER_BEAM_SPAN_MAX_M = 22;
const PIER_LINE_WIDTH_M = 0.1;
/** 梁の張り出しの上限（外の柱の面から）、梁の端を探す刻み、梁の下に要る車の通る高さ（道路構造令の建築限界）。 */
const PIER_CANTILEVER_MAX_M = 11;
const PIER_BEAM_STEP_M = 0.25;
const PIER_ROAD_CLEAR_M = 4.5;
const PIER_LIDAR_CUT_BELOW_M = 1.5;
const PIER_CUT_MIN_M = 3;
// 写真で確かめていない張り出しの限り（作者 2026-11-28 の物差し：2車線の床1枚ぶん約 9 m、柱1本で B×e 約 50 m²）。
const PIER_OVERHANG_UNVERIFIED_M = 9;
const PIER_SINGLE_BE_MAX_M2 = 50;
/** ランプの縁と、あいだを通す柱の面との間。 */
const PIER_RAMP_GAP_M = 0.3;
const PIER_RAMP_MIN_HALF_M = 2;
const PIER_BEAM_SNAP_M = 1.0;
const PIER_SEGMENT_SPAN_M = 1.5;
// 段の付いた梁：上の梁の下面と下の梁の天端の差がこれ未満なら、2本は触れていて1本の段の付いた梁とみる。
const PIER_STEP_TOUCH_M = 0.5;
// 段の付いた梁：切った2本の端を、段の所で重ねて残す長さ（梁の丈ほど）。
const PIER_STEP_LAP_M = 1.0;
// 段の付いた梁：梁の天端が床の下面よりこれ以上高ければ、梁が床の中を通るとみる（床を受けている所の、点群と床の下面の作り値の差より大きく）。
const PIER_STEP_INTRUDE_M = 0.8;
const PIER_SAME_LEVEL_M = 0.5;
// ランプの床を梁に組み込む列（三軒茶屋入口 route 2637・2670・2700 m）。ランプは本線の上り・下りのあいだを、
// 本線の路面より 1〜3 m 低く通る。ランプの下は地面まで抜けていて（Mapillary 198957818709686、2019-04-06、
// 南の歩道から北を見て、柵で囲った置き場の向こうに北側の建物まで見通せる）、地面から立つ壁や盛土ではなく、
// 柱の列で梁が受ける。北の車道から東を見た写真（Mapillary 477910530086283、2018-12-30）では、北の車道の上の
// 梁が真ん中の柱まで来て、柱の頭の先へ同じ高さで続く。梁の下にもう1本の梁は写らない。そこで、この列では
// 梁を上の1本にし、ランプの桁は梁と同じ高さで梁の横へ取り付く（桁の下面＝梁の下面）とする。梁の天端は、
// 本線の梁の天端と、ランプの路面 − PIER_RAMP_SLAB_M の低い方（2700 m だけ、ランプの路面が本線の梁の天端より
// 0.7 m 低いので、そこで梁が下がる）。作者 2026-11-30：段の付く前の形は、梁が真ん中で上下2本になって冗長。
// 上でつなぐ1本の梁で考える。南の車道から 2700 m の列を見た写真（Mapillary 809735006321101、2018-03-10）では、
// 本線の床のすぐ下を梁が1本通り、ランプは鈑桁の側面で受ける。作者 2026-12-01：「上の一本に見える。下は桁の
// 側面自体で支持されている」。ランプの路面は点群で測った高さ。ランプの下の中ほどを見上げた写真は無い。
const PIER_FRAMED_RAMP_ROWS = [2634.85, 2667.86, 2697.77];
// ランプの路面から、組み込む梁の天端まで（床版と舗装）。2670 m で、点群のランプの路面 40.30 m − 本線の梁の
// 天端 39.92 m。写真で梁が柱の先へ同じ高さで続く列なので、ここを物差しにする。
const PIER_RAMP_SLAB_M = 0.38;
// ランプの所で梁を下げたまま、ランプの桁を下げた梁に組み込む列（三軒茶屋出口の手前 route 2925 m）。梁の天端はランプの
// 桁の下面（段の付いた梁で下げた高さ）で、ランプの桁の側面を、その梁の下面まで深くする。Mapillary 155943156488585
// （2018-11-10）と、同じ視点で作った2案を並べて、作者が選んだ。
// 2955 m も同じ形にした。Mapillary 196908718918320（2018-11-10）と、同じ視点の模型の3案（今・2925 m と同じ形・三軒茶屋入口と
// 同じ形）を並べて、作者が 2925 m と同じ形を選んだ。
const PIER_LOWERED_RAMP_ROWS = [2922.86, 2953.04];
// 下げた梁の、柱の内側の面と梁の下面の角の C 面（ハンチ）。作者 2026-12-01、2955 m の見上げに赤で書き込み「根元の C 面も付けて」。
// 脚の長さは梁の丈の半分の作り値で、写真で測っていない。
const PIER_HAUNCH_ROWS = [2953.04];
const PIER_HAUNCH_OF_DEPTH = 0.5;
// ランプの両わきの柱2本を、ランプの真ん中にそろえる列。道路台帳附図から読んだ柱の組の真ん中が、点群で測った
// ランプの床と本線の床のすき間の真ん中から、2列とも同じ南の向きへ 0.83 m ずれ、片側でランプの桁が段の継ぎ目に
// もぐり、反対側に下げた梁が見えていた（2955 m では、継ぎ目がランプの路面を 0.94 m 突き抜けていた）。床どうしは
// 合っていて、外れているのは柱の組の方。作者 2026-12-01「柱の組はランプの真ん中に寄せて、ズレてるのは変」。
// 柱は梁の軸に沿って動かし、梁の両端（床の縁まで）はそのまま。
const PIER_CENTRED_ON_RAMP_ROWS = [2922.86, 2953.04];
const PIER_MEASURED_MAX_ABOVE_GROUND_M = 20;
const PIER_BEAM_DECK_SEARCH_M = 12;
const PIER_BEAM_UNDER_DECK_M = 1.5;
const PIER_BEAM_NOT_DECK_M = 1.0;
// 点群で梁の天端と読んだが、写真で梁ではないと分かった物（測った面の始まりの点、模型の座標）。
//   - route 1524 m の列、真ん中〜南の柱の間の標高 28.38 m：南の柱の約 6 m 南から撮った写真（Mapillary 1431310947384115、
//     kojiroucircle 2022-07-21、reference/raw/collections/mapillary/ の …1524-south…）で、その高さに柱から柱へ渡る梁は無く、
//     柱のわきに上に手すりの付いた暗い箱がある。点群が拾ったのはその箱の上の面とみる。箱は作らない（作者 2026-11-30）。
//   - route 1494 m の列、南の柱のわきの標高 30.45 m：同じ車の連続写真（Mapillary 1232207477655422、見ただけ）で、柱のわきに
//     同じ手すりの付いた箱が下がり、柱から柱へ渡る下の梁は見えない。梁にすると、床を受ける 35.0 m の梁の 4.6 m 下で
//     同じ径間に重なり、載る床が無い（principles.md「高架と橋脚の形」）。作者 2026-11-30。
const PIER_LIDAR_NOT_BEAMS = [[-1181.47, 766.3], [-1154.97, 753.08]];
// 柱が一直線に並ぶと読む、最小二乗の線からの柱の中心のずれの上限。附図の柱の四角を読んだずれは 0.1 m 以内
// （大橋JCT の柱3本の列で 0.03 m まで）。
const PIER_ROW_STRAIGHT_M = 1.0;
const pierDoc = readJson("reference/geospatial-derived/tamaden-expressway-piers-ledger-v1.json");
const pierEnvelope = readJson("reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json").envelope;
const expresswayPiers = (() => {
  const decks = roads.filter((road) => road.deckSource === "derived-from-osm-layer" && !road.approach && road.deckProfileM);
  // 梁が横切れない床を探すときは、取付（地面から上がる坂）も含める。
  const allDecks = roads.filter((road) => road.deckSource === "derived-from-osm-layer" && road.deckProfileM);
  // 点 (x,z) の真上にある床：中心線への投影、横のずれ（左が正）、そこでの縁・下面・向き。
  const deckOver = (deck, x, z, margin = PIER_DECK_MARGIN_M) => {
    let best = null;
    const pl = deck.polyline;
    for (let i = 0; i + 1 < pl.length; i += 1) {
      const [ax, az] = pl[i]; const [bx, bz] = pl[i + 1];
      const dx = bx - ax; const dz = bz - az; const lengthSq = dx * dx + dz * dz;
      if (lengthSq === 0) continue;
      const raw = ((x - ax) * dx + (z - az) * dz) / lengthSq;
      if (raw < -0.02 || raw > 1.02) continue;
      const t = Math.max(0, Math.min(1, raw));
      const px = ax + dx * t; const pz = az + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (best && d >= best.d) continue;
      const length = Math.sqrt(lengthSq);
      const lerp = (values, fallback) => (values ? values[i] + (values[i + 1] - values[i]) * t : fallback);
      const edges = [0, 1].map((k) => (deck.deckEdgesM ? deck.deckEdgesM[i][k] + (deck.deckEdgesM[i + 1][k] - deck.deckEdgesM[i][k]) * t : deck.widthM / 2));
      // 左は進む向きの (-tz, tx) の側（runtime の deckEdgePoints と同じ）。
      const lateral = (x - px) * (-dz / length) + (z - pz) * (dx / length);
      const depth = lerp(deck.deckDepthM, DECK_GIRDER.depthM);
      best = { d, lateral, edges, tangent: [dx / length, dz / length], foot: [px, pz], top: lerp(deck.deckProfileM), underside: lerp(deck.deckProfileM) - depth, depth };
    }
    if (!best || best.lateral > best.edges[0] + margin || best.lateral < -best.edges[1] - margin) return null;
    return best;
  };
  // 点 (x,z) の真上にある brid の床。下面は brid の下面のうちいちばん低い面、縁は、線路に直交する線の上で
  // brid の床面が続く所まで（0.25 m 刻み）。玉川通りの高架は線路の跡の上を通り、2本組の柱は同じ距離程に
  // 並ぶので（route 3301.6・3331.0・3360.4 m）、列の向きは線路に直交する向きにする。
  const bridOver = (x, z, routeM) => {
    const underside = bridLowestCeilingAt(x, z);
    if (underside === null) return null;
    const a = Math.min(routeM, ROUTE_LENGTH - 2);
    const dx = routeX(a + 2) - routeX(a); const dz = routeZ(a + 2) - routeZ(a); const length = Math.hypot(dx, dz);
    const tangent = [dx / length, dz / length];
    const reachTo = (sign) => {
      let w = 0;
      for (let step = 0.25; step <= 25; step += 0.25) {
        if (bridFloorAt(x + sign * -tangent[1] * step, z + sign * tangent[0] * step) !== null) w = step;
        else if (step - w > 0.5) break;
      }
      return w;
    };
    return { d: 0, lateral: 0, edges: [reachTo(1), reachTo(-1)], tangent, foot: [x, z], underside };
  };
  // ランプは本線の柱のあいだを通る。縁を点群で測れていないランプ（上の本線に隠れる）は、幅を地面の道の幅のままに
  // していたので、本線の柱がランプの床を突き抜けていた（池尻出口 route 2165 m、三軒茶屋入口 2775 m、池尻入口の取付
  // 1770 m）。本線を支える柱がランプの床の中に立つ所があれば、そのランプの、柱の側の縁を、柱の面の
  // PIER_RAMP_GAP_M 手前までに詰める（ランプ全体に。柱は約 30 m おきに同じ並びで続く）。
  for (const deck of allDecks) {
    if (deck.osmKind !== "motorway_link") continue;
    const caps = [Infinity, Infinity];
    for (const source of pierDoc.columns) {
      const { x, z } = enuFromGeo(source.lat, source.lon);
      const ground = terrainAt(x, z);
      const hit = deckOver(deck, x, z, 0);
      if (!hit || ground === null || hit.underside + hit.depth < ground + 1) continue;
      // この柱が本線を支えているか：真上に、このランプより高い本線の床がある。
      if (!decks.some((other) => { if (other.osmKind !== "motorway") return false; const over = deckOver(other, x, z); return over && over.underside > hit.underside + hit.depth; })) continue;
      const side = source.sideM ?? 1.45;
      const k = hit.lateral >= 0 ? 0 : 1;
      caps[k] = Math.min(caps[k], Math.abs(hit.lateral) - side / 2 - PIER_RAMP_GAP_M);
    }
    if (caps[0] === Infinity && caps[1] === Infinity) continue;
    // 柱が中心線から PIER_RAMP_MIN_HALF_M より近い所は、詰めない。柱がランプの真ん中に立つことになり、車線が通らない。
    // OSM の中心線が実物から外れている（取付で約 3 m）。そこは柱が床を突き抜けたまま残る。
    for (const k of [0, 1]) if (caps[k] < PIER_RAMP_MIN_HALF_M) { console.log(`ランプの中心線の近くに柱: ${deck.id}（${deck.name ?? "名前なし"}） ${k === 0 ? "左" : "右"} ${caps[k].toFixed(2)} m。詰めない`); caps[k] = Infinity; }
    if (caps[0] === Infinity && caps[1] === Infinity) continue;
    const edges = deck.deckEdgesM ?? deck.polyline.map(() => [deck.widthM / 2, deck.widthM / 2]);
    deck.deckEdgesM = edges.map(([left, right]) => [Math.round(Math.min(left, caps[0]) * 100) / 100, Math.round(Math.min(right, caps[1]) * 100) / 100]);
    console.log(`柱のあいだへ詰めたランプ: ${deck.id}（${deck.name ?? "名前なし"}） 左 ${caps[0].toFixed(2)} 右 ${caps[1].toFixed(2)} m`);
  }
  let lastSide = null;
  const columns = [];
  // 真上に床が無い柱。同じ列に床を支える柱があれば、門型の橋脚の脚（床の縁の外に立ち、梁が床の下を渡る）。
  const legs = [];
  let unsupported = 0;
  for (const source of pierDoc.columns) {
    const { x, z } = enuFromGeo(source.lat, source.lon);
    const ground = terrainAt(x, z);
    const side = (source.sideM ?? lastSide ?? 1.45) + PIER_LINE_WIDTH_M;
    if (source.sideM) lastSide = source.sideM;
    if (ground === null) { unsupported += 1; continue; }
    // 本線（motorway）の床を先に見る。出入口・連絡路（motorway_link）は、本線の2本組の柱のあいだを
    // 通って上がるので（池尻入口：柱は中心から左右 約4.7 m、ランプの幅は約 6 m）、本線の床が真上に無い柱だけ
    // ランプの床を支えるとする。重なった床は低い方。
    const hits = decks.map((deck) => ({ deck, hit: deckOver(deck, x, z) })).filter(({ hit }) => hit && hit.underside - ground >= PIER_MIN_CLEAR_M);
    const lowest = (list) => list.map(({ hit }) => hit).sort((p, q) => p.underside - q.underside)[0];
    let over = lowest(hits.filter(({ deck }) => deck.osmKind === "motorway")) ?? lowest(hits);
    // 床の縁の少し外に立つ柱（門型の脚）：縁から PIER_LEG_MARGIN_M まで広げて、もう一度探す。梁はその床の下を渡る。
    if (!over) {
      const wide = decks.map((deck) => ({ deck, hit: deckOver(deck, x, z, PIER_LEG_MARGIN_M) })).filter(({ hit }) => hit && hit.underside - ground >= PIER_MIN_CLEAR_M);
      over = lowest(wide.filter(({ deck }) => deck.osmKind === "motorway")) ?? lowest(wide);
    }
    const reference = routeReferenceFor(x, z);
    if (!over) {
      const hit = bridOver(x, z, reference.distanceM);
      if (hit && hit.underside - ground >= PIER_MIN_CLEAR_M) over = hit;
    }
    const rail = elevationFor(reference.distanceM);
    const column = { x, z, side, ground, over: over ?? null, routeM: reference.distanceM, pairUnread: source.pairUnread === true, jacketM: source.jacketM ?? null, phase: Math.abs(reference.lateralM) - side / 2 <= pierEnvelope.halfWidthM && ground <= rail + pierEnvelope.heightM ? 1 : 0 };
    if (over) columns.push(column); else legs.push(column);
  }
  columns.sort((p, q) => p.routeM - q.routeM);
  // 列（ベント）：道に沿って近い柱をまとめ、その中で、床の下面の高さが近い柱どうしを1本の梁で結ぶ。
  const bents = [];
  for (const column of columns) {
    const bent = bents.at(-1);
    if (bent && column.routeM - bent[0].routeM <= PIER_BENT_ALONG_M) bent.push(column); else bents.push([column]);
  }
  const round = (value) => Math.round(value * 100) / 100;
  // 列の線：同じ列（道に沿って PIER_BENT_ALONG_M 以内）の柱と門型の脚が一直線に並ぶなら、その最小二乗の線の向き
  // （梁の軸）。梁の軸を、組の1本目の柱の真上の床の向きに直交させていたので、床が列に斜めに入る大橋JCT では、
  // 梁が列の線から 20° 前後ずれて外へ出たり（route 1524・1588 m の南）、柱が梁の軸から 14 m 外れたりしていた
  // （1463 m）。道路台帳附図では、柱は列の線の上に 0.1 m 以内で並ぶ。並ばない列（柱1本、一直線でない）は null。
  // 向きは、床に直交する向きと同じ側へそろえる。
  const rowAxisOf = (bent) => {
    const row = [...bent, ...legs.filter((leg) => Math.abs(leg.routeM - bent[0].routeM) <= PIER_BENT_ALONG_M)];
    if (row.length < 2) return null;
    const mx = row.reduce((sum, column) => sum + column.x, 0) / row.length; const mz = row.reduce((sum, column) => sum + column.z, 0) / row.length;
    let sxx = 0; let szz = 0; let sxz = 0;
    for (const column of row) { sxx += (column.x - mx) ** 2; szz += (column.z - mz) ** 2; sxz += (column.x - mx) * (column.z - mz); }
    const angle = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    let ox = Math.cos(angle); let oz = Math.sin(angle);
    if (row.some((column) => Math.abs(-(column.x - mx) * oz + (column.z - mz) * ox) > PIER_ROW_STRAIGHT_M)) return null;
    const [tx, tz] = bent[0].over.tangent;
    if (ox * -tz + oz * tx < 0) { ox = -ox; oz = -oz; }
    return { ox, oz, tx: oz, tz: -ox };
  };
  const result = [];
  for (const bent of bents) {
    const axis = rowAxisOf(bent);
    const groups = [];
    for (const column of [...bent].sort((p, q) => p.over.underside - q.over.underside)) {
      const group = groups.at(-1);
      if (group && column.over.underside - group[0].over.underside <= PIER_BEAM_LEVEL_M) group.push(column); else groups.push([column]);
    }
    // 高さが近くても、横に PIER_BEAM_SPAN_MAX_M より離れた柱は別の梁にする（別々の高架が同じ高さで並ぶ所）。
    const [bx, bz] = axis ? [axis.tx, axis.tz] : bent[0].over.tangent;
    const across = (column) => (column.x - bent[0].x) * -bz + (column.z - bent[0].z) * bx;
    const split = [];
    for (const group of groups) {
      const sorted = [...group].sort((p, q) => across(p) - across(q));
      let current = [sorted[0]];
      for (let n = 1; n < sorted.length; n += 1) {
        if (across(sorted[n]) - across(sorted[n - 1]) > PIER_BEAM_SPAN_MAX_M) { split.push(current); current = []; }
        current.push(sorted[n]);
      }
      split.push(current);
    }
    // 梁の軸：列の線（rowAxisOf）。柱が一直線に並ばない列は、その組の1本目の柱の床の向きに直交する線。
    // 梁の両端は、柱と、載せる床の両方の縁のうち外側。
    const beams = split.map((group) => {
      const [tx, tz] = axis ? [axis.tx, axis.tz] : group[0].over.tangent;
      const ox = -tz; const oz = tx;
      const origin = group[0];
      const reach = [];
      for (const column of group) {
        const at = (column.x - origin.x) * ox + (column.z - origin.z) * oz;
        // 床の縁までの距離は、その床の横のずれで足す。梁の軸が床に斜めなら、軸に沿った長さに直す。
        reach.push(at - column.side / 2, at + column.side / 2);
        const [dx, dz] = column.over.tangent; const cos = ox * -dz + oz * dx;
        if (!column.pairUnread && Math.abs(cos) > 0.5) reach.push(at + (column.over.edges[0] - column.over.lateral) / cos, at - (column.over.edges[1] + column.over.lateral) / cos);
      }
      return {
        origin, ox, oz, tx, tz, reach, columns: [...group],
        top: Math.min(...group.map((column) => column.over.underside)),
        depth: Math.max(...group.map((column) => column.side)),
      };
    });
    // 門型の脚：この列の、真上に床が無い柱。いちばん近い梁の端から PIER_LEG_REACH_M 以内なら、その梁を脚まで伸ばす。
    // 大橋JCT では、図の横切る線の上の柱のうち端の1本が、床の縁の外に立つ（写真 Commons「Ohashi, Meguro, Tokyo」
    // Aw1805 2014 の、車道をまたぐ門型の橋脚）。
    for (const leg of legs) {
      if (leg.taken || Math.abs(leg.routeM - bent[0].routeM) > PIER_BENT_ALONG_M) continue;
      let best = null;
      for (const beam of beams) {
        const at = (leg.x - beam.origin.x) * beam.ox + (leg.z - beam.origin.z) * beam.oz;
        const off = Math.abs((leg.x - beam.origin.x) * beam.tx + (leg.z - beam.origin.z) * beam.tz);
        const gap = Math.max(Math.min(...beam.reach) - at, at - Math.max(...beam.reach), 0);
        if (off <= PIER_BENT_ALONG_M && gap <= PIER_LEG_REACH_M && (!best || gap < best.gap)) best = { beam, at, gap };
      }
      if (!best) continue;
      leg.taken = true;
      best.beam.columns.push(leg);
      best.beam.reach.push(best.at - leg.side / 2, best.at + leg.side / 2);
    }
    for (const { origin, ox, oz, reach, columns: group, top, depth } of beams) {
      let from = Math.min(...reach); let to = Math.max(...reach);
      const at = (column) => (column.x - origin.x) * ox + (column.z - origin.z) * oz;
      // 梁は、同じ高さで続く床を全部受ける。柱の真上の床の縁までにしていたので、上り・下りの2枚の床を1列の柱で
      // 受ける所（池尻〜三軒茶屋の2本組、大橋の手前の1本柱）で、隣の床の下に梁が無く、床が宙に浮いていた
      // （95 列のうち 51 列。作者 2026-11-27、三宿の運転席から）。梁の軸に沿って 0.25 m ずつ、下面が梁の天端から
      // PIER_BEAM_LEVEL_M 以内の床が続くかぎり、端を伸ばす。外の柱の面から PIER_CANTILEVER_MAX_M まで
      // （池尻の2本組：柱は中心から 4.7 m、床の縁は 13.3 m で、張り出しは約 8 m。写真 Commons
      // 「Ikejiri-ohashi-north-exit」でも、柱から歩道の側へ長く張り出している）。相手の柱を読めていない列は伸ばさない。
      const point = (t) => [origin.x + ox * t, origin.z + oz * t];
      const carriedAt = (t) => decks.some((deck) => { const hit = deckOver(deck, ...point(t), 0); return hit && Math.abs(hit.underside - top) <= PIER_BEAM_LEVEL_M; });
      // 梁が通れない所：ほかの床（ランプ・取付も）の路面が、梁の天端より下、梁の下面の PIER_ROAD_CLEAR_M 下より上に
      // ある所。車の通る空間（道路構造令の建築限界 4.5 m）を梁が横切ることになる。
      const blockedAt = (t) => allDecks.some((deck) => { const hit = deckOver(deck, ...point(t), 0); if (!hit) return false; const surface = hit.underside + hit.depth; return surface < top - 0.3 && surface + PIER_ROAD_CLEAR_M > top - depth; });
      if (group.some((column) => !column.pairUnread)) {
        const faces = group.flatMap((column) => [at(column) - column.side / 2, at(column) + column.side / 2]);
        const outer = [Math.min(...faces), Math.max(...faces)];
        for (const [sign, face] of [[-1, outer[0]], [1, outer[1]]]) {
          let end = face; let gap = 0;
          for (let step = PIER_BEAM_STEP_M; step <= PIER_CANTILEVER_MAX_M; step += PIER_BEAM_STEP_M) {
            const t = face + sign * step;
            if (blockedAt(t)) break;
            if (carriedAt(t)) { end = t; gap = 0; } else { gap += PIER_BEAM_STEP_M; if (gap > PIER_DECK_MARGIN_M) break; }
          }
          if (sign < 0) from = Math.min(from, end); else to = Math.max(to, end);
        }
      }
      // 梁が通れない所で切る。切れた梁のうち、柱が載っている物だけを残す（柱ごとの梁になる）。
      const pieces = [];
      const spared = [];
      let start = null;
      for (let t = from; t <= to + 1e-9; t += PIER_BEAM_STEP_M) {
        // 切るのは、点群でも、そこに梁の天端より低い面（ランプの路面）が写っている所だけ。点群の面が梁の天端の
        // PIER_LIDAR_CUT_BELOW_M 下より高ければ、写っているのは梁の天端そのもの（上り・下りの床のすき間）か、本線と
        // 同じ高さでつながった床で、梁は通っている。縁と高さを測れていないランプ（前後から均した値）が、模型の中で
        // だけ梁と重なる所で、実物に無い切れ目を作っていた（route 2195・2225・2700・2725・2955 m。2985 m は点群でも
        // 路面が梁の天端より 2.5 m 低く、切れたまま。池尻入口の 1805〜1860 m も、ランプの路面が 23→25 m と上がるのが
        // 写っていて、切れたまま）。
        const seen = lidarAt(...point(t));
        const lidarSaysThrough = seen !== null && seen > top - PIER_LIDAR_CUT_BELOW_M;
        const onColumn = group.some((column) => Math.abs(at(column) - t) <= column.side / 2);
        const blocked = blockedAt(t) && !lidarSaysThrough && !onColumn;
        if (blockedAt(t) && lidarSaysThrough && !onColumn) spared.push(t);
        if (!blocked && start === null) start = t;
        if (blocked && start !== null) { pieces.push([start, t - PIER_BEAM_STEP_M]); start = null; }
      }
      if (start !== null) pieces.push([start, to]);
      // 車の通る空間は、車線1本の幅（PIER_CUT_MIN_M）より狭くはならない。それより狭い切れ目は、点群の升の端で
      // 低い点を拾っただけなので、つなぐ（route 2725 m：幅 1 m の切れ目）。
      for (let n = pieces.length - 1; n > 0; n -= 1) {
        if (pieces[n][0] - pieces[n - 1][1] < PIER_CUT_MIN_M) pieces.splice(n - 1, 2, [pieces[n - 1][0], pieces[n][1]]);
      }
      for (const [a, b] of pieces) {
        const own = group.filter((column) => at(column) >= a - column.side / 2 && at(column) <= b + column.side / 2);
        if (!own.length) continue;
        result.push({
          routeM: round(origin.routeM),
          topM: round(top),
          beamDepthM: round(depth),
          beam: [[round(origin.x + ox * a), round(origin.z + oz * a)], [round(origin.x + ox * b), round(origin.z + oz * b)]],
          columns: own.map((column) => ({ x: round(column.x), z: round(column.z), sideM: round(column.side), groundM: round(column.ground), phase: column.phase })),
          // 模型のランプと重なるが、点群の面で「通っている」と読んだ梁。
          ...(spared.some((t) => t >= a && t <= b) ? { throughBasis: "lidar-surface" } : {}),
        });
      }
    }
  }
  // ---- 点群で測った梁の天端（measure-pier-beams-lidar.py） ----
  // 梁が床の縁の外へはみ出す所では、航空レーザに梁の天端が写る。測れた梁は、上の決まり（床の下面まで）より先に使う。
  //   - その柱がもう載っている梁の天端が、測った値から PIER_BEAM_SNAP_M 以内なら、測った値に合わせ、写っている範囲まで
  //     梁を伸ばす。
  //   - 離れていれば、その高さに梁を足す（大橋JCT の、上下2段の梁：北の径間は低い床、南の径間は高い床を受ける）。
  //     写っている範囲が柱から隣の柱の方へ PIER_SEGMENT_SPAN_M 以上続くなら、隣の柱まで渡す。同じ列の同じ高さ
  //     （PIER_SAME_LEVEL_M 以内）は1本の梁。柱は、載る梁のうち高い方まで立つ。
  // 地面から PIER_MEASURED_MAX_ABOVE_GROUND_M より高い物は梁としない（照明の柱など）。
  const beamDoc = readJson("reference/geospatial-derived/tamaden-expressway-pier-beams-lidar-v1.json");
  const everyColumn = [...columns, ...legs];
  let beamsSnapped = 0; let beamsAdded = 0;
  for (const row of beamDoc.rows) {
    const rowColumns = row.columns.map(([x, z]) => everyColumn.find((column) => Math.hypot(column.x - x, column.z - z) < 0.5)).filter(Boolean);
    if (rowColumns.length < 2) continue;
    const first = rowColumns[0];
    const far = rowColumns.reduce((p, q) => (Math.hypot(q.x - first.x, q.z - first.z) > Math.hypot(p.x - first.x, p.z - first.z) ? q : p));
    const span = Math.hypot(far.x - first.x, far.z - first.z);
    const ux = (far.x - first.x) / span; const uz = (far.z - first.z) / span;
    const tOf = (x, z) => (x - first.x) * ux + (z - first.z) * uz;
    const ordered = [...rowColumns].sort((p, q) => tOf(p.x, p.z) - tOf(q.x, q.z));
    const levels = [];
    for (const beam of row.beams) {
      if (beam.topM - row.groundM > PIER_MEASURED_MAX_ABOVE_GROUND_M) continue;
      if (PIER_LIDAR_NOT_BEAMS.some(([x, z]) => Math.hypot(beam.from[0] - x, beam.from[1] - z) < 0.5)) continue;
      const part = { t0: Math.min(tOf(...beam.from), tOf(...beam.to)), t1: Math.max(tOf(...beam.from), tOf(...beam.to)) };
      const level = levels.find((other) => Math.abs(other.top - beam.topM) <= PIER_SAME_LEVEL_M);
      if (level) level.parts.push(part); else levels.push({ top: beam.topM, parts: [part] });
    }
    for (const level of levels) {
      const members = new Set();
      for (const part of level.parts) {
        ordered.forEach((column, n) => {
          const at = tOf(column.x, column.z);
          if (at < part.t0 - 3 || at > part.t1 + 3) return;
          members.add(column);
          if (part.t1 - (at + column.side / 2) >= PIER_SEGMENT_SPAN_M && ordered[n + 1]) members.add(ordered[n + 1]);
          if (at - column.side / 2 - part.t0 >= PIER_SEGMENT_SPAN_M && ordered[n - 1]) members.add(ordered[n - 1]);
        });
      }
      if (!members.size) continue;
      const t0 = Math.min(...level.parts.map((part) => part.t0)); const t1 = Math.max(...level.parts.map((part) => part.t1));
      const held = (bent) => bent.columns.some((record) => [...members].some((column) => Math.hypot(record.x - column.x, record.z - column.z) < 0.05));
      const existing = result.find((bent) => held(bent) && Math.abs(bent.topM - level.top) <= PIER_BEAM_SNAP_M);
      if (existing) {
        const [[ax, az], [bx, bz]] = existing.beam; const length = Math.hypot(bx - ax, bz - az);
        const ex = (bx - ax) / length; const ez = (bz - az) / length;
        const along = [0, length, ...[t0, t1].map((t) => (first.x + ux * t - ax) * ex + (first.z + uz * t - az) * ez)];
        existing.topM = round(level.top);
        existing.beam = [[round(ax + ex * Math.min(...along)), round(az + ez * Math.min(...along))], [round(ax + ex * Math.max(...along)), round(az + ez * Math.max(...along))]];
        existing.topBasis = "lidar";
        // 伸ばした梁の下に立つ、真上に床が無い柱（門型の脚）は、この梁の柱にする。梁を床の縁までと見ていた時は
        // 梁の端から PIER_LEG_REACH_M より遠く、どの梁にも入らなかった（route 1325 m の北の3本目：梁は柱の外へ
        // 約 20 m 張り出す形になっていたが、道路台帳附図では梁の北の端に柱の四角がある）。
        const lo = Math.min(...along); const hi = Math.max(...along);
        for (const leg of legs) {
          if (leg.taken) continue;
          const at = (leg.x - ax) * ex + (leg.z - az) * ez;
          const off = Math.abs((leg.x - ax) * -ez + (leg.z - az) * ex);
          if (off > PIER_BENT_ALONG_M || at < lo - leg.side || at > hi + leg.side) continue;
          leg.taken = true;
          existing.columns.push({ x: round(leg.x), z: round(leg.z), sideM: round(leg.side), groundM: round(leg.ground), phase: leg.phase });
          const ends = [lo, hi, at - leg.side / 2, at + leg.side / 2];
          existing.beam = [[round(ax + ex * Math.min(...ends)), round(az + ez * Math.min(...ends))], [round(ax + ex * Math.max(...ends)), round(az + ez * Math.max(...ends))]];
        }
        beamsSnapped += 1;
        continue;
      }
      // 足す梁は、床を受ける高さにある物だけ：近くの床の路面より PIER_BEAM_UNDER_DECK_M 以上低く、どの床の路面とも
      // PIER_BEAM_NOT_DECK_M 以上離れている（床と同じ高さの細い物は、床の縁や壁。床より高い物は、標識や照明）。
      const mid = [first.x + ux * ((t0 + t1) / 2), first.z + uz * ((t0 + t1) / 2)];
      const deckTops = decks.map((deck) => deckOver(deck, mid[0], mid[1], PIER_BEAM_DECK_SEARCH_M)).filter(Boolean).map((hit) => hit.top);
      if (!deckTops.some((top) => top - level.top >= PIER_BEAM_UNDER_DECK_M) || deckTops.some((top) => Math.abs(top - level.top) < PIER_BEAM_NOT_DECK_M)) continue;
      const group = [...members];
      const reach = [t0, t1, ...group.flatMap((column) => [tOf(column.x, column.z) - column.side / 2, tOf(column.x, column.z) + column.side / 2])];
      const from = Math.min(...reach); const to = Math.max(...reach);
      for (const column of group) column.taken = true;
      result.push({
        routeM: round(group[0].routeM),
        topM: round(level.top),
        beamDepthM: round(Math.max(...group.map((column) => column.side))),
        beam: [[round(first.x + ux * from), round(first.z + uz * from)], [round(first.x + ux * to), round(first.z + uz * to)]],
        columns: group.map((column) => ({ x: round(column.x), z: round(column.z), sideM: round(column.side), groundM: round(column.ground), phase: column.phase })),
        topBasis: "lidar",
      });
      beamsAdded += 1;
    }
  }
  // ---- 段ごとの梁：柱の列を横切る床のうち、まだどの梁にも載っていない床（柱のあいだを上がるランプ、二層の床）----
  // 実物の作り（資料）：
  //   - 梁は複数の柱を通して、上り・下りの両方の床の端まで続く鋼の門型（Commons「三宿交差点 2025年6月1日… IMG 3939」
  //     「…5月26日… IMG 2222」「Ikejiri-ohashi-north-exit」）。
  //   - 1本の柱が、高さの違う梁を上下2段に受ける（Commons「Ikejiri Onranp1」：高い柱から、下の床を受ける梁と、
  //     上の床を受ける梁が別の高さで出る。点群でも、同じ列に天端の高さの違う梁が写る：
  //     tamaden-expressway-pier-beams-lidar-v1.json の大橋JCT の列と route 2090 m の列）。
  //   - 三軒茶屋の写真（「Road in front of Sangenjaya stn - June 2 2018」）：高い2本組の柱の途中の高さに、ランプの床を
  //     受ける梁。
  // 決まり：列の線の上で、床ごとに、その下面の高さに梁を置く。梁は、床の両側の柱（列の中で、床の端から
  // PIER_LEG_REACH_M 以内）に渡す。片側にしか柱が無ければ、その柱からの張り出し（PIER_CANTILEVER_MAX_M まで）。
  // 柱が、下の段の床の車道の中に立っていて、その上の段の梁まで伸ばすと車道を突き抜ける所は、その柱を使わない。
  // 梁がほかの床の車の空間を横切る所は、上の梁と同じに切る。地面から PIER_MIN_CLEAR_M に届かない床は受けない。
  let tierBeams = 0; let tierUnsupported = 0;
  for (const bent of bents) {
    const origin = bent[0];
    // 梁の軸は、上の主の梁と同じ列の線。
    const axis = rowAxisOf(bent);
    const [tx, tz] = axis ? [axis.tx, axis.tz] : origin.over.tangent; const ox = -tz; const oz = tx;
    const at = (column) => (column.x - origin.x) * ox + (column.z - origin.z) * oz;
    const point = (t) => [origin.x + ox * t, origin.z + oz * t];
    const row = [...bent, ...legs.filter((leg) => leg.taken && Math.abs(leg.routeM - origin.routeM) <= PIER_BENT_ALONG_M)];
    const lo = Math.min(...row.map(at)) - PIER_LEG_REACH_M; const hi = Math.max(...row.map(at)) + PIER_LEG_REACH_M;
    // 列の線の上の、床ごとの範囲と下面。
    const spans = new Map();
    for (let t = lo; t <= hi + 1e-9; t += PIER_BEAM_STEP_M) {
      for (const deck of decks) {
        const hit = deckOver(deck, ...point(t), 0);
        if (!hit) continue;
        const span = spans.get(deck) ?? { t0: t, t1: t, underside: hit.underside, depth: hit.depth };
        span.t1 = t; span.underside = Math.min(span.underside, hit.underside);
        spans.set(deck, span);
      }
    }
    const rowBeams = () => result.filter((beam) => Math.abs(beam.routeM - round(origin.routeM)) <= PIER_BENT_ALONG_M + 0.1);
    const covered = (beam, t) => { const [x, z] = point(t); const [[ax, az], [bx, bz]] = beam.beam; const dx = bx - ax; const dz = bz - az; const lengthSq = dx * dx + dz * dz; const u = ((x - ax) * dx + (z - az) * dz) / lengthSq; return u >= -0.02 && u <= 1.02 && Math.hypot(x - ax - dx * u, z - az - dz * u) < 1.5; };
    for (const [deck, span] of [...spans].sort((p, q) => p[1].underside - q[1].underside)) {
      const mid = (span.t0 + span.t1) / 2;
      const ground = terrainAt(...point(mid));
      if (ground === null || span.underside - ground < PIER_MIN_CLEAR_M) continue;
      // もう載っている：この列の梁が、同じ高さで、床の範囲の半分より多くを覆う。
      let held = 0; let total = 0;
      for (let t = span.t0; t <= span.t1 + 1e-9; t += PIER_BEAM_STEP_M) { total += 1; if (rowBeams().some((beam) => Math.abs(beam.topM - span.underside) <= PIER_BEAM_LEVEL_M + 0.3 && covered(beam, t))) held += 1; }
      if (held > total / 2) continue;
      const top = span.underside;
      const depthOf = (columns) => Math.max(...columns.map((column) => column.side));
      // この段の梁まで柱を伸ばせるか：柱の位置で、今の柱の頭より上・この梁より下に、ほかの床の路面が無い。
      const canHold = (column) => !allDecks.some((other) => { if (other === deck) return false; const hit = deckOver(other, column.x, column.z, -0.5); return hit && hit.top < top - 0.3 && hit.top > column.ground + 1; });
      const usable = row.filter(canHold);
      const inside = usable.filter((column) => at(column) >= span.t0 - column.side / 2 && at(column) <= span.t1 + column.side / 2);
      const left = usable.filter((column) => at(column) < span.t0 && span.t0 - at(column) <= PIER_LEG_REACH_M).sort((p, q) => at(q) - at(p))[0];
      const right = usable.filter((column) => at(column) > span.t1 && at(column) - span.t1 <= PIER_LEG_REACH_M).sort((p, q) => at(p) - at(q))[0];
      let members = [...inside]; let from = span.t0; let to = span.t1;
      if (left && (right || inside.length)) { members.push(left); from = at(left) - left.side / 2; }
      if (right && (left || inside.length)) { members.push(right); to = at(right) + right.side / 2; }
      if (!members.length) {
        // 片側の柱からの張り出し。
        const one = [left, right].filter(Boolean).sort((p, q) => Math.min(Math.abs(at(p) - span.t0), Math.abs(at(p) - span.t1)) - Math.min(Math.abs(at(q) - span.t0), Math.abs(at(q) - span.t1)))[0];
        if (!one || Math.max(Math.abs(span.t0 - at(one)), Math.abs(span.t1 - at(one))) - one.side / 2 > PIER_CANTILEVER_MAX_M) { tierUnsupported += 1; continue; }
        members = [one]; from = Math.min(span.t0, at(one) - one.side / 2); to = Math.max(span.t1, at(one) + one.side / 2);
      }
      members = [...new Set(members)];
      // この列に、同じ高さで同じ柱に載る梁がもうあれば、新しく足さず、その梁を床の範囲まで伸ばす。
      const sameLevel = rowBeams().find((beam) => Math.abs(beam.topM - top) <= PIER_BEAM_LEVEL_M + 0.3 && beam.columns.some((record) => members.some((column) => Math.hypot(record.x - column.x, record.z - column.z) < 0.05)));
      if (sameLevel) {
        const [[ax, az], [bx, bz]] = sameLevel.beam; const length = Math.hypot(bx - ax, bz - az);
        const ex = (bx - ax) / length; const ez = (bz - az) / length;
        const along = [0, length, ...[from, to].map((t) => (point(t)[0] - ax) * ex + (point(t)[1] - az) * ez)];
        sameLevel.beam = [[round(ax + ex * Math.min(...along)), round(az + ez * Math.min(...along))], [round(ax + ex * Math.max(...along)), round(az + ez * Math.max(...along))]];
        for (const column of members) if (!sameLevel.columns.some((record) => Math.hypot(record.x - column.x, record.z - column.z) < 0.05)) sameLevel.columns.push({ x: round(column.x), z: round(column.z), sideM: round(column.side), groundM: round(column.ground), phase: column.phase });
        tierBeams += 1;
        continue;
      }
      const depth = depthOf(members);
      const blockedAt = (t) => allDecks.some((other) => { if (other === deck) return false; const hit = deckOver(other, ...point(t), 0); return hit && hit.top < top - 0.3 && hit.top + PIER_ROAD_CLEAR_M > top - depth; });
      const pieces = []; let start = null;
      for (let t = from; t <= to + 1e-9; t += PIER_BEAM_STEP_M) {
        const blocked = blockedAt(t) && !members.some((column) => Math.abs(at(column) - t) <= column.side / 2);
        if (!blocked && start === null) start = t;
        if (blocked && start !== null) { pieces.push([start, t - PIER_BEAM_STEP_M]); start = null; }
      }
      if (start !== null) pieces.push([start, to]);
      let placed = false;
      for (const [a, b] of pieces) {
        const own = members.filter((column) => at(column) >= a - column.side / 2 && at(column) <= b + column.side / 2);
        // 柱が載っていて、床の範囲にかかる梁だけ。
        if (!own.length || b < span.t0 || a > span.t1) continue;
        result.push({
          routeM: round(origin.routeM),
          topM: round(top),
          beamDepthM: round(depth),
          beam: [[round(origin.x + ox * a), round(origin.z + oz * a)], [round(origin.x + ox * b), round(origin.z + oz * b)]],
          columns: own.map((column) => ({ x: round(column.x), z: round(column.z), sideM: round(column.side), groundM: round(column.ground), phase: column.phase })),
          topBasis: "deck-underside-tier",
        });
        placed = true; tierBeams += 1;
      }
      if (!placed) tierUnsupported += 1;
    }
  }
  console.log(`段ごとの梁: 足した梁 ${tierBeams} 本、柱に渡せなかった床 ${tierUnsupported}`);
  // ---- 径間ごとの梁：柱が一直線に並ぶ列では、隣り合う柱のあいだ（径間）に梁が渡る（上下2段の枠の下の段）----
  // 柱を真上の床の下面の高さで組に分け、組ごとに梁を床の縁で止めるので、高さの違う床が並ぶ大橋JCT では、どの梁も
  // 渡っていない径間が残り、梁が隣の柱の手前で止まっていた（route 1361 m：床の下面 36.8 と 39.2 m の梁が、柱と柱の
  // あいだで 1.5 m あけて止まる。1588 m：南の径間の 26.8 m の梁が、真ん中の柱の 2.9 m 手前で止まる。点群では、
  // 1588 m の南の径間に 26.8 m、北の径間に 33.6 m の梁が写り、段は真ん中の柱で変わる）。点群の梁と段ごとの梁が
  // そろってから、どの梁も柱から柱まで渡っていない径間について、その径間で止まっている梁のうち低い方を、向こうの
  // 柱の外の面まで渡す。向こうの柱は、上の段の梁まで立つ（下の beamOnly）。上の段の梁は、床が続く所まで（伸ばさない）。
  // 渡す所に、梁の天端より下で車の通る床がある所は渡さない（上の主の梁と同じ。点群の面が梁の天端の高さにあれば通し、
  // throughBasis を付ける）。池尻（route 1683〜1805 m）の、上り・下りの床の高さが違う2本組も、この決まりで低い梁が奥の
  // 柱まで通る：写真（Commons「Ikejiri-ohashi-north-exit」2019、案内板のうしろ）で、低い梁は手前の柱から奥の柱まで通り、
  // 奥の柱は梁の上へさらに立つ（作者 2026-11-28「柱が写真で隠れているだけではないか」→ 拡大して2本目の柱を確かめた）。
  // 池尻入口のランプが上がってくる 1835 m は、点群の面が梁の天端より低く（ランプの路面）、渡さない。そこはランプの上から
  // 撮った 360° の写真（Mapillary、2022年）でも、ランプの上は空で、2本の柱をつなぐ梁は無い。
  let spansClosed = 0; let spansOpen = 0;
  for (const bent of bents) {
    const axis = rowAxisOf(bent);
    if (!axis) continue;
    const origin = bent[0];
    const at = (x, z) => (x - origin.x) * axis.ox + (z - origin.z) * axis.oz;
    // 列の柱には、まだどの梁にも入っていない門型の脚も数える（列の線の上にあることは rowAxisOf で確かめてある）。
    // route 1300 m の北の3本目：床（ランプ）の縁から 5.4 m 外に立つ脚で、梁を床の縁までと見た時は梁の端から 13.9 m
    // あって PIER_LEG_REACH_M を超え、梁は脚の 10 m 手前で切れた片持ちとして残っていた（附図では3本が一直線の列）。
    const row = [...bent, ...legs.filter((leg) => Math.abs(leg.routeM - origin.routeM) <= PIER_BENT_ALONG_M)].sort((p, q) => at(p.x, p.z) - at(q.x, q.z));
    const rowBeams = result.filter((beam) => Math.abs(beam.routeM - round(origin.routeM)) <= PIER_BENT_ALONG_M + 0.1);
    const range = (beam) => { const ts = beam.beam.map(([x, z]) => at(x, z)); return [Math.min(...ts), Math.max(...ts)]; };
    const holds = (beam, column) => beam.columns.some((record) => Math.hypot(record.x - column.x, record.z - column.z) < 0.05);
    for (let n = 0; n + 1 < row.length; n += 1) {
      const p = row[n]; const q = row[n + 1];
      const tp = at(p.x, p.z); const tq = at(q.x, q.z);
      if (tq - tp > PIER_BEAM_SPAN_MAX_M) continue;
      if (rowBeams.some((beam) => { const [a, b] = range(beam); return a <= tp + 0.3 && b >= tq - 0.3; })) continue;
      // その径間で止まる梁：p か q に載り、端が径間の中にある。渡すのは、その径間の床を受けて柱の面から
      // PIER_SEGMENT_SPAN_M より奥まで入っている梁のうち低い方（隣の径間の床の梁が柱の面で止まっているのを渡すと、
      // その径間の床の梁の真下に、もう1本重なる。route 1385 m の南の径間）。入っている梁が無ければ、止まる梁のうち低い方。
      const ending = rowBeams.map((beam) => {
        const [a, b] = range(beam);
        if (holds(beam, p) && b > tp && b < tq) return { beam, into: b - (tp + p.side / 2) };
        if (holds(beam, q) && a < tq && a > tp) return { beam, into: tq - q.side / 2 - a };
        return null;
      }).filter(Boolean).sort((u, v) => u.beam.topM - v.beam.topM);
      const beam = (ending.find((item) => item.into >= PIER_SEGMENT_SPAN_M) ?? ending[0])?.beam;
      if (!beam) { spansOpen += 1; continue; }
      const fromP = holds(beam, p) && range(beam)[1] < tq;
      const target = fromP ? q : p;
      const goal = fromP ? tq + q.side / 2 : tp - p.side / 2;
      const [[ax, az], [bx, bz]] = beam.beam; const length = Math.hypot(bx - ax, bz - az);
      const ux = (bx - ax) / length; const uz = (bz - az) / length;
      // 梁の軸に沿った、伸ばす先の位置。端0と端1のどちらを動かすか。
      const goalPoint = [origin.x + axis.ox * goal, origin.z + axis.oz * goal];
      const s = (goalPoint[0] - ax) * ux + (goalPoint[1] - az) * uz;
      const end = s < 0 ? 0 : 1;
      const lo = end === 0 ? s : length; const hi = end === 0 ? 0 : s;
      let blocked = false; let spared = false;
      for (let t = lo; t <= hi + 1e-9; t += PIER_BEAM_STEP_M) {
        const x = ax + ux * t; const z = az + uz * t;
        if (Math.abs(at(x, z) - at(target.x, target.z)) <= target.side / 2) continue;
        if (!allDecks.some((deck) => { const hit = deckOver(deck, x, z, 0); return hit && hit.top < beam.topM - 0.3 && hit.top + PIER_ROAD_CLEAR_M > beam.topM - beam.beamDepthM; })) continue;
        const seen = lidarAt(x, z);
        if (seen !== null && seen > beam.topM - PIER_LIDAR_CUT_BELOW_M) { spared = true; continue; }
        blocked = true; break;
      }
      if (blocked) { spansOpen += 1; console.log(`径間に梁を渡せない（車の通る床がある）: route ${beam.routeM} m 天端 ${beam.topM} m`); continue; }
      beam.beam[end] = [round(ax + ux * s), round(az + uz * s)];
      if (spared) beam.throughBasis = "lidar-surface";
      if (!holds(beam, target)) beam.columns.push({ x: round(target.x), z: round(target.z), sideM: round(target.side), groundM: round(target.ground), phase: target.phase });
      if (legs.includes(target)) target.taken = true;
      spansClosed += 1;
    }
  }
  console.log(`径間に渡した梁: ${spansClosed} 本、どの梁も渡らない径間 ${spansOpen}`);
  // 写真で確かめていない長い張り出しを、物差しの限りまで縮める。物差し：柱の外への張り出しは
  // PIER_OVERHANG_UNVERIFIED_M（2車線の床1枚ぶん）まで、柱1本の梁は、受ける幅 B × 床の中心と柱の中心のずれ e が
  // PIER_SINGLE_BE_MAX_M2 まで。片持ちは、柱の足もと・梁の先・先の下が1枚に切れずに写る写真で確かめた物だけを残す決まりで、
  // 今その写真がある梁は無い。縮めた先の床は、支えの無い所として残る。点群に天端が写っている梁
  // （topBasis が lidar）は測った長さなので縮めない。径間に渡した端は、向こうの柱が梁の柱に入るので、支えのある側。
  let beamsTrimmed = 0;
  for (const bent of result) {
    if (bent.topBasis === "lidar") continue;
    const [[ax, az], [bx, bz]] = bent.beam; const length = Math.hypot(bx - ax, bz - az); if (length < 0.5) continue;
    const ux = (bx - ax) / length; const uz = (bz - az) / length;
    const spots = bent.columns.map((column) => ({ t: (column.x - ax) * ux + (column.z - az) * uz, side: column.sideM }));
    const lo = Math.min(...spots.map((spot) => spot.t - spot.side / 2)); const hi = Math.max(...spots.map((spot) => spot.t + spot.side / 2));
    let from = 0; let to = length;
    from = Math.max(from, lo - PIER_OVERHANG_UNVERIFIED_M);
    to = Math.min(to, hi + PIER_OVERHANG_UNVERIFIED_M);
    if (spots.length === 1) {
      const centre = spots[0].t;
      while ((to - from) * Math.abs((from + to) / 2 - centre) > PIER_SINGLE_BE_MAX_M2) {
        if (centre - from > to - centre) from += PIER_BEAM_STEP_M; else to -= PIER_BEAM_STEP_M;
      }
    }
    if (from < 1e-6 && to > length - 1e-6) continue;
    bent.beam = [[round(ax + ux * from), round(az + uz * from)], [round(ax + ux * to), round(az + uz * to)]];
    bent.overhangTrimmedM = round(from + (length - to)); beamsTrimmed += 1;
  }
  console.log(`写真で確かめていない張り出しを縮めた梁: ${beamsTrimmed} 本`);
  // 組み込む梁の段の所の継ぎ目：柱の上で、高い梁の天端から下げた梁の下面までを1つの塊にする（作者 2026-12-01、2925 m の
  // 見上げに書き込み：高い梁の端を、柱の上で低い梁の下面まで下ろした L の形。重ねただけでは片側の梁が他方にもぐって見えた）。
  // 写真で確かめた組み込みの列（2700・2925 m）だけ。ほかの段の付いた梁は、列ごとに写真で見てから。
  const stepJoint = (beam, spot, [bx0, bz0, vx, vz], topM, bottomM, flag) => ({
    ...beam, topM: round(topM), beamDepthM: round(topM - bottomM), beamWidthM: beam.beamDepthM,
    beam: [[round(bx0 + vx * (spot.t - spot.half)), round(bz0 + vz * (spot.t - spot.half))], [round(bx0 + vx * (spot.t + spot.half)), round(bz0 + vz * (spot.t + spot.half))]],
    columns: [], [flag]: true, stepJoint: true, // 柱は両わきの梁が持つ（継ぎ目は梁の一部）
  });
  // ---- ランプの床を梁に組み込む列（PIER_FRAMED_RAMP_ROWS）：梁は上の1本、ランプの桁は梁の横に取り付く ----
  const frames = new Map(); // ランプの床 → [{ s: 床の中心線に沿った位置, bottom: 梁の下面 }]
  let framedRows = 0;
  for (const [routeM, lowered] of [...PIER_FRAMED_RAMP_ROWS.map((m) => [m, false]), ...PIER_LOWERED_RAMP_ROWS.map((m) => [m, true])]) {
    const row = result.filter((bent) => Math.abs(bent.routeM - routeM) < 0.05);
    if (!row.length) continue;
    const main = row.reduce((p, q) => (q.topM > p.topM ? q : p));
    const [[bx0, bz0], [bx1, bz1]] = main.beam; const length = Math.hypot(bx1 - bx0, bz1 - bz0);
    const vx = (bx1 - bx0) / length; const vz = (bz1 - bz0) / length;
    // 梁の軸の上で、梁の天端より低い路面の床（ランプ）が通る所。
    const crossing = [];
    for (let t = 0; t <= length + 1e-9; t += PIER_BEAM_STEP_M) {
      for (const deck of allDecks) {
        const hit = deckOver(deck, bx0 + vx * t, bz0 + vz * t, 0);
        if (hit && hit.top < main.topM + 3 && hit.top > main.topM - main.beamDepthM - PIER_ROAD_CLEAR_M && main.topM - hit.underside > PIER_STEP_INTRUDE_M) crossing.push({ t, deck, hit });
      }
    }
    if (!crossing.length) continue;
    if (PIER_CENTRED_ON_RAMP_ROWS.some((m) => Math.abs(m - routeM) < 0.05)) {
      // ランプの両わきの柱（ランプの縁の内か、縁にいちばん近い柱）の真ん中を、ランプの縁と縁の真ん中へ動かす。
      const r0 = Math.min(...crossing.map((item) => item.t)); const r1 = Math.max(...crossing.map((item) => item.t));
      const at = main.columns.map((column) => ({ column, t: (column.x - bx0) * vx + (column.z - bz0) * vz })).sort((p, q) => p.t - q.t);
      const left = at.filter((item) => item.t <= (r0 + r1) / 2).pop(); const right = at.find((item) => item.t > (r0 + r1) / 2);
      if (left && right) {
        const shift = (r0 + r1) / 2 - (left.t + right.t) / 2;
        const moved = new Set([left.column, right.column].map((column) => `${column.x},${column.z}`));
        for (const bent of row) for (const column of bent.columns) {
          if (!moved.has(`${column.x},${column.z}`)) continue;
          column.ledgerXZ = [column.x, column.z]; column.x = round(column.x + vx * shift); column.z = round(column.z + vz * shift);
          // 足もとと、1969年の建築限界へ入るかは、動かした先で決め直す（台帳の柱を読む所と同じ決まり）。
          const ground = terrainAt(column.x, column.z); const reference = routeReferenceFor(column.x, column.z);
          column.groundM = round(ground);
          column.phase = Math.abs(reference.lateralM) - column.sideM / 2 <= pierEnvelope.halfWidthM && ground <= elevationFor(reference.distanceM) + pierEnvelope.heightM ? 1 : 0;
        }
        console.log(`ランプの真ん中へ寄せた柱の組: route ${routeM} m ${round(shift)} m（梁の軸に沿って）`);
      }
    }
    const frameTop = Math.min(main.topM, ...crossing.map((item) => (lowered ? item.hit.underside : item.hit.top - PIER_RAMP_SLAB_M)));
    const bottom = frameTop - main.beamDepthM;
    // 同じ列の、梁より下でランプを受けていた梁（段ごとの梁）は外す。
    // 下げた梁に組み込む列では、ランプの下にあった下の段の梁が、下げた梁と重なるので、これも外す。
    for (const bent of row) if (bent !== main && bent.topM < (lowered ? main.topM : frameTop) - 0.3) result.splice(result.indexOf(bent), 1);
    if (frameTop < main.topM - 0.05) {
      // ランプの所だけ梁を下げる。下げる所は、ランプの両わきの柱の中心から中心まで（柱の上で段が変わる）。
      const spots = main.columns.map((column) => ({ column, t: (column.x - bx0) * vx + (column.z - bz0) * vz, half: column.sideM / 2 })).sort((p, q) => p.t - q.t);
      const c0r = Math.min(...crossing.map((item) => item.t)); const c1r = Math.max(...crossing.map((item) => item.t));
      const left = spots.filter((spot) => spot.t <= c0r + spot.half).pop(); const right = spots.find((spot) => spot.t >= c1r - spot.half);
      const c0 = left ? Math.min(c0r, left.t) : 0; const c1 = right ? Math.max(c1r, right.t) : length;
      const piece = (a, b, topM) => ({
        ...main, topM: round(topM),
        beam: [[round(bx0 + vx * a), round(bz0 + vz * a)], [round(bx0 + vx * b), round(bz0 + vz * b)]],
        columns: spots.filter((spot) => spot.t >= a - spot.half - 0.01 && spot.t <= b + spot.half + 0.01).map((spot) => ({ ...spot.column })),
        framed: true,
      });
      const pieces = [];
      if (c0 > 0.5) pieces.push(piece(0, c0 + (left ? left.half : 0), main.topM));
      const lowPiece = piece(c0 - (left && c0 > 0 ? left.half : 0), c1 + (right && c1 < length ? right.half : 0), frameTop);
      if (PIER_HAUNCH_ROWS.some((m) => Math.abs(m - routeM) < 0.05)) lowPiece.haunchM = round(main.beamDepthM * PIER_HAUNCH_OF_DEPTH);
      pieces.push(lowPiece);
      if (c1 < length - 0.5) pieces.push(piece(c1 - (right ? right.half : 0), length, main.topM));
      for (const spot of [c0 > 0.5 ? left : null, c1 < length - 0.5 ? right : null]) if (spot) pieces.push(stepJoint(main, spot, [bx0, bz0, vx, vz], main.topM, frameTop - main.beamDepthM, "framed"));
      result.splice(result.indexOf(main), 1, ...pieces);
    } else {
      main.framed = true;
    }
    // ランプの床ごとに、梁と交わる所（中心線に沿った位置）と、そこでの梁の下面を持つ。
    for (const deck of new Set(crossing.map((item) => item.deck))) {
      const item = crossing.filter((c) => c.deck === deck).reduce((p, q) => (Math.abs(q.hit.lateral) < Math.abs(p.hit.lateral) ? q : p));
      const [fx, fz] = item.hit.foot;
      const pl = deck.polyline; let s = 0; let best = null; let acc = 0;
      for (let i = 0; i + 1 < pl.length; i += 1) {
        const seg = Math.hypot(pl[i + 1][0] - pl[i][0], pl[i + 1][1] - pl[i][1]);
        const u = Math.max(0, Math.min(1, ((fx - pl[i][0]) * (pl[i + 1][0] - pl[i][0]) + (fz - pl[i][1]) * (pl[i + 1][1] - pl[i][1])) / (seg * seg || 1)));
        const d = Math.hypot(pl[i][0] + (pl[i + 1][0] - pl[i][0]) * u - fx, pl[i][1] + (pl[i + 1][1] - pl[i][1]) * u - fz);
        if (!best || d < best) { best = d; s = acc + seg * u; }
        acc += seg;
      }
      const list = frames.get(deck) ?? []; list.push({ s, bottom }); frames.set(deck, list);
    }
    console.log(`ランプを組み込む梁: route ${routeM} m 梁の天端 ${round(frameTop)} m（本線の梁 ${main.topM} m）`);
    framedRows += 1;
  }
  // ランプの桁の下面を、組み込む梁の下面に合わせる（交わる所のあいだは直線で移し、外は1つ先の頂点まで同じ値）。
  // 床の継ぎ目（三軒茶屋入口は 2670 m のすぐ先で2本の OSM の線に分かれる）では、隣の床の端にも同じ下面を渡す。
  const lengthOf = (deck) => deck.polyline.slice(1).reduce((sum, point, i) => sum + Math.hypot(point[0] - deck.polyline[i][0], point[1] - deck.polyline[i][1]), 0);
  for (const [deck, list] of [...frames]) {
    for (const [end, s] of [[deck.polyline[0], 0], [deck.polyline[deck.polyline.length - 1], lengthOf(deck)]]) {
      const near = list.reduce((p, q) => (Math.abs(q.s - s) < Math.abs(p.s - s) ? q : p));
      if (Math.abs(near.s - s) > 10) continue;
      for (const other of allDecks) {
        if (other === deck) continue;
        const otherEnd = [[other.polyline[0], 0], [other.polyline[other.polyline.length - 1], lengthOf(other)]].find(([point]) => Math.hypot(point[0] - end[0], point[1] - end[1]) < 0.05);
        if (!otherEnd) continue;
        const otherList = frames.get(other) ?? [];
        if (!otherList.some((item) => Math.abs(item.s - otherEnd[1]) < 0.05)) otherList.push({ s: otherEnd[1], bottom: near.bottom });
        frames.set(other, otherList);
      }
    }
  }
  for (const [deck, list] of frames) {
    list.sort((p, q) => p.s - q.s);
    console.log(`ランプを組み込む梁: 床 ${deck.id} 交わる所 ${list.map((item) => `${round(item.s)} m（下面 ${round(item.bottom)}）`).join('、')}`);
    const along = [0];
    for (let i = 1; i < deck.polyline.length; i += 1) along.push(along[i - 1] + Math.hypot(deck.polyline[i][0] - deck.polyline[i - 1][0], deck.polyline[i][1] - deck.polyline[i - 1][1]));
    const first = list[0].s; const last = list[list.length - 1].s;
    // 交わる所が頂点とほぼ重なるときも、その外の頂点まで深くする（1か所だけ深い V の形にしない）。
    const lo = along.filter((value) => value < first - 0.5).pop() ?? 0; const hi = along.find((value) => value > last + 0.5) ?? along[along.length - 1];
    const bottomAt = (s) => {
      if (s <= first) return list[0].bottom; if (s >= last) return list[list.length - 1].bottom;
      const k = list.findIndex((item) => item.s >= s); const p = list[k - 1]; const q = list[k];
      return p.bottom + (q.bottom - p.bottom) * ((s - p.s) / (q.s - p.s || 1));
    };
    const depth = deck.deckDepthM ? [...deck.deckDepthM] : deck.polyline.map(() => DECK_GIRDER.depthM);
    // 交わる所の外の頂点は、深くするだけ（浅くして桁の下面を梁より上げない）。
    deck.polyline.forEach((_, i) => { if (along[i] < lo - 1e-6 || along[i] > hi + 1e-6) return; const d = round(deck.deckProfileM[i] - bottomAt(along[i])); depth[i] = along[i] >= first && along[i] <= last ? d : Math.max(depth[i], d); });
    deck.deckDepthM = depth;
    deck.deckBasis = { ...deck.deckBasis, framedOnPiers: "柱の列で梁に組み込む所（PIER_FRAMED_RAMP_ROWS・PIER_LOWERED_RAMP_ROWS）は、桁の下面を梁の下面に合わせた（deckDepthM）。上の1本の梁と桁の側面で受ける形は、Mapillary の街路の写真から読んだ（2026-12-01）" };
    setDeckPhase(deck);
  }
  console.log(`ランプを組み込む梁: ${framedRows} 列`);
  // ---- 段の付いた梁：同じ柱のあいだで重なる2本は、床ごとに受ける梁を1本にする（principles.md「高架と橋脚の形」）----
  // 床の高さで組を分けて梁を作り、径間に渡すので、同じ列の2本が平面で重なる所が残った。重なる所で、
  //   - 低い梁が受ける床の中へ、高い梁が食い込む（梁の天端が床の下面より上で、梁の下面が床の路面より下）所は、高い梁を
  //     切る（route 1920・2225・2670・2925・2955 m：真ん中の径間の低い床（ランプ）を、両側の高い床の梁が貫いていた）。
  //     高い梁が自分の床を受けているだけの所（点群の天端が、床の下面の作り値より少し高いだけ。route 1623 m）は切らない。
  //   - 2本が上下に触れていて（高い梁の下面と低い梁の天端の差が PIER_STEP_TOUCH_M 未満）、低い梁の上の床を高い梁が
  //     受けている所は、低い梁を切る（route 1385・1553 m：同じ床を、天端の差が梁の丈ほどの2本が重なって受けていた）。
  // 切った2本は、端を PIER_STEP_LAP_M だけ重ねて残し、段の付いた1本の梁として見せる。真ん中を切る梁は2本に分ける。
  // 上下に離れた2本（上下2段の枠）は、どちらも柱から柱へ渡る枠なので切らない。
  let stepCuts = 0;
  const lapOf = (p, q) => {
    const [[ax, az], [bx, bz]] = p.beam; const length = Math.hypot(bx - ax, bz - az); if (length < 0.5) return null;
    const ux = (bx - ax) / length; const uz = (bz - az) / length;
    if (q.beam.some(([x, z]) => Math.abs(-(x - ax) * uz + (z - az) * ux) > 1.5)) return null;
    const ts = q.beam.map(([x, z]) => (x - ax) * ux + (z - az) * uz);
    const lo = Math.max(0, Math.min(...ts)); const hi = Math.min(length, Math.max(...ts));
    return hi - lo >= 1 ? { ax, az, ux, uz, length, lo, hi } : null;
  };
  const undersidesAt = (x, z) => allDecks.map((deck) => deckOver(deck, x, z, 0)).filter(Boolean);
  for (let i = 0; i < result.length; i += 1) {
    for (let k = 0; k < result.length; k += 1) {
      const high = result[i]; const low = result[k];
      if (i === k || high.framed || low.framed || high.topM <= low.topM || Math.abs(high.routeM - low.routeM) > PIER_BENT_ALONG_M + 0.1) continue;
      const lap = lapOf(high, low); if (!lap) continue;
      const touching = high.topM - high.beamDepthM - low.topM < PIER_STEP_TOUCH_M;
      const cutHigh = []; const cutLow = [];
      for (let t = lap.lo; t <= lap.hi + 1e-9; t += PIER_BEAM_STEP_M) {
        const x = lap.ax + lap.ux * t; const z = lap.az + lap.uz * t;
        const hits = undersidesAt(x, z);
        const lowCarries = (hit) => hit.underside - low.topM >= -0.3 && hit.underside - low.topM <= PIER_BEAM_UNDER_DECK_M;
        if (hits.some((hit) => lowCarries(hit) && hit.underside < high.topM - 0.3 && hit.top > high.topM - high.beamDepthM)) cutHigh.push(t);
        else if (touching && hits.some((hit) => hit.underside >= high.topM - 0.3 && hit.underside - high.topM <= PIER_BEAM_UNDER_DECK_M)) cutLow.push(t);
      }
      for (const [beam, cuts] of [[high, cutHigh], [low, cutLow]]) {
        if (cuts.length < 2) continue;
        // 切る範囲を、梁の軸の上の [c0, c1] にする（high の軸で測った t を、その梁の軸へ移す）。
        const [[bx0, bz0], [bx1, bz1]] = beam.beam; const length = Math.hypot(bx1 - bx0, bz1 - bz0);
        const vx = (bx1 - bx0) / length; const vz = (bz1 - bz0) / length;
        const own = (t) => (lap.ax + lap.ux * t - bx0) * vx + (lap.az + lap.uz * t - bz0) * vz;
        let c0 = Math.min(own(cuts[0]), own(cuts[cuts.length - 1])); let c1 = Math.max(own(cuts[0]), own(cuts[cuts.length - 1]));
        // 柱の上は切らない（柱の面までは梁を残す）。端に近い切り口は、端まで切る。
        const spots = beam.columns.map((column) => ({ column, t: (column.x - bx0) * vx + (column.z - bz0) * vz, half: column.sideM / 2 }));
        for (const spot of spots) {
          if (spot.t + spot.half > c0 && spot.t < (c0 + c1) / 2) c0 = spot.t + spot.half;
          if (spot.t - spot.half < c1 && spot.t >= (c0 + c1) / 2) c1 = spot.t - spot.half;
        }
        if (c0 < 1) c0 = 0; if (c1 > length - 1) c1 = length;
        // 段の所で重ねるのは、上の梁の下にもぐる低い梁の端だけ。高い梁の端は、低い床に食い込まないよう柱の面で止める。
        const lapM = beam === low ? PIER_STEP_LAP_M : 0;
        c0 = c0 > 0 ? c0 + lapM : 0; c1 = c1 < length ? c1 - lapM : length;
        if (c1 - c0 < 1) continue;
        const piece = (a, b) => ({
          ...beam,
          beam: [[round(bx0 + vx * a), round(bz0 + vz * a)], [round(bx0 + vx * b), round(bz0 + vz * b)]],
          columns: spots.filter((spot) => spot.t >= a - spot.half && spot.t <= b + spot.half).map((spot) => spot.column),
          stepped: true,
        });
        // 低い梁の切れ端のうち、全部が上の梁の下に隠れる物（上の梁が受ける柱の上の短い残り）は残さない。
        const under = (a, b) => beam === low && [a, b].every((t) => { const x = bx0 + vx * t; const z = bz0 + vz * t; const u = (x - lap.ax) * lap.ux + (z - lap.az) * lap.uz; return u >= -0.5 && u <= lap.length + 0.5; });
        const pieces = [];
        if (c0 > 0.5 && !under(0, c0)) pieces.push(piece(0, c0));
        if (c1 < length - 0.5 && !under(c1, length)) pieces.push(piece(c1, length));
        console.log(`段の付いた梁: route ${beam.routeM} m 天端 ${beam.topM} m の ${round(c0)}〜${round(c1)} m を切る（${beam === high ? "低い床に食い込む" : "同じ床を上の梁が受ける"}）`);
        result.splice(result.indexOf(beam), 1, ...pieces); stepCuts += 1;
        i = -1; break;
      }
      if (i === -1) break;
    }
  }
  console.log(`段の付いた梁: 切った梁 ${stepCuts} 本`);
  // 受ける低い梁の無い所で、梁が低い床の中を通る所は、その所だけ梁を床の下面まで下げる（段の付いた梁）。下げた所は、
  // 両わきの柱の面から面まで（端に近ければ端まで）。route 2637・2700 m：上り・下りの本線の床にはさまれて低い床（ランプ）が
  // 通り、2本の柱をつなぐ本線の高さの梁が、その床を 1.2〜3.3 m 貫いていた。route 1885 m：柱のあいだの低い床。
  let stepsLowered = 0;
  for (let n = 0; n < result.length; n += 1) {
    const beam = result[n];
    if (beam.stepped || beam.framed) continue; // 上の重なりの所で、もう段を付けた梁・ランプを組み込む梁
    const [[bx0, bz0], [bx1, bz1]] = beam.beam; const length = Math.hypot(bx1 - bx0, bz1 - bz0); if (length < 2) continue;
    const vx = (bx1 - bx0) / length; const vz = (bz1 - bz0) / length;
    const inside = [];
    for (let t = 0; t <= length + 1e-9; t += PIER_BEAM_STEP_M) {
      const hits = undersidesAt(bx0 + vx * t, bz0 + vz * t).filter((hit) => hit.underside < beam.topM - PIER_STEP_INTRUDE_M && hit.top > beam.topM - beam.beamDepthM);
      if (hits.length) inside.push({ t, underside: Math.min(...hits.map((hit) => hit.underside)) });
    }
    if (inside.length * PIER_BEAM_STEP_M < 1) continue;
    const spots = beam.columns.map((column) => ({ column, t: (column.x - bx0) * vx + (column.z - bz0) * vz, half: column.sideM / 2 })).sort((p, q) => p.t - q.t);
    let c0 = inside[0].t; let c1 = inside[inside.length - 1].t;
    // 下げる所を、両わきの柱の中心まで広げる（柱の上で段が変わる）。柱が無い側は梁の端まで。
    const left = spots.filter((spot) => spot.t <= c0 + spot.half).pop(); const right = spots.find((spot) => spot.t >= c1 - spot.half);
    c0 = left ? Math.min(c0, left.t) : 0; c1 = right ? Math.max(c1, right.t) : length;
    if (c0 < 1) c0 = 0; if (c1 > length - 1) c1 = length;
    const lowTop = Math.min(...inside.map((spot) => spot.underside));
    const piece = (a, b, topM) => ({
      ...beam, topM: round(topM),
      beam: [[round(bx0 + vx * a), round(bz0 + vz * a)], [round(bx0 + vx * b), round(bz0 + vz * b)]],
      columns: spots.filter((spot) => spot.t >= a - spot.half - 0.01 && spot.t <= b + spot.half + 0.01).map((spot) => ({ ...spot.column })),
      stepped: true,
    });
    const pieces = [];
    if (c0 > 0.5) pieces.push(piece(0, c0 + (left ? left.half : 0), beam.topM));
    pieces.push(piece(c0 - (left && c0 > 0 ? left.half : 0), c1 + (right && c1 < length ? right.half : 0), lowTop));
    if (c1 < length - 0.5) pieces.push(piece(c1 - (right ? right.half : 0), length, beam.topM));
    if (pieces.some((item) => !item.columns.length)) continue;
    console.log(`段の付いた梁: route ${beam.routeM} m 天端 ${beam.topM} m の ${round(c0)}〜${round(c1)} m を、低い床の下面 ${round(lowTop)} m まで下げる`);
    result.splice(n, 1, ...pieces); n += pieces.length - 1; stepsLowered += 1;
  }
  console.log(`段の付いた梁: 下げた所 ${stepsLowered}`);
  // 2本の梁に載る柱（上下2段の梁を受ける柱）は、高い方の梁まで立つ1本。低い方の梁の側の記録には beamOnly を付け、
  // 梁の径間を決めるためだけに残す（柱としては描かない・干渉の台帳にも数えない）。
  const holders = new Map();
  for (const bent of result) for (const record of bent.columns) {
    const id = `${record.x},${record.z}`;
    const list = holders.get(id); if (list) list.push({ bent, record }); else holders.set(id, [{ bent, record }]);
  }
  for (const list of holders.values()) {
    if (list.length < 2) continue;
    const tallest = list.reduce((p, q) => (q.bent.topM > p.bent.topM ? q : p));
    for (const item of list) if (item !== tallest) item.record.beamOnly = true;
  }
  result.sort((p, q) => p.routeM - q.routeM);
  console.log(`点群で測った梁: 合わせた梁 ${beamsSnapped} 本、足した梁 ${beamsAdded} 本`);
  const legsTaken = legs.filter((leg) => leg.taken).length;
  unsupported = legs.length - legsTaken + unsupported;
  console.log(`門型の脚 ${legsTaken} 本`);
  // 下に暗い鋼板を巻いた柱（写真で場所が決まる柱だけ。柱のデータの jacketM＝地面からの高さ）。
  for (const bent of result) for (const record of bent.columns) {
    const source = everyColumn.find((column) => Math.hypot(column.x - record.x, column.z - record.z) < 0.05);
    if (source?.jacketM) record.jacketM = source.jacketM;
  }
  console.log(`首都高の橋脚（道路台帳附図）: 柱 ${columns.length + legsTaken} 本（真上に床が無く置かなかった物 ${unsupported}）、梁 ${result.length} 本、建築限界へ入る柱 ${result.flatMap((bent) => bent.columns).filter((column) => column.phase && !column.beamOnly).length} 本`);
  return {
    basis: "柱の位置は道路台帳附図（国道246号）から読んだ値。梁の天端は、床の縁の外へはみ出して点群に写る所はその標高（topBasis が lidar）。写らない所は、真上の床（点群で測った路面から桁の深さを引いた下面。三軒茶屋は PLATEAU の brid の下面）まで。梁の丈・奥行きは柱の1辺（池尻大橋駅 北口の写真の見え方）。相手の柱を読めていない柱は、梁を床の縁へ伸ばしていない。",
    source: pierDoc.source,
    rangeM: [939, Math.round(ROUTE_LENGTH)],
    bents: result,
  };
})();

const out = {
  schemaVersion: "0.1.0",
  id: "tamaden-modern-streets-osm-v1",
  frame: "tamaden-local-enu-v1",
  representedYear: 2025,
  edition: "2025",
  licence: odblLicence("現代editionの街路網（線形・幅・交差点面）はすべてこのファイルにある。"),
  provenance: {
    geometry: graph.provenance.geometry,
    topology: graph.provenance.topology,
    width: {
      basis: graph.widthSummary.method,
      sourceMasterIds: graph.widthSummary.sourceMasterIds,
      sourceRepresentedYear: graph.widthSummary.sourceRepresentedYear,
      note: graph.widthSummary.note,
    },
    branchPoint: {
      sharedUpstream: graph.id,
      note:
        "1969年editionと同じ road graph から作る。適用していない1969年化は、種別による時代却下、"
        + "軌道traceからの併用区間車道生成、中央分離帯の埋立、後年道路の除去、REF-WRD-OSM-ERA-OVERRIDES、"
        + "1969年縁石への側道寄せ。したがってこのファイルには復元レベル（level）が無い。",
      keptButRejectedFor1969: keptButRejectedFor1969.length,
      motorwayEdges: motorway.length,
      motorwayNames: namedMotorway,
    },
    declaredFallbackWidth: {
      widthM: DECLARED_MINOR_WIDTH_M,
      sourceId: minorStreet.id,
      basis: "assumed",
      note: "PLATEAU路面で幅を実測できなかった街路の代替値。1969年editionと同じ宣言値を流用しているが、これは幅の慣習であって年代の主張ではない。個々の道路の widthBasis を見ること。",
    },
    terrain: "shared-with-historical-edition: public/tamaden-1969/corridor-runtime-v1.json",
    elevation: {
      basis: "osm-layer-plus-measured-deck-height",
      lidar: {
        source: lidarDeck.source,
        method: lidarDeck.method,
        fixedPoints: deckStats.lidarFixedPoints,
        lidarMinusBridM: deckStats.lidarVsBridM,
        note: "brid の無い所の床の高さと左右の縁は、点群の床の上の面で測った。トンネル、層がもっと高い首都高が近くを通る点、brid の継ぎ目の近くは測らず、前後の測れた高さのあいだを網で均す。lidarMinusBridM は brid の床面と点群の両方がある点での差（点群 − brid）。",
      },
      switchedAt: "PLATEAU bridの床面（OuterFloorSurface）の上にあるかどうかで、中心線を2 mごとに判定する。道路1本ごとに距離程で振り分けていた以前の方法は、区境をまたぐ首都高に約260–290 mの空白を作っていた（2026-10-07）。",
      derivedProfile: `bridの端の床面高を錨にし、中心線に沿って±${DECK_SMOOTH_HALF_WINDOW_M} mで均した地形＋床面高へ${DECK_ANCHOR_BLEND_M} mで戻す。首都高以外の layer>0（川の橋など）は地面の道として描く。`,
      girder: DECK_GIRDER,
      note: "OSMの `layer` は相対的な上下関係しか言わない。bridの無い所の高さは、点群で測れた点はその値（lidar）。測れない点だけ、PLATEAUのbrid（route 0–939 m、首都高速3号渋谷線）の床面を回廊の地形高と比べた中央値 6.5 m（軌道から25 m以内、n=467/1393）を地形に足した値へ弱く引く。",
      measuredDeckAboveTerrainM: 6.5,
      measuredFrom: "public/tamaden-1969/modern/elevated-v1.json 首都高速3号渋谷線 OuterFloorSurface",
      plateauModelledRangeM: [0, 939],
    },
    runtimeDistribution: true,
  },
  // Declared, as in the 1969 layer: no survey of this corridor gives a footway
  // width per street, and the renderer lays the footway off each street's own
  // half-width rather than at a fixed offset from anything.
  footway: {
    widthM: 3.28,
    minStreetWidthM: 12,
    kerbStandoffM: 0.15,
    basis: "declared-assumption",
  },
  roads,
  junctions,
};

console.log(`graph: ${graph.nodes.length} nodes, ${graph.edges.length} edges`);
console.log(`carriageways kept: ${roads.length} (${measuredCount} PLATEAU-measured widths, ${roads.length - measuredCount} declared)`);
console.log(`excluded as non-carriageway: ${[...excludedKinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(" ")}`);
console.log(`junction faces: ${junctions.length}`);
console.log(`elevated roads: ${plateauDecks + derivedDecks} (${plateauDecks} left to the PLATEAU brid layer, ${derivedDecks} drawn from the OSM layer tag at a derived height)`);
console.log(`kept here but rejected by the 1969 build: ${keptButRejectedFor1969.length} edges, of which ${motorway.length} motorway`);
console.log(`  ${namedMotorway.join(" / ")}`);
const bytes = reportPackageBytes("\nmodern street layer", out);

// ---- route 250 m タイルへ分ける ----
//
// 街路は一括で読むと gzip 130,475 byte で、現代editionの初回転送の56%を占めて
// いた。建物は既にタイルなのに街路だけ全部読むのは筋が通らないし、F03で回廊が
// ほぼ倍になれば同じだけ増える。
//
// 分け方：道路1本を**距離程で1タイルへ**入れる。2タイル以上にまたがる道路
// （実測192本＝9.8%、生64,152 byte）は玉川通りのような幹線なので、窓から外れて
// 消えると走っている道が無くなる。それらは `base` に入れて常に読む。
// 交差点面も距離程でタイルへ入れる。歩道は runtime が「いま載っている道路と
// 交差点の合成」から作り直すので、タイルの境で切れ目が出ない。
const routeSpan = (points) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of points) {
    const reference = routeReferenceFor(x, z);
    if (reference.distanceM < lo) lo = reference.distanceM;
    if (reference.distanceM > hi) hi = reference.distanceM;
  }
  return [lo, hi];
};
const tileCount = Math.ceil(ROUTE_LENGTH / TILE_M);
const tileOf = (distanceM) => Math.max(0, Math.min(tileCount - 1, Math.floor(distanceM / TILE_M)));
const baseRoads = [];
const tileRoads = Array.from({ length: tileCount }, () => []);
for (const road of roads) {
  const [lo, hi] = routeSpan(road.polyline);
  // 外挿した高架は常に読む。窓の外で消えると、遠くを見たとき高架がそこで
  // 途切れる（2026-10-07）。本数が少なく軽い。
  if (tileOf(lo) !== tileOf(hi) || road.deckSource === "derived-from-osm-layer" || road.deckSource === "plateau-brid-parapet") baseRoads.push(road);
  else tileRoads[tileOf(lo)].push(road);
}
const tileJunctions = Array.from({ length: tileCount }, () => []);
for (const junction of junctions) {
  tileJunctions[tileOf(routeReferenceFor(junction.x, junction.z).distanceM)].push(junction);
}

const shared = { ...out };
delete shared.roads;
delete shared.junctions;
const tilePayloads = tileRoads.map((tileRoadList, id) => ({
  schemaVersion: "0.1.0",
  id: `tamaden-modern-streets-osm-tile-${id}`,
  frame: "tamaden-local-enu-v1",
  licence: out.licence,
  roads: tileRoadList,
  junctions: tileJunctions[id],
}));
// 田園都市線の出入口の上屋（歩道に立つ、地下への階段の覆い）。1969年には無い（新玉川線は 1977年開業）。
// 屋根の長方形と高さは点群から（measure-station-entrance-lidar.py）。長方形として測れた物だけ立てる。
// 作り（柱・屋根の縁・腰壁・ガラス・板）の寸法と、口の向きは写真から（reference/annotations/tamaden-station-entrance-photo-v1.json）。
// 写真の無い出入口の口の向きは、OSM の出入口の点が長方形の中心からどちらの端へ寄っているかで決める。
const stationEntrances = (() => {
  const doc = readJson("reference/geospatial-derived/tamaden-station-entrance-lidar-v1.json");
  const photo = readJson("reference/annotations/tamaden-station-entrance-photo-v1.json");
  const list = [];
  for (const source of doc.entrances) {
    if (!source.rect) continue;
    const [x, z] = source.rect.centreM;
    const ground = terrainAt(x, z);
    if (ground === null) continue;
    const reference = routeReferenceFor(x, z);
    const seen = photo.mouths.find((item) => item.osmNode === source.osmNode);
    const toward = seen?.toward;
    const mouth = toward ? (source.rect.axis[0] * toward[0] + source.rect.axis[1] * toward[1] >= 0 ? 1 : -1) : (source.nodeAlongAxisM >= 0 ? 1 : -1);
    list.push({
      name: source.name,
      x, z, axis: source.rect.axis, lengthM: source.rect.lengthM, widthM: source.rect.widthM,
      groundM: Number(ground.toFixed(2)), roofM: Number((ground + source.roofAboveGroundM).toFixed(2)),
      mouth, mouthBasis: toward ? seen.basis : "osm-node-offset",
      roofOverGroundRgb: source.roofOverGroundRgb,
      routeM: Number(reference.distanceM.toFixed(1)), lateralM: Number(reference.lateralM.toFixed(1)),
    });
  }
  console.log(`station entrances: ${list.length} / ${doc.entrances.length}`);
  const { how: _how, ...form } = photo.form;
  return { basis: "tokyo-pointcloud-2024-roof-rectangle+commons-photos", source: doc.source, form, tileOverSignLinearRgb: photo.tileOverSignLinearRgb, entrances: list };
})();
const basePayload = {
  ...shared,
  id: "tamaden-modern-streets-osm-base-v1",
  note: "2タイル以上にまたがる道路。窓から外れて消えると走っている道が無くなるので常に読む。",
  roads: baseRoads,
  junctions: [],
  expresswayPiers,
  stationEntrances,
};
const index = {
  ...shared,
  id: "tamaden-modern-streets-osm-index-v1",
  tileLengthM: TILE_M,
  base: { path: "streets-base.json", roadCount: baseRoads.length },
  tiles: tilePayloads.map((payload, id) => ({
    id,
    fromM: id * TILE_M,
    toM: Math.min(ROUTE_LENGTH, (id + 1) * TILE_M),
    path: `streets-${id}.json`,
    roadCount: payload.roads.length,
    junctionCount: payload.junctions.length,
  })),
};

const gzipOf = (value) => gzipSync(JSON.stringify(value), { level: 9 }).length;
const indexBytes = gzipOf(index);
const baseBytes = gzipOf(basePayload);
const tileBytes = tilePayloads.map(gzipOf);
console.log(`\nstreet tiles: base ${baseRoads.length} roads / gzip ${baseBytes.toLocaleString()} byte, index gzip ${indexBytes.toLocaleString()} byte`);
tilePayloads.forEach((payload, id) => {
  console.log(`  tile ${id}: ${payload.roads.length} roads, ${payload.junctions.length} junctions / gzip ${tileBytes[id].toLocaleString()} byte`);
});
const initial = indexBytes + baseBytes + tileBytes[0] + tileBytes[1];
console.log(`street total gzip ${(indexBytes + baseBytes + tileBytes.reduce((a, b) => a + b, 0)).toLocaleString()} byte`);
console.log(`初回転送（index + base + 起点タイル2枚）: gzip ${initial.toLocaleString()} byte（一括読みは ${gzipOf(out).toLocaleString()} byte）`);
console.log(`走行中の追加転送: 最大 gzip ${Math.max(...tileBytes).toLocaleString()} byte / タイル`);

// ---- 大橋JCT のループ ---------------------------------------------------------
// 屋根の升は点群から（measure-ohashi-loop-lidar.py）。出荷側で、升の角ごとの屋根の高さと、縁の壁の足もとの
// 地面の高さを足す。描く側は、升ごとの屋根の面と、縁（隣がループの外の辺）の壁を地面まで作る。
const ohashiLoop = (() => {
  const doc = readJson("reference/geospatial-derived/tamaden-ohashi-loop-lidar-v1.json");
  const [nx, nz] = doc.size; const cell = doc.method.cellM; const [x0, z0] = doc.originM;
  const at = (i, k) => (i < 0 || k < 0 || i >= nx || k >= nz || doc.heightsCm[k * nx + i] < 0 ? null : doc.heightsCm[k * nx + i] / 100);
  // 角の高さ：まわり4升のうち、ループの中の升の平均。角の地面：地形。
  const cornerRoofCm = []; const cornerGroundCm = [];
  for (let k = 0; k <= nz; k += 1) {
    for (let i = 0; i <= nx; i += 1) {
      const around = [at(i - 1, k - 1), at(i, k - 1), at(i - 1, k), at(i, k)].filter((v) => v !== null);
      cornerRoofCm.push(around.length ? Math.round((around.reduce((p, q) => p + q, 0) / around.length) * 100) : -1);
      const ground = around.length ? terrainAt(x0 + i * cell, z0 + k * cell) : null;
      cornerGroundCm.push(ground === null ? -1 : Math.round(ground * 100));
    }
  }
  const cells = doc.heightsCm.map((v) => (v < 0 ? 0 : 1));
  console.log(`大橋JCT のループ: ${cells.reduce((p, q) => p + q, 0)} 升（${cell} m）`);
  return {
    schemaVersion: "0.1.0",
    id: "tamaden-modern-ohashi-loop-v1",
    frame: "tamaden-local-enu-v1",
    representedYear: 2025,
    basis: "屋根の高さと範囲は点群（東京都 区部点群データ 2024年度）の升。壁は縁から地面まで。屋根の色は点群の色の、屋根 ÷ 幹線道路の路面の比。",
    attribution: doc.source.attribution,
    licence: doc.source.licence,
    originM: doc.originM, cellM: cell, size: doc.size,
    roofOverRoadRgb: doc.roofOverRoadRgb,
    cells: cells.join(""),
    cornerRoofCm, cornerGroundCm,
  };
})();

if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, "ohashi-loop-v1.json"), JSON.stringify(ohashiLoop), "utf8");
  writeFileSync(OUT_PATH, `${bytes.json}\n`, "utf8");
  writeFileSync(resolve(OUT_DIR, "streets-index.json"), JSON.stringify(index), "utf8");
  writeFileSync(resolve(OUT_DIR, "streets-base.json"), JSON.stringify(basePayload), "utf8");
  tilePayloads.forEach((payload, id) => {
    writeFileSync(resolve(OUT_DIR, `streets-${id}.json`), JSON.stringify(payload), "utf8");
  });
  console.log(`\nwrote ${OUT_PATH} および streets-index/base/0..${tileCount - 1}  (ODbL 1.0, © OpenStreetMap contributors)`);
} else {
  console.log("\n--write を付けると public/tamaden-1969/modern/ へ書き込みます。");
}
