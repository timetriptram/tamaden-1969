// 「軽さ優先」に配る、粗く間引いた電車（deviceBudget.ts の TRAIN_ASSETS）。
import assert from "node:assert/strict";
import test from "node:test";
import { assertShipped, shippedFile, trainPair } from "./shippedTrain.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const { TRAIN_ASSETS } = await loadRuntime("deviceBudget.ts");

test("「軽さ優先」に配る電車は、今の組み立てと同じ", async () => {
  assertShipped(await trainPair(TRAIN_ASSETS.light));
});

test("「軽さ優先」に配る電車は、ほかの段の物より軽い", () => {
  assert.ok(shippedFile(TRAIN_ASSETS.light).length < shippedFile(TRAIN_ASSETS.tablet).length);
});
