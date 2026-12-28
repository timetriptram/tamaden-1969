import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { dataVersions, startupFiles } from "../../../build/data-manifest-vite-plugin.ts";
import { dataUrl } from "../../../content/tamaden-1969/runtime/dataUrl.ts";
import { TRAIN_ASSETS } from "../../../content/tamaden-1969/runtime/deviceBudget.ts";
import { startupFileBytes, startupFirst, startupIndexes, startupPlan } from "../../../content/tamaden-1969/runtime/startupPlan.ts";
import { packArrays, unpackArrays } from "../../../content/tamaden-1969/runtime/packedMesh.ts";
import { createStartupPrefetch, PREFETCH_ITEM_WAIT_MS, trafficLabel } from "../../../content/tamaden-1969/runtime/startupPrefetch.ts";

const publicDirectory = join(import.meta.dirname, "../../../public");
const root = join(publicDirectory, "tamaden-1969");
const files = startupFiles(publicDirectory);
const planAt = (distanceM, landmarkIndexName = "index-all.json", deviceKind = "tablet") => {
  const input = { distanceM, landmarkIndexName, deviceKind };
  const indexes = new Map(startupIndexes(input).map((path) => [path, JSON.parse(readFileSync(join(root, path), "utf8"))]));
  return startupPlan(input, files, indexes);
};

test("データのフォルダには必ず印が付き、中身が違えば印も違う", () => {
  const versions = dataVersions(publicDirectory);
  const folders = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => entry.parentPath.slice(root.length + 1));
  for (const folder of new Set(folders)) {
    const url = dataUrl(`/tamaden-1969/${folder ? `${folder}/` : ""}x.json`, versions);
    assert.match(url, /\?v=[0-9a-f]{8}$/, `${folder} に印が無いと、差し替えた後も古い物が残る`);
  }
  assert.equal(new Set(Object.values(versions)).size, Object.keys(versions).length);
  assert.equal(dataUrl("/og.png", versions), "/og.png");
});

test("先取りの一覧は、どの距離でも在るファイルだけで、大きさが分かっている", () => {
  const bytes = startupFileBytes(files);
  for (const distanceM of [0, 655, 1676, 3200]) {
    const plan = planAt(distanceM);
    assert.equal(new Set(plan).size, plan.length);
    for (const path of plan) {
      assert.ok(existsSync(join(root, path)), path);
      assert.ok(bytes.get(path) > 0, path);
    }
  }
});

test("渋谷では、遠景用と近くの棟と高架を写真ごと先取りする", () => {
  const plan = new Set(planAt(0));
  const nearest = JSON.parse(readFileSync(join(root, "modern/landmarks/index-all.json"), "utf8")).landmarks.find((item) => item.routeRangeM[0] === 0);
  assert.ok(plan.has(`modern/landmarks/${nearest.path}`));
  assert.ok(plan.has("modern/landmarks-far/tile-0.json"));
  assert.ok([...plan].some((path) => /^modern\/elevated\/.*\.ktx2$/.test(path)));
  assert.ok(![...plan].some((path) => /\.jpe?g$/.test(path)), "JPEG は読まない");
});

test("「最高画質」のほかの段は、奥の棟の写真を先取りしない。ほかの物は変わらない", () => {
  const pc = planAt(250, "index-all.json", "pc");
  for (const kind of ["tablet", "phone", "light"]) {
    const plan = new Set(planAt(250, "index-all.json", kind));
    const dropped = pc.filter((path) => !plan.has(path));
    assert.ok([...plan].every((path) => pc.includes(path)));
    assert.ok(dropped.length > 0);
    assert.ok(dropped.every((path) => path.startsWith("modern/landmarks/")), "遠景用は残す（奥の棟はそちらが立つ）");
  }
});

const port = () => { const posted = []; return { posted, post: (message) => posted.push(message) }; };
const buffer = (n) => new ArrayBuffer(n);

test("届いた物は1度だけ渡す", async () => {
  const prefetch = createStartupPrefetch(port());
  prefetch.receive({ type: "list", items: [["a.json", 10]], complete: true });
  prefetch.receive({ type: "begin", path: "a.json" });
  prefetch.receive({ type: "done", path: "a.json", buffer: buffer(4), wireBytes: 10 });
  assert.equal((await prefetch.take("/tamaden-1969/a.json")).byteLength, 4);
  assert.equal(await prefetch.take("/tamaden-1969/a.json"), null);
});

test("取りに行っている途中の物は待ち、まだ始めていない物は使う側に任せる", async () => {
  const wire = port();
  const prefetch = createStartupPrefetch(wire);
  prefetch.receive({ type: "list", items: [["a.json", 10], ["b.json", 20]], complete: true });
  prefetch.receive({ type: "begin", path: "a.json" });
  const waiting = prefetch.take("/tamaden-1969/a.json");
  assert.equal(await prefetch.take("/tamaden-1969/b.json"), null);
  assert.deepEqual(wire.posted, [{ type: "skip", path: "b.json" }]);
  prefetch.receive({ type: "done", path: "a.json", buffer: null, wireBytes: 0 });
  assert.equal(await waiting, null, "届かなければ null。使う側が自分で読む");
});

