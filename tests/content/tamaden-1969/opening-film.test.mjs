// 開いた直後の画（runtime/openingFilm.ts）。場面の進み方と、カメラのつながりを、実際に進めて確かめる。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { FILM, FILM_START, filmFrameAt, filmMayPrepare, filmPoseAt, filmPrepareWait, filmWanted, stepFilm } from "../../../content/tamaden-1969/runtime/openingFilm.ts";
import { createFilmLook, dragFilmLook, filmLookOnPicture, settleFilmLook, wheelFilmLook } from "../../../content/tamaden-1969/runtime/filmLook.ts";
import { TRACK_PARTS, createDrawing } from "../../../content/tamaden-1969/runtime/filmProps.ts";
import { TRAM_DRAWING } from "../../../content/tamaden-1969/runtime/editionStyle.ts";

const PC = 1440 / 900;
const PHONE = 402 / 874;
const at = (id) => FILM.findIndex((beat) => beat.id === id);

test("札を読める長さを保ったまま、引いた街から10秒までに電車の線画に着き、用意が済むまでは電車の場面で待つ", () => {
  let clock = FILM_START;
  let s = 0;
  for (; FILM[clock.index].id !== "tram"; s += 1 / 60) clock = stepFilm(clock, 1 / 60, false);
  assert.ok(s < 10, `${s.toFixed(1)} 秒`);
  for (let i = 0; i < 60 * 40; i += 1) clock = stepFilm(clock, 1 / 60, false);
  assert.equal(FILM[clock.index].id, "tram");
  assert.equal(FILM[stepFilm(clock, 1 / 60, true).index].id, "home");
});

test("用意が済んでいれば最後まで流れ、長く止まったコマのあとも場面を飛ばさない", () => {
  let clock = FILM_START;
  const seen = [];
  for (let i = 0; i < 5000 && clock; i += 1) {
    if (seen.at(-1) !== FILM[clock.index].id) seen.push(FILM[clock.index].id);
    clock = stepFilm(clock, i % 50 === 0 ? 4 : 1 / 60, true);
  }
  assert.equal(clock, null);
  assert.deepEqual(seen, FILM.map((beat) => beat.id));
});

test("用意を進めるのは、電車が実物になったあとだけ", () => {
  FILM.forEach((beat, index) => {
    for (let elapsedS = 0; elapsedS <= beat.s; elapsedS += 0.1) {
      if (filmMayPrepare({ index, elapsedS })) assert.ok(index === at("tram") && elapsedS >= TRAM_DRAWING.delayS + TRAM_DRAWING.seconds, `${beat.id} ${elapsedS}`);
    }
  });
  assert.ok(filmMayPrepare({ index: at("tram"), elapsedS: FILM[at("tram")].s }));
});

test("街 → 玉電ビル → 線路と駅 → 電車の順に出て、一度出た物は消えない", () => {
  let before = { lines: 0, track: 0, tram: false };
  FILM.forEach((beat, index) => {
    for (let elapsedS = 0; elapsedS <= beat.s; elapsedS += 0.05) {
      const { building, track, tram } = filmFrameAt(index, elapsedS, PC);
      const now = { lines: building.lines, track, tram };
      assert.ok(now.lines >= before.lines && now.track >= before.track && Number(now.tram) >= Number(before.tram), beat.id);
      if (now.track > 0) assert.equal(now.lines, 1);
      // 線路が伸び切って電車が出るまでに、玉電ビルはいつもの膜に戻っている。
      if (now.tram) assert.deepEqual([now.track, building], [1, { lines: 1, ink: 1, veil: 1, solid: 0 }]);
      // 描き始めてからは、線・壁・膜のどれかで必ず見えている。
      if (now.lines > 0.1) assert.ok(Math.max(building.ink * building.lines, building.solid, building.veil) > 0.1, `${beat.id} ${elapsedS}`);
      before = now;
    }
  });
  assert.deepEqual(filmFrameAt(at("today"), 1, PC).building, { lines: 0, ink: 0, veil: 0, solid: 0 });
  assert.ok(filmFrameAt(at("home"), 1, PC).tram);
});

