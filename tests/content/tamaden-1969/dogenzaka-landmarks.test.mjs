import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { geoFromEnu, placeLocal } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { makeHeightSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { createDomedLandmark, exteriorStairGeometry } from "../../../content/tamaden-1969/runtime/historicalLandmarks.ts";

// 沿道の目印の建物。駅ビルの西〜道玄坂上（1968年の空撮から、data/world/dogenzaka-1969.json）と、
// 上通の停留場から先（1969年2月と5月の写真から、data/world/uemichi-frontage-1969.json）。どちらも同じ組み方で、同じ約束に従う。
const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));
const stretches = [
  { name: "道玄坂の沿道", range: [-470, -40], world: await readJson(new URL("data/world/dogenzaka-1969.json", contentDirectory)) },
  { name: "上通の停留場から先の沿道", range: [-630, -425], world: await readJson(new URL("data/world/uemichi-frontage-1969.json", contentDirectory)) },
];
const allAssets = stretches.flatMap(({ world }) => world.assets);
const heightAt = makeHeightSampler((await readJson(new URL("corridor-runtime-v1.json", publicDirectory))).heightGrid);

/** 外形の頂点（作品の座標）。 */
const corners = (asset) => asset.footprint.map(([lx, lz]) => placeLocal(asset.placement, lx, lz));
const inside = (p, ring) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) hit = !hit;
  }
  return hit;
};
/** 点から外形の一番近い辺までの距離。 */
const edgeDistance = (p, ring) => Math.min(...ring.map((a, i) => {
  const b = ring[(i + 1) % ring.length];
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}));
const signedArea = (points) => points.reduce((sum, p, i) => {
  const q = points[(i + 1) % points.length];
  return sum + p.x * q.z - q.x * p.z;
}, 0) / 2;

test("沿道の目印の建物は、外形の下の地形の一番低い所に立つ（groundM）", () => {
  for (const { name, world } of stretches) assert.ok(world.assets.length > 0, name);
  for (const asset of allAssets) {
    const ring = corners(asset);
    const samples = ring.flatMap((p, i) => {
      const q = ring[(i + 1) % ring.length];
      return [p, { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }];
    });
    const lowest = Math.min(...samples.map((p) => heightAt(p.x, p.z)));
    assert.ok(Math.abs(asset.groundM - lowest) < 0.05, `${asset.id}: groundM ${asset.groundM} と地形 ${lowest.toFixed(2)}`);
  }
});

test("沿道の目印の建物の placement の緯度経度は、作品の座標と同じ場所を指す", () => {
  for (const asset of allAssets) {
    const geo = geoFromEnu(asset.placement.x, asset.placement.z);
    assert.ok(Math.abs(geo.latitudeDeg - asset.placement.geo.latitudeDeg) < 1e-7, asset.id);
    assert.ok(Math.abs(geo.longitudeDeg - asset.placement.geo.longitudeDeg) < 1e-7, asset.id);
  }
});

test("沿道の目印の建物は、それぞれの区間の中にあり、外形どうしが重ならない", () => {
  const rings = stretches.flatMap(({ world, range }) => world.assets.map((asset) => ({ id: asset.id, range, raised: (asset.baseM ?? 0) > 0, ring: corners(asset) })));
  for (const { id, range, raised, ring } of rings) {
    // 潰れた外形を弾くための目安で、実測の値ではない。地面に立つ一番小さい棟は、間口5.2 m・表の窪みを除いた奥行3.6〜6.4 m の約20 m²。
    // 持ち上がった物（アーケードの庇の1区切りなど、baseM > 0）は細いので、もっと小さくてよい。
    assert.ok(Math.abs(signedArea(ring)) > (raised ? 2 : 15), `${id} の外形が潰れている`);
    for (const p of ring) {
      assert.ok(p.x < range[1] && p.x > range[0], `${id} が範囲の外（x ${p.x.toFixed(1)}）`);
    }
  }
  for (const a of rings) {
    for (const b of rings) {
      if (a === b) continue;
      for (const p of a.ring) assert.ok(!inside(p, b.ring), `${a.id} の角が ${b.id} の中にある`);
    }
  }
});

