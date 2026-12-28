// 点が環の中か（交差数）。街路・建物・交差点の内外判定はこの1実装だけを使う。
//
// 同じ判定が出荷script・runtimeの10箇所に別々に写してあり（2026-10-31にここへ寄せた）、そのうち1つで
// `j = i += 1` と書き間違えて辺が潰れていたことがある（`portal` の印が22棟→6棟）。
// 写しを増やさないために、新しく要るものはここから取る。node のscriptは
// `scripts/lib/geometry2d.mjs` 経由でも同じ関数を受け取る。
//
// 検査側（tests/）は独立に書いたままにする。出荷側と同じ関数を使うと、
// この種の食い違いが見つからなくなる。一致は `point-in-ring.test.mjs` で見る。
//
// 電車（deha200*）の開口判定は `deha200Geometry.ts` の `isInsidePolygon`（THREE.Vector2 / {x,y}）が
// 別に持つ。帯状の塗りつぶし（`extract-buildings-1969.mjs` の走査線）は内外判定ではない。

/**
 * @param x 点のx [m]
 * @param z 点のz [m]
 * @param ring 閉じていない環（最後の点は最初の点と別）
 */
export function pointInRing(x: number, z: number, ring: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
