// 太陽の影。俯瞰では視点から近い順に3段の影マップで描き（cascaded shadow maps）、ほかの
// 視点では電車を中心にした±75 mの影マップ1枚で描く。
//
// 1枚では、引いた俯瞰で電車から離れた建物の影が地面に落ちない。段に分けると、手前は細かく、
// 遠くは粗く広く描ける。運転台・追尾では霧で100 mより先が薄く、段に分けても画はほぼ
// 変わらないのに、1969年版の追尾で GPU の時間が約 6.0→9.5 ms 増えた（2026-11-01）ので、
// 段は俯瞰だけにした（作者）。2つの描き方は同じ影のノードの中で切り替える。影のノードを
// 差し替えると、全部の材質のシェーダを組み直すことになるため。1枚のときは手前の段だけを
// 使い、境目を奥の端に置いて全部の画素に手前の段を引かせる。
//
// 段に分けるときは、three の CSMShadowNode をもとに、次の4つを変える。
// - 段の境目は、カメラから見ている物（運転台なら自分、追尾・俯瞰なら電車）までの距離で
//   決める。追尾と俯瞰ではカメラが電車から数十 m〜数 km 離れ、手前の数十 m には何も無い。
//   距離は1/4オクターブに丸める。段の大きさが毎 frame 変わると影の画素の大きさも変わり、
//   影の縁がちらつくため。
// - 影カメラの奥行き（near/far）を段ごとに切り詰める。もとの実装は太陽の影カメラの far
//   （230 m）をそのまま写すので、遠い段では奥が切れる。影マップの深度の精度は限られるので、
//   全部の段に長い far を渡すと手前の段の精度が落ちる。
// - normalBias を段の画素の大きさに合わせる。手前の段は今までどおりの0.07 m。
// - 中の段は2 frame に1回、遠くの段は4 frame に1回描く。段が遠いほど画素が粗く、少し前の
//   影でも見分けがつかない。影の行列は描いたときにだけ組み直されるので、描かなかった frame も
//   影マップと行列は食い違わない。カメラが段の幅の割に大きく動いたり向きを変えたりしたときは
//   その frame で描く。
import { drawsDepthOnly } from "./depthOnlyTargets.ts";
import * as THREE from "three";
import { CSMFrustum } from "three/examples/jsm/csm/CSMFrustum.js";
import { CSMShadowNode } from "three/examples/jsm/csm/CSMShadowNode.js";

/** 段の数。手前・中・遠く。 */
export const SUN_CASCADE_COUNT = 3;
/** 影カメラを、段の箱の太陽側の面からさらに太陽へ引く距離。箱の外の高い建物の影を拾う。 */
const LIGHT_MARGIN_M = 150;
/** far はこの単位で切り上げる。far が毎 frame 変わると、深度の偏り（bias）の効き方も揺れる。 */
const FAR_STEP_M = 50;
const BASE_NORMAL_BIAS_M = 0.07;
/** 見ている物までの距離の下限。運転台・客席は0として扱う。 */
const MIN_SUBJECT_M = 8;
/** 段ごとに何 frame に1回描くか。中と遠くは同じ frame に重ならないようにずらす。 */
const CASCADE_PERIOD = [1, 2, 4] as const;
const CASCADE_PHASE = [0, 1, 0] as const;
/** これより動いたら（段の幅に対する割合）、またはこれより向きが変わったら、待たずに描く。 */
const REDRAW_MOVE_FRACTION = 0.015;
const REDRAW_TURN_COS = Math.cos(THREE.MathUtils.degToRad(1.5));
/** 1枚で描くときの影カメラ：電車を中心に±75 m、太陽は電車から103 m、奥行きは1〜230 m。 */
export const SINGLE_SHADOW_HALF_M = 75;
/** 太陽の光を置く距離 [m]。向きは renderPipeline.ts の SUN_DIRECTION。 */
export const SINGLE_SUN_DISTANCE_M = 103;
const SINGLE_NEAR_M = 1;
const SINGLE_FAR_M = 230;

