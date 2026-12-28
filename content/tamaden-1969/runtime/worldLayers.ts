// What a world edition is made of, as data rather than as a branch in the
// renderer.
//
// Before F01B-2 the scene asked `activeScenario.edition === "historical-
// reconstruction"` and ran one of two paths. That works while there is exactly
// one world with content in it; it stops working the moment a second edition
// arrives, because every difference between the two has to be spelled out as
// another condition inside a 1,100-line function, and the two paths then drift
// apart in the places nobody is looking.
//
// So the scenario carries a LIST OF LAYERS and the renderer reads it. The 1969
// edition and the modern edition run the same builders; what differs is which
// layers are listed and which package each one is pointed at (the layer catalogue,
// 作業のノート（公開していない）).
//
// This file deliberately contains no geometry and no three.js. It is the
// contract between `data/scenarios/*.json` and whatever builds the meshes.

/**
 * One layer of a world edition.
 *
 * `id` names the layer inside the world (it becomes the group name, so it shows
 * up in the scene graph and in a debug overlay). `builder` names the code that
 * builds it — two editions can point different layers at the same builder,
 * which is the whole reason the two are separate fields.
 */
export interface WorldLayerSpec {
  id: string;
  builder: string;
  /** Runtime-fetched package this layer is built from, if any. */
  package?: string;
  /** How the package is split, when it is too big to fetch at once. */
  chunked?: string;
  /**
   * Where this layer's route tiles live, when they are not the package itself.
   * `corridor-fabric` carries the shared terrain and mainline in `package` and
   * streams its street and building tiles from here; without it the 1969
   * edition fetched from a URL written into the renderer, which the scenario
   * file could not see or change.
   */
  tiles?: string;
  /**
   * `solid` (default) or `ghost-1969`. A layer marked ghost is drawn as the
   * remains of something that is not there any more — the track and overhead in
   * the modern edition, where the tram runs on rails that were lifted in 1969
   * (ghost-1969, 作業のノート（公開していない）).
   */
  phase?: "solid" | "ghost-1969";
  note?: string;
}

export interface ScenarioWithLayers {
  id: string;
  worldLayers?: readonly WorldLayerSpec[];
}

/**
 * The layers a scenario declares. A scenario with none declared has an empty
 * world — which is what the reserved modern placeholder is, and it must stay
 * that way rather than falling back to the 1969 world's layers.
 */
export function worldLayersFor(scenario: ScenarioWithLayers): readonly WorldLayerSpec[] {
  return scenario.worldLayers ?? [];
}

/** The spec for `builderId`, or null when this edition does not use it. */
export function layerSpec(
  layers: readonly WorldLayerSpec[],
  builderId: string,
): WorldLayerSpec | null {
  return layers.find((layer) => layer.builder === builderId) ?? null;
}

/**
 * Build a layer if this edition declares it.
 *
 * Call this exactly where the work used to happen. The order in which layers
 * are built is the order of the call sites, NOT the order of the list: some
 * layers set up state that later ones read, and re-ordering them by rewriting
 * the scenario file would be a way to break the world from a data file. The
 * list decides WHETHER a layer is built, not when.
 */
export function buildLayer<T>(
  layers: readonly WorldLayerSpec[],
  builderId: string,
  build: (spec: WorldLayerSpec) => T,
): T | null {
  const spec = layerSpec(layers, builderId);
  return spec ? build(spec) : null;
}

/** Every builder this runtime knows how to run. A scenario naming anything else
 *  is a data error, and `unknownBuilders` is what a test asserts against. */
export const KNOWN_WORLD_BUILDERS = Object.freeze([
  // The PLATEAU-derived ground and street network under the town, plus the
  // aerial-traced buildings standing on it.
  "corridor-fabric",
  // The hand-authored 1969 assets: the 上通 pilot, the 上通–大橋 corridor,
  // their cross streets, landmarks and static traffic.
  "historical-world-assets",
  // The 2025 ground and street network: the same PLATEAU terrain as above with
  // the street layer taken from the pipeline BEFORE the 1969-isations
  // (the 2025 edition is the upstream of the same pipeline).
  "modern-fabric",
  // PLATEAU LOD1 buildings, extruded from polygons and merged per route tile.
  "modern-buildings",
  // 首都高速3号渋谷線 and its ramps, split into what the 1969 tram can pass and
  // what it cannot (干渉の policy, 作業のノート（公開していない）).
  "modern-elevated",
  // 実写テクスチャつきのLOD2。運転席から視野を占める数棟だけで、対象は
  // `REF-WRD-LANDMARK-LOD2-SELECTION` が宣言する。
  "modern-landmarks",
  // PLATEAU tran LOD3.0 の実測路面（渋谷区の都市再生緊急整備地域）。単独では
  // 組み立てない——`modern-fabric` がこれの宣言を見て、覆う所のOSMの帯と
  // 置き換える。
  "modern-road-lod3",
  // LOD3 の無い目黒区・世田谷区の玉川通り。PLATEAU の道路の区域から作った路面で、
  // LOD3 と同じく `modern-fabric` が読んでOSMの帯と置き換える。
  "road-area-2025",
]);

export function unknownBuilders(layers: readonly WorldLayerSpec[]): string[] {
  return layers.map((layer) => layer.builder).filter((builder) => !KNOWN_WORLD_BUILDERS.includes(builder));
}
