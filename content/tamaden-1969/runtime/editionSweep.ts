// @ts-nocheck -- nodePostProcessing.ts と同じ理由（three の TSL の型定義が MRT の texture node を表しきれない）。
// 正しさは画で確かめる。
//
// 年代の切り替えの余韻。世界は押したその場で入れ替わり（createScene の changeEdition）、ここでは
// 新しい街の画に、後処理で色を付ける。描き終えた1枚の色・深度・法線を読むだけで、描く物・描く先・
// メモリは増えない。切り替えていないあいだは、if で計算を丸ごと飛ばす。
//
// 前は霧で一度隠していた（2026-12-04〜26）。霧は1コマ最大 1/30 秒しか進まず、入れ替えは時計で
// 0.1 秒だったので、遅い端末では満ちる前に新しい街がのぞき、見えない間も延びた。前後のあいだに
// 無地を挟むと、何が変わったかも見つけにくい。採らなかった形は 作業のノート（公開していない）。
//
// 見せ方は3つ（editionStyle.ts）。どれも、自分の電車と運転台には掛けない。
import * as THREE from "three";
import { Fn, If, abs, clamp, dot, float, fract, ivec2, length, log2, max, min, mix, perspectiveDepthToViewZ, screenCoordinate, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { MeshNormalNodeMaterial } from "three/webgpu";
import { EDITION_STYLES, TRAM_DRAWING, currentEditionStyle, type EditionStyleId } from "./editionStyle.ts";

export const EDITION_SWEEP = {
  /** 1コマで進める時間の上限（秒）。長いコマの直後に余韻を飛ばさない。遅い端末でも長さはほぼ同じ。 */
  maxStepS: 0.12,
  /**
   * 街がそろうのを、始めの画で待つ上限（秒）。これを過ぎたら、そろっていなくても進める。届かないタイルを
   * 取り直すのは 0.75 秒より後なので（tileStreamer.ts）、それより長く待っても得が無い。
   */
  maxHoldS: 0.7,
  /** 自分の電車として色を変えない範囲：軸の線分からの水平の距離と、中心から線分の端まで（m）。
   *  端の丸みが車体の前後の端（中心から約 10.5 m）に来る。 */
  trainRadiusM: 1.6,
  trainHalfLengthM: 9,
  /** くぐる境目が現れる所（目からの距離、m）。目が高いとき（俯瞰）は、目の高さの倍数の方が遠ければそちら。 */
  gateFarM: 220,
  gateFarPerHeight: 6,
};

/** 読み込みの幕が開くとき：図面のまま幕が薄れるのを待ち（globals.css の .loading-screen、0.6 秒）、ゆっくり実物になる。 */
export const OPENING = { style: "drawing", delayS: 0.6, seconds: 1.8 } as const;

/** 待つ時間に、1コマで数える上限（秒）。隠れていたタブから戻ったコマで、待ちを使い切らない。 */
const MAX_WAIT_STEP_S = 0.25;

/** 余韻の進み（0〜1）を持つ時計。three を使わない。 */
export function createSweepClock({ maxStepS, maxHoldS }: { maxStepS: number; maxHoldS: number }) {
  let elapsedS = -1;
  let heldS = 0;
  let lastMs = 0;
  let seconds = 1;
  let fresh = false;
  let delayS = 0;
  return {
    /** `waitS`：始めの画で、必ず待つ時間（秒）。 */
    start(lengthS: number, nowMs: number, waitS = 0) {
      delayS = waitS;
      elapsedS = 0;
      heldS = 0;
      lastMs = nowMs;
      seconds = lengthS;
      fresh = true;
    },
    /**
     * 1コマ進める。返すのは進み（0〜1）、終わっていれば null。押した直後のコマは、必ず始めの画を出す。
     * `waiting`：街がまだ出そろっていない。始めの画のまま待つ。
     */
    advance(nowMs: number, waiting: boolean): number | null {
      if (elapsedS < 0) return null;
      const step = Math.max(0, (nowMs - lastMs) / 1000);
      lastMs = nowMs;
      if (fresh) {
        fresh = false;
        return 0;
      }
      if (delayS > 0) {
        delayS -= Math.min(MAX_WAIT_STEP_S, step);
        return 0;
      }
      if (waiting && elapsedS === 0 && heldS < maxHoldS) {
        heldS += Math.min(MAX_WAIT_STEP_S, step);
        return 0;
      }
      elapsedS += Math.min(maxStepS, step);
      if (elapsedS >= seconds) {
        elapsedS = -1;
        return null;
      }
      return elapsedS / seconds;
    },
    stop() { elapsedS = -1; },
  };
}

const asinh2 = (value: number) => Math.asinh(value) / Math.LN2;

/**
 * くぐる境目の始まりと終わり（目からの前後の距離を、目の高さで割った asinh）。画面の四隅が見ている
 * 地面のいちばん奥と手前から決める。運転席では窓の下の端、俯瞰では画面の下の端で終わるので、
 * どの視点でも、余韻の時間いっぱいを使って画面を通り抜ける。
 */
export function gateRange(corners: ReadonlyArray<{ x: number; y: number; z: number }>, axis: { x: number; z: number }, eyeHeightM: number) {
  const farM = Math.max(EDITION_SWEEP.gateFarM, eyeHeightM * EDITION_SWEEP.gateFarPerHeight);
  let nearest = farM;
  let farthest = -farM;
  for (const ray of corners) {
    const along = ray.x * axis.x + ray.z * axis.z;
    const reach = ray.y < 0 ? Math.min(farM, eyeHeightM / -ray.y) : farM;
    nearest = Math.min(nearest, along * reach);
    farthest = Math.max(farthest, along * reach);
  }
  return { from: asinh2(farthest / eyeHeightM) + 0.2, to: asinh2(nearest / eyeHeightM) - 0.4 };
}

export function createEditionSweep() {
  const active = uniform(0);
  /** 進み（0〜1）。 */
  const progress = uniform(0);
  const style = uniform(0);
  /** 行き先が1969年なら1。光の色と紙の色に使う。 */
  const to1969 = uniform(1);
  const gateFront = uniform(0);
  const gateSign = uniform(1);
  const eyeHeight = uniform(4);
  /** 1 なら、街ではなく自分の電車だけに掛ける。 */
  const onlyTrain = uniform(0);
  const tanNow = uniform(new THREE.Vector2(1, 1));
  const nearNow = uniform(0.22);
  const farNow = uniform(1000);
  const eyeNow = uniform(new THREE.Vector3());
  const turnNow = uniform(new THREE.Matrix3());
  const trainNow = uniform(new THREE.Vector3());
  const trainAxisNow = uniform(new THREE.Vector3(0, 0, 1));
  const axis = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const drawingSize = new THREE.Vector2();
  const clock = createSweepClock(EDITION_SWEEP);
  const STYLE_INDEX: Record<EditionStyleId, number> = { gate: 0, drawing: 1, ring: 2 };

  const luma = (c) => dot(c, vec3(0.2126, 0.7152, 0.0722));

  /**
   * 自分の電車だけの線画。2025年版の電車は、玉電ビルの膜の中にいる。膜は場面の深度を自分の面で書き替えるので、
   * 場面の深度と法線からは電車の形が読めない。電車だけを別に描いた1枚（drawTrain）を型にする。
   */
  const tramNormal = new MeshNormalNodeMaterial();
  tramNormal.fog = false;
  const tramTarget = new THREE.RenderTarget(1, 1, { depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
  const tramNormalNode = texture(tramTarget.texture);
  const tramDepthNode = texture(tramTarget.depthTexture);
  const tramDrawing = (color) => {
    const at = uv();
    const size = ivec2(tramDepthNode.size(0)).toVar();
    const here = ivec2(at.mul(vec2(size))).toVar();
    const w = max(float(size.y).div(900).round(), 1).toInt();
    const near = (dx, dy) => here.add(ivec2(w.mul(dx), w.mul(dy))).clamp(ivec2(0), size.sub(1));
    const depthAt = (dx, dy) => tramDepthNode.load(near(dx, dy)).r;
    const normalAt = (dx, dy) => tramNormalNode.load(near(dx, dy)).rgb;
    const depth = depthAt(0, 0).toVar();
    const onTrain = depth.lessThan(0.9999999).select(float(1), float(0));
    const viewZ = perspectiveDepthToViewZ(depth, nearNow, farNow).negate().toVar();
    const ray = vec3(vec2(at.x.mul(2).sub(1), at.y.mul(-2).add(1)).mul(tanNow), -1);
    const world = eyeNow.add(turnNow.mul(ray).mul(viewZ));
    // 前の端（0）から後ろの端（1）へ、実物になる。
    const alongTrain = dot(world.sub(trainNow), trainAxisNow).mul(gateSign).div(10.5).mul(-0.5).add(0.5);
    const front = progress.mul(1.12).sub(0.02);
    const passed = smoothstep(front.sub(0.07), front, alongTrain).oneMinus().toVar();
    const band = passed.mul(passed.oneMinus()).mul(4);
    const zAt = (dx, dy) => perspectiveDepthToViewZ(depthAt(dx, dy), nearNow, farNow).negate();
    const step2 = abs(zAt(1, 0).add(zAt(-1, 0)).sub(viewZ.mul(2))).add(abs(zAt(0, 1).add(zAt(0, -1)).sub(viewZ.mul(2)))).div(max(viewZ, 0.5));
    const turn = length(normalAt(1, 0).sub(normalAt(-1, 0))).add(length(normalAt(0, 1).sub(normalAt(0, -1))));
    const ink = max(smoothstep(0.02, 0.08, step2), smoothstep(0.25, 0.8, turn)).mul(0.9);
    const paper = vec3(0.42, 0.48, 0.55).mul(clamp(luma(color.rgb).mul(1.2), 0, 1).mul(0.35).add(0.72));
    const drawn = mix(mix(paper, vec3(0.05, 0.07, 0.1), ink), color.rgb, passed).add(vec3(0.72, 0.94, 1.18).mul(band).mul(0.04));
    return mix(color.rgb, drawn, onTrain);
  };
  /** 電車のガラス。型に描くと窓が面でふさがり、図面から窓が消える。 */
  let glass: THREE.Object3D[] | null = null;
  const glassOf = (focus: THREE.Object3D) => {
    const found: THREE.Object3D[] = [];
    focus.traverse((object) => {
      const material = (object as THREE.Mesh).material;
      if (material && !Array.isArray(material) && (material.transparent || (material as THREE.MeshPhysicalMaterial).transmission > 0)) found.push(object);
    });
    return found;
  };
  /** 場面から自分の電車だけを、`tramTarget` に描く。線画のあいだだけ画面の大きさにし、終わったら手放す。 */
  const drawTrain = (renderer, scene: THREE.Scene, camera: THREE.Camera, focus: THREE.Object3D | null) => {
    if (active.value < 0.5 || onlyTrain.value < 0.5 || !focus) {
      if (tramTarget.width > 1) { tramTarget.setSize(1, 1); glass = null; }
      return;
    }
    const { x, y } = renderer.getDrawingBufferSize(drawingSize);
    if (tramTarget.width !== x || tramTarget.height !== y) tramTarget.setSize(x, y);
    glass ??= glassOf(focus);
    const others = [...scene.children.filter((child) => child !== focus), ...glass].filter((child) => child.visible);
    const before = { target: renderer.getRenderTarget(), mrt: renderer.getMRT(), background: scene.background, override: scene.overrideMaterial, shadows: renderer.shadowMap.enabled };
    for (const child of others) child.visible = false;
    scene.background = null;
    scene.overrideMaterial = tramNormal;
    renderer.shadowMap.enabled = false;
    renderer.setMRT(null);
    renderer.setRenderTarget(tramTarget);
    renderer.render(scene, camera);
    renderer.setRenderTarget(before.target);
    renderer.setMRT(before.mrt);
    renderer.shadowMap.enabled = before.shadows;
    scene.overrideMaterial = before.override;
    scene.background = before.background;
    for (const child of others) child.visible = true;
  };

  /**
   * 場面の色（AO のあと、bloom の前）に余韻を掛ける。`sceneNormal` は、法線を描かないとき（AO を切ったとき）は
   * null。そのときの図面は、奥行きの線だけで描く。
   */
  const blend = (color, sceneColor, sceneDepth, sceneNormal) => Fn(() => {
    const out = color.toVar();
    If(active.greaterThan(0.5).and(onlyTrain.greaterThan(0.5)), () => {
      out.assign(vec4(tramDrawing(color), color.a));
    }).ElseIf(active.greaterThan(0.5), () => {
      // 画面の位置（uv は上が 0）から、カメラの座標での視線（上が正）。
      const at = uv();
      const ray = vec3(vec2(at.x.mul(2).sub(1), at.y.mul(-2).add(1)).mul(tanNow), -1).toVar();
      const rayLength = length(ray);
      // 大きさは色の画から取る（WebGPU の深度は MSAA のままで、大きさの聞き方が違う）。
      const size = ivec2(sceneColor.size(0)).toVar();
      const here = ivec2(at.mul(vec2(size))).toVar();
      const near = (dx, dy) => here.add(ivec2(dx, dy)).clamp(ivec2(0), size.sub(1));
      const depthAt = (dx, dy) => sceneDepth.load(near(dx, dy)).r;
      const depth = depthAt(0, 0).toVar();
      const sky = depth.greaterThanEqual(0.9999999).toVar();
      const viewZ = perspectiveDepthToViewZ(depth, nearNow, farNow).negate().toVar();
      const toward = turnNow.mul(ray.div(rayLength)).toVar();
      const world = eyeNow.add(toward.mul(viewZ).mul(rayLength)).toVar();
      const noise = fract(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))).mul(52.9829189));
      // 自分の電車の軸（前後の端までの線分）からの水平の距離。
      const fromTrain = vec3(world.x.sub(trainNow.x), 0, world.z.sub(trainNow.z)).toVar();
      const along = clamp(dot(fromTrain, trainAxisNow), -EDITION_SWEEP.trainHalfLengthM, EDITION_SWEEP.trainHalfLengthM);
      const offTrain = smoothstep(EDITION_SWEEP.trainRadiusM, EDITION_SWEEP.trainRadiusM + 0.3, length(fromTrain.sub(trainAxisNow.mul(along))));

      const bright = luma(color.rgb).toVar();
      // 色の抜けた街。空の青みをわずかに残す。
      const drained = vec3(bright).mul(vec3(0.95, 1.0, 1.07));
      // 境目の光。1969年へは暖かく、2025年へは冷たく。
      const glow = mix(vec3(0.72, 0.94, 1.18), vec3(1.25, 0.92, 0.5), to1969);
      const result = color.rgb.toVar();

      If(style.lessThan(0.5), () => {
        // くぐる：線路に直角な境目が、線路の先から来て目の横を抜ける。先は新しい年代の色、手前は色が抜けている。
        const ahead = dot(world.sub(eyeNow), trainAxisNow).mul(gateSign).div(eyeHeight);
        const groundKey = ahead.sign().mul(log2(abs(ahead).add(ahead.mul(ahead).add(1).sqrt())));
        // 空は、地平から頭の上へ順に。
        const key = sky.select(mix(float(3.2), float(6.6), clamp(toward.y.oneMinus(), 0, 1)), groundKey);
        const inside = smoothstep(gateFront.sub(0.45), gateFront.add(0.2), key.add(noise.sub(0.5).mul(0.12)));
        const rim = inside.mul(inside.oneMinus()).mul(4).mul(sky.select(float(0.25), float(1)));
        // 日陰（2025年の高架の下）でも境目が見えるように、明るさに少しだけ光を足す。
        result.assign(mix(drained.mul(0.84), color.rgb, inside).add(glow.mul(rim).mul(bright.mul(0.28).add(0.035))));
      }).Else(() => {
        // 図面・サークル：電車から外へ（水平の距離の対数）。空はいちばん遠い所とする。
        const reach = sky.select(float(9), min(log2(length(fromTrain).div(4).add(1)), 8.6)).add(noise.sub(0.5).mul(0.25));
        const front = progress.mul(10.2).sub(0.4);
        const passed = smoothstep(front.sub(0.7), front, reach).oneMinus().toVar();
        const band = passed.mul(passed.oneMinus()).mul(4);
        If(style.lessThan(1.5), () => {
          // 図面：面の向きが変わる所と、奥行きが飛ぶ所に線を引く。線の幅は、画面の高さに合わせる。
          const w = max(float(size.y).div(900).round(), 1).toInt();
          const zAt = (dx, dy) => perspectiveDepthToViewZ(depthAt(w.mul(dx), w.mul(dy)), nearNow, farNow).negate();
          const step2 = abs(zAt(1, 0).add(zAt(-1, 0)).sub(viewZ.mul(2))).add(abs(zAt(0, 1).add(zAt(0, -1)).sub(viewZ.mul(2)))).div(max(viewZ, 0.5));
          let edge = smoothstep(0.02, 0.08, step2);
          if (sceneNormal) {
            const n = (dx, dy) => sceneNormal.load(near(w.mul(dx), w.mul(dy))).rgb;
            edge = max(edge, smoothstep(0.25, 0.8, length(n(1, 0).sub(n(-1, 0))).add(length(n(0, 1).sub(n(0, -1))))));
          }
          const ink = edge.mul(sky.select(float(0), float(1))).mul(float(0.9).sub(smoothstep(40, 400, min(viewZ, 400)).mul(0.65)));
          const paper = mix(vec3(0.42, 0.48, 0.55), vec3(0.56, 0.54, 0.48), to1969).mul(clamp(bright.mul(1.2), 0, 1).mul(0.35).add(0.72));
          result.assign(mix(mix(paper, vec3(0.05, 0.07, 0.1), ink), color.rgb, passed).add(glow.mul(band).mul(0.04)));
        }).Else(() => {
          // サークル：色の抜けた街を輪が走り、通ったあとに色が残る。
          result.assign(mix(drained, color.rgb, passed).add(glow.mul(band).mul(sky.select(float(0.04), float(0.5))).mul(bright.add(0.22))));
        });
      });
      out.assign(vec4(mix(color.rgb, result, offTrain), color.a));
    });
    return out;
  })();

  /** 余韻を始める。世界を入れ替える直前に呼ぶ。 */
  const begin = (camera: THREE.Camera, focus: THREE.Object3D | null, historical: boolean, opening: typeof OPENING | typeof TRAM_DRAWING | null = null) => {
    // 正投影（車体検査）では、余韻なしで替える。
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera || !focus) return;
    const id = opening?.style ?? currentEditionStyle();
    style.value = STYLE_INDEX[id];
    to1969.value = historical ? 1 : 0;
    onlyTrain.value = opening && "onlyTrain" in opening ? 1 : 0;
    // 境目が来る向き。客席の真横でも途中で入れ替わらないよう、押した時の向きで決めておく。
    axis.setFromMatrixColumn(focus.matrixWorld, 2);
    const forward = corner.set(0, 0, -1).transformDirection(camera.matrixWorld);
    gateSign.value = forward.x * axis.x + forward.z * axis.z < 0 ? -1 : 1;
    // 電車を前から見ているので、手前の端は視線と逆の側。
    if (onlyTrain.value) gateSign.value *= -1;
    clock.start(opening?.seconds ?? EDITION_STYLES[id].seconds, performance.now(), opening?.delayS);
  };

  /** 毎コマ、描く前に呼ぶ。`waiting`：初めて組む街が、まだ出そろっていない。 */
  const update = (camera: THREE.Camera, focus: THREE.Object3D | null, waiting: boolean) => {
    const perspective = camera as THREE.PerspectiveCamera;
    if (!perspective.isPerspectiveCamera || !focus) clock.stop();
    const at = clock.advance(performance.now(), waiting);
    active.value = at === null ? 0 : 1;
    if (at === null) return;
    progress.value = at;
    tanNow.value.set(1 / perspective.projectionMatrix.elements[0], 1 / perspective.projectionMatrix.elements[5]);
    nearNow.value = perspective.near;
    farNow.value = perspective.far;
    eyeNow.value.setFromMatrixPosition(perspective.matrixWorld);
    turnNow.value.setFromMatrix4(perspective.matrixWorld);
    trainNow.value.setFromMatrixPosition(focus!.matrixWorld);
    // 電車を隠しているあいだ（openingFilm.ts）は、よける所も無い。
    if (!focus!.visible) trainNow.value.x += 1e5;
    // 車両の前後の軸は、自分の座標の Z（articulatedUnit.ts）。
    axis.setFromMatrixColumn(focus!.matrixWorld, 2).setY(0);
    if (axis.lengthSq() > 1e-6) trainAxisNow.value.copy(axis.normalize());
    eyeHeight.value = Math.max(4, eyeNow.value.y - trainNow.value.y);
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y]) => (
      new THREE.Vector3(x * tanNow.value.x, y * tanNow.value.y, -1).normalize().applyMatrix3(turnNow.value)
    ));
    const signed = { x: trainAxisNow.value.x * gateSign.value, z: trainAxisNow.value.z * gateSign.value };
    const { from, to } = gateRange(corners, signed, eyeHeight.value);
    gateFront.value = from + (to - from) * at;
  };

  return { blend, begin, update, drawTrain, running: () => active.value > 0.5 };
}
