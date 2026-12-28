// 包み込む棟を膜にする（modernSightAids.ts の B1）の「中に居るか」の判定を、
// 実際の PLATEAU の棟で確かめる。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { loadRuntime } from "./runtimeModule.mjs";

const { createEnclosureVeil, installNodeSightAids } = await loadRuntime("modernSightAids.ts");
const { buildModernLandmarkGeometry } = await loadRuntime("corridorFabric.ts");

const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, publicDirectory), "utf8"));

// TSL の差し込みは node では動かないので、形を持つだけの物に替える。
installNodeSightAids({
  applyVeilNodes() {},
  createEdgeLineMaterial: () => new THREE.LineBasicMaterial(),
  NodeLineSegments2: class extends THREE.LineSegments {},
});

/** 上向きの面と下向きの面が同じ高さで重なる所（積んだ箱の境目）。 */
function stackedJoint(geometry) {
  const position = geometry.getAttribute("position");
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const up = [];
  const down = new Set();
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    normal.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    if (Math.abs(a.y - b.y) > 1e-3 || Math.abs(a.y - c.y) > 1e-3) continue;
    const key = a.y.toFixed(2);
    if (normal.y > 0.99) up.push({ y: a.y, centre: a.clone().add(b).add(c).divideScalar(3) });
    if (normal.y < -0.99) down.add(key);
  }
  return up.find((face) => down.has(face.y.toFixed(2)) && face.y > geometry.boundingBox.min.y + 3);
}

test("箱を積んだ棟の下の箱に居ると、境目の面が重なっていても中と判定する", async () => {
  const pkg = await readJson("modern/landmarks/b-27afc0e5.json");
  const { geometry } = buildModernLandmarkGeometry(pkg);
  geometry.computeBoundingBox();
  const joint = stackedJoint(geometry);
  assert.ok(joint, "b-27afc0e5 は低層部の屋根と上の箱の床裏が同じ高さにある");

  const scene = new THREE.Scene();
  const exterior = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.FrontSide }));
  const interior = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.BackSide }));
  scene.add(exterior, interior);
  scene.updateMatrixWorld(true);

  const veil = createEnclosureVeil();
  veil.register("b-27afc0e5", exterior, interior, { heightM: 4, levelsM: null });
  // 境目の2 m下。上へ撃つと、殻（下の箱の屋根）と外皮（上の箱の床裏）に同じ距離で当たる。
  const eye = new THREE.Vector3(joint.centre.x, joint.y - 2, joint.centre.z);
  veil.update(eye, true, 0.25);
  assert.deepEqual(veil.insideIds(), ["b-27afc0e5"]);
  assert.equal(exterior.material.side, THREE.BackSide, "中に居る棟は外皮を裏から膜にする");

  // 棟の外（真上）では中にしない。
  veil.update(new THREE.Vector3(joint.centre.x, geometry.boundingBox.max.y + 5, joint.centre.z), true, 0.25);
  assert.deepEqual(veil.insideIds(), []);
});

/** 外皮と殻を場面に置いて、膜に登録する。 */
async function placeLandmark(id, approach) {
  const pkg = await readJson(`modern/landmarks/${id}.json`);
  const { geometry } = buildModernLandmarkGeometry(pkg);
  geometry.computeBoundingBox();
  const scene = new THREE.Scene();
  const original = new THREE.MeshStandardMaterial({ side: THREE.FrontSide });
  const exterior = new THREE.Mesh(geometry, original);
  const interior = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ side: THREE.BackSide }));
  scene.add(exterior, interior);
  scene.updateMatrixWorld(true);
  const veil = createEnclosureVeil();
  veil.register(id, exterior, interior, { heightM: 4, levelsM: null }, approach);
  return { veil, exterior, original, box: geometry.boundingBox };
}

/** 膜の出入りのフェードが済むまで進める。 */
const settleVeil = (veil, camera, subject) => {
  for (let i = 0; i < 20; i += 1) veil.update(camera, true, 0.1, subject);
};
const firstOf = (material) => (Array.isArray(material) ? material[0] : material);

test("軌道が中を通る棟は、電車が中に居れば、カメラが外でも外から見た向きで膜になる", async () => {
  // 渋谷の駅ビル（軌道が中を270 m通る）。
  const { veil, exterior, original, box } = await placeLandmark("shibuya-station-block", true);
  const centre = box.getCenter(new THREE.Vector3());
  const above = new THREE.Vector3(centre.x, box.max.y + 5, centre.z);

  // 遠くに居るあいだは元の外皮のまま。
  const far = new THREE.Vector3(box.max.x + 300, centre.y, box.max.z + 300);
  settleVeil(veil, far, far);
  assert.deepEqual(veil.veiledIds(), []);
  assert.equal(exterior.material, original);

  // 電車が中、カメラは屋根のすぐ上（追尾）。
  settleVeil(veil, above, centre);
  assert.deepEqual(veil.insideIds(), [], "カメラは棟の外");
  assert.deepEqual(veil.veiledIds(), ["shibuya-station-block"]);
  const membrane = firstOf(exterior.material);
  assert.notEqual(membrane, original);
  assert.equal(membrane.side, THREE.FrontSide, "外から見るので外皮の表を膜にする");
  assert.equal(membrane.userData.uniforms.veilUnlit.value, 1);
  const membraneOpacity = membrane.opacity;
  assert.ok(membraneOpacity < 0.5, `膜が透けていない：${membraneOpacity}`);

  // 電車が中に居るまま、カメラだけ遠くへ引くと、外壁の写真と日なた・日陰を残して透かす
  // （作者 2026-12-24）。膜の明るい色と階の線は出さない。
  settleVeil(veil, new THREE.Vector3(centre.x, box.max.y + 200, centre.z), centre);
  const distant = firstOf(exterior.material);
  assert.deepEqual(veil.veiledIds(), ["shibuya-station-block"]);
  for (const name of ["veilUnlit", "veilTint", "veilFloors"]) assert.equal(distant.userData.uniforms[name].value, 0, name);
  assert.ok(distant.opacity > membraneOpacity && distant.opacity < 1, `遠くの濃さ：${distant.opacity}`);

  // 離れると元の外皮へ戻る。
  settleVeil(veil, far, far);
  assert.deepEqual(veil.veiledIds(), []);
  assert.equal(exterior.material, original);

  // 作者が「膜」を切ると、電車が中に居ても、待たずに元の外皮で描く。
  settleVeil(veil, above, centre);
  assert.deepEqual(veil.veiledIds(), ["shibuya-station-block"]);
  veil.update(above, false, 0.1, centre);
  assert.deepEqual(veil.veiledIds(), []);
  assert.equal(exterior.material, original);
});

