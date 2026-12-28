import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadRuntime } from "./runtimeModule.mjs";

// 1969年版の車道は、線路の舗装の縁でレール面にそろい、縁石へゆるく下がる（crownedRoad1969.ts）。
// 割った面と高さは surface-*.json に入れて配る（build-street-surface.mjs）。ここでは、その配る面を測る。
const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, publicDirectory), "utf8"));

const THREE = await import("three");
const { buildStreetSurfaceGeometry, decodeStreetSurfaceMesh, makeTerrainPlaneSampler } = await loadRuntime("corridorFabric.ts");
const { CROWN_FROM_M, ROAD_CROSSFALL, TRACK_PAVING_EDGE_M, roadHeightOffsetM } = await loadRuntime("crownedRoad1969.ts");
const { RoadSurfaceIndex } = await loadRuntime("roadPaintDrape.ts");
const { kerbOnSide } = await loadRuntime("axisKerbs.ts");
const { worldPoint } = await loadRuntime("routeFrame.ts");
const { RAIL_TOP_Y } = await loadRuntime("trackGeometry.ts");

const grid = (await readJson("corridor-runtime-v1.json")).heightGrid;
const planeAt = makeTerrainPlaneSampler(grid);

// 三軒茶屋の停留場の先（下高井戸線が分かれる広い交差点）は、縁石の表が車道の縁と合わないので見ない。
const TO_M = 3240;
const stations = [];
for (let d = 480; d <= TO_M; d += 20) stations.push(d);
// 縁のすぐ外（曲線では、面を割る直線が縁から数 cm ずれる）は、線路の舗装のすり付けが上に被さる。
const LATERALS = [TRACK_PAVING_EDGE_M + 0.15, 5, 7];
const TOLERANCE_M = 0.015;
const points = stations.flatMap((d) => [-1, 1].flatMap((side) => {
  const kerbM = kerbOnSide(d, side);
  return [1, 2, ...LATERALS, ...Array.from({ length: 24 }, (_, i) => kerbM - 3 + i * 0.25)].map((l) => worldPoint(d, side * l));
}));
const wanted = [...RoadSurfaceIndex.wantedCells([new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(points))])];
const surfaces = { road: new RoadSurfaceIndex(wanted), footway: new RoadSurfaceIndex(wanted) };
for (const spec of (await readJson("historical/surface-index.json")).tiles) {
  const tile = await readJson(`historical/${spec.path}`);
  for (const [kind, liftM] of [["road", 0.17], ["footway", 0.24]]) {
    const geometry = buildStreetSurfaceGeometry(tile[kind], grid, planeAt, liftM);
    if (geometry) surfaces[kind].add(new THREE.Mesh(geometry));
  }
}
const heightFromRail = (kind, d, l) => {
  const p = worldPoint(d, l);
  const y = surfaces[kind].heightAt(p.x, p.z);
  return y === null ? null : y - p.y - RAIL_TOP_Y;
};

test("車道は線路の舗装の縁でレール面にそろい、縁石へ決めた勾配で下がる", () => {
  let measured = 0;
  for (const d of stations) for (const side of [-1, 1]) for (const l of LATERALS) {
    if (l > kerbOnSide(d, side) - 0.5) continue;
    const y = heightFromRail("road", d, side * l);
    if (y === null) continue;
    measured += 1;
    const expected = -0.003 - ROAD_CROSSFALL * (l - TRACK_PAVING_EDGE_M);
    assert.ok(Math.abs(y - expected) < TOLERANCE_M, `${d} m・横 ${side * l} m：${y.toFixed(3)}（${expected.toFixed(3)}）`);
  }
  assert.ok(measured > stations.length * 4, `測れた点が少ない（${measured}）`);
});

test("車道の面は、線路の舗装の下に沈み、レールの所へ出ない", () => {
  for (const d of stations) for (const l of [-2, -1, 1, 2]) {
    const y = heightFromRail("road", d, l);
    if (y !== null) assert.ok(y < -0.05, `${d} m・横 ${l} m：${y.toFixed(3)}`);
  }
});

