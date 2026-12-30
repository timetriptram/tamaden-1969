// 追尾で待っているあいだに、運転席から見える物を少しずつ描いておく仕組み（cabWarm.ts）。
//
// 確かめたいのは：画に入っていない物だけを、運転席から見える分だけ、シェーダを組む物は1コマに1つずつ描き、
// 描き終えたら印を元へ戻すこと。印が残ると、視野の外の物を毎コマ描き続ける。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createCabWarm } from "../../../content/tamaden-1969/runtime/cabWarm.ts";

const box = new THREE.BoxGeometry(1, 1, 1);
const near = (sphere) => sphere.center.length() < 106;
const looking = (z) => {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  camera.lookAt(0, 0, z);
  camera.updateMatrixWorld();
  return camera;
};
const back = looking(1);
const ahead = looking(-1);
function world(...meshes) {
  const scene = new THREE.Scene();
  for (const { name, z, material = new THREE.MeshStandardMaterial(), instanced = false } of meshes) {
    const mesh = instanced ? new THREE.InstancedMesh(box, material, 1) : new THREE.Mesh(box, material);
    mesh.name = name;
    mesh.position.z = z;
    scene.add(mesh);
  }
  scene.updateMatrixWorld();
  return scene;
}
const names = (scene, pick) => scene.children.filter(pick).map((mesh) => mesh.name);
/** `frames` コマ進め、コマごとに視野の外でも描いた物の名前を返す。`costMs` は、描いた数からそのコマの描画の時間を決める。 */
function run(scene, frames, costMs = () => 10) {
  const warm = createCabWarm();
  let lastMs = 10;
  return Array.from({ length: frames }, (_, i) => {
    const restore = warm.next(scene, back, [ahead], near, 1000 + i * 33, lastMs);
    const drawn = names(scene, (mesh) => !mesh.frustumCulled);
    lastMs = costMs(drawn.length);
    restore?.();
    assert.deepEqual(names(scene, (mesh) => !mesh.frustumCulled || mesh.layers.mask !== 1), [], "描いたあとに印が残る");
    return drawn;
  });
}

test("運転席からだけ見える物を、近い順に1コマに1つずつ描く。いま映っている物と、どちらにも映らない物は描かない", () => {
  const scene = world({ name: "far", z: -300 }, { name: "near", z: -20 }, { name: "shown", z: 20 });
  const aside = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  aside.name = "aside";
  aside.position.x = 500;
  scene.add(aside);
  scene.updateMatrixWorld();
  assert.deepEqual(run(scene, 4), [["near"], ["far"], [], []]);
});

test("描くのに時間の掛かったコマの次は休む", () => {
  const scene = world({ name: "a", z: -10 }, { name: "b", z: -20 });
  assert.deepEqual(run(scene, 4, (count) => 10 + count * 20), [["a"], [], ["b"], []]);
});

test("材質を描いたことのある物はまとめて描く。InstancedMesh は、同じ材質でもはじめの1つだけがシェーダを組む", () => {
  const material = new THREE.MeshStandardMaterial();
  const scene = world({ name: "shown", z: 20, material },
    ...[10, 20, 30].map((z) => ({ name: `plain-${z}`, z: -z, material })),
    ...[40, 50, 60].map((z) => ({ name: `instanced-${z}`, z: -z, material, instanced: true })));
  assert.deepEqual(run(scene, 4), [["plain-10", "plain-20", "plain-30"], ["instanced-40"], ["instanced-50", "instanced-60"], []]);
});

test("影の届かない物は、そのコマだけ影のカメラから隠す", () => {
  const scene = world({ name: "near", z: -20 }, { name: "far", z: -300 });
  const warm = createCabWarm();
  const shadowCamera = new THREE.OrthographicCamera();
  const inShadowPass = () => names(scene, (mesh) => mesh.layers.test(shadowCamera.layers));
  const first = warm.next(scene, back, [ahead], near, 1000, 10);
  assert.deepEqual(inShadowPass(), ["near", "far"]);
  first();
  const second = warm.next(scene, back, [ahead], near, 1033, 10);
  assert.deepEqual(inShadowPass(), ["near"]);
  second();
  assert.deepEqual(inShadowPass(), ["near", "far"]);
});

