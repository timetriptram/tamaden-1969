// 併用軌道の停留場（安全地帯）と、その端の横断歩道（2026-10-28）。
//
// 形と付属物の正本は `reference/annotations/REF-RTE-SAFETY-ZONE-1969.json`。runtime はそこから値だけを
// 写した `data/world/safety-zone-1969.json` を読む（写真の出典と根拠の文は配信しない）。
// 1969年前後の写真（大橋（東急フォトミュージアム 品番02088000579）・Sassy 0112、三宿（東急フォトミュージアム 品番02088000796）、三軒茶屋（東急フォトミュージアム 品番02088000793）、駒沢（東急フォトミュージアム 品番02088000799））から読んだ：
//   - 島は上下線それぞれの線路の外側に1本ずつ、向かい合って同じ区間に並ぶ（三宿）。
//     三軒茶屋の本線だけは下り線にしか無い。
//   - 縁石で一段（約0.2 m）高い、人が2人並ぶ幅の細長い島。端は角ばって切れる。
//   - 列車が出ていく側の端に斜め縞の円柱（色は今の豊橋鉄道・東八町の黄黒）があり、それを台座にして停留場名の
//     縦長の白い板（縦書き）が立つ。板は線路の向きに面を向ける。
//   - 車と列車が近づく側の端には、台の上に青地・白の左下向き矢印の丸い標識（左側通行）。
//   - 島の一方の端の先に、道路を縁石から縁石まで横切るはしご型の横断歩道。軌道敷にも
//     塗ってある。
// 上通だけは別の形：近づく側の端に、頭に赤い箱の付いた細い縞の柱（stripedEndPost.ts）。名板は無い。
// 島は、その向きの電車の停止位置（safetyZoneLayout.ts。ふつうは停留場の距離程）を中心に置く。長さは2両連結を収める宣言値
// （三宿・玉電池尻・大橋は空中写真で測った端）。この3つは、入ってくる側の端に円柱・箱形の名板・赤い灯具がまとまって立つ（approachEndByStop。標識は三宿と玉電池尻だけ）。
//
// 形は距離程に沿って1 mごとに掃く（曲線でも線路から離れない）。同じ材質の部品は
// 停留場をまたいで1つのmeshにまとめる。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import safetyZoneDocument from "../data/world/safety-zone-1969.json" with { type: "json" };
import { axisKerbsAt } from "./axisKerbs.ts";
import { drawAfterTrackTrace } from "./modernSightAids.ts";
import { crosswalkBarSpans, crossingsFor } from "./roadMarkings1969.ts";
import { islandInnerSetback, islandSpanFor, islandWidthFor, nameBoardEndsFor } from "./safetyZoneLayout.ts";
import { stripedEndPost, type StripedPost } from "./stripedEndPost.ts";
import { SPINE_LENGTH, trackCentreSpacing_m, elevationFor, routeX, routeZ } from "./tamadenRoute.ts";
import { RAIL_TOP_Y, embeddedSurfaceOffsetM } from "./trackGeometry.ts";

const doc = safetyZoneDocument;
const ISLAND = {
  lengthM: doc.safetyZone.lengthM.value,
  topM: doc.safetyZone.topAboveRoadM.value,
  clearanceM: doc.safetyZone.clearanceFromBodyM.value,
  kerbM: doc.safetyZone.kerbWidthM,
};
/**
 * 島の底。島は併用軌道の舗装の外側のすり付け（道路の横断勾配）に掛かり、道路側では
 * 路面がレール面より最大約0.2 m低い。そこで底が浮いて隙間が見えないよう、すり付けの
 * 下端より深くまで埋める。
 */
const ISLAND_BOTTOM_M = -0.35;
type IslandPole = { fromDepartEnd_m: number; lowerDiameterM: number; upperDiameterM: number; stepAboveRoadM: number; topAboveRoadM: number };
/** 横断歩道の塗りの厚み（路面からの持ち上げ）。 */
const PAINT_LIFT_M = 0.012;
/** 塗りを路面に沿わせるための細かさ（横・距離程）。 */
const PAINT_CELL_M = 0.5;
/** 大橋では、横断歩道と停止線が車庫の引込線の舗装の縁（すり付け）をまたぐので、細かく割って折れを目立たせない。 */
const PAINT_CELL_BY_STOP_M: Readonly<Record<string, number>> = { ohashi: 0.2 };
/** 島の天端の平板（Sassy 0103）：30 cm角、横の目地は通り、縦の目地は列ごとに半枚ずれる。 */
const ISLAND_SLAB_M = 0.3;
const GAUGE_HALF_M = 0.686;

export const SAFETY_ZONE_SOURCE_ID = doc.id;

type Stop = Readonly<{ id: string; name: string; distance: number }>;

function frameAt(distance: number) {
  const d = Math.max(0, Math.min(SPINE_LENGTH, distance));
  const a = Math.max(0, d - 2);
  const b = Math.min(SPINE_LENGTH, d + 2);
  const tangent = new THREE.Vector3(routeX(b) - routeX(a), 0, routeZ(b) - routeZ(a)).normalize();
  // worldPoint と同じ向き：正の lateral は距離程の増える向きの左。
  const normal = new THREE.Vector3(tangent.z, 0, -tangent.x);
  const centre = new THREE.Vector3(routeX(d), elevationFor(d), routeZ(d));
  return { centre, tangent, normal };
}

function pointAt(distance: number, lateral: number, height: number) {
  const { centre, normal } = frameAt(distance);
  return centre.addScaledVector(normal, lateral).add(new THREE.Vector3(0, height, 0));
}

/**
 * 距離程 [from, to]、横 [latA, latB]、高さ [bottom, top] の角柱を、1 mごとに掃いて作る。
 * 横は、from の端から to の端へまっすぐ変わる組 [始め, 終わり] でも渡せる（縁が斜めの所）。
 */
