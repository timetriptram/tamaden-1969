// 道路の車の立体。
//
// 形は `periodRoadVehicles.ts` の側面・正面・平面の輪郭から作る。車体は
// 「側面の輪郭を横へ押し出したもの」「正面の輪郭を前後へ押し出したもの」
// 「平面の輪郭を上下へ押し出したもの」の共通部分で、前から後ろへ輪切りにした
// 断面をつないで張る。レビュー図（`render-road-vehicle-review.mjs`）と同じ関数
// から作るので、承認した図と画面の形が食い違わない。
//
// 窓・タイヤは頂点色で暗くし、塗色は instanceColor で掛ける。暗い頂点に何色を
// 掛けても暗いままなので、1型1 draw callで塗り分けができる。帯のある塗り
// （タクシー・バス、Review 3）は、地の色と帯を頂点色に焼いた形を塗りごとに作り、
// instanceColor は白にする。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { pointInRing } from "./pointInRing.ts";

import {
  axlesOf,
  frontProfile,
  frontWindows,
  planOutlines,
  sideProfile,
  sideWindows,
  tyreRadiusOf,
  type Point2,
  type RoadVehicleArchetype,
} from "./periodRoadVehicles.ts";
import type { Livery } from "./periodRoadVehiclePaint.ts";

// 頂点色は線形の値（three.js は頂点色を線形として扱う）。0.05 は画面では25%の
// 灰色に見えて、タイヤが道路より明るくなった（2026-10-25）。
const PAINT = [1, 1, 1] as const;
const GLASS = [0.008, 0.01, 0.012] as const;
const TYRE = [0.008, 0.008, 0.008] as const;
const LAMP = [0.95, 0.92, 0.82] as const;

/** 多角形を縦線 x で切ったときの、下端と上端の z。 */
function verticalSpan(polygon: readonly Point2[], x: number): [number, number] | null {
  let low = Infinity;
  let high = -Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    const [x0, z0] = polygon[index];
    const [x1, z1] = polygon[(index + 1) % polygon.length];
    if ((x < Math.min(x0, x1)) || (x > Math.max(x0, x1))) continue;
    const z = x1 === x0 ? Math.max(z0, z1) : z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
    const zLow = x1 === x0 ? Math.min(z0, z1) : z;
    low = Math.min(low, zLow);
    high = Math.max(high, z);
  }
  return high > low ? [low, high] : null;
}

/** 多角形を横線 z（または x）で切ったときの、|y| の最大。 */
function halfWidthAt(polygon: readonly Point2[], along: number, axis: 0 | 1): number {
  let best = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const lo = Math.min(a[axis], b[axis]);
    const hi = Math.max(a[axis], b[axis]);
    if (along < lo || along > hi) continue;
    const other = axis === 0 ? 1 : 0;
    const t = hi === lo ? 0 : (along - a[axis]) / (b[axis] - a[axis]);
    best = Math.max(best, Math.abs(a[other] + (b[other] - a[other]) * Math.max(0, Math.min(1, t))));
  }
  return best;
}

/** 閉じた輪郭から、角の丸みの細かい点を省いた折れ点（外れは `OUTLINE_TOLERANCE_M` まで）。 */
const OUTLINE_TOLERANCE_M = 0.03;
function cornersOf(polygon: readonly Point2[]): Point2[] {
  const offsetFrom = ([ax, ay]: Point2, [bx, by]: Point2, [px, py]: Point2) => {
    const length = Math.hypot(bx - ax, by - ay);
    return length < 1e-9 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (py - ay) - (by - ay) * (px - ax)) / length;
  };
  const reduce = (points: readonly Point2[]): Point2[] => {
    let worst = 0;
    let at = 0;
    for (let index = 1; index < points.length - 1; index += 1) {
      const offset = offsetFrom(points[0], points[points.length - 1], points[index]);
      if (offset > worst) [worst, at] = [offset, index];
    }
    if (worst <= OUTLINE_TOLERANCE_M) return [points[0], points[points.length - 1]];
    return [...reduce(points.slice(0, at + 1)).slice(0, -1), ...reduce(points.slice(at))];
  };
  return reduce([...polygon, polygon[0]]).slice(0, -1);
}

/**
 * 断面の刻み。`far` は画面で小さく写る車に使う粗い形で、輪郭（側面・正面・平面の折れ点）と窓・帯の縁は
 * `near` と同じ所に置き、そのあいだの刻みだけを減らす。
 */
export type RoadVehicleDetail = "near" | "far";
const DETAIL = {
  near: { stepM: 0.12, spareLevels: 10, roofSteps: 6, wheelSegments: 14 },
  far: { stepM: 1.2, spareLevels: 1, roofSteps: 4, wheelSegments: 8 },
} as const;

