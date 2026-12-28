// 三軒茶屋の停留場のあたりで、軌道を道路の中央から北西へ寄せる。
//
//   node content/tamaden-1969/scripts/shift-sangenjaya-track.mjs [--write]
//
// trace-ohashi-sangenjaya.mjs は、軌道を PLATEAU の道路区域の中央に置く。三軒茶屋では、写真がそれと
// 合わない。東急フォトミュージアム 品番02088000793（1969年、島の南西から渋谷の方を見る）を、軌道の
// 中心の間隔 2.8 m を物差しに解くと、複線の中心から北西の歩道の柵まで 5.37 m（縁石まで約 5.0 m）、
// 車道の中央の実線は南東へ 11.3 m にある。車道 24 m の中央に置くと、縁石まで 12 m になる。
// 1963年ごろの空中写真で読む拡幅前の道の中心も、道路区域の中央から北西へ、3,140 m で約 2 m、3,200 m で
// 約 4 m、3,300 m から先で約 8 m 離れる。拡幅のとき、線路は旧道の位置に残ったと読める。
//
// 引き方：三宿の先の左曲線（R 583 m）をそのまま EXTRA_SWEEP_DEG だけ長く続けて、線路を北西へ開かせ、
// 交差点の中は JUNCTION_RADIUS_M で曲がり、停留場から先は道路区域の中央と平行に OFFSET_M 離れて走る。
// 直線と円曲線だけで、接線は連続。左曲線の始まり（CP-E005）より渋谷の側は
// 動かない。道路区域の中央は trackShift.roadAreaCentreSegments に残し、車道と縁石はそこから作る。
//
// 入力も出力も REF-RTE-OHASHI-SANGENJAYA-ALIGNMENT-PROPOSAL と延伸区間の route。trace を引き直したら、
// 続けてこれを走らせる。何度走らせても同じ結果になる（寄せる前の線を trackShift から読む）。
import { readFileSync, writeFileSync } from "node:fs";

import { inscribedCurve } from "./lib/fit-alignment.mjs";
import { projectOnChain, sampleChain } from "./lib/alignment-chain.mjs";
import { enuFromGeo, geoFromEnu } from "../runtime/worldPlacement.ts";

const WRITE = process.argv.includes("--write");
const contentDirectory = new URL("../", import.meta.url);
const PROPOSAL_URL = new URL("reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json", contentDirectory);
const ROUTE_URL = new URL("data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json", contentDirectory);
const JUNCTION_URL = new URL("reference/annotations/REF-RTE-SANGENJAYA-JUNCTION-REC3.json", contentDirectory);

/** 停留場から先で、道路区域の中央から北西へ離す量（m）：車道の半幅 12 m − 東急フォトミュージアム 品番02088000793 の縁石まで約 5.1 m。 */
const OFFSET_M = 6.9;
/** 三宿の先の左曲線を続ける角。1963年の旧道の中心（3,180〜3,300 m）との差が約 1 m に収まる値。 */
const EXTRA_SWEEP_DEG = 3.5;
/** 交差点の中の曲線の半径。R 120〜150 m は空中写真で見分けられない。島が直線に収まる中で緩い方。 */
const JUNCTION_RADIUS_M = 150;

const proposal = JSON.parse(readFileSync(PROPOSAL_URL, "utf8"));
const route = JSON.parse(readFileSync(ROUTE_URL, "utf8"));
const junction = JSON.parse(readFileSync(JUNCTION_URL, "utf8"));
const base = JSON.parse(readFileSync(new URL("data/routes/tamagawa-shibuya-ohashi-georeferenced.json", contentDirectory), "utf8"));

const before = proposal.trackShift
  ? [...proposal.segments.slice(0, -6), ...proposal.trackShift.roadAreaCentreSegments]
  : proposal.segments;
