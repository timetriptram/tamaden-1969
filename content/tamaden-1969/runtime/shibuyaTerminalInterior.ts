import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { STATION_TRACK_FLOOR_DROP_M } from "./directFixationTrack.ts";
import { receiveShadowOnly } from "./shadowReceiverOnly.ts";

/**
 * 玉電渋谷駅の建物の中：ホーム、門形の骨組み、天井の灯、改札、コンコースの床。
 *
 * 寸法と、読んだ写真・図は `data/world/shibuya-terminal-rec2.json` の `terminalEnvelope.interior` にある。
 * 座標はホールの局所（+z が route の向き、x が横で北が負、y は線形の高さから）。
 *
 * 描く回数を増やさないため、動かない物は面ごとの色を頂点に持たせて1つのメッシュにまとめる。
 */
/** 蛍光灯の器具。断面は、灯の芯を結ぶ線の中点を原点にした [横, 高さ]。 */
export interface LampFixtureDatum {
  tubeLengthM: number; tubeRadiusM: number; tubeHalfSpacingM: number; reflectorLengthM: number;
  /** 笠の下の面の、中心から外の縁まで。 */
  underside: ReadonlyArray<readonly number[]>;
  sheetM: number; casing: { baseHalfM: number; topHalfM: number; topM: number };
}

export interface TerminalInteriorDatum {
  frames: {
    /** 外壁の口の柱（南北で位置が違う）と、その梁の幅。 */
    mouth: { northRouteM: number; southRouteM: number; beamWidthM: number; haunchM: number };
    columnRouteM: readonly number[]; columnLateralM: number; columnWidthM: number; cornerM: number;
    finishTopAboveRailM: number; finishProudM: number; skirtingM: number;
    soffitAboveRailM: number; ceilingAboveRailM: number; haunchM: number; outerHaunchRunM: number; beamWidthM: number;
    rowBeam: { raiseM: number; haunchM: number }; trackBeam: { raiseM: number; widthM: number };
  };
  lampFixture: LampFixtureDatum;
  lamps: { aboveRailM: number; concourseLateralM: readonly number[]; platformLateralM: number };
  /** 板の幅は、北と南の線路で違う。 */
  wireBoards: { fromRouteM: number; toRouteM: number; northWidthM: number; southWidthM: number; undersideAboveRailM: number };
  gates: {
    lengthM: number; widthM: number; heightM: number; cornerExponent: number; rimWidthM: number; rimThicknessM: number;
    bandInsetM: number; notchM: number; ledgeDropM: number; ledgeThicknessM: number; ringAtM: number; ringThicknessM: number; skirtingM: number;
    rows: ReadonlyArray<{ routeM: number; centerLateralM: number; pitchM: number; count: number }>;
  };
  messageBoard: { fromRouteM: number; toRouteM: number; lateralM: number; topM: number; boardHeightM: number };
  railings: ReadonlyArray<ReadonlyArray<readonly number[]>>;
  fareAdjustment: { routeM: number; lateralM: number; lengthM: number; depthM: number };
  clock: { routeM: number; lateralM: number; diameterM: number; dropM: number };
  checker: { fromRouteM: number; tileM: number; cornerLateralM: number };
  platformSlab: { thicknessM: number; overhangM: number };
  warningStrip: { insetM: number; widthM: number; pitchM: number };
}

export interface TerminalInteriorLayout {
  zAt: (routeM: number) => number;
  hallHalfWidthM: number;
  /** 線形の高さから、レール面・ホームの上面・ホールの天井（外壁の口の上端）まで。 */
  railTopM: number;
  platformTopM: number;
  hallCeilingM: number;
  bufferStopM: number;
  concourseEndM: number;
  trackOffsetsM: readonly number[];
  platforms: ReadonlyArray<{ id: string; centerLateralM: number; widthM: number; fromRouteM: number; endRouteM: number }>;
  datum: TerminalInteriorDatum;
}

const PLASTER = 0xc6c4b9;
const CONCRETE = 0x98958b;
const CEILING = 0x858279;
const TROUGH = 0x23211f;

