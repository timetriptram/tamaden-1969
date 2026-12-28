import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const LANDMARKS = new URL("../../../public/tamaden-1969/modern/landmarks/", import.meta.url);

/** JPEG の SOF から幅と高さを読む。 */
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

const names = (await readdir(LANDMARKS)).filter((name) => name.endsWith(".json") && !/^(index|textures)/.test(name));
const packages = await Promise.all(names.map(async (name) => JSON.parse(await readFile(new URL(name, LANDMARKS), "utf8"))));

test("LOD2の棟はテクスチャを棟ごとのatlasにまとめ、UVの刻みを宣言する", () => {
  // 1枚ずつだと717棟で1,826枚、そのまま draw call とリクエストの数だった。
  for (const pkg of packages) {
    const textured = pkg.groups.filter((group) => group.texture);
    assert.ok(textured.length <= 3, `${pkg.landmarkId}: atlas ${textured.length}枚`);
    for (const group of textured) assert.match(group.texture, new RegExp(`^${pkg.landmarkId}-atlas-\\d+\\.jpg$`));
    if (textured.length) {
      assert.equal(pkg.quantisation.atlas, "atlas-v1");
      // atlasは最大4096 px。1/4096では1画素ずれるので細かくする。
      assert.equal(pkg.quantisation.uv, "1/65536");
      for (const group of textured) for (const value of group.uvs) assert.ok(value >= 0 && value <= 65536);
    }
  }
});

test("atlasは1辺4096 px以下で、ETC1S/BCに載る4の倍数", async () => {
  // iOS SafariのWebGLは4096 pxを超えるテクスチャを作れない（8192 pxの1枚が載っていた）。
  const textures = new Set(packages.flatMap((pkg) => pkg.groups.filter((group) => group.texture).map((group) => group.texture)));
  for (const name of textures) {
    const { width, height } = jpegSize(await readFile(new URL(name, LANDMARKS)));
    assert.ok(width <= 4096 && height <= 4096, `${name}: ${width}x${height}`);
    assert.equal(width % 4, 0, name);
    assert.equal(height % 4, 0, name);
  }
});

test("目録とindexはatlasの枚数・容量と一致する", async () => {
  for (const [indexName, manifestName] of [["index.json", "textures.json"], ["index-all.json", "textures-all.json"], ["index-station.json", "textures-station.json"]]) {
    const index = JSON.parse(await readFile(new URL(indexName, LANDMARKS), "utf8"));
    const manifest = JSON.parse(await readFile(new URL(manifestName, LANDMARKS), "utf8"));
    const byId = new Map(manifest.landmarks.map((entry) => [entry.id, entry]));
    for (const entry of index.landmarks) {
      const shipped = byId.get(entry.id);
      const pkg = packages.find((p) => p.landmarkId === entry.id);
      assert.deepEqual(shipped.textures.map((t) => t.name), pkg.groups.filter((g) => g.texture).map((g) => g.texture));
      assert.equal(entry.textureCount, shipped.textures.length);
    }
    assert.equal(index.measured.textureCount, index.landmarks.reduce((sum, entry) => sum + entry.textureCount, 0));
  }
});
