// 上通の先で、線路を拡幅のクランクに引き直す。
//
//   node content/tamaden-1969/scripts/shift-uemichi-crank.mjs [--write]
//
// それまでの線は、2026-08-13 に空中写真（1963年ごろ、拡幅の前）でなぞった旧道の線路だった。道玄坂上から来る道は
// 上通の横断歩道の先で広がり、線路はそこで北西へ約 12 m 折れて、広げた道の中を走る。同じ日に、出口からクランクまでの
// 直線とクランクを、1968年の空撮のレールに合わせて引き直した。車道は線路から作らず、両側の縁石の表（REF-RTE-UEMICHI-KERBS-1966）から作る。大坂上の手前で元の線に戻る。
// 値の根拠は 作業のノート（公開していない）と、書き出す記録の evidence。
//
// 引き方：CP-T005（道玄坂上の出口の円の始まり）から CP-R001（大坂上の円の終わり）までを、直線と円だけでつなぎ直す。
// 出口の円の始まりと半径は動かさない（作者 2026-10-29）。その終わりをどこまで延ばすかと、2つの曲がり・戻りの円の
// 半径・角は下の宣言値。2つ目の曲がりの角と、そのあとの直線、戻りの円の角は、CP-R001 の位置と向き、線の長さの変化
// （LENGTH_CHANGE_M）が合うように解く。CP-R001 から先の場所は動かない。
//
// 距離程で持っている手書きの値は、route に今入っている線から新しい線へ、場所を保って書き直す（下の rechain）。
// route がもう新しい線なら、値は書き直さない。別の枝を合わせるときは、手書きの値と route の線を同じ側にそろえてから走らせる。
//
// 縁石の表（REF-RTE-UEMICHI-KERBS-1966）の 533〜611 m と、停留場のわきの家の列は、線路からの距離で決めてある。線を
// 動かしたら、先に手で一緒に動かし、家は REF-WRD-BUILDING-OVERRIDES の movedRows に前の位置を書く（色と窓が変わらない）。
//
// 続けて作り直す順（どれも --write。build-axis-kerbs と build-period-traffic は付けなくてよい）：
//   reconstruct-route-carriageway → build-runtime-corridor → fit-buildings-to-roads --hold-field --route-range=500-1010
//   → reground-buildings <作り直す前の corridor> → drop-reviewed-buildings → build-runtime-corridor → build-axis-kerbs
//   → measure-roof-tones → build-runtime-historical-tiles → build-street-surface → build-axis-kerbs → build-period-traffic → build-sangenjaya-junction-tracks
//   → build-runtime-modern → build-runtime-2025-road-area・build-runtime-modern-buildings・build-runtime-modern-road-lod3・
//   sweep-modern-interference → build-runtime-modern-elevated → render-world-boards
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { sampleChain, projectOnChain } from "./lib/alignment-chain.mjs";
import { gradeLineElevation, VERTICAL_CURVE_RADIUS_M } from "./lib/vertical-profile.mjs";
import { enuFromGeo, geoFromEnu } from "../runtime/worldPlacement.ts";

const WRITE = process.argv.includes("--write");
const contentDirectory = new URL("../", import.meta.url);
const url = (path) => new URL(path, contentDirectory);
const read = (path) => JSON.parse(readFileSync(url(path), "utf8"));
const writeJson = (path, value) => writeFileSync(url(path), `${JSON.stringify(value, null, 2)}\n`);

const ROUTE = "data/routes/tamagawa-shibuya-ohashi-georeferenced.json";
const EXTENSION = "data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json";
const RECORD = "reference/geospatial-derived/tamaden-uemichi-crank-alignment.json";
const FROM_ID = "CP-T005";
const TO_ID = "CP-R001";

