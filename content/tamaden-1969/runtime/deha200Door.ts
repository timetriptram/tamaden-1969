// デハ200形の側扉：戸口（外板の開口の抱き・車内側の枠）と戸板（2026-11-02）。
//
// 戸板は外板と別の部品で、1枚ずつ group にする（partClass "door-leaf"）。group の原点は閉めた
// 戸板の中心で、開閉は group を長手（z）へ動かすだけで済む。戸板の形は閉めた位置の外板の
// 曲面に沿わせて作る。先頭部の片開き戸は絞りの中にあり、後ろ（車体の広がる向き）へ滑らせると
// 外板が外へ逃げるので、戸板は外板を突き破らない。
//
// ステップ（踏段、2026-12-19）：戸の下の裾の外板が、そのままステップの板になっている。しまうと裾と同じ面で、
// 戸を開ける前に、下の辺を軸に倒れながら外へ出る（守谷之男「玉電200形 その技術」『鉄道ピクトリアル』
// p.132 の本文・図-5・写真⑥、『工芸ニュース』1955-09 p.35 の写真、1969年5月の Sassy 0103）。
//
// 戸口のまわりの動かない部品（抱き・枠・握り棒）は、ほかの車体の部品と同じく
// vehicleRenderMerge が材質ごとにまとめる。戸板はまとめない（MERGEABLE_PART_CLASSES に無い）。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  BODY_MAX_HALF_WIDTH,
  BODY_SECTION_BOTTOM_Y,
  bodyPaintTextureV,
  bodySideXAt,
  DOOR_STEP_LINKAGE,
  DOOR_STEP_PANEL,
  doorStepBoardEdges,
  DOOR_LEAF_OUTER_RECESS,
  DOOR_LEAF_THICKNESS,
  SIDE_DOOR_OUTLINE_BOTTOM_Y,
  SIDE_DOOR_OUTLINE_TOP_Y,
} from "./deha200Geometry.ts";
import { CAR_BODY_LENGTH, glazingForFeature, type SideFeature } from "./deha200SideLayout.ts";
import interiorLayout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { ShadedQuads, topLightShade, withWhiteShade } from "./deha200Relief.ts";

/**
 * 側面の部品の平面図の絞り。一定値か、部品の原点からの長手のずれ dz と高さ y の関数。
 * 先頭部（絞り区間）の片開き戸では、戸の幅1.06 mの中で半幅が約15 mm変わり、
 * 絞りの度合いは高さでも違う。中心の一定値では戸の縁が外板に埋もれる（2026-10-20）。
 */
export type PlanScaleAlong = number | ((dz: number, y: number) => number);
export function planScaleFn(planScale: PlanScaleAlong) {
  return typeof planScale === "number" ? () => planScale : planScale;
}

/** 角の丸い長方形の直線の辺を割る数。 */
const EDGE_STEPS = 6;

/** 側面の平らな輪郭（z, y）。反時計回り（z が右、y が上）。 */
export type SideOutline = ReadonlyArray<readonly [number, number]>;

/**
 * 角ごとに半径を持つ角の丸い長方形の輪郭。左下から反時計回り。直線の辺は edgeSteps 等分する
 * （外板の膨らみに沿わせるため、また同じ形の大きさ違いの輪郭どうしで点の数をそろえるため）。
 */
export function roundedRectOutline(
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  radii: { topLeft?: number; topRight?: number; bottomLeft?: number; bottomRight?: number },
  arc = 8,
  edgeSteps = EDGE_STEPS,
): Array<[number, number]> {
  const corners: Array<[number, number, number, number]> = [
    [z0, y0, radii.bottomLeft ?? 0, Math.PI],
    [z1, y0, radii.bottomRight ?? 0, Math.PI * 1.5],
    [z1, y1, radii.topRight ?? 0, 0],
    [z0, y1, radii.topLeft ?? 0, Math.PI / 2],
  ];
  const arcs = corners.map(([cz, cy, r, start]) => {
    if (r <= 0) return [[cz, cy]] as Array<[number, number]>;
    const centerZ = cz + (cz === z0 ? r : -r);
    const centerY = cy + (cy === y0 ? r : -r);
    return Array.from({ length: arc + 1 }, (_, k) => {
      const angle = start + (k / arc) * (Math.PI / 2);
      return [centerZ + r * Math.cos(angle), centerY + r * Math.sin(angle)] as [number, number];
    });
  });
  const outline: Array<[number, number]> = [];
  arcs.forEach((points, index) => {
    outline.push(...points);
    const from = points[points.length - 1];
    const to = arcs[(index + 1) % arcs.length][0];
    for (let k = 1; k < edgeSteps; k += 1) {
      outline.push([from[0] + ((to[0] - from[0]) * k) / edgeSteps, from[1] + ((to[1] - from[1]) * k) / edgeSteps]);
    }
  });
  return outline;
}

/** 外板からの距離 surfaceOffset の面の上の点（x, y, z）。 */
function sidePoint(side: -1 | 1, z: number, y: number, surfaceOffset: number, scaleAt: (dz: number, y: number) => number) {
  return [side * (bodySideXAt(y) * scaleAt(z, y) + surfaceOffset), y, z] as const;
}

function paintUv(z: number, y: number) {
  return [z / CAR_BODY_LENGTH + 0.5, bodyPaintTextureV(y)] as const;
}

