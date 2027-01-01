// 景色のタップで年代が替わる決まり（yearTap.ts）と、どの指の動きをタップと数えるか（pointerInput.ts）を、実際に指の出来事を送って確かめる。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { attachPointerInput } = await loadRuntime("pointerInput.ts");
const { createRuntimeControls } = await loadRuntime("runtimeControls.ts");
const { areaFits, createTapGate, onScenery, placeLabel, shownArea, tapSwitchesYear, widestScenery, withMargin, TAP_GAP_MS, TAP_MARGIN_PX, TAP_MAX_MS, TAP_SLOP_PX } = await loadRuntime("yearTap.ts");

class PointerCanvas extends EventTarget {
  clientWidth = 393;
  clientHeight = 700;
  dataset = {};
  captured = new Set();
  setPointerCapture(id) { this.captured.add(id); }
  hasPointerCapture(id) { return this.captured.has(id); }
  releasePointerCapture(id) { this.captured.delete(id); }
}

function setup({ mode = "follow", canTap = () => true } = {}) {
  const controls = createRuntimeControls(false);
  controls.cameraMode = mode;
  const canvas = new PointerCanvas();
  const taps = [];
  attachPointerInput({
    canvas, camera: new THREE.PerspectiveCamera(48, 393 / 700, 0.22, 5000), controls,
    applyCameraFocalLength: () => {}, onMapDetached: () => {}, followBaseElevation: () => 0.3,
    canTap, onTap: (x, y) => taps.push([x, y]),
  });
  /** `at` は触れてからの時刻 [ms]。 */
  const send = (type, at, x, y, props = {}) => {
    const event = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries({ timeStamp: 1000 + at, pointerId: 1, pointerType: "touch", button: 0, shiftKey: false, clientX: x, clientY: y, deltaY: 0, ...props })) {
      Object.defineProperty(event, key, { value });
    }
    canvas.dispatchEvent(event);
  };
  return { controls, taps, send };
}

test("短く触れて離すと1回だけ数える。あとから指を失った知らせが来ても数え直さない", () => {
  const { taps, send } = setup();
  send("pointerdown", 0, 200, 300);
  send("pointerup", 80, 201, 302);
  send("lostpointercapture", 81, 201, 302);
  assert.deepEqual(taps, [[201, 302]]);
});

test("もう片方の親指が把手を握っていても数える（isPrimary が付かない指）", () => {
  const { taps, send } = setup();
  send("pointerdown", 0, 200, 300, { pointerId: 7, isPrimary: false });
  send("pointerup", 80, 200, 300, { pointerId: 7, isPrimary: false });
  assert.equal(taps.length, 1);
});

test("長押し・なぞって戻った指・取り消された指・2本指・数えないと決めた指は、タップにしない", () => {
  const cases = {
    長押し: (send) => { send("pointerdown", 0, 200, 300); send("pointerup", TAP_MAX_MS + 1, 200, 300); },
    なぞって戻る: (send) => { send("pointerdown", 0, 200, 300); send("pointermove", 40, 200 + TAP_SLOP_PX * 3, 300); send("pointermove", 80, 200, 300); send("pointerup", 90, 200, 300); },
    取り消し: (send) => { send("pointerdown", 0, 200, 300); send("pointercancel", 60, 200, 300); },
    "2本指": (send) => {
      send("pointerdown", 0, 200, 300); send("pointerdown", 20, 260, 300, { pointerId: 2 });
      send("pointerup", 80, 260, 300, { pointerId: 2 }); send("pointerup", 90, 200, 300);
    },
  };
  for (const [name, run] of Object.entries(cases)) {
    const { taps, send } = setup();
    run(send);
    assert.deepEqual(taps, [], `${name}を数えた`);
  }
  const { taps, send } = setup({ canTap: () => false });
  send("pointerdown", 0, 200, 300);
  send("pointerup", 80, 200, 300);
  assert.deepEqual(taps, []);
});

test("タップの指の揺れでは向きが変わらず、なぞり始めても、待っていた分で景色が飛ばない", () => {
  const wobble = setup();
  const before = wobble.controls.orbit.yaw;
  wobble.send("pointerdown", 0, 200, 300);
  wobble.send("pointermove", 30, 206, 303);
  wobble.send("pointerup", 80, 206, 303);
  assert.equal(wobble.controls.orbit.yaw, before);

  // 待ったあとの1回目に回る量は、その回に動いた分だけ。触れた所からの分をまとめて足すと、ゆっくりなぞる人の景色が飛ぶ。
  const turn = (canTap, moves) => {
    const { controls, send } = setup({ canTap });
    const from = controls.orbit.yaw;
    send("pointerdown", 0, moves[0][1], 300);
    for (const [at, x] of moves.slice(1)) send("pointermove", at, x, 300);
    return controls.orbit.yaw - from;
  };
  const plain = turn(() => false, [[0, 208], [20, 210]]);
  assert.ok(plain !== 0);
  assert.ok(Math.abs(turn(() => true, [[0, 200], [200, 208], [TAP_MAX_MS + 10, 210]]) - plain) < 1e-9);
});

