// split the 1969 edition's streets and buildings into route 250 m
// tiles, the way the modern edition already ships.
//
//   node content/tamaden-1969/scripts/build-runtime-historical-tiles.mjs [--write]
//
// Run it last: after build-runtime-corridor.mjs (streets) and
// fit-buildings-to-roads.mjs (buildings). The two whole-corridor packages stay
// where they are - every authoring tool, the fit, the plan boards and the
// tests read them - and this only cuts the copy the browser fetches.
//
// Why now. The 1969 edition fetched both whole before it could draw: 116 KB of
// streets and 42 KB of buildings (gzip), and F03 roughly doubles the corridor.
// The modern edition starts on a fraction of that by holding the tiles around
// the train and the camera.
//
// How it is cut is the modern edition's rule, unchanged:
//  - a street goes into ONE tile by route distance; a street spanning two or
//    more tiles (the 246 carriageway, 道玄坂) goes into `base` and is always
//    loaded, or the road being driven on would vanish at a tile edge;
//  - a junction face goes to the tile of its centre;
//  - the two decisions that need the WHOLE network are baked into each road
//    here (2026-10-26): whether it runs along the 玉川通り carriageway ribbon
//    (`alongLine`), and which of its footway quads land on another street or a
//    junction (`footwayPavedQuads`). Before, the browser rebuilt every loaded
//    tile's streets whenever the tile window moved so that a footway would not
//    break at a tile edge, which stalled a frame for up to a second. With the
//    decisions baked a tile builds on its own, against the whole network, so
//    there is no seam either;
//  - a building goes to the tile of its centre. Which face carries the shopfront
//    needs the neighbours, so it is decided here over every building and added
//    to the row as a tenth field (lib/shop-fronts.mjs, 2026-12-24). The roof tone
//    measured on the aerial photograph is the eleventh (measure-roof-tones.mjs).
//
// One thing is not cut. The ground's "plotness" tint (block interior vs street
// frontage, see buildTerrainGeometry) is measured from EVERY street; with tiles
// the browser no longer holds every street, so it is measured here, once per
// terrain grid node, and shipped with the index.
import { gzipSync } from "node:zlib";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { footwayPavedQuads, makeFootwayPavingTest, roadRunsAlongRibbon } from "../runtime/corridorFabric.ts";
import { landmarkOutlines } from "./lib/layer-a-outlines.mjs";
import { shopFronts } from "./lib/shop-fronts.mjs";
import { SPINE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts"; // the whole traced line

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../..");
const PUBLIC_DIR = resolve(REPO_ROOT, "public/tamaden-1969");
const OUT_DIR = resolve(PUBLIC_DIR, "historical");
const WRITE = process.argv.includes("--write");
const TILE_M = 250;

const streets = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-streets-osm-v1.json"), "utf8"));
const buildings = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "buildings-runtime-v1.json"), "utf8"));
const corridor = JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-runtime-v1.json"), "utf8"));
const roofTones = new Map(JSON.parse(readFileSync(resolve(__dirname, "../reference/geospatial-derived/tamaden-roof-tones-v1.json"), "utf8")).roofs.map(([x, z, tone]) => [`${x},${z}`, tone]));
const untoned = buildings.buildings.filter((b) => !roofTones.has(`${b[0]},${b[1]}`)).length;
if (untoned) console.warn(`屋根の明るさを測っていない棟が ${untoned} 棟ある（measure-roof-tones.mjs --write を先に走らせる）`);

const tileCount = Math.ceil(ROUTE_LENGTH / TILE_M);
const tileOf = (distanceM) => Math.max(0, Math.min(tileCount - 1, Math.floor(distanceM / TILE_M)));
const routeSpan = (points) => {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, z] of points) {
    const { distanceM } = routeReferenceFor(x, z);
    lo = Math.min(lo, distanceM);
    hi = Math.max(hi, distanceM);
  }
  return [lo, hi];
};

// ---- streets ------------------------------------------------------------------
// The baked decisions (see the header). Same functions the runtime falls back
// to, evaluated against every street and junction rather than the loaded ones.
const pavingTest = makeFootwayPavingTest(streets.roads, streets.junctions);
const withDecisions = (road) => {
  const out = { ...road };
  if (roadRunsAlongRibbon(road, streets.routeRibbonSpans ?? [], routeReferenceFor)) out.alongLine = true;
  if (streets.footway && road.widthM >= streets.footway.minStreetWidthM) out.footwayPavedQuads = footwayPavedQuads(road, streets.footway, pavingTest);
  return out;
};
const baseRoads = [];
const tileRoads = Array.from({ length: tileCount }, () => []);
for (const original of streets.roads) {
  const road = withDecisions(original);
  const [lo, hi] = routeSpan(road.polyline);
  if (tileOf(lo) !== tileOf(hi)) baseRoads.push(road);
  else tileRoads[tileOf(lo)].push(road);
}
const tileJunctions = Array.from({ length: tileCount }, () => []);
for (const junction of streets.junctions) tileJunctions[tileOf(routeReferenceFor(junction.x, junction.z).distanceM)].push(junction);

