// 1969年の街路の縁石が、軌道から左右にどれだけ離れているか。
//
// 正本は `reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json`
// （`scripts/build-axis-kerbs.mjs` が承認した車道の幅から作る、ODbL）。
// 縁石・電柱・街灯・道路の車の配置が、同じこの値を読む。
import axisKerbs from "../reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json" with { type: "json" };

const stations = axisKerbs.stations as Array<[number, number, number]>;

export const AXIS_KERBS_SOURCE_ID = axisKerbs.id;
export const AXIS_KERBS_FROM_M = stations[0][0];
export const AXIS_KERBS_TO_M = stations[stations.length - 1][0];

/**
 * 距離程 `distanceM` での縁石の位置。`leftM` は正の lateral（距離程の増える向きの
 * 左）、`rightM` は負の lateral の側で、どちらも軌道からの距離（正の数）。
 * 併用軌道の始まりより前（専用軌道）では null。道玄坂へ斜めに入る416 m付近では、
 * 片側が負（縁石が軌道の反対側にある）になりうる。
 */
export function axisKerbsAt(distanceM: number): { leftM: number; rightM: number } | null {
  if (distanceM < AXIS_KERBS_FROM_M) return null;
  if (distanceM >= AXIS_KERBS_TO_M) {
    const last = stations[stations.length - 1];
    return { leftM: last[1], rightM: last[2] };
  }
  const index = Math.min(stations.length - 2, Math.floor((distanceM - AXIS_KERBS_FROM_M) / axisKerbs.stepM));
  const [d0, l0, r0] = stations[index];
  const [d1, l1, r1] = stations[index + 1];
  const t = (distanceM - d0) / (d1 - d0);
  return { leftM: l0 + (l1 - l0) * t, rightM: r0 + (r1 - r0) * t };
}

/** 縁石の位置を、横の向き（+1＝正の lateral、-1＝負）で引く。 */
export function kerbOnSide(distanceM: number, side: 1 | -1) {
  const kerbs = axisKerbsAt(distanceM);
  if (!kerbs) return null;
  return side > 0 ? kerbs.leftM : kerbs.rightM;
}
