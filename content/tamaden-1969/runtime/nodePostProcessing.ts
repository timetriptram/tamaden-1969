// @ts-nocheck -- three の TSL の型定義は MRT の texture node や pass の戻り値を表しきれない。
// 正しさは画で確かめる（2026-10-29、旧来の WebGL 版と並べて合わせた）。
//
// 後処理。場面 → GTAO → bloom → 出力の順で、TSL の RenderPipeline に組む。
// WebGPU でも WebGL2 経路でも同じ。順と既定値は、2026-10-31 に消した旧来の WebGL 版
// （EffectComposer：RenderPass → GTAOPass → UnrealBloomPass → SMAAPass → OutputPass）を引き継いだ。
//
// 描画ループは、パスの持ち物（`enabled`・`camera`・`strength`・`blendIntensity`）を触る。
// ここでは同じ名前の持ち物を持つ代役を返し、触られたら必要なところだけ組み直す。
// 組んだグラフは、カメラと AO・bloom の有無ごとに取っておいて使い回す。カメラは透視と
// 正投影（車体検査）の2つなので、多くても2組。前は替わるたびに組み直し、three が場面の
// パスごとに作る MSAA の描画先が捨てられずに残って、車体検査で視点を替えるたびに GPU の
// メモリが約 83 MB 増えた（2026-11-04、393×852・DPR 3）。dispose を呼んでも MSAA の
// 描画先は消えず、古い材質を参照したままの所で例外が出たので、捨てずに取っておく。
// SMAA は MSAA 4x の上では画が変わらず重いだけだったので外した（2026-10-31、`7d5ed7c`）。
import * as THREE from "three";
import { RenderPipeline } from "three/webgpu";
import { Fn, abs, clamp, diffuseColor, dot, float, hash, ivec2, max, mix, mrt, normalView, output, packNormalToRGB, pass, pow, renderOutput, rtt, sample, screenCoordinate, screenUV, smoothstep, time, uniform, unpackRGBToNormal, uv, vec2, vec3, vec4 } from "three/tsl";
import { ao } from "three/examples/jsm/tsl/display/GTAONode.js";
import { bloom } from "three/examples/jsm/tsl/display/BloomNode.js";
import { gaussianBlur } from "three/examples/jsm/tsl/display/GaussianBlurNode.js";
import { BLUR_SOURCE_SCALES, DRAWS_CORNER_SHADE, deviceKindStore } from "./deviceBudget.ts";
import { OPENING, createEditionSweep } from "./editionSweep.ts";
import { TRAM_DRAWING } from "./editionStyle.ts";
import { LOOKS, SHADOW_LIFT_END, SHADOW_LIFT_FULL, currentColorLook, type ColorGrade } from "./colorLook.ts";
import { interiorFromAlpha } from "./nodeMaterialHooks.ts";

export interface NodePostProcessing {
  composer: {
    render(): void;
    setSize(width: number, height: number): void;
    dispose(): void;
    /** 今画面に出ているコマを取っておき、次のコマから手前から奥へ消していく（年代の切り替え）。 */
    /** 年代の切り替えの余韻を始める（editionSweep.ts）。`historical`：行き先が1969年か。 */
    beginEditionSweep(historical: boolean): void;
    /** 読み込みの幕が開くときの、図面から実物になる画（editionSweep.ts）。 */
    beginOpening(historical: boolean): void;
    /** 自分の電車だけを、図面から実物にする（openingFilm.ts）。 */
    beginTramDrawing(): void;
    /** 余韻の途中か（起動の図面から実物になる間も）。撮影の道具が、終わるのを待つのに読む。 */
    sweeping(): boolean;
    /** 自分の電車。余韻を掛けない。 */
    sweepFocus: THREE.Object3D | null;
    /** 初めて組む街が、まだ出そろっていない。余韻は始めの画で待つ。 */
    sweepWaiting: boolean;
  };
  renderPass: { camera: THREE.Camera };
  gtaoPass: { enabled: boolean; camera: THREE.Camera; blendIntensity: number };
  bloomPass: { enabled: boolean; strength: number };
}

