// 1969年版の目黒川：玉川通りを斜めに横切る、護岸の立った開いた水路。
//
// 水路の中心線・天端の幅・川底の高さは `uemichi-ohashi-world-rec3.json` の `surfaces.river.centerline`
// （上流から下流へ、局所 ENU）、川底の幅は `surfaces.river.bedWidthM`。断面は、川底から天端へ開く台形。
// 根拠と読んだ値は、同じデータの `confidence` と 作業のノート（公開していない）。
// - 地形の層（corridorFabricLayer）：水路の形で地面を抜き（`meguroRiverChannelQuads`）、水面・川底・
//   護岸を置く（`createMeguroRiverChannel`）。護岸の天端は、その場の地面の高さに合わせる。
// - 沿線の層（assets1969）：玉川通りの橋の欄干と床版（`meguroRiverBridgeSpans` で、歩道の外の縁を
//   水路が横切る範囲を出す）。
import * as THREE from "three";
import uemichiOhashiWorld from "../../data/world/uemichi-ohashi-world-rec3.json" with { type: "json" };
import { routeReferenceFor, type RouteReference } from "../worldPlacement";

const river = uemichiOhashiWorld.surfaces.river;

type Point = readonly [number, number];

/**
 * 中心線の点ごとの、左（下流を向いて左）と右の縁。曲がり角は、幅が変わらないよう留め継ぎにする。
 * `kind` が "top" なら護岸の天端の縁、"bed" なら川底の縁。
 */
function channelEdges(extraHalfWidthM = 0, kind: "top" | "bed" = "top"): { left: Point[]; right: Point[] } {
  const line = river.centerline;
  const left: Point[] = [];
  const right: Point[] = [];
  const unit = (ax: number, az: number, bx: number, bz: number): Point => {
    const length = Math.hypot(bx - ax, bz - az) || 1;
    return [(bx - ax) / length, (bz - az) / length];
  };
  for (let index = 0; index < line.length; index += 1) {
    const here = line[index];
    const before = line[Math.max(0, index - 1)];
    const after = line[Math.min(line.length - 1, index + 1)];
    const incoming = index > 0 ? unit(before.x, before.z, here.x, here.z) : unit(here.x, here.z, after.x, after.z);
    const outgoing = index < line.length - 1 ? unit(here.x, here.z, after.x, after.z) : incoming;
    const tangentLength = Math.hypot(incoming[0] + outgoing[0], incoming[1] + outgoing[1]) || 1;
    const tangent: Point = [(incoming[0] + outgoing[0]) / tangentLength, (incoming[1] + outgoing[1]) / tangentLength];
    // 左の法線。区間の法線との内積で割ると、留め継ぎの長さになる。
    const normal: Point = [tangent[1], -tangent[0]];
    const mitre = Math.max(0.5, normal[0] * incoming[1] - normal[1] * incoming[0]);
    const half = ((kind === "bed" ? river.bedWidthM : here.widthM) / 2 + extraHalfWidthM) / mitre;
    left.push([here.x + normal[0] * half, here.z + normal[1] * half]);
    right.push([here.x - normal[0] * half, here.z - normal[1] * half]);
  }
  return { left, right };
}

/** 水路の形を、中心線の区間ごとの四角形（凸）で返す。地形を抜くのに使う。 */
export function meguroRiverChannelQuads(extraHalfWidthM = 0): Point[][] {
  const { left, right } = channelEdges(extraHalfWidthM);
  const quads: Point[][] = [];
  for (let index = 0; index + 1 < left.length; index += 1) {
    quads.push([left[index], left[index + 1], right[index + 1], right[index]]);
  }
  return quads;
}