test("沿道の目印の建物を組むと、地面から屋根まで外形どおりに立つ", () => {
  const materials = {
    wall: new THREE.MeshStandardMaterial(),
    band: new THREE.MeshStandardMaterial(),
    dome: new THREE.MeshStandardMaterial(),
  };
  for (const asset of allAssets) {
    const root = new THREE.Group();
    createDomedLandmark(root, asset, asset.groundM, materials);
    const built = root.getObjectByName(asset.id);
    assert.ok(built, `${asset.id} が組まれない`);
    built.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(built.getObjectByName(`${asset.id}-body`));
    // 下端は、地面から baseM だけ上（地面に立つ建物は baseM が無く0）。
    assert.ok(Math.abs(box.min.y - (asset.groundM + (asset.baseM ?? 0))) < 0.01, `${asset.id} の下端 ${box.min.y}`);
    assert.ok(Math.abs(box.max.y - (asset.groundM + asset.heightM)) < 0.01, `${asset.id} の上端 ${box.max.y}`);
    const ring = corners(asset);
    const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z);
    assert.ok(Math.abs(box.min.x - Math.min(...xs)) < 0.05 && Math.abs(box.max.x - Math.max(...xs)) < 0.05, `${asset.id} の x の広がり`);
    assert.ok(Math.abs(box.min.z - Math.min(...zs)) < 0.05 && Math.abs(box.max.z - Math.max(...zs)) < 0.05, `${asset.id} の z の広がり`);
  }
});

test("沿道の目印の建物の屋上の棟とドームは、本体の外形の中に収まり、本体の屋根より高い", () => {
  for (const asset of allAssets) {
    const ring = corners(asset);
    for (const block of asset.roofBlocks ?? []) {
      assert.ok(block.topM > asset.heightM, `${asset.id} の屋上の棟が屋根より低い`);
      for (const [lx, lz] of block.footprint) {
        const p = placeLocal(asset.placement, lx, lz);
        // 辺の上に乗る頂点も許す（辺から 0.05 m まで）。入隅のある外形では、重心へ寄せると外へ出ることがある。
        assert.ok(inside(p, ring) || edgeDistance(p, ring) <= 0.05, `${asset.id} の屋上の棟が外形からはみ出す`);
      }
    }
    if (asset.dome) {
      assert.ok(asset.dome.drumTopM >= asset.heightM && asset.dome.topM > asset.dome.drumTopM, `${asset.id} のドームの高さの順`);
      const c = placeLocal(asset.placement, ...asset.dome.centerLocal);
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const p = { x: c.x + Math.cos(a) * asset.dome.drumRadiusM * 0.98, z: c.z + Math.sin(a) * asset.dome.drumRadiusM * 0.98 };
        assert.ok(inside(p, ring), `${asset.id} のドームが外形からはみ出す`);
      }
    }
  }
});

test("外の鉄骨の階段は、外壁から外へ depthM の中に収まり、地面から柱の上端まで立つ", () => {
  const withStairs = allAssets.filter((asset) => asset.exteriorStairs?.length);
  assert.ok(withStairs.length > 0);
  for (const asset of withStairs) {
    const ring = corners(asset);
    const centre = ring.reduce((c, q) => ({ x: c.x + q.x / ring.length, z: c.z + q.z / ring.length }), { x: 0, z: 0 });
    for (const stair of asset.exteriorStairs) {
      const a = placeLocal(asset.placement, ...stair.from);
      const b = placeLocal(asset.placement, ...stair.to);
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      // 面の外向き（from は外から見て左）が、建物の中心と反対の側を向く。
      const outward = { x: -(b.z - a.z) / length, z: (b.x - a.x) / length };
      assert.ok((centre.x - a.x) * outward.x + (centre.z - a.z) * outward.z < 0, `${asset.id} の階段が建物の中へ向く`);
      const geometry = exteriorStairGeometry(stair, length);
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox;
      assert.ok(min.x > -0.1 && max.x < length + 0.1, `${asset.id} の階段の幅`);
      assert.ok(min.z > -0.1 && max.z < stair.depthM + 0.1, `${asset.id} の階段の奥行`);
      assert.ok(Math.abs(min.y) < 0.2 && Math.abs(max.y - stair.topM) < 0.3, `${asset.id} の階段の高さ ${min.y}〜${max.y}`);
      assert.ok(stair.levelsM.every((level, i) => i === 0 || level > stair.levelsM[i - 1]), `${asset.id} の踊り場の順`);
    }
  }
});

test("上通の先の沿道の建物の中に、輪郭から置いた家の箱が残っていない", async () => {
  // 家の箱は出荷パッケージの行（中心は cm）。建物データを作り直したあと、外す手順（drop-reviewed-buildings.mjs）を忘れると、ビルの中や前に2階家が戻る。
  const { buildings } = await readJson(new URL("buildings-runtime-v1.json", publicDirectory));
  const rings = stretches[1].world.assets.map((asset) => ({ id: asset.id, ring: corners(asset) }));
  for (const [x, z] of buildings) {
    const hit = rings.find(({ ring }) => inside({ x: x / 100, z: z / 100 }, ring));
    assert.ok(!hit, `${hit?.id} の中に家の箱（${x / 100}, ${z / 100}）`);
  }
});
