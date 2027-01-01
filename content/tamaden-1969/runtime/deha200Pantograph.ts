// デハ200形のパンタグラフと、その台。
//
// 1つの geometry（頂点の色つき）にまとめて返すので、描くのは1回で済む
// （前は、棒1本ずつの mesh と、碍子だけの材質があった）。
//
// 架線は、玉電ビルの駅の中とそのすぐ外だけ低い。上げた姿と下げた姿を同じ頂点の並びで組み、頂点ごとの差を `lowered`
// （高さ・レール方向）に持たせる。どれだけ下げるかは、描くときに GPU が電車のいる所から決めて混ぜる
// （nodeMaterialHooks.ts の applyPantographPoseNodes）。部品も描く回数も増えず、形を入れ替えないのでちらつかない。
// 2つの姿の間は頂点をまっすぐ動かすので、途中で腕の長さが最大 15 mm 変わる。面の向きは上げた姿のまま。
//
// 何を見て作ったか（確かさは principles.md の4語）：
// - 高さと菱形の長さは形式図（PANTOGRAPH_CONTACT_SHOE_TOP_Y・PANTOGRAPH_DIAMOND_HALF_LENGTH）。ここでは変えない。
// - 組み方は、作者が撮った保存車デハ204の写真（電車とバスの博物館、2026-08-12 の真横の下からの1枚と、
//   2026-12-20 の斜め下からの1枚）と、1969年の営業中の写真（Sassy 0066＝デハ201 の正面、Sassy 0118＝真横、
//   ほかに Sassy 0069・0070・0117）。保存車は天井につかえて低く畳んであるので、腕の開きは形式図の上げた姿と
//   1969年の写真から出し、保存車からは組み方だけを読む。
//   * 台（observed）：屋根の上に低い箱がある。Sassy 0118 でも同じ形で、屋根と同じ明るさ。運転台寄りの端は
//     長くゆるい丸で落ち、反対の端は短く立って落ちる（保存車の2枚と Sassy 0118 の3枚とも同じ）。
//     長さは菱形の長さとの比（Sassy 0118 で 0.58）、高さは見えている屋根の線から約 0.17 m。幅は写真から
//     決まらない（assumed：台枠が載る幅）。
//   * 碍子（observed：Sassy 0118 で台枠の下に明るい点が2つ）：主軸の真下ではなく内側にあり、間隔は約 0.6 m。
//   * 主軸の間隔（observed）：Sassy 0118・0117 の真横で、膝の間隔 2.44 m との比から約 0.90〜0.94 m。
//   * 下の腕（observed）：主軸から膝まで。根元が太く、途中の継ぎ手から先が細い。左右の2本は平行。
//   * 上の腕（observed）：膝から頂部の1本の軸へ。下の腕より細い。前後の半分ずつに、斜めの細い筋交いが1本ずつ
//     入り、前と後ろで向きが逆（真上から見て点対称）。Sassy 0066 でも同じ。
//   * 枠の幅（inferred）：Sassy 0066 の正面で、舟の全幅の約半分。保存車の真横の写真でも同じ向きの比。
//   * 舟（observed）：1枚の広い板で、両端（ホーン）が下へ大きく曲がり、先が細い。板の下は奥行きいっぱいが
//     暗い受け。舟の全幅は、Sassy 0066 の車体の幅との比から約 1.45 m（inferred。カメラまでの距離を 9〜12 m と
//     置いた幅で 1.37〜1.45 m）。
//   * 舟を支えるばね（observed、保存車の2枚）：頂部の継ぎ手から前後へ張り出した受けに下の端が載り、上の端は
//     舟の下へすぼまる（「ハ」の字）。左右に2本ずつ。上げた姿での開きは写真で確かめられない（assumed：畳んだ
//     姿と同じ）。
//   * 台枠の上の機器（observed、保存車）：運転台寄りの主軸の脇に下げシリンダ（直径は長さの約 1/3）、その隣に
//     主ばね（コイル）、中ほどの手前の梁の上に鉤。Sassy 0066 でも、台枠の上に円筒とかたまりが写る。反対の
//     側は機器の陰で見えないので作らない。何に載っているかは読めないので、横の梁に載せた（assumed）。
//   * 台の横の太い管（observed：保存車と Sassy 0118 の両方）：運転台寄りの屋根の上の小さい箱から立ち上がり、
//     垂れながら後ろへ進んで、中ほどで台の裾に着く。
//   * 写っているが作っていない物：鉤の隣の丸い板（銘板か端子の蓋か分からない）、頂部の継ぎ手から上の腕に
//     沿って下がる短い棒（保存車と Sassy 0066・0069・0070。何の部品か分からない）。
// - 腕・軸・筋交いの太さ、継ぎ手、軸受け、機器の細かい寸法は、写真の見かけから置いた（assumed）。
// - 色：保存車は屋根ごと同じ灰で塗り直してあるので、色の根拠にしない。1969年の白黒写真で、舟の上の面は明るく、
//   台は屋根と同じ（Sassy 0118・0066）。色みは assumed（鉄の枠は灰、舟は軽合金の地）。
import * as THREE from "three";
import { upperRoofYAtX } from "./deha200Exterior.ts";
import { PANTOGRAPH_CONTACT_SHOE_TOP_Y, PANTOGRAPH_DIAMOND_HALF_LENGTH, PANTOGRAPH_LOWERED_SHOE_TOP_Y } from "./deha200Geometry.ts";

