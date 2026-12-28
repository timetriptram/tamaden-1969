// 歩道の縁の電柱と配電線（2026-11-01、沿道の調べ `docs/history/2026-11-01_STREET_BUILDING_CHARACTER_SURVEY.md`）。
//
// 渋谷—三軒茶屋の1968–69年の写真には、どこにも、架線の柱とは別の背の高いコンクリートの電柱が
// 歩道の縁に立ち、腕木の碍子から配電線が道に沿って何本も張られている：上通（Sassy 0112、
// 左の柱は3階建てより高く、腕の曲がった街灯を付ける）、上通（東急フォトミュージアム 品番02088000788）、道玄坂上
// （東急フォトミュージアム 品番02088001900）、大坂（Sassy 0113）、大橋（東急フォトミュージアム 品番02088000579）、三宿
// （東急フォトミュージアム 品番02088000796）、三軒茶屋（東急フォトミュージアム 品番02088000793・東急フォトミュージアム 品番02088000795）。配電線は空の大部分にかかり、
// 道を斜めに横切る線もある。
//
// 柱の位置・高さ・腕木の段・線の本数は図面が無く、写真から読んだ宣言値（REC-3）。柱は架線の
// 柱（contactLine.ts、縁石の0.44 m外）どうしの中ほどに立て、街灯（縁石の0.54 m外）の近くは
// 避ける。形はここ、どこに立てるかは `planUtilityPoles` が縁石表（axisKerbs）から決める。
import * as THREE from "three";

import { CONTACT_LINE_POLE_KERB_SETBACK_M, contactLinePoleCandidatePoints, planContactLineSupports } from "./contactLine.ts";
import { kerbOffsetAt, worldPoint } from "./routeFrame.ts";
import { CONTACT_LINE_ANCHORS, PHOTO_READ_SPANS } from "./contactLineAnchors.ts";
import { SHARED_TRACK_START, SPINE_LENGTH, trackCentreSpacing_m } from "./tamadenRoute.ts";

export const UTILITY_POLE = Object.freeze({
  /** 縁石の線から歩道の側へ。 */
  setBackM: 0.5,
  /** 地面から柱の頭まで。Sassy 0112の柱は3階建て（約10 m）の屋上より高い。 */
  heightM: 12,
  /** 柱の足を地面の下へ埋める長さ（歩道の高さの差を隠す）。 */
  buriedM: 0.6,
  baseRadiusM: 0.17,
  topRadiusM: 0.1,
  /** 街灯からこれより近い所には立てない。 */
  clearOfLampM: 4,
  /**
   * 架線の柱からこれより近い所には立てない。脇道の口を避けてずらした先が、架線の柱のすぐ隣にならない
   * ようにする。架線の柱が 15 m ごとの所では、中ほど（両方の柱から 7.5 m）にだけ立てられる。
   */
  clearOfContactPoleM: 6,
  /**
   * 同じ側の電柱どうしの最小の間隔。全線の架線の柱は 30 m ごとで、その中ほどに立つ電柱も 30 m ごとに
   * なる。道玄坂上の出口の曲線だけは架線の柱が 15 m ごとに詰まり、その中ほどすべてに立てると電柱も
   * 15 m ごとになって、片側に柱が 7〜8 m おきに並んだ（2026-12-04 作者「密すぎる」）。配電線の柱を
   * 曲線で詰める理由は無いので、ほかの区間と同じ間隔を下回らないよう、詰まった所は1つおきにする。
   */
  minSpacingM: 28,
  /** 隣の柱がこれより遠ければ線を渡さない（区間の端、脇道で大きく途切れる所）。 */
  maxSpanM: 48,
  /** 柱上の変圧器を載せる間隔（何本目ごと）。 */
  transformerEvery: 4,
  /** 道を横切る線を張る間隔（何本目ごと）。 */
  crossingEvery: 3,
  colour: "#a9a69d",
});

