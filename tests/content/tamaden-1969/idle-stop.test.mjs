// 手の空いた Worker を止める仕掛け（idleStop.ts）。早く止めると変換の途中の写真が戻らず、止めないとメモリが残る。
import assert from "node:assert/strict";
import test from "node:test";
import { loadRuntime } from "./runtimeModule.mjs";

const { createIdleStop } = await loadRuntime("idleStop.ts");
const settle = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

test("仕事が残っている間は止めず、最後の1つが終わって間が空いたら1度だけ止める", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stops = 0;
  const idle = createIdleStop(() => { stops += 1; }, 1000);
  const finish = [];
  const job = () => new Promise((resolve) => finish.push(resolve));
  const first = idle.run(job);
  const second = idle.run(job);
  finish[0]("a");
  assert.equal(await first, "a");
  t.mock.timers.tick(5000);
  assert.equal(stops, 0, "もう1つが途中");
  finish[1]("b");
  assert.equal(await second, "b");
  t.mock.timers.tick(999);
  assert.equal(stops, 0);
  // 間が空く前に次が来たら、数え直す。
  const third = idle.run(job);
  t.mock.timers.tick(5000);
  assert.equal(stops, 0);
  finish[2]();
  await third;
  t.mock.timers.tick(1000);
  assert.equal(stops, 1);
  t.mock.timers.tick(10_000);
  assert.equal(stops, 1);
});

test("失敗した仕事のあとも止め、失敗は使う側へ伝える", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stops = 0;
  const idle = createIdleStop(() => { stops += 1; }, 1000);
  await assert.rejects(idle.run(() => Promise.reject(new Error("壊れた写真"))), /壊れた写真/);
  await settle();
  t.mock.timers.tick(1000);
  assert.equal(stops, 1);
});
