// カメラを据える。視点（運転席・客席・追尾・俯瞰・レビュー）と車体の点検の視点ごとに、
// 車両の姿勢と操作の状態（runtimeControls.ts）から位置と注視点を決め、切り替えを補間する。
// 計算の小さな部品（焦点距離・寄り引き・周回の式）は cameraControls.ts にある。
import * as THREE from "three";
import { CAR_BODY_LENGTH, CAR_CENTER_OFFSET } from "./deha200SideLayout";
import { frontWindowGlassCorners3D, frontWindowPlaneNormal } from "./deha200Geometry";
import {
  CAB_DEFAULT_PITCH,
  CAB_VIEWPOINT,
  CAMERA_FOLLOW_RESPONSE_PER_SECOND,
  CAMERA_MODE_TRANSITION_SECONDS,
  CONFINED_FOLLOW,
  STREET_FOLLOW,
  DEFAULT_CAMERA_FOCAL_LENGTH_MM,
  FOLLOW_MIN_LIFT_M,
  cameraFovForFocalLength,
  cameraSmoothingAlpha,
  cameraTransitionProgress,
  clampFollowZoom,
  followAimAt,
  followCameraClearOfBody,
  followCameraUp,
  followCameraUpForView,
  followElevation,
  followElevationForZoom,
  mapOrbitOffset,
  mapYawBehind,
  shouldSnapCamera,
  type CameraMode,
} from "./cameraControls";
import { doorShotAt, doorShotFor, doorShotLight, doorShotSeconds, doorShotSettle, type DoorShotId, type TrainPoint } from "./doorView.ts";
import { WALK_S, guideWalkPath, stepWalk, walkClockFrom, walkDivesFrom, type WalkShot, type WalkStart } from "./guideWalk.ts";
import { nearestSeat, PASSENGER_STANDING_EYE_Y, passengerViewDirection, PASSENGER_TURN_RATE_RAD_PER_S, stickAxis, walkStep } from "./passengerView.ts";
import { scenarioProfile } from "./scenarioRuntime";
import { cameraFromViewpoint, stepViewpoint, viewpointFromCamera, type ViewpointEdition } from "./viewpoint.ts";
import { vehicleTrackPoint } from "./routeFrame";
import { RAIL_TOP_Y } from "./trackGeometry.ts";
import { createSightsDirector, type SightContext } from "./sightsView.ts";
import { smootherstep, wrapAngle } from "./cameraSwing.ts";
import type { CanonicalView, InspectionView, RuntimeControls } from "./runtimeControls.ts";

/** 1 frame の車両の姿勢と、それから決まる向き。描画ループが渡す。 */
export type CameraFrame = {
  mode: CameraMode;
  inspecting: boolean;
  realDeltaSeconds: number;
  /** 車体中心（TS-501）のワールド座標。 */
  center: THREE.Vector3;
  /** 進行方向と、その左右。 */
  forward: THREE.Vector3;
  lateralVector: THREE.Vector3;
  routeDistance: number;
  /** どちらのcabで運転しているか（前位車 1、後位車 -1）。 */
  cabMirror: number;
  leadingCar: THREE.Object3D;
  leadingBodyForward: THREE.Vector3;
  leadingBodyLateral: THREE.Vector3;
  frontCarWorldQuaternion: THREE.Quaternion;
  /** 渋谷の専用軌道の中。追尾を近く・高くする。 */
  /** 渋谷の構内と専用軌道で 1、道では 0。あいだは 60 m かけて移る。 */
  confinedWeight: number;
};

/** 据え置きのカメラの位置と向き。座標は scene の m（x・y・z）。 */
export type StillCameraPose = {
  eye: [number, number, number];
  lookAt: [number, number, number];
  verticalFovDeg: number;
  rollDeg?: number;
  /** 下の視点の透かしを上書きする（例：追尾の街の描き方のまま、視線の筒だけ切る）。 */
  sightAids?: { portal?: boolean; sightTube?: boolean };
};


const CAB_NEAR_M = 0.075;
/** 扉のカットと歩くムービーの手前の切り口 [m]。戸口や車体のすぐ脇を通る。 */
const CLOSE_NEAR_M = 0.06;
const cabForward = new THREE.Vector3();
const cabTarget = new THREE.Vector3();
/**
 * 運転席の目の位置（`eye`）と見ている点（`look`）。折り返すと運転士は反対のcabへ移る。カメラ位置（CAB_VIEWPOINT、運転士の
 * 肩越し）は前位車の車端で決めた車両localの点なので、後位車のcabはその鏡像——縦も横も符号が返る
 * （運転台は進行方向に対して常に同じ側にある）。
 */
function cabSight(eye: THREE.Vector3, look: THREE.Vector3, { leadingCar, leadingBodyForward, leadingBodyLateral, cabMirror }: Pick<CameraFrame, "leadingCar" | "leadingBodyForward" | "leadingBodyLateral" | "cabMirror">, yaw: number, pitch: number) {
  leadingCar.localToWorld(eye.set(CAB_VIEWPOINT.x * cabMirror, CAB_VIEWPOINT.y, CAB_VIEWPOINT.z * cabMirror));
  cabForward.copy(leadingBodyForward).multiplyScalar(Math.cos(yaw)).addScaledVector(leadingBodyLateral, Math.sin(yaw)).normalize();
  look.copy(eye).addScaledVector(cabForward, 36);
  look.y += Math.tan(pitch) * 30;
}

/**
 * いまの視点（`shown`）から運転席へ移ると描くカメラを据える。`cab` は運転席、`leaving` は移り始め——レンズは押したコマで
 * 運転席の広角に替わり、いまの所から動き出す（下の update）。`shown` は動かさない（cabWarm.ts）。
 */
