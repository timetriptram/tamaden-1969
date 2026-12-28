// 練習で次の停留場へ走るあいだに出す、路線の説明（2026-12-26 作者「路線の説明を入れる、銀座線が見えるとか、ここまで専用軌道で
// 今はマークシティの中とか、ここから出るとか」）。窓から見える物だけを言うので、出す所を実物の端で切り、年代で言い分ける。
// 渋谷から大橋までの話なので、三軒茶屋ゆきのときだけ出す。
import { STOP_WINDOW_M } from "./doorControl.ts";
import { DEDICATED_TRACK_END_M } from "./routeFrame.ts";
import { DOWN, type RunDirection } from "./runDirection.ts";
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { STOPS } from "./tamadenRoute.ts";

/**
 * 渋谷マークシティの棟が線路に掛かる範囲の端 [m]（車体の中心の距離程）。2025年版の建物（PLATEAU の輪郭）と線路の中心線の
 * 重なりで、棟の西の端は 332 m。テストで配る建物のデータと比べる。
 */
export const MARK_CITY_WEST_M = 332;
export const MARK_CITY_EAST_M = 63;
/**
 * 1969年に、左の窓に銀座線の車庫が見え始める所 [m]。車庫の線は 200 m あたりで南へ開き、留め置いた電車が左に並ぶ。
 */
export const GINZA_DEPOT_FROM_M = 200;

/** 車庫の話を終えて、道玄坂上の話へ移る所 [m]。電車が左に見えるのは約 310 m まで。 */
const GINZA_DEPOT_TO_M = 290;

/** 上通の停止位置 [m]。ここから先は玉川通り（国道246号）を走る。 */
const ROUTE_246_FROM_M = stopCentreFor(STOPS[1], DOWN);
/** 空の話を始め、2025年と見比べてもらう所 [m]。上通と大坂の中ほど。ここから大坂の上までの約200 m で、押して戻ってこられる（2026-12-28 に時速45 km ほどで約130 m）。 */
export const OPEN_SKY_FROM_M = 820;
/** 大坂の下り坂の始まり [m]。約430 m のあいだ −41‰ が続く。 */
export const OSAKA_TOP_M = 1027;
/** 大坂を下り切る手前 [m]。40 km/h で下りてきた人に、大橋のブレーキの合図を出す所（practiceSteps.ts）と、大橋の歩道橋（1,440 m）の手前。 */
export const OSAKA_FOOT_M = 1400;

export type RouteNoteId = "platform" | "route246" | "jointBeat" | "cobbles" | "ginzaDepot" | "toStreet" | "toStreetModern";

/** `beatDue` は、継目の音の絵をまだ見せていないか、見せている途中か。2025年と見比べて遅くなった人には、車庫を過ぎてから出す。 */
export function routeNoteAt(trainCentreM: number, direction: RunDirection, edition: string, beatDue = false): RouteNoteId | null {
  if (direction !== DOWN) return null;
  if (trainCentreM < MARK_CITY_EAST_M) return edition === "1969" ? "platform" : null;
  // 空の話は、2025年と見比べる歩（practiceSteps.ts）が言う。
  if (trainCentreM >= ROUTE_246_FROM_M) return trainCentreM < OPEN_SKY_FROM_M ? "route246" : null;
  // 停まっていた所から発車したときに、もう1度言わない。石畳は、道玄坂上から上通の停留場の少し先まで残っていた（『鉄道今昔 よみがえる玉電』23頁）。
  if (trainCentreM >= DEDICATED_TRACK_END_M) return edition === "1969" && trainCentreM < stopCentreFor(STOPS[1], DOWN) - STOP_WINDOW_M ? "cobbles" : null;
  if (trainCentreM >= MARK_CITY_WEST_M) return edition === "2025" ? "toStreetModern" : "toStreet";
  // 2025年は建物の中を抜けるので、窓から見える物が無い。
  if (edition === "2025") return null;
  if (trainCentreM >= GINZA_DEPOT_FROM_M && trainCentreM < GINZA_DEPOT_TO_M) return "ginzaDepot";
  if (beatDue) return "jointBeat";
  // 車庫と道玄坂上のあいだに「もうすぐ 上通」を挟むと、どちらに停まるのか分からない（2026-12-29 作者）。間を空けずにつなぐ。
  return trainCentreM >= GINZA_DEPOT_TO_M ? "toStreet" : null;
}
