import * as THREE from "three";
import layout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };

/*
 * デハ200の客室の握り棒の受け（天井から握り棒を吊る鋳物）。
 *
 * 作者が撮った保存車デハ204の写真（IMG_20260812_134122 のほぼ正面の写り、DSC02339・DSC02338 の下からの写り、
 * DSC02346 の横からの写り）から読んだ形。寸法と読みは REF-VEH-DEHA200-INTERIOR-LAYOUT の grabRail.bracket。
 *
 * 形の決まり（横断面。u は握り棒の中心から壁の側へ、v は上）：
 *   - 外の縁（壁の側・下）と内の縁（中央の側・上）は、同じ半径の円弧1本ずつ。外の縁は握り棒を抱く玉の円に
 *     内から接し、座の外の端を通る。内の縁は握り棒の中心と、座の下の内の点を通る。
 *   - 外周に縁（幅 rimWidthM、奥行 rimDepthM）が立ち、その内は薄い板（webThicknessM）。縁で曲げを受けて
 *     板を抜く、I 形の断面。
 *   - 軽め穴は、外周から holeMarginM 内へ寄せた形を、座に平行な桟（bridgeWidthM、ピッチ holePitchM）で
 *     切り、隅を holeCornerRadiusM で丸めた物。腕が細る下の穴は、入る所まで隅の半径を詰める（ほぼ円になる）。
 *
 * 外周・縁の内の線・穴は、この決まりを符号つきの距離の場で書き、等高線として取り出す。天井の弧は車体の
 * 絞りで場所ごとに少し変わるので、受けごとに天井の線から作る（同じ天井なら使い回す）。
 */

const BRACKET = layout.grabRail.bracket;
const RAIL_RADIUS = layout.grabRail.railRadiusM;

type Field = (u: number, v: number) => number;

/** 交わり（すべての内）の隅を半径 r で丸める。隅では2つの面だけが r より近いので、そこが半径 r の円弧になる。 */
const roundIntersect = (parts: number[], r: number) => Math.min(-r, Math.max(...parts)) + Math.hypot(...parts.map((part) => Math.max(part + r, 0)));
/** 合わせ（どちらかの内）の入隅を半径 r で埋める。 */
const roundUnion = (a: number, b: number, r: number) => Math.max(r, Math.min(a, b)) - Math.hypot(Math.max(r - a, 0), Math.max(r - b, 0));

/** 場が 0 になる線のうち、いちばん大きい閉じた輪。格子の升ごとに線分を出してつなぐ。 */
function contourLoop(field: Field, bounds: { u0: number; u1: number; v0: number; v1: number }, step: number) {
  const nu = Math.ceil((bounds.u1 - bounds.u0) / step);
  const nv = Math.ceil((bounds.v1 - bounds.v0) / step);
  const values = new Float64Array((nu + 1) * (nv + 1));
  for (let j = 0; j <= nv; j += 1) {
    for (let i = 0; i <= nu; i += 1) values[j * (nu + 1) + i] = field(bounds.u0 + i * step, bounds.v0 + j * step);
  }
  const at = (i: number, j: number) => values[j * (nu + 1) + i];
  // 升の辺の番号：横の辺は (i, j) から右へ、縦の辺は (i, j) から上へ。
  const horizontal = (i: number, j: number) => j * (2 * nu + 1) + i;
  const vertical = (i: number, j: number) => j * (2 * nu + 1) + nu + i;
  const points = new Map<number, THREE.Vector2>();
  const cross = (key: number, i0: number, j0: number, i1: number, j1: number) => {
    if (!points.has(key)) {
      const a = at(i0, j0);
      const b = at(i1, j1);
      const t = a / (a - b);
      points.set(key, new THREE.Vector2(bounds.u0 + (i0 + (i1 - i0) * t) * step, bounds.v0 + (j0 + (j1 - j0) * t) * step));
    }
    return key;
  };
  const links = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  };
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      const inside = [at(i, j) < 0, at(i + 1, j) < 0, at(i + 1, j + 1) < 0, at(i, j + 1) < 0];
      const edges: number[] = [];
      if (inside[0] !== inside[1]) edges.push(cross(horizontal(i, j), i, j, i + 1, j));
      if (inside[1] !== inside[2]) edges.push(cross(vertical(i + 1, j), i + 1, j, i + 1, j + 1));
      if (inside[2] !== inside[3]) edges.push(cross(horizontal(i, j + 1), i, j + 1, i + 1, j + 1));
      if (inside[3] !== inside[0]) edges.push(cross(vertical(i, j), i, j, i, j + 1));
      if (edges.length === 2) link(edges[0], edges[1]);
      else if (edges.length === 4) {
        // 鞍の升：升の中心の符号で組を決める。
        const centerInside = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) / 4 < 0;
        if (centerInside === inside[0]) { link(edges[0], edges[1]); link(edges[2], edges[3]); } else { link(edges[0], edges[3]); link(edges[1], edges[2]); }
      }
    }
  }
  const visited = new Set<number>();
  let best: THREE.Vector2[] = [];
  let bestArea = 0;
  links.forEach((_, start) => {
    if (visited.has(start)) return;
    const loop: THREE.Vector2[] = [];
    let previous = -1;
    let current = start;
    while (!visited.has(current)) {
      visited.add(current);
      loop.push(points.get(current)!);
      const next = (links.get(current) ?? []).find((key) => key !== previous && !visited.has(key));
      if (next === undefined) break;
      previous = current;
      current = next;
    }
    const area = Math.abs(THREE.ShapeUtils.area(loop));
    if (area > bestArea) { best = loop; bestArea = area; }
  });
  return best;
}

