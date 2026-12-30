// カメラを据える（cameraRig.ts）を、動く電車に当てて1 frameずつ動かす。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import {
  CAB_DEFAULT_PITCH,
  CAB_VIEWPOINT,
  CAMERA_FAR_M,
  CAMERA_MODE_TRANSITION_SECONDS,
  CONFINED_FOLLOW,
  DEFAULT_CAMERA_FOCAL_LENGTH_MM,
  MAP_ORBIT_LIMITS,
  REVIEW_HEIGHT_LIMITS,
  clampReviewHeight,
  worldFogOff,
} from "../../../content/tamaden-1969/runtime/cameraControls.ts";
import { doorShotAt, doorShotFor, doorShotSeconds, doorViewFor } from "../../../content/tamaden-1969/runtime/doorView.ts";
import { VEHICLE_LENGTH } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { ROUTE_LENGTH, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const { createCanvas } = installFakeDom();
const { bodyPlanHalfWidthAtStation } = await loadRuntime("deha200Geometry.ts");
const { createCameraRig, placeCabCameras } = await loadRuntime("cameraRig.ts");
const { INSPECTION_VIEWS, createRuntimeControls } = await loadRuntime("runtimeControls.ts");

function setupRig(initialMode) {
  const controls = createRuntimeControls(false);
  controls.cameraMode = initialMode;
  controls.reviewFocus = { x: 120, z: -40, heightM: 600 };
  const canvas = Object.assign(createCanvas(), { clientWidth: 1280, clientHeight: 720 });
  const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.22, CAMERA_FAR_M);
  const orthographicCamera = new THREE.OrthographicCamera();
  const renderPass = { camera };
  const train = new THREE.Group();
  const frontCar = new THREE.Group();
  const rearCar = new THREE.Group();
  frontCar.position.z = -5.4;
  rearCar.position.z = 5.4;
  train.add(frontCar, rearCar);
  const rig = createCameraRig({
    canvas, camera, orthographicCamera, renderPass, gtaoPass: { camera },
    train, frontCar, rearCar, controls, terrainHeightAt: () => null, onPassengerSeated: () => {}, onPassengerSeatNearby: () => {},
  });
  /**
   * 電車が x 方向へ `x` m 進んだ所で1 frame据える。`heading` は電車の向き（y 軸まわり）。
   * 視点と点検は controls に書いたものを使う。
   */
  const frameAt = (x, { heading = 0, realDeltaSeconds = 1 / 60, cabMirror = 1, confinedWeight = 0 } = {}) => {
    const center = new THREE.Vector3(x, 0, 0);
    train.position.copy(center);
    train.rotation.set(0, heading, 0);
    train.updateMatrixWorld(true);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(train.quaternion);
    const lateralVector = new THREE.Vector3(1, 0, 0).applyQuaternion(train.quaternion);
    return rig.update({
      mode: controls.cameraMode, inspecting: controls.inspecting, realDeltaSeconds, center, forward, lateralVector,
      routeDistance: 600 + x, cabMirror, leadingCar: cabMirror > 0 ? frontCar : rearCar,
      leadingBodyForward: forward, leadingBodyLateral: lateralVector,
      frontCarWorldQuaternion: frontCar.getWorldQuaternion(new THREE.Quaternion()), confinedWeight,
    });
  };
  return { camera, orthographicCamera, renderPass, canvas, controls, train, frontCar, rearCar, frameAt };
}

test("レビューは電車を追わず、補間もしない：電車が走っても視点は置いた所に留まる", () => {
  const { camera, frameAt } = setupRig("review");
  assert.equal(frameAt(0).poseErrorM, 0);
  const placed = camera.position.clone();
  for (let step = 1; step <= 10; step += 1) {
    assert.equal(frameAt(step * 0.5).poseErrorM, 0);
    assert.ok(camera.position.distanceTo(placed) < 1e-9, "電車の移動ぶんが視点に足されている");
  }
  assert.deepEqual(camera.position.toArray(), [120, 600, -40 - 600 * 0.22]);
});

