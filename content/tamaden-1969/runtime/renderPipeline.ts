// 描画の器：レンダラ（WebGPURenderer と backend の選び方）、太陽と影、空と環境光、後処理。場面の中身（街路・建物・車両）は TrainSimulator.tsx が組み、ここは
// それを描く側だけを持つ。描画ループは毎 frame ここの関数を呼ぶ。
import * as THREE from "three";
import { GPU_ANSWER_LIMIT_S, answered } from "./answerLimit.ts";
import type { NodePostProcessing } from "./nodePostProcessing.ts";
import { SHADOW_CAST_HELD } from "./modernSightAids.ts";
import { SHADOW_RECEIVER_ONLY } from "./shadowReceiverOnly.ts";
import { SINGLE_SUN_DISTANCE_M, SunCascades } from "./sunCascades.ts";
import { japanStandardTimeToUtcMs, sunDirectionInScene } from "./sunPosition.ts";
import { TAMADEN_LOCAL_ORIGIN } from "./geospatialTransform.ts";
import historicalScenario from "../data/scenarios/tamaden-1969.json" with { type: "json" };
import { SHADOW_MAP_SIZES, deviceKindStore, pixelRatioFor } from "./deviceBudget.ts";
import { compactVertices, installPaddedUpload } from "./compactVertices.ts";
import { installPipelineKey } from "./pipelineKey.ts";
import { installArrayRelease, installFirstDraw, releaseIfDrawnOnly, positionGradeOf } from "./gpuOnlyGeometry.ts";
import { installDepthOnlyTargets } from "./depthOnlyTargets.ts";
import { installShaderModuleRelease } from "./shaderModuleRelease.ts";
import { installStableShaderNames } from "./shaderNames.ts";
import { installAsyncLink, type AsyncLink } from "./webglAsyncLink";
import { currentColorLook, currentLook, srgbToLinear } from "./colorLook.ts";

/**
 * 太陽の向き。1969年版のシナリオの日付と時刻（representedTime）の、作品の原点（渋谷）での太陽を
 * 計算する。2つの版は同じ場面を使い回すので、2025年版も同じ太陽で描く（同じ構図で見比べられる）。
 * 2026-12-23 までは手で置いた (-55, 80, 35)（方位 237.5°・高さ 51°）で、5月の渋谷のどの時刻にも
 * 合わなかった。時刻は13時20分：方位がその向きと同じになり、影の落ちる向きが前の絵と変わらない
 * （高さは 61° で、影は前より約3割短い）。
 */
export const SUN_DIRECTION = new THREE.Vector3(...sunDirectionInScene(
  japanStandardTimeToUtcMs(historicalScenario.representedTime.date, historicalScenario.representedTime.localTime),
  TAMADEN_LOCAL_ORIGIN.latitudeDeg,
  TAMADEN_LOCAL_ORIGIN.longitudeDeg,
));
/** 太陽は原点から見てこの向きに置く。影の段は sunCascades.ts がカメラについて動かす。 */
const SUN_OFFSET = SUN_DIRECTION.clone().multiplyScalar(SINGLE_SUN_DISTANCE_M);
/**
 * 描く画素比。GPU の負荷に合わせて自動で下げる倍率は外した（2026-11-10、作者）。倍率を替えると
 * 画面の大きさの描画先（iPad の大きさで約 250 MB）を全部作り直し、重い所ほど下がるので、
 * メモリの山と、描画先を指したまま壊れる材質（11-07 の真っ黒）のきっかけになっていた。
 */
export const renderPixelRatio = (cssWidth = window.innerWidth, cssHeight = window.innerHeight) =>
  // 動画の書き出し（scripts/film-capture.mjs）は、読み込む前にこの値を入れて、端末の上限を超えた細かさで描く。
  (globalThis as { __tamadenFilmPixelRatio?: number }).__tamadenFilmPixelRatio
    ?? pixelRatioFor(deviceKindStore.get().kind, devicePixelRatio, cssWidth, cssHeight);

// 太陽・空・映り込みは一緒に動かす（principles.md「光と材質」）。空の sunPosition、太陽の光、
// 空を焼いた環境光は、どれも上の SUN_DIRECTION の1つから作る。

