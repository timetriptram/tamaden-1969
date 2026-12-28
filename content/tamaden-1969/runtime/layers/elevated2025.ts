// 現代版の高架の層（PLATEAU brid LOD2）。createScene が組んだ edition の道具と材質を ctx で受け取る。
// 首都高速3号渋谷線とその出入口。桁は実体、橋脚は半透明。
import { MODERN_ELEVATED_BASE_URL, loadModernElevatedIndex, type ModernElevatedStructureSpec, type ModernElevatedPackage, buildModernElevatedGeometry, loadModernElevatedStructure } from "../corridorFabric";
import * as THREE from "three";
import { ktx2UrlFor } from "../compressedTextures.ts";
import { CLAD_ROLES, elevatedTextureNames, isShibuyaClad, SHIBUYA_CLADDING_NAMES } from "../elevatedCladding.ts";
import { trackStartupLoad } from "../loadingProgress.ts";
import { createTileStreamer, routeRangeProximity } from "../tileStreamer.ts";
import type { WorldLayerSpec } from "../worldLayers.ts";
import { EXPRESSWAY_PHASE_ALPHA, type EditionLayerContext } from "./editionLayerContext";
import { routeReferenceFor } from "../worldPlacement.ts";

/**
 * 渋谷区側の首都高3号線（道玄坂上〜神泉町、route 628〜939 m）の桁の覆い。PLATEAU の面に貼ってある写真は
 * 空撮で、桁の側面と下面は陰の中のにじんだ暗い面にしか写っていない。地上の写真（Commons「玉川通り
 * 2024年12月3日の渋谷 202412031158 IMG 2468」「神泉町交差点 2024年10月11日… IMG 2957・2960」、ウィ貴公子、
 * CC BY-SA 4.0。見ただけで保存していない）では、側面は灰色の板が格子に並び、下面は暗い灰色の板のあいだに、床の縁に直角に、
 * 明るい平らな帯（板の継ぎ目を押さえる物）が等間隔に並ぶ。橋脚と梁は、目黒区側と同じ明るい色。PLATEAU の形はそのまま、面の色だけを替える。
 *   側面の板 ÷ 梁（明るい板の色）＝ 0.83・0.90・1.05：IMG 2960 で、高架の手前の側面の板と、右の梁のこちらを向いた面
 *     （どちらも床の外、線形の値）。同じ写真の奥の板では 0.6 前後で、0.6〜0.97 の幅がある。初めは 0.60・0.62・0.72
 *     だったが、模型では側面が床の裏の半分の明るさで、写真（床の裏の4〜6倍）と逆だったので、幅の上の方にした
 *     （2026-12-01 作者）。それでも床の裏より暗い。残りは色でなく、床の下の陰が浅いため。
 *   下面：帯は描かず1色（帯を描いた版 4ec21a63 は、作者が見て違和感があるとして外した、2026-12-01）。色は、写真で
 *     同じ高架の柱と比べて決めた。帯と板をならした下面の明るさ ÷ 柱の明るさ（どちらも床の下の陰の中、線形の値）は、
 *     IMG 2960 で 1.0、IMG 2468 で 1.2。IMG 2960 と同じ視点（神泉町、route 887 m、高架の北の歩道から南を見る）で
 *     模型を描き、下面 ÷ 柱 が 0.95 になる値にした（帯と板の平均 0.39 倍では 0.46 で、暗すぎた）。色味は柱と同じ
 *     （2枚の写真で色味が食い違う：IMG 2960 はやや青み、IMG 2468 は午後の黄み）。下面は航空写真には写らない。
 *   柱 ÷ 梁 ＝ 0.67・0.78・0.79：池尻大橋駅 北口の写真の値（fabric2025.ts の橋脚と同じ）。PLATEAU の橋脚の面は
 *     梁と柱に分かれていないので、全部を柱の色にする。
 * どの構造物か：干渉の台帳が OSM と照らして名前を付けた首都高（3号渋谷線・渋谷入口）で、下面の面種を持つ物。
 * 三軒茶屋の brid（全部が1つの面種）は当たらない。
 */
