import * as THREE from "three";
import { routeReferenceFor } from "./worldPlacement";
import { worldPoint } from "./routeFrame";

/**
 * 銀座線の車庫の掘割の、西の続き（検車庫の西の口から道玄坂上の交差点の手前まで）。
 *
 * 根拠：『よみがえる玉電』26頁下（荻原二郎、1968年10月）と 8 mm（o227aCP1UUk 0:18〜0:30）で、玉電の南の線の
 * すぐ脇から地面が落ち込み、その奥に検車庫の西の妻が見える。2つの撮影位置を一緒に解くと、縁は線路の中心から
 * 南 2.4〜3.1 m、1968年1月の空撮では 3.0〜3.7 m、西の端は route 410〜412 m。縁に立つ架線柱（中心から 3.4 m）を
 * 載せるため、縁は 3.6 m に置く。
 *
 * 底は写真に写らない。車庫のレール面の 0.45 m 下（車庫の床の続き）とした（inferred、空撮では標高 27.4〜28.8 m）。
 * 南は、写真 品番02088001900 と 8 mm で、傾いた暗い面が標高 35.5 m まで立ち上がる（地面より上は
 * dogenzakaCornerShop.ts の southBank）。その面を下へ延ばした線を、掘割の南の端にした（下は写らないので inferred）。
 */
export const DEPOT_CUTTING_WEST = {
  /** 玉電の台の南の縁が、車庫の脇の幅から掘割の幅へ狭まる区間の始まりと終わり（route m）。 */
  taperFromM: 330,
  fromM: 346,
  toM: 411.2,
  lipLatM: 3.6,
  /** 南の法面の上の端と下の端（線路の中心から、m）。 */
  southTopLatM: 14.8,
  southFootLatM: 13.4,
  /** 西の端：洋菓子店の擁壁の線（作品の座標 x, z、縁の側から）。 */
  westEdge: [[-332.7, 129.5], [-332.6, 137.3]],
} as const;

/**
 * 併用軌道の舗装のすり付けを、掘割の西の端の壁の中（端の線から0.15 m 西）で止める。すり付けは線路に直角に広がり、
 * 壁は斜めなので、そのままだと南の角が壁を抜けて掘割の上に出る。
 */
export function stopPavingAtCuttingWest(geometry: THREE.BufferGeometry) {
  const [[edgeX, z0], [, z1]] = DEPOT_CUTTING_WEST.westEdge;
  const stopX = edgeX - 0.15;
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i), z = position.getZ(i);
    if (z > z0 && z < z1 && x > stopX && x < edgeX + 4) position.setX(i, stopX);
  }
  position.needsUpdate = true;
  return geometry;
}

const smooth = (from: number, to: number, d: number) => THREE.MathUtils.clamp((d - from) / (to - from), 0, 1);

/** 狭まる区間での、幅の割合（1＝車庫の脇の幅 `wideM`、最後は掘割の縁）。 */
export function depotLipScale(d: number, wideM: number) {
  return THREE.MathUtils.lerp(1, DEPOT_CUTTING_WEST.lipLatM / wideM, smooth(DEPOT_CUTTING_WEST.taperFromM, DEPOT_CUTTING_WEST.fromM, d));
}

type Point = readonly [number, number];

function stations() {
  const { fromM, toM } = DEPOT_CUTTING_WEST;
  const n = Math.ceil((toM - fromM) / 3);
  return Array.from({ length: n + 1 }, (_, i) => fromM + ((toM - fromM) * i) / n);
}

const at = (d: number, lateralM: number): Point => {
  const p = worldPoint(d, lateralM);
  return [p.x, p.z];
};

