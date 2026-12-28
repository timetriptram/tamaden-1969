// Turn a hand-clicked centreline into a railway alignment: runs of straight
// and constant-radius curve, with the tangent heading at every joint.
//
// Why fit at all rather than keep the clicks: a railway is built from
// straights and arcs, not from an arbitrary polyline. Fitting recovers the
// design intent and rejects click jitter — the same reasoning that made the
// 玉電ビル facade fit a 34.58 m circle to 0.11 m RMS, well inside what the
// 0.97 m/px aerial can resolve. It also produces exactly the shape the route
// schema already stores: `linear` and `cubic-hermite` segments with explicit
// startTangentDeg / endTangentDeg.
//
// Frame: runtime local-ENU metres, +X east, +Z south. Headings are the
// route file's convention, atan2(dz, dx) in degrees, NOT a compass bearing —
// this is what horizontalSegments.startTangentDeg uses.

/** Radius of the circle through three points; Infinity when collinear. */
export function circumradius(a, b, c) {
  const ax = a[0], az = a[1], bx = b[0], bz = b[1], cx = c[0], cz = c[1];
  const area2 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  if (Math.abs(area2) < 1e-9) return Infinity;
  const ab = Math.hypot(bx - ax, bz - az);
  const bc = Math.hypot(cx - bx, cz - bz);
  const ca = Math.hypot(ax - cx, az - cz);
  return (ab * bc * ca) / (2 * Math.abs(area2));
}

/** Signed turn direction at b: +1 left, -1 right, 0 straight. */
export function turnSign(a, b, c) {
  const area2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area2) < 1e-9) return 0;
  return area2 > 0 ? 1 : -1;
}

/** Algebraic least-squares circle through >= 3 points. */
export function fitCircle(points) {
  const n = points.length;
  if (n < 3) return null;
  let Sx = 0, Sy = 0, Sxx = 0, Syy = 0, Sxy = 0, Sxxx = 0, Syyy = 0, Sxyy = 0, Sxxy = 0;
  for (const [x, y] of points) {
    Sx += x; Sy += y; Sxx += x * x; Syy += y * y; Sxy += x * y;
    Sxxx += x * x * x; Syyy += y * y * y; Sxyy += x * y * y; Sxxy += x * x * y;
  }
  const C = n * Sxx - Sx * Sx;
  const D = n * Sxy - Sx * Sy;
  const E = n * Sxxx + n * Sxyy - (Sxx + Syy) * Sx;
  const G = n * Syy - Sy * Sy;
  const H = n * Sxxy + n * Syyy - (Sxx + Syy) * Sy;
  const denom = C * G - D * D;
  if (Math.abs(denom) < 1e-9) return null;
  const a = (H * D - E * G) / denom;
  const b = (H * C - E * D) / (D * D - C * G);
  const cx = -a / 2;
  const cy = -b / 2;
  const c = -(Sxx + Syy + a * Sx + b * Sy) / n;
  const r2 = cx * cx + cy * cy - c;
  if (!(r2 > 0)) return null;
  const radius = Math.sqrt(r2);
  let maxResidual = 0;
  let sumSq = 0;
  for (const [x, y] of points) {
    const res = Math.abs(Math.hypot(x - cx, y - cy) - radius);
    maxResidual = Math.max(maxResidual, res);
    sumSq += res * res;
  }
  return { center: [cx, cy], radius, maxResidualM: maxResidual, rmsResidualM: Math.sqrt(sumSq / n) };
}

/** Total least-squares line; returns a point, a unit direction and residuals. */
export function fitLine(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of points) {
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
    sxy += (x - mx) * (y - my);
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dir = [Math.cos(theta), Math.sin(theta)];
  let maxResidual = 0;
  let sumSq = 0;
  for (const [x, y] of points) {
    const res = Math.abs((x - mx) * -dir[1] + (y - my) * dir[0]);
    maxResidual = Math.max(maxResidual, res);
    sumSq += res * res;
  }
  return { point: [mx, my], dir, maxResidualM: maxResidual, rmsResidualM: Math.sqrt(sumSq / n) };
}

const headingDeg = (dx, dz) => ((Math.atan2(dz, dx) * 180) / Math.PI + 360) % 360;

