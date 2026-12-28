// 練習（Practice.tsx）の順番と、「できた」の決まり。乗る人が自分で動かした結果だけを見て、手順は決めつけない：
// 先にほかの事を済ませていたら、その歩は飛ばす。
import type { CameraMode } from "./cameraControls.ts";
import { COLOR_LOOK_IDS } from "./colorLook.ts";
import { GINZA_DEPOT_FROM_M, MARK_CITY_EAST_M, OPEN_SKY_FROM_M, OSAKA_FOOT_M, OSAKA_TOP_M } from "./practiceRoute.ts";
import { DEDICATED_TRACK_END_M } from "./routeFrame.ts";
import { DOWN, nextStopFor, stopBefore, terminusStopFor, type RunDirection } from "./runDirection.ts";
import { STOP_WINDOW_M, type DoorPhase } from "./doorControl.ts";
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { stopOffsetOf } from "./stopArrival.ts";
import { STOPS } from "./tamadenRoute.ts";

/**
 * 渋谷から大橋まで（2026-12-28 作者「デモはここを越えて大橋までやってもいい」）。見回す → 1969年へ → 運転席へ → 発車 → 見回す・寄る →
 * 専用軌道で2025年と見比べる → 上通に停車 → 扉を開ける → 色を選ぶ → 扉を閉める → 発車 → 空の下で2025年と見比べる → 大坂を下る → 大橋に停車 → 扉 → 発車。
 * どの歩も、乗る人が1つ触ると次へ進む（同日作者「基本アクションにすると進む」）。視点も年代も乗る人がボタンで替え、ガイドは替えない
 * （同日作者「勝手に操作しないで」）。読むだけの札は無く、路線の話は停留場へ走るあいだに出す（practiceRoute.ts）。見比べるのは
 * 走りながら2度、色は最初の停留場で選ぶ（同日作者「面白い機能は先に見せる」）。扉を開けているあいだは外から見ているので、そこで選ぶと
 * デハ200と街の両方の色が替わるのが見える（2026-12-29 作者）。大橋の扉は、閉める所までで1つの歩（開いたままでは発車できない）。前は
 * 大橋の車庫で一時停止して外から見比べ、色は最後に選んでいた。ほかの所から始めた人には、そこに無い歩を飛ばす（practiceStepBarred）。
 */
export const PRACTICE_CHAPTERS = [
  ["turn", "year"], ["cab"], ["go", "look"], ["trackNow", "trackThen"], ["stop", "doors", "colour", "shut"], ["leave", "skyNow", "skyThen", "slope"],
  ["stopOhashi", "doorsOhashi", "backThen", "leaveOhashi"],
] as const;
export const PRACTICE_STEPS = PRACTICE_CHAPTERS.flat();
export type PracticeStep = (typeof PRACTICE_STEPS)[number];
/** 停車・扉・発車は2度ずつある。中身は同じ物。 */
export const isStopStep = (step: PracticeStep | null | undefined) => step === "stop" || step === "stopOhashi";
export const isDoorStep = (step: PracticeStep | null | undefined) => step === "doors" || step === "shut" || step === "doorsOhashi";
export const isLeaveStep = (step: PracticeStep | null | undefined) => step === "leave" || step === "leaveOhashi";
/** 走りながら2025年を見て、1969年へ戻る歩。 */
export const isNowStep = (step: PracticeStep | null | undefined) => step === "trackNow" || step === "skyNow";
export const isThenStep = (step: PracticeStep | null | undefined) => step === "trackThen" || step === "skyThen" || step === "backThen";
/** 発車の前に替える年代と、走りながら見比べる年代。どちらも乗る人が押す。どちらの版で始めても同じ（1969年で始めたら、最初の2つの歩は飛ばす）。 */
export const PRACTICE_YEAR = "1969";
export const PRACTICE_BACK_YEAR = "2025";
/** 試してもらう色の数。5つ全部を押したら進む（2026-12-29 作者「色選択は5つぜんぶおしたらすすむ」。前は3つ）。 */
export const PRACTICE_LOOKS = COLOR_LOOK_IDS.length;

