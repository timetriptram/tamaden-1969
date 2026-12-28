import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { geoFromEnu, placeLocal } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { makeHeightSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { createDomedLandmark } from "../../../content/tamaden-1969/runtime/historicalLandmarks.ts";
import { routeX, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

// 玉川通りの沿道の、停留場の写真で形の読める棟：大橋の東（data/world/ohashi-roadside-1969.json）と、玉電池尻〜三軒茶屋（tamagawa-roadside-1969.json）。
const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));
const worlds = await Promise.all(["ohashi", "tamagawa"].map((name) => readJson(new URL(`data/world/${name}-roadside-1969.json`, contentDirectory))));
const world = { assets: worlds.flatMap(({ assets }) => assets) };
const pkg = await readJson(new URL("buildings-runtime-v1.json", publicDirectory));
const heightAt = makeHeightSampler((await readJson(new URL("corridor-runtime-v1.json", publicDirectory))).heightGrid);

const corners = (asset) => asset.footprint.map(([lx, lz]) => placeLocal(asset.placement, lx, lz));
const inside = (p, ring) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) hit = !hit;
  }
  return hit;
};
const track = [];
for (let d = 1000; d <= 3400; d += 1) track.push({ x: routeX(d), z: routeZ(d) });
const fromTrack = (p) => Math.min(...track.map((q) => Math.hypot(q.x - p.x, q.z - p.z)));

test("沿道の写真の棟は、外形の下の地形の一番低い所に立ち、緯度経度は作品の座標と同じ場所を指す", () => {
  for (const asset of world.assets) {
    const ring = corners(asset);
    const lowest = Math.min(...ring.flatMap((p, i) => {
      const q = ring[(i + 1) % ring.length];
      return [heightAt(p.x, p.z), heightAt((p.x + q.x) / 2, (p.z + q.z) / 2)];
    }));
    assert.ok(Math.abs(asset.groundM - lowest) < 0.05, `${asset.id}: groundM ${asset.groundM} と地形 ${lowest.toFixed(2)}`);
    const geo = geoFromEnu(asset.placement.x, asset.placement.z);
    assert.ok(Math.abs(geo.latitudeDeg - asset.placement.geo.latitudeDeg) < 1e-7, asset.id);
    assert.ok(Math.abs(geo.longitudeDeg - asset.placement.geo.longitudeDeg) < 1e-7, asset.id);
  }
});

test("沿道の写真の棟は、拡幅後の建物線（線路の中心から約20.3 m）より道へ出ず、正面を道に向ける", () => {
  for (const asset of world.assets) {
    const ring = corners(asset);
    for (const p of ring) assert.ok(fromTrack(p) > 20, `${asset.id} が道へ出る（線路の中心から ${fromTrack(p).toFixed(1)} m）`);
    // local の +Z が正面。正面の中ほどから外へ出ると、線路に近づく。
    const [a, b] = asset.footprint;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    assert.ok(fromTrack(placeLocal(asset.placement, mid[0], mid[1] + 5)) < fromTrack(placeLocal(asset.placement, mid[0], mid[1])) - 4, `${asset.id} の正面が道を向かない`);
  }
});

test("沿道の写真の棟は、互いに重ならず、家の箱がその中に立たない", () => {
  const rings = world.assets.map((asset) => ({ id: asset.id, ring: corners(asset) }));
  for (const a of rings) {
    for (const b of rings) {
      if (a !== b) for (const p of a.ring) assert.ok(!inside(p, b.ring), `${a.id} の角が ${b.id} の中にある`);
    }
    for (const row of pkg.buildings) {
      const centre = { x: row[0] / 100, z: row[1] / 100 };
      assert.ok(!inside(centre, a.ring), `家の箱 (${centre.x}, ${centre.z}) が ${a.id} の中に立つ`);
    }
  }
});

test("写真から1本ずつ読んだ木は、建物線より道へ出ず、家の箱と沿道の棟の中に幹が立たない", async () => {
  const traced = await readJson(new URL("reference/annotations/REF-WRD-AERIAL-TRACED-STREETS.json", contentDirectory));
  const trees = traced.plazas.flatMap((plaza) => plaza.trees ?? []).map(([x, z, heightM, crownM]) => ({ x, z, heightM, crownM }));
  const rings = [
    ...world.assets.map(corners),
    ...pkg.buildings.map((row) => {
      const placement = { x: row[0] / 100, z: row[1] / 100, headingDeg: row[2] / 2 };
      const [w, d] = [row[3] / 200, row[4] / 200];
      return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([x, z]) => placeLocal(placement, x, z));
    }),
  ];
  for (const tree of trees) {
    const where = `木 (${tree.x}, ${tree.z})`;
    assert.ok(fromTrack(tree) > 20.5, `${where} が道へ出る`);
    assert.ok(tree.heightM > tree.crownM * 0.8 && tree.heightM <= 20, `${where} の高さ ${tree.heightM} m と樹冠 ${tree.crownM} m`);
    assert.ok(!rings.some((ring) => inside(tree, ring)), `${where} の幹が建物の中に立つ`);
  }
});

test("沿道の写真の棟を組むと、地面から屋根の高さまで立つ", () => {
  const materials = { wall: new THREE.MeshStandardMaterial(), band: new THREE.MeshStandardMaterial(), dome: new THREE.MeshStandardMaterial() };
  for (const asset of world.assets) {
    const root = new THREE.Group();
    createDomedLandmark(root, asset, asset.groundM, materials);
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root.getObjectByName(`${asset.id}-body`));
    assert.ok(Math.abs(box.min.y - asset.groundM) < 0.01, asset.id);
    assert.ok(Math.abs(box.max.y - asset.groundM - asset.heightM) < 0.01, asset.id);
  }
});

test("沿道の木は、歩道の外の敷地に幹が立ち、ほかの棟の中に立たず、葉の塊が地面から浮いて幹につながる", () => {
  const rings = world.assets.map((asset) => ({ id: asset.id, ring: corners(asset) }));
  const materials = { wall: new THREE.MeshStandardMaterial(), band: new THREE.MeshStandardMaterial(), dome: new THREE.MeshStandardMaterial() };
  for (const asset of world.assets.filter(({ trees }) => trees?.length)) {
    const root = new THREE.Group();
    createDomedLandmark(root, asset, asset.groundM, materials);
    root.updateMatrixWorld(true);
    asset.trees.forEach((tree, i) => {
      const foot = placeLocal(asset.placement, tree.at[0], tree.at[1]);
      assert.ok(fromTrack(foot) > 20.3, `${asset.id} の木の幹が歩道に立つ（線路の中心から ${fromTrack(foot).toFixed(1)} m）`);
      for (const { id, ring } of rings) assert.ok(!inside(foot, ring), `${asset.id} の木の幹が ${id} の中に立つ`);
      const built = root.getObjectByName(`${asset.id}-tree-${i + 1}`);
      const trunk = new THREE.Box3().setFromObject(built.getObjectByName("photo-tree-trunk"));
      const leaves = new THREE.Box3().setFromObject(built.getObjectByName("photo-tree-leaves"));
      assert.ok(Math.abs(trunk.min.y - asset.groundM) < 0.1, "幹が地面から立つ");
      assert.ok(leaves.min.y > asset.groundM + 2.5, "葉が歩く人の頭に掛からない");
      assert.ok(leaves.intersectsBox(trunk), "葉が幹から離れて浮く");
    });
  }
});
