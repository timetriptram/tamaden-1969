// 自列車を用意する。組んで間引いた物（public/tamaden-1969/vehicle/。端末の種類で、間引き方の違う2つがある）を読み戻す（2026-12-27、
// 作者「電車の組み立て配りも考えて、回線より CPU のほうがいまや問題」）。
//
// 前は、開くたびに端末で寸法の表から組み立て、間引いていた。結果はいつも同じなのに、スマホでは読み込みの
// 2割ほどを占め、途中の使い捨ての値と、間引きの道具の wasm（20 MB）がページのメモリに残っていた。
// 形の正本は、今までどおり組み立ての側（deha200Body.ts ほか）。直したら scripts/bake-train.mjs で書き出し直す
// （忘れると train-asset.test.mjs が落ちる）。
import type * as THREE from "three";
import { freeArray } from "./arrayMemory.ts";
import { createTrain } from "./deha200Body.ts";
import { type DeviceKind, TRAIN_ASSETS } from "./deviceBudget.ts";
import { splitTree, thawTree } from "./frozenTree.ts";
import { canUnpackMesh, gunzip } from "./packedMesh.ts";
import { fetchTileBytes } from "./tileFetch.ts";
import { DATA_ROOT_URL } from "./dataUrl.ts";
import { trainRecipes } from "./trainRecipes.ts";
import { slimTrain } from "./trainSlim.ts";

/** その場で組んで、間引く。 */
export async function buildTrain(anisotropy: number, toleranceM: number): Promise<THREE.Group> {
  const train = createTrain(anisotropy);
  await slimTrain(train, toleranceM);
  return train;
}

/**
 * ファイルを待つ上限。約 3 MB を 0.3 Mbps の回線でも読み終える長さ。これより細い回線では、その場で組む方が早い。
 */
export const TRAIN_FETCH_TIMEOUT_MS = 90_000;

/** ファイルを読む。スリープをまたいで切れたときや、接続が一度切れたときは、もう一度だけ取りに行く。 */
async function fetchTrain(path: string): Promise<ArrayBuffer | null> {
  const startedAt = Date.now();
  const load = () => fetchTileBytes(`${DATA_ROOT_URL}${path}`, { priority: "high", timeoutMs: TRAIN_FETCH_TIMEOUT_MS });
  try {
    return await load();
  } catch (error) {
    if (Date.now() - startedAt >= TRAIN_FETCH_TIMEOUT_MS) throw error;
    return load();
  }
}

export async function loadTrain(anisotropy: number, kind: DeviceKind, { prebuilt }: { prebuilt: boolean }): Promise<{ train: THREE.Group; source: "prebuilt" | "built" }> {
  const { path, toleranceM } = TRAIN_ASSETS[kind];
  if (prebuilt && canUnpackMesh()) {
    try {
      const packed = await fetchTrain(path);
      if (!packed) throw new Error("ファイルが無い");
      const unpacked = await gunzip(packed);
      const { tree, bytes } = splitTree(unpacked);
      const train = thawTree(tree, bytes, trainRecipes(anisotropy), anisotropy) as THREE.Group;
      freeArray(unpacked);
      return { train, source: "prebuilt" };
    } catch (error) {
      // 届かない・壊れているときも、電車はその場で組めば走れる。
      console.warn("組んだ電車を読めなかったので、その場で組む", error);
    }
  }
  return { train: await buildTrain(anisotropy, toleranceM), source: "built" };
}
