// 軌道に沿った縁石の位置（左右別）を作る。
//
// 幅は approved-carriageway.mjs の承認値。玉川通りは道路区域の中央から左右同じで、
// 軌道もその中央を走る。上通の先は両側の縁石を別々に測った表から、三軒茶屋では軌道が
// 北西へ寄るので、左右が違う（road-area-centre.mjs）。道玄坂は街路の車道の中心が軌道から
// 最大3 mほどずれているので、出荷している街路網（public/…/historical/streets-*.json、
// ODbL）から道玄坂の中心の横位置を5 mごとに測り、左右の縁石を別々に出す。
// 中心の横位置はOSMの中心線から来るので、出力ファイルはODbLに従う。
//
// 出力：reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json
//   stations[]: [距離程, 左の縁石（正の横距離）, 右の縁石（正の数で、軌道から右へ）]
//   左＝距離程の増える向きの左（worldPoint の正の lateral）。
//
//   node content/tamaden-1969/scripts/build-axis-kerbs.mjs          生成
//   node content/tamaden-1969/scripts/build-axis-kerbs.mjs --check  再生成せず差を検査

import { readFile, readdir, writeFile } from "node:fs/promises";

import { SPINE_LENGTH, routeX, routeZ } from "../runtime/tamadenRoute.ts";
import { approvedCarriagewayRuns } from "./lib/approved-carriageway.mjs";
import { measuredKerbsAt, roadAreaCentreLateralAt } from "./lib/road-area-centre.mjs";

const repository = new URL("../../../", import.meta.url);
const contentDirectory = new URL("../", import.meta.url);
const tilesDirectory = new URL("public/tamaden-1969/historical/", repository);
const outputUrl = new URL("reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json", contentDirectory);

const STEP_M = 5;
/** 道玄坂の中心がこれより遠いところは、その駅では測れなかったとして前後から補う。 */
const SEARCH_M = 12;

async function streetsNamed(prefix) {
  const roads = [];
  for (const name of (await readdir(tilesDirectory)).filter((file) => /^streets-\d+\.json$/.test(file))) {
    const tile = JSON.parse(await readFile(new URL(name, tilesDirectory), "utf8"));
    for (const road of tile.roads ?? []) if (String(road.name ?? "").startsWith(prefix)) roads.push(road);
  }
  return roads;
}

/** 距離程 d での、街路の中心の横位置（正＝左）。見つからなければ null。 */
function centreLateral(roads, d) {
  const x = routeX(d);
  const z = routeZ(d);
  let tx = routeX(d + 2) - routeX(d - 2);
  let tz = routeZ(d + 2) - routeZ(d - 2);
  const length = Math.hypot(tx, tz);
  tx /= length;
  tz /= length;
  let best = null;
  for (const road of roads) {
    const polyline = road.polyline;
    for (let index = 0; index < polyline.length - 1; index += 1) {
      const [ax, az] = polyline[index];
      const [bx, bz] = polyline[index + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segmentLength = Math.hypot(dx, dz);
      if (!segmentLength) continue;
      // 軌道に沿う向きの部材だけ（交差する横道を拾わない）。
      if (Math.abs((dx * tx + dz * tz) / segmentLength) < 0.85) continue;
      // 軌道の法線（左向き）と部材の交点を求める。法線は (tz, -tx)。
      const nx = tz;
      const nz = -tx;
      const denominator = dx * nz - dz * nx;
      if (Math.abs(denominator) < 1e-9) continue;
      const t = ((x - ax) * nz - (z - az) * nx) / denominator;
      if (t < -0.05 || t > 1.05) continue;
      const px = ax + dx * t;
      const pz = az + dz * t;
      const lateral = (px - x) * nx + (pz - z) * nz;
      if (Math.abs(lateral) > SEARCH_M) continue;
      if (!best || Math.abs(lateral) < Math.abs(best)) best = lateral;
    }
  }
  return best;
}

export async function buildAxisKerbs() {
  const runs = await approvedCarriagewayRuns();
  const dogenzaka = await streetsNamed("道玄坂");
  const fromM = runs[0].fromM;
  const toM = Math.min(SPINE_LENGTH, runs.at(-1).toM);
  const stations = [];
  for (let d = fromM; d <= toM + 1e-9; d += STEP_M) {
    const run = runs.find((candidate) => d >= candidate.fromM && d < candidate.toM) ?? runs.at(-1);
    const kerbs = run.kerbs ? measuredKerbsAt(d) : null;
    const half = kerbs ? (kerbs.leftM + kerbs.rightM) / 2 : run.widthM / 2;
    const centre = run.centredOn === "street" ? centreLateral(dogenzaka, d) : roadAreaCentreLateralAt(d);
    stations.push({ d, half, centre });
  }
  // 測れなかった駅は前後の測れた駅から直線で補う（端は近い方の値）。
  const known = stations.map((station, index) => (station.centre === null ? null : index)).filter((index) => index !== null);
  for (const [index, station] of stations.entries()) {
    if (station.centre !== null) continue;
    const before = known.filter((k) => k < index).at(-1);
    const after = known.find((k) => k > index);
    if (before === undefined && after === undefined) station.centre = 0;
    else if (before === undefined) station.centre = stations[after].centre;
    else if (after === undefined) station.centre = stations[before].centre;
    else {
      const t = (index - before) / (after - before);
      station.centre = stations[before].centre + (stations[after].centre - stations[before].centre) * t;
    }
    station.interpolated = true;
  }
  const round = (value) => Math.round(value * 100) / 100;
  return {
    schemaVersion: "0.1.0",
    id: "REF-GEO-AXIS-KERBS-1969-V1",
    displayName: "1969年 玉川線の街路の縁石（軌道からの左右の距離）",
    generatedBy: "scripts/build-axis-kerbs.mjs",
    licence: {
      licenceId: "ODbL-1.0",
      attribution: "© OpenStreetMap contributors",
      note: "道玄坂の区間の左右の振り分け（車道の中心の横位置）と、上通の停留場のわきの北西の縁石は、OSMの中心線から測った派生データで、このファイルにODbLが及ぶ。幅の数値（19.0 m・30 m・24 m と、上通から先の縁石の表のほかの値）はOSM由来ではない。",
    },
    sources: {
      widths: runs.map(({ fromM, toM, widthM, kerbs, street, widthBasis, sourceId, centredOn }) => ({ fromM, toM, widthM, kerbs, street, widthBasis, sourceId, centredOn })),
      dogenzakaCentreline: "public/tamaden-1969/historical/streets-*.json（name が『道玄坂』で始まる way）",
    },
    stepM: STEP_M,
    columns: ["distanceM", "leftKerbM", "rightKerbM"],
    note: "左＝距離程の増える向きの左（worldPoint の正の lateral）。右も正の数（軌道から右へ）。道玄坂で中心を測れなかった駅は前後から直線で補った（interpolated に距離程を列挙）。",
    interpolated: stations.filter((station) => station.interpolated).map((station) => station.d),
    stations: stations.map(({ d, half, centre }) => [d, round(half + centre), round(half - centre)]),
  };
}

const text = `${JSON.stringify(await buildAxisKerbs())}\n`;
if (process.argv.includes("--check")) {
  const stored = await readFile(outputUrl, "utf8").catch(() => "");
  if (stored !== text) {
    console.error("tamaden-axis-kerbs-1969-v1.json は入力から再生成した結果と違う");
    process.exit(1);
  }
  console.log("ok");
} else {
  await writeFile(outputUrl, text);
  const document = JSON.parse(text);
  console.log(`wrote ${document.stations.length} stations, ${document.interpolated.length} interpolated`);
}
