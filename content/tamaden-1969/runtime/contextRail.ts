import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { ContextRailAsset, ContextRailDeck, ContextRailHeights, ScreenCladding } from "./worldAssetTypes";
import { receiveShadowOnly } from "./shadowReceiverOnly.ts";
import { createLatticePortalGeometry, PORTAL_BEAM_UNDERSIDE_M } from "./contactLine.ts";
import { EIDAN_2000, EIDAN_VARIANTS, buildEidan2000Geometry, createEidan2000Materials, eidanVariantForCarNumber, type Eidan2000Variant } from "./eidan2000";

/**
 * 駅前の「周辺の鉄道」（銀座線の高架と車庫、井の頭線の渋谷駅）を、資産の
 * 折れ線から組み立てる（2026-10-08）。
 *
 * 旧版は placement を中心にした2点の `approxPath` を局所座標で持ち、一様な
 * 板と柱を置いていた。向きは軌道に対して約90°回り、井の頭線は全長290 mの
 * 板として軌道の北へ外れていた。いまは区間ごとに照合した絶対座標の折れ線に
 * 沿って、桁・壁・橋脚・線路・上屋・車両を押し出す。
 *
 * 高さはすべて駅前の街路面（`baseY`）からの値。地形は持たないので、地面は
 * `baseY` の平面として扱う（渋谷の谷底で、銀座線・井の頭線の範囲はほぼ平ら）。
 */

type Vec2 = [number, number];

const heightsFor = (h: ContextRailHeights, n: number) => (Array.isArray(h) ? h : Array.from({ length: n }, () => h));

/** 折れ線の累積距離。 */
function cumulative(points: readonly Vec2[]) {
  const out = [0];
  for (let i = 1; i < points.length; i += 1) {
    out.push(out[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  return out;
}

/**
 * `sampleAt`・`slice` が読む累積距離。同じ折れ線を何百回も引くので、折れ線ごとに一度だけ求める
 * （毎回求め直していて、1969年版の層を裏で作る歩みの一番重い所だった、2026-11-30）。
 * 折れ線は作ったあと書き換えない。返す配列は読むだけにする。
 */
const cumulativeCache = new WeakMap<readonly Vec2[], readonly number[]>();
function cachedCumulative(points: readonly Vec2[]) {
  let acc = cumulativeCache.get(points);
  if (!acc) {
    acc = cumulative(points);
    cumulativeCache.set(points, acc);
  }
  return acc;
}

/**
 * 頂点ごとの右手の法線（隣り合う区間の平均）。runtime frame は +X 東、+Z 南で、
 * 進む向き (tx, tz) の右手は (−tz, tx)——北 (0, −1) へ進めば右は東 (1, 0)。
 */
function rightNormals(points: readonly Vec2[]) {
  const segment = (i: number) => {
    const dx = points[i + 1][0] - points[i][0];
    const dz = points[i + 1][1] - points[i][1];
    const l = Math.hypot(dx, dz) || 1;
    return [-dz / l, dx / l] as Vec2;
  };
  return points.map((_, i) => {
    const a = i > 0 ? segment(i - 1) : segment(0);
    const b = i < points.length - 1 ? segment(i) : segment(points.length - 2);
    const x = a[0] + b[0];
    const z = a[1] + b[1];
    const l = Math.hypot(x, z) || 1;
    return [x / l, z / l] as Vec2;
  });
}

const SMOOTH_STEP_M = 2;

/**
 * 折れ線を、頂点を通る滑らかな線（centripetal Catmull-Rom）にして、約2 mごとに打ち直す。
 * 横ずれ（`laterals`、右手が正）は先に頂点へ焼き込む。
 *
 * 航空写真で読んだ頂点を直線でつなぐと、頂点ごとに数度ずつ折れ、半径の無い
 * 折れ曲がりに見えた（2026-11-04、銀座線の高架と車庫、作者指摘）。centripetal は
 * 頂点の間隔が不揃いでも行き過ぎや輪を作らない。高さは区間の中で線形に補う。
 */
export function smoothPath(points: readonly Vec2[], heights: readonly number[], laterals?: readonly number[]) {
  const normals = rightNormals(points);
  const raw = points.map((p, i) => [p[0] + normals[i][0] * (laterals?.[i] ?? 0), p[1] + normals[i][1] * (laterals?.[i] ?? 0)] as Vec2);
  const keep: number[] = [];
  raw.forEach((p, i) => {
    const last = keep.at(-1);
    if (last === undefined || Math.hypot(p[0] - raw[last][0], p[1] - raw[last][1]) > 0.05) keep.push(i);
  });
  const P = keep.map((i) => raw[i]);
  const H = keep.map((i) => heights[i]);
  if (P.length < 3) return { points: P, heights: H };
  const outP: Vec2[] = [P[0]];
  const outH: number[] = [H[0]];
  const knot = (a: Vec2, b: Vec2) => Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])) || 1e-6;
  for (let i = 0; i < P.length - 1; i += 1) {
    const p1 = P[i];
    const p2 = P[i + 1];
    // 端は、端の区間を延ばした点を仮の隣にする（端の向きは元の区間のまま）。
    const p0: Vec2 = i > 0 ? P[i - 1] : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const p3: Vec2 = i < P.length - 2 ? P[i + 2] : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / SMOOTH_STEP_M));
    for (let k = 1; k <= n; k += 1) {
      const u = k / n;
      const t = t1 + (t2 - t1) * u;
      const lerp = (a: Vec2, b: Vec2, ta: number, tb: number): Vec2 => {
        const w = (t - ta) / (tb - ta);
        return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w];
      };
      const a1 = lerp(p0, p1, 0, t1);
      const a2 = lerp(p1, p2, t1, t2);
      const a3 = lerp(p2, p3, t2, t3);
      const b1 = lerp(a1, a2, 0, t2);
      const b2 = lerp(a2, a3, t1, t3);
      outP.push(k === n ? p2 : lerp(b1, b2, t1, t2));
      outH.push(H[i] + (H[i + 1] - H[i]) * u);
    }
  }
  return { points: outP, heights: outH };
}

/** 折れ線上の距離 s の位置・向き・高さ。 */
function sampleAt(points: readonly Vec2[], heights: readonly number[], s: number) {
  const acc = cachedCumulative(points);
  const total = acc[acc.length - 1];
  const t = Math.max(0, Math.min(total, s));
  let i = 0;
  while (i < acc.length - 2 && acc[i + 1] < t) i += 1;
  const span = acc[i + 1] - acc[i] || 1;
  const u = (t - acc[i]) / span;
  const dx = points[i + 1][0] - points[i][0];
  const dz = points[i + 1][1] - points[i][1];
  const l = Math.hypot(dx, dz) || 1;
  return {
    x: points[i][0] + dx * u,
    z: points[i][1] + dz * u,
    y: heights[i] + (heights[i + 1] - heights[i]) * u,
    tx: dx / l,
    tz: dz / l,
  };
}

/** 折れ線の [from, to] の区間を、端点つきで切り出す。 */
function slice(points: readonly Vec2[], heights: readonly number[], from: number, to: number) {
  const acc = cachedCumulative(points);
  const outP: Vec2[] = [];
  const outH: number[] = [];
  const start = sampleAt(points, heights, from);
  outP.push([start.x, start.z]);
  outH.push(start.y);
  for (let i = 0; i < points.length; i += 1) {
    if (acc[i] > from && acc[i] < to) {
      outP.push(points[i]);
      outH.push(heights[i]);
    }
  }
  const end = sampleAt(points, heights, to);
  outP.push([end.x, end.z]);
  outH.push(end.y);
  return { points: outP, heights: outH };
}

/**
 * 床の縁（右手が正の横位置）を、折れ線に沿った距離 s で読む。`edgesM` が無ければ幅の半分で一律。
 * 構内の出口で床が細くなる形（井の頭線）。
 */
function deckEdgeAt(deck: ContextRailDeck, chain: readonly number[], s: number, side: 1 | -1) {
  if (!deck.edgesM) return side * deck.widthM / 2;
  const k = side < 0 ? 0 : 1;
  if (s <= chain[0]) return deck.edgesM[0][k];
  for (let i = 0; i < chain.length - 1; i += 1) {
    if (s <= chain[i + 1]) {
      const u = (s - chain[i]) / (chain[i + 1] - chain[i] || 1);
      return deck.edgesM[i][k] + (deck.edgesM[i + 1][k] - deck.edgesM[i][k]) * u;
    }
  }
  return deck.edgesM[deck.edgesM.length - 1][k];
}

/** 切り出した区間の各頂点での床の縁。 */
function deckEdgesAlong(deck: ContextRailDeck, chain: readonly number[], part: { points: Vec2[] }, from: number, side: 1 | -1) {
  return cumulative(part.points).map((s) => deckEdgeAt(deck, chain, from + s, side));
}

/**
 * 折れ線に沿った角柱。幅は [left, right]（右手が正の横ずれ、一律か頂点ごと）、高さは頂点ごとの
 * [bottom, top]。上・下・両側面・両端を持つ閉じた形。
 */
