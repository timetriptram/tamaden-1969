// 1969年版の国鉄（山手線・山手貨物線）を、OSM（2025年）の線形から context-rail の
// 資産として書き出す（2026-10-30）。
//
//   node content/tamaden-1969/scripts/build-context-rail-jnr.mjs          # 点検だけ
//   node content/tamaden-1969/scripts/build-context-rail-jnr.mjs --write  # data/world/ へ書く
//
// 前提（作者、2026-10-30）：鉄道は1969年から位置が変わっていない。OSMの4線は1961–69年の
// 航空写真（GEO-GSI-ORT-02）と2〜3 m以内で重なることを確かめた。
// 線形（2026-11-11）：OSMの点をそのまま通すと、点の揺れ（±1 m）で線がくねり、半径40〜70 m の
// 曲がりと左右の振れが出ていた（作者指摘）。そこで、山手線と貨物線をそれぞれ1本の基準の線
// （直線・クロソイド・円曲線の並び）でOSMに当て、ほかの線はその基準からの横の距離で置く
// （principles の「線路と道の形」）。
// 出力はOSMの派生データベースなので ODbL 1.0 に従い、`shibuya-terminal-rec2.json` とは
// 別のファイルにする（OSM から作った街路と同じ扱い）。
//
// 入力の reference/raw/osm/shibuya-ohashi-railway.json は git 管理外（再取得できる）。
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { enuFromGeo, makePlacement } from "../runtime/worldPlacement.ts";
import { elevationFor } from "../runtime/tamadenRoute.ts";
import { buildAlignment, lateralProfile, offsetLine, polylineCurvature } from "./lib/rail-elements.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const RAW = resolve(CONTENT_ROOT, "reference/raw/osm/shibuya-ohashi-railway.json");
const OUT = resolve(CONTENT_ROOT, "data/world/shibuya-jnr-1969-osm.json");
const TERMINAL = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/world/shibuya-terminal-rec2.json"), "utf8"));

const rawText = readFileSync(RAW, "utf8");
const osm = JSON.parse(rawText);
const nodes = new Map(osm.elements.filter((e) => e.type === "node").map((n) => [n.id, n]));
const ways = new Map(osm.elements.filter((e) => e.type === "way").map((w) => {
  const geometry = w.geometry ?? w.nodes.map((id) => nodes.get(id)).filter(Boolean);
  return [w.id, geometry.map((g) => { const p = enuFromGeo(g.lat, g.lon); return [p.x, p.z]; })];
}));

// 北から南へつないだ4線（way id、逆向きなら true）。並びは西から：山手線の西、東、貨物線の西、東。
const CHAINS = {
  "yamanote-west": [[146060273, true], [146060265, true], [211954421, true], [853258588, true], [853258594, true], [211954209, true]],
  "yamanote-east": [[146060426, false], [146060331, false], [146060379, false], [853258589, false], [853258593, false], [211954197, false]],
  "freight-west": [[155269600, true], [155269569, true], [211954289, true], [853258586, true], [853258592, true], [853258590, true], [751605908, true]],
  "freight-east": [[155269603, false], [155269553, false], [211954427, false], [853258587, false], [853258591, false], [144131731, false]],
};
const chain = (spec) => spec.reduce((out, [id, reverse]) => {
  const pts = ways.get(id);
  if (!pts) throw new Error(`way ${id} が無い`);
  const p = reverse ? [...pts].reverse() : pts;
  return out.length ? [...out, ...p.slice(1)] : [...p];
}, []);
const osmLines = Object.fromEntries(Object.entries(CHAINS).map(([k, spec]) => [k, chain(spec)]));

