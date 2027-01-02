// GPU の描き方（パイプライン）の鍵が、焼き込まれる物の違いを見分け、焼き込まれない物の違いでは分かれないこと（pipelineKey.ts）。
//
// 焼き込まれる物は、three が GPU へ渡す中身（createRenderPipeline の引数）をそのまま取り出して決める。鍵だけを見て確かめると、
// 鍵に入れ忘れた物に気づけない。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { BlendMode, WebGPURenderer } from "three/webgpu";
import Pipelines from "three/src/renderers/common/Pipelines.js";
import RenderObject from "three/src/renderers/common/RenderObject.js";
import { installDepthOnlyTargets } from "../../../content/tamaden-1969/runtime/depthOnlyTargets.ts";
import { installPipelineKey } from "../../../content/tamaden-1969/runtime/pipelineKey.ts";
import { renumberNames } from "../../../content/tamaden-1969/runtime/shaderNames.ts";

const QUIET = { canvas: { addEventListener() {}, removeEventListener() {}, style: {} } };

/** three の WebGPU の側を、GPU だけ偽物にして使う。`sent` に、GPU へ渡った中身が入る。 */
function backend() {
  const { backend: made } = new WebGPURenderer(QUIET);
  made.renderer = { currentSamples: 0, reversedDepthBuffer: false, outputColorSpace: "srgb" };
  installDepthOnlyTargets({ backend: made, _textures: { get() {}, updateTexture() {}, updateRenderTarget() {} } });
  made.device = {
    pushErrorScope() {},
    popErrorScope: async () => null,
    createPipelineLayout: ({ bindGroupLayouts }) => [...bindGroupLayouts],
    createRenderPipeline(descriptor) {
      const { vertex, fragment, primitive, depthStencil, multisample, layout } = descriptor;
      made.sent = JSON.stringify({ vertex, fragment, primitive, depthStencil, multisample, layout });
      return {};
    },
  };
  return made;
}

const texture = (made, format, name = "output") => {
  const target = new THREE.Texture();
  target.name = name;
  made.get(target).format = format;
  return target;
};

/** 描く物を1つ作る。`reads` は、シェーダが読む頂点の値。 */
function drawn(made, { kind = THREE.Mesh, change = () => {}, scale = 1, reads = ["position", "normal"], context = {}, layout = "配置", ...options } = {}) {
  const geometry = new THREE.BoxGeometry();
  change(geometry);
  const material = Object.assign(new THREE.MeshStandardMaterial(), options);
  const object = new kind(geometry, material);
  object.matrixWorld.makeScale(scale, 1, 1);
  const group = {};
  Object.assign(made.get(group), { layoutKey: layout, layout: { layoutGPU: layout } });
  const pipeline = { vertexProgram: {}, fragmentProgram: {} };
  for (const program of Object.values(pipeline)) made.get(program).module = { module: "同じシェーダ", entryPoint: "main" };
  return {
    object, material, geometry, pipeline,
    context: {
      textures: [texture(made, "rgba16float")], depthTexture: texture(made, "depth24plus"), depth: true, stencil: false, sampleCount: 4, mrt: null,
      ...(typeof context === "function" ? context(made) : context),
    },
    clippingContextCacheKey: null,
    getGeometryCacheKey: RenderObject.prototype.getGeometryCacheKey,
    getAttributes: () => reads.map((name) => geometry.getAttribute(name)),
    getBindings: () => [group],
  };
}
const bakedBy = (made, renderObject) => {
  made.pipelineUtils.createRenderPipeline(renderObject, null);
  return made.sent;
};

const normals = (Type) => (geometry) => geometry.setAttribute("normal", new THREE.BufferAttribute(new Type(72), 3, Type !== Float32Array));
const positions = (Type, normalized) => (geometry) => geometry.setAttribute("position", new THREE.BufferAttribute(new Type(72), 3, normalized));
const index = (Type) => (geometry) => geometry.setIndex(new THREE.BufferAttribute(new Type(36), 1));
const interleaved = (stride, offset, Buffer = THREE.InterleavedBuffer) => (geometry) =>
  geometry.setAttribute("normal", new THREE.InterleavedBufferAttribute(new Buffer(new Float32Array(stride * 24), stride), 3, offset));
const PAINT = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
const STENCIL = { stencilWrite: true, context: { stencil: true } };
const CUSTOM = { blending: THREE.CustomBlending };
const second = (format) => (made) => ({ textures: [texture(made, "rgba16float"), texture(made, format, "normal")] });
const blended = (mode) => (made) => ({ ...second("rgba8unorm")(made), mrt: { getBlendMode: (name) => (name === "normal" ? mode : new BlendMode(THREE.NoBlending)) } });

