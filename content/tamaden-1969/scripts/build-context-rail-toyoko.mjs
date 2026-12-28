// 1969年版の東急東横線（渋谷駅の4線と、南へ出る高架の複線）を context-rail の資産として
// 書き出す（2026-11-01）。
//
//   node content/tamaden-1969/scripts/build-context-rail-toyoko.mjs          # 点検だけ
//   node content/tamaden-1969/scripts/build-context-rail-toyoko.mjs --write  # data/world/ へ書く
//
// 東横線は2013年に地下へ移ったので、OSMの東横線は使えない。
// 駅の4線（0〜3番線）は、東急100年史 3-6-2 の断面計画図（図3-6-5）の間隔を、1974–78年の
// 航空写真のカマボコ屋根の幅に合わせた縮尺で読み、国鉄の貨物線（東の線）から東へ置く。
// 南へ出る本線は、1961–69年の航空写真（GEO-GSI-ORT-02）で線路の束が複線に細るところから読んだ
// 直線とし、駅の直線と半径120 mの円でつなぐ（作者承認、2026-11-01）。高架の跡の遊歩道（OSM）は
// 曲がりが写真と合わないので使わない。
//
// 出力は OSM の派生（駅の4線を国鉄の貨物線の線形 shibuya-jnr-1969-osm.json から置く）なので
// ODbL 1.0 に従い、別のファイルにする。
import { writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { makePlacement } from "../runtime/worldPlacement.ts";
import { elevationFor } from "../runtime/tamadenRoute.ts";
import { buildAlignment, lateralProfile, offsetPoint, polylineCurvature } from "./lib/rail-elements.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const OUT = resolve(CONTENT_ROOT, "data/world/shibuya-toyoko-1969-osm.json");
const TERMINAL = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/world/shibuya-terminal-rec2.json"), "utf8"));
const JNR = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "data/world/shibuya-jnr-1969-osm.json"), "utf8"));

// 世界の範囲：地形の格子は北が z −322、東が x 378.6 まで。
const inside = ([x, z]) => z >= -318 && x <= 372;
const r2 = (v) => Math.round(v * 100) / 100;

const STREET_Y = elevationFor(0) - TERMINAL.assets.find((a) => a.id === "shibuya-tamaden-building").floorHeightM;
// 断面計画図（図3-6-5）：東横線のレール面は国鉄の貨物線より約1.26 m高い（屋根の幅で縮尺を取ると
// 31.7 px/m、40 px）。国鉄の駅のレール面は玉電の2階。
const JNR_STATION_RAIL_Y = elevationFor(0);
const RAIL_Y = JNR_STATION_RAIL_Y + 1.26;
const RAIL_REL = r2(RAIL_Y - STREET_Y);

// ---- 駅の4線 ----
// 国鉄の貨物線（東の線、OSM）から東へ（右手の負）の距離で置く。間隔は図3-6-5の「+」の位置（0番線 415、
// 1番線 725、2番線 1045、3番線 1335、屋根の西の端 1555 px）を、屋根の幅（1140 px）が1974–78年の
// 航空写真の屋根の帯（貨物線の東 0〜34 m）の36 mになる 31.7 px/m で読む。図では屋根の東の端は0番線の
// 中心の上。2026-11-12 に写真を国鉄で照らし直すと、北へ15 m のずれ（前の記述）は無く、屋根の西の縁は写真と合う。
// 位置は写真の屋根の帯に合わせる：屋根の西の端を貨物線の東0 mとし、3番線はそこから6.9 m東。
// 図では3番線と国鉄貨物線のあいだが12.1 mで、写真より約5 m広い。OSMの貨物線は駅の中では
// 2020年の埼京線ホームの移設（東横線の駅の跡を使った）で東へ動いている見込みなので、写真を正とする。
const PX_PER_M = 31.7;
const ROOF_WEST_PX = 1555;
const STATION_TRACKS = [
  { id: "toyoko-0", px: 415 },
  { id: "toyoko-1", px: 725 },
  { id: "toyoko-2", px: 1045 },
  { id: "toyoko-3", px: 1335 },
].map((t) => ({ id: t.id, eastM: r2((ROOF_WEST_PX - t.px) / PX_PER_M) }));
// 1974–78年の航空写真で屋根の明るい帯は z 30〜150（z 112〜121 は国道246の高架のかげ）。
// 6両（東急100年史）のホームの北の端の車止めは屋根の北の端の少し北。
//
// 駅の中心線（1番線と2番線のあいだ）は直線。前は国鉄の貨物線（OSM の点）の z 22〜150 の両端から
// 毎回作っていたが、2026-11-11 に国鉄の線形を要素の並びに引き直したので、その前の直線を
// 値で持つ（位置は前と同じ。屋根の帯に合わせたのはこの直線なので、国鉄の線を引き直しても動かさない）。
const STATION_CENTRE = { point: [165.501, 13.438], direction: [0.409922, 0.912120] };
const unit = ([x, z]) => { const l = Math.hypot(x, z); return [x / l, z / l]; };

