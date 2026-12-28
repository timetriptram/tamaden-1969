// 2025年版の LOD2 の棟の遠景用（建物のタイルと同じ route 250 m の区切り）。
//
// 1棟ずつの LOD2（landmarks2025.ts）は、軌道の注視点の前後 200 m しか読まず（渋谷駅の円の棟は
// PC だけ）、俯瞰で
// 大きく引くと全部外す。その外は LOD1 の無地の押し出しが立つので、写真の街が、見ている
// 所だけの島になっていた。スマホとタブレットでは、前後 200 m の中でも、壁が軌道から 50 m より奥の棟は遠景用のまま
// 立てる（deviceBudget.ts の `readsLandmarkAlone`）。遠景用は、タイルの棟の外皮を1つの形・写真1枚にまとめた物で
// （scripts/build-runtime-modern-landmarks-far.py）、建物のタイル（buildings2025.ts）と
// 同じ窓で読む。draw call は、1タイルに写真の枚数だけ（渋谷のタイルが2枚、ほかは1枚）。
//
// 同じ棟は、LOD1・遠景用・1棟ずつの LOD2 の3つにある。立つのは1つだけ：
//   - 1棟ずつの LOD2 が立っている棟は、遠景用の形から抜く。
//   - 遠景用のタイルが載っている棟と、1棟ずつの LOD2 が立っている棟は、LOD1 から抜く。
// どちらも createScene の `requestLod1Recompose` が、index を詰め直して済ませる。
//
// 内側の殻は足さない。遠景用が立つのは、1棟ずつの LOD2 が立たない所（200 m より先か、
// 大きく引いた俯瞰、スマホとタブレットの奥の棟）で、ふつうの寄り引きではカメラが棟の中へ入らない。膜（enclosureVeil）にも登録しない。
import * as THREE from "three";
import { MODERN_LANDMARKS_BASE_URL, modernLandmarkProfile } from "../corridorFabric";
import { ktx2UrlFor } from "../compressedTextures.ts";
import { keepArrays } from "../gpuOnlyGeometry.ts";
import { trackStartupLoad } from "../loadingProgress.ts";
import { canUnpackMesh, gunzip, unpackArrays, type PackedArraySpec } from "../packedMesh.ts";
import { fetchIndexJson, fetchTileBytes, fetchTileJson } from "../tileFetch.ts";
import { createTileStreamer, routeTileWindow } from "../tileStreamer.ts";
import type { EditionLayerContext } from "./editionLayerContext";

export const MODERN_LANDMARKS_FAR_BASE_URL = MODERN_LANDMARKS_BASE_URL.replace(/landmarks\/$/, "landmarks-far/");

export interface ModernLandmarkFarTileSpec {
  id: number;
  fromM: number;
  toM: number;
  path: string;
  /** 頂点の配列だけを詰めたファイル（scripts/pack-far-tiles.mjs、packedMesh.ts）。 */
  mesh: { path: string; arrays: PackedArraySpec[] };
  buildingCount: number;
  triangleCount: number;
}

export interface ModernLandmarkFarIndex {
  id: string;
  selectionId: string;
  /** 建物のタイル（buildings-index.json）と同じ長さと枚数。窓を同じにするため。 */
  tileLengthM: number;
  tileCount: number;
  tiles: ModernLandmarkFarTileSpec[];
}

export interface ModernLandmarkFarTile {
  id: string;
  tileId: number;
  /** cm。 */
  centroid: [number, number, number];
  attribution: Record<string, unknown>;
  provenance: Record<string, unknown>;
  /** 写真（頁）ごとに1つ。4096 px に収まらないタイルは2枚以上になる。 */
  groups: { texture: string }[];
  landmarkIds: string[];
  /** `landmarkIds` と同じ順の、その棟の頁（`groups` の番号）。小さい順に並ぶ。 */
  landmarkPages: number[];
  /** `landmarkIds` と同じ順の、index の [始まり, 数]。 */
  indexRanges: number[];
}

export interface ModernLandmarkFarArrays {
  /** タイルの基準点からの cm。 */
  positions: ArrayLike<number>;
  /** 1/65536 刻み、左下原点。 */
  uvs: ArrayLike<number>;
  indices: ArrayLike<number>;
}

/** 詰めたファイルの中身から、頂点の配列へ戻す。 */
export async function unpackModernLandmarkFarMesh(data: ArrayBuffer, spec: ModernLandmarkFarTileSpec): Promise<ModernLandmarkFarArrays> {
  return unpackArrays(await gunzip(data), spec.mesh.arrays) as unknown as ModernLandmarkFarArrays;
}

