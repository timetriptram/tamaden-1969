import assert from "node:assert/strict";
import test from "node:test";
import { EDITION_STYLE_IDS, EDITION_STYLES, DEFAULT_EDITION_STYLE } from "../../../content/tamaden-1969/runtime/editionStyle.ts";
import { EDITION_SWEEP, OPENING, createSweepClock, gateRange } from "../../../content/tamaden-1969/runtime/editionSweep.ts";
import { registerStartupStreamer, resetStartupLoads, townArriving, trackStartupLoad } from "../../../content/tamaden-1969/runtime/loadingProgress.ts";
import { createSlicedJobRunner, townRebuilding } from "../../../content/tamaden-1969/runtime/slicedJob.ts";

/** `frameMs` ごとに進め、終わるまでの進みを並べる。`waiting` は経った時間から決める。 */
function play(frameMs, { seconds = 0.8, waitS = 0, waiting = () => false } = {}) {
  const clock = createSweepClock(EDITION_SWEEP);
  clock.start(seconds, 0, waitS);
  const seen = [];
  for (let at = 0; seen.length < 2000; at += frameMs) {
    const progress = clock.advance(at, waiting(at / 1000));
    if (progress === null) return { seen, endS: at / 1000 };
    seen.push(progress);
  }
  throw new Error("終わらない");
}

test("押した直後のコマは始めの画で、進みは戻らず、遅い端末でも途中を飛ばさない", () => {
  for (const frameMs of [8, 16.7, 33, 100, 400]) {
    const { seen } = play(frameMs);
    assert.equal(seen[0], 0);
    seen.forEach((value, i) => assert.ok(i === 0 || value >= seen[i - 1]));
    assert.ok(seen.length >= 6, `${frameMs} ms で ${seen.length} コマ`);
  }
});

test("街が出そろうのを始めの画で待ち、いつまでもは待たず、進み始めたら待たない", () => {
  const until = play(16.7, { waiting: (s) => s < 0.3 });
  assert.ok(Math.abs(until.endS - (0.3 + 0.8)) < 0.06, String(until.endS));
  const never = play(16.7, { waiting: () => true });
  assert.ok(Math.abs(never.endS - (EDITION_SWEEP.maxHoldS + 0.8)) < 0.06, String(never.endS));
  const late = play(16.7, { waiting: (s) => s > 0.2 });
  assert.ok(Math.abs(late.endS - 0.8) < 0.06, String(late.endS));
  // 1コマが1秒を超える端末でも終わる。
  assert.ok(play(1500, { waiting: () => true }).seen.length < 20);
});

test("起動は、幕が薄れるあいだ始めの画のまま待つ", () => {
  const { seen, endS } = play(16.7, { seconds: OPENING.seconds, waitS: OPENING.delayS });
  assert.ok(seen.filter((value) => value === 0).length * 0.0167 >= OPENING.delayS - 0.02);
  assert.ok(Math.abs(endS - (OPENING.delayS + OPENING.seconds)) < 0.06);
  assert.ok(EDITION_STYLE_IDS.includes(OPENING.style));
});

test("くぐる境目は、運転席でも、引いた俯瞰でも、見えている地面のいちばん奥から手前まで通り抜ける", () => {
  // 線路の先を見下ろすカメラ。画面の上と下の端の視線が当たる地面を、目の高さに対する距離の対数で比べる。
  const key = (along) => Math.asinh(along) / Math.LN2;
  const ray = (downDeg) => { const a = (downDeg * Math.PI) / 180; return { x: 0, y: -Math.sin(a), z: -Math.cos(a) }; };
  for (const eyeM of [4, 60, 250, 1000, 3000]) {
    for (const downDeg of [0, 35, 55, 89]) {
      const [top, bottom] = [downDeg - 23, downDeg + 23];
      const { from, to } = gateRange([ray(top), ray(bottom)], { x: 0, z: -1 }, eyeM);
      const ground = (deg) => key(1 / Math.tan((deg * Math.PI) / 180));
      if (top > 0) assert.ok(from > ground(top), `目の高さ ${eyeM} m・${downDeg}° の始め`);
      assert.ok(to < ground(bottom), `目の高さ ${eyeM} m・${downDeg}° の終わり`);
      assert.ok(from > to);
    }
  }
});

test("街がそろったかは、代わりの形が立つ層と、持ち主でない層を数えない", async () => {
  resetStartupLoads();
  const probe = (extra) => ({ isCurrent: () => true, settling: () => true, stats: () => ({ resident: 0, pending: 1, failed: 0, wanted: 1 }), ...extra });
  const standIn = probe({ standIn: true });
  const asleep = probe({ isCurrent: () => false });
  registerStartupStreamer(standIn);
  registerStartupStreamer(asleep);
  assert.equal(townArriving(), false);
  let arrive;
  const load = trackStartupLoad(new Promise((resolve) => { arrive = resolve; }));
  assert.equal(townArriving(), true);
  arrive();
  await load;
  assert.equal(townArriving(), false);
  const street = probe();
  registerStartupStreamer(street);
  assert.equal(townArriving(), true);
  resetStartupLoads();
});

test("組み直しの途中かは、終わっても捨てても元に戻る", async () => {
  const runner = createSlicedJobRunner();
  runner.start([1, 2, 3][Symbol.iterator]());
  assert.equal(townRebuilding(), true);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(townRebuilding(), false);
  runner.start([1][Symbol.iterator]());
  runner.cancel();
  assert.equal(townRebuilding(), false);
});

test("見せ方の選びは端末に覚え、知らない値と、覚えられない環境では既定で動く", async () => {
  const fresh = (() => { let n = 0; return () => import(`../../../content/tamaden-1969/runtime/editionStyle.ts?fresh=${n++}`); })();
  const kept = new Map();
  const before = globalThis.window;
  try {
    globalThis.window = { localStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } } };
    (await fresh()).setEditionStyle("ring");
    const again = await fresh();
    again.restoreEditionStyle();
    assert.equal(again.currentEditionStyle(), "ring");
    for (const key of kept.keys()) kept.set(key, "fog");
    const unknown = await fresh();
    unknown.restoreEditionStyle();
    assert.equal(unknown.currentEditionStyle(), DEFAULT_EDITION_STYLE);
    globalThis.window = { get localStorage() { throw new Error("使えない"); } };
    const blocked = await fresh();
    blocked.restoreEditionStyle();
    blocked.setEditionStyle("drawing");
    assert.equal(blocked.currentEditionStyle(), "drawing");
  } finally { globalThis.window = before; }
  for (const id of EDITION_STYLE_IDS) assert.ok(EDITION_STYLES[id].seconds > 0);
});
