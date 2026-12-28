// 継目の拍。
//
// 5軸（TS-302の2軸・TS-501の1軸・TS-302の2軸）が1つの継目を順に越えて
// 「タタン…タン…タタン」になること、拍の間が軸の間隔と速度だけで決まり
// frame rateに依らないことを、鳴らさずに確かめる。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  RAIL_JOINT_PITCH_M,
  axleRouteDistances,
  railJointGain,
  railJointHits,
  railJointKick,
} from "../../../content/tamaden-1969/runtime/railJoints.ts";
import { TS302_WHEELBASE } from "../../../content/tamaden-1969/runtime/deha200Running.ts";
import { FakeAudioContext } from "./fakeAudio.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const geometry = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/vehicles/deha200.geometry.json", import.meta.url), "utf8"));
const BOGIE_SPACING = geometry.dimensions.articulationCenterToEndBogieCenter.value / 1000;
const WHEELBASE = geometry.dimensions.endBogieWheelbase.value / 1000;

const axlesAt = (centreM) => axleRouteDistances(centreM + BOGIE_SPACING, centreM, centreM - BOGIE_SPACING, TS302_WHEELBASE);

/** 一定速度で走らせ、継目を越えた時刻（s）を軸ごとに集める。 */
function hitTimes({ speedMs, direction, frameS, fromM, durationS }) {
  const times = [];
  let previous = axlesAt(fromM);
  for (let t = frameS; t <= durationS + 1e-9; t += frameS) {
    const current = axlesAt(fromM + direction * speedMs * t);
    railJointHits(previous, current).forEach((hit) => times.push({ axle: hit.axle, t: t - frameS + hit.fraction * frameS }));
    previous = current;
  }
  return times;
}

test("軸の並びは形式図の軸距1.5 mと台車中心の間隔6.985 m", () => {
  assert.equal(TS302_WHEELBASE, WHEELBASE);
  const axles = axlesAt(100);
  const gaps = axles.slice(1).map((m, i) => axles[i] - m);
  [1.5, 6.235, 6.235, 1.5].forEach((expected, i) => assert.ok(Math.abs(gaps[i] - expected) < 1e-9, `gap ${i}: ${gaps[i]}`));
  // 継目の間隔は普通レールの定尺25 m（推定）。5軸の広がり（15.47 m）より長いので、
  // 隣の継目の拍が混ざらず5拍が1組ずつ分かれる（従来の11.8 mでは混ざった）。
  assert.equal(RAIL_JOINT_PITCH_M, 25);
  assert.ok(axles[0] - axles[4] < RAIL_JOINT_PITCH_M);
});

test("1つの継目を5軸が順に越え、拍は「タタン…タン…タタン」になる（下り・上りとも）", () => {
  const speedMs = 30 / 3.6;
  for (const direction of [1, -1]) {
    // 先頭の軸が継目の少し手前から、5軸が越え終わるまで（約16 m）。
    const leadingM = 5 * RAIL_JOINT_PITCH_M - direction * 0.5;
    const fromM = leadingM - direction * BOGIE_SPACING - (direction > 0 ? WHEELBASE / 2 : -WHEELBASE / 2);
    const times = hitTimes({ speedMs, direction, frameS: 1 / 60, fromM, durationS: 16.5 / speedMs })
      .filter((hit) => Math.abs(axlesAt(fromM)[hit.axle] + direction * speedMs * hit.t - 5 * RAIL_JOINT_PITCH_M) < 1e-6);
    assert.equal(times.length, 5, `direction ${direction}`);
    const order = times.map((hit) => hit.axle);
    assert.deepEqual(order, direction > 0 ? [0, 1, 2, 3, 4] : [4, 3, 2, 1, 0]);
    const gapsM = times.slice(1).map((hit, i) => (hit.t - times[i].t) * speedMs);
    [1.5, 6.235, 6.235, 1.5].forEach((expected, i) => assert.ok(Math.abs(gapsM[i] - expected) < 1e-6, `gap ${i}: ${gapsM[i]}`));
  }
});

test("拍の時刻はframe rateに依らない（30 fps と 144 fps で同じ）", () => {
  const run = (frameS) => hitTimes({ speedMs: 9, direction: 1, frameS, fromM: 40, durationS: 6 }).map((hit) => hit.t);
  const slow = run(1 / 30);
  const fast = run(1 / 144);
  assert.equal(slow.length, fast.length);
  slow.forEach((t, i) => assert.ok(Math.abs(t - fast[i]) < 1e-6, `${t} vs ${fast[i]}`));
});

