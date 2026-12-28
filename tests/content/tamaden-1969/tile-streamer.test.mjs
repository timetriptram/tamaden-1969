import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import test from "node:test";
import { createTileStreamer, retryDelayMs, routeRangeProximity, routeTileWindow } from "../../../content/tamaden-1969/runtime/tileStreamer.ts";
import { fetchIndexJson, fetchTileJson, memoizeUnlessNull, TILE_FETCH_TIMEOUT_MS, TileFetchError } from "../../../content/tamaden-1969/runtime/tileFetch.ts";
import { pageResumed, pageWentHidden } from "../../../content/tamaden-1969/runtime/pageResume.ts";
import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

/** 返った約束の後始末まで進める（timer を使わない）。 */
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };

/** 手で解決できる load。どの key をいつ返すかをテストが決める。 */
function deferredLoader() {
  const waiting = new Map();
  const requests = [];
  return {
    requests,
    load: (key) => new Promise((resolve, reject) => {
      requests.push(key);
      waiting.set(key, { resolve, reject });
    }),
    resolve: async (key, value) => {
      waiting.get(key).resolve(value);
      waiting.delete(key);
      await new Promise((r) => setImmediate(r));
    },
    /** 今は届かない（接続の切れ）。 */
    reject: async (key) => {
      waiting.get(key).reject(new TileFetchError(`/tiles/${key}.json`, "Load failed"));
      waiting.delete(key);
      await new Promise((r) => setImmediate(r));
    },
    inFlight: () => [...waiting.keys()],
  };
}

test("タイルの窓は中心から外へ並び、範囲外を含まない", () => {
  assert.deepEqual(routeTileWindow(600, 250, 15, 1), [2, 1, 3]);
  assert.deepEqual(routeTileWindow(0, 250, 15, 2), [0, 1, 2]);
  // 終点より先は最後のタイルへ寄せる（1969年の街路・建物の従来の扱い）。
  assert.deepEqual(routeTileWindow(99999, 250, 15, 1), [14, 13]);
  // tileCount を無限にすると寄せない。LOD3 は渋谷から離れたら何も読まない。
  assert.deepEqual(routeTileWindow(3000, 250, Infinity, 1).filter((id) => id < 4), []);
  assert.deepEqual(routeTileWindow(0, 250, 0, 1), []);
});

test("区間を持つものは近い順。中に居るものが最初に来る", () => {
  const items = [
    { id: "far", routeRangeM: [900, 950] },
    { id: "inside-long", routeRangeM: [0, 2000] },
    { id: "near", routeRangeM: [520, 560] },
    { id: "out", routeRangeM: [5000, 5100] },
  ];
  assert.deepEqual(routeRangeProximity(items, 500, 450).map((item) => item.id), ["inside-long", "near", "far"]);
});

test("窓が動いたあとに届いたタイルは載せない", async () => {
  const loader = deferredLoader();
  const attached = [];
  const streamer = createTileStreamer({
    wanted: (m) => routeTileWindow(m, 250, 10, 0),
    load: loader.load,
    isCurrent: () => true,
    attach: (key, tile) => { attached.push(key); return tile; },
  });
  streamer.update(0);
  streamer.update(1000);
  await loader.resolve(0, "tile-0");
  assert.deepEqual(attached, []);
  await loader.resolve(4, "tile-4");
  assert.deepEqual(attached, [4]);
  assert.deepEqual([...streamer.residents.keys()], [4]);
});

test("世代が変わったら何も載せず、次も取りに行かない", async () => {
  const loader = deferredLoader();
  let current = true;
  const streamer = createTileStreamer({
    wanted: () => [0, 1, 2],
    load: loader.load,
    isCurrent: () => current,
    maxInFlight: 1,
  });
  streamer.update(0);
  current = false;
  await loader.resolve(0, "tile");
  assert.equal(streamer.residents.size, 0);
  assert.deepEqual(loader.requests, [0]);
});

