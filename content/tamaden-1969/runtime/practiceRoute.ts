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

/** 継目の音の絵を出し始める所 [m]。「専用軌道で道玄坂上へ」を読み終えてから、車庫が見えるまでのあいだ。 */
const JOINT_BEAT_FROM_M = 150;
/** 車庫の札を出し始める終わり [m]。電車が左に見えるのは約 310 m までで、札は 4.5 秒（約45 m）残る。 */
const GINZA_DEPOT_TO_M = 270;

/** 上通を出てから大坂の上まで、玉川通り（国道246号）を走る [m]。前の半分で道の話、後ろの半分で頭の上の話をする。 */
const ROUTE_246_FROM_M = stopCentreFor(STOPS[1], DOWN);
const OPEN_SKY_FROM_M = 820;
/** 外から車庫を見るときに、画の真ん中へ入れる所：距離程と、線路の中心から左への距離 [m]（道と庫のあいだの、線路が扇に開く所）。 */
export const OHASHI_DEPOT_YARD = { routeM: 1545, leftM: 75 } as const;
/** 大坂の下り坂の始まり [m]。約430 m のあいだ −41‰ が続く。 */
export const OSAKA_TOP_M = 1027;
/**
 * 大橋の車庫の前で、一時停止するように言う範囲 [m]（車体の中心）。車庫は左の route 約1,450〜1,600 m、道から約50〜100 m 奥。始まりは大橋の
 * 歩道橋（1,440 m）の手前で、終わりは、大坂を40 km/h で下りてきた人に大橋のブレーキの合図を出す所。
 */
export const OHASHI_DEPOT_FROM_M = 1400;
export const OHASHI_DEPOT_TO_M = 1470;

export type RouteNoteId = "platform" | "route246" | "openSky" | "underExpressway" | "offStreetTrack" | "jointBeat" | "cobbles" | "ginzaDepot" | "toStreet" | "toStreetModern";

export function routeNoteAt(trainCentreM: number, direction: RunDirection, edition: string): RouteNoteId | null {
  if (direction !== DOWN) return null;
  if (trainCentreM < MARK_CITY_EAST_M) return edition === "1969" ? "platform" : null;
  if (trainCentreM >= ROUTE_246_FROM_M) {
    if (trainCentreM >= OSAKA_TOP_M) return null;
    return trainCentreM < OPEN_SKY_FROM_M ? "route246" : edition === "1969" ? "openSky" : "underExpressway";
  }
  // 停まっていた所から発車したときに、もう1度言わない。石畳は、道玄坂上から上通の停留場の少し先まで残っていた（『鉄道今昔 よみがえる玉電』23頁）。
  if (trainCentreM >= DEDICATED_TRACK_END_M) return edition === "1969" && trainCentreM < stopCentreFor(STOPS[1], DOWN) - STOP_WINDOW_M ? "cobbles" : null;
  if (trainCentreM >= MARK_CITY_WEST_M) return edition === "2025" ? "toStreetModern" : "toStreet";
  // 2025年は建物の中を抜けるので、窓から見える物が無い。
  if (edition === "2025") return null;
  if (trainCentreM < JOINT_BEAT_FROM_M) return "offStreetTrack";
  if (trainCentreM < GINZA_DEPOT_FROM_M) return "jointBeat";
  return trainCentreM < GINZA_DEPOT_TO_M ? "ginzaDepot" : null;
}
