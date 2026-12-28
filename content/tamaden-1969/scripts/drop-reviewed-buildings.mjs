// Remove shipped building rows that a photo review found standing where there
// was no building (REF-WRD-BUILDING-OVERRIDES `removals`).
//
//   node content/tamaden-1969/scripts/drop-reviewed-buildings.mjs [--write]
//
// 2026-11-01, 渋谷駅西口 (review B): three traced footprints on the west exit
// road, which the 1963 and 1966 single photos show as open road surface.
//
// Works on the SHIPPED package rather than the working file, because rebuilding
// the package from the working file would undo fit-buildings-to-roads.mjs. A row
// is named by its centre in the package: the regularise step splits and trims
// footprints, so rows do not map one-to-one onto traced building ids. Running it
// again finds nothing more to drop.
// Re-run build-runtime-historical-tiles.mjs afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { photoMatchedRows } from "./lib/photo-matched-rows.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PKG_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json");
const OVERRIDES_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-BUILDING-OVERRIDES.json");
const WRITE = process.argv.includes("--write");
/** Centres are written to 1 cm; the package stores 1 cm. */
const MATCH_M = 0.05;

const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const removals = JSON.parse(readFileSync(OVERRIDES_PATH, "utf8")).removals ?? [];

const dropped = [];
// A photo-matched row (add-photo-matched-buildings.mjs) may stand on the centre
// of the row it replaced, so it is never a candidate here.
const photoMatched = photoMatchedRows(pkg);
const kept = pkg.buildings.filter((row) => {
  if (photoMatched(row)) return true;
  const x = row[0] / 100;
  const z = row[1] / 100;
  const hit = removals.find((r) => r.centres.some(([cx, cz]) => Math.hypot(cx - x, cz - z) <= MATCH_M));
  if (hit) dropped.push({ x, z, removal: hit.id, typeIndex: row[6], heightM: row[7] / 10 });
  return !hit;
});

console.log(`${dropped.length} rows named by removals:`);
for (const d of dropped) console.log(`  (${d.x.toFixed(2)}, ${d.z.toFixed(2)}) ${pkg.types[d.typeIndex].id} ${d.heightM} m  [${d.removal}]`);
if (!WRITE) {
  console.log("dry run; pass --write to update the package");
  process.exit(0);
}
if (!dropped.length) process.exit(0);
// The extension rows are appended after the 渋谷—大橋 rows; dropping rows
// before them moves where they start, and dropping extension rows (2026-11-28,
// the 目黒川 channel reaches past route 1,692.6 m) makes that block shorter.
let droppedInExtension = 0;
if (pkg.extension?.fromIndex !== undefined) {
  const keptRows = new Set(kept);
  const before = pkg.buildings.slice(0, pkg.extension.fromIndex);
  const droppedBefore = before.length - before.filter((row) => keptRows.has(row)).length;
  droppedInExtension = dropped.length - droppedBefore;
  pkg.extension.fromIndex -= droppedBefore;
  pkg.extension.count -= droppedInExtension;
}
pkg.buildings = kept;
const previous = pkg.provenance.reviewedRemovals?.droppedCount ?? 0;
const previousInExtension = pkg.provenance.reviewedRemovals?.droppedInExtensionCount ?? 0;
pkg.provenance.reviewedRemovals = {
  basis: "photo-review",
  annotation: "reference/annotations/REF-WRD-BUILDING-OVERRIDES.json#removals",
  removalIds: [...new Set([...(pkg.provenance.reviewedRemovals?.removalIds ?? []), ...dropped.map((d) => d.removal)])],
  droppedCount: previous + dropped.length,
  droppedInExtensionCount: previousInExtension + droppedInExtension,
  droppedBy: "content/tamaden-1969/scripts/drop-reviewed-buildings.mjs",
  note: "写真で建物が無いと確かめた所に立っていたtraced建物の行を外した。理由と根拠の写真は注記の removals に1件ずつある。",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
