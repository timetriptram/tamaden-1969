// 1969年の街路の面を、併用軌道の車道の高さ（runtime/crownedRoad1969.ts）に合わせて割り、点ごとの高さを付ける。
//
// 面は地形から一定の高さに浮かせて描く。軌道に近い三角形だけ、線路の舗装の縁・縁石の線で割り、浮きとの差（rise、
// mm の整数）を持たせる。実行時に割ると、離れた所へ移ったときに街路が載るまでが延びた（CPU を1/4 に落とした
// Mac の Chrome で 1秒台 → 4〜5秒、2026-12-24）ので、作る時に済ませる。
import { kerbOnSide } from "../../runtime/axisKerbs.ts";
import { CROWN_FROM_M, TRACK_PAVING_EDGE_M, crownShareAt, crownedRoadOffsetM } from "../../runtime/crownedRoad1969.ts";
import { SPINE_LENGTH, elevationFor, routeX, routeZ } from "../../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../../runtime/worldPlacement.ts";

/** 街路の面を地形から浮かせる高さ（runtime/layers/corridorFabricLayer.ts と同じ）。 */
export const SURFACE_LIFT_M = { road: 0.17, footway: 0.24 };
/** 歩道は動かさない。ただし、車道との段が前の値（浮きの差 0.24 − 0.17 m）より小さくなる所だけ上げる。 */
const MIN_KERB_M = 0.07;
/** 縁石の線から外では、この幅で、地形に沿う前の高さへ戻す（横の道とのつなぎ）。 */
const BLEND_OUT_M = 4;
/** 線路の舗装の下では、重なってちらつかないよう、この幅で沈める。 */
const TUCK_M = { widthM: 0.5, depthM: 0.12 };
/** 地形の面が車道・歩道の上に出ないための、最小の浮き。 */
export const CLEAR_OF_GROUND_M = { road: 0.06, footway: 0.13 };
/** 車道を距離の向きに割る間隔。 */
const ALONG_STEP_M = 2.5;

// 軌道の近くの升目。街路の三角形の大半は遠くにあるので、距離程を引く前にここで落とす。
const NEAR_CELL_M = 16;
/** いちばん広い所の縁石（約20 m）に、戻す幅と、三角形の大きさ（地形の升目 10 m）を足した距離。 */
const NEAR_ROUTE_M = 40;
const nearCellKey = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
let nearCells = null;
function isNearRoute(x, z) {
  if (!nearCells) {
    nearCells = new Set();
    const reach = Math.ceil(NEAR_ROUTE_M / NEAR_CELL_M);
    for (let d = CROWN_FROM_M; d <= SPINE_LENGTH; d += NEAR_CELL_M / 2) {
      const cx = Math.floor(routeX(d) / NEAR_CELL_M);
      const cz = Math.floor(routeZ(d) / NEAR_CELL_M);
      for (let i = -reach; i <= reach; i += 1) for (let j = -reach; j <= reach; j += 1) nearCells.add(nearCellKey(cx + i, cz + j));
    }
  }
  return nearCells.has(nearCellKey(Math.floor(x / NEAR_CELL_M), Math.floor(z / NEAR_CELL_M)));
}

function crownedHeight(kind, y, groundY, { distanceM, lateralM }) {
  const share = crownShareAt(distanceM);
  const kerbM = kerbOnSide(distanceM, lateralM < 0 ? -1 : 1);
  if (share === 0 || kerbM === null) return y;
  const a = Math.abs(lateralM);
  const out = Math.max(0, Math.min(1, (a - kerbM) / BLEND_OUT_M));
  const railY = elevationFor(distanceM);
  let next;
  if (kind === "road") {
    const tuck = Math.max(0, Math.min(1, (TRACK_PAVING_EDGE_M - a) / TUCK_M.widthM)) * TUCK_M.depthM;
    next = Math.max((railY + crownedRoadOffsetM(a) - tuck) * (1 - out) + y * out, groundY + CLEAR_OF_GROUND_M.road);
  } else {
    const atKerb = railY + crownedRoadOffsetM(kerbM) + MIN_KERB_M;
    next = Math.max(y, atKerb * (1 - out) + y * out, groundY + CLEAR_OF_GROUND_M.footway);
  }
  return y + (next - y) * share;
}

/** 同じ点（1 mm の升目）の値を1度だけ求める。大きい数を鍵にすると遅いので、2段の Map にする。 */
function memoByPoint(make) {
  const rows = new Map();
  return (x, z) => {
    const [i, j] = [Math.round(x * 1000), Math.round(z * 1000)];
    let row = rows.get(i);
    if (!row) rows.set(i, (row = new Map()));
    let value = row.get(j);
    if (value === undefined) row.set(j, (value = make(x, z)));
    return value;
  };
}

