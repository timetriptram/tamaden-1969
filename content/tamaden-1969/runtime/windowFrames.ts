/**
 * 先頭部の窓の枠とガラスを、外板の開口の縁から作る。
 *
 * 従来は枠の外縁を「4隅だけ外板の上、隅のあいだは3Dの直線」で作っていた。
 * 外板は曲面なので、上辺・下辺の途中で外板から最大97 mm奥へ沈み、外板の
 * 開口（格子へ量子化された階段）とも一致しなかった。運転台脇窓のガラスは
 * 3隅を外板の式の一部だけで置いていたため、頂点が開口より182 mm後ろへずれていた。
 *
 * ここでは外板（noseShell）が返す開口の縁の点をそのまま枠・縁取りの外縁に使う。
 * 外板と枠は同じ座標を共有するので、継ぎ目に隙間ができない。
 *
 * - 前面窓：枠は外縁（外板の開口の縁）から、ガラスの長方形の縁へ降りる帯。
 *   ガラスは従来どおり平面の長方形（VEH-NOSE-002）。外縁の各点は、正面投影の
 *   枠外形の辺の上の位置で、ガラスの長方形の同じ辺の同じ位置へ対応させる。
 * - 運転台脇窓：ガラスは平らな板（実物どおり）。開口の3隅を通る平面を外板の
 *   内側へ置き、そこから後退させる。縁取りは外板の開口の縁からガラスの縁へ降りる帯。
 *
 * 座標は外板と同じ車体ローカル（z は外板の値そのまま）。three.js に依存しない。
 */

export type Point3 = Readonly<{ x: number; y: number; z: number }>;
export type Point2 = Readonly<{ x: number; y: number }>;
export type MeshArrays = { positions: number[]; indices: number[] };

const sub = (a: Point3, b: Point3) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Point3, b: Point3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Point3, b: Point3) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const scale = (a: Point3, s: number) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const add = (a: Point3, b: Point3) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const normalize = (a: Point3) => scale(a, 1 / Math.hypot(a.x, a.y, a.z));
const lerp3 = (a: Point3, b: Point3, t: number) => add(a, scale(sub(b, a), t));

/** 正面投影の多角形の周上で、点に最も近い辺とその上の位置。 */
export function perimeterPosition(polygon: ReadonlyArray<Point2>, p: Point2) {
  let best = { edge: 0, t: 0, distance: Infinity };
  polygon.forEach((a, edge) => {
    const b = polygon[(edge + 1) % polygon.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    const distance = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
    if (distance < best.distance) best = { edge, t, distance };
  });
  return best;
}

/**
 * 輪を順に帯でつなぐ（各輪は同じ点数・同じ並び）。faceToward は見える側の
 * 目安の点：三角形の法線がそちらを向くように巻く。
 */
function loftRings(rings: ReadonlyArray<ReadonlyArray<Point3>>, faceToward: (p: Point3) => Point3): MeshArrays {
  const positions: number[] = [];
  const indices: number[] = [];
  const count = rings[0].length;
  rings.forEach((ring) => ring.forEach(({ x, y, z }) => positions.push(x, y, z)));
  const point = (index: number) => ({ x: positions[index * 3], y: positions[index * 3 + 1], z: positions[index * 3 + 2] });
  const push = (p: number, q: number, r: number) => {
    const a = point(p);
    const normal = cross(sub(point(q), a), sub(point(r), a));
    const centre = scale(add(add(a, point(q)), point(r)), 1 / 3);
    if (dot(normal, sub(faceToward(centre), centre)) >= 0) indices.push(p, q, r);
    else indices.push(p, r, q);
  };
  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let i = 0; i < count; i += 1) {
      const next = (i + 1) % count;
      const a = ring * count + i;
      const b = ring * count + next;
      const c = (ring + 1) * count + i;
      const d = (ring + 1) * count + next;
      push(a, b, c);
      push(b, d, c);
    }
  }
  return { positions, indices };
}