test("レビューと俯瞰は直接操作なので、動かした所へその frame で据え、追尾だけが補間で遅れて寄る", () => {
  // 補間すると、ドラッグやホイールで動かしている最中に遅れて揺り戻す。動かす量は1 frameの
  // ドラッグ・ホイールの程度（大きく飛ぶと補間ではなく snap になり、どの視点でも誤差0になる）。
  const review = setupRig("review");
  review.frameAt(0);
  review.controls.reviewFocus.x += 1.5;
  assert.equal(review.frameAt(0.5).poseErrorM, 0);

  const map = setupRig("map");
  map.frameAt(0);
  map.controls.mapOrbit.yaw += 0.01;
  assert.equal(map.frameAt(0.5).poseErrorM, 0);

  const follow = setupRig("follow");
  follow.frameAt(0);
  follow.controls.followZoom = 1.05;
  assert.ok(follow.frameAt(0.5).poseErrorM > 0, "追尾が補間していない");
});

test("レビュー・点検と、俯瞰・追尾で引いたときだけ霧を切り、運転中の見え方は変えない", () => {
  const near = { inspecting: false, mapDistanceM: 70, followZoom: 1 };
  assert.equal(worldFogOff({ ...near, mode: "review" }), true);
  assert.equal(worldFogOff({ ...near, mode: "cab", inspecting: true }), true);
  for (const mode of ["cab", "passenger", "follow", "map"]) assert.equal(worldFogOff({ ...near, mode }), false, mode);
  assert.equal(worldFogOff({ ...near, mode: "map", mapDistanceM: 1000 }), true);
  assert.equal(worldFogOff({ ...near, mode: "follow", followZoom: 20 }), true);
  // 運転席と客席は、どれだけ寄り引きの値が大きくても霧を切らない。
  assert.equal(worldFogOff({ mode: "cab", inspecting: false, mapDistanceM: 3000, followZoom: 100 }), false);
  assert.equal(worldFogOff({ mode: "passenger", inspecting: false, mapDistanceM: 3000, followZoom: 100 }), false);
});

test("レビューは回廊全体が1画面へ入る高さまで引け、その高さも俯瞰の上限も camera.far の内側にある", () => {
  // 測るのは延長ではなく広がり。route は南西へ斜めに走るので、画面に要るのは延長ではなく
  // bbox の辺。35mm換算35mmの垂直画角は約37.8°で、見える縦の範囲は約0.684h。
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let d = 0; d <= ROUTE_LENGTH; d += 5) {
    minZ = Math.min(minZ, routeZ(d));
    maxZ = Math.max(maxZ, routeZ(d));
  }
  const bandM = 250;
  assert.ok(REVIEW_HEIGHT_LIMITS.max * 0.684 > (maxZ - minZ) + bandM * 2,
    `縦 ${(REVIEW_HEIGHT_LIMITS.max * 0.684).toFixed(0)} m では回廊の ${(maxZ - minZ + bandM * 2).toFixed(0)} m が入らない`);
  assert.equal(clampReviewHeight(9999), REVIEW_HEIGHT_LIMITS.max);
  // far より外へ引くと、引いた先が消える。
  assert.ok(REVIEW_HEIGHT_LIMITS.max < CAMERA_FAR_M);
  assert.ok(MAP_ORBIT_LIMITS.maxDistanceM < CAMERA_FAR_M);
});

test("運転席は車両の中の点（D-VEH-EYE の肩越し）に毎 frame そのまま据え、走っても補間で遅れない", () => {
  const { camera, frontCar, frameAt } = setupRig("cab");
  for (let step = 0; step <= 10; step += 1) {
    assert.equal(frameAt(step * 0.6, { heading: step * 0.02 }).poseErrorM, 0);
    const expected = frontCar.localToWorld(new THREE.Vector3(CAB_VIEWPOINT.x, CAB_VIEWPOINT.y, CAB_VIEWPOINT.z));
    assert.ok(camera.position.distanceTo(expected) < 1e-9);
  }
});

