// 線路の断面を線形に沿って押し出す。
//
// 2026-10-20まで、レールは全線で半径46 mmの丸い管だった。上端はレール面の
// 基準から+0.081 mにあり、道路（約−0.08〜−0.14 m）より10〜16 cm上に乗って
// いた。車輪の踏面（+0.025 m）はそれより約6 cm下で、レールに沈んでいた。
//
// 今の高さの基準：レール面は車輪の踏面の高さ（WHEEL_CENTER_Y − WHEEL_RADIUS）。
//
// 断面は2種類：
// - 専用軌道・構内：平底レール（37 kgレールの寸法）。枕木の上に載る。
// - 併用軌道：路面に埋めたレール。Sassy 0112（上通、1969年5月）では
//   レールはアスファルトと同じ面にあり、1本のレールが頭と溝の2本線に見える。
//   上から見える部分だけを作る：磨かれた頭、その内側（軌間側）の溝、溝の
//   内側の縁。溝の寸法は写真からは測れないので一般的な値（宣言値）。
import * as THREE from "three";

import { WHEEL_CENTER_Y, WHEEL_RADIUS } from "./deha200Running.ts";

/** 線形の高さからレール面まで。車輪の踏面が載る高さ。 */
export const RAIL_TOP_Y = WHEEL_CENTER_Y - WHEEL_RADIUS;
/** 軌道中心からレール中心まで（軌間1372 mm）。 */
export const RAIL_HALF_GAUGE_M = 0.686;

/** 37 kgレール（JIS 37A）の断面。レール中心・レール面を原点に、(横, 高さ)。 */
export const FLAT_BOTTOM_RAIL_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [-0.0314, 0], [0.0314, 0], [0.0314, -0.036], [0.0068, -0.048], [0.0068, -0.098],
  [0.0611, -0.111], [0.0611, -0.1222], [-0.0611, -0.1222], [-0.0611, -0.111],
  [-0.0068, -0.098], [-0.0068, -0.048], [-0.0314, -0.036],
];
/** 平底レールの高さ。枕木の上面はレール面からこれだけ下。 */
export const FLAT_BOTTOM_RAIL_HEIGHT_M = 0.1222;
/**
 * 木まくらぎの幅（線路の方向）。写真 Sassy 0046（信号所の脇から西）の
 * 手前で、見えている上面の幅は枕木の間隔の30〜35%。間隔0.6 mなら0.18〜0.21 m。
 * 2026-11-02まで0.24 m（間隔の40%）。
 */
export const SLEEPER_WIDTH_M = 0.21;
/**
 * 木まくらぎの長さ。Sassy 0046では端が2.2〜2.35 mの位置に写り、1741（運転台から東）では
 * 2線のあいだに砂利だけの帯がはっきり残って短めに見える。間を取って2.2 m
 * （作者、2026-11-02）。2線の枕木の端のすき間は0.6 m。2026-11-02まで2.1 m。
 */
export const SLEEPER_LENGTH_M = 2.2;

/** 埋め込みレール（宣言値）。 */
export const EMBEDDED_RAIL = Object.freeze({
  /** 頭の上面の幅。 */
  headWidthM: 0.055,
  /** 頭のうち車輪が当たって光る幅（中央）。 */
  runningBandM: 0.036,
  /** 溝（フランジの通り道）の幅と深さ。 */
  grooveWidthM: 0.04,
  grooveDepthM: 0.04,
  /** 溝の内側の縁（ガード）の上面の幅。 */
  lipWidthM: 0.014,
  /** 舗装の面はレール面からこれだけ下（頭が光を拾う程度）。 */
  pavingBelowRailM: 0.003,
});

/**
 * 併用軌道の舗装の横断形。外側のレールから `marginM` までがレール面の高さで、これが
 * 軌道敷（軌道建設規程 第11条：レールの間と左右各610 mm を道路と同じ構造にする）。
 * 2026-11-02まで0.5 m（宣言値）。その外 `skirtM` で `skirtDropM` 下がって道路の面へ
 * なじむ（宣言値）。1969年版では、車道が縁からレール面の高さで続くので（crownedRoad1969.ts）、このすり付けは
 * 車道の下に隠れる。見えるのは2025年版と、道玄坂上の交差点だけ。
 */
