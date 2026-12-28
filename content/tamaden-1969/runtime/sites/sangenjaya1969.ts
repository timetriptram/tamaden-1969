// 1969年版の三軒茶屋：下高井戸線との分岐。三茶から先へ延伸するときはここに足していく。
import * as THREE from "three";
import { addMesh } from "../sceneShared";
import { keepArrays } from "../gpuOnlyGeometry.ts";
import { STREET_GROOVE_DROP_M, type StreetRail } from "../roadPaintDrape";
import { trackCentreSpacing_m } from "../tamadenRoute";
import sangenjayaJunction from "../../reference/annotations/REF-RTE-SANGENJAYA-JUNCTION-REC3.json" with { type: "json" };
import { worldPoint } from "../routeFrame";
import { curveFrames, EMBEDDED_RAIL, flatBottomRailParts, GROOVE_COLOR, RAIL_TOP_Y, roadGrooveGeometry, type SweepFrame } from "../trackGeometry.ts";
import { RAIL_TREAD_MATERIAL, createWorldTrack, worldTrackFrames } from "../linesideFittings";

/** 下高井戸線の先端のレールを割る間隔（路面の折れに沿わせる）。 */
const STUB_RAIL_STEP_M = 0.5;
/**
 * 世田谷通りの北の線路敷（専用軌道）。砂利の帯の半幅、地面からの高さ、レールの頭が砂利より
 * 上に出る量と、車道の側の端でその高さへ上がる長さ。写真では電車と人の陰で読めないので assumed。
 */
const STRIP = Object.freeze({ ballastHalfM: 3.2, aboveGroundM: 0.06, railRiseM: 0.1, riseLengthM: 3 });

/**
 * 三軒茶屋の分岐（F03-4、REC-3）。下高井戸線の先端2線（車道を斜めに横切り、世田谷通りの
 * 北の線路敷へ入る）と、分岐器の渋谷側の片渡り線。どちらも電車は走らない——見せるだけの線路。形は
 * `REF-RTE-SANGENJAYA-JUNCTION-REC3.geometry`（build-sangenjaya-junction-tracks.mjs）。
 */
