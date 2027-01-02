// GPU の描き方（パイプライン）を見分ける鍵を、描き方に焼き込む物にそろえる。
//
// three（r185）の鍵には、足りない物と、余る物がある。
// - 足りない：奥行きのずらし（polygonOffset）、頂点の数の持ち方（8・16・32 bit）、透けを覆いで描くか（alphaToCoverage）、2枚め
//   からの描き先。ほかが同じ2つの材質があると、先に描いた方の描き方が両方に効く。どちらが先かは描く順で決まるので、描く順を
//   変えただけで、広告板の後ろの骨が前へ透けたり、道の白線が沈んだりした。8 bit の向きを 16 bit 用の描き方で読んで、コマごと
//   描けなくなったこともある（2027-01-02、coarsePositions.ts を入れたとき）。
// - 余る：シェーダが読まない頂点の値（影に使わない色や uv など）と、頂点を番号（index）で引くか。描き方には入らないのに、違えば
//   別に組んでいた。2025年版から1969年版へ替えて3か所を見たあとに残る 340 のうち、104 がこれだけの違いだった（2027-01-02）。
//
// そこで、three の鍵の形（geometry）の所だけを、three が GPU へ渡す頂点の並び（シェーダが読む物だけ）に置き換え、足りない物を足す。
// 取り違えると違う描き方で描いてしまうので、ほかは three の鍵のまま残す。three が本当に組む中身との突き合わせは、tests の
// pipeline-key.test.mjs。three を上げたら、ここも見る。
import * as THREE from "three";

type Context = { textures: THREE.Texture[] | null; mrt?: { getBlendMode(name: string): object } | null };
type RenderObject = {
  object: THREE.Object3D;
  material: THREE.Material;
  geometry: THREE.BufferGeometry;
  context: Context;
  clippingContextCacheKey: unknown;
  getGeometryCacheKey(): string;
  getAttributes(): unknown[];
  getBindings(): object[];
};
type Backend = {
  isWebGPUBackend?: boolean;
  getRenderCacheKey(renderObject: Pick<RenderObject, "object" | "material" | "context" | "clippingContextCacheKey" | "getGeometryCacheKey">): string;
  needsRenderUpdate(renderObject: RenderObject): boolean;
  get(bindGroup: object): { layoutKey?: unknown };
  attributeUtils: { createShaderVertexBuffers(renderObject: RenderObject): object[] };
  utils: { getTextureFormatGPU(texture: THREE.Texture): string };
};

/**
 * 透けの印（transparent）は、色を混ぜる材質でだけ描き方に焼き込まれる。混ぜない材質と、色の描き先の無い影（depthOnlyTargets.ts）では、
 * 描く順にしか効かないので、鍵を出すときだけ印の無い物として読ませる。影の材質では、印が undefined のこともある。
 */
const asBaked = (material: THREE.Material, { textures }: Context): THREE.Material =>
  (material.transparent !== false && (material.blending === THREE.NoBlending || textures?.length === 0) ? Object.create(material, { transparent: { value: false } }) : material);

/** 番号表が 16 bit か 32 bit かを焼き込むのは、線をつなげて描く物（Line）だけ。 */
function stripIndexOf({ object, geometry }: RenderObject) {
  const line = object as THREE.Line & { isLineSegments?: boolean };
  return line.isLine && !line.isLineSegments && geometry.index ? geometry.index.array.constructor.name : "";
}

type Counted = { usedTimes: number };
type Pipeline = Counted & { cacheKey: string };
type Program = Counted & { stage: string; code: string };
type Pipelines = {
  caches: Map<string, Pipeline>;
  programs: Record<string, Map<string, Program>>;
  _releasePipeline(pipeline: Pipeline): void;
  _releaseProgram(program: Program): void;
};

/** 誰も使わなくなった描き方を、捨てずに待つ時間 [ms]。 */
const HOLD_MS = 3_000;

/**
 * 誰も使わなくなった描き方を、少しの間だけ残す。電車や後処理は、起動の途中で一度捨てて同じ物を作り直す（0.1〜0.5 秒あと）。
 * すぐ捨てると、そのたびに同じ描き方を組み直していた（同じ3か所で約20、うち色を塗る重い物が13）。
 */
function holdReleased(pipelines: Pipelines, hold_ms: number) {
  const releasePipeline = pipelines._releasePipeline.bind(pipelines);
  const releaseProgram = pipelines._releaseProgram.bind(pipelines);
  pipelines._releasePipeline = (pipeline) => {
    setTimeout(() => {
      if (pipeline.usedTimes === 0 && pipelines.caches.get(pipeline.cacheKey) === pipeline) releasePipeline(pipeline);
    }, hold_ms);
  };
  pipelines._releaseProgram = (program) => {
    setTimeout(() => {
      if (program.usedTimes === 0 && pipelines.programs[program.stage].get(program.code) === program) releaseProgram(program);
    }, hold_ms);
  };
}

export function installPipelineKey(renderer: unknown, hold_ms = HOLD_MS) {
  const { backend, _pipelines: pipelines } = renderer as { backend?: Backend; _pipelines?: Pipelines };
  if (!backend?.isWebGPUBackend) return;
  if (typeof pipelines?._releasePipeline === "function" && typeof pipelines._releaseProgram === "function") holdReleased(pipelines, hold_ms);
  const keyOf = backend.getRenderCacheKey.bind(backend);
  const needsUpdate = backend.needsRenderUpdate.bind(backend);

  /** 描き先ごとの色の形式と混ぜ方（mrt）。three の鍵は、1枚めの形式と材質の混ぜ方しか見ない。 */
  const targetsOf = ({ textures, mrt }: Context) =>
    (textures ?? []).map((texture) => [backend.utils.getTextureFormatGPU(texture), mrt ? mrt.getBlendMode(texture.name) : null]);

  backend.getRenderCacheKey = (renderObject) => {
    const { object, context, clippingContextCacheKey } = renderObject;
    const whole = renderObject as RenderObject;
    const material = asBaked(renderObject.material, context);
    return [
      keyOf({ object, material, context, clippingContextCacheKey, getGeometryCacheKey: () => "" }),
      JSON.stringify(backend.attributeUtils.createShaderVertexBuffers(whole)),
      stripIndexOf(whole),
      JSON.stringify(targetsOf(context)),
      // 値の入れ物の並び。シェーダの字が同じでも、絵の読み方（深度か、色をならして読むか）で違うことがある。
      whole.getBindings().map((group) => backend.get(group).layoutKey).join(),
      material.alphaToCoverage ? "覆い" : "",
      material.polygonOffset ? `ずらし${material.polygonOffsetFactor},${material.polygonOffsetUnits}` : "",
    ].join("/");
  };

  // three は、鍵を出し直すかを材質と描き先だけで決める。描いたあとで形を差し替えた物（逆転ハンドルなど）が、前の形の頂点の並びの
  // まま描かないように、頂点の置き場を集め直したときも出し直す。
  const gathered = new WeakMap<RenderObject, unknown[]>();
  backend.needsRenderUpdate = (renderObject) => {
    const attributes = renderObject.getAttributes();
    const changed = gathered.get(renderObject) !== attributes;
    if (changed) gathered.set(renderObject, attributes);
    return needsUpdate(renderObject) || changed;
  };
}
