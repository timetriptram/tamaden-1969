import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { cornerShopFrame, cornerShopParts } from "../../../content/tamaden-1969/runtime/dogenzakaCornerShop.ts";
import { makeHeightSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { elevationFor, routeX, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

// 道玄坂上の出口の南東の角の洋菓子店（東急フォトミュージアム 品番02088001900）。
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const shop = await readJson("../../../content/tamaden-1969/data/world/dogenzaka-corner-shop-1968.json");
const pkg = await readJson("../../../public/tamaden-1969/buildings-runtime-v1.json");
const heightAt = makeHeightSampler((await readJson("../../../public/tamaden-1969/corridor-runtime-v1.json")).heightGrid);

const footprint = (() => {
  const s = shop.boxes.flatMap((b) => b.s), out = shop.boxes.flatMap((b) => b.out);
  const frame = cornerShopFrame(shop.front);
  return { frame, s: [Math.min(...s), Math.max(...s)], out: [Math.min(...out), Math.max(...out)] };
})();

test("角の洋菓子店の表は、交差点（線路の側）を向く", () => {
  const outward = new THREE.Vector3(0, 0, 1).transformDirection(footprint.frame);
  const centre = new THREE.Vector3(4.5, 0, 0).applyMatrix4(footprint.frame);
  const toTrack = new THREE.Vector3(routeX(432) - centre.x, 0, routeZ(432) - centre.z);
  assert.ok(outward.dot(toTrack) > 0);
});

test("角の洋菓子店と擁壁は、地面に浮かない", () => {
  const bottom = Math.max(...shop.boxes.filter((b) => b.y[0] < 32).map((b) => b.y[0]));
  for (const [x, z] of shop.body.plan) assert.ok(shop.body.y[0] < heightAt(x, z), `(${x}, ${z})`);
  for (const s of footprint.s) for (const out of footprint.out) {
    const p = new THREE.Vector3(s, 0, out).applyMatrix4(footprint.frame);
    assert.ok(bottom < heightAt(p.x, p.z), `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`);
  }
  for (const [x, z, top] of shop.retainingWall.points) {
    assert.ok(shop.retainingWall.baseM < heightAt(x, z) && top > heightAt(x, z), `擁壁 (${x}, ${z})`);
  }
});

// 監査（clearanceAudit.ts）の包絡の半幅。2線の両方の電車が通る幅に余裕を足した値。
const CLEARANCE_HALF_WIDTH_M = 2.95;

test("角の洋菓子店・擁壁・法面は、電車の通る範囲に入らない", () => {
  for (const { geometry, name } of cornerShopParts(shop)) {
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i += 1) {
      assert.ok(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i)), name);
      for (let d = 395; d <= 460; d += 1) {
        if (p.getY(i) < elevationFor(d)) continue;
        assert.ok(Math.hypot(p.getX(i) - routeX(d), p.getZ(i) - routeZ(d)) > CLEARANCE_HALF_WIDTH_M, `${name} が route ${d} m の線路に近い`);
      }
    }
  }
});

test("角の洋菓子店の中に、出荷パッケージの建物の中心が無い", () => {
  const plan = shop.body.plan;
  for (const row of pkg.buildings) {
    const [x, z] = [row[0] / 100, row[1] / 100];
    const side = plan.map(([ax, az], i) => { const [bx, bz] = plan[(i + 1) % plan.length]; return Math.sign((bx - ax) * (z - az) - (bz - az) * (x - ax)); });
    assert.ok(!side.every((v) => v === side[0]), `(${x}, ${z})`);
  }
});

test("掘割の南の法面は、線路から離れる向きに傾き、線路の側を向く", () => {
  const { top, foot, topM, footM, colorHex } = shop.southBank;
  const nearest = ([x, z]) => {
    let best = Infinity;
    for (let d = 330; d <= 430; d += 0.5) best = Math.min(best, Math.hypot(x - routeX(d), z - routeZ(d)));
    return best;
  };
  top.forEach((p, i) => {
    assert.ok(nearest(p) > nearest(foot[i]));
    assert.ok(footM < heightAt(...foot[i]) && topM > heightAt(...p), `(${p})`);
  });
  const { geometry } = cornerShopParts(shop).find((part) => part.colorHex === colorHex && !part.glass);
  const n = geometry.getAttribute("normal"), mid = Math.floor(top.length / 2);
  const toTrack = [foot[mid][0] - top[mid][0], foot[mid][1] - top[mid][1]];
  // 最初の面が、線路の側の傾いた面。
  assert.ok(n.getX(0) * toTrack[0] + n.getZ(0) * toTrack[1] > 0 && n.getY(0) > 0);
});

test("店先の左下の角は、写真で読んだ画素に重なる", () => {
  // 写真 品番02088001900 の撮影位置と、読んだ画素。
  const v = { eye: [-379.793, 35, 146.003], yaw: 1.2015, pitch: -0.0051, roll: 0.0125, f: 1222.72, c: [341.5, 230] };
  const project = ([x, y, z]) => {
    const f = [Math.sin(v.yaw) * Math.cos(v.pitch), Math.sin(v.pitch), -Math.cos(v.yaw) * Math.cos(v.pitch)];
    const r = [Math.cos(v.yaw), 0, Math.sin(v.yaw)];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const d = [x - v.eye[0], y - v.eye[1], z - v.eye[2]];
    const dot = (a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2];
    const [a, b] = [dot(r) / dot(f), dot(u) / dot(f)];
    return [v.c[0] + v.f * (a * Math.cos(v.roll) - b * Math.sin(v.roll)), v.c[1] - v.f * (a * Math.sin(v.roll) + b * Math.cos(v.roll))];
  };
  // ガラスの左下の角（腰壁の上端、out 0.05）。
  const p = new THREE.Vector3(0.62, 33.92, 0.05).applyMatrix4(footprint.frame);
  const [px, py] = project([p.x, p.y, p.z]);
  assert.ok(Math.hypot(px - 588, py - 249) < 3, `(${px.toFixed(1)}, ${py.toFixed(1)})`);
});
