import routeDocument from "../data/routes/tamagawa-shibuya-ohashi-georeferenced.json" with { type: "json" };
import extensionDocument from "../data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json" with { type: "json" };
import { plateauToRuntime } from "./geospatialTransform.ts";

type RouteControlPoint = Readonly<{
  id: string;
  longitudeDeg: number;
  latitudeDeg: number;
  elevationM: number;
}>;

type HorizontalAlignmentSegment = Readonly<{
  id: string;
  startControlPointId: string;
  endControlPointId: string;
  interpolation: "linear" | "arc" | "cubic-hermite" | "catmull-rom";
  // 円曲線（"arc"）の半径。両端の制御点を通る半径 radiusM の円で、曲がる向きは
  // startTangentDeg から endTangentDeg へ向きが変わる側。
  radiusM?: number;
  startTangentControlPointId?: string;
  endTangentControlPointId?: string;
  // Explicit tangent heading (degrees, atan2(z, x) convention in the runtime
  // x/z plane) at this segment's own start/end control point. Preferred over
  // *TangentControlPointId when present: a single referenced control point
  // cannot express the centered tangent a smooth interior point of a
  // hermite-hermite chain needs (direction to the *next* neighbor past the
  // far side), only a one-sided estimate, which left small reverse-curvature
  // ("negative R") wiggles right after each interior control point.
  startTangentDeg?: number;
  endTangentDeg?: number;
}>;

type RouteSample = Readonly<{
  distanceM: number;
  x: number;
  y: number;
  z: number;
}>;

export const TAMAGAWA_GEOREFERENCED_ROUTE = Object.freeze({
  ...routeDocument,
  notes: Object.freeze([...routeDocument.notes]),
  stops: Object.freeze(routeDocument.stops.map((stop) => Object.freeze(stop))),
  geometry: Object.freeze({
    ...routeDocument.geometry,
    horizontalSegments: Object.freeze(routeDocument.geometry.horizontalSegments.map((segment) => Object.freeze(segment))),
    controlPoints: Object.freeze(routeDocument.geometry.controlPoints.map((point) => Object.freeze(point))),
  }),
  alignmentSegments: Object.freeze(routeDocument.alignmentSegments.map((segment) => Object.freeze(segment))),
});


const catmullRom = (a: number, b: number, c: number, d: number, t: number) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    2 * b
    + (-a + c) * t
    + (2 * a - 5 * b + 4 * c - d) * t2
    + (-a + 3 * b - 3 * c + d) * t3
  );
};

const cubicHermite = (
  start: number,
  end: number,
  startTangent: number,
  endTangent: number,
  t: number,
) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * start
    + (t3 - 2 * t2 + t) * startTangent
    + (-2 * t3 + 3 * t2) * end
    + (t3 - t2) * endTangent;
};

interface Arc { x0: number; z0: number; radiusM: number; side: 1 | -1; startHeading: number; sweep: number }

/**
 * 円曲線：両端の点を通る半径 radiusM の円。side は、右へ曲がるとき 1。接線の向きは弦に対して対称で、
 * data の startTangentDeg・endTangentDeg とは制御点の座標の丸め（1e-7°、約1 cm）の分しか違わない
 * （tests の route-geometry で確かめる）。
 */
function arcBetween(p1: { x: number; z: number }, p2: { x: number; z: number }, alignment: HorizontalAlignmentSegment): Arc {
  const chordLength = Math.hypot(p2.x - p1.x, p2.z - p1.z);
  const radiusM = alignment.radiusM;
  if (radiusM === undefined || alignment.startTangentDeg === undefined || alignment.endTangentDeg === undefined
    || !(radiusM > chordLength / 2)) {
    throw new Error(`arc ${alignment.id}: radiusM（弦の半分より大きい）と両端の向きが要る`);
  }
  const turnDeg = ((alignment.endTangentDeg - alignment.startTangentDeg + 540) % 360) - 180;
  const side = turnDeg >= 0 ? 1 : -1;
  const halfSweep = Math.asin(chordLength / (2 * radiusM));
  return { x0: p1.x, z0: p1.z, radiusM, side, startHeading: Math.atan2(p2.z - p1.z, p2.x - p1.x) - side * halfSweep, sweep: 2 * halfSweep };
}