/** 掘割の形（凸な多角形の並び、作品の座標）。1969年版の地面をこの形で抜く。 */
export function depotCuttingWestHoles(): Point[][] {
  const { lipLatM, southTopLatM, toM, westEdge } = DEPOT_CUTTING_WEST;
  const ds = stations();
  const quads: Point[][] = ds.slice(1).map((d, i) => [at(ds[i], lipLatM), at(d, lipLatM), at(d, southTopLatM), at(ds[i], southTopLatM)]);
  quads.push([at(toM, lipLatM), westEdge[0], westEdge[1], at(toM, southTopLatM)]);
  return quads;
}

/** 掘割の上か。路面・歩道の三角形を外すのに使う。 */
export function inDepotCuttingWest(x: number, z: number) {
  if (x < -334 || x > -262 || z < 98 || z > 142) return false;
  const ref = routeReferenceFor(x, z);
  const { fromM, toM, lipLatM, southTopLatM, westEdge } = DEPOT_CUTTING_WEST;
  if (ref.lateralM < lipLatM || ref.distanceM < fromM) return false;
  if (ref.distanceM <= toM) return ref.lateralM < southTopLatM;
  const [[ax, az], [bx, bz]] = westEdge;
  return ref.lateralM < southTopLatM && x > ax + ((bx - ax) * (z - az)) / (bz - az);
}

/**
 * 掘割の底・北と西の壁・南の法面。`heightAt` はまわりの地面の高さ、`floorY` は底の高さ。
 * 壁は線路の側（玉電の道床の台）と、交差点の側（洋菓子店の擁壁の下）に立つ。
 */
export function depotCuttingWestGeometries(heightAt: (x: number, z: number) => number, floorY: number) {
  const { lipLatM, southTopLatM, southFootLatM, toM, westEdge } = DEPOT_CUTTING_WEST;
  const build = (positions: number[]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const uv: number[] = [];
    for (let i = 0; i < positions.length; i += 3) uv.push(positions[i], positions[i + 2]);
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geometry.computeVertexNormals();
    return geometry;
  };
  const quad = (out: number[], a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const y = ([x, z]: Point, h: number) => [x, h, z];
  const ds = stations();
  const floor: number[] = [];
  const walls: number[] = [];
  const bank: number[] = [];
  const bankTop = (p: Point) => Math.max(floorY, heightAt(p[0], p[1]) + 0.02);
  for (let i = 0; i + 1 < ds.length; i += 1) {
    const [d0, d1] = [ds[i], ds[i + 1]];
    const lip0 = at(d0, lipLatM), lip1 = at(d1, lipLatM);
    const foot0 = at(d0, southFootLatM), foot1 = at(d1, southFootLatM);
    const top0 = at(d0, southTopLatM), top1 = at(d1, southTopLatM);
    quad(floor, y(lip0, floorY), y(foot0, floorY), y(foot1, floorY), y(lip1, floorY));
    quad(walls, y(lip0, worldPoint(d0).y - 0.43), y(lip0, floorY), y(lip1, floorY), y(lip1, worldPoint(d1).y - 0.43));
    quad(bank, y(foot0, floorY), y(top0, bankTop(top0)), y(top1, bankTop(top1)), y(foot1, floorY));
  }
  // 西の端：斜めの壁の線まで底を延ばし、壁と、南の隅の法面で閉じる。
  const lip = at(toM, lipLatM), foot = at(toM, southFootLatM), top = at(toM, southTopLatM);
  const [w0, w1] = westEdge as readonly [Point, Point];
  const wf: Point = [THREE.MathUtils.lerp(w0[0], w1[0], 0.74), THREE.MathUtils.lerp(w0[1], w1[1], 0.74)];
  quad(floor, y(lip, floorY), y(foot, floorY), y(wf, floorY), y(w0, floorY));
  quad(bank, y(foot, floorY), y(top, bankTop(top)), y(w1, bankTop(w1)), y(wf, floorY));
  quad(walls, y(w0, bankTop(w0)), y(w0, floorY), y(w1, floorY), y(w1, bankTop(w1)));
  return { floor: build(floor), walls: build(walls), bank: build(bank) };
}
