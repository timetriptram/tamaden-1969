// World asset placement in ABSOLUTE coordinates.
//
// Why this module exists (2026-08-18, B12):
// Until now every world asset was authored as `anchor: { distanceM, lateralM }`
// — a position along the route centreline plus a sideways offset. That makes
// the route the coordinate authority, so every route re-trace silently drags
// every building, cross street and neighbouring-railway asset along the
// corridor. The consequences were all visible at once:
//   - `ROUTE_LENGTH` is 1684.3 m while the world files declare
//     `builtAgainstRouteLengthM: 1676.6` and the old defect register quotes yet another value
//     (1635.7), so `recalibrationPending` could never clear;
//   - intersection assets landed where the 1969 aerial photo has no cross
//     street at all (e.g. `osaka-cross-street-2`, distanceM 1120.8);
//   - the asset notes are full of "re-derived the anchor from the recorded
//     lat/lon after the CP-000 recalibration" — the same manual repair after
//     every trace.
//
// The route is a *measurement* of where the track ran; it is not a datum.
// Buildings and streets do not move when we improve that measurement. So
// placement is now absolute local-ENU metres and `distanceM`/`lateralM` are
// DERIVED (see `routeReferenceFor`) for zone lookup, LOD and diagnostics only.
//
// Frame (from geospatialTransform.ts): +X east, +Y up, +Z south, origin
// `TAMADEN_LOCAL_ORIGIN`, which is documented immutable precisely so that
// route calibration does not move world assets.
import {
  TAMADEN_LOCAL_ORIGIN,
  plateauToRuntime,
  type GeodeticPosition,
} from "./geospatialTransform.ts";
import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH, SPINE_LENGTH } from "./tamadenRoute.ts";

export const PLACEMENT_FRAME = "tamaden-local-enu-v1" as const;

/**
 * How a placement's absolute coordinates were obtained. This is provenance,
 * not decoration: `legacy-distanceM-freeze` means "whatever the old
 * route-relative anchor happened to evaluate to on 2026-08-18", which is a
 * position with no source backing, and must not be read as an aerial-photo
 * measurement.
 */
export type PlacementSource =
  | "aerial-trace"
  | "legacy-distanceM-freeze"
  | "terminal-datum"
  // A stop's island, placed on the line at the route document's stop distance,
  // which is itself projected from a place.
  | "route-stop-projection"
  // A line copied from OpenStreetMap, for features whose position has not
  // changed since 1969 (railways, author 2026-10-30). Overlaid on the 1961–69
  // aerial photos to within 2–3 m.
  | "osm-copied"
  // A line placed at a measured offset from an osm-copied line (the Toyoko
  // station tracks, parallel to the JNR freight line at distances read from
  // the 1974–78 aerial photos and the Tokyu section drawing).
  | "osm-derived"
  // A building that stood until recently, registered to its LOD2 in an older
  // PLATEAU release (渋谷区 2020年度版), 2026-12-24.
  | "plateau-registered"
  // A shape read from a 3D reconstruction (COLMAP) of the 1968 helicopter
  // footage of Shibuya, registered to this frame (2026-11-08).
  | "video-reconstruction";

/**
 * The part of a placement the geometry helpers actually need. Kept separate
 * from `AbsolutePlacement` so callers can pass a placement read straight out of
 * a JSON import, where TypeScript widens `frame` to `string`.
 */
export interface PlacementLike {
  /** Metres east of TAMADEN_LOCAL_ORIGIN. Authoritative. */
  x: number;
  /** Metres south of TAMADEN_LOCAL_ORIGIN. Authoritative. */
  z: number;
  /** Compass bearing of the asset's local +Z axis: 0 = north, 90 = east. */
  headingDeg: number;
}

export interface AbsolutePlacement extends PlacementLike {
  frame: typeof PLACEMENT_FRAME;
  /** Derived from x/z for GIS cross-check and for re-reading against the photo. */
  geo: { latitudeDeg: number; longitudeDeg: number };
  source: PlacementSource;
}

// ---- geodetic <-> local ENU -------------------------------------------------

export const enuFromGeo = (latitudeDeg: number, longitudeDeg: number) => {
  const p = plateauToRuntime({ latitudeDeg, longitudeDeg, elevationM: 0 });
  return { x: p.x, z: p.z };
};