test("継目ちょうどで止まっても2回鳴らず、ワープ（1 frameで1区間以上）では鳴らない", () => {
  const joint = 3 * RAIL_JOINT_PITCH_M;
  assert.equal(railJointHits([joint - 0.1], [joint]).length, 1);
  assert.equal(railJointHits([joint], [joint + 0.1]).length, 0);
  assert.equal(railJointHits([joint], [joint]).length, 0);
  assert.equal(railJointHits([joint + 0.1], [joint]).length, 1);
  assert.equal(railJointHits([joint], [joint - 0.1]).length, 0);
  assert.equal(railJointHits([0], [500]).length, 0);
});

test("運転席から遠い軸ほど小さく、止まりかけでは鳴らない", () => {
  assert.equal(railJointGain(3, 0), 0);
  const near = railJointGain(30, 2.8);
  const sameBogie = railJointGain(30, 4.3);
  const centre = railJointGain(30, 10.5);
  const far = railJointGain(30, 18.2);
  assert.ok(near > sameBogie && sameBogie > centre && centre > far);
  // 反対の端台車も、近い台車の約半分は残す（−6 dB 前後）。5軸の「タタン・タン・タタン」を全部聞かせるため。
  assert.ok(far / near > 0.45 && far / near < 0.7, `${far / near}`);
  assert.ok(railJointGain(40, 3) > railJointGain(15, 3));
});

test("車体の跳ねは継目の上で最大、継目の間では0", () => {
  assert.ok(Math.abs(railJointKick(4 * RAIL_JOINT_PITCH_M) - 1) < 1e-9);
  assert.ok(railJointKick(4.5 * RAIL_JOINT_PITCH_M) < 1e-6);
  assert.ok(Math.abs(railJointKick(-RAIL_JOINT_PITCH_M) - 1) < 1e-9);
});

test("継目の音はノイズの破裂音で、正弦波の打音を使わない", async () => {
  // 正弦波にすると「ポン」という楽器の音になる。どの軸が継目を越えたかは railJointHits が決める（上のテスト）。
  globalThis.AudioContext = FakeAudioContext;
  const { createAudioRig, playRailJoint } = await loadRuntime("audioRig.ts");
  const rig = createAudioRig();
  const before = rig.context.nodes.length;
  playRailJoint(rig, 1, 0, { axle: 0, jointM: 25 });
  const added = rig.context.nodes.slice(before);
  assert.ok(added.some((node) => node.kind === "source"), "破裂音のノイズを鳴らしていない");
  assert.deepEqual(added.filter((node) => node.kind === "oscillator"), []);
});

test("継目ごとに音色が少し違い、大きさはほぼそろう（拍を崩さない）", async (t) => {
  globalThis.AudioContext = FakeAudioContext;
  const { createAudioRig, playRailJoint } = await loadRuntime("audioRig.ts");
  t.mock.method(Math, "random", () => 0.5);
  const strike = (axle, jointM) => {
    const rig = createAudioRig();
    const before = rig.context.nodes.length;
    playRailJoint(rig, 1, 0, { axle, jointM });
    const added = rig.context.nodes.slice(before);
    return {
      pitch: added.filter((node) => node.kind === "biquad" && node.type === "bandpass")[2].frequency.value,
      level: Math.max(...added.filter((node) => node.kind === "gain").map((node) => node.gain.events[0][1])),
    };
  };
  const joints = Array.from({ length: 40 }, (_, k) => strike(0, (k + 1) * RAIL_JOINT_PITCH_M));
  const spread = (name) => Math.max(...joints.map((j) => j[name])) / Math.min(...joints.map((j) => j[name]));
  assert.ok(spread("pitch") > 1.2, `音色 ${spread("pitch")}`);
  // 大きさの差は 3 dB 以内。
  assert.ok(spread("level") < 1.42, `大きさ ${spread("level")}`);
  // 同じ継目は、いつ通っても同じ。電動機の無い連接台車の1軸は、少し高く、少し小さい。
  assert.deepEqual(strike(0, 100), strike(0, 100));
  assert.ok(strike(2, 100).pitch > strike(0, 100).pitch && strike(2, 100).level < strike(0, 100).level);
});
