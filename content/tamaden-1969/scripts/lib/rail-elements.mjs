// 線路の平面を、要素（直線・クロソイド・円曲線）の並びから点列にする。並ぶ線は、基準の線からの
// 横の距離 y(s) で置く（principles の「線路と道の形」：点を全部通る曲線で引かず、要素を当てはめる）。
//
// 座標は runtime の local-ENU（+X 東、+Z 南）。向き h は北から時計回りのラジアンで、進む向きは
// (sin h, −cos h)、右手は (cos h, sin h)。曲率 k は右へ曲がるのを正。横の距離 y も右手を正。

/**
 * 要素の並びを、step m 以下の間隔の点にする。各点は { x, z, h, k, s }。
 * element: { type: "straight" | "clothoid" | "arc", lengthM, k?（arc）, fromK?, toK?（clothoid） }
 */
export function buildAlignment(start, elements, step = 1) {
  let [x, z] = start.point;
  let h = start.headingRad;
  let s = 0;
  const out = [{ x, z, h, k: curvatureOf(elements[0], 0), s }];
  for (const e of elements) {
    const n = Math.max(1, Math.ceil(e.lengthM / step));
    const ds = e.lengthM / n;
    for (let i = 0; i < n; i += 1) {
      // 1区間を4つに割った中点則（1 m の区間で誤差は mm 以下）。
      for (let q = 0; q < 4; q += 1) {
        const kk = curvatureOf(e, (i + (q + 0.5) / 4) / n);
        const hm = h + (kk * ds) / 8;
        x += (Math.sin(hm) * ds) / 4;
        z -= (Math.cos(hm) * ds) / 4;
        h += (kk * ds) / 4;
      }
      s += ds;
      out.push({ x, z, h, k: curvatureOf(e, (i + 1) / n), s });
    }
  }
  return out;
}

function curvatureOf(e, t) {
  if (e.type === "arc") return e.k;
  if (e.type === "clothoid") return e.fromK + (e.toK - e.fromK) * t;
  return 0;
}

/** 基準の線の点 p から、右手へ y m の点。 */
export const offsetPoint = (p, y) => [p.x + Math.cos(p.h) * y, p.z + Math.sin(p.h) * y];

/**
 * 横の距離の区切り。spans は s の順の [{ fromS, toS, kind, ... }] で、区切りのあいだは一定の y。
 *  - kind "curve-scaled"：曲線の中で間隔を変える。y'' = ±λ|k(s)|（前半と後半で向きを変え、
 *    |k| の積分が半分になる所で替える）。基準の曲がりを比例で緩める・強めるので、曲率の形
 *    （クロソイドは一様に変わり、円は一定）がそのまま残り、向きが反対にならない（λ ≤ 1 のとき）。
 *  - kind "s-curve"：直線の中で間隔を変える。半径 radiusM の逆向きの円を2つ、あいだに直線
 *    tangentM をはさむ（y'' = ±1/R）。直線の上なので反向曲線のあいだに直線が入る。
 * 返すのは各点の y。
 */
