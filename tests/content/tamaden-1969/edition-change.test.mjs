import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createEditionChange } from "../../../content/tamaden-1969/runtime/editionChange.ts";
import { DEFAULT_SCENARIO_ID, SCENARIO_RUNTIME_PROFILES, scenarioProfile } from "../../../content/tamaden-1969/runtime/scenarioRuntime.ts";

/** 開いたときの版でない方。版を替える試しはこちらへ替える。 */
const OTHER_SCENARIO_ID = SCENARIO_RUNTIME_PROFILES.find((profile) => profile.id !== DEFAULT_SCENARIO_ID).id;
import { installFakeDom } from "./fakeDom.mjs";
import { renderHook } from "./fakeReact.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

// 版の切り替え。WebGPU を使わず、three.js の Group だけで振る舞いを確かめる。

const box = new THREE.BoxGeometry(1, 1, 1);
const meshAt = (name, z = 0) => {
  const mesh = new THREE.Mesh(box, new THREE.MeshBasicMaterial());
  mesh.name = name;
  mesh.position.set(0, 0, z);
  return mesh;
};

function setup(options = {}) {
  const worldRoot = new THREE.Group();
  const disposed = new Set();
  const change = createEditionChange({ worldRoot, dispose: (root) => disposed.add(root), ...options });
  // 層が組み立てたつもりで、いまの版に物を1つ吊る。
  const build = (name) => {
    const root = new THREE.Group();
    root.name = name;
    root.add(meshAt(`${name}-mesh`));
    assert.equal(change.attach(change.instanceId(), root), true);
    return root;
  };
  // 版を替える（changeEdition がすること）。
  const changeTo = (id) => {
    change.begin(id);
    return change.wake(id);
  };
  return { worldRoot, disposed, change, build, changeTo };
}

test("切り替えた後に届いた前の版の読み込みは吊らずに捨て、その版を欠けたまま眠らせない", () => {
  const { worldRoot, disposed, change, build, changeTo } = setup();
  changeTo("1969");
  const fabric = build("1969-fabric");
  const started1969 = change.instanceId();
  change.begin("2025", true);
  const late = new THREE.Group();
  assert.equal(change.attach(started1969, late), false);
  assert.ok(disposed.has(late));
  assert.ok(!worldRoot.children.includes(late));
  assert.equal(change.isSleeping("1969"), false);
  assert.ok(disposed.has(fabric));
  assert.ok(!worldRoot.children.includes(fabric));
});

test("眠っている版の番号で届いた読み込みは、その版を片付けさせる", () => {
  const { disposed, change, build, changeTo } = setup();
  changeTo("1969");
  const fabric = build("1969-fabric");
  const started1969 = change.instanceId();
  changeTo("2025");
  assert.equal(change.isSleeping("1969"), true);
  assert.equal(change.attach(started1969, new THREE.Group()), false);
  assert.equal(change.isSleeping("1969"), false);
  assert.ok(disposed.has(fabric));
});

test("眠らせた版を起こすと実体番号ごと戻り、その版の読み込みは捨てられない", () => {
  const { change, build, changeTo } = setup();
  changeTo("1969");
  build("1969-fabric");
  const instance1969 = change.instanceId();
  changeTo("2025");
  build("2025-buildings");
  const instance2025 = change.instanceId();
  assert.notEqual(instance2025, instance1969);
  assert.equal(changeTo("1969"), true);
  assert.equal(change.instanceId(), instance1969);
  assert.equal(change.attach(instance1969, new THREE.Group()), true);
  // 番号は使い回さない。次に新しく組む版は、どの版とも違う番号を持つ。
  change.begin("2025-again", true);
  assert.ok(![instance1969, instance2025].includes(change.instanceId()));
});

