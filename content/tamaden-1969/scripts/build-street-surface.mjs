// 1969年の街路を「1枚の面」として作る。
//
//   node content/tamaden-1969/scripts/build-street-surface.mjs [--from 0] [--to 1000] [--write]
//
// build-runtime-corridor.mjs と build-runtime-historical-tiles.mjs のあとに走らせる。
// 道路網（線・幅・接続）はそのまま読み、描く面だけをここで作り直す。道路のデータ
// （車・縁石・建物の当てはめが読むもの）は変えない。
//
// なぜ。ランタイムは道路をOSMのwayごとに別々の帯として掃き、交差点を凸包で塞いで
// いた。2026-10-29に軌道から150 m以内で測ると、
//   - 自分の幅より短い断片 211本（長さほぼ0が77本）。wayは交差点ごとに切れていて、
//     その1本ずつに別の幅と別の角処理が付く → 縁のギザギザ、つなぎ目の段
//   - 幅の擦り付けをwayの両端25%でしていたので、短いwayは全体が漏斗形 → アメーバ・
//     矢じり形
//   - 後の工程で隣のwayを削られて、相手の手前で止まった端 20（道玄坂は生成した車道の
//     12.9 m手前で切れていた）
//   - 帯どうし・交差点面の重なり（浮かせ高さも別々）
// 中心線そのもののジグザグは10件だけで、原因は線ではなく面の作り方だった。
//
// 作り方。
//   S1 ひとつづきの通り：交差点でない点（次数2）をまたいでwayをつなぎ、1本の線にする。
//   S2 幅：通りに沿った距離で、前後 WIDTH_WINDOW_M の長さ重み中央値をとり、変化の
//      勾配を WIDTH_SLOPE 以下にする。擦り付けは広い側を狭めるほうだけで、狭い側は
//      広げない（狭い通り沿いの家に車道が掛かるため）。軌道traceから生成した車道と、航空写真から
//      なぞった道（REF-WRD-AERIAL-TRACED-STREETS）は幅が宣言値なので
//      動かさない。縁石・電柱・車がその幅を読んでいるため。
//   S3 行き止まり：端の向きの先 EXTEND_MAX_M 以内に別の道路があり、延ばした部分が
//      1969年の建物に掛からなければ、そこまで延ばす。
//   S4 面：帯をすべて和にして、半径 FILLET_M で閉じる（膨らませてから縮める）。
//      交差点の内角に隅切りができ、交差点面の凸包は要らなくなる。
//   S5 歩道：幅 minStreetWidthM 以上の区間の外側の帯を同じく和・閉じにし、車道を
//      引く。横道の口は車道が抜くので、歩道が口を塞がない。
//   S4b 広場（REF-WRD-AERIAL-TRACED-STREETS の plazas、2026-10-30）：バス乗り場のエプロンを
//      車道の面に足して島を抜き、舗装と島を歩道の面に足し、植え込みは別の面にする。木は
//      位置をタイルに入れ、ランタイムが立てる。どれも道路網には入らない。
//   S6 地形の三角形（10 m格子を対角で2つに分けたもの、buildTerrainGeometry と同じ）
//      ごとに切ってから三角形分割する。路面の頂点は地形の面の上にあり、高さは
//      ランタイムが同じ三角形の平面から引くので、路面が地形に潜らない。
//   S7 併用軌道の車道の高さ（runtime/crownedRoad1969.ts）：軌道に近い三角形を割り、浮きとの差を
//      点ごとに付ける（lib/crowned-street-surface.mjs）。線路の線・縁石の表・地形を変えたら、作り直す。
//
// 範囲。route距離 [from, to) の地形セルだけをこの面が受け持つ。それ以外のセルは
// 従来の帯のまま（ランタイムが受け持ちセルの帯を外す）。
import { gzipSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { Earcut } from "three/src/extras/Earcut.js";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { makeTerrainPlaneSampler } from "../runtime/corridorFabric.ts";
import { crownSurfaceMesh } from "./lib/crowned-street-surface.mjs";
import { odblLicence } from "./lib/corridor-package.mjs";
import { isRemnant, remnantsInsideGeneratedStreet } from "./lib/street-remnants.mjs";

const require = createRequire(import.meta.url);
const ClipperLib = require("clipper-lib");

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");
const PUBLIC_DIR = resolve(REPO_ROOT, "public/tamaden-1969");
const OUT_DIR = resolve(PUBLIC_DIR, "historical");
const REPORT_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-STREET-SURFACE-REPORT.json");

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
};
const FROM_M = Number(arg("from", 0));
const TO_M = Number(arg("to", 99999));
const WRITE = process.argv.includes("--write");

const SCALE = 100; // clipper works in integer centimetres
const STEP_M = 2; // centreline resampling
const WIDTH_WINDOW_M = 15; // S2: half window of the width median
const WIDTH_SLOPE = 0.25; // S2: width may change 1 m per 4 m (each kerb 1:8)
const MITRE_LIMIT = 2;
const FILLET_M = 3; // S4: corner radius at a junction (隅切り)
const DESPIKE_M = 0.3; // S4: slivers thinner than 0.6 m go
const EXTEND_MAX_M = 15; // S3
const EXTEND_BUILDING_M2 = 1; // S3: an extension may not cover more of a 1969 building than this
const MIN_PIECE_M2 = 1;
const ROAD_HOLE_MAX_M2 = 60; // S4: a hole in the road smaller than this is a seam, not a block
const TILE_M = 250; // same tiles as the street layer

const streets = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-streets-osm-v1.json"), "utf8"));
const corridor = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-runtime-v1.json"), "utf8"));
const buildingPkg = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "buildings-runtime-v1.json"), "utf8"));
const footway = streets.footway;
// 広場（REF-WRD-AERIAL-TRACED-STREETS の plazas）。道路網には入らず、面だけを持つ。
const plazas = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-AERIAL-TRACED-STREETS.json"), "utf8")).plazas ?? [];

