import assert from "node:assert/strict";
import test from "node:test";

import { SPINE_LENGTH, routeX, routeZ } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import {
  ROUTE_SEGMENT_SAMPLE_COUNT,
  SERVICE_SEGMENT_SAMPLE_COUNT,
  projectOntoExhaustive,
  routeReferenceFor,
  serviceRouteReferenceFor,
} from "../../../content/tamaden-1969/runtime/worldPlacement.ts";

// 格子索引で引いた最寄り点が、全線をなめた結果と1 bitも違わないこと。
// 街路・建物の配置はこの値で決まるので、速くするために位置が動いてはならない。
test("路線への投影は格子索引でも全探索と同じ値を返す", () => {
  let seed = 7;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const points = [];
  for (let k = 0; k < 3000; k += 1) {
    const d = random() * SPINE_LENGTH;
    // 線上・街路の幅・街区の奥・遠く（全探索に戻る）を混ぜる。
    const reach = [0, 12, 120, 900][k % 4];
    points.push([routeX(d) + (random() - 0.5) * 2 * reach, routeZ(d) + (random() - 0.5) * 2 * reach]);
  }
  for (const [x, z] of points) {
    assert.deepEqual(routeReferenceFor(x, z), projectOntoExhaustive(ROUTE_SEGMENT_SAMPLE_COUNT, x, z));
    assert.deepEqual(serviceRouteReferenceFor(x, z), projectOntoExhaustive(SERVICE_SEGMENT_SAMPLE_COUNT, x, z));
  }
});
