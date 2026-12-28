import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildPhotoTree } from "./plazaTrees.ts";
import { placeLocal, type PlacementLike } from "./worldPlacement.ts";

/**
 * 1969年の渋谷駅前のlandmark（2026-10-07、「渋谷らしい建物がほしい」）。
 *
 * 玉電ビル（`createTamadenTerminal`）は軌道が中を通るので専用の組み立てに
 * なっているが、駅前の他のlandmarkは外形の押し出しと屋上の特徴で描ける。
 * 形は `data/world/*.json` の資産が持ち、ここは組み立てるだけ。事実の出典は
 * 資産の `factsSourceId`（例：`REF-WRD-TOKYU-BUNKA-KAIKAN-FACTS`）。
 */
export interface FacadeGrid {
  from: [number, number];
  to: [number, number];
  columnsM: Array<[number, number]>;
  rowsM: Array<[number, number]>;
  /** 枠の全体の高さの範囲（地面から）。 */
  frameM: [number, number];
  /** 枠が枠の間の面より前に出る量。 */
  depthM: number;
  /** 枠の間の面：無地の壁の色。無ければガラス（窓）。 */
  panelColorHex?: number;
  /** 枠の間の上の2つの隅の丸み（横・縦）。`roundBelowM` より上の端が低い段だけ丸める。 */
  cornerRoundM?: [number, number];
  roundBelowM?: number;
  /** 縦の桟を並べた枠の間（列・段の番号と桟の間隔）。 */
  louvers?: Array<{ column: number; row: number; pitchM: number }>;
}

