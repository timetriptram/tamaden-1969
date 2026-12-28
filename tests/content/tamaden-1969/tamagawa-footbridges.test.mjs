import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { geoFromEnu, placeLocal } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { decodeStreetSurfaceMesh, makeHeightSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { createFootbridge1969 } from "../../../content/tamaden-1969/runtime/footbridge1969.ts";
import { CONTACT_WIRE_HEIGHT_M } from "../../../content/tamaden-1969/runtime/contactLine.ts";
import { RAIL_TOP_Y } from "../../../content/tamaden-1969/runtime/trackGeometry.ts";
import { elevationFor, routeX, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

// 大橋・三宿・三軒茶屋の歩道橋（data/world/ohashi-footbridge-1969.json・tamagawa-footbridges-1969.json）。
const readJson = async (url) => JSON.parse(await readFile(url, "utf8"));
const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const assetsOf = async (...names) => ({ assets: (await Promise.all(names.map((name) => readJson(new URL(`data/world/${name}.json`, contentDirectory))))).flatMap((doc) => doc.assets) });
const world = await assetsOf("ohashi-footbridge-1969", "tamagawa-footbridges-1969");
const roadside = await assetsOf("ohashi-roadside-1969", "tamagawa-roadside-1969");
const kerbs = await readJson(new URL("reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json", contentDirectory));
const heightAt = makeHeightSampler((await readJson(new URL("corridor-runtime-v1.json", publicDirectory))).heightGrid);

const track = [];
for (let d = 1300; d <= 3300; d += 0.25) track.push({ d, x: routeX(d), z: routeZ(d) });
const onRoute = (p) => {
  const near = track.reduce((best, q) => (Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(best.x - p.x, best.z - p.z) ? q : best));
  const ahead = { x: routeX(near.d + 0.5) - routeX(near.d - 0.5), z: routeZ(near.d + 0.5) - routeZ(near.d - 0.5) };
  const length = Math.hypot(ahead.x, ahead.z);
  return { d: near.d, lateral: ((p.x - near.x) * ahead.z - (p.z - near.z) * ahead.x) / length };
};
const kerbAt = (d) => {
  const [, left, right] = kerbs.stations.reduce((best, s) => (Math.abs(s[0] - d) < Math.abs(best[0] - d) ? s : best));
  return { left, right };
};
/** 階段の踏む所を、上から下まで local の点で。 */
const stairFootprint = (asset, side) => {
  const outward = Math.sign(side.endX);
  const run = (asset.girder.floorY - side.stair.footY) / side.stair.slope + side.stair.landingM;
  return [0, run].flatMap((r) => [side.endX, side.endX - outward * side.stair.widthM].map((x) => [x, side.stair.towards * (asset.widthM / 2 + r)]));
};

test("歩道橋の桁の下は、トロリ線より上にある", () => {
  for (const asset of world.assets) {
    const { d } = onRoute(asset.placement);
    assert.ok(asset.girder.underY > elevationFor(d) + RAIL_TOP_Y + CONTACT_WIRE_HEIGHT_M + 0.05, asset.id);
  }
});

test("歩道橋の脚と階段は、縁石の外の歩道に立ち、沿道の写真の棟に当たらない", () => {
  const rings = roadside.assets.map((asset) => ({ id: asset.id, ring: asset.footprint.map(([x, z]) => placeLocal(asset.placement, x, z)) }));
  const inside = (p, ring) => ring.reduce((hit, a, i) => {
    const b = ring[(i + ring.length - 1) % ring.length];
    return (a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x ? !hit : hit;
  }, false);
  for (const asset of world.assets) {
    for (const side of asset.sides) {
      const feet = [-1, 1].flatMap((s) => side.legFootX.map((x) => [x, (s * asset.widthM) / 2]));
      for (const [x, z] of [...feet, ...stairFootprint(asset, side)]) {
        const p = placeLocal(asset.placement, x, z);
        const { d, lateral } = onRoute(p);
        const { left, right } = kerbAt(d);
        assert.ok(lateral > left + 0.3 || lateral < -right - 0.3, `${asset.id}: (${x}, ${z}) が車道に入る（横 ${lateral.toFixed(1)} m）`);
        for (const { id, ring } of rings) assert.ok(!inside(p, ring), `${asset.id} が ${id} に当たる`);
      }
    }
  }
});

test("歩道橋の脚と階段の下は、描いた歩道の面に立つ（横の道の口に降りない）", async () => {
  const index = await readJson(new URL("historical/surface-index.json", publicDirectory));
  const footway = [];
  for (const { path } of index.tiles) {
    const { xz, tri } = decodeStreetSurfaceMesh((await readJson(new URL(`historical/${path}`, publicDirectory))).footway);
    for (let i = 0; i < tri.length; i += 3) footway.push([0, 1, 2].map((k) => ({ x: xz[2 * tri[i + k]], z: xz[2 * tri[i + k] + 1] })));
  }
  const onFootway = (p) => footway.some(([a, b, c]) => {
    const [u, v, w] = [[a, b], [b, c], [c, a]].map(([s, e]) => (e.x - s.x) * (p.z - s.z) - (e.z - s.z) * (p.x - s.x));
    return (u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0);
  });
  for (const asset of world.assets) {
    for (const side of asset.sides) {
      const feet = [-1, 1].flatMap((s) => side.legFootX.map((x) => [x, (s * asset.widthM) / 2]));
      for (const [x, z] of [...feet, ...stairFootprint(asset, side).slice(2)]) {
        const p = placeLocal(asset.placement, x, z);
        assert.ok(onFootway(p), `${asset.id}: (${x}, ${z.toFixed(1)}) が歩道の外（距離程 ${onRoute(p).d}）`);
      }
    }
  }
});

test("歩道橋を組むと、桁は書いた高さに架かり、脚と階段は地面に届く", () => {
  for (const asset of world.assets) {
    const root = new THREE.Group();
    const group = createFootbridge1969(root, asset);
    root.updateMatrixWorld(true);
    const frame = root.getObjectByName(`${asset.id}-frame`);
    // 面の向きが裏返っていれば、閉じた形の体積が負になる。
    const p = frame.geometry.attributes.position;
    let volume = 0;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < p.count; i += 3) volume += a.fromBufferAttribute(p, i).dot(b.fromBufferAttribute(p, i + 1).cross(c.fromBufferAttribute(p, i + 2))) / 6;
    assert.ok(volume > 0, asset.id);
    // 線路の真上から下ろした線が、書いた桁の下面に当たる。
    const o = placeLocal(asset.placement, 0, 0);
    const up = new THREE.Raycaster(new THREE.Vector3(o.x, asset.girder.underY - 3, o.z), new THREE.Vector3(0, 1, 0));
    assert.ok(Math.abs(up.intersectObject(frame)[0].point.y - asset.girder.underY) < 0.01, asset.id);
    for (const side of asset.sides) {
      const foot = placeLocal(asset.placement, (side.legFootX[0] + side.legFootX[1]) / 2, 0);
      assert.ok(side.footY < heightAt(foot.x, foot.z), `${asset.id} の脚が浮く`);
      const [[x0, z], [x1]] = stairFootprint(asset, side).slice(2);
      const end = placeLocal(asset.placement, (x0 + x1) / 2, z);
      assert.ok(Math.abs(side.stair.footY - heightAt(end.x, end.z)) < 0.25, `${asset.id} の階段の下が地面に合わない`);
    }
    assert.equal(group.name, asset.id);
    const geo = geoFromEnu(asset.placement.x, asset.placement.z);
    assert.ok(Math.abs(geo.latitudeDeg - asset.placement.geo.latitudeDeg) < 1e-7, asset.id);
  }
});
