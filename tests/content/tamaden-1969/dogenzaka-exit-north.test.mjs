import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { makeHeightSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { elevationFor, routeX, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { loadRuntime } from "./runtimeModule.mjs";

const { exitNorthParts, exitNorthPavement, exitNorthYard } = await loadRuntime("dogenzakaExitNorth.ts");
const { DEDICATED_TRACK_END_M } = await loadRuntime("routeFrame.ts");
const { DEPOT_CUTTING_WEST } = await loadRuntime("depotCutting.ts");
const { routeReferenceFor } = await loadRuntime("worldPlacement.ts");
const { RAIL_TOP_Y } = await loadRuntime("trackGeometry.ts");

// 道玄坂上の出口の北の家並み（『よみがえる玉電』26頁下、東急フォトミュージアム 品番02088001900、1968年1月の空撮）。
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const data = await readJson("../../../content/tamaden-1969/data/world/dogenzaka-exit-north-1968.json");
const pkg = await readJson("../../../public/tamaden-1969/buildings-runtime-v1.json");
const heightAt = makeHeightSampler((await readJson("../../../public/tamaden-1969/corridor-runtime-v1.json")).heightGrid);
const parts = exitNorthParts(data);

/** 監査（clearanceAudit.ts）の包絡の半幅。 */
const CLEARANCE_HALF_WIDTH_M = 2.95;
const nearTrack = (x, z) => {
  let best = Infinity;
  for (let d = 380; d <= 440; d += 0.5) best = Math.min(best, Math.hypot(x - routeX(d), z - routeZ(d)));
  return best;
};

test("出口の北の家・店・立て看板は、電車の通る範囲に入らない", () => {
  for (const { geometry, name } of parts) {
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i += 1) {
      assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)), name);
      assert.ok(nearTrack(p.getX(i), p.getZ(i)) > CLEARANCE_HALF_WIDTH_M, `${name}（${p.getX(i).toFixed(1)}, ${p.getZ(i).toFixed(1)}）`);
    }
  }
});

test("白い切妻の家の棟の端と右の軒、立て看板の右下の角は、2枚の写真の画素に重なる", () => {
  // 撮影位置と、写真で読んだ画素。
  const views = [
    { eye: [-380.136, 34.884, 144.899], yaw: 1.1705, pitch: -0.0122, roll: -0.0202, f: 2098.85, c: [258.72, 210.03], eave: [146.7, 119.5], ridge: [127, 72], board: [96.8, 220.8] },
    { eye: [-379.793, 35, 146.003], yaw: 1.2015, pitch: -0.0051, roll: -0.0125, f: 1222.72, c: [341.5, 230], eave: [217, 186.3], ridge: [204, 163], board: [185.5, 250] },
  ];
  const project = (v, [x, y, z]) => {
    const f = [Math.sin(v.yaw) * Math.cos(v.pitch), Math.sin(v.pitch), -Math.cos(v.yaw) * Math.cos(v.pitch)];
    const r = [Math.cos(v.yaw), 0, Math.sin(v.yaw)];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const d = [x - v.eye[0], y - v.eye[1], z - v.eye[2]];
    const dot = (a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
    const [a, b] = [dot(r) / dot(f), dot(u) / dot(f)];
    const [c, s] = [Math.cos(-v.roll), Math.sin(-v.roll)];
    return [v.c[0] + v.f * (a * c - b * s), v.c[1] - v.f * (a * s + b * c)];
  };
  const h = data.gableHouse, b = data.billboard;
  for (const v of views) {
    for (const [plan, y, seen] of [[h.trackEast, h.eaveM, v.eave], [h.ridgeTrack, h.ridgeM, v.ridge], [b.trackEnd, b.y[0], v.board]]) {
      const [px, py] = project(v, [plan[0], y, plan[1]]);
      assert.ok(Math.hypot(px - seen[0], py - seen[1]) < 4, `(${px.toFixed(1)}, ${py.toFixed(1)}) と (${seen})`);
    }
  }
});

test("家と店の壁は地面より下から立ち、中に出荷パッケージの建物の中心が無い", () => {
  const h = data.gableHouse, s = data.shop;
  const rings = [[h.trackEast, h.trackWest, h.roadWest, h.roadEast], [s.roadWest, s.roadEast, s.trackEast, s.trackWest]];
  for (const ring of rings) {
    for (const [x, z] of ring) assert.ok(data.baseM < heightAt(x, z), `(${x}, ${z})`);
    const inside = (x, z) => {
      const side = ring.map(([ax, az], i) => { const [bx, bz] = ring[(i + 1) % 4]; return Math.sign((bx - ax) * (z - az) - (bz - az) * (x - ax)); });
      return side.every((v) => v === side[0]);
    };
    for (const row of pkg.buildings) assert.ok(!inside(row[0] / 100, row[1] / 100), `(${row[0] / 100}, ${row[1] / 100})`);
  }
});

// 歩道の西の先は、敷石の縁に触れて終わる（『よみがえる玉電』26頁下、1968年の空撮）。電車の通る幅の内では、レール面より上に出ない。
test("広げた歩道と脇の地面は上を向き、電車の通る幅の内でレール面より上に出ない", () => {
  const { surface, kerbLine } = exitNorthPavement(data);
  const n = surface.getAttribute("normal");
  for (let i = 0; i < n.count; i += 1) assert.ok(n.getY(i) > 0.9);
  const yard = exitNorthYard(data).getAttribute("position");
  const points = [...kerbLine, ...[surface.getAttribute("position"), yard].flatMap((p) => Array.from({ length: p.count }, (_, i) => ({ x: p.getX(i), y: p.getY(i), z: p.getZ(i) })))];
  for (const p of points) {
    if (nearTrack(p.x, p.z) > CLEARANCE_HALF_WIDTH_M) continue;
    const railTop = elevationFor(routeReferenceFor(p.x, p.z).distanceM) + RAIL_TOP_Y;
    assert.ok(p.y < railTop + 0.01, `(${p.x.toFixed(2)}, ${p.z.toFixed(2)}) がレール面より ${(p.y - railTop).toFixed(3)} m 高い`);
  }
});

// 写真では、敷石の端の線が掘割の西の端と北の柵の足もとを通る。線形が動いたときに、分け目だけが取り残されないようにする。
test("砂利と敷石の分け目は、車庫の掘割の西の端と、北の歩道の始まりにそろう", () => {
  const corner = routeReferenceFor(...DEPOT_CUTTING_WEST.westEdge[0]);
  assert.ok(Math.abs(corner.distanceM - DEDICATED_TRACK_END_M) < 1, `掘割の端 ${corner.distanceM.toFixed(2)}、分け目 ${DEDICATED_TRACK_END_M}`);
  const wide = data.pavement.stations.filter((s) => s.innerY !== undefined);
  for (const s of wide.slice(0, 2)) {
    assert.ok(Math.abs(routeReferenceFor(...s.inner).distanceM - DEDICATED_TRACK_END_M) < 0.3, `(${s.inner})`);
  }
});
