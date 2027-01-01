// @ts-nocheck -- three の TSL の型定義は、attribute や uniformArray の要素の swizzle（.xz など）を
// 表せない。式の正しさは型ではなく画で確かめる（tests と比較画像）。
// 差し込み（TSL）。材質のノード（colorNode・roughnessNode・positionNode・maskNode・outputNode）で
// 書く。WebGPU でも WebGL2 経路でも同じノードが効く。式は、2026-10-31 に消した旧来の WebGL 版
// （onBeforeCompile の GLSL）から写して、並べた画で合わせたもの。
//
// WebGPURenderer は MeshStandardMaterial などを組み立てるときに NodeMaterial へ
// 写し替える。そのとき元の材質の持ち物を全部写すので、ここで元の材質に置いた
// ノードがそのまま効く（three/src/renderers/common/nodes/NodeLibrary.js `fromMaterial`）。
//
// ただし、組んだシェーダを使い回す鍵（RenderObject.getMaterialCacheKey）は、元の材質の上で作られ、
// 元の材質に置いたノードは中身によらず `{}` としか数えない。旗（map の有無・side・alphaToCoverage など）
// が同じ材質どうしは同じ鍵になり、先に組んだ方のシェーダで描かれる。2026-12-01 に、首都高の桁の床と
// 壁が、先に組んだ路面のシェーダ（車体の中を抜くだけで、視線の筒を持たない）で描かれていた。読み込みの
// 順で起きたり起きなかったりする。そこで差し込むたびに `keyByNodes` で、差し込みの名前と、シェーダの
// 中身を決める値（定数・材質ごとに読むテクスチャや uniform）を、材質の鍵へ足す。
// 重ねる順番は、各ノードが前のノードを読んで包むので、上書きで片方が消えることがない（GLSL 版では、
// era growth が窓割りを上書きして 2025年の建物に窓割りも霧も載っていなかった）。
import type * as THREE from "three";
import {
  Fn, If, Loop, abs, fract, attribute, clamp, cross, dFdx, dFdy, float, floor, frontFacing, max, min, mix, normalGeometry, normalView, sin, uv,
  positionGeometry, positionView, positionWorld, reference, materialReference, screenCoordinate, smoothstep, step, texture,
  uniform, uniformArray, vec2, vec3, vec4, materialColor, materialEmissive, materialRoughness, normalMap, output, cameraPosition, exp, fwidth, materialOpacity, diffuseColor, vertexColor,
  modelWorldMatrixInverse, positionLocal, faceDirection, varyingProperty,
} from "three/tsl";
import { CustomBlending, Line2NodeMaterial, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor } from "three/webgpu";
import { bayer16 } from "three/examples/jsm/tsl/math/Bayer.js";

type ValueHolder<T> = { value: T };
type NodeMaterialProps = {
  colorNode?: unknown; normalNode?: unknown; emissiveNode?: unknown; roughnessNode?: unknown; positionNode?: unknown; maskNode?: unknown; maskShadowNode?: unknown; outputNode?: unknown; opacityNode?: unknown;
  needsUpdate: boolean;
};
const nodes = (material: THREE.Material) => material as THREE.Material & NodeMaterialProps;

/** `{ value }` の入れ物をそのまま共有する uniform（TrainSimulator.tsx の portalUniforms など）。値は毎回描く前に読む。 */
const ref = <T>(holder: ValueHolder<T>, type: "float" | "vec3" | "vec4" | "color") => reference("value", type, holder);

const hookKeys = new WeakMap<THREE.Material, string[]>();

/**
 * 差し込みを、シェーダを使い回す鍵（customProgramCacheKey）へ足す（頭の注）。`part` には、差し込みの
 * 名前と、シェーダの中身を決める値をすべて入れる。同じ `part` の並びを持つ材質どうしは同じシェーダを
 * 使い回すので、材質ごとに違う物を読む差し込み（その材質の map、材質ごとの uniform）は、その物の id も
 * 入れる。ノードの番号（three の既定の鍵）で分けると、同じ形の材質まで別々に組むことになり、起動の
 * warm が 124 ms から 2.9 s に延びた（2026-12-01）。差し込んだあとに必ず呼ぶ。
 */
function keyByNodes(material: THREE.Material, part: string) {
  nodes(material).needsUpdate = true;
  const parts = hookKeys.get(material);
  if (parts) {
    parts.push(part);
    return;
  }
  hookKeys.set(material, [part]);
  const base = material.customProgramCacheKey;
  material.customProgramCacheKey = function customProgramCacheKey(this: THREE.Material) {
    return `${base.call(this)}|${hookKeys.get(this)?.join("|") ?? ""}`;
  };
}

// ---- 頂点の明るさを、自分で光る色にも掛ける -------------------------------------------

/**
 * 頂点の色を、自分で光る色（emissive）にも掛ける。three の `vertexColors` は光を受ける色にしか掛からない。
 * デハ200の車内の塗りは、明るさのほとんどが自分で光る色（INTERIOR_FILL_INTENSITY）なので、薄い段の縁の
 * 明るさ（deha200Relief.ts）を頂点の色で持っても、そのままでは画に出ない。頂点の色の無い geometry では 1。
 */
export function applyVertexShadeNodes(material: THREE.Material) {
  nodes(material).emissiveNode = materialEmissive.mul(vertexColor().rgb);
  keyByNodes(material, "vertex-shade");
  return material;
}

// ---- パンタグラフの上げ下げ（deha200Pantograph.ts） ------------------------------------

/**
 * 頂点を、下げた姿（属性 `lowered`＝高さ・レール方向の差）へ `loweringOf`（0＝上げた姿、1＝下げた姿）だけ動かす。
 * 割合は描く物ごとに読むので、自列車と対向列車が1つの材質と形を分け合ったまま、別々の高さになる。影も同じ頂点で描く。
 */
export function applyPantographPoseNodes(material: THREE.Material, loweringOf: (object: THREE.Object3D) => number) {
  const amount = uniform(0).onObjectUpdate(({ object }) => loweringOf(object));
  const offset = attribute("lowered", "vec2").mul(amount);
  nodes(material).positionNode = positionLocal.add(vec3(0, offset.x, offset.y));
  keyByNodes(material, "pantograph-pose");
  return material;
}

// ---- 車内の画素の印（vehicleLookMask.ts） -----------------------------------------------

/**
 * 車内の画素の印にする、場面の色の α の大きさ。街の α は不透明な所で 1、混ぜた所でも 1 の近く。
 * 縁の画素（MSAA）では、車内の覆いの割合だけ大きくなる。
 */
export const INTERIOR_ALPHA = 64;
/** 街の α とみなす上限。ここから INTERIOR_ALPHA までを 0〜1 と読む。 */
const CITY_ALPHA_MAX = 2;

/** 印を付けた部品（`userData.lookMaskInterior`）だけ α を大きくする。材質は対向列車と共有しているので、描く物ごとに読む。 */
const interiorAlpha = uniform(1).onObjectUpdate(({ object }) => (object.userData.lookMaskInterior ? INTERIOR_ALPHA : 1));

/** 車内の材質に、印の α を書かせる。色は変えない。 */
export function applyInteriorAlphaNodes(material: THREE.Material) {
  const base = vec4((nodes(material).outputNode as never) ?? output);
  nodes(material).outputNode = vec4(base.rgb, base.a.mul(interiorAlpha));
  keyByNodes(material, "interior-alpha");
  return material;
}

/** 場面の色の α から、車内の画素の割合（0〜1）を読む。 */
export const interiorFromAlpha = (alpha) => clamp(alpha.sub(CITY_ALPHA_MAX).div(INTERIOR_ALPHA - CITY_ALPHA_MAX), 0, 1);

// ---- 車内の肌：毛足のある布と、つやのある床 -------------------------------------------
//
// 車内の明るさは、ほとんどが自分で光る色（INTERIOR_FILL_INTENSITY）で、面の向きでも見る向きでも変わらない。
// 無地の面が1色のベタに見えるのはこのため。ここの2つは、その自分で光る色に、見る向きで変わる分を掛ける・足す。
// テクスチャも描く回数も増やさない（毛並みのむらの絵を渡したときだけ、布で1回読む）。

