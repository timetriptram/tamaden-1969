// 連接車（デハ200形の2車体3台車）を軌道へ据え付ける。自列車も他列車も同じ関数を通る。
// 編成の部位を取り出す・複製する・動かない部品の行列を固める・車輪を回す、もここに置く。

import * as THREE from "three";
import { BOGIE_CENTER_OFFSET } from "./deha200SideLayout";
import type { Deha200Interior } from "./deha200Interior.ts";
import { poseTs501SteeringLinks, WHEEL_RADIUS } from "./deha200Running.ts";
import { BODY_ROLL_AXIS_HEIGHT_M, type BodyRide } from "./rideMotion.ts";
import { orientLocalZ, routeDistanceAtChord, vehicleTrackPoint, vehicleTrackTangent } from "./routeFrame";

export interface ArticulatedUnit {
  root: THREE.Group;
  frontCar: THREE.Object3D;
  rearCar: THREE.Object3D;
  frontBogie: THREE.Object3D;
  centerBogie: THREE.Object3D;
  rearBogie: THREE.Object3D;
  /** 1軸台車の操舵のリンク4本（deha200Running.ts）。無い編成では undefined。 */
  steeringLinks: THREE.InstancedMesh | undefined;
  /** 前に据えたときの、前後の車体の台車に対する角（rad）。変わったときだけリンクを据え直す。 */
  lastSteeringYaw: [number, number];
  bellowsAssembly: THREE.Object3D;
  bellowsSleeve: THREE.Object3D;
  bellowsRibs: THREE.Object3D[];
  wheels: THREE.Mesh[];
  /** 車輪の回転量を出すための前回距離程。編成ごとに持つ。 */
  lastWheelDistanceM: number;
  pose: UnitPose;
}

/**
 * 据え付けた結果。ベクトルは編成ごとの作業領域で、その編成を次に据え付ける
 * まで有効である（毎frameの確保を避けるため）。
 */
export interface UnitPose {
  /** 車体中心（TS-501）のワールド座標。 */
  center: THREE.Vector3;
  /** 距離程が増える向きの接線。進行方向ではない。 */
  routeForward: THREE.Vector3;
  frontPoint: THREE.Vector3;
  rearPoint: THREE.Vector3;
  frontBodyForward: THREE.Vector3;
  frontBodyLateral: THREE.Vector3;
  rearBodyForward: THREE.Vector3;
  rearBodyLateral: THREE.Vector3;
  inverseRootQuaternion: THREE.Quaternion;
  frontCarWorldQuaternion: THREE.Quaternion;
  rearCarWorldQuaternion: THREE.Quaternion;
  frontBogieDistanceM: number;
  rearBogieDistanceM: number;
  frontBogieConstraintErrorM: number;
  rearBogieConstraintErrorM: number;
  articulationAngleDeg: number;
  scratchDirection: THREE.Vector3;
  scratchPose: THREE.Object3D;
  scratchRoll: THREE.Quaternion;
  scratchPitch: THREE.Quaternion;
  scratchPivot: THREE.Vector3;
  bellowsFrontEdge: THREE.Vector3;
  bellowsRearEdge: THREE.Vector3;
}

function emptyUnitPose(): UnitPose {
  return {
    center: new THREE.Vector3(),
    routeForward: new THREE.Vector3(),
    frontPoint: new THREE.Vector3(),
    rearPoint: new THREE.Vector3(),
    frontBodyForward: new THREE.Vector3(),
    frontBodyLateral: new THREE.Vector3(),
    rearBodyForward: new THREE.Vector3(),
    rearBodyLateral: new THREE.Vector3(),
    inverseRootQuaternion: new THREE.Quaternion(),
    frontCarWorldQuaternion: new THREE.Quaternion(),
    rearCarWorldQuaternion: new THREE.Quaternion(),
    frontBogieDistanceM: 0,
    rearBogieDistanceM: 0,
    frontBogieConstraintErrorM: 0,
    rearBogieConstraintErrorM: 0,
    articulationAngleDeg: 0,
    scratchDirection: new THREE.Vector3(),
    scratchPose: new THREE.Object3D(),
    scratchRoll: new THREE.Quaternion(),
    scratchPitch: new THREE.Quaternion(),
    scratchPivot: new THREE.Vector3(),
    bellowsFrontEdge: new THREE.Vector3(),
    bellowsRearEdge: new THREE.Vector3(),
  };
}

