// 現代editionの路面を、PLATEAU tran LOD3.0 の実測三角形で置き換える。
//
// 何であって何でないか（2026-10-07 実測、outputs/plateau-lod3-probe-2026-10-07）：
//
//   - 渋谷区の「都市再生緊急整備地域」1.41 km² だけにある。目黒区・世田谷区は
//     LOD2まで。軌道軸の下で覆われているのは距離程 0–100 と 400–950 m で、
//     100–400 m（大坂の登り）は軸の下に無い。
//   - 面は**すべて三角形**で、高さは実測（mm）。区分は 車道部(1000)・車道交差部
//     (1020)・歩道部(2000)・島(Aux 3000) の4つだけ。車線・区画線は無い。
//   - **縁石の段差は無い。** 車道と歩道は境の頂点を共有し、高さの差は中央値
//     0.0 cm（n=525）、立ち上がり面は0枚。段差はruntimeで宣言値から作る
//     （REF-WRD-MODERN-ROAD-LOD3-SURFACE）。
//   - 首都高3号線の床版（地形+3 m超）と玉川通り地下車道の掘割（地形−1.5 m未満）も
//     同じ面として入っている。高架はbridが実測で描いているので二重にしない。掘割は
//     10 m格子の地形を削れないので描かない（描くと地面の下に沈んで見えない）。
//
// 加工は3つだけで、どれも記録してtileへ載せる：
//
//   1. 軌道の近くだけ、路面高を軌道へ寄せる。現代editionの街路は軌道で
//      `レール − 0.13 m` に揃っている（地形のformationCut 0.3 m ＋ 街路の
//      持ち上げ 0.17 m）。LOD3の実測は軸の下で ±0.3 m ほど上下するので、
//      そのままだとレールが路面に埋まる。軸から CORE_M までは軌道の高さ、
//      FEATHER_M で実測へ戻す。
//   2. 地形を路面の下へ下げる量を出す。10 m格子は路面より最大0.5 m高い所があり、
//      実測路面を置くと地面が突き抜ける。下げるだけで上げない。
//   3. OSM街路を消す範囲（2 mセルの被覆）を出す。同じ道を二重に描かない。
//
//   node content/tamaden-1969/scripts/build-runtime-modern-road-lod3.mjs [--write]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