// ---- 基準の線（2026-11-11） ----
// 山手線は内回り（OSMの東の線。2023年の切り換えで動いていない）、貨物線は西の線に当てた。
// 半径と緩和曲線の長さは切りのよい値に固定し、始点・向き・直線と円の長さを最小二乗で当てた
// （作業用のスクリプト、世界の中の z ≥ −360・x ≤ 400 の OSM の点）。OSM との差は
// 山手線が rms 0.14 m・最大 0.42 m、貨物線が rms 0.22 m・最大 0.71 m。どちらも2つの左の曲線で、
// あいだに直線が入る。1つの曲線にすると最大 3.7〜3.8 m 外れる。
// 向きは北から時計回りの度。曲率は右回りを正（左の曲線は負）。
const clothoidArc = (radiusM, transitionM, arcM) => [
  { type: "clothoid", lengthM: transitionM, fromK: 0, toK: -1 / radiusM },
  { type: "arc", lengthM: arcM, k: -1 / radiusM },
  { type: "clothoid", lengthM: transitionM, fromK: -1 / radiusM, toK: 0 },
];
const ALIGNMENTS = {
  yamanote: {
    start: { point: [118.2, -358.58], headingDeg: 183.648 },
    elements: [
      { type: "straight", lengthM: 190.9 }, ...clothoidArc(430, 45, 173),
      { type: "straight", lengthM: 76.2 }, ...clothoidArc(640, 25, 86),
      { type: "straight", lengthM: 360 },
    ],
  },
  freight: {
    start: { point: [122.2, -363.64], headingDeg: 183.201 },
    elements: [
      { type: "straight", lengthM: 186.8 }, ...clothoidArc(450, 70, 156.3),
      { type: "straight", lengthM: 37.5 }, ...clothoidArc(680, 30, 84),
      // OSMの貨物線は z 約270で切れている。その先は最後の直線のまま延ばす（derived）。
      { type: "straight", lengthM: 360 },
    ],
  },
};
const refOf = (a) => buildAlignment({ point: a.start.point, headingRad: (a.start.headingDeg * Math.PI) / 180 }, a.elements, 1);
const yamanoteRef = refOf(ALIGNMENTS.yamanote);
const freightRef = refOf(ALIGNMENTS.freight);
const refSAtZ = (ref, z) => ref.find((p) => p.z >= z).s;

// ---- 横の距離 ----
// 外回り（yamanote-west）：内回りの右手（西）4.3 m。OSM はホームの外で 3.6〜4.9 m（点の揺れ）。
// 1969年は、ホームの区間で内回りの9 m 西（下の「1969年のホームの並び」）。間隔を変えるのは曲線の
// 中だけで、外回りは曲線の外側にあるので、広げる所は曲がりを緩め、戻す所は強める（curve-scaled）。
// 直線の中で S 字に広げると、曲線の外側で一度逆向きに曲がり（作者「ネガティヴR」）、続けて半径
// 200 m ほどまで強く曲がる。
const OUTER_SPACING_M = 9;
const OUTER_OPEN_SPACING_M = 4.3;
// 山手線は1968年10月から10両編成（乗りものニュース）。北の端は銀座線の下のハチ公口。
const PLATFORM_NORTH_Z = -50;
const PLATFORM_LENGTH_M = 205;
const platformFromRef = refSAtZ(yamanoteRef, PLATFORM_NORTH_Z);
const platformToRef = platformFromRef + PLATFORM_LENGTH_M;
const yamanoteCurves = (() => {
  const starts = [];
  let s = 0;
  for (const e of ALIGNMENTS.yamanote.elements) { if (e.type !== "straight") starts.push([s, s + e.lengthM]); s += e.lengthM; }
  return [[starts[0][0], starts[2][1]], [starts[3][0], starts[5][1]]];
})();
const outerY = lateralProfile(yamanoteRef, OUTER_OPEN_SPACING_M, [
  { kind: "curve-scaled", fromS: yamanoteCurves[0][0], toS: platformFromRef, toY: OUTER_SPACING_M },
  { kind: "curve-scaled", fromS: platformToRef, toS: yamanoteCurves[1][1], toY: OUTER_OPEN_SPACING_M },
]);
// 貨物線の東の線：西の線の左手（東）4.0 m（OSM の北で 3.98〜4.03 m）を、駅の中もそのまま通す。
// OSM（2025年）は駅の中で13.3〜16.3 m 東へ開いているが、2020年の埼京線ホームの移設のあとの形。
// 1967年の空撮（東急フォトミュージアム 品番02088000595）を西の線に沿って伸ばすと、線路敷は
// 約6 m 東で終わり、その東に東横百貨店の東館と南の棟が立つ。
const FREIGHT_SPACING_M = 4.0;
const freightEastY = lateralProfile(freightRef, -FREIGHT_SPACING_M, []);
const zero = (ref) => ref.map(() => 0);
const lines = {
  "yamanote-west": offsetLine(yamanoteRef, outerY.y),
  "yamanote-east": offsetLine(yamanoteRef, zero(yamanoteRef)),
  "freight-west": offsetLine(freightRef, zero(freightRef)),
  "freight-east": offsetLine(freightRef, freightEastY.y),
};
const spreads = [...outerY.report, ...freightEastY.report];

