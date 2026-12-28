// 島の端に立つ、頭に赤い箱の付いた黄と黒の縞の柱（上通）。
//
// 値の正本は `reference/annotations/REF-RTE-SAFETY-ZONE-1969.json` の furniture.stripedPostByStop。
// ほかの停留場の、太い縞の円柱と名板（safetyZones.ts）とは別の物で、停留場の名前は付かない。
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Side = "down" | "up";
export type StripedPost = {
  fromIslandEndM: number;
  diameterM: number;
  heightM: number;
  colours: { dark: string; light: string };
  stripeRisePerWidth: number;
  /** 縞1組の高さと、柱の上の端からいちばん上の黒の中心まで。2本で違う。 */
  stripesBySide: Record<Side, { pitchM: number; firstDarkCentreM: number }>;
  box: { widthM: number; heightM: number; colour: string };
  sign?: { on: Side; sideM: number; centreAboveIslandM: number; rimM: number; ground: string; mark: string };
  rubble?: { on: Side; widthM: number; lengthM: number; heightM: number; outwardM: number; beforeIslandEndM: number; colour: string };
};

function canvasTexture(width: number, height: number, draw: (context: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * 縞の境は、柱を斜めの平面で切った線。近づく側から見て右上がりで、裏から見ると右下がりになる
 * （らせんに巻くと、1周で縞1組ぶん上がり、写真より急になる）。
 */
function stripeTexture(post: StripedPost, side: Side) {
  const { pitchM, firstDarkCentreM } = post.stripesBySide[side];
  return canvasTexture(64, 1024, (c) => {
    c.fillStyle = post.colours.light;
    c.fillRect(0, 0, 64, 1024);
    c.fillStyle = post.colours.dark;
    const perM = 1024 / post.heightM;
    for (let column = 0; column < 64; column += 1) {
      // 円柱の u は、近づく側の正面（+z）から、見る人の右（+x）へ回る。
      const right = Math.sin(((column + 0.5) / 64) * Math.PI * 2) * (post.diameterM / 2);
      const rise = right * post.stripeRisePerWidth;
      for (let centre = firstDarkCentreM - rise - pitchM; centre < post.heightM + pitchM; centre += pitchM) {
        c.fillRect(column, (centre - pitchM / 4) * perM, 1, (pitchM / 2) * perM);
      }
    }
  });
}

/** 暗い地に白い「V」。まわりに細い明るい縁。 */
function signTexture({ sideM, rimM, ground, mark }: NonNullable<StripedPost["sign"]>) {
  return canvasTexture(256, 256, (c) => {
    c.fillStyle = mark;
    c.fillRect(0, 0, 256, 256);
    const rim = (rimM / sideM) * 256;
    c.fillStyle = ground;
    c.fillRect(rim, rim, 256 - rim * 2, 256 - rim * 2);
    c.strokeStyle = mark;
    c.lineWidth = 0.14 * 256;
    c.lineJoin = "miter";
    c.beginPath();
    c.moveTo(0.15 * 256, 0.33 * 256);
    c.lineTo(0.5 * 256, 0.67 * 256);
    c.lineTo(0.85 * 256, 0.33 * 256);
    c.stroke();
  });
}

/** 割れた石かコンクリートの塊。形は写真の輪郭の大きさだけを取り、面の割れ方は決め打ち。 */
function rubbleGeometry(widthM: number, heightM: number, lengthM: number) {
  const geometry = new THREE.IcosahedronGeometry(1, 3);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i += 1) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const dent = 0.9 + 0.06 * Math.sin(x * 5.1 + z * 3.7 + y * 2.3) + 0.04 * Math.sin(x * 11 - z * 9 + y * 7);
    position.setXYZ(i, (x * dent * widthM) / 2, Math.max(-0.2, Math.min(0.86, y * dent)) * heightM, (z * dent * lengthM) / 2);
  }
  // 頂点が面ごとに分かれているので、まとめてから向きを出す（丸く見せる）。
  geometry.deleteAttribute("normal");
  geometry.deleteAttribute("uv");
  const welded = mergeVertices(geometry, 1e-3);
  welded.computeVertexNormals();
  return welded;
}

/**
 * `at(m, h, outer)` は、近づく側の端から m 内側、島の天端から h、島の中央から車道の側へ outer の点。
 * `outward` は近づく車の方を向く。
 */
export function stripedEndPost(post: StripedPost, side: Side, at: (fromEndM: number, aboveIslandM: number, outerM?: number) => THREE.Vector3, outward: THREE.Vector3): THREE.Mesh[] {
  const up = new THREE.Vector3(0, 1, 0);
  const z = outward.clone().setY(0).normalize();
  const facing = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(up, z), up, z));
  const meshes: THREE.Mesh[] = [];
  const add = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], position: THREE.Vector3) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `striped-end-post-${name}-${side}`;
    mesh.position.copy(position);
    mesh.quaternion.copy(facing);
    meshes.push(mesh);
  };
  const radius = post.diameterM / 2;
  const dark = new THREE.MeshStandardMaterial({ color: post.colours.dark, roughness: 0.65 });
  const { fromIslandEndM: end, box } = post;
  add("pole", new THREE.CylinderGeometry(radius, radius, post.heightM, 24, 1, true), new THREE.MeshStandardMaterial({ map: stripeTexture(post, side), roughness: 0.6 }), at(end, post.heightM / 2));
  add("cap", new THREE.CylinderGeometry(radius * 0.55, radius, 0.03, 24), dark, at(end, post.heightM + 0.015));
  add("box", new THREE.BoxGeometry(box.widthM, box.heightM, box.widthM), new THREE.MeshStandardMaterial({ color: box.colour, roughness: 0.55 }), at(end, post.heightM + 0.03 + box.heightM / 2));
  if (post.sign?.on === side) {
    const { sideM, centreAboveIslandM, ground } = post.sign;
    const plain = new THREE.MeshStandardMaterial({ color: ground, roughness: 0.6 });
    const face = new THREE.MeshStandardMaterial({ map: signTexture(post.sign), roughness: 0.6 });
    add("sign", new THREE.BoxGeometry(sideM, sideM, 0.03), [plain, plain, plain, plain, face, plain], at(end, centreAboveIslandM).addScaledVector(z, radius + 0.015));
  }
  if (post.rubble?.on === side) {
    const { widthM, lengthM, heightM, outwardM, beforeIslandEndM, colour } = post.rubble;
    add("rubble", rubbleGeometry(widthM, heightM, lengthM), new THREE.MeshStandardMaterial({ color: colour, roughness: 0.95 }), at(-beforeIslandEndM, -0.2, outwardM));
  }
  return meshes;
}
