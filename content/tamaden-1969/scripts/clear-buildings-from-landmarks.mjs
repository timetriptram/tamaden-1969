// 目印の建物（buildings-1969.md の4段の A）と、道玄坂の駐車場に食い込む、名前の無い家を直す。
//
//   node content/tamaden-1969/scripts/clear-buildings-from-landmarks.mjs [--write]
//
// A が受け持つ所には、空中写真の抽出の建物を二重に建てない（buildings-1969.md）。目印の建物の多くは、抽出のあとで
// 外形を引き直したり足したりしたので、その中や縁に抽出の家が残っていた（2026-12-24：25棟。目印の中に丸ごと入って
// 見えない家と、駐車場の台から屋根だけが出る平屋）。
// - 外形の半分以上が入る家は外す。同じ建物の屋根を、抽出の側でも読んだ物とみる。
// - それ未満なら、重なる側の面だけを下げる（向きと、残りの面は動かさない）。残りの一辺が MIN_SIDE_M に足りなければ外す。
//
// ほかの当てはめと同じく、出荷パッケージの行を直接直す（作り直すと道への当てはめが戻る）。もう一度走らせても
// 変わらない。あとで build-runtime-historical-tiles.mjs を走らせる。
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { pointInRing } from "./lib/geometry2d.mjs";
import { dogenzakaLotOutline, landmarkOutlines } from "./lib/layer-a-outlines.mjs";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";

const PKG_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "../../../public/tamaden-1969/buildings-runtime-v1.json");
const WRITE = process.argv.includes("--write");
const DROP_SHARE = 0.5;
/** regularize-buildings.mjs と同じ：隣との隙間と、家として残す一辺の下限。 */
const MIN_GAP_M = 0.15;
const MIN_SIDE_M = 2.6;
const CUT_STEP_M = 0.05;
/** これより少ない重なりは、接しているだけとみる（外形に対する割合）。 */
const TOUCH_SHARE = 0.005;

/** 行の外形のうち、環に入る割合（24×24点）。gap だけ外へ広げて測れる。 */
function share(b, ring, gap = 0) {
  const rad = (b.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const N = 24;
  let inside = 0;
  for (let i = 0; i < N; i += 1) {
    for (let j = 0; j < N; j += 1) {
      const lx = (i / (N - 1) - 0.5) * (b.widthM + gap * 2);
      const lz = (j / (N - 1) - 0.5) * (b.depthM + gap * 2);
      if (pointInRing(b.x + hz * lx + hx * lz, b.z - hx * lx + hz * lz, ring)) inside += 1;
    }
  }
  return inside / (N * N);
}

/** 1つの面を `by` だけ下げた外形。 */
function cut(b, axis, sign, by) {
  const rad = (b.headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const [ux, uz] = axis === "width" ? [hz, -hx] : [hx, hz];
  const side = axis === "width" ? "widthM" : "depthM";
  return { ...b, x: b.x - (ux * sign * by) / 2, z: b.z - (uz * sign * by) / 2, [side]: b[side] - by };
}

/** 環から出る切り方のうち、いちばん広く残る物。無ければ null。 */
function clear(b, ring) {
  let best = null;
  for (const axis of ["width", "depth"]) {
    const side = axis === "width" ? "widthM" : "depthM";
    for (const sign of [1, -1]) {
      for (let by = CUT_STEP_M; b[side] - by >= MIN_SIDE_M; by += CUT_STEP_M) {
        const candidate = cut(b, axis, sign, by);
        if (share(candidate, ring, MIN_GAP_M) > 0) continue;
        if (!best || candidate.widthM * candidate.depthM > best.widthM * best.depthM) best = candidate;
        break;
      }
    }
  }
  return best;
}

const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"));
const outlines = [...landmarkOutlines(), dogenzakaLotOutline()];
const dropped = [];
const trimmed = [];
const kept = pkg.buildings.filter((row) => {
  let b = { x: row[0] / 100, z: row[1] / 100, headingDeg: row[2] / 2, widthM: row[3] / 100, depthM: row[4] / 100 };
  const before = b;
  const ref = routeReferenceFor(b.x, b.z);
  const label = `${pkg.types[row[6]].id} 距離程 ${ref.distanceM.toFixed(0)} m 横 ${ref.lateralM.toFixed(0)} m (${b.x.toFixed(2)}, ${b.z.toFixed(2)})`;
  for (const { id, ring } of outlines) {
    const covered = share(b, ring);
    if (covered <= TOUCH_SHARE) continue;
    const next = covered >= DROP_SHARE ? null : clear(b, ring);
    if (!next) {
      dropped.push({ label, id, covered });
      return false;
    }
    b = next;
    trimmed.push({ label, id, covered, from: before, to: b });
  }
  if (b !== before) [row[0], row[1], row[3], row[4]] = [b.x, b.z, b.widthM, b.depthM].map((v) => Math.round(v * 100));
  return true;
});

for (const d of dropped) console.log(`外す  ${d.label} — ${d.id} に ${(d.covered * 100).toFixed(0)}%`);
for (const t of trimmed) console.log(`削る  ${t.label} — ${t.id} に ${(t.covered * 100).toFixed(0)}%、${t.from.widthM}×${t.from.depthM} → ${t.to.widthM.toFixed(2)}×${t.to.depthM.toFixed(2)} m`);
console.log(`${dropped.length} 棟を外し、${trimmed.length} か所を削る`);
if (!WRITE || (!dropped.length && !trimmed.length)) process.exit(0);

// 大橋から先の行は後ろに足してあるので、前の行を外したぶん始まりがずれる（drop-reviewed-buildings.mjs と同じ）。
if (pkg.extension?.fromIndex !== undefined) {
  const keptRows = new Set(kept);
  const before = pkg.buildings.slice(0, pkg.extension.fromIndex).filter((row) => !keptRows.has(row)).length;
  pkg.extension.fromIndex -= before;
  pkg.extension.count -= dropped.length - before;
}
pkg.buildings = kept;
const previous = pkg.provenance.underLandmarks;
pkg.provenance.underLandmarks = {
  basis: "layer-a-precedence",
  droppedCount: (previous?.droppedCount ?? 0) + dropped.length,
  trimmedCount: (previous?.trimmedCount ?? 0) + trimmed.length,
  by: "content/tamaden-1969/scripts/clear-buildings-from-landmarks.mjs",
  note: "1棟ずつ作った目印の建物と道玄坂の駐車場（1968年の空撮）の外形に、半分以上入るtraced建物を外し、それ未満は重なる側だけを削った。再実行すると件数は前回分に足される。",
};
writeFileSync(PKG_PATH, JSON.stringify(pkg));
console.log(`wrote ${PKG_PATH}`);
