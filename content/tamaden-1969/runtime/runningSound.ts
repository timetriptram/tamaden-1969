// 走行音。中空軸平行カルダン・直巻電動機・抵抗制御の世代。
//
// なぜ別モジュールにしたか：音の「混ぜ方」（速度と負荷から各音の量を決める
// 規則）を、ブラウザで鳴らさずに数として確かめるため。`runningSoundMix` は
// 純関数で、`createRunningSound` は BaseAudioContext なら何にでも組める
// （OfflineAudioContext に組めば、鳴らさずに波形を測れる）。
//
// 平行カルダンの直流車は、吊掛ともインバーターとも、上がっていく音の骨組みが違う
// （2026-12-23 に録音14本で比べた）。
//  - 平行カルダン：電動機1回転に約31〜37回の細い線が1本、低い所からなめらかに
//    上がるのが主役。歯車の噛み合いは、その下に弱く添う。
//  - 吊掛：歯車の噛み合いと、その2倍・3倍・4倍がそろって束で上がる。
//  - インバーター（GTO）：発車時に高さの動かない音が鳴り、段を踏んで上がる。
// だから噛み合いに強い倍音を付けない。噛み合いの整数倍に別の線も置かない。
//
// 避けること（作者の指摘）：
//  - 揺れない正弦波1本。「ヒュー」という笛になる。主役の線は、強さを電動機の
//    回転の速さで細かくざらつかせる。
//  - 1秒に数回より遅い強弱。「ふえふえ」という電子音のうねりに聞こえる（作者
//    2026-12-26）。高さのわずかに違う線を重ねると、差の速さで強弱がつくので重ねない。
//  - ビブラート。音程は揺らさない。揺らすのは強さだけ。
//  - 出だしの雑音。発車から数秒は、雑音でなく上がる線が先に聞こえる。
//  - 高い純音のきしみ。停車間際の制輪子の音は、摩擦の帯域ノイズとして出す。
import { gearMeshHz, motorRps } from "./tractionModel.ts";
import { TS302_WHEELBASE } from "./deha200Running.ts";
import { END_BOGIE_CENTER_STATION } from "./deha200Geometry.ts";
import { BOGIE_CENTER_OFFSET } from "./deha200SideLayout.ts";
import { axleRouteDistances } from "./railJoints.ts";
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };

const [PINION_TEETH, IDLER_TEETH, GEAR_TEETH] = vehicle.traction.gearTeeth.value;
/** 常用最大のブレーキシリンダー圧（kPa）。制輪子の音は、ここで頭打ち。 */
const BC_SERVICE_KPA = vehicle.model.brake.bcServiceMaxKpa.value;
/** ブレーキに空気を込める音と、緩めの排気の大きさ（assumed。作者 2026-12-26「小さめ」）。排気は止まって静かな所で鳴るので、込める音の約半分にする。 */
const AIR_FILL_GAIN = 0.035;
const AIR_RELEASE_GAIN = 0.018;
/** 電機子の溝数（assumed。根拠は REF-VEH-DEHA200-PERFORMANCE の sound.armatureSlots）。 */
const ARMATURE_SLOTS = vehicle.sound.armatureSlots.value;
/** 発電ブレーキのいちばん強い力。発電中のモーターの音は、この力との比で決める。 */
const DYNAMIC_BRAKE_MAX_N = vehicle.model.brake.dynamicBrakeMaxN.value;
/** 戸が走る音（戸板が滑って震える「ガー」）の、いちばん速い所の大きさ（assumed）。 */
const DOOR_ROLL_GAIN = 0.16;

/** 転がる音の表を、そのままの速さで読む走行速度（km/h）。 */
const RAIL_REFERENCE_KMH = 40;
const ROLLING = vehicle.sound.rolling;
/**
 * 運転台のある端から見た5軸の遠さ（m）。前の軸から順。レールの凹凸は、この間隔だけ
 * 遅れて次の軸に踏まれる。遠い軸ほど小さく聞こえる（継目の音と同じ減り方）。
 */
export const AXLE_FROM_CAB_M = axleRouteDistances(BOGIE_CENTER_OFFSET, 0, -BOGIE_CENTER_OFFSET, TS302_WHEELBASE)
  .map((routeM) => BOGIE_CENTER_OFFSET + END_BOGIE_CENTER_STATION - routeM);

