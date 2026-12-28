// Regression tests for the alignment fitter behind world-compare's /trace.
//
// These exist because the first two attempts at this were both wrong in ways
// that a screenshot did not reveal:
//   - classifying straight vs curve from the circumradius of three consecutive
//     clicks reported a dead straight line as a ~7 m radius, because for a
//     baseline d and lateral click error e the apparent radius is d^2/(8e);
//   - widening that to a least-squares circle over a sliding window still
//     failed, because a window straddling the tangent point mixes the two
//     models and reports a radius belonging to neither.
// The synthetic alignment below is the case both versions got wrong, so it is
// the case worth keeping.
import test from "node:test";
import assert from "node:assert/strict";

import { fitAlignment, fitDeclaredAlignment, fitCircle } from "../../../content/tamaden-1969/scripts/lib/fit-alignment.mjs";

/** straight 100 m -> R80 left-hand curve -> straight 100 m, clicked every 8 m. */
function syntheticAlignment() {
  const points = [];
  for (let i = 0; i < 100; i += 8) points.push({ x: i, z: 0, kind: "line" });
  const R = 80;
  const cx = 100;
  const cz = R;
  for (let a = -90; a <= -30; a += 6) {
    const t = (a * Math.PI) / 180;
    points.push({ x: cx + Math.cos(t) * R, z: cz + Math.sin(t) * R, kind: "arc" });
  }
  const last = points[points.length - 1];
  const t2 = (-30 * Math.PI) / 180;
  const dir = [-Math.sin(t2), Math.cos(t2)];
  for (let s = 8; s <= 100; s += 8) points.push({ x: last.x + dir[0] * s, z: last.z + dir[1] * s, kind: "line" });
  return points;
}

/** Deterministic jitter, so a failure is reproducible rather than flaky. */
function jitter(points, amplitudeM) {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff - 0.5;
  };
  return points.map((p) => ({ ...p, x: p.x + rnd() * amplitudeM * 2, z: p.z + rnd() * amplitudeM * 2 }));
}

test("fitCircle reproduces the 玉電ビル facade radius", () => {
  // The traced facade is the one arc in this project with an independently
  // measured radius, so it anchors the circle fit itself.
  const points = [];
  for (let a = 0; a <= 70; a += 7) {
    const t = (a * Math.PI) / 180;
    points.push([50 + Math.cos(t) * 34.58, 20 + Math.sin(t) * 34.58]);
  }
  const fit = fitCircle(points);
  assert.ok(Math.abs(fit.radius - 34.58) < 0.05, `radius ${fit.radius}`);
  assert.ok(fit.rmsResidualM < 0.02, `rms ${fit.rmsResidualM}`);
});

test("automatic classification separates straight from curve up to its measured limit", () => {
  // Measured 2026-08-20 on this alignment: the shape survives to 1.2 m of
  // click noise with the radius drifting 0 -> 9 -> 27 %, and at 2.4 m it gives
  // up entirely, splitting the leading straight into arc/line. So the
  // automatic pass is a SUGGESTION for the reviewer to correct - it is wired
  // to the "種別を自動提案" button, never to the saved geometry - and the
  // declared path below is what actually measures anything.
  for (const [noiseM, radiusToleranceFraction] of [[0, 0.01], [0.6, 0.12], [1.2, 0.3]]) {
    const clicked = jitter(syntheticAlignment(), noiseM).map((p) => [p.x, p.z]);
    const { segments } = fitAlignment(clicked);
    const shape = segments.map((s) => s.type).join("/");
    assert.equal(shape, "line/arc/line", `noise ${noiseM} m gave ${shape}`);
    const arc = segments[1];
    assert.ok(
      Math.abs(arc.radiusM - 80) / 80 < radiusToleranceFraction,
      `noise ${noiseM} m gave R${arc.radiusM}`,
    );
  }
});

