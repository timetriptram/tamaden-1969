// 止まっている車：渋谷駅西口のバス乗り場のバス（2026-11-02）と、道玄坂の10階のビルの脇の
// 駐車場の乗用車（2026-11-09）。
//
// バス：1963年の航空写真で、のりばの島の脇と東半分に白い長方形（バス）が写る。模型には
// 島だけが並び、それがバスの大きさ・色に見えて不自然だった（作者、2026-11-02）。
// 位置は data/world/shibuya-west-bus-terminal-1969.json。
// 駐車場：1968年の空撮（2:16〜2:32）で、ビルの南東と東に車が並ぶ（作者の赤ペン「car」「車」）。
// 位置は data/world/dogenzaka-lot-1968.json。
// 形と塗りは走る車と同じ（periodRoadVehicleMeshes.ts、periodRoadVehiclePaint.ts）で、車の種類
// ごとに1つの InstancedMesh。動かないので、走る車（periodTrafficLayer.ts）の時計には入れない。
import * as THREE from "three";
import { ROAD_VEHICLE_ARCHETYPES } from "./periodRoadVehicles.ts";
import { buildRoadVehicleGeometry } from "./periodRoadVehicleMeshes.ts";
import { liveriesFor, pickLivery } from "./periodRoadVehiclePaint.ts";
import { headingVector } from "./worldPlacement.ts";
import busDocument from "../data/world/shibuya-west-bus-terminal-1969.json" with { type: "json" };
import lotDocument from "../data/world/dogenzaka-lot-1968.json" with { type: "json" };

let material: THREE.Material | null = null;

type Parked = { x: number; z: number; headingDeg: number; y: number };

function instanced(name: string, geometry: THREE.BufferGeometry, placed: Parked[], colourOf: (index: number) => THREE.Color, source: string) {
  const mesh = new THREE.InstancedMesh(
    geometry,
    (material ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.3 })),
    placed.length,
  );
  mesh.name = name;
  const matrix = new THREE.Matrix4();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const back = new THREE.Vector3();
  placed.forEach((vehicle, index) => {
    // 車の局所系は +X 右・+Y 上・+Z 後ろ（periodTrafficLayer.ts と同じ）。
    const h = headingVector(vehicle.headingDeg);
    back.set(-h.x, 0, -h.z);
    right.copy(up).cross(back).normalize();
    matrix.makeBasis(right, up, back).setPosition(vehicle.x, vehicle.y, vehicle.z);
    mesh.setMatrixAt(index, matrix);
    mesh.setColorAt(index, colourOf(index));
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.userData = { partClass: "parked-road-vehicle", source, count: placed.length, basis: "aerial-traced-position" };
  return mesh;
}

function buildBuses(groundAt: (x: number, z: number) => number | null): THREE.InstancedMesh | null {
  const shape = ROAD_VEHICLE_ARCHETYPES.find((vehicle) => vehicle.id === busDocument.vehicleType);
  const livery = liveriesFor(busDocument.vehicleType).find((candidate) => candidate.id === busDocument.liveryId);
  if (!shape || !livery) return null;
  const placed = busDocument.parked.map((bus) => ({ ...bus, y: groundAt(bus.x, bus.z) })).filter((bus): bus is Parked => bus.y !== null);
  if (!placed.length) return null;
  const white = new THREE.Color(1, 1, 1);
  const body = new THREE.Color(livery.body);
  return instanced("shibuya-west-bus-terminal-parked-buses", buildRoadVehicleGeometry(shape, livery.bands?.length ? livery : undefined), placed, () => (livery.bands?.length ? white : body), busDocument.id);
}

function buildLotCars(groundAt: (x: number, z: number) => number | null): THREE.InstancedMesh[] {
  const byType = new Map<string, Array<Parked & { paint: number }>>();
  for (const car of lotDocument.parked) {
    // 駐車場の面は水平（levelM、線路の際まで張った板の上面）。地形は10 m の格子で縁が斜面になるので使わない。
    if (groundAt(car.x, car.z) === null) continue;
    const y = lotDocument.levelM;
    const list = byType.get(car.vehicleType) ?? [];
    list.push({ ...car, y });
    byType.set(car.vehicleType, list);
  }
  const meshes: THREE.InstancedMesh[] = [];
  for (const [type, placed] of byType) {
    const shape = ROAD_VEHICLE_ARCHETYPES.find((vehicle) => vehicle.id === type);
    if (!shape) continue;
    const liveries = liveriesFor(type);
    // 帯の無い車体で作り、色は1台ずつ配置の paint から引く（走る車と同じ引き方）。
    meshes.push(instanced(`${lotDocument.id}-${type}`, buildRoadVehicleGeometry(shape, undefined), placed, (index) => new THREE.Color(pickLivery(liveries, placed[index].paint).body), lotDocument.id));
  }
  return meshes;
}

/** 止まっている車を、種類ごとの InstancedMesh を入れた1つの Group にする。`groundAt` は車輪の着く高さ（無い所は置かない）。 */
export function buildParkedRoadVehicles(groundAt: (x: number, z: number) => number | null): THREE.Group | null {
  const group = new THREE.Group();
  group.name = "parked-road-vehicles";
  const buses = buildBuses(groundAt);
  if (buses) group.add(buses);
  for (const mesh of buildLotCars(groundAt)) group.add(mesh);
  return group.children.length ? group : null;
}
