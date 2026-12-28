// 対向のデハを、画面に写る大きさに応じて簡略化する。
//
// 対向の編成は自列車の複製で、1編成約78万三角形・車体1つあたり約60 draw
// ある。画面内には5本前後いて、数百m〜2 km先の編成も同じ精度で描いていた
// （2026-10-26計測、渋谷・追尾で4本が357 m〜2.6 km先）。
//
// 段階は車体1つの長さが画面で何px（CSSの画素）になるかで決める。距離では
// なく画素で決めるので、画面の大きさや運転席のズームが変わっても同じ見え方の
// ところで切り替わる。
//   full     … すべて。車内の赤い座席は正面窓越しに55 m先（約170 px）でも
//              見分けられたので、100 px（追尾で約100 m）までは残す
//   exterior … 車内（座席・運転台機器）を描かない
//   shell    … 外板に載る小物（窓枠・手すり・標記など、影の簡略形に収まる
//              部品）も描かない。屋根上・床下・台車は形が外へ出るので残す
//   proxy    … 影用の簡略形（塗り分けだけの車体）1つずつ。台車・幌も描かない。
//              材質は呼び出し側が塗り分けの平塗りへ差し替える
// 自列車はこれを通さない。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { bakedGeometry } from "./vehicleRenderMerge.ts";
import { discardGeometry, markSoleArrays } from "./arrayMemory.ts";

/** 描く対向列車の数の上限（自列車に近い順）。 */
export const OTHER_TRAIN_DRAWN_MAX = 2;

/**
 * カメラからこれより遠い対向列車は描かない。時刻表どおりなら自列車から600 m
 * 以内に3本以上いることはない（2026-10-26、全線・1周期で数えた）。600 m先の
 * 車体は追尾で約15 px、霧で3割以上かすみ、段階はもう簡略形になっている。
 * 消えるのが目に付かないよう、手前の100 mで簡略形を薄くしていく。
 * 望遠で大きく写っているとき（簡略形の段階でないとき）は消さない。
 */
export const OTHER_TRAIN_CUTOFF_M = 600;
export const OTHER_TRAIN_FADE_M = 100;

/** 簡略形の不透明度。1 のあいだはふつうに描き、0 で描かない。 */
export function otherTrainFarOpacity(distanceM: number) {
  return Math.max(0, Math.min(1, (OTHER_TRAIN_CUTOFF_M - distanceM) / OTHER_TRAIN_FADE_M));
}

export type OtherTrainLodLevel = "full" | "exterior" | "shell" | "proxy";

/** 各段階に留まる、車体1つの画面上の長さ（CSS px）の下限。 */
export const OTHER_TRAIN_LOD_MIN_PX: Readonly<Record<Exclude<OtherTrainLodLevel, "proxy">, number>> = {
  full: 100,
  exterior: 60,
  shell: 24,
};

/** 切り替わりの縁で毎frame行き来しないよう、粗くするときだけこの割合だけ待つ。 */
export const OTHER_TRAIN_LOD_HYSTERESIS = 0.12;

const ORDER: readonly OtherTrainLodLevel[] = ["full", "exterior", "shell", "proxy"];

/** 長さ `lengthM` の物が距離 `distanceM` にあるときの画面上の長さ（px）。 */
export function projectedLengthPx(lengthM: number, distanceM: number, verticalFovDeg: number, viewportHeightPx: number) {
  const halfHeightM = Math.max(1e-6, distanceM) * Math.tan(THREE.MathUtils.degToRad(verticalFovDeg) / 2);
  return (lengthM / (2 * halfHeightM)) * viewportHeightPx;
}

/** 画面上の長さから段階を選ぶ。`current` を渡すと粗くする側に余裕を持たせる。 */
export function otherTrainLodLevel(lengthPx: number, current?: OtherTrainLodLevel): OtherTrainLodLevel {
  const naive = levelFor(lengthPx);
  if (!current || ORDER.indexOf(naive) <= ORDER.indexOf(current)) return naive;
  // 粗くなるのは、今の段階の下限を余裕分だけ下回ってから。
  const padded = levelFor(lengthPx * (1 + OTHER_TRAIN_LOD_HYSTERESIS));
  return ORDER.indexOf(padded) > ORDER.indexOf(current) ? padded : current;
}

function levelFor(lengthPx: number): OtherTrainLodLevel {
  if (lengthPx >= OTHER_TRAIN_LOD_MIN_PX.full) return "full";
  if (lengthPx >= OTHER_TRAIN_LOD_MIN_PX.exterior) return "exterior";
  if (lengthPx >= OTHER_TRAIN_LOD_MIN_PX.shell) return "shell";
  return "proxy";
}