test("declared section types are fitted exactly and joined tangentially", () => {
  const { segments, joints, notes } = fitDeclaredAlignment(syntheticAlignment());
  assert.deepEqual(segments.map((s) => s.type), ["line", "arc", "line"]);
  assert.ok(Math.abs(segments[1].radiusM - 80) < 0.01, `R${segments[1].radiusM}`);
  assert.equal(segments[1].turn, "left");
  assert.ok(Math.abs(segments[1].sweepDeg - 60) < 0.01, `sweep ${segments[1].sweepDeg}`);
  for (const j of joints) assert.ok(j.offsetM < 0.01, `joint offset ${j.offsetM}`);
  assert.deepEqual(notes, []);
  // Tangent headings must be continuous across a derived joint, or the route
  // this feeds would kink at the tangent point.
  for (let i = 0; i < segments.length - 1; i += 1) {
    const delta = Math.abs(segments[i].endTangentDeg - segments[i + 1].startTangentDeg);
    assert.ok(Math.min(delta, 360 - delta) < 0.01, `heading jump ${delta} deg at joint ${i}`);
  }
});

test("declared joints tolerate the pen being switched away from the true tangent point", () => {
  // The reviewer cannot know where the tangent point is when clicking. Because
  // the joint is solved rather than clicked, calling the first two points of
  // the curve "straight" must still recover the same curve.
  const shifted = syntheticAlignment().map((p, i) => ({ ...p, kind: i < 15 ? "line" : p.kind }));
  const { segments, joints } = fitDeclaredAlignment(shifted);
  assert.deepEqual(segments.map((s) => s.type), ["line", "arc", "line"]);
  assert.ok(Math.abs(segments[1].radiusM - 80) < 0.5, `R${segments[1].radiusM}`);
  for (const j of joints) assert.ok(j.offsetM < 0.2, `joint offset ${j.offsetM}`);
});

test("a wrong section type is reported rather than absorbed", () => {
  // Declaring the whole alignment straight must not quietly produce a straight;
  // the residual is the signal that the reading was wrong.
  const allStraight = syntheticAlignment().map((p) => ({ ...p, kind: "line" }));
  const { segments } = fitDeclaredAlignment(allStraight);
  assert.equal(segments.length, 1);
  assert.ok(segments[0].rmsResidualM > 5, `rms ${segments[0].rmsResidualM}`);
});

test("a curve left untraced is inscribed between the two straights that bound it", () => {
  // The reviewer's actual situation: the straights either side are readable
  // off the aerial, the curve between them is not. Drop the curve's own points
  // and mark the two straights as separate runs.
  const full = syntheticAlignment();
  const straights = full
    .filter((p) => p.kind === "line")
    .map((p, i, all) => ({ ...p, run: i < all.length / 2 ? 0 : 1 }));

  const probe = fitDeclaredAlignment(straights);
  const joint = probe.joints[0];
  assert.ok(Math.abs(joint.deflectionDeg - 60) < 0.01, `deflection ${joint.deflectionDeg}`);
  assert.equal(joint.turnAtJoint, "left");
  // The bound is how much room the traced straights leave, not a measurement
  // of the curve, so it must sit above the true radius rather than at it.
  assert.ok(joint.maxRadiusM > 80, `maxRadius ${joint.maxRadiusM}`);

  const { segments } = fitDeclaredAlignment(straights, { curves: { 0: 80 } });
  assert.deepEqual(segments.map((s) => s.type), ["line", "arc", "line"]);
  const arc = segments[1];
  assert.equal(arc.basis, "derived-inscribed");
  assert.equal(arc.radiusM, 80);
  assert.ok(Math.abs(arc.sweepDeg - 60) < 0.01, `sweep ${arc.sweepDeg}`);
  // Tangency is exact by construction, so the headings must still chain.
  assert.ok(Math.abs(segments[0].endTangentDeg - arc.startTangentDeg) < 0.01);
  assert.ok(Math.abs(arc.endTangentDeg - segments[2].startTangentDeg) < 0.01);
  // An inscribed curve is derived, and must not advertise a residual that
  // would read as though it had been measured against something.
  assert.equal(arc.rmsResidualM, null);
});

test("two straights traced as one run cannot hide a curve between them", () => {
  // Grouping by section type alone welded the two straights into a single
  // straight, which silently deleted the corner. The explicit run marker is
  // what prevents that, so it is worth pinning.
  const full = syntheticAlignment();
  const straightsNoRun = full.filter((p) => p.kind === "line");
  assert.equal(fitDeclaredAlignment(straightsNoRun).segments.length, 1);
  const straightsWithRun = straightsNoRun.map((p, i, all) => ({ ...p, run: i < all.length / 2 ? 0 : 1 }));
  assert.equal(fitDeclaredAlignment(straightsWithRun).segments.length, 2);
});