const RIDING = { riding: true, dismissing: false, cameraMode: "cab", mapDetached: false, inspecting: false, guide: null };

test("乗っているあいだだけ替わり、閉じるための指・検査・レビュー・電車を離れた俯瞰では替わらない", () => {
  for (const cameraMode of ["follow", "cab", "passenger", "map"]) assert.equal(tapSwitchesYear({ ...RIDING, cameraMode }), true, cameraMode);
  for (const off of [{ riding: false }, { dismissing: true }, { inspecting: true }, { cameraMode: "review" }, { cameraMode: "map", mapDetached: true }]) {
    assert.equal(tapSwitchesYear({ ...RIDING, ...off }), false, JSON.stringify(off));
  }
});

test("ガイドでは、タップを教えてから替わり、終わりの札を閉じる指では替わらない", () => {
  const during = (guide) => tapSwitchesYear({ ...RIDING, guide });
  assert.equal(during({ taught: false, ended: false }), false);
  assert.equal(during({ taught: true, ended: false }), true);
  assert.equal(during({ taught: true, ended: true }), false);
});

test("素早い2度目は数えない：札やボタンを閉じた同じ場所と、景色を続けてタップしたとき", () => {
  // 札の「なし」を素早く2度。1度目で札が消え、2度目は景色に当たる。長めに押しても、離したときから数える。
  const card = createTapGate();
  card.down(1, 200, 250, 0, false);
  card.up(1, 450);
  card.down(2, 206, 254, 600, true);
  assert.equal(card.counts(2), false);
  card.up(2, 650);
  card.down(3, 206, 254, 650 + TAP_GAP_MS, true);
  assert.equal(card.counts(3), true, "間を空けたタップまで捨てた");

  // 札を2度触れるあいだに、もう片方の親指が ▲ に触れても、2度目は数えない。
  for (const between of ["離す前", "離したあと"]) {
    const both = createTapGate();
    both.down(1, 200, 250, 0, false);
    if (between === "離したあと") both.up(1, 60);
    both.down(2, 90, 660, 70, false);
    if (between === "離す前") both.up(1, 90);
    both.down(3, 202, 252, 260, true);
    assert.equal(both.counts(3), false, between);
  }

  // 把手を動かした直後に、離れた景色へ触れるのは2度目ではない。
  const lever = createTapGate();
  lever.down(1, 100, 590, 0, false);
  lever.down(2, 290, 340, 120, true);
  assert.equal(lever.counts(2), true);

  const scenery = createTapGate();
  scenery.down(1, 290, 340, 0, true);
  scenery.up(1, 60);
  scenery.tapped(60);
  scenery.down(2, 150, 300, 200, true);
  assert.equal(scenery.counts(2), false);
  scenery.down(3, 150, 300, 60 + TAP_GAP_MS, true);
  assert.equal(scenery.counts(3), true);
});

test("指の絵が入らないほど狭い範囲は見せない。見せたあとは、少し狭くなっても出したまま", () => {
  const strip = (height) => ({ left: 16, top: 300, right: 370, bottom: 300 + height });
  assert.equal(areaFits(strip(26), false), false);
  assert.equal(areaFits(strip(75), false), true);
  assert.equal(areaFits(strip(56), false), false);
  assert.equal(areaFits(strip(56), true), true);
  assert.equal(areaFits(null, true), false);
});

test("部品とその縁では数えず、ガイドで見せる四角の中は全部、数える所に入っている", () => {
  const holes = [{ left: 14, top: 14, right: 379, bottom: 54 }, { left: 14, top: 484, right: 182, bottom: 516 }, { left: 202, top: 520, right: 382, bottom: 686 }].map((part) => withMargin(part));
  // 札は中だけ。すぐ外の景色では数える。
  const card = withMargin({ left: 27, top: 142, right: 366, bottom: 243 }, 0);
  assert.equal(onScenery(200, 300, holes), true);
  assert.equal(onScenery(100, 484 - TAP_MARGIN_PX + 1, holes), false);
  assert.deepEqual([[200, 200], [10, 200], [200, 250]].map(([x, y]) => onScenery(x, y, [...holes, card])), [false, true, true]);
  const area = widestScenery(393, 700, holes);
  for (const x of [area.left + 1, area.right - 1]) for (const y of [area.top + 1, area.bottom - 1]) assert.equal(onScenery(x, y, holes), true, `${x}, ${y}`);
  assert.ok(area.bottom - area.top > 350, "空いている所をいちばん広く取れていない");
  assert.equal(widestScenery(393, 700, [{ left: 0, top: 0, right: 393, bottom: 700 }]), null);
});

