import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// F03-0（2026-10-15）。1969年editionの街路と建物をroute 250 mタイルで配る。
// 一括のパッケージ（作業・検査・平面図boardの正本）と、配る側のタイルの中身が
// 1本・1棟も違わないこと。
const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, publicDirectory), "utf8"));

test("1969年の街路タイルは、baseと各タイルを合わせると一括パッケージと同じ道路・交差点になる", async () => {
  const whole = await readJson("corridor-streets-osm-v1.json");
  const index = await readJson("historical/streets-index.json");
  const base = await readJson("historical/streets-base.json");
  const tiles = await Promise.all(index.tiles.map((tile) => readJson(`historical/${tile.path}`)));
  const roadIds = [...base.roads, ...tiles.flatMap((t) => t.roads)].map((r) => r.id);
  assert.equal(new Set(roadIds).size, roadIds.length, "同じ道路が2つのタイルに入っている");
  assert.deepEqual([...roadIds].sort(), whole.roads.map((r) => r.id).sort());
  const junctionIds = tiles.flatMap((t) => t.junctions).map((j) => j.id);
  assert.deepEqual([...junctionIds].sort(), whole.junctions.map((j) => j.id).sort());
  assert.equal(index.tileLengthM, 250);
  assert.deepEqual(index.totals, { roads: whole.roads.length, junctions: whole.junctions.length });
  // タイルに属さない情報は index が運ぶ
  assert.deepEqual(index.footway, whole.footway);
  assert.deepEqual(index.routeRibbonSpans, whole.routeRibbonSpans);
  assert.deepEqual(index.carriagewaySegments, whole.carriagewaySegments);
  assert.deepEqual(index.licence, whole.licence);
  for (const t of [base, ...tiles]) assert.deepEqual(t.licence, whole.licence, "ODbLの表示がタイルにも付いている");
});

test("1969年の建物タイルは一括パッケージと同じ棟で、型・量子化はindexが運ぶ", async () => {
  const whole = await readJson("buildings-runtime-v1.json");
  const index = await readJson("historical/buildings-index.json");
  const tiles = await Promise.all(index.tiles.map((tile) => readJson(`historical/${tile.path}`)));
  // タイルの行は、一括の行の後ろに店先の面の番号を足してある（下のテスト）。
  const key = (b) => [...b.slice(0, 8), b[8] ?? 0].join(",");
  assert.deepEqual(tiles.flatMap((t) => t.buildings).map(key).sort(), whole.buildings.map(key).sort());
  assert.deepEqual(index.types, whole.types);
  assert.deepEqual(index.quantisation, whole.quantisation);
  assert.deepEqual(index.attribution, whole.attribution);
  assert.equal(index.totals.buildings, whole.buildings.length);
});

test("地面の色分け（plotness）は地形の格子と同じ格子で、全街路から測ってある", async () => {
  const corridor = await readJson("corridor-runtime-v1.json");
  const { groundPlotness: g } = await readJson("historical/streets-index.json");
  const h = corridor.heightGrid;
  assert.deepEqual([g.originX, g.originZ, g.stepM, g.cols, g.rows], [h.originX, h.originZ, h.stepM, h.cols, h.rows]);
  assert.equal(g.hex.length, h.cols * h.rows);
  assert.match(g.hex, /^[0-9a-f]+$/);
  // 街路沿い（0）と街区の内側（f）の両方がある
  assert.ok(g.hex.includes("0") && g.hex.includes("f"));
});