test("同時に取りに行く数を守り、1本終わるたびに次を投げる。同じものを2度取りに行かない", async () => {
  const loader = deferredLoader();
  const streamer = createTileStreamer({
    wanted: () => ["a", "b", "c", "d"],
    load: loader.load,
    isCurrent: () => true,
    maxInFlight: 2,
  });
  streamer.update(0);
  assert.deepEqual(loader.inFlight(), ["a", "b"]);
  await loader.resolve("a", 1);
  assert.deepEqual(loader.inFlight(), ["b", "c"]);
  // 刻みが変わらないまま再度呼ばれても、載っているものと取りに行っているものは投げない。
  streamer.update(0);
  await loader.resolve("b", 2);
  await loader.resolve("c", 3);
  await loader.resolve("d", 4);
  assert.deepEqual(loader.requests, ["a", "b", "c", "d"]);
  assert.equal(streamer.residents.size, 4);
});

test("無いと分かったもの（null）は次の update まで取りに行き直さない", async () => {
  const loader = deferredLoader();
  const streamer = createTileStreamer({
    wanted: () => ["missing", "ok"],
    load: loader.load,
    isCurrent: () => true,
    maxInFlight: 1,
  });
  streamer.update(0);
  await loader.resolve("missing", null);
  await loader.resolve("ok", 1);
  // 以前の LOD2・高架は、ここで "missing" を即座にもう一度取りに行っていた。
  assert.deepEqual(loader.requests, ["missing", "ok"]);
  assert.equal(streamer.stats().failed, 1);
  streamer.update(0);
  assert.deepEqual(loader.requests, ["missing", "ok", "missing"]);
});

test("今は届かなかったものは、止まっていても間をあけて取りに行き直し、届いたら組み直す", async (t) => {
  // 2026-12-01 iPad・モバイル回線：池尻で1969年へ替えた直後に回線が切れ、窓のタイルが全部
  // 読めなかった。以前は電車が 125 m 進むまで取りに行き直さず、止まっていると街が空のままだった。
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "info", () => {});
  const loader = deferredLoader();
  const settledWith = [];
  const streamer = createTileStreamer({
    wanted: () => [8, 9],
    load: loader.load,
    isCurrent: () => true,
    settled: (residents) => settledWith.push([...residents.keys()]),
  });
  streamer.update(2100);
  await loader.reject(8);
  await loader.reject(9);
  assert.deepEqual(loader.requests, [8, 9]);
  // 取りに行き直す待ちのあいだは「揃った」としない（起動の待ち画面もこれを見る）。
  assert.equal(streamer.settling(), true);
  assert.equal(streamer.stats().retrying, 2);
  // すぐには投げ直さない。
  t.mock.timers.tick(700);
  assert.deepEqual(loader.requests, [8, 9]);
  // 1回目の待ちは 0.75〜1.25 秒。update は呼ばない（電車は止まっている）。
  t.mock.timers.tick(600);
  assert.deepEqual(loader.requests.sort(), [8, 8, 9, 9]);
  await loader.resolve(8, "tile-8");
  await loader.resolve(9, "tile-9");
  assert.equal(streamer.settling(), false);
  assert.deepEqual(settledWith.at(-1).sort(), [8, 9]);
  assert.equal(streamer.stats().retrying, 0);
});

test("続けて届かないと間を延ばし、刻みが変わっても一斉に投げ直さない。窓から外れたものは忘れる", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "info", () => {});
  const loader = deferredLoader();
  let wanted = ["a"];
  const streamer = createTileStreamer({ wanted: () => wanted, load: loader.load, isCurrent: () => true });
  streamer.update(0);
  await loader.reject("a");
  t.mock.timers.tick(1_300);
  await loader.reject("a");
  // 2回目の待ちは 1.5〜2.5 秒。そのあいだに刻みが変わっても、"a" は待ちのまま。
  streamer.update(125);
  t.mock.timers.tick(1_400);
  assert.deepEqual(loader.requests, ["a", "a"]);
  t.mock.timers.tick(1_200);
  assert.deepEqual(loader.requests, ["a", "a", "a"]);
  await loader.reject("a");
  // 窓から外れたら忘れる。待ちの timer が切れても取りに行かない。
  wanted = ["b"];
  streamer.update(500);
  await loader.resolve("b", 1);
  t.mock.timers.tick(30_000);
  assert.deepEqual(loader.requests, ["a", "a", "a", "b"]);
  assert.equal(streamer.stats().retrying, 0);
});