export interface RunningSoundInput {
  speedKmh: number;
  /** 力行の引張力＋発電ブレーキの力。電動機に電流が流れている量の目安。 */
  motorLoadN: number;
  /** motorLoadN のうち、発電ブレーキの分。 */
  electricBrakeN: number;
  /** ブレーキシリンダー圧（kPa）。 */
  bcKpa: number;
  /** ブレーキシリンダーへ空気が入る速さ（kPa/s）。 */
  bcFillKpaS: number;
  /** ブレーキシリンダーから空気が抜ける速さ（kPa/s）。 */
  bcReleaseKpaS: number;
  /** ブレーキ弁で制動を指令している（緩め中・発車時は false）。 */
  braking: boolean;
  compressorOn: boolean;
  /** 戸板の速さ（いちばん速い所を 1。doorControl.ts の doorLeafSpeed）。 */
  doorSpeed: number;
}

export interface RunningSoundMix {
  gearHz: number;
  /** 歯車の噛み合いの線の量。主役の溝の線より弱い。 */
  meshToneGain: number;
  /** 電動機・中間歯車・車輪の回転数（Hz）。噛み合い音の音量をこの周期で変える。 */
  motorShaftHz: number;
  idlerShaftHz: number;
  wheelHz: number;
  /** 主役の線。電機子の溝の磁気音と読んでいる（溝数×回転数）。 */
  slotHz: number;
  slotGain: number;
  /** 主役の線の強さがざらつく速さ（Hz）。遅いと、うねりに聞こえる。 */
  slotGrainHz: number;
  /** 噛み合いのざらつき（帯域ノイズ）の量。 */
  gearGain: number;
  loadHz: number;
  loadGain: number;
  /** レールの凹凸の表を読む速さ（40 km/h で 1）。 */
  railRate: number;
  /** 転がる音（車体と床の響き）の量。高さは回路の側で決まっていて、速さでは動かない。 */
  rollingGain: number;
  /** 床下の低い響きの量。 */
  suspensionGain: number;
  /** 小さいスピーカーでは出ない低い層（約 20〜90 Hz）の量。 */
  deepGain: number;
  frictionGain: number;
  /** ブレーキ弁を空気が通る音（シュー）。込めるときと、緩めの排気。 */
  airValveGain: number;
  compressorGain: number;
  /** 戸が走る音（戸板が滑って震える「ガー」）の量。 */
  doorRollGain: number;
}

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** 弁を通る空気の速さ（kPa/s）から、音の量（0〜1）。`floor` より細い流れは鳴らさない。 */
const airFlow = (kpaS: number, floor: number) => Math.min(1, Math.max(0, kpaS - floor) / 405) ** 0.6;