export interface VelvetNodeSpec {
  /** 面をかすめて見たときに足す明るさ（正面から見たときを 1 として、1 + grazingGain まで）。 */
  grazingGain: number;
  /** かすめる向きへの寄り方（大きいほど、縁だけが明るい）。 */
  grazingPower: number;
  /** 毛並みのむら（明るさの倍率、平均 0.5 が 1 倍）。uv はメートル。 */
  nap?: THREE.Texture | null;
  napStrength?: number;
}

/**
 * 毛足のある布（モケット）。毛は面に立っているので、正面から見ると毛の間の暗い底が見え、かすめて見ると
 * 毛の側面が光を返して明るい。座面の上と丸い鼻が、背ずりの正面より明るく見えるのはこのため。
 */
export function applyVelvetNodes(material: THREE.Material, spec: VelvetNodeSpec) {
  const base = nodes(material).emissiveNode ?? materialEmissive;
  const facing = clamp(normalView.normalize().dot(positionView.normalize().negate()), 0, 1);
  let gain = float(1).add(float(1).sub(facing).pow(spec.grazingPower).mul(spec.grazingGain));
  if (spec.nap) gain = gain.mul(float(1).add(texture(spec.nap, uv()).r.sub(0.5).mul(2 * (spec.napStrength ?? 1))));
  nodes(material).emissiveNode = base.mul(gain);
  keyByNodes(material, `velvet:${spec.grazingGain}:${spec.grazingPower}:${spec.nap ? `${spec.nap.id}:${spec.napStrength ?? 1}` : "-"}`);
  return material;
}

/**
 * 蛍光灯の管の、前後の区間。station は車体の先端からの距離（片側の列。左右とも同じ）。
 * 面の station は `tipDistanceM − |z|` で読む：z は車体の group の座標（連接の中心が 0）で、まとめて描く写し
 * （vehicleRenderMerge.ts）も、車内の部品（第2車体は group ごと 180°回してある）も、この式で同じ station になる。
 * 自分の原点で動く部品（戸板）には渡さない。渡さなければ、灯は車体の長さいっぱいに続く線として扱う。
 */
export interface LampTubeRuns {
  tipDistanceM: number;
  stations: Array<[number, number]>;
}

export interface LampShadeNodeSpec {
  /** 蛍光灯の列（車体の座標、左右対称）：中心からの距離と高さ。 */
  lampXM: number;
  lampYM: number;
  /** 灯のすぐそばで明るさが跳ねないよう、距離に足す長さ。 */
  softenM: number;
  /** 明るさを 1 とする所（壁の、この高さの点。法線は車内向きの水平）。ここの明るさは今の塗りのまま。 */
  referenceXM: number;
  referenceYM: number;
  /** 灯に向いていない面にも届く、まわりからの照り返しの割合（0〜1）。 */
  ambient: number;
  /** 効かせる強さ（0 で今のまま、1 で灯からの明るさそのまま）と、倍率の下限・上限。 */
  strength: number;
  min: number;
  max: number;
  /** 管の区間。あれば、管のある所と間・列の端の先で明るさが変わる。 */
  tubes?: LampTubeRuns;
}

/**
 * 壁と天井の明るさに、蛍光灯の列からの距離と面の向きを入れる。灯は左右2本の列の上に並ぶ線の光として扱い、
 * 線の光の明るさ（向きの余弦 ÷ 距離）を、壁の基準の点で 1 になるように割って、自分で光る色に掛ける。
 * 天井は灯のそばが明るく、壁は下へ行くほど、裾の丸みは下を向くほど暗くなる。塗りの色は変えない。
 * 管の区間（tubes）があれば、長さの限られた線の光の式（面から見た管の両端の向きの正弦の差）で、管の間と
 * 列の端の先を暗くする。基準は、客室の中ほどの管1本分（管と間）の平均。区間が無ければ、前後（z）にはよらない。
 * 座標は mesh の座標（車体の座標：x 左右、y レール面からの高さ）。面の法線は前後の成分を見ない。
 */
export function applyLampShadeNodes(material: THREE.Material, spec: LampShadeNodeSpec) {
  const base = nodes(material).emissiveNode ?? materialEmissive;
  const n = normalGeometry.mul(faceDirection).xy;
  const tubes = spec.tubes;
  const station = tubes ? float(tubes.tipDistanceM).sub(abs(positionLocal.z)) : null;
  const line = (x: number) => {
    const v = vec2(x, spec.lampYM).sub(positionLocal.xy);
    const d = v.length().add(spec.softenM);
    const planar = max(n.dot(v.normalize()), 0).div(d);
    if (!tubes || !station) return planar;
    // 切れ目のない線で 1。管の端までの前後の距離 a に対して a/√(d²+a²)（端の向きの正弦）の差の半分を足す。
    const dd = d.mul(d);
    const sine = (at: number) => { const a = float(at).sub(station); return a.mul(a.mul(a).add(dd).inverseSqrt()); };
    const covered = tubes.stations.reduce((sum, [from, to]) => sum.add(sine(to).sub(sine(from))), float(0)).mul(0.5);
    return planar.mul(covered);
  };
  const at = (px: number, py: number, nx: number, ny: number, stationM: number | null) => [spec.lampXM, -spec.lampXM].reduce((sum, x) => {
    const vx = x - px, vy = spec.lampYM - py, d = Math.hypot(vx, vy), soft = d + spec.softenM;
    const sine = (s: number) => (s - (stationM ?? 0)) / Math.hypot(soft, s - (stationM ?? 0));
    const covered = tubes && stationM !== null ? tubes.stations.reduce((c, [from, to]) => c + sine(to) - sine(from), 0) / 2 : 1;
    return sum + Math.max(0, (nx * vx + ny * vy) / d) / soft * covered;
  }, 0);
  let reference = at(spec.referenceXM, spec.referenceYM, -1, 0, null);
  if (tubes && tubes.stations.length > 1) {
    // 中ほどの管の始まりから、次の管の始まりまでの平均。
    const k = Math.floor((tubes.stations.length - 1) / 2);
    const from = tubes.stations[k][0], to = tubes.stations[k + 1][0], steps = 48;
    reference = 0;
    for (let i = 0; i < steps; i += 1) reference += at(spec.referenceXM, spec.referenceYM, -1, 0, from + (to - from) * (i + 0.5) / steps) / steps;
  }
  const lit = line(spec.lampXM).add(line(-spec.lampXM)).div(reference);
  const gain = clamp(mix(float(1), lit.mul(1 - spec.ambient).add(spec.ambient), spec.strength), spec.min, spec.max);
  nodes(material).emissiveNode = base.mul(gain);
  keyByNodes(material, `lamp-shade:${JSON.stringify(spec)}`);
  return material;
}

export interface WindowLightNodeSpec {
  /** 客窓の帯（車体の座標、左右対称）：壁の面の中心からの距離、ガラスの下と上の高さ。 */
  windowXM: number;
  windowBottomYM: number;
  windowTopYM: number;
  /** 太陽の向き（世界の座標、単位の長さ）。車体から見た左右は、シェーダが車体の向きから求める。 */
  sunDirection: readonly [number, number, number];
  /** 足す明るさ（窓の真下の座面の上で、自分で光る色の何倍を足すか）。 */
  strength: number;
  /** 太陽の側の窓を、反対の側よりどれだけ明るく扱うか（0 で左右同じ）。 */
  sunSideGain: number;
  /** 窓より上へ向かう光（地面の照り返し）の、下へ向かう光（空）に対する割合。 */
  upwardShare: number;
  /** 窓のすぐそばで明るさが跳ねないよう、距離に足す長さ。 */
  softenM: number;
  /** 外の光の色（蛍光灯の下の色に掛ける）。 */
  tint: readonly [number, number, number];
}

/**
 * 窓から入る外の光（空と街の照り返し）を、自分で光る色に足す（試し、2026-12-23）。客窓を、車体の長さいっぱいに続く
 * 左右2本の帯として扱い、帯の下・中・上の3本の線の光の明るさ（向きの余弦 ÷ 距離）を足す。窓と同じ壁の面には当たらず、
 * 窓の下の座面・向かいの壁・床が明るくなる。太陽の側の窓は少し強い。車体の向きはシェーダが mesh の行列から読むので、
 * 曲がれば左右の強さが移る。直射の日なた（窓の形の光）と、外の建物の陰は扱わない。窓の間の柱も作らない。
 * 座標は mesh の座標（車体の座標：x 左右、y レール面からの高さ）。
 */