export interface OtherTrainLodRig {
  level: OtherTrainLodLevel;
  /** 車内の部品。exterior 以下で隠す。 */
  interior: THREE.Object3D[];
  /** 外板に載る小物。shell 以下で隠す。 */
  bodyMounted: THREE.Object3D[];
  /** proxy で隠す残りすべて（外板・ガラス・屋根上・台車・幌）。 */
  rest: THREE.Object3D[];
  /** 影用の簡略形。proxy でだけ出す。 */
  proxies: THREE.Object3D[];
}

/**
 * 1編成の部品を段階ごとに振り分ける。描かれていない部品（layer 0 に無い、
 * 元から隠れている）は触らない——まとめた元の部品や、点灯で出し入れする
 * 部品の表示を、ここが勝手に戻さないため。
 */
type LodCategory = "interior" | "bodyMounted" | "rest";

/** 車体の下の部品が、どの段階で隠れる組か。描かれていない部品は null。 */
function lodCategoryOf(object: THREE.Object3D, interiorPartClass: string, mergedPartClass: string): LodCategory | null {
  if (!(object instanceof THREE.Mesh) || !object.visible || !object.layers.isEnabled(0)) return null;
  if (object.userData.partClass === interiorPartClass) return "interior";
  if (object.userData.partClass === mergedPartClass && object.userData.shadowFullDetail) return "bodyMounted";
  return "rest";
}

export function createOtherTrainLodRig(
  root: THREE.Object3D,
  bodies: readonly THREE.Object3D[],
  running: readonly THREE.Object3D[],
  interiorPartClass = "vehicle-interior",
  mergedPartClass = "vehicle-merged-render",
): OtherTrainLodRig {
  const rig: OtherTrainLodRig = { level: "full", interior: [], bodyMounted: [], rest: [], proxies: [] };
  root.updateMatrixWorld(true);
  for (const body of bodies) {
    body.traverse((object) => {
      if (object === body) return;
      if (object.userData.shadowProxy) {
        rig.proxies.push(object);
        return;
      }
      const category = lodCategoryOf(object, interiorPartClass, mergedPartClass);
      if (category) rig[category].push(object);
    });
  }
  for (const assembly of running) if (assembly.visible) rig.rest.push(assembly);
  return rig;
}

/** 材質の描き方を変えるノードの持ち物（three の NodeMaterial）。 */
const SHADER_NODE_KEYS = ["colorNode", "positionNode", "opacityNode", "outputNode", "normalNode", "roughnessNode", "metalnessNode", "emissiveNode", "maskNode", "fragmentNode", "vertexNode"];

/**
 * 材質の中身。部品ごとに同じ色・粗さの材質を別々に作っているので、uuid では
 * なく中身が同じものを同じ材質として扱う。名前（材質契約のid）は、運転席で
 * ガラスを差し替えるときの手がかりなので区別したまま残す。
 */
function materialFingerprint(material: THREE.Material) {
  const m = material as THREE.MeshPhysicalMaterial & THREE.MeshBasicMaterial;
  const texture = (t: THREE.Texture | null | undefined) => (t ? t.uuid : "-");
  return [
    m.type, m.name, m.color?.getHexString(), m.emissive?.getHexString(), m.emissiveIntensity,
    m.roughness, m.metalness, m.clearcoat, m.transmission, m.ior, m.thickness, m.envMapIntensity,
    texture(m.map), texture(m.normalMap), texture(m.roughnessMap), texture(m.metalnessMap), texture(m.emissiveMap), texture(m.alphaMap), texture(m.aoMap),
    m.side, m.transparent, m.opacity, m.alphaTest, m.depthWrite, m.depthTest, m.vertexColors, m.flatShading, m.toneMapped, m.fog,
    m.polygonOffset, m.polygonOffsetFactor, m.polygonOffsetUnits, m.blending,
    // 中身を書き換える材質（TSL のノードを載せたもの、nodeMaterialHooks.ts）や defines は、
    // 同じに見えても描き方が違う。
    SHADER_NODE_KEYS.some((key) => (m as unknown as Record<string, unknown>)[key] != null) ? m.uuid : "",
    JSON.stringify(m.defines ?? {}),
  ].join("~");
}

/**
 * まとめられるように形式をそろえる。同じ材質でも、部品によって頂点の index の
 * 有無や uv の有無が違う。index は外し、足りない属性は0で埋める（属性が無い
 * ときシェーダが読む値と同じ）。項目数の合わない属性があれば null。
 */
