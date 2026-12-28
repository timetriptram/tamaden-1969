import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

// canvas の大きいテクスチャは、scripts/bake-canvas-textures.mjs で KTX2 に焼いて
// public/tamaden-1969/baked/ に置く。アプリは起動のときに目録の物を全部読む（bakedTextures.ts）。

const BAKED = new URL("../../../public/tamaden-1969/baked/", import.meta.url);
const KTX2_IDENTIFIER = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);

const manifest = JSON.parse(await readFile(new URL("manifest.json", BAKED), "utf8"));

test("焼いたテクスチャの目録と、置いてある KTX2 が一致する", async () => {
  const files = (await readdir(BAKED)).filter((name) => name.endsWith(".ktx2")).sort();
  // 目録に無い KTX2 は誰も読まないのに配られ、目録にあって無い物は起動を止める。
  assert.deepEqual(Object.values(manifest.textures).map(({ file }) => file).sort(), files);
});

test("焼いた KTX2 は mipmap を全段持つ", async () => {
  for (const [id, { file }] of Object.entries(manifest.textures)) {
    const buffer = await readFile(new URL(file, BAKED));
    assert.ok(buffer.subarray(0, 12).equals(KTX2_IDENTIFIER), `${file} は KTX2 でない`);
    const width = buffer.readUInt32LE(20);
    const height = buffer.readUInt32LE(24);
    const levelCount = buffer.readUInt32LE(40);
    // canvas のテクスチャは three が mipmap を作っていた。無いと遠くの壁や路面がちらつく。
    assert.equal(levelCount, Math.floor(Math.log2(Math.max(width, height))) + 1, id);
  }
});

test("焼いた物は初回の転送量の勘定に入っている", async () => {
  const budget = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/performance/basic-performance-budget.json", import.meta.url), "utf8"));
  // 起動はどの版でも焼いた物を全部読むので、どの版の起点にも入れる。
  const files = ["baked/manifest.json", ...Object.values(manifest.textures).map(({ file }) => `baked/${file}`)];
  for (const [id, edition] of Object.entries(budget.transferBudget.editions)) {
    for (const file of files) assert.ok(file in edition.packageBaselinesGzipBytes, `${id} の起点に ${file} が無い`);
  }
});