test("起こした版は、もともと隠れていた枝と、隠していた共有の物だけを隠し直す", () => {
  const { worldRoot, build, changeTo } = setup();
  const ribbon = meshAt("shared-ribbon");
  const lamp = meshAt("shared-lamp");
  worldRoot.add(ribbon, lamp);
  changeTo("1969");
  const root = build("1969-fabric");
  const retired = meshAt("1969-retired-sidewalk");
  root.add(retired);
  retired.visible = false;
  ribbon.visible = false;
  changeTo("2025");
  // 2025年版のあいだは、1969年版が隠していた共有の物も見える。
  assert.equal(ribbon.visible, true);
  assert.ok(!worldRoot.children.includes(root));
  changeTo("1969");
  assert.ok(worldRoot.children.includes(root));
  assert.equal(root.getObjectByName("1969-fabric-mesh").visible, true);
  assert.equal(retired.visible, false);
  assert.equal(ribbon.visible, false);
  assert.equal(lamp.visible, true);
});

test("走行位置を見る層は、登録したときと起こしたときに、いまの距離程へ合わせる", () => {
  const { change, build, changeTo } = setup();
  changeTo("1969");
  build("1969-fabric");
  change.updateAlong(420);
  const seen = [];
  change.followAlong(change.instanceId(), (along_m) => seen.push(along_m));
  assert.deepEqual(seen, [420]);
  changeTo("2025");
  // 眠っているあいだは呼ばれない。
  change.updateAlong(900);
  assert.deepEqual(seen, [420]);
  changeTo("1969");
  assert.deepEqual(seen, [420, 900]);
  change.updateAlong(910);
  assert.deepEqual(seen, [420, 900, 910]);
});

test("眠らせる数が上限を超えたら、いちばん前に眠らせた版から片付ける", () => {
  for (const maxSleeping of [1, 2]) {
    const { disposed, change, build, changeTo } = setup({ maxSleeping });
    const roots = {};
    for (const id of ["a", "b", "c", "d"]) {
      changeTo(id);
      roots[id] = build(id);
    }
    changeTo("e");
    const asleep = ["a", "b", "c", "d"].filter((id) => change.isSleeping(id));
    assert.equal(asleep.length, maxSleeping, `maxSleeping ${maxSleeping}`);
    // 残るのは後から眠らせた版、片付くのは前に眠らせた版。
    assert.deepEqual(asleep, ["a", "b", "c", "d"].slice(4 - maxSleeping));
    for (const id of ["a", "b", "c", "d"]) assert.equal(disposed.has(roots[id]), !asleep.includes(id), `${maxSleeping} ${id}`);
  }
});

test("替えると前の版はすぐ場面から外れ、新しい版だけが残る", () => {
  const { worldRoot, change, changeTo, build } = setup();
  changeTo("1969");
  const old = build("1969-fabric");
  changeTo("2025");
  const fresh = build("2025-buildings");
  assert.ok(!worldRoot.children.includes(old));
  assert.ok(worldRoot.children.includes(fresh));
  assert.equal(change.isSleeping("1969"), true);
  // 戻すと、眠らせた物がそのまま戻り、2025年版は外れる。
  assert.equal(changeTo("1969"), true);
  assert.ok(worldRoot.children.includes(old));
  assert.ok(!worldRoot.children.includes(fresh));
});

test("何も吊っていない版から替えるときは、前の版を眠らせない", () => {
  const { change, changeTo } = setup();
  changeTo("1969");
  changeTo("2025");
  assert.equal(change.isSleeping("1969"), false);
  assert.equal(change.activeId(), "2025");
});

// ここから下は、版の切り替えの hook（useEditionChange.ts）と、WebGL2 のリンク待ち
// （webglAsyncLink.ts）。背景タブでは requestAnimationFrame が一度も来ないので、
// 来ない rAF を置いて、タイマーだけで終わりまで進むことを見る。
const { createCanvas } = installFakeDom();
const { useEditionChange } = await loadRuntime("useEditionChange.ts", { fakeReact: true });
const { installAsyncLink } = await loadRuntime("webglAsyncLink.ts");

/**
 * setTimeout と時計を mock にする。runtime は performance.now で時間を測るので、それも mock の時計に乗せる。
 * 遅れを省いた setTimeout は、ブラウザと同じく 0 ms にする（node の mock は省いたものを拾わないことがある）。
 */