const SHIBUYA_CLADDING = {
  panelOverCream: [0.83, 0.9, 1.05],
  columnOverCream: [0.67, 0.78, 0.79],
  soffitOverCream: [0.94, 1.09, 1.11],
} as const;
/**
 * 三軒茶屋の首都高3号線（route 3068〜3568 m）の brid は、世田谷区の PLATEAU で、路面も側面も下面も1つの面種に
 * 空撮の写真1枚が貼ってある。側面と下面は陰でほぼ黒く写っている。地上の写真（Commons「Road in front of
 * Sangenjaya stn - June 2 2018」「三軒茶屋交差点 2024年11月8日の東京… IMG 8087」「Tokyo Route 3 -01」。見ただけで
 * 保存していない）では、側面は目黒区側と同じ明るい板、桁の下には筋の入った暗い板が見える。
 * 面の向きで分ける：上を向く面（路面）は写真のまま、横を向く面は明るい板の色（elevatedWallMat）、
 * 下を向く面は筋の板（elevatedCeilingMat）。筋は道の向きなので、uv の u に線路の中心からの横の距離を入れる
 * （線路は首都高の下をほぼ平行に走る）。写真では、上の床の縁は張り出しの梁と格子で、そこは作っていない。
 */
const isSingleSkin = (spec_: ModernElevatedStructureSpec, pkg: ModernElevatedPackage) =>
  SHIBUYA_CLADDING_NAMES.includes(spec_.identifiedAs?.name ?? "") && pkg.groups.length === 1 && !pkg.groups[0].phase;
const SKIN_FACING_Y = 0.5;
/** 三角形を、上向き・横向き・下向きの順に並べ直し、3つの group にする。下向きの uv は（横の距離, 0）。 */
function splitSkinByFacing(geometry: THREE.BufferGeometry): void {
  const position = geometry.getAttribute("position"); const uv = geometry.getAttribute("uv"); const colour = geometry.getAttribute("color");
  const buckets: number[][] = [[], [], []];
  const a = new THREE.Vector3(); const b = new THREE.Vector3(); const c = new THREE.Vector3();
  for (let v = 0; v + 2 < position.count; v += 3) {
    a.fromBufferAttribute(position, v); b.fromBufferAttribute(position, v + 1); c.fromBufferAttribute(position, v + 2);
    const ny = b.sub(a).cross(c.sub(a)).normalize().y;
    buckets[ny > SKIN_FACING_Y ? 0 : ny < -SKIN_FACING_Y ? 2 : 1].push(v);
  }
  const positions: number[] = []; const uvs: number[] = []; const colours: number[] = [];
  geometry.clearGroups();
  for (const [index, triangles] of buckets.entries()) {
    geometry.addGroup(positions.length / 3, triangles.length * 3, index);
    for (const v of triangles) {
      for (let k = 0; k < 3; k += 1) {
        const x = position.getX(v + k); const z = position.getZ(v + k);
        positions.push(x, position.getY(v + k), z);
        if (index === 2) uvs.push(routeReferenceFor(x, z).lateralM, 0); else uvs.push(uv.getX(v + k), uv.getY(v + k));
        colours.push(colour.getX(v + k), colour.getY(v + k), colour.getZ(v + k));
      }
    }
  }
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
}