export function applyWindowLightNodes(material: THREE.Material, spec: WindowLightNodeSpec) {
  const base = nodes(material).emissiveNode ?? materialEmissive;
  const n3 = normalGeometry.mul(faceDirection);
  // 車体から見た太陽の横の向き（+x の側にあれば正）。
  const sunLocalX = modelWorldMatrixInverse.mul(vec4(...spec.sunDirection, 0)).x;
  const ys = [spec.windowBottomYM, (spec.windowBottomYM + spec.windowTopYM) / 2, spec.windowTopYM];
  const side = (sign: number) => {
    const sum = ys.reduce((acc, y) => {
      const v = vec2(sign * spec.windowXM, y).sub(positionLocal.xy);
      const d = v.length();
      const dir = v.div(d.max(1e-3));
      // dir は面から窓への向き。窓が面より下にあれば（dir.y < 0）、届くのは上へ進む光＝地面の照り返しの分だけ。
      const share = mix(float(spec.upwardShare), float(1), smoothstep(-0.25, 0.25, dir.y));
      // 前後を向いた面（袖・仕切）にも、帯の光は斜めから届く。
      const facing = max(n3.xy.dot(dir), 0).add(abs(n3.z).mul(0.3));
      return acc.add(facing.mul(share).div(d.add(spec.softenM)));
    }, float(0));
    return sum.mul(float(1).add(clamp(sunLocalX.mul(sign), -1, 1).mul(spec.sunSideGain)));
  };
  // 基準：窓の真下 0.4 m・壁から 0.25 m の、上を向いた面（座面の上）で 1。
  const reference = ys.reduce((acc, y) => {
    const vx = 0.25, vy = y - (spec.windowBottomYM - 0.4), d = Math.hypot(vx, vy);
    return acc + (vy / d) / (d + spec.softenM);
  }, 0);
  const light = side(1).add(side(-1)).div(reference).mul(spec.strength);
  nodes(material).emissiveNode = base.add(materialEmissive.mul(vec3(...spec.tint)).mul(light));
  keyByNodes(material, `window-light:${JSON.stringify(spec)}`);
  return material;
}

export interface FloorGlossNodeSpec {
  /** 蛍光灯の列（車体の座標、左右対称）：中心からの距離と高さ、管の見かけの半幅、明るさ（自分で光る色と同じ尺）。 */
  lampXM: number;
  lampYM: number;
  lampHalfWidthM: number;
  lampLuminance: number;
  /** 客窓の帯：壁の面の中心からの距離、下と上の高さ、明るさ。 */
  windowXM: number;
  windowBottomYM: number;
  windowTopYM: number;
  windowLuminance: number;
  /** 正面から見たときの反射率と、映り込みのぼけ（映る物までの道のりに対する広がり。灯と窓で別に持つ）。 */
  f0: number;
  lampBlur: number;
  windowBlur: number;
  /** 管の区間。あれば、灯の映り込みが管ごとに分かれる（切れ目は、灯と同じぼけで埋まっていく）。 */
  tubes?: LampTubeRuns;
}

/**
 * つやのある床に、蛍光灯の列と窓の帯が映る。床の点から、視線を床で折り返した線を天井の灯の高さと左右の壁まで
 * 延ばし、そこに灯・窓があればその明るさを、見る角度の反射率（Schlick）で足す。場面を描き直さない。
 * 窓は車体の長さいっぱいに続く帯として扱う（窓の間の柱は、ぼけに埋もれるとみて作らない）。灯は、管の区間（tubes）が
 * あれば管ごとに分ける：折り返した線が灯の高さに当たる所の station で、管のある割合を、左右と同じぼけで均して掛ける。
 * 映る物までの道のりが長い（遠くの床を浅く見る）ほどぼけが広がるので、足もとでは管が1本ずつ分かれ、通して見ると
 * つながって、明るさは管のある割合（管の長さ÷並びの間隔）に近づく。
 * 座標は床の mesh の座標（車体の座標：x 左右、y レール面からの高さ、z 前後）。
 */
export function applyFloorGlossNodes(material: THREE.Material, spec: FloorGlossNodeSpec) {
  const base = nodes(material).emissiveNode ?? materialEmissive;
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
  const incoming = positionLocal.sub(eye).normalize();
  // 上を向いた面だけ（床の小口や下の面には映さない）。
  const up = step(0.9, normalGeometry.y);
  const r = vec3(incoming.x, abs(incoming.y).max(1e-3), incoming.z);
  const fresnel = float(spec.f0).add(float(1 - spec.f0).mul(float(1).sub(r.y).pow(5)));
  // 天井の灯：高さ lampY の水平な面との交点。
  const tLamp = float(spec.lampYM).sub(positionLocal.y).div(r.y);
  const hitX = positionLocal.x.add(r.x.mul(tLamp));
  const sigmaLamp = float(spec.lampHalfWidthM).add(tLamp.mul(spec.lampBlur));
  const strip = (x: number) => exp(hitX.sub(x).div(sigmaLamp).pow(2).negate());
  // 細い帯がぼけると、広がった分だけ薄くなる。
  let lamp = strip(spec.lampXM).add(strip(-spec.lampXM)).mul(float(spec.lampHalfWidthM).div(sigmaLamp)).mul(spec.lampLuminance);
  if (spec.tubes) {
    const station = float(spec.tubes.tipDistanceM).sub(abs(positionLocal.z.add(r.z.mul(tLamp))));
    // exp(−(x/σ)²) の広がりに合わせた、なめらかな段の半幅。段の差で足すので、ぼけても明るさの合計は変わらない。
    const edge = sigmaLamp.mul(1.6);
    const rise = (at: number) => smoothstep(float(at).sub(edge), float(at).add(edge), station);
    lamp = lamp.mul(spec.tubes.stations.reduce((sum, [from, to]) => sum.add(rise(from).sub(rise(to))), float(0)));
  }
  // 窓：左右の壁の面との交点の高さが、窓の帯に入るか。
  const tWall = float(spec.windowXM).sub(positionLocal.x.mul(r.x.sign())).div(abs(r.x).max(1e-3));
  const hitY = positionLocal.y.add(r.y.mul(tWall));
  const soft = tWall.mul(spec.windowBlur).add(0.02);
  const band = smoothstep(float(spec.windowBottomYM).sub(soft), float(spec.windowBottomYM).add(soft), hitY)
    .mul(float(1).sub(smoothstep(float(spec.windowTopYM).sub(soft), float(spec.windowTopYM).add(soft), hitY)));
  const windows = band.mul(spec.windowLuminance);
  nodes(material).emissiveNode = base.add(vec3(1, 0.97, 0.9).mul(lamp.add(windows).mul(fresnel).mul(up)));
  keyByNodes(material, `floor-gloss:${JSON.stringify(spec)}`);
  return material;
}

// ---- 字や透かしの外を抜く ---------------------------------------------------------

/**
 * map の α が閾値を超えない所を描かない。`alphaTest` の代わりに使う。
 *
 * three（r185）は影を描くとき、影を落とす物すべてに1つの影の材質を使い回し、物ごとに元の材質の
 * `alphaTest` を写す。0 と 0 でない値が入れ替わるたびに影の材質の版が上がり、影を描く物のすべてが
 * 毎 frame 材質の鍵（文字列）を組み直していた（`RenderObjects.get`）。`alphaTest` を使う物が
 * 2つ（透かしの柵・「左側通行」の標識）あるだけで、JS が毎秒約 180 MB の物を作って捨てていた
 * （2026-11-07、渋谷の追尾）。印（maskNode）は本描画でも影でも同じ所を抜き、影の材質には写らない。
 * 閾値の扱いは `alphaTest` と同じ（α が閾値以下なら抜く）。
 */
export function applyCutoutNodes(material: THREE.Material & { map: THREE.Texture | null }, threshold = 0.5) {
  material.alphaTest = 0;
  // 影の描画では、いま描いている材質は影の材質に代わるので、元の材質の map を名指しで読む。
  nodes(material).maskNode = reference("map", "texture", material).a.mul(reference("opacity", "float", material)).greaterThan(threshold);
  // 材質そのものの map と opacity を名指しで読むので、材質ごとに組む。
  keyByNodes(material, `cutout:${threshold}:${material.uuid}`);
  return material;
}