/** 折れ線を、およそ stepM ごとの点にする。角の点は必ず残す。 */
function densify(points: readonly Point[], stepM: number): Point[] {
  const out: Point[] = [];
  for (let index = 0; index + 1 < points.length; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / stepM));
    for (let n = 0; n < count; n += 1) out.push([a[0] + ((b[0] - a[0]) * n) / count, a[1] + ((b[1] - a[1]) * n) / count]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * 玉川通りの、横 lateralM の線（歩道の外の縁など）を水路が横切る範囲を、距離程で返す。
 * 水路の両方の縁がその線を横切る所の、小さい方と大きい方。横切らなければ null。
 */
/** 水路の両岸を 0.5 m ごとに軌道へ投影した物。岸の形は変わらないので、一度だけ求める（橋の欄干・床で4回呼ぶ）。 */
let bankReferences: RouteReference[][] | null = null;
const bankRouteReferences = () => {
  if (!bankReferences) {
    const { left, right } = channelEdges();
    bankReferences = [left, right].map((edge) => densify(edge, 0.5).map(([x, z]) => routeReferenceFor(x, z)));
  }
  return bankReferences;
};

export function meguroRiverBridgeSpan(lateralM: number): { fromM: number; toM: number } | null {
  const crossings: number[] = [];
  for (const samples of bankRouteReferences()) {
    for (let index = 0; index + 1 < samples.length; index += 1) {
      const a = samples[index];
      const b = samples[index + 1];
      if ((a.lateralM - lateralM) * (b.lateralM - lateralM) > 0 || a.lateralM === b.lateralM) continue;
      const t = (lateralM - a.lateralM) / (b.lateralM - a.lateralM);
      crossings.push(a.distanceM + (b.distanceM - a.distanceM) * t);
    }
  }
  if (crossings.length < 2) return null;
  return { fromM: Math.min(...crossings), toM: Math.max(...crossings) };
}

/**
 * 水路が、玉川通りの脇の帯（横 innerM〜outerM、side は −1 が北・+1 が南）に掛かる範囲を、距離程で返す。
 * 道路際の敷地の帯（parcel）を、水路の所で切るのに使う。
 */
export function meguroRiverRoadsideSpan(side: -1 | 1, innerM: number, outerM: number): { fromM: number; toM: number } | null {
  const { left, right } = channelEdges();
  let fromM = Infinity;
  let toM = -Infinity;
  for (const edge of [left, right]) {
    for (const [x, z] of densify(edge, 1)) {
      const ref = routeReferenceFor(x, z);
      const lateral = ref.lateralM * side;
      if (lateral < innerM || lateral > outerM) continue;
      fromM = Math.min(fromM, ref.distanceM);
      toM = Math.max(toM, ref.distanceM);
    }
  }
  return Number.isFinite(fromM) ? { fromM, toM } : null;
}

/**
 * 水面・川底・護岸。`groundAt` は地形メッシュと同じ三角形の平面の高さ（makeTerrainPlaneSampler）で、
 * 護岸の天端をその場の地面に合わせる。橋の下では、路面の下まで立ち上がる。
 */
export function createMeguroRiverChannel(
  groundAt: (x: number, z: number) => number | null,
  wallMaterial: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "meguro-river-channel";
  group.userData = {
    partClass: "historical-landmark",
    reconstructionLevel: "REC-2",
    sourceIds: ["GEO-GSI-ORT-02"],
  };
  const top = channelEdges(0, "top");
  const bed = channelEdges(0, "bed");
  const centre = river.centerline;
  const bedYs = centre.map((point) => point.bedLevelM);

  // 水面と川底：川底の左右の縁を結ぶ帯。高さは中心線の点ごと（上流の段で変わる）。
  const strip = (aboveBedM: number) => {
    const positions: number[] = [];
    for (let index = 0; index + 1 < centre.length; index += 1) {
      const a = bed.left[index];
      const b = bed.left[index + 1];
      const c = bed.right[index + 1];
      const d = bed.right[index];
      const y0 = bedYs[index] + aboveBedM;
      const y1 = bedYs[index + 1] + aboveBedM;
      positions.push(a[0], y0, a[1], d[0], y0, d[1], b[0], y1, b[1], b[0], y1, b[1], d[0], y0, d[1], c[0], y1, c[1]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    return geometry;
  };
  const bedMesh = new THREE.Mesh(strip(0), new THREE.MeshStandardMaterial({ color: 0x2f3a36, roughness: 1 }));
  bedMesh.name = "meguro-river-bed";
  bedMesh.receiveShadow = true;
  group.add(bedMesh);
  const water = new THREE.Mesh(
    strip(river.waterDepthM),
    new THREE.MeshPhysicalMaterial({ color: 0x4c7378, roughness: 0.28, metalness: 0.08, transparent: true, opacity: 0.88 }),
  );
  water.name = "meguro-river-water";
  water.receiveShadow = true;
  group.add(water);

  // 護岸：川底の縁から天端の縁へ立ち上がる、傾いた面と、地面の側へ少し掛かる天端。上流と下流の端は、鉛直の面で閉じる。
  const COPING_M = 0.35;
  const LIP_M = 0.1;
  const wallPositions: number[] = [];
  const fallbackTopY = Math.max(...bedYs) + 5;
  const topAt = ([x, z]: Point) => (groundAt(x, z) ?? fallbackTopY) + LIP_M;
  const quad = (p0: Point, y0: number, p1: Point, y1: number, p2: Point, y2: number, p3: Point, y3: number, flip: boolean) => {
    if (flip) wallPositions.push(p0[0], y0, p0[1], p2[0], y2, p2[1], p1[0], y1, p1[1], p0[0], y0, p0[1], p3[0], y3, p3[1], p2[0], y2, p2[1]);
    else wallPositions.push(p0[0], y0, p0[1], p1[0], y1, p1[1], p2[0], y2, p2[1], p0[0], y0, p0[1], p2[0], y2, p2[1], p3[0], y3, p3[1]);
  };
  const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  // 面の表は、水路の中心の側（護岸）か、上（天端）。三角形の向きは、法線と内側への向きの内積で決める。
  const facesTowards = (p0: Point, y0: number, p1: Point, y1: number, p2: Point, y2: number, towards: readonly [number, number, number]) => {
    const ux = p1[0] - p0[0], uy = y1 - y0, uz = p1[1] - p0[1];
    const vx = p2[0] - p0[0], vy = y2 - y0, vz = p2[1] - p0[1];
    return (uy * vz - uz * vy) * towards[0] + (uz * vx - ux * vz) * towards[1] + (ux * vy - uy * vx) * towards[2] > 0;
  };
  for (const side of ["left", "right"] as const) {
    for (let index = 0; index + 1 < centre.length; index += 1) {
      const count = Math.max(1, Math.ceil(Math.hypot(top[side][index + 1][0] - top[side][index][0], top[side][index + 1][1] - top[side][index][1]) / 2.5));
      for (let n = 0; n < count; n += 1) {
        const t0 = n / count;
        const t1 = (n + 1) / count;
        const b0 = lerp(bed[side][index], bed[side][index + 1], t0);
        const b1 = lerp(bed[side][index], bed[side][index + 1], t1);
        const a0 = lerp(top[side][index], top[side][index + 1], t0);
        const a1 = lerp(top[side][index], top[side][index + 1], t1);
        const yb0 = bedYs[index] + (bedYs[index + 1] - bedYs[index]) * t0;
        const yb1 = bedYs[index] + (bedYs[index + 1] - bedYs[index]) * t1;
        const ya0 = topAt(a0);
        const ya1 = topAt(a1);
        const mid = lerp([centre[index].x, centre[index].z], [centre[index + 1].x, centre[index + 1].z], (t0 + t1) / 2);
        const inward: readonly [number, number, number] = [mid[0] - a0[0], 0, mid[1] - a0[1]];
        quad(b0, yb0, b1, yb1, a1, ya1, a0, ya0, !facesTowards(b0, yb0, b1, yb1, a1, ya1, inward));
        // 天端：縁から外へ COPING_M。
        const length = Math.hypot(inward[0], inward[2]) || 1;
        const out: Point = [(-inward[0] / length) * COPING_M, (-inward[2] / length) * COPING_M];
        const o0: Point = [a0[0] + out[0], a0[1] + out[1]];
        const o1: Point = [a1[0] + out[0], a1[1] + out[1]];
        quad(a0, ya0, a1, ya1, o1, ya1, o0, ya0, !facesTowards(a0, ya0, a1, ya1, o1, ya1, [0, 1, 0]));
      }
    }
  }
  // 上流と下流の端：川底から地面までの台形の面。
  for (const index of [0, centre.length - 1]) {
    const next = centre[index === 0 ? 1 : centre.length - 2];
    const bl = bed.left[index], br = bed.right[index], tl = top.left[index], tr = top.right[index];
    const inward: readonly [number, number, number] = [next.x - centre[index].x, 0, next.z - centre[index].z];
    quad(bl, bedYs[index], br, bedYs[index], tr, topAt(tr), tl, topAt(tl), !facesTowards(bl, bedYs[index], br, bedYs[index], tr, topAt(tr), inward));
  }
  const wallGeometry = new THREE.BufferGeometry();
  wallGeometry.setAttribute("position", new THREE.Float32BufferAttribute(wallPositions, 3));
  wallGeometry.computeVertexNormals();
  const walls = new THREE.Mesh(wallGeometry, wallMaterial);
  walls.name = "meguro-river-revetment";
  walls.receiveShadow = true;
  group.add(walls);
  return group;
}
