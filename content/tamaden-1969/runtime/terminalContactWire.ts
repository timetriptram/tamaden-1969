// 玉電ビルの駅の中と、そのすぐ外の架線の高さ。駅の中は梁が低いので、架線も低く張ってある。外へ出るとゆるく上がり、
// 途中の折れ点から坂になって、いつもの高さ（形式図のパンタグラフの高さ）に届く。根拠は
// `data/world/shibuya-terminal-rec2.json` の `terminalEnvelope.contactWire`。
// 架線（contactLine.ts）と、パンタグラフの上げ下げの両方がここを読むので、舟は線から離れない。
import { PANTOGRAPH_CONTACT_SHOE_TOP_Y, PANTOGRAPH_LOWERED_SHOE_TOP_Y } from "./deha200Geometry.ts";
import { SHIBUYA_TERMINAL } from "./terminalDatum.ts";

const { lowProfile, fullHeightFromRouteM } = SHIBUYA_TERMINAL.terminalEnvelope.contactWire;
const PROFILE: ReadonlyArray<readonly number[]> = [...lowProfile, [fullHeightFromRouteM, PANTOGRAPH_CONTACT_SHOE_TOP_Y]];

/** 高さの折れる距離程。線分はここで分ける。 */
export const TERMINAL_WIRE_BREAKS_M: readonly number[] = PROFILE.map(([routeM]) => routeM);

/** レール面からトロリ線の下面まで。 */
export function contactWireHeightAt(distanceM: number) {
  const next = PROFILE.findIndex(([routeM]) => routeM > distanceM);
  if (next < 0) return PANTOGRAPH_CONTACT_SHOE_TOP_Y;
  if (next === 0) return PROFILE[0][1];
  const [[fromM, from], [toM, to]] = [PROFILE[next - 1], PROFILE[next]];
  return from + ((to - from) * (distanceM - fromM)) / (toM - fromM);
}

/** パンタグラフを下げる割合。0＝形式図の上げた姿、1＝いちばん下げた姿。 */
export const pantographLoweringAt = (distanceM: number) =>
  (PANTOGRAPH_CONTACT_SHOE_TOP_Y - contactWireHeightAt(distanceM)) / (PANTOGRAPH_CONTACT_SHOE_TOP_Y - PANTOGRAPH_LOWERED_SHOE_TOP_Y);