/** 円の上を等しい間隔で進んだ、割合 t（0〜1）の点と向き。 */
function pointOnArc(arc: Arc, t: number) {
  const headingRad = arc.startHeading + arc.side * arc.sweep * t;
  return {
    x: arc.x0 + arc.side * arc.radiusM * (Math.sin(headingRad) - Math.sin(arc.startHeading)),
    z: arc.z0 - arc.side * arc.radiusM * (Math.cos(headingRad) - Math.cos(arc.startHeading)),
    headingRad,
  };
}

type RawSample = { x: number; y: number; z: number; controlIndex: number; segmentT: number };

// One route document's horizontal alignment, sampled 32 times per control
// segment (arcs: every 0.5 m or finer). The last sample is the document's final control point.
function sampleDocumentAlignment(document: {
  geometry: { controlPoints: readonly RouteControlPoint[]; horizontalSegments: readonly unknown[] };
}) {
  const controlPoints = document.geometry.controlPoints;
  const controls = controlPoints.map((point: RouteControlPoint) => plateauToRuntime({
    longitudeDeg: point.longitudeDeg,
    latitudeDeg: point.latitudeDeg,
    elevationM: point.elevationM,
  }));
  const controlIndexById = new Map(controlPoints.map((point, index) => [point.id, index]));
  const horizontalSegments = document.geometry.horizontalSegments as readonly HorizontalAlignmentSegment[];
  const alignmentForControlSegment = (controlSegmentIndex: number) => horizontalSegments.find((segment) => {
    const start = controlIndexById.get(segment.startControlPointId);
    const end = controlIndexById.get(segment.endControlPointId);
    return start !== undefined && end !== undefined && controlSegmentIndex >= start && controlSegmentIndex < end;
  });

  const rawSamples: RawSample[] = [];
  for (let segment = 0; segment < controls.length - 1; segment += 1) {
    const p0 = controls[Math.max(0, segment - 1)];
    const p1 = controls[segment];
    const p2 = controls[segment + 1];
    const p3 = controls[Math.min(controls.length - 1, segment + 2)];
    const alignment = alignmentForControlSegment(segment);
    // 円曲線は 0.5 m 以下の間隔で刻む（弦が円の内側へ入る量は R 96.5 m で 0.3 mm）。32 等分だと
    // 道玄坂の出口で 2.1 m の弦になり、あとの 2 m ごとの打ち直しと重なって 1 cm 内側へ入る。
    const subdivisions = alignment?.interpolation === "arc"
      ? Math.max(32, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / 0.5))
      : 32;
    for (let index = 0; index < subdivisions; index += 1) {
      const t = index / subdivisions;
      let x: number;
      let z: number;
      if (alignment?.interpolation === "linear") {
        x = p1.x + (p2.x - p1.x) * t;
        z = p1.z + (p2.z - p1.z) * t;
      } else if (alignment?.interpolation === "arc") {
        ({ x, z } = pointOnArc(arcBetween(p1, p2, alignment), t));
      } else if (alignment?.interpolation === "cubic-hermite") {
        const chordLength = Math.hypot(p2.x - p1.x, p2.z - p1.z);
        let startTangentX: number;
        let startTangentZ: number;
        let endTangentX: number;
        let endTangentZ: number;
        if (alignment.startTangentDeg !== undefined && alignment.endTangentDeg !== undefined) {
          // Explicit heading, resolved once by the route author from the true
          // local curve direction (straight-match at a linear boundary,
          // centered direction to the next-but-one control point at an
          // interior hermite/hermite joint). Magnitude is still this
          // segment's own chord length for a well-conditioned cubic.
          const startRad = alignment.startTangentDeg * Math.PI / 180;
          const endRad = alignment.endTangentDeg * Math.PI / 180;
          startTangentX = Math.cos(startRad) * chordLength;
          startTangentZ = Math.sin(startRad) * chordLength;
          endTangentX = Math.cos(endRad) * chordLength;
          endTangentZ = Math.sin(endRad) * chordLength;
        } else {
          const startTangentIndex = alignment.startTangentControlPointId
            ? controlIndexById.get(alignment.startTangentControlPointId)
            : undefined;
          const endTangentIndex = alignment.endTangentControlPointId
            ? controlIndexById.get(alignment.endTangentControlPointId)
            : undefined;
          if (startTangentIndex === undefined || endTangentIndex === undefined) {
            throw new Error(`Missing tangent control for ${alignment.id}`);
          }
          const startReference = controls[startTangentIndex];
          const endReference = controls[endTangentIndex];
          const startDirectionX = p1.x - startReference.x;
          const startDirectionZ = p1.z - startReference.z;
          const startDirectionLength = Math.hypot(startDirectionX, startDirectionZ);
          startTangentX = startDirectionX / startDirectionLength * chordLength;
          startTangentZ = startDirectionZ / startDirectionLength * chordLength;
          // Tangent direction points from p2 toward the next control point, but
          // magnitude is rescaled to this segment's own chord length (symmetric
          // with the start tangent above). A raw Catmull-Rom-style (endReference
          // - p1) * 0.5 only stays well-behaved when neighboring segments have
          // similar length; once a short hermite segment sits next to a long
          // straight run, that raw magnitude can be many times the chord length
          // and the curve loops back on itself near its start.
          const endDirectionX = endReference.x - p2.x;
          const endDirectionZ = endReference.z - p2.z;
          const endDirectionLength = Math.hypot(endDirectionX, endDirectionZ);
          endTangentX = endDirectionX / endDirectionLength * chordLength;
          endTangentZ = endDirectionZ / endDirectionLength * chordLength;
        }
        x = cubicHermite(p1.x, p2.x, startTangentX, endTangentX, t);
        z = cubicHermite(p1.z, p2.z, startTangentZ, endTangentZ, t);
      } else {
        x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
        z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      }
      rawSamples.push({
        x,
        // Elevation no longer comes from the horizontal control points at all
        // (see elevationAtRaw below) - kept as 0 here and overwritten once
        // cumulative distance is known, since the vertical profile is indexed
        // by distanceM, not by (segment, t).
        y: 0,
        z,
        controlIndex: segment,
        segmentT: t,
      });
    }
  }
  rawSamples.push({ ...controls.at(-1)!, controlIndex: controls.length - 1, segmentT: 0 });
  return rawSamples.map((sample) => ({ ...sample, controlPointId: controlPoints[sample.controlIndex].id }));
}

