import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { createDomedLandmark } from "../../../content/tamaden-1969/runtime/historicalLandmarks.ts";
import { placeLocal } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";

// 柱と床の枠で区切られた面（facadeGrids）を、実際の資産で組み立てて確かめる。
const world = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/world/shibuya-terminal-rec2.json", import.meta.url), "utf8"));
const assets = world.assets.filter((asset) => asset.facadeGrids);
const material = () => new THREE.MeshStandardMaterial();

test("枠の間は枠の中に収まり、隣と重ならない", () => {
  assert.ok(assets.length > 0);
  for (const asset of assets) {
    for (const grid of asset.facadeGrids) {
      const length = Math.hypot(grid.to[0] - grid.from[0], grid.to[1] - grid.from[1]);
      for (const [ranges, from, to] of [[grid.columnsM, 0, length], [grid.rowsM, ...grid.frameM]]) {
        let edge = from;
        for (const [a, b] of ranges) {
          assert.ok(a > edge && b > a, `${asset.id}: ${a}–${b}`);
          edge = b;
        }
        assert.ok(edge < to, `${asset.id}: ${edge} が枠の端 ${to} を越える`);
      }
    }
  }
});

test("枠は外壁の面から外へ出る", () => {
  for (const asset of assets) {
    const root = new THREE.Group();
    const group = createDomedLandmark(root, asset, 0, { wall: material(), band: material(), dome: material() });
    root.updateMatrixWorld(true);
    const ring = asset.footprint.map(([x, z]) => placeLocal(asset.placement, x, z));
    const centre = ring.reduce((sum, p) => ({ x: sum.x + p.x / ring.length, z: sum.z + p.z / ring.length }), { x: 0, z: 0 });
    asset.facadeGrids.forEach((grid, i) => {
      const frame = group.getObjectByName(`${asset.id}-facade-${i + 1}-frame`);
      const outward = new THREE.Vector3(0, 0, 1).transformDirection(frame.matrixWorld);
      const a = placeLocal(asset.placement, ...grid.from);
      assert.ok(outward.x * (a.x - centre.x) + outward.z * (a.z - centre.z) > 0, `${asset.id} の面 ${i + 1} が内を向く`);
    });
  }
});