/** 速度・負荷から、各音の中心周波数と量を決める。 */
export function runningSoundMix(input: RunningSoundInput): RunningSoundMix {
  const v = Math.max(0, input.speedKmh);
  // 力行と発電ブレーキで、電動機の音の出方が違う。発電中は架線の電圧が掛からず、電流も力行より小さいので、
  // 主役の線は力行より控えめにする（assumed。阪堺モ501形の車内の動画では、減速中の線は力行中より弱い）。
  const power = Math.min(1.2, Math.max(0, input.motorLoadN - input.electricBrakeN) / 20000);
  const brake = Math.min(1, Math.max(0, input.electricBrakeN) / DYNAMIC_BRAKE_MAX_N);
  const load = Math.max(power, brake);
  const slotLoad = Math.max(power, brake * 0.7);
  const speedRatio = Math.min(1, v / 40);
  const turning = Math.min(1, v / 6);
  // 転がる音は、速さと一緒に増える。止まっているときは無い。
  const rolling = Math.pow(speedRatio, ROLLING.gainSpeedExponent.value);
  const rps = motorRps(v);
  return {
    gearHz: Math.max(30, gearMeshHz(v)),
    // 脇役。惰行でも小さく残り、力行・発電ブレーキで大きくなる。
    meshToneGain: smoothstep(0.5, 5, v) * (0.00073 + load * 0.0034),
    motorShaftHz: rps,
    idlerShaftHz: rps * PINION_TEETH / IDLER_TEETH,
    wheelHz: rps * PINION_TEETH / GEAR_TEETH,
    slotHz: Math.max(30, rps * ARMATURE_SLOTS),
    // 主役。動き出してすぐ聞こえ始め、電流を切ると転動音に埋もれる。
    // 量は、加速の前半（約 6〜20 km/h、線が 150〜550 Hz）で、同じ高さの帯の転がる音より約 4〜5 dB 上に
    // 出る所（作者 2027-01-02：適度に埋もれて、飛び出さない）。高い側は回路の slotTilt で引く。
    slotGain: smoothstep(0.3, 8, v) * (0.02 + slotLoad * 0.98) * 0.0092,
    slotGrainHz: Math.max(14, rps),
    gearGain: smoothstep(6, 16, v) * (0.02 + load * 0.012),
    // 電流が流れているときの低い唸り。中身は雑音なので、出だしの主役にしない。
    loadHz: 70 + rps * 2.4,
    loadGain: turning * load * 0.05,
    // 転がる音は、線路の凹凸に叩かれた車体と床が、自分の響きで鳴る音。響きの高さは物で決まるので、
    // 速さでは動かさない（動かすと風の音に聞こえる。作者 2026-12-31）。速さで変わるのは量と、叩かれる細かさ。
    railRate: Math.max(0.01, v / RAIL_REFERENCE_KMH),
    rollingGain: rolling * 0.21,
    suspensionGain: Math.pow(speedRatio, 1.5) * 0.2,
    // 重い車体と軌道の低い響き。量は速さに比例する。
    deepGain: speedRatio * 0.8,
    // 制輪子の摩擦。止まる間際（8 km/h以下）に、制動を指令しているときだけ。
    frictionGain: input.braking && v > 0.3 ? Math.min(1, input.bcKpa / BC_SERVICE_KPA) * smoothstep(0.3, 2, v) * (1 - smoothstep(4, 9, v)) * 0.05 : 0,
    // 流れが速いほど大きく、圧力が決まると止む（セルフラップの弁は、そこで閉じる）。細い流れは鳴らさない。
    airValveGain: airFlow(input.bcFillKpaS, 15) * AIR_FILL_GAIN + airFlow(input.bcReleaseKpaS, 60) * AIR_RELEASE_GAIN,
    compressorGain: input.compressorOn ? 0.06 : 0,
    doorRollGain: Math.min(1, Math.max(0, input.doorSpeed)) * DOOR_ROLL_GAIN,
  };
}

type Ctx = BaseAudioContext;

export interface RunningSound {
  context: Ctx;
  master: GainNode;
  noiseBuffer: AudioBuffer;
  meshTone: OscillatorNode;
  meshToneGain: GainNode;
  motorShaft: OscillatorNode;
  idlerShaft: OscillatorNode;
  wheelShaft: OscillatorNode;
  slotTone: OscillatorNode;
  slotGain: GainNode;
  slotGrainFilter: BiquadFilterNode;
  gearFilter: BiquadFilterNode;
  gearFilter2: BiquadFilterNode;
  gearGain: GainNode;
  /** レールの凹凸の表を読む5軸。どれも同じ速さで読む。 */
  axles: AudioBufferSourceNode[];
  loadFilter: BiquadFilterNode;
  loadGain: GainNode;
  rollingGain: GainNode;
  suspensionGain: GainNode;
  deepGain: GainNode;
  frictionGain: GainNode;
  airValveGain: GainNode;
  compressorGain: GainNode;
  doorRollGain: GainNode;
}

/**
 * 走行音の回路を組む。`destination` へ出す。`lowDestination` は、小さいスピーカーでは出ない低い層の出口
 * （audioRig.ts の low。全体の音量を抑える仕組みを通さない）。
 */