test("見せる四角は画面の幅いっぱいで、札の裏まで続き、上の線は字を横切らない", () => {
  const pads = ([row, ...below], height) => [withMargin(row), ...below.map((part) => withMargin({ ...part, bottom: height }))];
  const screens = {
    "スマホの縦": { size: [393, 700], parts: [{ left: 14, top: 14, right: 379, bottom: 54 }, { left: 14, top: 484, right: 182, bottom: 516 }, { left: 226, top: 447, right: 357, bottom: 522 }, { left: 14, top: 453, right: 381, bottom: 686 }], lines: [{ left: 14, top: 60, right: 379, bottom: 88 }], card: { left: 27, top: 94, right: 367, bottom: 223 } },
    "スマホの横": { size: [667, 375], parts: [{ left: 245, top: 14, right: 653, bottom: 54 }, { left: 14, top: 220, right: 182, bottom: 252 }, { left: 14, top: 260, right: 157, bottom: 365 }, { left: 168, top: 272, right: 427, bottom: 365 }, { left: 439, top: 260, right: 653, bottom: 365 }], lines: [{ left: 14, top: 14, right: 231, bottom: 42 }, { left: 367, top: 60, right: 653, bottom: 70 }, { left: 311, top: 76, right: 653, bottom: 118 }], card: { left: 14, top: 58, right: 280, bottom: 187 } },
    "タブレットの横": { size: [1180, 820], parts: [{ left: 464, top: 14, right: 1166, bottom: 54 }, { left: 14, top: 577, right: 182, bottom: 609 }, { left: 14, top: 617, right: 274, bottom: 808 }, { left: 333, top: 659, right: 761, bottom: 808 }, { left: 821, top: 617, right: 1166, bottom: 808 }], lines: [{ left: 14, top: 14, right: 402, bottom: 54 }, { left: 14, top: 62, right: 784, bottom: 78 }], card: { left: 420, top: 104, right: 760, bottom: 233 } },
  };
  for (const [name, { size: [width, height], parts, lines, card }] of Object.entries(screens)) {
    const area = shownArea(width, height, pads(parts, height), lines, card);
    const says = `${name} ${JSON.stringify(area)}`;
    assert.ok(area.left <= 20 && area.right >= width - 20, says);
    assert.ok(area.top <= card.top && area.bottom > card.bottom + 10, says);
    for (const text of lines) assert.ok(area.top + 3 <= text.top || area.top >= text.bottom, `${says} の上の線が字を横切る`);
    // 下の線は、幅の半分より広く効く所まで。その少し下は、半分も効かない。
    const works = (y) => Array.from({ length: width - 40 }, (_, i) => i + 20).filter((x) => onScenery(x, y, pads(parts, height))).length / (width - 40);
    assert.ok(works(area.bottom - 1) > .5 && works(area.bottom + 2) <= .5, `${says} 下の線の上で ${works(area.bottom - 1)}、下で ${works(area.bottom + 2)}`);
  }
  // 札が入りきらないほど低い画面では見せない（ガイドはボタンを指す）。
  const { parts, lines, card } = screens["スマホの横"];
  assert.equal(shownArea(667, 250, pads(parts.map((part, i) => i ? { ...part, top: part.top - 125 } : part), 250), lines, card), null);
});

test("年の札は指の上に出て、画面の端や出典に掛かるときは、どちらにも掛からない所へ移る", () => {
  const view = { width: 667, height: 375 };
  const [w, h] = [130, 42];
  const middle = placeLabel(300, 300, w, h, view, []);
  assert.ok(middle.top + h < 300 - 20 && Math.abs(middle.left + w / 2 - 300) < 1);
  const credits = { left: 300, top: 60, right: 660, bottom: 120 };
  for (const [x, y] of [[470, 157], [650, 157], [310, 130], [8, 20]]) {
    const { left, top } = placeLabel(x, y, w, h, view, [credits]);
    assert.ok(left >= 0 && top >= 0 && left + w <= view.width && top + h <= view.height, `${x}, ${y} で画面から出た`);
    assert.ok(left >= credits.right || left + w <= credits.left || top >= credits.bottom || top + h <= credits.top, `${x}, ${y} で出典に掛かった`);
    assert.ok(x < left || x > left + w || y < top || y > top + h, `${x}, ${y} で指の下に隠れた`);
  }
  // ガイドの札の上をタップしたとき。札の字にも、ほかの字や部品にも重ねず、札の近くに出す。
  const tall = { view: { width: 393, height: 700 }, boxes: [{ left: 14, top: 14, right: 379, bottom: 54 }, { left: 14, top: 60, right: 379, bottom: 88 }, { left: 27, top: 94, right: 367, bottom: 223 }], taps: [[146, 158], [40, 100], [350, 215]] };
  const wide = { view, boxes: [{ left: 245, top: 14, right: 653, bottom: 54 }, { left: 14, top: 14, right: 231, bottom: 42 }, { left: 311, top: 60, right: 653, bottom: 118 }, { left: 14, top: 220, right: 181, bottom: 251 }, { left: 14, top: 58, right: 280, bottom: 187 }], taps: [[107, 122], [30, 70], [270, 180]] };
  for (const { view: screen, boxes, taps } of [tall, wide]) for (const [x, y] of taps) {
    const { left, top } = placeLabel(x, y, 114, 46, screen, boxes);
    for (const box of boxes) assert.ok(left >= box.right || left + 114 <= box.left || top >= box.bottom || top + 46 <= box.top, `${x}, ${y} で ${left}, ${top}`);
    assert.ok(Math.hypot(left + 57 - x, top + 23 - y) < 260, `${x}, ${y} から遠い ${left}, ${top}`);
  }
});
