// 読み込みの帯の伸びと、百分率の数字の進み。2つを同じ曲線で動かし、帯の長さと数字がいつも合うようにする（2026-12-31 作者「36%のまま
// バーだけが伸びるのが気持ち悪い」）。前は、帯は次の区切りの手前まで先に伸ばし、数字は済んだ分だけを出していた。
//
// 組み立てのあいだは本体の処理が塞がり、数字を書き直せない。位ごとに数字を縦に並べた帯を transform でずらし、ブラウザの合成の側で送る。
// 帯を位で分けるのは、短くするため。iPhone の Safari は、高さが 1280（メモリが少ないときは 1024）を超える層を小分けにして、
// 見える所しか描かない（WebKit の GraphicsLayerCA::requiresTiledLayer）。0〜100を1本に並べると約2200になり、組み立ての
// あいだ、まだ描いていない所まで送られて数字が消えた（2027-01-02 作者の iPhone Air）。
// 送り方に段（steps）を使わない。Safari は、段の入った動きを合成の側に渡さず本体の処理で動かすので、シェーダを組んでいる
// あいだ、帯だけが伸びて数字が止まっていた（2027-01-02 作者の iPhone。WebKit の KeyframeEffect::canBeAccelerated）。

/** 始めは速く、だんだんゆっくり。CSS の `loading-first` と同じ曲線。 */
export const CREEP_EASING = "cubic-bezier(.15,.65,.35,1)";

const bezier = (a: number, b: number, t: number) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
/** 単調に増える関数 `f`（0–1 → 0–1）が `value` になる所。 */
function solve(f: (t: number) => number, value: number): number {
  let low = 0;
  let high = 1;
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (f(mid) < value) low = mid; else high = mid;
  }
  return high;
}
const xAt = (t: number) => bezier(0.15, 0.35, t);
const yAt = (t: number) => bezier(0.65, 1, t);

/** 曲線の、時間の割合 `x` での進み（0–1）。 */
export function creepEase(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return yAt(solve(xAt, x));
}

export interface Creep { from: number; to: number; seconds: number }

/** 伸び始めて `elapsed_s` 秒の、帯の長さ（0–1）。 */
export function creepAt(creep: Creep, elapsed_s: number): number {
  return creep.from + (creep.to - creep.from) * creepEase(elapsed_s / creep.seconds);
}

/** 出す数字。帯の長さの百分率の切り捨て。 */
export const percentAt = (fraction: number): number => Math.floor(fraction * 100 + 1e-6);

/** 数字の替わり目。`offset` は伸びの時間の割合で、帯がその数字の長さに届く時。 */
export function percentSteps({ from, to }: Creep): { percent: number; offset: number }[] {
  const steps = [{ percent: percentAt(from), offset: 0 }];
  for (let percent = percentAt(from) + 1; percent <= percentAt(to); percent += 1) {
    const share = Math.min(1, (percent / 100 - from) / (to - from));
    steps.push({ percent, offset: xAt(solve(yAt, share)) });
  }
  return steps;
}

/** 数字が次へ替わるのに掛ける時間 [s]。1コマ（約 0.016）よりずっと短くして、半分だけ送られた数字が画に出ないようにする。 */
const TURN_S = 0.002;

/** 位ごとの、縦に並べた数字の帯。`rowOf` は、その百分率のとき見せる行。 */
export interface DigitStrip { rows: readonly string[]; rowOf: (percent: number) => number }
/** 十の位。100 のときは 10。1桁のときは空ける。 */
export const TENS: DigitStrip = { rows: ["\u2007", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"], rowOf: (percent) => Math.floor(percent / 10) };
/** 一の位。％も帯の中に置き、数字の描けないときに％だけが残らないようにする。 */
export const ONES: DigitStrip = { rows: Array.from({ length: 10 }, (_, digit) => `${digit}%`), rowOf: (percent) => percent % 10 };
/**
 * その数字を見せる、帯のずらし。帯の高さの割合で書く。行の高さ（em）の倍数で書くと、Safari が行を整数の画素に丸めて
 * 並べるので、下の行ほどずれて、2つの位の高さがそろわない。
 */
export const stripTransform = ({ rows, rowOf }: DigitStrip, percent: number): string => `translateY(${(-100 * rowOf(percent) / rows.length).toFixed(3)}%)`;

/** 数字の帯の動き。止まる・替わるを、まっすぐな動き（linear）の点だけで書く。 */
export function countKeyframes(creep: Creep): { percent: number; offset: number }[] {
  const steps = percentSteps(creep);
  const turn = TURN_S / creep.seconds;
  return steps.flatMap((step, i) => {
    const leavesAt = i + 1 < steps.length ? Math.max(step.offset, steps[i + 1].offset - turn) : 1;
    return [step, { percent: step.percent, offset: leavesAt }];
  });
}