// 世界の範囲：地形の格子は北が z −322、東が x 378.6 まで。
const inside = ([x, z]) => z >= -318 && x <= 372;

// 街路面（玉電ビルの1階）からの高さ。玉電は「山手線の高架と同じ高さに駅を構えていた」。
const STREET_Y = elevationFor(0) - TERMINAL.assets.find((a) => a.id === "shibuya-tamaden-building").floorHeightM;
const STATION_RAIL_Y = elevationFor(0);
const NORTH_RAIL_Y = 20.55;
const SOUTH_END = { z: 446, railY: 17.3 };
// 縦曲線の長さの半分。駅の水平（z 0〜100）に縦曲線がかからないよう、駅の側の勾配の変わり目は
// 駅の端から VC だけ外に置く。
const VC = 10;
/** 縦曲線の無い、一定の勾配の折れ線（z で読む）。 */
function gradeLine(z) {
  if (z <= -130) return NORTH_RAIL_Y;
  if (z <= -VC) return NORTH_RAIL_Y + (STATION_RAIL_Y - NORTH_RAIL_Y) * ((z + 130) / (130 - VC));
  if (z <= 100 + VC) return STATION_RAIL_Y;
  return STATION_RAIL_Y + (SOUTH_END.railY - STATION_RAIL_Y) * Math.min(1, (z - 100 - VC) / (SOUTH_END.z - 100 - VC));
}
// 勾配の変わり目（z −130・0・100）に縦曲線を入れる（principles：一定の勾配を縦曲線でつなぐ）。
// 勾配の差は約7‰ で、半径3,000 m（仮）なら長さ約20 m。z の上の放物線で、前後の直線に接する。
const VERTICAL_CURVE_HALF_M = VC;
/** レール面の標高（m）を z で読む。 */
function railY(z) {
  for (const zb of [-130, -VC, 100 + VC]) {
    if (Math.abs(z - zb) < VERTICAL_CURVE_HALF_M) {
      const a = zb - VERTICAL_CURVE_HALF_M;
      const b = zb + VERTICAL_CURVE_HALF_M;
      const ga = (gradeLine(a) - gradeLine(a - 1)) / 1;
      const gb = (gradeLine(b + 1) - gradeLine(b)) / 1;
      const t = z - a;
      return gradeLine(a) + ga * t + ((gb - ga) * t * t) / (2 * (b - a));
    }
  }
  return gradeLine(z);
}
const rel = (z) => Math.round((railY(z) - STREET_Y) * 100) / 100;
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;

function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 0; i < pts.length - 1; i += 1) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k += 1) out.push([ax + (bx - ax) * (k / n), az + (bz - az) * (k / n)]);
  }
  return out;
}

// 床の中心線：山手線の西の線を5 mおきに取り、そこから右手の法線（contextRail と同じ向き）に沿って
// 他の3線との交点の横位置を測る。
const spine = lines["yamanote-west"].filter((_, i) => i % 5 === 0);
const normalAt = (i) => {
  const a = spine[Math.max(0, i - 1)];
  const b = spine[Math.min(spine.length - 1, i + 1)];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
};
/** 点 p から方向 n の直線が折れ線と交わる横位置（無ければ null）。 */
function lateralTo(p, n, pts) {
  let best = null;
  for (let k = 0; k < pts.length - 1; k += 1) {
    const [ax, az] = pts[k];
    const dx = pts[k + 1][0] - ax;
    const dz = pts[k + 1][1] - az;
    const den = n[0] * dz - n[1] * dx;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - p[0]) * dz - (az - p[1]) * dx) / den;
    const u = ((ax - p[0]) * n[1] - (az - p[1]) * n[0]) / den;
    if (u < 0 || u > 1 || Math.abs(t) > 40) continue;
    if (best === null || Math.abs(t) < Math.abs(best)) best = t;
  }
  return best;
}

