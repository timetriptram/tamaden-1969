import * as THREE from "three";

import {
  BODY_SECTION_TOP_Y,
  FRONT_CONNECTION_BOARD,
  FRONT_FITTINGS,
  NOSE_LOWER_RADIUS,
  bodySideXAt,
  bodySurfaceStationAt,
  frontWindowGlassCorners3D,
  noseSurfaceDepthAt,
  noseSurfaceNormalAt,
} from "./deha200Geometry.ts";

/*
 * デハ200の前面の灯の筒・取手・蓋・ワイパー（2026-10-22）。寸法の出典は
 * deha200Geometry.ts の FRONT_FITTINGS。
 *
 * 座標は「前面の座標」：原点は平端面（noseBaseZ）の中心のレール面、x は向かって右
 * （運転台の側）、y はレール面からの高さ、z は平端面から前への張り出し
 * （noseSurfaceDepthAt と同じ）。呼び出し側が車体の向きへ回して置く（第1車体は
 * y軸まわりに180°）。
 */

export type FrontLampSpec = { readonly x: number; readonly y: number; readonly length: number };

export type FrontFittingMaterials = {
  /** その場所の車体の塗り（緑かクリーム）。灯の筒と縁、取手もこの塗り（保存車のカラー写真）。 */
  paintAt: (x: number, y: number) => THREE.Material;
  /** 屋根の色（上屋根と同じ色）。屋根肩の取手に使う。 */
  roof: THREE.Material;
  metal: THREE.Material;
  /** 尾灯の赤いレンズ・額の標識灯の、消えた暗い青紫のレンズ。 */
  tailLens: THREE.Material;
  markerLens: THREE.Material;
  /** 前照灯：透明なレンズ（平面のuvで横の刻み）、奥の反射鏡、電球。薄く点いている。 */
  headlampGlass: THREE.Material;
  headlampReflector: THREE.Material;
  headlampBulb: THREE.Material;
  dark: THREE.Material;
  /** 連結板の字の面（「連結2人のり」）と、箱の枠の塗り。 */
  connectionBoardFace: THREE.Material;
  connectionBoardFrame: THREE.Material;
};

/** 連結板の位置と大きさ（前面の座標、x は向かって右）。 */
export type ConnectionBoardSpec = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

type V3 = THREE.Vector3;

const surfacePoint = (x: number, y: number, lift = 0) => {
  const [nx, ny, nz] = noseSurfaceNormalAt(1, x, y);
  return new THREE.Vector3(x, y, noseSurfaceDepthAt(x, y)).add(new THREE.Vector3(nx, ny, nz).multiplyScalar(lift));
};

const surfaceNormal = (x: number, y: number) => new THREE.Vector3(...noseSurfaceNormalAt(1, x, y));

/** 円板の縁で外板が最も前へ出る張り出し（筒の前の面が外板に埋もれない深さ）。 */
function maxSkinDepthOverDisc(x: number, y: number, radius: number) {
  let max = noseSurfaceDepthAt(x, y);
  for (let step = 0; step < 32; step += 1) {
    const angle = (step / 32) * Math.PI * 2;
    max = Math.max(max, noseSurfaceDepthAt(x + radius * Math.cos(angle), y + radius * Math.sin(angle)));
  }
  return max;
}

/**
 * 外板の内側へ入った点を外板のすぐ外へ出す。灯の筒は外板へ入り込むが、外板には厚みが無く
 * 内張りと同じ面なので、入り込んだ部分は運転台の中から見えてしまう。
 */