/**
 * `point` から法線 `normal` の向きに測った、折れ線 `polyline` までの横の距離と、交わる所での折れ線と
 * 基準の向きのなす角の cos（交わらなければ undefined）。
 */
function lateralOfPolyline(polyline: readonly Vec2[], point: Vec2, normal: Vec2) {
  let best: { lateral: number; cos: number } | undefined;
  for (let i = 0; i + 1 < polyline.length; i += 1) {
    const [ax, az] = polyline[i];
    const [bx, bz] = polyline[i + 1];
    const ux = bx - ax;
    const uz = bz - az;
    const den = ux * normal[1] - uz * normal[0];
    if (Math.abs(den) < 1e-12) continue;
    // a + t u = point + l normal
    const t = ((point[0] - ax) * normal[1] - (point[1] - az) * normal[0]) / den;
    if (t < 0 || t > 1) continue;
    const l = (uz * (point[0] - ax) - ux * (point[1] - az)) / den;
    if (best === undefined || Math.abs(l) < Math.abs(best.lateral)) {
      // 基準の接線は法線を右から戻した (normal[1], -normal[0])。
      const cos = Math.abs(ux * normal[1] - uz * normal[0]) / Math.hypot(ux, uz);
      best = { lateral: l, cos: Math.max(0.2, cos) };
    }
  }
  return best;
}

/**
 * 桁の下の壁の表の面と、細い柱。uv はメートル（横は床の道のり、縦は高さ）。
 * 明るさは深さごとの比を頂点の色に焼く。柱も同じ材質で、1つの geometry にまとめる。
 */
