// 画面の指・マウス・ホイール（pointerInput.ts）を、EventTarget の canvas へ実際に送って確かめる。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { attachPointerInput } = await loadRuntime("pointerInput.ts");
const { createRuntimeControls } = await loadRuntime("runtimeControls.ts");

class PointerCanvas extends EventTarget {
  clientWidth = 1280;
  clientHeight = 720;
  dataset = {};
  captured = new Set();
  setPointerCapture(id) { this.captured.add(id); }
  hasPointerCapture(id) { return this.captured.has(id); }
  releasePointerCapture(id) { this.captured.delete(id); }
}

function setup(mode) {
  const controls = createRuntimeControls(false);
  controls.cameraMode = mode;
  const canvas = new PointerCanvas();
  const focalLengths = [];
  const detached = [];
  const detach = attachPointerInput({
    canvas,
    camera: new THREE.PerspectiveCamera(48, 16 / 9, 0.22, 5000),
    controls,
    applyCameraFocalLength: (valueMm) => { focalLengths.push(valueMm); controls.orbit.focalLengthMm = valueMm; },
    onMapDetached: (value) => detached.push(value),
    followBaseElevation: () => 0.3,
  });
  const send = (type, props = {}) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: 1, pointerType: "touch", button: 0, shiftKey: false, clientX: 0, clientY: 0, deltaY: 0, ...props });
    canvas.dispatchEvent(event);
    return event;
  };
  /** 1本指（またはマウス）で (dx, dy) だけ引く。 */
  const drag = (dx, dy, props = {}) => {
    send("pointerdown", { clientX: 400, clientY: 300, ...props });
    send("pointermove", { clientX: 400 + dx, clientY: 300 + dy, ...props });
    send("pointerup", { clientX: 400 + dx, clientY: 300 + dy, ...props });
  };
  /** 2本指を開く（scale > 1）・閉じる。 */
  const pinch = (scale) => {
    send("pointerdown", { pointerId: 1, clientX: 500, clientY: 300 });
    send("pointerdown", { pointerId: 2, clientX: 700, clientY: 300 });
    assert.equal(canvas.dataset.gesture, "pinch");
    send("pointermove", { pointerId: 2, clientX: 500 + 200 * scale, clientY: 300 });
    send("pointerup", { pointerId: 2 });
    send("pointerup", { pointerId: 1 });
  };
  return { controls, canvas, focalLengths, detached, detach, send, drag, pinch };
}

test("見回しの向きは視点で分かれる：運転席と追尾は視線が回り、俯瞰は注視点の周りを回り、客席は左右が返る", () => {
  const yawAfterDrag = (mode) => {
    const { controls, drag } = setup(mode);
    const before = mode === "map" ? controls.mapOrbit.yaw : controls.orbit.yaw;
    drag(100, 0);
    return (mode === "map" ? controls.mapOrbit.yaw : controls.orbit.yaw) - before;
  };
  const cab = yawAfterDrag("cab");
  assert.ok(cab !== 0);
  assert.equal(Math.sign(yawAfterDrag("follow")), Math.sign(cab));
  assert.equal(Math.sign(yawAfterDrag("map")), -Math.sign(cab));
  assert.equal(Math.sign(yawAfterDrag("passenger")), -Math.sign(cab));
});

test("上下の見回しは視点ごとの範囲で止まる", () => {
  const cab = setup("cab");
  cab.drag(0, -5000);
  cab.drag(0, -5000);
  const top = cab.controls.orbit.pitch;
  cab.drag(0, -100);
  assert.equal(cab.controls.orbit.pitch, top, "運転席の上下が範囲で止まらない");
  const map = setup("map");
  map.drag(0, 5000);
  assert.ok(map.controls.mapOrbit.elevation <= (89 * Math.PI) / 180 + 1e-9);
});

test("2本指で開くと、運転席は焦点距離を長く、追尾と俯瞰は寄る", () => {
  const cab = setup("cab");
  const before = cab.controls.orbit.focalLengthMm;
  cab.pinch(1.6);
  assert.ok(cab.focalLengths.at(-1) > before, "運転席で開いても焦点距離が長くならない");

  const follow = setup("follow");
  follow.pinch(1.6);
  assert.ok(follow.controls.followZoom < 1, "追尾で開いても寄らない");
  assert.deepEqual(follow.focalLengths, [], "追尾の2本指がレンズを変えている");

  const map = setup("map");
  const distanceBefore = map.controls.mapOrbit.distanceM;
  map.pinch(1.6);
  assert.ok(map.controls.mapOrbit.distanceM < distanceBefore, "俯瞰で開いても寄らない");
});

