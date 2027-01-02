import assert from "node:assert/strict";
import test from "node:test";
import { hasBakedTexture, preloadBakedTextures } from "../../../content/tamaden-1969/runtime/bakedTextures.ts";

test("焼いたテクスチャが1度届かなくても、読み直して使う", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ textures: { asphalt: { file: "asphalt.ktx2" } } })));
  let asked = 0;
  await preloadBakedTextures(async () => {
    asked += 1;
    if (asked === 1) throw new Error("スリープをまたいで返らなかった");
    return {};
  });
  assert.equal(asked, 2);
  assert.equal(hasBakedTexture("asphalt"), true);
});