export interface DomedLandmarkAsset {
  id: string;
  name: string;
  form: "domed-block" | "banded-block";
  placement: PlacementLike;
  /** placementのlocal座標（+Zがheading方向）。 */
  footprint: Array<[number, number]>;
  heightM: number;
  storeys: number;
  floorHeightM: number;
  /** 下端の高さ（地面から）。持ち上がった渡り廊下など。無ければ0。 */
  baseM?: number;
  /**
   * 窓の帯の高さの範囲（地面から）。指定すれば階ごとの帯の代わりにこれだけを
   * 巻く。空の配列なら帯を巻かない（タイル張りに小窓の壁など）。
   */
  bandsM?: Array<[number, number]>;
  /**
   * 窓の帯に立てる縦の桟の間隔（外周に沿って）。ガラス張りの面（Sassy 0050の渡り廊下）
   * を、帯の色だけでなく桟の並ぶガラスとして読ませる。無ければ桟を立てない。
   */
  mullionPitchM?: number;
  /** 外壁の色。無ければ共通の壁の色。 */
  wallColorHex?: number;
  /**
   * 屋上の塔屋など、本体の上に載る箱（placementのlocal座標の外形と上端の高さ）。下端は `baseM`
   * （地面から。塔屋の上の看板の箱など）。無ければ本体の上端。
   */
  roofBlocks?: Array<{ footprint: Array<[number, number]>; baseM?: number; topM: number; colorHex?: number }>;
  /**
   * 本体の上端に載る寄棟の屋根（四角形の外形、placementのlocal座標）。棟は長い辺に平行で、
   * 短い辺の半分だけ両端から内へ入る（四方の流れの勾配が同じ）。外形が正方形なら方形になる。
   * 軒の高さは `baseM`（地面から）。無ければ本体の上端。
   */
  hipRoof?: { footprint: Array<[number, number]>; riseM: number; baseM?: number; colorHex?: number };
  /**
   * 本体の上端に載る切妻の屋根。棟は placement の local Z（道に直角）で、道に妻を向ける。`x`・`z` は
   * 壁の範囲、`riseM` は軒から棟までの高さ、`overhangM` は軒とけらばの出。
   */
  gableRoof?: { x: [number, number]; z: [number, number]; riseM: number; overhangM: number; colorHex: number };
  /**
   * 1つずつ開いた窓の列（東館のような、帯にならない窓）。外周の辺（`edges` は
   * footprint の辺の番号、無ければ全部）に沿って `pitchM` おきに、各階の窓台
   * `sillsM` の高さへ幅 `widthM`・高さ `heightM` の窓を置く。辺の両端から
   * `marginM` は空ける。
   */
  windowRows?: Array<{ sillsM: number[]; widthM: number; heightM: number; pitchM: number; edges?: number[]; marginM?: number }>;
  /**
   * 本体の脇や上に立つ別の塊（半円の階段塔、屋上の水槽など）。外形は placement の
   * local座標の多角形か、中心と半径の円。下端 `baseM` から上端 `topM` まで押し出す。
   * `bandsM` を持てば、その高さに窓の帯を巻く。
   */
  volumes?: Array<{
    footprint?: Array<[number, number]>;
    circle?: { at: [number, number]; radiusM: number };
    baseM: number;
    topM: number;
    colorHex?: number;
    bandsM?: Array<[number, number]>;
  }>;
  /**
   * 柱と床の枠で区切られた面（枠の間は奥まった窓か無地の壁）。`from`→`to`（placement の local
   * 座標）の線に沿った面で、`columnsM` は `from` からの距離の範囲、`rowsM` は地面からの高さの範囲。
   * その組み合わせが1つの枠の間になる。`from`→`to` は外から見て左から右。
   */
  facadeGrids?: FacadeGrid[];
  /**
   * 壁の面に付く板（不ぞろいに並ぶ小窓、窓の帯、縁、庇、ダクトなど、写真で1つずつ位置を読んだ物）。
   * `from`→`to`（placement の local 座標、外から見て左から右）の線に沿い、高さ `yM`（地面から）の
   * 範囲を、線から外へ `outM` だけ出す。色が無ければ窓のガラス。`bars` があれば、1枚の板の代わりに
   * 幅 `widthM` の縦の桟を約 `pitchM` おき（両端を含む等間隔）に立てる。
   */
  plates?: Array<{
    from: [number, number];
    to: [number, number];
    yM: [number, number];
    outM: number;
    colorHex?: number;
    bars?: { pitchM: number; widthM: number };
  }>;
  /** 斜めにも渡る鋼材（屋上の看板の支えなど）。`from`→`to` は [local x, 地面からの高さ, local z]、断面は `thicknessM` の正方形。 */
  struts?: Array<{ from: [number, number, number]; to: [number, number, number]; thicknessM: number; colorHex: number }>;
  /**
   * 敷地に立つ木（写真で葉の塊を1つずつ読んだ物）。`at` は placement の local座標、`yM` は塊の
   * 中心の地面からの高さ。
   */
  trees?: Array<{
    at: [number, number];
    trunkTopM: number;
    trunkDiameterM: number;
    clumps: Array<{ at: [number, number]; yM: number; widthM: number; heightM: number }>;
  }>;
  /** banded-block（屋上にドームの無い箱）では持たない。 */
  dome?: {
    centerLocal: [number, number];
    radiusM: number;
    drumRadiusM: number;
    /** 台座（円筒）の上端の高さ。ドームはここから立ち上がる。 */
    drumTopM: number;
    topM: number;
    /** 縦の筋で継いだ板の数（全周）。板の合わせ目が少し出る形にする。無ければ滑らかな球。 */
    ribs?: number;
  };
  /** 屋上の小さなドーム（天体観測室など）。`baseM` から `topM` まで立ち上がる半球。 */
  smallDomes?: Array<{ centerLocal: [number, number]; radiusM: number; baseM: number; topM: number; colorHex: number }>;
  /**
   * 外壁の外に立つ鉄骨の階段（踊り場の板・階ごとに向きの替わる段・手すり・四隅の柱）。
   * `from`→`to`（placement の local座標）は外壁に沿った線、`depthM` は壁から外への奥行、
   * `levelsM` は踊り場の高さ（地面から、低い順）、`topM` は柱の上端。
   */
  exteriorStairs?: Array<{ from: [number, number]; to: [number, number]; depthM: number; levelsM: number[]; topM: number; colorHex: number }>;
}

/**
 * 四角形の外形（順に巡る4点、y＝0）の上の寄棟の屋根。棟は長い辺に平行で、両端から短い辺の
 * 半分だけ内へ入り、高さ `riseM`。面は台形2つと三角形2つ。
 */
