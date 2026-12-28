// 玉川通りの道路区域の中央が、軌道からどれだけ離れているか。
//
// 大坂から三軒茶屋の手前までは、軌道を道路区域の中央に置いた（2026-10-15 Review 1 決定1a）ので 0。
// 三軒茶屋では軌道が北西へ寄る（2026-12-23 作者、scripts/shift-sangenjaya-track.mjs）。縁石と車道は
// 動かないので、車道と縁石を軌道から作る所は、この値だけ軌道から横へずらす。
//
// 上通の先のクランク（2026-12-24 作者、scripts/shift-uemichi-crank.mjs）では、車道を軌道から作らず、両側の縁石を
// 別々に測った表（REF-RTE-UEMICHI-KERBS-1966）から作る。軌道は、広がった道の中を中央から外れて走る。
// 2025年版の棟を切り出す線は、クランクを入れる前の線と距離程のまま。
import { readFileSync } from "node:fs";

import { routeRuntimeSamples, routeX, routeZ, SPINE_LENGTH } from "../../runtime/tamadenRoute.ts";
import { projectOnChain, sampleChain } from "./alignment-chain.mjs";

const PROPOSAL_URL = new URL("../../reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json", import.meta.url);
const shift = JSON.parse(readFileSync(PROPOSAL_URL, "utf8")).trackShift ?? null;
const crank = JSON.parse(readFileSync(new URL("../../reference/geospatial-derived/tamaden-uemichi-crank-alignment.json", import.meta.url), "utf8"));
const centreLine = shift ? sampleChain(shift.roadAreaCentreSegments, 1) : [];

/** 距離程 d の軌道の法線の向き（worldPoint の正の lateral＝距離程の増える向きの左）。 */
function frameAt(d) {
  const a = Math.max(0, d - 0.5);
  const b = Math.min(SPINE_LENGTH, d + 0.5);
  const tx = routeX(b) - routeX(a);
  const tz = routeZ(b) - routeZ(a);
  const length = Math.hypot(tx, tz) || 1;
  return { x: routeX(d), z: routeZ(d), nx: tz / length, nz: -tx / length };
}

/** 距離程 d の軌道の法線が線 line を横切る所の横位置（正＝左）。いちばん近い交点。端の片は少しだけ延ばす。 */
function lateralOnLine(d, line, limitM) {
  const { x, z, nx, nz } = frameAt(d);
  let best = null;
  for (let i = 1; i < line.length; i += 1) {
    const a = line[i - 1];
    const b = line[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const denominator = dx * nz - dz * nx;
    if (Math.abs(denominator) < 1e-9) continue;
    const t = ((x - a.x) * nz - (z - a.z) * nx) / denominator;
    // 端では、軌道の法線が線の終わりのすぐ先を通ることがある。
    if (t < (i === 1 ? -3 : -1e-6) || t > (i === line.length - 1 ? 3 : 1 + 1e-6)) continue;
    const lateral = (a.x + dx * t - x) * nx + (a.z + dz * t - z) * nz;
    if (Math.abs(lateral) < limitM && (best === null || Math.abs(lateral) < Math.abs(best))) best = lateral;
  }
  if (best === null) throw new Error(`${d} m の法線の上に線が無い`);
  return best;
}

// ---- 上通の停留場のわきから先：両側の縁石の表 ----
/** 表の点を、行き過ぎの無い滑らかな曲線（Fritsch–Carlson）でつないだ横の値。 */
function monotoneCurve(points) {
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === points.length - 1) return slopes.at(-1);
    const [a, b] = [slopes[i - 1], slopes[i]];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (x) => {
    let i = points.findIndex(([px]) => px >= x);
    if (i < 0) i = points.length - 1;
    i = Math.max(1, i);
    const [[x0, y0], [x1, y1]] = [points[i - 1], points[i]];
    const h = x1 - x0;
    const t = Math.max(0, Math.min(1, (x - x0) / h));
    return y0 * (1 + 2 * t) * (1 - t) ** 2 + tangents[i - 1] * h * t * (1 - t) ** 2 + y1 * t * t * (3 - 2 * t) + tangents[i] * h * t * t * (t - 1);
  };
}
const kerbTable = JSON.parse(readFileSync(new URL("../../reference/annotations/REF-RTE-UEMICHI-KERBS-1966.json", import.meta.url), "utf8"));
const KERB_STEP_M = 2;
/** 縁石と、そのあいだの中央の線。物差しはクランクを入れる前の線。 */
const kerbLines = (() => {
  const base = sampleChain(crank.beforeSegments, 0.5);
  const northWest = monotoneCurve(kerbTable.northWest);
  const southEast = monotoneCurve(kerbTable.southEast);
  const [from, to] = [kerbTable.northWest[0][0], Math.min(kerbTable.northWest.at(-1)[0], base.at(-1).m)];
  const count = Math.ceil((to - from) / KERB_STEP_M);
  const lines = { northWest: [], southEast: [], centre: [] };
  for (let k = 0; k <= count; k += 1) {
    const s = from + ((to - from) * k) / count;
    const i = Math.max(1, base.findIndex(({ m }) => m >= s));
    const [a, b] = [base[i - 1], base[i]];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const [tx, tz] = [(b.x - a.x) / length, (b.z - a.z) / length];
    const at = (y) => ({ x: a.x + tx * (s - a.m) - tz * y, z: a.z + tz * (s - a.m) + tx * y });
    const [nw, se] = [northWest(s), southEast(s)];
    lines.northWest.push(at(nw));
    lines.southEast.push(at(se));
    lines.centre.push(at((nw + se) / 2));
  }
  return lines;
})();
const trackSamples = routeRuntimeSamples.map(({ x, z, distanceM }) => ({ x, z, m: distanceM }));
const trackMOf = (index) => projectOnChain(trackSamples, kerbLines.centre.at(index).x, kerbLines.centre.at(index).z).m;
/** 縁石の表が受け持つ、今の距離程の範囲。 */
export const MEASURED_KERBS_M = { from: Math.round(trackMOf(0) * 10) / 10, to: Math.round(trackMOf(-1) * 10) / 10 };
const inMeasuredKerbs = (d) => d >= MEASURED_KERBS_M.from && d <= MEASURED_KERBS_M.to;
const KERB_LIMIT_M = 45;

