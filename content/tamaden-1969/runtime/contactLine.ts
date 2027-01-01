// 架線（併用軌道の直接吊架式）。
//
// 根拠は Sassy 0112（上通、206号、1969年5月）：道路の両側に立つ柱の
// 間にスパン線を横に張り、トロリ線はスパン線から短い吊り金具で下がる。曲線
// ではスパンが詰まり、トロリ線は柱ごとに外側へ引かれて折れ線になる。
//
// 高さはレール面から測る。トロリ線の下面はデハ200形パンタグラフの舟上端
// （形式図 pantographRaisedContactHeight 4790 mm）と同じ高さに置く。写真で
// 屋根高3.045 mを物差しに測った舟の高さも約4.7 mで、これと合う。2026-10-20
// までトロリ線は5.22 m（根拠なし）にあり、舟から約0.4 m浮いていた。
// 1969年の建築限界の資料（REF-INT-CLEARANCE-ENVELOPE-1969）も、すでに
// 「舟上端＝架線高」としている。
//
// 柱の間隔・スパン線の高さとたるみ・トロリ線の偏位は図面が無く、写真から
// 読んだ宣言値（REC-3）。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { PANTOGRAPH_CONTACT_SHOE_TOP_Y } from "./deha200Geometry.ts";

/** レール面からトロリ線の下面まで。パンタグラフの舟上端と同じ。 */
export const CONTACT_WIRE_HEIGHT_M = PANTOGRAPH_CONTACT_SHOE_TOP_Y;
/** 直線区間の柱（スパン）の間隔。宣言値。 */
export const CONTACT_LINE_SPAN_PITCH_M = 30;
/** 曲線で詰めるときの最短スパン。 */
export const CONTACT_LINE_MIN_SPAN_M = 6;
/** `localSupportsM` の支持へ、手前のどこからスパンを割り直すか（2スパン分）。 */
export const CONTACT_LINE_LOCAL_REACH_M = 2 * CONTACT_LINE_SPAN_PITCH_M;
/** トロリ線を軌道中心から左右へ振る量（パンタの舟を片減りさせないため）。宣言値。 */
export const CONTACT_WIRE_STAGGER_M = 0.15;
/** スパンの間で、トロリ線が軌道中心から外れてよい量。舟の半幅より十分小さく。 */
export const CONTACT_WIRE_MAX_OFFSET_M = 0.25;
/** 柱でスパン線を留める高さ（レール面から）。宣言値。 */
export const SPAN_WIRE_ATTACH_HEIGHT_M = 5.7;
/** スパン線の中央のたるみ。宣言値。 */
export const SPAN_WIRE_SAG_M = 0.3;
/** 柱の高さ（地面から）。写真の柱はスパン線より上へ伸びる。宣言値。 */
export const CONTACT_LINE_POLE_HEIGHT_M = 7.2;
/** 併用軌道で、柱を縁石の線から歩道の側へ立てる量。 */
export const CONTACT_LINE_POLE_KERB_SETBACK_M = 0.44;
/**
 * 柱の足が脇道の口などの車道に落ちるとき、柱を縁石に沿って前後へずらす量（近い順）。写真
 * （0112、1900）では柱はどれも歩道の縁に立ち、車道の中に立つ柱は無い。
 */
export const CONTACT_LINE_POLE_SHIFTS_M = [-2, 2, -4, 4, -6, 6, -8, 8, -10, 10, -12, -14, -16, -18, -20];

/** 前後にずらしても車道に落ちる柱を、道の外へ逃がす量の上限と刻み。 */
const POLE_PUSH_OUT_MAX_M = 2.5;
const POLE_PUSH_OUT_STEP_M = 0.25;
/** 道に沿って渡した線（`LongitudinalCarrierWire`）に、スパン線を留める高さ（レール面から）。5.2〜5.5 m と読んだ。 */
export const CARRIER_WIRE_HEIGHT_M = 5.5;

export const CONTACT_WIRE_RADIUS_M = 0.016;
/** トロリ線をレール面に沿わせるときの線分の長さ。 */
const CONTACT_WIRE_PIECE_M = 5;
/** まっすぐな1本との高さの差がこれ以下なら、分けない。 */
const CONTACT_WIRE_PROFILE_TOLERANCE_M = 0.003;
const CONTACT_WIRE_PROFILE_SAMPLES = 8;
const SPAN_WIRE_RADIUS_M = 0.014;
const SPAN_WIRE_PIECES = 6;

/**
 * 柱を立てられない広い口（国道246号の口）で、線路と並べて道に沿って渡した1本の線。両端の柱のあいだでは、
 * この側に柱は無く、スパン線の端をこの線に留める（『鉄道今昔 よみがえる玉電』24〜25頁・29頁、1969年2月）。
 */