export function hipRoofRidge(corners: Array<{ x: number; z: number }>) {
  const len = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(b.x - a.x, b.z - a.z);
  // 長い辺が p0–p1・p2–p3 になるよう並べ替える。
  const p = len(corners[0], corners[1]) >= len(corners[1], corners[2]) ? corners : [corners[1], corners[2], corners[3], corners[0]];
  const mid = (a: { x: number; z: number }, b: { x: number; z: number }) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  const m03 = mid(p[0], p[3]);
  const m12 = mid(p[1], p[2]);
  const along = len(m03, m12);
  const short = (len(p[0], p[3]) + len(p[1], p[2])) / 2;
  const inset = Math.min(short / 2, along / 2);
  const ux = (m12.x - m03.x) / along;
  const uz = (m12.z - m03.z) / along;
  return {
    corners: p,
    r0: { x: m03.x + ux * inset, z: m03.z + uz * inset },
    r1: { x: m12.x - ux * inset, z: m12.z - uz * inset },
  };
}

export function hipRoofGeometry(corners: Array<{ x: number; z: number }>, riseM: number) {
  const { corners: p, r0, r1 } = hipRoofRidge(corners);
  const v = (q: { x: number; z: number }, y = 0) => [q.x, y, q.z];
  const tris = [
    [p[0], p[1], r1, 0], [p[0], r1, r0, 0],
    [p[1], p[2], r1, 1],
    [p[2], p[3], r0, 2], [p[2], r0, r1, 2],
    [p[3], p[0], r0, 3],
  ] as const;
  const positions: number[] = [];
  for (const [a, b, c] of tris) {
    const ya = a === r0 || a === r1 ? riseM : 0;
    const yb = b === r0 || b === r1 ? riseM : 0;
    const yc = c === r0 || c === r1 ? riseM : 0;
    positions.push(...v(a, ya), ...v(b, yb), ...v(c, yc));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  // 外形の巡る向きによらず、面が上を向くように。
  const normal = new THREE.Vector3();
  const pos = geometry.getAttribute("position");
  const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
  a.fromBufferAttribute(pos, 0); b.fromBufferAttribute(pos, 1); c.fromBufferAttribute(pos, 2);
  normal.subVectors(b, a).cross(c.clone().sub(a));
  if (normal.y < 0) {
    for (let i = 0; i < pos.count; i += 3) {
      const x = pos.getX(i + 1); const y = pos.getY(i + 1); const z = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x, y, z);
    }
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * `FacadeGrid` の枠と奥の面。x は面に沿った距離、y は地面からの高さ、z は外向き（外壁の面が 0）。
 */
export function facadeGridGeometries(grid: FacadeGrid, lengthM: number) {
  const [bottom, top] = grid.frameM;
  const outline = new THREE.Shape([[0, bottom], [lengthM, bottom], [lengthM, top], [0, top]].map(([x, y]) => new THREE.Vector2(x, y)));
  for (const [x0, x1] of grid.columnsM) {
    for (const [y0, y1] of grid.rowsM) {
      const hole = new THREE.Path();
      const [r, rise] = grid.cornerRoundM && y1 < (grid.roundBelowM ?? Infinity) ? grid.cornerRoundM : [0, 0];
      hole.moveTo(x0, y0);
      hole.lineTo(x0, y1 - rise);
      if (r) hole.quadraticCurveTo(x0, y1, x0 + r, y1);
      hole.lineTo(x1 - r, y1);
      if (r) hole.quadraticCurveTo(x1, y1, x1, y1 - rise);
      hole.lineTo(x1, y0);
      hole.closePath();
      outline.holes.push(hole);
    }
  }
  const frameParts: THREE.BufferGeometry[] = [new THREE.ExtrudeGeometry(outline, { depth: grid.depthM, bevelEnabled: false, curveSegments: 4 })];
  for (const { column, row, pitchM } of grid.louvers ?? []) {
    const [x0, x1] = grid.columnsM[column];
    const [y0, y1] = grid.rowsM[row];
    const count = Math.round((x1 - x0) / pitchM);
    for (let k = 1; k < count; k += 1) {
      frameParts.push(new THREE.BoxGeometry(pitchM * 0.4, y1 - y0, 0.1).toNonIndexed().translate(x0 + ((x1 - x0) * k) / count, (y0 + y1) / 2, grid.depthM * 0.5));
    }
  }
  return {
    frame: mergeGeometries(frameParts)!,
    // 外壁から 0.1 m 前。0.03 m では、200 m ほど離れると外壁の面と前後が入れ替わってちらつく。
    panel: new THREE.PlaneGeometry(lengthM, top - bottom).translate(lengthM / 2, (bottom + top) / 2, 0.1),
  };
}

export interface DomedLandmarkMaterials {
  wall: THREE.Material;
  band: THREE.Material;
  dome: THREE.Material;
}

/**
 * 外の鉄骨の階段。x は壁に沿った距離（0〜lengthM）、y は地面からの高さ、z は壁から外向き。
 * 段は1階ごとに向きを替え、壁の側の列と外の列を交互に上る。
 */
export function exteriorStairGeometry(stair: { depthM: number; levelsM: number[]; topM: number }, lengthM: number) {
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) => {
    parts.push(new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(x, y, z));
  };
  const { depthM, levelsM, topM } = stair;
  const landingM = 1;
  const inset = 0.05;
  for (const x of [inset, landingM, lengthM - landingM, lengthM - inset]) {
    for (const z of [inset, depthM - inset]) box(0.1, topM, 0.1, x, topM / 2, z);
  }
  levelsM.forEach((level, i) => {
    // 踊り場は、上がって来た側の端に、階ごとに左右を替えて置く。
    const atEnd = i % 2 === 1;
    const x = atEnd ? lengthM - landingM / 2 : landingM / 2;
    box(landingM, 0.08, depthM, x, level, depthM / 2);
    box(landingM, 0.05, 0.05, x, level + 1, depthM - inset);
    box(0.05, 0.05, depthM, atEnd ? lengthM - inset : inset, level + 1, depthM / 2);
    const next = levelsM[i + 1];
    if (next === undefined) return;
    const run = lengthM - 2 * landingM;
    const rise = next - level;
    const slope = Math.hypot(run, rise);
    const tilt = Math.atan2(atEnd ? -rise : rise, run);
    const z = atEnd ? depthM * 0.27 : depthM * 0.73;
    box(slope, 0.18, depthM * 0.42, lengthM / 2, (level + next) / 2, z, tilt);
    box(slope, 0.05, 0.05, lengthM / 2, (level + next) / 2 + 1, atEnd ? inset : depthM - inset, tilt);
  });
  return mergeGeometries(parts)!;
}

/** 板の合わせ目がドームの面から出る高さ。 */
const DOME_RIB_M = 0.06;

/**
 * 縦の筋で継いだ板のドーム（半球）。合わせ目の経線を `DOME_RIB_M` だけ外へ出し、間の板の中ほどを球の面に置く。
 * 面ごとに法線を持たせ、筋の両側で光の当たり方が変わる。
 */
export function ribbedDomeGeometry(radiusM: number, ribs: number) {
  const sphere = new THREE.SphereGeometry(radiusM, ribs * 2, 16, 0, Math.PI * 2, 0, Math.PI / 2);
  const position = sphere.getAttribute("position");
  const row = ribs * 2 + 1;
  for (let i = 0; i < position.count; i += 1) {
    if ((i % row) % 2) continue;
    // 筋は頂へ集まるので、出る量も頂へ向かって減らす。
    const x = position.getX(i);
    const z = position.getZ(i);
    const k = 1 + DOME_RIB_M / radiusM;
    position.setXYZ(i, x * k, position.getY(i), z * k);
  }
  const flat = sphere.toNonIndexed();
  flat.computeVertexNormals();
  sphere.dispose();
  return flat;
}

/**
 * 屋上にドームを載せた箱（東急文化会館）。
 *
 * 本体は外形を高さまで押し出し、階ごとに窓の帯を巻く（玉電ビルと同じ
 * 表現）。屋上には円筒の台座と半球のドーム。ドームの頂部が資料の高さ
 * （`dome.topM`）になるよう、半径と台座の高さを資産側で合わせてある。
 * 組み立ては外形の重心まわりのlocal座標で行い、groupをそこへ置く——帯を
 * わずかに大きく描くための拡大が重心まわりで効くように。
 */
export function createDomedLandmark(
  parent: THREE.Object3D,
  asset: DomedLandmarkAsset,
  groundY: number,
  materials: DomedLandmarkMaterials,
) {
  const world = asset.footprint.map(([x, z]) => placeLocal(asset.placement, x, z));
  const centre = world.reduce((sum, p) => ({ x: sum.x + p.x / world.length, z: sum.z + p.z / world.length }), { x: 0, z: 0 });

  const group = new THREE.Group();
  group.name = asset.id;
  group.position.set(centre.x, groundY, centre.z);
  group.userData = { partClass: "historical-landmark", landmarkId: asset.id, name: asset.name };
  parent.add(group);

  // ExtrudeGeometry は形をXY平面で受け取り、rotateX(−90°) で (x, y) → (x, 0, −y)
  // になる。world z へ戻すため、形には −z を渡す。
  const toShape = (points: Array<{ x: number; z: number }>) => new THREE.Shape(points.map((p) => new THREE.Vector2(p.x - centre.x, -(p.z - centre.z))));
  const shape = toShape(world);
  const extrude = (depth: number, from = shape) => {
    const geometry = new THREE.ExtrudeGeometry(from, { depth, bevelEnabled: false });
    geometry.rotateX(-Math.PI / 2);
    return geometry;
  };
  const wall = asset.wallColorHex === undefined ? materials.wall : new THREE.MeshStandardMaterial({ color: asset.wallColorHex, roughness: 0.85 });
  const base = asset.baseM ?? 0;

  const body = new THREE.Mesh(extrude(asset.heightM - base), wall);
  body.name = `${asset.id}-body`;
  body.position.y = base;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // 窓の帯。指定が無ければ、階ごとに2階から最上階まで。
  const bands: Array<[number, number]> = asset.bandsM
    ?? Array.from({ length: Math.max(0, asset.storeys - 1) }, (_, i) => [(i + 1) * asset.floorHeightM + 1.1, (i + 1) * asset.floorHeightM + 2.4]);
  bands.forEach(([from, to], i) => {
    const band = extrude(to - from);
    band.scale(1.006, 1, 1.006);
    const mesh = new THREE.Mesh(band, materials.band);
    mesh.name = `${asset.id}-band-${i + 2}`;
    mesh.position.y = from;
    group.add(mesh);
  });

  // 窓の帯の縦の桟（外周の各辺に沿って等間隔、帯の高さだけ）。
  if (asset.mullionPitchM && bands.length) {
    const bars: THREE.BufferGeometry[] = [];
    for (let k = 0; k < world.length; k += 1) {
      const a = world[k];
      const b = world[(k + 1) % world.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const count = Math.max(1, Math.round(length / asset.mullionPitchM));
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      for (let j = 0; j < count; j += 1) {
        const t = j / count;
        const x = a.x + (b.x - a.x) * t - centre.x;
        const z = a.z + (b.z - a.z) * t - centre.z;
        for (const [from, to] of bands) {
          bars.push(new THREE.BoxGeometry(0.12, to - from + 0.06, 0.12).rotateY(yaw).translate(x, (from + to) / 2, z));
        }
      }
      for (const [from, to] of bands) {
        for (const y of [from, to]) {
          bars.push(new THREE.BoxGeometry(0.1, 0.1, length).rotateY(yaw).translate((a.x + b.x) / 2 - centre.x, y, (a.z + b.z) / 2 - centre.z));
        }
      }
    }
    const mesh = new THREE.Mesh(mergeGeometries(bars)!, wall);
    mesh.name = `${asset.id}-mullions`;
    mesh.castShadow = true;
    group.add(mesh);
  }

  for (const [i, block] of (asset.roofBlocks ?? []).entries()) {
    const outline = block.footprint.map(([x, z]) => placeLocal(asset.placement, x, z));
    const material = block.colorHex === undefined ? wall : new THREE.MeshStandardMaterial({ color: block.colorHex, roughness: 0.8 });
    const mesh = new THREE.Mesh(extrude(block.topM - (block.baseM ?? asset.heightM), toShape(outline)), material);
    mesh.name = `${asset.id}-roof-block-${i + 1}`;
    mesh.position.y = block.baseM ?? asset.heightM;
    mesh.castShadow = true;
    group.add(mesh);
  }

  if (asset.hipRoof) {
    const corners = asset.hipRoof.footprint.map(([x, z]) => placeLocal(asset.placement, x, z)).map((p) => ({ x: p.x - centre.x, z: p.z - centre.z }));
    const material = asset.hipRoof.colorHex === undefined ? wall : new THREE.MeshStandardMaterial({ color: asset.hipRoof.colorHex, roughness: 0.8 });
    const mesh = new THREE.Mesh(hipRoofGeometry(corners, asset.hipRoof.riseM), material);
    mesh.name = `${asset.id}-hip-roof`;
    mesh.position.y = asset.hipRoof.baseM ?? asset.heightM;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  if (asset.gableRoof) {
    const { x: [x0, x1], z: [z0, z1], riseM, overhangM: o, colorHex } = asset.gableRoof;
    const middle = (x0 + x1) / 2;
    const slope = riseM / (middle - x0);
    const thickM = 0.12;
    // 正面から見た輪郭を、棟の向き（local Z）へ押し出してから、placement の向きへ置く。
    const along = (points: Array<[number, number]>, from: number, to: number) =>
      new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), { depth: to - from, bevelEnabled: false }).translate(0, 0, from);
    const wallPart = along([[x0, 0], [x1, 0], [middle, riseM]], z0, z1);
    const eave = -o * slope;
    const roofPart = along([[x0 - o, eave], [middle, riseM], [x1 + o, eave], [x1 + o, eave + thickM], [middle, riseM + thickM], [x0 - o, eave + thickM]], z0 - o, z1 + o);
    const origin = placeLocal(asset.placement, 0, 0);
    const ahead = placeLocal(asset.placement, 0, 1);
    const yaw = Math.atan2(ahead.x - origin.x, ahead.z - origin.z);
    const parts: Array<[string, THREE.BufferGeometry, THREE.Material]> = [["gable", wallPart, wall], ["gable-roof", roofPart, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.85 })]];
    for (const [name, geometry, material] of parts) {
      const mesh = new THREE.Mesh(geometry.rotateY(yaw), material);
      mesh.name = `${asset.id}-${name}`;
      mesh.position.set(origin.x - centre.x, asset.heightM, origin.z - centre.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // 1つずつ開いた窓。外向きの法線へわずかに出したガラスの板。
  if (asset.windowRows?.length) {
    const panes: THREE.BufferGeometry[] = [];
    for (const row of asset.windowRows) {
      const margin = row.marginM ?? row.pitchM / 2;
      for (let k = 0; k < world.length; k += 1) {
        if (row.edges && !row.edges.includes(k)) continue;
        const a = world[k];
        const b = world[(k + 1) % world.length];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        const count = Math.floor((length - 2 * margin) / row.pitchM) + 1;
        if (count < 1) continue;
        const ux = (b.x - a.x) / length;
        const uz = (b.z - a.z) / length;
        // 外向き：重心と反対の側。
        const mx = (a.x + b.x) / 2 - centre.x;
        const mz = (a.z + b.z) / 2 - centre.z;
        const side = -uz * mx + ux * mz > 0 ? 1 : -1;
        const nx = -uz * side;
        const nz = ux * side;
        const yaw = Math.atan2(ux, uz);
        const start = (length - (count - 1) * row.pitchM) / 2;
        for (let j = 0; j < count; j += 1) {
          const s = start + j * row.pitchM;
          const x = a.x + ux * s + nx * 0.04 - centre.x;
          const z = a.z + uz * s + nz * 0.04 - centre.z;
          for (const sill of row.sillsM) {
            panes.push(new THREE.BoxGeometry(0.06, row.heightM, row.widthM).rotateY(yaw).translate(x, sill + row.heightM / 2, z));
          }
        }
      }
    }
    if (panes.length) {
      const mesh = new THREE.Mesh(mergeGeometries(panes)!, materials.band);
      mesh.name = `${asset.id}-windows`;
      group.add(mesh);
    }
  }

  // 柱と床の枠で区切られた面。枠は穴の開いた板を外壁の前に立て、奥の面はその根もとに置く。
  for (const [i, grid] of (asset.facadeGrids ?? []).entries()) {
    const a = placeLocal(asset.placement, grid.from[0], grid.from[1]);
    const b = placeLocal(asset.placement, grid.to[0], grid.to[1]);
    const facade = facadeGridGeometries(grid, Math.hypot(b.x - a.x, b.z - a.z));
    const panel = grid.panelColorHex === undefined ? materials.band : new THREE.MeshStandardMaterial({ color: grid.panelColorHex, roughness: 0.85 });
    for (const [part, geometry, material] of [["frame", facade.frame, wall], ["panel", facade.panel, panel]] as const) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${asset.id}-facade-${i + 1}-${part}`;
      // x軸を a→b、z軸を外向き（外から見て a が左なので、a→b を上から見て時計回りに90°回した向き）へ。
      mesh.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
      mesh.position.set(a.x - centre.x, 0, a.z - centre.z);
      mesh.castShadow = part === "frame";
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // 壁の面に付く板。同じ色は1つの mesh にまとめる。
  const plateParts = new Map<number | undefined, THREE.BufferGeometry[]>();
  for (const plate of asset.plates ?? []) {
    const a = placeLocal(asset.placement, plate.from[0], plate.from[1]);
    const b = placeLocal(asset.placement, plate.to[0], plate.to[1]);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const [bottom, top] = plate.yM;
    const spans: Array<[number, number]> = [];
    if (plate.bars) {
      const count = Math.max(1, Math.round(length / plate.bars.pitchM));
      for (let k = 0; k <= count; k += 1) spans.push([(length * k) / count, plate.bars.widthM]);
    } else spans.push([length / 2, length]);
    const parts = plateParts.get(plate.colorHex) ?? [];
    for (const [along, width] of spans) {
      parts.push(new THREE.BoxGeometry(width, top - bottom, plate.outM)
        .translate(along, (bottom + top) / 2, plate.outM / 2)
        // x軸を a→b、z軸を外向きへ（facadeGrids と同じ）。
        .rotateY(Math.atan2(-(b.z - a.z), b.x - a.x))
        .translate(a.x - centre.x, 0, a.z - centre.z));
    }
    plateParts.set(plate.colorHex, parts);
  }
  for (const [colorHex, parts] of plateParts) {
    const material = colorHex === undefined ? materials.band : new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.85 });
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, material);
    mesh.name = `${asset.id}-plates${colorHex === undefined ? "" : `-${colorHex.toString(16)}`}`;
    mesh.castShadow = colorHex !== undefined;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 斜めにも渡る鋼材。同じ色は1つの mesh にまとめる。
  const strutParts = new Map<number, THREE.BufferGeometry[]>();
  for (const strut of asset.struts ?? []) {
    const [a, b] = [strut.from, strut.to].map(([x, y, z]) => {
      const p = placeLocal(asset.placement, x, z);
      return new THREE.Vector3(p.x - centre.x, y, p.z - centre.z);
    });
    const along = b.clone().sub(a);
    const bar = new THREE.BoxGeometry(strut.thicknessM, along.length(), strut.thicknessM)
      .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()))
      .translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    strutParts.set(strut.colorHex, [...(strutParts.get(strut.colorHex) ?? []), bar]);
  }
  for (const [colorHex, parts] of strutParts) {
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.7 }));
    mesh.name = `${asset.id}-struts-${colorHex.toString(16)}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 脇や上に立つ別の塊（半円の階段塔、水槽、看板とその脚など）。同じ色は1つの mesh にまとめる。
  const volumeParts = new Map<number | undefined, THREE.BufferGeometry[]>();
  for (const volume of asset.volumes ?? []) {
    const outline = volume.circle
      ? Array.from({ length: 32 }, (_, k) => {
        const t = (k / 32) * Math.PI * 2;
        return placeLocal(asset.placement, volume.circle!.at[0] + Math.cos(t) * volume.circle!.radiusM, volume.circle!.at[1] + Math.sin(t) * volume.circle!.radiusM);
      })
      : volume.footprint!.map(([x, z]) => placeLocal(asset.placement, x, z));
    const shapeOf = toShape(outline);
    const parts = volumeParts.get(volume.colorHex) ?? [];
    parts.push(extrude(volume.topM - volume.baseM, shapeOf).translate(0, volume.baseM, 0));
    volumeParts.set(volume.colorHex, parts);
    for (const [from, to] of volume.bandsM ?? []) {
      const band = extrude(to - from, shapeOf);
      // 帯は塊の重心まわりに少し大きくして、壁の面より前に出す。
      const c = outline.reduce((sum, p) => ({ x: sum.x + (p.x - centre.x) / outline.length, z: sum.z + (p.z - centre.z) / outline.length }), { x: 0, z: 0 });
      band.translate(-c.x, 0, -c.z).scale(1.02, 1, 1.02).translate(c.x, 0, c.z);
      const bandMesh = new THREE.Mesh(band, materials.band);
      bandMesh.position.y = from;
      group.add(bandMesh);
    }
  }
  for (const [colorHex, parts] of volumeParts) {
    const material = colorHex === undefined ? wall : new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.8 });
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, material);
    mesh.name = `${asset.id}-volumes${colorHex === undefined ? "" : `-${colorHex.toString(16)}`}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 外壁の外の鉄骨の階段。
  for (const [i, stair] of (asset.exteriorStairs ?? []).entries()) {
    const a = placeLocal(asset.placement, stair.from[0], stair.from[1]);
    const b = placeLocal(asset.placement, stair.to[0], stair.to[1]);
    const mesh = new THREE.Mesh(
      exteriorStairGeometry(stair, Math.hypot(b.x - a.x, b.z - a.z)),
      new THREE.MeshStandardMaterial({ color: stair.colorHex, roughness: 0.7 }),
    );
    mesh.name = `${asset.id}-exterior-stair-${i + 1}`;
    // x軸を from→to、z軸を外向き（from は外から見て左）へ。
    mesh.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
    mesh.position.set(a.x - centre.x, 0, a.z - centre.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 敷地の木。
  for (const [i, tree] of (asset.trees ?? []).entries()) {
    const local = (at: [number, number]) => {
      const p = placeLocal(asset.placement, at[0], at[1]);
      return { x: p.x - centre.x, z: p.z - centre.z };
    };
    const foot = local(tree.at);
    const built = buildPhotoTree({
      foot: [foot.x, foot.z],
      trunkTopM: tree.trunkTopM,
      trunkDiameterM: tree.trunkDiameterM,
      clumps: tree.clumps.map((c) => ({ ...local(c.at), y: c.yM, widthM: c.widthM, heightM: c.heightM })),
    });
    built.name = `${asset.id}-tree-${i + 1}`;
    group.add(built);
  }

  // 屋上の小さなドーム。
  for (const [i, small] of (asset.smallDomes ?? []).entries()) {
    const at = placeLocal(asset.placement, small.centerLocal[0], small.centerLocal[1]);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(small.radiusM, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: small.colorHex, roughness: 0.6 }),
    );
    mesh.name = `${asset.id}-small-dome-${i + 1}`;
    mesh.scale.set(1, (small.topM - small.baseM) / small.radiusM, 1);
    mesh.position.set(at.x - centre.x, small.baseM, at.z - centre.z);
    mesh.castShadow = true;
    group.add(mesh);
  }

  // 屋上：台座の円筒とドーム。
  if (!asset.dome) return group;
  const domeCentre = placeLocal(asset.placement, asset.dome.centerLocal[0], asset.dome.centerLocal[1]);
  const dx = domeCentre.x - centre.x;
  const dz = domeCentre.z - centre.z;
  const drumHeight = asset.dome.drumTopM - asset.heightM;
  if (drumHeight > 0) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(asset.dome.drumRadiusM, asset.dome.drumRadiusM, drumHeight, 64), materials.wall);
    drum.name = `${asset.id}-dome-drum`;
    drum.position.set(dx, asset.heightM + drumHeight / 2, dz);
    drum.castShadow = true;
    group.add(drum);
  }
  // 半球を縦に引き伸ばして、頂部を資料の高さに合わせる（扁平にも尖頭にもしない
  // 範囲で）。半径10.5 m・台座32.5 mなら頂部43 mでちょうど半球になる。
  const domeRise = asset.dome.topM - asset.dome.drumTopM;
  const dome = new THREE.Mesh(
    asset.dome.ribs ? ribbedDomeGeometry(asset.dome.radiusM, asset.dome.ribs) : new THREE.SphereGeometry(asset.dome.radiusM, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2),
    materials.dome,
  );
  dome.name = `${asset.id}-dome`;
  dome.scale.set(1, domeRise / asset.dome.radiusM, 1);
  dome.position.set(dx, asset.dome.drumTopM, dz);
  dome.castShadow = true;
  group.add(dome);

  return group;
}