/** 閉じた輪の点を、形が tolerance より動かない範囲で間引く（Douglas–Peucker）。 */
function simplifyLoop(loop: THREE.Vector2[], tolerance: number) {
  if (loop.length < 8) return loop;
  let far = 0;
  loop.forEach((point, index) => { if (point.distanceToSquared(loop[0]) > loop[far].distanceToSquared(loop[0])) far = index; });
  const reduce = (path: THREE.Vector2[]): THREE.Vector2[] => {
    if (path.length < 3) return path;
    const a = path[0];
    const ab = path[path.length - 1].clone().sub(a);
    const length = Math.max(1e-12, ab.length());
    let worst = 0;
    let worstDistance = 0;
    for (let index = 1; index < path.length - 1; index += 1) {
      const ap = path[index].clone().sub(a);
      const distance = Math.abs(ab.x * ap.y - ab.y * ap.x) / length;
      if (distance > worstDistance) { worst = index; worstDistance = distance; }
    }
    if (worstDistance <= tolerance) return [a, path[path.length - 1]];
    return [...reduce(path.slice(0, worst + 1)).slice(0, -1), ...reduce(path.slice(worst))];
  };
  return [...reduce(loop.slice(0, far + 1)).slice(0, -1), ...reduce([...loop.slice(far), loop[0]]).slice(0, -1)];
}

