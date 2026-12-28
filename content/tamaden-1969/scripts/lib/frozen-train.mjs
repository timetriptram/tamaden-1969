// 電車を組んで間引き、配る形（runtime/frozenTree.ts）にする。書き出し（bake-train.mjs）と、
// 書き出した物が今の組み立てと合っているかの点検（train-asset.test.mjs）の両方が使う。
import { installFakeDom } from "../../../../tests/content/tamaden-1969/fakeDom.mjs";
import { loadRuntime } from "../../../../tests/content/tamaden-1969/runtimeModule.mjs";

/** 端末ごとに違う anisotropy の印。実際の値（1〜16 の2のべき）と重ならない数にする。 */
export const ANISOTROPY_MARK = 7;

export async function buildFrozenTrain(toleranceM) {
  installFakeDom();
  const { buildTrain } = await loadRuntime("trainAsset.ts");
  const { freezeTree } = await loadRuntime("frozenTree.ts");
  const train = await buildTrain(ANISOTROPY_MARK, toleranceM);
  return { train, frozen: freezeTree(train, ANISOTROPY_MARK) };
}
