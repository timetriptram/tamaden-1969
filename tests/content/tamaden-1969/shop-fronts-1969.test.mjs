import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { buildBuildingMeshes, SHOPFRONT_STYLE_NAMES } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";

const read = async (path) => JSON.parse(await readFile(new URL(`../../../public/tamaden-1969/historical/${path}`, import.meta.url), "utf8"));
const { types, tiles } = await read("buildings-index.json");
const tileRows = await Promise.all(tiles.map(async ({ path }) => (await read(path)).buildings));

/** 組み立てた店先と、その上の正面を、部品の属性から読む。 */
function shopsOf(rows) {
  const material = () => new THREE.MeshStandardMaterial();
  const meshes = buildBuildingMeshes({ types, buildings: rows }, () => 30, material, {
    boardMaterial: material(), tileFrontMaterial: material(), brickFrontMaterial: material(), timberBoardMaterial: material(),
    rcFrontMaterial: material(), shopfrontMaterial: material(), awningMaterial: material(),
  });
  const matrix = new THREE.Matrix4();
  const faces = meshes.filter((mesh) => mesh.isInstancedMesh && /-(shopfront|front(-tile|-brick)?)$/.test(mesh.name)).flatMap((mesh) => {
    const phase = mesh.geometry.getAttribute("instanceDetailPhase").array;
    const size = mesh.geometry.getAttribute("instanceWallSize").array;
    return Array.from({ length: mesh.count }, (_, k) => {
      mesh.getMatrixAt(k, matrix);
      const right = new THREE.Vector3().setFromMatrixColumn(matrix, 0);
      const widthM = right.length();
      return {
        type: mesh.name.replace("traced-buildings-", "").replace(/-(shopfront|front.*)$/, ""),
        shop: mesh.name.endsWith("-shopfront"),
        centre: new THREE.Vector3().setFromMatrixPosition(matrix),
        right: right.normalize(),
        heightM: new THREE.Vector3().setFromMatrixColumn(matrix, 1).length(),
        widthM,
        phase: phase[k * 3],
        /** 模様を並べる幅（m）と、模様の大きさの倍率。割った物を模様の大きさで割ると、区画の数。 */
        patternM: size[k * 3] * Math.abs(size[k * 3 + 2]) * phase[k * 3 + 2],
        mirrored: size[k * 3 + 2] < 0,
      };
    });
  });
  return { shops: faces.filter((f) => f.shop), fronts: faces.filter((f) => !f.shop && f.heightM > 1) };
}
const baysOf = (face, tileM) => Math.max(1, Math.round(face.patternM / tileM));

test("看板建築とビルは、1階の店先の区画の数が、上の階の窓の区画の数の倍数", () => {
  // 上の階の窓の絵の1区画（m）。corridorFabricLayer.ts の scaleM と同じ。
  const upperTileM = { "kanban-2f": 2.85, "rc-mid": 3.05, "rc-5f": 3.05 };
  const { shops, fronts } = shopsOf(tileRows.flat());
  let compared = 0;
  for (const shop of shops.filter(({ type }) => upperTileM[type])) {
    const above = fronts.find((f) => f.type === shop.type && f.right.dot(shop.right) > 0.999 && Math.hypot(f.centre.x - shop.centre.x, f.centre.z - shop.centre.z) < 0.4);
    if (!above) continue;
    compared += 1;
    // 上の1区画の下に、店先の区画がちょうど整数個入る。
    assert.equal(baysOf(shop, 2.1) % baysOf(above, upperTileM[shop.type]), 0, `${shop.type} (${shop.centre.x.toFixed(1)}, ${shop.centre.z.toFixed(1)})`);
  }
  assert.ok(compared > 0);
});

/** 見え方：店の作り、左右反対か、端に来る区画（0＝絵の左、1＝右）。 */
function viewOf(shop) {
  const style = Math.floor(shop.phase);
  const start = (shop.phase - style) * 2;
  // 左右反対に貼ると、端に来るのは並びの最後の区画。
  const lead = shop.mirrored ? (start + baysOf(shop, 2.1) - 1) % 2 : start;
  return { style, mirrored: shop.mirrored, lead, start };
}
const keyOf = ({ type, centre }) => `${type} ${centre.x.toFixed(2)} ${centre.z.toFixed(2)}`;

