// 1969年版の大橋の車庫：道の南東の、引込線・構内の線・庫（第一車庫1棟、第二車庫2棟）。
//
// 位置は `uemichi-ohashi-world-rec3.json` の `landmarks.depot`（局所 ENU）。引込線は二子玉川行きの線から
// 南東へ分かれ、歩道を横切って構内へ入る。庫は国土地理院の単写真（1963年）の屋根の位置に、Sassy 0122 の姿
// （切妻の妻側に戸口、左の棟に「9」「10」の札）で建てる。根拠と読んだ値は 作業のノート（公開していない）
// の「大橋の車庫」。電車は入らない（景色）。
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CONTACT_WIRE_HEIGHT_M, CONTACT_WIRE_RADIUS_M } from "../contactLine";
import { createVehiclePanelMaterial } from "../deha200Body";
import { addMesh } from "../sceneShared";
import { elevationFor, TRAIN_TRACK_OFFSET } from "../tamadenRoute";
import uemichiOhashiWorld from "../../data/world/uemichi-ohashi-world-rec3.json" with { type: "json" };
import { orientLocalZ, setBoxMetricUv, swapBoxTopUv } from "../routeFrame";
import { RAIL_TREAD_MATERIAL } from "../linesideFittings";
import { curveFrames, EMBEDDED_PAVING, flatBottomRailParts, RAIL_HALF_GAUGE_M, RAIL_TOP_Y } from "../trackGeometry.ts";
import { routeReferenceFor } from "../worldPlacement";
import { depotTrackPointsAt, sampleDepotTrack, type DepotTrack } from "./ohashiDepotTracks";

const depot = uemichiOhashiWorld.landmarks.depot;

/** 庫の壁の、軒までの高さ・戸口・屋根の勾配。写真の無い庫（第一車庫）に使う、前の模型の値。第二車庫は、データの `eavesM`・`apexM`・`front`（Sassy 0122 で測った）。 */
const SHED = Object.freeze({ eavesM: 4.7, doorWidthM: 3.6, doorHeightM: 3.9, roofPitchRad: 0.36, roofThicknessM: 0.32, eavesOverhangM: 0.35 });
/**
 * 枕木。長さ・断面・色は、渋谷の国鉄・井の頭線の線路（contextRail.ts）と同じ部品の値で、間隔だけ
 * Sassy 0122 の手前の分岐（レールの間隔 1.372 m に対して枕木の間が約半分）から 0.65 m。上の面を道床から少し出す。
 */
const SLEEPER = Object.freeze({ lengthM: 2.1, heightM: 0.14, widthM: 0.22, pitchM: 0.65, proudM: 0.03 });
/** 道床の幅と、レール面からの下がり。 */
const BED = Object.freeze({ widthM: 2.8, belowRailM: 0.17, skirtM: 1.8 });

/**
 * 構内の線のレール面の高さ。車道の中は本線のレール面、縁石の口から先は
 * `leadGradeLengthM` かけて構内の高さ（`yardLevelM`、今の地形の値）へ下る。
 */
function leadKerbPoint(): [number, number] {
  // 引込線が、車道の面の終わり（`leadGradeStartLateralM`、縁石の口の中）を越える点。ここまでは本線の
  // レール面の高さで、ここから構内へ下る。円曲線がどこで終わるかには寄らない。
  const lead = depot.tracks[0] as DepotTrack;
  const samples = sampleDepotTrack(lead, 0.25);
  const beyond = samples.find(({ x, z }) => routeReferenceFor(x, z).lateralM >= depot.leadGradeStartLateralM) ?? samples.at(-1)!;
  return [beyond.x, beyond.z];
}

function createRailLevel() {
  const kerb = leadKerbPoint();
  const kerbRef = routeReferenceFor(kerb[0], kerb[1]);
  const kerbLevel = elevationFor(kerbRef.distanceM);
  return (x: number, z: number) => {
    const ref = routeReferenceFor(x, z);
    if (ref.lateralM <= kerbRef.lateralM) return elevationFor(ref.distanceM);
    const t = Math.min(1, Math.hypot(x - kerb[0], z - kerb[1]) / depot.leadGradeLengthM);
    return kerbLevel + (depot.yardLevelM - kerbLevel) * t;
  };
}