/** 受けの横断面の線：外周、縁の内の線（板の外形）、穴、座の両端。topAt(u) は握り棒の中心から天井までの高さ。 */
export function grabRailBracketSection(ceilingAt: (u: number) => number) {
  // 天井の線は 2 mm ごとの表にして引く（場を格子の点ごとに何度も評価するので）。
  const tableFrom = -0.06;
  const tableStep = 0.002;
  const table = Array.from({ length: 111 }, (_, index) => ceilingAt(tableFrom + index * tableStep));
  const topAt = (u: number) => {
    const f = Math.max(0, Math.min(table.length - 1.001, (u - tableFrom) / tableStep));
    const index = Math.floor(f);
    return table[index] + (table[index + 1] - table[index]) * (f - index);
  };
  const R = BRACKET.edgeArcRadiusM;
  const rb = BRACKET.collarRadiusM;
  const rim = BRACKET.rimWidthM;
  const outerTop = new THREE.Vector2(BRACKET.seatOuterEndM, topAt(BRACKET.seatOuterEndM));
  const innerTop = new THREE.Vector2(BRACKET.seatInnerEdgeM, topAt(BRACKET.seatInnerEdgeM));
  // 2点を通る半径 R の円の中心のうち、車の中央の側（u が小さい）の物。
  const centerThrough = (p: THREE.Vector2, q: THREE.Vector2, radiusP: number, radiusQ: number) => {
    const d = p.distanceTo(q);
    const along = (radiusP * radiusP - radiusQ * radiusQ + d * d) / (2 * d);
    const off = Math.sqrt(Math.max(0, radiusP * radiusP - along * along));
    const e = q.clone().sub(p).divideScalar(d);
    const n = new THREE.Vector2(-e.y, e.x);
    const c1 = p.clone().addScaledVector(e, along).addScaledVector(n, off);
    const c2 = p.clone().addScaledVector(e, along).addScaledVector(n, -off);
    return c1.x < c2.x ? c1 : c2;
  };
  const origin = new THREE.Vector2(0, 0);
  // 外の縁：玉の円に内から接し（中心は握り棒の中心から R − rb）、座の外の端を通る。
  const outerCenter = centerThrough(origin, outerTop, R - rb, R);
  // 内の縁：握り棒の中心と、座の下の内の点を通る。
  const innerCenter = centerThrough(origin, innerTop, R, R);
  // 外の縁が玉に接する点から先（玉の下を回る側）は切る。
  const towardTangent = outerCenter.clone().multiplyScalar(-1).normalize();
  let past = new THREE.Vector2(towardTangent.y, -towardTangent.x);
  if (past.x > 0) past = past.multiplyScalar(-1);
  const ceiling = (u: number, v: number) => {
    const slope = (topAt(u + 0.001) - topAt(u - 0.001)) / 0.002;
    return (v - topAt(u)) / Math.hypot(1, slope);
  };
  const outerArc = (u: number, v: number, inset: number) => Math.hypot(u - outerCenter.x, v - outerCenter.y) - R + inset;
  const innerArc = (u: number, v: number, inset: number) => R - Math.hypot(u - innerCenter.x, v - innerCenter.y) + inset;
  const cut = (u: number, v: number, inset: number) => u * past.x + v * past.y + inset;
  const arm: Field = (u, v) => Math.max(outerArc(u, v, 0), innerArc(u, v, 0), ceiling(u, v), cut(u, v, 0));
  // 玉と座の板は別の部品として置く。外周の線は、その中へ少し入った所まで続け、入隅を丸めてつなぐ。
  const boss: Field = (u, v) => Math.hypot(u, v) - (rb - 0.001);
  const slab: Field = (u, v) => Math.max(ceiling(u, v), -ceiling(u, v) - (BRACKET.seatPlateThicknessM - 0.0005), BRACKET.seatInnerTipM + 0.001 - u, u - BRACKET.seatOuterEndM);
  const body: Field = (u, v) => roundUnion(roundUnion(arm(u, v), boss(u, v), BRACKET.junctionFilletM), slab(u, v), BRACKET.junctionFilletM);
  const aroundBoss = (u: number, v: number) => rb + rim - Math.hypot(u, v);
  // 外周から margin 内へ寄せた形。band（座からの深さの範囲）を渡すと、その帯で切る。
  const inset = (margin: number, cornerRadius: number, band?: [number, number]): Field => (u, v) => {
    const depth = ceiling(u, v);
    const parts = [outerArc(u, v, margin), innerArc(u, v, margin), aroundBoss(u, v), cut(u, v, margin)];
    if (band) parts.push(depth + band[0], -depth - band[1]);
    else parts.push(depth + margin);
    return roundIntersect(parts, cornerRadius);
  };
  const bounds = { u0: -0.045, u1: BRACKET.seatOuterEndM + 0.012, v0: -0.045, v1: Math.max(topAt(0), topAt(BRACKET.seatOuterEndM)) + 0.008 };
  const loop = (field: Field, area = bounds, step = 0.0006) => simplifyLoop(contourLoop(field, area, step), 0.00012);
  const outline = loop(body);
  const pocket = loop(inset(rim, BRACKET.pocketCornerRadiusM));
  const holes: THREE.Vector2[][] = [];
  const topMin = Math.min(topAt(bounds.u0), topAt(bounds.u1));
  const topMax = Math.max(topAt(bounds.u0), topAt(bounds.u1));
  for (let index = 0; index < BRACKET.holeCount; index += 1) {
    const from = BRACKET.holeMarginM + BRACKET.holePitchM * index + (index > 0 ? BRACKET.bridgeWidthM / 2 : 0);
    const to = BRACKET.holeMarginM + BRACKET.holePitchM * (index + 1) - BRACKET.bridgeWidthM / 2;
    const band: [number, number] = [from, to];
    const area = { ...bounds, v0: Math.max(bounds.v0, topMin - to * 1.1 - 0.004), v1: Math.min(bounds.v1, topMax - from * 0.9 + 0.004) };
    // その升に入る円の半径（丸めない場のいちばん深い所）まで、隅の半径を詰める。
    const plain = inset(BRACKET.holeMarginM, 0, band);
    let deepest = 0;
    for (let v = area.v0; v <= area.v1; v += 0.001) {
      for (let u = area.u0; u <= area.u1; u += 0.001) deepest = Math.min(deepest, plain(u, v));
    }
    const radius = Math.min(BRACKET.holeCornerRadiusM, -deepest - 0.0005);
    if (radius < 0.004) continue;
    const hole = loop(inset(BRACKET.holeMarginM, radius, band), area);
    if (hole.length >= 8) holes.push(hole);
  }
  return { outline, pocket, holes, outerTop, innerTop, outerCenter, innerCenter };
}

const sectionCache = new Map<string, ReturnType<typeof grabRailBracketSection>>();