export const EMBEDDED_PAVING = Object.freeze({ marginM: 0.61, skirtM: 2.5, skirtDropM: 0.22 });

/** 軌道中心から `lateralM` の所の併用軌道の舗装面の高さ（レール面から、下が負）。 */
export function embeddedSurfaceOffsetM(lateralM: number, trackSpacingM: number) {
  const paving = -EMBEDDED_RAIL.pavingBelowRailM;
  const outer = trackSpacingM / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;
  const a = Math.abs(lateralM);
  if (a <= outer) return paving;
  const t = Math.min(1, (a - outer) / EMBEDDED_PAVING.skirtM);
  return paving + (-EMBEDDED_PAVING.skirtDropM - paving) * t;
}

/** 押し出す1断面の位置と向き。lateral は水平、up は鉛直。 */
export interface SweepFrame {
  origin: THREE.Vector3;
  lateral: THREE.Vector3;
  distanceM: number;
}

export type ProfilePoint = readonly [number, number];

/** 断面の1辺。辺ごとに頂点を分けるので、角は立ったまま、長手方向にはなめらか。 */
interface ProfileEdge {
  a: ProfilePoint;
  b: ProfilePoint;
  /** 面の色の倍率（頂点色）。1辺でも持てば、その geometry に `color` を付ける（無い辺は1）。 */
  tone?: readonly [number, number, number];
}

const UP = new THREE.Vector3(0, 1, 0);

/**
 * 辺の並びを `frames` に沿って押し出す。辺の外側（a→b を右へ見る側）が表。
 * 閉じた断面は反時計回り（横を右、高さを上として）なら外向きになる。
 */
function sweepEdges(frames: readonly SweepFrame[], edges: readonly ProfileEdge[], uvScale?: { across: number; acrossOffset: number; along: number }) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const toned = edges.some((edge) => edge.tone);
  const indices: number[] = [];
  const point = new THREE.Vector3();
  for (const edge of edges) {
    const base = positions.length / 3;
    for (const frame of frames) {
      for (const [lat, y] of [edge.a, edge.b]) {
        point.copy(frame.origin).addScaledVector(frame.lateral, lat).addScaledVector(UP, y);
        positions.push(point.x, point.y, point.z);
        if (toned) colors.push(...(edge.tone ?? [1, 1, 1]));
        if (uvScale) uvs.push((lat + uvScale.acrossOffset) / uvScale.across, frame.distanceM / uvScale.along);
      }
    }
    for (let i = 0; i < frames.length - 1; i += 1) {
      const a0 = base + i * 2;
      indices.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  if (uvScale) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  if (toned) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function closedEdges(profile: readonly ProfilePoint[]): ProfileEdge[] {
  let area = 0;
  profile.forEach(([x0, y0], i) => {
    const [x1, y1] = profile[(i + 1) % profile.length];
    area += x0 * y1 - x1 * y0;
  });
  const ordered = area >= 0 ? profile : [...profile].reverse();
  return ordered.map((a, i) => ({ a, b: ordered[(i + 1) % ordered.length] }));
}

/** 閉じた断面（レールなど）を押し出す。 */
export function sweepClosedProfile(frames: readonly SweepFrame[], profile: readonly ProfilePoint[]) {
  return sweepEdges(frames, closedEdges(profile));
}

/** 距離程の列から押し出しの断面を作る。`pointAt` は線形上の点（y はレール面の基準）。 */
export function routeFrames(
  pointAt: (distanceM: number, lateralM: number) => THREE.Vector3,
  fromM: number,
  toM: number,
  stepM: number,
  lateralM = 0,
  yOffset = 0,
): SweepFrame[] {
  const count = Math.max(1, Math.ceil((toM - fromM) / stepM));
  return framesAtStations(pointAt, Array.from({ length: count + 1 }, (_, i) => fromM + ((toM - fromM) * i) / count), lateralM, yOffset);
}

/** routeFrames と同じ断面を、与えた距離程に作る（線路は `trackStations` で曲線だけ細かくする）。 */
export function framesAtStations(
  pointAt: (distanceM: number, lateralM: number) => THREE.Vector3,
  stationsM: readonly number[],
  lateralM = 0,
  yOffset = 0,
): SweepFrame[] {
  return stationsM.map((distanceM) => {
    const origin = pointAt(distanceM, lateralM);
    const lateral = pointAt(distanceM, lateralM + 1).sub(origin);
    lateral.y = 0;
    lateral.normalize();
    origin.y += yOffset;
    return { origin, lateral, distanceM };
  });
}

/** 曲線（中心線）に沿った断面。lateral は水平の接線を右へ回したもの（worldPoint と同じ向き）。 */
export function curveFrames(curve: THREE.Curve<THREE.Vector3>, segments: number, yOffset = 0): SweepFrame[] {
  const length = curve.getLength();
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments;
    const origin = curve.getPointAt(t);
    origin.y += yOffset;
    const tangent = curve.getTangentAt(t);
    const lateral = new THREE.Vector3(tangent.z, 0, -tangent.x).normalize();
    return { origin, lateral, distanceM: t * length };
  });
}

