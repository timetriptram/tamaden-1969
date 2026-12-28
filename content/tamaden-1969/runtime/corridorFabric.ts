// Corridor fabric: the terrain and street network that the town sits on.
//
// Source is public/tamaden-1969/corridor-runtime-v1.json, produced by
// scripts/build-runtime-corridor.mjs. It is fetched at runtime rather than
// imported, so that the client chunk stays small. The file lives under
// public/ because the app runs on Cloudflare Workers, whose runtime has no
// filesystem — only the ASSETS binding can serve it (areas/
// rendering-performance.md「配るデータの置き場所」).
//
// Nothing here is a 1969 measurement on its own. The terrain is PLATEAU's 2025
// survey, and most streets are assumed to have been there in 1969 rather than
// seen on a 1969 source; each street carries its `level`. Callers must keep
// that distinction retrievable rather than presenting everything as though it
// were observed (principles.md「時代考証」, the four certainty words).
import * as THREE from "three";
import { AWNING_STRIPED_SHARE, AWNING_STRIPE_PAIRS, awningBandCount, MORTAR_SIDE_COLOURS, RC_BLANK_VARIANT, RC_FRONT_COLOURS, RC_LAYOUTS, RC_PILOTIS, RC_SMALL_WINDOW_VARIANT, TIMBER_FRONTS, TIMBER_WALL_COLOURS, roofFinish } from "./houseFronts1969.ts";
import { TIMBER_FRONT_BELOW_FLOOR_M, TIMBER_FRONT_TILE_M, TIMBER_FRONT_WIDE_FROM_M } from "./timberFronts1969.ts";
import { arrangeShopViews, SHOP_FRONT_TILE_M, type ShopView } from "./shopFronts1969.ts";
import { pointInRing } from "./pointInRing.ts";
import { dataUrl } from "./dataUrl.ts";
import { keepArrays } from "./gpuOnlyGeometry.ts";
import { fetchIndexJson, fetchTileJson, memoizeUnlessNull } from "./tileFetch.ts";

// 現代版の面の色は実測である（`REF-WRD-MODERN-SURFACE-TONE`）。PLATEAUの
// LOD1にも brid にも色は入っていないので、同じ回廊のLOD2の実写テクスチャを
// 測って代表色にした。ここで色を発明しない。
import modernSurfaceTone from "../reference/annotations/REF-WRD-MODERN-SURFACE-TONE.json" with { type: "json" };
// LOD3路面の色と縁石。測れたもの（車道）と宣言したもの（歩道・島・縁石）を
// 注記の側で分けてある。
import roadLod3Surface from "../reference/annotations/REF-WRD-MODERN-ROAD-LOD3-SURFACE.json" with { type: "json" };

export interface CorridorHeightGrid {
  originX: number;
  originZ: number;
  stepM: number;
  cols: number;
  rows: number;
  /** Row-major, `null` outside the extracted corridor. */
  heightsM: Array<number | null>;
}

export interface CorridorRoad {
  id: string;
  polyline: Array<[number, number]>;
  widthM: number;
  level: string;
  /** Graph endpoints. Present since B13; a junction face is keyed by them. */
  startNode?: string;
  endNode?: string;
  /** OSM's. Only in the ODbL layer. */
  name?: string | null;
  ref?: string | null;
  /** `plateau-surface-measured`, or a declared fallback. Never promote it. */
  widthBasis?: string;
  /**
   * This street's own footway width, where it is known to differ from the
   * package-wide declaration (`footway.widthM`). The 1962-widened 玉川通り has
   * 5 m pavements beside a 30 m carriageway in a 40 m road area.
   */
  footwayWidthM?: number;
  /**
   * Width at the ends, where a two-way joint eased the step between this way
   * and its neighbour. Absent means "the same as widthM all the way".
   */
  widthStartM?: number;
  widthEndM?: number;
  /**
   * Lateral shift of the carriageway off its own centreline, metres, positive
   * to the left of the direction of travel. Non-zero on a divided arterial:
   * the 1969 street had no central reservation, so each modern carriageway is
   * drawn out to the midline of the pair rather than symmetrically about its
   * own line. See build-runtime-corridor.mjs.
   */
  lateralOffsetM?: number;
  /** Declared assumption, not a measurement. REF-WRD-MINOR-STREET-SURFACE. */
  surface?: string;
  /**
   * Where the centreline came from. "osm" means the line is OpenStreetMap
   * geometry and arrived in the ODbL layer; absent means it is the PLATEAU
   * skeleton from the main package.
   */
  centrelineSource?: "osm";
  /**
   * 1969年の街路タイルが焼き込んで運ぶ判定（build-runtime-historical-tiles.mjs）。
   * どちらも全街路を見て決まるので、読み込んだタイルだけでは同じ答えにならず、
   * ランタイムでは毎回全部を組み直していた。
   *  - `alongLine`：玉川通りの車道帯の上を走る道路（車道・歩道を描かない）。
   *  - `footwayPavedQuads`：歩道の区画のうち、他の道路か交差点の上に来るもの。
   *    区画の通し番号の [始まり, 個数] の組。
   */
  alongLine?: boolean;
  footwayPavedQuads?: number[];
}

export interface CorridorPackage {
  schemaVersion: string;
  id: string;
  frame: string;
  attribution: Record<string, unknown>;
  heightGrid: CorridorHeightGrid;
  roads: CorridorRoad[];
  /**
   * Junction faces. Since B13 each entry carries the paved POLYGON of the
   * junction, not just its centre: two streets that meet share a node, and the
   * area their kerbs bound is a surface to be drawn. Before that the corridor
   * had only a point, and every junction was whatever gap two rectangles
   * happened to leave.
   */
  junctions: Array<{ id?: string; x: number; z: number; edgeCount: number; radiusM?: number; polygon?: Array<[number, number]> }>;
  /**
   * Footway dimensions, declared (no photograph of this corridor resolves one).
   * The renderer lays the footway from each street's OWN half-width using this,
   * instead of at a fixed offset from the route axis.
   */
  footway?: {
    widthM: number;
    minStreetWidthM: number;
    kerbStandoffM: number;
    basis: string;
    note?: string;
  } | null;
  /**
   * Route distances over which the network leaves the tram's own street bare,
   * so the renderer must keep sweeping its route-relative ribbon. Measured by
   * build-runtime-corridor.mjs against the adopted roads; each span is a
   * candidate for the aerial review, and closing one removes it.
   */
  routeRibbonSpans?: Array<[number, number]>;
  /**
   * The 246 carriageway, reconstructed off the traced route axis. The route
   * draws this one route-relative rather than from its polyline (it also
   * carries kerbs, lane markings and the embedded track paving), so what the
   * renderer needs from the package is its WIDTH and extent — those are a
   * reconstruction result, not a constant to choose in the renderer.
   * Null on packages built before the reconstruction existed.
   */
  /** Present once the ODbL street layer has been merged in. */
  streetsOsm?: {
    count: number;
    licence: Record<string, unknown>;
    carriagewaySegments: Array<Record<string, unknown>>;
  };
  mainline: {
    id: string;
    fromM: number;
    toM: number;
    widthM: number;
    centrelineBasis: string;
    widthBasis: string;
    widthDeclaredBy?: string;
    osmLayerUrl?: string;
    /**
     * Carriageway width run by run. Not OSM-derived (PLATEAU surface medians
     * and the standing REC-3 value), so it ships in the main package while the
     * street names stay in the ODbL layer.
     */
    widthProfile?: Array<{ fromM: number; toM: number; widthM: number; widthBasis: string }>;
  } | null;
}

export const CORRIDOR_PACKAGE_URL = "/tamaden-1969/corridor-runtime-v1.json";
const corridorPackageLoads = new Map<string, () => Promise<CorridorPackage | null>>();

/**
 * Fetch the corridor package once per page. Resolves to null when it cannot be
 * loaded — the simulator has to keep running on the route alone, because the
 * line, the vehicle and the terminal do not depend on this file.
 *
 * Terrain only. Since B13 every road coordinate is OSM-derived and lives in the
 * ODbL street layer; since F03-0 that layer reaches the browser as
 * route tiles (`loadHistoricalStreets`), not as the one 690 KB file this used
 * to fetch for both editions - the modern one included, which never drew it.
 */
export function loadCorridorPackage(url = CORRIDOR_PACKAGE_URL): Promise<CorridorPackage | null> {
  let load = corridorPackageLoads.get(url);
  if (!load) {
    load = memoizeUnlessNull(() => fetchIndexJson<CorridorPackage>(url).then((pkg) => {
      if (!pkg) return null;
      pkg.roads = pkg.roads ?? [];
      pkg.junctions = pkg.junctions ?? [];
      return pkg;
    }));
    corridorPackageLoads.set(url, load);
  }
  return load();
}

// ---------------------------------------------------------------------------
// The 1969 street layer and buildings, in route tiles
//
// Same cut as the modern edition: 250 m of route per tile,
// streets spanning two or more tiles in an always-loaded `base`. Built by
// scripts/build-runtime-historical-tiles.mjs from the two whole-corridor
// packages, which stay the authoring source.

export const HISTORICAL_TILES_BASE_URL = "/tamaden-1969/historical/";

export interface HistoricalTileSpec { id: number; fromM: number; toM: number; path: string; buildingCount?: number }

/** Ground tint measured from every street at build time, one hex digit per terrain grid node. */
export interface GroundPlotness { originX: number; originZ: number; stepM: number; cols: number; rows: number; levels: number; hex: string }

export interface HistoricalStreetIndex {
  licence: Record<string, unknown>;
  carriagewaySegments?: Array<Record<string, unknown>>;
  footway?: Record<string, unknown> | null;
  routeRibbonSpans?: Array<[number, number]>;
  tileLengthM: number;
  totals: { roads: number; junctions: number };
  /** 道路に焼き込んである判定の名前（`CorridorRoad.alongLine` など）。 */
  bakedDecisions?: string[];
  base: { path: string };
  tiles: HistoricalTileSpec[];
  groundPlotness?: GroundPlotness;
}

export interface HistoricalStreetTile {
  roads: CorridorRoad[];
  junctions: CorridorPackage["junctions"];
  /** 街路の面のタイル（同じ番号）。範囲外のタイルと `base` には無い。 */
  surface?: StreetSurfaceTile | null;
}

type HistoricalStreets = { index: HistoricalStreetIndex; base: HistoricalStreetTile; surface: StreetSurfaceIndex | null };
const historicalStreetLoads = new Map<string, () => Promise<HistoricalStreets | null>>();

/** The street index and the always-loaded base, once per page (again if they could not be read). */
export function loadHistoricalStreets(baseUrl = HISTORICAL_TILES_BASE_URL) {
  let load = historicalStreetLoads.get(baseUrl);
  if (!load) {
    load = memoizeUnlessNull(() => Promise.all([
      fetchIndexJson<HistoricalStreetIndex>(`${baseUrl}streets-index.json`),
      fetchIndexJson<HistoricalStreetTile>(`${baseUrl}streets-base.json`),
      fetchIndexJson<StreetSurfaceIndex>(`${baseUrl}surface-index.json`),
    ]).then(([index, base, surface]): HistoricalStreets | null => {
      if (!index || !base) return null;
      carriagewaySegments = (index.carriagewaySegments ?? []) as typeof carriagewaySegments;
      return { index, base, surface };
    }));
    historicalStreetLoads.set(baseUrl, load);
  }
  return load();
}

/** 無ければ null、今は届かなければ投げる（tileFetch.ts）。 */
export function loadHistoricalStreetTile(spec: HistoricalTileSpec, baseUrl = HISTORICAL_TILES_BASE_URL) {
  return fetchTileJson<HistoricalStreetTile>(`${baseUrl}${spec.path}`, { priority: "high" });
}

// ---------------------------------------------------------------------------
// 街路の面（2026-10-29、scripts/build-street-surface.mjs）
//
// 道路をwayごとの帯として掃くのをやめ、ビルド時に道路網全体を1枚の面にして
// 隅切りを付け、地形の三角形ごとに切って三角形分割したもの。受け持つ地形セル
// （`cover`）の中では、従来の帯・交差点面・歩道を外してこちらを描く。
//
// 路面の頂点は地形の三角形の上にあるので、高さは同じ三角形の平面
// （`makeTerrainPlaneSampler`）から引く。路面は地形からちょうど lift だけ浮いて、
// 潜らない。併用軌道の近くだけは、そこからの差（`rise`）を持つ（crownedRoad1969.ts）。

export interface StreetSurfaceMesh {
  vertices: number;
  triangles: number;
  xz: string;
  /** 浮きとの差（mm）。無ければ全部 0。 */
  rise?: string;
  /** 添字。「次の新しい番号との差」で、新しい点は 0。 */
  tri: string;
}
export interface StreetSurfaceIndex {
  fromM: number;
  toM: number;
  tileLengthM: number;
  cover: RoadLod3Cover;
  /** 受け持つセル全部。[row, col, count] の並び（RoadLod3Coverage と同じ）。 */
  coverRuns: number[];
  tiles: Array<{ id: number; path: string; triangles: number }>;
}
export interface StreetSurfaceTile {
  coverRuns: number[];
  road: StreetSurfaceMesh;
  footway: StreetSurfaceMesh;
  /** 広場の植え込み（広場のあるタイルだけ）。 */
  planting?: StreetSurfaceMesh;
  /** 広場の木。[x, z, 高さ, 樹冠の径]（cm）。 */
  trees?: Array<[number, number, number, number]>;
}

export function loadStreetSurfaceTile(index: StreetSurfaceIndex, id: number, baseUrl = HISTORICAL_TILES_BASE_URL) {
  const spec = index.tiles.find((tile) => tile.id === id);
  return spec ? fetchTileJson<StreetSurfaceTile>(`${baseUrl}${spec.path}`, { priority: "high" }) : Promise.resolve(null);
}

/** base64 の可変長整数を、整数の列にする。 */
function decodeVarints(text: string): number[] {
  const binary = typeof atob === "function" ? atob(text) : Buffer.from(text, "base64").toString("binary");
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (let i = 0; i < binary.length; i += 1) {
    const byte = binary.charCodeAt(i);
    value |= (byte & 0x7f) << shift;
    if (byte & 0x80) { shift += 7; continue; }
    out.push(value >>> 0);
    value = 0;
    shift = 0;
  }
  return out;
}

/** zigzag の差分を、`stride` 個前との和に戻す。 */
function decodeDeltaVarints(text: string, stride: number): number[] {
  const out = decodeVarints(text);
  for (let i = 0; i < out.length; i += 1) {
    const signed = (out[i] >>> 1) ^ -(out[i] & 1);
    out[i] = i >= stride ? out[i - stride] + signed : signed;
  }
  return out;
}

export function decodeStreetSurfaceMesh(mesh: StreetSurfaceMesh) {
  const xz = decodeDeltaVarints(mesh.xz, 2).map((v) => v / 100);
  let next = 0;
  const tri = decodeVarints(mesh.tri).map((back) => { const id = next - back; if (back === 0) next += 1; return id; });
  const riseM = mesh.rise ? decodeDeltaVarints(mesh.rise, 1).map((v) => v / 1000) : null;
  return { xz, tri, riseM };
}

/**
 * 地形メッシュ（buildTerrainGeometry）と同じ三角形の平面での高さ。
 * `makeHeightSampler` は双一次なので、セルの対角線の上では地形メッシュと食い違う。
 */
export function makeTerrainPlaneSampler(grid: CorridorHeightGrid) {
  const { originX, originZ, stepM, cols, rows, heightsM } = grid;
  return (x: number, z: number): number | null => {
    const fx = (x - originX) / stepM;
    const fz = (z - originZ) / stepM;
    let i = Math.floor(fx);
    let j = Math.floor(fz);
    // 格子線の上の点は、右・下のセルが無ければ左・上のセルで引く。
    if (i === cols - 1) i -= 1;
    if (j === rows - 1) j -= 1;
    if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return null;
    const h00 = heightsM[j * cols + i];
    const h10 = heightsM[j * cols + i + 1];
    const h01 = heightsM[(j + 1) * cols + i];
    const h11 = heightsM[(j + 1) * cols + i + 1];
    if (h00 === null || h10 === null || h01 === null || h11 === null) return null;
    const tx = fx - i;
    const tz = fz - j;
    // 対角線は (i+1, j)–(i, j+1)。
    if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
    return h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
  };
}

/**
 * 街路の面から、上を向いた三角形と、縁から地面へ下ろす立ち上がりを作る。
 *
 * 縁は「1つの三角形にしか使われていない辺」として取り出す。ただし地形の格子線
 * か対角線の上に乗る辺は、受け持ち範囲やタイルの切れ目であって縁石ではない
 * ので立ち上げない。歩道は車道より高く置くので、車道に接する辺の立ち上がりが
 * そのまま縁石の側面になる。
 */
