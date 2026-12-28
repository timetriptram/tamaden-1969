import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import {
  OTHER_TRAIN_LOD_HYSTERESIS,
  OTHER_TRAIN_LOD_MIN_PX,
  applyOtherTrainLod,
  createOtherTrainLodRig,
  otherTrainLodLevel,
  projectedLengthPx,
} from "../../../content/tamaden-1969/runtime/otherTrainLod.ts";

test("画面上の長さは距離に反比例し、画面の高さに比例する", () => {
  const near = projectedLengthPx(13, 50, 48, 900);
  assert.ok(Math.abs(projectedLengthPx(13, 100, 48, 900) - near / 2) < 1e-9);
  assert.ok(Math.abs(projectedLengthPx(13, 50, 48, 450) - near / 2) < 1e-9);
});

test("段階は画素の下限で切り替わり、粗くするときだけ余裕を持つ", () => {
  assert.equal(otherTrainLodLevel(OTHER_TRAIN_LOD_MIN_PX.full), "full");
  assert.equal(otherTrainLodLevel(OTHER_TRAIN_LOD_MIN_PX.full - 1), "exterior");
  assert.equal(otherTrainLodLevel(OTHER_TRAIN_LOD_MIN_PX.shell - 1), "proxy");
  // 下限をわずかに割っただけでは粗くならない。
  assert.equal(otherTrainLodLevel(OTHER_TRAIN_LOD_MIN_PX.full - 1, "full"), "full");
  const wellBelow = OTHER_TRAIN_LOD_MIN_PX.full / (1 + OTHER_TRAIN_LOD_HYSTERESIS) - 1;
  assert.equal(otherTrainLodLevel(wellBelow, "full"), "exterior");
  // 細かくするほうはすぐ。
  assert.equal(otherTrainLodLevel(OTHER_TRAIN_LOD_MIN_PX.full, "proxy"), "full");
});

function unitFixture() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  const bogie = new THREE.Group();
  root.add(body, bogie);
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshBasicMaterial();
  const mesh = (partClass, extra = {}) => {
    const m = new THREE.Mesh(geometry, material);
    m.userData = { partClass, ...extra };
    body.add(m);
    return m;
  };
  const shell = mesh("vehicle-exterior", { shadowFullDetail: true });
  const seat = mesh("vehicle-interior");
  const frames = mesh("vehicle-merged-render", { shadowFullDetail: true });
  const roof = mesh("vehicle-merged-render");
  const source = mesh("vehicle-part");
  source.layers.set(1);
  const lamp = mesh("vehicle-part");
  lamp.visible = false;
  const proxy = mesh("shadow-proxy", { shadowProxy: true });
  proxy.visible = false;
  return { root, body, bogie, shell, seat, frames, roof, source, lamp, proxy };
}

test("段階ごとに隠す部品", () => {
  const u = unitFixture();
  const rig = createOtherTrainLodRig(u.root, [u.body], [u.bogie]);
  applyOtherTrainLod(rig, "exterior");
  assert.deepEqual([u.seat.visible, u.frames.visible, u.shell.visible, u.proxy.visible], [false, true, true, false]);
  applyOtherTrainLod(rig, "shell");
  assert.deepEqual([u.frames.visible, u.roof.visible, u.shell.visible, u.bogie.visible], [false, true, true, true]);
  applyOtherTrainLod(rig, "proxy");
  assert.deepEqual([u.shell.visible, u.roof.visible, u.bogie.visible, u.proxy.visible], [false, false, false, true]);
  applyOtherTrainLod(rig, "full");
  assert.deepEqual([u.seat.visible, u.frames.visible, u.shell.visible, u.bogie.visible, u.proxy.visible], [true, true, true, true, false]);
  // 描いていない部品（まとめた元・消灯中）は触らない。
  assert.equal(u.lamp.visible, false);
  assert.equal(u.source.layers.isEnabled(0), false);
});

