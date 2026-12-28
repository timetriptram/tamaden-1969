import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { discardGeometry, freeArray, freeIfSole, markSoleArrays } from "../../../content/tamaden-1969/runtime/arrayMemory.ts";
import { compactVertices } from "../../../content/tamaden-1969/runtime/compactVertices.ts";
import { installArrayRelease, releaseArraysAfterUpload } from "../../../content/tamaden-1969/runtime/gpuOnlyGeometry.ts";
import { loadRuntime } from "./runtimeModule.mjs";

const { mergeStaticVehicleParts } = await loadRuntime("vehicleRenderMerge.ts");

const sphere = () => new THREE.SphereGeometry(1, 64, 48);
const upload = (geometry) => {
  const renderer = { _attributes: { update() {} } };
  installArrayRelease(renderer);
  for (const attribute of [...Object.values(geometry.attributes), geometry.index]) renderer._attributes.update(attribute, 1);
};

test("ほかに持ち主のいない配列は、GPU へ送った所でメモリを返す。印の無い配列は、よそで読めるまま", () => {
  for (const marked of [true, false]) {
    const geometry = sphere();
    if (marked) markSoleArrays(geometry);
    const held = [geometry.attributes.position.array, geometry.attributes.normal.array, geometry.index.array];
    const count = geometry.attributes.position.count;
    compactVertices(geometry);
    releaseArraysAfterUpload(geometry);
    upload(geometry);
    for (const array of held) assert.equal(array.byteLength === 0, marked);
    // 描く数は、配列と別に残る。
    assert.equal(geometry.attributes.position.count, count);
    assert.equal(geometry.attributes.position.array.length, 0);
  }
});

test("一部だけを見ている配列と、印の付いていない配列は返さない", () => {
  const whole = new Float32Array(100_000);
  freeArray(whole.subarray(10, 90_000));
  freeIfSole(whole);
  assert.equal(whole.length, 100_000);
});

test("transfer の無いブラウザでは、何もしない", () => {
  const { transfer } = ArrayBuffer.prototype;
  delete ArrayBuffer.prototype.transfer;
  try {
    const array = new Float32Array(100_000);
    freeArray(array);
    assert.equal(array.length, 100_000);
  } finally {
    Object.defineProperty(ArrayBuffer.prototype, "transfer", { value: transfer, writable: true, configurable: true });
  }
});

test("まとめても、元の部品の頂点は残り、まとめた物は同じ所に描ける", () => {
  const body = new THREE.Group();
  const material = new THREE.MeshStandardMaterial();
  const parts = [0, 3].map((x) => {
    const mesh = new THREE.Mesh(sphere(), material);
    mesh.position.x = x;
    mesh.userData.partClass = "vehicle-part";
    body.add(mesh);
    return mesh;
  });
  const { merged } = mergeStaticVehicleParts([body]);
  assert.equal(merged.length, 1);
  for (const { geometry } of parts) assert.ok(geometry.attributes.position.array.length > 0);
  const box = new THREE.Box3().setFromBufferAttribute(merged[0].geometry.attributes.position);
  assert.ok(Math.abs(box.min.x + 1) < 1e-3 && Math.abs(box.max.x - 4) < 1e-3);
  discardGeometry(merged[0].geometry);
});
