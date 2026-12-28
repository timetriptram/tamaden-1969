import terminalDocument from "../data/world/shibuya-terminal-rec2.json" with { type: "json" };
// 国鉄（山手線・山手貨物線）はOSMの派生（ODbL）なので別のファイルに持ち、ここで足す。
import jnrDocument from "../data/world/shibuya-jnr-1969-osm.json" with { type: "json" };
// 東横線も、駅の4線を国鉄の貨物線（OSM）から置くので別のファイル（ODbL）に持つ。
import toyokoDocument from "../data/world/shibuya-toyoko-1969-osm.json" with { type: "json" };
import type { WorldAsset } from "./worldAssetTypes";

export const SHIBUYA_TERMINAL = Object.freeze({
  ...terminalDocument,
  stopDatum: Object.freeze({ ...terminalDocument.stopDatum }),
  terminalEnvelope: Object.freeze({ ...terminalDocument.terminalEnvelope }),
  platforms: Object.freeze(terminalDocument.platforms.map((platform) => Object.freeze(platform))),
  assets: Object.freeze([...(terminalDocument.assets ?? []), ...jnrDocument.assets, ...toyokoDocument.assets].map((asset) => Object.freeze(asset))) as unknown as ReadonlyArray<WorldAsset>,
});

export const vehicleRouteEnvelope = (centerRouteDistanceM: number, vehicleLengthM: number) => Object.freeze({
  rearRouteDistanceM: centerRouteDistanceM - vehicleLengthM / 2,
  frontRouteDistanceM: centerRouteDistanceM + vehicleLengthM / 2,
});

export const initialVehicleRouteEnvelope = () => vehicleRouteEnvelope(
  SHIBUYA_TERMINAL.stopDatum.vehicleCenterRouteDistanceM,
  SHIBUYA_TERMINAL.stopDatum.vehicleLengthM,
);

export const isVehicleContainedAtShibuyaStop = () => {
  const envelope = initialVehicleRouteEnvelope();
  return envelope.rearRouteDistanceM >= SHIBUYA_TERMINAL.stopDatum.stopRouteDistanceM
    && envelope.frontRouteDistanceM <= SHIBUYA_TERMINAL.terminalEnvelope.maximumRouteDistanceM;
};