test("あとから届いた物も拾い、隠れている物は描かない", () => {
  const scene = world({ name: "a", z: -10 });
  const warm = createCabWarm();
  const drawnAt = (ms) => {
    const restore = warm.next(scene, back, [ahead], near, ms, 10);
    const drawn = names(scene, (mesh) => !mesh.frustumCulled);
    restore?.();
    return drawn;
  };
  assert.deepEqual(drawnAt(1000), ["a"]);
  const late = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  late.name = "late";
  late.position.z = -30;
  const hidden = late.clone();
  hidden.name = "hidden";
  hidden.visible = false;
  scene.add(late, hidden);
  scene.updateMatrixWorld();
  assert.deepEqual(drawnAt(1033), []);
  assert.deepEqual(drawnAt(2000), ["late"]);
  assert.deepEqual(drawnAt(3000), []);
});

test("待っているあいだに眠った年代の物は、起きたときに拾い直して描く", () => {
  const scene = world();
  const era = new THREE.Group();
  era.add(...world({ name: "a", z: -10 }, { name: "b", z: -20 }, { name: "c", z: -30 }).children);
  scene.add(era);
  scene.updateMatrixWorld();
  const warm = createCabWarm();
  const drawnAt = (ms) => {
    const restore = warm.next(scene, back, [ahead], near, ms, 10);
    const drawn = names(era, (mesh) => !mesh.frustumCulled);
    restore?.();
    return drawn;
  };
  assert.deepEqual(drawnAt(1000), ["a"]);
  era.visible = false;
  for (const ms of [1033, 1600, 2200]) assert.deepEqual(drawnAt(ms), []);
  era.visible = true;
  assert.deepEqual([3000, 3033, 3066].map(drawnAt), [["b"], ["c"], []]);
});

// 起動の画の裏で描くとき（rush）。つかえても見えないので休まず描き、描き終えたら null を返す。起動の段は、それで次へ進む。
function rush(scene, warm, { shadersOnly = false } = {}) {
  const all = [];
  for (let i = 0; i < 100; i += 1) {
    const restore = warm.next(scene, back, [ahead], near, 1000 + i, 500, { shadersOnly });
    if (!restore) return all;
    all.push(names(scene, (mesh) => !mesh.frustumCulled));
    restore();
  }
  assert.fail("描き終わらない");
}

test("急ぐときは、前のコマが重くても休まず、残らず1度ずつ描いて終わる", () => {
  const scene = world(...Array.from({ length: 40 }, (_, i) => ({ name: `m${i}`, z: -10 - i })), { name: "shown", z: 20 });
  const frames = rush(scene, createCabWarm());
  assert.deepEqual(frames.flat().sort(), Array.from({ length: 40 }, (_, i) => `m${i}`).sort());
  assert.ok(frames.length > 1 && frames.length < 10, `${frames.length} コマ`);
});

test("シェーダを組む物だけに絞ると、残りは描いた事にせず、あとで追尾のあいだに描く", () => {
  const material = new THREE.MeshStandardMaterial();
  const scene = world({ name: "shown", z: 20, material }, { name: "plain", z: -10, material }, { name: "built", z: -20 });
  const warm = createCabWarm();
  assert.deepEqual(rush(scene, warm, { shadersOnly: true }), [["built"]]);
  const restore = warm.next(scene, back, [ahead], near, 5000, 10);
  assert.deepEqual(names(scene, (mesh) => !mesh.frustumCulled), ["plain"]);
  restore();
});

test("ほかの所で描いたと控えた物は、もう描かない。視野の外は、全部描いたコマのときだけ控える", () => {
  const scene = world({ name: "seen", z: -10 }, { name: "behind", z: 10 });
  const aside = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  aside.lookAt(1, 0, 0); // どちらも映らない
  const drawnAfter = (everything) => {
    const warm = createCabWarm();
    warm.markDrawn(scene, ahead, everything);
    const restore = warm.next(scene, aside, [ahead, back], near, 5000, 10);
    const drawn = names(scene, (mesh) => !mesh.frustumCulled);
    restore?.();
    return drawn;
  };
  assert.deepEqual(drawnAfter(false), ["behind"]);
  assert.deepEqual(drawnAfter(true), []);
});

test("材質が同じでも、頂点の組が違えばシェーダを組む物と数える。向きの持ち方の違いは、描く直前にそろうので数えない", () => {
  const material = new THREE.MeshStandardMaterial();
  const scene = world({ name: "shown", z: 20, material }, { name: "same", z: -10, material }, { name: "coloured", z: -20, material });
  const [, same, coloured] = scene.children;
  same.geometry = new THREE.BoxGeometry(1, 1, 1); // まだ描いていない形。向きは 32 bit のまま
  coloured.geometry = new THREE.BoxGeometry(1, 1, 1);
  coloured.geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(72).fill(0.5), 3));
  assert.deepEqual(rush(scene, createCabWarm(), { shadersOnly: true }), [["coloured"]]);
});
