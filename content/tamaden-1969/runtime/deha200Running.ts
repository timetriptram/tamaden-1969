import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import geometry from "../data/vehicles/deha200.geometry.json" with { type: "json" };

/*
 * デハ200の走り装置（2軸の端台車 TS-302・1軸の連接台車 TS-501）。
 *
 * 根拠：守谷之男「玉電200形 その技術」『鉄道ピクトリアル』pp.130–131 の本文、図-3（2軸台車
 * 形式図）、図-4（1軸台車形式図）、写真④⑤。寸法は data/vehicles/deha200.geometry.json に
 * 確かさと図の番号を付けて持ち、ここはその値を読む。数字の無い所（部材の高さ・太さ）は、
 * 図の見かけから置いた値（assumed）で、下に「置いた値」と書く。雑誌を撮った写真なので、
 * 線の位置は測っていない。
 *
 * 2軸台車：台車枠は車輪の内側（インサイドベアリング）。車輪は外へ全部見える。端ばりは無く、
 * 中心の横ばりで左右の側ばりを結ぶ。側ばりは中ほどが車軸より低く、軸箱の上で高い。軸箱は上に
 * 圧縮形、前後に剪断形のゴムばね。枕ばねは側ばりの中ほどの上から車体の下の面までのコイルばね。左右のばねの
 * あいだに、中心が下がって心皿を受けるはり。主電動機は車軸と平行に2基、遊び歯車を挟む1段減速。基礎ブレーキ（シリンダ・てこ・
 * 制輪子・引き棒）は車輪と同じ面、前後の車輪のあいだ。
 * 1軸台車：四隅に輪のある台車枠。両車体の心皿のフレームのピンから、左右の軸箱の上の溝へ
 * リンクが1対ずつのびる。車輪の内側に内拡式のドラムブレーキ。
 * 車輪の円板の穴：2軸台車は3つ（図-3）。1軸台車は記事に写らず、保存車デハ204の写真
 * （鉄道ホビダス「台車近影」2006）から4つ。
 * 色は保存車では灰色、新車は灰色（守谷 p.133）。1969年の営業時は黒に近い濃い灰色とした
 * （Sassy 0110・0117）。
 *
 * 座標は台車中心が原点（x: 横、y: 上、z: 前後）。車輪は軸がlocal yのLatheで、外側が
 * local −y。回転は呼び出し側で車輪の向きに合わせる（rollSignを付ける）。
 */

const dimensions = geometry.dimensions as Record<string, { value: number }>;
/** ここが geometry.json から直に読んだ値の名前（どの値が形に使われたかを、テストが確かめる）。 */
export const RUNNING_GEAR_DATA_KEYS = new Set<string>();
const raw = (key: string) => {
  const entry = dimensions[key];
  if (!entry) throw new Error(`deha200Running: geometry.json に ${key} が無い`);
  RUNNING_GEAR_DATA_KEYS.add(key);
  return entry.value;
};
/** geometry.json の値（mm）を m で返す。 */
const m = (key: string) => raw(key) / 1000;

export const WHEEL_RADIUS = m("wheelDiameter") / 2;
/** 車輪の中心の高さ。レール面は、これから車輪の半径を引いた高さ（trackGeometry.ts）。 */
export const WHEEL_CENTER_Y = 0.28;
export const WHEEL_RIM_WIDTH = m("wheelRimWidth");
/** 車輪の幅の中心。内面距離の半分に、リムの幅の半分を足す。 */
export const WHEEL_CENTER_X = (m("wheelBackToBack") + WHEEL_RIM_WIDTH) / 2;
export const TS302_WHEELBASE = m("endBogieWheelbase");
/** 2軸台車の上の、車体の下の面の高さ（図-3 の端面）。台車の部品は、これより上に出ない。 */
export const TS302_BODY_UNDERSIDE_Y = WHEEL_CENTER_Y - WHEEL_RADIUS + m("endBogieBodyUndersideAboveRail");
/**
 * 枕ばねの上の当ての上の面。図-3 の「590」の線は客室の床の高さでもあるので、その線まで当てを上げると床の面に出る。
 * 床の板と車体の側の座の分だけ下げる（endBogieSpringSeatTopBelowBodyLine、置いた値）。
 */
