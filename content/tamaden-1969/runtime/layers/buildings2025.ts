// 2025年版の建物の層（PLATEAU bldg、250 mタイル）。createScene が組んだ edition の道具と材質を ctx で受け取る。
import { createTrackTrace } from "../modernSightAids";
import * as THREE from "three";
import { routeX, elevationFor, routeZ, SPINE_LENGTH, TRAIN_TRACK_OFFSET } from "../tamadenRoute";
import { RAIL_HALF_GAUGE_M } from "../trackGeometry.ts";
import { DEDICATED_TRACK_END_M } from "../routeFrame";
import { MODERN_FACADE_BANDS, loadCorridorPackage, loadModernBuildingIndex, makeHeightSampler, type ModernBuildingTile, loadModernBuildingTile, buildModernBuildingGeometry } from "../corridorFabric";
import { trackStartupLoad } from "../loadingProgress.ts";
import { createTileStreamer, routeTileWindow } from "../tileStreamer.ts";
import type { WorldLayerSpec } from "../worldLayers.ts";
import { lod1HiddenIds, type EditionLayerContext } from "./editionLayerContext";

export function buildBuildings2025Layer(ctx: EditionLayerContext, spec: WorldLayerSpec) {
  const {
    edition,
    setTrackTrace,
    withPortalFade,
    facadeDetail,
    groundDetail,
    lod2StandingFor,
    withSurfaceDetail,
  } = ctx;
  const generation = edition.generation();
  // 1969年の軌道（A）。建物に隠れた区間だけ、道床とレールを透かして見せる。建物と同じeditionの持ち物。
  const trace = createTrackTrace((d) => new THREE.Vector3(routeX(d), elevationFor(d), routeZ(d)), SPINE_LENGTH, TRAIN_TRACK_OFFSET, RAIL_HALF_GAUGE_M, DEDICATED_TRACK_END_M);
  if (edition.attach(generation, trace.group)) setTrackTrace({ generation, trace });
  // One material per facade band. The detail texture's world scale
  // IS the window-row pitch, so a band's scale is its measured floor height:
  // a three-storey shop no longer gets the same window size as a tower.
  // Taller floors also mean more glass and less mortar, which is what
  // separates a 1990s office block from a low-rise at street level.
  // 追尾と俯瞰では、電車を隠す建物を視線の筒で透かす（`sightOnly`）。斜めから
  // 見る面を濃く残す処理は弱める——何棟も重なると、それだけで電車が埋まる。
  const modernWallMats = MODERN_FACADE_BANDS.map((band, index) => withPortalFade(withSurfaceDetail(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86 - index * 0.16,
      metalness: 0.02 + index * 0.09,
      vertexColors: true,
    }),
    { ...facadeDetail, scaleM: band.floorHeightM },
  ), null, { sightOnly: true, rimAlpha: 0.2 }));
  // Roofs are not facades. Flat roofs read as concrete and plant, so they get
  // the ground detail at a roof-sized scale and none of the window pattern -
  // `facadeDetail` is verticalOnly and would fade out here anyway, but naming
  // it explicitly keeps the two from being confused again.
  const roofMat = withPortalFade(withSurfaceDetail(
    new THREE.MeshStandardMaterial({ color: 0xf0efe9, roughness: 0.94, metalness: 0.01, vertexColors: true }),
    { ...groundDetail, scaleM: 2.2 },
  ), null, { sightOnly: true, rimAlpha: 0.2 });
  // 軌道がその中を通る建物。近づくと透ける。窓割りの
  // detail textureは載せない——透過と重なると何を見ているのか読めなくなる。
  // 両面材質なので、中から見た壁（裏側）も同じ材質で描かれる。裏側は外の
  // 街が透けて見える程度に留める。
  // ここに来るのは、同じ棟の LOD2 がまだ立っていないときだけ（LOD2 は膜へ移す）。
  // タイルで1枚にまとめてあるので膜へは差し替えず、運転席・客席でも視線の筒で透かす。
  const portalMat = withPortalFade(new THREE.MeshStandardMaterial({
    color: 0xdfe6ea, roughness: 0.55, metalness: 0.1, vertexColors: true, side: THREE.DoubleSide,
  }), null, { backFaceAlpha: 0.45 });
  void trackStartupLoad(Promise.all([loadCorridorPackage(), loadModernBuildingIndex()])).then(([pkg, index]) => {
    if (!pkg || !index) return;
    const group = new THREE.Group();
    group.name = "modern-buildings";
    group.userData = { partClass: "modern-buildings", attribution: index.attribution, provenance: index.provenance };
    if (!edition.attach(generation, group)) return;
    const heightAt = makeHeightSampler(pkg.heightGrid);
    const stats = { tiles: 0, buildings: 0, triangles: 0, drawCalls: 0, portal: 0, bands: MODERN_FACADE_BANDS.map(() => 0) };
    // 走行位置に応じてタイルを出し入れする。
    //
    // 7枚一括で読むと初回転送が gzip 201,886 byte になり、その大半は当分
    // 見えない街である。スマホの通信量は本人が選べないので、公開する前に
    // ここを直す（転送の予算の contentStreamed）。
    //
    // 窓は前後1タイル。250mタイルなので最大750m分が載る。回廊の幅は120mで、
    // 走行中の視界はこれで足りる。レビュー視点では列車ではなく注視点の
    // 距離程が渡ってくるので、見ているところが読まれる。
    // 窓は前後1タイル＋俯瞰で見ている範囲ぶん（`edition.tileWindow`）。
    const baseUrl = spec.package ? spec.package.replace(/buildings-index\.json$/, "") : undefined;
    const publish = () => {
      stats.tiles = loadedTiles.size;
      stats.buildings = 0;
      stats.triangles = 0;
      stats.drawCalls = 0;
      stats.portal = 0;
      stats.bands = MODERN_FACADE_BANDS.map(() => 0);
      for (const mesh of loadedTiles.values()) {
        const meta = mesh.userData as { buildingCount: number; triangleCount: number; bandCounts: number[]; portalCount: number };
        stats.buildings += meta.buildingCount;
        stats.triangles += meta.triangleCount;
        stats.drawCalls += mesh.geometry.groups.length;
        stats.portal += meta.portalCount ?? 0;
        meta.bandCounts.forEach((count, band) => { stats.bands[band] += count; });
      }
      (window as Window & { __tamadenModernBuildings?: object }).__tamadenModernBuildings = { ...stats, loadedTileIds: [...loadedTiles.keys()].sort((a, b) => a - b) };
    };

    // 途中でeditionが変わっていたら捨てる（`isCurrent`）。停留場ひとつぶん
    // 走るあいだに切り替えられることは普通にある。
    const buildingTiles = createTileStreamer<number, ModernBuildingTile, THREE.Mesh>({
      wanted: (routeDistanceM) => routeTileWindow(routeDistanceM, index.tileLengthM, index.tiles.length, edition.tileWindow(index.tileLengthM)),
      load: async (id) => {
        const tile = await loadModernBuildingTile(index.tiles[id], baseUrl);
        return tile && tile.headers.length ? tile : null;
      },
      isCurrent: () => generation === edition.generation(),
      attach: (id, tile) => {
        const tileSpec = index.tiles[id];
        const built = buildModernBuildingGeometry(tile, heightAt);
        // すでに立っているLOD2の棟（1棟ずつの物と、遠景用のタイルの物）は、最初から外しておく。
        const standing = lod2StandingFor(generation);
        const hidden = lod1HiddenIds(standing);
        if (built.landmarkIds.some((landmarkId) => hidden.has(landmarkId))) built.setHiddenLandmarks(hidden);
        const mesh = new THREE.Mesh(built.geometry, [...modernWallMats, roofMat, portalMat]);
        // 半透明の面は最後に描く。高架の `phase` と同じ扱い。
        mesh.renderOrder = 1;
        mesh.name = `modern-buildings-tile-${tileSpec.id}`;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.userData = {
          routeRangeM: [tileSpec.fromM, tileSpec.toM],
          buildingCount: built.buildingCount,
          triangleCount: built.triangleCount,
          bandCounts: built.bandCounts,
          portalCount: built.portalCount,
          setHiddenLandmarks: built.setHiddenLandmarks,
        };
        if (built.landmarkIds.length) standing.tiles.add(built.setHiddenLandmarks);
        group.add(mesh);
        // 載ってから数える（戻り値が residents に入るのはこの後）。
        queueMicrotask(publish);
        return mesh;
      },
      detach: (_id, mesh) => {
        lod2StandingFor(generation).tiles.delete(mesh.userData.setHiddenLandmarks);
        group.remove(mesh);
        mesh.geometry.dispose();
      },
    });
    const loadedTiles = buildingTiles.residents;

    const updateTiles = (routeDistanceM: number) => {
      buildingTiles.update(routeDistanceM);
      publish();
    };

    // 登録と同時に、いま電車が居るところのタイルが読まれる。以前はここで
    // `updateTiles(0)` と書いていたので、大橋に居ても渋谷のタイルが載った。
    edition.followAlong(generation, updateTiles);
    publish();
  });
}
