// 1969年の道路の車（TRF-1、B08、走る）の車線と並びを作る。
//
// 入力：
//   - data/vehicles/period-road-vehicles.json  型・比率・密度・車線・走り方（placement）
//   - reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json（runtime/axisKerbs.ts）
//       軌道から左右の縁石までの距離。承認した車道の幅から作った表で、縁石・
//       電柱・街灯も同じ表を読む。
//   - runtime/periodTrafficMotion.ts  安全地帯の横で車線を寄せる量（runtimeと同じ式）
// 出力：data/world/period-traffic-1969.json（runtimeはこれだけを読む）
//
// 車線は、一番幅の広い車の外側が縁石まで kerbClearanceM 以上残る所だけをつないだ
// 区間の列。車は区間をつないだ輪の上に、密度の平均間隔（指数分布、最小 minGapM）で
// 並べる。位置は runtime/periodTrafficMotion.ts が運転の時計から決める。
//
// 乱数は種つきなので、同じ入力からは同じbyteが出る。
//
//   node content/tamaden-1969/scripts/build-period-traffic.mjs          生成
//   node content/tamaden-1969/scripts/build-period-traffic.mjs --check  再生成せず差を検査
import { readFile, writeFile } from "node:fs/promises";

import { SPINE_LENGTH } from "../runtime/tamadenRoute.ts";
import { AXIS_KERBS_FROM_M, AXIS_KERBS_SOURCE_ID, AXIS_KERBS_TO_M, kerbOnSide } from "../runtime/axisKerbs.ts";
import { ROAD_VEHICLE_ARCHETYPES, resolveVariant } from "../runtime/periodRoadVehicles.ts";
import { laneLateralAt } from "../runtime/periodTrafficMotion.ts";

const contentDirectory = new URL("../", import.meta.url);
const archetypeDocument = JSON.parse(await readFile(new URL("data/vehicles/period-road-vehicles.json", contentDirectory), "utf8"));
const safetyZones = JSON.parse(await readFile(new URL("reference/annotations/REF-RTE-SAFETY-ZONE-1969.json", contentDirectory), "utf8"));
const outputUrl = new URL("data/world/period-traffic-1969.json", contentDirectory);

const placement = archetypeDocument.placement;

/** 種つきの乱数（mulberry32）。 */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 車線の区間：1 mごとに、一番幅の広い車が縁石まで余裕を残して入る所。minRunM より短い区間は捨てる。 */
function laneRuns(lane, halfWidthM) {
  const runs = [];
  const fromM = AXIS_KERBS_FROM_M;
  const endM = Math.min(SPINE_LENGTH - 20, AXIS_KERBS_TO_M);
  let start = null;
  for (let d = fromM; d <= endM; d += 1) {
    const lateral = laneLateralAt(lane, d);
    const kerb = lateral === null ? null : kerbOnSide(d, Math.sign(lateral));
    const fits = kerb !== null && Math.abs(lateral) + halfWidthM + placement.lanes.kerbClearanceM <= kerb;
    if (fits && start === null) start = d;
    if ((!fits || d + 1 > endM) && start !== null) {
      const to = fits ? d : d - 1;
      if (to - start >= placement.motion.minRunM) runs.push([start, to]);
      start = null;
    }
  }
  return runs;
}

