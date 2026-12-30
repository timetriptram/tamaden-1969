import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createRevealGate } from "../../../content/tamaden-1969/runtime/revealGate.ts";

// 2025年版から1969年版へ初めて切り替えると、最初の1 frameで約50の
// シェーダを組んで0.8秒止まっていた。初めて描く物をレイヤから外し、画面に入る物を
// 近い順に少しずつ戻す。

const box = new THREE.BoxGeometry(1, 1, 1);
const meshAt = (material, z, name) => {
  const mesh = new THREE.Mesh(box, material);
  mesh.position.set(0, 0, z);
  mesh.name = name;
  return mesh;
};
const camera = () => {
  // 原点から -Z を見る。
  const c = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  c.updateMatrixWorld();
  return c;
};

function world() {
  const scene = new THREE.Scene();
  const shared = new THREE.MeshStandardMaterial();
  const old = meshAt(shared, -5, "old");
  scene.add(old);
  const root = new THREE.Group();
  return { scene, shared, root };
}

test("初めて描く材質の物と、その材質では初めての InstancedMesh だけを外し、描いたことのある材質の物は外さない", () => {
  const { scene, shared, root } = world();
  const gate = createRevealGate();
  gate.open(scene, () => [root], 0);
  const known = meshAt(shared, -20, "known");
  const fresh = meshAt(new THREE.MeshStandardMaterial(), -30, "fresh");
  const instanced = new THREE.InstancedMesh(box, shared, 2);
  instanced.position.z = -40;
  // 初めは1 frameに2つ戻すので、手前に2つ置いて、奥の2つが外れたまま残るのを見る。
  const fillers = [-8, -9].map((z, i) => meshAt(new THREE.MeshStandardMaterial(), z, `filler-${i}`));
  root.add(known, fresh, instanced, ...fillers);
  scene.add(root);
  scene.updateMatrixWorld();
  assert.equal(gate.pump(camera(), 0, 0), 2);
  assert.equal(known.layers.mask, 1, "描いたことのある材質は外さない");
  assert.deepEqual(fillers.map((m) => m.layers.mask), [1, 1]);
  assert.equal(fresh.layers.mask, 0, "初めての材質");
  assert.equal(instanced.layers.mask, 0, "1つずつの物で描いたことのある材質でも、InstancedMesh のシェーダは別に組む");
});

test("InstancedMesh は、同じ材質の別の1つを描いたことがあれば、本数が違っても外さない。1本ごとの色を持つ物は別に数える", () => {
  const { scene, shared, root } = world();
  const gate = createRevealGate();
  const instancedAt = (count, z) => {
    const mesh = new THREE.InstancedMesh(box, shared, count);
    mesh.position.z = z;
    return mesh;
  };
  scene.add(instancedAt(2, -10));
  scene.updateMatrixWorld();
  gate.markDrawn(scene, camera());
  gate.open(scene, () => [root], 0);
  const same = instancedAt(9, -40);
  const coloured = instancedAt(2, -50);
  coloured.setColorAt(0, new THREE.Color(1, 0, 0));
  root.add(same, coloured, ...[-8, -9].map((z, i) => meshAt(new THREE.MeshStandardMaterial(), z, `filler-${i}`)));
  scene.add(root);
  scene.updateMatrixWorld();
  assert.equal(gate.pump(camera(), 0, 0), 1);
  assert.equal(same.layers.mask, 1);
  assert.equal(coloured.layers.mask, 0);
});

test("画面の外の物はすぐ戻し、画面に入る物は近い順に戻す", () => {
  const { scene, root } = world();
  const gate = createRevealGate();
  gate.open(scene, () => [root], 0);
  const behind = meshAt(new THREE.MeshStandardMaterial(), 30, "behind");
  const far = meshAt(new THREE.MeshStandardMaterial(), -200, "far");
  const near = [-10, -20].map((z, i) => meshAt(new THREE.MeshStandardMaterial(), z, `near-${i}`));
  root.add(behind, far, ...near);
  scene.add(root);
  scene.updateMatrixWorld();
  assert.equal(gate.pump(camera(), 0, 1000), 1);
  assert.equal(behind.layers.mask, 1, "カメラの後ろは今は組まれないのですぐ戻す");
  assert.deepEqual(near.map((m) => m.layers.mask), [1, 1]);
  assert.equal(far.layers.mask, 0, "遠い物は後の frame");
  // 前の frame が遅すぎた（予算の2倍超）ので、次は1つだけ。
  assert.equal(gate.pump(camera(), 0, 1000), 0);
  assert.equal(far.layers.mask, 1);
});