export interface LongitudinalCarrierWire {
  side: 1 | -1;
  /** 線の通る点（距離程の昇順）。両端は柱で、`lateralM` を書かない（柱の横位置のまま）。 */
  points: ReadonlyArray<{ distanceM: number; lateralM?: number }>;
}

export interface ContactLineLayout {
  /** 距離程 `distanceM`、軌道中心からの横 `lateralM` にある、レール面基準の点（y は線形の高さ）。 */
  pointAt: (distanceM: number, lateralM: number) => THREE.Vector3;
  fromM: number;
  toM: number;
  /** 各軌道の中心（route軸からの横位置）。 */
  trackOffsetsM: readonly number[];
  /**
   * 柱の横位置（route軸から、正の値）。`side` は立てる側（+1＝正の lateral、
   * -1＝負）。街路の中心が軌道からずれている道玄坂では左右で違う。
   */
  poleOffsetAt: (distanceM: number, side: 1 | -1) => number;
  /** 線形の高さからレール面までの高さ。 */
  railTopY: number;
  /**
   * 支持の形。`pole`（既定）は両側の柱とスパン線（併用軌道、Sassy 0112）。
   * `portal` は格子の門形（専用軌道、Sassy 0044・0046）。`ceiling` は建物の
   * 天井から吊る（玉電ビルの中）で、`ceilingHeightM` はレール面からの天井の高さ。
   */
  supportStyleAt?: (distanceM: number) => "pole" | "portal" | "ceiling";
  ceilingHeightM?: number;
  /** レール面からトロリ線の下面までの高さが所で変わるときの、その高さと折れ点の距離程。無ければ、どこも CONTACT_WIRE_HEIGHT_M。 */
  wireHeight?: { at: (distanceM: number) => number; breaksM: readonly number[] };
  /** `portal` の柱の上と隅の形。無ければ柱は梁の上面で終わり、方杖も無い（駅の中、Sassy 0044）。 */
  portalDetailAt?: (distanceM: number) => LatticePortalDetail | undefined;
  /** 格子の門形の材質（亜鉛めっきの明るい灰色）。無ければ電線と同じ。 */
  portalMaterial?: THREE.Material;
  /** 柱・碍子・金具の材質。無ければ線と同じ `material`。 */
  structureMaterial?: THREE.Material;
  /** 併用軌道の丸い柱の材質。無ければ `structureMaterial`。 */
  poleMaterial?: THREE.Material;
  /**
   * 柱を立てられない所（脇道の口の車道など）なら真。`foot` は柱の足の点。両側の柱のどちらかが
   * 立てられなければ、その柱の対を `CONTACT_LINE_POLE_SHIFTS_M` だけ前後へずらす。
   */
  poleBlocked?: (distanceM: number, foot: THREE.Vector3) => boolean;
  /**
   * 写真で位置を読んだ支持の距離程（昇順）。支持はここに必ず立ち、そのあいだを
   * `CONTACT_LINE_SPAN_PITCH_M` 以下の等しいスパンで埋める。
   */
  fixedSupportsM?: readonly number[];
  /**
   * 街の中で、写真から位置を読んだ支持の距離程（昇順）。支持はここに必ず立つが、遠くの柱は動かさない：
   * 手前の柱から `CONTACT_LINE_LOCAL_REACH_M` 以内に入ったところで、そこまでを等しいスパンに割る。
   */
  localSupportsM?: readonly number[];
  /** 柱の代わりにスパン線の端を受ける、道に沿った線。両端の距離程は `localSupportsM` にも入れる。 */
  carrierWires?: readonly LongitudinalCarrierWire[];
}

export interface ContactLineSupport {
  distanceM: number;
  /** 各軌道で、このスパンのトロリ線を軌道中心から振る量（正は route の +lateral）。 */
  staggerM: number[];
  /** スパン線の両端の横位置（route 軸から、正の値）。`post` が偽の側は柱でなく、道に沿った線に留まる。 */
  ends: Record<1 | -1, { offsetM: number; post: boolean }>;
}