export interface PracticeNow {
  /** 乗る人が選んだ視点。 */
  cameraMode: CameraMode;
  /** 今の版の年。 */
  year: string;
  power: number;
  brake: number;
  emergency: boolean;
  speedKmh: number;
  /** 見回す歩に来てから、画面をなぞったか、寄り引きしたか。 */
  looked: boolean;
  doors: DoorPhase;
  /** 扉を扱えるか（停留場の扉の開く範囲で止まっている）。 */
  doorsOperable: boolean;
  /** 止まる歩に来てから、扉を開けたか。 */
  doorsShown: boolean;
  /** 色を選ぶ歩に来てから、選んだ色の数。同じ色は数えない。 */
  looksTried: number;
  /** 街の入れ替えが済んでいるか。 */
  worldReady: boolean;
  /** 車体の中心の距離程と、走る向き。 */
  trainCentreM: number;
  direction: RunDirection;
  /** 次に来る停留場まで [m]。 */
  aheadM: number;
  /** いちばん近い停留場の停止位置を、どれだけ過ぎたか [m]。手前は負。 */
  pastM: number;
}

type Stop = (typeof STOPS)[number];
/**
 * 練習を始めた所の停留場（停まっているか、出たばかり）。止まる所に数えると、発車してすぐ「ブレーキを回して」と、いま出た
 * 停留場に止まるように言ってしまう。
 */
export function practiceLeavingStop(trainCentreM: number, direction: RunDirection): Stop | null {
  return STOPS.find((stop) => {
    const pastM = (trainCentreM - stopCentreFor(stop, direction)) * direction;
    return pastM >= -STOP_WINDOW_M && pastM <= PRACTICE_NEAR_M;
  }) ?? null;
}
/** 練習で次に来る停留場。始めた所の停留場は飛ばす。 */
function practiceNextStop(trainCentreM: number, direction: RunDirection, leaving: Stop | null): Stop {
  const next = nextStopFor(trainCentreM, direction);
  return next === leaving ? STOPS[STOPS.indexOf(next) + direction] ?? next : next;
}
/** 止まる所に数える停留場。出てきた起点と、練習を始めた所は除く。 */
const practiceStops = (direction: RunDirection, leaving: Stop | null) => STOPS.filter((stop) => stop !== leaving && stopBefore(stop, direction) !== null);

/** 車体の中心の距離程から、練習で使う停留場までの距離。 */
export function practiceStopDistances(trainCentreM: number, direction: RunDirection, leaving: Stop | null = null): Pick<PracticeNow, "aheadM" | "pastM"> {
  const past = (stop: Stop) => (trainCentreM - stopCentreFor(stop, direction)) * direction;
  const pastM = practiceStops(direction, leaving).map(past).reduce((best, m) => (Math.abs(m) < Math.abs(best) ? m : best), -Infinity);
  return { aheadM: Math.abs(past(practiceNextStop(trainCentreM, direction, leaving))), pastM };
}

/** 練習で止まる停留場。止まったとみる範囲に入っていれば、停止位置を少し過ぎても、着いた停留場のまま（次の停留場の名前に替えない）。 */
export function practiceStopFor(trainCentreM: number, direction: RunDirection, leaving: Stop | null = null): Stop {
  const here = practiceStops(direction, leaving).find((stop) => Math.abs(stopCentreFor(stop, direction) - trainCentreM) <= PRACTICE_NEAR_M);
  return here ?? practiceNextStop(trainCentreM, direction, leaving);
}

/**
 * 練習を終えた所から先の停留場と、運転区間の端までの残り [m]。いちばん近い停留場は着いた所と見る（少し手前で止まっても、
 * 同じ停留場を「次は」と言わない）。扉を開けていれば（`doorsShown`）、反対の向きの停止位置に止まっていても着いている。端に着いていれば null。
 */
export function practiceOnward(trainCentreM: number, direction: RunDirection, doorsShown = false): { stop: (typeof STOPS)[number]; toEndM: number } | null {
  const away = (stop: (typeof STOPS)[number]) => Math.abs(stopCentreFor(stop, direction) - trainCentreM);
  const here = STOPS.reduce((best, stop) => (away(stop) < away(best) ? stop : best));
  // 扉の開く範囲より手前で止まったら、これから着くのはまだその停留場。
  const reached = doorsShown || stopOffsetOf((trainCentreM - stopCentreFor(here, direction)) * direction).side !== "short" || away(here) <= STOP_WINDOW_M;
  const stop = reached ? STOPS[STOPS.indexOf(here) + (direction === DOWN ? 1 : -1)] : here;
  return stop ? { stop, toEndM: away(terminusStopFor(direction)) } : null;
}

