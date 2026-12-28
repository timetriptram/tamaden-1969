// 大橋の車庫の線と本線の渡り線の線形。直線と円曲線の並びで持ち、ここで点の列にする。
//
// 線は `start`（局所 ENU の [x, z]）と `headingDeg`（x 軸から z 軸の向きへ測った角。x は東、z は南なので、
// 正は時計回り＝右）から、`pieces` を順につなぐ。piece は直線（`lengthM`）か円曲線（`lengthM`・`radiusM`・
// `turn`）。分岐器は、番数 N の片開きを、半径 2×軌間×N²・角 1/N の円曲線として入れる（リードは 2×軌間×N）。
// three を読まないので、テストからも使える。
export type TrackPiece = { lengthM: number; radiusM?: number; turn?: string; note?: string };
export type DepotTrack = { id: string; start: number[]; headingDeg: number; pieces: TrackPiece[]; onMainLine?: boolean; note?: string };

/** 線に沿って約 stepM ごとの点と、その点での向き（度）を返す。piece の継ぎ目の点は必ず入る。 */
export function sampleDepotTrack(track: DepotTrack, stepM = 1): Array<{ x: number; z: number; headingDeg: number }> {
  let x = track.start[0];
  let z = track.start[1];
  let heading = (track.headingDeg * Math.PI) / 180;
  const out = [{ x, z, headingDeg: track.headingDeg }];
  for (const piece of track.pieces) {
    const count = Math.max(1, Math.ceil(piece.lengthM / stepM));
    const ds = piece.lengthM / count;
    for (let n = 0; n < count; n += 1) {
      if (piece.radiusM) {
        const sign = piece.turn === "left" ? -1 : 1;
        const dTheta = (sign * ds) / piece.radiusM;
        // 円弧の上を正確に進む（弦で進む）。
        const chord = 2 * piece.radiusM * Math.sin(Math.abs(dTheta) / 2);
        x += chord * Math.cos(heading + dTheta / 2);
        z += chord * Math.sin(heading + dTheta / 2);
        heading += dTheta;
      } else {
        x += ds * Math.cos(heading);
        z += ds * Math.sin(heading);
      }
      out.push({ x, z, headingDeg: (heading * 180) / Math.PI });
    }
  }
  return out;
}

/** 線の起点から、線に沿って `alongM`（昇順）の所の点。線の長さを超える値は終点になる。 */
export function depotTrackPointsAt(track: DepotTrack, alongM: readonly number[]): Array<{ x: number; z: number }> {
  const samples = sampleDepotTrack(track, 0.05);
  let index = 0;
  let travelledM = 0;
  return alongM.map((target) => {
    while (index + 1 < samples.length && travelledM < target - 0.025) {
      travelledM += Math.hypot(samples[index + 1].x - samples[index].x, samples[index + 1].z - samples[index].z);
      index += 1;
    }
    return { x: samples[index].x, z: samples[index].z };
  });
}