/** 段の境目（カメラからの奥行き、m）。見ている物までの距離 `subjectM` から決める。 */
export function sunCascadeBreaksM(subjectM: number, cameraFarM: number): [number, number, number] {
  const s = Math.max(MIN_SUBJECT_M, subjectM);
  return [s + 30, s * 1.5 + 160, Math.min(cameraFarM, s * 2 + 900)];
}

/** 見ている物までの距離を1/4オクターブに丸める。この中で動くあいだは段の大きさが変わらない。 */
export function quantizeSubjectM(subjectM: number) {
  return 2 ** (Math.round(Math.log2(Math.max(MIN_SUBJECT_M, subjectM)) * 4) / 4);
}

const UP = new THREE.Vector3(0, 1, 0);

interface ShadowRenderTargetOwner {
  setupRenderTarget(shadow: unknown, builder: unknown): { shadowMap: THREE.RenderTarget; depthTexture: THREE.DepthTexture };
}

/**
 * 影マップの描画先を細くする：色は1画素1バイト（R8）、深度は2バイト。
 *
 * three の影は、深度の描画先とは別に、同じ大きさの RGBA8 の色の描画先を作る。色を読むのは
 * 透ける物の色つきの影（`renderer.shadowMap.transmitted`）だけで、この作品は使っていない。
 * 影の描画では黒を書くだけである。WebGPU では色の描画先そのものを作らない（depthOnlyTargets.ts）。WebGL2 の予備では
 * 無くせないので、R8 にして 4096²＋2048²×2 の3段で 96 → 24 MB にする。
 *
 * 深度も32ビットから16ビットにして、3段で 96 → 48 MB にする。電車のまわりの1枚（奥行き 230 m）で
 * 1目盛りが約 3.5 mm、俯瞰の遠い段でも偏り（normalBias）より細かい。
 */
function narrowShadowTargets(node: ShadowRenderTargetOwner) {
  const setup = node.setupRenderTarget;
  node.setupRenderTarget = function (this: ShadowRenderTargetOwner, shadow, builder) {
    const target = setup.call(this, shadow, builder);
    target.shadowMap.texture.format = THREE.RedFormat;
    target.shadowMap.texture.type = THREE.UnsignedByteType;
    target.depthTexture.type = THREE.UnsignedShortType;
    drawsDepthOnly(target.shadowMap);
    return target;
  };
}

const _lightOrientation = new THREE.Matrix4();
const _lightOrientationInverse = new THREE.Matrix4();
const _cameraToLight = new THREE.Matrix4();
const _sliceInLight = new CSMFrustum();
const _box = new THREE.Box3();
const _centre = new THREE.Vector3();
const _direction = new THREE.Vector3();
const _viewForward = new THREE.Vector3();

type CascadeLight = THREE.Object3D & { target: THREE.Object3D; shadow: THREE.DirectionalLightShadow };

export class SunCascades extends CSMShadowNode {
  /** カメラから見ている物までの距離（m）。描画ループが毎 frame 入れる。 */
  subjectDistanceM = 0;
  /** 段に分けて描くか。false のときは `focus` を中心にした1枚。描画ループが毎 frame 入れる。 */
  cascaded = false;
  /** 1枚で描くときの中心（電車の位置）。 */
  readonly focus = new THREE.Vector3();
  private readonly viewCamera: THREE.PerspectiveCamera;
  private mapSizes: readonly number[];
  private splitKey = "";
  private splitSubjectM = MIN_SUBJECT_M;
  private frame = 0;
  /** 段ごとに、最後に描いたときのカメラの位置と向き。 */
  private readonly drawnFrom = Array.from({ length: SUN_CASCADE_COUNT }, () => ({ position: new THREE.Vector3(Infinity, 0, 0), forward: new THREE.Vector3() }));