/**
 * 受け1つ分の部品。座標は握り棒の中心が原点、u（x）が壁の側、y が上、z が車の長さの向き。
 * 玉（握り棒を抱く筒）も含む。
 */
export function grabRailBracketGeometries(topAt: (u: number) => number) {
  const key = [0, 0.03, 0.06, 0.09, 0.12].map((u) => topAt(u).toFixed(4)).join("/");
  if (!sectionCache.has(key)) sectionCache.set(key, grabRailBracketSection(topAt));
  const section = sectionCache.get(key)!;
  const extrude = (outer: THREE.Vector2[], holes: THREE.Vector2[][], depth: number) => {
    const shape = new THREE.Shape(outer);
    holes.forEach((hole) => shape.holes.push(new THREE.Path(hole)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1 });
    geometry.translate(0, 0, -depth / 2);
    return geometry;
  };
  // 縁（外周から rimWidthM、奥行 rimDepthM）と、その内の板（webThicknessM、穴3つ）。
  const rim = extrude(section.outline, [section.pocket], BRACKET.rimDepthM);
  const web = extrude(section.pocket, section.holes, BRACKET.webThicknessM);
  // 座：天井に沿う長円の板。ねじは腕の両側に screwsPerSide 本ずつ。
  const a = new THREE.Vector2(BRACKET.seatInnerTipM, topAt(BRACKET.seatInnerTipM));
  const b = new THREE.Vector2(BRACKET.seatOuterEndM + BRACKET.seatPlateEndPastArmM, topAt(BRACKET.seatOuterEndM + BRACKET.seatPlateEndPastArmM));
  const length = a.distanceTo(b);
  const along = b.clone().sub(a).normalize();
  const down = new THREE.Vector2(along.y, -along.x).multiplyScalar(along.x > 0 ? 1 : -1);
  const halfWidth = BRACKET.seatPlateWidthM / 2;
  const plateShape = new THREE.Shape();
  plateShape.moveTo(halfWidth, -halfWidth);
  plateShape.lineTo(length - halfWidth, -halfWidth);
  plateShape.absarc(length - halfWidth, 0, halfWidth, -Math.PI / 2, Math.PI / 2, false);
  plateShape.lineTo(halfWidth, halfWidth);
  plateShape.absarc(halfWidth, 0, halfWidth, Math.PI / 2, Math.PI * 1.5, false);
  const plate = new THREE.ExtrudeGeometry(plateShape, { depth: BRACKET.seatPlateThicknessM, bevelEnabled: false, curveSegments: 8 });
  // 板の座標（長さ・幅・厚さ）を、車体の（u・z・下）へ移す。
  const toBody = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(along.x, along.y, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(down.x, down.y, 0),
  ).setPosition(a.x, a.y, 0);
  plate.applyMatrix4(toBody);
  const screws: THREE.BufferGeometry[] = [];
  for (let index = 0; index < BRACKET.screwsPerSide; index += 1) {
    ([-1, 1] as const).forEach((side) => {
      const screw = new THREE.SphereGeometry(BRACKET.screwHeadRadiusM, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2);
      screw.scale(1, 0.5, 1);
      screw.rotateX(Math.PI / 2);
      screw.translate(length * ((index + 0.5) / BRACKET.screwsPerSide), side * BRACKET.screwRowFromCenterM, BRACKET.seatPlateThicknessM);
      screw.applyMatrix4(toBody);
      screws.push(screw);
    });
  }
  return [rim, web, plate, ...screws, grabRailCollarGeometry(), grabRailSetScrewGeometry()];
}

/** 握り棒を抱く玉：縁の丸い筒（握り棒が通る）と、下の止めねじ。 */
function grabRailCollarGeometry() {
  const rb = BRACKET.collarRadiusM;
  const half = BRACKET.collarLengthM / 2;
  const profile = [
    [RAIL_RADIUS + 0.001, -half], [rb - 0.005, -half], [rb - 0.0012, -half + 0.003], [rb, -half + 0.0075],
    [rb, half - 0.0075], [rb - 0.0012, half - 0.003], [rb - 0.005, half], [RAIL_RADIUS + 0.001, half],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const collar = new THREE.LatheGeometry(profile, 20);
  collar.rotateX(Math.PI / 2);
  return collar;
}

/** 玉の下の止めねじ（丸い頭）。 */
function grabRailSetScrewGeometry() {
  const screw = new THREE.SphereGeometry(BRACKET.setScrewHeadRadiusM, 8, 3, 0, Math.PI * 2, 0, Math.PI / 2);
  screw.scale(1, 0.5, 1);
  screw.rotateX(Math.PI);
  screw.translate(0, -BRACKET.collarRadiusM, 0);
  return screw;
}