// the line is traced past 大橋 to 三軒茶屋 (and the 駒沢 stub) in its
// own document, which continues from the running route's last control point
// (`continuesFrom`). Both are sampled here as ONE line, the SPINE, so every
// world tool and the runtime's projection (`routeReferenceFor`) see the whole
// corridor. Where trains run is a separate question: since F03-4 trains run
// 渋谷—三軒茶屋 (`ROUTE_LENGTH`), and the line goes on past the stop as the 駒沢
// stub (`SPINE_LENGTH`).
if (extensionDocument.continuesFrom.routeId !== routeDocument.id
  || extensionDocument.geometry.controlPoints[0].id !== routeDocument.geometry.controlPoints.at(-1)!.id) {
  throw new Error("extension route does not continue from the running route's last control point");
}
const baseSamples = sampleDocumentAlignment(TAMAGAWA_GEOREFERENCED_ROUTE);
// The extension's first sample is the running route's last one (CP-010).
const rawSamples = [...baseSamples, ...sampleDocumentAlignment(extensionDocument as typeof extensionDocument).slice(1)];
const baseSampleCount = baseSamples.length;

const cumulativeDistances = [0];
for (let index = 1; index < rawSamples.length; index += 1) {
  const previous = rawSamples[index - 1];
  const current = rawSamples[index];
  cumulativeDistances.push(cumulativeDistances[index - 1] + Math.hypot(current.x - previous.x, current.z - previous.z));
}

