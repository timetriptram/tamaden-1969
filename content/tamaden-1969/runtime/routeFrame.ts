// 経路の座標系と、沿線の造形が共通に使う小さな補助：距離程と横の offset から世界座標を出す
// worldPoint / vehicleTrackPoint、資産の placement の読み方、縁石の表、箱の UV。
// 経路に沿った帯と曲線（createRouteRibbonGeometry・createRouteCurve）もここ。年代を知らない。1969年版の区間（sites/*.ts）・沿線の型（linesideFittings.ts）・TrainSimulator.tsx が使う。
import * as THREE from "three";
import {
  SPINE_LENGTH,
  SHARED_TRACK_START,
  TRAIN_TRACK_OFFSET,
  elevationFor,
  routeX,
  routeZ,
  trackAlignmentAt,
  ROUTE_LENGTH,
} from "./tamadenRoute";
import { kerbOnSide } from "./axisKerbs.ts";
import type { IntersectionAsset } from "./worldAssetTypes";
import { curveFrames, sweepClosedProfile } from "./trackGeometry.ts";
import { placeLocal, routeReferenceFor, type PlacementLike } from "./worldPlacement";

export function worldPoint(distance: number, lateral = 0) {
  return worldPointInto(new THREE.Vector3(), distance, lateral);
}

/** worldPoint を target に書く。毎 frame 呼ぶ所（道路の車など）は、使い回すベクトルを渡す。 */
export function worldPointInto(target: THREE.Vector3, distance: number, lateral = 0) {
  const clamped = Math.max(0, Math.min(SPINE_LENGTH, distance));
  target.set(routeX(clamped), elevationFor(clamped), routeZ(clamped));
  if (lateral === 0) return target;
  const sampleA = Math.max(0, clamped - 2);
  const sampleB = Math.min(SPINE_LENGTH, clamped + 2);
  const tangentX = routeX(sampleB) - routeX(sampleA);
  const tangentZ = routeZ(sampleB) - routeZ(sampleA);
  const length = Math.hypot(tangentX, tangentZ) || 1;
  target.x += (tangentZ / length) * lateral;
  target.z -= (tangentX / length) * lateral;
  return target;
}

/** 線路の上の点。worldPoint と同じ座標の約束で、折れ線でなく円曲線そのものに乗る（trackAlignmentAt）。 */
export function trackPoint(distance: number, lateral = 0) {
  const clamped = Math.max(0, Math.min(SPINE_LENGTH, distance));
  const { x, z, headingRad } = trackAlignmentAt(clamped);
  return new THREE.Vector3(x + Math.sin(headingRad) * lateral, elevationFor(clamped), z - Math.cos(headingRad) * lateral);
}

// ---- absolute placement helpers --------------------------------------
// World assets carry absolute local-ENU coordinates now, but the corridor's
// terrain height is still only defined along the route, so ground height comes
// from the derived route distance. That is an approximation which holds while
// every asset sits within the modelled corridor; a traced back street far from
// the line will need real terrain before it can be placed vertically.

/** Route distance/lateral derived from an absolute placement. Never stored. */
export function placementRouteRef(placement: PlacementLike) {
  return routeReferenceFor(placement.x, placement.z);
}

function placementPoint(placement: PlacementLike, localX = 0, localZ = 0) {
  const world = placeLocal(placement, localX, localZ);
  const ref = routeReferenceFor(world.x, world.z);
  return new THREE.Vector3(world.x, elevationFor(ref.distanceM), world.z);
}

/** Orient a group so its local +Z runs along the placement's heading. */
export function orientToPlacement(object: THREE.Object3D, placement: PlacementLike) {
  const here = placementPoint(placement);
  const ahead = placementPoint(placement, 0, 3);
  object.position.copy(here);
  orientLocalZ(object, ahead.sub(here));
}

/**
 * Cross streets in one section, ordered along the line, with their derived
 * route distance. `surfaces.crossStreetDistancesM` used to duplicate this list
 * and only that copy was ever drawn, so the two definitions were free to drift
 * apart; the intersection assets are now the single definition.
 */
export function intersectionsIn(
  world: { assets: unknown[] },
  startM: number,
  endM: number,
): Array<{ asset: IntersectionAsset; distanceM: number }> {
  return (world.assets as IntersectionAsset[])
    .filter((asset) => asset.type === "intersection")
    .map((asset) => ({ asset, distanceM: placementRouteRef(asset.placement).distanceM }))
    .filter(({ distanceM }) => distanceM >= startM && distanceM <= endM)
    .sort((a, b) => a.distanceM - b.distanceM);
}

