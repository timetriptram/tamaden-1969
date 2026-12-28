// デハ200形の運動モデル：直巻電動機・電動カム軸20段の自動進段・SME-D。
//
// なぜ別モジュールにしたか：描画ループの中にあると、速度が何km/hまで出るか、
// 道玄坂を登れるか、発電ブレーキがどこで空気ブレーキへ替わるかを、runtimeを
// 動かさずに確かめられない（runDirection.ts、trainService.ts と同じ理由）。
//
// 数値はここに書かない。`REF-VEH-DEHA200-PERFORMANCE` の `model` が正本で、
// 二次資料の諸元（22 t・2.6 km/h/s・4×38 kW・20段）に合わせた宣言値である。
//
// 主回路（2台直列×2群の永久並列、直並列の渡りなし、弱め界磁なし）：
//   1群は架線電圧 V に、カム軸の抵抗 R_k と2台の電動機を直列につなぐ。
//   V = 2·(E + I·R_a) + I·R_k、逆起電力 E = K·Φ(I)·n（n は電動機の回転数）。
//   直巻なので磁束 Φ は界磁を流れる電流 I で決まり、大電流では飽和する（磁化曲線）。
//   回転力は Φ(I)·I に比例し、引張力は1時間定格の点（I_r で定格引張力）に合わせる。
//   回転数は車輪径と歯車比から速度に換算する。段が進むと R_k が減って電流が
//   跳ね上がり、速度が上がると逆起電力で電流が落ちる——この鋸歯がカム軸の
//   「カチ、カチ」と、体に来る小さな段付きの正体である。
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };

const G = 9.80665;
const KMH = 1 / 3.6;

const MASS_KG = (vehicle.unit.unitMassT.value + vehicle.model.passengerLoadT.value) * 1000;
const EFFECTIVE_MASS_KG = MASS_KG * vehicle.model.rotatingMassFactor.value;

const traction = vehicle.traction;
const curve = vehicle.model.motorCurve;
const WHEEL_DIAMETER_M = traction.wheelDiameterMm.value / 1000;
const [PINION_TEETH, , GEAR_TEETH] = traction.gearTeeth.value;
const LINE_V = traction.lineVoltageV.value;
const RATED_V = traction.motorRatedVoltageV.value;
const RATED_A = traction.motorRatedCurrentA.value;
const RATED_RPM = traction.motorRatedRpm.value;
/** 1時間定格の引張力（編成、N）。 */
const RATED_FORCE_N = traction.ratedTractiveEffortKgf.value * G;
const R_A = curve.armatureResistanceOhm.value;
const FLUX_CURRENT = curve.magnetization.currentRatio;
const FLUX_VALUE = curve.magnetization.fluxRatio;
const MECHANICAL_LOSS = curve.mechanicalLossRatio.value;

/** 主電動機の回転数（毎秒）。車輪510 mm、歯車比64/13。 */
export function motorRps(speedKmh: number) {
  return ((speedKmh / 3.6) / (Math.PI * WHEEL_DIAMETER_M)) * (GEAR_TEETH / PINION_TEETH);
}

/**
 * 磁化曲線の表の点ごとの傾き。表の間は単調な3次（Fritsch–Carlson）でつなぐ。
 * 直線でつなぐと、引張力の曲線に表の点で折れ目が出る。
 */
const FLUX_SLOPE = (() => {
  const count = FLUX_CURRENT.length;
  const secant = FLUX_CURRENT.slice(0, -1).map((x, k) => (FLUX_VALUE[k + 1] - FLUX_VALUE[k]) / (FLUX_CURRENT[k + 1] - x));
  const slope = FLUX_CURRENT.map((_, k) => {
    if (k === 0) return secant[0];
    if (k === count - 1) return secant[count - 2];
    return secant[k - 1] * secant[k] <= 0 ? 0 : (secant[k - 1] + secant[k]) / 2;
  });
  for (let k = 0; k < count - 1; k += 1) {
    if (secant[k] === 0) { slope[k] = 0; slope[k + 1] = 0; continue; }
    const a = slope[k] / secant[k];
    const b = slope[k + 1] / secant[k];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      slope[k] = t * a * secant[k];
      slope[k + 1] = t * b * secant[k];
    }
  }
  return slope;
})();

