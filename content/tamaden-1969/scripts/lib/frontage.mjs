// Which street a building faces, judged from its footprint and the street's
// building line.
//
// extract-buildings-1969.mjs records `frontageRoadWidthM` as the width of the
// street whose CENTRELINE is nearest the building's CENTRE, within 22 m. That
// works for a lane. It fails on the streets the typology's 幹線 ladder is for:
// 玉川通り is 30 m wide with a 5 m footway, so its building line is 20.75 m from
// the centreline and the centre of a shop standing on that line is 23-27 m out
// - beyond the reach, or further than the centreline of the lane behind it.
// Measured on the shipped package 2026-12-15: of the buildings standing on the
// building line of 道玄坂・玉川通り, about one in eight was recorded as fronting
// a street of 15 m or more; a third were recorded as fronting none, and half
// as fronting a lane.
//
// So this asks the question the other way round: how far is the footprint
// from the line the street lets buildings stand on. The line is the one
// regularize-buildings.mjs moves a fronting building onto: half the street,
// the footway where the street has one, and the setback. The widest street
// whose line the footprint reaches is the street the building faces - a corner
// shop faces the main road, not the lane at its side.
//
// Node-only tooling.
import { photoMatchedRows } from "./photo-matched-rows.mjs";
import { resolveBuilding } from "./resolve-buildings.mjs";

/** As regularize-buildings.mjs R2 and extract-buildings-1969.mjs rule 3. */
const SETBACK_M = 0.6;
/**
 * How far behind the building line a footprint may stand and still front the
 * street. Read off the shipped package, not chosen: against streets of 15 m or
 * more, 562 footprints stand within 1 m of the line, 34 between 1 and 3 m, and
 * from 3 m on there are 25-60 in every metre - buildings that are simply
 * somewhere behind. The break is at 3 m.
 */
export const FRONTAGE_GAP_M = 3;

const CELL_M = 40;

/** Corners and edge midpoints of a rectangle; heading as build-runtime-buildings.mjs. */
function outlinePoints({ x, z, headingDeg, widthM, depthM }) {
  const rad = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const hw = widthM / 2;
  const hd = depthM / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]]
    .map(([lx, lz]) => [x + hz * lx + hx * lz, z - hx * lx + hz * lz]);
}

/**
 * Index the shipped street layer (corridor-streets-osm-v1.json).
 * Returns `facing(footprint)`: every street whose building line the footprint
 * reaches (within `reachM` behind it), widest first, as { id, name, widthM, gapM }.
 */
