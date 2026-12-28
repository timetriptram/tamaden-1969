// 描く回数の上限（frameCap.ts）。画面の更新の速さごとに rAF の時刻を並べて渡し、
// 1秒に描く回数と、描いた frame の間隔を確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import { MAX_FRAMES_PER_S, createFrameCap } from "../../../content/tamaden-1969/runtime/frameCap.ts";

/** hz の画面で durationS 秒ぶんの rAF の時刻。jitterMs は決まった揺れ（乱数を使わない）。 */
const rafTimes = (hz, durationS, jitterMs = 0) => {
  const times = [];
  for (let i = 0; i < hz * durationS; i += 1) {
    times.push(1000 + (i * 1000) / hz + jitterMs * Math.sin(i * 2.3));
  }
  return times;
};

const rendered = (times) => {
  const cap = createFrameCap();
  return times.filter((t) => cap.shouldRender(t));
};

test("60 Hz 以下の画面では1回も飛ばさない", () => {
  for (const hz of [30, 50, 60]) {
    const times = rafTimes(hz, 5);
    assert.equal(rendered(times).length, times.length, `${hz} Hz`);
  }
});

test("60 Hz の画面で rAF の間隔が ±1 ms 揺れても飛ばさない", () => {
  const times = rafTimes(60, 5, 1);
  assert.equal(rendered(times).length, times.length);
});

test("わずかに速い 60 Hz（60.1 Hz）の画面でも飛ばさない", () => {
  const times = rafTimes(60.1, 10);
  assert.equal(rendered(times).length, times.length);
});

// 144 Hz では約 61.7 回/秒になる。60 Hz の揺れを吸う 2 ms の幅のぶん、予定より
// 少し早い呼び出しも描くため。120 Hz の 120 回/秒と比べれば熱への差は無い。
test("60 Hz より速い画面では、およそ 60 回/秒に揃う", () => {
  for (const hz of [90, 120, 144, 165]) {
    const count = rendered(rafTimes(hz, 10)).length;
    const perS = count / 10;
    assert.ok(Math.abs(perS - MAX_FRAMES_PER_S) <= 2, `${hz} Hz で ${perS} 回/秒`);
  }
});

test("120 Hz の画面では1回おきに描き、間隔が揃う", () => {
  const times = rendered(rafTimes(120, 2));
  const gaps = times.slice(1).map((t, i) => t - times[i]);
  for (const gap of gaps) assert.ok(Math.abs(gap - 1000 / 60) < 0.01, `間隔 ${gap} ms`);
});

test("背面から戻って大きく遅れても、続けて描いて取り戻さない", () => {
  const cap = createFrameCap();
  rafTimes(120, 1).forEach((t) => cap.shouldRender(t));
  // 5 秒止まったあとに 120 Hz で再開する。
  const resumed = rafTimes(120, 1).map((t) => t + 6000).filter((t) => cap.shouldRender(t));
  assert.ok(Math.abs(resumed.length - 60) <= 1, `再開後 1 秒で ${resumed.length} 回`);
});

test("30 回/秒の上限：60 Hz・120 Hz の画面で 30 回/秒に揃い、間隔が揃う", () => {
  for (const hz of [60, 120]) {
    const cap = createFrameCap(30);
    const times = rafTimes(hz, 10, hz === 60 ? 1 : 0).filter((t) => cap.shouldRender(t));
    assert.ok(Math.abs(times.length / 10 - 30) <= 1, `${hz} Hz で ${times.length / 10} 回/秒`);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    for (const gap of gaps) assert.ok(Math.abs(gap - 1000 / 30) < 2.5, `${hz} Hz で間隔 ${gap} ms`);
  }
});

test("時計が止まっている間（描画の検査）は毎回描く", () => {
  const cap = createFrameCap();
  assert.equal(cap.shouldRender(1000), true);
  assert.equal(cap.shouldRender(1008), false);
  for (let i = 0; i < 10; i += 1) assert.equal(cap.shouldRender(1010), i > 0);
});
