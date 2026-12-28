import * as THREE from "three";
import layout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { bodyPaintTextureV, eggSectionPoint } from "./deha200Geometry.ts";

/*
 * 連接部（2026-10-28 作者指摘「連結板の踏板が違う、外から中が見える、連結面の稜線やオフセットが変」）。
 * 各車体の連接側の端を妻板で閉じ、中央に通路の開口を開ける。寸法の正本は
 * REF-VEH-DEHA200-INTERIOR-LAYOUT の gangway（保存車スキャンの横断面と作者が撮った保存車の写真5・6）。
 *
 *   - 側板は車端で半径 endRollRadiusM の丸みで内側へ回り込む（TrainSimulator の外板、作者が撮った保存車の写真5）。
 *   - 線はどれも車体の断面（卵形、eggSectionPoint）から作る：
 *       通路の開口と内幌 … 側は断面を法線方向に sideOffsetM 内へ寄せた線（床の近くの絞りも断面の
 *                          とおり）、上は屋根の断面（bodyRoofYAtX）を topDropFromRoofM 下げた弧。
 *       外の幌の布と端の枠 … 断面を insetM 内へ寄せた線。下は連接台車の車輪の上（bottomY、Sassy 0117）で
 *                          切れて開いている。
 *     寸法は保存車スキャンの横断面（REF-VEH-DEHA200-INTERIOR-LAYOUT の gangway・bellows）。
 *   - 妻板の外側の面は丸みの内側の縁から開口まで（幌枠の色）、室内側の面は内張りから開口まで（灰）。
 *   - 床は開口の幅いっぱいの板。
 */

export const GANGWAY = layout.gangway;

// 連結管（2車体の間を渡る電線の管、守谷之男「玉電200形 その技術」『鉄道ピクトリアル』p.133 の図-6）は
// 作らない。内幌と外の幌の間の上の中央を通り、車内からも外からも見えないので、描く物を増やすだけに
// なる（2026-12-19 作者）。寸法の読みは deha200.geometry.json の articulationConduit* に残してある。
const FLOOR_TOP_Y = 0.59;

/** 卵形の断面を法線方向に d だけ内へ寄せた右半分（x ≥ 0）。下端（x=0）から頂部（x=0）へ。 */
export function eggOffsetRightHalf(d: number, segments = 480) {
  const raw = Array.from({ length: segments }, (_, index) => eggSectionPoint((index / segments) * Math.PI * 2));
  const center = raw.reduce<THREE.Vector2>((sum, point) => sum.add(new THREE.Vector2(point.x, point.y)), new THREE.Vector2()).multiplyScalar(1 / segments);
  const offset = raw.map((point, index) => {
    const prev = raw[(index - 1 + segments) % segments];
    const next = raw[(index + 1) % segments];
    const tangent = new THREE.Vector2(next.x - prev.x, next.y - prev.y).normalize();
    let normal = new THREE.Vector2(tangent.y, -tangent.x);
    if (normal.dot(new THREE.Vector2(point.x - center.x, point.y - center.y)) < 0) normal = normal.negate();
    return new THREE.Vector2(point.x, point.y).addScaledVector(normal, -d);
  });
  const half = offset.filter((point) => point.x >= 0);
  half.sort((p, q) => Math.atan2(p.y - center.y, p.x) - Math.atan2(q.y - center.y, q.x));
  return half;
}

/** 右半分の折れ線を y = bottomY で切る（下端の点は切り口へ置き換える）。 */
function cutBelow(right: THREE.Vector2[], bottomY: number) {
  const first = right.findIndex((point) => point.y >= bottomY);
  if (first <= 0) return right.slice(Math.max(0, first));
  const a = right[first - 1];
  const b = right[first];
  const t = (bottomY - a.y) / (b.y - a.y);
  return [new THREE.Vector2(a.x + (b.x - a.x) * t, bottomY), ...right.slice(first)];
}

/** 外の幌の布・端の枠の通り道：断面を inset 内へ寄せ、下は車輪の上（bellows.bottomY）で切る。左下から頂部を通って右下。 */
export function bellowsPath(inset: number) {
  const right = cutBelow(eggOffsetRightHalf(inset), layout.bellows.bottomY);
  const leftUp = right.map((point) => new THREE.Vector2(-point.x, point.y));
  return [...leftUp, ...right.slice(0, -1).reverse()];
}