/**
 * 併用軌道の敷石（複線ぶん、横 ±halfWidthM）。舗装の面より `liftM` 上に、レールの
 * 頭・溝・ガードの所を抜いた帯として押し出す。uv はメートル（横位置、距離程）。
 */
export function embeddedSettGeometry(
  frames: readonly SweepFrame[],
  trackOffsetsM: readonly number[],
  halfWidthM: number,
  liftM = 0.002,
) {
  const r = EMBEDDED_RAIL;
  const y = -r.pavingBelowRailM + liftM;
  const h = r.headWidthM / 2;
  const reach = r.grooveWidthM + r.lipWidthM;
  // レールごとに塞がる区間。溝とガードは軌間の内側。
  const blocked = trackOffsetsM.flatMap((track) => [track - RAIL_HALF_GAUGE_M, track + RAIL_HALF_GAUGE_M].map((rail) => (
    track > rail ? [rail - h, rail + h + reach] : [rail - h - reach, rail + h]
  ))).sort((a, b) => a[0] - b[0]);
  const edges: ProfileEdge[] = [];
  let from = -halfWidthM;
  for (const [a, b] of [...blocked, [halfWidthM, halfWidthM]]) {
    // 上向きの面になるよう、横の大きい側から小さい側へ。
    if (a - from > 0.005) edges.push({ a: [a, y], b: [from, y] });
    from = Math.max(from, b);
  }
  return sweepEdges(frames, edges, { across: 1, acrossOffset: 0, along: 1 });
}

/**
 * 車道の中の平底レールの、軌間の側の溝（フランジの通り道）の暗い帯。舗装は切らずに、頭のすぐ内側へ薄く載せる。
 * 併用軌道の本線は溝まで断面で作る（embeddedTrackGeometry）。渡り線と分かれは、舗装を切らないのでこの帯で代える。
 * `gaugeSide` は軌間の側（lateral の正が＋1）、`dropM` はレール面からの下がり。
 */
export function roadGrooveGeometry(frames: readonly SweepFrame[], gaugeSide: number, dropM: number) {
  const from = EMBEDDED_RAIL.headWidthM / 2;
  const [near, far] = [gaugeSide * from, gaugeSide * (from + EMBEDDED_RAIL.grooveWidthM)];
  // 上向きの面になるよう、横の大きい側から小さい側へ。
  return sweepEdges(frames, [{ a: [Math.max(near, far), -dropM], b: [Math.min(near, far), -dropM] }]);
}

/** 平底レール1本。frames の原点はレール中心のレール面。 */
export function flatBottomRailGeometry(frames: readonly SweepFrame[]) {
  return sweepClosedProfile(frames, FLAT_BOTTOM_RAIL_PROFILE);
}

/**
 * 平底レールの頭の上面のうち、車輪が踏んで光る幅の半分（宣言値、埋め込みレールの
 * runningBandM と同じ36 mm）。その外の頭の角・腹・底は錆と汚れで鈍い。
 */