import { plateauToRuntime } from "../runtime/geospatialTransform.ts";
import { routeX, routeZ, elevationFor, trackCentreSpacing_m, SHARED_TRACK_START, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";
import { EMBEDDED_PAVING, RAIL_HALF_GAUGE_M } from "../runtime/trackGeometry.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { reportPackageBytes } from "./lib/corridor-package.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const WRITE = process.argv.includes("--write");
const ZIP_PATH = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025/13113_shibuya-ku_pref_2025_citygml_1_op.zip");
const MASTER_ID = "REF-GEO-PLATEAU-13113-2025";
const GRID_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-runtime-v1.json");
const OUT_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern/road-lod3");

/** 建物（build-runtime-modern-buildings.mjs）と同じ250 m。道だけ手前で終わらせない。 */
const CORRIDOR_HALF_WIDTH_M = 250;
/** route 250 m のタイル。街路・建物タイルと同じ刻みで、窓を1つで済ませる。 */
const TILE_M = 250;
/** 地形からこれ以上高い面は高架の床版（首都高）。bridが描く。 */
const ELEVATED_ABOVE_TERRAIN_M = 3;
/** 地形からこれ以上低い面は掘割（地下車道の出入口）。 */
const SUNKEN_BELOW_TERRAIN_M = 1.5;
/** 現代の街路が軌道で載っている高さ（レール基準）。0.3 − 0.17。 */
const TRACK_ROAD_BELOW_RAIL_M = 0.13;
/** 軸からここまでは軌道の高さ。複線（2.8 m、2026-11-01 に3.2 mから）の外側レール＋補修帯は約2.4 m で、4 m はその外の余裕を含む。 */
const CORE_M = 4;
/** ここで実測へ戻りきる。歩道（軸から約4–10 m）の縁石が軌道に潰されない幅。 */
const FEATHER_M = 10;
/**
 * 寄せるのは軌道と路面の差がこれ以内のところ。SETTLE_FADE_M までに寄せなく
 * なる。間で半端に寄せると、路面がレールの上に数cm残る（距離程18 m、渋谷の
 * 専用軌道の脇で0.07 m、2026-10-07のtestで検出）。
 */
const SETTLE_ONLY_WITHIN_M = 0.8;
const SETTLE_FADE_M = 1.2;
/**
 * 軌道の近くで割る辺の長さの上限。現代の街路の帯が地形を拾う刻み（4 m、
 * buildRoadGeometries の DRAPE_STEP_M）と同じ。2 mにすると三角形が4倍
 * （86,175）、タイルが最大141 KB gzipになった。
 */
const REFINE_EDGE_M = 4;
/**
 * 併用軌道の区間では、線路の舗装の縁（軌道の中心から）で路面を割る。縁の内側は舗装の下に隠れるので書き出さず
 * （島・歩道が線路の上に出ない）、縁の外側はレール面のすぐ下まで上げる。前は縁の外も 0.13 m 下で、すり付けの斜面（2.5 m で
 * 0.22 m）と浅く交わるので、路面の数 cm の揺れで、舗装の境が横に大きくうねって見えた。
 */
const PAVING_EDGE_M = trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;
/** 割る線。舗装の縁の少し内側（舗装の下）で、ここから外は縁の外の高さ。 */
const PAVING_CUT_M = PAVING_EDGE_M - 0.05;
/** 割らない両端の三角形で、舗装の下の低い高さから上げる幅。 */
const PAVING_RISE_M = 0.25;
/** 縁の外の路面の高さ（レールの高さから下へ）。 */
const PAVING_ROAD_BELOW_RAIL_M = 0.02;
/** 併用軌道の始まりと、次の路面（区境から先の road-area、0.13 m 下）の手前で、この長さで前の高さへ移す。 */
const PAVING_EASE_M = 15;
const PAVING_TO_M = 925;
/** 地形を路面のこれだけ下へ置く。地形の三角形は対角で折れるのでその余裕。 */
const TERRAIN_BELOW_ROAD_M = 0.25;
/** OSM街路を消すかを判定するセル。OSMの帯は4 m刻みなので、その半分。 */
const COVER_CELL_M = 2;
/**
 * 1つの格子点を下げる上限。急斜面の際（道玄坂の擁壁、高架の取付け）では、
 * 路面の点を囲む格子点の1つが10 m先の斜面の上にあり、全部を路面の下へ
 * 揃えると6 m掘ることになる。それは建物や斜面の下の地面を壊す。上限で止め、
 * 止まった点の数は報告する（そこは地形が路面を突き抜けうる）。
 */
const MAX_TERRAIN_LOWER_M = 1.5;

const CLASS_BY_FUNCTION = {
  "T1000": "carriageway", // 車道部
  "T1020": "junction", // 車道交差部
  "T2000": "footway", // 歩道部
  "A1000": "carriageway", // 車道部（補助交通領域）
  "A3000": "island", // 島
};

// ---------------------------------------------------------------- inputs ----
const zipSha256 = createHash("sha256").update(readFileSync(ZIP_PATH)).digest("hex");
const grid = JSON.parse(readFileSync(GRID_PATH, "utf8")).heightGrid;
function gridHeight(x, z) {
  const fx = (x - grid.originX) / grid.stepM;
  const fz = (z - grid.originZ) / grid.stepM;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= grid.cols - 1 || j >= grid.rows - 1) return null;
  const h = [grid.heightsM[j * grid.cols + i], grid.heightsM[j * grid.cols + i + 1], grid.heightsM[(j + 1) * grid.cols + i], grid.heightsM[(j + 1) * grid.cols + i + 1]];
  if (h.some((v) => v === null)) return null;
  const tx = fx - i;
  const tz = fz - j;
  return (h[0] * (1 - tx) + h[1] * tx) * (1 - tz) + (h[2] * (1 - tx) + h[3] * tx) * tz;
}