// ---- 中心線：駅の直線 → 半径120 mの円 → 本線の直線 ----
// 駅の中心は1番線と2番線のあいだ。
const MID_EAST = (STATION_TRACKS[1].eastM + STATION_TRACKS[2].eastM) / 2;
const base = STATION_CENTRE.point;
const s = unit(STATION_CENTRE.direction);
// 各線の中心からの横位置（右手が正。0・1番線が東、2・3番線が西）。
const lat = Object.fromEntries(STATION_TRACKS.map((t) => [t.id, MID_EAST - t.eastM]));

// 本線：1961–69年の航空写真で、線路の束が複線に細るところ（x 約300〜372）の中心を読んだ直線。
// 1966年・1974–78年の写真でも向きは同じ（約122°）で、位置は合わせ方の誤差の範囲（10〜15 m北）。
const MAIN_POINT = [330, 214];
const MAIN_SLOPE = 0.64;
const t = unit([1, MAIN_SLOPE]);
const CURVE_R = 120;
const det = -s[0] * t[1] + t[0] * s[1];
const dL = [MAIN_POINT[0] - base[0], MAIN_POINT[1] - base[1]];
const u = (dL[0] * -t[1] + t[0] * dL[1]) / det;
const turn = Math.acos(s[0] * t[0] + s[1] * t[1]);
const tangentLength = CURVE_R * Math.tan(turn / 2);
const side = Math.sign(s[0] * t[1] - s[1] * t[0]);
const curveStart = u - tangentLength;
const curveEnd = curveStart + CURVE_R * turn;
// 向き（北から時計回り）。曲率は右回りが正で、+X 東・+Z 南の座標では外積の正が右回り。
const ALIGNMENT = {
  start: { point: base, headingDeg: (Math.atan2(s[0], -s[1]) * 180) / Math.PI },
  elements: [
    { type: "straight", lengthM: curveStart },
    { type: "arc", lengthM: CURVE_R * turn, k: side / CURVE_R },
    { type: "straight", lengthM: 200 },
  ],
};
const ref = buildAlignment({ point: ALIGNMENT.start.point, headingRad: (ALIGNMENT.start.headingDeg * Math.PI) / 180 }, ALIGNMENT.elements, 1)
  .filter((p, i, all) => i === 0 || offsetPoint(all[i - 1], 0)[0] <= 380);
const path = ref.map((p) => [p.x, p.z]);
const along = ref.map((p) => p.s);

