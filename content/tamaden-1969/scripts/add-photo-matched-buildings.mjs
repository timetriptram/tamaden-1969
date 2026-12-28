// Add buildings that the photographs show but the aerial trace does not have.
//
//   node content/tamaden-1969/scripts/add-photo-matched-buildings.mjs [--write]
//
// 2026-10-29, from the photo 東急フォトミュージアム 品番02088001900 (道玄坂上 1968): a
// row of shops stands between the south-east pavement of 道玄坂 and the north
// retaining wall of the 専用軌道. The sim had bare ground there - on the aerial
// the plot is a thin triangle whose roofs cannot be split building by building.
// Each building and its reason are in REF-WRD-PHOTO-MATCHED-BUILDINGS.
//
// Works on the SHIPPED package, like drop-buildings-under-context-rail.mjs,
// because rebuilding it from the working file would undo fit-buildings-to-roads.
// The rows go at the end of the 渋谷—大橋 rows (before extension.fromIndex). A
// re-run replaces the rows the previous run added. Re-run
// build-runtime-historical-tiles.mjs afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { makeHeightSampler } from "../runtime/corridorFabric.ts";
import { photoMatchedRows } from "./lib/photo-matched-rows.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PKG_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json");
const SOURCE_ID = "REF-WRD-PHOTO-MATCHED-BUILDINGS";
const WRITE = process.argv.includes("--write");

const readJson = (relative) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, relative), "utf8"));
const source = readJson(`reference/annotations/${SOURCE_ID}.json`);
const typology = readJson("reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json");
const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const corridor = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-runtime-v1.json"), "utf8"));
const heightAt = makeHeightSampler(corridor.heightGrid);

// Same encoding and ground sampling as build-runtime-buildings.mjs: groundY is
// the highest of the corners and edge midpoints, the plinth carries the
// building down to the lowest.
function encode(b) {
  const type = typology.types.find((t) => t.id === b.typeId);
  const typeIndex = pkg.types.findIndex((t) => t.id === b.typeId);
  if (!type || typeIndex < 0) throw new Error(`${b.id}: unknown type ${b.typeId}`);
  // A height measured in the photograph wins over storeys x the typology's storey height.
  const heightM = b.heightM ?? Math.round(b.storeys * (type.storeyHeightM ?? typology.storeyHeightM) * 10) / 10;
  const rad = (b.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const hw = b.widthM / 2;
  const hd = b.depthM / 2;
  const heights = [];
  for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]]) {
    const h = heightAt(b.x + hz * lx + hx * lz, b.z - hx * lx + hz * lz);
    if (h !== null) heights.push(h);
  }
  if (!heights.length) throw new Error(`${b.id}: outside the DEM`);
  const top = Math.max(...heights);
  const plinthM = top - Math.min(...heights);
  return [
    Math.round(b.x * 100),
    Math.round(b.z * 100),
    Math.round((((b.headingDeg % 360) + 360) % 360) * 2),
    Math.round(b.widthM * 100),
    Math.round(b.depthM * 100),
    Math.round(top * 20),
    typeIndex,
    Math.round(heightM * 10),
    Math.round(plinthM * 20),
  ];
}

const buildings = source.groups.flatMap((group) => group.buildings);
const rows = buildings.map(encode);
for (const [i, b] of buildings.entries()) console.log(`  ${b.id}: (${b.x}, ${b.z}) ${b.typeId} ${b.storeys}F ${rows[i][7] / 10} m, ground ${rows[i][5] / 20} m`);

const previous = pkg.provenance.photoMatched?.rows ?? [];
const wasAdded = photoMatchedRows(pkg);
const fromIndex = pkg.extension?.fromIndex ?? pkg.buildings.length;
const running = pkg.buildings.slice(0, fromIndex).filter((row) => !wasAdded(row));
// 前に足した行が、延伸の行（fromIndex から後ろ）に混じっていることがある。どちらからも外す。
const extension = pkg.buildings.slice(fromIndex).filter((row) => !wasAdded(row));
const removed = pkg.buildings.length - running.length - extension.length;
if (removed !== previous.length) throw new Error(`前回足した ${previous.length} 行のうち ${removed} 行しか見つからない`);
if (!WRITE) {
  console.log(`dry run: ${removed} previous rows replaced by ${rows.length}; pass --write to update the package`);
  process.exit(0);
}
pkg.buildings = [...running, ...rows, ...extension];
if (pkg.extension) {
  pkg.extension.fromIndex = running.length + rows.length;
  if (pkg.extension.count !== undefined) pkg.extension.count = extension.length;
}
pkg.provenance.photoMatched = {
  basis: "photo-matched",
  sourceId: SOURCE_ID,
  addedCount: rows.length,
  addedBy: "content/tamaden-1969/scripts/add-photo-matched-buildings.mjs",
  ids: buildings.map((b) => b.id),
  rows,
  note: "航空写真のtraceに無いが実写に写っている建物を、1棟ずつ写真と街路の面から外形を決めて足した。位置と階数の根拠は sourceId の各group。再実行すると前回分を置き換える。",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