// plateauToRuntime has no closed-form inverse here, but over a 2 km corridor the
// projection is linear to well under a millimetre. Differentiate once at the
// origin and invert the 2x2 Jacobian — the same trick aerial-compare.ts and
// world-compare-server.ts already use for their hover readout.
const EPS_DEG = 1e-5;
const originEnu = plateauToRuntime(TAMADEN_LOCAL_ORIGIN);
const perLat = plateauToRuntime({ ...TAMADEN_LOCAL_ORIGIN, latitudeDeg: TAMADEN_LOCAL_ORIGIN.latitudeDeg + EPS_DEG });
const perLon = plateauToRuntime({ ...TAMADEN_LOCAL_ORIGIN, longitudeDeg: TAMADEN_LOCAL_ORIGIN.longitudeDeg + EPS_DEG });
const dxdlat = (perLat.x - originEnu.x) / EPS_DEG;
const dzdlat = (perLat.z - originEnu.z) / EPS_DEG;
const dxdlon = (perLon.x - originEnu.x) / EPS_DEG;
const dzdlon = (perLon.z - originEnu.z) / EPS_DEG;
const jacobianDet = dxdlat * dzdlon - dxdlon * dzdlat;

const linearGeoFromEnu = (x: number, z: number) => ({
  latitudeDeg: TAMADEN_LOCAL_ORIGIN.latitudeDeg + (dzdlon * x - dxdlon * z) / jacobianDet,
  longitudeDeg: TAMADEN_LOCAL_ORIGIN.longitudeDeg + (-dzdlat * x + dxdlat * z) / jacobianDet,
});

/**
 * Inverse of `enuFromGeo`. The single linear solve above is only good to ~0.16 m
 * at the far (Ohashi) end of the corridor, which would show up as a real offset
 * when these coordinates are re-read against the aerial photo, so refine with
 * Newton steps against the exact forward projection. Converges to well under a
 * millimetre in two iterations.
 */
export const geoFromEnu = (x: number, z: number) => {
  let guess = linearGeoFromEnu(x, z);
  for (let i = 0; i < 3; i += 1) {
    const at = enuFromGeo(guess.latitudeDeg, guess.longitudeDeg);
    const ex = x - at.x;
    const ez = z - at.z;
    if (Math.hypot(ex, ez) < 1e-6) break;
    guess = {
      latitudeDeg: guess.latitudeDeg + (dzdlon * ex - dxdlon * ez) / jacobianDet,
      longitudeDeg: guess.longitudeDeg + (-dzdlat * ex + dxdlat * ez) / jacobianDet,
    };
  }
  return guess;
};

// ---- heading ----------------------------------------------------------------

/** Unit vector of a compass bearing in the runtime frame (+X east, +Z south). */
export const headingVector = (headingDeg: number) => {
  const rad = (headingDeg * Math.PI) / 180;
  return { x: Math.sin(rad), z: -Math.cos(rad) };
};

