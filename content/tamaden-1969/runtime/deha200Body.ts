// デハ200形の車体の組み立て：車体の外板・ノーズ・前面と側面の窓・扉・裾・屋根の機器・パンタグラフと、
// それらを1編成にまとめる createTrain。寸法と窓・扉の並びは deha200SideLayout.ts、形の datum は deha200Geometry.ts。
import * as THREE from "three";
import { dataUrl } from "./dataUrl.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import interiorLayout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import {
  CAB_CLEAR_VOLUME,
  CAB_QUARTER_GLASS_RECESS,
  CAB_QUARTER_GLASS_THICKNESS,
  CANONICAL_VEHICLE_VIEWS,
  D_VEH_EYE,
  FRONT_CONNECTION_BOARD,
  FRONT_DESTINATION_BOARD,
  FRONT_FITTINGS,
  FRONT_FLEET_NUMBER,
  SIDE_MARKINGS,
  FRONT_GLASS_RECESS,
  FRONT_GLASS_THICKNESS,
  NOSE_LOWER_RADIUS,
  PANTOGRAPH_CONTACT_SHOE_TOP_Y,
  BODY_CREAM_RGB,
  BODY_GREEN_RGB,
  bodyPaintTextureV,
  bodyPlanScaleAtStation,
  PANTOGRAPH_DIAMOND_HALF_LENGTH,
  SIDE_WINDOW_SASH,
  bodySideXAt,
  bodyRoofYAtX,
  cabQuarterWindowCorners,
  eggSectionPoint,
  nosePaintRegionAt,
  frontCreamLobeBands,
  FRONT_LOWER_GREEN_Y,
  frontWindowFrameOuterLoop3D,
  frontWindowSkinPointAlong,
  noseSurfaceNormalAt,
  frontWindowOffsetLoop3D,
  FRONT_WINDOW_SASH,
  FRONT_WINDOW_SIGHT_INSET,
  FRONT_WINDOW_SIGHT_CORNER_RADIUS,
  type FrontWindowEdgeOffsets,
  frontWindowGlassCorners3D,
  FRONT_WINDOW_REARWARD_RAKE_DEGREES,
  frontWindowGlassLoop3D,
  frontWindowPlaneNormal,
  BODY_MAX_HALF_WIDTH,
  PLAN_TAPER_END_STATION,
  bodyPlanHalfWidthAtStation,
  bodySurfaceStationAt,
  noseSurfaceDepthAt,
  ARTICULATION_SKIRT_LIFT,
  BODY_SECTION_BOTTOM_Y,
  END_BOGIE_CENTER_STATION,
  END_BOGIE_SKIRT_CUTOUT,
  BODY_WALL_THICKNESS,
  bodyWallThicknessAtStation,
  cabCornerBand,
  cabCornerJambStation,
  cabCornerJambThinning,
  cabLinerFairing,
  CAB_FRONT_WALL,
  FRONT_PILLAR_HALF_WIDTH,
  SIDE_DOOR_OUTLINE_BOTTOM_Y,
  SIDE_WINDOW_CENTER_Y,
  SIDE_WINDOW_CLEAR_HEIGHT,
  SIDE_DOOR_OUTLINE_TOP_Y,
  DOOR_LEAF_SLOT,
  FRONT_PAINT_SPLIT_Y,
  DOOR_LEAF_THICKNESS,
  DOORWAY_REVEAL,
} from "./deha200Geometry";
import {
  BOGIE_CENTER_OFFSET,
  CAR_BODY_LENGTH,
  CAR_CENTER_OFFSET,
  FRONT_LAMP_LOWER,
  FRONT_LAMP_UPPER,
  PANTOGRAPH_Z,
  glazingForFeature,
  doorStepOpeningForFeature,
  isDoorFeature,
  shellOpeningsForFeature,
  sideFeaturesFor,
  type SideFeature,
} from "./deha200SideLayout";
import { createBodyPaintTexture } from "./proceduralTextures";
import {
  DEHA200_MATERIAL_CONTRACT,
  type Deha200MaterialContract,
} from "./deha200Materials";
import { createDoorLeaves, createDoorStep, createDoorStepFixedGeometries, DOOR_LEAF_OUTER_OFFSET, planScaleFn, projectSideShape, type PlanScaleAlong } from "./deha200Door.ts";
import { offsetShellGeometry, openingRevealGeometries, recomputeLinerNormals, wallOffsetDirections } from "./deha200Wall.ts";
import { buildExtrudedShell, openingHalfWidthAt, openingLevels, type ExtrusionOpening } from "./extrudedShell.ts";
import { buildSectionLines } from "./stripShell.ts";
import { bellowsFrameGeometry, bodySectionContour, endSeamGeometry, GANGWAY, paintUvByHeight, planeWithHole, SIDE_NAMEPLATES, sideNameplateGeometry } from "./deha200Gangway.ts";
import { buildNoseShell, type NoseHole } from "./noseShell.ts";
import { createDeha200Interior, interiorCornerShadeGeometry, interiorLampStripShadeGeometry, createInteriorLinerTexture, gangwayPortalOutline, INTERIOR_FILL_INTENSITY, INTERIOR_LINER_CAB_U, INTERIOR_LINER_U, isCabDriverSideLiner, INTERIOR_FLOOR_TOP_Y, INTERIOR_SKY_LIGHT, interiorLampShade, interiorWindowLight, POLISHED_STAINLESS, shellHalfWidthAt, cabSideWallTarget, CAB_SIDE_WALL_TO_STATION } from "./deha200Interior.ts";
import { createLifeguard } from "./deha200Lifeguard.ts";
import { createContactShadeMaterial, ShadedQuads, topLightShade, type ShadeStops } from "./deha200Relief.ts";
import { CONNECTION_BOARD_FACE, createFrontFittings, foreheadRoofCapBands } from "./deha200FrontFittings.ts";
import { drawLettering, hasFilledGlyphs, letteringWidth, type LetteringStyle } from "./vehicleLettering.ts";
import { createRunningMaterials, createTs302Frame, createTs501Frame, createWheel, TS302_WHEEL_DISC_HOLES, TS302_WHEELBASE, TS501_WHEEL_DISC_HOLES, WHEEL_CENTER_X, WHEEL_CENTER_Y } from "./deha200Running.ts";
import { withRecipe } from "./frozenTree.ts";
import { UPPER_ROOF_COLOR, createBellowsCanvasGeometry, createBellowsMaterials, createDeha200Roof, createSecondBodyRoofVents } from "./deha200Exterior.ts";
import { buildFrontWindowSash, buildQuarterGlass, buildQuarterInnerFrame, type MeshArrays } from "./windowFrames.ts";
import type { } from "./corridorFabric.ts";
import type { } from "./worldLayers.ts";
import type { } from "./worldAssetTypes";
import { WORLD_ENVIRONMENT_INTENSITY, addMesh, threeSide } from "./sceneShared";

export const rgbHex = (rgb: readonly [number, number, number]) => (Math.round(rgb[0] * 255) << 16) | (Math.round(rgb[1] * 255) << 8) | Math.round(rgb[2] * 255);

export function createGlassMaterial(contract: Deha200MaterialContract) {
  const material = new THREE.MeshPhysicalMaterial({
    color: contract.color,
    roughness: contract.roughness,
    metalness: contract.metalness,
    transparent: false,
    opacity: contract.opacity,
    transmission: contract.transmission,
    thickness: contract.thickness,
    ior: contract.ior,
    attenuationColor: new THREE.Color(contract.color),
    attenuationDistance: 12,
    depthWrite: contract.depthWrite,
    depthTest: true,
    side: threeSide(contract.faceMode),
    clearcoat: 0.28,
    clearcoatRoughness: 0.08,
  });
  material.name = contract.id;
  return material;
}

/** 前照灯のレンズの横の刻み（Sassy 0070・保存車の写真：レンズの上半分に細い横縞）。 */
export function createHeadlampLensTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 256;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "rgba(150, 150, 140, 0.55)";
  // canvasの上がレンズの上（uv の v=1）。上の半分ほどに刻みを並べる。
  for (let row = 0; row < 14; row += 1) context.fillRect(0, 8 + row * 9, canvas.width, 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return withRecipe(texture, "headlamp-lens");
}

/** 前照灯の反射鏡の光り方：中心が明るく、縁へ暗くなる（平面のuv）。 */
export function createHeadlampGlowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 64);
  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(0.35, "#8a8a8a");
  gradient.addColorStop(1, "#141414");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return withRecipe(texture, "headlamp-glow");
}

export const FLEET_NUMBER = "204";
// Sassy 0070・0110（2026-10-23に測り直し）：縦の線の太さは字の高さの約0.2、1字の外形の幅は約0.8、
// 字と字の隙間は約0.22（額は後ろへ傾くので、写真の縦は約0.83倍に縮んで見える。横の寸法を縦で
// 割った見かけの比をその分だけ直した）。端は平らに切る。2026-10-22の値（幅1.06・隙間0なし）は、
// 写真の字の外形の幅に線の太さが含まれることを見落として、字形を横に広げすぎていた。
export const FRONT_FLEET_NUMBER_STYLE: LetteringStyle = { weight: 0.2, tracking: 0.42, widthScale: 1.0, cap: "butt", color: "#f1eee4", shadow: "rgba(16, 22, 18, 0.7)" };
// 2026-10-24：数字は作者が撮った保存車の写真4の字形を描き直した塗りの字（vehicleLettering.ts の FILLED_GLYPHS）。
// 字の間0.2。色は博物館の保存車と同じ金色（2026-10-24 作者指示「色は博物館と同じ」。作者が撮った保存車の写真4の字の色の中央値
// #ca9c66。板は光の当たらない材質なので、写真の明るさのまま）。1969年のSassy 0070・0110では明るい色に写る。
export const FRONT_FLEET_NUMBER_FILLED_STYLE: LetteringStyle = { weight: 0, tracking: 0.2, filled: true, color: "#ca9c66", shadow: "rgba(16, 22, 18, 0.7)" };
// 側面の車番と社紋：Sassy 0104・0117・0129では腰のクリーム帯に暗い色で書かれる。
export const SIDE_MARKING_STYLE: LetteringStyle = { weight: 0.16, tracking: 0.12, color: "#22392b" };

/**
 * 字の並びを透明な地に描いた材質と、その板の大きさ（字の高さ letterHeight の余白込み）。
 * panelWidth を渡すと板の幅をそれに合わせ、字は板の中央に置く（組み終えた板に別の車番を張るとき）。
 */
export function createLetteringPanel(text: string, style: LetteringStyle, letterHeight: number, panelWidth?: number) {
  const margin = 1.3;
  const width = panelWidth ?? letteringWidth(text, style) * letterHeight + letterHeight * (margin - 1);
  const height = letterHeight * margin;
  const pixelsPerMetre = 1600;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * pixelsPerMetre);
  canvas.height = Math.ceil(height * pixelsPerMetre);
  const context = canvas.getContext("2d")!;
  drawLettering(context, text, letterHeight * pixelsPerMetre, style);
  const texture = withRecipe(new THREE.CanvasTexture(canvas), "lettering", text, style, letterHeight, width);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  return { material, width, height };
}

/** 正面の車番の板。塗りの字形（博物館の写真の 204 から起こした字）が揃わない車番は、線の字で描く。 */
export function createFrontFleetNumberPanel(number: string, panelWidth?: number) {
  const style = hasFilledGlyphs(number) ? FRONT_FLEET_NUMBER_FILLED_STYLE : FRONT_FLEET_NUMBER_STYLE;
  return createLetteringPanel(number, style, FRONT_FLEET_NUMBER.letterHeight, panelWidth);
}

/** 側面の車番の板。 */
export function createSideFleetNumberPanel(number: string, panelWidth?: number) {
  return createLetteringPanel(number, SIDE_MARKING_STYLE, SIDE_MARKINGS.letterHeight, panelWidth);
}

/**
 * 組み終えた編成（自列車の複製）の車番を number に張り替える。車番の板の材質には
 * userData.fleetNumberPanel（正面か側面か・板の幅）が付いていて、まとめた後の形にも残る。
 * 形は複製元と共有したまま、材質だけをこの編成の物に替える。
 */
export function relabelFleetNumber(root: THREE.Object3D, number: string) {
  const replaced = new Map<THREE.Material, THREE.Material>();
  let count = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    const original = mesh.material as THREE.Material;
    const panel = original.userData.fleetNumberPanel as { kind: "front" | "side"; width: number } | undefined;
    if (!panel) return;
    let material = replaced.get(original);
    if (!material) {
      material = (panel.kind === "front" ? createFrontFleetNumberPanel(number, panel.width) : createSideFleetNumberPanel(number, panel.width)).material;
      material.userData.fleetNumberPanel = { ...panel, number };
      replaced.set(original, material);
    }
    mesh.material = material;
    count += 1;
  });
  return count;
}

/**
 * 主行先板。白地に黒い太いゴシック、黒い縁、起点と終点の間に黒い両矢印（Sassy 0129）。
 * 起点は字間を広く、終点は板の右半分へ詰める（Sassy 0070・0129の割り付け）。
 */
/** 作者の写真から作った主行先板（白地に黒い太いゴシック、渋谷⇔二子玉川園）。 */
export const DESTINATION_BOARD_PHOTO_URL = "/tamaden-1969/vehicle/deha200-destination-shibuya-futakotamagawaen.png";

/**
 * 写真から作った板の材質。板は外の光を受けるので陰影を付ける（自前で描いた板は光らない材質だった）。
 * 読み込むまでは fallback の絵を張り、読めなければそのまま。
 */
export function createPhotoBoardMaterial(url: string, fallback: THREE.MeshBasicMaterial) {
  const material = new THREE.MeshStandardMaterial({ map: fallback.map, roughness: 0.6, metalness: 0, side: THREE.DoubleSide });
  new THREE.TextureLoader().load(dataUrl(url), (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    material.map = texture;
    material.needsUpdate = true;
  });
  return material;
}

export const createDestinationPanelMaterial = () =>
  withRecipe(createPhotoBoardMaterial(DESTINATION_BOARD_PHOTO_URL, createDestinationBoardMaterial("渋谷", "二子玉川園")), "destination-panel");

export function createDestinationBoardMaterial(origin: string, terminus: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = Math.round(1024 * (FRONT_DESTINATION_BOARD.height / FRONT_DESTINATION_BOARD.width));
  const context = canvas.getContext("2d")!;
  const { width, height } = canvas;
  context.fillStyle = "#f2f0e8";
  context.fillRect(0, 0, width, height);
  context.strokeStyle = "#171a18";
  context.lineWidth = height * 0.09;
  context.strokeRect(context.lineWidth / 2, context.lineWidth / 2, width - context.lineWidth, height - context.lineWidth);
  context.fillStyle = "#171a18";
  const font = (size: number) => `800 ${size}px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif`;
  const glyph = height * 0.62;
  context.font = font(glyph);
  context.textBaseline = "middle";
  context.textAlign = "center";
  // 起点：板の左0.06〜0.32に字を均等に置く。
  [...origin].forEach((ch, index, all) => context.fillText(ch, width * (0.1 + (0.18 * index) / Math.max(1, all.length - 1)), height * 0.53));
  // 両矢印：板の0.37〜0.5。
  const arrowLeft = width * 0.365;
  const arrowRight = width * 0.5;
  const mid = height * 0.52;
  const shaft = height * 0.11;
  const head = height * 0.21;
  const headLength = (arrowRight - arrowLeft) * 0.28;
  context.beginPath();
  context.moveTo(arrowLeft, mid);
  context.lineTo(arrowLeft + headLength, mid - head);
  context.lineTo(arrowLeft + headLength, mid - shaft);
  context.lineTo(arrowRight - headLength, mid - shaft);
  context.lineTo(arrowRight - headLength, mid - head);
  context.lineTo(arrowRight, mid);
  context.lineTo(arrowRight - headLength, mid + head);
  context.lineTo(arrowRight - headLength, mid + shaft);
  context.lineTo(arrowLeft + headLength, mid + shaft);
  context.lineTo(arrowLeft + headLength, mid + head);
  context.closePath();
  context.fill();
  // 終点：板の0.53〜0.95へ字を並べ、収まらなければ横を詰める。
  const span = width * 0.42;
  const natural = context.measureText(terminus).width;
  context.save();
  context.translate(width * 0.74, height * 0.53);
  context.scale(Math.min(1, span / natural), 1);
  context.fillText(terminus, 0, 0);
  context.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
}

/**
 * 側面の外板に貼る字の板（車体local、zの中心が原点）。外板の高さごとの半幅に沿わせ、
 * 外から見て字が左から右へ読める向きにuを付ける。
 */
export function createSideDecalGeometry(side: -1 | 1, width: number, height: number, centerY: number, surfaceOffset: number) {
  const columns = 8;
  const rows = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    const v = row / rows;
    const y = centerY - height / 2 + height * v;
    const x = side * (bodySideXAt(y) + surfaceOffset);
    for (let column = 0; column <= columns; column += 1) {
      const u = column / columns;
      // +x 側から見ると右は −z、−x 側から見ると右は +z。
      const z = side > 0 ? width / 2 - width * u : -width / 2 + width * u;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }
  const stride = columns + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * stride + column;
      indices.push(a, a + 1, a + stride + 1, a, a + stride + 1, a + stride);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createVehiclePanelMaterial(
  label: string,
  background: string,
  foreground: string,
  border = "transparent",
  face: "serif" | "gothic" = "serif",
  aspect = 144 / 512,
  { fill = 0.52, weight = 800 }: { fill?: number; weight?: number } = {},
) {
  const canvas = document.createElement("canvas");
  const appliedNumerals = background === "transparent";
  canvas.width = appliedNumerals ? 256 : 512;
  canvas.height = Math.round(canvas.width * aspect);
  const context = canvas.getContext("2d")!;
  if (!appliedNumerals) {
    context.fillStyle = background;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  if (border !== "transparent") {
    context.strokeStyle = border;
    context.lineWidth = face === "gothic" ? 8 : 12;
    context.strokeRect(context.lineWidth / 2, context.lineWidth / 2, canvas.width - context.lineWidth, canvas.height - context.lineWidth);
  }
  context.fillStyle = foreground;
  // 板の高さの約半分の字から始め、収まるまで小さくする（Sassy 0070の連結板は字が高さの半分強）。
  let fontSize = appliedNumerals ? 104 : Math.round(canvas.height * fill);
  do {
    context.font = face === "gothic"
      ? `${weight} ${fontSize}px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif`
      : `700 ${fontSize}px serif`;
    fontSize -= 2;
  } while (context.measureText(label).width > canvas.width - (face === "gothic" ? 24 : 42) && fontSize > 28);
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, canvas.width / 2, canvas.height / 2 + 2);
  const texture = withRecipe(new THREE.CanvasTexture(canvas), "vehicle-panel", label, background, foreground, border, face, aspect, { fill, weight });
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide });
}

