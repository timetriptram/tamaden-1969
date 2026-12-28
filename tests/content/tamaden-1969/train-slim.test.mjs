import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { MeshoptSimplifier } from "three/examples/jsm/libs/meshopt_simplifier.module.js";
import * as BufferGeometryUtils from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
await MeshoptSimplifier.ready;
const { attributesReadBy, KEEPS_VERTEX_ORDER, slimGeometry, slimTrain } = await loadRuntime("trainSlim.ts");
const { TRAIN_ASSETS: { pc: { toleranceM }, light } } = await loadRuntime("deviceBudget.ts");
const { createEggBodyGeometry, createTrain } = await loadRuntime("deha200Body.ts");
const { CAR_BODY_LENGTH } = await loadRuntime("deha200SideLayout.ts");
const { poseCabGauges } = await loadRuntime("deha200Interior.ts");

const triangles = (geometry) => (geometry.index?.count ?? geometry.attributes.position.count) / 3;
/** 三角形が使っている頂点（組み立ての途中で使わなくなった頂点は、配列に残っていても描かれない）。 */
const pointsOf = (geometry) => {
  const { position } = geometry.attributes;
  const used = geometry.index ? [...new Set(geometry.index.array)] : [...Array(position.count).keys()];
  return used.map((i) => [position.getX(i), position.getY(i), position.getZ(i)]);
};

test("平らな面は三角形が減り、縁の頂点は残る", () => {
  const geometry = new THREE.PlaneGeometry(2, 1, 40, 20).toNonIndexed();
  const onEdge = ([x, y]) => Math.abs(Math.abs(x) - 1) < 1e-6 || Math.abs(Math.abs(y) - 0.5) < 1e-6;
  const keys = (g) => new Set(pointsOf(g).filter(onEdge).map((p) => p.map((v) => v.toFixed(4)).join()));
  const [before, edge] = [triangles(geometry), keys(geometry)];
  assert.ok(slimGeometry(geometry, MeshoptSimplifier, toleranceM));
  assert.ok(triangles(geometry) < before / 4, `${before} → ${triangles(geometry)}`);
  assert.deepEqual([...edge].filter((key) => !keys(geometry).has(key)), []);
});

test("車体は、三角形が減っても、もとの面からほとんど離れない", () => {
  const original = createEggBodyGeometry(CAR_BODY_LENGTH, 0);
  const slim = original.clone();
  slimGeometry(slim, MeshoptSimplifier, toleranceM);
  assert.ok(triangles(slim) < triangles(original) * 0.8, `${triangles(original)} → ${triangles(slim)}`);
  // もとの頂点から、軽くした面までの近さを見る（抜いた頂点も面の上に残っているか）。
  const cellM = 0.25;
  const cells = new Map();
  const { array } = slim.attributes.position;
  const key = (x, y, z) => `${x},${y},${z}`;
  for (let at = 0; at < array.length; at += 9) {
    const triangle = new THREE.Triangle(...[0, 3, 6].map((k) => new THREE.Vector3().fromArray(array, at + k)));
    const box = new THREE.Box3().setFromPoints([triangle.a, triangle.b, triangle.c]).expandByScalar(0.01);
    const [low, high] = [box.min, box.max].map((v) => v.toArray().map((n) => Math.floor(n / cellM)));
    for (let x = low[0]; x <= high[0]; x += 1) for (let y = low[1]; y <= high[1]; y += 1) for (let z = low[2]; z <= high[2]; z += 1) {
      const id = key(x, y, z);
      if (!cells.has(id)) cells.set(id, []);
      cells.get(id).push(triangle);
    }
  }
  const nearest = new THREE.Vector3();
  const distances_m = pointsOf(original).map((point) => {
    const p = new THREE.Vector3(...point);
    let distance_m = Infinity;
    for (const triangle of cells.get(key(...point.map((n) => Math.floor(n / cellM)))) ?? []) {
      distance_m = Math.min(distance_m, triangle.closestPointToPoint(p, nearest).distanceTo(p));
    }
    return distance_m;
  }).sort((a, b) => a - b);
  const at_mm = (share) => distances_m[Math.floor((distances_m.length - 1) * share)] * 1000;
  // 間引きの幅は1点ごとの上限ではなく、誤差の見積もりの上限。ほとんどの点がその中に入り、外れても数 mm。
  assert.ok(at_mm(0.9) < toleranceM * 1000, `9割の点 ${at_mm(0.9).toFixed(2)} mm`);
  assert.ok(at_mm(1) < 5, `99% ${at_mm(0.99).toFixed(2)} mm、いちばん離れた点 ${at_mm(1).toFixed(2)} mm`);
  if (process.env.SHOW) console.log("離れ mm", [0.5, 0.9, 0.99, 0.999, 1].map((q) => at_mm(q).toFixed(3)).join(" "));
});