/** 折れ線の各点の外向き（車体の外へ向く）法線。 */
function outwardNormals(path: THREE.Vector2[]) {
  return path.map((point, index) => {
    const prev = path[Math.max(0, index - 1)];
    const next = path[Math.min(path.length - 1, index + 1)];
    const tangent = new THREE.Vector2(next.x - prev.x, next.y - prev.y).normalize();
    // 道は左下→頂部→右下（時計回り）なので、左手の法線が外。
    return new THREE.Vector2(-tangent.y, tangent.x);
  });
}

/** 道に沿った帯を z の範囲へ張る。offsetAt(t, i) で各点を外向きの法線に沿って動かす。 */
function sweepPath(path: THREE.Vector2[], z0: number, z1: number, rings: number, offsetAt: (t: number, index: number, normal: THREE.Vector2) => number, faceOutward: boolean) {
  const normals = outwardNormals(path);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= rings; ring += 1) {
    const t = ring / rings;
    const z = z0 + (z1 - z0) * t;
    path.forEach((point, index) => {
      const shift = offsetAt(t, index, normals[index]);
      positions.push(point.x + normals[index].x * shift, point.y + normals[index].y * shift, z);
      uvs.push(t, index / (path.length - 1));
    });
  }
  const columns = path.length;
  for (let ring = 0; ring < rings; ring += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = ring * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // 面の向きを揃える：頂部の点の法線が外（+y）を向くか。
  const normal = geometry.getAttribute("normal");
  const top = path.reduce((best, point, index) => (point.y > path[best].y ? index : best), 0);
  const wantsUp = faceOutward;
  if ((normal.getY(top) > 0) !== wantsUp) {
    const index = geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}

/**
 * 外の幌の布（作者が撮った保存車の写真5：1枚の布が両車体の端の間に垂れ、上は下へ、側は少し内へたるむ）。
 * 断面を bellows.insetM 内へ寄せた線に沿い、下は車輪の上（bellows.bottomY）で開いている（連接台車の
 * 車輪がその下を通る、Sassy 0117）。depth は両車体の妻板の間。
 */
export function bellowsCanvasGeometry(depth: number) {
  const { insetM, sagM, folds, foldDepthM } = layout.bellows;
  const path = bellowsPath(insetM);
  return sweepPath(path, -depth / 2, depth / 2, 12, (t, index, normal) => {
    const middle = 1 - (2 * t - 1) ** 2;
    // たるみは全周で同じ量（作者が撮った保存車の写真5、bellows.sagNote）。
    const droop = sagM * middle;
    void normal;
    const fold = foldDepthM * Math.sin((index / (path.length - 1)) * Math.PI * 2 * folds) * middle;
    return -droop + fold;
  }, true);
}

/** 幌の端の枠（妻板の外側の面に付く帯）。断面を bellows.frameInsetM 内へ寄せた線。 */
export function bellowsFrameGeometry(depth: number) {
  const path = bellowsPath(layout.bellows.frameInsetM);
  return sweepPath(path, -depth / 2, depth / 2, 1, () => 0, true);
}

/**
 * 車体の断面（外板の面）を内側へ inset 引っ込めた閉じた輪郭。bottomY より下は切り、
 * 切り口は水平な線。反時計回り（右下から右の側、屋根、左の側、左下）。
 */
export function bodySectionContour(inset: number, bottomY: number, segments = 192) {
  const raw = Array.from({ length: segments }, (_, index) => eggSectionPoint((index / segments) * Math.PI * 2));
  const centroid = raw.reduce<THREE.Vector2>((sum, point) => sum.add(new THREE.Vector2(point.x, point.y)), new THREE.Vector2()).multiplyScalar(1 / segments);
  const insetPoints = raw.map((point, index) => {
    const prev = raw[(index - 1 + segments) % segments];
    const next = raw[(index + 1) % segments];
    const tangent = new THREE.Vector2(next.x - prev.x, next.y - prev.y).normalize();
    let normal = new THREE.Vector2(tangent.y, -tangent.x);
    if (normal.dot(new THREE.Vector2(point.x - centroid.x, point.y - centroid.y)) < 0) normal = normal.negate();
    return new THREE.Vector2(point.x, point.y).addScaledVector(normal, -inset);
  });
  // 反時計回りに揃える。
  let area = 0;
  insetPoints.forEach((point, index) => {
    const next = insetPoints[(index + 1) % segments];
    area += point.x * next.y - next.x * point.y;
  });
  if (area < 0) insetPoints.reverse();
  // bottomY で切る。
  const contour: THREE.Vector2[] = [];
  for (let index = 0; index < insetPoints.length; index += 1) {
    const a = insetPoints[index];
    const b = insetPoints[(index + 1) % insetPoints.length];
    if (a.y >= bottomY) contour.push(a);
    if ((a.y >= bottomY) !== (b.y >= bottomY)) {
      const t = (bottomY - a.y) / (b.y - a.y);
      contour.push(new THREE.Vector2(a.x + (b.x - a.x) * t, bottomY));
    }
  }
  return contour;
}

/** 輪郭（穴あき）を z の平面に張る。normalSign が +1 なら +z 向き、−1 なら −z 向き。 */
export function planeWithHole(outer: THREE.Vector2[], hole: THREE.Vector2[], z: number, normalSign: 1 | -1) {
  const shape = new THREE.Shape(outer);
  const holePath = new THREE.Path([...hole].reverse());
  holePath.closePath();
  shape.holes.push(holePath);
  const geometry = new THREE.ShapeGeometry(shape, 1);
  geometry.translate(0, 0, z);
  if (normalSign < 0) {
    const index = geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
    const normal = geometry.getAttribute("normal");
    for (let i = 0; i < normal.count; i += 1) normal.setZ(i, -normal.getZ(i));
  }
  return geometry;
}

/** 折れ線と直線 p + t·d（t > 0）の最初の交点。無ければ null。 */
function rayHit(path: THREE.Vector2[], p: THREE.Vector2, d: THREE.Vector2) {
  let best: THREE.Vector2 | null = null;
  let bestT = Infinity;
  for (let index = 0; index < path.length - 1; index += 1) {
    const a = path[index];
    const b = path[index + 1];
    const e = new THREE.Vector2(b.x - a.x, b.y - a.y);
    const denominator = d.x * e.y - d.y * e.x;
    if (Math.abs(denominator) < 1e-12) continue;
    const w = new THREE.Vector2(a.x - p.x, a.y - p.y);
    const t = (w.x * e.y - w.y * e.x) / denominator;
    const u = (w.x * d.y - w.y * d.x) / denominator;
    if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 && t < bestT) {
      bestT = t;
      best = new THREE.Vector2(p.x + d.x * t, p.y + d.y * t);
    }
  }
  return best;
}

