// 画面に同梱する書体は、要る字だけを取り出してある（scripts/build-hud-fonts.py）。字が足りないと、そこだけ端末の
// 書体に化ける。配るので、OFL の本文も要る。
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { HUD_WIDEST } from "../../../content/tamaden-1969/runtime/hudWidest.ts";
import { STOPS } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

const fonts = JSON.parse(readFileSync("content/tamaden-1969/assets/fonts/hud-fonts.json", "utf8"));
const charsOf = (file) => new Set(fonts.find((font) => font.file === file).text);

test("駅名の書体に、どの停留場の字もそろっている", () => {
  const chars = charsOf("hud-stop-name.woff2");
  for (const stop of STOPS) for (const char of stop.name) assert.ok(chars.has(char), `${stop.name} の「${char}」が無い`);
});

test("数字の書体に、札の値の字がそろっている", () => {
  const chars = charsOf("hud-number.woff2");
  const { stopSection, ...values } = HUD_WIDEST;
  assert.ok(stopSection);
  for (const char of `${Object.values(values).join("")}0123456789+−.`) assert.ok(chars.has(char), `「${char}」が無い`);
});

test("同梱する書体ごとに、OFL の本文と著作権の表示が public/licenses/ にある", () => {
  const texts = readdirSync("public/licenses").map((name) => readFileSync(`public/licenses/${name}`, "utf8"));
  for (const { font, licence } of fonts) {
    const copyright = licence.match(/\((Copyright [^)]+)\)/)[1];
    assert.ok(texts.some((text) => text.includes(copyright) && text.includes("SIL OPEN FONT LICENSE Version 1.1")), font);
  }
});
