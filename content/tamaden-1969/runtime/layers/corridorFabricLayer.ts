// 1969年版の地形と街路の層（corridor fabric：地形、街路のタイル、歩道と交差点、航空写真 trace の建物）。
// 形とパッケージの読み方は corridorFabric.ts、ここはそれを場面に置く。createScene が組んだ edition の道具と材質を ctx で受け取る。
import { RC_ALTERNATE_FROM, RC_BLANK_VARIANT, RC_LAYOUTS, RC_SMALL_WINDOW_VARIANT, RC_VARIANTS, TIMBER_FRONTS } from "../houseFronts1969.ts";
import { createShopFrontTexture, SHOP_FRONT_BAYS, SHOP_FRONT_TILE_M } from "../shopFronts1969.ts";
import { createTimberFrontTexture, TIMBER_FRONT_TILE_M } from "../timberFronts1969.ts";
import { createMeguroRiverChannel, meguroRiverChannelQuads } from "../sites/meguroRiver1969";
import { ohashiDepotGroundNodes } from "../sites/ohashi1969";
import { HISTORICAL_TILES_BASE_URL, loadCorridorPackage, loadHistoricalStreets, attributionLines, clampHeightGrid, raiseHeightGrid, raiseHeightGridInPolygon, makeHeightSampler, plotnessFromGrid, buildTerrainGeometry, RoadLod3Coverage, makeTerrainPlaneSampler, type CorridorRoad, roadRunsAlongRibbon, type HistoricalStreetTile, loadHistoricalStreetTile, loadStreetSurfaceTile, dropCoveredTriangles, buildRoadGeometries, buildJunctionGeometry, buildFootwayGeometry, buildStreetSurfaceGeometry, loadHistoricalBuildingIndex, type BuildingType, loadHistoricalBuildingTile, type BuildingPackage, buildBuildingMeshes, KANBAN_LAYOUT_COUNT, SHOPFRONT_STYLE_COUNT, type FixedKanbanFront } from "../corridorFabric";
import { trackStartupLoad } from "../loadingProgress.ts";
import * as THREE from "three";
import { depotCuttingWestGeometries, depotCuttingWestHoles, inDepotCuttingWest } from "../depotCutting.ts";
import { shibuyaStationStreetY, GINZA_DEPOT_CUTTING, ginzaDepotFloorY } from "../sites/shibuya1969";
import { SHIBUYA_TERMINAL } from "../terminalDatum";
import { contextRailTerrainCutNodes, contextRailCutCovers } from "../contextRail.ts";
import { SHARED_TRACK_START, routeX, routeZ, elevationFor, SPINE_LENGTH, BASE_ROUTE_LENGTH } from "../tamadenRoute";
import { routeReferenceFor } from "../worldPlacement";
import { ASPHALT_COLOUR, createFacadeDetailTexture, createKawaraRoofTexture } from "../proceduralTextures";
import BUILDING_OVERRIDES from "../../reference/annotations/REF-WRD-BUILDING-OVERRIDES.json" with { type: "json" };
import PHOTO_MATCHED_BUILDINGS from "../../reference/annotations/REF-WRD-PHOTO-MATCHED-BUILDINGS.json" with { type: "json" };

import { createTileStreamer, routeTileWindow } from "../tileStreamer.ts";
import type { ContextRailAsset } from "../worldAssetTypes";
import { type PlazaTree, disposePlazaTrees, buildPlazaTrees } from "../plazaTrees.ts";
import { buildParkedRoadVehicles } from "../parkedBuses.ts";
import { buildHachikoPlaza1969 } from "../sites/hachikoPlaza1969.ts";
import { buildWestBusBayLine1969 } from "../sites/westBusBayLine1969.ts";
import DOGENZAKA_LOT from "../../data/world/dogenzaka-lot-1968.json" with { type: "json" };
import { DOGENZAKA_EXIT_SE_KERB, DOGENZAKA_EXIT_SE_KERB_END_M, dogenzakaExitSeKerbAt } from "../sites/dogenzaka1969";
import { createResidentRebuilder } from "../slicedJob.ts";
import { receiveShadowOnly } from "../shadowReceiverOnly.ts";
import { disposeGeometriesAfterRender } from "../disposeAfterRender.ts";
import { setPlanarUv, createRouteRibbonGeometry, kerbGeometry, createRouteCurve } from "../routeFrame";
import type { SurfaceDetail } from "../sceneShared";
import { replaceReusingInstanced } from "../instancedReuse.ts";
import type { WorldLayerSpec } from "../worldLayers.ts";
import type { EditionLayerContext } from "./editionLayerContext";

/** 間口を割らない建物の中心（写真で外形と高さを合わせた行）。 */
const KEEP_WHOLE_CENTRES: ReadonlyArray<readonly [number, number]> = [
  ...Object.values(BUILDING_OVERRIDES.overrides as Record<string, { footprint?: { x: number; z: number } }>)
    .flatMap((o) => (o.footprint ? [[o.footprint.x, o.footprint.z] as const] : [])),
  ...PHOTO_MATCHED_BUILDINGS.groups.flatMap((g) => g.buildings.map((b) => [b.x, b.z] as const)),
];

/** 写真で高さを測った建物の、中心と階高（m）。 */
const READ_STOREY_HEIGHTS: ReadonlyArray<readonly [number, number, number]> = PHOTO_MATCHED_BUILDINGS.groups.flatMap((g) =>
  (g.buildings as ReadonlyArray<{ x: number; z: number; storeys: number; heightM?: number }>)
    .flatMap((b) => (b.heightM ? [[b.x, b.z, b.heightM / b.storeys] as const] : [])));

/** 線路と一緒に動かした家（今の中心と、動かす前の中心）。 */
const MOVED_ROWS = BUILDING_OVERRIDES.movedRows.rows;

/** 正面の見た目を行に書いた建物。 */
const FIXED_FRONTS = PHOTO_MATCHED_BUILDINGS.groups.flatMap((g) =>
  (g.buildings as ReadonlyArray<{ x: number; z: number; front?: FixedKanbanFront }>).flatMap((b) => (b.front ? [{ x: b.x, z: b.z, front: b.front }] : [])));