const LOCAL_Z = new THREE.Vector3(0, 0, 1);
const LOCAL_X = new THREE.Vector3(1, 0, 0);

/** `createTrain` が組んだ編成から、据え付けに要る部位を取り出す。 */
export function articulatedUnitFrom(train: THREE.Group): ArticulatedUnit {
  return {
    root: train,
    frontCar: train.userData.frontCar as THREE.Object3D,
    rearCar: train.userData.rearCar as THREE.Object3D,
    frontBogie: train.userData.frontBogie as THREE.Object3D,
    centerBogie: train.userData.centerBogie as THREE.Object3D,
    rearBogie: train.userData.rearBogie as THREE.Object3D,
    steeringLinks: (train.userData.centerBogie as THREE.Object3D).getObjectByName("ts501-steering-links") as THREE.InstancedMesh | undefined,
    lastSteeringYaw: [0, 0],
    bellowsAssembly: train.userData.bellowsAssembly as THREE.Object3D,
    bellowsSleeve: train.userData.bellowsSleeve as THREE.Object3D,
    bellowsRibs: train.userData.bellowsRibs as THREE.Object3D[],
    wheels: train.userData.wheels as THREE.Mesh[],
    lastWheelDistanceM: 0,
    pose: emptyUnitPose(),
  };
}

/**
 * 2本目の編成。geometryとmaterialは複製せず共有する（`Object3D.clone` の
 * 既定）。塗色textureの生成は初回build最大の項目のひとつなので、対向列車の
 * ために作り直さない。
 *
 * 部位の対応は**名前ではなく走査順**で取る。車輪のように名前を持たない部品が
 * あり、`clone` は子の順序を保つので、両方の木を同時に辿るのが確実である。
 *
 * `userData` は複製の間だけ外し、あとで部品ごとに浅く写す。`Object3D.copy` は
 * userData を JSON に書き出して読み戻すので、根の userData にある車体・台車・
 * 運転台の機器、部品の userData にある材質を、形の頂点やテクスチャの画素まで
 * 文字列にしていた。対向の器3本で約2.5 GB のごみになり、iPhone では読み込みの
 * 終わりにページが落ちた（2026-11-04 計測）。複製の側で userData を読むのは
 * 真偽と数だけで、根は下で複製の部位に貼り直す。
 */
export function cloneArticulatedUnit(source: THREE.Group, name: string): ArticulatedUnit {
  const userData = new Map<THREE.Object3D, Record<string, unknown>>();
  source.traverse((object) => {
    userData.set(object, object.userData);
    object.userData = {};
  });
  let clone: THREE.Group;
  try {
    clone = source.clone(true);
  } finally {
    userData.forEach((data, object) => { object.userData = data; });
  }
  clone.name = name;
  const correspondence = new Map<THREE.Object3D, THREE.Object3D>();
  const walk = (a: THREE.Object3D, b: THREE.Object3D) => {
    correspondence.set(a, b);
    b.userData = { ...a.userData };
    a.children.forEach((child, index) => walk(child, b.children[index]));
  };
  walk(source, clone);
  const mapped = <T extends THREE.Object3D>(original: T) => correspondence.get(original) as T;
  clone.userData = {
    ...source.userData,
    frontCar: mapped(source.userData.frontCar as THREE.Object3D),
    rearCar: mapped(source.userData.rearCar as THREE.Object3D),
    frontBogie: mapped(source.userData.frontBogie as THREE.Object3D),
    centerBogie: mapped(source.userData.centerBogie as THREE.Object3D),
    rearBogie: mapped(source.userData.rearBogie as THREE.Object3D),
    bellowsAssembly: mapped(source.userData.bellowsAssembly as THREE.Object3D),
    bellowsSleeve: mapped(source.userData.bellowsSleeve as THREE.Object3D),
    bellowsRibs: (source.userData.bellowsRibs as THREE.Object3D[]).map(mapped),
    wheels: (source.userData.wheels as THREE.Mesh[]).map(mapped),
  };
  return articulatedUnitFrom(clone);
}

