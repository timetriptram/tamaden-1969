// 沿線の「型」：場所を引数で受け取って建てる造形（線路、街灯、高架下の frontage、信号所、板張りのホームの先端）。
// 同じ形を延伸先の停留場でも使う前提で置く。場所の値（距離程・高さ）は呼ぶ側（sites/*.ts、TrainSimulator.tsx）が持つ。
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { addMesh } from "./sceneShared";
import { SPINE_LENGTH } from "./tamadenRoute";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { curveFrames, flatBottomRailParts, RAIL_TOP_Y } from "./trackGeometry.ts";
import { worldPoint, vehicleTrackPoint, orientLocalZ } from "./routeFrame";

/**
 * レールの踏面（車輪が踏む頭の上面の中央）。専用軌道・車庫・渋谷の平底レールと、
 * 併用軌道の埋め込みレールで共通。踏まれて地肌が出た鋼で、光沢がある（2026-10-30
 * 作者「踏面なので光っていてよい」）。ただ鏡ではない：細かい傷と鉄粉の膜で、
 * 以前の金属度0.92・粗さ0.24ほどは空を映さない。横（頭の角・腹・底）は錆びて鈍い
 * （railMat、埋め込みは railSteelMat）。
 */
export const RAIL_TREAD_MATERIAL = new THREE.MeshStandardMaterial({ color: 0xb2b3af, metalness: 0.85, roughness: 0.34 });

/** 線路に沿った点（距離程・横）の列から、レール面に置いた枠の列を作る。 */
export function worldTrackFrames(samples: ReadonlyArray<Readonly<{ distanceM: number; lateralM: number }>>) {
  const curve = new THREE.CatmullRomCurve3(
    samples.map(({ distanceM, lateralM }) => {
      // The terminal throat's tracks start at route -23 m, behind the datum.
      // worldPoint() clamps there, which piles every sample behind the origin
      // onto one point and leaves the platform roads with no length at all.
      const point = vehicleTrackPoint(distanceM, lateralM);
      point.y += 0.035;
      return point;
    }),
    false,
    "centripetal",
  );
  // 点はかつての丸いレールの中心（＋0.035 m）。レール面はそこから RAIL_TOP_Y − 0.035。
  return curveFrames(curve, 84, RAIL_TOP_Y - 0.035);
}

export function createWorldTrack(
  parent: THREE.Object3D,
  samples: ReadonlyArray<Readonly<{ distanceM: number; lateralM: number }>>,
  material: THREE.Material,
  name: string,
) {
  const parts = flatBottomRailParts(worldTrackFrames(samples));
  const track = addMesh(parent, parts.side, material, [0, 0, 0], [0, 0, 0], name);
  track.userData = { partClass: "depot-track-rec2", reconstructionLevel: "REC-2" };
  addMesh(track, parts.tread, RAIL_TREAD_MATERIAL, [0, 0, 0], [0, 0, 0], `${name}-tread`);
  return track;
}

/**
 * 架線の柱に付けた街灯を、部品ごとに1つの `InstancedMesh` で描く（腕と灯具の2 draw call）。
 * `lamps` は柱の中心。写真（Sassy 0114 大橋）では、腕は柱の3 mあまりの高さから
 * 柱に沿って立ち上がり、上で道の側へ曲がって、スパン線より少し下（約5.2 m）に灯具を下げる。
 * 腕は1/4の楕円を `STREET_LAMP_ARM_PIECES` 本の棒で折れ線にする。高さと張り出しは写真から
 * 読んだ宣言値。
 */
/** 架線の柱に付けた街灯の寸法（Sassy 0114から読んだ宣言値）。 */
export const STREET_LAMP = Object.freeze({
  /** 腕を柱に付ける高さ（地面から）。 */
  armFromY: 3.4,
  /** 腕の上端（地面から）。架線のスパン線（レール面から5.7 m）より下。 */
  armTopY: 5.3,
  /** 腕が柱の面から道の側へ張り出す長さ（1/4楕円の横の半径）。 */
  armReach: 1.4,
  /** 架線の柱の半径（contactLine.ts の柱は足で0.11 m、上で0.075 m）。 */
  poleRadius: 0.09,
});
const STREET_LAMP_ARM_PIECES = 6;

/** 柱から腕で道の上へ出した、縞の背板の付いた横長の道路信号（外観だけ。灯は点けない）。 */
export interface RoadSignalPlacement {
  id: string;
  distanceM: number;
  /** 柱と灯箱の横位置（route の lateral）。 */
  poleLateralM: number;
  headLateralM: number;
  /** 灯箱の中心の高さ（地面から）。 */
  headHeightM: number;
}

