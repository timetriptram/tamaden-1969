import assert from "node:assert/strict";
import test from "node:test";
import { warmsOffscreen, warmsShadersOnly } from "../../../content/tamaden-1969/runtime/startupWarm.ts";

test("視野の外まで先に描いておくのは、メモリに余りのある「最高画質」だけ", () => {
  assert.equal(warmsOffscreen("pc"), true);
  assert.equal(warmsOffscreen("tablet"), false);
  assert.equal(warmsOffscreen("phone"), false);
  assert.equal(warmsOffscreen("light"), false);
});

test("運転席から見える物をシェーダを組む物だけに絞るのは、「軽さ優先」だけ", () => {
  assert.deepEqual(["light", "phone", "tablet", "pc"].filter(warmsShadersOnly), ["light"]);
});