export function makeFrontageIndex(streets, reachM = FRONTAGE_GAP_M) {
  const footway = streets.footway;
  const segments = [];
  for (const road of streets.roads) {
    const footwayM = footway && road.widthM >= footway.minStreetWidthM
      ? footway.kerbStandoffM + (road.footwayWidthM ?? footway.widthM)
      : 0;
    const lineM = road.widthM / 2 + footwayM + SETBACK_M;
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.5) continue;
      segments.push({ ax, az, len, ux: (bx - ax) / len, uz: (bz - az) / len, offset: road.lateralOffsetM ?? 0, lineM, road });
    }
  }
  const grid = new Map();
  segments.forEach((s, i) => {
    const ex = s.ax + s.ux * s.len;
    const ez = s.az + s.uz * s.len;
    for (let cx = Math.floor(Math.min(s.ax, ex) / CELL_M); cx <= Math.floor(Math.max(s.ax, ex) / CELL_M); cx += 1) {
      for (let cz = Math.floor(Math.min(s.az, ez) / CELL_M); cz <= Math.floor(Math.max(s.az, ez) / CELL_M); cz += 1) {
        const key = `${cx},${cz}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
    }
  });
  // The widest building line is 玉川通り's, 20.75 m; two cells either way covers it.
  const REACH_CELLS = 2;

  /** Distance from a point to the paved band's own middle line (the band may be drawn off the polyline). */
  const toMiddle = (s, px, pz) => {
    const along = (px - s.ax) * s.ux + (pz - s.az) * s.uz;
    const across = (px - s.ax) * -s.uz + (pz - s.az) * s.ux - s.offset;
    const t = Math.max(0, Math.min(s.len, along));
    return Math.hypot(along - t, across);
  };

  return function facing(footprint) {
    const points = outlinePoints(footprint);
    const cx = Math.floor(footprint.x / CELL_M);
    const cz = Math.floor(footprint.z / CELL_M);
    const byRoad = new Map();
    for (let i = cx - REACH_CELLS; i <= cx + REACH_CELLS; i += 1) {
      for (let j = cz - REACH_CELLS; j <= cz + REACH_CELLS; j += 1) {
        for (const si of grid.get(`${i},${j}`) ?? []) {
          const s = segments[si];
          let nearest = Infinity;
          for (const [px, pz] of points) nearest = Math.min(nearest, toMiddle(s, px, pz));
          const gapM = nearest - s.lineM;
          if (gapM >= reachM) continue;
          const seen = byRoad.get(s.road.id);
          if (!seen || gapM < seen.gapM) byRoad.set(s.road.id, { id: s.road.id, name: s.road.name ?? null, widthM: s.road.widthM, gapM });
        }
      }
    }
    return [...byRoad.values()].sort((a, b) => b.widthM - a.widthM || a.gapM - b.gapM);
  };
}

/** Width of the street a footprint faces; 0 when it reaches no building line. */
export function frontageWidthOf(facing, footprint) {
  return facing(footprint)[0]?.widthM ?? 0;
}

/**
 * How far a shipped row may be from the traced building it came from. The fit
 * moves a building by at most 2.75 m, but regularize-buildings.mjs then pulls a
 * fronting building onto its street's building line (up to 4 m) and cuts
 * overlapping ones back, which moves the centre again: at 3.5 m 632 rows find
 * no traced building, at 6 m 95. Two rows never share one traced building -
 * the nearer row keeps it.
 */
const MATCH_M = 6;
const MATCH_CELL_M = 20;

function nearestTraced(list) {
  const grid = new Map();
  for (const b of list) {
    const key = `${Math.floor(b.placement.x / MATCH_CELL_M)},${Math.floor(b.placement.z / MATCH_CELL_M)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(b);
  }
  return (x, z) => {
    let traced = null;
    let distanceM = MATCH_M;
    const cx = Math.floor(x / MATCH_CELL_M);
    const cz = Math.floor(z / MATCH_CELL_M);
    for (let i = cx - 1; i <= cx + 1; i += 1) {
      for (let j = cz - 1; j <= cz + 1; j += 1) {
        for (const b of grid.get(`${i},${j}`) ?? []) {
          const d = Math.hypot(b.placement.x - x, b.placement.z - z);
          if (d < distanceM) { distanceM = d; traced = b; }
        }
      }
    }
    return traced ? { traced, distanceM } : null;
  };
}

/**
 * The reading of REF-WRD-FRONTAGE-EVIDENCE that holds for a row, or null.
 * A reading replaces the typology's answer only in the direction it declares:
 * "low" brings a row the area ladder made an RC block down to a shophouse,
 * "tall" brings a low row up to four storeys. A row the ladder already put on
 * the right side of the reading keeps the ladder's answer.
 */
function evidenceFor(evidence, routeRef, faced, footprint) {
  if (!evidence || !routeRef) return null;
  const ref = routeRef(footprint.x, footprint.z);
  const side = ref.lateralM >= 0 ? "south" : "north";
  const span = evidence.spans.find((sp) => sp.side === side && ref.distanceM >= sp.fromM && ref.distanceM < sp.toM);
  if (!span) return null;
  // The street is narrower before the widening starts; a span there says so.
  const minWidthM = span.minStreetWidthM ?? evidence.minStreetWidthM;
  if (!faced.some((street) => (street.name ?? "").startsWith(evidence.street) && street.widthM >= minWidthM)) return null;
  return { span, reading: evidence.readings[span.reading] };
}

/**
 * The rows of the shipped package whose type and height should change because
 * the street their footprint faces is wider than the one the extraction
 * recorded. Changes nothing itself.
 *
 * A width is only ever raised: a building the extraction tied to a lane keeps
 * the lane when no building line is within reach.
 *
 * `shippedTypology` is the typology the package was last resolved with. Pass it
 * when the typology file has been edited since, so that rows the resolver
 * decided then are told apart from rows set by hand.
 *
 * Rows left alone, and counted:
 *  - `photoMatched`: the row was measured in a photograph
 *    (REF-WRD-PHOTO-MATCHED-BUILDINGS), which wins over any rule;
 *  - `unmatched`: no traced building of the row's own within MATCH_M
 *    (rows cut far back);
 *  - `setElsewhere`: the shipped type or height is not what the resolver gives
 *    for the traced building today - set by hand or by a later script, or the
 *    match is a neighbour.
 */
export function frontageChanges({ pkg, streets, tracedRunning, tracedExtension, typology, shippedTypology = typology, overrides = {}, evidence = null, routeRef = null }) {
  const facing = makeFrontageIndex(streets);
  const running = nearestTraced(tracedRunning);
  const extension = nearestTraced(tracedExtension);
  const extensionFrom = pkg.extension?.fromIndex ?? pkg.buildings.length;
  const typeIndex = new Map(pkg.types.map((t, i) => [t.id, i]));

  const matches = pkg.buildings.map((row, i) => (i < extensionFrom ? running : extension)(row[0] / 100, row[1] / 100));
  const nearestRowOf = new Map();
  matches.forEach((m, i) => {
    if (!m) return;
    const held = nearestRowOf.get(m.traced.id);
    if (held === undefined || m.distanceM < matches[held].distanceM) nearestRowOf.set(m.traced.id, i);
  });

  const changes = [];
  const photoMatchedRow = photoMatchedRows(pkg);
  let photoMatched = 0;
  let unmatched = 0;
  let setElsewhere = 0;
  pkg.buildings.forEach((row, index) => {
    if (photoMatchedRow(row)) { photoMatched += 1; return; }
    const traced = matches[index] && nearestRowOf.get(matches[index].traced.id) === index ? matches[index].traced : null;
    if (!traced) { unmatched += 1; return; }
    const footprint = { x: row[0] / 100, z: row[1] / 100, headingDeg: row[2] / 2, widthM: row[3] / 100, depthM: row[4] / 100 };
    // Only ever raised: a lane the extraction recorded stays when no building line is in reach.
    const faced = facing(footprint);
    const facedM = Math.max(traced.frontageRoadWidthM, faced[0]?.widthM ?? 0);
    let r = resolveBuilding({ ...traced, frontageRoadWidthM: facedM }, typology, overrides);
    const read = overrides[traced.id] ? null : evidenceFor(evidence, routeRef, faced, footprint);
    if (read && [...(read.reading.raises ?? []), ...(read.reading.lowers ?? [])].includes(r.typeId)) {
      const type = typology.types.find((t) => t.id === read.reading.type);
      r = { ...r, typeId: type.id, heightM: Math.round(type.storeys * (type.storeyHeightM ?? typology.storeyHeightM) * 10) / 10 };
    }
    const ti = typeIndex.get(r.typeId);
    if (ti === undefined) throw new Error(`type ${r.typeId} is not in the shipped package`);
    const heightDm = Math.round(r.heightM * 10);
    if (row[6] === ti && row[7] === heightDm) return;
    // The row must be what the resolver gave it when it was shipped - with the
    // recorded width, or with the faced width under the typology of that time.
    const shippedAs = [traced.frontageRoadWidthM, facedM].map((widthM) => resolveBuilding({ ...traced, frontageRoadWidthM: widthM }, shippedTypology, overrides));
    if (!shippedAs.some((b) => typeIndex.get(b.typeId) === row[6] && Math.round(b.heightM * 10) === row[7])) { setElsewhere += 1; return; }
    changes.push({
      index,
      id: traced.id,
      recordedM: traced.frontageRoadWidthM,
      facedM,
      from: `${pkg.types[row[6]].id} ${row[7] / 10} m`,
      to: `${r.typeId} ${r.heightM} m`,
      typeIndex: ti,
      heightDm,
    });
  });
  return { changes, photoMatched, unmatched, setElsewhere, matchM: MATCH_M };
}

/** Below this, measured square to the street, a row on the building line is not a building. */
export const SLIVER_DEPTH_M = 4;
/**
 * How far behind a sliver the building that threw the shadow may stand. The
 * gap is what is left of the shadow, so it grows with the building. Of the 30
 * slivers on the south side the nearest row behind is within 3 m for 16,
 * 3-8 m for 6, and further than 8 m for 8 - those 8 are left with nothing
 * moved up to the line.
 */
const SLIVER_BEHIND_GAP_M = 8;

/**
 * 神泉町交差点. The slivers were looked at on the aerials from here west, where the street was widened in place.
 * Before it, 上通の先 was cut through anew and its row is set building by building.
 */
const WIDENED_FROM_M = 900;

/**
 * Rows on 玉川通り's building line that are too shallow to be buildings, and
 * what to do with each.
 *
 * What they are, read off the 1963 aerial the footprints were traced from
 * (eight looked at one by one, 2026-12-15): on the south side the strip is the
 * shadow a row of shops throws toward the road, with the front edge of their
 * roofs - the watershed cut it off the roof behind as a region of its own; on
 * the north side it is the pale ground cleared for the widening, which the
 * segmentation took for a roof. Neither is a building.
 *
 *  - south: the sliver goes, and the rows standing behind it, overlapping it
 *    along the street, are moved forward to where the sliver's face was - they
 *    are the buildings, and the model keeps a fronting building on the line
 *    (regularize-buildings.mjs R2). Moved, not grown: the size is what the
 *    aerial measured, the position is what it measures badly. A row
 *    that would land on a neighbour stays where it is;
 *  - north: the sliver goes. The rows behind keep their place.
 *
 * Returns { drop: [rowIndex], forward: [{ index, byM }] }. Changes nothing.
 * `routeRef(x, z)` gives { distanceM, lateralM } (lateral + is the south side).
 */
export function frontageSlivers({ pkg, streets, routeRef, street = "玉川通り", minStreetWidthM = 24, fromM = WIDENED_FROM_M }) {
  const facing = makeFrontageIndex(streets);
  const photoMatchedRow = photoMatchedRows(pkg);
  const rows = pkg.buildings.map((row, index) => {
    const footprint = { x: row[0] / 100, z: row[1] / 100, headingDeg: row[2] / 2, widthM: row[3] / 100, depthM: row[4] / 100 };
    const centre = routeRef(footprint.x, footprint.z);
    if (Math.abs(centre.lateralM) > 80) return null;
    const corners = outlinePoints(footprint).slice(0, 4).map(([x, z]) => routeRef(x, z));
    const along = corners.map((c) => c.distanceM);
    const out = corners.map((c) => Math.abs(c.lateralM)).sort((a, b) => a - b);
    return {
      index,
      photoMatched: photoMatchedRow(row),
      footprint,
      south: centre.lateralM >= 0,
      s0: Math.min(...along),
      s1: Math.max(...along),
      near: out[0],
      far: out[3],
      // Square to the street: two corners on the near face, two on the far one.
      square: out[1] - out[0] < 1 && out[3] - out[2] < 1,
    };
  }).filter(Boolean);

  const drop = [];
  const wanted = new Map();
  for (const sliver of rows) {
    if (sliver.photoMatched || sliver.s0 < fromM) continue;
    if (!sliver.square || sliver.far - sliver.near >= SLIVER_DEPTH_M) continue;
    if (!facing(sliver.footprint).some((s) => s.name === street && s.widthM >= minStreetWidthM)) continue;
    drop.push(sliver.index);
    if (!sliver.south) continue;
    // Nearest first: only the row directly behind is the sliver's building.
    let nearest = Infinity;
    const behindIt = [];
    for (const behind of rows) {
      // A building standing askew to the street counts too: its corner is what nears the line.
      if (behind.photoMatched || behind.index === sliver.index || behind.south !== sliver.south) continue;
      if (behind.far - behind.near < SLIVER_DEPTH_M) continue;
      if (Math.min(sliver.s1, behind.s1) - Math.max(sliver.s0, behind.s0) < 1) continue;
      const gapM = behind.near - sliver.far;
      if (gapM < -1 || gapM > SLIVER_BEHIND_GAP_M) continue;
      nearest = Math.min(nearest, gapM);
      behindIt.push({ behind, gapM });
    }
    for (const { behind, gapM } of behindIt) {
      if (gapM > nearest + 1) continue;
      const byM = behind.near - sliver.near;
      if (byM > (wanted.get(behind.index) ?? 0)) wanted.set(behind.index, byM);
    }
  }
  const dropped = new Set(drop);
  const byIndex = new Map(rows.map((r) => [r.index, r]));
  const forward = [];
  for (const [index, byM] of wanted) {
    if (dropped.has(index)) continue;
    const row = byIndex.get(index);
    const lands = rows.some((other) => other.index !== index && !dropped.has(other.index) && other.south === row.south
      && Math.min(row.s1, other.s1) - Math.max(row.s0, other.s0) > 0.3
      && Math.min(row.far - byM, other.far) - Math.max(row.near - byM, other.near) > 0.3
      // ...unless it stood on that neighbour before the move as well.
      && !(Math.min(row.far, other.far) - Math.max(row.near, other.near) > 0.3));
    if (!lands) forward.push({ index, byM });
  }
  return { drop, forward };
}