const [leadCurve, , , stopLine, tipCurve, tipLine] = before.slice(-6);
const rad = Math.PI / 180;
const round2 = (value) => Math.round(value * 100) / 100;
const round1 = (value) => Math.round(value * 10) / 10;
const direction = (headingDeg) => [Math.cos(headingDeg * rad), Math.sin(headingDeg * rad)];
/** 進む向きの右（渋谷から三軒茶屋へ走る向きで、北西の側）へ offsetM 寄せた点。 */
const toRight = ([x, z], headingDeg, offsetM) => {
  const [dx, dz] = direction(headingDeg);
  return [x - dz * offsetM, z + dx * offsetM];
};
const lengthBetween = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// 左曲線を長くする。
const leadSweepDeg = leadCurve.sweepDeg + EXTRA_SWEEP_DEG;
const a0 = Math.atan2(leadCurve.start[1] - leadCurve.center[1], leadCurve.start[0] - leadCurve.center[0]);
const a1 = a0 + leadSweepDeg * rad;
const leadEnd = [leadCurve.center[0] + leadCurve.radiusM * Math.cos(a1), leadCurve.center[1] + leadCurve.radiusM * Math.sin(a1)];
const leadHeading = leadCurve.startTangentDeg + leadSweepDeg;

// 停留場の前後の直線と、駒沢方面の先端は、平行に寄せる。曲線は同じ中心のまま半径だけが変わる。
const stopEnd = toRight(stopLine.end, stopLine.headingDeg, OFFSET_M);
const curve = inscribedCurve(
  { point: leadEnd, dir: direction(leadHeading) },
  { point: stopEnd, dir: direction(stopLine.headingDeg) },
  leadEnd, stopEnd, JUNCTION_RADIUS_M,
);
if (!curve.ok) throw new Error(`交差点の曲線が置けない：${curve.reason}`);
const tipRadius = lengthBetween(stopEnd, tipCurve.center);
const tipStart = toRight(tipLine.start, tipLine.headingDeg, OFFSET_M);
const tipEnd = toRight(tipLine.end, tipLine.headingDeg, OFFSET_M);

const basis = "photo-0793-and-1963-aerial";
const tail = [
  { ...leadCurve, end: leadEnd, sweepDeg: leadSweepDeg, lengthM: leadCurve.radiusM * leadSweepDeg * rad, endTangentDeg: leadHeading },
  { type: "line", basis, start: leadEnd, end: curve.ts, lengthM: lengthBetween(leadEnd, curve.ts), headingDeg: leadHeading },
  {
    type: "arc", basis, start: curve.ts, end: curve.st, center: curve.center, radiusM: curve.radiusM, turn: curve.turn, sweepDeg: curve.sweepDeg,
    lengthM: curve.lengthM, startTangentDeg: leadHeading, endTangentDeg: stopLine.headingDeg, note: "三軒茶屋の曲がり（玉川通りが南西へ向きを変える）",
  },
  { type: "line", basis, start: curve.st, end: stopEnd, lengthM: lengthBetween(curve.st, stopEnd), headingDeg: stopLine.headingDeg },
  { ...tipCurve, basis: "parallel-to-road-area", start: stopEnd, end: tipStart, radiusM: tipRadius, lengthM: tipRadius * tipCurve.sweepDeg * rad },
  { type: "line", basis: "parallel-to-road-area", start: tipStart, end: tipEnd, lengthM: lengthBetween(tipStart, tipEnd), headingDeg: tipLine.headingDeg },
];
let fromM = leadCurve.fromM;
for (const segment of tail) { segment.fromM = fromM; fromM += segment.lengthM; }
const totalM = fromM;

