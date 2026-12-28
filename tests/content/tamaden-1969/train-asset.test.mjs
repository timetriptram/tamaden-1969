// 組んで配る電車（trainAsset.ts・frozenTree.ts）。配るファイルが今の組み立てと合っていること、読み戻した電車が
// 組んだ電車と同じに動くことを確かめる。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { ANISOTROPY_MARK } from "../../../content/tamaden-1969/scripts/lib/frozen-train.mjs";
import { assertAlike, assertShipped, shippedFile, trainPair } from "./shippedTrain.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const { TRAIN_ASSETS } = await loadRuntime("deviceBudget.ts");
const { train: built, frozen, file } = await trainPair(TRAIN_ASSETS.pc);
const { freezeTree, thawTree, withRecipe } = await loadRuntime("frozenTree.ts");
const { trainRecipes } = await loadRuntime("trainRecipes.ts");
const thaw = (anisotropy) => thawTree(file.tree, file.bytes, trainRecipes(anisotropy), anisotropy);

test("配る電車は、今の組み立てと同じ", () => {
  assertShipped({ frozen, file });
});

test("読み戻した電車を書き出すと、配る電車に戻る", () => {
  const again = freezeTree(thaw(ANISOTROPY_MARK), ANISOTROPY_MARK);
  assertAlike(JSON.parse(JSON.stringify(again.tree)), file.tree, "電車");
  assert.ok(Buffer.from(again.bytes).equals(Buffer.from(file.bytes)), "形の配列が戻らない");
});

test("頂点の位置は、組んだ電車から 0.05 mm も動かない", () => {
  const meshes = (root) => { const list = []; root.traverse((node) => { if (node.isMesh) list.push(node); }); return list; };
  const [ours, theirs] = [meshes(thaw(4)), meshes(built)];
  assert.equal(ours.length, theirs.length);
  let worst = 0;
  theirs.forEach((mesh, at) => {
    const [a, b] = [ours[at].geometry.attributes.position.array, mesh.geometry.attributes.position.array];
    assert.equal(a.length, b.length, mesh.name);
    for (let i = 0; i < b.length; i += 1) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  });
  assert.ok(worst < 0.00005, `${worst} m`);
});

test("端末の anisotropy は、組み立てに渡した絵だけに入る", () => {
  const levels = (root) => {
    const found = new Map();
    root.traverse((node) => { if (node.isMesh) for (const value of Object.values(node.material)) if (value?.isTexture) found.set(value.userData.recipe?.[0], value.anisotropy); });
    return found;
  };
  const [thawed, expected] = [levels(thaw(16)), levels(built)];
  assert.equal(thawed.size, expected.size);
  for (const [id, level] of expected) assert.equal(thawed.get(id), level === ANISOTROPY_MARK ? 16 : level, id);
});

test("読み戻した電車の、針・戸・ステップ・把手・車番が動く", async () => {
  const { poseCabControls, poseCabGauges } = await loadRuntime("deha200Interior.ts");
  const { collectDoorLeaves, collectDoorSteps, poseDoorLeaves, poseDoorSteps } = await loadRuntime("deha200Door.ts");
  const { relabelFleetNumber } = await loadRuntime("deha200Body.ts");
  /** 動かしたあとの、全部の物の置き方と、針・鍵の形。 */
  const posed = (train) => {
    poseCabGauges(train.userData.cabGauges, { bcKpa: 200, mrKpa: 700, currentA: 100 });
    poseCabControls(train.userData.cabControls, "front", 3, 0, false, -1);
    poseDoorLeaves(collectDoorLeaves(train), 0.6, 1);
    poseDoorSteps(collectDoorSteps(train), 0.6, 1);
    const relabelled = relabelFleetNumber(train, "206");
    const places = [];
    train.traverse((node) => places.push([node.name, node.visible, ...node.position.toArray(), ...node.quaternion.toArray()]));
    const needles = train.getObjectByName("cab-gauge-needles").geometry.attributes.position.array;
    const key = train.userData.cabControls.front.reverser.mesh.geometry.attributes.position.array;
    return { relabelled, leaves: collectDoorLeaves(train).length, steps: collectDoorSteps(train).length, places, needles: Array.from(needles), key: Array.from(key) };
  };
  const [ours, theirs] = [posed(thaw(4)), posed(built)];
  assert.ok(theirs.leaves > 0 && theirs.steps > 0 && theirs.relabelled > 0);
  const near = (a, b, path) => {
    if (typeof b === "number") return assert.ok(Math.abs(a - b) < 0.0001, `${path}：${a} と ${b}`);
    if (typeof b !== "object") return assert.equal(a, b, path);
    assert.equal(Object.keys(a).length, Object.keys(b).length, path);
    for (const key of Object.keys(b)) near(a[key], b[key], `${path}.${key}`);
  };
  near(ours, theirs, "動かした姿");
});