// The published route datum ends at the stop marker, while a 21 m vehicle can
// legitimately straddle that datum. Extend only the vehicle's kinematic rail
// by the terminal tangent so no bogie samples collapse onto a clamped endpoint.
export function vehicleTrackPoint(distance: number, lateral = TRAIN_TRACK_OFFSET) {
  if (distance >= 0 && distance <= SPINE_LENGTH) return trackPoint(distance, lateral);
  const atStart = distance < 0;
  const edgeDistance = atStart ? 0 : SPINE_LENGTH;
  const insideDistance = atStart ? 4 : SPINE_LENGTH - 4;
  const edge = trackPoint(edgeDistance, lateral);
  const inside = trackPoint(insideDistance, lateral);
  const derivative = atStart
    ? inside.sub(edge).multiplyScalar(1 / 4)
    : edge.clone().sub(inside).multiplyScalar(1 / 4);
  return edge.addScaledVector(derivative, distance - edgeDistance);
}

export function vehicleTrackTangent(distance: number, halfWindowM = 0.75, lateral = TRAIN_TRACK_OFFSET) {
  return vehicleTrackPoint(distance + halfWindowM, lateral)
    .sub(vehicleTrackPoint(distance - halfWindowM, lateral))
    .normalize();
}

// The 6.985 m dimension is a rigid straight-line distance from articulation
// pivot to end-bogie centre, not an arc-length offset along a curved rail.
export function routeDistanceAtChord(
  articulationDistance: number,
  direction: -1 | 1,
  chordLengthM: number,
  lateral = TRAIN_TRACK_OFFSET,
) {
  const pivot = vehicleTrackPoint(articulationDistance, lateral);
  let low = 0;
  let high = chordLengthM;
  while (
    vehicleTrackPoint(articulationDistance + direction * high, lateral).distanceTo(pivot) < chordLengthM
    && high < chordLengthM * 2
  ) high *= 1.25;
  for (let iteration = 0; iteration < 28; iteration += 1) {
    const middle = (low + high) / 2;
    const chord = vehicleTrackPoint(articulationDistance + direction * middle, lateral).distanceTo(pivot);
    if (chord < chordLengthM) low = middle;
    else high = middle;
  }
  return articulationDistance + direction * ((low + high) / 2);
}

// ---- 連接車の据え付け（1編成ぶんの運動学） --------------------------------
//
// デハ200形が線路の上でどういう姿勢を取るかは、自列車にも対向列車にも同じ
// 規則が要る。描画ループの中に書いたままだと2本目を出した時点で同じ計算が
// 2箇所に書かれ、必ず片方だけ直される。ここを唯一の定義にする。
//
// 拘束は変えていない：3台車の中心はそれぞれサンプルしたレール点に乗り、
// 2つの車体はTS-501（原点）で蝶番になって、拘束された台車中心を結ぶ弦から
// 向きを取る。幌は2つの車体端の間を補間する。

export function orientLocalZ(object: THREE.Object3D, direction: THREE.Vector3) {
  const localZ = direction.clone().normalize();
  // Three.js expects a proper right-handed rotation basis.  `Z x up`, used
  // previously, produced a reflected matrix (determinant -1), which cannot be
  // represented by a quaternion and left route-aligned objects at invalid
  // headings.  Keep local Y as close to world-up as possible while mapping
  // local +Z onto the requested direction.
  const localX = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), localZ).normalize();
  const localY = new THREE.Vector3().crossVectors(localZ, localX).normalize();
  object.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(localX, localY, localZ));
}

/**
 * 縁石が軌道から `side` の側（+1＝正の lateral）にどれだけ離れているか。
 *
 * 承認した車道の幅（道玄坂19.0 m、上通の先は両側の縁石を測った表、大坂上の先—三軒茶屋の手前30 m、
 * 三軒茶屋の先24 m）から作った縁石表（`axisKerbs.ts`）を読む。1968–69年の写真では
 * 電柱・街灯はどこでも歩道の縁に立つので、それらはここに立てる。以前は大橋まで
 * 1つの幅に固定していて、30 m の大坂—大橋では車道の中に立っていた。
 *
 * 道玄坂へ斜めに入る416 m付近では、片側の縁石が軌道のすぐ脇か反対側に来る。
 * そこは専用軌道と同じ4.65 mより内へは寄せない（柱が軌道に立たないように）。
 */
