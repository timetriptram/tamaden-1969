// Build the shippable building package from the traced working data.
//
//   node content/tamaden-1969/scripts/build-runtime-buildings.mjs [--write]
//
// The building geometry traced off the 1961-69 aerial ships as our own derived
// data, limited to quantised rectangle parameters - never the imagery, the
// segmentation masks or the intermediate rasters
// (reference/licenses/GEOSPATIAL_BATCH_2026-08-09.md). The
// working file is 840 KB, but almost all of that is provenance the runtime has
// no use for: source ids, geodetic duplicates of the local coordinates, the
// watershed segmentation's own measurements, per-attribute basis records. What
// actually has to reach the browser is where each building stood, how big it
// was, which way it faced, and which typology it resolved to.
//
// Separate from build-runtime-corridor.mjs on purpose. The corridor package is
// PLATEAU-derived; this one is aerial-derived. Different provenance,
// different attribution, and either
// can be regenerated without touching the other.
//
// Where each building stood is read off the aerial; the storeys, height and
// roof form are NOT. They come from the four layers in 作業のノート（公開していない）
// and are mostly assumptions. The package
// keeps that split visible so the runtime never presents one as the other.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { resolveAll, summarise } from "./lib/resolve-buildings.mjs";
import { makeHeightSampler } from "../runtime/corridorFabric.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const OUT_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json");
const WRITE = process.argv.includes("--write");
// `--append-extension` resolves the 大橋—三軒茶屋 extraction and appends
// it to the SHIPPED package, leaving the 渋谷—大橋 rows exactly as they are.
// Those rows have been through fit-buildings-to-roads.mjs several times since
// they were built; rebuilding them from the working file would undo that.
// Re-running replaces the previously appended rows (`extension.fromIndex`).
const APPEND_EXTENSION = process.argv.includes("--append-extension");

const readJson = (rel) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, rel), "utf8"));

const measured = readJson(APPEND_EXTENSION
  ? "reference/geospatial-derived/tamaden-extension-buildings-v1.json"
  : "reference/geospatial-derived/tamaden-corridor-buildings-v1.json").buildings;
const typology = readJson("reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json");
const overridesDoc = readJson("reference/annotations/REF-WRD-BUILDING-OVERRIDES.json");
const resolved = resolveAll(measured, typology, overridesDoc.overrides ?? overridesDoc);

// ---- ground a building on its whole footprint, not on one point ----
//
// The traced working data carries ONE ground height per building, sampled at
// the footprint centre (extract-buildings-1969.mjs). On level ground that is
// exactly right. On a slope it is not: the corners of the rectangle sit at
// different heights, so a building placed at its centre height has its uphill
// side driven into the ground. Measured on this corridor 2026-08-25, 1,075 of
// 2,566 buildings (41.9%) had at least one corner above their own base - median
// 0.12 m, p90 1.20 m, worst 7.23 m - which is what reads as buildings sunk into
// the side streets, since a street running along the uphill side lays its
// tarmac over the buried wall.
//
// Ship two numbers instead of one, both measured off the same corridor DEM the
// terrain itself is drawn from:
//   groundY  = the HIGHEST corner, so no part of the footprint is ever buried;
//   plinthM  = highest minus lowest, so the building can be carried down to the
//              lowest corner and never floats on the downhill side.
// A building on a slope then meets the ground on all four sides, which is what
// a real foundation does. The plinth is geometry required by the terrain, not a
// claim about the building's architecture.
const corridor = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "../../public/tamaden-1969/corridor-runtime-v1.json"), "utf8"));
const heightAt = makeHeightSampler(corridor.heightGrid);

let regrounded = 0;
let maxPlinth = 0;
let noTerrain = 0;
for (const b of resolved) {
  const rad = (b.placement.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const hw = b.widthM / 2;
  const hd = b.depthM / 2;
  const heights = [];
  // corners plus edge midpoints: a long wall can cross a ridge between corners
  for (const [lx, lz] of [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]]) {
    const wx = b.placement.x + hz * lx + hx * lz;
    const wz = b.placement.z - hx * lx + hz * lz;
    const h = heightAt(wx, wz);
    if (h !== null) heights.push(h);
  }
  if (!heights.length) { noTerrain += 1; b.plinthM = 0; continue; }
  const top = Math.max(...heights);
  const bottom = Math.min(...heights);
  b.plinthM = Math.round((top - bottom) * 100) / 100;
  if (Math.abs(top - b.groundY) > 0.005) regrounded += 1;
  b.groundY = Math.round(top * 100) / 100;
  if (b.plinthM > maxPlinth) maxPlinth = b.plinthM;
}
console.log(`regrounded on the footprint: ${regrounded} of ${resolved.length} buildings moved off their centre-sampled base`);
console.log(`  plinth depth: max ${maxPlinth.toFixed(2)} m, ${resolved.filter((b) => b.plinthM > 0.5).length} buildings over 0.5 m`);
if (noTerrain) console.log(`  ${noTerrain} buildings outside DEM coverage kept their original base`);

