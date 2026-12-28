import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * 営団2000形（銀座線、1959–1963）——渋谷の高架と車庫に置く周辺の車両。
 *
 * 運転する車両（デハ200形）とは違い、これは「形と屋根がわかるオブジェクト」で
 * ある（2026-10-09）。窓と扉の寸法・位置は、銀座線旧型車形態一覧（shtr-m.net）の
 * 2000形の形式図（書籍・文献・部品から寸法を拾った手描きの図）の mm の値に合わせた
 * （2026-11-02、`REF-VEH-EIDAN-2000-FACTS`）。それを、銚子電鉄デハ1001（元2046）の
 * 側面写真を正面に直した画像と、1977年のWikimedia Commons「File:TRTA Ginza Line 2000 Shibuya 19770625.jpg」にカメラを合わせて描いた図で確かめた
 * （どちらも図と数cm〜0.2 m で合う）。扉の窓は1971年の写真のとおり原型の大窓。
 * 見えないところ（車内・床下の細部）は作らない。第三軌条なのでパンタグラフも無い。
 *
 * 車両のlocal座標：原点はレール面の車体中心、+Y 上、+Z が前（先頭車の運転台側）、
 * +X が前を向いて左。1両は材質ごとのgroupを持つ1つのBufferGeometryで、
 * `EIDAN_2000_MATERIAL_ORDER` の順に材質を並べれば1 draw callで描ける。
 */

export const EIDAN_2000 = Object.freeze({
  /** 連結面間（車両を並べる間隔）。 */
  pitchM: 16.0,
  bodyLengthM: 15.5,
  widthM: 2.55,
  /** 車体裾（レール面から）。形式図で885 mm（裾から屋根の頂まで2,610 mm）。 */
  bodyBottomM: 0.885,
  /** 床面の高さ。形式図で1,060 mm。 */
  floorM: 1.06,
  /** 側面の上端。ここから上は丸い屋根。形式図の正面図で、側面の直線が終わる高さ。 */
  eaveM: 3.16,
  /** 屋根の頂。全高3,495 mm（形式図では前照灯のケースも屋根の頂の高さに収まる）。 */
  crownM: 3.495,
});

/**
 * cab：2000形の先頭車。middle：中間車の代用（2000形から運転台を外した形）。
 * n1500：新1500形（1500N、1968年製の N1）。m1700：1600〜1700形（両運転台のまま編成の
 * 4両目に入る）。m1800：1800形（m1700 の扉を両開きにした形）。t1300：1200・1300形を
 * 付随車にした物（運転台の機器を外し、編成の5両目に入る）。
 */
export const EIDAN_VARIANTS = ["cab", "middle", "n1500", "m1700", "m1800", "t1300"] as const;
export type Eidan2000Variant = (typeof EIDAN_VARIANTS)[number];

/** 車番から形を選ぶ（1968年の固定編成の車番。○は付随車の印）。 */
export function eidanVariantForCarNumber(carNumber: string): Eidan2000Variant {
  const n = Number(carNumber.replace(/[^0-9]/g, ""));
  if (n >= 2029 && n <= 2132) return "cab";
  if (n >= 1501 && n <= 1560) return "n1500";
  if (n >= 1819 && n <= 1928) return "m1800";
  if (n >= 1470 && n <= 1718) return "m1700";
  if (n >= 1200 && n <= 1399) return "t1300";
  return "middle";
}

/** 材質の並び（groupのmaterialIndex）。 */
export const EIDAN_2000_MATERIAL_ORDER = ["body", "roof", "door", "glass", "dark", "metal", "lamp", "tail"] as const;
type MaterialKey = (typeof EIDAN_2000_MATERIAL_ORDER)[number];

export function createEidan2000Materials(): THREE.Material[] {
  const byKey: Record<MaterialKey, THREE.Material> = {
    // 昭和24年からの塗り分け：車体はオレンジイエロー、雨樋から上はインディアンレッド
    // （赤茶色）（銀座線旧型車形態一覧「塗装」）。色の値は色票が無いので宣言値。
    body: new THREE.MeshStandardMaterial({ color: 0xeaa82a, roughness: 0.55, metalness: 0.05 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x7a3a2c, roughness: 0.75 }),
    // 扉と、車体色に塗った鉄製の窓枠（同「側窓」）。車体色を少し暗くして凹凸を見せる。
    door: new THREE.MeshStandardMaterial({ color: 0xdc9c24, roughness: 0.55, metalness: 0.05 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x2e3a40, roughness: 0.18, metalness: 0.35 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x262626, roughness: 0.85 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 0.45, metalness: 0.6 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xfff6dc, emissive: 0xfff1c8, emissiveIntensity: 0.6, roughness: 0.2 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x6b1712, roughness: 0.4 }),
  };
  return EIDAN_2000_MATERIAL_ORDER.map((key) => byKey[key]);
}

const { bodyLengthM: L, widthM: W, bodyBottomM: Y0, floorM: FLOOR, eaveM: YE, crownM: YC } = EIDAN_2000;
const HALF_L = L / 2;
const HALF_W = W / 2;

