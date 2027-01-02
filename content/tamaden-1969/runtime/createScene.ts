// 場面を組む（createScene）。中身は目次で、年代の層は layers/、共有の材質は sceneMaterials.ts、
// 恒久の路盤は routeBed.ts、版の切り替えは editionChange.ts にある。
// ここに残るのは、場面の器・空と霧・光・自列車と他列車の器・架線・照合用の層など、両方の版で共有する物。

import * as THREE from "three";
import { BODY_MAX_HALF_WIDTH, D_VEH_EYE } from "./deha200Geometry";
import { INTERIOR_FLOOR_THICKNESS_M, INTERIOR_FLOOR_TOP_Y } from "./deha200Interior.ts";
import { createBodyPaintFlatTexture } from "./proceduralTextures";
import { answered } from "./answerLimit.ts";
import { loadKtx2Texture } from "./compressedTextures.ts";
import { preloadBakedTextures } from "./bakedTextures.ts";
import { relabelFleetNumber } from "./deha200Body";
import { WORLD_ENVIRONMENT_INTENSITY, type SurfaceDetail } from "./sceneShared";
import { OTHER_TRAIN_DRAWN_MAX, createOtherTrainLodRig, mergeOtherTrainBodies, stripOtherTrainUnit } from "./otherTrainLod";
import { DEHA200_MATERIAL_CONTRACT } from "./deha200Materials";
import {
  ROUTE_LENGTH,
  SPINE_LENGTH,
  SHARED_TRACK_START,
  STOPS,
  trackCentreSpacing_m,
  TRAIN_TRACK_OFFSET,
  elevationFor,
  routeX,
  routeZ,
} from "./tamadenRoute";
import { buildLayer, worldLayersFor } from "./worldLayers.ts";
import { warmPackageUrl, warmTileIndexUrls, warmTileUrls, type WarmTileIndex } from "./editionWarm.ts";
import {
  SUN_DIRECTION,
  createNodeAtmosphere,
  createNodeRenderer,
  createPostProcessing,
  createSceneLights,
} from "./renderPipeline.ts";
import { resetStartupLoads, type LoadSegmentId } from "./loadingProgress.ts";
import type { TrafficUpdate } from "./periodTrafficLayer.ts";
import { bodyMountedShadowParts, splitVehicleShadowLayers, VIEW_ONLY_LAYER } from "./vehicleShadowPass.ts";
import { dataUrl } from "./dataUrl.ts";
import { mergeOwnTrain } from "./ownTrainMerge.ts";
import { mergeStaticVehicleParts } from "./vehicleRenderMerge.ts";
import { addVehicleLookMask } from "./vehicleLookMask.ts";
import { releaseArraysAfterUpload, releasesArrays } from "./gpuOnlyGeometry.ts";
import { deviceKindStore } from "./deviceBudget.ts";
import { loadTrain } from "./trainAsset.ts";
import { OTHER_TRAIN_RENDER_POOL } from "./trainService.ts";
import { arraysReadByDrape, drapePaintMesh, drapeStreetRail, FOOTWAY_NAME, ROAD_SURFACE_NAME, RoadSurfaceIndex, type StreetRail } from "./roadPaintDrape.ts";
import { buildSidewalkGuardrails, guardrailMaterialFor } from "./streetGuardrails.ts";
import { disposeAfterRender } from "./disposeAfterRender.ts";
import { replaceReusingInstanced } from "./instancedReuse.ts";
import { createRevealGate } from "./revealGate.ts";
import { createEditionChange } from "./editionChange.ts";
import { createSceneMaterials, PAVING_SUN_TINT } from "./sceneMaterials.ts";
import { DEDICATED_BED_HALF_WIDTH_M, buildRouteBed } from "./routeBed.ts";
import type { WorldLayerSpec } from "./worldLayers.ts";
import { SCENARIO_RUNTIME_PROFILES, scenarioProfile, type ScenarioId } from "./scenarioRuntime";
import { SHIBUYA_TERMINAL } from "./terminalDatum";
import { TERMINAL_WIRE_BREAKS_M, contactWireHeightAt, pantographLoweringAt } from "./terminalContactWire.ts";
import { PANTOGRAPH_MATERIAL_NAME } from "./deha200Pantograph.ts";
import type { IntersectionAsset } from "./worldAssetTypes";
import { CONTACT_LINE_POLE_KERB_SETBACK_M, createContactLine } from "./contactLine.ts";
import { CONTACT_LINE_ANCHORS } from "./contactLineAnchors.ts";
import { createUtilityLines, contactLinePoleBlocked, planStreetLamps, planUtilityPoles, utilityPoleCandidatePoints } from "./utilityLines.ts";
import { createStreetLights } from "./linesideFittings";
import { RAIL_TOP_Y } from "./trackGeometry.ts";
import { createEnclosureVeil, drawAfterTrackTrace, installNodeSightAids, type PinnedLook, type SightAids, type TrackTrace } from "./modernSightAids";
import type { AsyncLink } from "./webglAsyncLink";
import { loadOsmReference, OSM_REFERENCE_CLASSES, loadCorridorPackage, makeHeightSampler } from "./corridorFabric";
import { worldPoint, orientLocalZ, kerbOffsetAt } from "./routeFrame";
import {
  PRIVATE_TRACK_SPAN_WIRE_FROM_M,
  PRIVATE_TRACK_PORTALS_M,
  PRIVATE_TRACK_PORTAL_HALF_SPAN_M,
  PRIVATE_TRACK_SINGLE_POLE_OFFSET_M,
  PRIVATE_TRACK_PORTAL_DETAIL,
  isPrivateTrackPortalAt,
  corridorSouthLateralM,
} from "./sites/shibuya1969";
import { buildElevated2025Layer } from "./layers/elevated2025";
import { buildBuildings2025Layer } from "./layers/buildings2025";
import { buildAssets1969Layer, prepareAssets1969Layer, type Assets1969Preparation } from "./layers/assets1969";
import { createSafetyZones } from "./safetyZones.ts";
import { mergeStaticParts } from "./staticPartMerge.ts";
import { lod1HiddenIds, type EditionLayerContext, type PortalFadeOptions } from "./layers/editionLayerContext";
import { buildLandmarks2025Layer } from "./layers/landmarks2025";
import { buildLandmarksFar2025Layer } from "./layers/landmarksFar2025";
import { buildFabric2025Layer } from "./layers/fabric2025";
import { buildCorridorFabricLayer } from "./layers/corridorFabricLayer";
import { cloneArticulatedUnit, freezeStaticVehicleTransforms } from "./articulatedUnit.ts";
import { CAMERA_FAR_M } from "./cameraControls";

/** 2025年版で、当時あったが今は無い架線の不透明度。 */
const CONTACT_LINE_GHOST_OPACITY = 0.35;

/**
 * 空の色を使った霧の値（nodeSkyFog.ts が毎 frame 読む）。1つの物を全体で共有するので、
 * 変えれば場面全体に一度に効く。
 */
/** 霧の濃さ（FogExp2）。値の理由は worldFogRef の注記。 */
const WORLD_FOG_DENSITY_1969 = 0.00065;
const WORLD_FOG_DENSITY_2025 = 0.00018;
const SKY_FOG_UNIFORMS = {
  // Haze thins with height. 0.011 per metre halves it about every 63 m, so a
  // view down the street collects noticeably more of it than one over the
  // rooftops — which is the depth cue a constant-density fog cannot give.
  fogHeightFalloff: { value: 0.011 },
  // The height the density is quoted at. The corridor's ground sits between
  // roughly 12 m (大橋) and 36 m (上通) in world Y, so this is the low end of
  // the route rather than sea level.
  fogBaseHeightM: { value: 12 },
};

/**
 * Triplanar surface detail, in metres, on top of whatever the material already
 * has.
 *
 * The corridor's flatness is not a polygon count problem — the world is
 * already several million triangles. It is that every large surface carries
 * one albedo and one roughness across its whole area, and a real wall or road
 * does not. What separates a photograph from a render at this distance is that
 * variation, so this adds it as a multiplier over the existing material rather
 * than as a replacement for it.
 *
 * Projection is triplanar in world space rather than by UV because the things
 * that need it most are the instanced buildings: they are unit boxes scaled
 * per instance, so their own UVs stretch with the instance and a window would
 * come out a different size on every building. Projecting in world space fixes
 * the tile at a real width no matter what the instance scale is.
 *
 * The geometric normal comes from screen-space derivatives of the world
 * position, which avoids depending on `vNormal` being present and gives the
 * faceted normal — which is what the blend wants anyway.
 *
 * 載せ方は TSL のノード（nodeMaterialHooks.ts の applySurfaceDetailNodes）。
 */
function withSurfaceDetail<T extends THREE.Material>(material: T, detail: SurfaceDetail): T {
  nodeHooks?.applySurfaceDetailNodes(material, detail);
  return material;
}

/** 三角屋根の面（瓦と金属の板）の模様を付ける（nodeMaterialHooks.ts の applyRoofNodes）。 */
function withRoofSurface<T extends THREE.Material>(material: T, spec: { map: THREE.Texture; normalMap: THREE.Texture }): T {
  nodeHooks?.applyRoofNodes(material, spec);
  return material;
}

/** 道の舗装に当たる日の光の色。どちらの版でも同じ（sceneMaterials.ts の PAVING_SUN_TINT）。 */
const CARRIAGEWAY_SUN_TINT = { value: new THREE.Vector3(...PAVING_SUN_TINT) };

/** 道の舗装（車道・歩道・縁石・安全地帯の台）の材質に、日の光の黄みの打ち消しを付ける（nodeMaterialHooks.ts の applySunTintNodes）。 */
function withCarriagewaySun<T extends THREE.Material>(material: T): T {
  nodeHooks?.applySunTintNodes(material, CARRIAGEWAY_SUN_TINT);
  return material;
}

/** 差し込み（TSL）。レンダラを起こしたところで読む（three/webgpu と一緒に読むため、動的 import）。 */
let nodeHooks: typeof import("./nodeMaterialHooks.ts") | null = null;
/** WebGL2 経路のときの、リンクを待たない描き方（webglAsyncLink.ts）。それ以外は null。 */
let pipelineLink: AsyncLink | null = null;