const rawLengthM = cumulativeDistances.at(-1)!;
const rawBaseLengthM = cumulativeDistances[baseSampleCount - 1];
export const routeControlPointDistancesM = Object.freeze(Object.fromEntries(
  rawSamples.flatMap((sample, index) => sample.segmentT === 0
    ? [[sample.controlPointId, cumulativeDistances[index]]]
    : []),
));
const interpolateRawAt = (distanceM: number) => {
  const clamped = Math.max(0, Math.min(rawLengthM, distanceM));
  let low = 0;
  let high = cumulativeDistances.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (cumulativeDistances[middle] <= clamped) low = middle;
    else high = middle;
  }
  const startDistance = cumulativeDistances[low];
  const endDistance = cumulativeDistances[high];
  const alpha = endDistance === startDistance ? 0 : (clamped - startDistance) / (endDistance - startDistance);
  const start = rawSamples[low];
  const end = rawSamples[high];
  return {
    x: start.x + (end.x - start.x) * alpha,
    y: start.y + (end.y - start.y) * alpha,
    z: start.z + (end.z - start.z) * alpha,
  };
};

// Elevation comes from geometry.verticalProfile — a distanceM/elevationM table
// every 10 m, written by scripts/fit-vertical-profile.mjs: constant grades
// joined by vertical curves, fitted to the PLATEAU corridor DEM outside the
// spans the route data declares the DEM is not the 1969 rail surface. The DEM
// itself is not runtime-distributable; only these plain numbers are.
type VerticalProfile = { intervalM: number; distancesM: readonly number[]; elevationsM: readonly number[] };
const baseProfile = TAMAGAWA_GEOREFERENCED_ROUTE.geometry.verticalProfile as VerticalProfile | undefined;
const extensionProfile = extensionDocument.geometry.verticalProfile as VerticalProfile | undefined;
if (!baseProfile || baseProfile.distancesM.length < 2) {
  throw new Error("route geometry.verticalProfile missing or too short — run scripts/fit-vertical-profile.mjs --write");
}
if (!extensionProfile || extensionProfile.distancesM.length < 2) {
  throw new Error("extension geometry.verticalProfile missing — run scripts/fit-vertical-profile.mjs --write");
}
// The extension's profile starts at 0 at CP-010; fit-vertical-profile fits the
// two as one line, so its first value equals the running route's last one.
const verticalProfile = {
  distancesM: [...baseProfile.distancesM, ...extensionProfile.distancesM.slice(1).map((d) => d + rawBaseLengthM)],
  elevationsM: [...baseProfile.elevationsM, ...extensionProfile.elevationsM.slice(1)],
};
const elevationAtProfile = (distanceM: number): number => {
  const { distancesM, elevationsM } = verticalProfile;
  const clamped = Math.max(distancesM[0], Math.min(distancesM.at(-1)!, distanceM));
  let low = 0;
  let high = distancesM.length - 1;
  while (low + 1 < high) {
    const middle = (low + high) >> 1;
    if (distancesM[middle] <= clamped) low = middle;
    else high = middle;
  }
  const startDistance = distancesM[low];
  const endDistance = distancesM[high];
  const alpha = endDistance === startDistance ? 0 : (clamped - startDistance) / (endDistance - startDistance);
  return elevationsM[low] + (elevationsM[high] - elevationsM[low]) * alpha;
};

const SAMPLE_INTERVAL_M = 2;
const resampledRoute = Array.from(
  { length: Math.ceil(rawLengthM / SAMPLE_INTERVAL_M) + 1 },
  (_, index) => {
    const distanceM = Math.min(rawLengthM, index * SAMPLE_INTERVAL_M);
    const { x, z } = interpolateRawAt(distanceM);
    return { distanceM, x, y: elevationAtProfile(distanceM), z };
  },
);
const routeSamples: readonly RouteSample[] = Object.freeze(resampledRoute.map((sample) => Object.freeze(sample)));

/**
 * The end of the 渋谷—大橋 document (1,692.5 m): where the line ended before
 * F03. The depot fan, the modern edition's PLATEAU extracts and every tool
 * that builds the 渋谷—大橋 world measure against this.
 */
export const BASE_ROUTE_LENGTH = Math.round(rawBaseLengthM * 10) / 10;
/**
 * How far the traced line goes: 渋谷—三軒茶屋 and the 駒沢 stub. Geometry
 * (`routeX`, `routeZ`, `elevationFor`, `routeReferenceFor`) and the world built
 * along the line use this; operation uses `ROUTE_LENGTH`.
 */