/** 止まった所が扉の開く範囲から外れていれば、停止位置の手前か過ぎか、何 m か。入っていれば null（「停車」と言ってよい）。 */
export function practiceStopOffset(trainCentreM: number, direction: RunDirection, leaving: Stop | null = null) {
  const pastM = (trainCentreM - stopCentreFor(practiceStopFor(trainCentreM, direction, leaving), direction)) * direction;
  return Math.abs(pastM) <= STOP_WINDOW_M ? null : stopOffsetOf(pastM);
}

/** 「進んだ」と言う速さ [km/h]。目で見て動いていると分かる速さ（assumed）。 */
export const PRACTICE_GO_KMH = 3;
/** 「止まった」と言う速さ [km/h]。 */
const STOPPED_KMH = 0.3;
/** 停留場にこれだけ近づいたら、止まる歩の前の歩は飛ばす [m]。上通へ着く速さ（約40 km/h）での、ブレーキの合図の所。 */
export const PRACTICE_BRAKE_CUE_M = 110;
/** ブレーキの合図を見てから掛けるまでの長さ [s] と、弱めのブレーキの減速度 [m/s²]。過ぎると戻れないので、手前で止まる側へ寄せる。 */
const CUE = { reactS: 4, slowMps2: 0.6 } as const;
/**
 * この速さで走っているときに、ブレーキの合図を出す所 [m]。2〜4段で走ってきて、合図を見てから2〜4秒後に弱・中・強のどれで掛けても、
 * 手前なら言われたとおり進み直して、ほとんどが扉の開く範囲に止まる（practice.test.mjs）。発車してすぐに出すと、上通の手前の坂の途中で止まる（2026-12-26 作者「駅に着いたらにした
 * 方がいい」「坂で止まってしまった」）。前はどの速さでも110 m 手前で、少しずつ進み直す人には早すぎ、大坂を下った勢いの人には遅すぎた。
 */
export const practiceBrakeCueM = (speedKmh: number) => {
  const mps = Math.abs(speedKmh) / 3.6;
  return mps * CUE.reactS + mps ** 2 / (2 * CUE.slowMps2);
};
/**
 * 停止位置をこれだけ過ぎて止まっても、練習の「止まる」ができたとみる [m]。何 m 過ぎたかを言う（practiceStopOffset）。手前で止まった人には、
 * 扉の開く範囲（±18 m）まで進むように言う。前は60 m 手前でも済みにしていて、合図どおりに掛けた人の半分以上が扉の歩を見られなかった。
 */
export const PRACTICE_NEAR_M = 60;
/** 止まってしまった所から、また走り出したと言う速さ [km/h]。 */
const MOVING_AGAIN_KMH = 8;

/** 止まる歩の中の段：停留場まで走る（ride）・手前で止まってしまった（short）・ブレーキを掛ける（brake）。 */
export type PracticeStopPhase = "ride" | "short" | "brake";
export function practiceStopPhase(now: Pick<PracticeNow, "power" | "brake" | "speedKmh" | "aheadM" | "pastM">): PracticeStopPhase {
  const speed = Math.abs(now.speedKmh);
  if (now.pastM >= -STOP_WINDOW_M && now.pastM <= PRACTICE_NEAR_M) return "brake";
  if (speed < STOPPED_KMH) return "short";
  if (now.aheadM <= practiceBrakeCueM(speed) || (now.brake > 0 && now.aheadM <= practiceBrakeCueM(SLOPE_KMH.fast))) return "brake";
  // 合図どおりに強く掛けた人は、速さが落ちるほど合図の所が近づいて外へ出るので、掛けているあいだは合図のまま（上の行）。停止位置のそばまで少しずつ進む人と、動き出したばかりの人には、進むように言い続ける。
  return now.aheadM <= PRACTICE_NEAR_M || (now.power > 0 && speed < MOVING_AGAIN_KMH) ? "short" : "ride";
}