function keepOutsideSkin(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    const y = position.getY(index);
    if (y >= BODY_SECTION_TOP_Y || Math.abs(x) >= bodySideXAt(y)) continue;
    const skin = noseSurfaceDepthAt(x, y) + 0.004;
    if (position.getZ(index) < skin) position.setZ(index, skin);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 筒の胴（半径一定）を4 cmごとに刻んだ profile の点（from の次から to まで）。長い一枚の面のままだと、
 * 外板の中から外板の上へ出した点どうしを結ぶ弦が、曲がった額の内側を通って運転台から見える。
 */
function straightRun(radius: number, from: number, to: number): Array<[number, number]> {
  const steps = Math.max(1, Math.ceil((to - from) / 0.04));
  return Array.from({ length: steps }, (_, index) => [radius, from + ((index + 1) / steps) * (to - from)] as [number, number]);
}

/** 正面から見た平面の uv（半径 radius の円が 0〜1 に入る）。灯の面の模様を正面から張る。 */
function withPlanarUv(geometry: THREE.BufferGeometry, radius: number) {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  for (let index = 0; index < position.count; index += 1) {
    uv.setXY(index, 0.5 + position.getX(index) / (2 * radius), 0.5 + position.getY(index) / (2 * radius));
  }
  return geometry;
}

/** 軸を前（+z）へ向けた回転体。profile は [半径, 前への位置]。 */
function lathe(profile: Array<[number, number]>, segments = 24) {
  const geometry = new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), segments);
  // rotateX(+90°) は +y を +z へ移す。profile は外へ出る向きの順（半径か前への位置が
  // 増える向き）に並べると、面が外を向く。
  geometry.rotateX(Math.PI / 2);
  return geometry;
}

/**
 * 灯の筒。前の面は立った平面（形式図の正面図・側面図とも面が正面を向く）で、筒は後ろへ
 * 伸びて丸く閉じ、外板の中へ入る。外板が横・下へ逃げる側では筒の胴が外板から出て見える
 * （側面図の「D」、Sassy 0070・0110の太い縁の台）。
 */
function addLampPod(group: THREE.Group, materials: FrontFittingMaterials, lamp: FrontLampSpec) {
  const { radius, innerRingRadius } = FRONT_FITTINGS.lampPod;
  // 前の面は、円板の縁のどこでも外板より12 mm前（縁の輪の後ろの端が外板より6 mm前に残る。
  // 外板に埋まると運転台の中から輪の弧が見える）。形式図の側面図の面の位置（尾灯で車端から
  // 0.25 m、標識灯で0.61 m）は、いまの外板ではその縁の上・内側を外板に埋めるので採らない。
  const front = maxSkinDepthOverDisc(lamp.x, lamp.y, radius + 0.002) + 0.012;
  const rear = front - lamp.length;
  const tail = Math.min(0.09, lamp.length * 0.45);
  const body: Array<[number, number]> = [];
  for (let step = 0; step <= 8; step += 1) {
    const angle = (step / 8) * (Math.PI / 2);
    body.push([radius * Math.sin(angle) + 1e-4, rear + tail * (1 - Math.cos(angle))]);
  }
  body.push(...straightRun(radius, rear + tail, front - 0.004), [radius - 0.006, front]);
  const paint = materials.paintAt(lamp.x, lamp.y);
  const pod = new THREE.Mesh(keepOutsideSkin(lathe(body).translate(lamp.x, lamp.y, 0)), paint);
  pod.userData.partClass = "front-lamp-pod";
  group.add(pod);

  // 縁（Sassy 0070：外の太い輪にねじ、内の一段高い輪）。保存車のカラー写真では縁も筒と同じ塗り
  // （額は緑、裾はクリーム）。
  const bezel = new THREE.Mesh(lathe([
    [radius + 0.002, front - 0.006],
    [radius + 0.002, front + 0.008],
    [radius - 0.008, front + 0.014],
    [innerRingRadius + 0.012, front + 0.014],
    [innerRingRadius + 0.006, front + 0.026],
    [innerRingRadius - 0.002, front + 0.026],
    [innerRingRadius - 0.006, front + 0.016],
    [innerRingRadius - 0.0061, front + 0.012],
  ]), paint);
  bezel.position.set(lamp.x, lamp.y, 0);
  bezel.userData.partClass = "front-lamp-bezel";
  group.add(bezel);
  const lensProfile: Array<[number, number]> = [];
  const lensRadius = innerRingRadius - 0.006;
  for (let step = 0; step <= 8; step += 1) {
    const angle = (step / 8) * (Math.PI / 2);
    lensProfile.push([lensRadius * Math.cos(angle) + (step === 8 ? 0 : 1e-4), front + 0.012 + 0.022 * Math.sin(angle)]);
  }
  // 縁から頂へ（この順で面が前を向く）。
  // 尾灯（裾）は赤いレンズ（保存車のカラー写真）、額の標識灯は消えた暗い青紫。
  const lens = new THREE.Mesh(lathe(lensProfile), lamp.y < 1.5 ? materials.tailLens : materials.markerLens);
  lens.position.set(lamp.x, lamp.y, 0);
  group.add(lens);
  const screwRingRadius = (radius - 0.008 + innerRingRadius + 0.012) / 2;
  for (let index = 0; index < 8; index += 1) {
    const angle = (index / 8) * Math.PI * 2 + Math.PI / 8;
    const screw = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 6, 3), paint);
    screw.position.set(lamp.x + screwRingRadius * Math.cos(angle), lamp.y + screwRingRadius * Math.sin(angle), front + 0.014);
    screw.scale.z = 0.5;
    group.add(screw);
  }
}