/** 背板の黒と白の斜め縞（Sassy 0195：右上がり）。 */
function signalPlateTexture() {
  const [width, height] = [128, 76];
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dark = ((x - y * 0.8 + 256) % 15) < 7.5;
      data.set(dark ? [28, 29, 28, 255] : [205, 202, 192, 255], (y * width + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, width, height);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 写真で読んだ道路信号（Sassy 0195、1969年5月10日）。灯箱は距離程の小さい側（渋谷の方）から来る車を向く。
 * 現示・交通の制御は無い。
 */
export function createRoadSignals(parent: THREE.Object3D, signals: readonly RoadSignalPlacement[], poleMaterial: THREE.Material) {
  if (!signals.length) return;
  const PLATE = { width: 1.5, height: 0.9 };
  const housing = new THREE.MeshStandardMaterial({ color: 0x2b302d, roughness: 0.6, metalness: 0.3 });
  const plate = new THREE.MeshStandardMaterial({ map: signalPlateTexture(), roughness: 0.7 });
  const lenses = [0x23483f, 0x5a4a20, 0x4d211d].map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.25 }));
  const poleGeometry = new THREE.CylinderGeometry(0.07, 0.1, 1, 12);
  const plateGeometry = new RoundedBoxGeometry(PLATE.width, PLATE.height, 0.05, 3, 0.024);
  const lensGeometry = new THREE.CylinderGeometry(0.125, 0.125, 0.04, 16).rotateX(Math.PI / 2);
  const visorGeometry = new THREE.CylinderGeometry(0.145, 0.145, 0.2, 14, 1, true, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2);
  const visorMaterial = housing.clone();
  visorMaterial.side = THREE.DoubleSide;
  signals.forEach((signal) => {
    const foot = worldPoint(signal.distanceM, signal.poleLateralM);
    const group = new THREE.Group();
    group.name = `road-signal-${signal.id}`;
    group.userData = { partClass: "road-signal-static", phaseImplemented: false, railwaySignal: false };
    group.position.copy(foot);
    orientLocalZ(group, worldPoint(signal.distanceM + 3, signal.poleLateralM).sub(foot));
    parent.add(group);
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      group.add(mesh);
      return mesh;
    };
    // 局所 +x は route の +lateral、局所 −z が渋谷の方。
    const headX = signal.headLateralM - signal.poleLateralM;
    const heightM = signal.headHeightM + 0.55;
    add(poleGeometry, poleMaterial, 0, heightM / 2 - 0.15, 0).scale.y = heightM + 0.3;
    for (const dy of [-0.22, 0.22]) {
      add(new THREE.CylinderGeometry(0.025, 0.025, Math.abs(headX), 8).rotateZ(Math.PI / 2), poleMaterial, headX / 2, signal.headHeightM + dy, 0);
    }
    add(plateGeometry, plate, headX, signal.headHeightM, -0.06);
    add(new RoundedBoxGeometry(1.02, 0.36, 0.2, 3, 0.05), housing, headX, signal.headHeightM, -0.16);
    lenses.forEach((material, i) => {
      // 並びは写真では読めない。日本の横型の決まりのとおり、車から見て左から青・黄・赤（道の中央の側が赤）。
      const x = headX + (1 - i) * 0.32;
      add(lensGeometry, material, x, signal.headHeightM, -0.26);
      add(visorGeometry, visorMaterial, x, signal.headHeightM, -0.35);
    });
  });
}