export const TS302_SPRING_SEAT_TOP_Y = TS302_BODY_UNDERSIDE_Y - m("endBogieSpringSeatTopBelowBodyLine");
/** 2軸台車の車輪の円板の穴の数（図-3）。 */
export const TS302_WHEEL_DISC_HOLES = raw("wheelDiscHoleCount");
/** 1軸台車の車輪の円板の穴の数。記事に写らず、保存車デハ204の写真から（鉄道ホビダス「台車近影」2006）。 */
export const TS501_WHEEL_DISC_HOLES = 4;

const FLANGE_RADIUS = m("wheelFlangeDiameter") / 2;
const HALF_RIM = WHEEL_RIM_WIDTH / 2;
/** 車軸の端の蓋の、車輪の幅の中心からの出。 */
const AXLE_CAP_REACH = m("axleEndToEnd") / 2 - WHEEL_CENTER_X;
/** 車軸の半径（置いた値）。 */
const AXLE_RADIUS = 0.055;

/** 車輪の断面（半径r, 軸方向y）。外側（−y）に軸端の蓋、内側（+y）にフランジ。 */
function wheelProfile() {
  const R = WHEEL_RADIUS;
  const F = FLANGE_RADIUS;
  const h = HALF_RIM;
  const cap = AXLE_CAP_REACH;
  return [
    [0.0, -cap], [0.045, -cap], [0.06, -cap + 0.007], [0.066, -cap + 0.024], [0.066, -h - 0.004],
    [0.095, -h + 0.006], [0.106, -0.03], [0.13, -0.012], [0.2, -0.008], [0.222, -0.034], [0.236, -h], [R, -h],
    [R, h - 0.03], [R + (F - R) * 0.3, h - 0.023], [F - 0.002, h - 0.015], [F, h - 0.008], [F - 0.002, h],
    [0.25, h], [0.232, 0.044], [0.214, 0.02], [0.13, 0.012], [0.1, 0.03], [0.085, h + 0.005],
    [0.0, h + 0.005],
  ].map(([r, y]) => new THREE.Vector2(r, y));
}

export type RunningMaterials = {
  wheel: THREE.Material;
  hole: THREE.Material;
  frame: THREE.Material;
  spring: THREE.Material;
};

export function createRunningMaterials(): RunningMaterials {
  const make = (name: string, color: number, roughness: number, metalness: number) => {
    const material = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    material.name = name;
    return material;
  };
  return {
    wheel: make("deha200-wheel", 0x3a3d3b, 0.55, 0.55),
    hole: make("deha200-wheel-hole", 0x090a0a, 0.9, 0),
    frame: make("deha200-bogie-frame", 0x2c302e, 0.7, 0.3),
    spring: make("deha200-bogie-spring", 0x262927, 0.5, 0.5),
  };
}

const wheelGeometryCache = new Map<number, THREE.BufferGeometry>();
const holeGeometry = new THREE.CircleGeometry(0.034, 20);

/**
 * 1枚の車輪。軸はlocal y、外側の面はlocal −y。holes個の軽め穴を円板の外側の面に持つ。
 * 回転させるのはこのmeshで、穴は子なので一緒に回る。
 */
export function createWheel(holes: number, materials: RunningMaterials) {
  let geometry = wheelGeometryCache.get(holes);
  if (!geometry) {
    geometry = new THREE.LatheGeometry(wheelProfile(), 40);
    geometry.computeVertexNormals();
    wheelGeometryCache.set(holes, geometry);
  }
  const wheel = new THREE.Mesh(geometry, materials.wheel);
  for (let index = 0; index < holes; index += 1) {
    const angle = (index / holes) * Math.PI * 2;
    const hole = new THREE.Mesh(holeGeometry, materials.hole);
    // 円板の外側の面（y ≈ −0.011）のすぐ外に、外を向けて置く。
    hole.position.set(Math.cos(angle) * 0.155, -0.014, Math.sin(angle) * 0.155);
    hole.rotation.x = Math.PI / 2;
    hole.castShadow = false;
    wheel.add(hole);
  }
  return wheel;
}