test("歩道は、縁石の所で車道より高い", () => {
  let steps = 0;
  const low = [];
  for (const d of stations) for (const side of [-1, 1]) {
    const kerbM = kerbOnSide(d, side);
    for (let l = kerbM - 3; l < kerbM + 2.5; l += 0.25) {
      const walk = heightFromRail("footway", d, side * (l + 0.25));
      const road = heightFromRail("road", d, side * l);
      if (walk === null || road === null || heightFromRail("footway", d, side * l) !== null) continue;
      steps += 1;
      if (walk - road < 0.03) low.push(`${d} m・${side}: ${(walk - road).toFixed(3)}`);
      break;
    }
  }
  assert.ok(steps > stations.length / 2, `縁石の見つかった所が少ない（${steps}）`);
  assert.deepEqual(low, []);
});

test("道の車の高さは、描いている車道の面と合う", () => {
  for (const d of stations) for (const l of [-5, 5]) {
    if (Math.abs(l) > kerbOnSide(d, Math.sign(l)) - 0.5) continue;
    const y = heightFromRail("road", d, l);
    if (y !== null) assert.ok(Math.abs(y + RAIL_TOP_Y - roadHeightOffsetM(d, l)) < TOLERANCE_M, `${d} m`);
  }
  assert.equal(roadHeightOffsetM(CROWN_FROM_M, 5), roadHeightOffsetM(CROWN_FROM_M, 9), "道玄坂上の交差点は、前の平らな高さのまま");
});

test("割った点は隣の割らない三角形も持ち、面の間に数 mm のすき間が開かない", async () => {
  // 割った点は 1 cm に丸めて配る。隣が同じ点を持たないと、辺の途中で 1〜5 mm 開き、下の地面が細い筋に見える。
  const triangles = [];
  for (const spec of (await readJson("historical/surface-index.json")).tiles) {
    const { xz, tri } = decodeStreetSurfaceMesh((await readJson(`historical/${spec.path}`)).road);
    for (let t = 0; t < tri.length; t += 3) triangles.push([0, 1, 2].map((k) => [xz[tri[t + k] * 2], xz[tri[t + k] * 2 + 1]]));
  }
  const cells = new Map();
  const edges = new Map();
  const key = ([x, z]) => `${Math.round(x * 100)},${Math.round(z * 100)}`;
  triangles.forEach((corners, n) => {
    const [xs, zs] = [0, 1].map((axis) => corners.map((p) => Math.floor(p[axis] / 4)));
    for (let i = Math.min(...xs); i <= Math.max(...xs); i += 1) for (let j = Math.min(...zs); j <= Math.max(...zs); j += 1) {
      const cell = `${i},${j}`;
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push(n);
    }
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % 3];
      const id = [key(a), key(b)].sort().join("|");
      edges.set(id, edges.has(id) ? null : { a, b, c: corners[(k + 2) % 3], n });
    });
  });
  const covered = (x, z, except) => (cells.get(`${Math.floor(x / 4)},${Math.floor(z / 4)}`) ?? []).some((n) => {
    if (n === except) return false;
    const sides = triangles[n].map(([ax, az], k) => {
      const [bx, bz] = triangles[n][(k + 1) % 3];
      return (bx - ax) * (z - az) - (bz - az) * (x - ax);
    });
    return sides.every((s) => s >= -1e-9) || sides.every((s) => s <= 1e-9);
  });
  const open = [];
  let sampled = 0;
  for (const edge of edges.values()) {
    if (!edge) continue;
    const { a, b, c, n } = edge;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.06) continue;
    let [nx, nz] = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    if ((c[0] - a[0]) * nx + (c[1] - a[1]) * nz > 0) [nx, nz] = [-nx, -nz];
    const steps = Math.max(1, Math.round(length / 0.25));
    for (let k = 0; k < steps; k += 1) {
      const [x, z] = [0, 1].map((axis) => a[axis] + (b[axis] - a[axis]) * ((k + 0.5) / steps));
      sampled += 1;
      if (!covered(x + nx * 0.001, z + nz * 0.001, n) && covered(x + nx * 0.005, z + nz * 0.005, n)) open.push([x, z]);
    }
  }
  assert.ok(sampled > 10_000, `測れた縁が少ない（${sampled}）`);
  // 標本は縁に沿って 25 cm おき。点を共有する前の面では約 55 m 開いていた（いまは 0）。
  const openM = open.length * 0.25;
  assert.ok(openM < 2, `1〜5 mm 開いた縁が ${openM} m（${open.slice(0, 3)}）`);
});