// ---- ground plotness, per terrain grid node -------------------------------------
// Exactly the function TrainSimulator.tsx evaluated in the browser before
// every street's polyline sampled about every 8 m, distance to the
// nearest sample, smoothstep from 8 m (street) to 26 m (block interior).
const PLOT_FULL_M = 26;
const PLOT_NONE_M = 8;
const roadPoints = [];
for (const road of streets.roads) {
  for (let i = 0; i < road.polyline.length - 1; i += 1) {
    const [ax, az] = road.polyline[i];
    const [bx, bz] = road.polyline[i + 1];
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 8));
    for (let k = 0; k < steps; k += 1) roadPoints.push([ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps]);
  }
}
const CELL = 30;
const pointGrid = new Map();
for (const p of roadPoints) {
  const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
  if (!pointGrid.has(k)) pointGrid.set(k, []);
  pointGrid.get(k).push(p);
}
const plotnessAt = (x, z) => {
  // Only points within PLOT_FULL_M matter: beyond that the tint is already 1.
  let best = Infinity;
  const gx = Math.floor(x / CELL);
  const gz = Math.floor(z / CELL);
  for (let i = gx - 1; i <= gx + 1; i += 1) {
    for (let j = gz - 1; j <= gz + 1; j += 1) {
      for (const [px, pz] of pointGrid.get(`${i},${j}`) ?? []) best = Math.min(best, (x - px) ** 2 + (z - pz) ** 2);
    }
  }
  if (best < PLOT_NONE_M * PLOT_NONE_M) return 0;
  const d = Math.sqrt(best);
  const t = Math.max(0, Math.min(1, (d - PLOT_NONE_M) / (PLOT_FULL_M - PLOT_NONE_M)));
  return t * t * (3 - 2 * t);
};
const { originX, originZ, stepM, cols, rows } = corridor.heightGrid;
// 16 levels, one hex digit per node. The tint it drives spans URBAN→PLOT, a
// difference of at most 0.08 in any channel, so a 1/15 step moves a colour by
// 0.005 — about 1/200, below what an 8-bit display shows. Bytes as base64 did
// not compress (23 KB gzip for the index) and as a JSON number array grew
// (26 KB); a hex string is mostly long runs of "0" and "f" and does.
let plotHex = "";
for (let j = 0; j < rows; j += 1) {
  for (let i = 0; i < cols; i += 1) plotHex += Math.round(plotnessAt(originX + i * stepM, originZ + j * stepM) * 15).toString(16);
}
const groundPlotness = {
  note: "建物の多い所の地面の色（buildTerrainGeometry の plotness）。全街路から測るので、タイル化の前に格子点ごとに測って持たせる。16段階（16進1文字、0=街路沿い、f=街区の内側）、地形の heightGrid と同じ格子",
  originX, originZ, stepM, cols, rows,
  levels: 16,
  hex: plotHex,
};

// ---- buildings ------------------------------------------------------------------
const tileBuildings = Array.from({ length: tileCount }, () => []);
const fronts = shopFronts({ rows: buildings.buildings, streets, routeRef: routeReferenceFor, solids: landmarkOutlines().map((o) => o.ring) });
buildings.buildings.forEach((b, i) => tileBuildings[tileOf(routeReferenceFor(b[0] / 100, b[1] / 100).distanceM)].push([...b.slice(0, 8), b[8] ?? 0, fronts[i], Math.round((roofTones.get(`${b[0]},${b[1]}`) ?? 0) / 5)]));

