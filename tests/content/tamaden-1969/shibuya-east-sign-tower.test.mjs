import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// 道玄坂上の出口の写真（『よみがえる玉電』26頁下）で、線路の奥に見える青い広告塔。
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const data = await readJson("../../../content/tamaden-1969/data/world/shibuya-east-sign-tower-1968.json");

/** 26頁下の撮影位置から写真の画素へ。 */
const V = { eye: [-380.136, 34.884, 144.899], yaw: 1.1705, pitch: -0.0122, roll: -0.0202, f: 2098.85, c: [258.72, 210.03] };
const project = ([x, y, z]) => {
  const f = [Math.sin(V.yaw) * Math.cos(V.pitch), Math.sin(V.pitch), -Math.cos(V.yaw) * Math.cos(V.pitch)];
  const r = [Math.cos(V.yaw), 0, Math.sin(V.yaw)];
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const dot = (a) => a[0] * (x - V.eye[0]) + a[1] * (y - V.eye[1]) + a[2] * (z - V.eye[2]);
  const [a, b] = [dot(r) / dot(f), dot(u) / dot(f)];
  const [c, s] = [Math.cos(-V.roll), Math.sin(-V.roll)];
  return [V.c[0] + V.f * (a * c - b * s), V.c[1] - V.f * (a * s + b * c)];
};

test("広告塔の上の3つの角は、写真で読んだ画素に重なる", () => {
  const [edge, right, , left] = data.box.plan;
  for (const [[x, z], seen] of [[edge, [259.5, 97]], [right, [280.5, 97]], [left, [254.5, 97]]]) {
    const [px, py] = project([x, data.box.y[1], z]);
    assert.ok(Math.hypot(px - seen[0], py - seen[1]) < 2, `(${px.toFixed(1)}, ${py.toFixed(1)}) と (${seen})`);
  }
});

test("塔・台・受ける建物は、隙間なく積まれ、建物は地面から立つ", () => {
  assert.equal(data.box.y[0], data.base.y[1]);
  assert.equal(data.base.y[0], data.host.y[1]);
  const inside = ([x, z]) => {
    const side = data.host.plan.map(([ax, az], i) => { const [bx, bz] = data.host.plan[(i + 1) % 4]; return Math.sign((bx - ax) * (z - az) - (bz - az) * (x - ax)); });
    return side.every((v) => v === side[0]);
  };
  for (const p of [...data.box.plan, ...data.base.plan]) assert.ok(inside(p), `(${p})`);
});
