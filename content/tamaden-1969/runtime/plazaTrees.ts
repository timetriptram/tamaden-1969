// 写真から1本ずつ位置を読んだ木（広場の木、神社の丘の木立）。
//
// 位置と、1本ずつの高さ・樹冠の径は REF-WRD-AERIAL-TRACED-STREETS の plazas[].trees を build-street-surface.mjs が
// 街路の面のタイルに入れたもの。根拠と確かさは、その plaza の basis・note にある。樹種は分からない。
// 幹1本と樹冠を、木の数だけインスタンスで立てる。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** [x, z, 高さ, 樹冠の径]（cm、タイルのまま）。 */
export type PlazaTree = [number, number, number, number];

const TRUNK_SHARE = 0.26; // 高さのうち、樹冠の下端まで。木立の縁では葉が地面の近くまで届く（Sassy 0113）
const TRUNK_DIAMETER_M = 0.32; // 高さ8 m の木で。高い木は、高さに比べて太くする

function crownGeometry() {
  // 径1・高さ1の樹冠。葉のかたまり（粗い球）を、樹冠の形の面に沿って重ね、頂点を揺らして輪郭を崩す。
  const clumps: Array<[number, number, number, number]> = [[0, 0.52, 0, 0.36]];
  for (let i = 0; i < 13; i += 1) {
    // 黄金角で下から上へ回す。偏らず、同じ高さに並ばない。
    const t = (i + 0.5) / 13;
    const angle = i * 2.39996;
    const y = 0.2 + 0.62 * t;
    const spread = 0.31 * Math.sqrt(Math.max(0, 1 - ((y - 0.45) / 0.5) ** 2));
    clumps.push([Math.cos(angle) * spread, y, Math.sin(angle) * spread, 0.19 - 0.03 * t]);
  }
  const parts = clumps.map(([x, y, z, r]) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    g.translate(x, y, z);
    return g;
  });
  const merged = mergeGeometries(parts)!;
  const p = merged.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const n = 1 + 0.06 * Math.sin(x * 23.1 + z * 17.3) * Math.cos(y * 19.7);
    p.setXYZ(i, x * n, 0.5 + (y - 0.5) * n, z * n);
  }
  // 面ごとの向きに、樹冠の中心から外への向きを混ぜる。粒の角が立たず、木が1つのかたまりの明暗になる。
  merged.computeVertexNormals();
  const facet = merged.attributes.normal;
  const n = new THREE.Vector3();
  const outward = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 1) {
    outward.set(p.getX(i), p.getY(i) - 0.45, p.getZ(i)).normalize();
    n.fromBufferAttribute(facet, i).lerp(outward, 0.6).normalize();
    facet.setXYZ(i, n.x, n.y, n.z);
  }
  return merged;
}

// 材質は使い回す。街路のタイルが入れ替わるたびに作り直すと、WebGPU が材質を組み直して
// 約0.1秒止まっていた。
let trunkMaterial: THREE.Material | null = null;
let crownMaterial: THREE.Material | null = null;