/**
 * 前照灯。車体と同じ緑の筒が額から突き出し、上端は水平に後ろへ続いて屋根の頂へ入る
 * （形式図の側面図、保存車のカラー写真）。面の縁は塗りの唇で、その内に細い金属の輪とレンズ。
 */
function addHeadlamp(group: THREE.Group, materials: FrontFittingMaterials) {
  const { y, radius, lensRadius, faceStationFromTip, housingEndStationFromTip } = FRONT_FITTINGS.headlamp;
  const face = NOSE_LOWER_RADIUS - faceStationFromTip;
  const rear = NOSE_LOWER_RADIUS - housingEndStationFromTip;
  const tail = 0.06;
  const profile: Array<[number, number]> = [];
  for (let step = 0; step <= 6; step += 1) {
    const angle = (step / 6) * (Math.PI / 2);
    profile.push([radius * Math.sin(angle) + 1e-4, rear + tail * (1 - Math.cos(angle))]);
  }
  // 唇は前へ向いた平らな輪で、その内側は少し奥へ入る（レンズは唇より奥）。
  profile.push(...straightRun(radius, rear + tail, face - 0.01), [radius - 0.006, face], [lensRadius + 0.014, face], [lensRadius + 0.008, face - 0.014]);
  const housing = new THREE.Mesh(keepOutsideSkin(lathe(profile, 32).translate(0, y, 0)), materials.paintAt(0, y));
  housing.userData.partClass = "front-headlamp-housing";
  group.add(housing);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(lensRadius + 0.004, 0.0055, 6, 32), materials.metal);
  ring.position.set(0, y, face - 0.013);
  group.add(ring);
  // 反射鏡：レンズの奥の浅い椀（内側が前を向く）。縁から中心へ、奥へ下がる順に並べる。
  const reflectorProfile: Array<[number, number]> = [];
  for (let step = 0; step <= 10; step += 1) {
    const t = 1 - step / 10;
    reflectorProfile.push([lensRadius * t + (step === 10 ? 0 : 1e-4), face - 0.02 - 0.075 * (1 - t * t)]);
  }
  const reflector = new THREE.Mesh(withPlanarUv(lathe(reflectorProfile, 32), lensRadius).translate(0, y, 0), materials.headlampReflector);
  reflector.userData.partClass = "front-headlamp-reflector";
  group.add(reflector);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.022, 16, 12), materials.headlampBulb);
  bulb.position.set(0, y, face - 0.06);
  group.add(bulb);
  // レンズ：透明な浅い円蓋。横の刻み（Sassy 0070のレンズの上の横縞）は平面のuvで張る。
  const lensProfile: Array<[number, number]> = [];
  for (let step = 0; step <= 10; step += 1) {
    const angle = (step / 10) * (Math.PI / 2);
    lensProfile.push([lensRadius * Math.cos(angle) + (step === 10 ? 0 : 1e-4), face - 0.016 + 0.02 * Math.sin(angle)]);
  }
  const lens = new THREE.Mesh(withPlanarUv(lathe(lensProfile, 32), lensRadius).translate(0, y, 0), materials.headlampGlass);
  lens.userData.partClass = "front-headlamp-lens";
  // 透明なので、奥の反射鏡と電球の後に描く。
  lens.renderOrder = 1;
  group.add(lens);
}