// 高架（PLATEAU brid LOD2、実写テクスチャつき）。
//
// 建物と同じく**構造物ごとに、軌道が近づいたときだけ読む**。一括で読んで
// いたころは 83,693 byte のジオメトリを起動時に全部引いていた。
// テクスチャを貼ると49枚6.8 MBになるので、そのままでは起動が止まる。
//
// 面ごとの `phase` は出荷側の測定結果である（`REF-INT-CLEARANCE-ENVELOPE-1969`）。
//   phase 0  電車が通れる——桁、橋脚の上部、高欄。不透明で描く。透過ビューの透過が入っていて
//            電車を外から見ているときは、建物と同じ視線の筒の中だけ薄くする。
//   phase 1  電車が通れない——軌道に立つ橋脚の軸部。半透明で描く。
// 桁まで薄くすると、1969年の電車が1971年の高速の下を走るというこのedition
// 最大の見せ場が消える。
export function buildElevated2025Layer(ctx: EditionLayerContext, spec: WorldLayerSpec) {
  const {
    edition,
    renderer,
    groundDetail,
    anisotropy,
    enclosureVeil,
    withSurfaceDetail,
    withPortalFade,
    loadCompressedTexture,
  } = ctx;
  const generation = edition.generation();
  const baseUrl = spec.package ? spec.package.replace(/index\.json$/, "") : MODERN_ELEVATED_BASE_URL;
  void trackStartupLoad(loadModernElevatedIndex(baseUrl)).then((index) => {
    if (!index) return;
    // 届く前に年代が替わっていても、ここで戻らずに attach へ渡す。attach が、欠けたまま眠っている版を捨て、戻したときに組み直させる。
    const group = new THREE.Group();
    group.name = "modern-elevated";
    group.userData = {
      partClass: "modern-elevated",
      attribution: index.attribution,
      clearanceEnvelope: index.clearanceEnvelope,
      coverage: index.coverage,
    };
    if (!edition.attach(generation, group)) return;

    const stats = { structures: 0, triangles: 0, phaseTriangles: 0, drawCalls: 0, textureBytes: 0 };
    const canvasElement = renderer.domElement;
    canvasElement.dataset.modernElevatedStructures = String(index.structures.length);
    canvasElement.dataset.modernElevatedModelledToM = String(index.coverage.modelledRangeM[1]);
    const publish = () => {
      stats.structures = loaded.size;
      stats.triangles = 0;
      stats.phaseTriangles = 0;
      stats.drawCalls = 0;
      stats.textureBytes = 0;
      for (const mesh of loaded.values()) {
        const meta = mesh.userData as { triangleCount: number; phaseTriangleCount: number; textureBytes: number };
        stats.triangles += meta.triangleCount;
        stats.phaseTriangles += meta.phaseTriangleCount;
        stats.drawCalls += mesh.geometry.groups.length;
        stats.textureBytes += meta.textureBytes;
      }
      (window as Window & { __tamadenModernElevated?: object }).__tamadenModernElevated = {
        ...stats,
        shipped: index.structures.length,
        named: index.structures.filter((structure) => structure.identifiedAs?.name).map((structure) => structure.identifiedAs?.name),
        coverage: index.coverage,
        loadedIds: [...loaded.keys()].sort(),
      };
    };

    const APPROACH_M = index.approachM ?? 200;
    // 不透明の面も、外から電車を見る視点（追尾・俯瞰）で電車との間に入った所だけ透かす。
    // 脇に建つ棟と同じ扱い（landmarks2025.ts）。渋谷の手前（route 90–180 m の brid）で、
    // 追尾を回すとカメラが壁の3 m手前に来て、引き伸ばされた外壁の写真が画面を埋めていた
    // （2026-11-02）。運転席では透かさないので、高速の下を走る見え方は変わらない。
    const seeThrough = (material: THREE.Material) => withPortalFade(material, null, { sightOnly: true, rimAlpha: 0.2 });
    const addStructure = (spec_: ModernElevatedStructureSpec, { pkg, maps }: LoadedStructure) => {
      const built = buildModernElevatedGeometry(pkg);
      const clad = isShibuyaClad(spec_, pkg);
      const cream = ctx.elevatedWallMat.color;
      const overCream = (ratio: readonly number[]) => new THREE.Color().setRGB(cream.r * ratio[0], cream.g * ratio[1], cream.b * ratio[2], THREE.LinearSRGBColorSpace);
      const cladMaterial = (role: string) => {
        if (role === "OuterCeilingSurface") {
          // 下面は模様を描かず、板と帯の明るさの平均の1色にする（2026-12-01 作者：縞自体に違和感がある、縞を取る）。
          return seeThrough(new THREE.MeshStandardMaterial({ color: overCream(SHIBUYA_CLADDING.soffitOverCream), roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide }));
        }
        const ratio = role === "WallSurface" ? SHIBUYA_CLADDING.panelOverCream : SHIBUYA_CLADDING.columnOverCream;
        return seeThrough(new THREE.MeshStandardMaterial({ color: overCream(ratio), roughness: role === "WallSurface" ? 0.6 : 0.85, metalness: role === "WallSurface" ? 0.15 : 0.05, side: THREE.DoubleSide }));
      };
      const photoMaterial = (layerGroup: (typeof built.groups)[number]) => {
        const map = layerGroup.texture ? maps.get(layerGroup.texture) : undefined;
        if (map) { map.anisotropy = anisotropy; map.wrapS = THREE.ClampToEdgeWrapping; map.wrapT = THREE.ClampToEdgeWrapping; }
        return seeThrough(new THREE.MeshStandardMaterial({ map: map ?? null, roughness: 0.88, metalness: 0.03, side: THREE.DoubleSide, vertexColors: true }));
      };
      const singleSkin = isSingleSkin(spec_, pkg);
      if (singleSkin) splitSkinByFacing(built.geometry);
      const materials = singleSkin ? [
        photoMaterial(built.groups[0]),
        seeThrough(new THREE.MeshStandardMaterial({ color: cream, roughness: 0.6, metalness: 0.15, side: THREE.DoubleSide })),
        // 模様（map）は sceneMaterials の物を共有する。外すときに捨てない（下の detach）。
        seeThrough(Object.assign(ctx.elevatedCeilingMat.clone(), { userData: { sharedMap: true } })),
      ] : built.groups.map((layerGroup) => {
        // 半透明であって非表示ではない。向こうの街が見えたうえで、そこに
        // 構造物が在ることも分かる状態にする。
        if (layerGroup.phase) {
          return withPortalFade(new THREE.MeshStandardMaterial({
            color: 0xcfd6dc, roughness: 0.5, metalness: 0.15, side: THREE.DoubleSide,
          }), null, { sightOnly: true, rimAlpha: 0.2, maxAlpha: EXPRESSWAY_PHASE_ALPHA });
        }
        if (clad && CLAD_ROLES.has(layerGroup.role)) return cladMaterial(layerGroup.role);
        const map = layerGroup.texture ? maps.get(layerGroup.texture) : undefined;
        if (!map) {
          // テクスチャの無い面。色は頂点色（面種ごとの実測）で来る。
          return seeThrough(withSurfaceDetail(new THREE.MeshStandardMaterial({
            color: 0xffffff, roughness: 0.9, metalness: 0.03, side: THREE.DoubleSide, vertexColors: true,
          }), groundDetail));
        }
        map.anisotropy = anisotropy;
        map.wrapS = THREE.ClampToEdgeWrapping;
        map.wrapT = THREE.ClampToEdgeWrapping;
        return seeThrough(new THREE.MeshStandardMaterial({
          map, roughness: 0.88, metalness: 0.03, side: THREE.DoubleSide, vertexColors: true,
        }));
      });
      const mesh = new THREE.Mesh(built.geometry, materials);
      mesh.name = `modern-elevated-${pkg.structureId}`;
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      mesh.userData = {
        structureId: pkg.structureId,
        identifiedAs: spec_.identifiedAs ?? null,
        triangleCount: built.triangleCount,
        phaseTriangleCount: built.phaseTriangleCount,
        textureBytes: spec_.textureBytes,
      };
      group.add(mesh);
      enclosureVeil.registerNeighbour(`${generation}:elevated:${spec_.id}`, mesh);
      // 載ってから数える（戻り値が residents に入るのはこの後）。
      queueMicrotask(publish);
      return mesh;
    };

    const MAX_IN_FLIGHT = 3;
    const structureById = new Map(index.structures.map((structure) => [structure.id, structure]));
    // 写真は形と一緒に読み終えてから置く（landmarks2025.ts と同じ）。
    const loadStructure = async (id: string): Promise<LoadedStructure | null> => {
      const pkg = await loadModernElevatedStructure(structureById.get(id)!, baseUrl);
      if (!pkg) return null;
      // 覆いを塗り替える構造物（SHIBUYA_CLADDING）は、塗り替える面の写真を読まない。
      const names = elevatedTextureNames(structureById.get(id)!, pkg);
      const textures = await Promise.all(names.map((name) => loadCompressedTexture(ktx2UrlFor(`${baseUrl}${name}`))));
      return { pkg, maps: new Map(names.map((name, i) => [name, textures[i]])) };
    };
    const structures = createTileStreamer<string, LoadedStructure, THREE.Mesh>({
      // 俯瞰で引いたときは、見ている範囲ぶん遠くの高架まで残す。近いものから読む。
      wanted: (routeDistanceM) => routeRangeProximity(index.structures, routeDistanceM, APPROACH_M + edition.reach_m())
        .map((structure) => structure.id),
      load: loadStructure,
      isCurrent: () => generation === edition.generation(),
      maxInFlight: MAX_IN_FLIGHT,
      attach: (id, pkg) => addStructure(structureById.get(id)!, pkg),
      detach: (id, mesh) => {
        enclosureVeil.unregister(`${generation}:elevated:${id}`);
        group.remove(mesh);
        for (const material of mesh.material as THREE.Material[]) {
          const map = (material as THREE.MeshStandardMaterial).map;
          if (map && !material.userData.sharedMap) map.dispose();
          material.dispose();
        }
        mesh.geometry.dispose();
      },
    });
    const loaded = structures.residents;
    const updateElevated = (routeDistanceM: number) => {
      structures.update(routeDistanceM);
      publish();
    };

    edition.followAlong(generation, updateElevated);
    publish();
  });
}

interface LoadedStructure {
  pkg: ModernElevatedPackage;
  /** 写真のファイル名ごとのテクスチャ。 */
  maps: Map<string, THREE.Texture>;
}
