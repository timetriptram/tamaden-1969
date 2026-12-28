import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = new URL("../../../", import.meta.url);
const script = fileURLToPath(new URL("content/tamaden-1969/scripts/render-world-boards.mjs", repoRoot));
const boardDir = new URL("content/tamaden-1969/tests/views/world/", repoRoot);

test("world平面図boardは現在の出荷パッケージから再生成でき、古いboardを混ぜない", () => {
  // F01B-2 の穴を塞ぐためのもの。レイヤ記述子化のとき、1969年worldの絵が
  // 変わっていないことを確かめる決定的な手段が無く、数値の指紋でしか確認
  // できなかった。boardはSVGで決定的なので、差分がそのまま「出荷される街が
  // 変わった」を意味する。
  const result = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test("2つのeditionは同じ区間で違う街を描く", async () => {
  // 両editionが同じ road graph から出ている以上、取り違えても件数の比較では
  // 気づけることが少ない。同じ区間の平面図が実際に違うことを直接押さえる。
  const manifest = JSON.parse(await readFile(new URL("manifest.json", boardDir), "utf8"));
  const byId = new Map(manifest.boards.map((board) => [board.id, board]));
  for (const range of ["150-700", "600-900"]) {
    const historical = byId.get(`historical-${range}`);
    const modern = byId.get(`modern-${range}`);
    assert.ok(historical && modern, `${range} のboardが揃っていない`);
    assert.equal(historical.fromM, modern.fromM);
    assert.equal(historical.toM, modern.toM);
    assert.notEqual(historical.sha256, modern.sha256, `${range} で2つのeditionが同一の絵になっている`);
  }
});
