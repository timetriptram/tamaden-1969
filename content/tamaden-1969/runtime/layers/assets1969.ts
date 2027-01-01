// 1969年版の手作業の資産の層（上通の pilot・大橋の回廊・渋谷の玉電ビルと周辺の鉄道・道玄坂・停留場）。createScene が組んだ edition の道具と材質を ctx で受け取る。
import * as THREE from "three";
import { createConcreteDetailTextureSteps, CONCRETE_DETAIL_TILE_M, createCorrugatedTextureSteps, drainSteps } from "../proceduralTextures";
import uemichiWorldPilot from "../../data/world/uemichi-world-pilot-rec3.json" with { type: "json" };
import { addMesh } from "../sceneShared";
import { createFootbridge1969, type FootbridgeAsset } from "../footbridge1969";
import { createRouteRibbonGeometry, intersectionsIn, orientToPlacement, setPlanarUv, setBoxMetricUv, createRouteWallGeometry, worldPoint, orientLocalZ } from "../routeFrame";
import uemichiOhashiWorld from "../../data/world/uemichi-ohashi-world-rec3.json" with { type: "json" };
import { createOhashiDepot } from "../sites/ohashi1969";
import { meguroRiverBridgeSpan, meguroRiverRoadsideSpan } from "../sites/meguroRiver1969";
import { createSangenjayaJunction } from "../sites/sangenjaya1969";
import { type PaintOf, createPaints } from "../sharedPaint";
import { mergeStaticParts } from "../staticPartMerge";
import { createPeriodTrafficLayer, type TrafficUpdate } from "../periodTrafficLayer";
import { STOPS } from "../tamadenRoute";
import { HISTORICAL_PAINT_NAME } from "../roadPaintDrape.ts";
import { createRoadSignals, createStreetLights } from "../linesideFittings";
import { UTILITY_POLE, createUtilityLines, planStreetLamps, planUtilityPoles } from "../utilityLines.ts";
import { DEPOT_CUTTING_WEST } from "../depotCutting.ts";
import { createTamadenTerminal, shibuyaStationStreetY, buildShibuyaPrivateTrack1969, createShibuyaTerminalTracks, GINZA_DEPOT_CUTTING } from "../sites/shibuya1969";
import { SHIBUYA_TERMINAL } from "../terminalDatum";
import { createDomedLandmark, type DomedLandmarkAsset } from "../historicalLandmarks.ts";
import dogenzakaWorld from "../../data/world/dogenzaka-1969.json" with { type: "json" };
import uemichiFrontage from "../../data/world/uemichi-frontage-1969.json" with { type: "json" };
import ohashiRoadside from "../../data/world/ohashi-roadside-1969.json" with { type: "json" };
import tamagawaRoadside from "../../data/world/tamagawa-roadside-1969.json" with { type: "json" };
import ohashiFootbridge from "../../data/world/ohashi-footbridge-1969.json" with { type: "json" };
import tamagawaFootbridges from "../../data/world/tamagawa-footbridges-1969.json" with { type: "json" };
import { createContextRail } from "../contextRail.ts";
import { createDogenzakaTransition, createDogenzakaShoppingGate } from "../sites/dogenzaka1969";
import { createSafetyZones } from "../safetyZones.ts";
import { kerbOnSide } from "../axisKerbs.ts";
import { BODY_MAX_HALF_WIDTH } from "../deha200Geometry";
import type { EditionLayerContext } from "./editionLayerContext";

// The hand-authored 1969 assets. Same treatment as the corridor fabric
// (corridorFabricLayer.ts): the edition no longer decides in code whether these exist.
//
// 作る所（assets1969Steps）と掛ける所（commitAssets1969）に分けてある（2026-11-25）。開いたときは
// 2025年版なので、初めて1969年へ替えると、押したその場でこの層を全部組んで約0.5秒止まっていた
// （iPhone の大きさの headless で、押した直後の JS が 0.53 秒）。作る所は場面にも共有の置き場にも
// 触らないので、2025年版を見ているあいだに裏で1 frame に1歩ずつ進めておける
// （prepareAssets1969Layer、createScene が呼ぶ）。層をまるごと裏で組まないのは、回廊fabric が
// 届いたときに共有のリボンを隠すから（createScene の warm の注）。この層は共有の置き場
// （歩道の縁・脇道の板・電柱・路面の塗り・車の更新）に書くだけなので、それを手元の置き場で
// 受けて、掛けるときに移す。

/** 作る所が書く、手元の置き場。掛けるときに本物の置き場（createScene の物）へ移す。 */
type Assets1969Stage = Pick<EditionLayerContext, "continuousEdging" | "crossStreetSlabs" | "utilityLines" | "roadPaint"> & {
  trafficUpdate: TrafficUpdate | null;
};