// Type table, so each building carries an index rather than repeating the roof
// form and material names 2,598 times.
const shipped = APPEND_EXTENSION ? JSON.parse(readFileSync(OUT_PATH, "utf8")) : null;
const typeIds = [...new Set([...(shipped?.types.map((t) => t.id) ?? []), ...resolved.map((b) => b.typeId)])];
const types = typeIds.map((id) => {
  const known = shipped?.types.find((t) => t.id === id);
  if (known) return known;
  const sample = resolved.find((b) => b.typeId === id);
  return {
    id,
    roofForm: sample.roofForm,
    roofPitchDeg: sample.roofPitchDeg,
    parapetHeightM: sample.parapetHeightM,
    eavesOverhangM: sample.eavesOverhangM,
    roofMaterial: sample.roofMaterial,
    facadeMaterial: sample.facadeMaterial,
  };
});
const typeIndex = new Map(typeIds.map((id, index) => [id, index]));

// Quantisation. Every step here is far finer than the 0.97 m/px the aerial can
// resolve, so nothing measurable is lost; the point is to stop shipping
// float noise that gzip cannot compress.
//   x, z, width, depth : 1 cm      heading : 0.5 deg
//   groundY            : 5 cm      height  : 10 cm    plinth : 5 cm
const rows = resolved.map((b) => [
  Math.round(b.placement.x * 100),
  Math.round(b.placement.z * 100),
  Math.round(((b.placement.headingDeg % 360) + 360) % 360 * 2),
  Math.round(b.widthM * 100),
  Math.round(b.depthM * 100),
  Math.round(b.groundY * 20),
  typeIndex.get(b.typeId),
  Math.round(b.heightM * 10),
  Math.round((b.plinthM ?? 0) * 20),
]);

const runningRouteRows = shipped ? shipped.buildings.slice(0, shipped.extension?.fromIndex ?? shipped.buildings.length) : null;
const pkg = shipped ? {
  ...shipped,
  types,
  extension: {
    fromIndex: runningRouteRows.length,
    count: rows.length,
    source: "reference/geospatial-derived/tamaden-extension-buildings-v1.json",
    note: "F03-3。大橋—三軒茶屋の建物はこの位置から後ろ。渋谷—大橋の行は当てはめ済みのまま触らない。",
  },
  buildings: [...runningRouteRows, ...rows],
} : {
  schemaVersion: "0.1.0",
  id: "tamaden-corridor-buildings-runtime-v1",
  frame: "tamaden-local-enu-v1",
  attribution: {
    footprints: "国土地理院 1961–1969年空中写真（GEO-GSI-ORT-02）を判読して作成",
    note:
      "建物の在りかと大きさは空中写真から読み、向きと外形は道に合わせて整えた、作ったデータである。"
      + "階数・高さ・屋根の形は空中写真から読めず、建物の型から置いた仮定である。",
    sourceMasterIds: ["GEO-GSI-ORT-02"],
  },
  provenance: {
    footprint: { basis: "measured", note: "z17航空写真をwatershed分割し屋根ごとに最小面積矩形を当てた" },
    storeys: { basis: "assumed", note: "REF-WRD-BUILDING-TYPOLOGY の面積→類型ラダー。個別実測ではない" },
    storeyHeight: {
      basis: "assumed-calibrated-to-measured-sample",
      sourceId: "REF-WRD-STOREY-HEIGHT-CALIBRATION",
      note: "階数に掛ける階高。同一回廊のPLATEAU実測699棟の『階数→総高』中央値へ、屋根の積み上がりを含めて当てはめた。1969年の建物を測ったのではなく、階高という建て方の定数を移してある",
    },
    roofForm: { basis: "assumed", note: "同上。類型に属する属性" },
    groundY: { basis: "derived", note: "PLATEAU回廊DEMをfootprintの四隅と辺中点でsampleした最高点。中心1点sampleだと斜面で上り側が地面へ埋まるため改めた" },
    plinth: { basis: "derived", note: "同じsample群の最高点と最低点の差。建物を最低点まで下ろして下り側の浮きを防ぐためのgeometryであり、実在の基礎の高さを主張するものではない" },
  },
  quantisation: {
    fields: ["xCm", "zCm", "headingHalfDeg", "widthCm", "depthCm", "groundY5Cm", "typeIndex", "heightDm", "plinth5Cm"],
    note: "いずれの刻みも航空写真の分解能0.97 m/pxを大きく下回るため、情報は落ちていない",
  },
  types,
  buildings: rows,
};

const json = JSON.stringify(pkg);
const gzip = gzipSync(Buffer.from(json), { level: 9 });
console.log(`buildings package: ${pkg.buildings.length} buildings (${rows.length} built here), ${types.length} types`);
console.log(`  raw   ${json.length.toLocaleString()} bytes`);
console.log(`  gzip  ${gzip.length.toLocaleString()} bytes`);
console.log(`  summary ${JSON.stringify(summarise(resolved))}`);

if (WRITE) {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  writeFileSync(OUT_PATH, `${json}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
} else {
  console.log("\n--write を付けると public/tamaden-1969/ へ書き込みます。");
}