// ---- 場所を保って距離程を引き直す ----
const originM = proposal.ohashiSplit.fromStartM; // CP-010（大橋）
const beforeSamples = sampleChain(before);
const afterSamples = sampleChain([...before.slice(0, -6), ...tail]);
const localOf = ([lat, lon]) => {
  const { x, z } = enuFromGeo(lat, lon);
  return round1(projectOnChain(afterSamples, x, z).m - originM);
};
const beforeAt = (m) => beforeSamples.reduce((best, sample) => (Math.abs(sample.m - m) < Math.abs(best.m - m) ? sample : best));
const movedRouteM = (routeM) => {
  const { x, z } = beforeAt(routeM - route.continuesFrom.distanceM + originM);
  return round1(projectOnChain(afterSamples, x, z).m - originM + route.continuesFrom.distanceM);
};
// 場所は build-ohashi-sangenjaya-route.mjs の STOPS・turnout・crossover と同じ座標。
const stopM = localOf([35.643044, 139.6706226]);
const turnoutM = localOf([35.6436186, 139.671351]);
const crossoverM = localOf([35.6437496, 139.6716158]);
const lengthM = round1(totalM - originM);
const fromRouteM = round1(leadCurve.fromM + leadCurve.lengthM - originM + route.continuesFrom.distanceM);

let shiftMaxM = 0;
for (const sample of afterSamples) shiftMaxM = Math.max(shiftMaxM, projectOnChain(beforeSamples, sample.x, sample.z).offsetM);
for (const s of tail) console.log(`  ${s.type} ${s.type === "arc" ? `R${s.radiusM.toFixed(2)} ${s.turn} ${s.sweepDeg.toFixed(3)}°` : `${s.headingDeg.toFixed(3)}°`}  route ${(s.fromM - originM + route.continuesFrom.distanceM).toFixed(1)} m から ${s.lengthM.toFixed(1)} m`);
console.log(`寄せ始め ${fromRouteM} m、最大 ${shiftMaxM.toFixed(2)} m。停留場 ${stopM}、分岐 ${turnoutM}、渡り線 ${crossoverM}、長さ ${lengthM}（CP-010 から）`);
console.log(`距離程の読み替え：${[3182, 3250, 3252, 3298, 3307.4, 3569.1].map((m) => `${m}→${movedRouteM(m)}`).join("、")}`);

if (!WRITE) { console.log("(dry run — --write で書き出す)"); process.exit(0); }

const rounded = (segment) => ({
  ...segment,
  start: segment.start.map(round2), end: segment.end.map(round2),
  ...(segment.center ? { center: segment.center.map(round2) } : {}),
  lengthM: round2(segment.lengthM), fromM: round2(segment.fromM),
});
proposal.trackShift = {
  script: "content/tamaden-1969/scripts/shift-sangenjaya-track.mjs",
  decision: "2026-12-23 作者：三軒茶屋の停留場のあたりで、線路を北西へ約7 m 寄せる。2026-10-15 Review 1 決定1a（道路区域の中央）は、ここより渋谷の側ではそのまま。",
  fromRouteM,
  offsetM: OFFSET_M,
  confidence: "停留場の前後は observed（東急フォトミュージアム 品番02088000793。軌道中心間隔 2.8 m を物差しに、柵まで 5.37 m、16〜84% で 5.22〜5.53 m）。交差点の中と、停留場から駒沢の側は inferred（1963年の空中写真で読んだ旧道の中心。±2 m）。曲線の半径は assumed。",
  evidence: [
    "東急フォトミュージアム 品番02088000793（三軒茶屋、1969年）：北西の歩道の柵、2本の軌道、島の外の縁（中心から 4.19 m）、破線（8.1 m）、車道の中央の実線（11.3 m）。渋谷ゆきの車が島の南東の側を走る。",
    "東急フォトミュージアム 品番02088000778・000795：軌道が北西の歩道に近い。",
    "国土地理院の空中写真（1961〜1969年のタイル。この付近は拡幅の前で、1963年ごろ）：旧道の中心が、道路区域の中央から北西へ 3,140 m で約 2 m、3,200 m で約 4 m、3,300 m から先で約 8 m（目で読んだ値、±1.5 m）。",
  ],
  roadAreaCentreNote: "寄せる前の線＝PLATEAU の道路区域の中央（trace の当てはめ）。車道・縁石・道の車はここを基準に作る（scripts/lib/road-area-centre.mjs）。fitToTracePoints はこの線の値。",
  // 区間の fromM（CP-006 から）に足すと、渋谷からの距離になる。
  routeMFromChainM: round2(route.continuesFrom.distanceM - originM),
  roadAreaCentreSegments: before.slice(-6),
};
proposal.segments = [...before.slice(0, -6), ...tail.map(rounded)];
proposal.lengthFromStartM = round2(totalM);
const patch = proposal.extensionPatch;
const ids = patch.controlPoints.slice(-7).map((cp) => cp.id);
tail.forEach((segment, index) => {
  const cp = patch.controlPoints.find(({ id }) => id === ids[index + 1]);
  const geo = geoFromEnu(segment.end[0], segment.end[1]);
  cp.longitudeDeg = Math.round(geo.longitudeDeg * 1e7) / 1e7;
  cp.latitudeDeg = Math.round(geo.latitudeDeg * 1e7) / 1e7;
  cp.localEnu = segment.end.map(round2);
  const endTangent = segment.type === "arc" ? segment.endTangentDeg : segment.headingDeg;
  cp.tangentDeg = Math.round(endTangent * 1e4) / 1e4;
  if (segment.type !== "arc") return;
  const own = patch.horizontalSegments.find((s) => s.endControlPointId === cp.id);
  own.radiusM = round2(segment.radiusM);
  own.startTangentDeg = Math.round(segment.startTangentDeg * 1e4) / 1e4;
  own.endTangentDeg = cp.tangentDeg;
});
patch.lengthM = round2(totalM - originM);
writeFileSync(PROPOSAL_URL, `${JSON.stringify(proposal, null, 2)}\n`);

