// 1969年版の併用軌道の車道の高さ。線路の舗装の縁でレール面にそろい、そこから縁石へゆるく下がる。
//
// 根拠は2つに分かれ、確かさが違う。
// - 線路の舗装の縁に段が無いこと（observed、ただし大橋の1か所）：Sassy 0112・0115・0123（1969年5月）の横断歩道の
//   白線は、線路の舗装から車道へまっすぐ続く。前の形（縁の外の約1.7 m で 15 cm 下がる）なら、線はそこで折れて写る。
//   ほかの区間も同じとするのは inferred。軌道建設規程 第11条（今の版）も、軌条面と道路面に高低を付けないとする。
// - 縁石へ下がる勾配 1.5%（assumed）：道路構造令（1970年）第24条の、舗装した車道の横断勾配 1.5〜2% の小さい方。
//   1969年の断面図は見つかっていない。上の3枚には、この下がりも見えない。
//
// 高さの決まりは、ここだけに書く。街路の面を作る時（scripts/lib/crowned-street-surface.mjs）に、軌道に近い三角形を
// この高さに合わせて割り、タイルに入れる。実行時に読むのは、道の車の高さ（periodTrafficLayer.ts）だけ。
// 2025年版の道は別に作るので、変わらない。
import { SPINE_LENGTH, trackCentreSpacing_m } from "./tamadenRoute.ts";
import { EMBEDDED_PAVING, EMBEDDED_RAIL, RAIL_HALF_GAUGE_M, RAIL_TOP_Y } from "./trackGeometry.ts";

/** 車道の横断勾配（assumed、上の注記）。 */
export const ROAD_CROSSFALL = 0.015;
/** 線路の舗装の縁（軌道の中心から）。 */
export const TRACK_PAVING_EDGE_M = trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;
/** 道玄坂上の交差点は前の高さのまま。交差点の先の口から、この区間で移る。 */
export const CROWN_FROM_M = 450;
const CROWN_FULL_M = 470;
/** 模型の線路の終わりでは、この長さで前の高さへ戻す。 */
const CROWN_END_EASE_M = 10;
/** 前の高さ（地形をレール面の 0.30 m 下へ切り、街路の面を 0.17 m 浮かせる）。 */
const FLAT_ROAD_BELOW_RAIL_M = 0.13;

const smooth = (t: number) => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u); };

/** 距離程ごとの、この形を使う割合（0＝前の高さ）。 */
export function crownShareAt(distanceM: number) {
  return Math.min(smooth((distanceM - CROWN_FROM_M) / (CROWN_FULL_M - CROWN_FROM_M)), smooth((SPINE_LENGTH - distanceM) / CROWN_END_EASE_M));
}

/** 線路の舗装の縁から `lateralM` へ下がった車道の高さ（レールの高さの基準から）。 */
export function crownedRoadOffsetM(lateralM: number) {
  return RAIL_TOP_Y - EMBEDDED_RAIL.pavingBelowRailM - ROAD_CROSSFALL * Math.max(0, Math.abs(lateralM) - TRACK_PAVING_EDGE_M);
}

/** 道の上の点（車が載る面）の高さ。縁石の内側だけで使う。 */
export function roadHeightOffsetM(distanceM: number, lateralM: number) {
  const share = crownShareAt(distanceM);
  return crownedRoadOffsetM(lateralM) * share - FLAT_ROAD_BELOW_RAIL_M * (1 - share);
}
