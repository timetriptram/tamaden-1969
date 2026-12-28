// 2025年版の、道玄坂上の交差点からマークシティの5階（バスターミナル）へ上る坂。
//
// OSM には中心線（way 59075778 と、その先の1車線の2本）だけがあり、高さは無い。PLATEAU の
// DEM は地面の高さなので、柱と壁で持ち上げた坂の床は入っていない。そのまま地面へ貼ると、
// 交差点の 32.0 m からマークシティの側の 30.0 m へゆるく下る坂になっていた（作者 2026-11-04、
// 今の現地の見え方と違う、と気づいた）。
//
// 高さは2つの出所から決めた。
// 1. 写真（Wikimedia Commons、撮影 ウィ貴公子、2024-10-19、CC BY-SA 4.0、
//    「道玄坂 2024年10月19日の渋谷 202410191219 IMG 4269」）。
//    焦点距離 4.2 mm（35 mm 換算 26 mm、約3,030画素）。交差点の人の身長と足元からカメラの高さ約1.5 m、
//    坂の下の車（高さ1.73 m）から距離約29 m、坂の幅約6 m が同じなら坂の上の端は約83 m 先で、
//    目の高さより約5.8 m 上。坂の上は交差点の路面から約7.2 m 上、坂の長さは車から約54 m。
// 2. Wikipedia「渋谷マークシティ」：道玄坂上がウエストの4階の高さ、バスターミナルは5階。
//    PLATEAU の駅の棟の地盤 15.6 m から1階を約6 m とすると、4階が約33 m、5階が約39.6 m。
// 両方が約39.7 m を指すので、坂の上の床をそこに置く（作者 2026-11-04 に a を選んだ）。
// 坂の上の位置は写真の距離からで、±8 m ほどの幅がある。
import * as THREE from "three";
import { setPlanarUv } from "../routeFrame";
import { ROAD_PAINT_LIFT_M } from "../roadPaintDrape";
import { buildDeckGirderGeometry, buildRoadGeometries, makeDeckHeightSampler, type DerivedDeckRoad } from "../corridorFabric";

/** 坂の本線（交差点の中心から5階の入口まで）。OSM way 59075778 を交差点の側から並べたもの。 */
export const MARK_CITY_WEST_RAMP_POLYLINE: ReadonlyArray<readonly [number, number]> = [
  [-356.66, 138.02], [-340.42, 132.97], [-305.43, 127.12], [-289.46, 124.2], [-282.68, 122.64], [-274.01, 119.28],
];
/** 5階の入口へ分かれる1車線の2本（OSM way 1431064933・1431064934）。坂の上と同じ高さで水平。 */
export const MARK_CITY_WEST_RAMP_BRANCHES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[-274.01, 119.28], [-259.71, 113.36]],
  [[-274.01, 119.28], [-267.79, 112.09], [-259.41, 102.45]],
];
/** 地面に貼らずにこちらで描く OSM の道（id の頭）。 */
export const MARK_CITY_WEST_RAMP_OSM_PREFIXES = ["road-w59075778-", "road-w1431064933-", "road-w1431064934-"] as const;

