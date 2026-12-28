// rewrite world files from route-relative anchors to absolute
// placements. One-shot but idempotent — re-running it on migrated files is a
// no-op, so it stays in the repo as the record of how the coordinates were
// derived.
//
//   node content/tamaden-1969/scripts/migrate-world-placement.mjs [--write]
//
// The rule it applies (see runtime/worldPlacement.ts for the why):
//
//   ABSOLUTE by nature -> `placement` in local-ENU metres
//     buildings, cross streets, the river, the pedestrian overpass, the depot,
//     neighbouring railways, the terminal building. These do not move when we
//     improve our measurement of where the track ran.
//
//   ROUTE-PARAMETRIC by nature -> stays `distanceM`
//     zone extents, sidewalk/parcel lateral offsets, the dedicated/shared
//     boundary, road traffic sitting in the tram carriageway. These follow the
//     line by definition, so a re-trace SHOULD carry them along.
//
// Everything migrated here is stamped `source: "legacy-distanceM-freeze"`,
// because evaluating a stale anchor against today's route freezes an asset
// where it currently renders — which is not the same as putting it where the
// 1969 aerial photo says it belongs. Phase 2/3 replace these with
// `source: "aerial-trace"` as each one is re-digitised.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  placementFromLegacyAnchor,
  routeReferenceFor,
} from "../runtime/worldPlacement.ts";
import { BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const WRITE = process.argv.includes("--write");

const FILES = [
  "data/world/shibuya-terminal-rec2.json",
  "data/world/uemichi-world-pilot-rec3.json",
  "data/world/uemichi-ohashi-world-rec3.json",
];

const round = (v, digits = 3) => Number(v.toFixed(digits));

function freeze(distanceM, lateralM, rotationDeg = 0) {
  const p = placementFromLegacyAnchor(distanceM, lateralM, rotationDeg);
  return {
    frame: p.frame,
    x: round(p.x),
    z: round(p.z),
    headingDeg: round(p.headingDeg, 4),
    geo: { latitudeDeg: round(p.geo.latitudeDeg, 7), longitudeDeg: round(p.geo.longitudeDeg, 7) },
    source: p.source,
  };
}

const log = [];

for (const rel of FILES) {
  const abs = resolve(CONTENT_ROOT, rel);
  const doc = JSON.parse(readFileSync(abs, "utf8"));
  let changed = 0;

  // ---- assets ----
  for (const asset of doc.assets ?? []) {
    if (asset.placement) continue;
    const { distanceM, lateralM } = asset.anchor;
    const rotationDeg = asset.rotationDeg ?? 0;
    asset.placement = freeze(distanceM, lateralM, rotationDeg);
    asset.legacyAnchor = {
      distanceM,
      lateralM,
      rotationDeg,
      frozenAgainstRouteLengthM: ROUTE_LENGTH,
      note: "placementへ凍結した旧route相対anchor。監査用に保存する。写真からの再traceが済んだassetからは削除する。",
    };
    delete asset.anchor;
    delete asset.rotationDeg;
    changed += 1;
    log.push(`${rel}\t${asset.id}\td=${distanceM} l=${lateralM} rot=${rotationDeg} -> x=${asset.placement.x} z=${asset.placement.z} h=${asset.placement.headingDeg}`);
  }

  // ---- intersection heading means the STREET's bearing ----
  // Pre-B12 an intersection carried the route tangent's direction plus an
  // unused `angleDeg: 0`, and the renderer drew the crossing hard-perpendicular
  // to the track. Real cross streets meet the line obliquely, and that
  // hard-coded right angle is half of why the crossings do not match the aerial
  // photo. Redefine the placement heading as the cross street's OWN bearing —
  // local +Z runs along the street, local +X across it — so Phase 2 only has to
  // write the traced bearing in. The freeze keeps today's right angle
  // (tangent + 90) so nothing moves yet.
  // Triggered by `angleDeg` still being present, which makes it idempotent.
  for (const asset of doc.assets ?? []) {
    if (asset.type !== "intersection" || asset.angleDeg === undefined) continue;
    const previous = asset.placement.headingDeg;
    asset.placement.headingDeg = round((previous + 90 + asset.angleDeg) % 360, 4);
    delete asset.angleDeg;
    changed += 1;
    log.push(`${rel}\t${asset.id}\theading ${previous} -> ${asset.placement.headingDeg}（横道自身の方位へ再定義、angleDeg廃止）`);
  }

  // ---- cross-street duplication ----
  // `surfaces.crossStreetDistancesM` and the `intersection` assets describe the
  // SAME cross streets from two places, and only the former is actually drawn
  // (TrainSimulator.tsx). Keeping both guarantees they drift apart, so the list
  // goes and the assets become the single definition.
  const dropCrossStreetList = (surfaces, label) => {
    if (!surfaces?.crossStreetDistancesM) return;
    log.push(`${rel}\t${label}\tcrossStreetDistancesM=[${surfaces.crossStreetDistancesM}] を削除（intersection assetへ一本化）`);
    delete surfaces.crossStreetDistancesM;
    changed += 1;
  };
  dropCrossStreetList(doc.surfaces, "surfaces");
  for (const range of doc.supplementalRanges ?? []) dropCrossStreetList(range, `supplementalRanges/${range.id}`);

  // ---- landmarks & river: absolute by nature ----
  const placeLandmark = (holder, key, lateralM = 0) => {
    if (!holder || holder.placement) return;
    const distanceM = holder[key];
    if (typeof distanceM !== "number") return;
    holder.placement = freeze(distanceM, lateralM);
    holder.legacyAnchor = { [key]: distanceM, lateralM, frozenAgainstRouteLengthM: ROUTE_LENGTH };
    delete holder[key];
    changed += 1;
    log.push(`${rel}\tlandmark/${key}\td=${distanceM} -> x=${holder.placement.x} z=${holder.placement.z}`);
  };
  placeLandmark(doc.surfaces?.river, "distanceM");
  placeLandmark(doc.landmarks?.ohashiStop, "distanceM");
  if (doc.landmarks?.depot && !doc.landmarks.depot.placement) {
    const d = doc.landmarks.depot;
    d.placement = freeze(d.centerDistanceM, d.centerLateralM);
    d.legacyAnchor = { centerDistanceM: d.centerDistanceM, centerLateralM: d.centerLateralM, frozenAgainstRouteLengthM: ROUTE_LENGTH };
    // entryStartM / fanStartM stay parametric: they are lead-track positions
    // measured ALONG the running line, which is exactly the kind of quantity
    // that should follow a re-trace.
    delete d.centerDistanceM;
    delete d.centerLateralM;
    changed += 1;
    log.push(`${rel}\tlandmark/depot\t-> x=${d.placement.x} z=${d.placement.z}`);
  }

  // ---- section extent: derive, never hardcode a stale total ----
  if (doc.routeRangeM) {
    const before = { ...doc.routeRangeM };
    if (Math.abs(doc.routeRangeM.end - 1676.6) < 0.01) doc.routeRangeM.end = ROUTE_LENGTH;
    if (before.end !== doc.routeRangeM.end) {
      changed += 1;
      log.push(`${rel}\trouteRangeM.end\t${before.end} -> ${doc.routeRangeM.end}（ROUTE_LENGTH追従）`);
    }
  }
  for (const zone of doc.zones ?? []) {
    if (Math.abs(zone.endM - 1676.6) < 0.01) {
      zone.endM = ROUTE_LENGTH;
      changed += 1;
      log.push(`${rel}\tzone/${zone.id}.endM\t1676.6 -> ${ROUTE_LENGTH}`);
    }
    if (zone.anchorM !== undefined) {
      const ref = routeReferenceFor(doc.surfaces.river.placement.x, doc.surfaces.river.placement.z);
      zone.anchorM = round(ref.distanceM, 1);
    }
  }

  // ---- routeDependency: the flag that could never clear ----
  if (doc.routeDependency && "recalibrationPending" in doc.routeDependency) {
    doc.routeDependency = {
      contract: "absolute-placement-v1",
      note: "B12 Phase 1（2026-08-18）で、絶対座標であるべき資産（建物・横道・河川・歩道橋・車庫・隣接他路線）をassets[].placement / landmarks[].placement の local-ENU 実座標へ移した。routeの再traceはこれらを動かさないため、route全長との突き合わせによる再較正は不要になった。distanceMのまま残しているのは、線に沿うことが定義である量（zone範囲、歩道・宅地の横offset、専用／併用境界、併用軌道上の道路交通）だけで、これらは再traceに追従するのが正しい挙動である。placement.source が legacy-distanceM-freeze のassetは、旧anchorを現routeで評価して凍結しただけで、航空写真的裏付けはまだない（Phase 2/3でaerial-traceへ置換する）。",
    };
    changed += 1;
    log.push(`${rel}\trouteDependency\trecalibrationPending廃止 -> absolute-placement-v1`);
  }

  if (WRITE && changed) writeFileSync(abs, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  console.log(`${rel}: ${changed} change(s)${WRITE ? " (written)" : " (dry run)"}`);
}

console.log("\n--- detail ---");
for (const line of log) console.log(line);
if (!WRITE) console.log("\n--write を付けると書き込みます。");
