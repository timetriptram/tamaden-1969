// 直線と円曲線の並び（線形案の `segments`）を扱う純関数。
//
// 区間の形は REF-RTE-OHASHI-SANGENJAYA-ALIGNMENT-PROPOSAL の `segments`：
//   { type: "line" | "arc", start, end, center?, radiusM?, lengthM, fromM }（座標は runtime の x, z）

/** 区間の始めから t（0〜1）の点。 */
export function pointOnSegment(segment, t) {
  const { start, end, center } = segment;
  if (segment.type === "line") return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
  const a0 = Math.atan2(start[1] - center[1], start[0] - center[0]);
  let sweep = Math.atan2(end[1] - center[1], end[0] - center[0]) - a0;
  while (sweep > Math.PI) sweep -= 2 * Math.PI;
  while (sweep < -Math.PI) sweep += 2 * Math.PI;
  return [center[0] + Math.cos(a0 + sweep * t) * segment.radiusM, center[1] + Math.sin(a0 + sweep * t) * segment.radiusM];
}

/** 並びを stepM 以下の間隔で刻んだ点と、並びの始めからの距離。 */
export function sampleChain(segments, stepM = 0.25) {
  const samples = [];
  for (const segment of segments) {
    const n = Math.max(2, Math.ceil(segment.lengthM / stepM));
    for (let k = samples.length ? 1 : 0; k <= n; k += 1) {
      const [x, z] = pointOnSegment(segment, k / n);
      samples.push({ x, z, m: segment.fromM + (segment.lengthM * k) / n });
    }
  }
  return samples;
}

/** 点に最も近い並びの上の所：距離 m と、離れ offsetM。 */
export function projectOnChain(samples, x, z) {
  let best = { m: samples[0].m, offsetM: Infinity };
  for (let i = 1; i < samples.length; i += 1) {
    const a = samples[i - 1];
    const b = samples[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    const offsetM = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
    if (offsetM < best.offsetM) best = { m: a.m + (b.m - a.m) * t, offsetM };
  }
  return best;
}
