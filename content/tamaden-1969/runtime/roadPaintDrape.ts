// 路面の塗り（横断歩道・区画線）を、実際に描いている路面へ載せる（2026-10-29）。
//
// 路面は1枚ではない。併用軌道の舗装（レール面の高さ、外へ向かって下がる）、道路の帯
// （線形から−0.18 m）、街路の面（地形の三角形の平面）、街路の帯（道路の折れ点ごとの
// 高さを直線でつないだもの）が場所ごとに入れ替わり、どれも数cmずつ高さが違う。
// 塗りを線形の高さで水平に置いていたころは外側の車線で最大36 cm浮き、推定の高さで
// 置き直すと今度は街路の面の下へ数cm潜った。そこで、描いている路面の三角形そのものから、
// その点でいちばん高い上向きの面の高さを引く。
//
// 索引は塗りの頂点がある格子だけに作るので、街路全体（約13万三角形）を舐めても軽い。
// 街路のタイルが入れ替わるたびに作り直して載せ直す。
import * as THREE from "three";
import { flatBottomRailParts, roadGrooveGeometry, type SweepFrame } from "./trackGeometry.ts";

/** 塗り・ガードレール・電柱が高さを引く路面の名前。 */
export const ROAD_SURFACE_NAME = /^(corridor-streets-|corridor-junction-faces$|route-carriageway-span-|route-carriageway-ribbon$|embedded-track-paving$|embedded-track-setts-|ohashi-depot-lead-paving$|shimotakaido-strip-ballast$)/;
/** 歩道の面の名前。ガードレールと電柱の場所を決める。 */
export const FOOTWAY_NAME = /^(corridor-footways|dogenzaka-exit-footway|.*-sidewalk-)/;
/** 2025年版の実測の路面のうち、坂の入口の高さを引く面の名前。 */
export const LOD3_SURFACE_NAME = /^modern-road-lod3-(carriageway|junction)-/;
/** 1969年の層の、載せ直す塗りの名前。 */
export const HISTORICAL_PAINT_NAME = /^(stop|dogenzaka)-crosswalk-paint$/;

/** 街の形のうち、描いたあとにここの索引が読む物の、残す配列（gpuOnlyGeometry.ts の releasesArrays）。 */
export function arraysReadByDrape(name: string): readonly string[] {
  const read = name === "route-lane-markings" || [ROAD_SURFACE_NAME, FOOTWAY_NAME, LOD3_SURFACE_NAME, HISTORICAL_PAINT_NAME].some((names) => names.test(name));
  return read ? ["position", "index"] : [];
}

const IDENTITY = new THREE.Matrix4();

/** 塗りの厚み（路面からの持ち上げ）。 */
export const ROAD_PAINT_LIFT_M = 0.012;
const CELL_M = 2;
/** これより寝た面だけを路面とみなす（縁石や裾の立ち上がりを拾わない）。 */
const MIN_UP = 0.5;

// 格子の番号を1つの数にする（文字列の鍵は約13万三角形を舐めると重い）。
const CELL_BIAS = 2 ** 20;
const cellOf = (v: number) => Math.floor(v / CELL_M);
const cellKey = (cx: number, cz: number) => (cx + CELL_BIAS) * 2 ** 21 + (cz + CELL_BIAS);

/** 世界座標の三角形を、必要な格子だけに入れる高さの索引。 */
export class RoadSurfaceIndex {
  private readonly cells = new Map<number, number[]>();
  private readonly tris: number[] = [];
  /** 欲しい格子の範囲。外の三角形は格子を引かずに捨てる。 */
  private minCx = Infinity;
  private maxCx = -Infinity;
  private minCz = Infinity;
  private maxCz = -Infinity;

  constructor(wanted: Iterable<readonly [number, number]>) {
    for (const [cx, cz] of wanted) {
      this.cells.set(cellKey(cx, cz), []);
      if (cx < this.minCx) this.minCx = cx;
      if (cx > this.maxCx) this.maxCx = cx;
      if (cz < this.minCz) this.minCz = cz;
      if (cz > this.maxCz) this.maxCz = cz;
    }
  }