/**
 * 旧来の WebGL 版の UnrealBloomPass と同じ既定値。threshold は線形 HDR の値で、昼の空そのものが1を
 * 超える。0.82 では空が線を越えて地平線全体が光り、灯りごとに暈が出た。空より上に置いて、
 * 前照灯や日の当たったガラスのような本当の明るい所だけを光らせる。
 */
const BLOOM = { strength: 0.085, radius: 0.4, threshold: 1.45 };
/**
 * 同じ strength でも、TSL の BloomNode は UnrealBloomPass より光が弱い。bloom だけを
 * 切ると両者の画は一致する（1969年版 route 1100 m の遠景で 121 と 122）ので、差は
 * bloom の強さの換算だけ。遠景の明るさが WebGL と同じになる倍率を測って掛ける。
 */
const BLOOM_MATCH = 3;
/** AO は縦横この割合で求める。 */
const AO_SCALE = 0.5;

/**
 * AO が読む深度を、AO と同じ大きさで作り直す。
 *
 * GTAO に場面の深度をそのまま渡すと、俯瞰の画面全体に細い横縞が出た（2026-11-02）。AO を縦横
 * 半分で求めると、AO の画素の中心は場面の深度の2画素のちょうど境目に来る。深度は補間せずに
 * floor(uv × 大きさ) の画素を読むので、境目では浮動小数の誤差で上と下のどちらを読むかが行ごとに
 * 変わる。地面では深度が画面の縦に変わるので、下の画素を読んだ行だけ、復元した位置が地面の下へ
 * 潜って暗くなる。AO を全解像度にするか、縦横1/3・1/5（画素の中心が揃う）にすると縞は消え、
 * 1/2・1/4 では出た。フォグ・影・bloom・SMAA・カメラの near を変えても縞は変わらなかった。
 *
 * ここでは AO の画素ごとに、その中心での深度を求めておく。平面の上では透視の深度は画面上で
 * 一次なので、4つの画素の深度の双線形補間で中心の値が正しく出る。WebGPU では深度が MSAA の
 * 4 sample のままで、標準の4つの位置の平均は画素の中心になるので、4つを平均して画素の中心の
 * 深度とする。WebGL2 経路では深度は1 sample に解いてある。空（深度1）が混ざる画素は空とする。
 *
 * GTAO はこの深度を周りの点（taps）でも読む。taps は画素の中心から外れた所を読むので、最も近い
 * 画素の値を返すと、復元した位置が面から上下に最大半画素ずれる。GTAO は地平の角の最大を取るので、
 * 上へずれた点が平らな面にも陰を作る（AO を半分の解像度の深度で読むと、全解像度のときの約2倍
 * 暗くなった）。なので線形補間で読ませる。32bit 浮動小数の補間が無い端末では最も近い画素で読む。
 *
 * 電車が近づいて透ける建物（alpha to coverage）の所は空とし、AO を掛けない。透ける面は MSAA の
 * sample ごと・画素ごとに、透ける面とその奥の面の深度を交互に書く。それを平均・補間すると、どちらでも
 * ない段々の面ができ、AO がカメラを中心にした同心円の縞を描いた（2026-11-02、iPhone・Android の
 * 追尾で画面全体に出た。縦長の画面ほど透ける建物が視界を覆う）。食い違う深度の最も遠い値を取っても、
 * 透ける面が重なる所で弧が残り、深度の食い違いで見分けると、斜めに見る壁の足元の AO まで消えた。
 * なので場面の MRT の法線の α に各材質の不透明度（diffuseColor.a）を書き、4つの画素のどれかで
 * 1を割れば空とする。透ける面の覆いは sample の一部なので、解いた α は1を割る。ふつうの面は1。
 * 透ける所の画は AO を切ったときと同じになる。材質ごとの mrtNode で印を書く形は、場面の MRT が
 * 無い描画（AO を切ったとき）で材質の出力そのものに置き換わり、WebGPU でシェーダが組めず、
 * 透ける建物が消えた。
 */
