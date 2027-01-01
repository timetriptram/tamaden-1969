// 急な曲線で車輪が鳴る音（wheelSqueal.ts・audioRig.ts の playSqueal）。鳴らさずに、出る所と形を確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import { TS302_WHEELBASE } from "../../../content/tamaden-1969/runtime/deha200Running.ts";
import { ROUTE_LENGTH, routeCurvatureAt } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { SQUEAL_ONSET_CURVATURE, wheelSquealLevel } from "../../../content/tamaden-1969/runtime/wheelSqueal.ts";
import { FakeAudioContext } from "./fakeAudio.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

test("きしりは、軸距の約100倍より急な曲線でだけ出て、急なほど強い。直線と止まる間際は鳴らない", () => {
  const onsetRadiusM = 1 / SQUEAL_ONSET_CURVATURE;
  assert.ok(Math.abs(onsetRadiusM - 100 * TS302_WHEELBASE) < 1e-9);
  assert.equal(wheelSquealLevel(0, 30), 0);
  assert.equal(wheelSquealLevel(1 / onsetRadiusM, 30), 0);
  assert.equal(wheelSquealLevel(1 / 300, 30), 0);
  const at = (radiusM, speedKmh = 20) => wheelSquealLevel(1 / radiusM, speedKmh);
  assert.ok(at(120) > 0 && at(97) > at(120) && at(80) > at(97));
  // 曲がる向きには依らない。
  assert.equal(wheelSquealLevel(-1 / 80, 20), at(80));
  assert.equal(at(80, 0), 0);
  assert.equal(at(80, 2), 0);
  assert.ok(at(80, 5) > 0 && at(80, 5) < at(80, 20));
});

test("線路の上で、きしりの出る所は急な曲線だけ（線路の大半では出ない）", () => {
  let squealM = 0;
  for (let m = 0; m < ROUTE_LENGTH; m += 1) {
    const level = wheelSquealLevel(routeCurvatureAt(m), 20);
    if (level > 0) {
      squealM += 1;
      assert.ok(Math.abs(1 / routeCurvatureAt(m)) < 100 * TS302_WHEELBASE);
    }
  }
  assert.ok(squealM > 0, "急な曲線があるのに、どこでも鳴らない");
  assert.ok(squealM < ROUTE_LENGTH * 0.1, `${squealM} m`);
});

test("きしりの1かたまりは、細い帯を通した雑音で、ゆっくり立ち上がって消える（叩く音にしない）", async (t) => {
  globalThis.AudioContext = FakeAudioContext;
  const { createAudioRig, playSqueal } = await loadRuntime("audioRig.ts");
  t.mock.method(Math, "random", () => 0.5);
  const rig = createAudioRig();
  const before = rig.context.nodes.length;
  playSqueal(rig, 0.8, 1.5);
  const added = rig.context.nodes.slice(before);
  const bands = added.filter((node) => node.kind === "biquad");
  assert.ok(bands.length >= 1 && bands.every((node) => node.type === "bandpass" && node.Q.value >= 30));
  // 高さは決まった値で、速さを渡す口が無い（車輪の板の響き）。
  assert.deepEqual(bands.map((node) => node.frequency.events.length), bands.map(() => 0));
  for (const envelope of added.filter((node) => node.kind === "gain")) {
    // 0 から始まり、0.1 秒以上かけて上がり、0 で終わる。
    assert.deepEqual(envelope.gain.events[0].slice(0, 2), ["set", 0]);
    const [, firstLevel, firstAt] = envelope.gain.events.find(([kind]) => kind === "linear");
    assert.ok(firstLevel > 0 && firstLevel <= 0.8 && firstAt >= 0.1);
    assert.equal(envelope.gain.events.at(-1)[1], 0);
  }
  for (const source of added.filter((node) => node.kind === "source")) assert.ok(source.stopped[0] >= 1.5);
});