type Lateral = number | readonly [start: number, end: number];
function sweptPrism(from: number, to: number, latA: Lateral, latB: Lateral, bottom: number, top: number, uvOriginLatM = 0) {
  const steps = Math.max(1, Math.ceil(to - from));
  const rings: THREE.Vector3[][] = [];
  const latAt = (lat: Lateral, i: number) => (typeof lat === "number" ? lat : lat[0] + ((lat[1] - lat[0]) * i) / steps);
  for (let i = 0; i <= steps; i += 1) {
    const d = from + ((to - from) * i) / steps;
    const [a, b] = [latAt(latA, i), latAt(latB, i)];
    rings.push([pointAt(d, a, bottom), pointAt(d, a, top), pointAt(d, b, top), pointAt(d, b, bottom)]);
  }
  const out: number[] = [];
  const uv: number[] = [];
  // uv はメートル（横位置、距離程）。天端の平板の目地を島に沿わせるため。
  const at = new Map<THREE.Vector3, [number, number]>();
  for (let i = 0; i <= steps; i += 1) {
    const d = from + ((to - from) * i) / steps;
    rings[i].forEach((p, k) => at.set(p, [latAt(k < 2 ? latA : latB, i) - uvOriginLatM, d]));
  }
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    for (const p of [a, b, c, a, c, d]) uv.push(...(at.get(p) ?? [0, 0]));
  };
  // 外向きの面になるよう、横の向き（latA<latB か）で巻き方を合わせる。
  const flip = latAt(latA, 0) > latAt(latB, 0);
  const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => (flip ? quad(a, d, c, b) : quad(a, b, c, d));
  for (let i = 0; i < steps; i += 1) {
    const p = rings[i];
    const q = rings[i + 1];
    face(p[0], q[0], q[1], p[1]); // latA側の側面
    face(p[1], q[1], q[2], p[2]); // 天端
    face(p[2], q[2], q[3], p[3]); // latB側の側面
  }
  const s = rings[0];
  const e = rings[steps];
  face(s[0], s[1], s[2], s[3]);
  face(e[3], e[2], e[1], e[0]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 路面に貼る四角（距離程 [d0, d1] × 横 [l0, l1]）。
 *
 * 道路は平らではない。併用軌道の舗装はレール面の高さだが、その外は道路の横断勾配で
 * 縁石へ向かって約0.2 m下がる。軌道中心の高さで水平に貼ると、外側の車線で塗りが
 * 最大36 cm浮いていた（2026-10-29 実測）。そこで cellM ごとに割り、各点を
 * 舗装の横断形（embeddedSurfaceOffsetM）の高さへ置き、各点の (距離程, 横位置) を
 * `routeDL` に残す。街路が読めたら、描いている路面の高さへ載せ直す（roadPaintDrape.ts、
 * 呼ぶのは TrainSimulator）。
 */
function paintQuad(d0: number, d1: number, l0: number, l1: number, cellM: number) {
  return paintPatch([[d0, l0], [d0, l1], [d1, l1], [d1, l0]], cellM);
}

/** 斜めの四角でも貼れる paintQuad。角は [距離程, 横] を周りの順に。 */
type PaintPoint = readonly [distanceM: number, lateralM: number];
function paintPatch([c00, c01, c11, c10]: readonly [PaintPoint, PaintPoint, PaintPoint, PaintPoint], cellM: number) {
  const span = (p: PaintPoint, q: PaintPoint) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  const nd = Math.max(1, Math.ceil(Math.max(span(c00, c10), span(c01, c11)) / cellM));
  const nl = Math.max(1, Math.ceil(Math.max(span(c00, c01), span(c10, c11)) / cellM));
  const grid: Array<{ p: THREE.Vector3; d: number; l: number }> = [];
  for (let i = 0; i <= nd; i += 1) {
    for (let j = 0; j <= nl; j += 1) {
      const [s, t] = [i / nd, j / nl];
      const mix = (k: 0 | 1) => (c00[k] * (1 - t) + c01[k] * t) * (1 - s) + (c10[k] * (1 - t) + c11[k] * t) * s;
      const [d, l] = [mix(0), mix(1)];
      grid.push({ p: pointAt(d, l, paintHeight(l)), d, l });
    }
  }
  const index = (i: number, j: number) => i * (nl + 1) + j;
  // 上を向く巻き方にする。
  const a = grid[index(0, 0)].p;
  const b = grid[index(0, 1)].p;
  const c = grid[index(1, 1)].p;
  const up = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).y > 0;
  const position: number[] = [];
  const routeDL: number[] = [];
  const push = (k: number) => {
    const { p, d, l } = grid[k];
    position.push(p.x, p.y, p.z);
    routeDL.push(d, l);
  };
  for (let i = 0; i < nd; i += 1) {
    for (let j = 0; j < nl; j += 1) {
      const [q00, q01, q11, q10] = [index(i, j), index(i, j + 1), index(i + 1, j + 1), index(i + 1, j)];
      (up ? [q00, q01, q11, q00, q11, q10] : [q00, q11, q01, q00, q10, q11]).forEach(push);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geometry.setAttribute("routeDL", new THREE.Float32BufferAttribute(routeDL, 2));
  return geometry;
}

/**
 * 島の手前で車を外へよける、導流の標示（上通）。外側の太い線は、島の車道の側の角から軌道の敷石の縁へ寄っていき、
 * そこから敷石の縁へ斜めの線が並ぶ向きもある。距離は島の端から手前（近づく車の方）へ、横は軌道の中心から外へ。
 */
type ApproachHatch = {
  line: { widthM: number; nearM: number; nearOuterM: number; farM: number; farOuterM: number };
  bars?: { innerM: number; widthM: number; firstM: number; spacingM: number; leanM: number };
};
function approachHatch({ line, bars }: ApproachHatch, islandEnd: number, side: number, cellM: number) {
  const at = (before: number, lateral: number): PaintPoint => [islandEnd - side * before, side * lateral];
  const outer = (before: number) => line.nearOuterM + ((line.farOuterM - line.nearOuterM) * (before - line.nearM)) / (line.farM - line.nearM);
  const inner = (before: number) => outer(before) - line.widthM;
  const patches = [paintPatch([at(line.nearM, inner(line.nearM)), at(line.nearM, outer(line.nearM)), at(line.farM, outer(line.farM)), at(line.farM, inner(line.farM))], cellM)];
  if (bars) {
    const widest = inner(line.nearM) - bars.innerM;
    for (let bar = bars.firstM; bar + bars.widthM < line.farM; bar += bars.spacingM) {
      // 斜めの線は、敷石の側の端ほど島から遠い。
      const end = bar + (bars.leanM * (inner(bar) - bars.innerM)) / widest;
      patches.push(paintPatch([at(bar, inner(bar)), at(bar + bars.widthM, inner(bar + bars.widthM)), at(end + bars.widthM, bars.innerM), at(end, bars.innerM)], cellM));
    }
  }
  return patches;
}

/** 横位置 l の舗装の面から PAINT_LIFT_M 上（線形の高さから）。 */
function paintHeight(lateralM: number) {
  return RAIL_TOP_Y + embeddedSurfaceOffsetM(lateralM, trackCentreSpacing_m) + PAINT_LIFT_M;
}

/** 横 [from, to] から、レールの所（±0.1 m）を抜いた区間の並び。 */
function spansAvoidingRails(from: number, to: number) {
  const rails = [-1, 1].flatMap((track) => [-1, 1].map((rail) => (track * trackCentreSpacing_m) / 2 + rail * GAUGE_HALF_M)).sort((a, b) => a - b);
  const spans: Array<[number, number]> = [];
  let start = from;
  for (const rail of rails) {
    if (rail - 0.1 <= start || rail + 0.1 >= to) continue;
    spans.push([start, rail - 0.1]);
    start = rail + 0.1;
  }
  spans.push([start, to]);
  return spans.filter(([a, b]) => b - a > 0.05);
}

function placed(geometry: THREE.BufferGeometry, position: THREE.Vector3, along?: THREE.Vector3) {
  const matrix = new THREE.Matrix4();
  if (along) {
    const z = along.clone().normalize();
    const x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), z).normalize();
    const y = new THREE.Vector3().crossVectors(z, x);
    matrix.makeBasis(x, y, z);
  }
  matrix.setPosition(position);
  return geometry.applyMatrix4(matrix);
}

function canvasTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void, repeat?: [number, number]) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...repeat);
  }
  return texture;
}

/**
 * 斜め縞（円柱に巻く）。模様は1969年の東急フォトミュージアム 品番02088000793の円柱を測った：縞は外から見て左上から
 * 右下へ下がる「＼」向きで、水平から約70°と急。黒と明るい縞は同じ幅で、周りに約9組
 * （縞1本の幅は約0.1 m）。1組が円柱の高さでちょうど1周期ずれる45°の帯を、周りに9回・
 * 縦に1回繰り返すと、径0.55 m・高さ0.55 mの円柱で約71°になる。
 * 色は白黒写真では決まらないので、今の路面電車で島の端に斜め縞の台がある豊橋鉄道・
 * 東八町の黄黒を写真で測って使う（2026-10-28 作者指示「縞のカラー写真を探してその色に」）。
 */
const STRIPE_COLOURS = doc.furniture.endBollard.colours;
function stripeTexture() {
  return canvasTexture(128, 128, (c) => {
    c.fillStyle = STRIPE_COLOURS.light;
    c.fillRect(0, 0, 128, 128);
    c.fillStyle = STRIPE_COLOURS.dark;
    // 1枚の中で縞1組。繰り返しても継ぎ目が合うよう、「＼」向きの45°の帯を3本ずらして描く
    // （canvas の上が円柱の上、左右は外から見た左右）。
    for (const offset of [-128, 0, 128]) {
      c.beginPath();
      c.moveTo(offset, 0);
      c.lineTo(offset + 64, 0);
      c.lineTo(offset + 192, 128);
      c.lineTo(offset + 128, 128);
      c.closePath();
      c.fill();
    }
  }, [doc.furniture.endBollard.stripePairsAround, 1]);
}