test("スリープの前に始めて返らないものは、起きたら取りに行き直し、揃ったら組み直す", async () => {
  // 2026-12-03 iPad：途中まで乗ってスリープさせ、起こすと先の街が読まれないままだった。
  // 止める直前に出した要求は、起きても成功も失敗も返さないことがある。
  const attempts = [];
  const load = (key) => new Promise((resolve) => attempts.push({ key, resolve }));
  const settledWith = [];
  const attached = [];
  const streamer = createTileStreamer({
    wanted: () => [3, 4],
    load,
    isCurrent: () => true,
    maxInFlight: 1,
    attach: (key, tile) => { attached.push(key); return tile; },
    settled: (residents) => settledWith.push([...residents.keys()]),
  });
  streamer.update(800);
  assert.deepEqual(attempts.map((a) => a.key), [3]);
  pageWentHidden();
  pageResumed("visible");
  // 3 の前の1回は返らないとみなして、もう一度取りに行く。上限 1 でも塞がない。
  assert.deepEqual(attempts.map((a) => a.key), [3, 3]);
  attempts[1].resolve("tile-3");
  await flush();
  attempts[2].resolve("tile-4");
  await flush();
  assert.equal(streamer.settling(), false);
  assert.deepEqual(settledWith.at(-1).sort(), [3, 4]);
  // 見切った前の1回が後から返っても、2枚目は載せない。
  attempts[0].resolve("tile-3-late");
  await flush();
  assert.deepEqual(attached, [3, 4]);
  assert.equal(streamer.residents.get(3), "tile-3");
});

test("眠っている版のあいだにスリープしても、起こしたら取りに行き直す", () => {
  const requests = [];
  let current = true;
  const streamer = createTileStreamer({
    wanted: () => ["x"],
    load: (key) => { requests.push(key); return new Promise(() => {}); }, // 返らない
    isCurrent: () => current,
    maxInFlight: 1,
  });
  streamer.update(0);
  current = false;
  pageWentHidden();
  pageResumed("visible");
  assert.deepEqual(requests, ["x"], "眠っているあいだは取りに行かない");
  current = true;
  streamer.update(0);
  assert.deepEqual(requests, ["x", "x"]);
});

test("見切った前の1回が先に返れば、それを載せる。起きてから始めたものは見切らない", async () => {
  const attempts = [];
  const load = (key) => new Promise((resolve) => attempts.push({ key, resolve }));
  const attached = [];
  const streamer = createTileStreamer({
    wanted: () => ["x"],
    load,
    isCurrent: () => true,
    attach: (key, tile) => { attached.push(tile); return tile; },
  });
  streamer.update(0);
  pageWentHidden();
  pageResumed("visible");
  assert.equal(attempts.length, 2);
  // 回線が戻った知らせや、2度目の「見えた」では、起きてから始めた1回を見切らない。
  pageResumed("online");
  pageResumed("visible");
  assert.equal(attempts.length, 2);
  attempts[0].resolve("late");
  await flush();
  assert.deepEqual(attached, ["late"]);
  attempts[1].resolve("fresh");
  await flush();
  assert.deepEqual(attached, ["late"]);
  assert.equal(streamer.settling(), false);
});

