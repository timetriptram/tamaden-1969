// 専用軌道の南、銀座線の高架の桁の下の壁の仕上げ（contextRail.ts の claddingGeometry）。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { loadRuntime } from "./runtimeModule.mjs";

const terminal = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/world/shibuya-terminal-rec2.json", import.meta.url), "utf8"));
const wall = terminal.assets.find((asset) => asset.id === "shibuya-ginza-line-1969").decks[0].screenWall;
const { claddingGeometry } = await loadRuntime("contextRail.ts");

// まっすぐな 20 m の壁。桁の下端は 6 m、地面は 1 m。壁の面は z = ±3.9。
const LENGTH_M = 20;
const build = (side) => claddingGeometry({ points: [[0, 0], [10, 0], [LENGTH_M, 0]] }, side * 3.9, side, [1, 1, 1], [6, 6, 6], wall.cladding.postAtM - 5, wall.cladding);
const vertices = (geometry) => {
  const { position, color } = geometry.attributes;
  return Array.from({ length: position.count }, (_, i) => ({ x: position.getX(i), y: position.getY(i), z: position.getZ(i), shade: color.getX(i) }));
};

test("桁の下の壁と柱は、手すり壁の縁より奥に納まり、地面と桁のあいだにある", () => {
  for (const side of [1, -1]) {
    for (const v of vertices(build(side))) {
      const outM = v.z * side - 3.9;
      assert.ok(outM >= 0 && outM <= wall.insetM, `壁の面から ${outM} m`);
      assert.ok(v.y >= 1 - 1e-4 && v.y <= 6 + 1e-4, `高さ ${v.y} m`);
      assert.ok(Number.isFinite(v.shade) && v.shade > 0 && v.shade < 1, `明るさ ${v.shade}`);
    }
  }
});

test("桁のすぐ下がいちばん暗く、下へ行くほど見える（東急フォトミュージアム 品番02088001741）", () => {
  const rows = wall.cladding.shadeByDepthM;
  for (let i = 1; i < rows.length; i += 1) assert.ok(rows[i][0] > rows[i - 1][0] && rows[i][1] > rows[i - 1][1]);
  const skin = vertices(build(1)).filter((v) => v.z < 3.9 + 0.021);
  const shadeAt = (y) => Math.min(...skin.filter((v) => Math.abs(v.y - y) < 1e-3).map((v) => v.shade));
  assert.ok(shadeAt(6) < shadeAt(1));
});

test("柱は、写真で読んだ位置から等しい間隔で立つ", () => {
  const front = vertices(build(1)).filter((v) => v.z > 3.9 + 0.09);
  const centres = [...new Set(front.map((v) => v.x.toFixed(3)))].map(Number).sort((a, b) => a - b);
  const posts = centres.filter((_, i) => i % 2 === 0).map((x, i) => (x + centres[i * 2 + 1]) / 2);
  assert.ok(posts.some((x) => Math.abs(x - 5) < 0.01), "写真の1本（端から 5 m）");
  for (let i = 1; i < posts.length; i += 1) assert.ok(Math.abs(posts[i] - posts[i - 1] - wall.cladding.postPitchM) < 0.01);
});

test("壁の面は線路の側を向く", () => {
  for (const side of [1, -1]) {
    const normal = build(side).attributes.normal;
    assert.ok(normal.getZ(0) * side > 0.99, `side ${side}`);
  }
});
