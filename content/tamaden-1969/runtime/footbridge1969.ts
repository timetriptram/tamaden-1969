import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { placeLocal, type PlacementLike } from "./worldPlacement.ts";

/**
 * 玉川通りを渡る1969年の歩道橋（`data/world/tamagawa-footbridges-1969.json`）。
 *
 * 白い桁と、下へ細くなる脚が、斜めの隅でひと続きになった門形（『よみがえる玉電』44〜45頁）。
 * 桁の側面の板が手すり壁を兼ね、その上に細い手すりが載る。
 *
 * local は +X が道の南、+Z が三軒茶屋の側。高さはすべて作品の座標の標高（m）。
 */
export interface FootbridgeSide {
  /** 斜めの隅の始まり（桁の下面）と、脚の内側の角。 */
  haunchX: number;
  haunchBottomY: number;
  legTopX: [number, number];
  legFootX: [number, number];
  footY: number;
  endX: number;
  /** 階段。`towards` は下りる向き（local の +Z／−Z）。 */
  stair: { towards: 1 | -1; widthM: number; slope: number; landingM: number; footY: number };
}

export interface FootbridgeAsset {
  id: string;
  name: string;
  placement: PlacementLike;
  widthM: number;
  girder: { underY: number; topY: number; floorY: number; handrailTopY: number };
  sides: FootbridgeSide[];
  signs?: Array<{ kind: "route-shield" | "panel"; x: [number, number]; y: [number, number]; faces: 1 | -1; colorHex: number }>;
  paintColorHex: number;
}

const PLATE_M = 0.06;
const POST_PITCH_M = 1.5;
const RISER_M = 0.15;

const box = (x: [number, number], y: [number, number], z: [number, number]) =>
  new THREE.BoxGeometry(x[1] - x[0], y[1] - y[0], z[1] - z[0]).translate((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, (z[0] + z[1]) / 2);
const sorted = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);

/** 2点を結ぶ細い角材。 */
function bar(from: THREE.Vector3, to: THREE.Vector3, thicknessM: number) {
  const along = to.clone().sub(from);
  const geometry = new THREE.BoxGeometry(thicknessM, along.length(), thicknessM);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize()));
  const middle = from.clone().lerp(to, 0.5);
  return geometry.translate(middle.x, middle.y, middle.z);
}

/** 階段を横から見た形（奥行 run と高さ）の輪郭を、幅の方向へ押し出す。 */
function sideProfile(points: Array<[number, number]>, x: [number, number], towards: 1 | -1) {
  const geometry = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([run, y]) => new THREE.Vector2(run, y))), { depth: x[1] - x[0], bevelEnabled: false });
  // 形の (run, y, 押し出し) を、local の (X, y, Z) へ。向きが裏返らないよう、回転だけで合わせる。
  return towards === 1
    ? geometry.rotateY(-Math.PI / 2).translate(x[1], 0, 0)
    : geometry.rotateY(Math.PI / 2).translate(x[0], 0, 0);
}

