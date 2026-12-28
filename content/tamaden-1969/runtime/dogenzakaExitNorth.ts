import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { detailNoise } from "./proceduralTextures.ts";
import type EXIT_NORTH from "../data/world/dogenzaka-exit-north-1968.json";

/**
 * 道玄坂上の出口の北に建つ、白い切妻の家・隣の店・立て看板の形。寸法と根拠は data/world/dogenzaka-exit-north-1968.json。
 *
 * 家と店は、どちらも平面が長方形でない（線路と道玄坂が斜めに交わるので、線路の側の壁が斜めに切れる）ため、
 * 建物の型（timber-2f など）では作れない。返す geometry は作品の座標で、同じ色の物を1つにまとめる。
 */
export type ExitNorthData = typeof EXIT_NORTH;
export interface ExitNorthPart { name: string; geometry: THREE.BufferGeometry; colorHex: number }
type Plan = readonly number[];

const at = ([x, z]: Plan, y: number) => new THREE.Vector3(x, y, z);

/** 面（凸な多角形）を、向きを `outward` にそろえて三角形にする。 */
function facet(points: THREE.Vector3[], outward: THREE.Vector3) {
  const normal = points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0]));
  const ring = normal.dot(outward) < 0 ? [...points].reverse() : points;
  const position: number[] = [];
  for (let i = 1; i + 1 < ring.length; i += 1) for (const p of [ring[0], ring[i], ring[i + 1]]) position.push(p.x, p.y, p.z);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** 平面の折れ線（凸な輪）の各辺に、上端の高さが両端で違う壁を立てる。`peak` は辺の途中の頂（切妻）。 */
function walls(ring: Plan[], tops: number[], baseM: number, peaks: Record<number, { at: Plan; topM: number }> = {}) {
  const centre = ring.reduce((sum, [x, z]) => sum.add(new THREE.Vector3(x / ring.length, 0, z / ring.length)), new THREE.Vector3());
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const outward = new THREE.Vector3((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2).sub(centre);
    const top = [at(b, tops[(i + 1) % ring.length]), ...(peaks[i] ? [at(peaks[i].at, peaks[i].topM)] : []), at(a, tops[i])];
    return facet([at(a, baseM), at(b, baseM), ...top], outward);
  });
}

/** a→b の線の上に、外（`outward` の側）へ出る箱。s は a からの距離、out は線からの出。 */
function lineBox(a: Plan, b: Plan, s: readonly number[], y: readonly number[], out: readonly number[], awayFrom: Plan) {
  const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const t = [(b[0] - a[0]) / run, (b[1] - a[1]) / run];
  let n = [-t[1], t[0]];
  if (n[0] * (a[0] - awayFrom[0]) + n[1] * (a[1] - awayFrom[1]) < 0) n = [-n[0], -n[1]];
  const point = (u: number, o: number): Plan => [a[0] + t[0] * u + n[0] * o, a[1] + t[1] * u + n[1] * o];
  return prism([point(s[0], out[0]), point(s[1], out[0]), point(s[1], out[1]), point(s[0], out[1])], y[0], y[1]);
}

/** 平面 `ring`（凸な輪）を、標高 from から to まで立てた塊。 */
export function prism(ring: Plan[], from: number, to: number) {
  return [
    ...walls(ring, ring.map(() => to), from),
    facet(ring.map((p) => at(p, to)), new THREE.Vector3(0, 1, 0)),
    facet(ring.map((p) => at(p, from)), new THREE.Vector3(0, -1, 0)),
  ];
}

/** 上の面 `points` を下へ `thickness` だけ厚くした、傾いた板。 */
function slab(points: THREE.Vector3[], thickness: number) {
  const low = points.map((p) => p.clone().setY(p.y - thickness));
  const centre = points.reduce((sum, p) => sum.add(p), new THREE.Vector3()).multiplyScalar(1 / points.length);
  return [
    facet(points, new THREE.Vector3(0, 1, 0)),
    facet(low, new THREE.Vector3(0, -1, 0)),
    ...points.map((p, i) => {
      const j = (i + 1) % points.length;
      return facet([p, points[j], low[j], low[i]], p.clone().add(points[j]).multiplyScalar(0.5).sub(centre).setY(0));
    }),
  ];
}

