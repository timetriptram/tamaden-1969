// Apply the typology's zone rules (layer B, 作業のノート（公開していない）) to the SHIPPED package.
//
//   node content/tamaden-1969/scripts/apply-zone-rules-to-package.mjs [--write]
//
// build-runtime-buildings.mjs resolves zone rules, but rebuilding the package
// from the working file would undo fit-buildings-to-roads.mjs (and the rows the
// later scripts dropped). So this matches each shipped 渋谷—大橋 row back to its
// traced building by centre (the fit moves a building by at most 2.75 m), runs
// the same resolver, and rewrites type and height only where a zone rule is what
// decides. Rows a zone rule does not touch are left exactly as they are, and so
// are the extension rows.
//
// Re-run build-runtime-historical-tiles.mjs afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { resolveBuilding } from "./lib/resolve-buildings.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PKG_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json");
const WRITE = process.argv.includes("--write");
/** The fit's largest recorded shift, plus slack for the regularise step. */
const MATCH_M = 3.5;

const readJson = (rel) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, rel), "utf8"));
const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const measured = readJson("reference/geospatial-derived/tamaden-corridor-buildings-v1.json").buildings;
const typology = readJson("reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json");
const overridesDoc = readJson("reference/annotations/REF-WRD-BUILDING-OVERRIDES.json");
const overrides = overridesDoc.overrides ?? {};

const typeIndex = new Map(pkg.types.map((t, i) => [t.id, i]));
const end = pkg.extension?.fromIndex ?? pkg.buildings.length;
const changes = [];
for (let i = 0; i < end; i += 1) {
  const row = pkg.buildings[i];
  const x = row[0] / 100;
  const z = row[1] / 100;
  let best = null;
  let bestD = MATCH_M;
  for (const b of measured) {
    const d = Math.hypot(b.placement.x - x, b.placement.z - z);
    if (d < bestD) { bestD = d; best = b; }
  }
  if (!best) continue;
  const r = resolveBuilding(best, typology, overrides);
  if (r.decidedBy !== "zoneRule") continue;
  const ti = typeIndex.get(r.typeId);
  if (ti === undefined) throw new Error(`type ${r.typeId} is not in the shipped package`);
  const heightDm = Math.round(r.heightM * 10);
  if (row[6] === ti && row[7] === heightDm) continue;
  changes.push({ i, id: best.id, from: `${pkg.types[row[6]].id} ${row[7] / 10} m`, to: `${r.typeId} ${r.heightM} m`, reason: r.decidedReason });
  row[6] = ti;
  row[7] = heightDm;
}
console.log(`${changes.length} rows changed by zone rules`);
for (const c of changes) console.log(`  ${c.id}: ${c.from} -> ${c.to}`);
if (!WRITE) {
  console.log("dry run; pass --write to update the package");
  process.exit(0);
}
pkg.provenance.zoneRulesApplied = {
  basis: "zone-rule",
  rules: (typology.zoneRules ?? []).map((rule) => rule.id ?? null),
  changedCount: changes.length,
  appliedBy: "content/tamaden-1969/scripts/apply-zone-rules-to-package.mjs",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