/** 対向列車の器の車番（自列車は 204、deha200Body.ts の FLEET_NUMBER）。2026-11-07 作者指示。 */
export const OTHER_TRAIN_FLEET_NUMBERS = ["202", "206"] as const;

/** 対向列車の描く器の数。組み立ての区切り（待ち画面）もこの数で分ける。 */
export const OTHER_TRAIN_POOL_SIZE = Math.min(OTHER_TRAIN_RENDER_POOL, OTHER_TRAIN_DRAWN_MAX);

/** 組み立ての途中で画面を離れた（unmount）ことを、区切りで知らせる。 */
export class SceneBuildCancelled extends Error {}

/**
 * 待ち画面を描かせてから続ける。rAF のあとのタイマーは、その frame を
 * 描いたあとに来る。rAF は背景タブでは来ないので、タイマーだけでも抜ける。
 */
export function yieldToPaint(): Promise<void> {
  return new Promise((resolve) => {
    let frame = 0;
    const timer = window.setTimeout(() => {
      window.cancelAnimationFrame(frame);
      resolve();
    }, 100);
    frame = window.requestAnimationFrame(() => {
      window.clearTimeout(timer);
      window.setTimeout(resolve, 0);
    });
  });
}

/**
 * 場面を組む。スマホ相当では十数秒かかり、その間はメインスレッドが塞がる。
 * 大きな区切り（空と光・街・自列車・対向列車1本ずつ・仕上げ）ごとに `step` を
 * 待ち、待ち画面を描き直させる（B10、2026-10-28）。区切りの中は分けない。
 */