function alignedForMerge(geometries: THREE.BufferGeometry[]) {
  const mixedIndex = geometries.some((g) => g.index) && geometries.some((g) => !g.index);
  const flat = mixedIndex ? geometries.map((g) => (g.index ? g.toNonIndexed() : g)) : geometries;
  if (mixedIndex) geometries.forEach((g, i) => { if (flat[i] !== g) g.dispose(); });
  const itemSizes = new Map<string, number>();
  for (const g of flat) {
    for (const [name, attribute] of Object.entries(g.attributes)) {
      const known = itemSizes.get(name);
      if (known !== undefined && known !== attribute.itemSize) return null;
      itemSizes.set(name, attribute.itemSize);
    }
  }
  for (const g of flat) {
    for (const [name, itemSize] of itemSizes) {
      if (!g.attributes[name]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * itemSize), itemSize));
    }
    for (const attribute of Object.values(g.attributes) as THREE.BufferAttribute[]) if (attribute.normalized) return null;
  }
  return flat;
}

/**
 * 対向列車の車体の部品を、隠れる段階と材質が同じものごとに1つへまとめる。
 * 自列車は部品ごと（名前・partClass付き）で視界監査や点検に使うが、対向列車は
 * 描くだけなので見分ける必要がない。車体の中で動く部品は無い（把手は除いて
 * ある、stripOtherTrainUnit）。まとめた部品の影は車体の簡略形が落とす：屋根上・床下の
 * 機器の細かい影は対向列車では描かない（2026-10-26、本数と描画数を優先）。
 * LODの振り分けより前に呼ぶ。返り値はまとめる前と後の数。
 */
export function mergeOtherTrainBodies(
  bodies: readonly THREE.Object3D[],
  interiorPartClass = "vehicle-interior",
  mergedPartClass = "vehicle-merged-render",
) {
  let before = 0;
  let after = 0;
  const merged: THREE.Mesh[] = [];
  const toBody = new THREE.Matrix4();
  for (const body of bodies) {
    body.updateMatrixWorld(true);
    const inverseBody = new THREE.Matrix4().copy(body.matrixWorld).invert();
    const buckets = new Map<string, { category: LodCategory; meshes: THREE.Mesh[] }>();
    body.traverse((object) => {
      if (object === body || object.userData.shadowProxy) return;
      const category = lodCategoryOf(object, interiorPartClass, mergedPartClass);
      if (!category) return;
      const mesh = object as THREE.Mesh;
      // 祖先が隠れているもの、子を持つもの、材質が複数のもの、instancing は触らない。
      for (let p = mesh.parent; p && p !== body; p = p.parent) if (!p.visible) return;
      if (mesh.children.length > 0 || Array.isArray(mesh.material) || mesh instanceof THREE.InstancedMesh) return;
      if (Object.keys(mesh.geometry.morphAttributes).length > 0) return;
      before += 1;
      const key = [
        category,
        materialFingerprint(mesh.material as THREE.Material),
        // 影を落とすのは車体ごと影用の簡略形に任せる（下で shadowFullDetail を立てる）ので、
        // 部品ごとの castShadow は区別しない。影を受けるかどうかは見え方に効くので残す。
        mesh.receiveShadow,
        mesh.renderOrder,
        mesh.frustumCulled,
      ].join("|");
      const bucket = buckets.get(key) ?? { category, meshes: [] };
      bucket.meshes.push(mesh);
      buckets.set(key, bucket);
    });
    let serial = 0;
    for (const { category, meshes } of buckets.values()) {
      if (meshes.length < 2) {
        after += meshes.length;
        continue;
      }
      const geometries = alignedForMerge(meshes.map((mesh) => bakedGeometry(mesh.geometry, toBody.multiplyMatrices(inverseBody, mesh.matrixWorld))));
      const geometry = geometries && mergeGeometries(geometries, false);
      geometries?.forEach(discardGeometry);
      if (!geometry) {
        after += meshes.length;
        continue;
      }
      markSoleArrays(geometry);
      const first = meshes[0];
      const mesh = new THREE.Mesh(geometry, first.material);
      merged.push(mesh);
      serial += 1;
      mesh.name = `${body.name}-oncoming-${serial}`;
      mesh.castShadow = false;
      mesh.receiveShadow = first.receiveShadow;
      mesh.renderOrder = first.renderOrder;
      mesh.frustumCulled = first.frustumCulled;
      mesh.matrixAutoUpdate = false;
      mesh.userData = {
        partClass: category === "interior" ? interiorPartClass : category === "bodyMounted" ? mergedPartClass : "vehicle-oncoming-merged",
        mergedPartCount: meshes.length,
        shadowFullDetail: true,
      };
      meshes.forEach((part) => part.removeFromParent());
      body.add(mesh);
      after += 1;
    }
  }
  return { before, after, merged };
}