export function addRodBetween(parent: THREE.Object3D, start: THREE.Vector3, end: THREE.Vector3, radius: number, material: THREE.Material) {
  const delta = end.clone().sub(start);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 10), material);
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

export function createPantograph(parent: THREE.Object3D, z: number, dark: THREE.Material, silver: THREE.Material) {
  const ceramic = new THREE.MeshStandardMaterial({ color: 0xd8d0b7, roughness: 0.68 });
  [-0.48, 0.48].forEach((x) => [-0.68, 0.68].forEach((dz) => {
    const roofY = bodyRoofYAtX(x);
    addMesh(parent, new THREE.CylinderGeometry(0.095, 0.115, 0.2, 16), ceramic, [x, roofY + 0.11, z + dz]);
    addRodBetween(parent, new THREE.Vector3(x, roofY + 0.22, z + dz), new THREE.Vector3(0, bodyRoofYAtX(0) + 0.3, z + dz), 0.025, dark);
  }));
  const bottomY = bodyRoofYAtX(0) + 0.31;
  // PT52は1969年の側面写真では低く幅広く見える。旧値は車体に対して
  // 菱形が立ちすぎ、デハ200形より近代的な路面電車の印象を強めていた。
  // The solid PT52 outline, not the higher dashed motion envelope, is modeled.
  // Against the 3045 mm roof datum its contact-shoe top is about 4.79 m. The
  // broad 2.44 m diamond and offset lower pivots follow the side elevation.
  // 舟体（銀）の上端が図面の太い実線の舟上端。取付offsetと厚みは図面に寸法が
  // ないruntime側の造形なので、Master datumから菱形頂点を逆算する。旧実装は
  // topYを直書きして舟上端が4772.5 mmになっており、datumから17.5 mm低かった。
  const shoeCentreOffset = 0.035;
  const shoeThickness = 0.045;
  const topY = PANTOGRAPH_CONTACT_SHOE_TOP_Y - shoeCentreOffset - shoeThickness / 2;
  const shoulderY = 3.97;
  const diamondHalf = PANTOGRAPH_DIAMOND_HALF_LENGTH;
  [-0.23, 0.23].forEach((x) => {
    const bottomLeft = new THREE.Vector3(x, bottomY, z - 0.52);
    const bottomRight = new THREE.Vector3(x, bottomY, z + 0.52);
    const left = new THREE.Vector3(x, shoulderY, z - diamondHalf);
    const top = new THREE.Vector3(x, topY, z);
    const right = new THREE.Vector3(x, shoulderY, z + diamondHalf);
    [[bottomLeft, left], [left, top], [top, right], [right, bottomRight]].forEach(([start, end]) => {
      addRodBetween(parent, start, end, 0.027, dark);
    });
    addRodBetween(parent, bottomLeft, bottomRight, 0.024, dark);
  });
  addRodBetween(parent, new THREE.Vector3(-0.23, bottomY, z - 0.52), new THREE.Vector3(0.23, bottomY, z - 0.52), 0.024, dark);
  addRodBetween(parent, new THREE.Vector3(-0.23, bottomY, z + 0.52), new THREE.Vector3(0.23, bottomY, z + 0.52), 0.024, dark);
  addRodBetween(parent, new THREE.Vector3(-0.27, shoulderY, z - diamondHalf), new THREE.Vector3(0.27, shoulderY, z - diamondHalf), 0.018, dark);
  addRodBetween(parent, new THREE.Vector3(-0.27, shoulderY, z + diamondHalf), new THREE.Vector3(0.27, shoulderY, z + diamondHalf), 0.018, dark);
  addMesh(parent, new RoundedBoxGeometry(1.72, shoeThickness, 0.09, 3, 0.018), silver, [0, topY + shoeCentreOffset, z]);
  addMesh(parent, new RoundedBoxGeometry(1.48, 0.03, 0.07, 3, 0.012), dark, [0, topY + 0.075, z]);
}

export function equipmentRoofYAtX(x: number) {
  // The resistor rack spans the crown and roof shoulder, not the window belt.
  // Clamp the support datum before the egg section turns down the body side.
  return Math.max(2.88, bodyRoofYAtX(x));
}

export function createRoofEquipment(parent: THREE.Object3D, dark: THREE.Material, silver: THREE.Material) {
  const roofElectrical = new THREE.MeshStandardMaterial({ color: 0x707770, roughness: 0.78, metalness: 0.28 });
  // 抵抗器は第2車体の下屋根と上屋根の間にあり外からは見えない（Wikipedia、1969年の
  // 写真）。外に見える上屋根・ルーバーは deha200Exterior.ts が作る。
  // 第二車体の上屋根の薄型通風器6個。検査図面の3か所それぞれに左右1個ずつ
  // （形式図の屋根平面の長円、Wikipediaの6か所）。1つのgeometryにまとめてある。
  addMesh(parent, createSecondBodyRoofVents(), roofElectrical, [0, 0, CAR_CENTER_OFFSET], [0, 0, 0], "roof-ventilators-second-body");
  const conduitY = equipmentRoofYAtX(-0.72) + 0.045;
  // The electrical conduit crosses the articulation visually, but it cannot
  // remain one rigid 18.8 m member when the two bodies yaw independently.
  addRodBetween(parent, new THREE.Vector3(-0.72, conduitY, -9.42), new THREE.Vector3(-0.72, conduitY, -0.32), 0.018, dark);
  addRodBetween(parent, new THREE.Vector3(-0.72, conduitY, 0.32), new THREE.Vector3(-0.72, conduitY, 9.42), 0.018, dark);
  createPantograph(parent, PANTOGRAPH_Z, dark, silver);
}

/** 車体localのz（車体中心=0）から、その車体のD-VEH-ENDまでの距離。 */
export function stationFromCarEnd(localZ: number, facing: -1 | 1) {
  return Math.abs(localZ - facing * (CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS));
}

/**
 * 平面図の絞り。車端側では車体が狭く、後方へ全幅まで直線的に広がる。
 * 横断面そのものは変えず、その高さでの半幅へこのscaleを掛ける。
 */
// 側面の部品の平面図の絞り（PlanScaleAlong）は deha200Door.ts にある。
export { planScaleFn, type PlanScaleAlong };

/** 車体localのzの点での、外板そのものの絞り（外板の半幅 ÷ 断面の半幅）。 */
export function shellScaleAtCarLocalZ(localZ: number, facing: -1 | 1, y: number) {
  const side = bodySideXAt(y);
  return side > 1e-6 ? shellHalfWidthAt(stationFromCarEnd(localZ, facing), y) / side : 1;
}

export function planScaleAtCarLocalZ(localZ: number, facing: -1 | 1) {
  return bodyPlanScaleAtStation(stationFromCarEnd(localZ, facing));
}

/** 三角形を1枚足す。DoubleSideで描く面の巻きは問わない。 */
export function pushTriangle(positions: number[], uvs: number[], points: ReadonlyArray<readonly [number, number, number]>) {
  points.forEach(([x, y, z]) => {
    positions.push(x, y, z);
    uvs.push(z / CAR_BODY_LENGTH + 0.5, bodyPaintTextureV(y));
  });
}

export function nonIndexedGeometry(positions: number[], uvs: number[]) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** station での外板の断面のうち、高さ y 以下の部分（床下の輪郭）。 */
export function sectionBelow(y: number, station: number) {
  const steps = 16;
  const right: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const h = y - ((y - BODY_SECTION_BOTTOM_Y) * i) / steps;
    right.push([Math.max(0, shellHalfWidthAt(station, h) - 0.003), h]);
  }
  return [...right, ...[...right].reverse().map(([x, h]) => [-x, h] as [number, number])];
}

/**
 * 裾の切り欠きの奥を閉じる暗い面（車体local）。切り欠きから卵形断面の床下の
 * 空洞が覗かないよう、切り欠きの上に天井（床板のすぐ下）を、前後の端に断面の
 * 下側を塞ぐ壁を置く。左右の切り欠きの間は実車と同じく抜けている（Sassy 0118）。
 */
export function createSkirtWellGeometry(tipZ: number, facing: -1 | 1, length = CAR_BODY_LENGTH) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const zAt = (station: number) => tipZ - facing * station;
  const endStation = length + NOSE_LOWER_RADIUS;
  // 端台車は床板（deha200Interior、0.53〜0.67 m）のすぐ下、連接側は切り上げた裾の高さ。
  const wells = [
    { from: END_BOGIE_CENTER_STATION - END_BOGIE_SKIRT_CUTOUT.halfLength, to: END_BOGIE_CENTER_STATION + END_BOGIE_SKIRT_CUTOUT.halfLength, ceilingY: 0.525, walls: [true, true] },
    { from: endStation - ARTICULATION_SKIRT_LIFT.length, to: endStation, ceilingY: ARTICULATION_SKIRT_LIFT.bottomY, walls: [true, false] },
  ];
  wells.forEach(({ from, to, ceilingY, walls }) => {
    const samples = Math.max(2, Math.ceil((to - from) / 0.1));
    for (let i = 0; i < samples; i += 1) {
      const s0 = from + ((to - from) * i) / samples;
      const s1 = from + ((to - from) * (i + 1)) / samples;
      const x0 = shellHalfWidthAt(s0, ceilingY) - 0.005;
      const x1 = shellHalfWidthAt(s1, ceilingY) - 0.005;
      const a = [-x0, ceilingY, zAt(s0)] as const;
      const b = [x0, ceilingY, zAt(s0)] as const;
      const c = [x1, ceilingY, zAt(s1)] as const;
      const d = [-x1, ceilingY, zAt(s1)] as const;
      pushTriangle(positions, uvs, [a, b, c, a, c, d]);
    }
    [from, to].forEach((station, index) => {
      if (!walls[index]) return;
      const polygon = sectionBelow(ceilingY, station);
      const faces = THREE.ShapeUtils.triangulateShape(polygon.map(([x, y]) => new THREE.Vector2(x, y)), []);
      faces.forEach((face) => pushTriangle(positions, uvs, face.map((k) => [polygon[k][0], polygon[k][1], zAt(station)] as const)));
    });
  });
  return nonIndexedGeometry(positions, uvs);
}

/**
 * 裾の切り欠き（車体localのz）。端台車の前後と、連接側の車端の切り上げ。
 * 断面を左右とも床下まで切る。連接側は車端の先まで伸ばした開口の、車体の中の
 * 部分だけが効く（面を張る区間が車端で終わる）。
 */
export function skirtCutoutsFor(tipZ: number, facing: -1 | 1, length = CAR_BODY_LENGTH): ExtrusionOpening[] {
  const zAt = (station: number) => tipZ - facing * station;
  const bottom = BODY_SECTION_BOTTOM_Y - 0.05;
  return [
    { side: 1, z: zAt(END_BOGIE_CENTER_STATION), halfWidth: END_BOGIE_SKIRT_CUTOUT.halfLength, bottom, top: END_BOGIE_SKIRT_CUTOUT.topY, topRadius: END_BOGIE_SKIRT_CUTOUT.topRadius, throughSection: true },
    { side: 1, z: zAt(length + NOSE_LOWER_RADIUS), halfWidth: ARTICULATION_SKIRT_LIFT.length, bottom, top: ARTICULATION_SKIRT_LIFT.bottomY, topRadius: 0.03, throughSection: true },
  ];
}

// 外板は1つの面の式（bodySurfaceStationAt）を、断面の線 × 輪の位置 λ で
// 刻んで張る。先頭部（車端から絞り終端3,540 mmまで）は noseShell、その後ろの平坦
// 区間は extrudedShell が受け持ち、どちらも同じ線の列（stripShell）を使うので
// 継ぎ目で点が一致する。
//
// 開口は「格子のマスの中心が開口内なら捨てる」のをやめ、帯ごとの区間
// として輪郭そのもので切る。縁の点は開口の輪郭の上に乗り、前面窓の枠と運転台脇窓の
// ガラスはその縁の点から作る（windowFrames）。外板・枠・ガラスが同じ輪郭を共有する
// ので、継ぎ目に隙間や突出が構成上できない。
/**
 * 外板の刻み。`full` が描画用。`shadow` は影マップ用の簡略形：
 * 影マップの1 texelは約37 mm（4096²で150 m四方）なので、周方向46 mmの
 * 192分割は影には写らない。窓は同じ輪郭で開けたままにする——窓から
 * 差し込む光の形は影に出るので。
 */
export const BODY_SHELL_DETAIL = {
  full: { radialSegments: 192, noseRingCount: 96, noseFaceRingCount: 8 },
  shadow: { radialSegments: 48, noseRingCount: 24, noseFaceRingCount: 4 },
} as const;

/**
 * squareDoorwayTop：戸口の上の角を直角にした穴で作る。内張りの元にだけ使う（車内側の戸口は四角。
 * 外板の戸口の角は丸いまま。doorwayInnerOpening）。
 */