// World lighting is IBL-led: the sky bake supplies nearly all of the indirect
// light, and the two analytic fills are residual.
//
// They used to be the other way round. B10 met a blowout on the 玉電ビル
// trainshed by cutting `WORLD_ENVIRONMENT_INTENSITY` from 0.85 to 0.12 and
// making up the loss with an untextured warm AmbientLight. That trades a
// directional, sky-coloured indirect term for a flat one, so shadow sides lost
// the blue skylight that separates them from lit sides, and every surface
// picked up the same grey — which is most of why the world read as flat and
// desaturated. The blowout is an occlusion problem (an enclosed roof still
// receives the full hemisphere average), so it is answered by GTAO, which is
// now actually switched on (see the render-quality block), and by the AgX
// highlight rolloff, not by starving the whole scene of skylight.
//
// 2026-12-23：空からの光を2倍にする試し（環境光 0.8、半球光 0.16、露出 0.40）を、同じ日に戻した。
// 影は日なたの約 1/14 から約 1/5.5 になったが、影の中は空の色だけで照らされるので、空の青い
// 2025年版で影とビルの日陰の壁が明るい青になり、画がのっぺりした（作者が iPad で見て「行き過ぎ」）。
// 高架の下の日陰の車道で、輝度は試す前（2026-12-14）の約10倍だった。
const WORLD_HEMISPHERE_INTENSITY = 0.08;
const WORLD_AMBIENT_INTENSITY = 0.03;
// WORLD_ENVIRONMENT_INTENSITY（0.4）は sceneShared.ts。車体の磨いた金属の映り込みと共有する。
// Exposure is where overall level is set, now that the light rig is no longer
// being used as a brightness dial.
const WORLD_TONE_EXPOSURE = 0.44;
// The pre-IBL values. Inspection mode (Canonical View capture for the
// hash-locked photo-criteria evidence, see deha200-photo-criteria.test.mjs)
// keeps these and drops the environment map entirely, so a re-capture lands
// on exactly the lighting review boards were approved under rather than a
// new "studio" look nobody has signed off on.
const STUDIO_HEMISPHERE_INTENSITY = 1.45;
const STUDIO_AMBIENT_INTENSITY = 0.28;
export const STUDIO_BACKGROUND_COLOR = new THREE.Color(0xc9ceca);
// Tone mapping is a renderer-level setting, so it is shared between world and
// inspection rendering and has to be swapped with the rest of the studio
// lighting. The world moved to AgX; inspection stays on the ACES curve and
// exposure the Canonical View boards were approved under, so a re-capture
// still lands on the signed-off look rather than on a new one.
const STUDIO_TONE_MAPPING = THREE.ACESFilmicToneMapping;
const STUDIO_TONE_EXPOSURE = 1.08;

/**
 * レンダラの選び方。どの端末も WebGPURenderer で描き、差し込みは TSL の1本
 * （nodeMaterialHooks.ts・nodeSkyFog.ts・nodePostProcessing.ts）。WebGPU が使える端末は
 * WebGPU で、使えない端末は同じレンダラの WebGL2 経路で描く。選ぶのは端末で、URL では選ばない。
 *
 * WebGL2 経路は初めて描く材質ごとにシェーダを同期でリンクするので、GPU のシェーダキャッシュが
 * 空の初回は大きく止まる（Mac で起動時に13〜24秒、走行中に最大1.9秒）。リンクを待たずに進める
 * （webglAsyncLink.ts）と、初回でも起動13秒・走行中の最大0.2秒、2回目は WebGPU と同じ約9秒
 * （2026-10-31、作業ノート `history/2026-10-31_WEBGL2_FALLBACK_MEASURE.md`）。
 * 旧来の WebGLRenderer と、onBeforeCompile の GLSL の差し込みは同じ日に消した。WebGPURenderer を
 * 起こせない端末（WebGL2 も無い）は、旧来の WebGLRenderer でも描けない（three は WebGL2 が要る）。
 */