export const MARK_CITY_WEST_RAMP = Object.freeze({
  /** 坂の幅 [m]。写真の坂の下で約6 m、OSM の2車線から6.5 m。 */
  widthM: 6.5,
  branchWidthM: 3.25,
  /**
   * 坂の上りはじめ [m]（本線の上で交差点の中心から）。基準は坂の右の壁の外に立つ円筒の棟
   * （PLATEAU `b-5dea43ec`、直径約4.4 m、坂の線の上で中心から約28.5 m）。写真では、横断歩道を
   * 渡った先の平らな敷石の上、円筒のすぐ手前に車がいて、坂はその後ろ、円筒の前から上り始める
   * （作者 2026-11-05「丸い建物をデータムとすると」）。PLATEAU の LOD3 の交差点の路面は約23 m まで
   * で、そこから円筒の前までは平らな敷石の乗り入れ。
   * 写真の並びは、交差点 → 横断歩道 → 白線 → 敷石の平らな乗り入れ（車が1台止まる長さ）→ 上り
   * （作者 2026-11-05「横断歩道を過ぎてから坂が始まる」「登りはじめはおくでは？写真をみよ」）。横断歩道の
   * 奥の縁（中心から19 m）から、白線と乗り入れ（約2 m）、車1台（約4.6 m）、その後ろで上る。以前は25.5 m
   * から上らせていて、手前に見えた。
   */
  footAlongM: 28,
  /**
   * 壁を立て始める所 [m]。写真では乗り入れの始まりから壁が立つが、25.5 m より手前に壁を立てると
   * 坂の入口の左の角が下り線の車体（幅2.3 m）の右側にかかる（route 約411〜413 m）ので、そこから。
   */
  wallStartAlongM: 25.5,
  /** 床を描き始める所 [m]。PLATEAU の LOD3 の交差点の路面が終わる所。ここから壁の立つ所までは壁の無い平らな床。 */
  startAlongM: 23,
  /** 坂の上りきり [m]。写真で、坂の下の車（円筒の手前）から約54 m 先。 */
  topAlongM: 80,
  /** 坂の上の床の高さ [m]（標高）。上の注の1と2から。 */
  topElevationM: 39.7,
  /**
   * 上りはじめの先と上りきりの手前の縦の曲線の長さ [m]（宣言値）。急な車路の両端には緩い勾配の
   * 区間を入れて、車の腹や鼻先がつかえないようにするのがふつうで、写真でも上りきりは丸まって見える。
   * 上りはじめの曲がりは写真の解像度では読めない。長くすると間の勾配が急になり、4 m で約16.8%。
   */
  verticalCurveM: 4,
  /** 床の厚さと壁の天端 [m]。壁は地面まで下ろす（写真では、両側とも地面からのコンクリートの壁）。天端は床から1.1 m（宣言値）。 */
  girder: { depthM: 0.6, wallTopM: 1.1 },
  /** 中心線に沿って床の高さを置く間隔 [m]。 */
  stepM: 2,
});

/**
 * 坂の入口の横断歩道。位置は OSM の歩道（way 355254044）が坂を横切る点（ノード 2253579008、
 * 交差点の中心から坂の線の上で17.0 m）を中心にする。写真でも、坂の入口の手前に横断歩道がある。
 * 寸法は道路標示の横断歩道（標識令 別表第6、201）：白線の幅0.45 m、間隔0.45 m、横断歩道の幅4 m。
 * 渡る長さは、坂の入口の車道の幅（OSM way 59075778 の交差点側、PLATEAU の路面で測った7.63 m）。
 * PLATEAU の LOD3 には道路標示が無いので、ここで描く。
 */
export const MARK_CITY_WEST_CROSSWALK = Object.freeze({
  centreAlongM: 17.0,
  widthAlongM: 4,
  spanM: 7.63,
  stripeM: 0.45,
  gapM: 0.45,
});

/** 坂の入口のあたりの、路面の高さを引く範囲（世界座標の矩形）。 */
export function markCityWestRampSurfaceBounds() {
  const points = [MARK_CITY_WEST_CROSSWALK.centreAlongM - 4, MARK_CITY_WEST_RAMP.startAlongM + 1]
    .map((s) => pointAlong(MARK_CITY_WEST_RAMP_POLYLINE, s));
  const pad = 6;
  return {
    minX: Math.min(...points.map((p) => p[0])) - pad, maxX: Math.max(...points.map((p) => p[0])) + pad,
    minZ: Math.min(...points.map((p) => p[1])) - pad, maxZ: Math.max(...points.map((p) => p[1])) + pad,
  };
}