/** 段階を当てる。変わったときだけ表示を書き換える。 */
export function applyOtherTrainLod(rig: OtherTrainLodRig, level: OtherTrainLodLevel) {
  if (rig.level === level) return false;
  rig.level = level;
  const rank = ORDER.indexOf(level);
  rig.interior.forEach((object) => { object.visible = rank < ORDER.indexOf("exterior"); });
  rig.bodyMounted.forEach((object) => { object.visible = rank < ORDER.indexOf("shell"); });
  rig.rest.forEach((object) => { object.visible = level !== "proxy"; });
  rig.proxies.forEach((object) => { object.visible = level === "proxy"; });
  return true;
}

/**
 * 対向列車から、外からは見えない部品を除く材質。運転台の機器（主幹制御器・
 * ブレーキ弁・計器・把手・灯具）と、床・蹴込みのように窓より下にあるもの。
 * 座席（モケットの赤）と内壁のアイボリーは窓越しに見えるので残す。
 */
export const OTHER_TRAIN_HIDDEN_INTERIOR_MATERIALS: ReadonlySet<string> = new Set([
  "deha200-interior-cab-detail",
  "deha200-interior-brass",
  "deha200-interior-stainless",
  "deha200-interior-valve-head",
  "deha200-interior-bakelite",
  "deha200-interior-brake-handle",
  "deha200-interior-cab-grey",
  "deha200-interior-lamp",
  "deha200-interior-fan-grille",
  "deha200-interior-steel",
  "deha200-interior-kick-plate",
  "deha200-interior-rack-net",
  "deha200-interior-wood",
  "deha200-interior-dark",
  "deha200-interior-floor",
  "deha200-gangway-plate",
]);

export interface OtherTrainStripResult {
  removedMeshes: number;
  removedTriangles: number;
  addedTriangles: number;
}

const triangleCount = (geometry: THREE.BufferGeometry) =>
  (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;

/**
 * 対向列車の複製から、外から見えない部品を除き、内張りを軽い形に替える。
 * 複製の直後、LODの振り分けと影の部品の振り分けより前に呼ぶ。
 *
 * 内張りは外板と同じ geometry の裏面（1両約6.6万三角形）で、窓越しに向こう側の
 * 壁として見えるだけである。影用の簡略形（約1.4万三角形）を同じ材質の裏面で
 * 描けば、手前の壁は裏向きで描かれず、窓の奥に向こう側の壁が立つ。
 */
export function stripOtherTrainUnit(root: THREE.Object3D, bodies: readonly THREE.Object3D[]): OtherTrainStripResult {
  const result: OtherTrainStripResult = { removedMeshes: 0, removedTriangles: 0, addedTriangles: 0 };
  const removals: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    if (OTHER_TRAIN_HIDDEN_INTERIOR_MATERIALS.has(object.material.name)) removals.push(object);
  });
  for (const body of bodies) {
    const liner = body.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && /^vehicle-interior-liner-\d$/.test(child.name));
    const proxy = body.children.find((child): child is THREE.Mesh => child instanceof THREE.Mesh && Boolean(child.userData.shadowProxy));
    if (!liner || !proxy || Array.isArray(liner.material)) continue;
    const lightLiner = new THREE.Mesh(proxy.geometry, liner.material);
    lightLiner.name = `${liner.name}-light`;
    lightLiner.position.copy(proxy.position);
    lightLiner.quaternion.copy(proxy.quaternion);
    lightLiner.scale.copy(proxy.scale);
    lightLiner.updateMatrix();
    lightLiner.matrixAutoUpdate = proxy.matrixAutoUpdate;
    lightLiner.castShadow = false;
    lightLiner.receiveShadow = false;
    lightLiner.userData = { ...liner.userData, shadowFullDetail: undefined, lightLiner: true };
    delete lightLiner.userData.shadowFullDetail;
    body.add(lightLiner);
    removals.push(liner);
    result.addedTriangles += triangleCount(proxy.geometry);
  }
  for (const mesh of removals) {
    result.removedMeshes += 1;
    result.removedTriangles += triangleCount(mesh.geometry);
    mesh.removeFromParent();
  }
  return result;
}
