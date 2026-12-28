// Judge again which street each SHIPPED building faces, and give the ones on a
// main street's building line the storeys the typology already says they get.
//
//   node content/tamaden-1969/scripts/apply-frontage-to-package.mjs [--write] [--shipped-typology <前の類型のファイル>]
//
// 類型（REF-WRD-BUILDING-TYPOLOGY）を書き換えたあとは、書き換える前のファイルを
// --shipped-typology で渡す（git show <commit>:<path> で取り出す）。
//
// Why. `frontageRoadWidthM` in the traced working files is the street whose
// centreline is nearest the building's centre (lib/frontage.mjs has the
// measurement). On 道玄坂 and 玉川通り that is almost never the street the
// building stands on, so the typology's 幹線 ladder reached one in eight of the
// buildings it was written for and the rest came out as back-lane houses.
//
// What this does. Like apply-zone-rules-to-package.mjs it does not rebuild the
// package (that would undo the fit and the regularising): it matches each
// shipped row back to its traced building by centre, asks lib/frontage.mjs
// which street the row's own footprint faces in the shipped street layer, and
// runs the same resolver with that width. Only type and height are rewritten.
//
// A width is only ever raised. A building the extraction tied to a lane keeps
// the lane when no building line is within reach - what faces the back streets
// is a different question and is left as it was.
//
// Rows left alone:
//  - rows measured in a photograph (add-photo-matched-buildings.mjs);
//  - rows with no traced building within MATCH_M;
//  - rows whose shipped type or height is not what the resolver gives for their
//    traced building today - they were set by hand or by a later script, or
//    the match is a neighbour.
//
// Re-run build-runtime-historical-tiles.mjs afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { frontageChanges } from "./lib/frontage.mjs";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PUBLIC_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969");
const PKG_PATH = resolve(PUBLIC_DIR, "buildings-runtime-v1.json");
const WRITE = process.argv.includes("--write");

const readJson = (rel) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, rel), "utf8"));
const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const overridesDoc = readJson("reference/annotations/REF-WRD-BUILDING-OVERRIDES.json");
const shippedTypologyArg = process.argv.indexOf("--shipped-typology");
const { changes, photoMatched, unmatched, setElsewhere, matchM } = frontageChanges({
  pkg,
  ...(shippedTypologyArg > 0 ? { shippedTypology: JSON.parse(readFileSync(process.argv[shippedTypologyArg + 1], "utf8")) } : {}),
  streets: JSON.parse(readFileSync(resolve(PUBLIC_DIR, "corridor-streets-osm-v1.json"), "utf8")),
  tracedRunning: readJson("reference/geospatial-derived/tamaden-corridor-buildings-v1.json").buildings,
  tracedExtension: readJson("reference/geospatial-derived/tamaden-extension-buildings-v1.json").buildings,
  typology: readJson("reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json"),
  overrides: overridesDoc.overrides ?? {},
  // 空中写真で高さを読んだ区間は、面積の決まりよりその読みを採る。
  evidence: { ...readJson("reference/annotations/REF-WRD-FRONTAGE-EVIDENCE.json"), street: "玉川通り", minStreetWidthM: 24 },
  routeRef: routeReferenceFor,
});
for (const c of changes) {
  pkg.buildings[c.index][6] = c.typeIndex;
  pkg.buildings[c.index][7] = c.heightDm;
}

const tally = {};
for (const c of changes) {
  const key = `${c.from.split(" ")[0]} -> ${c.to.split(" ")[0]}`;
  tally[key] = (tally[key] ?? 0) + 1;
}
console.log(`${changes.length} rows change; ${photoMatched} photo-matched rows left as measured; ${unmatched} rows have no traced building of their own within ${matchM} m, ${setElsewhere} face a wider street but were set elsewhere and are left`);
for (const [key, n] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(4)}  ${key}`);
if (process.argv.includes("--list")) for (const c of changes) console.log(`  ${c.id}: 接道 ${c.recordedM} -> ${c.facedM} m, ${c.from} -> ${c.to}`);
if (!WRITE) {
  console.log("dry run; pass --write to update the package");
  process.exit(0);
}
pkg.provenance.frontageApplied = {
  basis: "footprint-against-the-street-building-line",
  appliedBy: "content/tamaden-1969/scripts/apply-frontage-to-package.mjs",
  changedCount: (pkg.provenance.frontageApplied?.changedCount ?? 0) + changes.length,
  note: "建物が面する道を、建物の外形と道の建物線（車道の半分＋歩道＋セットバック）の間で取り直した。作業データの frontageRoadWidthM は建物の中心から道の中心線までの距離で決めていて、幅 30 m の玉川通りでは建物線に立つ建物に届いていなかった。幅は上げる向きにだけ直し、類型と高さだけを書き換えた。",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