function mockClock(t) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const mocked = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delayMs = 0, ...args) => mocked(callback, delayMs, ...args);
  t.after(() => { globalThis.setTimeout = mocked; });
  t.mock.method(performance, "now", () => Date.now());
}

function mountEditionChange(t, search = "") {
  mockClock(t);
  globalThis.location = { search, href: `http://localhost:3000/${search}` };
  const frames = [];
  globalThis.requestAnimationFrame = (callback) => frames.push(callback);
  globalThis.cancelAnimationFrame = () => {};
  const controlsRef = { current: { sim: { distance: 712.5, speed: 31.2 }, cameraMode: "cab", orbit: { focalLengthMm: 24 }, scenarioId: DEFAULT_SCENARIO_ID } };
  const canvasRef = { current: createCanvas() };
  const lifecycles = [];
  const hook = renderHook(() => {
    const result = useEditionChange(controlsRef, canvasRef);
    if (lifecycles.at(-1) !== result.worldLifecycle) lifecycles.push(result.worldLifecycle);
    return result;
  });
  const changes = [];
  const scene = {
    changeEdition: (id, paced) => { changes.push({ id, paced }); return scenarioProfile(id); },
    setReviewLayer: () => {},
  };
  return { hook, controlsRef, canvas: canvasRef.current, lifecycles, changes, scene, frames };
}

test("版を替えると unloading → disposed → loading → ready とタイマーで進み、場面は changeEdition で差し替える", (t) => {
  const { hook, canvas, lifecycles, changes, scene, frames } = mountEditionChange(t);
  hook.result.connectScene(scene, DEFAULT_SCENARIO_ID, hook.result.scenarioId);
  hook.result.setWorldLifecycle("ready");
  lifecycles.length = 0;

  hook.result.changeScenario(OTHER_SCENARIO_ID);
  // 走っていた距離・速度・視点・焦点距離だけを持ち越す。
  assert.deepEqual(window.__tamadenWorldSwap.preserved, { routeDistanceM: 712.5, speedKmh: 31.2, cameraMode: "cab", cameraFocalLengthMm: 24 });
  // 背景タブでは rAF が来ない（frames に積まれるだけ）。タイマーだけを進める。
  for (let step = 0; step < 4; step += 1) t.mock.timers.tick(0);
  assert.deepEqual(lifecycles, ["unloading", "disposed", "loading", "ready"]);
  assert.equal(hook.result.scenarioId, OTHER_SCENARIO_ID);
  // 差し替えは組んだ場面の changeEdition を1度、走行中の切り替え（paced）として呼ぶだけ。
  assert.deepEqual(changes, [{ id: OTHER_SCENARIO_ID, paced: true }]);
  assert.ok(Number(canvas.dataset.editionSwapMs) >= 0, "差し替えにかかった時間を canvas に書いていない");
  assert.equal(window.__tamadenWorldState.lifecycle, "ready");
  assert.equal(window.__tamadenWorldState.worldRootName, `world-edition:${scenarioProfile(OTHER_SCENARIO_ID).worldProfile.id}`);
  // rAF は一度も要らない。
  assert.equal(frames.length, 0);
});

test("同じ年代を続けて頼んでも差し替えは1度で、終わりまで進み、そのあと元へ戻せる", (t) => {
  const { hook, changes, scene } = mountEditionChange(t);
  hook.result.connectScene(scene, DEFAULT_SCENARIO_ID, hook.result.scenarioId);
  hook.result.setWorldLifecycle("ready");
  // 画面へ出る前の、同じ関数での2度目（景色を続けてタップしたとき）。
  const { changeScenario } = hook.result;
  changeScenario(OTHER_SCENARIO_ID);
  changeScenario(OTHER_SCENARIO_ID);
  for (let step = 0; step < 6; step += 1) t.mock.timers.tick(0);
  assert.equal(hook.result.worldLifecycle, "ready");
  assert.deepEqual(changes.map((change) => change.id), [OTHER_SCENARIO_ID]);
  hook.result.changeScenario(DEFAULT_SCENARIO_ID);
  for (let step = 0; step < 6; step += 1) t.mock.timers.tick(0);
  assert.equal(hook.result.scenarioId, DEFAULT_SCENARIO_ID);
  assert.equal(hook.result.worldLifecycle, "ready");
});

