import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { buildStreetSurfaceGeometry, decodeStreetSurfaceMesh, makeTerrainPlaneSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { centrePoints, isRemnant, remnantsInsideGeneratedStreet } from "../../../content/tamaden-1969/scripts/lib/street-remnants.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

// 2026-10-29。1969年の街路を、wayごとの帯ではなく1枚の面として配る
// （scripts/build-street-surface.mjs）。受け持ちの範囲の中では面だけが描かれる。
const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, publicDirectory), "utf8"));
const report = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-STREET-SURFACE-REPORT.json", import.meta.url), "utf8"));

test("街路の面のタイルは、受け持ちセルを重複なく分け、ODbLの表示を持つ", async () => {
  const index = await readJson("historical/surface-index.json");
  const streets = await readJson("historical/streets-index.json");
  assert.equal(index.tileLengthM, streets.tileLengthM, "街路タイルと同じ番号で読む");
  const tiles = await Promise.all(index.tiles.map((t) => readJson(`historical/${t.path}`)));
  const cells = (runs) => {
    const out = [];
    for (let k = 0; k + 2 < runs.length; k += 3) for (let c = 0; c < runs[k + 2]; c += 1) out.push(runs[k] * index.cover.cols + runs[k + 1] + c);
    return out;
  };
  const perTile = tiles.flatMap((t) => cells(t.coverRuns));
  assert.equal(new Set(perTile).size, perTile.length, "同じセルを2つのタイルが受け持っている");
  assert.deepEqual([...perTile].sort((a, b) => a - b), cells(index.coverRuns).sort((a, b) => a - b));
  for (const t of tiles) assert.equal(t.licence.licenceId, "ODbL-1.0");
});

test("面の三角形は上を向き、頂点は地形の三角形の平面から、lift と併用軌道の近くの差だけ浮く", async () => {
  const index = await readJson("historical/surface-index.json");
  const grid = (await readJson("corridor-runtime-v1.json")).heightGrid;
  const planeAt = makeTerrainPlaneSampler(grid);
  for (const spec of index.tiles) {
    const tile = await readJson(`historical/${spec.path}`);
    for (const part of ["road", "footway"]) {
      const { xz, tri, riseM } = decodeStreetSurfaceMesh(tile[part]);
      assert.equal(xz.length / 2, tile[part].vertices);
      assert.equal(tri.length / 3, tile[part].triangles);
      assert.ok(tri.every((i) => i >= 0 && i < xz.length / 2), `${spec.path} ${part}: 範囲外の添字`);
      // 併用軌道の近くの差（crownedRoad1969.ts）を足しても、地形の面が上に出ない。描くときの浮きは車道 0.17・歩道 0.24 m。
      const [liftM, clearM] = part === "road" ? [0.17, 0.06] : [0.24, 0.13];
      if (riseM) {
        assert.equal(riseM.length, tile[part].vertices);
        assert.ok(riseM.every((rise) => liftM + rise >= clearM - 0.001), `${spec.path} ${part}: 地形の面が上に出る`);
      }
      const geometry = buildStreetSurfaceGeometry(tile[part], grid, planeAt, liftM);
      if (!geometry) continue;
      const position = geometry.getAttribute("position");
      // 地形の外の三角形は面に入らないので、差は添字でなく位置（cm）で引く。
      const at = (x, z) => `${Math.round(x * 100)},${Math.round(z * 100)}`;
      const riseAt = new Map((riseM ?? []).map((rise, v) => [at(xz[v * 2], xz[v * 2 + 1]), rise]));
      // 先頭の tile[part].triangles 枚が上面（そのあとは縁の立ち上がり）。
      let down = 0;
      for (let t = 0; t < tile[part].triangles * 3; t += 3) {
        const ax = position.getX(t); const az = position.getZ(t);
        const ux = position.getX(t + 1) - ax; const uz = position.getZ(t + 1) - az;
        const vx = position.getX(t + 2) - ax; const vz = position.getZ(t + 2) - az;
        // Float32 の座標では、面積が 0 の三角形の符号が揺れるので、その分は許す。
        if (uz * vx - ux * vz < -2e-5) down += 1;
        const y = planeAt(ax, az);
        if (y !== null) assert.ok(Math.abs(position.getY(t) - (y + liftM + (riseAt.get(at(ax, az)) ?? 0))) < 1e-3, "路面が地形の平面から決めた高さだけ浮いていない");
      }
      assert.equal(down, 0, `${spec.path} ${part}: 下を向いた三角形`);
    }
  }
});

