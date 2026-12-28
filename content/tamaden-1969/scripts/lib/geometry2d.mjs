// 2D geometry helpers for the Phase 3 building extraction. Node-only tooling.

/** Andrew's monotone chain convex hull. Input/return: [[x, z], ...]. */
export function convexHull(points) {
  if (points.length < 3) return points.slice();
  const sorted = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Minimum-area oriented bounding rectangle, by rotating calipers over the
 * convex hull edges (the optimal rectangle always shares an edge with the
 * hull).
 *
 * Why fit a rectangle at all: the watershed region boundary is a ragged pixel
 * contour, but 1969 urban Japanese buildings are overwhelmingly rectangular.
 * Fitting a rectangle both removes segmentation noise and produces geometry
 * closer to the real building than the raw blob — and it is what makes
 * instanced rendering possible at all.
 *
 * Returns { centre:[x,z], widthM, depthM, headingDeg, areaM2 } where
 * headingDeg is the compass bearing of the DEPTH axis, matching the
 * placement convention in runtime/worldPlacement.ts (local +Z along heading).
 */
export function minimumAreaRectangle(points) {
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  let best = null;
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const edgeX = b[0] - a[0];
    const edgeZ = b[1] - a[1];
    const length = Math.hypot(edgeX, edgeZ);
    if (length === 0) continue;
    const ux = edgeX / length;
    const uz = edgeZ / length;
    // perpendicular
    const vx = -uz;
    const vz = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [px, pz] of hull) {
      const u = px * ux + pz * uz;
      const v = px * vx + pz * vz;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const extentU = maxU - minU;
    const extentV = maxV - minV;
    const area = extentU * extentV;
    if (best && area >= best.area) continue;
    const centreU = (minU + maxU) / 2;
    const centreV = (minV + maxV) / 2;
    best = {
      area,
      centre: [centreU * ux + centreV * vx, centreU * uz + centreV * vz],
      extentU,
      extentV,
      ux,
      uz,
    };
  }
  if (!best) return null;
  // Report the LONGER side as depth so headingDeg is the building's long axis,
  // which is how a shophouse actually sits on its plot (narrow frontage, deep
  // plan). Compass bearing: 0 = north = -Z, 90 = east = +X.
  const alongIsLonger = best.extentU >= best.extentV;
  const depthM = alongIsLonger ? best.extentU : best.extentV;
  const widthM = alongIsLonger ? best.extentV : best.extentU;
  const dirX = alongIsLonger ? best.ux : -best.uz;
  const dirZ = alongIsLonger ? best.uz : best.ux;
  const headingDeg = ((Math.atan2(dirX, -dirZ) * 180) / Math.PI + 360) % 360;
  return {
    centre: best.centre,
    widthM,
    depthM,
    headingDeg,
    areaM2: best.area,
  };
}

/**
 * 点が環の中か（交差数）。本体は runtime の `pointInRing.ts`。
 * runtime（`corridorFabric.ts`）と node のscriptが同じ1実装を使うよう、
 * ここでは写さずに受け渡すだけにする。
 */
export { pointInRing } from "../../runtime/pointInRing.ts";