/** 額の屋根の色の範囲の下の縁の高さ（正面図の一点鎖線、x は向かって右からの絶対値）。 */
export function foreheadRoofCapBoundaryY(x: number) {
  const points = FRONT_FITTINGS.foreheadRoofCap.boundary;
  const ax = Math.abs(x);
  if (ax <= points[0][0]) return points[0][1];
  for (let index = 1; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    if (ax <= x1) {
      const [x0, y0] = points[index - 1];
      return y0 + ((ax - x0) / (x1 - x0)) * (y1 - y0);
    }
  }
  return points[points.length - 1][1];
}

/**
 * 額の屋根の色の範囲を、外板の網目を分ける形で返す（noseShell の paintRegions、片側ぶん）。
 * 下の縁は正面図の一点鎖線、後ろの縁はルーバーの前端の位置（車端から rearStationFromTip。上屋根は
 * 車端から 1.0 m〜で、その下へ入る）。`levels` は一点鎖線の折れ点の高さ：網目がその高さに線を持てば、
 * 縁は折れ線の上にちょうど載る。
 * 2026-12-19 まで、この色は外板から 8 mm 浮かせた別の面（膜）で重ねていた。塗り分けは色の話で、
 * 面を別に持つ理由が無い（作者指摘。前面のクリームと同じ直し）。
 */
export function foreheadRoofCapBands() {
  const { boundary, rearStationFromTip } = FRONT_FITTINGS.foreheadRoofCap;
  const [flatX, flatY] = boundary[0];
  const bottomY = boundary[boundary.length - 1][1];
  /** 一点鎖線が高さ y を通る x（中心から外へ下がる）。 */
  const boundaryXAt = (y: number) => {
    for (let index = 1; index < boundary.length; index += 1) {
      const [x0, y0] = boundary[index - 1];
      const [x1, y1] = boundary[index];
      if (y <= y0 && y >= y1) return y0 === y1 ? x0 : x0 + ((x1 - x0) * (y0 - y)) / (y0 - y1);
    }
    return y > flatY ? flatX : boundary[boundary.length - 1][0];
  };
  const bands = [
    { bottom: bottomY, top: flatY, xRangeAt: (y: number) => [boundaryXAt(y), Infinity] as const, rearStation: rearStationFromTip, detached: true },
    { bottom: flatY, top: BODY_SECTION_TOP_Y, xRangeAt: () => [0, Infinity] as const, rearStation: rearStationFromTip, detached: true },
  ];
  return { bands, levels: boundary.map(([, y]) => y) };
}

/**
 * 連結板（「連結2人のり」）：平らな箱で、上の両端の小さな金具（付け根）で外板に留まる。外板は
 * 外側へ回り込んで後ろへ下がるので、箱の外の端ほど外板から浮く（作者が撮った保存車の写真4・保存車の写真・
 * Sassy 0070で箱の側面が見える）。旧実装は板を外板の曲面に沿わせて曲げていた（2026-10-24 作者指摘
 * 「連結二人のりの板は付け根がある」）。枠の幅と箱の奥行きは写真の見かけ（推定）。
 */