// ---- 窓割り（surface detail） -------------------------------------------------

/** 窓とみなす粗さ（α）の境。窓は 40/255、いちばん滑らかな壁（タイル）は 0.3。 */
const GLASS_ALPHA = [0.18, 0.26] as const;

export interface SurfaceDetailNodeSpec {
  map: THREE.Texture;
  scaleM: number;
  albedoStrength: number;
  roughnessStrength: number;
  verticalOnly: number;
  perInstancePhase?: boolean;
  variants?: number;
  /**
   * 列を面ごとでなく区画ごとに選ぶ。列の順の割合（合計1）。種は
   * instanceDetailPhase.x。1棟の中でも階と区画で窓の有無が変わる。
   */
  cellWeights?: number[];
  /** [列, 地の列]：この列を選んだ面は、面のまん中の縦1列だけにそれを使い、ほかの区画は地の列にする。 */
  soloVariant?: [number, number];
  /** 屋上の縁から垂れる雨の筋。長さも濃さも筋ごとに違い、筋の出る棟は一部だけ。 */
  topStain?: boolean;
  /** 上を向く面の明るさ。陸屋根は箱の上面のままなので、壁の色を防水の灰まで落とす。 */
  topTone?: number;
  /**
   * [数, ずらし]：列の番号が「数」より小さい面では、窓の区画ごとに、同じ列か「ずらし」だけ先の列を選び、
   * 左右も区画ごとに返す。どの階のどの窓も同じ見え方だと、壁紙のくり返しに見える。先の列を選ぶ割合は棟ごとに1〜9割。
   * 沿線の写真で、カーテンで白い窓の割合は棟によって大きく違う（大橋の左の棟は半分以上：Sassy 0119、上通の3階建ては
   * 1割以下：東急フォトミュージアム 品番02088000788）。
   */
  alternateCells?: [number, number];
  /**
   * 1列に入る区画の数（店先は、左右で違う2区画を1列に描く）。既定は1。
   * 2のときは、列の番号（instanceDetailPhase.x）に0.5 を足した面で、右の区画から並べ始める。
   */
  baysPerCell?: number;
  /**
   * 窓の画素（粗さ＝α が GLASS_ALPHA より小さい）には壁の色を掛けず、絵の色を表示の色（sRGB）として使う。
   * 掛けると、緑に塗った壁の家では窓ガラスもカーテンも緑になる。
   */
  ownGlassColour?: boolean;
  /** 窓割りの代わりに日よけの縞を載せる。 */
  awningStripe?: boolean;
}

/** 窓割り。ワールド座標で投影し、壁なら壁の向きの面だけを引く（理由は TrainSimulator.tsx の withSurfaceDetail）。 */
export function applySurfaceDetailNodes(material: THREE.Material, detail: SurfaceDetailNodeSpec) {
  if (detail.awningStripe) return applyAwningStripeNodes(material);
  const scale = float(1 / detail.scaleM);
  const map = detail.map;
  const sample = Fn(() => {
    const world = positionWorld;
    if (detail.verticalOnly < 0.5) return texture(map, world.xz.mul(scale));
    const n = abs(cross(dFdx(world), dFdy(world)).normalize());
    let tile = scale;
    let shift = vec2(0, 0);
    if (detail.perInstancePhase) {
      const phase = attribute("instanceDetailPhase", "vec3");
      const mul = phase.z.greaterThan(0).select(phase.z, float(1));
      tile = scale.mul(mul);
      shift = vec2(phase.x, phase.y.negate().mul(tile));
    }
    let alongX = texture(map, world.zy.mul(tile).add(shift));
    let alongZ = texture(map, world.xy.mul(tile).add(shift));
    if (detail.perInstancePhase) {
      // 壁の座標で並べる（GLSL の applySurfaceDetail と同じ式）。instanceWallSize の無い
      // 物は z が0なので、世界の軸への投影のまま。
      const phase = attribute("instanceDetailPhase", "vec3");
      const size = attribute("instanceWallSize", "vec3");
      const faceW = abs(normalGeometry.x).greaterThan(0.5).select(size.y, size.x).mul(abs(size.z));
      // size.z が負の面は、模様を左右反対に貼る。
      const u = size.z.lessThan(0).select(float(1).sub(uv().x), uv().x);
      const tileM = float(1).div(tile);
      const count = max(float(1), floor(faceW.div(tileM).add(0.5)));
      const bayU = u.mul(faceW).div(faceW.div(count).max(0.0001)).div(detail.baysPerCell ?? 1);
      const wallUv = vec2(bayU, world.y.sub(phase.y).mul(tile));
      let onWall = texture(map, wallUv);
      if ((detail.variants ?? 1) > 1) {
        // 模様の列（型）を、面ごとに instanceDetailPhase.x で選ぶ。区画の継ぎ目で fract が跳ぶので、
        // 微分は跳ばない座標から取る（取らないと継ぎ目に一番粗い mip の線が出る）。
        const n = float(detail.variants);
        let column = phase.x;
        if (detail.cellWeights) {
          const cell = floor(vec2(bayU, wallUv.y));
          const roll = fract(sin(cell.x.mul(12.9898).add(cell.y.mul(78.233)).add(phase.x.mul(37.719)).add(normalGeometry.x.mul(3.1)).add(normalGeometry.z.mul(5.7))).mul(43758.5453));
          let edge = 0;
          let pick = float(0);
          for (const weight of detail.cellWeights.slice(0, -1)) {
            edge += weight;
            pick = pick.add(step(edge, roll));
          }
          column = pick as unknown as typeof column;
        }
        if (detail.soloVariant) {
          const [solo, ground] = detail.soloVariant;
          const aside = abs(floor(bayU).sub(floor(count.mul(0.5)))).greaterThan(0.5);
          column = abs(column.sub(solo)).lessThan(0.5).and(aside).select(float(ground), column) as unknown as typeof column;
        }
        let across = fract(bayU);
        if ((detail.baysPerCell ?? 1) > 1) {
          // 頂点から補間した値は、整数でもごくわずかに下へずれるので、0.25 の余裕を見て分ける。
          column = floor(phase.x.add(0.25)) as unknown as typeof column;
          across = fract(bayU.add(step(0.25, phase.x.sub(column)).mul(0.5))) as unknown as typeof across;
        }
        if (detail.alternateCells) {
          const [count, offset] = detail.alternateCells;
          const cell = floor(vec2(bayU, wallUv.y));
          const roll = fract(sin(cell.x.mul(12.9898).add(cell.y.mul(78.233)).add(phase.y.mul(3.71)).add(size.x.mul(1.37))).mul(43758.5453));
          const windowed = step(phase.x, float(count - 0.5));
          across = mix(across, float(1).sub(across), step(0.5, fract(roll.mul(7.31))).mul(windowed)) as unknown as typeof across;
          const share = fract(sin(phase.y.mul(17.13).add(size.x.mul(5.91))).mul(24634.6345)).mul(0.8).add(0.1);
          column = column.add(step(share, roll).mul(windowed).mul(offset)) as unknown as typeof column;
        }
        const continuous = vec2(bayU.div(n), wallUv.y);
        onWall = texture(map, vec2(across.add(column).div(n), wallUv.y)).grad(dFdx(continuous), dFdy(continuous));
      }
      alongX = faceW.greaterThan(0).select(onWall, alongX);
      alongZ = faceW.greaterThan(0).select(onWall, alongZ);
    }
    const wall = mix(alongZ, alongX, step(n.z, n.x));
    return mix(vec4(0.5), wall, float(1).sub(n.y.pow(4)));
  })();
  const base = (nodes(material).colorNode as ReturnType<typeof vec4> | undefined) ?? materialColor;
  const walls = vec4(base).rgb.mul(mix(vec3(1), sample.rgb.mul(2), detail.albedoStrength));
  nodes(material).colorNode = vec4(
    // 棟の色（instanceColor）は、この式の外側で three が掛ける。窓ではその分を先に割っておく。
    detail.ownGlassColour ? mix(sample.rgb.pow(2.2).div(max(varyingProperty("vec3", "vInstanceColor"), vec3(0.02))), walls, smoothstep(...GLASS_ALPHA, sample.a)) : walls,
    vec4(base).a,
  );
  if (detail.topTone) {
    const walled = nodes(material).colorNode as ReturnType<typeof vec4>;
    nodes(material).colorNode = vec4(walled.rgb.mul(mix(float(1), float(detail.topTone), step(0.5, normalGeometry.y))), walled.a);
  }
  if (detail.topStain) {
    const stained = nodes(material).colorNode as ReturnType<typeof vec4>;
    const stain = Fn(() => {
      const phase = attribute("instanceDetailPhase", "vec3");
      const size = attribute("instanceWallSize", "vec3");
      const faceW = abs(normalGeometry.x).greaterThan(0.5).select(size.y, size.x);
      // 箱の uv.y は下0・上1なので、地面からの高さと合わせて屋上の縁までの距離が出る。
      const above = max(positionWorld.y.sub(phase.y), 0.01);
      const fromTop = float(1).sub(uv().y).mul(above).div(max(uv().y, 0.05));
      const along = uv().x.mul(faceW).mul(3.2).add(phase.x.mul(91));
      const hash = (x: ReturnType<typeof float>, k: number) => fract(sin(x.mul(k)).mul(43758.5453));
      const id = floor(along);
      const strip = hash(id, 12.9898);
      const lengthM = hash(id, 78.233).mul(1.6).add(0.25);
      const across = smoothstep(0, 0.35, fract(along)).mul(smoothstep(1, 0.6, fract(along)));
      const run = smoothstep(lengthM, 0, fromTop).mul(across).mul(step(0.55, strip)).mul(strip);
      const edge = smoothstep(0.35, 0, fromTop).mul(0.12);
      return float(1).sub(run.mul(0.42).add(edge).mul(step(0.55, hash(phase.x, 45.13))));
    })();
    nodes(material).colorNode = vec4(stained.rgb.mul(stain), stained.a);
  }
  if ("roughness" in material) {
    const roughness = (nodes(material).roughnessNode as ReturnType<typeof float> | undefined) ?? materialRoughness;
    nodes(material).roughnessNode = clamp(float(roughness).mul(mix(float(1), sample.a.mul(2), detail.roughnessStrength)), 0.045, 1);
  }
  keyByNodes(material, `detail:${map.uuid}:${detail.scaleM}:${detail.albedoStrength}:${detail.roughnessStrength}:${detail.verticalOnly}:${Boolean(detail.perInstancePhase)}:${detail.variants ?? 1}:${detail.cellWeights?.join() ?? ""}:${detail.soloVariant?.join() ?? ""}:${Boolean(detail.topStain)}:${detail.topTone ?? 1}:${detail.baysPerCell ?? 1}:${Boolean(detail.ownGlassColour)}:${detail.alternateCells?.join() ?? ""}`);
}