function flatGeometry(positions: number[], uvs: number[]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 平らな形（z, y の Shape）を外板の面へ沿わせる。外板は高さで膨らむので、平面の三角形を細かく
 * 割ってから外板へ沿わせる。戸の縁の縦の辺は1.7 mの細長い三角形になり、弦が卵形の膨らみの
 * 内側へ潜って外から見えなかった（2026-10-20）。面は外（±x）へ向く。
 */
export function projectSideShape(side: -1 | 1, shape: THREE.Shape, surfaceOffset: number, planScale: PlanScaleAlong, curveSegments = 18, smoothNormals = false) {
  const scaleAt = planScaleFn(planScale);
  const source = new THREE.ShapeGeometry(shape, curveSegments).toNonIndexed();
  const sourcePositions = source.getAttribute("position");
  // 平面の三角形の列（z, y）。6 cmより長い辺は中点で割る。
  type Flat = [number, number];
  const flat: Flat[][] = [];
  const split = (tri: Flat[]) => {
    const lengths = [0, 1, 2].map((k) => Math.hypot(tri[k][0] - tri[(k + 1) % 3][0], tri[k][1] - tri[(k + 1) % 3][1]));
    const k = lengths.indexOf(Math.max(...lengths));
    if (lengths[k] <= 0.06) return void flat.push(tri);
    const a = tri[k];
    const b = tri[(k + 1) % 3];
    const c = tri[(k + 2) % 3];
    const m: Flat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    split([a, m, c]);
    split([m, b, c]);
  };
  for (let index = 0; index < sourcePositions.count; index += 3) {
    split([0, 1, 2].map((v) => [sourcePositions.getX(index + v), sourcePositions.getY(index + v)] as Flat));
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const tri of flat) {
    const vertices = tri.map(([z, y]) => sidePoint(side, z, y, surfaceOffset, scaleAt));
    if (side > 0) [vertices[1], vertices[2]] = [vertices[2], vertices[1]];
    vertices.forEach((vertex) => {
      positions.push(...vertex);
      uvs.push(...paintUv(vertex[2], vertex[1]));
    });
  }
  source.dispose();
  const geometry = flatGeometry(positions, uvs);
  if (smoothNormals) {
    // 外板と同じく面の式から法線を与える。三角形ごとの法線では、外板と並ぶ戸板の面に刻みの縞が出る。
    const normal = geometry.getAttribute("normal");
    const h = 0.002;
    for (let index = 0; index < normal.count; index += 1) {
      const y = positions[index * 3 + 1];
      const z = positions[index * 3 + 2];
      const slope = ((bodySideXAt(y + h) - bodySideXAt(y - h)) / (2 * h)) * scaleAt(z, y);
      const length = Math.hypot(1, slope);
      normal.setXYZ(index, side / length, -slope / length, 0);
    }
  }
  return geometry;
}

/** 面の向きを裏返す（車内から見る板を、片面だけ描く材質で描くため）。 */
function facingInward(geometry: THREE.BufferGeometry) {
  const index = geometry.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const b = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, b);
    }
  } else {
    for (const name of Object.keys(geometry.attributes)) {
      const attribute = geometry.getAttribute(name);
      for (let i = 0; i < attribute.count; i += 3) {
        for (let k = 0; k < attribute.itemSize; k += 1) {
          const b = attribute.getComponent(i + 1, k);
          attribute.setComponent(i + 1, k, attribute.getComponent(i + 2, k));
          attribute.setComponent(i + 2, k, b);
        }
      }
    }
  }
  const normal = geometry.getAttribute("normal");
  if (normal) for (let i = 0; i < normal.count; i += 1) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}

/** 輪郭と穴から作る、外板の面に沿う板。smoothNormals は外板と同じ滑らかな陰影（戸板の面）。 */
export function createSideShapeGeometry(side: -1 | 1, outline: SideOutline, holes: ReadonlyArray<SideOutline>, surfaceOffset: number, planScale: PlanScaleAlong, smoothNormals = false) {
  const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  holes.forEach((hole) => shape.holes.push(new THREE.Path(hole.map(([z, y]) => new THREE.Vector2(z, y)))));
  return projectSideShape(side, shape, surfaceOffset, planScale, 18, smoothNormals);
}

/**
 * 輪郭 a（外板からの距離 offsetA）と輪郭 b（offsetB）を結ぶ帯。a と b は点の数が同じ。
 * facing "inward" は面が輪郭の内（開口の側）へ、"outward" は外へ向く。closed でなければ
 * 最後の点から最初の点へは張らない。uv は外板と同じ塗り分け（高さ）。
 */
export function createSideLoftGeometry(
  side: -1 | 1,
  a: SideOutline,
  offsetA: number,
  b: SideOutline,
  offsetB: number,
  planScale: PlanScaleAlong,
  facing: "inward" | "outward",
  closed = true,
) {
  const scaleAt = planScaleFn(planScale);
  const positions: number[] = [];
  const uvs: number[] = [];
  const count = closed ? a.length : a.length - 1;
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % a.length;
    const a0 = sidePoint(side, a[index][0], a[index][1], offsetA, scaleAt);
    const a1 = sidePoint(side, a[next][0], a[next][1], offsetA, scaleAt);
    const b0 = sidePoint(side, b[index][0], b[index][1], offsetB, scaleAt);
    const b1 = sidePoint(side, b[next][0], b[next][1], offsetB, scaleAt);
    // 反時計回りの輪郭の辺の左（内）向きの法線は、面内で (y: dz, z: -dy)。
    const dz = a[next][0] - a[index][0];
    const dy = a[next][1] - a[index][1];
    const sign = facing === "inward" ? 1 : -1;
    const want = new THREE.Vector3(0, dz * sign, -dy * sign);
    for (const tri of [[a0, a1, b1], [a0, b1, b0]]) {
      ab.set(tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]);
      ac.set(tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]);
      const ordered = ab.cross(ac).dot(want) >= 0 ? tri : [tri[0], tri[2], tri[1]];
      ordered.forEach((vertex) => {
        positions.push(...vertex);
        uvs.push(...paintUv(vertex[2], vertex[1]));
      });
    }
  }
  return flatGeometry(positions, uvs);
}

/** 1つの輪郭に沿って、外板からの距離 outerOffset と innerOffset の間に張る帯。 */
export function createSideBandGeometry(side: -1 | 1, outline: SideOutline, outerOffset: number, innerOffset: number, planScale: PlanScaleAlong, facing: "inward" | "outward", closed = true) {
  return createSideLoftGeometry(side, outline, outerOffset, outline, innerOffset, planScale, facing, closed);
}

function merged(geometries: THREE.BufferGeometry[]) {
  const result = mergeGeometries(geometries, false)!;
  geometries.forEach((geometry) => geometry.dispose());
  return result;
}

/**
 * 閉めた戸板の外の面の、外板からの距離。内吊りの戸板は壁の中を走り、外の面は外板から
 * DOOR_LEAF_OUTER_RECESS 奥（平面図の戸口の脇の破線。2026-11-02 作者判断で引っ込めた）。
 * 戸板はこの面のまま長手へ滑れば開く。
 */
export const DOOR_LEAF_OUTER_OFFSET = -DOOR_LEAF_OUTER_RECESS;

export type DoorLeafMaterials = {
  body: THREE.Material;
  seam: THREE.Material;
  glass: THREE.Material;
  inside: THREE.Material;
  sash: THREE.Material;
  /** 段の下の影（deha200Relief.ts の createContactShadeMaterial）。無ければ影は置かない。 */
  contactShade?: THREE.Material;
};

/**
 * 戸板（両開きは2枚、片開きは1枚）。1枚ずつ group で、原点は閉めた戸板の中心（車体local）。
 * 外の面・小口・窓の抱きは外板と同じ材質と塗り分けの uv、継ぎ目の枠（外）と合わせ目（内）、
 * ガラス、車内側の灰の板、窓の銀の枠を持つ。
 */