function aoDepth(sceneDepth: ReturnType<ReturnType<typeof pass>["getTextureNode"]>, sceneNormal: ReturnType<ReturnType<typeof pass>["getTextureNode"]>, samples: number, filterable: boolean) {
  const fullSize = uniform(new THREE.Vector2(1, 1));
  const node = Fn(() => {
    const p = uv().mul(fullSize).sub(0.5);
    const base = p.floor();
    const f = p.sub(base);
    let sky = float(0);
    const texel = (dx: number, dy: number) => {
      const at = ivec2(base.add(vec2(dx, dy)).clamp(vec2(0), fullSize.sub(1)));
      // 透ける面の印（法線の α ＝ 不透明度）。sample の一部だけ覆っていても、解いた値は1を割る。
      sky = max(sky, sceneNormal.load(at).a.lessThan(0.999).select(float(1), float(0)));
      let sum = float(0);
      for (let i = 0; i < samples; i++) {
        const d = sceneDepth.load(at).level(i).r;
        sum = sum.add(d);
        sky = max(sky, d);
      }
      return sum.div(samples);
    };
    const d = mix(mix(texel(0, 0), texel(1, 0), f.x), mix(texel(0, 1), texel(1, 1), f.x), f.y);
    return vec4(sky.greaterThanEqual(1).select(float(1), d), 0, 0, 1);
  })();
  const target = rtt(node, 1, 1, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: filterable ? THREE.LinearFilter : THREE.NearestFilter, magFilter: filterable ? THREE.LinearFilter : THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
  const size = new THREE.Vector2();
  // GTAO と同じ丸め（Math.round）で大きさを合わせる。ずれると画素の中心がまた境目に来る。
  const resize = (renderer: { getDrawingBufferSize(v: THREE.Vector2): THREE.Vector2 }) => {
    renderer.getDrawingBufferSize(size);
    fullSize.value.copy(size);
    const width = Math.max(1, Math.round(size.x * AO_SCALE));
    const height = Math.max(1, Math.round(size.y * AO_SCALE));
    if (target.renderTarget.width !== width || target.renderTarget.height !== height) target.setSize(width, height);
  };
  return { node: target, resize };
}

/**
 * ルックのぼかし。σ は画面の高さに対する割合で決めてあるので、縮めた描画先の上で
 * 固定の kernel（σ = BLUR_KERNEL_SIGMA texel）の間隔を、画面の大きさに合わせて毎 frame 伸ばす。
 */
const BLUR_KERNEL_SIGMA = 4;
type BlurResize = (heightPx: number) => void;
/** 1つのルックが持つ、ぼかしの幅の更新と、ぼかしの描き先（GPU の画像を持つ物）。 */
type LookBlurs = { resizers: BlurResize[]; targets: THREE.RenderTarget[] };
function scaledBlur(node: unknown, sigmaOfHeight: number, resolutionScale: number, { resizers, targets }: LookBlurs) {
  const spacing = uniform(1);
  resizers.push((heightPx) => { spacing.value = Math.max(0.5, (sigmaOfHeight * heightPx * resolutionScale) / BLUR_KERNEL_SIGMA); });
  // ぼかす元の描き先。three に任せると、画面の大きさで、使わない奥行きまで付けて作る。強くぼかす物は元も半分の大きさで足りる。
  const source = rtt(node, null, null, { type: THREE.HalfFloatType, depthBuffer: false });
  if (resolutionScale < 0.5) source.setResolutionScale(BLUR_SOURCE_SCALES[deviceKindStore.get().kind]);
  const blur = gaussianBlur(source, spacing, BLUR_KERNEL_SIGMA, { resolutionScale });
  // 元の色は、ぼかしの前に全画面の画像へ描かれる（convertToTexture）。1枚がいちばん大きい。
  if (blur.textureNode.isRTTNode) targets.push(blur.textureNode.renderTarget);
  targets.push(blur._horizontalRT, blur._verticalRT);
  return blur;
}

const luma = (c) => dot(c, vec3(0.2126, 0.7152, 0.0722));

/**
 * グレーディング（colorLook.ts）。表示する色（トーンマッピングと sRGB 変換の後、0〜1）にかける。
 * 順は全ルック共通：レベル → ガンマ → S字 → ホワイトバランス → スプリットトーン → 影の戻し → 彩度 → 黒浮かせ
 * → ブルーム／ハレーション → ティルトシフト → 周辺減光 → 粒子。
 */
function gradeDisplay(display, grade: ColorGrade, blurs: LookBlurs, interiorMask) {
  const tone = Fn(([input]) => {
    let c = vec3(input);
    const { black, white, mix: levelMix } = grade.levels;
    c = mix(c, clamp(c.sub(black).div(white - black), 0, 1), levelMix);
    if (grade.gamma) c = pow(c, vec3(grade.gamma));
    c = clamp(c.sub(0.5).mul(abs(c.mul(2).sub(1)).oneMinus().mul(grade.sCurve).add(1)).add(0.5), 0, 1);
    if (grade.whiteBalance) c = c.mul(vec3(...grade.whiteBalance));
    {
      const l = luma(c);
      const { shadow, highlight, amount } = grade.split;
      const shade = l.oneMinus().mul(l.oneMinus()).mul(vec3(...shadow).sub(0.5));
      const light = l.mul(l).mul(vec3(...highlight).sub(0.5));
      c = clamp(c.add(shade.add(light).mul(amount)), 0, 1);
    }
    // 影の戻し：暗い所だけ、整える前の色へ戻す。明るい所は1つも変わらない。
    if (grade.shadowLift) c = mix(c, input, smoothstep(SHADOW_LIFT_FULL, SHADOW_LIFT_END, luma(input)).oneMinus().mul(grade.shadowLift));
    {
      const l = luma(c);
      const chroma = max(c.r, max(c.g, c.b)).sub(c.r.min(c.g.min(c.b)));
      let gain = chroma.oneMinus().mul(grade.saturation.vibrance).add(grade.saturation.k);
      // 車内の画素は、彩度だけ別の強さにする。ほかの段は街と同じ。
      if (grade.interiorSaturation && interiorMask) {
        const inside = chroma.oneMinus().mul(grade.interiorSaturation.vibrance).add(grade.interiorSaturation.k);
        gain = mix(gain, inside, interiorMask);
      }
      c = clamp(vec3(l).add(c.sub(l).mul(gain)), 0, 1);
    }
    if (grade.lift) c = c.mul(grade.lift.gain).add(grade.lift.lift);
    return c;
  });
  const toned = tone(display.rgb);
  let c = toned;
  if (grade.halation) {
    const mask = clamp(luma(toned).sub(0.75).mul(4), 0, 1);
    const glow = scaledBlur(vec4(mask, mask, mask, 1), grade.halation.sigma, 0.25, blurs);
    c = c.add(glow.r.mul(vec3(...grade.halation.color)));
  }
  if (grade.bloom) {
    const { threshold, strength, sigma } = grade.bloom;
    const bright = toned.mul(clamp(luma(toned).sub(threshold).div(1 - threshold), 0, 1));
    const glow = scaledBlur(vec4(bright, 1), sigma, 0.25, blurs);
    c = c.add(glow.rgb.mul(strength));
  }
  if (grade.tiltShift) {
    const { center, sharp, ramp, sigma } = grade.tiltShift;
    const blurred = scaledBlur(vec4(c, 1), sigma, 0.5, blurs);
    // screenUV の y は画面の上端が0。
    const away = smoothstep(sharp, sharp + ramp, abs(screenUV.y.sub(center)));
    c = mix(c, blurred.rgb, away);
  }
  if (grade.vignette) {
    const p = uv().sub(0.5).mul(2);
    c = c.mul(float(1).sub(max(dot(p, p).sub(0.3), 0).mul(grade.vignette)));
  }
  if (grade.grain) {
    // 一様乱数の幅 a の標準偏差は a/√12。毎 frame 種を替える（frame を 61 で回して float の精度に収める）。
    const frame = time.mul(60).floor().mod(61);
    const seed = screenCoordinate.x.floor().add(screenCoordinate.y.floor().mul(4099)).add(frame.mul(100003));
    c = c.add(hash(hash(seed).mul(16777215)).sub(0.5).mul(grade.grain * Math.sqrt(12)));
  }
  return vec4(clamp(c, 0, 1), 1);
}

export function createNodePostProcessing(renderer: unknown, scene: THREE.Scene, initialCamera: THREE.Camera): NodePostProcessing {
  const pipeline = new RenderPipeline(renderer);
  // 色の変換（トーンマッピング・sRGB）は後処理の最後で済ませる。
  pipeline.outputColorTransform = false;

  const state = { camera: initialCamera, ao: DRAWS_CORNER_SHADE[deviceKindStore.get().kind], bloom: true };
  deviceKindStore.whenLocked((kind) => { state.ao = DRAWS_CORNER_SHADE[kind]; });
  const aoBlend = uniform(0.72);
  const bloomStrength = uniform(BLOOM.strength * BLOOM_MATCH);
  let built = "";
  const sweep = createEditionSweep();
  // 場面のパス（MSAA の描画先を持つ）は、カメラと AO・bloom の組ごとに1つ。ルックはその後ろだけを替える。
  const scenes = new Map<string, { color: unknown; interiorMask: unknown; aoDepthResize: ((r: never) => void) | null }>();
  const graphs = new Map<string, { outputNode: unknown; aoDepthResize: ((r: never) => void) | null; blurs: LookBlurs }>();
  let blurs: LookBlurs = { resizers: [], targets: [] };
  /** 使わなくなったルックの描き先。次の1枚を描き終えてから手放す。 */
  let retired: THREE.RenderTarget[] = [];
  const drawingSize = new THREE.Vector2();
  // WebGPU では場面の深度が MSAA の4 sample のまま読まれる。WebGL2 経路では1 sample に解いてある。
  // 32bit 浮動小数の補間は、WebGL2 経路では three の hasFeature が拾わないので、拡張を直に見る。
  const { backend } = renderer as { backend: { isWebGPUBackend?: boolean; extensions?: { has(name: string): boolean } } };
  const isWebGPU = backend.isWebGPUBackend === true;
  const depthSamples = isWebGPU ? 4 : 1;
  const depthFilterable = isWebGPU
    ? (renderer as { hasFeature(name: string): boolean }).hasFeature("float32-filterable")
    : backend.extensions?.has("OES_texture_float_linear") === true;
  let aoDepthResize: ((r: never) => void) | null = null;

  const buildScene = (sceneKey: string) => {
    const cachedScene = scenes.get(sceneKey);
    if (cachedScene) return cachedScene;
    // MSAA は場面を描く先に頼む（4x）。架線とレールは遠くで1画素を割るので、ここが無いと切れ切れになる。
    const scenePass = pass(scene, state.camera, { samples: 4 });
    // 法線の α は不透明度。1を割る所は透ける面で、AO を掛けない（aoDepth）。
    // 法線は 0〜1 に詰めて1成分8ビットで持つ。rgba16float の MSAA 4x のままだと、iPad の大きさで
    // 描く先と解いた先を合わせて約 85 MB あった（2026-11-10）。AO は半分の解像度でぼかす陰なので、
    // 法線の細かさは8ビットで足りる。α の印は、透ける面の覆いが sample の一部なので 255 を割る。
    if (state.ao) {
      scenePass.setMRT(mrt({ output, normal: vec4(packNormalToRGB(normalView), diffuseColor.a) }));
      scenePass.getTexture("normal").type = THREE.UnsignedByteType;
    }
    let color = scenePass.getTextureNode("output");
    let sceneAoResize: ((r: never) => void) | null = null;
    if (state.ao) {
      const depth = aoDepth(scenePass.getTextureNode("depth"), scenePass.getTextureNode("normal"), depthSamples, depthFilterable);
      sceneAoResize = depth.resize;
      const packedNormal = scenePass.getTextureNode("normal");
      const aoPass = ao(depth.node, sample((at) => vec4(unpackRGBToNormal(packedNormal.sample(at).rgb), 1)), state.camera);
      // AO は縦横半分で求める。高精細では AO が1 frameで最も重い工程だった（2026-10-26、DPR 2 で
      // 約28 ms）。もともとぼかした低い周波数の陰なので、半分でも見た目は変わらない。
      aoPass.resolutionScale = AO_SCALE;
      const occlusion = aoPass.getTextureNode().r;
      color = vec4(color.rgb.mul(mix(1, occlusion, aoBlend)), color.a);
    }
    // 年代の切り替えの余韻。bloom と色の整えはその上に掛かる。法線は AO のために描いた物を読む。
    color = sweep.blend(color, scenePass.getTextureNode("output"), scenePass.getTextureNode("depth"), state.ao ? scenePass.getTextureNode("normal") : null);
    if (state.bloom) {
      const glow = bloom(color, BLOOM.strength, BLOOM.radius, BLOOM.threshold);
      glow.strength = bloomStrength;
      color = color.add(glow);
    }
    // 車内の画素の印は、場面の色の α にある（vehicleLookMask.ts）。
    const interiorMask = interiorFromAlpha(scenePass.getTextureNode("output").a);
    const entry = { color, interiorMask, aoDepthResize: sceneAoResize };
    scenes.set(sceneKey, entry);
    return entry;
  };

  const build = () => {
    const sceneKey = `${state.camera.uuid}|${state.ao}|${state.bloom}`;
    const look = currentColorLook();
    const key = `${sceneKey}|${look}`;
    if (key === built) return;
    built = key;
    // 前のルックの画像は、組み立てとシェーダを残して GPU の分だけ手放す。5つを一巡りすると約50 MB
    // （iPad の大きさ）積もっていた。大きさが変わったときと同じ道で、戻れば three が作り直す。
    retired.push(...blurs.targets);
    const cached = graphs.get(key);
    if (cached) {
      aoDepthResize = cached.aoDepthResize;
      blurs = cached.blurs;
      pipeline.outputNode = cached.outputNode;
      pipeline.needsUpdate = true;
      return;
    }
    const { color, interiorMask, aoDepthResize: sceneAoResize } = buildScene(sceneKey);
    // 透かしの覆い（alpha to coverage）で場面のαが1を割るので、画面へは1で出す。
    let display = vec4(renderOutput(color).rgb, 1);
    // ルックの色の整えは表示する色の上でかける。「なし」では何も足さない。
    const grade = LOOKS[look].grade;
    blurs = { resizers: [], targets: [] };
    if (grade) display = gradeDisplay(display, grade, blurs, interiorMask);
    graphs.set(key, { outputNode: display, aoDepthResize: sceneAoResize, blurs });
    aoDepthResize = sceneAoResize;
    pipeline.outputNode = display;
    pipeline.needsUpdate = true;
  };
  build();

  const renderPass = {
    get camera() { return state.camera; },
    set camera(value: THREE.Camera) { state.camera = value; },
  };
  const gtaoPass = {
    get enabled() { return state.ao; },
    set enabled(value: boolean) { state.ao = value; },
    get camera() { return state.camera; },
    set camera(value: THREE.Camera) { state.camera = value; },
    get blendIntensity() { return aoBlend.value; },
    set blendIntensity(value: number) { aoBlend.value = value; },
  };
  const bloomPass = {
    get enabled() { return state.bloom; },
    set enabled(value: boolean) { state.bloom = value; },
    get strength() { return bloomStrength.value / BLOOM_MATCH; },
    set strength(value: number) { bloomStrength.value = value * BLOOM_MATCH; },
  };
  const composer = {
    render() {
      build();
      aoDepthResize?.(renderer as never);
      if (blurs.resizers.length > 0) {
        (renderer as { getDrawingBufferSize(v: THREE.Vector2): THREE.Vector2 }).getDrawingBufferSize(drawingSize);
        for (const resize of blurs.resizers) resize(drawingSize.y);
      }
      sweep.update(state.camera, composer.sweepFocus, composer.sweepWaiting);
      sweep.drawTrain(renderer, scene, state.camera, composer.sweepFocus);
      pipeline.render();
      if (retired.length > 0) {
        // 描く前に2回替わって元のルックへ戻っていたら、今使っている物は残す。
        for (const target of retired) if (!blurs.targets.includes(target)) target.dispose();
        retired = [];
      }
    },
    beginEditionSweep(historical: boolean) {
      sweep.begin(state.camera, composer.sweepFocus, historical);
    },
    beginOpening(historical: boolean) {
      sweep.begin(state.camera, composer.sweepFocus, historical, OPENING);
    },
    beginTramDrawing() {
      sweep.begin(state.camera, composer.sweepFocus, false, TRAM_DRAWING);
    },
    sweeping: () => sweep.running(),
    sweepFocus: null as THREE.Object3D | null,
    sweepWaiting: false,
    // 大きさと画素比はレンダラが持つ。パスはそれに従う。
    setSize() {},
    dispose() {
      pipeline.dispose();
    },
  };
  return { composer, renderPass, gtaoPass, bloomPass };
}