export function createStreetLights(
  scene: THREE.Object3D,
  lamps: ReadonlyArray<{ distance: number; lateral: number }>,
  material: THREE.Material,
  lampMaterial: THREE.Material,
) {
  const { armFromY, armReach, armTopY, poleRadius } = STREET_LAMP;
  const make = (name: string, geometry: THREE.BufferGeometry, partMaterial: THREE.Material, count: number) => {
    const mesh = new THREE.InstancedMesh(geometry, partMaterial, count);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const meshes = [
    make("street-light-arms", new THREE.CylinderGeometry(0.035, 0.035, 1, 6), material, lamps.length * STREET_LAMP_ARM_PIECES),
    // 角の丸みは1刻み（1個 108 三角形）。全部を毎コマ描くので、運転席から数画素の灯具に細かい丸みは要らない。
    make("street-light-lamps", new RoundedBoxGeometry(0.42, 0.16, 0.22, 1, 0.06), lampMaterial, lamps.length),
  ];
  // 腕の折れ線（柱の局所座標：x は道の側、y は地面から）。柱の面から立ち上がり、上で道の側へ曲がる。
  const arm = Array.from({ length: STREET_LAMP_ARM_PIECES + 1 }, (_, i) => {
    const angle = Math.PI - (i / STREET_LAMP_ARM_PIECES) * (Math.PI / 2);
    return new THREE.Vector3(poleRadius + armReach * (1 + Math.cos(angle)), armFromY + (armTopY - armFromY) * Math.sin(angle), 0);
  });
  const group = new THREE.Object3D();
  const part = new THREE.Object3D();
  group.add(part);
  const up = new THREE.Vector3(0, 1, 0);
  lamps.forEach(({ distance, lateral }, index) => {
    const p = worldPoint(distance, lateral);
    const ahead = worldPoint(Math.min(SPINE_LENGTH, distance + 2), lateral);
    group.position.copy(p);
    orientLocalZ(group, ahead.sub(p));
    // 局所 x（orientLocalZ で路線の向きへ回した座標）の正は route の −lateral。道の側は軌道の側。
    const inward = lateral > 0 ? -1 : 1;
    for (let i = 0; i < STREET_LAMP_ARM_PIECES; i += 1) {
      const a = arm[i].clone().setX(arm[i].x * inward);
      const b = arm[i + 1].clone().setX(arm[i + 1].x * inward);
      const direction = b.clone().sub(a);
      part.position.copy(a).lerp(b, 0.5);
      part.quaternion.setFromUnitVectors(up, direction.clone().normalize());
      part.scale.set(1, direction.length() + 0.03, 1);
      group.updateMatrixWorld(true);
      meshes[0].setMatrixAt(index * STREET_LAMP_ARM_PIECES + i, part.matrixWorld);
    }
    part.position.set(inward * (poleRadius + armReach + 0.1), armTopY - 0.1, 0);
    part.quaternion.identity();
    part.scale.set(1, 1, 1);
    group.updateMatrixWorld(true);
    meshes[1].setMatrixAt(index, part.matrixWorld);
  });
  meshes.forEach((mesh) => {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  });
  return meshes;
}

/**
 * 専用軌道に面する、木の柱で持ち上げた床の縁（2026-10-28、のちに北へ）。
 *
 * 前は銀座線の車庫の床の縁として南に置いたが、Sassy 0046・0047は信号所の脇から
 * 坂の上（西）を向いて撮っている（sassy の本文：「坂を上って行く後ろ姿」「遠くで口を
 * 開けているのは井の頭線のトンネル」）。右手は北で、井の頭線の駅の南の縁にあたる
 *。`side` は縁の側（+1 南、−1 北）。
 *
 * Sassy 0046・0047：床の縁は
 * - 四角い穴の並ぶブロックの透かし手すり（高さ約1 m）
 * - その上に看板の列（枠つきの板、高さ約3 m、ほぼ切れ目なく続く）と街灯。看板は北の井の頭線の
 *   ホームの客に表を向け、専用軌道には裏を見せる（字が無く、脚が手前に立ち、裏の桟が見える。
 *   2026-11-01、作者確認）
 * - 床の下は細い柱の列で、専用軌道の砕石の縁から下がる斜面に瓦礫や波板
 * - 線路脇に木の小屋と、木の台（白い手すりつき）
 * 床の高さ（`deckTopAt`、距離程ごとに変えてよい）は呼ぶ側が決め、ここでは縁に立つものを玉電の距離程に
 * 沿って置く。寸法は写真の見えからの宣言値（REC-3）。
 */
export function createTrestleFrontage(scene: THREE.Object3D, name: string, side: 1 | -1, deckTopAt: number | ((routeM: number) => number), fromM: number, toM: number, streetY: number, deckWidthAt: (routeM: number) => number = () => 4.2) {
  const group = new THREE.Group();
  group.name = name;
  group.userData = { partClass: "historical-terminal", reconstructionLevel: "REC-3" };
  scene.add(group);
  const edge = side * 5.6; // 専用軌道の砕石の縁（5.3 m）のすぐ外
  const timber = new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.9 });
  // 床の下の暗がりは光を受けない色で塗る（標準の材質では空の照り返しで青灰色に浮く）。
  const dark = new THREE.MeshBasicMaterial({ color: 0x141413 });
  const rubble = new THREE.MeshStandardMaterial({ color: 0x3f3c37, roughness: 1 });
  const boardFace = new THREE.MeshStandardMaterial({ color: 0xd6d4cc, roughness: 0.8 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x55534e, roughness: 0.6, metalness: 0.4 });
  const pale = new THREE.MeshStandardMaterial({ color: 0xc9c6bc, roughness: 0.7 });
  const parts = { deck: [] as THREE.BufferGeometry[], posts: [] as THREE.BufferGeometry[], slope: [] as THREE.BufferGeometry[], back: [] as THREE.BufferGeometry[], frames: [] as THREE.BufferGeometry[], boards: [] as THREE.BufferGeometry[], railing: [] as THREE.BufferGeometry[], lamps: [] as THREE.BufferGeometry[] };
  const place = (geometry: THREE.BufferGeometry, d: number, lateral: number, y: number) => {
    const p = worldPoint(d, lateral);
    const ahead = worldPoint(d + 1, lateral);
    geometry.rotateY(Math.atan2(ahead.x - p.x, ahead.z - p.z));
    geometry.translate(p.x, y, p.z);
    return geometry;
  };
  const deckTop = typeof deckTopAt === "number" ? () => deckTopAt : deckTopAt;
  const step = 2.4;
  for (let d = fromM; d < toM; d += step) {
    const deckTopY = deckTop(d + step / 2);
    const underside = deckTopY - 0.45;
    const rail = worldPoint(d).y + RAIL_TOP_Y;
    const slopeTop = rail - 0.2;
    const slopeFoot = Math.max(streetY, rail - 3.2);
    // 柱：床の縁の下、斜面まで。
    const postFoot = slopeTop - ((Math.abs(edge) + 0.15 - 5.3) / (9.5 - 5.3)) * (slopeTop - slopeFoot);
    if (underside - postFoot > 0.3) parts.posts.push(place(new THREE.BoxGeometry(0.16, underside - postFoot, 0.16), d, edge + side * 0.15, (underside + postFoot) / 2));
    // 斜面：砕石の縁（5.3 m）から床の下の奥へ下がる。区間ごとの傾いた板。
    const run = 9.5 - 5.3;
    const fall = slopeTop - slopeFoot;
    const sheet = new THREE.BoxGeometry(Math.hypot(run, fall), 0.2, step + 0.05);
    sheet.rotateZ(-side * Math.atan2(fall, run));
    parts.slope.push(place(sheet, d + step / 2, side * (5.3 + run / 2), (slopeTop + slopeFoot) / 2 - 0.1));
    // 奥の暗がり：斜面の下から床の裏まで（床の下は暗く、向こうは見えない）。床の奥の縁より
    // 外へは出さない。井の頭線の上り線が寄る所で、9.6 m に固定した板が井の頭線の電車の幅に
    // 約0.25 m 入っていた（2026-11-04、干渉の点検）。
    const backLateral = Math.min(9.6, Math.abs(edge) + deckWidthAt(d + step / 2));
    if (underside - slopeFoot > 0.3) parts.back.push(place(new THREE.BoxGeometry(0.2, underside - slopeFoot, step + 0.05), d + step / 2, side * backLateral, (underside + slopeFoot) / 2));
    // 床（縁から奥の井の頭線のホームの南の縁まで）。
    const deckW = deckWidthAt(d + step / 2);
    if (deckW > 0.2) parts.deck.push(place(new THREE.BoxGeometry(deckW, 0.2, step + 0.05), d + step / 2, edge + side * deckW / 2, deckTopY - 0.1));
  }
  // 床の縁の桁（薄い）と、透かしブロックの手すり。
  const railingMat = new THREE.MeshStandardMaterial({ map: openworkBlockTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 });
  for (let d = fromM; d < toM; d += 4) {
    const length = Math.min(4, toM - d);
    const deckTopY = deckTop(d + length / 2);
    parts.frames.push(place(new THREE.BoxGeometry(0.25, 0.45, length + 0.02), d + length / 2, edge + side * 0.1, deckTopY - 0.225));
    const panel = new THREE.PlaneGeometry(length, 1.0);
    // 1区画 0.4 m × 0.25 m の穴の格子。
    const uv = panel.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * (length / 0.8), uv.getY(i) * 2);
    panel.rotateY(Math.PI / 2);
    parts.railing.push(place(panel, d + length / 2, edge + side * 0.05, deckTopY + 0.5));
    parts.railing.push(place(new THREE.BoxGeometry(0.14, 0.08, length + 0.02), d + length / 2, edge + side * 0.05, deckTopY + 1.04));
  }
  // 看板の列：手すりの奥に、脚で立つ枠つきの板。表は北（井の頭線の側）、脚と裏の桟は専用軌道の側。
  const boardW = 3.9;
  const boardH = 3.0;
  for (let d = fromM + 4; d + boardW < toM - 3; d += boardW + 0.35) {
    const deckTopY = deckTop(d + boardW / 2);
    const bottom = deckTopY + 1.25;
    parts.boards.push(place(new THREE.BoxGeometry(0.05, boardH, boardW), d + boardW / 2, edge + side * 0.55, bottom + boardH / 2));
    for (const [w, h, dz, dy] of [[0.1, boardH + 0.1, -boardW / 2, 0], [0.1, boardH + 0.1, boardW / 2, 0], [0.1, 0.1, 0, boardH / 2], [0.1, 0.1, 0, -boardH / 2]] as const) {
      const g = dz === 0 ? new THREE.BoxGeometry(0.1, h, boardW) : new THREE.BoxGeometry(0.1, h, w);
      parts.frames.push(place(g, d + boardW / 2 + dz, edge + side * 0.52, bottom + boardH / 2 + dy));
    }
    // 裏の桟（横3本、縦2本）。
    for (const dy of [-0.75, 0, 0.75]) parts.frames.push(place(new THREE.BoxGeometry(0.06, 0.08, boardW), d + boardW / 2, edge + side * 0.5, bottom + boardH / 2 + dy));
    for (const dz of [-boardW / 6, boardW / 6]) parts.frames.push(place(new THREE.BoxGeometry(0.06, boardH, 0.08), d + boardW / 2 + dz, edge + side * 0.5, bottom + boardH / 2));
    // 脚は床の縁の内側を通って、斜面（地面）まで下りる。看板は床とは別に立つ（Sassy 0046）。
    const rail = worldPoint(d + boardW / 2).y + RAIL_TOP_Y;
    const slopeFoot = Math.max(streetY, rail - 3.2);
    const legFoot = rail - 0.2 - ((Math.abs(edge) + 0.4 - 5.3) / (9.5 - 5.3)) * (rail - 0.2 - slopeFoot);
    for (const dz of [-boardW / 2 + 0.3, boardW / 2 - 0.3]) {
      parts.frames.push(place(new THREE.BoxGeometry(0.1, bottom + boardH - legFoot, 0.1), d + boardW / 2 + dz, edge + side * 0.4, (legFoot + bottom + boardH) / 2));
      const brace = new THREE.BoxGeometry(0.07, 2.6, 0.07);
      brace.rotateZ(-side * 0.5);
      parts.frames.push(place(brace, d + boardW / 2 + dz, edge + side * 1.15, deckTopY + 1.1));
    }
  }
  // 街灯：床の縁から、腕を線路側へ出す（Sassy 0046の右手に2本）。
  for (const d of [toM - 28, toM - 12]) {
    const deckTopY = deckTop(d);
    parts.lamps.push(place(new THREE.CylinderGeometry(0.07, 0.1, 6.8, 8), d, edge + side * 0.9, deckTopY + 3.4));
    const arm = new THREE.BoxGeometry(1.5, 0.07, 0.07);
    parts.lamps.push(place(arm, d, edge + side * 0.2, deckTopY + 6.75));
    parts.lamps.push(place(new THREE.BoxGeometry(0.6, 0.14, 0.26), d, edge - side * 0.55, deckTopY + 6.68));
  }
  const add = (list: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    if (!list.length) return;
    const mesh = new THREE.Mesh(mergeGeometries(list)!, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add(parts.deck, timber, `${name}-deck`);
  add(parts.posts, timber, `${name}-trestle-posts`);
  add(parts.slope, rubble, `${name}-slope`);
  add(parts.back, dark, `${name}-underside-dark`);
  add(parts.frames, steel, `${name}-edge-and-board-frames`);
  add(parts.railing, railingMat, `${name}-openwork-railing`);
  add(parts.boards, boardFace, `${name}-billboards`);
  add(parts.lamps, steel, `${name}-street-lamps`);
  void pale;
  return group;
}

/** 透かしブロック（四角い穴が2段に並ぶ）。穴は透明。1枚で0.8 m × 0.5 m。 */
function openworkBlockTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 40;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#c4c1b8";
  ctx.fillRect(0, 0, 64, 40);
  ctx.clearRect(5, 5, 22, 11);
  ctx.clearRect(37, 5, 22, 11);
  ctx.clearRect(5, 24, 22, 11);
  ctx.clearRect(37, 24, 22, 11);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  return texture;
}