export interface Assets1969Prepared {
  root: THREE.Group;
  stage: Assets1969Stage;
  /** 区切りごとの仕事の時間 [ms]（歩みのあいだの待ちは数えない）。 */
  phases: Record<string, number>;
}

/** 裏で作り進めている1969年版の層。`step` は1歩進めて、作り終えたら true。 */
export interface Assets1969Preparation {
  step(): boolean;
  /** 残りをその場で全部進めて、作った物を返す。2回目からは同じ物を返す。 */
  finish(): Assets1969Prepared;
}

export function prepareAssets1969Layer(ctx: EditionLayerContext): Assets1969Preparation {
  const stage: Assets1969Stage = {
    continuousEdging: [],
    crossStreetSlabs: [],
    utilityLines: { group: null, lamps: [], materials: null, lampGroup: null, lampMaterials: null },
    roadPaint: { lane: null, historical: [], streetRails: [], guardrailParent: null, guardrail: null },
    trafficUpdate: null,
  };
  const steps = assets1969Steps({
    ...ctx,
    ...stage,
    setTrafficUpdate: (update) => { stage.trafficUpdate = update; },
    drapeRoadPaint: () => {},
  }, stage);
  let prepared: Assets1969Prepared | null = null;
  return {
    step() {
      if (prepared) return true;
      const next = steps.next();
      if (next.done) prepared = next.value;
      return prepared !== null;
    },
    finish() {
      prepared ??= drainSteps(steps);
      return prepared;
    },
  };
}

/** 1969年版の層を場面に掛ける。`preparation` が無ければ、その場で全部作る。 */
export function buildAssets1969Layer(ctx: EditionLayerContext, preparation: Assets1969Preparation = prepareAssets1969Layer(ctx)) {
  commitAssets1969(ctx, preparation.finish());
}

/** 部品を材質ごとにまとめる地物（staticPartMerge.ts）。形を後から変える物（横断歩道・レールの敷き直し）は入れない。 */
const MERGED_STATIC_ROOTS = [
  "ohashi-depot-rec2",
  "shibuya-ginza-line-1969",
  "shibuya-keio-inokashira-1969",
  "shibuya-jnr-yamanote-1969",
  "shibuya-toyoko-1969",
  "private-track-signal-cabin-1969",
  "shibuya-terminal-tracks",
] as const;

