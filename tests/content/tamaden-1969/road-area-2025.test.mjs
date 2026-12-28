// 2025年版の、LOD3 の無い区間の玉川通り（build-runtime-2025-road-area.mjs）の不変条件。
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (/^\.\.?\//.test(specifier)) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});
const { buildFootwayGeometry, decodeRoadLod3Tile, makeHeightSampler, makeTerrainPlaneSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
const { makeRoadAreaOwnership } = await import("../../../content/tamaden-1969/runtime/roadArea2025.ts");
const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
const { worldPoint } = await import("../../../content/tamaden-1969/runtime/routeFrame.ts");

const shipped = async (path) => JSON.parse(await readFile(new URL(`../../../public/tamaden-1969/${path}`, import.meta.url), "utf8"));
const content = async (path) => JSON.parse(await readFile(new URL(`../../../content/tamaden-1969/${path}`, import.meta.url), "utf8"));

const loadSurface = async (directory) => {
  const index = await shipped(`${directory}/index.json`);
  const triangles = [];
  for (const spec of index.tiles) {
    const { positions, classes } = decodeRoadLod3Tile(await shipped(`${directory}/${spec.path}`));
    for (const [cls, ids] of Object.entries(classes)) {
      for (let k = 0; k < ids.length; k += 3) {
        triangles.push({ cls, points: [0, 1, 2].map((v) => [positions[ids[k + v] * 3], positions[ids[k + v] * 3 + 1], positions[ids[k + v] * 3 + 2]]) });
      }
    }
  }
  return { index, triangles };
};
/** 点の真下・真上にある三角形。8 m の升で引く。 */
const locator = (triangles) => {
  const cells = new Map();
  for (const triangle of triangles) {
    const xs = triangle.points.map((p) => p[0]);
    const zs = triangle.points.map((p) => p[2]);
    for (let i = Math.floor(Math.min(...xs) / 8); i <= Math.floor(Math.max(...xs) / 8); i += 1) {
      for (let j = Math.floor(Math.min(...zs) / 8); j <= Math.floor(Math.max(...zs) / 8); j += 1) {
        const key = `${i},${j}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(triangle);
      }
    }
  }
  return (x, z) => (cells.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`) ?? []).filter(({ points: [a, b, c] }) => {
    const side = (p, q) => (q[0] - p[0]) * (z - p[2]) - (q[2] - p[2]) * (x - p[0]);
    const s = [side(a, b), side(b, c), side(c, a)];
    return s.every((v) => v >= -1e-6) || s.every((v) => v <= 1e-6);
  });
};

const area = await loadSurface("modern/road-area");
const lod3 = await loadSurface("modern/road-lod3");
const at = locator(area.triangles);
const atLod3 = locator(lod3.triangles);
const kindAt = (x, z) => new Set(at(x, z).map((triangle) => triangle.cls));
const tran = (await content("reference/geospatial-derived/tamaden-corridor-tran-v1.json")).roads;
const rings = tran.map((road) => {
  const ring = road.rings[road.rings.length - 1];
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  return { code: road.functionCode, ring, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] };
});
const inRing = (x, z, ring) => {
  let inside = false;
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i, i += 1) {
    const [xi, zi] = ring[i];
    const [xk, zk] = ring[k];
    if ((zi > z) !== (zk > z) && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi) inside = !inside;
  }
  return inside;
};
const onNationalRoad = (x, z) => rings.some(({ code, ring, box }) => code === "2" && x >= box[0] && x <= box[2] && z >= box[1] && z <= box[3] && inRing(x, z, ring));
const range = [Math.min(...area.index.tiles.map((t) => t.routeRangeM[0])), Math.max(...area.index.tiles.map((t) => t.routeRangeM[1]))];
const section = await content("reference/annotations/tamaden-route246-cross-section-2025-v1.json");

test("玉川通りの道路の区域は、線路の両側 24 m まで、穴なく車道か歩道に入り、2つは重ならない", () => {
  let checked = 0;
  let holes = 0;
  let doubled = 0;
  const examples = [];
  for (let routeM = range[0] + 5; routeM < range[1] - 5; routeM += 2.5) {
    for (let lateral = -24; lateral <= 24; lateral += 1.5) {
      const { x, z } = worldPoint(routeM, lateral);
      if (!onNationalRoad(x, z) || atLod3(x, z).length) continue;
      checked += 1;
      const kinds = kindAt(x, z);
      if (!kinds.size) { holes += 1; examples.push(`${routeM.toFixed(0)} m／横 ${lateral} m`); }
      if (kinds.size > 1) doubled += 1;
    }
  }
  assert.ok(checked > 0);
  // 幅 30 cm より細い切れ端と、cm への丸めの分。
  assert.ok(holes / checked < 0.002, `${checked} 点のうち ${holes} 点が穴：${examples.slice(0, 5).join("、")}`);
  assert.ok(doubled / checked < 0.002, `${doubled} 点で車道と歩道が重なる`);
});

// 附図で縁石を読んだ所まで。その西は LOD2 の歩道部で、線路が玉川通りから離れる。
test("玉川通りの車道の中（線路の両側 12 m、route 3000 m まで）に、歩道の切れ端が無い", () => {
  const found = [];
  for (let routeM = range[0] + 5; routeM < section.kerbLine.stations.at(-1).routeM; routeM += 2.5) {
    for (let lateral = -12; lateral <= 12; lateral += 1.5) {
      const { x, z } = worldPoint(routeM, lateral);
      if (kindAt(x, z).has("footway")) found.push(`${routeM.toFixed(0)} m／横 ${lateral} m`);
    }
  }
  assert.deepEqual(found, []);
});

test("玉川通りの両側に歩道があり、縁石は道路台帳附図で読んだ所にある", () => {
  for (const station of section.kerbLine.stations) {
    if (station.routeM < range[0]) continue;
    for (const [key, sign] of [["southeastM", 1], ["northwestM", -1]]) {
      if (station[key] === undefined) continue;
      // 脇道の口では縁石が切れるので、前後 15 m のどこかで読めればよい。
      let best = Infinity;
      for (let d = -15; d <= 15; d += 2.5) {
        for (let lateral = 10; lateral < 26; lateral += 0.1) {
          const { x, z } = worldPoint(station.routeM + d, sign * lateral);
          if (kindAt(x, z).has("footway")) { if (Math.abs(lateral - station[key]) < Math.abs(best)) best = lateral - station[key]; break; }
        }
      }
      assert.ok(Math.abs(best) <= 0.5, `${station.routeM} m ${key}：縁石が読んだ所から ${best} m ずれる`);
    }
  }
});

test("首都高の柱は、縁石をまたがない", async () => {
  const base = await shipped("modern/streets-base.json");
  let checked = 0;
  for (const bent of base.expresswayPiers.bents) {
    for (const column of bent.columns) {
      const r = column.sideM / 2;
      const { distanceM, lateralM } = routeReferenceFor(column.x, column.z);
      // 柱の面は道に沿って向く。
      const corners = [[0, 0], [r, r], [r, -r], [-r, r], [-r, -r]].map(([along, across]) => worldPoint(distanceM + along, lateralM + across));
      const kinds = new Set(corners.flatMap(({ x, z }) => [...kindAt(x, z)]));
      if (!kinds.size) continue;
      checked += 1;
      assert.equal(kinds.size, 1, `${distanceM.toFixed(0)} m／横 ${lateralM.toFixed(1)} m の柱が縁石をまたぐ`);
    }
  }
  assert.ok(checked > 0);
});

test("玉川通りの路面は今の地形にぴったり沿い、レールより下にある", async () => {
  const planeAt = makeTerrainPlaneSampler((await shipped("corridor-runtime-v1.json")).heightGrid);
  const lift = area.index.parameters.roadLiftM;
  for (const { points } of area.triangles) {
    for (const [x, y, z] of points) {
      // 口の外へ延ばした分は、残る帯の高さへすりつけてある。地形に潜らないことだけを見る。
      if (!onNationalRoad(x, z)) {
        assert.ok(y - planeAt(x, z) > area.index.parameters.minLiftM - 0.02, `(${x}, ${z})：口の先の路面が地形に潜る`);
        continue;
      }
      assert.ok(Math.abs(y - planeAt(x, z) - lift) < 0.02, `(${x}, ${z})：地形から ${(y - planeAt(x, z)).toFixed(2)} m`);
    }
  }
  for (let routeM = range[0] + 5; routeM < range[1] - 5; routeM += 5) {
    for (const lateral of [-3, -1.6, 1.6, 3]) {
      const rail = worldPoint(routeM, lateral);
      for (const { points: [a, b, c] } of at(rail.x, rail.z)) {
        const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
        if (Math.abs(det) < 1e-3) continue;
        const u = ((b[2] - c[2]) * (rail.x - c[0]) + (c[0] - b[0]) * (rail.z - c[2])) / det;
        const v = ((c[2] - a[2]) * (rail.x - c[0]) + (a[0] - c[0]) * (rail.z - c[2])) / det;
        assert.ok(u * a[1] + v * b[1] + (1 - u - v) * c[1] < rail.y, `${routeM.toFixed(0)} m：路面がレールより上`);
      }
    }
  }
});

test("玉川通りの路面は PLATEAU の派生成果として配る", () => {
  assert.match(area.index.attribution, /PLATEAU/);
  assert.equal(area.index.representedYear, 2025);
});

test("面のタイルが載っていない所でも、玉川通りの車道の中に帯の歩道が出ない", async () => {
  // 玉川通りの長い帯は、面のタイルの窓（電車の前後）の外でもいつも描かれる。タイルが1枚も無い場合で見る。
  const heightAt = makeHeightSampler((await shipped("corridor-runtime-v1.json")).heightGrid);
  const streets = await shipped("modern/streets-index.json");
  const base = await shipped("modern/streets-base.json");
  const tiles = await Promise.all(streets.tiles.map((tile) => shipped(`modern/${tile.path}`)));
  const roads = [...base.roads, ...tiles.flatMap((tile) => tile.roads ?? [])]
    .filter((road) => road.tunnel !== true && !(road.layer > 0 && road.deckSource !== "at-grade"));
  const owns = makeRoadAreaOwnership(area.index);
  const inCarriageway = (at) => Math.abs(at.lateralM) <= 12;
  const footwayArea = (skip, where) => {
    const source = buildFootwayGeometry(roads, streets.footway, heightAt, 0.24, skip, tiles.flatMap((tile) => tile.junctions ?? []));
    const p = (source.index ? source.toNonIndexed() : source).getAttribute("position").array;
    let sum = 0;
    for (let i = 0; i < p.length; i += 9) {
      const at = routeReferenceFor((p[i] + p[i + 3] + p[i + 6]) / 3, (p[i + 2] + p[i + 5] + p[i + 8]) / 3);
      if (!where(at) || at.distanceM < range[0] + 20 || at.distanceM > section.kerbLine.stations.at(-1).routeM) continue;
      sum += Math.abs((p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]) - (p[i + 6] - p[i]) * (p[i + 5] - p[i + 2])) / 2;
    }
    return sum;
  };
  // 外さなければ出る（判定が効いていることの裏づけ）。
  assert.ok(footwayArea(undefined, inCarriageway) > 500);
  assert.ok(footwayArea(owns, inCarriageway) < 30, `帯の歩道が ${footwayArea(owns, inCarriageway).toFixed(0)} m2 残る`);
  // 玉川通りから離れた脇道の歩道は、受け持ちの判定で減らない。
  const aside = (at) => Math.abs(at.lateralM) > 45 && Math.abs(at.lateralM) < 120;
  assert.ok(footwayArea(undefined, aside) > 0);
  assert.ok(footwayArea(owns, aside) > footwayArea(undefined, aside) * 0.98);
});

test("索引にあるタイルだけが置いてあり、全体の覆いはタイルの覆いを合わせた物と同じ", async () => {
  const files = (await readdir(new URL("../../../public/tamaden-1969/modern/road-area/", import.meta.url))).filter((name) => name !== "index.json");
  assert.deepEqual(files.sort(), area.index.tiles.map((tile) => tile.path).sort());
  const cellsOf = (runs) => {
    const cells = [];
    for (let k = 0; k < runs.length; k += 3) for (let c = 0; c < runs[k + 2]; c += 1) cells.push(runs[k] * area.index.cover.cols + runs[k + 1] + c);
    return cells;
  };
  const fromTiles = new Set((await Promise.all(area.index.tiles.map((tile) => shipped(`modern/road-area/${tile.path}`)))).flatMap((tile) => cellsOf(tile.coverRuns)));
  assert.deepEqual(new Set(cellsOf(area.index.fullCoverRuns)), fromTiles);
});
