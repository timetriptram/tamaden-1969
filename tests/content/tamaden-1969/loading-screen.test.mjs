import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  INITIAL_LOADING_STATE,
  STARTUP_FINISH_LIMIT_MS,
  TOWN_WAIT_LIMIT_MS,
  advanceStartupFinish,
  behindProgress,
  canDismissLoading,
  createLoadingStore,
  loadSegments,
  loadingFill,
  loadingFraction,
  loadingLabel,
  resetStartupLoads,
  startupLoadProgress,
  townWithin,
  trackStartupLoad,
} from "../../../content/tamaden-1969/runtime/loadingProgress.ts";
import { ONES, TENS, countKeyframes, creepAt, percentAt, percentSteps, stripTransform } from "../../../content/tamaden-1969/runtime/loadingCreep.ts";
import { createTileStreamer } from "../../../content/tamaden-1969/runtime/tileStreamer.ts";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("待ち画面の区切りは起動の順に並び、重みの合計は100", () => {
  const segments = loadSegments(2);
  assert.deepEqual(segments.map((segment) => segment.id), ["program", "base", "world", "train", "oncoming-0", "oncoming-1", "finish", "frame", "town", "prepare", "other", "warm"]);
  assert.equal(Math.round(segments.reduce((sum, segment) => sum + segment.weight, 0)), 100);
  // 対向列車の本数が変わっても、合計と並びは崩れない。
  assert.equal(Math.round(loadSegments(3).reduce((sum, segment) => sum + segment.weight, 0)), 100);
  assert.equal(loadSegments(0).filter((segment) => segment.id.startsWith("oncoming-")).length, 1);
  for (const segment of segments) assert.ok(segment.label.length > 0, segment.id);
});

test("幕が開いたあとの用意の進みは、段が進むあいだ戻らない", () => {
  const segments = loadSegments(2);
  const steps = [["prepare", "idle", 0], ["prepare", "idle", 0.5], ["prepare", "idle", 1], ["other", "idle", 1], ["other", "loading", 1], ["other", "draw", 1], ["other", "done", 1], ["warm", "done", 1], ["link", "done", 1]];
  let previous = 0;
  for (const [stage, otherPhase, waited] of steps) {
    const fraction = loadingFraction({ segment: null, ...behindProgress(stage, otherPhase, waited) }, segments);
    assert.ok(fraction >= previous, `${stage} ${otherPhase}: ${previous} → ${fraction}`);
    previous = fraction;
  }
});

test("帯の塗りは、区切りの中でも伸び続け、次の区切りを追い越さず、戻らない", () => {
  const segments = loadSegments(2);
  let previous = 0;
  segments.forEach((segment, index) => {
    for (const within of [0, 0.5, 1]) {
      const state = { segment: segment.id, within };
      const { fraction, seconds } = loadingFill(state, segments);
      assert.ok(fraction >= loadingFraction(state, segments), `${segment.id}: 済んだ分より短い`);
      if (within < 1) assert.ok(fraction > loadingFraction(state, segments) && seconds > 5, `${segment.id}: 止まって見える`);
      const next = segments[index + 1];
      if (next) assert.ok(fraction <= loadingFraction({ segment: next.id, within: 0 }, segments) + 1e-9, `${segment.id}: 次の区切りを追い越す`);
      assert.ok(fraction >= previous - 1e-9, `${segment.id}: ${previous} → ${fraction}`);
      previous = fraction;
    }
  });
  assert.equal(loadingFill({ segment: null, within: 1 }, segments).fraction, 1);
});