/** 寸法（m）。x は枕木方向、z はレール方向（− が運転台寄り）。 */
export const PANTOGRAPH = {
  /** 台。高さは、見えている屋根（上屋根）の頂部から。cabEndRunM・rearEndRunM は両端が落ちる長さ。 */
  pedestal: { baseLengthM: 1.42, cabEndRunM: 0.25, rearEndRunM: 0.12, heightM: 0.17, baseWidthM: 0.92, topWidthM: 0.86 },
  insulator: { radiusM: 0.05, heightM: 0.06, halfSpacingM: 0.3 },
  baseFrame: { beamWidthM: 0.045, beamHeightM: 0.05, crossBeamHeightM: 0.035, crossBeamDepthM: 0.04, overhangM: 0.04 },
  mainShaft: { radiusM: 0.022, aboveBeamM: 0.025, overhangM: 0.04, bearingWidthM: 0.06, bearingDepthM: 0.08 },
  /** 2本の主軸の間隔の半分。 */
  mainShaftHalfSpacingM: 0.47,
  /** 膝の高さ（レール面から。形式図の太い実線の菱形）。 */
  kneeY: 3.97,
  frameHalfWidthM: 0.35,
  lowerArm: { rootRadiusM: 0.021, tipRadiusM: 0.016, stepAt: 0.5, stepLengthT: 0.05, collarExtraM: 0.004, socketRadiusM: 0.03, socketLengthM: 0.13 },
  upperArmRadiusM: 0.013,
  braceRadiusM: 0.008,
  crossTubeRadiusM: 0.014,
  hingeBoss: { radiusM: 0.024, lengthM: 0.05 },
  shoe: {
    overallWidthM: 1.45, flatWidthM: 0.8, hornDropM: 0.22,
    panDepthM: 0.14, hornTipDepthM: 0.05, panThicknessM: 0.012,
    carrierHeightM: 0.03, carrierDepthM: 0.115,
    /** 支えのばね：下の端は頂部の軸の高さで前後に開き、上の端は舟の受けの下へすぼまる。 */
    springRiseM: 0.09, springFootHalfM: 0.1, springHeadHalfM: 0.04,
    springCoilRadiusM: 0.018, springWireRadiusM: 0.005, springTurns: 6,
    seatLengthM: 0.26, seatHeightM: 0.02, seatWidthM: 0.035,
  },
  /** 下げシリンダ。運転台寄りの主軸のすぐ内から。 */
  cylinder: { radiusM: 0.047, lengthM: 0.28, xM: -0.12, fromShaftM: 0.03, flangeM: 0.008, flangeLengthM: 0.02, rodRadiusM: 0.012, rodLengthM: 0.03 },
  mainSpring: { coilRadiusM: 0.036, wireRadiusM: 0.007, lengthM: 0.24, turns: 8 },
  /** 鉤：手前（−x）の長手の梁の上、パンタグラフの中ほど。 */
  hook: { heightM: 0.15, widthM: 0.045, thicknessM: 0.025, zM: -0.03, headRadiusM: 0.035, headLengthM: 0.045 },
  /** 台の横の管：運転台寄りの箱から、垂れながら後ろへ。高さは屋根の面から。 */
  hose: { radiusM: 0.014, startZM: -0.5, endZM: 0.18, startAboveRoofM: 0.09, boxM: 0.07 },
} as const;

