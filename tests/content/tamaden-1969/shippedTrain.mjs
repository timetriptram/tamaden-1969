// 配る電車のファイルと、今の組み立てを比べる道具（train-asset*.test.mjs）。組むのに1つ約10秒かかるので、
// 間引き方ごとにテストのファイルを分けて、並べて走らせる。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { buildFrozenTrain } from "../../../content/tamaden-1969/scripts/lib/frozen-train.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const { splitTree } = await loadRuntime("frozenTree.ts");
const { unpackArrays } = await loadRuntime("packedMesh.ts");

export const shippedFile = ({ path }) => readFileSync(new URL(`../../../public/tamaden-1969/${path}`, import.meta.url));

/** 今の組み立て（`train`・`frozen`）と、配るファイルの中身（`file`）。 */
export async function trainPair(asset) {
  return { ...await buildFrozenTrain(asset.toleranceM), file: splitTree(gunzipSync(shippedFile(asset))) };
}

const REBAKE = "配る電車が、今の組み立てと違う。node content/tamaden-1969/scripts/bake-train.mjs で書き出し直す";

/** 数は、計算の丸めの差まで許して比べる。 */
export function assertAlike(actual, expected, path) {
  if (typeof expected === "number" && typeof actual === "number") return assert.ok(Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)), `${REBAKE}（${path}：${actual} と ${expected}）`);
  if (expected === null || typeof expected !== "object") return assert.equal(actual, expected, `${REBAKE}（${path}）`);
  assert.deepEqual(Object.keys(actual ?? {}), Object.keys(expected), `${REBAKE}（${path}）`);
  for (const key of Object.keys(expected)) assertAlike(actual[key], expected[key], `${path}.${key}`);
}

export function assertShipped({ frozen, file }) {
  // 手順の引数の undefined などは、JSON にすると消える。
  assertAlike(file.tree, JSON.parse(JSON.stringify(frozen.tree)), "電車");
  const [shipped, now] = [file, frozen].map(({ tree, bytes }) => unpackArrays(bytes, tree.arrays));
  for (const [name] of frozen.tree.arrays) {
    let worst = 0;
    now[name].forEach((value, i) => { worst = Math.max(worst, Math.abs(value - shipped[name][i])); });
    assert.ok(worst <= 1, `${REBAKE}（${name} が ${worst} 段違う）`);
  }
}