/**
 * 坂の本線の、中心線に沿った距離 `s`（交差点の中心から）での床の高さ。
 * `footElevationM` は上りはじめの路面の高さ（地形から測って渡す）。
 * 上りはじめから `verticalCurveM` と、上りきりの手前 `verticalCurveM` を放物線の縦曲線にし、
 * そのあいだを一定の勾配でつなぐ。上りはじめより手前は上りはじめの高さ、上りきりより先は上りきりの高さ。
 */
export function markCityWestRampElevationAt(s: number, footElevationM: number) {
  const { footAlongM, topAlongM, topElevationM, verticalCurveM: vc } = MARK_CITY_WEST_RAMP;
  // 勾配の区間の勾配。縦曲線の分だけ短い区間で、同じ高さを上る。
  const grade = (topElevationM - footElevationM) / (topAlongM - footAlongM - vc);
  if (s <= footAlongM) return footElevationM;
  if (s >= topAlongM) return topElevationM;
  if (s < footAlongM + vc) return footElevationM + (grade * (s - footAlongM) ** 2) / (2 * vc);
  if (s > topAlongM - vc) return topElevationM - (grade * (topAlongM - s) ** 2) / (2 * vc);
  return footElevationM + grade * (vc / 2) + grade * (s - footAlongM - vc);
}

/** 折れ線の始点から `s` [m] の点。 */
export function pointAlong(polyline: ReadonlyArray<readonly [number, number]>, s: number): [number, number] {
  let rest = s;
  for (let i = 0; i + 1 < polyline.length; i += 1) {
    const [ax, az] = polyline[i];
    const [bx, bz] = polyline[i + 1];
    const length = Math.hypot(bx - ax, bz - az);
    if (rest <= length) return [ax + ((bx - ax) * rest) / length, az + ((bz - az) * rest) / length];
    rest -= length;
  }
  const last = polyline[polyline.length - 1];
  return [last[0], last[1]];
}

/** 折れ線を `stepM` おきに分けた点と、それぞれの点の、始点からの距離。 */
export function densifyPolyline(polyline: ReadonlyArray<readonly [number, number]>, stepM: number) {
  const points: Array<[number, number]> = [];
  const along: number[] = [];
  let s = 0;
  for (let i = 0; i + 1 < polyline.length; i += 1) {
    const [ax, az] = polyline[i];
    const [bx, bz] = polyline[i + 1];
    const length = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(length / stepM));
    for (let k = 0; k < n; k += 1) {
      points.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
      along.push(s + (length * k) / n);
    }
    s += length;
  }
  points.push([polyline[polyline.length - 1][0], polyline[polyline.length - 1][1]]);
  along.push(s);
  return { points, along };
}

export interface MarkCityWestRampMaterials {
  deck: THREE.Material;
  wall: THREE.Material;
  marking: THREE.Material;
}

/**
 * 坂を描く。床は高架の桁と同じ作り方（`buildRoadGeometries`）、側壁は地面（`heightAt`）まで下ろす。
 * 上りはじめの高さは、そこの地形から測る（交差点の路面とつながるように）。
 */