// ---- 4線から2線へ ----
// 4線は半径120 mの円の中では同じ中心の平行な線のまま進み、円を出た本線の直線の上で寄る。
// 円の終わりと寄せはじめのあいだに直線 MERGE_TANGENT_M をはさむ（向きが反対の曲線のあいだの直線）。
// 寄せ方は、逆向きの円2つのあいだに直線 MERGE_TANGENT_M をはさむ S 字。
// 1・2番線は40 mで間隔3.8 mの本線になる（半径約120 m、本線の円と同じ）。1961–69年の航空写真で本線が
// 直線に読めるのは x 約300 からなので、そこまでに寄せ終える。0・3番線は95 mで1・2番線へ寄って
// 合わさる（分岐、半径160 m 以上：8番の分岐器の曲線の半径にあたる）。合わさる所は x 約340 で、
// 1961–69年の航空写真を1番線に沿って伸ばすと、線路の帯が2線の幅になる所（x 約335〜345）と合う。
// 前は円の途中から smoothstep（1・2番線40 m、0・3番線90 m）で寄せていて、曲がりが半径60 m ほど
// まで強くなる所と、逆向きに曲がる所があった（2026-11-11 の曲率の点検）。
const MAIN_SPACING = 3.8;
const MERGE_TANGENT_M = 10;
const mergeFrom = curveEnd + MERGE_TANGENT_M;
const MAIN_MERGE = { lengthM: 40, minRadiusM: 115 };
const SIDE_MERGE = { lengthM: 95, minRadiusM: 160 };
const lateral = {};
const profile = (id, toY, m) => {
  const r = lateralProfile(ref, lat[id], [{ kind: "s-curve", fromS: mergeFrom, toS: mergeFrom + m.lengthM, toY, tangentM: MERGE_TANGENT_M, minRadiusM: m.minRadiusM }]);
  lateral[id] = r.y;
  return r.report;
};
const reports = [
  ...profile("toyoko-1", -MAIN_SPACING / 2, MAIN_MERGE),
  ...profile("toyoko-2", MAIN_SPACING / 2, MAIN_MERGE),
  ...profile("toyoko-0", -MAIN_SPACING / 2, SIDE_MERGE),
  ...profile("toyoko-3", MAIN_SPACING / 2, SIDE_MERGE),
];
// 0・3番線は1・2番線に重なったところで終わる。
const MERGES_INTO = { "toyoko-0": "toyoko-1", "toyoko-3": "toyoko-2" };
const lastIndex = Object.fromEntries(Object.keys(lateral).map((id) => {
  const into = MERGES_INTO[id];
  if (!into) return [id, path.length - 1];
  const j = lateral[id].findIndex((e, i) => along[i] > curveEnd && Math.abs(e - lateral[into][i]) < 0.05);
  return [id, j < 0 ? path.length - 1 : j];
}));
const at = (i, e) => offsetPoint(ref[i], e);
const trackLines = Object.fromEntries(STATION_TRACKS.map(({ id }) => [id, path.slice(0, lastIndex[id] + 1).map((_, i) => at(i, lateral[id][i]))]));

// ---- 床（高架） ----
// 中心線に沿って5 mごと、そこにある線の外側から3 mまで。床の中心は線路の束のまん中へ寄せる。
const EDGE_MARGIN = 3;
const samples = [];
for (let i = 0; i < path.length; i += 5) {
  const values = Object.keys(lateral).filter((id) => i <= lastIndex[id]).map((id) => lateral[id][i]);
  const lo = Math.min(...values) - EDGE_MARGIN;
  const hi = Math.max(...values) + EDGE_MARGIN;
  const mid = (lo + hi) / 2;
  const p = at(i, mid);
  if (!inside(p)) continue;
  samples.push({ point: p, edges: [r2(lo - mid), r2(hi - mid)] });
}
const deckPoints = samples.map((x) => [r2(x.point[0]), r2(x.point[1])]);
const decks = [{
  id: "viaduct",
  points: deckPoints,
  railHeightM: deckPoints.map(() => RAIL_REL),
  widthM: r2(Math.max(...samples.map((x) => x.edges[1] - x.edges[0]))),
  edgesM: samples.map((x) => x.edges),
  girderDepthM: 1.2,
  parapetHeightM: 1,
  pierSpacingM: 10,
  pierSizeM: 1.1,
  pierRows: 3,
  pierBaseM: -4,
  ballastTop: true,
}];

/** 折れ線を長さ step ごとの点に間引く（端は残す）。 */
function every(pts, step) {
  const out = [pts[0]];
  let s = 0;
  for (let i = 1; i < pts.length; i += 1) {
    s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (s >= step || i === pts.length - 1) { out.push(pts[i]); s = 0; }
  }
  return out;
}
const tracks = Object.entries(trackLines).map(([id, pts]) => {
  const all = every(pts.filter(inside), 2).map(([x, z]) => [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000]);
  return { id, points: all, railHeightM: all.map(() => RAIL_REL), gaugeM: 1.067 };
});