/**
 * 遠景用の1タイルの形。`setHidden` に渡した棟（1棟ずつの LOD2 が立っている棟）を抜く。
 *
 * 抜いた残りは、最初に作った index の配列へ前から詰めて書き直し、描く範囲で切る
 * （`setIndex` で替えると、three は古い index の GPU バッファを捨てない。corridorFabric.ts の
 * `buildModernBuildingGeometry` と同じ）。
 */
export function buildModernLandmarkFarGeometry(tile: ModernLandmarkFarTile, arrays: ModernLandmarkFarArrays): {
  geometry: THREE.BufferGeometry;
  triangleCount: number;
  setHidden: (hidden: ReadonlySet<string>) => void;
} {
  // 下の `setHidden` が覚えるのは、棟の id と範囲だけ。頂点の配列を持ち続けない。
  const { landmarkIds, indexRanges, landmarkPages } = tile;
  const pageCount = tile.groups.length;
  const indexCount = arrays.indices.length;
  const [cx, cy, cz] = tile.centroid.map((value) => value / 100);
  const vertexCount = arrays.positions.length / 3;
  const positions = new Float32Array(arrays.positions.length);
  for (let i = 0; i < arrays.positions.length; i += 3) {
    positions[i] = arrays.positions[i] / 100 + cx;
    positions[i + 1] = arrays.positions[i + 1] / 100 + cy;
    positions[i + 2] = arrays.positions[i + 2] / 100 + cz;
  }
  const uvs = new Float32Array(arrays.uvs.length);
  for (let i = 0; i < arrays.uvs.length; i += 1) uvs[i] = arrays.uvs[i] / 65536;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  const all = vertexCount > 65535 ? Uint32Array.from(arrays.indices) : Uint16Array.from(arrays.indices);
  // 法線は全部の三角形から求める。頂点は同じ面の中でしか共有していないので、棟を抜いても変わらない。
  geometry.setIndex(new THREE.BufferAttribute(all.slice(), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const indexAttribute = geometry.index!;
  const setHidden = (hidden: ReadonlySet<string>) => {
    // 配列は書くたびに取り直す。three の WebGPU は、16ビットの index を GPU へ送るときに `array` を32ビットの写しへ
    // 差し替えるので、始めの配列を覚えておくと、送ったあとの書き換えが届かない。
    const live = indexAttribute.array as Uint16Array | Uint32Array;
    let cursor = 0;
    // 棟は頁の順に並んでいるので、前から詰めれば頁ごとにひと続きになる。材質の番号は頁の番号。
    const pageStart = new Array<number>(pageCount).fill(0);
    const pageSize = new Array<number>(pageCount).fill(0);
    landmarkIds.forEach((id, i) => {
      if (hidden.has(id)) return;
      const start = indexRanges[i * 2];
      const count = indexRanges[i * 2 + 1];
      const page = landmarkPages[i];
      if (!pageSize[page]) pageStart[page] = cursor;
      live.set(all.subarray(start, start + count), cursor);
      pageSize[page] += count;
      cursor += count;
    });
    geometry.clearGroups();
    for (let page = 0; page < pageCount; page += 1) if (pageSize[page]) geometry.addGroup(pageStart[page], pageSize[page], page);
    geometry.setDrawRange(0, cursor);
    indexAttribute.needsUpdate = true;
  };
  // 初めは全部の棟を立てる（頁ごとの group もここで付く）。
  setHidden(new Set());
  // 位置・UV・法線は、送ったあと誰も読まない（ray を当てない、膜にも登録しない）。index は書き換えるので残す。
  keepArrays(geometry, ["index"]);
  return { geometry, triangleCount: indexCount / 3, setHidden };
}

interface LoadedFarTile {
  tile: ModernLandmarkFarTile;
  arrays: ModernLandmarkFarArrays;
  /** tile.groups と同じ順。 */
  maps: THREE.Texture[];
}

/** 遠景用は、"modern-landmarks" の層の一部として組む（createScene.ts）。 */
export function buildLandmarksFar2025Layer(ctx: EditionLayerContext) {
  // 宣言の27棟だけを比べる版（`?lod2=declared`）では、遠景用を立てない。
  // 詰めた形をほどけない古いブラウザ（Safari 16.3 まで）でも立てない。遠くは LOD1 の押し出しになる。
  if (modernLandmarkProfile() === "declared" || !canUnpackMesh()) return;
  const { edition, lod2StandingFor, requestLod1Recompose, anisotropy, loadCompressedTexture, withPortalFade } = ctx;
  const generation = edition.generation();
  const baseUrl = MODERN_LANDMARKS_FAR_BASE_URL;
  void trackStartupLoad(fetchIndexJson<ModernLandmarkFarIndex>(`${baseUrl}index.json`)).then((index) => {
    if (!index) return;
    // 届く前に年代が替わっていても、ここで戻らずに attach へ渡す。attach が、欠けたまま眠っている版を捨て、戻したときに組み直させる。
    const group = new THREE.Group();
    group.name = "modern-landmarks-far";
    group.userData = { partClass: "modern-landmarks-far", selectionId: index.selectionId };
    if (!edition.attach(generation, group)) return;
    const specById = new Map(index.tiles.map((tile) => [tile.id, tile]));

    const publish = () => {
      let landmarks = 0;
      let triangles = 0;
      let drawCalls = 0;
      for (const mesh of tiles.residents.values()) {
        drawCalls += mesh.geometry.groups.length;
        landmarks += (mesh.userData as { landmarkIds: string[] }).landmarkIds.length;
        triangles += (mesh.userData as { triangleCount: number }).triangleCount;
      }
      (window as Window & { __tamadenModernLandmarksFar?: object }).__tamadenModernLandmarksFar = {
        tiles: tiles.residents.size,
        drawCalls,
        landmarks,
        triangles,
        loadedTileIds: [...tiles.residents.keys()].sort((a, b) => a - b),
      };
    };

    const tiles = createTileStreamer<number, LoadedFarTile, THREE.Mesh>({
      // 届くまで LOD1 の建物が立っている。
      standIn: true,
      // 建物のタイル（LOD1）と同じ窓。LOD1 が立つ所には、遠景用も載っている。
      wanted: (routeDistanceM) => routeTileWindow(routeDistanceM, index.tileLengthM, index.tileCount, edition.tileWindow(index.tileLengthM))
        .filter((id) => specById.has(id)),
      // 写真は形と一緒に読み終えてから置く（landmarks2025.ts と同じ）。
      load: async (id) => {
        const spec = specById.get(id)!;
        const [tile, mesh] = await Promise.all([
          fetchTileJson<ModernLandmarkFarTile>(`${baseUrl}${spec.path}`, { priority: "low" }),
          fetchTileBytes(`${baseUrl}${spec.mesh.path}`, { priority: "low" }),
        ]);
        if (!tile || !mesh) return null;
        const arrays = await unpackModernLandmarkFarMesh(mesh, spec);
        const maps = await Promise.all(tile.groups.map((page) => loadCompressedTexture(ktx2UrlFor(`${baseUrl}${page.texture}`))));
        return { tile, arrays, maps };
      },
      isCurrent: () => generation === edition.generation(),
      maxInFlight: 2,
      attach: (id, { tile, arrays, maps }) => {
        const built = buildModernLandmarkFarGeometry(tile, arrays);
        // 材質の値は、1棟ずつの LOD2 の外皮（landmarks2025.ts）と同じ。片面で、視線の筒で透かす。
        const materials = maps.map((map) => {
          map.anisotropy = anisotropy;
          map.wrapS = THREE.ClampToEdgeWrapping;
          map.wrapT = THREE.ClampToEdgeWrapping;
          return withPortalFade(
            new THREE.MeshStandardMaterial({ map, roughness: 0.82, metalness: 0.02, side: THREE.FrontSide }),
            null, { sightOnly: true, rimAlpha: 0.2 });
        });
        const mesh = new THREE.Mesh(built.geometry, materials);
        mesh.renderOrder = 1;
        mesh.name = `modern-landmarks-far-tile-${id}`;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.userData = {
          landmarkIds: tile.landmarkIds,
          triangleCount: built.triangleCount,
          setHidden: built.setHidden,
          attribution: tile.attribution,
          provenance: tile.provenance,
        };
        const standing = lod2StandingFor(generation);
        built.setHidden(standing.ids);
        for (const landmarkId of tile.landmarkIds) standing.farIds.add(landmarkId);
        standing.farTiles.add(built.setHidden);
        group.add(mesh);
        requestLod1Recompose();
        queueMicrotask(publish);
        return mesh;
      },
      detach: (_id, mesh) => {
        const meta = mesh.userData as { landmarkIds: string[]; setHidden: (hidden: ReadonlySet<string>) => void };
        const standing = lod2StandingFor(generation);
        for (const landmarkId of meta.landmarkIds) standing.farIds.delete(landmarkId);
        standing.farTiles.delete(meta.setHidden);
        group.remove(mesh);
        // 材質と写真はタイルごとに作ったので、ここで捨てる（共通の片付けは形しか捨てない）。
        for (const material of mesh.material as THREE.MeshStandardMaterial[]) {
          material.map?.dispose();
          material.dispose();
        }
        mesh.geometry.dispose();
        requestLod1Recompose();
      },
    });

    edition.followAlong(generation, (routeDistanceM) => {
      tiles.update(routeDistanceM);
      publish();
    });
    publish();
  });
}