/**
 * 車体の四隅の丸み（平面）。デハ1001の写真で、運転台の側の角は側面から前面へ
 * 回り込む。形式図の前面の窓は側面から105・120 mm の所まであるので、平らな面が
 * そこまで届く約0.11 m とした。連結面の側は日立電鉄の写真で小さめ。
 */
const CORNER_R = { cab: 0.11, coupled: 0.08 } as const;
/**
 * 屋根が妻面へ下りる長さ。Wikimedia Commons「File:TRTA Ginza Line 2000 Shibuya 19770625.jpg」の正面では、黄色の前面の上の縁が雨樋の高さで
 * 水平に通り、屋根はそこから丸く盛り上がる（作者「栗まんじゅうみたい」）。
 */
const ROOF_END_RUN = 0.45;

/** 前面の裾の帯（アンチクライマー）の上端。貫通扉は床面から立つ。 */
const SKIRT_TOP = FLOOR;

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return geometry;
}

/** 角を丸めた長方形（中心が原点）。表は +Z。 */
function roundedRect(w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  const x0 = -w / 2;
  const y0 = -h / 2;
  const s = new THREE.Shape();
  s.moveTo(x0 + rr, y0);
  s.lineTo(x0 + w - rr, y0);
  s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + rr);
  s.lineTo(x0 + w, y0 + h - rr);
  s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - rr, y0 + h);
  s.lineTo(x0 + rr, y0 + h);
  s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - rr);
  s.lineTo(x0, y0 + rr);
  s.quadraticCurveTo(x0, y0, x0 + rr, y0);
  return new THREE.ShapeGeometry(s, 6);
}

/** 角の丸い長方形の縁だけ（窓枠）。 */
function roundedFrame(w: number, h: number, r: number, t: number) {
  const outer = roundedRect(w, h, r);
  const pts = (geometry: THREE.ShapeGeometry) => geometry.parameters.shapes as THREE.Shape;
  const shape = pts(outer).clone();
  const innerPts = pts(roundedRect(w - 2 * t, h - 2 * t, Math.max(0.005, r - t))).getPoints(6);
  shape.holes.push(new THREE.Path(innerPts.reverse()));
  return new THREE.ShapeGeometry(shape, 6);
}

/** 側面（±X）に貼る。z中心・y中心。 */
function onSide(geometry: THREE.BufferGeometry, side: 1 | -1, zc: number, yc: number, proud: number) {
  // 表は +Z。Y軸まわりに +90° で表が +X を向き、形の +x は −Z へ行く。
  geometry.rotateY(side > 0 ? Math.PI / 2 : -Math.PI / 2);
  geometry.translate(side * (HALF_W + proud), yc, zc);
  return geometry;
}

/** 妻面（±Z）に貼る。x中心・y中心。 */
function onEnd(geometry: THREE.BufferGeometry, end: 1 | -1, xc: number, yc: number, proud: number) {
  if (end < 0) geometry.rotateY(Math.PI);
  geometry.translate(xc, yc, end * (HALF_L + proud));
  return geometry;
}

function sidePanel(side: 1 | -1, zc: number, w: number, y0: number, y1: number, proud: number, r = 0) {
  const g = r > 0 ? roundedRect(w, y1 - y0, r) : new THREE.PlaneGeometry(w, y1 - y0);
  return onSide(g, side, zc, (y0 + y1) / 2, proud);
}

function endPanel(end: 1 | -1, xc: number, w: number, y0: number, y1: number, proud: number, r = 0) {
  const g = r > 0 ? roundedRect(w, y1 - y0, r) : new THREE.PlaneGeometry(w, y1 - y0);
  return onEnd(g, end, xc, (y0 + y1) / 2, proud);
}

/**
 * 車体の平面（角の丸い長方形）上の点。u∈[−1,1] が幅、v∈[−1,1] が長さ（+1が前）。
 * 角の正方形の中の点は、角の円の内側へ寄せる（正方形の縁が円弧に乗る）。
 */
function planPoint(u: number, v: number, rFront: number, rRear: number) {
  let x = u * HALF_W;
  let z = v * HALF_L;
  const r = z >= 0 ? rFront : rRear;
  const cx = Math.sign(x) * (HALF_W - r);
  const cz = Math.sign(z) * (HALF_L - r);
  const dx = Math.abs(x) - (HALF_W - r);
  const dz = Math.abs(z) - (HALF_L - r);
  if (r > 0 && dx > 0 && dz > 0) {
    const m = Math.max(dx, dz);
    const len = Math.hypot(dx, dz);
    x = cx + Math.sign(x) * (dx / len) * m;
    z = cz + Math.sign(z) * (dz / len) * m;
  }
  return [x, z] as const;
}