// ---- ホーム（4面4線） ----
// 断面計画図（図3-6-5）では、ホームは0・1、1・2、2・3番線のあいだと、3番線と国鉄貨物線のあいだの4面
// （0番線の東は高架の縁で、ホームは無い）。ホームの縁はどの線でも線路の中心から1.5 m（図で46〜51 px）、
// 3番線の西のホームの西の端は、図では屋根の西の端（国鉄貨物線の中心の約5 m東）。ただしこの世界では
// 写真に合わせて屋根の西の端を貨物線の中心に置いたので（上の駅の4線の注）、そのままでは貨物線にかかる。
// 貨物線の中心から約1.8 m（車両の限界の半分と少し）をあけ、そのぶん図より細くする。駅の直線は貨物線の
// 弦なので、まん中で貨物線が0.25 mふくらむ。駅の北の端で2.0 mあけて、まん中でも1.75 mが残る。ホームの面はレール面より約1.0 m上（図で約31 px）で、
// 国鉄のホームと同じく1.1 mとする（heightM はレール面の0.25 m下から測る）。
// 長さは屋根の帯：1966年・1974–78年の写真で、屋根は1番線の北の端から国道246号の高架の南へ
// 25〜35 m 出たところ（1番線に沿って約138 m）まで。ホームはその下にあるとみる。
// 横位置は1番線からで、右手（西）が正。1番線は駅の中では横へ寄らないので、ホームはその曲がりに沿う。
const PLATFORM_EDGE_M = 1.5;
const PLATFORM_TO_M = 138;
const FREIGHT_CLEAR_M = 2.0;
/** 屋根の帯の幅：図3-6-5の屋根の幅 1140 px（貨物線の東0 mから）＝ 写真の36 m。 */
const ROOF_WIDTH_M = r2(1140 / PX_PER_M);
/** カマボコ屋根の筒の範囲（1番線に沿って）と本数。下の sheds の注を見る。 */
const KAMABOKO_FROM_M = 12;
const KAMABOKO_TO_M = 133;
const KAMABOKO_COUNT = 12;
const KAMABOKO_PITCH_M = r2((KAMABOKO_TO_M - KAMABOKO_FROM_M) / KAMABOKO_COUNT);
/** 軒の高さ（レール面から）：1965年ごろの写真で柱の間隔の約0.72倍（ホームの縁の手すりを床とみる）。 */
const KAMABOKO_EAVE_M = r2(0.72 * KAMABOKO_PITCH_M);
const east = Object.fromEntries(STATION_TRACKS.map((t) => [t.id, t.eastM]));
const platformSpans = [
  [east["toyoko-0"] - PLATFORM_EDGE_M, east["toyoko-1"] + PLATFORM_EDGE_M],
  [east["toyoko-1"] - PLATFORM_EDGE_M, east["toyoko-2"] + PLATFORM_EDGE_M],
  [east["toyoko-2"] - PLATFORM_EDGE_M, east["toyoko-3"] + PLATFORM_EDGE_M],
  [east["toyoko-3"] - PLATFORM_EDGE_M, FREIGHT_CLEAR_M],
];
const sheds = [{
  id: "platforms",
  alongTrack: "toyoko-1",
  fromM: 0,
  toM: PLATFORM_TO_M,
  widthM: r2(east["toyoko-0"] - PLATFORM_EDGE_M),
  heightM: 0,
  roof: "none",
  platforms: platformSpans.map(([hi, lo]) => ({ lateralM: r2(east["toyoko-1"] - (hi + lo) / 2), widthM: r2(hi - lo), heightM: 1.35 })),
  note: `4面4線のホーム。幅は東急100年史 図3-6-5（ホームの縁は線路の中心から${PLATFORM_EDGE_M} m）、長さ${PLATFORM_TO_M} mは1966年・1974–78年の写真の屋根の帯。`,
}, {
  // 北の端の平らな屋根の棟。1965年ごろの写真（東急100年史 3-6-2、東口から）で、筒の列の北に
  // 筒1本強の幅の平らな屋根の棟があり、1974–78年の航空写真でも帯の北の端から最初の継ぎ目まで約12 m。
  // 壁（縦長の窓の並ぶ面）はまだ無い。
  id: "kamaboko-north-block",
  alongTrack: "toyoko-1",
  fromM: 0,
  toM: KAMABOKO_FROM_M,
  lateralM: r2(east["toyoko-1"] - ROOF_WIDTH_M / 2),
  widthM: ROOF_WIDTH_M,
  heightM: KAMABOKO_EAVE_M,
  roof: "flat",
  note: "カマボコ屋根の北の平らな屋根の棟（1965年ごろの写真、1974–78年の航空写真）。壁はまだ無い。",
}, {
  // カマボコ屋根。線路と直角に軸を持つ円筒が線路の向きに並ぶ（1968年正月の空撮 ANN「東京ヘリ撮50年」
  // 5:56〜6:02、1965年ごろの写真）。継ぎ目は1974–78年の航空写真の屋根の明るさを1番線に沿って測った
  // 帯の北の端から12・22・32・43・53・63・74 m…112・122・133 m（首都高の影の所は読めない）で、
  // 間隔は約10.1 m。12〜133 m を12等分する。
  // 断面は1965年ごろの写真の東の妻で測った：筒の上がりは柱の間隔の約0.41倍、軒はホームの縁の手すりから
  // 柱の間隔の約0.72倍上、妻の幕（白い「目」の形）は軒から柱の間隔の約0.36倍垂れる。
  id: "kamaboko-roof",
  alongTrack: "toyoko-1",
  fromM: KAMABOKO_FROM_M,
  toM: KAMABOKO_TO_M,
  lateralM: r2(east["toyoko-1"] - ROOF_WIDTH_M / 2),
  widthM: ROOF_WIDTH_M,
  heightM: KAMABOKO_EAVE_M,
  roof: "transverse-vaults",
  vaults: { count: KAMABOKO_COUNT, riseM: r2(0.41 * KAMABOKO_PITCH_M), sagM: r2(0.36 * KAMABOKO_PITCH_M), screenColorHex: "#d9d6cc" },
  note: `カマボコ屋根。線路と直角の円筒${KAMABOKO_COUNT}本、間隔${KAMABOKO_PITCH_M} m（1974–78年の航空写真の継ぎ目）。断面と妻の幕は1965年ごろの写真の東の面から。`,
}];

