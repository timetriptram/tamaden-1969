// Remove traced 1969 buildings that stand under the 銀座線 viaduct and depot.
//
//   node content/tamaden-1969/scripts/drop-buildings-under-context-rail.mjs [--write]
//
// 2026-10-28, found by rendering the 専用軌道 from the position of the photo 東急フォトミュージアム 品番02088001741
// (1969-04). The photo shows the depot deck's wall rising
// straight from the track ballast; the sim had timber houses standing between
// the track and the deck, under the deck itself. Those footprints are the
// depot's own roofs and decks read off the aerial as buildings: the deck is an
// layer A asset (data/world/shibuya-terminal-rec2.json, 作業のノート（公開していない）), and layer A
// is the only definition of the ground it covers - the same reasoning that took
// the buildings out of the 玉電ビル area (2026-08-21).
//
// Works on the SHIPPED package rather than the working file, because rebuilding
// the package from the working file would undo fit-buildings-to-roads.mjs.
// Re-run build-runtime-historical-tiles.mjs afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PKG_PATH = resolve(CONTENT_ROOT, "../../public/tamaden-1969/buildings-runtime-v1.json");
const TERMINAL_PATH = resolve(CONTENT_ROOT, "data/world/shibuya-terminal-rec2.json");
const WRITE = process.argv.includes("--write");
// 2026-10-28 に井の頭線の構内（掘割）も加えた。
const ASSET_IDS = ["shibuya-ginza-line-1969", "shibuya-keio-inokashira-1969"];
/** A footprint centre this close outside a deck edge still counts as under it. */
const MARGIN_M = 0.5;

const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const assets = JSON.parse(readFileSync(TERMINAL_PATH, "utf8")).assets.filter((a) => ASSET_IDS.includes(a.id));
const ginza = assets.find((a) => a.id === ASSET_IDS[0]);

// Distance from (x, z) to a polyline, only where the foot of the perpendicular
// falls inside a segment - past the deck's ends is not under it.
function distanceToDeck(points, x, z) {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [ax, az] = points[i];
    const [bx, bz] = points[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
    if (t < 0 || t > 1) continue;
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

const insideBuildingEnd = ginza.decks.find((d) => d.id === "viaduct").insideBuilding?.[1]?.[0] ?? Infinity;
const dropped = [];
const kept = pkg.buildings.filter((row) => {
  const x = row[0] / 100;
  const z = row[1] / 100;
  // East of the 玉電ビル west face the deck runs inside the building or over
  // the station streets; those buildings are not this script's business.
  if (x > insideBuildingEnd) return true;
  const under = assets.some((asset) => asset.decks.some((deck) => distanceToDeck(deck.points, x, z) <= deck.widthM / 2 + MARGIN_M));
  if (under) dropped.push({ x, z, typeIndex: row[6], heightM: row[7] / 10 });
  return !under;
});

console.log(`${dropped.length} buildings under ${ASSET_IDS.join(", ")}:`);
for (const d of dropped) console.log(`  (${d.x.toFixed(1)}, ${d.z.toFixed(1)}) ${pkg.types[d.typeIndex].id} ${d.heightM} m`);
if (!WRITE) {
  console.log("dry run; pass --write to update the package");
  process.exit(0);
}
// The extension rows are appended after the 渋谷—大橋 rows; dropping rows
// before them moves where they start.
if (pkg.extension?.fromIndex !== undefined) {
  const before = pkg.buildings.slice(0, pkg.extension.fromIndex);
  pkg.extension.fromIndex -= before.length - before.filter((row) => kept.includes(row)).length;
}
pkg.buildings = kept;
const previous = pkg.provenance.underContextRail?.droppedCount ?? 0;
pkg.provenance.underContextRail = {
  basis: "layer-a-precedence",
  assetIds: ASSET_IDS,
  droppedCount: previous + dropped.length,
  droppedBy: "content/tamaden-1969/scripts/drop-buildings-under-context-rail.mjs",
  note: "銀座線の高架・車庫の床の下と、井の頭線の構内（掘割）に立っていたtraced建物を外した。写真1741では床の壁が専用軌道の砕石から立ち上がり、その間に建物は無い。mynavi 2018掲載の写真では玉電と井の頭線のあいだは擁壁で、建物は無い。航空写真で車庫や構内の屋根・床を建物として読んだもの。再実行すると件数は前回分に足される。",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