/**
 * 腕木の段。`heightM` は地面から、`offsetsM` は柱の中心から道の外（+）と内（−）への碍子の位置。
 * 線は同じ段の同じ碍子どうしを結ぶ。
 */
export const UTILITY_ARMS: ReadonlyArray<{ id: string; heightM: number; lengthM: number; offsetsM: readonly number[]; wireRadiusM: number; sagM: number }> = Object.freeze([
  { id: "high-voltage", heightM: 11.5, lengthM: 1.8, offsetsM: [-0.75, 0, 0.75], wireRadiusM: 0.014, sagM: 0.35 },
  { id: "low-voltage", heightM: 9.4, lengthM: 1.2, offsetsM: [-0.45, 0.15, 0.45], wireRadiusM: 0.017, sagM: 0.45 },
]);

// 通信線のケーブル（高さ7.2 m の太く黒い1本）は描かない（2026-11-02 作者「考証に無い、道路のような
// 黒い帯に見える」）。写真で位置と太さを確かめていなかった。

export interface UtilityPole {
  distanceM: number;
  side: 1 | -1;
  lateralM: number;
}

/**
 * 写真で、縁石の線に電柱が立っていないと分かる所。自動で割り付けた柱がここに落ちたら立てない。ほかの柱は動かさない
 * （この柱があるものとして間隔を数える）。横断線の相手がここだった柱からは、その線が無くなる。
 *
 * 道玄坂上の交差点の北西の歩道の縁：東急フォトミュージアム 品番02088001900 は、この縁のすぐ後ろから渋谷の方を見ている。
 * ここに柱があれば、画の中ほどに太く写るが、写っていない。範囲は、撮影位置の4通りの解（互いに約8 m 離れる）の
 * どれでも画角に入る所だけ。ほかの資料では確かめられない：『よみがえる玉電』26頁下と8ミリ（YouTube o227aCP1UUk）では
 * 画角の外、8ミリ（YouTube V7GWmHzqnMo の0分33〜37秒）は撮影位置が決まらない。
 */
export const UTILITY_POLE_CLEAR_SPANS: ReadonlyArray<{ side: 1 | -1; fromM: number; toM: number }> = Object.freeze([
  { side: -1, fromM: 446, toM: 450 },
]);

/** 柱を脇道の口などの車道から外すとき、縁石に沿って前後へずらす量（近い順）。 */
const SHIFTS_M = [0, 3, -3, 6, -6, 9, -9, 12, -12];

/**
 * 併用軌道で、架線の柱が立てられない所（車道の上）。TrainSimulator の架線と、ここで引き直す架線の柱の
 * 位置が同じになるよう、両方でこれを使う。
 */
export function contactLinePoleBlocked(onRoad: (x: number, z: number) => boolean) {
  return (distanceM: number, foot: THREE.Vector3) => distanceM >= SHARED_TRACK_START && onRoad(foot.x, foot.z);
}