/** 色（sRGB）。台は屋根の塗りの色を呼び出し側から受け取る。 */
export const PANTOGRAPH_COLOURS = {
  frame: 0x4a4741,
  spring: 0x38352f,
  shoe: 0xb9b6aa,
  carrier: 0x2b2a27,
  insulator: 0xd8d0b7,
  hose: 0x262524,
} as const;

/** 頂部の軸が `topShaftY` にあるときの膝。下の腕と上の腕の長さは、上げた姿（頂部の軸が `raisedTopShaftY`）で決まる。 */
function kneeFor(mainShaftY: number, topShaftY: number, raisedTopShaftY: number) {
  const { mainShaftHalfSpacingM: shaftZ, kneeY } = PANTOGRAPH;
  const kneeZ = PANTOGRAPH_DIAMOND_HALF_LENGTH;
  if (topShaftY === raisedTopShaftY) return { y: kneeY, z: kneeZ };
  const lower = Math.hypot(kneeZ - shaftZ, kneeY - mainShaftY);
  const upper = Math.hypot(kneeZ, raisedTopShaftY - kneeY);
  // 主軸から頂部の軸へ引いた線と、そこから膝までの離れ（外の側）。
  const [dz, dy] = [-shaftZ, topShaftY - mainShaftY];
  const span = Math.hypot(dz, dy);
  const along = (lower ** 2 - upper ** 2 + span ** 2) / (2 * span);
  const out = Math.sqrt(lower ** 2 - along ** 2);
  return { y: mainShaftY + (along * dy - out * dz) / span, z: shaftZ + (along * dz + out * dy) / span };
}

/**
 * 下から順に積んだ高さ。上げた姿の舟の上端と菱形の端は形式図の datum。テストと組み立ての両方がここを読む。
 * 下げた姿は、2本の腕の長さを変えずに、膝が外へ開いて下がる。
 */
export function pantographLayout(shoeTopY: number = PANTOGRAPH_CONTACT_SHOE_TOP_Y) {
  const P = PANTOGRAPH;
  const carrierBottomY = shoeTopY - P.shoe.panThicknessM - P.shoe.carrierHeightM;
  const topShaftY = carrierBottomY - P.shoe.springRiseM;
  const roofY = upperRoofYAtX(0);
  const pedestalTopY = roofY + P.pedestal.heightM;
  const beamBottomY = pedestalTopY + P.insulator.heightM;
  const beamTopY = beamBottomY + P.baseFrame.beamHeightM;
  const mainShaftY = beamTopY + P.mainShaft.aboveBeamM;
  const knee = kneeFor(mainShaftY, topShaftY, topShaftY + PANTOGRAPH_CONTACT_SHOE_TOP_Y - shoeTopY);
  return {
    roofY,
    pedestalTopY,
    beamBottomY,
    beamTopY,
    mainShaftY,
    kneeY: knee.y,
    kneeZ: knee.z,
    topShaftY,
    carrierBottomY,
    shoeTopY,
  };
}