/**
 * 車体・台車に対して動かない部品の局所行列を固める。
 *
 * 1編成は約700個の Object3D で、自列車と対向の器6編成で約4,200個ある。
 * 毎frame全部の局所行列を位置・回転・縮尺から組み直していたが、車体に対して
 * 動くのは下の部位だけである（2026-10-26、走行と全視点で局所行列の変化を
 * 実測して確かめた）。固めた部品も、親が動けば world 行列は親から引き継ぐ。
 * 部品を毎frame動かすものを足したときは、ここで除外すること。
 * 返り値は固めた数。
 */
export function freezeStaticVehicleTransforms(train: THREE.Group) {
  const cab = train.userData.cabControls as Deha200Interior["cabControls"];
  const animated = new Set<THREE.Object3D>([
    train,
    train.userData.frontCar as THREE.Object3D,
    train.userData.rearCar as THREE.Object3D,
    train.userData.frontBogie as THREE.Object3D,
    train.userData.centerBogie as THREE.Object3D,
    train.userData.rearBogie as THREE.Object3D,
    train.userData.bellowsAssembly as THREE.Object3D,
    train.userData.bellowsSleeve as THREE.Object3D,
    ...(train.userData.bellowsRibs as THREE.Object3D[]),
    ...(train.userData.wheels as THREE.Object3D[]),
    cab.front.master, cab.front.brake, cab.rear.master, cab.rear.brake,
  ]);
  let frozen = 0;
  train.traverse((object) => {
    if (animated.has(object)) return;
    object.updateMatrix();
    object.matrixAutoUpdate = false;
    frozen += 1;
  });
  return frozen;
}

/**
 * 編成を距離程 `routeDistanceM`・横距離 `lateralM` の軌道へ据え付ける。
 *
 * `routeDistanceM` は車体中心（TS-501）の距離程であって、運転士の距離計とは
 * 違う。`lateralM` は走る軌道で、左側通行なので進行方向で入れ替わる。
 */
/**
 * `ride` は車体の揺れ（rideMotion.ts）。車体を、端台車の心皿と連接台車の高さで据え、
 * ばねの高さを軸に左右へ傾ける。台車は動かさない。左右の傾きは、前後の車体で同じ
 * （連接台車の上でつながっているので。assumed）。
 */