const CONNECTION_BOARD_DEPTH = 0.04;
const CONNECTION_BOARD_FRAME = 0.022;
/** 箱の内の字の面の大きさ（箱 FRONT_CONNECTION_BOARD から枠を除いた分）。 */
export const CONNECTION_BOARD_FACE = Object.freeze({
  width: FRONT_CONNECTION_BOARD.width - 2 * CONNECTION_BOARD_FRAME,
  height: FRONT_CONNECTION_BOARD.height - 2 * CONNECTION_BOARD_FRAME,
});
function addConnectionBoard(group: THREE.Group, materials: FrontFittingMaterials, board: ConnectionBoardSpec) {
  const normal = surfaceNormal(board.x, board.y);
  const right = new THREE.Vector3(1, 0, 0).addScaledVector(normal, -normal.x).normalize();
  const up = new THREE.Vector3().crossVectors(normal, right).normalize();
  const centre = surfacePoint(board.x, board.y, 0);
  // 箱の背の面：箱の輪郭の内のどこでも外板より前（外板が平面より前へ出る分だけ下げない）。
  let backOffset = 0.004;
  for (let i = 0; i <= 8; i += 1) {
    for (let j = 0; j <= 4; j += 1) {
      const p = centre.clone().addScaledVector(right, (i / 8 - 0.5) * board.width).addScaledVector(up, (j / 4 - 0.5) * board.height);
      const skin = new THREE.Vector3(p.x, p.y, noseSurfaceDepthAt(p.x, p.y));
      backOffset = Math.max(backOffset, skin.sub(centre).dot(normal) + 0.004);
    }
  }
  const basis = new THREE.Matrix4().makeBasis(right, up, normal);
  const place = (geometry: THREE.BufferGeometry, offset: number) => {
    geometry.applyMatrix4(basis);
    geometry.translate(centre.x + normal.x * offset, centre.y + normal.y * offset, centre.z + normal.z * offset);
    return geometry;
  };
  const box = new THREE.Mesh(place(new THREE.BoxGeometry(board.width, board.height, CONNECTION_BOARD_DEPTH), backOffset + CONNECTION_BOARD_DEPTH / 2), materials.connectionBoardFrame);
  box.userData.partClass = "front-connection-board";
  group.add(box);
  const face = new THREE.Mesh(
    place(new THREE.PlaneGeometry(board.width - 2 * CONNECTION_BOARD_FRAME, board.height - 2 * CONNECTION_BOARD_FRAME), backOffset + CONNECTION_BOARD_DEPTH + 0.001),
    materials.connectionBoardFace,
  );
  face.userData.partClass = "front-connection-board-face";
  group.add(face);
  // 付け根：箱の上の両端から外板へ下りる小さな金具（作者が撮った保存車の写真4）。
  ([-1, 1] as const).forEach((end) => {
    const along = end * (board.width / 2 - 0.03);
    const top = centre.clone().addScaledVector(right, along).addScaledVector(up, board.height / 2 + 0.008);
    const skinDepth = noseSurfaceDepthAt(top.x, top.y);
    const reach = Math.max(0.01, top.clone().addScaledVector(normal, backOffset + CONNECTION_BOARD_DEPTH * 0.6).sub(new THREE.Vector3(top.x, top.y, skinDepth)).dot(normal));
    const mount = new THREE.Mesh(
      place(new THREE.BoxGeometry(0.024, 0.016, reach), 0).translate(
        right.x * along + up.x * (board.height / 2 + 0.008) + normal.x * (backOffset + CONNECTION_BOARD_DEPTH * 0.6 - reach / 2),
        right.y * along + up.y * (board.height / 2 + 0.008) + normal.y * (backOffset + CONNECTION_BOARD_DEPTH * 0.6 - reach / 2),
        right.z * along + up.z * (board.height / 2 + 0.008) + normal.z * (backOffset + CONNECTION_BOARD_DEPTH * 0.6 - reach / 2),
      ),
      materials.connectionBoardFrame,
    );
    mount.userData.partClass = "front-connection-board-mount";
    group.add(mount);
  });
}