const KERB_MIN_OFFSET_M = 4.65;
export function kerbOffsetAt(distanceM: number, side: 1 | -1 = 1) {
  const kerb = kerbOnSide(distanceM, side);
  return Math.max(KERB_MIN_OFFSET_M, kerb ?? KERB_MIN_OFFSET_M);
}

/**
 * Plan-projected uv in metres (x, z of the geometry's own coordinates).
 *
 * The asphalt map repeats at a real size (ASPHALT_TILE_M). The corridor's
 * street surfaces carry only position and normal, and until 2026-10-29 they
 * were drawn with that map and its normal map anyway: with no uv the map read
 * one texel and the normal map's tangent frame (from uv derivatives) went
 * degenerate, which printed rings centred on the camera across every street.
 * Slabs and ribbons whose uv was 0..1 over tens of metres stretched the grain
 * into the shingle-like stripes seen up close.
 *
 * 立った面（道の縁の側面）は、真上から写すと高さの向きに模様が変わらず、縦に伸びて破線のような筋に見える
 * （作者 2026-12-23、2025年版の運転席）。`standingFaces` を立てると、立った面だけを、面に沿った水平の距離と
 * 高さで貼る。立てるのは2025年版の道だけで、1969年版の見えは変えていない。
 */
export function setPlanarUv<T extends THREE.BufferGeometry>(geometry: T, standingFaces = false): T {
  const position = geometry.getAttribute("position");
  const normal = standingFaces ? geometry.getAttribute("normal") : undefined;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const nx = normal ? normal.getX(i) : 0;
    const nz = normal ? normal.getZ(i) : 0;
    const flat = Math.hypot(nx, nz);
    const standing = flat > 0.9;
    uv[i * 2] = standing ? (x * -nz + z * nx) / flat : x;
    uv[i * 2 + 1] = standing ? position.getY(i) : z;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/**
 * 縁石：角のある断面（幅0.18 m、角を少し落とす）を線に沿って押し出す。中心は以前の
 * 丸い管（半径0.14 m）と同じ所で、上面も同じ高さ（+0.10 m）。写真：大橋（Sassy 0112）・
 * 上通（東急フォトミュージアム 品番02088000788）の縁石は角のある石で、丸い管では無かった。
 */
const KERB_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [-0.09, -0.22], [0.09, -0.22], [0.09, 0.085], [0.075, 0.1], [-0.075, 0.1], [-0.09, 0.085],
];
export function kerbGeometry(curve: THREE.Curve<THREE.Vector3>, segments: number) {
  return sweepClosedProfile(curveFrames(curve, segments), KERB_PROFILE);
}

/**
 * BoxGeometry uv in metres on every face, so a texture repeats at a real size
 * whatever the box's dimensions (the default is 0..1 per face, which stretches
 * one tile over a 30 m retaining wall).
 */
export function setBoxMetricUv<T extends THREE.BufferGeometry>(geometry: T, width: number, height: number, depth: number): T {
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  // BoxGeometry faces in order: +x, -x (u = depth, v = height), +y, -y (u = width,
  // v = depth), +z, -z (u = width, v = height), 4 vertices each.
  const sizes: Array<[number, number]> = [[depth, height], [depth, height], [width, depth], [width, depth], [width, height], [width, height]];
  for (let face = 0; face < 6; face += 1) {
    for (let k = 0; k < 4; k += 1) {
      const i = face * 4 + k;
      uv.setXY(i, uv.getX(i) * sizes[face][0], uv.getY(i) * sizes[face][1]);
    }
  }
  uv.needsUpdate = true;
  return geometry;
}

/** BoxGeometry の上下の面（+y・−y）だけ u と v を入れ替える。 */
export function swapBoxTopUv<T extends THREE.BufferGeometry>(geometry: T): T {
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 8; i < 16; i += 1) uv.setXY(i, uv.getY(i), uv.getX(i));
  uv.needsUpdate = true;
  return geometry;
}