// ---- 1969年のホームの並び（2026-10-30、作者承認） ----
// 2023年1月まで、西から「外回りのホーム・外回りの線・内回りのホーム・内回りの線」で、1940年から
// この形だった（乗りものニュース 2023-04-09）。2023年の切り換えで外回りの線は西へ移り、昔の
// 外回りのホームの上に乗った。そこで内回り（OSMの東の線）を基準に、外回りの線を9 m西へ戻す。
// 1961–69年の航空写真の明るさを線路に直角に測ると、内回りの線と9 m西のあいだが暗く（内回りの
// ホームの上屋）、9 m西のすぐ西に軒の影、17〜19 m西にもう1本の影がある（写真は約0.93 m/画素）。
// 外回りの線の9 m は上の OUTER_SPACING_M。
// ホームの縁は線路の中心から1.55 m 以上（車両の幅2.8 m の半分＋少しの隙間）。ホームは内回りの線
// からの一定の横の距離で置くが、外回りの線は平行でないので、内側のホームの西の縁が外回りの線に
// 1.37 m まで、外側のホームの縁が1.47 m まで寄っていた（2026-11-04、干渉の点検）。
const INNER_PLATFORM = { lateralM: 4.4, widthM: 5.7 };
const OUTER_PLATFORM = { lateralM: 14.1, widthM: 7 };
// 上屋：航空写真で暗い帯がはっきりしているのが z 15〜100、z 117 あたりまで薄く続く。北の端は
// 2026-11-09 に1968年の空撮で z 約−1 まで延ばした（942066b1 は data だけを直していた）。
const SHED_Z = [-1, 110];

const innerDense = resample(lines["yamanote-east"], 2);
const innerAlong = [0];
for (let i = 1; i < innerDense.length; i += 1) innerAlong.push(innerAlong[i - 1] + Math.hypot(innerDense[i][0] - innerDense[i - 1][0], innerDense[i][1] - innerDense[i - 1][1]));
const innerNormal = (i) => {
  const a = innerDense[Math.max(0, i - 1)];
  const b = innerDense[Math.min(innerDense.length - 1, i + 1)];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
};
const alongAtZ = (z) => innerAlong[innerDense.findIndex((p) => p[1] >= z)];
const platformFrom = alongAtZ(PLATFORM_NORTH_Z);
const platformTo = platformFrom + PLATFORM_LENGTH_M;
const trackLines = lines;
// 外回りのホームの西の縁（＋0.5 m）。床（高架）はここまで広げる。
// 床の縁は5 mおきに取るので、ホームの南の端の先も10 m まで広げておく（端の5 mで床が細り、ホームの
// 縁が床の外に出ないように）。北の端は広げない：宮益坂下のガードの南の、高架の西の脇の家
// （1969年の航空写真からなぞった家、x 94〜99・z −56〜−57）が床の中に入る。
const DECK_PLATFORM_MARGIN_M = { north: 0, south: 10 };
const platformWestEdge = innerDense
  .map((p, i) => [p, i])
  .filter(([, i]) => innerAlong[i] >= platformFrom - DECK_PLATFORM_MARGIN_M.north && innerAlong[i] <= platformTo + DECK_PLATFORM_MARGIN_M.south)
  .map(([p, i]) => { const n = innerNormal(i); const d = OUTER_PLATFORM.lateralM + OUTER_PLATFORM.widthM / 2 + 0.5; return [p[0] + n[0] * d, p[1] + n[1] * d]; });