test("作りの同じ店が隣どうしに並んでも、見え方は違う", () => {
  const { shops } = shopsOf(tileRows.flat());
  const end = (shop, side) => shop.centre.clone().addScaledVector(shop.right, (side * shop.widthM) / 2);
  let alike = 0;
  for (const shop of shops) {
    const edge = end(shop, 1);
    // 右隣：同じ向きで、端どうしのすき間が3 m 以内の、いちばん近い店。
    const [next] = shops
      .filter((other) => other !== shop && other.right.dot(shop.right) > 0.9 && other.centre.clone().sub(shop.centre).dot(shop.right) > 0)
      .map((other) => ({ other, gapM: Math.hypot(end(other, -1).x - edge.x, end(other, -1).z - edge.z) }))
      .filter(({ gapM }) => gapM < 3)
      .sort((a, b) => a.gapM - b.gapM);
    if (!next) continue;
    const [a, b] = [viewOf(shop), viewOf(next.other)];
    if (a.style !== b.style) continue;
    alike += 1;
    assert.ok(a.lead !== b.lead || a.mirrored !== b.mirrored, `${keyOf(shop)} と ${keyOf(next.other)} が同じ見え方`);
  }
  assert.ok(alike > 0);
});

test("陳列窓は、絵の右の区画から並べ始めない", () => {
  // 窓が区画の境をまたぐので、右の区画から始めると窓の途中で切れる。
  const showWindows = shopsOf(tileRows.flat()).shops.map(viewOf).filter(({ style }) => SHOPFRONT_STYLE_NAMES[style] === "show-window");
  assert.ok(showWindows.length > 0 && showWindows.every(({ start }) => start === 0));
});

test("店の見え方は、タイルの届いた順と、離れたタイルの有無で変わらない", () => {
  const views = (order) => new Map(shopsOf(order.flatMap((t) => tileRows[t] ?? [])).shops.map((shop) => [keyOf(shop), viewOf(shop)]));
  const all = views(tileRows.map((_, t) => t));
  assert.deepEqual([...views(tileRows.map((_, t) => t).reverse())].sort(), [...all].sort());
  tileRows.forEach((rows, t) => {
    // 走行中は、電車のいるタイルと、その前後だけを組む。
    const around = views([t + 1, t - 1, t]);
    for (const shop of shopsOf(rows).shops) assert.deepEqual(around.get(keyOf(shop)), all.get(keyOf(shop)), `タイル ${t} の ${keyOf(shop)}`);
  });
});

test("家の位置で決まる縞の日よけは、写真で測った幅の帯が、端で切れずに並ぶ", () => {
  const material = () => new THREE.MeshStandardMaterial();
  const matrix = new THREE.Matrix4();
  const bands = tileRows.flatMap((rows) => buildBuildingMeshes({ types, buildings: rows }, () => 30, material, {
    boardMaterial: material(), shopfrontMaterial: material(), awningMaterial: material(),
  }).filter((mesh) => mesh.name.endsWith("-awning")).flatMap((mesh) => {
    const stripe = mesh.geometry.getAttribute("instanceStripe");
    return Array.from({ length: mesh.count }, (_, k) => {
      mesh.getMatrixAt(k, matrix);
      return { widthM: new THREE.Vector3().setFromMatrixColumn(matrix, 0).length(), count: stripe.getW(k) * 2 };
    });
  })).filter(({ count }) => count > 0);
  assert.ok(bands.length > 0, "縞の日よけが1枚も無い");
  for (const { widthM, count } of bands) {
    assert.ok(Number.isInteger(count), `帯が端で切れる：${count}本`);
    // 三軒茶屋の店の帯は 0.8〜1.1 m（8ミリ、YouTube V7GWmHzqnMo）。間口の狭い店では、整数に割るぶん少し外れる。
    if (widthM >= 3) assert.ok(widthM / count > 0.75 && widthM / count < 1.1, `帯の幅 ${(widthM / count).toFixed(2)} m（間口 ${widthM.toFixed(1)} m）`);
  }
});