test("進みは区切りを進むほど増え、終われば1", () => {
  const segments = loadSegments(2);
  assert.equal(loadingFraction(INITIAL_LOADING_STATE, segments), 0);
  let previous = -1;
  for (const segment of segments) {
    for (const within of [0, 0.5, 1]) {
      const fraction = loadingFraction({ segment: segment.id, within }, segments);
      assert.ok(fraction >= previous, `${segment.id} ${within}`);
      previous = fraction;
    }
  }
  assert.equal(loadingFraction({ segment: null, within: 1 }, segments), 1);
  // 幕が開いたあとも裏の用意が残っていれば、幕の続きから数える。
  for (const id of ["prepare", "other", "warm"]) assert.equal(loadingFraction({ segment: null, within: 0.5, behind: id }, segments), loadingFraction({ segment: id, within: 0.5 }, segments));
  // 区切りの中の進みは0–1に収める。
  assert.equal(loadingFraction({ segment: "town", within: 5 }, segments), loadingFraction({ segment: "town", within: 1 }, segments));
  // 幕が開いたあとの画の下の帯も、裏で続いている段の言葉を出す。
  assert.equal(loadingLabel({ segment: null, within: 0, behind: "warm" }, segments), loadingLabel({ segment: "warm", within: 0 }, segments));
  assert.equal(loadingLabel({ segment: null, within: 1 }, segments), "準備ができました");
});

test("帯の言葉に出る街は年代の2回だけで、始めに乗る年代が先に来る", () => {
  for (const [start, other] of [["2025", "1969"], ["1969", "2025"]]) {
    const towns = loadSegments(2, "ja", start).map((segment) => segment.label).filter((label) => label.includes("街"));
    assert.deepEqual([...new Set(towns)].map((label) => label.slice(0, 4)), [start, other]);
  }
});

test("起点の街の進みは、欲しいタイルのうち済んだものの割合", () => {
  assert.equal(townWithin({ wanted: 0, done: 0 }), 0);
  assert.equal(townWithin({ wanted: 4, done: 1 }), 0.25);
  assert.equal(townWithin({ wanted: 4, done: 9 }), 1);
});

test("最初の1frameを描き、街が揃ったら閉じる。揃わなくても上限で閉じる", () => {
  assert.equal(canDismissLoading({ firstFrameDrawn: false, settling: false, sinceReadyMs: 0 }), false);
  assert.equal(canDismissLoading({ firstFrameDrawn: true, settling: true, sinceReadyMs: 1000 }), false);
  assert.equal(canDismissLoading({ firstFrameDrawn: true, settling: false, sinceReadyMs: 1000 }), true);
  assert.equal(canDismissLoading({ firstFrameDrawn: true, settling: true, sinceReadyMs: TOWN_WAIT_LIMIT_MS }), true);
  // 1frameも描いていないのに、時間だけで閉じない。
  assert.equal(canDismissLoading({ firstFrameDrawn: false, settling: false, sinceReadyMs: TOWN_WAIT_LIMIT_MS * 2 }), false);
});

test("街が揃ったら、1969年版を作り終え、もう一方の年代を描いて戻し、全部を1度描き、リンクを待ってから閉じる", () => {
  const input = { townReady: false, prepared: false, otherDrawn: false, warmDrawn: false, linked: false, sinceFinishStartMs: 0 };
  assert.equal(advanceStartupFinish("town", input), "town");
  assert.equal(advanceStartupFinish("town", { ...input, townReady: true }), "prepare");
  assert.equal(advanceStartupFinish("prepare", { ...input, townReady: true }), "prepare");
  assert.equal(advanceStartupFinish("prepare", { ...input, townReady: true, prepared: true }), "other");
  assert.equal(advanceStartupFinish("other", { ...input, townReady: true, prepared: true }), "other");
  assert.equal(advanceStartupFinish("other", { ...input, townReady: true, prepared: true, otherDrawn: true }), "warm");
  assert.equal(advanceStartupFinish("warm", { ...input, townReady: true, prepared: true, otherDrawn: true }), "warm");
  assert.equal(advanceStartupFinish("warm", { ...input, townReady: true, prepared: true, otherDrawn: true, warmDrawn: true }), "link");
  assert.equal(advanceStartupFinish("link", { ...input, townReady: true, prepared: true, otherDrawn: true, warmDrawn: true, linked: true }), "done");
  assert.equal(advanceStartupFinish("done", input), "done");
});