/** Perpendicular distance stats of `points` from a fitted model. */
function lineError(points) {
  const fit = fitLine(points);
  if (!fit) return null;
  return { kind: "line", fit, rms: fit.rmsResidualM, max: fit.maxResidualM };
}

function arcError(points, straightRadiusM) {
  if (points.length < 3) return null;
  const fit = fitCircle(points);
  // A circle whose radius exceeds anything a street tramway would be built to
  // is a straight that the solver happened to bend; refuse it as an arc so it
  // cannot win model selection over the line.
  if (!fit || fit.radius > straightRadiusM) return null;
  return { kind: "arc", fit, rms: fit.rmsResidualM, max: fit.maxResidualM };
}

/**
 * Turn a clicked centreline into runs of straight and constant-radius curve.
 *
 * Segmentation is recursive split with model selection, not per-point
 * curvature. Local curvature was tried first and does not work here: the
 * circumradius of three clicks spaced d apart with lateral error e is about
 * d^2/(8e), so at 8 m spacing and 1.2 m of click noise a dead straight line
 * reads as a 7 m radius. Widening to a least-squares circle over a sliding
 * window did not fix it either — a window that straddles the tangent point
 * mixes the two models and reports a radius belonging to neither.
 *
 * Instead: try to explain the whole run with one straight. If a straight fits
 * within the source's own resolution there is no evidence for a curve, so it
 * stays a straight — the 0.97 m/px aerial cannot justify bending track it
 * cannot resolve. Otherwise try one arc. If neither explains it, split at the
 * worst-fitting point and recurse; then refine each joint and merge back any
 * neighbours that a single model covers.
 *
 * `tolM` is that resolution: the RMS residual, in metres, below which a model
 * is accepted. Default 1.5 m is one and a half aerial pixels.
 */
