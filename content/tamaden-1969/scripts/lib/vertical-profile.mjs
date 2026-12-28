// The running line's vertical profile, built the way a line is designed:
// constant grades between PVIs, joined by parabolic vertical curves
// (principles.md「線路と道の形」). Used by fit-vertical-profile.mjs.
//
// The PLATEAU DEM is today's road surface and follows it closely where the
// road is on the ground (rms 0.04 m from a 30 m local line). It is not the
// 1969 rail surface where the road is on a structure — the DEM removes bridges
// and gives the ground under them — or where the 1969 track was not on today's
// ground (渋谷). Those spans are declared in the route data with a reason
// (`geometry.authoredVerticalSpans`, `geometry.verticalExclusions`), not
// smoothed away: averaging the 大坂 bridge's 10 m hole is what used to make a
// −65‰ drop and an uphill hump there.

export const SAMPLE_INTERVAL_M = 1;
// Isolated DEM spikes (a few metres of a structure edge or a kerb) are not the
// road: a sample further than this from its 31 m running median is replaced by
// the median.
export const SPIKE_RADIUS_M = 15;
export const SPIKE_THRESHOLD_M = 0.3;
// How far the grade line may sit from the DEM before another PVI is added.
// The DEM's own scatter about a local line is ~0.04 m; 0.35 m keeps the real
// changes of grade and leaves the road's small undulations out.
export const FIT_TOLERANCE_M = 0.35;
export const PVI_STEP_M = 10; // PVIs on the 10 m storage grid, so stored points hit them
export const MIN_GRADE_SECTION_M = 40;
// 仮: neither 軌道建設規程 nor the records give the vertical curves; 1,000 m
// is a common railway value. Revisit with records or 道路構造令 (1958).
export const VERTICAL_CURVE_RADIUS_M = 1000;

/** Fill null samples by linear interpolation along distance (nearest at the ends). */
export function fillGaps(distances, elevations) {
  const out = [...elevations];
  for (let i = 0; i < out.length; i += 1) {
    if (out[i] !== null) continue;
    let left = i - 1;
    while (left >= 0 && out[left] === null) left -= 1;
    let right = i + 1;
    while (right < out.length && out[right] === null) right += 1;
    if (left >= 0 && right < out.length) {
      const alpha = (distances[i] - distances[left]) / (distances[right] - distances[left]);
      out[i] = out[left] + (out[right] - out[left]) * alpha;
    } else {
      out[i] = out[left >= 0 ? left : right];
    }
  }
  return out;
}

/** Replace samples further than SPIKE_THRESHOLD_M from their running median. */
export function removeSpikes(elevations, radiusSamples) {
  const out = [...elevations];
  const spikes = [];
  for (let i = 0; i < elevations.length; i += 1) {
    const window = elevations.slice(Math.max(0, i - radiusSamples), i + radiusSamples + 1).sort((a, b) => a - b);
    const median = window[window.length >> 1];
    if (Math.abs(elevations[i] - median) > SPIKE_THRESHOLD_M) {
      out[i] = median;
      spikes.push(i);
    }
  }
  return { elevations: out, spikes };
}

/** Indices kept by Douglas–Peucker on (distance, elevation) with a vertical tolerance. */
export function douglasPeucker(xs, ys, tolerance) {
  const keep = new Set([0, xs.length - 1]);
  const stack = [[0, xs.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    let worst = -1;
    let worstError = tolerance;
    for (let i = a + 1; i < b; i += 1) {
      const line = ys[a] + (ys[b] - ys[a]) * (xs[i] - xs[a]) / (xs[b] - xs[a]);
      const error = Math.abs(ys[i] - line);
      if (error > worstError) { worst = i; worstError = error; }
    }
    if (worst >= 0) {
      keep.add(worst);
      stack.push([a, worst], [worst, b]);
    }
  }
  return [...keep].sort((p, q) => p - q);
}

/**
 * Least-squares elevations at fixed PVI distances for a continuous
 * piecewise-linear line through (xs, ys). `pinned` maps a PVI index to an
 * elevation that must be kept (the authored 渋谷 PVIs).
 */
export function fitGradeLine(xs, ys, pviX, pinned = new Map()) {
  const n = pviX.length;
  const free = [...Array(n).keys()].filter((i) => !pinned.has(i));
  const column = new Map(free.map((i, k) => [i, k]));
  const m = free.length;
  const ata = Array.from({ length: m }, () => new Float64Array(m));
  const atb = new Float64Array(m);
  let seg = 0;
  for (let s = 0; s < xs.length; s += 1) {
    const x = xs[s];
    while (seg < n - 2 && x > pviX[seg + 1]) seg += 1;
    const t = (x - pviX[seg]) / (pviX[seg + 1] - pviX[seg]);
    const weights = [[seg, 1 - t], [seg + 1, t]];
    let target = ys[s];
    for (const [i, w] of weights) if (pinned.has(i)) target -= w * pinned.get(i);
    const row = weights.filter(([i]) => column.has(i)).map(([i, w]) => [column.get(i), w]);
    for (const [p, wp] of row) {
      atb[p] += wp * target;
      for (const [q, wq] of row) ata[p][q] += wp * wq;
    }
  }
  const solution = solve(ata, atb);
  return pviX.map((_, i) => (pinned.has(i) ? pinned.get(i) : solution[column.get(i)]));
}

function solve(a, b) {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      for (let c = col; c <= n; c += 1) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * Elevation on a grade line: straight grades between PVIs ([distanceM,
 * elevationM]) and a parabolic vertical curve at each interior PVI. The curve
 * length is `radiusM` × the change of grade, or a fixed `curveLengthM` when
 * given (the authored 渋谷 span), never more than either neighbouring grade.
 */
export function gradeLineElevation(pvi, d, { radiusM, curveLengthM } = {}) {
  const grade = (i) => (pvi[i + 1][1] - pvi[i][1]) / (pvi[i + 1][0] - pvi[i][0]);
  for (let i = 1; i < pvi.length - 1; i += 1) {
    const g1 = grade(i - 1);
    const g2 = grade(i);
    const length = Math.min(
      curveLengthM ?? radiusM * Math.abs(g2 - g1),
      pvi[i][0] - pvi[i - 1][0],
      pvi[i + 1][0] - pvi[i][0],
    );
    const start = pvi[i][0] - length / 2;
    if (length > 0 && d > start && d < pvi[i][0] + length / 2) {
      const x = d - start;
      return pvi[i][1] - g1 * length / 2 + g1 * x + (g2 - g1) * x * x / (2 * length);
    }
  }
  let k = 0;
  while (k < pvi.length - 2 && d > pvi[k + 1][0]) k += 1;
  return pvi[k][1] + grade(k) * (d - pvi[k][0]);
}