function* assets1969Steps(ctx: EditionLayerContext, stage: Assets1969Stage): Generator<void, Assets1969Prepared> {
  const {
    anisotropy,
    sidewalkTexture,
    asphaltTexture,
    asphaltNormalMap,
    groundDetail,
    continuousEdging,
    crossStreetSlabs,
    railMat,
    setTrafficUpdate,
    withPortalFade,
    roadMat,
    ballastMat,
    curbMat,
    roadPaint,
    utilityLines,
    withSurfaceDetail,
    withCarriagewaySun,
  } = ctx;
  // E（版の切り替えを軽くする仕事の続き）。この層だけが同期構築で、初回構築の761.8msはここに
  // 集中している。何を焼けば効くのかは内訳が決める（D）。
  //
  // ラベルは「直前の区間で何をしていたか」である。最初の計測ではマークを
  // 各処理の**後ろ**に置いたまま処理名で呼んでいたため、1つずつずれて読んで
  // いた（440.8msを「pilot」と報告したが、実際にはその手前のfacade texture
  // 生成だった）。宣言は必ず最初に置く。
  //
  // 裏で歩みに分けて作るので、区切りの時間は歩みのあいだの待ちを除いた仕事の時間で数える。
  const phases: Record<string, number> = {};
  let resumed = performance.now();
  let work = 0;
  const pause = () => { work += performance.now() - resumed; };
  const resume = () => { resumed = performance.now(); };
  const at = (label: string) => {
    pause();
    phases[label] = Math.round(work * 10) / 10;
    work = 0;
    resume();
  };
  // Everything this layer makes hangs off one group, so a swap can take it
  // out again in a single removal instead of hunting for it by name.
  const historicalRoot = new THREE.Group();
  historicalRoot.name = "historical-world-assets";
  const windowMat = new THREE.MeshPhysicalMaterial({ color: 0x263a40, roughness: 0.1, metalness: 0.28, transparent: true, opacity: 0.88, clearcoat: 0.7 });
  // 擁壁・銀座線の高架・北の擁壁など、現場打ちのコンクリート。目地・型枠の穴・雨だれは
  // 世界座標に投影する細部（createConcreteDetailTexture）。
  const concreteSteps = createConcreteDetailTextureSteps(anisotropy);
  let concreteStep = concreteSteps.next();
  while (!concreteStep.done) {
    pause();
    yield;
    resume();
    concreteStep = concreteSteps.next();
  }
  const concreteDetail = {
    map: concreteStep.value,
    scaleM: CONCRETE_DETAIL_TILE_M,
    albedoStrength: 0.9,
    roughnessStrength: 0.5,
    verticalOnly: 1,
  };
  const concreteMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xc6c0ae, roughness: 0.9 }), concreteDetail);
  // 専用軌道の北の擁壁は、暗いコンクリート（retainingMat）と同じ色にする（2026-11-09、空撮の赤ペンの質問5で
  // 作者が「暗くして残す」）。1968年1月の空撮（k112 のコマ225）では、北を向いた面は明るく写らない。
  const darkConcreteMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x8d887d, roughness: 0.95 }), concreteDetail);
  const urbanMetalMat = new THREE.MeshStandardMaterial({ color: 0x6c706d, roughness: 0.42, metalness: 0.68 });
  const pilotRoot = new THREE.Group();
  pilotRoot.name = uemichiWorldPilot.id;
  pilotRoot.userData = {
    partClass: "historical-world-pilot",
    reconstructionLevel: uemichiWorldPilot.reconstruction.level,
    routeRangeM: { ...uemichiWorldPilot.routeRangeM },
    sourceIds: [...uemichiWorldPilot.reconstruction.sourceIds],
    trafficLevel: uemichiWorldPilot.traffic.level,
  };
  historicalRoot.add(pilotRoot);
  at("pilot");
  yield;
  resume();
  const sidewalkMat = withCarriagewaySun(new THREE.MeshStandardMaterial({ color: 0xc9c5bb, map: sidewalkTexture.map, normalMap: sidewalkTexture.normalMap, roughness: 0.94 }));
  const parcelMats = [
    new THREE.MeshStandardMaterial({ color: 0x8f8878, roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: 0xa19987, roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: 0x77766d, roughness: 1 }),
  ];
  const crossStreetMat = withCarriagewaySun(withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x929390, map: asphaltTexture, normalMap: asphaltNormalMap, roughness: 0.96 }), groundDetail));
  const retainingMat = new THREE.MeshStandardMaterial({ color: 0x8d887d, roughness: 0.98 });
  const pilotStart = uemichiWorldPilot.routeRangeM.start;
  const pilotEnd = uemichiWorldPilot.routeRangeM.end;
  { const mesh = addMesh(pilotRoot, createRouteRibbonGeometry(-15.5, -12.22, -0.07, 180, pilotStart, pilotEnd, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], "uemichi-sidewalk-north");
    continuousEdging.push({ mesh, kind: "footway", lateralFrom: -15.5, lateralTo: -12.22, y: -0.07, startM: pilotStart, endM: pilotEnd, material: sidewalkMat }); }
  { const mesh = addMesh(pilotRoot, createRouteRibbonGeometry(12.22, 15.5, -0.07, 180, pilotStart, pilotEnd, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], "uemichi-sidewalk-south");
    continuousEdging.push({ mesh, kind: "footway", lateralFrom: 12.22, lateralTo: 15.5, y: -0.07, startM: pilotStart, endM: pilotEnd, material: sidewalkMat }); }
  const pilotCrossStreets = intersectionsIn(uemichiWorldPilot, pilotStart, pilotEnd);
  const parcelBreaks = [pilotStart, ...pilotCrossStreets.map(({ distanceM }) => distanceM), pilotEnd];
  for (let segment = 0; segment < parcelBreaks.length - 1; segment += 1) {
    const start = parcelBreaks[segment];
    const end = parcelBreaks[segment + 1];
    addMesh(pilotRoot, createRouteRibbonGeometry(-72, -15.52, -0.96, 64, start, end), parcelMats[segment % parcelMats.length], [0, 0, 0], [0, 0, 0], `uemichi-parcel-north-${segment + 1}`);
    addMesh(pilotRoot, createRouteRibbonGeometry(15.52, 72, -0.96, 64, start, end), parcelMats[(segment + 1) % parcelMats.length], [0, 0, 0], [0, 0, 0], `uemichi-parcel-south-${segment + 1}`);
  }
  pilotCrossStreets.forEach(({ asset }) => {
    const crossing = new THREE.Group();
    crossing.name = asset.id;
    // Local +Z now runs along the street itself, so the carriageway is
    // `width` across and `extent * 2` long. The old code hard-coded 118 x 8.2
    // regardless of the asset, which is why the pilot rendered 8.2 m wide
    // streets while its own data said 7.4 m.
    orientToPlacement(crossing, asset.placement);
    pilotRoot.add(crossing);
    const slab = addMesh(crossing, setPlanarUv(new THREE.BoxGeometry(asset.crossStreetWidthM, 0.08, asset.crossStreetExtentM * 2)), crossStreetMat, [0, -0.12, 0]);
    crossStreetSlabs.push({ asset, slab, material: crossStreetMat });
    [-15.8, 15.8].forEach((z) => addMesh(crossing, setBoxMetricUv(new THREE.BoxGeometry(asset.crossStreetWidthM, 0.11, 2.8), asset.crossStreetWidthM, 0.11, 2.8), sidewalkMat, [0, -0.04, z]));
  });
  // 道路信号は、写真に写る物だけ（国道246号の口の先の角、Sassy 0195）。2026-12-24 までは、2本目の横道に
  // 根拠の無い信号の柱を2本立てていて、広げた車道の中に残った。
  createRoadSignals(pilotRoot, uemichiWorldPilot.roadSignals, urbanMetalMat);

  const corridorRoot = new THREE.Group();
  corridorRoot.name = uemichiOhashiWorld.id;
  corridorRoot.userData = {
    partClass: "historical-world-corridor",
    reconstructionLevel: uemichiOhashiWorld.reconstruction.level,
    routeRangeM: { ...uemichiOhashiWorld.routeRangeM },
    sourceIds: [...uemichiOhashiWorld.reconstruction.sourceIds],
    trafficLevel: uemichiOhashiWorld.traffic.level,
    zones: uemichiOhashiWorld.zones.map(({ id, level }) => ({ id, level })),
  };
  historicalRoot.add(corridorRoot);
  at("pilotの地物");
  yield;
  resume();
  const sharedApproach = uemichiOhashiWorld.supplementalRanges[0];
  { const mesh = addMesh(corridorRoot, createRouteRibbonGeometry(-15.5, -12.22, -0.07, 128, sharedApproach.startM, sharedApproach.endM, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], "dogenzaka-shared-approach-sidewalk-north");
    continuousEdging.push({ mesh, kind: "footway", lateralFrom: -15.5, lateralTo: -12.22, y: -0.07, startM: sharedApproach.startM, endM: sharedApproach.endM, material: sidewalkMat }); }
  // 南の歩道と区画の帯は、銀座線の車庫の西の部分の掘割（route 280〜368 m、玉電より低い）では張らない。
  // 玉電の高さの帯が、下げた地面の上に浮いていた（2026-11-09、作者の赤ペン「三角のテクスチャ欠け」）。
  const southSpans: Array<[number, number]> = [[sharedApproach.startM, GINZA_DEPOT_CUTTING.fromM], [GINZA_DEPOT_CUTTING.toM, sharedApproach.endM]];
  southSpans.forEach(([startM, endM], i) => {
    const segments = Math.max(8, Math.round((128 * (endM - startM)) / (sharedApproach.endM - sharedApproach.startM)));
    const suffix = i ? "-west" : "";
    // 歩道の帯は、掘割の西の続き（depotCutting.ts）が終わる所から。
    const walkFromM = i ? DEPOT_CUTTING_WEST.toM + 5 : startM;
    const mesh = addMesh(corridorRoot, createRouteRibbonGeometry(12.22, 15.5, -0.07, segments, walkFromM, endM, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], `dogenzaka-shared-approach-sidewalk-south${suffix}`);
    continuousEdging.push({ mesh, kind: "footway", lateralFrom: 12.22, lateralTo: 15.5, y: -0.07, startM: walkFromM, endM, material: sidewalkMat });
    addMesh(corridorRoot, createRouteRibbonGeometry(15.52, 60, -0.96, segments, startM, endM), parcelMats[1], [0, 0, 0], [0, 0, 0], `dogenzaka-shared-approach-parcel-south${suffix}`);
  });
  addMesh(corridorRoot, createRouteRibbonGeometry(-60, -15.52, -0.96, 128, sharedApproach.startM, sharedApproach.endM), parcelMats[0], [0, 0, 0], [0, 0, 0], "dogenzaka-shared-approach-parcel-north");
  intersectionsIn(uemichiOhashiWorld, sharedApproach.startM, sharedApproach.endM).forEach(({ asset }) => {
    const crossing = new THREE.Group();
    crossing.name = asset.id;
    orientToPlacement(crossing, asset.placement);
    corridorRoot.add(crossing);
    const slab = addMesh(crossing, setPlanarUv(new THREE.BoxGeometry(asset.crossStreetWidthM, 0.08, asset.crossStreetExtentM * 2)), crossStreetMat, [0, -0.12, 0]);
    crossStreetSlabs.push({ asset, slab, material: crossStreetMat });
  });
  const corridorStart = uemichiOhashiWorld.routeRangeM.start;
  const corridorEnd = uemichiOhashiWorld.routeRangeM.end;
  const corridorCrossStreets = intersectionsIn(uemichiOhashiWorld, corridorStart, corridorEnd);
  { const mesh = addMesh(corridorRoot, createRouteRibbonGeometry(-15.5, -12.22, -0.07, 300, corridorStart, corridorEnd, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], "uemichi-ohashi-sidewalk-north");
    continuousEdging.push({ mesh, kind: "footway", lateralFrom: -15.5, lateralTo: -12.22, y: -0.07, startM: corridorStart, endM: corridorEnd, material: sidewalkMat }); }
  { const mesh = addMesh(corridorRoot, createRouteRibbonGeometry(12.22, 15.5, -0.07, 300, corridorStart, corridorEnd, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], "uemichi-ohashi-sidewalk-south");
    continuousEdging.push({ mesh, kind: "footway", lateralFrom: 12.22, lateralTo: 15.5, y: -0.07, startM: corridorStart, endM: corridorEnd, material: sidewalkMat }); }
  const river = uemichiOhashiWorld.surfaces.river;
  // 道路際の敷地の帯は、目黒川の水路が掛かる所で切る。水路は道を斜めに横切るので、切る範囲は北と南で違う。
  const parcelOuterM = uemichiOhashiWorld.surfaces.parcelOuterOffsetM;
  ([[-1, "north"], [1, "south"]] as const).forEach(([side, name], sideIndex) => {
    const gap = meguroRiverRoadsideSpan(side, 15.52 - 1, parcelOuterM + 1);
    const ranges: Array<readonly [number, number]> = gap
      ? [[corridorStart, Math.min(corridorEnd, gap.fromM - 1)], [Math.max(corridorStart, gap.toM + 1), corridorEnd]]
      : [[corridorStart, corridorEnd]];
    ranges.forEach(([start, end], index) => {
      if (end - start < 1) return;
      const [from, to] = side < 0 ? [-parcelOuterM, -15.52] : [15.52, parcelOuterM];
      addMesh(corridorRoot, createRouteRibbonGeometry(from, to, -0.96, 128, start, end), parcelMats[(index + sideIndex) % parcelMats.length], [0, 0, 0], [0, 0, 0], `uemichi-ohashi-parcel-${name}-${index + 1}`);
    });
  });
  corridorCrossStreets.forEach(({ asset }) => {
    const crossing = new THREE.Group();
    crossing.name = asset.id;
    orientToPlacement(crossing, asset.placement);
    corridorRoot.add(crossing);
    const slab = addMesh(crossing, setPlanarUv(new THREE.BoxGeometry(asset.crossStreetWidthM, 0.08, asset.crossStreetExtentM * 2)), crossStreetMat, [0, -0.12, 0]);
    crossStreetSlabs.push({ asset, slab, material: crossStreetMat });
    [-15.8, 15.8].forEach((z) => addMesh(crossing, setBoxMetricUv(new THREE.BoxGeometry(asset.crossStreetWidthM, 0.11, 2.8), asset.crossStreetWidthM, 0.11, 2.8), sidewalkMat, [0, -0.04, z]));
  });

  pause();
  yield;
  resume();
  const riverGroup = new THREE.Group();
  riverGroup.name = "meguro-river-crossing-rec2";
  riverGroup.userData = { partClass: "historical-landmark", reconstructionLevel: "REC-2", sourceIds: ["REF-RTE-SASSY-OHASHI-1969", "REF-GEO-PLATEAU-13110-2025"] };
  corridorRoot.add(riverGroup);
  // 水面・川底・護岸は、地面を抜く地形の層が置く（sites/meguroRiver1969.ts）。ここは玉川通りの橋：
  // 歩道の外の縁を水路が横切る範囲に、欄干と、床版の小口を立てる。欄干の形を写した資料はまだ無い。
  const parapetMat = retainingMat.clone();
  parapetMat.side = THREE.DoubleSide;
  ([[-1, "north", Math.abs(river.bridge.northEdgeLateralM)], [1, "south", Math.abs(river.bridge.southEdgeLateralM)]] as const).forEach(([side, name, edgeM]) => {
    const span = meguroRiverBridgeSpan(side * edgeM);
    if (!span) return;
    const parapetLateralM = edgeM + 0.13;
    const fromM = span.fromM - 1;
    const toM = span.toM + 1;
    const segments = Math.max(2, Math.ceil((toM - fromM) / 2));
    // 縁石から橋の縁までの歩道の、水路の上に床を張る。内側の縁は縁石の表から取り、歩道の角と段にならないようにする。
    const kerbM = kerbOnSide((span.fromM + span.toM) / 2, side);
    if (kerbM !== null && edgeM > kerbM + 0.2) {
      const inner = meguroRiverBridgeSpan(side * kerbM);
      const deckFromM = Math.min(fromM, (inner?.fromM ?? fromM) - 1);
      const deckToM = Math.max(toM, (inner?.toM ?? toM) + 1);
      const a = side * kerbM;
      const b = side * edgeM;
      addMesh(riverGroup, createRouteRibbonGeometry(Math.min(a, b), Math.max(a, b), -0.07, Math.max(2, Math.ceil((deckToM - deckFromM) / 2)), deckFromM, deckToM, undefined, true), sidewalkMat, [0, 0, 0], [0, 0, 0], `meguro-river-bridge-deck-${name}`);
    }
    for (const [lateralM, heightM, part] of [[parapetLateralM - 0.13, river.parapetHeightM, "inner"], [parapetLateralM + 0.13, river.parapetHeightM, "outer"]] as const) {
      addMesh(riverGroup, createRouteWallGeometry(side * lateralM, heightM, segments, fromM, toM), parapetMat, [0, 0, 0], [0, 0, 0], `meguro-river-parapet-${name}-${part}`);
    }
    addMesh(riverGroup, createRouteRibbonGeometry(Math.min(side * (parapetLateralM - 0.13), side * (parapetLateralM + 0.13)), Math.max(side * (parapetLateralM - 0.13), side * (parapetLateralM + 0.13)), river.parapetHeightM, segments, fromM, toM), parapetMat, [0, 0, 0], [0, 0, 0], `meguro-river-parapet-${name}-top`);
  });

  // 大橋の安全地帯は他の停留場と同じく createSafetyZones が作る（停留場の距離程）。

  const depotGroundMat = new THREE.MeshStandardMaterial({ color: 0x77746a, roughness: 1 });
  // 庫の屋根は波板（Sassy 0122、隣の小屋も波板鉄板張り）。
  const corrugatedSteps = createCorrugatedTextureSteps(anisotropy);
  let corrugatedStep = corrugatedSteps.next();
  while (!corrugatedStep.done) {
    pause();
    yield;
    resume();
    corrugatedStep = corrugatedSteps.next();
  }
  const corrugated = corrugatedStep.value;
  const depotRoofMat = new THREE.MeshStandardMaterial({ color: 0x9a9c98, map: corrugated.map, normalMap: corrugated.normalMap, roughness: 0.7, metalness: 0.25 });
  pause();
  yield;
  resume();
  // 本線の架線の線と同じ色。
  const depotWireMat = new THREE.MeshStandardMaterial({ color: 0x202725, roughness: 0.42, metalness: 0.72 });
  createOhashiDepot(corridorRoot, railMat, depotGroundMat, depotRoofMat, roadMat, depotWireMat);
  pause();
  yield;
  resume();
  roadPaint.streetRails = createSangenjayaJunction(corridorRoot, railMat, ballastMat).streetRails;
  pause();
  yield;
  resume();
  setTrafficUpdate(createPeriodTrafficLayer(corridorRoot).update);

  // No street trees along 玉川通り. Both corridor photographs that show the
  // carriageway (Sassy 0112, 東急フォトミュージアム 品番02088001900) show
  // the kerb carrying utility poles, curved-arm street lights and signs and
  // nothing else; the greenery in frame is wooded slope standing behind the
  // built frontage, not planting. Trees every 72 m on the footway were an
  // invention, and a conspicuous one.
  //
  // The four that were left on the 専用軌道 (route 106–322 m, ±6.15 m) went the
  // same way on 2026-10-28: photos 東急フォトミュージアム 品番02088001741, Sassy 0046, 0049 and the マイナビニュース（2018年7月8日）の写真
  // yard view all show that edge, and it carries ballast, the depot deck's
  // posts, the retaining wall and the signal cabin, not trees.
  at("corridorの地物＋手続き建物");
  yield;
  resume();

  const streetLampMetal = new THREE.MeshStandardMaterial({ color: 0x4c5451, roughness: 0.38, metalness: 0.75 });
  const streetLampGlow = new THREE.MeshStandardMaterial({ color: 0xffefc0, emissive: 0xffd77d, emissiveIntensity: 1.15, roughness: 0.3 });
  // 街灯は架線の柱に付ける（Sassy 0114・0115）。脇道の口で柱をずらしたら付け直す（drapeRoadPaint）。
  const streetLamps = planStreetLamps();
  utilityLines.lampGroup = new THREE.Group();
  utilityLines.lampGroup.name = "street-lights-1969";
  historicalRoot.add(utilityLines.lampGroup);
  utilityLines.lampMaterials = [streetLampMetal, streetLampGlow];
  createStreetLights(utilityLines.lampGroup, streetLamps, streetLampMetal, streetLampGlow);
  // 歩道の縁の電柱と配電線（utilityLines.ts）。架線の柱の中ほどに立て、街灯の近くは抜く。
  // 脇道の口を避けるのは街路が読めてから（drapeRoadPaint で組み直す）。
  utilityLines.lamps = streetLamps;
  utilityLines.materials = {
    pole: new THREE.MeshStandardMaterial({ color: UTILITY_POLE.colour, roughness: 0.88 }),
    hardware: streetLampMetal,
    insulator: new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.35 }),
    wire: new THREE.MeshStandardMaterial({ color: 0x1d1f1e, roughness: 0.6, metalness: 0.3 }),
  };
  utilityLines.group = new THREE.Group();
  utilityLines.group.name = "utility-lines-1969";
  historicalRoot.add(utilityLines.group);
  createUtilityLines(utilityLines.group, planUtilityPoles(streetLamps), utilityLines.materials);
  at("並木＋街灯");
  yield;
  resume();

  createTamadenTerminal(historicalRoot, concreteMat, windowMat, urbanMetalMat);
  // 玉電ビルは俯瞰でも立てたまま、電車を見る視点では視線の筒で透かす
  // （`sightOnly`）。材質は他と共有しているので、写してから掛ける。掛けるのは、下の mergeStaticParts で
  // 部品をまとめるとき（色だけが違う材質は、どの棟の物も1つの材質になる。sharedPaint.ts）。
  const fadedPaints = createPaints((copy) => withPortalFade(copy, null, { sightOnly: true, rimAlpha: 0.2 }));
  const plainPaints = createPaints();
  const mergeRoots: [THREE.Object3D, PaintOf][] = [];
  const fadeForSight = (root: THREE.Object3D | undefined) => {
    if (root) mergeRoots.push([root, fadedPaints]);
  };
  fadeForSight(historicalRoot.getObjectByName("shibuya-tamaden-terminal-rec2"));
  // 駅前のlandmark（`historicalLandmarks.ts`、2026-10-07）。地面は玉電ビルと同じ
  // 駅前の街路面（軌道の起点から1階分下）。電車を見る視点では同じく透かす。
  {
    const stationStreetY = shibuyaStationStreetY();
    const landmarkMaterials = {
      wall: new THREE.MeshStandardMaterial({ color: 0xd9d4c6, roughness: 0.82 }),
      band: windowMat,
      dome: new THREE.MeshStandardMaterial({ color: 0xeef0ec, roughness: 0.35, metalness: 0.25 }),
    };
    SHIBUYA_TERMINAL.assets.forEach((asset) => {
      if (asset.type !== "landmark-structure" || !["domed-block", "banded-block"].includes((asset as { form?: string }).form ?? "")) return;
      fadeForSight(createDomedLandmark(historicalRoot, asset as unknown as DomedLandmarkAsset, stationStreetY, landmarkMaterials));
    });
    // 駅ビルの西から道玄坂上までの沿道（1968年の空撮の立体復元）。坂を上るので、地面は資産ごとの `groundM`
    // （外形の下の地形の一番低い所）。
    // 上通の先の沿道（拡幅した側に建ったビル）も同じ組み方。
    [...dogenzakaWorld.assets, ...uemichiFrontage.assets].forEach((asset) => {
      fadeForSight(createDomedLandmark(historicalRoot, asset as unknown as DomedLandmarkAsset, asset.groundM, landmarkMaterials));
    });
    // 大橋の東の沿道と、玉電池尻〜三軒茶屋の沿道の、停留場の写真で形の読める棟。
    [...ohashiRoadside.assets, ...tamagawaRoadside.assets].forEach((asset) => {
      fadeForSight(createDomedLandmark(historicalRoot, asset as unknown as DomedLandmarkAsset, asset.groundM, landmarkMaterials));
    });
    // 大橋・三宿・三軒茶屋の歩道橋。
    [...ohashiFootbridge.assets, ...tamagawaFootbridges.assets].forEach((asset) => {
      fadeForSight(createFootbridge1969(historicalRoot, asset as unknown as FootbridgeAsset));
    });
  }
  at("玉電ビル");
  yield;
  resume();
  // 駅前の「周辺の鉄道」（銀座線の高架と車庫、井の頭線の渋谷駅）。資産の
  // 絶対座標の折れ線から組み立てる（`contextRail.ts`、2026-10-08に作り直した）。
  {
    const stationStreetY = shibuyaStationStreetY();
    // 銀座線の車庫の床の下（東急フォトミュージアム 品番02088001741では張り出した桁の奥が暗く沈んでいる）。
    // 光を受けない色で塗る。標準の材質では空の照り返しで青灰色に浮いていた。
    const recessMat = new THREE.MeshBasicMaterial({ color: 0x1c1c1a });
    // その奥の壁の仕上げ。頂点の色が「淡い帯に対する明るさの比」なので、ここの色で画面の明るさへ直す：
    // 光を受けない色の線形 0.0116 が、もやの分を除いて帯の約0.044倍に写ること（東急フォトミュージアム 品番02088001741 と
    // 同じ視点の画で測った）と、波板の絵の平均（線形 約0.22）から。
    const claddingScale = 0.0116 / 0.044 / 0.22;
    const claddingMat = new THREE.MeshBasicMaterial({ map: corrugated.map, vertexColors: true, color: new THREE.Color(claddingScale, claddingScale * 0.98, claddingScale * 0.91) });
    // 銀座線の床の専用軌道に面する縁（東急フォトミュージアム 品番02088001741：目地の見えない淡いコンクリートの帯）。
    const plainConcreteMat = new THREE.MeshStandardMaterial({ color: 0xc6c0ae, roughness: 0.9 });
    const contextRails: Array<Parameters<typeof createContextRail>[1]> = [];
    SHIBUYA_TERMINAL.assets.forEach((asset) => {
      if (asset.type === "context-rail") contextRails.push(asset);
    });
    for (const asset of contextRails) {
      createContextRail(historicalRoot, asset, stationStreetY, { concrete: concreteMat, metal: urbanMetalMat, rail: railMat, recess: recessMat, recessCladding: claddingMat, plainConcrete: plainConcreteMat });
      pause();
      yield;
      resume();
    }
  }
  buildShibuyaPrivateTrack1969(historicalRoot, concreteMat, darkConcreteMat, urbanMetalMat);
  at("context-rail＋専用軌道");
  yield;
  resume();
  createShibuyaTerminalTracks(historicalRoot, railMat);
  at("渋谷ターミナル軌道");
  yield;
  resume();
  createDogenzakaTransition(
    historicalRoot,
    concreteMat,
    roadMat,
    withCarriagewaySun(new THREE.MeshStandardMaterial({ color: 0xc9c5bb, map: sidewalkTexture.map, normalMap: sidewalkTexture.normalMap, roughness: 0.94, side: THREE.DoubleSide })),
    curbMat,
    ballastMat,
  );
  createDogenzakaShoppingGate(historicalRoot, urbanMetalMat);
  at("道玄坂遷移");
  yield;
  resume();
  // 停留場の端の横断歩道と停止線（REF-RTE-SAFETY-ZONE-1969）。島そのものは両方の版で共有するので
  // createScene が worldRoot に置く。
  historicalRoot.add(createSafetyZones(STOPS, BODY_MAX_HALF_WIDTH, "paint"));
  roadPaint.historical = [];
  roadPaint.guardrailParent = historicalRoot;
  roadPaint.guardrail = null;
  historicalRoot.traverse((object) => {
    if (HISTORICAL_PAINT_NAME.test(object.name)) roadPaint.historical.push(object as THREE.Mesh);
  });
  at("停留場");
  yield;
  resume();
  // 動かない部品を、地物ごとに材質でまとめて draw call を減らす。
  for (const name of MERGED_STATIC_ROOTS) {
    const root = historicalRoot.getObjectByName(name);
    if (root) mergeRoots.push([root, plainPaints]);
  }
  for (const [root, paints] of mergeRoots) {
    mergeStaticParts(root, undefined, paints);
    pause();
    yield;
    resume();
  }
  at("部品をまとめる");
  return { root: historicalRoot, stage, phases };
}