const raw = [];
for (let i = 0; i < spine.length; i += 1) {
  const p = spine[i];
  if (!inside(p)) continue;
  const n = normalAt(i);
  const values = [0, ...["yamanote-east", "freight-west", "freight-east"].map((key) => lateralTo(p, n, lines[key])).filter((v) => v !== null)];
  const edge = lateralTo(p, n, platformWestEdge);
  raw.push({ p, n, lo: Math.min(...values) - 2.6, hi: Math.max(Math.max(...values) + 2.6, edge ?? -Infinity) });
}
// 床の幅は、要る幅を覆ったうえで、1 m あたり DECK_TAPER までで変える。ホームの北の端で縁が
// 5 mの間に3.5 m の段になり、床の中心が横へ跳んで、手すりが斜めに横切っていた（2026-11-11）。
// 緩くすると北の脇の家に床がかぶるので、45°の隅切りにとどめる。
const DECK_TAPER = 1.0;
const SPINE_STEP_M = 5;
const taper = (key, pick) => raw.map((_, i) => pick(...raw.map((r, j) => r[key] + (pick === Math.max ? -1 : 1) * DECK_TAPER * SPINE_STEP_M * Math.abs(i - j))));
const his = taper("hi", Math.max);
const los = taper("lo", Math.min);
const samples = [];
raw.forEach(({ p, n }, i) => {
  const [lo, hi] = [los[i], his[i]];
  const mid = (lo + hi) / 2;
  const centre = [p[0] + n[0] * mid, p[1] + n[1] * mid];
  if (!inside(centre)) return;
  samples.push({ point: centre, edges: [r2(lo - mid), r2(hi - mid)] });
});
// 構造の区切り（中心線の z）。宮益坂下のガードはOSMの bridge=yes の区間（z −95〜−63）。
const SECTIONS = [
  { id: "north-bank", toZ: -97, kind: "bank" },
  { id: "miyamasu-guard", toZ: -61, kind: "girder" },
  { id: "station-viaduct", toZ: 195, kind: "viaduct" },
  { id: "south-bank", toZ: Infinity, kind: "bank" },
];
const decks = [];
let start = 0;
for (const section of SECTIONS) {
  let end = start;
  while (end < samples.length - 1 && samples[end + 1].point[1] <= section.toZ) end += 1;
  if (end + 1 < samples.length && section.toZ !== Infinity) end += 1; // 次の区間と頂点を共有する
  const part = samples.slice(start, end + 1);
  start = end;
  if (part.length < 2) continue;
  const edges = part.map((s) => s.edges);
  const base = {
    id: section.id,
    points: part.map((s) => [r2(s.point[0]), r2(s.point[1])]),
    railHeightM: part.map((s) => rel(s.point[1])),
    widthM: r2(Math.max(...edges.map(([l, r]) => r - l))),
    edgesM: edges,
  };
  if (section.kind === "bank") {
    decks.push({ ...base, girderDepthM: 1, parapetHeightM: 0, pierSpacingM: 0, pierSizeM: 0, solidToGround: true, ballastTop: true, cutTerrain: true });
  } else if (section.kind === "girder") {
    decks.push({ ...base, girderDepthM: 1, parapetHeightM: 1, pierSpacingM: 0, pierSizeM: 0, girderMaterial: "metal" });
  } else {
    decks.push({ ...base, girderDepthM: 1.2, parapetHeightM: 1, pierSpacingM: 10, pierSizeM: 1.2, pierRows: 3, pierBaseM: -4, ballastTop: true });
  }
}

const tracks = Object.entries(trackLines).map(([id, pts]) => {
  const dense = pts.filter((_, i) => i % 5 === 0 || i === pts.length - 1).filter(inside);
  const all = dense.map(([x, z]) => [r3(x), r3(z)]);
  return { id, points: all, railHeightM: all.map(([, z]) => rel(z)), gaugeM: 1.067 };
});