  constructor(light: THREE.DirectionalLight, viewCamera: THREE.PerspectiveCamera, mapSizes: readonly number[]) {
    super(light as never, { cascades: SUN_CASCADE_COUNT, mode: "custom", lightMargin: LIGHT_MARGIN_M });
    this.viewCamera = viewCamera;
    this.mapSizes = mapSizes;
    this.customSplitsCallback = (_cascades, _near, far, breaks) => {
      if (!this.cascaded) {
        breaks.push(1, 1, 1);
        return;
      }
      for (const breakM of sunCascadeBreaksM(this.splitSubjectM, this.viewCamera.far)) breaks.push(Math.min(1, breakM / far));
    };
  }

  /** 段ごとの影マップの大きさ（画質で替わる）。影マップは次に描くときに大きさを合わせる。 */
  setMapSizes(mapSizes: readonly number[]) {
    this.mapSizes = mapSizes;
    this.cascadeLights().forEach((light, i) => light.shadow.mapSize.set(mapSizes[i], mapSizes[i]));
  }

  /** 電車を中心にした1枚の影に、この球が入るか（俯瞰のほかの視点）。前のコマの太陽の向きで見る。 */
  covers({ center, radius }: THREE.Sphere): boolean {
    _centre.copy(center).sub(this.focus).applyMatrix4(_lightOrientationInverse);
    return Math.max(Math.abs(_centre.x), Math.abs(_centre.y)) <= SINGLE_SHADOW_HALF_M + radius;
  }

  private cascadeLights() {
    return this.lights as unknown as CascadeLight[];
  }

  // 段の割り振りは、最初にこの影を描いたカメラで決まる。後処理の描き直しや焼き込みの
  // カメラに取られないよう、描くカメラを渡す。
  _init(builder: { renderer: unknown }) {
    const init = (CSMShadowNode.prototype as unknown as { _init(this: CSMShadowNode, builder: object): void })._init;
    init.call(this as never, { camera: this.viewCamera, renderer: builder.renderer });
    this.setMapSizes(this.mapSizes);
    for (const node of (this as unknown as { _shadowNodes: ShadowRenderTargetOwner[] })._shadowNodes) narrowShadowTargets(node);
  }

  /**
   * 材質に `sunTintNode` があれば、日の光にその色を掛ける（nodeMaterialHooks.ts の applySunTintNodes）。影の値は
   * 日の光の色に掛かるので、日陰と、空からの光には効かない。段の外（影を描かない遠く）にも同じに効く。
   */
  setup(builder: unknown) {
    const shadow = (CSMShadowNode.prototype as unknown as { setup(this: CSMShadowNode, builder: unknown): { mul(node: unknown): unknown } }).setup.call(this, builder);
    const tint = (builder as { material?: { sunTintNode?: unknown } }).material?.sunTintNode;
    return (tint ? shadow.mul(tint) : shadow) as never;
  }