const document = {
  schemaVersion: "0.1.0",
  id: "shibuya-toyoko-1969-osm",
  routeId: TERMINAL.routeId,
  routeDependency: {
    contract: "absolute-placement-v1",
    note: "線形（decks・tracks の points）は絶対座標で、玉電のrouteを引き直しても動かない。駅の4線は国鉄の貨物線（shibuya-jnr-1969-osm.json、OSMの線形）から東へ置き、本線は1961–69年の航空写真から読んだ直線。placement は高架の床の北の端の点で、source=osm-derived。玉電のrouteに依るのはレール面の高さだけ（国鉄の駅＝elevationFor(0) に +1.26 m）。",
  },
  licence: {
    licenceId: "ODbL-1.0",
    url: "https://www.openstreetmap.org/copyright",
    attribution: "© OpenStreetMap contributors",
    note: "この文書は OpenStreetMap データベースの派生データベース（駅の4線を、国鉄の貨物線の線形 shibuya-jnr-1969-osm.json から東へ置いているため）であり ODbL 1.0 に従う。本線の線形は国土地理院の1961–69年の航空写真から読み、OSM ではない。描画した画面は Produced Work で、表示のみでよい。",
    appliesTo: "この文書の全内容",
  },
  generatedBy: "content/tamaden-1969/scripts/build-context-rail-toyoko.mjs",
  // OSM の入力は直接は読まない。国鉄のファイルを通して、その元の OSM の取得（SHA-256）に依る。
  derivedFrom: { id: JNR.id, osmInputSha256: JNR.osmInputSha256 },
  assets: [{
    id: "shibuya-toyoko-1969",
    type: "context-rail",
    schema: "traced-lines-v2",
    name: "東急東横線 渋谷駅と南へ出る高架（1969）",
    reconstructionLevel: "REC-2",
    sourceIds: ["REF-GEO-OSM-RAILWAY-JNR-V1", "GEO-GSI-ORT-02", "GEO-GSI-GAZO1-01", "GEO-GSI-SINGLE-01"],
    eraValidFromDate: null,
    eraValidToDate: null,
    drivable: false,
    placement: makePlacement(deckPoints[0][0], deckPoints[0][1], 155, "osm-derived"),
    decks,
    tracks,
    sheds,
    provenance: {
      alignment: { basis: "aerial-trace+osm-derived", note: `駅の4線は国鉄の貨物線（東の線、OSM 2025年）の駅の中の直線に平行に、そこから東へ1974–78年の航空写真の屋根の帯に合わせて0番線 ${STATION_TRACKS[0].eastM}・1番線 ${STATION_TRACKS[1].eastM}・2番線 ${STATION_TRACKS[2].eastM}・3番線 ${STATION_TRACKS[3].eastM} m（間隔は東急100年史 3-6-2 の断面計画図 図3-6-5、屋根の幅を写真の36 mに合わせた縮尺。図の3番線と国鉄貨物線のあいだ12.1 mは写真より約5 m広く、OSMの貨物線が2020年の埼京線ホームの移設で東へ動いた見込みなので写真を正とした）。本線は1961–69年の航空写真（GEO-GSI-ORT-02）で線路の束が複線に細るところの中心を読んだ直線（(${MAIN_POINT.join(", ")}) を通り傾き ${MAIN_SLOPE}、約${(90 + Math.atan(MAIN_SLOPE) * 180 / Math.PI).toFixed(0)}°）。1974–78年の写真でも向きは同じで、位置は10〜15 m北に見えるが合わせ方の誤差の範囲。駅の直線と本線は半径${CURVE_R} mの円でつなぎ（${(turn * 180 / Math.PI).toFixed(1)}°曲がる、曲がりはじめは z 約${r2(ref.find((p) => p.s >= curveStart).z).toFixed(0)}、作者承認 2026-11-01）、4線は円の中は平行のまま進み、円を出た直線の上（円の終わりから直線${MERGE_TANGENT_M} m の先）で寄る：1・2番線が${MAIN_MERGE.lengthM} m でそのまま本線（間隔${MAIN_SPACING} m）になり、0・3番線は${SIDE_MERGE.lengthM} m で1・2番線へ寄る（分岐）。寄せ方はどれも逆向きの円2つのあいだに直線${MERGE_TANGENT_M} m をはさむ S 字（derived、2026-11-11）。駅の中心線は2026-11-11 から値で持つ（国鉄の線形の引き直しで動かさないため）。高架の跡の遊歩道「渋谷リバーストリート」（OSM）は曲がりが写真と合わないので使わない。` },
      railHeightM: { basis: "derived", note: `レール面は国鉄の駅より1.26 m高い ${RAIL_Y.toFixed(2)} m（断面計画図 図3-6-5）。世界の中（駅の南の端から約150 m）は平らに置く。代官山へ上る勾配と、世界の外で山手線をトラスで越える高さは扱わない。` },
      structure: { basis: "derived", note: "渋谷—代官山の高架は鉄筋コンクリート（1927年）。カマボコ屋根は未着手（作者：屋根は後で決める）。" },
      platforms: { basis: "drawing+aerial-trace", note: "ホーム4面の幅と並びは東急100年史 3-6-2 の断面計画図（図3-6-5、1961年の計画）、長さは1966年（GEO-GSI-SINGLE-01）・1974–78年（GEO-GSI-GAZO1-01）の写真の屋根の帯。ホームの北の端は線路の北の端（車止め）にそろえた。" },
    },
    note: "範囲は1969年版の世界の中だけ（東 x 372）。",
  }],
};

