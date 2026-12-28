// the track layout at 三軒茶屋 that nothing runs on - the 下高井戸線 stub
// and the crossover - as absolute polylines in REF-RTE-SANGENJAYA-JUNCTION-REC3.
//
//   node content/tamaden-1969/scripts/build-sangenjaya-junction-tracks.mjs [--write]
//
// Where the shapes come from (annotation `shimotakaidoStub.alignment` and
// `crossover`, both inferred):
//   - the stub leaves the main line on its tangent, turns right on one circular
//     curve, and runs straight down the middle of the railway's own strip north
//     of 世田谷通り. The strip is read from the aerial photographs, the radius
//     from an 8 mm film and a photograph of March 1969; the line and the radius
//     together fix where the curve starts, which is the turnout;
//   - it ends at 目青通り, the first street it crosses;
//   - the crossover: one single crossover on the 渋谷 side of the turnout. Its
//     place, length and handing were read from two photographs of 1968 and 1969.
// Heights are the shipped terrain grid; the runtime lays the rails on whatever
// surface it draws (roadPaintDrape.ts).
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, elevationFor, BASE_ROUTE_LENGTH, trackCentreSpacing_m } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { makeHeightSampler } from "../runtime/corridorFabric.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const REPO_ROOT = resolve(CONTENT_ROOT, "../..");
const ANNOTATION_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-RTE-SANGENJAYA-JUNCTION-REC3.json");
const WRITE = process.argv.includes("--write");
const STEP_M = 2;

const junction = JSON.parse(readFileSync(ANNOTATION_PATH, "utf8"));
const heightAt = makeHeightSampler(JSON.parse(readFileSync(resolve(REPO_ROOT, "public/tamaden-1969/corridor-runtime-v1.json"), "utf8")).heightGrid);

const TURNOUT_M = junction.turnout.distanceM + BASE_ROUTE_LENGTH;
const CROSSOVER_M = junction.crossover.distanceM + BASE_ROUTE_LENGTH;
const { radiusM, stripLine, startX, endX } = junction.shimotakaidoStub.alignment;
const HALF = trackCentreSpacing_m / 2;
const round = (v) => Math.round(v * 100) / 100;
const unit = ([x, z]) => { const l = Math.hypot(x, z); return [x / l, z / l]; };

// ---- one curve from the main line's tangent onto the strip's centre line -------
const at = (m) => [routeX(m), routeZ(m)];
const main = at(TURNOUT_M);
const t0 = unit([at(TURNOUT_M + 5)[0] - at(TURNOUT_M - 5)[0], at(TURNOUT_M + 5)[1] - at(TURNOUT_M - 5)[1]]);
const t1 = unit([stripLine[1][0] - stripLine[0][0], stripLine[1][1] - stripLine[0][1]]);
const cross = t0[0] * t1[1] - t0[1] * t1[0];
const turn = Math.acos(t0[0] * t1[0] + t0[1] * t1[1]);
// Corner of the two straights, measured along the main line's tangent.
const toCorner = ((stripLine[0][0] - main[0]) * t1[1] - (stripLine[0][1] - main[1]) * t1[0]) / cross;
const tangentM = radiusM * Math.tan(turn / 2);
const startAlong = toCorner - tangentM;
if (Math.abs(startAlong) > 1) throw new Error(`the curve starts ${startAlong.toFixed(1)} m past the recorded turnout; put it at ${(junction.turnout.distanceM + startAlong).toFixed(1)}`);
const start = [main[0] + t0[0] * startAlong, main[1] + t0[1] * startAlong];
const side = Math.sign(cross);
const normal = [-t0[1] * side, t0[0] * side];
const curveLengthM = radiusM * turn;
const pointAt = (s) => {
  const a = Math.min(s, curveLengthM) / radiusM;
  const past = Math.max(0, s - curveLengthM);
  return [0, 1].map((i) => start[i] + t0[i] * radiusM * Math.sin(a) + normal[i] * radiusM * (1 - Math.cos(a)) + t1[i] * past);
};
const lengthM = curveLengthM + (endX - pointAt(curveLengthM)[0]) / t1[0];
const count = Math.ceil(lengthM / STEP_M);
const stub = Array.from({ length: count + 1 }, (_, i) => pointAt((lengthM * i) / count));
const stripFrom = stub.findIndex(([x]) => x <= startX);

// Two tracks at ±HALF from the centreline; at the turnout they coincide with the
// main line's own tracks (the main line's left track is +HALF).
const offsetLine = (line, lateral) => line.map((p, i) => {
  const [dx, dz] = unit([line[Math.min(line.length - 1, i + 1)][0] - line[Math.max(0, i - 1)][0], line[Math.min(line.length - 1, i + 1)][1] - line[Math.max(0, i - 1)][1]]);
  // worldPoint's positive lateral is the left of the running direction: (tz, -tx).
  return [p[0] + dz * lateral, p[1] - dx * lateral];
});
const withHeight = (line) => line.map(([x, z]) => [round(x), round(z), round(heightAt(x, z) ?? elevationFor(routeReferenceFor(x, z).distanceM))]);
const stubTracks = [HALF, -HALF].map((lateral) => withHeight(offsetLine(stub, lateral)));

console.log(`turnout ${TURNOUT_M.toFixed(1)} m; stub ${lengthM.toFixed(1)} m, radius ${radiusM} m over ${((turn * 180) / Math.PI).toFixed(1)}°, on its own strip from ${((lengthM * stripFrom) / count).toFixed(1)} m`);
console.log(`crossover centred at ${CROSSOVER_M.toFixed(1)} m (${junction.crossover.lengthM} m long, ${junction.crossover.confidence})`);

junction.geometry = {
  builtBy: "content/tamaden-1969/scripts/build-sangenjaya-junction-tracks.mjs",
  frame: "tamaden-local-enu-v1",
  turnoutRouteM: round(TURNOUT_M),
  crossoverRouteM: round(CROSSOVER_M),
  crossoverLengthM: junction.crossover.lengthM,
  shimotakaidoStubTracks: stubTracks,
  stripCentre: withHeight(stub.slice(stripFrom)),
  stripFromM: round((lengthM * stripFrom) / count),
  stubLengthM: round(lengthM),
  stubMinRadiusM: radiusM,
  note: "線路の中心線（絶対座標、[x, z, 地表の高さ]）。下高井戸線の先端は、本線の接線から円弧1つで分かれ、世田谷通りの北の線路敷の中心線へ入り、目青通りの手前で終わる。stripCentre は線路敷の部分だけの中心線。渡り線の位置と長さは写真から（crossover の注記）。いずれも電車は走らない（drivable: false）。",
};

if (WRITE) {
  writeFileSync(ANNOTATION_PATH, `${JSON.stringify(junction, null, 2)}\n`, "utf8");
  console.log(`wrote ${ANNOTATION_PATH}`);
} else {
  console.log("(dry run - pass --write)");
}