// ホームと上屋は内回りの線に沿って置く。区間は書き出した線路の始点からの長さで持つ。
const innerOut = tracks.find((t) => t.id === "yamanote-east").points;
const outAlong = [0];
for (let i = 1; i < innerOut.length; i += 1) outAlong.push(outAlong[i - 1] + Math.hypot(innerOut[i][0] - innerOut[i - 1][0], innerOut[i][1] - innerOut[i - 1][1]));
/** 書き出した内回りの線で、z に最も近い点までの長さ（10 mおきの点のあいだは線形に読む）。 */
function outAlongAtZ(z) {
  for (let i = 0; i < innerOut.length - 1; i += 1) {
    const [a, b] = [innerOut[i][1], innerOut[i + 1][1]];
    if (a <= z && z <= b) return outAlong[i] + (outAlong[i + 1] - outAlong[i]) * ((z - a) / (b - a));
  }
  throw new Error(`z ${z} が内回りの線の外`);
}
const platformFromOut = r2(outAlongAtZ(PLATFORM_NORTH_Z));
const PLATFORM_TOP_M = 1.1; // レール面からホームの面まで（国鉄の電車ホーム）
const platformSpec = (p) => ({ lateralM: p.lateralM, widthM: p.widthM, heightM: PLATFORM_TOP_M + 0.25 });
const shedFrom = r2(outAlongAtZ(SHED_Z[0]));
const shedTo = r2(outAlongAtZ(SHED_Z[1]));
const SHED_NOTE = "2026-11-09、北の端を z 15 から z 約−1 まで延ばした。1968年1月の空撮（駅上空の旋回のコマ300・420）で、東急会館の南の翼の東、跨線廊の下の段のすぐ南まで、ホームの上に灰色の屋根が続く（作者が赤ペンで、跨線廊の足もとに低い棟を建てるよう描いた所の東の半分）。屋根の縁をコマ420とコマ300で落とすと x 99〜121・z −1〜21 で、2本のホームの上にあたる。形と高さは南の上屋と同じにした（屋根は空撮では平らにも見え、確かではない）。 1961–69年の航空写真で暗い帯がはっきりしている z 15〜100（z 117 あたりまで薄い）に合わせて z 15〜110。形は1963年に東から写した写真（東急100年史 3-6-2）の奥に見える、低く浅い切妻・暗い屋根。柱の間隔・勾配は仮（写真が見つかれば直す）。";
const sheds = [
  { id: "inner-platform", alongTrack: "yamanote-east", fromM: platformFromOut, toM: r2(platformFromOut + PLATFORM_LENGTH_M), widthM: INNER_PLATFORM.widthM, heightM: 0, roof: "none", platforms: [platformSpec(INNER_PLATFORM)], note: "内回りのホーム（外回りの線と内回りの線のあいだ）。幅6 mは航空写真から±2〜3 m。長さ205 mは10両（1968年〜）。" },
  { id: "outer-platform", alongTrack: "yamanote-east", fromM: platformFromOut, toM: r2(platformFromOut + PLATFORM_LENGTH_M), widthM: OUTER_PLATFORM.widthM, heightM: 0, roof: "none", platforms: [platformSpec(OUTER_PLATFORM)], note: "外回りのホーム（外回りの線の西）。2023年の切り換えでOSMの外回りの線がこの上に乗っている。" },
  // 屋根の幅はホームより片側0.3 m広いだけ（線路の上はパンタグラフの幅 約±1 mを空ける）。
  { id: "inner-shed", alongTrack: "yamanote-east", fromM: shedFrom, toM: shedTo, lateralM: INNER_PLATFORM.lateralM, widthM: INNER_PLATFORM.widthM + 0.6, heightM: PLATFORM_TOP_M + 3.5, roof: "gable", roofColorHex: "#4d4c49", columns: "centre", note: SHED_NOTE },
  { id: "outer-shed", alongTrack: "yamanote-east", fromM: shedFrom, toM: shedTo, lateralM: OUTER_PLATFORM.lateralM, widthM: OUTER_PLATFORM.widthM + 0.6, heightM: PLATFORM_TOP_M + 3.5, roof: "gable", roofColorHex: "#4d4c49", columns: "centre", note: `外回りの上屋は写真で確かではない（17〜19 m西の影の筋は上屋の軒か高架の縁）。作者承認（2026-10-30）で付ける。${SHED_NOTE}` },
];