test("大きな物は、使う側が決めた長さまで途中の物を待つ", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const prefetch = createStartupPrefetch({ post: () => {} });
  prefetch.receive({ type: "list", items: [["big.tree", 4]], complete: true });
  prefetch.receive({ type: "begin", path: "big.tree" });
  const waiting = prefetch.take("/tamaden-1969/big.tree", 90_000);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(PREFETCH_ITEM_WAIT_MS * 2);
  prefetch.receive({ type: "done", path: "big.tree", buffer: new ArrayBuffer(4), wireBytes: 4 });
  assert.equal((await waiting).byteLength, 4);
});

test("一覧が来なくても、読み込みを止め続けない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const prefetch = createStartupPrefetch(port());
  const taken = prefetch.take("/tamaden-1969/a.json");
  t.mock.timers.tick(3_000);
  assert.equal(await taken, null);
});

test("閉じたら始めていない物をやめ、待っている物は届けば渡す", async () => {
  const wire = port();
  const prefetch = createStartupPrefetch(wire);
  prefetch.receive({ type: "list", items: [["a.json", 10], ["b.json", 10]], complete: true });
  prefetch.receive({ type: "begin", path: "a.json" });
  const waiting = prefetch.take("/tamaden-1969/a.json");
  await Promise.resolve();
  prefetch.end();
  assert.deepEqual(wire.posted, [{ type: "stop" }]);
  prefetch.receive({ type: "done", path: "a.json", buffer: buffer(2), wireBytes: 10 });
  assert.equal((await waiting).byteLength, 2);
  assert.equal(await prefetch.take("/tamaden-1969/b.json"), null);
});

test("通信量は回線を通った分だけを数え、端末に残っていた分は全体から引く", () => {
  const prefetch = createStartupPrefetch(port());
  prefetch.receive({ type: "list", items: [["i.json", 1_000_000]], complete: false });
  assert.equal(trafficLabel(prefetch.traffic(), 0, "ja"), "", "全体が分かるまで出さない");
  prefetch.receive({ type: "list", items: [["a", 12_000_000], ["b", 3_000_000]], complete: true });
  prefetch.receive({ type: "done", path: "i.json", buffer: null, wireBytes: 1_000_000 });
  assert.equal(trafficLabel(prefetch.traffic(), 2_000_000, "ja"), "3.0 / 18 MB");
  prefetch.receive({ type: "done", path: "a", buffer: null, wireBytes: 0 });
  assert.equal(trafficLabel(prefetch.traffic(), 2_000_000, "ja"), "3.0 / 6.0 MB");
  prefetch.receive({ type: "done", path: "b", buffer: null, wireBytes: 3_000_000 });
  assert.equal(trafficLabel(prefetch.traffic(), 2_000_000, "ja"), "6.0 MB 完了");
  assert.equal(trafficLabel({ doneBytes: 0, totalBytes: 0, finished: true }, 0, "ja"), "保存済み");
});

test("スリープをまたいで返らない物は、使う側が自分で読む。戻ったあとに届いた物は使う", async () => {
  const prefetch = createStartupPrefetch(port());
  prefetch.receive({ type: "list", items: [["waited.ktx2", 10], ["hung.ktx2", 10], ["late.ktx2", 10]], complete: true });
  for (const path of ["waited.ktx2", "hung.ktx2", "late.ktx2"]) prefetch.receive({ type: "begin", path });
  const waited = prefetch.take("/tamaden-1969/waited.ktx2");
  await Promise.resolve();
  prefetch.resumed();
  assert.equal(await waited, null, "待ち続けると、その層の読み込みが止まる");
  assert.equal(await prefetch.take("/tamaden-1969/hung.ktx2"), null);
  prefetch.receive({ type: "done", path: "late.ktx2", buffer: buffer(4), wireBytes: 10 });
  assert.equal((await prefetch.take("/tamaden-1969/late.ktx2")).byteLength, 4);
  assert.equal(prefetch.traffic().finished, true, "使う側へ任せた物を、先取りの残りに数えている");
});

test("詰めた形は、負の数も大きな飛びも、元の値のまま戻る", () => {
  const positions = [-44944, 0, 44251, 44251, -1, -44944];
  const indices = [0, 265421, 1, 2, 65536, 3];
  const back = unpackArrays(packArrays([{ values: positions, stride: 3 }, { values: indices, stride: 1 }]), [["positions", 6, 3], ["indices", 6, 1]]);
  assert.deepEqual([...back.positions], positions);
  assert.deepEqual([...back.indices], indices);
  assert.throws(() => unpackArrays(new Uint8Array(3), [["positions", 6, 3]]), /大きさが違う/);
});

test("先取りする電車は、端末の種類の1つだけ", () => {
  const trains = (deviceKind) => startupFirst({ distanceM: 0, landmarkIndexName: "index-all.json", deviceKind }, files).filter((path) => path.endsWith(".tree"));
  for (const kind of ["light", "phone", "tablet", "pc"]) assert.deepEqual(trains(kind), [TRAIN_ASSETS[kind].path]);
});
