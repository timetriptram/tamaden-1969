// 1969年の玉川線が走った街路の車道の幅（承認した値だけ）。
//
// それまで runtime には車道の幅の出どころが3つあった（縁石・街灯の kerbOffsetAt、
// corridor package の widthProfile、街路網の幅）。区間ごとに史料で考証し、
// 2026-10-25 の作者判断で次の正本にそろえた。
//
//   416–533 m      道玄坂。2026-08-27 の航空写真レビューで宣言した19.0 m
//                  （REF-WRD-OSM-ERA-OVERRIDES の name:道玄坂）
//   533 m–         REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS の
//                  generatedCarriageway.runs（上通の停留場のわきから大坂上の先までは両側の縁石の表
//                  REF-RTE-UEMICHI-KERBS-1966、大坂上の先—三軒茶屋の手前30 m＝
//                  2026-10-16承認の1962年断面、三軒茶屋の先24 m）
//
// 幅の数値はどれもOSM由来ではない（宣言値・承認値）。ODbLが及ぶのは、道玄坂の
// 車道の中心が軌道からどれだけずれているか（build-axis-kerbs.mjs）だけである。
//
// 車道の中心：道玄坂は街路の中心（street）、玉川通りは道路区域の中央（road-area）。軌道は、上通の先と
// 三軒茶屋で中央から外れる（road-area-centre.mjs）。

import { readFile } from "node:fs/promises";

import { measuredKerbsAt } from "./road-area-centre.mjs";

const contentDirectory = new URL("../../", import.meta.url);

export async function approvedCarriagewayRuns() {
  const [overrides, reconstruction, route] = await Promise.all([
    readFile(new URL("reference/annotations/REF-WRD-OSM-ERA-OVERRIDES.json", contentDirectory), "utf8").then(JSON.parse),
    readFile(new URL("reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json", contentDirectory), "utf8").then(JSON.parse),
    readFile(new URL("data/routes/tamagawa-shibuya-ohashi-georeferenced.json", contentDirectory), "utf8").then(JSON.parse),
  ]);
  const generated = reconstruction.generatedCarriageway.runs;
  const startOfGenerated = Math.min(...generated.map((run) => run.fromM));
  const dogenzaka = overrides.streets["name:道玄坂"];
  return [
    {
      fromM: route.sharedTrackStartM,
      toM: startOfGenerated,
      widthM: dogenzaka.widthM,
      street: "道玄坂",
      widthBasis: dogenzaka.widthBasis,
      sourceId: "REF-WRD-OSM-ERA-OVERRIDES#name:道玄坂",
      centredOn: "street",
    },
    ...generated.map((run) => ({
      fromM: run.fromM,
      toM: run.toM,
      ...(run.kerbs ? { kerbs: run.kerbs } : { widthM: run.widthM }),
      street: run.street,
      widthBasis: run.widthBasis,
      sourceId: "REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS#generatedCarriageway",
      centredOn: "road-area",
    })),
  ];
}

const PROFILE_STEP_M = 10;
/** 区間ごとの車道の幅。縁石の表から作る区間は、PROFILE_STEP_M おきに分けて、軌道に直角の幅を出す。 */
export async function carriagewayWidthProfile() {
  return (await approvedCarriagewayRuns()).flatMap(({ fromM, toM, widthM, kerbs, widthBasis }) => {
    if (!kerbs) return [{ fromM, toM, widthM, widthBasis }];
    const count = Math.ceil((toM - fromM) / PROFILE_STEP_M);
    return Array.from({ length: count }, (_, k) => {
      const [a, b] = [k, k + 1].map((n) => Math.round((fromM + ((toM - fromM) * n) / count) * 10) / 10);
      const { leftM, rightM } = measuredKerbsAt((a + b) / 2);
      return { fromM: a, toM: b, widthM: Math.round((leftM + rightM) * 100) / 100, widthBasis };
    });
  });
}
