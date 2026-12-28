// 現代版の landmark の層（PLATEAU LOD2 の実写テクスチャつきの棟）。createScene が組んだ edition の道具と材質を ctx で受け取る。
import { MODERN_LANDMARKS_BASE_URL, loadModernLandmarkIndex, type ModernLandmarkPackage, loadModernLandmark, type ModernLandmarkSpec, buildModernLandmarkGeometry, MODERN_DEFAULT_FLOOR_HEIGHT_M } from "../corridorFabric";
import * as THREE from "three";
import { trackStartupLoad } from "../loadingProgress.ts";
import { createTileStreamer, routeRangeProximity } from "../tileStreamer.ts";
import { MAP_LOD2_MAX_REACH_M } from "../cameraControls";
import { ktx2UrlFor } from "../compressedTextures.ts";
import { deviceKindStore, readsLandmarkAlone } from "../deviceBudget.ts";
import type { WorldLayerSpec } from "../worldLayers.ts";
import type { EditionLayerContext } from "./editionLayerContext";

// LOD2（実写テクスチャつき）の建物。
//
// 対象は `REF-WRD-LANDMARK-LOD2-SELECTION` が**面**で宣言する（軌道中心から
// 40 m以内で、PLATEAUにLOD2があるもの全部＝123棟）。軌道が近づいたときだけ
// 読む。全部で4.84 MBあり、editionの初回転送には入れられない——回廊の建物
// タイル（最大17 KB）とは桁が2つ違う。
//
// 同じ建物はLOD1にもある。LOD2が立っているあいだだけLOD1側を外す
// （`lod2Standing`）。以前はLOD1から最初から除いていたので、
// 読み込みの窓の外では建物が形ごと消えていた。
// 帯の中の棟は、窓の外でも遠景用のタイル（landmarksFar2025.ts）が写真で立つ。
//
// PLATEAUのLOD2は距離程 882 m までしか無い（目黒区パッケージはLOD1まで）。
// 西側がLOD1のままなのはこちらの手抜きではなく、出典にデータが無い。
export function buildLandmarks2025Layer(ctx: EditionLayerContext, spec: WorldLayerSpec) {
  const {
    edition,
    enclosureVeil,
    lod2StandingFor,
    requestLod1Recompose,
    anisotropy,
    loadCompressedTexture,
    withPortalFade,
  } = ctx;
  const generation = edition.generation();
  const baseUrl = spec.package ? spec.package.replace(/index\.json$/, "") : MODERN_LANDMARKS_BASE_URL;
  void trackStartupLoad(loadModernLandmarkIndex(baseUrl)).then((index) => {
    if (!index) return;
    // 届く前に年代が替わっていても、ここで戻らずに attach へ渡す。attach が、欠けたまま眠っている版を捨て、戻したときに組み直させる。
    const group = new THREE.Group();
    group.name = "modern-landmarks";
    group.userData = { partClass: "modern-landmarks", selectionId: index.selectionId };
    if (!edition.attach(generation, group)) return;

    const loadedInteriors = new Map<string, THREE.Mesh>();
    const stats = { landmarks: 0, triangles: 0, drawCalls: 0, textureBytes: 0 };
    const publish = () => {
      stats.landmarks = loaded.size;
      stats.triangles = 0;
      stats.drawCalls = 0;
      stats.textureBytes = 0;
      for (const [id, mesh] of loaded) {
        const meta = mesh.userData as { triangleCount: number; textureBytes: number };
        stats.triangles += meta.triangleCount;
        // 内側の殻はジオメトリを共有する1材質なので +1。
        stats.drawCalls += mesh.geometry.groups.length + (loadedInteriors.has(id) ? 1 : 0);
        stats.textureBytes += meta.textureBytes;
      }
      (window as Window & { __tamadenModernLandmarks?: object }).__tamadenModernLandmarks = {
        ...stats,
        loadedIds: [...loaded.keys()].sort(),
      };
    };

    // 読み込む距離と、同時に飛ばすfetchの数。どちらも宣言値で、正本は
    // `REF-WRD-LANDMARK-LOD2-SELECTION` の `criteria.area` にある。
    // 123棟を一斉に取りに行くと、近づいている棟が後回しになる。
    const APPROACH_M = index.area?.approachM ?? 300;
    const MAX_IN_FLIGHT = 4;
    // 1本終わるたびに次を投げる（`createTileStreamer`）。呼ばれるのは距離程の
    // 125m刻みが変わったときだけなので、その1回で4本しか投げないと、123棟では
    // 止まって見える。
    const landmarkById = new Map(index.landmarks.map((landmark) => [landmark.id, landmark]));
    // 写真は形と一緒に読み終えてから置く。材質を作ったあとに map を足すと、シェーダを
    // 組み直すことになる。
    const loadLandmark = async (id: string): Promise<LoadedLandmark | null> => {
      const pkg = await loadModernLandmark(landmarkById.get(id)!, baseUrl);
      if (!pkg) return null;
      const maps = await Promise.all(pkg.groups.map((layerGroup) => layerGroup.texture
        ? loadCompressedTexture(ktx2UrlFor(`${baseUrl}${layerGroup.texture}`))
        : null));
      return { pkg, maps };
    };
    const landmarks = createTileStreamer<string, LoadedLandmark, THREE.Mesh>({
      // 届くまで LOD1 の建物が立っている。
      standIn: true,
      // 近いものから読む。通り過ぎるまでに間に合わない棟を減らす。
      // 俯瞰で `MAP_LOD2_MAX_REACH_M` より引いたときは外す（LOD1が代わりに立つ）。
      wanted: (routeDistanceM) => edition.reach_m() > MAP_LOD2_MAX_REACH_M
        ? []
        : routeRangeProximity(index.landmarks, routeDistanceM, APPROACH_M)
          .filter((landmark) => readsLandmarkAlone(deviceKindStore.get().kind, landmark)).map((landmark) => landmark.id),
      load: loadLandmark,
      isCurrent: () => generation === edition.generation(),
      maxInFlight: MAX_IN_FLIGHT,
      attach: (id, loadedLandmark) => addLandmark(landmarkById.get(id)!, loadedLandmark),
      detach: (id, mesh) => {
        // 膜を外して元の材質へ戻してから捨てる（膜のままだと元の材質が残る）。
        enclosureVeil.unregister(`${generation}:${id}`);
        group.remove(mesh);
        const interior = loadedInteriors.get(id);
        if (interior) {
          group.remove(interior);
          loadedInteriors.delete(id);
        }
        for (const material of mesh.material as THREE.Material[]) {
          const map = (material as THREE.MeshStandardMaterial).map;
          if (map) map.dispose();
          material.dispose();
        }
        if (interior) (interior.material as THREE.Material).dispose();
        // ジオメトリは表面と内側の殻で共有しているので、最後に一度だけ捨てる。
        mesh.geometry.dispose();
        lod2StandingFor(generation).ids.delete(id);
        requestLod1Recompose();
      },
    });
    const loaded = landmarks.residents;
    const updateLandmarks = (routeDistanceM: number) => {
      landmarks.update(routeDistanceM);
      publish();
    };

    /** 読み終えた1棟を場面へ置く。 */
    const addLandmark = (landmark: ModernLandmarkSpec, { pkg, maps }: LoadedLandmark) => {
      const built = buildModernLandmarkGeometry(pkg);
      // 表面は片面で描く。
      //
      // 両面にしていたので、**建物の中に入ると壁の裏に同じ実写テクスチャが
      // 鏡像で貼られて見えた**。軌道はこの建物の中を270 m通るので、必ず
      // そうなる。外皮の巻き方向は実測で正しい（符号つき体積 +665,870 m³、
      // 屋根376枚が上向き・1枚だけ下、床889枚が下向き）ので、片面で外から
      // 見た絵は変わらない。
      const materials = pkg.groups.map((_layerGroup, groupIndex) => {
        const map = maps[groupIndex];
        if (!map) {
          return new THREE.MeshStandardMaterial({ color: 0xbdbcb6, roughness: 0.9, metalness: 0.03, side: THREE.FrontSide });
        }
        map.anisotropy = anisotropy;
        map.wrapS = THREE.ClampToEdgeWrapping;
        map.wrapT = THREE.ClampToEdgeWrapping;
        // 実写はそのまま描く。引き伸ばされたところだけ写真を均して窓割りを
        // 重ねる案は、外壁写真が1 mあたり4–8画素しか
        // ないため追尾の距離でほぼ全棟に掛かり、正しく写っている建物まで
        // 窓割りが二重になったので外した（2026-10-04）。
        return new THREE.MeshStandardMaterial({ map, roughness: 0.82, metalness: 0.02, side: THREE.FrontSide });
      });
      // 外皮と殻は、どの棟も視線の筒で透かす。軌道がその中を通る棟（`portal`）は
      // さらに、カメラか電車が近づくほど膜と稜線へ移す（下の `enclosureVeil.register`、
      // 決まりは 作業のノート（公開していない））。脇に建っているだけの棟まで膜にすると、通り過ぎるたびに
      // 街が消えることになる。
      const skin = materials.map((material) => withPortalFade(material, null, { sightOnly: true, rimAlpha: 0.2 }));
      const mesh = new THREE.Mesh(built.geometry, skin);
      // 殻（0）→外皮（1）の順に描く。同じ形の表と裏なので、順が定まらないと
      // 奥の面が手前へ出る。
      mesh.renderOrder = 1;
      mesh.name = `modern-landmark-${pkg.landmarkId}`;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.userData = {
        gmlId: pkg.gmlId,
        triangleCount: built.triangleCount,
        textureBytes: landmark.textureBytes,
        attribution: pkg.attribution,
        provenance: pkg.provenance,
      };
      group.add(mesh);
      // 内側の殻。片面にしただけだと、中に入った瞬間に建物が消えて外の街が
      // 見える——**建物が裏返って見える**という報告はこれである。同じ形を
      // もう一枚、裏面だけ・無地で描いて「構造物の中に居る」ことが分かる
      // ようにする。draw callは+1。
      //
      // **全棟に足す。** 帯±40 mの建物は、脇をかすめるときにカメラが中へ
      // 入る。2棟だけに足していたときは、残りが裏返って見えた。
      //
      // 実写テクスチャは貼らない。中の写真は無いし、外壁の写真を内側へ回すと
      // 「中はこう見える」と言ったことになる。
      const interiorMaterial = new THREE.MeshStandardMaterial({
        color: 0x4a4a47, roughness: 0.95, metalness: 0.02, side: THREE.BackSide,
      });
      // 透ける棟の殻は**完全に消える**ところまで落とす。0.16のまま残すと、
      // 脇をかすめる瞬間に暗い面が画面を覆う（実測：route 661 m）。
      // 殻も視線の筒で透かす。外皮だけ透けて殻が残ると、何棟も重なったところで
      // 暗い殻が電車をふさぐ。
      const interior = new THREE.Mesh(built.geometry, withPortalFade(interiorMaterial, 0, { sightOnly: true, rimAlpha: 0 }));
      interior.renderOrder = 0;
      interior.name = `modern-landmark-${pkg.landmarkId}-interior`;
      interior.castShadow = false;
      interior.receiveShadow = false;
      interior.userData = { partClass: "modern-landmark-interior", gmlId: pkg.gmlId };
      group.add(interior);
      loadedInteriors.set(landmark.id, interior);
      enclosureVeil.register(`${generation}:${landmark.id}`, mesh, interior, {
        heightM: landmark.floorHeightM ?? MODERN_DEFAULT_FLOOR_HEIGHT_M,
        levelsM: landmark.floorLevelsM ?? null,
      }, Boolean(landmark.portal));
      lod2StandingFor(generation).ids.add(landmark.id);
      requestLod1Recompose();
      // 載ってから数える（戻り値が residents に入るのはこの後）。
      queueMicrotask(publish);
      return mesh;
    };

    edition.followAlong(generation, updateLandmarks);
    publish();
  });
}

interface LoadedLandmark {
  pkg: ModernLandmarkPackage;
  /** pkg.groups と同じ順。写真の無い面は null。 */
  maps: (THREE.Texture | null)[];
}