export function fitAlignment(points, { tolM = 1.5, maxResidualFactor = 2.5, straightRadiusM = 900, minSegPoints = 3 } = {}) {
  if (points.length < 3) return { segments: [], controlPoints: [], note: "3点以上が必要" };

  const accepts = (err) => err && err.rms <= tolM && err.max <= tolM * maxResidualFactor;

  /** Best model for a slice, preferring the straight when both are adequate. */
  const best = (from, to) => {
    const slice = points.slice(from, to + 1);
    const line = lineError(slice);
    if (accepts(line)) return line;
    const arc = arcError(slice, straightRadiusM);
    if (accepts(arc)) return arc;
    // Neither is good enough; report whichever is less bad so the caller can
    // decide whether to split.
    if (!arc) return line;
    if (!line) return arc;
    return arc.rms <= line.rms ? arc : line;
  };

  /** Index of the point furthest from the model, used as the split hint. */
  const worstIndex = (from, to, err) => {
    let worst = from + 1;
    let worstRes = -1;
    for (let i = from; i <= to; i += 1) {
      const [x, z] = points[i];
      const res = err.kind === "arc"
        ? Math.abs(Math.hypot(x - err.fit.center[0], z - err.fit.center[1]) - err.fit.radius)
        : Math.abs((x - err.fit.point[0]) * -err.fit.dir[1] + (z - err.fit.point[1]) * err.fit.dir[0]);
      // Keep the split away from the ends, where a one-point sliver would be
      // left behind that no model can be fitted to.
      if (i - from < minSegPoints - 1 || to - i < minSegPoints - 1) continue;
      if (res > worstRes) { worstRes = res; worst = i; }
    }
    return worst;
  };

  const runs = [];
  const split = (from, to) => {
    const err = best(from, to);
    if (accepts(err) || to - from + 1 <= minSegPoints * 2 - 1) {
      runs.push({ type: err ? err.kind : "line", from, to });
      return;
    }
    const at = worstIndex(from, to, err);
    split(from, at);
    split(at, to);
  };
  split(0, points.length - 1);

  // Refine each joint: the worst-residual split lands near the tangent point
  // but rarely on it. Slide the boundary and keep the position that minimises
  // the two neighbours' combined error.
  for (let pass = 0; pass < 3; pass += 1) {
    let moved = false;
    for (let i = 0; i < runs.length - 1; i += 1) {
      const a = runs[i];
      const b = runs[i + 1];
      const score = (cut) => {
        const ea = best(a.from, cut);
        const eb = best(cut, b.to);
        if (!ea || !eb) return Infinity;
        return ea.rms + eb.rms;
      };
      let bestCut = a.to;
      let bestScore = score(bestCut);
      for (let cut = a.from + minSegPoints - 1; cut <= b.to - minSegPoints + 1; cut += 1) {
        const s = score(cut);
        if (s < bestScore - 1e-6) { bestScore = s; bestCut = cut; }
      }
      if (bestCut !== a.to) { a.to = bestCut; b.from = bestCut; moved = true; }
    }
    if (!moved) break;
  }

  // Merge neighbours a single model still covers, and re-decide each run's
  // type now that its extent is final.
  for (let i = runs.length - 2; i >= 0; i -= 1) {
    const merged = best(runs[i].from, runs[i + 1].to);
    if (accepts(merged)) {
      runs[i].to = runs[i + 1].to;
      runs.splice(i + 1, 1);
    }
  }
  for (const run of runs) {
    const err = best(run.from, run.to);
    run.type = err ? err.kind : "line";
  }

  const segments = runs.map((run) => {
    // Runs share their joint point, so the slice already reaches the tangent.
    const slice = points.slice(run.from, run.to + 1);
    if (run.type === "arc") {
      const circle = fitCircle(slice);
      if (circle) {
        const sign = turnSign(slice[0], slice[Math.floor(slice.length / 2)], slice[slice.length - 1]);
        const tangentAt = (p) => {
          const rx = p[0] - circle.center[0];
          const rz = p[1] - circle.center[1];
          // tangent is perpendicular to the radius, oriented by turn direction
          return headingDeg(-rz * sign, rx * sign);
        };
        return {
          type: "arc",
          fromIndex: run.from, toIndex: run.to,
          start: points[run.from], end: points[run.to],
          radiusM: Math.round(circle.radius * 100) / 100,
          center: circle.center.map((v) => Math.round(v * 100) / 100),
          turn: sign > 0 ? "left" : "right",
          startTangentDeg: Math.round(tangentAt(points[run.from]) * 10000) / 10000,
          endTangentDeg: Math.round(tangentAt(points[run.to]) * 10000) / 10000,
          maxResidualM: Math.round(circle.maxResidualM * 100) / 100,
          rmsResidualM: Math.round(circle.rmsResidualM * 100) / 100,
        };
      }
    }
    const line = fitLine(slice);
    const heading = headingDeg(line.dir[0], line.dir[1]);
    // orient along travel
    const along = (points[run.to][0] - points[run.from][0]) * line.dir[0] + (points[run.to][1] - points[run.from][1]) * line.dir[1];
    const h = along >= 0 ? heading : (heading + 180) % 360;
    return {
      type: "line",
      fromIndex: run.from, toIndex: run.to,
      start: points[run.from], end: points[run.to],
      startTangentDeg: Math.round(h * 10000) / 10000,
      endTangentDeg: Math.round(h * 10000) / 10000,
      maxResidualM: Math.round(line.maxResidualM * 100) / 100,
      rmsResidualM: Math.round(line.rmsResidualM * 100) / 100,
    };
  });

  // control points at run boundaries, in the route file's shape
  const controlPoints = [];
  segments.forEach((seg, i) => {
    if (i === 0) controlPoints.push({ atIndex: seg.fromIndex, position: seg.start, tangentDeg: seg.startTangentDeg });
    controlPoints.push({ atIndex: seg.toIndex, position: seg.end, tangentDeg: seg.endTangentDeg });
  });

  return { segments, controlPoints };
}

// ---------------------------------------------------------------------------
// Declared alignment: the reviewer says which runs are straight and which are
// curved when they click, and this only fits.
//
// Why this is the better instrument. Classification is the weak half of
// fitAlignment(): deciding straight-vs-curve from clicked points is an
// inference from data that is barely above the source's noise floor, and it is
// exactly the decision a person reading the photo can make far better than the
// residuals can. Fitting, by contrast, is well conditioned once the model is
// known. So when the section types come from the reviewer, nothing has to be
// guessed and the reported numbers stop being circular.
//
// The joints are DERIVED, not clicked. That is how an alignment is actually
// laid out: two tangents and a curve between them, with the tangent points
// falling where the geometry says. It also gives the one diagnostic that
// matters here - `offsetM` at each joint, the amount by which the fitted line
// and circle fail to be tangent. A clean reading closes to a few centimetres;
// a misread section type or a stray click blows it up immediately.