export function poseArticulatedUnit(unit: ArticulatedUnit, routeDistanceM: number, lateralM: number, ride?: BodyRide): UnitPose {
  const { root, frontCar, rearCar, frontBogie, centerBogie, rearBogie, pose } = unit;
  const frontBogieDistance = routeDistanceAtChord(routeDistanceM, 1, BOGIE_CENTER_OFFSET, lateralM);
  const rearBogieDistance = routeDistanceAtChord(routeDistanceM, -1, BOGIE_CENTER_OFFSET, lateralM);
  const p = pose.center.copy(vehicleTrackPoint(routeDistanceM, lateralM));
  const articulationFrontPoint = pose.frontPoint.copy(vehicleTrackPoint(frontBogieDistance, lateralM));
  const articulationRearPoint = pose.rearPoint.copy(vehicleTrackPoint(rearBogieDistance, lateralM));
  const routeForward = pose.routeForward.copy(vehicleTrackTangent(routeDistanceM, 0.75, lateralM));
  pose.frontBogieDistanceM = frontBogieDistance;
  pose.rearBogieDistanceM = rearBogieDistance;

  root.position.copy(p);
  // D-VEH uses local -Z as the Shibuya -> Ohashi running direction.
  // Route furniture is authored with +Z forward, but the vehicle must map
  // its negative longitudinal axis onto the increasing route tangent.
  orientLocalZ(root, pose.scratchDirection.copy(routeForward).negate());
  const inverseTrainQuaternion = pose.inverseRootQuaternion.copy(root.quaternion).invert();

  // Place every bogie centre on its sampled rail point. The body groups
  // remain hinged at the train origin (TS-501) and take their heading from
  // the straight chord between their two constrained bogie centres.
  frontBogie.position.copy(articulationFrontPoint).sub(p).applyQuaternion(inverseTrainQuaternion);
  centerBogie.position.set(0, 0, 0);
  rearBogie.position.copy(articulationRearPoint).sub(p).applyQuaternion(inverseTrainQuaternion);
  frontCar.position.set(0, 0, 0);
  rearCar.position.set(0, 0, 0);

  const setAssemblyLocalZFromWorld = (assembly: THREE.Object3D, worldLocalZ: THREE.Vector3) => {
    orientLocalZ(pose.scratchPose, worldLocalZ);
    assembly.quaternion.copy(inverseTrainQuaternion).multiply(pose.scratchPose.quaternion);
  };
  pose.frontBodyForward.copy(articulationFrontPoint).sub(p).normalize();
  pose.frontBodyLateral.set(pose.frontBodyForward.z, 0, -pose.frontBodyForward.x).normalize();
  // 渋谷ゆきの運転台はこちら。車体は回らないので、先頭になるのは後位車の
  // 反対端であって、前位車を裏返したものではない。
  pose.rearBodyForward.copy(articulationRearPoint).sub(p).normalize();
  pose.rearBodyLateral.set(pose.rearBodyForward.z, 0, -pose.rearBodyForward.x).normalize();
  setAssemblyLocalZFromWorld(frontCar, pose.scratchDirection.copy(pose.frontBodyForward).negate());
  setAssemblyLocalZFromWorld(rearCar, pose.scratchDirection.copy(articulationRearPoint).sub(p));
  setAssemblyLocalZFromWorld(frontBogie, vehicleTrackTangent(frontBogieDistance, 0.75, lateralM).negate());
  setAssemblyLocalZFromWorld(centerBogie, pose.scratchDirection.copy(routeForward).negate());
  setAssemblyLocalZFromWorld(rearBogie, vehicleTrackTangent(rearBogieDistance, 0.75, lateralM).negate());

  // 操舵のリンク：車体の心皿のフレームのピンは車体と一緒に回り、端は軸箱の上の溝を滑る。
  // 車体が台車に対して回った角は、台車の local で見た車体の向き（上から見た角）。
  if (unit.steeringLinks) {
    const yawAgainstBogie = (car: THREE.Object3D) => {
      const q = pose.scratchPose.quaternion.copy(centerBogie.quaternion).invert().multiply(car.quaternion);
      return 2 * Math.atan2(q.y, q.w);
    };
    const frontYaw = yawAgainstBogie(frontCar);
    const rearYaw = yawAgainstBogie(rearCar);
    if (Math.abs(frontYaw - unit.lastSteeringYaw[0]) > 1e-5 || Math.abs(rearYaw - unit.lastSteeringYaw[1]) > 1e-5) {
      poseTs501SteeringLinks(unit.steeringLinks, frontYaw, rearYaw);
      unit.lastSteeringYaw[0] = frontYaw;
      unit.lastSteeringYaw[1] = rearYaw;
    }
  }

  // 車体の揺れ。操舵の角を読んだ後に掛ける（傾きが上から見た角に混ざらないように）。
  // 車体の local の原点は連接台車の上。前位車の端は −z、後位車の端は +z にある。
  if (ride) {
    pose.scratchRoll.setFromAxisAngle(LOCAL_Z, ride.rollRad);
    const tilt = (car: THREE.Object3D, endLiftM: number, alongM: number, endSide: 1 | -1) => {
      const pitch = (-endSide * (endLiftM - ride.centreLiftM)) / BOGIE_CENTER_OFFSET;
      car.quaternion.multiply(pose.scratchPitch.setFromAxisAngle(LOCAL_X, pitch));
      car.position.y += ride.centreLiftM;
      // 心皿まわりのすき間の分だけ、車体は台車から前後へずれる。編成の local では −z が距離程の増える向き。
      car.position.z -= alongM;
      const before = pose.scratchDirection.set(0, BODY_ROLL_AXIS_HEIGHT_M, 0).applyQuaternion(car.quaternion);
      car.quaternion.multiply(pose.scratchRoll);
      car.position.add(before).sub(pose.scratchPivot.set(0, BODY_ROLL_AXIS_HEIGHT_M, 0).applyQuaternion(car.quaternion));
    };
    tilt(frontCar, ride.frontLiftM, ride.frontAlongM, -1);
    tilt(rearCar, ride.rearLiftM, ride.rearAlongM, 1);
  }

  // The flexible hood spans the two moving body end-frames. Each visible
  // rib receives an interpolated pose, so the gangway bends about TS-501
  // instead of remaining a rigid sleeve through the curve.
  unit.bellowsAssembly.position.set(0, 0, 0);
  unit.bellowsAssembly.quaternion.identity();
  unit.bellowsAssembly.scale.set(1, 1, 1);
  pose.bellowsFrontEdge.set(0, 0, -0.28).applyQuaternion(frontCar.quaternion).add(frontCar.position);
  pose.bellowsRearEdge.set(0, 0, 0.28).applyQuaternion(rearCar.quaternion).add(rearCar.position);
  unit.bellowsSleeve.position.copy(pose.bellowsFrontEdge).lerp(pose.bellowsRearEdge, 0.5);
  unit.bellowsSleeve.quaternion.slerpQuaternions(frontCar.quaternion, rearCar.quaternion, 0.5);
  unit.bellowsSleeve.scale.set(1, 1, pose.bellowsFrontEdge.distanceTo(pose.bellowsRearEdge) / 0.56);
  unit.bellowsRibs.forEach((rib, index) => {
    const interpolation = unit.bellowsRibs.length === 1 ? 0.5 : index / (unit.bellowsRibs.length - 1);
    rib.position.copy(pose.bellowsFrontEdge).lerp(pose.bellowsRearEdge, interpolation);
    rib.quaternion.slerpQuaternions(frontCar.quaternion, rearCar.quaternion, interpolation);
    rib.scale.set(1, 1, 1);
  });

  pose.frontBogieConstraintErrorM = Math.abs(articulationFrontPoint.distanceTo(p) - BOGIE_CENTER_OFFSET);
  pose.rearBogieConstraintErrorM = Math.abs(articulationRearPoint.distanceTo(p) - BOGIE_CENTER_OFFSET);
  root.updateMatrixWorld(true);
  frontCar.getWorldQuaternion(pose.frontCarWorldQuaternion);
  rearCar.getWorldQuaternion(pose.rearCarWorldQuaternion);
  pose.articulationAngleDeg = THREE.MathUtils.radToDeg(
    pose.frontCarWorldQuaternion.angleTo(pose.rearCarWorldQuaternion),
  );
  return pose;
}

/** 走った分だけ車輪を回す。ワープのような跳びでは回さない。 */
export function rollUnitWheels(unit: ArticulatedUnit, distanceM: number) {
  const wheelTravel = distanceM - unit.lastWheelDistanceM;
  if (Math.abs(wheelTravel) < 2) {
    unit.wheels.forEach((wheel) => wheel.rotateY(-(wheel.userData.rollSign ?? 1) * wheelTravel / WHEEL_RADIUS));
  }
  unit.lastWheelDistanceM = distanceM;
}