/**
 * 三角屋根の面。instanceRoof は (棟に沿う長さ m, 0 瓦 / 1 金属の板, 種)。色は棟の色（instanceColor）が掛かる。
 *
 * 瓦の絵は横4枚ぶんなので、4枚が約1.06 m（桟瓦の利き幅 約0.265 m）になるように並べる。uv.x に決まった数を掛けていた
 * ときは、瓦1枚の幅が家の大きさで0.14〜0.90 m に変わっていた。金属の板は、瓦棒（0.45 m おきの縦の桟）と、板1枚ごとの
 * 明るさの差、下へ流れるさび。桟は、遠くで1画素より細くなったら平らな色へ溶かす。
 */
export function applyRoofNodes(material: THREE.Material, spec: { map: THREE.Texture; normalMap: THREE.Texture }) {
  const roof = attribute("instanceRoof", "vec3");
  const hash = (p: ReturnType<typeof float>, k: number) => fract(sin(p.mul(k).add(roof.z.mul(91.7))).mul(43758.5453));
  const at = vec2(uv().x.mul(max(float(1), floor(roof.x.div(1.06).add(0.5)))), uv().y);
  const tiles = texture(spec.map, at).rgb;
  const metal = Fn(() => {
    const bays = max(float(1), floor(roof.x.div(0.45).add(0.5)));
    const x = uv().x.mul(bays);
    const width = clamp(fwidth(x), 0.0001, 1);
    const from = fract(x);
    const rib = smoothstep(float(0.1).add(width), float(0.1), from).mul(smoothstep(1, 0.25, width));
    const sheet = floor(x).add(floor(uv().y.mul(2).add(hash(floor(x), 5.1))).mul(17));
    const tone = hash(sheet, 12.9898).mul(0.2).add(0.9);
    // さび：棟によって量が違い、軒の側ほど濃い。
    const rust = smoothstep(0.55, 1, hash(sheet, 78.233)).mul(float(1).sub(uv().y).mul(0.7).add(0.3)).mul(smoothstep(0.25, 1, roof.z));
    return mix(vec3(tone), vec3(0.62, 0.36, 0.22), rust.mul(0.75)).mul(float(1).sub(rib.mul(0.38)));
  })();
  nodes(material).colorNode = vec4(materialColor.rgb.mul(mix(tiles, metal, roof.y)), 1);
  nodes(material).normalNode = normalMap(mix(texture(spec.normalMap, at).rgb, vec3(0.5, 0.5, 1), roof.y));
  nodes(material).roughnessNode = mix(float(0.9), float(0.62), roof.y);
  keyByNodes(material, `roof:${spec.map.uuid}:${spec.normalMap.uuid}`);
}

/**
 * 布の日よけの縞。面の色（instanceColor）の帯と、それに instanceStripe.rgb を掛けた帯を、幅に沿って交互に。
 * w の絶対値が2本1組の数で、0なら無地。正なら端から帯1本ずつ、負なら端の帯が半分になる。
 */
export function applyAwningStripeNodes(material: THREE.Material) {
  const stripe = attribute("instanceStripe", "vec4");
  const x = uv().x.mul(abs(stripe.w)).add(stripe.w.greaterThan(0).select(float(0.75), float(0)));
  const soft = clamp(fwidth(x), 0.0001, 0.5);
  const phase = abs(fract(x).sub(0.5)).mul(2);
  const base = smoothstep(float(0.5).sub(soft), float(0.5).add(soft), phase);
  const cloth = mix(stripe.rgb, vec3(1), base);
  nodes(material).colorNode = vec4(abs(stripe.w).greaterThan(0).select(cloth, vec3(1)), 1);
  keyByNodes(material, "awning-stripe");
}

// ---- portal fade ------------------------------------------------------------------

export interface PortalUniforms {
  portalCentre: ValueHolder<THREE.Vector3>;
  portalEye: ValueHolder<THREE.Vector3>;
  portalRadiusM: ValueHolder<number>;
  portalFeatherM: ValueHolder<number>;
  /** 自列車の2車体の先端（レール面の点）。 */
  portalTrainFront: ValueHolder<THREE.Vector3>;
  portalTrainRear: ValueHolder<THREE.Vector3>;
  portalMinAlpha: ValueHolder<number>;
  portalEnabled: ValueHolder<number>;
  portalSightEnabled: ValueHolder<number>;
}

export interface PortalFadeNodeOptions {
  minAlpha: ValueHolder<number>;
  rimAlpha: number;
  backFaceAlpha: number;
  sightOnly: boolean;
  /** 1 より小さければ、どの視点でも不透明度をこの値で頭打ちにする（建築限界へ入る面、editionLayerContext.ts）。 */
  maxAlpha: number;
}

const routeArrays = new WeakMap<THREE.Vector3[], ReturnType<typeof uniformArray>>();

/** 軌道中心の折れ線（x, レール面y, z）までの水平距離 `lateral` と、その点のレール面からの高さ `up`。Fn の中で呼ぶ。 */
function nearestRouteOffset(route: ReturnType<typeof uniformArray>, pointCount: number, world: typeof positionWorld) {
  const lateral = float(1e9).toVar();
  const rail = float(0).toVar();
  Loop(pointCount - 1, ({ i }) => {
    const a = route.element(i).xz;
    const ab = route.element(i.add(1)).xz.sub(a);
    const ap = world.xz.sub(a);
    const t = clamp(ap.dot(ab).div(max(ab.dot(ab), 1e-4)), 0, 1);
    const d = ap.sub(ab.mul(t)).length();
    If(d.lessThan(lateral), () => {
      lateral.assign(d);
      rail.assign(mix(route.element(i).y, route.element(i.add(1)).y, t));
    });
  });
  return { lateral, up: world.y.sub(rail) };
}

