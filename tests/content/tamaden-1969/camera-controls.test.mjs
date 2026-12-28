import test from "node:test";
import assert from "node:assert/strict";

import {
  CAMERA_MAX_LAG_M,
  DEFAULT_CAMERA_FOCAL_LENGTH_MM,
  cameraFocalLengthBySteps,
  cameraFocalLengthFromPinch,
  cameraFocalLengthFromWheel,
  cameraFovForFocalLength,
  cameraSmoothingAlpha,
  cameraTransitionProgress,
  shouldSnapCamera,
} from "../../../content/tamaden-1969/runtime/cameraControls.ts";

test("wheelとbuttonは正の焦点距離とmode別範囲を共有する", () => {
  assert.equal(cameraFocalLengthBySteps("follow", 27, -1), 23);
  assert.equal(cameraFocalLengthBySteps("follow", 27, 1), 31);
  assert.equal(cameraFocalLengthBySteps("cab", 10, -1), 8);
  assert.equal(cameraFocalLengthBySteps("map", 10, -1), 10);
  assert.equal(cameraFocalLengthFromWheel("map", 28, 120), 23.8);
  assert.equal(cameraFocalLengthFromWheel("follow", 132, -120), 135);
  assert.equal(cameraFocalLengthFromWheel("cab", 82, -120), 85);
});

test("pinchを広げると焦点距離が長くなり、狭めると短くなる", () => {
  assert.ok(cameraFocalLengthFromPinch("follow", 27, 100, 150) > 27);
  assert.ok(cameraFocalLengthFromPinch("follow", 27, 100, 50) < 27);
  assert.equal(cameraFocalLengthFromPinch("cab", 25, 0, 100), 25);
});

test("焦点距離を長くすると画角が単調に狭くなる", () => {
  assert.ok(cameraFovForFocalLength(18) > cameraFovForFocalLength(35));
  assert.ok(cameraFovForFocalLength(35) > cameraFovForFocalLength(85));
  assert.equal(DEFAULT_CAMERA_FOCAL_LENGTH_MM.cab, 12);
  assert.equal(DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow, 27);
  assert.equal(DEFAULT_CAMERA_FOCAL_LENGTH_MM.map, 28);
  assert.equal(cameraTransitionProgress(0), 0);
  assert.ok(cameraTransitionProgress(0.225) > 0 && cameraTransitionProgress(0.225) < 1);
  assert.equal(cameraTransitionProgress(0.45), 1);
});

test("camera補間は同じ実時間なら30/60/120 FPSで同じ応答になる", () => {
  const residualAfterOneSecond = (fps) => {
    const alpha = cameraSmoothingAlpha(1 / fps, 8);
    let residual = 1;
    for (let frame = 0; frame < fps; frame += 1) residual *= 1 - alpha;
    return residual;
  };
  const at30 = residualAfterOneSecond(30);
  assert.ok(Math.abs(at30 - residualAfterOneSecond(60)) < 1e-12);
  assert.ok(Math.abs(at30 - residualAfterOneSecond(120)) < 1e-12);
});

test("外部cameraの許容遅延を超えたposeはsnap対象になる", () => {
  assert.equal(shouldSnapCamera(CAMERA_MAX_LAG_M), false);
  assert.equal(shouldSnapCamera(CAMERA_MAX_LAG_M + 0.001), true);
  assert.equal(shouldSnapCamera(Number.NaN), true);
});

test("レビューのドラッグは地面が指について来る向きに動く", async () => {
  const THREE = await import("three");
  const {
    REVIEW_DEFAULT_HEIGHT_M,
    reviewFocusFromDrag,
    reviewPanPerPixelM,
  } = await import("../../../content/tamaden-1969/runtime/cameraControls.ts");

  // 画面の軸は runtime のレビューカメラそのものから取る。手で導くと符号を
  // 取り違える——実際、最初の実装は「画面右＝+X」と思い込んで逆になっていた。
  const focus = { x: 100, z: 200, heightM: REVIEW_DEFAULT_HEIGHT_M };
  const camera = new THREE.PerspectiveCamera(48, 16 / 9, 1, 3500);
  camera.position.set(focus.x, focus.heightM, focus.z - focus.heightM * 0.22);
  camera.up.set(0, 1, 0);
  camera.lookAt(new THREE.Vector3(focus.x, 0, focus.z));
  camera.updateMatrixWorld();
  const screenRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const screenUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  // レビューは真下に近い見下ろしなので、画面軸は水平面へ倒して読む。
  screenRight.y = 0; screenRight.normalize();
  screenUp.y = 0; screenUp.normalize();

  const perPixel = reviewPanPerPixelM(focus.heightM, 800);
  assert.ok(perPixel > 0);

  // 指を右へ100 px。地面が指について来るなら、注視点（＝カメラ）は画面左へ
  // 動く——つまり注視点の変位は screenRight と逆を向く。
  const right = reviewFocusFromDrag(focus, 100, 0, perPixel);
  const rightDelta = new THREE.Vector3(right.x - focus.x, 0, right.z - focus.z);
  assert.ok(rightDelta.dot(screenRight) < 0, `右ドラッグで注視点が画面右へ動いている（${rightDelta.dot(screenRight).toFixed(2)}）`);

  // 指を下へ100 px。同じく注視点は画面上へ動く。
  const down = reviewFocusFromDrag(focus, 0, 100, perPixel);
  const downDelta = new THREE.Vector3(down.x - focus.x, 0, down.z - focus.z);
  assert.ok(downDelta.dot(screenUp) > 0, `下ドラッグで注視点が画面下へ動いている（${downDelta.dot(screenUp).toFixed(2)}）`);

  // 動く量は高さに比例する。引いているときほど速い。
  assert.ok(reviewPanPerPixelM(2000, 800) > reviewPanPerPixelM(200, 800));
});