export type FrontSashInput = Readonly<{
  /** 外板の開口の縁（noseShell の holeLoops を座標にしたもの）。 */
  outerLoop: ReadonlyArray<Point3>;
  /** 外板の縁の限り（窓の面の上、外板と同じ座標。壁の線の少し外）。外板の縁を、窓の面に垂直に見てこの内へ寄せる。下の輪郭はどれも、これと同じ点数・同じ並び。 */
  outlineLoop: ReadonlyArray<Point3>;
  /** 窓の面の上の点から、direction の向きに外へ進んで外板の面に当たる点。 */
  skinPointAlong: (onPlane: Point3, direction: Point3) => Point3;
  /** 窓の面の上の輪郭（外板と同じ座標）：車外の壁の足元、戸のまわりの帯の内の縁、戸の板の外の縁、ガラスを留める縁の外、見えるガラスの縁。 */
  wallLoop: ReadonlyArray<Point3>;
  bandLoop: ReadonlyArray<Point3>;
  plateLoop: ReadonlyArray<Point3>;
  rubberLoop: ReadonlyArray<Point3>;
  sightLoop: ReadonlyArray<Point3>;
  /** 窓平面の外向き法線（外板と同じ座標）。 */
  planeNormal: Point3;
  /** 窓の面からガラスの外の面までの後退量。 */
  glassRecess: number;
  /** 戸の板の縁の厚さ。 */
  plateEdge: number;
}>;

/**
 * 前面窓の車外：外板の稜（細い丸み）→ 壁 → 戸のまわりの平らな帯 →（細い溝）→ 平らな戸の枠 →（ガラスを留める縁）→ 見えるガラスの縁。
 * 帯と戸の枠は同じ高さ。壁の向きは、縦の辺と上では窓の面に垂直、窓の下では水平（車体の前後の向きの棚）で、隅でなめらかに移る。
 * patch は継ぎ足した外板の面（外の輪は外板の開口の縁と同じ点で、隙間が無い）、paint は稜・壁・帯・戸の枠の塗りの面、gap は溝の底、rubber はガラスを留める縁。
 * 面が折れる所（壁の足元・溝の口・戸の縁）では輪の点を分け、面の向きを混ぜない。
 * paint・gap・rubber の輪は、どれも ringSize 点。patch は、外板の縁と途中の輪が外板の縁の点の数、内の輪が ringSize 点。
 * paint の輪：0 稜、1・2 丸みの途中、3 丸みの下の端、4 壁の足元、5 帯の外（4 と同じ点）、6 帯の内。
 */
