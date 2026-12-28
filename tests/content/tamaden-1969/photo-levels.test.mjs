// スマホで写真の細かい段を捨てる所（compressedTextures.ts）。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { loadRuntime } from "./runtimeModule.mjs";

const { dropPhotoLevels } = await loadRuntime("compressedTextures.ts");

/** 全部の段を持つ、圧縮した写真。 */
function photo(width, height) {
  const mipmaps = [];
  for (let [w, h] = [width, height]; ; [w, h] = [Math.max(1, w >> 1), Math.max(1, h >> 1)]) {
    mipmaps.push({ data: new Uint8Array(Math.ceil(w / 4) * Math.ceil(h / 4) * 8), width: w, height: h });
    if (w === 1 && h === 1) break;
  }
  return new THREE.CompressedTexture(mipmaps, width, height, THREE.RGB_ETC2_Format);
}
const sizeOf = (texture) => [texture.image.width, texture.image.height, texture.mipmaps[0].width, texture.mipmaps[0].height];

test("大きい写真だけを、決めた段数まで半分にしていく", () => {
  for (const [from, levels, to] of [[[2048, 2048], 2, [512, 512]], [[2048, 1024], 1, [1024, 512]], [[1024, 512], 2, [512, 256]], [[512, 512], 2, [512, 512]], [[2048, 2048], 0, [2048, 2048]]]) {
    const texture = photo(...from);
    const smallest = texture.mipmaps.at(-1);
    dropPhotoLevels(texture, levels);
    assert.deepEqual(sizeOf(texture), [...to, ...to]);
    assert.equal(texture.mipmaps.at(-1), smallest);
  }
});

test("圧縮の升（4×4）に合わない段は、いちばん上に置かない", () => {
  const texture = photo(1032, 1028);
  dropPhotoLevels(texture, 2);
  assert.deepEqual(sizeOf(texture), [1032, 1028, 1032, 1028]);
});

test("GPU へ送り終えて中身の無い写真には、触らない", () => {
  const texture = photo(2048, 2048);
  texture.mipmaps = [];
  dropPhotoLevels(texture, 2);
  assert.equal(texture.image.width, 2048);
});
