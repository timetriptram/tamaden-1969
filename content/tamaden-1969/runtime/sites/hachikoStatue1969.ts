// ハチ公像（1969年に広場に在った2代目の像）と、その下の岩座。
//
// 遠目と、そばを通る高さから見て像と分かるだけの、簡略な形。断面の輪をつないだ筒を重ねて、全身の姿勢を写す。
// 毛並みの彫りや顔の細部は作らない。寸法・根拠・確かさは data/world/hachiko-plaza-1969.json の statue。
// 局所の座標は台の中心が原点、−z が像の前（池の側）、高さ 0 が岩座の上。
import * as THREE from "three";
import { block, painted } from "./hachikoPlazaParts.ts";
import plaza from "../../data/world/hachiko-plaza-1969.json" with { type: "json" };

const BRONZE = 0x2c2b28;
const ROCK = 0x403e3a;

/** 断面の輪：中心 [x, y, z] と、左右の半径、もう一方の半径。 */
type Ring = readonly [number, number, number, number, number];

/** 輪をつないだ筒。axis が "y" なら輪は水平、"z" なら前後を向く。両端は閉じる。 */
function loft(rings: readonly Ring[], axis: "y" | "z", sides = 10) {
  const position: number[] = [];
  const index: number[] = [];
  for (const [x, y, z, across, along] of rings) {
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const [u, v] = [Math.cos(a) * across, Math.sin(a) * along];
      position.push(x + u, axis === "y" ? y : y + v, axis === "y" ? z + v : z);
    }
  }
  const last = rings.length - 1;
  for (const [x, y, z] of [rings[0], rings[last]]) position.push(x, y, z);
  const corner = (ring: number, i: number) => ring * sides + (i % sides);
  for (let i = 0; i < sides; i++) {
    for (let r = 0; r < last; r++) index.push(corner(r, i), corner(r + 1, i), corner(r, i + 1), corner(r, i + 1), corner(r + 1, i), corner(r + 1, i + 1));
    index.push(rings.length * sides, corner(0, i), corner(0, i + 1), rings.length * sides + 1, corner(last, i + 1), corner(last, i));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const mirrored = (rings: readonly Ring[]): Ring[] => rings.map(([x, y, z, a, b]) => [-x, y, z, a, b]);

/** 台の上面を高さ 0 とする、像と岩座の形。 */
export function hachikoStatueParts(): THREE.BufferGeometry[] {
  const { plinth, bodyRings, headRings, frontLegRings, haunchRings, hindPawRings, tailRings, uprightEar, droopingEar } = plaza.statue;
  const rings = (list: number[][]) => list as unknown as Ring[];
  const both = (list: number[][], axis: "y" | "z", sides: number) => [loft(rings(list), axis, sides), loft(mirrored(rings(list)), axis, sides)];
  const ear = ({ atM, sizeM, tiltDeg }: { atM: number[]; sizeM: number[]; tiltDeg: number[] }) =>
    new THREE.ConeGeometry(1, 1, 5).scale(sizeM[0], sizeM[1], sizeM[2])
      .rotateX(THREE.MathUtils.degToRad(tiltDeg[0])).rotateZ(THREE.MathUtils.degToRad(tiltDeg[1])).translate(atM[0], atM[1], atM[2]);
  const bronze = [
    loft(rings(bodyRings), "y", 14),
    loft(rings(headRings), "z", 12),
    ...both(frontLegRings, "y", 8),
    ...both(haunchRings, "y", 10),
    ...both(hindPawRings, "z", 8),
    loft(rings(tailRings), "z", 8),
    ear(uprightEar),
    ear(droopingEar),
  ].map((part) => painted(part.translate(0, plinth.heightM, 0), BRONZE));
  return [painted(block(plinth.eastM, plinth.southM, [0, plinth.heightM]), ROCK), ...bronze];
}