export function claddingGeometry(
  part: { points: Vec2[] },
  lateralM: number,
  side: 1 | -1,
  bottom: readonly number[],
  top: readonly number[],
  fromM: number,
  cladding: ScreenCladding,
) {
  const chain = cumulative(part.points);
  const normals = rightNormals(part.points);
  const position: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  type Corner = { p: [number, number, number]; uv: [number, number]; shade: number };
  const quad = (a: Corner, b: Corner, c: Corner, d: Corner) => {
    for (const k of side > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) {
      position.push(...k.p);
      uv.push(...k.uv);
      color.push(k.shade, k.shade, k.shade);
    }
  };
  /** 道のり s の、壁の面から outM だけ線路の側へ出た点。 */
  const at = (s: number, outM: number) => {
    let i = 0;
    while (i < chain.length - 2 && chain[i + 1] < s) i += 1;
    const k = (s - chain[i]) / (chain[i + 1] - chain[i]);
    const mix = (a: number, b: number) => a + (b - a) * k;
    const lateral = lateralM + side * outM;
    return {
      x: mix(part.points[i][0] + normals[i][0] * lateral, part.points[i + 1][0] + normals[i + 1][0] * lateral),
      z: mix(part.points[i][1] + normals[i][1] * lateral, part.points[i + 1][1] + normals[i + 1][1] * lateral),
      bottom: mix(bottom[i], bottom[i + 1]),
      top: mix(top[i], top[i + 1]),
    };
  };
  const SKIN_M = 0.02;
  const rows = cladding.shadeByDepthM;
  for (let i = 0; i < chain.length - 1; i += 1) {
    const [s0, s1] = [chain[i], chain[i + 1]];
    const [p0, p1] = [at(s0, SKIN_M), at(s1, SKIN_M)];
    const corner = (p: typeof p0, s: number, depthM: number, shade: number): Corner => {
      const y = Math.max(p.bottom, p.top - depthM);
      return { p: [p.x, y, p.z], uv: [s, y], shade };
    };
    rows.forEach(([depthM, shade], r) => {
      const [nextDepthM, nextShade] = rows[r + 1] ?? [Infinity, shade];
      quad(corner(p0, s0, nextDepthM, nextShade), corner(p0, s0, depthM, shade), corner(p1, s1, depthM, shade), corner(p1, s1, nextDepthM, nextShade));
    });
  }
  const total = chain.at(-1) ?? 0;
  const first = cladding.postAtM - fromM - Math.floor((cladding.postAtM - fromM) / cladding.postPitchM) * cladding.postPitchM;
  const half = cladding.postWidthM / 2;
  for (let s = first; s + half < total; s += cladding.postPitchM) {
    if (s - half <= 0) continue;
    // 前の面と、両わきの面。柱も、桁のすぐ下は壁と同じだけ沈む。
    const outM = SKIN_M + cladding.postWidthM;
    const ring = [at(s - half, SKIN_M), at(s - half, outM), at(s + half, outM), at(s + half, SKIN_M)];
    rows.forEach(([depthM, shade], r) => {
      const [nextDepthM, nextShade] = rows[r + 1] ?? [Infinity, shade];
      const scale = cladding.postShade / rows[rows.length - 1][1];
      // 絵は1点だけを読む（柱に波板の筋を出さない）。
      const corner = (p: (typeof ring)[number], depth: number, value: number): Corner => ({ p: [p.x, Math.max(p.bottom, p.top - depth), p.z], uv: [0, 0.5], shade: value * scale });
      for (let k = 0; k < 3; k += 1) {
        quad(corner(ring[k], nextDepthM, nextShade), corner(ring[k], depthM, shade), corner(ring[k + 1], depthM, shade), corner(ring[k + 1], nextDepthM, nextShade));
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function sweepPrism(
  points: readonly Vec2[],
  leftIn: number | readonly number[],
  rightIn: number | readonly number[],
  bottom: readonly number[],
  top: readonly number[],
) {
  const normals = rightNormals(points);
  // 横幅は一律か頂点ごと（分岐で開く側線）。
  const lefts = typeof leftIn === "number" ? points.map(() => leftIn) : leftIn;
  const rights = typeof rightIn === "number" ? points.map(() => rightIn) : rightIn;
  const at = (i: number, side: "l" | "r", y: number) => {
    const lateral = side === "l" ? lefts[i] : rights[i];
    return new THREE.Vector3(points[i][0] + normals[i][0] * lateral, y, points[i][1] + normals[i][1] * lateral);
  };
  const left = "l";
  const right = "r";
  const positions: number[] = [];
  // 外向きの面（反時計回り）。以前は全部の面が内向きで、片面の材質では手前の面が
  // 描かれず、奥の面の裏が見えていた（東急フォトミュージアム 品番02088001741の位置から、銀座線の桁の下に日の当たる
  // 床の内側が明るい帯に見えた。2026-11-01）。
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z, a.x, a.y, a.z, d.x, d.y, d.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < points.length - 1; i += 1) {
    const lt0 = at(i, left, top[i]);
    const rt0 = at(i, right, top[i]);
    const lb0 = at(i, left, bottom[i]);
    const rb0 = at(i, right, bottom[i]);
    const lt1 = at(i + 1, left, top[i + 1]);
    const rt1 = at(i + 1, right, top[i + 1]);
    const lb1 = at(i + 1, left, bottom[i + 1]);
    const rb1 = at(i + 1, right, bottom[i + 1]);
    quad(lt0, lt1, rt1, rt0); // top
    quad(lb0, rb0, rb1, lb1); // bottom
    quad(rb0, rt0, rt1, rb1); // right side
    quad(lb0, lb1, lt1, lt0); // left side
  }
  const n = points.length - 1;
  quad(at(0, left, bottom[0]), at(0, left, top[0]), at(0, right, top[0]), at(0, right, bottom[0]));
  quad(at(n, right, bottom[n]), at(n, right, top[n]), at(n, left, top[n]), at(n, left, bottom[n]));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** 鉄骨の枠のガラス窓（淡いガラスに暗い桟）。1枚で3.2 m×2.2 mの1区画。 */
function glazingTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 48;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#b8bcb8";
  ctx.fillRect(0, 0, 64, 48);
  ctx.fillStyle = "#cfd2cd";
  ctx.fillRect(4, 4, 27, 40);
  ctx.fillRect(34, 4, 26, 40);
  ctx.fillStyle = "#3d403e";
  ctx.fillRect(0, 0, 64, 3);
  ctx.fillRect(0, 0, 3, 48);
  ctx.fillRect(31, 0, 3, 48);
  ctx.fillRect(0, 22, 64, 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * 折れ線に沿った傾いた板：横 `latA` の高さ `yA` から、横 `latB` の高さ `yB` へ。
 * 厚さ `thick` は下へ。屋根の片面に使う。
 */
function sweepSheet(points: readonly Vec2[], latA: number, yA: readonly number[], latB: number, yB: readonly number[], thick: number) {
  const normals = rightNormals(points);
  const at = (i: number, lateral: number, y: number) => new THREE.Vector3(points[i][0] + normals[i][0] * lateral, y, points[i][1] + normals[i][1] * lateral);
  const positions: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
  };
  for (let i = 0; i < points.length - 1; i += 1) {
    const [a0, b0, a1, b1] = [at(i, latA, yA[i]), at(i, latB, yB[i]), at(i + 1, latA, yA[i + 1]), at(i + 1, latB, yB[i + 1])];
    const down = (v: THREE.Vector3) => v.clone().setY(v.y - thick);
    quad(a0, a1, b1, b0);
    quad(down(a0), down(b0), down(b1), down(a1));
    quad(a0, down(a0), down(a1), a1);
    quad(b0, b1, down(b1), down(b0));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export interface ContextRailMaterials {
  concrete: THREE.Material;
  metal: THREE.Material;
  rail: THREE.Material;
  /** 桁の下の奥まった壁。無ければ concrete。 */
  recess?: THREE.Material;
  /** 桁の下の壁の仕上げ（縦の筋の絵 × 頂点の色、光を受けない）。頂点の色は、淡い手すり壁の帯に対する明るさの比。 */
  recessCladding?: THREE.Material;
  /** 専用軌道に面する手すり壁と桁の面（目地の無い淡いコンクリート、東急フォトミュージアム 品番02088001741）。無ければ concrete。 */
  plainConcrete?: THREE.Material;
}

/** 折れ線の上で点に最も近い位置（高さつき）。 */
function nearestOn(points: readonly Vec2[], heights: readonly number[], x: number, z: number) {
  let best = { x: points[0][0], z: points[0][1], y: heights[0], d: Infinity };
  for (let i = 0; i < points.length - 1; i += 1) {
    const [ax, az] = points[i];
    const dx = points[i + 1][0] - ax;
    const dz = points[i + 1][1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const px = ax + dx * t;
    const pz = az + dz * t;
    const d = Math.hypot(px - x, pz - z);
    if (d < best.d) best = { x: px, z: pz, y: heights[i] + (heights[i + 1] - heights[i]) * t, d };
  }
  return best;
}

/** 架線の電線（ちょう架線・トロリ線）の太さ。遠くでも線として見えるよう実物より太い。 */
const CATENARY_WIRE_RADIUS_M = 0.018;
/** 砕石を載せる床で、桁の上面を砕石の面より下げる量。 */
const BALLAST_BED_M = 0.2;

/**
 * 国鉄の架線（2026-11-02）。電線は線ごとに5 mおきの折れ線、柱は腕付きの単柱か
 * 格子の門形。柱の位置は基準の線に沿った距離、横の位置は線路の名前で決める。
 */
function createCatenary(
  group: THREE.Group,
  assetId: string,
  catenary: NonNullable<ContextRailAsset["catenary"]>,
  tracks: ReadonlyMap<string, { points: Vec2[]; heights: number[] }>,
  poleMaterial: THREE.Material,
  wireMaterial: THREE.Material,
) {
  const up = new THREE.Vector3(0, 1, 0);
  const wires: THREE.Matrix4[] = [];
  const segment = (a: THREE.Vector3, b: THREE.Vector3, radius: number, into: THREE.Matrix4[]) => {
    const direction = b.clone().sub(a);
    const length = direction.length();
    if (length < 1e-4) return;
    into.push(new THREE.Matrix4().compose(a.clone().lerp(b, 0.5), new THREE.Quaternion().setFromUnitVectors(up, direction.divideScalar(length)), new THREE.Vector3(radius, length, radius)));
  };
  const contact = catenary.contactHeightM;
  const messenger = contact + catenary.systemHeightM;
  for (const id of catenary.wireTracks) {
    const track = tracks.get(id);
    if (!track) continue;
    const length = cumulative(track.points).at(-1) ?? 0;
    let prev: ReturnType<typeof sampleAt> | null = null;
    for (let s = 0; s <= length + 4.99; s += 5) {
      const p = sampleAt(track.points, track.heights, Math.min(s, length));
      if (prev) {
        for (const h of [contact, messenger]) segment(new THREE.Vector3(prev.x, prev.y + h, prev.z), new THREE.Vector3(p.x, p.y + h, p.z), CATENARY_WIRE_RADIUS_M, wires);
      }
      prev = p;
    }
  }
  if (wires.length) {
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), wireMaterial, wires.length);
    wires.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.name = `${assetId}-catenary-wires`;
    group.add(mesh);
  }

  const reference = tracks.get(catenary.referenceTrack);
  if (!reference) return;
  // 基準の線の s の点で、各線の横位置（右手が正）とレール面の高さ。
  const across = (s: number) => {
    const p = sampleAt(reference.points, reference.heights, s);
    const nx = -p.tz;
    const nz = p.tx;
    const at = (id: string) => {
      const track = tracks.get(id)!;
      const q = nearestOn(track.points, track.heights, p.x, p.z);
      return { lateral: (q.x - p.x) * nx + (q.z - p.z) * nz, y: q.y };
    };
    return { p, nx, nz, at };
  };
  const poles: THREE.BufferGeometry[] = [];
  const arms: THREE.BufferGeometry[] = [];
  for (const support of catenary.supports) {
    if (support.kind === "masts") {
      for (let s = support.fromM; s <= support.toM; s += support.pitchM) {
        const { p, nx, nz, at } = across(s);
        for (const mast of support.masts) {
          const served = mast.serves.map(at);
          const lateral = mast.between
            ? (at(mast.between[0]).lateral + at(mast.between[1]).lateral) / 2
            : at(mast.outside!).lateral + (mast.offsetM ?? 0);
          const railY = Math.max(...served.map((t) => t.y));
          const foot = Math.min(...served.map((t) => t.y)) - 0.3;
          const armY = railY + messenger + 0.3;
          const top = armY + 0.7;
          const place = (l: number, y: number) => new THREE.Vector3(p.x + nx * l, y, p.z + nz * l);
          // コンクリートの柱（下が太い）。
          poles.push(new THREE.CylinderGeometry(0.15, 0.2, top - foot, 10).translate(0, (top - foot) / 2, 0).translate(p.x + nx * lateral, foot, p.z + nz * lateral));
          // 腕は柱から、いちばん遠い線の0.4 m先まで。柱の頭から斜めの吊り材。
          const far = served.reduce((f, t) => (Math.abs(t.lateral - lateral) > Math.abs(f - lateral) ? t.lateral : f), lateral);
          const end = far + Math.sign(far - lateral) * 0.4;
          arms.push(rodBetween(place(lateral, armY), place(end, armY), 0.1));
          arms.push(rodBetween(place(lateral, top - 0.1), place(lateral + (end - lateral) * 0.7, armY), 0.05));
          // トロリ線を持つ下の腕（ちょう架線の腕の1 m下）。
          arms.push(rodBetween(place(lateral, railY + contact + 0.35), place(end, railY + contact + 0.35), 0.06));
        }
      }
    } else {
      for (const s of support.atM) {
        const { p, at } = across(s);
        const laterals = support.spans.map((id) => at(id).lateral);
        const left = Math.min(...laterals) - support.marginM;
        const right = Math.max(...laterals) + support.marginM;
        const g = createLatticePortalGeometry(-right, -left, messenger + 0.6);
        g.rotateY(Math.atan2(p.tx, p.tz));
        g.translate(p.x, p.y, p.z);
        poles.push(g);
      }
    }
  }
  const merged = poles.length ? mergeGeometries(poles.map((g) => g.index ? g.toNonIndexed() : g)) : null;
  if (merged) {
    const mesh = new THREE.Mesh(merged, poleMaterial);
    mesh.name = `${assetId}-catenary-supports`;
    mesh.castShadow = true;
    group.add(mesh);
  }
  if (arms.length) {
    const mesh = new THREE.Mesh(mergeGeometries(arms)!, wireMaterial);
    mesh.name = `${assetId}-catenary-arms`;
    mesh.castShadow = true;
    group.add(mesh);
  }
}

/** 2点を結ぶ角材。 */
function rodBetween(a: THREE.Vector3, b: THREE.Vector3, size: number) {
  const direction = b.clone().sub(a);
  const length = direction.length();
  const geometry = new THREE.BoxGeometry(size, length, size);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
  geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return geometry;
}

function boundsOf(points: readonly Vec2[]): [number, number, number, number] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of points) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  return [x0, z0, x1, z1];
}

/**
 * 点 p を通り p の向きに直角な線が、ほかの線と交わる所の横の離れ（まくらぎの向き、m）。
 * 高さが 0.5 m より違う線（上下に重なる線）と、交わらない線は null。線の端は 0.62 m だけ先へ延ばして見る。いくつも交わるときは近いほう。
 */
export function lateralOfTrackAt(points: readonly Vec2[], heights: readonly number[], p: { x: number; y: number; z: number; tx: number; tz: number }): number | null {
  let best: number | null = null;
  for (let i = 0; i + 1 < points.length; i += 1) {
    const da = (points[i][0] - p.x) * p.tx + (points[i][1] - p.z) * p.tz;
    const db = (points[i + 1][0] - p.x) * p.tx + (points[i + 1][1] - p.z) * p.tz;
    if (da === db) continue;
    // 線の端は、まくらぎ1本の間隔だけ先へ延ばして見る（合わさる線の終わりで、最後の1本が重ならないように）。
    const pastEnd = (i === 0 && Math.abs(da) < 0.62 && Math.abs(da) < Math.abs(db)) || (i + 2 === points.length && Math.abs(db) < 0.62 && Math.abs(db) < Math.abs(da));
    if (da * db > 0 && !pastEnd) continue;
    const u = da / (da - db);
    if (Math.abs(heights[i] + (heights[i + 1] - heights[i]) * u - p.y) > 0.5) continue;
    const qx = points[i][0] + (points[i + 1][0] - points[i][0]) * u;
    const qz = points[i][1] + (points[i + 1][1] - points[i][1]) * u;
    const l = -(qx - p.x) * p.tz + (qz - p.z) * p.tx;
    if (best === null || Math.abs(l) < Math.abs(best)) best = l;
  }
  return best;
}

/**
 * まくらぎを敷く。線の中心（x, y, z）と向き（tx, tz）、まくらぎの両端の横の位置（lo〜hi、m）を返す。
 *
 * 分かれ目では、2本の線の中心が、まくらぎ1本の長さより近い。線ごとに敷くと二重に重なるので、
 * 実物の分岐器と同じに、先に書いてある線（分かれる元の線）のまくらぎを両方のレールが載る長さに
 * 延ばし、後の線のまくらぎは敷かない。
 */
export function layContextSleepers(tracks: ReadonlyArray<{ points: readonly Vec2[]; heights: readonly number[]; half: number }>) {
  const SPACING_M = 0.62;
  const boxes = tracks.map((track) => boundsOf(track.points));
  type Tie = { track: number; x: number; y: number; z: number; tx: number; tz: number; lo: number; hi: number };
  const ties: Tie[] = [];
  // 1) 線ごとに敷き、後に書いてある線が近い所では、その線のレールも載る長さに延ばす。
  for (let k = 0; k < tracks.length; k += 1) {
    const track = tracks[k];
    const length = cumulative(track.points).at(-1) ?? 0;
    for (let s = 0.3; s < length; s += SPACING_M) {
      const p = sampleAt(track.points, track.heights, s);
      let lo = -track.half;
      let hi = track.half;
      for (let j = k + 1; j < tracks.length; j += 1) {
        const other = tracks[j];
        const reach = track.half + other.half;
        const box = boxes[j];
        if (p.x < box[0] - reach || p.x > box[2] + reach || p.z < box[1] - reach || p.z > box[3] + reach) continue;
        const l = lateralOfTrackAt(other.points, other.heights, p);
        if (l === null || Math.abs(l) >= reach) continue;
        lo = Math.min(lo, l - other.half);
        hi = Math.max(hi, l + other.half);
      }
      ties.push({ track: k, x: p.x, y: p.y, z: p.z, tx: p.tx, tz: p.tz, lo, hi });
    }
  }
  // 2) 先の線の延ばしたまくらぎに載っている所では、後の線のまくらぎを敷かない。
  //    延ばすかどうかを先の線の側だけで決めるので、境目で二重にも、抜けにもならない。
  const CELL_M = 4;
  const cells = new Map<string, Tie[]>();
  const key = (x: number, z: number) => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`;
  for (const tie of ties) {
    if (tie.hi - tie.lo <= tracks[tie.track].half * 2 + 1e-6) continue;
    const c = (tie.lo + tie.hi) / 2;
    const k = key(tie.x - tie.tz * c, tie.z + tie.tx * c);
    cells.set(k, [...(cells.get(k) ?? []), tie]);
  }
  return ties.filter((tie) => {
    const half = tracks[tie.track].half;
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dz = -2; dz <= 2; dz += 1) {
        for (const long of cells.get(key(tie.x + dx * CELL_M, tie.z + dz * CELL_M)) ?? []) {
          if (long.track >= tie.track || Math.abs(long.y - tie.y) > 0.5) continue;
          const along = (tie.x - long.x) * long.tx + (tie.z - long.z) * long.tz;
          const lateral = -(tie.x - long.x) * long.tz + (tie.z - long.z) * long.tx;
          if (Math.abs(along) <= SPACING_M / 2 + 0.02 && lateral - half >= long.lo - 0.05 && lateral + half <= long.hi + 0.05) return false;
        }
      }
    }
    return true;
  });
}

export function createContextRail(parent: THREE.Object3D, asset: ContextRailAsset, baseY: number, materials: ContextRailMaterials) {
  const group = new THREE.Group();
  group.name = asset.id;
  group.userData = {
    partClass: "context-rail",
    reconstructionLevel: asset.reconstructionLevel,
    sourceIds: [...asset.sourceIds],
    drivable: false,
  };
  parent.add(group);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string, castShadow = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${asset.id}-${name}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const ballast = new THREE.MeshStandardMaterial({ color: 0x5f5a52, roughness: 0.95 });
  const roof = new THREE.MeshStandardMaterial({ color: 0x8c8a84, roughness: 0.8, metalness: 0.15 });
  const ridge = new THREE.MeshStandardMaterial({ color: 0xe9e7df, roughness: 0.5 });
  const pilasterMat = new THREE.MeshStandardMaterial({ color: 0x7a766c, roughness: 0.95 });
  const portalMat = new THREE.MeshStandardMaterial({ color: 0x8f918c, roughness: 0.6, metalness: 0.45 });
  const soffitMat = new THREE.MeshStandardMaterial({ color: 0x3e3d3a, roughness: 0.95 });

  const decks = new Map<string, { points: Vec2[]; heights: number[] }>();
  for (const rawDeck of asset.decks) {
    // 幅が頂点ごとに変わる床（`edgesM`）は、頂点と幅の対応を保つため打ち直さない。
    const smoothed = rawDeck.edgesM ? null : smoothPath(rawDeck.points, heightsFor(rawDeck.railHeightM, rawDeck.points.length));
    const deck: ContextRailDeck = smoothed ? { ...rawDeck, points: smoothed.points, railHeightM: smoothed.heights } : rawDeck;
    const heights = heightsFor(deck.railHeightM, deck.points.length).map((h) => baseY + h);
    decks.set(deck.id, { points: deck.points, heights });
    const top = heights.map((h) => h - 0.25);
    const chain = cumulative(deck.points);
    // 吹き放しの区間の床は薄い（Sassy 0049：手すりの下は細い桁で、その下に柱が並ぶ）。
    const thin = (i: number) => !!deck.openFrontage && chain[i] >= deck.openFrontage.fromM - 0.01 && chain[i] <= deck.openFrontage.toM;
    const bottom = deck.solidToGround ? heights.map(() => baseY - 0.5) : top.map((h, i) => h - (thin(i) ? 0.45 : deck.girderDepthM));
    const half = deck.widthM / 2;
    const lefts = chain.map((s) => deckEdgeAt(deck, chain, s, -1));
    const rights = chain.map((s) => deckEdgeAt(deck, chain, s, 1));
    // 砕石を載せる床は、桁の上面を砕石の下へ沈める。4 cm の差では、遠くから見ると
    // 桁の上面と砕石の面が奥行きの精度の中で入れ替わり、三角のまだらになった。
    const girderTop = deck.ballastTop ? top.map((h) => h - BALLAST_BED_M) : top;
    add(sweepPrism(deck.points, lefts, rights, bottom, girderTop), deck.girderMaterial === "metal" ? materials.metal : materials.concrete, `${deck.id}-girder`);
    if (deck.ballastTop) {
      // 線路の載る面は砕石（マイナビニュース（2018年7月8日）の写真：井の頭線の構内は黒っぽい砕石に枕木）。
      add(sweepPrism(deck.points, lefts.map((l) => l + 0.05), rights.map((r) => r - 0.05), girderTop, top.map((h) => h + 0.04)), ballast, `${deck.id}-ballast-bed`, false);
    }
    const total = cumulative(deck.points).at(-1) ?? 0;
    const open = deck.openFrontage;
    const isOpen = (side: 1 | -1, s: number) => !!open && open.side === side && s >= open.fromM && s <= open.toM;
    for (const side of [-1, 1] as const) {
      // 吹き放しの区間は手すりを描かない（その区間の手すりは別に置く）。
      let spans: Array<[number, number]> = open && open.side === side
        ? [[0, Math.min(open.fromM, total)], [Math.min(open.toM, total), total]]
        : [[0, total]];
      for (const gap of deck.parapetGapsM ?? []) {
        if (gap.side !== side) continue;
        spans = spans.flatMap(([a, b]): Array<[number, number]> => [[a, Math.min(b, gap.fromM)], [Math.max(a, gap.toM), b]]);
      }
      // 高い手すり壁の区間（screenWall.parapetHeightM）で切り分ける。
      const wallRange = deck.screenWall?.side === side && deck.screenWall.parapetHeightM ? deck.screenWall : undefined;
      const cut = wallRange
        ? spans.flatMap(([a, b]): Array<[number, number]> => [[a, Math.min(b, wallRange.fromM)], [Math.max(a, wallRange.fromM), Math.min(b, wallRange.toM)], [Math.max(a, wallRange.toM), b]])
        : spans;
      for (const [from, to] of cut) {
        if (to - from < 0.5) continue;
        const part = slice(deck.points, top, from, to);
        const edge = deckEdgesAlong(deck, chain, part, from, side);
        const [l, r] = side < 0 ? [edge, edge.map((e) => e + 0.3)] : [edge.map((e) => e - 0.3), edge];
        // 専用軌道に面する側は、目の高さまで立つ高い手すり壁（東急フォトミュージアム 品番02088001741）。
        const parapetH = wallRange && from >= wallRange.fromM - 0.01 && to <= wallRange.toM + 0.01 ? wallRange.parapetHeightM ?? deck.parapetHeightM : deck.parapetHeightM;
        // 手すりの無い床（井の頭線の構内、マイナビニュース（2018年7月8日）の写真：線路の脇に手すりは無い）。
        if (parapetH <= 0) continue;
        // 手すり壁は床面（レール面より0.25 m下）から立てる。レール面から立てると、
        // 床とのあいだの隙間から奥の床の上面が明るい帯に見えた（東急フォトミュージアム 品番02088001741の位置から）。
        const plain = wallRange && parapetH === wallRange.parapetHeightM ? materials.plainConcrete ?? materials.concrete : materials.concrete;
        add(sweepPrism(part.points, l, r, part.heights.map((h) => h - 0.25), part.heights.map((h) => h + parapetH)), plain, `${deck.id}-parapet-${side < 0 ? "left" : "right"}`);
      }
    }
    if (deck.sideWall) {
      // 掘割の縁の擁壁（マイナビニュース（2018年7月8日）の1969年3月の写真：井の頭線の構内の北はすぐ建物の壁で、
      // 地形の斜面は見えない）。
      const wall = deck.sideWall;
      const part = slice(deck.points, top, wall.fromM ?? 0, Math.min(wall.toM ?? total, total));
      const edge = deckEdgesAlong(deck, chain, part, wall.fromM ?? 0, wall.side);
      const [l, r] = wall.side > 0 ? [edge.map((e) => e - 0.4), edge] : [edge, edge.map((e) => e + 0.4)];
      add(sweepPrism(part.points, l, r, part.heights, part.heights.map((h) => h + wall.heightM)), pilasterMat, `${deck.id}-side-wall`);
    }
    if (deck.screenWall) {
      // 桁の下の片側（東急フォトミュージアム 品番02088001741：専用軌道に面する側）。縁の真下ではなく奥へ
      // 下げた壁にして、張り出した桁が影を落とす暗い奥行きを作る。柱型は縁に
      // 並べ、1つのgeometryにまとめる。
      const wall = deck.screenWall;
      const part = slice(deck.points, top, wall.fromM, wall.toM);
      const edge = wall.side * half;
      const back = edge - wall.side * wall.insetM;
      const wallBottom = part.heights.map(() => baseY - 0.5);
      const wallTop = part.heights.map((h) => h - deck.girderDepthM);
      const [wl, wr] = wall.side > 0 ? [back - 0.3, back] : [back, back + 0.3];
      add(sweepPrism(part.points, wl, wr, wallBottom, wallTop), materials.recess ?? materials.concrete, `${deck.id}-screen-wall`);
      // 桁の側面も日の当たらない暗い色にする（東急フォトミュージアム 品番02088001741：淡いのは手すり壁の帯だけで、
      // その下は暗い。作者指摘）。淡い帯は床面より約0.35 m下まで。
      const [sl, sr] = wall.side > 0 ? [edge, edge + 0.03] : [edge - 0.03, edge];
      // 壁に仕上げのある所は、桁のすぐ下がいちばん暗いので、壁の奥と同じ、光を受けない色にする。
      const shadeMat = wall.cladding && materials.recess ? materials.recess : soffitMat;
      add(sweepPrism(part.points, sl, sr, wallTop, part.heights.map((h) => h - 0.35)), shadeMat, `${deck.id}-girder-shade`, false);
      if (wall.cladding && materials.recessCladding) {
        add(claddingGeometry(part, back, wall.side, wallBottom, wallTop, wall.fromM, wall.cladding), materials.recessCladding, `${deck.id}-screen-cladding`, false);
      }
      const pilasters: THREE.BufferGeometry[] = [];
      for (let s = 0; wall.pilasterPitchM > 0 && s <= wall.toM - wall.fromM; s += wall.pilasterPitchM) {
        const p = sampleAt(part.points, part.heights, s);
        const height = p.y - deck.girderDepthM - baseY + 0.5;
        if (height <= 0.5) continue;
        // 柱型は縁に浅く出す。奥の壁まで届く深さにすると、斜めから見たとき
        // 柱の側面が並んで壁のように見え、暗い奥行きが消える。
        const lateral = edge - wall.side * 0.2;
        const geometry = new THREE.BoxGeometry(0.45, height, 0.4);
        geometry.rotateY(Math.atan2(p.tx, p.tz) + Math.PI / 2);
        geometry.translate(p.x + -p.tz * lateral, baseY - 0.5 + height / 2, p.z + p.tx * lateral);
        pilasters.push(geometry);
      }
      const merged = pilasters.length ? mergeGeometries(pilasters) : null;
      // 北を向いた面で日が当たらないので、桁より沈んだ色。
      if (merged) add(merged, pilasterMat, `${deck.id}-screen-pilasters`);
    }
    if (deck.portalPitchM || deck.portalAtM) {
      // 格子の門形（井の頭線の構内、マイナビニュース（2018年7月8日）の写真・東急フォトミュージアム 品番02088001741）。床の幅いっぱいに渡す。
      const reach = half - 0.5;
      const unit = createLatticePortalGeometry(-reach, reach, PORTAL_BEAM_UNDERSIDE_M + 0.4);
      const matrices: THREE.Matrix4[] = [];
      const at: number[] = deck.portalAtM ?? [];
      if (!deck.portalAtM && deck.portalPitchM) for (let s = deck.portalPitchM / 2; s < total; s += deck.portalPitchM) at.push(s);
      // 幅の変わる床では、門形をその位置の床の幅で1基ずつ作る（局所 +x は右手の逆）。
      const varying: THREE.BufferGeometry[] = [];
      for (const s of at) {
        const p = sampleAt(deck.points, heights, s);
        if (deck.edgesM) {
          const g = createLatticePortalGeometry(-(deckEdgeAt(deck, chain, s, 1) - 0.5), -(deckEdgeAt(deck, chain, s, -1) + 0.5), PORTAL_BEAM_UNDERSIDE_M + 0.4);
          g.rotateY(Math.atan2(p.tx, p.tz));
          g.translate(p.x, p.y, p.z);
          varying.push(g);
          continue;
        }
        matrices.push(new THREE.Matrix4().compose(
          new THREE.Vector3(p.x, p.y, p.z),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(p.tx, p.tz)),
          new THREE.Vector3(1, 1, 1),
        ));
      }
      if (varying.length) add(mergeGeometries(varying)!, portalMat, `${asset.id}-${deck.id}-portals`);
      if (matrices.length) {
        const mesh = new THREE.InstancedMesh(unit, portalMat, matrices.length);
        matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.name = `${asset.id}-${deck.id}-portals`;
        mesh.castShadow = true;
        group.add(mesh);
      }
    }
    if (deck.pierSpacingM > 0 && !deck.solidToGround) {
      // 列が複数あるとき（幅の広い駅の高架）は、床の縁から1.5 m内側のあいだに等分する。
      const rows = deck.pierRows ?? 1;
      const pierFoot = baseY + (deck.pierBaseM ?? 0);
      const piers: THREE.BufferGeometry[] = [];
      for (let s = deck.pierSpacingM / 2; s < total; s += deck.pierSpacingM) {
        if (isOpen(1, s) || isOpen(-1, s)) continue;
        if (deck.pierGapsM?.some(([a, b]) => s >= a && s <= b)) continue;
        const p = sampleAt(deck.points, heights, s);
        const pierTop = p.y - 0.25 - deck.girderDepthM;
        const height = pierTop - pierFoot;
        if (pierTop - baseY <= 0.5) continue;
        const left = deckEdgeAt(deck, chain, s, -1) + 1.5;
        const right = deckEdgeAt(deck, chain, s, 1) - 1.5;
        for (let r = 0; r < rows; r += 1) {
          const lateral = rows === 1 ? (deck.edgesM ? (left + right) / 2 : 0) : left + ((right - left) * r) / (rows - 1);
          const geometry = new THREE.BoxGeometry(deck.pierSizeM, height, deck.pierSizeM);
          geometry.rotateY(Math.atan2(p.tx, p.tz));
          geometry.translate(p.x - p.tz * lateral, pierFoot + height / 2, p.z + p.tx * lateral);
          piers.push(geometry);
        }
      }
      if (piers.length) add(mergeGeometries(piers)!, materials.concrete, `${deck.id}-piers`);
    }
  }

  if (asset.eastPortal) {
    // 坑口：最初の床の端を地面まで壁で閉じる。
    const [x, z] = asset.eastPortal.at;
    const deck = asset.decks[0];
    const top = heightsFor(deck.railHeightM, deck.points.length)[0] + baseY + deck.parapetHeightM;
    const next = deck.points[1];
    const portal = add(new THREE.BoxGeometry(deck.widthM + 1, top - baseY, 3), materials.concrete, "portal");
    portal.position.set(x, baseY + (top - baseY) / 2, z);
    portal.rotation.y = Math.atan2(next[0] - x, next[1] - z);
  }

  if (asset.westPortal) {
    // 西の坑口：最後の床の端を、掘割の上の地面まで壁で閉じる。
    const [x, z] = asset.westPortal.at;
    const deck = asset.decks[0];
    const hs = heightsFor(deck.railHeightM, deck.points.length);
    const prev = deck.points[deck.points.length - 2];
    const height = 9;
    const portal = add(new THREE.BoxGeometry(deck.widthM + 3, height, 1.2), materials.concrete, "west-portal");
    portal.position.set(x, baseY + hs[hs.length - 1] - 0.5 + height / 2, z);
    portal.rotation.y = Math.atan2(x - prev[0], z - prev[1]);
    const mouth = add(new THREE.BoxGeometry(deck.widthM - 1, 4.6, 1.3), new THREE.MeshStandardMaterial({ color: 0x0c0c0b, roughness: 1 }), "west-portal-mouth", false);
    mouth.position.set(x, baseY + hs[hs.length - 1] - 0.3 + 2.3, z);
    mouth.rotation.y = portal.rotation.y;
  }

  for (const mouth of asset.buildingMouths ?? []) {
    // 壁の外へ少し出した黒い箱。壁は中身の詰まった塊なので、開口を壁より奥に置くと
    // 壁に隠れる。階ごとの帯（外形を1.006倍した板）が壁から数十 cm 出るので、それより前へ出す。
    // 曲面の壁では、箱の両端が弦の分だけ壁から浮く（幅9 m・半径35 m で約0.3 m）。
    // 奥は日が届かない暗がりなので、光を受けない黒（空の照り返しで灰色に見えた）。
    const [nx, nz] = mouth.outward;
    const l = Math.hypot(nx, nz) || 1;
    const depth = 2;
    const box = add(new THREE.BoxGeometry(mouth.widthM, mouth.topM - mouth.bottomM, depth), new THREE.MeshBasicMaterial({ color: 0x080807 }), "building-mouth", false);
    box.position.set(mouth.at[0] + (nx / l) * (0.4 - depth / 2), baseY + (mouth.bottomM + mouth.topM) / 2, mouth.at[1] + (nz / l) * (0.4 - depth / 2));
    box.rotation.y = Math.atan2(nx, nz);
  }

  const tracks = new Map<string, { points: Vec2[]; heights: number[]; lateral: number }>();
  // 枕木（全線で1つの InstancedMesh）。以前は枕木が無く、細いレールが床の上に
  // 浮いて見えた（井の頭線の構内が「なんか変」）。
  const sleeperMatrices: THREE.Matrix4[] = [];
  const laid: Array<{ points: Vec2[]; heights: number[]; half: number }> = [];
  for (const rawTrack of asset.tracks) {
    // 横ずれは頂点へ焼き込み、滑らかな線に打ち直す（分岐で開く側線も曲線になる）。
    const smooth = smoothPath(
      rawTrack.points,
      heightsFor(rawTrack.railHeightM, rawTrack.points.length).map((h) => baseY + h),
      rawTrack.points.map((_, i) => (rawTrack.lateralOffsetM ?? 0) + (rawTrack.lateralOffsetsM?.[i] ?? 0)),
    );
    const track = { ...rawTrack, points: smooth.points };
    const heights = smooth.heights;
    const lateral = 0;
    const laterals = track.points.map(() => 0);
    tracks.set(track.id, { points: track.points, heights, lateral });
    const g = track.gaugeM / 2;
    const sleeperHalf = g + 0.5;
    add(sweepPrism(track.points, laterals.map((c) => c - sleeperHalf - 0.5), laterals.map((c) => c + sleeperHalf + 0.5), heights.map((h) => h - 0.42), heights.map((h) => h - 0.2)), ballast, `${track.id}-ballast`, false);
    for (const side of [-1, 1]) {
      const c = laterals.map((l) => l + side * g);
      add(sweepPrism(track.points, c.map((x) => x - 0.032), c.map((x) => x + 0.032), heights.map((h) => h - 0.13), heights), materials.rail, `${track.id}-rail`, false);
    }
    laid.push({ points: track.points, heights, half: sleeperHalf });
  }
  for (const tie of layContextSleepers(laid)) {
    const c = (tie.lo + tie.hi) / 2;
    sleeperMatrices.push(new THREE.Matrix4().compose(
      new THREE.Vector3(tie.x - tie.tz * c, tie.y - 0.2, tie.z + tie.tx * c),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(tie.tx, tie.tz)),
      new THREE.Vector3(tie.hi - tie.lo, 1, 1),
    ));
  }
  if (sleeperMatrices.length) {
    const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.14, 0.22), new THREE.MeshStandardMaterial({ color: 0x3b3731, roughness: 0.97 }), sleeperMatrices.length);
    sleeperMatrices.forEach((m, i) => sleepers.setMatrixAt(i, m));
    sleepers.instanceMatrix.needsUpdate = true;
    sleepers.computeBoundingSphere();
    sleepers.name = `${asset.id}-sleepers`;
    // 床版の上に敷いてあり、下へ落ちる影は床版の影に隠れる。
    receiveShadowOnly(sleepers);
    group.add(sleepers);
  }

  if (asset.catenary) createCatenary(group, asset.id, asset.catenary, tracks, portalMat, materials.metal);

  for (const shed of asset.sheds ?? []) {
    const track = shed.alongTrack ? tracks.get(shed.alongTrack) : undefined;
    const base = shed.alongTrack ? track : shed.alongDeck ? decks.get(shed.alongDeck) : undefined;
    if (!base) continue;
    const part = slice(base.points, base.heights, shed.fromM, shed.toM);
    // 線路に沿うときは、その線路の横ずれも足す。
    const shift = track?.lateral ?? 0;
    const centreLat = shift + (shed.lateralM ?? 0);
    const half = shed.widthM / 2;
    const platforms = shed.platforms ?? (shed.platform ? [{ lateralM: 0, ...shed.platform }] : []);
    const partNormals = rightNormals(part.points);
    for (const [i, platform] of platforms.entries()) {
      const lat = shift + platform.lateralM;
      let left: number | number[] = lat - platform.widthM / 2;
      let right: number | number[] = lat + platform.widthM / 2;
      const bound = platform.boundTrack ? tracks.get(platform.boundTrack) : undefined;
      if (bound) {
        // 線路に近い側の縁は動かさず、遠い側の縁を寄ってくる線路の中心から boundClearanceM の所に沿わせる
        // （寄ってくる線路に沿って細くなるホーム）。幅は widthM を超えない。
        const clearance = platform.boundClearanceM ?? 1.55;
        const sign = platform.lateralM >= 0 ? 1 : -1;
        const near = lat - sign * platform.widthM / 2;
        const far = part.points.map((point, k) => {
          const other = lateralOfPolyline(bound.points, point, partNormals[k]);
          // 線路が斜めに寄ってくるので、その線路に直角に clearance 離れるよう、横の向きでは 1/cos だけ取る。
          const edge = other === undefined ? near + sign * platform.widthM : other.lateral - sign * clearance / other.cos;
          const width = Math.max(0, Math.min(platform.widthM, sign * (edge - near)));
          return near + sign * width;
        });
        left = sign > 0 ? part.points.map(() => near) : far;
        right = sign > 0 ? far : part.points.map(() => near);
      }
      add(sweepPrism(part.points, left, right, part.heights.map((h) => h - 0.25), part.heights.map((h) => h + platform.heightM - 0.25)), materials.concrete, `${shed.id}-platform${i ? `-${i + 1}` : ""}`);
    }
    if (shed.roof === "none") continue;
    const roofMaterial = shed.roofColorHex ? new THREE.MeshStandardMaterial({ color: shed.roofColorHex, roughness: 0.85, metalness: 0.1 }) : roof;
    const roofBottom = part.heights.map((h) => h + shed.heightM);
    if (shed.roof === "gable") {
      // 浅い切妻（国鉄の渋谷駅、1963年に東から写した写真の奥：低く浅い屋根）。
      const rise = Math.min(0.8, half * 0.2);
      for (const dir of [-1, 1]) {
        add(sweepSheet(part.points, centreLat + dir * half, roofBottom, centreLat, roofBottom.map((h) => h + rise), 0.12), roofMaterial, `${shed.id}-roof`);
      }
    } else if (shed.roof === "twin-gable") {
      // 2つの切妻を並べた屋根（マイナビニュース（2018年7月8日）の写真：井の頭線の駅の上屋は M 字の稜線）。
      // 片側ずつ、軒から棟へ上がる薄い板を折れ線に沿って張る。
      const rise = 1.6;
      for (const centre of [-half / 2, half / 2]) {
        for (const dir of [-1, 1]) {
          const eave = centre + dir * (half / 2 + 0.3);
          add(sweepSheet(part.points, eave, roofBottom, centre, roofBottom.map((h) => h + rise), 0.12), roof, `${shed.id}-roof`);
        }
      }
    } else if (shed.roof === "profile" && shed.roofProfile && shed.roofProfile.length >= 2) {
      // 妻の形の折れ線に沿って、軒から軒へ薄い板を張る。
      const at = (f: number) => centreLat - half + f * shed.widthM;
      for (let k = 0; k + 1 < shed.roofProfile.length; k += 1) {
        const [fa, ra] = shed.roofProfile[k];
        const [fb, rb] = shed.roofProfile[k + 1];
        add(sweepSheet(part.points, at(fa), roofBottom.map((h) => h + ra), at(fb), roofBottom.map((h) => h + rb), 0.12), roofMaterial, `${shed.id}-roof`);
      }
      if (shed.endBoard) {
        const { bottomM, colorHex, vent } = shed.endBoard;
        const end = sampleAt(part.points, part.heights, shed.toM - shed.fromM);
        // 板の面の座標：x は右手、y はレール面からの高さ、z は線路の終わりの側（外）。
        const frame = new THREE.Matrix4().makeBasis(new THREE.Vector3(-end.tz, 0, end.tx), new THREE.Vector3(0, 1, 0), new THREE.Vector3(end.tx, 0, end.tz).multiplyScalar(-1))
          .setPosition(end.x, end.y, end.z);
        const outline = [...shed.roofProfile.map(([f, rise]) => new THREE.Vector2(at(f), shed.heightM + rise)), new THREE.Vector2(centreLat + half, bottomM), new THREE.Vector2(centreLat - half, bottomM)];
        add(new THREE.ExtrudeGeometry(new THREE.Shape(outline), { depth: 0.08, bevelEnabled: false }).applyMatrix4(frame),
          new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.9, side: THREE.DoubleSide }), `${shed.id}-end-board`);
        if (vent) {
          add(new THREE.BoxGeometry(vent.sizeM, vent.sizeM, 0.2).translate(vent.lateralM, vent.centreM, 0).applyMatrix4(frame),
            new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 1 }), `${shed.id}-end-vent`);
        }
      }
    } else if (shed.roof === "transverse-vaults" && shed.vaults) {
      // カマボコ屋根（東横線の渋谷駅）：線路と直角に軸を持つ円筒を、区間を等分して線路の向きに並べる。
      // 1つの筒の断面は弦 pitch・上がり rise の円弧。隣どうしは軒の高さの谷でつながる。
      const { count, riseM } = shed.vaults;
      const pitch = (shed.toM - shed.fromM) / count;
      const radius = (pitch * pitch / 4 + riseM * riseM) / (2 * riseM);
      const STEPS = 10;
      const sheets: THREE.BufferGeometry[] = [];
      const screens: THREE.BufferGeometry[] = [];
      for (let v = 0; v < count; v += 1) {
        const pts: Vec2[] = [];
        const bottom: number[] = [];
        for (let k = 0; k <= STEPS; k += 1) {
          const along = (k / STEPS - 0.5) * pitch;
          const p = sampleAt(base.points, base.heights, shed.fromM + (v + k / STEPS) * pitch);
          pts.push([p.x, p.z]);
          bottom.push(p.y + shed.heightM + Math.sqrt(radius * radius - along * along) - (radius - riseM));
        }
        sheets.push(sweepPrism(pts, centreLat - half, centreLat + half, bottom, bottom.map((h) => h + 0.12)));
        // 妻（筒の両端）の幕：上は筒の円弧、下は軒から垂れる逆向きの円弧（1965年ごろの写真の東の面の
        // 白い「目」の形）。垂れの深さは `sagM`。
        if (shed.vaults.sagM) {
          const normals = rightNormals(pts);
          for (const side of [-1, 1]) {
            const lat = centreLat + side * half;
            const at = (k: number, y: number) => [pts[k][0] + normals[k][0] * lat, y, pts[k][1] + normals[k][1] * lat];
            const positions: number[] = [];
            for (let k = 0; k < STEPS; k += 1) {
              // 軒は筒の両端の高さを結ぶ線。そこから放物線で垂らす。
              const sag = (j: number) => {
                const u = (j / STEPS - 0.5) * 2;
                const eave = bottom[0] + ((bottom[STEPS] - bottom[0]) * j) / STEPS;
                return eave - shed.vaults!.sagM! * (1 - u * u);
              };
              const a0 = at(k, bottom[k]);
              const a1 = at(k + 1, bottom[k + 1]);
              const b0 = at(k, sag(k));
              const b1 = at(k + 1, sag(k + 1));
              positions.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
            }
            const g = new THREE.BufferGeometry();
            g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
            g.computeVertexNormals();
            screens.push(g);
          }
        }
      }
      add(mergeGeometries(sheets)!, roofMaterial, `${shed.id}-roof`);
      if (screens.length) {
        const screenMaterial = new THREE.MeshStandardMaterial({ color: shed.vaults.screenColorHex ?? "#d8d4c8", roughness: 0.8, side: THREE.DoubleSide });
        add(mergeGeometries(screens)!, screenMaterial, `${shed.id}-end-screens`);
      }
    } else {
      // 平らな屋根。中心は lateralM（線路に沿うときはその横ずれも）に置く。
      add(sweepPrism(part.points, centreLat - half, centreLat + half, roofBottom, roofBottom.map((h) => h + 0.35)), roofMaterial, `${shed.id}-roof`);
    }
    if (shed.roof === "ridge") {
      add(sweepPrism(part.points, -0.9, 0.9, roofBottom.map((h) => h + 0.35), roofBottom.map((h) => h + 0.95)), ridge, `${shed.id}-ridge`);
    }
    if (shed.walls === "glazed") {
      // 鉄骨の枠にガラスの段（Sassy 0049：4段ほどの大きな窓が床の縁に並ぶ）。
      const glass = new THREE.MeshStandardMaterial({ map: glazingTexture(), roughness: 0.35, metalness: 0.2, side: THREE.DoubleSide });
      const walls: THREE.BufferGeometry[] = [];
      const normals = rightNormals(part.points);
      for (const side of [-1, 1]) {
        for (let i = 0; i < part.points.length - 1; i += 1) {
          const at = (k: number, y: number) => [part.points[k][0] + normals[k][0] * side * half, y, part.points[k][1] + normals[k][1] * side * half];
          const length = Math.hypot(part.points[i + 1][0] - part.points[i][0], part.points[i + 1][1] - part.points[i][1]);
          const a0 = at(i, part.heights[i]);
          const a1 = at(i, roofBottom[i]);
          const b0 = at(i + 1, part.heights[i + 1]);
          const b1 = at(i + 1, roofBottom[i + 1]);
          const g = new THREE.BufferGeometry();
          g.setAttribute("position", new THREE.Float32BufferAttribute([...a0, ...b0, ...b1, ...a0, ...b1, ...a1], 3));
          // 1区画 3.2 m × 2.2 m。
          const u = length / 3.2;
          const v = shed.heightM / 2.2;
          g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, u, 0, u, v, 0, 0, u, v, 0, v], 2));
          g.computeVertexNormals();
          walls.push(g);
        }
      }
      add(mergeGeometries(walls)!, glass, `${shed.id}-glazed-wall`);
    }
    // 屋根の柱：両側（"centre" なら中心に1列）に8 mおき。
    const length = shed.toM - shed.fromM;
    const columnLats = shed.columns === "centre" ? [centreLat] : [centreLat - (half - 0.4), centreLat + (half - 0.4)];
    // 妻の形の谷（内側で上がりが0の点）にも柱を1列立てる（マイナビニュース（2018年7月8日）の写真・楽天ブログ「気になる広場」の1969年2月の写真）。
    if (shed.roof === "profile") {
      for (const [f, rise] of (shed.roofProfile ?? []).slice(1, -1)) if (rise === 0) columnLats.push(centreLat - half + f * shed.widthM);
    }
    // カマボコ屋根は筒の継ぎ目ごとに柱（1965年ごろの写真の東の面）。ほかは8 mおき。
    const columnStepM = shed.roof === "transverse-vaults" && shed.vaults ? length / shed.vaults.count : 8;
    for (let s = 0; s <= length + 1e-6; s += columnStepM) {
      const p = sampleAt(part.points, part.heights, s);
      for (const lat of columnLats) {
        const column = add(new THREE.BoxGeometry(0.35, shed.heightM, 0.35), materials.metal, `${shed.id}-column`);
        column.position.set(p.x + -p.tz * lat, p.y + shed.heightM / 2, p.z + p.tx * lat);
      }
    }
  }

  for (const vehicle of asset.vehicles ?? []) {
    const track = tracks.get(vehicle.trackId);
    if (!track) continue;
    const p = sampleAt(track.points, track.heights, vehicle.alongM);
    const bodyMat = new THREE.MeshStandardMaterial({ color: vehicle.bodyColorHex, roughness: 0.55, metalness: 0.15 });
    const roofMat = new THREE.MeshStandardMaterial({ color: vehicle.roofColorHex ?? vehicle.bodyColorHex, roughness: 0.6 });
    const x = p.x + -p.tz * track.lateral;
    const z = p.z + p.tx * track.lateral;
    const yaw = Math.atan2(p.tx, p.tz);
    const body = add(new RoundedBoxGeometry(vehicle.widthM, vehicle.heightM * 0.72, vehicle.lengthM, 4, 0.12), bodyMat, `${vehicle.id}-body`);
    body.position.set(x, p.y + vehicle.heightM * 0.36 + 0.4, z);
    body.rotation.y = yaw;
    const top = add(new RoundedBoxGeometry(vehicle.widthM * 0.98, vehicle.heightM * 0.3, vehicle.lengthM * 0.98, 4, 0.1), roofMat, `${vehicle.id}-roof`);
    top.position.set(x, p.y + vehicle.heightM * 0.72 + vehicle.heightM * 0.15 + 0.4, z);
    top.rotation.y = yaw;
  }

  // 編成（銀座線）。形ごとに1つのInstancedMeshで描くので、何本置いても draw call は
  // 材質の数×形の数で止まる。編成の車番（`formation`、渋谷寄りから）があれば、車番で形を
  // 選ぶ。無ければ両端を先頭車、中を代用の中間車にする。
  const trains = asset.trains ?? [];
  if (trains.length) {
    const placements = Object.fromEntries(EIDAN_VARIANTS.map((v) => [v, [] as THREE.Matrix4[]])) as Record<Eidan2000Variant, THREE.Matrix4[]>;
    const matrix = (s: number, track: { points: Vec2[]; heights: number[]; lateral: number }, flip: boolean) => {
      const p = sampleAt(track.points, track.heights, s);
      const yaw = Math.atan2(p.tx, p.tz) + (flip ? Math.PI : 0);
      const position = new THREE.Vector3(p.x + -p.tz * track.lateral, p.y, p.z + p.tx * track.lateral);
      return new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
    };
    for (const train of trains) {
      const track = tracks.get(train.trackId);
      if (!track) continue;
      for (let i = 0; i < train.cars; i += 1) {
        const centre = train.headAlongM - (i + 0.5) * EIDAN_2000.pitchM;
        const isHead = i === 0;
        const isTail = i === train.cars - 1;
        const carNumber = train.formation?.[i];
        const variant: Eidan2000Variant = carNumber ? eidanVariantForCarNumber(carNumber) : isHead || isTail ? "cab" : "middle";
        // 先頭車は運転台を外へ向ける（後ろの先頭車は180°回す）。
        placements[variant].push(matrix(centre, track, variant === "cab" && isTail));
      }
    }
    const materials = createEidan2000Materials();
    for (const variant of EIDAN_VARIANTS) {
      const list = placements[variant];
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(buildEidan2000Geometry(variant), materials, list.length);
      list.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.name = `${asset.id}-eidan-2000-${variant}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  return group;
}

/**
 * 掘割（`cutTerrain`）の床の下へ回廊の地形を下げる格子点（2026-10-28）。
 *
 * 地形は2025年のDEMで、今の渋谷は1969年の井の頭線の構内の上まで埋まっている。
 * 床から `marginM` 以内の格子点を、床の面から0.4 m下まで下げる。返すのは
 * `clampHeightGrid` の形（格子点の添字と、cm単位の上限）の並び。
 */
export function contextRailTerrainCutNodes(
  asset: ContextRailAsset,
  baseY: number,
  grid: { originX: number; originZ: number; stepM: number; cols: number; rows: number },
  marginM = grid.stepM,
): number[] {
  // 床の縁から格子1つ分までは下げる。1.5 m だけだと、外の格子点（今の地面）から
  // 中の格子点へ下る三角形の斜面が床の上へ掛かった（10 m格子）。北の縁は
  // 擁壁が立つので、その裏で下がった地面は線路からは見えない。
  const nodes: number[] = [];
  for (const deck of asset.decks) {
    if (!deck.cutTerrain) continue;
    const heights = heightsFor(deck.railHeightM, deck.points.length).map((h) => baseY + h);
    const chain = cumulative(deck.points);
    const reach = Math.max(deck.widthM / 2, ...(deck.edgesM ?? []).map(([l, r]) => Math.max(-l, r))) + marginM;
    const xs = deck.points.map((p) => p[0]);
    const zs = deck.points.map((p) => p[1]);
    const i0 = Math.max(0, Math.floor((Math.min(...xs) - reach - grid.originX) / grid.stepM));
    const i1 = Math.min(grid.cols - 1, Math.ceil((Math.max(...xs) + reach - grid.originX) / grid.stepM));
    const j0 = Math.max(0, Math.floor((Math.min(...zs) - reach - grid.originZ) / grid.stepM));
    const j1 = Math.min(grid.rows - 1, Math.ceil((Math.max(...zs) + reach - grid.originZ) / grid.stepM));
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const x = grid.originX + i * grid.stepM;
        const z = grid.originZ + j * grid.stepM;
        let best: number | null = null;
        for (let k = 0; k < deck.points.length - 1; k += 1) {
          const [ax, az] = deck.points[k];
          const [bx, bz] = deck.points[k + 1];
          const dx = bx - ax;
          const dz = bz - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
          if (!withinDeck(deck, chain, k, t, x - (ax + dx * t), z - (az + dz * t), dx, dz, marginM)) continue;
          const h = heights[k] + (heights[k + 1] - heights[k]) * t - 0.4;
          best = best === null ? h : Math.min(best, h);
        }
        if (best !== null) nodes.push(j * grid.cols + i, Math.round(best * 100));
      }
    }
  }
  return nodes;
}

/** 床の折れ線の累積距離と、縁までの最大の横幅・外接矩形（床ごとに一度だけ求める）。 */
const deckExtents = new WeakMap<ContextRailDeck, { chain: number[]; reach: number; minX: number; maxX: number; minZ: number; maxZ: number }>();
function deckExtent(deck: ContextRailDeck) {
  let extent = deckExtents.get(deck);
  if (!extent) {
    const xs = deck.points.map((p) => p[0]);
    const zs = deck.points.map((p) => p[1]);
    extent = {
      chain: cumulative(deck.points),
      reach: Math.max(deck.widthM / 2, ...(deck.edgesM ?? []).map(([l, r]) => Math.max(-l, r))),
      minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs),
    };
    deckExtents.set(deck, extent);
  }
  return extent;
}

/** 区間 k の t の位置から (ox, oz) ずれた点が、床の縁から marginM 以内にあるか。 */
function withinDeck(deck: ContextRailDeck, chain: readonly number[], k: number, t: number, ox: number, oz: number, dx: number, dz: number, marginM: number) {
  const l = Math.hypot(dx, dz) || 1;
  const along = (ox * dx + oz * dz) / l;
  const lateral = (ox * -dz + oz * dx) / l;
  const s = chain[k] + (chain[k + 1] - chain[k]) * t;
  // 区間の端より先（折れ線の外へ回った点）は、端からの距離で測る。
  const side = lateral >= 0 ? 1 : -1;
  const edge = Math.abs(deckEdgeAt(deck, chain, s, side));
  return Math.hypot(Math.max(0, Math.abs(lateral) - edge), Math.abs(along) < 1e-6 ? 0 : along) <= marginM;
}

/**
 * 点 (x, z) が掘割（`cutTerrain`）の床の上にあるか（2026-10-28）。
 * `anyDeck` なら、高架の床（銀座線の車庫など）も含める（建物の除外）。
 *
 * 1969年版の街路は OSM（今の道）から作るので、井の頭線の構内の跡を通る今の道が
 * 構内の上に重なっていた（マイナビニュース（2018年7月8日）の写真：構内の北はすぐ建物で、道は無い）。
 * 建物の4段の A（目印の資産）が地面を決めるので、その範囲の道は描かない。
 */
export function contextRailCutCovers(asset: ContextRailAsset, x: number, z: number, marginM = 0.5, anyDeck = false) {
  for (const deck of asset.decks) {
    if (!deck.cutTerrain && !anyDeck) continue;
    const { chain, reach, minX, maxX, minZ, maxZ } = deckExtent(deck);
    // 街路の三角形ごと・建物ごとに呼ばれる。床の外接矩形の外は折れ線を見ない。
    if (x < minX - reach - marginM || x > maxX + reach + marginM || z < minZ - reach - marginM || z > maxZ + reach + marginM) continue;
    for (let k = 0; k < deck.points.length - 1; k += 1) {
      const a = deck.points[k];
      const b = deck.points[k + 1];
      const ax = a[0];
      const az = a[1];
      const dx = b[0] - ax;
      const dz = b[1] - az;
      const t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
      if (t < 0 || t > 1) continue;
      if (withinDeck(deck, chain, k, t, x - (ax + dx * t), z - (az + dz * t), dx, dz, marginM)) return true;
    }
  }
  return false;
}