export function exitNorthParts(data: ExitNorthData): ExitNorthPart[] {
  const byColour = new Map<number, THREE.BufferGeometry[]>();
  const add = (colorHex: number, geometries: THREE.BufferGeometry[]) => byColour.set(colorHex, [...(byColour.get(colorHex) ?? []), ...geometries]);
  const { baseM } = data;

  // 白い切妻の家：線路の側の壁が妻（棟の端が見える面）。
  {
    const h = data.gableHouse;
    const ring = [h.trackEast, h.trackWest, h.roadWest, h.roadEast];
    const eave = h.eaveM - h.wallDropM;
    const ridge = h.ridgeM - h.wallDropM;
    add(h.wallHex, walls(ring, ring.map(() => eave), baseM, { 0: { at: h.ridgeTrack, topM: ridge }, 2: { at: h.ridgeRoad, topM: ridge } }));
    // 屋根は、線路の側の妻だけ、棟と軒の向きへ少し出す（写真では、斜めの縁が暗い細い線で見える）。
    const out = (from: Plan, to: Plan): Plan => {
      const run = Math.hypot(from[0] - to[0], from[1] - to[1]);
      return [from[0] + ((from[0] - to[0]) * h.overhangM) / run, from[1] + ((from[1] - to[1]) * h.overhangM) / run];
    };
    const ridgeEnd = at(out(h.ridgeTrack, h.ridgeRoad), h.ridgeM);
    const east = at(out(h.trackEast, h.roadEast), h.eaveM);
    const west = at(out(h.trackWest, h.roadWest), h.eaveM);
    const ridgeBack = at(h.ridgeRoad, h.ridgeM);
    add(h.roofHex, slab([ridgeEnd, east, at(h.roadEast, h.eaveM), ridgeBack], h.roofThicknessM));
    add(h.roofHex, slab([ridgeEnd, ridgeBack, at(h.roadWest, h.eaveM), west], h.roofThicknessM));
    // 妻の縁の板（破風）。
    const face = new THREE.Vector3(0, 0, 1);
    for (const end of [east, west]) {
      const low = (p: THREE.Vector3) => p.clone().setY(p.y - h.roofThicknessM - 0.02);
      add(h.bargeHex, [facet([ridgeEnd, end, low(end), low(ridgeEnd)].map((p) => p.clone().add(new THREE.Vector3(0.006, 0.004, 0.02))), face)]);
    }
    for (const o of h.openings) add(o.colorHex, lineBox(h.trackEast, h.trackWest, o.s, o.y, [-0.05, 0.03], h.roadEast));
  }

  for (const b of data.besideTrack) {
    const run = Math.hypot(b.to[0] - b.from[0], b.to[1] - b.from[1]);
    add(b.colorHex, lineBox(b.from, b.to, [0, run], b.y, [-b.depthM, 0], data.gableHouse.roadEast));
  }

  // 隣の店：低い切妻の屋根の前に、道玄坂の側だけ暗い看板の壁を立てる。
  {
    const s = data.shop;
    const ring = [s.roadWest, s.roadEast, s.trackEast, s.trackWest];
    const mid = (a: Plan, b: Plan): Plan => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const front = mid(s.roadWest, s.roadEast);
    const back = mid(s.trackEast, s.trackWest);
    add(s.wallHex, walls(ring, ring.map(() => s.eaveM), baseM, { 0: { at: front, topM: s.ridgeM }, 2: { at: back, topM: s.ridgeM } }));
    add(s.roofHex, [
      ...slab([at(front, s.ridgeM + 0.1), at(back, s.ridgeM + 0.1), at(s.trackEast, s.eaveM + 0.1), at(s.roadEast, s.eaveM + 0.1)], 0.1),
      ...slab([at(front, s.ridgeM + 0.1), at(s.roadWest, s.eaveM + 0.1), at(s.trackWest, s.eaveM + 0.1), at(back, s.ridgeM + 0.1)], 0.1),
    ]);
    const run = Math.hypot(s.roadEast[0] - s.roadWest[0], s.roadEast[1] - s.roadWest[1]);
    add(s.parapetHex, lineBox(s.roadWest, s.roadEast, [0, run], [s.awning.y[1], s.parapetM], [-0.05, 0.12], s.trackEast));
    add(s.awningHex, lineBox(s.roadWest, s.roadEast, [0, run], s.awning.y, [0, s.awning.outM], s.trackEast));
    add(s.shopfrontHex, lineBox(s.roadWest, s.roadEast, [0.15, run - 0.15], [baseM, s.shopfrontTopM], [-0.02, 0.04], s.trackEast));
  }

  // 立て看板：白い枠と無地の面。その下に、縦の板を1枚ずつわずかに前後させた塀。
  {
    const b = data.billboard;
    const box = (colorHex: number, along: readonly number[], y: readonly number[], out: readonly number[]) =>
      add(colorHex, lineBox(b.trackEnd, b.roadEnd, along, y, out, data.gableHouse.roadEast));
    const [y0, y1] = b.y;
    const t = b.thicknessM;
    box(b.faceHex, [b.stileM / 2, b.widthM - 0.05], [y0 + 0.02, y1 - 0.02], [-t, -0.02]);
    for (const y of [[y0, y0 + b.railM], [y1 - 0.1, y1]]) box(b.frameHex, [0, b.widthM], y, [-t - 0.01, 0.02]);
    for (const at of [[0, b.stileM], [b.innerStileAtM - 0.09, b.innerStileAtM + 0.09], [b.widthM - 0.08, b.widthM]]) box(b.frameHex, at, [y0 + b.railM, y1 - 0.1], [-t - 0.01, 0.02]);
    const f = b.fence;
    const count = Math.round((f.s[1] - f.s[0]) / f.plankM);
    for (let i = 0; i < count; i += 1) {
      const along = [f.s[0] + ((f.s[1] - f.s[0]) * i) / count, f.s[0] + ((f.s[1] - f.s[0]) * (i + 1)) / count];
      const out = [-0.05, i % 2 ? -0.012 : 0];
      box(f.lowerHex, along, [baseM, f.toneChangeM], out);
      box(f.upperHex, along, [f.toneChangeM, y0], out);
    }
  }

  return [...byColour].map(([colorHex, parts]) => ({ name: colorHex.toString(16), geometry: mergeGeometries(parts)!, colorHex }));
}

