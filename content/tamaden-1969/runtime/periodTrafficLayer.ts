// 1969年の道路の車。車線と車の並びは data/world/period-traffic-1969.json、動きは periodTrafficMotion.ts。
// ここは車の mesh を並べ、時計に合わせて動かす update を返す。
import * as THREE from "three";
import { ROAD_VEHICLE_ARCHETYPES, resolveVariant, type RoadVehicleArchetype } from "./periodRoadVehicles.ts";
import { buildRoadVehicleGeometry } from "./periodRoadVehicleMeshes.ts";
import { liveriesFor, pickLivery, type Livery } from "./periodRoadVehiclePaint.ts";
import periodTraffic from "../data/world/period-traffic-1969.json" with { type: "json" };
import { laneLateralAt, trafficPoseAt, type TrafficLane } from "./periodTrafficMotion.ts";
import { worldPointInto } from "./routeFrame";
import { roadHeightOffsetM } from "./crownedRoad1969.ts";
import { SINGLE_SHADOW_HALF_M } from "./sunCascades.ts";
import { SHADOW_PROXY_LAYER, VIEW_ONLY_LAYER } from "./vehicleShadowPass.ts";

// 1969年の道路の車（B08-1の形・Review 3の色で、B08で走る、TRF-1）。形は
// periodRoadVehicles.ts の輪郭から作る立体で、車線と並びは
// scripts/build-period-traffic.mjs が出した data/world/period-traffic-1969.json、
// 位置は periodTrafficMotion.ts が運転の時計から決める（返す update を毎frame
// 呼ぶ）。型ごとに1つの InstancedMesh で、塗色は
// instanceColor（窓・タイヤは頂点色で暗いので塗色に染まらない）。帯のある塗り
// （タクシー・バス）は塗りごとに帯を焼いた形で別の InstancedMesh にする。塗りは
// periodRoadVehiclePaint.ts が配置の paint から重みで引く（Review 3）。F05-3aまでの
// 箱を組んだ5車種25台（data/world の traffic）は描かない。
const PERIOD_TRAFFIC_LANES = new Map((periodTraffic.lanes as unknown as TrafficLane[]).map((lane) => [lane.id, lane]));

/** 時刻 `clockS` の車の位置（見えない車も含む）。 */
export const periodTrafficPoseAt = (vehicle: (typeof periodTraffic.vehicles)[number], clockS: number) => trafficPoseAt(PERIOD_TRAFFIC_LANES.get(vehicle.laneId)!, vehicle, clockS);

/** 車を描く視点。`shadowFocus` は、影を1枚で描くときの中心（電車の位置）。俯瞰（段に分ける）では null。 */
export type TrafficView = { camera: THREE.Camera; shadowFocus: THREE.Vector3 | null };
export type TrafficUpdate = (clockS: number, view?: TrafficView | null) => void;

/**
 * 車1台の長さが、画面の高さのこの割合より小さく写るとき、刻みの粗い形で描く。iPad（高さ約1,060画素）で約40画素。
 * 追尾では、乗用車で約140 m 先から。
 */
const FAR_SHAPE_MAX_FRACTION = 0.038;
/** 車の影が、車の外接球から外へ出る長さの余裕。いちばん高いバス（約3 m）の影で約1.7 m（太陽の高さ 約61°）。 */
const SHADOW_REACH_M = 4;
/** 俯瞰の中と遠くの段は 2〜4 frame に1回しか描かない。そのあいだに視野へ入る車の影の余裕。 */
const CASCADED_SHADOW_REACH_M = 40;
/** 1枚の影の箱（光の向きに垂直な ±75 m）が地面に当たる、いちばん遠い角まで。約114 m に余裕を足す。 */
const SINGLE_SHADOW_GROUND_REACH_M = SINGLE_SHADOW_HALF_M * 1.6;

