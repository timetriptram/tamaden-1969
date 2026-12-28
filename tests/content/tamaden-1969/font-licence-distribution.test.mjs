// 字の輪郭（assets/fonts/*-glyphs-*.json）は JS に入って配られる。OFL 1.1 は、書体を
// 配るときに著作権の表示と OFL の本文を付けることを求めるので、配る物（public/licenses/）に
// その書体の本文がそろっていることを確かめる。字の輪郭の JSON を足したのに本文を
// 足し忘れると落ちる。
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const fontsDir = "content/tamaden-1969/assets/fonts";
const licencesDir = "public/licenses";

test("配る字の輪郭ごとに、OFL の本文と著作権の表示が public/licenses/ にある", () => {
  const licenceTexts = readdirSync(licencesDir)
    .filter((name) => name.endsWith(".txt"))
    .map((name) => readFileSync(join(licencesDir, name), "utf8"));
  const glyphFiles = readdirSync(fontsDir).filter((name) => /-glyphs-.*\.json$/.test(name));
  assert.ok(glyphFiles.length > 0);
  for (const name of glyphFiles) {
    const { font, licence } = JSON.parse(readFileSync(join(fontsDir, name), "utf8"));
    const copyright = licence.match(/\((Copyright [^)]+)\)/)?.[1];
    assert.ok(licence.startsWith("SIL Open Font License 1.1") && copyright, `${name}: licence の書き方が想定と違う（${licence}）`);
    const text = licenceTexts.find((body) => body.includes(copyright));
    assert.ok(text, `${font}: 「${copyright}」を含む本文が ${licencesDir} に無い`);
    assert.ok(text.includes("SIL OPEN FONT LICENSE Version 1.1"), `${font}: 本文が OFL 1.1 ではない`);
  }
});
