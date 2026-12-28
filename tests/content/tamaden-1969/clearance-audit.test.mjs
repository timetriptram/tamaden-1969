// 軌道へ入り込んだ物を数える監査（clearanceAudit.ts）を、置いた物で動かす。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createClearanceAudit } = await loadRuntime("clearanceAudit.ts");
const { worldPoint } = await loadRuntime("routeFrame.ts");
const { createDogenzakaTransition } = await loadRuntime("sites/dogenzaka1969.ts");

const envelopeDoc = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json", import.meta.url), "utf8"));

/** 距離程 `distanceM`・横 `lateralM` のレール面から `bottomM`〜`topM` に立つ箱。 */
function postAt(name, distanceM, lateralM, bottomM, topM) {
  const base = worldPoint(distanceM, lateralM);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, topM - bottomM, 0.2), new THREE.MeshBasicMaterial());
  mesh.name = name;
  mesh.position.set(base.x, base.y + (bottomM + topM) / 2, base.z);
  return mesh;
}

const audit = (scene, skip = []) => createClearanceAudit({ scene, skip, edition: () => "tamaden-1969" })();

test("包絡は干渉台帳（REF-INT-CLEARANCE-ENVELOPE-1969）と同じ幅と高さを使う", () => {
  const { envelope } = audit(new THREE.Scene());
  assert.equal(envelope.halfWidthM, envelopeDoc.envelope.halfWidthM);
  assert.equal(envelope.topM, envelopeDoc.envelope.heightM);
});

test("包絡の中に立つ物だけを数え、横・上・走行面の物と、除いた物は数えない", () => {
  const scene = new THREE.Scene();
  scene.add(postAt("inside", 600, 1.0, 3.5, 4.5));
  scene.add(postAt("beside", 600, 3.4, 1, 4));
  scene.add(postAt("above", 600, 0.5, 6, 7));
  scene.add(postAt("surface", 600, 0.5, -0.1, 0.2));
  const vehicle = new THREE.Group();
  vehicle.add(postAt("vehicle-part", 600, 0, 1, 3));
  scene.add(vehicle);

  const result = audit(scene, [vehicle]);
  assert.deepEqual(result.findings.map((finding) => finding.name), ["inside"]);
  const [inside] = result.findings;
  assert.ok(Math.abs(inside.minLateralM - 0.9) < 0.05, `横 ${inside.minLateralM} m`);
  assert.ok(Math.abs(inside.aboveRailM[0] - 3.5) < 0.05 && Math.abs(inside.aboveRailM[1] - 4.5) < 0.05, `高さ ${inside.aboveRailM}`);
  assert.ok(inside.routeRangeM[0] >= 599.8 && inside.routeRangeM[1] <= 600.2, `距離程 ${inside.routeRangeM}`);
  assert.equal(result.edition, "tamaden-1969");
});

function dogenzakaTransition() {
  const scene = new THREE.Scene();
  const material = () => new THREE.MeshStandardMaterial();
  createDogenzakaTransition(scene, material(), material(), material(), material(), material());
  scene.updateMatrixWorld(true);
  return scene;
}

test("道玄坂上の交差点の部材は、曲線と勾配の上でも包絡に入らない", () => {
  // 1つのフレームに吊るしていたころは、擁壁が横 0.76 m・高さ 1.1–1.9 m に来ていた。
  // 部材はそれぞれ自分の距離程へ置く。
  const scene = dogenzakaTransition();
  const names = [];
  scene.traverse((object) => { if (object instanceof THREE.Mesh) names.push(object.name); });
  assert.ok(names.some((name) => name.startsWith("dogenzaka-guardrail-")), "ガードレールが無い");
  assert.deepEqual(audit(scene).findings, []);
});