export function buildStreetSurfaceGeometry(
  mesh: StreetSurfaceMesh,
  grid: CorridorHeightGrid,
  planeAt: (x: number, z: number) => number | null,
  liftM: number,
): THREE.BufferGeometry | null {
  const { xz, tri, riseM } = decodeStreetSurfaceMesh(mesh);
  if (!tri.length) return null;
  const heights = new Array<number | null>(xz.length / 2);
  for (let v = 0; v < heights.length; v += 1) heights[v] = planeAt(xz[v * 2], xz[v * 2 + 1]);
  const positions: number[] = [];
  const edgeUse = new Map<string, { a: number; b: number; c: number; count: number }>();
  const onGridLine = (a: number, b: number) => {
    const ax = (xz[a * 2] - grid.originX) / grid.stepM;
    const az = (xz[a * 2 + 1] - grid.originZ) / grid.stepM;
    const bx = (xz[b * 2] - grid.originX) / grid.stepM;
    const bz = (xz[b * 2 + 1] - grid.originZ) / grid.stepM;
    const on = (u: number) => Math.abs(u - Math.round(u)) < 0.002;
    if (on(ax) && on(bx) && Math.round(ax) === Math.round(bx)) return true;
    if (on(az) && on(bz) && Math.round(az) === Math.round(bz)) return true;
    return on(ax + az) && on(bx + bz) && Math.round(ax + az) === Math.round(bx + bz);
  };
  for (let t = 0; t < tri.length; t += 3) {
    let [a, b, c] = [tri[t], tri[t + 1], tri[t + 2]];
    const ya = heights[a];
    const yb = heights[b];
    const yc = heights[c];
    if (ya === null || yb === null || yc === null) continue;
    // 上から見て反時計回り（three.js の表）にそろえる。z は南向きなので
    // (u × v).y = u.z*v.x - u.x*v.z が正なら表。
    const ux = xz[b * 2] - xz[a * 2];
    const uz = xz[b * 2 + 1] - xz[a * 2 + 1];
    const vx = xz[c * 2] - xz[a * 2];
    const vz = xz[c * 2 + 1] - xz[a * 2 + 1];
    if (uz * vx - ux * vz < 0) [b, c] = [c, b];
    for (const v of [a, b, c]) positions.push(xz[v * 2], (heights[v] as number) + liftM + (riseM?.[v] ?? 0), xz[v * 2 + 1]);
    for (const [p, q, r] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const key = p < q ? `${p},${q}` : `${q},${p}`;
      const known = edgeUse.get(key);
      if (known) known.count += 1; else edgeUse.set(key, { a: p, b: q, c: r, count: 1 });
    }
  }
  for (const { a, b, c, count } of edgeUse.values()) {
    if (count !== 1 || onGridLine(a, b)) continue;
    const ya = heights[a] as number;
    const yb = heights[b] as number;
    const ax = xz[a * 2]; const az = xz[a * 2 + 1];
    const bx = xz[b * 2]; const bz = xz[b * 2 + 1];
    // 外向き：三角形の残りの頂点から離れる向き。
    let nx = -(bz - az);
    let nz = bx - ax;
    if ((xz[c * 2] - ax) * nx + (xz[c * 2 + 1] - az) * nz > 0) { nx = -nx; nz = -nz; }
    // 頂点 0=a上 1=b上 2=b下 3=a下。(0,1,3) の法線 (b-a)×(下向き) の水平成分は
    // (dz, -dx)。これが外向きなら (0,1,3)(1,2,3)、逆なら裏返す。
    const outward = (bz - az) * nx - (bx - ax) * nz > 0;
    const top = (v: number, y: number) => [xz[v * 2], y + liftM + (riseM?.[v] ?? 0), xz[v * 2 + 1]];
    const quad = [top(a, ya), top(b, yb), [bx, yb - 0.05, bz], [ax, ya - 0.05, az]];
    const order = outward ? [0, 1, 3, 1, 2, 3] : [0, 3, 1, 1, 3, 2];
    for (const k of order) positions.push(...quad[k]);
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** Lookup for buildTerrainGeometry's `plotness`, which it calls at grid nodes. */
export function plotnessFromGrid(grid: GroundPlotness): (x: number, z: number) => number {
  const top = grid.levels - 1;
  return (x, z) => {
    const i = Math.round((x - grid.originX) / grid.stepM);
    const j = Math.round((z - grid.originZ) / grid.stepM);
    if (i < 0 || j < 0 || i >= grid.cols || j >= grid.rows) return 1;
    return parseInt(grid.hex[j * grid.cols + i], 16) / top;
  };
}

/**
 * Bilinear terrain height, or null outside the extracted corridor.
 *
 * Roads and buildings both need this: they carry plan coordinates and have to
 * be set down on the ground rather than on the route's own vertical profile,
 * which is only defined along the line.
 */
export function makeHeightSampler(grid: CorridorHeightGrid) {
  const { originX, originZ, stepM, cols, rows, heightsM } = grid;
  return (x: number, z: number): number | null => {
    const fx = (x - originX) / stepM;
    const fz = (z - originZ) / stepM;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= cols - 1 || j >= rows - 1) return null;
    const h00 = heightsM[j * cols + i];
    const h10 = heightsM[j * cols + i + 1];
    const h01 = heightsM[(j + 1) * cols + i];
    const h11 = heightsM[(j + 1) * cols + i + 1];
    // A quad touching the corridor edge has null corners; refuse rather than
    // inventing a height by substituting a neighbour.
    if (h00 === null || h10 === null || h01 === null || h11 === null) return null;
    const tx = fx - i;
    const tz = fz - j;
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  };
}

/**
 * Terrain surface from the 10 m grid.
 *
 * Quads with any missing corner are dropped, so the mesh ends at the extracted
 * corridor instead of collapsing to zero at its edge.
 */
export function buildTerrainGeometry(
  grid: CorridorHeightGrid,
  /**
   * 0 = built-up ground, 1 = the wooded slopes beyond the town.
   *
   * A single colour cannot serve both. The corridor photographs show no green
   * whatever at street level - the ground between buildings is pavement, yard
   * and alley - while the same frames show wooded hillside rising behind the
   * built frontage. Painting the whole 1,700 x 1,160 m grid one green made the
   * densest part of Tokyo read as meadow.
   */
  urbanness?: (x: number, z: number) => number,
  /**
   * 0 = ground that belongs to a street (frontage, alley mouth, forecourt),
   * 1 = the inside of a block: yards, drying grounds, the gaps between houses.
   *
   * The corridor used to be one flat URBAN tone from kerb to block interior,
   * which is why a 6 m street laid on it had nothing to read against. This does
   * not draw yards - the 10 m grid cannot resolve them - it only lets the
   * ground away from the streets take a slightly different tone, so the street
   * network reads as figure against a ground that varies.
   */
  plotness?: (x: number, z: number) => number,
  /**
   * 地面を抜く所（水路など）。作品の座標の [x, z] の、凸な多角形の並び。掛かる升の三角形だけを
   * 多角形の辺で切り、外の側を残す。格子点の高さは変えないので、街路や建物の高さは動かない。
   */
  holes?: ReadonlyArray<ReadonlyArray<readonly [number, number]>>,
): THREE.BufferGeometry {
  const { originX, originZ, stepM, cols, rows, heightsM } = grid;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colours: number[] = [];
  // Sampled from 東急フォトミュージアム 品番02088001900: built ground reads as a dry
  // neutral grey-brown, not earth-coloured and certainly not green.
  const URBAN = [0.42, 0.40, 0.37];
  const WOODED = [0.30, 0.35, 0.26];
  // Block interiors. Same family as URBAN, a little lighter and drier: the
  // 1968 Dogenzaka frames show the gaps between houses as pale swept earth,
  // not as more roadway.
  const PLOT = [0.50, 0.47, 0.42];
  // 格子点の色は、点ごとに一度だけ求めて控える。三角形の角ごとに求めると、同じ点を最大6回
  // 求め直す。urbanness は線の点を全部なめるので、初めて1969年へ替えたときに約 100 ms
  // 止まっていた（2026-11-25）。
  const nodeColours = new Float64Array(cols * rows * 3);
  const nodeColoured = new Uint8Array(cols * rows);
  const push = (i: number, j: number, h: number) => {
    const x = originX + i * stepM;
    const z = originZ + j * stepM;
    positions.push(x, h, z);
    uvs.push(i / cols, j / rows);
    const node = j * cols + i;
    if (!nodeColoured[node]) {
      const t = urbanness ? Math.max(0, Math.min(1, urbanness(x, z))) : 1;
      const p = plotness ? Math.max(0, Math.min(1, plotness(x, z))) : 0;
      for (let c = 0; c < 3; c += 1) {
        const built = URBAN[c] * (1 - p) + PLOT[c] * p;
        nodeColours[node * 3 + c] = built * (1 - t) + WOODED[c] * t;
      }
      nodeColoured[node] = 1;
    }
    colours.push(nodeColours[node * 3], nodeColours[node * 3 + 1], nodeColours[node * 3 + 2]);
  };
  // 抜く多角形は、囲む箱と一緒に控える。箱に掛からない升は、これまでどおり三角形2枚をそのまま出す。
  const holeList = (holes ?? []).filter((hole) => hole.length >= 3).map((hole) => {
    let area = 0;
    for (let k = 0; k < hole.length; k += 1) {
      const a = hole[k];
      const b = hole[(k + 1) % hole.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    return {
      points: hole,
      sign: area >= 0 ? 1 : -1,
      minX: Math.min(...hole.map((p) => p[0])),
      maxX: Math.max(...hole.map((p) => p[0])),
      minZ: Math.min(...hole.map((p) => p[1])),
      maxZ: Math.max(...hole.map((p) => p[1])),
    };
  });
  // 切った三角形の角：[x, 高さ, z, r, g, b]。辺の上の点は、両端から一次で補う。
  type CutVertex = [number, number, number, number, number, number];
  const cutVertex = (i: number, j: number, h: number): CutVertex => {
    const at = positions.length;
    push(i, j, h);
    const vertex: CutVertex = [positions[at], positions[at + 1], positions[at + 2], colours[at], colours[at + 1], colours[at + 2]];
    positions.length = at;
    colours.length = at;
    uvs.length = (at / 3) * 2;
    return vertex;
  };
  const pushCut = (vertex: CutVertex) => {
    positions.push(vertex[0], vertex[1], vertex[2]);
    uvs.push((vertex[0] - originX) / stepM / cols, (vertex[2] - originZ) / stepM / rows);
    colours.push(vertex[3], vertex[4], vertex[5]);
  };
  /** 凸な多角形 piece から hole の中を除いた残りを、凸な多角形の並びで返す。 */
  const outsideOf = (piece: CutVertex[], hole: (typeof holeList)[number]): CutVertex[][] => {
    const kept: CutVertex[][] = [];
    let rest = piece;
    for (let k = 0; k < hole.points.length && rest.length >= 3; k += 1) {
      const a = hole.points[k];
      const b = hole.points[(k + 1) % hole.points.length];
      const side = (v: CutVertex) => ((b[0] - a[0]) * (v[2] - a[1]) - (b[1] - a[1]) * (v[0] - a[0])) * hole.sign;
      const inside: CutVertex[] = [];
      const outside: CutVertex[] = [];
      for (let n = 0; n < rest.length; n += 1) {
        const p = rest[n];
        const q = rest[(n + 1) % rest.length];
        const sp = side(p);
        const sq = side(q);
        if (sp >= 0) inside.push(p);
        // 線の真上の点は、両方の側に入れる。隣り合う多角形は辺を共有するので、前に切った点が次の線に
        // ちょうど載る。片方だけに入れると、外の側の三角形が1枚抜ける。
        if (sp <= 0) outside.push(p);
        if ((sp < 0 && sq > 0) || (sp > 0 && sq < 0)) {
          const t = sp / (sp - sq);
          const cut = p.map((value, index) => value + (q[index] - value) * t) as CutVertex;
          inside.push(cut);
          outside.push(cut);
        }
      }
      if (outside.length >= 3 && outside.some((v) => side(v) < 0)) kept.push(outside);
      rest = inside;
    }
    return kept;
  };
  for (let j = 0; j < rows - 1; j += 1) {
    for (let i = 0; i < cols - 1; i += 1) {
      const h00 = heightsM[j * cols + i];
      const h10 = heightsM[j * cols + i + 1];
      const h01 = heightsM[(j + 1) * cols + i];
      const h11 = heightsM[(j + 1) * cols + i + 1];
      if (h00 === null || h10 === null || h01 === null || h11 === null) continue;
      const x0 = originX + i * stepM;
      const z0 = originZ + j * stepM;
      const cutting = holeList.filter((hole) => hole.maxX > x0 && hole.minX < x0 + stepM && hole.maxZ > z0 && hole.minZ < z0 + stepM);
      if (!cutting.length) {
        push(i, j, h00); push(i, j + 1, h01); push(i + 1, j, h10);
        push(i + 1, j, h10); push(i, j + 1, h01); push(i + 1, j + 1, h11);
        continue;
      }
      const v00 = cutVertex(i, j, h00);
      const v01 = cutVertex(i, j + 1, h01);
      const v10 = cutVertex(i + 1, j, h10);
      const v11 = cutVertex(i + 1, j + 1, h11);
      for (const triangle of [[v00, v01, v10], [v10, v01, v11]]) {
        let pieces: CutVertex[][] = [triangle];
        for (const hole of cutting) pieces = pieces.flatMap((piece) => outsideOf(piece, hole));
        for (const piece of pieces) {
          for (let n = 1; n + 1 < piece.length; n += 1) {
            pushCut(piece[0]); pushCut(piece[n]); pushCut(piece[n + 1]);
          }
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Street surfaces, merged into one geometry per reconstruction level.
 *
 * Merging keeps 873 streets down to a couple of draw calls, and splitting by
 * level is what lets a debug overlay show which streets are measured and which
 * are assumed without rebuilding anything.
 */
export function buildRoadGeometries(
  roads: CorridorRoad[],
  heightAt: (x: number, z: number) => number | null,
  liftM = 0.06,
  /** Streets already modelled elsewhere; return true to skip one. */
  skip?: (road: CorridorRoad) => boolean,
): Map<string, THREE.BufferGeometry> {
  // Drape step. The terrain grid is 10 m, and a road span runs 15.8 m at the
  // median and up to 192 m, so a quad spanning end to end is a straight ramp
  // laid over ground that rises and falls beneath it. Measured before this
  // was added: 29.7% of the road surface finished BELOW the terrain, by up to
  // 3.26 m, and the ground coming through the tarmac in bands is what read as
  // stripes along the carriageway. Sampling every 4 m keeps the surface under
  // the grid's own resolution so it follows the ground instead of cutting it.
  const DRAPE_STEP_M = 4;
  // Grouped by SURFACE, not by reconstruction level. The level is what the
  // evidence says about a street existing in 1969; the surface is what it was
  // made of. Drawing by level put a colour change wherever the evidence changed,
  // which showed up as seams at every junction between an arterial and a side
  // street. Level still travels on the mesh for the debug overlay.
  const byLevel = new Map<string, number[]>();
  for (const road of roads) {
    if (skip?.(road)) continue;
    const key = road.surface ?? road.level;
    const positions = byLevel.get(key) ?? [];
    byLevel.set(key, positions);
    const half = Math.max(1.2, road.widthM / 2);
    const offset = road.lateralOffsetM ?? 0;
    // Mitred joints.
    //
    // Each span used to be offset by its OWN normal, which is exact along the
    // span and wrong at the vertex where two spans meet: on the outside of a
    // bend the two rectangles leave a wedge, on the inside they overlap. With
    // the tram's carriageway sampled every 4 m at 22 m wide, that is a hairline
    // notch at every vertex all the way round a curve - the comb-toothed edge
    // the 2026-08-28 review saw along 玉川通り.
    //
    // The fix is the standard one: offset each VERTEX along the bisector of its
    // two spans, lengthened by 1/cos(theta/2) so the outer edge stays parallel
    // to both. The cap is there because the factor runs away at a hairpin, and
    // a slightly narrow corner is better than a spike.
    const MITRE_LIMIT = 3;
    const vertexNormals: Array<[number, number]> = [];
    for (let k = 0; k < road.polyline.length; k += 1) {
      const before = k > 0 ? road.polyline[k - 1] : null;
      const here = road.polyline[k];
      const after = k < road.polyline.length - 1 ? road.polyline[k + 1] : null;
      const dirOf = (a: [number, number], b: [number, number]) => {
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const len = Math.hypot(dx, dz) || 1;
        return [dx / len, dz / len] as [number, number];
      };
      const inDir = before ? dirOf(before as [number, number], here as [number, number]) : null;
      const outDir = after ? dirOf(here as [number, number], after as [number, number]) : null;
      const d = inDir && outDir
        ? (() => {
          const sx = inDir[0] + outDir[0];
          const sz = inDir[1] + outDir[1];
          const len = Math.hypot(sx, sz);
          return len < 1e-6 ? outDir : [sx / len, sz / len] as [number, number];
        })()
        : (inDir ?? outDir ?? [1, 0] as [number, number]);
      const n: [number, number] = [-d[1], d[0]];
      // 1/cos(theta/2), from the bisector against either span direction
      const reference = inDir ?? outDir ?? d;
      const cos = Math.abs(d[0] * reference[0] + d[1] * reference[1]);
      const scale = Math.min(MITRE_LIMIT, cos > 1e-3 ? 1 / cos : MITRE_LIMIT);
      vertexNormals.push([n[0] * scale, n[1] * scale]);
    }
    // Width can differ at the ends where a two-way joint was eased, so half is
    // a function of how far along the way we are rather than a constant.
    const halfStart = Math.max(1.2, (road.widthStartM ?? road.widthM) / 2);
    const halfEnd = Math.max(1.2, (road.widthEndM ?? road.widthM) / 2);
    let totalLength = 0;
    for (let k = 0; k < road.polyline.length - 1; k += 1) {
      totalLength += Math.hypot(road.polyline[k + 1][0] - road.polyline[k][0], road.polyline[k + 1][1] - road.polyline[k][1]);
    }
    // Ease over the first and last quarter, so the middle of the way keeps the
    // width that was measured for it.
    const EASE = 0.25;
    const halfAt = (t: number) => {
      if (t < EASE) return halfStart + (half - halfStart) * (t / EASE);
      if (t > 1 - EASE) return half + (halfEnd - half) * ((t - (1 - EASE)) / EASE);
      return half;
    };
    let travelled = 0;
    // Walk the polyline, emitting a quad per span. The normal is taken from
    // the span itself rather than from a mitred joint: at 10 m grid resolution
    // the extra accuracy of a mitre is far below what the source can support,
    // and un-mitred spans cannot fold over on a tight corner.
    for (let k = 0; k < road.polyline.length - 1; k += 1) {
      const [ax, az] = road.polyline[k];
      const [bx, bz] = road.polyline[k + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      // Interpolate the mitred vertex normals across the span, so the band's
      // edge is continuous through the joint instead of restarting at it.
      const nA = vertexNormals[k];
      const nB = vertexNormals[k + 1];
      const normalAt = (t: number): [number, number] => [nA[0] + (nB[0] - nA[0]) * t, nA[1] + (nB[1] - nA[1]) * t];
      const steps = Math.max(1, Math.ceil(len / DRAPE_STEP_M));
      for (let step = 0; step < steps; step += 1) {
        const t0 = step / steps;
        const t1 = (step + 1) / steps;
        const [n0x, n0z] = normalAt(t0);
        const [n1x, n1z] = normalAt(t1);
        const sx = ax + dx * t0 + n0x * offset;
        const sz = az + dz * t0 + n0z * offset;
        const ex = ax + dx * t1 + n1x * offset;
        const ez = az + dz * t1 + n1z * offset;
        const hs = totalLength > 0 ? halfAt((travelled + len * t0) / totalLength) : half;
        const he = totalLength > 0 ? halfAt((travelled + len * t1) / totalLength) : half;
        const corners: Array<[number, number]> = [
          [sx + n0x * hs, sz + n0z * hs], [ex + n1x * he, ez + n1z * he],
          [sx - n0x * hs, sz - n0z * hs], [ex - n1x * he, ez - n1z * he],
        ];
        const heights = corners.map(([cx, cz]) => heightAt(cx, cz));
        if (heights.some((h) => h === null)) continue;
        const [p0, p1, p2, p3] = corners;
        const [y0, y1, y2, y3] = heights as number[];
        // Winding matters: three.js culls back faces by default (FrontSide),
        // and a face is front when its vertices run counter-clockwise AS SEEN
        // BY THE CAMERA. Emitted p0,p2,p1 / p1,p2,p3 these quads wound
        // clockwise from above, so every one of the 880 traced streets had a
        // geometric normal of exactly -1 in Y and was culled from any viewpoint
        // above the ground. The corridor showed a single asphalt road - the
        // 玉川通り carriageway - because that one is swept by
        // createRouteRibbonGeometry, which winds the other way. Ordering
        // p0,p1,p2 / p1,p3,p2 puts the normal at +1 in Y, so the streets face
        // up, are drawn, and are lit from above rather than from underneath.
        positions.push(
          p0[0], y0 + liftM, p0[1], p1[0], y1 + liftM, p1[1], p2[0], y2 + liftM, p2[1],
          p1[0], y1 + liftM, p1[1], p3[0], y3 + liftM, p3[1], p2[0], y2 + liftM, p2[1],
        );
        // Close the two long edges. liftM raises the carriageway clear of the
        // terrain for depth reasons, which leaves the slab floating with an open
        // side: from any low angle you saw ground continuing straight under the
        // tarmac, so a street had no edge and read as a stain on the ground
        // rather than a surface. These skirts drop from the paving down to the
        // terrain it sits on, closing the gap the lift opened. That is a
        // rendering repair, not a claim that these streets were kerbed - the
        // face is exactly as tall as the lift and nothing more.
        if (liftM > 0.001) {
          positions.push(
            // left edge, facing outward along +n
            p0[0], y0 + liftM, p0[1], p0[0], y0, p0[1], p1[0], y1 + liftM, p1[1],
            p1[0], y1 + liftM, p1[1], p0[0], y0, p0[1], p1[0], y1, p1[1],
            // right edge, facing outward along -n
            p2[0], y2 + liftM, p2[1], p3[0], y3 + liftM, p3[1], p2[0], y2, p2[1],
            p3[0], y3 + liftM, p3[1], p3[0], y3, p3[1], p2[0], y2, p2[1],
          );
        }
      }
      travelled += len;
    }
  }
  const out = new Map<string, THREE.BufferGeometry>();
  for (const [level, positions] of byLevel) {
    if (!positions.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    out.set(level, geometry);
  }
  return out;
}

/**
 * Junction surfaces.
 *
 * The corridor used to draw each street as an independent strip of quads, so
 * where two streets met there was no tarmac joining them — only whatever the
 * two rectangles happened to overlap, which from above read as a pile of butt
 * ends rather than a road network. The package now ships the paved polygon of
 * every node where three or more adopted streets meet; this fills it.
 *
 * Fan-triangulated from the polygon's centroid rather than from vertex 0: the
 * hull is convex, so both are valid, and the centroid gives triangles of even
 * shape which drape onto the terrain grid without long thin slivers.
 */
export function buildJunctionGeometry(
  junctions: CorridorPackage["junctions"],
  heightAt: (x: number, z: number) => number | null,
  liftM = 0.17,
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  for (const junction of junctions) {
    const polygon = junction.polygon;
    if (!polygon || polygon.length < 3) continue;
    let cx = 0;
    let cz = 0;
    for (const [x, z] of polygon) { cx += x; cz += z; }
    cx /= polygon.length;
    cz /= polygon.length;
    const cy = heightAt(cx, cz);
    if (cy === null) continue;
    for (let i = 0; i < polygon.length; i += 1) {
      const [ax, az] = polygon[i];
      const [bx, bz] = polygon[(i + 1) % polygon.length];
      const ay = heightAt(ax, az);
      const by = heightAt(bx, bz);
      if (ay === null || by === null) continue;
      // Same winding rule as the streets: counter-clockwise seen from above,
      // so the geometric normal is +Y and the face is not culled. The polygon
      // arrives from a convex hull built counter-clockwise in (x, z), and z
      // runs SOUTH in this frame, which flips the sense — hence b before a.
      positions.push(cx, cy + liftM, cz, bx, by + liftM, bz, ax, ay + liftM, az);
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Footways, laid against each street's own kerb.
 *
 * The corridor used to draw its pavements as two ribbons at a fixed 12.22–15.5 m
 * from the ROUTE axis, while the carriageway beside them changed width run by
 * run (7.20 / 11.30 / 11.65 / 12.85 m half-width). The two therefore never
 * agreed: measured over the shared-track section the gap between tarmac and
 * pavement ran from 12.22 m of bare ground, where there was no carriageway at
 * all, to −0.63 m, where the carriageway ran underneath the pavement. Deriving
 * the footway from the street it belongs to removes the disagreement by
 * construction — there is only one width now, and both sides read it.
 *
 * The width itself is a DECLARED assumption carried in the package: no
 * photograph of this corridor resolves a footway.
 */
export function buildFootwayGeometry(
  roads: CorridorRoad[],
  footway: NonNullable<CorridorPackage["footway"]>,
  heightAt: (x: number, z: number) => number | null,
  liftM = 0.24,
  skip?: (road: CorridorRoad) => boolean,
  junctions: CorridorPackage["junctions"] = [],
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  // 焼き込んだ判定が無い道路だけ、読み込んである道路と交差点で調べる。
  let pavedByOther: ((x: number, z: number, self: CorridorRoad) => boolean) | null = null;
  for (const road of roads) {
    // Only streets big enough to have had a made-up pavement. A 4 m back lane
    // in this district had a frontage, not a kerb, and drawing one would be an
    // assertion the sources do not support.
    if (road.widthM < footway.minStreetWidthM) continue;
    if (skip?.(road)) continue;
    const baked = road.footwayPavedQuads ? pavedQuadSet(road.footwayPavedQuads) : null;
    if (!baked && !pavedByOther) pavedByOther = makeFootwayPavingTest(roads, junctions);
    forEachFootwayQuad(road, footway, (quad, side, corners) => {
      const heights = corners.map(([cx, cz]) => heightAt(cx, cz));
      if (heights.some((h) => h === null)) return;
      const [p0, p1, p2, p3] = corners;
      if (baked ? baked.has(quad) : quadIsPaved(corners, road, pavedByOther!)) return;
      const [y0, y1, y2, y3] = heights as number[];
      // Mirrored winding per side, so both pavements face up.
      if (side > 0) {
        positions.push(
          p0[0], y0 + liftM, p0[1], p1[0], y1 + liftM, p1[1], p2[0], y2 + liftM, p2[1],
          p1[0], y1 + liftM, p1[1], p3[0], y3 + liftM, p3[1], p2[0], y2 + liftM, p2[1],
        );
      } else {
        positions.push(
          p0[0], y0 + liftM, p0[1], p2[0], y2 + liftM, p2[1], p1[0], y1 + liftM, p1[1],
          p1[0], y1 + liftM, p1[1], p2[0], y2 + liftM, p2[1], p3[0], y3 + liftM, p3[1],
        );
      }
    });
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

type FootwayCorners = [[number, number], [number, number], [number, number], [number, number]];

/**
 * 1本の道路の歩道の区画を、通し番号つきで順に渡す。番号は焼き込んだ判定
 * （`footwayPavedQuads`）の添字なので、並びを変えたら焼き込みも作り直すこと。
 */
function forEachFootwayQuad(
  road: CorridorRoad,
  footway: NonNullable<CorridorPackage["footway"]>,
  visit: (quad: number, side: 1 | -1, corners: FootwayCorners) => void,
) {
  const DRAPE_STEP_M = 4;
  const half = road.widthM / 2;
  const offset = road.lateralOffsetM ?? 0;
  let quad = 0;
  for (let k = 0; k < road.polyline.length - 1; k += 1) {
    const [ax, az] = road.polyline[k];
    const [bx, bz] = road.polyline[k + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = -dz / len;
    const uz = dx / len;
    const steps = Math.max(1, Math.ceil(len / DRAPE_STEP_M));
    for (const side of [1, -1] as const) {
      // Measured from the kerb this side, which a median fill has moved.
      const inner = half + side * offset + footway.kerbStandoffM;
      const outer = inner + (road.footwayWidthM ?? footway.widthM);
      for (let step = 0; step < steps; step += 1) {
        const t0 = step / steps;
        const t1 = (step + 1) / steps;
        const sx = ax + dx * t0;
        const sz = az + dz * t0;
        const ex = ax + dx * t1;
        const ez = az + dz * t1;
        visit(quad, side, [
          [sx + ux * inner * side, sz + uz * inner * side],
          [ex + ux * inner * side, ez + uz * inner * side],
          [sx + ux * outer * side, sz + uz * outer * side],
          [ex + ux * outer * side, ez + uz * outer * side],
        ]);
        quad += 1;
      }
    }
  }
}

// Leave the mouth of a side street open. Both ends of the quad are tested, not
// just its middle, so a quad that only clips the mouth is dropped too - a
// slightly generous gap at a junction reads as a junction, while a sliver of
// pavement across it reads as a wall.
function quadIsPaved(corners: FootwayCorners, road: CorridorRoad, pavedByOther: (x: number, z: number, self: CorridorRoad) => boolean) {
  const [p0, p1, p2, p3] = corners;
  return pavedByOther((p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2, road)
    || pavedByOther((p1[0] + p3[0]) / 2, (p1[1] + p3[1]) / 2, road);
}

function pavedQuadSet(runs: readonly number[]) {
  const paved = new Set<number>();
  for (let i = 0; i + 1 < runs.length; i += 2) for (let q = runs[i]; q < runs[i] + runs[i + 1]; q += 1) paved.add(q);
  return paved;
}

/**
 * A pavement stops at a side street; it does not run across its mouth.
 *
 * Measured on the shipped package before this: 25% of all footway area was
 * being laid on top of another street's carriageway or a junction face, and
 * because the footway sits at +0.24 m against the carriageway's +0.17 m it
 * was drawn OVER them. Every side street meeting an arterial therefore ended
 * in a pale band a few metres short of the tarmac it joins - which is what the
 * 2026-08-28 review reported as side streets "cut off just before the junction
 * and changing width".
 *
 * Before B13 this was handled by cutting the footway run at junction ranges
 * taken off the route. That machinery went when junction faces arrived, and
 * the faces cover the carriageway but not the pavement, so the gap was never
 * reinstated. Testing each quad against the network directly is both simpler
 * and correct for junctions the route knows nothing about.
 */
export function makeFootwayPavingTest(roads: readonly CorridorRoad[], junctions: CorridorPackage["junctions"] = []) {
  const CELL_M = 25;
  const index = new Map<string, Array<{ road: CorridorRoad; i: number }>>();
  for (const road of roads) {
    const reach = Math.max(1.2, road.widthM / 2) + Math.abs(road.lateralOffsetM ?? 0);
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      for (let cx = Math.floor((Math.min(ax, bx) - reach) / CELL_M); cx <= Math.floor((Math.max(ax, bx) + reach) / CELL_M); cx += 1) {
        for (let cz = Math.floor((Math.min(az, bz) - reach) / CELL_M); cz <= Math.floor((Math.max(az, bz) + reach) / CELL_M); cz += 1) {
          const key = `${cx},${cz}`;
          const bucket = index.get(key);
          if (bucket) bucket.push({ road, i }); else index.set(key, [{ road, i }]);
        }
      }
    }
  }
  // 外接箱で先にふるう。全交差点の多角形を点ごとに調べていた（歩道の作り直しの約半分）。
  const junctionBounds = junctions.flatMap(({ polygon }) => {
    if (!polygon || polygon.length < 3) return [];
    const xs = polygon.map(([x]) => x);
    const zs = polygon.map(([, z]) => z);
    return [{ polygon, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }];
  });
  /** Is this point already paved by something other than `self`? */
  return (x: number, z: number, self: CorridorRoad) => {
    for (const { road, i } of index.get(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`) ?? []) {
      if (road === self) continue;
      const half = Math.max(1.2, road.widthM / 2);
      const offset = road.lateralOffsetM ?? 0;
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const dx = bx - ax;
      const dz = bz - az;
      const len2 = dx * dx + dz * dz;
      if (len2 === 0) continue;
      const t = ((x - ax) * dx + (z - az) * dz) / len2;
      if (t < 0 || t > 1) continue;
      const len = Math.sqrt(len2);
      const px = ax + dx * t;
      const pz = az + dz * t;
      const lateral = (x - px) * (-dz / len) + (z - pz) * (dx / len);
      if (Math.abs(lateral - offset) <= half) return true;
    }
    for (const { polygon, minX, maxX, minZ, maxZ } of junctionBounds) {
      if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
      if (pointInRing(x, z, polygon)) return true;
    }
    return false;
  };
}

/**
 * 歩道の区画のうち、`pavedByOther`（全街路と全交差点で作ったもの）の上に来る
 * ものを [始まり, 個数] の組で返す。build-runtime-historical-tiles.mjs が焼き込む。
 */
export function footwayPavedQuads(
  road: CorridorRoad,
  footway: NonNullable<CorridorPackage["footway"]>,
  pavedByOther: (x: number, z: number, self: CorridorRoad) => boolean,
): number[] {
  const runs: number[] = [];
  forEachFootwayQuad(road, footway, (quad, _side, corners) => {
    if (!quadIsPaved(corners, road, pavedByOther)) return;
    const last = runs.length - 2;
    if (last >= 0 && runs[last] + runs[last + 1] === quad) runs[last + 1] += 1;
    else runs.push(quad, 1);
  });
  return runs;
}

/**
 * 道路が玉川通りの車道帯（route ribbon）の上を走るか。頂点の6割より多くが
 * 線路から8 m以内で、かつ車道帯のある区間（`ribbonSpans`）に入っていれば、その
 * 道路は車道帯がすでに描いている。
 */
export function roadRunsAlongRibbon(
  road: Pick<CorridorRoad, "polyline">,
  ribbonSpans: ReadonlyArray<readonly [number, number]>,
  referenceFor: (x: number, z: number) => { distanceM: number; lateralM: number },
) {
  let inside = 0;
  for (const [x, z] of road.polyline) {
    const ref = referenceFor(x, z);
    if (Math.abs(ref.lateralM) < 8 && ribbonSpans.some(([from, to]) => ref.distanceM >= from - 4 && ref.distanceM <= to + 4)) inside += 1;
  }
  return inside / road.polyline.length > 0.6;
}

/** One line of credit for every source the fabric is built from. */
export function attributionLines(pkg: CorridorPackage): string[] {
  const a = pkg.attribution as Record<string, string>;
  const lines = [a.terrain, a.roadGeometry, a.eraClassification].filter(Boolean);
  // Once the ODbL layer is merged its streets and names are on screen, so the
  // credit has to be too. A rendering of the data is a Produced Work under ODbL
  // 1.0 and needs attribution; share-alike stays with the data file itself.
  const osm = pkg.streetsOsm?.licence as Record<string, string> | undefined;
  if (osm?.attribution) lines.push(`${osm.attribution}${osm.licenceId ? ` (${osm.licenceId})` : ""}`);
  return lines;
}

/**
 * Which street the line was running in at this distance, from the shipped
 * carriageway segments. Names are OSM's; the segmentation is ours.
 * Null before the ODbL layer has loaded, or outside the shared-track section.
 */
let carriagewaySegments: Array<{
  fromM: number;
  toM: number;
  street?: { name?: string | null; ref?: string | null; highway?: string | null };
}> = [];
export function streetAtDistance(distanceM: number): { name: string | null; ref: string | null } | null {
  for (const seg of carriagewaySegments) {
    if (distanceM < seg.fromM || distanceM > seg.toM) continue;
    return { name: seg.street?.name ?? null, ref: seg.street?.ref ?? null };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Buildings
//
// Where each building stood and how big it was are read off the 1961-69
// aerial (shipped as our own derived data, reference/licenses/GEOSPATIAL_*);
// the storeys, height and roof form attached to each are the typology
// layer's assumptions and are not measurements. The package keeps
// the two apart and so does this code: `provenance` travels with the meshes so
// a debug overlay can say which is which.

export interface BuildingType {
  id: string;
  roofForm: string;
  roofPitchDeg: number;
  parapetHeightM: number;
  eavesOverhangM: number;
  roofMaterial: string;
  facadeMaterial: string;
}

export interface BuildingPackage {
  schemaVersion: string;
  id: string;
  frame: string;
  attribution: Record<string, unknown>;
  provenance: Record<string, { basis: string; note: string }>;
  quantisation: { fields: string[]; note: string };
  types: BuildingType[];
  /** [xCm, zCm, headingHalfDeg, widthCm, depthCm, groundY5Cm, typeIndex, heightDm, plinth5Cm?, shopFront?, roofTone?]。shopFront（shop-fronts.mjs）と roofTone（measure-roof-tones.mjs）はタイルだけが持つ。 */
  buildings: number[][];
}

/** The whole-corridor package; authoring tools and tests read it, the browser reads the tiles. */
export const BUILDING_PACKAGE_URL = "/tamaden-1969/buildings-runtime-v1.json";

/** Everything of the building package except the buildings, plus where the tiles are. */
export interface HistoricalBuildingIndex extends Omit<BuildingPackage, "buildings"> {
  tileLengthM: number;
  totals: { buildings: number };
  tiles: HistoricalTileSpec[];
}

const historicalBuildingIndexLoads = new Map<string, () => Promise<HistoricalBuildingIndex | null>>();

export function loadHistoricalBuildingIndex(baseUrl = HISTORICAL_TILES_BASE_URL): Promise<HistoricalBuildingIndex | null> {
  let load = historicalBuildingIndexLoads.get(baseUrl);
  if (!load) {
    load = memoizeUnlessNull(() => fetchIndexJson<HistoricalBuildingIndex>(`${baseUrl}buildings-index.json`));
    historicalBuildingIndexLoads.set(baseUrl, load);
  }
  return load();
}

export function loadHistoricalBuildingTile(spec: HistoricalTileSpec, baseUrl = HISTORICAL_TILES_BASE_URL) {
  return fetchTileJson<{ buildings: number[][] }>(`${baseUrl}${spec.path}`, { priority: "high" });
}

export interface DecodedBuilding {
  x: number;
  z: number;
  headingDeg: number;
  widthM: number;
  depthM: number;
  /** Highest point of the terrain under the footprint - see build-runtime-buildings.mjs. */
  groundY: number;
  typeIndex: number;
  heightM: number;
  /**
   * How far the walls carry on BELOW groundY so the downhill side still meets
   * the ground. Zero on level ground. Packages built before footprint
   * grounding existed omit the field and decode to 0.
   */
  plinthM: number;
  /** 店先を付ける面の、外向きの向き。電車の通る道に面していない家には無い。 */
  front?: { x: number; z: number };
  /** 割った店の並びの内側の端（局所Zの − と ＋）。隣の店の屋根と重ねないよう、けらばを出さない。 */
  joined?: [boolean, boolean];
  /** 空中写真で測った屋根の明るさ（0〜255）。測っていなければ無い。 */
  roofTone?: number;
  /** 木造の店の正面を選ぶ乱数（0〜1）。無ければ位置から。 */
  frontRoll?: number;
  /** 色や窓を割り振る位置。線路と一緒に動かした家が、動かす前の見た目を保つために持つ。無ければ今の位置。 */
  look?: { x: number; z: number };
}

/** 面の番号（1 局所+X、2 −X、3 +Z、4 −Z）の、外向きの向き。 */
function faceDirection(headingDeg: number, code: number) {
  const rad = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const sign = code % 2 ? 1 : -1;
  return code <= 2 ? { x: hz * sign, z: -hx * sign } : { x: hx * sign, z: hz * sign };
}

export function decodeBuildings(pkg: BuildingPackage): DecodedBuilding[] {
  return pkg.buildings.map(([x, z, heading, width, depth, ground, type, height, plinth, shopFront, roofTone]) => ({
    x: x / 100,
    z: z / 100,
    headingDeg: heading / 2,
    widthM: width / 100,
    depthM: depth / 100,
    groundY: ground / 20,
    typeIndex: type,
    heightM: height / 10,
    plinthM: (plinth ?? 0) / 20,
    front: shopFront ? faceDirection(heading / 2, shopFront) : undefined,
    roofTone: roofTone ? roofTone * 5 : undefined,
  }));
}

/**
 * 看板建築の屋根の板（単位の箱、底が y 0）。立ち上げた正面の後ろに隠れるので、パラペットの4面を薄い壁に分けず、
 * 1枚の板で足りる。陸屋根は壁の箱の上の面がそのまま屋根になる。三角屋根（切妻・寄棟）は buildBuildingMeshes が
 * 下の部品（屋根の面・妻の壁・寄棟の端）から組む。
 */
function parapetRoofGeometry(roofForm: string): THREE.BufferGeometry | null {
  return roofForm === "flat-parapet" ? new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0) : null;
}

/**
 * 三角屋根の家（切妻・寄棟）の部品の寸法。軒の出は類型の `eavesOverhangM`。ほかは、写真（上通の東急フォトミュージアム
 * 品番02088000788、大坂の Sassy 0113）の見た目からの見当（assumed）：軒先は薄く、妻は壁が屋根の際まで立ち上がり、
 * 棟瓦が細く載る。平屋の店先の高さも見当で、人の背より高い2 m（それまでは総高の34%で0.99 m だった）。
 */
const PITCHED = Object.freeze({ thickM: 0.1, vergeM: 0.35, ridgeWideM: 0.26, ridgeHighM: 0.17, shop1fM: 2.0 });

/** 屋根の面1枚（単位の箱）。局所 +X が棟、uv は v が軒0→棟1、u が棟に沿う向き。 */
function roofPanelGeometry() {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const position = geometry.getAttribute("position");
  const uv = Array.from({ length: position.count }, (_, i) => [position.getZ(i) + 0.5, position.getX(i) + 0.5]).flat();
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return geometry;
}

/** 妻の三角の壁。底辺は局所X、頂は (0, 1)、+Z を向く。 */
function gableWallGeometry() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0], 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0.5, 1], 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** 寄棟の端（z 0 の棟の端から z 1 の軒まで）と、間の2面。同じ勾配になるよう、端の奥行を幅の半分にして使う。 */
function hipGeometry(part: "end" | "middle") {
  const v = part === "end"
    ? [-0.5, 0, 1, 0.5, 0, 1, 0, 1, 0, 0.5, 0, 0, 0.5, 0, 1, 0, 1, 0, -0.5, 0, 0, -0.5, 0, 1, 0, 1, 0]
    : [
      -0.5, 0, -0.5, 0, 1, -0.5, 0, 1, 0.5, -0.5, 0, -0.5, 0, 1, 0.5, -0.5, 0, 0.5,
      0.5, 0, -0.5, 0.5, 0, 0.5, 0, 1, 0.5, 0.5, 0, -0.5, 0, 1, 0.5, 0, 1, -0.5,
    ];
  const out = outwardTriangles(v);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  const uv: number[] = [];
  for (let i = 0; i < out.length; i += 3) {
    const endFace = part === "end" && i < 9;
    uv.push(endFace ? out[i] + 0.5 : part === "end" ? out[i + 2] * 0.5 : out[i + 2] + 0.5, out[i + 1]);
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 三角形の並びを外向き（three.js の表＝外から見て反時計回り）にそろえる。
 *
 * 2026-10-30 まで、屋根の頂点の並びは全部の三角形が内向きだった（法線が屋根の内側を
 * 向く）。材質は片面描画なので、外からは屋根の面が描かれず、下の軒の板（茶色の平板）と、
 * 向こう側の斜面の裏が見えていた。各三角形について、
 * 法線が屋根の中心（0, 0.35, 0）から離れる向きでなければ2番目と3番目を入れ替える。
 */
function outwardTriangles(v: number[]) {
  const out = v.slice();
  for (let t = 0; t < out.length; t += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = out.slice(t, t + 9);
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const mx = (ax + bx + cx) / 3;
    const my = (ay + by + cy) / 3 - 0.35;
    const mz = (az + bz + cz) / 3;
    if (nx * mx + ny * my + nz * mz < 0) {
      for (let k = 0; k < 3; k += 1) [out[t + 3 + k], out[t + 6 + k]] = [out[t + 6 + k], out[t + 3 + k]];
    }
  }
  return out;
}

/** Deterministic 0..1 from a position, so a building looks the same every load. */
function jitter(x: number, z: number, salt: number) {
  const n = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return n - Math.floor(n);
}

const lookX = (b: DecodedBuilding) => b.look?.x ?? b.x;
const lookZ = (b: DecodedBuilding) => b.look?.z ?? b.z;

/** その家の、色・窓・店先を割り振る乱数（0〜1）。 */
function rollOf(b: DecodedBuilding, salt: number) {
  return jitter(lookX(b), lookZ(b), salt);
}

/**
 * Instanced bodies and roofs, one pair per typology.
 *
 * 2,598 buildings across 5 typologies is 10 draw calls, which is why this is
 * instanced rather than a mesh each. `heightAt` is the ground as drawn; see
 * `groundBuilding` for how a building is set on it.
 */
export interface BuildingFabricOptions {
  /** 1969年版のために掘り下げたり上げたりする前の地形（`groundBuilding`）。 */
  untouchedHeightAt?: (x: number, z: number) => number | null;
  /** Material for the eaves shadow band. */
  eavesMaterial?: THREE.Material;
  /**
   * 看板建築の正面の壁（1階の店先より上）。看板建築は、木造の店舗併用住宅の道に面した正面だけを
   * 燃えにくい材料（モルタル・銅板・タイル）で覆い、軒を出さずに平らに立ち上げた建築様式
   * （REF-WRD-BUILDING-TYPOLOGY の kanban-2f）。看板を付けた建物のことではない。
   */
  boardMaterial?: THREE.Material;
  /** 看板建築のタイル張りの正面（KANBAN_FRONT_FINISHES の tile）。無ければモルタル塗りで代える。 */
  tileFrontMaterial?: THREE.Material;
  /** 看板建築のレンガ色のタイル張りの正面（KANBAN_FRONT_FINISHES の brick）。無ければモルタル塗りで代える。 */
  brickFrontMaterial?: THREE.Material;
  /** Glazed shop opening at street level. */
  shopfrontMaterial?: THREE.Material;
  /** 店先の上の庇（2026-11-01）。 */
  awningMaterial?: THREE.Material;
  /** 木造の店の2階の正面（漆喰の壁と桟の多い窓、2026-11-01）。無ければ木造の店に板を付けない。 */
  timberBoardMaterial?: THREE.Material;
  /** RC のビルの、道に面した正面。 */
  rcFrontMaterial?: THREE.Material;
  /** 切妻の家の、妻の三角の壁。板張りと、道に面した漆喰。 */
  gableWallMaterial?: THREE.Material;
  gablePlasterMaterial?: THREE.Material;
  /**
   * 間口を割らずに1棟のまま残す建物（写真で位置と高さを合わせた行、2026-11-01）。
   * 中心の座標で判定する。
   */
  keepWhole?: (x: number, z: number) => boolean;
  /**
   * 写真で高さと階数の両方を読んだ建物の階高（m）。壁の窓の段をその階数に合わせる。
   * 中心の座標で引き、無ければ null（類型の階高のまま）。
   */
  storeyHeightOf?: (x: number, z: number) => number | null;
  /**
   * 正面の見た目を行に書いた看板建築（REF-WRD-PHOTO-MATCHED-BUILDINGS の front）。中心の座標で引く。
   * 無ければ null で、位置からの割合で決める。
   */
  frontOf?: (x: number, z: number) => FixedKanbanFront | null;
  /** 動かした家の、動かす前の中心（REF-WRD-BUILDING-OVERRIDES の movedRows）。色と窓は、この位置から割り振る。無ければ null。 */
  movedFrom?: (x: number, z: number) => readonly [number, number] | null;
}

/** 1棟ずつ決めた看板建築の正面。窓と店先は、下の KANBAN_WINDOW_LAYOUTS・SHOPFRONT_STYLES の name。 */
export interface FixedKanbanFront {
  finish: string;
  wallColorHex: string;
  sideColorHex: string;
  windows: string;
  shopfront: string;
  awningColorHex: string;
  /** 日よけの縞の色。無地なら null。 */
  awningStripeHex: string | null;
}

/** 名前の付いた列から1つを選ぶ。書き間違いを、黙って別の見た目にしない。 */
function indexByName(items: ReadonlyArray<{ name: string }>, name: string) {
  const index = items.findIndex((item) => item.name === name);
  if (index < 0) throw new Error(`正面の指定「${name}」が無い`);
  return index;
}

/** 道に面した店の建物を、写真の店の間口（2〜3.5間）に割る（2026-11-01）。 */
const SHOP_UNIT = Object.freeze({ minM: 3.6, maxM: 6.3, splitAboveM: 7 });

/**
 * 道に面した店（看板建築・木造2階）の外形を、道に沿って間口3.6〜6.3 mの店に割る。
 *
 * 1968–69年の写真（上通（東急フォトミュージアム 品番02088000788）、大坂（Sassy 0113）、三宿（東急フォトミュージアム 品番02088000796）、三軒茶屋（東急フォトミュージアム 品番02088000778））では、街道の店は間口2〜3間で、
 * 隣どうし高さも色も看板もそろわない。航空写真のtraceは屋根の続く何軒かを1つの矩形にしているので、
 * 道からは同じ高さの大きな箱が続き、現代の建物に見えていた（作者 2026-11-01）。
 * 割った店の階数は、看板建築なら2階か3階（位置からの乱数）、木造は元のまま。奥行と地面は元のまま。
 */
function splitShopFrontages(
  buildings: DecodedBuilding[],
  pkg: BuildingPackage,
  keepWhole: BuildingFabricOptions["keepWhole"],
): DecodedBuilding[] {
  const kanban = pkg.types.findIndex((t) => t.id === "kanban-2f");
  const timber2f = pkg.types.findIndex((t) => t.id === "timber-2f");
  // 階高は類型の較正値（REF-WRD-BUILDING-TYPOLOGY の kanban-2f、2.85 m）。出荷パッケージの類型は階高を持たない。
  const kanbanStorey = 2.85;
  return buildings.flatMap((b) => {
    if (b.typeIndex !== kanban && b.typeIndex !== timber2f) return [b];
    if (keepWhole?.(b.x, b.z)) return [b];
    const facing = b.front;
    if (!facing) return [b];
    const rad = (b.headingDeg * Math.PI) / 180;
    const hx = Math.sin(rad);
    const hz = -Math.cos(rad);
    const alongX = facing.x * hz + facing.z * -hx;
    const alongZ = facing.x * hx + facing.z * hz;
    // 道に面する面が局所Xに直交するなら、面の幅は depth（局所Zに沿う）。
    const onWidthFace = Math.abs(alongX) >= Math.abs(alongZ);
    const faceLength = onWidthFace ? b.depthM : b.widthM;
    if (faceLength <= SHOP_UNIT.splitAboveM) return [b];
    // 店ごとの間口を乱数で決め、面の長さに合うように縮める。
    const widths: number[] = [];
    let total = 0;
    while (total < faceLength - SHOP_UNIT.minM * 0.5) {
      const w = SHOP_UNIT.minM + jitter(lookX(b) + total, lookZ(b), 41) * (SHOP_UNIT.maxM - SHOP_UNIT.minM);
      widths.push(w);
      total += w;
    }
    const fit = faceLength / total;
    const axis = onWidthFace ? { x: hx, z: hz } : { x: hz, z: -hx };
    let start = -faceLength / 2;
    return widths.map((raw, unitIndex) => {
      const w = raw * fit;
      const centre = start + w / 2;
      start += w;
      const x = b.x + axis.x * centre;
      const z = b.z + axis.z * centre;
      const look = { x: lookX(b) + axis.x * centre, z: lookZ(b) + axis.z * centre };
      // 木造は、軒の高さを店ごとに ±0.3 m ずらす（写真では隣どうしの軒がそろわない。平均は変えない。assumed）。
      let heightM = b.typeIndex === timber2f ? Math.round((b.heightM + (Math.floor(jitter(look.x, look.z, 44) * 4) - 1.5) * 0.2) * 10) / 10 : b.heightM;
      if (b.typeIndex === kanban) {
        const storeys = jitter(look.x, look.z, 43) < 0.45 ? 2 : 3;
        // 屋根の高さを店ごとに0〜0.9 m ずらす。窓の段は屋根から決まるので（buildBuildingMeshes の
        // patternBase）、隣り合う店で窓の高さが揃わなくなる。写真（三軒茶屋（東急フォトミュージアム 品番02088000778）、Tokyo Side Street in 1967）
        // では、同じ階数の店でも屋根と窓の高さがまちまち。
        heightM = Math.round((storeys * kanbanStorey + Math.floor(jitter(look.x, look.z, 44) * 4) * 0.3) * 10) / 10;
      }
      // 間をごくわずかに空け、隣の店の壁を見せる（0.06 m）。
      const unitW = Math.max(1, w - 0.06);
      return {
        ...b,
        // 隣り合う店が同じ正面にならないよう、並びの順に散らす。
        frontRoll: (rollOf(b, 61) + unitIndex * 0.618) % 1,
        joined: onWidthFace ? [unitIndex > 0, unitIndex < widths.length - 1] : undefined,
        x,
        z,
        look: b.look && look,
        heightM,
        widthM: onWidthFace ? b.widthM : unitW,
        depthM: onWidthFace ? unitW : b.depthM,
      };
    });
  });
}

/**
 * 家を、描く地形の上に置く。床の高さ（groundY）と、そこから下へ壁を続ける深さ（plinthM）を決める。
 *
 * データの床の高さは、建物を道へ寄せる前の位置と、今の1969年版で掘り下げる前の地形で測った値で、家の5棟に1棟で
 * 0.1 m 以上ずれ、専用軌道の脇では3 m 浮いていた（2026-12-24）。地形は実行時に決まるので、ここで測る。
 * - 道に面した家の床は、店先の前の地面の一番高い所。外形全体の一番高い所に合わせると、裏が高い坂の家で店先が
 *   道から最大1.9 m 浮く。裏は斜面に入る（坂の宅地は山側を切って建てる）。
 * - ほかの家の床は、外形の下の一番高い所（どの壁も地面に埋まらない）。
 * - 掘割で下がった所はその地面に下ろす。駐車場の台のために上げた所は、台の下の地面のままにする。
 * - 写真で床の高さを決めた棟（`keepFloor`）は床を動かさず、壁だけ描く地面まで下ろす。
 */
export function groundBuilding(
  b: DecodedBuilding,
  heightAt: (x: number, z: number) => number | null,
  untouchedHeightAt: (x: number, z: number) => number | null = heightAt,
  keepFloor = false,
): DecodedBuilding {
  const rad = (b.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const at = (u: number, v: number): [number, number] => [b.x + hz * u * b.widthM + hx * v * b.depthM, b.z - hx * u * b.widthM + hz * v * b.depthM];
  const outline = [at(-0.5, -0.5), at(0.5, -0.5), at(0.5, 0.5), at(-0.5, 0.5), at(0, -0.5), at(0, 0.5), at(-0.5, 0), at(0.5, 0)];
  const drawn = outline.map(([x, z]) => heightAt(x, z)).filter((h): h is number => h !== null);
  if (drawn.length < outline.length) return b;
  let floor = b.groundY;
  if (!keepFloor) {
    const { front } = b;
    const onWidthFace = front && Math.abs(front.x * hz - front.z * hx) > 0.5;
    const out = (onWidthFace ? b.widthM : b.depthM) / 2 + 0.5;
    const half = (onWidthFace ? b.depthM : b.widthM) / 2;
    const under = front ? [-1, 0, 1].map((t): [number, number] => [b.x + front.x * out - front.z * half * t, b.z + front.z * out + front.x * half * t]) : outline;
    const levels = under.map(([x, z]) => Math.min(heightAt(x, z) ?? Infinity, untouchedHeightAt(x, z) ?? Infinity)).filter(Number.isFinite);
    if (levels.length) floor = Math.max(...levels);
  }
  return { ...b, groundY: floor, plinthM: Math.max(0, floor - Math.min(...drawn)) };
}

/** 正面の模様の1区画（m）。corridorFabricLayer の createFacadeDetailTexture に渡す scaleM と同じ値。 */
const KANBAN_TILE_M = 2.85;
/** 中層RC の壁の窓の段（corridorFabricLayer の "mortar-banded-window" の scaleM）。 */
const RC_TILE_M = 3.05;
/** 木造の店の2階の床の高さ。 */
const MACHIYA_FLOOR_M = 2.9;
/** 1969年の RC の1階の高さ（1階ぶんの店先と、その上の梁）。 */
const RC_GROUND_FLOOR_M = 3.05;

/**
 * 看板建築の正面の仕上げと色（2026-11-02）。1960年代の東京のカラー写真（Wikimedia Commons の
 * Roger W 1967「Tokyo Side Street in 1967」「Kanda-Jinbochō」「Side Street near Chūō-dōri」、
 * 東急フォトミュージアム 品番02088001900）では、正面は塗ったモルタルのほかに、白や淡い色のタイル張り、茶色のレンガ色のタイル張りが
 * 並ぶ。スライドの色かぶりを路面の灰で補正して測ると、塗りは白・クリーム・灰・薄茶・焦茶・暗灰
 * （補正後の彩度は多くが1〜2割以下）。灰ばかりだと暗く見える（作者 2026-11-02「60年代感を出した
 * 色合いで」）ので、当時の塗料に多い淡いクリーム・黄・若草・水色・桃を、写真の明度と彩度の幅に収めて
 * 加えた。weight は店の数の割合。
 */
/**
 * 看板建築の窓の割りの型（createFacadeDetailTexture の "kanban" の列の順）と、店の数の割合。
 * 写真（三軒茶屋（東急フォトミュージアム 品番02088000778）、上通（東急フォトミュージアム 品番02088000788）の左、道玄坂（東急フォトミュージアム 品番02088001900）の左、Tokyo Side Street in 1967、Kanda-Jinbochō）で、
 * 窓の見えない平らな正面（看板を掛ける面。看板は描かないので無地）が店のおよそ3割、残りは窓の数と幅がまちまち。
 */
const KANBAN_WINDOW_LAYOUTS = [
  { name: "wide", weight: 0.22 },
  { name: "pair", weight: 0.22 },
  { name: "tall-three", weight: 0.13 },
  { name: "offset", weight: 0.15 },
  { name: "blank", weight: 0.28 },
];
export const KANBAN_LAYOUT_COUNT = KANBAN_WINDOW_LAYOUTS.length;
const pickWeighted = <T extends { weight: number }>(items: T[], roll: number) => {
  for (let k = 0; k < items.length; k += 1) {
    if (roll < items[k].weight) return k;
    roll -= items[k].weight;
  }
  return items.length - 1;
};

/** 木造の店の正面（TIMBER_FRONTS の番号）。正面の幅に合う絵の中から選ぶ。 */
function pickTimberFront(b: DecodedBuilding, facedWidthM: number) {
  const width = facedWidthM < TIMBER_FRONT_WIDE_FROM_M ? "narrow" : "wide";
  const fitting = TIMBER_FRONTS.map((front, index) => ({ index, weight: front.width === width ? front.weight : 0 })).filter((f) => f.weight > 0);
  const total = fitting.reduce((sum, f) => sum + f.weight, 0);
  return fitting[pickWeighted(fitting, (b.frontRoll ?? rollOf(b, 61)) * total)].index;
}

/**
 * 道に面した面の向き・幅・中心からの距離。矩形の2組の面は入れ替えられない：局所Xに直交する面の幅は depthM で、
 * widthM/2 の所に立つ。片方に決めていたときは、板が壁より広くなり、離れたパネルに見えた。
 * 向きは道への方向でなく面の法線にする（角の家では数十度違い、板が壁に半分埋まった。道玄坂上、2026-10-28）。
 */
function streetFaceOf(b: DecodedBuilding, toStreet: { x: number; z: number }, pitched: boolean) {
  const rad = (b.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const alongX = toStreet.x * hz + toStreet.z * -hx;
  const alongZ = toStreet.x * hx + toStreet.z * hz;
  const onWidthFace = Math.abs(alongX) >= Math.abs(alongZ);
  const sign = Math.sign(onWidthFace ? alongX : alongZ) || 1;
  return {
    face: onWidthFace ? { x: hz * sign, z: -hx * sign } : { x: hx * sign, z: hz * sign },
    faceWidth: (onWidthFace ? b.depthM : b.widthM) * (pitched ? 0.99 : 0.94),
    standOff: (onWidthFace ? b.widthM : b.depthM) / 2,
  };
}

/** RC の階高（m）。写真で読んだ値が無ければ、高さを階の数で割る。 */
const rcStoreyOf = (b: DecodedBuilding, readStoreyM?: number | null) => readStoreyM || b.heightM / Math.max(1, Math.round(b.heightM / RC_TILE_M));

/**
 * 店先の作り（shopFronts1969.ts の列の順）と庇。どれを選ぶかは上の階で決める：
 * タイル張り・レンガ色のタイル張りの正面（clad）は戦後に建てた新しい店が多く、陳列窓やガラス戸、
 * 窓の見えない無地の正面（blank、看板を掛ける面）は商品を道まで出す店やシャッター、窓のある塗りの正面
 * （windowed）はまちまち、木造の店（timber）は格子戸や戸を外した店が多い。写真（三軒茶屋（東急フォトミュージアム 品番02088000778）、上通（東急フォトミュージアム 品番02088000788）、
 * 大橋（東急フォトミュージアム 品番02088000579）、Tokyo Side Street in 1967）で、庇は金属の板・布の日よけ・無しが混ざり、商品を出す店ほど深い。
 * 割合と庇の寸法は写真を見て決めた値で、数えた値ではない。
 */
const SHOPFRONT_STYLES: Array<{
  name: string;
  /** 窓が区画の境をまたぐので、絵の右の区画からは並べ始められない（窓の途中で切れる）。 */
  fromLeftOnly?: boolean;
  weightBy: Record<"clad" | "blank" | "windowed" | "timber", number>;
  awning: { reach: [number, number]; tilt: number; thick: number; colours: number[] };
}> = [
  { name: "glass-doors", weightBy: { clad: 0.35, blank: 0.25, windowed: 0.35, timber: 0.35 },
    awning: { reach: [0.8, 1.2], tilt: 0.12, thick: 0.16, colours: [0x4a463f, 0x3f4a42, 0x5a5048, 0x6a6a66] } },
  { name: "open-front", weightBy: { clad: 0.1, blank: 0.35, windowed: 0.2, timber: 0.25 },
    awning: { reach: [1.3, 1.8], tilt: 0.3, thick: 0.08, colours: [0xb8ad8f, 0x6f7f5e, 0x8a5a48, 0x5e6e80, 0xa89a70] } },
  { name: "show-window", fromLeftOnly: true, weightBy: { clad: 0.4, blank: 0.1, windowed: 0.15, timber: 0 },
    awning: { reach: [0.5, 0.8], tilt: 0.35, thick: 0.06, colours: [0x9a4a3e, 0x3e5a6e, 0xc0b490, 0x4e6a4e] } },
  { name: "shutter", weightBy: { clad: 0.15, blank: 0.2, windowed: 0.15, timber: 0.15 },
    awning: { reach: [0.7, 1.0], tilt: 0.1, thick: 0.14, colours: [0x5a5752, 0x4a463f] } },
  { name: "lattice", weightBy: { clad: 0, blank: 0.1, windowed: 0.15, timber: 0.25 },
    awning: { reach: [0.4, 0.6], tilt: 0.25, thick: 0.12, colours: [0x3a3632, 0x45403a] } },
];
export const SHOPFRONT_STYLE_COUNT = SHOPFRONT_STYLES.length;
export const SHOPFRONT_STYLE_NAMES = SHOPFRONT_STYLES.map(({ name }) => name);

const KANBAN_FRONT_FINISHES: Array<{ finish: "mortar" | "tile" | "brick"; weight: number; colours: number[] }> = [
  // 塗り：白・クリーム・淡黄・若草・水色・桃・灰（3色）・薄茶・灰茶・焦茶・暗灰。灰を3色にしたのは 2026-12-24
  // （沿線の写真で読めた看板建築は、灰の塗りが明るい塗りより多い）。
  { finish: "mortar", weight: 0.58, colours: [0xe2dccd, 0xe4d7b4, 0xe3d6a4, 0xc4d0b2, 0xb9c9cc, 0xdfc6b6, 0xb8b2a6, 0xa39e87, 0x8f8a80, 0xb19c84, 0x746b64, 0x5e5049, 0x4f4f50] },
  // 小口・二丁掛のタイル：白・クリーム・淡い緑・淡い青灰。
  { finish: "tile", weight: 0.24, colours: [0xe6e3da, 0xdccfaf, 0xb9c8b2, 0xb0bec4] },
  // レンガ色のタイル：赤茶・茶・焦茶。
  // 2026-11-02 作者「レンガが明るすぎる」：写真のレンガ色の正面（Tokyo Side Street in 1967 の奥、神保町の
  // 焦茶 #5d4f48）に合わせて暗く、彩度も下げた。
  { finish: "brick", weight: 0.18, colours: [0x7a4f3e, 0x6c5244, 0x56423a] },
];

/**
 * 1軒の正面の仕上げ・窓の割り・店先の作りと寸法。1階の作りと庇は、その家の上の階から決める
 * （2026-11-02 作者「1階は2階や3階に依存して決まるはず」）。
 */
function shopOf(b: DecodedBuilding, type: BuildingType, faceWidth: number, options: BuildingFabricOptions) {
  const rc = type.id.startsWith("rc-");
  const kanban = type.id === "kanban-2f";
  const pitched = type.roofForm === "gabled" || type.roofForm === "hipped";
  // 仕上げ：看板建築は KANBAN_FRONT_FINISHES の割合。
  const fixed = kanban ? options.frontOf?.(b.x, b.z) ?? null : null;
  let finish: (typeof KANBAN_FRONT_FINISHES)[number] = KANBAN_FRONT_FINISHES[0];
  if (fixed) {
    const named = KANBAN_FRONT_FINISHES.find((f) => f.finish === fixed.finish);
    if (!named) throw new Error(`正面の指定「${fixed.finish}」が無い`);
    finish = named;
  } else if (kanban) {
    finish = KANBAN_FRONT_FINISHES[pickWeighted(KANBAN_FRONT_FINISHES, rollOf(b, 11))];
  }
  /** 看板建築の2階の窓の割り。 */
  const windows = fixed ? indexByName(KANBAN_WINDOW_LAYOUTS, fixed.windows) : kanban ? pickWeighted(KANBAN_WINDOW_LAYOUTS, rollOf(b, 14)) : 0;
  const context = rc ? "clad" : !kanban ? "timber" : finish.finish !== "mortar" ? "clad" : KANBAN_WINDOW_LAYOUTS[windows].name === "blank" ? "blank" : "windowed";
  const style = fixed ? indexByName(SHOPFRONT_STYLES, fixed.shopfront) : pickWeighted(SHOPFRONT_STYLES.map((st) => ({ weight: st.weightBy[context] })), rollOf(b, 17));
  // Ground floor is the shop opening, everything above it the board. Real
  // shopfronts of the period run about a storey; keeping the opening near
  // 2 m stops it swallowing a two-storey frontage.
  // 看板建築の店先の高さは店ごとに2.1〜2.5 m（東急フォトミュージアム 品番02088000778・02088000788で、庇の高さが店ごとに違う）。
  const openingH = Math.min(rc ? RC_GROUND_FLOOR_M - 0.3 : kanban ? 2.1 + rollOf(b, 15) * 0.4 : 2.1, pitched && b.heightM < 4 ? PITCHED.shop1fM : b.heightM * 0.34);
  // 看板建築の上の階：店先の帯（0.45 m）から屋根までに階を整数個入れ、屋根の高さが階の境になるようにする
  // （店先の上端から2.85 m ずつ並べていたときは、屋根より上の立ち上がりに上の階の窓の下半分が切れて出た）。
  // 階高は2.6〜3.6 m で、店ごとに違う。
  const availableM = Math.max(0.5, b.heightM - openingH - 0.45);
  const storeys = Math.max(1, Math.round(availableM / KANBAN_TILE_M));
  const storeyM = rc ? rcStoreyOf(b, options.storeyHeightOf?.(b.x, b.z)) : kanban ? Math.min(3.6, Math.max(2.6, availableM / storeys)) : MACHIYA_FLOOR_M;
  // 店先の区画の数を、上の階の窓の区画の数に合わせる（2026-11-02 作者「1階と2階がズレてると変」）。窓の絵は階高と
  // 同じ幅で並ぶので、その数（階高から決まる）の倍数にする。倍にするのは、1区画が絵の形（幅2.9 m・高さ2.1 m）より
  // ずっと広くなる店で、そのままでは戸1枚が1.4 m に間延びする。上の階を見ずに一律の幅で数えていたときは、
  // ビルの半分で、上と下の数が合わなかった（2026-12-25）。店先は両脇の柱の分だけ正面より狭いので、境の線はその分ずれる。
  // 木造の店の2階は1軒に1枚の絵で、そろえる割りが無い。
  const upperBays = rc || kanban ? Math.max(1, Math.round(faceWidth / storeyM)) : 1;
  const bays = upperBays * Math.max(1, Math.round((faceWidth / upperBays) * (SHOP_FRONT_TILE_M / (MACHIYA_FLOOR_M * openingH))));
  return { fixed, finish, windows, style, openingH, storeys, storeyM, bays };
}

/** 1階に店先を付ける型。 */
const hasShopFront = (type: BuildingType) => type.id.startsWith("rc-") || type.id === "kanban-2f" || type.id === "timber-2f" || type.id === "timber-1f";

/** 店先ごとの見え方（arrangeShopViews）。型をまたいで隣を見るので、型ごとの組み立ての前にまとめて決める。 */
function shopViewsOf(buildings: readonly DecodedBuilding[], types: readonly BuildingType[], options: BuildingFabricOptions) {
  const shops = buildings.flatMap((b) => {
    const type = types[b.typeIndex];
    if (!b.front || !hasShopFront(type)) return [];
    const { face, faceWidth, standOff } = streetFaceOf(b, b.front, type.roofForm === "gabled" || type.roofForm === "hipped");
    const { style, bays } = shopOf(b, type, faceWidth, options);
    return [{ b, face: {
      x: b.x + face.x * standOff,
      z: b.z + face.z * standOff,
      right: { x: face.z, z: -face.x },
      widthM: faceWidth,
      style,
      bays,
      canStartRight: !SHOPFRONT_STYLES[style].fromLeftOnly,
      mirrorRoll: rollOf(b, 23),
      leadRoll: rollOf(b, 24),
    } }];
  });
  const views = arrangeShopViews(shops.map(({ face }) => face));
  return new Map<DecodedBuilding, ShopView>(shops.map(({ b }, k) => [b, views[k]]));
}

export function buildBuildingMeshes(
  pkg: BuildingPackage,
  heightAt: (x: number, z: number) => number | null,
  materialFor: (type: BuildingType, part: "body" | "roof") => THREE.Material,
  options: BuildingFabricOptions = {},
): THREE.Object3D[] {
  const decoded = decodeBuildings(pkg).map((b) => {
    const from = options.movedFrom?.(b.x, b.z);
    return from ? { ...b, look: { x: from[0], z: from[1] } } : b;
  });
  const buildings = splitShopFrontages(decoded, pkg, options.keepWhole)
    .map((b) => groundBuilding(b, heightAt, options.untouchedHeightAt, options.keepWhole?.(b.x, b.z)));
  const shopViews = options.shopfrontMaterial ? shopViewsOf(buildings, pkg.types, options) : null;
  const out: THREE.Object3D[] = [];
  const matrix = new THREE.Matrix4();
  const basis = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  // 袖看板・屋上看板は描かない（作者 2026-11-01「意図があるもの以外は一回消したい、無いものを創作するのは
  // 危険」）。どの店に何の看板が付くかを乱数で決めることになり、考証も権利も確かめられないため。看板は、
  // 写真で位置と大きさを当てたものを1枚ずつ、場所の側（sites/）で置く（道玄坂商店の看板など）。
  pkg.types.forEach((type, index) => {
    const members = buildings.filter((b) => b.typeIndex === index);
    if (!members.length) return;
    const bodyMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), materialFor(type, "body"), members.length);
    bodyMesh.name = `traced-buildings-${type.id}-body`;
    // Per-building phase for the facade tile: (u phase, base world Y, tile
    // scale multiplier). The wall detail is projected in WORLD space, so
    // without this every building in a row samples the same tile at the same
    // phase and the street prints as one continuous sheet of windows - which
    // is exactly what the 2026-09-04 review reported. The base Y lets the
    // shader put the tile's first storey band on THIS building's own ground
    // instead of on an absolute height shared by the corridor.
    const phase = new Float32Array(members.length * 3);
    bodyMesh.geometry.setAttribute("instanceDetailPhase", new THREE.InstancedBufferAttribute(phase, 3));
    // 壁の幅（width＝局所Xの長さ、depth＝局所Zの長さ）。壁の模様をその壁の座標で並べ、
    // 窓が壁の角をまたがないようにする（applySurfaceDetail、2026-10-30）。
    const wallSize = new Float32Array(members.length * 3);
    bodyMesh.geometry.setAttribute("instanceWallSize", new THREE.InstancedBufferAttribute(wallSize, 3));
    const partsPerBuilding = new Map<THREE.InstancedMesh, number>();
    const pitched = type.roofForm === "gabled" || type.roofForm === "hipped";
    const roofGeometry = parapetRoofGeometry(type.roofForm);
    /** 1棟に `perBuilding` 個までの部品。器の大きさはこの数から取る（instancedReuse.ts）。 */
    const part = (geometry: THREE.BufferGeometry, material: THREE.Material, perBuilding: number, name: string) => {
      const mesh = new THREE.InstancedMesh(geometry, material, members.length * perBuilding);
      partsPerBuilding.set(mesh, perBuilding);
      mesh.name = `traced-buildings-${type.id}-${name}`;
      mesh.count = 0;
      return mesh;
    };
    const roofMaterial = materialFor(type, "roof");
    const roofPart = (geometry: THREE.BufferGeometry, perBuilding: number, name: string) => {
      const mesh = part(geometry, roofMaterial, perBuilding, name);
      geometry.setAttribute("instanceRoof", new THREE.InstancedBufferAttribute(new Float32Array(members.length * perBuilding * 3), 3));
      return mesh;
    };
    const panelMesh = pitched ? roofPart(roofPanelGeometry(), 3, "roof-panels") : null;
    const hipEndMesh = pitched && type.roofForm === "hipped" ? roofPart(hipGeometry("end"), 2, "roof-hip-ends") : null;
    const hipMidMesh = pitched && type.roofForm === "hipped" ? roofPart(hipGeometry("middle"), 1, "roof-hip-middle") : null;
    const gableMesh = pitched && type.roofForm === "gabled" && options.gableWallMaterial ? part(gableWallGeometry(), options.gableWallMaterial, 2, "gable") : null;
    const plasterGableMesh = gableMesh && options.gablePlasterMaterial ? part(gableWallGeometry(), options.gablePlasterMaterial, 2, "gable-front") : null;
    const add = (mesh: THREE.InstancedMesh, m: THREE.Matrix4) => {
      mesh.setMatrixAt(mesh.count, m);
      mesh.count += 1;
      return mesh.count - 1;
    };
    const roofMesh = roofGeometry
      ? new THREE.InstancedMesh(roofGeometry, materialFor(type, "roof"), members.length)
      : null;
    if (roofMesh) roofMesh.name = `traced-buildings-${type.id}-roof`;

    // A: every building of a type was drawn in exactly the same flat colour,
    // which is most of why a street of them read as one box repeated. The one
    // colour photograph of this corridor (東急フォトミュージアム 品番02088001900)
    // shows walls clustering around cream, off-white and pale grey with the
    // occasional dark grey-brown — close together, but not identical. Vary
    // each instance deterministically from its own position so the variation
    // is stable across loads and reviewable.
    const tint = new THREE.Color();
    const baseColour = (materialFor(type, "body") as THREE.MeshStandardMaterial).color?.clone()
      ?? new THREE.Color(0xa39a8b);

    // B: the street face.
    //
    // In the photographs the low shop buildings are not walls with a window
    // grid: below is a glazed shop opening, above it a flat front - the
    // fire-resistant cladding of a 看板建築 or the plastered upper storey of a
    // timber shop. So the street face gets that front and an opening, which is
    // also what makes the size of a building readable: a blank box gives the
    // eye nothing to judge scale against.
    const rcType = type.id.startsWith("rc-");
    const rcFronts = rcType && Boolean(options.rcFrontMaterial);
    const shopTypes = hasShopFront(type);
    // 正面の壁：看板建築はモルタル塗りの正面、木造の店は漆喰の2階の正面（2026-11-01）。
    const boardMaterial = type.id === "kanban-2f"
      ? options.boardMaterial
      : type.id === "timber-2f" ? options.timberBoardMaterial : rcFronts ? options.rcFrontMaterial : undefined;
    // 正面と笠木。RC はそのほかに、ピロティの1階の壁と柱。
    const frontParts = rcFronts ? 10 : type.id === "kanban-2f" ? 2 : 1;
    const boardMesh = boardMaterial
      ? new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), boardMaterial, members.length * frontParts)
      : null;
    if (boardMesh) partsPerBuilding.set(boardMesh, frontParts);
    const shopfrontMesh = options.shopfrontMaterial && shopTypes
      ? new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), options.shopfrontMaterial, members.length)
      : null;
    // 庇：店先の上に、歩道へ張り出す金属の板（1.0 m。写真の1階はどこも庇の下が店先）。
    const awningMesh = options.awningMaterial && shopTypes
      ? new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), options.awningMaterial, members.length * 2)
      : null;
    // 縞の色と数（applyAwningStripeNodes）。
    if (awningMesh) partsPerBuilding.set(awningMesh, 2);
    const stripe = awningMesh ? new Float32Array(awningMesh.count * 4) : null;
    if (awningMesh && stripe) awningMesh.geometry.setAttribute("instanceStripe", new THREE.InstancedBufferAttribute(stripe, 4));
    let awningSlot = 0;
    if (awningMesh) awningMesh.name = `traced-buildings-${type.id}-awning`;
    if (boardMesh) boardMesh.name = `traced-buildings-${type.id}-front`;
    // 看板建築のタイル張り・レンガ色のタイル張りの正面。材質が違うので、仕上げごとに別の InstancedMesh。
    const finishMesh = (material: THREE.Material | undefined, name: string) => {
      if (type.id !== "kanban-2f" || !material) return null;
      // 正面と笠木で、1軒に2つ。
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, members.length * 2);
      partsPerBuilding.set(mesh, 2);
      mesh.name = `traced-buildings-${type.id}-front-${name}`;
      return mesh;
    };
    const tileMesh = finishMesh(options.tileFrontMaterial, "tile");
    const brickMesh = finishMesh(options.brickFrontMaterial, "brick");
    if (shopfrontMesh) shopfrontMesh.name = `traced-buildings-${type.id}-shopfront`;
    // 看板の板と店先にも、壁と同じく壁の座標で模様を貼るための属性（窓・看板の帯・ガラス戸が
    // 板の幅に整数個入る。applySurfaceDetail、2026-10-30）。
    const faceAttributes = (mesh: THREE.InstancedMesh | null) => {
      if (!mesh) return null;
      const phaseAttr = new Float32Array(mesh.count * 3);
      const sizeAttr = new Float32Array(mesh.count * 3);
      mesh.geometry.setAttribute("instanceDetailPhase", new THREE.InstancedBufferAttribute(phaseAttr, 3));
      mesh.geometry.setAttribute("instanceWallSize", new THREE.InstancedBufferAttribute(sizeAttr, 3));
      // widthScale：模様を何個並べるかを決めるときだけ幅に掛ける（applySurfaceDetail の instanceWallSize.z）。
      // variant：模様の列（型）の番号（SurfaceDetail の variants）。tileScale：模様の大きさの倍率。
      return (slot: number, baseY: number, width: number, widthScale = 1, variant = 0, tileScale = 1) => {
        phaseAttr[slot * 3] = variant;
        phaseAttr[slot * 3 + 1] = baseY;
        phaseAttr[slot * 3 + 2] = tileScale;
        sizeAttr[slot * 3] = width;
        sizeAttr[slot * 3 + 1] = 0.12;
        sizeAttr[slot * 3 + 2] = widthScale;
      };
    };
    const setShopFace = faceAttributes(shopfrontMesh);
    const setGable = faceAttributes(gableMesh ? Object.assign(gableMesh, { count: members.length * 2 }) : null);
    if (gableMesh) gableMesh.count = 0;
    let faceSlot = 0;
    const fronts = {
      mortar: { mesh: boardMesh, setFace: faceAttributes(boardMesh), slot: 0 },
      tile: { mesh: tileMesh, setFace: faceAttributes(tileMesh), slot: 0 },
      brick: { mesh: brickMesh, setFace: faceAttributes(brickMesh), slot: 0 },
    };

    // D: a dark band under the eaves. Without it the walls meet the roof with
    // no shadow line and the building reads as a flat card standing on the
    // ground rather than as a solid with a roof over it.
    const eavesMesh = options.eavesMaterial && type.roofForm !== "flat" && type.roofForm !== "gabled"
      ? new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), options.eavesMaterial, members.length)
      : null;
    if (eavesMesh) eavesMesh.name = `traced-buildings-${type.id}-eaves`;

    members.forEach((b, slot) => {
      const rad = (b.headingDeg * Math.PI) / 180;
      const hx = Math.sin(rad);
      const hz = -Math.cos(rad);
      // Same basis the world assets use: local +Z along the heading, local +X
      // to (h.z, -h.x). Reusing it keeps a traced building square to the street
      // it was traced against.
      basis.makeBasis(
        new THREE.Vector3(hz, 0, -hx),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(hx, 0, hz),
      );
      quaternion.setFromRotationMatrix(basis);
      // The floor and the depth the walls carry on below it: groundBuilding.
      const groundY = b.groundY;
      const facedWidthM = b.front ? (Math.abs(b.front.x * hz - b.front.z * hx) >= Math.abs(b.front.x * hx + b.front.z * hz) ? b.depthM : b.widthM) : 0;
      const piloti = rcFronts && facedWidthM >= RC_PILOTIS.minWidthM && b.heightM >= RC_PILOTIS.minHeightM
        && !options.keepWhole?.(b.x, b.z) && rollOf(b, 62) < RC_PILOTIS.share;
      // ピロティの棟は、壁の箱を1階の天井から始める。
      const bodyFrom = piloti ? RC_GROUND_FLOOR_M : -b.plinthM;
      const bodyHeight = b.heightM - bodyFrom;
      position.set(b.x, groundY + (b.heightM + bodyFrom) / 2, b.z);
      scale.set(b.widthM, bodyHeight, b.depthM);
      matrix.compose(position, quaternion, scale);
      bodyMesh.setMatrixAt(slot, matrix);

      // Value first, then a slight warm/cool shift: plaster and timber of the
      // period vary far more in tone than in hue.
      // Tile phase. The u shift is a full tile of freedom so two neighbours
      // never align; the scale varies by +-6%, which reads as one shop having
      // slightly taller storeys than the next rather than as a mistake.
      phase[slot * 3] = rollOf(b, 21);
      phase[slot * 3 + 1] = groundY;
      const readStoreyM = options.storeyHeightOf?.(b.x, b.z);
      phase[slot * 3 + 2] = readStoreyM ? RC_TILE_M / readStoreyM : 0.94 + rollOf(b, 22) * 0.12;
      wallSize[slot * 3] = b.widthM;
      wallSize[slot * 3 + 1] = b.depthM;
      wallSize[slot * 3 + 2] = 1;

      const value = 0.84 + rollOf(b, 1) * 0.3;
      const warm = (rollOf(b, 2) - 0.5) * 0.05;
      tint.copy(baseColour).multiplyScalar(value);
      tint.r = Math.min(1, Math.max(0, tint.r + warm));
      tint.b = Math.min(1, Math.max(0, tint.b - warm));
      // 棟ごとの色。写真から読んだ色を、位置からの乱数で配る。
      let rcFrontColour = 0xffffff;
      const rcLayout = pickWeighted(RC_LAYOUTS, rollOf(b, 52));
      const rcStoreyM = rcStoreyOf(b, readStoreyM);
      const timberFront = type.id === "timber-2f" && b.front ? pickTimberFront(b, facedWidthM) : -1;
      const rgb = ([r, g, blue]: readonly [number, number, number]) => tint.setRGB(r / 255, g / 255, blue / 255, THREE.SRGBColorSpace);
      if (rcFronts) {
        const group = RC_FRONT_COLOURS[pickWeighted(RC_FRONT_COLOURS, rollOf(b, 51))];
        rcFrontColour = group.colours[Math.floor(rollOf(b, 53) * group.colours.length) % group.colours.length];
        const fronted = Boolean(b.front);
        phase[slot * 3] = !fronted ? rcLayout : rollOf(b, 54) < 0.65 ? RC_BLANK_VARIANT : RC_SMALL_WINDOW_VARIANT;
        phase[slot * 3 + 2] = RC_TILE_M / rcStoreyM;
        // 焦茶・赤茶は正面だけのタイルで、横と裏はモルタル。正面を付けない裏手の棟もモルタルの色。
        const dark = group === RC_FRONT_COLOURS[2];
        tint.set(dark ? MORTAR_SIDE_COLOURS[Math.floor(rollOf(b, 55) * 4)] : rcFrontColour);
        tint.multiplyScalar(0.92 + rollOf(b, 1) * 0.12);
      } else if (type.id === "kanban-2f") {
        const fixed = options.frontOf?.(b.x, b.z);
        if (fixed) tint.set(fixed.sideColorHex);
        else {
          tint.set(MORTAR_SIDE_COLOURS[Math.floor(rollOf(b, 56) * MORTAR_SIDE_COLOURS.length) % MORTAR_SIDE_COLOURS.length]);
          tint.multiplyScalar(0.9 + rollOf(b, 1) * 0.16);
        }
      } else if (pitched) {
        // 横・裏の板壁。正面が板張りの家は、横も同じ板にする。
        const front = TIMBER_FRONTS[timberFront];
        rgb(front && front.wall !== "plaster" ? front.colour : TIMBER_WALL_COLOURS[pickWeighted(TIMBER_WALL_COLOURS, rollOf(b, 63))].colour);
        tint.multiplyScalar(0.82 + rollOf(b, 1) * 0.36);
      }
      bodyMesh.setColorAt(slot, tint);
      let eavesY = groundY + b.heightM - 0.12;

      if (pitched) {
        // 棟の高さは今までと同じ（階高の較正が、この立ちで総高を合わせている）。軒先だけ、勾配のまま下げる。
        const hipped = type.roofForm === "hipped";
        const turned = hipped && b.widthM > b.depthM;
        const across = turned ? b.depthM : b.widthM;
        const along = turned ? b.widthM : b.depthM;
        const frame = turned ? quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2)) : quaternion;
        const rise = Math.max(0.8, (across / 2) * Math.tan((type.roofPitchDeg * Math.PI) / 180));
        const slope = rise / (across / 2);
        const half = across / 2 + type.eavesOverhangM;
        const wallTop = groundY + b.heightM;
        const { sheet, colour: roofColour } = roofFinish(b.roofTone);
        const roofTint = new THREE.Color().setRGB(...roofColour);
        const roofSeed = rollOf(b, 71);
        /** `alongM` は、模様の横（uv.x）の長さ。瓦と葺き板の幅を、家の大きさによらず揃える。 */
        const addRoof = (mesh: THREE.InstancedMesh, alongM: number) => {
          const k = add(mesh, matrix);
          mesh.setColorAt(k, roofTint);
          (mesh.geometry.getAttribute("instanceRoof") as THREE.InstancedBufferAttribute).setXYZ(k, alongM, sheet ? 1 : 0, roofSeed);
        };
        const place = (x: number, y: number, z: number) => position.set(x, 0, z).applyQuaternion(frame).add(new THREE.Vector3(b.x, y, b.z));
        const turnY = (angle: number) => frame.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle));
        if (hipped) {
          const drop = type.eavesOverhangM * slope;
          const middle = along + type.eavesOverhangM * 2 - half * 2;
          for (const end of [1, -1]) {
            place(0, wallTop - drop, (end * middle) / 2);
            matrix.compose(position, turnY(end > 0 ? 0 : Math.PI), scale.set(half * 2, rise + drop, half));
            addRoof(hipEndMesh!, half * 2);
          }
          if (middle > 0.02) {
            place(0, wallTop - drop, 0);
            matrix.compose(position, frame, scale.set(half * 2, rise + drop, middle));
            addRoof(hipMidMesh!, middle);
            place(0, wallTop + rise + PITCHED.ridgeHighM * 0.3, 0);
            matrix.compose(position, frame, scale.set(PITCHED.ridgeWideM, PITCHED.ridgeHighM, middle));
            addRoof(panelMesh!, middle);
          }
          eavesY = wallTop - drop - PITCHED.thickM / 2;
        } else {
          const verge = (k: 0 | 1) => (b.joined?.[k] ? 0.03 : PITCHED.vergeM);
          const length = along + verge(0) + verge(1);
          const middleZ = (verge(1) - verge(0)) / 2;
          const angle = Math.atan(slope);
          for (const side of [-1, 1]) {
            // 屋根の面の下面が壁の上端を通る。上へ厚みの半分だけ出す。
            place((side * half) / 2, wallTop + rise - (slope * half) / 2 + PITCHED.thickM / 2 / Math.cos(angle), middleZ);
            const tilt = turnY(side < 0 ? 0 : Math.PI).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle));
            matrix.compose(position, tilt, scale.set(half / Math.cos(angle), PITCHED.thickM, length));
            addRoof(panelMesh!, length);
          }
          place(0, wallTop + rise + PITCHED.thickM + PITCHED.ridgeHighM * 0.25, middleZ);
          matrix.compose(position, frame, scale.set(PITCHED.ridgeWideM, PITCHED.ridgeHighM, length));
          addRoof(panelMesh!, length);
          const facing = b.front;
          const alongZ = facing ? facing.x * hx + facing.z * hz : 0;
          const alongX = facing ? facing.x * hz - facing.z * hx : 0;
          for (const end of [1, -1]) {
            const toStreet = Boolean(facing) && Math.abs(alongZ) > Math.abs(alongX) && Math.sign(alongZ) === end;
            place(0, wallTop, end * (along / 2 + (toStreet ? 0.1 : 0)));
            matrix.compose(position, turnY(end > 0 ? 0 : Math.PI), scale.set(across, rise, 1));
            const front = TIMBER_FRONTS[timberFront];
            if (toStreet && plasterGableMesh && front?.wall === "plaster") {
              const wallTint = tint.clone();
              plasterGableMesh.setColorAt(add(plasterGableMesh, matrix), rgb(front.colour));
              tint.copy(wallTint);
            } else if (gableMesh) {
              const k = add(gableMesh, matrix);
              setGable?.(k, wallTop, across, 1, rollOf(b, 21));
              gableMesh.setColorAt(k, tint);
            }
          }
        }
        // 2階の窓の高さを、道に面した正面と横で揃える。
        phase[slot * 3 + 2] = 1;
      }

      if (roofMesh) {
        const rise = Math.max(0.35, type.parapetHeightM || 0.6);
        const spread = 0.25;
        position.set(b.x, groundY + b.heightM, b.z);
        scale.set(b.widthM + spread, rise, b.depthM + spread);
        if (type.id === "kanban-2f") {
          // 看板建築の屋根は、立ち上げた正面の後ろに隠れる（2026-11-02 作者「正面の上の暗い帯」）。屋根の板を
          // 屋根の高さより上に出し、壁より外へ張り出していたので、どの店の正面の上にも同じ暗い帯が載って
          // 見えた。屋根の高さで止め、張り出さない。正面の上端には笠木を置く（下の front の笠木）。
          position.set(b.x, groundY + b.heightM - 0.2, b.z);
          scale.set(b.widthM, 0.4, b.depthM);
        }
        matrix.compose(position, quaternion, scale);
        roofMesh.setMatrixAt(slot, matrix);
      }

      const facingForFace = b.front;
      if (facingForFace && (boardMesh || shopfrontMesh || awningMesh)) {
        const { face, faceWidth, standOff } = streetFaceOf(b, facingForFace, pitched);

        const bx = new THREE.Vector3(face.z, 0, -face.x);
        const by = new THREE.Vector3(0, 1, 0);
        const bz = new THREE.Vector3(face.x, 0, face.z);
        const faceQuat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(bx, by, bz));

        const { fixed, finish, windows, style: shopStyle, openingH, storeys, storeyM, bays } = shopOf(b, type, faceWidth, options);
        const kanbanFront = type.id === "kanban-2f";
        const slabFront = kanbanFront || rcFronts;
        // 看板建築の正面は軒を出さずに屋根より上まで立ち上がり、後ろの屋根を隠す（Sassy 0113の左、東急フォトミュージアム 品番02088000788）。
        // 木造の店の2階の正面は軒の下まで。
        // 立ち上がりは店ごとに0.3〜0.7 m（それより高いと、上の階の窓の下端が立ち上がりに出る）。
        const riseM = rcFronts ? type.parapetHeightM || 0.7 : kanbanFront ? 0.3 + rollOf(b, 16) * 0.4 : -0.15;
        // 看板建築の正面は地面まで下ろし、店先の両脇の柱と上の帯を正面と同じ仕上げにする（2026-11-02
        // 作者「1階だけ色が違って変」。写真では、1階の店先は正面の仕上げに縁取られた暗い開口）。
        const frontBottom = piloti ? RC_GROUND_FLOOR_M : slabFront ? 0 : pitched ? openingH + 0.12 : openingH;
        const boardH = Math.max(0.5, b.heightM - openingH - 0.35 + riseM + 0.35) + (openingH - frontBottom);
        const front = fronts[finish.finish].mesh ? fronts[finish.finish] : fronts.mortar;
        const layout = kanbanFront ? windows : rcFronts ? rcLayout : Math.max(0, timberFront);
        const style = SHOPFRONT_STYLES[shopStyle];
        if (front.mesh && !(pitched && b.heightM < 4)) {
          const frontSlot = front.slot;
          front.slot += 1;
          position.set(
            b.x + face.x * (standOff + 0.06),
            groundY + frontBottom + boardH / 2,
            b.z + face.z * (standOff + 0.06),
          );
          scale.set(faceWidth, boardH, 0.12);
          matrix.compose(position, faceQuat, scale);
          front.mesh.setMatrixAt(frontSlot, matrix);
          // 模様（階ごとの窓）の基準の高さと階高（shopOf の storeyM）。その下の模様（下の階の窓）は店先の陰に隠れる。
          // 木造の店は店先の上端から2.9 m ずつ。
          let patternBase = groundY + openingH;
          let tileScale = 1;
          let widthScale = 1;
          if (pitched) {
            // 1軒に1枚。下は庇の上、上は軒の下に合わせる（軒の高さの違いで1割ほど伸び縮みする）。
            patternBase = groundY + MACHIYA_FLOOR_M - TIMBER_FRONT_BELOW_FLOOR_M;
            tileScale = TIMBER_FRONT_TILE_M / (groundY + b.heightM - patternBase);
            widthScale = rollOf(b, 64) < 0.5 ? -0.01 : 0.01; // 負は左右反対
          }
          if (kanbanFront) {
            patternBase = groundY + b.heightM - storeys * storeyM;
            tileScale = KANBAN_TILE_M / storeyM;
          }
          if (rcFronts) {
            patternBase = groundY;
            tileScale = RC_TILE_M / rcStoreyM;
          }
          front.setFace?.(frontSlot, patternBase, faceWidth, widthScale, layout, tileScale);
          // 色：測った sRGB の色をそのまま色にする（以前は線形の値を連続に振っていて、表示では明度の差が
          // 縮み、どの店も同じ灰に見えた）。木造の店の正面は、色を絵が持つ（timberFronts1969.ts）ので、明るさだけ振る。
          if (rcFronts) {
            tint.set(rcFrontColour).multiplyScalar(0.94 + rollOf(b, 12) * 0.1);
          } else if (fixed) {
            tint.set(fixed.wallColorHex);
          } else if (type.id === "kanban-2f") {
            const colours = finish.colours;
            tint.set(colours[Math.min(colours.length - 1, Math.floor(rollOf(b, 13) * colours.length))]);
            tint.multiplyScalar(0.94 + rollOf(b, 12) * 0.12);
          } else {
            tint.setScalar(0.86 + rollOf(b, 12) * 0.24);
          }
          front.mesh.setColorAt(frontSlot, tint);
          if (slabFront) {
            // 笠木：立ち上げた正面の上端に、正面と同じ仕上げの細い帯を前と横へわずかに張り出して載せる
            // （厚さ0.12 m、出0.1 m）。模様は窓も枠も無い所（床から0.35 m）を読ませ、少し明るくする（上を向く面は
            // 空の光を受ける）。正面の高さが店ごとに違うので、屋根の線もこの笠木の高さでばらばらになる。
            const copingSlot = front.slot;
            front.slot += 1;
            const copingY = groundY + frontBottom + boardH + 0.06;
            position.set(
              b.x + face.x * (standOff + 0.08),
              copingY,
              b.z + face.z * (standOff + 0.08),
            );
            scale.set(faceWidth + 0.12, 0.12, 0.28);
            matrix.compose(position, faceQuat, scale);
            front.mesh.setMatrixAt(copingSlot, matrix);
            front.setFace?.(copingSlot, copingY - 0.35, faceWidth + 0.12, 1, rcFronts ? RC_BLANK_VARIANT : layout, 1);
            tint.multiplyScalar(1.06);
            front.mesh.setColorAt(copingSlot, tint);
            if (piloti) {
              // 1階：道の側を setbackM だけ引っ込めた壁と、正面にそろえた柱。
              const put = (outM: number, alongM: number, widthM: number, heightM: number, depthM: number, centreY: number) => {
                const at = front.slot;
                front.slot += 1;
                position.set(b.x + face.x * outM + bx.x * alongM, groundY + centreY, b.z + face.z * outM + bx.z * alongM);
                matrix.compose(position, faceQuat, scale.set(widthM, heightM, depthM));
                front.mesh!.setMatrixAt(at, matrix);
                front.setFace?.(at, groundY, widthM, 1, RC_BLANK_VARIANT, 1);
                front.mesh!.setColorAt(at, tint);
              };
              tint.multiplyScalar(0.9);
              const roomDepth = standOff * 2 - RC_PILOTIS.setbackM;
              put(-RC_PILOTIS.setbackM / 2, 0, faceWidth, RC_GROUND_FLOOR_M + b.plinthM, roomDepth, (RC_GROUND_FLOOR_M - b.plinthM) / 2);
              const bays = Math.min(6, Math.max(2, Math.round(faceWidth / RC_PILOTIS.baySpanM)));
              for (let k = 0; k <= bays; k += 1) {
                const along = (k / bays - 0.5) * (faceWidth - RC_PILOTIS.columnM);
                put(standOff - RC_PILOTIS.columnM / 2, along, RC_PILOTIS.columnM, RC_GROUND_FLOOR_M + b.plinthM, RC_PILOTIS.columnM, (RC_GROUND_FLOOR_M - b.plinthM) / 2);
              }
            }
          }
        }
        // 看板建築の店先は、地面まで下ろした正面の前に置き、両脇に正面の柱を見せる（幅は正面の86%）。
        // 店先の幅は店ごとに正面の80〜94%（両脇の柱の太さが違う）。
        const shopShare = slabFront ? 0.8 + rollOf(b, 18) * 0.14 : 0.96;
        const shopOut = piloti ? 0.05 - RC_PILOTIS.setbackM : slabFront ? 0.15 : 0.05;
        if (shopfrontMesh) {
          position.set(
            b.x + face.x * (standOff + shopOut),
            groundY + openingH / 2,
            b.z + face.z * (standOff + shopOut),
          );
          scale.set(faceWidth * shopShare, openingH, 0.1);
          matrix.compose(position, faceQuat, scale);
          shopfrontMesh.setMatrixAt(faceSlot, matrix);
          // 区画の数は shopOf が決める。倍率は、店先の絵の大きさ（区画1つ＝開口の高さ）で割るとその数になる値で、負は左右反対。
          // 絵の右の区画から並べ始める店は、列の番号に0.5 を足す（applySurfaceDetailNodes の baysPerCell）。
          const view = shopViews?.get(b);
          const widthScale = (bays * openingH) / (faceWidth * shopShare);
          setShopFace?.(faceSlot, groundY, faceWidth * shopShare, view?.mirrored ? -widthScale : widthScale, shopStyle + (view?.startRight ? 0.5 : 0), SHOP_FRONT_TILE_M / openingH);
          // 店ごとの明るさ。木造の店の2階の正面と同じ幅で振る（assumed）。
          shopfrontMesh.setColorAt(faceSlot, tint.setScalar(0.86 + rollOf(b, 25) * 0.24));
        }
        if (awningMesh && !piloti) {
          const reach = style.awning.reach[0] + rollOf(b, 19) * (style.awning.reach[1] - style.awning.reach[0]);
          position.set(
            b.x + face.x * (standOff + reach / 2),
            groundY + openingH + 0.12,
            b.z + face.z * (standOff + reach / 2),
          );
          // 外へ向かってわずかに下げる（雨を落とす勾配）。
          const tilted = faceQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), style.awning.tilt));
          // 厚みは鼻先の幕板（写真で庇の縁が暗い帯に見える）を含めて。
          scale.set(faceWidth * (kanbanFront ? 0.98 : 1), style.awning.thick, reach);
          matrix.compose(position, tilted, scale);
          awningMesh.setMatrixAt(awningSlot, matrix);
          const colours = style.awning.colours;
          if (fixed) tint.set(fixed.awningColorHex);
          else tint.set(colours[Math.min(colours.length - 1, Math.floor(rollOf(b, 20) * colours.length))]);
          // 布の日よけ（商品を出す店・陳列窓）は、一部を太い縞にし、前に0.28 m の垂れを付ける。
          const cloth = style.name === "open-front" || style.name === "show-window";
          const striped = stripe && cloth && (fixed ? fixed.awningStripeHex !== null : rollOf(b, 57) < AWNING_STRIPED_SHARE);
          if (striped) {
            // 1棟ずつ決めた正面（buildings の front）は、書いたときの縞のまま：書いた2色を交互に、1組0.9 m。
            const pair = AWNING_STRIPE_PAIRS[Math.floor(rollOf(b, 58) * AWNING_STRIPE_PAIRS.length) % AWNING_STRIPE_PAIRS.length];
            const band = new THREE.Color(fixed?.awningStripeHex ?? pair[1]);
            if (!fixed) tint.set(pair[0]);
            // 面の色（tint）は後から掛かるので、帯の色は面の色との比で渡す。w の負は、端を帯の途中から始める印。
            const pairs = fixed ? -Math.max(3, Math.round(faceWidth / 0.9)) : awningBandCount(faceWidth) / 2;
            const ratio = [band.r / tint.r, band.g / tint.g, band.b / tint.b, pairs];
            stripe.set(ratio, awningSlot * 4);
            stripe.set(ratio, (awningSlot + 1) * 4);
          }
          awningMesh.setColorAt(awningSlot, tint);
          awningSlot += 1;
          if (stripe && cloth) {
            const drop = 0.28;
            position.set(
              b.x + face.x * (standOff + reach * Math.cos(style.awning.tilt)),
              groundY + openingH + 0.12 - (reach / 2) * Math.sin(style.awning.tilt) - drop / 2,
              b.z + face.z * (standOff + reach * Math.cos(style.awning.tilt)),
            );
            scale.set(faceWidth * (slabFront ? 0.98 : 1), drop, 0.03);
            matrix.compose(position, faceQuat, scale);
            awningMesh.setMatrixAt(awningSlot, matrix);
            awningMesh.setColorAt(awningSlot, tint);
            awningSlot += 1;
          }
        }
        faceSlot += 1;
      }

      if (eavesMesh) {
        // 切妻は軒の板を置かない（屋根の面が厚みを持つ）。寄棟は軒の裏の薄い面だけ。
        position.set(b.x, eavesY, b.z);
        scale.set(b.widthM + type.eavesOverhangM * 2, pitched ? PITCHED.thickM : 0.26, b.depthM + type.eavesOverhangM * 2);
        matrix.compose(position, quaternion, scale);
        eavesMesh.setMatrixAt(slot, matrix);
      }
    });

    for (const front of Object.values(fronts)) if (front.mesh) front.mesh.count = front.slot;
    if (shopfrontMesh) shopfrontMesh.count = faceSlot;
    if (awningMesh) awningMesh.count = awningSlot;
    for (const mesh of [panelMesh, hipEndMesh, hipMidMesh, gableMesh, plasterGableMesh, bodyMesh, roofMesh, eavesMesh, boardMesh, tileMesh, brickMesh, shopfrontMesh, awningMesh]) {
      if (!mesh) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = {
        partClass: "traced-building",
        typeId: type.id,
        count: members.length,
        partsPerBuilding: partsPerBuilding.get(mesh) ?? 1,
        provenance: pkg.provenance,
      };
      out.push(mesh);
    }
  });
  return out;
}

/**
 * Where the traced streets meet the line, as ranges along the route.
 *
 * The kerb and the footway are drawn as one unbroken ribbon down the whole
 * 1.3 km of street running, which closes the mouth of every junction: the
 * corridor has a side street about every 48 m, and not one of them could be
 * entered. A real kerb stops at the junction and starts again on the far side.
 *
 * `routeRefOf` maps a plan position to distance/offset along the line; it is
 * passed in because this module deliberately knows nothing about the route.
 */
export function junctionRangesAlongRoute(
  roads: CorridorRoad[],
  routeRefOf: (x: number, z: number) => { distanceM: number; lateralM: number },
  reachM = 20,
): Array<{ fromM: number; toM: number }> {
  const ranges: Array<{ fromM: number; toM: number }> = [];
  for (const road of roads) {
    let closest: { distanceM: number; lateralM: number } | null = null;
    for (const [x, z] of road.polyline) {
      const ref = routeRefOf(x, z);
      if (Math.abs(ref.lateralM) < reachM && (!closest || Math.abs(ref.lateralM) < Math.abs(closest.lateralM))) {
        closest = ref;
      }
    }
    if (!closest) continue;
    // The mouth is as wide as the street, plus a little for the splay a kerb
    // turns through at a corner.
    const half = Math.max(2.5, road.widthM / 2) + 1.5;
    ranges.push({ fromM: closest.distanceM - half, toM: closest.distanceM + half });
  }
  ranges.sort((a, b) => a.fromM - b.fromM);
  const merged: Array<{ fromM: number; toM: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.fromM <= last.toM) last.toM = Math.max(last.toM, range.toM);
    else merged.push({ ...range });
  }
  return merged;
}

/** The stretches of kerb/footway that survive once the junctions are cut out. */
export function spansBetweenJunctions(
  startM: number,
  endM: number,
  junctions: Array<{ fromM: number; toM: number }>,
): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let cursor = startM;
  for (const junction of junctions) {
    if (junction.toM <= startM || junction.fromM >= endM) continue;
    if (junction.fromM > cursor) spans.push([cursor, Math.min(junction.fromM, endM)]);
    cursor = Math.max(cursor, junction.toM);
  }
  if (cursor < endM) spans.push([cursor, endM]);
  return spans.filter(([a, b]) => b - a > 1.5);
}

// ---------------------------------------------------------------------------
// Modern buildings
//
// The 1969 buildings above are rectangles, so one `InstancedMesh` of a unit box
// draws a whole typology. PLATEAU LOD1 footprints are arbitrary polygons and
// that trick does not transfer: every building is a different shape.
//
// So a tile's buildings are extruded and merged into ONE geometry with two
// material groups - walls and roofs - which is two draw calls per tile however
// many buildings it holds. That is the same move `buildRoadGeometries` already
// makes for streets, for the same reason.
//
// The package ships polygons, not triangles (build-runtime-modern-buildings.mjs
// explains why), so the extrusion happens here. Measured on this corridor: 869
// buildings, 6,211 footprint vertices, ~17k triangles - 0.6% of the triangle
// budget, against a transfer budget the polygon form keeps to 42.6 KB gzip for
// the whole line.

export interface ModernBuildingTileSpec {
  id: number;
  fromM: number;
  toM: number;
  path: string;
  buildingCount: number;
}

export interface ModernBuildingIndex {
  schemaVersion: string;
  id: string;
  frame: string;
  tileLengthM: number;
  corridorHalfWidthM: number;
  attribution: Record<string, unknown>;
  provenance: Record<string, { basis: string; note?: string }>;
  tiles: ModernBuildingTileSpec[];
}

export interface ModernBuildingTile {
  id: string;
  attribution: Record<string, unknown>;
  /** [centroid x cm, centroid z cm, ground elevation 5 cm, height dm, storeys] */
  headers: number[][];
  /** Flat [dx, dz, …] in cm, relative to the centroid. */
  rings: number[][];
  /** 軌道がその中を通る建物の番号（干渉の policy の `portal`）。 */
  portal?: number[];
  /**
   * LOD2でも描く建物の番号と、そのLOD2の棟id（`landmarks/index*.json` の `id`）。
   * LOD1はこの棟も立てておき、LOD2が読み込まれているあいだだけ隠す
   * （`setHiddenLandmarks`）。LOD2は軌道の前後200 mしか読まないので、
   * 最初から外すとその外で建物が形ごと消える。
   */
  lod2Buildings?: number[];
  lod2Ids?: string[];
}

/**
 * LOD2で描く建物の選び方（REF-WRD-LANDMARK-LOD2-SELECTION）。
 *
 * 既定は `all`：帯±120 mでLOD2を持つ建物を足切りなしで全部描く（2026-10-04、
 * 「データのある現代版ビルはテクスチャがほしい」）。重いのは承知の上で、ここから
 * 最適化する。`declared` は従来の宣言（高さ12 m・底面積150 m²以上の27棟）で、
 * 比べるためにツールパネルから切り替えられる（URLの `?lod2=declared`）。
 */
export type ModernLandmarkProfile = "declared" | "all";

export const MODERN_LANDMARK_PROFILES: readonly { id: ModernLandmarkProfile; label: string }[] = Object.freeze([
  { id: "all", label: "全棟" },
  { id: "declared", label: "宣言27棟" },
]);

export function modernLandmarkProfile(): ModernLandmarkProfile {
  if (typeof window === "undefined") return "all";
  return new URLSearchParams(window.location.search).get("lod2") === "declared" ? "declared" : "all";
}

/**
 * 渋谷駅のまわり（`STATION_DISC`、半径 400 m）まで LOD2 で読むか。
 *
 * PC だけ読む（2026-12-13）。帯±120 m の外の 542 棟が加わり、渋谷で持つ写真が
 * 約4倍になる。M2 Max の Chrome で、1コマは約 0.7 ms、GPU のメモリは数百 MB 増える。
 * iPhone・iPad・Android は帯の中だけ（`index-all.json`）のままにする。描画の設定は
 * 読み込みで決めて走行中に替えない、という決まりの中で、機種で変えてよいのは
 * 読み込む範囲だけなので、ここで索引を選ぶ。画面に切り替えは足さない。
 */
export function readsStationDiscLod2(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  maxTouchPoints = typeof navigator === "undefined" ? 0 : navigator.maxTouchPoints ?? 0,
): boolean {
  if (!userAgent) return false;
  // iPadOS は Macintosh を名乗るので、指で触れるかで見分ける（audioRig.ts と同じ）。
  const handheld = /iPad|iPhone|iPod|Android/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  return !handheld;
}

/** 読む LOD2 の索引の名前。宣言・全棟・駅の円まで（PC）の3つから選ぶ。 */
export function modernLandmarkIndexName(): string {
  if (modernLandmarkProfile() === "declared") return "index.json";
  return readsStationDiscLod2() ? "index-station.json" : "index-all.json";
}

export const MODERN_BUILDINGS_BASE_URL = "/tamaden-1969/modern/";

export function loadModernBuildingIndex(baseUrl = MODERN_BUILDINGS_BASE_URL): Promise<ModernBuildingIndex | null> {
  return fetchIndexJson<ModernBuildingIndex>(`${baseUrl}buildings-index.json`);
}

export function loadModernBuildingTile(spec: ModernBuildingTileSpec, baseUrl = MODERN_BUILDINGS_BASE_URL): Promise<ModernBuildingTile | null> {
  return fetchTileJson<ModernBuildingTile>(`${baseUrl}${spec.path}`, { priority: "high" });
}

// ---- ランドマークのLOD2（実写テクスチャつき） ------------------------------
//
// 回廊の建物はLOD1の押し出しで、屋根も形も無い。運転席から270 mにわたって
// 視野を占める建物まで箱のままだと、そこだけ嘘が大きい。対象は
// `REF-WRD-LANDMARK-LOD2-SELECTION` が**面**で宣言したものに限る（軌道中心
// から40 m以内で、PLATEAUにLOD2があるもの全部＝123棟・4.84 MB。editionの
// 初回転送には入れられない）。

export interface ModernLandmarkSpec {
  id: string;
  gmlId: string;
  path: string;
  triangleCount: number;
  geometryGzipBytes: number;
  /** テクスチャの枚数と合計容量。1枚ずつの目録は `textures.json` にある。 */
  textureCount: number;
  textureBytes: number;
  /** 軌道のどこでこの建物が視野を占めるか。読み込みの判断はこれで行う。 */
  routeRangeM: [number, number];
  /** 軌道中心からの横位置 [m]。 */
  lateralM?: number;
  /** 軌道中心から、いちばん近い壁までの横の距離 [m]。 */
  wallM?: number;
  /** 地盤から頂部まで [m]。PLATEAUに欠測があれば null。 */
  heightM?: number | null;
  /** 階高 [m]（実測高 ÷ 地上階数）。属性が欠けるか階数と合わない棟は null。 */
  floorHeightM?: number | null;
  /**
   * 斜面に建つ棟の、下の何階かの床の標高 [m]（足元から昇順、選定台帳の宣言）。
   * 最後の床から上は `floorHeightM` ごと。宣言の無い棟は無い。
   */
  floorLevelsM?: number[] | null;
  /** 軌道が建築限界の内側に入るか。透かすのはこの棟だけ。 */
  portal?: boolean;
  /** 軌道がこの footprint の中を通る長さ [m]。 */
  routeInsideM?: number;
  /** 軌道が本当に中を通るか。裏面だけの殻を足すのはこの棟だけ。 */
  interior?: boolean;
  /** 演出上の理由があって名前で宣言した棟か。 */
  named?: boolean;
}

export interface ModernLandmarkIndex {
  schemaVersion: string;
  id: string;
  selectionId: string;
  /** 面での宣言。読み込みの窓（`approachM`）はここが正本。 */
  area?: {
    lateralHalfWidthM: number;
    approachM: number;
    coveredRouteRangeM: [number, number];
    routeLengthM: number;
    note?: string;
  };
  measured?: Record<string, unknown>;
  landmarks: ModernLandmarkSpec[];
}

export interface ModernLandmarkGroup {
  /** テクスチャのファイル名。テクスチャの無い面は null。 */
  texture: string | null;
  triangleCount: number;
  /** 重心相対のcm。3頂点で1三角形、共有しない。 */
  positions: number[];
  /** 1/4096刻み。positionsと同じ並び。 */
  uvs: number[];
}

export interface ModernLandmarkPackage {
  id: string;
  landmarkId: string;
  gmlId: string;
  /** cm。 */
  centroid: [number, number, number];
  attribution: Record<string, unknown>;
  provenance: Record<string, unknown>;
  /**
   * `uv` は UV の刻み（"1/4096" か、棟ごとの atlas にまとめたあとの "1/65536"）。
   * atlas は最大 4096 px なので、1/4096 では1画素ずれる。
   */
  quantisation?: { position?: string; uv?: string; atlas?: string };
  groups: ModernLandmarkGroup[];
}

/** UV の整数を 0–1 へ戻す割り算の値。宣言が無ければ従来の 1/4096。 */
export function landmarkUvScale(pkg: Pick<ModernLandmarkPackage, "quantisation">): number {
  const match = /^1\/(\d+)$/.exec(pkg.quantisation?.uv ?? "");
  return match ? Number(match[1]) : 4096;
}

/**
 * レビュー用のOSM参照レイヤ。
 *
 * 生成した街を、**元にした現況**と重ねて見るための下敷きである。出荷済みの
 * 街路パッケージ（OSM由来、ODbL 1.0）の中心線をそのまま線で引く——新しい
 * データは取らない。1969年editionでも同じ現況を重ねられるよう、editionが
 * 読んでいるものではなく現代版の un-1969-ised な方を使う。
 *
 * 読むのは**レビューで初めて表示したとき**だけ。走行には要らないものを
 * editionの初回転送へ入れない（転送の予算）。
 */
export interface OsmReferenceRoad {
  id: string;
  polyline: Array<[number, number]>;
  name: string | null;
  ref: string | null;
  osmKind: string;
  layer?: number;
  tunnel?: boolean;
}

export interface OsmReference {
  roads: OsmReferenceRoad[];
  licence: { licenceId: string; attribution: string; url?: string };
}

export async function loadOsmReference(baseUrl = MODERN_BUILDINGS_BASE_URL): Promise<OsmReference | null> {
  const fetchJson = (path: string) => fetch(dataUrl(`${baseUrl}${path}`))
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  const index = await fetchJson("streets-index.json");
  if (!index) return null;
  const parts = await Promise.all([
    fetchJson("streets-base.json"),
    ...index.tiles.map((tile: { path: string }) => fetchJson(tile.path)),
  ]);
  const roads: OsmReferenceRoad[] = [];
  for (const part of parts) {
    if (!part?.roads) continue;
    for (const road of part.roads) roads.push(road as OsmReferenceRoad);
  }
  if (!roads.length) return null;
  return { roads, licence: index.licence };
}

/** 参照線の色分け。道路の格を読み分けられるだけの粗さで足りる。 */
export const OSM_REFERENCE_CLASSES = Object.freeze([
  { id: "motorway", colour: 0xd4705f, kinds: ["motorway", "motorway_link", "trunk", "trunk_link"] },
  { id: "primary", colour: 0xe0a86a, kinds: ["primary", "primary_link", "secondary"] },
  { id: "tertiary", colour: 0xd8c98a, kinds: ["tertiary", "tertiary_link", "unclassified"] },
  { id: "local", colour: 0x8fa39a, kinds: ["residential", "service", "living_street", "pedestrian"] },
]);

export const MODERN_LANDMARKS_BASE_URL = "/tamaden-1969/modern/landmarks/";

export function loadModernLandmarkIndex(baseUrl = MODERN_LANDMARKS_BASE_URL): Promise<ModernLandmarkIndex | null> {
  return fetchIndexJson<ModernLandmarkIndex>(`${baseUrl}${modernLandmarkIndexName()}`);
}

export function loadModernLandmark(spec: ModernLandmarkSpec, baseUrl = MODERN_LANDMARKS_BASE_URL): Promise<ModernLandmarkPackage | null> {
  // 1棟で数百 KB ある。街のタイルを先に通す。
  return fetchTileJson<ModernLandmarkPackage>(`${baseUrl}${spec.path}`, { priority: "low" });
}

/**
 * ランドマーク1棟のジオメトリ。materialのグループはpackageのグループ順で、
 * 呼ぶ側がテクスチャ名の順に材質を並べる。
 *
 * 位置は重心相対のcmで入っているので、ここでmへ戻して重心を足す。頂点は共有
 * しない——テクスチャの継ぎ目で法線もUVも割れるため、共有しても得が無い。
 */
export function buildModernLandmarkGeometry(pkg: ModernLandmarkPackage): {
  geometry: THREE.BufferGeometry;
  triangleCount: number;
} {
  const [cxCm, cyCm, czCm] = pkg.centroid;
  const cx = cxCm / 100;
  const cy = cyCm / 100;
  const cz = czCm / 100;
  const positions: number[] = [];
  const uvs: number[] = [];
  const geometry = new THREE.BufferGeometry();
  let triangleCount = 0;
  const uvScale = landmarkUvScale(pkg);
  for (const group of pkg.groups) {
    const start = positions.length / 3;
    for (let i = 0; i + 2 < group.positions.length; i += 3) {
      positions.push(group.positions[i] / 100 + cx, group.positions[i + 1] / 100 + cy, group.positions[i + 2] / 100 + cz);
    }
    for (let i = 0; i + 1 < group.uvs.length; i += 2) {
      // PLATEAUのUVは左下原点。three.jsも同じなので、そのまま渡す。
      uvs.push(group.uvs[i] / uvScale, group.uvs[i + 1] / uvScale);
    }
    const count = positions.length / 3 - start;
    geometry.addGroup(start, count, pkg.groups.indexOf(group));
    triangleCount += count / 3;
  }
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, triangleCount };
}

/** Signed area in the XZ plane. Used only to normalise winding. */
function signedAreaXZ(points: Array<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, az] = points[i];
    const [bx, bz] = points[(i + 1) % points.length];
    sum += ax * bz - bx * az;
  }
  return sum / 2;
}

/**
 * One tile's buildings as a single geometry.
 *
 * `groundAt` is the terrain sampler. The package carries PLATEAU's own ground
 * elevation per building, which is the right value, but the terrain mesh is a
 * 10 m grid resampled from the same survey and the two disagree by a few
 * centimetres on a slope. Taking the LOWER of the two and carrying the walls
 * down by `plinthM` below it is what stops a building floating over its own
 * ground on the downhill side - the same problem, and the same fix, as the 1969
 * buildings' plinth.
 */
/**
 * Which facade band a building belongs to, from its own floor height.
 *
 * Every modern wall used to take one detail texture at one world scale, so a
 * three-storey shop and a forty-storey tower got window rows of identical size
 * — which is what read as "全部同じビルの窓". The package already
 * ships `storeysAboveGround`; height ÷ storeys is the floor height, and that is
 * what sets how far apart the window rows actually are.
 *
 * Three bands rather than a continuous value because the scale lives in a
 * material uniform: a band is a material, and four materials over a tile is
 * four draw calls instead of two, which at 7 tiles is 28 - still nothing
 * against the 2,000 budget.
 */
export const MODERN_FACADE_BANDS = Object.freeze([
  { id: "low", floorHeightM: 2.9, maxFloorHeightM: 3.2 },
  { id: "mid", floorHeightM: 3.6, maxFloorHeightM: 4.2 },
  { id: "tall", floorHeightM: 4.6, maxFloorHeightM: Infinity },
]);
/** Declared: used when PLATEAU has no storey count for a building. */
export const MODERN_DEFAULT_FLOOR_HEIGHT_M = 3.3;

/**
 * 実測した外壁色の分位表。暗いほうから明るいほうへ並んでいる。
 *
 * 値はsRGBである。頂点色はlinearで解釈されるので、`THREE.SRGBColorSpace` を
 * 指定して変換する——指定を忘れると同じ数字が2倍近く明るく出て、実際そうなって
 * いた（明度0.86の灰色を直に入れていたので街が白ばかりだった）。
 */
export const MODERN_FACADE_PALETTE: readonly (readonly [number, number, number])[] =
  modernSurfaceTone.facade.palette.map((entry) => entry.rgb as [number, number, number]);

/**
 * 高架の面種ごとの実測色（sRGB）。面に貼られている画素だけを面積で重みづけた
 * `rolesAsMapped` を使う（2026-10-07）。画像の全画素の平均（`roles`）は
 * アトラスの余白を含んで3割暗く、写真の桁の隣に並べると高架がそこで終わって
 * 見えた。`rolesAsMapped` に無い面種だけ `roles` へ戻る。
 */
export const MODERN_ELEVATED_ROLE_TONE: Readonly<Record<string, readonly [number, number, number]>> =
  Object.fromEntries(Object.entries({ ...modernSurfaceTone.elevated.roles, ...modernSurfaceTone.elevated.rolesAsMapped.roles })
    .map(([role, entry]) => [role, (entry as { rgb: number[] }).rgb as [number, number, number]]));

/**
 * 外挿した首都高の桁の色（sRGB）。外挿した区間は首都高3号線と、そのJCTの続き
 * なので、全構造物の平均（ランプ・歩道橋を含む）ではなく3号線の構造物そのもの
 * の、写真が貼られた所の実測に揃える。写真の面積が小さい面種（桁下面は9 m²）
 * は全体の値へ戻す。
 */
const DERIVED_DECK_SOURCE_NAME = "首都高速3号渋谷線";
const DERIVED_DECK_MIN_AREA_M2 = 1000;
export const MODERN_DERIVED_DECK_TONE: Readonly<Record<string, readonly [number, number, number]>> = (() => {
  const byStructure = Object.values(modernSurfaceTone.elevated.rolesAsMapped.byStructure ?? {}) as Array<{ name: string; roles: Record<string, { rgb: number[]; texturedAreaM2: number }> }>;
  const own = byStructure.find((structure) => structure.name === DERIVED_DECK_SOURCE_NAME)?.roles ?? {};
  const tone: Record<string, readonly [number, number, number]> = { ...MODERN_ELEVATED_ROLE_TONE };
  for (const [role, entry] of Object.entries(own)) {
    if (entry.texturedAreaM2 >= DERIVED_DECK_MIN_AREA_M2) tone[role] = entry.rgb as [number, number, number];
  }
  return Object.freeze(tone);
})();

export function modernFacadeBand(heightM: number, storeys: number): number {
  const floorHeightM = storeys > 0 ? heightM / storeys : MODERN_DEFAULT_FLOOR_HEIGHT_M;
  return MODERN_FACADE_BANDS.findIndex((band) => floorHeightM < band.maxFloorHeightM);
}

export function buildModernBuildingGeometry(
  tile: ModernBuildingTile,
  groundAt: (x: number, z: number) => number | null,
  plinthM = 1.2,
): {
  geometry: THREE.BufferGeometry;
  buildingCount: number;
  /** LOD2でも描く棟のid。`setHiddenLandmarks` に渡すもの。 */
  landmarkIds: string[];
  /** LOD2が立っている棟を隠す。indexを組み直すので、影やAOにも残らない。 */
  setHiddenLandmarks: (hidden: ReadonlySet<string>) => void;
  triangleCount: number;
  bandCounts: number[];
  portalCount: number;
} {
  const positions: number[] = [];
  const colours: number[] = [];
  const bandIndices: number[][] = MODERN_FACADE_BANDS.map(() => []);
  const bandCounts = MODERN_FACADE_BANDS.map(() => 0);
  const roofIndices: number[] = [];
  // 軌道がその中を通る建物（`portal`）は別の材質へ回す。半透明にするのは
  // ここだけで、ふつうの建物は不透明のまま——並び替えの手間も、透けて見える
  // 気持ち悪さも、実際にすり抜ける数棟に限る。
  const portalSet = new Set(tile.portal ?? []);
  const portalIndices: number[] = [];
  const colour = new THREE.Color();
  // LOD2でも描く棟。三角形の範囲を覚えておき、LOD2が立っているあいだ外す。
  const lod2IdOf = new Map<number, string>();
  (tile.lod2Buildings ?? []).forEach((building, i) => {
    const id = tile.lod2Ids?.[i];
    if (id) lod2IdOf.set(building, id);
  });
  const indexLists = [...bandIndices, roofIndices, portalIndices];
  const lod2Ranges = new Map<string, Array<[number, number, number]>>();

  for (let b = 0; b < tile.headers.length; b += 1) {
    const lod2Id = lod2IdOf.get(b);
    const starts = lod2Id ? indexLists.map((list) => list.length) : null;
    buildOne(b);
    if (lod2Id && starts) {
      const ranges = indexLists
        .map((list, i): [number, number, number] => [i, starts[i], list.length])
        .filter(([, start, end]) => end > start);
      if (ranges.length) lod2Ranges.set(lod2Id, ranges);
    }
  }

  function buildOne(b: number) {
    const [xCm, zCm, ground5Cm, heightDm, storeys] = tile.headers[b];
    const flat = tile.rings[b];
    if (!flat || flat.length < 6) return;
    const cx = xCm / 100;
    const cz = zCm / 100;
    const heightM = heightDm / 10;

    const outline: Array<[number, number]> = [];
    for (let i = 0; i + 1 < flat.length; i += 2) outline.push([cx + flat[i] / 100, cz + flat[i + 1] / 100]);
    if (outline.length < 3) return;
    // Winding, measured rather than reasoned about.
    //
    // The runtime frame is +X east, +Y up, +Z SOUTH. A ring whose 2D signed
    // area on (x, z) is POSITIVE is counter-clockwise in the ordinary maths
    // sense, but that plane is being viewed from +Y looking down, which mirrors
    // it - so positive area means clockwise from above, and the wall quads
    // below then face inward. Checked on tile 0 by offsetting each wall's
    // midpoint along its own normal and testing it against the footprint:
    // positive area gave 916 of 916 walls facing INWARD, negative gave 916 of
    // 916 facing outward. Hence negative.
    //
    // This is what "面がない" was: every modern building was inside-out, so
    // from outside the town was invisible and from inside one could see the
    // backs of its own walls.
    if (signedAreaXZ(outline) > 0) outline.reverse();

    const packagedGround = ground5Cm / 20;
    const sampled = groundAt(cx, cz);
    const baseY = sampled === null ? packagedGround : Math.min(packagedGround, sampled);
    const topY = packagedGround + heightM;
    const bottomY = baseY - plinthM;

    // 色は実測から選ぶ（`REF-WRD-MODERN-SURFACE-TONE`）。同じ決定的jitterで
    // 分位表から1色を引くので、街並みが1色の繰り返しにならず、しかも**同じ
    // 画面に並ぶLOD2の実写テクスチャと同じ明るさ**になる。
    //
    // 以前は明度0.86の灰色を振っていた。出典が無いうえ、頂点色はlinearなので
    // 画面ではsRGB 0.94相当——ほとんど白で、実写テクスチャの建物と並ぶと
    // 別の街に見えた。
    const tone = MODERN_FACADE_PALETTE[
      Math.min(MODERN_FACADE_PALETTE.length - 1,
        Math.floor(jitter(cx, cz, 11) * MODERN_FACADE_PALETTE.length))
    ];
    // 同じ分位の建物が並んでも単調にならないだけの揺らぎ。実測の分位幅より
    // ずっと小さくしてある。
    const warm = (jitter(cx, cz, 12) - 0.5) * 0.03;

    const isPortal = portalSet.has(b);
    const band = modernFacadeBand(heightM, storeys ?? 0);
    if (!isPortal) bandCounts[band] += 1;
    const wallIndices = isPortal ? portalIndices : bandIndices[band];
    for (let i = 0; i < outline.length; i += 1) {
      const [ax, az] = outline[i];
      const [bx, bz] = outline[(i + 1) % outline.length];
      const base = positions.length / 3;
      positions.push(ax, bottomY, az, bx, bottomY, bz, bx, topY, bz, ax, topY, az);
      // Walls darken slightly toward the ground: at this distance it is what
      // separates a solid from a flat card more than any texture does.
      for (const shade of [0.82, 0.82, 1, 1]) {
        colour.setRGB(
          Math.min(1, Math.max(0, tone[0] * shade + warm)),
          Math.min(1, Math.max(0, tone[1] * shade)),
          Math.min(1, Math.max(0, tone[2] * shade - warm)),
          THREE.SRGBColorSpace,
        );
        colours.push(colour.r, colour.g, colour.b);
      }
      wallIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    // Ear clipping, not a fan: PLATEAU footprints are frequently concave (an L
    // around a lift core, a courtyard edge) and a fan from vertex 0 puts
    // triangles outside the building.
    const contour = outline.map(([x, z]) => new THREE.Vector2(x, z));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const roofBase = positions.length / 3;
    for (const [x, z] of outline) {
      positions.push(x, topY, z);
      // 屋根は壁より少し明るい（上を向いていて汚れが流れる）。
      colour.setRGB(tone[0] * 1.12, tone[1] * 1.12, tone[2] * 1.08, THREE.SRGBColorSpace);
      colours.push(colour.r, colour.g, colour.b);
    }
    const roofTarget = isPortal ? portalIndices : roofIndices;
    for (const [i0, i1, i2] of faces) roofTarget.push(roofBase + i0, roofBase + i2, roofBase + i1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  const wallTotal = bandIndices.reduce((sum, list) => sum + list.length, 0);
  // One group per facade band plus one for the roofs: four draw calls per tile,
  // however many buildings the tile holds. `portal` があるタイルはもう1つ増える。
  // LOD2が立っている棟の範囲はここで抜く。
  //
  // 抜いた残りは、最初に作った index の配列へ前から詰めて書き直す。`setIndex` で新しい
  // 配列に替えると、three.js は古い index の GPU バッファを destroy しない（geometry の
  // dispose のときに、その時点の index しか消さない）。LOD2 が立つたび、年代を替えるたびに
  // 組み直すので、2026-11-07 の計測で1往復あたり約80本・7 MB が残っていた。
  const vertexCount = positions.length / 3;
  const indexCapacity = indexLists.reduce((sum, list) => sum + list.length, 0);
  const indexAttribute = new THREE.BufferAttribute(
    vertexCount > 65535 ? new Uint32Array(indexCapacity) : new Uint16Array(indexCapacity), 1);
  geometry.setIndex(indexAttribute);
  const compose = (hidden: ReadonlySet<string>) => {
    const cut = indexLists.map(() => [] as Array<[number, number]>);
    for (const id of hidden) {
      for (const [list, start, end] of lod2Ranges.get(id) ?? []) cut[list].push([start, end]);
    }
    const kept = indexLists.map((list, i) => {
      if (!cut[i].length) return list;
      const ranges = cut[i].sort((a, b) => a[0] - b[0]);
      const out: number[] = [];
      let at = 0;
      for (const [start, end] of ranges) {
        for (let k = at; k < start; k += 1) out.push(list[k]);
        at = end;
      }
      for (let k = at; k < list.length; k += 1) out.push(list[k]);
      return out;
    });
    const array = indexAttribute.array as Uint16Array | Uint32Array;
    geometry.clearGroups();
    let cursor = 0;
    kept.forEach((list, i) => {
      array.set(list, cursor);
      // 材質の番号：facade band → 屋根 → portal。
      if (list.length) geometry.addGroup(cursor, list.length, i);
      cursor += list.length;
    });
    // 詰めた後ろには前の中身が残る。group が無いときは index 全体を描くので、描く範囲で切る。
    geometry.setDrawRange(0, cursor);
    indexAttribute.needsUpdate = true;
  };
  compose(new Set());
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  keepArrays(geometry, ["index"]); // compose が、描いたあとに書き直す
  return {
    geometry,
    buildingCount: tile.headers.length,
    landmarkIds: [...lod2Ranges.keys()],
    setHiddenLandmarks: (hidden: ReadonlySet<string>) => compose(hidden),
    triangleCount: (wallTotal + roofIndices.length + portalIndices.length) / 3,
    bandCounts,
    portalCount: portalSet.size,
  };
}

// ---------------------------------------------------------------------------
// Elevated structures
//
// The package already carries the decision that matters: every surface knows
// whether it enters the 1969 clearance envelope, measured against
// REF-INT-CLEARANCE-ENVELOPE-1969 when it was built. So there are exactly two
// groups here, and neither is a judgement made at draw time:
//
//   phase 0  the tram passes it - the expressway deck overhead, the piers'
//            upper shafts, the parapets. Drawn solid.
//   phase 1  the tram cannot pass it - the pier shafts standing in the track.
//            Drawn translucent, so the street behind stays visible and the
//            structure is still plainly there.
//
// Fading the deck as well would have been the easy reading of "後世のものだから
// 薄くする", and it would delete the best thing the modern edition has: a 1969
// tram running underneath a 1971 expressway.

export interface ModernElevatedGroup {
  /** 実写テクスチャのファイル名。テクスチャの無い面は null。 */
  texture: string | null;
  /** CityGMLの面種。テクスチャが無いとき、実測した色を引く鍵になる。 */
  role: string;
  /** 1 = 1969年の建築限界へ入る面。半透明で描く。 */
  phase: number;
  triangleCount: number;
  /** 重心相対のcm。3頂点で1三角形、共有しない。 */
  positions: number[];
  /** 1/4096刻み。positionsと同じ並び。テクスチャが無ければ全て0。 */
  uvs: number[];
}

export interface ModernElevatedStructureSpec {
  id: string;
  path: string;
  routeRangeM: [number, number];
  identifiedAs?: { name: string | null; ref: string | null; via: string } | null;
  triangleCount: number;
  phaseTriangleCount: number;
  drawCalls: number;
  textureCount: number;
  textureBytes: number;
  geometryGzipBytes: number;
}

export interface ModernElevatedIndex {
  schemaVersion: string;
  id: string;
  approachM: number;
  clearanceEnvelope: { id: string; halfWidthM: number; heightM: number; note: string };
  coverage: { modelledRangeM: [number, number]; note: string; outOfScopeReason: string; followUp: string };
  measured: Record<string, unknown>;
  attribution: Record<string, unknown>;
  structures: ModernElevatedStructureSpec[];
}

export interface ModernElevatedPackage {
  id: string;
  structureId: string;
  /** cm。 */
  centroid: [number, number, number];
  groups: ModernElevatedGroup[];
}

export const MODERN_ELEVATED_BASE_URL = "/tamaden-1969/modern/elevated/";

export function loadModernElevatedIndex(baseUrl = MODERN_ELEVATED_BASE_URL): Promise<ModernElevatedIndex | null> {
  return fetchIndexJson<ModernElevatedIndex>(`${baseUrl}index.json`);
}

export function loadModernElevatedStructure(
  spec: ModernElevatedStructureSpec,
  baseUrl = MODERN_ELEVATED_BASE_URL,
): Promise<ModernElevatedPackage | null> {
  // 写真と合わせて大きい。街のタイルを先に通す。
  return fetchTileJson<ModernElevatedPackage>(`${baseUrl}${spec.path}`, { priority: "low" });
}

/**
 * 高架1件のジオメトリ。材質のまとまりごとに `addGroup` する。
 *
 * 面は扇で三角形にしてある（出荷側）。橋の面——床版、腹板、高欄、橋脚——は
 * ほぼ例外なく凸の四角形か三角形なので、扇で正確である。材質は両面で描く：
 * 高架の下面は人が下から見上げる面なので、「外側」という概念が無い。
 *
 * テクスチャの無い面は面種ごとの実測色（`REF-WRD-MODERN-SURFACE-TONE`）を
 * 頂点色で持つ。テクスチャのある面は白（＝テクスチャそのまま）にする。
 */
export function buildModernElevatedGeometry(pkg: ModernElevatedPackage): {
  geometry: THREE.BufferGeometry;
  groups: ModernElevatedGroup[];
  triangleCount: number;
  phaseTriangleCount: number;
} {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colours: number[] = [];
  const colour = new THREE.Color();
  const [cx, cy, cz] = pkg.centroid.map((value) => value / 100);
  const fallback = MODERN_ELEVATED_ROLE_TONE.WallSurface ?? [0.29, 0.3, 0.3];
  const geometry = new THREE.BufferGeometry();
  let triangleCount = 0;
  let phaseTriangleCount = 0;

  for (const [index, group] of pkg.groups.entries()) {
    const start = positions.length / 3;
    if (group.texture) {
      colour.setRGB(1, 1, 1);
    } else {
      const tone = MODERN_ELEVATED_ROLE_TONE[group.role] ?? fallback;
      colour.setRGB(tone[0], tone[1], tone[2], THREE.SRGBColorSpace);
    }
    for (let i = 0; i < group.positions.length; i += 3) {
      positions.push(
        cx + group.positions[i] / 100,
        cy + group.positions[i + 1] / 100,
        cz + group.positions[i + 2] / 100,
      );
      colours.push(colour.r, colour.g, colour.b);
    }
    for (let i = 0; i < group.uvs.length; i += 2) {
      uvs.push(group.uvs[i] / 4096, group.uvs[i + 1] / 4096);
    }
    const count = positions.length / 3 - start;
    geometry.addGroup(start, count, index);
    triangleCount += group.triangleCount;
    if (group.phase) phaseTriangleCount += group.triangleCount;
  }

  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, groups: pkg.groups, triangleCount, phaseTriangleCount };
}

// ---------------------------------------------------------------------------
// 現代editionの路面 LOD3（PLATEAU tran LOD3.0）
// ---------------------------------------------------------------------------
//
// `scripts/build-runtime-modern-road-lod3.mjs` が作る。渋谷区の都市再生緊急
// 整備地域にだけある実測の路面で、OSMの中心線から幅で作った帯（上の
// `buildRoadGeometries`）を、覆っている範囲だけ置き換える。
//
// 原データに無いものを2つ足す。どちらも宣言値で、`REF-WRD-MODERN-ROAD-LOD3-
// SURFACE` が根拠と限界を持つ：
//   - 色。LOD3は appearance を持たない。
//   - 縁石。LOD3の歩道と車道は同じ高さで頂点を共有している。

export type RoadLod3Class = "carriageway" | "junction" | "footway" | "island";
export const ROAD_LOD3_CLASSES: readonly RoadLod3Class[] = Object.freeze(["carriageway", "junction", "footway", "island"]);
/** 縁石の高さだけ持ち上げる区分。 */
const ROAD_LOD3_RAISED: ReadonlySet<RoadLod3Class> = new Set(["footway", "island"]);

export interface RoadLod3TileSpec {
  id: number;
  path: string;
  routeRangeM: [number, number];
  triangleCount: number;
  vertexCount: number;
  gzipBytes: number;
}

export interface RoadLod3Cover {
  originX: number;
  originZ: number;
  cellM: number;
  cols: number;
  rows: number;
}

export interface RoadLod3Index {
  id: string;
  attribution: string;
  tileLengthM: number;
  tiles: RoadLod3TileSpec[];
  cover: RoadLod3Cover;
  terrainClamp: { nodes: number[]; nodeCount: number };
}

export interface RoadLod3Tile {
  tile: number;
  routeRangeM: [number, number];
  /** m。`positionsCm` はここからのcm。 */
  originM: [number, number, number];
  /** 3成分ごとに前の頂点との差（cm）。 */
  positionsCm: number[];
  /** 区分ごとの三角形の頂点添字。前の添字との差。 */
  classes: Record<RoadLod3Class, number[]>;
  /** LOD3が覆う2 mセル。[行, 開始列, 長さ] の並び。 */
  coverRuns: number[];
}

export const MODERN_ROAD_LOD3_BASE_URL = "/tamaden-1969/modern/road-lod3/";

export function loadRoadLod3Index(indexUrl = `${MODERN_ROAD_LOD3_BASE_URL}index.json`): Promise<RoadLod3Index | null> {
  return fetchIndexJson<RoadLod3Index>(indexUrl);
}

export function loadRoadLod3Tile(spec: RoadLod3TileSpec, baseUrl = MODERN_ROAD_LOD3_BASE_URL): Promise<RoadLod3Tile | null> {
  return fetchTileJson<RoadLod3Tile>(`${baseUrl}${spec.path}`, { priority: "high" });
}

/** 区分ごとの色（sRGB）。 */
export const ROAD_LOD3_TONE: Readonly<Record<RoadLod3Class | "kerb", readonly [number, number, number]>> =
  Object.freeze(Object.fromEntries(Object.entries(roadLod3Surface.surfaces)
    .map(([key, entry]) => [key, entry.rgb as [number, number, number]])) as Record<RoadLod3Class | "kerb", [number, number, number]>);

/** 歩道・島を持ち上げる高さ [m]（宣言値）。 */
export const ROAD_LOD3_KERB_M: number = roadLod3Surface.kerb.heightM;
/**
 * 路面の外周の裾をどこまで下ろすか [m]。地形は路面の0.25 m下まで下げてあるが、
 * 1つの格子点を下げると周りの10 mまで一緒に下がるので、縁が地形から浮く所が
 * ある（2026-10-07実測、路面−地形は中央値0.4–0.7 m、99%点で2.2 m）。
 */
const ROAD_LOD3_SKIRT_M = 2.5;

/**
 * 地形の格子を、LOD3路面の下へ下げた写しにする。元の格子は変えない——街路や
 * 建物の高さはそちらで測っていて、地面の見た目のためにそれまで動かさない。
 */
export function clampHeightGrid(grid: CorridorHeightGrid, nodes: readonly number[]): CorridorHeightGrid {
  const heightsM = grid.heightsM.slice();
  for (let k = 0; k + 1 < nodes.length; k += 2) {
    const index = nodes[k];
    const current = heightsM[index];
    if (current === null || current === undefined) continue;
    heightsM[index] = Math.min(current, nodes[k + 1] / 100);
  }
  return { ...grid, heightsM };
}

/** 格子点（添字、高さcm の組の並び）を、今より高ければその高さへ上げた写しにする。元の格子は変えない。 */
export function raiseHeightGrid(grid: CorridorHeightGrid, nodes: readonly number[]): CorridorHeightGrid {
  const heightsM = grid.heightsM.slice();
  for (let k = 0; k + 1 < nodes.length; k += 2) {
    const index = nodes[k];
    const current = heightsM[index];
    if (current === null || current === undefined) continue;
    heightsM[index] = Math.max(current, nodes[k + 1] / 100);
  }
  return { ...grid, heightsM };
}

/**
 * 多角形（作品の座標の [x, z]）の中の格子点を、`levelM` より低ければ `levelM` まで上げる。
 * 今の地面（2025年のDEM）が1969年より低い所を、その版の格子だけで埋め戻すのに使う。
 */
export function raiseHeightGridInPolygon(grid: CorridorHeightGrid, polygon: readonly (readonly number[])[], levelM: number): CorridorHeightGrid {
  const xs = polygon.map((p) => p[0]);
  const zs = polygon.map((p) => p[1]);
  const i0 = Math.max(0, Math.ceil((Math.min(...xs) - grid.originX) / grid.stepM));
  const i1 = Math.min(grid.cols - 1, Math.floor((Math.max(...xs) - grid.originX) / grid.stepM));
  const j0 = Math.max(0, Math.ceil((Math.min(...zs) - grid.originZ) / grid.stepM));
  const j1 = Math.min(grid.rows - 1, Math.floor((Math.max(...zs) - grid.originZ) / grid.stepM));
  const inside = (x: number, z: number) => {
    let hit = false;
    for (let k = 0, l = polygon.length - 1; k < polygon.length; l = k, k += 1) {
      const [ax, az] = polygon[k];
      const [bx, bz] = polygon[l];
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
    }
    return hit;
  };
  const heightsM = grid.heightsM.slice();
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const index = j * grid.cols + i;
      const current = heightsM[index];
      if (current === null || current === undefined) continue;
      if (inside(grid.originX + i * grid.stepM, grid.originZ + j * grid.stepM)) heightsM[index] = Math.max(current, levelM);
    }
  }
  return { ...grid, heightsM };
}

/** 差分符号化を戻した、世界座標の頂点（m）と区分ごとの添字。 */
export function decodeRoadLod3Tile(tile: RoadLod3Tile): {
  positions: Float32Array;
  classes: Record<RoadLod3Class, Uint32Array>;
} {
  const raw = tile.positionsCm;
  const positions = new Float32Array(raw.length);
  let x = 0; let y = 0; let z = 0;
  for (let k = 0; k < raw.length; k += 3) {
    x += raw[k]; y += raw[k + 1]; z += raw[k + 2];
    positions[k] = tile.originM[0] + x / 100;
    positions[k + 1] = tile.originM[1] + y / 100;
    positions[k + 2] = tile.originM[2] + z / 100;
  }
  const classes = {} as Record<RoadLod3Class, Uint32Array>;
  for (const cls of ROAD_LOD3_CLASSES) {
    const deltas = tile.classes[cls] ?? [];
    const out = new Uint32Array(deltas.length);
    let index = 0;
    for (let k = 0; k < deltas.length; k += 1) { index += deltas[k]; out[k] = index; }
    classes[cls] = out;
  }
  return { positions, classes };
}

/**
 * 1タイルの路面を区分ごとのジオメトリにし、縁石を足す。
 *
 * 縁石は辺から作る。LOD3は区分の境で頂点を共有しているので、「持ち上げる
 * 三角形が1つだけ使う辺」が持ち上げた面の縁であり、その辺を車道側の三角形も
 * 使っていれば縁石、誰も使っていなければ歩道の外側（建物際）である。
 */
export function buildRoadLod3Geometry(tile: RoadLod3Tile, kerbM = ROAD_LOD3_KERB_M): {
  surfaces: Map<RoadLod3Class, THREE.BufferGeometry>;
  /** 縁石の立ち上がりと、歩道・島の外周の裾。 */
  kerb: THREE.BufferGeometry | null;
  /** 車道・車道交差部の外周の裾（データの切れ目）。車道と同じ材質で描く。 */
  edge: THREE.BufferGeometry | null;
  triangleCount: number;
  kerbEdgeCount: number;
  skirtEdgeCount: number;
} {
  const { positions, classes } = decodeRoadLod3Tile(tile);
  // 辺 → それを使う三角形が持ち上がっているか（両方あり得る）
  const edgeKey = (a: number, b: number) => (a < b ? a * 1048576 + b : b * 1048576 + a);
  const edgeUse = new Map<number, { raised: number; flat: number }>();
  for (const cls of ROAD_LOD3_CLASSES) {
    const raised = ROAD_LOD3_RAISED.has(cls);
    const ids = classes[cls];
    for (let k = 0; k < ids.length; k += 3) {
      for (const [a, b] of [[ids[k], ids[k + 1]], [ids[k + 1], ids[k + 2]], [ids[k + 2], ids[k]]]) {
        const key = edgeKey(a, b);
        const use = edgeUse.get(key) ?? { raised: 0, flat: 0 };
        if (raised) use.raised += 1; else use.flat += 1;
        edgeUse.set(key, use);
      }
    }
  }

  const surfaces = new Map<RoadLod3Class, THREE.BufferGeometry>();
  let triangleCount = 0;
  for (const cls of ROAD_LOD3_CLASSES) {
    const ids = classes[cls];
    if (!ids.length) continue;
    // 区分ごとに使う頂点だけを持つ。持ち上げる区分は頂点の写しを上げる——
    // 車道と共有している頂点を直接動かすと車道まで持ち上がる。
    const lift = ROAD_LOD3_RAISED.has(cls) ? kerbM : 0;
    const remap = new Map<number, number>();
    const local: number[] = [];
    const index: number[] = [];
    for (const id of ids) {
      let mapped = remap.get(id);
      if (mapped === undefined) {
        mapped = local.length / 3;
        remap.set(id, mapped);
        local.push(positions[id * 3], positions[id * 3 + 1] + lift, positions[id * 3 + 2]);
      }
      index.push(mapped);
    }
    // PLATEAUの三角形は上下の向きが揃っていない。法線が下を向いた三角形を
    // 裏返して、すべて上向きにする（片面描画で穴に見えないように）。
    for (let k = 0; k < index.length; k += 3) {
      const a = index[k] * 3; const b = index[k + 1] * 3; const c = index[k + 2] * 3;
      const ux = local[b] - local[a]; const uz = local[b + 2] - local[a + 2];
      const vx = local[c] - local[a]; const vz = local[c + 2] - local[a + 2];
      // 法線のy成分 = uz*vx - ux*vz
      if (uz * vx - ux * vz < 0) { const t = index[k + 1]; index[k + 1] = index[k + 2]; index[k + 2] = t; }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(local, 3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    surfaces.set(cls, geometry);
    triangleCount += index.length / 3;
  }

  // 縁石と裾。面の縁の辺ごとに縦の四角形を1枚。
  //   持ち上げた面の縁で、車道側の三角形も使う辺 → 縁石（路面から +kerbM まで）
  //   持ち上げた面の縁で、他に誰も使わない辺   → 歩道の外周の裾
  //   車道の縁で、他に誰も使わない辺           → 車道の切れ目の裾
  const kerb: number[] = [];
  const edge: number[] = [];
  let kerbEdgeCount = 0;
  let skirtEdgeCount = 0;
  const seen = new Set<number>();
  const wall = (out: number[], a: number, b: number, bottom: number, top: number) => {
    const ax = positions[a * 3]; const ay = positions[a * 3 + 1]; const az = positions[a * 3 + 2];
    const bx = positions[b * 3]; const by = positions[b * 3 + 1]; const bz = positions[b * 3 + 2];
    out.push(
      ax, ay + bottom, az, bx, by + bottom, bz, bx, by + top, bz,
      ax, ay + bottom, az, bx, by + top, bz, ax, ay + top, az,
    );
  };
  for (const cls of ROAD_LOD3_CLASSES) {
    const raised = ROAD_LOD3_RAISED.has(cls);
    const ids = classes[cls];
    for (let k = 0; k < ids.length; k += 3) {
      for (const [a, b] of [[ids[k], ids[k + 1]], [ids[k + 1], ids[k + 2]], [ids[k + 2], ids[k]]]) {
        const key = edgeKey(a, b);
        if (seen.has(key)) continue;
        const use = edgeUse.get(key)!;
        if (raised) {
          if (use.raised !== 1) continue;
          seen.add(key);
          if (use.flat > 0) { kerbEdgeCount += 1; wall(kerb, a, b, 0, kerbM); } else { skirtEdgeCount += 1; wall(kerb, a, b, -ROAD_LOD3_SKIRT_M, kerbM); }
        } else {
          if (use.flat !== 1 || use.raised !== 0) continue;
          seen.add(key);
          skirtEdgeCount += 1;
          wall(edge, a, b, -ROAD_LOD3_SKIRT_M, 0);
        }
      }
    }
  }
  const wallGeometry = (values: number[]) => {
    if (!values.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(values, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  };
  const kerbGeometry = wallGeometry(kerb);
  const edgeGeometry = wallGeometry(edge);
  return { surfaces, kerb: kerbGeometry, edge: edgeGeometry, triangleCount, kerbEdgeCount, skirtEdgeCount };
}

/**
 * LOD3が覆っている2 mセル。タイルを読んだら足し、外したら引く——OSMの帯を
 * 消すのは、いま載っているLOD3が覆っている所だけにする。載っていない所まで
 * 消すと、そこは道が無くなる。
 */
export class RoadLod3Coverage {
  readonly grid: RoadLod3Cover;
  private readonly counts: Uint8Array;
  private readonly runs = new Map<number, readonly number[]>();

  constructor(grid: RoadLod3Cover) {
    this.grid = grid;
    this.counts = new Uint8Array(grid.cols * grid.rows);
  }

  get tileIds(): number[] {
    return [...this.runs.keys()].sort((a, b) => a - b);
  }

  add(tileId: number, coverRuns: readonly number[]): void {
    if (this.runs.has(tileId)) return;
    this.runs.set(tileId, coverRuns);
    this.apply(coverRuns, 1);
  }

  remove(tileId: number): void {
    const runs = this.runs.get(tileId);
    if (!runs) return;
    this.runs.delete(tileId);
    this.apply(runs, -1);
  }

  covers(x: number, z: number): boolean {
    const col = Math.floor((x - this.grid.originX) / this.grid.cellM);
    const row = Math.floor((z - this.grid.originZ) / this.grid.cellM);
    if (col < 0 || row < 0 || col >= this.grid.cols || row >= this.grid.rows) return false;
    return this.counts[row * this.grid.cols + col] > 0;
  }

  private apply(runs: readonly number[], delta: 1 | -1): void {
    for (let k = 0; k + 2 < runs.length; k += 3) {
      const base = runs[k] * this.grid.cols + runs[k + 1];
      for (let c = 0; c < runs[k + 2]; c += 1) this.counts[base + c] += delta;
    }
  }
}

/**
 * 覆われた所の三角形を外した写し。頂点か重心のどれか1つでも覆われていれば
 * 外す——外しすぎると隙間（地面が見える）、外し足りないと二重の路面が食い
 * 合って縞になる。縞の方が目に付くので、外す側へ倒す。
 *
 * 1つも外さなければ元のジオメトリをそのまま返す。
 */
export function dropCoveredTriangles(
  geometry: THREE.BufferGeometry,
  covers: (x: number, z: number) => boolean,
  /**
   * 重心だけで決める。街路の面（build-street-surface.mjs）は受け持ちセルを
   * ちょうど覆うので、境目の帯は外しすぎると隙間になる。同じ材質・同じ高さで
   * 少し重なるほうが目立たない。
   */
  centroidOnly = false,
): { geometry: THREE.BufferGeometry | null; dropped: number } {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute("position");
  const keep: number[] = [];
  let dropped = 0;
  for (let t = 0; t < position.count; t += 3) {
    let hit = false;
    let cx = 0; let cz = 0;
    for (let v = t; v < t + 3; v += 1) {
      const x = position.getX(v); const z = position.getZ(v);
      cx += x / 3; cz += z / 3;
      if (!centroidOnly && covers(x, z)) { hit = true; break; }
    }
    if (!hit && covers(cx, cz)) hit = true;
    if (hit) dropped += 1; else keep.push(t);
  }
  if (!dropped) {
    if (source !== geometry) source.dispose();
    return { geometry, dropped: 0 };
  }
  if (!keep.length) {
    if (source !== geometry) source.dispose();
    return { geometry: null, dropped };
  }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(source.attributes)) {
    const attribute = source.getAttribute(name);
    const size = attribute.itemSize;
    const values = new Float32Array(keep.length * 3 * size);
    let o = 0;
    for (const t of keep) {
      for (let v = t; v < t + 3; v += 1) {
        for (let c = 0; c < size; c += 1) values[o++] = attribute.getComponent(v, c);
      }
    }
    out.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  }
  out.computeBoundingSphere();
  if (source !== geometry) source.dispose();
  return { geometry: out, dropped };
}

// ---------------------------------------------------------------------------
// 外挿した首都高の桁（2026-10-07改訂）
// ---------------------------------------------------------------------------
//
// PLATEAUのbridが無い所（目黒区側と、bridの切れ目）の首都高は、OSMの中心線と
// `scripts/build-runtime-modern.mjs` が解いた縦断（`deckProfileM`）から桁を作る。
// 断面：縁の壁の高さは点群で縁ごとに測った値（deckWallsM）、床の下の深さは渋谷区の brid の下面に合わせた値。

export interface DerivedDeckRoad {
  id: string;
  /** OSM の道の種別。本線は motorway、ランプは motorway_link。 */
  osmKind?: string;
  polyline: Array<[number, number]>;
  widthM: number;
  /** 中心線の頂点ごとの床面高（絶対、m）。 */
  deckProfileM?: number[];
  /** 中心線の頂点ごとの、左右の縁までの距離（m）。点群で測った床の縁。無ければ widthM の半分。 */
  deckEdgesM?: Array<[number, number]>;
  /** 中心線の頂点ごとの、左右の縁の壁の床からの高さ（m）。点群で測った値。無ければ girder.wallTopM。 */
  deckWallsM?: Array<[number, number]>;
  /** 中心線の頂点ごとの、左右の縁の路面の高さ − 中心の高さ（m、横の傾き）。点群・brid の床面で測った値。 */
  deckEdgeRiseM?: Array<[number, number]>;
  /** 中心線の頂点ごとの、路面から桁の下面までの深さ（m）。無ければ girder.depthM。継ぎ目で brid の下面に合わせる。 */
  deckDepthM?: number[];
  /** 中心線の頂点ごとの、その断面が1969年の建築限界へ入るか（1＝入る）。出入口の取付と、桁の下面が建築限界に入る床が持つ。出荷側で測った値。 */
  deckPhase?: number[];
  deckAboveTerrainM?: number;
  deckBasis?: { girder?: { depthM: number; wallTopM: number } };
  /** 区間ごと（頂点 i から i+1）・左右ごと：1 なら、その縁はほかの床と接している（桁の側面を外の板として描かない）。 */
  deckEdgeInner?: Array<[number, number]>;
}

/** 桁の下面の板の筋の間隔（m）。写真から読んだ値（sceneMaterials.ts の elevatedCeilingMat に根拠）。 */
export const SOFFIT_RIB_PITCH_M = 0.1;

/** 縁の壁がこれより高ければ遮音壁（羽根板の壁）、低ければ高欄。点群では約 1 m と約 3 m に分かれる。 */
export const NOISE_BARRIER_MIN_M = 2;

/** 桁の断面がデータに無い古いパッケージの既定値（2026-11-25 より前の build-runtime-modern.mjs の値）。 */
export const DERIVED_GIRDER_DEFAULT = Object.freeze({ depthM: 0.69, wallTopM: 2.0 });

/**
 * 中心線と頂点ごとの床面高から、(x,z) の床面高を返す。中心線へ最も近い点へ
 * 投影して、その区間の両端の高さを線形に補う。幅の中で高さは変えない。
 */
export function makeDeckHeightSampler(polyline: ReadonlyArray<readonly [number, number]>, profile: readonly number[]) {
  return (x: number, z: number): number | null => {
    let best = Infinity;
    let y: number | null = null;
    for (let i = 0; i + 1 < polyline.length; i += 1) {
      // 頂点の数 × 区間の数だけ回る。配列の分割代入は、回るたびに使い捨ての物を作るので使わない。
      const a = polyline[i]; const b = polyline[i + 1];
      const ax = a[0]; const az = a[1];
      const dx = b[0] - ax; const dz = b[1] - az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
      const px = ax + dx * t; const pz = az + dz * t;
      const d = (x - px) ** 2 + (z - pz) ** 2;
      if (d < best) { best = d; y = profile[i] + (profile[i + 1] - profile[i]) * t; }
    }
    return y;
  };
}

/**
 * 中心線の頂点ごとの左右の縁の点。左は進む向きの (-tz, tx) の側。法線は前後の区間の平均。
 * 縁までの距離は `deckEdgesM`（点群で測った値）、無ければ `widthM` の半分。
 */
export function deckEdgePoints(deck: DerivedDeckRoad): Array<{ l: [number, number]; r: [number, number] }> {
  const { polyline } = deck;
  return polyline.map(([x, z], i) => {
    const [px, pz] = polyline[Math.max(0, i - 1)];
    const [nx, nz] = polyline[Math.min(polyline.length - 1, i + 1)];
    const tx = nx - px; const tz = nz - pz;
    const length = Math.hypot(tx, tz) || 1;
    const ox = -tz / length; const oz = tx / length;
    const [left, right] = deck.deckEdgesM?.[i] ?? [deck.widthM / 2, deck.widthM / 2];
    return { l: [x + ox * left, z + oz * left], r: [x - ox * right, z - oz * right] };
  });
}

/** 測った縁を持つ床の上の面。頂点ごとの左右の縁を結ぶ帯で、幅の中で高さは変えない。 */
export function buildDeckSurfaceGeometry(
  deck: DerivedDeckRoad,
  heightAt: (x: number, z: number) => number | null,
  liftM = 0.02,
): THREE.BufferGeometry | null {
  const edges = deckEdgePoints(deck);
  const positions: number[] = [];
  for (let i = 0; i + 1 < edges.length; i += 1) {
    const y0 = heightAt(deck.polyline[i][0], deck.polyline[i][1]);
    const y1 = heightAt(deck.polyline[i + 1][0], deck.polyline[i + 1][1]);
    if (y0 === null || y1 === null) continue;
    const [l0, r0] = deck.deckEdgeRiseM?.[i] ?? [0, 0]; const [l1, r1] = deck.deckEdgeRiseM?.[i + 1] ?? [0, 0];
    const a = [edges[i].l[0], y0 + l0 + liftM, edges[i].l[1]]; const b = [edges[i + 1].l[0], y1 + l1 + liftM, edges[i + 1].l[1]];
    const c = [edges[i].r[0], y0 + r0 + liftM, edges[i].r[1]]; const d = [edges[i + 1].r[0], y1 + r1 + liftM, edges[i + 1].r[1]];
    // buildRoadGeometries と同じ巻き（上向き）。
    positions.push(...a, ...b, ...c, ...b, ...d, ...c);
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * 桁の側壁（両側、床版の下端から側壁の天端まで）と下面。床面そのものは
 * `buildRoadGeometries` が同じ高さで描くので、ここでは作らない。
 * `groundAt` を渡すと、側壁を地面まで下ろした壁の坂として作る（下面は作らない）。
 */
export function buildDeckGirderGeometry(
  deck: DerivedDeckRoad,
  heightAt: (x: number, z: number) => number | null,
  groundAt?: (x: number, z: number) => number | null,
  /** girder：false なら路面より上の壁だけ（brid の上）。mergeBarriers：壁を側面と一続きにする（坂のように材質が1つの物）。barrierBands：false なら遮音壁も無地。 */
  options: { girder?: boolean; mergeBarriers?: boolean; terrainAt?: (x: number, z: number) => number | null; barrierBands?: boolean } = {},
): { walls: THREE.BufferGeometry | null; underside: THREE.BufferGeometry | null; barriers: THREE.BufferGeometry | null } | null {
  const { polyline } = deck;
  if (polyline.length < 2) return null;
  const withGirder = options.girder ?? true;
  const girder = deck.deckBasis?.girder ?? DERIVED_GIRDER_DEFAULT;
  const edgePoints = deckEdgePoints(deck);
  // 縁ごとの路面の高さ（横の傾き、deckEdgeRiseM）。
  const edges: Array<{ l: [number, number]; r: [number, number]; y: number; yl: number; yr: number } | null> = polyline.map(([x, z], i) => {
    const y = heightAt(x, z);
    const [rl, rr] = deck.deckEdgeRiseM?.[i] ?? [0, 0];
    return y === null ? null : { ...edgePoints[i], y, yl: y + rl, yr: y + rr };
  });
  // 桁の側面（下面から路面まで）と、路面より上の縁の壁（遮音壁・高欄）は材質が違うので分ける。
  // 壁の高さは頂点ごと・左右ごと（deckWallsM、点群で測った値）。無ければ girder.wallTopM。
  const walls: number[] = [];
  const underside: number[] = [];
  // 下面の uv：u は中心線から横へ測った距離（m、左が正）、v は中心線に沿った距離（m）。下面の板の筋
  // （道の向きに走る）を、横の距離で繰り返す模様として描くため（sceneMaterials.ts の elevatedCeilingMat）。
  const undersideUv: number[] = [];
  let alongM = 0;
  const barriers: number[] = [];
  // 縁の壁の uv：v は、遮音壁（高さ NOISE_BARRIER_MIN_M 以上）なら 0.5 × 高さの割合（下の段・青い帯・羽根板・
  // 笠木の帯を描くため）、低い高欄なら 0.75（無地）。sceneMaterials.ts の elevatedBarrierMat の模様と対。
  const barrierUv: number[] = [];
  const quad = (out: number[], a: number[], b: number[], c: number[], d: number[]) => {
    out.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  for (let i = 0; i + 1 < edges.length; i += 1) {
    const e0 = edges[i]; const e1 = edges[i + 1];
    if (!e0 || !e1) continue;
    for (const [k, side] of (["l", "r"] as const).entries()) {
      const [ax, az] = e0[side]; const [bx, bz] = e1[side];
      // この縁の路面の高さ。
      const y0 = side === "l" ? e0.yl : e0.yr; const y1 = side === "l" ? e1.yl : e1.yr;
      // terrainAt があれば、桁の下面は地面より下へ出さない（地面へ降りるランプは、降りるほど桁が浅い）。
      const depthAt = (index: number) => deck.deckDepthM?.[index] ?? girder.depthM;
      const bottom = (x: number, z: number, y: number, depth = girder.depthM) => {
        const under = Math.min(y - depth, groundAt?.(x, z) ?? y - depth);
        const terrain = options.terrainAt?.(x, z);
        return terrain === null || terrain === undefined ? under : Math.min(y, Math.max(under, terrain));
      };
      const wallAt = (index: number) => deck.deckWallsM?.[index]?.[k] ?? girder.wallTopM;
      // 面の表を外へ向ける。a→b（進む向き）・下→上の順に並べると、表は進む向きの左を向く。右の縁（k=1）は
      // 逆に並べる。どちらも左向きにしていたので、右の縁の側面は表が床の内側を向き、この描画の経路
      // （WebGPU）では裏から見ても法線が反転されず、光の当たらない真っ暗な面になって、継ぎ目の先で
      // 横壁が途切れて見えた（作者 2026-11-26）。
      const outward = (out: number[], a: number[], b: number[], c: number[], d: number[]) => (k === 0 ? quad(out, a, b, c, d) : quad(out, a, d, c, b));
      if (options.mergeBarriers) {
        outward(walls, [ax, bottom(ax, az, y0, depthAt(i)), az], [bx, bottom(bx, bz, y1, depthAt(i + 1)), bz], [bx, y1 + wallAt(i + 1), bz], [ax, y0 + wallAt(i), az]);
        continue;
      }
      if (withGirder) {
        // ほかの床と接している縁（deckEdgeInner）の側面は、外から見える明るい板ではない。下面と同じ面として描く
        // （床どうしの下面の高さが少し違う所で、段の面になる）。
        const inner = Boolean(deck.deckEdgeInner?.[i]?.[k]);
        outward(inner ? underside : walls, [ax, bottom(ax, az, y0, depthAt(i)), az], [bx, bottom(bx, bz, y1, depthAt(i + 1)), bz], [bx, y1, bz], [ax, y0, az]);
        if (inner) {
          // 段の面は縦の面で、筋の模様（横の距離で繰り返す）を掛けると、縁の広がりに沿って斜めの縞になる。
          // 羽根とすき間の境（模様の半周期）を引いて、筋の平均の色で塗る。
          for (let n = 0; n < 6; n += 1) undersideUv.push(SOFFIT_RIB_PITCH_M / 2, 0);
        }
      }
      // 路面より上の壁は、外からも路面からも見える。表と裏の2枚を作り、材質は表だけ描く（elevatedBarrierMat）。
      if (wallAt(i) > 0.05 || wallAt(i + 1) > 0.05) {
        const corners = [[ax, y0, az], [bx, y1, bz], [bx, y1 + wallAt(i + 1), bz], [ax, y0 + wallAt(i), az]] as const;
        quad(barriers, [...corners[0]], [...corners[1]], [...corners[2]], [...corners[3]]);
        quad(barriers, [...corners[0]], [...corners[3]], [...corners[2]], [...corners[1]]);
        // 帯を描くのは本線の遮音壁だけ。ランプ（motorway_link）の壁は、池尻入口の写真（Commons「Ikejiri-ohashi-north-exit」
        // 2019）では青い帯の羽根板でなく暗い色の板で、ほかのランプは写真が無い。ランプは無地のまま。
        const tall = (options.barrierBands ?? true) && deck.osmKind !== "motorway_link" && wallAt(i) >= NOISE_BARRIER_MIN_M && wallAt(i + 1) >= NOISE_BARRIER_MIN_M;
        const [v0, v1] = tall ? [0, 0.5] : [0.75, 0.75];
        // quad の頂点の順（a b c a c d）で、表と裏の2枚ぶん。
        barrierUv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);
        barrierUv.push(0, v0, 0, v1, 1, v1, 0, v0, 1, v1, 1, v0);
      }
    }
    if (withGirder && !groundAt) {
      const under = (point: [number, number], y: number, depth: number) => {
        const terrain = options.terrainAt?.(point[0], point[1]);
        return terrain === null || terrain === undefined ? y - depth : Math.min(y, Math.max(y - depth, terrain));
      };
      const d0 = deck.deckDepthM?.[i] ?? girder.depthM; const d1 = deck.deckDepthM?.[i + 1] ?? girder.depthM;
      quad(underside,
        [e0.l[0], under(e0.l, e0.yl, d0), e0.l[1]], [e0.r[0], under(e0.r, e0.yr, d0), e0.r[1]],
        [e1.r[0], under(e1.r, e1.yr, d1), e1.r[1]], [e1.l[0], under(e1.l, e1.yl, d1), e1.l[1]]);
      const [l0, r0] = deck.deckEdgesM?.[i] ?? [deck.widthM / 2, deck.widthM / 2];
      const [l1, r1] = deck.deckEdgesM?.[i + 1] ?? [deck.widthM / 2, deck.widthM / 2];
      const nextM = alongM + Math.hypot(polyline[i + 1][0] - polyline[i][0], polyline[i + 1][1] - polyline[i][1]);
      // quad と同じ順（a b c, a c d）。
      undersideUv.push(l0, alongM, -r0, alongM, -r1, nextM, l0, alongM, -r1, nextM, l1, nextM);
      alongM = nextM;
    } else {
      alongM += Math.hypot(polyline[i + 1][0] - polyline[i][0], polyline[i + 1][1] - polyline[i][1]);
    }
  }
  if (!walls.length && !barriers.length) return null;
  const make = (values: number[]) => {
    if (!values.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(values, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  };
  const undersideGeometry = make(underside);
  undersideGeometry?.setAttribute("uv", new THREE.Float32BufferAttribute(undersideUv, 2));
  const barrierGeometry = make(barriers);
  barrierGeometry?.setAttribute("uv", new THREE.Float32BufferAttribute(barrierUv, 2));
  return { walls: make(walls), underside: undersideGeometry, barriers: barrierGeometry };
}

/**
 * 床・壁の面を、建築限界へ入る区間（`deckPhase`、両端のどちらかが1の区間）とそのほかに分ける。
 * 三角形の重心を中心線へ投影して、いちばん近い区間で決める。索引の無い面（上の build* が作る物）用。
 */
export function splitDeckGeometryByPhase(deck: DerivedDeckRoad, geometry: THREE.BufferGeometry): { solid: THREE.BufferGeometry | null; phased: THREE.BufferGeometry | null } {
  const phase = deck.deckPhase;
  if (!phase || !phase.some((value) => value)) return { solid: geometry, phased: null };
  const { polyline } = deck;
  const source = geometry.getAttribute("position").array as ArrayLike<number>;
  const sourceUv = geometry.getAttribute("uv")?.array as ArrayLike<number> | undefined;
  const solid: number[] = []; const phased: number[] = [];
  const solidUv: number[] = []; const phasedUv: number[] = [];
  for (let offset = 0; offset + 9 <= source.length; offset += 9) {
    const x = (source[offset] + source[offset + 3] + source[offset + 6]) / 3;
    const z = (source[offset + 2] + source[offset + 5] + source[offset + 8]) / 3;
    let best = Infinity; let segment = 0;
    for (let i = 0; i + 1 < polyline.length; i += 1) {
      const [ax, az] = polyline[i]; const [bx, bz] = polyline[i + 1];
      const dx = bx - ax; const dz = bz - az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
      const d = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
      if (d < best) { best = d; segment = i; }
    }
    const isPhased = Boolean(phase[segment] || phase[segment + 1]);
    const out = isPhased ? phased : solid;
    for (let k = 0; k < 9; k += 1) out.push(source[offset + k]);
    if (sourceUv) {
      const outUv = isPhased ? phasedUv : solidUv;
      for (let k = 0; k < 6; k += 1) outUv.push(sourceUv[(offset / 3) * 2 + k]);
    }
  }
  const make = (values: number[], uvs: number[]) => {
    if (!values.length) return null;
    const part = new THREE.BufferGeometry();
    part.setAttribute("position", new THREE.Float32BufferAttribute(values, 3));
    if (sourceUv) part.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    part.computeVertexNormals();
    part.computeBoundingSphere();
    return part;
  };
  return { solid: make(solid, solidUv), phased: make(phased, phasedUv) };
}

/** 首都高の橋脚の列（PLATEAU に brid が無い所）。位置は道路台帳附図、高さは真上の床の下面（build-runtime-modern.mjs）。 */
export interface ExpresswayPierBent {
  routeM: number;
  /** 梁の天端（床の下面）の高さ（絶対、m）。 */
  topM: number;
  /** "lidar" なら、梁の天端を点群で測った値（床の縁の外へはみ出した所）。無ければ、真上の床の下面。 */
  topBasis?: "lidar";
  /** 梁の丈と奥行き（m）。柱の1辺と同じ。 */
  beamDepthM: number;
  /** 奥行きが丈と違う梁の奥行き（m）。段の所の継ぎ目（柱の上で、高い梁の天端から低い梁の下面までの塊）だけ。 */
  beamWidthM?: number;
  /** 柱の内側の面と梁の下面の角に付ける C 面（ハンチ）の脚の長さ（m）。縦・横とも同じ。下げた梁にランプを組み込む列の一部だけ。 */
  haunchM?: number;
  /** 梁の両端（x, z）。 */
  beam: [[number, number], [number, number]];
  /** phase：1 なら1969年の建築限界へ入る柱（半透明で描く）。 */
  /** jacketM：下に暗い鋼板を巻いた柱の、地面から鋼板の上の縁までの高さ（写真で場所が決まる柱だけ）。 */
  columns: Array<{ x: number; z: number; sideM: number; groundM: number; phase: number; beamOnly?: boolean; jacketM?: number }>;
}

/**
 * 橋脚の柱と梁の面。柱は地面の少し下から梁の下面まで、梁は床の下面から丈ぶん下まで。
 * 柱の向きは梁の軸に合わせる。建築限界へ入る柱は phased の側に分ける。梁の張り出しは先へ向かって薄くなる。
 */
/** 梁の張り出しの先の丈 ÷ 柱の所の丈。 */
const BEAM_TIP_RATIO = 0.6;

export function buildExpresswayPierGeometry(bents: readonly ExpresswayPierBent[]): { solid: THREE.BufferGeometry | null; phased: THREE.BufferGeometry | null } {
  const solid: number[] = []; const phased: number[] = [];
  // 軸 (ux,uz) に沿って長さ along、直交に across の箱。底 y0、天端 y1。面は外向き。
  const box = (out: number[], cx: number, cz: number, ux: number, uz: number, along: number, across: number, y0: number, y1: number) => {
    const vx = -uz; const vz = ux;
    const corner = (a: number, b: number, y: number) => [cx + ux * a * along / 2 + vx * b * across / 2, y, cz + uz * a * along / 2 + vz * b * across / 2];
    const quad = (p: number[], q: number[], r: number[], t: number[]) => { out.push(...p, ...q, ...r, ...p, ...r, ...t); };
    const ring: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k += 1) {
      const [a0, b0] = ring[k]; const [a1, b1] = ring[(k + 1) % 4];
      quad(corner(a0, b0, y0), corner(a0, b0, y1), corner(a1, b1, y1), corner(a1, b1, y0));
    }
    quad(corner(-1, -1, y1), corner(-1, 1, y1), corner(1, 1, y1), corner(1, -1, y1));
    quad(corner(-1, -1, y0), corner(1, -1, y0), corner(1, 1, y0), corner(-1, 1, y0));
  };
  for (const bent of bents) {
    const [[ax, az], [bx, bz]] = bent.beam;
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 0.1) continue;
    const ux = (bx - ax) / length; const uz = (bz - az) / length;
    const beamBottom = bent.topM - bent.beamDepthM;
    // 梁：柱のあいだは同じ丈。柱より外へ張り出す所は、先へ向かって下面が上がり、先で丈が BEAM_TIP_RATIO 倍
    // （池尻大橋駅 北口の写真で、柱の所の丈 40 画素に対して先が約 25 画素）。
    const along = bent.columns.map((column) => (column.x - ax) * ux + (column.z - az) * uz);
    const side = Math.max(...bent.columns.map((column) => column.sideM));
    // 柱を持たない梁（段の所の継ぎ目）は、全体が柱の上で、張り出さない。
    const inner0 = bent.columns.length ? Math.max(0, Math.min(...along) - side / 2) : 0;
    const inner1 = bent.columns.length ? Math.min(length, Math.max(...along) + side / 2) : length;
    const tipBottom = bent.topM - bent.beamDepthM * BEAM_TIP_RATIO;
    const span = (from: number, to: number, bottomFrom: number, bottomTo: number) => {
      if (to - from < 0.05) return;
      const half = (bent.beamWidthM ?? bent.beamDepthM) / 2; const vx = -uz; const vz = ux;
      const at = (t: number, b: number, y: number) => [ax + ux * t + vx * b * half, y, az + uz * t + vz * b * half];
      const quad = (p: number[], q: number[], r: number[], w: number[]) => { solid.push(...p, ...q, ...r, ...p, ...r, ...w); };
      quad(at(from, -1, bottomFrom), at(from, -1, bent.topM), at(to, -1, bent.topM), at(to, -1, bottomTo));
      quad(at(to, 1, bottomTo), at(to, 1, bent.topM), at(from, 1, bent.topM), at(from, 1, bottomFrom));
      quad(at(from, -1, bottomFrom), at(to, -1, bottomTo), at(to, 1, bottomTo), at(from, 1, bottomFrom));
      quad(at(from, -1, bent.topM), at(from, 1, bent.topM), at(to, 1, bent.topM), at(to, -1, bent.topM));
      quad(at(from, 1, bottomFrom), at(from, 1, bent.topM), at(from, -1, bent.topM), at(from, -1, bottomFrom));
      quad(at(to, -1, bottomTo), at(to, -1, bent.topM), at(to, 1, bent.topM), at(to, 1, bottomTo));
    };
    span(0, inner0, tipBottom, beamBottom);
    span(inner0, inner1, beamBottom, beamBottom);
    span(inner1, length, beamBottom, tipBottom);
    if (bent.haunchM) {
      // C 面：柱の内側の面から梁の下面へ斜めに渡す三角の柱。柱のあいだの側だけ。
      const h = bent.haunchM; const half = (bent.beamWidthM ?? bent.beamDepthM) / 2; const vx = -uz; const vz = ux;
      const at = (t: number, b: number, y: number) => [ax + ux * t + vx * b * half, y, az + uz * t + vz * b * half];
      const tri = (p: number[], q: number[], r: number[]) => { solid.push(...p, ...q, ...r); };
      const quad = (p: number[], q: number[], r: number[], w: number[]) => { solid.push(...p, ...q, ...r, ...p, ...r, ...w); };
      const faces = bent.columns.map((column, k) => ({ t: along[k], s: column.sideM / 2 })).sort((p, q) => p.t - q.t);
      for (const [face, dir] of faces.length > 1 ? [[faces[0].t + faces[0].s, 1], [faces[faces.length - 1].t - faces[faces.length - 1].s, -1]] as const : []) {
        const tip = face + dir * h;
        // 三角の頂点：柱の面の上（梁の下面）、柱の面を h 下った所、梁の下面を h 進んだ所。
        const corner = (b: number) => at(face, b, beamBottom); const down = (b: number) => at(face, b, beamBottom - h); const out = (b: number) => at(tip, b, beamBottom);
        if (dir > 0) { tri(corner(-1), out(-1), down(-1)); tri(corner(1), down(1), out(1)); quad(down(-1), out(-1), out(1), down(1)); }
        else { tri(corner(-1), down(-1), out(-1)); tri(corner(1), out(1), down(1)); quad(down(-1), down(1), out(1), out(-1)); }
      }
    }
    for (const column of bent.columns) {
      // beamOnly：もう1本の高い梁まで立つ柱。この梁の径間を決めるためだけの記録で、柱は高い方の梁の側が描く。
      if (column.beamOnly) continue;
      // 鋼板を巻いた柱は、鋼板の上の縁で2つの箱に分ける（色を塗り分けるため。tintExpresswayPierGeometry）。
      const out = column.phase ? phased : solid;
      const jacketTop = column.jacketM ? Math.min(column.groundM + column.jacketM, beamBottom - 0.5) : null;
      if (jacketTop !== null) {
        box(out, column.x, column.z, ux, uz, column.sideM, column.sideM, column.groundM - 0.3, jacketTop);
        box(out, column.x, column.z, ux, uz, column.sideM, column.sideM, jacketTop, beamBottom);
      } else box(out, column.x, column.z, ux, uz, column.sideM, column.sideM, column.groundM - 0.3, beamBottom);
    }
  }
  const make = (values: number[]) => {
    if (!values.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(values, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  };
  return { solid: make(solid), phased: make(phased) };
}

/**
 * 橋脚の面に、梁か柱かの色の倍率を頂点色で付ける（梁は 1、柱は columnTint）。梁と柱を1つの mesh のまま
 * 塗り分けるため。三角形ごとに、いちばん近い橋脚の列の梁の下面（張り出しの先では上がる）より下へ出る
 * 面を柱と見る。
 */
export function tintExpresswayPierGeometry(bents: readonly ExpresswayPierBent[], geometry: THREE.BufferGeometry, columnTint: readonly [number, number, number], jacketTint: readonly [number, number, number] = columnTint): void {
  const jacketed = bents.flatMap((bent) => bent.columns.filter((column) => column.jacketM));
  const position = geometry.getAttribute("position");
  const colours = new Float32Array(position.count * 3);
  for (let triangle = 0; triangle + 2 < position.count; triangle += 3) {
    let minY = Infinity; let maxY = -Infinity; let x = 0; let z = 0;
    for (let k = 0; k < 3; k += 1) { minY = Math.min(minY, position.getY(triangle + k)); maxY = Math.max(maxY, position.getY(triangle + k)); x += position.getX(triangle + k) / 3; z += position.getZ(triangle + k) / 3; }
    let best = Infinity; let beamBottom = -Infinity; let haunch = 0;
    for (const bent of bents) {
      const a = bent.beam[0]; const b = bent.beam[1];
      const ax = a[0]; const az = a[1];
      const dx = b[0] - ax; const dz = b[1] - az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
      const d = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
      if (d < best) { best = d; beamBottom = bent.topM - bent.beamDepthM; haunch = bent.haunchM ?? 0; }
    }
    // 鋼板を巻いた柱：鋼板の所は jacketTint、その上は梁と同じ鋼の色（三宿交差点の写真で、上は桁の側面と同じ明るい板）。
    const jacket = jacketed.find((column) => Math.abs(column.x - x) <= column.sideM && Math.abs(column.z - z) <= column.sideM);
    // C 面は梁の一部なので、梁の下面から C 面の脚の長さまでの面も梁の色にする（柱の面は地面から立つので minY で外れる）。
    const tint = minY >= beamBottom - haunch - 0.01 ? [1, 1, 1] : !jacket ? columnTint : maxY <= jacket.groundM + (jacket.jacketM ?? 0) + 0.01 ? jacketTint : [1, 1, 1];
    for (let k = 0; k < 3; k += 1) colours.set(tint, (triangle + k) * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
}

/** 地下の駅の出入口の上屋。屋根の長方形・高さは点群から（build-runtime-modern.mjs の stationEntrances）。 */
export interface StationEntranceCanopy {
  x: number; z: number;
  /** 長い辺の向き（単位ベクトル、x・z）。 */
  axis: [number, number];
  lengthM: number; widthM: number;
  groundM: number; roofM: number;
  /** 口のある端：axis の向きなら 1、逆なら -1。 */
  mouth: 1 | -1;
  roofOverGroundRgb: [number, number, number];
}

/** 上屋の作りの寸法。写真から読んだ値（reference/annotations/tamaden-station-entrance-photo-v1.json の form）。 */
export interface StationEntranceForm {
  /** 屋根の縁（ステンレスの帯）の丈。 */
  fasciaDepthM: number;
  /** 腰壁（タイル）の高さ。 */
  dadoHeightM: number;
  wallThicknessM: number;
  /** 口の柱：長さの向き・幅の向き。 */
  postM: [number, number];
  /** 屋根の口の端から、口の柱の正面まで。 */
  mouthOverhangM: number;
  /** 腰壁が口の柱の正面より先へ出る長さ。 */
  dadoBeyondPostM: number;
  /** 屋根の奥の端から、奥の壁の外面まで。 */
  backInsetM: number;
  /** 途中の柱：屋根の奥の端からの距離（始まり・終わり）。 */
  midPostFromBackM: [number, number];
  /** 駅名の板（字なし）：幅・高さ・厚さ。 */
  signM: [number, number, number];
}

export interface StationEntranceGeometry {
  /** ステンレス：屋根・屋根の縁・柱・腰壁の端の覆い。 */
  metal: THREE.BufferGeometry;
  /** 腰壁のタイル。 */
  tile: THREE.BufferGeometry;
  /** 腰壁から屋根の縁までのガラス。 */
  glass: THREE.BufferGeometry;
  /** 両端の屋根の縁に付く、字の無い板。 */
  sign: THREE.BufferGeometry;
}

/**
 * 屋根（縁の丈の箱）、口の柱・途中の柱・奥の隅の柱、左右と奥の腰壁、その上のガラス、両端の板。
 * 口の側は、屋根が柱より先へ張り出し、腰壁は柱の少し先で終わる。階段の穴は掘っていない。
 */
export function buildStationEntranceGeometry(entrances: readonly StationEntranceCanopy[], form: StationEntranceForm): StationEntranceGeometry | null {
  const parts = { metal: [] as number[], tile: [] as number[], glass: [] as number[], sign: [] as number[] };
  for (const e of entrances) {
    const ux = e.axis[0] * e.mouth; const uz = e.axis[1] * e.mouth; // 口の向きを + にそろえる
    const vx = -uz; const vz = ux;
    const box = (out: number[], a0: number, a1: number, b0: number, b1: number, y0: number, y1: number) => {
      const at = (a: number, b: number, y: number) => [e.x + ux * a + vx * b, y, e.z + uz * a + vz * b];
      const quad = (p: number[], q: number[], r: number[], t: number[]) => { out.push(...p, ...q, ...r, ...p, ...r, ...t); };
      quad(at(a0, b0, y0), at(a0, b0, y1), at(a1, b0, y1), at(a1, b0, y0));
      quad(at(a1, b0, y0), at(a1, b0, y1), at(a1, b1, y1), at(a1, b1, y0));
      quad(at(a1, b1, y0), at(a1, b1, y1), at(a0, b1, y1), at(a0, b1, y0));
      quad(at(a0, b1, y0), at(a0, b1, y1), at(a0, b0, y1), at(a0, b0, y0));
      quad(at(a0, b0, y1), at(a0, b1, y1), at(a1, b1, y1), at(a1, b0, y1));
      quad(at(a0, b0, y0), at(a1, b0, y0), at(a1, b1, y0), at(a0, b1, y0));
    };
    const hl = e.lengthM / 2; const hw = e.widthM / 2; const t = form.wallThicknessM;
    const soffit = e.roofM - form.fasciaDepthM; const sill = e.groundM + form.dadoHeightM; const foot = e.groundM - 0.3;
    const back = -hl + form.backInsetM;
    const postFront = hl - form.mouthOverhangM; const postBack = postFront - form.postM[0];
    const wallEnd = postFront + form.dadoBeyondPostM;
    const CAP_M = 0.04; const GLASS_M = 0.02;
    box(parts.metal, -hl, hl, -hw, hw, soffit, e.roofM);
    for (const side of [-1, 1]) {
      const outer = side * hw; const inner = side * (hw - t);
      const b0 = Math.min(outer, inner); const b1 = Math.max(outer, inner);
      // 腰壁と、口の端のステンレスの覆い。
      box(parts.tile, back, wallEnd - CAP_M, b0, b1, foot, sill);
      box(parts.metal, wallEnd - CAP_M, wallEnd, b0, b1, foot, sill);
      // 口の柱・途中の柱・奥の隅の柱（腰壁の上から屋根まで）。
      const postInner = side * (hw - form.postM[1]);
      box(parts.metal, postBack, postFront, Math.min(outer, postInner), Math.max(outer, postInner), sill, soffit);
      box(parts.metal, -hl + form.midPostFromBackM[0], -hl + form.midPostFromBackM[1], b0, b1, sill, soffit);
      box(parts.metal, back, back + form.postM[1], Math.min(outer, postInner), Math.max(outer, postInner), sill, soffit);
      const mid = side * (hw - t / 2);
      box(parts.glass, back + form.postM[1], postBack, mid - GLASS_M / 2, mid + GLASS_M / 2, sill, soffit);
    }
    // 奥の端：腰壁とガラス。
    box(parts.tile, back, back + t, -hw + t, hw - t, foot, sill);
    box(parts.glass, back + t / 2 - GLASS_M / 2, back + t / 2 + GLASS_M / 2, -hw + form.postM[1], hw - form.postM[1], sill, soffit);
    // 両端の板。屋根の縁の丈の真ん中に、幅の中央へ付ける。
    const [signW, signH, signT] = form.signM;
    const signY = e.roofM - form.fasciaDepthM / 2;
    box(parts.sign, hl, hl + signT, -signW / 2, signW / 2, signY - signH / 2, signY + signH / 2);
    box(parts.sign, -hl - signT, -hl, -signW / 2, signW / 2, signY - signH / 2, signY + signH / 2);
  }
  if (!parts.metal.length) return null;
  const make = (positions: number[]) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  };
  return { metal: make(parts.metal), tile: make(parts.tile), glass: make(parts.glass), sign: make(parts.sign) };
}

/** 大橋JCT のループ（屋上が目黒天空庭園の輪の建物）。升と角の高さは build-runtime-modern.mjs が点群の升から作る。 */
export interface OhashiLoopPackage {
  originM: [number, number];
  cellM: number;
  size: [number, number];
  /** 屋根の色：点群の色の、屋根 ÷ 幹線道路の路面の比（R, G, B）。 */
  roofOverRoadRgb: [number, number, number];
  /** 升ごと、ループの中なら "1"。行は z、列は x。 */
  cells: string;
  /** 角（(nx+1)×(nz+1)）ごとの屋根と地面の標高（cm）。ループに触れない角は -1。 */
  cornerRoofCm: number[];
  cornerGroundCm: number[];
}

/**
 * ループの外の壁の作り。写真から読んだ値。
 * 物差しは、点群で測った壁の天端（標高 41.8 m）と足もとのテラス（16.4 m）。Commons「Ohashi Junction 20130506 002」
 * （掬茶 2013、焦点距離は EXIF から 2234 画素）の、出入口の右の縦の線で、この2点から、カメラの仰角 14.2°と
 * 壁までの距離 34 m を解き、同じ線の上の庇・窓・目地の画素を標高に直した。読みの幅は ±0.5 m。
 */
export const OHASHI_LOOP_WALL_FORM = Object.freeze({
  /** 壁の天端から庇の上面まで（上の打ち放しの帯）。 */
  upperBandM: 8.9,
  /** 庇の丈と、壁からの出。 */
  ledgeDepthM: 1.0,
  ledgeProjectionM: 0.5,
  /** 縦長の窓：庇の上面から窓の下まで、窓の丈。 */
  slitSillM: 1.45,
  slitHeightM: 4.3,
  /** 縦の目地の間隔（1スパン）。窓は 2本1組で、3スパンに1組。窓1本の幅はスパンの 0.32 倍、あいだの柱が 0.34 倍。 */
  bayM: 3.0,
  slitPeriodBays: 3,
  slitWidthBays: 0.32,
  /** 目地の幅と、目地の暗さ（同じ写真で、まわりの板との比。幅は 4 画素＝約 5.5 cm）。 */
  jointWidthM: 0.06,
  jointOverPanel: 0.78,
  /** 庇から下の板の横の目地：庇の下面からの深さ。 */
  lowerJointsBelowLedgeM: [3.3, 9.2, 10.3, 12.9, 14.2] as readonly number[],
  /** この高さに届かない壁（ランプの覆いなど）と、輪の内側を向く壁は、無地のまま。 */
  minWallHeightM: 13,
  /**
   * 色（sRGB、同じ写真の中の日なたのアスファルトとの比）。上の打ち放し・庇は「…001」の 1.28・1.33・1.31。
   * 下の板は、打ち放しとの比を写真2枚で測った平均 0.835（「…001」0.80、「…002」0.87。筋が自分に影を落とすので、
   * 日の向きで変わる）を掛けた値。無地の壁は、もとの平均。
   */
  upperOverAsphalt: [1.28, 1.33, 1.31] as readonly number[],
  lowerOverAsphalt: [1.07, 1.11, 1.09] as readonly number[],
  plainOverAsphalt: [1.11, 1.15, 1.14] as readonly number[],
  /** 窓の中：同じ写真（…002）で、日なたの打ち放しとの比。 */
  recessOverUpper: [0.44, 0.48, 0.53] as readonly number[],
});

/**
 * ループの屋根（升ごとの面）と、縁の壁（隣がループの外の辺を、屋根から地面の少し下まで）。
 * 壁の色は頂点の色（asphaltSrgb に写真の比を掛ける）。輪の外を向く高い壁には、上の打ち放しの帯・庇・
 * 2本1組の窓・目地を付ける（OHASHI_LOOP_WALL_FORM）。
 */
export function buildOhashiLoopGeometry(pkg: OhashiLoopPackage, asphaltSrgb: readonly [number, number, number] = [0.3, 0.3, 0.3]): { roof: THREE.BufferGeometry | null; walls: THREE.BufferGeometry | null } {
  const [nx, nz] = pkg.size; const [x0, z0] = pkg.originM; const cell = pkg.cellM;
  const inside = (i: number, k: number) => i >= 0 && k >= 0 && i < nx && k < nz && pkg.cells[k * nx + i] === "1";
  // 縁をなめらかにする。実物の壁はなめらかな曲面（Commons「Ohashi Junction」の写真）で、升目のままだと
  // 2 m ごとの段になり、段ごとに影が落ちて縞になる。角ごとに、まわり REACH 升のうちループの中の升の割合
  // （field）を取り、縁の角を、field が 0.5 になる所へ、field の勾配に沿って動かす（最大 0.9 升）。
  // 屋根と壁は同じ角を使うので、すき間はできない。壁の法線は勾配の逆向き（外向き）。
  const REACH = 3;
  const cols = nx + 1;
  const field = new Float32Array(cols * (nz + 1));
  for (let k = 0; k <= nz; k += 1) {
    for (let i = 0; i <= nx; i += 1) {
      let count = 0;
      for (let dk = -REACH; dk < REACH; dk += 1) for (let di = -REACH; di < REACH; di += 1) if (inside(i + di, k + dk)) count += 1;
      field[k * cols + i] = count / (4 * REACH * REACH);
    }
  }
  const fieldAt = (i: number, k: number) => field[Math.max(0, Math.min(nz, k)) * cols + Math.max(0, Math.min(nx, i))];
  const gradient = (i: number, k: number): [number, number] => [(fieldAt(i + 1, k) - fieldAt(i - 1, k)) / 2, (fieldAt(i, k + 1) - fieldAt(i, k - 1)) / 2];
  const onEdge = (i: number, k: number) => {
    const around = Number(inside(i - 1, k - 1)) + Number(inside(i, k - 1)) + Number(inside(i - 1, k)) + Number(inside(i, k));
    return around > 0 && around < 4;
  };
  const place = (i: number, k: number): [number, number] => {
    if (!onEdge(i, k)) return [x0 + i * cell, z0 + k * cell];
    const [gx, gz] = gradient(i, k);
    const steep = Math.hypot(gx, gz);
    if (steep < 1e-4) return [x0 + i * cell, z0 + k * cell];
    const move = Math.max(-0.9, Math.min(0.9, (0.5 - fieldAt(i, k)) / steep));
    return [x0 + (i + (gx / steep) * move) * cell, z0 + (k + (gz / steep) * move) * cell];
  };
  const corner = (i: number, k: number, grid: number[]) => { const [x, z] = place(i, k); return [x, grid[k * cols + i] / 100, z]; };
  const roof: number[] = [];
  const normalAt = (i: number, k: number): [number, number] => {
    const [gx, gz] = gradient(i, k);
    const steep = Math.hypot(gx, gz);
    return steep > 0 ? [-gx / steep, -gz / steep] : [0, 0];
  };
  // 縁の辺（向きつき：進む向きの右が外）。角の番号でつないで、輪ごとの列にする。
  type Edge = { from: number; to: number; p: [number, number]; q: [number, number]; used: boolean };
  const edges: Edge[] = [];
  const key = (i: number, k: number) => k * cols + i;
  for (let k = 0; k < nz; k += 1) {
    for (let i = 0; i < nx; i += 1) {
      if (!inside(i, k)) continue;
      const a = corner(i, k, pkg.cornerRoofCm); const b = corner(i + 1, k, pkg.cornerRoofCm);
      const c = corner(i + 1, k + 1, pkg.cornerRoofCm); const d = corner(i, k + 1, pkg.cornerRoofCm);
      // 上向き（y が正）の巻き。
      roof.push(...a, ...d, ...c, ...a, ...c, ...b);
      // 縁：隣の升がループの外。壁の表は外向き。
      const edge = (p: [number, number], q: [number, number]) => { edges.push({ from: key(p[0], p[1]), to: key(q[0], q[1]), p, q, used: false }); };
      if (!inside(i, k - 1)) edge([i, k], [i + 1, k]);
      if (!inside(i + 1, k)) edge([i + 1, k], [i + 1, k + 1]);
      if (!inside(i, k + 1)) edge([i + 1, k + 1], [i, k + 1]);
      if (!inside(i - 1, k)) edge([i, k + 1], [i, k]);
    }
  }
  const startsAt = new Map<number, Edge[]>();
  for (const edge of edges) { const list = startsAt.get(edge.from); if (list) list.push(edge); else startsAt.set(edge.from, [edge]); }
  const form = OHASHI_LOOP_WALL_FORM;
  const tint = (ratio: readonly number[], over: readonly number[] = asphaltSrgb) => new THREE.Color().setRGB(Math.min(1, over[0] * ratio[0]), Math.min(1, over[1] * ratio[1]), Math.min(1, over[2] * ratio[2]), THREE.SRGBColorSpace);
  const upperColour = tint(form.upperOverAsphalt); const lowerColour = tint(form.lowerOverAsphalt); const plainColour = tint(form.plainOverAsphalt);
  const upperSrgb = upperColour.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  const recessColour = tint(form.recessOverUpper, [upperSrgb.r, upperSrgb.g, upperSrgb.b]);
  const jointRatio = [form.jointOverPanel, form.jointOverPanel, form.jointOverPanel];
  const lowerSrgb = lowerColour.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  const upperJoint = tint(jointRatio, [upperSrgb.r, upperSrgb.g, upperSrgb.b]); const lowerJoint = tint(jointRatio, [lowerSrgb.r, lowerSrgb.g, lowerSrgb.b]);
  const walls: number[] = []; const wallNormals: number[] = []; const wallColours: number[] = [];
  const quad = (p0: number[], p1: number[], p2: number[], p3: number[], n0: number[], n1: number[], colour: THREE.Color) => {
    // p0・p1 は辺の始点の下・上、p2・p3 は終点の上・下。表は外向き。
    walls.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
    for (const n of [n0, n0, n1, n0, n1, n1]) wallNormals.push(n[0], n[1], n[2]);
    for (let v = 0; v < 6; v += 1) wallColours.push(colour.r, colour.g, colour.b);
  };
  // 輪の外を向く辺：外へ 160 m 進むあいだに、ループの升に当たらない。
  const facesOut = (edge: Edge) => {
    const [ax, az] = [x0 + edge.p[0] * cell, z0 + edge.p[1] * cell]; const [bx, bz] = [x0 + edge.q[0] * cell, z0 + edge.q[1] * cell];
    const nxm = (bz - az) / cell; const nzm = -(bx - ax) / cell;
    const mx = (ax + bx) / 2; const mz = (az + bz) / 2;
    for (let d = cell * 1.5; d <= 160; d += cell) if (inside(Math.floor((mx + nxm * d - x0) / cell), Math.floor((mz + nzm * d - z0) / cell))) return false;
    return true;
  };
  for (const first of edges) {
    if (first.used) continue;
    const chain: Edge[] = [];
    for (let edge: Edge | undefined = first; edge && !edge.used; edge = startsAt.get(edge.to)?.find((next) => !next.used)) { edge.used = true; chain.push(edge); }
    // 列に沿った位置（m）と、角ごとの天端・足もと。天端は、庭園の盛り上がりを拾わないよう前後 10 m の中央値で
    // ならした高さも持つ（庇と窓はこれから測る。壁の天端そのものは点群のまま）。
    const points = [chain[0].p, ...chain.map((edge) => edge.q)];
    const tops = points.map(([i, k]) => corner(i, k, pkg.cornerRoofCm)); const feet = points.map(([i, k]) => corner(i, k, pkg.cornerGroundCm));
    const normals = points.map(([i, k]) => { const n = normalAt(i, k); return [n[0], 0, n[1]]; });
    const along = [0];
    for (let n = 1; n < points.length; n += 1) along.push(along[n - 1] + Math.hypot(tops[n][0] - tops[n - 1][0], tops[n][2] - tops[n - 1][2]));
    const closed = chain.at(-1)!.to === chain[0].from;
    const total = along.at(-1)!;
    const within = (n: number, reach: number, values: number[]) => {
      const near: number[] = [];
      for (let m = 0; m < values.length; m += 1) {
        let gap = Math.abs(along[m] - along[n]);
        if (closed) gap = Math.min(gap, total - gap);
        if (gap <= reach) near.push(values[m]);
      }
      return near;
    };
    const medianTop = tops.map((_, n) => { const near = within(n, 10, tops.map((top) => top[1])).sort((p, q) => p - q); return near[near.length >> 1]; });
    const smoothTop = tops.map((_, n) => { const near = within(n, 15, medianTop); return near.reduce((p, q) => p + q, 0) / near.length; });
    const detailed = chain.map((edge, n) => facesOut(edge) && Math.min(smoothTop[n] - feet[n][1], smoothTop[n + 1] - feet[n + 1][1]) >= form.minWallHeightM);
    const at = (n: number, t: number, y: number, out = 0) => [
      tops[n][0] + (tops[n + 1][0] - tops[n][0]) * t + (normals[n][0] + (normals[n + 1][0] - normals[n][0]) * t) * out, y,
      tops[n][2] + (tops[n + 1][2] - tops[n][2]) * t + (normals[n][2] + (normals[n + 1][2] - normals[n][2]) * t) * out,
    ];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    for (let n = 0; n < chain.length; n += 1) {
      const n0 = normals[n]; const n1 = normals[n + 1];
      const ground0 = feet[n][1] - 0.5; const ground1 = feet[n + 1][1] - 0.5;
      if (!detailed[n]) { quad(at(n, 0, ground0), at(n, 0, tops[n][1]), at(n, 1, tops[n + 1][1]), at(n, 1, ground1), n0, n1, plainColour); continue; }
      const ledgeTop0 = smoothTop[n] - form.upperBandM; const ledgeTop1 = smoothTop[n + 1] - form.upperBandM;
      const ledgeBottom0 = ledgeTop0 - form.ledgeDepthM; const ledgeBottom1 = ledgeTop1 - form.ledgeDepthM;
      // 下の板、上の打ち放し。
      quad(at(n, 0, ground0), at(n, 0, ledgeBottom0), at(n, 1, ledgeBottom1), at(n, 1, ground1), n0, n1, lowerColour);
      quad(at(n, 0, ledgeTop0), at(n, 0, tops[n][1]), at(n, 1, tops[n + 1][1]), at(n, 1, ledgeTop1), n0, n1, upperColour);
      // 庇：上面・外の面・下面。
      const out = form.ledgeProjectionM;
      quad(at(n, 0, ledgeBottom0, out), at(n, 0, ledgeTop0, out), at(n, 1, ledgeTop1, out), at(n, 1, ledgeBottom1, out), n0, n1, upperColour);
      quad(at(n, 0, ledgeTop0, out), at(n, 0, ledgeTop0), at(n, 1, ledgeTop1), at(n, 1, ledgeTop1, out), [0, 1, 0], [0, 1, 0], upperColour);
      quad(at(n, 0, ledgeBottom0), at(n, 0, ledgeBottom0, out), at(n, 1, ledgeBottom1, out), at(n, 1, ledgeBottom1), [0, -1, 0], [0, -1, 0], upperColour);
      // 庇の両端（隣が無地の壁のとき）は閉じる。
      for (const [end, open] of [[0, n === 0 ? (closed ? !detailed.at(-1) : true) : !detailed[n - 1]], [1, n === chain.length - 1 ? (closed ? !detailed[0] : true) : !detailed[n + 1]]] as Array<[number, boolean]>) {
        if (!open) continue;
        const top = end ? ledgeTop1 : ledgeTop0; const bottom = end ? ledgeBottom1 : ledgeBottom0;
        const tx = tops[n + 1][0] - tops[n][0]; const tz = tops[n + 1][2] - tops[n][2]; const length = Math.hypot(tx, tz) || 1;
        const face = end ? [tx / length, 0, tz / length] : [-tx / length, 0, -tz / length];
        if (end) quad(at(n, 1, bottom, out), at(n, 1, top, out), at(n, 1, top), at(n, 1, bottom), face, face, upperColour);
        else quad(at(n, 0, bottom), at(n, 0, top), at(n, 0, top, out), at(n, 0, bottom, out), face, face, upperColour);
      }
      // 目地と窓：壁の面から少し浮かせた暗い帯。列に沿った位置 [from, to]（m）のうち、この辺にかかる分だけ。
      const s0 = along[n]; const s1 = along[n + 1]; const span = s1 - s0;
      if (span < 1e-6) continue;
      const LIFT = 0.03;
      const strip = (from: number, to: number, bottomBelow: (n: number, t: number) => number, topBelow: (n: number, t: number) => number, colour: THREE.Color, lift = LIFT) => {
        const a = Math.max(from, s0); const b = Math.min(to, s1);
        if (b - a < 1e-4) return;
        const ta = (a - s0) / span; const tb = (b - s0) / span;
        quad(at(n, ta, bottomBelow(n, ta), lift), at(n, ta, topBelow(n, ta), lift), at(n, tb, topBelow(n, tb), lift), at(n, tb, bottomBelow(n, tb), lift), n0, n1, colour);
      };
      const ledgeTopAt = (m: number, t: number) => mix(smoothTop[m], smoothTop[m + 1], t) - form.upperBandM;
      const wallTopAt = (m: number, t: number) => mix(tops[m][1], tops[m + 1][1], t);
      const groundAt = (m: number, t: number) => mix(feet[m][1], feet[m + 1][1], t);
      const slitTopAt = (m: number, t: number) => ledgeTopAt(m, t) + form.slitSillM + form.slitHeightM;
      const half = form.jointWidthM / 2;
      // 横の目地：窓の上の線、そこから天端までの真ん中、庇から下の板の段。地面より下になる段は出さない。
      const level = (heightAt: (m: number, t: number) => number, colour: THREE.Color) => {
        if (heightAt(n, 0.5) - half <= groundAt(n, 0.5) + 0.2 || heightAt(n, 0.5) + half >= wallTopAt(n, 0.5)) return;
        strip(s0, s1, (m, t) => heightAt(m, t) - half, (m, t) => heightAt(m, t) + half, colour);
      };
      level(slitTopAt, upperJoint);
      level((m, t) => (slitTopAt(m, t) + mix(smoothTop[m], smoothTop[m + 1], t)) / 2, upperJoint);
      for (const below of form.lowerJointsBelowLedgeM) level((m, t) => ledgeTopAt(m, t) - form.ledgeDepthM - below, lowerJoint);
      // 縦の目地（スパンごと）と窓。スパンの番号は、その輪の列の始まりから数える（実物のどのスパンに窓が
      // あるかは合わせていない）。
      for (let bay = Math.floor(s0 / form.bayM); bay * form.bayM < s1; bay += 1) {
        const start = bay * form.bayM;
        strip(start - half, start + half, (m, t) => groundAt(m, t), (m, t) => ledgeTopAt(m, t) - form.ledgeDepthM, lowerJoint);
        strip(start - half, start + half, ledgeTopAt, wallTopAt, upperJoint);
        if (((bay % form.slitPeriodBays) + form.slitPeriodBays) % form.slitPeriodBays !== 0) continue;
        const width = form.slitWidthBays * form.bayM;
        for (const from of [start, start + form.bayM - width]) strip(from, from + width, (m, t) => ledgeTopAt(m, t) + form.slitSillM, slitTopAt, recessColour, LIFT * 2);
      }
    }
  }
  const make = (values: number[]) => {
    if (!values.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(values, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  };
  const wallGeometry = make(walls);
  wallGeometry?.setAttribute("normal", new THREE.Float32BufferAttribute(wallNormals, 3));
  wallGeometry?.setAttribute("color", new THREE.Float32BufferAttribute(wallColours, 3));
  return { roof: make(roof), walls: wallGeometry };
}

/**
 * 外挿した桁の路面標示（宣言値）。隣のbridの床版写真には車線が白く写っている
 * ので、無地のままだとつなぎ目で路面が変わって見える。位置は測っていない：
 * 外側線は縁から0.35 mの実線、車線境界線は首都高の標準（8 m引いて12 mあける
 * 破線）。車線数はOSMの `lanes`、無ければ幅÷3.5 m。
 */
export const DERIVED_DECK_MARKING = Object.freeze({
  basis: "declared",
  lineWidthM: 0.15,
  edgeInsetM: 0.35,
  dashM: 8,
  gapM: 12,
  laneWidthM: 3.5,
  /** 航空写真で白線がぼけて写る明るさ（sRGB）。真っ白にすると写真の側より目立つ。 */
  rgb: [0.62, 0.62, 0.6] as const,
});

export function buildDeckMarkingGeometry(
  deck: DerivedDeckRoad & { lanes?: number },
  heightAt: (x: number, z: number) => number | null,
): THREE.BufferGeometry | null {
  const { polyline } = deck;
  if (polyline.length < 2) return null;
  const m = DERIVED_DECK_MARKING;
  const lanes = Math.max(1, deck.lanes ?? Math.round(deck.widthM / m.laneWidthM));
  // 線ごとの横位置（左の縁まで left、右の縁まで right の所での、中心線から左への距離）と、破線かどうか。
  const lines: Array<{ offset: (left: number, right: number) => number; dashed: boolean }> = [
    { offset: (_left, right) => -right + m.edgeInsetM, dashed: false },
    { offset: (left) => left - m.edgeInsetM, dashed: false },
  ];
  for (let i = 1; i < lanes; i += 1) lines.push({ offset: (left, right) => -right + ((left + right) * i) / lanes, dashed: true });
  const edgeAt = (i: number): [number, number] => deck.deckEdgesM?.[i] ?? [deck.widthM / 2, deck.widthM / 2];
  const out: number[] = [];
  const lift = 0.03;
  for (const line of lines) {
    let s = 0;
    for (let i = 0; i + 1 < polyline.length; i += 1) {
      const [ax, az] = polyline[i]; const [bx, bz] = polyline[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 1e-6) continue;
      const tx = (bx - ax) / length; const tz = (bz - az) / length;
      const ox = -tz; const oz = tx;
      // この区間の中で線を引く範囲 [t0, t1]（m）を並べる。
      const pieces: Array<[number, number]> = [];
      if (!line.dashed) pieces.push([0, length]);
      else {
        const period = m.dashM + m.gapM;
        let t = 0;
        while (t < length) {
          const phase = (s + t) % period;
          if (phase < m.dashM) {
            const end = Math.min(length, t + (m.dashM - phase));
            pieces.push([t, end]);
            t = end;
          } else t += period - phase;
        }
      }
      for (const [t0, t1] of pieces) {
        if (t1 - t0 < 0.05) continue;
        const [l0, r0] = edgeAt(i); const [l1, r1] = edgeAt(i + 1);
        const corner = (t: number, side: number) => {
          const f = t / length;
          const offset = line.offset(l0 + (l1 - l0) * f, r0 + (r1 - r0) * f);
          const cx = ax + tx * t + ox * (offset + (side * m.lineWidthM) / 2);
          const cz = az + tz * t + oz * (offset + (side * m.lineWidthM) / 2);
          const centre = heightAt(ax + tx * t, az + tz * t);
          if (centre === null) return null;
          // 横の傾き：中心から縁までの高さの差を、線の位置で比例に配る。
          const [rl0, rr0] = deck.deckEdgeRiseM?.[i] ?? [0, 0]; const [rl1, rr1] = deck.deckEdgeRiseM?.[i + 1] ?? [0, 0];
          const leftReach = l0 + (l1 - l0) * f; const rightReach = r0 + (r1 - r0) * f;
          const riseL = rl0 + (rl1 - rl0) * f; const riseR = rr0 + (rr1 - rr0) * f;
          const rise = offset >= 0 ? (leftReach > 0 ? (riseL * offset) / leftReach : 0) : (rightReach > 0 ? (riseR * -offset) / rightReach : 0);
          return [cx, centre + rise + lift, cz];
        };
        const a = corner(t0, -1); const b = corner(t0, 1); const c = corner(t1, 1); const d = corner(t1, -1);
        if (!a || !b || !c || !d) continue;
        out.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
      s += length;
    }
  }
  if (!out.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}