const norm360 = (deg) => ((deg % 360) + 360) % 360;

function projectOnLine(fit, p) {
  const s = (p[0] - fit.point[0]) * fit.dir[0] + (p[1] - fit.point[1]) * fit.dir[1];
  return [fit.point[0] + fit.dir[0] * s, fit.point[1] + fit.dir[1] * s];
}

function lineLineJoint(a, b, fallback) {
  const cross = a.dir[0] * b.dir[1] - a.dir[1] * b.dir[0];
  // Two straights that never meet cannot have a tangent point; this happens
  // when a section was split that did not need splitting.
  if (Math.abs(cross) < 1e-9) {
    const pa = projectOnLine(a, fallback);
    const pb = projectOnLine(b, fallback);
    return { position: [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2], offsetM: Math.hypot(pa[0] - pb[0], pa[1] - pb[1]), kind: "line-line-parallel" };
  }
  const rx = b.point[0] - a.point[0];
  const rz = b.point[1] - a.point[1];
  const s = (rx * b.dir[1] - rz * b.dir[0]) / cross;
  return { position: [a.point[0] + a.dir[0] * s, a.point[1] + a.dir[1] * s], offsetM: 0, kind: "line-line" };
}

function lineArcJoint(line, arc) {
  // The tangent point of a line to a circle is the foot of the perpendicular
  // from the centre. How far the line misses true tangency is the residual
  // worth reporting.
  const foot = projectOnLine(line, arc.center);
  const dist = Math.hypot(arc.center[0] - foot[0], arc.center[1] - foot[1]);
  const offsetM = Math.abs(dist - arc.radius);
  const u = dist > 1e-9 ? [(foot[0] - arc.center[0]) / dist, (foot[1] - arc.center[1]) / dist] : [1, 0];
  const onCircle = [arc.center[0] + u[0] * arc.radius, arc.center[1] + u[1] * arc.radius];
  return { position: [(foot[0] + onCircle[0]) / 2, (foot[1] + onCircle[1]) / 2], offsetM, kind: "line-arc" };
}

function arcArcJoint(a, b, sameTurn) {
  const dx = b.center[0] - a.center[0];
  const dz = b.center[1] - a.center[1];
  const d = Math.hypot(dx, dz);
  if (d < 1e-9) return { position: [a.center[0] + a.radius, a.center[1]], offsetM: Math.abs(a.radius - b.radius), kind: "arc-arc-concentric" };
  const u = [dx / d, dz / d];
  // Same-direction curves are internally tangent (centres on the same side),
  // reverse curves externally tangent. Either way the tangent point lies on
  // the centre line at radius a from centre a.
  const expected = sameTurn ? Math.abs(a.radius - b.radius) : a.radius + b.radius;
  return { position: [a.center[0] + u[0] * a.radius, a.center[1] + u[1] * a.radius], offsetM: Math.abs(d - expected), kind: sameTurn ? "arc-arc-compound" : "arc-arc-reverse" };
}


/**
 * Circular curve inscribed between two straights — the classical tangent /
 * PI / tangent construction.
 *
 * Used when the reviewer traced the two straights either side of a curve but
 * not the curve itself, which is the normal case here: at 0.97 m/px the
 * straights are readable from the building frontages that bound them, while
 * the curve between is short, occluded and inside a road surface with no
 * paving contrast (see REF-RTE-AERIAL-TRACK-TRACE.json negativeResults).
 *
 * Two tangents do NOT determine a radius — the family of arcs tangent to both
 * has one free parameter. What the trace does bound is how much room the curve
 * has: the tangent points must not run back past the ends of the traced
 * straights. `maxRadiusM` is that bound, and it is the honest default, being
 * the gentlest curve the reading permits. Anything chosen here is derived
 * geometry, not measurement.
 *
 * `endA` / `startB` are the inner ends of the two traced straights.
 */