test("書き出せない物があれば、落とさずに止める", () => {
  const box = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  const withFunction = box();
  withFunction.userData.pose = () => {};
  assert.throws(() => freezeTree(withFunction, 1), /function は書き出せない/);
  const withPicture = box();
  withPicture.material.map = new THREE.Texture();
  assert.throws(() => freezeTree(withPicture, 1), /手順の無い絵/);
  withRecipe(withPicture.material.map, "絵");
  assert.doesNotThrow(() => freezeTree(withPicture, 1));
  const withDepth = box();
  withDepth.customDepthMaterial = new THREE.MeshDepthMaterial();
  assert.throws(() => freezeTree(withDepth, 1), /決めていない/);
  const outside = box();
  outside.userData.other = new THREE.Group();
  assert.throws(() => freezeTree(outside, 1), /木の外/);
});

const { loadTrain, TRAIN_FETCH_TIMEOUT_MS } = await loadRuntime("trainAsset.ts");
const { TILE_FETCH_TIMEOUT_MS } = await loadRuntime("tileFetch.ts");
const { pageResumed, pageWentHidden } = await loadRuntime("pageResume.ts");
const packed = () => new Response(shippedFile(TRAIN_ASSETS.pc));
/** 返らない要求。打ち切られたときだけ失敗する（ブラウザの fetch と同じ）。 */
const hangs = (init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("遅い回線では、街のタイルの上限を過ぎても電車のファイルを待つ", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let arrive;
  t.mock.method(globalThis, "fetch", (_url, init) => Promise.race([new Promise((resolve) => { arrive = () => resolve(packed()); }), hangs(init)]));
  const loading = loadTrain(4, "pc", { prebuilt: true });
  await settle();
  t.mock.timers.tick(TILE_FETCH_TIMEOUT_MS * 2);
  arrive();
  assert.equal((await loading).source, "prebuilt");
});

test("電車のファイルがスリープをまたいで切れたら、もう一度取りに行く", async (t) => {
  let asked = 0;
  t.mock.method(globalThis, "fetch", (_url, init) => ((asked += 1) === 1 ? hangs(init) : Promise.resolve(packed())));
  const loading = loadTrain(4, "pc", { prebuilt: true });
  await settle();
  pageWentHidden();
  pageResumed("visible");
  assert.equal((await loading).source, "prebuilt");
  assert.equal(asked, 2);
});

test("電車のファイルが上限まで届かなければ、待ち直さずにその場で組む", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(console, "warn", () => {});
  let asked = 0;
  t.mock.method(globalThis, "fetch", (_url, init) => { asked += 1; return hangs(init); });
  const loading = loadTrain(4, "pc", { prebuilt: true });
  await settle();
  t.mock.timers.tick(TRAIN_FETCH_TIMEOUT_MS);
  // 組み立ての間引きも setTimeout で区切るので、時計を戻す。
  t.mock.timers.reset();
  assert.equal((await loading).source, "built");
  assert.equal(asked, 1);
});

test("端末の種類ごとに、決めたファイルを読む", async (t) => {
  const asked = [];
  t.mock.method(globalThis, "fetch", (url) => { asked.push(new URL(url, "http://localhost").pathname); return Promise.resolve(packed()); });
  for (const kind of ["light", "tablet"]) await loadTrain(4, kind, { prebuilt: true });
  assert.deepEqual(asked, [TRAIN_ASSETS.light, TRAIN_ASSETS.tablet].map(({ path }) => `/tamaden-1969/${path}`));
});