export function buildFrontWindowSash(input: FrontSashInput): { paint: MeshArrays; patch: MeshArrays; gap: MeshArrays; rubber: MeshArrays; ringSize: number; ringFrom: number[] } {
  const { outerLoop, outlineLoop, skinPointAlong, wallLoop, bandLoop, plateLoop, rubberLoop, sightLoop, planeNormal, glassRecess, plateEdge } = input;
  const on = (loop: ReadonlyArray<Point3>, recess: number) => where.map(({ edge, t }) => add(lerp3(loop[edge], loop[(edge + 1) % loop.length], t), scale(planeNormal, -recess)));
  // 帯は輪の並び（外から内へ）で同じ向きに巻き、窓の外（planeNormal）を向くほうを表にする。向きは輪郭の回る向きから1回だけ決める：
  // 面ごとに目安の点で決めると、面が大きく回る所で、表と裏が入れ替わる三角形が出た。
  const ringTurn = outerLoop.reduce((sum, a, i) => sum + dot(cross(sub(a, outerLoop[0]), sub(outerLoop[(i + 1) % outerLoop.length], outerLoop[0])), planeNormal), 0);
  const loft = (rings: ReadonlyArray<ReadonlyArray<Point3>>): MeshArrays => {
    const positions: number[] = [];
    const indices: number[] = [];
    const count = rings[0].length;
    rings.forEach((ring) => ring.forEach(({ x, y, z }) => positions.push(x, y, z)));
    for (let ring = 0; ring < rings.length - 1; ring += 1) {
      for (let i = 0; i < count; i += 1) {
        const next = (i + 1) % count;
        const [a, b, c, d] = [ring * count + i, ring * count + next, (ring + 1) * count + i, (ring + 1) * count + next];
        if (ringTurn > 0) indices.push(a, b, c, b, d, c);
        else indices.push(a, c, b, b, c, d);
      }
    }
    return { positions, indices };
  };
  const planePoint = sightLoop[0];
  // 外板の縁を、壁の足元から lipM 外（outlineLoop）を壁の向きに外板へ写した線まで寄せる。外板の開口（形式図の外の輪郭）は、
  // 窓の下で戸の縁より約 4 cm 低いので、そこは外板の面を継ぎ足す。稜は、その点（skinEdge）から始める。
  const footOf = (p: Point3) => sub(p, scale(planeNormal, dot(sub(p, planePoint), planeNormal)));
  const outlineCount = outlineLoop.length;
  const outlineEdge = outlineLoop.map((a, i) => sub(outlineLoop[(i + 1) % outlineCount], a));
  const outlineLength = outlineEdge.map((e) => Math.hypot(e.x, e.y, e.z));
  // 窓の面の中の軸：axisV は面の中でいちばん上を向く向き、axisU はそれに直角（水平）。
  const axisV = normalize(sub({ x: 0, y: 1, z: 0 }, scale(planeNormal, planeNormal.y)));
  const axisU = cross(axisV, planeNormal);
  const flat = (p: Point3) => ({ x: dot(sub(p, planePoint), axisU), y: dot(sub(p, planePoint), axisV) });
  const outlineFlat = outlineLoop.map(flat);
  const insideOutline = (q: Point2) => outlineFlat.reduce((inside, a, i) => {
    const b = outlineFlat[(i + 1) % outlineFlat.length];
    return (a.y > q.y) !== (b.y > q.y) && q.x < a.x + ((q.y - a.y) / (b.y - a.y)) * (b.x - a.x) ? !inside : inside;
  }, false);
  const outlinePoint = ({ edge, t }: { edge: number; t: number }) => lerp3(outlineLoop[edge], outlineLoop[(edge + 1) % outlineCount], t);
  // 壁の向き：輪郭の外向きが下を向く分だけ、窓の面に垂直な向きから、水平（車体の前後の向き）へ倒す。
  const level = -planeNormal.y / axisV.y;
  const centreFlat = outlineFlat.reduce((sum, q) => ({ x: sum.x + q.x / outlineCount, y: sum.y + q.y / outlineCount }), { x: 0, y: 0 });
  const downOfEdge = outlineFlat.map((a, i) => {
    const b = outlineFlat[(i + 1) % outlineCount];
    const normal = { x: b.y - a.y, y: a.x - b.x };
    const side = Math.sign(normal.x * ((a.x + b.x) / 2 - centreFlat.x) + normal.y * ((a.y + b.y) / 2 - centreFlat.y));
    const outwardV = (side * normal.y) / Math.hypot(normal.x, normal.y);
    return Math.max(0, -outwardV);
  });
  const downOfVertex = downOfEdge.map((down, i) => (down + downOfEdge[(i + outlineCount - 1) % outlineCount]) / 2);
  const straightEdgeM = 0.05;
  const wallAxis = ({ edge, t }: { edge: number; t: number }) => {
    const next = (edge + 1) % outlineCount;
    // 長い辺では、隅から 3 cm の間だけで移す（辺の全長に薄く伸ばすと、縦の壁がわずかに傾いた）。
    const reach = Math.min(1, 0.03 / outlineLength[edge]);
    const [fromStart, fromEnd] = [Math.max(0, 1 - t / reach), Math.max(0, 1 - (1 - t) / reach)];
    const down = outlineLength[edge] > straightEdgeM
      ? downOfEdge[edge] + (downOfVertex[edge] - downOfEdge[edge]) * fromStart + (downOfVertex[next] - downOfEdge[edge]) * fromEnd
      : downOfVertex[edge] + (downOfVertex[next] - downOfVertex[edge]) * t;
    return add(planeNormal, scale(axisV, level * down));
  };
  // 戸の枠と帯の面：ガラスの外の面のすぐ外（重ねると色がちらつく）。
  const plateFace = glassRecess - 0.0015;
  const ridgeAt = (at: { edge: number; t: number }) => skinPointAlong(sub(outlinePoint(at), scale(planeNormal, plateFace)), wallAxis(at));
  const shellAt = outerLoop.map((p) => perimeterPosition(outlineFlat, flat(p)));
  const shellEdge = outerLoop.map((p, i) => (insideOutline(flat(p)) || shellAt[i].distance < 0.001 ? p : ridgeAt(shellAt[i])));
  // 輪（丸い縁・壁・戸の枠・ゴム）の点は、外板の縁の点を窓の面に垂直に見て、輪郭のいちばん近い所に置く：どの断面も、
  // 輪郭に直角に切った同じ形になる。前は、外板の開口の正面投影の上の位置（辺と、その上の割合）で輪へ写していた。
  // 外板の縁を継ぎ足しで動かした窓の下の隅では、縁の点は隅の丸みの中ほどに集まるのに、壁の点は縦の辺に残り、
  // 丸い縁の帯が隅でねじれて折れ、戸とのすき間の底がのぞいた（細い暗い切れ目）。縦の辺でも、帯が約 3.5 cm 斜めにずれていた。
  // 外板の縁の点は、隅の丸みの上でまばら（窓の下の隅の半分に4点）なので、輪には点を足す：隅では約 4 mm ごと、
  // まっすぐな辺では約 2 cm ごと。足した点も、継ぎ足した所では外板の面の上、そのほかは外板の縁の線の上に置く。
  const outlineStart = outlineLength.map((_, i) => outlineLength.slice(0, i).reduce((sum, v) => sum + v, 0));
  const outlineTotal = outlineStart[outlineCount - 1] + outlineLength[outlineCount - 1];
  const alongOutline = ({ edge, t }: { edge: number; t: number }) => outlineStart[edge] + t * outlineLength[edge];
  const atAlongOutline = (s: number) => {
    const wrapped = ((s % outlineTotal) + outlineTotal) % outlineTotal;
    let edge = outlineCount - 1;
    while (edge > 0 && outlineStart[edge] > wrapped) edge -= 1;
    return { edge, t: Math.min(1, (wrapped - outlineStart[edge]) / outlineLength[edge]) };
  };
  const shellWhere = shellAt;
  const where: Array<{ edge: number; t: number }> = [];
  const skinEdge: Point3[] = [];
  /** 輪の点が、外板の縁の何番目の点から始まる区間にあるか。 */
  const ringFrom: number[] = [];
  /** 外板の縁の i 番目の点に当たる、輪の点の番号。 */
  const ringStart: number[] = [];
  shellEdge.forEach((p, i) => {
    const next = (i + 1) % shellEdge.length;
    // 外板の縁の点が、前の輪の点とほぼ同じ所へ来たら（継ぎ足しで、隅の同じ点へ寄った点）、輪の点は1つにまとめる。
    // 同じ所に点を重ねると、長さの無い面ができて、面の向きがそこで乱れる（丸い縁に細い折れが見えた）。
    const last = skinEdge[skinEdge.length - 1];
    if (last && Math.hypot(last.x - p.x, last.y - p.y, last.z - p.z) < 0.0003) ringStart.push(skinEdge.length - 1);
    else {
      ringStart.push(skinEdge.length);
      skinEdge.push(p); where.push(shellWhere[i]); ringFrom.push(i);
    }
    let delta = alongOutline(shellWhere[next]) - alongOutline(shellWhere[i]);
    if (delta > outlineTotal / 2) delta -= outlineTotal;
    if (delta < -outlineTotal / 2) delta += outlineTotal;
    const span = sub(shellEdge[next], p);
    const onStraight = shellWhere[i].edge === shellWhere[next].edge && outlineLength[shellWhere[i].edge] > straightEdgeM;
    const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(delta), Math.hypot(span.x, span.y, span.z)) / (onStraight ? 0.02 : 0.004)));
    const [movedHere, movedNext] = [p !== outerLoop[i], shellEdge[next] !== outerLoop[next]];
    for (let k = 1; k < pieces; k += 1) {
      if (movedHere && movedNext) {
        const at = atAlongOutline(alongOutline(shellWhere[i]) + (delta * k) / pieces);
        skinEdge.push(ridgeAt(at)); where.push(at);
      } else {
        // 継ぎ足していない所は、外板の開口の縁の線の上。継ぎ足しが始まる区間（片方の端だけ動かした所）は、外板の面の上。
        const chord = lerp3(p, shellEdge[next], k / pieces);
        const q = movedHere || movedNext ? skinPointAlong(footOf(chord), planeNormal) : chord;
        skinEdge.push(q); where.push(perimeterPosition(outlineFlat, flat(q)));
      }
      ringFrom.push(i);
    }
  });
  // 壁の足元：帯の面の高さ。ただし外板の縁がそれより奥にある所（窓の上の隅など、外板が窓の面の裏へ回る所）は、外板の縁の 2 mm 奥。
  const wallOnPlane = on(wallLoop, 0);
  const sightOnPlane = on(sightLoop, 0);
  const wallFoot = wallOnPlane.map((p, i) => add(p, scale(planeNormal, Math.min(-plateFace, dot(sub(skinEdge[i], planePoint), planeNormal) - 0.002))));
  // 外板の縁が、壁の線より外にある所だけ丸める。窓の上は、外板のひさしが手前へ張り出していて、縁が壁の線の内に来る：
  // そこは、ひさしの下の面としてまっすぐ壁へつなぐ（丸めると面が折り返す）。
  // 丸みは稜の所だけ（2026-12-23 作者「曲面とのなす R はあまり無い、面取りは小さい」）。
  const shoulderOf = (p: Point3, i: number) => {
    const axis = wallAxis(where[i]);
    const d = sub(p, wallFoot[i]);
    const depth = dot(d, planeNormal);
    const inPlane = sub(d, scale(axis, depth));
    const out = dot(inPlane, normalize(sub(wallOnPlane[i], sightOnPlane[i])));
    const radius = Math.max(0, Math.min(out, depth, 0.012));
    // 外板の縁が壁の線の内にある所（窓の上のひさしの下など）は、縁から壁の線までの面を、縁の奥行きのままにせず、少し
    // 奥へ下げる（6 mm まで）。窓の上では外板が窓の面に平行なので、そのまま面内へ延ばすと外板の面と重なってちらついた。
    // 2 cm まで下げていた時は、内張りの穴の縁が 4 mm 手前に出て、ひさしの下に明るい点が見えた。
    const tuck = out < 0 ? Math.min(-out, 0.006) : 0;
    return { axis, inPlane, out, radius, shoulder: add(wallFoot[i], scale(axis, Math.max(0, depth - radius - tuck))) };
  };
  const lip = [30, 60].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return skinEdge.map((p, i) => {
      const { axis, inPlane, out, radius, shoulder } = shoulderOf(p, i);
      const t = Math.max(0, Math.min(1, out / 0.004));
      const round = t * t * (3 - 2 * t);
      const straight = add(shoulder, scale(sub(p, shoulder), 1 - degrees / 90));
      const rounded = add(add(shoulder, scale(inPlane, 1 - Math.sin(angle))), scale(axis, radius * Math.cos(angle)));
      return lerp3(straight, rounded, round);
    });
  });
  const wallShoulder = skinEdge.map((p, i) => shoulderOf(p, i).shoulder);
  const rubberFace = glassRecess - 0.003;
  const behind = glassRecess + plateEdge;
  // 継ぎ足した外板の面（patch）は、丸い縁・壁とは別に返す。外板と同じ塗り・同じ面の向きで描く物（呼ぶ側）：
  // 戸の枠の塗りの帯に入れると、継ぎ足した所だけ色と光り方が外板と違い、窓の下に明るい帯（「涙袋」）が出た。
  // 途中の輪も外板の面の上に置く。
  const patchMid = outerLoop.map((p, i) => (shellEdge[i] === p ? p : skinPointAlong(lerp3(footOf(p), footOf(shellEdge[i]), 0.5), planeNormal)));
  // 外板の縁と途中の輪は、外板の縁の点の数のまま。内の輪は点を足してあるので、途中の輪の点から扇に張る（T 字の頂点を作らない）。
  const patch = loft([outerLoop.slice(), patchMid]);
  {
    const shellCount = outerLoop.length;
    const ringOffset = patch.positions.length / 3;
    skinEdge.forEach(({ x, y, z }) => patch.positions.push(x, y, z));
    const at = (index: number) => ({ x: patch.positions[index * 3], y: patch.positions[index * 3 + 1], z: patch.positions[index * 3 + 2] });
    const fan: number[] = [];
    let facing = 0;
    const push = (a: number, b: number, c: number) => {
      fan.push(a, b, c);
      facing += dot(cross(sub(at(b), at(a)), sub(at(c), at(a))), planeNormal);
    };
    for (let i = 0; i < shellCount; i += 1) {
      const next = (i + 1) % shellCount;
      const end = next === 0 ? skinEdge.length : ringStart[next];
      for (let k = ringStart[i]; k < end; k += 1) push(shellCount + i, ringOffset + ((k + 1) % skinEdge.length), ringOffset + k);
      push(shellCount + i, shellCount + next, ringOffset + (end % skinEdge.length));
    }
    if (facing < 0) for (let i = 0; i < fan.length; i += 3) [fan[i + 1], fan[i + 2]] = [fan[i + 2], fan[i + 1]];
    patch.indices.push(...fan);
  }
  const paint: MeshArrays = { positions: [], indices: [] };
  const addPaint = (rings: ReadonlyArray<ReadonlyArray<Point3>>) => {
    const part = loft(rings);
    const offset = paint.positions.length / 3;
    part.positions.forEach((value) => paint.positions.push(value));
    part.indices.forEach((index) => paint.indices.push(index + offset));
  };
  addPaint([skinEdge, ...lip, wallShoulder, wallFoot]);
  addPaint([wallFoot, on(bandLoop, plateFace)]);
  addPaint([on(bandLoop, plateFace), on(bandLoop, behind)]);
  addPaint([on(plateLoop, behind), on(plateLoop, plateFace)]);
  addPaint([on(plateLoop, plateFace), on(rubberLoop, plateFace)]);
  const gap = loft([on(bandLoop, behind), on(plateLoop, behind)]);
  const rubber = loft([on(rubberLoop, plateFace), on(rubberLoop, rubberFace), on(sightLoop, rubberFace), on(sightLoop, glassRecess)]);
  return { paint, patch, gap, rubber, ringSize: skinEdge.length, ringFrom };
}