export const headingFromVector = (x: number, z: number) =>
  ((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360;

/**
 * Local asset coordinates to world. The basis is deliberately identical to the
 * one the route-relative authoring used (local +Z along the asset's own
 * heading, local +X to `(h.z, -h.x)`), so migrating an asset is a pure change
 * of basis and no footprint had to be re-digitised.
 */
export const placeLocal = (placement: PlacementLike, localX: number, localZ: number) => {
  const h = headingVector(placement.headingDeg);
  return {
    x: placement.x + h.z * localX + h.x * localZ,
    z: placement.z - h.x * localX + h.z * localZ,
  };
};

export const makePlacement = (
  x: number,
  z: number,
  headingDeg: number,
  source: PlacementSource,
): AbsolutePlacement => ({
  frame: PLACEMENT_FRAME,
  x,
  z,
  headingDeg: ((headingDeg % 360) + 360) % 360,
  geo: geoFromEnu(x, z),
  source,
});

// ---- derived route reference ------------------------------------------------

const ROUTE_STRIDE_M = 1;
const routeSamples: Array<{ d: number; x: number; z: number }> = [];
// The whole traced line, so a building past 大橋 projects onto the
// extension instead of piling up on the running route's end.
for (let d = 0; d <= SPINE_LENGTH; d += ROUTE_STRIDE_M) routeSamples.push({ d, x: routeX(d), z: routeZ(d) });
if (routeSamples[routeSamples.length - 1].d < SPINE_LENGTH) {
  routeSamples.push({ d: SPINE_LENGTH, x: routeX(SPINE_LENGTH), z: routeZ(SPINE_LENGTH) });
}

export interface RouteReference {
  distanceM: number;
  lateralM: number;
  /** Perpendicular distance to the centreline. Large values mean "this asset is
   *  simply not near the line", which is legitimate for a traced side street. */
  offsetM: number;
}

/**
 * Nearest point on the route centreline. DERIVED — never store this back as an
 * asset's position. It exists so zone lookup, the recalibration diagnostics and
 * distance-based LOD keep working after the move to absolute placement.
 */
export const routeReferenceFor = (x: number, z: number): RouteReference => projectOnto(routeSamples.length, x, z);

// The running route's samples end here (渋谷—大橋, `ROUTE_LENGTH`).
const serviceSampleCount = routeSamples.findIndex((sample) => sample.d >= ROUTE_LENGTH) + 1 || routeSamples.length;
/**
 * `routeReferenceFor` against the running route only (渋谷—大橋), as it was
 * before F03-3 traced the line on to 三軒茶屋: a point past 大橋 projects onto
 * 大橋. For data whose sources end there - the modern edition's PLATEAU
 * extracts until F03-5 - so their bands and tiles stay as they were built.
 */
export const serviceRouteReferenceFor = (x: number, z: number): RouteReference => projectOnto(serviceSampleCount, x, z);

// 線分の格子索引。街路の作り直し（rebuildStreets）は道路の頂点ごとにここを
// 呼び、全線の1 m刻みの線分を毎回なめていたので、250 mの街路タイルを越える
// たびに描画が約1秒止まっていた（2026-10-26計測）。
//
// 結果は全探索と同じになる：点から GRID_CELL_M 以内にある線分は、その点の
// cellと隣の8 cellのどれかに登録されている（線分の外接箱がその近い点を
// 含むので）。見つかった最短が GRID_CELL_M 以内ならそれより近い線分は候補に
// 入っている。等距離は小さい番号が勝つのも全探索と同じ（番号順に調べる）。
// 2 cell（64 m）より遠い点は、束の外接箱で枝刈りした番号順の探索に回る。
const GRID_CELL_M = 32;
const cellKey = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);
const segmentGrid = new Map<number, number[]>();
for (let i = 0; i < routeSamples.length - 1; i += 1) {
  const a = routeSamples[i];
  const b = routeSamples[i + 1];
  const cx0 = Math.floor(Math.min(a.x, b.x) / GRID_CELL_M);
  const cx1 = Math.floor(Math.max(a.x, b.x) / GRID_CELL_M);
  const cz0 = Math.floor(Math.min(a.z, b.z) / GRID_CELL_M);
  const cz1 = Math.floor(Math.max(a.z, b.z) / GRID_CELL_M);
  for (let cx = cx0; cx <= cx1; cx += 1) {
    for (let cz = cz0; cz <= cz1; cz += 1) {
      const key = cellKey(cx, cz);
      const list = segmentGrid.get(key);
      if (list) list.push(i);
      else segmentGrid.set(key, [i]);
    }
  }
}

/** `segments`（線分の番号の並び）、無ければ from から to の手前までの線分のうち、いちばん近い所。 */
function nearestOnSegments(segments: readonly number[] | null, x: number, z: number, from = 0, to = segments?.length ?? 0): RouteReference {
  let distanceM = 0;
  let lateralM = 0;
  let nearestM = Infinity;
  for (let n = from; n < to; n += 1) {
    const i = segments ? segments[n] : n;
    const a = routeSamples[i];
    const b = routeSamples[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    if (len2 === 0) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const offsetM = Math.hypot(x - px, z - pz);
    if (offsetM >= nearestM) continue;
    const len = Math.sqrt(len2);
    const tx = abx / len;
    const tz = abz / len;
    distanceM = a.d + t * (b.d - a.d);
    lateralM = (x - px) * tz + (z - pz) * -tx;
    nearestM = offsetM;
  }
  return { distanceM, lateralM, offsetM: nearestM };
}


/** Exhaustive scan; the reference `projectOnto` must agree with. */
export function projectOntoExhaustive(sampleCount: number, x: number, z: number): RouteReference {
  return nearestOnSegments(null, x, z, 0, sampleCount - 1);
}

// 遠い点のための枝刈り。線分を CHUNK 本ずつ外接箱にまとめ、箱までの距離が
// 今の最短より遠い束は丸ごと飛ばす。束は番号順に調べ、等距離は小さい番号が
// 勝つので、結果は全探索と同じ。
const CHUNK = 32;
const chunkBoxes: Array<{ first: number; minX: number; maxX: number; minZ: number; maxZ: number }> = [];
for (let first = 0; first < routeSamples.length - 1; first += CHUNK) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = first; i <= Math.min(first + CHUNK, routeSamples.length - 1); i += 1) {
    const { x, z } = routeSamples[i];
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  chunkBoxes.push({ first, minX, maxX, minZ, maxZ });
}

function projectOntoPruned(sampleCount: number, x: number, z: number, boundM: number): RouteReference {
  let best: RouteReference = { distanceM: 0, lateralM: 0, offsetM: Infinity };
  const lastSegment = sampleCount - 2;
  const boxDistance = (box: (typeof chunkBoxes)[number]) => Math.hypot(Math.max(box.minX - x, 0, x - box.maxX), Math.max(box.minZ - z, 0, z - box.maxZ));
  // 上限を先に締める：箱がいちばん近い束の最短は、答え以上の値である。
  if (!Number.isFinite(boundM)) {
    let nearest: (typeof chunkBoxes)[number] | null = null;
    let nearestDistance = Infinity;
    for (const box of chunkBoxes) {
      if (box.first > lastSegment) break;
      const d = boxDistance(box);
      if (d < nearestDistance) { nearestDistance = d; nearest = box; }
    }
    if (nearest) boundM = nearestOnSegments(null, x, z, nearest.first, Math.min(nearest.first + CHUNK, lastSegment + 1)).offsetM;
  }
  for (const box of chunkBoxes) {
    if (box.first > lastSegment) break;
    if (boxDistance(box) > Math.min(boundM, best.offsetM)) continue;
    const found = nearestOnSegments(null, x, z, box.first, Math.min(box.first + CHUNK, lastSegment + 1));
    if (found.offsetM < best.offsetM) best = found;
  }
  return best;
}

const MAX_RING = 2;
const visitedStamp = new Uint32Array(routeSamples.length);
let stamp = 0;

function projectOnto(sampleCount: number, x: number, z: number): RouteReference {
  const cx = Math.floor(x / GRID_CELL_M);
  const cz = Math.floor(z / GRID_CELL_M);
  // 近い順に輪を広げる。輪 k まで調べて最短が k cell 以内なら、それより近い
  // 線分はすべて候補に入っている。
  const candidates: number[] = [];
  stamp += 1;
  let bound = Infinity;
  for (let ring = 1; ring <= MAX_RING; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring && ring > 1) continue;
        const list = segmentGrid.get(cellKey(cx + dx, cz + dz));
        if (!list) continue;
        for (const i of list) {
          if (i >= sampleCount - 1 || visitedStamp[i] === stamp) continue;
          visitedStamp[i] = stamp;
          candidates.push(i);
        }
      }
    }
    if (candidates.length === 0) continue;
    candidates.sort((a, b) => a - b);
    const best = nearestOnSegments(candidates, x, z);
    if (best.offsetM <= ring * GRID_CELL_M) return best;
    bound = best.offsetM;
  }
  // 候補で見つかった最短は上限として使える（それより遠い束に答えは無い）。
  return projectOntoPruned(sampleCount, x, z, bound);
}