/** 道玄坂上の出口の円（左）。始まりと半径は作者の決めた値で、動かすのは終わりだけ。 */
const EXIT = { radiusM: 96.5, sweepDeg: -41.88 };
/** 出口の円の終わりから、クランクの1つ目の曲がりの始まりまでの直線。 */
const LEAD_M = 153.15;
/** 1つ目の曲がり（右、北西へ）。 */
const FIRST = { radiusM: 80, sweepDeg: 21.34 };
/** 2つの曲がりのあいだの直線。 */
const BETWEEN_M = 10.0;
/** 2つ目の曲がり（左）。 */
const SECOND = { radiusM: 90 };
/** 大坂上へ戻る2つの円の半径（どちらも右）。 */
const RETURN_RADII_M = [355, 298];
/** クランクを入れる前の線（beforeSegments）から見た、CP-R001 までの線の長さの変化。 */
const LENGTH_CHANGE_M = -2.1;

const rad = Math.PI / 180;
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

const route = read(ROUTE);
const extension = read(EXTENSION);
const record = read(RECORD);

// ---- route に今入っている線（FROM_ID〜TO_ID） ----
const pointOf = (id) => {
  const cp = route.geometry.controlPoints.find((point) => point.id === id);
  const { x, z } = enuFromGeo(cp.latitudeDeg, cp.longitudeDeg);
  return [x, z];
};
/** 弦と半径から円の区間を作る（tamadenRoute.ts と同じ作り）。 */
function arcBetween(start, end, radiusM, turnDeg) {
  const chord = Math.hypot(end[0] - start[0], end[1] - start[1]);
  const side = turnDeg >= 0 ? 1 : -1;
  const toCentre = Math.sqrt(radiusM ** 2 - (chord / 2) ** 2);
  const center = [
    (start[0] + end[0]) / 2 - side * (end[1] - start[1]) / chord * toCentre,
    (start[1] + end[1]) / 2 + side * (end[0] - start[0]) / chord * toCentre,
  ];
  return { type: "arc", start, end, center, radiusM, lengthM: 2 * radiusM * Math.asin(chord / (2 * radiusM)) };
}
function chainFromRoute() {
  const ids = route.geometry.controlPoints.map(({ id }) => id);
  const segments = [];
  let fromM = 0;
  for (let i = 0; i < ids.indexOf(TO_ID); i += 1) {
    const [start, end] = [pointOf(ids[i]), pointOf(ids[i + 1])];
    const data = route.geometry.horizontalSegments.find((segment) => segment.startControlPointId === ids[i]);
    const segment = data.interpolation === "arc"
      ? arcBetween(start, end, data.radiusM, data.endTangentDeg - data.startTangentDeg)
      : { type: "line", start, end, lengthM: Math.hypot(end[0] - start[0], end[1] - start[1]) };
    if (i >= ids.indexOf(FROM_ID)) segments.push({ ...segment, fromM });
    fromM += segment.lengthM;
  }
  return segments;
}
/** route に今入っている線。距離程の読み替えの元。 */
const current = chainFromRoute();
/** クランクを入れる前の線。縁石の表と、2025年版の棟の切り出しの物差し。 */
const before = record.beforeSegments;
const fromM = current[0].fromM;
const currentToM = current.at(-1).fromM + current.at(-1).lengthM;
const newToM = before.at(-1).fromM + before.at(-1).lengthM + LENGTH_CHANGE_M;
const newLengthM = newToM - fromM;
const start = pointOf(FROM_ID);
const target = pointOf(TO_ID);
const { horizontalSegments, controlPoints } = route.geometry;
const startHeading = horizontalSegments.find((segment) => segment.startControlPointId === FROM_ID).startTangentDeg;
const endHeading = horizontalSegments.find((segment) => segment.endControlPointId === TO_ID).endTangentDeg;