function coilSpring(radius: number, height: number, turns: number, wire: number) {
  const points: THREE.Vector3[] = [];
  const samples = turns * 16;
  for (let index = 0; index <= samples; index += 1) {
    const t = index / samples;
    const angle = t * turns * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(angle) * radius, t * height, Math.sin(angle) * radius));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), samples, wire, 6, false);
}

function placed(geometry: THREE.BufferGeometry, x: number, y: number, z: number, rotation = new THREE.Euler()) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal") g.deleteAttribute(name);
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(rotation), new THREE.Vector3(1, 1, 1)));
  return g;
}

function mergedMesh(parts: THREE.BufferGeometry[], material: THREE.Material, name: string) {
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error(`deha200Running: ${name} をまとめられない`);
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

const alongX = new THREE.Euler(0, 0, Math.PI / 2);
const alongZ = new THREE.Euler(Math.PI / 2, 0, 0);

// 角の丸みは、半径 2 cm より小さい部品では1段にする（床下の小さい部品で、2段との差は画に出ない）。
const box = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, r < 0.02 ? 1 : 2, r);
const rod = (radius: number, length: number, segments = 8) => new THREE.CylinderGeometry(radius, radius, length, segments);

/**
 * 2軸台車の側ばり（横から見た形を、幅の分だけ押し出す）。図-3 の端面の右半分（台車の中心の断面）で、
 * 側ばりは車軸より下にあり、左半分（端から見た姿）では軸箱の上まで立つ。側面でも、車輪のあいだの
 * 低いはりが軸箱へ上がる。中ほどが低く、軸箱の上で高い弓の形。
 */
