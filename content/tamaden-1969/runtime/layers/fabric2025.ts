// 現代版の地面と道路の層（PLATEAU の地形・道路 LOD1、渋谷区の LOD3 の路面、高速の床）。createScene が組んだ edition の道具と材質を ctx で受け取る。
import { layerSpec, type WorldLayerSpec } from "../worldLayers.ts";
import { trackStartupLoad } from "../loadingProgress.ts";
import { loadCorridorPackage, loadRoadLod3Index, makeHeightSampler, clampHeightGrid, buildTerrainGeometry, RoadLod3Coverage, dropCoveredTriangles, buildRoadGeometries, type DerivedDeckRoad, makeDeckHeightSampler, splitDeckGeometryByPhase, buildExpresswayPierGeometry, tintExpresswayPierGeometry, type ExpresswayPierBent, buildOhashiLoopGeometry, type OhashiLoopPackage, buildStationEntranceGeometry, type StationEntranceCanopy, type StationEntranceForm, buildDeckGirderGeometry,
  buildDeckSurfaceGeometry, buildDeckMarkingGeometry, DERIVED_DECK_MARKING, buildJunctionGeometry, buildFootwayGeometry, loadRoadLod3Tile, buildRoadLod3Geometry, MODERN_FACADE_PALETTE } from "../corridorFabric";
import * as THREE from "three";
import { createResidentRebuilder } from "../slicedJob.ts";
import { makeRoadAreaOwnership } from "../roadArea2025";
import type { RoadAreaIndex } from "../roadArea2025";
import { setPlanarUv } from "../routeFrame";
import { disposeGeometriesAfterRender } from "../disposeAfterRender.ts";
import { createTileStreamer, routeTileWindow } from "../tileStreamer.ts";
import { fetchIndexJson, fetchTileJson } from "../tileFetch.ts";
import { EXPRESSWAY_PHASE_ALPHA, type EditionLayerContext } from "./editionLayerContext";
import { createTamadenTerminalGhost } from "../sites/shibuyaTerminalGhost";
import { MARK_CITY_WEST_RAMP_OSM_PREFIXES, buildMarkCityWestRamp, markCityWestRampSurfaceBounds } from "../sites/markCityWestRamp2025";
import { LOD3_SURFACE_NAME, RoadSurfaceIndex } from "../roadPaintDrape";
import { ASPHALT_COLOUR } from "../proceduralTextures";
import { conformGeometryToTrack, createTrackConform } from "../modernTrackConform.ts";

/** 坂の敷石の明るさ ÷ 同じ光の当たり方の街路のアスファルトの明るさ（写真で測った sRGB の比の平均）。 */
const RAMP_PAVING_OVER_ASPHALT = 1.25;

type StreetTile = { roads: unknown[]; junctions: unknown[] };