/** 距離程 `distanceM` で道に沿った線が通る横位置（正の値）。線が無い所と両端の柱では null。 */
export function carrierWireOffsetAt(layout: Pick<ContactLineLayout, "pointAt" | "poleOffsetAt" | "carrierWires">, distanceM: number, side: 1 | -1) {
  const carrier = layout.carrierWires?.find((wire) => wire.side === side
    && distanceM > wire.points[0].distanceM + 1e-6 && distanceM < wire.points[wire.points.length - 1].distanceM - 1e-6);
  if (!carrier) return null;
  const next = carrier.points.findIndex((point) => point.distanceM >= distanceM);
  const [a, b] = [carrier.points[next - 1], carrier.points[next]].map((point) =>
    layout.pointAt(point.distanceM, point.lateralM ?? side * layout.poleOffsetAt(point.distanceM, side)));
  // 線は平面で真っすぐ。軌道に直角なスパン線が、その線と交わる所。
  const centre = layout.pointAt(distanceM, 0);
  const across = layout.pointAt(distanceM, side).sub(centre);
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  return ((a.x - centre.x) * dz - (a.z - centre.z) * dx) / (across.x * dz - across.z * dx);
}

/** route の +lateral から見て、`distanceM` の前後で線路がどちらへ曲がるか（+1、−1、0）。 */
function bendSign(layout: ContactLineLayout, distanceM: number) {
  const a = layout.pointAt(Math.max(layout.fromM, distanceM - 8), 0);
  const b = layout.pointAt(distanceM, 0);
  const c = layout.pointAt(Math.min(layout.toM, distanceM + 8), 0);
  const side = layout.pointAt(distanceM, 1).sub(b);
  // 弦 a→c の中点は弧の内側にある。中点から b へ向かうのが外側。
  const outward = b.clone().sub(a.clone().lerp(c, 0.5));
  outward.y = 0;
  if (outward.length() < 0.02) return 0;
  return outward.dot(side) > 0 ? 1 : -1;
}

/** スパンの間で、トロリ線（直線）が軌道中心から最も外れる量。 */
function worstOffset(layout: ContactLineLayout, fromM: number, toM: number, track: number, staggerFrom: number, staggerTo: number) {
  const a = layout.pointAt(fromM, track + staggerFrom);
  const b = layout.pointAt(toM, track + staggerTo);
  let worst = 0;
  const steps = Math.max(4, Math.ceil((toM - fromM) / 1.5));
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const onWire = a.clone().lerp(b, t);
    const centre = layout.pointAt(fromM + (toM - fromM) * t, track);
    worst = Math.max(worst, Math.hypot(onWire.x - centre.x, onWire.z - centre.z));
  }
  return worst;
}

/**
 * 柱を立てる距離程と、そこでのトロリ線の振り。直線は `CONTACT_LINE_SPAN_PITCH_M`
 * ごと、曲線ではトロリ線が軌道中心から `CONTACT_WIRE_MAX_OFFSET_M` を超えて
 * 外れないところまで詰める。曲線では振りを外側へそろえる（弦は内側へ膨らむ
 * ので、外側から張ると中央で釣り合う）。直線では左右交互。
 */
