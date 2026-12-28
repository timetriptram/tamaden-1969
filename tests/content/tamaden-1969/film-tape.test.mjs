// 動画の撮影の記録と流し直し（filmTape.ts）。
//
// 確かめたいのは「Mac の画面で揺れる frame の刻みで記録した運転を、書き出しの 60 コマ/秒で
// 流し直しても、同じ走りになる」こと。途中でワープ（step の外で運転の状態を書き換える操作）も挟む。
import assert from "node:assert/strict";
import test from "node:test";

globalThis.window ??= { innerWidth: 1920, innerHeight: 1080, devicePixelRatio: 2, addEventListener() {}, removeEventListener() {} };

const { filmTape } = await import("../../../content/tamaden-1969/runtime/filmTape.ts");
const { createSimulationStepper } = await import("../../../content/tamaden-1969/runtime/simulationStep.ts");
const { createTractionState } = await import("../../../content/tamaden-1969/runtime/tractionModel.ts");
const { createDoorState } = await import("../../../content/tamaden-1969/runtime/doorControl.ts");
const { createStopArrival } = await import("../../../content/tamaden-1969/runtime/stopArrival.ts");
const { RUN_END_M } = await import("../../../content/tamaden-1969/runtime/runDirection.ts");

/** 描画ループが読む操作の状態のうち、運転にかかわる分（runtimeControls.ts）。 */
const createRuntimeControls = () => ({
  sim: { speed: 0, distance: 0, running: false, emergency: false, timeScale: 1, direction: 1, reversedAtM: null, elapsedS: 0, waitingForDepartureTrack: false, collidedAtS: null, doors: createDoorState() },
  traction: createTractionState(),
  powerNotch: 0,
  brakeCommand: 0,
  cameraMode: "follow",
  orbit: { yaw: 0, pitch: 0, focalLengthMm: 27 },
  mapOrbit: { detached: false },
});

/** 記録の側：揺れる刻み（13〜41 ms）で、力行・ブレーキ・ワープを入れて走らせる。 */
function recordRun() {
  const controls = createRuntimeControls(false);
  controls.sim.running = true;
  controls.traction.bcKpa = 0;
  const stepper = createSimulationStepper();
  // 記録を始める前にも少し走らせ、運転整理の時計を進めておく（始めの状態を丸ごと写せているか）。
  for (let i = 0; i < 30; i += 1) stepper.advanceFrame(controls.sim, controls.traction, { notch: 0, brakeCommand: 0 }, 0.031);
  filmTape.startRecording();
  let now = performance.now();
  const trace = [];
  for (let frame = 0; frame < 900; frame += 1) {
    const dt = (13 + ((frame * 7919) % 29)) / 1000;
    now += dt * 1000;
    if (frame === 10) controls.powerNotch = 4;
    if (frame === 400) { controls.powerNotch = 0; controls.brakeCommand = 0.5; }
    if (frame === 600) {
      // 停留場へのワープ（useDriving.ts の warpToStop と同じ書き換え）。
      Object.assign(controls.sim, { speed: 0, distance: 900, running: false, emergency: false, reversedAtM: null });
      controls.brakeCommand = 0;
    }
    if (frame === 650) { controls.sim.running = true; controls.powerNotch = 3; }
    filmTape.beforeAdvance(now, dt, controls, stepper, 0);
    const result = stepper.advanceFrame(controls.sim, controls.traction, { notch: controls.powerNotch, brakeCommand: controls.brakeCommand }, dt);
    filmTape.afterAdvance(controls);
    trace.push({ t: now, distance: controls.sim.distance, others: result.view.otherTrains?.map((train) => train.distanceM) });
  }
  return { tape: filmTape.stopRecording(), trace, final: structuredClone(controls.sim) };
}

