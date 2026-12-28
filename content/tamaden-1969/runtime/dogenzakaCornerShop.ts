import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type CORNER_SHOP from "../data/world/dogenzaka-corner-shop-1968.json";

/**
 * 道玄坂上の出口の南東の角の洋菓子店と、その左の擁壁、掘割の南の暗い法面の形。
 *
 * 店は、表の面の左下を原点に、x を表に沿って（外から見て左から右）、y を標高、z を外向きに組む。
 * 店の外形・擁壁・法面は作品の座標でそのまま組む。返す geometry はどれも作品の座標で、同じ色の物を1つにまとめる。
 */
export type CornerShopData = typeof CORNER_SHOP;
export interface CornerShopPart { name: string; geometry: THREE.BufferGeometry; colorHex: number; glass: boolean }

/** 2点の線に沿って x、標高を y、線の左から見た手前（外向き）を z とする座標から、作品の座標へ。 */
function lineFrame(from: number[], to: number[]) {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const tx = (to[0] - from[0]) / length;
  const tz = (to[1] - from[1]) / length;
  return new THREE.Matrix4().makeBasis(new THREE.Vector3(tx, 0, tz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-tz, 0, tx))
    .setPosition(from[0], 0, from[1]);
}

/** 店の表の面の座標から作品の座標へ。 */
export function cornerShopFrame(front: CornerShopData["front"]) {
  const [x, z] = front.origin;
  return lineFrame(front.origin, [x + front.along[0], z + front.along[1]]);
}

const span = (from: number, to: number) => [(from + to) / 2, to - from] as const;

/** 2点のあいだの細い棒（外向きの面の中、奥行は一定）。 */
function bar(a: [number, number], b: [number, number], out: number, size: number) {
  return new THREE.BoxGeometry(Math.hypot(b[0] - a[0], b[1] - a[1]), size, size)
    .rotateZ(Math.atan2(b[1] - a[1], b[0] - a[0])).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, out);
}