/** 側面と妻面：平面の角の丸い長方形を、裾から雨樋まで立ち上げる。 */
function walls(rFront: number, rRear: number) {
  const shape = new THREE.Shape();
  // Shape の (x, y) を平面の (x, −z) に取る。rotateX(−90°) で y→z になる。
  const corner = (cx: number, cz: number, r: number, a0: number) => {
    for (let i = 0; i <= 6; i += 1) {
      const a = a0 + (Math.PI / 2) * (i / 6);
      shape.lineTo(cx + r * Math.cos(a), -(cz + r * Math.sin(a)));
    }
  };
  shape.moveTo(HALF_W, -(-HALF_L + rRear));
  shape.lineTo(HALF_W, -(HALF_L - rFront));
  corner(HALF_W - rFront, HALF_L - rFront, rFront, 0);
  shape.lineTo(-HALF_W + rFront, -HALF_L);
  corner(-HALF_W + rFront, HALF_L - rFront, rFront, Math.PI / 2);
  shape.lineTo(-HALF_W, -(-HALF_L + rRear));
  corner(-HALF_W + rRear, -HALF_L + rRear, rRear, Math.PI);
  shape.lineTo(HALF_W - rRear, -(-HALF_L));
  corner(HALF_W - rRear, -HALF_L + rRear, rRear, (3 * Math.PI) / 2);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: YE - Y0, bevelEnabled: false, curveSegments: 1 });
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, Y0, 0);
  return geometry;
}

/**
 * 屋根：平面の上の高さの場。幅の方向は楕円の上半分（肩で側面と接線がそろう）、
 * 妻の近くでは長さの方向にも楕円で雨樋の高さまで下りる。縁は雨樋の高さで
 * 壁の上端と合う。高さは角へ寄せる前の (u, v) で決めるので、角でも縁が雨樋に乗る。
 */