let webgpuSupport: Promise<boolean> | null = null;
function detectWebGPU(): Promise<boolean> {
  webgpuSupport ??= (async () => {
    const gpu = (navigator as Navigator & { gpu?: { requestAdapter(options?: object): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    try {
      return (await gpu.requestAdapter({ powerPreference: "high-performance" })) != null;
    } catch {
      return false;
    }
  })();
  return webgpuSupport;
}

/**
 * 形を捨てたら、three が描くために持っている物も一緒に捨てる。three（r185）の不具合を3つ埋める。
 *
 * - 頂点の GPU の buffer：Geometries は、形が初めて描かれたときの描き物が使う頂点だけを覚え、
 *   形の dispose ではそれだけを消す。影マップの材質は位置しか読まないので、影から先に描かれた
 *   形は、捨てても法線などの buffer が残る。three が持っていない頂点を消そうとしても何もしない
 *   （Attributes.delete は持っている物だけを消す）。別の形と共有する頂点を消しても、three は次に
 *   描くときに作り直す（three 自身の dispose と同じ扱い）。
 * - 描き物（RenderObject）：形の dispose では、描き物は頂点の記録を消すだけで、自分を捨てない。
 *   描き物は材質の dispose の聞き手に残るので、共有の材質が生きている限り、捨てた形の頂点の配列と
 *   binding を握り続ける。形を捨てたら描き物も捨てる。同じ物を次に描くときは three が作り直す。
 *
 * - テクスチャから束ね（BindGroup）への覚え：Bindings は、テクスチャを使う束ねを、テクスチャの
 *   側の集合（Textures の `bindGroups`）に足すが、束ねを捨てても集合から外さない。外すのは
 *   テクスチャ自身を捨てたときだけ。環境マップのようにずっと生きるテクスチャの集合に、走って
 *   入れ替えたタイルの束ねが全部たまり、束ねが描き物の uniform・sampler の node ごと残る。束ねを
 *   捨てたら、その束ねが使っていたテクスチャの集合からも外す。
 *
 * 俯瞰に入るたびに組み直す街路のタイルで、視点と車体検査の1往復ごとに GPU の buffer が約 9 MB、
 * GC のあとの JS のヒープが約 30 MB 増えていた（2026-11-04、どちらも捨てた形の頂点）。
 * 渋谷↔三軒茶屋を区間ごとに warp する1往復ごとに、GC のあとのヒープが約 3〜4 MB 増えていた
 * （2026-12-03、残っていたのは `scene.environment` の集合に残った束ね）。
 */
function releaseRenderStateOnGeometryDispose(renderer: unknown) {
  const internals = renderer as {
    _attributes?: { delete(attribute: unknown): unknown };
    _objects?: { createRenderObject(...args: unknown[]): RenderObjectLike };
    _bindings?: { _destroyBindings(groups: BindGroupLike[]): void; has(group: BindGroupLike): boolean };
    _textures?: { has(texture: unknown): boolean; get(texture: unknown): { bindGroups?: Set<BindGroupLike> } };
  };
  const bindings = internals._bindings;
  const textures = internals._textures;
  // three を上げて中の名前が変わったら、埋めずに起動する（たまるだけで、描けなくはならない）。
  if (typeof bindings?._destroyBindings === "function" && typeof bindings.has === "function" && typeof textures?.has === "function") {
    const destroy = bindings._destroyBindings.bind(bindings);
    bindings._destroyBindings = (groups: BindGroupLike[]) => {
      // 捨てると binding はテクスチャへの参照を放す（release）。先に控えておく。
      const used = groups.map((group) => group.bindings.flatMap((binding) => (binding.isSampledTexture && binding.texture ? [binding.texture] : [])));
      destroy(groups);
      groups.forEach((group, i) => {
        if (bindings.has(group)) return; // まだほかの描き物が使っている
        for (const texture of used[i]) {
          if (textures.has(texture)) textures.get(texture).bindGroups?.delete(group);
        }
      });
    };
  }
  const attributes = internals._attributes;
  if (attributes) {
    const dispose = THREE.BufferGeometry.prototype.dispose;
    THREE.BufferGeometry.prototype.dispose = function (this: THREE.BufferGeometry) {
      dispose.call(this);
      for (const attribute of Object.values(this.attributes)) attributes.delete(attribute);
      if (this.index) attributes.delete(this.index);
    };
  }
  const objects = internals._objects;
  if (objects) {
    const create = objects.createRenderObject.bind(objects);
    objects.createRenderObject = (...args: unknown[]) => {
      const renderObject = create(...args);
      const geometry = renderObject.geometry;
      const onGeometryDispose = () => renderObject.dispose();
      geometry.addEventListener("dispose", onGeometryDispose);
      // 材質の dispose など、ほかの道で捨てられたときは聞き手を外す（形が描き物を握らないように）。
      const onDispose = renderObject.onDispose;
      renderObject.onDispose = () => {
        geometry.removeEventListener("dispose", onGeometryDispose);
        onDispose?.();
      };
      return renderObject;
    };
  }
}

type RenderObjectLike = { geometry: THREE.BufferGeometry; dispose(): void; onDispose: (() => void) | null };
type BindGroupLike = { bindings: { isSampledTexture?: boolean; texture?: unknown }[] };

/**
 * レンダラを起こす。backend は端末で決まる（上の注記）。WebGL2 経路のときは、リンクを
 * 待たない描き方（webglAsyncLink.ts）も一緒に返す。`arm` は空と環境光を焼いてから呼ぶ。
 */
export async function createNodeRenderer(canvas: HTMLCanvasElement) {
  // MSAA は後処理の場面のパスに頼む（nodePostProcessing.ts）。画面そのものには要らない。画面へ描くのは後処理の板1枚なので、
  // 奥行きも要らない（画面の大きさの深度が1枚減る）。
  const [{ WebGPURenderer }, hooks, { installSharedInstancing }, { coarsenPositions, installCoarsePositions }] = await Promise.all([
    import("three/webgpu"),
    import("./nodeMaterialHooks.ts"),
    import("./sharedInstancing.ts"),
    import("./coarsePositions.ts"),
  ]);
  applyCutout = hooks.applyCutoutNodes;
  applyVertexShade = hooks.applyVertexShadeNodes;
  applyVelvet = hooks.applyVelvetNodes;
  applyFloorGloss = hooks.applyFloorGlossNodes;
  applyLampShade = hooks.applyLampShadeNodes;
  applyWindowLight = hooks.applyWindowLightNodes;
  // WebGPU のアダプタが無い端末は WebGL2 経路（上の注記）。アダプタはあってもデバイスが
  // 作れないときは、three が自分で WebGL2 経路へ落とす。
  const nodeRenderer = new WebGPURenderer({ canvas, antialias: false, depth: false, forceWebGL: !(await answered(detectWebGPU(), "GPU の用意", GPU_ANSWER_LIMIT_S)), powerPreference: "high-performance" });
  await answered(nodeRenderer.init(), "GPU の用意", GPU_ANSWER_LIMIT_S);
  releaseRenderStateOnGeometryDispose(nodeRenderer);
  installArrayRelease(nodeRenderer);
  installPaddedUpload(nodeRenderer);
  installDepthOnlyTargets(nodeRenderer);
  installPipelineKey(nodeRenderer);
  installSharedInstancing(nodeRenderer);
  installCoarsePositions();
  installStableShaderNames(nodeRenderer);
  installShaderModuleRelease(nodeRenderer);
  installFirstDraw(nodeRenderer, (mesh) => {
    compactVertices(mesh.geometry);
    const grade = positionGradeOf(mesh);
    if (grade) coarsenPositions(mesh.geometry, grade);
    releaseIfDrawnOnly(mesh);
  });
  const isWebGPUBackend = (nodeRenderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  const link: AsyncLink | null = isWebGPUBackend ? null : installAsyncLink(nodeRenderer);
  // 型は WebGLRenderer のものを借りている（描画ループ・画質切替が触る持ち物は同じ名前）。
  const renderer = nodeRenderer as unknown as THREE.WebGLRenderer;
  (window as Window & { __tamadenRendererBackend?: string }).__tamadenRendererBackend = isWebGPUBackend ? "webgpu" : "webgl2";
  renderer.setPixelRatio(renderPixelRatio());
  renderer.shadowMap.enabled = true;
  // PCF（縁を柔らかくする版）。前は VSM だったが、VSM は1画素に深度・色・ぼかし2枚の16バイトを
  // 使い、影マップ3段で約 384 MB を占めた。PCF は深度と色の8バイトで、細かさを落とさずに半分になる。
  // VSM の光の漏れ（影の中が薄く明るくなる）も無くなる（2026-11-04、作者が選んだ）。
  // 2026-12-23：縁を広くぼかす版（PCFShadowMap、5点を円盤に散らして拾う。幅は sun.shadow.radius）
  // に替えた。前の PCFSoftShadowMap は幅を変えられない。寄ると縁がざらつくが、作者が軽さを
  // 取って選んだ。
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 影は1frameに1回だけ描く。自動更新のままだと、GTAOが法線と
  // 深度を取るためにシーンを描き直すたびに影マップ（high品質で4096²、
  // 約630 draw call）も描き直され、毎frame2回描いていた。更新は描画ループで
  // `needsUpdate` を立て、最初の `render` で一度だけ消費させる。
  renderer.shadowMap.autoUpdate = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // AgX rather than ACES: ACES desaturates hard as it approaches white, which
  // on a hazy sky plus the green/cream livery is exactly the "washed out"
  // reading. AgX rolls highlights off without pulling the colour out of them,
  // so the paint keeps its hue at the top of the range. Inspection mode swaps
  // back to ACES per STUDIO_TONE_MAPPING.
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = WORLD_TONE_EXPOSURE;
  return { renderer, hooks, link };
}

/**
 * 1969年の霞んだ空。見える空（SkyMesh）、環境光（PMREM で焼いた IBL）、霧が引く空の写し
 * （cube）を、同じ1つの空から作る。車体の映り込みと遠くが溶けていく色が、見えている空と同じ
 * になる（RND-003）。
 *
 * 値の理由（2026-10-31 まで Sky.js の GLSL 版に付いていた注記の要約）：
 * - rayleigh を下げ turbidity と mie を上げる：rayleigh は青に強く寄る（青は赤の5.2倍）ので、
 *   下げるだけでは空が暗くなる。mie は寄りが平ら（2.2倍）なので、上げると明るさを保ったまま
 *   青が薄まり、緑とクリームの塗装に青が乗らない。mieDirectionalG を下げて、太陽の周りだけが
 *   光る輪にしない。
 * - 雲：Sky.js の雲は空より2桁暗いので、cloudBrightness で空の明るさへ戻す（雲を増やすと
 *   天頂が夜になっていた）。cloudScale は、大橋・上通の開けた眺めで雲が塊に分かれる大きさ。
 * - 脱色 0.45：mie が8:1で勝っても、mie 自身の2.2:1の青が残り、どの値でも消えない。空の
 *   中で脱色するので、見える空・IBL・霧の3つが同じ所から受け取る。俯瞰で屋根に一番出る。
 */
export async function createNodeAtmosphere(renderer: THREE.WebGLRenderer, sunDirection: THREE.Vector3, hooks: typeof import("./nodeMaterialHooks.ts")) {
  const [{ SkyMesh }, { PMREMGenerator, CubeRenderTarget }] = await Promise.all([
    import("./nodeSkyMesh.js"),
    import("three/webgpu"),
  ]);
  const sky = new SkyMesh();
  sky.scale.setScalar(4500);
  // 雲の明るさの補正（cloudBrightness）は、写した SkyMesh（nodeSkyMesh.js）に足してある。
  sky.cloudCoverage.value = 0.55;
  sky.cloudDensity.value = 0.5;
  sky.cloudElevation.value = 0.42;
  sky.cloudScale.value = 0.0012;
  sky.cloudBrightness.value = 55;
  sky.showSunDisc.value = 0;
  sky.sunPosition.value.copy(sunDirection);
  const desaturation = hooks.desaturateSky(sky.material as THREE.Material, SKY_BY_EDITION["1969"].desaturation);
  // 環境光の下半分は地面の照り返し（groundBounceSky）。焼く間だけ効かせる。
  const groundBounce = hooks.groundBounceSky(sky.material as THREE.Material);
  // ルックの空（アニメ青空）。環境光は焼く間 0 にして今の空から焼き、見える空と霧の空の写しにだけ掛ける。
  const lookZenith = new THREE.Vector3();
  const lookHorizon = new THREE.Vector3();
  const { amount: lookSkyAmount, brightness: lookSkyBrightness } = hooks.lookSky(sky.material as THREE.Material, lookZenith, lookHorizon);
  const applyLookSky = () => {
    const painted = currentLook().sky;
    lookSkyAmount.value = painted ? 1 : 0;
    if (painted) {
      lookSkyBrightness.value = 1;
      lookZenith.set(...painted.zenith.map(srgbToLinear) as [number, number, number]).multiplyScalar(painted.zenithBrightness);
      lookHorizon.set(...painted.horizon.map(srgbToLinear) as [number, number, number]).multiplyScalar(painted.horizonBrightness);
    }
  };
  const bakeScene = new THREE.Scene();
  const applyPreset = (edition: SkyEdition) => {
    const preset = SKY_BY_EDITION[edition];
    sky.turbidity.value = preset.turbidity;
    sky.rayleigh.value = preset.rayleigh;
    sky.mieCoefficient.value = preset.mieCoefficient;
    sky.mieDirectionalG.value = preset.mieDirectionalG;
    desaturation.value = preset.desaturation;
  };
  // 焼く間だけ空を原点に置く。走っている間の空はカメラの位置にある（frameLoop.ts）が、
  // 焼くカメラは原点にある。
  const bakeWith = (draw: () => void) => {
    const parent = sky.parent;
    const position = sky.position.clone();
    sky.position.set(0, 0, 0);
    bakeScene.add(sky);
    draw();
    bakeScene.remove(sky);
    sky.position.copy(position);
    parent?.add(sky);
    sky.updateMatrixWorld();
  };
  // 環境光（日陰を照らす分）は、どちらの年代も1969年の空から1度だけ焼く。2025年の青い
  // 空から焼くと、日陰が青く明るくなって影が浅くなった（俯瞰600 mのコントラストが
  // 0.165 → 0.145）。写真の日陰の壁は中立か暖かい灰（groundBounceSky の注記）。
  applyPreset("1969");
  const pmremGenerator = new PMREMGenerator(renderer as never);
  // 焼くのは空の箱だけで、奥行きは使わない。three は付けて作り、環境光と一緒にずっと残る（3 MB）。
  const allocatePmrem = (pmremGenerator as unknown as { _allocateTarget(depth: boolean): unknown })._allocateTarget.bind(pmremGenerator);
  (pmremGenerator as unknown as { _allocateTarget(depth: boolean): unknown })._allocateTarget = () => allocatePmrem(false);
  let renderTarget: { texture: THREE.Texture } | null = null;
  bakeWith(() => {
    groundBounce.value = 1;
    lookSkyAmount.value = 0;
    renderTarget = pmremGenerator.fromScene(bakeScene as never, 0.04) as unknown as { texture: THREE.Texture };
    groundBounce.value = 0;
  });
  let bakedLook = currentColorLook();
  applyLookSky();
  // WebGPU は焼き込みの命令を後で送ることがある。その場で捨てると、送る前の命令が
  // 捨てたバッファを指して GPU の検証エラーになる。1 frame 待ってから捨てる。
  requestAnimationFrame(() => requestAnimationFrame(() => pmremGenerator.dispose()));
  // 霧が引く空は見える空と同じ色にする（地平で空と霧の継ぎ目が出ないように）ので、年代を
  // 替えたら描き直す。同じ render target へ描くので texture は替わらず、シェーダも組み直さない。
  // TSL は cube をそのまま引けるので、equirect へ描き直さない。
  const cubeTarget = new CubeRenderTarget(128, { type: THREE.HalfFloatType });
  const cubeCamera = new THREE.CubeCamera(1, 6000, cubeTarget as unknown as THREE.WebGLCubeRenderTarget);
  bakeWith(() => cubeCamera.update(renderer, bakeScene));
  (sky.material as THREE.Material & { fog: boolean }).fog = false;
  let current: SkyEdition = "1969";
  return {
    sky: sky as unknown as THREE.Mesh,
    environmentTexture: renderTarget!.texture,
    skyEquirect: cubeTarget.texture as THREE.Texture,
    /**
     * ルックが替わっていたら、見える空と霧の空の写しを描き直す（環境光は替えない）。描画ループが
     * 毎 frame 呼ぶ。購読にすると、読み込みをやり直して捨てた場面のレンダラでも描き直して落ちた。
     */
    syncLook() {
      const look = currentColorLook();
      if (look === bakedLook) return;
      bakedLook = look;
      applyLookSky();
      bakeWith(() => cubeCamera.update(renderer, bakeScene));
    },
    /** 見える空と霧の空を年代に合わせる。環境光は替えない。 */
    setEdition(edition: SkyEdition) {
      if (edition === current) return;
      current = edition;
      applyPreset(edition);
      bakeWith(() => cubeCamera.update(renderer, bakeScene));
    },
  };
}

type SkyEdition = "1969" | "2025";

/**
 * 年代ごとの空。1969年はスモッグの霞（下の値の理由は createNodeAtmosphere の注記）。
 * 2025年は晴れた秋の空（2026-11-08 作者「現代版が灰色っぽい」）。11/7 16時ごろの道玄坂下・
 * 渋谷駅前の写真では、空は青く（上の帯で (135,151,156)〜(165,185,201)）、画面の上の帯の
 * 彩度は 0.25〜0.34。1969年の空のままの2025年版は 0.13 だった。三の Sky の既定に近い
 * 澄んだ値（rayleigh 1・turbidity 低め）にし、脱色もほぼ外す。替わるのは見える空と霧の空
 * だけで、環境光は1969年の空から焼いた物のまま（createNodeAtmosphere）。
 */
const SKY_BY_EDITION: Record<SkyEdition, { turbidity: number; rayleigh: number; mieCoefficient: number; mieDirectionalG: number; desaturation: number }> = {
  "1969": { turbidity: 9, rayleigh: 0.25, mieCoefficient: 0.008, mieDirectionalG: 0.45, desaturation: 0.45 },
  "2025": { turbidity: 3, rayleigh: 1, mieCoefficient: 0.005, mieDirectionalG: 0.7, desaturation: 0.1 },
};

/** 空の光（Hemisphere/Ambient）と太陽。太陽の影の設定もここで決める。 */
export function createSceneLights(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  // Intensities are the "world" (IBL-supplemented) values; the animation
  // loop restores STUDIO_* values and drops the environment map while
  // inspectionModeRef is active, see createScene's return + the render loop.
  // Color is shared with inspection-mode studio lighting (only .intensity is
  // swapped per-frame, see below) — left at its original value so a
  // Canonical View re-capture still matches the pre-IBL approved look.
  const hemisphereLight = new THREE.HemisphereLight(0xe9f3ff, 0x493e32, WORLD_HEMISPHERE_INTENSITY);
  const ambientLight = new THREE.AmbientLight(0xfff3df, WORLD_AMBIENT_INTENSITY);
  scene.add(hemisphereLight, ambientLight);
  // Raised with the sky bake so the two stay in a daylight ratio. At 4.2
  // against a restored IBL the sun was the weaker of the two and shadow
  // sides sat almost as bright as lit ones, which reads as flat no matter
  // what the exposure is set to.
  const sun = new THREE.DirectionalLight(0xffe8c5, 7.5);
  sun.position.copy(SUN_OFFSET);
  sun.castShadow = true;
  sun.shadow.camera.left = -75;
  sun.shadow.camera.right = 75;
  sun.shadow.camera.top = 75;
  sun.shadow.camera.bottom = -75;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 230;
  // normalBias is about one shadow texel (150 m / 2048). At 0.025, under half
  // a texel, every broad surface the sun grazes — footways, retaining-wall
  // tops, roofs, tree crowns — printed shadow acne as contour-like rings and a
  // wood grain (2026-10-29: they vanished with castShadow off).
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.07;
  // 影の縁をぼかす幅 [影マップの画素]。手前の段で約 0.1 m。
  sun.shadow.radius = 3;
  // 影の段は太陽の影の設定（bias・レイヤ）を写して作る。写すのは最初に描くときなので、
  // それまでに sun.shadow へ入れた設定は段にも効く。
  const sunCascades = new SunCascades(sun, camera, SHADOW_MAP_SIZES[deviceKindStore.get().kind]);
  // 影マップは最初に描くときに作るので、読み込みの間に段を替えても、固まった段の大きさになる。
  deviceKindStore.whenLocked((kind) => sunCascades.setMapSizes(SHADOW_MAP_SIZES[kind]));
  // 型は three と three/webgpu で別に宣言されているが、実体は同じ Node。
  sun.shadow.shadowNode = sunCascades as never;
  scene.add(sun, sun.target);
  return { hemisphereLight, ambientLight, sun, sunCascades };
}

/**
 * 後処理は TSL の RenderPipeline（nodePostProcessing.ts）：場面のパス（MSAA 4倍）→ GTAO →
 * bloom → 出力。描画ループが触る持ち物は、同じ名前で持たせてある。
 */
export async function createPostProcessing(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): Promise<NodePostProcessing> {
  const { createNodePostProcessing } = await import("./nodePostProcessing.ts");
  return createNodePostProcessing(renderer as never, scene, camera);
}

/**
 * 点検（inspection）では、承認したときの光（STUDIO_*）へ戻す。空・環境マップ・背景は
 * 場面の側で替える。ここは光の強さとトーンマップ、後処理の強さ。
 */
export function applyLightingMode(
  { renderer, hemisphereLight, ambientLight, bloomPass, gtaoPass }: Pick<NodePostProcessing, "bloomPass" | "gtaoPass"> & { renderer: THREE.WebGLRenderer; hemisphereLight: THREE.HemisphereLight; ambientLight: THREE.AmbientLight },
  inspecting: boolean,
) {
  hemisphereLight.intensity = inspecting ? STUDIO_HEMISPHERE_INTENSITY : WORLD_HEMISPHERE_INTENSITY;
  ambientLight.intensity = inspecting ? STUDIO_AMBIENT_INTENSITY : WORLD_AMBIENT_INTENSITY;
  // 替わったときだけ書く。RenderPipeline は場面を描く間トーンマップを切るので、場面の材質の
  // シェーダは作り直されない。替わると組み直すのは、後処理の最後の1枚（出力）だけ。
  const nextToneMapping = inspecting ? STUDIO_TONE_MAPPING : THREE.AgXToneMapping;
  if (renderer.toneMapping !== nextToneMapping) renderer.toneMapping = nextToneMapping;
  renderer.toneMappingExposure = inspecting ? STUDIO_TONE_EXPOSURE : WORLD_TONE_EXPOSURE;
  bloomPass.strength = inspecting ? 0.015 : 0.085;
  gtaoPass.blendIntensity = inspecting ? 0.95 : 0.72;
}

/** 字や透かしの外を `alphaTest` の代わりに印で抜く（nodeMaterialHooks.ts の applyCutoutNodes）。レンダラを起こすときに入る。 */
let applyCutout: ((material: THREE.Material & { map: THREE.Texture | null }) => unknown) | null = null;
let applyVertexShade: ((material: THREE.Material) => unknown) | null = null;

/**
 * `userData.vertexShade` を立てた材質に、頂点の色を自分で光る色にも掛ける差し込みを当てる
 * （nodeMaterialHooks.ts の applyVertexShadeNodes）。1つの材質に1回だけ。レンダラを起こす前は何もしない。
 */
export function shadeEmissiveByVertexColour(material: THREE.Material) {
  if (!applyVertexShade || material.userData.vertexShade !== true) return;
  material.userData.vertexShade = "applied";
  applyVertexShade(material);
}

let applyVelvet: ((material: THREE.Material, spec: never) => unknown) | null = null;
let applyFloorGloss: ((material: THREE.Material, spec: never) => unknown) | null = null;
let applyLampShade: ((material: THREE.Material, spec: never) => unknown) | null = null;
let applyWindowLight: ((material: THREE.Material, spec: never) => unknown) | null = null;

/**
 * `userData.interiorSkin`（{ velvet }・{ floorGloss }・{ lampShade }）を立てた車内の材質に、見る向きで変わる明るさの差し込みを当てる
 * （nodeMaterialHooks.ts の applyVelvetNodes・applyFloorGlossNodes）。1つの材質に1回だけ。レンダラを起こす前は何もしない。
 */
export function applyInteriorSkin(material: THREE.Material) {
  const skin = material.userData.interiorSkin as { velvet?: never; floorGloss?: never; lampShade?: never; windowLight?: never; applied?: boolean } | undefined;
  if (!skin || skin.applied || !applyVelvet || !applyFloorGloss) return;
  skin.applied = true;
  if (skin.velvet) applyVelvet(material, skin.velvet);
  if (skin.floorGloss) applyFloorGloss(material, skin.floorGloss);
  if (skin.lampShade && applyLampShade) applyLampShade(material, skin.lampShade);
  // 窓からの外の光は、ほかの差し込みのあとに足す（蛍光灯の陰影や毛足の照りを掛けた色の上に載せる）。
  if (skin.windowLight && applyWindowLight) applyWindowLight(material, { ...(skin.windowLight as object), sunDirection: SUN_DIRECTION.toArray() } as never);
}

/**
 * 影を落とす物の決まりはこれ1つ：影を受ける物は影も落とす。
 * 旧来の WebGLRenderer の VSM は、影を受ける面も影マップへ描いていた（WebGLShadowMap.renderObject）。
 * 街に castShadow を立てていなくても建物の影が落ちたのはこのためで、これまでの画はこの上に決めてきた。
 * 今の PCF の影マップは castShadow の物だけを描くので、影を受ける物に影を落とさせて同じ画にする。
 * 届いたタイルにも効くよう、描画ループが0.5秒ごとに呼ぶ（最初は1枚目を描く前）。
 * 膜にしている棟は例外で、膜のあいだは影を落とさない。下に影の落ちる面が見えない地面なども落とさない（shadowReceiverOnly.ts）。
 *
 * 影を落とす物は `alphaTest` を使わない。three は影の材質を1つ使い回して物ごとに `alphaTest` を
 * 写すので、1つでも混じると、影を描く物のすべてが毎 frame 材質の鍵を組み直す（applyCutoutNodes）。
 * 部品の側は `alphaTest` で書いてよく、ここで印に替える。
 */
export function syncShadowCasters(scene: THREE.Scene) {
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    // 膜にした棟は、膜のあいだ影を落とさない（modernSightAids.ts の SHADOW_CAST_HELD）。
    if (mesh.receiveShadow && !mesh.castShadow && !mesh.userData[SHADOW_CAST_HELD] && !mesh.userData[SHADOW_RECEIVER_ONLY]) mesh.castShadow = true;
    if (!mesh.castShadow || !applyCutout) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (material.alphaTest > 0 && (material as THREE.MeshStandardMaterial).map) applyCutout(material as THREE.MeshStandardMaterial);
    }
  });
}
