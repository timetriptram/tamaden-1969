import assert from "node:assert/strict";
import test from "node:test";
import { HUD_WIDEST, stopDistanceDigits, widestOf } from "../../../content/tamaden-1969/runtime/hudWidest.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { ROUTE_LENGTH, STOPS, TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { nextStopFor, stopBefore } from "../../../content/tamaden-1969/runtime/runDirection.ts";

// 札の値の升は、出うるいちばん長い字の幅で決めてある。値がそれより長くなると、後ろの絵が押されて動く。
test("走る区間のどこでも、電車の札の値が升の字数に収まる（上りと下り）", () => {
  let farthest = 0;
  for (let m = 0; m <= ROUTE_LENGTH; m += 5) {
    const centre = Math.min(ROUTE_LENGTH, m + TRAIN_START_OFFSET);
    for (const direction of [1, -1]) {
      const stop = nextStopFor(centre, direction);
      const distance = Math.round(Math.abs(stopCentreFor(stop, direction) - centre));
      farthest = Math.max(farthest, distance);
      // 札の「前の停留場 → 次の停留場」は、進む向きの隣どうしで、起点の外へは出ない。
      const section = (stopBefore(stop, direction)?.name ?? "") + stop.name;
      assert.ok(section.length > stop.name.length, `${stop.name}（${m} m）の手前の停留場が無い`);
      assert.equal(widestOf([HUD_WIDEST.stopSection, section]), HUD_WIDEST.stopSection, section);
      assert.ok(String(distance).length <= stopDistanceDigits(stopBefore(stop, direction), stop, direction), `${stop.name}まで ${distance} m（${m} m）`);
    }
  }
  assert.equal(stopBefore(STOPS[0], 1), null);
  assert.equal(stopBefore(STOPS.at(-1), -1), null);
  assert.ok(farthest > 0);
});