test("渋谷ゆきでは運転士が後位車の運転台へ移り、視点は前位車の点の鏡像（縦も横も返る）", () => {
  const { camera, rearCar, frameAt } = setupRig("cab");
  frameAt(0, { cabMirror: -1 });
  const expected = rearCar.localToWorld(new THREE.Vector3(-CAB_VIEWPOINT.x, CAB_VIEWPOINT.y, -CAB_VIEWPOINT.z));
  assert.ok(camera.position.distanceTo(expected) < 1e-9);
});

test("視点を替えると、前の位置と注視点から新しい視点へ決めた時間で移る", () => {
  const { canvas, controls, frameAt } = setupRig("follow");
  frameAt(0);
  controls.cameraMode = "cab";
  let elapsed = 0;
  while (elapsed < CAMERA_MODE_TRANSITION_SECONDS / 2) {
    frameAt(0);
    elapsed += 1 / 60;
  }
  const halfway = Number(canvas.dataset.cameraTransitionProgress);
  assert.ok(halfway > 0 && halfway < 1, `半ばの進み ${halfway}`);
  assert.ok(frameAt(0).poseErrorM > 0, "半ばで新しい視点に着いている");
  elapsed += 1 / 60;
  while (elapsed < CAMERA_MODE_TRANSITION_SECONDS + 0.05) {
    frameAt(0);
    elapsed += 1 / 60;
  }
  assert.equal(canvas.dataset.cameraTransitionProgress, "1.000");
  assert.equal(frameAt(0).poseErrorM, 0);
});

/** 運転席で扉を開けたときの、外の画への切り替え（useCameraControls.ts と同じ書き込み）。渋谷はビルの中のホーム。 */
function openDoorsFromCab(place) {
  const rig = setupRig("cab");
  // 実物の編成と同じく、車体の原点は連接の中心（articulatedUnit.ts）。
  rig.frontCar.position.z = 0;
  rig.rearCar.position.z = 0;
  const at = { confinedWeight: place === "shibuya" ? 1 : 0 };
  rig.frameAt(0, at);
  const { controls } = rig;
  const { zoom, ...orbit } = doorViewFor(1280, 720, place);
  controls.doorReturn = { ...controls.orbit };
  controls.cameraMode = "follow";
  controls.orbit = orbit;
  controls.followZoom = zoom;
  controls.doorGlide = place;
  return { ...rig, at, id: doorShotFor(false, place) };
}

test("運転席で扉を開けると、外の画へ1コマで替わり、飛ばずに追尾の構図へ着き、閉まると1コマで運転席に戻る", () => {
  for (const place of ["street", "kerb", "shibuya"]) {
    const { camera, controls, frameAt, at, id } = openDoorsFromCab(place);
    frameAt(0, at);
    const [ahead, left, up] = doorShotAt(id, 0).eye;
    // 電車は −z を向き、原点に居る。
    assert.ok(camera.position.distanceTo(new THREE.Vector3(-left, up, -ahead)) < 0.01, "最初のコマが、戸口の脇から振り返った画でない");
    let previous = camera.position.clone();
    let fov = camera.fov;
    for (let elapsed = 0; elapsed < doorShotSeconds(id) + 0.5; elapsed += 1 / 60) {
      frameAt(0, at);
      const speed = camera.position.distanceTo(previous) * 60;
      assert.ok(speed < 25, `${id} ${elapsed.toFixed(2)} 秒で ${speed.toFixed(1)} m/s`);
      assert.ok(Math.abs(camera.fov - fov) < 1, `${id} ${elapsed.toFixed(2)} 秒で画角が飛ぶ`);
      previous = camera.position.clone();
      fov = camera.fov;
    }
    assert.ok(frameAt(0, at).poseErrorM < 1e-6, "カットのあと、追尾の構図に着いていない");
    controls.doorReturn = null;
    controls.cameraMode = "cab";
    controls.doorGlide = "back";
    assert.ok(frameAt(0, at).poseErrorM < 1e-6, "運転席へ1コマで戻らない");
  }
});