export const FLAT_BOTTOM_TREAD_HALF_M = EMBEDDED_RAIL.runningBandM / 2;

/**
 * 平底レールの横の、面ごとの色の倍率（頂点色。材質 railMat の色に掛ける）。材質も絵も増やさずに、
 * 頭・腹・底を分ける。
 *
 * 写真 Sassy 0046（信号所の脇から西、手前の南の線。白黒）を、レールを横切る向きに測った明るさ
 * （線形の値、頭の上面の踏面を1として）：踏面の脇 0.43、頭の横から腹 0.06〜0.08、底と際の砂利 0.03〜0.08。
 * 明るいのは頭の上面だけで、頭の下は腹も底もまとめて暗い。腹がいちばん暗いのは、頭のひさしの陰になるため。
 * - 頭の上面の角（踏面の外）：車輪が踏まない所。錆びず、油と鉄粉の膜で鈍い鋼の色（暖色を抜く）。
 * - 頭の横：錆の地。
 * - 頭の下のあご・腹：頭の陰。錆と油で最も暗い。
 * - 底の上面：鉄粉と砂が載って、腹より明るい錆茶。
 * 比は 0046 の見えからの宣言値（白黒なので、色みは二子玉川のカラー写真の「レールの脇は暖色」だけが根拠）。
 */
const RAIL_SIDE_TONE = Object.freeze({
  headCorner: [1.9, 2.0, 2.15],
  headSide: [1, 1, 1],
  underHead: [0.5, 0.5, 0.52],
  web: [0.62, 0.6, 0.6],
  footTop: [1.05, 0.98, 0.92],
  footEdge: [0.75, 0.74, 0.74],
} as const satisfies Record<string, readonly [number, number, number]>);

/** 平底レールの断面の辺が、どの面か（高さで分ける。FLAT_BOTTOM_RAIL_PROFILE の節の高さ）。 */
function railSideTone(a: ProfilePoint, b: ProfilePoint) {
  const top = Math.max(a[1], b[1]);
  const bottom = Math.min(a[1], b[1]);
  if (bottom === 0) return RAIL_SIDE_TONE.headCorner;
  if (top === 0) return RAIL_SIDE_TONE.headSide;
  if (bottom >= -0.048) return RAIL_SIDE_TONE.underHead;
  if (bottom >= -0.098) return RAIL_SIDE_TONE.web;
  if (bottom >= -0.111) return RAIL_SIDE_TONE.footTop;
  return RAIL_SIDE_TONE.footEdge;
}

/**
 * 平底レール1本を、踏面（頭の上面の中央）とそれ以外に分けて押し出す。材質を分ける
 * ため（踏面は磨かれた鋼、横は錆びた鋼）。2つを合わせると flatBottomRailGeometry と同じ形。
 * 横には面ごとの色の倍率を頂点色で持たせる（RAIL_SIDE_TONE）。
 */
export function flatBottomRailParts(frames: readonly SweepFrame[]) {
  const tread: ProfileEdge[] = [];
  const side: ProfileEdge[] = [];
  const w = FLAT_BOTTOM_TREAD_HALF_M;
  for (const edge of closedEdges(FLAT_BOTTOM_RAIL_PROFILE)) {
    if (edge.a[1] !== 0 || edge.b[1] !== 0) {
      side.push({ ...edge, tone: railSideTone(edge.a, edge.b) });
      continue;
    }
    // 頭の上面を [角・踏面・角] の3つに割る。向きは元の辺のまま。
    const dir = Math.sign(edge.b[0] - edge.a[0]);
    const p1: ProfilePoint = [-w * dir, 0];
    const p2: ProfilePoint = [w * dir, 0];
    side.push({ a: edge.a, b: p1, tone: RAIL_SIDE_TONE.headCorner });
    tread.push({ a: p1, b: p2 });
    side.push({ a: p2, b: edge.b, tone: RAIL_SIDE_TONE.headCorner });
  }
  return { tread: sweepEdges(frames, tread), side: sweepEdges(frames, side) };
}

/** 溝の底の色（砂と油）。 */
export const GROOVE_COLOR = 0x1d1b18;

export type EmbeddedTrackPart = "paving" | "running" | "steel" | "groove";

