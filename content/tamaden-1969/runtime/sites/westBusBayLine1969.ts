// 1969年版の、渋谷駅西口の玉電ビルの南の縁石に沿う乗り場の白線。
// 位置と根拠は data/world/shibuya-west-bus-terminal-1969.json の bayLine
// （ANNnewsCH「東京ヘリ撮50年　玉電が渋谷の路面を駆けたころ」、1968年1月の空撮）。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import terminal from "../../data/world/shibuya-west-bus-terminal-1969.json" with { type: "json" };

const STEP_M = 1;
/** 地形の三角形の折れ目を点のあいだでまたぐ分も見て、塗りの厚みより少し高く置く。 */
const LIFT_M = 0.04;

/** `roadAt` は車道の面の高さ。面の無い所の線は描かない。 */
export function buildWestBusBayLine1969(roadAt: (x: number, z: number) => number | null): THREE.Mesh | null {
  const { points, widthM } = terminal.bayLine;
  const strips: THREE.BufferGeometry[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const [ax, az] = points[i - 1];
    const [bx, bz] = points[i];
    const length = Math.hypot(bx - ax, bz - az);
    // 折れ点で切れて見えないよう、線の幅の半分だけ先へ延ばす。
    const strip = new THREE.PlaneGeometry(length + widthM, widthM, Math.ceil(length / STEP_M), 1)
      .rotateX(-Math.PI / 2)
      .rotateY(-Math.atan2(bz - az, bx - ax))
      .translate((ax + bx) / 2, 0, (az + bz) / 2);
    const position = strip.attributes.position;
    for (let v = 0; v < position.count; v += 1) {
      const y = roadAt(position.getX(v), position.getZ(v));
      if (y === null) return null;
      position.setY(v, y + LIFT_M);
    }
    strips.push(strip);
  }
  const mesh = new THREE.Mesh(mergeGeometries(strips)!, new THREE.MeshStandardMaterial({ color: 0xd9d6cc, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  mesh.name = "shibuya-west-bus-bay-line";
  mesh.receiveShadow = true;
  return mesh;
}
