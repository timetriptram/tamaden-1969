import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { RC_BLANK_VARIANT, RC_FRONT_COLOURS, RC_LAYOUTS, TIMBER_FRONTS } from "../../../content/tamaden-1969/runtime/houseFronts1969.ts";
import { TIMBER_FRONT_BELOW_FLOOR_M, TIMBER_FRONT_TILE_M } from "../../../content/tamaden-1969/runtime/timberFronts1969.ts";

const headroomM = TIMBER_FRONT_TILE_M - TIMBER_FRONT_BELOW_FLOOR_M;

test("木造の店の2階の窓と戸袋は、壁の中に収まり、重ならない", () => {
  for (const front of TIMBER_FRONTS) {
    const spans = [...front.windows.map(({ from, to }) => [from, to]), ...(front.shutterBoxes ?? [])].sort((a, b) => a[0] - b[0]);
    // 両端の柱（0.1 m）にかからない。
    assert.ok(spans[0][0] >= 0.03 && spans.at(-1)[1] <= 0.97, front.name);
    for (let k = 1; k < spans.length; k += 1) assert.ok(spans[k][0] >= spans[k - 1][1] - 1e-9, `${front.name} の窓が重なる`);
    for (const window of front.windows) assert.ok(window.sillM >= 0 && window.sillM < window.headM && window.headM < headroomM - 0.5, front.name);
  }
});

test("木造の引き違い戸1枚の幅は、当時の建具の幅に近い", () => {
  // 1間（約1.8 m）に2枚で約0.85 m が基本。正面の幅は、狭い家が3.9 m、広い家が5.6 m の見当。
  for (const front of TIMBER_FRONTS) {
    for (const { from, to, sashes } of front.windows) {
      const sashM = ((to - from) * (front.width === "narrow" ? 3.9 : 5.6)) / sashes;
      assert.ok(sashM > 0.4 && sashM < 1.6, `${front.name}：1枚 ${sashM.toFixed(2)} m`);
    }
  }
});

test("狭い家にも広い家にも、塗りの正面と板張りの正面がある", () => {
  for (const width of ["narrow", "wide"]) {
    const fronts = TIMBER_FRONTS.filter((front) => front.width === width);
    assert.ok(fronts.some(({ wall }) => wall === "plaster") && fronts.some(({ wall }) => wall !== "plaster"), width);
  }
});

test("RC の正面の割りは、窓の無い側壁の列を使わない。割合の合計は1", () => {
  assert.ok(RC_LAYOUTS.length <= RC_BLANK_VARIANT);
  for (const table of [RC_LAYOUTS, RC_FRONT_COLOURS]) assert.ok(Math.abs(table.reduce((sum, { weight }) => sum + weight, 0) - 1) < 1e-9);
});

test("正面の見た目を行に書いた家は書いた色で立ち、書き間違いは見逃さない", async () => {
  const THREE = await import("three");
  const { buildBuildingMeshes } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const read = async (path) => JSON.parse(await readFile(new URL(`../../../${path}`, import.meta.url), "utf8"));
  const source = await read("content/tamaden-1969/reference/annotations/REF-WRD-PHOTO-MATCHED-BUILDINGS.json");
  const written = source.groups.flatMap((g) => g.buildings).filter((b) => b.front);
  assert.ok(written.length, "正面の見た目を書いた家が無い");
  const { types, tiles } = await read("public/tamaden-1969/historical/buildings-index.json");
  const rows = (await Promise.all(tiles.map(({ path }) => read(`public/tamaden-1969/historical/${path}`)))).flatMap((t) => t.buildings);
  for (const house of written) {
    const row = rows.find(([x, z]) => x === Math.round(house.x * 100) && z === Math.round(house.z * 100));
    assert.ok(row, `${house.id} が配信するタイルに無い`);
    const build = (front) => {
      const material = () => new THREE.MeshStandardMaterial();
      const meshes = buildBuildingMeshes({ types, buildings: [row] }, () => 30, material, {
        boardMaterial: material(), tileFrontMaterial: material(), brickFrontMaterial: material(), shopfrontMaterial: material(), awningMaterial: material(),
        keepWhole: () => true, frontOf: () => front,
      });
      const colours = [];
      for (const mesh of meshes) {
        if (!mesh.isInstancedMesh || !mesh.instanceColor) continue;
        for (let k = 0; k < mesh.count; k += 1) {
          const c = new THREE.Color();
          mesh.getColorAt(k, c);
          colours.push(`#${c.getHexString()}`);
        }
      }
      return colours;
    };
    const colours = build(house.front);
    for (const hex of [house.front.wallColorHex, house.front.sideColorHex, house.front.awningColorHex]) assert.ok(colours.includes(hex), `${house.id} に ${hex} が無い（${colours.join(" ")}）`);
    assert.throws(() => build({ ...house.front, windows: "無い名前" }));
  }
});

test("三角屋根は、空中写真で車道と同じ明るさより明るい棟だけが金属の板になり、暗い瓦ほど暗く描く", async () => {
  const { ROOF_SHEET_TONE, roofFinish } = await import("../../../content/tamaden-1969/runtime/houseFronts1969.ts");
  assert.equal(roofFinish(ROOF_SHEET_TONE).sheet, false);
  assert.equal(roofFinish(ROOF_SHEET_TONE + 5).sheet, true);
  assert.equal(roofFinish(undefined).sheet, false);
  const tones = [50, 70, 90, 110, 130].map((tone) => roofFinish(tone).colour[1]);
  tones.slice(1).forEach((v, i) => assert.ok(v >= tones[i]));
  assert.ok(tones.at(-1) > tones[0]);
});

test("店先の絵の列は、店の作りと同じ数だけある", async () => {
  // 列の番号で絵を選ぶので、数がずれると、ほかの作りの絵や、2つの作りのまん中が貼られる。
  const { drawShopFronts } = await import("../../../content/tamaden-1969/runtime/shopFronts1969.ts");
  const { SHOPFRONT_STYLE_COUNT } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  assert.equal(drawShopFronts({}, 768, 384).length, SHOPFRONT_STYLE_COUNT);
});

test("線路と一緒に動かした家は、動かす前と同じ色と窓で立つ", async () => {
  const THREE = await import("three");
  const { buildBuildingMeshes } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const read = async (path) => JSON.parse(await readFile(new URL(`../../../${path}`, import.meta.url), "utf8"));
  const { movedRows } = await read("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-OVERRIDES.json");
  const { types, buildings } = await read("public/tamaden-1969/buildings-runtime-v1.json");
  const material = () => new THREE.MeshStandardMaterial();
  const look = (row, movedFrom) => buildBuildingMeshes({ types, buildings: [row] }, () => 30, material, {
    boardMaterial: material(), tileFrontMaterial: material(), brickFrontMaterial: material(), shopfrontMaterial: material(), awningMaterial: material(), movedFrom,
  }).filter((mesh) => mesh.isInstancedMesh).map((mesh) => [mesh.name, mesh.count, mesh.instanceColor ? Array.from(mesh.instanceColor.array).slice(0, mesh.count * 3) : []]);
  for (const { to, from } of movedRows.rows) {
    const cm = to.map((v) => Math.round(v * 100));
    const row = buildings.find(([x, z]) => x === cm[0] && z === cm[1]);
    assert.ok(row, `${to} に家が無い`);
    const before = [Math.round(from[0] * 100), Math.round(from[1] * 100), ...row.slice(2)];
    assert.deepEqual(look(row, () => from), look(before), `${to}`);
  }
});