/** 磁化曲線：電流（A）→ 磁束（1時間定格の点を1とする比）。表の外は端の傾きで延ばす。 */
export function fluxRatio(currentA: number) {
  const x = Math.max(0, currentA) / RATED_A;
  const last = FLUX_CURRENT.length - 1;
  if (x >= FLUX_CURRENT[last]) return FLUX_VALUE[last] + FLUX_SLOPE[last] * (x - FLUX_CURRENT[last]);
  let k = 0;
  while (k < last - 1 && x > FLUX_CURRENT[k + 1]) k += 1;
  const h = FLUX_CURRENT[k + 1] - FLUX_CURRENT[k];
  const t = (x - FLUX_CURRENT[k]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * FLUX_VALUE[k] + (t3 - 2 * t2 + t) * h * FLUX_SLOPE[k]
    + (-2 * t3 + 3 * t2) * FLUX_VALUE[k + 1] + (t3 - t2) * h * FLUX_SLOPE[k + 1];
}

/** 逆起電力の定数（V/rpm、定格の磁束で）。定格の端子電圧・電流・回転数から。 */
const K_EMF = (RATED_V - RATED_A * R_A) / RATED_RPM;

/** 1台を流れる電流 I（A）での、編成の電磁的な引張力。回転力∝Φ(I)·I。損失を引く前。 */
function electromagneticForceN(currentA: number) {
  return RATED_FORCE_N * (1 + MECHANICAL_LOSS) * fluxRatio(currentA) * (Math.max(0, currentA) / RATED_A);
}

/**
 * 1台を流れる電流 I（A）・速度 v での、編成の輪周の引張力。電磁的な力から、
 * 回転数に比例する歯車・軸受・鉄損の分を引く。定格の点で定格引張力になる。
 */
export function forceAtCurrentN(currentA: number, speedKmh: number) {
  const rpmRatio = (motorRps(Math.max(0, speedKmh)) * 60) / RATED_RPM;
  return Math.max(0, electromagneticForceN(currentA) - RATED_FORCE_N * MECHANICAL_LOSS * rpmRatio);
}

/** 電磁的な引張力 F（N）を出す1台の電流（A）。electromagneticForceN の逆。 */
function currentForForceA(forceN: number) {
  if (forceN <= 0) return 0;
  let low = 0;
  let high = RATED_A * 8;
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const middle = (low + high) / 2;
    if (electromagneticForceN(middle) < forceN) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/**
 * カム軸の抵抗 R_k（Ω）・速度 v での、1台を流れる電流（A）。
 * V = 2·(K·Φ(I)·n + I·R_a) + I·R_k を I について解く（左辺は I について単調に増える）。
 */
function circuitCurrentA(seriesResistanceOhm: number, speedKmh: number) {
  const rpm = motorRps(Math.max(0, speedKmh)) * 60;
  const surplus = (current: number) => 2 * (K_EMF * fluxRatio(current) * rpm + current * R_A) + current * seriesResistanceOhm - LINE_V;
  if (surplus(0) >= 0) return 0;
  let low = 0;
  let high = LINE_V / (2 * R_A + seriesResistanceOhm);
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const middle = (low + high) / 2;
    if (surplus(middle) < 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export const CAM_STEPS = curve.camSteps.value;
const NOTCH_STEP_LIMIT = curve.notchStepLimit.value;
const CAM_STEP_INTERVAL_S = curve.camStepIntervalS.value;
const LINE_BREAKER_DELAY_S = curve.lineBreakerDelayS.value;

/**
 * カム軸の抵抗の段（Ω、1群あたり）。
 * 1段目は、電流を絞った起動の段。2段目から最終段までは、1段ごとに同じ幅だけ抵抗が減り、
 * 最終段で0になる。同じ三菱の同じ方式の南海モ501形（1957）のノッチ曲線の作りで、
 * 値はデハ200 の主電動機の定格電流の比で写した物（`REF-VEH-DEHA200-PERFORMANCE`）。
 * 止まっているとき、限流値の高いノッチほど、電流が限流値に届く段が先にある。だから
 * 発進では、カム軸がその段まで止まらずに回り、力は段を踏んで立ち上がる。
 */
const STEP_RESISTANCE_OHM = Array.from({ length: CAM_STEPS }, (_, index) => (
  index === 0 ? curve.firstStepResistanceOhm.value : curve.stepResistanceOhm.value * (CAM_STEPS - 1 - index)
));
/** 1段目の抵抗（Ω）。 */
const R_FIRST = STEP_RESISTANCE_OHM[0];

/**
 * ノッチごとの限流値（A）。電流がこれを下回ったら次の段へ。2〜4ノッチは
 * どれも最終段まで進み、限流値の違いが加速度の違いになる。値は宣言値（引張力換算で
 * 持ち、電流に直す）。
 */
const NOTCH_CURRENT_LIMIT_A = curve.notchCurrentLimitForceN.value.map((forceN) => currentForForceA(forceN));
/** 断流器を閉じてよい電流の上限（A）。P4 で段を進めた直後の山より上では閉じない。 */
const CLOSE_CURRENT_MAX_A = currentForForceA(curve.peakStartingForceN.value) * 1.1;
const SPOTTING_FIRST_KMH = curve.spotting.firstStepSpeedKmh.value;
const SPOTTING_LAST_KMH = curve.spotting.lastStepSpeedKmh.value;

const brake = vehicle.model.brake;
const SERVICE_MAX_FORCE_N = EFFECTIVE_MASS_KG * brake.serviceMaxDecelKmhS.value * KMH;
const DB_MAX_N = brake.dynamicBrakeMaxN.value;
const DB_MAX_POWER_W = brake.dynamicBrakeMaxPowerKw.value * 1000;
const DB_FADE_START = brake.dynamicBrakeFadeStartKmh.value;
const DB_FADE_END = brake.dynamicBrakeFadeEndKmh.value;
const DB_TAU_S = brake.dynamicBrakeTimeConstantS.value;
/** 電制1〜3の力。 */
const DB_STEPS_N = brake.dynamicBrakeStepsKmhS.value.map((decel) => EFFECTIVE_MASS_KG * decel * KMH);
const BC_SERVICE_KPA = brake.bcServiceMaxKpa.value;
const BC_EMERGENCY_KPA = brake.bcEmergencyKpa.value;
/** ブレーキシリンダー圧1 kPaあたりの制動力。空気だけの常用最大は、発電を合わせた常用最大より少し弱い。 */
const AIR_N_PER_KPA = (EFFECTIVE_MASS_KG * brake.airOnlyMaxDecelKmhS.value * KMH) / BC_SERVICE_KPA;
const BC_APPLY_TAU_S = brake.bcApplyTimeConstantS.value;
const BC_RELEASE_TAU_S = brake.bcReleaseTimeConstantS.value;

const resistance = vehicle.model.runningResistance;

export interface TractionInput {
  /** 主幹制御器。0＝切、1〜4。 */
  notch: number;
  /** ブレーキ弁（セルフラップ）。0＝運転（緩め）、1＝常用最大。 */
  brakeCommand: number;
  emergency: boolean;
  /** 距離程が増える向きに測った勾配（%）。 */
  gradePercent: number;
  /** 走行方向。勾配の符号を返すのに使う。 */
  direction: 1 | -1;
}

export interface TractionState {
  speedKmh: number;
  /** カム軸の段（1〜20）。断流器が開いているあいだも、カム軸はどこかの段にいる。 */
  camStep: number;
  lineBreakerClosed: boolean;
  /** 力行の引張力。 */
  tractionN: number;
  /** 発電ブレーキの力。 */
  electricBrakeN: number;
  /** 発電ブレーキの段（0〜3）。電制3段。 */
  dynamicBrakeStage: number;
  /** ブレーキシリンダー圧（kPa）。 */
  bcKpa: number;
  /** ブレーキシリンダーへ空気が入る速さ（kPa/s）。込めていなければ 0。込める音の量に使う。 */
  bcFillKpaS: number;
  /** ブレーキシリンダーから空気が抜ける速さ（kPa/s）。緩めの排気の音の量に使う。 */
  bcReleaseKpaS: number;
  /** 元空気だめ圧（kPa）。 */
  mrKpa: number;
  compressorOn: boolean;
  /** 直前の stepTraction での加速度（m/s²）。 */
  accelerationMs2: number;
  /**
   * 音のための出来事の累計。音側は前回値との差で鳴らす（何frameに1回呼ばれ
   * ても数え落とさない）。
   */
  events: { camAdvance: number; lineBreakerClose: number; lineBreakerOpen: number };
  /** 内部のタイマ。 */
  timers: { lineBreakerS: number; camS: number };
}

export function createTractionState(): TractionState {
  return {
    speedKmh: 0,
    camStep: 1,
    lineBreakerClosed: false,
    tractionN: 0,
    electricBrakeN: 0,
    dynamicBrakeStage: 0,
    bcKpa: BC_SERVICE_KPA * 0.5, bcFillKpaS: 0, bcReleaseKpaS: 0, // 留置中は保安ブレーキが掛かっている
    mrKpa: brake.mrStartKpa.value,
    compressorOn: false,
    accelerationMs2: 0,
    events: { camAdvance: 0, lineBreakerClose: 0, lineBreakerOpen: 0 },
    timers: { lineBreakerS: 0, camS: 0 },
  };
}

/** カム軸の段 k（1〜20）で残っている抵抗（Ω）。最終段は0。 */
const stepResistance = (step: number) => STEP_RESISTANCE_OHM[Math.min(CAM_STEPS, Math.max(1, step)) - 1];

/** 段 k・速度 v で、1台の主電動機を流れる電流（A）。段0は主回路が切れている。 */
export function motorCurrentA(step: number, speedKmh: number) {
  if (step <= 0) return 0;
  return circuitCurrentA(stepResistance(step), speedKmh);
}

/** 段 k・速度 v での力行の引張力。 */
export function motorForceN(step: number, speedKmh: number) {
  return forceAtCurrentN(motorCurrentA(step, speedKmh), speedKmh);
}

/**
 * 発電ブレーキが出せる最大の力。低速で弱まり、止まる直前には効かない。
 * 高速では電力の上限で頭を打つ（力＝電力÷速度）。
 */
export function dynamicBrakeAvailableN(speedKmh: number) {
  const fade = Math.max(0, Math.min(1, (speedKmh - DB_FADE_END) / (DB_FADE_START - DB_FADE_END)));
  const powerLimitN = speedKmh > 0 ? DB_MAX_POWER_W / (speedKmh * KMH) : Infinity;
  return Math.min(DB_MAX_N, powerLimitN) * fade;
}

/** 走行抵抗（m/s²）。 */
export function runningResistanceMs2(speedKmh: number) {
  return resistance.a.value + resistance.b.value * speedKmh + resistance.c.value * speedKmh * speedKmh;
}

const approach = (value: number, target: number, tauS: number, dt: number) => value + (target - value) * (1 - Math.exp(-dt / tauS));

/**
 * スポッティングで、惰行中にカム軸が待つ段。主電動機を他励の発電機として回すので、
 * 起電力は速さに比例し、待つ段は速さにまっすぐ比例して上がる。入れ直すと、その段では
 * 電流が限流値より低いので、弱い力から数段進んで全力になる。
 */
export function spottingStep(speedKmh: number) {
  const ratio = (speedKmh - SPOTTING_FIRST_KMH) / (SPOTTING_LAST_KMH - SPOTTING_FIRST_KMH);
  return Math.max(1, Math.min(CAM_STEPS, 1 + Math.floor(ratio * (CAM_STEPS - 1))));
}

/**
 * 1 step 進める。`dt` は 0.02 s 程度で呼ぶこと（カム軸の段は step の中で
 * 1段ずつしか進まない）。
 */
export function stepTraction(state: TractionState, input: TractionInput, dt: number) {
  const notch = Math.max(0, Math.min(4, Math.round(input.notch)));
  const brakeCommand = Math.max(0, Math.min(1, input.brakeCommand));
  // 力行とブレーキの連動：ブレーキが掛かっていれば主回路は入らない。
  const braking = input.emergency || brakeCommand > 0.02;
  const powerRequested = notch > 0 && !braking;
  const timers = state.timers;

  // --- 主回路：断流器とカム軸 -------------------------------------------
  if (!state.lineBreakerClosed || !powerRequested) {
    if (state.lineBreakerClosed) {
      state.lineBreakerClosed = false;
      state.events.lineBreakerOpen += 1;
      timers.camS = 0;
    }
    // スポッティング：主回路が切れているあいだ、カム軸は速さに合った段へ動いて待つ。
    // 動く速さは、力行で段を進めるときと同じ（同じ電動機が回す）。
    timers.camS += dt;
    const move = Math.sign(spottingStep(state.speedKmh) - state.camStep);
    if (move === 0) timers.camS = Math.min(timers.camS, CAM_STEP_INTERVAL_S);
    else if (timers.camS >= CAM_STEP_INTERVAL_S) {
      state.camStep += move;
      timers.camS = 0;
      state.events.camAdvance += 1;
    }
    if (!powerRequested) timers.lineBreakerS = 0;
    else {
      // 断流器は、カム軸が速さに合う段より先にいるあいだは閉じない（閉じると最大の
      // 電流を超える）。手前にいるときは閉じて、そこから自動で進む。
      timers.lineBreakerS += dt;
      if (timers.lineBreakerS >= LINE_BREAKER_DELAY_S && motorCurrentA(state.camStep, state.speedKmh) <= CLOSE_CURRENT_MAX_A) {
        state.lineBreakerClosed = true;
        timers.camS = 0;
        state.events.lineBreakerClose += 1;
      }
    }
  } else {
    // 自動進段：電流が限流値を下回ったら次の段へ。
    timers.camS += dt;
    const limit = NOTCH_STEP_LIMIT[notch];
    const currentLimitA = NOTCH_CURRENT_LIMIT_A[notch];
    if (
      state.camStep < limit
      && timers.camS >= CAM_STEP_INTERVAL_S
      && motorCurrentA(state.camStep, state.speedKmh) < currentLimitA
    ) {
      state.camStep += 1;
      timers.camS = 0;
      state.events.camAdvance += 1;
    }
  }
  state.tractionN = state.lineBreakerClosed ? motorForceN(state.camStep, state.speedKmh) : 0;

  // --- ブレーキ：発電ブレーキを先に使い、足りないぶんを空気で ------------
  const demandN = input.emergency ? 0 : brakeCommand * SERVICE_MAX_FORCE_N;
  const electricTarget = state.speedKmh > 0.1 ? Math.min(demandN, dynamicBrakeAvailableN(state.speedKmh)) : 0;
  state.electricBrakeN = approach(state.electricBrakeN, electricTarget, DB_TAU_S, dt);
  if (electricTarget <= 0 && state.electricBrakeN < 1) state.electricBrakeN = 0;
  state.dynamicBrakeStage = state.electricBrakeN < 1 ? 0 : 1 + DB_STEPS_N.slice(0, 2).filter((stepN) => state.electricBrakeN > stepN + 1).length;

  const bcTarget = input.emergency
    ? BC_EMERGENCY_KPA
    : Math.max(0, Math.min(BC_SERVICE_KPA, (demandN - electricTarget) / AIR_N_PER_KPA));
  const before = state.bcKpa;
  // 空気は元空気だめから来るので、それより高くは込められない。
  const bcGoal = Math.min(bcTarget, state.mrKpa);
  state.bcKpa = approach(state.bcKpa, bcGoal, bcGoal > state.bcKpa ? BC_APPLY_TAU_S : BC_RELEASE_TAU_S, dt);
  if (state.bcKpa < 0.5 && bcGoal === 0) state.bcKpa = 0;
  const released = Math.max(0, before - state.bcKpa);
  state.bcReleaseKpaS = dt > 0 ? released / dt : 0;
  state.bcFillKpaS = dt > 0 ? Math.max(0, state.bcKpa - before) / dt : 0;
  state.mrKpa -= released * brake.mrConsumptionPerBcKpa.value;
  if (state.mrKpa < brake.compressorOnKpa.value) state.compressorOn = true;
  if (state.mrKpa >= brake.compressorOffKpa.value) state.compressorOn = false;
  if (state.compressorOn) state.mrKpa += brake.compressorRateKpaS.value * dt;

  // --- 運動 ---------------------------------------------------------------
  const airBrakeN = state.bcKpa * AIR_N_PER_KPA;
  const resistN = runningResistanceMs2(state.speedKmh) * MASS_KG;
  const gradeN = MASS_KG * G * (input.direction * input.gradePercent) / 100;
  const brakeN = state.electricBrakeN + airBrakeN;
  let accel = (state.tractionN - resistN - gradeN - (state.speedKmh > 0 ? brakeN : 0)) / EFFECTIVE_MASS_KG;
  if (state.speedKmh <= 0) {
    // 止まっているとき：ブレーキと抵抗は動き出す力を打ち消すだけ（後退はしない）。
    const net = state.tractionN - gradeN;
    const hold = brakeN + resistN;
    accel = net > hold ? (net - hold) / EFFECTIVE_MASS_KG : 0;
  }
  state.speedKmh = Math.max(0, state.speedKmh + accel * dt * 3.6);
  state.accelerationMs2 = accel;
  return state;
}

/**
 * 運転台の電流計が指す主回路の電流（A）。2群の合計で、力行が＋、発電ブレーキが−。
 * 力行・発電ブレーキとも、引張力（制動力）を出す1台の電流を磁化曲線から逆に求めて
 * 2倍する。電流計がどこを測っていたかは推定（Inferred）。
 */
export function ammeterCurrentA(state: Pick<TractionState, "tractionN" | "electricBrakeN">) {
  return 2 * (currentForForceA(state.tractionN) - currentForForceA(state.electricBrakeN));
}

export const TRACTION_CONSTANTS = Object.freeze({
  massKg: MASS_KG,
  effectiveMassKg: EFFECTIVE_MASS_KG,
  firstStepResistanceOhm: R_FIRST,
  closeCurrentMaxA: CLOSE_CURRENT_MAX_A,
  stepResistanceOhm: STEP_RESISTANCE_OHM,
  notchCurrentLimitA: NOTCH_CURRENT_LIMIT_A,
  dynamicBrakeMaxN: DB_MAX_N,
  serviceMaxForceN: SERVICE_MAX_FORCE_N,
  bcServiceMaxKpa: BC_SERVICE_KPA,
  bcEmergencyKpa: BC_EMERGENCY_KPA,
  notchStepLimit: NOTCH_STEP_LIMIT,
});


/**
 * 歯車の噛み合い周波数（Hz）。中空軸平行カルダンの「うなり」の基音。
 * 中間歯車を挟んでも、2か所の噛み合いはどちらも ピニオン歯数×電動機回転数
 * （＝大歯車歯数×車輪回転数）で同じになる。40 km/hで約443 Hz。
 */
export function gearMeshHz(speedKmh: number) {
  return PINION_TEETH * motorRps(speedKmh);
}
