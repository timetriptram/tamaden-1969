// 2025年版の玉川通り（国道246号）の路面を、PLATEAU の道路の区域から1枚の面として作る。
//
// 渋谷区は PLATEAU の LOD3 が車道・歩道・島を別の面で持つ（build-runtime-modern-road-lod3.mjs）。その先は
// 区域の外形（LOD1）しか無く、OSM の中心線ごとに帯を置いていた。帯は隣の帯や区域の縁とぴったり合わないので、
// 車道の真ん中に歩道の切れ端が残り、帯の届かない所に地面が見えた（作者 2026-12-24）。
//
// ここでは区域そのものを敷く。
//   1. 区域 ＝ 国道（tran:function 2）の外形の和から、LOD3 の面がある所を引いた物。
//   2. 歩道：沿道に面した縁から内へ、縁石の線（道路台帳附図で読んだ、線路からの距離）まで。PLATEAU の LOD2 に
//      歩道部がある所（世田谷区の西側）は、その形をそのまま使う。脇道の口では切る。
//   3. 車道 ＝ 残り。高架の下も分けずに1枚。
//   4. 脇道の口では、車道を脇道の区域の中へ少し延ばし、残る帯の高さへすりつける。
//   5. 地形の三角形で切り分けて、地形にぴったり沿わせる。
// 出力の形は LOD3 の路面と同じで、縁石の立ち上がりも同じ関数（buildRoadLod3Geometry）が付ける。
//
// 高さは地形の格子から、すりつけ先は街路の帯から取るので、build-runtime-corridor.mjs → build-runtime-modern.mjs の
// あとに走らせる。
//
//   node content/tamaden-1969/scripts/build-runtime-2025-road-area.mjs [--write]
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { reportPackageBytes } from "./lib/corridor-package.mjs";

// runtime の .ts は拡張子なしで読み合うので、node から読むときだけ補う。
registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (/^\.\.?\//.test(specifier)) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});
const { Earcut } = await import("three/src/extras/Earcut.js");
const { plateauToRuntime } = await import("../runtime/geospatialTransform.ts");
const { routeReferenceFor } = await import("../runtime/worldPlacement.ts");
const { worldPoint } = await import("../runtime/routeFrame.ts");
const { ROAD_LOD3_CLASSES, buildRoadGeometries, decodeRoadLod3Tile, makeHeightSampler, makeTerrainPlaneSampler } = await import("../runtime/corridorFabric.ts");
const Clipper = createRequire(import.meta.url)("clipper-lib");

const CONTENT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_ROOT = resolve(CONTENT_ROOT, "../../public/tamaden-1969");
const OUT_DIR = join(PUBLIC_ROOT, "modern/road-area");
const WRITE = process.argv.includes("--write");
const content = (path) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, path), "utf8"));
const shipped = (path) => JSON.parse(readFileSync(join(PUBLIC_ROOT, path), "utf8"));

// ---- 作りの値（実物を測った値ではない） ----
/** 路面の、地形からの高さ。街路の帯（fabric2025.ts の buildRoadGeometries）と同じ。 */
const ROAD_LIFT_M = 0.17;
const TILE_M = 250;
/** 線路からこれより遠い区域は扱わない。 */
const REACH_M = 60;
/** 沿道の縁から内へ、縁石の線までに歩道とみなす上限。区域が大きく広がる交差点の角で、車道まで歩道にしない。 */
const FOOTWAY_MAX_M = 10;
/** これより狭い口（路地）では歩道を切らず、前を通す。 */
const MOUTH_MIN_M = 3.5;
/** 口で車道を外へ延ばす長さ。帯は 4 m 刻みで、面に触れた三角形ごと外れるので、その分を埋める。 */
const MOUTH_REACH_M = 6;
/** 延ばした車道を、残る帯の高さへすりつけきる長さ。 */
const MOUTH_BLEND_M = 4;
/** すりつけ先の帯が地形に潜っている所でも、路面を地形からこれだけは上に置く。 */
const MIN_LIFT_M = 0.05;
/** 口かどうかを見る点の、縁からの距離。区域どうしの合わせ目（数 cm）より大きく、路地の幅より小さい。 */
const PROBE_M = 0.6;