/**
 * 妻の枠（2026-10-28 作者再指摘「写真にないシャープエッジがある。卵形モノコック断面なはずなので
 * 追求して」）：作者が撮った保存車の写真6では、壁と天井の内張りから灰色の枠へ角が無く、陰影が連続して丸く回り込む。
 * 卵形の車体の殻が車端でそのまま内へ巻き込み、開口の縁で内幌の布が付く。スキャンの平面でも、
 * 室内の壁は約0.15 mの奥行きで丸く通路の側へ回る。
 *
 * 室内の輪郭 room の各点（zFace、壁・天井の内張りの続き）から、開口の外向きの法線に沿って：
 *   1. 半径 filletR の凹の丸みで、壁の面（z 方向）から妻の面（開口の方向）へ回る。
 *   2. 妻の面は平ら（布の付く面、2026-10-28 作者「幌につながる面は平面」）。
 *   3. 開口の縁は半径 edgeR の凸の丸みで通路の側（z 方向）へ回り、zEnd まで。内幌はそこに付く。
 * 法線は室内と通路の内側へ向く。
 */
export function endFrameGeometry(portal: THREE.Vector2[], room: THREE.Vector2[], zFace: number, zEnd: number, filletR: number, edgeR: number) {
  const along = Math.sign(zEnd - zFace);
  const normals = outwardNormals(portal);
  const filletSteps = 8;
  const edgeSteps = 5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const exactNormals: number[] = [];
  const indices: number[] = [];
  const rowsPerColumn = (filletSteps + 1) + (edgeSteps + 1) + 1;
  portal.forEach((q, index) => {
    const n = normals[index];
    // 開口の点から外向きの法線に沿って室内の輪郭まで。届かなければ（床の近く）水平に。
    let r = rayHit(room, q, n);
    if (!r) r = rayHit(room, q, new THREE.Vector2(Math.sign(q.x) || 1, 0));
    if (!r) r = q.clone().addScaledVector(n, 0.2);
    const width = r.distanceTo(q);
    const edge = Math.min(edgeR, width * 0.3);
    const fillet = Math.max(0.001, Math.min(filletR, width - edge));
    const inward = new THREE.Vector2(q.x - r.x, q.y - r.y).normalize();
    // 法線は形から直に与える（頂点で平均すると、平らな妻の面まで隣の丸みの向きが混ざって明るさが変わる）。
    // n = inward * c + z * s。
    const point = (t: number, z: number, c: number, s: number) => {
      positions.push(r.x + inward.x * t, r.y + inward.y * t, z);
      uvs.push(z, r.y + inward.y * t);
      exactNormals.push(inward.x * c, inward.y * c, s);
    };
    // 1. 凹の丸み：壁の面（t = 0、z 方向に接する）から妻の面（z = zFace + fillet）へ。
    for (let step = 0; step <= filletSteps; step += 1) {
      const theta = (step / filletSteps) * (Math.PI / 2);
      point(fillet * (1 - Math.cos(theta)), zFace + along * fillet * Math.sin(theta), Math.cos(theta), -along * Math.sin(theta));
    }
    // 2・3. 平らな妻の面から、開口の縁の凸の丸みで通路の側へ。
    const faceZ = zFace + along * fillet;
    for (let step = 0; step <= edgeSteps; step += 1) {
      const phi = (step / edgeSteps) * (Math.PI / 2);
      point(width - edge + Math.sin(phi) * edge, faceZ + along * (edge - Math.cos(phi) * edge), Math.sin(phi), -along * Math.cos(phi));
    }
    point(width, zEnd, 1, 0);
  });
  // 1列の点：凹の丸み filletSteps + 1 点、縁の丸み edgeSteps + 1 点、車端の点1つ。
  const rows = rowsPerColumn;
  for (let column = 0; column < portal.length - 1; column += 1) {
    for (let row = 0; row < rows - 1; row += 1) {
      const a = column * rows + row;
      const b = a + 1;
      const c = a + rows;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // 面の向き：妻の面（凹の丸みの終わり）の法線が zFace の手前（室内）を向くように。
  const normal = geometry.getAttribute("normal");
  const middle = Math.floor(portal.length / 2) * rows + filletSteps;
  if (Math.sign(normal.getZ(middle)) === along) {
    const index = geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const b2 = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b2);
    }
  }
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(exactNormals, 3));
  return geometry;
}