export const SPINE_LENGTH = Math.round(rawLengthM * 10) / 10;
export const SHARED_TRACK_START = TAMAGAWA_GEOREFERENCED_ROUTE.sharedTrackStartM;
export const trackCentreSpacing_m = TAMAGAWA_GEOREFERENCED_ROUTE.trackSpacingM;
export const TRAIN_TRACK_OFFSET = trackCentreSpacing_m / 2;
export const TRAIN_START_OFFSET = TAMAGAWA_GEOREFERENCED_ROUTE.trainStartOffsetM;
// Stops: the 渋谷—大橋 document's, then the extension's past 大橋. The
// extension lists 大橋 too (its distance 0, the old line end); the running
// route's 大橋 is the stop (it was moved to the 鉄道歴史地図 marker), so the
// extension's is dropped.
const extensionStops = extensionDocument.stops
  .filter((stop) => !TAMAGAWA_GEOREFERENCED_ROUTE.stops.some((base) => base.id === stop.id))
  .map((stop) => ({ ...stop, distanceM: Math.round((stop.distanceM + extensionDocument.continuesFrom.distanceM) * 10) / 10 }));
const composedStops = [...TAMAGAWA_GEOREFERENCED_ROUTE.stops, ...extensionStops];
/**
 * Where trains run to: the 三軒茶屋 stop. Past it the track goes on as
 * the 駒沢 stub to `SPINE_LENGTH`, which nothing runs on.
 */
export const ROUTE_LENGTH = composedStops.at(-1)!.distanceM;
export const STOPS = composedStops.map((stop) => Object.freeze({
  ...stop,
  distance: Math.min(ROUTE_LENGTH, stop.distanceM),
}));

const sampleAt = (distanceM: number): RouteSample => {
  const clamped = Math.max(0, Math.min(SPINE_LENGTH, distanceM));
  const index = Math.min(routeSamples.length - 2, Math.floor(clamped / SAMPLE_INTERVAL_M));
  const start = routeSamples[index];
  const end = routeSamples[index + 1];
  const alpha = end.distanceM === start.distanceM ? 0 : (clamped - start.distanceM) / (end.distanceM - start.distanceM);
  return {
    distanceM: clamped,
    x: start.x + (end.x - start.x) * alpha,
    y: start.y + (end.y - start.y) * alpha,
    z: start.z + (end.z - start.z) * alpha,
  };
};

// 1つの成分だけを返す口は、数の配列から物を作らずに求める（sampleAt と同じ値）。道路の車の位置
// （毎 frame・167台・1台に21回）のように何度も呼ばれ、sampleAt の返す物が JS の確保の大きな
// 部分になっていた（2026-11-07）。
const sampleDistanceM = Float64Array.from(routeSamples, (sample) => sample.distanceM);
const sampleX = Float64Array.from(routeSamples, (sample) => sample.x);
const sampleY = Float64Array.from(routeSamples, (sample) => sample.y);
const sampleZ = Float64Array.from(routeSamples, (sample) => sample.z);
const lastSegment = routeSamples.length - 2;
const componentAt = (values: Float64Array, distanceM: number) => {
  const clamped = Math.max(0, Math.min(SPINE_LENGTH, distanceM));
  const index = Math.min(lastSegment, Math.floor(clamped / SAMPLE_INTERVAL_M));
  const startM = sampleDistanceM[index];
  const spanM = sampleDistanceM[index + 1] - startM;
  const alpha = spanM === 0 ? 0 : (clamped - startM) / spanM;
  return values[index] + (values[index + 1] - values[index]) * alpha;
};
export const routeX = (distanceM: number) => componentAt(sampleX, distanceM);
export const routeZ = (distanceM: number) => componentAt(sampleZ, distanceM);
export const elevationFor = (distanceM: number) => componentAt(sampleY, distanceM);

/**
 * 平面の線形の、制御点から制御点までの区間（距離程の順）。直線か円曲線だけ。
 * `curvature`（1/m）は、距離程の増える向きに見て右へ曲がるとき正。
 */