export function createSangenjayaJunction(parent: THREE.Object3D, railMaterial: THREE.Material, ballastMaterial: THREE.Material) {
  const geometry = sangenjayaJunction.geometry;
  const root = new THREE.Group();
  root.name = "sangenjaya-junction-rec3";
  root.userData = { partClass: "historical-junction", reconstructionLevel: "REC-3", sourceIds: ["REF-RTE-SANGENJAYA-JUNCTION-REC3"] };
  parent.add(root);
  // 下高井戸線の先端。中心線から±0.686 mに2本のレール。ここで置く高さは、街路が
  // 届くまでの仮の物（地形の格子から）。街路が届いたら、描いている路面へ載せ直す
  // （roadPaintDrape.ts の drapeStreetRail）。地形の高さのままだと、分岐器から
  // 約35 m 先で、街路の面の下へ7〜21 cm 潜っていた（2026-12-24）。
  const RAIL_ABOVE_CUT_M = 0.3 + 0.035;
  const RAIL_ABOVE_STREET_M = 0.1;
  const streetRails: StreetRail[] = [];
  // 車道の中では、本線と同じ暗い溝が軌間の側に見える。舗装は切らず、帯を載せる。
  const grooveMaterial = new THREE.MeshStandardMaterial({ color: GROOVE_COLOR, metalness: 0, roughness: 0.96, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const addGroove = (rail: THREE.Object3D, frames: readonly SweepFrame[], gaugeSide: number, dropM: number) => {
    const mesh = addMesh(rail, roadGrooveGeometry(frames, gaugeSide, dropM), grooveMaterial, [0, 0, 0], [0, 0, 0], `${rail.name}-groove`);
    mesh.castShadow = false;
    return mesh;
  };
  /** 軌道の中心が、枠の lateral のどちら側にあるか。 */
  const gaugeSideOf = ({ origin, lateral }: SweepFrame, centre: THREE.Vector3) => Math.sign(centre.clone().sub(origin).setY(0).dot(lateral)) || 1;
  geometry.shimotakaidoStubTracks.forEach((track, trackIndex) => {
    let along = 0;
    [-0.686, 0.686].forEach((railOffset, railIndex) => {
      along = 0;
      const points = track.map(([x, z, y], i) => {
        const a = track[Math.max(0, i - 1)];
        const b = track[Math.min(track.length - 1, i + 1)];
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const l = Math.hypot(dx, dz) || 1;
        if (i > 0) along += Math.hypot(x - track[i - 1][0], z - track[i - 1][1]);
        const lift = THREE.MathUtils.lerp(RAIL_ABOVE_CUT_M, RAIL_ABOVE_STREET_M, Math.min(1, along / 40));
        return new THREE.Vector3(x + (dz / l) * railOffset, y + lift, z - (dx / l) * railOffset);
      });
      const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
      const frames = curveFrames(curve, Math.round(curve.getLength() / STUB_RAIL_STEP_M), RAIL_TOP_Y - 0.035);
      const riseM = frames.map(({ distanceM }) => STRIP.railRiseM * THREE.MathUtils.smoothstep(distanceM, geometry.stripFromM, geometry.stripFromM + STRIP.riseLengthM));
      const parts = flatBottomRailParts(frames);
      const rail = addMesh(root, parts.side, railMaterial, [0, 0, 0], [0, 0, 0], `shimotakaido-stub-${trackIndex + 1}-rail-${railIndex + 1}`);
      const tread = addMesh(rail, parts.tread, RAIL_TREAD_MATERIAL, [0, 0, 0], [0, 0, 0], `${rail.name}-tread`);
      const frameCount = frames.filter(({ distanceM }) => distanceM <= geometry.stripFromM).length;
      const gaugeSide = gaugeSideOf(frames[0], new THREE.Vector3(track[0][0], 0, track[0][1]));
      const groove = { mesh: addGroove(rail, frames.slice(0, frameCount), gaugeSide, STREET_GROOVE_DROP_M), gaugeSide, frameCount };
      // 街路が入れ替わるたびに、路面の高さへ載せ直す（roadPaintDrape.ts の drapeStreetRail）。
      for (const { geometry: rewritten } of [rail, tread, groove.mesh]) keepArrays(rewritten, "all");
      streetRails.push({ frames, side: rail, tread, riseM, groove });
    });
  });
  // 線路敷の砂利。地面の上に薄く敷いた1枚の帯。
  const strip = new THREE.CatmullRomCurve3(geometry.stripCentre.map(([x, z, y]) => new THREE.Vector3(x, y + STRIP.aboveGroundM, z)), false, "centripetal");
  const bed = addMesh(root, stripGeometry(curveFrames(strip, geometry.stripCentre.length * 2, 0)), ballastMaterial, [0, 0, 0], [0, 0, 0], "shimotakaido-strip-ballast");
  bed.castShadow = false;
  // 片渡り線。下り線（左、+）から上り線（右、−）へ、渋谷側へ向かって渡る。
  const half = trackCentreSpacing_m / 2;
  const from = geometry.crossoverRouteM - geometry.crossoverLengthM / 2;
  const to = geometry.crossoverRouteM + geometry.crossoverLengthM / 2;
  [-0.686, 0.686].forEach((railOffset, railIndex) => {
    const samples = [
      { distanceM: from, lateralM: -half + railOffset },
      { distanceM: (from + to) / 2, lateralM: railOffset },
      { distanceM: to, lateralM: half + railOffset },
    ];
    const rail = createWorldTrack(root, samples, railMaterial, `sangenjaya-crossover-rail-${railIndex + 1}`);
    const frames = worldTrackFrames(samples);
    addGroove(rail, frames, gaugeSideOf(frames[0], worldPoint(from, -half)), EMBEDDED_RAIL.pavingBelowRailM / 2);
  });
  return { root, streetRails };
}

/** 枠の列に沿った平らな帯。UV は m 単位（横、沿い）。 */
function stripGeometry(frames: ReturnType<typeof curveFrames>) {
  const position: number[] = [];
  const uv: number[] = [];
  const colour: number[] = [];
  const index: number[] = [];
  frames.forEach(({ origin, lateral, distanceM }, i) => {
    for (const side of [-1, 1]) {
      const p = origin.clone().addScaledVector(lateral, side * STRIP.ballastHalfM);
      position.push(p.x, p.y, p.z);
      uv.push(side * STRIP.ballastHalfM, distanceM);
      colour.push(1, 1, 1);
    }
    if (i > 0) index.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