export function createDoorLeaves(
  side: -1 | 1,
  feature: SideFeature,
  z: number,
  planScale: (dz: number, y: number) => number,
  materials: DoorLeafMaterials,
  outerOffset = DOOR_LEAF_OUTER_OFFSET,
) {
  const leaves = feature.kind === "doubleDoor" ? [-1, 1] as const : [0] as const;
  const leafWidth = feature.width / leaves.length;
  const panes = glazingForFeature(feature);
  const bottom = SIDE_DOOR_OUTLINE_BOTTOM_Y;
  const top = SIDE_DOOR_OUTLINE_TOP_Y;
  const inner = outerOffset - DOOR_LEAF_THICKNESS;
  return leaves.map((leaf, index) => {
    const leafZ = (leaf * leafWidth) / 2;
    const leafScale = (dz: number, y: number) => planScale(leafZ + dz, y);
    const z0 = -leafWidth / 2;
    const z1 = leafWidth / 2;
    // 戸板の輪郭は四角（2026-11-02 作者指摘「ここの R は実写に無さそう」：作者が撮った保存車の写真3の閉めた両開き戸でも、
    // 戸板の上の角は直角）。丸いのは外板の戸口の角で、戸板は壁の中（外板から30〜60 mm）にあるので、
    // 四角い角は外板と内張りの丸い角の裏に隠れる。外から見える戸口の縁は、外板の穴の丸い角。
    const outline = roundedRectOutline(z0, z1, bottom, top, {});
    const pane = panes[index];
    const paneZ = pane.z - feature.z - leafZ;
    const paneOutline = (grow: number) => roundedRectOutline(
      paneZ - pane.width / 2 - grow,
      paneZ + pane.width / 2 + grow,
      pane.centerY - pane.height / 2 - grow,
      pane.centerY + pane.height / 2 + grow,
      {
        topLeft: pane.topRadius + grow,
        topRight: pane.topRadius + grow,
        bottomLeft: pane.bottomRadius + grow,
        bottomRight: pane.bottomRadius + grow,
      },
    );
    const group = new THREE.Group();
    group.name = `door-leaf-${feature.kind}-${side < 0 ? "l" : "r"}${leaves.length > 1 ? (leaf < 0 ? "-a" : "-b") : ""}`;
    group.position.set(0, 0, z + leafZ);
    group.userData.partClass = "door-leaf";
    // 戸板の高さの中ほどで、戸板の中心から長手へ dz 進んだ所の、外板の横の位置（車体の中心から）。
    // 開くとき、戸板はこの線に沿って滑る（poseDoorLeaves）。userData には、後ろ・前へ戸板の幅だけ滑ったときの横のずれを
    // 数で入れる。関数を入れると、その関数が見ている組み立ての途中の車体が、ページを閉じるまで残る。
    const wallXAt = (dz: number) => bodySideXAt((bottom + top) / 2) * leafScale(dz, (bottom + top) / 2);
    const [shiftBackX, shiftForwardX] = [-leafWidth, leafWidth].map((dz) => wallXAt(dz) - wallXAt(0));
    group.userData.doorLeaf = { side, kind: feature.kind, leaf, width: leafWidth, shiftBackX, shiftForwardX };
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${group.name}-${name}`;
      // 影は車体の影用の簡略形（戸口はガラスの穴だけ）が落とす。
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData.partClass = "door-leaf";
      group.add(mesh);
      return mesh;
    };
    // 外の面・小口・窓の抱きの外の半分（外板の塗り）。窓の抱きの車内の半分は灰（下の車内側の板）。
    const paneRevealSplit = outerOffset - DOOR_LEAF_THICKNESS / 2;
    // 両開きの合わせ目の小口は暗いゴム（下の継ぎ目の材質）。輪郭を合わせ目の辺から始まるように回す：
    // 四角い輪郭は角が1点ずつなので、合わせ目の辺は EDGE_STEPS + 1 点。
    const meetStart = leaf < 0 ? EDGE_STEPS : leaf > 0 ? outline.length - EDGE_STEPS : 0;
    const rotated = [...outline.slice(meetStart), ...outline.slice(0, meetStart)];
    const meetingEdge = leaf === 0 ? [] : rotated.slice(0, EDGE_STEPS + 1);
    const paintedEdge = leaf === 0 ? outline : [...rotated.slice(EDGE_STEPS), rotated[0]];
    add(merged([
      createSideShapeGeometry(side, outline, [paneOutline(0)], outerOffset, leafScale, true),
      createSideBandGeometry(side, paintedEdge, outerOffset, inner, leafScale, "outward", leaf === 0),
      createSideBandGeometry(side, paneOutline(0), outerOffset, paneRevealSplit, leafScale, "inward"),
    ]), materials.body, "face");
    // 両開きの合わせ目の小口は暗いゴム。1969年5月の写真（Sassy 0104、閉めた両開き戸）で、2枚の合わせ目に
    // 暗い線が1本ある。戸板の外まわりに黒い枠は無い（Sassy 0102・0104：戸口の縁は、外板が折れ込んだ段として、
    // 明るい筋と細い影で写る）。2026-12-19 までは、戸板の面から 9 mm 浮かせた幅 16 mm の暗い枠を一周させて
    // いた。戸が動かなかった頃に、戸板と戸口の境を隠すために描いた線で、実物に当たる物が無い（作者指摘）。
    // 今は、戸口の縁は壁の小口（外の層）と、戸板の通り道のすきまの影が作る（deha200Wall.ts）。
    const seamParts: THREE.BufferGeometry[] = [];
    if (meetingEdge.length) seamParts.push(createSideBandGeometry(side, meetingEdge, outerOffset, inner, leafScale, "outward", false));
    // 両開きの合わせ目の車内側（暗い細い線、2枚で12 mm）。
    if (leaves.length > 1) {
      const edge = leaf < 0 ? z1 : z0;
      const strip = roundedRectOutline(Math.min(edge, edge + leaf * 0.006), Math.max(edge, edge + leaf * 0.006), bottom, top - 0.02, {});
      // 合わせ目の材質は片面だけ描くので、車内へ向ける（前は外向きのままで、車内から見えていなかった）。
      seamParts.push(facingInward(createSideShapeGeometry(side, strip, [], inner - 0.002, leafScale)));
      // 外から見える合わせ目のゴム（Sassy 0104 の暗い線）。車内側と同じ幅で、戸板の面から 2 mm 出る（幅と出は assumed）。
      seamParts.push(createSideShapeGeometry(side, roundedRectOutline(Math.min(edge, edge + leaf * 0.006), Math.max(edge, edge + leaf * 0.006), bottom, top, {}), [], outerOffset + 0.002, leafScale));
    }
    // 両開き戸の車内側の面（doubleDoorInnerFace、IMG_20261220_113759）：窓の下に横の帯、裾に細い帯、
    // 帯のすぐ下の合わせ目の寄りに縦の引手のくぼみ。帯は面から少し出た同じ灰の板。縁に線は描かない
    // （2026-12-22 作者：実物は凸凹が入るだけで、線を描くと面に絵を描いたように見える）。
    // 帯の断面は、上が丸い肩（面から帯の出まで、なだらかに立ち上がる）、中が平ら、下が直角の段
    // （reliefShading：DSC02346 の原寸で、上の縁はなだらかな明るい山、下の縁のすぐ下は芯の濃い影）。
    // 肩と段の面は、向きで決めた明るさを頂点の色に持つ。段の下の影は、戸板の面に重ねる別の薄い板。
    const insideParts: THREE.BufferGeometry[] = [];
    const contactShade = new ShadedQuads();
    if (leaves.length > 1) {
      const face = interiorLayout.doubleDoorInnerFace;
      const relief = interiorLayout.reliefShading;
      const edge = leaf < 0 ? z1 : z0;
      const bands = new ShadedQuads();
      const at = (dz: number, y: number, proud: number) => sidePoint(side, dz, y, inner - proud, leafScale);
      const COLS = 4;
      // 帯は、合わせ目の暗い細い線（幅 6 mm）の手前で止める（IMG_20261220_113759：合わせ目の縁は帯を横切って通る）。
      const bandFrom = leaf > 0 ? z0 + 0.006 : z0;
      const bandTo = leaf < 0 ? z1 - 0.006 : z1;
      for (const band of [face.midBand, face.kickBand]) {
        const y0 = band.centreAboveRailM - band.heightM / 2;
        const y1 = band.centreAboveRailM + band.heightM / 2;
        const proud = face.bandProudM;
        const shoulder = Math.min(relief.doorBand.shoulderHeightM, band.heightM / 3);
        // 上から下へ：[高さ, 面からの出]。
        const profile = [[y1, 0], [y1 - shoulder / 3, proud * 0.25], [y1 - (shoulder * 2) / 3, proud * 0.75], [y1 - shoulder, proud], [y0, proud], [y0, 0]];
        for (let c = 0; c < COLS; c += 1) {
          const za = bandFrom + ((bandTo - bandFrom) * c) / COLS;
          const zb = bandFrom + ((bandTo - bandFrom) * (c + 1)) / COLS;
          for (let r = 0; r < profile.length - 1; r += 1) {
            const [ya, pa] = profile[r];
            const [yb, pb] = profile[r + 1];
            const drop = ya - yb;
            const out = pb - pa;
            bands.quad([at(za, ya, pa), at(zb, ya, pa), at(zb, yb, pb), at(za, yb, pb)], [-side * drop, out, 0], topLightShade(out / Math.hypot(drop, out), relief.topLight));
          }
          // 段の下の影。戸板の面からわずかに浮かせる。
          const stops = relief.doorBand.underShade;
          for (let k = 0; k < stops.length - 1; k += 1) {
            const ya = y0 - stops[k].atM;
            const yb = y0 - stops[k + 1].atM;
            contactShade.quad([at(za, ya, 0.0004), at(zb, ya, 0.0004), at(zb, yb, 0.0004), at(za, yb, 0.0004)], [-side, 0, 0], [stops[k].shade, stops[k].shade, stops[k + 1].shade, stops[k + 1].shade]);
          }
        }
      }
      insideParts.push(bands.geometry(true));
      const pull = face.pull;
      const pullZ = edge - leaf * pull.centreFromMeetingEdgeM;
      const pullTop = face.midBand.centreAboveRailM - face.midBand.heightM / 2 - pull.topBelowBandM;
      seamParts.push(facingInward(createSideShapeGeometry(side, roundedRectOutline(pullZ - pull.widthM / 2, pullZ + pull.widthM / 2, pullTop - pull.heightM, pullTop,
        { topLeft: pull.widthM / 2, topRight: pull.widthM / 2 }), [], inner - 0.0005, leafScale)));
    }
    if (seamParts.length) add(merged(seamParts), materials.seam, "seam");
    // ガラスは戸板の外の面の奥。窓の穴より少し大きく、穴の縁の裏へ回り込む。
    add(createSideShapeGeometry(side, paneOutline(0.0175), [], outerOffset - 0.006, leafScale), materials.glass, "glass");
    // 戸の車内側（2026-10-27 作者指示「内部のドアの見え方を博物館の写真と照合」）。作者が撮った保存車の写真3・6
    // では、戸は内側から灰色の板で、角の丸い大きな窓に銀の窓枠。
    // 窓の縁。両開き戸は、戸板と同じ灰の塗りの細い押さえ縁（銀ではない。doubleDoorInnerFace.sashSource）なので、
    // 車内側の板と1つにまとめる。片開き戸は銀の枠で、前の幅（約3 cm）のまま。
    const sashWidth = leaves.length > 1 ? interiorLayout.doubleDoorInnerFace.sashWidthM : 0.03;
    const sashGeometry = createSideShapeGeometry(side, paneOutline(sashWidth), [paneOutline(-0.002)], inner - 0.004, leafScale);
    if (leaves.length > 1) insideParts.push(withWhiteShade(sashGeometry));
    else add(sashGeometry, materials.sash, "sash");
    add(merged([
      withWhiteShade(createSideShapeGeometry(side, outline, [paneOutline(0)], inner, leafScale)),
      withWhiteShade(createSideBandGeometry(side, paneOutline(0), paneRevealSplit, inner, leafScale, "inward")),
      ...insideParts,
    ]), materials.inside, "inside");
    if (!contactShade.empty && materials.contactShade) {
      const shade = add(contactShade.geometry(), materials.contactShade, "contact-shade");
      shade.receiveShadow = false;
    }
    return group;
  });
}

/** 動かす戸板1枚。`closedZ` は閉めた位置、`slide` は開く向き（車体 local の z の符号）。 */
export type MovableDoorLeaf = {
  group: THREE.Object3D;
  side: -1 | 1;
  closedZ: number;
  slide: -1 | 1;
  width: number;
  /** 開き切ったとき、戸板が横（車体の外）へ寄る量。壁が平面で絞られている所の戸（片開き）で 0 でない。 */
  openShiftX: number;
};

/**
 * 編成の戸板を集め、閉めた位置と開く向きを覚える。両開きは合わせ目から左右へ、片開きは
 * 後ろ（運転台から離れる向き、座席の側。作者が撮った保存車の写真7）へ、どちらも戸板の幅だけ、壁の線に沿って滑る。車体 local の
 * 前は −z（第1車体）・+z（第2車体）で、片開き戸はその車端の寄りにあるので、後ろは z の符号の逆。
 */
export function collectDoorLeaves(train: THREE.Object3D): MovableDoorLeaf[] {
  const leaves: MovableDoorLeaf[] = [];
  train.traverse((object) => {
    const info = object.userData.doorLeaf as { side: -1 | 1; kind: string; leaf: -1 | 0 | 1; width: number; shiftBackX: number; shiftForwardX: number } | undefined;
    if (!info || object.userData.partClass !== "door-leaf" || !(object instanceof THREE.Group)) return;
    const slide = (info.kind === "doubleDoor" ? info.leaf : -Math.sign(object.position.z)) as -1 | 1;
    leaves.push({ group: object, side: info.side, closedZ: object.position.z, slide, width: info.width, openShiftX: slide < 0 ? info.shiftBackX : info.shiftForwardX });
  });
  return leaves;
}

/**
 * 戸板を開き具合 `openFraction`（0〜1）の位置へ置く。開くのは `openSide`（車体 local の x の符号）の
 * 側だけで、反対の側は閉めたまま。`openFraction` は戸板の位置そのもの：空気の戸閉め機の速さの形
 * （動き出しの間、立ち上がり、終わりのクッション）は doorControl.ts の stepDoors が作る。
 */
export function poseDoorLeaves(leaves: readonly MovableDoorLeaf[], openFraction: number, openSide: -1 | 1) {
  const eased = Math.max(0, Math.min(1, openFraction));
  leaves.forEach((leaf) => {
    const opened = leaf.side === openSide ? eased : 0;
    const z = leaf.closedZ + leaf.slide * opened * leaf.width;
    if (leaf.group.position.z === z) return;
    leaf.group.position.z = z;
    // 戸の吊りレールはまっすぐで、壁の線に沿う。車端の寄りは壁が平面で絞られている（片開き戸の所で、
    // 戸板の幅 1.06 m のあいだに約 30 mm）ので、長手へまっすぐ滑らせると、開いた戸板が壁の内へ
    // 約 30 mm ずれ、内張り・握り棒・床の縁に当たった（2026-12-19 の干渉の調べ）。壁の線は、戸板の行程の
    // あいだでほぼまっすぐ（高さによる差は ±2 mm）なので、行程に比例して横へ寄せる。
    leaf.group.position.x = leaf.side * opened * leaf.openShiftX;
    // 編成の動かない部品は行列を固めてある（articulatedUnit.ts の matrixAutoUpdate = false）。戸板も
    // その中にあるので、動かしたときだけ行列を作り直す。
    leaf.group.updateMatrix();
  });
}

/** ステップの板の輪郭（z, y）。戸の中心が z の原点。上は角、下の両角は丸い。外板の穴（doorStepOpeningForFeature）より、すきまの分だけ小さい（面に沿って fitGap。上下の辺の高さは doorStepBoardEdges）。 */
function doorStepOutline(width: number) {
  const { cornerRadius, fitGap } = DOOR_STEP_PANEL;
  const { bottomY, topY } = doorStepBoardEdges();
  const radius = cornerRadius - fitGap;
  return roundedRectOutline(-width / 2 + fitGap, width / 2 - fitGap, bottomY, topY, { bottomLeft: radius, bottomRight: radius });
}

export type DoorStepMaterials = { body: THREE.Material; tread: THREE.Material; steel: THREE.Material };

/** 機構のある出具合での姿（断面の中、x は車体の中心から外へ、y はレール面から上）。 */
export type DoorStepPose = {
  /** 軸のピン（踏段受梁の先）。 */
  pivot: readonly [number, number];
  /** 板の下の辺（踏面の内の端）。 */
  tip: readonly [number, number];
  /** 踏面が水平から外へ上がる角（しまうと stowedAngle、出ると 0）。 */
  angle: number;
  /** レールの上の頭のピン（吊棒の上の端）。 */
  crosshead: readonly [number, number];
  /** 板の金具の吊棒のピン（吊棒の下の端）。 */
  hangerPin: readonly [number, number];
};

/**
 * ステップの機構（1自由度）。板の下の辺 `(hingeX, hingeY)` と上の辺 `(topX, topY)`（しまった姿）、その戸の所の
 * 車体のいちばん広い半幅 `widest` から、ピンの位置と動きを決める。
 *
 * - 軸のピンは踏面から pinHeight 上、下の辺から踏面に沿って pinHeight·tan(しまった角/2)。こうすると、受梁が水平に
 *   滑るだけで、しまった板の下の辺と、出た踏面が同じ高さになる。
 * - 出た姿：踏面は水平、外の縁は `widest` の真下（写真⑥と Sassy 0103 の見かけ。inferred）。
 * - 頭（シリンダ）と受梁は同じ割合で進み、板の角は「吊棒の長さが変わらない」から解く。
 */
export function doorStepLinkage(hingeX: number, hingeY: number, topX: number, topY: number, widest: number) {
  const { pinHeight, hangerFromPivot, hangerLength, railY } = DOOR_STEP_LINKAGE;
  const chord = Math.hypot(topX - hingeX, topY - hingeY);
  const stowedAngle = Math.atan2(topY - hingeY, topX - hingeX);
  const pinAlong = pinHeight * Math.tan(stowedAngle / 2);
  const pivotY = hingeY + pinHeight;
  const pivotStowedX = hingeX + pinAlong * Math.cos(stowedAngle) - pinHeight * Math.sin(stowedAngle);
  const slide = widest - chord + pinAlong - pivotStowedX;
  const crossheadXFor = (pivotX: number, angle: number) =>
    pivotX + hangerFromPivot * Math.cos(angle) - Math.sqrt(hangerLength ** 2 - (railY - pivotY - hangerFromPivot * Math.sin(angle)) ** 2);
  const crossheadStowedX = crossheadXFor(pivotStowedX, stowedAngle);
  const stroke = crossheadXFor(pivotStowedX + slide, 0) - crossheadStowedX;
  return { chord, stowedAngle, pinAlong, pivotY, pivotStowedX, slide, crossheadStowedX, stroke };
}
/** 数だけの値。組み上がった電車は、データとして書き出して配る（frozenTree.ts）ので、関数を持たせない。 */
export type DoorStepLinkage = ReturnType<typeof doorStepLinkage>;

/** 機構の、出具合 `out`（0〜1）での姿。 */
export function doorStepPoseAt(linkage: DoorStepLinkage, out: number): DoorStepPose {
  const { pinHeight, hangerFromPivot, hangerLength, railY } = DOOR_STEP_LINKAGE;
  const { pinAlong, pivotY, pivotStowedX, slide, crossheadStowedX, stroke } = linkage;
  const pivotX = pivotStowedX + slide * out;
  const crossheadX = crossheadStowedX + stroke * out;
  // 吊棒のピンは、軸のピンを中心に半径 hangerFromPivot の円の上、かつ頭のピンから hangerLength。
  const dx = pivotX - crossheadX;
  const dy = pivotY - railY;
  const reach = Math.hypot(dx, dy);
  const cosine = (hangerLength ** 2 - hangerFromPivot ** 2 - reach ** 2) / (2 * hangerFromPivot * reach);
  const angle = Math.atan2(dy, dx) + Math.acos(Math.max(-1, Math.min(1, cosine)));
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    pivot: [pivotX, pivotY],
    tip: [pivotX - pinAlong * cos + pinHeight * sin, pivotY - pinAlong * sin - pinHeight * cos],
    angle,
    crosshead: [crossheadX, railY],
    hangerPin: [pivotX + hangerFromPivot * cos, pivotY + hangerFromPivot * sin],
  };
}

/** 板の下の辺と上の辺（しまった姿）の、戸の中心での位置から、その戸の機構を作る。 */
function linkageForDoor(planScale: (dz: number, y: number) => number) {
  const { bottomY: bottom, topY: top } = doorStepBoardEdges();
  const widest = BODY_MAX_HALF_WIDTH * planScale(0, (bottom + top) / 2);
  return doorStepLinkage(bodySideXAt(bottom) * planScale(0, bottom), bottom, bodySideXAt(top) * planScale(0, top), top, widest);
}

/** 機構の2組の z（戸の中心から）。rod は吊棒と板の金具、mechanism はシリンダ・レール・受梁の中心線。 */
function doorStepMechanismZ(width: number) {
  const rod = width / 2 - DOOR_STEP_PANEL.hangerEndInset;
  return ([-1, 1] as const).map((end) => ({ end, rod: end * rod, mechanism: end * (rod - DOOR_STEP_LINKAGE.mechanismInsetFromRod) }));
}

const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
/** 軸が z を向く円柱（ピン・目玉・ころ）。 */
const pinAlongZ = (radius: number, length: number, x: number, y: number, z: number) => new THREE.CylinderGeometry(radius, radius, length, 12).rotateX(Math.PI / 2).translate(x, y, z);
/** 軸が x を向く円柱（シリンダ・ピストン桿・吊棒）。x0 から x1 まで。 */
const barAlongX = (radius: number, x0: number, x1: number, y: number, z: number) => new THREE.CylinderGeometry(radius, radius, Math.abs(x1 - x0), 12).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, y, z);

/** ピンの目玉の半径と、ピンの長さ。 */
const EYE_RADIUS = 0.02;

/**
 * ステップの機構の、車体に固定の部品（シリンダ・レール・踏段受梁案内）と、機構の入る所の内張り（暗い面）。
 * 戸の中心を z の原点にした形で返す（置く側が、戸の中心の z に置く。前後の車体への振り分けは、置く位置の z で決まる）。
 * 動かないので、車体のほかの部品と一緒にまとめてよい。
 *
 * 内張りは、板が出たときに外板の穴から見える奥：上は床の板の下の面、下と外は裾の外板の内の面、内は車体の中心の手前、
 * 前後は板の両端。
 */
export function createDoorStepFixedGeometries(side: -1 | 1, feature: SideFeature, planScale: (dz: number, y: number) => number) {
  const { bottomY, topY } = DOOR_STEP_PANEL;
  const { railY, bayCeilingY, guide, beam, cylinderDiameter, crosshead, railThickness } = DOOR_STEP_LINKAGE;
  const linkage = linkageForDoor(planScale);
  const steel: THREE.BufferGeometry[] = [];
  doorStepMechanismZ(feature.width).forEach(({ mechanism }) => {
    // シリンダ：頭のしまった位置のすぐ内から、行程＋両端の蓋の分だけ内へ。
    const cylinderOuterX = linkage.crossheadStowedX - crosshead.length / 2 - 0.015;
    const cylinderInnerX = cylinderOuterX - linkage.stroke - 0.09;
    steel.push(barAlongX(cylinderDiameter / 2, side * cylinderInnerX, side * cylinderOuterX, railY, mechanism));
    // レール：頭のころを上下から挟む2本の帯。頭のしまった位置から、出切った位置の少し先まで。
    const railInnerX = cylinderOuterX;
    const railOuterX = linkage.crossheadStowedX + linkage.stroke + crosshead.length / 2 + 0.01;
    const railOffsetY = crosshead.height / 2 + railThickness / 2 + 0.002;
    for (const sign of [-1, 1]) {
      steel.push(box(railOuterX - railInnerX, railThickness, crosshead.width + 0.02, side * (railInnerX + railOuterX) / 2, railY + sign * railOffsetY, mechanism));
    }
    // レールを床の板から吊る脚（内の端と外の端）。
    for (const x of [railInnerX + 0.01, railOuterX - 0.01]) {
      steel.push(box(0.012, bayCeilingY - (railY + railOffsetY), crosshead.width + 0.02, side * x, (bayCeilingY + railY + railOffsetY) / 2, mechanism));
    }
    // 踏段受梁案内：受梁を囲む箱（上下の板と両脇の板）。
    const guideOuterX = linkage.pivotStowedX - guide.outerFromPivot;
    const guideX = side * (guideOuterX - guide.length / 2);
    const wall = (guide.height - beam.height) / 2 - 0.003;
    for (const sign of [-1, 1]) {
      steel.push(box(guide.length, wall, guide.width, guideX, linkage.pivotY + sign * (guide.height - wall) / 2, mechanism));
      steel.push(box(guide.length, guide.height, (guide.width - beam.width) / 2 - 0.003, guideX, linkage.pivotY, mechanism + sign * (guide.width / 2 - ((guide.width - beam.width) / 2 - 0.003) / 2)));
    }
  });
  const steelGeometry = merged(steel.map((geometry) => geometry.toNonIndexed()));

  // 内張りの断面（外板の穴の上の縁から、上→内→下→外板の内の面に沿って穴の下の縁へ）。両端は外板の上（穴の縁）に
  // 付け、外板と内張りの間から奥が見えないようにする。
  const inset = 0.006;
  const backX = 0.06;
  const lowY = BODY_SECTION_BOTTOM_Y + 0.01;
  const sectionAt = (dz: number) => {
    const skin = (y: number, offset = inset) => bodySideXAt(y) * planScale(dz, y) - offset;
    const points: Array<[number, number]> = [[skin(topY, 0), topY], [skin(topY), topY], [skin(bayCeilingY), bayCeilingY - 0.002], [backX, bayCeilingY - 0.002], [backX, lowY]];
    const steps = 8;
    for (let index = 0; index <= steps; index += 1) {
      const y = lowY + ((bottomY - lowY) * index) / steps;
      points.push([skin(y), y]);
    }
    points.push([skin(bottomY, 0), bottomY]);
    return points;
  };
  // 前後の端の面は、穴の所も外板の面まで塞ぐ（穴の下の縁から上の縁へ、外板に沿って閉じる）。
  const capAt = (dz: number) => {
    const points = sectionAt(dz);
    const steps = 6;
    for (let index = 1; index < steps; index += 1) {
      const y = bottomY + ((topY - bottomY) * index) / steps;
      points.push([bodySideXAt(y) * planScale(dz, y), y]);
    }
    return points;
  };
  const half = feature.width / 2;
  const slices = [-half, -half / 2, 0, half / 2, half];
  const positions: number[] = [];
  const rings = slices.map((dz) => sectionAt(dz).map(([x, y]) => [side * x, y, dz] as const));
  for (let slice = 0; slice < rings.length - 1; slice += 1) {
    for (let index = 0; index < rings[slice].length - 1; index += 1) {
      const a = rings[slice][index];
      const b = rings[slice][index + 1];
      const c = rings[slice + 1][index + 1];
      const d = rings[slice + 1][index];
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  [-half, half].forEach((dz) => {
    const ring = capAt(dz).map(([x, y]) => [side * x, y, dz] as const);
    const contour = ring.map(([x, y]) => new THREE.Vector2(x, y));
    THREE.ShapeUtils.triangulateShape(contour, []).forEach((triangle) => triangle.forEach((index) => positions.push(...ring[index])));
  });
  // 面は両方の向きに張る（中からも外からも見える面で、材質の両面の指定に頼らない）。
  for (let index = 0, count = positions.length; index < count; index += 9) {
    positions.push(...positions.slice(index, index + 3), ...positions.slice(index + 6, index + 9), ...positions.slice(index + 3, index + 6));
  }
  const lining = flatGeometry(positions, new Array((positions.length / 3) * 2).fill(0));
  return { steel: steelGeometry, lining };
}

/**
 * 戸の下のステップ1つの、動く部品。group（partClass "door-step"、原点は車体 local の戸の中心の z）の中に、
 *   - 板（board）：原点は下の辺。外の面は閉めた位置の外板の曲面そのもの（塗り分けの uv も外板と同じ）、裏は上の辺と
 *     下の辺を結ぶ平らな踏面。断面は両端のとがった三日月形（図-5）。厚さは外板の曲がりから決まる。踏面に、軸と吊棒の
 *     金具が両端に1組ずつ付く。
 *   - 踏段受梁（beams）：先のピンが板の軸。案内の中を水平に滑る。
 *   - 頭とピストン桿（crossheads）：レールの上を水平に走る。
 *   - 吊棒（hangers）：頭のピンと板の金具のピンを結ぶ、長さの決まった棒。
 * を持つ。車体に固定の部品は createDoorStepFixedGeometries。動きは poseDoorSteps。
 */
export function createDoorStep(side: -1 | 1, feature: SideFeature, z: number, planScale: (dz: number, y: number) => number, materials: DoorStepMaterials) {
  const { hangerRodDiameter } = DOOR_STEP_PANEL;
  const { pinHeight, hangerFromPivot, hangerLength, beam, crosshead, railY } = DOOR_STEP_LINKAGE;
  const { bottomY, topY } = doorStepBoardEdges();
  const outline = doorStepOutline(feature.width);
  const linkage = linkageForDoor(planScale);
  const hingeX = bodySideXAt(bottomY) * planScale(0, bottomY);

  const group = new THREE.Group();
  group.name = `door-step-${feature.kind}-${side < 0 ? "l" : "r"}`;
  group.position.set(0, 0, z);
  group.userData.partClass = "door-step";
  group.userData.doorStep = { side, linkage };
  const mark = <T extends THREE.Object3D>(object: T, name: string) => {
    object.name = `${group.name}-${name}`;
    object.userData.partClass = "door-step";
    if (object instanceof THREE.Mesh) {
      object.castShadow = false;
      object.receiveShadow = true;
    }
    return object;
  };

  const board = mark(new THREE.Group(), "board");
  board.position.set(side * hingeX, bottomY, 0);
  // 外の面：外板と同じ面・同じ法線・同じ塗り分け。
  const outer = createSideShapeGeometry(side, outline, [], 0, planScale, true);
  // 上の辺と下の辺を結ぶ平面（弦の面）＝踏面。
  const chordX = (dz: number, y: number) => {
    const low = bodySideXAt(bottomY) * planScale(dz, bottomY);
    const high = bodySideXAt(topY) * planScale(dz, topY);
    return side * (low + ((high - low) * (y - bottomY)) / (topY - bottomY));
  };
  const outerPosition = outer.getAttribute("position");
  const treadPositions: number[] = [];
  for (let index = 0; index < outerPosition.count; index += 3) {
    for (const k of [0, 2, 1]) {
      const y = outerPosition.getY(index + k);
      const dz = outerPosition.getZ(index + k);
      treadPositions.push(chordX(dz, y), y, dz);
    }
  }
  const tread = flatGeometry(treadPositions, new Array((treadPositions.length / 3) * 2).fill(0));
  // 外板の面の縁と、踏面の縁を結ぶ小口（両端は三日月形、上下の辺は厚さがほぼ 0）。外板の塗り。
  const scaleAt = planScaleFn(planScale);
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const rimPositions: number[] = [];
  const rimUvs: number[] = [];
  outline.forEach(([za, ya], index) => {
    const [zb, yb] = outline[(index + 1) % outline.length];
    const a0 = sidePoint(side, za, ya, 0, scaleAt);
    const b0 = sidePoint(side, zb, yb, 0, scaleAt);
    const a1 = [chordX(za, ya), ya, za] as const;
    const b1 = [chordX(zb, yb), yb, zb] as const;
    // 反時計回りの輪郭の外向き（面内）は (y: -dz, z: dy)。
    const want = new THREE.Vector3(0, -(zb - za), yb - ya);
    for (const tri of [[a0, b0, b1], [a0, b1, a1]]) {
      ab.set(tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]);
      ac.set(tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]);
      if (ab.cross(ac).lengthSq() < 1e-14) continue;
      (ab.dot(want) >= 0 ? tri : [tri[0], tri[2], tri[1]]).forEach((vertex) => {
        rimPositions.push(...vertex);
        rimUvs.push(...paintUv(vertex[2], vertex[1]));
      });
    }
  });
  const face = merged([outer, flatGeometry(rimPositions, rimUvs)]);
  for (const geometry of [face, tread]) geometry.translate(-side * hingeX, -bottomY, 0);
  board.add(mark(new THREE.Mesh(face, materials.body), "face"));
  board.add(mark(new THREE.Mesh(tread, materials.tread), "tread"));

  // 板の金具（軸と吊棒のピンの受け）。踏面に沿う座標（along：下の辺から、up：踏面から）で作り、しまった角へ回して
  // 板（原点＝下の辺）に付ける。
  const stowed = doorStepPoseAt(linkage, 0);
  const mechanismZ = doorStepMechanismZ(feature.width);
  const plateThickness = 0.008;
  const bracketParts: THREE.BufferGeometry[] = [];
  mechanismZ.forEach(({ rod, mechanism }) => {
    // 金具は、ピンを両側から挟む2枚の板。受梁（幅 beam.width）と吊棒の目玉の外に立つ。
    const pairs: Array<[number, number, number]> = [
      [linkage.pinAlong, mechanism, beam.width / 2 + plateThickness / 2 + 0.002],
      [linkage.pinAlong + hangerFromPivot, rod, hangerRodDiameter / 2 + plateThickness / 2 + 0.004],
    ];
    pairs.forEach(([along, dz, offset]) => {
      for (const sign of [-1, 1]) {
        bracketParts.push(box(2 * EYE_RADIUS, pinHeight + EYE_RADIUS, plateThickness, along, (pinHeight + EYE_RADIUS) / 2, dz + sign * offset));
      }
      bracketParts.push(pinAlongZ(0.008, 2 * offset + plateThickness + 0.006, along, pinHeight, dz));
    });
  });
  const brackets = merged(bracketParts.map((geometry) => geometry.toNonIndexed()));
  // 踏面に沿う座標 → 断面：along は (cos, sin)、up は (−sin, cos)。side < 0 は x を裏返す（面の向きも戻す）。
  brackets.rotateZ(linkage.stowedAngle);
  if (side < 0) mirrorX(brackets);
  board.add(mark(new THREE.Mesh(brackets, materials.steel), "brackets"));
  group.add(board);

  // 踏段受梁：先の目玉が軸のピンを抱く。しまった位置で作り、x へ滑らせる。
  const beamParts: THREE.BufferGeometry[] = [];
  const crossheadParts: THREE.BufferGeometry[] = [];
  const hangerParts: THREE.BufferGeometry[] = [];
  mechanismZ.forEach(({ rod, mechanism }) => {
    const [pivotX, pivotY] = stowed.pivot;
    beamParts.push(box(beam.length, beam.height, beam.width, pivotX - EYE_RADIUS * 0.5 - beam.length / 2, pivotY, mechanism));
    beamParts.push(pinAlongZ(EYE_RADIUS, beam.width, pivotX, pivotY, mechanism));
    // 頭：箱と、上下のころ、内へ伸びるピストン桿（しまうとシリンダの中）、吊棒のピン（頭から吊棒の面まで）。
    const [headX] = stowed.crosshead;
    crossheadParts.push(box(crosshead.length, crosshead.height - 0.012, crosshead.width, headX, railY, mechanism));
    for (const sign of [-1, 1]) crossheadParts.push(pinAlongZ(0.012, crosshead.width + 0.01, headX, railY + sign * (crosshead.height / 2 - 0.012), mechanism));
    crossheadParts.push(barAlongX(0.012, headX - crosshead.length / 2 - linkage.stroke - 0.03, headX - crosshead.length / 2, railY, mechanism));
    crossheadParts.push(pinAlongZ(0.008, Math.abs(rod - mechanism) + hangerRodDiameter + 0.012, headX, railY, (rod + mechanism) / 2));
    // 吊棒：原点が頭のピン、+x の向きに板の金具のピン。両端に目玉。
    hangerParts.push(barAlongX(hangerRodDiameter / 2, 0, hangerLength, 0, rod));
    for (const x of [0, hangerLength]) hangerParts.push(pinAlongZ(EYE_RADIUS * 0.9, hangerRodDiameter, x, 0, rod));
  });
  const sided = (parts: THREE.BufferGeometry[]) => {
    const geometry = merged(parts.map((part) => part.toNonIndexed()));
    if (side < 0) mirrorX(geometry);
    return geometry;
  };
  const beams = mark(new THREE.Mesh(sided(beamParts), materials.steel), "beams");
  const crossheads = mark(new THREE.Mesh(sided(crossheadParts), materials.steel), "crossheads");
  // 吊棒は回すので、裏返さずに作り、向きは poseDoorSteps が決める。
  const hangers = mark(new THREE.Mesh(merged(hangerParts.map((part) => part.toNonIndexed())), materials.steel), "hangers");
  group.add(beams, crossheads, hangers);
  poseDoorSteps([{ side, board, beams, crossheads, hangers, linkage }], 0, side);
  return group;
}

/** x を裏返す（面の向きも戻す）。 */
function mirrorX(geometry: THREE.BufferGeometry) {
  geometry.scale(-1, 1, 1);
  const position = geometry.getAttribute("position");
  const attributes = Object.values(geometry.attributes) as THREE.BufferAttribute[];
  for (let index = 0; index < position.count; index += 3) {
    attributes.forEach((attribute) => {
      for (let k = 0; k < attribute.itemSize; k += 1) {
        const value = attribute.getComponent(index + 1, k);
        attribute.setComponent(index + 1, k, attribute.getComponent(index + 2, k));
        attribute.setComponent(index + 2, k, value);
      }
    });
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** 動かすステップ1つ。 */
export type MovableDoorStep = {
  side: -1 | 1;
  board: THREE.Object3D;
  beams: THREE.Object3D;
  crossheads: THREE.Object3D;
  hangers: THREE.Object3D;
  linkage: DoorStepLinkage;
};

/** 編成のステップを集める。 */
export function collectDoorSteps(train: THREE.Object3D): MovableDoorStep[] {
  const steps: MovableDoorStep[] = [];
  train.traverse((object) => {
    const info = object.userData.doorStep as { side: -1 | 1; linkage: DoorStepLinkage } | undefined;
    if (!info || !(object instanceof THREE.Group)) return;
    const part = (name: string) => object.children.find((child) => child.name.endsWith(`-${name}`));
    const [board, beams, crossheads, hangers] = ["board", "beams", "crossheads", "hangers"].map(part);
    if (!board || !beams || !crossheads || !hangers) return;
    steps.push({ ...info, board, beams, crossheads, hangers });
  });
  return steps;
}

/**
 * ステップを出具合 `stepFraction`（0＝しまった、1＝出切った。シリンダの行程の割合）の姿へ置く。出るのは `openSide`
 * （車体 local の x の符号）の側だけ。速さの形（動き始めと、終わりのゆっくり）は doorControl.ts が持つ。しまうと、
 * 板の裏の機構は外から見えないので描かない。
 */
export function poseDoorSteps(steps: readonly MovableDoorStep[], stepFraction: number, openSide: -1 | 1) {
  const travelled = Math.max(0, Math.min(1, stepFraction));
  steps.forEach((step) => {
    const out = step.side === openSide ? travelled : 0;
    if (step.board.userData.doorStepOut === out) return;
    step.board.userData.doorStepOut = out;
    const { side, linkage } = step;
    const pose = doorStepPoseAt(linkage, out);
    step.board.position.set(side * pose.tip[0], pose.tip[1], 0);
    // 板は、外へ向かって上がる向き（stowedAngle）から水平へ倒れる。
    step.board.rotation.z = -side * (linkage.stowedAngle - pose.angle);
    step.beams.position.x = side * linkage.slide * out;
    step.crossheads.position.x = side * linkage.stroke * out;
    const rodAngle = Math.atan2(pose.hangerPin[1] - pose.crosshead[1], pose.hangerPin[0] - pose.crosshead[0]);
    step.hangers.position.set(side * pose.crosshead[0], pose.crosshead[1], 0);
    step.hangers.rotation.z = side > 0 ? rodAngle : Math.PI - rodAngle;
    for (const part of [step.board, step.beams, step.crossheads, step.hangers]) part.updateMatrix();
    for (const part of [step.beams, step.crossheads, step.hangers]) part.visible = out > 0;
    const brackets = step.board.children.find((child) => child.name.endsWith("-brackets"));
    if (brackets) brackets.visible = out > 0;
  });
}