export function inscribedCurve(lineA, lineB, endA, startB, radiusM) {
  const dA = lineA.dir, dB = lineB.dir;
  const cross = dA[0] * dB[1] - dA[1] * dB[0];
  const dot = dA[0] * dB[0] + dA[1] * dB[1];
  const deflection = Math.atan2(cross, dot);
  if (Math.abs(deflection) < 1e-6) return { ok: false, reason: "2本の直線が平行で、曲線を挟む余地がない" };
  const sign = cross > 0 ? 1 : -1;

  const pi = lineLineJoint(lineA, lineB, [endA[0], endA[1]]);
  if (pi.kind === "line-line-parallel") return { ok: false, reason: "交点が求まらない" };
  const P = pi.position;

  const footA = projectOnLine(lineA, endA);
  const footB = projectOnLine(lineB, startB);
  // Room available on each side, measured from the traced end to the PI.
  const availA = (P[0] - footA[0]) * dA[0] + (P[1] - footA[1]) * dA[1];
  const availB = (footB[0] - P[0]) * dB[0] + (footB[1] - P[1]) * dB[1];
  const halfTan = Math.tan(Math.abs(deflection) / 2);
  const maxRadiusM = (Math.min(availA, availB) / halfTan);

  const base = {
    ok: true,
    deflectionDeg: Math.round(((Math.abs(deflection) * 180) / Math.PI) * 1000) / 1000,
    turn: sign > 0 ? "left" : "right",
    pi: P.map((v) => Math.round(v * 100) / 100),
    availableTangentM: [Math.round(availA * 100) / 100, Math.round(availB * 100) / 100],
    maxRadiusM: Math.round(maxRadiusM * 100) / 100,
  };
  if (!(maxRadiusM > 0)) return { ...base, ok: false, reason: "traceした直線がすでに交点を越えており、曲線を置く余地がない" };

  const R = radiusM ?? maxRadiusM;
  const T = R * halfTan;
  const ts = [P[0] - dA[0] * T, P[1] - dA[1] * T];
  const st = [P[0] + dB[0] * T, P[1] + dB[1] * T];
  const n = [-dA[1] * sign, dA[0] * sign];
  const center = [ts[0] + n[0] * R, ts[1] + n[1] * R];
  return {
    ...base,
    radiusM: Math.round(R * 100) / 100,
    tangentLengthM: Math.round(T * 100) / 100,
    ts, st, center,
    sweepDeg: base.deflectionDeg,
    lengthM: Math.round(Math.abs(deflection) * R * 100) / 100,
    // Positive means the traced straight simply continues past where it was
    // clicked; negative means the curve had to eat into it.
    leftoverM: [Math.round((availA - T) * 100) / 100, Math.round((availB - T) * 100) / 100],
  };
}

/**
 * Fit an alignment whose section types were declared point by point.
 *
 * `points` is [{ x, z, kind }] with kind "line" or "arc", in travel order.
 * Consecutive points sharing a kind form one run; each run is fitted with the
 * model it declares, and the joints between runs are solved as tangent points.
 */