/** 作った物を場面に掛け、手元の置き場を本物へ移す。押したその場で走る所なので、軽い物だけ。 */
function commitAssets1969(ctx: EditionLayerContext, prepared: Assets1969Prepared) {
  const startedAt = performance.now();
  const { root: historicalRoot, stage, phases } = prepared;
  ctx.continuousEdging.push(...stage.continuousEdging);
  ctx.crossStreetSlabs.push(...stage.crossStreetSlabs);
  Object.assign(ctx.utilityLines, stage.utilityLines);
  ctx.roadPaint.historical = stage.roadPaint.historical;
  ctx.roadPaint.streetRails = stage.roadPaint.streetRails;
  ctx.roadPaint.guardrailParent = stage.roadPaint.guardrailParent;
  ctx.roadPaint.guardrail = stage.roadPaint.guardrail;
  ctx.setTrafficUpdate(stage.trafficUpdate);
  ctx.drapeRoadPaint();
  (window as Window & { __tamadenHistoricalBuildPhases?: unknown }).__tamadenHistoricalBuildPhases =
    { ...phases, "掛ける": Math.round((performance.now() - startedAt) * 10) / 10 };
  // 何がdraw callを占めているかを数えられるようにする。焼く対象は推測でなく
  // ここから決める。
  {
    const byPrefix: Record<string, { meshes: number; triangles: number }> = {};
    historicalRoot.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const name = object.name || object.parent?.name || "(unnamed)";
      const key = name.replace(/[-_]?\d+$/, "").replace(/^(uemichi|ohashi|shibuya)-/, "$1-") || "(unnamed)";
      const bucket = (byPrefix[key] ??= { meshes: 0, triangles: 0 });
      bucket.meshes += object instanceof THREE.InstancedMesh ? object.count : 1;
      const index = object.geometry.getIndex();
      const count = index ? index.count : (object.geometry.getAttribute("position")?.count ?? 0);
      bucket.triangles += (count / 3) * (object instanceof THREE.InstancedMesh ? object.count : 1);
    });
    (window as Window & { __tamadenHistoricalMakeup?: unknown }).__tamadenHistoricalMakeup = byPrefix;
  }
  ctx.edition.attach(ctx.edition.generation(), historicalRoot);
}