export function buildMarkCityWestRamp(
  heightAt: (x: number, z: number) => number | null,
  materials: MarkCityWestRampMaterials,
  surfaceAt: (x: number, z: number) => number | null = () => null,
) {
  const ramp = MARK_CITY_WEST_RAMP;
  const dense = densifyPolyline(MARK_CITY_WEST_RAMP_POLYLINE, ramp.stepM);
  // 交差点の路面（LOD3）の上には描かない。その縁（startAlongM）から先だけ。
  const startPoint = pointAlong(MARK_CITY_WEST_RAMP_POLYLINE, ramp.startAlongM);
  const keep = dense.along.map((s, i) => [s, i] as const).filter(([s]) => s > ramp.startAlongM);
  const points: Array<[number, number]> = [startPoint, ...keep.map(([, i]) => dense.points[i])];
  const along = [ramp.startAlongM, ...keep.map(([s]) => s)];
  // 上りはじめの高さは、交差点の実測の路面（LOD3）の縁に合わせる。地形（10 m 格子）は
  // ここで路面より約0.4 m 低く、坂の入口が段になって下がっていた。
  const foot = surfaceAt(startPoint[0], startPoint[1]) ?? heightAt(startPoint[0], startPoint[1]);
  if (foot === null) return [];
  const main: DerivedDeckRoad & { lanes: number } = {
    id: "mark-city-west-ramp",
    polyline: points,
    widthM: ramp.widthM,
    lanes: 2,
    deckProfileM: along.map((s) => markCityWestRampElevationAt(s, foot)),
    deckBasis: { girder: ramp.girder },
  };
  const branches: Array<DerivedDeckRoad & { lanes: number }> = MARK_CITY_WEST_RAMP_BRANCHES.map((line, index) => {
    const dense = densifyPolyline(line, ramp.stepM);
    return {
      id: `mark-city-west-ramp-branch-${index}`,
      polyline: dense.points,
      widthM: ramp.branchWidthM,
      lanes: 1,
      deckProfileM: dense.points.map(() => ramp.topElevationM),
      deckBasis: { girder: ramp.girder },
    };
  });
  const userData = { partClass: "modern-ramp-derived", basis: "photo-and-floor-level", source: "sites/markCityWestRamp2025.ts" };
  const meshes: THREE.Mesh[] = [];
  for (const deck of [main, ...branches]) {
    const deckHeightAt = makeDeckHeightSampler(deck.polyline, deck.deckProfileM!);
    for (const [level, geometry] of buildRoadGeometries([deck] as never, deckHeightAt, 0.02)) {
      // 街路と同じく、平面に投影した uv（アスファルトの模様の向きと大きさが道とそろう）。
      const mesh = new THREE.Mesh(setPlanarUv(geometry), materials.deck);
      mesh.name = `modern-ramp-${deck.id}-${level}`;
      mesh.receiveShadow = true;
      mesh.userData = { ...userData };
      meshes.push(mesh);
    }
    // 本線の壁は wallStartAlongM から（それより手前は壁の無い平らな床）。
    const walled = deck === main ? trimFromAlong(main, along, ramp.wallStartAlongM) : deck;
    const girder = buildDeckGirderGeometry(walled, deckHeightAt, heightAt, { mergeBarriers: true });
    if (girder?.walls) {
      girder.underside?.dispose();
      const walls = new THREE.Mesh(withBackFaces(girder.walls), materials.wall);
      walls.name = `modern-ramp-${deck.id}-walls`;
      walls.castShadow = true;
      walls.receiveShadow = true;
      walls.userData = { ...userData };
      meshes.push(walls);
    }
    // 路面標示は描かない。写真の坂には白い中央線が無く、敷石の暗い目地の線が通っているだけ
    // （作者 2026-11-05）。以前は首都高の標準の破線を描いていた。
  }
  const crosswalk = buildCrosswalk(surfaceAt);
  if (crosswalk) {
    const mesh = new THREE.Mesh(crosswalk, materials.marking);
    mesh.name = "modern-ramp-mark-city-west-crosswalk";
    mesh.receiveShadow = true;
    mesh.userData = { ...userData, markingBasis: "OSM の横断の位置と標識令 別表第6 の寸法" };
    meshes.push(mesh);
  }
  return meshes;
}

