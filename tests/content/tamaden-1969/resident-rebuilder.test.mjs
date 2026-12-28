import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createResidentRebuilder, createSlicedJobRunner } from "../../../content/tamaden-1969/runtime/slicedJob.ts";
import { createTileStreamer, routeTileWindow } from "../../../content/tamaden-1969/runtime/tileStreamer.ts";

// 2025年版の街路タイル（public/tamaden-1969/modern/streets-*.json）。layers/fabric2025.ts と
// 同じ250 mの刻みと窓で読み、組み立ての途中で距離程を跳ぶ。
const modernDir = new URL("../../../public/tamaden-1969/modern/", import.meta.url);
const index = JSON.parse(readFileSync(new URL("streets-index.json", modernDir), "utf8"));
const readTile = (id) => {
  const tile = JSON.parse(readFileSync(new URL(index.tiles[id].path, modernDir), "utf8"));
  return { roads: tile.roads ?? [], junctions: tile.junctions ?? [] };
};
const windowAt = (routeDistanceM) => routeTileWindow(routeDistanceM, index.tileLengthM, index.tiles.length, 1);

/** 届くのをテストが決める load。 */
function heldLoader() {
  const waiting = new Map();
  return {
    load: (id) => new Promise((resolve) => waiting.set(id, resolve)),
    deliverAll: () => {
      for (const [id, resolve] of [...waiting]) { waiting.delete(id); resolve(readTile(id)); }
    },
  };
}

/** setTimeout で進む組み立てが、条件を満たすまで回す。 */
async function until(condition, limit = 2000) {
  for (let i = 0; i < limit && !condition(); i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(condition(), "組み立てが終わらない");
}

/**
 * layers/fabric2025.ts の buildStreets と同じ読み方をする組み立て。タイルの道路と交差点を
 * 段に分けて数え、最後に「載せた」ものを記録する。
 */
function streetBuild(rendered, rebuilderRef, steps) {
  return function* (tiles, key) {
    let roads = 0;
    let junctions = 0;
    for (const [, tile] of tiles) {
      roads += tile.roads.length;
      yield;
      junctions += tile.junctions.length;
      yield;
      steps.count += 1;
    }
    rendered.push({ ids: tiles.map(([id]) => id), roads, junctions });
    rebuilderRef.current.rendered(key);
  };
}

function setup() {
  const loader = heldLoader();
  const rendered = [];
  const steps = { count: 0 };
  const rebuilderRef = { current: null };
  const streamer = createTileStreamer({
    wanted: windowAt,
    load: loader.load,
    isCurrent: () => true,
    settled: () => rebuilderRef.current.rebuild(),
  });
  rebuilderRef.current = createResidentRebuilder({
    residents: streamer.residents,
    isCurrent: () => true,
    build: streetBuild(rendered, rebuilderRef, steps),
    // 1回に1段だけ進める。途中で跳ぶ所をテストが決められるように。
    runner: createSlicedJobRunner(0),
  });
  return { loader, rendered, steps, streamer };
}

const expected = (ids) => ({
  ids: [...ids].sort((a, b) => a - b),
  roads: ids.reduce((sum, id) => sum + readTile(id).roads.length, 0),
  junctions: ids.reduce((sum, id) => sum + readTile(id).junctions.length, 0),
});

test("組み立てが始まる前に跳んで窓が入れ替わっても、例外を出さずに今の窓で組み上がる", async () => {
  const { loader, rendered, streamer } = setup();
  streamer.update(20);
  loader.deliverAll();
  await until(() => streamer.residents.size === windowAt(20).length);
  // settled で組み立てが登録された。最初の段は次のタスクで走る——その前に 760 m へ跳ぶ。
  // 窓 {0,1} は丸ごと {2,3,4} に替わり、新しいタイルはまだ届いていない（2025年版で
  // 止まっていた形）。
  streamer.update(760);
  assert.equal(streamer.residents.size, 0);
  await until(() => rendered.length === 1);
  // 跳ぶ前に取っておいた窓で一度組み上がる。
  assert.deepEqual(rendered[0], expected(windowAt(20)));
  loader.deliverAll();
  await until(() => rendered.length === 2);
  assert.deepEqual(rendered[1], expected(windowAt(760)));
});

test("組み立ての途中で跳び、新しいタイルが届くと、古い組み立てを捨てて今の窓で組む", async () => {
  const { loader, rendered, steps, streamer } = setup();
  streamer.update(600);
  loader.deliverAll();
  await until(() => steps.count >= 1);
  streamer.update(900);
  loader.deliverAll();
  await until(() => rendered.length >= 1 && rendered.at(-1).ids.join() === expected(windowAt(900)).ids.join());
  assert.deepEqual(rendered.at(-1), expected(windowAt(900)));
  // 窓 600 m の組み立ては、900 m のタイルが揃った所で捨てられて載らない。
  assert.equal(rendered.length, 1);
});

test("同じ窓へ戻ってきたら組み直さない", async () => {
  const { loader, rendered, streamer } = setup();
  streamer.update(250);
  loader.deliverAll();
  await until(() => rendered.length === 1);
  streamer.update(260);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(rendered.length, 1);
});

/** 層と同じつなぎ方の街路。`isCurrent` を倒すと、組み立ては載せずに終わる。 */
function streetsThatCanBeInterrupted(load) {
  const state = { current: true, rendered: [] };
  const isCurrent = () => state.current;
  const runner = createSlicedJobRunner(0);
  const streamer = createTileStreamer({ wanted: windowAt, load, isCurrent, settled: () => rebuilder.rebuild(), idle: () => rebuilder.resume() });
  const rebuilder = createResidentRebuilder({
    residents: streamer.residents,
    isCurrent,
    build: function* (tiles, key) {
      for (const [id] of tiles) yield id;
      if (!isCurrent()) return;
      state.rendered.push(tiles.map(([id]) => id));
      rebuilder.rendered(key);
    },
    runner,
  });
  /** 組み直しが始まったら年代を替え、載せずに終わらせてから戻す。 */
  const interrupt = async (routeDistanceM) => {
    await until(() => runner.running());
    state.current = false;
    await until(() => !runner.running());
    assert.equal(state.rendered.length, 0);
    state.current = true;
    streamer.update(routeDistanceM);
  };
  return { state, runner, streamer, interrupt };
}

test("組み直しの途中で年代が替わっても、その版へ戻ったら組み上がる", async () => {
  const loader = heldLoader();
  const { state, runner, streamer, interrupt } = streetsThatCanBeInterrupted(loader.load);
  streamer.update(600);
  loader.deliverAll();
  await interrupt(600);
  await until(() => state.rendered.length === 1);
  assert.deepEqual(state.rendered[0], expected(windowAt(600)).ids);
  // 組み上がったあとは、伝え直しても組み直さない。
  streamer.update(610);
  assert.equal(runner.running(), false);
});

for (const [how, missing] of [["届かない", () => { throw new Error("圏外"); }], ["無い", () => null]]) {
  test(`途中で年代が替わって戻ったとき、${how}タイルが1枚あっても、あるタイルで組み上がる`, async () => {
    const [far, ...near] = [...windowAt(600)].reverse();
    const { state, streamer, interrupt } = streetsThatCanBeInterrupted(async (id) => (id === far ? missing() : readTile(id)));
    streamer.update(600);
    await interrupt(600);
    await until(() => state.rendered.length === 1);
    assert.deepEqual(state.rendered[0], expected(near).ids);
    streamer.update(1e9); // 取りに行き直す待ちを忘れさせる
  });
}