// ---- 平面の道具（cm の整数で計算する） ----
const S = 100;
const { ctIntersection, ctUnion, ctDifference } = Clipper.ClipType;
const toPath = (ring) => {
  const path = ring.map(([x, z]) => ({ X: Math.round(x * S), Y: Math.round(z * S) }));
  if (!Clipper.Clipper.Orientation(path)) path.reverse();
  return path;
};
const clip = (type, subject, other = [], solution = new Clipper.Paths()) => {
  const clipper = new Clipper.Clipper();
  if (subject.length) clipper.AddPaths(subject, Clipper.PolyType.ptSubject, true);
  if (other.length) clipper.AddPaths(other, Clipper.PolyType.ptClip, true);
  clipper.Execute(type, solution, Clipper.PolyFillType.pftNonZero, Clipper.PolyFillType.pftNonZero);
  return solution;
};
const grow = (paths, metres, join = Clipper.JoinType.jtMiter, end = Clipper.EndType.etClosedPolygon) => {
  const offset = new Clipper.ClipperOffset(2, 5);
  offset.AddPaths(paths, join, end);
  const out = new Clipper.Paths();
  offset.Execute(out, metres * S);
  return out;
};
const areaM2 = (paths) => paths.reduce((sum, path) => sum + Clipper.Clipper.Area(path), 0) / (S * S);
const closeSeams = (paths) => grow(grow(paths, 0.03), -0.03);
/** 幅 2r より細い切れ端を落とし、出た角を半径 r で丸める。 */
const dropSlivers = (paths, r, minAreaM2, joinType) =>
  Clipper.Clipper.CleanPolygons(grow(grow(paths, -r), r, joinType), 2).filter((path) => Math.abs(Clipper.Clipper.Area(path)) > minAreaM2 * S * S);
/** 点が多角形の集まりの中か。外接の長方形で先に落とす。 */
const makeInside = (paths) => {
  const boxes = paths.map((path) => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { X, Y } of path) { x0 = Math.min(x0, X); y0 = Math.min(y0, Y); x1 = Math.max(x1, X); y1 = Math.max(y1, Y); }
    return [x0, y0, x1, y1];
  });
  return (x, z) => {
    const point = { X: Math.round(x * S), Y: Math.round(z * S) };
    let winding = 0;
    paths.forEach((path, i) => {
      const [x0, y0, x1, y1] = boxes[i];
      if (point.X < x0 || point.X > x1 || point.Y < y0 || point.Y > y1) return;
      if (Clipper.Clipper.PointInPolygon(point, path) !== 0) winding += Clipper.Clipper.Orientation(path) ? 1 : -1;
    });
    return winding > 0;
  };
};

// ---- 1. 区域 ----
const grid = shipped("corridor-runtime-v1.json").heightGrid;
const tran = content("reference/geospatial-derived/tamaden-corridor-tran-v1.json").roads;
// 外形（LOD1）は、道路ごとの輪の最後（原本で lod1MultiSurface が TrafficArea のあとに書かれている）。
const outlineOf = (road) => road.rings[road.rings.length - 1];
const nearLine = tran.filter((road) => outlineOf(road).some(([x, z]) => Math.abs(routeReferenceFor(x, z).lateralM) < REACH_M));
const national = nearLine.filter((road) => road.functionCode === "2");
// 都市高速（5）は上を渡るので、地面の道としては数えない。
const otherRoads = nearLine.filter((road) => road.functionCode !== "2" && road.functionCode !== "5");