// ---- the modern world ----
//
// Same terrain, same builders, different packages. `buildTerrainGeometry`,
// `buildRoadGeometries`, `buildJunctionGeometry` and `buildFootwayGeometry`
// are all package-driven and know nothing about a year, so the modern edition
// is not a second renderer - it is the same one pointed at the street layer
// the pipeline produces BEFORE the 1969-isations.
export function buildFabric2025Layer(ctx: EditionLayerContext, spec: WorldLayerSpec) {
  const {
    edition,
    modernEarthMat,
    roadMat,
    elevatedDeckMat,
    elevatedWallMat,
    elevatedCeilingMat,
    elevatedMarkingMat,
    elevatedBarrierMat,
    curbMat,
    roadLod3Mats,
    disposeSubtree,
    withPortalFade,
    withSurfaceDetail,
    groundDetail,
    asphaltTexture,
    asphaltNormalMap,
    enclosureVeil,
    withCarriagewaySun,
  } = ctx;
  // マークシティ西口の坂（sites/markCityWestRamp2025.ts）。色は周りの建物と街路に揃える
  // （作者 2026-11-05「坂のコントラストが浮いている、既存建物にあわせて」）。以前は首都高3号線の
  // 桁の実測色で、床が明るく壁が暗く、建物の箱の中で浮いていた。
  // - 壁：建物の外壁の実測色の分位表（MODERN_FACADE_PALETTE）の中央の値。粗さは低層の外壁と同じ。
  // - 床：写真の敷石の明るさ。同じ光の当たり方の街路のアスファルトより、日陰で約1.14倍、日なたで
  //   約1.39倍明るい無彩色の灰色（Commons の写真 IMG 4269 で測った sRGB の値）。街路のアスファルトの色と
  //   模様に、その平均の1.25倍を掛ける（作者 2026-11-05「坂は色を読んで灰色で書いて」）。
  // 透かしも建物と同じ（追尾・俯瞰で電車を隠すときだけ薄くする `sightOnly`）。軌道の包絡は抜かない
  // （作者 2026-11-05「坂は抜かなくても良い」）。坂は線路の右を通り、重なるのは入口のあたりだけ。
  const rampWallTone = MODERN_FACADE_PALETTE[Math.floor(MODERN_FACADE_PALETTE.length / 2)];
  // 比は写真の sRGB の値どうしなので、sRGB のまま掛ける。
  const asphaltSrgb = new THREE.Color(ASPHALT_COLOUR).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
  const rampDeckColour = new THREE.Color().setRGB(
    Math.min(1, asphaltSrgb.r * RAMP_PAVING_OVER_ASPHALT), Math.min(1, asphaltSrgb.g * RAMP_PAVING_OVER_ASPHALT), Math.min(1, asphaltSrgb.b * RAMP_PAVING_OVER_ASPHALT),
    THREE.SRGBColorSpace,
  );
  // 建築限界へ入る面の材質。elevated2025.ts の phase 1（軌道に立つ橋脚）と同じ値。いつも薄く、電車を見る
  // 視点では、ほかの桁と同じく視線の筒でさらに抜く（EXPRESSWAY_PHASE_ALPHA）。
  const deckPhaseMat = withPortalFade(new THREE.MeshStandardMaterial({
    color: 0xcfd6dc, roughness: 0.5, metalness: 0.15, side: THREE.DoubleSide,
  }), null, { sightOnly: true, rimAlpha: 0.2, maxAlpha: EXPRESSWAY_PHASE_ALPHA });
  const rampMats = {
    // 床と、手前の横断歩道の白線は、まわりの車道と同じく日の光の黄みを打ち消す（無いと日なたで床が茶色、
    // 白線がクリーム色になる）。白線の材質は首都高の床の標示と共有なので、写してから掛ける。
    deck: withCarriagewaySun(withSurfaceDetail(new THREE.MeshStandardMaterial({
      color: rampDeckColour, map: asphaltTexture, normalMap: asphaltNormalMap, roughness: 0.94, metalness: 0.02,
    }), groundDetail)),
    marking: withCarriagewaySun(elevatedMarkingMat.clone()),
    wall: withPortalFade(new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(rampWallTone[0], rampWallTone[1], rampWallTone[2], THREE.SRGBColorSpace),
      roughness: 0.86, metalness: 0.02,
    }), null, { sightOnly: true, rimAlpha: 0.2 }),
  };
  // 今のレイヤは、組み立てを始めたときに1度だけ読む。
  const editionLayers = edition.layers();
  const generation = edition.generation();
  const baseUrl = spec.package ? spec.package.replace(/streets-index\.json$/, "") : "/tamaden-1969/modern/";
  // 索引のように1度だけ読む物は、届かなければその場で少し取りに行き直す。タイルは
  // 今は届かなければ投げ、tileStreamer が間をあけて取りに行き直す（tileFetch.ts）。
  const fetchJson = (path: string) => fetchIndexJson<any>(`${baseUrl}${path}`);
  const fetchTile = (path: string) => fetchTileJson<any>(`${baseUrl}${path}`, { priority: "high" });
  // LOD3路面はこのレイヤの一部を置き換えるので、ここで一緒に扱う。宣言されて
  // いなければ読まない（editionのレイヤ一覧が決める）。
  const lod3Spec = layerSpec(editionLayers, "modern-road-lod3");
  // LOD3 の無い区境から先の玉川通りは、PLATEAU の道路の区域から作った面（形も読み方も LOD3 と同じ）。
  const roadAreaSpec = layerSpec(editionLayers, "road-area-2025");
  // 1969年の渋谷駅を辺の線で残す（ghost-1969）。電車は2025年版でも
  // 2階のホームに停まるので、そこに駅があったことを見せる。パッケージは要らない。
  const terminalGhostMat = new THREE.LineBasicMaterial({ color: 0xe6dfcb, transparent: true, opacity: 0.55, depthWrite: false });
  // 玉電ビルは、軌道が中を通る2025年の棟と同じ膜・稜線・階の線で、視点や透過ビューによらずいつも描く
  // （2026-11-13 作者）。1969年の物なので、透かしではなく2025年版の中身として扱う。
  edition.attach(generation, createTamadenTerminalGhost(terminalGhostMat, (exterior, interior, floors) => {
    enclosureVeil.register(`${generation}:tamaden-building-1969`, exterior, interior, floors, false, true);
  }));
  void trackStartupLoad(Promise.all([
    loadCorridorPackage(),
    fetchJson("streets-index.json"),
    fetchJson("streets-base.json"),
    lod3Spec ? loadRoadLod3Index(lod3Spec.package) : Promise.resolve(null),
    roadAreaSpec ? loadRoadLod3Index(roadAreaSpec.package) : Promise.resolve(null),
  ])).then(([pkg, index, base, lod3Index, roadAreaIndex]) => {
    if (!pkg || !index || !base) return; // the line and the vehicle do not depend on this
    const fabric = new THREE.Group();
    fabric.name = "modern-fabric";
    fabric.userData = {
      partClass: "modern-fabric",
      representedYear: 2025,
      attribution: [
        "3D都市モデル（Project PLATEAU）国土交通省（加工済み）",
        `${index.licence?.attribution ?? "© OpenStreetMap contributors"}（ODbL 1.0）`,
      ],
    };
    if (!edition.attach(generation, fabric)) return;

    // 大橋JCT のループ（屋上が目黒天空庭園の輪の建物）。PLATEAU の目黒区（LOD1）には北側の一部しか無く、
    // 残りの輪が無かった。屋根の高さと範囲は点群の升、壁は縁から地面まで（build-runtime-modern.mjs）。
    // 線路から約 45 m 南なので、脇に建つ棟と同じく、カメラと電車のあいだに入った所だけ透かす。
    // 起動を待たせないよう、街路とは別に読む。
    void fetchJson("ohashi-loop-v1.json").then((loop: OhashiLoopPackage | null) => {
      // 届く前に年代が替わっていても足す。`fabric` はこの版の物なので、眠っているあいだに足しても、戻したときに出る。
      if (!loop) return;
      // 壁の色は頂点の色：写真（Commons「Ohashi Junction 20130506 001」、2013）で、日なたの壁と日なたのアスファルトを
      // 同じ1枚の中で比べた比（sRGB）を、街路のアスファルトの色に掛ける。上の帯（打ち放し）が路面の
      // 1.28・1.33・1.31 倍、下（筋入りの板）が 1.02・1.06・1.05 倍。形と色の値は OHASHI_LOOP_WALL_FORM。
      const built = buildOhashiLoopGeometry(loop, [asphaltSrgb.r, asphaltSrgb.g, asphaltSrgb.b]);
      const data = { partClass: "modern-ohashi-loop", basis: "点群（東京都 区部点群データ 2024年度）の升" };
      if (built.walls) {
        const wallMat = withPortalFade(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.03, side: THREE.DoubleSide, vertexColors: true }), null, { sightOnly: true, rimAlpha: 0.2 });
        const mesh = new THREE.Mesh(built.walls, wallMat);
        mesh.name = "modern-ohashi-loop-walls";
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { ...data };
        fabric.add(mesh);
      }
      if (built.roof) {
        // 屋根の色：街路のアスファルトの色に、点群の色の比（屋根 ÷ 幹線道路の路面）を掛ける。sRGB の値どうしの比。
        const [r, g, b] = loop.roofOverRoadRgb;
        const colour = new THREE.Color().setRGB(Math.min(1, asphaltSrgb.r * r), Math.min(1, asphaltSrgb.g * g), Math.min(1, asphaltSrgb.b * b), THREE.SRGBColorSpace);
        const roofMat = withPortalFade(new THREE.MeshStandardMaterial({ color: colour, roughness: 0.95, metalness: 0 }), null, { sightOnly: true, rimAlpha: 0.2 });
        const mesh = new THREE.Mesh(built.roof, roofMat);
        mesh.name = "modern-ohashi-loop-roof";
        mesh.receiveShadow = true;
        mesh.userData = { ...data, roofOverRoadRgb: loop.roofOverRoadRgb };
        fabric.add(mesh);
      }
    });

    const heightAt = makeHeightSampler(pkg.heightGrid);
    // No urbanness/plotness shading here. Those two exist to make a 1969
    // street network read as figure against ground that the 10 m grid cannot
    // resolve; the modern network covers the corridor densely enough that the
    // ground between streets is mostly buildings, and tinting it would be
    // asserting something about 2025 land use that nothing here measured.
    // LOD3路面がある所は、地形をその下へ下げた写しで描く。10 m格子は実測
    // 路面より最大0.5 m高い所があり、そのままだと地面が路面を突き抜ける。
    // 高さの問い合わせ（`heightAt`）は元の格子のまま——街路や建物はそちらで
    // 測って置いている。
    const groundGrid = lod3Index ? clampHeightGrid(pkg.heightGrid, lod3Index.terrainClamp.nodes) : pkg.heightGrid;
    // 道玄坂上の手前では、地面と路面を1969年の軌道の高さに合わせる（modernTrackConform.ts）。
    const trackConform = createTrackConform();
    const conformed = (geometry: THREE.BufferGeometry) => conformGeometryToTrack(geometry, trackConform);
    const ground = new THREE.Mesh(conformGeometryToTrack(buildTerrainGeometry(groundGrid), createTrackConform(-0.05)), modernEarthMat);
    ground.name = "modern-terrain";
    ground.userData.heightAt = heightAt;
    ground.receiveShadow = true;
    fabric.add(ground);

    // 街路も走行位置で読む。一括だと gzip 130,451 byteで、現代
    // editionの初回転送の56%を占めていた。分け方は建物と同じ250 mだが、
    // **2タイル以上にまたがる道路は `base` に入れて常に読む**——玉川通りの
    // ような幹線が窓から外れると、走っている道が消えるため。
    //
    // 歩道と交差点面は「いま載っている道路と交差点」から作り直す。タイルごとに
    // 独立して作ると、境をまたぐ交差点で歩道の切り欠きが入らない。作り直しは
    // 250 m走るたびに1回で、対象は3タイルぶん（実測で全体の約1/3）である。
    const streets = new THREE.Group();
    streets.name = "modern-streets";
    fabric.add(streets);
    // 窓は前後1タイル＋俯瞰で見ている範囲ぶん（`edition.tileWindow`）。

    // ---- LOD3路面（`modern-road-lod3`、PLATEAU tran LOD3.0） ----
    //
    // 渋谷区の都市再生緊急整備地域にだけある実測の路面。読んだタイルが覆う
    // 所では、OSMの中心線から作った帯・交差点面・歩道を外して、こちらだけを
    // 描く（同じ道を二重に描くと高さの違う面が食い合って縞になる）。窓は街路と
    // 同じ250 mタイルの前後。
    const lod3Group = new THREE.Group();
    lod3Group.name = "modern-road-lod3";
    lod3Group.userData = { partClass: "modern-road-lod3", representedYear: 2025, attribution: lod3Index?.attribution ?? null };
    fabric.add(lod3Group);
    const lod3Coverage = lod3Index ? new RoadLod3Coverage(lod3Index.cover) : null;
    const roadAreaGroup = new THREE.Group();
    roadAreaGroup.name = "road-area-2025";
    roadAreaGroup.userData = { partClass: "road-area-2025", representedYear: 2025, attribution: roadAreaIndex?.attribution ?? null };
    fabric.add(roadAreaGroup);
    const roadAreaCoverage = roadAreaIndex ? new RoadLod3Coverage(roadAreaIndex.cover) : null;
    /** 載っている面（LOD3 か、玉川通りの区域の面）が覆う所。 */
    const surfaceCovers = (x: number, z: number) => Boolean(lod3Coverage?.covers(x, z) || roadAreaCoverage?.covers(x, z));
    const roadAreaOwns = roadAreaIndex ? makeRoadAreaOwnership(roadAreaIndex as RoadAreaIndex) : undefined;
    let osmTrianglesUnderLod3 = 0;

    // 組み直しは段に分けて描画の合間に進め、最後にまとめて入れ替える（slicedJob.ts）。
    // 1回で約75 ms、街路とLOD3の層が続けて揃うと2回続けて止まっていた。
    // 組み始めに載っているタイルの中身を取っておく（createResidentRebuilder）。
    const rebuild = () => streetRebuilder.rebuild();
    const buildStreets = function* (tiles: ReadonlyArray<readonly [number, StreetTile]>, key: string) {
      const ids = tiles.map(([id]) => id);
      let underLod3 = 0;
      /** 面（LOD3・玉川通りの区域）が覆う所の三角形を外したOSMのジオメトリ。全部覆われていればnull。 */
      const outsideLod3 = (geometry: THREE.BufferGeometry): THREE.BufferGeometry | null => {
        if (!lod3Coverage?.tileIds.length && !roadAreaCoverage?.tileIds.length) return geometry;
        const result = dropCoveredTriangles(geometry, surfaceCovers);
        underLod3 += result.dropped;
        if (result.geometry !== geometry) geometry.dispose();
        return result.geometry;
      };
      const built: THREE.Mesh[] = [];
      const add = (...meshes: THREE.Mesh[]) => { built.push(...meshes); };
      let swapped = false;
      try {
        const allRoads = [...base.roads, ...tiles.flatMap(([, tile]) => tile.roads)];
        const junctions = tiles.flatMap(([, tile]) => tile.junctions);
        // 高架は地面に描かない。OSMの `layer` が正のものは玉川通りの
        // 上を通る首都高で、地面の帯として描くと路面と同じ高さに塗られたうえ、
        // PLATEAUのbrid（route 0–939 m）と二重になる。
        //
        // brid が在る区間はそちらが実測なので描かず、無い区間（939 m以西）だけ
        // 桁を置く。高さと縁は点群（東京都 区部点群データ 2024年度）で測った値で、測れない所だけ
        // 前後から均す（build-runtime-modern.mjs）。屋根の中を通る道（`deckSource: "enclosed"`、
        // 大橋JCT のループ）は描かない。橋脚は、位置を道路台帳附図から読めた所だけ置く
        // （下の expresswayPiers）。読めていない所には作らない。
        // トンネルは地表に描かない。深さの資料が無いので、地下へ
        // 下ろすのではなく描かない——地表に寝かせると、そこに無い道が現れる。
        // 実測46本、うち軌道40 m以内に頂点を持つものが route 176–1569 m に渡る
        // （首都高速中央環状線＝山手トンネル、玉川通りの地下部など）。
        // 首都高でない `layer>0`（川の橋など）は `deckSource: "at-grade"` で、地面の
        // 道として描く（2026-10-07）。
        // マークシティ西口の坂は、地面に貼らずに坂として描く（下の buildMarkCityWestRamp）。
        const isRampRoad = (road: unknown) => MARK_CITY_WEST_RAMP_OSM_PREFIXES.some((prefix) => (road as { id: string }).id.startsWith(prefix));
        const rampLoaded = allRoads.some(isRampRoad);
        // マークシティの駐車場へ入る1車線の道（OSM way 627697975）は描かない（作者 2026-11-14）。1969年の
        // 専用軌道の跡地を線路に沿ってS字に通り、渋谷側の端で地下へ入る。高さが無いので地形に貼ると、
        // route 約317〜375 m でレールより最大1.3 m 上を、透かした地面の上に暗い帯として線路に重なって見えた。
        const isMarkCityParkingRoad = (road: unknown) => (road as { id: string }).id.startsWith("road-w627697975-");
        const roads = allRoads.filter((road) => {
          if (isRampRoad(road) || isMarkCityParkingRoad(road)) return false;
          const attributes = road as { layer?: number; tunnel?: boolean; deckSource?: string };
          const elevated = attributes.layer !== undefined && attributes.layer > 0 && attributes.deckSource !== "at-grade";
          return !elevated && attributes.tunnel !== true;
        });
        const decks = allRoads.filter((road) => {
          const elevated = road as { layer?: number; deckSource?: string };
          return elevated.layer !== undefined && elevated.layer > 0 && elevated.deckSource === "derived-from-osm-layer";
        });
        const roadGeometries = buildRoadGeometries(roads as never, heightAt, 0.17);
        yield;
        for (const [level, raw] of roadGeometries) {
          const geometry = outsideLod3(raw);
          yield;
          if (!geometry) continue;
          const mesh = new THREE.Mesh(setPlanarUv(conformed(geometry), true), roadMat);
          mesh.name = `modern-streets-${level}`;
          mesh.receiveShadow = true;
          add(mesh);
        }
        // OSM から起こした高架（目黒区側の首都高3号線と大橋のランプ。PLATEAU に brid が無い所）も、
        // PLATEAU の桁（elevated2025.ts）と同じく、建物と同じ視線の筒で透かす。
        // 2026-11-12 作者「暗い坂も高速の一部？透過で消えるべき」。route 1150 m で、追尾の電車が床の下に
        // 隠れ、隠れた軌道の線だけが床の上に出ていた。材質は坂（rampMats.marking）とも共有しているので写す。
        const deckFade = (material: THREE.Material) => withPortalFade(material.clone(), null, { sightOnly: true, rimAlpha: 0.2 });
        const deckMats = decks.length > 0
          ? { deck: deckFade(elevatedDeckMat), wall: deckFade(elevatedWallMat), ceiling: deckFade(elevatedCeilingMat), marking: deckFade(elevatedMarkingMat), barrier: deckFade(elevatedBarrierMat) }
          : null;
        const barrierFade = deckFade;
        // PLATEAU の高架（brid）の上の縁の壁。床・桁は elevated2025.ts が描くので、壁だけ。
        const parapets = allRoads.filter((road) => (road as { deckSource?: string }).deckSource === "plateau-brid-parapet");
        for (const raw of parapets) {
          yield;
          const deck = raw as DerivedDeckRoad;
          if (!deck.deckProfileM || deck.deckProfileM.length !== deck.polyline.length) continue;
          // 帯（青い帯の羽根板）は付けない。三軒茶屋の写真（Commons「Road in front of Sangenjaya stn - June 2 2018」）では
          // 遮音壁は枠に透ける板をはめた型、渋谷区側は灰色の板で、どちらも三宿の羽根板とは別の作り。
          const geometry = buildDeckGirderGeometry(deck, makeDeckHeightSampler(deck.polyline, deck.deckProfileM), undefined, { girder: false, barrierBands: false });
          if (!geometry?.barriers) continue;
          const mesh = new THREE.Mesh(geometry.barriers, deckMats ? deckMats.barrier : barrierFade(elevatedBarrierMat));
          mesh.name = `modern-elevated-parapet-${deck.id}`;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.userData = { partClass: "modern-elevated-parapet", basis: "plateau-brid-parapet", wallBasis: "点群で縁ごとに測った高さ" };
          add(mesh);
        }
        for (const raw of decks) {
          yield;
          const deck = raw as DerivedDeckRoad;
          // 縦断はbuildが解いてある（bridの端の床面高と、地面へ降りるランプの端を
          // 錨にした外挿）。無い古いパッケージは地形＋一定の高さへ戻す。
          const profiled = deck.deckProfileM && deck.deckProfileM.length === deck.polyline.length;
          const lift = deck.deckAboveTerrainM ?? 6.5;
          const deckHeightAt = profiled
            ? makeDeckHeightSampler(deck.polyline, deck.deckProfileM!)
            : (x: number, z: number) => {
              const ground = heightAt(x, z);
              return ground === null ? null : ground + lift;
            };
          const userData = { partClass: "modern-elevated-derived", basis: "derived-from-osm-layer", deckBasis: deck.deckBasis ?? null };
          // 点群で縁を測った床は、その縁で面を作る。測っていない床（古いパッケージ）は幅の半分ずつ。
          const measuredSurface = profiled && deck.deckEdgesM ? buildDeckSurfaceGeometry(deck, deckHeightAt) : null;
          const surfaces: Iterable<[string, THREE.BufferGeometry]> = measuredSurface
            ? [["measured", measuredSurface]]
            : buildRoadGeometries([deck] as never, deckHeightAt, profiled ? 0.02 : 0.17);
          // 出入口の取付が1969年の建築限界へ入る区間（deckPhase、出荷側で測った値）は、軌道に立つ橋脚
          // （elevated2025.ts の phase 1）と同じ半透明で描く。玉川通りの真ん中に立つ擁壁の坂で、
          // 実体のままだと電車が壁を通り抜ける（作者 2026-11-26）。標示はその区間では描かない。
          const phasedParts: THREE.BufferGeometry[] = [];
          const solidOf = (geometry: THREE.BufferGeometry | null) => {
            if (!geometry) return null;
            const parts = splitDeckGeometryByPhase(deck, geometry);
            if (parts.phased) phasedParts.push(parts.phased);
            return parts.solid;
          };
          for (const [level, raw] of surfaces) {
            const geometry = solidOf(raw);
            if (!geometry) continue;
            const mesh = new THREE.Mesh(geometry, deckMats!.deck);
            mesh.name = `modern-elevated-deck-${deck.id}-${level}`;
            mesh.receiveShadow = true;
            mesh.userData = { ...userData };
            add(mesh);
          }
          const girder = profiled ? buildDeckGirderGeometry(deck, deckHeightAt, undefined, { terrainAt: heightAt }) : null;
          const wallsSolid = solidOf(girder?.walls ?? null);
          if (wallsSolid) {
            const walls = new THREE.Mesh(wallsSolid, deckMats!.wall);
            walls.name = `modern-elevated-deck-${deck.id}-walls`;
            walls.receiveShadow = true;
            walls.userData = { ...userData };
            add(walls);
          }
          const undersideSolid = solidOf(girder?.underside ?? null);
          if (undersideSolid) {
            const underside = new THREE.Mesh(undersideSolid, deckMats!.ceiling);
            underside.name = `modern-elevated-deck-${deck.id}-underside`;
            underside.receiveShadow = true;
            underside.userData = { ...userData };
            add(underside);
          }
          const barriersSolid = solidOf(girder?.barriers ?? null);
          if (barriersSolid) {
            const barriers = new THREE.Mesh(barriersSolid, deckMats!.barrier);
            barriers.name = `modern-elevated-deck-${deck.id}-barriers`;
            barriers.castShadow = true;
            barriers.receiveShadow = true;
            barriers.userData = { ...userData, wallBasis: "点群で縁ごとに測った高さ" };
            add(barriers);
          }
          const markingAll = profiled ? buildDeckMarkingGeometry(deck, deckHeightAt) : null;
          const marking = markingAll ? splitDeckGeometryByPhase(deck, markingAll).solid : null;
          for (const [index, geometry] of phasedParts.entries()) {
            const mesh = new THREE.Mesh(geometry, deckPhaseMat);
            mesh.name = `modern-elevated-phase-${deck.id}-${index}`;
            mesh.renderOrder = 1;
            mesh.userData = { ...userData, phase: 1 };
            add(mesh);
          }
          if (marking) {
            const mesh = new THREE.Mesh(marking, deckMats!.marking);
            mesh.name = `modern-elevated-deck-${deck.id}-marking`;
            mesh.receiveShadow = true;
            mesh.userData = { ...userData, markingBasis: DERIVED_DECK_MARKING.basis };
            add(mesh);
          }
        }
        // 首都高の橋脚（PLATEAU に brid が無い所）。位置は道路台帳附図から読んだ値で、base に入っている。
        // 軌道に立つ柱（phase）は、渋谷区側の橋脚と同じ半透明。
        const pierBents = (base as { expresswayPiers?: { bents: ExpresswayPierBent[]; basis: string } }).expresswayPiers;
        if (pierBents?.bents.length) {
          yield;
          const piers = buildExpresswayPierGeometry(pierBents.bents);
          const pierData = { partClass: "modern-elevated-pier", basis: pierBents.basis };
          if (piers.solid) {
            // 色：梁は鋼で、桁の側面と同じ明るい板の色に塗ってある（池尻大橋駅 北口の2019年の写真 Commons「Ikejiri-ohashi-north-exit」、
            // 三宿交差点の2025年の写真：梁と側面の下の帯が同じ色）。柱はそれより暗い灰色のコンクリート：北口の写真で、
            // 同じ向き・同じ陰の、柱の面 ÷ 梁の側面 ＝ 0.67・0.78・0.79（線形の光の量）。梁と柱は1つの mesh のまま、
            // 頂点色で塗り分ける。以前は、梁も柱も大橋JCT の新しい打ち放しの色（アスファルトの約 1.3 倍）で、柱が白く浮いていた。
            // 三宿の柱は、下の 2/3 に暗い色の鋼板が巻いてある（梁の約 0.33 倍）。どの柱がそうかは分からず、作っていない。
            const COLUMN_OVER_BEAM = [0.67, 0.78, 0.79] as const;
            // 鋼板 ÷ その上の明るい板 ＝ 0.33（Commons「三宿交差点 2025年5月26日… IMG 2223」の、同じ柱の同じ陰の面）。
            const JACKET_OVER_BEAM = [0.33, 0.33, 0.33] as const;
            tintExpresswayPierGeometry(pierBents.bents, piers.solid, COLUMN_OVER_BEAM, JACKET_OVER_BEAM);
            const mesh = new THREE.Mesh(piers.solid, deckFade(new THREE.MeshStandardMaterial({ color: elevatedWallMat.color, roughness: 0.85, metalness: 0.05, vertexColors: true })));
            mesh.name = "modern-elevated-piers";
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData = { ...pierData };
            add(mesh);
          }
          if (piers.phased) {
            const mesh = new THREE.Mesh(piers.phased, deckPhaseMat);
            mesh.name = "modern-elevated-piers-phase";
            mesh.renderOrder = 1;
            mesh.userData = { ...pierData, phase: 1 };
            add(mesh);
          }
        }
        // 田園都市線の出入口の上屋（歩道の、地下への階段の覆い）。屋根の長方形と高さは点群、作りは写真から。
        // ステンレス：点群の色で、屋根 ÷ まわりの地面（立てた所の平均）を、街路のアスファルトの色に掛ける。
        // 板は白。タイル：写真で、同じ陰にある白い板との比（光の量）。ガラスは測れる色が無く、薄い無彩色の透ける面。
        const entrances = (base as { stationEntrances?: { entrances: StationEntranceCanopy[]; form: StationEntranceForm; tileOverSignLinearRgb: [number, number, number]; basis: string } }).stationEntrances;
        if (entrances?.entrances.length) {
          const geometry = buildStationEntranceGeometry(entrances.entrances, entrances.form);
          if (geometry) {
            const overAsphalt = (ratio: number[]) => new THREE.Color().setRGB(Math.min(1, asphaltSrgb.r * ratio[0]), Math.min(1, asphaltSrgb.g * ratio[1]), Math.min(1, asphaltSrgb.b * ratio[2]), THREE.SRGBColorSpace);
            const metalRatio = [0, 1, 2].map((k) => entrances.entrances.reduce((sum, e) => sum + e.roofOverGroundRgb[k], 0) / entrances.entrances.length);
            const userData = { partClass: "modern-station-entrance", basis: entrances.basis };
            const place = (name: string, part: THREE.BufferGeometry, material: THREE.Material, shadow: boolean) => {
              const mesh = new THREE.Mesh(part, material);
              mesh.name = name;
              mesh.castShadow = shadow;
              mesh.receiveShadow = shadow;
              mesh.userData = userData;
              add(mesh);
              return mesh;
            };
            place("modern-station-entrances", geometry.metal, deckFade(new THREE.MeshStandardMaterial({ color: overAsphalt(metalRatio), roughness: 0.5, metalness: 0.25 })), true);
            place("modern-station-entrance-tiles", geometry.tile, deckFade(new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...entrances.tileOverSignLinearRgb), roughness: 0.6, metalness: 0 })), true);
            place("modern-station-entrance-signs", geometry.sign, deckFade(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0 })), true);
            place("modern-station-entrance-glass", geometry.glass, new THREE.MeshStandardMaterial({
              color: 0xdfe6e6, roughness: 0.08, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide,
            }), false).renderOrder = 1;
          }
        }
        if (rampLoaded) {
          // 坂の入口と横断歩道の高さは、交差点の実測の路面（LOD3）から引く。
          const bounds = markCityWestRampSurfaceBounds();
          const cells: Array<[number, number]> = [];
          for (let cx = Math.floor(bounds.minX / 2); cx <= Math.floor(bounds.maxX / 2); cx += 1) {
            for (let cz = Math.floor(bounds.minZ / 2); cz <= Math.floor(bounds.maxZ / 2); cz += 1) cells.push([cx, cz]);
          }
          const surfaces = new RoadSurfaceIndex(cells);
          lod3Group.traverse((object) => {
            if (object instanceof THREE.Mesh && LOD3_SURFACE_NAME.test(object.name)) surfaces.add(object);
          });
          add(...buildMarkCityWestRamp(heightAt, rampMats, (x, z) => surfaces.heightAt(x, z)));
        }
        yield;
        const junctionBuilt = buildJunctionGeometry(junctions as never, heightAt);
        const junctionGeometry = junctionBuilt ? outsideLod3(junctionBuilt) : null;
        if (junctionGeometry) {
          const mesh = new THREE.Mesh(setPlanarUv(conformed(junctionGeometry), true), roadMat);
          mesh.name = "modern-junctions";
          mesh.receiveShadow = true;
          add(mesh);
        }
        if (index.footway) {
          yield;
          const footwayBuilt = buildFootwayGeometry(roads as never, index.footway, heightAt, 0.24, roadAreaOwns, junctions as never);
          yield;
          const footwayGeometry = footwayBuilt ? outsideLod3(footwayBuilt) : null;
          if (footwayGeometry) {
            const mesh = new THREE.Mesh(conformed(footwayGeometry), curbMat);
            mesh.name = "modern-footways";
            mesh.receiveShadow = true;
            add(mesh);
          }
        }
        if (generation !== edition.generation()) return;
        // 入れ替え。古い面は新しい面が描かれてから捨てる（disposeAfterRender.ts）。
        streetRebuilder.rendered(key);
        osmTrianglesUnderLod3 = underLod3;
        const replaced = [...streets.children];
        streets.remove(...replaced);
        disposeGeometriesAfterRender(replaced);
        if (built.length) streets.add(...built);
        swapped = true;
        (window as Window & { __tamadenModernFabric?: object }).__tamadenModernFabric = {
          roads: roads.length,
          junctions: junctions.length,
          baseRoads: base.roads.length,
          derivedDecks: decks.length,
          loadedTileIds: ids,
          attribution: fabric.userData.attribution,
          roadLod3: lod3Index ? {
            loadedTileIds: [...lod3Loaded.keys()].sort((a, b) => a - b),
            triangles: [...lod3Loaded.values()].reduce((sum, tile) => sum + tile.triangles, 0),
            kerbEdges: [...lod3Loaded.values()].reduce((sum, tile) => sum + tile.kerbEdges, 0),
            osmTrianglesUnderLod3,
            terrainNodesLowered: lod3Index.terrainClamp.nodeCount,
            attribution: lod3Index.attribution,
          } : null,
        };
      } finally {
        // 途中で捨てられた（新しい窓の組み直しが始まった）ときは、作りかけを捨てる。
        if (!swapped) built.forEach((mesh) => mesh.geometry.dispose());
      }
    };

    // 面のタイルも同じ刻み（250 m）。窓の中心と幅は自分の刻みで出す。
    // 覆っている範囲の外では中心をタイル列へ寄せない——寄せると、渋谷から
    // 離れても端のタイルを読み続ける。
    type SurfaceTile = { group: THREE.Group; triangles: number; kerbEdges: number };
    const createSurfaceTiles = (
      name: string, spec: typeof lod3Spec, surfaceIndex: typeof lod3Index, coverage: RoadLod3Coverage | null, parent: THREE.Group,
      materialFor: (cls: keyof typeof roadLod3Mats) => THREE.Material,
    ) => {
      if (!surfaceIndex || !coverage) return null;
      const byId = new Map(surfaceIndex.tiles.map((tile) => [tile.id, tile]));
      const baseUrl = spec?.package ? spec.package.replace(/index\.json$/, "") : undefined;
      return createTileStreamer<number, Awaited<ReturnType<typeof loadRoadLod3Tile>> & object, SurfaceTile>({
        wanted: (routeDistanceM) => routeTileWindow(routeDistanceM, surfaceIndex.tileLengthM, Infinity, edition.tileWindow(surfaceIndex.tileLengthM))
          .filter((id) => byId.has(id)),
        load: (id) => loadRoadLod3Tile(byId.get(id)!, baseUrl),
        isCurrent: () => generation === edition.generation(),
        attach: (id, tile) => {
          const built = buildRoadLod3Geometry(tile);
          const group = new THREE.Group();
          group.name = `${name}-tile-${id}`;
          const add = (part: keyof typeof roadLod3Mats, geometry: THREE.BufferGeometry | null) => {
            if (!geometry) return;
            const material = materialFor(part);
            // 街路の帯と同じアスファルトは、模様を平面の座標で貼る（脇道の帯とつながる）。
            const mesh = new THREE.Mesh(material === roadMat ? setPlanarUv(conformed(geometry), true) : conformed(geometry), material);
            mesh.name = `${name}-${part}-${id}`;
            mesh.receiveShadow = true;
            group.add(mesh);
          };
          for (const [cls, geometry] of built.surfaces) add(cls, geometry);
          add("kerb", built.kerb);
          add("edge", built.edge);
          parent.add(group);
          coverage.add(id, tile.coverRuns);
          return { group, triangles: built.triangleCount, kerbEdges: built.kerbEdgeCount };
        },
        detach: (id, tile) => {
          parent.remove(tile.group);
          disposeSubtree(tile.group);
          coverage.remove(id);
        },
        // 面が覆う所はOSMの帯を外すので、覆いが変わったら街路も組み直す。
        settled: () => rebuild(),
      });
    };
    // 車道と交差部は、脇道の帯・線路の舗装と同じアスファルト。LOD3 は色も肌も持たないので、面の境で変える根拠が無い。
    const asphaltFor = (part: keyof typeof roadLod3Mats) => (part === "carriageway" || part === "junction" ? roadMat : roadLod3Mats[part]);
    const lod3Tiles = createSurfaceTiles("modern-road-lod3", lod3Spec, lod3Index, lod3Coverage, lod3Group, asphaltFor);
    const roadAreaTiles = createSurfaceTiles("road-area-2025", roadAreaSpec, roadAreaIndex, roadAreaCoverage, roadAreaGroup, asphaltFor);
    const lod3Loaded = lod3Tiles?.residents ?? new Map<number, SurfaceTile>();

    // 欲しいタイルが揃ってから組み直す。届くたびに組み直すと、窓が動いた
    // 直後に3回続けて全街路を作り直していた。
    const streetTiles = createTileStreamer<number, StreetTile>({
      wanted: (routeDistanceM) => routeTileWindow(routeDistanceM, index.tileLengthM, index.tiles.length, edition.tileWindow(index.tileLengthM)),
      load: async (id) => {
        const tile = await fetchTile(index.tiles[id].path);
        return tile ? { roads: tile.roads ?? [], junctions: tile.junctions ?? [] } : null;
      },
      isCurrent: () => generation === edition.generation(),
      settled: () => rebuild(),
      idle: () => streetRebuilder.resume(),
    });
    const streetRebuilder = createResidentRebuilder({
      residents: streetTiles.residents,
      isCurrent: () => generation === edition.generation(),
      extraKey: () => `${lod3Coverage?.tileIds.join(",") ?? ""}|${roadAreaCoverage?.tileIds.join(",") ?? ""}`,
      build: buildStreets,
    });

    const updateStreets = (routeDistanceM: number) => {
      lod3Tiles?.update(routeDistanceM);
      roadAreaTiles?.update(routeDistanceM);
      streetTiles.update(routeDistanceM);
    };

    edition.followAlong(generation, updateStreets);
    rebuild();
  });
}