/** 大坂を下る速さの上と下 [km/h]。上は、大橋の合図（practiceBrakeCueM）で止まれる速さ。何もしないと、坂の下で75 km/h になる。 */
const SLOPE_KMH = { fast: 45, slow: 20 } as const;
/** 坂を下る歩の中の段：速すぎる（fast）・ちょうどよい（ok）・ブレーキが強すぎる（slow）。 */
export type PracticeSlopePhase = "fast" | "ok" | "slow";
export const practiceSlopePhase = (speedKmh: number): PracticeSlopePhase =>
  Math.abs(speedKmh) > SLOPE_KMH.fast ? "fast" : Math.abs(speedKmh) < SLOPE_KMH.slow ? "slow" : "ok";

/** 渋谷のホームの上屋が終わる所 [m]（shibuya-terminal-rec2.json の canopyToRouteM）。 */
const SHIBUYA_CANOPY_END_M = 54;
/** その歩を言い始める所 [m]。見回すのは渋谷のホームの上屋を抜けてから、見比べるのは今のマークシティに入ってからと上通の先から、坂の速さは大坂の上から。ほかの所から始めた練習では待たない。 */
export const PRACTICE_FROM_M: Partial<Record<PracticeStep, number>> = { look: SHIBUYA_CANOPY_END_M, trackNow: MARK_CITY_EAST_M, skyNow: OPEN_SKY_FROM_M, skyThen: OPEN_SKY_FROM_M, slope: OSAKA_TOP_M };
/** 何もなぞらない人に、見比べる歩を先に言う所 [m]。上屋を抜けてから、時速30 km でおよそ8秒。 */
const LOOK_UNTIL_M = 125;
export const practiceStepReady = (step: PracticeStep, trainCentreM: number, direction: RunDirection) =>
  direction !== DOWN || trainCentreM >= (PRACTICE_FROM_M[step] ?? 0);

/**
 * 済まないまま、言う所を通り過ぎたか。次の停留場のブレーキの合図まで来たら、止まる歩の前の物は飛ばす。渋谷を出た所の「見回す」は、
 * マークシティの中ほどで飛ばす（見比べる所を残す）。その先で始めた人には、大坂の上で飛ばす（坂の速さを先に言う）。
 */
export const practiceStepLate = (step: PracticeStep, now: Pick<PracticeNow, "aheadM" | "trainCentreM" | "direction">) =>
  (PRACTICE_STEPS.indexOf(step) < PRACTICE_STEPS.indexOf("stop") && now.aheadM <= PRACTICE_BRAKE_CUE_M)
  || (step === "look" && now.direction === DOWN && (now.trainCentreM >= OSAKA_TOP_M || (now.trainCentreM >= LOOK_UNTIL_M && now.trainCentreM < DEDICATED_TRACK_END_M)));

/**
 * 今の歩を飛ばすか。停まる位置のそばで始めた練習では、いちど合図の外へ出る（`beenFar`）まで飛ばさない。
 */
export function practiceLapse(step: PracticeStep, now: Parameters<typeof practiceStepLate>[1], beenFar: boolean) {
  const far = beenFar || now.aheadM > PRACTICE_BRAKE_CUE_M;
  return { far, lapsed: far && practiceStepLate(step, now) };
}

export function practiceStepDone(step: PracticeStep, now: PracticeNow): boolean {
  switch (step) {
    // 惰行でも、もう走っている人には言わない。
    case "go": return Math.abs(now.speedKmh) >= PRACTICE_GO_KMH;
    // 行き過ぎて5秒戻した人は、ブレーキを掛けたまま走っている所へ戻る。発車とは言わない。
    case "leave": case "leaveOhashi": return Math.abs(now.speedKmh) >= PRACTICE_GO_KMH && now.brake === 0;
    case "turn": case "look": return now.looked;
    case "cab": return now.cameraMode === "cab";
    case "year": case "trackThen": case "skyThen": case "backThen": return now.year === PRACTICE_YEAR && now.worldReady;
    case "trackNow": case "skyNow": return now.year === PRACTICE_BACK_YEAR && now.worldReady;
    case "doors": return now.doorsShown && now.doors !== "opening";
    case "shut": case "doorsOhashi": return now.doorsShown && now.doors === "closed";
    case "stop": case "stopOhashi": return Math.abs(now.speedKmh) < STOPPED_KMH && (now.brake > 0 || now.emergency) && now.pastM >= -STOP_WINDOW_M && now.pastM <= PRACTICE_NEAR_M;
    // 坂を下り切るまでが1つの歩。
    case "slope": return now.direction === DOWN && now.trainCentreM >= OSAKA_FOOT_M;
    case "colour": return now.looksTried >= PRACTICE_LOOKS;
  }
}