export async function createScene(canvas: HTMLCanvasElement, scenarioId: ScenarioId, step: (segment: LoadSegmentId) => Promise<void>) {
  // 何かを作る前に1度待つ。開発時の StrictMode は effect を作ってすぐ片付けるので、
  // ここで止まれば何も捨てずに済む。
  await step("base");
  resetStartupLoads();
  const activeScenario = scenarioProfile(scenarioId);
  const isHistoricalWorld = activeScenario.edition === "1969";
  const scene = new THREE.Scene();
  // 描画ループが composer.render の直前に1回だけ updateMatrixWorld を呼ぶ。
  scene.matrixWorldAutoUpdate = false;
  // The Sky mesh (added below, once the renderer exists for the PMREM bake)
  // renders the background now; scene.background is only used for the flat
  // neutral color the inspection studio swaps in.
  scene.background = null;
  // The colour is no longer the haze itself — the patched fog chunks take
  // that from the baked sky per direction (installSkyFog). What is left here
  // is a tint over it, near-neutral with a slight warm bias for period smog.
  // Density is now per metre under Beer-Lambert rather than three's squared
  // exponential. Set by eye against the corridor's own sightlines: the far end
  // of 上通 has to stay legible as buildings rather than dissolve, which the
  // straight conversion of the old 0.00165 did not.
  //
  // 1969 is thicker and greyer (2026-10-29). Late-1960s Tokyo was at the
  // height of its smog years (the first photochemical smog warning came in
  // 1970), and the period photographs show it: in Sassy 0112 the
  // blocks 400-600 m down 玉川通り are already washed to half contrast, and
  // the sky sits almost white over the street. 0.00072 put street-level
  // visibility near 7 km at 上通 (height falloff included); 0.0013 brings it
  // to about 3.5-4.5 km (Koschmieder, 3.9 / σ), which keeps 上通's far end
  // legible at 300-400 m while the distance goes grey-brown. The tint leans a
  // little yellow-grey, which is how the haze reads in the one colour frame
  // (東急フォトミュージアム 品番02088001900).
  //
  // 2026-11-08（作者）：両方とも薄くした。1969年は半分（0.0013 → 0.00065、見通し約6 km）、
  // 2025年は4分の1（0.00072 → 0.00018、約22 km）。追尾で通りの奥が白く溶けて、遠くが
  // 見えないため。灰色っぽさの原因は霧ではない（霧を4分の1にしても画面の彩度は
  // 0.13 → 0.14 しか変わらない。11/7 の道玄坂下の写真は 0.25〜0.34）。1969年のスモッグの
  // 向き（黄みの灰色、遠くほど薄い）は残し、濃さだけ下げた。
  const worldFogRef = new THREE.FogExp2(isHistoricalWorld ? 0xf3ecdc : 0xf0f4f6, isHistoricalWorld ? WORLD_FOG_DENSITY_1969 : WORLD_FOG_DENSITY_2025);
  scene.fog = worldFogRef;
  const worldBackground = scene.background;
  const worldFog = scene.fog;

  // ---- portal（すり抜けるものを半透明にする。決まりは 作業のノート（公開していない）） ----
  //
  // 1969年の軌道は現代の建物の中を通る。`portal` として出荷側が印を付けてある
  // （外形が建築限界へ入るか、軌道の点が外形の中にある）。そこを不透明のまま
  // 描くと、電車が箱の中へ潜って外が見えなくなる。
  //
  // 消すのではなく**半透明**にする。「そこに何かが在る」ことと「その向こうに
  // 街がある」ことの両方が要る——消してしまうと、1969年の線形が現代と食い違う
  // という事実そのものが画面から消える。
  //
  // 軌道が中を通る棟は、カメラか電車が近づくほど膜と稜線へ移す（modernSightAids.ts
  // の B1）。軌道の包絡でくり抜いていたころは、外から見ると暗い四角い口が開いて
  // 不自然だった（2026-11-06）。ここでの透け方は2つ。
  //
  //   B. 視線の筒で透かす：カメラと電車の前後の端を結んだ三角からの距離で透かす。電車中心の
  //      球だと、大きな建物では球の外の壁が残って「灰色の箱に丸い泡」になり、
  //      追尾ではカメラと電車のあいだの壁が球の外へ出て肝心の手前が透けない。
  //      カメラの所で細く（3 m）電車の所で太く、画面の上では電車の形に余白を足した
  //      抜けが1つになる。建物も首都高の桁も同じ形で抜く（2026-12-01）。
  //   D. サンプルの覆いで透かす：αブレンドをやめ、MSAA 4倍のサンプルを覆う数で
  //      透かす（alpha to coverage）。半透明どうしの並び順が原理的に無くなる
  //      （重なった半透明の面が四角く抜けていた）。覆いの段の間は GPU が画素
  //      ごとに散らす。以前は4×4のBayerで画素ごと間引いていたが、
  //      網目が画面に貼りつき、描画の倍率（1.5）と画面（2）のずれでモアレの縞が
  //      出て濃く見えた（2026-10-30）。透けた面でも稜線方向（面を斜めから見る
  //      ところ）は濃く残し、形が曇りガラスの塊にならないようにする。
  //
  // 効かせるのは**電車を見る視点**（運転席・追尾・俯瞰、`portalEnabled`）。
  // 俯瞰でも、駅ビルの屋根の下を走る電車が見えないと困る（2026-10-04）。
  // レビューは街の形を見る視点なので、建物はそのまま描く。追尾と俯瞰ではさらに、
  // 軌道が中を通らない建物にも視線の筒だけを効かせる（`sightOnly`）。斜めに
  // 見ると、手前のビルが何棟も重なって電車を隠すため。
  const PORTAL_ROUTE_POINTS = 41;
  const PORTAL_ROUTE_STEP_M = 8;
  const portalUniforms = {
    /** 電車（筒の一端）。 */
    portalCentre: { value: new THREE.Vector3() },
    /** カメラ（筒のもう一端）。運転席では電車とほぼ重なり、筒は球になる。 */
    portalEye: { value: new THREE.Vector3() },
    portalRadiusM: { value: 9 },
    portalFeatherM: { value: 7 },
    portalMinAlpha: { value: 0.16 },
    /** 電車の前後 ±160 m の軌道中心（x, レール面y, z）。埋まった軌道の地面を透かすのに使う。 */
    portalRoute: { value: Array.from({ length: PORTAL_ROUTE_POINTS }, () => new THREE.Vector3()) },
    /** 自列車の2車体の先端（レール面の点）。車体の中に入った地面・路面を抜くのに使う（applyTrainFootprintCutNodes）。 */
    portalTrainFront: { value: new THREE.Vector3() },
    portalTrainRear: { value: new THREE.Vector3() },
    /** 1 = 透かしを効かせる（運転席・客席・追尾・俯瞰）。0 = 建物をそのまま描く。あいだの値は、その割合で効く（扉のカット、cameraRig.ts の seeThrough）。 */
    portalEnabled: { value: 1 },
    /** 1 = 追尾・俯瞰。軌道が中を通らない建物にも視線の筒を効かせる（`sightOnly`）。 */
    portalSightEnabled: { value: 0 },
  };
  let portalRouteAnchorM = Number.NaN;
  // 現代editionの見え方の補助（modernSightAids）。A: 軌道の線、B1: 包み込む棟を膜にする。
  const enclosureVeil = createEnclosureVeil();
  let trackTrace: { generation: number; trace: TrackTrace } | null = null;
  const setTrackTrace = (value: { generation: number; trace: TrackTrace } | null) => { trackTrace = value; };
  /** 軌道の窓を電車の位置へ寄せる。1 m未満の移動では書き直さない。 */
  const updatePortalRoute = (distanceM: number) => {
    if (Math.abs(distanceM - portalRouteAnchorM) < 1) return;
    portalRouteAnchorM = distanceM;
    const startM = distanceM - ((PORTAL_ROUTE_POINTS - 1) / 2) * PORTAL_ROUTE_STEP_M;
    portalUniforms.portalRoute.value.forEach((point, index) => {
      const d = Math.max(0, Math.min(SPINE_LENGTH, startM + index * PORTAL_ROUTE_STEP_M));
      point.set(routeX(d), elevationFor(d), routeZ(d));
    });
  };
  /**
   * 電車が近づくと透ける材質。
   *
   * `minAlpha` は最も近いところでの不透明度。既定（`null`）は宣言値の共有
   * uniform を使う。裏面だけの殻には0を渡す——殻が0.16でも残っていると、
   * 建物の脇をかすめるときに暗い面が画面を覆う（実測：route 661 m）。
   */
  const withPortalFade = (material: THREE.Material, minAlpha: number | null = null, options: PortalFadeOptions = {}) => {
    const { rimAlpha = 0.55, backFaceAlpha = 1, sightOnly = false, maxAlpha = 1 } = options;
    // 間引きで透かすので材質は不透明のまま。並び順も深度の書き方も、ほかの
    // 不透明物と同じ扱いになる（前に renderOrder を固定して避けていた問題ごと消える）。
    material.transparent = false;
    material.depthWrite = true;
    // 不透明の列のまま、MSAA のサンプルの覆いで透かす（場面を描く先は MSAA 4倍）。
    material.alphaToCoverage = true;
    const minAlphaUniform = minAlpha === null ? portalUniforms.portalMinAlpha : { value: minAlpha };
    nodeHooks?.applyPortalFadeNodes(material, portalUniforms, { minAlpha: minAlphaUniform, rimAlpha, backFaceAlpha, sightOnly, maxAlpha });
    return material;
  };

  // ---- edition swap machinery ----
  //
  // A scenario switch used to tear down the whole effect: renderer, composer,
  // every texture, the sky bake and the vehicle - 2,344 ms measured, of which
  // none is the world edition. Only what a layer built has to go.
  //
  // 版の切り替えの状態と操作は editionChange.ts（下の `edition`）。ここに残すのは、層へ渡す
  // ctx の edition（層から見た版）と、見ている範囲、
  // 描画ループが立てる「描いたか」、霧や地面の色などの場面の側。

  // 道路の車を時計に合わせて動かす。1969年の層を作ったときに入る。
  let periodTrafficUpdate: TrafficUpdate | null = null;
  const setTrafficUpdate = (update: TrafficUpdate | null) => { periodTrafficUpdate = update; };
  /**
   * 見ている範囲の広さ [m]。俯瞰で引いたときは注視点から遠くまで見えるので、
   * タイルの窓を広げ、1棟ずつのLOD2を外す（遠景用のタイルと LOD1 が立つ）。運転席・追尾では0。
   */
  let editionReach_m = 0;
  /**
   * いま組み立てているeditionのレイヤ一覧。ほとんどのレイヤは自分の spec だけで
   * 足りるが、`modern-road-lod3` は `modern-fabric` の一部を置き換えるので、
   * fabric がそれを宣言されているかを知る必要がある。
   */
  let editionLayers: readonly WorldLayerSpec[] = [];
  /** タイルの窓（前後に何枚）。250 mタイル1枚＋見ている範囲ぶん。 */
  const tileWindow = (tileLength_m: number) => 1 + Math.ceil(editionReach_m / tileLength_m);
  const disposeSubtree = (root: THREE.Object3D) => {
    root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  };

  /**
   * 切り替えで初めて組む街を、シェーダを組む分だけ少しずつ出す（revealGate.ts）。
   * 2025年版から1969年版へ初めて切り替えると、最初の1 frameで約50の組み合わせを
   * 組んで0.8秒止まっていた。読み込みの画面の裏で組む最初の街には使わない。
   */
  const revealGate = createRevealGate();

  const worldRoot = new THREE.Group();
  worldRoot.name = `world-edition:${activeScenario.worldProfile.id}`;
  worldRoot.userData = {
    worldEditionId: activeScenario.worldProfile.id,
    scenarioId: activeScenario.id,
    representedYear: activeScenario.representedYearLabel,
    historicalOverlayRequired: activeScenario.worldProfile.historicalOverlayRequired,
    geospatialBaseMasterIds: [...activeScenario.worldProfile.geospatialBaseMasterIds],
    implementationStatus: activeScenario.worldImplementation,
  };
  scene.add(worldRoot);
  // 街の形は、描いたら JS の側の頂点を捨てる（gpuOnlyGeometry.ts）。開発の画面では、軌道の点検（clearanceAudit.ts、
  // auditCabRoute）と運転席の視界の点検（cabView.ts）が読むので残す。
  const keepForAudits = import.meta.env.DEV;
  if (!keepForAudits) releasesArrays(worldRoot, arraysReadByDrape, "town");
  // 版の切り替え（editionChange.ts）。眠らせる版は1つまで。
  const edition = createEditionChange({ worldRoot, dispose: disposeSubtree });

  const { renderer, hooks, link } = await answered(createNodeRenderer(canvas), "描画の用意");
  pipelineLink = link;
  nodeHooks = hooks;
  installNodeSightAids(hooks);
  // 焼いた canvas のテクスチャ（bakedTextures.ts）。空を描く間に読んでおき、材質を作る前に待つ。
  const bakedTexturesReady = preloadBakedTextures((url) => loadKtx2Texture(renderer, url));
  // 区切りで止まったら、そこまでに作ったものを捨てる。
  const nextStep = async (segment: LoadSegmentId) => {
    try {
      await step(segment);
    } catch (cancelled) {
      renderer.dispose();
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        (Array.isArray(object.material) ? object.material : [object.material]).forEach((material) => material.dispose());
      });
      throw cancelled;
    }
  };

  const { sky, environmentTexture, skyEquirect, setEdition: setSkyEdition, syncLook: syncSkyLook } = await answered(createNodeAtmosphere(renderer, SUN_DIRECTION, hooks), "空の用意");
  // 空・環境マップ・霧の空の写しは一度しか描かない。描き終えたここから、リンクを待たずに進める。
  pipelineLink?.arm();
  const { createSkyFogNode } = await answered(import("./nodeSkyFog.ts"), "霧の用意");
  (scene as THREE.Scene & { fogNode?: unknown }).fogNode = createSkyFogNode(worldFog as THREE.FogExp2, skyEquirect, SKY_FOG_UNIFORMS, () => scene.fog !== null);
  scene.add(sky);
  scene.environment = environmentTexture;
  scene.environmentIntensity = WORLD_ENVIRONMENT_INTENSITY;

  const camera = new THREE.PerspectiveCamera(48, 1, 0.22, CAMERA_FAR_M);
  const orthographicCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.22, 3500);
  // 描くカメラは、影マップでは簡略形に代わってもらう部品も見る（vehicleShadowPass.ts）。
  camera.layers.enable(VIEW_ONLY_LAYER);
  orthographicCamera.layers.enable(VIEW_ONLY_LAYER);
  const { hemisphereLight, ambientLight, sun, sunCascades } = createSceneLights(scene, camera);

  const anisotropy = Math.min(16, (renderer as unknown as { getMaxAnisotropy(): number }).getMaxAnisotropy());
  await bakedTexturesReady;
  // 共有の材質とテクスチャ（sceneMaterials.ts）。
  const {
    asphaltTexture,
    asphaltNormalMap,
    sidewalkTexture,
    groundDetail,
    facadeDetail,
    earthMat,
    modernEarthMat,
    roadMat,
    elevatedDeckMat,
    elevatedWallMat,
    elevatedCeilingMat,
    elevatedMarkingMat,
    elevatedBarrierMat,
    ballastMat,
    railRepairMat,
    railMat,
    curbMat,
    roadLod3Mats,
    wireMat,
  } = createSceneMaterials({ anisotropy, historical: isHistoricalWorld, withSurfaceDetail });
  // 2025年版の地面は、1969年の軌道を埋めている所だけ透かす（作者 2026-11-04、route 320〜388 m で
  // マークシティ西口の坂の面が1969年のレールより最大0.95 m 高く、軌道が埋まって見えた）。地面の形は
  // 2025年の実測（PLATEAU のDEM）のまま変えず、軌道の帯の中でレール面より上に出た面だけを薄くする。
  // 溝を切って下げる案は、今は無い溝を作ることになるので採らない（干渉の policy の phase と同じ読み）。
  nodeHooks?.applyBuriedTrackRevealNodes(modernEarthMat, portalUniforms, {
    halfWidthM: DEDICATED_BED_HALF_WIDTH_M,
    // 道床の面はレール面の約0.17 m 下（routeBed.ts）。それより上へ出た地面を透かす。
    floorM: -0.1,
    alpha: 0.3,
    featherM: 0.6,
    featherUpM: 0.1,
  });
  // 車体の中に入った地面・路面を抜く（nodeMaterialHooks.ts の applyTrainFootprintCutNodes）。2025年版の
  // 地面と道路の面は1969年のレールより高い所があり（route 約317 m）、運転席や客席から、その面が床と
  // 座席の上を横切って見えた（作者 2026-11-14）。抜くのは床の下面（レール面から0.45 m）より上だけなので、
  // 1969年版で共有する路面と縁石（レール面の高さ）は変わらない。
  const trainFootprintCut = { halfWidthM: BODY_MAX_HALF_WIDTH + 0.05, aboveRailM: INTERIOR_FLOOR_TOP_Y - INTERIOR_FLOOR_THICKNESS_M };
  for (const material of [modernEarthMat, roadMat, curbMat, ...Object.values(roadLod3Mats)]) {
    nodeHooks?.applyTrainFootprintCutNodes(material, portalUniforms, trainFootprintCut);
  }
  // 道の舗装は、どちらの版でも日の光の黄みを打ち消す。街路の面・歩道・横の道は層の側で掛ける。
  // 専用軌道の犬走りには掛けない（日なたの色が分かるカラー写真が無い。sceneMaterials.ts）。
  for (const material of [roadMat, railRepairMat, curbMat, ...Object.values(roadLod3Mats)]) withCarriagewaySun(material);
  // Cross streets are drawn flat now and re-cut to the ground once the corridor
  // grid arrives; see createTerrainFollowingCrossStreet.
  const crossStreetSlabs: Array<{ asset: IntersectionAsset; slab: THREE.Mesh; material: THREE.Material }> = [];
  // Kerb and footway are laid as one unbroken run for the whole street section,
  // which seals the mouth of every junction. They are collected here and cut at
  // the junctions once the traced network says where those are.
  // The carriageway is swept route-relative and built before the corridor
  // package has loaded, but its WIDTH is a result in that package. Keep hold of
  // the pieces so the width profile can be applied when it arrives.
  const carriagewayParts: {
    southCess?: { historical: THREE.Mesh; modern: THREE.Mesh };
    ribbon: THREE.Mesh | null;
    kerbs: Array<{ mesh: THREE.Mesh; lateralFrom: number; lateralTo: number; y: number; startM: number; endM: number }>;
  } = { ribbon: null, kerbs: [] };
  // 路面の塗り（横断歩道・区画線・道玄坂上の縞）。街路のタイルが入れ替わるたびに、
  // 描いている路面の三角形の高さへ載せ直す（roadPaintDrape.ts）。
  // `historical` は1969年の層を組むたびに入れ替える（層ごと捨てられるため）。
  const roadPaint = { lane: null as THREE.Mesh | null, historical: [] as THREE.Mesh[], streetRails: [] as StreetRail[], guardrailParent: null as THREE.Object3D | null, guardrail: null as THREE.Mesh | null };
  // 電柱と配電線（utilityLines.ts）と、架線の柱に付けた街灯。柱が脇道の口に立たないよう、
  // 街路が入れ替わるたびに組み直す。中身は1969年の層（layers/assets1969.ts）が入れる。
  const utilityLines: EditionLayerContext["utilityLines"] = { group: null, lamps: [], materials: null, lampGroup: null, lampMaterials: null };
  // 架線（overheadLine.ts）。柱が脇道の口の車道に立たないよう、電柱と一緒に組み直す。
  let rebuildContactLine: ((onRoad: (x: number, z: number) => boolean) => void) | null = null;
  /** 組み直すとき、電柱・街灯・架線の InstancedMesh を使い回す器の余裕。脇道の口にかかる柱の出入りで、数が数%動く。 */
  const ROADSIDE_GROWTH = 1.15;
  const drapeRoadPaint = () => {
    const meshes = roadPaint.lane ? [roadPaint.lane, ...roadPaint.historical] : roadPaint.historical;
    if (!meshes.length) return;
    const surfaces = new RoadSurfaceIndex(RoadSurfaceIndex.wantedCells([...meshes, ...roadPaint.streetRails.map((rail) => rail.side)]));
    scene.traverse((object) => {
      if ((object as THREE.Mesh).isMesh && ROAD_SURFACE_NAME.test(object.name)) surfaces.add(object as THREE.Mesh);
    });
    for (const mesh of meshes) drapePaintMesh(mesh, surfaces);
    for (const rail of roadPaint.streetRails) drapeStreetRail(rail, surfaces);
    // 歩道の縁のガードレール（streetGuardrails.ts）。歩道の面がある所だけに立てるので、
    // 街路が入れ替わるたびに組み直す。
    if (roadPaint.guardrailParent) {
      const footways: THREE.Mesh[] = [];
      const roads: THREE.Mesh[] = [];
      scene.traverse((object) => {
        if (!(object as THREE.Mesh).isMesh || !object.visible) return;
        if (FOOTWAY_NAME.test(object.name)) footways.push(object as THREE.Mesh);
        else if (ROAD_SURFACE_NAME.test(object.name)) roads.push(object as THREE.Mesh);
      });
      const geometry = buildSidewalkGuardrails(footways, roads);
      if (roadPaint.guardrail) {
        roadPaint.guardrail.removeFromParent();
        disposeAfterRender([roadPaint.guardrail.geometry]);
        roadPaint.guardrail = null;
      }
      if (geometry) {
        const mesh = new THREE.Mesh(geometry, guardrailMaterialFor());
        mesh.name = "sidewalk-guardrails-1969";
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        roadPaint.guardrailParent.add(mesh);
        roadPaint.guardrail = mesh;
      }
    }
    if (utilityLines.group && utilityLines.materials) {
      const footways: THREE.Mesh[] = [];
      const roads: THREE.Mesh[] = [];
      scene.traverse((object) => {
        if (!(object as THREE.Mesh).isMesh || !object.visible) return;
        if (FOOTWAY_NAME.test(object.name)) footways.push(object as THREE.Mesh);
        else if (ROAD_SURFACE_NAME.test(object.name)) roads.push(object as THREE.Mesh);
      });
      const fake = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(utilityPoleCandidatePoints()));
      const wanted = [...RoadSurfaceIndex.wantedCells([fake])];
      fake.geometry.dispose();
      const walk = new RoadSurfaceIndex(wanted);
      footways.forEach((mesh) => walk.add(mesh));
      const street = new RoadSurfaceIndex(wanted);
      roads.forEach((mesh) => street.add(mesh));
      const onRoad = (x: number, z: number) => {
        const road = street.heightAt(x, z);
        if (road === null) return false;
        const foot = walk.heightAt(x, z);
        return foot === null || foot < road + 0.03;
      };
      if (utilityLines.lampGroup && utilityLines.lampMaterials) {
        utilityLines.lamps = planStreetLamps(onRoad);
        replaceReusingInstanced(utilityLines.lampGroup, createStreetLights(new THREE.Group(), utilityLines.lamps, ...utilityLines.lampMaterials), 0, ROADSIDE_GROWTH);
      }
      replaceReusingInstanced(utilityLines.group, createUtilityLines(new THREE.Group(), planUtilityPoles(utilityLines.lamps, onRoad), utilityLines.materials), 0, ROADSIDE_GROWTH);
      rebuildContactLine?.(onRoad);
    }
  };
  const continuousEdging: Array<{
    mesh: THREE.Mesh;
    kind: "kerb" | "footway";
    lateralFrom: number;
    lateralTo: number;
    y: number;
    startM: number;
    endM: number;
    material: THREE.Material;
  }> = [];

  // 2025年版で「当時あったが今は無いもの」（敷石・架線）。1969年版の材質と、
  // 名残として描く材質の組（ghost-1969）。
  const eraGhosts: Array<{ mesh: THREE.Mesh; solid: THREE.Material; ghost: THREE.Material }> = [];
  let eraHistorical = isHistoricalWorld;
  const applyEraGhosts = (historical: boolean, paced = false) => {
    eraHistorical = historical;
    for (const { mesh, solid, ghost } of eraGhosts) {
      const next = historical ? solid : ghost;
      if (mesh.material === next) continue;
      // 初めて描く材質は組むのに1つ約16 msかかる。替えるまでは今の材質で描く。
      if (paced && !revealGate.knows(next)) revealGate.defer(mesh, () => { mesh.material = next; });
      else mesh.material = next;
    }
    // 1969年の玉川通りの車道の帯と区画線（routeBed.ts）は、2025年版では描かない。2025年の路面は
    // 実測の LOD3 と OSM の街路が描く。帯は1969年の縦断に沿うので、道玄坂上では実測の路面より
    // 約0.2 m 高く、交差点の角から暗い面と白い区画線がはみ出していた（作者 2026-11-05）。
    // 1969年の玉川通りの縁石（線路の中心から±12.15 m）も同じ。線路の脇の縁石（±5.25 m）は
    // 道床の縁なので、2025年版に残す1969年の線路と一緒に残す。
    if (carriagewayParts.ribbon) carriagewayParts.ribbon.visible = historical;
    if (carriagewayParts.southCess) {
      carriagewayParts.southCess.historical.visible = historical;
      carriagewayParts.southCess.modern.visible = !historical;
    }
    if (roadPaint.lane) roadPaint.lane.visible = historical;
    for (const kerb of carriagewayParts.kerbs) kerb.mesh.visible = historical;
  };

  // 車道の半幅（年代の層の ctx が使う）。
  const CARRIAGEWAY_HALF_M = 12;

  // 線路と架線の段。待ち画面の言葉に合わせて、線路を敷く手前で区切る（loadingProgress.ts）。
  await nextStep("world");
  // 恒久の路盤（routeBed.ts）。両方の版で共有する車道・専用軌道と併用軌道・縁石・区画線。
  buildRouteBed({
    worldRoot,
    anisotropy,
    withSurfaceDetail,
    groundDetail,
    roadMat,
    ballastMat,
    railMat,
    railRepairMat,
    curbMat,
    CARRIAGEWAY_HALF_M,
    carriagewayParts,
    continuousEdging,
    eraGhosts,
    roadPaint,
    drapeRoadPaint,
  });

  // 停留場の安全地帯と付属物（safetyZones.ts）。もう無い物だが、2025年版でも1969年版のまま不透明で描く
  // （作者 2026-11-16、0.35・0.8・不透明を三宿で並べて不透明を選んだ。半透明では名前の板が読めない）。
  // 端の横断歩道と停止線は1969年の路面に塗る物なので、1969年版の層（assets1969.ts）が描く。
  const safetyZones = createSafetyZones(STOPS, BODY_MAX_HALF_WIDTH, "islands");
  worldRoot.add(safetyZones);
  // 台の面と縁も、まわりの道と同じコンクリートの灰色に見せる。
  const zoneConcrete = new Set<THREE.Material>();
  safetyZones.traverse((part) => {
    if (/^safety-zone-(surface|surface-grid|kerb)$/.test(part.name)) zoneConcrete.add((part as THREE.Mesh).material as THREE.Material);
  });
  for (const material of zoneConcrete) withCarriagewaySun(material);
  // 名板の箱は面ごとに材質を持つので、そのままだと1つで6回描く。全部の島で約1.2万三角形なので、升で分けない。
  mergeStaticParts(safetyZones, Infinity);

  // Buildings arrive tile by tile so the whole corridor is never held at once.
  // Measured: 869 buildings, 42.6 KB gzip for the line, 7.3 KB of it on the
  // first request (index + the starting tile).
  // LOD2が立っている棟。LOD1は同じ棟も持っていて、ここに載っている
  // あいだだけその三角形を外す。LOD2は軌道の前後200 mしか読まないので、外では
  // LOD1の押し出しが代わりに立つ。editionが替わったら空から始める。
  const lod2Standing = {
    generation: -1,
    ids: new Set<string>(),
    farIds: new Set<string>(),
    tiles: new Set<(hidden: ReadonlySet<string>) => void>(),
    farTiles: new Set<(hidden: ReadonlySet<string>) => void>(),
    timer: 0,
  };
  const lod2StandingFor = (generation: number) => {
    if (lod2Standing.generation !== generation) {
      lod2Standing.generation = generation;
      lod2Standing.ids.clear();
      lod2Standing.farIds.clear();
      lod2Standing.tiles.clear();
      lod2Standing.farTiles.clear();
    }
    return lod2Standing;
  };
  /** LOD1のindexを組み直す。棟は数十棟まとめて届くので、1回にまとめる。 */
  const requestLod1Recompose = () => {
    if (lod2Standing.timer) return;
    lod2Standing.timer = window.setTimeout(() => {
      lod2Standing.timer = 0;
      const hidden = lod1HiddenIds(lod2Standing);
      for (const recompose of lod2Standing.tiles) recompose(hidden);
      // 遠景用のタイルからは、1棟ずつの LOD2 が立っている棟を抜く。
      for (const recompose of lod2Standing.farTiles) recompose(lod2Standing.ids);
      (window as Window & { __tamadenLod1Fallback?: object }).__tamadenLod1Fallback = {
        lod2Standing: lod2Standing.ids.size,
        farStanding: lod2Standing.farIds.size,
        lod1TilesWithLod2: lod2Standing.tiles.size,
      };
    }, 0);
  };

  // 年代の層（layers/*.ts）へ渡すもの（layers/editionLayerContext.ts）。
  const layerContext: EditionLayerContext = {
    edition: {
      generation: edition.instanceId,
      attach: (generation, object) => edition.attach(generation, object),
      followAlong: (generation, update) => edition.followAlong(generation, update),
      reach_m: () => editionReach_m,
      tileWindow,
      layers: () => editionLayers,
    },
    setTrackTrace,
    renderer,
    loadCompressedTexture: (url: string) => loadKtx2Texture(renderer, url),
    groundDetail,
    anisotropy,
    enclosureVeil,
    withSurfaceDetail,
    withCarriagewaySun,
    withRoofSurface,
    lod2StandingFor,
    requestLod1Recompose,
    withPortalFade,
    earthMat,
    modernEarthMat,
    roadMat,
    ballastMat,
    elevatedDeckMat,
    elevatedWallMat,
    elevatedCeilingMat,
    elevatedMarkingMat,
    elevatedBarrierMat,
    curbMat,
    roadLod3Mats,
    disposeSubtree,
    asphaltTexture,
    asphaltNormalMap,
    sidewalkTexture,
    drapeRoadPaint,
    utilityLines,
    CARRIAGEWAY_HALF_M,
    carriagewayParts,
    continuousEdging,
    worldRoot,
    crossStreetSlabs,
    facadeDetail,
    railMat,
    roadPaint,
    setTrafficUpdate,
  };
  /**
   * Put a world edition into the scene, taking the previous one out.
   *
   * The order the layers are built in is this function's, not the scenario
   * file's (see worldLayers.ts): a data file must not be able to reorder the
   * world. What the scenario decides is WHICH of them run.
   */
  /**
   * B: warm the OTHER edition, but only what a swap made HERE would read first:
   * every layer's index (or its whole package when it is not tiled), the
   * streets that span several tiles (`base`) and the tiles of the window around
   * the train, as wide as the current view would ask for (`editionWarm.ts`). It runs 1.5 s
   * after an edition is built and again whenever the 125 m route step changes,
   * so a swap - by mouse or by touch - finds its first tiles already fetched.
   *
   * Until 2026-10-31 this warmed the other edition WHOLE on a timer, so everyone
   * who only drove 1969 also downloaded the entire 2025 town: 37 requests,
   * 534,566 bytes gzip of the 883,492 a 1969 session fetched at the start
   * (against the contentStreamed transfer budget). A first attempt that warmed
   * only when the mouse came over the era switch left touch users waiting on
   * the first swap, which the author rejected.
   *
   * Deliberately the data and not the scene graph. Once the parked cache above
   * exists, a return swap costs 0.1 ms measured, so there is nothing left for an
   * off-screen build to save - the only cost remaining on a FIRST swap is the
   * fetch, and that is what this removes. Building a second world off-screen
   * would also have to run the corridor fabric's hide pass against a world it is
   * not showing, which is a hazard bought for no measured gain.
   *
   * The paths come from the layer descriptors, so a new layer is warmed without
   * anyone remembering to add it here.
   *
   * Two gaps closed on 2026-12-01, after the iPad over a mobile line swapped to
   * 1969 at 池尻 and the town stayed empty:
   *   - The 1969 corridor's street, surface and building tiles were never warmed:
   *     its declared `package` is the terrain file, and the tiles sit under
   *     `tiles` with their own indexes (`warmTileIndexUrls`). A swap away from
   *     Shibuya fetched the whole window at that moment.
   *   - A SLEEPING edition was skipped, on the idea that it already holds its
   *     tiles. That is true only where it fell asleep; since a320b51e the startup
   *     puts the other edition to sleep at Shibuya. Warming it where it already
   *     is costs only revalidations.
   * The warm asks for low priority, so it does not queue ahead of the shown
   * edition's tiles on a thin line.
   */
  const warmedUrls = new Set<string>();
  const warmIndexes = new Map<string, Promise<WarmTileIndex | null>>();
  let warmArmed = false;
  const warmUrl = (url: string) => {
    if (warmedUrls.has(url)) return;
    warmedUrls.add(url);
    // 本文まで読み切って HTTP のキャッシュに入れる。読めなかったものは次の刻みでもう一度試す。
    void fetch(dataUrl(url), { priority: "low" } as RequestInit)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .catch(() => { warmedUrls.delete(url); });
  };
  const warmOtherEditionsAt = (routeDistanceM: number) => {
    if (!warmArmed) return;
    for (const profile of SCENARIO_RUNTIME_PROFILES) {
      if (profile.id === edition.activeId()) continue;
      for (const layer of worldLayersFor(profile)) {
        const packageUrl = warmPackageUrl(layer);
        if (packageUrl && layer.chunked !== "route-250m") warmUrl(packageUrl);
        for (const indexUrl of warmTileIndexUrls(layer)) {
          let index = warmIndexes.get(indexUrl);
          if (!index) {
            warmedUrls.add(indexUrl);
            index = fetch(dataUrl(indexUrl), { priority: "low" } as RequestInit)
              .then((response) => (response.ok ? (response.json() as Promise<WarmTileIndex>) : null))
              .catch(() => null);
            warmIndexes.set(indexUrl, index);
            // 読めなかった目次は覚えない。次の刻みでもう一度試す。
            const loading = index;
            void loading.then((tileIndex) => {
              if (tileIndex || warmIndexes.get(indexUrl) !== loading) return;
              warmIndexes.delete(indexUrl);
              warmedUrls.delete(indexUrl);
            });
          }
          void index.then((tileIndex) => {
            const halfWidth = tileIndex ? tileWindow(tileIndex.tileLengthM) : 1;
            for (const url of warmTileUrls(indexUrl, tileIndex, routeDistanceM, halfWidth)) warmUrl(url);
          });
        }
      }
    }
  };

  /** 年代の切り替えの余韻を始める（editionSweep.ts）。 */
  let beginEditionSweep: ((historical: boolean) => void) | null = null;
  /**
   * 年代を替える。世界は、押したその場で一度に入れ替える。`paced`：走行中の切り替え。余韻を掛け、
   * 初めて組む街は revealGate で少しずつ出す（出そろうまで、余韻は始めの画で待つ）。
   */
  const changeEdition = (nextScenarioId: ScenarioId, paced = false) => {
    if (edition.activeId() === nextScenarioId) return scenarioProfile(nextScenarioId);
    if (paced) beginEditionSweep?.(scenarioProfile(nextScenarioId).edition === "1969");
    return swapEdition(nextScenarioId, paced);
  };
  let editionSwaps = 0;
  const swapEdition = (nextScenarioId: ScenarioId, paced: boolean) => {
    // 前の切り替えで出しきっていない物は、片付けたり眠らせたりする前に全部戻す。
    // その前に、いま見えている物を「描いたことがある」と控える（まだ出していない物は控えない）。
    if (paced) revealGate.markDrawn(scene);
    revealGate.flush();
    // 前のeditionは外して眠らせ、一度に入れ替える（editionChange.ts の begin）。
    edition.begin(nextScenarioId);
    // 走りながらの切り替えは、描いたことのない物だけを少しずつ出す。描いたことのある物はその場で全部出る。
    // 版ごとの「描いたか」では見分けない：開く前に描くのは見える所だけなので（startupWarm.ts）、視点や
    // 向きを変えたり離れたりしてから初めて替えると、描いたことのある版にも初めて描く物が混じる。
    // 層は後から届く（タイル・fetch）ので、届いた物も3秒のあいだは拾う。
    const pacedBuild = paced;

    const profile = scenarioProfile(nextScenarioId);
    const historical = profile.edition === "1969";
    worldFogRef.color.setHex(historical ? 0xfbf7ec : 0xf0f4f6);
    // 濃さも版で替える。前は色だけ替えていて、場面は1969年で組んでから URL の版へ
    // 切り替わるので、2025年版はいつも1969年の濃い霧（0.0013）のままだった（2026-11-04）。
    worldFogRef.density = historical ? WORLD_FOG_DENSITY_1969 : WORLD_FOG_DENSITY_2025;
    // 見える空と霧の空も版で替える。2025年は晴れた空（renderPipeline.ts）。
    setSkyEdition(historical ? "1969" : "2025");
    // 2025年は日陰を照らす空の光を弱め、影を深くする（2026-11-08 作者「現代版が灰色っぽい」）。
    // 11/7 の道玄坂下の写真のコントラストは 0.26〜0.29、0.4 のままの画は 0.17 前後。0.3 で
    // 俯瞰600 mが 0.166 → 0.173、0.2 で 0.182。「少し深く」なので 0.3 にした。
    // 替えるたびに、画に出ない桁だけ違う値にする。three（r185）は、この値が前に描いたときと違う物だけ、霧の色なども含めて値を
    // GPU へ送り直すが、同じシェーダの物のうちコマの先頭で描いた物は、送っても控えを直さない。2つの版を行き来して同じ値に戻すと、
    // その物（レールなど）だけ、もう一方の版の光と霧のまま残る。
    editionSwaps += 1;
    scene.environmentIntensity = (historical ? WORLD_ENVIRONMENT_INTENSITY : WORLD_ENVIRONMENT_INTENSITY * 0.75) * (1 + editionSwaps * 1e-10);
    earthMat.color.setHex(historical ? 0x65735e : 0x7b8584);
    if (pacedBuild) revealGate.open(scene, edition.objects, 3000);
    applyEraGhosts(historical, pacedBuild);
    worldRoot.name = `world-edition:${profile.worldProfile.id}`;
    worldRoot.userData = {
      worldEditionId: profile.worldProfile.id,
      scenarioId: profile.id,
      representedYear: profile.representedYearLabel,
      historicalOverlayRequired: profile.worldProfile.historicalOverlayRequired,
      geospatialBaseMasterIds: [...profile.worldProfile.geospatialBaseMasterIds],
      implementationStatus: profile.worldImplementation,
    };

    // Already built: put it back exactly as it was, hidden ribbons included (editionChange.ts の wake).
    if (edition.wake(nextScenarioId)) return profile;

    // Warm the other edition around the train once this one has had its turn
    // at the network. A timer, so it never competes with the world being looked at.
    window.setTimeout(() => {
      warmArmed = true;
      warmOtherEditionsAt(edition.lastAlong_m());
    }, 1500);

    const layers = worldLayersFor(profile);
    editionLayers = layers;
    buildLayer(layers, "corridor-fabric", (spec) => buildCorridorFabricLayer(layerContext, spec));
    buildLayer(layers, "modern-fabric", (spec) => buildFabric2025Layer(layerContext, spec));
    buildLayer(layers, "modern-buildings", (spec) => buildBuildings2025Layer(layerContext, spec));
    buildLayer(layers, "modern-elevated", (spec) => buildElevated2025Layer(layerContext, spec));
    buildLayer(layers, "modern-landmarks", (spec) => {
      buildLandmarks2025Layer(layerContext, spec);
      buildLandmarksFar2025Layer(layerContext);
    });
    buildLayer(layers, "historical-world-assets", () => {
      assets1969Built = true;
      const preparation = assets1969Preparation ?? undefined;
      assets1969Preparation = null;
      buildAssets1969Layer(layerContext, preparation);
    });
    return profile;
  };
  /**
   * 1969年版の手作業の資産の層を、2025年版で開いたときに先に作っておく（layers/assets1969.ts）。
   * 開いたときは2025年版なので、初めて1969年へ替えると、押したその場でこの層を全部組んで
   * 約0.5秒止まっていた（2026-11-25）。読み込みの画面を閉じる前に、起点の街が揃ってから作り終える
   * （frameLoop の起動の仕上げ、2026-12-01）。走り出してから裏で歩むと、作り終えるまでの数秒、
   * 走りが1秒に十数コマへ落ちていた。作った物は場面に掛けず、GPU にも送らない。替えたときに掛ける。
   */
  let assets1969Preparation: Assets1969Preparation | null = null;
  let assets1969Built = false;
  let assets1969Prepared = false;
  const assets1969Report = { steps: 0, maxStepMs: 0, totalMs: 0, done: false, stepMs: [] as number[] };
  /**
   * `budgetMs` を使い切るか作り終えるまで歩む（少なくとも1歩）。作る物が無い（1969年版で開いた・
   * もう掛けた）か、作り終えたら true。
   */
  const prepareAssets1969 = (budgetMs: number): boolean => {
    if (assets1969Built || assets1969Prepared) return true;
    if (!assets1969Preparation) {
      assets1969Preparation = prepareAssets1969Layer(layerContext);
      // 歩みの数と一番長い1歩（debug と計測台が読む）。
      (window as Window & { __tamadenAssets1969Prepare?: object }).__tamadenAssets1969Prepare = assets1969Report;
    }
    const startedAt = performance.now();
    do {
      const stepStartedAt = performance.now();
      const done = assets1969Preparation.step();
      const stepMs = performance.now() - stepStartedAt;
      assets1969Report.steps += 1;
      assets1969Report.stepMs.push(Math.round(stepMs));
      assets1969Report.totalMs = Math.round(assets1969Report.totalMs + stepMs);
      assets1969Report.maxStepMs = Math.max(assets1969Report.maxStepMs, Math.round(stepMs));
      if (done) {
        assets1969Report.done = true;
        assets1969Prepared = true;
        return true;
      }
    } while (performance.now() - startedAt < budgetMs);
    return false;
  };
  changeEdition(scenarioId);

  // 架線の名残（2025年版）。色は1969年版のまま、半透明にするだけ。
  const contactLineStructureMat = new THREE.MeshStandardMaterial({ color: 0x202725, roughness: 0.42, metalness: 0.72 });
  const contactLinePortalMat = new THREE.MeshStandardMaterial({ color: 0x8f918c, roughness: 0.6, metalness: 0.45 });
  // 併用軌道の丸い柱は、くすんだ緑の塗装（カラー東急フォトミュージアム 品番02088001900の道玄坂上の柱を、路面の灰で色かぶりを
  // 補正して測った）。白黒のSassy 0112でも中ほどの明るさの灰で、黒くはない。
  const contactLinePoleMat = new THREE.MeshStandardMaterial({ color: 0x646c48, roughness: 0.62, metalness: 0.25 });
  const translucent = (material: THREE.MeshStandardMaterial, opacity: number) => {
    const ghost = material.clone();
    ghost.transparent = true;
    ghost.opacity = opacity;
    ghost.depthWrite = false;
    return ghost;
  };
  const contactLineGhosts = new Map<THREE.Material, THREE.Material>([
    [wireMat, translucent(wireMat, CONTACT_LINE_GHOST_OPACITY)],
    [contactLineStructureMat, translucent(contactLineStructureMat, CONTACT_LINE_GHOST_OPACITY)],
    [contactLinePortalMat, translucent(contactLinePortalMat, CONTACT_LINE_GHOST_OPACITY)],
    [contactLinePoleMat, translucent(contactLinePoleMat, CONTACT_LINE_GHOST_OPACITY)],
  ]);
  const contactLineLayout: Parameters<typeof createContactLine>[2] = {
    pointAt: (distanceM, lateralM) => worldPoint(distanceM, lateralM),
    fromM: 0,
    toM: SPINE_LENGTH,
    trackOffsetsM: [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
    poleOffsetAt: (distanceM, side) => {
      if (distanceM >= SHARED_TRACK_START) return kerbOffsetAt(distanceM, side) + CONTACT_LINE_POLE_KERB_SETBACK_M;
      // 駅の門形は梁が両方の上屋の上を渡る（Sassy 0044）。北の柱は、連絡通路の南の面のすぐ線路側に立つ
      // （Sassy 0043・0050 で、柱は通路の窓の手前に写る）。柱の半幅 0.21 m と少しの隙間を引く。
      if (distanceM < PRIVATE_TRACK_SPAN_WIRE_FROM_M) return side < 0 ? -corridorSouthLateralM() - 0.28 : 7.55;
      if (isPrivateTrackPortalAt(distanceM)) return PRIVATE_TRACK_PORTAL_HALF_SPAN_M;
      // 東急フォトミュージアム 品番02088001741：南の柱は銀座線の桁の縁から立つ。
      if (distanceM < PRIVATE_TRACK_PORTALS_M[0]) return side < 0 ? 4.4 : 5.35;
      // 門形のあいだの単柱：『新玉川線建設史』（東京急行電鉄、1980年）p.292 の高架の上の断面図で、撤去した
      // 架線柱（破線）は軌道の中心から南 3.5 m・北 3.3 m、砂利止めのすぐ内側に立つ（電車の幅とバスの幅を
      // 物差しに判読、±0.15 m）。場所を決めない標準図なので、この区間の単柱に当てた（inferred）。
      // 前は門形と同じ 4.65 m だった（2026-12-22、作者 a）。
      return PRIVATE_TRACK_SINGLE_POLE_OFFSET_M;
    },
    railTopY: RAIL_TOP_Y,
    // 支持の形は区間ごとに写真で違う（2026-10-28）。
    //   玉電ビルの中：天井から吊る。
    //   建物を出てホームの上：格子の梁（Sassy 0044）。
    //   ホームの先、銀座線の高架の桁の脇（東急フォトミュージアム 品番02088001741）：北に木柱、南は桁の上の柱、
    //     そのあいだのスパン線。写真のこの区間に門形は写っていない。
    //   専用軌道の格子の門形は、写真で読んだ位置の表（PRIVATE_TRACK_PORTALS_M：0046 の 85・104 m、
    //     楽天ブログ「気になる広場」の1969年2月の写真の 216・238 m）に立てる。支持はそこに必ず立ち、あいだを30 m以下で割る。
    //   そのほかの専用軌道（東急フォトミュージアム 品番02088001741：北に格子の柱だけで梁は無い、マイナビニュース（2018年7月8日）の写真）：両側の柱とスパン線。
    //   併用軌道では、写真で読んだ柱の対（大橋の島のわき）にも必ず立つ（contactLineAnchors.ts）。
    ...CONTACT_LINE_ANCHORS,
    supportStyleAt: (distanceM) => {
      if (distanceM < SHIBUYA_TERMINAL.terminalEnvelope.buildingWestFaceRouteDistanceM) return "ceiling";
      if (distanceM < PRIVATE_TRACK_SPAN_WIRE_FROM_M) return "portal";
      return isPrivateTrackPortalAt(distanceM) ? "portal" : "pole";
    },
    portalDetailAt: (distanceM) => (isPrivateTrackPortalAt(distanceM) ? PRIVATE_TRACK_PORTAL_DETAIL : undefined),
    // 建物の中では、線路の真上を通る縦の梁の下面から吊る。
    ceilingHeightM: SHIBUYA_TERMINAL.terminalEnvelope.interior.frames.soffitAboveRailM,
    wireHeight: { at: contactWireHeightAt, breaksM: TERMINAL_WIRE_BREAKS_M },
    portalMaterial: contactLinePortalMat,
    structureMaterial: contactLineStructureMat,
    poleMaterial: contactLinePoleMat,
  };
  const contactLineGroup = new THREE.Group();
  contactLineGroup.name = "overhead-line";
  worldRoot.add(contactLineGroup);
  const buildContactLine = (layout: Parameters<typeof createContactLine>[2]) => {
    for (let i = eraGhosts.length - 1; i >= 0; i -= 1) {
      const { mesh, solid } = eraGhosts[i];
      if (mesh.parent !== contactLineGroup) continue;
      // 名残の材質のままだと、同じ物と分からず使い回せない。版に合う材質へは、このあと呼ぶ側が戻す。
      mesh.material = solid;
      eraGhosts.splice(i, 1);
    }
    const built = new THREE.Group();
    const stats = createContactLine(built, wireMat, layout);
    replaceReusingInstanced(contactLineGroup, [...built.children], 0, ROADSIDE_GROWTH);
    contactLineGroup.traverse((object) => {
      if (!(object instanceof THREE.InstancedMesh) || object.userData.partClass !== "overhead-line") return;
      const solid = object.material as THREE.Material;
      const ghost = contactLineGhosts.get(solid);
      if (ghost) eraGhosts.push({ mesh: object, solid, ghost });
    });
    return stats;
  };
  const contactLineStats = buildContactLine(contactLineLayout);
  rebuildContactLine = (onRoad) => {
    Object.assign(contactLineStats, buildContactLine({ ...contactLineLayout, poleBlocked: contactLinePoleBlocked(onRoad) }));
    applyEraGhosts(eraHistorical);
  };
  applyEraGhosts(isHistoricalWorld);

  const environmentObjects: THREE.Object3D[] = [worldRoot];
  environmentObjects.forEach((root) => root.traverse((object) => {
    if (!object.userData.partClass) object.userData.partClass = "world";
  }));

  const auditCabRoute = (stepM = 25) => {
    const sampleDistances = new Set<number>(STOPS.map((stop) => stop.distance));
    for (let distance = 0; distance <= ROUTE_LENGTH; distance += stepM) sampleDistances.add(Math.min(ROUTE_LENGTH, distance));
    const raycaster = new THREE.Raycaster();
    const pose = new THREE.Object3D();
    const failures: Array<{ distanceM: number; object: string; hitDistanceM: number }> = [];
    [...sampleDistances].sort((a, b) => a - b).forEach((distance) => {
      const point = worldPoint(distance, TRAIN_TRACK_OFFSET);
      const ahead = worldPoint(Math.min(ROUTE_LENGTH, distance + 4), TRAIN_TRACK_OFFSET);
      const direction = ahead.clone().sub(point).normalize();
      orientLocalZ(pose, direction);
      const origin = new THREE.Vector3(D_VEH_EYE.x, D_VEH_EYE.y, D_VEH_EYE.z)
        .applyQuaternion(pose.quaternion)
        .add(point);
      raycaster.set(origin, direction);
      raycaster.near = 0.04;
      raycaster.far = 2.15;
      const firstHit = raycaster.intersectObjects(environmentObjects, true)
        .find((intersection) => intersection.object.visible);
      if (firstHit) failures.push({
        distanceM: distance,
        object: firstHit.object.name || firstHit.object.userData.partClass || "unnamed-world-object",
        hitDistanceM: Number(firstHit.distance.toFixed(3)),
      });
    });
    return {
      complete: true,
      stepM,
      sampleCount: sampleDistances.size,
      stopCount: STOPS.length,
      failures,
    };
  };

  await nextStep("train");
  const trainStartedAt = performance.now();
  // 開発の画面では、直した形がすぐ見えるように、いつもその場で組む。
  const { train, source: trainSource } = await loadTrain(anisotropy, deviceKindStore.get().kind, { prebuilt: !import.meta.env.DEV });
  canvas.dataset.trainSource = trainSource;
  canvas.dataset.trainMs = (performance.now() - trainStartedAt).toFixed(1);
  // パンタグラフは、架線の低い渋谷の駅のまわりだけ下げる。駅は線路のまっすぐな始まりにあるので、距離程は始まりからの
  // 向きへ測った長さで足りる（駅を出た先は、どこもこれより遠い）。車体検査では、図面の上げた姿のまま。
  {
    const from = worldPoint(0);
    const along = worldPoint(TERMINAL_WIRE_BREAKS_M[TERMINAL_WIRE_BREAKS_M.length - 1]).sub(from).setY(0).normalize();
    const at = new THREE.Vector3();
    train.traverse((object) => {
      const material = (object as THREE.Mesh).material as THREE.Material | undefined;
      if (material?.name !== PANTOGRAPH_MATERIAL_NAME) return;
      nodeHooks!.applyPantographPoseNodes(material, (pantograph) => (inspectionStudio.visible ? 0
        : pantographLoweringAt(at.setFromMatrixPosition(pantograph.matrixWorld).sub(from).dot(along))));
    });
  }
  // 外板に載る部品（窓枠・ガラス・扉など）も、影マップでは簡略形に任せる。
  // 屋根上・床下・台車のように簡略形の外へ出る部品は残る（vehicleShadowPass.ts）。
  // 対向列車は下で複製するので、印もそのまま写る。
  bodyMountedShadowParts(train).forEach((mesh) => {
    mesh.userData.shadowFullDetail = true;
  });
  // 動かない部品を描画のときだけ材質ごとにまとめる（vehicleRenderMerge.ts）。
  // ガラスは運転席視点で材質を差し替えるので別のまま。元の部品は残り、
  // 運転席の視界監査はそちらへ ray を当てる。
  const transmissionGlassIds = new Set<string>(Object.values(DEHA200_MATERIAL_CONTRACT)
    .filter((contract) => contract.alphaMode === "transmission")
    .map((contract) => contract.id));
  const mergeStartedAt = performance.now();
  const vehicleRenderMerge = mergeStaticVehicleParts(
    [train.userData.frontCar as THREE.Object3D, train.userData.rearCar as THREE.Object3D],
    { keepSeparate: (mesh) => transmissionGlassIds.has((mesh.material as THREE.Material).name) },
  );
  canvas.dataset.vehicleRenderMerge = `${vehicleRenderMerge.sources.length}->${vehicleRenderMerge.merged.length}`;
  canvas.dataset.vehicleRenderMergeMs = (performance.now() - mergeStartedAt).toFixed(1);
  // 複製の前に固める。複製は matrixAutoUpdate と行列をそのまま写す。
  canvas.dataset.vehicleFrozenTransforms = String(freezeStaticVehicleTransforms(train));
  // まとめた元の部品を読むのは、視界の点検だけ。
  if (!keepForAudits) {
    releasesArrays(train, undefined, "train");
    vehicleRenderMerge.sources.forEach((source) => source.removeFromParent());
  }
  scene.add(train);
  // 対向のデハ（F05-2、F05-3bで運転間隔の列車群に）。世界のeditionではなく
  // 路線に属するので、`worldRoot` の外に置く——年代を切り替えても同じ電車が
  // 走り続ける。編成は12本あるが画面内に居るのは5本前後なので、描く器だけを
  // 用意して、画面内の編成を毎frame割り当てる。
  // 描くのは自列車に近い3本まで。画面内に居る編成は所定で5本前後だが、4本目
  // 以降は1 km以上先で霧と建物にほぼ隠れていた（2026-10-26）。運転間隔と
  // 時刻（trainService.ts）はそのままで、描かない編成も走り続ける。
  // 1本ずつ区切る。スマホ相当で1本約4.7 sかかり、起動でいちばん長い。
  // 組むのは1本目だけ。2本目からは組み終えた1本目を複製し、形と材質を共有する（器ごとに
  // 違うのは位置・見せるか・遠くの塗りだけ）。前は器ごとに自列車から組み直していて、同じ形の
  // 頂点を JS と GPU に器の数だけ持っていた（1本約 43 MB、2026-11-07）。
  const otherTrainUnits: Array<ReturnType<typeof cloneArticulatedUnit>> = [];
  for (let index = 0; index < OTHER_TRAIN_POOL_SIZE; index += 1) {
    await nextStep(`oncoming-${index}`);
    if (index > 0) {
      const copy = cloneArticulatedUnit(otherTrainUnits[0].root, `deha-oncoming-articulated-unit-${index}`);
      copy.root.visible = false;
      relabelFleetNumber(copy.root, OTHER_TRAIN_FLEET_NUMBERS[index % OTHER_TRAIN_FLEET_NUMBERS.length]);
      scene.add(copy.root);
      otherTrainUnits.push(copy);
      continue;
    }
    const unit = cloneArticulatedUnit(train, `deha-oncoming-articulated-unit-${index}`);
    // まとめた元の部品（描かない、自列車の視界監査が ray を当てるためだけの
    // もの）は対向列車には要らない。残すと1編成約420個が毎frame行列を組まれる。
    const unusedSources: THREE.Object3D[] = [];
    unit.root.traverse((object) => {
      if (object.userData.renderMergedInto && !object.layers.isEnabled(0)) unusedSources.push(object);
    });
    unusedSources.forEach((object) => object.removeFromParent());
    // 外から見えない部品を除き、内張りを軽い形に替える（otherTrainLod.ts）。
    stripOtherTrainUnit(unit.root, [unit.frontCar, unit.rearCar]);
    // 描くだけなので、隠れる段階と材質が同じ部品を1つにまとめる（draw call を減らす）。
    const merge = mergeOtherTrainBodies([unit.frontCar, unit.rearCar]);
    canvas.dataset.oncomingMergedMeshes = `${merge.before}->${merge.after}`;
    // まとめた形は対向列車だけの物で、ray も複製の元にもならない（2本目からは形を共有する
    // だけ）。GPU に送ったら JS の配列を捨てる（gpuOnlyGeometry.ts、1編成約 42 MB）。
    merge.merged.forEach((mesh) => releaseArraysAfterUpload(mesh.geometry));
    // 車番は器ごと（2本目は1本目の複製なので、張り替える前に複製する）。
    relabelFleetNumber(unit.root, OTHER_TRAIN_FLEET_NUMBERS[index % OTHER_TRAIN_FLEET_NUMBERS.length]);
    unit.root.visible = false;
    if (!keepForAudits) releasesArrays(unit.root, undefined, "train");
    scene.add(unit.root);
    otherTrainUnits.push(unit);
  }
  await nextStep("finish");
  // 自列車のまとめた写しは描くだけの物で、視界の点検は元の部品へ当てる。対向列車の複製と
  // まとめ直しがこの写しを読み終えたので、GPU に送ったら JS の配列を捨てる。
  // 自列車だけ、部品の種類をまたいでもう一段まとめる（ownTrainMerge.ts）。1段目の写しを読むので、捨てる前に。
  const ownTrainMergeStartedAt = performance.now();
  const ownTrainMerge = mergeOwnTrain(
    [train.userData.frontCar as THREE.Object3D, train.userData.rearCar as THREE.Object3D],
    train.userData.wheels as THREE.Mesh[],
  );
  // 側窓の元の1枚ずつは、車体検査で描くので残る（cabView.ts の createCabViewGlass）。
  if (!keepForAudits) ownTrainMerge.unusedSources.forEach((source) => source.removeFromParent());
  canvas.dataset.ownTrainMerge = `${ownTrainMerge.before}->${ownTrainMerge.after}`;
  canvas.dataset.ownTrainMergeMs = (performance.now() - ownTrainMergeStartedAt).toFixed(1);
  [...vehicleRenderMerge.merged, ...ownTrainMerge.merged].forEach((mesh) => releaseArraysAfterUpload(mesh.geometry));
  // 画面に写る大きさで簡略化する（otherTrainLod.ts）。自列車は通さない。
  const otherTrainLodRigs = otherTrainUnits.map((unit) => createOtherTrainLodRig(
    unit.root,
    [unit.frontCar, unit.rearCar],
    [unit.frontBogie, unit.centerBogie, unit.rearBogie, unit.bellowsAssembly],
  ));
  // 電車は建物と隠れた軌道のあとに描く（modernSightAids.ts の drawAfterTrackTrace）。対向列車は自列車の
  // 写しだが、順を付ける前に複製するので、ここで両方に付ける（2026-11-12、対向列車が軌道の透かしで
  // ぼけて見えていた）。
  // 建物に隠れた電車のシルエット（`trainGhost`）は同日にやめた（作者「線画が発達した今いらない」）。
  for (const root of [train, ...otherTrainUnits.map((unit) => unit.root)]) drawAfterTrackTrace(root);
  // 塗り分けだけの平塗り（陰影なし）。遠い対向列車の簡略形に貼る。
  const bodyPaintFlatTexture = createBodyPaintFlatTexture();
  // 遠い対向列車は簡略形で描く（otherTrainLod.ts）。簡略形の材質は外板と同じ
  // ままだと塗り分けが合わないので、塗り分けの平塗りに光を当てて描く。
  // 影マップは深度だけを描くので、差し替えても影は変わらない。
  // 編成ごとに1つ。遠ざかると薄くしてから消す（OTHER_TRAIN_CUTOFF_M）。
  const otherTrainFarPaints = otherTrainLodRigs.map((rig) => {
    const paint = new THREE.MeshStandardMaterial({ map: bodyPaintFlatTexture, roughness: 0.55, metalness: 0, transparent: true });
    rig.proxies.forEach((proxy) => {
      if (proxy instanceof THREE.Mesh) proxy.material = paint;
    });
    return paint;
  });
  // 車体の影は簡略形で描く（vehicleShadowPass.ts）。
  splitVehicleShadowLayers([train, ...otherTrainUnits.map((unit) => unit.root)], sun.shadow.camera);
  // ルックの彩度を車内だけ別にするための印（vehicleLookMask.ts）。自分の乗る編成だけ。
  canvas.dataset.vehicleLookMask = String(addVehicleLookMask(train));

  const inspectionStudio = new THREE.Group();
  const studioFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(70, 70),
    new THREE.MeshStandardMaterial({ color: 0xbfc3bf, roughness: 0.92, metalness: 0 }),
  );
  studioFloor.rotation.x = -Math.PI / 2;
  studioFloor.position.y = -0.015;
  studioFloor.receiveShadow = true;
  inspectionStudio.add(studioFloor);
  const inspectionGrid = new THREE.GridHelper(60, 60, 0x59615d, 0x929994);
  inspectionGrid.position.y = 0.01;
  inspectionStudio.add(inspectionGrid);
  inspectionStudio.visible = false;
  scene.add(inspectionStudio);

  const { renderPass, gtaoPass, bloomPass, composer } = await answered(createPostProcessing(renderer, scene, camera), "後処理の用意");
  beginEditionSweep = (historical) => composer.beginEditionSweep(historical);
  composer.sweepFocus = train;

  /**
   * レビュー用のレイヤ表示切替。
   *
   * 既存の `__tamadenCorridorFabric.setVisible` は1969年のfabric専用で、しかも
   * 建物パッケージが読めたときにしか生えない。レビューは両editionで同じように
   * 効かないと比較にならないので、`worldRoot` を名前で辿る形にする。名前は
   * どちらのeditionでも作られた場所で付けてあるので、これで足りる。
   */
  const REVIEW_LAYER_PATTERNS: Record<string, RegExp> = {
    terrain: /^(corridor-terrain|modern-terrain)/,
    streets: /^(corridor-streets-|modern-streets-|modern-junctions|modern-footways|modern-road-lod3$|road-area-2025$|route-carriageway-ribbon)/,
    buildings: /^(traced-buildings-|modern-buildings-)/,
    elevated: /^modern-elevated/,
    authored: /^(historical-world-assets|uemichi-|ohashi-|osaka-|shibuya-|tamaden-)/,
  };
  // ---- OSM参照レイヤ ----
  //
  // 生成した街を、元にした現況と重ねて見るための下敷き。出荷済みの街路
  // パッケージ（OSM由来、ODbL 1.0）の中心線をそのまま線で引く。
  //
  // **レビューで初めて表示したときに読む。** 走行には要らないので、edition の
  // 初回転送へは入れない（転送の予算）。1969年editionでも同じ現況を重ねられる
  // よう、editionが読んでいるものではなく現代版の un-1969-ised な方を使う。
  const osmReference = new THREE.Group();
  osmReference.name = "osm-reference-overlay";
  osmReference.visible = false;
  scene.add(osmReference);
  let osmReferenceRequested = false;
  const osmReferenceState: { attribution: string | null; roads: number; enabled: boolean } = {
    attribution: null, roads: 0, enabled: false,
  };
  const loadOsmReferenceOverlay = () => {
    if (osmReferenceRequested) return;
    osmReferenceRequested = true;
    void Promise.all([loadCorridorPackage(), loadOsmReference()]).then(([pkg, reference]) => {
      if (!pkg || !reference) return;
      const heightAt = makeHeightSampler(pkg.heightGrid);
      for (const cls of OSM_REFERENCE_CLASSES) {
        const kinds = new Set(cls.kinds);
        const points: number[] = [];
        for (const road of reference.roads) {
          if (!kinds.has(road.osmKind)) continue;
          for (let i = 0; i + 1 < road.polyline.length; i += 1) {
            const [ax, az] = road.polyline[i];
            const [bx, bz] = road.polyline[i + 1];
            const ay = heightAt(ax, az);
            const by = heightAt(bx, bz);
            if (ay === null || by === null) continue;
            // 地面から0.8m浮かせる。路面と同じ高さだとz-fightingで点滅する。
            points.push(ax, ay + 0.8, az, bx, by + 0.8, bz);
          }
        }
        if (!points.length) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
        const line = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
          color: cls.colour, transparent: true, opacity: 0.9, depthTest: false,
        }));
        line.name = `osm-reference-${cls.id}`;
        line.renderOrder = 3;
        osmReference.add(line);
      }
      osmReferenceState.attribution = reference.licence.attribution;
      osmReferenceState.roads = reference.roads.length;
      (window as Window & { __tamadenOsmReference?: object }).__tamadenOsmReference = {
        roads: reference.roads.length,
        licence: reference.licence,
        classes: osmReference.children.map((child) => child.name),
      };
    });
  };

  const reviewLayerHidden = new Set<string>();
  const setReviewLayer = (kind: string, visible: boolean) => {
    if (kind === "osm") {
      if (visible) loadOsmReferenceOverlay();
      osmReferenceState.enabled = visible;
      if (visible) reviewLayerHidden.delete(kind); else reviewLayerHidden.add(kind);
      return;
    }
    const pattern = REVIEW_LAYER_PATTERNS[kind];
    if (!pattern) return;
    if (visible) reviewLayerHidden.delete(kind); else reviewLayerHidden.add(kind);
    worldRoot.traverse((object) => {
      if (!object.name || !pattern.test(object.name)) return;
      object.visible = visible;
    });
  };

  /** 走行位置をレイヤへ伝える。描画ループが距離程の125m刻みが変わるたびに呼ぶ。 */
  const updateEditionForRoute = (routeDistanceM: number, reachM = 0) => {
    editionReach_m = reachM;
    edition.updateAlong(routeDistanceM);
    warmOtherEditionsAt(routeDistanceM);
  };

  /** 現代editionの見え方の補助を毎frame進める（A: 軌道の線、B1: 包み込む棟の膜）。 */
  // 軌道の線は電車のまわりだけ描く。電車の位置は視線の筒と同じ `portalRouteAnchorM`。
  const updateSightAids = (eye: THREE.Vector3, sightAids: SightAids, trackTraceShown: boolean, dtS: number, direction: number, pinned?: PinnedLook) => {
    if (trackTrace && trackTrace.generation === edition.instanceId()) trackTrace.trace.update(renderer, trackTraceShown, portalRouteAnchorM, direction);
    enclosureVeil.update(eye, sightAids.portal, dtS, portalUniforms.portalCentre.value, pinned);
    (window as Window & { __tamadenSightAids?: object }).__tamadenSightAids = { inside: enclosureVeil.insideIds(), veiled: enclosureVeil.veiledIds(), trace: Boolean(trackTrace?.trace.group.visible) };
  };
  const updatePeriodTraffic: TrafficUpdate = (clockS, view) => periodTrafficUpdate?.(clockS, view);
  return { updateSightAids, updatePeriodTraffic, changeEdition, prepareAssets1969, revealGate, setReviewLayer, updateEditionForRoute, portalUniforms, updatePortalRoute, osmReference, osmReferenceState, scene, renderer, composer, camera, orthographicCamera, renderPass, train, otherTrainUnits, otherTrainLodRigs, otherTrainFarPaints, sun, sunCascades, bloomPass, gtaoPass, inspectionStudio, environmentObjects, worldRoot, worldBackground, worldFog, contactLineStats, auditCabRoute, sky, syncSkyLook, worldEnvironment: environmentTexture, hemisphereLight, ambientLight, pipelineLink: link };
}