/** 青地に白の左下向き矢印（左側通行の指示）。 */
function keepLeftTexture() {
  return canvasTexture(256, 256, (c) => {
    c.fillStyle = "#f2f0ea";
    c.beginPath();
    c.arc(128, 128, 127, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#1d4f9c";
    c.beginPath();
    c.arc(128, 128, 118, 0, Math.PI * 2);
    c.fill();
    c.translate(128, 128);
    c.rotate(Math.PI / 4); // 下向きの矢印を時計回りに45°回して左下へ
    c.fillStyle = "#f6f4ee";
    c.fillRect(-16, -70, 32, 92);
    c.beginPath();
    c.moveTo(-46, 20);
    c.lineTo(46, 20);
    c.lineTo(0, 78);
    c.closePath();
    c.fill();
  });
}

/**
 * 停留場名の縦書きの板（白地に黒）。
 *
 * 字形は1969年の東急フォトミュージアム 品番02088000793（「三軒茶屋」）に合わせる：筆で書いた楷書寄りの字で、線の
 * 太さはほぼ一定。手元の書体を並べて比べ、教科書体系の Klee One SemiBold（OFL）が
 * 最も近かった。配る画面に同じ書体があるとは限らないので、停留場名に要る字だけ輪郭を
 * 取り出して埋め込んである（scripts/build-stop-name-glyphs.py）。
 * 配置と太さも0793から（板の画素34×164を測った）：字は板の高さの5%〜70%に並び（4字で
 * 送りは板幅の約0.78）、字面の幅は板幅の約0.6〜0.7（em を板幅の0.75にすると軒・屋の幅が
 * 合う）。線は Klee One SemiBold より少し太く、輪郭に0.04 emの縁を足す（写真の解像度へ
 * ぼかして比べ、+0.03〜0.05 emの間。2026-10-28 作者指示「少し太い書体に」）。
 * 字の並べ方は字数ごとに測った（字の中心の、板の上端からの高さの比と、em の板幅の比）：
 *   - 4字：東急フォトミュージアム 品番02088000793「三軒茶屋」。字は高さの5%〜70%に詰めて並び、送りは高さの0.1625。
 *   - 2字：博物館の運転台の窓の壁画「大橋」（2026-10-28 作者指示「大橋のバランスは博物館の
 *     青白の図をフォロー」）。壁画の名板の面を幅で測ると、「大」の中心は上端から幅の約0.65、
 *     「橋」は約2.75、字面の幅は板幅の約0.55。これを幅:高さ＝1:4.8の板へ移して、中心は
 *     高さの13.5%と57%、em は板幅の0.62。Sassy 0112の大橋の板（右半分が写る）では2字が
 *     上寄りに詰まって見えるが、作者判断で壁画を採った。
 */
const NAME_BLOCK = { strokeEm: 0.04 };
type NameLayout = { firstCentre: number; pitch: number; emOfWidth: number };
const NAME_LAYOUT: Record<number, NameLayout> = {
  2: { firstCentre: 0.135, pitch: 0.435, emOfWidth: 0.62 },
  4: { firstCentre: 0.05 + 0.1625 / 2, pitch: 0.1625, emOfWidth: 0.75 },
};
/** 字数の測った例が無いとき（3字・5字以上）は、2字と4字の間を字数で比例させる。 */
function nameLayout(count: number) {
  if (NAME_LAYOUT[count]) return NAME_LAYOUT[count];
  const t = Math.max(0, Math.min(1.5, (count - 2) / 2));
  const lerp = (key: "firstCentre" | "pitch" | "emOfWidth") => NAME_LAYOUT[2][key] + (NAME_LAYOUT[4][key] - NAME_LAYOUT[2][key]) * t;
  return { firstCentre: lerp("firstCentre"), pitch: lerp("pitch"), emOfWidth: lerp("emOfWidth") };
}
/**
 * 円柱と名板を写真で測った停留場（`furniture.endFurnitureByStop`）。書いていない停留場は共通の値。
 * 名板は箱形で、灯具・島の端の円い台・線路の側の面の字は、写真で見えた端にだけ書く。
 */
type EndFurniture = {
  nameBox: { widthM: number; heightM: number; postAboveBollardM: number; letteredTrackFace?: boolean; letterColour?: string };
  lamp?: { diameterM: number; heightM: number; colour: string };
  roundBase?: { diameterM: number; topAboveRoadM: number };
};
type MeasuredEnds = { bollard: { diameterM: number; heightM: number } } & Readonly<Record<"approach" | "depart", EndFurniture>>;
const endFurnitureByStop = doc.furniture.endFurnitureByStop as Readonly<Record<string, MeasuredEnds | undefined>>;

type StopNameGlyphs = { unitsPerEm: number; ascent: number; glyphs: Record<string, { advance: number; d: string }> };
// 字形（32 KB）は最初のバンドルに入れず、後から読んで板に描く。読み終わるまで板は白い。
let glyphsPromise: Promise<StopNameGlyphs> | null = null;
const loadStopNameGlyphs = () => (glyphsPromise ??= import("../assets/fonts/stop-name-glyphs-klee-one-semibold.json").then((module) => module.default as StopNameGlyphs));

/**
 * 名板の面のまわりの、軽くかすれた細い線。辺ごとに太さは1つで、濃さ（0〜1）だけが等間隔の点のあいだでなだらかに変わる。
 * 左右の辺は上から下、上下の辺は左から右（その面に向かって見た向き）。
 */
type FadedLine = { widthM: number; strength: readonly number[] };
type FadedFrame = { left: FadedLine; right: FadedLine; top: FadedLine; bottom: FadedLine };

function drawFadedFrame(c: CanvasRenderingContext2D, frame: FadedFrame, colour: string, width: number, height: number, faceWidthM: number) {
  c.fillStyle = colour;
  for (const edge of ["left", "right", "top", "bottom"] as const) {
    const { widthM, strength } = frame[edge];
    const line = (widthM / faceWidthM) * width;
    const upright = edge === "left" || edge === "right";
    const length = upright ? height : width;
    for (let i = 0; i < length; i += 1) {
      const t = (i / (length - 1)) * (strength.length - 1);
      const k = Math.min(Math.floor(t), strength.length - 2);
      c.globalAlpha = strength[k] + (strength[k + 1] - strength[k]) * (t - k);
      if (upright) c.fillRect(edge === "left" ? 0 : width - line, i, line, 1);
      else c.fillRect(i, edge === "top" ? 0 : height - line, 1, line);
    }
  }
  c.globalAlpha = 1;
}

function nameBoardTexture(name: string, face: { widthM: number; heightM: number; layout?: NameLayout; letterColour?: string } = doc.furniture.nameBoard, frame?: { lines: FadedFrame; colour: string }) {
  const width = 192;
  const height = Math.round((width * face.heightM) / face.widthM);
  const blank = (c: CanvasRenderingContext2D) => {
    c.fillStyle = "#efede6";
    c.fillRect(0, 0, width, height);
    if (frame) drawFadedFrame(c, frame.lines, frame.colour, width, height, face.widthM);
  };
  const texture = canvasTexture(width, height, blank);
  void loadStopNameGlyphs().then((font) => {
    const c = (texture.image as HTMLCanvasElement).getContext("2d")!;
    blank(c);
    c.fillStyle = face.letterColour ?? "#1b1b19";
    const chars = [...name];
    const layout = face.layout ?? nameLayout(chars.length);
    const scale = (layout.emOfWidth * width) / font.unitsPerEm;
    // 漢字の字面の枠（em）はベースラインの下0.12 emから上0.88 em。その中心を字の位置に合わせる。
    const emCentreY = font.ascent - font.unitsPerEm * 0.38;
    chars.forEach((char, i) => {
      const glyph = font.glyphs[char];
      if (!glyph) throw new Error(`停留場名の字「${char}」の字形が無い。scripts/build-stop-name-glyphs.py を回し直す`);
      c.save();
      c.translate(width / 2, (layout.firstCentre + layout.pitch * i) * height);
      c.scale(scale, scale);
      c.translate(-glyph.advance / 2, -emCentreY);
      const path = new Path2D(glyph.d);
      c.fill(path);
      c.strokeStyle = c.fillStyle;
      c.lineJoin = "round";
      c.lineWidth = NAME_BLOCK.strokeEm * font.unitsPerEm;
      c.stroke(path);
      c.restore();
    });
    texture.needsUpdate = true;
  });
  return texture;
}

/**
 * 近づく側の端に、行灯の形の名板が立つ停留場（`furniture.approachEndByStop`）。島の端から順に、
 * 台の無い柱の左下向き矢印の標識（三宿。大橋には無い）、縞の円柱、その上の細い柱と箱形の名板、箱の上の赤い灯具。
 * 根元はコンクリートの低い盛り。寸法と根拠は REF の同じ項。
 */
type ApproachEnd = {
  /** 書いていない停留場は、標識が無い。 */
  sign?: { fromIslandEndM: number; centreAboveRailM: number; diameterM: number };
  /** `baseAboveRailM` は盛りの裾の高さ（省くと島の天端）。`coversIslandEndM` は、縁石と平板を盛りの下に隠す長さ。`on` は盛りのある島の向き（省くと両方）。 */
  mound: { fromIslandEndM: number; lengthM: number; heightM: number; widthM?: number; baseAboveRailM?: number; coversIslandEndM?: number; on?: string[] };
  bollard: { fromIslandEndM: number; diameterM: number; heightM: number; stripeLean: { down: string; up: string } };
  nameBox: { widthM: number; depthM: number; heightM: number; postAboveBollardM: number; layout: NameLayout; letterColour?: string; frame?: { colour: string; outer: FadedFrame; inner: FadedFrame }; postColour?: string };
  lamp: { diameterM: number; heightM: number; colour: string };
};
/** 天端の平板の目地。書いていない停留場は半枚ずつずれる並び、"grid" は縦横とも通る並び。 */
const slabJointByStop = doc.safetyZone.slabJointByStop as Readonly<Record<string, string>>;
const stripedPostByStop = doc.furniture.stripedPostByStop as unknown as Readonly<Record<string, StripedPost | undefined>>;
const approachHatchByStop = doc.furniture.approachHatchByStop as unknown as Readonly<Record<string, Partial<Record<"down" | "up", ApproachHatch>> | undefined>>;
const approachEndByStop = ((doc.furniture as { approachEndByStop?: unknown }).approachEndByStop ?? {}) as Readonly<Record<string, ApproachEnd>>;

/** 同じ色の灯と柱は、材質を1つにする（まとめて描けるように）。 */
const plainMaterials = new Map<string, THREE.MeshStandardMaterial>();
function sharedPlainMaterial(color: string, roughness: number) {
  const key = `${color}|${roughness}`;
  if (!plainMaterials.has(key)) plainMaterials.set(key, new THREE.MeshStandardMaterial({ color, roughness }));
  return plainMaterials.get(key)!;
}

/** `at(m, h)` は、近づく側の端から m 内側、レール面から h の、島の中央の点。`outward` は近づく車の方を向く。 */
function approachEndParts(end: ApproachEnd, name: string, direction: "down" | "up", at: (fromEndM: number, heightM: number) => THREE.Vector3, outward: THREE.Vector3, islandWidthM: number) {
  const { sign, mound, bollard, nameBox, lamp } = end;
  const pole = (radius: number, from: number, to: number, fromEndM: number) =>
    placed(new THREE.CylinderGeometry(radius, radius, to - from, 16), at(fromEndM, (from + to) / 2));
  const bollardTop = ISLAND.topM + bollard.heightM;
  const boxBottom = bollardTop + nameBox.postAboveBollardM;
  const boxTop = boxBottom + nameBox.heightM;

  const stripes = new THREE.CylinderGeometry(bollard.diameterM / 2, bollard.diameterM / 2, bollard.heightM, 32);
  if (bollard.stripeLean[direction] === "/") {
    const uv = stripes.getAttribute("uv");
    for (let i = 0; i < uv.count; i += 1) uv.setX(i, 1 - uv.getX(i));
  }
  const approachSignParts = (spec: NonNullable<ApproachEnd["sign"]>) => {
    const centre = at(spec.fromIslandEndM, spec.centreAboveRailM).addScaledVector(outward, 0.05);
    return {
      post: pole(0.033, ISLAND.topM, spec.centreAboveRailM, spec.fromIslandEndM),
      face: placed(new THREE.CircleGeometry(spec.diameterM / 2, 32), centre.clone().addScaledVector(outward, 0.006), outward),
      back: placed(new THREE.CircleGeometry(spec.diameterM / 2 + 0.01, 32), centre, outward.clone().negate()),
    };
  };
  const heap = new THREE.SphereGeometry(1, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale((mound.widthM ?? islandWidthM) / 2, mound.heightM, mound.lengthM / 2);
  const { frame } = nameBox;
  const nameFace = (lines?: FadedFrame) =>
    new THREE.MeshStandardMaterial({ color: NAME_BOX_WHITE, map: nameBoardTexture(name, nameBox, frame && lines && { lines, colour: frame.colour }), roughness: 0.7 });
  // 外側は車が近づいてくる側、内側は客が待つ側の面。
  const outerFace = nameFace(frame?.outer);
  const innerFace = frame ? nameFace(frame.inner) : outerFace;
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(nameBox.widthM, nameBox.heightM, nameBox.depthM),
    [NAME_BOX_SIDE, NAME_BOX_SIDE, NAME_BOX_SIDE, NAME_BOX_SIDE, outerFace, innerFace],
  );
  box.position.copy(at(bollard.fromIslandEndM, (boxBottom + boxTop) / 2));
  const x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), outward).normalize();
  box.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(outward, x), outward));
  const lampMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(lamp.diameterM / 2, lamp.diameterM / 2, lamp.heightM, 20),
    sharedPlainMaterial(lamp.colour, 0.45),
  );
  lampMesh.position.copy(at(bollard.fromIslandEndM, boxTop + lamp.heightM / 2));
  const boxPost = pole(0.04, bollardTop, boxBottom, bollard.fromIslandEndM);
  return {
    bollard: placed(stripes, at(bollard.fromIslandEndM, ISLAND.topM + bollard.heightM / 2)),
    mound: !mound.on || mound.on.includes(direction) ? placed(heap, at(mound.fromIslandEndM, mound.baseAboveRailM ?? ISLAND.topM - 0.012), outward) : null,
    posts: nameBox.postColour ? [] : [boxPost],
    sign: sign && approachSignParts(sign),
    paintedPost: nameBox.postColour ? new THREE.Mesh(boxPost, sharedPlainMaterial(nameBox.postColour, 0.6)) : null,
    box,
    lamp: lampMesh,
  };
}