const scratch = new THREE.Color();
/** 面の色を頂点に入れる。 */
export function tint(geometry: THREE.BufferGeometry, hex: number, shade?: (x: number, y: number, z: number) => number) {
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  scratch.setHex(hex);
  for (let i = 0; i < position.count; i += 1) {
    const k = shade ? shade(position.getX(i), position.getY(i), position.getZ(i)) : 1;
    colors.set([scratch.r * k, scratch.g * k, scratch.b * k], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry.index ? geometry.toNonIndexed() : geometry;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
/** 正面の形（横, 高さ）を、線路の向きに厚み `depth` で押し出す。 */
export const slab = (points: ReadonlyArray<readonly [number, number]>, depth: number, z: number): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), { depth, bevelEnabled: false }).translate(0, 0, z - depth / 2);
/** 平らな形（横, 線路の向き）を、高さ y0〜y1 に立てる。 */
const prism = (points: ReadonlyArray<readonly [number, number]>, y0: number, y1: number): THREE.BufferGeometry =>
  new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: y1 - y0, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0);

/** 角をわずかに落とした、正方形の柱の1段。 */
function shaft(widthM: number, cornerM: number, x: number, z: number, y0: number, y1: number) {
  const h = widthM / 2;
  const c = h - cornerM;
  return prism(([[h, -c], [h, c], [c, h], [-c, h], [-h, c], [-h, -c], [-c, -h], [c, -h]] as const).map(([dx, dz]) => [x + dx, z + dz] as const), y0, y1);
}

/** 梁の1間ぶんの正面の形。`ends` は、両端の斜めの隅の [横の長さ, 高さ]（無ければ null）。 */
function haunchedBeam(x0: number, x1: number, soffit: number, top: number, ends: readonly [readonly [number, number] | null, readonly [number, number] | null]): Array<readonly [number, number]> {
  const [a, b] = ends;
  return [
    [x0, top], ...(a ? [[x0, soffit - a[1]], [x0 + a[0], soffit]] as const : [[x0, soffit]] as const),
    ...(b ? [[x1 - b[0], soffit], [x1, soffit - b[1]]] as const : [[x1, soffit]] as const), [x1, top],
  ];
}

