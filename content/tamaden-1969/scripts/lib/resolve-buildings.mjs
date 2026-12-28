// The single place where a measured building footprint becomes a building you
// can draw. Everything that needs resolved buildings — the world-compare
// preview, the typology editor, the runtime bake — goes through here, so the
// layering rules cannot drift between consumers.
//
// Layers, in the order they are applied:
//   C. typology     — default type chosen from measured footprint area/frontage
//   B. zoneRules    — a rule over a route range wins over the default
//   D. overrides    — a named exception for one building wins over everything
//
// Layer A (Landmark assets: 玉電ビル, the depot sheds, …) is NOT resolved here.
// Those are hand-authored assets in data/world/*.json and are excluded from
// extraction so nothing is built twice.
//
// Node-only tooling. Consumes the measured extraction, which contains no
// storeys and no height by design — those are assumptions and live in the
// typology file so they can be tuned without re-running extraction.

/**
 * Pick the typology entry for one measured building.
 * Returns { type, via } where `via` records which layer decided, so the UI can
 * show why a building looks the way it does.
 */
export function selectType(building, typology, overrides = {}) {
  const byId = new Map(typology.types.map((t) => [t.id, t]));

  // D. per-building override
  const override = overrides[building.id];
  if (override?.typeId && byId.has(override.typeId)) {
    return { type: byId.get(override.typeId), via: { layer: "override", reason: override.reason ?? null } };
  }

  // B. zone rule
  for (const rule of typology.zoneRules ?? []) {
    const [from, to] = rule.routeDistanceM ?? [-Infinity, Infinity];
    if (building.routeDistanceM < from || building.routeDistanceM > to) continue;
    if (rule.maxRouteOffsetM !== undefined && building.routeOffsetM > rule.maxRouteOffsetM) continue;
    if (rule.minFootprintAreaM2 !== undefined && building.segmentedAreaM2 < rule.minFootprintAreaM2) continue;
    if (!byId.has(rule.type)) continue;
    return { type: byId.get(rule.type), via: { layer: "zoneRule", reason: rule.reason ?? null } };
  }

  // C. typology default.
  // Rows are ordered so the frontage-specific ladders come first: a building
  // on the main road follows a different height ladder from one on a back
  // lane. Calibrating against counted storeys (REF-WRD-STOREY-OBSERVATIONS)
  // showed a single area-only ladder put 20% single-storey buildings on the
  // main frontage, where the photographs show essentially none.
  for (const row of typology.selection) {
    const limit = row.maxFootprintAreaM2 ?? Infinity;
    if (building.segmentedAreaM2 > limit) continue;
    if (row.minFrontageWidthM !== undefined && building.frontageRoadWidthM < row.minFrontageWidthM) continue;
    if (!byId.has(row.type)) continue;
    return { type: byId.get(row.type), via: { layer: "typology", reason: null } };
  }
  return { type: typology.types[0], via: { layer: "typology-fallback", reason: "no selection row matched" } };
}

/**
 * Measured building + assumptions -> a building ready to draw.
 *
 * Every field carries where it came from. `basis` is the honest part:
 * `measured` was read off a source, `derived` was computed from measurements,
 * `assumed` was placed by rule because no source resolves it. (These are the
 * old three words; principles.md now uses four - see 作業のノート（公開していない）.)
 */
export function resolveBuilding(building, typology, overrides = {}) {
  const { type, via } = selectType(building, typology, overrides);
  const override = overrides[building.id] ?? {};

  let storeys = override.storeys ?? type.storeys;
  const cap = typology.constraints?.noFrontageMaxStoreys;
  let cappedByFrontage = false;
  if (override.storeys === undefined && cap !== undefined && building.frontageRoadWidthM === 0 && storeys > cap) {
    storeys = cap;
    cappedByFrontage = true;
  }
  // Per type first, then the file default. One number for the whole corridor
  // put a 木造2階 and a mid-rise RC block on the same floor-to-floor, which is not how
  // either is built; REF-WRD-STOREY-HEIGHT-CALIBRATION solves the height for
  // each type against the measured total for its storey count.
  const storeyHeightM = override.storeyHeightM ?? type.storeyHeightM ?? typology.storeyHeightM;

  return {
    id: building.id,
    placement: building.placement,
    widthM: building.widthM,
    depthM: building.depthM,
    groundY: building.groundY,

    typeId: type.id,
    storeys,
    storeyHeightM,
    // Wall height (to the eaves, or to the underside of a parapet). The roof is
    // added on top of this by the renderer, and the calibration solves for the
    // wall so that wall + roof lands on the measured total.
    heightM: Math.round(storeys * storeyHeightM * 10) / 10,
    roofForm: override.roofForm ?? type.roofForm,
    roofPitchDeg: type.roofPitchDeg ?? 0,
    parapetHeightM: type.parapetHeightM ?? 0,
    eavesOverhangM: type.eavesOverhangM ?? 0,
    roofMaterial: type.roofMaterial ?? null,
    facadeMaterial: type.facadeMaterial ?? null,

    decidedBy: via.layer,
    decidedReason: via.reason,
    cappedByFrontage,

    // Per-attribute provenance, replacing the object-level reconstructionLevel.
    // A single building here is measured in plan and assumed in elevation, and
    // one REC label cannot say both without lying about one of them.
    provenance: {
      footprint: { basis: "measured", sourceId: "GEO-GSI-ORT-02", method: "watershed+min-area-rect 2026-08-20" },
      placement: { basis: "measured", sourceId: "GEO-GSI-ORT-02", method: "watershed+min-area-rect 2026-08-20" },
      groundY: { basis: "derived", sourceId: "REF-GEO-PLATEAU-DEM-CORRIDOR-V1", method: "terrain sample at footprint centre" },
      storeys: { basis: "assumed", rule: `${via.layer}:${type.id}` },
      storeyHeight: { basis: "assumed-calibrated-to-measured-sample", sourceId: "REF-WRD-STOREY-HEIGHT-CALIBRATION", rule: `${type.id}:${storeyHeightM}m` },
      roofForm: { basis: "assumed", rule: `${via.layer}:${type.id}` },
      materials: { basis: "assumed", rule: `${via.layer}:${type.id}` },
    },
  };
}

export function resolveAll(measured, typology, overrides = {}) {
  return measured.map((b) => resolveBuilding(b, typology, overrides));
}

/** Counts per layer and per type, for the editor's status line. */
export function summarise(resolved) {
  const byLayer = {};
  const byType = {};
  const byStoreys = {};
  for (const b of resolved) {
    byLayer[b.decidedBy] = (byLayer[b.decidedBy] ?? 0) + 1;
    byType[b.typeId] = (byType[b.typeId] ?? 0) + 1;
    byStoreys[b.storeys] = (byStoreys[b.storeys] ?? 0) + 1;
  }
  return { total: resolved.length, byLayer, byType, byStoreys };
}