export function lateralProfile(ref, startY, spans) {
  const y = new Float64Array(ref.length);
  const yp = new Float64Array(ref.length);
  const ds = (i) => ref[i + 1].s - ref[i].s;
  let cur = startY;
  let slope = 0;
  let i = 0;
  y[0] = cur;
  const report = [];
  for (const span of spans) {
    while (i < ref.length - 1 && ref[i + 1].s <= span.fromS) { y[i + 1] = cur; i += 1; }
    const from = i;
    let to = from;
    while (to < ref.length - 1 && ref[to].s < span.toS) to += 1;
    const d = span.toY - cur;
    let acc; // y'' at each interval
    if (span.kind === "curve-scaled") {
      const absK = [];
      for (let j = from; j < to; j += 1) absK.push(Math.abs((ref[j].k + ref[j + 1].k) / 2));
      const total = absK.reduce((a, v, j) => a + v * ds(from + j), 0);
      if (total < 1e-6) throw new Error(`curve-scaled の区間 ${span.fromS}〜${span.toS} に曲がりが無い`);
      let half = 0;
      let mid = absK.length;
      for (let j = 0; j < absK.length; j += 1) { half += absK[j] * ds(from + j); if (half >= total / 2) { mid = j; break; } }
      const shape = absK.map((v, j) => (j < mid ? v : j === mid ? 0 : -v));
      // 前半と後半の |k| の積分をそろえる（mid の区間を割って、終わりの傾きを0にする）。
      const sum = (a, b) => { let r = 0; for (let j = a; j < b; j += 1) r += shape[j] * ds(from + j); return r; };
      const before = sum(0, mid);
      const after = -sum(mid + 1, shape.length);
      shape[mid] = (after - before) / ds(from + mid);
      const unit = integrate(shape, from, ds);
      const lambda = d / unit;
      acc = shape.map((v) => v * lambda);
      // 曲がりを緩める側（y'' と k が逆の符号）で λ が1を超えると、向きが反対になる。
      const sign = Math.sign(d);
      const kSign = Math.sign(ref[Math.floor((from + to) / 2)].k);
      report.push({ ...span, lambda: Math.abs(lambda), flips: Math.abs(lambda) > 1 && sign !== 0 && kSign !== 0 });
      if (Math.abs(lambda) > 1) throw new Error(`curve-scaled の区間 ${span.fromS}〜${span.toS}：λ ${Math.abs(lambda).toFixed(2)} > 1 で、曲がりの向きが反対になる。区間を長くする`);
    } else if (span.kind === "s-curve") {
      const L = ref[to].s - ref[from].s;
      const T = span.tangentM ?? 0;
      const a = (L - T) / 2;
      const c = d / (a * (a + T));
      acc = [];
      for (let j = from; j < to; j += 1) {
        const m = (ref[j].s + ref[j + 1].s) / 2 - ref[from].s;
        acc.push(m < a ? c : m < a + T ? 0 : -c);
      }
      report.push({ ...span, radiusM: Math.abs(1 / c), lengthM: L });
      if (span.minRadiusM && Math.abs(1 / c) < span.minRadiusM) throw new Error(`s-curve ${span.fromS}〜${span.toS}：半径 ${Math.abs(1 / c).toFixed(0)} m < ${span.minRadiusM} m`);
    } else throw new Error(`知らない kind ${span.kind}`);
    slope = 0;
    for (let j = from; j < to; j += 1) {
      const h = ds(j);
      y[j + 1] = y[j] + slope * h + (acc[j - from] * h * h) / 2;
      slope += acc[j - from] * h;
      yp[j + 1] = slope;
    }
    cur = span.toY;
    // 積分の丸めの残り（mm 以下）を、区間の終わりで目標にそろえる。
    const err = y[to] - cur;
    for (let j = from + 1; j <= to; j += 1) y[j] -= err * ((ref[j].s - ref[from].s) / (ref[to].s - ref[from].s));
    i = to;
  }
  for (let j = i + 1; j < ref.length; j += 1) y[j] = cur;
  return { y: Array.from(y), report };
}

function integrate(acc, from, ds) {
  let y = 0;
  let slope = 0;
  for (let j = 0; j < acc.length; j += 1) {
    const h = ds(from + j);
    y += slope * h + (acc[j] * h * h) / 2;
    slope += acc[j] * h;
  }
  return y;
}

/** 基準の線から、横の距離 y の並ぶ線の点列。 */
export const offsetLine = (ref, y) => ref.map((p, i) => offsetPoint(p, y[i]));

/** 点列の符号付きの曲率（3点の円、±halfM）。曲率の図で形を確かめるため。 */
export function polylineCurvature(points, halfM = 5) {
  const acc = [0];
  for (let i = 1; i < points.length; i += 1) acc.push(acc[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const at = (s) => {
    let j = 0;
    while (j < acc.length - 2 && acc[j + 1] < s) j += 1;
    const u = (s - acc[j]) / ((acc[j + 1] - acc[j]) || 1);
    return [points[j][0] + (points[j + 1][0] - points[j][0]) * u, points[j][1] + (points[j + 1][1] - points[j][1]) * u];
  };
  const out = [];
  for (let s = halfM; s <= acc.at(-1) - halfM; s += 1) {
    const a = at(s - halfM);
    const b = at(s);
    const c = at(s + halfM);
    // 右回りを正（+X 東・+Z 南の座標では、外積の正が右回り）。
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const la = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lb = Math.hypot(c[0] - b[0], c[1] - b[1]);
    const lc = Math.hypot(c[0] - a[0], c[1] - a[1]);
    out.push({ s, point: b, k: (2 * cross) / (la * lb * lc) });
  }
  return out;
}
