// 走行音。連続音の混ぜ方は runningSound.ts にあり、ここは
// 断流器・カム軸・レール継目といった一度きりの音を鳴らす。
import { createRunningSound, type RunningSound } from "./runningSound.ts";

export type AudioRig = {
  context: AudioContext;
  master: GainNode;
  /**
   * 小さいスピーカーでは出ない低い層（約 20〜90 Hz）の出口。全体の音量を抑える仕組み（compressor）を通さない。
   * 通すと、スマホでは聞こえない低い音が、聞こえている音を押し下げる。入り切りは master と一緒（useSound.ts）。
   */
  low: GainNode;
  noiseBuffer: AudioBuffer;
  /** 連続して鳴る走行音（歯車・電動機・転動・摩擦・圧縮機）。runningSound.ts。 */
  sound: RunningSound;
  /** iOS向けの無音を一度鳴らした（unlockAudioRig）。 */
  unlocked: boolean;
  /** `TractionState.events` の前回値。差だけ鳴らす。 */
  lastEvents: { camAdvance: number; lineBreakerClose: number; lineBreakerOpen: number } | null;
};

// iPhone。iOS SafariはWeb Audioを「環境音」として扱い、本体の
// 消音スイッチが入っていると鳴らさない。iOS 17以降は audioSession を
// "playback" にすれば鳴る。それより前は、無音の <audio> を操作の中で再生して
// 音声セッションを再生用へ切り替える。
const SILENT_WAV = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==";
let silentMedia: HTMLAudioElement | null = null;

/** iOS 17以降の audioSession を "playback" にする。操作の外でも書ける。書けたら true。 */
function setPlaybackAudioSessionType() {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!session) return false;
  try {
    session.type = "playback";
    return true;
  } catch {
    // 古い実装では書けない。
    return false;
  }
}

/**
 * iPhone・iPad（iPadOSのSafariは Macintosh を名乗るのでタッチ点の数で見分ける）。
 * ここでは AudioContext を操作の外で先に作らない。
 */