test("帯の重なりは無くなり、面が1969年の建物に掛かる面積は小さい", () => {
  const m = report.measuredInOwnedCells;
  assert.equal(m.bandsDrawnTwiceAfterM2, 0);
  assert.ok(m.bandsDrawnTwiceBeforeM2 > 0, "比較の前の値が測れていない");
  // 隅切りと行き止まりの延長で増えた分。建物の当てはめ（fit-buildings-to-roads.mjs）
  // は帯に対して解いてあるので0ではないが、数十 m2 を超えたら規則を見直す。
  assert.ok(m.buildingFootprintOnRoadAfterM2 <= 50, `面が建物に ${m.buildingFootprintOnRoadAfterM2} m2 掛かっている`);
  for (const e of report.extensions) assert.ok(e.extendedM <= 30, `${e.roadId} を ${e.extendedM} m 延ばしている`);
});

// 2026-10-30、渋谷駅前のレビュー B2。写真からなぞった広場は面と木だけを持ち、道路網には入らない。
test("広場（ハチ公前・西口のバス乗り場）の植え込みと木は、なぞった分だけ面のタイルに入り、広場は道路網には入らない", async () => {
  const traced = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-AERIAL-TRACED-STREETS.json", import.meta.url), "utf8"));
  const index = await readJson("historical/surface-index.json");
  const tiles = await Promise.all(index.tiles.map((t) => readJson(`historical/${t.path}`)));
  const trees = tiles.flatMap((t) => t.trees ?? []);
  assert.equal(trees.length, traced.plazas.reduce((n, p) => n + (p.trees?.length ?? 0), 0), "なぞった木がすべてタイルに入っている");
  // 植え込みは、なぞった広場が planting を持つときだけある（ハチ公前は 2026-11-09 に、緑の面の資料が無いので外した）。
  const declaresPlanting = traced.plazas.some((p) => (p.planting ?? []).length > 0);
  const planting = tiles.filter((t) => t.planting);
  assert.equal(planting.length > 0, declaresPlanting, "植え込みの面は、広場が planting を持つときだけある");
  assert.ok(planting.every((t) => t.planting.triangles > 0), "植え込みの面に三角形がある");
  for (const t of planting) {
    const { tri } = decodeStreetSurfaceMesh(t.planting);
    assert.ok(tri.length / 3 === t.planting.triangles);
  }
  const streets = await readJson("corridor-streets-osm-v1.json");
  const ids = new Set(traced.plazas.map((p) => p.id));
  assert.ok(streets.roads.every((r) => !ids.has(r.id.replace(/^traced-/, ""))), "広場が道路として出ている");
  assert.equal(report.plantingM2 > 0, declaresPlanting);
});

