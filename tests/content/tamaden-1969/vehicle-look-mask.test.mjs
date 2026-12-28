// 車内の画素の印（vehicleLookMask.ts）。ルックの彩度を車内だけ別にするために、場面の色の α に書く。
//
// 確かめたいのは：印が付くのは描かれる車内の部品だけで、外板・透ける部品・まとめた元の部品には付かないこと、
// 材質を共有する対向列車には付かないこと、透ける部品が下の画の α を残し、色の混ぜ方は変えないこと。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { addVehicleLookMask, keepLookMaskBehind } from "../../../content/tamaden-1969/runtime/vehicleLookMask.ts";
import { VEHICLE_SOURCE_LAYER } from "../../../content/tamaden-1969/runtime/vehicleRenderMerge.ts";
import { VIEW_ONLY_LAYER } from "../../../content/tamaden-1969/runtime/vehicleShadowPass.ts";

const part = (name, options = {}) => {
  const material = new THREE.MeshStandardMaterial(options);
  material.name = name;
  return new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), material);
};

test("描かれる車内の部品だけに印を付け、材質を共有する対向列車には付けない", () => {
  const train = new THREE.Group();
  const moquette = part("deha200-interior-seat-moquette");
  const partitionCap = part("deha200-cab-partition-cap");
  const doorInside = part("deha200-door-inside");
  const rackNet = part("deha200-interior-rack-net", { alphaTest: 0.5 });
  const body = part("deha200-body-exterior");
  body.layers.set(VIEW_ONLY_LAYER);
  const glass = part("deha200-side-glass", { transparent: true, opacity: 0.4 });
  const mergedSource = part("deha200-interior-ivory");
  mergedSource.layers.set(VEHICLE_SOURCE_LAYER);
  train.add(moquette, partitionCap, doorInside, rackNet, body, glass, mergedSource);
  const oncoming = train.clone();

  const interior = [moquette, partitionCap, doorInside, rackNet];
  assert.equal(addVehicleLookMask(train), interior.length);
  for (const mesh of interior) assert.equal(mesh.userData.lookMaskInterior, true, mesh.material.name);
  for (const mesh of [body, glass, mergedSource]) assert.equal(mesh.userData.lookMaskInterior, undefined, mesh.material.name);
  oncoming.traverse((mesh) => assert.equal(mesh.userData.lookMaskInterior, undefined));
});

test("透ける部品は下の画の α を残し、色はふつうの混ぜ方のまま", () => {
  const glass = part("deha200-side-glass", { transparent: true, opacity: 0.4 }).material;
  keepLookMaskBehind(glass);
  assert.deepEqual([glass.blendSrcAlpha, glass.blendDstAlpha], [THREE.ZeroFactor, THREE.OneFactor]);
  assert.deepEqual([glass.blending, glass.blendSrc, glass.blendDst], [THREE.CustomBlending, THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor]);
  // 掛け算で暗くする札（段の影など）は、色の混ぜ方が決めてあるので触らない。
  const shade = part("deha200-step-shade", { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor }).material;
  keepLookMaskBehind(shade);
  assert.deepEqual([shade.blendSrc, shade.blendDst], [THREE.DstColorFactor, THREE.ZeroFactor]);
});
