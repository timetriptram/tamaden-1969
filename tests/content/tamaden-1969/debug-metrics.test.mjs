import test from "node:test";
import assert from "node:assert/strict";

import {
  appendFrameDuration,
  createDebugMetricsExport,
  summarizeFrameDurations,
} from "../../../content/tamaden-1969/runtime/debugMetrics.ts";

test("frame durationから平均FPSと1% lowを算出する", () => {
  const durations = [...Array(99).fill(10), 100];
  const summary = summarizeFrameDurations(durations);
  assert.equal(summary.sampleCount, 100);
  assert.ok(Math.abs(summary.fps - (1000 / 10.9)) < 1e-9);
  assert.equal(summary.onePercentLowFps, 10);
});

test("無効なframe durationを除外して0件を安全に扱う", () => {
  assert.deepEqual(summarizeFrameDurations([]), { fps: 0, onePercentLowFps: 0, sampleCount: 0 });
  assert.deepEqual(summarizeFrameDurations([0, -1, Number.NaN, 1001]), { fps: 0, onePercentLowFps: 0, sampleCount: 0 });
});

test("frame windowは指定件数を超えず最新sampleを保持する", () => {
  let durations = [];
  for (const duration of [10, 20, 30, 40]) durations = appendFrameDuration(durations, duration, 3);
  assert.deepEqual(durations, [20, 30, 40]);
  assert.deepEqual(appendFrameDuration(durations, 0, 3), durations);
});

test("記録sampleをversion・座標frame付きJSON payloadへ固定する", () => {
  const sample = {
    timestampMs: 250,
    fps: 60,
    onePercentLowFps: 55,
    frameSampleCount: 120,
    cameraPoseErrorM: 0,
    drawCalls: 100,
    triangles: 200000,
    routeDistanceM: 12.5,
    routeX: 1,
    routeY: 2,
    routeZ: 3,
    recordedSamples: 1,
  };
  const payload = createDebugMetricsExport([sample], "2026-08-12T00:00:00.000Z");
  assert.equal(payload.schemaVersion, "0.1.0");
  assert.equal(payload.contentId, "tamaden-1969");
  assert.equal(payload.coordinateFrame, "tamaden-local-enu-v1");
  assert.deepEqual(payload.samples, [sample]);
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), payload);
});
