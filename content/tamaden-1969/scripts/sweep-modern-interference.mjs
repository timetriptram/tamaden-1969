// MEASURE where the 2025 city stands in the 1969 tram's space.
//
// The point of this script is that "the expressway pier is in the way" should
// be a measurement with a route distance and a depth, not an impression. What
// comes out is a register: one entry per modern object that meets the 1969
// clearance envelope, carrying where along the route it happens, how deep it
// reaches, and how it was identified. How each entry is then DRAWN (kept,
// phased to translucent, cut through) is a separate decision made by a human
// against this register - this script does not choose.
//
// Inputs, all working artefacts, none of them shipped:
//   tamaden-corridor-bldg-2025-v1.json   PLATEAU buildings   (extract-plateau-bldg.mjs)
//   tamaden-corridor-brid-2025-v1.json   PLATEAU bridges     (extract-plateau-brid.mjs)
//   reference/raw/osm/shibuya-ohashi-highways.json           identification only
//   REF-INT-CLEARANCE-ENVELOPE-1969.json declared envelope
//
// Identification follows the source-by-axis rule (principles.md「資料の役割」): PLATEAU owns the shape, OSM owns the
// name. PLATEAU's brid features are all function=99 with no gml:name, so
// without OSM the register could say "something is in the way" but not "the
// Shuto Expressway Route 3 is in the way".
//
//   node content/tamaden-1969/scripts/sweep-modern-interference.mjs [--write]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// where trains run, 渋谷—三軒茶屋.
import { routeX, routeZ, elevationFor, ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";
import { enuFromGeo, geoFromEnu } from "../runtime/worldPlacement.ts";
import { pointInRing } from "./lib/geometry2d.mjs";
import { readLidarDeck, liftBridRoadSurface } from "./lib/lidar-deck.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const WRITE = process.argv.includes("--write");
const readJson = (rel) => JSON.parse(readFileSync(resolve(CONTENT_ROOT, rel), "utf8"));

const envelopeDoc = readJson("reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json");
const HALF_WIDTH_M = envelopeDoc.envelope.halfWidthM;
const HEIGHT_M = envelopeDoc.envelope.heightM;

const buildingsDoc = readJson("reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json");
// 床面は点群の路面へ動かした写し（scripts/lib/lidar-deck.mjs）。描く側と同じ。
const bridgesDoc = liftBridRoadSurface(readJson("reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json"), readLidarDeck(resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json")));
// Both extracts; a way in both is the same way.
const osmDoc = { elements: [...readJson("reference/raw/osm/shibuya-ohashi-highways.json").elements, ...readJson("reference/raw/osm/ohashi-sangenjaya-highways.json").elements] };
// The expressway past 939 m has no PLATEAU brid (Meguro has none, Setagaya one
// at 三軒茶屋). The modern edition draws it from the OSM layer at a derived
// height (build-runtime-modern.mjs); the register has to test what is drawn.
const derivedDecks = readJson("../../public/tamaden-1969/modern/streets-osm-v1.json").roads.filter((road) => road.deckSource === "derived-from-osm-layer");

// ---- route index ------------------------------------------------------------
//
// worldPlacement.routeReferenceFor scans all 1,692 samples per call, which is
// fine for placing a few dozen assets and far too slow for the ~400k edge
// samples this sweep tests. Same maths, with a uniform grid over the samples so
// only nearby ones are considered.
const STRIDE_M = 1;
const SAMPLES = [];
for (let d = 0; d <= ROUTE_LENGTH; d += STRIDE_M) SAMPLES.push({ d, x: routeX(d), z: routeZ(d) });

const CELL_M = 24;
const grid = new Map();
const cellKey = (cx, cz) => `${cx},${cz}`;
SAMPLES.forEach((s, index) => {
  const key = cellKey(Math.floor(s.x / CELL_M), Math.floor(s.z / CELL_M));
  let bucket = grid.get(key);
  if (!bucket) grid.set(key, (bucket = []));
  bucket.push(index);
});

/** Nearest point on the centreline, or null when nothing is within `maxOffsetM`. */
function routeRef(x, z, maxOffsetM) {
  const reach = Math.ceil((maxOffsetM + CELL_M) / CELL_M);
  const cx = Math.floor(x / CELL_M);
  const cz = Math.floor(z / CELL_M);
  let best = null;
  for (let ix = cx - reach; ix <= cx + reach; ix += 1) {
    for (let iz = cz - reach; iz <= cz + reach; iz += 1) {
      const bucket = grid.get(cellKey(ix, iz));
      if (!bucket) continue;
      for (const index of bucket) {
        for (const i of [index - 1, index]) {
          if (i < 0 || i >= SAMPLES.length - 1) continue;
          const a = SAMPLES[i];
          const b = SAMPLES[i + 1];
          const abx = b.x - a.x;
          const abz = b.z - a.z;
          const len2 = abx * abx + abz * abz;
          if (len2 === 0) continue;
          const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
          const px = a.x + abx * t;
          const pz = a.z + abz * t;
          const offsetM = Math.hypot(x - px, z - pz);
          if (best && offsetM >= best.offsetM) continue;
          const len = Math.sqrt(len2);
          best = {
            distanceM: a.d + t * (b.d - a.d),
            lateralM: (x - px) * (abz / len) + (z - pz) * -(abx / len),
            offsetM,
          };
        }
      }
    }
  }
  return best && best.offsetM <= maxOffsetM ? best : null;
}

/**
 * Walk a closed polyline at `stepM`, calling back with each sampled point.
 *
 * The step is taken along the edge's 3D length, not its plan length. A bridge
 * pier is a column: its wall polygons have two VERTICAL edges, which are zero
 * length in plan, so stepping in plan samples only their endpoints - a column
 * running from 1.2 m below the rail to 6.8 m above it then has no sample
 * anywhere inside a 0-5.8 m envelope and disappears from the sweep. That is
 * exactly the object this whole measurement exists to find.
 */
function densify(points, stepM, visit) {
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    visit(a[0], a[1], a[2]);
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const dy = a[2] === undefined || b[2] === undefined ? 0 : b[2] - a[2];
    const length = Math.sqrt(dx * dx + dz * dz + dy * dy);
    const steps = Math.floor(length / stepM);
    for (let s = 1; s <= steps; s += 1) {
      const t = (s * stepM) / length;
      visit(a[0] + dx * t, a[1] + dz * t, a[2] === undefined ? undefined : a[2] + dy * t);
    }
  }
}

// ---- OSM identification -----------------------------------------------------
//
// Only for naming a PLATEAU shape. No OSM coordinate or attribute is copied
// into the output, so the register does not become a derivative database under
// ODbL.
const osmElevated = [];
for (const element of osmDoc.elements) {
  if (element.type !== "way" || !element.tags || !Array.isArray(element.geometry)) continue;
  const layer = Number(element.tags.layer ?? 0);
  if (!element.tags.bridge && !(layer > 0)) continue;
  const points = element.geometry.map((g) => {
    const p = enuFromGeo(g.lat, g.lon);
    return [p.x, p.z];
  });
  osmElevated.push({
    id: `osm:way/${element.id}`,
    name: element.tags.name ?? null,
    ref: element.tags.ref ?? null,
    highway: element.tags.highway ?? null,
    layer,
    points,
  });
}

/**
 * Which OSM way runs along this structure, measured by how many metres of the
 * way lie over the structure's own footprint - not by which node happens to be
 * nearest. A viaduct box is 200 m across, so a nearest-node test matches almost
 * anything; a length-inside test picks the way that is actually carried by it.
 */
function identify(boundsM) {
  const inside = (x, z) => x >= boundsM.minX && x <= boundsM.maxX && z >= boundsM.minZ && z <= boundsM.maxZ;
  const scored = [];
  for (const way of osmElevated) {
    let metresInside = 0;
    for (let i = 0; i < way.points.length - 1; i += 1) {
      const [ax, az] = way.points[i];
      const [bx, bz] = way.points[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.ceil(length));
      for (let s = 0; s < steps; s += 1) {
        const t = (s + 0.5) / steps;
        if (inside(ax + (bx - ax) * t, az + (bz - az) * t)) metresInside += length / steps;
      }
    }
    if (metresInside > 0) scored.push({ way, metresInside });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.metresInside - a.metresInside);
  const best = scored[0];
  if (best.metresInside < 10) return null;
  return {
    via: best.way.id,
    name: best.way.name,
    ref: best.way.ref,
    highway: best.way.highway,
    layer: best.way.layer,
    /** Metres of this way lying over the structure. */
    supportEvidenceM: Math.round(best.metresInside),
    /** Other elevated ways over the same structure - a stack, a ramp, or an ambiguity. */
    alsoOver: scored.slice(1, 4).filter((c) => c.metresInside >= 10).map((c) => `${c.way.name ?? c.way.highway}${c.way.ref ? ` (${c.way.ref})` : ""} ${Math.round(c.metresInside)}m`),
  };
}

// ---- accumulate one object's contact with the envelope ----------------------
function newContact() {
  return { hits: 0, minDistanceM: Infinity, maxDistanceM: -Infinity, minLateralM: Infinity, maxLateralM: -Infinity, minOffsetM: Infinity, minYAboveRailM: Infinity, maxYAboveRailM: -Infinity };
}
function record(contact, ref, yAboveRail) {
  contact.hits += 1;
  if (ref.distanceM < contact.minDistanceM) contact.minDistanceM = ref.distanceM;
  if (ref.distanceM > contact.maxDistanceM) contact.maxDistanceM = ref.distanceM;
  if (ref.lateralM < contact.minLateralM) contact.minLateralM = ref.lateralM;
  if (ref.lateralM > contact.maxLateralM) contact.maxLateralM = ref.lateralM;
  if (ref.offsetM < contact.minOffsetM) contact.minOffsetM = ref.offsetM;
  if (yAboveRail !== undefined) {
    if (yAboveRail < contact.minYAboveRailM) contact.minYAboveRailM = yAboveRail;
    if (yAboveRail > contact.maxYAboveRailM) contact.maxYAboveRailM = yAboveRail;
  }
}
const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

/** Plan centroid as lat/lon, so a reviewer can put the entry on a map. PLATEAU
 *  gives these structures no name, so the coordinate IS the identification. */
function geodeticCentroid(ring) {
  let sx = 0, sz = 0;
  for (const [x, z] of ring) { sx += x; sz += z; }
  const geo = geoFromEnu(sx / ring.length, sz / ring.length);
  return { latitudeDeg: Math.round(geo.latitudeDeg * 1e6) / 1e6, longitudeDeg: Math.round(geo.longitudeDeg * 1e6) / 1e6 };
}
function summarise(contact) {
  const lateralLow = Math.max(contact.minLateralM, -HALF_WIDTH_M);
  const lateralHigh = Math.min(contact.maxLateralM, HALF_WIDTH_M);
  return {
    routeRangeM: [round2(contact.minDistanceM), round2(contact.maxDistanceM)],
    routeLengthM: round2(contact.maxDistanceM - contact.minDistanceM),
    lateralRangeM: [round2(contact.minLateralM), round2(contact.maxLateralM)],
    // How much of the 6.30 m wide envelope this object occupies at its worst.
    lateralOverlapM: round2(Math.max(0, lateralHigh - lateralLow)),
    // 0 means it touches the track centreline itself.
    closestApproachM: round2(contact.minOffsetM),
    samples: contact.hits,
  };
}

// ---- buildings --------------------------------------------------------------
const EDGE_STEP_M = 0.75;
const entries = [];
let buildingsTested = 0;

for (const building of buildingsDoc.buildings) {
  const outer = building.rings[0];
  if (!outer || outer.length < 4) continue;
  // Cheap reject: a footprint whose own box is far from the corridor cannot
  // touch the envelope.
  let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
  for (const [x, z] of outer) {
    if (x < bMinX) bMinX = x;
    if (x > bMaxX) bMaxX = x;
    if (z < bMinZ) bMinZ = z;
    if (z > bMaxZ) bMaxZ = z;
  }
  const boxRef = routeRef((bMinX + bMaxX) / 2, (bMinZ + bMaxZ) / 2, Math.hypot(bMaxX - bMinX, bMaxZ - bMinZ) / 2 + HALF_WIDTH_M + 2);
  if (!boxRef) continue;
  buildingsTested += 1;

  const contact = newContact();
  densify(outer, EDGE_STEP_M, (x, z) => {
    const ref = routeRef(x, z, HALF_WIDTH_M);
    if (ref) record(contact, ref);
  });
  // A footprint can swallow the envelope whole without any edge sample landing
  // inside it - the Mark City case. Test the envelope's own spine as well.
  const from = Math.max(0, Math.floor(boxRef.distanceM - 120));
  const to = Math.min(ROUTE_LENGTH, Math.ceil(boxRef.distanceM + 120));
  for (let d = from; d <= to; d += STRIDE_M) {
    const i = Math.min(SAMPLES.length - 2, Math.max(0, Math.round(d)));
    const a = SAMPLES[i];
    const b = SAMPLES[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const nx = (b.z - a.z) / len;
    const nz = -(b.x - a.x) / len;
    for (const lateral of [-HALF_WIDTH_M, 0, HALF_WIDTH_M]) {
      if (pointInRing(a.x + nx * lateral, a.z + nz * lateral, outer)) record(contact, { distanceM: a.d, lateralM: lateral, offsetM: Math.abs(lateral) });
    }
  }
  if (contact.hits === 0) continue;

  const railY = elevationFor((contact.minDistanceM + contact.maxDistanceM) / 2);
  // lod1Solid, not measuredHeight: the solid is the geometry PLATEAU actually
  // ships, and measuredHeight carries a -9999 sentinel on 84 of these.
  const groundY = building.groundElevationM;
  const topY = building.topElevationM;
  // "Clears below" means the whole building is under rail top - the tram would
  // pass over its roof. On an at-grade street tram that should be nearly
  // impossible, so a non-zero count here is a signal to check the data, not a
  // finding about the city.
  const clearsBelow = topY !== null && topY < railY;

  entries.push({
    modernRef: `plateau:bldg/${building.id}`,
    sourceLayer: "bldg",
    kind: clearsBelow ? "clears-below" : "footprint",
    identifiedAs: null,
    heightM: building.solidHeightM,
    measuredHeightM: building.heightM,
    storeysAboveGround: building.storeysAboveGround,
    groundElevationM: groundY,
    railElevationM: round2(railY),
    topAboveRailM: topY === null ? null : round2(topY - railY),
    centroid: geodeticCentroid(outer),
    conflict: summarise(contact),
  });
}

// ---- bridges ----------------------------------------------------------------
for (const bridge of bridgesDoc.bridges) {
  const inside = newContact();   // within the envelope: a real obstruction
  const above = newContact();    // over the route but clear of it: the view
  for (const surface of bridge.surfaces) {
    for (const polygon of surface.polygons) {
      // A polygon is { id, points, texture, uv } since the brid extraction kept
      // textures (2026-09); it used to be the bare point list.
      const points = Array.isArray(polygon) ? polygon : polygon.points;
      densify(points.map(([x, y, z]) => [x, z, y]), EDGE_STEP_M, (x, z, y) => {
        const ref = routeRef(x, z, HALF_WIDTH_M);
        if (!ref) return;
        const yAboveRail = y - elevationFor(ref.distanceM);
        if (yAboveRail >= 0 && yAboveRail <= HEIGHT_M) record(inside, ref, yAboveRail);
        else record(above, ref, yAboveRail);
      });
    }
  }
  if (inside.hits === 0 && above.hits === 0) continue;
  const identifiedAs = identify(bridge.boundsM);
  const contact = inside.hits > 0 ? inside : above;
  entries.push({
    modernRef: `plateau:brid/${bridge.id}`,
    sourceLayer: "brid",
    kind: inside.hits > 0 ? "clearance" : "crosses-above",
    identifiedAs,
    heightM: round2(bridge.boundsM.maxY - bridge.boundsM.minY),
    centroid: geodeticCentroid([[bridge.boundsM.minX, bridge.boundsM.minZ], [bridge.boundsM.maxX, bridge.boundsM.minZ], [bridge.boundsM.maxX, bridge.boundsM.maxZ], [bridge.boundsM.minX, bridge.boundsM.maxZ]]),
    conflict: summarise(contact),
    verticalM: {
      lowestAboveRailM: round2(contact.minYAboveRailM),
      highestAboveRailM: round2(contact.maxYAboveRailM),
    },
    obstructingSamples: inside.hits,
    clearSamples: above.hits,
  });
}

// ---- derived decks (the expressway drawn from the OSM layer) ------------------
for (const road of derivedDecks) {
  const inside = newContact();
  const above = newContact();
  const depth = road.deckBasis?.girder?.depthM ?? 0.69;
  const wallTop = road.deckBasis?.girder?.wallTopM ?? 2.0;
  // 点群で縁を測った床（deckEdgesM）は、左右の縁の遠い方までを掃く（広めに取る側）。
  const half = Math.max(road.widthM / 2, ...(road.deckEdgesM ?? []).flat());
  const pl = road.polyline;
  for (let i = 1; i < pl.length; i += 1) {
    const [ax, az] = pl[i - 1];
    const [bx, bz] = pl[i];
    const len = Math.hypot(bx - ax, bz - az);
    if (len === 0) continue;
    const nx = -(bz - az) / len;
    const nz = (bx - ax) / len;
    const steps = Math.max(1, Math.ceil(len / EDGE_STEP_M));
    for (let k = 0; k <= steps; k += 1) {
      const t = k / steps;
      const floorY = road.deckProfileM[i - 1] + (road.deckProfileM[i] - road.deckProfileM[i - 1]) * t;
      for (let w = -half; w <= half + 1e-9; w += 1) {
        const x = ax + (bx - ax) * t + nx * w;
        const z = az + (bz - az) * t + nz * w;
        const ref = routeRef(x, z, HALF_WIDTH_M);
        if (!ref) continue;
        const rail = elevationFor(ref.distanceM);
        const under = floorY - depth - rail;
        const top = floorY + wallTop - rail;
        if (under <= HEIGHT_M && top >= 0) {
          record(inside, ref, Math.max(0, under));
          record(inside, ref, Math.min(HEIGHT_M, top));
        } else record(above, ref, under);
      }
    }
  }
  if (inside.hits === 0 && above.hits === 0) continue;
  const contact = inside.hits > 0 ? inside : above;
  entries.push({
    modernRef: `osm-derived-deck/${road.id}`,
    sourceLayer: "derived-deck",
    kind: inside.hits > 0 ? "clearance" : "crosses-above",
    identifiedAs: { name: road.name ?? null, ref: road.ref ?? null, osmKind: road.osmKind },
    heightBasis: "derived (OSM layer, build-runtime-modern.mjs). Not measured.",
    centroid: geodeticCentroid(pl),
    conflict: summarise(contact),
    verticalM: {
      lowestAboveRailM: round2(contact.minYAboveRailM),
      highestAboveRailM: round2(contact.maxYAboveRailM),
    },
    obstructingSamples: inside.hits,
    clearSamples: above.hits,
  });
}

// ---- 首都高の橋脚（道路台帳附図から読んだ柱。描く物は streets-base.json の expresswayPiers） ----
// 柱1本を1件にする。梁は床の下面に付いていて、建築限界の高さ（レール面から 5.8 m）より上か、
// かかっても桁と同じ「上を通る物」なので、ここでは柱だけを掃く。
const ledgerPiers = readJson("../../public/tamaden-1969/modern/streets-base.json").expresswayPiers?.bents ?? [];
for (const bent of ledgerPiers) {
  const [[ax, az], [bx, bz]] = bent.beam;
  const length = Math.hypot(bx - ax, bz - az) || 1;
  const ux = (bx - ax) / length; const uz = (bz - az) / length;
  for (const column of bent.columns) {
    if (column.beamOnly) continue;
    const inside = newContact();
    const half = column.sideM / 2;
    const top = bent.topM - bent.beamDepthM;
    for (let a = -half; a <= half + 1e-9; a += column.sideM / 4) {
      for (let b = -half; b <= half + 1e-9; b += column.sideM / 4) {
        const x = column.x + ux * a - uz * b; const z = column.z + uz * a + ux * b;
        const ref = routeRef(x, z, HALF_WIDTH_M);
        if (!ref) continue;
        const rail = elevationFor(ref.distanceM);
        if (column.groundM - rail > HEIGHT_M || top < rail) continue;
        record(inside, ref, Math.max(0, column.groundM - rail));
        record(inside, ref, Math.min(HEIGHT_M, top - rail));
      }
    }
    if (inside.hits === 0) continue;
    entries.push({
      modernRef: `road-ledger-pier/${Math.round(column.x * 100)},${Math.round(column.z * 100)}`,
      sourceLayer: "ledger-pier",
      kind: "clearance",
      identifiedAs: { name: "首都高速3号渋谷線の橋脚", ref: null, osmKind: null },
      heightBasis: "位置は道路台帳附図、高さは真上の床の下面まで（build-runtime-modern.mjs）。",
      centroid: geodeticCentroid([[column.x, column.z]]),
      conflict: summarise(inside),
      verticalM: { lowestAboveRailM: round2(inside.minYAboveRailM), highestAboveRailM: round2(inside.maxYAboveRailM) },
      obstructingSamples: inside.hits,
      clearSamples: 0,
    });
  }
}

entries.sort((a, b) => (a.conflict.routeRangeM[0] ?? 0) - (b.conflict.routeRangeM[0] ?? 0));

// ---- report -----------------------------------------------------------------
const byKind = {};
for (const e of entries) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;

console.log(`envelope: half-width ${HALF_WIDTH_M} m, height ${HEIGHT_M} m (${envelopeDoc.id})`);
console.log(`route: 0 - ${ROUTE_LENGTH} m`);
console.log(`buildings: ${buildingsDoc.buildings.length} in corridor, ${buildingsTested} near the route, ${entries.filter((e) => e.sourceLayer === "bldg").length} touching the envelope`);
console.log(`bridges:   ${bridgesDoc.bridges.length} in corridor, ${entries.filter((e) => e.sourceLayer === "brid").length} touching or crossing`);
console.log(`ledger piers: ${ledgerPiers.reduce((sum, bent) => sum + bent.columns.length, 0)} columns drawn, ${entries.filter((e) => e.sourceLayer === "ledger-pier").length} inside the envelope`);
console.log(`derived decks: ${derivedDecks.length} drawn from the OSM layer, ${entries.filter((e) => e.sourceLayer === "derived-deck").length} touching or crossing`);
console.log(`kinds: ${JSON.stringify(byKind)}\n`);

const label = (e) => e.identifiedAs?.name ? `${e.identifiedAs.name}${e.identifiedAs.ref ? ` (${e.identifiedAs.ref})` : ""}` : "-";
console.log("route m           kind        overlap  closest   height  in-envelope Y   lat,lon                 identified");
for (const e of entries) {
  const [from, to] = e.conflict.routeRangeM;
  const band = e.verticalM ? `${String(e.verticalM.lowestAboveRailM).padStart(6)}..${String(e.verticalM.highestAboveRailM).padEnd(6)}` : `${String(0).padStart(6)}..${String(e.topAboveRailM ?? "-").padEnd(6)}`;
  console.log(
    `${String(from).padStart(7)}-${String(to).padEnd(8)} ${e.kind.padEnd(12)} ${String(e.conflict.lateralOverlapM).padStart(5)}m ${String(e.conflict.closestApproachM).padStart(6)}m ${String(e.heightM ?? "-").padStart(7)}m ${band}  ${e.centroid.latitudeDeg},${e.centroid.longitudeDeg}  ${label(e)}`,
  );
}

// Route coverage: how much of the line has something modern standing in it.
const occupied = new Array(Math.ceil(ROUTE_LENGTH) + 1).fill(false);
for (const e of entries) {
  if (e.kind !== "footprint" && e.kind !== "clearance") continue;
  const [from, to] = e.conflict.routeRangeM;
  for (let d = Math.floor(from); d <= Math.ceil(to); d += 1) occupied[d] = true;
}
const occupiedM = occupied.filter(Boolean).length;
console.log(`\nroute metres with a 2025 obstruction inside the 1969 envelope: ${occupiedM} of ${Math.ceil(ROUTE_LENGTH)} (${((occupiedM / ROUTE_LENGTH) * 100).toFixed(1)}%)`);

const out = {
  schemaVersion: "0.1.0",
  id: "tamaden-modern-interference-v1",
  frame: "tamaden-local-enu-v1",
  provenance: {
    measuredBy: "content/tamaden-1969/scripts/sweep-modern-interference.mjs",
    measuredAt: new Date().toISOString(),
    envelopeId: envelopeDoc.id,
    envelope: { halfWidthM: HALF_WIDTH_M, heightM: HEIGHT_M },
    edgeStepM: EDGE_STEP_M,
    inputs: [buildingsDoc.id, bridgesDoc.id, "public/tamaden-1969/modern/streets-osm-v1.json (derived expressway decks)", "reference/raw/osm/*-highways.json (identification only)"],
    // An empty stretch of route in this register means "not measured", not
    // "nothing in the way". PLATEAU's Meguro 2025 package has no brid
    // directory at all, and the route leaves Shibuya at 939 m (measured
    // against the ward boundary in the corridor subset), so no elevated
    // structure west of there - the Ohashi junction included - has been
    // tested. Readers and overlays must keep the two apart.
    coverage: {
      buildingsRangeM: [0, ROUTE_LENGTH],
      elevatedRangeM: [0, ROUTE_LENGTH],
      elevatedBasis: "PLATEAU brid (measured) for 0-939 m (Shibuya) and round 三軒茶屋 (Setagaya 53393573); elsewhere the expressway decks the modern edition draws from the OSM layer at a derived height (entries with sourceLayer derived-deck). Those heights are declared, not measured.",
      notMeasured: ["frn (street furniture)", "veg (street trees)", "central reservations", "piers of the derived decks (only the deck slab and walls are modelled)"],
    },
    note: "Geometric measurement only. `policy` is deliberately absent: how each entry is drawn is a human decision recorded separately, and construction years are not in any of these sources.",
    runtimeDistribution: false,
  },
  counts: { entries: entries.length, byKind, routeMetresObstructed: occupiedM },
  entries,
};
if (WRITE) {
  const outPath = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-modern-interference-v1.json");
  writeFileSync(outPath, JSON.stringify(out, null, 1), "utf8");
  console.log(`\nwrote ${outPath}`);
} else {
  console.log("\n(dry run - pass --write to save the register)");
}