export function planContactLineSupports(layout: ContactLineLayout): ContactLineSupport[] {
  const staggerAt = (distanceM: number, index: number) => {
    const bend = bendSign(layout, distanceM);
    const sign = bend !== 0 ? bend : (index % 2 === 0 ? 1 : -1);
    return layout.trackOffsetsM.map(() => sign * CONTACT_WIRE_STAGGER_M);
  };
  type Placed = Omit<ContactLineSupport, "ends">;
  const supports: Placed[] = [{ distanceM: layout.fromM, staggerM: staggerAt(layout.fromM, 0) }];
  const fitsAfter = (last: Placed, next: Placed) => layout.trackOffsetsM.every((track, k) =>
    worstOffset(layout, last.distanceM, next.distanceM, track, last.staggerM[k], next.staggerM[k]) <= CONTACT_WIRE_MAX_OFFSET_M);
  const fixed = (layout.fixedSupportsM ?? []).filter((d) => d > layout.fromM + 0.5 && d < layout.toM - 0.5);
  const local = (layout.localSupportsM ?? []).filter((d) => d > layout.fromM + 0.5 && d < layout.toM - 0.5);
  while (supports[supports.length - 1].distanceM < layout.toM - 0.5) {
    const last = supports[supports.length - 1];
    // 次の決まった支持までは、30 m 以下の等しいスパンに割る（端数の短いスパンを作らない）。
    const nextFixed = fixed.find((d) => d > last.distanceM + 1e-6);
    const nextLocal = local.find((d) => d > last.distanceM + 1e-6 && d - last.distanceM <= CONTACT_LINE_LOCAL_REACH_M + 1e-6);
    const target = Math.min(nextFixed ?? Infinity, nextLocal ?? Infinity);
    const gap = target - last.distanceM;
    let span = Number.isFinite(gap)
      ? gap / Math.ceil(gap / CONTACT_LINE_SPAN_PITCH_M - 1e-9)
      : Math.min(CONTACT_LINE_SPAN_PITCH_M, layout.toM - last.distanceM);
    let next: Placed;
    for (;;) {
      const distanceM = last.distanceM + span;
      next = { distanceM, staggerM: staggerAt(distanceM, supports.length) };
      if (fitsAfter(last, next) || span <= CONTACT_LINE_MIN_SPAN_M) break;
      span = Math.max(CONTACT_LINE_MIN_SPAN_M, span * 0.8);
      // 決まった支持の手前に最短より短い端数を残さない：残りが短ければ、そこまでを2つに割る。
      const rest = gap - span;
      if (rest > 1e-6 && rest < CONTACT_LINE_MIN_SPAN_M) span = gap >= 2 * CONTACT_LINE_MIN_SPAN_M ? gap / 2 : gap;
    }
    // 柱が車道に落ちる所では、柱の対を前後へずらす。前へずらすと次のスパンが詰まるだけなので、
    // スパンが最短より短くならず、トロリ線が外れすぎない所だけを選ぶ。どこも車道なら、道の外へ逃がす（endAt）。
    const isFixed = [...fixed, ...local].some((d) => Math.abs(d - next.distanceM) < 1e-6);
    if (!isFixed && layout.poleBlocked && next.distanceM < layout.toM - 0.5 && poleBlockedAt(layout, next.distanceM)) {
      for (const shift of CONTACT_LINE_POLE_SHIFTS_M) {
        const distanceM = next.distanceM + shift;
        if (distanceM - last.distanceM < CONTACT_LINE_MIN_SPAN_M || distanceM > layout.toM - CONTACT_LINE_MIN_SPAN_M) continue;
        const moved = { distanceM, staggerM: staggerAt(distanceM, supports.length) };
        if (shift > 0 && !fitsAfter(last, moved)) continue;
        if (poleBlockedAt(layout, distanceM)) continue;
        next = moved;
        break;
      }
    }
    // 最後の短い端数は前の柱へ寄せず、そのまま終点に立てる。
    supports.push(next);
  }
  return supports.map((support) => ({ ...support, ends: { [-1]: endAt(layout, support.distanceM, -1), 1: endAt(layout, support.distanceM, 1) } as ContactLineSupport["ends"] }));
}

const postBlockedAt = (layout: ContactLineLayout, distanceM: number, side: 1 | -1, offsetM: number) =>
  Boolean(layout.poleBlocked) && (layout.supportStyleAt?.(distanceM) ?? "pole") === "pole"
  && carrierWireOffsetAt(layout, distanceM, side) === null
  && layout.poleBlocked!(distanceM, layout.pointAt(distanceM, side * offsetM));

/** `distanceM` の柱の対のどちらかが立てられない所か。 */
function poleBlockedAt(layout: ContactLineLayout, distanceM: number) {
  return ([-1, 1] as const).some((side) => postBlockedAt(layout, distanceM, side, layout.poleOffsetAt(distanceM, side)));
}

/** スパン線の片側の端。柱の足がまだ車道に落ちていれば、近くで外れる所まで道の外へ逃がす。無ければそのまま。 */
function endAt(layout: ContactLineLayout, distanceM: number, side: 1 | -1) {
  const onCarrier = carrierWireOffsetAt(layout, distanceM, side);
  if (onCarrier !== null) return { offsetM: onCarrier, post: false };
  const kerbside = layout.poleOffsetAt(distanceM, side);
  for (let push = 0; push <= POLE_PUSH_OUT_MAX_M + 1e-9; push += POLE_PUSH_OUT_STEP_M) {
    if (!postBlockedAt(layout, distanceM, side, kerbside + push)) return { offsetM: kerbside + push, post: true };
  }
  return { offsetM: kerbside, post: true };
}

/**
 * 柱の足が来うる点（世界座標）。柱を1本ずらすと先の柱もみなずれるので、`fromM`–`toM` を 0.5 mごとに
 * 両側とも、道の外へ逃がす先（endAt）まで。路面の索引の格子を集めるために使う：索引に無い格子は
 * 「車道でない」と答えるので、ここが足りないと、逃がした柱が車道に立ったままになる。
 */
export function contactLinePoleCandidatePoints(layout: Pick<ContactLineLayout, "pointAt" | "poleOffsetAt">, fromM: number, toM: number) {
  const points: THREE.Vector3[] = [];
  for (let d = fromM; d <= toM; d += 0.5) {
    for (const side of [-1, 1] as const) {
      const kerbside = layout.poleOffsetAt(d, side);
      for (let push = 0; push <= POLE_PUSH_OUT_MAX_M + 1e-9; push += 0.5) points.push(layout.pointAt(d, side * (kerbside + push)));
    }
  }
  return points;
}