test("前の frame が速ければ1 frameに戻す数を増やす", () => {
  const { scene, root } = world();
  const gate = createRevealGate(60);
  gate.open(scene, () => [root], 0);
  for (let i = 0; i < 10; i += 1) root.add(meshAt(new THREE.MeshStandardMaterial(), -10 - i, `m${i}`));
  scene.add(root);
  scene.updateMatrixWorld();
  assert.equal(gate.pump(camera(), 0, 10), 8); // 初めは2
  assert.equal(gate.pump(camera(), 0, 10), 4); // 速かったので4
  assert.equal(gate.pump(camera(), 0, 10), 0); // 8
});

test("後から届いた物も、開いているあいだは拾う。閉じたあとは触らない", () => {
  const { scene, root } = world();
  const gate = createRevealGate();
  gate.open(scene, () => [root], 1000);
  scene.add(root);
  assert.equal(gate.pump(camera(), 0, 0), 0);
  assert.equal(gate.isOpen(), true, "窓のあいだは開いたまま");
  const late = meshAt(new THREE.MeshStandardMaterial(), -10, "late");
  root.add(late);
  scene.updateMatrixWorld();
  gate.pump(camera(), 500, 0);
  assert.equal(late.layers.mask, 1);
  gate.pump(camera(), performance.now() + 2000, 0);
  assert.equal(gate.isOpen(), false);
  const after = meshAt(new THREE.MeshStandardMaterial(), -10, "after");
  root.add(after);
  gate.pump(camera(), performance.now() + 3000, 0);
  assert.equal(after.layers.mask, 1);
});

test("flush は外した物を全部戻し、defer の差し替えも済ませる", () => {
  const { scene, root } = world();
  const gate = createRevealGate();
  gate.open(scene, () => [root], 0);
  const layered = meshAt(new THREE.MeshStandardMaterial(), -100, "layered");
  layered.layers.set(5);
  // 手前の2つが先に戻るので、layered は外れたまま残る。
  root.add(layered, ...[-8, -9].map((z, i) => meshAt(new THREE.MeshStandardMaterial(), z, `filler-${i}`)));
  scene.add(root);
  scene.updateMatrixWorld();
  let swapped = false;
  const ghost = meshAt(new THREE.MeshStandardMaterial(), -150, "ghost");
  scene.add(ghost);
  scene.updateMatrixWorld();
  gate.defer(ghost, () => { swapped = true; });
  gate.pump(camera(), 0, 1000);
  assert.equal(layered.layers.mask, 0);
  assert.equal(swapped, false);
  gate.flush();
  assert.equal(layered.layers.mask, 1 << 5, "元のレイヤへ戻す");
  assert.equal(swapped, true);
  assert.equal(gate.isOpen(), false);
  let now = false;
  gate.defer(new THREE.Object3D(), () => { now = true; });
  assert.equal(now, true, "閉じていればすぐ替える");
});

test("描いたことのある物は、次に替えたときその場で全部出し、画面の外にあって描いていない物だけを少しずつ出す", () => {
  const { scene, shared, root } = world();
  const gate = createRevealGate();
  const seen = Array.from({ length: 6 }, (_, i) => {
    const mesh = new THREE.InstancedMesh(box, i % 2 ? shared : new THREE.MeshStandardMaterial(), 1);
    mesh.position.z = -10 - i;
    return mesh;
  });
  const unseen = Array.from({ length: 6 }, (_, i) => meshAt(new THREE.MeshStandardMaterial(), 10 + i, `unseen-${i}`));
  root.add(...seen, ...unseen);
  scene.add(root);
  scene.updateMatrixWorld();
  // 開く前に、前向きのカメラで1度描いた。
  gate.markDrawn(scene, camera());
  scene.remove(root);
  gate.open(scene, () => [root], 0);
  scene.add(root);
  // 後ろを向いてから替えた。
  const back = camera();
  back.rotation.y = Math.PI;
  back.updateMatrixWorld();
  assert.equal(gate.pump(back, 0, 0), 4);
  assert.ok(seen.every((mesh) => mesh.layers.mask === 1), "描いた物は外さない");
  assert.equal(unseen.filter((mesh) => mesh.layers.mask === 0).length, 4);
  // 同じ向きなら、待たせる物は無い。
  gate.flush();
  gate.open(new THREE.Scene(), () => [root], 0);
  assert.equal(gate.pump(camera(), 0, 0), 0);
});

test("視野の外まで描いたあとは、どちらを向いて替えても待たせない", () => {
  const { scene, root } = world();
  const gate = createRevealGate();
  root.add(...[-10, 10].map((z) => meshAt(new THREE.MeshStandardMaterial(), z, `at${z}`)));
  scene.add(root);
  scene.updateMatrixWorld();
  gate.markDrawn(scene, camera(), true);
  scene.remove(root);
  gate.open(scene, () => [root], 0);
  scene.add(root);
  const back = camera();
  back.rotation.y = Math.PI;
  back.updateMatrixWorld();
  assert.equal(gate.pump(back, 0, 0), 0);
  assert.ok(root.children.every((mesh) => mesh.layers.mask === 1));
});
