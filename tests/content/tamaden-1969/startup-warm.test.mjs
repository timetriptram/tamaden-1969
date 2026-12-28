import assert from "node:assert/strict";
import test from "node:test";
import { warmsOffscreen } from "../../../content/tamaden-1969/runtime/startupWarm.ts";

test("視野の外まで先に描いておくのは、メモリに余りのある「最高画質」だけ", () => {
  assert.equal(warmsOffscreen("pc"), true);
  assert.equal(warmsOffscreen("tablet"), false);
  assert.equal(warmsOffscreen("phone"), false);
  assert.equal(warmsOffscreen("light"), false);
});