test("仕上げの段が終わらなくても、上限で閉じる。街の待ちには効かない", () => {
  const stuck = { townReady: true, prepared: false, otherDrawn: false, warmDrawn: false, linked: false, sinceFinishStartMs: STARTUP_FINISH_LIMIT_MS };
  for (const stage of ["prepare", "other", "warm", "link"]) assert.equal(advanceStartupFinish(stage, stuck), "done", stage);
  // 街の待ちは canDismissLoading の上限が受け持つ。
  assert.equal(advanceStartupFinish("town", { ...stuck, townReady: false }), "town");
});

test("待ち画面の store は変わったときだけ知らせる", () => {
  const store = createLoadingStore();
  let calls = 0;
  const unsubscribe = store.subscribe(() => { calls += 1; });
  store.set({ segment: "base", within: 0 });
  store.set({ segment: "base", within: 0 });
  store.set({ segment: "town", within: 0.5 });
  assert.equal(calls, 2);
  assert.deepEqual(store.get(), { segment: "town", within: 0.5 });
  unsubscribe();
  store.set({ segment: null, within: 1 });
  assert.equal(calls, 2);
  store.subscribe(() => { calls += 1; });
  store.set({ segment: null, within: 1, behind: "warm" });
  store.set({ segment: null, within: 1 });
  assert.equal(calls, 4);
});

test("索引を読んでいる層と、タイルを取りに行っている層があるあいだは揃っていない", async () => {
  resetStartupLoads();
  let releaseIndex;
  const index = trackStartupLoad(new Promise((resolve) => { releaseIndex = resolve; }));
  assert.equal(startupLoadProgress().settling, true);

  // 索引が届いたら、その `.then` の中で streamer を作る（街の層と同じ順）。
  const waiting = new Map();
  let current = true;
  let streamer = null;
  const built = index.then(() => {
    streamer = createTileStreamer({
      wanted: () => [0, 1],
      load: (key) => new Promise((resolve) => waiting.set(key, resolve)),
      isCurrent: () => current,
    });
    streamer.update(0);
  });
  releaseIndex(true);
  await built;
  assert.deepEqual(startupLoadProgress(), { wanted: 2, done: 0, settling: true });

  waiting.get(0)("tile-0");
  await settle();
  assert.deepEqual(startupLoadProgress(), { wanted: 2, done: 1, settling: true });
  // 読めないと分かったものも「済んだ」に数える——待ち画面が閉じなくならない。
  waiting.get(1)(null);
  await settle();
  assert.deepEqual(startupLoadProgress(), { wanted: 2, done: 2, settling: false });

  // 年代を切り替えて持ち主でなくなった層は数えない。
  current = false;
  assert.deepEqual(startupLoadProgress(), { wanted: 0, done: 0, settling: false });
  // 場面を組み直したら、前の場面の層は忘れる。
  current = true;
  resetStartupLoads();
  assert.deepEqual(startupLoadProgress(), { wanted: 0, done: 0, settling: false });
  assert.ok(streamer);
});