/**
 * すべての停留場（渋谷を除く）の安全地帯・付属物・横断歩道を作る。
 * `bodyHalfWidthM` は車体の最大半幅で、島の内側の縁はそこから clearance だけ離す。
 * `parts` が "islands" なら島と付属物（両方の版で共有し、2025年版でも不透明で残す）、
 * "paint" なら横断歩道と停止線（1969年の路面に塗る物なので1969年版だけ）。
 */
export function createSafetyZones(stops: readonly Stop[], bodyHalfWidthM: number, which: "islands" | "paint") {
  const group = new THREE.Group();
  group.name = which === "islands" ? "safety-zones-1969" : "stop-road-paint-1969";
  group.userData = { partClass: "historical-stop", reconstructionLevel: doc.reconstructionLevel, sourceIds: [doc.id] };

  const parts: Record<"surface" | "surfaceGrid" | "kerb" | "paint" | "bollard" | "metal" | "boardPost" | "signBack" | "keepLeft", THREE.BufferGeometry[]> = {
    surface: [], surfaceGrid: [], kerb: [], paint: [], bollard: [], metal: [], boardPost: [], signBack: [], keepLeft: [],
  };
  const inner = trackCentreSpacing_m / 2 + bodyHalfWidthM + ISLAND.clearanceM;
  const furniture = doc.furniture;
  const crosswalk = doc.crosswalk;
  const safetyZonesByStop = doc.safetyZonesByStop as Record<string, string[]>;
  const boards: THREE.Mesh[] = [];

  for (const stop of stops) {
    if (stop.distance <= 0) continue;
    // 停留場の距離程そのものを、交差点の口に接する横断歩道から決めてある（大橋は島のあいだの横断歩道の中心）。
    const islands = which === "islands" ? safetyZonesByStop[stop.id] ?? safetyZonesByStop.default : [];
    const boardMaterial = islands.length && !stripedPostByStop[stop.id] && !approachEndByStop[stop.id] && !endFurnitureByStop[stop.id] ? new THREE.MeshStandardMaterial({ map: nameBoardTexture(stop.name), roughness: 0.7 }) : null!;
    for (const direction of islands) {
      // 下り（三軒茶屋方面）は正の側、上りは負の側。どちらも島は線路の外側。
      const side = direction === "down" ? 1 : -1;
      // 島は、その向きの電車の停止位置を中心に置く（大橋は向きごとに前後にずれる、safetyZoneLayout.ts）。
      const { from, to } = islandSpanFor(stop, side);
      const measured = endFurnitureByStop[stop.id];
      // 端が円い台の島は、まっすぐな縁石を台の中心から始める。
      const noseFor = (end: "approach" | "depart") => (measured?.[end].roundBase?.diameterM ?? 0) / 2;
      const islandWidthM = islandWidthFor(stop);
      const outer = inner + islandWidthM;
      const latOut = side * outer;
      const kerbOut = side * (outer - ISLAND.kerbM);
      const slabs = slabJointByStop[stop.id] === "grid" ? parts.surfaceGrid : parts.surface;
      const slabOrigin = slabs === parts.surfaceGrid ? kerbOut : 0;
      // 盛りが島の端を覆う所では、縁石と平板を盛りの下から始める。
      const mound = approachEndByStop[stop.id]?.mound;
      const hidden = mound && (mound.on?.includes(direction) ?? true) ? mound.coversIslandEndM ?? 0 : 0;
      const approachCut = Math.max(hidden, noseFor("approach"));
      const [bodyFrom, bodyTo] = side > 0 ? [from + approachCut, to - noseFor("depart")] : [from + noseFor("depart"), to - approachCut];
      const setbacks = islandInnerSetback(stop, side).map(([d, setback]) => [Math.max(bodyFrom, Math.min(bodyTo, d)), setback] as const);
      for (let i = 0; i + 1 < setbacks.length; i += 1) {
        const [d0, s0] = setbacks[i];
        const [d1, s1] = setbacks[i + 1];
        const latIn = [side * (inner + s0), side * (inner + s1)] as const;
        const kerbIn = [side * (inner + s0 + ISLAND.kerbM), side * (inner + s1 + ISLAND.kerbM)] as const;
        parts.kerb.push(sweptPrism(d0, d1, latIn, kerbIn, ISLAND_BOTTOM_M, ISLAND.topM));
        slabs.push(sweptPrism(d0, d1, kerbIn, kerbOut, ISLAND_BOTTOM_M, ISLAND.topM - 0.012, slabOrigin));
      }
      parts.kerb.push(sweptPrism(bodyFrom, bodyTo, kerbOut, latOut, ISLAND_BOTTOM_M, ISLAND.topM));

      const middle = side * (inner + islandWidthM / 2);
      // 車と列車が近づく側の端（下りは距離程の小さい方）と、出ていく側の端。
      const approachEnd = side > 0 ? from : to;
      const striped = stripedPostByStop[stop.id];
      if (striped) {
        boards.push(...stripedEndPost(
          striped, side > 0 ? "down" : "up",
          (fromEndM, aboveIslandM, outerM = 0) => pointAt(approachEnd + side * fromEndM, middle + side * outerM, ISLAND.topM + aboveIslandM),
          frameAt(approachEnd).tangent.clone().multiplyScalar(-side),
        ).map((mesh) => Object.assign(mesh, { castShadow: true, receiveShadow: true })));
        continue;
      }
      const lantern = approachEndByStop[stop.id];
      if (lantern) {
        const end = approachEndParts(
          lantern, stop.name, side > 0 ? "down" : "up",
          (fromEndM, heightM) => pointAt(approachEnd + side * fromEndM, middle, heightM),
          frameAt(approachEnd).tangent.clone().multiplyScalar(-side), islandWidthM,
        );
        parts.bollard.push(end.bollard);
        if (end.mound) parts.kerb.push(end.mound);
        parts.boardPost.push(...end.posts);
        if (end.sign) {
          parts.boardPost.push(end.sign.post);
          parts.keepLeft.push(end.sign.face);
          parts.signBack.push(end.sign.back);
        }
        end.box.name = `safety-zone-name-board-${stop.id}-${direction}`;
        end.lamp.name = `safety-zone-name-lamp-${stop.id}-${direction}`;
        if (end.paintedPost) end.paintedPost.name = `safety-zone-name-post-${stop.id}-${direction}`;
        for (const mesh of [end.box, end.lamp, end.paintedPost]) {
          if (!mesh) continue;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          boards.push(mesh);
        }
        continue;
      }
      const departEnd = side > 0 ? to : from;
      const inward = side > 0 ? 1 : -1; // 端から島の内側へ向かう距離程の向き（近づく側の端から）
      // 出ていく側の端：黒白の斜め縞の円柱を台座に、短い柱の上に停留場名の縦長の板
      // （東急フォトミュージアム 品番02088000793の三軒茶屋。0112の大橋も島の端に「大橋」の板と縞、博物館の壁画も同じ形）。
      const bollard = measured?.bollard ?? furniture.endBollard;
      // 大橋は、2つの島とも横断歩道の側の端（入ってくる側）に円柱と名板が立つ（Sassy 0114・0112）。
      // 三軒茶屋は両端に立つ（東急フォトミュージアム 品番02088000793）。
      const boardEnds = nameBoardEndsFor(stop);
      for (const end of boardEnds) {
        const own = measured?.[end];
        const board = own?.nameBox ?? furniture.nameBoard;
        const fromEndM = own?.roundBase ? own.roundBase.diameterM / 2 : bollard.diameterM / 2 + 0.1;
        const boardDistance = end === "approach" ? approachEnd + inward * fromEndM : departEnd - inward * fromEndM;
        const boardFrame = frameAt(boardDistance);
        const baseTop = own?.roundBase?.topAboveRoadM ?? ISLAND.topM;
        if (own?.roundBase) {
          const radius = own.roundBase.diameterM / 2;
          parts.kerb.push(placed(
            new THREE.CylinderGeometry(radius, radius, baseTop - ISLAND_BOTTOM_M, 40),
            pointAt(boardDistance, middle, (baseTop + ISLAND_BOTTOM_M) / 2),
          ));
        }
        parts.bollard.push(placed(
          new THREE.CylinderGeometry(bollard.diameterM / 2, bollard.diameterM / 2, bollard.heightM, measured ? 32 : 24),
          pointAt(boardDistance, middle, baseTop + bollard.heightM / 2),
        ));
        const postBase = baseTop + bollard.heightM;
        const boardBottom = postBase + board.postAboveBollardM;
        const boardTop = boardBottom + board.heightM;
        // 柱は板の下端に差し込むところまで（0793）。板を貫くと面の前に柱が見える。
        const postTop = boardBottom + 0.04;
        // 柱は明るい色の鉄管で、標識の柱より太い（0793）。
        parts.boardPost.push(placed(new THREE.CylinderGeometry(0.045, 0.045, postTop - postBase, 12), pointAt(boardDistance, middle, (postBase + postTop) / 2)));
        const suffix = `${stop.id}-${direction}${end === boardEnds.at(-1) ? "" : `-${end}`}`;
        const face = own ? new THREE.MeshStandardMaterial({ color: NAME_BOX_WHITE, map: nameBoardTexture(stop.name, own.nameBox), roughness: 0.7 }) : boardMaterial;
        const plain = own ? NAME_BOX_SIDE : SIGN_BACK;
        // 箱の +x の面は、距離程の増える向きに立って左（正の側、下りの島の外側）。線路の側は、下りの島で −x、上りの島で +x。
        const track = own?.nameBox.letteredTrackFace ? face : plain;
        const boardMesh = new THREE.Mesh(
          new THREE.BoxGeometry(board.widthM, board.heightM, own ? board.widthM : 0.03),
          [side > 0 ? plain : track, side > 0 ? track : plain, plain, plain, face, face],
        );
        boardMesh.position.copy(pointAt(boardDistance, middle, (boardBottom + boardTop) / 2));
        // 板は線路の向きに面を向け、両面に名前（0793で線路に沿って見て正面）。
        const z = boardFrame.tangent.clone();
        const x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), z).normalize();
        boardMesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
        boardMesh.name = `safety-zone-name-board-${suffix}`;
        const meshes: THREE.Mesh[] = [boardMesh];
        if (own?.lamp) {
          const { lamp } = own;
          const lampMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(lamp.diameterM / 2, lamp.diameterM / 2, lamp.heightM, 20),
            sharedPlainMaterial(lamp.colour, 0.45),
          );
          lampMesh.position.copy(pointAt(boardDistance, middle, boardTop + lamp.heightM / 2));
          lampMesh.name = `safety-zone-name-lamp-${suffix}`;
          meshes.push(lampMesh);
        }
        for (const mesh of meshes) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          boards.push(mesh);
        }
      }

      // 島の中に立つ鉄の柱（三軒茶屋、東急フォトミュージアム 品番02088000793：南西の端の円柱と板のすぐ後ろ。
      // 途中で一段細くなる）。何の線を受けたかは写真で読めないので、線は付けない。
      const pole = (furniture.islandPoleByStop as Record<string, IslandPole | undefined>)[stop.id];
      if (pole) {
        const poleDistance = departEnd - inward * pole.fromDepartEnd_m;
        const section = (diameterM: number, bottom: number, top: number) => parts.metal.push(placed(
          new THREE.CylinderGeometry(diameterM / 2, diameterM / 2, top - bottom, 16),
          pointAt(poleDistance, middle, (bottom + top) / 2),
        ));
        section(pole.lowerDiameterM, ISLAND.topM, pole.stepAboveRoadM);
        section(pole.upperDiameterM, pole.stepAboveRoadM, pole.topAboveRoadM);
      }

      // 近づく側の端：コンクリートの台の上に柱を立て、左側通行の標識を近づく車へ向ける
      // （東急フォトミュージアム 品番02088000796の三宿、Commons の真中1969-05）。
      // 名板が近づく側の端に立つ停留場（大橋・三軒茶屋）には置かない：写真に標識が読めない（REF の nameBoardEndBasis）。
      if (!boardEnds.includes("approach")) {
      const sign = furniture.keepLeftSign;
      const base = sign.base;
      const signDistance = approachEnd + inward * (base.lengthM / 2 + 0.1);
      const signFrame = frameAt(signDistance);
      const facing = signFrame.tangent.clone().multiplyScalar(-inward);
      parts.kerb.push(placed(new THREE.BoxGeometry(base.widthM, base.heightM, base.lengthM), pointAt(signDistance, middle, ISLAND.topM + base.heightM / 2), signFrame.tangent));
      const signPostBase = ISLAND.topM + base.heightM;
      const postHeight = sign.centreHeightM - signPostBase;
      parts.metal.push(placed(new THREE.CylinderGeometry(0.035, 0.035, postHeight, 10), pointAt(signDistance, middle, signPostBase + postHeight / 2)));
      const signCentre = pointAt(signDistance, middle, sign.centreHeightM).addScaledVector(facing, 0.05);
      parts.keepLeft.push(placed(new THREE.CircleGeometry(sign.diameterM / 2, 32), signCentre.clone().addScaledVector(facing, 0.006), facing));
      parts.signBack.push(placed(new THREE.CircleGeometry(sign.diameterM / 2 + 0.01, 32), signCentre, facing.clone().negate()));
      }
    }

    // 横断歩道：島の一方の端の先、縁石から縁石まで。位置は区画線（roadMarkings1969.ts）と共有する。
    // 置かない停留場もある（三軒茶屋：東急フォトミュージアム 品番02088000793の島の端に横断歩道が無く、隣に交差点も無い）。
    // 玉電池尻には交差点の向こう側にもう1本あり、どちらも縁の線だけで横棒が無い（『よみがえる玉電』1968年2月、8ミリ）。
    if (which !== "paint") continue;
    const cellM = PAINT_CELL_BY_STOP_M[stop.id] ?? PAINT_CELL_M;
    for (const [direction, side] of [["down", 1], ["up", -1]] as const) {
      const hatch = approachHatchByStop[stop.id]?.[direction];
      if (!hatch) continue;
      const { from, to } = islandSpanFor(stop, side);
      parts.paint.push(...approachHatch(hatch, side > 0 ? from : to, side, cellM));
    }
    for (const { span: [near, far], bars, stopLines } of crossingsFor(stop)) {
      const kerbs = axisKerbsAt((near + far) / 2) ?? { leftM: 11, rightM: 11 };
      const left = kerbs.leftM - 0.3;
      const right = -(kerbs.rightM - 0.3);
      for (const [d0, d1] of [[near, near + crosswalk.edgeLineWidthM], [far - crosswalk.edgeLineWidthM, far]]) {
        for (const [l0, l1] of spansAvoidingRails(right, left)) parts.paint.push(paintQuad(d0, d1, l0, l1, cellM));
      }
      for (const bar of bars ? crosswalkBarSpans(stop, left, right) : []) {
        for (const [a, b] of spansAvoidingRails(...bar)) {
          parts.paint.push(paintQuad(near + crosswalk.edgeLineWidthM, far - crosswalk.edgeLineWidthM, a, b, cellM));
        }
      }

      // 停止線：横断歩道の島の側（Sassy 0115・0112。大橋は反対の側にも、0114）。近づく車線の縁石から道路の
      // 中央（軌道中心）まで。近づく側の軌道は横切り、レールの所だけ塗らない。
      for (const stopLine of stopLines) {
        for (const [l0, l1] of spansAvoidingRails(...stopLine.lateral)) {
          parts.paint.push(paintQuad(stopLine.from, stopLine.to, l0, l1, cellM));
        }
      }
    }
  }

  const add = (geometries: THREE.BufferGeometry[], material: THREE.Material, name: string, shadow = true) => {
    if (!geometries.length) return null;
    const merged = mergeGeometries(geometries.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
      // 合わせる前に属性を position/normal/uv にそろえる（掃いた形には uv が無い）。
      if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((g.getAttribute("position").count) * 2), 2));
      return g;
    }), false);
    geometries.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  add(parts.surface, SURFACE_MATERIAL("running"), "safety-zone-surface");
  add(parts.surfaceGrid, SURFACE_MATERIAL("grid"), "safety-zone-surface-grid");
  add(parts.kerb, KERB, "safety-zone-kerb");
  add(parts.paint, PAINT, "stop-crosswalk-paint", false);
  add(parts.bollard, BOLLARD(), "safety-zone-end-bollard");
  add(parts.metal, METAL, "safety-zone-post");
  add(parts.boardPost, BOARD_POST, "safety-zone-name-board-post");
  add(parts.signBack, SIGN_BACK, "safety-zone-sign-back");
  add(parts.keepLeft, KEEP_LEFT(), "safety-zone-keep-left-sign");
  boards.forEach((board) => group.add(board));
  // 島は2025年版でも不透明で立つ。隠れた軌道より先に描くと、標識と柱の上に向こうの軌道が重なる（作者 2026-12-29）。
  if (which === "islands") drawAfterTrackTrace(group);
  return group;
}