// Real corridor ground and streets, loaded after the scene is up.
//
// The ribbons createScene lays first are a stand-in: they follow the route,
// extend only 85 m either side, and take their height from the line's own
// vertical profile, which is the approximation the placement helpers in
// routeFrame.ts warn about. The 10 m PLATEAU grid covers 1,700 x 1,160 m at surveyed
// heights, so once it arrives the ribbons are hidden rather than drawn under
// it, where they would z-fight wherever the two disagree.
// Which layers a world edition is made of is scenario DATA now, not a branch
// on the edition name (the layer catalogue). The call site stays exactly
// where it was, because the order layers are built in is a property of this
// function and must not become something a data file can rearrange.
export function buildCorridorFabricLayer(ctx: EditionLayerContext, spec: WorldLayerSpec) {
  const {
    edition,
    asphaltTexture,
    asphaltNormalMap,
    groundDetail,
    sidewalkTexture,
    drapeRoadPaint,
    CARRIAGEWAY_HALF_M,
    carriagewayParts,
    continuousEdging,
    curbMat,
    worldRoot,
    crossStreetSlabs,
    anisotropy,
    withSurfaceDetail,
    withCarriagewaySun,
    withRoofSurface,
  } = ctx;
  const generation = edition.generation();
  // 読む場所はシナリオが宣言する（`package` と `tiles`）。宣言が無ければ従来の場所。
  const tilesBase = spec.tiles ?? HISTORICAL_TILES_BASE_URL;
  // What this layer has to say to the debug hook, merged rather than replaced:
  // the street and building tiles arrive in any order.
  const publishFabric = (fields: Record<string, unknown>) => {
    const w = window as Window & { __tamadenCorridorFabric?: Record<string, unknown> };
    w.__tamadenCorridorFabric = { ...(w.__tamadenCorridorFabric ?? {}), ...fields };
  };
  void trackStartupLoad(Promise.all([loadCorridorPackage(spec.package), loadHistoricalStreets(tilesBase)])).then(([pkg, streetLayer]) => {
    if (!pkg) return; // the line, vehicle and terminal do not depend on this
    // The street layer comes in route tiles; what is not per tile -
    // the footway assumption, the spans the network leaves bare, the licence
    // and the street names along the line - comes with its index.
    if (streetLayer) {
      pkg.footway = (streetLayer.index.footway ?? null) as typeof pkg.footway;
      pkg.routeRibbonSpans = streetLayer.index.routeRibbonSpans ?? [];
      pkg.streetsOsm = {
        count: streetLayer.index.totals.roads,
        licence: streetLayer.index.licence,
        carriagewaySegments: streetLayer.index.carriagewaySegments ?? [],
      };
    }
    const fabric = new THREE.Group();
    fabric.name = "corridor-fabric";
    fabric.userData = {
      partClass: "corridor-fabric",
      sourceIds: [...(pkg.attribution.sourceMasterIds as string[] ?? [])],
      attribution: attributionLines(pkg),
    };
    if (!edition.attach(generation, fabric)) return;

    // 井の頭線の構内の掘割：2025年のDEMは今の渋谷の地面で、1969年の
    // 構内の上まで埋まっている。1969年版だけ、床の下まで地形を下げる。現代版と
    // 共有するパッケージは書き換えず、この版の格子だけを作る。
    let heightGrid1969 = pkg.heightGrid;
    {
      const stationStreetY = shibuyaStationStreetY();
      for (const asset of SHIBUYA_TERMINAL.assets) {
        if (asset.type !== "context-rail") continue;
        const nodes = contextRailTerrainCutNodes(asset, stationStreetY, heightGrid1969);
        if (nodes.length) heightGrid1969 = clampHeightGrid(heightGrid1969, nodes);
      }
      // 道玄坂の10階のビルの脇の駐車場（2026-11-09、空撮 2:16〜2:32 の赤ペン、作者承認 a）：
      // 1968年は平らで約31 m、専用軌道は東へ下がる掘割の中を通り、北の脇は斜面（8mm 0:20）。
      // 今の地面（DEM）は約28 m で低いので、この版だけ駐車場の格子点を上げる。軌道の脇は
      // 下の専用軌道の切り下げ（道床の縁から格子1つ分）で下がるので、そのあいだが法面になる。
      heightGrid1969 = raiseHeightGridInPolygon(heightGrid1969, DOGENZAKA_LOT.polygon, DOGENZAKA_LOT.levelM);
      // 玉電の専用軌道：縦断を記録から引き直したので、route 約290〜410 m
      // では線路が今の地面（DEM）より最大約2 m低く、地面に埋もれていた。専用軌道の道床の縁から
      // 格子1つ分までの地形を、道床の下（レール面から0.45 m下）まで下げる。両脇の壁（route 290 m
      // から西）がその縁を受ける。
      const g = heightGrid1969;
      const reach = 5.3 + g.stepM;
      const xs: number[] = [];
      const zs: number[] = [];
      for (let d = 0; d <= SHARED_TRACK_START; d += 10) { xs.push(routeX(d)); zs.push(routeZ(d)); }
      const i0 = Math.max(0, Math.floor((Math.min(...xs) - reach - g.originX) / g.stepM));
      const i1 = Math.min(g.cols - 1, Math.ceil((Math.max(...xs) + reach - g.originX) / g.stepM));
      const j0 = Math.max(0, Math.floor((Math.min(...zs) - reach - g.originZ) / g.stepM));
      const j1 = Math.min(g.rows - 1, Math.ceil((Math.max(...zs) + reach - g.originZ) / g.stepM));
      const trackNodes: number[] = [];
      for (let j = j0; j <= j1; j += 1) {
        for (let i = i0; i <= i1; i += 1) {
          const ref = routeReferenceFor(g.originX + i * g.stepM, g.originZ + j * g.stepM);
          if (ref.distanceM <= SHIBUYA_TERMINAL.terminalEnvelope.buildingWestFaceRouteDistanceM || ref.distanceM > SHARED_TRACK_START || Math.abs(ref.lateralM) > reach) continue;
          trackNodes.push(j * g.cols + i, Math.round((elevationFor(ref.distanceM) - 0.45) * 100));
        }
      }
      if (trackNodes.length) heightGrid1969 = clampHeightGrid(heightGrid1969, trackNodes);
      // 銀座線の車庫の西の部分（2026-11-09、作者：玉電より低い掘割だった）：車庫の2線は水平
      // （ginzaDepotFloorY）で、玉電は西へ上っていく。玉電の道床の台（shibuya1969.ts の
      // createGinzaDepotCutting、南の面が擁壁）の下から車庫の床の帯（横 −6〜24 m）の格子点を、床の下まで下げる。10 m の格子なので、玉電の下まで下げないと車庫の北の線が斜面に埋もれる。玉電の下の窪みは台と駐車場の板が覆う。
      const depotNodes: number[] = [];
      for (let j = j0; j <= j1; j += 1) {
        for (let i = i0; i <= i1; i += 1) {
          const ref = routeReferenceFor(g.originX + i * g.stepM, g.originZ + j * g.stepM);
          // 下げた格子点の窪みは格子1目（10 m）先まで及ぶので、台の両端より1目内側の格子点だけを下げる。
          if (ref.distanceM < GINZA_DEPOT_CUTTING.fromM + g.stepM || ref.distanceM > GINZA_DEPOT_CUTTING.toM - g.stepM) continue;
          if (ref.lateralM < -6 || ref.lateralM > 24) continue;
          depotNodes.push(j * g.cols + i, Math.round((ginzaDepotFloorY() - 0.45) * 100));
        }
      }
      if (depotNodes.length) heightGrid1969 = clampHeightGrid(heightGrid1969, depotNodes);
    }
    // 大橋の車庫の構内：今の地面（2025年のDEM）は南の半分がレール面より約1.3 m 低い。1969年版だけ、
    // 構内の範囲の格子点を線路の高さへ上げる（Sassy 0122 では、地面がレールの底まで平らに続く）。
    {
      const nodes = ohashiDepotGroundNodes(heightGrid1969);
      if (nodes.length) heightGrid1969 = raiseHeightGrid(heightGrid1969, nodes);
    }
    const heightAt = makeHeightSampler(heightGrid1969);
    // How built-up the ground is, taken from distance to the line: the
    // aerial's building band hugs the corridor, and the photographs show
    // wooded slope beyond it.
    const routeCoarse: Array<{ x: number; z: number }> = [];
    for (let d = 0; d <= SPINE_LENGTH; d += 10) routeCoarse.push({ x: routeX(d), z: routeZ(d) });
    const urbanness = (x: number, z: number) => {
      let best = Infinity;
      for (const sample of routeCoarse) {
        const dx = x - sample.x;
        const dz = z - sample.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) best = d2;
      }
      return Math.max(0, Math.min(1, (Math.sqrt(best) - 90) / 150));
    };
    const groundMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, vertexColors: true });
    // How far the ground is from any street. Measured from EVERY street, which
    // the browser no longer holds once streets come in tiles, so the build
    // measures it per terrain grid node and ships it with the street index
    // (F03-0, build-runtime-historical-tiles.mjs). Without the street layer
    // the ground is one URBAN tone, as it was without streets before.
    const plotness = streetLayer?.index.groundPlotness ? plotnessFromGrid(streetLayer.index.groundPlotness) : undefined;
    // 目黒川（1969年は開いた水路）：水路の形で地面を抜き、水面と護岸を置く。格子点の高さは変えない。
    const ground = new THREE.Mesh(buildTerrainGeometry(heightGrid1969, urbanness, plotness, [...meguroRiverChannelQuads(), ...depotCuttingWestHoles()]), groundMat);
    ground.name = "corridor-terrain";
    // 追尾カメラが地面へ潜らないよう、真下の高さをここから引く（`terrainHeightAt`）。
    ground.userData.heightAt = heightAt;
    receiveShadowOnly(ground);
    fabric.add(ground);
    // 銀座線の車庫の掘割の西の続き（depotCutting.ts）：底・壁・南の法面。
    {
      const parts = depotCuttingWestGeometries(makeTerrainPlaneSampler(heightGrid1969), ginzaDepotFloorY() - 0.45);
      for (const [name, geometry, color] of [["floor", parts.floor, 0x5d574e], ["walls", parts.walls, 0x8d887d], ["bank", parts.bank, 0x20282a]] as const) {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.98, side: THREE.DoubleSide }));
        mesh.name = `ginza-depot-cutting-west-${name}`;
        mesh.receiveShadow = true;
        mesh.castShadow = name === "walls";
        fabric.add(mesh);
      }
    }
    // 護岸の色は、assets1969 の retainingMat と同じ。
    fabric.add(createMeguroRiverChannel(makeTerrainPlaneSampler(heightGrid1969), new THREE.MeshStandardMaterial({ color: 0x8d887d, roughness: 0.98 })));

    // Streets are split by reconstruction level so that "seen on a 1969
    // source" and "assumed to have been there" are separable; most are the
    // latter, and the difference must stay retrievable (principles.md
    // 「時代考証」).
    // One asphalt for every street, including the carriageway ribbon the
    // route already draws. Giving REC-2 and REC-3 different tones put a
    // visible seam wherever a side street met the main road — 22 of them
    // reach within 2 m of the centreline, because a side street genuinely
    // does meet the road it joins. The reconstruction level still travels on
    // each mesh's userData for the debug overlay, which is what the certainty
    // rule actually asks for: the distinction has to be RETRIEVABLE,
    // not painted into the default view as though tarmac changed colour
    // where the evidence changed.
    // Two surfaces, and the difference between them is a DECLARED ASSUMPTION,
    // not a reading: no photograph of any back street in this corridor exists,
    // and they are 95% of the network. Drawing a 23 m national route and a 4 m
    // alley with the same tarmac would assert the opposite assumption just as
    // strongly, without saying so. See REF-WRD-MINOR-STREET-SURFACE.json.
    // One asphalt for every street. Painting the back streets a different
    // tone was itself an assertion — that they were surfaced differently —
    // and no photograph of any back street in this corridor exists to support
    // it. With no evidence either way the honest default is not to show a
    // difference. The surface class still travels in the data and in
    // REF-WRD-MINOR-STREET-SURFACE, so a future source can turn it back on.
    const asphaltMat = withCarriagewaySun(withSurfaceDetail(new THREE.MeshStandardMaterial({ color: ASPHALT_COLOUR, map: asphaltTexture, normalMap: asphaltNormalMap, roughness: 0.94, metalness: 0.02 }), groundDetail));
    const streetMaterials: Record<string, THREE.Material> = {
      "arterial-asphalt": asphaltMat,
      "simple-pavement": asphaltMat,
    };
    // Since B13 the tram's own street is an ordinary edge of the network, so
    // there is nothing to suppress along the line. The route-relative ribbon
    // is now swept ONLY across `routeRibbonSpans` - the stretches where the
    // OSM network leaves the axis bare - so the two can no longer draw the
    // same tarmac twice. The old test hid any road running within 8 m of the
    // axis for 60% of its length, which was right while a single ribbon ran
    // the whole way and is exactly wrong now: it would delete 道玄坂.
    const ribbonSpans: Array<[number, number]> = (pkg.routeRibbonSpans as Array<[number, number]> | undefined) ?? [];
    // 全街路を見て決まる判定は、タイルに焼き込んである（build-runtime-historical-tiles.mjs）。
    // 焼き込みの無いデータでは、道路ごとに一度だけここで求める。
    const decisionsBaked = Boolean(streetLayer?.index.bakedDecisions?.includes("alongLine"));
    // 街路の面（build-street-surface.mjs）が受け持つ地形セル。その中では帯・交差点面・
    // 歩道を外し、面のほうを描く。面の高さは地形メッシュと同じ三角形の平面から引く。
    const surfaceIndex = streetLayer?.surface ?? null;
    const surfaceCover = surfaceIndex ? new RoadLod3Coverage(surfaceIndex.cover) : null;
    if (surfaceCover && surfaceIndex) surfaceCover.add(0, surfaceIndex.coverRuns);
    const planeAt = makeTerrainPlaneSampler(pkg.heightGrid);
    const planeAt1969 = makeTerrainPlaneSampler(heightGrid1969);
    const alongTheLineByRoad = new WeakMap<object, boolean>();
    const alongTheLine = (road: CorridorRoad) => {
      if (decisionsBaked) return road.alongLine === true;
      let along = alongTheLineByRoad.get(road);
      if (along === undefined) {
        along = roadRunsAlongRibbon(road, ribbonSpans, routeReferenceFor);
        alongTheLineByRoad.set(road, along);
      }
      return along;
    };
    // Lift traced streets clear of the carriageway ribbon. The ribbon sits
    // 0.18 m below the rails and the ground is cut to 0.30 below, so a street
    // at terrain+0.06 finished UNDER the carriageway and every side street
    // appeared to stop 12 m short of the road it joins. At +0.17 it lies over
    // the ribbon instead; both are the same asphalt, so the overlap does not
    // show, and the junction mouth does.
    // ---- the street layer, tile by tile ----
    //
    // The modern edition's scheme: the 250 m tiles around
    // the train and the camera, plus `base` - streets spanning two or more
    // tiles, always loaded so the road being driven on cannot vanish at a
    // tile edge.
    //
    // 各タイルの車道・交差点面・歩道は、そのタイルが届いたときに一度だけ組んで
    // 覚えておき、窓が動いたら覚えた頂点をつなぎ直すだけにする（2026-10-26）。
    // それまでは窓が動くたびに読み込んだ全街路を組み直し、タイル境界で描画が
    // 最大約1秒止まっていた。歩道がタイル境界で切れないのは、他の道路・交差点に
    // 重なる区画を全街路で決めてタイルに焼き込んであるから。描画は今までどおり
    // 舗装の種類ごとに1つずつ。
    const streetsGroup = new THREE.Group();
    streetsGroup.name = "corridor-streets";
    fabric.add(streetsGroup);
    // Same tone as the route-relative pavements the pilot still draws
    // beyond 上通, so the two halves of the corridor read alike while the
    // conversion is only partly done.
    // 歩道のコンクリート（createSidewalkTexture、uv は setPlanarUv）。
    const footwayMat = withCarriagewaySun(new THREE.MeshStandardMaterial({ color: 0xc9c5bb, map: sidewalkTexture.map, normalMap: sidewalkTexture.normalMap, roughness: 0.94 }));
    // 窓が動いたときの「捨てる」と「読み込む」を1回のつなぎ直しにまとめ、
    // 欲しいタイルが揃ってからつなぐ（`settled`）。
    const streetTiles = createTileStreamer<number, HistoricalStreetTile>({
      wanted: (routeDistanceM) => streetLayer
        ? routeTileWindow(routeDistanceM, streetLayer.index.tileLengthM, streetLayer.index.tiles.length, edition.tileWindow(streetLayer.index.tileLengthM))
        : [],
      load: async (id) => {
        const [tile, surface] = await Promise.all([
          loadHistoricalStreetTile(streetLayer!.index.tiles[id], tilesBase),
          streetLayer!.surface ? loadStreetSurfaceTile(streetLayer!.surface, id, tilesBase) : Promise.resolve(null),
        ]);
        return tile ? { roads: tile.roads ?? [], junctions: tile.junctions ?? [], surface } : null;
      },
      isCurrent: () => generation === edition.generation(),
      settled: () => rebuildStreets(),
      idle: () => streetRebuilder.resume(),
    });
    const loadedStreetTiles = streetTiles.residents;
    const cutRailAssets = SHIBUYA_TERMINAL.assets.filter((asset): asset is ContextRailAsset => asset.type === "context-rail" && asset.decks.some((deck) => deck.cutTerrain));
    type StreetPiece = { kind: "street" | "junction" | "footway" | "planting"; level: string; position: Float32Array; normal: Float32Array };
    const streetPieces = new Map<number | "base", StreetPiece[]>();
    // 広場の植え込みの土と、木（REF-WRD-AERIAL-TRACED-STREETS の plazas、2026-10-30）。
    const plantingMat = new THREE.MeshStandardMaterial({ color: 0x55603a, roughness: 1 });
    const PLANTING_LIFT_M = 0.32;
    const plazaTreesByTile = new Map<number | "base", PlazaTree[]>();
    let plazaTreeGroup: THREE.Group | null = null;
    // 止まっている車（西口のバス乗り場のバス・道玄坂の駐車場の車、parkedBuses.ts）。木と同じく、面を作り直しても残す。
    let parkedBuses: THREE.Group | null = null;
    // ハチ公前の広場の池・像の台・鉢・街灯（sites/hachikoPlaza1969.ts）。同じく、面を作り直しても残す。
    let hachikoPlaza: THREE.Group | null = null;
    // 西口の乗り場の白線（sites/westBusBayLine1969.ts）。
    let westBusBayLine: THREE.Mesh | null = null;
    let plazaTreeSource: PlazaTree[][] = [];
    const streetPiecesFor = (key: number | "base", tile: HistoricalStreetTile) => {
      const known = streetPieces.get(key);
      if (known) return known;
      const pieces: StreetPiece[] = [];
      const take = (kind: StreetPiece["kind"], level: string, geometry: THREE.BufferGeometry) => {
        pieces.push({ kind, level, position: geometry.attributes.position.array as Float32Array, normal: geometry.attributes.normal.array as Float32Array });
        geometry.dispose();
      };
      // 井の頭線の構内（掘割）の上を通る今の道は描かない。道の折れ線の
      // 点の半分以上が構内の床の上にあるものを外す。
      const tileRoads = tile.roads.filter((road) => {
        const covered = road.polyline.filter(([x, z]) => cutRailAssets.some((asset) => contextRailCutCovers(asset, x, z))).length;
        return covered * 2 < road.polyline.length;
      });
      const takeOutsideSurface = (kind: StreetPiece["kind"], level: string, geometry: THREE.BufferGeometry) => {
        if (!surfaceCover) { take(kind, level, geometry); return; }
        const kept = dropCoveredTriangles(geometry, (x, z) => surfaceCover.covers(x, z), true);
        if (kept.geometry !== geometry) geometry.dispose();
        if (kept.geometry) take(kind, level, kept.geometry);
      };
      for (const [level, geometry] of buildRoadGeometries(tileRoads, heightAt, 0.17, alongTheLine)) takeOutsideSurface("street", level, geometry);
      // The junction surfaces. This is the piece the corridor never had: the
      // streets above are strips, and where two of them meet the tarmac between
      // their kerbs belongs to neither. Without it a junction is whatever the
      // two rectangles happen to overlap, which is what the 2026-08-26 review
      // saw as a network of butt ends. Same asphalt, same lift, so the face
      // reads as one surface with the streets rather than as a patch.
      const junctionGeometry = buildJunctionGeometry(tile.junctions, heightAt, 0.17);
      if (junctionGeometry) takeOutsideSurface("junction", "junction", junctionGeometry);
      // Footways, laid off each street's own kerb rather than at a fixed
      // offset from the route axis. See buildFootwayGeometry for what that
      // fixes; the width itself stays a declared assumption.
      if (pkg.footway) {
        const footwayGeometry = buildFootwayGeometry(tileRoads, pkg.footway, heightAt, 0.24, alongTheLine, tile.junctions);
        if (footwayGeometry) takeOutsideSurface("footway", "footway", footwayGeometry);
      }
      if (tile.surface) {
        // 1枚の路面も、井の頭線の構内（掘割）の上の三角形は外す（街路の道と同じ）。
        // 銀座線の車庫の西の部分の掘割（2026-11-09）も同じ。路面は今の地形の高さで張るので、
        // 下げた地面の上に浮いていた（作者の赤ペン「三角のテクスチャ欠け」）。
        const inDepotCut = (x: number, z: number) => {
          if (x < -300 || x > -195 || z < 60 || z > 140) return false;
          const ref = routeReferenceFor(x, z);
          return ref.distanceM > GINZA_DEPOT_CUTTING.fromM && ref.distanceM < GINZA_DEPOT_CUTTING.toM && ref.lateralM > GINZA_DEPOT_CUTTING.northLatM && ref.lateralM < 24;
        };
        const offCut = (geometry: THREE.BufferGeometry | null) => {
          if (!geometry) return null;
          const kept = dropCoveredTriangles(geometry, (x, z) => inDepotCut(x, z) || inDepotCuttingWest(x, z) || cutRailAssets.some((asset) => contextRailCutCovers(asset, x, z)), true);
          if (kept.geometry !== geometry) geometry.dispose();
          return kept.geometry;
        };
        const road = offCut(buildStreetSurfaceGeometry(tile.surface.road, pkg.heightGrid, planeAt, 0.17));
        if (road) take("street", "arterial-asphalt", road);
        // 道玄坂上の出口の南東の角では、縁石の線（DOGENZAKA_EXIT_SE_KERB）より車道の側に出る歩道を外す。
        const walkRaw = buildStreetSurfaceGeometry(tile.surface.footway, pkg.heightGrid, planeAt, 0.24);
        const walkTrimmed = walkRaw ? dropCoveredTriangles(walkRaw, (x, z) => {
          // 角の近く（約30 m四方）だけを距離程に直す。route全体の探索を全三角形にかけないため。
          if (x < -356 || x > -322 || z < 118 || z > 152) return false;
          const ref = routeReferenceFor(x, z);
          return ref.distanceM > DOGENZAKA_EXIT_SE_KERB[0][0] && ref.distanceM < DOGENZAKA_EXIT_SE_KERB_END_M && ref.lateralM > 0 && ref.lateralM < dogenzakaExitSeKerbAt(ref.distanceM);
        }, true) : null;
        if (walkTrimmed && walkRaw && walkTrimmed.geometry !== walkRaw) walkRaw.dispose();
        const walk = offCut(walkTrimmed?.geometry ?? null);
        if (walk) take("footway", "footway", walk);
        const bed = tile.surface.planting ? offCut(buildStreetSurfaceGeometry(tile.surface.planting, pkg.heightGrid, planeAt, PLANTING_LIFT_M)) : null;
        if (bed) take("planting", "planting", bed);
        if (tile.surface.trees?.length) plazaTreesByTile.set(key, tile.surface.trees);
      }
      streetPieces.set(key, pieces);
      return pieces;
    };
    // 組み直しは描画の合間に進める（slicedJob.ts）。新しく入ったタイルを1枚ずつ
    // 組み、最後の段で面をまとめて入れ替えて塗りを載せ直す。起動のときだけはその場で組む。
    const streetRebuilder = createResidentRebuilder({
      residents: loadedStreetTiles,
      isCurrent: () => Boolean(streetLayer) && generation === edition.generation(),
      build: (loaded, key) => buildStreetLayer(streetLayer!, loaded, key),
    });
    const rebuildStreets = (now = false) => streetRebuilder.rebuild(now);
    const buildStreetLayer = function* (layer: NonNullable<typeof streetLayer>, loaded: ReadonlyArray<readonly [number, HistoricalStreetTile]>, key: string) {
      if (!streetPieces.has("base")) { streetPiecesFor("base", layer.base); yield; }
      for (const [id, tile] of loaded) {
        if (streetPieces.has(id)) continue;
        streetPiecesFor(id, tile);
        yield;
      }
      if (generation !== edition.generation()) return;
      const ids = loaded.map(([id]) => id);
      streetRebuilder.rendered(key);
      // 古い面は新しい面が描かれてから捨てる（disposeAfterRender.ts）。
      const replaced = streetsGroup.children.filter((child) => child !== plazaTreeGroup && child !== parkedBuses && child !== hachikoPlaza && child !== westBusBayLine);
      streetsGroup.remove(...replaced);
      disposeGeometriesAfterRender(replaced);
      for (const cached of [...streetPieces.keys()]) if (cached !== "base" && !ids.includes(cached)) { streetPieces.delete(cached); plazaTreesByTile.delete(cached); }
      const tiles = [layer.base, ...loaded.map(([, tile]) => tile)];
      const pieces = [streetPiecesFor("base", layer.base), ...loaded.map(([id, tile]) => streetPiecesFor(id, tile))].flat();
      const roads = tiles.flatMap((tile) => tile.roads);
      const junctions = tiles.flatMap((tile) => tile.junctions);
      const groups = new Map<string, StreetPiece[]>();
      for (const piece of pieces) {
        const groupKey = `${piece.kind}:${piece.level}`;
        groups.set(groupKey, [...(groups.get(groupKey) ?? []), piece]);
      }
      const kindOrder: StreetPiece["kind"][] = ["street", "junction", "footway", "planting"];
      for (const [, group] of [...groups].sort(([a], [b]) => kindOrder.indexOf(a.split(":")[0] as StreetPiece["kind"]) - kindOrder.indexOf(b.split(":")[0] as StreetPiece["kind"]))) {
        const { kind, level } = group[0];
        const length = group.reduce((sum, piece) => sum + piece.position.length, 0);
        const position = new Float32Array(length);
        const normal = new Float32Array(length);
        let offset = 0;
        for (const piece of group) {
          position.set(piece.position, offset);
          normal.set(piece.normal, offset);
          offset += piece.position.length;
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
        geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
        setPlanarUv(geometry);
        const material = kind === "street" ? streetMaterials[level] ?? streetMaterials["arterial-asphalt"] : kind === "junction" ? asphaltMat : kind === "planting" ? plantingMat : footwayMat;
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = kind === "street" ? `corridor-streets-${level}` : kind === "junction" ? "corridor-junction-faces" : kind === "planting" ? "corridor-plaza-planting" : "corridor-footways";
        mesh.userData = kind === "street"
          ? { partClass: "corridor-street", surface: level, surfaceBasis: "assumed" }
          : kind === "junction"
            ? { partClass: "corridor-junction", count: junctions.length }
            : kind === "planting"
              ? { partClass: "corridor-plaza-planting", basis: "aerial-traced" }
              : { partClass: "corridor-footway", widthBasis: pkg.footway?.basis };
        receiveShadowOnly(mesh);
        streetsGroup.add(mesh);
      }
      // 木は InstancedMesh で、作り直すと GPU のバッファも作り直しになる（instancedReuse.ts）。
      // 木の載ったタイルが変わったときだけ作り直す。
      const plazaTrees = [...plazaTreesByTile.values()];
      if (plazaTrees.length !== plazaTreeSource.length || plazaTrees.some((trees, i) => trees !== plazaTreeSource[i])) {
        plazaTreeSource = plazaTrees;
        if (plazaTreeGroup) disposePlazaTrees(plazaTreeGroup);
        plazaTreeGroup = buildPlazaTrees(plazaTrees.flat(), (x, z) => {
          const y = planeAt(x, z);
          return y === null ? null : y + PLANTING_LIFT_M;
        });
        if (plazaTreeGroup) streetsGroup.add(plazaTreeGroup);
      }
      if (!parkedBuses) {
        // 車輪は車道の面（地形の面＋0.17 m）に着く。この版で地形を上げた所（駐車場）では、
        // 上げた地形の面の方が高いので、そちらに着く。
        parkedBuses = buildParkedRoadVehicles((x, z) => {
          const y = planeAt(x, z);
          const ground = planeAt1969(x, z);
          if (y === null) return ground;
          return ground === null ? y + 0.17 : Math.max(y + 0.17, ground);
        });
        if (parkedBuses) streetsGroup.add(parkedBuses);
      }
      if (!hachikoPlaza) {
        // 広場の舗装の面（歩道と同じ、地形の面＋0.24 m）に置く。
        hachikoPlaza = buildHachikoPlaza1969((x, z) => {
          const y = planeAt(x, z);
          return y === null ? null : y + 0.24;
        });
        if (hachikoPlaza) streetsGroup.add(hachikoPlaza);
      }
      if (!westBusBayLine) {
        // 車道の面（地形の面＋0.17 m）に載せる。
        westBusBayLine = buildWestBusBayLine1969((x, z) => {
          const y = planeAt(x, z);
          return y === null ? null : y + 0.17;
        });
        if (westBusBayLine) streetsGroup.add(westBusBayLine);
      }
      drapeRoadPaint();
      publishFabric({
        roads: roads.length,
        junctions: junctions.length,
        junctionFaces: junctions.filter((j) => j.polygon && j.polygon.length >= 3).length,
        baseRoads: layer.base.roads.length,
        roadsTotal: layer.index.totals.roads,
        loadedStreetTileIds: ids,
        streetDecisionsBaked: decisionsBaked,
        streetsByLevel: Object.fromEntries(
          roads.reduce((counts, road) => counts.set(road.level, (counts.get(road.level) ?? 0) + 1), new Map<string, number>()),
        ),
      });
    };
    const updateStreetTiles = (routeDistanceM: number) => streetTiles.update(routeDistanceM);
    rebuildStreets(true);

    // Cut the kerb and footway at every junction the traced network reaches.
    // Nothing else about them changes: same offsets, same height, same
    // material — they simply stop where a street comes in and start again on
    // the far side, which is what makes a junction possible to see.
    // 玉川通り itself must not count as a junction with itself. Since the
    // reconstruction, the package carries the 246 carriageway as a real road
    // running ALONG the route; junctionRangesAlongRoute takes each road's
    // single closest approach, so left in it would punch one ~26 m hole in
    // the kerb at an arbitrary point. `alongTheLine` is the same test that
    // already keeps it from being meshed twice.
    // ---- carriageway width, run by run ----
    // Until the package arrives the carriageway is swept at one width. The
    // reconstruction measures it per street run instead (22.6 m on the
    // approach, 23.3 m up 道玄坂, 25.7 m on 玉川通り), so re-sweep it and walk
    // the kerbs out with it. The kerb keeps its 0.15 m stand-off from the
    // carriageway edge, which is what makes the change read as a wider road
    // rather than as a kerb drifting across the tarmac.
    const profile = pkg.mainline?.widthProfile;
    // Hoisted: the kerb rebuild below also needs it, and it is only defined
    // when the package carries a profile.
    let halfWidthAt: ((distanceM: number) => number) | null = null;
    if (profile?.length) {
      // The runs are sampled every 5 m, so consecutive runs are 5 m APART and
      // the route does not end on a station: a naive lookup falls through to
      // the default in those gaps and at the tail. Read literally that made
      // the half-width go 11.30 -> 12.00 -> 11.65 inside 10 m, and the kerb -
      // a CatmullRom through 480 samples - kinked and overshot at every such
      // spike. That is the wobble the review reported.
      //
      // Treat the profile as what it is: a piecewise-constant width with
      // transitions BETWEEN runs, not gaps. Nearest run wins outside any run,
      // and each boundary is eased over BLEND_M so the kerb changes width the
      // way a real road widens rather than stepping sideways.
      const runs = [...profile].sort((a, b) => a.fromM - b.fromM);
      // One boundary between each pair of runs, placed midway across the 5 m
      // gap the 5 m station sampling leaves between them. Indexing by BOUNDARY
      // rather than by run start is what makes this continuous: keyed off
      // `fromM` instead, the lookup jumped to the next run's full width at
      // its start while a blend was still in progress, which put a 0.31 m
      // step back into the kerb it was meant to remove.
      const bounds = runs.slice(0, -1).map((r, i) => (r.toM + runs[i + 1].fromM) / 2);
      const BLEND_M = 12;
      const smooth = (t: number) => t * t * (3 - 2 * t);
      halfWidthAt = (distanceM: number) => {
        if (!runs.length) return CARRIAGEWAY_HALF_M;
        let i = 0;
        while (i < bounds.length && distanceM >= bounds[i]) i += 1;
        const here = runs[i].widthM / 2;
        // easing out of the boundary just behind us
        if (i > 0 && distanceM < bounds[i - 1] + BLEND_M / 2) {
          const prev = runs[i - 1].widthM / 2;
          const t = (distanceM - (bounds[i - 1] - BLEND_M / 2)) / BLEND_M;
          return prev + (here - prev) * smooth(Math.max(0, Math.min(1, t)));
        }
        // easing into the boundary just ahead
        if (i < bounds.length && distanceM > bounds[i] - BLEND_M / 2) {
          const next = runs[i + 1].widthM / 2;
          const t = (distanceM - (bounds[i] - BLEND_M / 2)) / BLEND_M;
          return here + (next - here) * smooth(Math.max(0, Math.min(1, t)));
        }
        return here;
      };
      const widthAt = halfWidthAt ?? (() => CARRIAGEWAY_HALF_M);
      if (carriagewayParts.ribbon) {
        // One ribbon per bare span, not one from the shared-track start to
        // the depot. Where the network supplies the street the ribbon must
        // NOT also be there: two carriageways 1 cm apart is how the corridor
        // used to get its stripes.
        carriagewayParts.ribbon.visible = false;
        const spans = ribbonSpans.length ? ribbonSpans : [[SHARED_TRACK_START, BASE_ROUTE_LENGTH] as [number, number]];
        for (const [from, to] of spans) {
          if (to - from < 1) continue;
          const piece = new THREE.Mesh(
            createRouteRibbonGeometry(
              -CARRIAGEWAY_HALF_M, CARRIAGEWAY_HALF_M, -0.18, Math.max(8, Math.round((to - from) / 3)), from, to,
              (t) => widthAt(from + t * (to - from)) / CARRIAGEWAY_HALF_M,
              true,
            ),
            carriagewayParts.ribbon.material as THREE.Material,
          );
          piece.name = `route-carriageway-span-${Math.round(from)}`;
          piece.castShadow = false;
          piece.receiveShadow = true;
          piece.userData = { partClass: "route-carriageway-span", fromM: from, toM: to, basis: "network-leaves-the-axis-bare-here" };
          fabric.add(piece);
        }
        drapeRoadPaint();
      }
    }

    // ---- kerbs and lane markings follow the ribbon, not the whole route ----
    //
    // What used to be here: the kerb and footway ran unbroken from the
    // shared-track start to the depot at fixed lateral offsets, and a whole
    // machinery cut them at every junction the traced network reached, then
    // turned a radius into each mouth. All of that existed because the road
    // was ONE ribbon that had to have junctions carved out of it.
    //
    // The network makes it unnecessary. Streets meet at shared nodes and the
    // junction faces above fill their mouths, so nothing needs cutting. The
    // kerb and the lane marking are still wanted, but only where the ribbon
    // is - across the spans the network leaves bare - so the continuous runs
    // are retired and rebuilt span by span at the ribbon's own half-width.
    const retiredEdging: string[] = [];
    for (const edging of continuousEdging) {
      edging.mesh.visible = false;
      retiredEdging.push(edging.mesh.name || edging.kind);
    }
    // 退けた帯と縁石は、年代を切り替えても戻さない（createScene の applyEraGhosts が、ここに残る物を出し入れする）。
    carriagewayParts.ribbon = null;
    carriagewayParts.kerbs.length = 0;
    let edgingPieces = 0;
    const KERB_STANDOFF_M = 0.15;
    if (halfWidthAt) {
      for (const [from, to] of ribbonSpans) {
        if (to - from < 4) continue;
        for (const side of [-1, 1]) {
          const lateralAt = (distanceM: number) => side * (halfWidthAt(distanceM) + KERB_STANDOFF_M);
          const kerb = new THREE.Mesh(
            kerbGeometry(
              createRouteCurve(side * (CARRIAGEWAY_HALF_M + KERB_STANDOFF_M), -0.04, Math.max(8, Math.round((to - from) / 3)), from, to, lateralAt),
              Math.max(12, Math.round(to - from)),
            ),
            curbMat,
          );
          kerb.name = `route-kerb-span-${Math.round(from)}-${side > 0 ? "s" : "n"}`;
          kerb.castShadow = false;
          kerb.receiveShadow = true;
          fabric.add(kerb);
          edgingPieces += 1;
        }
      }
    }


    // The procedural parcels go with the ribbons. They are flat slabs at a
    // fixed offset from the route, laid where the traced ground now has real
    // relief, so leaving them in makes them stand proud of the hillside they
    // are supposed to be part of. This is the first slice of the fabric
    // swap: the pilot's sidewalks, cross streets and assets still stand on
    // the route datum and are migrated separately.
    const retiredParcels: string[] = [];
    worldRoot.traverse((object) => {
      if (!object.name.includes("-parcel-")) return;
      object.visible = false;
      retiredParcels.push(object.name);
    });

    // The procedural cross streets go, and this is the change the review
    // was actually about.
    //
    // There were eleven of them, each a 7.4-8.2 m by 112-118 m slab laid at
    // an anchor whose `placement.source` is `legacy-distanceM-freeze` - that
    // is, wherever a pre-B12 route-relative anchor happened to evaluate to on
    // 2026-08-18, with no source behind it at all. Measured 2026-08-26, 79 of
    // the aerial-traced building footprints had a quarter or more of their
    // area standing on one of those slabs and several were entirely inside
    // one. That is what "家が道路に埋まっている" was: not a road drawn too
    // wide, but a road drawn where no road was.
    //
    // Cutting them to the terrain (what this used to do) fixed their height
    // and left them in the wrong place. The network has real cross streets at
    // real junctions now, so the slabs are retired instead. The intersection
    // ASSET stays - it still carries the traffic signal WRD-017 asks for -
    // and only its invented carriageway stops being drawn.
    let recut = 0;
    for (const { asset, slab } of crossStreetSlabs) {
      slab.visible = false;
      const crossing = worldRoot.getObjectByName(asset.id);
      if (crossing) for (const child of crossing.children) child.visible = false;
      recut += 1;
    }
    // The fixed-offset pavements go with them. They ran at 12.22-15.5 m from
    // the ROUTE axis while the carriageway beside them changed width, so the
    // gap between tarmac and pavement ran from 12.22 m of bare ground (where
    // there was no carriageway at all, 182-259 m) to -0.63 m (where the
    // carriageway ran underneath the pavement, beyond 614 m). The network's
    // footways are laid off each street's own kerb and cannot disagree.
    const retiredSidewalks: string[] = [];
    worldRoot.traverse((object) => {
      if (!object.name.includes("-sidewalk-")) return;
      object.visible = false;
      retiredSidewalks.push(object.name);
    });
    // Traced buildings. Loaded after the ground, because every one of them
    // has to be set down on it.
    // The buildings come in the same route tiles as the streets. This
    // is the index: everything of the package but the buildings themselves.
    void trackStartupLoad(loadHistoricalBuildingIndex(tilesBase)).then((buildingPkg) => {
      // 実測が届かなかったら、その区間には建物を建てない。乱数で寸法を振った
      // 代役は廃した（2026-11-01）：資料が無いあいだは何も主張しない。
      if (!buildingPkg) return;
      // 1969 fabric materials, keyed by the typology's own names rather than
      // by index, so adding a typology does not silently reuse another's
      // facade. Timber and mortar are the corridor's two dominant walls; the
      // roof is what separates a house from a 看板建築 at street distance.
      // Sampled from the corridor's ONE colour photograph
      // (東急フォトミュージアム 品番02088001900), not chosen by eye. Measured wall
      // regions in that frame:
      //   RC upper       #d2ced3   82% lightness,  5% saturation
      //   low shop wall  #9a9495   59%,            3%
      //   dark upper     #a4a3a3   64%,            1%
      //   shopfront      #666868   40%,            1%
      // The walls are effectively achromatic. The values used here before
      // ran 9-25% saturation - two to five times the photograph - which is
      // why the street looked like a toy. Colour in this street comes from
      // the signage, so the signs keep their saturation and everything
      // around them loses it.
      //
      // Caveat: this is a scanned 1968 colour slide. Film stock, fading and
      // the scan all shift hue, so these are the colours OF THE PHOTOGRAPH.
      // What survives that caveat is the relative finding - near-achromatic
      // walls - because it holds across every wall region sampled and the
      // margin is a factor of several, not a few percent.
      //
      // One wall per construction, not one wall for the corridor.
      //
      // All three of these used to take the SAME tile — the RC banded-window
      // grid — and the timber one only turned its strength down. So a 木造
      // house in a back lane wore the glazing of an office block, and because
      // the projection is in world space at one fixed size the grid ran
      // straight through party walls: a row of houses printed as one sheet.
      // Each family now gets the wall it was built with, at its own storey
      // height (REF-WRD-STOREY-HEIGHT-CALIBRATION), and `perInstancePhase`
      // moves the tile's origin to each building's own base and offsets its
      // phase, so two neighbours never print the same wall.
      const timberDetail: SurfaceDetail = {
        map: createFacadeDetailTexture(anisotropy, "timber-1969"),
        // 窓のある区画・無い区画・雨戸を閉めた区画（assumed）。
        variants: 3,
        cellWeights: [0.45, 0.35, 0.2],
        scaleM: 2.9,
        // 板ごとの明暗が資料（長屋の写真）ほど出なかったので0.6→0.95（2026-10-30）。
        albedoStrength: 0.95,
        roughnessStrength: 0.6,
        verticalOnly: 1,
        perInstancePhase: true,
      };
      const mortarDetail: SurfaceDetail = {
        map: createFacadeDetailTexture(anisotropy, "mortar-1969"),
        // 無地2種と、小窓・中窓の区画（assumed）。
        variants: 4,
        cellWeights: [0.38, 0.22, 0.25, 0.15],
        topStain: true,
        ownGlassColour: true,
        scaleM: 2.85,
        albedoStrength: 0.85,
        roughnessStrength: 0.8,
        verticalOnly: 1,
        perInstancePhase: true,
      };
      const rcFrontDetail: SurfaceDetail = {
        map: createFacadeDetailTexture(anisotropy, "rc-1969"),
        variants: RC_VARIANTS,
        ownGlassColour: true,
        alternateCells: [RC_LAYOUTS.length, RC_ALTERNATE_FROM],
        scaleM: 3.05,
        albedoStrength: 1,
        roughnessStrength: 0.8,
        verticalOnly: 1,
        perInstancePhase: true,
      };
      const rcDetail: SurfaceDetail = { ...rcFrontDetail, topTone: 0.42, soloVariant: [RC_SMALL_WINDOW_VARIANT, RC_BLANK_VARIANT] };
      // 壁の材質は白で、色は棟ごとの色が持つ（houseFronts1969.ts）。
      const facade: Record<string, THREE.Material> = {
        "timber-board": withSurfaceDetail(
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }),
          timberDetail,
        ),
        "mortar-painted": withSurfaceDetail(
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
          mortarDetail,
        ),
        "mortar-banded-window": withSurfaceDetail(
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }),
          rcDetail,
        ),
        "concrete-banded-window": withSurfaceDetail(
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
          rcDetail,
        ),
      };
      const roofing: Record<string, THREE.Material> = {
        // 瓦と金属の板。明るさと材料は1棟ずつ（houseFronts1969.ts の roofFinish）。瓦の絵は斜面全体（軒瓦・14段・棟）で、
        // 色は絵が持つ。材質の色は明るさだけ。
        "clay-tile-dark": withRoofSurface(new THREE.MeshStandardMaterial({ color: 0xd2d3d6, roughness: 0.9 }), createKawaraRoofTexture(anisotropy)),
        // A flat asphalt roof is a weathered horizontal surface like any
        // other, so it takes the ground tile rather than the facade one. At
        // 4 m the road's wheel-path polish reads as roofing felt patched in
        // sheets, which is close enough to what a 1969 陸屋根 was; the tile
        // is only ever seen from above and from the cab it is not seen at all.
        "asphalt-sheet": withSurfaceDetail(
          new THREE.MeshStandardMaterial({ color: 0x6d6a63, roughness: 0.96 }),
          { ...groundDetail, scaleM: 4 },
        ),
      };
      const fallback = withSurfaceDetail(
        new THREE.MeshStandardMaterial({ color: 0xa39a8b, roughness: 0.9 }),
        mortarDetail,
      );
      const materialFor = (type: BuildingType, part: "body" | "roof") =>
        (part === "body" ? facade[type.facadeMaterial] : roofing[type.roofMaterial]) ?? fallback;

      const buildingsGroup = new THREE.Group();
      buildingsGroup.name = "traced-buildings";
      buildingsGroup.userData = {
        partClass: "traced-building-fabric",
        attribution: buildingPkg.attribution,
        provenance: buildingPkg.provenance,
      };
      // 家は、描いている三角形の面の高さに置く（makeTerrainPlaneSampler）。
      const drawnHeightAt = makeTerrainPlaneSampler(heightGrid1969);
      const buildingOptions = {
        untouchedHeightAt: makeTerrainPlaneSampler(pkg.heightGrid),
        eavesMaterial: new THREE.MeshStandardMaterial({ color: 0x3b352c, roughness: 0.95 }),
        // 木造の店の2階の正面。1軒に1枚、色は絵が持つ（TIMBER_FRONTS）。絵を2倍して使うので、材質は線形の0.5。
        timberBoardMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.5, 0.5, 0.5), roughness: 0.9 }), {
          map: createTimberFrontTexture(anisotropy, TIMBER_FRONTS),
          scaleM: TIMBER_FRONT_TILE_M,
          variants: TIMBER_FRONTS.length,
          albedoStrength: 1,
          roughnessStrength: 0,
          verticalOnly: 1,
          perInstancePhase: true,
        }),
        // 写真で位置と高さを合わせた建物は間口を割らない（REF-WRD-BUILDING-OVERRIDES の footprint、
        // REF-WRD-PHOTO-MATCHED-BUILDINGS）。
        keepWhole: (x: number, z: number) => KEEP_WHOLE_CENTRES.some(([cx, cz]) => Math.abs(cx - x) < 0.05 && Math.abs(cz - z) < 0.05),
        storeyHeightOf: (x: number, z: number) => READ_STOREY_HEIGHTS.find(([cx, cz]) => Math.abs(cx - x) < 0.05 && Math.abs(cz - z) < 0.05)?.[2] ?? null,
        movedFrom: (x: number, z: number) => {
          const row = MOVED_ROWS.find(({ to }) => Math.abs(to[0] - x) < 0.006 && Math.abs(to[1] - z) < 0.006);
          return row ? [row.from[0], row.from[1]] : null;
        },
        frontOf: (x: number, z: number) => FIXED_FRONTS.find((b) => Math.abs(b.x - x) < 0.05 && Math.abs(b.z - z) < 0.05)?.front ?? null,
        // Painted board, and the dark recess of a glazed shop opening. Both
        // stay close to the measured wall tones: in the photograph the fronts
        // are mostly pale.
        // 2026-11-01：看板建築の正面（モルタル塗り、2階から上）に階ごとの窓、店先にガラス戸と欄間と腰板の模様を
        // 貼る（createFacadeDetailTexture の "kanban" と shopFronts1969.ts）。それまでは一色の面で、
        // 道から見ると窓の無い箱だった（沿道の調べ、上通（東急フォトミュージアム 品番02088000788）との比べ）。
        boardMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
          map: createFacadeDetailTexture(anisotropy, "kanban"),
          scaleM: 2.85,
          variants: KANBAN_LAYOUT_COUNT,
          ownGlassColour: true,
          albedoStrength: 0.9,
          roughnessStrength: 0.6,
          verticalOnly: 1,
          perInstancePhase: true,
        }),
        // タイル張りとレンガ色のタイル張りの正面（2026-11-02、KANBAN_FRONT_FINISHES）。地の模様だけが違う。
        tileFrontMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }), {
          map: createFacadeDetailTexture(anisotropy, "kanban-tile"),
          scaleM: 2.85,
          variants: KANBAN_LAYOUT_COUNT,
          ownGlassColour: true,
          albedoStrength: 0.9,
          roughnessStrength: 0.7,
          verticalOnly: 1,
          perInstancePhase: true,
        }),
        brickFrontMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), {
          map: createFacadeDetailTexture(anisotropy, "kanban-brick"),
          scaleM: 2.85,
          variants: KANBAN_LAYOUT_COUNT,
          ownGlassColour: true,
          albedoStrength: 0.95,
          roughnessStrength: 0.6,
          verticalOnly: 1,
          perInstancePhase: true,
        }),
        // 店先（shopFronts1969.ts）。色は絵が持つ。絵を2倍して使うので、材質は線形の0.5。
        shopfrontMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.5, 0.5, 0.5), roughness: 0.6 }), {
          map: createShopFrontTexture(anisotropy),
          scaleM: SHOP_FRONT_TILE_M,
          variants: SHOPFRONT_STYLE_COUNT,
          baysPerCell: SHOP_FRONT_BAYS,
          albedoStrength: 1,
          roughnessStrength: 0,
          verticalOnly: 1,
          perInstancePhase: true,
        }),
        // 店先の上の庇。色は店ごとに（corridorFabric の SHOPFRONT_STYLES、金属の板と布の日よけ）。
        awningMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }), { map: rcDetail.map, scaleM: 1, albedoStrength: 1, roughnessStrength: 0, verticalOnly: 1, awningStripe: true }),
        // 切妻の妻の壁。板張りは窓の無い列だけを使い、道に面した塗りの妻は正面の塗りと同じ色。
        gableWallMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), { ...timberDetail, cellWeights: [0, 1, 0] }),
        gablePlasterMaterial: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
        rcFrontMaterial: withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }), rcFrontDetail),
      };
      fabric.add(buildingsGroup);

      // Tile by tile, rebuilt as ONE set of instanced meshes over everything
      // loaded rather than one set per tile: per-type instancing is what holds
      // 2,511 buildings to 18 draw calls, and a set per tile would multiply
      // that by the window. Sign colours and facade phase are seeded by each
      // building's own position, so which tile it came in does not show.
      // 街路と同じく、窓が動いたときの「捨てる」と「読み込む」を1回の組み直しにまとめる。
      const buildingTiles = createTileStreamer<number, number[][]>({
        wanted: (routeDistanceM) => routeTileWindow(routeDistanceM, buildingPkg.tileLengthM, buildingPkg.tiles.length, edition.tileWindow(buildingPkg.tileLengthM)),
        load: async (id) => (await loadHistoricalBuildingTile(buildingPkg.tiles[id], tilesBase))?.buildings ?? null,
        isCurrent: () => generation === edition.generation(),
        settled: () => rebuildBuildings(),
        idle: () => buildingRebuilder.resume(),
      });
      const loadedBuildingTiles = buildingTiles.residents;
      /** いまの窓の幅で、線路のどこかで窓に入る棟の数の最大（索引のタイルごとの数から）。 */
      const largestBuildingWindow = () => {
        const halfWidth = edition.tileWindow(buildingPkg.tileLengthM);
        let largest = 0;
        for (let centre = 0; centre < buildingPkg.tiles.length; centre += 1) {
          const total = routeTileWindow(centre * buildingPkg.tileLengthM, buildingPkg.tileLengthM, buildingPkg.tiles.length, halfWidth)
            .reduce((sum, id) => sum + (buildingPkg.tiles[id].buildingCount ?? 0), 0);
          largest = Math.max(largest, total);
        }
        return largest;
      };
      // 組み直しは描画の合間に進める（slicedJob.ts）。
      const buildingRebuilder = createResidentRebuilder({
        residents: loadedBuildingTiles,
        isCurrent: () => generation === edition.generation(),
        build: (loaded, key) => buildBuildingLayer(loaded.map(([, rows]) => rows), loaded.map(([id]) => id), key),
      });
      const rebuildBuildings = () => buildingRebuilder.rebuild();
      const buildBuildingLayer = function* (rows: number[][][], ids: number[], key: string) {
        // 周辺の鉄道の床（井の頭線の構内・銀座線の高架と車庫、層A）にかぶる建物は描かない
        //。航空写真の家並みは、井の頭線の構内を3線に広げる前と、
        // 銀座線の車庫を西へ延ばす前の幅に合わせて残っていた。道と同じ判定
        // （contextRailCutCovers）を、建物の中心と4隅にかける。
        const cutRails = SHIBUYA_TERMINAL.assets.filter((asset): asset is ContextRailAsset => asset.type === "context-rail");
        const standsOnCut = ([x, z, heading, width, depth]: number[]) => {
          const cx = x / 100;
          const cz = z / 100;
          const a = ((heading / 2) * Math.PI) / 180;
          const hw = width / 200;
          const hd = depth / 200;
          const ux = Math.sin(a);
          const uz = -Math.cos(a);
          const corners = [[0, 0], [hw, hd], [-hw, hd], [hw, -hd], [-hw, -hd]].map(([u, v]) => [cx + uz * u + ux * v, cz - ux * u + uz * v]);
          return corners.some(([px, pz]) => cutRails.some((asset) => contextRailCutCovers(asset, px, pz, 0, true)));
        };
        const tilePkg = { ...buildingPkg, buildings: rows.flat().filter((row) => !standsOnCut(row)) } as BuildingPackage;
        yield;
        if (generation !== edition.generation()) return;
        buildingRebuilder.rendered(key);
        // 種類ごとの InstancedMesh は使い回して中身だけ写す（instancedReuse.ts）。器は、
        // いまの窓の幅で線路のどこに居ても入る棟の数から取る。
        replaceReusingInstanced(buildingsGroup, buildBuildingMeshes(tilePkg, drawnHeightAt, materialFor, buildingOptions), largestBuildingWindow());
        publishFabric({
          buildings: tilePkg.buildings.length,
          buildingsTotal: buildingPkg.totals.buildings,
          buildingDrawCalls: buildingsGroup.children.length,
          loadedBuildingTileIds: ids,
        });
      };
      const updateBuildingTiles = (routeDistanceM: number) => buildingTiles.update(routeDistanceM);

      publishFabric({
        buildingTypes: buildingPkg.types.map((type) => type.id),
        buildingAttribution: buildingPkg.attribution,
        // Debug affordance: isolate the traced fabric when something in view
        // needs attributing to it or ruling out.
        setVisible: (part: string, visible: boolean) => {
          if (part === "buildings") buildingsGroup.visible = visible;
          if (part === "terrain") ground.visible = visible;
          if (part === "streets") streetsGroup.visible = visible;
        },
      });
      edition.followAlong(generation, updateBuildingTiles);
    });

    publishFabric({
      crossStreetsRecut: recut,
      edgingPieces,
      retiredEdging: retiredEdging.length,
      retiredSidewalks: retiredSidewalks.length,
      routeRibbonSpans: ribbonSpans,
      retiredParcels,
      parcelsStillVisible: retiredParcels.filter((name) => {
        const object = worldRoot.getObjectByName(name);
        return object ? object.visible : false;
      }),
      attribution: attributionLines(pkg),
    });
    edition.followAlong(generation, updateStreetTiles);
  });
}