test("待ち画面は最初の HTML から出し、操作ガイドより上に重ねる", async () => {
  const workerUrl = new URL("../../../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  const response = await worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
  const html = await response.text();
  // 組み立てが始まる前の最初の HTML に、進み具合の帯がある。
  const main = html.slice(html.indexOf("<main"), html.lastIndexOf("</main>"));
  assert.match(main, /class="loading-screen[^"]*"/);
  assert.match(main, /role="progressbar"/);
  // 操作ガイド（modal）より上に重ねる。
  const css = await read("app/globals.css");
  const zIndex = (selector) => {
    const rule = css.split("}").find((block) => block.split("{")[0].trim().split("\n").pop().trim() === selector);
    assert.ok(rule, `${selector} の規則が無い`);
    return Number(/z-index:\s*(\d+)/.exec(rule)?.[1]);
  };
  assert.ok(zIndex(".loading-screen") > zIndex(".modal-backdrop"));
});

test("捨てた版の層の streamer は、待ち画面の数え方が掴み続けない", async () => {
  // 年代を替えて捨てた層を強く持つと、載せていたタイルごと残る（loadingProgress.ts）。
  const { setFlagsFromString } = await import("node:v8");
  const { runInNewContext } = await import("node:vm");
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc");
  resetStartupLoads();
  const seen = new FinalizationRegistry(() => { collected += 1; });
  let collected = 0;
  let kept = createTileStreamer({ wanted: () => [0], load: () => new Promise(() => {}), isCurrent: () => true });
  kept.update(0);
  (() => {
    const dropped = createTileStreamer({ wanted: () => [0, 1], load: () => new Promise(() => {}), isCurrent: () => true });
    dropped.update(0);
    seen.register(dropped, "dropped");
  })();
  for (let i = 0; i < 10 && collected === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
  }
  assert.equal(collected, 1, "捨てた streamer が GC されない");
  // 持っている層はまだ数える。
  assert.deepEqual(startupLoadProgress(), { wanted: 1, done: 0, settling: true });
  assert.ok(kept);
  kept = null;
});

test("帯の数字は、どの伸びの途中でも帯の長さと合う", () => {
  const segments = loadSegments(2);
  let from = 0;
  for (const segment of segments) {
    const { fraction: to, seconds } = loadingFill({ segment: segment.id, within: 0 }, segments);
    const creep = { from, to, seconds };
    const steps = percentSteps(creep);
    for (let i = 0; i <= 200; i += 1) {
      const share = i / 200;
      const shown = steps.findLast((step) => step.offset <= share).percent;
      const length = creepAt(creep, share * seconds);
      // 替わり目ちょうどの、計算の丸めだけを許す。
      assert.ok(shown === percentAt(length) || Math.abs(length * 100 - Math.round(length * 100)) < 1e-3, `${segment.id} ${share}: ${shown}% と ${length}`);
    }
    // 次の区切りは、伸びの途中から始まる。
    from = creepAt(creep, seconds * 0.3);
  }
});

test("十の位と一の位の帯を合わせると、0〜100のどれも、その数字と％に読める", () => {
  // ずらした量から、見えている行を引く。
  const shown = (strip, percent) => strip.rows[Math.round(-Number(/\((.*)%\)/.exec(stripTransform(strip, percent))[1]) / 100 * strip.rows.length)];
  for (let percent = 0; percent <= 100; percent += 1) {
    assert.equal(`${shown(TENS, percent)}${shown(ONES, percent)}`.trim(), `${percent}%`);
  }
  // iPhone の Safari が層を小分けにする高さ（1024）より、ずっと短い。字はいちばん大きくて 15 px、1行 1.5em。
  for (const { rows } of [TENS, ONES]) assert.ok(rows.length * 15 * 1.5 < 512);
});

test("数字の帯は、段を使わないまっすぐな動きだけで、帯の長さの百分率に止まって見える", () => {
  for (const creep of [{ from: 0, to: 0.12, seconds: 14 }, { from: 0.37, to: 0.53, seconds: 40 }, { from: 0.5, to: 0.5, seconds: 3 }, { from: 0.1, to: 0.9, seconds: 2 }]) {
    const keys = countKeyframes(creep);
    assert.equal(keys[0].offset, 0);
    assert.equal(keys.at(-1).offset, 1);
    assert.ok(keys.every((key, i) => i === 0 || key.offset >= keys[i - 1].offset), "時間が戻る");
    let between = 0;
    for (let i = 0; i <= 2000; i += 1) {
      const at = i / 2000;
      const next = Math.max(1, keys.findIndex((key) => key.offset >= at));
      const [a, b] = [keys[next - 1], keys[next]];
      const shown = b.offset > a.offset ? a.percent + (b.percent - a.percent) * ((at - a.offset) / (b.offset - a.offset)) : b.percent;
      if (Math.abs(shown - Math.round(shown)) > 1e-6) between += 1;
      assert.ok(Math.abs(shown - percentAt(creepAt(creep, at * creep.seconds))) <= 1 + 1e-6, `${at}: ${shown}`);
    }
    // 替わる途中の、2つの数字にまたがる時間。1つの替わりは 0.002 秒。
    assert.ok(between / 2000 * creep.seconds <= keys.length / 2 * 0.002 + 0.01, `またがる時間が長い：${between}`);
  }
});