/** 横断歩道の白線（路面の高さに沿わせた四角の並び）。車道の路面が引けない所は描かない。 */
function buildCrosswalk(surfaceAt: (x: number, z: number) => number | null) {
  const c = MARK_CITY_WEST_CROSSWALK;
  const centre = pointAlong(MARK_CITY_WEST_RAMP_POLYLINE, c.centreAlongM);
  const ahead = pointAlong(MARK_CITY_WEST_RAMP_POLYLINE, c.centreAlongM + 1);
  const length = Math.hypot(ahead[0] - centre[0], ahead[1] - centre[1]);
  const tx = (ahead[0] - centre[0]) / length;
  const tz = (ahead[1] - centre[1]) / length;
  const ox = -tz;
  const oz = tx;
  const pitch = c.stripeM + c.gapM;
  const count = Math.floor((c.spanM + c.gapM) / pitch);
  const first = -((count * pitch - c.gapM) / 2);
  const positions: number[] = [];
  const at = (along: number, across: number) => {
    const x = centre[0] + tx * along + ox * across;
    const z = centre[1] + tz * along + oz * across;
    const y = surfaceAt(x, z);
    return y === null ? null : [x, y + ROAD_PAINT_LIFT_M, z];
  };
  for (let k = 0; k < count; k += 1) {
    const a0 = first + k * pitch;
    const a1 = a0 + c.stripeM;
    // 白線は進む向きに長い（横断歩道の幅の向き）。前後は1 m ずつに分けて路面の傾きに沿わせる。
    const steps = Math.ceil(c.widthAlongM);
    for (let i = 0; i < steps; i += 1) {
      const s0 = -c.widthAlongM / 2 + (c.widthAlongM * i) / steps;
      const s1 = -c.widthAlongM / 2 + (c.widthAlongM * (i + 1)) / steps;
      const p = [at(s0, a0), at(s0, a1), at(s1, a1), at(s1, a0)];
      // 実測の車道の外（歩道・縁石）へはみ出す所は描かない。
      if (p.some((v) => v === null)) continue;
      const [p0, p1, p2, p3] = p as number[][];
      positions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  // 上を向くように（三角形の向きが下なら裏返す）。
  const normal = geometry.getAttribute("normal");
  if (normal.getY(0) < 0) {
    for (let t = 0; t < positions.length; t += 9) {
      for (let k = 0; k < 3; k += 1) [positions[t + 3 + k], positions[t + 6 + k]] = [positions[t + 6 + k], positions[t + 3 + k]];
    }
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * 壁を両面の三角形にする。材質を DoubleSide にすると、裏から見た面は法線が外を向いたまま
 * 暗く塗られた（坂の内側から見た壁が真っ黒だった）。裏向きの三角形を、逆の法線で足す。
 */
function withBackFaces(geometry: THREE.BufferGeometry) {
  const source = geometry.getAttribute("position");
  const count = source.count;
  const positions = new Float32Array(count * 2 * 3);
  for (let i = 0; i < count; i += 1) {
    positions.set([source.getX(i), source.getY(i), source.getZ(i)], i * 3);
  }
  for (let t = 0; t < count; t += 3) {
    for (const [k, from] of [[0, t], [1, t + 2], [2, t + 1]] as const) {
      positions.set([source.getX(from), source.getY(from), source.getZ(from)], (count + t + k) * 3);
    }
  }
  const doubled = new THREE.BufferGeometry();
  doubled.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  doubled.computeVertexNormals();
  doubled.computeBoundingSphere();
  geometry.dispose();
  return doubled;
}

/** 本線の床の折れ線を、距離 `fromM` から先に切った写し（壁を立てる区間）。 */
function trimFromAlong<T extends DerivedDeckRoad>(deck: T, along: readonly number[], fromM: number): T {
  const first = along.findIndex((s) => s >= fromM);
  if (first <= 0) return deck;
  const t = (fromM - along[first - 1]) / (along[first] - along[first - 1]);
  const [ax, az] = deck.polyline[first - 1];
  const [bx, bz] = deck.polyline[first];
  const start: [number, number] = [ax + (bx - ax) * t, az + (bz - az) * t];
  const profile = deck.deckProfileM!;
  const y = profile[first - 1] + (profile[first] - profile[first - 1]) * t;
  return { ...deck, polyline: [start, ...deck.polyline.slice(first)], deckProfileM: [y, ...profile.slice(first)] };
}