test("上通の先で広がる車道の縁は、測った縁石の表に沿って滑らかに移り、段にならない", async () => {
  // 道は約10 m の区間ごとに幅を持つ。区間の中を同じ幅で描くと、継ぎ目ごとに最大1 m の段が出る。
  // 前の道の切れ端が残っていると、縁が歩道へ最大3.8 m 食い込む（どちらも 2026-12-24）。
  const { kerbOffsetAt, worldPoint } = await loadRuntime("routeFrame.ts");
  const index = await readJson("historical/surface-index.json");
  const triangles = [];
  const near = worldPoint(695, 0);
  for (const spec of index.tiles) {
    const { xz, tri } = decodeStreetSurfaceMesh((await readJson(`historical/${spec.path}`)).road);
    for (let t = 0; t < tri.length; t += 3) {
      const p = [tri[t], tri[t + 1], tri[t + 2]].map((i) => [xz[i * 2], xz[i * 2 + 1]]);
      if (p.some(([x, z]) => Math.hypot(x - near.x, z - near.z) < 90)) triangles.push(p);
    }
  }
  const onRoad = (x, z) => triangles.some(([a, b, c]) => {
    const side = (p, q) => (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (z - q[1]);
    const s = [side(a, b), side(b, c), side(c, a)];
    return !(s.some((v) => v < 0) && s.some((v) => v > 0));
  });
  let before = null;
  for (let d = 638; d <= 730; d += 1) { // 手前の 631 m と先の 740 m には、脇道の口がある
    let edge = kerbOffsetAt(d, -1) - 2.5;
    for (; edge < kerbOffsetAt(d, -1) + 3; edge += 0.05) {
      const p = worldPoint(d, -edge);
      if (!onRoad(p.x, p.z)) break;
    }
    assert.ok(Math.abs(edge - kerbOffsetAt(d, -1)) < 0.9, `${d} m の縁 ${edge.toFixed(2)}、表 ${kerbOffsetAt(d, -1).toFixed(2)}`);
    if (before !== null) assert.ok(Math.abs(edge - before) < 0.6, `${d} m で縁が ${before.toFixed(2)} → ${edge.toFixed(2)} と飛ぶ`);
    before = edge;
  }
});

// ---- 軌道から作った車道のわきの、2025年の側道の残り（remnant）---------------------------------
// 2026-12-24 まで、残りの帯が車道の外へ 4〜5 m はみ出し、三宿の先では歩道が 117 m 途切れて、
// 店が車道に直に立っていた。
const streetNetwork = await readJson("corridor-streets-osm-v1.json");

/** 配っている面の1種類を、点の上にあるかどうか引けるようにする。 */
async function surfaceLookup(part) {
  const index = await readJson("historical/surface-index.json");
  const CELL = 10;
  const cells = new Map();
  for (const spec of index.tiles) {
    const { xz, tri } = decodeStreetSurfaceMesh((await readJson(`historical/${spec.path}`))[part]);
    for (let t = 0; t < tri.length; t += 3) {
      const p = [tri[t], tri[t + 1], tri[t + 2]].map((i) => [xz[i * 2], xz[i * 2 + 1]]);
      const [xs, zs] = [p.map((q) => q[0]), p.map((q) => q[1])];
      for (let i = Math.floor(Math.min(...xs) / CELL); i <= Math.floor(Math.max(...xs) / CELL); i += 1) {
        for (let j = Math.floor(Math.min(...zs) / CELL); j <= Math.floor(Math.max(...zs) / CELL); j += 1) {
          const key = `${i},${j}`;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(p);
        }
      }
    }
  }
  return ([x, z]) => (cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []).some(([a, b, c]) => {
    const side = (p, q) => (x - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (z - q[1]);
    const s = [side(a, b), side(b, c), side(c, a)];
    return !(s.some((v) => v < 0) && s.some((v) => v > 0));
  });
}

const distanceTo = ([x, z], line) => Math.min(...line.slice(1).map((b, i) => {
  const a = line[i];
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
}));
const generatedStreets = streetNetwork.roads.filter((r) => r.id.startsWith("route-carriageway"));
const buried = remnantsInsideGeneratedStreet(streetNetwork.roads, streetNetwork.footway);

test("描かない側道の残りは、作った道の中に全部が収まる線だけで、脇道と、外へ出て行く線は残る", () => {
  assert.ok(buried.length > 0, "見分けが何も選んでいない");
  const outsideM = (road) => Math.max(...centrePoints(road).map((p) => Math.min(...generatedStreets.map((g) => distanceTo(p, g.polyline)
    - g.widthM / 2 - (g.widthM >= streetNetwork.footway.minStreetWidthM ? streetNetwork.footway.kerbStandoffM + (g.footwayWidthM ?? streetNetwork.footway.widthM) : 0)))));
  for (const road of buried) {
    assert.ok(isRemnant(road), `${road.id} は残りの線ではない`);
    assert.ok(outsideM(road) <= 1e-6, `${road.id} は作った道の外へ ${outsideM(road).toFixed(1)} m 出ている`);
  }
  for (const road of streetNetwork.roads.filter((r) => isRemnant(r) && !buried.includes(r))) {
    assert.ok(outsideM(road) > 0, `${road.id} は作った道の中に収まるのに残っている`);
  }
});

test("玉川通りの歩道は、脇道の口と広場のほかで途切れない", async () => {
  const traced = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-AERIAL-TRACED-STREETS.json", import.meta.url), "utf8"));
  const onFootway = await surfaceLookup("footway");
  const others = streetNetwork.roads.filter((r) => !r.id.startsWith("route-carriageway") && !buried.includes(r) && r.polyline.length >= 2);
  const aprons = traced.plazas.flatMap((p) => [...(p.apron ?? []), ...(p.paving ?? [])]).map((ring) => [...ring, ring[0]]);
  const missing = [];
  let checked = 0;
  for (const g of generatedStreets) {
    if (g.widthM < streetNetwork.footway.minStreetWidthM || g.widthStartM !== undefined || g.widthEndM !== undefined) continue; // 縁石を測った区間は上のテスト
    const footwayM = g.footwayWidthM ?? streetNetwork.footway.widthM;
    for (const [a, b] of g.polyline.slice(1).map((p, i) => [g.polyline[i], p])) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let s = 1; s < len; s += 2) {
        for (const side of [-1, 1]) {
          const lateral = side * (g.widthM / 2 + streetNetwork.footway.kerbStandoffM + footwayM / 2) + (g.lateralOffsetM ?? 0);
          const p = [a[0] + ((b[0] - a[0]) * s - (b[1] - a[1]) * lateral) / len, a[1] + ((b[1] - a[1]) * s + (b[0] - a[0]) * lateral) / len];
          // 口は、脇道の幅の半分と、隅切りの 3 m、斜めに入る分。
          if (others.some((r) => distanceTo(p, r.polyline) < r.widthM / 2 + 5) || aprons.some((ring) => distanceTo(p, ring) < 8)) continue;
          checked += 1;
          if (!onFootway(p)) missing.push(p.map((v) => Math.round(v)));
        }
      }
    }
  }
  assert.ok(checked > 1000, `${checked} 点しか確かめていない`);
  assert.deepEqual(missing, [], `歩道の真ん中に歩道が無い点が ${missing.length} / ${checked}`);
});