// 軸の索引。1 m刻みの点を10 mのバケットへ入れ、近い点を探す。
const AXIS_STEP_M = 1;
const BUCKET_M = 10;
const axis = new Map();
for (let d = 0; d <= ROUTE_LENGTH; d += AXIS_STEP_M) {
  const x = routeX(d);
  const z = routeZ(d);
  const key = `${Math.floor(x / BUCKET_M)},${Math.floor(z / BUCKET_M)}`;
  if (!axis.has(key)) axis.set(key, []);
  axis.get(key).push([x, z, d]);
}
/** 軸までの水平距離と、その点の距離程。`limit`より遠ければnull。 */
function nearestAxis(x, z, limit) {
  const reach = Math.ceil(limit / BUCKET_M);
  const bx = Math.floor(x / BUCKET_M);
  const bz = Math.floor(z / BUCKET_M);
  let best = Infinity;
  let bestD = 0;
  for (let i = bx - reach; i <= bx + reach; i += 1) {
    for (let j = bz - reach; j <= bz + reach; j += 1) {
      for (const [px, pz, d] of axis.get(`${i},${j}`) ?? []) {
        const q = (px - x) ** 2 + (pz - z) ** 2;
        if (q < best) { best = q; bestD = d; }
      }
    }
  }
  const dist = Math.sqrt(best);
  return dist <= limit ? { dist, d: bestD } : null;
}

const smoothstep = (a, b, t) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
/** 併用軌道の舗装の縁にそろえる割合。区間の両端で0。 */
const pavingShare = (d) => Math.min(smoothstep(SHARED_TRACK_START, SHARED_TRACK_START + PAVING_EASE_M, d), 1 - smoothstep(PAVING_TO_M - PAVING_EASE_M, PAVING_TO_M, d));
/** 1. 軌道の近くの路面高。軸から CORE_M までは軌道、FEATHER_M で実測。 */
function settledHeight(x, y, z) {
  const near = nearestAxis(x, z, FEATHER_M + 1);
  if (!near) return { y, moved: 0 };
  const raise = pavingShare(near.d) * smoothstep(PAVING_CUT_M - PAVING_RISE_M, PAVING_CUT_M, near.dist);
  const track = elevationFor(near.d) - TRACK_ROAD_BELOW_RAIL_M + (TRACK_ROAD_BELOW_RAIL_M - PAVING_ROAD_BELOW_RAIL_M) * raise;
  // 軌道と路面が離れているところでは寄せない。距離程186–191 mでは現代の道が
  // 1969年の専用軌道の築堤を1.7 m下でくぐる——そこへ道を持ち上げれば、
  // 2025年に無いもののために2025年の道を曲げることになる。軌道がその路面の
  // 中を走っていた区間（差が数十cm）だけを寄せる。
  const w = (1 - smoothstep(CORE_M, FEATHER_M, near.dist))
    * (1 - smoothstep(SETTLE_ONLY_WITHIN_M, SETTLE_FADE_M, Math.abs(track - y)));
  const settled = y + (track - y) * w;
  return { y: settled, moved: settled - y };
}

// --------------------------------------------------------------- extract ----
const entries = execFileSync("unzip", ["-Z1", ZIP_PATH], { maxBuffer: 1 << 28 }).toString().split("\n")
  .filter((name) => /^udx\/tran\/\d+_tran_6697_op\.gml$/.test(name));