// ---- 新しい線 ----
function build([secondSweepDeg, afterM, returnSweepDeg]) {
  const pieces = [
    EXIT,
    { lengthM: LEAD_M },
    FIRST,
    { lengthM: BETWEEN_M },
    { radiusM: SECOND.radiusM, sweepDeg: -secondSweepDeg },
    { lengthM: afterM },
    { radiusM: RETURN_RADII_M[0], sweepDeg: returnSweepDeg },
    { radiusM: RETURN_RADII_M[1], sweepDeg: endHeading - startHeading - EXIT.sweepDeg - FIRST.sweepDeg + secondSweepDeg - returnSweepDeg },
  ];
  let [x, z] = start;
  let heading = startHeading;
  let at = fromM;
  return pieces.map((piece) => {
    const from = [x, z];
    const h0 = heading * rad;
    if (!piece.radiusM) {
      x += Math.cos(h0) * piece.lengthM;
      z += Math.sin(h0) * piece.lengthM;
      const segment = { type: "line", start: from, end: [x, z], lengthM: piece.lengthM, headingDeg: heading, fromM: at };
      at += piece.lengthM;
      return segment;
    }
    const side = Math.sign(piece.sweepDeg);
    const center = [x - side * piece.radiusM * Math.sin(h0), z + side * piece.radiusM * Math.cos(h0)];
    const h1 = (heading + piece.sweepDeg) * rad;
    x = center[0] + side * piece.radiusM * Math.sin(h1);
    z = center[1] - side * piece.radiusM * Math.cos(h1);
    const lengthM = piece.radiusM * Math.abs(piece.sweepDeg) * rad;
    const segment = {
      type: "arc", start: from, end: [x, z], center, radiusM: piece.radiusM, sweepDeg: piece.sweepDeg, lengthM,
      startTangentDeg: heading, endTangentDeg: heading + piece.sweepDeg, fromM: at,
    };
    heading += piece.sweepDeg;
    at += lengthM;
    return segment;
  });
}
const miss = (values) => {
  const last = build(values).at(-1);
  return [last.end[0] - target[0], last.end[1] - target[1], last.fromM + last.lengthM - fromM - newLengthM];
};
/** 3元の連立一次方程式。 */
function solve3(m, b) {
  const a = m.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < 3; i += 1) {
    const pivot = a.slice(i).reduce((best, row, k) => (Math.abs(row[i]) > Math.abs(a[best][i]) ? k + i : best), i);
    [a[i], a[pivot]] = [a[pivot], a[i]];
    for (let k = 0; k < 3; k += 1) if (k !== i) { const f = a[k][i] / a[i][i]; a[k] = a[k].map((v, j) => v - f * a[i][j]); }
  }
  return a.map((row, i) => row[3] / row[i]);
}
let unknowns = [16, 80, 15];
for (let k = 0; k < 40; k += 1) {
  const error = miss(unknowns);
  if (Math.hypot(...error) < 1e-9) break;
  const columns = unknowns.map((_, j) => miss(unknowns.map((v, i) => (i === j ? v + 1e-5 : v))).map((v, i) => (v - error[i]) / 1e-5));
  const step = solve3([0, 1, 2].map((i) => columns.map((column) => column[i])), error);
  unknowns = unknowns.map((v, i) => v - step[i]);
}
if (Math.hypot(...miss(unknowns)) > 1e-6 || unknowns.some((v) => v <= 0)) throw new Error(`線が閉じない：${unknowns}`);
const segments = build(unknowns);
const crankFromM = segments[2].fromM;

// ---- 場所を保った距離程の読み替え（今の線 → 新しい線） ----
const currentSamples = sampleChain(current);
const newSamples = sampleChain(segments);
const same = current.length === segments.length
  && current.every((segment, i) => Math.hypot(segment.end[0] - segments[i].end[0], segment.end[1] - segments[i].end[1]) < 0.005);
/** 今の距離程 → 同じ場所の新しい距離程。線が横へ動いた区間は、今の線の点から最も近い所。 */
const moved = (d) => {
  if (same || d <= fromM) return d;
  if (d >= currentToM) return d + newToM - currentToM;
  const at = currentSamples.reduce((best, sample) => (Math.abs(sample.m - d) < Math.abs(best.m - d) ? sample : best));
  return projectOnChain(newSamples, at.x, at.z).m;
};

