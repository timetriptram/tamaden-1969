import * as THREE from "three";
import layout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };

/*
 * 客室の床の点検蓋（2軸台車の主電動機の上の4枚と、運転台のすぐ後ろの1枚）。値と読みは REF-VEH-DEHA200-INTERIOR-LAYOUT.json の
 * floorHatches。保存車デハ204 のB車体のスキャン（2026-11-07）と写真から読んだ物で、1969年の状態は未確認。
 *
 * 置き方は関係で持つ：4枚は1点（floorHatches.centreStation、車体の中心線の上）について点対称。その点は
 * スキャンで読んだ位置で、台車の中心（END_BOGIE_CENTER_STATION）より約 6.5 cm 前にある（layoutSource）。
 * 主電動機2基が台車の中心について点対称に載る（守谷之男「玉電200形 その技術」図-3）のと同じ並び。
 * 第2車体は、車内ごと連接の中心まわりに180°回るので、ここでは第1車体の分だけを作る。
 */
export const FLOOR_HATCHES = layout.floorHatches;

export type FloorHatchKind = "motor" | "small" | "cabRear";
/** 上から見た輪郭の点。[station, x]。 */
export type PlanPoint = [number, number];
export type FloorHatchOutline = { kind: FloorHatchKind; end: -1 | 1; side: -1 | 1; outline: PlanPoint[] };

/** 4枚の蓋の、外の枠の外の縁（上から見た輪郭）。end は4枚の中心より前（−1）か後ろ（＋1）、side は x の向き。 */
export function floorHatchOutlines(): FloorHatchOutline[] {
  const { centreStation, innerEdgeFromCentreLineM, farEdgeFromCentreM, motor, small } = FLOOR_HATCHES;
  const outlines: FloorHatchOutline[] = [];
  ([-1, 1] as const).forEach((end) => {
    const far = centreStation + end * farEdgeFromCentreM;
    // 前の列は、運転台の側（x が負）が主電動機の蓋。後ろの列はその逆（点対称）。
    const motorSide = end;
    const smallSide = -end as -1 | 1;
    {
      const near = far - end * motor.lengthM;
      const xIn = motorSide * innerEdgeFromCentreLineM;
      const xOut = motorSide * (innerEdgeFromCentreLineM + motor.widthM);
      outlines.push({
        kind: "motor",
        end,
        side: motorSide,
        outline: [
          [near, xIn],
          [far, xIn],
          [far, xOut - motorSide * motor.cornerCut.acrossM],
          [far - end * motor.cornerCut.alongM, xOut],
          [near, xOut],
        ],
      });
    }
    {
      const near = far - end * small.lengthM;
      const xIn = smallSide * innerEdgeFromCentreLineM;
      const xOut = smallSide * (innerEdgeFromCentreLineM + small.widthM);
      outlines.push({ kind: "small", end, side: smallSide, outline: [[near, xIn], [far, xIn], [far, xOut], [near, xOut]] });
    }
  });
  return outlines;
}

/**
 * 運転台のすぐ後ろ、右の座席の前の床の蓋（floorHatches.cabRear）。主電動機の蓋と同じ大きさの長方形で、第1車体の
 * 向きで x が正の側（passengerSide）。何の蓋かは undetermined。
 */
export function cabRearHatchOutline(): FloorHatchOutline {
  const { cabRear, motor } = FLOOR_HATCHES;
  const from = cabRear.fromStation;
  const to = from + motor.lengthM;
  const xIn = cabRear.innerEdgeFromCentreLineM;
  const xOut = xIn + motor.widthM;
  return { kind: "cabRear", end: -1, side: 1, outline: [[from, xIn], [to, xIn], [to, xOut], [from, xOut]] };
}

function signedArea(points: PlanPoint[]) {
  return points.reduce((sum, [s, x], i) => {
    const [s2, x2] = points[(i + 1) % points.length];
    return sum + (s * x2 - s2 * x) / 2;
  }, 0);
}

/** 凸の多角形を、どの辺も同じ幅だけ内へずらす。 */
export function insetConvexOutline(points: PlanPoint[], distance: number): PlanPoint[] {
  const orientation = Math.sign(signedArea(points));
  const lines = points.map(([s, x], i) => {
    const [s2, x2] = points[(i + 1) % points.length];
    const length = Math.hypot(s2 - s, x2 - x);
    const dir: PlanPoint = [(s2 - s) / length, (x2 - x) / length];
    // 内向きの法線。
    const normal: PlanPoint = [-dir[1] * orientation, dir[0] * orientation];
    return { point: [s + normal[0] * distance, x + normal[1] * distance] as PlanPoint, dir };
  });
  return lines.map((line, i) => {
    const previous = lines[(i + lines.length - 1) % lines.length];
    const cross = previous.dir[0] * line.dir[1] - previous.dir[1] * line.dir[0];
    const t = ((line.point[0] - previous.point[0]) * line.dir[1] - (line.point[1] - previous.point[1]) * line.dir[0]) / cross;
    return [previous.point[0] + previous.dir[0] * t, previous.point[1] + previous.dir[1] * t] as PlanPoint;
  });
}