// 架線（2026-11-02、仮）。柱の位置は外回りの線（yamanote-west）に沿った距離。
// 築堤の上は腕の付いた単柱で、宮下公園の側（東）の列と、山手線と貨物線のあいだの列
// （東急フォトミュージアム 品番02088001173・02088001174、1967年）。駅の北と南の端は全線をまたぐ門形（東急フォトミュージアム 品番02088000596、1967年）。
// 上屋の下と跨線廊の下は柱を立てない（上屋と建物が持つ）。間隔は国鉄の直線の標準的な
// 径間に近い50 m（写真から読めないので仮）。高さは国鉄の在来線の標準に近い値（仮）。
const catenary = {
  referenceTrack: "yamanote-west",
  contactHeightM: 5.2,
  systemHeightM: 1.0,
  wireTracks: ["yamanote-west", "yamanote-east", "freight-west", "freight-east"],
  supports: [
    { kind: "masts", fromM: 25, toM: 225, pitchM: 50, masts: [
      { between: ["yamanote-east", "freight-west"], serves: ["yamanote-west", "yamanote-east"] },
      { outside: "freight-east", offsetM: -2.8, serves: ["freight-west", "freight-east"] },
    ] },
    { kind: "portals", atM: [262, 285, 445, 470], spans: ["yamanote-west", "yamanote-east", "freight-west", "freight-east"], marginM: 3 },
    { kind: "masts", fromM: 500, toM: 800, pitchM: 50, masts: [
      { outside: "yamanote-west", offsetM: 2.8, serves: ["yamanote-west", "yamanote-east"] },
      { between: ["yamanote-east", "freight-west"], serves: ["freight-west"] },
      { outside: "freight-east", offsetM: -2.8, serves: ["freight-east"] },
    ] },
  ],
  note: "仮（2026-11-02）。柱の形と列は東急フォトミュージアム 品番02088001173・02088001174・02088000596（1967年、東急フォトミュージアム、ブラウザで見ただけ）の読み。間隔50 mとトロリ線5.2 m・ちょう架線との間1.0 mは仮の値。",
};

const document = {
  schemaVersion: "0.1.0",
  id: "shibuya-jnr-1969-osm",
  routeId: TERMINAL.routeId,
  routeDependency: {
    contract: "absolute-placement-v1",
    note: "線形（decks・tracks の points）は、OSM に当てた要素の並び（alignments）から作った local-ENU の絶対座標で、玉電のrouteを引き直しても動かない（作者、2026-10-30：鉄道は1969年から位置が変わっていない）。placement は山手線の北端の点で、source=osm-derived。sheds の fromM・toM は国鉄の線（alongTrack）に沿った距離で、玉電のrouteの距離程ではない。玉電のrouteに依るのは駅のレール面の高さだけ（elevationFor(0)）。",
  },
  licence: {
    licenceId: "ODbL-1.0",
    url: "https://www.openstreetmap.org/copyright",
    attribution: "© OpenStreetMap contributors",
    note: "この文書は OpenStreetMap データベースの派生データベースであり ODbL 1.0 に従う。share-alike はこのファイルに及ぶ。描画した画面は Produced Work で、表示のみでよい。",
    appliesTo: "この文書の全内容",
  },
  generatedBy: "content/tamaden-1969/scripts/build-context-rail-jnr.mjs",
  osmInputSha256: createHash("sha256").update(rawText).digest("hex"),
  assets: [{
    id: "shibuya-jnr-yamanote-1969",
    type: "context-rail",
    schema: "traced-lines-v2",
    name: "国鉄 山手線・山手貨物線 渋谷駅の前後（1969）",
    reconstructionLevel: "REC-2",
    sourceIds: ["REF-GEO-OSM-RAILWAY-JNR-V1", "GEO-GSI-ORT-02", "REF-GEO-PLATEAU-DEM-CORRIDOR-V1"],
    eraValidFromDate: null,
    eraValidToDate: null,
    drivable: false,
    placement: makePlacement(r2(samples[0].point[0]), r2(samples[0].point[1]), 180, "osm-derived"),
    decks,
    tracks,
    sheds,
    catenary,
    alignments: ALIGNMENTS,
    provenance: {
      alignment: { basis: "osm-derived", note: "山手線と貨物線をそれぞれ1本の基準の線（直線・クロソイド・円曲線、alignments）で OSM（2025年）に当てた（2026-11-11）。OSMとの差は山手線が rms 0.14 m・最大 0.42 m、貨物線が rms 0.22 m・最大 0.71 m。ほかの線は基準からの一定の横の距離で、間隔は曲線の中で曲がりを比例で緩める・強めて変える（向きが反対の曲がりを作らない）。外回り（yamanote-west）は内回りの西4.3 m、ホームの区間（z −50 から205 m）で9 m（2023年の切り換えで西へ移った分を戻す、derived）。貨物線の東の線は西の線の東4.0 m を、駅の中もそのまま通す（2026-12-24）。OSM は駅の中で13.3〜16.3 m 東へ開いているが、2020年の埼京線ホームの移設のあとの形で、1967年の空撮（東急フォトミュージアム 品番02088000595）では線路敷が西の線の約6 m 東で終わる（observed。レールそのものは筋がかすかに見えるだけで、4.0 m は駅の外の間隔を続けた inferred）。貨物線は OSM が z 約270 で切れ、その先は最後の直線のまま（derived）。" },
      railHeightM: { basis: "derived", note: `駅（z 0〜100）は玉電の2階のレール面 ${STATION_RAIL_Y.toFixed(2)} m（玉電は山手線の高架と同じ高さ）。北の築堤は地形（PLATEAU DEM）の天端 19.6〜20.1 m に道床を足して ${NORTH_RAIL_Y} m とし、z −130〜0 で駅へ下りる（約7.2‰）。南は z 100 から世界の端（z ${SOUTH_END.z}）の ${SOUTH_END.railY} m へ下りる（約7‰、線路の下の地形 18.4→16.8 m に合わせた）。勾配の変わり目には長さ20 m の縦曲線（駅の水平の外、2026-11-11）。` },
      structure: { basis: "derived", note: "宮益坂下より北は築堤（航空写真で並木の土手）、宮益坂下（OSM bridge=yes、z −95〜−63）は鉄の桁、駅から国道246（放射22号、1964年に線路の下をくぐる）の先までは高架、その南は築堤。架線は catenary（仮、2026-11-02）。" },
      platforms: { basis: "derived", note: "1969年は2面2線（西から外回りのホーム・外回りの線・内回りのホーム・内回りの線、1940年〜2023年）。幅（内回り6 m・外回り7 m）と上屋の範囲は1961–69年の航空写真（GEO-GSI-ORT-02）から、断面は1963年の写真（東急100年史 3-6-2）から。ホームの面はレール面から1.1 m。" },
    },
    note: "範囲は1969年版の世界の中だけ（北 z −318、東 x 372）。",
  }],
};

