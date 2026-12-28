// 影マップに描く車両部品の絞り込み（vehicleShadowPass.ts）。
//
// 影は VSM なので、castShadow か receiveShadow の立った mesh は全部影マップへ
// 描かれる。外板に載る部品は車体の簡略形に任せ、簡略形の外へ出る
// 部品（屋根上・床下・台車）だけを残す。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import {
  BODY_MOUNTED_MARGIN_M,
  SHADOW_PROXY_LAYER,
  VIEW_ONLY_LAYER,
  bodyMountedShadowParts,
  splitVehicleShadowLayers,
} from "../../../content/tamaden-1969/runtime/vehicleShadowPass.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createTrain } = await loadRuntime("deha200Body.ts");

const material = new THREE.MeshStandardMaterial();
const box = (w, h, d, name, [x, y, z] = [0, 0, 0]) => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
};

/** 1両ぶん：簡略形は幅2.4 m・高さ2.6 m（y 0.6–3.2）・長さ12 m。 */
const carBody = () => {
  const unit = new THREE.Group();
  const body = new THREE.Group();
  body.name = "body";
  body.position.set(5, 0.2, -3);
  body.rotation.y = 0.4;
  unit.add(body);
  const proxy = box(2.4, 2.6, 12, "proxy", [0, 1.9, 0]);
  proxy.userData.shadowProxy = true;
  proxy.visible = false;
  body.add(proxy);
  const shell = box(2.4, 2.6, 12, "shell", [0, 1.9, 0]);
  shell.userData.shadowFullDetail = true;
  body.add(shell);
  return { unit, body };
};

test("外板に載る部品は簡略形に任せ、外へ出る部品は残す", () => {
  const { unit, body } = carBody();
  const frame = box(0.05, 0.9, 1.1, "window-frame", [1.2 + 0.02, 2.2, 2]);
  const glass = box(0.01, 0.8, 1.0, "side-glass", [1.18, 2.2, 2]);
  const roofVent = box(0.6, 0.3, 0.8, "roof-ventilator", [0, 3.3, 0]);
  const underfloor = box(1.2, 0.5, 2, "underfloor-equipment", [0, 0.4, 1]);
  const headlight = box(0.25, 0.25, 0.3, "headlight", [0, 2.5, 6.2]);
  const interior = box(0.5, 0.5, 0.5, "seat", [0, 1, 0]);
  interior.castShadow = false;
  interior.receiveShadow = false;
  body.add(frame, glass, roofVent, underfloor, headlight, interior);
  const bogie = box(2, 0.8, 2.5, "bogie", [0, 0.4, 0]);
  unit.add(bogie);

  const names = bodyMountedShadowParts(unit).map((mesh) => mesh.name).sort();
  assert.deepEqual(names, ["side-glass", "window-frame"]);
});

test("余裕を超えて外へ出る部品は残す", () => {
  const { unit, body } = carBody();
  const inside = box(0.1, 0.5, 0.5, "inside-margin", [1.2 + BODY_MOUNTED_MARGIN_M - 0.06, 2, 0]);
  const outside = box(0.1, 0.5, 0.5, "beyond-margin", [1.2 + BODY_MOUNTED_MARGIN_M + 0.01, 2, 0]);
  body.add(inside, outside);
  assert.deepEqual(bodyMountedShadowParts(unit).map((mesh) => mesh.name), ["inside-margin"]);
});

test("子に mesh を持つ部品は隠さない（子が外へ出ていても一緒に消えるので）", () => {
  const { unit, body } = carBody();
  const mount = box(0.1, 0.3, 0.3, "lamp-mount", [1.2, 2.8, 0]);
  mount.add(box(0.2, 0.6, 0.2, "lamp-on-pole", [0, 0.8, 0]));
  body.add(mount);
  assert.deepEqual(bodyMountedShadowParts(unit), []);
});

test("簡略形そのものと、もう入れ替えている外板は含めない", () => {
  const { unit } = carBody();
  assert.deepEqual(bodyMountedShadowParts(unit), []);
});

const triangles = (mesh) => (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute("position").count) / 3;