const stats = {
  meshesWithLod3: [],
  trianglesSeen: 0,
  outsideCorridor: 0,
  elevatedDropped: 0,
  sunkenDropped: 0,
  outsideTerrain: 0,
  kept: 0,
  byClass: {},
  unknownFunction: {},
  settledVertices: 0,
  maxSettleM: 0,
};
const triangles = []; // { cls, p: [[x,y,z]x3], d }
for (const entry of entries) {
  const xml = execFileSync("unzip", ["-p", ZIP_PATH, entry], { maxBuffer: 1 << 30 }).toString();
  if (!xml.includes("lod3MultiSurface")) continue;
  stats.meshesWithLod3.push(entry.match(/(\d+)_tran/)[1]);
  for (const match of xml.matchAll(/<tran:(Auxiliary)?TrafficArea [^>]*>([\s\S]*?)<\/tran:(?:Auxiliary)?TrafficArea>/g)) {
    const block = match[2];
    const surface = block.match(/<tran:lod3MultiSurface>([\s\S]*?)<\/tran:lod3MultiSurface>/);
    if (!surface) continue;
    const fn = (match[1] ? "A" : "T") + (block.match(/<tran:function[^>]*>(\d+)/) ?? [])[1];
    const cls = CLASS_BY_FUNCTION[fn];
    for (const list of surface[1].matchAll(/<gml:posList>([^<]+)/g)) {
      const n = list[1].trim().split(/\s+/).map(Number);
      stats.trianglesSeen += 1;
      if (n.length !== 12) throw new Error(`${entry}: LOD3の面が三角形でない（${n.length / 3}点）`);
      if (!cls) { stats.unknownFunction[fn] = (stats.unknownFunction[fn] ?? 0) + 1; continue; }
      const p = [];
      for (let i = 0; i < 9; i += 3) {
        const r = plateauToRuntime({ latitudeDeg: n[i], longitudeDeg: n[i + 1], elevationM: n[i + 2] });
        p.push([r.x, r.y, r.z]);
      }
      const cx = (p[0][0] + p[1][0] + p[2][0]) / 3;
      const cz = (p[0][2] + p[1][2] + p[2][2]) / 3;
      const near = nearestAxis(cx, cz, CORRIDOR_HALF_WIDTH_M);
      if (!near) { stats.outsideCorridor += 1; continue; }
      // 頂点ごとに判定する。重心だけだと、掘割へ下りていく細長い三角形が
      // 重心では地形近くにいて残り、端が6 m下まで沈んでいた。
      const grounds = p.map(([x, , z]) => gridHeight(x, z));
      if (grounds.some((g) => g === null)) { stats.outsideTerrain += 1; continue; }
      const rise = p.map(([, y], k) => y - grounds[k]);
      if (Math.max(...rise) > ELEVATED_ABOVE_TERRAIN_M) { stats.elevatedDropped += 1; continue; }
      if (Math.min(...rise) < -SUNKEN_BELOW_TERRAIN_M) { stats.sunkenDropped += 1; continue; }
      triangles.push({ cls, p, d: near.d });
      stats.byClass[cls] = (stats.byClass[cls] ?? 0) + 1;
    }
  }
}
stats.kept = triangles.length;

// 1a. 軌道の近くの長い辺を割る。
//
// 寄せるのは頂点ごとなので、頂点が全部 FEATHER_M の外にある大きな三角形は
// 1つも動かない。それが軌道をまたいでいると、三角形の内側の補間面がそのまま
// レールの上に出る（距離程18 m、横2.3 mで路面がレール面より0.07 m上、
// 2026-10-07のtestで検出）。軌道の近くを通る辺を REFINE_EDGE_M 以下まで割って
// から寄せる。
//
// 割るかどうかは**辺**で決める。辺を共有する2つの三角形は同じ判定を受けるので、
// 片方だけ割れて隙間（T字の継ぎ目）ができることがない。中点は両端の平均で、
// 割る前の面の上にある。
const vkey = ([x, y, z]) => `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
const ekey = (a, b) => { const ka = vkey(a); const kb = vkey(b); return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`; };
const edgeNeedsSplit = (a, b) => {
  const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (length <= REFINE_EDGE_M) return false;
  // 辺がレールの帯（CORE_M 以内）を実際に通るか。1 m刻みで見る。FEATHER_M
  // まで広げると三角形が倍（40,498）になった。その外は線形補間で滑らかに
  // 実測へ戻るだけで、レールを埋めることはない。
  const steps = Math.ceil(length);
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    if (nearestAxis(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t, CORE_M) !== null) return true;
  }
  return false;
};
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
stats.refinedTriangles = 0;
for (let pass = 0; pass < 12; pass += 1) {
  const split = new Set();
  for (const tri of triangles) {
    for (let e = 0; e < 3; e += 1) {
      const a = tri.p[e]; const b = tri.p[(e + 1) % 3];
      if (edgeNeedsSplit(a, b)) split.add(ekey(a, b));
    }
  }
  if (!split.size) break;
  const next = [];
  for (const tri of triangles) {
    const [a, b, c] = tri.p;
    const marks = [split.has(ekey(a, b)), split.has(ekey(b, c)), split.has(ekey(c, a))];
    const count = marks.filter(Boolean).length;
    if (!count) { next.push(tri); continue; }
    stats.refinedTriangles += 1;
    const make = (p) => ({ cls: tri.cls, p, d: tri.d });
    if (count === 3) {
      const ab = mid(a, b); const bc = mid(b, c); const ca = mid(c, a);
      next.push(make([a, ab, ca]), make([ab, b, bc]), make([ca, bc, c]), make([ab, bc, ca]));
      continue;
    }
    // 1辺か2辺。割る辺が先頭に来るよう回して、同じ手順で扱う。
    let [p0, p1, p2] = [a, b, c];
    let m = marks;
    while (!m[0] || (count === 2 && !m[1])) { [p0, p1, p2] = [p1, p2, p0]; m = [m[1], m[2], m[0]]; }
    if (count === 1) {
      const m01 = mid(p0, p1);
      next.push(make([p0, m01, p2]), make([m01, p1, p2]));
    } else {
      // p0-p1 と p1-p2 を割る。
      const m01 = mid(p0, p1); const m12 = mid(p1, p2);
      next.push(make([m01, p1, m12]), make([p0, m01, m12]), make([p0, m12, p2]));
    }
  }
  triangles.length = 0;
  triangles.push(...next);
}
stats.afterRefine = triangles.length;