  /** 塗りの頂点（世界座標）の格子を集める。 */
  static wantedCells(meshes: readonly THREE.Object3D[]) {
    const wanted = new Map<number, readonly [number, number]>();
    const p = new THREE.Vector3();
    for (const mesh of meshes) {
      mesh.updateWorldMatrix(true, false);
      const position = (mesh as THREE.Mesh).geometry?.getAttribute("position");
      if (!position) continue;
      for (let i = 0; i < position.count; i += 1) {
        p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
        const cx = cellOf(p.x);
        const cz = cellOf(p.z);
        wanted.set(cellKey(cx, cz), [cx, cz]);
      }
    }
    return wanted.values();
  }

  add(mesh: THREE.Mesh) {
    if (!mesh.visible || !this.cells.size) return;
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry;
    const position = geometry.getAttribute("position");
    if (!position) return;
    if (position.count && !position.array.length) throw new Error(`${mesh.name}: 頂点の配列をもう捨てている（arraysReadByDrape に名前を足す）`);
    const identity = mesh.matrixWorld.equals(IDENTITY);
    const raw = identity && !(position as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? position.array as ArrayLike<number> : null;
    const index = geometry.getIndex();
    const count = index ? index.count : position.count;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const read = (v: THREE.Vector3, i: number) => {
      if (raw) v.set(raw[i * 3], raw[i * 3 + 1], raw[i * 3 + 2]);
      else {
        v.fromBufferAttribute(position, i);
        if (!identity) v.applyMatrix4(mesh.matrixWorld);
      }
    };
    for (let t = 0; t + 2 < count; t += 3) {
      read(a, index ? index.getX(t) : t);
      read(b, index ? index.getX(t + 1) : t + 1);
      read(c, index ? index.getX(t + 2) : t + 2);
      const x0 = cellOf(Math.min(a.x, b.x, c.x));
      const x1 = cellOf(Math.max(a.x, b.x, c.x));
      const z0 = cellOf(Math.min(a.z, b.z, c.z));
      const z1 = cellOf(Math.max(a.z, b.z, c.z));
      if (x1 < this.minCx || x0 > this.maxCx || z1 < this.minCz || z0 > this.maxCz) continue;
      const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
      const acx = c.x - a.x, acy = c.y - a.y, acz = c.z - a.z;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (length < 1e-9 || Math.abs(ny) / length < MIN_UP) continue;
      let slot = -1;
      for (let cx = Math.max(x0, this.minCx); cx <= Math.min(x1, this.maxCx); cx += 1) {
        for (let cz = Math.max(z0, this.minCz); cz <= Math.min(z1, this.maxCz); cz += 1) {
          const bucket = this.cells.get(cellKey(cx, cz));
          if (!bucket) continue;
          if (slot < 0) {
            slot = this.tris.length;
            this.tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
          }
          bucket.push(slot);
        }
      }
    }
  }

  /** (x, z) の上でいちばん高い路面の高さ。無ければ null。 */
  heightAt(x: number, z: number): number | null {
    const bucket = this.cells.get(cellKey(cellOf(x), cellOf(z)));
    if (!bucket) return null;
    const t = this.tris;
    let best: number | null = null;
    for (const s of bucket) {
      const ax = t[s], ay = t[s + 1], az = t[s + 2];
      const bx = t[s + 3], by = t[s + 4], bz = t[s + 5];
      const cx = t[s + 6], cy = t[s + 7], cz = t[s + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const w = 1 - u - v;
      if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
      const y = u * ay + v * by + w * cy;
      if (best === null || y > best) best = y;
    }
    return best;
  }
}

/**
 * 塗りの頂点を路面の高さ + ROAD_PAINT_LIFT_M へ置く。路面が見つからない点は今の高さの
 * まま（まだ街路のタイルが来ていない所）。メッシュは原点に置いてある前提（頂点が世界座標）。
 */
export function drapePaintMesh(mesh: THREE.Mesh, surfaces: RoadSurfaceIndex) {
  const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const p = new THREE.Vector3();
  const inverse = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
  let moved = false;
  for (let i = 0; i < position.count; i += 1) {
    p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    const surface = surfaces.heightAt(p.x, p.z);
    if (surface === null) continue;
    p.y = surface + ROAD_PAINT_LIFT_M;
    p.applyMatrix4(inverse);
    position.setY(i, p.y);
    moved = true;
  }
  if (!moved) return;
  position.needsUpdate = true;
  mesh.geometry.computeBoundingSphere();
  mesh.geometry.computeBoundingBox();
}

/**
 * 路面に埋めたレール1本。`frames` の origin はレール面の高さ。`riseM` は、載せる面からさらに
 * 上げる高さ（枠ごと）。線路敷の砂利の上では、レールの頭が砂利より上に出る。`groove` は、車道の中の
 * 溝の帯（はじめの `frameCount` 枠）。
 */
export interface StreetRail { frames: SweepFrame[]; side: THREE.Mesh; tread: THREE.Mesh; riseM?: readonly number[]; groove?: { mesh: THREE.Mesh; gaugeSide: number; frameCount: number } }

/** 溝の帯を、レール面からこれだけ下げる（路面からは少し浮く）。 */
export const STREET_GROOVE_DROP_M = ROAD_PAINT_LIFT_M / 2;

/** 路面の折れをならす幅（前後それぞれ）。レールは路面のすり付けの角では折れない。 */
const RAIL_SMOOTH_M = 6;

/**
 * 路面の高さの列（`stepM` おき）から、レール面の高さを決める。前後をならした高さと、その点の
 * 路面の高い方に、塗りと同じ厚みを足す。だから路面の下へは潜らない。
 */
export function streetRailHeights(surface: readonly number[], stepM: number): number[] {
  const reach = Math.round(RAIL_SMOOTH_M / stepM);
  return surface.map((y, i) => {
    // 端では前後の幅を同じだけ縮める（片側だけの平均は、坂で高さがずれる）。
    const n = Math.min(reach, i, surface.length - 1 - i);
    let sum = 0;
    for (let k = i - n; k <= i + n; k += 1) sum += surface[k];
    return Math.max(y, sum / (2 * n + 1)) + ROAD_PAINT_LIFT_M;
  });
}

/** 路面に埋めたレールを、描いている路面の高さへ置き直す。路面の無い点が残るうちは今のまま。 */
export function drapeStreetRail(rail: StreetRail, surfaces: RoadSurfaceIndex) {
  const { frames } = rail;
  const surface: number[] = [];
  for (const { origin } of frames) {
    const y = surfaces.heightAt(origin.x, origin.z);
    if (y === null) return;
    surface.push(y);
  }
  const stepM = frames.at(-1)!.distanceM / (frames.length - 1);
  streetRailHeights(surface, stepM).forEach((y, i) => { frames[i].origin.y = y + (rail.riseM?.[i] ?? 0); });
  const parts = flatBottomRailParts(frames);
  const pairs: [THREE.Mesh, THREE.BufferGeometry][] = [[rail.side, parts.side], [rail.tread, parts.tread]];
  if (rail.groove) pairs.push([rail.groove.mesh, roadGrooveGeometry(frames.slice(0, rail.groove.frameCount), rail.groove.gaugeSide, STREET_GROOVE_DROP_M)]);
  for (const [mesh, next] of pairs) {
    for (const name of ["position", "normal"]) {
      const target = mesh.geometry.getAttribute(name) as THREE.BufferAttribute;
      target.copyArray(next.getAttribute(name).array);
      target.needsUpdate = true;
    }
    mesh.geometry.computeBoundingSphere();
    mesh.geometry.computeBoundingBox();
    next.dispose();
  }
}
