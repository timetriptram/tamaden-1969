// 描けないコマが続いたことに気づくこと（renderFailure.ts）。
import assert from "node:assert/strict";
import test from "node:test";

import { RENDER_DEAD_AFTER_MS, createRenderFailureWatch } from "../../../content/tamaden-1969/runtime/renderFailure.ts";

test("描けないコマが続いたら、1度だけ知らせる", () => {
  for (const frameMs of [16.7, 33.3]) {
    const watch = createRenderFailureWatch();
    const reports = [];
    for (let now = 0; now < RENDER_DEAD_AFTER_MS * 5; now += frameMs) if (watch.failed(now)) reports.push(now);
    assert.equal(reports.length, 1);
    assert.ok(reports[0] >= RENDER_DEAD_AFTER_MS && reports[0] < RENDER_DEAD_AFTER_MS + 2 * frameMs);
  }
});

test("たまの失敗や、長く止まったあとの失敗では知らせない", () => {
  const watch = createRenderFailureWatch();
  for (let i = 0; i < 1000; i += 1) {
    assert.equal(watch.failed(i * 33), false);
    if (i % 4 === 3) watch.drawn();
  }
  watch.drawn();
  assert.equal(watch.failed(0), false);
  assert.equal(watch.failed(60_000), false);
});