function sideFrameGeometry(width: number, endZ: number, riseOuterZ: number, riseInnerZ: number, axleTop: number, axleBottom: number, midTop: number, midBottom: number) {
  const shape = new THREE.Shape();
  const outline: [number, number][] = [
    [-endZ, axleTop], [-riseOuterZ, axleTop], [-riseInnerZ, midTop], [riseInnerZ, midTop], [riseOuterZ, axleTop], [endZ, axleTop],
    [endZ, axleBottom], [riseOuterZ, axleBottom], [riseInnerZ, midBottom], [-riseInnerZ, midBottom], [-riseOuterZ, axleBottom], [-endZ, axleBottom],
  ];
  outline.forEach(([z, y], index) => (index === 0 ? shape.moveTo(z, y) : shape.lineTo(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  // Shape の面（z, y）を前後・上下に立て、押し出しを左右にして、幅の中心を x = 0 に置く。
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2, 0, 0);
  return g;
}

/** まくらばり（前から見た形を、前後の幅の分だけ押し出す）。両端が枕ばねに載り、中心が下がって心皿を受ける（図-3 の端面）。 */
function bolsterGeometry(halfSpan: number, flatHalf: number, endTop: number, drop: number, thickness: number, depth: number) {
  const shape = new THREE.Shape();
  const top: [number, number][] = [[-halfSpan, endTop], [-halfSpan + 0.2, endTop], [-flatHalf, endTop - drop], [flatHalf, endTop - drop], [halfSpan - 0.2, endTop], [halfSpan, endTop]];
  top.forEach(([x, y], index) => (index === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  [...top].reverse().forEach(([x, y]) => shape.lineTo(x, y - thickness));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** 2軸の端台車（TS-302）の、車輪のほか。台車中心が原点。 */
export function createTs302Frame(materials: RunningMaterials) {
  const y = WHEEL_CENTER_Y;
  const rail = y - WHEEL_RADIUS;
  const half = TS302_WHEELBASE / 2;
  const frameX = m("endBogieSideFrameCentres") / 2;
  const frameWidth = m("endBogieSideFrameWidth");
  const frameEnd = half + m("endBogieSideFrameOverhang");
  const frameMidBottom = rail + m("endBogieSideFrameBottomAboveRail");
  const bolsterWidth = m("endBogieBolsterWidth");
  const motorOffset = half - m("endBogieMotorAxisFromAxle");
  const motorRadius = m("endBogieMotorDiameter") / 2;
  const motorLength = m("endBogieMotorLength");
  const springX = m("endBogieBolsterSpringLateralCentres") / 2;
  const springRadius = m("endBogieBolsterSpringOuterDiameter") / 2;
  const bolsterEndTop = rail + m("endBogieBolsterEndTopAboveRail");
  const springTop = TS302_SPRING_SEAT_TOP_Y;
  const brakeX = m("endBogieBrakeCylinderLateralCentres") / 2;
  const cylinderRadius = m("endBogieBrakeCylinderDiameter") / 2;
  const leverZ = m("endBogieBrakeLeverFromCentre");
  const rodY = rail + m("endBogieBrakeRodHeightAboveRail");
  const gearRadius = WHEEL_RADIUS - m("endBogieGearCaseClearanceAboveRail");
  // 置いた値（図に数字が無い）：側ばりの軸箱の上の高さと中ほどの上の面、斜めに下がる所、軸箱、ゴムばね、
  // 主電動機の高さ、まくらばりの厚さと下がり、ブレーキシリンダの高さ。
  const frameAxleBottom = y + 0.07;
  const frameAxleTop = y + 0.2;
  const frameMidTop = y;
  const motorY = y + 0.03;
  const padHeight = 0.025;
  const bolsterThickness = 0.065;
  const bolsterDrop = 0.06;
  const coilBottom = frameMidTop + 0.015;
  const coilTop = springTop - padHeight;
  const cylinderY = y + 0.105;

  const frame: THREE.BufferGeometry[] = [];
  const springs: THREE.BufferGeometry[] = [];
  [-1, 1].forEach((side) => {
    // 側ばり（車輪の内側）。端ばりは無く、軸箱の先で終わる。
    frame.push(placed(sideFrameGeometry(frameWidth, frameEnd, half - 0.16, half - 0.36, frameAxleTop, frameAxleBottom, frameMidTop, frameMidBottom), side * frameX, 0, 0));
    [-half, half].forEach((z) => {
      // 軸箱と、その上の圧縮形・前後の剪断形のゴムばね。ゴムを受ける脚が側ばりから下りる。
      frame.push(placed(box(frameWidth + 0.02, 0.15, 0.17, 0.02), side * frameX, y - 0.015, z));
      springs.push(placed(box(frameWidth - 0.01, 0.022, 0.15, 0.006), side * frameX, y + 0.07 - 0.011, z));
      [-1, 1].forEach((end) => {
        springs.push(placed(box(frameWidth - 0.01, 0.1, 0.035, 0.006), side * frameX, y - 0.005, z + end * 0.105));
        frame.push(placed(box(frameWidth, 0.17, 0.03, 0.008), side * frameX, y - 0.01, z + end * 0.137));
      });
    });
    // 枕ばね：側ばりの中ほどの上の座から、床の下の座（TS302_SPRING_SEAT_TOP_Y）まで、コイルばねが前後に2つ。上に当て（図-3 の側面）。
    frame.push(placed(box(springRadius * 2 + 0.02, 0.015, springRadius * 4 + 0.04, 0.005), side * springX, frameMidTop + 0.0075, 0));
    [-1, 1].forEach((end) => springs.push(placed(coilSpring(springRadius - 0.012, coilTop - coilBottom, 5, 0.012), side * springX, coilBottom, end * (springRadius + 0.005))));
    springs.push(placed(box(springRadius * 2, padHeight, springRadius * 4, 0.006), side * springX, springTop - padHeight / 2, 0));

    // 基礎ブレーキ（車輪と同じ面、前後の車輪のあいだ）：側ばりからの腕、シリンダ、てこ、制輪子、引き棒。
    const bx = side * brakeX;
    const armInner = frameX + frameWidth / 2;
    frame.push(placed(box(brakeX - armInner + 0.03, cylinderY - frameMidTop + 0.03, 0.26, 0.012), side * (brakeX + armInner - 0.03) / 2, (cylinderY + frameMidTop) / 2, 0));
    frame.push(placed(rod(cylinderRadius, 0.3, 14), bx, cylinderY, 0, alongZ));
    frame.push(placed(rod(0.016, 0.24, 8), bx, cylinderY, 0.27, alongZ));
    frame.push(placed(rod(0.016, 0.24, 8), bx, cylinderY, -0.27, alongZ));
    [-1, 1].forEach((end) => {
      frame.push(placed(box(0.03, cylinderY + 0.03 - rodY + 0.04, 0.045, 0.008), bx, (cylinderY + 0.03 + rodY) / 2, end * leverZ));
      // 制輪子は、車輪の踏面の、台車の中心の側に当たる。
      const shoeZ = end * (half - WHEEL_RADIUS - 0.022);
      frame.push(placed(box(WHEEL_RIM_WIDTH - 0.03, 0.2, 0.04, 0.01), bx, y, shoeZ));
      frame.push(placed(box(0.04, 0.05, Math.abs(shoeZ) - leverZ, 0.008), bx, y, end * (Math.abs(shoeZ) + leverZ) / 2));
    });
    frame.push(placed(rod(0.012, leverZ * 2, 6), bx, rodY, 0, alongZ));
    frame.push(placed(rod(0.02, 0.12, 8), bx, rodY, 0, alongZ));
  });
  // 中心の横ばり（左右の側ばりの中ほどを結ぶ）。
  frame.push(placed(box(frameX * 2 - frameWidth, frameMidTop - frameMidBottom - 0.03, bolsterWidth, 0.03), 0, (frameMidTop + frameMidBottom + 0.03) / 2, 0));
  // まくらばりと、その中心の心皿。
  const bolsterCentreTop = bolsterEndTop - bolsterDrop;
  frame.push(placed(bolsterGeometry(springX - springRadius, 0.14, bolsterEndTop, bolsterDrop, bolsterThickness, 0.22), 0, 0, 0));
  frame.push(placed(rod(0.12, 0.03, 20), 0, bolsterCentreTop + 0.015, 0));
  // 車軸。
  [-half, half].forEach((z) => frame.push(placed(rod(AXLE_RADIUS, WHEEL_CENTER_X * 2, 12), 0, y, z, alongX)));
  // 主電動機2基（車軸と平行）と歯車箱。台車の中心について点対称。
  [-1, 1].forEach((end) => {
    const motorZ = end * motorOffset;
    const axleZ = end * half;
    const gearX = -end * (frameX - frameWidth / 2 - 0.1);
    frame.push(placed(rod(motorRadius, motorLength, 24), end * 0.1, motorY, motorZ, alongX));
    frame.push(placed(rod(0.06, 0.12, 10), gearX + end * 0.12, motorY, motorZ, alongX));
    // 歯車箱：車軸の大歯車、遊び歯車、主電動機の小歯車を1つの箱に収める。
    frame.push(placed(rod(gearRadius, 0.16, 24), gearX, y, axleZ, alongX));
    frame.push(placed(rod(0.12, 0.16, 18), gearX, (y + motorY) / 2 + 0.02, (axleZ + motorZ) / 2, alongX));
    frame.push(placed(rod(0.1, 0.16, 18), gearX, motorY, motorZ, alongX));
  });
  const group = new THREE.Group();
  group.add(mergedMesh(frame, materials.frame, "ts302-frame"), mergedMesh(springs, materials.spring, "ts302-springs"));
  return group;
}

/** 四隅に輪のある、鼓の形のはり（上から見た形）。x が左右、z が前後の厚み。 */
function bearerBeamGeometry(halfSpan: number, ringRadius: number, holeRadius: number, waist: number, depth: number) {
  const shape = new THREE.Shape();
  shape.absarc(-halfSpan, 0, ringRadius, Math.PI * 0.5, Math.PI * 1.5, false);
  shape.quadraticCurveTo(0, -waist, halfSpan, -ringRadius);
  shape.absarc(halfSpan, 0, ringRadius, -Math.PI * 0.5, Math.PI * 0.5, false);
  shape.quadraticCurveTo(0, waist, -halfSpan, ringRadius);
  [-halfSpan, halfSpan].forEach((x) => {
    const hole = new THREE.Path();
    hole.absarc(x, 0, holeRadius, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  });
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 16 });
  // Shape の面（x, y）を水平（x, z）に寝かせ、押し出しを下向きにする。
  g.rotateX(Math.PI / 2);
  return g;
}

/**
 * 1軸台車の操舵のリンク（守谷の記事 p.131 の本文と図-4 の平面）。車体の心皿のフレームのピンから、
 * 軸箱の上の溝へ。ピンは車体と一緒に心皿のまわりを回り、もう一方の端は溝を左右へ滑る。
 * 前の車体（−z）と後ろの車体（+z）が台車に対して逆向きに同じだけ回ると、1つの軸箱で向かい合う
 * 2本の端は同じだけ滑るので、車軸は2つの車体の二等分の向き（曲線の中心）を保つ。
 */
const TS501_LINK_SLOTS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
const TS501_LINK_GROOVE_Z = 0.025;

/** リンク index（0〜3）の、車体が台車に対して yawRad 回ったときのピンと溝の側の端（台車の local、x・z）。 */
export function ts501SteeringLinkPose(index: number, yawRad: number) {
  const [side, end] = TS501_LINK_SLOTS[index];
  const pinX = side * m("articulationBogieLinkPinLateralCentres") / 2;
  const pinZ = end * m("articulationBogieLinkPinLongitudinalCentres") / 2;
  const grooveZ = end * TS501_LINK_GROOVE_Z;
  const length = Math.hypot(m("articulationBogieBearingCentres") / 2 - Math.abs(pinX), pinZ - grooveZ);
  const cos = Math.cos(yawRad);
  const sin = Math.sin(yawRad);
  const pin = { x: pinX * cos + pinZ * sin, z: -pinX * sin + pinZ * cos };
  const tip = { x: pin.x + side * Math.sqrt(length * length - (grooveZ - pin.z) ** 2), z: grooveZ };
  return { side, end, pin, tip, length };
}

const linkMatrix = new THREE.Matrix4();
const linkQuaternion = new THREE.Quaternion();
const linkPosition = new THREE.Vector3();
const linkScale = new THREE.Vector3(1, 1, 1);
const linkUp = new THREE.Vector3(0, 1, 0);

/** 4本のリンクを、前後の車体が台車に対して回った角（rad、上から見て反時計回りが正）に合わせて据える。 */
export function poseTs501SteeringLinks(links: THREE.InstancedMesh, frontBodyYawRad: number, rearBodyYawRad: number) {
  const y = links.userData.linkY as number;
  for (let index = 0; index < TS501_LINK_SLOTS.length; index += 1) {
    const pose = ts501SteeringLinkPose(index, TS501_LINK_SLOTS[index][1] < 0 ? frontBodyYawRad : rearBodyYawRad);
    linkQuaternion.setFromAxisAngle(linkUp, Math.atan2(-(pose.tip.z - pose.pin.z), pose.tip.x - pose.pin.x));
    links.setMatrixAt(index, linkMatrix.compose(linkPosition.set(pose.pin.x, y, pose.pin.z), linkQuaternion, linkScale));
  }
  links.instanceMatrix.needsUpdate = true;
}

/** 1軸の連接台車（TS-501）の、車輪のほか。台車中心が原点。 */
export function createTs501Frame(materials: RunningMaterials) {
  const y = WHEEL_CENTER_Y;
  const frameHalfWidth = m("articulationBogieFrameWidth") / 2;
  const bearingX = m("articulationBogieBearingCentres") / 2;
  const sideWidth = Math.min(0.15, (frameHalfWidth - bearingX) * 2);
  const ringX = m("articulationBogieBearerLateralCentres") / 2;
  const ringZ = m("articulationBogieBearerLongitudinalCentres") / 2;
  const frameLength = m("articulationBogieFrameLength");
  const ringRadius = frameLength / 2 - ringZ;
  const centreWidth = m("articulationBogieCentreFrameWidth");
  const springZ = m("articulationBogieSpringLongitudinalCentres") / 2;
  const springRadius = m("articulationBogieSpringOuterDiameter") / 2;
  const drumX = m("articulationBogieBrakeDrumLateralCentres") / 2;
  const drumRadius = m("articulationBogieBrakeDrumDiameter") / 2;
  const top = y + m("articulationBogieFrameTopAboveAxle");
  // 置いた値（図に数字が無い）：枠の厚さ、ドラムの幅、リンクの太さ、軸箱の大きさ、ばねの下の座の高さ。
  const depth = 0.1;
  const drumWidth = 0.1;
  const seatY = y - 0.07;
  const wire = 0.012;

  const frame: THREE.BufferGeometry[] = [];
  const springs: THREE.BufferGeometry[] = [];
  frame.push(placed(rod(AXLE_RADIUS, WHEEL_CENTER_X * 2, 12), 0, y, 0, alongX));
  // 台車枠：前後2本のはり（四隅に輪）と、心皿を通る帯。
  [-ringZ, ringZ].forEach((z) => frame.push(placed(bearerBeamGeometry(ringX, ringRadius, ringRadius * 0.62, ringRadius * 0.45, depth), 0, top, z)));
  frame.push(placed(box(centreWidth, depth, frameLength, 0.03), 0, top - depth / 2, 0));
  frame.push(placed(rod(0.12, 0.03, 24), 0, top + 0.015, 0));
  [-1, 1].forEach((side) => {
    // 軸箱（車輪のすぐ内側）と、その前後へのびるばねの下の座。図-4 の側面で、軸箱の前と後ろに
    // コイルばねが立ち、上は台車枠の下の面に当たる。平面では、軸箱の前後の破線の円。
    frame.push(placed(box(0.13, 0.2, 0.2, 0.02), side * bearingX, y, 0));
    frame.push(placed(box(0.13, 0.04, springZ * 2 + springRadius * 2, 0.012), side * bearingX, seatY - 0.02, 0));
    frame.push(placed(box(sideWidth, depth * 0.7, springZ * 2 + springRadius * 2 + 0.04, 0.02), side * bearingX, top - depth / 2, 0));
    // リンクの端が滑る、軸箱の上の溝の受け。
    frame.push(placed(box(0.1, 0.03, 0.13, 0.008), side * bearingX, top + 0.015, 0));
    [-1, 1].forEach((end) => {
      springs.push(placed(coilSpring(springRadius - wire, top - depth - seatY, 4, wire), side * bearingX, seatY, end * springZ));
    });
    // 内拡式のドラムブレーキ：図-4 の平面で、軸箱の内側に細かい横線で描いてある筒。
    frame.push(placed(rod(drumRadius, drumWidth, 28), side * drumX, y, 0, alongX));
    frame.push(placed(rod(drumRadius - 0.02, 0.02, 28), side * (drumX - drumWidth / 2 - 0.01), y, 0, alongX));
  });
  // 操舵のリンク4本は、曲線で動かすので別の mesh（同じ形を4つ、1回で描く）。形は、ピンを原点に +x へのびる棒。
  const linkLength = ts501SteeringLinkPose(0, 0).length;
  const linkGeometry = mergeGeometries([
    placed(rod(0.018, linkLength, 8), linkLength / 2, 0.01, 0, alongX),
    placed(rod(0.035, 0.07, 14), 0, 0, 0),
  ], false);
  if (!linkGeometry) throw new Error("deha200Running: ts501-steering-links をまとめられない");
  const links = new THREE.InstancedMesh(linkGeometry, materials.frame, TS501_LINK_SLOTS.length);
  links.name = "ts501-steering-links";
  links.castShadow = true;
  links.receiveShadow = true;
  links.userData.linkY = top + 0.03;
  poseTs501SteeringLinks(links, 0, 0);
  const group = new THREE.Group();
  group.add(mergedMesh(frame, materials.frame, "ts501-frame"), mergedMesh(springs, materials.spring, "ts501-springs"), links);
  return group;
}
