import assert from "node:assert/strict";
import test from "node:test";
import { loadSegments } from "../../../content/tamaden-1969/runtime/loadingProgress.ts";
import { MIN_MEASURED_WEIGHT, createLoadingClock, createWaitingClock, remainingLabel } from "../../../content/tamaden-1969/runtime/loadingTime.ts";

// 読み込みの画面の残り時間。重み1あたり `pace` 秒で進む端末を、0.5秒おきと区切りの替わり目に見る。

/** 見た時刻（秒）・残り（秒）・本当の残り（秒）の並び。 */
function run(segments, paceOf, lastTotal_s) {
  const clock = createLoadingClock(segments, 0, lastTotal_s);
  const ends = [];
  let at = 0;
  for (const segment of segments) ends.push([segment.id, (at += segment.weight * paceOf(segment.id))]);
  const seen = [];
  const times = [...Array.from({ length: Math.ceil(at / 0.5) }, (_, i) => i * 0.5), ...ends.slice(0, -1).map(([, end]) => end)].sort((a, b) => a - b);
  for (const t of times) {
    const id = ends.find(([, end]) => t < end)[0];
    seen.push({ t, shown: clock.remaining_s({ segment: id, within: 0 }, t * 1000), truth: at - t });
  }
  return seen;
}

test("初めてのときは、済んだ分が溜まるまで残り時間を出さない", () => {
  const segments = loadSegments(2);
  const seen = run(segments, () => 0.5, null);
  const first = seen.findIndex(({ shown }) => shown !== null);
  assert.ok(first > 0);
  assert.ok(seen[first].t >= MIN_MEASURED_WEIGHT * 0.5);
  assert.ok(seen.slice(first).every(({ shown }) => shown !== null));
});

test("同じ歩みで進む端末なら、速くても遅くても残り時間は本当の残りに合い、増えない", () => {
  const segments = loadSegments(2);
  for (const pace of [0.12, 0.5, 1.5]) {
    const seen = run(segments, () => pace, null).filter(({ shown }) => shown !== null);
    for (const { t, shown, truth } of seen) assert.ok(Math.abs(shown - truth) <= 1 + truth * 0.05, `${pace} ${t}秒：${shown} と ${truth}`);
    for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i].shown <= seen[i - 1].shown);
  }
});

test("前に開いたときの秒数があれば始めから出し、今回の速さへ寄っていく", () => {
  const segments = loadSegments(2);
  const seen = run(segments, () => 0.5, 100);
  assert.ok(seen[0].shown > 90);
  const late = seen[Math.floor(seen.length * 0.7)];
  assert.ok(Math.abs(late.shown - late.truth) < late.truth * 0.5);
});

test("残りの字は、1分までは10秒、10秒までは5秒の刻みで、0秒とは書かない", () => {
  assert.equal(remainingLabel(null, "ja"), "");
  assert.equal(remainingLabel(95, "ja"), "あと約2分");
  assert.equal(remainingLabel(58, "ja"), "あと約1分");
  assert.equal(remainingLabel(51, "ja"), "あと約1分");
  assert.equal(remainingLabel(41, "ja"), "あと約50秒");
  assert.equal(remainingLabel(8, "ja"), "あと約10秒");
  assert.equal(remainingLabel(0.2, "ja"), "あと約5秒");
  assert.equal(remainingLabel(41, "en"), "~50 s left");
});

test("画面を隠して止まっていた時間は、残り時間に入れない。隠れていても進んだ分は数える", () => {
  const waiting = createWaitingClock(null);
  assert.equal(waiting.at(5_000), 5_000);
  waiting.hide(10_000);
  assert.equal(waiting.at(40_000), 10_000);
  // 隠れている間に区切りが1つ進んだ。そこまでは働いていた時間。
  waiting.segmentChanged(14_000);
  waiting.show(190_000);
  assert.equal(waiting.at(190_000), 14_000);
  assert.equal(waiting.at(191_000), 15_000);

  // 3分隠しても、戻った直後の見積もりは、隠さなかったときと同じ。
  const segments = loadSegments(2);
  const estimate = (hidden_ms) => {
    const clock = createLoadingClock(segments, 0, null);
    const time = createWaitingClock(null);
    clock.remaining_s({ segment: "frame", within: 0 }, time.at(20_000));
    time.hide(21_000);
    time.show(21_000 + hidden_ms);
    return clock.remaining_s({ segment: "town", within: 0 }, time.at(26_000 + hidden_ms));
  };
  assert.ok(Math.abs(estimate(180_000) - estimate(0)) < 1e-9);
});