/**
 * 専用軌道の南の信号所と出発信号機・勾配標（2026-10-28、のちに南へ）。
 *
 * Sassy 0046・0047・0049は信号所の脇から坂の上（西）を向いて撮っている（sassy の本文）。
 * 信号所は左手、つまり南の線路わきに立つ。前は東を向いた写真と読み、北に置いていた。
 * - 位置：Sassy 0045（南のホームの西の端から西を見る）で南のホームの終わりの先、
 *   Sassy 0050（route 約78 mから東を見る）で右の手前。東の端を `eastEndM` とする（宣言値）。
 * - 信号所：モルタル塗りの平屋。線路側へ下がる片流れの屋根、東の妻（駅の側）に窓と
 *   戸口、コンクリートの踏み段、白い札が2枚（0046：「代用手信号現示位置」「軌道内通行禁止」、
 *   字は入れない）。
 * - 出発信号機：信号所の東の端の線路側に立つ白い管の柱（0047：縦に「出発」）。頭に擬宝珠形
 *   の飾り、はしごの足掛け。色灯の背板は柱の南に付き、駅の側（東）を向く。
 * - 勾配標：柱の脇の白い杭と腕木（0047：「33」）。ここから坂が始まる（縦断）。
 */
/**
 * 勾配標の字（数字だけ）。端末の書体は使わず、Sassy 0046 の字を写した太い角の丸い線で描く
 * （上・中・下の横線と、右の縦線の「3」）。他の数字が要るときは、その写真を見て足す。
 */