test("URL で選んだ版は、rAF が来なくても hydration の後のタイマーで選ばれる", (t) => {
  const { hook, changes, scene } = mountEditionChange(t, `?scenario=${OTHER_SCENARIO_ID}`);
  hook.result.connectScene(scene, DEFAULT_SCENARIO_ID, hook.result.scenarioId);
  assert.equal(hook.result.scenarioId, DEFAULT_SCENARIO_ID, "描画の中で選んでいる（hydration が食い違う）");
  t.mock.timers.tick(0);
  assert.equal(hook.result.scenarioId, OTHER_SCENARIO_ID);
  assert.deepEqual(changes.map((change) => change.id), [OTHER_SCENARIO_ID]);
});

test("組んでいるあいだに URL の版が届いたら、つないだときに合わせる", (t) => {
  const { hook, changes, scene } = mountEditionChange(t, `?scenario=${OTHER_SCENARIO_ID}`);
  t.mock.timers.tick(0);
  hook.result.connectScene(scene, DEFAULT_SCENARIO_ID, hook.result.scenarioId);
  assert.deepEqual(changes, [{ id: OTHER_SCENARIO_ID, paced: undefined }]);
});

/** WebGL2 の backend の代わり。並列リンクの約束を、テストが手で果たす。 */
function fakeGlBackend() {
  const links = [];
  return {
    isWebGLBackend: true,
    parallel: {},
    createRenderPipeline(_renderObject, promises) {
      let finish;
      promises.push(new Promise((resolve) => { finish = resolve; }));
      links.push(() => finish());
    },
    links,
  };
}

test("リンク待ちは rAF を使わずタイマーで見て、待ちが無くなって静かになったら済む", async (t) => {
  mockClock(t);
  globalThis.requestAnimationFrame = () => { throw new Error("rAF を使った"); };
  const backend = fakeGlBackend();
  const link = installAsyncLink({ backend });
  link.arm();
  backend.createRenderPipeline({}, undefined);
  assert.equal(link.pending(), 1);
  let settled = false;
  void link.settled(500, 20_000).then(() => { settled = true; });
  t.mock.timers.tick(1000);
  await Promise.resolve();
  assert.equal(settled, false, "リンクが残っているのに済んだ");
  backend.links[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(link.pending(), 0);
  t.mock.timers.tick(600);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, true);
});

test("リンク待ちは上限を過ぎたら、待ちが残っていても済む", async (t) => {
  mockClock(t);
  const backend = fakeGlBackend();
  const link = installAsyncLink({ backend });
  link.arm();
  backend.createRenderPipeline({}, undefined);
  let settled = false;
  void link.settled(500, 20_000).then(() => { settled = true; });
  t.mock.timers.tick(19_900);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  t.mock.timers.tick(200);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, true);
  assert.equal(link.pending(), 1);
});

test("年代を替えたあとに届いた層も、始めた版へ戻ったら走行位置を受け取る", () => {
  const change = createEditionChange({ worldRoot: new THREE.Group(), dispose: () => {} });
  const seen = [];
  change.begin("1969");
  const started = change.instanceId();
  change.attach(started, new THREE.Group());
  change.begin("2025");
  change.attach(change.instanceId(), new THREE.Group());
  change.followAlong(started, (along_m) => seen.push(along_m));
  change.updateAlong(400);
  assert.deepEqual(seen, [], "2025年版のあいだは受け取らない");
  change.begin("1969");
  assert.ok(change.wake("1969"));
  assert.deepEqual(seen, [400]);
  change.updateAlong(500);
  assert.deepEqual(seen, [400, 500]);
});