test("2本指の途中で寄りの値が書き直されても、そこから広げた分だけ寄る", () => {
  const { controls, send } = setup("follow");
  controls.followZoom = 1.8;
  send("pointerdown", { pointerId: 1, clientX: 500, clientY: 300 });
  send("pointerdown", { pointerId: 2, clientX: 700, clientY: 300 });
  send("pointermove", { pointerId: 2, clientX: 710, clientY: 300 });
  // 扉のカットを途中で手に取ると、カメラの側がその場の距離へ書き直す（cameraRig.ts）。
  controls.followZoom = 0.5;
  send("pointermove", { pointerId: 2, clientX: 760, clientY: 300 });
  assert.ok(Math.abs(controls.followZoom - (0.5 * 210) / 260) < 1e-9, `寄りが ${controls.followZoom} へ飛んだ`);
});

test("ホイールは、レビューで高さ、俯瞰と追尾で距離、運転席で焦点距離を変え、画面は流さない", () => {
  const wheel = (mode) => {
    const rig = setup(mode);
    const event = rig.send("wheel", { deltaY: 120 });
    assert.equal(event.defaultPrevented, true, `${mode} でページが流れる`);
    return rig;
  };
  const review = setup("review");
  const heightBefore = review.controls.reviewFocus.heightM;
  review.send("wheel", { deltaY: 120 });
  assert.notEqual(review.controls.reviewFocus.heightM, heightBefore);
  assert.equal(review.canvas.dataset.reviewHeightM, review.controls.reviewFocus.heightM.toFixed(0));

  const map = wheel("map");
  assert.notEqual(map.controls.mapOrbit.distanceM, createRuntimeControls(false).mapOrbit.distanceM);
  const follow = wheel("follow");
  assert.notEqual(follow.controls.followZoom, 1);
  assert.deepEqual(follow.focalLengths, []);
  const cab = wheel("cab");
  assert.equal(cab.focalLengths.length, 1);
});

test("レビューのドラッグは見回さずに注視点を動かす", () => {
  const { controls, drag } = setup("review");
  const { x, z } = controls.reviewFocus;
  const { yaw, pitch } = controls.orbit;
  drag(80, 40);
  assert.ok(controls.reviewFocus.x !== x || controls.reviewFocus.z !== z);
  assert.deepEqual([controls.orbit.yaw, controls.orbit.pitch], [yaw, pitch]);
});

test("俯瞰は右ドラッグかShift＋ドラッグで注視点を電車から離し、ダブルクリックで戻す", () => {
  for (const props of [{ pointerType: "mouse", button: 2 }, { pointerType: "mouse", button: 0, shiftKey: true }]) {
    const { controls, detached, drag, send } = setup("map");
    const yaw = controls.mapOrbit.yaw;
    drag(60, 30, props);
    assert.equal(controls.mapOrbit.detached, true);
    assert.deepEqual(detached, [true]);
    assert.equal(controls.mapOrbit.yaw, yaw, "パンが周回にもなっている");
    send("dblclick");
    assert.equal(controls.mapOrbit.detached, false);
    assert.deepEqual(detached, [true, false]);
  }
  // 俯瞰では右クリックのメニューを出さない（右ドラッグのため）。ほかの視点では出す。
  assert.equal(setup("map").send("contextmenu").defaultPrevented, true);
  assert.equal(setup("cab").send("contextmenu").defaultPrevented, false);
});

test("マウスの中・右ボタンは運転席では何もしない。外したあとは何も受けない", () => {
  const cab = setup("cab");
  cab.drag(100, 0, { pointerType: "mouse", button: 1 });
  assert.equal(cab.controls.orbit.yaw, createRuntimeControls(false).orbit.yaw);
  cab.detach();
  cab.drag(100, 0);
  cab.send("wheel", { deltaY: 120 });
  assert.equal(cab.controls.orbit.yaw, createRuntimeControls(false).orbit.yaw);
  assert.deepEqual(cab.focalLengths, []);
});

test("1本指で引いているあいだだけ canvas に dragging を立てる（つかむカーソル）", () => {
  const { canvas, send } = setup("follow");
  send("pointerdown", { clientX: 10, clientY: 10 });
  assert.equal(canvas.dataset.dragging, "true");
  assert.equal(canvas.hasPointerCapture(1), true);
  send("pointerup", { clientX: 10, clientY: 10 });
  assert.equal(canvas.dataset.dragging, undefined);
  assert.equal(canvas.hasPointerCapture(1), false);
});