// ---- payloads -------------------------------------------------------------------
const { roads: _r, junctions: _j, ...streetShared } = streets;
const streetTiles = tileRoads.map((roads, id) => ({
  schemaVersion: streets.schemaVersion,
  id: `tamaden-historical-streets-osm-tile-${id}`,
  frame: streets.frame,
  licence: streets.licence,
  roads,
  junctions: tileJunctions[id],
}));
const streetBase = {
  schemaVersion: streets.schemaVersion,
  id: "tamaden-historical-streets-osm-base-v1",
  frame: streets.frame,
  licence: streets.licence,
  note: "2タイル以上にまたがる道路。窓から外れて消えると走っている道が無くなるので常に読む。",
  roads: baseRoads,
  junctions: [],
};
const streetIndex = {
  ...streetShared,
  id: "tamaden-historical-streets-osm-index-v1",
  wholePackage: "corridor-streets-osm-v1.json",
  tileLengthM: TILE_M,
  totals: { roads: streets.roads.length, junctions: streets.junctions.length },
  // 焼き込んだ判定。ランタイムはこれがあるとき、道路の alongLine（無ければ false）と
  // footwayPavedQuads を使い、読み込んだタイルだけで判定し直さない。
  bakedDecisions: ["alongLine", "footwayPavedQuads"],
  base: { path: "streets-base.json", roadCount: baseRoads.length },
  tiles: streetTiles.map((t, id) => ({ id, fromM: id * TILE_M, toM: Math.min(ROUTE_LENGTH, (id + 1) * TILE_M), path: `streets-${id}.json`, roadCount: t.roads.length, junctionCount: t.junctions.length })),
  groundPlotness,
};
const { buildings: _b, ...buildingShared } = buildings;
const buildingTiles = tileBuildings.map((list, id) => ({ id: `tamaden-historical-buildings-tile-${id}`, buildings: list }));
const buildingIndex = {
  ...buildingShared,
  id: "tamaden-historical-buildings-index-v1",
  wholePackage: "buildings-runtime-v1.json",
  tileLengthM: TILE_M,
  totals: { buildings: buildings.buildings.length },
  // 焼き込んだ判定：行の10番目が、店先を付ける面（0 無し、1 局所+X、2 −X、3 +Z、4 −Z）。
  // 11番目が、空中写真で測った屋根の明るさ（0〜255 を5で割った値、0 は測っていない）。
  bakedDecisions: ["shopFront", "roofTone"],
  tiles: buildingTiles.map((t, id) => ({ id, fromM: id * TILE_M, toM: Math.min(ROUTE_LENGTH, (id + 1) * TILE_M), path: `buildings-${id}.json`, buildingCount: t.buildings.length })),
};

// ---- report -----------------------------------------------------------------------
const gz = (v) => gzipSync(JSON.stringify(v), { level: 9 }).length;
const sIndex = gz(streetIndex);
const sBase = gz(streetBase);
const sTiles = streetTiles.map(gz);
const bIndex = gz(buildingIndex);
const bTiles = buildingTiles.map(gz);
console.log(`streets: ${streets.roads.length} roads -> base ${baseRoads.length} + tiles ${tileRoads.map((t) => t.length).join("/")}; junctions ${tileJunctions.map((t) => t.length).join("/")}`);
console.log(`  gzip index ${sIndex} (plotness含む), base ${sBase}, tiles ${sTiles.join("/")}; 一括 ${gz(streets)}`);
console.log(`buildings: ${buildings.buildings.length} -> tiles ${tileBuildings.map((t) => t.length).join("/")}`);
console.log(`  店先の付く棟 ${fronts.filter(Boolean).length}`);
console.log(`  gzip index ${bIndex}, tiles ${bTiles.join("/")}; 一括 ${gz(buildings)}`);
const startTiles = [0, 1];
const initial = sIndex + sBase + bIndex + startTiles.reduce((a, id) => a + sTiles[id] + bTiles[id], 0);
console.log(`初回転送（両index＋街路base＋起点タイル2枚ずつ）: gzip ${initial}（一括なら ${gz(streets) + gz(buildings)}）`);
console.log(`走行中の追加転送: 最大 gzip ${Math.max(...sTiles.map((s, i) => s + bTiles[i]))} / タイル`);

if (WRITE) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(resolve(OUT_DIR, "streets-index.json"), JSON.stringify(streetIndex));
  writeFileSync(resolve(OUT_DIR, "streets-base.json"), JSON.stringify(streetBase));
  streetTiles.forEach((t, id) => writeFileSync(resolve(OUT_DIR, `streets-${id}.json`), JSON.stringify(t)));
  writeFileSync(resolve(OUT_DIR, "buildings-index.json"), JSON.stringify(buildingIndex));
  buildingTiles.forEach((t, id) => writeFileSync(resolve(OUT_DIR, `buildings-${id}.json`), JSON.stringify(t)));
  console.log(`\nwrote ${OUT_DIR} (streets index/base/0..${tileCount - 1}, buildings index/0..${tileCount - 1}; streets are ODbL 1.0, © OpenStreetMap contributors)`);
} else {
  console.log("\n(dry run — --write で public/tamaden-1969/historical/ へ書く)");
}