/** 市松の床。1枚に 2×2 の升を描き、くり返す。 */
function checkerTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  for (const [x, y, fill] of [[0, 0, "rgb(104,101,95)"], [64, 64, "rgb(104,101,95)"], [64, 0, "rgb(186,182,170)"], [0, 64, "rgb(186,182,170)"]] as const) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** ホームの縁の、筋を刻んだ板。1枚に筋を5本、線路の向きにくり返す。 */
function warningStripTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgb(168,164,152)";
  ctx.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 5; i += 1) {
    ctx.fillStyle = "rgb(122,118,108)";
    ctx.fillRect(6 + i * 12, 5, 4, 52);
    ctx.fillStyle = "rgb(190,186,174)";
    ctx.fillRect(4 + i * 12, 5, 2, 52);
  }
  ctx.fillStyle = "rgb(136,132,122)";
  ctx.fillRect(0, 62, 64, 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** 上を向いた1枚。UV は、横が0〜`u`、線路の向きが0〜`v`。 */
function floorSheet(x0: number, x1: number, z0: number, z1: number, y: number, u: number, v: number) {
  const g = new THREE.PlaneGeometry(Math.abs(x1 - x0), Math.abs(z1 - z0)).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const uv = g.getAttribute("uv");
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  return g;
}

/**
 * 白い笠に管が2本の蛍光灯。長手は線路の向き、`y` は管の芯の高さ。
 * 笠は、外へ上がる両翼の間に下向きの山が通り、管は山の両わきの谷に入る。背に細い箱が載る。
 */
export function lampFixture(datum: LampFixtureDatum, x: number, y: number, z: number): { housing: THREE.BufferGeometry[]; tubes: THREE.BufferGeometry[] } {
  const { tubeLengthM, tubeRadiusM, tubeHalfSpacingM, reflectorLengthM, underside, sheetM, casing } = datum;
  const [rimX, rimY] = underside[underside.length - 1];
  const [wingX, wingY] = underside[underside.length - 2];
  // 箱の根元は、翼の上の面の上に載る。
  const wingTop = (at: number) => wingY + ((at - wingX) * (rimY - wingY)) / (rimX - wingX) + sheetM;
  const right = [...underside, [rimX, rimY + sheetM], [casing.baseHalfM, wingTop(casing.baseHalfM)], [casing.topHalfM, casing.topM]];
  const left = right.slice(1).reverse().map(([px, py]) => [-px, py]);
  const housing = [slab([...right, ...left].map(([px, py]) => [x + px, y + py] as const), reflectorLengthM, z)];
  const tubes: THREE.BufferGeometry[] = [];
  const holderM = 0.024;
  for (const side of [-1, 1]) {
    const tx = x + side * tubeHalfSpacingM;
    tubes.push(new THREE.CylinderGeometry(tubeRadiusM, tubeRadiusM, tubeLengthM, 10, 1, true).rotateX(Math.PI / 2).translate(tx, y, z));
    // 管の両端の受け。笠の裏から下がり、管の端をふさぐ。
    for (const end of [-1, 1]) {
      const zz = z + end * (tubeLengthM / 2 + holderM / 2);
      housing.push(new THREE.CylinderGeometry(tubeRadiusM + 0.005, tubeRadiusM + 0.005, holderM, 12).rotateX(Math.PI / 2).translate(tx, y, zz));
      housing.push(box(0.03, wingTop(tubeHalfSpacingM) - sheetM / 2, holderM, tx, (wingTop(tubeHalfSpacingM) - sheetM / 2) / 2 + y, zz));
    }
  }
  return { housing, tubes };
}

/**
 * 改札の台。平面は角ばった長円（超楕円）で、断面を1本の輪郭に沿わせて作る。上から、平らな金属の縁、奥へ深く入った暗い帯、
 * 細い輪、まっすぐ立つ金属の胴、暗い裾。胴・輪・縁の外の面はほぼそろう。南（+x）の長い辺の真ん中だけ縁が切れ、低い棚になる。
 */
function ticketBooth(gates: TerminalInteriorDatum["gates"]) {
  const { lengthM, widthM, heightM, cornerExponent: e, rimWidthM, rimThicknessM, bandInsetM, notchM, ledgeDropM, ledgeThicknessM, ringAtM, ringThicknessM, skirtingM } = gates;
  const [a, b] = [widthM / 2, lengthM / 2];
  type OutlinePoint = { x: number; z: number; nx: number; nz: number };
  const pointAt = (x: number, z: number): OutlinePoint => {
    const gx = (Math.sign(x) * Math.abs(x / a) ** (e - 1)) / a;
    const gz = (Math.sign(z) * Math.abs(z / b) ** (e - 1)) / b;
    const g = Math.hypot(gx, gz);
    return { x, z, nx: gx / g, nz: gz / g };
  };
  // 輪郭を細かく引いてから 52 辺に割り直す。辺は、曲がりの強い端ほど短くする（丸い端が角ばらない）。切れ目の両端は、必ず点にする。
  const fine = Array.from({ length: 1440 }, (_, i) => {
    const t = (i / 1440) * Math.PI * 2;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    return [a * Math.sign(c) * Math.abs(c) ** (2 / e), b * Math.sign(s) * Math.abs(s) ** (2 / e)] as const;
  });
  const smooth = fine.map(([x, z]) => pointAt(x, z));
  const weights = smooth.map((p, i) => {
    const q = smooth[(i + 1439) % 1440];
    return Math.hypot(p.x - q.x, p.z - q.z) + 0.35 * Math.acos(Math.min(1, p.nx * q.nx + p.nz * q.nz));
  });
  const SIDES = 52;
  const step = weights.reduce((sum, w) => sum + w, 0) / SIDES;
  const outline: OutlinePoint[] = [];
  let run = 0;
  smooth.forEach((p, i) => {
    run += i ? weights[i] : 0;
    if (run >= outline.length * step && outline.length < SIDES) outline.push(p);
  });
  const half = notchM / 2;
  const notchX = a * (1 - (half / b) ** e) ** (1 / e);
  const ring = [...outline.filter((p) => !(p.x > 0 && Math.abs(Math.abs(p.z) - half) < step * 0.3)), pointAt(notchX, half), pointAt(notchX, -half)]
    .sort((p, q) => Math.atan2(p.z, p.x) - Math.atan2(q.z, q.x));
  const inNotch = (p: OutlinePoint, q: OutlinePoint) => p.x > 0 && q.x > 0 && Math.abs((p.z + q.z) / 2) < half;

  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const triangle = (v: ReadonlyArray<readonly [number, number, number]>, n: ReadonlyArray<readonly [number, number, number]>, rgb: readonly [number, number, number]) => {
    const [p, q, r] = v;
    const cross = [(q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]), (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]), (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])];
    const order = cross[0] * n[0][0] + cross[1] * n[0][1] + cross[2] * n[0][2] >= 0 ? [0, 1, 2] : [0, 2, 1];
    for (const i of order) { position.push(...v[i]); normal.push(...n[i]); color.push(...rgb); }
  };
  // 縦に継いだ磨いた板：板ごとにわずかに明るさが違う（写真の縦の筋）。
  const panel = (i: number) => 0.9 + 0.1 * Math.cos(i * 1.9) + 0.05 * Math.cos(i * 0.7);
  /** 断面（内への寄り, 高さ）を輪郭に沿わせる。外を上へ、上を内へ、内を下へ、の順に並べる。 */
  const sweep = (profile: ReadonlyArray<readonly [number, number]>, hex: number, where: "all" | "rim" | "notch" = "all", panelled = false) => {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      if (where !== "all" && inNotch(p, q) !== (where === "notch")) return;
      scratch.setHex(hex);
      const k = panelled ? panel(i >> 1) : 1;
      const rgb = [scratch.r * k, scratch.g * k, scratch.b * k] as const;
      for (let j = 0; j + 1 < profile.length; j += 1) {
        const [[d0, y0], [d1, y1]] = [profile[j], profile[j + 1]];
        const l = Math.hypot(d1 - d0, y1 - y0);
        const [out, up] = [(y1 - y0) / l, (d1 - d0) / l];
        const at = (o: OutlinePoint, d: number, y: number) => [o.x - o.nx * d, y, o.z - o.nz * d] as const;
        const facing = (o: OutlinePoint) => [o.nx * out, up, o.nz * out] as const;
        triangle([at(p, d0, y0), at(q, d0, y0), at(q, d1, y1)], [facing(p), facing(q), facing(q)], rgb);
        triangle([at(p, d0, y0), at(q, d1, y1), at(p, d1, y1)], [facing(p), facing(q), facing(p)], rgb);
      }
    });
  };
  const BRIGHT = 0xd0d0ca;
  const DARK = 0x3b3a37;
  const under = heightM - rimThicknessM;
  const ledge = heightM - ledgeDropM;
  const ledgeUnder = ledge - ledgeThicknessM;
  const ringTop = ringAtM + ringThicknessM;
  // 帯の壁。縁の内がわとは、縁の下の薄い板でつなぐ。
  const [bandAt, bandInner] = [bandInsetM, bandInsetM + 0.015];
  const lid = under + 0.008;
  sweep([[0, 0], [0, skirtingM]], DARK);
  sweep([[0, skirtingM], [0.005, ringAtM]], 0xb2b2ac, "all", true);
  sweep([[0.005, ringAtM], [0, ringAtM], [0, ringTop], [bandAt, ringTop]], BRIGHT);
  sweep([[bandAt, ringTop], [bandAt, ledgeUnder]], DARK);
  sweep([[bandAt, ledgeUnder], [bandAt, under], [rimWidthM, under]], DARK, "rim");
  sweep([[rimWidthM, under], [0, under], [0, heightM], [rimWidthM, heightM], [rimWidthM, under]], BRIGHT, "rim");
  sweep([[rimWidthM, lid], [bandInner, lid], [bandInner, ledgeUnder]], DARK, "rim");
  sweep([[bandInner, ledgeUnder], [0, ledgeUnder], [0, ledge], [bandInner, ledge], [bandInner, ledgeUnder]], BRIGHT, "notch");
  sweep([[bandInner, ledgeUnder], [bandInner, 0.02]], DARK);
  // 切れ目の両わきは、縁・帯・棚の切り口でふさぐ。
  scratch.setHex(BRIGHT);
  const cut = [scratch.r, scratch.g, scratch.b] as const;
  for (const side of [1, -1]) {
    const p = pointAt(notchX, side * half);
    const inward = [0, 0, -side] as const;
    const outward = [0, 0, side] as const;
    for (const [d0, d1, y0, y1, n] of [
      [0, rimWidthM, under, heightM, inward], [rimWidthM, bandInner, under, lid, inward], [bandAt, bandInner, ledge, under, inward], [0, bandInner, ledgeUnder, ledge, outward],
    ] as const) {
      const at = (d: number, y: number) => [p.x - p.nx * d, y, p.z - p.nz * d] as const;
      triangle([at(d0, y0), at(d1, y0), at(d1, y1)], [n, n, n], cut);
      triangle([at(d0, y0), at(d1, y1), at(d0, y1)], [n, n, n], cut);
    }
  }
  const booth = new THREE.BufferGeometry();
  booth.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  booth.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  booth.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  return booth;
}