test("対向列車からは運転台の機器を除き、内張りを簡略形の裏面に替える", async () => {
  const { stripOtherTrainUnit, OTHER_TRAIN_HIDDEN_INTERIOR_MATERIALS } = await import("../../../content/tamaden-1969/runtime/otherTrainLod.ts");
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const named = (name) => Object.assign(new THREE.MeshStandardMaterial(), { name });
  const big = new THREE.SphereGeometry(1, 64, 32);
  const small = new THREE.BoxGeometry();
  const liner = new THREE.Mesh(big, named("deha200-interior-liner-provisional"));
  liner.name = "vehicle-interior-liner-1";
  liner.userData = { partClass: "vehicle-interior", shadowFullDetail: true };
  const proxy = new THREE.Mesh(small, named("deha200-body-exterior"));
  proxy.userData = { shadowProxy: true };
  proxy.position.set(0, 0, 3);
  const valve = new THREE.Mesh(small, named("deha200-interior-brass"));
  const seats = new THREE.Mesh(small, named("deha200-interior-seat-moquette"));
  body.add(liner, proxy, valve, seats);
  assert.ok(OTHER_TRAIN_HIDDEN_INTERIOR_MATERIALS.has("deha200-interior-brass"));
  const result = stripOtherTrainUnit(root, [body]);
  assert.equal(result.removedMeshes, 2);
  assert.equal(valve.parent, null);
  assert.equal(liner.parent, null);
  assert.equal(seats.parent, body);
  const light = body.children.find((child) => child.userData.lightLiner);
  assert.equal(light.geometry, proxy.geometry);
  assert.equal(light.material, liner.material);
  assert.equal(light.position.z, 3);
  assert.equal(light.userData.shadowFullDetail, undefined);
  assert.equal(light.castShadow || light.receiveShadow, false);
});

test("対向列車の車体は、隠れる段階と材質が同じ部品ごとに1つへまとまり、段階の切り替えはそのまま効く", async () => {
  const { mergeOtherTrainBodies } = await import("../../../content/tamaden-1969/runtime/otherTrainLod.ts");
  const u = unitFixture();
  const extraSeat = new THREE.Mesh(u.seat.geometry, u.seat.material);
  extraSeat.userData = { partClass: "vehicle-interior" };
  extraSeat.position.set(2, 0, 0);
  const nested = new THREE.Group();
  nested.position.set(0, 0, 5);
  nested.add(extraSeat);
  u.body.add(nested);
  const merged = mergeOtherTrainBodies([u.body]);
  // 座席2つ → 1つ。外板と小物は同じ材質でも隠れる段階が違うのでまとまらない。
  assert.ok(merged.after < merged.before);
  const seats = u.body.children.filter((child) => child.userData.partClass === "vehicle-interior");
  assert.equal(seats.length, 1);
  assert.equal(seats[0].userData.mergedPartCount, 2);
  // 入れ子の置き方は焼き込まれる（x=2, z=5 の箱が入っている）。
  seats[0].geometry.computeBoundingBox();
  assert.ok(Math.abs(seats[0].geometry.boundingBox.max.z - 5.5) < 1e-6);
  const rig = createOtherTrainLodRig(u.root, [u.body], [u.bogie]);
  applyOtherTrainLod(rig, "exterior");
  assert.equal(seats[0].visible, false);
  assert.equal(u.lamp.parent, u.body, "隠れている部品はまとめない");
});

test("遠い対向列車は100 mかけて薄くなり、600 mより先は描かない", async () => {
  const { otherTrainFarOpacity, OTHER_TRAIN_CUTOFF_M, OTHER_TRAIN_FADE_M } = await import("../../../content/tamaden-1969/runtime/otherTrainLod.ts");
  assert.equal(otherTrainFarOpacity(OTHER_TRAIN_CUTOFF_M - OTHER_TRAIN_FADE_M), 1);
  assert.equal(otherTrainFarOpacity(OTHER_TRAIN_CUTOFF_M - OTHER_TRAIN_FADE_M / 2), 0.5);
  assert.equal(otherTrainFarOpacity(OTHER_TRAIN_CUTOFF_M), 0);
});