/** 線路が曲がるか、勾配の変わる距離程（ALONG_STEP_M の倍数）。その前後 5 m の両端を結ぶ直線から離れる所。 */
const bends = new Map();
function trackBendsAt(distanceM) {
  let bent = bends.get(distanceM);
  if (bent === undefined) {
    const [from, to] = [Math.max(0, distanceM - 5), Math.min(SPINE_LENGTH, distanceM + 5)];
    const off = (at) => Math.abs(at((from + to) / 2) - (at(from) + at(to)) / 2);
    bent = off(elevationFor) > 0.003 || Math.hypot(off(routeX), off(routeZ)) > 0.03;
    bends.set(distanceM, bent);
  }
  return bent;
}

/** `value` が `at` を横切る所で三角形を割る。隣の三角形も同じ辺を同じ点で割るので、隙間は開かない。 */
function splitAt(triangles, value, at) {
  const out = [];
  for (const triangle of triangles) {
    const side = triangle.map((v) => value(v) - at);
    if (side.every((s) => s > -1e-4) || side.every((s) => s < 1e-4)) { out.push(triangle); continue; }
    const parts = [[], []];
    for (let i = 0; i < 3; i += 1) {
      const j = (i + 1) % 3;
      const [p, q, sp, sq] = [triangle[i], triangle[j], side[i], side[j]];
      if (sp >= -1e-4) parts[0].push(p);
      if (sp <= 1e-4) parts[1].push(p);
      if ((sp > 1e-4 && sq < -1e-4) || (sp < -1e-4 && sq > 1e-4)) {
        const t = sp / (sp - sq);
        const mix = (key) => p[key] + (q[key] - p[key]) * t;
        const cut = { x: mix("x"), y: mix("y"), z: mix("z"), distanceM: mix("distanceM"), lateralM: mix("lateralM"), beyondKerbM: mix("beyondKerbM") };
        parts[0].push(cut);
        parts[1].push(cut);
      }
    }
    for (const polygon of parts) for (let i = 1; i + 1 < polygon.length; i += 1) out.push([polygon[0], polygon[i], polygon[i + 1]]);
  }
  return out;
}

/** 辺の上の点とみなす離れ（cm）。割った点を 1 cm に丸めたずれより少し大きい。 */
const ON_EDGE_CM = 1.5;

/**
 * 割った点が、割らなかった隣の三角形の辺の途中に来る所で、その三角形も同じ点で割る。点を 1 cm に丸めるので、
 * 共有していないと 1〜5 mm のすき間が開く。
 */
function shareCutPoints(out, isCut, kept) {
  const pointKey = (v) => `${out.xz[v * 2]},${out.xz[v * 2 + 1]}`;
  const cell = (cm) => Math.floor(cm / 100);
  const cuts = new Map();
  const seen = new Set();
  for (let v = 0; v < out.rise.length; v += 1) {
    if (!isCut[v] || seen.has(pointKey(v))) continue;
    seen.add(pointKey(v));
    const key = nearCellKey(cell(out.xz[v * 2]), cell(out.xz[v * 2 + 1]));
    if (!cuts.has(key)) cuts.set(key, []);
    cuts.get(key).push(v);
  }
  /** 辺 a→b の途中に来る割った点を、a からの順に。同じ三角形の角と、もうほかの辺で使った点は除く。 */
  const onEdge = (a, b, used) => {
    const [ax, az, bx, bz] = [out.xz[a * 2], out.xz[a * 2 + 1], out.xz[b * 2], out.xz[b * 2 + 1]];
    const length = Math.hypot(bx - ax, bz - az);
    const found = [];
    if (length < 2) return found;
    for (let i = cell(Math.min(ax, bx) - 2); i <= cell(Math.max(ax, bx) + 2); i += 1) {
      for (let j = cell(Math.min(az, bz) - 2); j <= cell(Math.max(az, bz) + 2); j += 1) {
        for (const v of cuts.get(nearCellKey(i, j)) ?? []) {
          const [dx, dz] = [out.xz[v * 2] - ax, out.xz[v * 2 + 1] - az];
          const along = (dx * (bx - ax) + dz * (bz - az)) / length;
          if (along <= 0 || along >= length || used.has(pointKey(v))) continue;
          if (Math.abs(dx * (bz - az) - dz * (bx - ax)) / length <= ON_EDGE_CM) found.push({ v, along });
        }
      }
    }
    found.sort((p, q) => p.along - q.along);
    for (const { v } of found) used.add(pointKey(v));
    return found.map(({ v }) => v);
  };
  const tri = [];
  // 点は元の辺ごとに1度だけ集め、向かいの角へ扇に分ける。残りの2辺の点は、両端の三角形が受け持つ。
  const split = (a, b, c, ab, bc, ca) => {
    if (ab.length) {
      const chain = [a, ...ab, b];
      for (let k = 0; k + 1 < chain.length; k += 1) {
        split(chain[k], chain[k + 1], c, [], k + 2 === chain.length ? bc : [], k === 0 ? ca : []);
      }
    } else if (bc.length) split(b, c, a, bc, ca, []);
    else if (ca.length) split(c, a, b, ca, [], []);
    else tri.push(a, b, c);
  };
  for (let t = 0; t < out.tri.length; t += 3) {
    const [a, b, c] = [out.tri[t], out.tri[t + 1], out.tri[t + 2]];
    // 割った三角形どうしは、同じ線で割るので、もう同じ点を持っている。
    if (!kept.has(a)) { tri.push(a, b, c); continue; }
    const used = new Set([a, b, c].map(pointKey));
    split(a, b, c, onEdge(a, b, used), onEdge(b, c, used), onEdge(c, a, used));
  }
  out.tri = tri;
}