/** 2つの輪郭（同じ点の数）のあいだの平らな帯と、その内外の小口。上の面は y、下は baseY。 */
function bandGeometry(outer: PlanPoint[], inner: PlanPoint[], tipZ: number, y: number, baseY: number) {
  const positions: number[] = [];
  const flip = signedArea(outer) > 0;
  const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => (flip ? [a, c, b] : [a, b, c]).forEach((p) => positions.push(p.x, p.y, p.z));
  const at = ([station, x]: PlanPoint, height: number) => new THREE.Vector3(x, height, tipZ + station);
  const count = outer.length;
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count;
    // (station, x) で反時計回りの輪郭は、(x, z) では上から見て時計回りになるので、上を向く面はこの順。
    push(at(outer[i], y), at(inner[i], y), at(outer[j], y));
    push(at(outer[j], y), at(inner[i], y), at(inner[j], y));
    push(at(outer[i], baseY), at(outer[i], y), at(outer[j], y));
    push(at(outer[i], baseY), at(outer[j], y), at(outer[j], baseY));
    push(at(inner[i], y), at(inner[i], baseY), at(inner[j], baseY));
    push(at(inner[i], y), at(inner[j], baseY), at(inner[j], y));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 蓋の形。steel は外の枠・蓋の縁の帯・取っ手の座、gap は2本の帯のあいだの暗いすき間、screws は外の枠の皿ねじ。
 * 蓋の面は床と同じ床材で面一なので、床の板をそのまま見せる（蓋の面は作らない）。
 */
export function floorHatchGeometries(tipZ: number, floorY: number) {
  const { frame, screws, handle } = FLOOR_HATCHES;
  const top = floorY + frame.raiseM;
  const steel: THREE.BufferGeometry[] = [];
  const gap: THREE.BufferGeometry[] = [];
  const screwHeads: THREE.BufferGeometry[] = [];
  [...floorHatchOutlines(), cabRearHatchOutline()].forEach(({ outline, side }) => {
    const lidOuter = insetConvexOutline(outline, frame.outerStripWidthM + frame.gapM);
    const lidInner = insetConvexOutline(lidOuter, frame.lidStripWidthM);
    const outerStripInner = insetConvexOutline(outline, frame.outerStripWidthM);
    steel.push(bandGeometry(outline, outerStripInner, tipZ, top, floorY));
    steel.push(bandGeometry(lidOuter, lidInner, tipZ, top, floorY));
    gap.push(bandGeometry(outerStripInner, lidOuter, tipZ, floorY + frame.raiseM / 2, floorY));
    // 皿ねじ：外の枠の帯のまん中に、辺ごとに等しい間隔で。
    const screwLine = insetConvexOutline(outline, frame.outerStripWidthM / 2);
    screwLine.forEach(([s, x], i) => {
      const [s2, x2] = screwLine[(i + 1) % screwLine.length];
      const count = Math.max(1, Math.round(Math.hypot(s2 - s, x2 - x) / screws.pitchM));
      for (let k = 0; k < count; k += 1) {
        const t = (k + 0.5) / count;
        const head = new THREE.CircleGeometry(screws.headDiameterM / 2, 8);
        head.rotateX(-Math.PI / 2);
        head.translate(x + (x2 - x) * t, top + 0.0003, tipZ + s + (s2 - s) * t);
        screwHeads.push(head);
      }
    });
    // 取っ手の座：蓋の、車体の中心線の側の縁に沿って、長手のまん中。
    const stations = outline.map(([s]) => s);
    const centreStation = (Math.min(...stations) + Math.max(...stations)) / 2;
    const plate = new THREE.BoxGeometry(handle.widthM, frame.raiseM, handle.lengthM);
    const innerEdge = Math.min(...outline.map(([, x]) => Math.abs(x)));
    plate.translate(side * (innerEdge + handle.centreFromInnerEdgeM), floorY + frame.raiseM / 2, tipZ + centreStation);
    steel.push(plate);
  });
  return { steel, gap, screws: screwHeads };
}