  updateBefore(): undefined {
    const camera = this.viewCamera;
    const subjectM = quantizeSubjectM(this.subjectDistanceM);
    const key = `${this.cascaded}|${camera.near}|${camera.fov}|${camera.aspect}|${camera.zoom}|${subjectM}`;
    const resplit = key !== this.splitKey;
    if (resplit) {
      this.splitKey = key;
      this.splitSubjectM = subjectM;
      this.maxFar = this.cascaded ? sunCascadeBreaksM(subjectM, camera.far)[SUN_CASCADE_COUNT - 1] : camera.far;
      this.updateFrustums();
    }

    const light = this.light as unknown as THREE.DirectionalLight;
    _direction.subVectors(light.target.position, light.position).normalize();
    // 影カメラは lookAt で向くので、同じ組み方の軸で画素に合わせる。
    _lightOrientation.lookAt(light.position, light.target.position, UP);
    _lightOrientationInverse.copy(_lightOrientation).invert();
    _cameraToLight.multiplyMatrices(_lightOrientationInverse, camera.matrixWorld);
    camera.getWorldDirection(_viewForward);
    this.frame += 1;

    this.cascadeLights().forEach((cascade, i) => {
      if (cascade.parent === null) light.parent?.add(cascade.target, cascade);
      if (!this.cascaded) {
        if (i === 0) this.placeSingle(cascade);
        else cascade.shadow.autoUpdate = cascade.shadow.needsUpdate = false;
        return;
      }
      const shadow = cascade.shadow;
      const shadowCamera = shadow.camera;
      this.frustums[i].toSpace(_cameraToLight, _sliceInLight);
      _box.makeEmpty();
      for (let j = 0; j < 4; j += 1) {
        _box.expandByPoint(_sliceInLight.vertices.near[j]);
        _box.expandByPoint(_sliceInLight.vertices.far[j]);
      }
      const texelM = (shadowCamera.right - shadowCamera.left) / shadow.mapSize.width;
      _box.getCenter(_centre);
      _centre.x = Math.round(_centre.x / texelM) * texelM;
      _centre.y = Math.round(_centre.y / texelM) * texelM;
      _centre.z = _box.max.z + this.lightMargin;
      const far = Math.ceil((this.lightMargin + _box.max.z - _box.min.z + 1) / FAR_STEP_M) * FAR_STEP_M;
      if (shadowCamera.far !== far || shadowCamera.near !== 0.5) {
        shadowCamera.near = 0.5;
        shadowCamera.far = far;
        shadowCamera.updateProjectionMatrix();
      }
      shadow.normalBias = Math.max(BASE_NORMAL_BIAS_M, texelM);
      const drawn = this.drawnFrom[i];
      const due = this.frame % CASCADE_PERIOD[i] === CASCADE_PHASE[i]
        || resplit
        || drawn.position.distanceTo(camera.position) > REDRAW_MOVE_FRACTION * (shadowCamera.right - shadowCamera.left)
        || drawn.forward.dot(_viewForward) < REDRAW_TURN_COS;
      shadow.autoUpdate = false;
      if (due) {
        shadow.needsUpdate = true;
        drawn.position.copy(camera.position);
        drawn.forward.copy(_viewForward);
      }
      _centre.applyMatrix4(_lightOrientation);
      cascade.position.copy(_centre);
      cascade.target.position.copy(_centre).add(_direction);
      // 場面の行列はこの前に組み終わっている（描画ループの updateMatrixWorld）。
      cascade.updateMatrixWorld();
      cascade.target.updateMatrixWorld();
    });
    return undefined;
  }

  /** 手前の段を、`focus` を中心にした±75 mの1枚として置く。毎 frame 描く。 */
  private placeSingle(cascade: CascadeLight) {
    const shadow = cascade.shadow;
    const shadowCamera = shadow.camera;
    if (shadowCamera.right !== SINGLE_SHADOW_HALF_M || shadowCamera.far !== SINGLE_FAR_M || shadowCamera.near !== SINGLE_NEAR_M) {
      shadowCamera.left = shadowCamera.bottom = -SINGLE_SHADOW_HALF_M;
      shadowCamera.right = shadowCamera.top = SINGLE_SHADOW_HALF_M;
      shadowCamera.near = SINGLE_NEAR_M;
      shadowCamera.far = SINGLE_FAR_M;
      shadowCamera.updateProjectionMatrix();
    }
    const texelM = (2 * SINGLE_SHADOW_HALF_M) / shadow.mapSize.width;
    _centre.copy(this.focus).applyMatrix4(_lightOrientationInverse);
    _centre.x = Math.round(_centre.x / texelM) * texelM;
    _centre.y = Math.round(_centre.y / texelM) * texelM;
    _centre.z += SINGLE_SUN_DISTANCE_M;
    shadow.normalBias = BASE_NORMAL_BIAS_M;
    shadow.autoUpdate = false;
    shadow.needsUpdate = true;
    _centre.applyMatrix4(_lightOrientation);
    cascade.position.copy(_centre);
    cascade.target.position.copy(_centre).add(_direction);
    cascade.updateMatrixWorld();
    cascade.target.updateMatrixWorld();
  }
}