function gradientFigureTexture(text: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 15;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const glyphs: Record<string, (x: number) => void> = {
    "3": (x) => {
      ctx.beginPath();
      ctx.moveTo(x, 14); ctx.lineTo(x + 40, 14); ctx.lineTo(x + 40, 44); ctx.lineTo(x + 8, 46);
      ctx.moveTo(x + 40, 46); ctx.lineTo(x + 40, 82); ctx.lineTo(x, 82);
      ctx.stroke();
    },
  };
  [...text].forEach((c, i) => glyphs[c]?.(70 + i * 68));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function createPrivateTrackSignalCabin(scene: THREE.Object3D, eastEndM: number, streetY: number) {
  const group = new THREE.Group();
  group.name = "private-track-signal-cabin-1969";
  group.userData = { partClass: "historical-terminal", reconstructionLevel: "REC-3" };
  scene.add(group);
  const mortar = new THREE.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4b4945, roughness: 0.85, metalness: 0.2 });
  const white = new THREE.MeshStandardMaterial({ color: 0xe6e3da, roughness: 0.6 });
  const black = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.7 });
  // 出発信号機の灯。Sassy 0046 では下の灯が点いている（白黒なので色は写らない）。
  // 色灯式の進行は青（青緑）、上の灯は消えた赤。
  const lamp = new THREE.MeshStandardMaterial({ color: 0x7fe0bd, emissive: 0x19c890, emissiveIntensity: 2.2 });
  const unlitRed = new THREE.MeshStandardMaterial({ color: 0x3a1210, roughness: 0.3 });
  const hood = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.7, side: THREE.DoubleSide });
  // 戸の枠・框・鏡板・庇の塗り。Sassy 0046 で、モルタルの壁より少し明るい。
  const paint = new THREE.MeshStandardMaterial({ color: 0x8f8b82, roughness: 0.8 });
  const length = 5.2;
  const inner = 3.85;
  const outer = 6.85;
  const centreM = eastEndM + length / 2;
  const base = worldPoint(centreM, (inner + outer) / 2);
  const ahead = worldPoint(centreM + 1, (inner + outer) / 2);
  const floorY = worldPoint(eastEndM).y + RAIL_TOP_Y - 0.2;
  const holder = new THREE.Group();
  holder.position.set(base.x, floorY, base.z);
  holder.rotation.y = Math.atan2(ahead.x - base.x, ahead.z - base.z);
  group.add(holder);
  // holder の局所：+z が route の向き（西）。lateral → 局所 x は lx()。
  const depth = outer - inner;
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, name?: string) => {
    const o = new THREE.Mesh(g, m);
    o.castShadow = true;
    o.receiveShadow = true;
    if (name) o.name = name;
    holder.add(o);
    return o;
  };
  const lx = (lateral: number) => lateral - (inner + outer) / 2;
  const south = Math.sign(lx(outer)); // 局所 x で南の向き
  // 東の妻はSassy 0046 にほぼ正面から写るので、妻の中の寸法は、妻の2枚の札（上の札の高さ 0.64 m、
  // 約228 px/m）を物差しに写真の中で読む。写真の撮影位置の解で撮った絵は約1割小さく写るので
  //、絵どうしの重ね合わせでは値を決めない。
  // 線路側（北）の軒まで約3.4 m。屋根は片流れで、妻のけらばは南へ1 m につき約0.31 m 上がる。
  // 3寸勾配（0.3）とした。けらばの上の縁は北東の角で約3.5 m、破風板の見付けは約0.14 m。
  const wallH = 3.4;
  const roofPitch = 0.3;
  const southWallH = wallH + roofPitch * depth;
  // 足元：専用軌道の築堤の南の斜面の上。街路まで壁で下ろす。
  const foot = Math.max(0.5, floorY - streetY);
  // 壁：妻は屋根の勾配まで立ち上がる五角形。断面（局所 x・高さ）を長さの向きに押し出す。
  const gable = new THREE.Shape();
  gable.moveTo(-depth / 2, -foot);
  gable.lineTo(depth / 2, -foot);
  gable.lineTo(depth / 2, south > 0 ? southWallH : wallH);
  gable.lineTo(-depth / 2, south > 0 ? wallH : southWallH);
  gable.closePath();
  mesh(new THREE.ExtrudeGeometry(gable, { depth: length, bevelEnabled: false }).translate(0, 0, -length / 2), mortar, "signal-cabin-walls");
  // 片流れの屋根：外（南）が高く、線路側へ下がる。壁の上に載る板。線路側の軒の出はSassy 0046 で
  // 約0.15 m。南の軒の出は写真に写らず、前からの 0.45 m のまま（宣言値）。
  const eaveNorth = 0.15;
  const eaveSouth = 0.45;
  const roofThickness = 0.11;
  const vergeOverhang = 0.3;
  const slope = Math.hypot(1, roofPitch);
  const roofSpan = slope * (depth + eaveNorth + eaveSouth);
  // 屋根の板の中心：北の壁から南へ測った位置と、その下の壁の上端の高さ。
  const roofCentreFromNorth = (depth + eaveSouth - eaveNorth) / 2;
  const roofCentreX = south * (roofCentreFromNorth - depth / 2);
  const roofCentreY = wallH + roofPitch * roofCentreFromNorth;
  const onRoof = (g: THREE.BufferGeometry, lift: number) =>
    g.rotateZ(Math.atan(roofPitch) * south).translate(roofCentreX, roofCentreY + lift * slope, 0);
  mesh(onRoof(new THREE.BoxGeometry(roofSpan, roofThickness, length + vergeOverhang * 2), roofThickness / 2), roofMat, "signal-cabin-roof");
  // 東のけらばの破風板（Sassy 0046：屋根の縁の明るい帯）。上の縁を屋根の上の面にそろえる。
  const bargeH = 0.14;
  mesh(onRoof(new THREE.BoxGeometry(roofSpan, bargeH, 0.03).translate(0, 0, -(length / 2 + vergeOverhang) - 0.015), roofThickness - bargeH / 2), paint, "signal-cabin-bargeboard");
  // 東の妻の左（南）：ガラスの入った背の高い戸（Sassy 0046）。高さと幅は妻の札（約228 px/m）で読んだ。
  // - 開口は敷居 約0.6 m から 約3.06 m。右の縦枠は北東の角から約1.35 m。
  // - 上はガラス3段（1段 約0.46 m、横の桟が約2.14 m と約2.60 m）、中桟が約1.68 m、
  //   下は鏡板2枚で、あいだに縦の框が1本。写真は左の鏡板の途中で切れるので、
  //   戸はこの縦の框を中心に左右対称とした（幅 約1.24 m）。
  // - 戸の上に箱形の庇（前の面は 約3.17〜3.52 m）、戸の前に踏み段が2段。
  const east = -length / 2 - 0.01;
  const door = { rightM: inner + 1.35, widthM: 1.24, sillM: 0.6, headM: 3.06, midRailM: 1.68, muntinsM: [2.14, 2.6] };
  const doorX = lx(door.rightM) + south * door.widthM / 2;
  const doorH = door.headM - door.sillM;
  const eastBox = (w: number, h: number, t: number, x: number, y: number, m: THREE.Material, name?: string) =>
    mesh(new THREE.BoxGeometry(w, h, t).translate(x, y, east - t / 2), m, name);
  eastBox(door.widthM, doorH, 0.02, doorX, door.sillM + doorH / 2, black, "signal-cabin-door-glass");
  // 枠（縦枠・上枠）と框・桟。同じ材なので、見付けは枠 0.05 m、框 0.08 m、桟 0.03 m にそろえる。
  const frameW = 0.05;
  const stileW = 0.08;
  const muntinW = 0.03;
  for (const side of [-1, 1]) {
    eastBox(frameW, doorH + frameW, 0.06, doorX + side * (door.widthM / 2 + frameW / 2), door.sillM + (doorH + frameW) / 2, paint);
    eastBox(stileW, doorH, 0.05, doorX + side * (door.widthM / 2 - stileW / 2), door.sillM + doorH / 2, paint);
  }
  eastBox(door.widthM, frameW, 0.06, doorX, door.headM + frameW / 2, paint);
  eastBox(door.widthM, stileW, 0.05, doorX, door.headM - stileW / 2, paint);
  for (const y of door.muntinsM) eastBox(door.widthM, muntinW, 0.05, doorX, y, paint);
  eastBox(door.widthM, 0.09, 0.05, doorX, door.midRailM, paint);
  eastBox(door.widthM, 0.11, 0.05, doorX, door.sillM + 0.055, paint);
  eastBox(stileW, door.midRailM - door.sillM, 0.05, doorX, (door.midRailM + door.sillM) / 2, paint);
  eastBox(door.widthM, door.midRailM - door.sillM, 0.035, doorX, (door.midRailM + door.sillM) / 2, paint, "signal-cabin-door-panels");
  // 庇：戸の幅より左右に約0.28 m ずつ広い箱（右の端は北東の角から約1.07 m。出は写真で読めず 0.5 m とした宣言値）。
  const doorHood = { bottomM: 3.17, topM: 3.52, projectionM: 0.5, sideM: 0.28 };
  mesh(new THREE.BoxGeometry(door.widthM + doorHood.sideM * 2, doorHood.topM - doorHood.bottomM, doorHood.projectionM)
    .translate(doorX, (doorHood.topM + doorHood.bottomM) / 2, east - doorHood.projectionM / 2), paint, "signal-cabin-door-hood");
  // 踏み段：戸の前の上の段（天端 約0.3 m）と、その北の、妻の右の前の下の段（天端 約0.07 m）。
  const stepDepth = 0.7;
  const upperStep = { topM: 0.3, sideM: 0.25 };
  const lowerStepTopM = 0.07;
  mesh(new THREE.BoxGeometry(door.widthM + upperStep.sideM * 2, upperStep.topM + 0.2, stepDepth)
    .translate(doorX, (upperStep.topM - 0.2) / 2, east - stepDepth / 2), mortar, "signal-cabin-step");
  const lowerNorth = lx(inner) - south * 0.1;
  const lowerSouth = doorX - south * (door.widthM / 2 + upperStep.sideM);
  mesh(new THREE.BoxGeometry(Math.abs(lowerSouth - lowerNorth), lowerStepTopM + 0.2, stepDepth + 0.1)
    .translate((lowerSouth + lowerNorth) / 2, (lowerStepTopM - 0.2) / 2, east - (stepDepth + 0.1) / 2), mortar, "signal-cabin-step-lower");
  // 札：上は縦長（中心約2.7 m、高さ約0.64 m）、下は中心約1.85 m・高さ約0.45 m。
  // 横の位置は、戸と同じ物差しで、北東の角から上の札の中心まで約0.79 m、下の札の中心まで約0.36 m。
  mesh(new THREE.BoxGeometry(0.2, 0.64, 0.02).translate(lx(inner + 0.79), 2.7, east - 0.01), white);
  mesh(new THREE.BoxGeometry(0.25, 0.45, 0.02).translate(lx(inner + 0.36), 1.85, east - 0.01), white);
  // 線路側の壁の窓（信号所から線路を見る、Sassy 0047）。Sassy 0046 で、北東の角に近い窓の窓台が約2.05 m、
  // 上の縁が約3.0 m（戸の敷居が0.6 m で、床が上がっている）。壁に沿う長さは写真で読めず、前からの 3.2 m。
  const trackWindow = { sillM: 2.05, headM: 3.0, lengthM: 3.2 };
  mesh(new THREE.BoxGeometry(0.04, trackWindow.headM - trackWindow.sillM, trackWindow.lengthM)
    .translate(lx(inner) - south * 0.01, (trackWindow.headM + trackWindow.sillM) / 2, 0.2), black, "signal-cabin-track-window");
  // 出発信号機。
  const mast = new THREE.Group();
  // Sassy 0046：背板の下の縁が信号所の屋根の妻に隠れるので、柱は東の妻より西（奥）、北の壁の脇に立つ。
  const mp = worldPoint(eastEndM + 0.7, 3.3);
  mast.position.set(mp.x, floorY, mp.z);
  mast.rotation.y = holder.rotation.y;
  group.add(mast);
  const put = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(g, m); o.castShadow = true; mast.add(o); return o; };
  // Sassy 0046 の寸法は、柱の根元の行の線路の幅（軌間1372 mm、約225 px/m）を物差しに読む。
  // 柱は根元から頭の尖りまで約4.6 m、太さ約0.12 m。
  put(new THREE.CylinderGeometry(0.055, 0.065, 4.35, 12).translate(0, 4.35 / 2, 0), white);
  put(new THREE.SphereGeometry(0.08, 10, 8).translate(0, 4.38, 0), white);
  put(new THREE.ConeGeometry(0.09, 0.24, 12).translate(0, 4.5, 0), white);
  for (let y = 1.2; y < 3.9; y += 0.38) put(new THREE.BoxGeometry(0.3, 0.025, 0.025).translate(0, y, 0.08), black);
  put(new THREE.BoxGeometry(0.14, 0.6, 0.02).translate(0, 2.6, -0.08), white);
  // 背板と2灯。柱の南に付き、東（−z）を向く。Sassy 0046：背板は上下が半円の小判形で、
  // 縁が柱に接する。灯の中心は約3.8 m と約4.1 m（間隔約0.28 m）、背板の幅約0.65 m、
  // 上の縁は約4.4 m（下の縁は信号所の屋根に隠れるので、上と対称とした宣言値）。
  const plateW = 0.33;
  const plateX = south * (0.06 + plateW);
  const plateY = 3.96;
  const plate = new THREE.Shape();
  plate.absarc(0, 0.14, plateW, 0, Math.PI, false);
  plate.absarc(0, -0.14, plateW, Math.PI, Math.PI * 2, false);
  plate.closePath();
  put(new THREE.ExtrudeGeometry(plate, { depth: 0.04, bevelEnabled: false, curveSegments: 24 }).translate(plateX, plateY, -0.08), black);
  for (const [y, lens] of [[plateY - 0.14, lamp], [plateY + 0.14, unlitRed]] as const) {
    put(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 20).rotateX(Math.PI / 2).translate(plateX, y, -0.095), lens);
    put(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 20, 1, true).rotateX(Math.PI / 2).translate(plateX, y, -0.17), hood);
  }
  put(new THREE.BoxGeometry(0.3, 0.05, 0.05).translate(south * 0.15, plateY, 0), black);
  // 転てつてこ（Sassy 0046：信号所の脇、南の線の外の、地面から斜めに立つ黒い棒と重り）。
  // 渡り線（route 53〜75 m）の西の端の分岐を手で切り換える。位置と寸法は宣言値。
  {
    const lever = new THREE.Group();
    const lp = worldPoint(eastEndM - 1.4, 2.95);
    lever.position.set(lp.x, worldPoint(eastEndM - 1.4).y + RAIL_TOP_Y - 0.15, lp.z);
    lever.rotation.y = holder.rotation.y;
    group.add(lever);
    const iron = new THREE.MeshStandardMaterial({ color: 0x2a2826, roughness: 0.7, metalness: 0.4 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(g, m); o.castShadow = true; lever.add(o); };
    add(new THREE.BoxGeometry(0.35, 0.22, 0.9).translate(0, 0.11, 0), iron);
    const bar = new THREE.CylinderGeometry(0.025, 0.025, 1.1, 8).translate(0, 0.55, 0);
    bar.rotateX(0.5);
    add(bar.translate(0, 0.15, 0), iron);
    add(new THREE.BoxGeometry(0.16, 0.16, 0.16).translate(0, 0.45, -0.55), iron);
    add(new THREE.BoxGeometry(0.22, 0.16, 0.02).translate(0, 0.62, 0.42), white);
  }
  // 勾配標（Sassy 0046）：頭の尖った白い杭に、線路と反対の側（南）へ出た白い腕木。
  // 腕木は東を向き、先が上がる。字は黒の「33」（‰）。写真では柱の奥（西）に立ち、字の端が柱に隠れる。
  const postX = -south * 0.4;
  const postZ = 0.7;
  put(new THREE.BoxGeometry(0.12, 1.0, 0.12).translate(postX, 0.5, postZ), white);
  put(new THREE.ConeGeometry(0.085, 0.1, 4).rotateY(Math.PI / 4).translate(postX, 1.05, postZ), white);
  const armLength = 0.55;
  const tilt = south * 0.3;
  const armAt = (g: THREE.BufferGeometry) => g.translate(south * armLength / 2, 0, 0).rotateZ(tilt).translate(postX + south * 0.06, 0.86, postZ);
  put(armAt(new THREE.BoxGeometry(armLength, 0.2, 0.04)), white);
  const figure = new THREE.Mesh(new THREE.PlaneGeometry(armLength * 0.8, 0.16).rotateY(Math.PI), new THREE.MeshStandardMaterial({ map: gradientFigureTexture("33"), transparent: true, roughness: 0.8 }));
  armAt(figure.geometry.translate(0, 0, -0.021));
  mast.add(figure);
  return group;
}