/** 1つずつ変えた物。どれも、元の形とは違う描き方になる。 */
const BAKED = {
  元の形: {},
  "向きが 16 bit": { change: normals(Int16Array) },
  "向きが 8 bit": { change: normals(Int8Array) },
  "位置が 16 bit の割合": { change: positions(Int16Array, true) },
  "位置が 16 bit の割合でない数": { change: positions(Int16Array, false) },
  "読む値が1つ少ない": { reads: ["position"] },
  "読む値の順が違う": { reads: ["position", "uv"] },
  "1つの置き場を分け合う": { change: interleaved(6, 0) },
  "置き場の中の所が違う": { change: interleaved(6, 3) },
  "置き場の刻みが違う": { change: interleaved(8, 0) },
  "1本ごとに進む": { change: interleaved(6, 0, THREE.InstancedInterleavedBuffer) },
  "裏だけ描く": { side: THREE.BackSide },
  "左右を裏返す": { scale: -1 },
  "両面を描く": { side: THREE.DoubleSide },
  "点で描く": { kind: THREE.Points },
  "線で描く": { kind: THREE.LineSegments },
  "つながる線、番号 16 bit": { kind: THREE.Line, change: index(Uint16Array) },
  "つながる線、番号 32 bit": { kind: THREE.Line, change: index(Uint32Array) },
  "つながる線、番号なし": { kind: THREE.Line, change: (geometry) => geometry.setIndex(null) },
  "深度を書かない": { depthWrite: false },
  "深度を見ない": { depthTest: false },
  "深度の比べ方": { depthFunc: THREE.GreaterDepth },
  "色を書かない": { colorWrite: false },
  ずらす: PAINT,
  "ずらす量が違う": { ...PAINT, polygonOffsetUnits: -4 },
  "傾きのずらしが違う": { ...PAINT, polygonOffsetFactor: -4 },
  "透けを混ぜる": { transparent: true },
  "透けを混ぜる、掛けてある色": { transparent: true, premultipliedAlpha: true },
  "明るく足す": { blending: THREE.AdditiveBlending },
  "自分で決めた混ぜ方": CUSTOM,
  "混ぜる元": { ...CUSTOM, blendSrc: THREE.OneFactor },
  "混ぜる先": { ...CUSTOM, blendDst: THREE.OneFactor },
  "混ぜる式": { ...CUSTOM, blendEquation: THREE.MaxEquation },
  "透けの混ぜる元": { ...CUSTOM, blendSrcAlpha: THREE.OneFactor },
  "透けの混ぜる先": { ...CUSTOM, blendDstAlpha: THREE.OneFactor },
  "透けの混ぜる式": { ...CUSTOM, blendEquationAlpha: THREE.MaxEquation },
  "透けを覆いで描く": { alphaToCoverage: true },
  型抜き: STENCIL,
  "型抜きの比べ方": { ...STENCIL, stencilFunc: THREE.EqualStencilFunc },
  "型抜きの外れ": { ...STENCIL, stencilFail: THREE.ReplaceStencilOp },
  "型抜きの奥": { ...STENCIL, stencilZFail: THREE.ReplaceStencilOp },
  "型抜きの手前": { ...STENCIL, stencilZPass: THREE.ReplaceStencilOp },
  "型抜きの読む桁": { ...STENCIL, stencilFuncMask: 1 },
  "型抜きの書く桁": { ...STENCIL, stencilWriteMask: 1 },
  "画素に1点": { context: { sampleCount: 1 } },
  "色の形式": { context: (made) => ({ textures: [texture(made, "rgba8unorm")] }) },
  "色なし": { context: { textures: [] } },
  "2枚めの描き先": { context: second("rgba8unorm") },
  "2枚めの形式": { context: second("rg16float") },
  "2枚めの混ぜ方": { context: blended(new BlendMode(THREE.NormalBlending)) },
  "2枚めの足し方": { context: blended(new BlendMode(THREE.AdditiveBlending)) },
  "深度の形式": { context: (made) => ({ depthTexture: texture(made, "depth16unorm") }) },
  "値の入れ物の並び": { layout: "別の配置" },
};

test("描き方に焼き込まれる物が1つでも違えば、鍵が違う", () => {
  const made = backend();
  installPipelineKey({ backend: made });
  const rows = Object.entries(BAKED).map(([name, options]) => {
    const renderObject = drawn(made, options);
    return { name, key: made.getRenderCacheKey(renderObject), baked: bakedBy(made, renderObject) };
  });
  const plain = rows[0];
  for (const a of rows) {
    // 変えたつもりの物が、本当に焼き込まれている。
    if (a !== plain) assert.notEqual(a.baked, plain.baked, `「${a.name}」は焼き込まれていない`);
    for (const b of rows) if (a !== b && a.baked !== b.baked) assert.notEqual(a.key, b.key, `「${a.name}」と「${b.name}」を見分けない`);
  }
});