class Helix extends THREE.Curve<THREE.Vector3> {
  private readonly a: THREE.Vector3;
  private readonly b: THREE.Vector3;
  private readonly radius: number;
  private readonly turns: number;
  private readonly u = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  constructor(a: THREE.Vector3, b: THREE.Vector3, radius: number, turns: number) {
    super();
    this.a = a;
    this.b = b;
    this.radius = radius;
    this.turns = turns;
    const axis = b.clone().sub(a).normalize();
    this.u.copy(Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).cross(axis).normalize();
    this.v.crossVectors(axis, this.u);
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const angle = t * this.turns * Math.PI * 2;
    return target.copy(this.a).lerp(this.b, t)
      .addScaledVector(this.u, Math.cos(angle) * this.radius)
      .addScaledVector(this.v, Math.sin(angle) * this.radius);
  }
}

/** 下げた姿との差（高さ・レール方向）を持つ頂点の属性の名前。 */
export const PANTOGRAPH_LOWERED_ATTRIBUTE = "lowered";

/**
 * パンタグラフと台の geometry。原点は、車体の中心線の上・レール面・パンタグラフの中心。上げた姿で、下げた姿との差を
 * `lowered` に持つ。`roofHex` は台の色（屋根の塗り）。
 */
export function createPantographGeometry(roofHex: number): THREE.BufferGeometry {
  const geometry = posedGeometry(roofHex, PANTOGRAPH_CONTACT_SHOE_TOP_Y);
  const low = posedGeometry(roofHex, PANTOGRAPH_LOWERED_SHOE_TOP_Y);
  const [raised, lowered] = [geometry.getAttribute("position"), low.getAttribute("position")];
  const offsets = new Float32Array(raised.count * 2);
  for (let i = 0; i < raised.count; i += 1) offsets.set([lowered.getY(i) - raised.getY(i), lowered.getZ(i) - raised.getZ(i)], i * 2);
  geometry.setAttribute(PANTOGRAPH_LOWERED_ATTRIBUTE, new THREE.BufferAttribute(offsets, 2));
  low.dispose();
  return geometry;
}