// 1a'. 線路の舗装の縁の線で割り、内側に印を付ける（被覆と地形には使い、面は書き出さない）。割る点は辺の両端だけで決まるので、隣の三角形も
// 同じ点で割れる。
const lateralOf = (() => {
  const known = new Map();
  return (p) => {
    const key = vkey(p);
    if (!known.has(key)) known.set(key, routeReferenceFor(p[0], p[2]));
    return known.get(key);
  };
})();
const cutPoint = (a, b, line) => {
  const [p, q] = vkey(a) < vkey(b) ? [a, b] : [b, a];
  // 線路が曲がっている所では、横の距離は辺の上で直線的に変わらない。半分ずつ追い込んで、線の上の点を取る。
  const at = (t) => p.map((v, k) => v + (q[k] - v) * t);
  const startsAbove = lateralOf(p).lateralM > line;
  let [from, to] = [0, 1];
  for (let step = 0; step < 14; step += 1) {
    const middle = (from + to) / 2;
    const point = at(middle);
    if ((routeReferenceFor(point[0], point[2]).lateralM > line) === startsAbove) from = middle; else to = middle;
  }
  return at((from + to) / 2);
};
/** 三角形のどこかが線路の近くか。大きな三角形は、1つの頂点だけが近いことがある。 */
const nearTrack = (tri) => tri.p.some((p) => nearestAxis(p[0], p[2], FEATHER_M) !== null);
stats.cutAtPaving = 0;
stats.hiddenUnderPaving = 0;
for (const line of [-PAVING_CUT_M, PAVING_CUT_M]) {
  const next = [];
  for (const tri of triangles) {
    const at = nearTrack(tri) && tri.p.map(lateralOf);
    const side = at && at.every((ref) => ref.distanceM > SHARED_TRACK_START && ref.distanceM < PAVING_TO_M) ? at.map((ref) => ref.lateralM - line) : null;
    if (!side || side.every((v) => v > -0.005) || side.every((v) => v < 0.005)) { next.push(tri); continue; }
    stats.cutAtPaving += 1;
    for (const sign of [1, -1]) {
      const part = [];
      for (let i = 0; i < 3; i += 1) {
        const j = (i + 1) % 3;
        if (side[i] * sign >= -0.005) part.push(tri.p[i]);
        if (Math.abs(side[i]) > 0.005 && Math.abs(side[j]) > 0.005 && side[i] * side[j] < 0) part.push(cutPoint(tri.p[i], tri.p[j], line));
      }
      for (let i = 1; i + 1 < part.length; i += 1) next.push({ cls: tri.cls, p: [part[0], part[i], part[i + 1]], d: tri.d });
    }
  }
  triangles.length = 0;
  triangles.push(...next);
}
for (const tri of triangles) {
  if (!nearTrack(tri)) continue;
  // 線で割ってあるので、内か外かは重心で決まる。
  const centre = routeReferenceFor((tri.p[0][0] + tri.p[1][0] + tri.p[2][0]) / 3, (tri.p[0][2] + tri.p[1][2] + tri.p[2][2]) / 3);
  tri.hidden = Math.abs(centre.lateralM) < PAVING_CUT_M && tri.p.every((p) => pavingShare(lateralOf(p).distanceM) === 1);
  if (tri.hidden) stats.hiddenUnderPaving += 1;
}
stats.afterCut = triangles.length;