/** スパン線の点（両柱の間の放物線）。`t` は0–1。 */
function spanWirePoint(left: THREE.Vector3, right: THREE.Vector3, t: number) {
  const point = left.clone().lerp(right, t);
  point.y -= 4 * SPAN_WIRE_SAG_M * t * (1 - t);
  return point;
}

/** 門形の梁の下面（レール面から）。Sassy 0046ではトロリ線の1 mほど上。宣言値。 */
export const PORTAL_BEAM_UNDERSIDE_M = 5.9;
const PORTAL_BEAM_DEPTH_M = 0.55;
const PORTAL_MEMBER_WIDTH_M = 0.36;

/** 2点を結ぶ角材（細い直方体）。 */
function rod(a: THREE.Vector3, b: THREE.Vector3, size: number) {
  const direction = b.clone().sub(a);
  const length = direction.length();
  const geometry = new THREE.BoxGeometry(size, length, size);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
  geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return geometry;
}

/**
 * 門形の柱の上と、梁と柱の隅の形。写真で門形ごとに違う（駅の中の0044には無く、
 * 専用軌道の Sassy 0046・0049 にはある）。寸法は写真から読んだ宣言値で、呼ぶ側が持つ。
 */
export interface LatticePortalDetail {
  /** 柱が梁の上面から上へ突き出す長さ。 */
  postAboveBeamM: number;
  /** 柱の頭から内側へ出す腕（き電線の支え）の長さ。腕の先から梁の上面へ縦材を下ろす。0 なら無し。 */
  feederArmM: number;
  /** 弧の方杖を付ける柱（+1＝+x の柱、−1＝−x の柱）。 */
  kneeBraceSides: readonly (1 | -1)[];
  /** 弧の方杖の、柱の内面から梁に付く所までの横の長さと、梁の下面から柱に付く所までの縦の長さ。 */
  kneeBraceWidthM: number;
  kneeBraceHeightM: number;
}

/**
 * 格子の門形（Sassy 0044・0046・東急フォトミュージアム 品番02088001741）。原点は軌道中心のレール面、x が横、
 * z が線路方向。柱は四隅の主材と、2面にジグザグの斜材。梁は上下の主材と、
 * 前後の面にジグザグの斜材（写真では X 形に見える菱形の連続）。
 */
export function createLatticePortalGeometry(leftX: number, rightX: number, beamUndersideY: number, detail?: LatticePortalDetail) {
  const parts: THREE.BufferGeometry[] = [];
  const w = PORTAL_MEMBER_WIDTH_M / 2;
  const chord = 0.06;
  const lace = 0.035;
  const beamTopY = beamUndersideY + PORTAL_BEAM_DEPTH_M;
  const topY = beamTopY + (detail?.postAboveBeamM ?? 0);
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const x of [leftX, rightX]) {
    for (const [dx, dz] of [[-w, -w], [w, -w], [-w, w], [w, w]]) parts.push(rod(v(x + dx, 0, dz), v(x + dx, topY, dz), chord));
    // 線路方向から見える2面（±z）と、横から見える2面（±x）に斜材。
    const step = 0.5;
    for (let y = 0, k = 0; y + step <= topY + 1e-6; y += step, k += 1) {
      const s = k % 2 === 0 ? 1 : -1;
      for (const dz of [-w, w]) parts.push(rod(v(x - s * w, y, dz), v(x + s * w, y + step, dz), lace));
      for (const dx of [-w, w]) parts.push(rod(v(x + dx, y, -s * w), v(x + dx, y + step, s * w), lace));
    }
  }
  // 梁：柱の外面から外面まで。
  const from = leftX - w;
  const to = rightX + w;
  for (const y of [beamUndersideY, beamTopY]) for (const dz of [-w, w]) parts.push(rod(v(from, y, dz), v(to, y, dz), chord));
  const panels = Math.max(2, Math.round((to - from) / 0.55));
  const pitch = (to - from) / panels;
  for (let i = 0; i < panels; i += 1) {
    const x0 = from + i * pitch;
    const [ya, yb] = i % 2 === 0 ? [beamUndersideY, beamTopY] : [beamTopY, beamUndersideY];
    for (const dz of [-w, w]) parts.push(rod(v(x0, ya, dz), v(x0 + pitch, yb, dz), lace));
    parts.push(rod(v(x0, beamUndersideY, -w), v(x0, beamUndersideY, w), lace));
  }
  if (detail) {
    for (const [side, x] of [[-1, leftX], [1, rightX]] as const) {
      const inward = -side;
      const face = x + inward * w;
      // 柱の頭の腕と、腕の先から梁の上面へ下ろす縦材（Sassy 0046・0049：柱の内側に四角い枠）。
      if (detail.feederArmM > 0 && detail.postAboveBeamM > 0) {
        const tip = face + inward * detail.feederArmM;
        for (const y of [topY - 0.05, beamTopY + detail.postAboveBeamM * 0.45]) parts.push(rod(v(face, y, 0), v(tip, y, 0), chord));
        parts.push(rod(v(tip, beamTopY, 0), v(tip, topY - 0.05, 0), chord));
      }
      // 弧の方杖：梁の下面から柱の内面へ、四分の楕円で下りる（Sassy 0046・0049 の北の柱）。
      if (detail.kneeBraceSides.includes(side)) {
        const pieces = 10;
        for (const dz of [-w, w]) {
          for (let i = 0; i < pieces; i += 1) {
            const at = (k: number) => {
              const a = (k / pieces) * Math.PI / 2;
              return v(face + inward * detail.kneeBraceWidthM * (1 - Math.sin(a)), beamUndersideY - detail.kneeBraceHeightM * (1 - Math.cos(a)), dz);
            };
            parts.push(rod(at(i), at(i + 1), 0.09));
          }
        }
      }
    }
  }
  const merged = mergeGeometries(parts)!;
  parts.forEach((part) => part.dispose());
  return merged;
}

