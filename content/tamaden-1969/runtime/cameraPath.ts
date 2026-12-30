// カメラが一続きに動くときの、点を結ぶ道。扉のカット（doorView.ts）と、ガイドで運転席へ行くムービー（guideWalk.ts）が使う。

/** 1つの点：時刻 [s] と、その時の値の並び。 */
export type PathKey = readonly [t: number, ...values: number[]];

/** 点のあいだで行き過ぎない曲線（PCHIP）。始めと終わりの速さは 0 で、その外では止まっている。 */
function steadyCurve(keys: readonly PathKey[], column: number) {
  const last = keys.length - 1;
  const rise = (i: number) => (keys[i + 1][column] - keys[i][column]) / (keys[i + 1][0] - keys[i][0]);
  const slopes = keys.map((_, i) => {
    if (i === 0 || i === last) return 0;
    const [a, b] = [rise(i - 1), rise(i)];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (t: number) => {
    let i = 0;
    while (i < last - 1 && t > keys[i + 1][0]) i += 1;
    const h = keys[i + 1][0] - keys[i][0];
    const u = Math.min(1, Math.max(0, (t - keys[i][0]) / h));
    return (2 * u ** 3 - 3 * u * u + 1) * keys[i][column] + (u ** 3 - 2 * u * u + u) * h * slopes[i]
      + (3 * u * u - 2 * u ** 3) * keys[i + 1][column] + (u ** 3 - u * u) * h * slopes[i + 1];
  };
}

/** ならす幅の片側に取る点の数。 */
const SPREAD_STEPS = 9;
/**
 * 点の列を、行き過ぎずに、速さもなだらかに通る道。行き過ぎない曲線だけだと、点の前後で速さが急に変わって回り方が引っかかる。
 * 前は速さの途切れない3次のスプラインで結んでいて、動き出す前に約 60 cm 後ろへ引いた。そこで、行き過ぎない曲線を、前後
 * `spreadS` 秒（標準偏差）の重みでならす。始めと終わりではならす幅を詰めるので、両端は点そのものに着く。
 */
export function smoothPath(keys: readonly PathKey[], spreadS: number): (t: number) => number[] {
  const curves = keys[0].slice(1).map((_, column) => steadyCurve(keys, column + 1));
  const [startS, endS] = [keys[0][0], keys[keys.length - 1][0]];
  return (t) => {
    const at = Math.min(endS, Math.max(startS, t));
    const spread = Math.min(spreadS, (at - startS) / 3, (endS - at) / 3);
    if (spread <= 0) return curves.map((curve) => curve(at));
    const sums = curves.map(() => 0);
    let total = 0;
    for (let step = -SPREAD_STEPS; step <= SPREAD_STEPS; step += 1) {
      const away = (3 * step) / SPREAD_STEPS;
      const weight = Math.exp((-away * away) / 2);
      total += weight;
      curves.forEach((curve, i) => { sums[i] += weight * curve(at + away * spread); });
    }
    return sums.map((sum) => sum / total);
  };
}
