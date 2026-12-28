import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { SINGLE_SHADOW_HALF_M, SUN_CASCADE_COUNT, SunCascades } from "../../../content/tamaden-1969/runtime/sunCascades.ts";

/** 描画ループと同じ組み方：太陽は原点から (-55, 80, 35)、運転台の高さから前を見るカメラ。 */
function rig() {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.position.set(-55, 80, 35);
  sun.shadow.camera.far = 230;
  scene.add(sun, sun.target);
  const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.22, 5000);
  scene.add(camera);
  const cascades = new SunCascades(sun, camera, [4096, 2048, 2048]);
  cascades.cascaded = true;
  cascades._init({ renderer: { coordinateSystem: THREE.WebGPUCoordinateSystem, reversedDepthBuffer: false } });
  return { scene, camera, cascades };
}

function look(camera, position, heading) {
  camera.position.copy(position);
  camera.lookAt(position.clone().add(new THREE.Vector3(Math.sin(heading), -0.08, Math.cos(heading))));
  camera.updateMatrixWorld();
}

/** 段の影カメラを、three が影を描くときと同じに組む。 */
function shadowCameraOf(cascade) {
  cascade.shadow.updateMatrices(cascade);
  return cascade.shadow.camera;
}

test("どの段も、受け持つ視界のかけらを影カメラの中に収め、太陽側に150 mの余白を持つ", () => {
  const { camera, cascades } = rig();
  for (const [subjectM, heading] of [[0, 0.3], [23, 2.1], [400, -1.2]]) {
    look(camera, new THREE.Vector3(120, subjectM > 100 ? 300 : 2.5, -80), heading);
    cascades.subjectDistanceM = subjectM;
    cascades.updateBefore();
    cascades.lights.forEach((cascade, i) => {
      const shadowCamera = shadowCameraOf(cascade);
      const slice = cascades.frustums[i].vertices;
      for (const corner of [...slice.near, ...slice.far]) {
        const p = corner.clone().applyMatrix4(camera.matrixWorld).applyMatrix4(shadowCamera.matrixWorldInverse);
        const label = `subject ${subjectM} m, cascade ${i}`;
        assert.ok(p.x >= shadowCamera.left - 1e-6 && p.x <= shadowCamera.right + 1e-6, `${label}: x ${p.x}`);
        assert.ok(p.y >= shadowCamera.bottom - 1e-6 && p.y <= shadowCamera.top + 1e-6, `${label}: y ${p.y}`);
        assert.ok(-p.z >= 150 - 1e-6 && -p.z <= shadowCamera.far, `${label}: depth ${-p.z} / far ${shadowCamera.far}`);
      }
    });
  }
});

test("カメラが動いても、段の影マップの画素の格子は世界に止まったまま", () => {
  const { camera, cascades } = rig();
  cascades.subjectDistanceM = 23;
  const probe = new THREE.Vector3(100, 0, 100);
  look(camera, new THREE.Vector3(12.34, 4.1, -7.89), 0.4);
  cascades.updateBefore();
  const before = cascades.lights.map((cascade) => probe.clone().applyMatrix4(shadowCameraOf(cascade).matrixWorldInverse));
  look(camera, new THREE.Vector3(49.6, 4.3, 61.2), 0.55);
  cascades.updateBefore();
  cascades.lights.forEach((cascade, i) => {
    const shadowCamera = shadowCameraOf(cascade);
    const after = probe.clone().applyMatrix4(shadowCamera.matrixWorldInverse);
    const texelM = (shadowCamera.right - shadowCamera.left) / cascade.shadow.mapSize.x;
    for (const axis of ["x", "y"]) {
      const texels = (after[axis] - before[i][axis]) / texelM;
      assert.ok(Math.abs(texels - Math.round(texels)) < 1e-4, `cascade ${i} ${axis}: ${texels}`);
    }
  });
});

test("止まったカメラでは中の段を2 frame、遠くの段を4 frameに1回描き、大きく動けばすぐ全部描く", () => {
  const { camera, cascades } = rig();
  cascades.subjectDistanceM = 23;
  look(camera, new THREE.Vector3(0, 4, 0), 0);
  cascades.updateBefore();
  const draws = Array(SUN_CASCADE_COUNT).fill(0);
  for (let frame = 0; frame < 8; frame += 1) {
    cascades.lights.forEach((cascade) => { cascade.shadow.needsUpdate = false; });
    cascades.updateBefore();
    cascades.lights.forEach((cascade, i) => { if (cascade.shadow.needsUpdate) draws[i] += 1; });
  }
  assert.deepEqual(draws, [8, 4, 2]);

  cascades.lights.forEach((cascade) => { cascade.shadow.needsUpdate = false; });
  // 半周振り向く（俯瞰の回転や視点の切り替え）。
  look(camera, new THREE.Vector3(0, 4, 0), Math.PI);
  cascades.updateBefore();
  assert.deepEqual(cascades.lights.map((cascade) => cascade.shadow.needsUpdate), [true, true, true]);
});

test("俯瞰でないときは、電車を中心にした±75 mの1枚だけを毎 frame 描き、格子は世界に止まる", () => {
  const { camera, cascades } = rig();
  cascades.cascaded = false;
  const probe = new THREE.Vector3(100, 0, 100);
  let before = null;
  for (const train of [new THREE.Vector3(12.34, 4.1, -7.89), new THREE.Vector3(49.6, 4.3, 61.2)]) {
    look(camera, train.clone().add(new THREE.Vector3(0, 6, -23)), 0.4);
    cascades.focus.copy(train);
    cascades.subjectDistanceM = 23;
    cascades.lights.forEach((cascade) => { cascade.shadow.needsUpdate = false; });
    cascades.updateBefore();
    assert.deepEqual(cascades.lights.map((cascade) => cascade.shadow.needsUpdate), [true, false, false]);
    const shadowCamera = shadowCameraOf(cascades.lights[0]);
    assert.equal(shadowCamera.right - shadowCamera.left, 2 * SINGLE_SHADOW_HALF_M);
    const texelM = (2 * SINGLE_SHADOW_HALF_M) / cascades.lights[0].shadow.mapSize.x;
    const centre = train.clone().applyMatrix4(shadowCamera.matrixWorldInverse);
    assert.ok(Math.abs(centre.x) <= texelM / 2 + 1e-6 && Math.abs(centre.y) <= texelM / 2 + 1e-6, `centre ${centre.x}, ${centre.y}`);
    const after = probe.clone().applyMatrix4(shadowCamera.matrixWorldInverse);
    if (before) for (const axis of ["x", "y"]) {
      const texels = (after[axis] - before[axis]) / texelM;
      assert.ok(Math.abs(texels - Math.round(texels)) < 1e-4, `${axis}: ${texels}`);
    }
    before = after;
  }
  // 全部の画素が手前の段を引く（境目は奥の端）。
  assert.deepEqual(cascades.breaks, [1, 1, 1]);
});
