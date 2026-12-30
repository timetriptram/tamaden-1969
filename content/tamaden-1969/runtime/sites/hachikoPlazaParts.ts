// ハチ公前の広場の物（hachikoPlaza1969.ts・hachikoPlazaSheds1969.ts）が使う、形と色の小さな道具。
import * as THREE from "three";
import { paintVertices } from "../sharedPaint.ts";

export type GroundAt = (x: number, z: number) => number | null;
export type Span = readonly number[];

/** 舗装には高低があるので、地面に着く物は、置いた点の高さからこの深さまで埋める（端が浮かない）。 */
export const FOOTING_M = 0.1;

/** 広場の形を、材質ごとに集める入れ物。色の違いは頂点の色で持ち、材質（＝描く回数）を増やさない。 */
export interface PlazaParts {
  /** つや無しの物（石・土・壁・屋根）。 */
  matte: THREE.BufferGeometry[];
  /** つやのある物（金物・磨いた石）。 */
  sheen: THREE.BufferGeometry[];
  /** 中が暗く見えるガラス。奥は作らない。 */
  darkGlass: THREE.BufferGeometry[];
  /** 向こうの透けて見えるガラス。影は落とさない。 */
  clearGlass: THREE.BufferGeometry[];
}

/** 方位（0 が北＝−z、90 が東＝+x）を、three の y 軸まわりの回転にする。局所の −z が向く先が方位。 */
export const yawOf = (bearingDeg: number) => -THREE.MathUtils.degToRad(bearingDeg);

/** 局所の東西（+x が東）・南北（+z が南）・高さの範囲で決めた直方体。 */
export function block(east: Span, south: Span, height: Span) {
  return new THREE.BoxGeometry(east[1] - east[0], height[1] - height[0], south[1] - south[0])
    .translate((east[0] + east[1]) / 2, (height[0] + height[1]) / 2, (south[0] + south[1]) / 2);
}

/** 色を頂点に塗る。色の違う物を1つの材質にまとめるため。 */
export function painted(geometry: THREE.BufferGeometry, hex: number) {
  geometry.deleteAttribute("uv");
  paintVertices(geometry, new THREE.Color(hex), false);
  return geometry;
}
