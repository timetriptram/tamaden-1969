// 走行音の混ぜ方。
//
// 2026-10-04の指摘「高周波の幽霊のような音」「起動時にヒューヒューする」
// 「443 Hzが変」に対する規則を、鳴らさずに確かめる。
import assert from "node:assert/strict";
import test from "node:test";

import { AXLE_FROM_CAB_M, applyRunningSound, createRunningSound, runningSoundMix } from "../../../content/tamaden-1969/runtime/runningSound.ts";
import { createTractionState, gearMeshHz, stepTraction } from "../../../content/tamaden-1969/runtime/tractionModel.ts";
import { FakeAudioContext, audibleOscillators, setNavigator } from "./fakeAudio.mjs";
import { installFakeDom } from "./fakeDom.mjs";
import { renderHook } from "./fakeReact.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createAudioRig, playLineBreaker, unlockAudioRig } = await loadRuntime("audioRig.ts");
const { useSound } = await loadRuntime("useSound.ts", { fakeReact: true });

const base = { motorLoadN: 0, electricBrakeN: 0, doorSpeed: 0, bcKpa: 0, bcFillKpaS: 0, bcReleaseKpaS: 0, braking: false, compressorOn: false };

test("音程は速度だけで決まり、出力（負荷）では動かない（抵抗制御。VVVFではない）", () => {
  for (const speedKmh of [5, 20, 40]) {
    const coasting = runningSoundMix({ ...base, speedKmh });
    const powering = runningSoundMix({ ...base, speedKmh, motorLoadN: 20000 });
    assert.equal(powering.gearHz, coasting.gearHz);
    assert.equal(powering.slotHz, coasting.slotHz);
    assert.equal(powering.loadHz, coasting.loadHz);
    // 負荷で変わるのは量。
    assert.ok(powering.loadGain >= coasting.loadGain);
  }
  // 歯車の噛み合い周波数：ピニオン13歯×電動機回転。40 km/hで約443 Hz。
  assert.ok(Math.abs(gearMeshHz(40) - 443.8) < 1);
  assert.ok(Math.abs(runningSoundMix({ ...base, speedKmh: 40 }).gearHz - gearMeshHz(40)) < 1e-9);
});

// 平行カルダンの直流車の録音（熊本5014・デハ80形のカルダン改造後）では、出だしから細い線が
// 1本上がり、歯車の噛み合いはその下に弱く添う。噛み合いとその倍音が主役になるのは吊掛。
test("出だしから、電動機の線が主役で、歯車の噛み合いは脇役", () => {
  for (const speedKmh of [3, 8, 15, 25, 40]) {
    const mix = runningSoundMix({ ...base, speedKmh, motorLoadN: 18000 });
    assert.ok(mix.slotGain > 0 && mix.meshToneGain > 0, `${speedKmh} km/h`);
    if (speedKmh >= 8) assert.ok(mix.slotGain > mix.meshToneGain, `${speedKmh} km/h`);
  }
  // 止まっていれば、どの線も鳴らない（動かない高さの音はインバーターの印）。
  const stopped = runningSoundMix({ ...base, speedKmh: 0, motorLoadN: 18000 });
  for (const name of ["slotGain", "meshToneGain", "gearGain", "loadGain", "rollingGain"]) assert.equal(stopped[name], 0, name);
});

test("主役の線は、歯車の噛み合いの整数倍に重ならない（重なると吊掛の倍音の束になる）", () => {
  const mix = runningSoundMix({ ...base, speedKmh: 30, motorLoadN: 18000 });
  const ratio = mix.slotHz / mix.gearHz;
  assert.ok(Math.abs(ratio - Math.round(ratio)) > 0.15, `${ratio}`);
});

test("噛み合いの波形に、吊掛のような強い倍音を付けない", () => {
  const context = new FakeAudioContext();
  const sound = createRunningSound(context, context.destination, 1);
  for (const tone of [sound.meshTone, sound.slotTone]) {
    const { real, imag } = tone.periodicWave;
    const level = (n) => Math.hypot(real[n], imag[n]);
    // 吊掛の録音では2〜4倍がはっきり並ぶ。20 dB 以上小さければ、並んで聞こえない。
    for (let n = 2; n < imag.length; n += 1) assert.ok(level(n) <= level(1) * 0.1, `${n} 倍`);
  }
});