// 全街路を見て決まる判定はタイルへ焼き込んである（2026-10-26）。一括パッケージ
// から計算し直した値と同じでなければ、build-runtime-historical-tiles.mjs の
// 作り直し忘れ。
test("街路タイルに焼き込んだ判定（車道帯の上か・歩道の重なる区画）は一括パッケージから求め直した値と同じ", async () => {
  const { footwayPavedQuads, makeFootwayPavingTest, roadRunsAlongRibbon } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const dir = new URL("../../../public/tamaden-1969/", import.meta.url);
  const read = async (path) => JSON.parse(await readFile(new URL(path, dir), "utf8"));
  const whole = await read("corridor-streets-osm-v1.json");
  const index = await read("historical/streets-index.json");
  assert.deepEqual(index.bakedDecisions, ["alongLine", "footwayPavedQuads"]);
  const tiles = [await read(`historical/${index.base.path}`), ...(await Promise.all(index.tiles.map((t) => read(`historical/${t.path}`))))];
  const baked = new Map(tiles.flatMap((t) => t.roads).map((r) => [r.id, r]));
  const paving = makeFootwayPavingTest(whole.roads, whole.junctions);
  for (const road of whole.roads) {
    const tileRoad = baked.get(road.id);
    assert.equal(tileRoad.alongLine === true, roadRunsAlongRibbon(road, whole.routeRibbonSpans ?? [], routeReferenceFor), road.id);
    if (road.widthM >= whole.footway.minStreetWidthM) assert.deepEqual(tileRoad.footwayPavedQuads, footwayPavedQuads(road, whole.footway, paving), road.id);
  }
});

// 店先を付ける面も、隣の家まで見て決めてタイルへ焼き込む（2026-12-24）。
test("建物タイルに焼き込んだ店先の面は、一括パッケージの全棟から求め直した値と同じ", async () => {
  const { shopFronts } = await import("../../../content/tamaden-1969/scripts/lib/shop-fronts.mjs");
  const { landmarkOutlines } = await import("../../../content/tamaden-1969/scripts/lib/layer-a-outlines.mjs");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const whole = await readJson("buildings-runtime-v1.json");
  const index = await readJson("historical/buildings-index.json");
  assert.deepEqual(index.bakedDecisions, ["shopFront", "roofTone"]);
  const baked = new Map();
  for (const tile of index.tiles) for (const row of (await readJson(`historical/${tile.path}`)).buildings) baked.set(row.slice(0, 5).join(","), row[9]);
  const fronts = shopFronts({ rows: whole.buildings, streets: await readJson("corridor-streets-osm-v1.json"), routeRef: routeReferenceFor, solids: landmarkOutlines().map((o) => o.ring) });
  whole.buildings.forEach((row, i) => assert.equal(baked.get(row.slice(0, 5).join(",")), fronts[i], row.join(",")));
});

// 屋根の明るさは写真の原本が無いと測り直せないので、測った記録がいまの棟の位置と合っていることを確かめる。
test("配る建物の全棟を空中写真で見て、屋根の縁が読めた棟だけに明るさがある", async () => {
  const measured = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-roof-tones-v1.json", import.meta.url), "utf8"));
  const tones = new Map(measured.roofs.map(([x, z, tone]) => [`${x},${z}`, tone]));
  const index = await readJson("historical/buildings-index.json");
  for (const tile of index.tiles) {
    for (const row of (await readJson(`historical/${tile.path}`)).buildings) {
      const tone = tones.get(`${row[0]},${row[1]}`);
      assert.notEqual(tone, undefined, row.join(","));
      assert.equal(row[10], tone === null ? 0 : Math.round(tone / 5), row.join(","));
    }
  }
});