test("扉のカットの途中でなぞると、カメラは飛ばずにその所からの追尾になり、ステップの光もなだらかに消える", () => {
  const { camera, controls, frameAt, at } = openDoorsFromCab("street");
  let light = 0;
  for (let elapsed = 0; elapsed < 3; elapsed += 1 / 60) light = frameAt(0, at).doorStepLight;
  assert.equal(light, 1);
  const held = camera.position.clone();
  controls.orbit.yaw += 0.02;
  for (let frame = 0; frame < 90; frame += 1) {
    const next = frameAt(0, at).doorStepLight;
    assert.ok(next <= light && light - next < 0.05, "ステップの光がぱっと消える");
    light = next;
  }
  assert.equal(light, 0);
  assert.ok(camera.position.distanceTo(held) < 0.5, `なぞった所から ${camera.position.distanceTo(held).toFixed(2)} m 動いた`);
});

test("扉のカットの途中でレンズを替えると、その場で効き、着くときに画角が飛ばない", () => {
  const { camera, controls, frameAt, at, id } = openDoorsFromCab("street");
  for (let elapsed = 0; elapsed < 2; elapsed += 1 / 60) frameAt(0, at);
  const before = camera.fov;
  controls.orbit.focalLengthMm *= 1.4;
  frameAt(0, at);
  assert.ok(camera.fov < before - 5, "レンズを替えても画が変わらない");
  let fov = camera.fov;
  for (let elapsed = 0; elapsed < doorShotSeconds(id) + 0.5; elapsed += 1 / 60) {
    frameAt(0, at);
    assert.ok(Math.abs(camera.fov - fov) < 1, `画角が ${fov.toFixed(1)}° から ${camera.fov.toFixed(1)}° へ飛ぶ`);
    fov = camera.fov;
  }
  assert.ok(frameAt(0, at).poseErrorM < 1e-6, "追尾の構図に着いていない");
});

test("渋谷の扉のカットでは、着いたあとも手前の物を透かさず、なぞるとなだらかに透かし始める", () => {
  const { controls, frameAt, at, id } = openDoorsFromCab("shibuya");
  for (let elapsed = 0; elapsed < doorShotSeconds(id) + 1; elapsed += 1 / 60) assert.equal(frameAt(0, at).seeThrough, 0);
  controls.orbit.yaw += 0.02;
  let before = 0;
  for (let frame = 0; frame < 70; frame += 1) {
    const { seeThrough } = frameAt(0, at);
    assert.ok(seeThrough >= before && seeThrough - before < 0.05, "透け方がぱっと変わる");
    before = seeThrough;
  }
  assert.equal(before, 1);
  const street = openDoorsFromCab("street");
  assert.equal(street.frameAt(0, street.at).seeThrough, 1);
});

test("扉を見る構図では、縦の画面でも横の画面でも、2両とも端まで入る", () => {
  for (const place of ["street", "kerb"]) for (const [width, height] of [[360, 800], [390, 844], [430, 932], [820, 1180], [844, 390], [1024, 768], [1280, 800], [1920, 1080]]) {
    const { camera, controls, frameAt } = setupRig("follow");
    const { zoom, ...orbit } = doorViewFor(width, height, place);
    controls.orbit = orbit;
    controls.followZoom = zoom;
    frameAt(0);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    // 車体の外周を、端の丸みごと、窓の下の高さでたどる。
    for (let station = 0; station <= 3; station += 0.1) for (const end of [-1, 1]) for (const side of [-1, 1]) {
      const [x, z] = [side * bodyPlanHalfWidthAtStation(station), end * (VEHICLE_LENGTH / 2 - station)];
      const seen = new THREE.Vector3(x, 1.5, z).project(camera);
      assert.ok(Math.abs(seen.x) < 1 && Math.abs(seen.y) < 1 && seen.z < 1, `${place} ${width}x${height}：車体の外周 (${x.toFixed(2)}, ${z.toFixed(2)}) が ${seen.x.toFixed(2)}, ${seen.y.toFixed(2)}`);
    }
  }
});

