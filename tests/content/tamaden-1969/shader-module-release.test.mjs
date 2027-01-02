import assert from "node:assert/strict";
import test from "node:test";
import v8 from "node:v8";
import vm from "node:vm";
import * as THREE from "three/webgpu";

import { installShaderModuleRelease } from "../../../content/tamaden-1969/runtime/shaderModuleRelease.ts";

const HOLD_MS = 1_000;

v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc");
/** 弱く指した物は、その仕事が終わるまで残る。仕事を区切ってから回収する。 */
const collect = async () => {
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => { setImmediate(resolve); });
    gc();
  }
};

/** three の WebGPUBackend の createProgram を本物のまま使い、device だけを数える物に替える。元は弱く覚える。 */
function backendWithCounter(isWebGPUBackend = true) {
  const made = [];
  const { backend } = new THREE.WebGPURenderer({ canvas: { addEventListener() {}, style: {} } });
  if (backend.isWebGPUBackend !== true) throw new Error("WebGPU の backend ではない");
  backend.isWebGPUBackend = isWebGPUBackend;
  backend.device = {
    createShaderModule({ label, code }) {
      const created = { label, code };
      made.push(new WeakRef(created));
      return created;
    },
  };
  return { backend, made, alive: () => made.filter((weak) => weak.deref()).length };
}
const program = (stage, name) => ({ stage, name, code: `${name}の字` });
/** three が描き方を組むときの読み方（WebGPUPipelineUtils の createRenderPipeline）。渡った元の字と札を返す。 */
const buildPipeline = (backend, of) => {
  const stage = backend.get(of).module;
  const descriptor = Object.assign({}, stage, { targets: [] });
  assert.equal(descriptor.module, stage.module, "1度の組み立てで、2つの違う元が渡った");
  assert.equal(descriptor.entryPoint, "main");
  return { code: descriptor.module.code, label: descriptor.module.label };
};

const withClock = (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 0;
  t.mock.method(performance, "now", () => now);
  return (ms) => { for (let left = ms; left > 0; left -= 100) { now += 100; t.mock.timers.tick(100); } };
};

test("ほかの仕事が続いていても、使い終わった元から順に手放し、また要るときは同じ字から作り直す", async (t) => {
  const pass = withClock(t);
  const { backend, made, alive } = backendWithCounter();
  installShaderModuleRelease({ backend }, HOLD_MS);
  const programs = [program("fragment", "壁"), program("fragment", "屋根"), program("vertex", "形")];
  programs.forEach((each) => backend.createProgram(each));
  const before = programs.map((each) => buildPipeline(backend, each));
  // 壁を使い続けるあいだに、ほかの2つは手放す。
  for (let i = 0; i < 4; i += 1) {
    pass(HOLD_MS - 200);
    buildPipeline(backend, programs[0]);
  }
  await collect();
  assert.equal(alive(), 1, "使い終わった元が残っている");
  assert.equal(made.length, 3);
  for (const i of [2, 1]) assert.deepEqual(buildPipeline(backend, programs[i]), before[i]);
  assert.equal(made.length, 5, "要る分だけを、1度ずつ作り直す");
  // 作り直した物も、使い終わったらまた手放す。
  pass(HOLD_MS * 2);
  await collect();
  assert.equal(alive(), 0);
});

test("ブラウザが片づける前なら、手放した元をそのまま使う", (t) => {
  const pass = withClock(t);
  const { backend, made } = backendWithCounter();
  installShaderModuleRelease({ backend }, HOLD_MS);
  const wall = program("fragment", "壁");
  backend.createProgram(wall);
  pass(HOLD_MS * 2);
  buildPipeline(backend, wall);
  assert.equal(made.length, 1);
});

test("手放す番が来る前でも、three が捨てた描き方の元は抱え続けない", async (t) => {
  withClock(t);
  const { backend, alive } = backendWithCounter();
  installShaderModuleRelease({ backend }, HOLD_MS);
  const wall = program("fragment", "壁");
  backend.createProgram(wall);
  for (let i = 0; i < 20; i += 1) backend.createProgram(program("fragment", `通り過ぎた街${i}`));
  await collect();
  buildPipeline(backend, wall);
  assert.equal(alive(), 1);
});

test("WebGL2 の予備には触らない", () => {
  const spare = backendWithCounter(false).backend;
  const before = spare.createProgram;
  installShaderModuleRelease({ backend: spare }, HOLD_MS);
  assert.equal(spare.createProgram, before);
});