test("側道の残りに口を開いていた脇道は、残りを描かなくても車道までつながる", async () => {
  const onRoad = await surfaceLookup("road");
  const nodes = new Set(buried.flatMap((r) => [r.startNode, r.endNode]));
  const sides = streetNetwork.roads.filter((r) => !isRemnant(r) && !r.alongLine && !r.id.startsWith("route-carriageway") && (nodes.has(r.startNode) || nodes.has(r.endNode)));
  assert.ok(sides.length > 0);
  for (const road of sides) {
    const line = nodes.has(road.startNode) ? road.polyline : [...road.polyline].reverse();
    const g = generatedStreets.reduce((best, s) => (distanceTo(line[0], s.polyline) < distanceTo(line[0], best.polyline) ? s : best));
    const [ax, az] = line[0];
    const [bx, bz] = line[1];
    const len = Math.hypot(bx - ax, bz - az);
    // 脇道の端から、車道の中へ 2 m 入る所まで、外から内へたどる。
    const gap = Math.max(0, distanceTo(line[0], g.polyline) - g.widthM / 2) + 2;
    for (let s = -gap; s <= Math.min(3, len); s += 0.5) {
      const p = [ax + ((bx - ax) * s) / len, az + ((bz - az) * s) / len];
      assert.ok(onRoad(p), `${road.id} の口（${p.map((v) => v.toFixed(1))}）に路面が無い`);
    }
  }
});