export function createRunningSound(context: Ctx, destination: AudioNode, seed = 1, lowDestination: AudioNode = destination): RunningSound {
  let state = seed >>> 0 || 1;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  // 短いと、転動音に同じ模様が繰り返して聞こえる。
  const length = context.sampleRate * 11;
  const whiteBuffer = context.createBuffer(1, length, context.sampleRate);
  const white = whiteBuffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) white[i] = random() * 2 - 1;
  const brownBuffer = context.createBuffer(1, length, context.sampleRate);
  const brown = brownBuffer.getChannelData(0);
  let previous = 0;
  for (let i = 0; i < length; i += 1) {
    previous = previous * 0.82 + (random() * 2 - 1) * 0.18;
    brown[i] = previous;
  }
  // レールの凹凸。時間でなく、長さに沿った表。40 km/h のとき、そのまま読むと下の brown と同じ
  // 音色になる（これより細かい凹凸は、車輪とレールの触れる面の長さ、約 1 cm でならされる）。
  // その上に、短い角（溶接の段・傷・砂）を不ぞろいの間隔で置く。遅いと1つずつ「ゴロ」と聞こえ、
  // 速いとつながる。間隔をそろえると、規則正しい強弱のうねりになるので、そろえない。
  const railBuffer = context.createBuffer(1, length, context.sampleRate);
  const rail = railBuffer.getChannelData(0);
  const samplesPerM = context.sampleRate / (RAIL_REFERENCE_KMH / 3.6);
  for (let i = 0; i < length; i += 1) rail[i] = brown[(i + (length >> 1)) % length];
  const bumpLength = Math.max(2, Math.round(ROLLING.bumpLength_m.value * samplesPerM));
  for (let at = 0; ;) {
    at += Math.round(-Math.log(1 - random()) * ROLLING.bumpSpacing_m.value * samplesPerM);
    if (at + bumpLength >= length) break;
    const size = ROLLING.bumpSize.value * (0.4 + 1.2 * random());
    for (let i = 0; i < bumpLength; i += 1) rail[at + i] += size * Math.sin((2 * Math.PI * i) / bumpLength);
  }
  // 角を足した分だけ全体を下げ、40 km/h での大きさを brown とそろえる。
  const power = (data: Float32Array) => data.reduce((sum, value) => sum + value * value, 0);
  const evenOut = Math.sqrt(power(brown) / power(rail));
  for (let i = 0; i < length; i += 1) rail[i] *= evenOut;
  const loop = (buffer: AudioBuffer, offsetS = 0) => {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start(0, offsetS);
    return source;
  };
  /** −1〜1をなめらかに動き回る、周期の無い値。強さを不規則に揺らすのに使う。 */
  const wander = (minHoldS: number, maxHoldS: number, ratePerS: number) => {
    const rate = 22050;
    const buffer = context.createBuffer(1, rate * 13, rate);
    const data = buffer.getChannelData(0);
    let goal = 0;
    let value = 0;
    let until = 0;
    for (let i = 0; i < data.length; i += 1) {
      if (i >= until) {
        goal = random() * 2 - 1;
        until = i + rate * (minHoldS + random() * (maxHoldS - minHoldS));
      }
      value += (goal - value) * (ratePerS / rate);
      data[i] = value;
    }
    return buffer;
  };
  /** 1 のまわりを `depth`（割合）だけ不規則に揺れる音量。 */
  const unevenGain = (buffer: AudioBuffer, offsetS: number, depth: number) => {
    const gain = context.createGain();
    const amount = context.createGain();
    amount.gain.value = depth;
    loop(buffer, offsetS).connect(amount).connect(gain.gain);
    return gain;
  };
  const whiteSource = loop(whiteBuffer);
  const brownSource = loop(brownBuffer);

  const master = context.createGain();
  master.connect(destination);
  const band = (source: AudioNode, type: BiquadFilterType, frequency: number, q: number, output: AudioNode = master) => {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = context.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(output);
    return { filter, gain };
  };

  // 歯車：噛み合い周波数のまわりの帯域ノイズ（2段に通して裾を落とす）。
  const gearFilter = context.createBiquadFilter();
  gearFilter.type = "bandpass";
  gearFilter.Q.value = 9;
  const gearFilter2 = context.createBiquadFilter();
  gearFilter2.type = "bandpass";
  gearFilter2.Q.value = 9;
  const gearGain = context.createGain();
  gearGain.gain.value = 0;
  whiteSource.connect(gearFilter).connect(gearFilter2).connect(gearGain).connect(master);

  // 上がっていく線は、床と車体を通って聞こえる。330 Hz あたりがわずかに響く。
  const body = context.createBiquadFilter();
  body.type = "peaking";
  body.frequency.value = 330;
  body.Q.value = 1.6;
  body.gain.value = 4;
  const bodyCut = context.createBiquadFilter();
  bodyCut.type = "highpass";
  bodyCut.frequency.value = 60;
  bodyCut.Q.value = 0.7;
  body.connect(bodyCut).connect(master);

  // 上がっていく線。歯や溝の当たりは一定でないので、強さがわずかに不規則に動く。
  // 電動機は4台あるが、線は1本にまとめる。車輪の減り方の差だけ高さをずらして重ねると、
  // 差の速さ（0.08% なら 40 km/h で約 0.85 Hz）で規則正しく強弱がつき、うねりに聞こえた。
  // 手本の録音でも、決まった速さのうなりは確かめられなかった。
  const strength = wander(0.15, 0.9, 9);
  const risingTone = (wave: PeriodicWave, output: AudioNode, offsetS: number) => {
    const tone = context.createOscillator();
    tone.setPeriodicWave(wave);
    tone.frequency.value = 30;
    tone.connect(unevenGain(strength, offsetS, 0.12)).connect(output);
    tone.start();
    return tone;
  };

  // 歯車の噛み合い。倍音は基音の20分の1だけ。強い倍音の列は吊掛の音になる。
  const meshWave = context.createPeriodicWave(new Float32Array([0, 0, 0]), new Float32Array([0, 1, 0.05]));
  // 回転による音量の変化。各回転の発振器は音量（gain）にだけ足し、音程
  // （frequency）にはつながない——ビブラートにしないため。
  const meshAm = context.createGain();
  const shaft = (depth: number) => {
    const oscillator = context.createOscillator();
    oscillator.type = "triangle";
    oscillator.frequency.value = 0;
    const amount = context.createGain();
    amount.gain.value = depth;
    oscillator.connect(amount).connect(meshAm.gain);
    oscillator.start();
    return oscillator;
  };
  const motorShaft = shaft(0.14);
  const idlerShaft = shaft(0.07);
  const wheelShaft = shaft(0.043);
  const meshToneGain = context.createGain();
  meshToneGain.gain.value = 0;
  meshAm.connect(meshToneGain).connect(body);
  const meshTone = risingTone(meshWave, meshAm, 0);

  // 主役の線。強さを、電動機の回転の前後の速さの雑音でざらつかせ、笛にも、うねりにもしない。
  const slotWave = context.createPeriodicWave(new Float32Array([0, 0]), new Float32Array([0, 1]));
  const slotGain = context.createGain();
  slotGain.gain.value = 0;
  const slotGrain = context.createGain();
  const slotGrainFilter = context.createBiquadFilter();
  slotGrainFilter.type = "bandpass";
  slotGrainFilter.frequency.value = 14;
  slotGrainFilter.Q.value = 0.5;
  // 狭い帯域だけを通した雑音は小さいので、強さが平均の約 25% 揺れる所まで上げる。
  const grainDepth = context.createGain();
  grainDepth.gain.value = 13;
  whiteSource.connect(slotGrainFilter).connect(grainDepth).connect(slotGrain.gain);
  // 高い側ほど引く。スマートフォンのスピーカーは、600 Hz より下が約 8〜10 dB 小さい（iPhone Air の
  // 音の録画から見積もった）。平らなままだと、線が 600 Hz を越える約 23 km/h から先で裸のまま前へ出る。
  // 低い側の線は、転がる音の帯（250 Hz のまわり、480 Hz が厚い）の中を通るので、埋もれない量まで上げてある
  // （runningSoundMix の slotGain）。その分をここで引き、750 Hz より上は前とほぼ同じ量に保つ。
  const slotTilt = context.createBiquadFilter();
  slotTilt.type = "highshelf";
  slotTilt.frequency.value = 750;
  slotTilt.gain.value = -7;
  slotGrain.connect(slotGain).connect(slotTilt).connect(body);
  const slotTone = risingTone(slotWave, slotGrain, 7.1);

  const load = band(brownSource, "bandpass", 110, 1.6);
  // 5軸が、同じレールの凹凸を、軸の間隔だけ遅れて踏む。同じ角を5回踏むので、継目と同じ拍がつく。
  // 同じ速さで読み続けるので、間隔は崩れない。
  const railBus = context.createGain();
  const nearness = AXLE_FROM_CAB_M.map((fromCabM) => 1 / (1 + Math.max(0, fromCabM) / 16));
  railBus.gain.value = 1 / Math.hypot(...nearness);
  const railLengthS = length / context.sampleRate;
  const axles = AXLE_FROM_CAB_M.map((fromCabM, axle) => {
    const source = loop(railBuffer, railLengthS - 0.01 - (fromCabM * samplesPerM) / context.sampleRate);
    source.playbackRate.value = 0.01;
    const near = context.createGain();
    near.gain.value = nearness[axle];
    source.connect(near).connect(railBus);
    return source;
  });
  // 転がる音。強さは一定でなく、不規則に揺れる。帯は 250 Hz のまわりに置いたまま動かさない。
  // 700 Hz より上は落とす。ここに雑音が残ると、速い所で「シュー」と空気の音に聞こえる（作者 2026-12-31）。
  const rollingSway = unevenGain(wander(0.05, 0.35, 12), 0, 0.5);
  const rollingDull = context.createBiquadFilter();
  rollingDull.type = "lowpass";
  rollingDull.frequency.value = 650;
  rollingDull.Q.value = 0.5;
  const rollingEdge = context.createBiquadFilter();
  rollingEdge.type = "lowpass";
  rollingEdge.frequency.value = 700;
  rollingEdge.Q.value = 0;
  // 480 Hz のまわりを厚くする。小さいスピーカーでも残る所。
  const rollingBody = context.createBiquadFilter();
  rollingBody.type = "peaking";
  rollingBody.frequency.value = 480;
  rollingBody.Q.value = 0.8;
  rollingBody.gain.value = 3;
  rollingDull.connect(rollingEdge).connect(rollingBody).connect(rollingSway).connect(master);
  const rolling = band(railBus, "bandpass", 250, 1.2, rollingDull);
  // 床下の低い響き（165 Hz より下、75 Hz のまわりを厚く）。転がる音と同じ凹凸から作るので、重なる帯で
  // 山が立たないよう、向きを逆にして足す。
  const suspensionMass = context.createBiquadFilter();
  suspensionMass.type = "peaking";
  suspensionMass.frequency.value = 75;
  suspensionMass.Q.value = 1;
  suspensionMass.gain.value = 6;
  const suspensionRoom = context.createBiquadFilter();
  suspensionRoom.type = "lowpass";
  suspensionRoom.frequency.value = 320;
  suspensionRoom.Q.value = 0.7;
  const suspensionFlip = context.createGain();
  suspensionFlip.gain.value = -1;
  suspensionMass.connect(suspensionRoom).connect(suspensionFlip).connect(master);
  const suspension = band(railBus, "lowpass", 165, 1.8, suspensionMass);
  // 小さいスピーカーでは出ない低い層（約 20〜90 Hz）。約 20 t の車体が動く重さ。聞こえない低い音で、ほかの
  // 音が小さくならないよう、全体の音量を抑える仕組みを通さずに出す。
  const deepFloor = context.createBiquadFilter();
  deepFloor.type = "highpass";
  deepFloor.frequency.value = 20;
  deepFloor.Q.value = 0.7;
  const deepBody = context.createBiquadFilter();
  deepBody.type = "lowshelf";
  deepBody.frequency.value = 55;
  deepBody.gain.value = 7;
  deepFloor.connect(deepBody).connect(lowDestination);
  const deep = band(brownSource, "lowpass", 90, 0.9, deepFloor);
  // 制輪子の摩擦：中域の広い帯域（シャー）。高い純音にはしない。
  const friction = band(whiteSource, "bandpass", 1400, 0.9);

  // 運転士の弁を空気が通る音（シュー）。広い帯域で、高い側を落とす。
  const airDull = context.createBiquadFilter();
  airDull.type = "lowpass";
  airDull.frequency.value = 2600;
  airDull.Q.value = 0.5;
  airDull.connect(master);
  const airValve = band(whiteSource, "bandpass", 1050, 0.5, airDull);
  // 戸が走る音。戸板が溝と吊りレールを滑って、戸板ごと震える「ガー」。切れ目の無い音で、大きさが戸の速さに付く
  // （動き出して大きくなり、終わりの手前で絞られると小さくなる）。響きの高さは動かさない。短い音を並べた形
  // （カタカタ）は、銃のように聞こえた（作者 2027-01-01）。空気の音は audioRig.ts の一度きりの音。
  const doorPanel = context.createBiquadFilter();
  doorPanel.type = "lowpass";
  doorPanel.frequency.value = 1400;
  doorPanel.Q.value = 0.5;
  // 強さを不規則に揺らす（一定だと、機械の音でなく雑音に聞こえる）。
  const doorShake = unevenGain(wander(0.03, 0.12, 25), 0, 0.35);
  doorPanel.connect(doorShake).connect(master);
  const doorRollBand = band(brownSource, "bandpass", 330, 0.8, doorPanel);

  // 電動空気圧縮機：低い連打（ドドドド）。
  const compressorFilter = context.createBiquadFilter();
  compressorFilter.type = "lowpass";
  compressorFilter.frequency.value = 220;
  const compressorPulse = context.createGain();
  compressorPulse.gain.value = 0.5;
  const pulse = context.createOscillator();
  pulse.type = "square";
  pulse.frequency.value = 13;
  const pulseDepth = context.createGain();
  pulseDepth.gain.value = 0.5;
  pulse.connect(pulseDepth).connect(compressorPulse.gain);
  pulse.start();
  const compressorGain = context.createGain();
  compressorGain.gain.value = 0;
  brownSource.connect(compressorFilter).connect(compressorPulse).connect(compressorGain).connect(master);

  return {
    context, master, noiseBuffer: whiteBuffer,
    meshTone, meshToneGain, motorShaft, idlerShaft, wheelShaft,
    slotTone, slotGain, slotGrainFilter,
    gearFilter, gearFilter2, gearGain, axles,
    loadFilter: load.filter, loadGain: load.gain,
    rollingGain: rolling.gain,
    suspensionGain: suspension.gain, deepGain: deep.gain,
    frictionGain: friction.gain, airValveGain: airValve.gain, compressorGain, doorRollGain: doorRollBand.gain,
  };
}

