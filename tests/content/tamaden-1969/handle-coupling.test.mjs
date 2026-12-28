// マスコンとブレーキ弁の連動（handleCoupling.ts）。
import assert from "node:assert/strict";
import test from "node:test";

import { coupleHandles } from "../../../content/tamaden-1969/runtime/handleCoupling.ts";

const POWERS = [0, 1, 2, 3, 4];
const BRAKES = [0, 0.25, 0.5, 0.75, 1];

test("どちらを入れても、マスコンとブレーキが同時に入ったままにならない", () => {
  for (const power of POWERS) for (const brake of BRAKES) {
    for (const to of POWERS) {
      const next = coupleHandles("power", to, { power, brake });
      assert.ok(next.power === 0 || next.brake === 0, `マスコン ${power}→${to}、ブレーキ ${brake}`);
    }
    for (const to of BRAKES.slice(1)) assert.deepEqual(coupleHandles("brake", to, { power, brake }), { power: 0, brake: to });
  }
});

test("マスコンを下げる操作では、ブレーキ（非常も）を緩めない", () => {
  for (const power of POWERS) for (const brake of BRAKES) for (const to of POWERS.filter((p) => p <= power)) {
    assert.equal(coupleHandles("power", to, { power, brake }).brake, brake, `マスコン ${power}→${to}、ブレーキ ${brake}`);
  }
});

test("ブレーキが切なら、マスコンは動かした所に留まる。ブレーキを緩めただけでは、マスコンは動かない", () => {
  for (const power of POWERS) {
    for (const to of POWERS) assert.deepEqual(coupleHandles("power", to, { power, brake: 0 }), { power: to, brake: 0 });
    assert.deepEqual(coupleHandles("brake", 0, { power, brake: 0.5 }), { power, brake: 0 });
  }
});