test("描く形は頂点を共有しない（共有すると GPU の置き場が広がる）", () => {
  const geometry = new THREE.SphereGeometry(1, 32, 16);
  slimGeometry(geometry, MeshoptSimplifier, toleranceM);
  assert.equal(geometry.index, null);
});

test("粗く間引いても、運転士の手元の丸い物は、ほかの端末と同じ細かさで残る", () => {
  const ball = () => new THREE.SphereGeometry(0.03, 32, 16);
  const slimmed = (toleranceM, closeTo) => {
    const geometry = ball();
    slimGeometry(geometry, MeshoptSimplifier, toleranceM, closeTo);
    return triangles(geometry);
  };
  const fine = slimmed(toleranceM);
  assert.equal(slimmed(light.toleranceM, [new THREE.Vector3(0.3, 0, 0)]), fine);
  assert.ok(slimmed(light.toleranceM, [new THREE.Vector3(3, 0, 0)]) < fine / 2);
});

test("1つにまとめた大きい形は、手元だけが細かく残り、離れた所は粗くなる", () => {
  const { mergeGeometries } = BufferGeometryUtils;
  const balls = () => mergeGeometries([0, 4].map((x) => new THREE.SphereGeometry(0.03, 32, 16).translate(x, 0, 0)));
  const count = (tolerance, closeTo) => {
    const geometry = balls();
    slimGeometry(geometry, MeshoptSimplifier, tolerance, closeTo);
    const { array } = geometry.attributes.position;
    let near = 0;
    for (let at = 0; at < array.length; at += 9) if (array[at] < 2) near += 1;
    return { near, far: array.length / 9 - near };
  };
  const [fine, coarse] = [count(toleranceM), count(light.toleranceM, [new THREE.Vector3()])];
  assert.equal(coarse.near, fine.near);
  assert.ok(coarse.far < fine.far / 2, `${fine.far} → ${coarse.far}`);
});

test("頂点の並びをあとで使う形には触らない", () => {
  const geometry = new THREE.PlaneGeometry(1, 1, 20, 20);
  geometry.userData[KEEPS_VERTEX_ORDER] = true;
  const { position } = geometry.attributes;
  assert.equal(slimGeometry(geometry, MeshoptSimplifier), false);
  assert.equal(geometry.attributes.position, position);
});

test("材質が読む uv と色だけを残す", () => {
  const names = (material) => [...attributesReadBy(material)].sort();
  assert.deepEqual(names(new THREE.MeshStandardMaterial()), ["normal", "position"]);
  const second = new THREE.Texture();
  second.channel = 1;
  assert.deepEqual(names(new THREE.MeshStandardMaterial({ map: new THREE.Texture(), aoMap: second })), ["normal", "position", "uv", "uv1"]);
  assert.deepEqual(names(new THREE.MeshStandardMaterial({ vertexColors: true })), ["color", "normal", "position"]);
  const cloth = new THREE.MeshStandardMaterial();
  cloth.userData.interiorSkin = { velvet: { nap: {} } };
  assert.deepEqual(names(cloth), ["normal", "position", "uv"]);
});

test("電車ごと間引いても、計器の針は動き、逆転器の鍵の頂点は元のまま", async () => {
  const train = createTrain(1);
  const { front, rear } = train.userData.cabControls;
  const keys = [front, rear].map(({ reverser }) => reverser.mesh.geometry);
  const keyPositions = keys.map((geometry) => geometry.attributes.position);
  const { before, after } = await slimTrain(train, toleranceM);
  assert.ok(after < before * 0.6, `${before} → ${after}`);
  keys.forEach((geometry, i) => assert.equal(geometry.attributes.position, keyPositions[i]));

  // 札の写真は、間引いたあとに届く（fakeDom の画像は届かない）。
  const signs = [];
  train.traverse((object) => { if (object.name === "deha200-interior-exit-signs") signs.push(object); });
  assert.ok(signs.length > 0);
  for (const sign of signs) assert.ok(sign.geometry.attributes.uv, "「出口」の札の uv が無い");

  // 描く側が持っている形から読む（針の部品が覚えている配列ではなく）。
  const drawn = () => Array.from(train.getObjectByName("cab-gauge-needles").geometry.attributes.position.array);
  const { cabGauges } = train.userData;
  poseCabGauges(cabGauges, { bcKpa: 0, mrKpa: 0, currentA: 0 });
  const rest = drawn();
  poseCabGauges(cabGauges, { bcKpa: 200, mrKpa: 700, currentA: 100 });
  const moved = drawn().filter((value, i) => Math.abs(value - rest[i]) > 0.002).length;
  assert.ok(moved > 0, "針が動いていない");
});
