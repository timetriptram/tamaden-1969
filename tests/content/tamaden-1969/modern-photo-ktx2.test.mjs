import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

// ブラウザは LOD2 と高架の写真を JPEG ではなく、隣に置いた KTX2 で読む（compressedTextures.ts）。
// KTX2 は scripts/encode-ktx2-textures.mjs で JPEG から作る。

const DIRS = ["landmarks", "landmarks-far", "elevated"].map((name) => new URL(`../../../public/tamaden-1969/modern/${name}/`, import.meta.url));

function jpegSize(buffer) {
  let offset = 2;
  while (offset < buffer.length) {
    const marker = buffer.readUInt16BE(offset);
    const length = buffer.readUInt16BE(offset + 2);
    if (marker >= 0xffc0 && marker <= 0xffc3) return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
    offset += 2 + length;
  }
  throw new Error("SOF not found");
}

const KTX2_IDENTIFIER = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);

/** KTX2 の頭（KTX 2.0 仕様の 3.1 Header）。 */
function ktx2Header(buffer) {
  assert.ok(buffer.subarray(0, 12).equals(KTX2_IDENTIFIER), "KTX2 の識別子が無い");
  return {
    vkFormat: buffer.readUInt32LE(12),
    width: buffer.readUInt32LE(20),
    height: buffer.readUInt32LE(24),
    levelCount: buffer.readUInt32LE(40),
    supercompressionScheme: buffer.readUInt32LE(44),
  };
}

async function referencedPhotos(dir) {
  const names = (await readdir(dir)).filter((name) => name.endsWith(".json") && !/^(index|textures)/.test(name));
  const photos = new Set();
  for (const name of names) {
    const pkg = JSON.parse(await readFile(new URL(name, dir), "utf8"));
    for (const group of pkg.groups ?? []) if (group.texture) photos.add(group.texture);
  }
  return [...photos];
}

test("LOD2 と高架の写真には、同じ大きさで mipmap つきの ETC1S の KTX2 がある", async () => {
  let checked = 0;
  for (const dir of DIRS) {
    for (const photo of await referencedPhotos(dir)) {
      const ktx2Name = photo.replace(/\.jpe?g$/i, ".ktx2");
      const ktx2 = await readFile(new URL(ktx2Name, dir)).catch(() => null);
      assert.ok(ktx2, `${ktx2Name} が無い（encode-ktx2-textures.mjs を回す）`);
      const header = ktx2Header(ktx2);
      const jpeg = jpegSize(await readFile(new URL(photo, dir)));
      // atlas を作り直して大きさが変わったのに、KTX2 が古いまま。
      assert.deepEqual({ width: header.width, height: header.height }, jpeg, ktx2Name);
      // ETC1S は vkFormat を持たず（0）、BasisLZ（1）で詰めてある。UASTC だとファイルが約5倍になる。
      assert.equal(header.vkFormat, 0, ktx2Name);
      assert.equal(header.supercompressionScheme, 1, ktx2Name);
      // mipmap が無いと、遠くで写真がちらつく。
      assert.equal(header.levelCount, Math.floor(Math.log2(Math.max(jpeg.width, jpeg.height))) + 1, ktx2Name);
      checked += 1;
    }
  }
  assert.ok(checked > 0);
});