export function createEggBodyGeometry(length: number, carIndex: number, detail: keyof typeof BODY_SHELL_DETAIL = "full", squareDoorwayTop = false) {
  const { radialSegments, noseRingCount, noseFaceRingCount } = BODY_SHELL_DETAIL[detail];
  const facing = (carIndex === 0 ? -1 : 1) as -1 | 1;
  // 外板は「λ(=中心線からの横方向割合)で切った輪」1系統の面で、
  // λ=1（絞り終端3540 mm）で平坦区間へ平面のまま継ぐ。
  const tipZ = facing * (length / 2 + NOSE_LOWER_RADIUS);
  const joinStation = PLAN_TAPER_END_STATION;
  const rearStation = length + NOSE_LOWER_RADIUS;

  // 輪の位置 λ。従来の格子と同じ列：車端の前面（半幅229.5 mmまで）を
  // λ 0->tipLateral で閉じ、そこから絞り終端まで station で刻む（先端側を
  // 密にする指数1.3）。開口の無いところの面は従来と同じになる。
  const tipLateral = bodyPlanHalfWidthAtStation(0) / BODY_MAX_HALF_WIDTH;
  const lambdas: number[] = [];
  for (let j = 0; j <= noseFaceRingCount; j += 1) lambdas.push((tipLateral * j) / noseFaceRingCount);
  for (let j = 1; j <= noseRingCount; j += 1) {
    const station = joinStation * (j / noseRingCount) ** 1.3;
    lambdas.push(bodyPlanHalfWidthAtStation(station) / BODY_MAX_HALF_WIDTH);
  }
  lambdas[lambdas.length - 1] = 1;

  const section = Array.from({ length: radialSegments + 1 }, (_, ir) => eggSectionPoint((ir / radialSegments) * Math.PI * 2));
  // 開口。正本は1つずつ：
  //   - 客窓・扉：sideFeaturesFor / shellOpeningsForFeature（側面の z と高さ。扉は戸口の全体）
  //   - 前面窓：frontWindowFrameOuterLoop3D の正面投影（外板の開口、角の丸い輪郭）
  //   - 運転台脇窓：cabQuarterWindowCorners（車端からの inset と高さ）
  const creamBands = frontCreamLobeBands();
  const roofCapBands = foreheadRoofCapBands();
  const sideOpenings = ([-1, 1] as const).flatMap((side) => sideFeaturesFor(carIndex, side)
    .flatMap((feature) => shellOpeningsForFeature(feature, detail).map((opening) => (squareDoorwayTop && isDoorFeature(feature) ? { ...opening, topRadius: Math.min(opening.topRadius, interiorLayout.doorwayInnerOpening.cornerRadiusM) } : opening)))
    .map((cutout) => ({
      side,
      z: cutout.z,
      halfWidth: cutout.width / 2,
      bottom: cutout.centerY - cutout.height / 2,
      top: cutout.centerY + cutout.height / 2,
      topRadius: cutout.topRadius,
      bottomRadius: cutout.bottomRadius,
    })));
  const skirtCutouts = skirtCutoutsFor(tipZ, facing, length);
  const frontPolygons = ([-1, 1] as const).map((side) => ({
    side,
    polygon: frontWindowFrameOuterLoop3D(side).map(({ x, y }) => ({ x, y })),
  }));
  const quarter = cabQuarterWindowCorners();
  const quarterBottom = Math.min(...quarter.map((corner) => corner.y));
  const quarterTop = Math.max(...quarter.map((corner) => corner.y));
  // 前縁（後退する辺）と後縁（鉛直な辺）。前縁は下の前隅から頂点へ。
  const [frontFoot, apex, rearFoot] = quarter;
  const quarterStationRangeAt = (y: number) => {
    if (y < quarterBottom - 1e-9 || y > quarterTop + 1e-9) return null;
    const t = (y - frontFoot.y) / (apex.y - frontFoot.y);
    return [frontFoot.inset + (apex.inset - frontFoot.inset) * t, rearFoot.inset] as const;
  };
  // 線を足す高さは左右で揃える。中心線（λ=0）で左右の線が同じ点に集まるので、
  // 片側だけに線があるとそこが継ぎ目になる。平坦区間も同じ値を使う。
  const levels = [
    ...sideOpenings.flatMap((opening) => openingLevels(opening)),
    ...skirtCutouts.flatMap((cutout) => openingLevels(cutout)),
    ...frontPolygons.flatMap(({ polygon }) => polygon.map((point) => point.y)),
    quarterBottom,
    quarterTop,
    // クリームのローブの輪郭の点の高さ（塗り分けの縁が輪郭の上に載るように）。
    ...(detail === "full" ? creamBands.levels : []),
    // 額の屋根の色の下の縁（一点鎖線）の折れ点の高さ。
    ...(detail === "full" ? roofCapBands.levels : []),
  ];
  const levelsBySide = new Map<number, number[]>([[-1, levels], [1, levels]]);
  const stationOfZ = (z: number) => facing * (tipZ - z);
  const holes: NoseHole[] = [
    ...frontPolygons.map(({ side, polygon }) => ({ kind: "front" as const, side, polygon })),
    ...([-1, 1] as const).map((side) => ({ kind: "station" as const, side, bottom: quarterBottom, top: quarterTop, stationRangeAt: quarterStationRangeAt })),
    // 先頭部（station < 3540 mm）に掛かる客窓・扉。平坦区間の側は buildExtrudedShell が切る。
    ...sideOpenings.map((opening) => ({
      kind: "station" as const,
      side: opening.side,
      bottom: opening.bottom,
      top: opening.top,
      stationRangeAt: (y: number) => {
        const half = openingHalfWidthAt(opening, y);
        if (half === null) return null;
        const range = [stationOfZ(opening.z - half), stationOfZ(opening.z + half)].sort((p, q) => p - q);
        return range[0] >= joinStation ? null : [range[0], range[1]] as const;
      },
    })).filter((hole) => hole.stationRangeAt((hole.bottom + hole.top) / 2) !== null),
    // 裾の切り欠きのうち先頭部に掛かる部分（端台車の前半）。
    ...skirtCutouts.map((cutout) => ({
      kind: "station" as const,
      side: 1 as const,
      bothSides: true,
      bottom: cutout.bottom,
      top: cutout.top,
      stationRangeAt: (y: number) => {
        const half = openingHalfWidthAt(cutout, y);
        if (half === null) return null;
        const range = [stationOfZ(cutout.z - half), stationOfZ(cutout.z + half)].sort((p, q) => p - q);
        return range[0] >= joinStation ? null : [range[0], range[1]] as const;
      },
    })).filter((hole) => hole.stationRangeAt((hole.bottom + hole.top) / 2) !== null),
  ];
  const uvAt = (_x: number, y: number, z: number) => [z / length + 0.5, bodyPaintTextureV(y)] as const;
  // 前頭部の塗り分けは、正面投影の (x, y) で決まる（nosePaintRegionAt）：左右のクリームのローブと、
  // その間に残る緑のU字（中央で下へ伸びる緑）——前面の塗り分けの要（REF-VEH-MASTER-001・写真）。
  // 塗りのテクスチャは高さだけの縞なので、高さから v を取ると、ローブの間までクリームになってU字が
  // 消える（2026-10-09 作者指摘で発見）。そこで、外板の網目をローブの輪郭で分け（noseShell の
  // paintRegions）、ローブの中の頂点はクリームの行、外の頂点は緑の行を指す。三角形の中で v は変わらない
  // ので、行をまたいで補間された細い線は出ない。同じ面・同じ材質のまま、色だけが輪郭で変わる。
  // 2026-12-19 まで、クリームは外板から 6 mm 浮かせた別の面（膜）で重ねていた。塗り分けは色の話で、
  // 面を別に持つ理由が無く、膜は戸口を覆い、外板へ沈んで緑の線を出した（作者指摘）。
  const greenV = bodyPaintTextureV(FRONT_LOWER_GREEN_Y - 0.05);
  const creamV = bodyPaintTextureV((creamBands.bands[0].bottom + creamBands.bands[0].top) / 2);
  const noseUvAt = (_x: number, _y: number, z: number) => [z / length + 0.5, greenV] as const;
  const noseCreamUvAt = (_x: number, _y: number, z: number) => [z / length + 0.5, creamV] as const;
  const nose = buildNoseShell({
    section,
    levelsBySide,
    facing,
    tipZ,
    lambdas,
    stationAt: bodySurfaceStationAt,
    holes,
    uvAt: noseUvAt,
    // 額の屋根の色は材質が違う（つやの無い屋根の色）ので、同じ面の三角形を別の組に分けて返させる。
    paintRegions: detail === "full" ? ([-1, 1] as const).flatMap((side) => [...creamBands.bands, ...roofCapBands.bands].map((band) => ({ side, ...band }))) : [],
    paintUvAt: noseCreamUvAt,
  });

  // 先頭部の法線は、開口の無い従来の格子の頂点法線を補間したもの（noseShell）。
  const normals = [...nose.normals];
  // 継ぎ目（λ=1、平面 station 3,540 mm）の法線は平坦区間の側と揃える。
  nose.joinVertices.forEach(({ vertex, line }) => {
    normals[vertex * 3] = nose.lines[line].nx;
    normals[vertex * 3 + 1] = nose.lines[line].ny;
    normals[vertex * 3 + 2] = 0;
  });

  const positions = [...nose.positions];
  const uvs = [...nose.uvs];
  const indices = [...nose.indices];
  const joinZ = tipZ - facing * joinStation;
  // 連接側の車端は半径 endRollRadiusM で内側へ回り込む（作者が撮った保存車の写真5、下の丸み）。平坦区間はその手前まで。
  const endRoll = GANGWAY.endRollRadiusM;
  const endZ = tipZ - facing * (rearStation - endRoll);
  const flat = buildExtrudedShell({
    section,
    z0: Math.min(joinZ, endZ),
    z1: Math.max(joinZ, endZ),
    openings: [...sideOpenings, ...skirtCutouts],
    onSideWall: (x, y) => Math.abs(x) > bodySideXAt(y) * 0.78,
    uvAt,
    levelsBySide,
  });
  const flatBase = positions.length / 3;
  positions.push(...flat.positions);
  normals.push(...flat.normals);
  uvs.push(...flat.uvs);
  flat.indices.forEach((index) => indices.push(flatBase + index));

  // 車端の丸み（2026-10-28 作者指摘「連結面の稜線やオフセットが変」）。旧来は外板が車端で筒のまま
  // 切れていて、幌との隙間から車内が見えた。断面の線ごとに四分円で妻板の面まで回り込み、内側の縁
  // から妻板（外側の面は幌枠、createTrain）が通路の開口まで閉じる。裾の持ち上げ（連接側の端の
  // 0.44 m、ARTICULATION_SKIRT_LIFT）より下は外板が無いので丸みも付けない。
  const rollLines = buildSectionLines(section, levelsBySide);
  const outward = -facing;
  const rollSteps = 6;
  const rollBase = positions.length / 3;
  rollLines.forEach((line) => {
    for (let step = 0; step <= rollSteps; step += 1) {
      const phi = (step / rollSteps) * (Math.PI / 2);
      const pull = endRoll * (1 - Math.cos(phi));
      const x = line.x - line.nx * pull;
      const y = line.y - line.ny * pull;
      const z = endZ + outward * endRoll * Math.sin(phi);
      positions.push(x, y, z);
      normals.push(line.nx * Math.cos(phi), line.ny * Math.cos(phi), outward * Math.sin(phi));
      uvs.push(...uvAt(x, y, z));
    }
  });
  const rollVertex = (line: number, step: number) => rollBase + line * (rollSteps + 1) + step;
  const rollPoint = (vertex: number) => new THREE.Vector3(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]);
  for (let line = 0; line < rollLines.length; line += 1) {
    const nextLine = (line + 1) % rollLines.length;
    if ((rollLines[line].y + rollLines[nextLine].y) / 2 <= ARTICULATION_SKIRT_LIFT.bottomY + 1e-6) continue;
    for (let step = 0; step < rollSteps; step += 1) {
      const a = rollVertex(line, step);
      const b = rollVertex(line, step + 1);
      const c = rollVertex(nextLine, step);
      const d = rollVertex(nextLine, step + 1);
      // 面の向きを頂点の法線（外向き）に合わせる。
      const face = new THREE.Vector3().crossVectors(rollPoint(c).sub(rollPoint(a)), rollPoint(b).sub(rollPoint(a)));
      const outwardNormal = new THREE.Vector3(normals[a * 3], normals[a * 3 + 1], normals[a * 3 + 2]);
      if (face.dot(outwardNormal) >= 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  // 内張り（同じgeometryの裏面）の塗り分け用のuv（channel 1）。uv（channel 0）は前頭部で地の緑の
  // 高さに固定してあり、内張りの腰板の灰と上のアイボリーが前頭部の区間（車端から3.54 m）で
  // 全部灰になっていた（2026-10-25）。こちらは全頂点で高さのとおり。
  const linerUvs = new Float32Array((positions.length / 3) * 2);
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    // u は塗り分けの絵の列（運転台の運転士の側だけ、上まで灰の列）。運転士は第1車体で −x、第2車体で ＋x。
    const linerStation = (carIndex === 0 ? 1 : -1) * (positions[vertex * 3 + 2] - (carIndex === 0 ? -1 : 1) * (length / 2 + NOSE_LOWER_RADIUS));
    linerUvs[vertex * 2] = isCabDriverSideLiner(linerStation, (carIndex === 0 ? -1 : 1) * positions[vertex * 3]) ? INTERIOR_LINER_CAB_U : INTERIOR_LINER_U;
    linerUvs[vertex * 2 + 1] = bodyPaintTextureV(positions[vertex * 3 + 1]);
  }
  geometry.setAttribute("uv1", new THREE.BufferAttribute(linerUvs, 2));
  // 額の屋根の色の三角形は、列の最後に置く。外板の全体はこの geometry（内張りと小口はここから作る）。
  // 描くときは、手前の分を車体の塗りの mesh、最後の分を屋根の材質の mesh に分ける（createTrain）。
  geometry.setIndex([...indices, ...nose.detachedIndices]);
  geometry.userData.foreheadRoofCapRange = { start: indices.length, count: nose.detachedIndices.length };
  // 枠とガラスは開口の縁の点から作る（同じ座標を共有するので継ぎ目に隙間ができない）。
  const loopPoints = (loop: number[]) => loop.map((vertex) => ({
    x: nose.positions[vertex * 3],
    y: nose.positions[vertex * 3 + 1],
    z: nose.positions[vertex * 3 + 2],
  }));
  geometry.userData.frontWindowLoops = Object.fromEntries(frontPolygons.map(({ side }, index) => [side, loopPoints(nose.holeLoops[index])]));
  geometry.userData.quarterWindowLoops = Object.fromEntries(([-1, 1] as const).map((side, index) => [side, loopPoints(nose.holeLoops[frontPolygons.length + index])]));
  // userData に関数を入れない。この関数の中で作った関数は、組み立ての途中の配列（1両で数十 MB）を全部つかんだまま残る。
  return geometry;
}

export function meshArraysGeometry({ positions, indices }: MeshArrays) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createFlatFrontPanelGeometry(
  direction: -1 | 1,
  centerX: number,
  centerY: number,
  width: number,
  height: number,
  surfaceOffset = 0.004,
) {
  // 板は外板の曲面に沿わせる。中心の深さで平らに置くと、前頭部は横へ行くほど
  // 後ろへ下がるので、中心から離れた板（連結板）は内側の端が外板に埋まって
  // 隠れていた（2026-10-09 作者指摘）。格子の各点を外板から一定の距離に置く。
  const columns = 10;
  const rows = 3;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const u = column / columns;
      const v = row / rows;
      const x = centerX - width / 2 + width * u;
      const y = centerY - height / 2 + height * v;
      positions.push(x, y, direction * (noseSurfaceDepthAt(x, y) + surfaceOffset));
      uvs.push(direction > 0 ? u : 1 - u, v);
    }
  }
  const stride = columns + 1;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * stride + column;
      const b = a + 1;
      const c = a + stride + 1;
      const d = a + stride;
      if (direction > 0) indices.push(a, b, c, a, c, d);
      else indices.push(a, c, b, a, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** 前面窓のガラス（角の丸い輪郭の板、厚さ FRONT_GLASS_THICKNESS）。 */
export function createFrontPaneGeometry(direction: -1 | 1, side: -1 | 1, surfaceOffset = 0) {
  const loop = frontWindowGlassLoop3D(side);
  const normal = frontWindowPlaneNormal(side);
  const outward = new THREE.Vector3(normal.x, normal.y, direction * normal.z);
  const count = loop.length;
  const centre = loop.reduce((sum, p) => ({ x: sum.x + p.x / count, y: sum.y + p.y / count, z: sum.z + p.z / count }), { x: 0, y: 0, z: 0 });
  const positions: number[] = [];
  // 外の面：中心と縁の点（0〜count）、内の面：中心と縁の点（count+1〜2count+1）。
  const addLayer = (offset: number) => [centre, ...loop].forEach(({ x, y, z }) => positions.push(
    x + normal.x * offset,
    y + normal.y * offset,
    direction * (z + normal.z * offset),
  ));
  addLayer(surfaceOffset);
  addLayer(surfaceOffset - FRONT_GLASS_THICKNESS);
  const point = (index: number) => new THREE.Vector3(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
  const indices: number[] = [];
  const pushFacing = (a: number, b: number, c: number, toward: THREE.Vector3) => {
    const n = point(b).sub(point(a)).cross(point(c).sub(point(a)));
    if (n.dot(toward) >= 0) indices.push(a, b, c);
    else indices.push(a, c, b);
  };
  const inner = count + 1;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    pushFacing(0, 1 + index, 1 + next, outward);
    pushFacing(inner, inner + 1 + index, inner + 1 + next, outward.clone().negate());
    // 縁の側面：外へ向く（中心から縁の点への向き）。
    const rim = point(1 + index).sub(point(0));
    pushFacing(1 + index, 1 + next, inner + 1 + index, rim);
    pushFacing(1 + next, inner + 1 + next, inner + 1 + index, rim);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createSideWindowGeometry(side: -1 | 1, width: number, height: number, centerY: number, surfaceOffset: number, planScale: PlanScaleAlong = 1) {
  const scaleAt = planScaleFn(planScale);
  const zSegments = 14;
  const ySegments = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let yi = 0; yi <= ySegments; yi += 1) {
    const y = centerY - height / 2 + (yi / ySegments) * height;
    const v = bodyPaintTextureV(y);
    for (let zi = 0; zi <= zSegments; zi += 1) {
      const z = -width / 2 + (zi / zSegments) * width;
      positions.push(side * (bodySideXAt(y) * scaleAt(z, y) + surfaceOffset), y, z);
      uvs.push(z / CAR_BODY_LENGTH + 0.5, v);
    }
  }
  const row = zSegments + 1;
  for (let yi = 0; yi < ySegments; yi += 1) {
    for (let zi = 0; zi < zSegments; zi += 1) {
      const a = yi * row + zi;
      const b = a + row;
      if (side > 0) indices.push(a, b, a + 1, b, b + 1, a + 1);
      else indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createRoundedTopSideGeometry(
  side: -1 | 1,
  width: number,
  bottomY: number,
  topY: number,
  topRadius: number,
  surfaceOffset: number,
  ringThickness = 0,
  planScale: PlanScaleAlong = 1,
  bottomRadius = 0,
) {
  // 上の両角は radius、下の両角は lowerRadius の円弧（0なら尖る）。
  const appendRoundedTop = (
    path: THREE.Shape | THREE.Path,
    shapeWidth: number,
    shapeBottom: number,
    shapeTop: number,
    radius: number,
    clockwise: boolean,
    lowerRadius = 0,
  ) => {
    const halfWidth = shapeWidth / 2;
    if (!clockwise) {
      path.moveTo(-halfWidth + lowerRadius, shapeBottom);
      path.lineTo(halfWidth - lowerRadius, shapeBottom);
      if (lowerRadius) path.quadraticCurveTo(halfWidth, shapeBottom, halfWidth, shapeBottom + lowerRadius);
      path.lineTo(halfWidth, shapeTop - radius);
      path.quadraticCurveTo(halfWidth, shapeTop, halfWidth - radius, shapeTop);
      path.lineTo(-halfWidth + radius, shapeTop);
      path.quadraticCurveTo(-halfWidth, shapeTop, -halfWidth, shapeTop - radius);
      path.lineTo(-halfWidth, shapeBottom + lowerRadius);
      if (lowerRadius) path.quadraticCurveTo(-halfWidth, shapeBottom, -halfWidth + lowerRadius, shapeBottom);
    } else {
      path.moveTo(-halfWidth + lowerRadius, shapeBottom);
      if (lowerRadius) path.quadraticCurveTo(-halfWidth, shapeBottom, -halfWidth, shapeBottom + lowerRadius);
      path.lineTo(-halfWidth, shapeTop - radius);
      path.quadraticCurveTo(-halfWidth, shapeTop, -halfWidth + radius, shapeTop);
      path.lineTo(halfWidth - radius, shapeTop);
      path.quadraticCurveTo(halfWidth, shapeTop, halfWidth, shapeTop - radius);
      path.lineTo(halfWidth, shapeBottom + lowerRadius);
      if (lowerRadius) path.quadraticCurveTo(halfWidth, shapeBottom, halfWidth - lowerRadius, shapeBottom);
      path.lineTo(-halfWidth + lowerRadius, shapeBottom);
    }
    path.closePath();
  };

  const shape = new THREE.Shape();
  appendRoundedTop(shape, width, bottomY, topY, topRadius, false, bottomRadius);
  if (ringThickness > 0) {
    const hole = new THREE.Path();
    appendRoundedTop(
      hole,
      width - 2 * ringThickness,
      bottomY + ringThickness,
      topY - ringThickness,
      Math.max(0.01, topRadius - ringThickness),
      true,
      bottomRadius ? Math.max(0.01, bottomRadius - ringThickness) : 0,
    );
    shape.holes.push(hole);
  }
  return projectSideShape(side, shape, surfaceOffset, planScale);
}

export function createTrain(anisotropy: number) {
  const train = new THREE.Group();
  train.name = "deha-204-articulated-unit";
  const wheelMeshes: THREE.Mesh[] = [];
  const frontBogieParts: THREE.Object3D[] = [];
  const rearBogieParts: THREE.Object3D[] = [];
  const centerBogieParts: THREE.Object3D[] = [];
  const bellowsParts: THREE.Object3D[] = [];
  const { map: paintTexture, normalMap: paintNormalMap } = createBodyPaintTexture(anisotropy);
  const bodyContract = DEHA200_MATERIAL_CONTRACT.bodyExterior;
  const bodyMaterial = new THREE.MeshPhysicalMaterial({ map: paintTexture, normalMap: paintNormalMap, roughness: bodyContract.roughness, metalness: bodyContract.metalness, clearcoat: 0.24, clearcoatRoughness: 0.5, transparent: false, opacity: 1, depthWrite: true, depthTest: true, side: threeSide(bodyContract.faceMode) });
  bodyMaterial.name = bodyContract.id;
  const provisionalInteriorContract = DEHA200_MATERIAL_CONTRACT.cabInteriorPlaceholder;
  const provisionalInterior = new THREE.MeshStandardMaterial({ color: provisionalInteriorContract.color, roughness: provisionalInteriorContract.roughness, metalness: provisionalInteriorContract.metalness, side: threeSide(provisionalInteriorContract.faceMode) });
  provisionalInterior.name = provisionalInteriorContract.id;
  // 内張りは外板geometryの裏面。uvのvが高さなので、腰板の灰と上のアイボリーを
  // textureで塗り分けられる（draw callは増えない）。
  provisionalInterior.map = createInteriorLinerTexture(anisotropy);
  // 内張りは高さのとおりのuv1で塗り分ける（createEggBodyGeometry）。
  provisionalInterior.map.channel = 1;
  // 車内の明るさの補い（deha200Interior.ts の INTERIOR_FILL_INTENSITY）。内張りは塗り分けのtextureで光らせる。
  provisionalInterior.emissive.set(0xffffff);
  provisionalInterior.emissiveMap = provisionalInterior.map;
  provisionalInterior.emissiveIntensity = INTERIOR_FILL_INTENSITY;
  // 穴の小口の奥（内張りと同じ塗り分け）。小口は穴の側へ向く表の面なので、裏面を描く内張りとは別の材質。
  const linerRevealMaterial = provisionalInterior.clone();
  linerRevealMaterial.side = THREE.FrontSide;
  linerRevealMaterial.name = "deha200-interior-liner-reveal";
  const greenPaint = new THREE.MeshPhysicalMaterial({ color: rgbHex(BODY_GREEN_RGB), roughness: 0.36, metalness: 0.06, clearcoat: 0.24, clearcoatRoughness: 0.46, side: THREE.FrontSide });
  const frontFrameBackMaterial = new THREE.MeshStandardMaterial({ color: interiorLayout.cab.windowFrame.colors.frame, roughness: 0.7, side: THREE.FrontSide });
  // 前面窓の戸と壁のすき間の底（影）。
  const frontSashGapMaterial = new THREE.MeshStandardMaterial({ color: 0x14160f, roughness: 0.95, side: THREE.DoubleSide });
  // ガラスを留める縁（幅 約 1 cm）は、戸の枠と同じ緑で塗る。前は黒いゴムの色で描いていたが、作者が撮った保存車の
  // 写真（正面と、斜め下から）でも、1969年2月の営業中の正面の写真でも、枠の緑がガラスの際まで続き、黒い線は見えない
  // （作者 2026-12-23「窓枠に黒の線があるのが変」）。裏は、戸の枠の裏と同じく車内の窓枠の灰。
  frontFrameBackMaterial.name = "deha200-front-window-frame-back";
  const glass = createGlassMaterial(DEHA200_MATERIAL_CONTRACT.sideGlass);
  const frontGlass = createGlassMaterial(DEHA200_MATERIAL_CONTRACT.frontGlass);
  const dark = new THREE.MeshStandardMaterial({ color: 0x17211f, roughness: 0.58 });
  const { canvas: bellows, frame: bellowsRib } = createBellowsMaterials();
  const silver = new THREE.MeshStandardMaterial({ color: 0x9ca49f, roughness: 0.34, metalness: 0.72 });
  // 継ぎ目は外板から数mmしか浮かないので、近い面（前頭部のクリームの塗りなど）に
  // 深度で負けないよう手前へずらして描く。
  const doorSeam = new THREE.MeshStandardMaterial({ color: 0x1c211f, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  doorSeam.name = "deha200-door-seam";
  const skirtWell = new THREE.MeshStandardMaterial({ color: 0x141715, roughness: 0.92, side: THREE.DoubleSide });
  skirtWell.name = "deha200-skirt-well";
  const lampCollarCream = new THREE.MeshStandardMaterial({ color: rgbHex(BODY_CREAM_RGB), roughness: 0.58, side: THREE.FrontSide });
  // 客窓の車内側の窓枠（作者が撮った保存車の写真2：銀色）。車内からも外からも見えるので両面。映り込みの
  // 強さは interiorSkyMaterials で決める（金属なので屋外と同じ）。
  const sashInside = new THREE.MeshStandardMaterial({ color: 0xc3c6c1, roughness: 0.38, metalness: 0.55, side: THREE.DoubleSide, emissive: 0xc3c6c1, emissiveIntensity: 0.25 });
  sashInside.name = "deha200-side-sash-inside";
  // 戸の車内側の板（作者が撮った保存車の写真3・6：灰色、運転台の灰と同じ）。内張りと同じく車内の明るさを補う。
  // 車内の面に外の景色（環境map）が映り込むと、板が透けて見える（2026-10-27）。映り込みは
  // 車内の材質と一緒に弱める（interiorSkyMaterials）。
  const doorInside = new THREE.MeshStandardMaterial({ color: 0x9e9b87, roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide, emissive: 0x9e9b87, emissiveIntensity: INTERIOR_FILL_INTENSITY });
  doorInside.name = "deha200-door-inside";
  // 薄い段（戸板の帯・壁の桟と柱）の縁の明るさを、頂点の色で持つ（deha200Relief.ts）。頂点の色は、自分で光る色にも
  // 掛ける（描画のループが nodeMaterialHooks.ts の applyVertexShadeNodes を当てる）。頂点の色の無い部品は 1 のまま。
  doorInside.vertexColors = true;
  doorInside.userData.vertexShade = true;
  provisionalInterior.userData.interiorSkin = { ...interiorLampShade(), ...interiorWindowLight() };
  linerRevealMaterial.userData.interiorSkin = { ...interiorLampShade(), ...interiorWindowLight() };
  // 戸板は自分の原点で動く部品もあるので、管の切れ目は入れない（z が車体の座標でない）。
  doorInside.userData.interiorSkin = { ...interiorLampShade({ alongTubes: false }), ...interiorWindowLight() };
  // 段の下・柱の脇の影（下の色に掛ける）。
  const contactShadeMaterial = createContactShadeMaterial();
  const reliefShading = interiorLayout.reliefShading;
  /** 影の止め（面の縁からの距離と明るさ）を、limitM までで切る。 */
  const clipStops = (stops: ShadeStops, limitM: number) => {
    const clipped: Array<{ atM: number; shade: number }> = [];
    for (let k = 0; k < stops.length; k += 1) {
      if (stops[k].atM <= limitM) { clipped.push(stops[k]); continue; }
      const prev = stops[k - 1];
      if (prev && prev.atM < limitM) clipped.push({ atM: limitM, shade: prev.shade + ((stops[k].shade - prev.shade) * (limitM - prev.atM)) / (stops[k].atM - prev.atM) });
      break;
    }
    return clipped;
  };
  // 側窓の車内側の窓枠は壁と同じ灰の塗り（戸の車内側の板と同じ材質、作者が撮った保存車の写真2）。
  const windowSashPaint = doorInside;
  const grabPoleStainless = new THREE.MeshStandardMaterial({ color: POLISHED_STAINLESS, roughness: 0.16, metalness: 0.92, emissive: POLISHED_STAINLESS, emissiveIntensity: 0.12 });
  grabPoleStainless.name = "deha200-door-grab-pole";
  // 灯のレンズ。尾灯は赤（保存車のカラー写真）。額の標識灯は紫色のマーカーランプ（『鉄道今昔 よみがえる玉電』
  // 51頁：夜、渋谷発の下りで行く方向の側だけを点けた）で、昼は光らせない。消えたレンズは、作者が撮った保存車の写真
  // （DSC02344・IMG_20260812_133917・135400）と2009年の写真で、ほぼ黒にわずかに青紫。反射の無い所を灰の天井で
  // 色かぶりを引いて測ると、青は緑の1.5〜2.1倍、赤は緑の0.5〜1.3倍（写真により違う）。はっきりした紫には見えない。
  // 前照灯は透明なレンズの奥に反射鏡と電球が見え（保存車）、薄く点ける（2026-10-23 作者指示）。
  const tailLens = new THREE.MeshStandardMaterial({ color: 0x7a1713, roughness: 0.12, metalness: 0.1 });
  const markerLens = new THREE.MeshStandardMaterial({ color: 0x100c17, roughness: 0.08, metalness: 0.25 });
  const headlampGlass = new THREE.MeshStandardMaterial({
    color: 0xf4f1e6,
    map: createHeadlampLensTexture(),
    transparent: true,
    opacity: 0.14,
    roughness: 0.03,
    metalness: 0,
    depthWrite: false,
  });
  // 反射鏡は中心（電球のまわり）ほど明るく光り、縁へ暗くなる（薄く点いた灯の奥行き）。
  const headlampReflector = new THREE.MeshStandardMaterial({
    color: 0xa9aaa3,
    roughness: 0.28,
    metalness: 0.85,
    emissive: 0xffdc98,
    emissiveIntensity: 0.9,
    emissiveMap: createHeadlampGlowTexture(),
    side: THREE.DoubleSide,
  });
  const headlampBulb = new THREE.MeshStandardMaterial({ color: 0xfff4d6, emissive: 0xffe2a8, emissiveIntensity: 1.6 });
  // 額の屋根の色（上屋根と同じ色、正面図の一点鎖線の上）。外板の同じ面の三角形をこの材質で描く。
  const foreheadRoofPaint = new THREE.MeshStandardMaterial({
    color: UPPER_ROOF_COLOR,
    roughness: 0.85,
    metalness: 0,
    side: threeSide(bodyContract.faceMode),
  });
  foreheadRoofPaint.name = "deha200-forehead-roof-cap";
  // 正面の車番：1969年のSassy 0070・0110では明るい色の切り文字（影が落ちる）。保存車の
  // 金色の斜体は後年の塗り直し。
  const fleetNumber = createFrontFleetNumberPanel(FLEET_NUMBER);
  fleetNumber.material.userData.fleetNumberPanel = { kind: "front", width: fleetNumber.width };
  // Sassy 0129（204号、1969年5月）の二子玉川園ゆきの板：白地に黒い太いゴシック、黒い縁、
  // 間に黒い両矢印。下高井戸ゆきは暗い地に白字（Sassy 0070・0110）。
  // 2026-10-24：作者が撮った保存車の写真4の板をテクスチャにする（scripts/extract-destination-board.py）。
  // 読み込むまでと読めないときは、自前で描いた板を使う。
  const destinationPanel = createDestinationPanelMaterial();
  // 連結板の箱の内の字の面（2026-10-24）：作者が撮った保存車の写真4・保存車の写真では、灰色の面に細めの赤い
  // ゴシックが面の高さの6〜7割で並ぶ（Sassy 0070でも字は面いっぱい）。箱の枠は deha200FrontFittings.ts。
  const routePanel = createVehiclePanelMaterial("連結2人のり", "#d8d9d7", "#b5222b", "transparent", "gothic", CONNECTION_BOARD_FACE.height / CONNECTION_BOARD_FACE.width, { fill: 0.7, weight: 600 });
  // 側面の車番はSassy 0129で横に詰まった細長い字に見え、正面の横に広い字とは別の書体なので、線の字のまま。
  const sideNumber = createSideFleetNumberPanel(FLEET_NUMBER);
  sideNumber.material.userData.fleetNumberPanel = { kind: "side", width: sideNumber.width };

  const addSideGlazing = (side: -1 | 1, width: number, height: number, centerY: number, z: number, protectiveBar = true, planScale: PlanScaleAlong = 1, cornerRadius = 0) => {
    // ガラスは窓枠の奥。開口より少し大きく、外板の縁の裏へ回り込む。上下2枚の窓は、上が外の溝、
    // 下がその奥の溝（SIDE_WINDOW_SASH の upperGlassRecess・lowerGlassRecess）。2枚は中桟で重なる。
    const glassBottom = centerY - height / 2 - 0.0175;
    const glassTop = centerY + height / 2 + 0.0175;
    if (height > 0.76) {
      const meetingY = centerY + height / 2 - height * SIDE_WINDOW_SASH.meetingRailFromTop;
      const overlap = SIDE_WINDOW_SASH.meetingRailHeight / 2;
      addMesh(train, createSideWindowGeometry(side, width + 0.035, glassTop - (meetingY - overlap), (glassTop + meetingY - overlap) / 2, -SIDE_WINDOW_SASH.upperGlassRecess, planScale), glass, [0, 0, z]);
      addMesh(train, createSideWindowGeometry(side, width + 0.035, meetingY + overlap - glassBottom, (meetingY + overlap + glassBottom) / 2, -SIDE_WINDOW_SASH.lowerGlassRecess, planScale), glass, [0, 0, z]);
    } else {
      addMesh(train, createSideWindowGeometry(side, width + 0.035, height + 0.035, centerY, -SIDE_WINDOW_SASH.upperGlassRecess, planScale), glass, [0, 0, z]);
    }
    // 窓枠（2026-10-23、SIDE_WINDOW_SASH）：開口の輪郭に沿う角の丸い枠と、上下の窓が重なる中桟。
    // 外板より少し奥に置き、車体の塗りで塗る。旧来は開口の縁に四角い帯を4本重ねていて、角が尖り、
    // 窓枠と中桟が無かった（中桟は銀の細い棒）。
    const sashOffset = -0.008;
    const bottomY = centerY - height / 2;
    const topY = centerY + height / 2;
    addMesh(train, createRoundedTopSideGeometry(side, width, bottomY, topY, cornerRadius, sashOffset, SIDE_WINDOW_SASH.frameWidth, planScale, cornerRadius), bodyMaterial, [0, 0, z]);
    if (height > 0.76) {
      addMesh(train, createSideWindowGeometry(side, width - 0.01, SIDE_WINDOW_SASH.meetingRailHeight, topY - height * SIDE_WINDOW_SASH.meetingRailFromTop, sashOffset, planScale), bodyMaterial, [0, 0, z]);
    }
    // 窓枠の車内の側の面は灰（作者が撮った保存車の写真 DSC02348・DSC02346：車内から見える窓枠は、ガラスのまわりまで灰で、
    // 外の緑は見えない）。外の窓枠は板1枚で、裏が車体の塗りのまま車内から見えていたので、ガラスのすぐ内に、同じ輪の灰の面を置く。
    // 外からは、外の窓枠とガラスの裏に隠れる。小口（壁の厚み）の塗り分けは変えていないので、斜めからは、ガラス越しに外の側の緑が細く見える。
    const sashBackOffset = -(SIDE_WINDOW_SASH.lowerGlassRecess + 0.0005);
    addMesh(train, createRoundedTopSideGeometry(side, width, bottomY, topY, cornerRadius, sashBackOffset, SIDE_WINDOW_SASH.frameWidth, planScale, cornerRadius), windowSashPaint, [0, 0, z]).castShadow = false;
    // 車内側の窓枠（2026-10-25）：窓を閉じた状態の上下2枚の窓の枠を、内張りの面に置く（作者が撮った保存車の写真2）。
    // 色は壁と同じ灰の塗り（2026-11-02、作者が撮った保存車の写真2で窓枠の明るさは壁とほぼ同じ RGB 137〜149 対 146、
    // 色味も同じ。光る銀は保護棒だけで約204。配置の正本の colors.lowerWallTopSource「窓の枠も灰」）。
    // 前は磨いた銀の金属だった。枠の外の縁は開口より1 cm外へ出して、内張りの縁を隠す。高さの割り付けは
    // 側面図（上20・中桟30・下50 mm）。窓の小口（外板から内張りまで）は、全部の穴と同じく
    // deha200Wall.ts の openingRevealGeometries が張る（2026-11-02、壁の厚さ）。
    const insideOffset = -(BODY_WALL_THICKNESS + 0.004);
    addMesh(train, createRoundedTopSideGeometry(side, width + 0.02, bottomY - 0.01, topY + 0.01, cornerRadius + 0.01, insideOffset, SIDE_WINDOW_SASH.frameWidth + 0.01, planScale, cornerRadius + 0.01), windowSashPaint, [0, 0, z]);
    if (height > 0.76) {
      // 車内側の枠の上と下の辺の丈は、外の窓枠（上 20・下 50 mm）と違う（sideWindowInnerFrame、DSC02346）：
      // 上は厚く、下は細い。車内から見えるガラスの上下の縁が、両開き戸の窓とそろう。
      const topRail = interiorLayout.sideWindowInnerFrame.topRailM;
      const bottomRail = interiorLayout.sideWindowInnerFrame.bottomRailM;
      addMesh(train, createSideWindowGeometry(side, width - 0.01, topRail, topY - topRail / 2, insideOffset, planScale), windowSashPaint, [0, 0, z]);
      addMesh(train, createSideWindowGeometry(side, width - 0.01, SIDE_WINDOW_SASH.meetingRailHeight, topY - height * SIDE_WINDOW_SASH.meetingRailFromTop, insideOffset, planScale), windowSashPaint, [0, 0, z]);
      addMesh(train, createSideWindowGeometry(side, width - 0.01, bottomRail, bottomY + bottomRail / 2, insideOffset, planScale), windowSashPaint, [0, 0, z]);
    }
    // 下の窓の下の枠の両端の、窓を留める金具（作者が撮った保存車の写真2：下の枠の左右の隅の小さな銀の金具）。
    if (height > 0.76) {
      const bottomRail = interiorLayout.sideWindowInnerFrame.bottomRailM;
      const latchY = bottomY + bottomRail / 2;
      const scaleAt = planScaleFn(planScale);
      ([-1, 1] as const).forEach((end) => {
        const dz = end * (width / 2 - 0.05);
        const x = side * (bodySideXAt(latchY) * scaleAt(dz, latchY) - BODY_WALL_THICKNESS - 0.012);
        addMesh(train, new THREE.BoxGeometry(0.014, 0.022, 0.034), grabPoleStainless, [x, latchY, z + dz]).castShadow = false;
      });
    }
    // 下の窓の保護棒：窓を閉じた状態でも付く車内側の細い棒（形式図の二重線、作者が撮った保存車の写真2）。
    // ガラスより車内側に置く。旧実装は全部の窓のガラスの外に付けていた。
    if (protectiveBar && height > 0.76) {
      addMesh(train, createSideWindowGeometry(side, width - 0.03, 0.016, bottomY + SIDE_WINDOW_SASH.guardBarAboveSill, -(BODY_WALL_THICKNESS + 0.022), planScale), silver, [0, 0, z]);
    }
  };

  // ステップの踏面は耐摩レジンの板（守谷 図-5 の書き込み）。色は資料が無く assumed（白黒の写真⑥で、日の当たる踏面は
  // 裾の影より明るい中間の灰）。吊棒は鋼の棒で、暗い塗り（Sassy 0103 で暗い細い棒）。
  const doorStepTread = new THREE.MeshStandardMaterial({ color: 0x5a5d5b, roughness: 0.9 });
  // 機構の入る所の内張り。日が穴から差しても明るく見えないよう、台車の所の奥の面（skirtWell）より暗くする（assumed）。
  const doorStepBay = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 1, side: THREE.DoubleSide });
  doorStepBay.name = "deha200-door-step-bay";
  const doorStepMaterials = { body: bodyMaterial, tread: doorStepTread, steel: dark };
  const doorLeafMaterials = { body: bodyMaterial, seam: doorSeam, glass, inside: doorInside, sash: sashInside, contactShade: contactShadeMaterial };
  const addContactShade = (quads: ShadedQuads, z: number) => {
    if (quads.empty) return;
    const mesh = addDoorFitting(quads.geometry(), contactShadeMaterial, z, "interior-contact-shade");
    mesh.castShadow = false;
    mesh.receiveShadow = false;
  };
  // 戸口のまわりの動かない部品は、車体のほかの部品と一緒に材質ごとにまとめる（vehicleRenderMerge）。
  // 部品の名前は fittingClass に残す。
  const addDoorFitting = (geometry: THREE.BufferGeometry, material: THREE.Material, z: number, fittingClass: string) => {
    const mesh = addMesh(train, geometry, material, [0, 0, z]);
    mesh.userData.fittingClass = fittingClass;
    return mesh;
  };

  // 戸（2026-11-02、backlog/deha200-door-opening-plan.md）。外板は戸口の全体を抜き
  // （shellOpeningsForFeature）、戸板は動かせる部品として別に置く（createDoorLeaves）。
  // cabEnd は、戸口から見てその車体の運転台のある向き（z の符号）。alone は、その側面に戸が1つだけ
  // （運転台へ向かって右＝客の側の両開き戸）。戸の脇の握り棒は戸口ごとに違う（doorSidePoles）。
  const addDoor = (side: -1 | 1, feature: SideFeature, z: number, planScale: (dz: number, y: number) => number, cabEnd: -1 | 1, alone: boolean) => {
    const sidePoles = interiorLayout.doorSidePoles;
    // 片開き戸の運転台の側と、客の側の両開き戸の運転台の側は、同じ高さの棒（interiorLayout.doorGrabPole、保存車の写真7 と DSC02347）。
    // 運転士の側の両開き戸の運転台の側（座席の端）と、片開き戸の連接の側（座席の端）も同じ棒。
    // 客の側の両開き戸の連接の側には無く、運転士の側の両開き戸の連接の側は、箱の上に立つ短い棒
    // （doorSidePoles.allDoorways2026_12_22 と reread2026_12_22：写真の原寸で、戸口の脇を1か所ずつ読んだ）。
    const grabPole = interiorLayout.doorGrabPole;
    const poleSpecs = feature.kind === "singleDoor"
      ? { cabSide: grabPole, articulationSide: grabPole }
      : alone
        ? { cabSide: { ...grabPole, besideOpeningM: sidePoles.passengerDoubleDoor.cabSide.besideOpeningM }, articulationSide: sidePoles.passengerDoubleDoor.articulationSide }
        : { cabSide: { ...grabPole, besideOpeningM: sidePoles.driverDoubleDoor.cabSide.besideOpeningM }, articulationSide: sidePoles.driverDoubleDoor.articulationSide };
    createDoorLeaves(side, feature, z, planScale, doorLeafMaterials).forEach((leaf) => train.add(leaf));
    train.add(createDoorStep(side, feature, z, planScale, doorStepMaterials));
    // ステップの機構の、車体に固定の部品と、機構の入る所の内張り。
    const stepFixed = createDoorStepFixedGeometries(side, feature, planScale);
    addMesh(train, stepFixed.steel, dark, [0, 0, z]).userData.fittingClass = "door-step-mechanism";
    addMesh(train, stepFixed.lining, doorStepBay, [0, 0, z]).userData.fittingClass = "door-step-bay";
    const half = feature.width / 2;
    // 内張りの面（外板から壁の厚さ）。
    const linerX = (y: number, dz: number) => bodySideXAt(y) * planScale(dz, y) - BODY_WALL_THICKNESS;
    ([-1, 1] as const).forEach((end) => {
      // 戸の脇の柱（doorwayInnerOpening.jambPost）：戸口の縁のすぐ外に、床から窓の上の桟の下まで立つ灰の細い柱。
      // 壁の面に沿い（壁は裾で絞られるので、柱も同じ曲がり）、内張りから少し出る。両開き戸だけ（写真で確かめた戸口）。
      if (feature.kind === "doubleDoor") {
        const post = interiorLayout.doorwayInnerOpening.jambPost;
        const z0 = end * half;
        const z1 = end * (half + post.widthM);
        const topY = interiorLayout.cab.windowHeadRail.bottomY;
        const steps = 24;
        const at = (dz: number, y: number, proud: number) => [side * (linerX(y, dz) - proud), y, dz];
        // 面は車内へ、脇の面は戸口の側と壁の側へ向ける。壁の側の脇には、柱の影を内張りに重ねる（reliefShading.post）。
        // 戸口の側は、すぐ戸板の通り道なので影を置かない。
        const quads = new ShadedQuads();
        const shade = new ShadedQuads();
        const stops = reliefShading.post.sideShade;
        for (let k = 0; k < steps; k += 1) {
          const ya = INTERIOR_FLOOR_TOP_Y + ((topY - INTERIOR_FLOOR_TOP_Y) * k) / steps;
          const yb = INTERIOR_FLOOR_TOP_Y + ((topY - INTERIOR_FLOOR_TOP_Y) * (k + 1)) / steps;
          quads.quad([at(z0, ya, post.proudM), at(z1, ya, post.proudM), at(z1, yb, post.proudM), at(z0, yb, post.proudM)], [-side, 0, 0]);
          quads.quad([at(z0, ya, 0), at(z0, ya, post.proudM), at(z0, yb, post.proudM), at(z0, yb, 0)], [0, 0, -end]);
          quads.quad([at(z1, ya, post.proudM), at(z1, ya, 0), at(z1, yb, 0), at(z1, yb, post.proudM)], [0, 0, end]);
          for (let n = 0; n < stops.length - 1; n += 1) {
            const za = z1 + end * stops[n].atM;
            const zb = z1 + end * stops[n + 1].atM;
            shade.quad([at(za, ya, 0.0006), at(zb, ya, 0.0006), at(zb, yb, 0.0006), at(za, yb, 0.0006)], [-side, 0, 0], [stops[n].shade, stops[n + 1].shade, stops[n + 1].shade, stops[n].shade]);
          }
        }
        addDoorFitting(quads.geometry(), doorInside, z, "doorway-jamb-post");
        addContactShade(shade, z);
      }
      // 戸の脇の縦の握り棒。棒はまっすぐで、壁から直角に出る短い腕（armsAboveFloorM）が受ける。下の端は、壁へ曲がって
      // 戻る物（bottomReturnsToWall）と、まっすぐ終わる物がある。高さと、付く側は戸口ごとに違う（doorSidePoles）。
      // 形は戸口の中心からの相対で作り、置く位置に戸口の z を入れる。前後の車体への振り分けは
      // 置く位置の z の符号で決まるので、0 に置くと第1車体の握り棒が第2車体と一緒に振れる。
      const poleSpec = (end === cabEnd ? poleSpecs.cabSide : poleSpecs.articulationSide) as { bottomAboveFloorM: number; topAboveFloorM: number; besideOpeningM?: number; armsAboveFloorM: number[]; bottomReturnsToWall: boolean } | null;
      if (poleSpec) {
        const poleDz = end * (half + (poleSpec.besideOpeningM ?? sidePoles.besideOpeningM));
        const bottom = INTERIOR_FLOOR_TOP_Y + poleSpec.bottomAboveFloorM;
        const top = INTERIOR_FLOOR_TOP_Y + poleSpec.topAboveFloorM;
        const x = (y: number) => side * (linerX(y, poleDz) - sidePoles.standOffM);
        // 棒は、上下の端で内張りから同じだけ離した、まっすぐな1本。
        const poleX = (y: number) => x(bottom) + ((x(top) - x(bottom)) * (y - bottom)) / (top - bottom);
        const wallX = (y: number) => side * (linerX(y, poleDz) + 0.002);
        const points = [new THREE.Vector3(poleX(bottom + 0.03), bottom + 0.03, poleDz), new THREE.Vector3(poleX(top), top, poleDz)];
        if (poleSpec.bottomReturnsToWall) points.unshift(new THREE.Vector3(wallX(bottom), bottom, poleDz));
        else points[0].set(poleX(bottom), bottom, poleDz);
        const pole = points.length === 2 ? new THREE.LineCurve3(points[0], points[1]) : new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.1);
        poleSpec.armsAboveFloorM.forEach((aboveFloor) => {
          const y = INTERIOR_FLOOR_TOP_Y + aboveFloor;
          const arm = new THREE.LineCurve3(new THREE.Vector3(wallX(y), y, poleDz), new THREE.Vector3(poleX(y), y, poleDz));
          addDoorFitting(new THREE.TubeGeometry(arm, 1, sidePoles.armRadiusM, 8, false), grabPoleStainless, z, "door-grab-pole");
        });
        addDoorFitting(new THREE.TubeGeometry(pole, 24, sidePoles.radiusM, 8, false), grabPoleStainless, z, "door-grab-pole");
      }
      // 抱きの握り手（作者が撮った保存車の写真2・3：抱きの面に上下2つ、床から約1.0 mと1.4 m）。抱きの面から戸口の側へ
      // 2 cm浮く。閉めた戸板（外板から30〜60 mm）より車内の側、戸板の内の面と内張りの間に付ける。
      // 外板と戸板の外の面の間に付けていたときは、外から戸口の縁に銀の握り手が突き出て見えた（2026-11-02）。
      // 両開き戸には無い（doorSidePoles.jambHandles：保存車の写真2 の2つは、縦の握り棒の上下の受けだった）。
      // 片開き戸にも無い（IMG_20261220_113337・IMG_20261220_104837：抱きの面に握り手は写らない）。
      if (sidePoles.jambHandles.none || (sidePoles.jambHandles.singleDoorOnly && feature.kind !== "singleDoor")) return;
      const faceDz = end * half;
      const handleDepth = (-DOOR_LEAF_OUTER_OFFSET + DOOR_LEAF_THICKNESS + BODY_WALL_THICKNESS) / 2;
      [1.0, 1.4].forEach((aboveFloor) => {
        const centerY = INTERIOR_FLOOR_TOP_Y + aboveFloor;
        const handleX = side * (bodySideXAt(centerY) * planScale(faceDz, centerY) - handleDepth);
        const handle = new THREE.CatmullRomCurve3([
          new THREE.Vector3(handleX, centerY - 0.06, faceDz),
          new THREE.Vector3(handleX, centerY - 0.045, faceDz - end * 0.02),
          new THREE.Vector3(handleX, centerY + 0.045, faceDz - end * 0.02),
          new THREE.Vector3(handleX, centerY + 0.06, faceDz),
        ], false, "catmullrom", 0.1);
        addDoorFitting(new THREE.TubeGeometry(handle, 8, 0.008, 6, false), grabPoleStainless, z, "doorway-handle");
      });
    });
  };

  // 車内（客室・片隅運転台）と屋根肩のルーバー。第1車体を作り、第2車体は連接
  // 中心まわりに180°回して置く（deha200Interior.ts、寸法の正本は
  // REF-VEH-DEHA200-INTERIOR-LAYOUT）。前後の車体へは下の振り分けで明示的に入れる。
  const interiorAssembly = createDeha200Interior({ tipZ: -(CAR_CENTER_OFFSET + CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS) });
  train.add(interiorAssembly.front, interiorAssembly.rear);
  // 床の合わせ目の陰（cornerShading）と、天井の灯具の帯の継ぎ目・ねじの明暗（ceilingLamps.strip.joints）。
  // 段の下の影と同じ材質なので、同じ1回で描かれる。第2車体は 180°回した写し。
  {
    const interiorTipZ = -(CAR_CENTER_OFFSET + CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
    const cornerShade = mergeGeometries([interiorCornerShadeGeometry(interiorTipZ), interiorLampStripShadeGeometry(interiorTipZ)], false)!;
    // 形に車体の z が入っていて原点に置くので、どちらの車体と動くかは名前で言う（置く位置では決まらない）。
    ([[cornerShade, "front"], [cornerShade.clone().rotateY(Math.PI), "rear"]] as const).forEach(([geometry, bodyAssembly]) => {
      const mesh = addDoorFitting(geometry, contactShadeMaterial, 0, "interior-corner-shade");
      mesh.userData.bodyAssembly = bodyAssembly;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    });
  }
  // 連接部の床の中央の板は、連接の中心で回る（一軸台車の組と同じ向き＝軌道の接線。両車体の中間の向きになる）。
  train.add(interiorAssembly.articulationFloor);
  centerBogieParts.push(interiorAssembly.articulationFloor);
  const roofAssembly = createDeha200Roof({ tipZ: -(CAR_CENTER_OFFSET + CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS), anisotropy });
  train.add(roofAssembly.front, roofAssembly.rear);
  train.userData.cabControls = interiorAssembly.cabControls;
  train.userData.cabGauges = interiorAssembly.cabGauges;
  // 車内の材質は空の光（環境map）を INTERIOR_SKY_LIGHT だけ受ける。材質の envMapIntensity は
  // 材質自身に envMap があるときだけ効くので、描画のループで世界の環境mapを持たせる
  // （点検モードでは外す）。
  const interiorSkyMaterials = new Set<THREE.MeshStandardMaterial>([provisionalInterior, linerRevealMaterial, doorInside, sashInside]);
  [interiorAssembly.front, interiorAssembly.rear, interiorAssembly.articulationFloor].forEach((group) => group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => {
      if (material instanceof THREE.MeshStandardMaterial) interiorSkyMaterials.add(material);
    });
  }));
  // 磨いた金属（握り棒・真鍮・窓枠）は映り込みで明るさが決まるので、屋外と同じ強さのまま
  // （車内の実物ではクリームの壁が映るが、明るさは空と近い）。塗装の面だけ絞る。
  interiorSkyMaterials.forEach((material) => {
    const polishedMetal = material.metalness >= 0.5 && !material.metalnessMap;
    material.envMapIntensity = polishedMetal ? WORLD_ENVIRONMENT_INTENSITY : INTERIOR_SKY_LIGHT;
  });
  train.userData.interiorSkyMaterials = [...interiorSkyMaterials];

  // 影の簡略形は影マップにだけ描くので、材質は外板と分けて、両面で影を描く。PCF の影は
  // 表裏を入れ替えて裏の面で描くので、外板の材質のままだと、裏の面の無い鼻先で光が抜け、
  // 影の中が薄く、縁だけが濃く出た（2026-11-04、作者）。VSM のころは表の面で描いていた。
  const shadowProxyMaterial = new THREE.MeshBasicMaterial({ shadowSide: THREE.DoubleSide });
  shadowProxyMaterial.name = "vehicle-body-shadow-proxy";
  const carCenters = [-CAR_CENTER_OFFSET, CAR_CENTER_OFFSET];
  carCenters.forEach((z, carIndex) => {
    const bodyGeometry = createEggBodyGeometry(CAR_BODY_LENGTH, carIndex);
    // 外板は1枚の面。額の屋根の色（正面図の一点鎖線より上）だけ材質が違うので、同じ面の三角形を
    // 2つの mesh に分けて描く。位置と法線は同じ頂点の列から取るので、塗り分けの縁に段も隙間も無い。
    const capRange = bodyGeometry.userData.foreheadRoofCapRange as { start: number; count: number };
    const shellIndex = Array.from(bodyGeometry.getIndex()!.array);
    const paintedGeometry = new THREE.BufferGeometry();
    Object.entries(bodyGeometry.attributes).forEach(([name, attribute]) => paintedGeometry.setAttribute(name, attribute));
    paintedGeometry.setIndex(shellIndex.slice(0, capRange.start));
    paintedGeometry.userData = bodyGeometry.userData;
    const bodyShell = addMesh(train, paintedGeometry, bodyMaterial, [0, 0, z], [0, 0, 0], `vehicle-body-${carIndex + 1}`);
    const capGeometry = new THREE.BufferGeometry();
    {
      const capIndex = shellIndex.slice(capRange.start, capRange.start + capRange.count);
      const slot = new Map<number, number>();
      const picked: number[] = [];
      const compact = capIndex.map((vertex) => {
        if (!slot.has(vertex)) { slot.set(vertex, picked.length); picked.push(vertex); }
        return slot.get(vertex)!;
      });
      (["position", "normal"] as const).forEach((name) => {
        const source = bodyGeometry.getAttribute(name);
        capGeometry.setAttribute(name, new THREE.Float32BufferAttribute(picked.flatMap((vertex) => [source.getX(vertex), source.getY(vertex), source.getZ(vertex)]), 3));
      });
      capGeometry.setIndex(compact);
    }
    const foreheadCap = addMesh(train, capGeometry, foreheadRoofPaint, [0, 0, z], [0, 0, 0], `vehicle-body-${carIndex + 1}-forehead-roof`);
    foreheadCap.userData.partClass = "front-forehead-roof-cap";
    foreheadCap.userData.bodyAssembly = carIndex === 0 ? "front" : "rear";
    foreheadCap.userData.shadowFullDetail = true;
    // 連接側の妻の外側の面（作者が撮った保存車の写真5：車体と同じ塗り）。車端の角の丸みの内側の縁から通路の開口まで
    // （deha200Gangway）。下は外板と同じく裾の持ち上げの高さまで（その下は連接台車）。車端から
    // endSeamFromEndM の所に、側板と端の部材の継ぎ目の線。
    {
      const articulationFacing = (carIndex === 0 ? 1 : -1) as -1 | 1;
      const endZ = z + articulationFacing * (CAR_BODY_LENGTH / 2);
      const endFace = addMesh(train, paintUvByHeight(planeWithHole(bodySectionContour(GANGWAY.endRollRadiusM, ARTICULATION_SKIRT_LIFT.bottomY), gangwayPortalOutline(), endZ, articulationFacing)), bodyMaterial, [0, 0, 0], [0, 0, 0], `vehicle-body-end-face-${carIndex + 1}`);
      endFace.userData.partClass = "body-end-face";
      // 形に z を入れて原点に置くので、振り分けの向きは明示する（置く位置の z では決まらない）。
      endFace.userData.bodyAssembly = carIndex === 0 ? "front" : "rear";
      const seam = addMesh(train, endSeamGeometry(endZ - articulationFacing * GANGWAY.endSeamFromEndM, ARTICULATION_SKIRT_LIFT.bottomY), bodyMaterial, [0, 0, 0], [0, 0, 0], `vehicle-body-end-seam-${carIndex + 1}`);
      seam.userData.partClass = "body-end-seam";
      seam.userData.bodyAssembly = endFace.userData.bodyAssembly;
      seam.castShadow = false;
      // 連接の端の腰板の楕円の銘板（字の無い板、sideNameplates）。写真で在ると分かった側だけ。
      (SIDE_NAMEPLATES.sides as Array<-1 | 1>).forEach((side) => {
        const plate = addMesh(train, sideNameplateGeometry(side, bodySideXAt), bodyMaterial, [0, 0, endZ - articulationFacing * SIDE_NAMEPLATES.centerFromBodyEndM], [0, 0, 0], `vehicle-side-nameplate-${carIndex + 1}`);
        plate.userData.partClass = "side-nameplate";
        plate.userData.bodyAssembly = endFace.userData.bodyAssembly;
        plate.castShadow = false;
      });
    }
    bodyShell.userData.partClass = bodyContract.partClass;
    bodyShell.userData.materialId = bodyContract.id;
    // 内張りは外板を壁の厚さだけ内へずらした面。穴の小口は外の側が外板の塗り、奥が内張り（deha200Wall.ts）。
    // 前面窓の縁は、窓の面の法線に沿って壁の厚さをずらす（wallOffsetDirections、運転士の視線）。
    const tipLocalZ = (carIndex === 0 ? -1 : 1) * (CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
    const bodyFacing = (carIndex === 0 ? -1 : 1) as -1 | 1;
    // 中央の柱（左右の前面窓の縁の間の外板）は、ガラスの車内側の面までの奥行き（CAB_FRONT_WALL.pillarDepth）。
    /** 前面窓のガラスの外の縁（中心から）。ここより外が角の柱。 */
    const FRONT_WINDOW_OUTER_EDGE_X = 0.895;
    // 下は窓の下の縁の縁取りの外の線（レール面上約 1.436 m）のすぐ上まで。その下は窓の下の前の壁で、壁の厚さのまま
    // （2026-11-07 のスキャンの縦の断面 x ±0.08：壁の面は内張りと 1〜2 cm で合う）。前は 1.25 m まで薄くしていて、
    // 柱の足の下に溝ができ、それを覆う板を足していた（2026-11-13、作者が撮った保存車の写真1 に板は無い）。柱の足の左右（中心から 0.12 m まで、
    // 1.52 m まで）も同じ奥行き：壁の厚さのままだと、窓の穴の下の隅の弧が下の辺の縁取りの前へ出た。ここは窓枠の裏。
    const isFrontPillar = (x: number, y: number, zz: number) =>
      bodyFacing * (tipLocalZ - zz) < 0.8 && y > 1.445 && ((Math.abs(x) <= FRONT_PILLAR_HALF_WIDTH + 0.003 && y < 2.5) || (Math.abs(x) <= 0.12 && y < 1.52));
    const smooth = (t: number) => {
      const c = Math.max(0, Math.min(1, t));
      return c * c * (3 - 2 * c);
    };
    // 前面窓の下の壁（窓枠の下の縁の裏から計器盤の高さまで）は、窓に平行な1枚の面（窓の面から bottomReveal.depthM）。
    // 左右の窓で同じ（車体の中心で V に突き合わさる）。2026-11-07 のスキャンの断面で、ここは窓に平行な立ち上がりの面
    // だけ（中央寄り 2.5〜3 cm・外寄り 4 cm を1つにそろえた）。鼻先は平面で丸いので、外板をずらしただけの内張りは
    // 外の隅で縁より約 2 cm 前へ出て三角に見え（2026-11-13 作者）、中央寄りでは面より約 3 cm 奥にあった。左だけ
    // 別の部品（窓枠の色の立ち上がり）で面を作っていたときは、台の右の縁の左右で壁の色と面が違った（2026-11-13 作者）。
    const riserDepth = interiorLayout.cab.windowFrame.bottomReveal.depthM;
    // 下の辺の固定の枠の外の線は、ガラスの四角の下の辺から すき間 ＋ 枠の面の幅（戸の下の枠は四角の下の辺より上にある）。
    const { gapM, rimWidthM } = interiorLayout.cab.windowFrame.section;
    const frontWindows = ([-1, 1] as const).map((side) => {
      const [pillarBottom, outerBottom] = frontWindowGlassCorners3D(side);
      const n = frontWindowPlaneNormal(side);
      return { pillarBottom, outerBottom, n, along: Math.hypot(n.x, n.z) };
    });
    /** 窓の下の内張りの厚さ：窓の面から riserDepth に置く厚さ（見込みは水平な窓の法線に沿う、wallOffsetDirections）。 */
    const belowWindowCap = (x: number, y: number, station: number) => {
      const { pillarBottom: p, outerBottom: o, n, along } = frontWindows[x < 0 ? 0 : 1];
      const z = NOSE_LOWER_RADIUS - station;
      const shellDepth = -((x - p.x) * n.x + (y - p.y) * n.y + (z - p.z) * n.z);
      const t = Math.max(0, Math.min(1, (x - p.x) / (o.x - p.x)));
      const glassBottomY = p.y + (o.y - p.y) * t;
      // 窓枠の下の縁の外の線（ガラスの四角の下の辺から窓の面に沿って すき間＋枠の面の幅 だけ下）より下は面に置き、その上
      // （窓枠の裏）は窓枠の戻り（窓の上の板の面 − 3 mm）より奥に置く。窓枠の裏まで面に置くと、面が戸の枠より
      // 室内に出て、外の下の隅でガラスの下に見えた。
      const frameOuterY = glassBottomY - (gapM + rimWidthM) * Math.cos((FRONT_WINDOW_REARWARD_RAKE_DEGREES * Math.PI) / 180);
      // 横は、固定の枠の外の線の少し外まで。枠の外の線は、見えるガラスの外の縦の辺が内へ寄った分（FRONT_WINDOW_SIGHT_INSET.outer）だけ内にある。
      const across = smooth((y - 1.2) / 0.06) * smooth((Math.abs(o.x) + 0.05 + FRONT_WINDOW_SIGHT_INSET.outer - Math.abs(x)) / 0.03) * smooth((0.8 - station) / 0.1);
      return {
        plane: (riserDepth - shellDepth) / along,
        planeWeight: smooth((frameOuterY + 0.004 - y) / 0.006) * across,
        behindFrame: (interiorLayout.cab.windowFrame.headPlate.depthM - 0.005 - shellDepth) / along,
        behindWeight: smooth((glassBottomY + 0.01 - y) / 0.006) * across,
      };
    };
    const wallDirectionsOf = (shell: THREE.BufferGeometry) => wallOffsetDirections(
      shell,
      // 前面窓の高さの帯（1.3〜2.42 m、上下へ0.12 m でなめらかに戻す）の、前面窓の外の縁（中心から0.91 m）
      // までは窓の面の法線。そこから運転台脇窓（側、中心から約1.07 m より外）までの柱の中で外板の法線へ戻す。
      // 運転台脇窓は外板の法線のまま（寄せると窓の小口がゆがみ、内張りがガラスに掛かった）。
      (x, y, zz) => {
        const station = bodyFacing * (tipLocalZ - zz);
        const band = smooth((y - 1.18) / 0.12) * smooth((2.54 - y) / 0.12);
        return band * smooth((1.0 - Math.abs(x)) / 0.08) * smooth((1.0 - station) / 0.3);
      },
      (x) => {
        // 柱の中心線（左右の窓の間）は左右の窓の法線の平均（横へ寄らない）。
        const left = frontWindowPlaneNormal(-1);
        const right = frontWindowPlaneNormal(1);
        const n = Math.abs(x) < FRONT_PILLAR_HALF_WIDTH * 0.5
          ? { x: 0, y: (left.y + right.y) / 2, z: (left.z + right.z) / 2 }
          : (x < 0 ? left : right);
        // 見込みは水平に引く（窓の面の法線の上下の向きを除く）。後退角20度のまま引くと、上の辺の見込みが
        // 運転士の眼から窓の上へ向かう視線へ下がって入った。下の辺も、車内側の額縁と同じく水平になる。
        return new THREE.Vector3(n.x, 0, n.z * bodyFacing).normalize();
      },
      (x, y, zz, direction) => {
        const station = bodyFacing * (tipLocalZ - zz);
        const corner = Math.abs(x) > FRONT_WINDOW_OUTER_EDGE_X;
        // 外板の平面の表の波を引く（cabLinerFairing）。壁の厚さは面の法線に沿って測るので、横の量に法線の横の成分を掛ける。
        const fairing = station < 1 ? cabLinerFairing(x, y) : { lateral: 0, slope: 0 };
        const faired = fairing.lateral / Math.sqrt(1 + fairing.slope * fairing.slope);
        // 角の柱（前面窓の外の縁より外）：縁では薄くする（cabCornerJambThinning）。縁より後ろ、脇窓の後ろまでは、
        // 厚さを決めずに、ずらした先が内張りの面の式（cabSideWallTarget：平らな面と、柱へ回り込む丸み）に載る厚さを解く。
        // 机・箱の端（linerHalfWidthAt）と同じ式なので、壁と机が合う。
        const natural = Math.max(0.004, bodyWallThicknessAtStation(station) - (corner ? cabCornerJambThinning(station, y) : 0) + faired);
        let cabSide = natural;
        if (corner && station > cabCornerJambStation(y) && station < CAB_SIDE_WALL_TO_STATION + 0.1 && cabCornerBand(y) > 0) {
          const miss = (t: number) => {
            const linerStation = bodyFacing * (tipLocalZ - (zz - direction.z * t));
            return Math.abs(x - direction.x * t) - cabSideWallTarget(linerStation, y - direction.y * t).x;
          };
          let [thin, thick] = [0.002, 0.16];
          if (miss(thin) > 0 && miss(thick) < 0) {
            for (let i = 0; i < 22; i += 1) {
              const middle = (thin + thick) / 2;
              if (miss(middle) > 0) thin = middle; else thick = middle;
            }
            const solved = (thin + thick) / 2;
            const weight = cabSideWallTarget(bodyFacing * (tipLocalZ - (zz - direction.z * solved)), y - direction.y * solved).weight;
            cabSide = natural + (solved - natural) * weight;
          }
        }
        const wall = isFrontPillar(x, y, zz) ? CAB_FRONT_WALL.pillarDepth : cabSide;
        // 前面窓の上の、車体の中心寄り（中心から約 0.3 m まで）は、内張りを外板のすぐ裏まで薄くする。ここの車内側は
        // 窓の上の板（cab.windowFrame.headPlate、窓の面から 2 cm）と運転台の天井（cab.ceiling）で、壁の厚さのままの
        // 内張りは中心で板より約 4 cm 室内へ出て板を隠し、板と交わる線が柱の上で波打って見えた（2026-11-13 作者）。
        const overWindow = smooth((0.42 - Math.abs(x)) / 0.14) * smooth((y - 2.31) / 0.05) * smooth((2.85 - y) / 0.1) * smooth((0.8 - station) / 0.1);
        // 窓の下の前の壁は、柱の足のまわり（中心から約 0.1 m まで、0.22 m で元へ戻る）で薄い（belowPillarDepth）。
        // 2026-11-07 のスキャン：中心から 0.1 m の壁の面は、レール面上 1.0〜1.42 m で外板から 5.5〜6 cm（壁の厚さの
        // ままの内張りより 2〜3 cm 前）、0.2 m で 1 cm 前、それより外は内張りと同じか奥。窓の下の縁取りは、この壁の面から
        // 立つ（壁の厚さのままだと、縁取りの下の半分が壁に埋まった。2026-11-13）。
        const belowPillar = smooth((0.22 - Math.abs(x)) / 0.12) * smooth((y - 0.95) / 0.1) * smooth((1.5 - y) / 0.02) * smooth((0.8 - station) / 0.1);
        const belowPillarWall = wall + (Math.min(wall, CAB_FRONT_WALL.belowPillarDepth) - wall) * belowPillar;
        const below = belowWindowCap(x, y, station);
        const behind = belowPillarWall + (Math.min(belowPillarWall, Math.max(0.004, below.behindFrame)) - belowPillarWall) * below.behindWeight;
        const front = behind + (Math.max(0.004, below.plane) - behind) * below.planeWeight;
        return (front + (Math.min(front, CAB_FRONT_WALL.overWindowDepth) - front) * overWindow) / BODY_WALL_THICKNESS;
      },
    );
    const wallDirections = wallDirectionsOf(bodyGeometry);
    // 内張りの戸口は、上の角が直角（doorwayInnerOpening：保存車の写真で、車内側の戸口は四角く、上に灰の桟が通る）。
    // 外板の戸口の角は丸いままなので、内張りと、小口の内の層だけ、角を直角にした穴の外板から作る。戸板は四角で、
    // 壁の中（外板と内張りの間）にあるので、内張りの四角い角の奥には戸板の面が見える。
    const linerSource = createEggBodyGeometry(CAR_BODY_LENGTH, carIndex, "full", true);
    const linerDirections = wallDirectionsOf(linerSource);
    const linerGeometry = offsetShellGeometry(linerSource, BODY_WALL_THICKNESS, linerDirections);
    {
      // 運転台の側（面の式で置いた所）は、法線を内張りの形から作り直す（recomputeLinerNormals）。
      const shellPosition = linerSource.getAttribute("position");
      const linerPosition = linerGeometry.getAttribute("position");
      recomputeLinerNormals(linerGeometry, (vertex) => {
        const [x, y] = [shellPosition.getX(vertex), shellPosition.getY(vertex)];
        const station = bodyFacing * (tipLocalZ - shellPosition.getZ(vertex));
        if (Math.abs(x) <= FRONT_WINDOW_OUTER_EDGE_X || station <= cabCornerJambStation(y) || station >= CAB_SIDE_WALL_TO_STATION + 0.1 || cabCornerBand(y) <= 0) return 0;
        return cabSideWallTarget(bodyFacing * (tipLocalZ - linerPosition.getZ(vertex)), linerPosition.getY(vertex)).weight;
      });
    }
    const interiorLiner = addMesh(train, linerGeometry, provisionalInterior, [0, 0, z], [0, 0, 0], `vehicle-interior-liner-${carIndex + 1}`);
    // ステップの板の穴（床より下）は壁の穴ではないので、壁の小口を張らない。穴の縁と奥は createDoorStep が張る。
    const stepHoles = ([-1, 1] as const).flatMap((side) => sideFeaturesFor(carIndex, side).filter(isDoorFeature).map((feature) => ({ side, ...doorStepOpeningForFeature(feature) })));
    const inStepHole = (p: THREE.Vector3) => stepHoles.some((hole) => Math.sign(p.x) === hole.side
      && Math.abs(p.z - hole.z) <= hole.width / 2 + 1e-4 && Math.abs(p.y - hole.centerY) <= hole.height / 2 + 1e-4);
    // 戸板の通る縁：戸口と、開いた戸板が裏を通る窓。戸板は、両開きなら合わせ目から左右へ、片開きなら車端と
    // 逆の向きへ、戸板の幅だけ滑る（collectDoorLeaves）。その範囲に掛かる窓の縁は、壁の中の層を空ける。
    const doorways = ([-1, 1] as const).flatMap((side) => sideFeaturesFor(carIndex, side).filter(isDoorFeature).map((feature) => {
      const half = feature.width / 2;
      const leaf = feature.kind === "doubleDoor" ? half : feature.width;
      const rearward = -Math.sign(feature.z);
      const reach = feature.kind === "doubleDoor" ? [feature.z - half - leaf, feature.z + half + leaf] : [feature.z - half, feature.z + half].map((edge) => edge + rearward * leaf);
      return { side, from: feature.z - half, to: feature.z + half, sweptFrom: Math.min(feature.z - half, ...reach), sweptTo: Math.max(feature.z + half, ...reach) };
    }));
    const tolerance = 1e-4;
    const revealKindOf = (a: THREE.Vector3, b: THREE.Vector3) => {
      const inDoorHeight = (p: THREE.Vector3) => p.y >= SIDE_DOOR_OUTLINE_BOTTOM_Y - tolerance && p.y <= SIDE_DOOR_OUTLINE_TOP_Y + tolerance;
      if (!inDoorHeight(a) || !inDoorHeight(b)) return "plain" as const;
      for (const door of doorways) {
        if (Math.sign(a.x) !== door.side || Math.sign(b.x) !== door.side) continue;
        const inside = (p: THREE.Vector3) => p.z >= door.from - tolerance && p.z <= door.to + tolerance;
        if (inside(a) && inside(b)) return Math.max(a.y, b.y) <= SIDE_DOOR_OUTLINE_BOTTOM_Y + tolerance ? "doorwaySill" as const : "doorway" as const;
        if (Math.max(a.z, b.z) > door.sweptFrom + tolerance && Math.min(a.z, b.z) < door.sweptTo - tolerance) return "leafPath" as const;
      }
      return "plain" as const;
    };
    const revealOptions = {
      kindOf: revealKindOf,
      slotFrom: DOOR_LEAF_SLOT.from,
      slotTo: DOOR_LEAF_SLOT.to,
      // 戸口の外の層の塗り：保存車は、腰のクリームの高さでも上から下まで緑（Wikimedia Commons の 2009年の写真、
      // 作者が撮った保存車の写真5）。1969年にどう塗ってあったかは分からない（inferred。2026-12-19 作者が保存車の形を選んだ）。
      doorwayUv: [INTERIOR_LINER_U, bodyPaintTextureV(FRONT_PAINT_SPLIT_Y + 0.3)],
      cavityReach: 0.15,
    };
    // 前面窓の縁には、この共通の小口を張らない：外は車外の壁と戸の枠（buildFrontWindowSash）、内は車内の窓枠が閉じる。
    // 張っていた時は、窓の上で小口がひさしの下の面より 0.6〜2.5 cm 手前に出て、奥の層（内張りの色）がベージュの筋に見えた（2026-12-23）。
    const frontWindowEdgePoints = Object.values(bodyGeometry.userData.frontWindowLoops as Record<number, Array<{ x: number; y: number; z: number }>>).flat();
    const onFrontWindowEdge = (p: THREE.Vector3) => frontWindowEdgePoints.some((q) => Math.abs(p.z - q.z) < 1e-4 && Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) < 1e-4);
    const withoutReveal = (a: THREE.Vector3, b: THREE.Vector3) => (inStepHole(a) && inStepHole(b)) || (onFrontWindowEdge(a) && onFrontWindowEdge(b));
    const reveals = openingRevealGeometries(bodyGeometry, BODY_WALL_THICKNESS, DOORWAY_REVEAL.paintedDepth, wallDirections, withoutReveal, { ...revealOptions, cavitySides: "outer" as const });
    // 小口の内の層（内張りの側）は、内張りと同じ穴から。
    const linerReveals = openingRevealGeometries(linerSource, BODY_WALL_THICKNESS, DOORWAY_REVEAL.paintedDepth, linerDirections, withoutReveal, { ...revealOptions, cavitySides: "inner" as const });
    linerReveals.paint.dispose();
    reveals.inner.dispose();
    linerSource.dispose();
    const wallCavity = addMesh(train, mergeGeometries([reveals.cavity, linerReveals.cavity], false)!, skirtWell, [0, 0, z], [0, 0, 0], `vehicle-wall-cavity-${carIndex + 1}`);
    wallCavity.castShadow = false;
    wallCavity.userData.fittingClass = "opening-reveal";
    const paintReveal = addMesh(train, reveals.paint, bodyMaterial, [0, 0, z], [0, 0, 0], `vehicle-body-reveal-${carIndex + 1}`);
    paintReveal.castShadow = false;
    paintReveal.userData.fittingClass = "opening-reveal";
    const linerReveal = addMesh(train, linerReveals.inner, linerRevealMaterial, [0, 0, z], [0, 0, 0], `vehicle-interior-reveal-${carIndex + 1}`);
    linerReveal.castShadow = false;
    linerReveal.userData.fittingClass = "opening-reveal";
    interiorLiner.castShadow = false;
    interiorLiner.userData.partClass = provisionalInteriorContract.partClass;
    interiorLiner.userData.materialId = provisionalInteriorContract.id;
    interiorLiner.userData.provisional = true;
    // 影マップでは外板と内張りの代わりにこれを描く。影を受ける
    // 面も影マップへ描かれる（syncShadowCasters）ので、外板の castShadow を切るだけでは
    // 何も減らない。分けるのは vehicleShadowPass.ts の splitVehicleShadowLayers。
    bodyShell.userData.shadowFullDetail = true;
    interiorLiner.userData.shadowFullDetail = true;
    const shadowProxy = addMesh(train, createEggBodyGeometry(CAR_BODY_LENGTH, carIndex, "shadow"), shadowProxyMaterial, [0, 0, z], [0, 0, 0], `vehicle-body-shadow-proxy-${carIndex + 1}`);
    shadowProxy.visible = false;
    shadowProxy.userData.shadowProxy = true;
    shadowProxy.userData.partClass = "shadow-proxy";
    const facing = (carIndex === 0 ? -1 : 1) as -1 | 1;
    const well = addMesh(train, createSkirtWellGeometry(facing * (CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS), facing), skirtWell, [0, 0, z], [0, 0, 0], `skirt-well-${carIndex + 1}`);
    well.castShadow = false;
    well.userData.partClass = "skirt-well";
    const noseBaseZ = z + facing * (CAR_BODY_LENGTH / 2);
    // The nose exterior and its interior liner are no longer separate
    // meshes: createEggBodyGeometry's taper rings now extend the swept
    // bodyGeometry (added above as bodyShell/interiorLiner) all the way to
    // the nose tip, so those two meshes already cover this area.

    ([-1, 1] as const).forEach((side) => {
      // 運転台脇窓。ガラスは実物どおり平らな板で、外板の
      // 開口の縁から作る。縁取りの帯が外板の開口の縁とガラスの縁のあいだを埋める。
      const quarterLoop = (bodyGeometry.userData.quarterWindowLoops as Record<number, Array<{ x: number; y: number; z: number }>>)[side];
      const stationOf = (point: { z: number }) => facing * (facing * (CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS) - point.z);
      const quarterYs = quarterLoop.map((point) => point.y);
      const lowY = Math.min(...quarterYs);
      const highY = Math.max(...quarterYs);
      const feet = quarterLoop.filter((point) => Math.abs(point.y - lowY) < 1e-9).sort((p, q) => stationOf(p) - stationOf(q));
      const apexPoint = quarterLoop.find((point) => Math.abs(point.y - highY) < 1e-9)!;
      const quarterParts = buildQuarterGlass({
        outerLoop: quarterLoop,
        corners: [feet[0], apexPoint, feet[feet.length - 1]],
        side,
        recess: CAB_QUARTER_GLASS_RECESS,
        thickness: CAB_QUARTER_GLASS_THICKNESS,
      });
      const quarterReveal = addMesh(train, meshArraysGeometry(quarterParts.reveal), greenPaint, [0, 0, z]);
      quarterReveal.castShadow = false;
      quarterReveal.userData.partClass = "cab-quarter-reveal";
      // 車内側の枠（cab.sideWindowFrame）：ガラスの縁から開口の小口を覆って内張りの面まで出て、丸い縁が立つ。
      // 内張りの面は、内張りの頂点（外板の頂点と同じ並び）のうち窓のまわりの点から読む。
      const linerPosition = interiorLiner.geometry.getAttribute("position");
      // 枠の下は平らな座（ガラスに平行な1枚の面）。枠の縁は平らな面なので、曲がった内張りの上に置くと、縁の外の小口の
      // 見える高さが0から数 cm まで変わり、とがった三角に見えた（2026-11-13 セルフレビュー）。座は、内張りの面の式
      // （cabSideWallTarget の平らな面）そのもの。2026-12-22 までは、ここでメッシュの頂点だけを座へ寄せていた。
      const quarterStations = quarterLoop.map(stationOf);
      const [stationFrom, stationTo] = [Math.min(...quarterStations) - 0.15, Math.max(...quarterStations) + 0.15];
      const quarterWall: Array<{ x: number; y: number; z: number }> = [];
      for (let i = 0; i < linerPosition.count; i += 1) {
        const point = { x: linerPosition.getX(i), y: linerPosition.getY(i), z: linerPosition.getZ(i) };
        const station = stationOf(point);
        if (point.x * side > 0.7 && station > stationFrom && station < stationTo && point.y > lowY - 0.15 && point.y < highY + 0.15) quarterWall.push(point);
      }
      const quarterFrameGeometry = meshArraysGeometry(buildQuarterInnerFrame({
        corners: [feet[0], apexPoint, feet[feet.length - 1]],
        planeNormal: quarterParts.planeNormal,
        glassInnerOffset: quarterParts.planeOffset - CAB_QUARTER_GLASS_THICKNESS,
        wall: quarterWall,
        section: interiorLayout.cab.sideWindowFrame,
      }));
      // 壁と同じ塗り（穴の小口の奥と同じ材質で、内張りの塗り分けの絵を内張りと同じ決まりで引く。写真 で
      // 枠は壁と同じ灰）。面は窓の内と車内へ向く表だけを描く。
      const framePosition = quarterFrameGeometry.getAttribute("position");
      const frameUvs = new Float32Array(framePosition.count * 2);
      for (let i = 0; i < framePosition.count; i += 1) {
        const driverSide = isCabDriverSideLiner(stationOf({ z: framePosition.getZ(i) }), (carIndex === 0 ? -1 : 1) * framePosition.getX(i));
        frameUvs[i * 2] = driverSide ? INTERIOR_LINER_CAB_U : INTERIOR_LINER_U;
        frameUvs[i * 2 + 1] = bodyPaintTextureV(framePosition.getY(i));
      }
      quarterFrameGeometry.setAttribute("uv", new THREE.BufferAttribute(frameUvs, 2));
      quarterFrameGeometry.setAttribute("uv1", new THREE.BufferAttribute(frameUvs, 2));
      const quarterFrame = addMesh(train, quarterFrameGeometry, linerRevealMaterial, [0, 0, z], [0, 0, 0], `cab-quarter-frame-${carIndex + 1}-${side < 0 ? "left" : "right"}`);
      quarterFrame.castShadow = false;
      quarterFrame.userData.partClass = "cab-quarter-frame";
      const quarterPane = addMesh(train, meshArraysGeometry(quarterParts.glass), glass, [0, 0, z]);
      quarterPane.castShadow = false;
      quarterPane.receiveShadow = false;
      quarterPane.userData.partClass = "side-glass";
      quarterPane.userData.materialId = DEHA200_MATERIAL_CONTRACT.sideGlass.id;
      sideFeaturesFor(carIndex, side).forEach((feature) => {
        // 窓も扉も、外板そのものの点ごとの絞りを渡す。先頭部の絞り区間の客窓で部品中心の一定値を
        // 使うと、車内側の窓枠（内張りの面、外板から壁の厚さ）が内張りの裏へ最大14 mm 潜っていた
        // （2026-11-02、壁の厚さ）。平坦区間では絞りは1で変わらない。
        if (feature.kind === "singleDoor" || feature.kind === "doubleDoor") addDoor(side, feature, z + feature.z, (dz, y) => shellScaleAtCarLocalZ(feature.z + dz, facing, y), facing, !sideFeaturesFor(carIndex, side).some((other) => other.kind === "singleDoor"));
        else glazingForFeature(feature).forEach((pane) => addSideGlazing(side, pane.width, pane.height, pane.centerY, z + pane.z, Boolean(feature.guardBar), (dz: number, y: number) => shellScaleAtCarLocalZ(pane.z + dz, facing, y), pane.topRadius));
      });
      // 客窓の脇の柱と、窓の下の桟（wallTrim、DSC02346）：窓の枠の輪のすぐ外に、上の桟の下から床まで立つ灰の細い柱。
      // 対の窓の間の細い柱の所は、1本でふさぐ。窓の下には、柱から柱へ、窓の下の縁のすぐ下を通る横の桟。
      {
        const trim = interiorLayout.wallTrim;
        const railBottomY = interiorLayout.cab.windowHeadRail.bottomY;
        const scaleAt = (lz: number, y: number) => shellScaleAtCarLocalZ(lz, facing, y);
        const wallX = (lz: number, y: number) => bodySideXAt(y) * scaleAt(lz, y) - BODY_WALL_THICKNESS;
        // 横の物（rows が 1：窓の下の桟・戸の脇の横の板）は、上の縁を面取りし、上を向く面を明るく、下を向く面を暗くする。
        // すぐ下の内張りに、影を重ねる。縦の柱は、両脇の内張りに影を重ねる（shadeLimits：その脇に影を伸ばしてよい幅。
        // 客窓の側は、車内側の枠の輪の幅まで）。値は reliefShading。
        const wallShade = new ShadedQuads();
        const strip = (z0: number, z1: number, y0: number, y1: number, proud: number, rows: number, cols: number, fittingClass: string, shadeLimits: [number, number] = [Infinity, Infinity]) => {
          const at = (lz: number, y: number, out: number) => [side * (wallX(lz, y) - out), y, lz];
          const quads = new ShadedQuads();
          const inward = [-side, 0, 0];
          const horizontal = rows === 1;
          const chamfer = horizontal ? Math.min(reliefShading.horizontalTrim.chamferM, proud / 2) : 0;
          const light = reliefShading.topLight;
          const lift = 0.0006;
          for (let r = 0; r < rows; r += 1) {
            const ya = y0 + ((y1 - y0) * r) / rows;
            const yb = y0 + ((y1 - y0) * (r + 1)) / rows;
            for (let c = 0; c < cols; c += 1) {
              const za = z0 + ((z1 - z0) * c) / cols;
              const zb = z0 + ((z1 - z0) * (c + 1)) / cols;
              quads.quad([at(za, ya, proud), at(zb, ya, proud), at(zb, yb - chamfer, proud), at(za, yb - chamfer, proud)], inward);
              if (chamfer > 0) quads.quad([at(za, yb - chamfer, proud), at(zb, yb - chamfer, proud), at(zb, yb, proud - chamfer), at(za, yb, proud - chamfer)], [-side, 1, 0], topLightShade(Math.SQRT1_2, light));
              if (r === 0) quads.quad([at(za, ya, 0), at(zb, ya, 0), at(zb, ya, proud), at(za, ya, proud)], [0, -1, 0], topLightShade(-1, light));
              if (r === rows - 1) quads.quad([at(za, yb, proud - chamfer), at(zb, yb, proud - chamfer), at(zb, yb, 0), at(za, yb, 0)], [0, 1, 0], topLightShade(1, light));
              if (horizontal) {
                const stops = reliefShading.horizontalTrim.underShade;
                for (let n = 0; n < stops.length - 1; n += 1) {
                  const sa = ya - stops[n].atM;
                  const sb = ya - stops[n + 1].atM;
                  wallShade.quad([at(za, sa, lift), at(zb, sa, lift), at(zb, sb, lift), at(za, sb, lift)], inward, [stops[n].shade, stops[n].shade, stops[n + 1].shade, stops[n + 1].shade]);
                }
              }
            }
            quads.quad([at(z0, ya, 0), at(z0, ya, proud), at(z0, yb, proud), at(z0, yb, 0)], [0, 0, -1]);
            quads.quad([at(z1, ya, proud), at(z1, ya, 0), at(z1, yb, 0), at(z1, yb, proud)], [0, 0, 1]);
            if (!horizontal) {
              ([[z0, -1, shadeLimits[0]], [z1, 1, shadeLimits[1]]] as const).forEach(([edge, outward, limit]) => {
                const stops = clipStops(reliefShading.post.sideShade, limit);
                for (let n = 0; n < stops.length - 1; n += 1) {
                  const za = edge + outward * stops[n].atM;
                  const zb = edge + outward * stops[n + 1].atM;
                  wallShade.quad([at(za, ya, lift), at(zb, ya, lift), at(zb, yb, lift), at(za, yb, lift)], inward, [stops[n].shade, stops[n + 1].shade, stops[n + 1].shade, stops[n].shade]);
                }
              });
            }
          }
          addDoorFitting(quads.geometry(), doorInside, z, fittingClass);
        };
        const windows = sideFeaturesFor(carIndex, side)
          .filter((feature) => feature.kind === "window")
          .map((feature) => ({ from: feature.z - feature.width / 2 - trim.frameRingM, to: feature.z + feature.width / 2 + trim.frameRingM }))
          .sort((p, q) => p.from - q.from);
        // 窓の並びを、間に戸の無い組に分ける。
        const doors = sideFeaturesFor(carIndex, side).filter(isDoorFeature);
        const groups: Array<typeof windows> = [];
        windows.forEach((window) => {
          const last = groups[groups.length - 1];
          const previous = last?.[last.length - 1];
          if (previous && !doors.some((door) => door.z > previous.to && door.z < window.from)) last.push(window);
          else groups.push([window]);
        });
        groups.forEach((group) => {
          const posts: Array<[number, number]> = [[group[0].from - trim.postWidthM, group[0].from]];
          for (let k = 0; k < group.length - 1; k += 1) {
            const gap = group[k + 1].from - group[k].to;
            if (gap <= trim.postWidthM * 2 + 0.02) posts.push([group[k].to, group[k + 1].from]);
            else posts.push([group[k].to, group[k].to + trim.postWidthM], [group[k + 1].from - trim.postWidthM, group[k + 1].from]);
          }
          const end = group[group.length - 1].to;
          posts.push([end, end + trim.postWidthM]);
          // 柱の脇の影は、客窓の側では車内側の枠の輪の幅まで（その先は窓の穴）。
          const beside = (edge: number, which: "from" | "to") => (group.some((window) => Math.abs(window[which] - edge) < 1e-6) ? trim.frameRingM : Infinity);
          posts.forEach(([z0, z1]) => strip(z0, z1, INTERIOR_FLOOR_TOP_Y, railBottomY, trim.postProudM, 24, 1, "side-window-post", [beside(z0, "to"), beside(z1, "from")]));
          const sillTop = SIDE_WINDOW_CENTER_Y - SIDE_WINDOW_CLEAR_HEIGHT / 2 - trim.sillRailTopBelowOpeningM;
          const z0 = posts[0][0];
          const z1 = posts[posts.length - 1][1];
          strip(z0, z1, sillTop - trim.sillRailHeightM, sillTop, trim.sillRailProudM, 1, Math.max(1, Math.ceil((z1 - z0) / 0.15)), "side-window-sill-rail");
          // 両開き戸の脇の柱と、窓の脇の柱の間の板には、窓の下の桟と同じ高さに、横の薄い板が通る（wallTrim.panelBatten）。
          // 戸の脇の柱から、板、窓の下の桟へ、線が1本につながる。
          const jamb = interiorLayout.doorwayInnerOpening.jambPost.widthM;
          doors.filter((door) => door.kind === "doubleDoor").forEach((door) => {
            const before = door.z - door.width / 2 - jamb;
            const after = door.z + door.width / 2 + jamb;
            const batten = trim.panelBatten;
            // 板は段（凸）だけで作る。縁に線は描かない（2026-12-22 作者：実物は凸凹が入るだけで、線を描くと
            // 面に絵を描いたように見える）。段は、上の縁の明るさと、下の影で見せる（strip、deha200Relief.ts）。
            const battenWithEdges = (from: number, to: number) => {
              const cols = Math.max(1, Math.ceil((to - from) / 0.15));
              strip(from, to, sillTop - trim.sillRailHeightM, sillTop, batten.proudM, 1, cols, "door-side-panel-batten");
            };
            if (z0 - after > 0.01 && z0 - after < batten.maxSpanM) battenWithEdges(after, z0);
            if (before - z1 > 0.01 && before - z1 < batten.maxSpanM) battenWithEdges(z1, before);
          });
        });
        addContactShade(wallShade, z);
      }
    });

    // The windscreen apertures are cut from the same continuous front skin.
    // Two recessed, finite-thickness planes meet symmetrically at D-VEH-CL;
    // the skin between them is the uninterrupted centre pillar.
    ([-1, 1] as const).forEach((paneSide) => {
      const pane = addMesh(train, createFrontPaneGeometry(facing, paneSide, -FRONT_GLASS_RECESS), frontGlass, [0, 0, noseBaseZ], [0, 0, 0], `front-glass-${carIndex + 1}-${paneSide < 0 ? "left" : "right"}`);
      pane.castShadow = false;
      pane.receiveShadow = false;
      pane.userData.partClass = "front-glass";
      pane.userData.materialId = DEHA200_MATERIAL_CONTRACT.frontGlass.id;
      // 車外の戸の枠と外板のへこみ（FRONT_WINDOW_SASH）：外板の開口の丸い縁 → 壁 → すき間 → 平らな戸の枠 → ゴム → ガラス。
      // 外の輪は外板の開口の縁と同じ点なので、外板との間に隙間ができない。
      const toShell = (point: { x: number; y: number; z: number }) => ({ x: point.x, y: point.y, z: facing * (CAR_BODY_LENGTH / 2 + point.z) });
      const paneNormal = frontWindowPlaneNormal(paneSide);
      // 輪郭の隅は 90° を 12 に割る（R 4.4 cm で弦 約 6 mm。5 つでは、丸い縁の光る所に面の折れが見えた）。
      const sashLoop = (offsets: FrontWindowEdgeOffsets, radius: number) => frontWindowOffsetLoop3D(paneSide, offsets, radius, 12).map(toShell);
      const inward = (offsets: FrontWindowEdgeOffsets, by: number): FrontWindowEdgeOffsets => ({ pillar: offsets.pillar - by, outer: offsets.outer - by, top: offsets.top - by, bottom: offsets.bottom - by });
      const sashArrays = buildFrontWindowSash({
        outerLoop: (bodyGeometry.userData.frontWindowLoops as Record<number, Array<{ x: number; y: number; z: number }>>)[paneSide],
        outlineLoop: sashLoop(FRONT_WINDOW_SASH.ridge, FRONT_WINDOW_SASH.wallCornerRadiusM + FRONT_WINDOW_SASH.lipM),
        skinPointAlong: (onPlane, direction) => toShell(frontWindowSkinPointAlong(paneSide, { x: onPlane.x, y: onPlane.y, z: facing * onPlane.z - CAR_BODY_LENGTH / 2 }, { x: direction.x, y: direction.y, z: facing * direction.z })),
        wallLoop: sashLoop(FRONT_WINDOW_SASH.wall, FRONT_WINDOW_SASH.wallCornerRadiusM),
        bandLoop: sashLoop(inward(FRONT_WINDOW_SASH.plate, -FRONT_WINDOW_SASH.gapM), FRONT_WINDOW_SASH.plateCornerRadiusM + FRONT_WINDOW_SASH.gapM),
        plateLoop: sashLoop(FRONT_WINDOW_SASH.plate, FRONT_WINDOW_SASH.plateCornerRadiusM),
        rubberLoop: sashLoop(inward(FRONT_WINDOW_SIGHT_INSET, -FRONT_WINDOW_SASH.rubberM), FRONT_WINDOW_SIGHT_CORNER_RADIUS + FRONT_WINDOW_SASH.rubberM),
        sightLoop: sashLoop(FRONT_WINDOW_SIGHT_INSET, FRONT_WINDOW_SIGHT_CORNER_RADIUS),
        planeNormal: { x: paneNormal.x, y: paneNormal.y, z: facing * paneNormal.z },
        glassRecess: FRONT_GLASS_RECESS,
        plateEdge: FRONT_WINDOW_SASH.plateEdgeM,
      });
      const frameArrays = sashArrays.paint;
      // 継ぎ足した外板の面：外板と同じ材質・同じ塗りの行（緑）・外板の面の向き。外板の続きに見える。
      {
        const skin = meshArraysGeometry(sashArrays.patch);
        const at = skin.getAttribute("position");
        const shellUv = bodyGeometry.getAttribute("uv");
        const shellAt = bodyGeometry.getAttribute("position");
        const shellNormal = bodyGeometry.getAttribute("normal");
        const nearestShellVertex = (index: number) => {
          let nearest = 0;
          let best = Infinity;
          const [x, y, z] = [at.getX(index), at.getY(index), at.getZ(index)];
          // 外の輪は外板の頂点と同じ点なので、重なる点が見つかれば、それより近い点は無い。
          for (let i = 0; i < shellAt.count && best > 0; i += 1) {
            const dz = shellAt.getZ(i) - z;
            if (Math.abs(dz) > best) continue;
            const d = Math.hypot(shellAt.getX(i) - x, shellAt.getY(i) - y, dz);
            if (d < best) { best = d; nearest = i; }
          }
          return nearest;
        };
        const greenRow = shellUv.getY(nearestShellVertex(0));
        const uvs: number[] = [];
        const normals: number[] = [];
        // 外の輪（外板の開口の縁と同じ点）の面の向きは、外板のその頂点の向きをそのまま使う。外板の頂点の向きは、まわりの
        // 三角形から出した物で、開口の縁では式の向きと少し違う：式の向きを使うと、継ぎ目に沿って明るさが切り替わり、窓の下に
        // 開口の形（角の丸い四角）がうっすら見えた。内の輪は、外板の式の向き。
        const shellLoopCount = (bodyGeometry.userData.frontWindowLoops as Record<number, Array<unknown>>)[paneSide].length;
        for (let i = 0; i < at.count; i += 1) {
          uvs.push(at.getZ(i) / CAR_BODY_LENGTH + 0.5, greenRow);
          if (i < shellLoopCount) {
            const vertex = nearestShellVertex(i);
            normals.push(shellNormal.getX(vertex), shellNormal.getY(vertex), shellNormal.getZ(vertex));
          } else normals.push(...noseSurfaceNormalAt(facing, at.getX(i), at.getY(i)));
        }
        skin.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
        skin.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
        const skinMesh = addMesh(train, skin, bodyMaterial, [0, 0, z], [0, 0, 0], `front-window-skin-${carIndex + 1}-${paneSide < 0 ? "left" : "right"}`);
        skinMesh.castShadow = false;
        skinMesh.userData.partClass = "front-window-frame";
      }
      const flipped = (arrays: MeshArrays): MeshArrays => ({ positions: arrays.positions, indices: arrays.indices.map((_, i, all) => all[i - (i % 3) + 2 - (i % 3)]) });
      for (const [arrays, material, name] of [[sashArrays.gap, frontSashGapMaterial, "gap"], [sashArrays.rubber, greenPaint, "glazing"], [flipped(sashArrays.rubber), frontFrameBackMaterial, "glazing-back"]] as const) {
        const part = addMesh(train, meshArraysGeometry(arrays), material, [0, 0, z], [0, 0, 0], `front-window-${name}-${carIndex + 1}-${paneSide < 0 ? "left" : "right"}`);
        part.castShadow = false;
        part.receiveShadow = false;
        part.userData.partClass = "front-window-frame";
      }
      // 裏の面も張る（2026-11-12）。前面窓は平面でV字なので、運転台から柱のすぐ脇のガラスを通して前を
      // 見ると、視線はガラスの外の面でガラスの縁より柱の側へ出て、この枠の裏に当たる。裏が無いと、
      // そこから外が見えた（実物では窓枠の裏が見える）。
      // 裏は車内の窓枠と同じ灰（外の緑の塗りは裏へ回らない）。
      const backFaces = frameArrays.indices.map((_, i, all) => all[i - (i % 3) + 2 - (i % 3)]);
      const frameBack = addMesh(train, meshArraysGeometry({ positions: frameArrays.positions, indices: backFaces }), frontFrameBackMaterial, [0, 0, z], [0, 0, 0], `front-window-frame-back-${carIndex + 1}-${paneSide < 0 ? "left" : "right"}`);
      frameBack.castShadow = false;
      frameBack.receiveShadow = false;
      frameBack.userData.partClass = "front-window-frame";
      const frame = addMesh(train, meshArraysGeometry(frameArrays), greenPaint, [0, 0, z], [0, 0, 0], `front-window-frame-${carIndex + 1}-${paneSide < 0 ? "left" : "right"}`);
      frame.castShadow = false;
      frame.receiveShadow = false;
      frame.userData.partClass = "front-window-frame";
    });
    // 前照灯、標識灯・尾灯の筒、額の屋根の色、取手、裾の蓋、ワイパー（deha200FrontFittings.ts、
    // 2026-10-22・23）。
    // 前面の座標の x は向かって右が正なので、第1車体（facing −1）は y軸まわりに180°回す。
    const frontFittings = createFrontFittings(
      {
        paintAt: (x, y) => (nosePaintRegionAt(x, y) === "cream" ? lampCollarCream : greenPaint),
        roof: foreheadRoofPaint,
        metal: silver,
        tailLens,
        markerLens,
        headlampGlass,
        headlampReflector,
        headlampBulb,
        dark,
        connectionBoardFace: routePanel,
        connectionBoardFrame: lampCollarCream,
      },
      ([-1, 1] as const).flatMap((lampSide) => [
        { x: lampSide * FRONT_LAMP_UPPER.x, y: FRONT_LAMP_UPPER.y, length: FRONT_FITTINGS.lampPod.upperLength },
        { x: lampSide * FRONT_LAMP_LOWER.x, y: FRONT_LAMP_LOWER.y, length: FRONT_FITTINGS.lampPod.lowerLength },
      ]),
      // 連結板は向かって右（前面の座標で x > 0）。
      { x: Math.abs(FRONT_CONNECTION_BOARD.centerX), y: FRONT_CONNECTION_BOARD.centerY, width: FRONT_CONNECTION_BOARD.width, height: FRONT_CONNECTION_BOARD.height },
    );
    frontFittings.position.set(0, 0, noseBaseZ);
    if (facing < 0) frontFittings.rotation.y = Math.PI;
    addFlattenedParts(train, frontFittings, facing < 0 ? "front" : "rear");
    // Reference photographs show applied numerals (no green backing panel)
    // and two shallow cream boards. Project every vertex onto the nose skin so
    // neither board floats away from the compound curve in oblique views.
    const fleetNumberX = facing < 0 ? FRONT_FLEET_NUMBER.centerX : -FRONT_FLEET_NUMBER.centerX;
    addMesh(train, createFlatFrontPanelGeometry(facing, fleetNumberX, FRONT_FLEET_NUMBER.centerY, fleetNumber.width, fleetNumber.height, 0.012), fleetNumber.material, [0, 0, noseBaseZ]);
    addMesh(train, createFlatFrontPanelGeometry(
      facing,
      FRONT_DESTINATION_BOARD.centerX,
      FRONT_DESTINATION_BOARD.centerY,
      FRONT_DESTINATION_BOARD.width,
      FRONT_DESTINATION_BOARD.height,
      0.035,
    ), destinationPanel, [0, 0, noseBaseZ]);
    // 排障器（deha200Lifeguard.ts）。旧来の高さ0.64 mの横棒は鼻先の中に埋もれた仮置きで、
    // 形式図にも写真にも無い（2026-10-20に外した）。
    train.add(createLifeguard(greenPaint, facing, noseBaseZ + facing * NOSE_LOWER_RADIUS));
    // 側面の車番と社紋（SIDE_MARKINGS）。形式図の側（side −1）では第2車体に車番・第1車体に
    // 社紋、反対側は180°回転で入れ替わる。
    // 2026-10-28 作者指示：社紋「T.K.K.」は商標に触れるおそれがあるので、いったん描かない（位置の
    // 値 SIDE_MARKINGS.monogramStationFromTip は形式図の記録として残す）。
    ([-1, 1] as const).forEach((side) => {
      const showsNumber = (side < 0) === (carIndex === 1);
      if (!showsNumber) return;
      const panel = sideNumber;
      const station = SIDE_MARKINGS.carNumberStationFromTip;
      const markingZ = noseBaseZ + facing * NOSE_LOWER_RADIUS - facing * station;
      addMesh(train, createSideDecalGeometry(side, panel.width, panel.height, SIDE_MARKINGS.centerY, 0.003), panel.material, [0, 0, markingZ]).userData.partClass = "side-marking";
    });
  });

  // 走り装置（deha200Running.ts）：TS-302は内側台車で円板車輪が外へ見え、TS-501は1軸。
  // 車輪は外側の面を外へ向けて置き、左右で回す向きをそろえる。
  const runningMaterials = createRunningMaterials();
  const addWheel = (parts: THREE.Object3D[], holes: number, x: number, z: number) => {
    const wheel = createWheel(holes, runningMaterials);
    wheel.position.set(x, WHEEL_CENTER_Y, z);
    wheel.rotation.set(0, 0, Math.sign(x) * Math.PI / 2);
    wheel.userData.rollSign = Math.sign(x);
    wheel.castShadow = true;
    wheel.receiveShadow = true;
    train.add(wheel);
    parts.push(wheel);
    wheelMeshes.push(wheel);
  };
  // TS-302: two powered two-axle bogies at the vehicle ends (1,500 mm wheelbase).
  [-BOGIE_CENTER_OFFSET, BOGIE_CENTER_OFFSET].forEach((bogieZ) => {
    const bogieParts = bogieZ < 0 ? frontBogieParts : rearBogieParts;
    const ts302 = createTs302Frame(runningMaterials);
    ts302.position.set(0, 0, bogieZ);
    train.add(ts302);
    bogieParts.push(ts302);
    [-TS302_WHEELBASE / 2, TS302_WHEELBASE / 2].forEach((axleOffset) => {
      [-WHEEL_CENTER_X, WHEEL_CENTER_X].forEach((x) => addWheel(bogieParts, TS302_WHEEL_DISC_HOLES, x, bogieZ + axleOffset));
    });
  });
  // TS-501: the historically unusual single-axle articulated bogie.
  const ts501 = createTs501Frame(runningMaterials);
  train.add(ts501);
  centerBogieParts.push(ts501);
  [-WHEEL_CENTER_X, WHEEL_CENTER_X].forEach((x) => addWheel(centerBogieParts, TS501_WHEEL_DISC_HOLES, x, 0));

  // The drawing and photographs show a grey flexible hood around the complete
  // articulation perimeter. It stays inside the body section and masks the
  // open joint; the former cream interior sill no longer bridges the gap as an
  // exposed white bar.
  // 2026-10-08、作者が撮った保存車の写真5・6と1969年のSassy 0117に合わせ、蛇腹の輪から、両端の
  // 枠の間に垂れる灰色の布の幌へ改めた（deha200Exterior.ts）。枠は両車体の端に
  // 付くので、ribとして両車体のposeの間を補間する。
  // 布は両車体の妻板（車端 ±0.3）の間いっぱい（旧0.56では妻板との間に隙間が残り、中が覗けた）。
  bellowsParts.push(addMesh(train, createBellowsCanvasGeometry(0.6), bellows, [0, 0, 0]));
  // 端の枠は妻板の外側の面（車端 ±0.3）に付く。
  [-0.287, 0.287].forEach((z) => {
    // 端の枠は車体の縁のすぐ内側（作者が撮った保存車の写真5、REF-VEH-DEHA200-INTERIOR-LAYOUT の bellows.scaleNote）。
    bellowsParts.push(addMesh(train, bellowsFrameGeometry(0.026), bellowsRib, [0, 0, z]));
  });
  // 連接の心皿。渡り板（床面）より下に収める。
  // 2026-10-28：旧来は中心0.5 mで上端が0.64 mになり、床（0.59 m）を突き抜けて連接部の床の中央に
  // 出っ張っていた。床板の下（上端0.57 m）へ下げる。
  centerBogieParts.push(addMesh(train, new THREE.CylinderGeometry(0.14, 0.14, 0.28, 18), silver, [0, INTERIOR_FLOOR_TOP_Y - 0.02 - 0.14, 0], [Math.PI / 2, 0, 0]));
  createRoofEquipment(train, dark, silver);

  // Split the formerly rigid model into independently posed assemblies.  The
  // two body groups pivot at D-VEH-ART (the origin); each end-bogie group has
  // its own pivot at the corresponding TS-302 centre.
  const frontCar = new THREE.Group();
  const rearCar = new THREE.Group();
  const frontBogie = new THREE.Group();
  const centerBogie = new THREE.Group();
  const rearBogie = new THREE.Group();
  const bellowsAssembly = new THREE.Group();
  frontCar.name = "vehicle-front-body-articulated";
  rearCar.name = "vehicle-rear-body-articulated";
  frontBogie.name = "bogie-front-ts302";
  centerBogie.name = "bogie-center-ts501";
  rearBogie.name = "bogie-rear-ts302";
  bellowsAssembly.name = "articulation-bellows";
  frontBogie.position.z = -BOGIE_CENTER_OFFSET;
  rearBogie.position.z = BOGIE_CENTER_OFFSET;

  const frontBogieSet = new Set(frontBogieParts);
  const rearBogieSet = new Set(rearBogieParts);
  const centerBogieSet = new Set(centerBogieParts);
  const bellowsSet = new Set(bellowsParts);
  [...train.children].forEach((part) => {
    let assembly: THREE.Group;
    if (frontBogieSet.has(part)) assembly = frontBogie;
    else if (rearBogieSet.has(part)) assembly = rearBogie;
    else if (centerBogieSet.has(part)) assembly = centerBogie;
    else if (bellowsSet.has(part)) assembly = bellowsAssembly;
    else if (part.userData.bodyAssembly === "front") assembly = frontCar;
    else if (part.userData.bodyAssembly === "rear") assembly = rearCar;
    else assembly = part.position.z < 0 ? frontCar : rearCar;
    train.remove(part);
    // Convert the already-authored train-local coordinate into the bogie's
    // pivot-local coordinate. Body and articulation pivots remain at z=0.
    part.position.z -= assembly.position.z;
    assembly.add(part);
  });
  train.add(frontCar, rearCar, frontBogie, centerBogie, rearBogie, bellowsAssembly);
  train.userData.wheels = wheelMeshes;
  train.userData.frontCar = frontCar;
  train.userData.rearCar = rearCar;
  train.userData.frontBogie = frontBogie;
  train.userData.centerBogie = centerBogie;
  train.userData.rearBogie = rearBogie;
  train.userData.bellowsAssembly = bellowsAssembly;
  train.userData.bellowsSleeve = bellowsParts[0];
  train.userData.bellowsRibs = bellowsParts.slice(1);
  train.userData.canonicalViews = CANONICAL_VEHICLE_VIEWS;
  train.userData.cabEye = D_VEH_EYE;
  train.userData.cabClearVolume = CAB_CLEAR_VOLUME;
  train.userData.frontGlassContract = DEHA200_MATERIAL_CONTRACT.frontGlass;
  train.traverse((object) => {
    if (!object.userData.partClass) object.userData.partClass = "vehicle-part";
  });
  return train;
}

/**
 * 組み立てた部品の group を、車体の直下の部品へほどいて足す。描画のまとめ
 * （vehicleRenderMerge.ts）は車体の group の直下の部品だけを材質ごとに1つにするので、
 * group のままだと部品の数だけ draw call が増える（2026-10-23、前面の灯と取手で
 * 追尾視点 +726、運転席 +1,004 だった）。group の置き方は geometry へ焼き込み、元の
 * partClass は fittingClass に残す。
 */
export function addFlattenedParts(train: THREE.Object3D, group: THREE.Object3D, bodyAssembly: "front" | "rear") {
  group.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) meshes.push(object);
  });
  meshes.forEach((mesh) => {
    mesh.geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    mesh.removeFromParent();
    mesh.position.set(0, 0, 0);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.set(1, 1, 1);
    if (mesh.userData.partClass) mesh.userData.fittingClass = mesh.userData.partClass;
    delete mesh.userData.partClass;
    mesh.userData.bodyAssembly = bodyAssembly;
    train.add(mesh);
  });
}