/** ホームの上屋の西の端（ホームはそこから先も、上屋の無い板張りで続くことがある）。 */
export const platformCanopyEndM = (p: { toRouteM: number; canopyToRouteM?: number }) => p.canopyToRouteM ?? p.toRouteM;

/**
 * 上屋の先の板張りのホーム（北のホーム）。Sassy 0050の左手前・0049の右手前：
 * 板の床、外の縁に白っぽい木の柵（柱は約1 m おき、横木2段）、床の下は木の枠。
 * 寸法は写真の見えからの宣言値。
 */
export function createPlankPlatformEnd(
  hall: THREE.Object3D,
  given: { id: string; centerLateralM: number; widthM: number; plankWidthM?: number; toRouteM: number; canopyToRouteM?: number },
  hallAnchorM: number,
  platformTopM: number,
  floorAboveStreetM: number,
  heightAt: (routeM: number) => number,
) {
  const plank = new THREE.MeshStandardMaterial({ color: 0x8d8678, roughness: 0.95 });
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0xcfcabd, roughness: 0.85 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3e362e, roughness: 0.9 });
  // 板張りの部分は、上屋の下のホームと線路側の縁をそろえ、幅だけ別に持てる（plankWidthM）。
  const side = Math.sign(given.centerLateralM);
  const plankWidthM = given.plankWidthM ?? given.widthM;
  const p = { ...given, widthM: plankWidthM, centerLateralM: given.centerLateralM - side * given.widthM / 2 + side * plankWidthM / 2 };
  const from = platformCanopyEndM(p);
  const outer = p.centerLateralM + Math.sign(p.centerLateralM) * p.widthM / 2;
  const deck: THREE.BufferGeometry[] = [];
  const fence: THREE.BufferGeometry[] = [];
  const frame: THREE.BufferGeometry[] = [];
  const step = 2;
  for (let d = from; d < p.toRouteM - 1e-6; d += step) {
    const len = Math.min(step, p.toRouteM - d);
    const zc = d + len / 2 - hallAnchorM;
    const top = platformTopM + heightAt(d + len / 2);
    deck.push(new THREE.BoxGeometry(p.widthM, 0.08, len + 0.01).translate(p.centerLateralM, top - 0.04, zc));
    // 床の下の木の枠（縁の幕板と、街路まで下りる柱）。
    frame.push(new THREE.BoxGeometry(p.widthM, 0.35, 0.12).translate(p.centerLateralM, top - 0.25, zc));
    frame.push(new THREE.BoxGeometry(0.14, floorAboveStreetM + top, 0.14).translate(outer - Math.sign(outer) * 0.2, (top - floorAboveStreetM) / 2, zc));
    frame.push(new THREE.BoxGeometry(0.06, 0.4, len + 0.01).translate(outer, top - 0.25, zc));
    for (let k = 0; k < len; k += 1) fence.push(new THREE.BoxGeometry(0.09, 1.1, 0.09).translate(outer - Math.sign(outer) * 0.05, top + 0.55, zc - len / 2 + k));
    for (const y of [0.55, 1.05]) fence.push(new THREE.BoxGeometry(0.05, 0.1, len + 0.01).translate(outer - Math.sign(outer) * 0.05, top + y, zc));
  }
  const add = (list: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(mergeGeometries(list)!, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    hall.add(mesh);
  };
  add(deck, plank, `tamaden-terminal-plank-platform-${p.id}`);
  add(fence, fenceMat, `tamaden-terminal-plank-platform-fence-${p.id}`);
  add(frame, frameMat, `tamaden-terminal-plank-platform-frame-${p.id}`);
}