test("組んだ編成は両車体に簡略形を持ち、ふだんは隠れ、外板の約1/4の三角形で描く", () => {
  const train = createTrain(1);
  const proxies = [];
  const shells = [];
  train.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object.userData.shadowProxy) proxies.push(object);
    else if (object.userData.shadowFullDetail) shells.push(object);
  });
  assert.equal(proxies.length, 2);
  for (const proxy of proxies) {
    assert.equal(proxy.visible, false, `${proxy.name} が本描画に出ている`);
    // 簡略形（vehicle-body-shadow-proxy-N）は外板（vehicle-body-N）と同じ所に重なる。
    const shell = shells.find((mesh) => mesh.name === proxy.name.replace("-shadow-proxy", ""));
    assert.ok(shell, `${proxy.name} と同じ車体の外板が無い`);
    assert.ok(shell.parent === proxy.parent && shell.position.equals(proxy.position), `${proxy.name} が外板と重ならない`);
    // 周方向の分割が 48 と 192（2026-11-02 の実測で 17,088 と 70,675 三角形）。
    assert.ok(triangles(proxy) * 3 < triangles(shell), `簡略形 ${triangles(proxy)}・外板 ${triangles(shell)} 三角形`);
  }
});

test("影のカメラは簡略形の複製だけを、描くカメラは外板を見る", () => {
  const train = createTrain(1);
  bodyMountedShadowParts(train).forEach((mesh) => { mesh.userData.shadowFullDetail = true; });
  const otherTrain = train.clone();
  const shadowCamera = new THREE.OrthographicCamera();
  const viewCamera = new THREE.PerspectiveCamera();
  viewCamera.layers.enable(VIEW_ONLY_LAYER);
  splitVehicleShadowLayers([train, otherTrain], shadowCamera);

  for (const root of [train, otherTrain]) {
    const proxies = [];
    const twins = [];
    const fullDetail = [];
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      if (object.userData.shadowProxy) proxies.push(object);
      else if (object.userData.partClass === "shadow-caster") twins.push(object);
      if (object.userData.shadowFullDetail) object.traverse((child) => { if (child instanceof THREE.Mesh) fullDetail.push(child); });
    });
    assert.equal(twins.length, proxies.length);
    for (const proxy of proxies) {
      const twin = twins.find((candidate) => candidate.parent === proxy.parent);
      assert.ok(twin, `${proxy.name} の複製が同じ車体に無い`);
      assert.equal(twin.geometry, proxy.geometry);
      assert.ok(twin.position.equals(proxy.position) && twin.quaternion.equals(proxy.quaternion));
      assert.equal(twin.castShadow, true);
      assert.equal(twin.layers.mask, 1 << SHADOW_PROXY_LAYER, "複製が影のカメラの層のほかにもいる");
      assert.equal(proxy.castShadow, false, "簡略形そのものが影を落とす（対向列車の LOD が本描画に出すもの）");
      assert.equal(shadowCamera.layers.test(twin.layers), true);
      assert.equal(viewCamera.layers.test(twin.layers), false, "複製が本描画に出る");
    }
    assert.ok(fullDetail.length > 2, "外板・内張り・外板に載る部品が見つからない");
    for (const mesh of fullDetail) {
      assert.equal(shadowCamera.layers.test(mesh.layers), false, `${mesh.name} が影マップに入る`);
      assert.equal(viewCamera.layers.test(mesh.layers), true, `${mesh.name} が本描画に出ない`);
    }
  }
});

test("影を受けるだけの印を付けた物は、揃え直しでも影を落とさない", async () => {
  const { syncShadowCasters } = await loadRuntime("renderPipeline.ts");
  const { receiveShadowOnly } = await loadRuntime("shadowReceiverOnly.ts");
  const scene = new THREE.Scene();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial());
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  receiveShadowOnly(ground);
  wall.receiveShadow = true;
  scene.add(ground, wall);
  syncShadowCasters(scene);
  assert.equal(ground.castShadow, false);
  assert.equal(ground.receiveShadow, true);
  assert.equal(wall.castShadow, true);
});