function roof(rFront: number, rRear: number, inflate: number) {
  const nu = 24;
  const vs: number[] = [];
  const endT = ROOF_END_RUN / HALF_L;
  for (let i = 0; i <= 8; i += 1) vs.push(-1 + endT * (1 - Math.cos((Math.PI / 2) * (i / 8))));
  for (let i = 1; i < 6; i += 1) vs.push(-1 + endT + (2 - 2 * endT) * (i / 6));
  for (let i = 8; i >= 0; i -= 1) vs.push(1 - endT * (1 - Math.cos((Math.PI / 2) * (i / 8))));
  const rise = YC - YE;
  const positions: number[] = [];
  const index: number[] = [];
  for (let j = 0; j < vs.length; j += 1) {
    const v = vs[j];
    const q = Math.max(0, (Math.abs(v) * HALF_L - (HALF_L - ROOF_END_RUN)) / ROOF_END_RUN);
    for (let i = 0; i <= nu; i += 1) {
      const u = -1 + (2 * i) / nu;
      const [x, z] = planPoint(u, v, rFront, rRear);
      const h = rise * Math.sqrt(Math.max(0, 1 - u * u)) * Math.sqrt(Math.max(0, 1 - q * q));
      positions.push(x * (1 + inflate / HALF_W), YE + h, z * (1 + inflate / HALF_L));
    }
  }
  const row = nu + 1;
  for (let j = 0; j < vs.length - 1; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      const a = j * row + i;
      index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// 側面の配置（運転台は+Z）。形式図の mm（前端から）：
//   450 | 乗務員扉 550 | 390 | 戸袋窓 400 | 310 | 両開き扉 1,300 | 310 | 戸袋窓 400 | 310 |
//   窓 770 | 120 | 窓 770 | 310 | 戸袋窓 400 | 310 | 扉 …（中央の扉が車体の中心）… |
//   扉 | 310 | 戸袋窓 400 | 310 | 窓 770 | 310 |（連結面の側の端）
// 扉の間隔は5.0 m。窓の高さは床面から：2枚窓 810〜1,810（高さ1,000、460＋460の2段窓）、
// 戸袋窓・乗務員扉の窓・扉の窓 853〜1,693（高さ840）。扉は床面から1,810。
const fromFront = (s: number) => HALF_L - s;
const DOORS_Z = [5.0, 0, -5.0];
const DOOR_W = 1.3;
/** 扉の中心から戸袋窓の中心まで：650＋310＋200。 */
const POCKET_OFFSET = 1.16;
const POCKET_W = 0.4;
const PAIR_Z = [2.5, -2.5];
/** 2枚窓の中心の間の半分：(770＋120)/2。 */
const PAIR_HALF_GAP = 0.445;
const PAIR_W = 0.77;
/** 連結面の側の端の窓（770、端から310）。 */
const END_WINDOW_S = 0.31 + 0.385;
const CREW_DOOR_Z = fromFront(0.45 + 0.275);
const CREW_DOOR_W = 0.55;
const CREW_WINDOW_W = 0.35;
const PAIR_BOTTOM = FLOOR + 0.81;
const PAIR_TOP = FLOOR + 1.81;
const POCKET_BOTTOM = FLOOR + 0.853;
const POCKET_TOP = FLOOR + 1.693;
/** 2段窓の中桟（460＋460 の間）。 */
const SASH_Y = (PAIR_BOTTOM + PAIR_TOP) / 2;
const DOOR_BOTTOM = FLOOR;
const DOOR_TOP = FLOOR + 1.81;
// 窓の角の丸み（写真で）：側窓・戸袋窓は約0.07 m、扉の窓は約0.06 m。
const WINDOW_R = 0.07;
// 扉の窓：原型の扉は窓の上下が側窓とそろう大窓（同「側引戸」、1971年の写真）。
// 1977年の写真の小さい窓は、1968年以降の更新で扉を替えたもの。
const DOOR_WINDOW_W = 0.38;
const DOOR_WINDOW_BOTTOM = POCKET_BOTTOM;
const DOOR_WINDOW_TOP = POCKET_TOP;
const DOOR_WINDOW_R = 0.06;
/** 屋根の肩のルーバー（通風器）。形式図で、両端から約1.15 m を除いたほぼ全長。 */
const LOUVER_END_GAP = 1.15;

// 新1500形 N1（1968年）。分かっていること：側窓は高さ800・幅900（2000形の930〜1,000
// から縮め、冷房と電照広告の準備）、上段下降・下段上昇、扉は小窓でステンレス製（客室側だけ
// 無地）、屋根の通風器は車端の小さい物だけ（Wikipedia『営団1500形電車』、銀座線旧型車
// 形態一覧）。台枠と妻は1981年の N2 形と同じで、N2 の形式図から扉の位置は2000形と同じ
// （中央の扉が車体の中心、間隔5.0 m）、扉の窓は床面から1,079・高さ484、戸袋窓は400×748
// （床面から876）、妻窓は幅495。
// 窓の並びは文献が無いので、N2・2000形と同じ並び（戸袋窓・窓2・戸袋窓、端の区画は窓1・
// 戸袋窓）で、窓だけ900にしたと推定した（作者 2026-11-02「当時はみんな戸袋窓があった」）。
// 扉と扉の間の3.7 m に戸袋窓2枚と900の窓2枚で2.6 m、間は約0.22 m。端の区画の2.1 m に
// 900の窓と戸袋窓で1.3 m、間は約0.27 m。
const N1500_WINDOW_W = 0.9;
const N1500_WINDOW_BOTTOM = FLOOR + 0.81;
const N1500_WINDOW_TOP = N1500_WINDOW_BOTTOM + 0.8;
const N1500_POCKET_BOTTOM = FLOOR + 0.876;
const N1500_POCKET_TOP = N1500_POCKET_BOTTOM + 0.748;
/** 扉と扉の間の区画の中心から：戸袋窓と窓の中心。 */
const N1500_BAY_POCKET = 1.43;
const N1500_BAY_WINDOW = 0.56;
/** 端の区画：車体の中心から、戸袋窓と窓の中心。 */
const N1500_END_POCKET_Z = 6.117;
const N1500_END_WINDOW_Z = 7.034;
const N1500_DOOR_WINDOW_W = 0.3;
const N1500_DOOR_WINDOW_BOTTOM = FLOOR + 1.079;
const N1500_DOOR_WINDOW_TOP = N1500_DOOR_WINDOW_BOTTOM + 0.484;

function n1500Side(parts: Record<MaterialKey, THREE.BufferGeometry[]>, side: 1 | -1) {
  const h = N1500_WINDOW_TOP - N1500_WINDOW_BOTTOM;
  const yc = (N1500_WINDOW_BOTTOM + N1500_WINDOW_TOP) / 2;
  const windowAt = (z: number) => {
    parts.glass.push(sidePanel(side, z, N1500_WINDOW_W, N1500_WINDOW_BOTTOM, N1500_WINDOW_TOP, 0.008, WINDOW_R));
    parts.door.push(onSide(roundedFrame(N1500_WINDOW_W, h, WINDOW_R, 0.035), side, z, yc, 0.012));
    parts.door.push(sidePanel(side, z, N1500_WINDOW_W - 0.04, yc - 0.035, yc + 0.035, 0.014));
  };
  for (const z of DOORS_Z) {
    // 扉はステンレス製だが、無地なのは客室側だけと書かれている（Wikipedia『営団1500形
    // 電車』「客用ドア、貫通扉はステンレス製で、客室側はステンレス無地」）。外側は車体色。
    parts.door.push(sidePanel(side, z, DOOR_W, DOOR_BOTTOM, DOOR_TOP, 0.006, 0.04));
    parts.dark.push(sidePanel(side, z, 0.02, DOOR_BOTTOM, DOOR_TOP, 0.01));
    for (const dz of [-DOOR_W / 4, DOOR_W / 4]) {
      parts.glass.push(sidePanel(side, z + dz, N1500_DOOR_WINDOW_W, N1500_DOOR_WINDOW_BOTTOM, N1500_DOOR_WINDOW_TOP, 0.012, DOOR_WINDOW_R));
    }
    parts.metal.push(box(0.05, 0.04, DOOR_W + 0.08, side * (HALF_W + 0.02), DOOR_BOTTOM - 0.02, z));
  }
  const pocketAt = (z: number) =>
    parts.glass.push(sidePanel(side, z, POCKET_W, N1500_POCKET_BOTTOM, N1500_POCKET_TOP, 0.008, WINDOW_R));
  for (const zc of PAIR_Z) {
    for (const sign of [1, -1]) {
      windowAt(zc + sign * N1500_BAY_WINDOW);
      pocketAt(zc + sign * N1500_BAY_POCKET);
    }
  }
  for (const sign of [1, -1]) {
    windowAt(sign * N1500_END_WINDOW_Z);
    pocketAt(sign * N1500_END_POCKET_Z);
  }
}

// 1600〜1800形と、付随車にした1200・1300形の側面。形式図が無いので、真横から撮った
// 模型の写真（レールマイスター特製品、kitcheN製キット組立：1600形1685 後期 原形ドア、
// 1300形1358 中間車化）で並びと位置を読み、車体長15.5 m に合わせた。窓の高さは同じ写真の
// 雨樋から裾までの比から。1700形は1600形後期（1685〜）に準じる（Wikipedia『営団1700形電車』）。
// 1800形は銀座線で初めての両開き扉（1,300）で、並びは1700形と同じと推定した。
// 1969年の扉の窓は、銀座線旧型車形態一覧の車ごとの表で、小窓（Hゴム）に替わるのが1975年頃
// より後なので、原形の大窓（2段窓）にした。
type OldOpening = { s: number; w: number; kind: "window" | "pocket" | "door" | "double" | "crew" };
const OLD_M_HALF: OldOpening[] = [
  { s: 0.63, w: 0.5, kind: "crew" },
  { s: 1.55, w: 0.75, kind: "window" },
  { s: 2.66, w: 1.13, kind: "door" },
  { s: 3.85, w: 0.75, kind: "window" },
  { s: 4.73, w: 0.75, kind: "window" },
  { s: 5.61, w: 0.75, kind: "window" },
  { s: 6.52, w: 0.75, kind: "window" },
];
const oldMLayout = (doorKind: "door" | "double", doorW: number): OldOpening[] => {
  const half = OLD_M_HALF.map((o) => (o.kind === "door" ? { ...o, kind: doorKind, w: doorW } : o));
  return [...half, { s: HALF_L, w: doorW, kind: doorKind }, ...half.map((o) => ({ ...o, s: L - o.s })).reverse()];
};
const OLD_T1300: OldOpening[] = [
  { s: 0.59, w: 0.51, kind: "window" },
  { s: 1.48, w: 0.68, kind: "window" },
  { s: 2.63, w: 1.1, kind: "door" },
  { s: 3.9, w: 0.6, kind: "pocket" },
  { s: 4.68, w: 0.64, kind: "window" },
  { s: 5.65, w: 0.64, kind: "window" },
  { s: 6.5, w: 0.64, kind: "window" },
  { s: 7.75, w: 1.1, kind: "door" },
  { s: 9.03, w: 0.6, kind: "pocket" },
  { s: 9.85, w: 0.64, kind: "window" },
  { s: 10.82, w: 0.64, kind: "window" },
  { s: 11.65, w: 0.6, kind: "pocket" },
  { s: 12.9, w: 1.1, kind: "door" },
  { s: 14.07, w: 0.68, kind: "window" },
  { s: 14.93, w: 0.51, kind: "window" },
];
const OLD_SIDES = {
  m1700: { layout: oldMLayout("door", 1.13), bottom: FLOOR + 0.86, top: FLOOR + 1.78 },
  m1800: { layout: oldMLayout("double", 1.3), bottom: FLOOR + 0.86, top: FLOOR + 1.78 },
  t1300: { layout: OLD_T1300, bottom: FLOOR + 0.97, top: FLOOR + 1.82 },
} as const;

function oldCarSide(parts: Record<MaterialKey, THREE.BufferGeometry[]>, side: 1 | -1, kind: keyof typeof OLD_SIDES) {
  const { layout, bottom, top } = OLD_SIDES[kind];
  const yc = (bottom + top) / 2;
  // 2段窓：車体色に塗った枠と、真ん中の中桟。
  const sashWindow = (z: number, w: number, proud: number) => {
    parts.glass.push(sidePanel(side, z, w, bottom, top, proud, 0.04));
    parts.door.push(onSide(roundedFrame(w, top - bottom, 0.04, 0.03), side, z, yc, proud + 0.004));
    parts.door.push(sidePanel(side, z, w - 0.03, yc - 0.03, yc + 0.03, proud + 0.006));
  };
  for (const o of layout) {
    const z = HALF_L - o.s;
    if (o.kind === "window") sashWindow(z, o.w, 0.008);
    else if (o.kind === "pocket") parts.glass.push(sidePanel(side, z, o.w, bottom, top, 0.008, 0.04));
    else {
      parts.door.push(sidePanel(side, z, o.w, DOOR_BOTTOM, DOOR_TOP, 0.006, 0.03));
      parts.metal.push(box(0.05, 0.04, o.w + 0.06, side * (HALF_W + 0.02), DOOR_BOTTOM - 0.02, z));
      if (o.kind === "double") {
        parts.dark.push(sidePanel(side, z, 0.02, DOOR_BOTTOM, DOOR_TOP, 0.01));
        for (const dz of [-o.w / 4, o.w / 4]) sashWindow(z + dz, o.w / 2 - 0.2, 0.012);
      } else if (o.kind === "door") {
        sashWindow(z, o.w - 0.28, 0.012);
      } else {
        parts.glass.push(sidePanel(side, z, o.w - 0.17, bottom, top, 0.012, 0.04));
      }
    }
  }
  if (kind === "t1300") {
    // 鋲の並ぶ窓の下と上の帯（模型の写真の、窓の下の横の帯）。
    for (const y of [bottom - 0.06, top + 0.07]) parts.body.push(sidePanel(side, 0, L - 0.2, y - 0.03, y + 0.03, 0.01));
  }
}

export function buildEidan2000Geometry(variant: Eidan2000Variant): THREE.BufferGeometry {
  const parts: Record<MaterialKey, THREE.BufferGeometry[]> = {
    body: [], roof: [], door: [], glass: [], dark: [], metal: [], lamp: [], tail: [],
  };
  const bothCabs = variant === "m1700" || variant === "m1800";
  const rFront = variant === "cab" || bothCabs ? CORNER_R.cab : CORNER_R.coupled;
  const rRear = bothCabs ? CORNER_R.cab : CORNER_R.coupled;

  // ---- 車体：角の丸い平面の壁と、妻へ丸く下りる屋根 ----
  parts.body.push(walls(rFront, rRear));
  parts.roof.push(roof(rFront, rRear, 0.012));
  // 雨樋
  for (const side of [1, -1] as const) {
    const zFront = HALF_L - rFront - 0.05;
    const zRear = -HALF_L + rRear + 0.05;
    parts.metal.push(box(0.05, 0.05, zFront - zRear, side * (HALF_W + 0.02), YE + 0.01, (zFront + zRear) / 2));
  }

  // ---- 側面：扉・窓 ----
  if (variant === "n1500") {
    for (const side of [1, -1] as const) n1500Side(parts, side);
    // 屋根の通風器は車端の小さい物だけ。
    for (const end of [1, -1] as const) parts.roof.push(box(0.7, 0.12, 0.45, 0, YC + 0.02, end * (HALF_L - 0.9)));
  }
  if (variant === "m1700" || variant === "m1800" || variant === "t1300") {
    for (const side of [1, -1] as const) oldCarSide(parts, side, variant);
  }
  if (variant === "t1300") {
    // 屋根の上に丸い通風器が並ぶ（1300形1358 の模型の写真、1249 の写真）。
    for (let i = -4; i <= 4; i += 1) parts.roof.push(box(0.36, 0.16, 0.36, 0, YC + 0.05, i * 1.6));
  }
  if (bothCabs) {
    // 屋根の肩の通風口（1600形後期の模型の写真）。形と位置は1700形で少し違うが、写真が無い。
    for (const side of [1, -1] as const) {
      const z0 = HALF_L - LOUVER_END_GAP;
      parts.roof.push(box(0.04, 0.13, 2 * z0, side * (HALF_W - 0.03), YE + 0.1, 0));
      for (const dy of [-0.035, 0, 0.035]) parts.dark.push(box(0.01, 0.012, 2 * z0 - 0.04, side * (HALF_W - 0.008), YE + 0.1 + dy, 0));
    }
  }
  for (const side of variant === "cab" || variant === "middle" ? ([1, -1] as const) : []) {
    for (const z of DOORS_Z) {
      parts.door.push(sidePanel(side, z, DOOR_W, DOOR_BOTTOM, DOOR_TOP, 0.006, 0.04));
      // 両開きの合わせ目と、扉1枚ずつの窓。扉の下の沓摺り。
      parts.dark.push(sidePanel(side, z, 0.02, DOOR_BOTTOM, DOOR_TOP, 0.01));
      for (const dz of [-DOOR_W / 4, DOOR_W / 4]) {
        parts.glass.push(sidePanel(side, z + dz, DOOR_WINDOW_W, DOOR_WINDOW_BOTTOM, DOOR_WINDOW_TOP, 0.012, DOOR_WINDOW_R));
      }
      parts.metal.push(box(0.05, 0.04, DOOR_W + 0.08, side * (HALF_W + 0.02), DOOR_BOTTOM - 0.02, z));
      for (const dz of [-POCKET_OFFSET, POCKET_OFFSET]) {
        parts.glass.push(sidePanel(side, z + dz, POCKET_W, POCKET_BOTTOM, POCKET_TOP, 0.008, WINDOW_R));
      }
    }
    for (const zc of PAIR_Z) {
      for (const dz of [-PAIR_HALF_GAP, PAIR_HALF_GAP]) {
        const h = PAIR_TOP - PAIR_BOTTOM;
        parts.glass.push(sidePanel(side, zc + dz, PAIR_W, PAIR_BOTTOM, PAIR_TOP, 0.008, WINDOW_R));
        // 窓枠と、2段窓の中桟。
        parts.door.push(onSide(roundedFrame(PAIR_W, h, WINDOW_R, 0.035), side, zc + dz, (PAIR_BOTTOM + PAIR_TOP) / 2, 0.012));
        parts.door.push(sidePanel(side, zc + dz, PAIR_W - 0.04, SASH_Y - 0.04, SASH_Y + 0.04, 0.014));
      }
    }
    // 連結面の側の端の窓（先頭車は後ろだけ、中間車は両端）。
    const endWindowZ = variant === "cab" ? [-HALF_L + END_WINDOW_S] : [HALF_L - END_WINDOW_S, -HALF_L + END_WINDOW_S];
    for (const z of endWindowZ) {
      const h = PAIR_TOP - PAIR_BOTTOM;
      parts.glass.push(sidePanel(side, z, PAIR_W, PAIR_BOTTOM, PAIR_TOP, 0.008, WINDOW_R));
      parts.door.push(onSide(roundedFrame(PAIR_W, h, WINDOW_R, 0.035), side, z, (PAIR_BOTTOM + PAIR_TOP) / 2, 0.012));
      parts.door.push(sidePanel(side, z, PAIR_W - 0.04, SASH_Y - 0.04, SASH_Y + 0.04, 0.014));
    }
    // 屋根の肩のルーバー：屋根と同じ色の板に、横向きのスリット（1981年製の新1500形 N2 の
    // 模型の写真で、2000形と同じ形とされる物）。
    {
      const z0 = HALF_L - LOUVER_END_GAP;
      const z1 = -HALF_L + LOUVER_END_GAP;
      parts.roof.push(box(0.04, 0.13, z0 - z1, side * (HALF_W - 0.03), YE + 0.1, (z0 + z1) / 2));
      for (const dy of [-0.035, 0, 0.035]) {
        parts.dark.push(box(0.01, 0.012, z0 - z1 - 0.04, side * (HALF_W - 0.008), YE + 0.1 + dy, (z0 + z1) / 2));
      }
    }
    if (variant === "cab") {
      parts.door.push(sidePanel(side, CREW_DOOR_Z, CREW_DOOR_W, DOOR_BOTTOM, DOOR_TOP, 0.006, 0.04));
      parts.glass.push(sidePanel(side, CREW_DOOR_Z, CREW_WINDOW_W, POCKET_BOTTOM, POCKET_TOP, 0.012, WINDOW_R));
    }
  }

  // ---- 床下：機器箱と台車（簡略形） ----
  // 形式図：台車の中心は連結器の中心から2,500（車端から2.25 m）、軸距2,200。機器箱は車体の
  // 裾まで上げ、車体との間に隙間を作らない（隙間があると車体が浮いて見える）。
  parts.dark.push(box(W - 0.35, 0.42, L - 6.2, 0, Y0 - 0.21, 0));
  for (const z of [HALF_L - 2.25, -HALF_L + 2.25]) {
    // 台車枠（両側の側枠と、まくらばり）。
    for (const x of [0.95, -0.95]) parts.dark.push(box(0.12, 0.34, 2.7, x, 0.55, z));
    parts.dark.push(box(1.9, 0.22, 0.5, 0, 0.66, z));
    for (const dz of [-1.1, 1.1]) {
      for (const x of [-0.72, 0.72]) {
        const wheel = new THREE.CylinderGeometry(0.43, 0.43, 0.12, 18);
        wheel.rotateZ(Math.PI / 2);
        wheel.translate(x, 0.43, z + dz);
        parts.dark.push(wheel);
      }
    }
  }

  // ---- 妻面 ----
  const gangway = (end: 1 | -1) => {
    // 連結面：貫通扉（700、床面から1,810）と、左右の妻窓（2000形は700×1,000、床面から810。
    // 新1500形は幅495）。隣の車両との幌は全周幌（昭和38〜41年に設置、新1500形は新製時から）。
    const n1500 = variant === "n1500";
    parts.door.push(endPanel(end, 0, 0.7, DOOR_BOTTOM, DOOR_TOP, 0.006, 0.04));
    parts.glass.push(endPanel(end, 0, 0.45, POCKET_BOTTOM, POCKET_TOP, 0.012, DOOR_WINDOW_R));
    const w = n1500 ? 0.495 : 0.7;
    const x0 = n1500 ? 0.88 : 0.81;
    const y0 = n1500 ? N1500_WINDOW_BOTTOM : PAIR_BOTTOM;
    const y1 = n1500 ? N1500_WINDOW_TOP : PAIR_TOP;
    for (const x of [x0, -x0]) {
      parts.glass.push(endPanel(end, x, w, y0, y1, 0.008, WINDOW_R));
      parts.door.push(onEnd(roundedFrame(w, y1 - y0, WINDOW_R, 0.035), end, x, (y0 + y1) / 2, 0.012));
    }
  };
  // 前面：左右の窓、中央の貫通扉（窓つき）、屋根の前端の前照灯、裾の尾灯と横帯。2000形の
  // 形式図：左右の窓 700×1,000（床面から810、側面から105・120）、貫通扉 700（床面から1,810）
  // と扉の窓（床面から853、高さ840）。窓の角の丸みは写真で約0.09 m。1600〜1800形も同じ形の
  // 前面（模型の写真）で、両端に持つ。
  const cabFront = (end: 1 | -1, numberBox: boolean) => {
    const r = end > 0 ? rFront : rRear;
    for (const x of [0.81, -0.81]) {
      parts.glass.push(endPanel(end, x, 0.7, PAIR_BOTTOM, PAIR_TOP, 0.008, 0.09));
      parts.door.push(onEnd(roundedFrame(0.7, PAIR_TOP - PAIR_BOTTOM, 0.09, 0.03), end, x, (PAIR_BOTTOM + PAIR_TOP) / 2, 0.012));
    }
    parts.door.push(endPanel(end, 0, 0.7, SKIRT_TOP, DOOR_TOP, 0.006, 0.05));
    parts.glass.push(endPanel(end, 0, 0.5, POCKET_BOTTOM, POCKET_TOP, 0.012, DOOR_WINDOW_R));
    // 前照灯：ケース 375×380 が屋根の前端の中央に載り、上端が屋根の頂。レンズ φ170。
    const lampY = YC - 0.19;
    const housing = new THREE.CylinderGeometry(0.185, 0.19, 0.3, 20);
    housing.rotateX(Math.PI / 2);
    housing.translate(0, lampY, end * (HALF_L - 0.08));
    parts.body.push(housing);
    const lens = new THREE.CircleGeometry(0.085, 20);
    if (end < 0) lens.rotateY(Math.PI);
    lens.translate(0, lampY, end * (HALF_L + 0.075));
    parts.lamp.push(lens);
    // 尾灯は下の両隅（形式図：中心から±1,040、床面から約230）。
    for (const x of [1.04, -1.04]) {
      const tail = new THREE.CylinderGeometry(0.07, 0.07, 0.06, 12);
      tail.rotateX(Math.PI / 2);
      tail.translate(x, FLOOR + 0.23, end * (HALF_L + 0.03));
      parts.tail.push(tail);
    }
    if (numberBox) {
      // 運行番号の箱：前面の左の隅、窓の下（Wikimedia Commons「File:TRTA Ginza Line 2000 Shibuya 19770625.jpg」「File:71-1202a Tokyo 1971 (51361499675).jpg」、前から見て左）。
      parts.metal.push(box(0.3, 0.17, 0.07, -0.98, 1.55, HALF_L + 0.035));
      parts.dark.push(endPanel(1, -0.98, 0.24, 1.49, 1.61, 0.072));
    }
    // 裾の帯（アンチクライマー）：裾から床面までに、横に3本の筋（Wikimedia Commons「File:TRTA Ginza Line 2000 Shibuya 19770625.jpg」「File:71-1202a Tokyo 1971 (51361499675).jpg」、デハ1001）。
    for (let i = 0; i < 3; i += 1) {
      parts.body.push(box(W - 2 * r, 0.035, 0.05, 0, Y0 + 0.03 + i * 0.058, end * (HALF_L + 0.025)));
    }
  };
  // 付随車にした1200・1300形の妻：運転台の機器を外し、貫通扉も外した通路と、左右の窓
  // （1300形1358 の模型の写真）。
  const trailerEnd = (end: 1 | -1) => {
    const { bottom, top } = OLD_SIDES.t1300;
    parts.dark.push(endPanel(end, 0, 0.7, DOOR_BOTTOM, DOOR_TOP, 0.006, 0.04));
    for (const x of [0.82, -0.82]) {
      parts.glass.push(endPanel(end, x, 0.55, bottom, top, 0.008, 0.05));
      parts.door.push(onEnd(roundedFrame(0.55, top - bottom, 0.05, 0.03), end, x, (bottom + top) / 2, 0.012));
    }
  };
  const bellows = (end: 1 | -1) => parts.dark.push(box(1.0, 1.9, 0.25, 0, 1.95, end * (HALF_L + 0.125)));
  for (const end of [1, -1] as const) {
    if (end > 0 && variant === "cab") {
      cabFront(1, true);
      continue;
    }
    if (bothCabs) cabFront(end, false);
    else if (variant === "t1300") trailerEnd(end);
    else gangway(end);
    // 隣の車両との幌（全周幌、昭和38〜41年に1900形以前の車の両妻へ）。
    bellows(end);
  }

  // 材質ごとにまとめ、材質の順にgroupを持つ1つの形にする。
  const merged = EIDAN_2000_MATERIAL_ORDER.map((key) => {
    // テクスチャは使わないのでUVは捨て、属性を position・normal にそろえる。
    const list = parts[key].map((g) => {
      const flat = g.index ? g.toNonIndexed() : g;
      if (flat.getAttribute("uv")) flat.deleteAttribute("uv");
      if (!flat.getAttribute("normal")) flat.computeVertexNormals();
      return flat;
    });
    if (list.length === 0) {
      // 中間車には前照灯・尾灯が無い。groupの番号をそろえるため、空の形を置く。
      const empty = new THREE.BufferGeometry();
      empty.setAttribute("position", new THREE.Float32BufferAttribute([], 3));
      empty.setAttribute("normal", new THREE.Float32BufferAttribute([], 3));
      return empty;
    }
    return mergeGeometries(list, false) ?? new THREE.BufferGeometry();
  });
  const geometry = mergeGeometries(merged, true);
  if (!geometry) throw new Error("eidan2000: merge failed");
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * 編成を1つのGroupにする（確認図用）。車両は −Z 方向へ `pitchM` ずつ並べ、
 * `flip` の車両は180°回す（後ろ向きの先頭車）。
 */
export function createEidan2000Formation(cars: ReadonlyArray<{ variant: Eidan2000Variant; flip?: boolean }>) {
  const materials = createEidan2000Materials();
  const geometries = Object.fromEntries(EIDAN_VARIANTS.map((v) => [v, buildEidan2000Geometry(v)])) as Record<Eidan2000Variant, THREE.BufferGeometry>;
  const group = new THREE.Group();
  group.name = "eidan-2000-formation";
  cars.forEach((car, i) => {
    const mesh = new THREE.Mesh(geometries[car.variant], materials);
    mesh.position.z = -i * EIDAN_2000.pitchM;
    if (car.flip) mesh.rotation.y = Math.PI;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}