// 1b. 軌道へ寄せる。頂点ごと（同じ位置は同じ結果になるので、共有は壊れない）。
for (const tri of triangles) {
  tri.p = tri.p.map(([x, y, z]) => {
    const { y: settled, moved } = settledHeight(x, y, z);
    if (moved !== 0) {
      stats.settledVertices += 1;
      stats.maxSettleM = Math.max(stats.maxSettleM, Math.abs(moved));
    }
    return [x, settled, z];
  });
}

// ------------------------------------------------- 2. terrain, 3. cover ----
const coverCols = Math.round(((grid.cols - 1) * grid.stepM) / COVER_CELL_M);
const coverRows = Math.round(((grid.rows - 1) * grid.stepM) / COVER_CELL_M);
const clamp = new Map(); // grid node index -> max height
const terrainLimitHits = new Set();
const lowerNode = (i, j, maxH) => {
  if (i < 0 || j < 0 || i >= grid.cols || j >= grid.rows) return;
  const index = j * grid.cols + i;
  const h = grid.heightsM[index];
  if (h === null) return;
  let limited = maxH;
  if (h - maxH > MAX_TERRAIN_LOWER_M) { limited = h - MAX_TERRAIN_LOWER_M; terrainLimitHits.add(index); }
  clamp.set(index, Math.min(clamp.get(index) ?? Infinity, limited));
};
/** 路面の点 (x,y,z) が地形より上に出るよう、それを囲む格子の4隅を下げる。 */
const keepTerrainBelow = (x, y, z) => {
  const i = Math.floor((x - grid.originX) / grid.stepM);
  const j = Math.floor((z - grid.originZ) / grid.stepM);
  const maxH = y - TERRAIN_BELOW_ROAD_M;
  lowerNode(i, j, maxH); lowerNode(i + 1, j, maxH); lowerNode(i, j + 1, maxH); lowerNode(i + 1, j + 1, maxH);
};

/** 三角形の中の、セル中心の点。地形も被覆も同じ点で判定する。 */
function* cellCentresInside(p) {
  const [a, b, c] = p;
  const minX = Math.min(a[0], b[0], c[0]);
  const maxX = Math.max(a[0], b[0], c[0]);
  const minZ = Math.min(a[2], b[2], c[2]);
  const maxZ = Math.max(a[2], b[2], c[2]);
  const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(det) < 1e-9) return;
  const c0 = Math.max(0, Math.floor((minX - grid.originX) / COVER_CELL_M));
  const c1 = Math.min(coverCols - 1, Math.floor((maxX - grid.originX) / COVER_CELL_M));
  const r0 = Math.max(0, Math.floor((minZ - grid.originZ) / COVER_CELL_M));
  const r1 = Math.min(coverRows - 1, Math.floor((maxZ - grid.originZ) / COVER_CELL_M));
  for (let r = r0; r <= r1; r += 1) {
    for (let col = c0; col <= c1; col += 1) {
      const x = grid.originX + (col + 0.5) * COVER_CELL_M;
      const z = grid.originZ + (r + 0.5) * COVER_CELL_M;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
      const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      yield { r, col, x, z, y: l1 * a[1] + l2 * b[1] + l3 * c[1] };
    }
  }
}

// ----------------------------------------------------------------- tiles ----
const tileCount = Math.ceil(ROUTE_LENGTH / TILE_M);
const tiles = Array.from({ length: tileCount }, () => []);
for (const tri of triangles) tiles[Math.min(tileCount - 1, Math.floor(tri.d / TILE_M))].push(tri);

