// 心皿まわりのすき間（pivotSlack.ts）。動き出し・止まり際のガタが、すき間と慣性だけから出ることを確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import vehicle from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { restingSlack, stepPivotSlack } from "../../../content/tamaden-1969/runtime/pivotSlack.ts";

const DT = 0.02;
const [FRONT_GAP_M, , REAR_GAP_M] = vehicle.ride.pivotSlack.gaps_m.value;

/** 一定の加速度で `seconds` 秒進め、起きた当たりを並べる。 */
function run(slack, accelerationMs2, seconds) {
  const knocks = [];
  for (let i = 0; i < Math.round(seconds / DT); i += 1) {
    stepPivotSlack(slack, accelerationMs2, DT).knocks.forEach((knock) => knocks.push({ ...knock, atS: i * DT + knock.atS }));
  }
  return knocks;
}

test("動き出し：台車が先に動き、車体はすき間が詰まるまで残ってから、前後で時をずらして当たる", () => {
  const slack = restingSlack();
  const early = stepPivotSlack(slack, 0.5, DT);
  assert.ok(early.frontAccelerationMs2 < 0.1, "始めは、車体に力が伝わらない");
  const knocks = run(slack, 0.5, 1).filter(({ joint }) => joint !== 1);
  assert.equal(knocks[0].joint, 2, "すき間の小さい後ろが先");
  assert.equal(knocks[1].joint, 0);
  assert.ok(knocks[1].atS > knocks[0].atS && knocks[1].atS - knocks[0].atS < 0.1);
  run(slack, 0.5, 4);
  assert.ok(slack.front.at < -FRONT_GAP_M / 2 && slack.rear.at < -REAR_GAP_M / 2, "引かれている間は、後ろ側へ詰まったまま");
});

test("引かれ続ける間は、力が増えても当たらない", () => {
  const slack = restingSlack();
  run(slack, 0.4, 4);
  assert.deepEqual(run(slack, 0.7, 2), []);
});

test("止まり際：強く止まるほど、行き過ぎて反対側へ速く当たる。ごく弱ければ当たらない", () => {
  const hardest = (decelerationMs2) => {
    const slack = restingSlack();
    run(slack, -decelerationMs2, 4);
    return Math.max(0, ...run(slack, 0, 4).map(({ speedMs }) => speedMs));
  };
  assert.equal(hardest(0.1), 0);
  assert.ok(hardest(0.8) > 0.01);
  assert.ok(hardest(1.2) > hardest(0.8));
});

test("向きを逆にすると、鏡に映したように動く", () => {
  const forward = restingSlack();
  const backward = restingSlack();
  run(forward, 0.6, 0.3);
  run(backward, -0.6, 0.3);
  assert.ok(Math.abs(forward.front.at + backward.front.at) < 1e-12);
  assert.ok(Math.abs(forward.rear.at + backward.rear.at) < 1e-12);
});

test("止まった後は収まり、ずれはすき間の中に残る", () => {
  const slack = restingSlack();
  run(slack, -0.8, 3);
  run(slack, 0, 30);
  assert.deepEqual(run(slack, 0, 5), []);
  assert.ok(Math.abs(slack.front.at) <= FRONT_GAP_M / 2 && Math.abs(slack.front.rate) < 1e-3);
});
