import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { compactVertices, installPaddedUpload } from "../../../content/tamaden-1969/runtime/compactVertices.ts";
import { keepArrays } from "../../../content/tamaden-1969/runtime/gpuOnlyGeometry.ts";

test("向き・色・写真の中の uv は16ビットになり、読む値はほぼ変わらない。位置は替えない", () => {
  const geometry = new THREE.TorusKnotGeometry(1, 0.3, 200, 24);
  const before = geometry.clone();
  const colours = Float32Array.from({ length: geometry.attributes.position.count * 4 }, (_, i) => ((i * 37) % 101) / 100);
  geometry.setAttribute("color", new THREE.BufferAttribute(colours.slice(), 4));
  compactVertices(geometry);
  const { position, normal, uv, color } = geometry.attributes;
  assert.ok(position.array instanceof Float32Array);
  assert.ok(normal.array instanceof Int16Array && normal.normalized);
  assert.ok(uv.array instanceof Uint16Array && uv.normalized);
  assert.ok(color.array instanceof Uint16Array && color.itemSize === 4);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    a.fromBufferAttribute(before.attributes.normal, i).normalize();
    b.fromBufferAttribute(normal, i).normalize();
    // 1/32767 の刻み。0.01 度は、陰の明るさ（8ビット）の1段よりずっと細かい。
    assert.ok(a.angleTo(b) < THREE.MathUtils.degToRad(0.01));
    // 2048 px の写真で 1/16 px。
    assert.ok(Math.abs(uv.getX(i) - before.attributes.uv.getX(i)) < 1 / 2048 / 16);
    assert.ok(Math.abs(color.getW(i) - colours[i * 4 + 3]) < 1 / 65535);
  }
});

test("くり返し貼る絵の uv と、1 を超える色は替えない（切り詰めると画が変わる）", () => {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.attributes.uv.setX(1, 3.5);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute([1, 1, 1, 1.4, 1, 1, 1, 1, 1, 1, 1, 1], 3));
  compactVertices(geometry);
  assert.equal(geometry.attributes.uv.getX(1), 3.5);
  assert.ok(geometry.attributes.color.array instanceof Float32Array);
});

test("棟ごとの値、書き換えると言っている配列、残す印の形は替えない", () => {
  const instanced = new THREE.BoxGeometry();
  instanced.setAttribute("color", new THREE.InstancedBufferAttribute(new Float32Array(6), 3));
  const dynamic = new THREE.BoxGeometry();
  dynamic.attributes.normal.setUsage(THREE.DynamicDrawUsage);
  const kept = new THREE.BoxGeometry();
  keepArrays(kept, "all");
  [instanced, dynamic, kept].forEach(compactVertices);
  assert.ok(instanced.attributes.color.array instanceof Float32Array);
  assert.ok(dynamic.attributes.normal.array instanceof Float32Array);
  assert.ok(kept.attributes.normal.array instanceof Float32Array);
});

test("3つ組を GPU へ送る近道は、three が送るのと同じ中身・同じ控えを残す", async () => {
  const { default: WebGPUAttributeUtils } = await import("three/src/renderers/webgpu/utils/WebGPUAttributeUtils.js");
  globalThis.GPUBufferUsage ??= { INDEX: 16, VERTEX: 32 };
  const send = (attribute, install) => {
    const records = new Map();
    const backend = {
      isWebGPUBackend: true,
      get: (key) => records.get(key) ?? records.set(key, {}).get(key),
      device: { createBuffer: ({ size, usage }) => { const bytes = new ArrayBuffer(size); return { bytes, usage, getMappedRange: () => bytes, unmap() {} }; } },
    };
    backend.attributeUtils = new WebGPUAttributeUtils(backend);
    if (install) installPaddedUpload({ backend });
    backend.attributeUtils.createAttribute(attribute, 32);
    const { buffer, ...rest } = backend.get(attribute);
    return { ...rest, usage: buffer.usage, bytes: [...new Uint8Array(buffer.bytes)] };
  };
  const cases = [
    new THREE.BufferAttribute(Int16Array.from({ length: 21 }, (_, i) => i * 997 - 9000), 3, true),
    new THREE.BufferAttribute(Uint16Array.from({ length: 15 }, (_, i) => i * 4111), 3, true),
    // 近道を通らない物も、今までどおり届く。
    new THREE.BufferAttribute(Uint16Array.from({ length: 12 }, (_, i) => i * 4111), 2, true),
    new THREE.BufferAttribute(Float32Array.from({ length: 12 }, (_, i) => i / 7), 3),
  ];
  for (const attribute of cases) assert.deepEqual(send(attribute.clone(), true), send(attribute.clone(), false));
});

test("番号表は、頂点の少ない形だけ 16 bit になり、指す頂点は変わらない。書き直す番号表は替えない", () => {
  const wideIndex = () => {
    const geometry = new THREE.TorusKnotGeometry(1, 0.3, 40, 8);
    return geometry.setIndex(new THREE.BufferAttribute(Uint32Array.from(geometry.index.array), 1));
  };
  const small = wideIndex();
  const before = [...small.index.array];
  const rewritten = wideIndex();
  keepArrays(rewritten, ["index"]);
  const many = new THREE.BufferGeometry();
  many.setAttribute("position", new THREE.BufferAttribute(new Float32Array(70000 * 3), 3));
  many.setIndex(new THREE.BufferAttribute(Uint32Array.of(0, 69999, 3), 1));
  [small, rewritten, many].forEach(compactVertices);
  assert.ok(small.index.array instanceof Uint16Array);
  assert.deepEqual([...small.index.array], before);
  assert.ok(rewritten.index.array instanceof Uint32Array && many.index.array instanceof Uint32Array);
});