const summary = decks.map((d) => `${d.id} ${d.points.length}点 z ${d.points[0][1]}〜${d.points.at(-1)[1]} 幅${d.widthM}m レール${d.railHeightM[0]}〜${d.railHeightM.at(-1)}`);
console.log(summary.join("\n"));
console.log(tracks.map((t) => `${t.id} ${t.points.length}点`).join(", "));
console.log(sheds.map((x) => `${x.id} ${x.fromM}〜${x.toM}`).join(", "));
console.log(spreads.map((x) => `間隔 ${x.fromS.toFixed(0)}〜${x.toS.toFixed(0)} m → ${x.toY} m（λ ${x.lambda.toFixed(2)}）`).join("\n"));
for (const t of tracks) {
  const k = polylineCurvature(t.points, 10).map((c) => c.k);
  const right = Math.max(...k);
  const left = Math.min(...k);
  console.log(`${t.id}：右の曲がりの最小半径 ${right > 1e-5 ? (1 / right).toFixed(0) : "∞"} m、左 ${left < -1e-5 ? (-1 / left).toFixed(0) : "∞"} m`);
}
if (process.env.DUMP_EDGES) for (const s of samples) console.log(s.point.map(r2).join(","), s.edges.join(","));
// 基準の線が OSM からどれだけ離れたか（点検）。OSM の点から、引き直した線までの距離。
for (const [id, osmId] of [["yamanote-east", "yamanote-east"], ["freight-west", "freight-west"]]) {
  const line = lines[id];
  const d = osmLines[osmId].filter(inside).map(([x, z]) => Math.min(...line.slice(1).map((q, i) => {
    const [ax, az] = line[i];
    const dx = q[0] - ax;
    const dz = q[1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(ax + dx * t - x, az + dz * t - z);
  })));
  console.log(`${id}：OSM からの距離 最大 ${Math.max(...d).toFixed(2)} m`);
}
if (process.argv.includes("--write")) {
  writeFileSync(OUT, `${JSON.stringify(document, null, 1)}\n`);
  console.log(`wrote ${OUT}`);
}
