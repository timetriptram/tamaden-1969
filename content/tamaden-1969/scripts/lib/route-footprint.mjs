// 建物の外形と軌道の関係。`portal`（軌道がその中を通る建物）の判定はここ1箇所。
//
// LOD1のタイル（`build-runtime-modern-buildings.mjs`）とLOD2の抽出
// （`extract-plateau-lod2-landmark.mjs`）の双方が同じ答えを出す必要がある。
// LOD2へ回した棟はLOD1から抜くので、判定が食い違うと `portal` の印が消える。
import { routeX, routeZ, SPINE_LENGTH } from "../../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../../runtime/worldPlacement.ts";
import { pointInRing } from "./geometry2d.mjs";

/**
 * 1969年の建築限界（`REF-INT-CLEARANCE-ENVELOPE-1969`）の半幅。軌道中心から
 * これより内側に外形が入る建物は、電車がその中を通る。
 */
export const CLEARANCE_HALF_WIDTH_M = 2.95;

/**
 * 渋谷駅のまわりの円（2026-10-04、「渋谷駅の周囲のビルはさらにたてて欲しい」）。
 *
 * 現代版の建物は軌道からの距離（帯）で選ぶが、渋谷は軌道の起点なので、帯だけ
 * では駅の裏手（軌道の先）がそこで途切れる。起点（距離程0 m）から半径400 mの
 * 円を足す。PLATEAUの抽出は駅のまわりで横600 mまであり、円の中は771棟
 * （帯250 mの外に出るぶんを含む）。高さ30 m以上が165棟ある。
 *
 * LOD1（`build-runtime-modern-buildings.mjs`）とLOD2の全棟プロファイル
 * （`extract-plateau-lod2-landmark.mjs`）で同じ円を使う。
 */
export const STATION_DISC = Object.freeze({ routeM: 0, radiusM: 400 });

/** 重心が渋谷駅の円の中にあるか。 */
export function insideStationDisc(x, z) {
  return Math.hypot(x - routeX(STATION_DISC.routeM), z - routeZ(STATION_DISC.routeM)) <= STATION_DISC.radiusM;
}

/**
 * この建物の中を軌道が通るか（干渉の policy の `portal`）。
 *
 * 判定は2つ要る。外形の頂点が包絡の中に入る場合と、**頂点はどれも外なのに
 * 建物が軌道をまたいでいる**場合——大きな街区は辺が長く、軌道の左右に頂点が
 * 分かれることがある。後者は軌道側の点が多角形の中にあるかで見る。
 *
 * @param {[number, number][]} ring 閉じていない外形（runtime ENUのx,z [m]）
 * @returns {boolean}
 */
export function routePassesThrough(ring) {
  let minOffset = Infinity;
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of ring) {
    // 幅の足切りに使う `nearestRoute` は2 m刻みの近似で、包絡の境目では
    // ±数十cmずれる。portal は「軌道が中を通るか」という是非の判定なので、
    // 検査側と同じ `routeReferenceFor` の射影で決める。
    const reference = routeReferenceFor(x, z);
    if (reference.offsetM < minOffset) minOffset = reference.offsetM;
    if (reference.distanceM < lo) lo = reference.distanceM;
    if (reference.distanceM > hi) hi = reference.distanceM;
  }
  if (minOffset <= CLEARANCE_HALF_WIDTH_M) return true;
  for (let d = Math.max(0, lo - 5); d <= Math.min(SPINE_LENGTH, hi + 5); d += 2) {
    if (pointInRing(routeX(d), routeZ(d), ring)) return true;
  }
  return false;
}

/**
 * 軌道がこの footprint の**中**を通る長さ [m]。0なら通っていない。
 *
 * `routePassesThrough` は「包絡に触れるか」も是とするので、脇をかすめるだけの
 * 建物も真になる。中に入るかどうかは別の問いで、こちらは通った長さで答える。
 * 裏面だけの殻（中に居ることを見せるためのもの）はこの長さで決める。
 *
 * @param {[number, number][]} ring 閉じていない外形（runtime ENUのx,z [m]）
 * @returns {number} 1 m刻みで数えた長さ
 */
export function routeInsideLengthM(ring) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of ring) {
    const reference = routeReferenceFor(x, z);
    if (reference.distanceM < lo) lo = reference.distanceM;
    if (reference.distanceM > hi) hi = reference.distanceM;
  }
  let inside = 0;
  for (let d = Math.max(0, lo - 5); d <= Math.min(SPINE_LENGTH, hi + 5); d += 1) {
    if (pointInRing(routeX(d), routeZ(d), ring)) inside += 1;
  }
  return inside;
}

/** 底面の輪郭の、軌道の中心にいちばん近い所までの横の距離 [m]。角だけでなく、辺の途中も 2 m おきに見る。 */
export function nearestWallM(ring, referenceFor) {
  let nearest = Infinity;
  ring.forEach(([x1, z1], i) => {
    const [x2, z2] = ring[(i + 1) % ring.length];
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 2));
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      nearest = Math.min(nearest, referenceFor(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t).offsetM);
    }
  });
  return nearest;
}