/**
 * 1枚のタイルの面（xz は cm の整数、tri は3つずつの添字）を割り、点ごとの高さ `rise`（浮きとの差、mm）を付けて返す。
 * 軌道から離れた三角形は割らない。`planeAt` は、面を浮かせる元の地形。
 */
export function crownSurfaceMesh({ xz, tri }, kind, planeAt) {
  const liftM = SURFACE_LIFT_M[kind];
  const locate = memoByPoint((x, z) => {
    const { distanceM, lateralM, offsetM } = routeReferenceFor(x, z);
    const kerbM = kerbOnSide(distanceM, lateralM < 0 ? -1 : 1);
    const reached = kerbM !== null && offsetM < kerbM + BLEND_OUT_M && crownShareAt(distanceM) > 0;
    return { distanceM, lateralM, beyondKerbM: kerbM === null ? Infinity : Math.abs(lateralM) - kerbM, reached };
  });
  const out = { xz: [], tri: [], rise: [] };
  const isCut = [];
  const kept = new Set();
  const add = (x, z, rise, cut = false) => {
    isCut.push(cut);
    out.tri.push(out.rise.length);
    out.xz.push(Math.round(x * 100), Math.round(z * 100));
    out.rise.push(rise);
  };
  for (let t = 0; t < tri.length; t += 3) {
    const plan = [tri[t], tri[t + 1], tri[t + 2]].map((i) => [xz[i * 2] / 100, xz[i * 2 + 1] / 100]);
    // 割った四角形をどちらの対角線で分けるかは点の順で決まる。どのタイルでも同じになるよう、上向きにそろえる。
    const [[ax, az], [bx, bz], [cx, cz]] = plan;
    if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) [plan[1], plan[2]] = [plan[2], plan[1]];
    const keep = () => { kept.add(out.rise.length); for (const [x, z] of plan) add(x, z, 0); };
    if (!plan.every(([x, z]) => isNearRoute(x, z)) || plan.some(([x, z]) => planeAt(x, z) === null)) { keep(); continue; }
    const at = plan.map(([x, z]) => locate(x, z));
    // 横断の途中に頂点が無くても、軌道をまたぐ三角形は拾う。
    const crosses = at.some((p) => p.lateralM > 0) && at.some((p) => p.lateralM < 0) && at.every((p) => Math.abs(p.lateralM) < 40);
    if (!crosses && !at.some((p) => p.reached)) { keep(); continue; }
    let pieces = [plan.map(([x, z], n) => ({ x, y: 0, z, distanceM: at[n].distanceM, lateralM: at[n].lateralM, beyondKerbM: at[n].beyondKerbM }))];
    if (at.every((p) => Number.isFinite(p.beyondKerbM))) {
      if (kind === "road") {
        // 曲線と勾配の変わり目では、先に距離の向きに割り、横の位置を引き直す。割る線は距離程だけで決まるので、
        // 隣の三角形も同じ所で割れる。
        const [from, to] = [Math.min(...at.map((p) => p.distanceM)), Math.max(...at.map((p) => p.distanceM))];
        if (to - from < 40) {
          for (let d = Math.ceil(from / ALONG_STEP_M) * ALONG_STEP_M; d < to; d += ALONG_STEP_M) if (trackBendsAt(d)) pieces = splitAt(pieces, (v) => v.distanceM, d);
        }
        if (pieces.length > 1) pieces = pieces.map((piece) => piece.map((v) => ({ ...v, lateralM: locate(v.x, v.z).lateralM, beyondKerbM: locate(v.x, v.z).beyondKerbM })));
        for (const line of [TRACK_PAVING_EDGE_M, TRACK_PAVING_EDGE_M - TUCK_M.widthM]) for (const sign of [-1, 1]) pieces = splitAt(pieces, (v) => v.lateralM, sign * line);
      }
      for (const line of [0, BLEND_OUT_M]) pieces = splitAt(pieces, (v) => v.beyondKerbM, line);
    }
    const raised = pieces.map((piece) => piece.map((v) => {
      const ground = planeAt(v.x, v.z);
      return Math.round((crownedHeight(kind, ground + liftM, ground, locate(v.x, v.z)) - ground - liftM) * 1000);
    }));
    // 割っても高さの変わらない三角形は、元のまま持つ。
    if (raised.flat().every((rise) => rise === 0)) { keep(); continue; }
    pieces.forEach((piece, n) => piece.forEach((v, k) => add(v.x, v.z, raised[n][k], !plan.some(([x, z]) => Math.hypot(x - v.x, z - v.z) < 1e-6))));
  }
  shareCutPoints(out, isCut, kept);
  return out;
}