export function isAppleTouchDevice() {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

function preferPlaybackAudioSession() {
  if (setPlaybackAudioSessionType()) return;
  if (typeof Audio === "undefined") return;
  if (!silentMedia) {
    silentMedia = new Audio(SILENT_WAV);
    silentMedia.loop = true;
    silentMedia.setAttribute("playsinline", "");
  }
  if (silentMedia.paused) void silentMedia.play().catch(() => undefined);
}

/** 音を切ったら、iOS向けに鳴らしていた無音も止める。 */
export function pausePlaybackAudioSession() {
  silentMedia?.pause();
}

/**
 * 作者操作の中から呼ぶ。iOSは touchend・pointerup・click・keydown の中でしか
 * 音声の開始を許さない（タッチの pointerdown・pointermove は不可）。1サンプルの
 * 無音を鳴らすのは、古いiOSで resume() だけでは出力が開かないため。
 */
export function unlockAudioRig(rig: AudioRig) {
  preferPlaybackAudioSession();
  if (rig.unlocked && rig.context.state === "running") return;
  void rig.context.resume().catch(() => undefined);
  const source = rig.context.createBufferSource();
  source.buffer = rig.context.createBuffer(1, 1, rig.context.sampleRate);
  source.connect(rig.context.destination);
  source.start();
  rig.unlocked = true;
}

export function createAudioRig() {
  // 音声セッションの種類は AudioContext より先に決める。
  setPlaybackAudioSessionType();
  const context = new AudioContext();
  const master = context.createGain();
  master.gain.value = 0;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 14;
  compressor.ratio.value = 4;
  master.connect(compressor).connect(context.destination);
  const low = context.createGain();
  low.gain.value = 0;
  low.connect(context.destination);
  const sound = createRunningSound(context, master, Math.floor(Math.random() * 0xffffffff), low);
  return { context, master, low, noiseBuffer: sound.noiseBuffer, sound, unlocked: false, lastEvents: null } satisfies AudioRig;
}

/** 床の下で鳴り、床越しに聞こえる音の、高い側の落ち方（Hz）。 */
const UNDERFLOOR_HZ = 850;

/** 整数から決まる0〜1の値。同じ継目は、いつ通っても同じ音色になる。 */
function hash01(n: number) {
  const value = Math.sin(n * 12.9898 + 4.1414) * 43758.5453;
  return value - Math.floor(value);
}

/** 継目を越えた軸と、継目の距離程。 */
export interface RailJointStrike { axle: number; jointM: number }

/** 連接台車（TS-501）の1軸。電動機が無く、ばね下が軽い。 */
const TRAILER_AXLE = 2;

/**
 * 1軸が継目を越える「ドン」（railJoints.ts）。ノイズの破裂音を5つの高さで重ねる。
 * 鳴るのは車体でなく、車輪とばね下がレールを叩いて軌道の上で弾む動き。その高さ（約 60 Hz。52〜78 Hz の
 * 計算の中ほど）と、2倍・3倍あたりに力を寄せる（作者 2026-12-31：継目は低く重い）。いちばん低い層は
 * `rig.low` へ出す。330 Hz と 700 Hz の層は、低い音の出ない小さいスピーカーでも拍が残るように置く。
 * 正弦波にすると「ポン」という楽器の音になる。
 *
 * 継目ごとに音色を変え、大きさはほぼそろえる。大きさをばらすと、5軸の
 * 「タタン・タン・タタン」の拍が崩れる（作者、2026-12-23）。
 */
export function playRailJoint(rig: AudioRig, gain: number, delayS: number, { axle, jointM }: RailJointStrike) {
  const joint = Math.round(jointM);
  const trailer = axle === TRAILER_AXLE;
  const pass = 0.94 + Math.random() * 0.12;
  const weight = trailer ? 1.09 : 1;
  const pitch = (0.8 + 0.4 * hash01(joint)) * pass * weight;
  const bright = 0.7 + 0.6 * hash01(joint + 101);
  const g = gain * (0.85 + 0.3 * hash01(joint + 211)) * pass * (trailer ? 0.88 : 1);
  const strike = (band: number, q: number, level: number, durationS: number) => (
    playBurst(rig, { delayS, band, q, gain: level * g, durationS })
  );
  const bounce = 60 * weight;
  playBurst(rig, { delayS, band: bounce, q: 1.3, gain: 5 * g, durationS: 0.5, to: rig.low });
  strike(bounce * 2 * (0.94 + 0.12 * hash01(joint + 7)), 1.1, 3.0, 0.4);
  strike(bounce * 3 * (0.9 + 0.2 * hash01(joint)), 1, 1.7, 0.3);
  strike(330 * pitch, 0.9, 0.9, 0.2);
  strike(700 * pitch, 0.9, 0.16 * bright, 0.11);
}

/** 短いノイズの破裂音。`band` Hz を中心に、`durationS` で減衰する。床越しに聞こえる。 */
function playBurst(rig: AudioRig, { delayS = 0, band, q, gain, durationS, type = "bandpass", muffleHz = UNDERFLOOR_HZ, to = rig.master, attackS = 0 }: { to?: AudioNode; attackS?: number; delayS?: number; band: number; q: number; gain: number; durationS: number; type?: BiquadFilterType; muffleHz?: number }) {
  const now = rig.context.currentTime + delayS;
  const source = rig.context.createBufferSource();
  source.buffer = rig.noiseBuffer;
  const filter = rig.context.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = band;
  filter.Q.value = q;
  const floor = rig.context.createBiquadFilter();
  floor.type = "lowpass";
  floor.frequency.value = muffleHz;
  floor.Q.value = 0.6;
  const envelope = rig.context.createGain();
  if (attackS > 0) {
    // 空気の音は、当たる音と違って、少しかけて立ち上がる。
    envelope.gain.value = 0;
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(gain, now + attackS);
  } else envelope.gain.setValueAtTime(gain, now);
  envelope.gain.exponentialRampToValueAtTime(0.0001, now + attackS + durationS);
  source.connect(filter).connect(floor).connect(envelope).connect(to);
  source.start(now, Math.random() * 1.5);
  source.stop(now + attackS + durationS + 0.02);
}

/** カム軸が1段進む音。床下の小さな動作音で、走行音にほぼ隠れる。1回ずつ強さが違う。 */
export function playCamStep(rig: AudioRig) {
  const vary = 0.4 + Math.random();
  playBurst(rig, { band: 130, q: 0.9, gain: 0.012 * vary, durationS: 0.35 });
  playBurst(rig, { band: 420 * (0.8 + 0.4 * Math.random()), q: 0.9, gain: 0.004 * vary, durationS: 0.3 });
}

/**
 * 心皿まわりのすき間が詰まって、車体と台車が当たる音（pivotSlack.ts）。当たった速さの1.5乗で大きくなり
 * （速さが倍で約 9 dB。置いた値）、遠い所ほど小さい。静かに止まればほとんど聞こえず、急に止まるとはっきり
 * 聞こえる（作者 2026-12-30）。床下の重い鉄どうしなので、低く短い。
 */
export function playPivotKnock(rig: AudioRig, speedMs: number, fromCabM: number, delayS: number) {
  const g = Math.min(2.4, 0.625 * (speedMs / 0.025) ** 1.5) / (1 + Math.max(0, fromCabM) / 16);
  const pitch = 0.92 + 0.16 * Math.random();
  playBurst(rig, { delayS, band: 95 * pitch, q: 1, gain: 0.75 * g, durationS: 0.32 });
  playBurst(rig, { delayS, band: 230 * pitch, q: 1, gain: 0.5 * g, durationS: 0.2 });
  playBurst(rig, { delayS, band: 560 * pitch, q: 0.9, gain: 0.15 * g, durationS: 0.12 });
}

/**
 * 歯車のすき間が詰まる当たり。力の掛かっていない歯車は、歯と歯の間にすき間がある。電動機の力
 * （力行か電気ブレーキ）が掛かり始めた時に、1回だけ当たる。段が進む間は、歯は片側に当たった
 * ままなので鳴らない。
 */
export function playGearTakeUp(rig: AudioRig) {
  const vary = 0.8 + 0.4 * Math.random();
  playBurst(rig, { band: 180, q: 0.9, gain: 0.06 * vary, durationS: 0.3 });
  playBurst(rig, { band: 420, q: 0.9, gain: 0.04 * vary, durationS: 0.22 });
}

/**
 * 断流器。入るときは電流が流れていないので、ほとんど聞こえない。
 * 聞こえるのは、力行を止めて電流を切る瞬間（作者、2026-12-23）。
 */
export function playLineBreaker(rig: AudioRig, closing: boolean) {
  const g = closing ? 0.02 : 1;
  playBurst(rig, { band: 150, q: 0.9, gain: 0.18 * g, durationS: 0.5 });
  playBurst(rig, { band: 400, q: 0.9, gain: 0.09 * g, durationS: 0.4 });
  playBurst(rig, { band: 900, q: 0.9, gain: 0.022 * g, durationS: 0.3 });
}

/**
 * 戸・ステップの弁が切り替わった時の音。実物の扉の動画（阪堺モ501形・モ161形。帯ごとの大きさの移り変わりだけを
 * 測った）から読んだ形：
 * - 弁の「プシッ」と、機械が動く「ガチャ」：100 Hz〜3 kHz に広い短い音。約 0.1 秒で 20 dB 落ちる。どの動きにもある。
 * - 排気の「シューー」：戸が開く時だけ。閉めていた側の空気が抜ける音で、400 Hz〜9 kHz に広く、すぐ大きくなって、
 *   約 0.7 秒で 10 dB、2秒あまりで 20 dB 落ちる。閉まるだけの動画2本には、この長い音が無い。抜ける量は残りの圧力で
 *   決まるので、戸の速さには付かない。
 * `exhaustS` は、長い排気を鳴らす時の、弁を切り替えてから行き着くまでの時間（0 なら鳴らさない）。返す `stop` は、
 * 行き着いた時と、途中で向きを替えた時に呼ぶ（残りの排気を止める）。デハ200形の録音は無く、大きさは assumed。
 */
export function playDoorValve(rig: AudioRig, step: boolean, exhaustS: number) {
  const c = rig.context;
  const now = c.currentTime;
  const g = (step ? 0.6 : 1) * (0.85 + 0.3 * Math.random());
  // 弁の「プシュー」。立ち上がりを 40 ms かけ、0.5 秒で消える。鋭く短い音と低い当たりを重ねた形は、銃のように
  // 聞こえた（作者 2027-01-01）。
  playBurst(rig, { band: 2000, q: 0.5, gain: 0.06 * g, durationS: 0.5, attackS: 0.04, muffleHz: 5000 });
  if (exhaustS <= 0) return { stop() {} };
  const source = c.createBufferSource();
  source.buffer = rig.noiseBuffer;
  source.loop = true;
  const wide = c.createBiquadFilter();
  wide.type = "bandpass";
  wide.frequency.value = 2200;
  wide.Q.value = 0.35;
  const top = c.createBiquadFilter();
  top.type = "lowpass";
  top.frequency.value = 8000;
  top.Q.value = 0.5;
  const envelope = c.createGain();
  const peak = 0.045 * g;
  envelope.gain.value = 0;
  envelope.gain.setValueAtTime(0, now);
  envelope.gain.linearRampToValueAtTime(peak, now + 0.03);
  envelope.gain.exponentialRampToValueAtTime(peak * 0.32, now + 0.7);
  envelope.gain.exponentialRampToValueAtTime(peak * 0.1, now + Math.max(0.9, exhaustS));
  envelope.gain.linearRampToValueAtTime(0, now + Math.max(0.9, exhaustS) + 0.15);
  // 止める口は別に持つ。予定した落ち方を途中で消すと、大きさが前の節目の値へ跳ねる。
  const gate = c.createGain();
  source.connect(wide).connect(top).connect(envelope).connect(gate).connect(rig.master);
  source.start(now, Math.random());
  source.stop(now + Math.max(0.9, exhaustS) + 0.2);
  return {
    stop() {
      gate.gain.setTargetAtTime(0, c.currentTime, 0.04);
    },
  };
}

/**
 * 戸・ステップが行き着いて当たる音。終わりの手前で絞られて、ゆっくり着く。閉まる時は、戸板が戸当たりに当たる
 * ので、開く時より大きい。同じ動画で、行き着く所に 90〜140 Hz の山（まわりより約 9 dB）と、400 Hz〜2 kHz の
 * 短い山がある。700 Hz より上の層は、小さいスピーカーでも残る。
 */
export function playDoorStop(rig: AudioRig, step: boolean, closing: boolean) {
  const g = (step ? 0.55 : 1) * (closing ? 1.5 : 1) * (0.85 + 0.3 * Math.random());
  playBurst(rig, { band: 115, q: 1, gain: 0.16 * g, durationS: 0.3, attackS: 0.006 });
  playBurst(rig, { band: 420, q: 0.9, gain: 0.06 * g, durationS: 0.16, attackS: 0.006 });
  playBurst(rig, { band: 800, q: 0.8, gain: 0.02 * g, durationS: 0.1, attackS: 0.006, muffleHz: 1800 });
}

/** きしりの高さ（Hz）と、それぞれの大きさの比。車輪の板の響き（wheelSqueal.ts）。 */
const SQUEAL_PARTIALS = [[2050, 1], [3600, 0.35], [820, 0.25]] as const;

/**
 * 急な曲線で、車輪がレールの上を横にすべって鳴る音の1かたまり（wheelSqueal.ts）。高さは車輪の板の響きで、
 * 速さでは変わらない。雑音を細い帯に通して作るので、澄んだ音に細かい揺らぎが付く。立ち上がりは 0.12 秒で、
 * 長さの7割から消えていく。
 */
export function playSqueal(rig: AudioRig, level: number, durationS: number) {
  const c = rig.context;
  const now = c.currentTime;
  const detune = 0.985 + 0.03 * Math.random();
  for (const [hz, share] of SQUEAL_PARTIALS) {
    const source = c.createBufferSource();
    source.buffer = rig.noiseBuffer;
    source.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = hz * detune;
    filter.Q.value = 90;
    const envelope = c.createGain();
    envelope.gain.value = 0;
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(level * share, now + 0.12);
    envelope.gain.setValueAtTime(level * share, now + durationS * 0.7);
    envelope.gain.linearRampToValueAtTime(0, now + durationS);
    source.connect(filter).connect(envelope).connect(rig.master);
    source.start(now, Math.random());
    source.stop(now + durationS + 0.05);
  }
}