route.geometry.horizontalSegments = patch.horizontalSegments;
for (const cp of route.geometry.controlPoints) {
  const from = patch.controlPoints.find(({ id }) => id === cp.id);
  if (ids.slice(1).includes(cp.id)) Object.assign(cp, { longitudeDeg: from.longitudeDeg, latitudeDeg: from.latitudeDeg });
}
route.stops.find(({ id }) => id === "sangenjaya").distanceM = stopM;
route.lengthM = lengthM;
route.alignmentSegments.at(-1).endM = lengthM;
// 縦断は当てはめ直さない：寄せた線の下の DEM との差は最大 0.30 m・rms 0.13 m で、当てはめの許容差
// 0.35 m に収まる（2026-12-23）。線が延びた分だけ、最後の勾配をそのまま延ばす。
{
  const profile = route.geometry.verticalProfile;
  const [[fromD, fromY], [toD, toY]] = base.geometry.verticalProfile.pviM.slice(-2);
  const kept = profile.distancesM.filter((d) => d <= 1870);
  const added = [];
  for (let d = 1880; d < lengthM; d += profile.intervalM) added.push(d);
  added.push(lengthM);
  profile.elevationsM = [...profile.elevationsM.slice(0, kept.length),
    ...added.map((d) => round2(fromY + ((toY - fromY) * (d + route.continuesFrom.distanceM - fromD)) / (toD - fromD)))];
  profile.distancesM = [...kept, ...added];
  const elevationAt = (d) => {
    const i = Math.max(1, profile.distancesM.findIndex((x) => x >= d));
    const [d0, d1] = [profile.distancesM[i - 1], profile.distancesM[i]];
    const [y0, y1] = [profile.elevationsM[i - 1], profile.elevationsM[i]];
    return y0 + ((y1 - y0) * (d - d0)) / (d1 - d0);
  };
  for (const segment of tail) {
    const cp = route.geometry.controlPoints.find(({ id }) => id === ids[tail.indexOf(segment) + 1]);
    cp.elevationM = round2(elevationAt(Math.min(lengthM, segment.fromM + segment.lengthM - originM)));
  }
}
writeFileSync(ROUTE_URL, `${JSON.stringify(route, null, 2)}\n`);

junction.turnout.distanceM = turnoutM;
junction.crossover.distanceM = crossoverM;
writeFileSync(JUNCTION_URL, `${JSON.stringify(junction, null, 2)}\n`);
console.log("wrote 線形案・延伸区間の route・三軒茶屋の分岐（続けて、縦断と街の生成物を作り直す）");
