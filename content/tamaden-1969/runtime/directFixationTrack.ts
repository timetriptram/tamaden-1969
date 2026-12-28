import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { FLAT_BOTTOM_RAIL_HEIGHT_M } from "./trackGeometry.ts";

/**
 * 玉電渋谷駅の平らな床の軌道：床にレールをじかに留める（車止めから信号所の東の端まで）。
 *
 * 線路を横切る枕木は無い（observed、判読）：
 * - 『新玉川線建設史』（東京急行電鉄、1980年）p.292 の断面図2枚。駅の橋の断面では、レール1本ごとに
 *   幅 約0.31 m・深さ 約0.1 m の台が、床に埋まった形で描いてある（台どうしの間隔 1.39 m＝軌間）。横に渡した
 *   物も砂利も無い。同じ頁の高架の断面には砂利がある（2線をまたぐ破線の帯が枕木かは決まらない）。
 * - Sassy 0043・0044・0050（1969年2月）：床に枕木の形が無く、レールの両脇に留め具が並ぶ。レールの底と
 *   床のあいだに、暗いすき間がある。
 * 断面図は駅の橋（route 約15〜51 m）の物。玉電ビルの中と、その西（信号所まで）も同じ作りとみたのは inferred：
 * Sassy 0050・0049 で、同じ床と留め具が続く。台が1個ずつか、レールに沿って長いかは undetermined。床と同じ高さに
 * 埋まっていて見えないので、描かない。
 *
 * 留め具の寸法は、Sassy 0044 の手前の2つから（inferred）。軌間と軌道中心間隔で撮影位置を解いた：縦の画角
 * 38〜42°（内と外の留め具が同じ列に並ぶ条件）、目の高さはレール面から1.7 m。鉄板の外の縁はレールの中心から
 * 約0.15 m、線路方向の長さ0.14〜0.20 m。押さえの下の塊は幅約0.075 m・高さ約0.04 m。ボルトの頭はレール面の
 * 約0.03 m 下。間隔は画角38〜42°で0.62〜0.70 m なので、専用軌道の枕木と同じ0.6 m のままにした。
 */

/** 鉄板の厚さ。レールの底と床のすき間（写真では約0.02〜0.04 m）。 */
const BASE_PLATE_THICKNESS_M = 0.02;
/** 床の上面（レール面から下へ）。 */
export const STATION_TRACK_FLOOR_DROP_M = FLAT_BOTTOM_RAIL_HEIGHT_M + BASE_PLATE_THICKNESS_M;
export const RAIL_FASTENING_PITCH_M = 0.6;

/** 留め具を置く距離程。車止めの0.4 m 先から等間隔。建物の中と外で別に置いても、並びが続く。 */
export function railFasteningDistances(bufferStopM: number, fromM: number, toM: number) {
  const origin = bufferStopM + 0.4;
  const out: number[] = [];
  for (let i = Math.max(0, Math.ceil((fromM - origin) / RAIL_FASTENING_PITCH_M - 1e-6)); ; i += 1) {
    const distance = origin + i * RAIL_FASTENING_PITCH_M;
    if (distance >= toM - 1e-6) return out;
    out.push(distance);
  }
}

/** 1か所の留め具。原点はレールの中心・レール面、x が横、z が線路の向き。見えない底の面は持たない。 */
export function railFasteningGeometry() {
  const plateColor = new THREE.Color(0x5c5953);
  const ironColor = new THREE.Color(0x35322f);
  const part = (w: number, h: number, l: number, x: number, bottom: number, color: THREE.Color) => {
    const g = new THREE.BoxGeometry(w, h, l).translate(x, bottom + h / 2, 0);
    // BoxGeometry の面は +x −x +y −y +z −z の順に6添字ずつ。−y（底）を抜く。
    const index = Array.from(g.getIndex()!.array);
    index.splice(18, 6);
    g.setIndex(index);
    g.clearGroups();
    const count = g.getAttribute("position").count;
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, () => color.toArray()).flat()), 3));
    return g;
  };
  const railFootY = -FLAT_BOTTOM_RAIL_HEIGHT_M;
  const parts = [part(0.3, BASE_PLATE_THICKNESS_M, 0.17, 0, -STATION_TRACK_FLOOR_DROP_M, plateColor)];
  for (const side of [-1, 1]) {
    parts.push(
      part(0.07, 0.038, 0.09, side * 0.1, railFootY, ironColor),
      part(0.085, 0.024, 0.055, side * 0.088, railFootY + 0.038, ironColor),
      part(0.034, 0.03, 0.034, side * 0.098, railFootY + 0.062, ironColor),
    );
  }
  return mergeGeometries(parts)!;
}

export const createRailFasteningMaterial = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.3 });