/**
 * 併用軌道の舗装面（複線ぶん）。route軸からの横位置で、外側から内側へ：
 * すり付け → 舗装 → [縁・溝・頭] × 各レール → 舗装 … を1本の断面として
 * 押し出し、面の種類ごとの geometry を返す。
 *
 * `pavingHalfWidthM` までがレール面の高さの舗装で、その外 `skirtM` で
 * `skirtDropM` 下がって道路へなじむ（道路は線路より約0.1 m低い）。
 */
export function embeddedTrackGeometries(
  frames: readonly SweepFrame[],
  trackOffsetsM: readonly number[],
  options: { pavingHalfWidthM: number; skirtM: number; skirtDropM: number },
): Record<EmbeddedTrackPart, THREE.BufferGeometry> {
  const r = EMBEDDED_RAIL;
  const top = 0;
  const paving = -r.pavingBelowRailM;
  const floor = -r.grooveDepthM;
  const rails = trackOffsetsM.flatMap((track) => [track - RAIL_HALF_GAUGE_M, track + RAIL_HALF_GAUGE_M].map((rail) => ({ rail, gaugeSide: Math.sign(track - rail) })));
  rails.sort((a, b) => a.rail - b.rail);
  // 部位の区間（横の小さい順）。各区間は [from, to, y, part]。
  const spans: Array<[number, number, number, EmbeddedTrackPart]> = [];
  for (const { rail, gaugeSide } of rails) {
    const h = r.headWidthM / 2;
    const band = r.runningBandM / 2;
    const head: Array<[number, number, number, EmbeddedTrackPart]> = [
      [rail - h, rail - band, top, "steel"],
      [rail - band, rail + band, top, "running"],
      [rail + band, rail + h, top, "steel"],
    ];
    const grooveFrom = gaugeSide > 0 ? rail + h : rail - h - r.grooveWidthM;
    const groove: [number, number, number, EmbeddedTrackPart] = [grooveFrom, grooveFrom + r.grooveWidthM, floor, "groove"];
    const lipFrom = gaugeSide > 0 ? grooveFrom + r.grooveWidthM : grooveFrom - r.lipWidthM;
    const lip: [number, number, number, EmbeddedTrackPart] = [lipFrom, lipFrom + r.lipWidthM, top, "steel"];
    const parts = gaugeSide > 0 ? [...head, groove, lip] : [lip, groove, ...head];
    spans.push(...parts);
  }
  const outer = options.pavingHalfWidthM;
  // 断面を横の大きい側から小さい側へたどる（上向きの面が表になる向き）。
  const edges: Record<EmbeddedTrackPart, ProfileEdge[]> = { paving: [], running: [], steel: [], groove: [] };
  let cursor: ProfilePoint = [outer + options.skirtM, -options.skirtDropM];
  const lineTo = (lat: number, y: number, part: EmbeddedTrackPart) => {
    edges[part].push({ a: cursor, b: [lat, y] });
    cursor = [lat, y];
  };
  // 段（縦の辺）は、溝に面していれば溝、そうでなければ鋼。
  const stepTo = (y: number) => {
    if (Math.abs(cursor[1] - y) < 1e-7) return;
    lineTo(cursor[0], y, cursor[1] === floor || y === floor ? "groove" : "steel");
  };
  lineTo(outer, paving, "paving");
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const [from, to, y, part] = spans[i];
    if (cursor[0] > to + 1e-7) {
      stepTo(paving);
      lineTo(to, paving, "paving");
    }
    stepTo(y);
    lineTo(from, y, part);
  }
  stepTo(paving);
  lineTo(-outer, paving, "paving");
  lineTo(-outer - options.skirtM, -options.skirtDropM, "paving");
  return {
    // uv はメートル（横位置、距離程）。舗装の模様は材質の側で実寸の繰り返しにする。
    paving: sweepEdges(frames, edges.paving, { across: 1, acrossOffset: 0, along: 1 }),
    running: sweepEdges(frames, edges.running),
    steel: sweepEdges(frames, edges.steel),
    groove: sweepEdges(frames, edges.groove),
  };
}