const alignmentPieces = (() => {
  const segments = [TAMAGAWA_GEOREFERENCED_ROUTE, extensionDocument].flatMap((document) =>
    document.geometry.horizontalSegments as readonly HorizontalAlignmentSegment[]);
  const controls = new Map(rawSamples.flatMap((sample) => (sample.segmentT === 0 ? [[sample.controlPointId, sample] as const] : [])));
  return segments.map((segment) => {
    const from = controls.get(segment.startControlPointId)!;
    const to = controls.get(segment.endControlPointId)!;
    if (segment.interpolation !== "arc" && segment.interpolation !== "linear") {
      throw new Error(`${segment.id}: 線路の線形は直線と円曲線だけ`);
    }
    const arc = segment.interpolation === "arc" ? arcBetween(from, to, segment) : null;
    return {
      startM: routeControlPointDistancesM[segment.startControlPointId],
      endM: routeControlPointDistancesM[segment.endControlPointId],
      from, to, arc,
      headingRad: Math.atan2(to.z - from.z, to.x - from.x),
      curvature: arc ? arc.side / arc.radiusM : 0,
    };
  });
})();

const pieceAt = (distanceM: number) => {
  let low = 0;
  let high = alignmentPieces.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (alignmentPieces[middle].startM <= distanceM) low = middle;
    else high = middle - 1;
  }
  return alignmentPieces[low];
};

/**
 * 線路（複線の中心）の、その距離程の点と向き（x 軸から z 軸の向きへ、rad）。円曲線は円の式から直接求める。
 *
 * `routeX`・`routeZ` は、2 m おきの点を直線で結んだ折れ線を読む。円の内側へ最大 6 mm しか入らず、
 * 沿道の物を置くには足りるが、その上を走ると、向きの変わる速さが 2 m ごとに変わり、運転席から
 * 線路が震えて見えた（道玄坂の出口、2026-12-29）。電車とレールは、こちらに乗せる。
 */
export function trackAlignmentAt(distanceM: number): { x: number; z: number; headingRad: number } {
  const clamped = Math.max(0, Math.min(rawLengthM, distanceM));
  const piece = pieceAt(clamped);
  const t = (clamped - piece.startM) / (piece.endM - piece.startM);
  if (piece.arc) return pointOnArc(piece.arc, t);
  return {
    x: piece.from.x + (piece.to.x - piece.from.x) * t,
    z: piece.from.z + (piece.to.z - piece.from.z) * t,
    headingRad: piece.headingRad,
  };
}

/** レールを直線の短い辺で描くとき、辺の真ん中が円から離れてよい量（m）。 */
export const TRACK_CHORD_TOLERANCE_M = 0.00025;

/**
 * 線路に沿って押し出す断面の距離程。直線では `maxStepM` おき、円曲線では、辺が円から
 * `TRACK_CHORD_TOLERANCE_M` より離れない間隔まで詰める。曲線の始まりと終わりには必ず置く。
 */
export function trackStations(fromM: number, toM: number, maxStepM: number): number[] {
  const stations = [fromM];
  for (const { startM, endM, curvature } of alignmentPieces) {
    const from = Math.max(fromM, startM);
    const to = Math.min(toM, endM);
    if (to - from < 1e-6) continue;
    const stepM = curvature === 0 ? maxStepM : Math.min(maxStepM, Math.sqrt((8 * TRACK_CHORD_TOLERANCE_M) / Math.abs(curvature)));
    const count = Math.max(1, Math.ceil((to - from) / stepM - 1e-9));
    for (let i = 1; i <= count; i += 1) stations.push(from + ((to - from) * i) / count);
  }
  return stations;
}

/** その距離程の線路（複線の中心）の曲がり（1/m）。直線は 0。 */
export function routeCurvatureAt(distanceM: number) {
  return distanceM < 0 || distanceM >= rawLengthM ? 0 : pieceAt(distanceM).curvature;
}

export function gradeFor(distanceM: number) {
  const halfWindowM = 6;
  const before = sampleAt(distanceM - halfWindowM);
  const after = sampleAt(distanceM + halfWindowM);
  const horizontalM = Math.max(0.001, after.distanceM - before.distanceM);
  return ((after.y - before.y) / horizontalM) * 100;
}

// The service route only (the map overview frames what trains run on).
export const routeRuntimeSamples = Object.freeze(routeSamples.filter((sample) => sample.distanceM <= ROUTE_LENGTH + 1e-6));
export const spineRuntimeSamples = routeSamples;