/**
 * カメラと電車のあいだに入った面を透かす（視線の筒、createScene.ts の withPortalFade から呼ぶ）。
 * 軌道が中を通る棟は、近づくと膜へ差し替わる（modernSightAids.ts の B1）。
 */
/** 視線の筒の、カメラの所の半径 [m]（下の B）。 */
const PORTAL_EYE_RADIUS_M = 3;
/** 視線の筒の電車の側の辺を置く高さ（レール面から [m]）。車体の高さ（約 3.8 m）の半ば。 */
const PORTAL_TRAIN_BODY_MID_M = 1.9;

export function applyPortalFadeNodes(material: THREE.Material, u: PortalUniforms, options: PortalFadeNodeOptions) {
  const enabled = ref(options.sightOnly ? u.portalSightEnabled : u.portalEnabled, "float");
  const world = positionWorld;

  const alpha = Fn(() => {
    // B. 視線の筒：カメラと、電車の前の端・後ろの端の3点を結んだ三角からの距離で抜く。半径はカメラの所で
    // PORTAL_EYE_RADIUS_M、電車の所で portalRadiusM。画面の上では、電車の形に余白を足した抜けが1つになる。
    // 2026-12-01 まで、筒は電車の真ん中の1点へ向かっていて、2車体の端まで届かなかった。首都高の桁にだけ
    // 電車の所で半径 22 m の円錐を重ねていたので、縁が2重に見え、低い桁の裏は帯に切れた（作者「なるべく
    // 1箇所に」）。透かす物はどれもこの1つの形で抜き、物ごとの半径は持たない。カメラの所に残す 3 m は、
    // 追尾でカメラのすぐ前に来た壁（渋谷の手前の桁の側面）を抜くため。
    const eye = ref(u.portalEye, "vec3");
    const lift = vec3(0, PORTAL_TRAIN_BODY_MID_M, 0);
    const ab = ref(u.portalTrainFront, "vec3").add(lift).sub(eye);
    const ac = ref(u.portalTrainRear, "vec3").add(lift).sub(eye);
    const ap = world.sub(eye);
    const toward = (edge, point) => clamp(point.dot(edge).div(max(edge.dot(edge), 1e-4)), 0, 1);
    // 3本の辺のうち一番近い所。電車の側の辺（前の端→後ろの端）は h = 1。
    const tB = toward(ab, ap);
    const dB = ap.sub(ab.mul(tB)).length();
    const tC = toward(ac, ap);
    const dC = ap.sub(ac.mul(tC)).length();
    const bc = ac.sub(ab);
    const bp = ap.sub(ab);
    const dE = bp.sub(bc.mul(toward(bc, bp))).length();
    const distance = float(dB).toVar();
    const h = float(tB).toVar();
    If(dC.lessThan(distance), () => { distance.assign(dC); h.assign(tC); });
    If(dE.lessThan(distance), () => { distance.assign(dE); h.assign(1); });
    // 三角の面の中へ落ちる点は、面までの距離。カメラが電車の線の延長に近く、三角がつぶれるときは辺だけで足りる。
    const d00 = ab.dot(ab);
    const d01 = ab.dot(ac);
    const d11 = ac.dot(ac);
    const denom = d00.mul(d11).sub(d01.mul(d01));
    If(denom.greaterThan(d00.mul(d11).mul(1e-4)), () => {
      const d20 = ap.dot(ab);
      const d21 = ap.dot(ac);
      const v = d11.mul(d20).sub(d01.mul(d21)).div(denom);
      const w = d00.mul(d21).sub(d01.mul(d20)).div(denom);
      If(v.greaterThanEqual(0).and(w.greaterThanEqual(0)).and(v.add(w).lessThanEqual(1)), () => {
        distance.assign(ap.sub(ab.mul(v)).sub(ac.mul(w)).length());
        h.assign(v.add(w));
      });
    });
    // 縁の内側は、カメラの所でも半径の半分より内に置く（2つの値が同じだと smoothstep が定まらない）。
    const radius = mix(float(PORTAL_EYE_RADIUS_M), ref(u.portalRadiusM, "float"), h);
    const near = smoothstep(min(radius.sub(ref(u.portalFeatherM, "float").mul(h)), radius.mul(0.5)), radius, distance);
    let a = mix(ref(options.minAlpha, "float"), float(1), near);
    // D. 斜めから見る面は濃く残す。
    const facing = abs(normalView.normalize().dot(positionView.negate().normalize()));
    a = max(a, float(1).sub(smoothstep(0.12, 0.4, facing)).mul(options.rimAlpha));
    return frontFacing.select(a, min(a, options.backFaceAlpha));
  })();

  // 透け方は MSAA のサンプルの覆い（alpha to coverage）で決める。画素を丸ごと
  // 捨てる間引きでは、網目が画面に貼りついて見え、描画の倍率と画面の倍率の
  // ずれでモアレの縞が出ていた。覆いの段の間は GPU が画素ごとに散らす（実測で
  // αにほぼ比例）。シェーダでノイズを足すと、不透明度0の殻にも覆いが生まれ、
  // 何十枚も重なる床や内壁が曇りになる（2026-10-30）。
  //
  // 入れ切りは select（if/else）にせず、掛け算で書く。select にしていたころは、枝を通らない
  // 視点（透かしを切る運転席・客席）で、この材質の照明と AO の法線が0になっていた（場面の MRT の
  // 法線を画面に出して確かめた）。alpha の中で使う normalView が、枝の中で初めて値を入れる変数に
  // なったためとみている。日陰の壁・橋脚が真っ黒に出た（2026-11-04、2025年版の上通の客席で、
  // 窓の外の明るさ 23 → 84）。
  const faded = mix(float(1), alpha, enabled);
  let covered = faded;
  if (options.maxAlpha < 1) covered = min(covered, float(options.maxAlpha));
  material.alphaToCoverage = true;

  const previousMask = nodes(material).maskNode;
  // 影の型には MSAA が無いので、これまでどおり間引きで落とす。
  const shadowKeep = faded.greaterThanEqual(0.999).or(faded.greaterThan(bayer16(screenCoordinate.xy).r));
  const previousShadowMask = nodes(material).maskShadowNode ?? previousMask;
  nodes(material).maskShadowNode = previousShadowMask ? shadowKeep.and(previousShadowMask as never) : shadowKeep;

  // 覆いは不透明度として渡す。outputNode でαを差し替えると、WebGPU では
  // 包絡の外の壁まで残った（2026-10-30、原因は未解明。切り分けで outputNode が
  // 効いていると確かめた）。
  // 色のαは捨てる（実写テクスチャのαが覆いに混ざらないように）。
  nodes(material).colorNode = vec4(vec4((nodes(material).colorNode as never) ?? materialColor).rgb, 1);
  nodes(material).opacityNode = covered;
  // minAlpha は、共有の uniform（portalMinAlpha）か、材質ごとの固定の値。固定の値は値で分ける。
  const minAlphaKey = options.minAlpha === u.portalMinAlpha ? "shared" : String(options.minAlpha.value);
  keyByNodes(material, `portal:${options.sightOnly}:${minAlphaKey}:${options.rimAlpha}:${options.backFaceAlpha}:${options.maxAlpha}`);
}

export interface BuriedTrackUniforms {
  portalRoute: ValueHolder<THREE.Vector3[]>;
  portalEnabled: ValueHolder<number>;
}

export interface BuriedTrackRevealOptions {
  /** 透かす帯の半幅 [m]（軌道中心から）。 */
  halfWidthM: number;
  /** レール面からこの高さより上の地面を透かす [m]。 */
  floorM: number;
  /** 帯の中の不透明度。 */
  alpha: number;
  /** 帯の縁で不透明へ戻す幅 [m]（横と高さ）。 */
  featherM: number;
  featherUpM: number;
}

/**
 * 2025年版の地面のうち、1969年の軌道を埋めている所だけを薄くする。
 * 地面の形は変えず、軌道の帯（`halfWidthM`）の中でレール面より上（`floorM`）に
 * 出ている面を、portal と同じ MSAA のサンプルの覆いで透かす。帯は電車のまわりの
 * `portalRoute`（±160 m）。効かせる視点も portal と同じ（`portalEnabled`）。
 */
