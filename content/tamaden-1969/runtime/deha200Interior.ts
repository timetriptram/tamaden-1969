import * as THREE from "three";
import { dataUrl } from "./dataUrl.ts";
import type { ReverserPosition } from "./reverser.ts";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { topLightShade } from "./deha200Relief.ts";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import layout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { FLOOR_HATCHES, floorHatchGeometries } from "./deha200FloorHatches.ts";
import { grabRailBracketGeometries } from "./deha200GrabRailBracket.ts";
import { endFrameGeometry, GANGWAY, gangwayCenterPlateGeometries, gangwayFloorHalfGeometries, innerBellowsHalfGeometry } from "./deha200Gangway.ts";
import { AMMETER_DIAL, ammeterNeedleDegrees, createBrassWearMap, createCabAtlasMaterial, createCabDialMaterial, fitDialUv, fitUv, panelSkinUv, PANEL_SKIN_BOUNDS, planUv, pressureNeedleDegrees, solidUv, solidUvAt } from "./deha200CabDetail.ts";
import {
  bodyPaintHeightAtTextureV,
  bodyRoofYAtX,
  bodySideXAt,
  bodySurfaceStationAt,
  bodySurfaceStationFrom,
  noseSideStationAt,
  FRONT_GLASS_RECESS,
  FRONT_WINDOW_GLASS_CORNER_RADIUS,
  FRONT_GLASS_THICKNESS,
  FRONT_V_HALF_ANGLE_DEGREES,
  FRONT_WINDOW_REARWARD_RAKE_DEGREES,
  frontWindowGlassCorners3D,
  frontWindowSightCorners3D,
  FRONT_WINDOW_SIGHT_INSET,
  frontWindowGlassLoop3D,
  frontPaneDepthAt,
  bodyWallThicknessAtStation,
  CAB_CORNER_PILLAR,
  END_BOGIE_CENTER_STATION,
  CAB_SIDE_PANEL,
  cabCornerBand,
  cabCornerJambStation,
  cabLinerFairing,
  cabQuarterWindowCorners,
  frontWindowPlaneNormal,
  DOOR_LEAF_OUTER_RECESS,
  DOOR_STEP_LINKAGE,
  DOOR_LEAF_THICKNESS,
  NOSE_LOWER_RADIUS,
} from "./deha200Geometry.ts";
import { CAR_BODY_LENGTH, CAR_CENTER_OFFSET, isDoorFeature, sideFeaturesFor } from "./deha200SideLayout.ts";
import { ShadedQuads, type ShadeStops } from "./deha200Relief.ts";
import { keepArrays } from "./gpuOnlyGeometry.ts";
import { KEEPS_VERTEX_ORDER } from "./trainSlim.ts";
import { withRecipe } from "./frozenTree.ts";

/*
 * デハ200の車内（客室・片隅運転台）と屋根肩のルーバー。
 *
 * 作り方の約束（2026-10-08 作者承認）:
 * - 原形が残る第1車体（パンタ付き、二子玉川園寄り）だけを作り、第2車体は
 *   同じmeshを連接中心まわりに180°回して置く。平面は点対称で左右反転では
 *   ないので、運転士は両端とも進行方向の左に立つ。
 * - 材質ごとに1つのgeometryへまとめる。第2車体はgeometryを共有するので
 *   メモリは増えず、draw callは材質の数だけになる。
 * - 内装は影を落とさず受けもしない。受ける面も影マップへ描かれる
 *   （syncShadowCasters）ので、車内の細かい面を影に入れると負荷だけが増える。
 *
 * 寸法の正本は REF-VEH-DEHA200-INTERIOR-LAYOUT.json。ここへ数値を書き写さない。
 * 座標は第1車体のlocal（=列車local。連接中心が原点、前が -z）。stationは前面
 * 先端からの距離で、z = tipZ + station。
 */

export const DEHA200_INTERIOR_LAYOUT = layout;

/**
 * 床スラブの上面。形式図の側面図で、扉の下の縁がレール面上590 mm（車体の底200＋390）。
 * 旧来は0.67（旧来の床と同じ高さで、根拠なし）だった（2026-10-24 作者判断）。
 */
export const INTERIOR_FLOOR_TOP_Y = 0.59;
export const INTERIOR_FLOOR_THICKNESS_M = 0.14;
const FLOOR_THICKNESS = INTERIOR_FLOOR_THICKNESS_M;
const WALL_CLEARANCE = 0.02;
const BODY_END_STATION = 10.2;

/**
 * 外板（＝内張り。同じgeometryの裏面）の、station・高さyでの半幅[m]。
 * 外板の面定義の station(lateral, y) を lateral について解く。
 * lateralに対して単調非減少なので二分法で求まる。
 */
export function shellHalfWidthAt(station: number, y: number) {
  const side = bodySideXAt(y);
  const noseStation = noseSideStationAt(y);
  if (bodySurfaceStationFrom(1, noseStation) <= station) return side;
  if (bodySurfaceStationFrom(0, noseStation) >= station) return 0;
  let low = 0;
  let high = 1;
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const middle = (low + high) / 2;
    if (bodySurfaceStationFrom(middle, noseStation) < station) low = middle;
    else high = middle;
  }
  return low * side;
}

/**
 * 運転台の側の内張りの平らな面（CAB_SIDE_PANEL）。半幅の座標（X は中心から外向き、y、station）で、面の上の1点 a と
 * 外向きの単位の法線 n。脇窓の開口の3つの隅（外板の上）を通る面を、seatDepthM だけ室内へ寄せた面。左右で同じ。
 */
let cabSidePanelPlaneCache: { a: [number, number, number]; n: [number, number, number]; sillY: number; rearStation: number } | null = null;
function cabSidePanelPlane() {
  if (cabSidePanelPlaneCache) return cabSidePanelPlaneCache;
  const corners = cabQuarterWindowCorners();
  const [a, b, c] = corners.map((corner) => [shellHalfWidthAt(corner.inset, corner.y), corner.y, corner.inset] as [number, number, number]);
  const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
  const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const length = Math.hypot(cross[0], cross[1], cross[2]) * Math.sign(cross[0]);
  const n = [cross[0] / length, cross[1] / length, cross[2] / length] as [number, number, number];
  cabSidePanelPlaneCache = {
    a: [a[0] - n[0] * CAB_SIDE_PANEL.seatDepthM, a[1] - n[1] * CAB_SIDE_PANEL.seatDepthM, a[2] - n[2] * CAB_SIDE_PANEL.seatDepthM],
    n,
    sillY: Math.min(...corners.map((corner) => corner.y)) - CAB_SIDE_PANEL.sillBelowM,
    rearStation: Math.max(...corners.map((corner) => corner.inset)) + CAB_SIDE_PANEL.sillBelowM,
  };
  return cabSidePanelPlaneCache;
}

/**
 * 前面窓の外の縁の内張りの点（station、半幅）と、そこの壁の厚さ：外板の縁から、窓の面の水平な法線に沿って
 * （壁の厚さ − jambThinningM）だけ室内（deha200Body.ts の wallOffsetDirections と同じ向き）。高さだけで決まるので、
 * 2.5 mm ごとの表にして間を直線でつなぐ（内張りのメッシュは、頂点ごとにこの点を何十回も読む。表が無いと、
 * 編成を1本組むのに約 6 秒よけいにかかった）。
 */
const CAB_JAMB_TABLE = { fromY: 0.9, stepM: 0.0025, count: 681 };
let cabJambTableCache: Float64Array | null = null;
function cabCornerJambLinerPoint(y: number): [number, number, number] {
  if (!cabJambTableCache) {
    const windowNormal = frontWindowPlaneNormal(1);
    const horizontal = Math.hypot(windowNormal.x, windowNormal.z);
    cabJambTableCache = new Float64Array(CAB_JAMB_TABLE.count * 3);
    for (let i = 0; i < CAB_JAMB_TABLE.count; i += 1) {
      const height = CAB_JAMB_TABLE.fromY + i * CAB_JAMB_TABLE.stepM;
      const jamb = cabCornerJambStation(height);
      const jambShell = shellHalfWidthAt(jamb, height);
      const fairing = cabLinerFairing(jambShell, height);
      const depth = bodyWallThicknessAtStation(jamb) - CAB_CORNER_PILLAR.jambThinningM + fairing.lateral / Math.sqrt(1 + fairing.slope * fairing.slope);
      cabJambTableCache.set([jamb + (windowNormal.z / horizontal) * depth, jambShell - (windowNormal.x / horizontal) * depth, depth], i * 3);
    }
  }
  const table = cabJambTableCache;
  const position = Math.max(0, Math.min(CAB_JAMB_TABLE.count - 1, (y - CAB_JAMB_TABLE.fromY) / CAB_JAMB_TABLE.stepM));
  const index = Math.min(CAB_JAMB_TABLE.count - 2, Math.floor(position));
  const t = position - index;
  const at = (k: number) => table[index * 3 + k] + (table[index * 3 + 3 + k] - table[index * 3 + k]) * t;
  return [at(0), at(1), at(2)];
}

/**
 * 運転台の側の内張りの面（角の柱から脇窓の後ろまで）の半幅 x[m] と、その面を効かせる割合 weight（0〜1）。
 * 形は CAB_CORNER_PILLAR・CAB_SIDE_PANEL：脇窓のガラスに平行な平らな面と、その前の端から前面窓の外の縁へ回り込む
 * 半径一定の丸み（水平の断面で、平らな面の線に接し、前面窓の外の縁の内張りの点を通る円弧）。枠の外の線より下は
 * まっすぐ下ろす。weight は、高さの帯（cabCornerBand）と、脇窓の後ろで元の壁へ戻す帯。内張りのメッシュ（deha200Body.ts）も
 * 机・箱・座席の壁ぎわ（linerHalfWidthAt）も、この1つの式から読む。
 */
export function cabSideWallTarget(station: number, y: number) {
  const { a, n, sillY, rearStation } = cabSidePanelPlane();
  // 枠の外の線より下は、面の傾きをなめらかに無くして、まっすぐ下ろす。
  const below = sillY - y;
  const ease = CAB_SIDE_PANEL.sillEaseM;
  const planeY = below <= 0 ? y : sillY - (below >= ease ? ease / 2 : below - (below * below) / (2 * ease));
  const lineAt = (s: number) => a[0] - ((planeY - a[1]) * n[1] + (s - a[2]) * n[2]) / n[0];
  const slope = -n[2] / n[0];
  const [startStation, startX, depth] = cabCornerJambLinerPoint(y);
  const weight = cabCornerBand(y) * smoothStep01((rearStation + CAB_SIDE_PANEL.rearBlendM - station) / CAB_SIDE_PANEL.rearBlendM);
  // 縁の点より前（鼻先の側）は、外板から同じ厚さだけ内（外板の外へ出ない）。机の板と箱の奥の左の隅が、ここを読む。
  if (station <= startStation) return { x: Math.min(startX, shellHalfWidthAt(station, y) - depth), weight, startStation };
  const norm = Math.hypot(1, slope);
  const gap = (lineAt(startStation) - startX) / norm;
  const radius = CAB_CORNER_PILLAR.filletRadiusM;
  // 縁の点が平らな面より外にある高さ（帯の端）では、丸みは無い。
  if (gap <= 1e-5 || gap >= radius) return { x: lineAt(station), weight, startStation };
  const run = Math.sqrt(2 * radius * gap - gap * gap);
  // 円弧が平らな面に接する点と、円の中心（station・半幅の平面で）。
  const tangentStation = startStation + (-slope * gap + run) / norm;
  const tangentX = startX + (gap + slope * run) / norm;
  if (station >= tangentStation) return { x: lineAt(station), weight, startStation };
  const [centerStation, centerX] = [tangentStation + (slope * radius) / norm, tangentX - radius / norm];
  return { x: centerX + Math.sqrt(Math.max(0, radius * radius - (station - centerStation) ** 2)), weight, startStation };
}
function smoothStep01(t: number) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * 内張りの面の半幅[m]。内張りは外板を壁の厚さだけ面の法線に沿って内へずらした面（deha200Wall.ts）
 * なので、高さ y では外板より壁の厚さ ÷ 壁の傾きの cos だけ内にある。座席・網棚・運転台の壁ぎわ・
 * 妻の枠・天井の縁は、ここから測る（2026-11-02、壁の厚さ）。
 * 運転台の側（角の柱から脇窓の後ろまで）は、面の式（cabSideWallTarget）。
 */
export function linerHalfWidthAt(station: number, y: number) {
  const shell = shellHalfWidthAt(station, y);
  const side = bodySideXAt(y);
  if (side <= 1e-6) return shell;
  const h = 0.004;
  const slope = ((bodySideXAt(y + h) - bodySideXAt(y - h)) / (2 * h)) * (shell / side);
  // 運転台の角は、外板の平面の表の波を引いた線から測る（cabLinerFairing）。
  const natural = shell - cabLinerFairing(shell, y).lateral - bodyWallThicknessAtStation(station) * Math.sqrt(1 + slope * slope);
  if (station >= CAB_SIDE_WALL_TO_STATION || station <= cabCornerJambStation(y) - 0.03 || cabCornerBand(y) <= 0) return natural;
  const target = cabSideWallTarget(station, y);
  return natural + (target.x - natural) * target.weight;
}
/** 運転台の側の内張りの面の式が効く station の終わり（脇窓の後ろの枠の外の線 ＋ 戻す帯）。 */
export const CAB_SIDE_WALL_TO_STATION = Math.max(...cabQuarterWindowCorners().map((corner) => corner.inset)) + CAB_SIDE_PANEL.sillBelowM + CAB_SIDE_PANEL.rearBlendM;

/**
 * 天井の内張りの高さ[m]。屋根の断面を archDropFromRoofM 下げ、そのstationの平面の絞りで横に
 * 縮めた弧（保存車スキャンの横断面、REF-VEH-DEHA200-INTERIOR-LAYOUT の ceilingLining）。
 */
export function ceilingLiningY(station: number, x: number) {
  const { archDropFromRoofM, coveBottomY } = layout.ceilingLining;
  const planScale = shellHalfWidthAt(station, coveBottomY) / bodySideXAt(coveBottomY);
  return bodyRoofYAtX(Math.min(bodySideXAt(coveBottomY), Math.abs(x) / planScale)) - archDropFromRoofM;
}

/** 弧が coveBottomY まで下りる所の半幅。 */
function ceilingCoveHalfWidth(station: number) {
  let low = 0;
  let high = shellHalfWidthAt(station, layout.ceilingLining.coveBottomY);
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const middle = (low + high) / 2;
    if (ceilingLiningY(station, middle) > layout.ceilingLining.coveBottomY) low = middle;
    else high = middle;
  }
  return low;
}