/** 丸棒を曲げた取手。両脚は外板の法線に沿って立ち、端は外板の中へ入る。 */
function addBentHandle(
  group: THREE.Group,
  material: THREE.Material,
  ends: [{ x: number; y: number }, { x: number; y: number }],
  standoff: number = FRONT_FITTINGS.handleStandoff,
) {
  const barRadius = FRONT_FITTINGS.handleBarRadius;
  const bend = 0.016;
  const [a, b] = ends;
  const baseA = surfacePoint(a.x, a.y, 0.001);
  const baseB = surfacePoint(b.x, b.y, 0.001);
  const topA = surfacePoint(a.x, a.y, standoff);
  const topB = surfacePoint(b.x, b.y, standoff);
  const along = topB.clone().sub(topA).normalize();
  const path = new THREE.CurvePath<V3>();
  const legA = topA.clone().sub(baseA).normalize();
  const legB = topB.clone().sub(baseB).normalize();
  path.add(new THREE.LineCurve3(baseA, topA.clone().addScaledVector(legA, -bend)));
  path.add(new THREE.QuadraticBezierCurve3(topA.clone().addScaledVector(legA, -bend), topA, topA.clone().addScaledVector(along, bend)));
  path.add(new THREE.LineCurve3(topA.clone().addScaledVector(along, bend), topB.clone().addScaledVector(along, -bend)));
  path.add(new THREE.QuadraticBezierCurve3(topB.clone().addScaledVector(along, -bend), topB, topB.clone().addScaledVector(legB, -bend)));
  path.add(new THREE.LineCurve3(topB.clone().addScaledVector(legB, -bend), baseB));
  const handle = new THREE.Mesh(new THREE.TubeGeometry(path, 16, barRadius, 6, false), material);
  handle.userData.partClass = "front-handle";
  group.add(handle);
  return handle;
}

/** 外板に沿わせた薄い板（中心で外板の接平面に置く）。 */
function addSurfacePlate(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, lift: number) {
  const plate = new THREE.Mesh(geometry, material);
  plate.position.copy(surfacePoint(x, y, lift));
  plate.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), surfaceNormal(x, y));
  group.add(plate);
  return plate;
}

/** 運転台の側の窓のガラスの面上の点（ガラスから lift だけ前）。 */
function glassPoint(x: number, y: number, lift: number) {
  const corners = frontWindowGlassCorners3D(1).map(({ x: cx, y: cy, z }) => new THREE.Vector3(cx, cy, z));
  const normal = corners[1].clone().sub(corners[0]).cross(corners[3].clone().sub(corners[0])).normalize();
  if (normal.z < 0) normal.negate();
  // 面の式 normal·(p − c0) = 0 を z について解く。
  const z = corners[0].z - (normal.x * (x - corners[0].x) + normal.y * (y - corners[0].y)) / normal.z;
  return new THREE.Vector3(x, y, z).addScaledVector(normal, lift);
}

/** 高さ y で車端から station の外板の横の位置（右側、x > 0）。 */
function shellXAtStation(y: number, station: number) {
  const side = bodySideXAt(y);
  if (bodySurfaceStationAt(1, y) <= station) return side;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 40; step += 1) {
    const mid = (low + high) / 2;
    if (bodySurfaceStationAt(mid, y) <= station) low = mid;
    else high = mid;
  }
  return ((low + high) / 2) * side;
}