test("走っていない年代は、いま居る場所の窓（前後1〜2枚）と目次だけを先に読む", async () => {
  // 2026-10-31まで、editionを組むたびに他のeditionを丸ごと先読みしていた。
  // 1969年版の起動＋20秒で公開データ52件・gzip 883,492 byteのうち、2025年版が
  // 37件・534,566 byte。マウスが乗ったときだけ読む形はタッチで切替が遅くなるので
  // 採らず（作者、2026-10-31）、目次と走行位置の窓だけを先に読む。
  const { warmTileUrls, warmTileIndexUrls, warmPackageUrl, EDITION_WARM_MAX_HALF_WIDTH } = await import("../../../content/tamaden-1969/runtime/editionWarm.ts");
  const modern = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/scenarios/tamaden-2025.json", import.meta.url), "utf8"));
  assert.equal(EDITION_WARM_MAX_HALF_WIDTH, 2);
  const indexFor = async (layer) => (layer.chunked === "route-250m"
    ? JSON.parse(await readFile(new URL(`../../..${"/public"}${layer.package}`, import.meta.url), "utf8"))
    : null);
  const warmAt = async (routeDistanceM, halfWidth = 1) => {
    const urls = [];
    for (const layer of modern.worldLayers) {
      if (!warmPackageUrl(layer)) continue;
      urls.push(warmPackageUrl(layer));
      for (const indexUrl of warmTileIndexUrls(layer)) urls.push(...warmTileUrls(indexUrl, await indexFor(layer), routeDistanceM, halfWidth));
    }
    return urls;
  };
  // 起点：目次6つ、街路のbase、街路・建物・LOD3路面の 0・1 番。
  const atStart = await warmAt(0);
  assert.deepEqual(atStart.filter((url) => !/index\.json$/.test(url)).sort(), [
    "/tamaden-1969/modern/buildings-0.json",
    "/tamaden-1969/modern/buildings-1.json",
    "/tamaden-1969/modern/road-lod3/tile-0.json",
    "/tamaden-1969/modern/road-lod3/tile-1.json",
    "/tamaden-1969/modern/streets-0.json",
    "/tamaden-1969/modern/streets-1.json",
    "/tamaden-1969/modern/streets-base.json",
  ]);
  assert.equal(atStart.filter((url) => /index\.json$/.test(url)).length, 6);
  // 窓は見ている範囲で広がるが、2枚で止める（俯瞰で引いても全部は読まない）。
  assert.equal((await warmAt(0, 2)).filter((url) => /streets-\d+\.json$/.test(url)).length, 3);
  assert.equal((await warmAt(1300, 9)).filter((url) => /streets-\d+\.json$/.test(url)).length, 5);
  // 1,300 m：その前後（4・5・6番）。LOD3路面は覆っていない（4枚だけ）ので、玉川通りの区域の面が入る。
  const at1300 = (await warmAt(1300)).filter((url) => !/index\.json$|base\.json$/.test(url)).sort();
  assert.deepEqual(at1300, [
    "/tamaden-1969/modern/buildings-4.json",
    "/tamaden-1969/modern/buildings-5.json",
    "/tamaden-1969/modern/buildings-6.json",
    "/tamaden-1969/modern/road-area/tile-4.json",
    "/tamaden-1969/modern/road-area/tile-5.json",
    "/tamaden-1969/modern/road-area/tile-6.json",
    "/tamaden-1969/modern/streets-4.json",
    "/tamaden-1969/modern/streets-5.json",
    "/tamaden-1969/modern/streets-6.json",
  ]);
  // LOD2の棟（1棟で1.5 MBを超えるものがある）と高架は目次だけ。
  for (const layer of modern.worldLayers.filter((l) => l.chunked === "route-proximity")) {
    assert.deepEqual(warmTileIndexUrls(layer), []);
  }

  // 1969年の回廊：宣言の package は地形の1ファイルで、街路・街路の面・建物は tiles の下の
  // 目次から読む。2026-12-01 まで先読みしておらず、池尻で初めて1969年へ替えた iPad（モバイル
  // 回線）は窓のタイルを全部その場で取りに行き、読めずに街が空になった。
  const historical = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/scenarios/tamaden-1969.json", import.meta.url), "utf8"));
  const corridor = historical.worldLayers.find((layer) => layer.id === "corridor-fabric");
  const warm1969 = [];
  for (const indexUrl of warmTileIndexUrls(corridor)) {
    const index = JSON.parse(await readFile(new URL(`../../../public${indexUrl}`, import.meta.url), "utf8"));
    warm1969.push(...warmTileUrls(indexUrl, index, 2100, 1));
  }
  assert.deepEqual(warm1969.sort(), [
    "/tamaden-1969/historical/buildings-7.json",
    "/tamaden-1969/historical/buildings-8.json",
    "/tamaden-1969/historical/buildings-9.json",
    "/tamaden-1969/historical/streets-7.json",
    "/tamaden-1969/historical/streets-8.json",
    "/tamaden-1969/historical/streets-9.json",
    "/tamaden-1969/historical/streets-base.json",
    "/tamaden-1969/historical/surface-7.json",
    "/tamaden-1969/historical/surface-8.json",
    "/tamaden-1969/historical/surface-9.json",
  ]);

});