const cm = (v) => Math.round(v * 100);
const outTiles = [];
const tileSpecs = [];
for (let id = 0; id < tileCount; id += 1) {
  const list = tiles[id];
  if (!list.length) continue;
  // 原点はタイルの重心をmに丸めたもの。座標はそこからのcm。
  let sx = 0; let sy = 0; let sz = 0; let n = 0;
  for (const tri of list) for (const [x, y, z] of tri.p) { sx += x; sy += y; sz += z; n += 1; }
  const origin = [Math.round(sx / n), Math.round(sy / n), Math.round(sz / n)];

  // 頂点の共有。同じcm座標は同じ頂点——縁石を作るとき、車道と歩道の境を
  // 「両方の三角形が使っている辺」として見つけるのに要る。
  const vertexIndex = new Map();
  const positions = [];
  const vertex = ([x, y, z]) => {
    const q = [cm(x - origin[0]), cm(y - origin[1]), cm(z - origin[2])];
    const key = q.join(",");
    let index = vertexIndex.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      vertexIndex.set(key, index);
      positions.push(...q);
    }
    return index;
  };
  const classes = { carriageway: [], junction: [], footway: [], island: [] };
  let degenerate = 0;
  // 原データには、同じ三角形が2枚以上重なって入っている所がある（歩道の6割、2026-12-24 に数えた）。重なったままだと、
  // 歩道の縁の辺を2枚の面が使っている事になり、runtime が縁と見分けられず、縁石の立ち上がりを作らない
  // （上通で、縁石のはずの所から下の地面が黄色い帯に見えていた）。1枚だけ残す。
  const kept = new Set();
  let duplicate = 0;
  // 三角形を位置で並べてから番号を振る。隣り合う頂点の差が小さくなり、
  // 差分符号化したときgzipがよく効く。
  list.sort((a, b) => (a.p[0][2] - b.p[0][2]) || (a.p[0][0] - b.p[0][0]));
  const cover = new Set();
  for (const tri of list) {
    const ids = tri.p.map(vertex);
    if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) { degenerate += 1; continue; }
    const face = `${tri.cls}:${[...ids].sort((a, b) => a - b).join(",")}`;
    if (kept.has(face)) { duplicate += 1; continue; }
    kept.add(face);
    if (!tri.hidden) classes[tri.cls].push(...ids);
    for (const [x, y, z] of tri.p) keepTerrainBelow(x, y, z);
    for (const sample of cellCentresInside(tri.p)) {
      keepTerrainBelow(sample.x, sample.y, sample.z);
      cover.add(sample.r * coverCols + sample.col);
    }
  }
  // 被覆は行ごとの連続区間 [行, 開始列, 長さ]。
  const cells = [...cover].sort((a, b) => a - b);
  const coverRuns = [];
  for (let k = 0; k < cells.length;) {
    const start = cells[k];
    let end = start;
    while (k + 1 < cells.length && cells[k + 1] === end + 1 && Math.floor((end + 1) / coverCols) === Math.floor(start / coverCols)) { k += 1; end += 1; }
    coverRuns.push(Math.floor(start / coverCols), start % coverCols, end - start + 1);
    k += 1;
  }
  // 差分符号化：頂点は前の頂点からの差、添字も前の添字からの差。
  const delta = (values, stride) => values.map((v, i) => (i < stride ? v : v - values[i - stride]));
  const triangleCount = Object.values(classes).reduce((s, a) => s + a.length / 3, 0);
  const routeD = list.map((t) => t.d);
  const tile = {
    schemaVersion: "0.1.0",
    id: `modern-road-lod3-tile-${id}`,
    tile: id,
    routeRangeM: [Math.min(...routeD), Math.max(...routeD)],
    originM: origin,
    encoding: "positionsCm は originM からのcmで、3成分ごとに前の頂点との差。各classの添字は前の添字との差。",
    vertexCount: positions.length / 3,
    triangleCount,
    positionsCm: delta(positions, 3),
    classes: Object.fromEntries(Object.entries(classes).map(([k, v]) => [k, delta(v, 1)])),
    coverRuns,
  };
  outTiles.push({ id, tile, degenerate, duplicate });
  const report = reportPackageBytes(`tile ${id}`, tile);
  tileSpecs.push({
    id,
    path: `tile-${id}.json`,
    routeRangeM: tile.routeRangeM,
    triangleCount,
    vertexCount: tile.vertexCount,
    gzipBytes: report.gzip,
  });
}

// 地形を下げる量。下げる必要のある点だけ [格子の添字, 上限cm]。
const terrainClamp = [];
let maxLowerM = 0;
for (const [index, maxH] of [...clamp.entries()].sort((a, b) => a[0] - b[0])) {
  const h = grid.heightsM[index];
  if (maxH >= h) continue;
  maxLowerM = Math.max(maxLowerM, h - maxH);
  terrainClamp.push(index, Math.floor(maxH * 100));
}