/**
 * 専用軌道（砂利と枕木）が終わり、併用軌道（舗装に埋めたレール）が始まる距離程。
 *
 * 2026-12-24、資料から読み直した。位置は、1968年1月の空撮（ANNnewsCH「東京ヘリ撮50年」）で決めた。北の線路の日なたに、
 * 線路をほぼ直角に横切る明暗の段があり、溝の縞はその西だけに出る。同じ空撮から置いた家の西の角から、線路に沿って約7 m 西。
 * 模型の route では 410.3 m（±1.5〜2 m）。この数は、専用軌道の直線と道玄坂の中心線が今の所にある事が前提で、線路の曲線を
 * 引き直したら、家の角と一緒に測り直す。家の角は同じ空撮から読んだ点なので、位置の別の裏付けにはならない。
 *
 * 『よみがえる玉電』26頁下（荻原二郎、1968年10月）と8mm（YouTube o227aCP1UUk 0:19〜0:29）でも、上り・下りの線をまたぐ
 * 1本の線で砂利が終わり、線は銀座線の車庫の掘割の西の端（depotCutting.ts）の脇を通る。ただし距離程は、撮影位置を解くときに
 * 置く線路の円で決まる（今の円なら約411〜413 m、始まり392 m・半径123 m の円なら約405〜408 m、円に頼らなければ約404〜408 m）。
 * 位置の決め手には使わない。1963年・66年の航空写真には 408〜411.5 m に弱い段があるが、影の終わりとも読める。
 * 東急フォトミュージアム 品番02088001900 では電車と車の陰。
 *
 * 線路に直角の1本：空撮では北の線路で傾き約3度まで。南の線路は影で見えず、同じ線の続きとした（assumed）。
 * 縁の石や段の有無は分からない（縁の帯は置かない、作者 2026-10-30）。
 *
 * 前は、出口の北の「三角の島」の頂点の0.5 m 先（406.5 m）だった。412 m では砂利が車道に面して出る、という作者の
 * 指摘（2026-10-30）に合わせた物で、いまはそこに家・立て看板・歩道がある（dogenzakaExitNorth.ts）。
 */
export const DEDICATED_TRACK_END_M = SHARED_TRACK_START - 5.7;

/**
 * `lateralAt` lets the curve move sideways along its length - used to walk the
 * kerb in and out as the carriageway changes width. It receives the distance
 * along the route and returns the lateral offset to use instead of `lateral`.
 */
export function createRouteCurve(
  lateral: number,
  yOffset = 0,
  samples = 520,
  start = 0,
  end = SPINE_LENGTH,
  lateralAt?: (distanceM: number) => number,
) {
  const points = Array.from({ length: samples }, (_, index) => {
    const distance = start + (index / (samples - 1)) * (end - start);
    const point = worldPoint(distance, lateralAt ? lateralAt(distance) : lateral);
    point.y += yOffset;
    return point;
  });
  return new THREE.CatmullRomCurve3(points, false, "centripetal");
}

/**
 * `widthAt` lets the ribbon change width along its length. It receives the
 * fraction travelled (0 at `start`, 1 at `end`) and returns a multiplier on the
 * two offsets. Without it the ribbon is parallel-sided, as before.
 *
 * `metricUv` gives uv in metres (lateral offset, route distance) for surfaces
 * whose texture repeats at a real size (asphalt, ballast). Otherwise u runs
 * 0..1 across and v is distance / 8, as before.
 */
export function createRouteRibbonGeometry(
  leftOffset: number,
  rightOffset: number,
  yOffset: number,
  segments = 560,
  start = 0,
  end = ROUTE_LENGTH,
  widthAt?: (t: number) => number,
  metricUv = false,
) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index <= segments; index += 1) {
    const t = index / segments;
    const distance = start + t * (end - start);
    const k = widthAt ? widthAt(t) : 1;
    const left = worldPoint(distance, leftOffset * k);
    const right = worldPoint(distance, rightOffset * k);
    left.y += yOffset;
    right.y += yOffset;
    positions.push(left.x, left.y, left.z, right.x, right.y, right.z);
    if (metricUv) uvs.push(leftOffset * k, distance, rightOffset * k, distance);
    else uvs.push(0, distance / 8, 1, distance / 8);
    if (index < segments) {
      const a = index * 2;
      indices.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createRouteWallGeometry(lateral: number, height: number, segments: number, start: number, end: number) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index <= segments; index += 1) {
    const distance = start + (index / segments) * (end - start);
    const point = worldPoint(distance, lateral);
    positions.push(point.x, point.y - 0.72, point.z, point.x, point.y + height, point.z);
    if (index < segments) {
      const base = index * 2;
      indices.push(base, base + 2, base + 1, base + 2, base + 3, base + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
