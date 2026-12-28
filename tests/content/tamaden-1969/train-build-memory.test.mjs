import assert from "node:assert/strict";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc");
const { createEggBodyGeometry } = await loadRuntime("deha200Body.ts");
const { CAR_BODY_LENGTH } = await loadRuntime("deha200SideLayout.ts");

test("車体の形は、組み立ての途中の配列を持ち続けない", async () => {
  createEggBodyGeometry(CAR_BODY_LENGTH, 0, "shadow"); // 使い回す表を先に作っておく
  collect();
  const before = process.memoryUsage().heapUsed;
  const geometry = createEggBodyGeometry(CAR_BODY_LENGTH, 0);
  const measure_MB = () => {
    collect();
    return (process.memoryUsage().heapUsed - before) / 1e6;
  };
  // 端末が混んでいると、組み立ての直後だけ配列が残って見えることがある（42回に1回、13 MB。0.2秒後には消えた）。
  // 持ち続けているなら待っても消えないので、消えるまで少し待つ。
  let kept_MB = measure_MB();
  for (let i = 0; kept_MB >= 2 && i < 20; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    kept_MB = measure_MB();
  }
  assert.ok(geometry.attributes.position.count > 10_000);
  // 頂点は型付き配列にあって、ここには入らない。途中の配列が残ると、1両で 10 MB を超える。
  assert.ok(kept_MB < 2, `残ったヒープ ${kept_MB.toFixed(1)} MB`);
});