const index = {
  schemaVersion: "0.1.0",
  id: "modern-road-lod3-v1",
  representedYear: 2025,
  frame: "tamaden-local-enu-v1",
  attribution: "3D都市モデル（Project PLATEAU）国土交通省 を加工して作成",
  source: {
    masterId: MASTER_ID,
    archive: "13113_shibuya-ku_pref_2025_citygml_1_op.zip",
    archiveSha256: zipSha256,
    feature: "tran:TrafficArea / tran:AuxiliaryTrafficArea の lod3MultiSurface（LOD3.0）",
    meshes: stats.meshesWithLod3,
  },
  processing: "LOD3路面の三角形を回廊で切り出し、高架床版と掘割を除き、軌道の近くの高さだけ軌道へ寄せ、cmへ量子化し、重なった同じ三角形を1枚にした加工済み派生成果。縁石は含まない（原データに無い）。",
  parameters: {
    corridorHalfWidthM: CORRIDOR_HALF_WIDTH_M,
    tileLengthM: TILE_M,
    elevatedAboveTerrainM: ELEVATED_ABOVE_TERRAIN_M,
    sunkenBelowTerrainM: SUNKEN_BELOW_TERRAIN_M,
    trackSettle: { refineEdgeM: REFINE_EDGE_M, coreM: CORE_M, featherM: FEATHER_M, roadBelowRailM: TRACK_ROAD_BELOW_RAIL_M, onlyWithinM: SETTLE_ONLY_WITHIN_M, fadeM: SETTLE_FADE_M, basis: "現代editionの街路が軌道で載る高さ（地形formationCut 0.3 m − 街路の持ち上げ 0.17 m）に合わせる" },
    pavingEdge: { edgeM: PAVING_EDGE_M, roadBelowRailM: PAVING_ROAD_BELOW_RAIL_M, routeRangeM: [SHARED_TRACK_START, PAVING_TO_M], easeM: PAVING_EASE_M, basis: "併用軌道の舗装の縁で路面を割り、内側は舗装の下に隠れるので書き出さず、外側はレール面のすぐ下へ上げる。今の道には無い線路に道を合わせる作りの値で、実測ではない" },
    terrainBelowRoadM: TERRAIN_BELOW_ROAD_M,
  },
  classes: {
    carriageway: "車道部 (TrafficArea_function 1000)",
    junction: "車道交差部 (TrafficArea_function 1020)",
    footway: "歩道部 (TrafficArea_function 2000)",
    island: "島 (AuxiliaryTrafficArea_function 3000)",
  },
  stats,
  tileLengthM: TILE_M,
  tiles: tileSpecs,
  cover: {
    note: "LOD3が覆う2 mセル。各tileの coverRuns は [行, 開始列, 長さ] の並び。OSM街路の三角形は、頂点か重心がここに落ちたら描かない。",
    originX: grid.originX,
    originZ: grid.originZ,
    cellM: COVER_CELL_M,
    cols: coverCols,
    rows: coverRows,
  },
  terrainClamp: {
    note: "corridor-runtime-v1 の heightGrid のうち、LOD3路面の下へ下げる格子点。[添字, 上限cm] の並び。下げるだけで上げない。",
    grid: "corridor-runtime-v1.json#heightGrid",
    nodeCount: terrainClamp.length / 2,
    maxTerrainLowerM: MAX_TERRAIN_LOWER_M,
    nodesStoppedAtLimit: terrainLimitHits.size,
    maxLowerM: Math.round(maxLowerM * 100) / 100,
    nodes: terrainClamp,
  },
};

console.log(JSON.stringify({ ...stats, tiles: tileSpecs, terrainClampNodes: terrainClamp.length / 2, maxLowerM, nodesStoppedAtLimit: terrainLimitHits.size }, null, 1));
const indexReport = reportPackageBytes("index", index);
const degenerate = outTiles.reduce((s, t) => s + t.degenerate, 0);
if (degenerate) console.log(`degenerate triangles skipped after cm quantisation: ${degenerate}`);
console.log(`duplicate triangles dropped: ${outTiles.reduce((s, t) => s + t.duplicate, 0)}`);

if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "index.json"), indexReport.json);
  for (const { id, tile } of outTiles) writeFileSync(join(OUT_DIR, `tile-${id}.json`), JSON.stringify(tile));
  console.log(`wrote ${OUT_DIR}`);
}
