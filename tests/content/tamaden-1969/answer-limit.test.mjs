import assert from "node:assert/strict";
import test from "node:test";
import { answered } from "../../../content/tamaden-1969/runtime/answerLimit.ts";

const beat = () => {
  const state = { tick: null, shown: true };
  return { state, every(tick) { state.tick = tick; return () => { state.tick = null; }; }, visible: () => state.shown };
};
const never = () => new Promise(() => {});

test("返事の来ない待ちは、見えている時間が上限に達したら失敗になる", async () => {
  const clock = beat();
  const waiting = answered(never(), "空の用意", 3, clock);
  clock.state.tick();
  clock.state.shown = false;
  for (let i = 0; i < 100; i += 1) clock.state.tick();
  clock.state.shown = true;
  clock.state.tick();
  assert.ok(clock.state.tick, "隠れていた間は数えない");
  clock.state.tick();
  await assert.rejects(waiting, /空の用意が 3 秒/);
  assert.equal(clock.state.tick, null);
});

test("返事が来たら、そのまま渡して数えるのをやめる", async () => {
  const clock = beat();
  assert.equal(await answered(Promise.resolve("ok"), "霧の用意", 1, clock), "ok");
  assert.equal(clock.state.tick, null);
  await assert.rejects(answered(Promise.reject(new Error("切れた")), "霧の用意", 1, clock), /切れた/);
  assert.equal(clock.state.tick, null);
});