export function applyBuriedTrackRevealNodes(material: THREE.Material, u: BuriedTrackUniforms, options: BuriedTrackRevealOptions) {
  const enabled = ref(u.portalEnabled, "float");
  const route = routeArrays.get(u.portalRoute.value) ?? uniformArray(u.portalRoute.value, "vec3");
  routeArrays.set(u.portalRoute.value, route);
  const pointCount = u.portalRoute.value.length;
  const covered = Fn(() => {
    const { lateral, up } = nearestRouteOffset(route, pointCount, positionWorld);
    const sideways = smoothstep(options.halfWidthM, options.halfWidthM + options.featherM, lateral);
    const below = float(1).sub(smoothstep(options.floorM, options.floorM + options.featherUpM, up));
    return mix(float(options.alpha), float(1), max(sideways, below));
  })();
  material.alphaToCoverage = true;
  // 入れ切りは掛け算で書く（applyPortalFadeNodes の select の注を参照）。
  nodes(material).colorNode = vec4(vec4((nodes(material).colorNode as never) ?? materialColor).rgb, 1);
  nodes(material).opacityNode = mix(float(1), covered, step(0.5, enabled));
  keyByNodes(material, `buried:${options.halfWidthM}:${options.floorM}:${options.alpha}:${options.featherM}:${options.featherUpM}:${pointCount}`);
}

export interface TrainFootprintUniforms {
  /** 自列車の連接の枢軸（レール面の点）。 */
  portalCentre: ValueHolder<THREE.Vector3>;
  /** 自列車の2車体の先端（レール面の点）。 */
  portalTrainFront: ValueHolder<THREE.Vector3>;
  portalTrainRear: ValueHolder<THREE.Vector3>;
}

/**
 * 自列車の車体の中に入った地面・路面を描かない。車体の平面形（枢軸から前後の先端への2本の線分から
 * `halfWidthM` の中）で、レール面から `aboveRailM` より上の面だけを抜く。今の不透明度に掛ける。
 * 2025年版では、地面と道路の面が1969年のレールより高い所がある（route 約317 m で約1 m）。電車は
 * 1969年のレールを走るので、その面が床の上を横切り、運転席や客席から座席や床に重なって見えた。
 */
export function applyTrainFootprintCutNodes(material: THREE.Material, u: TrainFootprintUniforms, options: { halfWidthM: number; aboveRailM: number }) {
  const keep = Fn(() => {
    const centre = ref(u.portalCentre, "vec3");
    const nearest = float(1e9).toVar();
    const railY = float(0).toVar();
    for (const tip of [ref(u.portalTrainFront, "vec3"), ref(u.portalTrainRear, "vec3")]) {
      const ab = tip.xz.sub(centre.xz);
      const ap = positionWorld.xz.sub(centre.xz);
      const t = clamp(ap.dot(ab).div(max(ab.dot(ab), 1e-4)), 0, 1);
      const d = ap.sub(ab.mul(t)).length();
      If(d.lessThan(nearest), () => {
        nearest.assign(d);
        railY.assign(mix(centre.y, tip.y, t));
      });
    }
    const beside = step(options.halfWidthM, nearest);
    const low = float(1).sub(step(options.aboveRailM, positionWorld.y.sub(railY)));
    return max(beside, low);
  })();
  material.alphaToCoverage = true;
  const previous = nodes(material).opacityNode as ReturnType<typeof float> | undefined;
  nodes(material).opacityNode = (previous ?? materialOpacity).mul(keep);
  keyByNodes(material, `footprint:${options.halfWidthM}:${options.aboveRailM}`);
}

/**
 * この材質に当たる日の光だけに、色を掛ける（掛けるのは sunCascades.ts の setup）。
 *
 * 日の光は黄みを帯び（renderPipeline.ts）、色調整（colorLook.ts）が淡い色の彩度を上げるので、灰色の舗装が日なたで
 * 土の色に見える。材質の色に青みを足して打ち消すと、日陰がさらに青くなる。日の光の側で打ち消せば、日陰は変わらない。
 */
export function applySunTintNodes(material: THREE.Material, tint: ValueHolder<THREE.Vector3>) {
  (material as THREE.Material & { sunTintNode?: unknown }).sunTintNode = vec4(ref(tint, "vec3"), 1);
  keyByNodes(material, "sun-tint");
}

// ---- 現代editionの見え方の補助（modernSightAids） --------------------------------

export interface VeilUniforms {
  veilUnlit: ValueHolder<number>;
  veilCeiling: ValueHolder<number>;
  veilTint: ValueHolder<number>;
  veilTintColour: ValueHolder<THREE.Color>;
  veilCeilingColour: ValueHolder<THREE.Color>;
  veilLevels: ValueHolder<number[]>;
  veilLevelCount: ValueHolder<number>;
  veilFloors: ValueHolder<number>;
  veilFloorM: ValueHolder<number>;
  veilLineColour: ValueHolder<THREE.Color>;
  veilGlowColour: ValueHolder<THREE.Color>;
}

export interface VeilConstants { lineHalfPx: number; glowM: number; glowAlpha: number; lineAlpha: number }

/**
 * 膜（包み込む棟を薄くした外皮、modernSightAids.ts）。天井・床裏は
 * 別の濃さと色、壁には宣言した階の線と、上の床からの光。光と線は霧の後に足す。
 *
 * 値（`u`）は材質ごとに違う（棟ごとの膜の効き・階の高さ）。シェーダは膜どうしで使い回すので、
 * 値の入れ物を式に直に結ぶと、どの膜も、先に組んだ膜の入れ物を読む。2025年版の渋谷で、追尾の
 * カメラが駅の街区の棟の中に入ると、頭の上の屋根の面が、ほかの膜の古い値（膜へ移りはじめの、
 * 日に照らされた不透明な天井）で描かれ、クリーム色の板が空中に浮いて見えた（2026-12-23）。
 * そこで値は、描いている材質の `userData.uniforms` から、描くたびに読む。
 */
export function applyVeilNodes(material: THREE.Material, u: VeilUniforms, k: VeilConstants) {
  material.userData.uniforms = u;
  const own = (name: keyof VeilUniforms, type: "float" | "color") => materialReference(`userData.uniforms.${name}.value`, type);
  const world = positionWorld;
  // 面の向きは画面上の微分から取る（形の法線は頂点で均されていて、段の角で斜めになる）。
  // 浅く見る棚の面や面の境の画素では微分がほぼ0になり、正規化が 0÷0 になる。0÷0 の
  // 扱いは実装で違い、iPad の Safari では段の棚が黒く抜けて、その縁に絵の仕上げの橙の
  // にじみが乗った（2026-12-01、上通 655 m の俯瞰、Mac の Chrome では出ない）。
  // 割らずに比べ、向きの取れない画素は壁にも天井にも数えない。
  const n = cross(dFdx(world), dFdy(world));
  const lengthSq = n.dot(n);
  const oriented = step(1e-12, lengthSq);
  const horizontal = oriented.mul(step(lengthSq.sqrt().mul(0.7), abs(n.y)));
  const above = horizontal.mul(step(cameraPosition.y.add(0.5), world.y));
  const tinted = mix(materialColor.rgb, own("veilTintColour", "color"), own("veilTint", "float"));
  const surface = mix(tinted, own("veilCeilingColour", "color"), above);
  // 照らされた色（0）から光によらない色（1）へ。光によらない分は自ら光る色として足すので、
  // 霧は両方に同じに掛かる。
  const unlit = own("veilUnlit", "float");
  nodes(material).colorNode = vec4(surface.mul(float(1).sub(unlit)), materialColor.a);
  nodes(material).emissiveNode = surface.mul(unlit);
  nodes(material).opacityNode = mix(materialOpacity, own("veilCeiling", "float"), above);

  // 床の標高も材質ごと。配列の入れ物は描く材質から引けないので、升ごとに1つの値として読む。
  const slots = u.veilLevels.value.length;
  const levels = Array.from({ length: slots }, (_, i) => materialReference(`userData.uniforms.veilLevels.value.${i}`, "float"));
  const lines = Fn(() => {
    const y = world.y;
    const near = float(1e6).toVar();
    const up = float(1e6).toVar();
    const top = levels[0].toVar();
    const levelCount = own("veilLevelCount", "float");
    for (let i = 1; i < slots; i += 1) {
      If(float(i).lessThan(levelCount), () => {
        top.assign(levels[i]);
        near.assign(min(near, abs(y.sub(top))));
        If(top.greaterThan(y), () => { up.assign(min(up, top.sub(y))); });
      });
    }
    const floorM = own("veilFloorM", "float");
    const h = y.sub(top).div(floorM);
    const f = h.fract();
    If(h.greaterThan(0.5), () => { near.assign(min(near, min(f, float(1).sub(f)).mul(floorM))); });
    If(h.greaterThan(0), () => { up.assign(min(up, float(1).sub(f).mul(floorM))); });
    const wall = oriented.sub(horizontal).mul(own("veilFloors", "float"));
    const aboveGround = step(levels[0].add(1.5), y).mul(wall);
    const px = near.div(max(fwidth(y), 1e-5));
    const line = float(1).sub(smoothstep(k.lineHalfPx - 0.35, k.lineHalfPx + 0.35, px)).mul(aboveGround);
    const glow = exp(up.negate().div(k.glowM)).mul(aboveGround);
    return vec2(line, glow);
  })();
  const glowA = clamp(lines.y.mul(k.glowAlpha), 0, 1);
  const lit = mix(output.rgb, own("veilGlowColour", "color"), glowA);
  const lined = mix(lit, own("veilLineColour", "color"), clamp(lines.x, 0, 1));
  // 重ねる前の色と不透明度を範囲に収める。α が1を超えるか色が負になると、重ねたときに
  // 奥の色が引かれ、重なった所だけが黒や虹色になる。
  nodes(material).outputNode = vec4(max(lined, vec3(0)), clamp(max(output.a.add(glowA), lines.x.mul(k.lineAlpha)), 0, 1));
  keyByNodes(material, `veil:${k.lineHalfPx}:${k.glowM}:${k.glowAlpha}:${k.lineAlpha}:${slots}`);
}

