import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DEFAULT_SCENARIO_ID,
  SCENARIO_RUNTIME_PROFILES,
  WORLD_LIFECYCLE_STATES,
  canSelectScenario,
  preserveRuntimeState,
  scenarioProfile,
  worldSwapLifecycle,
} from "../../../content/tamaden-1969/runtime/scenarioRuntime.ts";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, contentDirectory), "utf8"));

test("開いたときは2025年版（2026-11-11 作者）で、1969年版も選べる", () => {
  assert.equal(DEFAULT_SCENARIO_ID, "tamaden-2025");
  assert.equal(SCENARIO_RUNTIME_PROFILES.length, 2);
  assert.equal(scenarioProfile(DEFAULT_SCENARIO_ID).edition, "2025");
  assert.equal(canSelectScenario(DEFAULT_SCENARIO_ID), true);
  // 2026-09-06に公開した。スマホから開いた人には切替が存在しないのと同じ
  // だった、という指摘への対処。2026-09-09にモードごと廃止した
  // ので、引数も無い。
  assert.equal(canSelectScenario("tamaden-2025"), true);
});

test("world swapは単一常駐とstale load中止を宣言する", () => {
  const lifecycle = worldSwapLifecycle("tamaden-1969", "tamaden-2025");
  assert.deepEqual(lifecycle.states, ["unloading", "disposed", "loading", "ready"]);
  assert.equal(lifecycle.singleResidentWorldEdition, true);
  assert.equal(lifecycle.abortStaleLoad, true);
  assert.deepEqual(WORLD_LIFECYCLE_STATES, ["idle", "loading", "ready", "unloading", "disposed", "error"]);
});

test("edition swapの保持対象は距離・速度・camera mode・焦点距離だけに固定する", () => {
  const input = { routeDistanceM: 712.5, speedKmh: 31.2, cameraMode: "cab", cameraFocalLengthMm: 24 };
  const preserved = preserveRuntimeState(input);
  assert.deepEqual(preserved, input);
  assert.equal(Object.isFrozen(preserved), true);
  assert.notEqual(preserved, input);
});

test("scenario world IDはworld registryと一対一対応しroute georeferenceを共有する", async () => {
  const [worldIndex, scenarioIndex] = await Promise.all([
    readJson("data/world/index.json"),
    readJson("data/scenarios/index.json"),
  ]);
  const worldIds = new Set(worldIndex.worlds.map((world) => world.id));
  for (const profile of SCENARIO_RUNTIME_PROFILES) {
    assert.equal(worldIds.has(profile.worldProfile.id), true, profile.worldProfile.id);
    assert.equal(profile.routePolicy.coordinateMode, "georeferenced");
    assert.equal(profile.routePolicy.compressedRouteAllowed, false);
  }
});

test("年代はどれも、URL flag無しで選べる", () => {
  assert.equal(canSelectScenario("tamaden-2025"), true);
  assert.equal(canSelectScenario(DEFAULT_SCENARIO_ID), true);
  assert.equal(canSelectScenario("no-such-edition"), false);
});