export interface ContactLineStats {
  poleCount: number;
  spanCount: number;
  wireSegmentCount: number;
  drawCalls: number;
}

/**
 * 柱・電線（トロリ線・スパン線・吊り金具）・碍子・金具を、それぞれ1つの
 * InstancedMesh で描く（4 draw call）。
 */
export function createContactLine(parent: THREE.Object3D, material: THREE.Material, layout: ContactLineLayout): ContactLineStats {
  const supports = planContactLineSupports(layout);
  const contactYAt = (distanceM: number) => layout.railTopY + (layout.wireHeight?.at(distanceM) ?? CONTACT_WIRE_HEIGHT_M) + CONTACT_WIRE_RADIUS_M;

  const poleMatrices: THREE.Matrix4[] = [];
  const wireMatrices: THREE.Matrix4[] = [];
  const insulatorMatrices: THREE.Matrix4[] = [];
  const fittingMatrices: THREE.Matrix4[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const segment = (from: THREE.Vector3, to: THREE.Vector3, radius: number, into = wireMatrices) => {
    const direction = to.clone().sub(from);
    const length = direction.length();
    if (length < 1e-4) return;
    into.push(new THREE.Matrix4().compose(
      from.clone().lerp(to, 0.5),
      new THREE.Quaternion().setFromUnitVectors(up, direction.divideScalar(length)),
      new THREE.Vector3(radius, length, radius),
    ));
  };
  const at = (distanceM: number, lateralM: number, heightM: number) => {
    const point = layout.pointAt(distanceM, lateralM);
    point.y += heightM;
    return point;
  };

  /**
   * 支持から支持へのトロリ線。横の位置は2点を結ぶまっすぐな線のまま、高さだけをレール面に沿わせる。
   * 線路が縦に曲がる所で1本の線分にすると、舟の上端（レール面から CONTACT_WIRE_HEIGHT_M）と線の下面が
   * 離れたり食い込んだりする（測った所：道玄坂上で −86 mm、上通で ＋94 mm）。実物は吊りの長さで高さを
   * そろえ、残る差はパンタグラフが上下して吸う。上下させるのは渋谷の駅のまわりだけなので、線の側をレール面に合わせる。
   * 縦の曲がりが小さい所は、1本のまま。線の高さが変わる所（`wireHeight`）では、折れ点で分ける。返すのは線分の数。
   */
  const contactWire = (fromM: number, fromLateralM: number, toM: number, toLateralM: number): number => {
    const breakM = layout.wireHeight?.breaksM.find((d) => d > fromM + 1e-6 && d < toM - 1e-6);
    if (breakM !== undefined) {
      const lateralM = THREE.MathUtils.mapLinear(breakM, fromM, toM, fromLateralM, toLateralM);
      return contactWire(fromM, fromLateralM, breakM, lateralM) + contactWire(breakM, lateralM, toM, toLateralM);
    }
    const from = at(fromM, fromLateralM, contactYAt(fromM));
    const to = at(toM, toLateralM, contactYAt(toM));
    const onProfile = (t: number) => {
      const point = from.clone().lerp(to, t);
      const distanceM = THREE.MathUtils.lerp(fromM, toM, t);
      point.y = at(distanceM, THREE.MathUtils.lerp(fromLateralM, toLateralM, t), contactYAt(distanceM)).y;
      return point;
    };
    let worstM = 0;
    for (let i = 1; i < CONTACT_WIRE_PROFILE_SAMPLES; i += 1) {
      const t = i / CONTACT_WIRE_PROFILE_SAMPLES;
      worstM = Math.max(worstM, Math.abs(onProfile(t).y - THREE.MathUtils.lerp(from.y, to.y, t)));
    }
    const pieces = worstM <= CONTACT_WIRE_PROFILE_TOLERANCE_M ? 1 : Math.max(2, Math.ceil(Math.abs(toM - fromM) / CONTACT_WIRE_PIECE_M));
    let previous = from;
    for (let i = 1; i <= pieces; i += 1) {
      const point = i === pieces ? to : onProfile(i / pieces);
      segment(previous, point, CONTACT_WIRE_RADIUS_M);
      previous = point;
    }
    return pieces;
  };

  let wireSegmentCount = 0;
  // 門形は横幅ごとに1つの形を作り、同じ幅の門形を instancing する。
  const portalsBySpan = new Map<string, { left: number; right: number; detail?: LatticePortalDetail; matrices: THREE.Matrix4[] }>();
  supports.forEach((support, index) => {
    const style = layout.supportStyleAt?.(support.distanceM) ?? "pole";
    // 左右の柱の横位置。span線は負の側（left）から正の側（right）へ張る。
    const negativeOffset = support.ends[-1].offsetM;
    const positiveOffset = support.ends[1].offsetM;
    const span = negativeOffset + positiveOffset;
    if (style !== "pole") {
      const base = at(support.distanceM, 0, layout.railTopY);
      const ahead = layout.pointAt(Math.min(layout.toM, support.distanceM + 1), 0).sub(layout.pointAt(Math.max(layout.fromM, support.distanceM - 1), 0));
      const yaw = Math.atan2(ahead.x, ahead.z);
      const orient = new THREE.Quaternion().setFromAxisAngle(up, yaw);
      const topY = style === "portal" ? PORTAL_BEAM_UNDERSIDE_M : (layout.ceilingHeightM ?? PORTAL_BEAM_UNDERSIDE_M);
      if (style === "portal") {
        const detail = layout.portalDetailAt?.(support.distanceM);
        const key = `${(-negativeOffset).toFixed(2)}:${positiveOffset.toFixed(2)}:${detail ? JSON.stringify(detail) : ""}`;
        if (!portalsBySpan.has(key)) portalsBySpan.set(key, { left: -negativeOffset, right: positiveOffset, detail, matrices: [] });
        // 門形の局所 +x は route の +lateral。
        portalsBySpan.get(key)!.matrices.push(new THREE.Matrix4().compose(base, orient, new THREE.Vector3(1, 1, 1)));
      }
      layout.trackOffsetsM.forEach((track, k) => {
        const lateral = track + support.staggerM[k];
        const hangerFoot = at(support.distanceM, lateral, contactYAt(support.distanceM));
        const hangerTop = at(support.distanceM, lateral, layout.railTopY + topY);
        segment(hangerTop, hangerFoot, SPAN_WIRE_RADIUS_M * 1.6);
        fittingMatrices.push(new THREE.Matrix4().compose(hangerTop, new THREE.Quaternion(), new THREE.Vector3(0.12, 0.08, 0.12)));
        fittingMatrices.push(new THREE.Matrix4().compose(hangerFoot, new THREE.Quaternion(), new THREE.Vector3(0.05, 0.07, 0.16)));
        // 駅の中は梁のすぐ下に線が通り、吊りの碍子の入る高さが無い。
        if (hangerTop.y - hangerFoot.y > 0.45) insulatorMatrices.push(new THREE.Matrix4().compose(hangerTop.clone().setY(hangerTop.y - 0.25), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)));
        wireSegmentCount += 1;
        const next = supports[index + 1];
        if (!next) return;
        wireSegmentCount += contactWire(support.distanceM, track + support.staggerM[k], next.distanceM, track + next.staggerM[k]);
      });
      return;
    }
    const attachAt = (from: ContactLineSupport, side: 1 | -1) => at(from.distanceM, side * from.ends[side].offsetM,
      layout.railTopY + (from.ends[side].post ? SPAN_WIRE_ATTACH_HEIGHT_M : CARRIER_WIRE_HEIGHT_M));
    const left = attachAt(support, -1);
    const right = attachAt(support, 1);
    for (const [side, attach] of [[-1, left], [1, right]] as const) {
      // 道に沿った線：隣のスパンの端どうしを結ぶ。両端の柱から始まって柱で終わる。
      const following = supports[index + 1];
      if (following && !(support.ends[side].post && following.ends[side].post)) {
        segment(attach, attachAt(following, side), SPAN_WIRE_RADIUS_M);
        wireSegmentCount += 1;
      }
      if (support.ends[side].post) {
        const foot = at(support.distanceM, side < 0 ? -negativeOffset : positiveOffset, 0);
        poleMatrices.push(new THREE.Matrix4().compose(
          foot.clone().setY(foot.y + CONTACT_LINE_POLE_HEIGHT_M / 2),
          new THREE.Quaternion(),
          new THREE.Vector3(1, CONTACT_LINE_POLE_HEIGHT_M, 1),
        ));
      }
      // 柱（か、道に沿った線）の留め金具と、そこから0.6 m内側の引留碍子。
      const clampM = support.ends[side].post ? 0.22 : 0.1;
      fittingMatrices.push(new THREE.Matrix4().compose(attach, new THREE.Quaternion(), new THREE.Vector3(clampM, 0.12, clampM)));
      const insulatorAt = spanWirePoint(left, right, side < 0 ? 0.6 / span : 1 - 0.6 / span);
      const along = right.clone().sub(left).normalize();
      insulatorMatrices.push(new THREE.Matrix4().compose(
        insulatorAt,
        new THREE.Quaternion().setFromUnitVectors(up, along),
        new THREE.Vector3(1, 1, 1),
      ));
    }
    for (let piece = 0; piece < SPAN_WIRE_PIECES; piece += 1) {
      segment(spanWirePoint(left, right, piece / SPAN_WIRE_PIECES), spanWirePoint(left, right, (piece + 1) / SPAN_WIRE_PIECES), SPAN_WIRE_RADIUS_M);
      wireSegmentCount += 1;
    }
    layout.trackOffsetsM.forEach((track, k) => {
      const lateral = track + support.staggerM[k];
      const hangerTop = spanWirePoint(left, right, (lateral + negativeOffset) / span);
      const hangerFoot = at(support.distanceM, lateral, contactYAt(support.distanceM));
      // スパン線の高さは柱の足の高さで決まり、トロリ線は線形の高さで決まる。
      // 坂ではその差だけ吊り金具の長さが変わる。
      segment(hangerTop, hangerFoot, SPAN_WIRE_RADIUS_M);
      fittingMatrices.push(new THREE.Matrix4().compose(hangerFoot, new THREE.Quaternion(), new THREE.Vector3(0.05, 0.07, 0.16)));
      wireSegmentCount += 1;
      const next = supports[index + 1];
      if (!next) return;
      wireSegmentCount += contactWire(support.distanceM, track + support.staggerM[k], next.distanceM, track + next.staggerM[k]);
    });
  });

  const meshes = [
    { name: "overhead-poles-instanced", geometry: new THREE.CylinderGeometry(0.075, 0.11, 1, 10), matrices: poleMatrices, material: layout.poleMaterial ?? layout.structureMaterial },
    { name: "overhead-wires-instanced", geometry: new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), matrices: wireMatrices },
    { name: "overhead-insulators-instanced", geometry: new THREE.CylinderGeometry(0.045, 0.045, 0.24, 8), matrices: insulatorMatrices, material: layout.structureMaterial },
    { name: "overhead-fittings-instanced", geometry: new THREE.BoxGeometry(1, 1, 1), matrices: fittingMatrices, material: layout.structureMaterial },
    // 名前は横幅で付ける。組み直すとき、同じ名前の物へ中身を写すので（instancedReuse.ts）、形が違えば名前も違う。
    ...[...portalsBySpan].map(([key, portal]) => ({
      name: `overhead-lattice-portals-${key}`,
      geometry: createLatticePortalGeometry(portal.left, portal.right, PORTAL_BEAM_UNDERSIDE_M, portal.detail),
      matrices: portal.matrices,
      material: layout.portalMaterial,
    })),
  ].filter(({ matrices }) => matrices.length > 0).map(({ name, geometry, matrices, material: own }: { name: string; geometry: THREE.BufferGeometry; matrices: THREE.Matrix4[]; material?: THREE.Material }) => {
    const mesh = new THREE.InstancedMesh(geometry, own ?? material, matrices.length);
    mesh.name = name;
    matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData = { partClass: "overhead-line", performanceClass: "instanced-static" };
    parent.add(mesh);
    return mesh;
  });
  return { poleCount: poleMatrices.length, spanCount: supports.length, wireSegmentCount, drawCalls: meshes.length };
}