test("離した知らせが来なかった指が残っていても、次に1本指で触れれば見回せる", () => {
  const { controls, send } = setup("follow");
  // 2本指で寄り引きしたあと、片方の pointerup が来なかった。
  send("pointerdown", { pointerId: 1, isPrimary: true, clientX: 500, clientY: 300 });
  send("pointerdown", { pointerId: 2, isPrimary: false, clientX: 700, clientY: 300 });
  send("pointerup", { pointerId: 1 });
  const zoom = controls.followZoom;
  const yaw = controls.orbit.yaw;
  // 次の操作：新しい1本指。
  send("pointerdown", { pointerId: 3, isPrimary: true, clientX: 400, clientY: 300 });
  send("pointermove", { pointerId: 3, isPrimary: true, clientX: 300, clientY: 300 });
  send("pointerup", { pointerId: 3 });
  assert.equal(controls.followZoom, zoom);
  assert.notEqual(controls.orbit.yaw, yaw);
});

test("捕まえていた指を失ったら、その指を離したことにする", () => {
  const { controls, canvas, send } = setup("follow");
  send("pointerdown", { pointerId: 1, clientX: 500, clientY: 300 });
  send("pointerdown", { pointerId: 2, clientX: 700, clientY: 300 });
  send("lostpointercapture", { pointerId: 2 });
  assert.equal(canvas.dataset.gesture, undefined);
  const zoom = controls.followZoom;
  const yaw = controls.orbit.yaw;
  send("pointermove", { pointerId: 1, clientX: 400, clientY: 300 });
  assert.equal(controls.followZoom, zoom);
  assert.notEqual(controls.orbit.yaw, yaw);
});

test("開いた直後の画のあいだは、なぞる・開く・ホイールが画のずれだけを動かし、乗る人の視点に触らない", () => {
  const { controls, send, drag, pinch } = setup("follow");
  controls.film = { eye: [0, 0, 0], look: [0, 0, 1], focalMm: 24, weight: 1 };
  const before = structuredClone({ orbit: controls.orbit, followZoom: controls.followZoom });
  drag(120, 40);
  assert.ok(controls.filmLook.yaw < 0 && controls.filmLook.pitch > 0);
  assert.equal(controls.filmLook.touching, false);
  pinch(1.5);
  assert.ok(Math.abs(controls.filmLook.zoom - 1.5) < 1e-9);
  send("wheel", { deltaY: 120 });
  assert.ok(controls.filmLook.zoom < 1.5);
  assert.deepEqual({ orbit: controls.orbit, followZoom: controls.followZoom }, before);
});

test("2本指を開いたまま画が終わっても、乗る人の視点は跳ばない", () => {
  const { controls, send } = setup("follow");
  controls.film = { eye: [0, 0, 0], look: [0, 0, 1], focalMm: 24, weight: 1 };
  send("pointerdown", { pointerId: 1, clientX: 500, clientY: 300 });
  send("pointerdown", { pointerId: 2, clientX: 700, clientY: 300 });
  send("pointermove", { pointerId: 2, clientX: 1100, clientY: 300 });
  controls.film = null;
  send("pointermove", { pointerId: 2, clientX: 1100, clientY: 300 });
  assert.equal(controls.followZoom, 1);
});

test("ガイドが構図を見せに行く途中は、なぞってもつまんでもホイールでも動かず、着いたら同じ指で続きから回せる", () => {
  const { controls, send } = setup("follow");
  const at = { yaw: controls.orbit.yaw, pitch: controls.orbit.pitch, zoom: controls.followZoom };
  controls.followSwing = { from: at, to: { ...at, yaw: 1 }, seconds: 5, elapsedS: 0, wrote: at, held: true };
  const now = () => ({ yaw: controls.orbit.yaw, pitch: controls.orbit.pitch, zoom: controls.followZoom });
  send("wheel", { deltaY: 100 });
  send("pointerdown", { isPrimary: true, clientX: 400, clientY: 300 });
  send("pointermove", { clientX: 500, clientY: 320 });
  send("pointerdown", { pointerId: 2, clientX: 600, clientY: 300 });
  send("pointermove", { pointerId: 2, clientX: 800, clientY: 300 });
  assert.deepEqual(now(), at);
  send("pointerup", { pointerId: 2 });
  controls.followSwing = null;
  send("pointermove", { clientX: 510, clientY: 320 });
  // 着くまでに動かした分は、まとめて効かない。
  assert.ok(Math.abs(Math.abs(controls.orbit.yaw - at.yaw) - 10 * 0.006) < 1e-9);
});