/** 線 samples の距離程 d から見た、新しい線の横のずれ（正＝北西、進む向きの右）。 */
const offsetAt = (samples, d) => {
  const i = Math.max(1, samples.findIndex((sample) => sample.m >= d));
  const [a, b] = [samples[i - 1], samples[i]];
  const h = Math.atan2(b.z - a.z, b.x - a.x);
  const near = newSamples.reduce((best, s) => {
    const along = Math.abs((s.x - b.x) * Math.cos(h) + (s.z - b.z) * Math.sin(h));
    return along < best.along ? { along, s } : best;
  }, { along: Infinity }).s;
  return -(near.x - b.x) * Math.sin(h) + (near.z - b.z) * Math.cos(h);
};
const offsetsFrom = (samples, first) => {
  const out = [];
  for (let d = first; d <= 990; d += 20) out.push([d, round(offsetAt(samples, d), 1)]);
  return out;
};
const line = (offsets) => offsets.map(([d, v]) => `${d}:${v}`).join(" ");
for (const s of segments) console.log(`  ${s.type} ${s.radiusM ? `R${s.radiusM} ${s.sweepDeg.toFixed(2)}°` : `${s.headingDeg.toFixed(3)}°`}  ${s.fromM.toFixed(1)} m から ${s.lengthM.toFixed(1)} m`);
const beforeSamples = sampleChain(before);
const offsets = offsetsFrom(beforeSamples, 470);
console.log(`クランクの前の線からの横（北西が正）：${line(offsets)}`);
console.log(`今の線からの横（北西が正）：${line(offsetsFrom(currentSamples, 410))}`);
console.log(same ? "route はもう新しい線" : `距離程の読み替え：${[470, 533, 576, 606, 640, 700, 800, 900, 1000, 1595.4].map((d) => `${d}→${moved(d).toFixed(2)}`).join(" ")}`);

if (!WRITE) { console.log("(dry run — --write で書き出す)"); process.exit(0); }