/** 改札の台の中心。組ごとに、同じ間隔のまっすぐな1列。 */
export const gatePositions = ({ rows }: Pick<TerminalInteriorDatum["gates"], "rows">) =>
  rows.flatMap(({ routeM, centerLateralM, pitchM, count }) => Array.from({ length: count }, (_, i) => ({ routeM, lateralM: centerLateralM + (i - (count - 1) / 2) * pitchM })));

export function createTerminalInterior(parent: THREE.Object3D, layout: TerminalInteriorLayout) {
  const { datum, zAt: z, railTopM, platformTopM: deck, hallHalfWidthM: half } = layout;
  const add = (parts: THREE.BufferGeometry[], material: THREE.Material, name: string, sheet = false) => {
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, material);
    parts.forEach((part) => part.dispose());
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (sheet) receiveShadowOnly(mesh); // 床に敷いた1枚は、下に影を落とす先が無い。
    parent.add(mesh);
    return mesh;
  };
  const solid: THREE.BufferGeometry[] = [];
  const put = (geometry: THREE.BufferGeometry, hex: number) => { solid.push(tint(geometry, hex)); };

  // ---- 門形の骨組み：柱、横の梁と 45°の隅、柱の列に沿う梁、線路の真上の2本、天井の板。
  const { frames } = datum;
  const { mouth, columnLateralM: row, columnWidthM: width, cornerM, columnRouteM } = frames;
  const soffit = railTopM + frames.soffitAboveRailM;
  const ceiling = railTopM + frames.ceilingAboveRailM;
  const upperWidth = width - frames.finishProudM * 2;
  const inner = row - upperWidth / 2;
  const outer = row + upperWidth / 2;
  const column = (x: number, zz: number, top: number) => {
    const finish = railTopM + frames.finishTopAboveRailM;
    solid.push(tint(shaft(width, cornerM, x, zz, deck, deck + frames.skirtingM), 0x8b887e));
    solid.push(tint(shaft(width, cornerM, x, zz, deck + frames.skirtingM, finish), 0xb1aea3));
    solid.push(tint(shaft(upperWidth, cornerM, x, zz, finish, top), PLASTER));
  };
  /** 横の1列ぶんの梁。`skew` は、横へ 1 m 進むときの線路の向きのずれ。 */
  const crossBeams = (zAtCentre: number, beamWidth: number, top: number, skew: number, haunch: number, overColumns = false) => {
    const square = [haunch, haunch] as const;
    const outside = [frames.outerHaunchRunM, haunch] as const;
    const foot = soffit - haunch;
    // 口の門形は梁が柱とほぼ同じ幅なので、柱の頭から上を1枚の壁にする。中は柱が天井まで通り、梁は柱の間に入る。
    const profiles: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = overColumns
      ? [[[-half, top], [-half, soffit], [-outer - outside[0], soffit], [-outer, foot], [-inner, foot], [-inner + haunch, soffit],
        [inner - haunch, soffit], [inner, foot], [outer, foot], [outer + outside[0], soffit], [half, soffit], [half, top]]]
      : [
        haunchedBeam(-inner, inner, soffit, top, [square, square]),
        haunchedBeam(-half, -outer, soffit, top, [null, outside]),
        haunchedBeam(outer, half, soffit, top, [outside, null]),
      ];
    for (const profile of profiles) {
      const beam = slab(profile, beamWidth, 0);
      const position = beam.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) position.setZ(i, position.getZ(i) + zAtCentre + skew * position.getX(i));
      beam.computeVertexNormals();
      put(beam, CONCRETE);
    }
  };
  const mouthZ = [z(mouth.northRouteM), z(mouth.southRouteM)] as const;
  const mouthSkew = (mouthZ[1] - mouthZ[0]) / (row * 2);
  const mouthAt = (x: number) => (mouthZ[0] + mouthZ[1]) / 2 + mouthSkew * x;
  // 口の1つだけは、外壁の口の上端まで梁でふさぐ。
  for (const side of [-1, 1]) column(side * row, mouthAt(side * row), soffit - mouth.haunchM);
  crossBeams(mouthAt(0), mouth.beamWidthM, layout.hallCeilingM, mouthSkew, mouth.haunchM, true);
  for (const m of columnRouteM) {
    for (const side of [-1, 1]) column(side * row, z(m), ceiling);
    crossBeams(z(m), frames.beamWidthM, ceiling, 0, frames.haunchM);
  }
  const eastM = layout.concourseEndM;
  const west = Math.sign(z(1) - z(0));
  /** 線路の向きの梁を、z の `a`（西）から `b`（東）まで渡す。 */
  const alongBeam = (x: number, a: number, b: number, underside: number, beamWidth: number, ends: Parameters<typeof haunchedBeam>[4]) =>
    put(slab(haunchedBeam(Math.min(a, b), Math.max(a, b), underside, ceiling, ends), beamWidth, 0).rotateY(-Math.PI / 2).translate(x, 0, 0), CONCRETE);
  for (let i = 0; i <= columnRouteM.length; i += 1) {
    const to = i < columnRouteM.length ? z(columnRouteM[i]) : z(eastM);
    const from = (x: number) => (i ? z(columnRouteM[i - 1]) : mouthAt(x));
    const last = i === columnRouteM.length;
    const corner = [frames.rowBeam.haunchM, frames.rowBeam.haunchM] as const;
    // 東の端は壁に当てるだけなので、斜めは柱の側だけ。
    const ends = [last && west > 0 ? null : corner, last && west < 0 ? null : corner] as const;
    for (const side of [-1, 1]) {
      const x = side * row;
      alongBeam(x, from(x) - (west * upperWidth) / 2, to + (last ? 0 : (west * upperWidth) / 2), soffit + frames.rowBeam.raiseM, frames.beamWidthM, ends);
    }
    for (const track of layout.trackOffsetsM) {
      const gap = (i ? frames.beamWidthM : mouth.beamWidthM) / 2;
      alongBeam(track, from(track) - west * gap, to + (last ? 0 : (west * frames.beamWidthM) / 2), soffit + frames.trackBeam.raiseM, frames.trackBeam.widthM, [null, null]);
    }
  }
  {
    // 天井の西の端は、外壁に沿って斜め。
    const edge = (x: number) => mouthAt(x);
    put(prism([[-half, z(eastM)], [half, z(eastM)], [half, edge(half)], [-half, edge(-half)]], ceiling, ceiling + 0.06), CEILING);
  }

  // ---- 架線の上に、線路に沿って吊った黒い板。両わきに低い立ち上がり。
  {
    const { fromRouteM, toRouteM, northWidthM, southWidthM, undersideAboveRailM } = datum.wireBoards;
    const y = railTopM + undersideAboveRailM;
    const length = toRouteM - fromRouteM;
    const zc = z((fromRouteM + toRouteM) / 2);
    for (const track of layout.trackOffsetsM) {
      const widthM = track < 0 ? northWidthM : southWidthM;
      put(box(widthM, 0.04, length, track, y + 0.02, zc), TROUGH);
      for (const side of [-1, 1]) put(box(0.04, 0.12, length, track + side * (widthM / 2 - 0.02), y + 0.1, zc), TROUGH);
    }
  }

  // ---- ホーム：薄い床板が線路の側へ張り出し、その下は引っ込んだ壁（Sassy 0043・0044）。
  // 改札までの無地の床も、ホームと同じ高さで続く。
  {
    const { thicknessM, overhangM } = datum.platformSlab;
    const foot = railTopM - STATION_TRACK_FLOOR_DROP_M - 0.06;
    for (const p of layout.platforms) {
      const side = Math.sign(p.centerLateralM);
      const zc = z((p.fromRouteM + p.endRouteM) / 2);
      const length = p.endRouteM - p.fromRouteM;
      put(box(p.widthM, thicknessM, length, p.centerLateralM, deck - thicknessM / 2, zc), 0xaaa494);
      put(box(p.widthM - overhangM, deck - thicknessM - foot, length, p.centerLateralM + (side * overhangM) / 2, (deck - thicknessM + foot) / 2, zc), 0x5d5a53);
    }
    const trackEnd = layout.bufferStopM - 0.55;
    put(box(half * 2, 0.2, trackEnd - datum.checker.fromRouteM, 0, deck - 0.1, z((trackEnd + datum.checker.fromRouteM) / 2)), 0xa09c90);
    put(box(half * 2, 0.2, datum.checker.fromRouteM - eastM, 0, deck - 0.104, z((datum.checker.fromRouteM + eastM) / 2)), 0xa09c90);
    for (const p of layout.platforms) {
      if (p.fromRouteM > trackEnd) put(box(p.widthM, 0.2, p.fromRouteM - trackEnd, p.centerLateralM, deck - 0.1, z((p.fromRouteM + trackEnd) / 2)), 0xa09c90);
    }
  }

  // ---- 南の柱と改札のあいだの、2本脚の黒板（伝言板）。下は白い帯。
  {
    const { fromRouteM, toRouteM, lateralM, topM, boardHeightM } = datum.messageBoard;
    const length = Math.abs(fromRouteM - toRouteM);
    const zc = z((fromRouteM + toRouteM) / 2);
    const middle = deck + topM - boardHeightM / 2;
    put(box(0.03, boardHeightM - 0.06, length - 0.06, lateralM, middle, zc), 0x25282a);
    for (const y of [deck + topM - 0.02, deck + topM - boardHeightM + 0.02]) put(box(0.05, 0.04, length, lateralM, y, zc), 0xb9b6ac);
    put(box(0.03, 0.14, length - 0.06, lateralM, deck + topM - boardHeightM - 0.09, zc), 0xcfccc1);
    for (const end of [-1, 1]) put(box(0.05, topM, 0.05, lateralM, deck + topM / 2, zc + end * (length / 2 + 0.025)), 0x6d6a62);
  }

  // ---- 改札のわきの手すりと、北の精算所（前が曲がった台と、その上のガラス）。
  for (const line of datum.railings) {
    const points = line.map(([m, x]) => new THREE.Vector3(x, 0, z(m)));
    for (let i = 0; i < points.length; i += 1) {
      put(box(0.05, 1.0, 0.05, points[i].x, deck + 0.5, points[i].z), 0x8f8f8a);
      if (i === 0) continue;
      const run = points[i].clone().sub(points[i - 1]);
      for (const y of [0.55, 1.0]) {
        put(new THREE.BoxGeometry(0.045, 0.045, run.length() + 0.04).rotateY(Math.atan2(run.x, run.z))
          .translate((points[i].x + points[i - 1].x) / 2, deck + y, (points[i].z + points[i - 1].z) / 2), 0xb6b6b0);
      }
    }
  }
  {
    const { routeM, lateralM, lengthM, depthM } = datum.fareAdjustment;
    const curve = (grow: number, y0: number, y1: number, hex: number, closed = true) =>
      put(new THREE.CylinderGeometry(1, 1, y1 - y0, 12, 1, !closed, 0, Math.PI).scale(depthM + grow, 1, lengthM / 2 + grow).translate(lateralM, deck + (y0 + y1) / 2, z(routeM)), hex);
    curve(0, 0, 1.0, 0xc2bfb3);
    curve(0.1, 1.0, 1.07, 0x4c4238);
    curve(-0.08, 1.07, 2.0, 0x46504f);
    curve(0, 2.0, 2.45, 0xb8b5a9);
  }

  // ---- 門形の梁から吊った時計。白い面、黒い縁と針、目盛り。
  {
    const { routeM, lateralM, diameterM, dropM } = datum.clock;
    const r = diameterM / 2;
    const y = soffit - dropM - r;
    const zc = z(routeM);
    put(new THREE.CylinderGeometry(r + 0.03, r + 0.03, 0.14, 24).rotateX(Math.PI / 2).translate(lateralM, y, zc), 0x35332f);
    // 吊り棒は、梁の東の面に沿って 0.2 m 上まで付く。
    put(box(0.04, dropM + 0.21, 0.04, lateralM, soffit + 0.2 - (dropM + 0.21) / 2, zc), 0x35332f);
    for (const face of [-1, 1]) {
      const at = (g: THREE.BufferGeometry, lift: number, hex: number) => put((face < 0 ? g.rotateY(Math.PI) : g).translate(lateralM, y, zc + face * (0.07 + lift)), hex);
      at(new THREE.CircleGeometry(r, 24), 0.004, 0xe9e6da);
      for (let i = 0; i < 12; i += 1) at(new THREE.PlaneGeometry(i % 3 ? 0.018 : 0.034, i % 3 ? 0.05 : 0.08).translate(0, r * 0.84, 0).rotateZ((-i * Math.PI) / 6), 0.008, 0x22211f);
      at(new THREE.PlaneGeometry(0.04, r * 0.55).translate(0, r * 0.22, 0).rotateZ((-305 * Math.PI) / 180), 0.01, 0x22211f);
      at(new THREE.PlaneGeometry(0.028, r * 0.8).translate(0, r * 0.32, 0).rotateZ((-60 * Math.PI) / 180), 0.012, 0x22211f);
    }
  }

  // ---- コンコースの東の端：壁と出入口、北の階段（3階の銀座線へ）。
  {
    const zEnd = z(eastM);
    const openings: ReadonlyArray<readonly [number, number]> = [[-1.5, 1.5], [half - 5.2, half - 1.2]];
    let cursor = -half;
    const head = deck + 2.6;
    for (const [a, b] of openings) {
      put(box(a - cursor, ceiling, 0.4, (cursor + a) / 2, ceiling / 2, zEnd), PLASTER);
      put(box(b - a, ceiling - head, 0.4, (a + b) / 2, (ceiling + head) / 2, zEnd), PLASTER);
      put(box(b - a, 2.6, 0.1, (a + b) / 2, deck + 1.3, zEnd - 0.4), 0x1d1d1b);
      cursor = b;
    }
    put(box(half - cursor, ceiling, 0.4, (cursor + half) / 2, ceiling / 2, zEnd), PLASTER);
    for (let i = 0; i < 18; i += 1) {
      const h = 0.17 * (i + 1);
      put(box(2.4, h, 0.3, -half + 1.5, deck + h / 2, zEnd + 1.2 + 0.3 * (17 - i)), 0xb9b4a8);
    }
  }
  // ---- 天井の灯：梁に囲まれた升ごとに1つ。遠くからは梁に隠れ、近くの間だけが見える。
  const lamps: THREE.BufferGeometry[] = [];
  {
    const { aboveRailM, concourseLateralM, platformLateralM } = datum.lamps;
    const lines = [(mouth.northRouteM + mouth.southRouteM) / 2, ...columnRouteM];
    for (let i = 0; i + 1 < lines.length; i += 1) {
      const m = (lines[i] + lines[i + 1]) / 2;
      const across = m < layout.bufferStopM - 2 ? concourseLateralM : [-platformLateralM, platformLateralM];
      for (const x of across) {
        const y = railTopM + aboveRailM;
        const { housing, tubes } = lampFixture(datum.lampFixture, x, y, z(m));
        for (const part of housing) put(part, 0xe6e4da);
        lamps.push(...tubes);
        // 天井から2本の細い管で吊る。
        const top = y + datum.lampFixture.casing.topM;
        for (const end of [-1, 1]) put(box(0.02, ceiling - top + 0.01, 0.02, x, (ceiling + top) / 2, z(m) + end * 0.4), 0x8f8f8a);
      }
    }
  }
  add(solid, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), "tamaden-terminal-interior");

  // ---- 市松の床。升の辺は建物と平行。
  {
    const { fromRouteM, tileM, cornerLateralM } = datum.checker;
    const sheet = floorSheet(-half, half, z(eastM), z(fromRouteM), deck + 0.002, 1, 1);
    const position = sheet.getAttribute("position");
    const uv = sheet.getAttribute("uv");
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, (position.getX(i) - cornerLateralM) / (tileM * 2), (position.getZ(i) - z(fromRouteM)) / (tileM * 2));
    add([sheet], new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.5 }), "tamaden-terminal-checker-floor", true);
  }
  // ---- 乗車ホーム（南）の縁の、筋を刻んだ板（Sassy 0044）。
  {
    const south = layout.platforms.find((p) => p.centerLateralM > 0)!;
    const { insetM, widthM, pitchM } = datum.warningStrip;
    const edge = south.centerLateralM - south.widthM / 2 + insetM;
    const length = south.endRouteM - south.fromRouteM;
    add([floorSheet(edge, edge + widthM, z(south.fromRouteM), z(south.endRouteM), deck + 0.003, 1, length / pitchM)],
      new THREE.MeshStandardMaterial({ map: warningStripTexture(), roughness: 0.9 }), "tamaden-terminal-platform-edge-strip", true);
  }

  // ---- 改札の台。
  {
    const booth = ticketBooth(datum.gates);
    add(gatePositions(datum.gates).map(({ routeM, lateralM }) => booth.clone().translate(lateralM, deck, z(routeM))),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 }), "tamaden-terminal-ticket-gates");
    booth.dispose();
  }

  return lamps;
}
