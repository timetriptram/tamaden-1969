// 奥行きのずらし（polygonOffset）だけが違う材質が、GPU の描き方（パイプライン）を使い回さないこと（pipelineKey.ts）。
//
// three の鍵の作りをそのまま使って確かめる。three が自分で鍵へ入れるようになったら、最初の確かめが落ちるので、足した分は消してよい。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { WebGPURenderer } from "three/webgpu";
import { installPolygonOffsetKey } from "../../../content/tamaden-1969/runtime/pipelineKey.ts";

function backend() {
  const { backend: made } = new WebGPURenderer({ canvas: { addEventListener() {}, removeEventListener() {}, style: {} } });
  made.utils = {
    getSampleCountRenderContext: () => 4, getCurrentColorSpace: () => "", getCurrentColorFormat: () => "rgba16float",
    getCurrentDepthStencilFormat: () => "depth24plus", getPrimitiveTopology: () => "triangle-list",
  };
  return made;
}
const keyWith = (made, options) => {
  const material = new THREE.MeshStandardMaterial(options);
  const object = new THREE.Mesh(new THREE.BoxGeometry(), material);
  return made.getRenderCacheKey({ object, material, context: {}, getGeometryCacheKey: () => "g", clippingContextCacheKey: "" });
};
const PAINT = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

test("ずらす材質とずらさない材質、ずらす量の違う材質で、鍵が違う", () => {
  const made = backend();
  assert.equal(keyWith(made, {}), keyWith(made, PAINT), "three が自分で見分けるようになった");
  installPolygonOffsetKey({ backend: made });
  const keys = [{}, PAINT, { ...PAINT, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }].map((options) => keyWith(made, options));
  assert.equal(new Set(keys).size, 3);
  assert.equal(keyWith(made, PAINT), keys[1]);
  assert.equal(keyWith(made, { color: 0xff0000 }), keys[0]);
});