export function buildPlazaTrees(
  trees: ReadonlyArray<PlazaTree>,
  groundAt: (x: number, z: number) => number | null,
): THREE.Group | null {
  if (!trees.length) return null;
  const group = new THREE.Group();
  group.name = "plaza-trees";
  const trunk = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(TRUNK_DIAMETER_M * 0.4, TRUNK_DIAMETER_M / 2, 1, 8).translate(0, 0.5, 0),
    (trunkMaterial ??= new THREE.MeshStandardMaterial({ color: 0x4a3f33, roughness: 0.95 })),
    trees.length,
  );
  const crown = new THREE.InstancedMesh(
    crownGeometry(),
    (crownMaterial ??= new THREE.MeshStandardMaterial({ color: 0x3f5a32, roughness: 0.9 })),
    trees.length,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  trees.forEach(([xc, zc, hc, cc], i) => {
    const x = xc / 100;
    const z = zc / 100;
    const height = hc / 100;
    const crownD = cc / 100;
    const y = groundAt(x, z) ?? 0;
    const trunkTop = height * TRUNK_SHARE + crownD * 0.15;
    // 1本ずつ少し回して、同じ形が並んで見えないようにする。
    q.setFromAxisAngle(up, (i * 2.399) % (Math.PI * 2));
    trunk.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(height / 8, trunkTop, height / 8)));
    crown.setMatrixAt(i, m.compose(new THREE.Vector3(x, y + height * TRUNK_SHARE, z), q, new THREE.Vector3(crownD, height * (1 - TRUNK_SHARE), crownD)));
  });
  for (const mesh of [trunk, crown]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  trunk.name = "plaza-tree-trunks";
  crown.name = "plaza-tree-crowns";
  group.userData = { partClass: "plaza-trees", count: trees.length, basis: "aerial-traced-position+assumed-size" };
  return group;
}

/** 写真で葉の塊を1つずつ読んだ木。座標は組み込む先のgroupのもの（m）、yは地面から。 */
export interface PhotoTree {
  foot: [number, number];
  trunkTopM: number;
  trunkDiameterM: number;
  /** 葉の塊。中心、幅、高さ。 */
  clumps: Array<{ x: number; y: number; z: number; widthM: number; heightM: number }>;
}

/** 葉の塊の輪郭を、球のままの丸にしないための凹凸（径に対する割合）。 */
const CLUMP_ROUGHNESS = 0.2;

export function buildPhotoTree(tree: PhotoTree): THREE.Group {
  const group = new THREE.Group();
  const [fx, fz] = tree.foot;
  const limb = (from: THREE.Vector3, to: THREE.Vector3, r0: number, r1: number) => {
    const along = to.clone().sub(from);
    const g = new THREE.CylinderGeometry(r1, r0, along.length(), 7);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()));
    return g.translate(from.x + along.x / 2, from.y + along.y / 2, from.z + along.z / 2);
  };
  const r = tree.trunkDiameterM / 2;
  const fork = new THREE.Vector3(fx, tree.trunkTopM, fz);
  // 幹と、幹の上から葉の塊の中心へ渡る枝。
  const wood = [limb(new THREE.Vector3(fx, 0, fz), fork, r, r * 0.7)];
  const leaves = tree.clumps.map(({ x, y, z, widthM, heightM }, i) => {
    const centre = new THREE.Vector3(x, y, z);
    const start = y < tree.trunkTopM ? new THREE.Vector3(fx, y - heightM * 0.3, fz) : fork;
    wood.push(limb(start, centre, r * 0.5, r * 0.2));
    const g = new THREE.IcosahedronGeometry(0.5, 4);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k += 1) {
      const [a, b, c] = [p.getX(k) + i * 3.7, p.getY(k), p.getZ(k)];
      const n = 1 + CLUMP_ROUGHNESS * (Math.sin(a * 11.3 + b * 7.1) * Math.cos(c * 12.7 - b * 5.3) + 0.6 * Math.sin(a * 29 + c * 23) * Math.cos(b * 31));
      p.setXYZ(k, p.getX(k) * n, p.getY(k) * n, p.getZ(k) * n);
    }
    g.computeVertexNormals();
    return g.scale(widthM, heightM, widthM).translate(x, y, z);
  });
  for (const [name, parts, material] of [
    ["trunk", wood, (trunkMaterial ??= new THREE.MeshStandardMaterial({ color: 0x4a3f33, roughness: 0.95 }))],
    ["leaves", leaves, (crownMaterial ??= new THREE.MeshStandardMaterial({ color: 0x3f5a32, roughness: 0.9, flatShading: true }))],
  ] as const) {
    const mesh = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!, material);
    mesh.name = `photo-tree-${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

export function disposePlazaTrees(group: THREE.Group) {
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh)) continue;
    child.geometry.dispose();
  }
  group.removeFromParent();
}
