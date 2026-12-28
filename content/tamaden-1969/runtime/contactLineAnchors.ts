// 架線の柱のうち、写真で位置を読んだ物。createScene.ts（架線）と utilityLines.ts（街灯・電柱）が、
// 同じ表から柱を割り付ける。
//
// - `fixedSupportsM`：渋谷の専用軌道の格子の門形（`PRIVATE_TRACK_PORTALS_M`）。支持はここに必ず立ち、
//   あいだを等しいスパンで割る。
// - `localSupportsM`：併用軌道で、写真から読んだ柱の対。支持はここに必ず立つが、手前の街の柱は
//   動かさない（手前の2スパンだけを割り直す）。今は国道246号の口（`uemichi-world-pilot-rec3.json` の
//   `route246MouthContactLine`）と、大橋の島のわきの2対（`uemichi-ohashi-world-rec3.json` の
//   `landmarks.ohashiStop.overheadSpans`、Sassy 0114・0115）。
// - `carrierWires`：国道246号の口で、柱の代わりにスパン線の端を受ける、道に沿った線。
import uemichiOhashiWorld from "../data/world/uemichi-ohashi-world-rec3.json" with { type: "json" };
import uemichiWorldPilot from "../data/world/uemichi-world-pilot-rec3.json" with { type: "json" };
import type { LongitudinalCarrierWire } from "./contactLine.ts";
import { islandSpanFor } from "./safetyZoneLayout.ts";
import { PRIVATE_TRACK_PORTALS_M } from "./sites/shibuya1969";
import { STOPS } from "./tamadenRoute.ts";

/** 写真で読んだ柱の対。`lampSide` は腕の街灯の付く柱の側（+1 は route の +lateral）。 */
export interface PhotoReadSpan {
  distanceM: number;
  lampSide?: 1 | -1;
}

function ohashiSpans(): PhotoReadSpan[] {
  const stop = STOPS.find((candidate) => candidate.id === "ohashi");
  if (!stop) return [];
  return uemichiOhashiWorld.landmarks.ohashiStop.overheadSpans.spans.map((span) => ({
    // 島の端からの距離で持つ：写真で読めるのは、島の端との前後の関係。
    distanceM: islandSpanFor(stop, span.island === "down" ? 1 : -1)[span.end as "from" | "to"] + span.offsetM,
    lampSide: ("lampSide" in span ? span.lampSide : undefined) as 1 | -1 | undefined,
  }));
}

const mouth = uemichiWorldPilot.route246MouthContactLine;

function mouthSpans(): PhotoReadSpan[] {
  return mouth.spans.map((span) => ({ distanceM: span.distanceM, lampSide: ("lampSide" in span ? span.lampSide : undefined) as 1 | -1 | undefined }));
}

export const PHOTO_READ_SPANS: readonly PhotoReadSpan[] = Object.freeze([...mouthSpans(), ...ohashiSpans()].sort((a, b) => a.distanceM - b.distanceM));

/** 国道246号の口の、道に沿った線。 */
export const CARRIER_WIRES: readonly LongitudinalCarrierWire[] = Object.freeze([
  { side: mouth.carrierWire.side as 1 | -1, points: mouth.carrierWire.points },
]);

/** `planContactLineSupports` へ渡す、位置の決まった支持。 */
export const CONTACT_LINE_ANCHORS = Object.freeze({
  fixedSupportsM: PRIVATE_TRACK_PORTALS_M,
  localSupportsM: PHOTO_READ_SPANS.map((span) => span.distanceM),
  carrierWires: CARRIER_WIRES,
});