// ---- 線 ----
const roundSegment = (segment) => Object.fromEntries(Object.entries(segment).map(([key, value]) => [key, Array.isArray(value) ? value.map((v) => round(v, 4)) : typeof value === "number" ? round(value, 4) : value]));
writeJson(RECORD, {
  id: "REF-RTE-UEMICHI-CRANK-ALIGNMENT",
  script: "content/tamaden-1969/scripts/shift-uemichi-crank.mjs",
  decision: "2026-12-24 作者：上通の先に拡幅のクランクを入れる。同じ日：道玄坂の直線からクランクまでの線路を、1968年の空撮に合わせて南東へ引き直した（前と後の線を写真に重ねた絵を見て承認）。道玄坂上の出口の円は、始まりと半径 96.5 m を変えない（2026-10-29 作者）。1969年の道は線路を中心に描かず、両側の縁石の表から作る。2025年の道と高架は動かさない。",
  confidence: "出口の円（400.8〜471.3 m）は、始まりと半径を決めた値のまま使い、曲がる角 41.88° だけを当てはめた（inferred、±0.15°）。円の横の位置には 1〜2 m 北西に寄っている疑いがあり、この誤差には入れていない（evidence の「合わない手がかり」）。471〜606 m（道玄坂の直線）は inferred、横に ±0.5 m。606〜665 m は inferred、±0.7 m。665〜780 m は inferred、±0.7〜1 m。780〜870 m は inferred と assumed の間、±1 m。どれも PLATEAU の座標の上での位置の誤差で、evidence にある「形の合い方」の残りとは別の物。870 m から先は、先に入れたクランクの線のまま（assumed）。半径は1つ目 70〜80 m、2つ目 80〜90 m が合い、1つ目 90 m 以上・2つ目 100 m 以上は合わない。2つの曲がりのあいだの直線は 0〜約10 m（assumed）。戻りの2つの円の半径は、合う幅の中で前の値を残した（assumed）。",
  evidence: [
    "国土地理院の空中写真 MKT636-C10-13・14（1963年）：軌道敷の明るい帯の中心、455〜612 m。新しい線との差は 0.3〜0.4 m（rms。当てはめに使った点なので、当てはめの残り）。前の線（同じ日に先に入れたクランクの線。evidence と limits では同じ）は 612 m で約3.7 m 北西に外れていた。撮影位置を別に解き直し、どちらの線にも寄せずに帯を探しても、540〜612 m の差は約0.5 m に収まる。約620 m から先は拡幅の前の旧道なので使わない。",
    "ANNnewsCH「東京ヘリ撮50年　玉電が渋谷の路面を駆けたころ」（2021年11月19日）の、1968年1月の空撮：横断歩道の手前から 740 m までの4本のレール。カメラを復元し、線路を使わずに地面に置いて比べた。今も残る建物約110棟と国土地理院の空中写真で置き、線路から30 m 以内を外して廃線後の写真（1971年と1975年）だけに絞ると、レールは 604〜654 m で新しい線から 0.7 m 以内、前の線から 3.2〜5.3 m 南東を通る。手で拾った目印で置くと、置き方で幅が出る。建物の目印4棟では、レールは新しい線から 600〜680 m で 0.1〜1.1 m、700〜735 m で 0.8〜1.3 m 北西、前の線から 600〜680 m で 2.4〜5.1 m 南東を通る。歩道橋と路面の高さでは、新しい線から 600 m で 2.5 m 南東、740 m で 3.3 m 北西、前の線から 600〜660 m で 5.9〜6.4 m 南東を通る。約690 m から先は、置き方の誤差が2本の差と同じくらいあり、空撮では2本を見分けられない。レールからの残り（rms）は、歩道橋と路面の高さで全部のコマを置くと新しい線 2.0 m・前の線 4.2 m、新しい線と一緒に解いた置き方では 1.3 m・3.1 m。置き方を線に合わせて動かすと、どちらの線もほぼ合ってしまう（コマごとの補正7つで 0.085 m・0.163 m。全体で1つの置き方でも 0.3 m ほどで、前の線には約12 m の移動と約4° の回転が要る）。だから、合わせたあとの残りの小ささは、位置の確かさにも、2本の見分けにも使えない。",
    "国土地理院の空中写真 MKT666X-C7B-4（1966年6月29日）：道玄坂の直線からクランク、その先の国道246号まで、線路の舗装と見られる帯が続いて写り、クランクの形がいちばんはっきり分かる。当てはめには使っていない確かめ。写真の横ずれを自由にして形だけを比べると、帯の中心との残りは新しい線で 0.53 m、前の線で 2.10 m（rms）。撮影位置の解き方を変えても、新しい線 0.5〜0.6 m、前の線 約2 m。横ずれを自由にする前は、帯が新しい線から全体に 0.7〜1 m 北西に出る。2本の線が重なる 785 m から先でも同じ向きに 0.5〜1.9 m 片寄るので、写真の置き方と影のせいと見る。この写真で言えるのは形で、横の位置は 780 m から先の線を基準にした値。",
    "国土地理院の空中写真 MKT666X-C7A-13・14、C8-12・13（1966年11月）：616〜652 m と 725〜870 m の、線路の舗装と見られる帯。影が長く帯が乱れるので、補助。",
    "『鉄道今昔 よみがえる玉電』29頁上（荻原二郎、1969年2月）：撮影位置を敷地の角と建物の階の線だけから解くと、レールは前の線から 640 m で約5.4 m、647 m で約6 m 南東を通る。このレールは、弱い重みで当てはめにも入れた（外しても線は 0.05 m も動かない）。6階の棟1つだけで解き直すと 636〜648 m で 3.7〜5.4 m（新しい線なら 5.2〜6.0 m）で、目の高さと屋上の高さに敏感なので、±1.5 m と見る。同じカメラで測った手前の線路のトロリ線の高さ（当てはめには使っていない）は、前の線では 6.7〜8.4 m と高すぎ、新しい線では 4.6〜5.3 m でそろう。ただし、前の線に合うようにカメラも動かすと 5.4〜6.0 m まで下がるという解き直しもあり、架線だけでは決め手にならない。前の線を退ける補強で、新しい線を細かく決める力は無い。",
    "『鉄道今昔 よみがえる玉電』24〜25頁の通し（田尻弘行、1969年2月）、Sassy 0185・0195（1969年5月10日）、8ミリ（YouTube V7GWmHzqnMo の1分19〜25秒）：撮影位置を解き直すと、前の線でも同じくらい合い、見分けがつかない。Sassy 0195 と8ミリは、2つの曲がりのあいだの直線を 10 m に選ぶのに使った。",
    "合わない手がかり：出口の円（400〜471 m。前の線と新しい線で同じ）。国土地理院 MKT636-C10-13（1963年）と MKT666X-C7B-4（1966年。780 m から先で測った写真の片寄りを引いた値）で、430〜450 m の軌道敷の帯が円より1〜2 m 南東に写り、470 m ではほぼ0に戻る。MKT636-C10-14（1963年）で約430〜460 m をすれ違う2両も、440 m で約1.7 m 南東に写り、457 m では約0.8 m に減る（±0.8 m。同じ写真の帯は、その電車が重なって中心を読めない）。手前の専用軌道（220〜370 m）の帯も、1963年の写真では約2 m 南東寄りに写るが、値がばらばらで決められない。交差点の中で舗装が広がるので、帯の中心が線路の中心とは限らない。円は変えていない。",
  ],
  limits: [
    "471〜500 m と 730〜780 m は、前の線と新しい線の差が測りの誤差と同じくらいで、2本を見分けられない（471 m より手前と 780 m より先では、2本は同じ線）。480〜500 m では、1963年の写真の帯が新しい線より 0.3〜0.7 m 北西に出る読みがある。",
    "形は決まるが、線全体が横に 0.5〜1 m そろってずれている可能性は残る。測った多くはレールでなく、舗装の帯の中心。",
    "665〜780 m で、前の線より新しい線が合うという裏づけは、ほぼ1966年6月の写真1枚（国土地理院 MKT666X-C7B-4。当てはめには使っていない）だけ。線そのものは、1966年11月の写真の帯（725 m から先）と空撮から引いた。空撮は、約690 m から先では置き方が甘く、裏づけに数えない。",
    "『よみがえる玉電』29頁上の撮影位置と、空撮を建物の目印4棟で置いた方（新しい線に近く出る方）は、同じ6階の棟（PLATEAU の建物）に頼る。別々の証拠には数えない。",
    "線路を描いた地図では決められない。1965〜68年の地形図は、2本の線が重なる 780〜810 m でも 4〜5 m ずれて読める。拡幅の後の線路を描いた大縮尺の図は、見つかっていない。",
  ],
  lengthChangeM: LENGTH_CHANGE_M,
  routeRangeM: { from: round(crankFromM, 2), to: round(newToM, 2) },
  lateralFromBefore: { note: "クランクを入れる前の線（beforeSegments、旧道の線路）の距離程と、そこからの横（正＝北西）。evidence の「前の線」とは別の線。", points: offsets },
  segments: segments.map(roundSegment),
  beforeNote: "クランクを入れる前の線（1963年ごろの空中写真でなぞった旧道の線路）と、そのときの距離程。2025年版の建物は、この線からの距離で切り出す（scripts/lib/road-area-centre.mjs）。",
  beforeSegments: before.map(roundSegment),
});