/** 歩道を広げた面（街路の歩道の縁から、写真と空撮で読んだ縁石まで）と、縁石の線。 */
export function exitNorthPavement(data: ExitNorthData) {
  const { stations } = data.pavement;
  const position: number[] = [];
  const uv: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  // 敷石に接する所は、線路の側を敷石の高さにそろえる（縁石の側は y）。
  const innerY = (s: { y: number; innerY?: number }) => s.innerY ?? s.y;
  for (let i = 1; i < stations.length; i += 1) {
    const [a, b] = [stations[i - 1], stations[i]];
    const face = facet([at(a.inner, innerY(a)), at(b.inner, innerY(b)), at(b.kerb, b.y), at(a.kerb, a.y)], up).getAttribute("position");
    for (let k = 0; k < face.count; k += 1) {
      position.push(face.getX(k), face.getY(k), face.getZ(k));
      uv.push(face.getX(k), face.getZ(k));
    }
  }
  const surface = new THREE.BufferGeometry();
  surface.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  surface.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  surface.computeVertexNormals();
  return { surface, kerbLine: stations.map((s) => at(s.kerb, s.y)) };
}

/**
 * 砂利と北の歩道のあいだの地面（切妻の家の西の端から、砂利の終わりまで）。砂利の材質で描く（頂点色つき）。
 * 歩道との境は写真で隠れていて分からないので、まっすぐな縁にせず、砂利が歩道の側へ不ぞろいにこぼれた形にする。
 */
export function exitNorthYard(data: ExitNorthData) {
  const { stations } = data.yard;
  const STEP_M = 0.1;
  const ACROSS = 14;
  const position: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  let rows = 0;
  for (let i = 1; i < stations.length; i += 1) {
    const [a, b] = [stations[i - 1], stations[i]];
    const steps = Math.max(1, Math.round(Math.hypot(b.track[0] - a.track[0], b.track[1] - a.track[1]) / STEP_M));
    for (let k = i === 1 ? 0 : 1; k <= steps; k += 1) {
      const t = k / steps;
      const track = [mix(a.track[0], b.track[0], t), mix(a.track[1], b.track[1], t)];
      const road = [mix(a.road[0], b.road[0], t), mix(a.road[1], b.road[1], t)];
      const wide = Math.hypot(road[0] - track[0], road[1] - track[1]);
      const spill = (detailNoise(track[0] / 1.8, track[1] / 1.8, 1e6, 97) - 0.5) * 0.5 + (detailNoise(track[0] / 0.5, track[1] / 0.5, 1e6, 101) - 0.5) * 0.1;
      for (let c = 0; c <= ACROSS; c += 1) {
        const s = (c / ACROSS) * (1 + (spill * (c / ACROSS)) / wide);
        const [x, z] = [mix(track[0], road[0], s), mix(track[1], road[1], s)];
        position.push(x, mix(mix(a.trackY, b.trackY, t), mix(a.y, b.y, t), s), z);
        uv.push(x, z);
        // 砂利の肩の明るさ（routeBed.ts の toneAt、約0.75）から、古く汚れた所のまだらへ。
        const tone = mix(0.76, 0.66, s) * (0.85 + 0.3 * detailNoise(x / 1.6, z / 1.6, 1e6, 103));
        color.push(tone, tone * 0.985, tone * 0.95);
      }
      rows += 1;
    }
  }
  const width = ACROSS + 1;
  for (let r = 0; r + 1 < rows; r += 1) {
    for (let c = 0; c < ACROSS; c += 1) {
      const p = r * width + c;
      index.push(p, p + 1, p + width, p + 1, p + width + 1, p + width);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  if (geometry.getAttribute("normal").getY(0) < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    geometry.setIndex(index);
    geometry.computeVertexNormals();
  }
  return geometry;
}