/**
 * 車体。断面は「左の側面を下から上へ → 屋根を左から右へ → 右の側面を上から
 * 下へ → 床を右から左へ」の閉じた輪。座標は車の局所系で、+X が右、+Y が上、
 * +Z が後ろ（前端が -L/2）。
 */
function bodyGeometry(vehicle: RoadVehicleArchetype, livery: Livery | undefined, detail: RoadVehicleDetail) {
  const { lengthM: L } = vehicle.dimensions;
  const side = sideProfile(vehicle);
  const front = frontProfile(vehicle);
  const { body: plan } = planOutlines(vehicle);
  const windows = sideWindows(vehicle);
  const profile = vehicle.profile;
  const glassRanges: Array<[number, number]> = [];
  if (["sedan", "wagon", "kei-round"].includes(vehicle.kind)) {
    glassRanges.push([Number(profile.hoodEndX) + 0.05, Number(profile.roofFrontX) - 0.03]);
    glassRanges.push([Number(profile.roofRearX) + 0.03, Number(profile.deckStartX) - 0.05]);
  }
  const roofGlassHalf = (z: number) => halfWidthAt(frontWindows(vehicle)[0] ?? [], z, 1);

  // 断面の高さの刻み。窓の上下の縁（帯の線・窓の上端）にちょうど刻みを置く
  // ので、窓の色が隣の段へにじまない。刻みの数はどの車も同じ（輪の点の数を
  // そろえないと断面どうしをつなげない）。
  // 帯の上下の縁は、縁の 4 mm 上と下に刻みを置く。間の 8 mm だけで色が
  // 変わるので、帯の縁がぼけない。
  const bands = livery?.bands ?? [];
  const bandEdges = bands.flatMap((band) => [band.fromM, band.toM]).flatMap((z) => [z - 0.004, z + 0.004]);
  // バスの窓の上下の縁も、帯と同じく縁の 4 mm 上と下に刻みを置く（窓の上の白い腰が
  // 窓の黒へぼけて見えた、2026-12-01）。
  const windowEdges = vehicle.kind === "bus"
    ? [...new Set(windows.flatMap((window) => window.map(([, z]) => Math.round(z * 1000) / 1000)))].flatMap((z) => [z - 0.004, z + 0.004])
    : [];
  const SIDE_LEVELS = DETAIL[detail].spareLevels + bandEdges.length + windowEdges.length;
  const breaks = [...new Set(windows.flatMap((window) => window.map(([, z]) => Math.round(z * 1000) / 1000)))]
    .concat(windowEdges)
    .concat(profile.beltZ !== undefined ? [Number(profile.beltZ)] : [])
    .concat(bandEdges);
  const linear = (hex: string) => new THREE.Color(hex).toArray();
  const bodyColour = bands.length && livery ? linear(livery.body) : PAINT;
  const bandColours = bands.map((band) => ({ ...band, rgb: linear(band.colour) }));
  // 帯は側面に塗る。前後の面へ回すのは wrapsEnds の帯だけ（バスの帯は前面へ
  // 回るが、タクシーの帯はドアの横だけ）。屋根・ボンネット・トランクの上面は地の色。
  const paintAt = (z: number, end = false) => bandColours.find((band) => z > band.fromM && z < band.toM && (!end || band.wrapsEnds))?.rgb ?? bodyColour;
  const levelsBetween = (zLow: number, zHigh: number) => {
    const inner = [...new Set(breaks.filter((z) => z > zLow + 0.02 && z < zHigh - 0.02))].sort((a, b) => a - b).slice(0, SIDE_LEVELS - 1);
    const anchors = [zLow, ...inner, zHigh];
    // 残りの刻みを、区間の長さに比べて割り振る。
    const levels: number[] = [zLow];
    let remaining = SIDE_LEVELS - (anchors.length - 1);
    const lengths = anchors.slice(1).map((z, index) => z - anchors[index]);
    const total = lengths.reduce((sum, length) => sum + length, 0) || 1;
    lengths.forEach((length, index) => {
      const extra = index === lengths.length - 1 ? remaining : Math.min(remaining, Math.floor((length / total) * (SIDE_LEVELS - (anchors.length - 1))));
      remaining -= extra;
      for (let step = 1; step <= extra + 1; step += 1) levels.push(anchors[index] + (length * step) / (extra + 1));
    });
    return levels;
  };
  const ROOF_STEPS = DETAIL[detail].roofSteps;
  const sections: Array<{ x: number; points: Array<{ y: number; z: number; glass: boolean; top?: boolean }> }> = [];
  const step = DETAIL[detail].stepM;
  // 後端の断面を必ず入れる（刻みで割り切れないと最後の 0.1 m が欠けて、
  // 中型セダンが 4.56 m になった）。
  const stations: number[] = [];
  for (let x = 0.002; x < L - 0.002 - step * 0.5; x += step) stations.push(x);
  stations.push(L - 0.002);
  // 粗い形は、輪郭の折れ点とガラスの前後の端に断面を置いて、刻みを減らしても輪郭が崩れないようにする。
  if (detail === "far") {
    for (const x of new Set([...cornersOf(side), ...cornersOf(plan)].map(([px]) => px).concat(glassRanges.flatMap(([from, to]) => [from - 0.04, from + 0.04, to - 0.04, to + 0.04])))) if (x > 0.004 && x < L - 0.004) stations.push(x);
  }
  // 窓の前後の縁にも、縁の 3 mm 前と後ろに断面を置く。バスの窓の間の柱は幅 0.10 m で
  // 刻みの 0.12 m より細く、刻みだけだと柱が消えたり、窓と帯の色が三角形ごとに混ざって
  // 乗降口の脇がトゲのように見えた（2026-12-01、道玄坂の運転席から）。
  for (const x of new Set(windows.flatMap((window) => window.map(([wx]) => wx)))) {
    for (const edge of [x - 0.003, x + 0.003]) if (edge > 0.002 && edge < L - 0.002) stations.push(edge);
  }
  stations.sort((a, b) => a - b);
  // バスは箱形なので、高さの刻みを車全体で1組にし、車輪の切り欠きと屋根の肩では
  // その断面の上下で切り詰める。断面ごとに刻みを割り振り直すと、同じ番の点の高さが
  // 隣の断面とずれ、窓・帯の色が斜めの三角形でにじんでトゲに見えた（2026-12-01）。
  // 乗用車は側面の高さがボンネットと屋根で大きく変わるので、今までどおり断面ごとに刻む。
  const spans = stations.map((x) => verticalSpan(side, Math.min(x, L - 0.002)));
  const sharedLevels = vehicle.kind === "bus"
    ? levelsBetween(Math.min(...spans.flatMap((span) => (span ? [span[0]] : []))), Math.max(...spans.flatMap((span) => (span ? [span[1]] : []))))
    : null;
  for (const [stationIndex, x] of stations.entries()) {
    const span = spans[stationIndex];
    if (!span) continue;
    const [zLow, zHigh] = span;
    const halfPlan = halfWidthAt(plan, x, 0);
    const half = (z: number) => Math.max(0.02, Math.min(halfPlan, halfWidthAt(front, Math.min(z, zHigh - 1e-4), 1)));
    const points: Array<{ y: number; z: number; glass: boolean; top?: boolean }> = [];
    const sideGlass = (z: number) => windows.some((window) => pointInRing(x, z, window));
    const zs = sharedLevels ? sharedLevels.map((z) => Math.min(zHigh, Math.max(zLow, z))) : levelsBetween(zLow, zHigh);
    for (const z of zs) points.push({ y: half(z), z, glass: sideGlass(z) });
    const topHalf = half(zHigh);
    const topGlass = glassRanges.some(([a, b]) => x > a && x < b);
    for (let index = 1; index < ROOF_STEPS; index += 1) {
      const y = topHalf - (2 * topHalf * index) / ROOF_STEPS;
      points.push({ y, z: zHigh, glass: topGlass && Math.abs(y) < Math.max(0, roofGlassHalf(zHigh - 0.08)), top: true });
    }
    for (const z of [...zs].reverse()) points.push({ y: -half(z), z, glass: sideGlass(z) });
    sections.push({ x, points });
  }

  const ring = sections[0].points.length;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const push = (x: number, y: number, z: number, color: readonly number[]) => {
    // 局所系：+X 右（= -y）、+Y 上、+Z 後ろ（前端 -L/2）。
    positions.push(-y, z, x - L / 2);
    colors.push(color[0], color[1], color[2]);
    return positions.length / 3 - 1;
  };
  for (const section of sections) for (const point of section.points) push(section.x, point.y, point.z, point.glass ? GLASS : point.top ? bodyColour : paintAt(point.z));
  for (let s = 0; s < sections.length - 1; s += 1) {
    for (let p = 0; p < ring; p += 1) {
      const a = s * ring + p;
      const b = s * ring + ((p + 1) % ring);
      const c = (s + 1) * ring + p;
      const d = (s + 1) * ring + ((p + 1) % ring);
      indices.push(a, c, b, b, c, d);
    }
  }
  // 前後の端は、左右の同じ高さの点を結ぶ横帯で塞ぐ（中心からの扇だと、帯の
  // 色が中心の色へにじむ）。屋根の点はどれも上端の高さなので、上は塞ぐ面が
  // 要らない。輪は +Z（後ろ）から見て時計回りなので、前端（-Z を向く面）は
  // そのまま、後端は裏返して張る。
  // 端の面は自分の頂点を持つ（側面と別の色で塗れるように）。
  const levelCount = SIDE_LEVELS + 1;
  for (const [sectionIndex, flip] of [[0, false], [sections.length - 1, true]] as const) {
    const section = sections[sectionIndex];
    const base = positions.length / 3;
    for (const point of section.points) push(section.x, point.y, point.z, point.glass ? GLASS : point.top ? bodyColour : paintAt(point.z, true));
    for (let level = 0; level < levelCount - 1; level += 1) {
      const leftLow = base + level;
      const leftHigh = base + level + 1;
      const rightHigh = base + ring - 2 - level;
      const rightLow = base + ring - 1 - level;
      if (flip) indices.push(leftHigh, leftLow, rightHigh, rightHigh, leftLow, rightLow);
      else indices.push(leftLow, leftHigh, rightHigh, leftLow, rightHigh, rightLow);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

const colourGeometry = (geometry: THREE.BufferGeometry, color: readonly number[]) => {
  // 位置と色だけにそろえる（法線はまとめた後で計算し直す）。
  geometry.deleteAttribute("normal");
  geometry.deleteAttribute("uv");
  const count = geometry.getAttribute("position").count;
  const values = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) values.set(color, index * 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(values, 3));
  return geometry.index ? geometry.toNonIndexed() : geometry;
};

/** 箱形の車の前面の窓。前端の面のすぐ前に貼る薄い板。 */
function frontGlassGeometries(vehicle: RoadVehicleArchetype) {
  if (["sedan", "wagon", "kei-round"].includes(vehicle.kind)) return [];
  const L = vehicle.dimensions.lengthM;
  return frontWindows(vehicle).map((window) => {
    const ys = window.map(([y]) => y);
    const zs = window.map(([, z]) => z);
    const width = Math.max(...ys) - Math.min(...ys);
    const height = Math.max(...zs) - Math.min(...zs);
    const plane = new THREE.PlaneGeometry(width, height);
    // 正面は前（-Z）を向く。
    plane.rotateY(Math.PI);
    plane.translate(-(Math.max(...ys) + Math.min(...ys)) / 2, (Math.max(...zs) + Math.min(...zs)) / 2, -L / 2 - 0.012);
    return colourGeometry(plane, GLASS);
  });
}

function wheelGeometries(vehicle: RoadVehicleArchetype, detail: RoadVehicleDetail) {
  const radius = tyreRadiusOf(vehicle);
  const half = vehicle.dimensions.widthM / 2 - 0.12;
  const L = vehicle.dimensions.lengthM;
  const wheels: THREE.BufferGeometry[] = [];
  for (const axle of axlesOf(vehicle)) {
    for (const sideSign of [-1, 1]) {
      const wheel = new THREE.CylinderGeometry(radius, radius, 0.2, DETAIL[detail].wheelSegments);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(sideSign * half, radius, axle - L / 2);
      wheels.push(colourGeometry(wheel, TYRE));
    }
  }
  return wheels;
}

function roofLampGeometry(vehicle: RoadVehicleArchetype) {
  const lamp = vehicle.roofLamp;
  if (!lamp) return [];
  const box = new THREE.BoxGeometry(lamp.widthM, lamp.heightM, lamp.lengthM);
  box.translate(0, vehicle.dimensions.heightM + lamp.heightM / 2, lamp.centerX - vehicle.dimensions.lengthM / 2);
  return [colourGeometry(box, LAMP)];
}

/**
 * 1型ぶんの形（車体・前面の窓・タイヤ・行灯を1つにまとめた、頂点色つき）。
 * 帯のある塗りを渡すと、地の色と帯を頂点色に焼く（instanceColor は白で使う）。
 */
export function buildRoadVehicleGeometry(vehicle: RoadVehicleArchetype, livery?: Livery, detail: RoadVehicleDetail = "near"): THREE.BufferGeometry {
  const body = bodyGeometry(vehicle, livery, detail).toNonIndexed();
  const merged = mergeGeometries([body, ...frontGlassGeometries(vehicle), ...wheelGeometries(vehicle, detail), ...roofLampGeometry(vehicle)], false);
  if (!merged) throw new Error(`could not merge ${vehicle.id}`);
  merged.computeVertexNormals();
  merged.computeBoundingSphere();
  return merged;
}
