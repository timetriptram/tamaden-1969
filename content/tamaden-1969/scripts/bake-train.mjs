// 電車を組んで間引いた姿を、配るファイル（public/tamaden-1969/vehicle/ の .tree）に書き出す。間引き方の違う物を、
// 端末の種類ぶん書く（runtime/deviceBudget.ts の TRAIN_ASSETS）。
//
// 使い方：  node content/tamaden-1969/scripts/bake-train.mjs
// 車両の寸法・形・材質（runtime/deha200*.ts、windowFrames.ts、寸法の表の JSON）や、間引き方（trainSlim.ts）を
// 変えたら、もう一度走らせる。忘れると tests/content/tamaden-1969/train-asset.test.mjs が落ちる。
// userData の持ち方（戸・計器・ハンドルの数の名前）を変えたときは、TRAIN_ASSETS の名前も変える。端末は配ったデータを
// 7日覚えているので、同じ名前だと、新しいコードが古い電車を読むことがある。
// 1つずつ別の process で組む。組み立てには、形を1度だけ作って使い回す所があり、同じ process で2度目に組むと、
// 間引き済みの形をまた間引いてしまう。
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { buildFrozenTrain } from "./lib/frozen-train.mjs";
import { joinTree } from "../runtime/frozenTree.ts";
import { TRAIN_ASSETS } from "../runtime/deviceBudget.ts";

const [, , only] = process.argv;
const assets = [...new Set(Object.values(TRAIN_ASSETS))];
if (!only) {
  for (const { path } of assets) {
    const { status } = spawnSync(process.execPath, [fileURLToPath(import.meta.url), path], { stdio: "inherit" });
    if (status !== 0) process.exit(status ?? 1);
  }
} else {
  const { path, toleranceM } = assets.find((asset) => asset.path === only);
  const { frozen } = await buildFrozenTrain(toleranceM);
  const file = gzipSync(joinTree(frozen), { level: 9 });
  writeFileSync(new URL(`../../../public/tamaden-1969/${path}`, import.meta.url), file);
  const { nodes, geometries, materials, textures } = frozen.tree;
  console.log(`${path}: ${file.length.toLocaleString()} byte（部品 ${nodes.length}・形 ${geometries.length}・材質 ${materials.length}・絵の手順 ${textures.length}）`);
}