export function placeCabCameras(cab: THREE.PerspectiveCamera, leaving: THREE.PerspectiveCamera, shown: THREE.PerspectiveCamera, frame: Parameters<typeof cabSight>[2]) {
  leaving.position.copy(shown.position);
  leaving.quaternion.copy(shown.quaternion);
  cabSight(cab.position, cabTarget, frame, 0, CAB_DEFAULT_PITCH);
  cab.lookAt(cabTarget);
  for (const target of [cab, leaving]) {
    target.fov = cameraFovForFocalLength(DEFAULT_CAMERA_FOCAL_LENGTH_MM.cab);
    target.near = CAB_NEAR_M;
    target.far = shown.far;
    target.aspect = shown.aspect;
    target.coordinateSystem = shown.coordinateSystem;
    target.updateProjectionMatrix();
    target.updateMatrixWorld();
  }
}

export function createCameraRig({ canvas, camera, orthographicCamera, renderPass, gtaoPass, train, frontCar, rearCar, controls, terrainHeightAt, onPassengerSeated, onPassengerSeatNearby, onSightShot }: {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  orthographicCamera: THREE.OrthographicCamera;
  /** 描くカメラを持つ pass。点検の正投影ではこちらを正投影のカメラへ替える。 */
  renderPass: { camera: THREE.Camera };
  gtaoPass: { camera: THREE.Camera };
  train: THREE.Object3D;
  frontCar: THREE.Object3D;
  rearCar: THREE.Object3D;
  controls: RuntimeControls;
  /** カメラの真下の地面の高さ。格子の外は null。 */
  terrainHeightAt: (x: number, z: number) => number | null;
  onPassengerSeated: (seated: boolean) => void;
  onPassengerSeatNearby: (nearby: boolean) => void;
  /** 見どころの視点で、いま見せている見どころ（sightsView.ts）。替わったときだけ呼ぶ。追尾の構図と、ほかの視点では null。 */
  onSightShot?: (id: string | null) => void;
}) {
  let renderedCameraMode: CameraMode | null = null;
  let renderedInspection = false;
  let renderedInspectionView: InspectionView | null = null;
  const desired = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const viewForward = new THREE.Vector3();
  const inspectionUp = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  // 追尾の画面の上（`followCameraUp`）と、ドラッグで pitch を切るときの区間の既定角。
  const followUp = new THREE.Vector3(0, 1, 0);
  let followBaseElevation = 0;
  const cameraViewDirection = new THREE.Vector3();
  const transitionStartPosition = new THREE.Vector3();
  const transitionStartLookTarget = new THREE.Vector3();
  const resolvedLookTarget = new THREE.Vector3();
  let cameraModeTransitionElapsed = CAMERA_MODE_TRANSITION_SECONDS;
  let transitionSeconds = CAMERA_MODE_TRANSITION_SECONDS;
  /** 扉を開けたときの1カットの途中（doorView.ts）。`held` は始めたときの構図で、違っていれば乗る人が触った。 */
  let doorShot: { elapsedS: number; id: DoorShotId; held: { yaw: number; pitch: number; zoom: number; focalLengthMm: number } } | null = null;
  /** ステップを明るくする割合（doorStepLight.ts）。途中で触られても、ぱっと暗くせず 1 秒で消す。 */
  let stepLight = 0;
  /**
   * 電車の手前の物を透かす割合（nodeMaterialHooks.ts の視線の筒）。渋谷の扉のカットは、ホームの柱と車体のあいだを通り、
   * 手前をふさぐ物が無い。透かすと足もとの床や天井が抜けたので、カットから、乗る人が触るまで透かさない（`unfadedSeat`）。
   */
  let seeThrough = 1;
  let unfadedSeat: { yaw: number; pitch: number; zoom: number } | null = null;
  /** カットの途中で乗る人が視点を選び直した。途中の車体を突き抜けて移らないよう、そこで切り替える。 */
  let cutToView = false;
  /** ガイドで運転席へ行くムービー（guideWalk.ts）の、押したときの画と、そこからの道。 */
  let walkFrom: { eye: THREE.Vector3; look: THREE.Vector3; fov: number; near: number; path: (t: number) => WalkShot } | null = null;
  const shotEye = new THREE.Vector3();
  const shotLook = new THREE.Vector3();
  let renderedFov = camera.fov;
  let renderedNear = camera.near;
  const previousCameraAnchor = new THREE.Vector3();
  const cameraAnchorDelta = new THREE.Vector3();
  let hasCameraAnchor = false;
  /** 定点の画面の上（傾きを入れた向き）。 */
  const fixedUp = new THREE.Vector3(0, 1, 0);
  const fixedDirection = new THREE.Vector3();
  /** 見どころ（sightsView.ts）。区間が替わったときのなめらかな移りを持つ。 */
  const sightsDirector = createSightsDirector();
  let reportedSightShot: string | null = null;
  const reportSightShot = (id: string | null) => {
    if (id === reportedSightShot) return;
    reportedSightShot = id;
    onSightShot?.(id);
  };
  const sightsEnterDirection = new THREE.Vector3();
  const sightsContext: SightContext = {
    routePoint: (routeM, lateralM) => {
      const point = vehicleTrackPoint(routeM, lateralM);
      return { x: point.x, y: point.y + RAIL_TOP_Y, z: point.z };
    },
    groundAt: terrainHeightAt,
    center: { x: 0, y: 0, z: 0 },
    forward: { x: 0, y: 0, z: 1 },
    lateral: { x: 1, y: 0, z: 0 },
  };
  /** 客席の「座る」ボタンを出しているか。変わったときだけ React へ渡す。 */
  let passengerSeatNearbyShown = false;
  /**
   * 据え置きのカメラ（Halo Visual の撮影用、scripts/capture-halo-visuals.mjs）。
   * 決めた位置・向き・画角からの絵を、どの視点の上にも重ねて撮る。透かしは
   * 下の視点（追尾・レビューなど）のものがそのまま効く。null で外す。
   */
  let filmed = false;
  const ownEye = new THREE.Vector3();
  const ownSight = new THREE.Vector3();
  const filmPoint = new THREE.Vector3();
  const filmSight = new THREE.Vector3();
  const filmTarget = new THREE.Vector3();
  let stillPose: StillCameraPose | null = null;
  (window as Window & { __tamadenStillCamera?: (pose: StillCameraPose | null) => void }).__tamadenStillCamera = (pose) => {
    stillPose = pose;
  };
  // 構図を地面からの高さで決めるため（道から見上げる構図など）。格子の外は null。
  (window as Window & { __tamadenGroundHeight?: (x: number, z: number) => number | null }).__tamadenGroundHeight = terrainHeightAt;

  /** 1 frame ぶんカメラを据える。返り値は据えたあとの誤差と、実際に見ている点。 */
  const update = ({
    mode, inspecting, realDeltaSeconds, center: p, forward, lateralVector, routeDistance, cabMirror,
    leadingCar, leadingBodyForward, leadingBodyLateral, frontCarWorldQuaternion, confinedWeight,
  }: CameraFrame) => {
    const orbit = controls.orbit;
    // 前のコマで開いた直後の画が置いた所から、乗る人の視点の続きへ戻す。
    if (filmed) camera.position.copy(ownEye);
    if (mode !== "sights") reportSightShot(null);
    if (hasCameraAnchor) cameraAnchorDelta.copy(p).sub(previousCameraAnchor);
    else {
      cameraAnchorDelta.set(0, 0, 0);
      hasCameraAnchor = true;
    }
    previousCameraAnchor.copy(p);
    // レビューは電車を追わない視点なので、車両の移動ぶんを足さない
    //。足したうえで `desired` へ補間し直していたので、走らせた
    // まま点検すると視界が毎frame引っぱられて揺れた。
    if (renderedCameraMode === mode && renderedInspection === inspecting && mode !== "review" && mode !== "fixed" && mode !== "sights") {
      // Inherit vehicle translation before smoothing the changing view offset.
      // This prevents time-scale-dependent follow lag at ×2/4/8.
      camera.position.add(cameraAnchorDelta);
      if (cameraModeTransitionElapsed < transitionSeconds) {
        transitionStartPosition.add(cameraAnchorDelta);
        transitionStartLookTarget.add(cameraAnchorDelta);
      }
    }
    if (mode === "cab") {
      cabSight(desired, lookTarget, { leadingCar, leadingBodyForward, leadingBodyLateral, cabMirror }, orbit.yaw, orbit.pitch);
      camera.fov = cameraFovForFocalLength(orbit.focalLengthMm);
      camera.near = CAB_NEAR_M;
    } else if (mode === "passenger") {
      // 客席（passengerView.ts）。歩くのは列車localの床の上で、目は乗っている
      // 車体（前半は前位車、後半は後位車）のlocalからworldへ出す。運転席と同じく
      // 車体に固定した視点なので、揺れはそのまま体に来る。
      const passenger = controls.passenger;
      // スティックとキーを合わせる（キーは倒しきり）。左右で回り、上下で歩く。
      const stick = controls.passengerStick;
      const keys = controls.passengerKeys;
      const forward = keys.w !== keys.s ? (keys.w ? 1 : -1) : stickAxis(stick.forward);
      const turn = keys.a !== keys.d ? (keys.d ? 1 : -1) : stickAxis(stick.turn);
      const walkDt = Math.min(realDeltaSeconds, 0.1);
      if (passenger.seat && forward > 0.3) {
        // 座っていて前へ倒したら、席の前の通路へ立つ。
        passenger.X = passenger.seat.aisle.X;
        passenger.Z = passenger.seat.aisle.Z;
        passenger.seat = null;
        onPassengerSeated(false);
      }
      if (passenger.seat) orbit.yaw += turn * PASSENGER_TURN_RATE_RAD_PER_S * walkDt;
      else if (forward !== 0 || turn !== 0) {
        const step = walkStep(passenger, orbit.yaw, forward, turn, walkDt);
        passenger.X = step.X;
        passenger.Z = step.Z;
        orbit.yaw = step.yaw;
      }
      const seatNearby = !passenger.seat && nearestSeat(passenger.X, passenger.Z) !== null;
      if (seatNearby !== passengerSeatNearbyShown) {
        passengerSeatNearbyShown = seatNearby;
        onPassengerSeatNearby(seatNearby);
      }
      const goalEye = passenger.seat
        ? passenger.seat.eye
        : { X: passenger.X, Y: PASSENGER_STANDING_EYE_Y, Z: passenger.Z };
      if (!passenger.eye) passenger.eye = { ...goalEye };
      else {
        // 立つ・座るは0.5秒ほどで。歩く速さには追いつく。
        const alpha = cameraSmoothingAlpha(realDeltaSeconds, 7);
        passenger.eye.X += (goalEye.X - passenger.eye.X) * alpha;
        passenger.eye.Y += (goalEye.Y - passenger.eye.Y) * alpha;
        passenger.eye.Z += (goalEye.Z - passenger.eye.Z) * alpha;
      }
      const eye = passenger.eye;
      const ridingCar = eye.Z <= 0 ? frontCar : rearCar;
      const view = passengerViewDirection(orbit.yaw, orbit.pitch);
      ridingCar.localToWorld(desired.set(eye.X, eye.Y, eye.Z));
      ridingCar.localToWorld(lookTarget.set(eye.X + view.x * 30, eye.Y + view.y * 30, eye.Z + view.z * 30));
      camera.fov = cameraFovForFocalLength(orbit.focalLengthMm);
      camera.near = 0.06;
    } else if (mode === "map") {
      // 周回カメラ（2026-10-04）。注視点のまわりを、方位・仰角・距離で回る。
      // 注視点は電車（パンすると離れる）。方位はワールド固定。
      const mapOrbit = controls.mapOrbit;
      if (mapOrbit.aimBehind) {
        mapOrbit.yaw = mapYawBehind(forward.x, forward.z);
        mapOrbit.aimBehind = false;
      }
      if (!mapOrbit.detached) {
        // 注視点は電車。大橋で車庫の側へ寄せていたのは、車庫を道の北（横 −34 m）に置いていた
        // ときの作りで、車庫を資料の位置（道の南東、横 約+100 m）へ移したので外した（2026-11-28）。
        mapOrbit.focus.x = p.x;
        mapOrbit.focus.y = p.y;
        mapOrbit.focus.z = p.z;
      }
      const offset = mapOrbitOffset(mapOrbit.yaw, mapOrbit.elevation, mapOrbit.distanceM);
      desired.set(mapOrbit.focus.x + offset.x, mapOrbit.focus.y + offset.y, mapOrbit.focus.z + offset.z);
      lookTarget.set(mapOrbit.focus.x, mapOrbit.focus.y, mapOrbit.focus.z);
      camera.fov = cameraFovForFocalLength(orbit.focalLengthMm);
      camera.near = Math.max(0.22, mapOrbit.distanceM * 0.002);
    } else if (mode === "fixed") {
      // 定点（viewpoint.ts）。入った frame では、いま描いているカメラの位置と向きで止める。
      if (!controls.fixedView) {
        camera.getWorldDirection(fixedDirection);
        fixedUp.setFromMatrixColumn(camera.matrixWorld, 1);
        // 扉を見せるカットの途中なら、レンズも描いている物で止める。
        if (doorShot) controls.orbit.focalLengthMm = 12 / Math.tan(renderedFov * Math.PI / 360);
        const edition = scenarioProfile(controls.scenarioId).edition as ViewpointEdition;
        controls.fixedView = viewpointFromCamera(edition, camera.position, fixedDirection, fixedUp, controls.orbit.focalLengthMm);
      }
      // スティック（前後・回る）・W A S D・高さのボタンで据え直す（stepViewpoint）。
      const fixedKeys = controls.passengerKeys;
      const fixedInput = {
        forward: fixedKeys.w !== fixedKeys.s ? (fixedKeys.w ? 1 : -1) : stickAxis(controls.passengerStick.forward),
        turn: fixedKeys.a !== fixedKeys.d ? (fixedKeys.d ? 1 : -1) : stickAxis(controls.passengerStick.turn),
        rise: controls.fixedRise,
      };
      if (fixedInput.forward !== 0 || fixedInput.turn !== 0 || fixedInput.rise !== 0) {
        controls.fixedView = stepViewpoint(controls.fixedView, fixedInput, Math.min(realDeltaSeconds, 0.1));
      }
      const pose = cameraFromViewpoint({ ...controls.fixedView, focalLengthMm: controls.orbit.focalLengthMm });
      desired.set(pose.position.x, pose.position.y, pose.position.z);
      lookTarget.copy(desired).add(fixedDirection.set(pose.direction.x, pose.direction.y, pose.direction.z).multiplyScalar(100));
      fixedUp.set(pose.up.x, pose.up.y, pose.up.z);
      camera.fov = cameraFovForFocalLength(controls.orbit.focalLengthMm);
      camera.near = 0.1;
    } else if (mode === "sights") {
      // 見どころ（sightsView.ts、data/sights.json）。入った frame では、いま描いている
      // カメラから最初の構図へ移す。
      if (renderedCameraMode !== "sights") {
        camera.getWorldDirection(sightsEnterDirection);
        sightsDirector.enter({
          eye: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
          look: {
            x: camera.position.x + sightsEnterDirection.x * 30,
            y: camera.position.y + sightsEnterDirection.y * 30,
            z: camera.position.z + sightsEnterDirection.z * 30,
          },
          fovDeg: camera.fov,
        });
        Object.assign(controls.sightsNudge, { yaw: 0, pitch: 0, zoom: 1, recentre: false, step: 0 });
      }
      sightsContext.center = p;
      sightsContext.forward = forward;
      sightsContext.lateral = lateralVector;
      const pose = sightsDirector.update(routeDistance, cabMirror, sightsContext, Math.min(realDeltaSeconds, 0.1), controls.sightsNudge);
      desired.set(pose.eye.x, pose.eye.y, pose.eye.z);
      // 地面へ潜らない（電車から決めた構図は、坂や道の脇で地面より低くなることがある）。
      const groundBelow = terrainHeightAt(desired.x, desired.z);
      if (groundBelow !== null) desired.y = Math.max(desired.y, groundBelow + 0.6);
      lookTarget.set(pose.look.x, pose.look.y, pose.look.z);
      camera.fov = pose.fovDeg;
      // 大きく引いたら near も離す（追尾と同じ比。奥行きの精度が足りなくなる）。
      camera.near = Math.max(0.22, controls.sightsNudge.eyeDistanceM * 0.002);
      const shotId = pose.shot?.id ?? "follow";
      if (canvas.dataset.sightShot !== shotId) canvas.dataset.sightShot = shotId;
      reportSightShot(pose.shot?.id ?? null);
    } else if (mode === "review") {
      // 街の点検用。電車から離れて、注視点をパンできる。ほぼ真下を向くが
      // 完全な真下にはしない——upベクトルと視線が並ぶと向きが定まらないのと、
      // わずかに傾けたほうが建物の高さが読めるため。
      const focus = controls.reviewFocus;
      desired.set(focus.x, focus.heightM, focus.z - focus.heightM * 0.22);
      lookTarget.set(focus.x, 0, focus.z);
      camera.fov = cameraFovForFocalLength(orbit.focalLengthMm);
      camera.near = 1;
    } else {
      if (inspecting) {
        const windowNormalSide = controls.inspectionView === "left-window-normal"
          ? -1
          : controls.inspectionView === "right-window-normal"
            ? 1
            : 0;
        const canonicalOffsets: Record<CanonicalView, [number, number, number]> = {
          front: [0, 2.5, -18],
          rear: [0, 2.5, 18],
          "left-side": [-22.5, 1.7, 0],
          "right-side": [22.5, 1.7, 0],
          "left-15": [-5.7, 2.2, -20.8],
          "left-30": [-10.8, 2.6, -18.8],
          "right-15": [5.7, 2.2, -20.8],
          "right-30": [10.8, 2.6, -18.8],
          roof: [0, 27, 0],
        };
        if (windowNormalSide) {
          const side = windowNormalSide as -1 | 1;
          const corners = frontWindowGlassCorners3D(side);
          const center = corners.reduce<THREE.Vector3>(
            (sum, corner) => sum.add(new THREE.Vector3(corner.x, corner.y, -corner.z)),
            new THREE.Vector3(),
          ).multiplyScalar(0.25);
          center.z += -CAR_CENTER_OFFSET - CAR_BODY_LENGTH / 2;
          const paneNormal = frontWindowPlaneNormal(side);
          // Geometry stores front depth as +Z and the leading car maps it
          // to world -Z. Preserve X/Y and flip only Z to obtain the actual
          // outward pane normal; negating all components produced an
          // oblique view that could falsely make a rectangle look skewed.
          const outward = new THREE.Vector3(paneNormal.x, paneNormal.y, -paneNormal.z).normalize();
          const paneUp = new THREE.Vector3(
            corners[3].x - corners[0].x,
            corners[3].y - corners[0].y,
            -(corners[3].z - corners[0].z),
          ).normalize();
          desired.copy(center).addScaledVector(outward, 4.6);
          frontCar.localToWorld(desired);
          lookTarget.copy(center);
          frontCar.localToWorld(lookTarget);
          inspectionUp.copy(paneUp).applyQuaternion(frontCarWorldQuaternion).normalize();
          camera.fov = 24;
        } else {
          const canonicalView = controls.inspectionView as CanonicalView;
          const [viewX, viewY, viewZ] = canonicalOffsets[canonicalView];
          desired.set(viewX, viewY, viewZ).applyQuaternion(train.quaternion).add(train.position);
          const inspectionTargetY = canonicalView === "front" || canonicalView === "rear" ? 2.5 : 1.55;
          if (canonicalView === "roof") {
            lookTarget.set(0, inspectionTargetY, 0).applyQuaternion(train.quaternion).add(train.position);
          } else {
            lookTarget.copy(p).add(new THREE.Vector3(0, inspectionTargetY, 0));
          }
          camera.fov = canonicalView === "roof" ? 34 : 39;
        }
      } else {
        // 寄り引きは後ろ・横・高さを同じ倍率で伸ばす。上下のドラッグは見下ろす
        // 角度（`followElevation`、1°〜90°）で、カメラまでの距離は変えない。
        // 前後の切り替えの回り込み（useCameraControls の changeFollowPreset）。乗る人が見回すか
        // 寄り引きしたら、そこで止めて手に渡す。
        const swing = controls.followSwing;
        if (swing) {
          if (orbit.yaw !== swing.wrote.yaw || orbit.pitch !== swing.wrote.pitch || controls.followZoom !== swing.wrote.zoom) {
            controls.followSwing = null;
          } else {
            swing.elapsedS = Math.min(swing.seconds, swing.elapsedS + Math.min(realDeltaSeconds, 0.1));
            const t = smootherstep(swing.elapsedS / swing.seconds);
            orbit.yaw = swing.from.yaw + (swing.to.yaw - swing.from.yaw) * t;
            orbit.pitch = swing.from.pitch + (swing.to.pitch - swing.from.pitch) * t;
            // 距離は比で動かす。差で動かすと、大きく引いた所からの戻りが、電車のそばで急に見える。
            controls.followZoom = swing.from.zoom * (swing.to.zoom / swing.from.zoom) ** t;
            swing.wrote = { yaw: orbit.yaw, pitch: orbit.pitch, zoom: controls.followZoom };
            if (t >= 1) {
              orbit.yaw = wrapAngle(orbit.yaw);
              controls.followSwing = null;
            }
          }
        }
        const confined = (inside: number, outside: number) => outside + (inside - outside) * confinedWeight;
        // 扉のカットの途中で乗る人がなぞるか寄り引きしたら、そこで止めて、その所からの追尾として手に渡す。
        if (doorShot && !controls.doorReturn) {
          doorShot = null;
          cutToView = true;
        } else if (doorShot && (orbit.yaw !== doorShot.held.yaw || orbit.pitch !== doorShot.held.pitch || controls.followZoom !== doorShot.held.zoom)) {
          const { held } = doorShot;
          doorShot = null;
          const here = shotEye.copy(camera.position).sub(p);
          const aim = followAimAt(here.dot(forward), here.dot(lateralVector), here.y, confined(CONFINED_FOLLOW.distanceM, STREET_FOLLOW.distanceM), confined(CONFINED_FOLLOW.liftM, STREET_FOLLOW.liftM), confined(CONFINED_FOLLOW.lateralM, STREET_FOLLOW.lateralM));
          orbit.yaw = aim.yaw + orbit.yaw - held.yaw;
          orbit.pitch = aim.pitch + orbit.pitch - held.pitch;
          controls.followZoom = clampFollowZoom(aim.zoom * (controls.followZoom / held.zoom));
          orbit.focalLengthMm = 12 / Math.tan(renderedFov * Math.PI / 360);
          cameraModeTransitionElapsed = 0;
          // 所は動かず、向きだけが電車の真ん中へ寄る。ふだんの切り替えの長さでは、首を振ったように見える。
          transitionSeconds = CAMERA_MODE_TRANSITION_SECONDS * 2;
          transitionStartPosition.copy(camera.position);
          camera.getWorldDirection(cameraViewDirection);
          transitionStartLookTarget.copy(camera.position).addScaledVector(cameraViewDirection, 30);
        }
        const followZoom = controls.followZoom;
        const followDistance = confined(CONFINED_FOLLOW.distanceM, STREET_FOLLOW.distanceM) * followZoom;
        const baseLift = confined(CONFINED_FOLLOW.liftM, STREET_FOLLOW.liftM) * followZoom;
        // 既定の角度は真後ろ（yaw 0）の配置で決める。yaw で回しても見下ろす角度は変えない。
        // 道でも電車の右から（渋谷と同じ側。左右を替えると 60 m のあいだに屋根を越えてしまう）。
        const baseLateral = confined(CONFINED_FOLLOW.lateralM, STREET_FOLLOW.lateralM) * followZoom;
        followBaseElevation = Math.atan2(baseLift, Math.hypot(followDistance, baseLateral));
        let followAlong = -Math.cos(orbit.yaw) * followDistance;
        let followLateral = baseLateral + Math.sin(orbit.yaw) * followDistance;
        const followHorizontal = Math.hypot(followAlong, followLateral);
        const followRange = Math.hypot(followHorizontal, baseLift);
        // 大きく引いたら見下ろす（cameraControls の followElevationForZoom）。
        const followAngle = followElevationForZoom(followZoom, followElevation(followBaseElevation, orbit.pitch));
        // 電車からカメラへの水平の向き。真上でも向きが残るよう、角度を掛ける前に取る。
        const outwardAlong = followAlong / followHorizontal;
        const outwardLateral = followLateral / followHorizontal;
        followAlong = outwardAlong * followRange * Math.cos(followAngle);
        followLateral = outwardLateral * followRange * Math.cos(followAngle);
        const followLift = followRange * Math.sin(followAngle);
        // 大きく寄ると（0.6倍より内側）カメラが編成の長さの内側へ入る。屋根より
        // 低ければ車体の脇（車体の半幅1.15 m＋0.85 m）へ押し出す。
        if (followLift < 4.2) followLateral = followCameraClearOfBody(followAlong, followLateral, 10.4, 2);
        followUp.set(0, 0, 0)
          .addScaledVector(forward, outwardAlong)
          .addScaledVector(lateralVector, outwardLateral);
        followUp.y = 0;
        followUp.normalize();
        const up = followCameraUp(followUp.x, followUp.z, followAngle);
        // 真上のときだけ使う。ふだんの上は、遅れて動く実際の位置から据える直前に決める。
        followUp.set(up.x, up.y, up.z);
        desired.copy(p)
          .addScaledVector(forward, followAlong)
          .addScaledVector(lateralVector, followLateral);
        // 玉電ビルの屋根の下・高架の床下へ抑える場所ごとの制限は置かない
        // （2026-10-31）。屋根や床版は視線の筒で透け、隠れた電車は輪郭で見える。
        desired.y += followLift;
        // 地面へ潜らない。高さは電車のレール面から測っているので、下り坂や
        // 道の脇では、カメラの真下の地面のほうが高いことがある。
        const groundBelow = terrainHeightAt(desired.x, desired.z);
        desired.y = Math.max(desired.y, (groundBelow ?? p.y) + FOLLOW_MIN_LIFT_M);
        // 渋谷の構内と専用軌道は線路の先を見る。後ろから見ているほど先を見て、横・前へ回ると中ほどへ戻す。
        const aheadM = confined(CONFINED_FOLLOW.aheadM * Math.max(0, Math.cos(orbit.yaw)), STREET_FOLLOW.aheadM);
        lookTarget.copy(p).addScaledVector(forward, aheadM);
        lookTarget.y += confined(CONFINED_FOLLOW.aimYM, STREET_FOLLOW.aimYM);
        camera.fov = cameraFovForFocalLength(orbit.focalLengthMm);
      }
      camera.near = inspecting ? 0.22 : Math.max(0.22, 23 * controls.followZoom * 0.002);
    }
    const canonicalViewChanged = inspecting && renderedInspectionView !== controls.inspectionView;
    const cameraModeChanged = renderedCameraMode !== null && renderedCameraMode !== mode;
    const firstCameraFrame = renderedCameraMode === null;
    if (cameraModeChanged) {
      cameraModeTransitionElapsed = 0;
      // 扉を見せるカットへも、そこから運転席へも、途中の移動を見せずに切り替える。
      transitionSeconds = controls.doorGlide ? 0 : CAMERA_MODE_TRANSITION_SECONDS;
      doorShot = controls.doorGlide && controls.doorGlide !== "back" ? { elapsedS: 0, id: doorShotFor(camera.aspect < 1, controls.doorGlide), held: { yaw: orbit.yaw, pitch: orbit.pitch, zoom: controls.followZoom, focalLengthMm: orbit.focalLengthMm } } : null;
      unfadedSeat = doorShot && controls.doorGlide === "shibuya" ? doorShot.held : null;
      controls.doorGlide = null;
      transitionStartPosition.copy(camera.position);
      camera.getWorldDirection(cameraViewDirection);
      transitionStartLookTarget.copy(camera.position).addScaledVector(cameraViewDirection, 30);
    }
    const cameraPoseDistanceM = camera.position.distanceTo(desired);
    resolvedLookTarget.copy(lookTarget);
    if (cameraModeChanged || cameraModeTransitionElapsed < transitionSeconds) {
      cameraModeTransitionElapsed = Math.min(
        transitionSeconds,
        cameraModeTransitionElapsed + realDeltaSeconds,
      );
      const transitionProgress = cameraTransitionProgress(cameraModeTransitionElapsed, transitionSeconds);
      camera.position.copy(transitionStartPosition).lerp(desired, transitionProgress);
      resolvedLookTarget.copy(transitionStartLookTarget).lerp(lookTarget, transitionProgress);
      canvas.dataset.cameraTransitionProgress = transitionProgress.toFixed(3);
    } else if (mode === "cab" || mode === "passenger" || mode === "review" || mode === "map" || mode === "fixed" || mode === "sights") {
      // D-VEH-EYE is a vehicle-local datum: never interpolate it in world space.
      // レビューも同じく直接操作の視点なので補間しない。ドラッグや
      // ホイールで動かしている最中に補間が追いかけると、遅れて揺り戻す。
      camera.position.copy(desired);
    } else if (
      firstCameraFrame
      || renderedInspection !== inspecting
      || canonicalViewChanged
      || shouldSnapCamera(cameraPoseDistanceM)
      // 前後の回り込みは曲線で緩めてあるので、そのまま置く。追いかけて遅らせると、
      // 円の内側を近道して車体に近づく（3秒で半周するとき）。
      || controls.followSwing
      || cutToView
    ) {
      camera.position.copy(desired);
    } else {
      // 俯瞰は周回カメラになり直接操作なので、ここへ来るのは追尾だけ。
      camera.position.lerp(desired, cameraSmoothingAlpha(realDeltaSeconds, CAMERA_FOLLOW_RESPONSE_PER_SECOND));
    }
    if (!cameraModeChanged && cameraModeTransitionElapsed >= transitionSeconds && canvas.dataset.cameraTransitionProgress !== "1.000") {
      canvas.dataset.cameraTransitionProgress = "1.000";
    }
    cutToView = false;
    // 電車の中心から見た点（前・左・高さ）を世界へ。反対向きに走るときは、後ろの車体から鏡に返す。
    const fromTrain = (out: THREE.Vector3, [ahead, left, up]: TrainPoint) => leadingCar.localToWorld(out.set(-left * cabMirror, up, -ahead * cabMirror));
    if (inspecting) doorShot = null;
    if (doorShot) {
      const { elapsedS, id, held } = doorShot;
      const lastS = doorShotSeconds(id);
      const shot = doorShotAt(id, elapsedS);
      // 着く先は、いまの実際の追尾の構図。カットの終わりとのずれを、引きながら少しずつ足す。
      const end = doorShotAt(id, lastS);
      const settle = doorShotSettle(id, elapsedS);
      const settleTo = (out: THREE.Vector3, at: TrainPoint, last: TrainPoint, to: THREE.Vector3) => {
        const offset = viewForward.copy(to).sub(fromTrain(out, last)).multiplyScalar(settle);
        return fromTrain(out, at).add(offset);
      };
      camera.position.copy(settleTo(shotEye, shot.eye, end.eye, desired));
      resolvedLookTarget.copy(settleTo(shotLook, shot.look, end.look, lookTarget));
      // 途中でレンズを替えたら、替えた割合だけカットのレンズに掛ける。その場で効き、終わりは選んだレンズになる。
      camera.fov = cameraFovForFocalLength(shot.focalLengthMm * (orbit.focalLengthMm / held.focalLengthMm));
      camera.near = CLOSE_NEAR_M + (camera.near - CLOSE_NEAR_M) * settle;
      canvas.dataset.cameraTransitionProgress = Math.min(1, elapsedS / lastS).toFixed(3);
      // つかえたコマの分まで進めない。飛ぶより、少し遅れるほうがよい。
      doorShot.elapsedS += Math.min(realDeltaSeconds, 0.1);
      if (elapsedS >= lastS) doorShot = null;
    }
    const walk = controls.walk;
    if (!walk) walkFrom = null;
    else {
      if (!walkFrom) {
        // 押したときの画を、電車の座標で控える。ここから、暗くせずにそのまま降りていく。
        leadingCar.updateWorldMatrix(true, false);
        const at = leadingCar.worldToLocal(shotEye.copy(transitionStartPosition));
        const to = leadingCar.worldToLocal(shotLook.copy(transitionStartLookTarget)).sub(at).normalize();
        const yaw = THREE.MathUtils.radToDeg(Math.atan2(-to.x * cabMirror, -to.z * cabMirror));
        const start: WalkStart = [0, -at.z * cabMirror, -at.x * cabMirror, at.y, yaw > 0 ? yaw - 360 : yaw, THREE.MathUtils.radToDeg(Math.asin(to.y)), 12 / Math.tan(THREE.MathUtils.degToRad(renderedFov) / 2)];
        const dives = walkDivesFrom(start);
        Object.assign(walk, walkClockFrom(dives));
        walkFrom = { eye: transitionStartPosition.clone(), look: transitionStartLookTarget.clone(), fov: renderedFov, near: renderedNear, path: guideWalkPath(dives ? start : null) };
      }
      if (walk.elapsedS < 0) {
        camera.position.copy(walkFrom.eye);
        resolvedLookTarget.copy(walkFrom.look);
        camera.fov = walkFrom.fov;
        camera.near = walkFrom.near;
      } else {
        const { eye, yaw, pitch, focalLengthMm } = walkFrom.path(walk.elapsedS);
        const level = Math.cos(pitch);
        fromTrain(camera.position, eye);
        fromTrain(resolvedLookTarget, [eye[0] + Math.cos(yaw) * level * 30, eye[1] + Math.sin(yaw) * level * 30, eye[2] + Math.sin(pitch) * 30]);
        camera.fov = cameraFovForFocalLength(focalLengthMm);
        // 遠いあいだは引いた画と同じだけ離し、駅へ近づくにつれて手前まで描く。始めから手前に寄せると、遠くの面がちらつく。
        camera.near = Math.max(CLOSE_NEAR_M, Math.min(walkFrom.near, (Math.hypot(...eye) - 15) * 0.02));
      }
      stepWalk(walk, Math.min(realDeltaSeconds, 0.1));
      if (walk.elapsedS >= WALK_S) controls.walk = null;
    }
    const cameraPoseErrorM = camera.position.distanceTo(desired);
    renderedFov = camera.fov;
    renderedNear = camera.near;
    renderedCameraMode = mode;
    renderedInspection = inspecting;
    renderedInspectionView = inspecting ? controls.inspectionView : null;
    if (inspecting && (controls.inspectionView === "left-window-normal" || controls.inspectionView === "right-window-normal")) {
      camera.up.copy(inspectionUp);
    } else if (inspecting && controls.inspectionView === "roof") {
      // Derive screen-up from the actual vehicle transform. This keeps the
      // longitudinal axis exactly horizontal even on curved or graded track.
      inspectionUp.set(-1, 0, 0).applyQuaternion(train.quaternion).normalize();
      camera.up.copy(inspectionUp);
    } else if (mode === "follow" && !inspecting) {
      // 遅れて動く実際の位置と注視点から決める。目標の位置で決めると、ドラッグ中に傾く。
      // 線路の先を見る区間でも、実際の視線から決めるので傾かない。
      const up = followCameraUpForView(
        camera.position.x - resolvedLookTarget.x,
        camera.position.y - resolvedLookTarget.y,
        camera.position.z - resolvedLookTarget.z,
        followUp,
      );
      camera.up.set(up.x, up.y, up.z);
    } else if (mode === "fixed" && !inspecting) {
      camera.up.copy(fixedUp);
    } else {
      camera.up.copy(worldUp);
    }
    if (stillPose) {
      camera.position.set(...stillPose.eye);
      resolvedLookTarget.set(...stillPose.lookAt);
      camera.fov = stillPose.verticalFovDeg;
      camera.near = 0.22;
      camera.up.copy(worldUp);
    }
    // 開いた直後の画（openingFilm.ts）。乗る人の視点は裏で据えたまま、`weight` の分だけ画のカメラを重ねる。
    const film = controls.film;
    filmed = film !== null;
    if (film) {
      ownEye.copy(camera.position);
      camera.position.lerp(filmPoint.set(...film.eye), film.weight);
      // 向きは、見ている点でなく視線の向きで混ぜる。点で混ぜると、寄る途中で振れる。
      filmSight.set(...film.look).sub(filmPoint).normalize();
      const look = film.behind ? null : controls.filmLook;
      if (look) {
        // なぞって見回した分（filmLook.ts）。右へ向くのは、上から見て時計回り。
        filmSight.applyAxisAngle(worldUp, -look.yaw);
        const level = Math.hypot(filmSight.x, filmSight.z);
        const pitch = THREE.MathUtils.clamp(Math.atan2(filmSight.y, level) + look.pitch, -1.5, 1.5);
        filmSight.set((filmSight.x / level) * Math.cos(pitch), Math.sin(pitch), (filmSight.z / level) * Math.cos(pitch));
      }
      ownSight.copy(resolvedLookTarget).sub(ownEye).normalize().lerp(filmSight, film.weight).normalize();
      filmTarget.copy(camera.position).addScaledVector(ownSight, 40);
      camera.fov = THREE.MathUtils.lerp(camera.fov, cameraFovForFocalLength(film.focalMm * (look?.zoom ?? 1)), film.weight);
      camera.up.lerp(worldUp, film.weight).normalize();
    }
    camera.lookAt(film ? filmTarget : resolvedLookTarget);
    if (stillPose?.rollDeg) camera.rotateZ((stillPose.rollDeg * Math.PI) / 180);
    camera.updateProjectionMatrix();
    const orthographicInspection = inspecting && (
      controls.inspectionView === "front"
      || controls.inspectionView === "rear"
      || controls.inspectionView === "left-side"
      || controls.inspectionView === "right-side"
      || controls.inspectionView === "roof"
      || controls.inspectionView === "left-window-normal"
      || controls.inspectionView === "right-window-normal"
    );
    if (orthographicInspection) {
      const halfHeight = controls.inspectionView === "left-window-normal" || controls.inspectionView === "right-window-normal"
        ? 0.72
        : controls.inspectionView === "front" || controls.inspectionView === "rear"
          ? 3
          : 5.1;
      const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
      orthographicCamera.left = -halfHeight * aspect;
      orthographicCamera.right = halfHeight * aspect;
      orthographicCamera.top = halfHeight;
      orthographicCamera.bottom = -halfHeight;
      orthographicCamera.position.copy(camera.position);
      orthographicCamera.quaternion.copy(camera.quaternion);
      orthographicCamera.updateProjectionMatrix();
      renderPass.camera = orthographicCamera;
      gtaoPass.camera = orthographicCamera;
      if (canvas.dataset.projection !== "orthographic") canvas.dataset.projection = "orthographic";
    } else {
      renderPass.camera = camera;
      gtaoPass.camera = camera;
      if (canvas.dataset.projection !== "perspective") canvas.dataset.projection = "perspective";
    }
    if (mode !== "follow" || inspecting) stepLight = 0;
    else stepLight = doorShot ? doorShotLight(doorShot.id, doorShot.elapsedS) : Math.max(0, stepLight - realDeltaSeconds);
    if (unfadedSeat && (mode !== "follow" || inspecting || !controls.doorReturn || orbit.yaw !== unfadedSeat.yaw || orbit.pitch !== unfadedSeat.pitch || controls.followZoom !== unfadedSeat.zoom)) unfadedSeat = null;
    if (unfadedSeat) seeThrough = 0;
    else seeThrough = mode === "follow" && !inspecting ? Math.min(1, seeThrough + realDeltaSeconds) : 1;
    return { poseErrorM: cameraPoseErrorM, lookTarget: resolvedLookTarget, doorStepLight: stepLight, seeThrough };
  };
  return { update, followBaseElevation: () => followBaseElevation, stillSightAids: () => stillPose?.sightAids ?? null };
}