const ids = [FROM_ID, "CP-T006", ...segments.slice(1, -1).map((_, i) => `CP-K${String(i + 1).padStart(2, "0")}`), TO_ID];
const pvi = route.geometry.verticalProfile.pviM.map(([d, y]) => [Math.abs(moved(d) - d) < 0.15 ? d : round(moved(d), 1), y]);
const authored = route.geometry.authoredVerticalSpans[0];
const authoredEnd = authored.pviM.at(-1)[0];
const elevationAt = (d) => (d <= authoredEnd
  ? gradeLineElevation(authored.pviM, d, { curveLengthM: authored.verticalCurveM })
  : gradeLineElevation(pvi.filter(([pd]) => pd >= authoredEnd), d, { radiusM: VERTICAL_CURVE_RADIUS_M }));
const cpFrom = controlPoints.findIndex(({ id }) => id === FROM_ID);
const cpTo = controlPoints.findIndex(({ id }) => id === TO_ID);
controlPoints.splice(cpFrom + 1, cpTo - cpFrom - 1, ...segments.slice(0, -1).map((segment, i) => {
  const geo = geoFromEnu(segment.end[0], segment.end[1]);
  return {
    id: ids[i + 1],
    // 直線が短いので、1e-7°（約1 cm）の丸めでも向きが折れる。
    longitudeDeg: round(geo.longitudeDeg, 9), latitudeDeg: round(geo.latitudeDeg, 9),
    elevationM: round(elevationAt(segment.fromM + segment.lengthM), 2),
    reconstructionLevel: "REC-2", horizontalUncertaintyM: 6, verticalUncertaintyM: 2,
    sourceIds: ["REF-RTE-UEMICHI-CRANK-ALIGNMENT", "REF-GEO-PLATEAU-13110-2025"],
  };
}));
const segFrom = horizontalSegments.findIndex((segment) => segment.startControlPointId === FROM_ID);
const segTo = horizontalSegments.findIndex((segment) => segment.endControlPointId === TO_ID);
horizontalSegments.splice(segFrom, segTo - segFrom + 1, ...segments.map((segment, i) => ({
  id: `ALG-${ids[i]}-${ids[i + 1]}-${segment.type === "arc" ? "ARC" : "LINEAR"}`,
  startControlPointId: ids[i], endControlPointId: ids[i + 1],
  interpolation: segment.type === "arc" ? "arc" : "linear",
  ...(segment.type === "arc" ? { radiusM: segment.radiusM, startTangentDeg: round(segment.startTangentDeg, 4), endTangentDeg: round(segment.endTangentDeg, 4) } : {}),
})));