export function cornerShopParts(shop: CornerShopData): CornerShopPart[] {
  const frame = cornerShopFrame(shop.front);
  const byColour = new Map<number, THREE.BufferGeometry[]>();
  const add = (colorHex: number, geometry: THREE.BufferGeometry) => {
    byColour.set(colorHex, [...(byColour.get(colorHex) ?? []), geometry.index ? geometry.toNonIndexed() : geometry]);
  };
  const glass: THREE.BufferGeometry[] = [];
  const local = (geometry: THREE.BufferGeometry) => geometry.applyMatrix4(frame);

  // 店の外形：平面は四角でない（空撮の屋根の縁）。
  const plan = new THREE.Shape(shop.body.plan.map(([x, z]) => new THREE.Vector2(x, -z)));
  add(shop.body.colorHex, new THREE.ExtrudeGeometry(plan, { depth: shop.body.y[1] - shop.body.y[0], bevelEnabled: false })
    .rotateX(-Math.PI / 2).translate(0, shop.body.y[0], 0));

  for (const part of shop.boxes) {
    const [x, w] = span(part.s[0], part.s[1]);
    const [y, h] = span(part.y[0], part.y[1]);
    const [z, d] = span(part.out[0], part.out[1]);
    add(part.colorHex, local(new THREE.BoxGeometry(w, h, d).translate(x, y, z)));
  }

  // 前へ出た暗い庇：下が前、上が壁に近い、傾いた板。断面（外向き・高さ）を表に沿って押し出す。
  for (const band of shop.awnings) {
    const profile = new THREE.Shape([[-0.4, band.y[0]], [band.outBottomM, band.y[0]], [band.outTopM, band.y[1]], [-0.4, band.y[1]]].map(([x, y]) => new THREE.Vector2(x, y)));
    add(band.colorHex, local(new THREE.ExtrudeGeometry(profile, { depth: band.s[1] - band.s[0], bevelEnabled: false })
      .rotateY(-Math.PI / 2).translate(band.s[1], 0, 0)));
  }

  const frameColour = 0x4a4a46;
  for (const pane of shop.glass) {
    const [x, w] = span(pane.s[0], pane.s[1]);
    const [y, h] = span(pane.y[0], pane.y[1]);
    glass.push(local(new THREE.BoxGeometry(w, h, 0.04).translate(x, y, pane.out)).toNonIndexed());
    const count = Math.max(1, Math.round(w / pane.mullionPitchM));
    for (let i = 0; i <= count; i += 1) {
      const s = pane.s[0] + (w * i) / count;
      add(frameColour, local(new THREE.BoxGeometry(0.06, h, 0.1).translate(s, y, pane.out + 0.03)));
    }
    for (const edge of pane.y) add(frameColour, local(new THREE.BoxGeometry(w, 0.07, 0.1).translate(x, edge, pane.out + 0.03)));
  }

  // 屋上の看板の鉄の枠（看板の面は描かない）。
  const sign = shop.signFrame;
  const [s0, s1] = sign.s;
  const [y0, y1] = sign.y;
  const mid = (y0 + y1) / 2;
  for (const [a, b] of [[[s0, y0], [s0, y1]], [[s1, y0], [s1, y1]], [[s0, y0 + 0.3], [s1, y0 + 0.3]], [[s0, mid], [s1, mid]], [[s0, y1], [s1, y1]], [[s0, y1], [s1, y0 + 0.3]]] as Array<[[number, number], [number, number]]>) {
    add(sign.colorHex, local(bar(a, b, sign.out, 0.08)));
  }

  // 擁壁：線に沿って、上端の高さが点ごとに変わる壁。
  const wall = shop.retainingWall;
  for (let i = 0; i + 1 < wall.points.length; i += 1) {
    const [ax, az, ay] = wall.points[i];
    const [bx, bz, by] = wall.points[i + 1];
    const run = Math.hypot(bx - ax, bz - az);
    const face = new THREE.Shape([[0, wall.baseM], [run, wall.baseM], [run, by], [0, ay]].map(([x, y]) => new THREE.Vector2(x, y)));
    add(wall.colorHex, new THREE.ExtrudeGeometry(face, { depth: wall.thicknessM, bevelEnabled: false }).applyMatrix4(lineFrame([ax, az], [bx, bz])));
  }

  // 掘割の南の暗い法面：足から上の端へ、線路から離れる向きに傾く。裏は同じ厚みで立てる。上に淡い板の列。
  const bank = shop.southBank;
  const prism = (colorHex: number, sections: THREE.Vector3[][]) => {
    const position: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
      for (const v of [a, b, c, a, c, d]) position.push(v.x, v.y, v.z);
    };
    for (let i = 0; i + 1 < sections.length; i += 1) {
      const [p, q] = [sections[i], sections[i + 1]];
      for (let k = 0; k < 4; k += 1) quad(p[k], q[k], q[(k + 1) % 4], p[(k + 1) % 4]);
    }
    const [first, last] = [sections[0], sections[sections.length - 1]];
    quad(first[0], first[1], first[2], first[3]);
    quad(last[3], last[2], last[1], last[0]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Array((position.length / 3) * 2).fill(0), 2));
    geometry.computeVertexNormals();
    add(colorHex, geometry);
  };
  const at = (i: number, away: number, y: number, from: number[][]) => {
    const [fx, fz] = bank.foot[i], [tx, tz] = bank.top[i];
    const run = Math.hypot(tx - fx, tz - fz);
    return new THREE.Vector3(from[i][0] + ((tx - fx) / run) * away, y, from[i][1] + ((tz - fz) / run) * away);
  };
  prism(bank.colorHex, bank.top.map((_, i) => [
    at(i, 0, bank.footM, bank.foot), at(i, 0, bank.topM, bank.top), at(i, bank.thicknessM, bank.topM, bank.top), at(i, bank.thicknessM, bank.footM, bank.top),
  ]));
  prism(bank.sheet.colorHex, bank.top.map((_, i) => [
    at(i, 0.1, bank.topM - 0.05, bank.top), at(i, 0.1, bank.sheet.topM, bank.top),
    at(i, 0.1 + bank.sheet.thicknessM, bank.sheet.topM, bank.top), at(i, 0.1 + bank.sheet.thicknessM, bank.topM - 0.05, bank.top),
  ]));

  return [
    ...[...byColour].map(([colorHex, parts]) => ({ name: colorHex.toString(16), geometry: mergeGeometries(parts)!, colorHex, glass: false })),
    { name: "glass", geometry: mergeGeometries(glass)!, colorHex: 0, glass: true },
  ];
}