export function createPeriodTrafficLayer(root: THREE.Object3D) {
  const layer = new THREE.Group();
  layer.name = "period-traffic-1969";
  layer.userData = { partClass: "trf-1-lane-vehicle", trafficLevel: "TRF-1", dynamic: true, source: periodTraffic.id };
  const shapes = new Map<string, RoadVehicleArchetype>();
  for (const base of ROAD_VEHICLE_ARCHETYPES) {
    shapes.set(base.id, base);
    for (const variant of base.variants ?? []) shapes.set(`${base.id}/${variant.id}`, resolveVariant(base, variant.id));
  }
  // 帯の無い塗りは型ごとに1つ、帯のある塗りは型×塗りごとに1つの組にまとめる。
  const groups = new Map<string, { type: string; banded: Livery | undefined; vehicles: Array<{ vehicle: (typeof periodTraffic.vehicles)[number]; livery: Livery }> }>();
  for (const vehicle of periodTraffic.vehicles) {
    const livery = pickLivery(liveriesFor(vehicle.type), vehicle.paint);
    const banded = livery.bands?.length ? livery : undefined;
    const key = banded ? `${vehicle.type}#${banded.id}` : vehicle.type;
    const group = groups.get(key) ?? { type: vehicle.type, banded, vehicles: [] };
    group.vehicles.push({ vehicle, livery });
    groups.set(key, group);
  }
  // 窓・タイヤの暗い頂点が空の映り込みで灰色に浮かないよう、映り込みを弱く、
  // 金属感なしにする（2026-10-25 実画面で、黒いはずのタイヤが道路より明るく見えた）。
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.3 });
  const matrix = new THREE.Matrix4();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const back = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const behind = new THREE.Vector3();
  const white = new THREE.Color(1, 1, 1);
  type Drawn = { mesh: THREE.InstancedMesh; order: Int32Array };
  const meshes: Array<{ view: Drawn; far: Drawn; shadow: Drawn; lengthM: number; colours: Float32Array; poses: Float32Array; visible: Uint8Array; radiusM: number; vehicles: Array<(typeof periodTraffic.vehicles)[number]> }> = [];
  for (const { type, banded, vehicles } of groups.values()) {
    const shape = shapes.get(type);
    if (!shape) continue;
    const geometry = buildRoadVehicleGeometry(shape, banded);
    const mesh = new THREE.InstancedMesh(geometry, material, vehicles.length);
    mesh.name = `period-traffic-${type.replace("/", "-")}${banded ? `-${banded.id}` : ""}`;
    mesh.receiveShadow = true;
    // 画と影では、要る車が違う（前の遠い車は画にだけ、画面のすぐ外の車は影にだけ要る）。形と材質を共有する2つに分け、
    // 車体の影と同じ layer で、描くカメラと影のカメラに振り分ける（vehicleShadowPass.ts）。
    mesh.layers.set(VIEW_ONLY_LAYER);
    const caster = new THREE.InstancedMesh(geometry, material, vehicles.length);
    caster.name = `${mesh.name}-shadow-caster`;
    caster.userData.partClass = "shadow-caster";
    caster.castShadow = true;
    caster.layers.set(SHADOW_PROXY_LAYER);
    caster.frustumCulled = false;
    caster.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    vehicles.forEach(({ livery }, index) => mesh.setColorAt(index, banded ? white : new THREE.Color(livery.body)));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // 1台ずつ視野と照らすので（下の update）、まとめた物の外接球では省かない。
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // 画面で小さく写る車は、刻みの粗い形で描く。塗りは同じ。
    const distant = new THREE.InstancedMesh(buildRoadVehicleGeometry(shape, banded, "far"), material, vehicles.length);
    distant.name = `${mesh.name}-far`;
    distant.receiveShadow = true;
    distant.layers.set(VIEW_ONLY_LAYER);
    distant.frustumCulled = false;
    distant.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    distant.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceColor!.array), 3);
    geometry.computeBoundingSphere();
    const { center: middle, radius } = geometry.boundingSphere!;
    meshes.push({
      view: { mesh, order: new Int32Array(vehicles.length).fill(-1) },
      far: { mesh: distant, order: new Int32Array(vehicles.length).fill(-1) },
      lengthM: shape.dimensions.lengthM,
      shadow: { mesh: caster, order: new Int32Array(vehicles.length).fill(-1) },
      colours: new Float32Array(mesh.instanceColor!.array),
      poses: new Float32Array(vehicles.length * 16),
      visible: new Uint8Array(vehicles.length),
      radiusM: middle.length() + radius,
      vehicles: vehicles.map(({ vehicle }) => vehicle),
    });
    layer.add(mesh, distant, caster);
  }
  root.add(layer);
  let lastClockS = Number.NaN;
  const move = (clockS: number) => {
    if (clockS === lastClockS) return;
    lastClockS = clockS;
    for (const { poses, visible, vehicles } of meshes) {
      vehicles.forEach((vehicle, index) => {
        const pose = periodTrafficPoseAt(vehicle, clockS);
        visible[index] = pose.visible ? 1 : 0;
        if (!pose.visible) return;
        worldPointInto(centre, pose.distanceM, pose.lateralM);
        // 車輪は、車道の面に着ける（レール面の高さのままだと浮く）。
        centre.y += roadHeightOffsetM(pose.distanceM, pose.lateralM);
        // 車線が横へ移る所では、車も進む向きへ頭を振る。
        const lane = PERIOD_TRAFFIC_LANES.get(vehicle.laneId)!;
        const aheadM = pose.distanceM + 2 * pose.heading;
        const behindM = pose.distanceM - 2 * pose.heading;
        worldPointInto(ahead, aheadM, laneLateralAt(lane, aheadM) ?? pose.lateralM);
        worldPointInto(behind, behindM, laneLateralAt(lane, behindM) ?? pose.lateralM);
        // 局所系は +X 右・+Y 上・+Z 後ろ。勾配に沿って前後に傾ける。
        back.copy(behind).sub(ahead).normalize();
        right.set(0, 1, 0).cross(back).normalize();
        up.copy(back).cross(right).normalize();
        matrix.makeBasis(right, up, back).setPosition(centre).toArray(poses, index * 16);
      });
    }
  };
  /** `slot` 番目に `index` の車を置く。塗りは、並びが変わったときだけ書き直す。 */
  const put = (drawn: Drawn, slot: number, index: number, poses: Float32Array, colours: Float32Array) => {
    const { mesh, order } = drawn;
    for (let k = 0; k < 16; k += 1) mesh.instanceMatrix.array[slot * 16 + k] = poses[index * 16 + k];
    if (order[slot] === index) return;
    order[slot] = index;
    if (!mesh.instanceColor) return;
    for (let k = 0; k < 3; k += 1) mesh.instanceColor.array[slot * 3 + k] = colours[index * 3 + k];
    mesh.instanceColor.needsUpdate = true;
  };
  const frustum = new THREE.Frustum();
  const clip = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const eye = new THREE.Vector3();
  /**
   * 時計 `clockS` の位置へ車を動かし、`view` で要る車だけを前から詰めて描く。全線の車は約480台・168万三角形で、
   * 画と影の両方に毎 frame 描くと、1969年版の1コマの半分近くになっていた（2026-12-25）。
   * `view` が無ければ全部描く（読み込みの画面の下で、シェーダを揃えるとき）。
   */
  const update: TrafficUpdate = (clockS, view = null) => {
    move(clockS);
    if (view) {
      const { camera } = view;
      frustum.setFromProjectionMatrix(clip.copy(camera.matrixWorld).invert().premultiply(camera.projectionMatrix), camera.coordinateSystem, (camera as THREE.PerspectiveCamera).reversedDepth);
    }
    // 1 m 先の画面の高さ（m）。平行投影（車体検査）では、どこでも近い形で描く。
    const viewHeightPerM = view && (view.camera as THREE.PerspectiveCamera).isPerspectiveCamera ? 2 / view.camera.projectionMatrix.elements[5] : 0;
    if (view) eye.setFromMatrixPosition(view.camera.matrixWorld);
    const shadowReachM = view?.shadowFocus ? SHADOW_REACH_M : CASCADED_SHADOW_REACH_M;
    for (const { view: seen, far, shadow, lengthM, colours, poses, visible, radiusM } of meshes) {
      // 粗い形に替える距離。カメラの画角が狭いほど（寄るほど）遠くなる。
      const farFromM = view ? lengthM / (FAR_SHAPE_MAX_FRACTION * viewHeightPerM) : Infinity;
      let seenCount = 0;
      let farCount = 0;
      let shadowCount = 0;
      for (let index = 0; index < visible.length; index += 1) {
        if (!visible[index]) continue;
        sphere.center.fromArray(poses, index * 16 + 12);
        sphere.radius = radiusM;
        if (!view) {
          // シェーダと形をそろえるときは、両方の形を出す。
          put(seen, seenCount++, index, poses, colours);
          put(far, farCount++, index, poses, colours);
        } else if (frustum.intersectsSphere(sphere)) {
          if (sphere.center.distanceTo(eye) > farFromM) put(far, farCount++, index, poses, colours);
          else put(seen, seenCount++, index, poses, colours);
        }
        // 影は、画面に入る地面へ落ちる物だけが見える。1枚で描く視点では、影の箱が届く所まで。
        if (view?.shadowFocus && sphere.center.distanceTo(view.shadowFocus) > SINGLE_SHADOW_GROUND_REACH_M + radiusM) continue;
        sphere.radius = radiusM + shadowReachM;
        if (!view || frustum.intersectsSphere(sphere)) put(shadow, shadowCount++, index, poses, colours);
      }
      for (const [drawn, count] of [[seen, seenCount], [far, farCount], [shadow, shadowCount]] as const) {
        drawn.mesh.count = count;
        drawn.mesh.visible = count > 0;
        drawn.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  };
  update(0);
  // 画面で色や形がおかしいとき、作った形そのものを外から確かめるため。
  if (typeof window !== "undefined") {
    (window as Window & { __tamadenPeriodTraffic?: object }).__tamadenPeriodTraffic = meshes.map(({ view: { mesh } }) => {
      const colour = mesh.geometry.getAttribute("color");
      let dark = 0;
      for (let index = 0; index < (colour?.count ?? 0); index += 1) if (colour.getX(index) < 0.2) dark += 1;
      return { name: mesh.name, count: mesh.count, vertices: colour?.count ?? 0, darkVertices: dark, vertexColors: (mesh.material as THREE.MeshStandardMaterial).vertexColors };
    });
  }
  return { layer, update };
}
