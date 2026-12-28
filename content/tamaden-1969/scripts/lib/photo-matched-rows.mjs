// Which rows of the shipped package add-photo-matched-buildings.mjs put in.
//
// A row is known by its footprint (centre, heading, width, depth), not by the
// whole row: grounding the package again (after the road or the DEM changes)
// writes a new ground height and plinth, and a whole-row comparison then loses
// the row (2026-12-24, 三宿の停留場の南側の4階、台の高さが 5 cm 変わっていた).
export const footprintKey = (row) => row.slice(0, 5).join();

/** A predicate: was this row's size and place read off a photograph? */
export function photoMatchedRows(pkg) {
  const keys = new Set((pkg.provenance?.photoMatched?.rows ?? []).map(footprintKey));
  return (row) => keys.has(footprintKey(row));
}
