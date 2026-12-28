// 歩道の縁のガードレール（2026-10-30）。
//
// 1969年前後の写真で、白い波形の鋼板を低い柱で受けるガードレールが歩道の車道側の縁に
// 立つ所：道玄坂上（東急フォトミュージアム 品番02088001900、電車の奥の歩道）、大橋（東急フォトミュージアム 品番02088000579、
// 歩道の縁）、三軒茶屋（東急フォトミュージアム 品番02088000778、歩道に沿って）。安全地帯の上には無い
// （三軒茶屋（東急フォトミュージアム 品番02088000793）の島の端を正面から写した写真に柵は写っていない）。
//
// 区間の端と左右は写真から測れないので宣言値（REC-3）。歩道の面が下に無い所（脇道の口、
// 歩道の切れ目）には立てない：街路が読めるたびに、歩道の面の三角形の高さを引いて組み直す。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { kerbOnSide } from "./axisKerbs.ts";
import { RoadSurfaceIndex } from "./roadPaintDrape.ts";
import { SPINE_LENGTH, elevationFor, routeX, routeZ } from "./tamadenRoute.ts";

export const GUARDRAIL = Object.freeze({
  /** 縁石の線から歩道側へ。 */
  setBackM: 0.35,
  railHeightM: 0.31,
  railCentreM: 0.6,
  postSpacingM: 2,
  postDiameterM: 0.11,
  colour: "#e6e5df",
});

/**
 * 写真で確かめた所（写真の番号は上の注記）。side は +1＝正の lateral（距離程の増える向きの左）、
 * -1＝負。写真の番号は配る JS に入れないので、値ではなく注記に書く。
 */
export const GUARDRAIL_SPANS: ReadonlyArray<{ id: string; fromM: number; toM: number; sides: ReadonlyArray<1 | -1> }> = Object.freeze([
  { id: "dogenzaka-ue", fromM: 448, toM: 490, sides: [1, -1] },
  { id: "ohashi", fromM: 1465.9, toM: 1505.9, sides: [1, -1] },
  { id: "sangenjaya", fromM: 3250.9, toM: 3298.9, sides: [1, -1] },
  // 上りの乗り場の横。02088000793 で電車の左、02088000795 で乗り場の歩道の縁に続く。写真では所々に
  // 人の通る切れ目があるが、位置は読めないので切っていない。南西の端は宣言値。
  { id: "sangenjaya-inbound-stop", fromM: 3298.9, toM: 3327.9, sides: [-1] },
]);

function frameAt(distance: number) {
  const d = Math.max(0, Math.min(SPINE_LENGTH, distance));
  const a = Math.max(0, d - 2);
  const b = Math.min(SPINE_LENGTH, d + 2);
  const tangent = new THREE.Vector3(routeX(b) - routeX(a), 0, routeZ(b) - routeZ(a)).normalize();
  const normal = new THREE.Vector3(tangent.z, 0, -tangent.x);
  return { centre: new THREE.Vector3(routeX(d), elevationFor(d), routeZ(d)), tangent, normal };
}

/** 縁石の位置データ（axisKerbs）のまわりで、歩道の縁を探す範囲（横、m）。 */
const SEARCH = Object.freeze({ inM: 3, outM: 6, stepM: 0.1 });

/** 探す範囲の点（世界座標）。歩道の面の索引を作る格子を集めるために使う。 */
function searchPoints(fromM: number, toM: number, side: 1 | -1) {
  const points: THREE.Vector3[] = [];
  for (let d = fromM; d <= toM + 1e-6; d += GUARDRAIL.postSpacingM) {
    const kerb = kerbOnSide(d, side);
    if (kerb === null) continue;
    const { centre, normal } = frameAt(d);
    for (let l = kerb - SEARCH.inM; l <= kerb + SEARCH.outM; l += 1) points.push(centre.clone().addScaledVector(normal, side * l));
  }
  return points;
}

/**
 * 柱を立てる点：歩道の面の車道側の縁から GUARDRAIL.setBackM 内側。縁石の位置データは
 * 歩道の面とずれる所がある（三軒茶屋で約2 m、2026-10-30）ので、データの縁石のまわりを
 * 軌道から外へたどり、歩道の面が車道の面より上に出る最初の点を縁とする。歩道が無ければ null。
 */