/**
 * 車道の中の引込線で、線の中心 `centre` から離れた点の高さの差（m）。道は本線に沿って傾くので、道を斜めに
 * 横切る線では、左右のレールと舗装の縁も道の高さに合わせる。中心の高さのまま水平に広げると、並んで走る
 * もう1本の引込線の舗装が、低い側のレールに被さる。縁石の口から先は、2 m で0にする。
 */
function roadTiltM(centre: THREE.Vector3, x: number, z: number, kerbLateralM: number) {
  const ref = routeReferenceFor(centre.x, centre.z);
  const share = THREE.MathUtils.clamp(1 - (ref.lateralM - kerbLateralM) / 2, 0, 1);
  return share && (elevationFor(routeReferenceFor(x, z).distanceM) - elevationFor(ref.distanceM)) * share;
}

/**
 * 構内の地面を線路の高さへ上げる格子点（添字、高さcm の組の並び）。`landmarks.depot.grounds` の範囲の中の
 * 格子点を、その点のレール面から `belowRailM` 下へ。今の地形は構内の南の半分が約1.3 m 低く、線路だけが
 * 台に乗って見えていた（Sassy 0122 では、地面がレールの底まで平らに続く）。1969年版の格子だけに使う。
 */
export function ohashiDepotGroundNodes(grid: { originX: number; originZ: number; stepM: number; cols: number; rows: number }): number[] {
  const polygon = depot.grounds.polygon;
  const inside = (x: number, z: number) => {
    let hit = false;
    for (let k = 0, l = polygon.length - 1; k < polygon.length; l = k, k += 1) {
      const [ax, az] = polygon[k];
      const [bx, bz] = polygon[l];
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
    }
    return hit;
  };
  const railLevel = createRailLevel();
  const xs = polygon.map(([x]) => x);
  const zs = polygon.map(([, z]) => z);
  const i0 = Math.max(0, Math.ceil((Math.min(...xs) - grid.originX) / grid.stepM));
  const i1 = Math.min(grid.cols - 1, Math.floor((Math.max(...xs) - grid.originX) / grid.stepM));
  const j0 = Math.max(0, Math.ceil((Math.min(...zs) - grid.originZ) / grid.stepM));
  const j1 = Math.min(grid.rows - 1, Math.floor((Math.max(...zs) - grid.originZ) / grid.stepM));
  const nodes: number[] = [];
  for (let j = j0; j <= j1; j += 1) {
    for (let i = i0; i <= i1; i += 1) {
      const x = grid.originX + i * grid.stepM;
      const z = grid.originZ + j * grid.stepM;
      if (inside(x, z)) nodes.push(j * grid.cols + i, Math.round((railLevel(x, z) - depot.grounds.belowRailM) * 100));
    }
  }
  return nodes;
}