test("制輪子の音は、制動を指令して止まる間際だけ。発車時の緩め中には鳴らない", () => {
  // 発車：ブレーキシリンダーにまだ圧が残っていても、緩め中なら鳴らない。
  assert.equal(runningSoundMix({ ...base, speedKmh: 3, bcKpa: 150, braking: false }).frictionGain, 0);
  // 停車間際の制動。
  assert.ok(runningSoundMix({ ...base, speedKmh: 3, bcKpa: 200, braking: true }).frictionGain > 0);
  // 高速の制動（発電ブレーキが受け持つ）では鳴らない。
  assert.equal(runningSoundMix({ ...base, speedKmh: 30, bcKpa: 200, braking: true }).frictionGain, 0);
  // 止まっていれば鳴らない。
  assert.equal(runningSoundMix({ ...base, speedKmh: 0, bcKpa: 300, braking: true }).frictionGain, 0);
});

test("連続音に純音・ビブラートを使わない", () => {
  const context = new FakeAudioContext();
  const sound = createRunningSound(context, context.destination, 1);
  // 音として鳴る発振器は倍音つきの周期波だけ。正弦波・三角波は鳴らさない。
  const audible = audibleOscillators(context);
  assert.ok(audible.length >= 2, "歯車の噛み合いと電機子の発振器が鳴っていない");
  for (const oscillator of audible) assert.equal(oscillator.type, "custom", `${oscillator.type} の発振器が鳴っている`);
  // 揺れない線は笛に聞こえる。強さを、雑音で不規則に揺らす。
  for (const tone of [sound.slotTone, sound.meshTone]) {
    const level = context.edges.find((edge) => edge.from === tone).to;
    const swaying = context.edges.filter((edge) => edge.to === level.gain).map((edge) => edge.from);
    assert.ok(swaying.some((amount) => context.edges.some((edge) => edge.to === amount && edge.from.kind === "source")), "強さが揺れていない");
  }
  // 周波数を周期的に揺らす配線（ビブラート）は無い。発振器の周波数へは何もつながない。
  const intoFrequency = context.edges.filter((edge) => edge.to?.name === "frequency" || edge.to?.name === "detune");
  assert.deepEqual(intoFrequency, []);
  // 回転の発振器は音量にだけつなぐ。圧縮機の断続（13 Hzの矩形）も音量を切るだけ。
  const modulators = context.nodes.filter((node) => node.kind === "oscillator" && !audible.includes(node));
  assert.ok(modulators.some((node) => node.type === "square" && node.frequency.value === 13), "圧縮機の断続が無い");
  // 発振器から先をたどり、行き着く AudioParam が音量（gain）だけであること。
  const paramsReached = (node, seen = new Set()) => {
    if (seen.has(node)) return [];
    seen.add(node);
    return context.edges.filter((edge) => edge.from === node)
      .flatMap((edge) => ("owner" in edge.to ? [edge.to.name] : paramsReached(edge.to, seen)));
  };
  for (const modulator of modulators) {
    const reached = paramsReached(modulator);
    assert.ok(reached.length > 0 && reached.every((name) => name === "gain"), `${modulator.type} の発振器が ${reached.join(",") || "どこにも"} へつながる`);
  }
});

// 高さが 0.08% 違う線を重ねると、40 km/h で約 0.9 Hz のうなりになり、「ふえふえ」と聞こえた
// （作者 2026-12-26）。差が 20 Hz より近い2本は、耳には別々の高さでなく、強弱のうねりになる。
test("鳴っている線どうしの高さが近すぎて、うなりにならない", () => {
  const context = new FakeAudioContext();
  const sound = createRunningSound(context, context.destination, 1);
  for (let speedKmh = 5; speedKmh <= 60; speedKmh += 5) {
    applyRunningSound(sound, runningSoundMix({ ...base, speedKmh, motorLoadN: 18000 }), 0);
    const heights = audibleOscillators(context).map((tone) => tone.frequency.events.at(-1)[1]).sort((a, b) => a - b);
    heights.slice(1).forEach((hz, i) => assert.ok(hz - heights[i] > 20, `${speedKmh} km/h で ${heights[i]} Hz と ${hz} Hz`));
  }
});

test("主役の線の強さは、うねりより速い細かなざらつきで揺れ、速さは電動機の回転に付いていく", () => {
  const context = new FakeAudioContext();
  const sound = createRunningSound(context, context.destination, 1);
  const grainAt = (speedKmh) => {
    applyRunningSound(sound, runningSoundMix({ ...base, speedKmh, motorLoadN: 18000 }), 0);
    return sound.slotGrainFilter.frequency.events.at(-1)[1];
  };
  // 1秒に数回の強弱は、うねりに聞こえる。
  for (const speedKmh of [0, 5, 15, 25, 40, 60]) assert.ok(grainAt(speedKmh) >= 10, `${speedKmh} km/h`);
  assert.ok(Math.abs(grainAt(40) - runningSoundMix({ ...base, speedKmh: 40 }).motorShaftHz) < 1e-9);
  assert.ok(grainAt(40) > grainAt(25));
});