test("取りに行き直す待ちは、起きたとき・回線が戻ったときに今すぐ投げる", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  t.mock.method(console, "info", () => {});
  const loader = deferredLoader();
  const streamer = createTileStreamer({ wanted: () => ["a", "b"], load: loader.load, isCurrent: () => true });
  streamer.update(0);
  await loader.reject("a");
  await loader.reject("b");
  assert.deepEqual(loader.requests, ["a", "b"]);
  pageResumed("online");
  assert.deepEqual(loader.requests, ["a", "b", "a", "b"]);
  await loader.resolve("a", 1);
  await loader.resolve("b", 2);
  assert.equal(streamer.settling(), false);
  // 待ちの timer は止めたので、あとから同じものをもう一度投げない。
  t.mock.timers.tick(30_000);
  assert.equal(loader.requests.length, 4);
});

test("読み込みは、スリープをまたいで返らないものと、時間切れのものを「今は届かない」にする", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // 返らない fetch。打ち切られたときだけ失敗する（ブラウザの fetch と同じ）。
  t.mock.method(globalThis, "fetch", (url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
  }));
  const beforeSleep = fetchTileJson("/before.json");
  pageWentHidden();
  pageResumed("visible");
  await assert.rejects(beforeSleep, (error) => error instanceof TileFetchError && /スリープ/.test(error.reason));
  // 起きてから始めたものは、起きた知らせでは打ち切らない。時間切れで打ち切る。
  const afterWake = fetchTileJson("/after.json");
  let done = false;
  afterWake.catch(() => {}).finally(() => { done = true; });
  pageResumed("visible");
  await flush();
  assert.equal(done, false);
  t.mock.timers.tick(TILE_FETCH_TIMEOUT_MS);
  await assert.rejects(afterWake, (error) => error instanceof TileFetchError && /秒たっても返らなかった/.test(error.reason));
});

test("メモリの回収のあとでも、スリープをまたいで返らない読み込みを打ち切る", async (t) => {
  t.mock.method(globalThis, "fetch", (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason));
  }));
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc");
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    collect();
  }
  let failed = false;
  fetchTileJson("/after-gc.json").catch(() => { failed = true; });
  await flush();
  pageWentHidden();
  pageResumed("visible");
  await flush();
  assert.equal(failed, true);
});

test("取りに行き直すまでの間は 1・2・4・8 秒、そのあとは 15 秒を上限に ±25%", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((attempt) => retryDelayMs(attempt, () => 0.5)), [1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
  assert.equal(retryDelayMs(1, () => 0), 750);
  assert.equal(retryDelayMs(6, () => 1), 18_750);
});

test("読み込みは 404 を「無い」、接続の切れ・5xx・切れた本文を「今は届かない」に分ける", async (t) => {
  const respond = new Map([
    ["/absent.json", () => new Response("not found", { status: 404 })],
    ["/busy.json", () => new Response("busy", { status: 503 })],
    ["/cut.json", () => new Response('{"roads": [', { status: 200 })],
    ["/ok.json", () => new Response('{"roads": []}', { status: 200 })],
    ["/offline.json", () => { throw new TypeError("Load failed"); }],
  ]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, priority: init?.priority });
    return respond.get(url)();
  });
  assert.equal(await fetchTileJson("/absent.json"), null);
  assert.deepEqual(await fetchTileJson("/ok.json", { priority: "high" }), { roads: [] });
  assert.equal(requests.at(-1).priority, "high");
  for (const url of ["/busy.json", "/cut.json", "/offline.json"]) {
    await assert.rejects(fetchTileJson(url), (error) => error instanceof TileFetchError && error.url === url);
  }
});