export type QuarterGlassInput = Readonly<{
  /** 外板の開口の縁（一周の順）。 */
  outerLoop: ReadonlyArray<Point3>;
  /** 平面を決める開口の3隅。 */
  corners: readonly [Point3, Point3, Point3];
  /** 車体の外側（x の符号）。 */
  side: -1 | 1;
  /** 平面から外板の内側へ下げる量と、ガラスの厚さ。 */
  recess: number;
  thickness: number;
}>;

/**
 * 運転台脇窓の平らなガラスと縁取り。平面は3隅を通る面を、開口の縁のどの点
 * よりも内側になるところまで下げ、さらに recess だけ下げる（外板は外へ凸なので、
 * 3隅を通る面は縁の途中では外板の内側にある）。ガラスの縁は開口の縁を平面へ
 * 法線方向に落とした点で、縁取りの帯がその間を埋める。
 */
export function buildQuarterGlass(input: QuarterGlassInput) {
  const { outerLoop, corners, side, recess, thickness } = input;
  let normal = normalize(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
  if (normal.x * side < 0) normal = scale(normal, -1);
  const origin = corners[0];
  const heightAbove = (p: Point3) => dot(sub(p, origin), normal);
  const lowest = Math.min(0, ...outerLoop.map(heightAbove));
  const planeOffset = lowest - recess;
  const project = (p: Point3, offset: number) => sub(p, scale(normal, heightAbove(p) - offset));
  const glassOuter = outerLoop.map((p) => project(p, planeOffset));
  const glassInner = outerLoop.map((p) => project(p, planeOffset - thickness));
  const centre = scale(outerLoop.reduce((sum, p) => add(sum, p), { x: 0, y: 0, z: 0 }), 1 / outerLoop.length);
  // 縁取り：外から見える面（窓の中心の外側を向く）。
  const reveal = loftRings([outerLoop, glassOuter], () => add(centre, scale(normal, 0.6)));

  // ガラス：外面・内面を中心から扇に張り、縁を側面で閉じる。
  const positions: number[] = [];
  const indices: number[] = [];
  const pushPoint = ({ x, y, z }: Point3) => { positions.push(x, y, z); return positions.length / 3 - 1; };
  const outerCentre = pushPoint(project(centre, planeOffset));
  const innerCentre = pushPoint(project(centre, planeOffset - thickness));
  const outerIndex = glassOuter.map(pushPoint);
  const innerIndex = glassInner.map(pushPoint);
  const point = (index: number) => ({ x: positions[index * 3], y: positions[index * 3 + 1], z: positions[index * 3 + 2] });
  const pushFacing = (p: number, q: number, r: number, toward: Point3) => {
    const n = cross(sub(point(q), point(p)), sub(point(r), point(p)));
    if (dot(n, toward) >= 0) indices.push(p, q, r);
    else indices.push(p, r, q);
  };
  const count = outerLoop.length;
  for (let i = 0; i < count; i += 1) {
    const next = (i + 1) % count;
    pushFacing(outerCentre, outerIndex[i], outerIndex[next], normal);
    pushFacing(innerCentre, innerIndex[next], innerIndex[i], scale(normal, -1));
    const edgeMid = scale(add(glassOuter[i], glassOuter[next]), 0.5);
    const outward = sub(edgeMid, project(centre, planeOffset));
    pushFacing(outerIndex[i], innerIndex[i], outerIndex[next], outward);
    pushFacing(outerIndex[next], innerIndex[i], innerIndex[next], outward);
  }
  return { glass: { positions, indices }, reveal, planeNormal: normal, planeOffset };
}

export type QuarterInnerFrameSection = Readonly<{
  lipM: number;
  lipProudM: number;
  glassCornerRadiusM: number;
  flareM: number;
  rimWidthM: number;
  rimProudM: number;
  rimInnerCornerRadiusM: number;
  rimOuterCornerRadiusM: number;
  beadRadiusM: number;
}>;

/**
 * 運転台脇窓の車内側の枠（cab.sideWindowFrame）。ガラスの車内側の面の縁にかぶせる縁から、開口の小口を
 * 覆って内張りの面まで出る見込みと、内張りの面から一段立つ丸い縁（ガラスに平行な平らな面）。外板の塗り（緑）の
 * 小口が車内から見えない。
 *
 * 輪は、窓の3隅を通る面の上で、三角形を辺ごとに外へずらして角を輪ごとの R で丸めた形。ガラスの側の輪は
 * ガラスの面へ、壁の側の輪は内張りの面（wall の点の近くを通る面）へ、面の法線に沿って落とす。内張りの面は、
 * その点のまわりの wall の点に重みを付けて当てた平面で読む（内張りは角の柱へ向かって曲がる）。
 */
export function buildQuarterInnerFrame(input: Readonly<{
  /** 外板の開口の3隅（前の足・頂点・後ろの足）。 */
  corners: readonly [Point3, Point3, Point3];
  /** ガラスの面の外向きの法線と、3隅を通る面からガラスの車内側の面までの距離（外向きが正）。 */
  planeNormal: Point3;
  glassInnerOffset: number;
  /** 窓のまわりの内張りの点。 */
  wall: ReadonlyArray<Point3>;
  section: QuarterInnerFrameSection;
}>): MeshArrays {
  const { corners, planeNormal: n, glassInnerOffset, wall, section } = input;
  const origin = scale(add(add(corners[0], corners[1]), corners[2]), 1 / 3);
  const e1 = normalize(sub(sub(corners[2], corners[0]), scale(n, dot(sub(corners[2], corners[0]), n))));
  const e2 = cross(n, e1);
  const flat = (p: Point3) => {
    const d = sub(p, origin);
    return { u: dot(d, e1), v: dot(d, e2), h: dot(d, n) };
  };
  let triangle = corners.map(flat);
  const area = triangle.reduce((sum, a, i) => {
    const b = triangle[(i + 1) % 3];
    return sum + a.u * b.v - b.u * a.v;
  }, 0);
  if (area < 0) triangle = [triangle[0], triangle[2], triangle[1]];
  const wallFlat = wall.map(flat);
  /** 内張りの面の高さ（3隅を通る面から、外向きが正）。 */
  const wallHeightAt = (u: number, v: number) => {
    const sigma = 0.05;
    let [sw, su, sv, suu, suv, svv, sh, suh, svh] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (const p of wallFlat) {
      const [du, dv] = [p.u - u, p.v - v];
      const w = Math.exp(-(du * du + dv * dv) / (2 * sigma * sigma));
      if (w < 1e-6) continue;
      sw += w; su += w * du; sv += w * dv; suu += w * du * du; suv += w * du * dv; svv += w * dv * dv;
      sh += w * p.h; suh += w * du * p.h; svh += w * dv * p.h;
    }
    // 重み付きの平面 h = a + b·du + c·dv の a（正規方程式を Cramer で解く）。
    const det = sw * (suu * svv - suv * suv) - su * (su * svv - suv * sv) + sv * (su * suv - suu * sv);
    if (Math.abs(det) < 1e-18) return sw > 0 ? sh / sw : 0;
    return (sh * (suu * svv - suv * suv) - su * (suh * svv - suv * svh) + sv * (suh * suv - suu * svh)) / det;
  };
  const arcSegments = 8;
  const edgeSegments = 10;
  /** 三角形を offset だけ外へずらし、角を radius で丸めた輪。 */
  const ringAt = (offset: number, radius: number) => {
    const normals = triangle.map((a, i) => {
      const b = triangle[(i + 1) % 3];
      const length = Math.hypot(b.u - a.u, b.v - a.v);
      return { u: (b.v - a.v) / length, v: -(b.u - a.u) / length };
    });
    // 角を丸める前の形（辺を offset − radius だけずらした三角形）の頂点。
    const shift = offset - radius;
    const centres = triangle.map((a, i) => {
      const [before, after] = [normals[(i + 2) % 3], normals[i]];
      const cosine = before.u * after.u + before.v * after.v;
      return { u: a.u + (shift * (before.u + after.u)) / (1 + cosine), v: a.v + (shift * (before.v + after.v)) / (1 + cosine) };
    });
    const points: Array<{ u: number; v: number }> = [];
    centres.forEach((centre, i) => {
      const [before, after] = [normals[(i + 2) % 3], normals[i]];
      const from = Math.atan2(before.v, before.u);
      let sweep = Math.atan2(after.v, after.u) - from;
      while (sweep < 0) sweep += Math.PI * 2;
      for (let k = 0; k <= arcSegments; k += 1) {
        const angle = from + (sweep * k) / arcSegments;
        points.push({ u: centre.u + radius * Math.cos(angle), v: centre.v + radius * Math.sin(angle) });
      }
      const next = centres[(i + 1) % 3];
      for (let k = 1; k < edgeSegments; k += 1) {
        const t = k / edgeSegments;
        points.push({ u: centre.u + (next.u - centre.u) * t + radius * after.u, v: centre.v + (next.v - centre.v) * t + radius * after.v });
      }
    });
    return points;
  };
  const lift = (p: { u: number; v: number }, h: number) => add(add(add(origin, scale(e1, p.u)), scale(e2, p.v)), scale(n, h));
  const onGlass = (offset: number, radius: number, proud: number) => ringAt(offset, radius).map((p) => lift(p, glassInnerOffset - proud));
  const { lipM, lipProudM, glassCornerRadiusM, flareM, rimWidthM, rimProudM, rimInnerCornerRadiusM, rimOuterCornerRadiusM, beadRadiusM: bead } = section;
  const rimOuter = flareM + rimWidthM;
  // 縁は、ガラスと同じく1枚の平らな面（ガラスに平行）。高さは、縁の外の線の上で内張りがいちばん車内へ出た所から
  // rimProudM 立つ所。内張りは角の柱へ向かって曲がる（縁の外の線の上で約 2.6 cm）ので、縁を内張りに沿わせると、
  // 縁の線が曲がって見えた（作者が撮った保存車の写真7 では、脇窓の枠の前の辺はまっすぐ）。内張りが外へ逃げる所では、縁の
  // 外の小口が見える。
  // 内張りのならした面（wallHeightAt）だけで決めると、実際の内張りの頂点はところどころそれより車内へ出ていて、縁の外の
  // 半分を隠し、縁がとがって途切れて見えた（2026-11-13 セルフレビュー）。縁の外の線より少し外までの内張りの頂点も見て、
  // 縁は必ず内張りより手前（見切り：枠が手前、内張りが裏）。
  const edgeNormals = triangle.map((a, i) => {
    const b = triangle[(i + 1) % 3];
    const length = Math.hypot(b.u - a.u, b.v - a.v);
    return { a, u: (b.v - a.v) / length, v: -(b.u - a.u) / length };
  });
  const outsideBy = (p: { u: number; v: number }) => Math.max(...edgeNormals.map((e) => (p.u - e.a.u) * e.u + (p.v - e.a.v) * e.v));
  const wallUnderRim = wallFlat.filter((p) => outsideBy(p) <= rimOuter + 0.02).map((p) => p.h);
  const rimPlane = Math.min(...ringAt(rimOuter, rimOuterCornerRadiusM).map((p) => wallHeightAt(p.u, p.v)), ...wallUnderRim);
  const onWall = (offset: number, radius: number, proud: number) => ringAt(offset, radius).map((p) => lift(p, rimPlane - proud));
  const intoWall = (offset: number, radius: number, depth: number) => ringAt(offset, radius).map((p) => lift(p, wallHeightAt(p.u, p.v) + depth));
  const rings = [
    onGlass(-lipM, glassCornerRadiusM, 0.0005),
    onGlass(-lipM, glassCornerRadiusM, lipProudM),
    onWall(flareM, rimInnerCornerRadiusM, rimProudM - bead),
    ...[30, 60, 90].map((degrees) => {
      const angle = (degrees * Math.PI) / 180;
      return onWall(flareM + bead * (1 - Math.cos(angle)), rimInnerCornerRadiusM + bead * (1 - Math.cos(angle)), rimProudM - bead * (1 - Math.sin(angle)));
    }),
    ...[0, 30, 60, 90].map((degrees) => {
      const angle = (degrees * Math.PI) / 180;
      return onWall(rimOuter - bead * (1 - Math.sin(angle)), rimOuterCornerRadiusM - bead * (1 - Math.sin(angle)), rimProudM - bead * (1 - Math.cos(angle)));
    }),
    // 縁の外は内張りの面の裏まで入れる。
    intoWall(rimOuter, rimOuterCornerRadiusM, 0.012),
  ];
  return loftRings(rings, (centre) => sub(centre, n));
}
