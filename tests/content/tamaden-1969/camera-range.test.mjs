// カメラの調整範囲（cameraControls.ts、2026-10-20に広げた）。
//
// 確かめたいのは：追尾が車体の脇まで寄れて、俯瞰と同じくらいまで引けること、
// 引いたら見下ろす角度が俯瞰へ近づくこと、寄ったカメラが車体へ入らないこと。
import assert from "node:assert/strict";
import test from "node:test";

import {
  FOLLOW_ZOOM_LIMITS,
  MAP_ORBIT_DEFAULT,
  clampFollowZoom,
  FOLLOW_ELEVATION_LIMITS,
  clampFollowPitch,
  clampOrbitPitch,
  followCameraClearOfBody,
  followCameraUp,
  followCameraUpForView,
  followElevation,
  followElevationForZoom,
} from "../../../content/tamaden-1969/runtime/cameraControls.ts";

test("追尾は約6 mまで寄れて、俯瞰と同じくらい（約3.9 km）まで引ける", () => {
  assert.equal(clampFollowZoom(0.1), FOLLOW_ZOOM_LIMITS.min);
  assert.ok(23 * FOLLOW_ZOOM_LIMITS.min <= 6);
  const far = Math.hypot(23, 9, 7.2) * FOLLOW_ZOOM_LIMITS.max;
  assert.ok(far > 3500 && far < 4400, String(far));
});

test("運転席の視線の上下は足元の線路から頭上の架線まで", () => {
  assert.equal(clampOrbitPitch("cab", -2), -0.9);
  assert.equal(clampOrbitPitch("cab", 2), 0.8);
});

test("追尾は見下ろす角度で1°から90°（真上）まで、区間の既定角に関係なく", () => {
  const deg = (r) => (r * 180) / Math.PI;
  for (const base of [Math.atan2(7.2, Math.hypot(23, 9)), Math.atan2(8.1, Math.hypot(16, 3.9))]) {
    assert.equal(followElevation(base, 0), base);
    assert.ok(Math.abs(deg(followElevation(base, -5)) - 1) < 1e-9);
    assert.equal(followElevation(base, 5), FOLLOW_ELEVATION_LIMITS.max);
    // 端で余りを溜めない：下限で切ったあと少し上げれば、すぐ上がる。
    assert.ok(followElevation(base, clampFollowPitch(base, -5) + 0.01) > FOLLOW_ELEVATION_LIMITS.min);
  }
});

test("追尾の画面の上は視線に直交し、真上では電車の前を向く", () => {
  const outward = { x: -23 / Math.hypot(23, 9), z: 9 / Math.hypot(23, 9) };
  for (const e of [0.02, 0.3, 1.2, Math.PI / 2]) {
    const up = followCameraUp(outward.x, outward.z, e);
    const view = { x: -outward.x * Math.cos(e), y: -Math.sin(e), z: -outward.z * Math.cos(e) };
    assert.ok(Math.abs(up.x * view.x + up.y * view.y + up.z * view.z) < 1e-12);
    assert.ok(Math.abs(Math.hypot(up.x, up.y, up.z) - 1) < 1e-12);
  }
  const top = followCameraUp(outward.x, outward.z, Math.PI / 2);
  assert.ok(top.x > 0 && Math.abs(top.y) < 1e-12);
});

test("追尾の画面の上は、目標へ遅れている実際の位置からでも傾かない", () => {
  // 既定の配置（後ろ 23 m・右 9 m・上 7.2 m）から方位を 40° 回した目標に、位置が遅れている。
  const target = { x: 0, y: 1.55, z: 0 };
  const fallback = followCameraUp(-1, 0, Math.PI / 2);
  for (const [x, y, z] of [[-23, 8.75, 9], [-10.5, 8.75, 23.4], [0.3, 40, 0.2]]) {
    const view = { x: x - target.x, y: y - target.y, z: z - target.z };
    const up = followCameraUpForView(view.x, view.y, view.z, fallback);
    // 視線に直交し、視線を含む縦の面にある（右の向きに成分が無い＝傾き 0）。
    assert.ok(Math.abs(up.x * view.x + up.y * view.y + up.z * view.z) < 1e-9);
    const right = { x: -view.z, z: view.x };
    assert.ok(Math.abs(up.x * right.x + up.z * right.z) < 1e-9);
    assert.ok(up.y > 0);
  }
  assert.deepEqual(followCameraUpForView(0, 30, 0, fallback), fallback, "真上では目標の位置の上を使う");
});

test("寄ったカメラは車体の脇へ押し出す", () => {
  assert.equal(followCameraClearOfBody(-5, 0.5, 10.4, 2), 2);
  assert.equal(followCameraClearOfBody(-5, -0.5, 10.4, 2), -2);
  assert.equal(followCameraClearOfBody(-12, 0.5, 10.4, 2), 0.5, "編成の外なら動かさない");
  assert.equal(followCameraClearOfBody(-5, 3, 10.4, 2), 3, "脇に居れば動かさない");
});

test("引くほど見下ろす角度が俯瞰の既定へ近づく", () => {
  const base = Math.atan2(7.2, Math.hypot(23, 9));
  assert.equal(followElevationForZoom(1, base), base);
  assert.equal(followElevationForZoom(20, base), base);
  assert.ok(followElevationForZoom(80, base) > base);
  assert.ok(Math.abs(followElevationForZoom(FOLLOW_ZOOM_LIMITS.max, base) - MAP_ORBIT_DEFAULT.elevation) < 1e-9);
  // 低く構えたときより浅くはしない。
  assert.equal(followElevationForZoom(150, 1.2), 1.2);
});