if (same) { writeJson(ROUTE, route); console.log("線を書き出した（距離程は前に読み替えてある）"); process.exit(0); }

// ---- rechain：距離程で持っている手書きの値 ----
/** 場所の差が 0.15 m に満たない値は、元の数のまま（測った精度より細かいので）。 */
const move = (d, digits) => (Math.abs(moved(d) - d) < 0.15 ? d : round(moved(d), digits));
const move1 = (d) => move(d, 1);
const move2 = (d) => move(d, 2);
const profile = route.geometry.verticalProfile;
route.lengthM = move1(route.lengthM);
profile.pviM = pvi;
profile.distancesM = profile.distancesM.filter((d) => d < route.lengthM - 1e-6);
if (profile.distancesM.at(-1) < route.lengthM) profile.distancesM.push(route.lengthM);
profile.elevationsM = profile.distancesM.map((d) => round(elevationAt(d), 2));
profile.rechainNote = "2026-12-24 に上通のまわりの線を引き直したとき、縦断は DEM に当てはめ直さず、場所を保って距離程だけを読み替えた（shift-uemichi-crank.mjs）。";
for (const stop of route.stops) stop.distanceM = move1(stop.distanceM);
for (const segment of route.alignmentSegments) { segment.startM = move1(segment.startM); segment.endM = move1(segment.endM); }
for (const span of route.geometry.verticalExclusions) { span.fromM = move1(span.fromM); span.toM = move1(span.toM); }
route.notes.push(`2026-12-24: 道玄坂上の出口の円の終わりから大坂上までを、1963年・1966年の空中写真と1968年の空撮に合わせて引き直した（shift-uemichi-crank.mjs、REF-RTE-UEMICHI-CRANK-ALIGNMENT）。線が ${round(newToM - currentToM, 2)} m 長くなったので、約${Math.round(newToM)} m から先の距離程はどれも同じだけ増えた。これより前の記録にある距離程は、書いた当時の値。`);
writeJson(ROUTE, route);
extension.continuesFrom.distanceM = move1(extension.continuesFrom.distanceM);
writeJson(EXTENSION, extension);

