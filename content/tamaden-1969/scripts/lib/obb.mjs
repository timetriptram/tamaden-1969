// Oriented bounding box helpers for the Phase 3 building placement rules.
// Node-only tooling.
//
// A building here is { x, z, headingDeg, widthM, depthM } with local +Z along
// headingDeg and local +X to its right — the same basis as
// runtime/worldPlacement.ts placeLocal(), so anything computed here drops
// straight into a placement.

export function axesOf(headingDeg) {
  const rad = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  // depth axis (local +Z) and width axis (local +X)
  return { depth: [hx, hz], width: [hz, -hx] };
}

export function cornersOf(box) {
  const { depth, width } = axesOf(box.headingDeg);
  const hw = box.widthM / 2;
  const hd = box.depthM / 2;
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, lz]) => [
    box.x + width[0] * lx + depth[0] * lz,
    box.z + width[1] * lx + depth[1] * lz,
  ]);
}

function project(corners, axis) {
  let min = Infinity;
  let max = -Infinity;
  for (const [x, z] of corners) {
    const v = x * axis[0] + z * axis[1];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/**
 * Separating Axis Theorem overlap test for two oriented boxes.
 * Returns null when disjoint, otherwise the minimum penetration and the axis
 * along which it occurs (pointing from `a` towards `b`).
 */
export function overlap(a, b, marginM = 0) {
  const ca = cornersOf(a);
  const cb = cornersOf(b);
  const axesA = axesOf(a.headingDeg);
  const axesB = axesOf(b.headingDeg);
  const candidates = [axesA.width, axesA.depth, axesB.width, axesB.depth];
  let best = null;
  for (const axis of candidates) {
    const pa = project(ca, axis);
    const pb = project(cb, axis);
    // Positive when the projections overlap. `marginM` is the gap we REQUIRE,
    // so it is added: two boxes 0.2 m apart still violate a 0.4 m rule.
    // (Subtracting it - the original mistake - silently hid real overlaps and
    // made the rule look satisfied when it was not.)
    const depth = Math.min(pa.max - pb.min, pb.max - pa.min) + marginM;
    if (depth <= 0) return null; // separated on this axis by more than the margin
    if (!best || depth < best.depth) {
      const centreDelta = (b.x - a.x) * axis[0] + (b.z - a.z) * axis[1];
      best = { depth, axis: centreDelta >= 0 ? axis : [-axis[0], -axis[1]] };
    }
  }
  return best;
}

/** Signed distance from a point to a segment, plus the segment's bearing. */
export function segmentInfo(px, pz, ax, az, bx, bz) {
  const ex = bx - ax;
  const ez = bz - az;
  const lengthSquared = ex * ex + ez * ez;
  let t = lengthSquared === 0 ? 0 : ((px - ax) * ex + (pz - az) * ez) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + ex * t;
  const cz = az + ez * t;
  return {
    distanceM: Math.hypot(px - cx, pz - cz),
    closest: [cx, cz],
    bearingDeg: ((Math.atan2(ex, -ez) * 180) / Math.PI + 360) % 360,
  };
}

/** How far box extends from its centre along a world direction. */
export function extentAlong(box, axis) {
  const { depth, width } = axesOf(box.headingDeg);
  return Math.abs((width[0] * axis[0] + width[1] * axis[1]) * box.widthM) / 2
    + Math.abs((depth[0] * axis[0] + depth[1] * axis[1]) * box.depthM) / 2;
}