const lod3Index = shipped("modern/road-lod3/index.json");
const lod3Triangles = [];
for (const spec of lod3Index.tiles) {
  const { positions, classes } = decodeRoadLod3Tile(shipped(`modern/road-lod3/${spec.path}`));
  for (const cls of ROAD_LOD3_CLASSES) {
    for (let k = 0; k < classes[cls].length; k += 3) {
      const path = toPath([0, 1, 2].map((v) => [positions[classes[cls][k + v] * 3], positions[classes[cls][k + v] * 3 + 2]]));
      if (Math.abs(Clipper.Clipper.Area(path)) > 50) lod3Triangles.push(path);
    }
  }
}
const lod3 = grow(clip(ctUnion, lod3Triangles), 0.05);

// LOD3 の範囲の中にも、LOD3 の生成で外した面（首都高の床版・掘割）の下に区域の切れ端が残る。線路の通る面だけを使う。
const area = dropSlivers(clip(ctDifference, closeSeams(clip(ctUnion, national.map((road) => toPath(outlineOf(road))))), lod3), 0.15, 1)
  .filter((path) => path.some(({ X, Y }) => Math.abs(routeReferenceFor(X / S, Y / S).lateralM) < 25));
const others = closeSeams(clip(ctUnion, otherRoads.map((road) => toPath(outlineOf(road)))));