/**
 * 今いる所ではできない歩か。渋谷のホームで電車を外から見ているとき以外の「見回す」・扉の開く範囲から外れて止まったとき・開けずに走り出した
 * ときの扉、走り出したあとの色、通り過ぎた（か、向きが違って通らない）見比べる所と坂と大橋、運転区間の端での発車。
 */
export function practiceStepBarred(step: PracticeStep, now: Pick<PracticeNow, "doorsOperable" | "year" | "cameraMode" | "speedKmh" | "trainCentreM" | "direction">): boolean {
  const beyond = (m: number) => now.direction !== DOWN || now.trainCentreM > m;
  switch (step) {
    case "turn": return now.year === PRACTICE_YEAR || now.cameraMode !== "follow" || Math.abs(now.speedKmh) >= PRACTICE_GO_KMH || beyond(MARK_CITY_EAST_M);
    // 銀座線の車庫が見えたら、その話をする。
    case "trackNow": return beyond(GINZA_DEPOT_FROM_M);
    // 道路へ出たら、もう「専用軌道へ戻る」と言わない。戻していない人には、上通で色の前に言う。
    case "trackThen": return beyond(DEDICATED_TRACK_END_M);
    // 上通を通り過ぎた人と、その先で始めた人は、大橋で止まる。坂は飛ばさない。
    case "stop": return now.direction === DOWN && beyond(stopCentreFor(UEMICHI, DOWN) + PRACTICE_NEAR_M) && !beyond(OSAKA_FOOT_M);
    case "doors": case "shut": case "doorsOhashi": return !now.doorsOperable;
    // 色は、止まっているあいだに選ぶ。走り出したら、先の話をする。
    case "colour": case "backThen": return Math.abs(now.speedKmh) >= PRACTICE_GO_KMH;
    case "leave": case "leaveOhashi": return (stopCentreFor(terminusStopFor(now.direction), now.direction) - now.trainCentreM) * now.direction <= PRACTICE_NEAR_M;
    case "skyNow": case "skyThen": return beyond(OSAKA_TOP_M);
    case "slope": return beyond(OSAKA_FOOT_M);
    case "stopOhashi": return beyond(stopCentreFor(OHASHI, DOWN) + PRACTICE_NEAR_M);
    default: return false;
  }
}
const [UEMICHI, OHASHI] = ["uemichi", "ohashi"].map((id) => STOPS.find((stop) => stop.id === id)!);

/** `from` から後ろで、まだできていない最初の歩。残っていなければ `PRACTICE_STEPS.length`。 */
export function nextPracticeStep(from: number, now: PracticeNow): number {
  let index = from;
  while (index < PRACTICE_STEPS.length && (practiceStepDone(PRACTICE_STEPS[index], now) || practiceStepBarred(PRACTICE_STEPS[index], now))) index += 1;
  return index;
}
/**
 * 停まる歩を済ませたあとで、その停留場の手前へ戻った人に、やり直してもらう歩（行き過ぎて5秒戻した・渋谷で折り返した）。戻していなければ null。
 * 戻さないと、先の歩を待つ札のまま、ブレーキの合図も扉も出ずに停留場を通り過ぎる。
 */
export function practiceStepAgain(step: PracticeStep, now: Pick<PracticeNow, "trainCentreM" | "direction">): PracticeStep | null {
  if (now.direction !== DOWN) return null;
  const at = PRACTICE_STEPS.indexOf(step);
  return ([["stop", UEMICHI], ["stopOhashi", OHASHI]] as const).find(([stop, place]) =>
    at > PRACTICE_STEPS.indexOf(stop) && now.trainCentreM < stopCentreFor(place, DOWN) - STOP_WINDOW_M - AGAIN_SLACK_M)?.[0] ?? null;
}
/** 扉の開く範囲のちょうど端に止まった人を、やり直しと見ない分 [m]。 */
const AGAIN_SLACK_M = 5;

/** 始める歩。もう1969年にいるなら、1969年へ替える歩は出さない。 */
export const firstPracticeStep = (now: Omit<Parameters<typeof practiceStepBarred>[1], "doorsOperable">): PracticeStep =>
  now.year === PRACTICE_YEAR ? "cab" : practiceStepBarred("turn", { ...now, doorsOperable: false }) ? "year" : "turn";