console.log(`曲がり ${(turn * 180 / Math.PI).toFixed(1)}° 円 ${curveStart.toFixed(1)}〜${curveEnd.toFixed(1)} m`);
console.log(reports.map((r) => `間隔 ${r.fromS.toFixed(0)}〜${r.toS.toFixed(0)} m → ${r.toY} m${r.lambda !== undefined ? `（λ ${r.lambda.toFixed(2)}）` : `（半径 ${r.radiusM.toFixed(0)} m）`}`).join("\n"));
for (const tr of tracks) {
  const k = polylineCurvature(tr.points, 10).map((c) => c.k);
  const right = Math.max(...k);
  const left = Math.min(...k);
  console.log(`${tr.id}：右の曲がりの最小半径 ${right > 1e-5 ? (1 / right).toFixed(0) : "∞"} m、左 ${left < -1e-5 ? (-1 / left).toFixed(0) : "∞"} m`);
}
console.log(`viaduct ${deckPoints.length}点 z ${deckPoints[0][1]}〜${deckPoints.at(-1)[1]} 幅${decks[0].widthM}m レール ${RAIL_REL}（標高 ${RAIL_Y.toFixed(2)}）`);
console.log(sheds[0].platforms.map((p) => `ホーム 横${p.lateralM} 幅${p.widthM}`).join(" / "));
console.log(tracks.map((t) => `${t.id} ${t.points.length}点 → ${t.points.at(-1).join(",")}`).join("\n"));
if (process.argv.includes("--write")) {
  writeFileSync(OUT, `${JSON.stringify(document, null, 1)}\n`);
  console.log(`wrote ${OUT}`);
}