test("カメラは最後まで止まらず、跳ばず、線路より下へ潜らない（PC・スマホ・タブレット）", () => {
  const endS = FILM.slice(0, at("home")).reduce((sum, beat) => sum + beat.s, 0);
  for (const aspect of [PC, PHONE, 820 / 1180, 1180 / 820]) {
    let before = filmPoseAt(0, aspect);
    for (let s = 0.1; s <= endS; s += 0.1) {
      const now = filmPoseAt(s, aspect);
      const movedM = Math.hypot(...now.eye.map((value, i) => value - before.eye[i]));
      assert.ok(movedM > 0.05 && movedM < 9, `${s.toFixed(1)} 秒で ${movedM.toFixed(2)} m`);
      // 線路の上ではレール面（約20 m）より上。
      assert.ok(now.eye[1] > 20.5, `${s.toFixed(1)} 秒 ${now.eye[1].toFixed(1)} m`);
      before = now;
    }
  }
});

test("読み込みの帯は、画を待つあいだも戻らずに進み、用意を始めてよくなる所で待ちの分が済む", () => {
  let before = 0;
  for (let index = 0, elapsedS = 0; index <= at("tram"); elapsedS += 0.1) {
    if (elapsedS > FILM[index].s) { index += 1; elapsedS = 0; continue; }
    const waited = filmPrepareWait({ index, elapsedS });
    assert.ok(waited >= before && waited <= 1);
    if (filmMayPrepare({ index, elapsedS })) assert.ok(waited > 0.999, `${FILM[index].id} ${elapsedS}`);
    before = waited;
  }
});

test("画に重ねた手のずれは、離したあと画の構図へ戻り、写した1枚では端を見せない", () => {
  const look = createFilmLook();
  look.touching = true;
  dragFilmLook(look, 300, -80, 50, 900);
  wheelFilmLook(look, -400);
  assert.ok(look.yaw < 0 && look.pitch < 0 && look.zoom > 1, "右へなぞると左、上へなぞると下を向く");
  const held = { ...look };
  settleFilmLook(look, 5);
  assert.deepEqual(look, held, "触っているあいだは戻さない");
  for (const pushed of [1, 1.1, 1.4]) for (const yaw of [-1.4, -0.1, 0, 0.3]) for (const zoom of [0.6, 1, 2]) {
    const { scale, x, y } = filmLookOnPicture({ ...look, yaw, zoom }, 22, PC, pushed);
    for (const shift of [x, y]) assert.ok(Math.abs(shift) <= (scale * pushed - 1) / 2 + 1e-9);
  }
  look.touching = false;
  for (let i = 0; i < 60 * 6; i += 1) settleFilmLook(look, 1 / 60);
  assert.ok(Math.abs(look.yaw) < 0.01 && Math.abs(look.pitch) < 0.01 && Math.abs(look.zoom - 1) < 0.01);
});

test("年代を URL で選んだとき・題の撮影・動きを減らす設定では流さない", () => {
  assert.ok(filmWanted("", false));
  assert.ok(filmWanted("?look=none", false));
  assert.ok(!filmWanted("?scenario=tamaden-1969", false));
  assert.ok(!filmWanted("?title=1", false));
  assert.ok(!filmWanted("", true));
});

test("線路を端から描いたあとも、渋谷を離れた所の枕木が視野に入る", () => {
  const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 0.1, 2.2), new THREE.MeshBasicMaterial(), 600);
  sleepers.name = "dedicated-track-sleepers";
  for (let i = 0; i < 600; i += 1) sleepers.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i * 0.6, 0, 0));
  const scene = new THREE.Scene().add(sleepers);
  const camera = new THREE.PerspectiveCamera(50, 0.5, 0.1, 500);
  const inViewFrom = (x) => {
    camera.position.set(x, 3, 0);
    camera.lookAt(x + 30, 0, 0);
    camera.updateMatrixWorld();
    return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)).intersectsObject(sleepers);
  };
  const drawing = createDrawing(scene, TRACK_PARTS);
  // three の描画と同じく、毎コマ、本数を決めたあとに視野を判じる。
  [0, 0.4, 1].forEach((amount, frame) => { drawing.update(amount, frame * 1000); inViewFrom(0); });
  assert.equal(sleepers.count, 600);
  assert.ok(inViewFrom(200));
});