test("扉を見せているあいだに電車がよそへ移ったら、街の中を飛ばずに、その場で運転席に据わる", () => {
  const { controls, frameAt } = setupRig("follow");
  frameAt(0);
  controls.cameraMode = "cab";
  controls.doorGlide = "back";
  assert.ok(frameAt(700).poseErrorM < 1e-6);
  assert.equal(frameAt(700).poseErrorM, 0);
});

test("車体の点検は正面・側面・屋根・窓の法線を正投影で、斜めを透視で見る", () => {
  const { canvas, controls, renderPass, orthographicCamera, camera, frameAt } = setupRig("follow");
  controls.inspecting = true;
  for (const view of INSPECTION_VIEWS) {
    controls.inspectionView = view;
    frameAt(0);
    const orthographic = !/^(left|right)-(15|30)$/.test(view);
    assert.equal(canvas.dataset.projection, orthographic ? "orthographic" : "perspective", view);
    assert.equal(renderPass.camera, orthographic ? orthographicCamera : camera, view);
  }
  // 窓の法線の2視点は、点検の視点の一覧に入っている。
  assert.ok(INSPECTION_VIEWS.includes("left-window-normal") && INSPECTION_VIEWS.includes("right-window-normal"));
});

test("屋根の点検は電車の真上27 mから見下ろし、画面の上を車両の向きから決める（曲線・勾配でも長手が水平）", () => {
  const { camera, controls, train, frameAt } = setupRig("follow");
  controls.inspecting = true;
  controls.inspectionView = "roof";
  const heading = 0.7;
  frameAt(12, { heading });
  const above = new THREE.Vector3(0, 27, 0).applyQuaternion(train.quaternion).add(train.position);
  assert.ok(camera.position.distanceTo(above) < 1e-9, "屋根の点検が電車の真上に無い");
  const expectedUp = new THREE.Vector3(-1, 0, 0).applyQuaternion(train.quaternion);
  assert.ok(camera.up.distanceTo(expectedUp) < 1e-9, "画面の上が車両の向きから決まっていない");
});

test("先に描いておくのに使う運転席のカメラは、運転席に移ったときに描くカメラと同じ所・同じ画角", () => {
  for (const cabMirror of [1, -1]) {
    const { camera, controls, frontCar, rearCar, train, frameAt } = setupRig("follow");
    frameAt(0, { heading: 0.4, cabMirror });
    const cab = new THREE.PerspectiveCamera();
    const leaving = new THREE.PerspectiveCamera();
    const shownAt = camera.position.clone();
    placeCabCameras(cab, leaving, camera, {
      leadingCar: cabMirror > 0 ? frontCar : rearCar, cabMirror,
      leadingBodyForward: new THREE.Vector3(0, 0, -1).applyQuaternion(train.quaternion),
      leadingBodyLateral: new THREE.Vector3(1, 0, 0).applyQuaternion(train.quaternion),
    });
    assert.deepEqual(camera.position.toArray(), shownAt.toArray(), "描いているカメラは動かさない");
    controls.cameraMode = "cab";
    controls.orbit = { yaw: 0, pitch: CAB_DEFAULT_PITCH, focalLengthMm: DEFAULT_CAMERA_FOCAL_LENGTH_MM.cab };
    // 押したコマは、いまの所から運転席のレンズで描く。
    frameAt(0, { heading: 0.4, cabMirror, realDeltaSeconds: 0 });
    assert.ok(leaving.position.distanceTo(camera.position) < 1e-6 && leaving.fov === camera.fov);
    frameAt(0, { heading: 0.4, cabMirror, realDeltaSeconds: CAMERA_MODE_TRANSITION_SECONDS });
    frameAt(0, { heading: 0.4, cabMirror });
    assert.ok(cab.position.distanceTo(camera.position) < 1e-6);
    assert.ok(cab.quaternion.angleTo(camera.quaternion) < 1e-6);
    assert.equal(cab.fov, camera.fov);
  }
});