test("歯車の音程成分は電動機の回転に沿い、負荷で量が変わる", () => {
  for (const speedKmh of [15, 25, 40]) {
    const coasting = runningSoundMix({ ...base, speedKmh });
    const powering = runningSoundMix({ ...base, speedKmh, motorLoadN: 15000 });
    // 音程は速度だけで決まる。
    assert.equal(powering.gearHz, coasting.gearHz);
    assert.equal(powering.motorShaftHz, coasting.motorShaftHz);
    // 力行で大きく、惰行で引く（6 dB以上の差）。
    assert.ok(powering.meshToneGain > coasting.meshToneGain * 2, `${speedKmh} km/h`);
    // 主役の線は電流の音なので、切ると転動音に埋もれるまで落ちる（20 dB 以上）。
    assert.ok(powering.slotGain > coasting.slotGain * 10, `${speedKmh} km/h`);
  }
  // 噛み合い周波数＝ピニオン13歯×電動機回転。中間歯車37歯、大歯車64歯。
  const mix = runningSoundMix({ ...base, speedKmh: 40 });
  assert.ok(Math.abs(mix.gearHz - 13 * mix.motorShaftHz) < 1e-9);
  assert.ok(Math.abs(mix.idlerShaftHz - mix.motorShaftHz * 13 / 37) < 1e-9);
  assert.ok(Math.abs(mix.wheelHz - mix.motorShaftHz * 13 / 64) < 1e-9);
  // 車輪の回転：40 km/h、車輪510 mm で約6.9回/秒。
  assert.ok(Math.abs(mix.wheelHz - (40 / 3.6) / (Math.PI * 0.51)) < 1e-9);
});

test("音の器を作る前に音声セッションを再生用にする（iPhoneの消音スイッチ）", () => {
  const order = [];
  setNavigator({ audioSession: { set type(value) { order.push(`session:${value}`); } } });
  globalThis.AudioContext = class extends FakeAudioContext {
    constructor() { super(); order.push("context"); }
  };
  createAudioRig();
  assert.deepEqual(order, ["session:playback", "context"]);
});

test("古いiOSでは、無音の <audio> を操作の中で鳴らして再生用へ切り替える", () => {
  setNavigator({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X)", maxTouchPoints: 5 });
  const played = [];
  globalThis.Audio = class { constructor(src) { this.src = src; this.paused = true; } setAttribute() {} play() { this.paused = false; played.push(this.src); return Promise.resolve(); } pause() { this.paused = true; } };
  globalThis.AudioContext = FakeAudioContext;
  const rig = createAudioRig();
  unlockAudioRig(rig);
  assert.equal(played.length, 1);
  assert.match(played[0], /^data:audio\/wav;base64,/);
  // resume() の完了を待たずに開ける（iOSでは操作の外の resume() が次の操作まで保留される）。
  assert.equal(rig.unlocked, true);
});

/** 音の hook を描画なしで動かす。window・document の操作の監視を本物の EventTarget で受ける。 */
function mountSound(navigatorOptions) {
  setNavigator(navigatorOptions);
  globalThis.AudioContext = FakeAudioContext;
  FakeAudioContext.created = [];
  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  globalThis.addEventListener = windowEvents.addEventListener.bind(windowEvents);
  globalThis.removeEventListener = windowEvents.removeEventListener.bind(windowEvents);
  document.addEventListener = documentEvents.addEventListener.bind(documentEvents);
  document.removeEventListener = documentEvents.removeEventListener.bind(documentEvents);
  const controlsRef = { current: { audioRig: null } };
  const hook = renderHook(useSound, controlsRef);
  return { hook, controlsRef, windowEvents, documentEvents };
}

test("音を入れただけでは、断流器などの一度きりの音を鳴らさない", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hook, controlsRef } = mountSound();
  t.mock.timers.tick(0);
  const { context } = controlsRef.current.audioRig;
  const burstsBefore = context.nodes.filter((node) => node.kind === "source" && node.stopped).length;
  void hook.result.setSoundEnabled(true);
  assert.equal(context.nodes.filter((node) => node.kind === "source" && node.stopped).length, burstsBefore);
  hook.unmount();
});