const edit = (path, change) => { const value = read(path); change(value); writeJson(path, value); };
edit("reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json", ({ trackShift }) => {
  trackShift.fromRouteM = move1(trackShift.fromRouteM);
  trackShift.routeMFromChainM = round(trackShift.routeMFromChainM + newToM - currentToM, 2);
});
edit("reference/annotations/REF-RTE-SANGENJAYA-JUNCTION-REC3.json", (doc) => {
  doc.distanceBasis = doc.distanceBasis.replace(/\+[\d.]+/, `+${extension.continuesFrom.distanceM}`);
});
edit("reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json", ({ generatedCarriageway: { runs } }) => {
  for (const run of runs) { run.fromM = run.fromM < 645 ? run.fromM : move1(run.fromM); run.toM = move1(run.toM); }
});
edit("data/world/uemichi-world-pilot-rec3.json", (doc) => {
  doc.routeRangeM.end = move2(doc.routeRangeM.end);
  for (const vehicle of doc.traffic.vehicles) vehicle.distanceM = move2(vehicle.distanceM);
  // 246号の口の架線の金具は、写真でレールから測ったので、横は線路からのまま。
  const { carrierWire, spans } = doc.route246MouthContactLine;
  for (const point of [...carrierWire.points, ...spans]) point.distanceM = move1(point.distanceM);
  // 口の信号は、角の歩道の上の柱。歩道は動かないので、横も同じ場所になるように直す。
  for (const signal of doc.roadSignals) {
    const lateralChangeM = offsetAt(currentSamples, signal.distanceM);
    signal.distanceM = move1(signal.distanceM);
    signal.poleLateralM = round(signal.poleLateralM + lateralChangeM, 1);
    signal.headLateralM = round(signal.headLateralM + lateralChangeM, 1);
  }
});

/** 1行1項の書式を保つ物は、数だけを書き換える。legacyAnchor は昔の距離程の記録なので触らない。 */
const editText = (path, pattern, digits = 1) => {
  const text = readFileSync(url(path), "utf8");
  let count = 0;
  const next = text.replace(pattern, (whole) => whole.startsWith('"legacyAnchor"') ? whole : whole.replace(/(?<![\w."-])\d{3,4}(?:\.\d+)?(?![\w"])/g, (number) => {
    const to = move(Number(number), digits);
    if (to !== Number(number)) count += 1;
    return String(to);
  }));
  if (count === 0) throw new Error(`${path}：書き換える値が無い`);
  writeFileSync(url(path), next);
  console.log(`${path}：${count} 個`);
};
editText("data/world/uemichi-ohashi-world-rec3.json", /"legacyAnchor":\s*\{[^}]*\}|"(?:start|end|startM|endM|anchorM|distanceM)":\s*[\d.]+/g, 2);
editText("reference/annotations/REF-RTE-ROAD-MARKINGS-1969.json", /"fromM": [\d.]+, "toM": [\d.]+/g);
editText("data/vehicles/period-road-vehicles.json", /"offCentreSection": \{\s*"fromM": [\d.]+,\s*"fullFromM": [\d.]+/g);
editText("runtime/streetGuardrails.ts", /fromM: [\d.]+, toM: [\d.]+/g);
editText("scripts/build-runtime-modern.mjs", /const PIER_\w+_ROWS = \[[^\]]+\]/g, 2);
console.log("書き出した。続けて、道・建物・縁石・道の車・2025年版を作り直す（順は、このファイルの頭）。");