/** Sample count of the whole traced line, for checking `projectOnto` against the exhaustive scan. */
export const ROUTE_SEGMENT_SAMPLE_COUNT = routeSamples.length;
export const SERVICE_SEGMENT_SAMPLE_COUNT = serviceSampleCount;

// ---- legacy migration -------------------------------------------------------

/**
 * Evaluate a pre-B12 `anchor: { distanceM, lateralM }` + `rotationDeg` against
 * the CURRENT route and return the equivalent absolute placement.
 *
 * This freezes the asset exactly where it renders today — it does NOT make the
 * position correct. Assets whose anchors were authored against the 1676.6 m
 * route are still in the wrong place; freezing them merely stops them moving
 * again while they wait to be re-derived from the aerial photo.
 */
export const placementFromLegacyAnchor = (
  distanceM: number,
  lateralM: number,
  rotationDeg = 0,
  source: PlacementSource = "legacy-distanceM-freeze",
): AbsolutePlacement => {
  const clamped = Math.max(0, Math.min(ROUTE_LENGTH, distanceM));
  const a = Math.max(0, clamped - 2);
  const b = Math.min(ROUTE_LENGTH, clamped + 2);
  const dx = routeX(b) - routeX(a);
  const dz = routeZ(b) - routeZ(a);
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len;
  const tz = dz / len;
  const x = routeX(clamped) + tz * lateralM;
  const z = routeZ(clamped) - tx * lateralM;
  // Legacy local +Z pointed along the route tangent, then rotated by
  // rotationDeg within the (perp, tangent) basis. Its absolute bearing is
  // therefore the tangent's bearing plus rotationDeg.
  return makePlacement(x, z, headingFromVector(tx, tz) + rotationDeg, source);
};

export const geodeticOrigin: GeodeticPosition = TAMADEN_LOCAL_ORIGIN;