/**
 * 島の天端の四角いコンクリート平板（30 cm 角、当時の歩道用平板の標準寸法）。
 * "grid" は縦横とも目地の通る並び（大橋。Sassy 0103：縁石のあいだに3列、縦の目地がまっすぐ通る）。
 * "running" は、横の目地が通り、縦の目地が列ごとに半枚ずれる並び（ほかの停留場。写真は無い）。
 * 1枚の模様は4×4枚（1.2 m角）。uv はメートルなので repeat で実寸にする。
 */
type SlabJoint = "running" | "grid";
function safetyZoneSlabTexture(joint: SlabJoint) {
  const px = 64;
  const n = 4;
  return canvasTexture(px * n, px * n, (c) => {
    c.fillStyle = "#7d7a72"; // 目地（砂と汚れ）
    c.fillRect(0, 0, px * n, px * n);
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let row = 0; row < n; row += 1) {
      // 列（距離程の向き＝canvas の縦）ごとに横へ半枚ずらす。
      const shift = joint === "running" && row % 2 ? px / 2 : 0;
      for (let col = -1; col < n; col += 1) {
        const tone = 196 + Math.round((random() - 0.5) * 22);
        const x = col * px + shift;
        c.fillStyle = `rgb(${tone},${tone - 2},${tone - 8})`;
        c.fillRect(x + 1.5, row * px + 1.5, px - 3, px - 3);
        // 平板の中の細かいむら（洗い出しの粒）。
        for (let k = 0; k < 90; k += 1) {
          const g = tone - 18 + Math.round(random() * 30);
          c.fillStyle = `rgba(${g},${g - 2},${g - 6},0.5)`;
          c.fillRect(x + 2 + random() * (px - 5), row * px + 2 + random() * (px - 5), 1.2, 1.2);
        }
      }
    }
  }, [1 / (ISLAND_SLAB_M * n), 1 / (ISLAND_SLAB_M * n)]);
}
const surfaceMaterials: Partial<Record<SlabJoint, THREE.Material>> = {};
const SURFACE_MATERIAL = (joint: SlabJoint) => (surfaceMaterials[joint] ??= new THREE.MeshStandardMaterial({ color: 0xc4c0b6, map: safetyZoneSlabTexture(joint), roughness: 0.94 }));
const KERB = new THREE.MeshStandardMaterial({ color: 0xc9c3b3, roughness: 0.88 });
const PAINT = new THREE.MeshStandardMaterial({ color: 0xd8d2bd, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
/** 箱形の名板の白。日なたで白く飛ぶと字と箱の角が読めなくなる（0796 ではどちらも読める）ので、少し抑える。 */
const NAME_BOX_WHITE = 0xdddbd4;
const NAME_BOX_SIDE = new THREE.MeshStandardMaterial({ color: 0xcfccc3, roughness: 0.7 });
const METAL = new THREE.MeshStandardMaterial({ color: 0x3a4843, roughness: 0.58, metalness: 0.5 });
const BOARD_POST = new THREE.MeshStandardMaterial({ color: 0xc4c3bc, roughness: 0.5, metalness: 0.35 });
const SIGN_BACK = new THREE.MeshStandardMaterial({ color: 0x5c615e, roughness: 0.7, metalness: 0.3 });
let bollardMaterial: THREE.Material | null = null;
const BOLLARD = () => (bollardMaterial ??= new THREE.MeshStandardMaterial({ map: stripeTexture(), roughness: 0.7 }));
let keepLeftMaterial: THREE.Material | null = null;
const KEEP_LEFT = () => (keepLeftMaterial ??= new THREE.MeshStandardMaterial({ map: keepLeftTexture(), roughness: 0.55, transparent: true, alphaTest: 0.5 }));