/** 舟の上端が `shoeTopY` にある姿。頂点の数と並びは、高さによらず同じ。 */
function posedGeometry(roofHex: number, shoeTopY: number): THREE.BufferGeometry {
  const P = PANTOGRAPH;
  const L = pantographLayout(shoeTopY);
  const positions: number[] = [];
  const normals: number[] = [];
  const colours: number[] = [];
  const colour = new THREE.Color();
  const push = (geometry: THREE.BufferGeometry, hex: number) => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const p = flat.getAttribute("position");
    const n = flat.getAttribute("normal");
    colour.setHex(hex);
    for (let i = 0; i < p.count; i += 1) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      colours.push(colour.r, colour.g, colour.b);
    }
    if (flat !== geometry) flat.dispose();
    geometry.dispose();
  };
  const up = new THREE.Vector3(0, 1, 0);
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  /** a から b への管。太さを変えるときは a 側が r0。両端は閉じる。 */
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r0: number, hex: number, r1 = r0, radial = 8) => {
    const delta = b.clone().sub(a);
    const geometry = new THREE.CylinderGeometry(r1, r0, delta.length(), radial, 1, false);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, delta.clone().normalize()));
    geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    push(geometry, hex);
  };
  const box = (cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, hex: number) => {
    const geometry = new THREE.BoxGeometry(sx, sy, sz);
    geometry.translate(cx, cy, cz);
    push(geometry, hex);
  };
  /** コイルばね。1巻きを6つに割った三角の断面の管で、両端を小さい円板で閉じる。 */
  const spring = (a: THREE.Vector3, b: THREE.Vector3, coilRadius: number, wireRadius: number, turns: number, hex: number) => {
    push(new THREE.TubeGeometry(new Helix(a, b, coilRadius, turns), Math.round(turns * 6), wireRadius, 3, false), hex);
    const axis = b.clone().sub(a).normalize();
    tube(a.clone().addScaledVector(axis, -wireRadius), a.clone().addScaledVector(axis, wireRadius), coilRadius + wireRadius, hex, coilRadius + wireRadius, 6);
    tube(b.clone().addScaledVector(axis, -wireRadius), b.clone().addScaledVector(axis, wireRadius), coilRadius + wireRadius, hex, coilRadius + wireRadius, 6);
  };
  const C = PANTOGRAPH_COLOURS;
  const w = P.frameHalfWidthM;
  const shaftZ = P.mainShaftHalfSpacingM;

  // 台：側面から見た輪郭を、枕木方向に押し出す。運転台寄りの端は長い丸、反対の端は短く立った面。
  // 底は屋根の丸みの中へ沈める。
  {
    const { baseLengthM, cabEndRunM, rearEndRunM, heightM, baseWidthM, topWidthM } = P.pedestal;
    const bottomY = upperRoofYAtX(baseWidthM / 2) - 0.02;
    const profile: Array<[number, number]> = [];
    const steps = 6;
    for (let i = steps; i >= 0; i -= 1) {
      const t = (i / steps) * (Math.PI / 2);
      profile.push([-baseLengthM / 2 + cabEndRunM * (1 - Math.sin(t)), L.roofY + heightM * Math.cos(t)]);
    }
    profile.push([baseLengthM / 2 - rearEndRunM, L.pedestalTopY], [baseLengthM / 2, L.roofY]);
    // profile は −z の裾から +z の裾まで、上を通る。
    const halfAt = (y: number) => THREE.MathUtils.lerp(baseWidthM / 2, topWidthM / 2, THREE.MathUtils.clamp((y - L.roofY) / heightM, 0, 1));
    colour.setHex(roofHex);
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
      const normal = b.clone().sub(a).cross(d.clone().sub(a)).normalize();
      for (const p of [a, b, c, a, c, d]) {
        positions.push(p.x, p.y, p.z);
        normals.push(normal.x, normal.y, normal.z);
        colours.push(colour.r, colour.g, colour.b);
      }
    };
    for (let i = 0; i < profile.length - 1; i += 1) {
      const [z0, y0] = profile[i];
      const [z1, y1] = profile[i + 1];
      if (Math.abs(z1 - z0) < 1e-9 && Math.abs(y1 - y0) < 1e-9) continue;
      quad(v(-halfAt(y0), y0, z0), v(-halfAt(y1), y1, z1), v(halfAt(y1), y1, z1), v(halfAt(y0), y0, z0));
      for (const side of [-1, 1]) {
        const a = v(side * halfAt(y0), y0, z0);
        const b = v(side * halfAt(y1), y1, z1);
        const c = v(side * (baseWidthM / 2), bottomY, z1);
        const d = v(side * (baseWidthM / 2), bottomY, z0);
        if (side < 0) quad(a, d, c, b); else quad(a, b, c, d);
      }
    }
    for (const end of [-1, 1]) {
      const z = end * baseLengthM / 2;
      const a = v(-baseWidthM / 2, L.roofY, z);
      const b = v(baseWidthM / 2, L.roofY, z);
      const c = v(baseWidthM / 2, bottomY, z);
      const d = v(-baseWidthM / 2, bottomY, z);
      if (end < 0) quad(a, b, c, d); else quad(a, d, c, b);
    }
  }

  // 碍子・台枠・主軸の軸受け。横の梁は、上の面を長手の梁の上の面にそろえ、機器の下に置く。
  const frame = P.baseFrame;
  const beamHalfLength = shaftZ + P.mainShaft.bearingDepthM / 2 + frame.overhangM;
  const beamCentreY = (L.beamBottomY + L.beamTopY) / 2;
  const crossBeamY = L.beamTopY - frame.crossBeamHeightM / 2;
  const cylinder = P.cylinder;
  const cylinderFromZ = -shaftZ + cylinder.fromShaftM + cylinder.flangeLengthM;
  const cylinderToZ = cylinderFromZ + cylinder.lengthM;
  const springFromZ = cylinderToZ + cylinder.rodLengthM;
  const springToZ = springFromZ + P.mainSpring.lengthM;
  for (const x of [-w, w]) {
    for (const z of [-P.insulator.halfSpacingM, P.insulator.halfSpacingM]) {
      const body = new THREE.CylinderGeometry(P.insulator.radiusM * 0.8, P.insulator.radiusM, P.insulator.heightM, 10);
      body.translate(x, L.pedestalTopY + P.insulator.heightM / 2, z);
      push(body, C.insulator);
    }
    for (const z of [-shaftZ, shaftZ]) {
      const bearingTopY = L.mainShaftY + P.mainShaft.radiusM;
      box(x, (L.beamTopY + bearingTopY) / 2, z, P.mainShaft.bearingWidthM, bearingTopY - L.beamTopY, P.mainShaft.bearingDepthM, C.frame);
    }
    box(x, beamCentreY, 0, frame.beamWidthM, frame.beamHeightM, beamHalfLength * 2, C.frame);
  }
  const crossBeamZs = [
    -beamHalfLength + frame.crossBeamDepthM / 2,
    cylinderFromZ + cylinder.lengthM * 0.2,
    cylinderFromZ + cylinder.lengthM * 0.8,
    springToZ + frame.crossBeamDepthM / 2,
    beamHalfLength - frame.crossBeamDepthM / 2,
  ];
  for (const z of crossBeamZs) box(0, crossBeamY, z, w * 2 - frame.beamWidthM, frame.crossBeamHeightM, frame.crossBeamDepthM, C.frame);

  // 主軸・下の腕・膝・上の腕
  const top = (x: number) => v(x, L.topShaftY, 0);
  for (const end of [-1, 1]) {
    const z = end * shaftZ;
    const kneeZ = end * L.kneeZ;
    tube(v(-w - P.mainShaft.overhangM, L.mainShaftY, z), v(w + P.mainShaft.overhangM, L.mainShaftY, z), P.mainShaft.radiusM, C.frame);
    tube(v(-w, L.kneeY, kneeZ), v(w, L.kneeY, kneeZ), P.crossTubeRadiusM, C.frame);
    for (const x of [-w, w]) {
      const arm = P.lowerArm;
      const root = v(x, L.mainShaftY, z);
      const knee = v(x, L.kneeY, kneeZ);
      const along = (t: number) => root.clone().lerp(knee, t);
      const socketT = arm.socketLengthM / root.distanceTo(knee);
      // 根元の受け（鋳物）→ 太い管 → 継ぎ手 → 細い管
      tube(root, along(socketT), arm.socketRadiusM, C.frame, arm.rootRadiusM + arm.collarExtraM);
      tube(along(socketT), along(arm.stepAt), arm.rootRadiusM, C.frame);
      tube(along(arm.stepAt), along(arm.stepAt + arm.stepLengthT), arm.rootRadiusM + arm.collarExtraM, C.frame);
      tube(along(arm.stepAt + arm.stepLengthT), knee, arm.tipRadiusM, C.frame);
      tube(v(x - P.hingeBoss.lengthM / 2, L.kneeY, kneeZ), v(x + P.hingeBoss.lengthM / 2, L.kneeY, kneeZ), P.hingeBoss.radiusM, C.frame, P.hingeBoss.radiusM, 10);
      tube(knee, top(x), P.upperArmRadiusM, C.frame);
    }
    // 筋交い：運転台寄りの半分は −x の膝から +x の頂部へ、反対の半分はその点対称。
    tube(v(end * w, L.kneeY, kneeZ), top(-end * w), P.braceRadiusM, C.frame, P.braceRadiusM, 6);
  }
  tube(v(-w - P.hingeBoss.lengthM / 2, L.topShaftY, 0), v(w + P.hingeBoss.lengthM / 2, L.topShaftY, 0), P.crossTubeRadiusM, C.frame);

  // 舟：頂部の継ぎ手、前後へ張り出したばねの受け、「ハ」の字の支えのばね、暗い受け、板。
  {
    const s = P.shoe;
    for (const x of [-w, w]) {
      tube(v(x - P.hingeBoss.lengthM / 2, L.topShaftY, 0), v(x + P.hingeBoss.lengthM / 2, L.topShaftY, 0), P.hingeBoss.radiusM, C.frame, P.hingeBoss.radiusM, 10);
      box(x, L.topShaftY, 0, s.seatWidthM, s.seatHeightM, s.seatLengthM, C.frame);
      for (const side of [-1, 1]) {
        spring(v(x, L.topShaftY + s.seatHeightM / 2, side * s.springFootHalfM), v(x, L.carrierBottomY, side * s.springHeadHalfM), s.springCoilRadiusM, s.springWireRadiusM, s.springTurns, C.spring);
      }
    }
    box(0, L.carrierBottomY + s.carrierHeightM / 2, 0, s.flatWidthM, s.carrierHeightM, s.carrierDepthM, C.carrier);

    // 板：平らな所と、円弧で下がるホーン。先へ行くほど細い。
    const run = (s.overallWidthM - s.flatWidthM) / 2;
    const sweep = 2 * Math.atan2(s.hornDropM, run);
    const radius = run / Math.sin(sweep);
    type Station = { x: number; y: number; nx: number; ny: number; depth: number };
    const right: Station[] = [];
    const hornSteps = 8;
    for (let i = 0; i <= hornSteps; i += 1) {
      const t = i / hornSteps;
      const phi = t * sweep;
      right.push({
        x: s.flatWidthM / 2 + radius * Math.sin(phi),
        y: L.shoeTopY - radius * (1 - Math.cos(phi)),
        nx: Math.sin(phi), ny: Math.cos(phi),
        depth: THREE.MathUtils.lerp(s.panDepthM, s.hornTipDepthM, t * t),
      });
    }
    const stations: Station[] = [...right.map((p) => ({ ...p, x: -p.x, nx: -p.nx })).reverse(), ...right];
    colour.setHex(C.shoe);
    const corner = (p: Station, face: "top" | "bottom", side: -1 | 1) => {
      const drop = face === "top" ? 0 : s.panThicknessM;
      return v(p.x - p.nx * drop, p.y - p.ny * drop, side * p.depth / 2);
    };
    const emit = (points: THREE.Vector3[], ns: THREE.Vector3[]) => {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        positions.push(points[i].x, points[i].y, points[i].z);
        normals.push(ns[i].x, ns[i].y, ns[i].z);
        colours.push(colour.r, colour.g, colour.b);
      }
    };
    const front = v(0, 0, 1);
    const back = v(0, 0, -1);
    for (let i = 0; i < stations.length - 1; i += 1) {
      const a = stations[i];
      const b = stations[i + 1];
      const na = v(a.nx, a.ny, 0);
      const nb = v(b.nx, b.ny, 0);
      emit([corner(a, "top", 1), corner(b, "top", 1), corner(b, "top", -1), corner(a, "top", -1)], [na, nb, nb, na]);
      emit([corner(a, "bottom", -1), corner(b, "bottom", -1), corner(b, "bottom", 1), corner(a, "bottom", 1)], [na.clone().negate(), nb.clone().negate(), nb.clone().negate(), na.clone().negate()]);
      emit([corner(a, "bottom", 1), corner(b, "bottom", 1), corner(b, "top", 1), corner(a, "top", 1)], [front, front, front, front]);
      emit([corner(a, "top", -1), corner(b, "top", -1), corner(b, "bottom", -1), corner(a, "bottom", -1)], [back, back, back, back]);
    }
    for (const [p, sign] of [[stations[0], -1], [stations[stations.length - 1], 1]] as Array<[Station, number]>) {
      const tangent = v(p.ny * sign, -p.nx * sign, 0);
      const quad = [corner(p, "top", 1), corner(p, "bottom", 1), corner(p, "bottom", -1), corner(p, "top", -1)];
      if (sign < 0) quad.reverse();
      emit(quad, [tangent, tangent, tangent, tangent]);
    }
  }

  // 台枠の上の機器：下げシリンダ（横の梁2本の上）→ 主ばね → 留めの柱（横の梁の上）。鉤は手前の長手の梁の上。
  {
    const x = cylinder.xM;
    const y = L.beamTopY + cylinder.radiusM;
    tube(v(x, y, cylinderFromZ), v(x, y, cylinderToZ), cylinder.radiusM, C.frame, cylinder.radiusM, 12);
    tube(v(x, y, cylinderFromZ - cylinder.flangeLengthM), v(x, y, cylinderFromZ), cylinder.radiusM + cylinder.flangeM, C.frame, cylinder.radiusM + cylinder.flangeM, 12);
    tube(v(x, y, cylinderToZ), v(x, y, springFromZ), cylinder.rodRadiusM, C.frame);
    spring(v(x, y, springFromZ), v(x, y, springToZ), P.mainSpring.coilRadiusM, P.mainSpring.wireRadiusM, P.mainSpring.turns, C.spring);
    const anchorTopY = y + P.mainSpring.coilRadiusM;
    box(x, (L.beamTopY + anchorTopY) / 2, springToZ + frame.crossBeamDepthM / 2, P.mainSpring.coilRadiusM * 2, anchorTopY - L.beamTopY, frame.crossBeamDepthM, C.frame);
    const h = P.hook;
    box(-w, L.beamTopY + h.heightM / 2, h.zM, h.widthM, h.heightM, h.thicknessM, C.frame);
    const head = new THREE.CylinderGeometry(0, h.headRadiusM, h.headLengthM, 3);
    head.rotateZ(Math.PI / 2);
    head.translate(-w, L.beamTopY + h.heightM + h.headRadiusM / 2, h.zM - h.thicknessM / 2);
    push(head, C.frame);
  }

  // 台の横の管（−x の側面に沿う）：運転台寄りの箱から立ち上がり、垂れながら後ろへ進んで裾に着く。
  {
    const hose = P.hose;
    const x = -(P.pedestal.baseWidthM / 2 + hose.radiusM);
    const roofAt = upperRoofYAtX(x);
    const points = [0, 0.25, 0.6, 1].map((t) => v(
      x,
      roofAt + hose.radiusM + hose.startAboveRoofM * (1 - t) ** 2,
      THREE.MathUtils.lerp(hose.startZM, hose.endZM, t),
    ));
    for (let i = 1; i < points.length; i += 1) tube(points[i - 1], points[i], hose.radiusM, C.hose);
    box(x, roofAt + (hose.startAboveRoofM + hose.radiusM * 2) / 2, hose.startZM - hose.boxM / 2, hose.boxM, hose.startAboveRoofM + hose.radiusM * 2, hose.boxM, roofHex);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export const PANTOGRAPH_MATERIAL_NAME = "deha200-pantograph";

/** 頂点の色で塗る、つやの無い材質（塗った鉄と、くもった軽合金）。 */
export function createPantographMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.1 });
  material.name = PANTOGRAPH_MATERIAL_NAME;
  // 間引き（trainSlim.ts）に、捨てずに残す属性を伝える。
  material.userData.readsAttributes = [PANTOGRAPH_LOWERED_ATTRIBUTE];
  return material;
}