test("索引は届かなければその場で取りに行き直し、届かなかった null は覚えない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  let online = false;
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    if (!online) throw new TypeError("Load failed");
    return new Response('{"tiles": []}', { status: 200 });
  });
  const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
  const loadIndex = memoizeUnlessNull(() => fetchIndexJson("/index.json"));
  const first = loadIndex();
  // 1・2・4・8 秒あけて4回取りに行き直し、届かなければ null。
  for (const ms of [1_000, 2_000, 4_000, 8_000]) {
    await flush();
    t.mock.timers.tick(ms);
  }
  assert.equal(await first, null);
  assert.equal(calls, 5);
  online = true;
  assert.deepEqual(await loadIndex(), { tiles: [] });
  assert.equal(calls, 6);
  // 届いたものは覚える。
  assert.deepEqual(await loadIndex(), { tiles: [] });
  assert.equal(calls, 6);
});

test("settled は欲しいものが揃ってから、変わったときに1回だけ呼ぶ", async () => {
  const loader = deferredLoader();
  const settledWith = [];
  let window = [0, 1];
  const streamer = createTileStreamer({
    wanted: () => window,
    load: loader.load,
    isCurrent: () => true,
    settled: (residents) => settledWith.push([...residents.keys()].sort()),
  });
  streamer.update(0);
  await loader.resolve(0, "a");
  assert.deepEqual(settledWith, []);
  await loader.resolve(1, "b");
  assert.deepEqual(settledWith, [[0, 1]]);
  // 何も変わらない update では呼ばない。
  streamer.update(0);
  assert.deepEqual(settledWith, [[0, 1]]);
  // 外すだけで足りないものが無ければ、その場で組み直す。
  window = [1];
  streamer.update(0);
  assert.deepEqual(settledWith, [[0, 1], [1]]);
  // 外したうえで新しいものを待つあいだは組み直さない。
  window = [2];
  streamer.update(0);
  assert.deepEqual(settledWith, [[0, 1], [1]]);
  await loader.resolve(2, "c");
  assert.deepEqual(settledWith, [[0, 1], [1], [2]]);
});

test("窓から外れたものは detach で片付ける", () => {
  const detached = [];
  const streamer = createTileStreamer({
    wanted: (m) => (m < 100 ? ["x"] : []),
    load: async () => "tile",
    isCurrent: () => true,
    detach: (key) => detached.push(key),
  });
  streamer.update(0);
  return new Promise((r) => setImmediate(r)).then(() => {
    streamer.update(500);
    assert.deepEqual(detached, ["x"]);
    assert.equal(streamer.residents.size, 0);
  });
});

test("各editionの読み先はシナリオが宣言し、public に実在する", async () => {
  const { readFile, access } = await import("node:fs/promises");
  const root = new URL("../../../", import.meta.url);
  const read = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
  for (const id of ["tamaden-1969", "tamaden-2025"]) {
    const scenario = await read(`content/tamaden-1969/data/scenarios/${id}.json`);
    for (const layer of scenario.worldLayers) {
      if (layer.package) await access(new URL(`public${layer.package}`, root));
      if (layer.tiles) {
        await access(new URL(`public${layer.tiles}streets-index.json`, root));
        await access(new URL(`public${layer.tiles}buildings-index.json`, root));
      }
    }
  }
});

test("1969年の街路・建物のタイルは、レンダラに書いた URL ではなく、シナリオが宣言した所から読む", async () => {
  const requested = servePublicFiles();
  const harness = await createEditionLayerContext("tamaden-1969");
  const spec = harness.spec("corridor-fabric");
  assert.ok(spec?.tiles, "1969年版の回廊の層がタイルの置き場を宣言していない");
  const { buildCorridorFabricLayer } = await loadRuntime("layers/corridorFabricLayer.ts");
  buildCorridorFabricLayer(harness.ctx, spec);
  await settle();
  for (const update of harness.updaters) update(1600);
  await settle();
  const tiles = requested.filter((path) => /\/(streets|buildings)[-\w]*\.json$/.test(path) && !path.includes("/modern/"));
  assert.ok(tiles.some((path) => /streets/.test(path)) && tiles.some((path) => /buildings/.test(path)), tiles.join(", "));
  for (const path of tiles) assert.ok(path.startsWith(spec.tiles), `${path} が宣言（${spec.tiles}）の外`);
});