/** 架線の柱。 */
function contactLineSupports(onRoad?: (x: number, z: number) => boolean) {
  // 架線の柱の位置は createScene と同じ入力で引き直す（柱の間隔・曲線で詰める所・脇道の口を避けて
  // ずらす所は、位置と軌道と路面と、専用軌道の門形の位置で決まる）。門形の位置を渡さないと、そこから先の
  // 割り付けが数 m ずれ、街灯が架線の柱から離れ、電柱が架線の柱に重なる（2026-12-04、道玄坂上の出口）。
  return planContactLineSupports({
    pointAt: (distanceM, lateralM) => worldPoint(distanceM, lateralM),
    fromM: 0,
    toM: SPINE_LENGTH,
    trackOffsetsM: [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
    poleOffsetAt: (distanceM, side) => kerbOffsetAt(distanceM, side) + CONTACT_LINE_POLE_KERB_SETBACK_M,
    railTopY: 0,
    ...CONTACT_LINE_ANCHORS,
    poleBlocked: onRoad ? contactLinePoleBlocked(onRoad) : undefined,
  });
}

/**
 * 街灯の位置。写真（Sassy 0114 大橋、Sassy 0115）では、腕の曲がった街灯は架線の柱に付いている
 * （Sassy 0112 の上通では電柱に付いたものもある）。架線の柱ごとに左右交互に1つ付ける。以前は架線の柱と
 * 別に、縁石の0.54 m外へ38 mごとに自分の柱で立てていた（根拠なし）。
 */
export function planStreetLamps(onRoad?: (x: number, z: number) => boolean) {
  return contactLineSupports(onRoad)
    .filter(({ distanceM }) => distanceM >= SHARED_TRACK_START + 18 && distanceM <= SPINE_LENGTH - 20)
    .flatMap(({ distanceM: distance, ends }, index) => {
      // 国道246号の口（片側が柱でなく、道に沿った線）では、写真に街灯の付いた柱が写らない。
      if (!ends[1].post || !ends[-1].post) return [];
      // 写真で街灯の付く側を読んだ柱（大橋の島のわき、Sassy 0114・0115。246号の口の先の角、Sassy 0195）は、その側。
      const read = PHOTO_READ_SPANS.find((span) => Math.abs(span.distanceM - distance) < 1e-6)?.lampSide;
      const side = read ?? (index % 2 === 0 ? 1 : -1);
      return [{ distance, lateral: side * ends[side].offsetM }];
    });
}

/** 架線の柱の中ほど（併用軌道の区間）。 */
function midSpans(supports: readonly number[]) {
  const mids: number[] = [];
  for (let i = 0; i + 1 < supports.length; i += 1) {
    const distanceM = (supports[i] + supports[i + 1]) / 2;
    // 出口の擁壁と交差点（route 416 m付近）は避け、道玄坂の歩道が落ち着いてから。
    if (distanceM >= SHARED_TRACK_START + 10 && distanceM <= SPINE_LENGTH - 15) mids.push(distanceM);
  }
  return mids;
}

const poleLateral = (distanceM: number, side: 1 | -1) => side * (kerbOffsetAt(distanceM, side) + UTILITY_POLE.setBackM);

/**
 * 柱の候補の点（世界座標）すべて。路面の索引を作る格子を集めるために使う。架線の柱が脇道の口を
 * 避けてずれると中ほども動くので、併用軌道を1 mごとに両側とも。架線の柱の足の点も入れる。
 */
export function utilityPoleCandidatePoints() {
  const points = contactLinePoleCandidatePoints({
    pointAt: worldPoint,
    poleOffsetAt: (distanceM, side) => kerbOffsetAt(distanceM, side) + CONTACT_LINE_POLE_KERB_SETBACK_M,
  }, SHARED_TRACK_START, SPINE_LENGTH);
  for (let d = SHARED_TRACK_START; d <= SPINE_LENGTH; d += 1) {
    for (const side of [1, -1] as const) points.push(worldPoint(d, poleLateral(d, side)));
  }
  return points;
}

/**
 * 電柱を立てる所。併用軌道（道玄坂上の出口から先）で、架線の柱の中ほどに左右とも。
 * `lamps` は街灯の位置（距離程、横）で、その近くは抜く。架線の柱の真横と、同じ側の前の電柱から
 * `minSpacingM` より近い所にも立てない。`onRoad` が真を返す所（脇道の口など、
 * 歩道が無く車道の面がある所）は、縁石に沿って前後へずらし、どこも車道なら立てない。写真で柱が無いと分かる所
 * （`clearSpans`）に落ちた柱も立てない。
 */
export function planUtilityPoles(lamps: ReadonlyArray<{ distance: number; lateral: number }>, onRoad: (x: number, z: number) => boolean = () => false, clearSpans = UTILITY_POLE_CLEAR_SPANS): UtilityPole[] {
  const poles: UtilityPole[] = [];
  const supports = contactLineSupports(onRoad).map((support) => support.distanceM);
  const last: Record<1 | -1, number> = { 1: -Infinity, [-1]: -Infinity };
  for (const mid of midSpans(supports)) {
    for (const side of [1, -1] as const) {
      for (const shift of SHIFTS_M) {
        const distanceM = mid + shift;
        if (distanceM - last[side] < UTILITY_POLE.minSpacingM) continue;
        if (supports.some((support) => Math.abs(support - distanceM) < UTILITY_POLE.clearOfContactPoleM)) continue;
        const lateralM = poleLateral(distanceM, side);
        if (lamps.some((lamp) => Math.sign(lamp.lateral) === side && Math.abs(lamp.distance - distanceM) < UTILITY_POLE.clearOfLampM)) continue;
        const foot = worldPoint(distanceM, lateralM);
        if (onRoad(foot.x, foot.z)) continue;
        last[side] = distanceM;
        if (clearSpans.some((span) => span.side === side && distanceM >= span.fromM && distanceM <= span.toM)) break;
        poles.push({ distanceM, side, lateralM });
        break;
      }
    }
  }
  return poles.sort((a, b) => a.distanceM - b.distanceM);
}

/** 線の点（両端の間の放物線のたるみ）。`t` は0–1。 */
function sagPoint(a: THREE.Vector3, b: THREE.Vector3, sagM: number, t: number) {
  const point = a.clone().lerp(b, t);
  point.y -= 4 * sagM * t * (1 - t);
  return point;
}

// 線は実物（1〜2 cm）より少し太い。細いままでは数十 m 先で画素より細くなり、写真で空を埋める線の
// 束が見えなくなる。
const WIRE_PIECES = 4;

/**
 * 柱・腕木・碍子・変圧器・線を、部品ごとに1つの InstancedMesh で描く（5 draw call）。
 * 線は架線と同じく、側面だけの6角の筒を区間ごとに伸ばす。
 */
export function createUtilityLines(
  parent: THREE.Object3D,
  poles: readonly UtilityPole[],
  materials: { pole: THREE.Material; hardware: THREE.Material; insulator: THREE.Material; wire: THREE.Material },
) {
  const up = new THREE.Vector3(0, 1, 0);
  const poleMatrices: THREE.Matrix4[] = [];
  const armMatrices: THREE.Matrix4[] = [];
  const insulatorMatrices: THREE.Matrix4[] = [];
  const transformerMatrices: THREE.Matrix4[] = [];
  const wireMatrices: THREE.Matrix4[] = [];
  const wire = (from: THREE.Vector3, to: THREE.Vector3, radius: number, sagM: number) => {
    for (let piece = 0; piece < WIRE_PIECES; piece += 1) {
      const a = sagPoint(from, to, sagM, piece / WIRE_PIECES);
      const b = sagPoint(from, to, sagM, (piece + 1) / WIRE_PIECES);
      const direction = b.clone().sub(a);
      const length = direction.length();
      if (length < 1e-4) continue;
      wireMatrices.push(new THREE.Matrix4().compose(a.lerp(b, 0.5), new THREE.Quaternion().setFromUnitVectors(up, direction.divideScalar(length)), new THREE.Vector3(radius, length, radius)));
    }
  };

  // 柱ごとの足と、道の外へ向く水平の向き（腕木はこの向きに渡す）。
  const frames = poles.map((pole) => {
    const foot = worldPoint(pole.distanceM, pole.lateralM);
    const outward = worldPoint(pole.distanceM, pole.lateralM + pole.side).sub(foot).setY(0).normalize();
    return { pole, foot, outward };
  });
  const attach = (frame: (typeof frames)[number], heightM: number, offsetM: number) =>
    frame.foot.clone().addScaledVector(frame.outward, offsetM).setY(frame.foot.y + heightM);

  frames.forEach((frame, index) => {
    const { foot, outward } = frame;
    const yaw = Math.atan2(outward.x, outward.z);
    const facing = new THREE.Quaternion().setFromAxisAngle(up, yaw);
    const total = UTILITY_POLE.heightM + UTILITY_POLE.buriedM;
    poleMatrices.push(new THREE.Matrix4().compose(foot.clone().setY(foot.y - UTILITY_POLE.buriedM + total / 2), new THREE.Quaternion(), new THREE.Vector3(1, total, 1)));
    for (const arm of UTILITY_ARMS) {
      // 腕木の局所 +z が道の外。
      armMatrices.push(new THREE.Matrix4().compose(attach(frame, arm.heightM - 0.06, 0), facing, new THREE.Vector3(0.09, 0.09, arm.lengthM)));
      for (const offset of arm.offsetsM) insulatorMatrices.push(new THREE.Matrix4().compose(attach(frame, arm.heightM + 0.07, offset), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)));
    }
    const ordinal = Math.round(frame.pole.distanceM / 30);
    if (ordinal % UTILITY_POLE.transformerEvery === (frame.pole.side > 0 ? 0 : 2)) {
      // 変圧器は2台を、道の外の側の腕金に吊る。
      for (const along of [-0.28, 0.28]) {
        const tangent = new THREE.Vector3(outward.z, 0, -outward.x);
        transformerMatrices.push(new THREE.Matrix4().compose(attach(frame, 10.3, 0.42).addScaledVector(tangent, along), facing, new THREE.Vector3(1, 1, 1)));
      }
      armMatrices.push(new THREE.Matrix4().compose(attach(frame, 10.75, 0.2), facing, new THREE.Vector3(0.07, 0.07, 0.55)));
    }

    // 同じ側の次の柱へ、段ごとに線を渡す。
    const next = frames.slice(index + 1).find((other) => other.pole.side === frame.pole.side);
    if (next && next.pole.distanceM - frame.pole.distanceM <= UTILITY_POLE.maxSpanM) {
      for (const arm of UTILITY_ARMS) {
        for (const offset of arm.offsetsM) wire(attach(frame, arm.heightM + 0.14, offset), attach(next, arm.heightM + 0.14, offset), arm.wireRadiusM, arm.sagM);
      }
    }
    // ときどき、低圧の段から向かいの柱へ道を横切る線。
    if (frame.pole.side > 0 && ordinal % UTILITY_POLE.crossingEvery === 0) {
      const opposite = frames.find((other) => other.pole.side < 0 && Math.abs(other.pole.distanceM - frame.pole.distanceM) < 4);
      const low = UTILITY_ARMS[1];
      if (opposite) wire(attach(frame, low.heightM + 0.14, low.offsetsM[0]), attach(opposite, low.heightM + 0.14, low.offsetsM[0]), low.wireRadiusM, 0.9);
    }
  });

  const parts: Array<{ name: string; geometry: THREE.BufferGeometry; matrices: THREE.Matrix4[]; material: THREE.Material; castShadow: boolean }> = [
    { name: "utility-poles", geometry: new THREE.CylinderGeometry(UTILITY_POLE.topRadiusM, UTILITY_POLE.baseRadiusM, 1, 10), matrices: poleMatrices, material: materials.pole, castShadow: true },
    { name: "utility-pole-arms", geometry: new THREE.BoxGeometry(1, 1, 1), matrices: armMatrices, material: materials.hardware, castShadow: false },
    { name: "utility-pole-insulators", geometry: new THREE.CylinderGeometry(0.035, 0.05, 0.14, 8), matrices: insulatorMatrices, material: materials.insulator, castShadow: false },
    { name: "utility-pole-transformers", geometry: new THREE.CylinderGeometry(0.2, 0.2, 0.62, 12), matrices: transformerMatrices, material: materials.hardware, castShadow: false },
    { name: "utility-wires", geometry: new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), matrices: wireMatrices, material: materials.wire, castShadow: false },
  ];
  return parts.filter((part) => part.matrices.length > 0).map((part) => {
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, part.matrices.length);
    mesh.name = part.name;
    part.matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = part.castShadow;
    mesh.receiveShadow = false;
    mesh.userData = { partClass: "utility-lines", performanceClass: "instanced-static" };
    parent.add(mesh);
    return mesh;
  });
}