test("揺れる刻みで記録した運転を 60 コマ/秒で流し直すと、同じ走りになる（ワープを挟んでも）", () => {
  const { tape, final } = recordRun();
  assert.ok(tape.frames.some((frame) => frame.sim), "ワープの frame に運転の状態が残っている");

  // 書き出しの側：別のページ（新しい状態と運転整理）で、記録を流し直す。
  const controls = createRuntimeControls(false);
  const stepper = createSimulationStepper();
  filmTape.armReplay(tape);
  let now = 50_000;
  let frames = 0;
  while (filmTape.replaying && frames < 10_000) {
    // 画面の操作が運転を書き換えても、流し直しは記録の状態を持つ。
    controls.powerNotch = 1;
    filmTape.advanceReplay(now, controls, stepper);
    now += 1000 / 60;
    frames += 1;
  }
  const status = filmTape.replayStatus();
  assert.equal(status.done, true);
  assert.equal(status.maxDistanceErrorM, 0);
  assert.equal(controls.sim.distance, final.distance);
  assert.equal(controls.sim.speed, final.speed);
  assert.equal(controls.sim.elapsedS, final.elapsedS);
});

test("流し直しの対向列車の位置も、記録と同じ時刻で同じ", () => {
  const { tape, trace } = recordRun();
  const controls = createRuntimeControls(false);
  const stepper = createSimulationStepper();
  filmTape.armReplay(tape);
  const base = tape.frames[0].t - tape.frames[0].dt * 1000;
  // 記録の frame の時刻ちょうどに描けば、記録と同じ位置に描く。
  const start = 10_000;
  filmTape.advanceReplay(start, controls, stepper);
  for (const k of [100, 500, 620, 899]) {
    const result = filmTape.advanceReplay(start + (tape.frames[k].t - base), controls, stepper);
    // 時刻の起点が違うので、足し引きの丸めで最後の桁だけ変わることがある。1 µm より近ければ同じ位置とみなす。
    const others = result.view.otherTrains?.map((train) => train.distanceM);
    assert.equal(others?.length, trace[k].others.length, `frame ${k}`);
    others.forEach((m, i) => assert.ok(Math.abs(m - trace[k].others[i]) < 1e-6, `frame ${k} 対向 ${i}: ${m} と ${trace[k].others[i]}`));
    assert.equal(controls.sim.distance, trace[k].distance, `frame ${k}`);
  }
});

test("三軒茶屋に着いて折り返す走りを流し直すと、待ちがある今の記録も、無かったころの記録も、記録したときと同じになる", () => {
  for (const withArrival of [true, false]) {
    const controls = createRuntimeControls();
    Object.assign(controls.sim, { distance: RUN_END_M - 60, speed: 25, running: true });
    controls.traction.speedKmh = 25;
    if (withArrival) controls.sim.stopArrival = createStopArrival();
    const stepper = createSimulationStepper();
    filmTape.startRecording();
    let now = performance.now();
    let turnedAtFrame = null;
    for (let frame = 0; frame < 1500; frame += 1) {
      const dt = (13 + ((frame * 7919) % 29)) / 1000;
      now += dt * 1000;
      controls.brakeCommand = controls.sim.distance > RUN_END_M - 20 ? 0.75 : 0;
      filmTape.beforeAdvance(now, dt, controls, stepper, 0);
      stepper.advanceFrame(controls.sim, controls.traction, { notch: 0, brakeCommand: controls.brakeCommand }, dt);
      filmTape.afterAdvance(controls);
      if (turnedAtFrame === null && controls.sim.direction === -1) turnedAtFrame = frame;
    }
    const tape = JSON.parse(JSON.stringify(filmTape.stopRecording()));
    assert.ok(turnedAtFrame !== null || !withArrival, "折り返していない");

    // 流し直すページは今の版なので、いつも待ちの状態を持っている。
    const page = createRuntimeControls();
    page.sim.stopArrival = createStopArrival();
    const replayStepper = createSimulationStepper();
    filmTape.armReplay(tape);
    for (let at = 50_000, i = 0; filmTape.replaying && i < 10_000; at += 1000 / 60, i += 1) filmTape.advanceReplay(at, page, replayStepper);
    assert.equal(filmTape.replayStatus().maxDistanceErrorM, 0);
    assert.equal(page.sim.direction, controls.sim.direction);
    assert.equal(page.sim.reversedAtM, controls.sim.reversedAtM);
    assert.equal(page.sim.elapsedS, controls.sim.elapsedS);
    assert.deepEqual(page.sim.stopArrival, controls.sim.stopArrival);
  }
});