/** `runningSoundMix` の結果を回路へ。`at` は context の時刻。 */
export function applyRunningSound(sound: RunningSound, mix: RunningSoundMix, at: number) {
  const set = (param: AudioParam, value: number, tau: number) => param.setTargetAtTime(value, at, tau);
  // 音程は速度で決まる。毎フレーム同じ時定数で追わせるので、倍音どうしの
  // 関係は崩れない。
  set(sound.meshTone.frequency, mix.gearHz, 0.04);
  set(sound.meshToneGain.gain, mix.meshToneGain, 0.12);
  set(sound.motorShaft.frequency, mix.motorShaftHz, 0.04);
  set(sound.idlerShaft.frequency, mix.idlerShaftHz, 0.04);
  set(sound.wheelShaft.frequency, mix.wheelHz, 0.04);
  set(sound.slotTone.frequency, mix.slotHz, 0.04);
  set(sound.slotGrainFilter.frequency, mix.slotGrainHz, 0.1);
  set(sound.slotGain.gain, mix.slotGain, 0.08);
  set(sound.gearFilter.frequency, mix.gearHz, 0.04);
  set(sound.gearFilter2.frequency, mix.gearHz, 0.04);
  set(sound.gearGain.gain, mix.gearGain, 0.12);
  set(sound.loadFilter.frequency, mix.loadHz, 0.1);
  set(sound.loadGain.gain, mix.loadGain, 0.06);
  sound.axles.forEach((axle) => set(axle.playbackRate, mix.railRate, 0.04));
  set(sound.rollingGain.gain, mix.rollingGain, 0.12);
  set(sound.suspensionGain.gain, mix.suspensionGain, 0.16);
  set(sound.deepGain.gain, mix.deepGain, 0.16);
  set(sound.frictionGain.gain, mix.frictionGain, 0.1);
  // 立ち上がりを丸くする。いきなり最大で始めると、叩く音になって断流器に聞こえる（作者、2026-12-26）。
  set(sound.airValveGain.gain, mix.airValveGain, 0.09);
  set(sound.compressorGain.gain, mix.compressorGain, 0.25);
  set(sound.doorRollGain.gain, mix.doorRollGain, 0.08);
}