function postPoints(fromM: number, toM: number, side: 1 | -1, footway: RoadSurfaceIndex, road: RoadSurfaceIndex) {
  const points: Array<THREE.Vector3 | null> = [];
  for (let d = fromM; d <= toM + 1e-6; d += GUARDRAIL.postSpacingM) {
    const kerb = kerbOnSide(d, side);
    if (kerb === null) continue;
    const { centre, normal } = frameAt(d);
    let found: THREE.Vector3 | null = null;
    for (let l = kerb - SEARCH.inM; l <= kerb + SEARCH.outM; l += SEARCH.stepM) {
      const p = centre.clone().addScaledVector(normal, side * l);
      const walk = footway.heightAt(p.x, p.z);
      if (walk === null) continue;
      const street = road.heightAt(p.x, p.z);
      if (street !== null && walk < street + 0.03) continue;
      found = centre.clone().addScaledVector(normal, side * (l + GUARDRAIL.setBackM));
      const y = footway.heightAt(found.x, found.z);
      found = y === null ? null : found.setY(y);
      break;
    }
    points.push(found);
  }
  return points;
}

/** 歩道の面の上だけに、柱と波形の板を組む。返すのは1つの geometry（無ければ null）。 */
export function buildSidewalkGuardrails(footways: readonly THREE.Mesh[], roads: readonly THREE.Mesh[]) {
  const samples = GUARDRAIL_SPANS.flatMap((span) => span.sides.flatMap((side) => searchPoints(span.fromM, span.toM, side)));
  const fake = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(samples));
  const wanted = RoadSurfaceIndex.wantedCells([fake]);
  fake.geometry.dispose();
  const surfaces = new RoadSurfaceIndex(wanted);
  footways.forEach((mesh) => surfaces.add(mesh));
  const roadSurfaces = new RoadSurfaceIndex(wanted);
  roads.forEach((mesh) => roadSurfaces.add(mesh));
  const parts: THREE.BufferGeometry[] = [];
  const half = GUARDRAIL.railHeightM / 2;
  for (const span of GUARDRAIL_SPANS) {
    for (const side of span.sides) {
      const posts = postPoints(span.fromM, span.toM, side, surfaces, roadSurfaces);
      for (let i = 0; i < posts.length; i += 1) {
        const p = posts[i];
        if (!p) continue;
        const postTop = GUARDRAIL.railCentreM + half - 0.02;
        parts.push(new THREE.CylinderGeometry(GUARDRAIL.postDiameterM / 2, GUARDRAIL.postDiameterM / 2, postTop, 10).translate(p.x, p.y + postTop / 2, p.z));
        const q = posts[i + 1];
        // 隣の柱が離れすぎていれば（歩道の縁が折れる所、脇道の口）板を渡さない。
        if (!q || q.distanceTo(p) > GUARDRAIL.postSpacingM * 1.6) continue;
        // 板：柱と柱のあいだを1枚。波形は、板に上下2本の膨らみを重ねて表す。
        const along = new THREE.Vector3().subVectors(q, p);
        const length = along.length();
        const mid = new THREE.Vector3().addVectors(p, q).multiplyScalar(0.5);
        const yaw = Math.atan2(along.x, along.z);
        const pitch = Math.atan2(q.y - p.y, Math.hypot(along.x, along.z));
        const outward = side; // 車道側へ少し出す（柱の車道側に板）
        const offset = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(-outward * 0.07);
        const plate = (h: number, depth: number, dy: number, push: number) => new THREE.BoxGeometry(depth, h, length + 0.02)
          .rotateX(-pitch)
          .rotateY(yaw)
          .translate(mid.x + offset.x * push, mid.y + GUARDRAIL.railCentreM + dy, mid.z + offset.z * push);
        parts.push(plate(GUARDRAIL.railHeightM, 0.03, 0, 1));
        parts.push(plate(half * 0.55, 0.05, half * 0.5, 1.2));
        parts.push(plate(half * 0.55, 0.05, -half * 0.5, 1.2));
      }
    }
  }
  if (!parts.length) return null;
  const merged = mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => {
    g.deleteAttribute("uv");
    return g;
  }), false);
  parts.forEach((g) => g.dispose());
  return merged;
}

let guardrailMaterial: THREE.Material | null = null;
export const guardrailMaterialFor = () => (guardrailMaterial ??= new THREE.MeshStandardMaterial({ color: GUARDRAIL.colour, roughness: 0.55, metalness: 0.3 }));
