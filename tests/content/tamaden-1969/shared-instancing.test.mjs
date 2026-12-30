// 同じ形で何本も並べる物（InstancedMesh）どうしで、シェーダとパイプラインを使い回す仕組み（sharedInstancing.ts）。
//
// three をそのまま動かし、GPU だけを偽物（fakeGpu.mjs）に替えて、組んだシェーダの数と、描くときに渡した行列と色を見る。
// 仕組みは three の中に頼るので、three を上げて形が変わると、ここが落ちる。最初の確かめだけが落ちたときは、three が自分で
// 使い回すようになったということなので、足した分は消してよい。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { fakeRenderer } from "./fakeGpu.mjs";
import { installSharedInstancing } from "../../../content/tamaden-1969/runtime/sharedInstancing.ts";

/** 横に `x` から並べた `count` 本。位置で、どの物の行列かが分かる。 */
function row(count, x, material, { colour, geometry = new THREE.BoxGeometry(1, 1, 1) } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  for (let i = 0; i < count; i += 1) {
    mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x + i / 1000, 0, 0));
    if (colour) mesh.setColorAt(i, new THREE.Color().setRGB(...colour));
  }
  return mesh;
}
async function stage({ install = true } = {}) {
  const { renderer, log } = await fakeRenderer();
  if (install) assert.equal(installSharedInstancing(renderer), true, "three の中の名前が変わった");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(90, 1, 0.1, 5000);
  camera.position.z = 100;
  /** 1コマ描き、背景などを除いた、InstancedMesh の描画を返す。 */
  const render = () => {
    const from = log.draws.length;
    renderer.render(scene, camera);
    return log.draws.slice(from).filter(({ instanceCount }) => instanceCount > 1);
  };
  /** シェーダを組んだ回数。中身の同じシェーダは three が1つにまとめるので、`log.shaders` には組み直しが出ない。 */
  const built = { count: 0 };
  const createNodeBuilder = renderer.backend.createNodeBuilder.bind(renderer.backend);
  renderer.backend.createNodeBuilder = (...args) => { built.count += 1; return createNodeBuilder(...args); };
  return { scene, render, log, built };
}
/** 描画に渡した行列の、1本目の位置 x。行列の置き場は、1本に16個で、対角が1の物。 */
const matrixOf = ({ buffers, instanceCount }) => buffers.find(({ values: v }) => v.length >= instanceCount * 16 && v.length % 16 === 0 && v[0] === 1 && v[5] === 1 && v[10] === 1 && v[15] === 1);
const xOf = (draw) => Math.round(matrixOf(draw).values[12]);
const madeFor = (draws) => new Set(draws.map(({ pipeline }) => pipeline)).size;

// 差し込みは three の材質の側に1度入ると残るので、素の three を先に見る。
test("素の three は、本数の違う InstancedMesh を1本ずつ組む", async () => {
  const { scene, render } = await stage({ install: false });
  const material = new THREE.MeshStandardMaterial();
  scene.add(row(2, 1, material), row(5, 2, material));
  assert.equal(madeFor(render()), 2, "three が自分で使い回すようになった");
});

test("本数も材質の物も違っても、作りが同じならシェーダとパイプラインを1つで済ませ、それぞれの行列で描く", async () => {
  const { scene, render, built } = await stage();
  const material = new THREE.MeshStandardMaterial({ color: 0x224466 });
  // 1,024 本を超えると three の読み方が変わっていた。
  scene.add(row(2, 1, material), row(5, 2, material), row(2000, 3, material), row(4, 4, new THREE.MeshStandardMaterial({ color: 0x996633 })));
  const draws = render();
  assert.deepEqual(draws.map((draw) => [draw.instanceCount, xOf(draw)]).sort((a, b) => a[1] - b[1]), [[2, 1], [5, 2], [2000, 3], [4, 4]]);
  assert.equal(madeFor(draws), 1);
  const before = built.count;
  scene.add(row(33, 5, material));
  assert.equal(xOf(render().find(({ instanceCount }) => instanceCount === 33)), 5);
  assert.equal(built.count, before, "あとから足した物で組み直した");
});

test("1本ごとの色を持つ物と持たない物は分け、色はそれぞれの物の色で描く", async () => {
  const { scene, render } = await stage();
  const material = new THREE.MeshStandardMaterial();
  scene.add(row(2, 1, material), row(3, 2, material, { colour: [1, 0.25, 0.5] }), row(4, 3, material, { colour: [0.125, 1, 0.75] }));
  const draws = render().sort((a, b) => a.instanceCount - b.instanceCount);
  assert.equal(madeFor(draws), 2);
  assert.equal(madeFor(draws.slice(1)), 1);
  const colourOf = ({ buffers, instanceCount }) => Array.from(buffers.find(({ values }) => values.length === instanceCount * 3).values.slice(0, 3));
  assert.deepEqual(draws.slice(1).map(colourOf), [[1, 0.25, 0.5], [0.125, 1, 0.75]]);
});

test("頂点の組が違えば、材質が同じでも分ける", async () => {
  const { scene, render } = await stage();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  const coloured = new THREE.BoxGeometry(1, 1, 1);
  coloured.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(72).fill(0.5), 3));
  scene.add(row(2, 1, material), row(2, 2, material, { geometry: coloured }));
  assert.equal(madeFor(render()), 2);
});

test("頂点を番号（index）で引くかどうかだけが違う物は、1本ずつの物も InstancedMesh も、シェーダを使い回す", async () => {
  const { scene, render, built } = await stage();
  const material = new THREE.MeshStandardMaterial();
  const indexed = new THREE.BoxGeometry(1, 1, 1);
  scene.add(new THREE.Mesh(indexed, material), row(2, 1, material, { geometry: indexed.clone() }));
  render();
  const before = built.count;
  const flat = indexed.toNonIndexed();
  scene.add(new THREE.Mesh(flat, material), row(3, 2, material, { geometry: flat.clone() }));
  assert.equal(render().length, 2);
  assert.equal(built.count, before);
});

test("書き換えて needsUpdate を立てた物だけ、次のコマで新しい行列になる。本数の変更も効く", async () => {
  const { scene, render, log } = await stage();
  const material = new THREE.MeshStandardMaterial();
  const [still, moving] = [row(2, 1, material), row(5, 2, material)];
  moving.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(still, moving);
  render();
  const sent = () => log.writes.filter(({ size }) => size === 5 * 64 || size === 2 * 64).length;
  const before = sent();
  render();
  assert.equal(sent(), before, "変わらない行列を送り直した");
  for (let i = 0; i < 5; i += 1) moving.setMatrixAt(i, new THREE.Matrix4().makeTranslation(40, 0, 0));
  moving.instanceMatrix.needsUpdate = true;
  moving.count = 3;
  assert.deepEqual(render().map((draw) => [draw.instanceCount, xOf(draw)]).sort((a, b) => a[1] - b[1]), [[2, 1], [3, 40]]);
});

test("形を捨てたら行列の置き場も捨て、また描けば作り直す。形を分け合う2つも同じ", async () => {
  const { scene, render, log } = await stage();
  const material = new THREE.MeshStandardMaterial();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  scene.add(row(6, 1, material, { geometry }), row(7, 2, material, { geometry }));
  render();
  geometry.dispose();
  assert.deepEqual([6, 7].map((count) => log.destroyed.filter(({ size }) => size === count * 64).length), [1, 1]);
  const again = render();
  assert.deepEqual(again.map(xOf).sort(), [1, 2]);
  assert.ok(again.every(({ buffers }) => buffers.every(({ dead }) => !dead)), "捨てた置き場で描いた");
});