/**
 * 内幌（「幌と断面は分けて書く」）：スキャンの縦断面・平面で、布は車端（連接中心から0.3 m、妻の枠の先）で通路の
 * 開口の輪郭に付き、連接中心へ向かって内へたるむ（上は2.62→2.46 m、側は0.90→0.81 m）。車端
 * （zEnd）から連接中心（zCenter）までの半分を作り、第2車体は回した複製が残りの半分。たるみは
 * 開口の輪郭の内向きの法線に沿い、上（法線が縦）ほど sagTopM、側（法線が横）ほど sagSideM。
 * 下は床で開いている。
 */
export function innerBellowsHalfGeometry(portal: THREE.Vector2[], zEnd: number, zCenter: number) {
  const { sagTopM, sagSideM, folds, foldDepthM } = GANGWAY.innerBellows;
  const outline = portal.map((point) => (point.y < FLOOR_TOP_Y + 0.004 ? new THREE.Vector2(point.x, FLOOR_TOP_Y + 0.004) : point));
  const normals = outwardNormals(outline);
  const rings = 10;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= rings; ring += 1) {
    const t = ring / rings;
    const z = zEnd + (zCenter - zEnd) * t;
    const sag = Math.sin((Math.PI / 2) * t);
    outline.forEach((point, index) => {
      const n = normals[index];
      const fold = foldDepthM * Math.sin(Math.PI * folds * 2 * t) * Math.abs(n.x);
      const depth = sag * (Math.abs(n.y) * sagTopM + Math.abs(n.x) * sagSideM) + fold;
      positions.push(point.x - n.x * depth, Math.max(FLOOR_TOP_Y + 0.004, point.y - n.y * depth), z);
      uvs.push(z, point.y);
    });
  }
  const columns = outline.length;
  for (let ring = 0; ring < rings; ring += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = ring * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 連接部の床。連接部は一軸台車の上に載り、床は3つの物でできている（2026-12-20 の連接部のスキャン、
 * GANGWAY.floorPlate の scanSource）。
 * - 車体の床の端の、ボルト留めの灰色の鋼板の帯（車体と一緒に動く）。四隅に低い覆い。
 * - その上に載る中央の板（gangwayCenterPlateGeometries）。床と同じ床材の六角形で、車体の床より raiseM 高い。
 *   どちらの車体にも付かず、連接の中心で回る。山形の縁は、車体が折れたときに車体の端の物と当たらない形。
 * - 板の両脇は、灰色の縁の桟の外が、内幌の裾まで開いたすき間（下は台車）。
 * 黄と黒のテープは博物館が貼った物なので作らない。
 */
const floorPlateLevels = () => {
  const top = FLOOR_TOP_Y + 0.003;
  return { top, bandY: top + 0.004, plateY: top + GANGWAY.floorPlate.raiseM };
};
/** 中央の板の縁の、連接中心からの距離（中心線で長く、両脇で短い）。 */
const centerPlateHalfLengthAt = (x: number) => {
  const { fromStation, toStation, bandWidthSideM, bandWidthCenterM, chevronHalfWidthM } = GANGWAY.floorPlate;
  const half = (toStation - fromStation) / 2;
  return half - (bandWidthCenterM + (bandWidthSideM - bandWidthCenterM) * Math.min(1, Math.abs(x) / chevronHalfWidthM));
};

/**
 * 車体の側の半分（車体の床の端から連接中心まで）：鋼板の帯・ボルト・隅の覆いと、すき間の底の暗い板。
 * 帯は中央の板の下へ bandUnderPlateM だけもぐる（車体が折れても、板の縁の下に帯がある）。板の脇より外では、
 * 帯は隅の覆いの所で終わる。zFloorEnd は鋼板の車体の側の縁、zCenter は連接中心。
 */
export function gangwayFloorHalfGeometries(portal: THREE.Vector2[], zFloorEnd: number, zCenter: number) {
  const { chevronHalfWidthM, boltXsM, boltRowsFromEdgeM, sideOverlapM, cornerCover, bandUnderPlateM, gapDepthM } = GANGWAY.floorPlate;
  // 幅は通路の開口の床の高さでの幅（開口の側の線の下端）に、内幌の裾の下へ入る分を足す。
  const halfWidthM = Math.abs(portal[0].x);
  const boardHalf = halfWidthM + sideOverlapM;
  const { top, bandY } = floorPlateLevels();
  const direction = Math.sign(zCenter - zFloorEnd);
  const pit = new THREE.BoxGeometry(boardHalf * 2, 0.02, Math.abs(zCenter - zFloorEnd));
  pit.translate(0, top - gapDepthM - 0.01, (zFloorEnd + zCenter) / 2);
  // 帯の連接中心の側の縁：板の下では板の縁より bandUnderPlateM だけ中心寄り、板の脇より外では隅の覆いの端。
  const edgeZ = (x: number) => zCenter - direction * (Math.abs(x) <= chevronHalfWidthM ? Math.max(0.02, centerPlateHalfLengthAt(x) - bandUnderPlateM) : cornerCover.fromCenterM);
  const step = 0.001;
  const xs = [-boardHalf, -chevronHalfWidthM - step, -chevronHalfWidthM, 0, chevronHalfWidthM, chevronHalfWidthM + step, boardHalf];
  // xs の各点で (y, z) の列を取り、隣どうしを面でつなぐ。面は上か、連接中心の側を向く。
  const columns = xs.map((x) => [[top, zFloorEnd], [bandY, zFloorEnd], [bandY, edgeZ(x)], [top - gapDepthM, edgeZ(x)]].map(([y, z]) => new THREE.Vector3(x, y, z)));
  const positions: number[] = [];
  for (let column = 0; column < columns.length - 1; column += 1) {
    for (let row = 0; row < columns[column].length - 1; row += 1) {
      const a = columns[column][row];
      const b = columns[column][row + 1];
      const c = columns[column + 1][row];
      const d = columns[column + 1][row + 1];
      const quad = direction > 0 ? [a, b, c, b, d, c] : [a, c, b, b, c, d];
      quad.forEach((point) => positions.push(point.x, point.y, point.z));
    }
  }
  const band = new THREE.BufferGeometry();
  band.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  band.setAttribute("uv", new THREE.Float32BufferAttribute(positions.filter((_, index) => index % 3 !== 1), 2));
  band.computeVertexNormals();
  const bolts: THREE.BufferGeometry[] = [];
  boltXsM.forEach((offset) => [-1, 1].forEach((side) => boltRowsFromEdgeM.forEach((row) => {
    const bolt = new THREE.CylinderGeometry(0.008, 0.009, 0.004, 10);
    bolt.translate(side * offset, bandY + 0.002, zFloorEnd + direction * row);
    bolts.push(bolt);
  })));
  const covers = [-1, 1].map((side) => {
    const cover = new THREE.BoxGeometry(cornerCover.outerXM - cornerCover.innerXM, cornerCover.heightM, cornerCover.toCenterM - cornerCover.fromCenterM);
    cover.translate(side * (cornerCover.outerXM + cornerCover.innerXM) / 2, top + cornerCover.heightM / 2, zCenter - direction * (cornerCover.toCenterM + cornerCover.fromCenterM) / 2);
    return cover;
  });
  return { pit, plates: [band, ...bolts, ...covers] };
}

/** 中央の板の輪郭（上から見て、連接中心が原点。x 横、z 長手）。六角形で、左右・前後に対称。 */
export function gangwayCenterPlateOutline() {
  const half = GANGWAY.floorPlate.chevronHalfWidthM;
  const apex = centerPlateHalfLengthAt(0);
  const corner = centerPlateHalfLengthAt(half);
  return [[0, -apex], [half, -corner], [half, corner], [0, apex], [-half, corner], [-half, -corner]].map(([x, z]) => new THREE.Vector2(x, z));
}

/**
 * 中央の板（連接中心が原点）。deck は床材の上の面、steel は板の厚みの縁と、両脇の縁の桟。
 * 縁は帯の上の面まで下りるだけで、内幌の裾にも車体にもつながらない。
 */
export function gangwayCenterPlateGeometries() {
  const { sideRim } = GANGWAY.floorPlate;
  const { bandY, plateY } = floorPlateLevels();
  const outline = gangwayCenterPlateOutline();
  const deckPositions: number[] = [];
  const edgePositions: number[] = [];
  outline.forEach((point, index) => {
    const next = outline[(index + 1) % outline.length];
    // 上の面：中心からの扇。上から見て反時計回りの順で、面は上を向く。
    deckPositions.push(0, plateY, 0, next.x, plateY, next.y, point.x, plateY, point.y);
    // 縁：外を向く。
    edgePositions.push(
      point.x, plateY, point.y, next.x, plateY, next.y, point.x, bandY, point.y,
      next.x, plateY, next.y, next.x, bandY, next.y, point.x, bandY, point.y,
    );
  });
  const deck = new THREE.BufferGeometry();
  deck.setAttribute("position", new THREE.Float32BufferAttribute(deckPositions, 3));
  deck.setAttribute("uv", new THREE.Float32BufferAttribute(deckPositions.filter((_, index) => index % 3 !== 1), 2));
  deck.computeVertexNormals();
  const edge = new THREE.BufferGeometry();
  edge.setAttribute("position", new THREE.Float32BufferAttribute(edgePositions, 3));
  edge.computeVertexNormals();
  const half = GANGWAY.floorPlate.chevronHalfWidthM;
  const rimLength = centerPlateHalfLengthAt(half) * 2;
  const rimTop = plateY + sideRim.raiseM;
  const rims = [-1, 1].map((side) => {
    const rim = new THREE.BoxGeometry(sideRim.widthM, rimTop - bandY, rimLength);
    rim.translate(side * (half + sideRim.widthM / 2), (rimTop + bandY) / 2, 0);
    return rim;
  });
  return { deck, steel: [edge, ...rims] };
}

/** 車体の塗り（高さだけのtexture）で塗るための uv：u は一定、v は高さ。 */
export function paintUvByHeight(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  for (let index = 0; index < position.count; index += 1) {
    uv[index * 2] = 0.5;
    uv[index * 2 + 1] = bodyPaintTextureV(position.getY(index));
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/**
 * 車端の継ぎ目（作者が撮った保存車の写真5：側板と端の部材の継ぎ目の段が、車端から endSeamFromEndM の所に縦の線として
 * 光る）。断面に沿った細い段（半径2 mmの半円の帯）を外板の面に置き、車体の塗りで塗る。下は裾の
 * 持ち上げ（bottomY）まで。
 */
export function endSeamGeometry(z: number, bottomY: number) {
  const right = cutBelow(eggOffsetRightHalf(-0.0005), bottomY);
  const path = [...right.map((point) => new THREE.Vector2(-point.x, point.y)), ...right.slice(0, -1).reverse()];
  const curve = new THREE.CatmullRomCurve3(path.map((point) => new THREE.Vector3(point.x, point.y, z)), false, "centripetal");
  return paintUvByHeight(new THREE.TubeGeometry(curve, path.length, 0.002, 6, false));
}

/**
 * 連接の端の腰板の楕円の銘板（REF-VEH-DEHA200-INTERIOR-LAYOUT の sideNameplates）。字の無い板で、
 * 縁だけが一段浮く。外板の高さごとの半幅（sideXAt）に沿わせ、中心の z を原点に置く。車体の塗りで塗る。
 */
export const SIDE_NAMEPLATES = layout.sideNameplates;
export function sideNameplateGeometry(side: -1 | 1, sideXAt: (y: number) => number) {
  const { widthM, heightM, centerY, rimWidthM, plateProudM, rimProudM } = SIDE_NAMEPLATES;
  const a = widthM / 2;
  const b = heightM / 2;
  const segments = 48;
  const positions: number[] = [];
  const indices: number[] = [];
  // 輪：外周の根元（外板の面）→ 縁の外の角 → 縁の内の角 → 板の面の外周。最後に板の中心。
  const rings: Array<[number, number]> = [[1, 0], [1, rimProudM], [1 - rimWidthM / b, rimProudM], [1 - rimWidthM / b, plateProudM]];
  rings.forEach(([scale, proud]) => {
    for (let index = 0; index < segments; index += 1) {
      const angle = (index / segments) * Math.PI * 2;
      // 縁の幅は全周で同じにする（内の楕円は半径を rimWidthM ずつ引く）。
      const ra = a - (1 - scale) * b;
      const rb = b * scale;
      const y = centerY + rb * Math.sin(angle);
      positions.push(side * (sideXAt(y) + proud), y, ra * Math.cos(angle) * -side);
    }
  });
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let index = 0; index < segments; index += 1) {
      const next = (index + 1) % segments;
      const p = ring * segments + index;
      const q = ring * segments + next;
      indices.push(p, q, p + segments, q, q + segments, p + segments);
    }
  }
  const center = positions.length / 3;
  positions.push(side * (sideXAt(centerY) + plateProudM), centerY, 0);
  const last = (rings.length - 1) * segments;
  for (let index = 0; index < segments; index += 1) indices.push(last + index, last + ((index + 1) % segments), center);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const flat = geometry.toNonIndexed();
  geometry.dispose();
  flat.computeVertexNormals();
  // 面が外（side の向き）を向くように。
  const normal = flat.getAttribute("normal");
  if (Math.sign(normal.getX(normal.count - 1)) !== side) {
    const position = flat.getAttribute("position");
    for (let i = 0; i < position.count; i += 3) {
      const bx = position.getX(i + 1), by = position.getY(i + 1), bz = position.getZ(i + 1);
      position.setXYZ(i + 1, position.getX(i + 2), position.getY(i + 2), position.getZ(i + 2));
      position.setXYZ(i + 2, bx, by, bz);
    }
    flat.computeVertexNormals();
  }
  return paintUvByHeight(flat);
}