test("焼き込まれない物だけの違いでは、描き方を分けない", () => {
  const made = backend();
  installPipelineKey({ backend: made });
  const same = (a, b, name) => {
    const [x, y] = [a, b].map((options) => drawn(made, options));
    assert.equal(bakedBy(made, x), bakedBy(made, y), `「${name}」は焼き込まれている`);
    assert.equal(made.getRenderCacheKey(x), made.getRenderCacheKey(y), name);
  };
  same({}, { change: (geometry) => geometry.deleteAttribute("uv") }, "読まない値が無い");
  same({}, { change: (geometry) => geometry.setAttribute("color", new THREE.BufferAttribute(new Uint16Array(72), 3, true)) }, "読まない値がある");
  same({}, { change: (geometry) => geometry.setIndex(null) }, "番号で引かない");
  same({ change: index(Uint16Array) }, { change: index(Uint32Array) }, "三角形の番号の幅");
  same({ change: normals(Int8Array) }, { change: (geometry) => geometry.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(0), 3, true)) }, "送って空にした配列");
  same({}, { color: new THREE.Color(0xff0000) }, "色");
  same({ blending: THREE.NoBlending }, { blending: THREE.NoBlending, transparent: true }, "混ぜない材質の透けの印");
  const shadow = { context: { textures: [] } };
  for (const transparent of [true, undefined]) same(shadow, { ...shadow, transparent }, "影の透けの印");
});

test("描いたあとで形を差し替えたら、描き方を選び直す", () => {
  const made = backend();
  installPipelineKey({ backend: made });
  const renderObject = drawn(made);
  let attributes = renderObject.getAttributes();
  renderObject.getAttributes = () => attributes;
  assert.equal(made.needsRenderUpdate(renderObject), true);
  assert.equal(made.needsRenderUpdate(renderObject), false);
  const before = made.getRenderCacheKey(renderObject);
  normals(Int8Array)(renderObject.geometry);
  attributes = ["position", "normal"].map((name) => renderObject.geometry.getAttribute(name));
  assert.equal(made.needsRenderUpdate(renderObject), true);
  assert.notEqual(made.getRenderCacheKey(renderObject), before);
  assert.equal(made.needsRenderUpdate(renderObject), false);
});

test("捨ててすぐ作り直した物は、同じ描き方を使う。使う物が無いままなら捨てる", async () => {
  const made = backend();
  const programs = [];
  made.createProgram = (program) => {
    programs.push(program);
    made.get(program).module = { module: "シェーダ", entryPoint: "main" };
  };
  let built = 0;
  const { createRenderPipeline } = made.device;
  made.device.createRenderPipeline = (descriptor) => { built += 1; return createRenderPipeline(descriptor); };
  const pipelines = new Pipelines(made, {}, { createProgram() {}, destroyProgram() {} });
  installPipelineKey({ backend: made, _pipelines: pipelines }, 20);
  const once = () => {
    const renderObject = drawn(made);
    delete renderObject.pipeline;
    renderObject.getNodeBuilderState = () => ({ vertexShader: "頂点", fragmentShader: "色" });
    return renderObject;
  };
  const first = once();
  const pipeline = pipelines.getForRender(first);
  pipelines.delete(first);
  const again = once();
  assert.equal(pipelines.getForRender(again), pipeline);
  await new Promise((resolve) => setTimeout(resolve, 40));
  // 待っている間に使い始めた物は、時間が来ても捨てない。
  assert.equal(pipelines.getForRender(once()), pipeline);
  assert.deepEqual([built, programs.length], [1, 2]);

  const other = { ...once(), getNodeBuilderState: () => ({ vertexShader: "頂点", fragmentShader: "別の色" }) };
  pipelines.getForRender(other);
  assert.equal(pipelines.caches.size, 2);
  pipelines.delete(other);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual([pipelines.caches.size, pipelines.programs.fragment.size, pipelines.programs.vertex.size], [1, 1, 1]);
});

test("番号だけ違うシェーダは同じ字になり、別の入れ物は混ざらない", () => {
  const code = (a, b) => `var<private> VERTEX_nodeVar${a} : f32;\nvar<private> nodeVar${b} : f32;\nVERTEX_nodeVar${a} = object.nodeUniform${b} + nodeVar${b} + nodeUniform${b}_sampler;`;
  assert.equal(renumberNames(code(24, 7)), renumberNames(code(31, 12)));
  assert.notEqual(renumberNames(code(24, 7)), renumberNames(code(7, 7)));
});