test("断流器は、電流を切る時に聞こえ、入れる時はほとんど聞こえない", () => {
  setNavigator();
  globalThis.AudioContext = FakeAudioContext;
  const loudest = (closing) => {
    const rig = createAudioRig();
    const before = rig.context.nodes.length;
    playLineBreaker(rig, closing);
    return Math.max(...rig.context.nodes.slice(before).filter((node) => node.kind === "gain").map((node) => node.gain.events[0][1]));
  };
  // 差は 30 dB 以上。
  assert.ok(loudest(false) > loudest(true) * 30);
});

test("PCでは読み込みのあいだに音の器を作り、iPhone・iPadでは操作の中で作る", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pc = mountSound();
  assert.equal(FakeAudioContext.created.length, 0, "描画の中で作っている");
  t.mock.timers.tick(0);
  assert.equal(FakeAudioContext.created.length, 1, "読み込みのあいだに作っていない");
  assert.equal(pc.controlsRef.current.audioRig.context.state, "suspended", "操作の外で開けている");
  pc.hook.unmount();

  for (const navigatorOptions of [
    { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", maxTouchPoints: 5 },
    // iPadOS の Safari は Macintosh を名乗る。タッチ点の数で見分ける。
    { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 },
  ]) {
    const touch = mountSound(navigatorOptions);
    t.mock.timers.tick(10);
    assert.equal(FakeAudioContext.created.length, 0, `${navigatorOptions.userAgent} で先に作っている`);
    void touch.hook.result.setSoundEnabled(true);
    assert.equal(FakeAudioContext.created.length, 1, "音を入れる操作の中で作っていない");
    touch.hook.unmount();
  }
});

test("音の器は unmount のときだけ閉じる（版を替えても閉じない）", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hook, controlsRef } = mountSound();
  t.mock.timers.tick(0);
  const { context } = controlsRef.current.audioRig;
  void hook.result.setSoundEnabled(true);
  hook.rerender(controlsRef);
  assert.notEqual(context.state, "closed");
  hook.unmount();
  assert.equal(context.state, "closed");
  assert.equal(controlsRef.current.audioRig, null);
});

test("音が入っていれば、タッチを離したとき・画面へ戻ったときに開け直す", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { hook, controlsRef, windowEvents, documentEvents } = mountSound();
  t.mock.timers.tick(0);
  const rig = controlsRef.current.audioRig;
  void hook.result.setSoundEnabled(true);
  assert.equal(rig.context.state, "running");
  // 着信や画面ロックで止まった。
  for (const type of ["pointerup", "touchend", "click", "keydown"]) {
    rig.context.state = "interrupted";
    windowEvents.dispatchEvent(new Event(type));
    assert.equal(rig.context.state, "running", `${type} で開け直していない`);
  }
  rig.context.state = "interrupted";
  document.visibilityState = "visible";
  documentEvents.dispatchEvent(new Event("visibilitychange"));
  assert.equal(rig.context.state, "running", "画面へ戻ったときに開け直していない");
  hook.unmount();
});

test("ブレーキの空気の音は、弁を空気が通るあいだだけ鳴る（発電だけのあいだと、圧力が決まったあとは鳴らない）", () => {
  const state = createTractionState();
  Object.assign(state, { bcKpa: 0, speedKmh: 30 });
  /** `seconds` のあいだ同じ把手の位置で走らせ、空気の音の量のいちばん大きい所と、終わりの量を返す。 */
  const hold = (brakeCommand, seconds) => {
    let peak = 0;
    let gain = 0;
    for (let i = 0; i < seconds * 50; i += 1) {
      stepTraction(state, { notch: 0, brakeCommand, emergency: false, gradePercent: 0, direction: 1 }, 0.02);
      gain = runningSoundMix({
        ...base, speedKmh: state.speedKmh, bcKpa: state.bcKpa, bcFillKpaS: state.bcFillKpaS, bcReleaseKpaS: state.bcReleaseKpaS, braking: brakeCommand > 0,
      }).airValveGain;
      peak = Math.max(peak, gain);
    }
    return { peak, end: gain };
  };
  assert.equal(hold(0, 1).peak, 0);
  const fill = hold(1, 1).peak;
  assert.ok(fill > 0, "強く回しても鳴らない");
  // 止まって圧力が決まると止む。
  assert.equal(hold(1, 15).end, 0);
  // 緩めると排気が鳴り、抜けると止む。静かな所で鳴るので、込める音より大きくしない。
  const release = hold(0, 6);
  assert.ok(release.peak > 0 && release.peak <= fill, `${release.peak} / ${fill}`);
  assert.equal(release.end, 0);
  // 速さがある所の電制1は、発電だけ。
  Object.assign(state, { bcKpa: 0, speedKmh: 35 });
  hold(0.294, 0.6);
  assert.equal(hold(0.294, 2).end, 0);
});

