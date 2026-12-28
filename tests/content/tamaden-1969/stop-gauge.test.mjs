// 停止目標の計器の出し方と目盛り（stopGaugeScale.ts）。計器の緑と、扉の開く所が食い違わないこと。
import assert from "node:assert/strict";
import test from "node:test";

import { canOpenDoors } from "../../../content/tamaden-1969/runtime/doorControl.ts";
import { STOP_GAUGE_FADE_FROM_M, STOP_GAUGE_MARKS, STOP_GAUGE_RANGE_M, hasPassedStop, stopGaugeOpacity, stopGaugePosition } from "../../../content/tamaden-1969/runtime/stopGaugeScale.ts";
import { HUD_WIDEST } from "../../../content/tamaden-1969/runtime/hudWidest.ts";
import { stopBefore, stopToShowFor, terminusDistanceFor } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { ROUTE_LENGTH, STOPS, TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

const inGreen = (remainingM) => {
  const at = stopGaugePosition(remainingM);
  return at >= STOP_GAUGE_MARKS.windowFrom && at <= STOP_GAUGE_MARKS.windowTo;
};

test("停留場ごと・向きごとに、計器の緑の中で止まれば扉が開き、緑の手前の端を出ると開かない", () => {
  for (const direction of [1, -1]) for (const stop of STOPS.filter((item) => stopBefore(item, direction))) {
    const centre = stopCentreFor(stop, direction);
    for (const remainingM of [17, 9, 1, 0, -1, -9, -17]) {
      // 終端の先には線路が無い。
      const trainCentre = Math.min(ROUTE_LENGTH, Math.max(TRAIN_START_OFFSET, centre - direction * remainingM));
      assert.ok(inGreen(remainingM), `${remainingM} m が緑に無い`);
      assert.ok(canOpenDoors(0, trainCentre), `${stop.id}（向き ${direction}）：残り ${remainingM} m で扉が開かない`);
    }
    assert.ok(!inGreen(19));
    // 上通だけは、反対向きの島の停まる位置が手前にあり、そこでも扉が開く（doorControl.ts の nearestStopDistanceM）。
    if (stop.id !== "uemichi") assert.ok(!canOpenDoors(0, centre - direction * 19), `${stop.id}（向き ${direction}）：緑の手前で扉が開く`);
  }
});

test("渋谷ゆきで車止めまで進むと、残りは 0 になる", () => {
  const centre = terminusDistanceFor(-1) + TRAIN_START_OFFSET;
  const stop = stopToShowFor(centre, -1, 1);
  assert.equal(stop.id, STOPS[0].id);
  assert.equal(centre - stopCentreFor(stop, -1), 0);
});

test("計器は 250 m から 200 m にかけて少しずつ濃くなり、急に出ない", () => {
  assert.equal(stopGaugeOpacity(STOP_GAUGE_FADE_FROM_M), 0);
  for (const remainingM of [STOP_GAUGE_RANGE_M, 100, 0, -18]) assert.equal(stopGaugeOpacity(remainingM), 1, `${remainingM} m`);
  // 40 km/h・画面の更新 0.1 秒ごと（1.1 m）でも、1回で濃さが 5% を超えて変わらない。
  for (let remainingM = 260; remainingM > 190; remainingM -= 1.1) {
    const change = stopGaugeOpacity(remainingM - 1.1) - stopGaugeOpacity(remainingM);
    assert.ok(change >= 0 && change < 0.05, `${remainingM.toFixed(1)} m で ${change}`);
  }
  assert.ok(`${STOP_GAUGE_FADE_FROM_M}m`.length <= HUD_WIDEST.stopGauge.length);
});

test("一定の強さで減速して停まる位置に止まる電車の印は、一定の速さで寄っていく", () => {
  // 減速度 0.8 m/s²。止まる t 秒前の残りは a t²/2。
  const positions = Array.from({ length: 20 }, (_, i) => stopGaugePosition(0.4 * (i + 1) ** 2));
  const steps = positions.slice(1).map((position, i) => positions[i] - position);
  for (const step of steps) assert.ok(step > 0 && Math.abs(step - steps[0]) < 1e-9);
  // 合わせる所（±18 m）が、棒の3分の1より広い。
  assert.ok(STOP_GAUGE_MARKS.windowTo - STOP_GAUGE_MARKS.windowFrom > 1 / 3);
  assert.equal(hasPassedStop(-0.4), false);
  assert.equal(hasPassedStop(-1), true);
});