test("軌道が中を通る棟は、近づくほど膜に寄り、元の姿から続けて変わる", async () => {
  const { veil, exterior, box } = await placeLandmark("shibuya-station-block", true);
  const centre = box.getCenter(new THREE.Vector3());
  const at = (distanceM) => new THREE.Vector3(box.max.x + distanceM, centre.y, centre.z);
  const states = [58, 40, 25].map((distanceM) => {
    settleVeil(veil, at(distanceM), at(distanceM));
    const membrane = firstOf(exterior.material);
    return { opacity: membrane.opacity, unlit: membrane.userData.uniforms?.veilUnlit.value };
  });
  // 膜へ移りはじめは、ほぼ元のまま（不透明で、元と同じに照らす）。
  assert.ok(states[0].opacity > 0.97 && states[0].unlit < 0.03, `移りはじめで跳ぶ：${JSON.stringify(states[0])}`);
  assert.ok(states[1].opacity < states[0].opacity && states[2].opacity < states[1].opacity, `近づいても薄くならない：${JSON.stringify(states)}`);
});

test("軌道が通らない棟は、電車が近くに居ても外からは膜にしない", async () => {
  const { veil, exterior, original, box } = await placeLandmark("b-27afc0e5", false);
  const centre = box.getCenter(new THREE.Vector3());
  // 電車は棟のすぐ脇（外接箱の5 m外）。中にめり込んだときは次のテスト。
  const beside = new THREE.Vector3(box.max.x + 5, box.min.y, centre.z);
  settleVeil(veil, new THREE.Vector3(centre.x, box.max.y + 30, centre.z), beside);
  assert.deepEqual(veil.veiledIds(), []);
  assert.equal(exterior.material, original);
});

test("「線画」を切っても、カメラが中に入った棟と電車がめり込んだ棟は膜にする", async () => {
  // 軌道が通らない棟（渋谷の駅ビル低層部）。下の箱の中の1点を使う。
  const { veil, exterior, original, box } = await placeLandmark("b-27afc0e5", false);
  const joint = stackedJoint(exterior.geometry);
  const insidePoint = new THREE.Vector3(joint.centre.x, joint.y - 2, joint.centre.z);
  const above = new THREE.Vector3(joint.centre.x, box.max.y + 30, joint.centre.z);
  const off = (camera, subject) => {
    for (let i = 0; i < 20; i += 1) veil.update(camera, false, 0.1, subject);
  };

  // カメラが中。
  off(insidePoint, above);
  assert.deepEqual(veil.insideIds(), ["b-27afc0e5"]);
  assert.notEqual(exterior.material, original);

  // カメラは外、電車がめり込んでいる（渡すのはレール面、車体の中ほどは2 m上）。
  off(above, insidePoint.clone().setY(insidePoint.y - 2));
  assert.deepEqual(veil.insideIds(), []);
  assert.deepEqual(veil.veiledIds(), ["b-27afc0e5"]);

  // 電車が出れば元へ戻る。
  off(above, above);
  assert.deepEqual(veil.veiledIds(), []);
  assert.equal(exterior.material, original);
});

test("膜にした棟は、影を落とす物を揃え直しても、膜のあいだ影を落とさない", async () => {
  // 渋谷の駅ビル。影を受ける物に影を落とさせる揃え直し（0.5秒ごと）が膜の棟まで戻すと、
  // その1 frame は軌道の地面がみな駅ビルの影になり、運転台が暗く瞬いた。
  const { syncShadowCasters } = await loadRuntime("renderPipeline.ts");
  const { veil, exterior, box } = await placeLandmark("shibuya-station-block", true);
  exterior.receiveShadow = true;
  syncShadowCasters(exterior.parent);
  assert.equal(exterior.castShadow, true, "膜でないときは影を受ける物は影も落とす");

  const centre = box.getCenter(new THREE.Vector3());
  const above = new THREE.Vector3(centre.x, box.max.y + 30, centre.z);
  settleVeil(veil, above, centre);
  assert.deepEqual(veil.veiledIds(), ["shibuya-station-block"]);
  for (let i = 0; i < 3; i += 1) {
    syncShadowCasters(exterior.parent);
    assert.equal(exterior.castShadow, false, "膜のあいだに揃え直しで影が戻った");
    veil.update(above, true, 0.1, centre);
    assert.equal(exterior.castShadow, false);
  }

  // 膜を出たら、元どおり影を落とす。
  const far = new THREE.Vector3(box.max.x + 300, centre.y, box.max.z + 300);
  settleVeil(veil, far, far);
  assert.deepEqual(veil.veiledIds(), []);
  syncShadowCasters(exterior.parent);
  assert.equal(exterior.castShadow, true);
});