/**
 * 端で薄れる太線（軌道の透視のレール）。線の頂点色はRGBだけなので、線分の始点・終点の
 * 色の赤を不透明度として読む（色そのものは `color` のまま）。
 */
export function createFadingLineMaterial(color: number, widthPx: number) {
  const material = new Line2NodeMaterial({ color, linewidth: widthPx, worldUnits: false, fog: false });
  const start = attribute("instanceColorStart", "vec3");
  const end = attribute("instanceColorEnd", "vec3");
  const fade = positionGeometry.y.lessThan(0.5).select(start.r, end.r);
  material.colorNode = vec4(materialColor.rgb, fade);
  return material;
}

export { Line2 as NodeLine2 } from "three/examples/jsm/lines/webgpu/Line2.js";
export { LineSegments2 as NodeLineSegments2 } from "three/examples/jsm/lines/webgpu/LineSegments2.js";

/**
 * 透明の列で描く太線。three の Line2NodeMaterial は `transparent` のとき、自分の色を
 * その時点の画面の写し（viewportOpaqueMipTexture）と混ぜてから、さらに α で重ねる。
 * その写しは画面の大きさの texture で、描く画素比を
 * 替えると作り直されるが、この材質の bind group は壊した古い texture を指したまま
 * になる。WebGPU は描く命令をまるごと捨て、画面が真っ黒になった（2026-11-07、iPad：
 * 2025年版の渋谷で引くと GPU が遅れて倍率が下がり、駅ビルの膜の稜線で起きた）。
 * 毎 frame 画面を写して mip を作る手間も無くなる。
 *
 * 組み立てる間だけ `transparent` を外して、その枝を通さない。描く順は透明の列のまま
 * （膜の前後に引くため）。外した間に α が1にされないよう、混ぜ方は CustomBlending で
 * NormalBlending と同じ係数にする。今までは写しと混ぜる分だけ不透明度が2回掛かって
 * いた（色の重みが a²）。見え方を変えないよう、α を2乗して同じ濃さにする。
 */
class BlendedLine2NodeMaterial extends Line2NodeMaterial {
  constructor(parameters) {
    super(parameters);
    this.blending = CustomBlending;
    this.blendSrc = SrcAlphaFactor;
    this.blendDst = OneMinusSrcAlphaFactor;
    this.blendSrcAlpha = OneFactor;
    this.blendDstAlpha = OneMinusSrcAlphaFactor;
  }

  setupDiffuseColor(builder) {
    const transparent = this.transparent;
    this.transparent = false;
    try {
      super.setupDiffuseColor(builder);
    } finally {
      this.transparent = transparent;
    }
    diffuseColor.a.assign(diffuseColor.a.mul(diffuseColor.a));
  }
}

/** 膜にした建物の稜線（B5）。幅は画面のpxで一定。 */
export function createEdgeLineMaterial(color: number, widthPx: number) {
  return new BlendedLine2NodeMaterial({ color, linewidth: widthPx, worldUnits: false, fog: false });
}

/**
 * 空の脱色（mie の青みの名残を抜く、RND-003。理由は TrainSimulator.tsx の createNodeAtmosphere）。
 * SkyMesh の colorNode を包んで掛ける。霧も IBL も同じ空から焼くので、ここ1か所で全部に効く。
 */
export function desaturateSky(material: THREE.Material, amount: number) {
  const base = vec4(nodes(material).colorNode as never);
  const luma = base.rgb.dot(vec3(0.2126, 0.7152, 0.0722));
  // 年代で替えるので uniform にする（1969年は霞、2025年は晴れ。renderPipeline.ts）。
  const amountNode = uniform(amount);
  nodes(material).colorNode = vec4(mix(base.rgb, vec3(luma), amountNode), 1);
  keyByNodes(material, `desaturate:${material.uuid}`);
  return amountNode;
}

/**
 * ルック（colorLook.ts）の空。天頂から地平への色のグラデーションへ塗り替える（アニメ青空）。
 * `zenith`・`horizon` は線形の色、`brightness` はそれに掛ける明るさ。元の空の明るさ（1を
 * 超える）を引き継ぐと、トーンマッピングで白に飛んで青が残らなかった（2026-11-11）。
 * 返す `amount` を 0 にすれば今の空のまま。
 */
export function lookSky(material: THREE.Material, zenith: THREE.Vector3, horizon: THREE.Vector3) {
  const base = vec4(nodes(material).colorNode as never);
  const amount = uniform(0);
  const brightness = uniform(1);
  const zenithNode = uniform(zenith);
  const horizonNode = uniform(horizon);
  const up = positionWorld.sub(cameraPosition).normalize().y.clamp(0, 1);
  const painted = mix(horizonNode, zenithNode, up.sqrt()).mul(brightness);
  nodes(material).colorNode = vec4(mix(base.rgb, painted, amount), 1);
  keyByNodes(material, `look:${material.uuid}`);
  return { amount, brightness };
}

/**
 * 環境光を焼くときだけ、地平より下を地面の照り返しにする。SkyMesh は地平より下にも
 * 地平の空の色をそのまま続けるので、焼いた環境光は下からも空の青を当て、日陰の壁が
 * 青くなっていた（2026-11-04。写真の日陰の壁は中立か暖かい灰：作者の晴れた東京の
 * 写真で (77,79,77)・石垣 (141,127,118)、画では (73,86,95)）。
 *
 * 地面の明るさは地平の空の輝度の `GROUND_BOUNCE` 倍、色は少し暖かい灰。晴れた日の写真で
 * 日向の舗装は空と同じくらい、日陰の舗装は空の 1/4 前後。0.35 では日陰の壁が暗くなり
 * （(62,69,77)）、0.6 で明るさを保ったまま青みが半分になった（(69,76,82)、2025年の俯瞰
 * 3000 m）。見える空と霧の空の写しには掛けない（返す uniform を、焼く間だけ 1 にする）。
 */
const GROUND_BOUNCE = 0.6;
const GROUND_TINT = [1.04, 1, 0.93] as const;
export function groundBounceSky(material: THREE.Material) {
  const base = vec4(nodes(material).colorNode as never);
  const amount = uniform(0);
  const below = smoothstep(0, -0.02, positionWorld.sub(cameraPosition).normalize().y).mul(amount);
  const luma = base.rgb.dot(vec3(0.2126, 0.7152, 0.0722));
  const ground = vec3(...GROUND_TINT).mul(luma.mul(GROUND_BOUNCE));
  nodes(material).colorNode = vec4(mix(base.rgb, ground, below), 1);
  keyByNodes(material, `bounce:${material.uuid}`);
  return amount;
}
