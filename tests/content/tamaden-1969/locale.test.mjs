import assert from "node:assert/strict";
import test from "node:test";

import { ABOUT_WORK } from "../../../content/tamaden-1969/runtime/aboutWork.ts";
import { localeForLanguages } from "../../../content/tamaden-1969/runtime/locale.ts";
import { loadSegments, loadingLabel } from "../../../content/tamaden-1969/runtime/loadingProgress.ts";

test("始めの言葉は、端末の言語の並びに日本語があれば日本語、無ければ英語", () => {
  assert.equal(localeForLanguages(["ja-JP", "en-US"]), "ja");
  assert.equal(localeForLanguages(["en-US", "ja"]), "ja");
  assert.equal(localeForLanguages(["en-GB"]), "en");
  assert.equal(localeForLanguages(["zh-TW", "en"]), "en");
  // 並びが取れないときは、server が描く言葉と同じ
  assert.equal(localeForLanguages([]), "ja");
});

test("英語でも、進み具合の名前と「この作品について」が同じ数だけ出る", () => {
  const ja = loadSegments(2, "ja");
  const en = loadSegments(2, "en");
  assert.deepEqual(en.map((segment) => [segment.id, segment.weight]), ja.map((segment) => [segment.id, segment.weight]));
  for (const segment of en) assert.match(segment.label, /^[\x20-\x7e]+$/);
  assert.equal(loadingLabel({ segment: null, within: 1 }, en, "en"), "Ready");
  assert.equal(ABOUT_WORK.en.lines.length, ABOUT_WORK.ja.lines.length);
});