test("転がる音：5軸が、軸の間隔だけ遅れて同じレールを踏み、読む速さは走る速さに比例する", () => {
  const gaps = AXLE_FROM_CAB_M.slice(1).map((m, i) => Number((m - AXLE_FROM_CAB_M[i]).toFixed(3)));
  assert.deepEqual(gaps, [1.5, 6.235, 6.235, 1.5]);
  const rateAt = (speedKmh) => runningSoundMix({ speedKmh, motorLoadN: 0, bcKpa: 0, bcFillKpaS: 0, bcReleaseKpaS: 0, braking: false, compressorOn: false }).railRate;
  assert.ok(Math.abs(rateAt(40) - 1) < 1e-9);
  assert.ok(Math.abs(rateAt(10) - 0.25) < 1e-9);
});

// 帯を速さで上げると、速い所で風や空気の音に聞こえた（作者 2026-12-31）。叩かれた車体と床は、物で決まる高さで響く。
test("転がる音と低い響きの帯の高さは、速さで動かない（動くのは量だけ）", () => {
  const context = new FakeAudioContext();
  const sound = createRunningSound(context, context.destination, 1);
  const moved = () => context.nodes.filter((node) => node.kind === "biquad" && node.frequency.events.length > 0);
  applyRunningSound(sound, runningSoundMix({ ...base, speedKmh: 10 }), 0);
  const tracking = moved();
  applyRunningSound(sound, runningSoundMix({ ...base, speedKmh: 40 }), 1);
  // 速さを追うのは、歯車と電動機の回転に付く帯だけ。
  assert.deepEqual(new Set(tracking), new Set([sound.gearFilter, sound.gearFilter2, sound.slotGrainFilter, sound.loadFilter]));
  const slow = runningSoundMix({ ...base, speedKmh: 10 });
  const fast = runningSoundMix({ ...base, speedKmh: 40 });
  for (const layer of ["rollingGain", "suspensionGain", "deepGain"]) {
    assert.ok(fast[layer] > slow[layer] && slow[layer] > 0, layer);
    assert.equal(runningSoundMix({ ...base, speedKmh: 0 })[layer], 0, layer);
  }
});

test("小さいスピーカーで出ない低い層は、全体の音量を抑える仕組みを通さずに出て、音の入り切りには付いていく", async () => {
  globalThis.AudioContext = FakeAudioContext;
  const { createAudioRig, playRailJoint } = await loadRuntime("audioRig.ts");
  const rig = createAudioRig();
  const { edges, destination } = rig.context;
  const next = (node) => edges.filter((edge) => edge.from === node).map((edge) => edge.to);
  /** `node` から出口までの道に compressor があるか。 */
  const squeezed = (node) => next(node).some((to) => to.kind === "compressor" || (to !== destination && squeezed(to)));
  assert.deepEqual(next(rig.low), [destination]);
  assert.ok(squeezed(rig.master));
  assert.ok(!squeezed(rig.sound.deepGain) && squeezed(rig.sound.rollingGain));
  // 継目のいちばん低い層（ばね下が弾む高さ）も同じ出口。ほかの層は master へ。
  const before = edges.length;
  playRailJoint(rig, 1, 0, { axle: 0, jointM: 25 });
  const outs = edges.slice(before).filter((edge) => edge.to === rig.low || edge.to === rig.master);
  assert.equal(outs.filter((edge) => edge.to === rig.low).length, 1);
  assert.ok(outs.filter((edge) => edge.to === rig.master).length >= 2, "小さいスピーカーで拍が残る層が無い");
});

test("発電ブレーキの間のモーターの線は、力行より控えめで、惰行よりは大きい", () => {
  const speedKmh = 30;
  const coasting = runningSoundMix({ ...base, speedKmh }).slotGain;
  const powering = runningSoundMix({ ...base, speedKmh, motorLoadN: 20000 }).slotGain;
  const braking = runningSoundMix({ ...base, speedKmh, motorLoadN: 20000, electricBrakeN: 20000 }).slotGain;
  assert.ok(braking > coasting * 3 && braking < powering, `${coasting} / ${braking} / ${powering}`);
});

test("戸が走る音は、戸板が動いている間だけ鳴り、大きさが戸の速さに付く", () => {
  const still = runningSoundMix({ ...base, speedKmh: 0 });
  const slow = runningSoundMix({ ...base, speedKmh: 0, doorSpeed: 0.13 });
  const fast = runningSoundMix({ ...base, speedKmh: 0, doorSpeed: 1 });
  assert.equal(still.doorRollGain, 0);
  assert.ok(fast.doorRollGain > slow.doorRollGain && slow.doorRollGain > 0);
});