/** 縁石の表から、左右の縁石までの横の距離（m、どちらも正の数。左＝南東）。表の外では null。 */
export function measuredKerbsAt(d) {
  if (!inMeasuredKerbs(d)) return null;
  return { leftM: lateralOnLine(d, kerbLines.southEast, KERB_LIMIT_M), rightM: -lateralOnLine(d, kerbLines.northWest, KERB_LIMIT_M) };
}

/** 縁石の表が受け持つ車道の中央の線と、そこでの幅と距離程。車道の帯を作る所が使う。 */
export function measuredCarriageway() {
  return kerbLines.centre.map(({ x, z }, i) => {
    const before = kerbLines.centre[Math.max(0, i - 1)];
    const after = kerbLines.centre[Math.min(kerbLines.centre.length - 1, i + 1)];
    const length = Math.hypot(after.x - before.x, after.z - before.z);
    const [nx, nz] = [-(after.z - before.z) / length, (after.x - before.x) / length];
    const { northWest, southEast } = kerbLines;
    // 表の両側の点を結ぶ向きは、中央の線と直角とは限らないので、直角の幅に直す。
    const widthM = Math.abs((northWest[i].x - southEast[i].x) * nx + (northWest[i].z - southEast[i].z) * nz);
    return { x, z, widthM, distanceM: trackMOf(i) };
  });
}

/** 道路区域の中央の横位置（m、正＝距離程の増える向きの左）。軌道と重なる所は 0。 */
export function roadAreaCentreLateralAt(d) {
  const kerbs = measuredKerbsAt(d);
  if (kerbs) return (kerbs.leftM - kerbs.rightM) / 2;
  if (!shift || d <= shift.fromRouteM) return 0;
  return lateralOnLine(d, centreLine, 20);
}

// 引き直す前の線と、そのときの距離程（2025年版の棟の切り出しだけが使う）。クランクの前後は今の軌道と同じ場所で、
// クランクより先は距離程だけが lengthChangeM ずつ違う。
const crankEndM = crank.routeRangeM.to;
const uncrankedLine = [
  ...routeRuntimeSamples.filter(({ distanceM }) => distanceM < crank.beforeSegments[0].fromM).map(({ x, z, distanceM }) => ({ x, z, m: distanceM })),
  ...sampleChain(crank.beforeSegments, 1),
  ...routeRuntimeSamples.filter(({ distanceM }) => distanceM > crankEndM).map(({ x, z, distanceM }) => ({ x, z, m: distanceM - crank.lengthChangeM })),
];
const routeMOf = (m) => m + shift.routeMFromChainM - crank.lengthChangeM;
const pointOn = (samples, m) => {
  let i = samples.findIndex((sample) => sample.m >= m);
  if (i < 0) i = samples.length - 1;
  if (i === 0) return { x: samples[0].x, z: samples[0].z };
  const [a, b] = [samples[i - 1], samples[i]];
  const t = Math.min(1, (m - a.m) / (b.m - a.m));
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
};

/** 道路区域の中央に沿った線の長さ（m、渋谷から）。寄せる前の軌道の線の長さと同じ。 */
export const ROAD_AREA_LENGTH_M = shift ? Math.round(routeMOf(centreLine.at(-1).m) * 10) / 10 : SPINE_LENGTH;

/**
 * 道路区域の中央に沿った線への射影（routeReferenceFor と同じ意味の distanceM・offsetM）。
 *
 * 2025年版の街は、この線からの距離で切り出す。街は動かないので、軌道の線を寄せても、出す建物が
 * 変わらないようにするため。上通の先と三軒茶屋のほかでは、軌道と同じ線。
 */
export function roadAreaReferenceFor(x, z) {
  const track = projectOnChain(uncrankedLine, x, z);
  if (!shift || track.m < routeMOf(centreLine[0].m)) return { distanceM: track.m, offsetM: track.offsetM };
  const { m, offsetM } = projectOnChain(centreLine, x, z);
  return { distanceM: routeMOf(m), offsetM };
}

/** 道路区域の中央に沿った線の、渋谷から distanceM の点。 */
export function roadAreaPointAt(distanceM) {
  if (!shift || distanceM < routeMOf(centreLine[0].m)) return pointOn(uncrankedLine, distanceM);
  return pointOn(centreLine, distanceM - routeMOf(0));
}

/** 道路区域の中央の点 [x, z]。 */
export function roadAreaCentreAt(d) {
  const lateral = roadAreaCentreLateralAt(d);
  if (lateral === 0) return [routeX(d), routeZ(d)];
  const { x, z, nx, nz } = frameAt(d);
  return [x + nx * lateral, z + nz * lateral];
}