// ---- 2. 歩道 ----
// PLATEAU の LOD2（世田谷区の西側）。車道部 1000・車道交差部 1020・歩道部 2000。
const SETAGAYA_ZIP = "13112_setagaya-ku_pref_2025_citygml_1_op.zip";
const lod2 = { all: [], footway: [] };
const lod2Meshes = ["53393573", "53393563"];
for (const mesh of lod2Meshes) {
  const read = spawnSync("unzip", ["-p", resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025", SETAGAYA_ZIP), `udx/tran/${mesh}_tran_6697_op.gml`], { encoding: "utf8", maxBuffer: 1 << 30 });
  if (read.status !== 0) throw new Error(`PLATEAU の原本を読めない：${mesh}`);
  for (const road of read.stdout.split("<tran:Road ").slice(1)) {
    if (road.match(/<tran:function[^>]*>([^<]+)</)?.[1] !== "2") continue;
    for (const part of road.split("<tran:TrafficArea ").slice(1)) {
      const traffic = part.slice(0, part.indexOf("</tran:TrafficArea>"));
      const code = traffic.match(/<tran:function[^>]*>([^<]+)</)?.[1];
      for (const [, list] of traffic.matchAll(/<gml:exterior>[\s\S]*?<gml:posList>([^<]+)</g)) {
        const n = list.trim().split(/\s+/).map(Number);
        const ring = [];
        for (let i = 0; i + 2 < n.length; i += 3) {
          const p = plateauToRuntime({ latitudeDeg: n[i], longitudeDeg: n[i + 1], elevationM: n[i + 2] });
          ring.push([p.x, p.z]);
        }
        lod2.all.push(toPath(ring));
        if (code === "2000") lod2.footway.push(toPath(ring));
      }
    }
  }
}
const lod2All = closeSeams(clip(ctUnion, lod2.all));
const lod2Footway = closeSeams(clip(ctUnion, lod2.footway));

const section = content("reference/annotations/tamaden-route246-cross-section-2025-v1.json");
/** 縁石の線の、線路の中心からの横の距離。正は進む向きの左（南東）。 */
const kerbLateralAt = (routeM, key) => {
  const stations = section.kerbLine.stations.filter((entry) => entry[key] !== undefined);
  const next = stations.findIndex((entry) => entry.routeM >= routeM);
  const sign = key === "southeastM" ? 1 : -1;
  if (next <= 0) return sign * stations[next === 0 ? 0 : stations.length - 1][key];
  const [a, b] = [stations[next - 1], stations[next]];
  return sign * (a[key] + ((b[key] - a[key]) * (routeM - a.routeM)) / (b.routeM - a.routeM));
};
// 縁石の線にはさまれた帯。附図を読んだのは三軒茶屋の手前までで、その先は LOD2 の歩道部だけを使う。
const lineFromM = Math.min(...national.flatMap((road) => outlineOf(road).map(([x, z]) => routeReferenceFor(x, z).distanceM)));
const lineToM = section.kerbLine.stations.at(-1).routeM + 100;
const between = { left: [], right: [], farLeft: [], farRight: [] };
for (let s = Math.max(0, Math.floor(lineFromM)); s <= lineToM; s += 2) {
  const at = (lateral) => { const p = worldPoint(s, lateral); return [p.x, p.z]; };
  between.left.push(at(kerbLateralAt(s, "southeastM")));
  between.right.push(at(kerbLateralAt(s, "northwestM")));
  between.farLeft.push(at(REACH_M));
  between.farRight.push(at(-REACH_M));
}
const insideKerbs = [toPath([...between.left, ...between.right.toReversed()])];
const kerbLineReach = [toPath([...between.farLeft, ...between.farRight.toReversed()])];

// 区域の縁を 0.5 m に刻み、外がほかの道路（か LOD3）の所を口、それ以外を沿道に分ける。
const inOther = makeInside(others);
const inLod3 = makeInside(lod3);
const frontages = [];
const mouths = [];
let narrowMouths = 0;
for (const path of area) {
  const pieces = [];
  path.forEach((a, i) => {
    const b = path[(i + 1) % path.length];
    const length = Math.hypot(b.X - a.X, b.Y - a.Y) / S;
    const count = Math.max(1, Math.round(length / 0.5));
    // 外形は反時計回りにそろえてある（toPath）。進む向きの外側。
    const out = [(b.Y - a.Y) / S / length, -(b.X - a.X) / S / length];
    for (let k = 0; k < count; k += 1) {
      const at = (t) => [(a.X + (b.X - a.X) * t) / S, (a.Y + (b.Y - a.Y) * t) / S];
      const [mx, mz] = at((k + 0.5) / count);
      const [px, pz] = [mx + out[0] * PROBE_M, mz + out[1] * PROBE_M];
      pieces.push({ from: at(k / count), to: at((k + 1) / count), out, length: length / count, kind: inOther(px, pz) ? "mouth" : inLod3(px, pz) ? "lod3" : "frontage" });
    }
  });
  const runsOf = () => {
    const turn = pieces.findIndex((piece, i) => piece.kind !== pieces.at(i - 1).kind);
    const runs = [];
    for (let k = 0; k < pieces.length; k += 1) {
      const piece = pieces[(Math.max(0, turn) + k) % pieces.length];
      if (runs.at(-1)?.kind !== piece.kind) runs.push({ kind: piece.kind, pieces: [] });
      runs.at(-1).pieces.push(piece);
    }
    return runs;
  };
  // 狭い口は沿道とみなす（歩道が前を通る）。
  for (const run of runsOf()) {
    if (run.kind !== "mouth" || run.pieces.reduce((sum, piece) => sum + piece.length, 0) >= MOUTH_MIN_M) continue;
    narrowMouths += 1;
    for (const piece of run.pieces) piece.kind = "frontage";
  }
  const runs = runsOf();
  for (const run of runs) {
    run.length = run.pieces.reduce((sum, piece) => sum + piece.length, 0);
    if (run.kind === "frontage" && run.length >= 2) frontages.push(run);
    if (run.kind === "mouth") mouths.push(run);
  }
}
const asLine = (run) => [run.pieces[0].from, ...run.pieces.map((piece) => piece.to)].map(([x, z]) => ({ X: Math.round(x * S), Y: Math.round(z * S) }));
const frontageStrip = grow(frontages.map(asLine), FOOTWAY_MAX_M, Clipper.JoinType.jtRound, Clipper.EndType.etOpenButt);

// 口を、脇道の向きに縁石の線まで内へ掃いた範囲。脇道の向きは、口を外へずらしたときに脇道の区域といちばん
// 長く重なる向き（縁に直角から ±60° まで）。同じだけ重なるなら、直角に近い方。
const inwardAlongSideStreet = (run) => {
  const sum = run.pieces.reduce((acc, { out, length }) => [acc[0] - out[0] * length, acc[1] - out[1] * length], [0, 0]);
  const normal = Math.atan2(sum[1], sum[0]);
  let best = { score: -1 };
  for (let step = 0; step <= 24; step += 1) {
    const turn = (Math.ceil(step / 2) * (step % 2 ? 1 : -1) * 5 * Math.PI) / 180;
    const dir = [Math.cos(normal + turn), Math.sin(normal + turn)];
    let score = 0;
    for (const { from: [x, z] } of run.pieces) for (let d = 1; d <= 12; d += 1) if (inOther(x - dir[0] * d, z - dir[1] * d)) score += 1;
    if (score > best.score) best = { score, dir };
  }
  return best.dir;
};
const openings = [];
for (const run of mouths) {
  const [dx, dz] = inwardAlongSideStreet(run);
  const a = run.pieces[0].from;
  const b = run.pieces.at(-1).to;
  const depth = Math.max(MOUTH_REACH_M, ...[a, b].map(([x, z]) => Math.abs(routeReferenceFor(x, z).lateralM) - 10));
  const line = run.pieces.map((piece) => piece.from).concat([b]);
  openings.push(toPath([...line.map(([x, z]) => [x - dx * 0.5, z - dz * 0.5]), [b[0] + dx * depth, b[1] + dz * depth], [a[0] + dx * depth, a[1] + dz * depth]]));
}

let footway = clip(ctIntersection, clip(ctDifference, frontageStrip, insideKerbs), clip(ctIntersection, area, kerbLineReach));
footway = clip(ctDifference, clip(ctDifference, footway, openings), lod2All);
footway = clip(ctUnion, footway, clip(ctIntersection, lod2Footway, area));
footway = clip(ctIntersection, dropSlivers(footway, 0.7, 3, Clipper.JoinType.jtRound), area);

// ---- 3・4. 車道と、口の外へ延ばす分 ----
const carriageway = clip(ctDifference, area, footway);
const beyond = dropSlivers(clip(ctDifference, clip(ctIntersection, others, grow(area, MOUTH_REACH_M)), clip(ctUnion, area, lod3)), 0.25, 1);

// 残る帯の上面の高さ。口の外へ延ばした車道を、ここへすりつける。
const streets = shipped("modern/streets-osm-v1.json").roads.filter((road) => !road.tunnel && !(road.layer > 0));
const bandTop = (() => {
  const heightAt = makeHeightSampler(grid);
  const near = streets.filter((road) => road.polyline.some(([x, z]) => { const at = routeReferenceFor(x, z); return at.distanceM > lineFromM - 50 && Math.abs(at.lateralM) < REACH_M + 60; }));
  const cells = new Map();
  for (const source of buildRoadGeometries(near, heightAt, ROAD_LIFT_M).values()) {
    const geometry = source.index ? source.toNonIndexed() : source;
    const p = geometry.getAttribute("position").array;
    for (let i = 0; i < p.length; i += 9) {
      const xs = [p[i], p[i + 3], p[i + 6]];
      const zs = [p[i + 2], p[i + 5], p[i + 8]];
      const det = (zs[1] - zs[2]) * (xs[0] - xs[2]) + (xs[2] - xs[1]) * (zs[0] - zs[2]);
      if (Math.abs(det) < 1e-3) continue; // 縁の立った面
      const triangle = { xs, zs, ys: [p[i + 1], p[i + 4], p[i + 7]], det };
      for (let cx = Math.floor(Math.min(...xs) / 8); cx <= Math.floor(Math.max(...xs) / 8); cx += 1) {
        for (let cz = Math.floor(Math.min(...zs) / 8); cz <= Math.floor(Math.max(...zs) / 8); cz += 1) {
          const key = `${cx},${cz}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(triangle);
        }
      }
    }
  }
  return (x, z) => {
    let top = null;
    for (const { xs, zs, ys, det } of cells.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) ?? []) {
      const a = ((zs[1] - zs[2]) * (x - xs[2]) + (xs[2] - xs[1]) * (z - zs[2])) / det;
      const b = ((zs[2] - zs[0]) * (x - xs[2]) + (xs[0] - xs[2]) * (z - zs[2])) / det;
      if (a < -1e-6 || b < -1e-6 || a + b > 1 + 1e-6) continue;
      const y = a * ys[0] + b * ys[1] + (1 - a - b) * ys[2];
      if (top === null || y > top) top = y;
    }
    return top;
  };
})();
const areaEdges = area.flatMap((path) => path.map((a, i) => [a.X / S, a.Y / S, path[(i + 1) % path.length].X / S, path[(i + 1) % path.length].Y / S]));
const distanceToArea = (x, z) => {
  let best = Infinity;
  for (const [ax, az, bx, bz] of areaEdges) {
    if (Math.min(ax, bx) > x + best || Math.max(ax, bx) < x - best) continue;
    const [dx, dz] = [bx - ax, bz - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
};

// ---- 5. 地形の三角形で切る ----
const planeAt = makeTerrainPlaneSampler(grid);
const step = grid.stepM;
const triangles = [];
for (const [kind, paths] of [["carriageway", carriageway], ["footway", footway], ["beyond", beyond]]) {
  const bounds = Clipper.Clipper.GetBounds(paths);
  const i0 = Math.floor((bounds.left / S - grid.originX) / step);
  const i1 = Math.floor((bounds.right / S - grid.originX) / step);
  const j0 = Math.floor((bounds.top / S - grid.originZ) / step);
  const j1 = Math.floor((bounds.bottom / S - grid.originZ) / step);
  const corner = (i, j) => [grid.originX + i * step, grid.originZ + j * step];
  for (let i = i0; i <= i1; i += 1) {
    // 1列ぶんを先に切り出してから升ごとに切る（全体を毎回切ると遅い）。
    const column = clip(ctIntersection, paths, [toPath([corner(i, j0), corner(i + 1, j0), corner(i + 1, j1 + 1), corner(i, j1 + 1)])]);
    if (!column.length) continue;
    for (let j = j0; j <= j1; j += 1) {
      const [a, b, c, d] = [corner(i, j), corner(i, j + 1), corner(i + 1, j), corner(i + 1, j + 1)];
      // 対角の向きは地形の面（buildTerrainGeometry・makeTerrainPlaneSampler）と同じ。
      for (const cell of [[a, b, c], [c, b, d]]) {
        const tree = clip(ctIntersection, column, [toPath(cell)], new Clipper.PolyTree());
        const visit = (node) => {
          for (const outer of node.Childs()) {
            const rings = [outer.Contour(), ...outer.Childs().map((hole) => hole.Contour())];
            const flat = [];
            const holes = [];
            rings.forEach((ring, r) => { if (r) holes.push(flat.length / 2); ring.forEach(({ X, Y }) => flat.push(X, Y)); });
            const ids = Earcut.triangulate(flat, holes, 2);
            for (let k = 0; k < ids.length; k += 3) triangles.push({ kind, p: [0, 1, 2].map((v) => [flat[ids[k + v] * 2], flat[ids[k + v] * 2 + 1]]) });
            for (const hole of outer.Childs()) visit(hole);
          }
        };
        visit(tree);
      }
    }
  }
}
const heights = new Map();
const heightCm = ([X, Y], kind) => {
  const key = `${X},${Y}`;
  const known = heights.get(key);
  if (known !== undefined) return known;
  const [x, z] = [X / S, Y / S];
  let y = planeAt(x, z) + ROAD_LIFT_M;
  if (kind === "beyond") {
    const band = bandTop(x, z);
    if (band !== null) y += (band - y) * Math.min(1, distanceToArea(x, z) / MOUTH_BLEND_M);
    y = Math.max(y, planeAt(x, z) + MIN_LIFT_M);
  }
  const cm = Math.round(y * 100);
  heights.set(key, cm);
  return cm;
};

// ---- タイル ----
const { originX, originZ, cellM, cols, rows } = lod3Index.cover;
const cover = { note: "この面が覆う 2 m の升（LOD3 の路面と同じ格子）。各タイルの coverRuns は [行, 開始列, 長さ] の並び。", originX, originZ, cellM, cols, rows };
const byTile = new Map();
for (const triangle of triangles) {
  const [cx, cz] = [0, 1].map((axis) => triangle.p.reduce((sum, q) => sum + q[axis], 0) / 3 / S);
  triangle.routeM = routeReferenceFor(cx, cz).distanceM;
  const id = Math.floor(triangle.routeM / TILE_M);
  if (!byTile.has(id)) byTile.set(id, []);
  byTile.get(id).push(triangle);
}
const delta = (values, stride) => values.map((v, i) => (i < stride ? v : v - values[i - stride]));
const runsOfCells = (cells) => {
  const runs = [];
  for (const cell of [...cells].sort((a, b) => a - b)) {
    const [row, col, n] = [Math.floor(cell / cover.cols), cell % cover.cols, runs.length - 3];
    if (n >= 0 && runs[n] === row && runs[n + 1] + runs[n + 2] === col) runs[n + 2] += 1;
    else runs.push(row, col, 1);
  }
  return runs;
};
const allCovered = new Set();
const tiles = [];
const specs = [];
for (const [id, list] of [...byTile].sort(([a], [b]) => a - b)) {
  list.sort((a, b) => a.p[0][1] - b.p[0][1] || a.p[0][0] - b.p[0][0]);
  const origin = [Math.round(list[0].p[0][0] / S), 0, Math.round(list[0].p[0][1] / S)];
  const vertexIndex = new Map();
  const positions = [];
  const classes = { carriageway: [], junction: [], footway: [], island: [] };
  const covered = new Set();
  for (const { kind, p } of list) {
    for (const q of p) {
      const key = `${q[0]},${q[1]}`;
      let index = vertexIndex.get(key);
      if (index === undefined) {
        index = positions.length / 3;
        vertexIndex.set(key, index);
        positions.push(q[0] - origin[0] * S, heightCm(q, kind), q[1] - origin[2] * S);
      }
      classes[kind === "footway" ? "footway" : "carriageway"].push(index);
    }
    // 帯を外すのは区域の中だけ。口の外へ延ばした分は、残る帯の下敷きになる。
    if (kind === "beyond") continue;
    const xs = p.map(([X]) => (X / S - cover.originX) / cover.cellM);
    const zs = p.map(([, Y]) => (Y / S - cover.originZ) / cover.cellM);
    const side = (i, j, x, z) => (xs[j] - xs[i]) * (z - zs[i]) - (zs[j] - zs[i]) * (x - xs[i]);
    for (let row = Math.floor(Math.min(...zs)); row <= Math.floor(Math.max(...zs)); row += 1) {
      for (let col = Math.floor(Math.min(...xs)); col <= Math.floor(Math.max(...xs)); col += 1) {
        const signs = [side(0, 1, col + 0.5, row + 0.5), side(1, 2, col + 0.5, row + 0.5), side(2, 0, col + 0.5, row + 0.5)];
        if (signs.every((v) => v >= 0) || signs.every((v) => v <= 0)) covered.add(row * cover.cols + col);
      }
    }
  }
  const coverRuns = runsOfCells(covered);
  for (const cell of covered) allCovered.add(cell);
  const tile = {
    schemaVersion: "0.1.0",
    id: `road-area-2025-tile-${id}`,
    tile: id,
    routeRangeM: [Math.min(...list.map((t) => t.routeM)), Math.max(...list.map((t) => t.routeM))].map((v) => Math.round(v)),
    originM: origin,
    encoding: "positionsCm は originM からのcmで、3成分ごとに前の頂点との差。各classの添字は前の添字との差。",
    vertexCount: positions.length / 3,
    triangleCount: list.length,
    positionsCm: delta(positions, 3),
    classes: Object.fromEntries(Object.entries(classes).map(([key, value]) => [key, delta(value, 1)])),
    coverRuns,
  };
  tiles.push(tile);
  const { gzip } = reportPackageBytes(`tile ${id}`, tile);
  specs.push({ id, path: `tile-${id}.json`, routeRangeM: tile.routeRangeM, triangleCount: tile.triangleCount, vertexCount: tile.vertexCount, gzipBytes: gzip });
}

const index = {
  schemaVersion: "0.1.0",
  id: "road-area-2025-v1",
  representedYear: 2025,
  frame: "tamaden-local-enu-v1",
  attribution: "3D都市モデル（Project PLATEAU）国土交通省 を加工して作成",
  source: {
    masterIds: ["REF-GEO-PLATEAU-13110-2025", "REF-GEO-PLATEAU-13112-2025", "REF-GEO-PLATEAU-13113-2025"],
    outline: "tran:Road の lod1MultiSurface（国道の区域の外形）",
    footwayLod2: `tran:TrafficArea（歩道部 2000）の lod2MultiSurface。世田谷区の ${lod2Meshes.join("・")}`,
    kerbLine: section.id,
  },
  processing: "国道の区域の外形を合わせ、LOD3 の路面がある所を除き、道路台帳附図で読んだ縁石の線（PLATEAU の LOD2 に歩道部がある所はその形）で車道と歩道に分け、脇道の口を開け、地形に沿わせて cm へ量子化した派生成果。高さは地形から作った値で、PLATEAU の道路の値ではない。脇道の口の外の端の高さだけは、そこで続く街路の帯（中心線は © OpenStreetMap contributors）に合わせた。",
  parameters: { roadLiftM: ROAD_LIFT_M, footwayMaxM: FOOTWAY_MAX_M, mouthMinM: MOUTH_MIN_M, mouthReachM: MOUTH_REACH_M, mouthBlendM: MOUTH_BLEND_M, minLiftM: MIN_LIFT_M },
  tileLengthM: TILE_M,
  tiles: specs,
  cover,
  // 全部のタイルの覆い。帯の歩道を外す道を、載っているタイルによらずに決める（runtime/roadArea2025.ts）。
  fullCoverRuns: runsOfCells(allCovered),
  terrainClamp: { nodeCount: 0, nodes: [] },
};
reportPackageBytes("index", index);
console.log(`区域 ${areaM2(area).toFixed(0)} m2 ＝ 車道 ${areaM2(carriageway).toFixed(0)} ＋ 歩道 ${areaM2(footway).toFixed(0)}、口の外 ${areaM2(beyond).toFixed(0)} m2、開けた口 ${openings.length}、歩道を通した狭い口 ${narrowMouths}、三角形 ${triangles.length}`);
if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  for (const name of readdirSync(OUT_DIR)) if (/^tile-\d+\.json$/.test(name)) rmSync(join(OUT_DIR, name));
  writeFileSync(join(OUT_DIR, "index.json"), JSON.stringify(index));
  for (const tile of tiles) writeFileSync(join(OUT_DIR, `tile-${tile.tile}.json`), JSON.stringify(tile));
  console.log(`wrote ${OUT_DIR}`);
}