// ---- clipper helpers --------------------------------------------------------------
const toPath = (points) => points.map(([x, z]) => ({ X: Math.round(x * SCALE), Y: Math.round(z * SCALE) }));
const run = (clipType, subject, clip = [], subjectClosed = true) => {
  const c = new ClipperLib.Clipper();
  c.AddPaths(subject, ClipperLib.PolyType.ptSubject, subjectClosed);
  if (clip.length) c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const out = new ClipperLib.Paths();
  c.Execute(clipType, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out;
};
const runTree = (clipType, subject, clip, subjectClosed = true) => {
  const c = new ClipperLib.Clipper();
  c.AddPaths(subject, ClipperLib.PolyType.ptSubject, subjectClosed);
  c.AddPaths(clip, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(clipType, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return tree;
};
const union = (paths) => run(ClipperLib.ClipType.ctUnion, paths);
const offset = (paths, deltaM) => {
  const o = new ClipperLib.ClipperOffset(2, 0.12 * SCALE);
  o.AddPaths(paths, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out = new ClipperLib.Paths();
  o.Execute(out, deltaM * SCALE);
  return out;
};
const close = (paths, r) => offset(offset(paths, r), -r);
const open = (paths, r) => offset(offset(paths, -r), r);
const areaM2 = (paths) => paths.reduce((sum, p) => sum + ClipperLib.Clipper.Area(p), 0) / (SCALE * SCALE);
const dropSmall = (paths) => {
  // Keep holes; drop outers (and their stray holes) smaller than MIN_PIECE_M2.
  return paths.filter((p) => Math.abs(ClipperLib.Clipper.Area(p)) / (SCALE * SCALE) >= MIN_PIECE_M2 || ClipperLib.Clipper.Area(p) < 0);
};

// ---- terrain cells this surface owns ------------------------------------------------
const grid = corridor.heightGrid;
const { originX, originZ, stepM, cols, rows, heightsM } = grid;
const hAt = (i, j) => heightsM[j * cols + i];
const owned = new Map(); // cellIndex -> tile id
for (let j = 0; j < rows - 1; j += 1) {
  for (let i = 0; i < cols - 1; i += 1) {
    if (hAt(i, j) === null || hAt(i + 1, j) === null || hAt(i, j + 1) === null || hAt(i + 1, j + 1) === null) continue;
    const { distanceM } = routeReferenceFor(originX + (i + 0.5) * stepM, originZ + (j + 0.5) * stepM);
    if (distanceM < FROM_M || distanceM >= TO_M) continue;
    owned.set(j * (cols - 1) + i, Math.floor(distanceM / TILE_M));
  }
}
const cellOf = (x, z) => {
  const i = Math.floor((x - originX) / stepM);
  const j = Math.floor((z - originZ) / stepM);
  if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return -1;
  return j * (cols - 1) + i;
};
const NEAR_CELLS = 4;
const nearOwned = (x, z) => {
  const i0 = Math.floor((x - originX) / stepM);
  const j0 = Math.floor((z - originZ) / stepM);
  for (let j = j0 - NEAR_CELLS; j <= j0 + NEAR_CELLS; j += 1) {
    for (let i = i0 - NEAR_CELLS; i <= i0 + NEAR_CELLS; i += 1) {
      if (i >= 0 && j >= 0 && i < cols - 1 && j < rows - 1 && owned.has(j * (cols - 1) + i)) return true;
    }
  }
  return false;
};
console.log(`owned terrain cells: ${owned.size} (route ${FROM_M}-${TO_M} m)`);

// ---- S1: continuous streets ---------------------------------------------------------
const networkRoads = streets.roads.filter((r) => r.polyline.length >= 2 && !r.alongLine);
// What build-runtime-corridor.mjs kept of the OSM 玉川通り beside the carriageway
// generated from the track ("remnant": a 2025 slip road the connectivity guard
// could not drop) is the same street twice when its whole centreline lies in the
// generated street, carriageway and footways together. Its surface then adds
// nothing but the half of its band that sticks out, over the footway: at route
// 2859-2976 m it took all 5 m of it and the shops stood on the asphalt
// (2026-12-24). It goes before the streets are chained, so a side street that met
// it ends at the carriageway like any other mouth (S3). A remnant that leaves the
// street somewhere is a road of its own and stays.
const buriedRemnants = remnantsInsideGeneratedStreet(networkRoads, footway);
const roads = networkRoads.filter((r) => !buriedRemnants.includes(r));
const ends = new Map();
for (const road of roads) {
  for (const [node, atStart] of [[road.startNode, true], [road.endNode, false]]) {
    if (!ends.has(node)) ends.set(node, []);
    ends.get(node).push({ road, atStart });
  }
}
const visited = new Set();
const walk = (road, forward) => {
  const chain = [];
  let r = road;
  let fwd = forward;
  for (;;) {
    chain.push({ road: r, forward: fwd });
    visited.add(r);
    const far = fwd ? r.endNode : r.startNode;
    const list = ends.get(far) ?? [];
    if (list.length !== 2) break;
    const next = list.find((e) => e.road !== r);
    if (!next || visited.has(next.road)) break;
    r = next.road;
    fwd = next.atStart;
  }
  return chain;
};
const chains = [];
for (const [, list] of ends) {
  if (list.length === 2) continue;
  for (const e of list) if (!visited.has(e.road)) chains.push(walk(e.road, e.atStart));
}
for (const road of roads) if (!visited.has(road)) chains.push(walk(road, true));

const fixedRoad = (road) => road.centrelineSource === "route-trace" || road.centrelineSource === "aerial-trace";
/** 道の途中の点での車道の幅。両側の縁石を測った道（上通の先）は、両端の幅のあいだを、道に沿って移る。 */
const widthOn = (road, [x, z]) => {
  if (!road.id.startsWith("route-carriageway") || (road.widthStartM === undefined && road.widthEndM === undefined)) return road.widthM;
  let best = { d2: Infinity, along: 0 };
  let total = 0;
  for (let i = 1; i < road.polyline.length; i += 1) {
    const [a, b] = [road.polyline[i - 1], road.polyline[i]];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (len * len)));
    const d2 = (a[0] + dx * t - x) ** 2 + (a[1] + dz * t - z) ** 2;
    if (d2 < best.d2) best = { d2, along: total + len * t };
    total += len;
  }
  const from = road.widthStartM ?? road.widthM;
  return from + ((road.widthEndM ?? road.widthM) - from) * (total ? best.along / total : 0);
};
const footwayOf = (road) => (footway && road.widthM >= footway.minStreetWidthM ? (road.footwayWidthM ?? footway.widthM) : 0);

/** A chain resampled to <= STEP_M, with the edge each segment came from. */
const strokeOf = (chain) => {
  const pts = [];
  const seg = [];
  // +1 where the street runs the way's own direction, -1 where it runs it
  // backwards. `lateralOffsetM` is to the LEFT of the way's direction, so a
  // way walked backwards has its offset on the other side of the stroke.
  const dir = [];
  for (const { road, forward } of chain) {
    const line = forward ? road.polyline : [...road.polyline].reverse();
    for (let k = 0; k < line.length - 1; k += 1) {
      const [ax, az] = line[k];
      const [bx, bz] = line[k + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) continue;
      if (!pts.length) pts.push([ax, az]);
      const n = Math.max(1, Math.ceil(len / STEP_M));
      for (let s = 1; s <= n; s += 1) {
        pts.push([ax + ((bx - ax) * s) / n, az + ((bz - az) * s) / n]);
        seg.push(road);
        dir.push(forward ? 1 : -1);
      }
    }
  }
  const first = chain[0];
  const last = chain[chain.length - 1];
  return {
    pts,
    seg,
    dir,
    startNode: first.forward ? first.road.startNode : first.road.endNode,
    endNode: last.forward ? last.road.endNode : last.road.startNode,
    roads: chain.map((c) => c.road),
  };
};
// A street made only of remnants which runs out into nothing is not drawn: at
// route 862 m one stopped 20 m short of anything, 15.6 m wide. The road stays
// in the network data; only the surface leaves it out.
const hangingRemnants = [];
const strokes = chains.map(strokeOf).filter((s) => {
  if (s.pts.length < 2 || !s.pts.some(([x, z]) => nearOwned(x, z))) return false;
  const deadEnd = (ends.get(s.startNode) ?? []).length === 1 || (ends.get(s.endNode) ?? []).length === 1;
  if (deadEnd && s.roads.every(isRemnant)) { hangingRemnants.push(...s.roads.map((r) => r.id)); return false; }
  return true;
});
console.log(`remnants left out of the surface: hanging ${hangingRemnants.join(", ") || "none"}; inside the generated street ${buriedRemnants.map((r) => r.id).join(", ") || "none"}`);
console.log(`S1 continuous streets: ${chains.length} from ${roads.length} roads; ${strokes.length} reach the owned cells`);

// ---- spatial index of every centreline (for S3) --------------------------------------
const INDEX_CELL = 20;
const segIndex = new Map();
strokes.forEach((stroke, si) => {
  for (let k = 0; k < stroke.seg.length; k += 1) {
    const [ax, az] = stroke.pts[k];
    const [bx, bz] = stroke.pts[k + 1];
    const reach = stroke.seg[k].widthM / 2 + Math.abs(stroke.seg[k].lateralOffsetM ?? 0) + 1;
    for (let cx = Math.floor((Math.min(ax, bx) - reach) / INDEX_CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / INDEX_CELL); cx += 1) {
      for (let cz = Math.floor((Math.min(az, bz) - reach) / INDEX_CELL); cz <= Math.floor((Math.max(az, bz) + reach) / INDEX_CELL); cz += 1) {
        const key = `${cx},${cz}`;
        if (!segIndex.has(key)) segIndex.set(key, []);
        segIndex.get(key).push([si, k]);
      }
    }
  }
});
const pavedBy = (x, z, selfStroke) => {
  for (const [si, k] of segIndex.get(`${Math.floor(x / INDEX_CELL)},${Math.floor(z / INDEX_CELL)}`) ?? []) {
    if (si === selfStroke) continue;
    const s = strokes[si];
    const road = s.seg[k];
    const [ax, az] = s.pts[k];
    const [bx, bz] = s.pts[k + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    const px = ax + dx * t;
    const pz = az + dz * t;
    const len = Math.sqrt(len2);
    const lateral = (x - px) * (-dz / len) + (z - pz) * (dx / len);
    const along = Math.hypot(x - px - (-dz / len) * lateral, z - pz - (dx / len) * lateral);
    if (along < 0.05 && Math.abs(lateral - (road.lateralOffsetM ?? 0) * s.dir[k]) <= road.widthM / 2) return road;
  }
  return null;
};

// ---- buildings, for the S3 check -----------------------------------------------------
const buildingCells = new Map();
for (const b of buildingPkg.buildings) {
  const x = b[0] / 100;
  const z = b[1] / 100;
  if (!nearOwned(x, z)) continue;
  const rad = ((b[2] / 2) * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const w = b[3] / 200;
  const d = b[4] / 200;
  const ax = [hz * w, -hx * w];
  const az = [hx * d, hz * d];
  const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([u, v]) => [x + ax[0] * u + az[0] * v, z + ax[1] * u + az[1] * v]);
  const key = `${Math.floor(x / INDEX_CELL)},${Math.floor(z / INDEX_CELL)}`;
  if (!buildingCells.has(key)) buildingCells.set(key, []);
  buildingCells.get(key).push(toPath(corners));
}
const buildingsNear = (x, z) => {
  const out = [];
  for (let i = -1; i <= 1; i += 1) for (let j = -1; j <= 1; j += 1) out.push(...(buildingCells.get(`${Math.floor(x / INDEX_CELL) + i},${Math.floor(z / INDEX_CELL) + j}`) ?? []));
  return out;
};

// ---- S3: dead ends ------------------------------------------------------------------
// Straight ahead first. Failing that, the nearest street within EXTEND_MAX_M of
// the end, if it lies within EXTEND_MAX_TURN_DEG of the end's direction: the end
// is carried to it on a quadratic curve that leaves along the end's own
// direction. That is the case the removal stages leave behind - a slip road
// whose other half was a way dropped as post-1969 (道玄坂 at route 694 m stopped
// 12.9 m short of the generated carriageway, 77 deg off its own heading).
const EXTEND_MAX_TURN_DEG = 80;
const nearestOther = (x, z, selfStroke) => {
  let best = null;
  const reachCells = Math.ceil((EXTEND_MAX_M + 20) / INDEX_CELL);
  const seen = new Set();
  for (let i = -reachCells; i <= reachCells; i += 1) {
    for (let j = -reachCells; j <= reachCells; j += 1) {
      for (const [si, k] of segIndex.get(`${Math.floor(x / INDEX_CELL) + i},${Math.floor(z / INDEX_CELL) + j}`) ?? []) {
        if (si === selfStroke) continue;
        const key = `${si}:${k}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const s = strokes[si];
        const [ax, az] = s.pts[k];
        const [bx, bz] = s.pts[k + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const px = ax + dx * t;
        const pz = az + dz * t;
        const edge = Math.hypot(px - x, pz - z) - s.seg[k].widthM / 2;
        if (!best || edge < best.edge) best = { edge, pt: [px, pz], other: s.seg[k] };
      }
    }
  }
  return best;
};
const bandOf = (line, half) => {
  const quads = [];
  for (let k = 0; k < line.length - 1; k += 1) {
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    const len = Math.hypot(bx - ax, bz - az) || 1;
    const nx = -(bz - az) / len;
    const nz = (bx - ax) / len;
    quads.push(toPath([[ax + nx * half, az + nz * half], [bx + nx * half, bz + nz * half], [bx - nx * half, bz - nz * half], [ax - nx * half, az - nz * half]]));
  }
  return quads;
};
const extensions = [];
const keptDeadEnds = [];
strokes.forEach((stroke, si) => {
  for (const atStart of [true, false]) {
    const node = atStart ? stroke.startNode : stroke.endNode;
    if ((ends.get(node) ?? []).length !== 1) continue;
    const pts = stroke.pts;
    const endPt = atStart ? pts[0] : pts[pts.length - 1];
    if (!nearOwned(endPt[0], endPt[1])) continue;
    // Direction out of the end, from a point about 4 m back.
    const back = atStart ? pts[Math.min(pts.length - 1, 2)] : pts[Math.max(0, pts.length - 3)];
    const tx0 = endPt[0] - back[0];
    const tz0 = endPt[1] - back[1];
    const tl = Math.hypot(tx0, tz0);
    if (tl < 0.5) continue;
    const tx = tx0 / tl;
    const tz = tz0 / tl;
    const road = atStart ? stroke.seg[0] : stroke.seg[stroke.seg.length - 1];
    const entry = { roadId: road.id, name: road.name ?? null, widthM: road.widthM, at: endPt.map((v) => Math.round(v * 100) / 100), routeM: Math.round(routeReferenceFor(endPt[0], endPt[1]).distanceM) };
    let line = null;
    let to = null;
    let how = null;
    for (let d = 0.5; d <= EXTEND_MAX_M; d += 0.5) {
      const other = pavedBy(endPt[0] + tx * d, endPt[1] + tz * d, si);
      if (!other) continue;
      if (d <= 0.5) { line = []; break; } // already touching; S4 joins it
      const reach = d + Math.min(2, other.widthM / 4);
      line = [endPt, [endPt[0] + tx * reach, endPt[1] + tz * reach]];
      to = other;
      how = "straight";
      break;
    }
    if (line && !line.length) continue;
    if (!line) {
      const near = nearestOther(endPt[0], endPt[1], si);
      if (!near || near.edge > EXTEND_MAX_M) { keptDeadEnds.push({ ...entry, reason: `no street within ${EXTEND_MAX_M} m` }); continue; }
      if (near.edge <= 0.3) continue;
      const vx = near.pt[0] - endPt[0];
      const vz = near.pt[1] - endPt[1];
      const dist = Math.hypot(vx, vz);
      const turn = (Math.acos(Math.max(-1, Math.min(1, (vx * tx + vz * tz) / dist))) * 180) / Math.PI;
      if (turn > EXTEND_MAX_TURN_DEG) { keptDeadEnds.push({ ...entry, reason: `nearest street ${near.other.id} is ${Math.round(turn)} deg off the end's direction` }); continue; }
      const c = [endPt[0] + tx * dist * 0.5, endPt[1] + tz * dist * 0.5];
      line = [];
      const n = Math.max(2, Math.ceil(dist / STEP_M));
      for (let s = 0; s <= n; s += 1) {
        const t = s / n;
        line.push([
          (1 - t) * (1 - t) * endPt[0] + 2 * (1 - t) * t * c[0] + t * t * near.pt[0],
          (1 - t) * (1 - t) * endPt[1] + 2 * (1 - t) * t * c[1] + t * t * near.pt[1],
        ]);
      }
      to = near.other;
      how = `curve-${Math.round(turn)}deg`;
    }
    const band = bandOf(line, road.widthM / 2);
    const mid = line[Math.floor(line.length / 2)];
    const nearB = buildingsNear(mid[0], mid[1]);
    const covered = nearB.length ? areaM2(run(ClipperLib.ClipType.ctIntersection, union(band), nearB)) : 0;
    if (covered > EXTEND_BUILDING_M2) {
      keptDeadEnds.push({ ...entry, reason: `joining ${to.id} (${how}) would cover ${covered.toFixed(1)} m2 of 1969 buildings` });
      continue;
    }
    const added = line.slice(1);
    let length = 0;
    for (let k = 1; k < line.length; k += 1) length += Math.hypot(line[k][0] - line[k - 1][0], line[k][1] - line[k - 1][1]);
    if (atStart) {
      pts.unshift(...added.reverse());
      stroke.seg.unshift(...added.map(() => road));
      stroke.dir.unshift(...added.map(() => stroke.dir[0]));
    } else {
      pts.push(...added);
      stroke.seg.push(...added.map(() => road));
      stroke.dir.push(...added.map(() => stroke.dir[stroke.dir.length - 1]));
    }
    extensions.push({ ...entry, how, extendedM: Math.round(length * 10) / 10, to: to.id, toName: to.name ?? null });
  }
});
console.log(`S3 dead ends: ${extensions.length} joined to a street (${extensions.filter((e) => e.how !== "straight").length} on a curve), ${keptDeadEnds.length} kept as ends`);

// ---- S2: width and offset along each street ------------------------------------------
// `narrowOnly`: a change of width is eased by narrowing the wide side toward
// the joint, never by widening the narrow side. Widening it ran the kerb of a
// narrow street across the houses fronting it (route 1265-1276 m, 107 m2 of
// five 1969 buildings), which a slightly narrower wide street cannot do.
const profile = (stroke, valueOf, fixedOf, narrowOnly = false) => {
  const { pts, seg } = stroke;
  const n = pts.length;
  const s = [0];
  for (let i = 1; i < n; i += 1) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const target = new Array(n);
  const pinned = new Array(n).fill(null);
  for (let i = 0; i < n; i += 1) {
    for (const k of [i - 1, i]) {
      if (k < 0 || k >= seg.length || !fixedOf(seg[k])) continue;
      pinned[i] = Math.max(pinned[i] ?? -Infinity, valueOf(seg[k], pts[i]));
    }
    if (pinned[i] !== null) { target[i] = pinned[i]; continue; }
    // length-weighted median over the window
    const samples = [];
    let lo = i;
    while (lo > 0 && s[i] - s[lo] < WIDTH_WINDOW_M) lo -= 1;
    let hi = i;
    while (hi < n - 1 && s[hi] - s[i] < WIDTH_WINDOW_M) hi += 1;
    for (let k = lo; k < hi; k += 1) samples.push([valueOf(seg[k]), s[k + 1] - s[k]]);
    samples.sort((a, b) => a[0] - b[0]);
    const total = samples.reduce((sum, [, w]) => sum + w, 0);
    let acc = 0;
    target[i] = samples.length ? samples[samples.length - 1][0] : valueOf(seg[Math.min(i, seg.length - 1)]);
    for (const [v, w] of samples) { acc += w; if (acc >= total / 2) { target[i] = v; break; } }
    if (narrowOnly) {
      const own = [i - 1, i].filter((k) => k >= 0 && k < seg.length).map((k) => valueOf(seg[k]));
      target[i] = Math.min(target[i], Math.max(...own));
    }
  }
  const out = target.slice();
  for (let i = 1; i < n; i += 1) {
    if (pinned[i] !== null) continue;
    const ds = s[i] - s[i - 1];
    out[i] = Math.min(out[i - 1] + WIDTH_SLOPE * ds, narrowOnly ? out[i] : Math.max(out[i - 1] - WIDTH_SLOPE * ds, out[i]));
  }
  for (let i = n - 2; i >= 0; i -= 1) {
    if (pinned[i] !== null) continue;
    const ds = s[i + 1] - s[i];
    out[i] = Math.min(out[i + 1] + WIDTH_SLOPE * ds, narrowOnly ? out[i] : Math.max(out[i + 1] - WIDTH_SLOPE * ds, out[i]));
  }
  return out;
};

// ---- S4/S5: bands ---------------------------------------------------------------------
const quad = (a, b, c, d) => {
  // a,b on one side, d,c on the other. A bow-tie (inner side folded on a tight
  // bend) becomes its hull so it still fills.
  let poly = [a, b, c, d];
  const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const intersects = (p1, p2, p3, p4) => cross(p1, p2, p3) * cross(p1, p2, p4) < 0 && cross(p3, p4, p1) * cross(p3, p4, p2) < 0;
  if (intersects(a, d, b, c) || intersects(a, b, c, d)) poly = [a, b, d, c];
  const path = toPath(poly);
  if (!ClipperLib.Clipper.Orientation(path)) path.reverse();
  return path;
};
const roadQuads = [];
const footwayQuads = [];
let widthChanged = 0;
for (const stroke of strokes) {
  const { pts, seg } = stroke;
  const width = profile(stroke, (r, point) => (point ? widthOn(r, point) : r.widthM), fixedRoad, true);
  // The lateral offset is NOT smoothed. It is where a divided arterial's
  // carriageway was moved to the midline of its pair (build-runtime-corridor),
  // so two ways of one street can carry 3.25 m and -2.22 m; a windowed median
  // across them slid 山手通り sideways into five houses at route 1265-1276 m.
  // Each point takes its own way's offset, the mean of the two at a joint.
  const off = pts.map((_, i) => {
    const own = [i - 1, i].filter((k) => k >= 0 && k < seg.length).map((k) => (seg[k].lateralOffsetM ?? 0) * stroke.dir[k]);
    return own.reduce((a, b) => a + b, 0) / own.length;
  });
  const n = pts.length;
  const normals = [];
  for (let i = 0; i < n; i += 1) {
    const dir = (p, q) => { const dx = q[0] - p[0]; const dz = q[1] - p[1]; const l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
    const din = i > 0 ? dir(pts[i - 1], pts[i]) : null;
    const dout = i < n - 1 ? dir(pts[i], pts[i + 1]) : null;
    let t = din && dout ? [din[0] + dout[0], din[1] + dout[1]] : (din ?? dout);
    const tl = Math.hypot(t[0], t[1]);
    t = tl < 1e-6 ? (dout ?? din) : [t[0] / tl, t[1] / tl];
    const ref = din ?? dout;
    const cos = Math.abs(t[0] * ref[0] + t[1] * ref[1]);
    const scale = Math.min(MITRE_LIMIT, cos > 1e-3 ? 1 / cos : MITRE_LIMIT);
    // Left of travel, matching buildRoadGeometries' sense of lateralOffsetM.
    normals.push([-t[1] * scale, t[0] * scale]);
  }
  const at = (i, lateral) => [pts[i][0] + normals[i][0] * lateral, pts[i][1] + normals[i][1] * lateral];
  for (let k = 0; k < n - 1; k += 1) {
    const r = seg[k];
    if (Math.abs(width[k] - r.widthM) > 0.5) widthChanged += 1;
    const hw0 = Math.max(1.2, width[k] / 2);
    const hw1 = Math.max(1.2, width[k + 1] / 2);
    roadQuads.push(quad(at(k, off[k] + hw0), at(k + 1, off[k + 1] + hw1), at(k + 1, off[k + 1] - hw1), at(k, off[k] - hw0)));
    const fw = footwayOf(r);
    if (fw > 0) {
      const f0 = hw0 + footway.kerbStandoffM + fw;
      const f1 = hw1 + footway.kerbStandoffM + fw;
      footwayQuads.push(quad(at(k, off[k] + f0), at(k + 1, off[k + 1] + f1), at(k + 1, off[k + 1] - f1), at(k, off[k] - f0)));
    }
  }
}
console.log(`S2 widths: ${widthChanged} of ${roadQuads.length} 2 m pieces moved more than 0.5 m off their way's own width`);

const t0 = Date.now();
// S4b 広場：バス乗り場のエプロンは車道と同じアスファルトにし、中の島を抜く。エプロンは
// 隅切りの前に車道の帯へ足す。後から足すと、エプロンの角と車道の縁のあいだに細い
// 切れ込みと尖りが残った（東口のバス乗り場の南の角、2026-11-02）。
const ccw = (points) => { const p = toPath(points); if (!ClipperLib.Clipper.Orientation(p)) p.reverse(); return p; };
const plazaPaths = (key) => plazas.flatMap((plaza) => (plaza[key] ?? []).map(ccw));
const islandPaths = plazaPaths("islands");
const apronPaths = plazaPaths("apron");
const roadRaw = union([...roadQuads, ...apronPaths]);
let roadArea = open(close(roadRaw, FILLET_M), DESPIKE_M);
roadArea = dropSmall(ClipperLib.Clipper.CleanPolygons(roadArea, 0.06 * SCALE));
// 車道の帯を合わせた面に、交差点の合わせ目で小さな穴が残る（ハチ公前の交差点に径5 m ほど。
// 縁に歩道が回り、道の上の丸い島に見えた。赤ペンのレビュー 2026-11-09）。街区ではありえない
// 大きさの穴は埋める。島（islands）はこのあとで抜くので、ここでは消えない。
const filledHoles = roadArea.filter((p) => ClipperLib.Clipper.Area(p) < 0 && -ClipperLib.Clipper.Area(p) / (SCALE * SCALE) < ROAD_HOLE_MAX_M2);
roadArea = roadArea.filter((p) => !filledHoles.includes(p));
console.log(`S4 road holes filled (< ${ROAD_HOLE_MAX_M2} m2): ${filledHoles.length}${filledHoles.map((p) => ` (${(p.reduce((s, q) => s + q.X, 0) / p.length / SCALE).toFixed(0)}, ${(p.reduce((s, q) => s + q.Y, 0) / p.length / SCALE).toFixed(0)}) ${(-ClipperLib.Clipper.Area(p) / (SCALE * SCALE)).toFixed(0)} m2`).join("")}`);
if (islandPaths.length) roadArea = dropSmall(run(ClipperLib.ClipType.ctDifference, roadArea, islandPaths));
const kerbBack = offset(roadArea, footway?.kerbStandoffM ?? 0);
// 植え込みは車道の縁から1 m離す。舗装と島は植え込みを抜いた残り。
const plantingArea = plazaPaths("planting").length
  ? dropSmall(run(ClipperLib.ClipType.ctDifference, union(plazaPaths("planting")), offset(roadArea, 1)))
  : [];
let footwayArea = footwayQuads.length ? close(union(footwayQuads), FILLET_M) : [];
footwayArea = union([...footwayArea, ...plazaPaths("paving"), ...islandPaths]);
footwayArea = footwayArea.length ? run(ClipperLib.ClipType.ctDifference, footwayArea, [...kerbBack, ...plantingArea]) : [];
footwayArea = dropSmall(ClipperLib.Clipper.CleanPolygons(open(footwayArea, DESPIKE_M), 0.06 * SCALE));
// 木：受け持ちセルのタイルへ。[x, z, 高さ, 樹冠の径]（cm）。高さと径は、1本ずつ書いてあればその値。
const plazaTrees = plazas.flatMap((plaza) => (plaza.trees ?? []).map(([x, z, heightM, crownM]) => [x, z, heightM ?? plaza.treeHeightM ?? 8, crownM ?? plaza.crownDiameterM ?? 4.5]));
console.log(`S4b plazas: ${plazas.length}, apron ${Math.round(areaM2(apronPaths))} m2, planting ${Math.round(areaM2(plantingArea))} m2, ${plazaTrees.length} trees`);
console.log(`S4/S5 surfaces: road ${Math.round(areaM2(roadArea))} m2 (bands and aprons alone ${Math.round(areaM2(roadRaw))} m2), footway ${Math.round(areaM2(footwayArea))} m2, ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ---- S6: cut by terrain triangles, triangulate ---------------------------------------
const cellTriangles = (cell) => {
  const i = cell % (cols - 1);
  const j = Math.floor(cell / (cols - 1));
  const x0 = originX + i * stepM;
  const z0 = originZ + j * stepM;
  const x1 = x0 + stepM;
  const z1 = z0 + stepM;
  // buildTerrainGeometry: (i,j)(i,j+1)(i+1,j) and (i+1,j)(i,j+1)(i+1,j+1)
  return [toPath([[x0, z0], [x0, z1], [x1, z0]]), toPath([[x1, z0], [x0, z1], [x1, z1]])];
};
const BLOCK_CELLS = 5;
const blocks = new Map();
for (const [cell, tile] of owned) {
  const i = cell % (cols - 1);
  const j = Math.floor(cell / (cols - 1));
  const key = `${Math.floor(i / BLOCK_CELLS)},${Math.floor(j / BLOCK_CELLS)}`;
  if (!blocks.has(key)) blocks.set(key, []);
  blocks.get(key).push([cell, tile]);
}
const tiles = new Map();
const tileOut = (id) => {
  if (!tiles.has(id)) tiles.set(id, { road: { xz: [], tri: [] }, footway: { xz: [], tri: [] }, planting: { xz: [], tri: [] }, trees: [], cells: [] });
  return tiles.get(id);
};
const emitTree = (tree, target) => {
  // PolyTree: outers at even depth, holes as their children.
  const visit = (node) => {
    for (const child of node.Childs()) {
      if (child.IsHole()) continue;
      const rings = [child.Contour(), ...child.Childs().map((h) => h.Contour())];
      const flat = [];
      const holes = [];
      for (let r = 0; r < rings.length; r += 1) {
        if (r > 0) holes.push(flat.length / 2);
        for (const p of rings[r]) flat.push(p.X, p.Y);
      }
      const tri = Earcut.triangulate(flat, holes, 2);
      const base = target.xz.length / 2;
      target.xz.push(...flat);
      for (const t of tri) target.tri.push(base + t);
      for (const h of child.Childs()) visit(h);
    }
  };
  visit(tree);
};
for (const [key, members] of blocks) {
  const [bi, bj] = key.split(",").map(Number);
  const bx0 = originX + bi * BLOCK_CELLS * stepM;
  const bz0 = originZ + bj * BLOCK_CELLS * stepM;
  const rect = [toPath([[bx0, bz0], [bx0 + BLOCK_CELLS * stepM, bz0], [bx0 + BLOCK_CELLS * stepM, bz0 + BLOCK_CELLS * stepM], [bx0, bz0 + BLOCK_CELLS * stepM]])];
  const roadBlock = run(ClipperLib.ClipType.ctIntersection, roadArea, rect);
  const footBlock = footwayArea.length ? run(ClipperLib.ClipType.ctIntersection, footwayArea, rect) : [];
  const plantBlock = plantingArea.length ? run(ClipperLib.ClipType.ctIntersection, plantingArea, rect) : [];
  for (const [cell, tile] of members) {
    const out = tileOut(tile);
    out.cells.push(cell);
    for (const tri of cellTriangles(cell)) {
      if (roadBlock.length) emitTree(runTree(ClipperLib.ClipType.ctIntersection, roadBlock, [tri]), out.road);
      if (footBlock.length) emitTree(runTree(ClipperLib.ClipType.ctIntersection, footBlock, [tri]), out.footway);
      if (plantBlock.length) emitTree(runTree(ClipperLib.ClipType.ctIntersection, plantBlock, [tri]), out.planting);
    }
  }
}

for (const tree of plazaTrees) {
  const tile = owned.get(cellOf(tree[0], tree[1]));
  if (tile !== undefined) tileOut(tile).trees.push(tree.map((v) => Math.round(v * SCALE)));
}

// ---- payloads -----------------------------------------------------------------------
const licence = odblLicence("街路の面（車道・歩道）を build-street-surface.mjs が道路網から作ったもの。");
const index = {
  schemaVersion: "0.1.0",
  id: "tamaden-historical-street-surface-index-v1",
  frame: streets.frame,
  licence,
  fromM: FROM_M,
  toM: TO_M,
  tileLengthM: TILE_M,
  units: "xz は cm の整数（local-ENU）。高さはランタイムが地形の同じ三角形の平面から引き、rise（mm、軌道の近くだけ）を足す。",
  // RoadLod3Coverage と同じ形：[row, col, count] の並び。
  cover: { originX, originZ, cellM: stepM, cols: cols - 1, rows: rows - 1 },
  tiles: [],
};
const coverRuns = (cells) => {
  const sorted = [...cells].sort((a, b) => a - b);
  const runs = [];
  for (const cell of sorted) {
    const row = Math.floor(cell / (cols - 1));
    const col = cell % (cols - 1);
    const last = runs.length - 3;
    if (last >= 0 && runs[last] === row && runs[last + 1] + runs[last + 2] === col) runs[last + 2] += 1;
    else runs.push(row, col, 1);
  }
  return runs;
};
// Vertices are welded by position (cm), so an edge two cells share is one edge
// and the runtime can find the outline as the edges only one triangle uses.
// Everything is zigzag/plain varints in base64: the plain JSON number arrays came
// to 107-142 KB gzip a tile against 14-20 KB for the street tile itself.
const varints = (values) => {
  const bytes = [];
  for (let u of values) {
    while (u >= 0x80) { bytes.push((u & 0x7f) | 0x80); u >>>= 7; }
    bytes.push(u);
  }
  return Buffer.from(bytes).toString("base64");
};
const deltas = (values, stride) => varints(values.map((v, i) => { const d = i < stride ? v : v - values[i - stride]; return ((d << 1) ^ (d >> 31)) >>> 0; }));
// 三角形を、辺を共有する隣へたどる順に並べ、点は初めて出た順に番号を振る。添字は「次の新しい番号との差」で持つ
// （新しい点は 0）。隣どうしは点を共有するので、差が小さくそろい、全線で約15% 縮む。面の形は変わらない。
const walkOrder = (tri) => {
  const edgeKey = (a, b) => (a < b ? `${a},${b}` : `${b},${a}`);
  const byEdge = new Map();
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k += 1) {
    const key = edgeKey(tri[t + k], tri[t + ((k + 1) % 3)]);
    if (!byEdge.has(key)) byEdge.set(key, []);
    byEdge.get(key).push([t, k]);
  }
  const done = new Set();
  const out = [];
  for (let first = 0; first < tri.length; first += 3) {
    const stack = [[first, 0]];
    while (stack.length) {
      const [t, turn] = stack.pop();
      if (done.has(t)) continue;
      done.add(t);
      const corner = [0, 1, 2].map((k) => tri[t + ((turn + k) % 3)]);
      out.push(...corner);
      for (const k of [2, 1]) for (const next of byEdge.get(edgeKey(corner[k], corner[(k + 1) % 3]))) if (!done.has(next[0])) stack.push(next);
    }
  }
  return out;
};
const encodeMesh = ({ xz, tri, rise }) => {
  const key = new Map();
  const remap = [];
  const source = [];
  for (let v = 0; v < xz.length / 2; v += 1) {
    const k = `${xz[v * 2]},${xz[v * 2 + 1]}`;
    if (!key.has(k)) { key.set(k, source.length); source.push(v); }
    remap.push(key.get(k));
  }
  const kept = [];
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [remap[tri[t]], remap[tri[t + 1]], remap[tri[t + 2]]];
    if (a !== b && b !== c && a !== c) kept.push(a, b, c);
  }
  const numbered = new Map();
  const order = [];
  const codes = walkOrder(kept).map((v) => {
    const next = order.length;
    if (!numbered.has(v)) { numbered.set(v, next); order.push(source[v]); }
    return next - numbered.get(v);
  });
  const heights = rise && order.some((v) => rise[v] !== 0) ? { rise: deltas(order.map((v) => rise[v]), 1) } : {};
  return { vertices: order.length, triangles: kept.length / 3, xz: deltas(order.flatMap((v) => [xz[v * 2], xz[v * 2 + 1]]), 2), ...heights, tri: varints(codes) };
};
const planeAt = makeTerrainPlaneSampler(grid);
const tilePayloads = [];
let triangles = 0;
index.coverRuns = coverRuns([...owned.keys()]);
for (const [id, t] of [...tiles].sort((a, b) => a[0] - b[0])) {
  const payload = {
    schemaVersion: "0.1.0",
    id: `tamaden-historical-street-surface-tile-${id}`,
    licence,
    coverRuns: coverRuns(t.cells),
    road: encodeMesh(crownSurfaceMesh(t.road, "road", planeAt)),
    footway: encodeMesh(crownSurfaceMesh(t.footway, "footway", planeAt)),
    // 広場があるタイルだけ。植え込みの面と木（[x, z, 高さ, 樹冠の径]、cm）。
    ...(t.planting.tri.length ? { planting: encodeMesh(t.planting) } : {}),
    ...(t.trees.length ? { trees: t.trees } : {}),
  };
  triangles += payload.road.triangles + payload.footway.triangles + (payload.planting?.triangles ?? 0);
  tilePayloads.push([id, payload]);
  index.tiles.push({ id, path: `surface-${id}.json`, triangles: payload.road.triangles + payload.footway.triangles + (payload.planting?.triangles ?? 0) });
}

// ---- report: before / after on the owned cells ----------------------------------------
// "Before" is what the runtime drew: every road as its own band at its own
// width (eased at the ends), plus the junction hulls.
const ownedRegion = union([...owned.keys()].flatMap(cellTriangles));
const beforeQuads = [];
for (const road of networkRoads) {
  if (!road.polyline.some(([x, z]) => nearOwned(x, z))) continue;
  const total = road.polyline.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - road.polyline[i][0], p[1] - road.polyline[i][1]), 0);
  let travelled = 0;
  const hs = Math.max(1.2, (road.widthStartM ?? road.widthM) / 2);
  const he = Math.max(1.2, (road.widthEndM ?? road.widthM) / 2);
  const h = Math.max(1.2, road.widthM / 2);
  const halfAt = (t) => (t < 0.25 ? hs + (h - hs) * (t / 0.25) : t > 0.75 ? h + (he - h) * ((t - 0.75) / 0.25) : h);
  for (let k = 0; k < road.polyline.length - 1; k += 1) {
    const [ax, az] = road.polyline[k];
    const [bx, bz] = road.polyline[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const nx = -(bz - az) / len;
    const nz = (bx - ax) / len;
    const o = road.lateralOffsetM ?? 0;
    const h0 = halfAt(travelled / (total || 1));
    const h1 = halfAt((travelled + len) / (total || 1));
    beforeQuads.push(quad([ax + nx * (o + h0), az + nz * (o + h0)], [bx + nx * (o + h1), bz + nz * (o + h1)], [bx + nx * (o - h1), bz + nz * (o - h1)], [ax + nx * (o - h0), az + nz * (o - h0)]));
    travelled += len;
  }
}
for (const j of streets.junctions) if (nearOwned(j.x, j.z) && j.polygon?.length >= 3) { const p = toPath(j.polygon); if (!ClipperLib.Clipper.Orientation(p)) p.reverse(); beforeQuads.push(p); }
const inOwned = (paths) => run(ClipperLib.ClipType.ctIntersection, paths, ownedRegion);
const beforeArea = inOwned(union(beforeQuads));
const afterArea = inOwned(roadArea);
let beforeOverlapM2 = 0;
{
  // Sum of the bands' own areas inside the owned cells, minus the area they cover.
  for (const q of beforeQuads) beforeOverlapM2 += areaM2(run(ClipperLib.ClipType.ctIntersection, [q], ownedRegion));
  beforeOverlapM2 -= areaM2(beforeArea);
}
const allBuildings = [...buildingCells.values()].flat();
const buildingOverlapM2 = (area) => areaM2(run(ClipperLib.ClipType.ctIntersection, area, union(allBuildings)));
const report = {
  schemaVersion: "0.1.0",
  id: "REF-WRD-STREET-SURFACE-REPORT",
  builtBy: "content/tamaden-1969/scripts/build-street-surface.mjs",
  range: { fromM: FROM_M, toM: TO_M },
  constants: { EXTEND_MAX_TURN_DEG, STEP_M, WIDTH_WINDOW_M, WIDTH_SLOPE, MITRE_LIMIT, FILLET_M, DESPIKE_M, EXTEND_MAX_M, EXTEND_BUILDING_M2 },
  basis: "道路網（線形OSM・幅PLATEAU/宣言）は変えず、描く面だけを作り直した。隅切り半径・幅の勾配・延長の上限は宣言した値であって実測ではない。",
  measuredInOwnedCells: {
    roadAreaBeforeM2: Math.round(areaM2(beforeArea)),
    roadAreaAfterM2: Math.round(areaM2(afterArea)),
    bandsDrawnTwiceBeforeM2: Math.round(beforeOverlapM2),
    bandsDrawnTwiceAfterM2: 0,
    buildingFootprintOnRoadBeforeM2: Math.round(buildingOverlapM2(beforeArea)),
    buildingFootprintOnRoadAfterM2: Math.round(buildingOverlapM2(afterArea)),
  },
  streets: { continuous: strokes.length, fromRoads: networkRoads.length },
  plazas: plazas.map((p) => ({ id: p.id, name: p.name ?? null, trees: p.trees?.length ?? 0 })),
  plantingM2: Math.round(areaM2(plantingArea)),
  extensions,
  keptDeadEnds,
  hangingRemnantsNotDrawn: hangingRemnants,
  remnantsInsideGeneratedStreetNotDrawn: buriedRemnants.map((r) => r.id),
  triangles,
};
console.log(JSON.stringify(report.measuredInOwnedCells));
const gz = (v) => gzipSync(JSON.stringify(v), { level: 9 }).length;
console.log(`tiles: ${tilePayloads.map(([id, p]) => `${id}:${p.road.triangles + p.footway.triangles} tri / gzip ${gz(p)}`).join(", ")}; index gzip ${gz(index)}`);
if (process.env.DUMP) writeFileSync(process.env.DUMP, JSON.stringify(report, null, 1));
// 点検用（環境変数があるときだけ）：面の多角形と、通りごとの中心線・幅。
if (process.env.DUMP_AREA) {
  writeFileSync(process.env.DUMP_AREA, JSON.stringify({
    scale: SCALE,
    roadArea,
    footwayArea,
    plantingArea,
    trees: plazaTrees,
    strokes: strokes.map((s) => ({ roads: s.roads.map((r) => r.id), names: [...new Set(s.roads.map((r) => r.name).filter(Boolean))], pts: s.pts, widths: s.seg.map((r) => r.widthM), startNode: s.startNode, endNode: s.endNode })),
  }));
}
if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, "surface-index.json"), `${JSON.stringify(index)}\n`);
  for (const [id, payload] of tilePayloads) writeFileSync(resolve(OUT_DIR, `surface-${id}.json`), `${JSON.stringify(payload)}\n`);
  writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`wrote ${tilePayloads.length} surface tiles and ${REPORT_PATH}`);
}