/** 天井の内張り（下向きの1枚の面）。弧の下端から壁までは水平に返す。 */
function ceilingLiningGeometry(stations: number[], tipZ: number) {
  const { coveBottomY } = layout.ceilingLining;
  const arcSteps = 56;
  const positions: number[] = [];
  const uvs: number[] = [];
  stations.forEach((station) => {
    const cove = ceilingCoveHalfWidth(station);
    const wall = linerHalfWidthAt(station, coveBottomY) - 0.006;
    const z = tipZ + station;
    const row: Array<[number, number]> = [[-wall, coveBottomY]];
    // 縁ほど弧が急なので、端を細かく刻む。
    for (let step = 0; step <= arcSteps; step += 1) {
      const x = -cove * Math.cos((Math.PI * step) / arcSteps);
      row.push([x, Math.max(coveBottomY, ceilingLiningY(station, x))]);
    }
    row.push([wall, coveBottomY]);
    row.forEach(([x, y]) => {
      positions.push(x, y, z);
      uvs.push(z, y);
    });
  });
  const columns = arcSteps + 3;
  const indices: number[] = [];
  for (let ring = 0; ring < stations.length - 1; ring += 1) {
    for (let column = 0; column < columns - 1; column += 1) {
      const a = ring * columns + column;
      const b = a + 1;
      const c = a + columns;
      const d = c + 1;
      // xが増える向きとstationが増える向きの外積が下（室内）を向く。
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

/** 妻の室内側の面（GANGWAY.endFaceStation）での室内の面の切り口：壁の内張り（床から天井の弧の下端まで）、
 * 天井の弧の返しと弧。左の床から天井を通って右の床へ。壁の上端と天井の弧の端には段（返し）がある。 */
function gangwayRoomSurfaceOutline() {
  const station = GANGWAY.endFaceStation;
  const floor = INTERIOR_FLOOR_TOP_Y;
  const coveBottom = layout.ceilingLining.coveBottomY;
  const right: THREE.Vector2[] = [];
  for (let k = 0; k <= 30; k += 1) {
    const y = floor - 0.02 + ((coveBottom - (floor - 0.02)) * k) / 30;
    right.push(new THREE.Vector2(linerHalfWidthAt(station, y) - 0.004, y));
  }
  const cove = ceilingCoveHalfWidth(station);
  for (let k = 0; k <= 40; k += 1) {
    const x = cove * (1 - k / 40);
    right.push(new THREE.Vector2(x, Math.max(coveBottom, ceilingLiningY(station, x)) - 0.004));
  }
  return [...right.map((point) => new THREE.Vector2(-point.x, point.y)), ...right.slice(0, -1).reverse()];
}

/**
 * 妻の枠の外の縁（2026-10-28 作者再指摘「車体断面の角の丸みがおかしい。曲線として絶えず一方向に
 * 曲がり、二回微分した値で凸凹しないはず。シャープエッジがある」）：卵形の殻の切り口として、
 * 床から天井の中心まで一方向に曲がる（曲率が正の）一本の曲線。
 *   - 壁は殻の内張りの線を、曲がる向きが変わる所（GANGWAY.roomOutline.inflectionY、曲率0）まで、そこから接線のまっすぐな線を blendFromY まで。
 *     それより上の窓の高さで殻の線はわずかに逆に曲がり、天井の弧の端とは段（返し）でつながって
 *     いた（前の版の開口は、これを内へ寄せて上の角の手前に折れと逆の曲がりが出ていた）。
 *   - そこから天井の弧の上の点（blendToX、作者が撮った保存車の写真6で枠の角の丸みが天井へ入る所）まで、位置・接線・
 *     曲率が両端で連続する五次の曲線（曲率は0から一つの山を越えて弧の値へ）。
 *   - その先は天井の弧。
 * 左の床から天井を通って右の床へ。
 */
function smoothRoomOutline() {
  const station = GANGWAY.endFaceStation;
  const floor = INTERIOR_FLOOR_TOP_Y;
  const coveBottom = layout.ceilingLining.coveBottomY;
  const { inflectionY, blendFromY, blendToX } = GANGWAY.roomOutline;
  const shellX = (y: number) => linerHalfWidthAt(station, y) - 0.004;
  // 殻の線は inflectionY（曲率0）より上で逆に曲がるので、そこからは接線のまっすぐな線で blendFromY
  // まで上げる（2026-10-29 作者「絞り込みの曲率が強すぎる、ある程度はエッジ」：作者が撮った保存車の写真6で枠の側は高く
  // まで立ち、角は狭い範囲で曲がって上は平たい）。殻は外へ逃げるので、まっすぐな線は殻の内に収まる。
  const hi = 0.004;
  const slope = (shellX(inflectionY + hi) - shellX(inflectionY - hi)) / (2 * hi);
  const wallX = (y: number) => (y <= inflectionY ? shellX(y) : shellX(inflectionY) + slope * (y - inflectionY));
  const arcY = (x: number) => Math.max(coveBottom, ceilingLiningY(station, x)) - 0.004;
  const h = 0.004;
  // 壁の終わり：上向きの接線と曲率（右半分を床から上へ、左回り＝正）。
  const p0 = new THREE.Vector2(wallX(blendFromY), blendFromY);
  const d0 = new THREE.Vector2((wallX(blendFromY + h) - wallX(blendFromY - h)) / (2 * h), 1);
  const dd0 = new THREE.Vector2((wallX(blendFromY + h) - 2 * wallX(blendFromY) + wallX(blendFromY - h)) / (h * h), 0);
  // 弧の始まり：中心へ向かう（x が減る）向きの接線と曲率。
  const p1 = new THREE.Vector2(blendToX, arcY(blendToX));
  const d1 = new THREE.Vector2(-1, -(arcY(blendToX + h) - arcY(blendToX - h)) / (2 * h));
  const dd1 = new THREE.Vector2(0, (arcY(blendToX + h) - 2 * arcY(blendToX) + arcY(blendToX - h)) / (h * h));
  const curvature = (d: THREE.Vector2, dd: THREE.Vector2) => (d.x * dd.y - d.y * dd.x) / Math.pow(d.length(), 3);
  const k0 = curvature(d0, dd0);
  const k1 = curvature(d1, dd1);
  const t0 = d0.clone().normalize();
  const t1 = d1.clone().normalize();
  const n0 = new THREE.Vector2(-t0.y, t0.x);
  const n1 = new THREE.Vector2(-t1.y, t1.x);
  // 五次のエルミート曲線。端の速さ L0, L1 は曲率の変化の二乗の積分が最小になるように選ぶ。
  const quintic = (l0: number, l1: number, t: number) => {
    const v0 = t0.clone().multiplyScalar(l0);
    const a0 = n0.clone().multiplyScalar(k0 * l0 * l0);
    const v1 = t1.clone().multiplyScalar(l1);
    const a1 = n1.clone().multiplyScalar(k1 * l1 * l1);
    const t2 = t * t;
    const t3 = t2 * t;
    const t4 = t3 * t;
    const t5 = t4 * t;
    const h0 = 1 - 10 * t3 + 15 * t4 - 6 * t5;
    const h1 = t - 6 * t3 + 8 * t4 - 3 * t5;
    const h2 = 0.5 * t2 - 1.5 * t3 + 1.5 * t4 - 0.5 * t5;
    const h3 = 0.5 * t3 - t4 + 0.5 * t5;
    const h4 = -4 * t3 + 7 * t4 - 3 * t5;
    const h5 = 10 * t3 - 15 * t4 + 6 * t5;
    return new THREE.Vector2(
      h0 * p0.x + h1 * v0.x + h2 * a0.x + h3 * a1.x + h4 * v1.x + h5 * p1.x,
      h0 * p0.y + h1 * v0.y + h2 * a0.y + h3 * a1.y + h4 * v1.y + h5 * p1.y,
    );
  };
  const samples = 200;
  const blendPoints = (l0: number, l1: number) => Array.from({ length: samples + 1 }, (_, k) => quintic(l0, l1, k / samples));
  const turnCurvatures = (points: THREE.Vector2[]) => points.slice(1, -1).map((point, index) => {
    const prev = points[index];
    const next = points[index + 2];
    const a = Math.atan2(point.y - prev.y, point.x - prev.x);
    let turn = Math.atan2(next.y - point.y, next.x - point.x) - a;
    while (turn > Math.PI) turn -= Math.PI * 2;
    while (turn < -Math.PI) turn += Math.PI * 2;
    return { k: turn / (prev.distanceTo(next) / 2), ds: prev.distanceTo(next) / 2 };
  });
  const chord = p0.distanceTo(p1);
  let best = { cost: Infinity, l0: chord, l1: chord };
  for (let i = 0; i <= 24; i += 1) {
    for (let j = 0; j <= 24; j += 1) {
      const l0 = chord * (0.3 + (1.5 * i) / 24);
      const l1 = chord * (0.3 + (1.5 * j) / 24);
      const ks = turnCurvatures(blendPoints(l0, l1));
      if (ks.some(({ k }) => k < 0)) continue;
      let cost = 0;
      for (let index = 1; index < ks.length; index += 1) cost += ((ks[index].k - ks[index - 1].k) ** 2) / Math.max(1e-6, ks[index].ds);
      if (cost < best.cost) best = { cost, l0, l1 };
    }
  }
  const right: THREE.Vector2[] = [];
  for (let k = 0; k < 240; k += 1) {
    const y = floor - 0.02 + ((blendFromY - (floor - 0.02)) * k) / 240;
    right.push(new THREE.Vector2(wallX(y), y));
  }
  right.push(...blendPoints(best.l0, best.l1));
  for (let k = 1; k <= 140; k += 1) {
    const x = blendToX * (1 - k / 140);
    right.push(new THREE.Vector2(x, arcY(x)));
  }
  return [...right.map((point) => new THREE.Vector2(-point.x, point.y)), ...right.slice(0, -1).reverse()];
}

let roomCache: THREE.Vector2[] | null = null;
/** 妻の枠の外の縁（smoothRoomOutline）。開口・妻の枠・外の妻の面はここから作る。 */
export function gangwayRoomOutline() {
  if (!roomCache) roomCache = smoothRoomOutline();
  return roomCache;
}

/**
 * 室内の面の切り口（段のある壁・天井の端）と、妻の枠の外の縁（一方向に曲がる曲線）の間を、妻の
 * 室内側の面 z で塞ぐ灰色の平らな帯。室内の中ほどからの放射ごとに、内は枠の縁、外は二つのうち
 * 遠い方。
 */
function gangwayRoomFillerGeometry(z: number) {
  const smooth = gangwayRoomOutline();
  const surface = gangwayRoomSurfaceOutline();
  const center = new THREE.Vector2(0, 1.55);
  const reach = (path: THREE.Vector2[], direction: THREE.Vector2) => {
    let best = 0;
    for (let index = 0; index < path.length - 1; index += 1) {
      const a = path[index].clone().sub(center);
      const b = path[index + 1].clone().sub(center);
      const e = b.clone().sub(a);
      const denominator = direction.x * e.y - direction.y * e.x;
      if (Math.abs(denominator) < 1e-12) continue;
      const t = (a.x * e.y - a.y * e.x) / denominator;
      const u = (a.x * direction.y - a.y * direction.x) / denominator;
      if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
    }
    return best;
  };
  const positions: number[] = [];
  const indices: number[] = [];
  const steps = 240;
  // 左の床の少し上から頂部を通って右の床の少し上まで（どの放射も二つの輪郭に当たる範囲）。
  // 角度は左下（約220°）から上（90°）を通って右下（約−40°）へ減らしていく。
  const start = Math.atan2(INTERIOR_FLOOR_TOP_Y + 0.03 - center.y, -1.0) + Math.PI * 2;
  const end = Math.atan2(INTERIOR_FLOOR_TOP_Y + 0.03 - center.y, 1.0);
  let last = { inner: 0, outer: 0 };
  for (let k = 0; k <= steps; k += 1) {
    const angle = start - ((start - end) * k) / steps;
    const direction = new THREE.Vector2(Math.cos(angle), Math.sin(angle));
    const hit = reach(smooth, direction);
    const inner = hit > 0 ? hit : last.inner;
    // 外は室内の面の切り口（内張りから4 mm内）よりさらに7 mm外、内張りの裏（外板の内側）まで延ばす。切り口で止めると
    // 内張りとの間の4 mmから車体の裏が細く暗い線に見えていた（作者が撮った保存車の写真6の角は明るい細い線）。
    const outer = hit > 0 ? Math.max(inner, reach(surface, direction)) + 0.007 : last.outer;
    last = { inner, outer };
    positions.push(center.x + direction.x * inner, center.y + direction.y * inner, z);
    positions.push(center.x + direction.x * outer, center.y + direction.y * outer, z);
    if (k > 0) {
      const a = (k - 1) * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(positions.map((_, index) => (index % 3 === 2 ? 0 : positions[index])).filter((_, index) => index % 3 !== 2), 2));
  geometry.setIndex(indices);
  return geometry;
}

let portalCache: THREE.Vector2[] | null = null;
/**
 * 通路の開口：妻の枠の外の縁から、内へ一定の幅 portal.frameWidthM の線（作者が撮った保存車の写真6、GANGWAY.portal）。
 * 外の縁は一方向に曲がる滑らかな曲線で、曲率半径は枠の幅より大きいので、弧長で等間隔に取り直した
 * 点を内向きの法線に沿って寄せれば、開口も一方向に曲がる滑らかな線になる。下は床で切る。
 */
export function gangwayPortalOutline() {
  if (portalCache) return portalCache;
  const width = GANGWAY.portal.frameWidthM;
  const room = gangwayRoomOutline();
  // 弧長で等間隔（約1 cm）に取り直す。
  const lengths = [0];
  for (let index = 1; index < room.length; index += 1) lengths.push(lengths[index - 1] + room[index].distanceTo(room[index - 1]));
  const total = lengths[lengths.length - 1];
  const count = Math.ceil(total / 0.01);
  const even: THREE.Vector2[] = [];
  let segment = 0;
  for (let k = 0; k <= count; k += 1) {
    const at = (total * k) / count;
    while (segment < room.length - 2 && lengths[segment + 1] < at) segment += 1;
    const f = (at - lengths[segment]) / Math.max(1e-12, lengths[segment + 1] - lengths[segment]);
    even.push(room[segment].clone().lerp(room[segment + 1], f));
  }
  // 左の床から天井を通って右の床へ（時計回り）なので、内向きの法線は接線を右へ90°回した向き。
  // 接線は前後3 cmの点から（取り直しの細かな折れを拾わない）。
  const offset = even.map((point, index) => {
    const prev = even[Math.max(0, index - 3)];
    const next = even[Math.min(even.length - 1, index + 3)];
    const tangent = next.clone().sub(prev).normalize();
    return point.clone().add(new THREE.Vector2(tangent.y, -tangent.x).multiplyScalar(width));
  });
  // 床（INTERIOR_FLOOR_TOP_Y）より上だけ、床との交点で切る。
  const floor = INTERIOR_FLOOR_TOP_Y;
  const result: THREE.Vector2[] = [];
  offset.forEach((point, index) => {
    const prev = offset[index - 1];
    if (prev && (prev.y - floor) * (point.y - floor) < 0) {
      const f = (floor - prev.y) / (point.y - prev.y);
      result.push(prev.clone().lerp(point, f));
    }
    if (point.y >= floor) result.push(point);
  });
  portalCache = result;
  return portalCache;
}

/** 第1車体の戸口の station の区間（側ごと、+x が客側）。第2車体は180°回した複製なので同じ。 */
export function doorwayStationRanges() {
  const tipLocalZ = -(CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
  return ([-1, 1] as const).flatMap((side) => sideFeaturesFor(0, side)
    .filter(isDoorFeature)
    .map((feature) => ({ side, from: feature.z - feature.width / 2 - tipLocalZ, to: feature.z + feature.width / 2 - tipLocalZ })));
}

/**
 * 両開き戸の脇の座席の端に立つ箱（seats.endBox）の前後の位置（第1車体、+x が客側）。箱は、座席の区間の
 * endBoxAt が言う端の先に、戸の区画の縁から fromDoorEdgeM 手前に立つ。toward は座席の端から戸口へ向かう
 * station の向き。seatFace〜doorFace が背の高い箱、seatEnd〜seatFace が低い段。
 */
export function seatEndBoxRanges() {
  const box = layout.seats.endBox;
  const doors = doorwayStationRanges();
  const runs = [
    ...layout.seats.passengerSide.map((run) => ({ run, side: 1 as const })),
    ...layout.seats.driverSide.map((run) => ({ run, side: -1 as const })),
  ];
  return runs.flatMap(({ run, side }) => {
    const at = (run as { endBoxAt?: string }).endBoxAt;
    if (at !== "to" && at !== "from") return [];
    const toward = at === "to" ? 1 : -1;
    const seatEnd = at === "to" ? run.to : run.from;
    const edges = doors
      .filter((door) => door.side === side)
      .map((door) => (toward > 0 ? door.from : door.to))
      .filter((edge) => (edge - seatEnd) * toward > 0);
    if (edges.length === 0) throw new Error(`deha200Interior: 座席の端 ${seatEnd} の先に戸口が無い（seats.endBoxAt）`);
    const doorEdge = toward > 0 ? Math.min(...edges) : Math.max(...edges);
    const doorFace = doorEdge - toward * box.fromDoorEdgeM;
    const seatFace = doorFace - toward * box.widthAlongM;
    return [{ side, toward, seatEnd, seatFace, doorFace }];
  });
}

export const EXIT_SIGN_MESH_NAME = "deha200-interior-exit-signs";
/** 作者が撮った保存車の写真 DSC02346 の札を正対に直した絵（scripts/extract-exit-sign.py）。 */
export const EXIT_SIGN_PHOTO_URL = "/tamaden-1969/vehicle/deha200-exit-sign.png";

/**
 * 両開き戸の上の「出口」の札の置き場所（exitSigns）。車体ごとの向き（station は運転台の先から、+x が客側）。
 * 札の中心は、戸の合わせ目から矢印の指す向きへ少し寄り、下の辺は灰の壁とクリームの境のすぐ上。
 * `arrowLeft` は、札を正面から読んだとき矢印が左を指すか：客側（+x）の壁を見ると運転台は左、
 * 運転士の側（−x）の壁を見ると運転台は右にある。
 */
export function exitSignPlacements(body: "front" | "rear") {
  const signs = layout.exitSigns;
  const doubleDoors = doorwayStationRanges().filter((range) => range.to - range.from > 1.2);
  return signs.signs.filter((sign) => sign.body === body).map((sign) => {
    const door = doubleDoors.find((range) => range.side === sign.side);
    if (!door) throw new Error(`deha200Interior: 札を置く両開き戸が無い（side ${sign.side}）`);
    const towardCab = sign.arrow === "towardCab";
    return {
      side: sign.side as -1 | 1,
      station: (door.from + door.to) / 2 + (towardCab ? -1 : 1) * signs.offsetAlongArrowM,
      centerY: layout.colors.lowerWallTopY + signs.bottomAboveLowerWallTopM + signs.heightM / 2,
      arrowLeft: towardCab === (sign.side === 1),
    };
  });
}

/** 窓の上の壁の、室内に見える面の半幅：内張りと、天井の弧（内張りより内へ出る所）の内の方。 */
function upperWallHalfWidthAt(station: number, y: number) {
  const liner = linerHalfWidthAt(station, y);
  const liningY = (x: number) => Math.max(layout.ceilingLining.coveBottomY, ceilingLiningY(station, x)) - 0.004;
  if (liningY(liner) >= y) return liner;
  let low = 0;
  let high = liner;
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const middle = (low + high) / 2;
    if (liningY(middle) > y) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * 札1枚。琺瑯の板なので曲げず、1枚の平らな面で置く：下の辺を壁に当て、上を、天井の弧に当たるまで内へ倒す
 * （模型の壁は札の中ほどの高さで天井の弧へ折れる）。板の裏にできるすき間は、両端を板の地の色の面でふさぐ。
 * 絵は、上の帯（矢印とねじ）と下（字）の2枚に分け、矢印が右を指す札では上の帯だけ左右に返す（字は返さない）。
 */
function exitSignGeometry(sign: ReturnType<typeof exitSignPlacements>[number], tipZ: number) {
  const { widthM, heightM, proudM, arrowBandHeightM } = layout.exitSigns;
  const { side, station, centerY, arrowLeft } = sign;
  const bottomY = centerY - heightM / 2;
  const wallAt = (y: number) => upperWallHalfWidthAt(station, y) - proudM;
  const bottomX = wallAt(bottomY);
  // 板が壁の面より外へ出ない、いちばん小さい倒れ。
  const steps = 12;
  let lean = 0;
  const clears = () => {
    for (let step = 1; step <= steps; step += 1) {
      const t = (heightM * step) / steps;
      if (bottomX - t * Math.sin(lean) > wallAt(bottomY + t * Math.cos(lean)) + 1e-5) return false;
    }
    return true;
  };
  while (!clears() && lean < Math.PI / 3) lean += THREE.MathUtils.degToRad(0.25);
  // 読む向きの右は、客側（+x）の壁では連接の側（station が増える向き）、運転士の側では運転台の側。
  const at = (u: number, v: number, onWall = false) => {
    const y = bottomY + v * heightM * Math.cos(lean);
    const x = onWall ? upperWallHalfWidthAt(station, y) - 0.0003 : bottomX - v * heightM * Math.sin(lean);
    return [side * x, y, tipZ + station + (u - 0.5) * widthM * side];
  };
  const split = 1 - arrowBandHeightM / heightM;
  const positions: number[] = [];
  const uvs: number[] = [];
  // どちらの壁でも、この順で室内から見て表になる（読む向きの右は、客側で +z、運転士の側で −z）。
  const quad = (v0: number, v1: number, flip: boolean) => {
    for (const [u, v] of [[0, v0], [1, v0], [1, v1], [0, v0], [1, v1], [0, v1]]) {
      positions.push(...at(u, v));
      uvs.push(flip ? 1 - u : u, v);
    }
  };
  quad(0, split, false);
  quad(split, 1, !arrowLeft);
  // 両端のふさぎ：板の端の線と、その真裏の壁の線の間。絵の、何も描いていない白い所を引く。
  for (const u of [0, 1]) {
    for (let step = 0; step < steps; step += 1) {
      const v0 = step / steps;
      const v1 = (step + 1) / steps;
      const corners = [at(u, v0), at(u, v0, true), at(u, v1, true), at(u, v0), at(u, v1, true), at(u, v1)];
      for (const corner of u === 0 ? corners : corners.reverse()) {
        positions.push(...corner);
        uvs.push(0.5, split - 0.02);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 札の材質。絵を読み込むまでと読めないときは、字の無い白い板のまま（端末の書体で代わりの字を描かない）。
 * ほかの内装と同じ補いの光を持たせる。
 */
export function createExitSignMaterial() {
  const material = withRecipe(standard("deha200-interior-exit-sign", 0xf1efe8, 0.3), "exit-sign");
  if (typeof document === "undefined" || typeof Image === "undefined") return material;
  new THREE.TextureLoader().load(dataUrl(EXIT_SIGN_PHOTO_URL), (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    material.color.set(0xffffff);
    material.emissive.set(0xffffff);
    material.map = texture;
    material.emissiveMap = texture;
    material.needsUpdate = true;
  });
  return material;
}

/** 車体の平面の絞りに沿うよう、stationの刻みを細かくする。全幅区間は両端だけ。 */
export function stationSamples(from: number, to: number, step = 0.15) {
  const taperEnd = 3.6;
  const samples = [from];
  for (let station = from + step; station < Math.min(to, taperEnd); station += step) samples.push(station);
  samples.push(to);
  return samples;
}

export type SectionPoint = readonly [number, number];

/**
 * stationごとの凸多角形の断面（x, y）を長手方向へ掃引した閉じた立体。
 * 面の向きは断面の重心から外へ向くように三角形ごとに揃える（巻き方向を
 * 断面の定義に依存させない）。
 */
export function sweepSection(stations: number[], tipZ: number, sectionAt: (station: number) => SectionPoint[]) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const rings = stations.map((station) => sectionAt(station).map(([x, y]) => new THREE.Vector3(x, y, tipZ + station)));
  const centroidOf = (ring: THREE.Vector3[]) => ring.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / ring.length);
  const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, inside: THREE.Vector3) => {
    const normal = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
    const center = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    const ordered = normal.dot(center.sub(inside)) >= 0 ? [a, b, c] : [a, c, b];
    ordered.forEach((point) => {
      positions.push(point.x, point.y, point.z);
      uvs.push(point.z, point.y);
    });
  };
  for (let index = 0; index < rings.length - 1; index += 1) {
    const ringA = rings[index];
    const ringB = rings[index + 1];
    const inside = centroidOf(ringA).add(centroidOf(ringB)).multiplyScalar(0.5);
    for (let corner = 0; corner < ringA.length; corner += 1) {
      const next = (corner + 1) % ringA.length;
      push(ringA[corner], ringA[next], ringB[next], inside);
      push(ringA[corner], ringB[next], ringB[corner], inside);
    }
  }
  [rings[0], rings[rings.length - 1]].forEach((ring, end) => {
    const center = centroidOf(ring);
    const inside = center.clone().add(new THREE.Vector3(0, 0, end === 0 ? 1 : -1));
    for (let corner = 1; corner < ring.length - 1; corner += 1) push(ring[0], ring[corner], ring[corner + 1], inside);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 断面の輪（頂点の数は同じ）を順につないだ閉じた立体。輪は平面でなくてよく、並ぶ向きも問わない（座面の縁を
 * 輪郭に沿って回す、背ずりの板を斜めに置く）。つぶれた三角形（丸みの内側で点が重なる所）は捨てる。面の向きは、
 * 立体の体積の符号から一度で決める（三角形ごとに重心との向きで決めると、細い立体で一部が裏返る）。
 * creaseDeg を渡すと、向きの近い面どうしの法線をならす（丸みが刻みの縞に見えない）。
 */
export function loftRings(rings: THREE.Vector3[][], creaseDeg?: number) {
  const triangles: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [];
  const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    if (new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).lengthSq() > 1e-18) triangles.push([a, b, c]);
  };
  for (let index = 0; index < rings.length - 1; index += 1) {
    const ringA = rings[index];
    const ringB = rings[index + 1];
    for (let corner = 0; corner < ringA.length; corner += 1) {
      const next = (corner + 1) % ringA.length;
      push(ringA[corner], ringA[next], ringB[next]);
      push(ringA[corner], ringB[next], ringB[corner]);
    }
  }
  const first = rings[0];
  const last = rings[rings.length - 1];
  for (let corner = 1; corner < first.length - 1; corner += 1) {
    push(first[0], first[corner + 1], first[corner]);
    push(last[0], last[corner], last[corner + 1]);
  }
  const volume = triangles.reduce((sum, [a, b, c]) => sum + a.dot(new THREE.Vector3().crossVectors(b, c)), 0);
  const positions = triangles.flatMap(([a, b, c]) => (volume >= 0 ? [a, b, c] : [a, c, b]).flatMap((point) => [point.x, point.y, point.z]));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  if (creaseDeg === undefined) return geometry;
  // 同じ位置の頂点の法線を、向きの近い面（crease より小さい角）どうしで、面の広さの重みでならす。
  // （three の toCreasedNormals は、頂点を 1 cm の升目でまとめるので、刻みの細かい丸みでは縞が出る。）
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const faces: THREE.Vector3[] = [];
  const byPlace = new Map<string, number[]>();
  for (let index = 0; index < position.count; index += 1) {
    if (index % 3 === 0) {
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, index + k));
      faces.push(new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)));
    }
    const key = `${Math.round(position.getX(index) * 1e5)},${Math.round(position.getY(index) * 1e5)},${Math.round(position.getZ(index) * 1e5)}`;
    const list = byPlace.get(key);
    if (list) list.push(index);
    else byPlace.set(key, [index]);
  }
  const units = faces.map((face) => face.clone().normalize());
  const limit = Math.cos((creaseDeg * Math.PI) / 180);
  byPlace.forEach((list) => {
    list.forEach((index) => {
      const own = units[Math.floor(index / 3)];
      const sum = new THREE.Vector3();
      list.forEach((other) => {
        if (own.dot(units[Math.floor(other / 3)]) >= limit) sum.add(faces[Math.floor(other / 3)]);
      });
      sum.normalize();
      normal.setXYZ(index, sum.x, sum.y, sum.z);
    });
  });
  normal.needsUpdate = true;
  return geometry;
}

/** 壁から内側への距離dと高さyで書いた断面を、壁に沿って掃引する（座席・網棚）。 */
function sweepAlongWall(side: 1 | -1, stations: number[], tipZ: number, profile: SectionPoint[]) {
  return sweepSection(stations, tipZ, (station) =>
    profile.map(([inward, y]) => [side * (linerHalfWidthAt(station, y) - inward), y] as const));
}

/** 材質ごとにgeometryを集め、最後に1つへまとめる。 */
class MaterialBatch {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(material: THREE.Material, geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4) {
    let part = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(part.attributes)) {
      if (name !== "position" && name !== "normal" && name !== "uv" && name !== "color") part.deleteAttribute(name);
    }
    if (!part.getAttribute("normal")) part.computeVertexNormals();
    if (!part.getAttribute("uv")) {
      part = part.clone();
      part.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((part.getAttribute("position").count) * 2), 2));
    }
    if (matrix) part.applyMatrix4(matrix);
    const list = this.parts.get(material) ?? [];
    list.push(part);
    this.parts.set(material, list);
  }

  /** これまでに集めた頂点の数。次に足す部品は、まとめた形のこの番号から始まる。 */
  vertexCount(material: THREE.Material) {
    return (this.parts.get(material) ?? []).reduce((sum, geometry) => sum + geometry.getAttribute("position").count, 0);
  }

  addAt(material: THREE.Material, geometry: THREE.BufferGeometry, position: THREE.Vector3Like, rotation: THREE.Euler = new THREE.Euler()) {
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(position.x, position.y, position.z),
      new THREE.Quaternion().setFromEuler(rotation),
      new THREE.Vector3(1, 1, 1),
    );
    this.add(material, geometry, matrix);
  }

  build(parent: THREE.Object3D, name: string, partClassOf: (material: THREE.Material) => string) {
    for (const [material, geometries] of this.parts) {
      // 頂点の色（縁の明るさ）を持つ部品が1つでもあれば、ほかの部品には白（1）を持たせてまとめる。
      if (geometries.some((g) => g.getAttribute("color"))) {
        for (const g of geometries) {
          if (!g.getAttribute("color")) g.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute("position").count * 3).fill(1), 3));
        }
      }
      const merged = mergeGeometries(geometries, false);
      if (!merged) throw new Error(`deha200Interior: ${name} の geometry をまとめられない`);
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = `${name}-${material.name}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.partClass = partClassOf(material);
      mesh.userData.materialId = material.name;
      parent.add(mesh);
    }
  }
}

/**
 * 車内の明るさの補い（2026-10-25 作者指摘「車内が全部グレーに見える」）。車内は太陽の影の中で
 * 青い空の光しか受けず、アイボリーの壁も灰も同じ青灰色（#747e84）に沈んでいた。作者が撮った保存車の写真2・3
 * では壁と天井は暖かいクリーム色。蛍光灯と窓からの照り返しの代わりに、材質の色そのものを少し
 * 自ら光らせる（光源を足すと車外にも効き、影も増えるので使わない）。
 * 2026-10-29：空の光を INTERIOR_SKY_LIGHT へ絞ったぶん、0.4→1.2 にして明るさを前と同じくらいに
 * 戻した（作者が撮った保存車の写真3・2と同じ構図の描画で天井・柱の明るさがほぼ同じ）。材質の色は変えていない。
 */
export const INTERIOR_FILL_INTENSITY = 1.2;
/**
 * 車内の材質が受ける空の光（環境map）の強さ。屋外の scene.environmentIntensity は0.4。
 * 車内は車体に囲まれ、窓からしか空が見えないのに、環境mapは遮られずに全方向から当たり、
 * 壁も天井も青みを帯びて色の差が消えていた（2026-10-29 作者指摘「床・窓・天井の塗り分けが
 * 写真に則していない」）。three.js r185 では、材質の envMapIntensity は材質自身に envMap が
 * あるときだけ効き、scene.environment だけのときは scene.environmentIntensity が使われる。
 * そのため TrainSimulator が車内の材質に環境mapを直接持たせる（interiorSkyMaterials）。
 */
export const INTERIOR_SKY_LIGHT = 0.1;
/**
 * 床の合わせ目の陰（cornerShading）：床に重ねる薄い板に、頂点の色で明るさを持たせる。車体の contact shade の材質
 * （deha200Relief.ts の createContactShadeMaterial）で描くと、下の床の色に掛かる。第1車体の座標（第2車体は 180°回す）。
 *   (1) 壁の裾・戸口の敷居の縁・蹴込みが床に当たる線に沿う、細い濃い線（floorJoin）。
 *   (2) 座面の張り出しが、近い側の蛍光灯を遮る床の帯（seatOverhang）。帯の縁は、蛍光灯の列（interiorLampLine）から
 *       座面の断面（seats.cushion.surfacePoints）へ引いた接線が床に落ちる所で、灯具や座面を直せば一緒に動く。
 * 作っていない所：座席の端の箱・段・巾木の足もと、運転台の箱と机の足もと、連接部。
 */
export function interiorCornerShadeGeometry(tipZ: number) {
  const shading = layout.cornerShading;
  const seats = layout.seats;
  const floorY = INTERIOR_FLOOR_TOP_Y;
  // 床の点検蓋の枠（床から 3 mm、皿ねじの頭はその少し上）より上に置く。
  const y = floorY + FLOOR_HATCHES.frame.raiseM + 0.0005;
  const quads = new ShadedQuads();
  const up = [0, 1, 0];
  const zAt = (station: number) => tipZ + station;
  const doors = doorwayStationRanges();
  // 内張りの面は、linerHalfWidthAt より 4 mm 内（ほかの部品が壁に当てるときと同じ寄せ）。
  const wallFootX = (station: number) => linerHalfWidthAt(station, floorY) - 0.004;
  const kickFaceX = (station: number) => linerHalfWidthAt(station, floorY + seats.cushionTopAboveFloorM) - seats.kick.faceFromLinerM;
  /** 線（edgeX：車体の中心からの距離）から通路の側へ、stops の幅の帯を station a〜b に置く。 */
  const along = (side: 1 | -1, a: number, b: number, edgeX: (station: number) => number, stops: ShadeStops) => {
    if (b - a < 1e-4) return;
    const stations = stationSamples(a, b);
    for (let i = 0; i < stations.length - 1; i += 1) {
      const [s0, s1] = [stations[i], stations[i + 1]];
      for (let n = 0; n < stops.length - 1; n += 1) {
        const [p, q] = [stops[n], stops[n + 1]];
        quads.quad([
          [side * (edgeX(s0) - p.atM), y, zAt(s0)], [side * (edgeX(s1) - p.atM), y, zAt(s1)],
          [side * (edgeX(s1) - q.atM), y, zAt(s1)], [side * (edgeX(s0) - q.atM), y, zAt(s0)],
        ], up, [p.shade, p.shade, q.shade, q.shade]);
      }
    }
  };
  // 近い側の蛍光灯から座面の断面へ引いた接線が、床に落ちる所（内張りからの距離。いちばん通路の側）。
  const lamp = interiorLampLine();
  const shadowEdgeFromLiner = (station: number) => {
    const liner = linerHalfWidthAt(station, floorY + seats.cushionTopAboveFloorM);
    return Math.max(...seats.cushion.surfacePoints.map(([inward, above]) => {
      const x = liner - inward;
      return liner - (x + ((x - lamp.xM) * above) / (lamp.yM - floorY - above));
    }));
  };
  const overhang = shading.seatOverhang;
  ([[1, seats.passengerSide], [-1, seats.driverSide]] as const).forEach(([side, runs]) => {
    const inset = (end: string) => (end.endsWith("door") ? seats.kick.doorEndInsetM : 0);
    runs.forEach((run) => {
      const from = run.from + inset(run.fromEnd);
      const to = run.to - inset(run.toEnd);
      along(side, from, to, kickFaceX, shading.floorJoin.shade);
      // 帯：蹴込みの面から影の縁の手前までは core、縁をはさむ penumbraM で 1 へ戻る。
      const sample = (from + to) / 2;
      const width = shadowEdgeFromLiner(sample) - seats.kick.faceFromLinerM;
      if (width > overhang.penumbraM) {
        along(side, from, to, kickFaceX, [
          { atM: 0, shade: overhang.shade },
          { atM: width - overhang.penumbraM / 2, shade: overhang.shade },
          { atM: width + overhang.penumbraM / 2, shade: 1 },
        ]);
      }
      // 扉の脇の端：蹴込みの面から壁へ戻る斜めの板の足もと。
      ([[run.fromEnd, from, run.from, -1], [run.toEnd, to, run.to, 1]] as const).forEach(([end, faceEnd, seatEnd, outward]) => {
        if (!end.endsWith("door")) return;
        const wallStation = seatEnd - outward * seats.kick.doorEndWallInsetM;
        const p0 = [kickFaceX(faceEnd), faceEnd];
        const p1 = [wallFootX(wallStation), wallStation];
        const stops = shading.floorJoin.shade;
        for (let n = 0; n < stops.length - 1; n += 1) {
          const [p, q] = [stops[n], stops[n + 1]];
          quads.quad([
            [side * p0[0], y, zAt(p0[1] + outward * p.atM)], [side * p1[0], y, zAt(p1[1] + outward * p.atM)],
            [side * p1[0], y, zAt(p1[1] + outward * q.atM)], [side * p0[0], y, zAt(p0[1] + outward * q.atM)],
          ], up, [p.shade, p.shade, q.shade, q.shade]);
        }
      });
    });
    // 座席の無い所の壁の裾と、戸口の敷居の縁（壁の裾と同じ線の上にある）。運転士の側は、片開き戸の戸口から。
    const sorted = [...runs].sort((a, b) => a.from - b.from);
    const first = Math.min(...doors.filter((door) => door.side === side).map((door) => door.from));
    const gaps: Array<[number, number]> = [];
    if (first < sorted[0].from) gaps.push([first, sorted[0].from + seats.kick.doorEndWallInsetM]);
    for (let k = 0; k < sorted.length - 1; k += 1) gaps.push([sorted[k].to - seats.kick.doorEndWallInsetM, sorted[k + 1].from + seats.kick.doorEndWallInsetM]);
    gaps.forEach(([a, b]) => along(side, a, b, wallFootX, shading.floorJoin.shade));
  });
  return quads.geometry();
}

/** 磨いたステンレス（握り棒・肘掛け・仕切りのパイプ・戸の脇の握り棒）。 */
export const POLISHED_STAINLESS = 0xe1e4e2;

/**
 * 蛍光灯の列の位置（車体の座標、左右対称の2本）。灯具を置く所（createDeha200Interior の「灯具」）、床の映り込み、
 * 壁と天井の陰影が、みなここを読む。蛍光灯の位置や本数は考証の途中（作者 2026-12-23）。灯具を直すときは、ここも
 * 一緒に直す（列が2本でなくなるなら、nodeMaterialHooks.ts の applyLampShadeNodes・applyFloorGlossNodes の式も）。
 */
export function interiorLampLine() {
  const xM = layout.ceilingLamps.centerFromCenterlineM;
  return { xM, yM: ceilingLiningY(5, xM) - lampTubeDropM() };
}

/** 蛍光灯の管の芯が、天井の面から下がる量（帯の厚さ＋受け口の丈の中）。 */
function lampTubeDropM() {
  const lamps = layout.ceilingLamps;
  return lamps.strip.dropM + lamps.socket.dropM - lamps.tubeRadiusM - 0.004;
}

/**
 * 蛍光灯の管の station の区間（片側の列。左右とも同じ）。管は列の上に間をあけて並ぶ（ceilingLamps）。
 * 灯具、床の映り込み、壁と天井の陰影が読む。座面の下の床の帯（cornerShading.seatOverhang）は、列を切れ目のない線として扱う。
 */
export function interiorLampTubeStations() {
  const lamps = layout.ceilingLamps;
  return Array.from({ length: lamps.tubesPerSide }, (_, index) => {
    const from = lamps.firstTubeFromStation + lamps.pitchM * index;
    return { from, to: from + lamps.tubeLengthM };
  });
}

/** 灯具の帯の、station from〜to の区間の座：その間で一番低い天井の面と、その傾き・下向きの法線。 */
function lampSeat(x: number, from: number, to: number) {
  const middle = (from + to) / 2;
  const surfaceY = Math.min(ceilingLiningY(from, x), ceilingLiningY(middle, x), ceilingLiningY(to, x));
  const slope = Math.atan2(ceilingLiningY(middle, x + 0.02) - ceilingLiningY(middle, x - 0.02), 0.04);
  return { middle, surfaceY, slope, normal: new THREE.Vector2(Math.sin(slope), -Math.cos(slope)) };
}

/**
 * 灯具の帯の割り（片側の列。左右とも同じ）。管と管の間は3枚の板の継ぎで、まん中の板に丸い頭のねじ4本と
 * 緑の小さな受け、両端の板にねじ1対（ceilingLamps.strip.joints）。帯の箱は継ぎ目で切り、天井の弧の変わる所で
 * 浮かないよう、長い区間は 0.5 m 以下に分ける。
 */
function lampStripPlan() {
  const strip = layout.ceilingLamps.strip;
  const joints = strip.joints;
  const tubes = interiorLampTubeStations();
  const seams: number[] = [];
  const screws: Array<{ station: number; across: number }> = [];
  const spareSockets: number[] = [];
  const screwAcross = strip.widthM / 2 - joints.screw.fromEdgeM;
  for (let k = 0; k < tubes.length - 1; k += 1) {
    const first = tubes[k].to + joints.seamFromTubeEndM;
    const second = tubes[k + 1].from - joints.seamFromTubeEndM;
    seams.push(first, second);
    spareSockets.push((first + second) / 2);
    for (const across of [-screwAcross, screwAcross]) {
      for (const station of [first - joints.screw.endPlateFromSeamM, first + joints.screw.fromSeamM, second - joints.screw.fromSeamM, second + joints.screw.endPlateFromSeamM]) screws.push({ station, across });
    }
  }
  const pieces: Array<{ from: number; to: number }> = [];
  const cuts = [strip.fromStation, ...seams, strip.toStation];
  for (let k = 0; k < cuts.length - 1; k += 1) {
    const count = Math.ceil((cuts[k + 1] - cuts[k]) / 0.5);
    for (let n = 0; n < count; n += 1) pieces.push({ from: cuts[k] + ((cuts[k + 1] - cuts[k]) * n) / count, to: cuts[k] + ((cuts[k + 1] - cuts[k]) * (n + 1)) / count });
  }
  /** 帯の面の上の点：列の中心 x から帯の幅の向きへ across、天井の面から下へ below。near は、継ぎ目のどちら側の板に乗せるか。 */
  const at = (x: number, station: number, across: number, below: number, near = station) => {
    const piece = pieces.find((candidate) => near >= candidate.from && near <= candidate.to) ?? pieces[pieces.length - 1];
    const seat = lampSeat(x, piece.from, piece.to);
    return {
      seat,
      point: [x + Math.cos(seat.slope) * across + seat.normal.x * below, seat.surfaceY + Math.sin(seat.slope) * across + seat.normal.y * below, station] as [number, number, number],
    };
  };
  return { seams, screws, spareSockets, pieces, at };
}

/**
 * 灯具の帯の継ぎ目・ねじの頭・緑の受けの明暗（ceilingLamps.strip.joints）。帯の面に重ねる薄い板に頂点の色を持たせ、
 * 車体の contact shade の材質（deha200Relief.ts の createContactShadeMaterial）で描くと、下のアイボリーに掛かる。
 * 車内の面は向きで明るさが変わらないので、継ぎ目の小口の明るい筋も、ねじの頭の影も、こうしないと画に出ない。
 * 緑の受けは、アイボリーの形（createDeha200Interior の「灯具」）に、色を掛ける薄い殻を重ねる。
 * 第1車体の座標（第2車体は 180°回す）。
 */
export function interiorLampStripShadeGeometry(tipZ: number) {
  const lamps = layout.ceilingLamps;
  const joints = lamps.strip.joints;
  const plan = lampStripPlan();
  const quads = new ShadedQuads();
  const shells: THREE.BufferGeometry[] = [];
  const lift = 0.0004;
  const half = lamps.strip.widthM / 2;
  const lampX = interiorLampLine().xM;
  [-lampX, lampX].forEach((x) => {
    const on = (station: number, across: number, below: number, near = station) => {
      const { point } = plan.at(x, station, across, below, near);
      return [point[0], point[1], tipZ + point[2]];
    };
    const down = (station: number) => {
      const { seat } = plan.at(x, station, 0, 0);
      return [seat.normal.x, seat.normal.y, 0];
    };
    // 継ぎ目：板の小口の明るい筋と、その脇の細い暗い線。継ぎ目の前後で、それぞれの板の面に乗せる。
    plan.seams.forEach((seam) => {
      const stops = joints.seamShade;
      for (let n = 0; n < stops.length - 1; n += 1) {
        const [p, q] = [stops[n], stops[n + 1]];
        const near = seam + Math.sign((p.atM + q.atM) / 2) * 0.001;
        quads.quad([
          on(seam + p.atM, -half, lamps.strip.dropM + lift, near), on(seam + p.atM, half, lamps.strip.dropM + lift, near),
          on(seam + q.atM, half, lamps.strip.dropM + lift, near), on(seam + q.atM, -half, lamps.strip.dropM + lift, near),
        ], down(near), [p.shade, p.shade, q.shade, q.shade]);
      }
    });
    // 頭のまわりの影：中心が濃く、縁で 1 に戻る八角の板。中心は頭（緑の受けはつば）に隠れる。
    const halo = (station: number, across: number, radius: number, shade: number) => {
      const rim = Array.from({ length: 8 }, (_, k) => on(station + Math.cos((k * Math.PI) / 4) * radius, across + Math.sin((k * Math.PI) / 4) * radius, lamps.strip.dropM + lift, station));
      const centre = on(station, across, lamps.strip.dropM + lift);
      for (let k = 0; k < 8; k += 2) quads.quad([centre, rim[k], rim[k + 1], rim[(k + 2) % 8]], down(station), [shade, 1, 1, 1]);
    };
    plan.screws.forEach(({ station, across }) => halo(station, across, joints.screw.haloRadiusM, joints.screw.haloShade));
    plan.spareSockets.forEach((station) => {
      const socket = joints.spareSocket;
      halo(station, 0, socket.haloRadiusM, socket.haloShade);
      // 緑の殻：胴の少し外。下の蓋は口の暗い穴。
      const shell = new THREE.CylinderGeometry(socket.topRadiusM + 0.0003, socket.bottomRadiusM + 0.0003, socket.lengthM + 0.0003, 14).toNonIndexed();
      shell.deleteAttribute("uv");
      const normal = shell.getAttribute("normal");
      const color = new Float32Array(normal.count * 3);
      for (let k = 0; k < normal.count; k += 1) {
        const mouth = normal.getY(k) < -0.5;
        color.set(mouth ? [socket.mouthShade, socket.mouthShade, socket.mouthShade] : socket.tint, k * 3);
      }
      shell.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
      const { seat } = plan.at(x, station, 0, 0);
      const centre = on(station, 0, lamps.strip.dropM + socket.flangeDropM + socket.lengthM / 2);
      shell.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(centre[0], centre[1], centre[2]), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, seat.slope)), new THREE.Vector3(1, 1, 1)));
      shells.push(shell);
    });
  });
  const merged = mergeGeometries([quads.geometry(), ...shells], false);
  if (!merged) throw new Error("deha200Interior: 灯具の帯の明暗の geometry をまとめられない");
  return merged;
}

/**
 * 管の区間を、描く側（nodeMaterialHooks.ts の LampTubeRuns）へ渡す形にする。面の station は、連接の中心から車体の
 * 先端までの距離から |z| を引いて読む。
 */
function interiorLampTubeRuns() {
  return {
    tipDistanceM: CAR_CENTER_OFFSET + CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS,
    stations: interiorLampTubeStations().map(({ from, to }) => [from, to] as [number, number]),
  };
}

/**
 * 壁と天井に、蛍光灯の列からの距離と面の向きの明るさを入れる（nodeMaterialHooks.ts の applyLampShadeNodes）。
 * 値は ceilingLamps.light.shade。alongTubes を false にすると、管の切れ目を入れない（自分の原点で動く戸板。
 * z が車体の座標でない）。
 */
export function interiorLampShade({ alongTubes = true } = {}) {
  const lamp = interiorLampLine();
  const shade = layout.ceilingLamps.light.shade;
  return {
    lampShade: {
      lampXM: lamp.xM, lampYM: lamp.yM, softenM: shade.softenM, referenceXM: shade.referenceXM, referenceYM: shade.referenceYM,
      ambient: shade.ambient, strength: shade.strength, min: shade.min, max: shade.max,
      ...(alongTubes ? { tubes: interiorLampTubeRuns() } : {}),
    },
  };
}

/**
 * 窓から入る外の光（nodeMaterialHooks.ts の applyWindowLightNodes）。試し（2026-12-23）：強さと割合は置いた値（assumed）。
 * 窓の高さは、車内から見えるガラス（sideWindowInnerFrame、約 1.41〜2.25 m）。
 */
export function interiorWindowLight() {
  return { windowLight: { windowXM: 1.06, windowBottomYM: 1.41, windowTopYM: 2.25, strength: 0.45, sunSideGain: 0.35, upwardShare: 0.3, softenM: 0.25, tint: [0.96, 1, 1.06] } };
}

function standard(name: string, color: string | number, roughness: number, metalness = 0, extra: THREE.MeshStandardMaterialParameters = {}) {
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    side: THREE.FrontSide,
    emissive: color,
    emissiveIntensity: INTERIOR_FILL_INTENSITY,
    ...extra,
  });
  material.name = name;
  return material;
}

/**
 * 網棚の網（作者が撮った保存車の写真2）：結び目のある紐の菱目。紐の外は透明（alphaTestで抜く）。1枚が菱目1つ分で、
 * uv はメートル（repeat = 1/目の大きさ）。fillRect だけで描く（検査の簡易canvasでも動く）。
 */
export function createRackNetTexture() {
  if (typeof document === "undefined") return null;
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = layout.luggageRack.netColor;
  // 2本の対角の紐（太さ約3画素＝約3 mm）。
  for (let i = 0; i < size; i += 1) {
    context.fillRect(i - 1, i - 1, 3, 3);
    context.fillRect(size - 1 - i - 1, i - 1, 3, 3);
  }
  // 交点の結び目（少し暗く太い）。
  context.fillStyle = "#4a4632";
  [[0, 0], [size, 0], [0, size], [size, size], [size / 2, size / 2]].forEach(([x, y]) => context.fillRect(x - 4, y - 4, 8, 8));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1 / layout.luggageRack.meshPitchM, 1 / layout.luggageRack.meshPitchM);
  return withRecipe(map, "rack-net");
}

/**
 * 座席の蹴込みの絵（seats.kick）。1枚に、エキスパンドメタルの網（銀の塗りの地に、横に長いレンズ形の穴が千鳥に並ぶ）と、
 * 枠・赤い枠・口の中・帯の縁の線の4つの無地の帯を持つ。材質を増やさないため（内装の draw call）。
 * 横は網目1つ分でくり返す。縦はくり返さず、下から KICK_MAP.meshRows 段の網、その上に3つの帯。
 * fillRect だけで描く（検査の簡易canvasでも動く）。uv は kickUv が付ける。
 */
const KICK_MAP = { width: 96, cell: 16, meshRows: 32, band: 32 };
const KICK_BANDS = ["frame", "red", "dark", "line"] as const;
const KICK_MAP_HEIGHT = KICK_MAP.cell * KICK_MAP.meshRows + KICK_MAP.band * KICK_BANDS.length;
export function createKickPlateTexture() {
  if (typeof document === "undefined") return null;
  const kick = layout.seats.kick;
  const mesh = kick.mesh;
  const { width, cell, meshRows, band } = KICK_MAP;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = KICK_MAP_HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) return null;
  // 上から：帯の縁の線、口の中、赤い枠、枠（canvas の上が v=1）。
  const colors = { frame: kick.frameColor, red: kick.redFrame.color, dark: mesh.holeColor, line: kick.stripEdgeLineColor };
  [...KICK_BANDS].reverse().forEach((name, index) => {
    context.fillStyle = colors[name];
    context.fillRect(0, index * band, width, band);
  });
  const top = band * KICK_BANDS.length;
  context.fillStyle = mesh.strandColor;
  context.fillRect(0, top, width, cell * meshRows);
  context.fillStyle = mesh.holeColor;
  const a = (mesh.holeLongM / mesh.longPitchM) * width * 0.5;
  const b = (mesh.holeShortM / mesh.shortPitchM) * cell * 0.5;
  // レンズ形（2つの弧の間）を、横の短い帯の積み重ねで塗る。網の帯の外へは出さない。
  const lens = (cx: number, cy: number) => {
    for (let dy = -Math.floor(b); dy <= Math.floor(b); dy += 1) {
      const y = cy + dy;
      if (y < top || y >= KICK_MAP_HEIGHT) continue;
      const half = a * (1 - Math.abs(dy) / (b + 0.5)) ** 0.9;
      context.fillRect(cx - half, y, half * 2, 1);
    }
  };
  for (let row = 0; row <= meshRows; row += 1) {
    const y = top + row * cell;
    [0, width].forEach((x) => lens(x, y));
    if (row < meshRows) lens(width / 2, y + cell / 2);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.repeat.set(1 / mesh.longPitchM, 1);
  return withRecipe(map, "kick-plate");
}

/** 蹴込みの部品の uv。"mesh" は網（床からの高さで縦を決める）、ほかは無地の帯の1点（面の中で uv が変わらない）。 */
function kickUv(geometry: THREE.BufferGeometry, part: "mesh" | (typeof KICK_BANDS)[number], floorY = 0) {
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  const meshSpan = (KICK_MAP.cell * KICK_MAP.meshRows) / KICK_MAP_HEIGHT;
  const bandV = meshSpan + ((KICK_BANDS.indexOf(part as (typeof KICK_BANDS)[number]) + 0.5) * KICK_MAP.band) / KICK_MAP_HEIGHT;
  for (let index = 0; index < position.count; index += 1) {
    if (part === "mesh") {
      uv[index * 2] = position.getZ(index);
      uv[index * 2 + 1] = Math.min(1, Math.max(0, (position.getY(index) - floorY) / (layout.seats.kick.mesh.shortPitchM * KICK_MAP.meshRows))) * meshSpan;
    } else {
      uv[index * 2] = 0;
      uv[index * 2 + 1] = bandV;
    }
  }
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return geometry;
}

/** 内張りの塗り分けの絵の列（uv1 の u）。左の列が客室と運転台の右、右の列が運転台の運転士の側。 */
export const INTERIOR_LINER_U = 0.25;
export const INTERIOR_LINER_CAB_U = 0.75;
/** 運転台の運転士の側（内張りを上まで灰にする範囲）：仕切の上の板より前の、車体の中心より運転士の側。 */
export function isCabDriverSideLiner(station: number, driverSideX: number) {
  return station < layout.cab.partitionFrame.posts[0][1] + 0.02 && driverSideX > 0.03;
}

/**
 * 内張り（外板geometryの裏面）の塗り分け。床から窓と扉の枠の上の縁までが灰（窓の間の柱も）、
 * その上の窓上の壁と天井がクリーム（作者が撮った保存車の写真2・3・6、colors.lowerWallTopY）。
 */
export function createInteriorLinerTexture(anisotropy = 1) {
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = 8;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  for (let row = 0; row < height; row += 1) {
    const y = bodyPaintHeightAtTextureV(row / (height - 1));
    context.fillStyle = y < layout.colors.lowerWallTopY ? layout.colors.lowerWall : layout.colors.upperWallAndCeiling;
    context.fillRect(0, height - 1 - row, 4, 1);
    // 右の列（u = INTERIOR_LINER_CAB_U）：運転台の運転士の側。桟から上の壁と前面窓の上の板も灰
    // （作者が撮った保存車の写真7）。
    context.fillStyle = layout.colors.lowerWall;
    context.fillRect(4, height - 1 - row, 4, 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = anisotropy;
  return withRecipe(map, "interior-liner");
}

/**
 * 逆転器の鍵。描画の回数を増やさないよう、別の部品にせず、動かない真鍮の部品の中に「前」の向きで入れておく。
 * 「後」にしたときだけ、鍵の頂点を回した写しに形を差し替える（写しは最初に使うときに作る）。
 */
export type ReverserKeyRig = {
  mesh: THREE.Mesh;
  /** 鍵の頂点の範囲。 */
  start: number;
  count: number;
  /** 鍵の軸（車体の座標）。 */
  axis: { x: number; z: number };
  /** 「前」と「後」の形。前後の運転台で共有する。 */
  shapes: { front: THREE.BufferGeometry; back: THREE.BufferGeometry | null };
};

function setReverserKey(rig: ReverserKeyRig, position: ReverserPosition) {
  if (position === -1 && !rig.shapes.back) {
    const back = rig.shapes.front.clone();
    const turn = new THREE.Matrix4().makeTranslation(rig.axis.x, 0, rig.axis.z)
      .multiply(new THREE.Matrix4().makeRotationY(-THREE.MathUtils.degToRad(reverserKeyDegrees(-1) - reverserKeyDegrees(1))))
      .multiply(new THREE.Matrix4().makeTranslation(-rig.axis.x, 0, -rig.axis.z));
    const at = back.getAttribute("position");
    const normal = back.getAttribute("normal");
    const v = new THREE.Vector3();
    for (let i = rig.start; i < rig.start + rig.count; i += 1) {
      v.fromBufferAttribute(at, i).applyMatrix4(turn);
      at.setXYZ(i, v.x, v.y, v.z);
      v.fromBufferAttribute(normal, i).transformDirection(turn);
      normal.setXYZ(i, v.x, v.y, v.z);
    }
    rig.shapes.back = back;
  }
  const shape = position === -1 ? rig.shapes.back! : rig.shapes.front;
  if (rig.mesh.geometry !== shape) rig.mesh.geometry = shape;
}

export type CabControlRig = {
  master: THREE.Object3D;
  brake: THREE.Object3D;
  /** 逆転器の鍵（前後のレバー）を含む真鍮の部品。 */
  reverser: ReverserKeyRig;
};

export type Deha200Interior = {
  front: THREE.Group;
  rear: THREE.Group;
  /** 連接部の床の中央の板。どちらの車体にも付かず、連接の中心（一軸台車の組）に載せる。原点は連接中心。 */
  articulationFloor: THREE.Group;
  cabControls: { front: CabControlRig; rear: CabControlRig };
  /** 計器の針。前後の運転台で geometry を共有する（空気の圧力と電流は編成で1つ）。 */
  cabGauges: CabGaugeNeedles;
};

const cab = layout.cab;
const brakeDegrees = cab.brakeValve.degreesCounterClockwise;
const brakeSteps = cab.brakeValve.commandAtDynamicSteps;

/**
 * 逆転器の鍵の角度[度]。上から見て時計回り、0が前。「前」は写真から読んだ向き（keyDegrees）、「後」は、左の縁の
 * 「断」（逆転器の真横、−90°）を挟んで折り返した向き（assumed：後へ倒した写真は無い）。
 */
export function reverserKeyDegrees(position: ReverserPosition) {
  const front = cab.masterController.photo1Plan.reverser.keyDegrees;
  return position === 1 ? front : -180 - front;
}

/**
 * ブレーキ弁の把手の角度[度]。上から見て反時計回りが正で、0が運転士から見て
 * 左へ真横。切（緩め）は左の手前（約23°）、右のほぼ真横（178°）が非常で、そこまで回すほど
 * ブレーキが強くなる（両端は保存車で把手を回した動画、2026-12-20）。
 * 電制1〜3と常用最大は『三菱電機』1959年2月号の図の角度で、電制3から先は空気も足す範囲。画面の弁（CabInstruments）も同じ関数で回す。
 */
export function brakeHandleDegrees(command: number, emergency: boolean) {
  if (emergency) return brakeDegrees.emergency;
  const c = Math.max(0, Math.min(1, command));
  const points: Array<[number, number]> = [
    [0, brakeDegrees.cut],
    [brakeSteps[0], brakeDegrees.dynamic1],
    [brakeSteps[1], brakeDegrees.dynamic2],
    [brakeSteps[2], brakeDegrees.dynamic3],
    [1, brakeDegrees.airMax],
  ];
  for (let i = 1; i < points.length; i++) {
    const [c0, d0] = points[i - 1];
    const [c1, d1] = points[i];
    if (c <= c1) return d0 + ((c - c0) / (c1 - c0)) * (d1 - d0);
  }
  return brakeDegrees.airMax;
}

/** 主幹制御器の把手の角度[度]。上から見て時計回りが正で、0が断（前向き）。 */
export function masterHandleDegrees(notch: number) {
  const notches = cab.masterController.notchDegreesClockwise;
  return notches[Math.max(0, Math.min(notches.length - 1, Math.round(notch)))];
}

/**
 * 運転中の運転台だけ把手を動かす。使っていない運転台は主幹制御器を断にし、
 * ブレーキ弁の把手は抜いてある（1編成に1本を持ち運ぶ）。
 * ブレーキ弁の把手は指令だけで決まり、主幹制御器では動かない（2026-12-26 作者）。
 */
export function poseCabControls(
  rigs: Deha200Interior["cabControls"],
  active: "front" | "rear",
  notch: number,
  brakeCommand: number,
  emergency: boolean,
  reverser: ReverserPosition = 1,
) {
  (["front", "rear"] as const).forEach((end) => {
    const rig = rigs[end];
    const isActive = end === active;
    rig.master.rotation.y = -THREE.MathUtils.degToRad(masterHandleDegrees(isActive ? notch : 0));
    setReverserKey(rig.reverser, isActive ? reverser : 1);
    rig.brake.visible = isActive;
    rig.brake.rotation.y = THREE.MathUtils.degToRad(isActive ? brakeHandleDegrees(brakeCommand, emergency) : 0);
  });
}

/** 計器の針の値。圧力は kPa、電流は A（力行が＋、発電ブレーキが−）。 */
export type CabGaugeValues = { bcKpa: number; mrKpa: number; currentA: number };

/** 針の置き場。圧力計2つと電流計の文字板の面の座標（+x が右、−z が文字板の上、+y が面の外）を部品へ写す。 */
type CabGaugeFrames = { pressure: THREE.Matrix4[]; dialR: number; ammeter: THREE.Matrix4; ammeterWidthM: number; ammeterLengthM: number };

/** 値だけの物。組み上がった電車は、データとして書き出して配る（frozenTree.ts）ので、関数を持たせない。 */
export type CabGaugeNeedles = {
  /** 動く部品なので、静的な内装の batch とは別の group（名前が cab- で始まる）に入れる。 */
  object: THREE.Group;
  frames: CabGaugeFrames;
  /** いま描いてある針の角度。変わったときだけ形を書き換える。 */
  shown: string;
};

const KPA_PER_KGF_CM2 = 98.0665;
/** 軸の円の三角形の数。 */
const GAUGE_HUB_SEGMENTS = 10;
/** 圧力計の針：左の赤（0番）が元空気だめ、白2本がブレーキシリンダー。 */
const PRESSURE_NEEDLES = [{ dial: 0, color: "needleRed", lift: 0 }, { dial: 0, color: "needleWhite", lift: 0.0004 }, { dial: 1, color: "needleWhite", lift: 0.0004 }] as const;
/** 1本の三角形：指針1・尾2。 */
const POINTER_TRIANGLES = 3;

/**
 * 計器の針（・02342、2026-11-07）。圧力計の針は細い指針と、軸の反対側の扇形の尾。
 * 左の圧力計は赤と白の2本、右は白の1本。電流計の針は文字板の下の外にある軸から立つ黒い線で、
 * 文字板の下の辺から上だけが見える。
 *
 * 何を指すか：文字板の小さい字は「白針 ブレーキ…」までしか読めない。左の赤は元空気だめ、
 * 白はブレーキシリンダー（セルフラップの直通管は BC と同じ圧）、右の白もブレーキシリンダーと置く
 * （Inferred）。全部の針を1つの geometry にまとめ、運転台の絵の材質で描く（draw call は1つ）。
 */
function createGaugeNeedles(material: THREE.Material, frames: CabGaugeFrames): CabGaugeNeedles {
  const triangles = PRESSURE_NEEDLES.length * POINTER_TRIANGLES + frames.pressure.length * GAUGE_HUB_SEGMENTS + 2;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(triangles * 9), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(triangles * 6), 2));
  geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(triangles * 9), 3));
  // 走っている間に配列を書き換えるので、替えさせない（trainSlim.ts）。
  geometry.userData[KEEPS_VERTEX_ORDER] = true;
  keepArrays(geometry, "all");
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "cab-gauge-needles";
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.partClass = "vehicle-interior";
  const object = new THREE.Group();
  object.name = "cab-gauges";
  object.add(mesh);
  const gauges: CabGaugeNeedles = { object, frames, shown: "" };
  poseCabGauges(gauges, { bcKpa: 0, mrKpa: 0, currentA: 0 });
  geometry.computeBoundingSphere();
  if (geometry.boundingSphere) geometry.boundingSphere.radius += frames.dialR;
  return gauges;
}

/** 針を値の角度へ動かす（形の頂点を書き直す）。 */
export function poseCabGauges(gauges: CabGaugeNeedles, values: CabGaugeValues) {
  const bcDeg = pressureNeedleDegrees(values.bcKpa / KPA_PER_KGF_CM2);
  const mrDeg = pressureNeedleDegrees(values.mrKpa / KPA_PER_KGF_CM2);
  const ammeterDeg = ammeterNeedleDegrees(values.currentA);
  const key = `${bcDeg.toFixed(1)}|${mrDeg.toFixed(1)}|${ammeterDeg.toFixed(1)}`;
  if (key === gauges.shown) return;
  gauges.shown = key;
  const { frames } = gauges;
  const R = frames.dialR;
  const { geometry } = gauges.object.children[0] as THREE.Mesh;
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
  const uvs = geometry.getAttribute("uv") as THREE.BufferAttribute;
  const point = new THREE.Vector3();
  const normalVector = new THREE.Vector3();
  let cursor = 0;
  // 文字板の面の上の点 (x, −z=上) を写して入れる。
  const put = (frame: THREE.Matrix4, uv: [number, number], lift: number, corners: Array<[number, number]>) => {
    normalVector.set(0, 1, 0).transformDirection(frame);
    // 下の並びは面の外から見て時計回りに書いてあるので、逆にして表を外へ向ける。
    for (const [x, up] of [...corners].reverse()) {
      point.set(x, lift, -up).applyMatrix4(frame);
      position.setXYZ(cursor, point.x, point.y, point.z);
      normal.setXYZ(cursor, normalVector.x, normalVector.y, normalVector.z);
      uvs.setXY(cursor, uv[0], uv[1]);
      cursor += 1;
    }
  };
  // 角度 deg（上から時計回り）の向きに、長さ along・横 across（＋が右）の点。
  const polar = (deg: number) => {
    const a = THREE.MathUtils.degToRad(deg);
    const [dx, dy] = [Math.sin(a), Math.cos(a)];
    return (along: number, across: number): [number, number] => [dx * along + dy * across, dy * along - dx * across];
  };
  const chrome = solidUvAt("chrome");
  const black = solidUvAt("black");
  PRESSURE_NEEDLES.forEach((needle, index) => {
    const frame = frames.pressure[needle.dial];
    const color = solidUvAt(needle.color);
    const at = polar(index === 0 ? mrDeg : bcDeg);
    put(frame, color, needle.lift, [at(R * 0.88, 0), at(0, R * 0.028), at(0, -R * 0.028)]);
    // 尾：軸から反対へ広がる扇形（端はまっすぐ）。
    put(frame, color, needle.lift, [at(0, R * 0.028), at(-R * 0.3, R * 0.1), at(-R * 0.3, -R * 0.1)]);
    put(frame, color, needle.lift, [at(0, R * 0.028), at(-R * 0.3, -R * 0.1), at(0, -R * 0.028)]);
  });
  frames.pressure.forEach((frame) => {
    for (let i = 0; i < GAUGE_HUB_SEGMENTS; i++) {
      const [a0, a1] = [(i / GAUGE_HUB_SEGMENTS) * 360, ((i + 1) / GAUGE_HUB_SEGMENTS) * 360];
      put(frame, chrome, 0.0008, [[0, 0], polar(a0)(R * 0.075, 0), polar(a1)(R * 0.075, 0)]);
    }
  });
  // 電流計：文字板の画素（AMMETER_DIAL）を面の座標へ。軸は文字板の下の外。
  const D = AMMETER_DIAL;
  const k = frames.ammeterWidthM / D.regionW;
  const pivotUp = frames.ammeterLengthM / 2 - D.pivot[1] * k;
  const a = THREE.MathUtils.degToRad(ammeterDeg);
  const from = (D.pivot[1] - D.face.y1) / Math.cos(a);
  const at = polar(ammeterDeg);
  const shift = (p: [number, number]): [number, number] => [p[0], p[1] + pivotUp];
  const halfWidth = 1.6 * k;
  put(frames.ammeter, black, 0, [shift(at(D.needleTipR * k, -halfWidth * 0.5)), shift(at(D.needleTipR * k, halfWidth * 0.5)), shift(at(from * k, halfWidth))]);
  put(frames.ammeter, black, 0, [shift(at(D.needleTipR * k, -halfWidth * 0.5)), shift(at(from * k, halfWidth)), shift(at(from * k, -halfWidth))]);
  position.needsUpdate = true;
  normal.needsUpdate = true;
  uvs.needsUpdate = true;
}

/**
 * 平面（x, y＝station）の ShapeGeometry の三角形を、y = cut の線で切る。切った geometry は
 * index つきで、uv は位置から後で入れ直す前提で 0 にする。
 */
function splitAtStation(geometry: THREE.BufferGeometry, cut: number) {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute("position");
  const out: number[] = [];
  const pushTriangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  const lerp = (a: THREE.Vector3, b: THREE.Vector3) => a.clone().lerp(b, (cut - a.y) / (b.y - a.y));
  for (let i = 0; i < position.count; i += 3) {
    const v = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, i + k));
    const side = v.map((p) => (p.y > cut ? 1 : 0));
    const ones = side[0] + side[1] + side[2];
    if (ones === 0 || ones === 3) {
      pushTriangle(v[0], v[1], v[2]);
      continue;
    }
    // 1つだけ違う側にある頂点 lone を先頭に、向きを保って回す。
    const lone = side.findIndex((s) => (ones === 1 ? s === 1 : s === 0));
    const [a, b, c] = [v[lone], v[(lone + 1) % 3], v[(lone + 2) % 3]];
    const ab = lerp(a, b);
    const ac = lerp(a, c);
    pushTriangle(a, ab, ac);
    pushTriangle(ab, b, c);
    pushTriangle(ab, c, ac);
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  result.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((out.length / 3) * 2), 2));
  result.setIndex(Array.from({ length: out.length / 3 }, (_, i) => i));
  return result;
}

/** uvを外す（mergeGeometriesは属性が揃ったgeometryしかまとめない）。 */
function withoutUv(geometry: THREE.BufferGeometry) {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  plain.deleteAttribute("uv");
  return plain;
}

/**
 * yz面の曲線に沿って、横（x）に平たい楕円の断面を太さを変えながら掃く。
 * size(t)は[横の半径, 厚みの半径]、tは0（根元）〜1（先）。先と根元は蓋をする。
 */
function taperedSweep(curve: THREE.Curve<THREE.Vector3>, size: (t: number) => [number, number, number?], segments = 24, sides = 14) {
  // 頂点を輪ごとに共有して、なめらかな陰影にする（先と根元は蓋）。断面は超楕円
  // |x/a|^p + |y/b|^p = 1（pは3つ目の値、省略で2＝楕円。大きいほど角の丸い四角）。
  const positions: number[] = [];
  const indices: number[] = [];
  const side = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const at = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t);
    const normal = new THREE.Vector3().crossVectors(side, tangent).normalize();
    const [wide, thick, power = 2] = size(t);
    const superCos = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / power);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const p = at.clone().addScaledVector(side, superCos(Math.cos(a)) * wide).addScaledVector(normal, superCos(Math.sin(a)) * thick);
      positions.push(p.x, p.y, p.z);
    }
  }
  const ring = (i: number, k: number) => i * sides + (k % sides);
  for (let i = 0; i < segments; i++) {
    for (let k = 0; k < sides; k++) {
      indices.push(ring(i, k), ring(i + 1, k + 1), ring(i, k + 1), ring(i, k), ring(i + 1, k), ring(i + 1, k + 1));
    }
  }
  [0, segments].forEach((i) => {
    const centre = curve.getPointAt(i / segments);
    const c = positions.length / 3;
    positions.push(centre.x, centre.y, centre.z);
    for (let k = 0; k < sides; k++) {
      if (i === 0) indices.push(c, ring(i, k), ring(i, k + 1));
      else indices.push(c, ring(i, k + 1), ring(i, k));
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry.toNonIndexed();
}

/**
 * 面の向きで決めた明るさ（reliefShading.topLight）を、頂点の色に持たせる：上を向いた面と、丸い稜の上寄りが明るくなる。
 * 車内の色はほとんどが自分で光る色で、面の向きでは変わらないので、箱の上の面と稜はこれで見せる
 * （2026-12-23 作者が、保存車の写真 DSC02347 と並べた絵で選んだ）。材質には vertexShade の印を立てる。
 */
function shadeByFacing(geometry: THREE.BufferGeometry, light: { up: number; down: number }) {
  const normal = geometry.getAttribute("normal");
  const shade = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i += 1) shade.fill(topLightShade(normal.getY(i), light), i * 3, i * 3 + 3);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(shade, 3));
  return geometry;
}

export function createDeha200Interior({ tipZ }: { tipZ: number }): Deha200Interior {
  const floorY = INTERIOR_FLOOR_TOP_Y;
  const zAt = (station: number) => tipZ + station;
  const colors = layout.colors;
  // モケット（seats.moquette）：毛足のある暗いえんじの布。色は、保存車の写真と同じ構図の描画で、灰の壁との明るさの比を
  // 合わせた（seats.moquetteSource）。模様は描かない。
  const moquette = standard("deha200-interior-seat-moquette", layout.seats.moquette, 1);
  moquette.userData.interiorSkin = { velvet: { grazingGain: 2.2, grazingPower: 2.5 }, ...interiorWindowLight() };
  // 握り棒・肘掛け・仕切りのパイプは、写真では磨いたステンレスの明るい銀色（2026-10-28 作者指摘
  // 「手すりはもう少し銀色に近い」）。旧来は灰色寄りでつやが弱く、車内の明るさの補いで白っぽく見えた。
  const polished = (name: string) => standard(name, POLISHED_STAINLESS, 0.16, 0.92, { emissiveIntensity: 0.12 });
  const stainless = polished("deha200-interior-stainless");
  // 座席の蹴込み（seats.kick）：銀の塗りの枠に、エキスパンドメタルの網。扉の脇の端には赤い枠の口。枠・赤・口の中も同じ絵の帯。
  const kickPlateMap = createKickPlateTexture();
  const kickPlate = standard("deha200-interior-kick-plate", 0xffffff, 0.6, 0.2, { map: kickPlateMap, emissiveMap: kickPlateMap });
  const ivory = standard("deha200-interior-ivory", colors.upperWallAndCeiling, 0.7);
  ivory.userData.interiorSkin = { ...interiorLampShade(), ...interiorWindowLight() };
  const cabGrey = standard("deha200-interior-cab-grey", colors.cabGrey, 0.74);
  // 箱の上の面と稜の明るさを頂点の色で持つ（shadeByFacing）。色を持たない部品は白（1）で、今までと同じ。
  cabGrey.vertexColors = true;
  cabGrey.userData.vertexShade = true;
  // 運転台の箱・縁・柱：作者が撮った保存車の写真1・7では壁の灰より明るく、やや青みの灰（2026-10-29 作者指摘「台の色は濃い」）。
  const consoleGrey = standard("deha200-interior-console-grey", colors.consoleGrey, 0.7);
  const floor = standard("deha200-interior-floor", colors.floor, 0.5);
  {
    const lampLine = interiorLampLine();
    const reflection = layout.ceilingLamps.light.floorReflection;
    floor.userData.interiorSkin = {
      floorGloss: {
        lampXM: lampLine.xM, lampYM: lampLine.yM, lampHalfWidthM: layout.ceilingLamps.tubeRadiusM, lampLuminance: INTERIOR_FILL_INTENSITY * 2.75 * reflection.luminanceGain,
        windowXM: 1.06, windowBottomYM: 1.39, windowTopYM: 2.29, windowLuminance: 3,
        f0: reflection.f0, lampBlur: reflection.blur, windowBlur: 0.14,
        tubes: interiorLampTubeRuns(),
      },
      ...interiorWindowLight(),
    };
  }
  // 床の点検蓋の枠：床より暗い、色みの無い鋼の灰（スキャンで床の 0.79 倍の明るさ。floorHatches.frame.colorSource）。
  const hatchSteel = standard("deha200-interior-floor-hatch-steel", FLOOR_HATCHES.frame.color, 0.6, 0.3);
  const innerBellows = standard("deha200-interior-inner-bellows", GANGWAY.innerBellows.color, 0.95, 0, { side: THREE.DoubleSide });
  const rackNetMap = createRackNetTexture();
  const rackNet = standard("deha200-interior-rack-net", 0xffffff, 0.9, 0, { map: rackNetMap, emissiveMap: rackNetMap, alphaTest: 0.5, side: THREE.DoubleSide });
  // 灯は補い（INTERIOR_FILL_INTENSITY）の周りの面より明るく（補いを0.4→1.2に上げる前の比 1.1／0.4 を保つ）。
  const lamp = standard("deha200-interior-lamp", 0xfdf6e4, 0.4, 0, { emissive: 0xfff1cf, emissiveIntensity: INTERIOR_FILL_INTENSITY * 2.75 });
  const dark = standard("deha200-interior-dark", 0x222724, 0.6);
  // 真鍮は作者が撮った保存車の写真1の蓋の縁・把手の色（光の当たる所 #feb063、影 #92550a）の間。
  const brass = standard("deha200-interior-brass", 0xb18134, 1, 0.78);
  const brassWear = createBrassWearMap();
  if (brassWear) brass.roughnessMap = brassWear;
  else brass.roughness = 0.4;
  const rust = standard("deha200-interior-valve-head", 0x5d3f27, 0.8, 0.3);
  // ブレーキ弁の把手の台は錆びた黒い鋳物、主幹制御器の握り玉は艶のある黒（ベークライト）。
  const brakeCast = standard("deha200-interior-brake-handle", 0x33261b, 0.78, 0.45);
  const bakelite = standard("deha200-interior-bakelite", 0x111010, 0.22, 0);
  const wood = standard("deha200-interior-wood", 0x7a4a26, 0.6);
  const fanGrille = standard("deha200-interior-fan-grille", 0xcfc9b6, 0.8);
  const frameStainless = polished("deha200-cab-partition-frame");
  const frameBox = standard("deha200-cab-partition-box", colors.cabGrey, 0.74);
  frameBox.vertexColors = true;
  frameBox.userData.vertexShade = true;
  // 仕切の上の板（作者が撮った保存車の写真7：アイボリー）。両面で描く。
  // 継手と受けの真鍮（仕切の枠の束に入るので、運転台の真鍮とは別の材質）。色は保存車の写真の金具から
  // 測った、くすんだ真鍮（fittings.brassColorSource、2026-12-22 作者「赤すぎる」）。
  const capBrass = standard("deha200-cab-partition-cap", layout.cab.partitionFrame.fittings.brassColor, 0.45, 0.78);

  const batch = new MaterialBatch();

  // 床。前は機器箱の下まで、平面の絞りに沿う。戸口でも切り欠かず、戸の下まで平らに続く
  // （2026-11-12 作者判断：形式図の踏段は保存車では塞がれている。deha200Geometry.ts）。
  // 運転台のすぐ後ろの床の蓋（floorHatches.cabRear）の下にも床の板が要るので、蓋の前の縁の少し先から。
  const floorFrom = Math.min(0.5, FLOOR_HATCHES.cabRear.fromStation - 0.02);
  const floorTo = BODY_END_STATION - 0.05;
  // 戸の下の区間は、床の下にステップの機構（シリンダ・レール。deha200Door.ts）が入るので、床の板を薄くして逃がす
  // （下の面を DOOR_STEP_LINKAGE.bayCeilingY に。守谷 図-5 で、機構は床の面のすぐ下）。ほかの区間の厚さ 0.14 m は
  // 床組の代わりの塊で、資料の値ではない。
  const stepBays = doorwayStationRanges().map(({ from, to }) => ({ from: from - 0.02, to: to + 0.02 }));
  const inStepBay = (station: number) => stepBays.some((bay) => station > bay.from && station < bay.to);
  const floorStations = [...new Set([
    ...stationSamples(floorFrom, floorTo),
    ...stepBays.flatMap((bay) => [bay.from - 1e-4, bay.from + 1e-4, bay.to - 1e-4, bay.to + 1e-4]).filter((station) => station > floorFrom && station < floorTo),
  ])].sort((a, b) => a - b);
  batch.add(floor, sweepSection(floorStations, tipZ, (station) => {
    // 上の面は閉めた戸板の内の面（外板から 30＋30 mm）まで。裾は絞れているので、下の面はそれより内。
    // 下の面の縁も、外板から戸板の内の面（30＋30 mm）より少し内に止める。外板は下へ行くほど内へ寄るので、上の面と
    // 同じ半幅のまま下ろすと、床の小口が戸板の下の縁（レール上 0.565 m）の通り道に入る（2026-12-19、戸の干渉の
    // 確かめ：機構の所で床を薄くしたとき、小口が外板から 46〜58 mm まで出ていた）。
    const underY = inStepBay(station) ? DOOR_STEP_LINKAGE.bayCeilingY : floorY - FLOOR_THICKNESS;
    const leafInner = DOOR_LEAF_OUTER_RECESS + DOOR_LEAF_THICKNESS;
    const top = shellHalfWidthAt(station, floorY) - leafInner;
    const bottom = Math.min(top, shellHalfWidthAt(station, underY) - leafInner - 0.002);
    return [[-bottom, underY], [bottom, underY], [top, floorY], [-top, floorY]];
  }));

  // 床の点検蓋（2軸台車の主電動機の上の4枚と、運転台のすぐ後ろの1枚。floorHatches、deha200FloorHatches.ts）。蓋の面は床材で面一なので、
  // 作るのは二重の枠の鋼の帯・そのあいだのすき間・皿ねじ・取っ手の座だけ。黄と黒のテープは博物館の物で作らない。
  {
    // 鋼の帯は、連接部の床の鋼板と同じ材質（灰）。材質を足すと draw call が1つ増える。
    const hatches = floorHatchGeometries(tipZ, floorY);
    hatches.steel.forEach((geometry) => batch.add(hatchSteel, geometry));
    hatches.gap.forEach((geometry) => batch.add(dark, geometry));
    hatches.screws.forEach((geometry) => batch.add(dark, geometry));
  }

  // 天井の内張り：屋根の断面に沿う1枚の弧（ceilingLining）。前の端は仕切の上の板の裏（作者が撮った保存車の写真7で
  // 天井の端は板に突き当たる）。2026-10-28まで、平らな板と縁に下がる箱だった。
  const ceilingFrom = cab.partitionFrame.posts[0][1] + 0.02 + cab.partitionFrame.headerBoard.thicknessM;
  // 連接側は妻の室内側の面まで（スキャンで天井はここで2.62 mへ段になる）。
  const ceilingTo = GANGWAY.endFaceStation;
  batch.add(ivory, ceilingLiningGeometry(stationSamples(ceilingFrom, ceilingTo, 0.1), tipZ));

  // 連接側の妻板（室内側の面と開口の縁の厚み）、内幌と連接部の床の半分（gangway、作者が撮った保存車の写真6・
  // スキャン）。第2車体は連接中心まわりに回した複製なので、どれも点対称に半分ずつ持つ。
  const endFaceStation = GANGWAY.endFaceStation;
  const articulationZ = zAt(BODY_END_STATION + 0.3);
  const portal = gangwayPortalOutline();
  // 妻の枠は卵形の殻の巻き込み（作者が撮った保存車の写真6、GANGWAY.frameSource）：壁・天井の内張りから凹の丸みで
  // 平らな妻の面へ回り、開口の縁の小さな丸みで通路の側へ。そこから車端まで、通路の側を向く平らな面
  // （妻は奥行き約0.2 mの枠。2026-12-20 のスキャンと保存車の写真6、GANGWAY.jamb）が続き、内幌の布は車端で付く。
  const jambEnd = BODY_END_STATION;
  batch.add(cabGrey, endFrameGeometry(portal, gangwayRoomOutline(), zAt(endFaceStation), zAt(jambEnd), GANGWAY.frameFilletRadiusM, GANGWAY.frameEdgeRadiusM));
  // 室内の面の段と枠の外の縁の間を塞ぐ平らな帯（室内へ向く）。
  const filler = gangwayRoomFillerGeometry(zAt(endFaceStation));
  filler.computeVertexNormals();
  if (Math.sign(filler.getAttribute("normal").getZ(0)) !== Math.sign(zAt(endFaceStation - 1) - zAt(endFaceStation))) {
    const index = filler.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const b2 = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b2);
    }
    filler.computeVertexNormals();
  }
  batch.add(cabGrey, filler);
  batch.add(innerBellows, innerBellowsHalfGeometry(portal, zAt(jambEnd), articulationZ));
  const gangwayFloor = gangwayFloorHalfGeometries(portal, zAt(GANGWAY.floorPlate.fromStation), articulationZ);
  batch.add(dark, gangwayFloor.pit);
  gangwayFloor.plates.forEach((plate) => batch.add(cabGrey, plate));
  // 通路の開口の側の線の、高さ y での半幅（妻の枠の通路の側の面）。
  const portalSide = portal.filter((point) => point.x > 0);
  const portalHalfAt = (y: number) => portalSide.reduce((best, point) => (Math.abs(point.y - y) < Math.abs(best.y - y) ? point : best)).x;
  // 妻の枠の握り棒（GANGWAY.jamb.handrail）：枠の通路の側の面に、縦の棒が両側に1本ずつ。受けは上下2つ。
  {
    const rail = GANGWAY.jamb.handrail;
    const bottom = floorY + rail.bottomAboveFloorM;
    const topY = floorY + rail.topAboveFloorM;
    const z = zAt(rail.station);
    ([-1, 1] as const).forEach((side) => {
      const barX = Math.min(portalHalfAt(bottom), portalHalfAt(topY)) - rail.standoffM;
      const bar = new THREE.CylinderGeometry(rail.barRadiusM, rail.barRadiusM, topY - bottom, 12);
      bar.translate(side * barX, (bottom + topY) / 2, z);
      batch.add(stainless, bar);
      [bottom + rail.bracketFromEndM, topY - rail.bracketFromEndM].forEach((y) => {
        const length = portalHalfAt(y) - barX;
        const post = new THREE.CylinderGeometry(rail.barRadiusM * 0.8, rail.barRadiusM * 0.8, length, 10);
        post.rotateZ(Math.PI / 2);
        post.translate(side * (barX + length / 2), y, z);
        batch.add(stainless, post);
        const seat = new THREE.CylinderGeometry(rail.barRadiusM * 1.8, rail.barRadiusM * 1.8, 0.006, 12);
        seat.rotateZ(Math.PI / 2);
        seat.translate(side * (portalHalfAt(y) - 0.003), y, z);
        batch.add(stainless, seat);
      });
    });
  }

  // 座席（作者が撮った保存車の写真2・3）。厚いモケットの座面と背ずり、その下の低いステンレスの
  // 蹴込み。扉側の端だけに肘掛けのパイプが付き、背ずりは肘掛けの手前で終わって
  // 座面だけが肘掛けまで延びる。端に板（袖仕切り）は無い。両開き戸に向かって左の端の先には、
  // 床から立つ板金の箱がある（seats.endBox、下で作る）。
  const seats = layout.seats;
  const cushionTop = floorY + seats.cushionTopAboveFloorM;
  const cushionBottom = floorY + seats.cushionBottomAboveFloorM;
  const backTop = floorY + seats.backTopAboveFloorM;
  const depth = seats.depthM;
  const kick = seats.kick;
  // 背ずり（seats.back）：上が薄く下が厚いくさび形の詰め物。前の面は下のほうがほぼまっすぐで、上へ行くほど壁へ寄り、
  // 上で丸く薄くなって窓の下の枠の下へ入る。断面は、保存車のスキャンの断面から拾った点（surfacePoints、内張りからの
  // 距離と床からの高さ）を通るスプライン。2026-12-22 まで、下 10.5 cm・上 約 8 cm の、ほぼまっすぐ立つ厚い板だった。
  const back = seats.back;
  const backSurface = new THREE.CatmullRomCurve3(
    back.surfacePoints.map(([inward, above]) => new THREE.Vector3(inward, floorY + above, 0)), false, "centripetal",
  ).getPoints(32).map((point): SectionPoint => [point.x, point.y]);
  const backProfile: SectionPoint[] = [
    [back.rearFromLinerM, backSurface[0][1]],
    ...backSurface,
    [back.rearFromLinerM, backTop - 0.004],
  ];
  // 座面（seats.cushion）：詰め物の入った厚いクッション。上の面はほぼ平らで、前へ行くほどなだらかに下がり、大きな
  // 丸みで前へ回り込んで、いちばん前へ出た所から下へ巻き込む。断面は、保存車のスキャンの断面から拾った点
  // （surfacePoints、内張りからの距離と床からの高さ）を通るスプライン。下は、巻き込みの終わりから蹴込みの上の
  // 縁へ戻る。2026-12-22 まで、形式図の座席の線（内張りから 0.44 m）で前が切れ、角の丸みが 約 4 cm の箱だった。
  const cushion = seats.cushion;
  const cushionSurface = new THREE.CatmullRomCurve3(
    cushion.surfacePoints.map(([inward, above]) => new THREE.Vector3(inward, floorY + above, 0)), false, "centripetal",
  ).getPoints(96).map((point): SectionPoint => [point.x, point.y]);
  const armrestAt = (side: 1 | -1, station: number) => {
    const wall = (y: number) => linerHalfWidthAt(station, y);
    const point = (inward: number, y: number) => new THREE.Vector3(side * (wall(y) - inward), y, zAt(station));
    // 座席の端の肘掛け（扉の脇、seats.armrest）。座席の端のすぐ外の、車体を横に切る面の中の1本の管。壁の座から
    // 水平に出てすぐ大きな弧で座面の前の角へ下り、そのまま座面の下の縁で小さく壁の側へ
    // 折れ、短い先で終わる（先は丸い蓋）。床までは下りない。付け根より上へも上がらない。車端の握り棒（endPoleAt）
    // とは別の類型。形は、作者が撮った保存車の写真（2026-11-07 の DSC02346・02347・02337、2026-12-20 の
    // IMG_20261220_113337）から読んだ。
    const rail = seats.armrest;
    const rootY = floorY + rail.rootAboveFloorM;
    const frontX = rail.frontFromLinerM;
    const bend = rail.bendRadiusM;
    const hook = rail.returnRadiusM;
    const hookY = floorY + rail.returnAboveFloorM;
    const radius = rail.pipeRadiusM;
    const arcPoints = (count: number, at: (angle: number) => THREE.Vector3) =>
      Array.from({ length: count + 1 }, (_, index) => at((index / count) * (Math.PI / 2)));
    // まっすぐな所と弧を別の管にして、まっすぐな所がうねらないようにする。
    const tube = (points: THREE.Vector3[], segments: number) =>
      batch.add(stainless, new THREE.TubeGeometry(points.length === 2 ? new THREE.LineCurve3(points[0], points[1]) : new THREE.CatmullRomCurve3(points, false, "centripetal"), segments, radius, 12, false));
    tube([point(0, rootY), point(rail.rootStraightM, rootY)], 1);
    // 大きな弧：付け根で水平、座面の前で鉛直に接する4分の1の楕円（横の半径は、まっすぐな所の先から座面の前まで）。
    const reach = frontX - rail.rootStraightM;
    tube(arcPoints(16, (angle) => point(rail.rootStraightM + Math.sin(angle) * reach, rootY - bend + Math.cos(angle) * bend)), 32);
    // 大きな弧の終わりと折り返しの始まりが同じ高さなら、あいだのまっすぐな管は無い。
    if (rootY - bend - (hookY + hook) > 1e-4) tube([point(frontX, rootY - bend), point(frontX, hookY + hook)], 1);
    tube(arcPoints(8, (angle) => point(frontX - hook + Math.cos(angle) * hook, hookY + hook - Math.sin(angle) * hook)), 16);
    const tip = point(frontX - hook - rail.returnStubM, hookY);
    tube([point(frontX - hook, hookY), tip], 1);
    batch.add(stainless, new THREE.SphereGeometry(radius, 12, 8).translate(tip.x, tip.y, tip.z));
    // 壁の座：扉の脇の柱に付く、壁と同じ灰の塗りの小さな台（IMG_20261220_113337）。
    const seat = rail.wallSeat;
    const seatBox = new THREE.BoxGeometry(seat.thicknessM, seat.heightM, seat.widthM);
    seatBox.translate(side * (wall(rootY) - seat.thicknessM / 2), rootY, zAt(station));
    batch.add(cabGrey, seatBox);
  };
  // 車端の握り棒（GANGWAY.endPole、2026-12-20 のスキャンと作者が撮った保存車の写真6）。座席の肘掛けとは別の物で、
  // 肘掛けより太い。付け根は妻の枠の通路の側の面。通路の中央へ水平に出て1回曲がり、まっすぐ下りて床の丸い座に立つ。
  const endPoleAt = (side: 1 | -1) => {
    const pole = GANGWAY.endPole;
    const z = zAt(GANGWAY.endFaceStation + pole.pastEndFaceM);
    const rootY = floorY + pole.rootAboveFloorM;
    const rootX = portalHalfAt(rootY);
    const footX = pole.footFromCenterlineM;
    const bend = pole.bendRadiusM;
    const at = (x: number, y: number) => new THREE.Vector3(side * x, y, z);
    const arc = Array.from({ length: 9 }, (_, index) => {
      const angle = (index / 8) * (Math.PI / 2);
      return at(footX + bend - Math.sin(angle) * bend, rootY - bend + Math.cos(angle) * bend);
    });
    // 水平・曲がり・垂直を別の管にして、まっすぐな所がうねらないようにする。
    batch.add(stainless, new THREE.TubeGeometry(new THREE.LineCurve3(at(rootX, rootY), at(footX + bend, rootY)), 1, pole.pipeRadiusM, 10, false));
    batch.add(stainless, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arc, false, "centripetal"), 16, pole.pipeRadiusM, 10, false));
    batch.add(stainless, new THREE.TubeGeometry(new THREE.LineCurve3(at(footX, rootY - bend), at(footX, floorY)), 1, pole.pipeRadiusM, 10, false));
    const footSeat = new THREE.CylinderGeometry(pole.floorSeatRadiusM, pole.floorSeatRadiusM, 0.008, 16);
    footSeat.translate(side * footX, floorY + 0.004, z);
    batch.add(stainless, footSeat);
    const wallSeat = new THREE.CylinderGeometry(pole.wallSeatRadiusM, pole.wallSeatRadiusM, 0.008, 16);
    wallSeat.rotateZ(Math.PI / 2);
    wallSeat.translate(side * (rootX - 0.004), rootY, z);
    batch.add(stainless, wallSeat);
  };
  // 座席の詰め物の作り（2026-12-23、作者「シートも工学的に意味のある工程で布をつめてできている」）。保存車の写真
  // DSC02347・DSC02348・IMG_20260812_133745・IMG_20261220_113759 と 2026-11-07 のスキャンの読み（seats.upholstery）：
  //   - 座面は、1枚ずつの厚いクッション。台の輪郭（直線と、角の丸み）のまわりに、布を上から下へ巻き込んである。
  //     だから、縁の断面は1つで、前の縁も、端も、角も、同じ断面が輪郭に沿って回る（cushionPiece）。
  //   - 背ずりは、1枚ずつの平らな板に詰め物を張った物。板は曲がらない。端は板に直角に切れ、布が回る分だけ角が丸い
  //     （backBoard）。壁がゆるく曲がる所では壁に留まり、隅では壁の前を平らなまま渡る。
  //   - 合わせ目は、丸い縁どうしが突き合う谷。すき間はあけない（seats.upholstery.seamGapM）。
  // 2026-12-23 まで、座面も背ずりも、壁の線に沿って station ごとに断面を置き、端の近くで断面を縮めて丸みに見せていた：
  // 隅では壁の折れをそのまま拾ってうねり、壁に食い込んでいた。
  type PlanPoint = readonly [number, number];
  const upholstery = seats.upholstery;
  const frontEnd = seats.frontEnd;
  const planTo3 = (side: 1 | -1, [station, x]: PlanPoint, y: number) => new THREE.Vector3(side * x, y, zAt(station));
  // 座席が沿う壁の線（seats.frontEnd）：最初の窓の縁（straightFromStation）より後ろは内張り。そこから台車の中心までは
  // 内張りが平面でまっすぐ（平面の絞り）なので、前へは、その直線を延ばす。前頭の隅の内張りは丸く回るが、座席は回らない。
  const seatWallAt = (station: number, y: number) => {
    const from = frontEnd.straightFromStation;
    if (station >= from) return linerHalfWidthAt(station, y);
    const slope = (linerHalfWidthAt(END_BOGIE_CENTER_STATION, y) - linerHalfWidthAt(from, y)) / (END_BOGIE_CENTER_STATION - from);
    return linerHalfWidthAt(from, y) + (station - from) * slope;
  };
  // 前頭の内張りの、高さ y の平面の線：外板の平面の線を、壁の厚さだけ法線に沿って内へずらす（内張りの作り方と同じ。
  // 前の壁は寝ているので、水平に測った厚さは寝た分だけ増える）。linerHalfWidthAt は横へ引くだけなので、隅と前の壁では
  // 実際の内張りの面より外になる。
  const frontLinerCurves = new Map<string, PlanPoint[]>();
  const frontLinerCurveAt = (y: number) => {
    const key = y.toFixed(4);
    const cached = frontLinerCurves.get(key);
    if (cached) return cached;
    const sideX = bodySideXAt(y);
    const steps = 96;
    const shell = Array.from({ length: steps + 1 }, (_, k): PlanPoint => [bodySurfaceStationAt(k / steps, y), (k / steps) * sideX]);
    const curve = shell.map(([station, x], k): PlanPoint => {
      const [s0, x0] = shell[Math.max(0, k - 1)];
      const [s1, x1] = shell[Math.min(steps, k + 1)];
      const length = Math.hypot(s1 - s0, x1 - x0);
      const rake = (bodySurfaceStationAt(k / steps, y + 0.01) - bodySurfaceStationAt(k / steps, y - 0.01)) / 0.02;
      const wallDepth = bodyWallThicknessAtStation(station) * Math.hypot(1, rake * ((x1 - x0) / length));
      return [station + ((x1 - x0) / length) * wallDepth, x - ((s1 - s0) / length) * wallDepth];
    });
    frontLinerCurves.set(key, curve);
    return curve;
  };
  // 前頭の内張りの線の上の点：中心線から x の所。
  const frontLinerPointAt = (x: number, y: number): PlanPoint => {
    const curve = frontLinerCurveAt(y);
    for (let k = 1; k < curve.length; k += 1) {
      if (curve[k][1] >= x) {
        const f = Math.max(0, Math.min(1, (x - curve[k - 1][1]) / Math.max(1e-9, curve[k][1] - curve[k - 1][1])));
        return [curve[k - 1][0] + (curve[k][0] - curve[k - 1][0]) * f, x];
      }
    }
    return curve[curve.length - 1];
  };
  // 平面の輪郭を、高さ y の、上を向く平らな面にする。
  const planFace = (side: 1 | -1, outline: PlanPoint[], y: number) => {
    const face = new THREE.BufferGeometry();
    face.setAttribute("position", new THREE.Float32BufferAttribute(
      THREE.ShapeUtils.triangulateShape(outline.map(([s, x]) => new THREE.Vector2(s, x)), []).flatMap((triangle) => {
        const [a, b, c] = triangle.map((k) => planTo3(side, outline[k], y));
        const up = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) > 0;
        return (up ? [a, b, c] : [a, c, b]).flatMap((v) => [v.x, v.y, v.z]);
      }), 3));
    face.computeVertexNormals();
    return face;
  };
  // 座面の縁の断面（seats.cushion.surfacePoints）を、輪郭からの入り（o、いちばん前へ出た所が 0）と高さで持つ。
  // 下の内の端（蹴込みの面の上）から、鼻を回って、上の面が平らになる所まで。そこから内は、平らな上の面。
  const cushionEdgeRing: SectionPoint[] = [
    [depth - kick.faceFromLinerM, cushionBottom],
    ...cushionSurface.filter(([inward]) => inward > cushion.flatFromLinerM + 1e-6).reverse().map(([inward, y]): SectionPoint => [depth - inward, y]),
    [depth - cushion.flatFromLinerM, cushionTop],
  ];
  const cushionFlatInset = depth - cushion.flatFromLinerM;
  /**
   * 座面の1枚。path は、縁がいちばん外へ出る線（平面、開いた折れ線。内は進む向きの左）で、頂点ごとに角の丸みを持つ
   * （0 は、壁に沿う小さな折れ）。縁の断面を、この線に平行にずらしながら回す：丸みの内へ入った所では、ずらした線は
   * 丸みの中心で1点に集まり、そこから内は2本の直線の交わる点になる（角は、外で丸く、上の面で稜になる。布を角で
   * 寄せた形）。rear は、path の終わりから始まりへ戻る、背ずりの下に隠れる線（上の面を閉じる）。
   */
  const cushionPiece = (side: 1 | -1, path: Array<{ point: PlanPoint; radius: number }>, rear: PlanPoint[]) => {
    const unit = ([as, ax]: PlanPoint, [bs, bx]: PlanPoint): PlanPoint => {
      const length = Math.hypot(bs - as, bx - ax);
      return [(bs - as) / length, (bx - ax) / length];
    };
    const left = ([ds, dx]: PlanPoint): PlanPoint => [-dx, ds];
    const add = ([s, x]: PlanPoint, [ds, dx]: PlanPoint, k: number): PlanPoint => [s + ds * k, x + dx * k];
    const samples: Array<(inset: number) => PlanPoint> = [];
    path.forEach(({ point, radius }, index) => {
      if (index === 0 || index === path.length - 1) {
        const normal = left(index === 0 ? unit(point, path[1].point) : unit(path[index - 1].point, point));
        samples.push((inset) => add(point, normal, inset));
        return;
      }
      const dirIn = unit(path[index - 1].point, point);
      const dirOut = unit(point, path[index + 1].point);
      const normalIn = left(dirIn);
      const normalOut = left(dirOut);
      const turn = Math.atan2(dirIn[0] * dirOut[1] - dirIn[1] * dirOut[0], dirIn[0] * dirOut[0] + dirIn[1] * dirOut[1]);
      // ずらした2本の直線の交わる点。
      const miter = (inset: number) => add(point, [normalIn[0] + normalOut[0], normalIn[1] + normalOut[1]], inset / (1 + Math.cos(turn)));
      if (radius <= 0) {
        samples.push(miter);
        return;
      }
      const center = miter(radius);
      const steps = Math.max(4, Math.ceil(Math.abs(turn) / (Math.PI / 20)));
      for (let step = 0; step <= steps; step += 1) {
        const angle = (turn * step) / steps;
        // 外向きの法線を、入る辺の向きから出る辺の向きへ回す。
        const outward: PlanPoint = [-(normalIn[0] * Math.cos(angle) - normalIn[1] * Math.sin(angle)), -(normalIn[0] * Math.sin(angle) + normalIn[1] * Math.cos(angle))];
        samples.push((inset) => (inset <= radius ? add(center, outward, radius - inset) : miter(inset)));
      }
    });
    const rings = samples.map((sample) => cushionEdgeRing.map(([inset, y]) => planTo3(side, sample(inset), y)));
    batch.add(moquette, loftRings(rings, upholstery.smoothAngleDeg));
    // 上の面：縁の断面の内の端の線と、rear で囲む。
    const outline = [...samples.map((sample) => sample(cushionFlatInset)), ...rear]
      .filter((point, index, all) => index === 0 || Math.hypot(point[0] - all[index - 1][0], point[1] - all[index - 1][1]) > 1e-6);
    batch.add(moquette, planFace(side, outline, cushionTop));
  };
  // 座面の1枚の、ふつうの形：壁の線に沿う長方形（from〜to）。前の2つの角を丸める。
  const cushionRearInset = upholstery.cushionRearFromWallM;
  const cushionCorners = (from: number, to: number) => {
    const wall = (station: number) => seatWallAt(station, cushionTop);
    return {
      path: [
        { point: [from, wall(from) - cushionRearInset] as PlanPoint, radius: 0 },
        { point: [from, wall(from) - depth] as PlanPoint, radius: cushion.cornerRadiusM },
        { point: [to, wall(to) - depth] as PlanPoint, radius: cushion.cornerRadiusM },
        { point: [to, wall(to) - cushionRearInset] as PlanPoint, radius: 0 },
      ],
      rear: [] as PlanPoint[],
    };
  };
  // 背ずりの端の丸み：端からの距離 e での引っ込み（e=0 で半径いっぱい、e≥半径 で0）。布が板の角を回る分。
  const backEndInset = (e: number, radius: number) => (e >= radius ? 0 : radius - Math.sqrt(Math.max(0, radius * radius - (radius - e) * (radius - e))));
  // 厚み（板の裏からの距離）を、丸みの分だけ引っ込める。空いた端（扉の脇、先の1枚の先）では、上の角も同じだけ落とす
  // （DSC02347 の扉の脇の端）。合わせ目の端は、板どうしが突き合うので、上の角は落とさない。
  const backShape = ([inward, y]: SectionPoint, inset: number, freeEnd: boolean): SectionPoint => [
    back.rearFromLinerM + Math.max(0.004, (inward - back.rearFromLinerM) - inset),
    freeEnd && y > backTop - 0.03 ? y - inset : y,
  ];
  /**
   * 背ずりの1枚：平らな板。endA・endB は、板の裏が付く線の両端（高さごとの平面の点。壁は高さで少し傾く）。断面
   * （seats.back）は板に直角で、端から端まで同じ。両端は、板に直角に切れて、角が丸い。freeA・freeB は、その端が空いているか。
   */
  const backBoard = (side: 1 | -1, endA: (y: number) => PlanPoint, endB: (y: number) => PlanPoint, freeA: boolean, freeB: boolean) => {
    const midY = (cushionTop + backTop) / 2;
    const [as, ax] = endA(midY);
    const [bs, bx] = endB(midY);
    const length = Math.hypot(bs - as, bx - ax);
    // 板に直角で、通路の側を向く向き。
    const toAisle: PlanPoint = [(bx - ax) / length, -(bs - as) / length];
    const radius = back.endRadiusM;
    const steps = 8;
    const fromEnd = Array.from({ length: steps + 1 }, (_, k) => radius * (1 - Math.cos((k / steps) * (Math.PI / 2))));
    const ring = (along: number, inset: number, freeEnd: boolean) => backProfile.map((profilePoint) => {
      const [inward, y] = backShape(profilePoint, inset, freeEnd);
      const [s0, x0] = endA(y);
      const [s1, x1] = endB(y);
      const f = along / length;
      return planTo3(side, [s0 + (s1 - s0) * f + toAisle[0] * inward, x0 + (x1 - x0) * f + toAisle[1] * inward], y);
    });
    return loftRings([
      ...fromEnd.map((e) => ring(e, backEndInset(e, radius), freeA)),
      ...fromEnd.slice().reverse().map((e) => ring(length - e, backEndInset(e, radius), freeB)),
    ], upholstery.smoothAngleDeg);
  };
  // 蹴込み（seats.kick、保存車の写真 DSC02346・DSC02347・DSC02348・IMG_20261220_113759・保存車の写真2 と 2026-12-20 のスキャン）：
  //   - 面は鉛直で、座面の前の縁より奥に引っ込む。壁の裾の絞りには沿わない。
  //   - 上と下に横の枠、端と背ずりの合わせ目の下に縦の桟。その間がエキスパンドメタルの網。
  //   - 扉の脇の端は、座面の端より内で止まり、そこから壁へ斜めの板で塞ぐ。
  //   - 長い区画の両開き扉の側の端に、赤い枠の四角い口。
  // 2026-12-22 まで、壁の裾に沿って下が通路へ出る1枚の面に、4×2 cm の菱形の網目を貼っていた。
  // 面は、座席が沿う壁の線（seatWallAt）から測る。
  const kickFaceX = (station: number) => seatWallAt(station, cushionTop) - kick.faceFromLinerM;
  const addKick = (side: 1 | -1, run: (typeof seats.passengerSide)[number], seams: number[]) => {
    const insetAt = (end: string) => (end.endsWith("door") ? kick.doorEndInsetM : 0);
    // 運転台の対面の端は、面が前の壁に当たる所まで（面は鉛直で前の壁は寝ているので、足もとで当たる）。
    const atFrontWall = run.fromEnd === "front";
    let frontWallEnd = run.from;
    for (let pass = 0; pass < 4 && atFrontWall; pass += 1) {
      frontWallEnd = Math.max(...[floorY, cushionBottom].map((y) => frontLinerPointAt(kickFaceX(frontWallEnd), y)[0])) + frontEnd.wallGapM;
    }
    const from = atFrontWall ? frontWallEnd : run.from + insetAt(run.fromEnd);
    const to = run.to - insetAt(run.toEnd);
    // 面に平行な薄い板（aisle は通路の側へ出る量、depthBack は壁の側の厚み）。
    const slab = (a: number, b: number, y0: number, y1: number, aisle: number, depthBack: number) =>
      sweepSection(stationSamples(a, b), tipZ, (station) => {
        const x = kickFaceX(station);
        return [[side * (x + depthBack), y0], [side * (x - aisle), y0], [side * (x - aisle), y1], [side * (x + depthBack), y1]];
      });
    batch.add(kickPlate, kickUv(slab(from, to, floorY, cushionBottom, 0, 0.004), "mesh", floorY));
    // 枠：網のまわりの平らな縁（上・下・端・合わせ目の下）と、その外の同じ幅の帯（上・下・扉の側の端。少し出す）。
    const proud = kick.frameProudM;
    const flat = 0.001;
    const frame = (a: number, b: number, y0: number, y1: number, out: number) => batch.add(kickPlate, kickUv(slab(a, b, y0, y1, out, 0.002), "frame"));
    frame(from, to, cushionBottom - kick.topRailM, cushionBottom, flat);
    frame(from, to, floorY, floorY + kick.bottomRailM, flat);
    frame(from, to, cushionBottom - kick.stripM, cushionBottom, proud);
    frame(from, to, floorY + kick.stripBottomAboveFloorM, floorY + kick.stripBottomAboveFloorM + kick.stripM, proud);
    // 帯の縁と、網の板の縁の影の線（段は薄く、車内の明るさの補いの下では見えないので、細い灰の線を置く。黒くしない）。
    // 上と下の帯の縁の線は、扉の側の端の縦の帯の上も通って、蹴込みの端まで（帯より 2 mm 手前に置く。0.5 mm では
    // 縦の帯の面に埋もれて、端の手前で切れて見えた）。
    const edge = kick.stripEdgeLineM;
    const line = (a: number, b: number, y0: number, y1: number) => batch.add(kickPlate, kickUv(slab(a, b, y0, y1, proud + 0.002, 0.002), "line"));
    // 扉の側では、斜めの端の板の壁の側の端（座面の端から doorEndWallInsetM）まで延ばす：前から見て、線が蹴込みの
    // 端の角で切れない。
    const lineFrom = run.fromEnd.endsWith("door") ? run.from + kick.doorEndWallInsetM : from;
    const lineTo = run.toEnd.endsWith("door") ? run.to - kick.doorEndWallInsetM : to;
    line(lineFrom, lineTo, cushionBottom - kick.stripM - edge, cushionBottom - kick.stripM);
    line(lineFrom, lineTo, floorY + kick.stripBottomAboveFloorM + kick.stripM, floorY + kick.stripBottomAboveFloorM + kick.stripM + edge);
    // 網の上の無地の途中の線（網の板の上の縁、kick.panelTopLineAboveFloorM）。扉の側の端では、縦の帯の内から。
    const panelLineY = floorY + kick.panelTopLineAboveFloorM;
    line(from + (run.fromEnd.endsWith("door") ? kick.stripM : 0), to - (run.toEnd.endsWith("door") ? kick.stripM : 0), panelLineY, panelLineY + edge);
    const innerY0 = floorY + kick.bottomRailM;
    const innerY1 = cushionBottom - kick.topRailM;
    ([[from, run.fromEnd, 1], [to, run.toEnd, -1]] as const).forEach(([station, end, inward]) => {
      frame(Math.min(station, station + inward * kick.stileM), Math.max(station, station + inward * kick.stileM), innerY0, innerY1, flat);
      if (end.endsWith("door")) frame(Math.min(station, station + inward * kick.stripM), Math.max(station, station + inward * kick.stripM), floorY, cushionBottom, proud);
      if (end.endsWith("door")) {
        const inner = station + inward * kick.stripM;
        line(Math.min(inner, inner + inward * edge), Math.max(inner, inner + inward * edge), floorY + kick.stripBottomAboveFloorM + kick.stripM, cushionBottom - kick.stripM);
      }
    });
    seams.filter((seam) => seam > from + 0.2 && seam < to - 0.2).forEach((station) => {
      frame(station - kick.stileM / 2, station + kick.stileM / 2, innerY0, innerY1, flat);
      frame(station - kick.stripM / 2, station + kick.stripM / 2, floorY, cushionBottom, proud);
    });
    // 端の板：蹴込みの面の端から、壁へ。扉の脇は斜め（壁の側は座面の端から wallInsetM）、ほかの端は面に直角。
    ([[run.from, run.fromEnd, from, 1], [run.to, run.toEnd, to, -1]] as const).forEach(([seatEnd, end, faceEnd, inward]) => {
      const wallStation = end.endsWith("door") ? seatEnd + inward * kick.doorEndWallInsetM : faceEnd;
      const corner = (station: number, x: number, y: number) => [side * x, y, zAt(station)];
      const faceX = kickFaceX(faceEnd);
      // 前の壁に当たる端：面は足もとで壁に当たり、壁は上へ行くほど前へ寝るので、その間を、面と同じ平面の板でふさぐ。
      if (end === "front") {
        const wallEdge = Array.from({ length: 7 }, (_, k) => {
          const y = floorY + ((cushionBottom - floorY) * k) / 6;
          let station = faceEnd;
          for (let pass = 0; pass < 4; pass += 1) station = Math.min(faceEnd, frontLinerPointAt(kickFaceX(station), y)[0] + frontEnd.wallGapM);
          return corner(station, kickFaceX(station), y);
        });
        const top = corner(faceEnd, faceX, cushionBottom);
        const filler = new THREE.BufferGeometry();
        filler.setAttribute("position", new THREE.Float32BufferAttribute(
          wallEdge.slice(0, -1).flatMap((point, k) => [...top, ...point, ...wallEdge[k + 1], ...top, ...wallEdge[k + 1], ...point]), 3));
        filler.computeVertexNormals();
        batch.add(kickPlate, kickUv(filler, "frame"));
        return;
      }
      const quad = [
        corner(faceEnd, faceX, floorY), corner(wallStation, linerHalfWidthAt(wallStation, floorY), floorY),
        corner(wallStation, linerHalfWidthAt(wallStation, cushionBottom), cushionBottom), corner(faceEnd, faceX, cushionBottom),
      ];
      const plate = new THREE.BufferGeometry();
      // 両面（表と裏を別の三角形で持つ）。
      plate.setAttribute("position", new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2].flatMap((k) => quad[k]), 3));
      plate.computeVertexNormals();
      batch.add(kickPlate, kickUv(plate, "frame"));
    });
    // 赤い枠の口（kick.redFrame）：枠の4辺と、中の暗い面。
    const red = kick.redFrame;
    const redEnd = (run as { kickRedFrameAt?: "from" | "to" }).kickRedFrameAt;
    if (redEnd) {
      const dir = redEnd === "to" ? -1 : 1;
      const near = (redEnd === "to" ? to : from) + dir * (kick.stileM + red.fromStileM);
      const far = near + dir * red.widthM;
      const a = Math.min(near, far);
      const b = Math.max(near, far);
      const y0 = floorY + red.bottomAboveFloorM;
      const y1 = y0 + red.heightM;
      const band = red.bandM;
      batch.add(kickPlate, kickUv(slab(a + band, b - band, y0 + band, y1 - red.topBandM, 0.002, 0.002), "dark"));
      batch.add(kickPlate, kickUv(slab(a, b, y0, y0 + band, red.proudM, 0.002), "red"));
      batch.add(kickPlate, kickUv(slab(a, b, y1 - red.topBandM, y1, red.proudM, 0.002), "red"));
      batch.add(kickPlate, kickUv(slab(a, a + band, y0 + band, y1 - red.topBandM, red.proudM, 0.002), "red"));
      batch.add(kickPlate, kickUv(slab(b - band, b, y0 + band, y1 - red.topBandM, red.proudM, 0.002), "red"));
    }
  };
  const addSeatRun = (side: 1 | -1, run: (typeof seats.passengerSide)[number], seams: number[], cushionSeamList: number[]) => {
    const atFrontWall = run.fromEnd === "front";
    const gap = upholstery.seamGapM;
    // 背ずり。扉の脇でも座面の端まである（seats.armrest.source、DSC02346）。合わせ目は、写真とスキャンで見える所だけ
    // （seats.backSeams）。1枚ごとに、両端の壁の線の点を結ぶ平らな板。
    const backEdges = [run.from, ...seams.filter((seam) => seam > run.from && seam < run.to), run.to];
    const onWall = (station: number) => (y: number): PlanPoint => [station, seatWallAt(station, y)];
    for (let pad = atFrontWall ? 1 : 0; pad < backEdges.length - 1; pad += 1) {
      const from = backEdges[pad] + (pad > 0 ? gap / 2 : 0);
      const to = backEdges[pad + 1] - (pad < backEdges.length - 2 ? gap / 2 : 0);
      batch.add(moquette, backBoard(side, onWall(from), onWall(to), pad === 0, pad === backEdges.length - 2));
    }
    if (atFrontWall) {
      // 運転台の対面の先の1枚（seats.frontEnd.firstBack）：合わせ目から、隅の壁の前を、平らなまま斜めに渡る。
      // 板の向きは、座席の線から angleDeg だけ中心線へ振る。長さは lengthM。上の面は、板の上の縁から壁の際まで続く
      // （スキャンで、壁の際までえんじ）：平らな面を、壁の中まで延ばして止める（壁との境は、壁の面そのもの）。
      const first = frontEnd.firstBack;
      const seam = backEdges[1] - gap / 2;
      const line = Math.atan2(seatWallAt(seam + 1, backTop) - seatWallAt(seam, backTop), 1) + (first.angleDeg * Math.PI) / 180;
      const along: PlanPoint = [-Math.cos(line), -Math.sin(line)];
      const far = (y: number): PlanPoint => [seam + along[0] * first.lengthM, seatWallAt(seam, y) + along[1] * first.lengthM];
      batch.add(moquette, backBoard(side, far, onWall(seam), true, false));
      const topY = backTop - 0.004;
      const toWall: PlanPoint = [along[1], -along[0]];
      const [farS, farX] = far(topY);
      const shift = ([s, x]: PlanPoint, [ds, dx]: PlanPoint, k: number): PlanPoint => [s + ds * k, x + dx * k];
      // 両端は、板の上の角の丸み（back.endRadiusM）の内から。
      const ledgeFrom = shift([farS, farX], along, -back.endRadiusM);
      const ledgeTo: PlanPoint = [seam, seatWallAt(seam, topY)];
      batch.add(moquette, planFace(side, [ledgeFrom, ledgeTo, shift(ledgeTo, toWall, first.topIntoWallM), shift(ledgeFrom, toWall, first.topIntoWallM)], topY));
    }
    // 座面は、台車の上の切れ目でだけ分かれる（seats.cushionSeams。背ずりの先の短い1枚の合わせ目では分かれない）。
    const cushionSeams = cushionSeamList.filter((seam) => seam > run.from && seam < run.to);
    const cushionEdges = [run.from, ...cushionSeams, run.to];
    for (let piece = 0; piece < cushionEdges.length - 1; piece += 1) {
      const from = cushionEdges[piece] + (piece > 0 ? gap / 2 : 0);
      const to = cushionEdges[piece + 1] - (piece < cushionEdges.length - 2 ? gap / 2 : 0);
      const shape = cushionCorners(from, to);
      if (atFrontWall && piece === 0) {
        // 運転台の対面の先（seats.frontEnd）：座面は、台車の上の切れ目から前の壁まで1枚。端は、斜めの前の壁に沿って切れ、
        // 鼻先の角は小さく丸い。隅では、縁が壁の丸みに沿って、先の1枚の背ずりの下へ入る。
        const eq = floorY + frontEnd.wallContactAboveFloorM;
        const inRoom = ([s, x]: PlanPoint, [ns, nx]: PlanPoint): PlanPoint => [s + ns * frontEnd.wallGapM, x + nx * frontEnd.wallGapM];
        const wallPoint = (x: number): PlanPoint => {
          const [s0, x0] = frontLinerPointAt(x - 0.01, eq);
          const [s1, x1] = frontLinerPointAt(x + 0.01, eq);
          const length = Math.hypot(s1 - s0, x1 - x0);
          return inRoom(frontLinerPointAt(x, eq), [(x1 - x0) / length, -(s1 - s0) / length]);
        };
        const [chordFrom, chordTo] = frontEnd.wallChordFromCenterlineM;
        const chordA = wallPoint(chordFrom);
        const chordB = wallPoint(chordTo);
        // 前の縁（作者が OK した形、seats.frontEnd.cushionStep・cushionNose）：台車の上からは座席の線に平行。先で、縁が少し
        // 通路の側へ出て（cushionStep。なめらかに移る）、そこから中心線に平行、cushionNose.fromStation から前の壁までは、
        // まっすぐ、少しずつ中心線へ寄る。
        const step = frontEnd.cushionStep;
        const noseLine = frontEnd.cushionNose;
        const edgeAt = (station: number): PlanPoint => {
          const held = Math.max(station, step.toStation);
          const f = Math.max(0, Math.min(1, (step.fromStation - held) / (step.fromStation - step.toStation)));
          return [station, seatWallAt(held, cushionTop) - depth - step.outM * f * f * (3 - 2 * f) - Math.max(0, noseLine.fromStation - station) * noseLine.inPerM];
        };
        const stepSamples = 4;
        const edge = [
          edgeAt(noseLine.fromStation),
          ...Array.from({ length: stepSamples + 1 }, (_, n) => edgeAt(step.toStation + ((step.fromStation - step.toStation) * n) / stepSamples)),
        ];
        // 鼻先：前の壁の線（chordA→chordB）と、前の縁の線の交わる点。
        const edgeA = edgeAt(noseLine.fromStation - 0.1);
        const edgeB = edge[0];
        const cross = (a: PlanPoint, b: PlanPoint) => a[0] * b[1] - a[1] * b[0];
        const edgeDir: PlanPoint = [edgeB[0] - edgeA[0], edgeB[1] - edgeA[1]];
        const chordDir: PlanPoint = [chordB[0] - chordA[0], chordB[1] - chordA[1]];
        const k = cross([chordA[0] - edgeA[0], chordA[1] - edgeA[1]], chordDir) / cross(edgeDir, chordDir);
        const nose: PlanPoint = [edgeA[0] + edgeDir[0] * k, edgeA[1] + edgeDir[1] * k];
        // 隅：前の壁の線の終わり（chordTo）から、壁の丸みに沿って、背ずりの下（cornerUntilFromCenterlineM）まで。
        const cornerSteps = Math.ceil((frontEnd.cornerUntilFromCenterlineM - chordTo) / frontEnd.cornerStepM);
        const corner = Array.from({ length: cornerSteps }, (_, step) =>
          wallPoint(frontEnd.cornerUntilFromCenterlineM - ((frontEnd.cornerUntilFromCenterlineM - chordTo) * step) / cornerSteps));
        const start = corner[0];
        const seam = backEdges[1];
        const intoWall = 0.003;
        cushionPiece(side, [
          ...corner.map((point) => ({ point, radius: 0 })),
          { point: chordB, radius: 0 },
          { point: nose, radius: frontEnd.noseRadiusM },
          ...edge.map((point) => ({ point, radius: 0 })),
          ...shape.path.slice(2),
        ], [
          [seam, seatWallAt(seam, cushionTop) - cushionRearInset],
          // 隅の、背ずりの下：上の面を、壁の際まで（壁との境は、壁の面そのもの）。
          ...frontLinerCurveAt(cushionTop).filter(([s, x]) => s < seam - 0.05 && x > start[1]).reverse().map(([s, x]): PlanPoint => [s, x + intoWall]),
        ]);
      } else cushionPiece(side, shape.path, shape.rear);
    }
    // 蹴込みの途中の桟は、座面の切れ目の下。
    addKick(side, run, cushionSeams);
    ([[run.from, run.fromEnd, 1], [run.to, run.toEnd, -1]] as const).forEach(([station, end, inward]) => {
      // 肘掛けは座面の端のすぐ外に立つ（seats.armrest.outsideSeatEndM）。
      // 肘掛けは扉の脇の端だけ。連接側の端には肘掛けは無く、すぐ先に車端の握り棒が立つ（endPoleAt）。
      if (end.endsWith("door")) armrestAt(side, station - inward * seats.armrest.outsideSeatEndM);
      if (end === "articulation") endPoleAt(side);
    });
    // 網棚。連接側は妻板の手前まで。前（運転台の対面）は、作者が撮った保存車の写真7で網棚の端と鉤が最初の窓の縁を越えた
    // 壁の板（「窓ガラスをたたかないで下さい」の板）の上にあるので、最初の窓（客側1.26 mから）の手前
    // 1.2 mまで（旧来は1.4 mで、端が窓の上に出て鉤が窓の枠の前に下がっていた）。
    const rackFrom = run.fromEnd === "front" ? 1.2 : run.from;
    // 網棚が座席の端より手前で終わる区画（rackTo、保存車の写真）。
    const rackTo = Math.min((run as { rackTo?: number }).rackTo ?? run.to, GANGWAY.endFaceStation - 0.04);
    if (rackTo - rackFrom > 0.3) addLuggageRack(side, rackFrom, rackTo, run.fromEnd.endsWith("door"), rackTo === run.to && run.toEnd.endsWith("door"));
  };
  // 網棚（luggageRack、作者が撮った保存車の写真2）：菱目の網、前縁の丸パイプ（両端で壁へ曲がって戻る）、壁際の桟、
  // 窓の柱ごとと両端の三角の支え。旧来は灰色の平たい板と平たい帯だった。
  const rack = layout.luggageRack;
  const addLuggageRack = (side: 1 | -1, from: number, to: number, doorAtFrom = false, doorAtTo = false) => {
    const y = rack.topY;
    const wallAt = (station: number, height = y) => linerHalfWidthAt(station, height);
    const at = (station: number, inward: number, height = y) => new THREE.Vector3(side * (wallAt(station, height) - inward), height, zAt(station));
    // 網：壁際の桟（inward 0.02）から前縁のパイプの内側まで、水平の面。uvはメートル。
    const stations = stationSamples(from + 0.02, to - 0.02, 0.1);
    const netPositions: number[] = [];
    const netUvs: number[] = [];
    const netIndices: number[] = [];
    stations.forEach((station, ring) => {
      [0.02, rack.depthM - rack.pipeRadiusM].forEach((inward) => {
        const point = at(station, inward, y - 0.006);
        netPositions.push(point.x, point.y, point.z);
        netUvs.push(station, inward);
      });
      if (ring > 0) {
        const a = (ring - 1) * 2;
        netIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const net = new THREE.BufferGeometry();
    net.setAttribute("position", new THREE.Float32BufferAttribute(netPositions, 3));
    net.setAttribute("uv", new THREE.Float32BufferAttribute(netUvs, 2));
    net.setIndex(netIndices);
    net.computeVertexNormals();
    batch.add(rackNet, net);
    // 前縁のパイプ：棚の端で小さな半径で曲がって壁へ戻り、棚の端の縁になる（作者が撮った保存車の写真7：曲げの半径は
    // パイプの径の約2倍）。旧来は半径0.1 m。
    const bend = 0.05;
    const wallClear = rack.pipeRadiusM + 0.008;
    const pipePoints: THREE.Vector3[] = [at(from, wallClear), at(from, (wallClear + rack.depthM - bend) / 2)];
    for (let k = 0; k <= 6; k += 1) {
      const angle = (k / 6) * (Math.PI / 2);
      pipePoints.push(at(from + bend - Math.cos(angle) * bend, rack.depthM - bend + Math.sin(angle) * bend));
    }
    stationSamples(from + bend + 0.05, to - bend - 0.05, 0.3).forEach((station) => pipePoints.push(at(station, rack.depthM)));
    for (let k = 0; k <= 6; k += 1) {
      const angle = (k / 6) * (Math.PI / 2);
      pipePoints.push(at(to - bend + Math.sin(angle) * bend, rack.depthM - bend + Math.cos(angle) * bend));
    }
    pipePoints.push(at(to, (wallClear + rack.depthM - bend) / 2), at(to, wallClear));
    batch.add(stainless, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pipePoints, false, "centripetal"), Math.max(24, Math.round((to - from) * 30)), rack.pipeRadiusM, 8, false));
    // 壁際の桟。
    batch.add(stainless, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stationSamples(from + bend, to - bend, 0.3).map((station) => at(station, 0.02, y - 0.004)), false), 24, 0.006, 6, false));
    // 網棚の支え（2026-10-28 作者指摘「網棚の支持構造が窓から出てくる」、同日「窓の柱の支えは1本の
    // 曲げた平鋼ではなく、根元だけRが付いて太くなり、他はまっすぐ」「棚の端だけトラスに近く、網に平行な
    // 支えより上の面から吊る向きの支えがあり、縦の帯が3本ほど」。作者が撮った保存車の写真2・3・7）。
    //   - 窓の柱の支え（作者が撮った保存車の写真3を下から、作者が撮った保存車の写真2を横から）：網のすぐ下を、前縁のパイプの下の留め金から
    //     壁まで水平に渡るまっすぐな平鋼。壁の根元だけ下の縁が半径 rack.rootRadiusM で下へ広がって太く
    //     なり、壁の板にボルトで留まる。
    //   - 棚の端（作者が撮った保存車の写真2の左、作者が撮った保存車の写真7）：同じ水平の平鋼の上に、壁の高い所（rack.endDropM 上）から前の角へ
    //     下りる斜めの平鋼があり、水平の平鋼を縦の帯3本で上から吊る（トラス）。斜めの平鋼も壁の根元
    //     だけRで太くなる。前縁のパイプは端で小さな半径で壁へ戻る。
    // 支えは窓の柱ごと（2枚組の間の70 mmの柱にも、組の間の広い柱にも）に1本で、窓の途中には無い。
    const piers = side > 0 ? rack.pierStations.passengerSide : rack.pierStations.driverSide;
    const memberWidth = 0.026;
    const memberThickness = 0.007;
    // 横断面（station 一定）の中のまっすぐな平鋼。root（壁の側）から tip へ。flare が 0 でなければ、
    // 根元の長さ flare の間、flareSide（+1：軸の左＝上の側、−1：下の側）の縁が半径 flare の凹の弧で
    // 広がり、根元で厚さが thickness + flare になる。
    const member = (station: number, root: [number, number], tip: [number, number], thickness: number, width: number, flare = 0, flareSide: 1 | -1 = -1) => {
      const du = tip[0] - root[0];
      const dh = tip[1] - root[1];
      const length = Math.hypot(du, dh);
      const shape = new THREE.Shape();
      const half = thickness / 2;
      const s = flareSide;
      // 局所座標 (u：軸に沿って, v：軸の左)。外形を反時計回りに。
      const outline: Array<[number, number]> = [[0, -half], [length, -half], [length, half], [0, half]];
      if (flare > 0) {
        const arc: Array<[number, number]> = [];
        for (let k = 0; k <= 8; k += 1) {
          const angle = (k / 8) * (Math.PI / 2);
          // 弧の中心は (flare, s * (half + flare))。u = flare で縁に接し、u = 0 で v = s * (half + flare)。
          arc.push([flare - Math.sin(angle) * flare, s * (half + flare - Math.cos(angle) * flare)]);
        }
        if (s < 0) outline.splice(0, 1, ...arc.slice().reverse());
        else outline.splice(3, 1, ...arc);
      }
      shape.moveTo(outline[0][0], outline[0][1]);
      outline.slice(1).forEach(([u, v]) => shape.lineTo(u, v));
      shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
      const axis = [du / length, dh / length];
      const left = [-axis[1], axis[0]];
      const place = (u: number, v: number, w: number) => at(station + w - width / 2, root[0] + axis[0] * u + left[0] * v, root[1] + axis[1] * u + left[1] * v);
      const position = geometry.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) {
        const p = place(position.getX(i), position.getY(i), position.getZ(i));
        position.setXYZ(i, p.x, p.y, p.z);
      }
      // 写像が鏡像（行列式が負）なら面の向きを返す。
      const o = place(0, 0, 0);
      const ju = place(1e-3, 0, 0).sub(o);
      const jv = place(0, 1e-3, 0).sub(o);
      const jw = place(0, 0, 1e-3).sub(o);
      if (ju.clone().cross(jv).dot(jw) < 0) {
        const index = geometry.getIndex();
        if (index) {
          for (let i = 0; i < index.count; i += 3) {
            const t = index.getX(i + 1);
            index.setX(i + 1, index.getX(i + 2));
            index.setX(i + 2, t);
          }
        } else {
          for (let i = 0; i < position.count; i += 3) {
            const t = [position.getX(i + 1), position.getY(i + 1), position.getZ(i + 1)];
            position.setXYZ(i + 1, position.getX(i + 2), position.getY(i + 2), position.getZ(i + 2));
            position.setXYZ(i + 2, t[0], t[1], t[2]);
          }
        }
      }
      geometry.computeVertexNormals();
      batch.add(stainless, geometry);
    };
    const wallIn = 0.004;
    const armY = y - 0.014;
    const wallPlate = (station: number, top: number, bottom: number) => {
      member(station, [0.002, bottom], [0.002, top], 0.004, 0.034);
      const head = new THREE.CylinderGeometry(0.0055, 0.0055, 0.004, 10);
      head.rotateZ(Math.PI / 2);
      const p = at(station, 0.006, (top + bottom) / 2);
      batch.add(stainless, head.translate(p.x, p.y, p.z));
    };
    const horizontalSupport = (station: number, reach: number) => {
      const r = rack.rootRadiusM;
      member(station, [wallIn, armY], [reach, armY], memberThickness, memberWidth, r, -1);
      wallPlate(station, armY + memberThickness / 2, armY - memberThickness / 2 - r);
      // 前縁のパイプの下の留め金。
      const clamp = at(station, reach, y - 0.012);
      batch.add(stainless, new THREE.BoxGeometry(0.03, 0.012, 0.03).translate(clamp.x, clamp.y, clamp.z));
    };
    const endTruss = (station: number, reach: number) => {
      horizontalSupport(station, reach);
      // 斜めの平鋼は網の上：壁の高い所（網の上面から rack.endDropM 上）から前の角へ下りて、棚の端を
      // 上から吊る（2026-10-28 作者指摘「トラスの斜めが上下反対」）。根元は壁の側で、下の縁がRで太くなる。
      const high: [number, number] = [wallIn, y + rack.endDropM];
      const front: [number, number] = [reach - 0.01, y + 0.006];
      member(station, high, front, memberThickness, memberWidth, rack.rootRadiusM, -1);
      // 壁の板の上端は天井の内張りの下端（coveBottomY）の手前で止める。
      wallPlate(station, Math.min(high[1] + 0.02, layout.ceilingLining.coveBottomY - 0.004), high[1] - rack.rootRadiusM - memberThickness / 2);
      // 縦の帯3本：下の水平の平鋼から上の斜めの平鋼へ。
      [0.3, 0.5, 0.7].forEach((f) => {
        const u = high[0] + (front[0] - high[0]) * f;
        const h = high[1] + (front[1] - high[1]) * f;
        member(station, [u, armY + memberThickness / 2], [u, h], 0.005, 0.02);
      });
    };
    piers.filter((station) => station > from + 0.25 && station < to - 0.25).forEach((station) => horizontalSupport(station, rack.depthM));
    ([[from, 1], [to, -1]] as const).forEach(([end, inward]) => endTruss(end + inward * 0.01, rack.depthM - 0.006));
    void doorAtFrom;
    void doorAtTo;
  };
  // 第1車体では運転士側が -x（前を向いて左）、客側が +x。
  seats.passengerSide.forEach((run, index) => addSeatRun(1, run, seats.backSeams.passengerSide[index] ?? [], seats.cushionSeams.passengerSide[index] ?? []));
  seats.driverSide.forEach((run, index) => addSeatRun(-1, run, seats.backSeams.driverSide[index] ?? [], seats.cushionSeams.driverSide[index] ?? []));

  // 両開き戸に向かって左の座席の端の箱（seats.endBox、2026-11-07 のスキャンと保存車の写真、守谷の記事の写真⑩）。
  // 床から立つ板金の箱で、通路の側の面は鉛直、上の面は平ら、壁の側は内張りに沿う。稜は板金を折った丸み。
  // 箱と座席の端の間は低い段で、同じ高さの薄い巾木が箱の足もとを戸口の側まで回る。肘掛けの輪は座席の端に立ったまま（箱には付かない）。
  {
    const endBox = seats.endBox;
    const step = endBox.step;
    const skirt = endBox.skirt;
    const ARC = 6;
    // 断面（車体の中心からの距離と高さ）。前後の端では、角の丸みの分だけ通路の側の面と上の面を引っ込める。
    const standingSolid = (side: 1 | -1, from: number, to: number, face: number, top: number, radius: number, roundFrom: boolean, roundTo: boolean) => {
      const samples = new Set([from, to]);
      for (let k = 1; k <= ARC; k += 1) {
        const d = radius * (1 - Math.cos((k / ARC) * (Math.PI / 2)));
        if (roundFrom) samples.add(from + d);
        if (roundTo) samples.add(to - d);
      }
      const insetAt = (station: number) => {
        const e = Math.min(roundFrom ? station - from : Infinity, roundTo ? to - station : Infinity);
        if (e >= radius) return 0;
        return radius - Math.sqrt(Math.max(0, radius * radius - (radius - e) * (radius - e)));
      };
      // 稜の丸みは、面をなめらかにつないで見せる（折り目より浅い角は、法線をならす）。
      return shadeByFacing(toCreasedNormals(sweepSection([...samples].sort((a, b) => a - b), tipZ, (station) => {
        const inset = insetAt(station);
        const f = face + inset;
        const t = top - inset;
        const arc = Array.from({ length: ARC + 1 }, (_, k) => {
          const a = (Math.PI / 2) * (k / ARC);
          return [f + radius - radius * Math.cos(a), t - radius + radius * Math.sin(a)] as SectionPoint;
        });
        // 壁の側は内張りの面に当てる（すき間も食い込みも作らない）。
        const wall = [1, 0.75, 0.5, 0.25, 0].map((k) => {
          const y = floorY + (t - floorY) * k;
          return [linerHalfWidthAt(station, y), y] as SectionPoint;
        });
        return ([[f, floorY], ...arc, ...wall] as SectionPoint[]).map(([halfWidth, y]) => [side * halfWidth, y] as const);
      }), Math.PI / 5), layout.reliefShading.topLight);
    };
    seatEndBoxRanges().forEach(({ side, toward, seatEnd, seatFace, doorFace }) => {
      const face = endBox.faceFromCenterlineM;
      batch.add(cabGrey, standingSolid(side, Math.min(seatFace, doorFace), Math.max(seatFace, doorFace), face, floorY + endBox.topAboveFloorM, endBox.edgeRadiusM, true, true));
      // 巾木：段と同じ高さの薄い板が、箱の通路の側と戸口の側の面を回る（上の縁は角）。
      const skirtEnd = doorFace + toward * skirt.projectionM;
      batch.add(cabGrey, standingSolid(side, Math.min(seatFace, skirtEnd), Math.max(seatFace, skirtEnd), face - skirt.projectionM, floorY + step.heightAboveFloorM, skirt.edgeRadiusM, toward < 0, toward > 0));
      // 低い段：座席の蹴込みの端の斜めの板（seats.kick.doorEndInsetM）から、箱の座席の側の面まで。両端は突き当てる。
      const seatSide = seatEnd - toward * kick.doorEndInsetM;
      batch.add(cabGrey, standingSolid(side, Math.min(seatSide, seatFace), Math.max(seatSide, seatFace), face - step.projectionM, floorY + step.heightAboveFloorM, step.edgeRadiusM, false, false));
    });
  }

  // 握り棒2本と、つり手を兼ねる鋳物の受け。
  const railFrom = 1.3;
  // 握り棒は妻の室内側の面の手前まで（作者が撮った保存車の写真6の右：妻の手前の受けで終わる）。
  const railTo = GANGWAY.endFaceStation - 0.06;
  // 握り棒の位置（2026-10-28 作者再指摘「網棚と手すりの支持位置の上下が逆に見える」）：作者が撮った保存車の写真2・3では、
  // 中心から壁へ向かって ファンの覆い → そのすぐ脇の灯具 → 握り棒（受けは壁の側の天井に留まる）
  // → 天井の弧の広告枠・通風口 → 網棚 の順で、握り棒は網棚より高く内側にある。旧来は握り棒
  // （x 0.62、2.26 m）が網棚（前縁 x 0.80、2.36 m）より低く、灯具（x 0.79）が握り棒の外にあった。
  // 握り棒の位置と受けの形は REF-VEH-DEHA200-INTERIOR-LAYOUT の grabRail（作者が撮った保存車の写真から。
  // 高さは 2026-12-22 に 2.50 → 2.53 m：受けの丈を玉の径の約3.05倍と読み直した）。受けは deha200GrabRailBracket.ts。
  const railX = layout.grabRail.railCenterFromCenterlineM;
  const railY = layout.grabRail.railHeightAboveRailM;
  const railRadius = layout.grabRail.railRadiusM;
  // 握り棒は戸口の上で切れる（2026-11-07 作者が撮った保存車の写真 DSC02346：扉の上には網棚も握り棒も
  // 無く、握り棒は戸口の脇の柱の上で端の蓋で終わる）。戸口ごとに区切った区間ごとに1本。
  const doorways = doorwayStationRanges();
  const railSegments = (side: 1 | -1) => {
    const segments: Array<[number, number]> = [];
    let start = railFrom;
    doorways.filter((door) => door.side === side).sort((a, b) => a.from - b.from).forEach((door) => {
      if (door.from - start > 0.3) segments.push([start, Math.min(door.from, railTo)]);
      start = Math.max(start, door.to);
    });
    if (railTo - start > 0.3) segments.push([start, railTo]);
    return segments;
  };
  ([-1, 1] as const).flatMap((side) => railSegments(side).map(([from, to]) => [side * railX, from, to] as const)).forEach(([x, from, to]) => {
    const side = Math.sign(x);
    batch.addAt(stainless, new THREE.CylinderGeometry(railRadius, railRadius, to - from, 10), { x, y: railY, z: zAt((from + to) / 2) }, new THREE.Euler(Math.PI / 2, 0, 0));
    // 受けは握り棒の両端と、その間に約0.95 mごと。
    const count = Math.max(2, Math.round((to - from) / 0.95) + 1);
    for (let index = 0; index < count; index += 1) {
      const station = from + 0.03 + ((to - from - 0.06) * index) / (count - 1);
      const parts = grabRailBracketGeometries((u) => ceilingLiningY(station, Math.abs(x) + u) - railY);
      parts.forEach((part) => {
        // 形の u を壁の側（side の向き）へ。左は y 軸まわりに回して返す（鏡像にしない）。
        if (side < 0) part.rotateY(Math.PI);
        batch.addAt(ivory, part, { x, y: railY, z: zAt(station) });
      });
    }
    // 握り棒の両端は、玉の外へ出て真鍮色の蓋で終わる（作者が撮った保存車の写真 DSC02346・IMG_20260812_134122）。
    ([[from, -1], [to, 1]] as const).forEach(([station, direction]) => {
      const cap = new THREE.SphereGeometry(railRadius + 0.002, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2);
      cap.scale(1, layout.grabRail.endCapPastRailM / (railRadius + 0.002), 1);
      cap.rotateX(direction * Math.PI / 2);
      batch.addAt(brass, cap, { x, y: railY, z: zAt(station) });
    });
  });
  // 灯具：ファンの覆いの両脇に、天井から少し下がった平たい帯が1本ずつ通り、その上に 40W の蛍光灯の管が
  // 片側5本、間をあけて1列に並ぶ（1955年の『工芸ニュース』「40W を一両に20燈」と、保存車の帯に残る受け口5組。
  // 保存車は管を1つおきに抜いている。REF-VEH-DEHA200-INTERIOR-LAYOUT の ceilingLamps）。
  // 帯と管は、その位置の天井の弧の高さと傾きに置く（前の方は平面の絞りで弧が下がる）。
  const lamps = layout.ceilingLamps;
  const lampX = interiorLampLine().xM;
  const stripPlan = lampStripPlan();
  [-lampX, lampX].forEach((x) => {
    // 帯は継ぎ目で切った板（lampStripPlan）。
    stripPlan.pieces.forEach(({ from, to }) => {
      const seat = lampSeat(x, from, to);
      const drop = lamps.strip.dropM / 2;
      batch.addAt(ivory, new THREE.BoxGeometry(lamps.strip.widthM, lamps.strip.dropM + 0.01, to - from + 0.004), { x: x + seat.normal.x * drop, y: seat.surfaceY + seat.normal.y * drop + 0.005, z: zAt(seat.middle) }, new THREE.Euler(0, 0, seat.slope));
    });
    // 管と管の間の板の、丸い頭のねじ（塗りがかぶっている）と、まん中の板の小さな受け（色は interiorLampStripShadeGeometry の殻）。
    const onStrip = (station: number, across: number, below: number) => {
      const { seat, point } = stripPlan.at(x, station, across, below);
      return { position: { x: point[0], y: point[1], z: zAt(point[2]) }, rotation: new THREE.Euler(0, 0, seat.slope) };
    };
    const joints = lamps.strip.joints;
    stripPlan.screws.forEach(({ station, across }) => {
      const head = new THREE.SphereGeometry(joints.screw.headRadiusM, 8, 3, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
      head.scale(1, joints.screw.headHeightM / joints.screw.headRadiusM, 1);
      const { position, rotation } = onStrip(station, across, lamps.strip.dropM);
      batch.addAt(ivory, head, position, rotation);
    });
    stripPlan.spareSockets.forEach((station) => {
      const socket = joints.spareSocket;
      const flange = onStrip(station, 0, lamps.strip.dropM + socket.flangeDropM / 2);
      batch.addAt(ivory, new THREE.CylinderGeometry(socket.flangeRadiusM, socket.flangeRadiusM, socket.flangeDropM, 16), flange.position, flange.rotation);
      const body = onStrip(station, 0, lamps.strip.dropM + socket.flangeDropM + socket.lengthM / 2);
      batch.addAt(ivory, new THREE.CylinderGeometry(socket.topRadiusM, socket.bottomRadiusM, socket.lengthM, 14), body.position, body.rotation);
    });
    interiorLampTubeStations().forEach(({ from, to }) => {
      const seat = lampSeat(x, from, to);
      const below = (distance: number, station: number) => ({ x: x + seat.normal.x * distance, y: seat.surfaceY + seat.normal.y * distance, z: zAt(station) });
      const tubeDrop = lampTubeDropM();
      batch.addAt(lamp, new THREE.CylinderGeometry(lamps.tubeRadiusM, lamps.tubeRadiusM, lamps.tubeLengthM, 12), below(tubeDrop, seat.middle), new THREE.Euler(Math.PI / 2, 0, 0));
      // 管の両端の白い受け口。
      [from - lamps.socket.lengthM / 2 + 0.012, to + lamps.socket.lengthM / 2 - 0.012].forEach((station) => {
        batch.addAt(ivory, new RoundedBoxGeometry(lamps.socket.widthM, lamps.socket.dropM, lamps.socket.lengthM, 2, 0.008), below(lamps.strip.dropM + lamps.socket.dropM / 2, station), new THREE.Euler(0, 0, seat.slope));
      });
    });
  });
  // ファンデリア（天井の軸流送風機）4か所。
  layout.ceilingFans.stationsFromBodyEndM.forEach((fromEnd) => {
    const z = zAt(BODY_END_STATION - fromEnd);
    const fanCeilingY = ceilingLiningY(BODY_END_STATION - fromEnd, 0);
    // 作者が撮った保存車の写真3・6：丸い覆いは浅いドームで、外周に平たい縁、縁にねじ4本（旧来は平たい円盤と黒い輪）。
    const r = layout.ceilingFans.radiusM;
    const coverProfile = [
      [0, -0.065], [r * 0.35, -0.062], [r * 0.65, -0.052], [r * 0.85, -0.038], [r * 0.95, -0.026],
      [r, -0.02], [r + 0.04, -0.016], [r + 0.045, -0.008], [r + 0.045, 0],
    ].map(([radius, y]) => new THREE.Vector2(radius, y));
    batch.addAt(fanGrille, new THREE.LatheGeometry(coverProfile, 40), { x: 0, y: fanCeilingY, z });
    [0, 1, 2, 3].forEach((k) => {
      const angle = Math.PI / 4 + (k * Math.PI) / 2;
      batch.addAt(stainless, new THREE.SphereGeometry(0.009, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), { x: Math.cos(angle) * (r + 0.022), y: fanCeilingY - 0.017, z: z + Math.sin(angle) * (r + 0.022) }, new THREE.Euler(Math.PI, 0, 0));
    });
  });

  // 片隅運転台（運転士側の半分だけ）。形はスキャンの上面高さ図と作者が撮った保存車の写真1・7から。
  const top = cab.consoleTopY;
  const panel = cab.instrumentPanel;
  // 前面窓（形式図の窓、deha200Geometry）。鼻の座標の奥行き z は、ここの station では
  // NOSE_LOWER_RADIUS − z になる。窓の面の室内向きの法線は、左（運転士側）が
  // (tan16°, −tan20°, 1)、右が (−tan16°, −tan20°, 1)：上ほど運転士側へ寝て、平面ではV字。
  const toInterior = (p: { x: number; y: number; z: number }) => ({ x: p.x, y: p.y, station: NOSE_LOWER_RADIUS - p.z });
  const windowInward = (side: -1 | 1) => new THREE.Vector3(
    -side * Math.tan(THREE.MathUtils.degToRad(FRONT_V_HALF_ANGLE_DEGREES)),
    -Math.tan(THREE.MathUtils.degToRad(FRONT_WINDOW_REARWARD_RAKE_DEGREES)),
    1,
  ).normalize();
  const windowFrame = cab.windowFrame;
  // 計器盤（独立した箱）：上面は1枚の斜面で、運転士側の端から上がり、奥の縁は前面窓の
  // 窓枠の下（ガラスの下の辺から室内へ見込みだけ入った線）に当たる。窓は平面でV字なので
  // 奥の縁は斜めに走る。窓枠の下と斜面の間は窓枠の立ち上がりでふさぐ。
  // 主幹制御器とブレーキ弁の台とはつながっていない（作者指摘 2026-10-09、作者が撮った保存車の写真1）。
  const [glassInnerBottom, glassOuterBottom] = frontWindowGlassCorners3D(-1).map(toInterior);
  // 窓枠の下の立ち上がり：窓枠は4辺とも同じ断面（cab.windowFrame.section）で、下の辺の縁の外の線の裏から、
  // 窓の面から bottomReveal.depthM の、ガラスに平行な面が机まで下りる（縁はこの面から立つ）。
  // 2026-11-13 作者：下の辺だけスキャンの棚の断面（戸の枠が細く、すき間が無く、縁が 3.5 cm）にしていて、
  // 柱の足の隅で断面がねじれて C 面に見えた。写真 では、戸の枠とすき間は隅を同じ幅で回って下の辺へ続く。
  // スキャンの棚は、この段（戸の枠 → 縁 → 立ち上がり）を丸めて拾ったもの。
  const bottomReveal = windowFrame.bottomReveal;
  /** 窓の上・外の縦・下で、ガラスの縁から固定の枠の縁の外までの距離[m]。 */
  const frameOuterOffset = windowFrame.section.sashWidthM + windowFrame.section.gapM + windowFrame.section.rimWidthM;
  /** 下の辺で、ガラスの四角の下の辺から固定の枠の外の線までの距離[m]。戸の下の枠（見えるガラスの下の辺から形式図の内の輪郭の下の辺まで）は四角の下の辺より上にあるので、戸の枠の幅は入らない。 */
  const frameBottomOuterOffset = windowFrame.section.gapM + windowFrame.section.rimWidthM;
  /** 窓の面に沿って上向き（下の辺に垂直）。左右の窓で同じ（V字は平面の向きだけ）。 */
  const windowUp = new THREE.Vector3(0, Math.cos(THREE.MathUtils.degToRad(FRONT_WINDOW_REARWARD_RAKE_DEGREES)), Math.sin(THREE.MathUtils.degToRad(FRONT_WINDOW_REARWARD_RAKE_DEGREES)));
  // 立ち上がりの上の端は、縁の外の線より 4 mm 内（縁の裏に入る）。
  const sillInward = windowInward(-1).multiplyScalar(bottomReveal.depthM).addScaledVector(windowUp, -(frameBottomOuterOffset - 0.004));
  /** 窓枠の下の縁（見込みの奥の端）。 */
  // 柱の側は、ガラスの角より中心寄り（車体の中心、台の右の縁）まで、下の辺の線をそのまま延ばす。
  const sillFromT = (cab.consoleInnerX - glassInnerBottom.x) / (glassOuterBottom.x - glassInnerBottom.x);
  const sillAt = (x: number) => {
    const t = Math.max(sillFromT, Math.min(1, (x - glassInnerBottom.x) / (glassOuterBottom.x - glassInnerBottom.x)));
    return {
      station: glassInnerBottom.station + (glassOuterBottom.station - glassInnerBottom.station) * t + sillInward.z,
      y: glassInnerBottom.y + (glassOuterBottom.y - glassInnerBottom.y) * t + sillInward.y,
    };
  };
  // 前面窓の面（ガラスの縁の点の面）と、そこから室内へ depth の平行な面。窓の上の板（headPlate）と、
  // その面に天井の前の縁を着けるのに使う。左右の窓の面は車体の中心（x 0）で交わる。
  const windowLoop = (side: -1 | 1) => frontWindowGlassLoop3D(side).map(toInterior).map((p) => new THREE.Vector3(p.x, p.y, zAt(p.station)));
  /** 窓の面から室内へ depth の面の上で、(x, y) の点の station。 */
  const stationOnWindowPlane = (x: number, y: number, depth: number) => {
    const side = x < 0 ? -1 : 1;
    const n = windowInward(side);
    const o = windowLoop(side)[0];
    return o.z + (depth - n.x * (x - o.x) - n.y * (y - o.y)) / n.z - tipZ;
  };
  /** 窓の上の板の面で、station の所の高さ（板は窓の面に平行で、後ろほど高い）。 */
  const headPlateYAt = (x: number, station: number) => {
    const side = x < 0 ? -1 : 1;
    const n = windowInward(side);
    const o = windowLoop(side)[0];
    return o.y + (windowFrame.headPlate.depthM - n.x * (x - o.x) - n.z * (zAt(station) - o.z)) / n.y;
  };
  /**
   * 窓の上の板の下の縁（額縁の外の縁が板の面に着く線）の、x での点。外の上の隅のガラスの縁から、
   * 窓の面の中で上の辺に垂直に（戸の枠 ＋ すき間 ＋ 縁の幅）、法線に headPlate.depthM。
   */
  const headPlateBase = (side: -1 | 1) => {
    const loop = windowLoop(side);
    const perCorner = loop.length / 4;
    const [outerTop, innerTop] = [loop[3 * perCorner - 1], loop[3 * perCorner]];
    const n = windowInward(side);
    const along = innerTop.clone().sub(outerTop).normalize();
    const up = new THREE.Vector3().crossVectors(n, along).normalize();
    if (up.y < 0) up.negate();
    const base = outerTop.clone()
      .addScaledVector(up, windowFrame.section.sashWidthM + windowFrame.section.gapM + windowFrame.section.rimWidthM)
      .addScaledVector(n, windowFrame.headPlate.depthM);
    return { base, along, up, at: (x: number) => base.clone().addScaledVector(along, (x - base.x) / along.x) };
  };
  /** column（station → x・y）が窓の上の板に着く station。 */
  const stationAtHeadPlate = (column: (station: number) => [number, number]) => {
    let station = 0.6;
    for (let i = 0; i < 12; i += 1) {
      const [x, y] = column(station);
      station = stationOnWindowPlane(x, y, windowFrame.headPlate.depthM);
    }
    return station;
  };
  // 運転台は1つの箱（2026-10-29 作者指摘、作者が撮った保存車の写真1・7）。計器盤の板は車体の中心（x 0）まで続き、
  // 鼻先側で前面窓の下の棚（V字）に当たって終わる。棚のほうが高い分は窓に平行な立ち上がりでつなぐ。
  // 運転士側は、左の側窓の先端あたり（cutStation）でレールに垂直な縦の壁で切られ（切る線は
  // 横一直線、縁は丸い）、壁は同じ灰色で床まで落ちる。主幹制御器とブレーキ弁の台は板の上に
  // 載るのではなく、この縦の壁の手前に横に並んで張り付く（台の奥の面＝壁）。
  // 2026-11-08 作者判断（「スキャンと写真を尊重して」、2026-11-07 のスキャン）：板は運転士側の縁から
  // 一定の傾きで上がる斜面（計器が載る）と、その奥の水平な面（窓の立ち上がりまで）の2面。
  // 2026-10-29 の「窓の下の縁の延長の1枚の板（約20°）」は捨てた。
  const desk = panel.deskScan2026_11_07;
  const slope = desk.slope;
  const panelTilt = Math.atan(slope);
  const cutStation = panel.cutStation;
  const bendStation = desk.bendStation;
  const flatY = desk.flatY;
  const edgeR = panel.edgeRoundM;
  const riserNormal = windowInward(-1);
  /** 板が棚に当たる station（x ごと、窓のV字に沿う）。 */
  const deskEdgeAt = (x: number) => sillAt(x).station;
  /**
   * 板の高さ。奥（鼻先側）は前後に水平、折れ目から運転士側は一定の傾きで下がる（切る線より後ろに板はない）。
   * 板は1枚のまま、左（壁の側）へ leftDropPerM だけ下がる（2026-11-07 のスキャン、deskScan2026_11_07 の注記）。
   */
  const surfaceAt = (x: number, station: number) => flatY - Math.max(0, station - bendStation) * slope - Math.max(0, -x) * desk.leftDropPerM;
  const tiltAt = (_x: number, station: number) => (station > bendStation ? panelTilt : 0);
  /**
   * 壁ぎわ：机の板・立ち上がりの板・箱の左の端は、内張りの面に CAB_WALL_EMBED_M だけ入れて当てる（端は壁の裏に隠れる）。
   * 2026-12-22 までは内張りの式から 2 cm 室内（板は 1.6 cm）に置いていた：内張りのメッシュが式より室内にあった
   * （脇窓の枠の座と柱の薄くする量）のを避けた値で、壁と板の間が溝になり、立ち上がりの板の左の端が柱の足の手前で
   * 宙に切れて見えた（作者「歪んでて全くダメ」の赤ペン「NG at all」）。今は壁のメッシュも同じ式（cabSideWallTarget）。
   */
  const CAB_WALL_EMBED_M = 0.003;
  const wallXAt = (station: number, y: number) => -(linerHalfWidthAt(station, y) + CAB_WALL_EMBED_M);
  // 立ち上がりの面（窓に平行）を棚の奥の端から板まで下りた所。鋼板はそこから始める。
  const riserDown = new THREE.Vector3(0, -1, 0).addScaledVector(riserNormal, riserNormal.y).normalize();
  // 立ち上がりは窓に平行に下りて、板に当たる所まで。前は「窓より下の鼻先は station 0.15 より前へ出ない」（テストの
  // 目安で、測った値ではなかった）で中心寄りを止めていて、柱の足の下で板と前の壁の間が空いた（2026-11-13 作者）。
  // 立ち上がりの足は外板（中心で station 約 0.03）より十分奥。
  const riserFootAt = (x: number) => {
    const edge = sillAt(x);
    // 棚の奥の端から窓に平行に下りて、板に当たる所（板は折れているので二分法で探す）。
    const above = (k: number) => edge.y + riserDown.y * k - surfaceAt(x, edge.station + riserDown.z * k);
    let [low, high] = [0, 0.5];
    if (above(0) <= 0) high = 0;
    for (let i = 0; i < 40 && high > 0; i++) {
      const middle = (low + high) / 2;
      if (above(middle) > 0) low = middle; else high = middle;
    }
    const k = high;
    return { station: edge.station + k * riserDown.z, k };
  };
  const skinRearAt = (x: number) => riserFootAt(x).station + 0.001;
  // 上面は、穴のあいた薄い鋼板（下の skin）。箱の上はその下へ下げ、圧力計と窓が穴の奥に
  // 沈むようにする（作者が撮った保存車の写真1）。箱は床から立ち、左は各高さの壁に沿う。運転士側の端は、板の
  // 縁を半径 edgeR で丸めてから縦の壁（掃引の終わりの面）で床まで落ちる。
  // 箱（板の下）は consoleFromStation から。
  const boxFrom = cab.consoleFromStation;
  // 壁は高さで形が変わる（裾の絞り、角の柱の薄い所）ので、細かく刻む。
  const boxHeights = [0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0];
  // 丸めの断面：中心 (cutStation − edgeR, 板の高さ − edgeR)。板の面から壁の面まで 90°。
  const roundFrom = cutStation - edgeR;
  const roundSteps = 6;
  const roundStations = Array.from({ length: roundSteps }, (_, i) => roundFrom + edgeR * Math.sin((Math.PI / 2) * ((i + 1) / roundSteps)));
  const roundDrop = (station: number) => {
    if (station <= roundFrom) return 0;
    const sin = Math.min(1, (station - roundFrom) / edgeR);
    return edgeR * (1 - Math.cos(Math.asin(sin)));
  };
  const boxStations = [...stationSamples(boxFrom, roundFrom, 0.02), ...roundStations];
  // 取り付け物の配置は、2026-11-07 のスキャンで解いたカメラで写真 から読んだ値
  // （layout2026_11_08）：x はそのまま、奥行きは板の手前の縁（丸めの始まり）から斜面に沿って
  // 奥への距離（along）。同じ along の物は線路に垂直な1列に並ぶ（メーター2つと四角い計器）。
  const fittings = panel.fittings;
  const panelLayout = panel.layout2026_11_08;
  const stationAt = (along: number) => {
    const slopeLength = (roundFrom - bendStation) / Math.cos(panelTilt);
    return along <= slopeLength ? roundFrom - along * Math.cos(panelTilt) : bendStation - (along - slopeLength);
  };
  const gauges = (panelLayout.gauges as Array<[number, number]>).map(([x, along]) => [x, stationAt(along)] as [number, number]);
  const [windowX, windowStation] = [panelLayout.window[0], stationAt(panelLayout.window[1])];
  const plateRect = (plate: { x0: number; x1: number; along0: number; along1: number }) => [plate.x0, stationAt(plate.along1), plate.x1, stationAt(plate.along0)] as [number, number, number, number];
  const plates = [plateRect(panelLayout.meterPlate), plateRect(panelLayout.stripPlate)];
  // ねじ：メーター板と右の細い板の四隅と、メーター板の上下の辺の中ほど。
  const plateScrews = plates.flatMap(([x0, s0, x1, s1], index) => {
    const inset = 0.011;
    const corners: Array<[number, number]> = [[x0 + inset, s0 + inset], [x1 - inset, s0 + inset], [x0 + inset, s1 - inset], [x1 - inset, s1 - inset]];
    return index === 0 ? [...corners, [(x0 + x1) / 2 + 0.02, s0 + inset], [(x0 + x1) / 2 - 0.02, s1 - inset]] as Array<[number, number]> : corners;
  });
  const seamStation = plates[0][1];
  // 継ぎ目の線は、机の平らな面のある所だけに引く：左は、板の奥の折れ上がり（窓のV字に沿う。奥の端から約 3 cm）が
  // 継ぎ目の station に来る x から。
  // 絵は鋼板を平らに伸ばした座標なので、それより左では同じ station に立ち上がりの板が来る。
  const seamLeftX = (() => {
    let [low, high] = [-1, cab.consoleInnerX];
    for (let i = 0; i < 30; i += 1) {
      const middle = (low + high) / 2;
      if (skinRearAt(middle) + 0.03 > seamStation) low = middle; else high = middle;
    }
    return high;
  })();
  batch.add(consoleGrey, sweepSection(boxStations, tipZ, (station) => {
    const right = cab.consoleInnerX;
    const ring: SectionPoint[] = [[right, floorY]];
    // 箱の上は板の下 3 cm。前面窓の高さ（1.38〜）では窓のガラスの面より前へ出てはいけない
    // （test）ので、ガラスの面より鼻先側では 1.375 に抑える。穴の奥は圧力計の文字板と窓の
    // レンズがふさぐ。
    const topAt = (x: number) => {
      const y = surfaceAt(x, Math.min(station, roundFrom)) - 0.03 - roundDrop(station);
      return y >= 1.38 && station < NOSE_LOWER_RADIUS - frontPaneDepthAt(x, y) + 0.01 ? 1.375 : y;
    };
    const topSamples = 8;
    const left = wallXAt(station, topAt(-0.9));
    for (let i = 0; i <= topSamples; i++) {
      const x = right + ((left - right) * i) / topSamples;
      ring.push([x, topAt(x)]);
    }
    const topLeft = topAt(left);
    boxHeights.forEach((t) => {
      const h = floorY + (topLeft - floorY) * t;
      ring.push([wallXAt(station, h), h]);
    });
    return ring;
  }));
  // 右の縁：鼻先から仕切の下まで、台の右端（車体の中心）に沿う角張った立ち上がり（作者が撮った保存車の写真1のG9〜H11）。
  // 上はブレーキ弁の把手（1.382）より下。
  // 前の端は前の壁に当てる（スキャンで station 約 0.11、写真 で縁は柱の足の下まで来る）。高さごとに、
  // 外板の内（外板から 6 mm、内張りの裏に入る）まで。窓枠の下の外の線より上に出る所があれば、窓枠の縁の面まで。
  // 前は station 0.2（箱の始まり）で止めていて、前の壁との間が約 12 cm 空いた（2026-11-13 作者「あき」）。
  const rim = panel.rightRim;
  {
    const front = 0.05;
    // 車体の中心（consoleInnerX）を挟んで左右同じ幅。上の2つの角は topCornerRadiusM で丸める。
    const [x0, x1] = [cab.consoleInnerX - rim.widthM / 2, cab.consoleInnerX + rim.widthM / 2];
    const rimDepth = (FRONT_GLASS_RECESS + FRONT_GLASS_THICKNESS) / windowInward(-1).z + windowFrame.section.sashProudM + windowFrame.section.rimStepM;
    const glassBottomYAt = (x: number) => glassInnerBottom.y + (glassOuterBottom.y - glassInnerBottom.y) * (x - glassInnerBottom.x) / (glassOuterBottom.x - glassInnerBottom.x);
    const frameBottomYAt = (x: number) => glassBottomYAt(Math.min(x, glassInnerBottom.x)) - frameBottomOuterOffset * windowUp.y;
    const endAt = (x: number, y: number) => y >= frameBottomYAt(x) - 1e-6
      ? stationOnWindowPlane(x, y, rimDepth)
      : bodySurfaceStationAt(Math.abs(x) / bodySideXAt(y), y) + 0.006;
    // 前の端の面は高さごとに壁へ当てるので、縦の辺に点を足す。
    const top = rim.topY;
    const cut = Math.min(top, frameBottomYAt(x0));
    const heights = [...Array.from({ length: 12 }, (_, i) => floorY + ((cut - 0.001 - floorY) * i) / 11), cut, top].filter((y, i, all) => i === 0 || y > all[i - 1] + 1e-4);
    const r = rim.topCornerRadiusM;
    const arc = (cx: number, from: number) => Array.from({ length: 5 }, (_, i): SectionPoint => {
      const angle = from + (i / 4) * (Math.PI / 2);
      return [cx + r * Math.cos(angle), top - r + r * Math.sin(angle)];
    });
    const sideHeights = heights.filter((y) => y < top - r - 1e-4);
    const profile: SectionPoint[] = [
      ...sideHeights.map((y) => [x1, y] as SectionPoint),
      ...arc(x1 - r, 0),
      ...arc(x0 + r, Math.PI / 2),
      ...sideHeights.slice().reverse().map((y) => [x0, y] as SectionPoint),
    ];
    const bar = sweepSection([front, cab.rightColumn.toStation], tipZ, () => profile);
    const position = bar.getAttribute("position");
    for (let i = 0; i < position.count; i += 1) {
      if (Math.abs(position.getZ(i) - (tipZ + front)) > 1e-6) continue;
      position.setZ(i, tipZ + endAt(position.getX(i), position.getY(i)));
    }
    position.needsUpdate = true;
    bar.computeVertexNormals();
    batch.add(consoleGrey, bar);
  }
  // 仕切の下の板（rightColumn）：仕切の枠の柱が立つ、厚さ約 4 cm の1枚の板（2026-12-22 作者「ただの板」）。
  const column = cab.rightColumn;
  // 運転台の箱とは別の部品で、作者が撮った保存車の写真7では明るい灰（壁と同じ）。
  batch.add(cabGrey, sweepSection([column.fromStation, column.toStation], tipZ, () => (
    [[column.xFrom, floorY], [column.xTo, floorY], [column.xTo, column.topY], [column.xFrom, column.topY]]
  )));
  // 運転台の天井（cab.ceiling、2026-11-07 のスキャン）。左半分は平らな灰の天井、右半分はクリームの弧が
  // 前へ下がりながら続く。中心に、平らな天井の右の端を閉じる縦の面。
  {
    const ceiling = cab.ceiling;
    type Column = (station: number) => [number, number];
    const rows = 14;
    const grid = (columns: Column[], startOf: (column: Column) => number, to: number) => {
      const positions: number[] = [];
      const points = columns.map((column) => {
        const from = startOf(column);
        return Array.from({ length: rows + 1 }, (_, r) => {
          const station = from + ((to - from) * r) / rows;
          const [x, y] = column(station);
          return new THREE.Vector3(x, y, zAt(station));
        });
      });
      for (let c = 0; c < points.length - 1; c += 1) {
        for (let r = 0; r < rows; r += 1) {
          const [a, b, d, e] = [points[c][r], points[c + 1][r], points[c + 1][r + 1], points[c][r + 1]];
          // 両面に張る（下からも、仕切の上の開いた所からも見える）。
          for (const [p, q, t] of [[a, b, d], [a, d, e], [a, d, b], [a, e, d]]) positions.push(p.x, p.y, p.z, q.x, q.y, q.z, t.x, t.y, t.z);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      return geometry;
    };
    // 左：平らな天井。壁との隅は丸み。
    const r = ceiling.cornerRadiusM;
    const leftWall = (station: number) => linerHalfWidthAt(station, ceiling.flatY - r);
    const flatColumns: Column[] = [
      ...Array.from({ length: 13 }, (_, i): Column => (station) => [-((leftWall(station) - r) * i) / 12, ceiling.flatY]),
      ...[30, 60, 90].map((degrees): Column => (station) => {
        const a = THREE.MathUtils.degToRad(degrees);
        return [-(leftWall(station) - r + r * Math.sin(a)), ceiling.flatY - r + r * Math.cos(a)];
      }),
    ];
    batch.add(cabGrey, grid(flatColumns, stationAtHeadPlate, ceiling.toStation));
    // 右：クリームの天井。額縁の上の縁（窓の上の板の下の縁）から窓とほぼ平行に上がり、後ろへ行くほど
    // 客室の天井の弧へ寄っていく：弧からの下がりが、額縁の上の縁で（弧の高さ − 縁の高さ）、そこから後ろへ
    // frontBlendM ごとに 1/e になる。スキャンの縦の断面（x 0.05・0.3）と約1 cm、x 0.5・0.7 で約5〜7 cm で合う。
    const rightToStation = cab.partitionFrame.posts[0][1] + 0.02 + cab.partitionFrame.headerBoard.thicknessM;
    const rightBase = headPlateBase(1);
    const rightCeilingY = (x: number, station: number) => {
      const edge = rightBase.at(Math.max(x, 1e-4));
      const from = edge.z - tipZ;
      return ceilingLiningY(station, x) - (ceilingLiningY(from, x) - edge.y) * Math.exp(-Math.max(0, station - from) / ceiling.frontBlendM);
    };
    // 右の天井は車体の中心の継ぎ目の縁（centreJointM の半分）から。
    const jointHalf = windowFrame.section.centreJointM / 2;
    const rightColumns = Array.from({ length: 25 }, (_, i): Column => (station) => {
      const x = jointHalf + (linerHalfWidthAt(station, ceiling.rightBottomY) - 0.006 - jointHalf) * (i / 24);
      const y = rightCeilingY(x, station);
      return [Math.min(x, linerHalfWidthAt(station, y) - 0.006), y];
    });
    /** 右の天井の前の縁：窓の上の板の下の縁（額縁の上）。 */
    const startAtPlateBase = (column: Column) => {
      let station = 0.5;
      for (let i = 0; i < 12; i += 1) station = rightBase.at(Math.max(column(station)[0], 1e-4)).z - tipZ;
      return station;
    };
    const rightTo = rightToStation;
    batch.add(ivory, grid(rightColumns, startAtPlateBase, rightTo));
    // 中心の縦の面。
    const centre = (y: (station: number) => number, x = 0): Column => (station) => [x, y(station)];
    batch.add(cabGrey, grid(
      // 上の端は、右の天井の左の縁（継ぎ目の右の縁）まで折って閉じる。
      [
        centre(() => ceiling.valanceBottomY),
        centre((station) => Math.max(ceiling.valanceBottomY, rightCeilingY(jointHalf, station))),
        centre((station) => Math.max(ceiling.valanceBottomY, rightCeilingY(jointHalf, station)), jointHalf),
      ],
      stationAtHeadPlate,
      ceiling.toStation,
    ));
  }
  // 窓の上の桟（windowHeadRail）：灰の壁とクリームの境に沿う灰の角棒。前面窓の上の外の隅から、運転台の脇・
  // 戸の上・客室の窓の上を通って、連接の端まで切れずに続く。
  {
    const rail = cab.windowHeadRail;
    const profile: SectionPoint[] = [[0, rail.bottomY], [rail.proudM, rail.bottomY], [rail.proudM, rail.bottomY + rail.heightM], [0, rail.bottomY + rail.heightM]];
    // 前の端は前面窓の窓枠の外の上の隅に突き当てる（枠の縁の面の 3 mm 手前まで延ばす）。fromStation のまま止めると、
    // 端の面が枠の外の上の隅から約 4 cm 離れて浮き、灰の箱に見えた（2026-11-13 セルフレビュー）。桟の高さは枠の上の
    // 辺の帯と重なるので、枠の裏（窓の上の板の面）まで入れると、桟が枠の上の隅の前を横切る。
    const railMidY = rail.bottomY + rail.heightM / 2;
    /** 前面窓の窓枠の縁の面の深さ（窓の面から、frameSection の rimFace と同じ）。 */
    const windowFrameRimDepth = (FRONT_GLASS_RECESS + FRONT_GLASS_THICKNESS) / windowInward(-1).z + windowFrame.section.sashProudM + windowFrame.section.rimStepM;
    const railFrom = (side: -1 | 1) => {
      let station = rail.fromStation;
      for (let i = 0; i < 8; i += 1) {
        const x = side * (linerHalfWidthAt(station, railMidY) - rail.proudM / 2);
        station = stationOnWindowPlane(x, railMidY, windowFrameRimDepth + 0.003);
      }
      return Math.min(station, rail.fromStation);
    };
    // 桟は客室の窓と戸の上を、連接の端の枠まで切れずに続く（rail.continuesToArticulation、DSC02346・
    // IMG_20261220_113759：戸の上の桟と窓の上の灰の帯は1本の線）。前頭部の絞りの先は刻みを粗くする。
    ([-1, 1] as const).forEach((side) => {
      const to = rail.continuesToArticulation ? GANGWAY.endFaceStation : side < 0 ? rail.driverSideToStation : rail.passengerSideToStation;
      const from = railFrom(side);
      const taperEnd = Math.min(to, 3.6);
      const stations = [...stationSamples(from, taperEnd, 0.04), ...(to > taperEnd ? [to] : [])];
      batch.add(cabGrey, sweepAlongWall(side, stations, tipZ, profile));
    });
  }
  // 計器盤の細部（作者が撮った保存車の写真1）。色・粗さ・金属感は1枚の絵に描いて、1つの材質で描く。
  const masterPlan = cab.masterController.photo1Plan;
  // 鋳出しの印は、軸から放射の向きに並ぶ（真上の動画から読んだ castMarks）。把手の反対側なので +180°。
  // 先頭は「断」の字、残りは1〜4の印。
  const castMarks = masterPlan.castMarks.degreesClockwise.map((degrees, index) => {
    const radians = THREE.MathUtils.degToRad(degrees + 180);
    const radius = masterPlan.castMarks.radius[index];
    return { at: [radius * Math.sin(radians), -radius * Math.cos(radians)] as [number, number], degrees: degrees + 180, length: masterPlan.castMarks.length[index], width: masterPlan.castMarks.width[index] };
  });
  const valveBase = cab.brakeValve.photo1Plan.base;
  const detail = createCabAtlasMaterial({
    master: {
      capRect: masterPlan.capRect as [number, number, number, number],
      rim: masterPlan.rim,
      notchMarks: castMarks.slice(1),
      dan: castMarks[0],
      logoAt: masterPlan.logoAt as [number, number],
    },
    valve: { left: valveBase.left, right: valveBase.right, north: valveBase.north, south: valveBase.arcCenter[1] + valveBase.arcR },
    panel: {
      screws: plateScrews,
      plates,
      seamLine: [[seamLeftX, seamStation], [cab.consoleInnerX, seamStation]],
      verticalSeam: [fittings.verticalSeamX, skinRearAt(fittings.verticalSeamX), seamStation],
      peelAt: [panelLayout.peel[0], stationAt(panelLayout.peel[1])] as [number, number],
    },
  });
  // 頭の上の箱（cab.overhead）：窓の上の板に台座の板が付き、その上に灰の箱と黒い機器が載る。
  // どれも、板の上の四角を、板に垂直な平面の中で少し前下がり（tiltDeg）に引き出した箱：運転士へ向く面は板と
  // 平行、左右の面は板に直角、上と下の面は前へ行くほど下がる。data の下と上の高さは、板に付く側の値。
  // 作りは両車とも同じで、箱の幅・窓の数・差し口の数だけが違う（第1車体＝保存車のB車、第2車体＝A車）。
  // 第2車体は第1車体の複製なので、ここだけ別の束に集めて複製のあとで足す。運転席は進む側の車体に移るので、
  // 三軒茶屋ゆきでは第1車体、渋谷ゆきでは第2車体の箱が見える。
  const overheadFront = new MaterialBatch();
  const overheadRear = new MaterialBatch();
  {
    const overhead = cab.overhead;
    const n = windowInward(-1);
    // 引き出す向き：板から室内へ、水平より tiltDeg だけ前下がり。下の面に直角な向きが downward。
    const level = new THREE.Vector3(n.x, 0, n.z).normalize();
    const tilt = THREE.MathUtils.degToRad(overhead.tiltDeg);
    const out = level.clone().multiplyScalar(Math.cos(tilt)).add(new THREE.Vector3(0, -Math.sin(tilt), 0));
    const downward = level.clone().multiplyScalar(-Math.sin(tilt)).add(new THREE.Vector3(0, -Math.cos(tilt), 0));
    const hang = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), downward);
    /** 下の面の点 top から、面に直角に drop だけ離れた所に置く、長さ length の丸棒。 */
    const hanging = (top: THREE.Vector3, r: number, length: number, drop = 0) => {
      const at = top.clone().addScaledVector(downward, drop + length / 2);
      return new THREE.CylinderGeometry(r, r, length, 16).applyQuaternion(hang).translate(at.x, at.y, at.z);
    };
    const platePoint = (x: number, y: number, depth = windowFrame.headPlate.depthM) => new THREE.Vector3(x, y, zAt(stationOnWindowPlane(x, y, depth)));
    /** 板の上の x の範囲・高さの範囲の四角を、from から to まで引き出した箱。 */
    const slab = (x: [number, number], y: [number, number], from: number, to: number, inset = 0) => {
      // inset：室内へ向く面を、左右と下でこれだけ小さくする（台座の縁の丸みの代わりの面取り）。
      const v = [from, to].flatMap((d, far) => {
        const i = far * inset;
        return [[x[0] + i, y[0] + i], [x[1] - i, y[0] + i], [x[1] - i, y[1]], [x[0] + i, y[1]]].map(([px, py]) => platePoint(px, py).addScaledVector(out, d));
      });
      const centre = v.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / 8);
      const positions: number[] = [];
      for (const [a, b, c, d] of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]]) {
        const normal = new THREE.Vector3().crossVectors(v[b].clone().sub(v[a]), v[c].clone().sub(v[a]));
        const outward = normal.dot(v[a].clone().sub(centre)) > 0;
        for (const index of outward ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) positions.push(v[index].x, v[index].y, v[index].z);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.computeVertexNormals();
      return geometry;
    };
    /** 箱の面の下の辺の真ん中が faceStation に来る奥行きと、面の x を data の x に合わせる板の上の x。 */
    const placed = (part: { x: number[]; bottomY: number; faceStation: number }) => {
      const centreX = (part.x[0] + part.x[1]) / 2;
      let depth = 0.1;
      for (let i = 0; i < 6; i += 1) depth = (zAt(part.faceStation) - platePoint(centreX - depth * out.x, part.bottomY).z) / out.z;
      return { depth, onPlate: (x: number) => x - depth * out.x };
    };
    const black = (geometry: THREE.BufferGeometry) => solidUv(geometry, "black");
    for (const [target, body] of [[overheadFront, overhead.firstBody], [overheadRear, overhead.secondBody]] as const) {
      const { base, switchBox: box, blackDevice: device } = body;
      const baseY: [number, number] = [overhead.base.bottomY, overhead.base.topY];
      const bevel = overhead.base.bevelM;
      target.add(cabGrey, slab([base.x[0], base.x[1]], baseY, -0.005, overhead.base.thicknessM - bevel));
      target.add(cabGrey, slab([base.x[0], base.x[1]], baseY, overhead.base.thicknessM - bevel, overhead.base.thicknessM, bevel));

      const at = placed(box);
      target.add(cabGrey, slab([at.onPlate(box.x[0]), at.onPlate(box.x[1])], [box.bottomY, box.topY], -0.005, at.depth));
      // 面の窓と札。面から 1 mm 浮かせる。x は面の左の端から。
      for (const mark of box.marks) {
        for (const fromLeft of mark.fromLeftM) {
          const x = box.x[0] + fromLeft;
          target.add(detail, solidUv(slab([at.onPlate(x - mark.widthM / 2), at.onPlate(x + mark.widthM / 2)],
            [box.bottomY + mark.fromBottomM, box.bottomY + mark.fromBottomM + mark.heightM], at.depth, at.depth + 0.001), "overheadWindow"));
        }
      }
      // 下の面のスイッチ：丸い口と、そこから下がる棒（先に薄いつば）。棒の無い口もある。
      const { socketR, socketM, rodR, endR, endM } = overhead.switchShape;
      box.switches.fromLeftM.forEach((fromLeft, index) => {
        const top = platePoint(at.onPlate(box.x[0] + fromLeft), box.bottomY).addScaledVector(out, at.depth - box.switches.fromFaceM);
        const disc = (r: number, length: number, drop: number) => target.add(detail, black(hanging(top, r, length, drop)));
        disc(socketR, socketM, 0);
        if (!box.switches.withRod.includes(index)) return;
        const length = box.switches.rodM;
        disc(rodR, length, 0);
        disc(endR, endM, length - endM);
      });

      const deviceAt = placed(device);
      target.add(detail, black(slab([deviceAt.onPlate(device.x[0]), deviceAt.onPlate(device.x[1])], [device.bottomY, device.topY], -0.005, deviceAt.depth)));
      if ("rod" in device) {
        const rodAt = platePoint(deviceAt.onPlate(device.rod.x), device.bottomY).addScaledVector(out, deviceAt.depth - device.rod.fromFaceM);
        target.add(detail, black(hanging(rodAt, device.rod.radiusM, device.rod.lengthM)));
      }
    }
  }
  // 車内の明るさの補い（INTERIOR_FILL_INTENSITY）をほかの車内の材質と同じく、絵の色で光らせる。
  // 補いが無いと、空の光を絞った車内（INTERIOR_SKY_LIGHT）で計器盤と窓枠だけ黒く沈む（2026-10-29）。
  // 計器の文字板は別の絵と材質（createCabDialMaterial）。
  const dials = createCabDialMaterial();
  [detail, dials].forEach((material) => {
    if (!material.map) return;
    material.emissive.set(0xffffff);
    material.emissiveMap = material.map;
    material.emissiveIntensity = INTERIOR_FILL_INTENSITY;
  });
  // 斜面の上の点と、その面に沿った向き（yが面の法線）。
  const onPanel = (x: number, station: number, lift: number) => ({ x, y: surfaceAt(x, station) + lift, z: zAt(station) });
  const onPanelAt = (x: number, station: number, lift: number) => [onPanel(x, station, lift), new THREE.Euler(tiltAt(x, station), 0, 0)] as const;
  // 斜面の鋼板：塗装の斑・傷・汚れ・継ぎ目・ねじ・はげの絵を貼り、下の板の圧力計と窓の
  // 所は穴があく。形は平面（x, station）で作って面の高さへ写す。2枚は継ぎ目で分ける。
  const recess = fittings.recessM;
  const gaugeR = panel.gaugeDiameterM / 2;
  const holeR = gaugeR - 0.001;
  const [windowW, windowL] = panelLayout.windowSizeM;
  const skinRight = cab.consoleInnerX - 0.002;
  const skinLeftAt = (station: number) => wallXAt(station, surfaceAt(0, station));
  const skinFaceUp = (geometry: THREE.BufferGeometry) => {
    const index = geometry.getIndex();
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i + 1);
        index.setX(i + 1, index.getX(i + 2));
        index.setX(i + 2, a);
      }
    }
    geometry.computeVertexNormals();
    return geometry;
  };
  {
    // 斜面：窓枠の下の縁から運転士側の端まで。圧力計と窓の所は穴。穴は斜面の上で円・
    // 角丸の四角なので、平面（x, station）では station 方向が cos だけ縮む。
    // 奥の縁は立ち上がりの足（窓のV字に沿う）、手前は縁の丸めの始まりまで。左は壁。
    const steps = 16;
    const outline = new THREE.Shape();
    const sillLeft = skinLeftAt(skinRearAt(-1));
    outline.moveTo(skinRight, skinRearAt(skinRight));
    for (let i = 1; i <= steps; i++) {
      const x = skinRight + ((sillLeft - skinRight) * i) / steps;
      outline.lineTo(Math.max(x, skinLeftAt(skinRearAt(x))), skinRearAt(x));
    }
    // 左の縁は壁（車体の内張り）に沿わせる。1本の直線で結ぶと、壁が外へふくらむ所で板と壁の間が
    // 三角に空く（2026-11-12 作者「ここの角、車体に沿うのは？」）。
    const leftFrom = skinRearAt(sillLeft);
    for (let i = 1; i <= steps; i++) {
      const station = leftFrom + ((roundFrom - leftFrom) * i) / steps;
      outline.lineTo(skinLeftAt(station), station);
    }
    outline.lineTo(skinRight, roundFrom);
    outline.lineTo(skinRight, skinRearAt(skinRight));
    const squashAt = (x: number, station: number) => Math.cos(tiltAt(x, station));
    gauges.forEach(([x, station]) => {
      const hole = new THREE.Path();
      hole.absellipse(x, station, holeR, holeR * squashAt(x, station), 0, Math.PI * 2, true, 0);
      outline.holes.push(hole);
    });
    {
      const squash = squashAt(windowX, windowStation);
      const corner = 0.008;
      const [x0, x1] = [windowX - windowW / 2, windowX + windowW / 2];
      const [s0, s1] = [windowStation - (windowL / 2) * squash, windowStation + (windowL / 2) * squash];
      const cs = corner * squash;
      const hole = new THREE.Path();
      hole.moveTo(x0 + corner, s0);
      hole.lineTo(x1 - corner, s0);
      hole.quadraticCurveTo(x1, s0, x1, s0 + cs);
      hole.lineTo(x1, s1 - cs);
      hole.quadraticCurveTo(x1, s1, x1 - corner, s1);
      hole.lineTo(x0 + corner, s1);
      hole.quadraticCurveTo(x0, s1, x0, s1 - cs);
      hole.lineTo(x0, s0 + cs);
      hole.quadraticCurveTo(x0, s0, x0 + corner, s0);
      outline.holes.push(hole);
    }
    // 板の折れ目で三角形を切る（折れ目をまたぐ三角形は、面の高さへ写すと折れ目の所で板より沈む）。
    const lower = splitAtStation(new THREE.ShapeGeometry(outline, 24), bendStation);
    const position = lower.getAttribute("position");
    const uv = lower.getAttribute("uv");
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const station = position.getY(i);
      position.setXYZ(i, x, surfaceAt(x, station), zAt(station));
      uv.setXY(i, ...panelSkinUv(x, station));
    }
    const lowerNormalY = (() => {
      lower.computeVertexNormals();
      return lower.getAttribute("normal").getY(0);
    })();
    batch.add(detail, lowerNormalY < 0 ? skinFaceUp(lower) : lower);
    // 窓枠の下の立ち上がり（窓に平行な面、窓の面から bottomReveal.depthM）は内張りそのもの（deha200Body.ts の
    // belowWindowCap、左右の窓で同じ面）。机の板の前の端はこの面に当たる（riserFootAt）。
    // 鋼板の運転士側の縁：板のまま丸く下へ折れて、下げた箱の縦の面まで垂れる（丸みは箱の縁と同じ
    // 半径、その下に板と箱の段の 3 cm）。これが無いと、板の手前の縁が箱の上の面から 3 cm 浮いた薄い板に
    // 見え、左の端では下のすき間がのぞいた（2026-11-12 作者「すきま」）。2026-11-07 のスキャンでも、
    // 手前の縁の丸みは板の上の面からそのまま続く。
    {
      const lipRows: Array<[number, number]> = [
        ...Array.from({ length: roundSteps + 1 }, (_, k): [number, number] => {
          const a = (Math.PI / 2) * (k / roundSteps);
          return [roundFrom + edgeR * Math.sin(a), edgeR * (1 - Math.cos(a))];
        }),
        [cutStation, edgeR + 0.03],
      ];
      const columns = 24;
      const lipPoints = lipRows.map(([station, drop]) => Array.from({ length: columns + 1 }, (_, i) => {
        const left = skinLeftAt(station);
        const x = left + ((skinRight - left) * i) / columns;
        return new THREE.Vector3(x, surfaceAt(x, roundFrom) - drop, zAt(station));
      }));
      const lipPositions: number[] = [];
      for (let k = 0; k < lipPoints.length - 1; k++) {
        for (let i = 0; i < columns; i++) {
          const [a, b, d, e] = [lipPoints[k][i], lipPoints[k][i + 1], lipPoints[k + 1][i + 1], lipPoints[k + 1][i]];
          for (const [u, v, w] of [[a, b, d], [a, d, e], [a, d, b], [a, e, d]]) lipPositions.push(u.x, u.y, u.z, v.x, v.y, v.z, w.x, w.y, w.z);
        }
      }
      const lip = new THREE.BufferGeometry();
      lip.setAttribute("position", new THREE.Float32BufferAttribute(lipPositions, 3));
      lip.computeVertexNormals();
      batch.add(detail, solidUv(lip, "panelPaint"));
    }
    // 鋼板の奥の端は、そのまま窓に平行に折れ上がって窓枠の裏まで続く（立ち上がりの板）。作者が撮った保存車の写真 DSC02342
    // （2026-11-07）で、机の板と窓枠の間の斜めの帯は机と同じ灰で、柱の足の下まで切れずに続く。前は内張り
    // （belowWindowCap）がそのまま見えていて、壁の色で光の当たりも違い、柱の足の下が三角に空いて見えた
    // （2026-12-01 作者「板をそのまま伸ばしてこの三角を埋める」）。机と立ち上がりは、丸みを付けずに1本の折れの線で
    // 交わる（鈍角）。同じ写真と DSC02330 で、境は机の左の端から右まで通る1本の線（2026-12-22 作者「R はいらない、
    // 写真はピン角」）。前は半径 2 cm の丸みで折り上げていた（スキャンの縦の断面を丸みと読んだ。左右誤差約 2 cm の
    // 点群では、角と半径 2 cm の丸みは見分けられない）。面は内張りの 3 mm 手前（standOff）、上の端は窓枠の下の縁の線から 3.5 cm 上（窓枠の裏。ガラスの縁は 4.1 cm
    // 上なので窓からは見えない。柱の足の近くは窓枠の隅が丸く上がるので、2.5 cm では内張りがのぞいた）。
    // 右の端は台の右の縁の中（車体の中心）まで。客席の側（縁の右）は壁のまま。
    {
      const columns = 32;
      const lift = 0.035;
      // 内張りの面（窓の面から bottomReveal.depthM）からの離れ。窓枠の縁の面（内張りの面から約 5.5 mm）より奥に置く：
      // 窓枠が手前、板はその裏へ入る。1.5 mm では、内張りのメッシュが面から最大 1 mm 出る所で板の前に筋が出た。
      // 2026-12-22 の途中の 9 mm は窓枠の縁より手前で、板が柱の足（柱の側の窓枠）を横切り、左の端が柱の足から
      // 紙のようにはみ出して見えた（作者の赤ペン「NG at all」）。
      const standOff = 0.003;
      // 立ち上がりの向き（車体の縦の断面の中：station・高さ）と、その面の室内向きの法線。
      const riserUp = new THREE.Vector2(-riserDown.z, -riserDown.y).normalize();
      const riserIn = new THREE.Vector2(riserUp.y, -riserUp.x);
      // x での断面（station・高さ）：折れの線から、立ち上がりを上の端まで。
      // along は折れの線から板に沿った長さ（絵を、平らに伸ばした板の座標で張るのに使う）。
      const profileAt = (x: number) => {
        const foot = riserFootAt(x);
        const deskY = surfaceAt(x, foot.station) + 0.0003;
        // 内張りから standOff だけ室内へ出した立ち上がりの線と、机の面の交わる所（折れの角）。
        const lineFoot = new THREE.Vector2(foot.station, surfaceAt(x, foot.station)).addScaledVector(riserIn, standOff);
        const corner = lineFoot.clone().addScaledVector(riserUp, (deskY - lineFoot.y) / riserUp.y);
        const topY = sillAt(x).y + riserUp.y * lift;
        const top = corner.clone().addScaledVector(riserUp, (topY - corner.y) / riserUp.y);
        const profile = [{ station: corner.x, y: corner.y, along: 0 }, { station: top.x, y: top.y, along: top.distanceTo(corner) }];
        return { profile, foldStation: corner.x };
      };
      const perColumn = 2;
      // 左の端は、断面の点ごとに、その station・高さの壁に当たる x。前は全部の列を机の奥の左の隅の x から始め、
      // 壁の外に出た点を壁の線へ寄せていたので、左の端で列がつぶれ、面がねじれて明暗がゆがんで見えた
      // （2026-12-22 作者「左端…の色が歪み」）。
      const leftAt = Array.from({ length: perColumn }, (_, k) => {
        let x = skinLeftAt(skinRearAt(-1));
        for (let i = 0; i < 10; i += 1) {
          const p = profileAt(x).profile[k];
          x = wallXAt(p.station, p.y);
        }
        return x;
      });
      const positions: number[] = [];
      const uvs: number[] = [];
      const skinBounds = PANEL_SKIN_BOUNDS;
      const clampTo = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
      for (let i = 0; i <= columns; i++) {
        for (let k = 0; k < perColumn; k++) {
          const x = leftAt[k] + ((cab.consoleInnerX - leftAt[k]) * i) / columns;
          const { profile, foldStation } = profileAt(x);
          const p = profile[k];
          positions.push(x, p.y, zAt(p.station));
          // 塗りは机の鋼板と同じ区画（panelSkin）の続き：折れの始まりから板に沿った長さだけ奥へ。
          uvs.push(...panelSkinUv(clampTo(x, skinBounds.x0, skinBounds.x1), clampTo(foldStation - p.along, skinBounds.s0, skinBounds.s1)));
        }
      }
      const indices: number[] = [];
      for (let i = 0; i < columns; i++) {
        for (let k = 0; k < perColumn - 1; k++) {
          const [a, b, c, d] = [i * perColumn + k, i * perColumn + k + 1, (i + 1) * perColumn + k + 1, (i + 1) * perColumn + k];
          indices.push(a, b, c, a, c, d);
        }
      }
      const riserPlate = new THREE.BufferGeometry();
      riserPlate.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      riserPlate.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      riserPlate.setIndex(indices);
      riserPlate.computeVertexNormals();
      // 面が室内（上と後ろ）を向くように、向きをそろえる。
      if (riserPlate.getAttribute("normal").getY(0) < 0) {
        const index = riserPlate.getIndex()!;
        for (let i = 0; i < index.count; i += 3) {
          const a = index.getX(i + 1);
          index.setX(i + 1, index.getX(i + 2));
          index.setX(i + 2, a);
        }
        riserPlate.computeVertexNormals();
      }
      batch.add(detail, riserPlate);
    }
  }
  // 圧力計：鋼板の丸い穴の奥に、暗い金属の縁と黒い文字板（白い目盛り・数字・針）。
  // 穴の内側の壁は、円筒を裏返して内向きに見せる。
  const inward = (geometry: THREE.BufferGeometry) => geometry.scale(-1, 1, 1);
  gauges.forEach(([x, station], index) => {
    const wall = solidUv(inward(new THREE.CylinderGeometry(holeR, holeR, recess, 36, 1, true)), "panelPaint");
    batch.addAt(detail, wall, ...onPanelAt(x, station, -recess / 2));
    const dial = fitDialUv(new THREE.CircleGeometry(gaugeR - 0.005, 36), index === 0 ? "dialLeft" : "dialRight");
    dial.rotateX(-Math.PI / 2);
    batch.addAt(dials, dial, ...onPanelAt(x, station, -recess + 0.0015));
    const bezel = solidUv(new THREE.TorusGeometry(gaugeR - 0.003, 0.003, 8, 36), "panelPaint");
    bezel.rotateX(-Math.PI / 2);
    batch.addAt(detail, bezel, ...onPanelAt(x, station, -recess + 0.003));
  });
  // 四角い窓：角の丸い穴の奥に、めっきの枠と乳白色のレンズ。穴の壁は面の法線に沿って下ろす。
  {
    const tilt = tiltAt(windowX, windowStation);
    const squash = Math.cos(tilt);
    const normal = new THREE.Vector3(0, Math.cos(tilt), Math.sin(tilt));
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
      const x = windowX + (u * windowW) / 2;
      const station = windowStation + (v * windowL * squash) / 2;
      return new THREE.Vector3(x, surfaceAt(x, station), zAt(station));
    });
    const wallPositions: number[] = [];
    for (let k = 0; k < 4; k++) {
      const a = corners[k];
      const b = corners[(k + 1) % 4];
      const a2 = a.clone().addScaledVector(normal, -recess);
      const b2 = b.clone().addScaledVector(normal, -recess);
      for (const [p, q, r] of [[a, b, b2], [a, b2, a2], [a, b2, b], [a, a2, b2]]) wallPositions.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
    }
    const walls = new THREE.BufferGeometry();
    walls.setAttribute("position", new THREE.Float32BufferAttribute(wallPositions, 3));
    walls.computeVertexNormals();
    batch.add(detail, solidUv(walls, "panelPaint"));
    // 四角い計器（1999年の写真）：白い文字板で、穴の浅い所に付く（深く沈めると見えない）。
    batch.addAt(detail, fitUv(new THREE.BoxGeometry(windowW - 0.002, 0.002, windowL - 0.002), "window"), ...onPanelAt(windowX, windowStation, -0.002));
  }
  // 計器の針：文字板の面に置いた座標（+x が右、−z が文字板の上、+y が面の外）を部品へ写す。
  const frameOf = ([position, rotation]: ReturnType<typeof onPanelAt>) =>
    new THREE.Matrix4().compose(new THREE.Vector3(position.x, position.y, position.z), new THREE.Quaternion().setFromEuler(rotation), new THREE.Vector3(1, 1, 1));
  const gaugeNeedles = createGaugeNeedles(detail, {
    pressure: gauges.map(([x, station]) => frameOf(onPanelAt(x, station, -recess + 0.0032))),
    dialR: gaugeR - 0.005,
    ammeter: frameOf(onPanelAt(windowX, windowStation, -0.0006)),
    ammeterWidthM: windowW - 0.002,
    ammeterLengthM: windowL - 0.002,
  });
  // 前面窓の車内側の窓枠（cab.windowFrame.section、2026-11-12 作者「均一な縁・フレーム」「R や線の数も見て」）。
  // 作者が撮った保存車の写真1・7 と 2026-11-07 のスキャンで読んだ造り：ガラスは窓の戸（窓開けで下を外へ押し出す、上吊りの
  // 戸）にはまり、戸の車内側は平らな枠（sashWidthM）。そのまわりを、細いすき間（gapM）を挟んで、車体の側の
  // 固定の枠（面の幅 rimWidthM、戸の面から rimStepM 立つ。その立ち上がりが、戸のまわりを回る見込みの壁）が囲む。
  // 枠の外は窓の上の板・角の柱・中央の柱へ戻る。2026-12-22 に段を 8 mm → 35 mm、面の幅を 13 → 20 mm に直した
  // （スキャンの4辺の断面と 2026-12-20 の動画、section.reveal2026_12_22）。
  // 輪（ガラスの縁・戸の外の縁・縁の内・縁の外）は、どれもガラスの四角からの辺ごとの距離と、輪ごとに決めた
  // 角の R で作る（ガラスの輪郭を外へずらすと、外の輪ほど R が大きくなる）。4辺とも同じ断面で、下の辺の縁の
  // 下は立ち上がり（bottomReveal）。
  const frameSection = windowFrame.section;
  // 窓枠（柱の覆いを含む）は前面窓の窓枠の部品（front-window-frame）として別にまとめる。運転士の眼から
  // 右の窓の上の左へ向かう視線は中央の柱の覆いを横切る（実物でも柱の覆いは奥行き約4 cm）。視界の検査は
  // 窓枠と中央の柱を許す（前面窓の部品を細くして視界を空けない）。
  const windowFrameBatch = new MaterialBatch();
  ([-1, 1] as const).forEach((side) => {
    const loop = windowLoop(side);
    const n = windowInward(side);
    // 窓の面の座標：ガラスの四角の中心から、外へ a・上へ b・室内へ d。
    // 輪は、見えるガラスの四角（frontWindowSightCorners3D：形式図の内の輪郭より、下で 6.5 cm・外の縦で 2.3 cm 内）から測る。
    const [pillarBottom, outerBottom, , pillarTop] = frontWindowSightCorners3D(side).map(toInterior).map((p) => new THREE.Vector3(p.x, p.y, zAt(p.station)));
    const outward = outerBottom.clone().sub(pillarBottom);
    const upward = pillarTop.clone().sub(pillarBottom);
    const [halfWidth, halfHeight] = [outward.length() / 2, upward.length() / 2];
    outward.normalize();
    upward.normalize();
    const centre = pillarBottom.clone().addScaledVector(outward, halfWidth).addScaledVector(upward, halfHeight);
    const onWindow = (a: number, b: number, d: number) => centre.clone().addScaledVector(outward, a).addScaledVector(upward, b).addScaledVector(n, d);
    // 深さ（ガラスの縁の面から室内へ）：ガラスの車内側の面、戸の枠の面、固定の枠の縁の面、縁の外が戻る面。
    // ガラスの奥行きは車体の前後の向きの寸法なので、窓の面の法線の向きへ直す。
    const glassFace = (FRONT_GLASS_RECESS + FRONT_GLASS_THICKNESS) / n.z;
    const sashFace = glassFace + frameSection.sashProudM;
    const rimFace = sashFace + frameSection.rimStepM;
    // 戻りは窓の上の板の面の 3 mm 裏まで（板と同じ面に重ねると、色がちらつく）。
    const returnTo = windowFrame.headPlate.depthM - 0.003;
    // 柱の側：左右の窓の縁の面は車体の中心で、継ぎ目（幅 centreJointM）を挟んで突き合わさる（作者が撮った保存車の写真1：柱の中ほどに
    // 縦の暗い筋）。継ぎ目の面（x ＝ ±centreJointM/2）までの、ガラスの縁からの距離。窓の面の法線は中心へ傾いて
    // いるので、深いほど短い。
    const toJoint = (depth: number) => (Math.abs(pillarBottom.x) - frameSection.centreJointM / 2 - Math.abs(n.x) * depth) / Math.abs(outward.x);
    const sash = frameSection.sashWidthM;
    const bottomRailHeightM = -FRONT_WINDOW_SIGHT_INSET.bottom;
    const rimInner = sash + frameSection.gapM;
    const bead = frameSection.beadRadiusM;
    const gapFloor = sashFace - frameSection.gapDepthM;
    const sashR = frameSection.sashCornerRadiusM;
    const rimR = frameSection.rimCornerRadiusM;
    /** 輪：ガラスの縁からの距離（4辺とも同じ）、角の R、深さ、柱の側が継ぎ目まで延びるか。 */
    type Ring = { side: number; radius: number; depth: number; toCentre?: number };
    // 輪の角の R（2026-12-22 作者「ほんものはもっと R がおおいのでは」）。戸の枠の内（ガラスの見える縁）と外は同じ R、
    // 固定の枠はその外で、すき間と面の幅が隅でも変わらない同心の R（内 ＝ 戸の枠の外 ＋ すき間、外 ＝ 内 ＋ 面の幅）。
    const sashInnerR = frameSection.sashInnerCornerRadiusM;
    const rimRadiusAt = (side: number) => rimR + (side - rimInner);
    // 固定の枠の面の稜は、内（見込みの壁から面へ）も外も beadRadiusM で丸める（プレスした鋼板の枠）。
    const innerBeadRings: Ring[] = [30, 60, 90].map((degrees) => {
      const angle = THREE.MathUtils.degToRad(degrees);
      const side = rimInner + bead * (1 - Math.cos(angle));
      return { side, radius: rimRadiusAt(side), depth: rimFace - bead * (1 - Math.sin(angle)) };
    });
    const beadRings: Ring[] = [30, 60, 90].map((degrees) => {
      const angle = THREE.MathUtils.degToRad(degrees);
      const [out, down] = [bead * Math.sin(angle), bead * (1 - Math.cos(angle))];
      const side = frameOuterOffset - bead + out;
      return { side, radius: rimRadiusAt(side), depth: rimFace - down, toCentre: bead - out };
    });
    const ringSpecs: Ring[] = [
      // ガラスにかぶせる縁（ガラスの車内側の面の上、戸の枠の内の線より 3 mm 内）。
      { side: -0.003, radius: sashInnerR - 0.003, depth: glassFace + 0.0005 },
      // 戸の枠の内の線：戸の枠の面へ立つ。
      { side: 0, radius: sashInnerR, depth: sashFace },
      // 戸の枠の外の縁。
      { side: sash, radius: sashR, depth: sashFace },
      // 戸と固定の枠のすき間（暗い筋）。
      { side: sash, radius: sashR, depth: gapFloor },
      { side: rimInner, radius: rimR, depth: gapFloor },
      // 固定の枠：見込みの壁を立て、稜を丸めて面へ。面は4辺とも同じ1枚の平面（rimFace）。
      { side: rimInner, radius: rimR, depth: rimFace - bead },
      ...innerBeadRings,
      { side: frameOuterOffset - bead, radius: rimRadiusAt(frameOuterOffset - bead), depth: rimFace, toCentre: bead },
      ...beadRings,
      // 枠の外：窓の上の板の面の裏まで戻る（下の辺では立ち上がりの裏）。
      { side: frameOuterOffset, radius: rimRadiusAt(frameOuterOffset), depth: returnTo, toCentre: 0 },
    ];
    const arcSegments = 8;
    const rings = ringSpecs.map((ring) => {
      const pillarOffset = ring.toCentre === undefined ? ring.side : toJoint(ring.depth) - ring.toCentre;
      // 下の辺：戸の下の枠は、見えるガラスの下の辺から下へ bottomRailHeightM（窓開けの蝶番が付く、太い枠）。その外に
      // すき間・見込みの壁・固定の枠の面。上と縦は戸の枠の幅 sashWidthM。
      const bottomSide = ring.side < sash - 1e-9 ? ring.side : ring.side - sash + bottomRailHeightM;
      const [a0, a1, b0, b1] = [-halfWidth - pillarOffset, halfWidth + ring.side, -halfHeight - bottomSide, halfHeight + ring.side];
      const r = ring.radius;
      // 柱の側の上下の隅：縁（toCentre のある輪）の外の線は四角く回す。作者が撮った保存車の写真1 で、柱の側の縁の面は下の辺の縁と四角く
      // 突き合わさり、その下の前の壁へそのまま続く。上も、左右の縁の外の線は継ぎ目の所で窓の上の板へまっすぐ当たる
      // （丸い角にしていた時は、左右の角の間に継ぎ目の溝の底がV字に広がって見えた、2026-11-13）。縁の内の角は丸いまま。
      const footR = ring.toCentre === undefined ? r : 0;
      // 4隅の順はガラスの輪郭と同じ（柱の側の下 → 外の下 → 外の上 → 柱の側の上）。
      const corners: Array<[number, number, number, number]> = [
        [a0 + footR, b0 + footR, Math.PI, footR],
        [a1 - r, b0 + r, Math.PI * 1.5, r],
        [a1 - r, b1 - r, 0, r],
        [a0 + footR, b1 - footR, Math.PI / 2, footR],
      ];
      return corners.flatMap(([ca, cb, start, radius]) => Array.from({ length: arcSegments + 1 }, (_, i) => {
        const angle = start + (i / arcSegments) * (Math.PI / 2);
        return onWindow(ca + radius * Math.cos(angle), cb + radius * Math.sin(angle), ring.depth);
      }));
    });
    const positions: number[] = [];
    const gapPositions: number[] = [];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, into = positions) => {
      // 両面に張る（どちらから見ても見える）。
      for (const [p, q, r] of [[a, b, c], [a, c, d], [a, c, b], [a, d, c]]) into.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
    };
    const ringLength = rings[0].length;
    for (let k = 0; k < rings.length - 1; k += 1) {
      // すき間の内の壁と底は暗い筋（作者が撮った保存車の写真1 で、戸の枠と縁の間は影の線）。
      const into = k === 2 || k === 3 ? gapPositions : positions;
      for (let i = 0; i < ringLength; i += 1) {
        const j = (i + 1) % ringLength;
        quad(rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i], into);
      }
    }
    const frameGeometry = new THREE.BufferGeometry();
    frameGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    frameGeometry.computeVertexNormals();
    windowFrameBatch.add(detail, solidUv(frameGeometry, "frame"));
    const gapGeometry = new THREE.BufferGeometry();
    gapGeometry.setAttribute("position", new THREE.Float32BufferAttribute(gapPositions, 3));
    gapGeometry.computeVertexNormals();
    windowFrameBatch.add(detail, solidUv(gapGeometry, "black"));
    // 窓の上の板（headPlate）：額縁の上の縁（ガラスの側へ戻った所）から天井まで、窓の面に平行。
    // 左（運転士の側）は灰の板で、平らな天井まで。柱の上は車体の中心まで、外は角の柱の内張りの裏まで
    // 延ばす。右はクリームの天井の弧がこの面に沿って下りてくるので、板は別に作らない。
    if (side < 0) {
      const { base, along, up } = headPlateBase(side);
      // 車体の中心の継ぎ目（centreJointM）の縁まで。継ぎ目は窓枠の上から板の上の端まで続く（作者が撮った保存車の写真1）。
      const toCentre = (-frameSection.centreJointM / 2 - base.x) / along.x;
      const columns = 24;
      const topY = cab.ceiling.flatY + 0.01;
      const edge = Array.from({ length: columns + 1 }, (_, c) => {
        const bottom = base.clone().addScaledVector(along, -0.08 + ((toCentre + 0.08) * c) / columns);
        return [bottom, bottom.clone().addScaledVector(up, (topY - bottom.y) / up.y)] as const;
      });
      const platePositions: number[] = [];
      for (let c = 0; c < columns; c += 1) quad(edge[c][0], edge[c + 1][0], edge[c + 1][1], edge[c][1], platePositions);
      const plate = new THREE.BufferGeometry();
      plate.setAttribute("position", new THREE.Float32BufferAttribute(platePositions, 3));
      plate.computeVertexNormals();
      batch.add(cabGrey, plate);
    }
  });
  // 中央の柱の継ぎ目の溝は、窓枠の上から窓の上の板の上の端（平らな天井）まで続く（作者が撮った保存車の写真1：柱の暗い筋は窓枠の
  // 上へ抜ける）。溝の底：左右の板の面の継ぎ目の縁から 8 mm 奥、幅は継ぎ目より少し広く。
  {
    const jointHalf = frameSection.centreJointM / 2 + 0.0005;
    const edges = ([-1, 1] as const).map((side) => {
      const { at, up } = headPlateBase(side);
      const foot = at(side * jointHalf).addScaledVector(windowInward(side), -0.008);
      return [foot.clone().addScaledVector(up, -0.03), foot.clone().addScaledVector(up, (cab.ceiling.flatY + 0.01 - foot.y) / up.y)];
    });
    const floor: number[] = [];
    const [[a, d], [b, c]] = edges;
    for (const [p, q, r] of [[a, b, c], [a, c, d], [a, c, b], [a, d, c]]) floor.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
    const floorGeometry = new THREE.BufferGeometry();
    floorGeometry.setAttribute("position", new THREE.Float32BufferAttribute(floor, 3));
    floorGeometry.computeVertexNormals();
    windowFrameBatch.add(detail, solidUv(floorGeometry, "black"));
  }
  // 左の四角い板と、黒茶の樹脂の差し口。
  const leftPlate = fittings.leftPlate;
  // 板と受け口は平ら（凸は無い、作者指摘 2026-10-24）。面に貼る。
  const leftPlateStation = stationAt(panelLayout.leftPlate.along);
  const leftPlateX = panelLayout.leftPlate.x;
  batch.addAt(detail, fitUv(new THREE.PlaneGeometry(panelLayout.leftPlate.widthM, panelLayout.leftPlate.lengthM).rotateX(-Math.PI / 2), "leftPlate"), ...onPanelAt(leftPlateX, leftPlateStation, 0.002));
  batch.addAt(detail, fitUv(new THREE.CircleGeometry(panelLayout.leftPlate.socketR, 28).rotateX(-Math.PI / 2), "socket"), ...onPanelAt(leftPlateX, leftPlateStation, 0.0026));
  // 小さなアルミの銘板（メーターの上に2枚、ランプとボタンの下に1枚ずつ）と、小さな穴。
  (panelLayout.nameplates as Array<[number, number, number]>).forEach(([x, along, width]) => {
    batch.addAt(detail, fitUv(new THREE.BoxGeometry(width, 0.0012, fittings.nameplateLengthM), width < 0.04 ? "nameplateSmall" : "nameplateLong"), ...onPanelAt(x, stationAt(along), 0.0006));
  });
  (panelLayout.holes as Array<[number, number]>).forEach(([x, along]) => {
    batch.addAt(detail, solidUv(new THREE.CircleGeometry(0.0045, 16).rotateX(-Math.PI / 2), "black"), ...onPanelAt(x, stationAt(along), 0.0012));
  });
  // メーター板の右の列：上は乳白のレンズのランプ、下は黒いレンズの押しボタン。輪は同じ形の鈍い真鍮色（写真 DSC02342）。
  const panelLamp = panelLayout.lamp;
  batch.addAt(detail, fitUv(new THREE.CylinderGeometry(panelLamp.r, panelLamp.r, 0.007, 28), "ringButton"), ...onPanelAt(panelLamp.x, stationAt(panelLamp.along), 0.0035));
  const button = panelLayout.button;
  batch.addAt(detail, fitUv(new THREE.CylinderGeometry(button.r, button.r, 0.007, 28), "ringButtonDark"), ...onPanelAt(button.x, stationAt(button.along), 0.0035));
  // 右の細い板の縦長の黒いスロットと、その上下の小さな穴（1999年の写真、2026-10-30）。
  const slot = panelLayout.slot;
  batch.addAt(detail, solidUv(new THREE.BoxGeometry(slot.widthM, 0.003, slot.lengthM), "black"), ...onPanelAt(slot.x, stationAt(slot.along), 0.0012));
  (slot.dots as number[]).forEach((along) => {
    batch.addAt(detail, solidUv(new THREE.CircleGeometry(0.0028, 12).rotateX(-Math.PI / 2), "black"), ...onPanelAt(slot.x, stationAt(along), 0.0012));
  });
  // 前面窓の窓開け（パンタグラフ）：ネジ（手回しの軸）を軸に左右対称（作者指摘 2026-11-08）。
  // 軸は腕の面の上でガラスの下の辺に垂直、原点は軸受け2つの中点。軸受けは窓の下の緑の枠に付く
  // 蝶番の板の上の端、上の腕は軸受けから肘へ、下の腕は肘から台の下へ入る（端は台に隠れる）。
  // 台は上面がほぼ水平の鋳物の箱、蝶形の手回しは台の運転士側から軸に沿って出る短い軸の先。
  {
    const opener = fittings.windowOpener;
    const point = ([x, y, station]: number[]) => new THREE.Vector3(x, y, zAt(station));
    const [scanBracketL, scanBracketR] = (opener.brackets as number[][]).map(point);
    const [scanElbowL, scanElbowR] = (opener.elbows as number[][]).map(point);
    // 腕の面の法線（上向き）：スキャンの軸受けと肘の4点の対角線の外積。
    const armNormal = scanElbowR.clone().sub(scanBracketL).cross(scanElbowL.clone().sub(scanBracketR)).normalize();
    if (armNormal.y < 0) armNormal.negate();
    // 横（+x 向き）はガラスの下の辺を腕の面へ写した向き、軸はそれに垂直で運転士側が +。
    const glassEdge = new THREE.Vector3(glassOuterBottom.x - glassInnerBottom.x, glassOuterBottom.y - glassInnerBottom.y, glassOuterBottom.station - glassInnerBottom.station);
    const across = glassEdge.projectOnPlane(armNormal).normalize();
    if (across.x < 0) across.negate();
    const axis = new THREE.Vector3().crossVectors(armNormal, across).normalize();
    if (axis.z < 0) axis.negate();
    // スキャンは前後の位置合わせが運転台の前で前へ寄っている（cab.windowFrame.scanNormalOffsetM）。固定の枠と同じ量だけ、窓の法線に沿って室内へ送る。
    const origin = scanBracketL.clone().add(scanBracketR).multiplyScalar(0.5).addScaledVector(windowInward(-1), windowFrame.scanNormalOffsetM);
    /** 軸の座標（横 u、軸に沿って v、面から h）の点。 */
    const at = (u: number, v: number, h = 0) => origin.clone().addScaledVector(across, u).addScaledVector(axis, v).addScaledVector(armNormal, h);
    const [bracketL, bracketR] = [-1, 1].map((side) => at(side * opener.bracketHalfM, 0));
    const [elbowL, elbowR] = [-1, 1].map((side) => at(side * opener.elbowHalfM, opener.elbowAlongM));
    const [linkEndL, linkEndR] = [-1, 1].map((side) => at(side * opener.linkEndHalfM, opener.linkEndAlongM));
    // 読んだ点は腕の上面。上の腕は下の腕に重なる。
    const lower = (p: THREE.Vector3, depth: number) => p.clone().addScaledVector(armNormal, -depth);
    // 平たい棒：幅の広い面を腕の面に向けて、2点の間に渡す。台と同じ鋳肌。端は軸の外へ半幅だけ
    // 出る。軸受けの側は窓のガラスに近いので出さず、ピンの頭で止める。
    const bar = (from: THREE.Vector3, to: THREE.Vector3, overhangFrom = true) => {
      const width = opener.barWidthM;
      const start = overhangFrom ? from : from.clone().addScaledVector(to.clone().sub(from).normalize(), width / 2);
      const holder = new THREE.Object3D();
      holder.position.copy(start).add(to).multiplyScalar(0.5);
      holder.up.copy(armNormal);
      holder.lookAt(to);
      holder.updateMatrix();
      batch.add(detail, fitUv(new RoundedBoxGeometry(width, 0.004, start.distanceTo(to) + width, 1, 0.0018), "openerCast"), holder.matrix);
    };
    // 腕の面の法線を軸にした円柱と、その上の丸い頭（写真のピンの頭）。
    const pin = (centre: THREE.Vector3, radius: number) => {
      const holder = new THREE.Object3D();
      holder.position.copy(lower(centre, 0.004));
      holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), armNormal);
      holder.updateMatrix();
      batch.add(detail, solidUv(new THREE.CylinderGeometry(radius, radius, 0.008, 14), "openerCast"), holder.matrix);
      holder.position.copy(centre);
      holder.scale.set(1, 0.7, 1);
      holder.updateMatrix();
      batch.add(detail, solidUv(new THREE.SphereGeometry(radius, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), "openerCast"), holder.matrix);
    };
    // 蝶番の板：軸受けのピンから窓の側へ、緑の枠の下の端まで（写真では板の面が上から見える）。
    // 板は横の向きと「窓の面に沿って上と、軸を窓へ戻る向きの中間」の面にあり、窓の側の端に筒。
    const hinge = opener.hingePlate;
    /** 戸の枠の面の深さ（窓の面から）と、窓の面の上の点。 */
    const railFaceDepth = (FRONT_GLASS_RECESS + FRONT_GLASS_THICKNESS) / windowInward(-1).z + windowFrame.section.sashProudM;
    const railRef = new THREE.Vector3(glassInnerBottom.x, glassInnerBottom.y, zAt(glassInnerBottom.station));
    const towardWindow = windowUp.clone();
    const plateNormal = new THREE.Vector3().crossVectors(across, towardWindow).normalize();
    const plateBasis = new THREE.Matrix4().makeBasis(across, towardWindow, plateNormal);
    [bracketL, bracketR].forEach((p) => {
      // 板は戸の下の枠の車内側の面に載る（窓の面に平行）。上の端（緑の縁）に筒、軸はその少し下。
      const onRail = p.clone().addScaledVector(windowInward(-1), railFaceDepth + 0.002 - windowInward(-1).dot(p.clone().sub(railRef)));
      const plateCentre = onRail.addScaledVector(towardWindow, hinge.heightM / 2 - 0.009);
      batch.add(detail, fitUv(new RoundedBoxGeometry(hinge.widthM, hinge.heightM, 0.004, 1, 0.0012), "openerCast"), plateBasis.clone().setPosition(plateCentre));
      const knuckleAt = plateCentre.clone().addScaledVector(towardWindow, hinge.heightM / 2 - 0.003).addScaledVector(plateNormal, 0.002);
      batch.add(detail, solidUv(new THREE.CylinderGeometry(0.0035, 0.0035, hinge.widthM * 0.8, 12), "openerCast"), new THREE.Matrix4().makeBasis(towardWindow.clone().negate(), across, plateNormal).setPosition(knuckleAt));
    });
    bar(lower(bracketL, 0.002), lower(elbowL, 0.002), false);
    bar(lower(bracketR, 0.002), lower(elbowR, 0.002), false);
    bar(lower(elbowL, 0.0065), lower(linkEndL, 0.0065));
    bar(lower(elbowR, 0.0065), lower(linkEndR, 0.0065));
    [bracketL, bracketR].forEach((p) => pin(p, 0.0055));
    [elbowL, elbowR].forEach((p) => pin(p, 0.006));
    // 台：箱ではなく鋳物の板（作者指摘 2026-11-08「上から見ると板なのに箱になってる」「Rは窓側の辺」）。
    // 上から見ると窓側の2つの角だけが R で丸い四角。窓側は水平で、運転士側へ曲げ半径 bendRM で
    // 曲がって下り、手前の縁は腕の面の近くまで垂れる（スキャンの縦の断面で手前が約3.4 cm 下がる）。
    // 軸の上にあり、横の向きは軸に垂直（左右対称）。左右の縁は板の厚さだけ見える。
    const box = opener.box;
    const boxUp = new THREE.Vector3(0, 1, 0).projectOnPlane(across).normalize();
    const forward = new THREE.Vector3().crossVectors(across, boxUp).normalize();
    if (forward.dot(axis) < 0) forward.negate();
    const windowEdgeAt = at(0, box.alongM - box.depthM / 2);
    const plateOrigin = new THREE.Vector3(windowEdgeAt.x, box.topY - box.thicknessM / 2, windowEdgeAt.z);
    const flatLength = box.depthM - box.bendRM;
    // 台の下の箱（ねじの箱）：台は、手回しのねじを受けて左右の下の腕を振る箱で、車体の側の固定の枠に据わる（戸を押す力の受け）。
    // 板（鋳物の覆い）の水平な所の下から、固定の枠の面の上の縁まで下ろし、窓の側は枠の面に当てる。作者が撮った保存車の写真
    // DSC02330 では、覆いの窓の側にねじの頭が2つあり、覆いの下は枠の帯へ続く。箱の形は inferred（覆いに隠れて写らない）。
    {
      const rimFaceDepth = railFaceDepth + windowFrame.section.rimStepM;
      const glassBottomY = glassInnerBottom.y + (glassOuterBottom.y - glassInnerBottom.y) * (plateOrigin.x - glassInnerBottom.x) / (glassOuterBottom.x - glassInnerBottom.x);
      const seatY = glassBottomY - (windowFrame.section.gapM + windowFrame.section.rimWidthM * 0.6) * windowUp.y;
      const topY = plateOrigin.y - box.thicknessM / 2;
      const seat = new THREE.Vector3(plateOrigin.x, seatY, zAt(stationOnWindowPlane(plateOrigin.x, seatY, rimFaceDepth)));
      // 窓の側の面は、固定の枠の面の 3 mm 奥（枠に食い込ませて当てる）か、覆いの窓の側の縁の、どちらか窓に近い方。
      const f0 = Math.min(0, seat.clone().sub(plateOrigin).dot(forward) - 0.003);
      const f1 = flatLength;
      const [width, height] = [box.widthM - 0.016, topY - seatY];
      const centre = plateOrigin.clone().addScaledVector(forward, (f0 + f1) / 2).addScaledVector(boxUp, -box.thicknessM / 2 - height / 2);
      batch.add(detail, fitUv(new RoundedBoxGeometry(width, height, f1 - f0, 1, 0.004), "openerCast"), new THREE.Matrix4().makeBasis(across, boxUp, forward).setPosition(centre));
    }
    const arcLength = (Math.PI / 2) * box.bendRM;
    const dropLength = box.heightM - box.thicknessM - box.bendRM;
    const plateLength = flatLength + arcLength + dropLength;
    /** 展開した長さ c（窓側の縁から）の、板の中の面の点と法線（上・手前向き）。 */
    const plateMid = (c: number) => {
      if (c <= flatLength) return { f: c, y: 0, normal: boxUp.clone() };
      if (c <= flatLength + arcLength) {
        const theta = (c - flatLength) / box.bendRM;
        return {
          f: flatLength + box.bendRM * Math.sin(theta),
          y: -box.bendRM * (1 - Math.cos(theta)),
          normal: boxUp.clone().multiplyScalar(Math.cos(theta)).addScaledVector(forward, Math.sin(theta)),
        };
      }
      return { f: flatLength + box.bendRM, y: -box.bendRM - (c - flatLength - arcLength), normal: forward.clone() };
    };
    /** 窓側の角の R を除いた、展開した長さ c での半分の幅。 */
    const plateHalfWidth = (c: number) => {
      const r = box.cornerRM;
      return c >= r ? box.widthM / 2 : box.widthM / 2 - r + Math.sqrt(Math.max(0, r * r - (r - c) ** 2));
    };
    const plateRows = 28;
    const plateColumns = 10;
    const plateRowAt = (i: number) => {
      // 窓側の R と曲げの所を細かく。
      const s = i / plateRows;
      return plateLength * s * s * (3 - 2 * s) * 0.5 + plateLength * s * 0.5;
    };
    const platePoint = (i: number, j: number, side: 1 | -1) => {
      const c = plateRowAt(i);
      const mid = plateMid(c);
      const x = (j / plateColumns * 2 - 1) * plateHalfWidth(c);
      return plateOrigin.clone().addScaledVector(across, x).addScaledVector(forward, mid.f).addScaledVector(boxUp, mid.y).addScaledVector(mid.normal, side * box.thicknessM / 2);
    };
    const platePositions: number[] = [];
    const plateUvs: number[] = [];
    const plateTriangle = (points: THREE.Vector3[], uvs: number[][]) => {
      points.forEach((p) => platePositions.push(p.x, p.y, p.z));
      uvs.forEach(([u, v]) => plateUvs.push(u, v));
    };
    const uvOf = (i: number, j: number) => [j / plateColumns, 1 - plateRowAt(i) / plateLength];
    for (let i = 0; i < plateRows; i++) {
      for (let j = 0; j < plateColumns; j++) {
        for (const side of [1, -1] as const) {
          const [a, b, c, d] = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]];
          const quad = [a, b, c, d].map(([r, k]) => platePoint(r, k, side));
          const quadUv = [a, b, c, d].map(([r, k]) => uvOf(r, k));
          // 上の面は外（上・手前）へ、下の面は内へ向く。
          const order = side === 1 ? [[0, 2, 1], [0, 3, 2]] : [[0, 1, 2], [0, 2, 3]];
          order.forEach((tri) => plateTriangle(tri.map((k) => quad[k]), tri.map((k) => quadUv[k])));
        }
      }
    }
    // 縁：窓側（i = 0）・手前（i = plateRows）・左右（j = 0, plateColumns）を、上と下の面のあいだで閉じる。
    const plateEdge = (from: [number, number], to: [number, number]) => {
      const quad = [platePoint(...from, 1), platePoint(...to, 1), platePoint(...to, -1), platePoint(...from, -1)];
      const quadUv = [uvOf(...from), uvOf(...to), uvOf(...to), uvOf(...from)];
      for (const tri of [[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]]) plateTriangle(tri.map((k) => quad[k]), tri.map((k) => quadUv[k]));
    };
    for (let j = 0; j < plateColumns; j++) {
      plateEdge([0, j], [0, j + 1]);
      plateEdge([plateRows, j], [plateRows, j + 1]);
    }
    for (let i = 0; i < plateRows; i++) {
      plateEdge([i, 0], [i + 1, 0]);
      plateEdge([i, plateColumns], [i + 1, plateColumns]);
    }
    const plate = new THREE.BufferGeometry();
    plate.setAttribute("position", new THREE.Float32BufferAttribute(platePositions, 3));
    plate.setAttribute("uv", new THREE.Float32BufferAttribute(plateUvs, 2));
    plate.computeVertexNormals();
    batch.add(detail, fitUv(plate, "openerCast"), new THREE.Matrix4());
    // 板の上のねじ2本（写真）：窓側の平らな所、軸の左右に並ぶ。
    [-1, 1].forEach((side) => {
      const screwAt = plateOrigin.clone().addScaledVector(across, side * 0.012).addScaledVector(forward, box.depthM * 0.25).addScaledVector(boxUp, box.thicknessM / 2);
      batch.add(detail, solidUv(new THREE.CylinderGeometry(0.0035, 0.0035, 0.003, 10), "bolt"), new THREE.Matrix4().makeBasis(across, boxUp, new THREE.Vector3().crossVectors(across, boxUp)).setPosition(screwAt));
    });
    // 蝶形の手回し：台の運転士側から軸に沿って出る短い軸の先。羽根は軸と横の向きの面にあり、
    // 腕の面の上から羽根の面が見える（写真）。
    const screw = opener.screw;
    const stemFrom = at(0, screw.fromAlongM);
    const wingAt = at(0, screw.wingAlongM);
    const half = screw.spanM / 2;
    const wing = new THREE.Shape();
    wing.moveTo(-0.006, -0.004);
    wing.lineTo(-half * 0.6, -0.006);
    wing.quadraticCurveTo(-half, -0.007, -half * 0.97, 0.002);
    wing.quadraticCurveTo(-half * 0.93, 0.009, -half * 0.55, 0.006);
    wing.lineTo(-0.006, 0.005);
    wing.lineTo(0.006, 0.005);
    wing.lineTo(half * 0.55, 0.006);
    wing.quadraticCurveTo(half * 0.93, 0.009, half * 0.97, 0.002);
    wing.quadraticCurveTo(half, -0.007, half * 0.6, -0.006);
    wing.lineTo(0.006, -0.004);
    wing.lineTo(-0.006, -0.004);
    const wingGeometry = new THREE.ExtrudeGeometry(wing, { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0006, bevelSize: 0.0006, bevelSegments: 1, curveSegments: 6 });
    wingGeometry.translate(0, 0, -0.0015);
    batch.add(detail, solidUv(wingGeometry, "brass"), new THREE.Matrix4().makeBasis(across, axis.clone().negate(), armNormal.clone().negate()).setPosition(wingAt));
    const stem = new THREE.Object3D();
    stem.position.copy(stemFrom).add(wingAt).multiplyScalar(0.5);
    stem.lookAt(wingAt);
    stem.updateMatrix();
    batch.add(detail, solidUv(new THREE.CylinderGeometry(0.0035, 0.0035, stemFrom.distanceTo(wingAt), 10).rotateX(Math.PI / 2), "black"), stem.matrix);
  }
  // 主幹制御器とブレーキ弁は、2Dの運転台（CabInstruments）と同じく作者が撮った保存車の写真1を
  // 真上から見た姿の数で作る（photo1Plan、軸が原点、単位は蓋の幅318）。1単位は
  // 蓋の幅0.20 m（スキャン）÷318。形のyが運転士側（+z）で、押し出しは下向き。
  const masterController = cab.masterController;
  const plan = masterController.photo1Plan;
  const unit = masterController.capWidthM / (plan.capRect[1] - plan.capRect[0]);
  const capTop = masterController.capTopY;
  // 軸：蓋の中心（スキャン）から写真の比で右へ、奥の辺から手前へ。
  const masterAt = new THREE.Vector3(
    masterController.x - ((plan.capRect[0] + plan.capRect[1]) / 2) * unit,
    capTop,
    zAt(masterController.northStation - plan.capRect[2] * unit),
  );
  const planSolid = (outline: (inset: number) => THREE.Shape, height: number, bevel: number) => {
    const geometry = new THREE.ExtrudeGeometry(outline(bevel / unit), { depth: height - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 24 });
    // 面取りの分も含めて、上面がy=0、下面がy=−heightになるように。
    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, -bevel, 0);
    return geometry;
  };
  // 奥（北）がまっすぐで角は小さく、運転士側（南）の左右の角が同じRの横長の形。
  // insetだけ内へ寄せた形（縁の内側・台）も同じ式で作る：蓋・縁・上面・胴の輪郭は、同じ中心の弧を
  // inset だけ小さくした平行な線になる（principles「車両の形」の、均一に作る物）。
  const capOutline = (inset: number) => {
    const [x0, x1, y0, y1] = [plan.capRect[0] + inset, plan.capRect[1] - inset, plan.capRect[2] + inset, plan.capRect[3] - inset].map((v) => v * unit);
    const rn = Math.max(0.5, plan.northCornerR - inset) * unit;
    const rs = (plan.southCornerR - inset) * unit;
    const shape = new THREE.Shape();
    shape.moveTo(x0 + rn, y0);
    shape.lineTo(x1 - rn, y0);
    shape.absarc(x1 - rn, y0 + rn, rn, -Math.PI / 2, 0, false);
    shape.lineTo(x1, y1 - rs);
    shape.absarc(x1 - rs, y1 - rs, rs, 0, Math.PI / 2, false);
    shape.lineTo(x0 + rs, y1);
    shape.absarc(x0 + rs, y1 - rs, rs, Math.PI / 2, Math.PI, false);
    shape.lineTo(x0, y0 + rn);
    shape.absarc(x0 + rn, y0 + rn, rn, Math.PI, Math.PI * 1.5, false);
    return shape;
  };
  // 胴は蓋の外形を少し内へ寄せた同じ断面の筒で、床からは浮き、下は細い足で床に立つ
  // （2026-11-07 のスキャンと作者が撮った保存車の写真 DSC02340、stand2026_11_08）。
  const capHeight = masterController.capHeightM;
  const stand = masterController.stand2026_11_08;
  const masterPedestal = planSolid((inset) => capOutline(plan.standInset + inset), capTop - capHeight - stand.bottomY, 0.008);
  masterPedestal.translate(masterAt.x, capTop - capHeight, masterAt.z);
  // 胴の色は計器盤の絵の standPaint。
  batch.add(detail, solidUv(masterPedestal, "standPaint"));
  {
    // 足は胴の平面の真ん中の下。
    const box = new THREE.Box2().setFromPoints(capOutline(plan.standInset).getPoints(24));
    const footAt = { x: masterAt.x + (box.min.x + box.max.x) / 2, z: masterAt.z + (box.min.y + box.max.y) / 2 };
    const footHeight = stand.bottomY - floorY;
    batch.addAt(dark, new THREE.CylinderGeometry(stand.footR, stand.footR, footHeight, 16), { x: footAt.x, y: floorY + footHeight / 2, z: footAt.z });
    batch.addAt(dark, new THREE.CylinderGeometry(stand.footBaseR - 0.004, stand.footBaseR, stand.footBaseM, 20), { x: footAt.x, y: floorY + stand.footBaseM / 2, z: footAt.z });
  }
  // 蓋は背の高い真鍮の鋳物（作者が撮った保存車の写真1）：側面が立ち、上の縁はぐるりと同じ太さで丸く
  // 盛り上がる。上面は縁より一段低い黒ずんだ鋳物。縁と胴は同じ材質で1つにまとまる。
  // 丸い縁：縁の幅の真ん中を通る外形に沿って、縁の幅の半分を半径とする管を回す。
  const rimRadius = (plan.rim / 2) * unit;
  const rimPath = capOutline(plan.rim / 2).getSpacedPoints(160).slice(0, -1).map((p) => new THREE.Vector3(p.x, 0, p.y));
  const masterRim = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPath, true), 240, rimRadius, 10, true);
  masterRim.translate(masterAt.x, capTop - rimRadius, masterAt.z);
  batch.add(brass, masterRim);
  // 胴：縁の下に立つ側面。上は縁の管の中心の高さまで。
  const masterBody = planSolid(capOutline, capHeight - rimRadius, 0.003);
  masterBody.translate(masterAt.x, capTop - rimRadius, masterAt.z);
  batch.add(brass, masterBody);
  const masterTop = planSolid((inset) => capOutline(plan.rim - 3 + inset), 0.004, 0);
  masterTop.translate(masterAt.x, capTop - rimRadius + 0.001, masterAt.z);
  // 上面の絵（鋳物の斑・縁の擦れ・社紋・段の印・「断」）は軸を原点にした平面の位置で貼る。
  planUv(masterTop, "masterTop", { x0: masterAt.x + plan.capRect[0] * unit, x1: masterAt.x + plan.capRect[1] * unit, z0: masterAt.z + plan.capRect[2] * unit, z1: masterAt.z + plan.capRect[3] * unit }, "black");
  batch.add(detail, masterTop);
  // 縁の左の鋳出し文字（逆転器の前・断・後）。字の頭は奥を向き、縁に沿って並ぶ（真上の動画、axis2026_12_22）。
  // 字の位置は、真上の動画から読んだ plan.reverser.letterAt（「断」が逆転器の台の真横）。
  (["letterMae", "letterDan", "letterUshiro"] as const).forEach((region, index) => {
    const v = plan.reverser.letterAt[index];
    // 縁の頂の上に、縁の幅いっぱいの字を少し浮かせて貼る（平らな板なので丸みに埋めない）。
    // 縁の幅の真ん中の線の上に置く。運転士側の隅の丸みにかかる字は、丸みに沿って回す（写真 DSC02342 の「後」）。
    const letter = fitUv(new THREE.PlaneGeometry(plan.rim * unit * 1.05, plan.rim * unit * 1.05), region);
    letter.rotateX(-Math.PI / 2);
    const arcR = plan.southCornerR - plan.rim / 2;
    const arcCentre = [plan.capRect[0] + plan.southCornerR, plan.capRect[3] - plan.southCornerR];
    const turn = v > arcCentre[1] ? Math.asin(Math.min(1, (v - arcCentre[1]) / arcR)) : 0;
    letter.rotateY(turn);
    batch.addAt(detail, letter, { x: masterAt.x + (arcCentre[0] - arcR * Math.cos(turn)) * unit, y: capTop + 0.0008, z: masterAt.z + v * unit });
  });
  // 軸の台（真鍮の円盤）。
  batch.addAt(brass, new THREE.CylinderGeometry(plan.hubR * unit, plan.hubR * unit, 0.008, 28), { x: masterAt.x, y: capTop + 0.004, z: masterAt.z });
  // 逆転器：円い台に四角い鍵穴。鍵（前後のレバー）は時計の針のように軸のまわりを
  // 回る（setReverserKey）。ここでは「前」へ倒しておく。止めは鍵の軸から同じ半径の上、断を挟んで
  // 対称の2か所。角度は上から見て時計回り、0が前（2Dと同じ）。
  const reverser = plan.reverser;
  const reverserAt = { x: masterAt.x + reverser.at[0] * unit, z: masterAt.z + reverser.at[1] * unit };
  const bearing = (degrees: number, radius: number) => {
    const radians = THREE.MathUtils.degToRad(degrees);
    return { x: reverserAt.x + Math.sin(radians) * radius, z: reverserAt.z - Math.cos(radians) * radius };
  };
  // 円い台は高さ約3 cm（作者が撮った保存車の写真1の拡大）。下に広いつば、その上に一段細い頭が立ち、
  // 頭の上に四角い軸が見える（真上の動画 VID_20261220_104745 と写真 DSC02342、reverser.at2026_12_22）。
  const reverserTop = capTop + 0.03;
  const flangeHeight = reverser.flangeHeightM;
  batch.addAt(brass, new THREE.CylinderGeometry(reverser.baseR * unit, reverser.baseR * unit, flangeHeight, 28), { x: reverserAt.x, y: capTop + flangeHeight / 2, z: reverserAt.z });
  batch.addAt(brass, new THREE.CylinderGeometry(reverser.headR * unit, reverser.headR * unit, 0.03 - flangeHeight, 28), { x: reverserAt.x, y: capTop + flangeHeight + (0.03 - flangeHeight) / 2, z: reverserAt.z });
  batch.addAt(dark, new THREE.BoxGeometry(reverser.keyhole[0] * unit, 0.002, reverser.keyhole[1] * unit), { x: reverserAt.x, y: reverserTop, z: reverserAt.z }, new THREE.Euler(0, -THREE.MathUtils.degToRad(reverser.keyholeDegrees), 0));
  reverser.stopDegrees.forEach((degrees) => {
    const at = bearing(degrees, reverser.stopRadius * unit);
    batch.addAt(brass, new RoundedBoxGeometry(reverser.stop[0] * unit, 0.02, reverser.stop[1] * unit, 2, 0.002), { x: at.x, y: capTop + 0.01, z: at.z }, new THREE.Euler(0, -THREE.MathUtils.degToRad(degrees), 0));
  });
  const reverserKey = { start: batch.vertexCount(brass), count: 0 };
  const keyMid = bearing(reverserKeyDegrees(1), (reverser.keyLength * unit) / 2);
  batch.addAt(brass, new RoundedBoxGeometry(reverser.keyWidth * unit, 0.006, reverser.keyLength * unit, 2, 0.002), { x: keyMid.x, y: reverserTop + 0.004, z: keyMid.z }, new THREE.Euler(0, -THREE.MathUtils.degToRad(reverserKeyDegrees(1)), 0));
  batch.addAt(brass, new THREE.CylinderGeometry(0.0075, 0.0075, 0.01, 16), { x: reverserAt.x, y: reverserTop + 0.005, z: reverserAt.z });
  reverserKey.count = batch.vertexCount(brass) - reverserKey.start;
  // ブレーキ弁（2026-11-07 のスキャンと作者が撮った保存車の写真 DSC02341・02342、body2026_11_08）：頭は奥が平らで
  // 運転士側が半円の D 形の太鼓（半円の中心は弁の軸、photo1Plan.base）で、運転士側に銘板、上は
  // ボルトの無い平らな蓋。太鼓の下は細い首、その下に丸くふくらんだ鋳物の胴があり、胴の下から床まで
  // 管が4本。首の左に丸い張り出し、太鼓の真下の右に、机の壁へ向かって寝た箱があり、管の口が右へ出る。
  // 胴の裏側（運転士から見えない側）は写っていないので回転体で補う。
  const brakeAt = new THREE.Vector3(cab.brakeValve.x, top, zAt(cab.brakeValve.station));
  const handleY = cab.brakeValve.handleY;
  const coverTop = cab.brakeValve.coverTopY;
  {
    const v = cab.brakeValve.body2026_11_08;
    const base = cab.brakeValve.photo1Plan.base;
    const at = (dx: number, y: number, dz = 0) => ({ x: brakeAt.x + dx, y, z: brakeAt.z + dz });
    // D 形：奥の辺（north）はまっすぐ、角は小さく丸め、運転士側は軸を中心とした半円。
    const valveOutline = (inset: number) => {
      const [x0, x1, y0] = [base.left + inset, base.right - inset, base.north + inset].map((value) => value * unit);
      const r = (base.arcR - inset) * unit;
      const rn = Math.max(0.5, base.northCornerR - inset) * unit;
      const shape = new THREE.Shape();
      shape.moveTo(x0 + rn, y0);
      shape.lineTo(x1 - rn, y0);
      shape.quadraticCurveTo(x1, y0, x1, y0 + rn);
      shape.lineTo(x1, 0);
      shape.absarc(0, 0, r, 0, Math.PI, false);
      shape.lineTo(x0, y0 + rn);
      shape.quadraticCurveTo(x0, y0, x0 + rn, y0);
      return shape;
    };
    const drum = planSolid((inset) => valveOutline(v.drumInset + inset), v.drumTopY - v.drumBottomY, 0.004);
    batch.addAt(detail, solidUv(drum, "coverPaint"), at(0, v.drumTopY));
    // 蓋：太鼓より少し張り出す平らな板。上面は塗装の擦れと錆の絵。
    const lid = planSolid(valveOutline, v.lidM, 0.002);
    planUv(lid, "valveCover", { x0: base.left * unit, x1: base.right * unit, z0: base.north * unit, z1: base.arcR * unit }, "coverPaint");
    batch.addAt(detail, lid, at(0, v.drumTopY + v.lidM));
    // 銘板：太鼓の運転士側（+z）の面。
    const [plateW, plateH] = v.nameplate;
    batch.addAt(detail, solidUv(new THREE.BoxGeometry(plateW, plateH, 0.002), "copper"), at(0, v.nameplateY, (base.arcR - v.drumInset) * unit + 0.0005));
    // 首と胴：回転体（半径, 高さ）。
    const profile = (v.bodyProfile as Array<[number, number]>).map(([r, y]) => new THREE.Vector2(r, y - v.drumBottomY));
    const bodyGeometry = new THREE.LatheGeometry([new THREE.Vector2(0, profile[0].y), ...profile, new THREE.Vector2(0, profile[profile.length - 1].y)].reverse(), 32);
    batch.addAt(detail, solidUv(bodyGeometry, "coverPaint"), at(0, v.drumBottomY));
    // 胴の中ほどの継ぎ目のつば。
    batch.addAt(detail, solidUv(new THREE.CylinderGeometry(v.seam.r, v.seam.r, v.seam.m, 32), "coverPaint"), at(0, v.seam.y));
    const left = v.leftBoss;
    const bossLength = Math.abs(left.toX - left.fromX);
    batch.addAt(detail, solidUv(new THREE.CylinderGeometry(left.r, left.r, bossLength, 20), "coverPaint"), at((left.fromX + left.toX) / 2, left.y), new THREE.Euler(0, 0, Math.PI / 2));
    batch.addAt(detail, solidUv(new THREE.CylinderGeometry(left.r * 0.8, left.r * 0.8, 0.012, 6), "coverPaint"), at(left.toX - 0.006, left.y), new THREE.Euler(0, 0, Math.PI / 2));
    // 右の箱：太鼓の真下で、運転士側から机の壁の方へ寝て伸びる（写真の上から）。
    const block = v.rightBlock;
    const [bx0, bx1] = block.dx;
    const [by0, by1] = block.y;
    const [bz0, bz1] = block.dz;
    batch.addAt(detail, solidUv(new RoundedBoxGeometry(bx1 - bx0, by1 - by0, bz1 - bz0, 2, 0.008), "coverPaint"), at((bx0 + bx1) / 2, (by0 + by1) / 2, (bz0 + bz1) / 2));
    // 管の口：箱の右の面から右へ（横向き）。先に六角のナット。
    (block.stubs as Array<{ dz: number; y: number; r: number; length: number }>).forEach((stub) => {
      batch.addAt(detail, solidUv(new THREE.CylinderGeometry(stub.r, stub.r, stub.length, 14), "coverPaint"), at(bx1 + stub.length / 2, stub.y, stub.dz), new THREE.Euler(0, 0, Math.PI / 2));
      batch.addAt(detail, solidUv(new THREE.CylinderGeometry(stub.r * 1.3, stub.r * 1.3, 0.012, 6), "coverPaint"), at(bx1 + stub.length, stub.y, stub.dz), new THREE.Euler(0, 0, Math.PI / 2));
    });
    // 箱を胴に留める縦の棒（運転士側の面の左）。
    batch.addAt(detail, solidUv(new THREE.CylinderGeometry(0.006, 0.006, block.rod.length, 10), "coverPaint"), at(block.rod.dx, block.rod.y, block.rod.dz));
    const pipes = v.pipes;
    const pipeHeight = pipes.topY - floorY;
    (pipes.at as Array<[number, number]>).forEach(([dx, dz]) => {
      batch.addAt(detail, solidUv(new THREE.CylinderGeometry(pipes.r, pipes.r, pipeHeight, 10), "coverPaint"), at(dx, floorY + pipeHeight / 2, dz));
    });
  }
  // 弁の頭（作者が撮った保存車の写真1）：台の上の座と六角ボルト4本、白い柱、ボスの下のつば、
  // ボス（把手の台、把手と一緒に回る）、口の広がった鍵の差し口。台の錆は描かない。
  const head = cab.brakeValve.head;
  const bossBottom = handleY - head.bossHeightM / 2;
  const flangeTop = coverTop + head.baseFlangeM;
  batch.addAt(detail, solidUv(new THREE.CylinderGeometry(head.baseFlangeR - 0.003, head.baseFlangeR, head.baseFlangeM, 32), "coverPaint"), { x: brakeAt.x, y: coverTop + head.baseFlangeM / 2, z: brakeAt.z });
  [45, 135, 225, 315].forEach((degrees) => {
    const radians = THREE.MathUtils.degToRad(degrees);
    batch.addAt(detail, solidUv(new THREE.CylinderGeometry(0.0062, 0.0062, 0.007, 6), "bolt"), { x: brakeAt.x + Math.cos(radians) * head.boltCircleR, y: flangeTop + 0.0035, z: brakeAt.z + Math.sin(radians) * head.boltCircleR });
  });
  const columnBottom = flangeTop;
  const columnTop = bossBottom - 0.006;
  batch.addAt(detail, fitUv(new THREE.CylinderGeometry(head.columnR, head.columnR * 1.08, columnTop - columnBottom, 24), "valveColumn"), { x: brakeAt.x, y: (columnTop + columnBottom) / 2, z: brakeAt.z });
  batch.addAt(rust, new THREE.CylinderGeometry(head.underBossFlangeR, head.underBossFlangeR, 0.006, 28), { x: brakeAt.x, y: columnTop + 0.003, z: brakeAt.z });
  const capBottom = handleY + head.bossHeightM / 2;
  const keyCapHeight = head.topCapTopY - capBottom;
  const keyCapProfile = [[0, 0], [head.topCapR + 0.002, 0], [head.topCapR, keyCapHeight * 0.45], [head.topCapR - 0.001, keyCapHeight * 0.7], [head.keyCapLipR, keyCapHeight * 0.88], [head.keyCapLipR, keyCapHeight], [head.topCapR - 0.006, keyCapHeight], [head.topCapR - 0.006, keyCapHeight - 0.004], [0, keyCapHeight - 0.004]].map(([r, y]) => new THREE.Vector2(r, y));
  batch.addAt(rust, new THREE.LatheGeometry(keyCapProfile, 24), { x: brakeAt.x, y: capBottom, z: brakeAt.z });
  batch.addAt(dark, new THREE.BoxGeometry(0.009, 0.002, 0.004), { x: brakeAt.x, y: head.topCapTopY - 0.0035, z: brakeAt.z });

  const interiorBuild = (parent: THREE.Object3D) => batch.build(parent, "vehicle-interior", () => "vehicle-interior");

  // 仕切のパイプ枠は車体の横向き（作者が撮った保存車の写真7）。柱2本の間に横棒と吊った箱、上に横棒。
  // 運転士の目の右に立ち、右前を見ると視界に入る実物どおりの部品なので、別の
  // partClassにして視界検査で許す（VEH-CAB-002、作者判断A）。
  const frameBatch = new MaterialBatch();
  const frame = cab.partitionFrame;
  const [[leftX, frameStation], [rightX]] = frame.posts;
  const frameZ = zAt(frameStation);
  // 2026-10-28 作者指摘（「運転台の左上に白い板があり、パイプの上はそこで切れている」、再指摘「板は
  // 半分で、車体断面に沿う。禁煙の札の板」）：作者が撮った保存車の写真7では、仕切の上は左の壁から車体の中心まで（右の柱の
  // すぐ右で縦に切れる）のアイボリーの板で、左と上の縁は車体の断面（壁から屋根の弧）に沿う。右半分
  // （前面の右の窓の上）は開いていて、奥の運転台の天井が見える。板の下の縁に灰色の溝形の見切り、
  // 札「禁煙」は中の柱と右の柱の間。柱は見切りの下の真鍮の金具（筒と丸い蓋）に入って止まる。
  const header = frame.headerBoard;
  const trim = frame.trim;
  const headerBottomY = frame.topBarY + trim.heightM;
  const headerRightX = header.rightX;
  const headerThickness = header.thicknessM;
  const headerCornerR = header.cornerRadiusM;
  // 上の縁は天井の内張りの端の弧（ceilingLiningY、天井は板の裏から始まる）。
  const archY = (x: number) => ceilingLiningY(frameStation + 0.02 + headerThickness, x);
  // 弧が見切りに届く所（左の端）。
  let archLeftX = headerRightX;
  while (archLeftX > -1.2 && archY(archLeftX - 0.005) > headerBottomY) archLeftX -= 0.005;
  const headerShape = new THREE.Shape();
  headerShape.moveTo(headerRightX, headerBottomY);
  headerShape.lineTo(headerRightX, archY(headerRightX) - headerCornerR);
  headerShape.quadraticCurveTo(headerRightX, archY(headerRightX), headerRightX - headerCornerR, archY(headerRightX - headerCornerR));
  const archSteps = 40;
  for (let step = 1; step <= archSteps; step += 1) {
    const x = headerRightX - headerCornerR + ((archLeftX - (headerRightX - headerCornerR)) * step) / archSteps;
    headerShape.lineTo(x, Math.max(headerBottomY, archY(x)));
  }
  headerShape.closePath();
  const headerBoard = new THREE.ExtrudeGeometry(headerShape, { depth: headerThickness, bevelEnabled: false, curveSegments: 6 });
  headerBoard.translate(0, 0, frameZ + 0.02);
  // 板は天井と同じアイボリーの面なので、内装のアイボリーと1つにまとめる（draw callを増やさない）。
  batch.add(ivory, headerBoard);
  // 見切りの角棒（灰、frame.trim）。左の端は握り棒の上の金具、右の端は右の柱の金具。
  // 戸の脇の握り棒は、内張り（壁の厚さ）から握り棒の半径と受けの分だけ離す。壁は下ほど細るので、
  // 握り棒の通る高さでいちばん内にある所に合わせる（2026-11-02、壁の厚さ）。
  const doorPoleStation = frame.doorPole[1];
  let doorPoleWall = Infinity;
  for (let y = frame.doorSideBox.topY; y <= frame.doorPoleTopY; y += 0.05) doorPoleWall = Math.min(doorPoleWall, linerHalfWidthAt(doorPoleStation, y));
  const poleX = Math.max(frame.doorPole[0], -(doorPoleWall - 0.04));
  const poleBend = frame.doorPoleBend;
  const poleTopX = poleX + poleBend.offsetX;
  const trimLeftX = poleTopX - trim.endBeyondPipeAxisM;
  const trimRightX = rightX + trim.endBeyondPipeAxisM;
  const trimRearZ = frameZ + 0.01 + trim.depthM / 2;
  frameBatch.addAt(frameBox, new THREE.BoxGeometry(trimRightX - trimLeftX, trim.heightM, trim.depthM), { x: (trimRightX + trimLeftX) / 2, y: headerBottomY - trim.heightM / 2, z: frameZ + 0.01 });
  // 札「禁煙」（作者が撮った保存車の写真7で幅約16 cm・高さ約8 cm、見切りの上約3 cm）。
  // アトラスの絵を使うが、天井の近くで暗くならないよう、他の内装と同じ補いの光を持つ別の材質にする。
  const plateMaterial = standard("deha200-cab-no-smoking-plate", 0xffffff, 0.3, 0, { map: detail.map, emissiveMap: detail.map });
  const smokingPlate = header.noSmokingPlate;
  frameBatch.addAt(plateMaterial, fitUv(new THREE.PlaneGeometry(smokingPlate.widthM, smokingPlate.heightM), "noSmoking"), { x: smokingPlate.x, y: headerBottomY + smokingPlate.centerAboveTrimM, z: frameZ + 0.02 + headerThickness + 0.002 });

  // パイプと継手（frame.pipe・frame.fittings、2026-12-22 作者「T の字型の金具留めがあるけどない」
  // 「ドア横と運転席裏は別部品」）。継手は種類ごとに1つの形で、同じ種類は同じ寸法。
  // 管は継手の筒の中で終わる（筒の内径は管の外径）。
  const postR = frame.pipe.postDiameterM / 2;
  const barR = frame.pipe.barDiameterM / 2;
  const fit = frame.fittings;
  const socketR = fit.socketOuterDiameterM / 2;
  const postTopY = frame.topBarY;
  /** 管を抱く筒：下の端が y=0、軸は上向き。両端の角は 2 mm 落とす。 */
  const socketGeometry = (outerR: number, length: number, innerR = postR) => {
    const c = 0.002;
    return new THREE.LatheGeometry([[innerR, 0], [outerR - c, 0], [outerR, c], [outerR, length - c], [outerR - c, length], [innerR, length]].map(([r, y]) => new THREE.Vector2(r, y)), 20);
  };
  /** ねじの頭（低い円柱）。軸は normal の向き。 */
  const screwAt = (material: THREE.Material, at: THREE.Vector3, normal: THREE.Vector3) => {
    const head = new THREE.CylinderGeometry(fit.screwHeadDiameterM / 2, fit.screwHeadDiameterM / 2, 0.002, 10);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal.clone().normalize());
    frameBatch.addAt(material, head, { x: at.x, y: at.y, z: at.z }, new THREE.Euler().setFromQuaternion(q));
  };
  // (2) 上の金具：見切りの下で管を受ける筒と、見切りの後ろの面に付く丸い蓋（上半分の低い丸み）。
  // 見切りの端の金具は、蓋が端で縦に切れる（clampX）。筒は管の向き（axis）に傾く。
  const topSocketAt = (x: number, station: number, axis: THREE.Vector3, clampX: [number, number]) => {
    const top = fit.topSocket;
    const collar = socketGeometry(socketR, top.heightM);
    collar.translate(0, -top.heightM, 0);
    const tilt = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
    frameBatch.addAt(capBrass, collar, { x, y: postTopY, z: zAt(station) }, tilt);
    const R = top.domeRadiusM;
    const bulge = top.domeBulgeM;
    const dome = new THREE.SphereGeometry(R, 20, 10, 0, Math.PI, 0, Math.PI / 2);
    const under = new THREE.CircleGeometry(R, 20, 0, Math.PI);
    under.rotateX(Math.PI / 2);
    for (const part of [dome, under]) {
      part.scale(1, 1, bulge / R);
      const position = part.getAttribute("position");
      for (let i = 0; i < position.count; i += 1) position.setX(i, THREE.MathUtils.clamp(position.getX(i), clampX[0] - x, clampX[1] - x));
      part.computeVertexNormals();
      frameBatch.addAt(capBrass, part, { x, y: postTopY, z: trimRearZ });
    }
    const up = Math.PI * 0.28;
    screwAt(capBrass, new THREE.Vector3(x, postTopY + R * Math.sin(up), trimRearZ + bulge * Math.cos(up)), new THREE.Vector3(0, Math.sin(up) / R, Math.cos(up) / bulge));
  };
  // (3) 箱の上の受け：箱の上に載る板、管を受ける筒、箱の後ろの面へ垂れる板。管は板の上から立つ。
  const shoe = fit.shoe;
  const shoeTopY = (boxTopY: number) => boxTopY + shoe.plateThicknessM;
  const shoeAt = (material: THREE.Material, x: number, station: number, boxTopY: number, boxFrontStation: number, boxRearStation: number, leftM: number, rightM: number) => {
    const t = shoe.plateThicknessM;
    const rearZ = zAt(boxRearStation);
    // 上に載る板は、箱（板）の厚さより前へは出ない。
    const plateDepth = Math.min(shoe.plateDepthM, boxRearStation - boxFrontStation);
    frameBatch.addAt(material, new THREE.BoxGeometry(leftM + rightM, t, plateDepth + t), { x: x + (rightM - leftM) / 2, y: boxTopY + t / 2, z: rearZ + t - (plateDepth + t) / 2 });
    frameBatch.addAt(material, socketGeometry(socketR, shoe.collarHeightM), { x, y: boxTopY + t, z: zAt(station) });
    // 垂れ：上の辺はまっすぐ、下の隅は丸い（左右の幅が同じなら半円になる）。
    const drop = shoe.apronDropM;
    const [rl, rr] = [Math.min(leftM, drop), Math.min(rightM, drop)];
    const apron = new THREE.Shape();
    apron.moveTo(-leftM, 0);
    apron.lineTo(-leftM, -(drop - rl));
    apron.absarc(-leftM + rl, -(drop - rl), rl, Math.PI, Math.PI * 1.5, false);
    apron.lineTo(rightM - rr, -drop);
    apron.absarc(rightM - rr, -(drop - rr), rr, Math.PI * 1.5, Math.PI * 2, false);
    apron.lineTo(rightM, 0);
    apron.closePath();
    const apronGeometry = new THREE.ExtrudeGeometry(apron, { depth: t, bevelEnabled: false, curveSegments: 8 });
    frameBatch.addAt(material, apronGeometry, { x, y: boxTopY + t, z: rearZ });
    for (const side of [-1, 1]) {
      const screwX = x + (side < 0 ? -(leftM - 0.011) : Math.max(socketR + 0.006, rightM - 0.011));
      if (side > 0 && rightM < socketR + 0.012) continue;
      screwAt(material, new THREE.Vector3(screwX, boxTopY + t, zAt(station)), new THREE.Vector3(0, 1, 0));
    }
  };
  // 柱：箱の上の受けから、見切りの下の筒の中まで。
  const boxRearStation = column.toStation;
  frame.posts.forEach(([x, station], index) => {
    const bottom = shoeTopY(column.topY);
    frameBatch.addAt(frameStainless, new THREE.CylinderGeometry(postR, postR, postTopY - bottom, 14), { x, y: (postTopY + bottom) / 2, z: frameZ });
    const isEnd = index === frame.posts.length - 1;
    topSocketAt(x, station, new THREE.Vector3(0, 1, 0), [x - 1, isEnd ? trimRightX : x + 1]);
    // 右の柱の受けは箱の右後ろの角で、灰〜銀（fittings.source）。
    const half = shoe.plateWidthM / 2;
    shoeAt(isEnd ? frameBox : capBrass, x, station, column.topY, column.fromStation, boxRearStation, half, Math.min(half, column.xTo - x));
  });
  // (1) T 字：柱を抱く筒と、横棒を受ける枝。横棒は柱の面から面まで。
  const tee = fit.tee;
  frame.bars.forEach((y) => {
    frameBatch.addAt(frameStainless, new THREE.CylinderGeometry(barR, barR, rightX - leftX - postR * 2, 12), { x: (leftX + rightX) / 2, y, z: frameZ }, new THREE.Euler(0, 0, Math.PI / 2));
    ([[leftX, 1], [rightX, -1]] as const).forEach(([x, inward]) => {
      frameBatch.addAt(capBrass, socketGeometry(socketR, tee.sleeveLengthM), { x, y: y - tee.sleeveLengthM / 2, z: frameZ });
      const branchLength = tee.branchReachM - postR;
      const branch = socketGeometry(tee.branchOuterDiameterM / 2, branchLength, barR);
      frameBatch.addAt(capBrass, branch, { x: x + inward * postR, y, z: frameZ }, new THREE.Euler(0, 0, -inward * Math.PI / 2));
    });
  });
  // 吊った板（灰の浅い箱）。柱の前の側にあり、(4) 柱を巻く帯と耳で留まる。
  const boardDepth = 0.07;
  const boardRearZ = frameZ - 0.015;
  const boardEdgeGap = socketR - 0.001;
  frameBatch.addAt(frameBox, new RoundedBoxGeometry(rightX - leftX - boardEdgeGap * 2, frame.boxTopY - frame.boxBottomY, boardDepth, 2, 0.01), {
    x: (leftX + rightX) / 2,
    y: (frame.boxTopY + frame.boxBottomY) / 2,
    z: boardRearZ - boardDepth / 2,
  });
  const clamp = fit.boardClamp;
  [frame.boxTopY - clamp.fromBoardEdgeM, frame.boxBottomY + clamp.fromBoardEdgeM].forEach((y) => {
    ([[leftX, 1], [rightX, -1]] as const).forEach(([x, inward]) => {
      frameBatch.addAt(frameBox, socketGeometry(socketR, clamp.heightM), { x, y: y - clamp.heightM / 2, z: frameZ });
      const tabX = x + inward * (boardEdgeGap + clamp.tabWidthM / 2);
      const tabZ = boardRearZ + clamp.tabThicknessM / 2;
      frameBatch.addAt(frameBox, new THREE.BoxGeometry(clamp.tabWidthM, clamp.heightM, clamp.tabThicknessM), { x: tabX, y, z: tabZ });
      for (const dy of [-1, 1]) screwAt(frameBox, new THREE.Vector3(tabX, y + dy * clamp.heightM * 0.28, boardRearZ + clamp.tabThicknessM), new THREE.Vector3(0, 0, 1));
    });
  });
  // 戸の脇の握り棒（仕切の枠とは別の部品。作者が撮った保存車の写真7の左）。
  const poleStation = frame.doorPole[1];
  const polePath = new THREE.CurvePath<THREE.Vector3>();
  // 戸の脇の低い箱（doorSideBox、2026-11-07 のスキャン）。握り棒はこの箱の上に真鍮の受けで立つ。
  const sideBox = frame.doorSideBox;
  {
    const r = sideBox.cornerRadiusM;
    const arc = [0, 1, 2, 3, 4].map((k) => {
      const a = (Math.PI / 2) * (k / 4);
      return [sideBox.innerX - r + r * Math.cos(a), sideBox.topY - r + r * Math.sin(a)] as SectionPoint;
    });
    // 上の角の丸みは面をなめらかにつなぎ、上の面と丸い肩を明るくする（座席の端の箱と同じ見せ方）。
    frameBatch.add(frameBox, shadeByFacing(sweepSection([sideBox.fromStation, sideBox.toStation], tipZ, (station) => {
      const wall = (y: number) => -(linerHalfWidthAt(station, y) - 0.004);
      const heights = [1, 0.75, 0.5, 0.25, 0].map((t) => floorY + (sideBox.topY - floorY) * t);
      return [[sideBox.innerX, floorY], ...arc, ...heights.map((y) => [wall(y), y] as SectionPoint)];
    }, 36), layout.reliefShading.topLight));
    shoeAt(capBrass, poleX, poleStation, sideBox.topY, sideBox.fromStation, sideBox.toStation, shoe.plateWidthM / 2, shoe.plateWidthM / 2);
  }
  const p0 = new THREE.Vector3(poleX, shoeTopY(sideBox.topY), zAt(poleStation));
  // 上は丸く曲げず、一か所で折れてまっすぐ斜めに金具へ（doorPoleBend、作者「not R」）。
  const knee = new THREE.Vector3(poleX, poleBend.fromY, zAt(poleStation));
  const p2 = new THREE.Vector3(poleTopX, postTopY, zAt(poleStation));
  const slant = p2.clone().sub(knee).normalize();
  const p1 = knee.clone().add(new THREE.Vector3(0, -poleBend.radiusM, 0));
  const p1b = knee.clone().addScaledVector(slant, poleBend.radiusM);
  polePath.add(new THREE.LineCurve3(p0, p1));
  polePath.add(new THREE.QuadraticBezierCurve3(p1, knee, p1b));
  polePath.add(new THREE.LineCurve3(p1b, p2));
  frameBatch.add(frameStainless, new THREE.TubeGeometry(polePath, 64, postR, 14, false));
  // (5) 継ぎの筒（めっき）：折れのすぐ下で、下のまっすぐな管と上の曲げた管をつなぐ。
  const sleeve = fit.poleSleeve;
  frameBatch.addAt(frameStainless, socketGeometry(sleeve.outerDiameterM / 2, sleeve.toY - sleeve.fromY), { x: poleX, y: sleeve.fromY, z: zAt(poleStation) });
  topSocketAt(poleTopX, poleStation, slant, [trimLeftX, poleTopX + 1]);

  const front = new THREE.Group();
  front.name = "deha200-interior-first-body";
  interiorBuild(front);
  frameBatch.build(front, "cab-partition", () => "cab-partition-frame");
  windowFrameBatch.build(front, "cab-window-frame", () => "front-window-frame");

  // 動く把手。主幹制御器は前向きが断、上から見て時計回り。ブレーキ弁は左の手前
  // （8時ごろ）が緩め、上から見て反時計回りに右の真横まで回すとブレーキ。
  const master = new THREE.Group();
  master.name = "cab-master-controller-handle";
  master.position.set(masterAt.x, capTop + 0.008, masterAt.z);
  // 把手は真鍮の鋳物（作者が撮った保存車の写真1の拡大、handleShape）：蓋の上のつば、太い円柱の軸、その上に
  // 腕と一体の上が平らな目玉。腕は目玉の横から出て、前へ反りながら太さがゆるやかに細く
  // なり、先の座から黒い首と丸い握り玉が立つ。寸法は写真を窓と蓋で合わせたカメラで読んだ。
  const reach = masterController.handleReachM;
  const rise = masterController.handleRiseM;
  const shape = masterController.handleShape;
  // 根元：太い円柱の上に目玉。目玉は腕と一つの面で、腕の掃引を軸の後ろへ目玉の半径だけ
  // 延ばし、そこでは幅を円にする（平面で半円＋腕、上面は一続き、縁の丸みは断面の超楕円）。
  // 回転体は円柱と、目玉の上の真ん中の軸の端の丸い板（中は掃引に隠れる）。
  const rootProfile = [
    [0, 0], [shape.collarR, 0], [shape.collarR, 0.004], [shape.collarR - 0.003, 0.007], [shape.shaftR, 0.008],
    [shape.shaftR, shape.eyeBottomM], [shape.eyeR, shape.eyeBottomM + 0.004], [shape.eyeR, shape.eyeBottomM + 0.008],
    [shape.pinCapR + 0.0008, shape.eyeTopM - 0.004], [shape.pinCapR + 0.0008, shape.eyeTopM], [shape.pinCapR, shape.eyeTopM + 0.0008], [0, shape.eyeTopM + 0.0008],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const armPath = shape.armPath as Array<[number, number]>;
  const armCurve = new THREE.CatmullRomCurve3([[armPath[0][0], -shape.eyeR] as [number, number], ...armPath].map(([height, out]) => new THREE.Vector3(0, height, -out)));
  const [armEndHeight] = armPath[armPath.length - 1];
  const [widthRoot, widthTip] = shape.armWidthM;
  const [thickRoot, thickTip] = shape.armThickM;
  const [powerRoot, powerTip] = shape.armSectionPower;
  const axisAt = shape.eyeR / armCurve.getLength();
  const masterArm = new THREE.Mesh(mergeGeometries([
    taperedSweep(armCurve, (t) => {
      const out = -armCurve.getPointAt(t).z;
      if (out < 0) return [Math.sqrt(Math.max(0, shape.eyeR ** 2 - out ** 2)), thickRoot / 2, powerRoot];
      // 目玉の上は目玉の直径のまま（両側が目玉の円に接する）、そこから先へゆるやかに細る。
      const taper = THREE.MathUtils.smoothstep((t - axisAt) / (1 - axisAt), 0.08, 0.8);
      return [(widthRoot + (widthTip - widthRoot) * taper) / 2, (thickRoot + (thickTip - thickRoot) * taper) / 2, powerRoot + (powerTip - powerRoot) * taper];
    }, 64, 28),
    withoutUv(new THREE.LatheGeometry(rootProfile, 40)),
  ]), brass);
  // 黒い握り：腕の先に入る首、小さいふくらみ、くびれ、玉。玉の中心が原点。
  const neckBottom = armEndHeight - 0.004 - rise;
  const c = shape.knobHalfHeightM;
  const R = shape.knobR;
  const bulbBottom = -c - shape.bulbHeightM;
  const knobProfile = [
    [0, neckBottom], [shape.neckR, neckBottom], [shape.neckR, bulbBottom],
    ...Array.from({ length: 7 }, (_, i) => {
      // ふくらみ：下の端から上のくびれまで、半周の正弦でふくらむ。
      const t = (i + 1) / 8;
      const base = shape.neckR + (shape.waistR - shape.neckR) * t;
      return [base + (shape.bulbR - (shape.neckR + shape.waistR) / 2) * Math.sin(Math.PI * t), bulbBottom + shape.bulbHeightM * t];
    }),
    ...Array.from({ length: 15 }, (_, i) => {
      const a = -Math.PI / 2 + ((i + 1) / 16) * Math.PI;
      return [a < 0 ? Math.max(shape.waistR, R * Math.cos(a)) : R * Math.cos(a), c * Math.sin(a)];
    }),
    [0, c],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const masterKnob = new THREE.Mesh(withoutUv(new THREE.LatheGeometry(knobProfile, 32)), bakelite);
  masterKnob.name = "cab-master-knob";
  masterKnob.position.set(0, rise, -reach);
  master.add(masterArm, masterKnob);
  const brake = new THREE.Group();
  brake.name = "cab-brake-valve-handle";
  brake.position.set(brakeAt.x, handleY, brakeAt.z);
  const armLength = cab.brakeValve.armLengthM;
  // 把手（作者が撮った保存車の写真1）：弁の軸に差し込む鋳物の台（ボス）から、先へ細くなる平たい腕が
  // 出て、先に木の握り。腕は台の真ん中の高さ。子の順は腕（台を含む）・握り（testが握りを見る）。
  const bossR = cab.brakeValve.head.bossR;
  const gripLength = 0.065;
  const armShape = new THREE.Shape();
  armShape.moveTo(-bossR * 0.6, -0.014);
  armShape.lineTo(-(armLength - gripLength + 0.005), -0.009);
  armShape.lineTo(-(armLength - gripLength + 0.005), 0.009);
  armShape.lineTo(-bossR * 0.6, 0.014);
  armShape.lineTo(-bossR * 0.6, -0.014);
  const armGeometry = new THREE.ExtrudeGeometry(armShape, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 });
  armGeometry.rotateX(Math.PI / 2);
  armGeometry.translate(0, 0.004, 0);

  // 木の握り：根元の口金から膨らんで、先は丸い。
  const gripProfile = [[0, 0], [0.011, 0], [0.012, 0.006], [0.017, 0.02], [0.019, 0.04], [0.018, 0.054], [0.013, 0.062], [0, gripLength]].map(([r, y]) => new THREE.Vector2(r, y));
  const brakeGrip = new THREE.Mesh(new THREE.LatheGeometry(gripProfile, 16), wood);
  brakeGrip.rotation.z = Math.PI / 2;
  brakeGrip.position.set(-(armLength - gripLength), 0, 0);
  // 腕と台と、腕の反対側の耳を1つのgeometryに（draw callを増やさない）。
  // ボスはふくらんだ鋳物、腕の反対側に耳とボルト。
  const bossH = cab.brakeValve.head.bossHeightM;
  const bossProfile = [[0, -bossH / 2], [bossR * 0.82, -bossH / 2], [bossR, -bossH * 0.25], [bossR, bossH * 0.2], [bossR * 0.86, bossH / 2], [0, bossH / 2]].map(([r, y]) => new THREE.Vector2(r, y));
  const lugGeometry = withoutUv(new RoundedBoxGeometry(0.024, 0.026, 0.03, 2, 0.005)).translate(bossR + 0.007, -0.002, 0);
  const lugBolt = withoutUv(new THREE.CylinderGeometry(0.0055, 0.0055, 0.008, 6)).translate(bossR + 0.01, 0.014, 0);
  const brakeArm = new THREE.Mesh(mergeGeometries([withoutUv(armGeometry), withoutUv(new THREE.LatheGeometry(bossProfile, 28)), lugGeometry, lugBolt]), brakeCast);
  brake.add(brakeArm, brakeGrip);
  [master, brake].forEach((handle) => handle.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = false;
      object.receiveShadow = false;
      object.userData.partClass = "vehicle-interior";
    }
  }));
  front.add(master, brake, gaugeNeedles.object);

  // 第2車体＝第1車体を連接中心まわりに180°回したもの。geometryとmaterialは共有。
  const rear = front.clone(true);
  rear.name = "deha200-interior-second-body";
  rear.rotation.y = Math.PI;
  overheadFront.build(front, "cab-overhead", () => "vehicle-interior");
  overheadRear.build(rear, "cab-overhead", () => "vehicle-interior");
  front.userData.bodyAssembly = "front";
  rear.userData.bodyAssembly = "rear";
  const rearMaster = rear.getObjectByName(master.name);
  const rearBrake = rear.getObjectByName(brake.name);
  if (!rearMaster || !rearBrake) throw new Error("deha200Interior: 第2車体の把手が見つからない");

  // 両開き戸の上の「出口」の札（exitSigns、作者が撮った保存車の写真 DSC02346 ほか）。第2車体は第1車体の複製だが、
  // 札は保存車で見えた戸の上だけに置くので、複製のあとで車体ごとに足す。
  {
    const signMaterial = createExitSignMaterial();
    for (const [body, group] of [["front", front], ["rear", rear]] as const) {
      const geometries = exitSignPlacements(body).map((sign) => exitSignGeometry(sign, tipZ));
      if (geometries.length === 0) continue;
      const mesh = new THREE.Mesh(mergeGeometries(geometries, false), signMaterial);
      // 写真は届いてから材質に付くので、それまでの材質を見て uv を捨てさせない（trainSlim.ts）。
      mesh.geometry.userData[KEEPS_VERTEX_ORDER] = true;
      mesh.name = EXIT_SIGN_MESH_NAME;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.partClass = "vehicle-interior";
      mesh.userData.materialId = signMaterial.name;
      group.add(mesh);
    }
  }

  // 連接部の床の中央の板（gangwayCenterPlateGeometries）。車体の組には入れない。
  const articulationFloor = new THREE.Group();
  articulationFloor.name = "deha200-articulation-floor-plate";
  {
    const plate = gangwayCenterPlateGeometries();
    const plateBatch = new MaterialBatch();
    plateBatch.add(floor, plate.deck);
    plate.steel.forEach((geometry) => plateBatch.add(cabGrey, geometry));
    plateBatch.build(articulationFloor, "articulation-floor-plate", () => "vehicle-articulation-floor");
  }

  const reverserRig = (body: THREE.Group): ReverserKeyRig => {
    const mesh = body.getObjectByName(`vehicle-interior-${brass.name}`);
    if (!(mesh instanceof THREE.Mesh)) throw new Error("deha200Interior: 真鍮の部品が見つからない");
    return { mesh, ...reverserKey, axis: reverserAt, shapes: reverserShapes };
  };
  const reverserShapes: ReverserKeyRig["shapes"] = { front: (front.getObjectByName(`vehicle-interior-${brass.name}`) as THREE.Mesh).geometry, back: null };
  // 鍵の頂点を番号で指すので、並びを変えさせない（trainSlim.ts）。「後」の形は、走っている間に「前」を写して作るので、
  // 配列も捨てさせない（gpuOnlyGeometry.ts）。
  reverserShapes.front.userData[KEEPS_VERTEX_ORDER] = true;
  keepArrays(reverserShapes.front, "all");

  return {
    front,
    rear,
    articulationFloor,
    cabControls: { front: { master, brake, reverser: reverserRig(front) }, rear: { master: rearMaster, brake: rearBrake, reverser: reverserRig(rear) } },
    cabGauges: gaugeNeedles,
  };
}