export function fitDeclaredAlignment(points, { jointToleranceM = 5, curves = {} } = {}) {
  const notes = [];
  if (points.length < 2) return { segments: [], joints: [], controlPoints: [], totalLengthM: 0, notes: ["2点以上が必要"] };

  // Runs are grouped by the explicit `run` marker when the caller supplies
  // one, and only fall back to grouping by kind when it is absent. Two traced
  // straights either side of an untraced curve are BOTH kind "line", so
  // grouping by kind alone silently welded them into a single straight and
  // left nowhere to inscribe the curve.
  const runs = [];
  for (let i = 0; i < points.length; i += 1) {
    const last = runs[runs.length - 1];
    const sameRun = last && last.kind === points[i].kind
      && (points[i].run === undefined ? true : last.run === points[i].run);
    if (sameRun) last.to = i;
    else runs.push({ kind: points[i].kind, run: points[i].run, from: i, to: i });
  }

  const prims = runs.map((run) => {
    const slice = points.slice(run.from, run.to + 1).map((p) => [p.x, p.z]);
    if (run.kind === "arc") {
      if (slice.length < 3) { notes.push(`曲線区間には3点以上が必要（${run.from + 1}〜${run.to + 1}点目は${slice.length}点）`); return null; }
      const fit = fitCircle(slice);
      if (!fit) { notes.push(`${run.from + 1}〜${run.to + 1}点目が一直線に近く、円を当てられない`); return null; }
      const sign = turnSign(slice[0], slice[Math.floor(slice.length / 2)], slice[slice.length - 1]);
      return { ...run, type: "arc", fit, sign: sign || 1, slice };
    }
    if (slice.length < 2) { notes.push(`直線区間には2点以上が必要（${run.from + 1}点目）`); return null; }
    const fit = fitLine(slice);
    // Orient the direction along travel so headings mean what they say.
    const along = (slice[slice.length - 1][0] - slice[0][0]) * fit.dir[0] + (slice[slice.length - 1][1] - slice[0][1]) * fit.dir[1];
    if (along < 0) fit.dir = [-fit.dir[0], -fit.dir[1]];
    return { ...run, type: "line", fit, slice };
  }).filter(Boolean);

  if (!prims.length) return { segments: [], joints: [], controlPoints: [], totalLengthM: 0, notes };

  // Solve the interior joints.
  const joints = [];
  for (let i = 0; i < prims.length - 1; i += 1) {
    const a = prims[i], b = prims[i + 1];
    const boundary = [points[a.to].x, points[a.to].z];
    let j;
    if (a.type === "line" && b.type === "line") j = lineLineJoint(a.fit, b.fit, boundary);
    else if (a.type === "line") j = lineArcJoint(a.fit, b.fit);
    else if (b.type === "line") j = lineArcJoint(b.fit, a.fit);
    else j = arcArcJoint(a.fit, b.fit, a.sign === b.sign);
    // A tangent point legitimately lies past the last click of its run, but
    // only by a little. When the two primitives are nowhere near tangent the
    // solved point flies off and drags the drawn segments with it, which hides
    // the very error it is reporting. Fall back to the midpoint of the two
    // boundary clicks so the geometry stays readable, and say so.
    if (j.offsetM > jointToleranceM) {
      const a2 = points[a.to], b2 = points[b.from];
      j = { ...j, position: [(a2.x + b2.x) / 2, (a2.z + b2.z) / 2], fallback: true };
      notes.push(`区間${i + 1}→${i + 2}は接していない（ずれ${j.offsetM.toFixed(1)}m）。種別か打点を見直す`);
    }
    let curve = null;
    if (a.type === "line" && b.type === "line") {
      const requested = curves[i];
      const probe = inscribedCurve(a.fit, b.fit, [points[a.to].x, points[a.to].z], [points[b.from].x, points[b.from].z],
        requested === "max" || requested === undefined || requested === null ? null : Number(requested));
      if (probe.ok && requested !== undefined && requested !== null) curve = probe;
      j = { ...j, deflectionDeg: probe.deflectionDeg, maxRadiusM: probe.maxRadiusM, availableTangentM: probe.availableTangentM, turnAtJoint: probe.turn, curveReason: probe.ok ? null : probe.reason };
    }
    joints.push({ index: i, ...j, curve, offsetM: Math.round(j.offsetM * 1000) / 1000 });
  }

  // Extents: interior ends come from the joints, the two outer ends from the
  // first and last click projected onto their own primitive.
  const endOf = (prim, p) => (prim.type === "line" ? projectOnLine(prim.fit, p) : (() => {
    const dx = p[0] - prim.fit.center[0], dz = p[1] - prim.fit.center[1];
    const d = Math.hypot(dx, dz) || 1;
    return [prim.fit.center[0] + (dx / d) * prim.fit.radius, prim.fit.center[1] + (dz / d) * prim.fit.radius];
  })());

  const segments = [];
  prims.forEach((prim, i) => {
    // An inserted curve moves the neighbouring straights' ends to its tangent
    // points, so the straight stops where the curve starts.
    const prevCurve = i > 0 ? joints[i - 1].curve : null;
    const nextCurve = i < prims.length - 1 ? joints[i].curve : null;
    const start = i === 0 ? endOf(prim, prim.slice[0]) : (prevCurve ? prevCurve.st : joints[i - 1].position);
    const end = i === prims.length - 1 ? endOf(prim, prim.slice[prim.slice.length - 1]) : (nextCurve ? nextCurve.ts : joints[i].position);
    segments.push(buildSegment(prim, start, end));
    if (nextCurve) segments.push(curveSegment(prim, nextCurve));
  });

  function curveSegment(prevPrim, c) {
    return {
      type: "arc", basis: "derived-inscribed", fromIndex: prevPrim.to, toIndex: prevPrim.to + 1,
      start: c.ts, end: c.st,
      radiusM: c.radiusM, center: c.center.map((v) => Math.round(v * 100) / 100), turn: c.turn,
      sweepDeg: c.sweepDeg, lengthM: c.lengthM,
      startTangentDeg: Math.round(norm360((Math.atan2(prevPrim.fit.dir[1], prevPrim.fit.dir[0]) * 180) / Math.PI) * 10000) / 10000,
      endTangentDeg: Math.round(norm360(((Math.atan2(prevPrim.fit.dir[1], prevPrim.fit.dir[0]) * 180) / Math.PI) + (c.turn === "left" ? c.sweepDeg : -c.sweepDeg)) * 10000) / 10000,
      maxResidualM: null, rmsResidualM: null,
    };
  }

  function buildSegment(prim, start, end) {
    if (prim.type === "line") {
      const h = norm360((Math.atan2(prim.fit.dir[1], prim.fit.dir[0]) * 180) / Math.PI);
      return {
        type: "line", fromIndex: prim.from, toIndex: prim.to, start, end,
        lengthM: Math.round(Math.hypot(end[0] - start[0], end[1] - start[1]) * 100) / 100,
        startTangentDeg: Math.round(h * 10000) / 10000, endTangentDeg: Math.round(h * 10000) / 10000,
        maxResidualM: Math.round(prim.fit.maxResidualM * 100) / 100,
        rmsResidualM: Math.round(prim.fit.rmsResidualM * 100) / 100,
      };
    }
    const { center, radius } = prim.fit;
    const tangentAt = (p) => norm360((Math.atan2(-(p[0] - center[0]) * -prim.sign, -(p[1] - center[1]) * prim.sign) * 180) / Math.PI);
    const a0 = Math.atan2(start[1] - center[1], start[0] - center[0]);
    const a1 = Math.atan2(end[1] - center[1], end[0] - center[0]);
    let sweep = a1 - a0;
    // Resolve the atan2 branch with the declared turn direction rather than by
    // assuming the short way round, so a curve past 180 degrees still works.
    while (sweep * prim.sign < 0) sweep += prim.sign * 2 * Math.PI;
    while (Math.abs(sweep) > 2 * Math.PI) sweep -= Math.sign(sweep) * 2 * Math.PI;
    return {
      type: "arc", fromIndex: prim.from, toIndex: prim.to, start, end,
      radiusM: Math.round(radius * 100) / 100,
      center: center.map((v) => Math.round(v * 100) / 100),
      turn: prim.sign > 0 ? "left" : "right",
      sweepDeg: Math.round(Math.abs((sweep * 180) / Math.PI) * 100) / 100,
      lengthM: Math.round(Math.abs(sweep) * radius * 100) / 100,
      startTangentDeg: Math.round(tangentAt(start) * 10000) / 10000,
      endTangentDeg: Math.round(tangentAt(end) * 10000) / 10000,
      maxResidualM: Math.round(prim.fit.maxResidualM * 100) / 100,
      rmsResidualM: Math.round(prim.fit.rmsResidualM * 100) / 100,
    };
  }

  const controlPoints = [];
  segments.forEach((seg, i) => {
    if (i === 0) controlPoints.push({ position: seg.start, tangentDeg: seg.startTangentDeg });
    controlPoints.push({ position: seg.end, tangentDeg: seg.endTangentDeg });
  });

  return {
    segments, joints, controlPoints, notes,
    totalLengthM: Math.round(segments.reduce((s, seg) => s + seg.lengthM, 0) * 100) / 100,
  };
}
