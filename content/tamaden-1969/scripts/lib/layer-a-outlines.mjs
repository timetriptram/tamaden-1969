// 1棟ずつ作った目印の建物（buildings-1969.md の4段の A）の外形を、街の座標の環で返す。
// 名前の無い家並みの側が、二重に建てない・視線をさえぎる物として見る、の2つに使う。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { placeLocal } from "../../runtime/worldPlacement.ts";

const WORLD_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/world");
const readJson = (name) => JSON.parse(readFileSync(resolve(WORLD_DIR, name), "utf8"));

/** [{ id, ring: [[x, z], ...] }] */
export function landmarkOutlines() {
  return ["shibuya-terminal-rec2.json", "dogenzaka-1969.json", "uemichi-frontage-1969.json", "tamagawa-roadside-1969.json", "ohashi-roadside-1969.json"]
    .flatMap((name) => readJson(name).assets)
    .filter((asset) => asset.footprint)
    .map((asset) => ({
      id: asset.id,
      ring: asset.footprint.map(([x, z]) => {
        const p = placeLocal(asset.placement, x, z);
        return [p.x, p.z];
      }),
    }));
}

/** 道玄坂の10階のビルの脇の駐車場（平らな板で描く）。 */
export function dogenzakaLotOutline() {
  const lot = readJson("dogenzaka-lot-1968.json");
  return { id: lot.id, ring: lot.polygon };
}