export function buildTraffic() {
  const vehicles = new Map();
  for (const base of ROAD_VEHICLE_ARCHETYPES) {
    vehicles.set(base.id, base);
    for (const variant of base.variants ?? []) vehicles.set(`${base.id}/${variant.id}`, resolveVariant(base, variant.id));
  }
  const mix = Object.entries(placement.mix.value);
  const mixTotal = mix.reduce((sum, [, share]) => sum + share, 0);
  for (const [key] of mix) if (!vehicles.has(key)) throw new Error(`mix の ${key} に型が無い`);
  const widestHalfM = Math.max(...mix.map(([key]) => vehicles.get(key).dimensions.widthM)) / 2;

  const rng = random(placement.seed);
  // 型は比率どおりに配る：これまでに置いた台数が比率から最も遅れている型を
  // 選ぶ（同点は乱数）。くじ引きにすると、100台前後では比率が大きくぶれる。
  const counts = new Map(mix.map(([key]) => [key, 0]));
  let pickedTotal = 0;
  const pick = () => {
    let best = null;
    for (const [key, share] of mix) {
      const deficit = (share / mixTotal) * (pickedTotal + 1) - counts.get(key) + rng() * 1e-3;
      if (!best || deficit > best.deficit) best = { key, deficit };
    }
    return best.key;
  };
  const meanSpacingM = 100 / placement.densityPerLanePer100m.value;
  const minGapM = placement.minGapM.value;
  // 密度は車線の長さあたりの台数なので、車の頭から次の車の頭までの平均を
  // meanSpacingM にする。隙間だけを meanSpacingM にすると、車の長さのぶん
  // 台数が密度の値より1割前後少なくなる。
  const meanLengthM = mix.reduce((sum, [key, share]) => sum + vehicles.get(key).dimensions.lengthM * share, 0) / mixTotal;
  const meanGapM = meanSpacingM - meanLengthM;

  const lanes = [];
  const placed = [];
  for (const side of [1, -1]) {
    for (let index = 0; index < placement.motion.lanesPerSide; index += 1) {
      const centreM = placement.lanes.trackZoneHalfWidthM + placement.lanes.firstLaneCenterFromTrackZoneM + index * placement.lanes.laneWidthM;
      const lane = { id: `${side > 0 ? "out" : "in"}-${index}`, side, index, centreM, speedKmh: placement.motion.speedKmh.value[index] };
      const runs = laneRuns(lane, widestHalfM);
      const loopM = runs.reduce((sum, [from, to]) => sum + to - from, 0);
      lanes.push({ ...lane, runs, loopM });
      // 輪の上に並べる。最後の車の後ろから最初の車の前まで（輪を1周して）も minGapM 以上空ける。
      let cursorM = rng() * meanSpacingM;
      const firstM = cursorM;
      for (;;) {
        const key = pick();
        const lengthM = vehicles.get(key).dimensions.lengthM;
        if (cursorM + lengthM + minGapM > loopM + firstM) break;
        placed.push({ id: "", type: key, laneId: lane.id, offsetM: Math.round((cursorM + lengthM / 2) * 100) / 100, lengthM, paint: Math.floor(rng() * 1000) });
        counts.set(key, counts.get(key) + 1);
        pickedTotal += 1;
        // 位置を1 cmに丸めるので、隙間が minGapM を割らないよう2 cm足しておく。
        cursorM += lengthM + 0.02 + Math.max(minGapM, -Math.log(1 - rng()) * meanGapM);
      }
    }
  }
  placed.forEach((entry, index) => { entry.id = `trf-${index.toString().padStart(3, "0")}`; });

  return {
    schemaVersion: "0.2.0",
    id: "REF-TRF-1969-LANE-TRAFFIC",
    displayName: "1969年 玉川通りの道路の車（走る、TRF-1）",
    generatedBy: "scripts/build-period-traffic.mjs",
    licence: {
      licenceId: "ODbL-1.0",
      attribution: "© OpenStreetMap contributors",
      note: "車線の区間を縁石の表（tamaden-axis-kerbs-1969-v1、ODbL）から決めている。型・比率・密度・速さはOSM由来ではない。",
    },
    routeId: "tamagawa-shibuya-ohashi-georeferenced",
    routeDependency: {
      contract: "absolute-placement-v1",
      note: "車線の区間は距離程で持ち、横の位置は軌道中心からの距離（runtime/periodTrafficMotion.ts が安全地帯の横で寄せる）。車は併用軌道の車道の上に居て、車道そのものが航空写真traceのroute軸から作られているので、線に沿うことが定義である量（B12で distanceM のまま残すと決めた『併用軌道上の道路交通』）に当たる。距離程は渋谷—大橋のrouteに大橋—三軒茶屋の延長をつないだ通しの値。routeを引き直したら scripts/build-period-traffic.mjs を回し直す。",
    },
    sources: {
      archetypes: archetypeDocument.id,
      kerbs: AXIS_KERBS_SOURCE_ID,
      safetyZones: safetyZones.id,
    },
    note: "lanes の side は向き（+1＝三軒茶屋ゆきで距離程の増える向きの左、-1＝渋谷ゆき）、index は0が内側（軌道寄り）。runs は距離程の区間、loopM はその長さの合計。vehicles の offsetM は輪の上の車の中心の位置（時刻0）、lengthM は車の全長。",
    lanes,
    vehicles: placed,
  };
}

const text = `${JSON.stringify(buildTraffic(), null, 1)}\n`;
if (process.argv.includes("--check")) {
  const stored = await readFile(outputUrl, "utf8").catch(() => "");
  if (stored !== text) {
    console.error("period-traffic-1969.json は入力から再生成した結果と違う");
    process.exit(1);
  }
  console.log("ok");
} else {
  await writeFile(outputUrl, text);
  const document = JSON.parse(text);
  const counts = {};
  for (const vehicle of document.vehicles) counts[vehicle.type] = (counts[vehicle.type] ?? 0) + 1;
  console.log(`wrote data/world/period-traffic-1969.json: ${document.vehicles.length} vehicles`, counts);
  for (const lane of document.lanes) console.log(lane.id, lane.speedKmh, "km/h", Math.round(lane.loopM), "m", lane.runs.map(([a, b]) => `${a}-${b}`).join(" "));
}