test("俯瞰は周回カメラ：距離で寄り引きし、全線が収まるところまで引ける", async () => {
  const {
    MAP_ORBIT_LIMITS,
    clampMapElevation,
    mapDistanceFromPinch,
    mapDistanceFromWheel,
    mapFocusFromDrag,
    mapOrbitOffset,
    mapOverviewFraming,
    mapSightRadiusM,
    mapYawBehind,
  } = await import("../../../content/tamaden-1969/runtime/cameraControls.ts");
  const { routeRuntimeSamples } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");

  // ホイールは距離。下へ回すと引き、上へ回すと寄る。範囲で止まる。
  assert.ok(mapDistanceFromWheel(70, 120) > 70);
  assert.ok(mapDistanceFromWheel(70, -120) < 70);
  assert.equal(mapDistanceFromWheel(MAP_ORBIT_LIMITS.maxDistanceM, 120), MAP_ORBIT_LIMITS.maxDistanceM);
  assert.equal(mapDistanceFromWheel(MAP_ORBIT_LIMITS.minDistanceM, -120), MAP_ORBIT_LIMITS.minDistanceM);
  // 2本指で広げると寄る。
  assert.ok(mapDistanceFromPinch(100, 100, 200) < 100);
  // 仰角は10°〜89°。90°はupと視線が並んで向きが定まらない。
  assert.ok(clampMapElevation(Math.PI / 2) < Math.PI / 2);
  assert.ok(clampMapElevation(0) > 0);

  // 方位0でカメラは注視点の +Z 側。入ったときは電車の後ろへ向く。
  const behind = mapOrbitOffset(mapYawBehind(0, -1), Math.PI / 4, 100);
  assert.ok(behind.z > 0 && Math.abs(behind.x) < 1e-9);
  assert.ok(Math.abs(Math.hypot(behind.x, behind.y, behind.z) - 100) < 1e-9);

  // パンは「地面が指について来る」：指を右へ動かすと注視点は画面の左へ動く。
  // 方位0では画面右が +X なので、注視点は −X へ。指を下へ動かすと注視点は奥（−Z）へ。
  const panned = mapFocusFromDrag({ x: 0, z: 0 }, 0, 10, 0, 1);
  assert.ok(panned.x < 0 && Math.abs(panned.z) < 1e-9);
  const forward = mapFocusFromDrag({ x: 0, z: 0 }, 0, 0, 10, 1);
  assert.ok(forward.z < 0 && Math.abs(forward.x) < 1e-9);

  // 「全線」：路線のbboxが画面に収まる距離で、上限の内側。
  const framing = mapOverviewFraming(routeRuntimeSamples, 46, 16 / 9);
  assert.ok(framing.distanceM > 1000 && framing.distanceM <= MAP_ORBIT_LIMITS.maxDistanceM, String(framing.distanceM));

  // 視線の筒は引くほど太く、30 mで止まる。
  assert.equal(mapSightRadiusM(10), 9);
  assert.ok(mapSightRadiusM(150) > 9);
  assert.equal(mapSightRadiusM(2000), 30);
});

test("街を読む範囲は、視点を替えて狭まっても電車が次のタイルへ進むまで狭めず、広がるときはすぐ広げる", async () => {
  const { heldReach } = await import("../../../content/tamaden-1969/runtime/cameraControls.ts");
  const [follow, cab] = [23, 0];
  let held = heldReach(null, 10, follow);
  assert.equal(held.reachM, follow);
  // 追尾 → 運転席 → 追尾 と替えても、窓は動かない。
  held = heldReach(held, 10, cab);
  assert.equal(held.reachM, follow);
  held = heldReach(held, 240, cab);
  assert.equal(held.reachM, follow);
  held = heldReach(held, 251, cab);
  assert.equal(held.reachM, cab, "次のタイルへ進んだら、いまの視点の範囲に戻す");
  assert.equal(heldReach(held, 252, follow).reachM, follow);
  // 俯瞰で大きく引いた窓は、寄ったら持ち越さない（棟の LOD2 もこの距離で外れる）。
  assert.equal(heldReach(heldReach(null, 10, 1800), 10, cab).reachM, cab);
});