export function createOhashiDepot(
  parent: THREE.Object3D,
  railMaterial: THREE.Material,
  groundMaterial: THREE.Material,
  roofMaterial: THREE.MeshStandardMaterial,
  roadMaterial: THREE.Material,
  wireMaterial: THREE.Material,
) {
  const root = new THREE.Group();
  root.name = "ohashi-depot-rec2";
  root.userData = {
    partClass: "historical-depot",
    reconstructionLevel: "REC-2",
    sourceIds: ["GEO-GSI-ORT-02", "REF-RTE-SASSY-OHASHI-1969", "REF-RTE-OHASHI-DEPOT-AERIAL"],
    trackCount: depot.tracks.length,
    shedCount: depot.sheds.length,
  };
  parent.add(root);
  const railLevel = createRailLevel();
  const kerbPoint = leadKerbPoint();
  const kerbLateralM = routeReferenceFor(kerbPoint[0], kerbPoint[1]).lateralM;

  // ---- 線路と道床 ----
  const sleeperMatrices: THREE.Matrix4[] = [];
  const insideShed = (x: number, z: number) => depot.sheds.some((shedSpec) => {
    const [wx, wz] = shedSpec.westEnd;
    const [ex, ez] = shedSpec.eastEnd;
    const lengthM = Math.hypot(ex - wx, ez - wz);
    const along = ((x - wx) * (ex - wx) + (z - wz) * (ez - wz)) / lengthM;
    const across = Math.abs((x - wx) * (ez - wz) - (z - wz) * (ex - wx)) / lengthM;
    return along > 0 && along < lengthM && across < shedSpec.widthM / 2;
  });
  const bedPositions: number[] = [];
  const pavingPositions: number[] = [];
  // 本線の敷石の外の縁（横）。その外の車道は、レール面より EMBEDDED_PAVING.skirtDropM 低い。
  const mainPavingEdgeM = TRAIN_TRACK_OFFSET + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;
  for (const track of depot.tracks as DepotTrack[]) {
    // 線形は直線と円曲線の並び（ohashiDepotTracks.ts）。0.5 m ごとの点を結ぶ。
    const curve = new THREE.CatmullRomCurve3(
      sampleDepotTrack(track, 0.5).map(({ x, z }) => new THREE.Vector3(x, railLevel(x, z) + 0.035, z)),
      false,
      "centripetal",
    );
    const segments = Math.max(24, Math.ceil(curve.getLength() / 1.5));
    // 線の中心から左右へ軌間の半分。1本の曲線から、レールを2本押し出す。
    const centreFrames = curveFrames(curve, segments, RAIL_TOP_Y - 0.035);
    const rails = new THREE.Group();
    rails.name = `ohashi-depot-track-${track.id}`;
    rails.userData = { partClass: "depot-track-rec2", reconstructionLevel: "REC-2" };
    root.add(rails);
    for (const side of [-1, 1]) {
      const frames = centreFrames.map((frame) => {
        const origin = frame.origin.clone().addScaledVector(frame.lateral, side * RAIL_HALF_GAUGE_M);
        origin.y += roadTiltM(frame.origin, origin.x, origin.z, kerbLateralM);
        return { ...frame, origin };
      });
      const parts = flatBottomRailParts(frames);
      addMesh(rails, parts.side, railMaterial, [0, 0, 0], [0, 0, 0], `ohashi-depot-track-${track.id}-rail-${side < 0 ? "left" : "right"}`);
      addMesh(rails, parts.tread, RAIL_TREAD_MATERIAL, [0, 0, 0], [0, 0, 0], `ohashi-depot-track-${track.id}-tread-${side < 0 ? "left" : "right"}`);
    }
    // 道床：車道の外だけ。上の面と、地面へ下ろす両脇の面。
    const samples = centreFrames.map(({ origin }) => origin);
    // 舗装の断面の点。横の向きは、その点での線の向きから取り、前後の区間で同じ点を使う（区間ごとの向きで
    // 四角を並べると、曲がりの外側で隙間が開く）。
    // 本線の敷石の上には重ねず、その縁で止める。だから尖端では幅0で始まり、段ができない。
    const pavingFlatM = RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;
    const pavingReachM = pavingFlatM + EMBEDDED_PAVING.skirtM;
    const pavingPoint = (index: number, profileOffsetM: number) => {
      const { origin, lateral } = centreFrames[index];
      const lateralAt = (offsetM: number) => routeReferenceFor(origin.x + lateral.x * offsetM, origin.z + lateral.z * offsetM).lateralM;
      let offsetM = profileOffsetM;
      if (lateralAt(offsetM) < mainPavingEdgeM) {
        const perMetre = (lateralAt(1) - lateralAt(-1)) / 2;
        const atEdgeM = perMetre ? (mainPavingEdgeM - lateralAt(0)) / perMetre : pavingReachM;
        offsetM = THREE.MathUtils.clamp(atEdgeM, -pavingReachM, pavingReachM);
      }
      const x = origin.x + lateral.x * offsetM;
      const z = origin.z + lateral.z * offsetM;
      const dropM = (Math.max(0, Math.abs(offsetM) - pavingFlatM) / EMBEDDED_PAVING.skirtM) * (EMBEDDED_PAVING.skirtDropM + 0.02);
      return [x, origin.y - 0.004 - dropM + roadTiltM(origin, x, z, kerbLateralM), z];
    };
    let sleeperRunM = 0;
    for (let index = 0; index + 1 < samples.length; index += 1) {
      const a = samples[index];
      const b = samples[index + 1];
      const lateralM = routeReferenceFor(a.x, a.z).lateralM;
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      if (lateralM < kerbLateralM + 1.2) {
        // 車道の中：本線の敷石の外では、線の両脇をレール面の高さまで舗装で盛り、車道へすり付ける
        // （Sassy 0115 では、引込線のレールは舗装と同じ面）。断面は本線の敷石と同じ寸法。
        if (lateralM > TRAIN_TRACK_OFFSET + 0.01) {
          const profileM = [-pavingReachM, -pavingFlatM, pavingFlatM, pavingReachM];
          for (let n = 0; n + 1 < profileM.length; n += 1) {
            const a0 = pavingPoint(index, profileM[n]);
            const a1 = pavingPoint(index, profileM[n + 1]);
            const b0 = pavingPoint(index + 1, profileM[n]);
            const b1 = pavingPoint(index + 1, profileM[n + 1]);
            // 本線の縁で止めて幅が無くなった所は飛ばす。
            if (Math.hypot(a1[0] - a0[0], a1[2] - a0[2]) + Math.hypot(b1[0] - b0[0], b1[2] - b0[2]) < 1e-3) continue;
            // 上を向く並びにする。
            const up = (b0[2] - a0[2]) * (b1[0] - a0[0]) - (b0[0] - a0[0]) * (b1[2] - a0[2]) > 0;
            if (up) pavingPositions.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1);
            else pavingPositions.push(...a0, ...b1, ...b0, ...a0, ...a1, ...b1);
          }
        }
        continue;
      }
      // 枕木：道床の上に、線の向きに直角に並べる（Sassy 0122 の手前の分岐）。庫の中には置かない。
      sleeperRunM += length;
      while (sleeperRunM >= SLEEPER.pitchM) {
        sleeperRunM -= SLEEPER.pitchM;
        const t = 1 - sleeperRunM / length;
        const sx = a.x + (b.x - a.x) * t;
        const sz = a.z + (b.z - a.z) * t;
        if (t < 0 || insideShed(sx, sz)) continue;
        sleeperMatrices.push(new THREE.Matrix4().compose(
          new THREE.Vector3(sx, a.y + (b.y - a.y) * t - RAIL_TOP_Y - BED.belowRailM + SLEEPER.proudM - SLEEPER.heightM / 2, sz),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(b.x - a.x, b.z - a.z)),
          new THREE.Vector3(1, 1, 1),
        ));
      }
      const nx = ((b.z - a.z) / length) * (BED.widthM / 2);
      const nz = (-(b.x - a.x) / length) * (BED.widthM / 2);
      const ya = a.y - RAIL_TOP_Y - BED.belowRailM;
      const yb = b.y - RAIL_TOP_Y - BED.belowRailM;
      const corners = (sign: number) => [a.x + nx * sign, a.z + nz * sign, b.x + nx * sign, b.z + nz * sign];
      const [alx, alz, blx, blz] = corners(1);
      const [arx, arz, brx, brz] = corners(-1);
      bedPositions.push(alx, ya, alz, blx, yb, blz, brx, yb, brz, alx, ya, alz, brx, yb, brz, arx, ya, arz);
      bedPositions.push(alx, ya, alz, alx, ya - BED.skirtM, alz, blx, yb - BED.skirtM, blz, alx, ya, alz, blx, yb - BED.skirtM, blz, blx, yb, blz);
      bedPositions.push(arx, ya, arz, brx, yb, brz, brx, yb - BED.skirtM, brz, arx, ya, arz, brx, yb - BED.skirtM, brz, arx, ya - BED.skirtM, arz);
    }
  }
  const bedGeometry = new THREE.BufferGeometry();
  bedGeometry.setAttribute("position", new THREE.Float32BufferAttribute(bedPositions, 3));
  bedGeometry.computeVertexNormals();
  const pavingGeometry = new THREE.BufferGeometry();
  pavingGeometry.setAttribute("position", new THREE.Float32BufferAttribute(pavingPositions, 3));
  // uv はメートル（車道の帯と同じ）。
  const pavingUvs: number[] = [];
  for (let index = 0; index < pavingPositions.length; index += 3) pavingUvs.push(pavingPositions[index], pavingPositions[index + 2]);
  pavingGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(pavingUvs, 2));
  pavingGeometry.computeVertexNormals();
  const paving = addMesh(root, pavingGeometry, roadMaterial, [0, 0, 0], [0, 0, 0], "ohashi-depot-lead-paving");
  paving.castShadow = false;
  const bedMaterial = groundMaterial.clone();
  bedMaterial.side = THREE.DoubleSide;
  const bed = addMesh(root, bedGeometry, bedMaterial, [0, 0, 0], [0, 0, 0], "ohashi-depot-track-bed");
  bed.castShadow = false;
  if (sleeperMatrices.length) {
    const sleepers = new THREE.InstancedMesh(new THREE.BoxGeometry(SLEEPER.lengthM, SLEEPER.heightM, SLEEPER.widthM), new THREE.MeshStandardMaterial({ color: 0x3b3731, roughness: 0.97 }), sleeperMatrices.length);
    sleeperMatrices.forEach((matrix, index) => sleepers.setMatrixAt(index, matrix));
    sleepers.instanceMatrix.needsUpdate = true;
    sleepers.computeBoundingSphere();
    sleepers.name = "ohashi-depot-sleepers";
    sleepers.receiveShadow = true;
    root.add(sleepers);
  }

  // ---- 引込線の架線 ----
  // 折れ点（`contactWire`）のあいだは直線。高さは本線のトロリ線と同じで、その線のレール面から測る。
  const wireUp = new THREE.Vector3(0, 1, 0);
  const wireParts = depot.contactWire.runs.flatMap((run) => {
    const points = depotTrackPointsAt(depot.tracks.find(({ id }) => id === run.trackId) as DepotTrack, run.pointsAlongM)
      .map(({ x, z }) => new THREE.Vector3(x, railLevel(x, z) + RAIL_TOP_Y + CONTACT_WIRE_HEIGHT_M + CONTACT_WIRE_RADIUS_M, z));
    return points.slice(1).map((to, index) => {
      const span = to.clone().sub(points[index]);
      const middle = to.clone().add(points[index]).multiplyScalar(0.5);
      return new THREE.CylinderGeometry(CONTACT_WIRE_RADIUS_M, CONTACT_WIRE_RADIUS_M, span.length(), 6, 1, true)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(wireUp, span.normalize()))
        .translate(middle.x, middle.y, middle.z);
    });
  });
  const wire = addMesh(root, mergeGeometries(wireParts)!, wireMaterial, [0, 0, 0], [0, 0, 0], "ohashi-depot-contact-wire");
  wire.castShadow = false;

  // ---- 庫 ----
  // 壁は板張りの暗い色（Sassy 0122 は白黒で、明るさだけを取った）。屋根は波板で、空中写真の明るさで2色。
  const wallMaterial = new THREE.MeshStandardMaterial({ color: 0x57524a, roughness: 0.95 });
  const openingMaterial = new THREE.MeshStandardMaterial({ color: 0x252825, roughness: 0.98 });
  const darkRoofMaterial = roofMaterial.clone();
  darkRoofMaterial.color.set(0x55575a);
  for (const shedSpec of depot.sheds) {
    const [wx, wz] = shedSpec.westEnd;
    const [ex, ez] = shedSpec.eastEnd;
    const lengthM = Math.hypot(ex - wx, ez - wz);
    const widthM = shedSpec.widthM;
    // 軒と頂の高さ・妻の開き方は、写真で読めた庫（第二車庫、Sassy 0122）だけデータに持つ。無ければ前の値。
    const shape = shedSpec as typeof shedSpec & { eavesM?: number; apexM?: number; front?: string };
    const eavesM = shape.eavesM ?? SHED.eavesM;
    const pitchRad = shape.apexM ? Math.atan((shape.apexM - eavesM) / (widthM / 2)) : SHED.roofPitchRad;
    const floorY = depot.yardLevelM - 0.02;
    const shed = new THREE.Group();
    shed.name = `ohashi-depot-shed-${shedSpec.id}`;
    shed.position.set((wx + ex) / 2, floorY, (wz + ez) / 2);
    // 局所 +Z は西から東（庫の奥）、+X は北。
    orientLocalZ(shed, new THREE.Vector3(ex - wx, 0, ez - wz));
    root.add(shed);
    // 壁は地面の下まで下ろす（構内の地面は今の地形で、少し波がある）。
    const wallDownM = 1.2;
    addMesh(shed, new THREE.BoxGeometry(widthM, eavesM + wallDownM, lengthM), wallMaterial, [0, (eavesM - wallDownM) / 2, 0], [0, 0, 0], `ohashi-depot-shed-${shedSpec.id}-walls`);
    // 切妻の屋根：棟は庫の長さの向き。
    const rise = (widthM / 2) * Math.tan(pitchRad);
    const slopeM = (widthM / 2 + SHED.eavesOverhangM) / Math.cos(pitchRad);
    const roofSlab = () => swapBoxTopUv(setBoxMetricUv(new THREE.BoxGeometry(slopeM, SHED.roofThicknessM, lengthM + 0.7), slopeM, SHED.roofThicknessM, lengthM + 0.7));
    const shedRoof = shedSpec.roof === "dark" ? darkRoofMaterial : roofMaterial;
    const slabOffset = (widthM / 2 - SHED.eavesOverhangM) / 2;
    const slabY = eavesM + rise / 2 - (SHED.eavesOverhangM * Math.tan(pitchRad)) / 2 + SHED.roofThicknessM / 2;
    addMesh(shed, roofSlab(), shedRoof, [slabOffset, slabY, 0], [0, 0, -pitchRad], `ohashi-depot-shed-${shedSpec.id}-roof-north`);
    addMesh(shed, roofSlab(), shedRoof, [-slabOffset, slabY, 0], [0, 0, pitchRad], `ohashi-depot-shed-${shedSpec.id}-roof-south`);
    // 妻の三角（両端）。
    for (const endZ of [-lengthM / 2, lengthM / 2]) {
      const gable = new THREE.BufferGeometry();
      gable.setAttribute("position", new THREE.Float32BufferAttribute([
        -widthM / 2, eavesM, endZ, widthM / 2, eavesM, endZ, 0, eavesM + rise, endZ,
        widthM / 2, eavesM, endZ, -widthM / 2, eavesM, endZ, 0, eavesM + rise, endZ,
      ], 3));
      gable.computeVertexNormals();
      addMesh(shed, gable, wallMaterial, [0, 0, 0], [0, 0, 0], `ohashi-depot-shed-${shedSpec.id}-gable`);
    }
    // 西の妻の戸口と、その上の番号の札。doorOffsetsM は庫の中心から南へ測った値なので、局所の x は逆。
    const open = shape.front === "open";
    if (open) {
      // 妻は軒の梁の下が全部開き、中央に柱が1本（Sassy 0122）。中は作らず、暗い面を1枚置く。
      const beamM = 0.35;
      addMesh(shed, new THREE.BoxGeometry(widthM - 0.5, eavesM - beamM, 0.24), openingMaterial, [0, (eavesM - beamM) / 2, -lengthM / 2 - 0.05], [0, 0, 0], `ohashi-depot-shed-${shedSpec.id}-opening`);
      const postX = -(shedSpec.doorOffsetsM[0] + shedSpec.doorOffsetsM[shedSpec.doorOffsetsM.length - 1]) / 2;
      addMesh(shed, new THREE.BoxGeometry(0.26, eavesM - beamM, 0.26), wallMaterial, [postX, (eavesM - beamM) / 2, -lengthM / 2 - 0.18], [0, 0, 0], `ohashi-depot-shed-${shedSpec.id}-centre-post`);
    }
    shedSpec.doorOffsetsM.forEach((offsetM, index) => {
      if (!open) addMesh(shed, new THREE.BoxGeometry(SHED.doorWidthM, SHED.doorHeightM, 0.24), openingMaterial, [-offsetM, SHED.doorHeightM / 2, -lengthM / 2 - 0.05], [0, 0, 0], `ohashi-depot-shed-${shedSpec.id}-opening-${index + 1}`);
      const plate = shedSpec.roadPlates[index];
      if (plate) {
        const plateY = open ? eavesM + 0.3 : SHED.doorHeightM + 0.5;
        addMesh(shed, new RoundedBoxGeometry(1.02, 0.72, 0.08, 4, 0.04), createVehiclePanelMaterial(plate, "#e9e5d5", "#25312d", "#50605a"), [-offsetM, plateY, -lengthM / 2 - 0.2], [0, 0, 0], `ohashi-depot-shed-${shedSpec.id}-plate-${plate}`);
      }
    });
  }

  // ---- 検車詰所など、構内の小さい建物 ----
  // 波板の壁（Sassy 0122 で、庫の板壁より明るい）。色は白黒の写真の明るさだけを取った。
  const ironWallMaterial = new THREE.MeshStandardMaterial({ color: 0x9a968d, roughness: 0.9 });
  const concreteMaterial = new THREE.MeshStandardMaterial({ color: 0x8f8c84, roughness: 0.92 });
  const clockFaceMaterial = new THREE.MeshStandardMaterial({ color: 0xe6e2d6, roughness: 0.7 });
  for (const spec of depot.buildings) {
    const [wx, wz] = spec.westEnd;
    const [ex, ez] = spec.eastEnd;
    const lengthM = Math.hypot(ex - wx, ez - wz);
    const widthM = spec.widthM;
    const hut = new THREE.Group();
    hut.name = `ohashi-depot-${spec.id}`;
    hut.position.set((wx + ex) / 2, depot.yardLevelM - 0.02, (wz + ez) / 2);
    // 局所 +Z は妻（westEnd）から奥へ。
    orientLocalZ(hut, new THREE.Vector3(ex - wx, 0, ez - wz));
    root.add(hut);
    const wallDownM = 1.2;
    if (spec.kind === "flat") {
      // 陸屋根の箱と、その上へ抜ける塔（変電所、Sassy 0122 の左奥）。窓の割りは作っていない。
      const flat = spec as typeof spec & { heightM: number; tower?: { alongM: number; sizeM: number; heightM: number; clock?: { diameterM: number; centreHeightM: number } } };
      addMesh(hut, new THREE.BoxGeometry(widthM, flat.heightM + wallDownM, lengthM), concreteMaterial, [0, (flat.heightM - wallDownM) / 2, 0], [0, 0, 0], `ohashi-depot-${spec.id}-block`);
      if (flat.tower) {
        const towerZ = -lengthM / 2 + flat.tower.alongM;
        addMesh(hut, new THREE.BoxGeometry(flat.tower.sizeM, flat.tower.heightM + wallDownM, flat.tower.sizeM), concreteMaterial, [0, (flat.tower.heightM - wallDownM) / 2, towerZ], [0, 0, 0], `ohashi-depot-${spec.id}-tower`);
        if (flat.tower.clock) {
          // 時計は、構内（北西）へ向く面。局所 −X がその向き。針は作っていない。
          const faceX = -flat.tower.sizeM / 2;
          const radiusM = flat.tower.clock.diameterM / 2;
          addMesh(hut, new THREE.CylinderGeometry(radiusM + 0.07, radiusM + 0.07, 0.06, 28), openingMaterial, [faceX - 0.03, flat.tower.clock.centreHeightM, towerZ], [0, 0, Math.PI / 2], `ohashi-depot-${spec.id}-clock-rim`);
          addMesh(hut, new THREE.CylinderGeometry(radiusM, radiusM, 0.08, 28), clockFaceMaterial, [faceX - 0.05, flat.tower.clock.centreHeightM, towerZ], [0, 0, Math.PI / 2], `ohashi-depot-${spec.id}-clock-face`);
        }
      }
      continue;
    }
    const gabled = spec as typeof spec & { eavesM: number; apexM: number; leanTo?: { depthM: number; eavesM: number; topM: number } };
    addMesh(hut, new THREE.BoxGeometry(widthM, gabled.eavesM + wallDownM, lengthM), ironWallMaterial, [0, (gabled.eavesM - wallDownM) / 2, 0], [0, 0, 0], `ohashi-depot-${spec.id}-walls`);
    const pitchRad = Math.atan((gabled.apexM - gabled.eavesM) / (widthM / 2));
    const overhangM = 0.3;
    const thicknessM = 0.12;
    const slopeM = (widthM / 2 + overhangM) / Math.cos(pitchRad);
    const slab = () => swapBoxTopUv(setBoxMetricUv(new THREE.BoxGeometry(slopeM, thicknessM, lengthM + 0.5), slopeM, thicknessM, lengthM + 0.5));
    const slabOffset = (widthM / 2 - overhangM) / 2;
    const slabY = (gabled.eavesM + gabled.apexM) / 2 - (overhangM * Math.tan(pitchRad)) / 2 + thicknessM / 2;
    addMesh(hut, slab(), roofMaterial, [slabOffset, slabY, 0], [0, 0, -pitchRad], `ohashi-depot-${spec.id}-roof-a`);
    addMesh(hut, slab(), roofMaterial, [-slabOffset, slabY, 0], [0, 0, pitchRad], `ohashi-depot-${spec.id}-roof-b`);
    for (const endZ of [-lengthM / 2, lengthM / 2]) {
      const gable = new THREE.BufferGeometry();
      gable.setAttribute("position", new THREE.Float32BufferAttribute([
        -widthM / 2, gabled.eavesM, endZ, widthM / 2, gabled.eavesM, endZ, 0, gabled.apexM, endZ,
        widthM / 2, gabled.eavesM, endZ, -widthM / 2, gabled.eavesM, endZ, 0, gabled.apexM, endZ,
      ], 3));
      gable.computeVertexNormals();
      addMesh(hut, gable, ironWallMaterial, [0, 0, 0], [0, 0, 0], `ohashi-depot-${spec.id}-gable`);
    }
    // 妻の手前の差し掛け：妻の壁から手前へ下る片流れの屋根と、その下の壁。
    const lean = gabled.leanTo;
    if (!lean) continue;
    const leanZ = -lengthM / 2 - lean.depthM / 2;
    addMesh(hut, new THREE.BoxGeometry(widthM, lean.eavesM + wallDownM, lean.depthM), ironWallMaterial, [0, (lean.eavesM - wallDownM) / 2, leanZ], [0, 0, 0], `ohashi-depot-${spec.id}-lean-to-walls`);
    const leanPitchRad = Math.atan((lean.topM - lean.eavesM) / lean.depthM);
    const leanSlopeM = (lean.depthM + overhangM) / Math.cos(leanPitchRad);
    const leanSlab = swapBoxTopUv(setBoxMetricUv(new THREE.BoxGeometry(widthM + 0.5, thicknessM, leanSlopeM), widthM + 0.5, thicknessM, leanSlopeM));
    addMesh(hut, leanSlab, roofMaterial, [0, (lean.topM + lean.eavesM) / 2 - (overhangM * Math.tan(leanPitchRad)) / 2 + thicknessM / 2, leanZ - overhangM / 2], [-leanPitchRad, 0, 0], `ohashi-depot-${spec.id}-lean-to-roof`);
    // 差し掛けの両脇の、屋根と壁のあいだの三角。
    for (const sideX of [-widthM / 2, widthM / 2]) {
      const cheek = new THREE.BufferGeometry();
      const z0 = -lengthM / 2 - lean.depthM;
      const z1 = -lengthM / 2;
      cheek.setAttribute("position", new THREE.Float32BufferAttribute([
        sideX, lean.eavesM, z0, sideX, lean.eavesM, z1, sideX, lean.topM, z1,
        sideX, lean.eavesM, z1, sideX, lean.eavesM, z0, sideX, lean.topM, z1,
      ], 3));
      cheek.computeVertexNormals();
      addMesh(hut, cheek, ironWallMaterial, [0, 0, 0], [0, 0, 0], `ohashi-depot-${spec.id}-lean-to-cheek`);
    }
  }
}