export function createFrontFittings(materials: FrontFittingMaterials, lamps: readonly FrontLampSpec[], connectionBoard?: ConnectionBoardSpec) {
  const group = new THREE.Group();
  group.name = "deha200-front-fittings";
  lamps.forEach((lamp) => addLampPod(group, materials, lamp));
  if (connectionBoard) addConnectionBoard(group, materials, connectionBoard);
  addHeadlamp(group, materials);
  // 取手はその場所の車体の塗り（保存車のカラー写真：クリームの上はクリーム、緑の上は緑）。
  const handleAt = (ends: [{ x: number; y: number }, { x: number; y: number }], standoff?: number) =>
    addBentHandle(group, materials.paintAt((ends[0].x + ends[1].x) / 2, (ends[0].y + ends[1].y) / 2), ends, standoff);

  const { foreheadHandle, boardHandle, lampHandle, pillarHandle, lowerLid, wiper } = FRONT_FITTINGS;
  ([-1, 1] as const).forEach((side) => {
    const span = (x: number, y: number, width: number) => [
      { x: side * (x - width / 2), y },
      { x: side * (x + width / 2), y },
    ] as [{ x: number; y: number }, { x: number; y: number }];
    handleAt(span(foreheadHandle.x, foreheadHandle.y, foreheadHandle.width), foreheadHandle.standoff);
    handleAt(span(boardHandle.x, boardHandle.y, boardHandle.width));
    // 屋根肩の取手は前後に長く、屋根の色の範囲にあるので屋根の色。
    FRONT_FITTINGS.shoulderHandles.forEach(({ y, fromStation, toStation }) => {
      addBentHandle(group, materials.roof, [
        { x: side * shellXAtStation(y, fromStation), y },
        { x: side * shellXAtStation(y, toStation), y },
      ], FRONT_FITTINGS.shoulderHandleStandoff).userData.partClass = "front-shoulder-handle";
    });
  });
  lamps.filter((lamp) => lamp.y < 1.5).forEach((lamp) => handleAt([
    { x: lamp.x - lampHandle.width / 2, y: lampHandle.y },
    { x: lamp.x + lampHandle.width / 2, y: lampHandle.y },
  ]));
  handleAt([
    { x: 0, y: pillarHandle.y - pillarHandle.length / 2 },
    { x: 0, y: pillarHandle.y + pillarHandle.length / 2 },
  ]);

  // 裾の蓋：車体の塗りの角の丸い板と、その下寄りのU字の取手（正面図）。
  const lidPaint = materials.paintAt(0, lowerLid.y);
  const lidShape = new THREE.Shape();
  const half = lowerLid.size / 2;
  const corner = 0.02;
  lidShape.moveTo(-half + corner, -half);
  lidShape.lineTo(half - corner, -half);
  lidShape.quadraticCurveTo(half, -half, half, -half + corner);
  lidShape.lineTo(half, half - corner);
  lidShape.quadraticCurveTo(half, half, half - corner, half);
  lidShape.lineTo(-half + corner, half);
  lidShape.quadraticCurveTo(-half, half, -half, half - corner);
  lidShape.lineTo(-half, -half + corner);
  lidShape.quadraticCurveTo(-half, -half, -half + corner, -half);
  const lidGeometry = new THREE.ExtrudeGeometry(lidShape, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 4 });
  lidGeometry.translate(0, 0, -0.008);
  addSurfacePlate(group, lidGeometry, lidPaint, 0, lowerLid.y, 0).userData.partClass = "front-lower-lid";
  const lidHandleY = lowerLid.y - lowerLid.size * 0.12;
  handleAt([{ x: -0.035, y: lidHandleY }, { x: 0.035, y: lidHandleY }]);

  // ワイパー（運転台の側、x > 0）。軸の台は外板の上。腕と刃は軸からの1本の半径に重なる（止めた位置）。
  // 腕は窓の上の縁を外板から浮いて越え、ガラスの前を先端まで下りる。刃は腕の下の部分に重ねる。
  const pivot = surfacePoint(wiper.pivotX, wiper.pivotY, 0.012);
  const boss = addSurfacePlate(group, new THREE.CylinderGeometry(0.022, 0.026, 0.03, 16).rotateX(Math.PI / 2), materials.dark, wiper.pivotX, wiper.pivotY, 0.008);
  boss.userData.partClass = "front-wiper";
  const tip = glassPoint(wiper.tip.x, wiper.tip.y, 0.014);
  const along = (t: number) => ({ x: wiper.pivotX + (wiper.tip.x - wiper.pivotX) * t, y: wiper.pivotY + (wiper.tip.y - wiper.pivotY) * t });
  // 窓の上の縁のあたり（軸から先端までの0.3）は、外板とガラスの深い方から浮かせる。
  const edgeAt = along(0.3);
  const edge = surfacePoint(edgeAt.x, edgeAt.y, 0.02);
  const edgeGlass = glassPoint(edgeAt.x, edgeAt.y, 0.02);
  if (edgeGlass.z > edge.z) edge.copy(edgeGlass);
  const armPath = new THREE.CurvePath<V3>();
  armPath.add(new THREE.LineCurve3(pivot, edge));
  armPath.add(new THREE.LineCurve3(edge, tip));
  const arm = new THREE.Mesh(new THREE.TubeGeometry(armPath, 8, 0.006, 6, false), materials.dark);
  arm.userData.partClass = "front-wiper";
  group.add(arm);
  const bladeStart = edge.clone().lerp(tip, wiper.bladeFrom);
  const blade = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(bladeStart, tip), 4, 0.009, 6, false), materials.dark);
  blade.userData.partClass = "front-wiper";
  group.add(blade);

  group.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = false;
      object.receiveShadow = true;
    }
  });
  return group;
}