export function createFootbridge1969(parent: THREE.Object3D, asset: FootbridgeAsset) {
  const { girder, sides } = asset;
  const half = asset.widthM / 2;
  const [north, south] = [...sides].sort((a, b) => a.endX - b.endX);
  const paint: THREE.BufferGeometry[] = [];
  const floor: THREE.BufferGeometry[] = [];
  const rail: THREE.BufferGeometry[] = [];

  // 桁と脚：正面から見た輪郭を、橋の幅だけ押し出す。上面は床。
  const outline = new THREE.Shape();
  outline.moveTo(north.endX, girder.floorY);
  outline.lineTo(north.endX, girder.underY);
  const legUnderGirder = (side: FootbridgeSide): Array<[number, number]> => [
    [side.legTopX[1], girder.underY], [side.legFootX[1], side.footY], [side.legFootX[0], side.footY],
    [side.legTopX[0], side.haunchBottomY], [side.haunchX, girder.underY],
  ];
  // legTopX・legFootX は [内, 外]。
  legUnderGirder(north).forEach(([x, y]) => outline.lineTo(x, y));
  legUnderGirder(south).reverse().forEach(([x, y]) => outline.lineTo(x, y));
  outline.lineTo(south.endX, girder.underY);
  outline.lineTo(south.endX, girder.floorY);
  outline.closePath();
  paint.push(new THREE.ExtrudeGeometry(outline, { depth: asset.widthM, bevelEnabled: false }).translate(0, 0, -half));
  floor.push(box([north.endX, south.endX], [girder.floorY, girder.floorY + 0.02], [-half + PLATE_M, half - PLATE_M]));

  const railY = [girder.handrailTopY];
  const alongDeck = (z: number, from: number, to: number) => {
    paint.push(box([from, to], [girder.floorY, girder.topY], sorted(z, z - Math.sign(z) * PLATE_M)));
    railY.forEach((y) => rail.push(box([from, to], [y - 0.05, y], sorted(z, z - Math.sign(z) * 0.05))));
    const posts = Math.max(1, Math.round((to - from) / POST_PITCH_M));
    for (let i = 0; i <= posts; i += 1) {
      const x = from + 0.025 + ((to - from - 0.05) * i) / posts;
      rail.push(box([x - 0.02, x + 0.02], [girder.topY, girder.handrailTopY - 0.05], sorted(z, z - Math.sign(z) * 0.04)));
    }
  };

  for (const side of [north, south]) {
    const outward = Math.sign(side.endX) as 1 | -1;
    const { stair } = side;
    const stairX = sorted(side.endX, side.endX - outward * stair.widthM);
    const z0 = stair.towards * half;
    // 橋の端は、階段の口を除いて手すり壁で閉じる。
    paint.push(box(sorted(side.endX, side.endX - outward * PLATE_M), [girder.floorY, girder.topY], [-half, half]));
    rail.push(box(sorted(side.endX, side.endX - outward * 0.05), [girder.handrailTopY - 0.05, girder.handrailTopY], [-half, half]));

    // 階段：下り切りまでを同じ蹴上げに割り、途中に踊り場を1つ置く。
    const rise = girder.floorY - stair.footY;
    const steps = Math.round(rise / RISER_M);
    const riser = rise / steps;
    const tread = riser / stair.slope;
    const landingAfter = Math.floor(steps / 2);
    const nosing = (step: number) => step * tread + (step > landingAfter ? stair.landingM - tread : 0);
    const top: Array<[number, number]> = [[0, girder.floorY]];
    for (let step = 1; step <= steps; step += 1) {
      const run = nosing(step);
      const previous = top[top.length - 1];
      top.push([run, previous[1]], [run, girder.floorY - step * riser]);
    }
    const length = top[top.length - 1][0];
    const bend = [nosing(landingAfter), nosing(landingAfter + 1)];
    const bendY = girder.floorY - landingAfter * riser;
    const depth = 0.32;
    const under: Array<[number, number]> = [[length, stair.footY - 0.3], [length - 0.5, stair.footY - 0.3], [bend[1], bendY - depth], [bend[0], bendY - depth], [0, girder.floorY - depth]];
    paint.push(sideProfile([...top, ...under], stairX, stair.towards).translate(0, 0, z0));
    // 両わきの手すり壁と手すり。段の角を結ぶ線に沿う。
    const line: Array<[number, number]> = [[0, girder.floorY], [bend[0], bendY], [bend[1], bendY], [length, stair.footY]];
    const parapet = girder.topY - girder.floorY;
    const handrail = girder.handrailTopY - girder.floorY;
    for (const x of [stairX[0], stairX[1] - PLATE_M]) {
      paint.push(sideProfile([...line, ...[...line].reverse().map(([run, y]): [number, number] => [run, y + parapet])], [x, x + PLATE_M], stair.towards).translate(0, 0, z0));
      line.slice(1).forEach(([run, y], i) => {
        const [r0, y0] = line[i];
        const p = (r: number, h: number) => new THREE.Vector3(x + PLATE_M / 2, h, z0 + stair.towards * r);
        rail.push(bar(p(r0, y0 + handrail - 0.025), p(run, y + handrail - 0.025), 0.05));
        const posts = Math.max(1, Math.round((run - r0) / POST_PITCH_M));
        for (let k = i === 0 ? 0 : 1; k <= posts; k += 1) {
          const t = k / posts;
          const at = r0 + (run - r0) * t;
          const h = y0 + (y - y0) * t;
          rail.push(bar(p(at, h + parapet - 0.02), p(at, h + handrail - 0.03), 0.04));
        }
      });
    }
    // 階段の口の無い側と、口のある側の残り。
    alongDeck(-z0, Math.min(0, side.endX), Math.max(0, side.endX));
    const [a, b] = sorted(0, outward === 1 ? stairX[0] : stairX[1]);
    alongDeck(z0, a, b);
  }

  const group = new THREE.Group();
  group.name = asset.id;
  group.userData = { partClass: "historical-landmark", landmarkId: asset.id, name: asset.name };
  const origin = placeLocal(asset.placement, 0, 0);
  const alongX = placeLocal(asset.placement, 1, 0);
  group.position.set(origin.x, 0, origin.z);
  group.rotation.y = Math.atan2(-(alongX.z - origin.z), alongX.x - origin.x);
  parent.add(group);

  const add = (name: string, parts: THREE.BufferGeometry[], material: THREE.Material) => {
    const flat = parts.map((part) => {
      const geometry = part.index ? part.toNonIndexed() : part;
      geometry.clearGroups();
      return geometry;
    });
    const merged = mergeGeometries(flat, false)!;
    parts.forEach((part) => part.dispose());
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = `${asset.id}-${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  const paintMaterial = new THREE.MeshStandardMaterial({ color: asset.paintColorHex, roughness: 0.62 });
  add("frame", paint, paintMaterial);
  add("floor", floor, new THREE.MeshStandardMaterial({ color: 0x4c4b48, roughness: 0.95 }));
  add("handrail", rail, paintMaterial);

  const signs = new Map<number, THREE.BufferGeometry[]>();
  asset.signs?.forEach((sign) => {
    const [x0, x1] = sign.x;
    const [y0, y1] = sign.y;
    const face = new THREE.Shape();
    if (sign.kind === "panel") {
      face.moveTo(x0, y0); face.lineTo(x1, y0); face.lineTo(x1, y1); face.lineTo(x0, y1); face.closePath();
    } else {
      // 国道番号の標識：角の丸い逆三角形。
      const middle = (x0 + x1) / 2;
      const w = x1 - x0;
      const h = y1 - y0;
      face.moveTo(x0 + w * 0.2, y1);
      face.lineTo(x1 - w * 0.2, y1);
      face.quadraticCurveTo(x1, y1, x1, y1 - h * 0.25);
      face.quadraticCurveTo(x1 - w * 0.06, y0 + h * 0.35, middle + w * 0.12, y0 + h * 0.05);
      face.quadraticCurveTo(middle, y0 - h * 0.02, middle - w * 0.12, y0 + h * 0.05);
      face.quadraticCurveTo(x0 + w * 0.06, y0 + h * 0.35, x0, y1 - h * 0.25);
      face.quadraticCurveTo(x0, y1, x0 + w * 0.2, y1);
    }
    const plate = new THREE.ExtrudeGeometry(face, { depth: 0.04, bevelEnabled: false }).translate(0, 0, sign.faces === 1 ? half + 0.02 : -half - 0.06);
    signs.set(sign.colorHex, [...(signs.get(sign.colorHex) ?? []), plate]);
  });
  for (const [colorHex, parts] of signs) add(`sign-${colorHex.toString(16)}`, parts, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.6 }));
  return group;
}
