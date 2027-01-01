// 自列車の側扉の開け閉め（2026-11-14 作者：停留場でボタンを押して開け、もう一度押して閉める）。
// 運転の状態（simulationStep.ts）の一部で、three.js には依存しない。戸板を動かすのは deha200Door.ts の
// poseDoorLeaves と poseDoorSteps。設計の元は backlog/deha200-door-opening-plan.md。
import { stopCentreFor } from "./safetyZoneLayout.ts";
import { STOPS } from "./tamadenRoute.ts";

/** 停止目標の窓（運転台の停止目標の計器と同じ ±18 m）。この中で止まっていれば扉を開けられる。 */
export const STOP_WINDOW_M = 18;
/** 止まっているとみなす速さ [km/h]（終端の折り返しの判定と同じ 0.2 km/h）。 */
export const DOOR_STANDSTILL_KMH = 0.2;
/** 戸が開き切る・閉まり切るまでの時間（2026-11-16 作者）。日立評論 1951年10月「路面電車用日立DY-24型戸閉装置」
 *  の開閉時間 2〜4 s（試験では 2.5〜3.5 s）の中ほど。玉川線もこの戸閉装置を1950年から試験した（第5表、8台）。
 *  デハ200形の値そのものは分からない。弁を切り替えてから戸が動き出すまでの間（DOOR_START_LAG_S）を含む。 */
export const DOOR_TRAVEL_S = 3;
/** 弁を切り替えてから、戸が動き出すまでの時間。出どころは下の DOOR_STEP_START_LAG_S と同じ記事の同じ値で、
 *  こちらは記事が測った物そのもの（引戸の戸閉機械。observed。デハ200形の値ではない）。 */
export const DOOR_START_LAG_S = 0.27;

/** ステップが出切る・収まり切るまでの時間（2026-12-19 作者：1 秒ぐらい）。弁を切り替えてから動き出すまでの間
 *  （DOOR_STEP_START_LAG_S）を含む。資料に値は無い（守谷の記事は順番だけを書く）。 */
export const DOOR_STEP_TRAVEL_S = 1;
/**
 * 弁を切り替えてから、ステップが動き出すまでの時間。久保澤稔・金子榮「路面電車用日立DY-24型戸閉装置について」
 * （『日立評論』第33巻第10号、1951年10月）のオシログラム（第10図・第3表）で、引戸の戸閉機械の起動遅れは、圧・戸の
 * 重さ・開閉時間を変えても 0.26〜0.28 s（observed。簡易測定器の第8図では約 0.3 s）。戸の機械の値を、ステップの
 * シリンダへ借りた（assumed。2026-12-19 作者が、この記事の形を借りる案を選んだ）。
 */
export const DOOR_STEP_START_LAG_S = 0.27;
/**
 * ステップの速さの形（2026-12-19 作者：空気圧なら、まっすぐ一定には動かず、一気に動いて最後は「シュー」とゆっくり
 * 収まる）。行程の進み具合 p（0＝動き始め、1＝行き着く）に対する速さの比。上の日立評論の記事の、戸の行程と時間の
 * 曲線（第8図・第10図）から形を借りた。記事から読んだ事（observed、引戸の戸閉機械について）：
 *   - 動き出すと、なだらかに速くなり、ほぼ一定の速さ（約 0.8 m/s）で進む。
 *   - 終わりの手前で排気が絞られ（クッション）、いったんほぼ止まる。クッションの距離は行程の約1割
 *     （第11図・第4表で 6〜16%）。
 *   - 残りをゆっくり進んで行き着く。開閉時間を延ばすと、延びるのはクッションの後だけ（起動からクッションまでは
 *     約 1.8 s で変わらない）。3.0 s の記録では、クッションに入るのが 1.8〜2.1 s。
 * ステップへの当て方（assumed）：動いている時間のうち、クッションまでと後の割合を、3.0 s の記録（約 1.65 s と
 * 約 1.0 s）に合わせた。デハ200形のステップのシリンダの絞りや緩衝の値は分からない。
 *   - 行程の2割まで：いちばん速い所の 15% から立ち上がる。
 *   - 行程の 86% まで：いちばん速い。
 *   - 86〜90%：クッションに入り、いちばん速い所の 13% まで落ちる。
 *   - 残りの1割：その遅さのまま行き着く。
 */
export function doorStepSpeedRatio(progress: number) {
  const p = Math.max(0, Math.min(1, progress));
  const { startRatio, riseTo, cushionFrom, creepFrom, creepRatio } = DOOR_STEP_SPEED;
  if (p < riseTo) return startRatio + ((1 - startRatio) * p) / riseTo;
  if (p < cushionFrom) return 1;
  if (p < creepFrom) return 1 - ((1 - creepRatio) * (p - cushionFrom)) / (creepFrom - cushionFrom);
  return creepRatio;
}
const DOOR_STEP_SPEED = { startRatio: 0.15, riseTo: 0.2, cushionFrom: 0.86, creepFrom: 0.9, creepRatio: 0.13 } as const;
/** いちばん速い所の速さ [行程/s]。動いている時間が DOOR_STEP_TRAVEL_S − DOOR_STEP_START_LAG_S になるよう、上の形を
 *  積分して決める（∫dp/比）。 */
const PEAK_TRAVEL_S = (
  (DOOR_STEP_SPEED.riseTo / (1 - DOOR_STEP_SPEED.startRatio)) * Math.log(1 / DOOR_STEP_SPEED.startRatio)
  + (DOOR_STEP_SPEED.cushionFrom - DOOR_STEP_SPEED.riseTo)
  + ((DOOR_STEP_SPEED.creepFrom - DOOR_STEP_SPEED.cushionFrom) / (1 - DOOR_STEP_SPEED.creepRatio)) * Math.log(1 / DOOR_STEP_SPEED.creepRatio)
  + (1 - DOOR_STEP_SPEED.creepFrom) / DOOR_STEP_SPEED.creepRatio
);
const DOOR_STEP_PEAK_PER_S = PEAK_TRAVEL_S / (DOOR_STEP_TRAVEL_S - DOOR_STEP_START_LAG_S);
/**
 * 戸板の速さの形（2026-12-19 作者：空気圧で動く物は、まっすぐ一定には動かない。速さのめりはりを空気圧らしく）。
 * 形は上の doorStepSpeedRatio と同じ。もとは戸の記録から読んだ形なので、戸にはそのまま当たる。3.0 s のとき、
 * 動き出して約 1.5 s（弁を切り替えてから約 1.8 s）でクッションに入り、残りの1割に約 1 s かける。記事の 3.0 s の
 * 記録（クッションに入るのが 1.8〜2.1 s）に合う。いちばん速い所は行程の 0.72 倍/s で、両開きの1枚（0.71 m）で
 * 約 0.5 m/s、片開き（1.06 m）で約 0.8 m/s。記事の 0.7〜0.8 m/s は行程 0.8 m の戸の値で、片開きの 1.06 m は記事の
 * 行程の範囲（0.4〜0.88 m）の外（assumed）。
 */
export const doorLeafSpeedRatio = doorStepSpeedRatio;
const DOOR_PEAK_PER_S = PEAK_TRAVEL_S / (DOOR_TRAVEL_S - DOOR_START_LAG_S);

/**
 * ステップを出さない停留場（2026-12-19 作者：渋谷の乗り場では出さなくてよい）。渋谷は玉電ビル2階の、床の高い
 * ホーム。『工芸ニュース』1955-09 p.35 は「路面停留所に使う折畳式ステップ」と書く。渋谷で出さなかったことを
 * 写した資料は見つかっていない（inferred）。
 */
const STOPS_WITHOUT_STEP: ReadonlySet<string> = new Set(["shibuya"]);

export type DoorPhase = "closed" | "opening" | "open" | "closing";

export interface DoorState {
  /** 運転士が選んだ側：開ける・閉める。 */
  command: "open" | "closed";
  /** 開けると決めてから弁を切り替えるまで、あと待つ時間 [s]。運転席から外へ回り込むあいだ（doorView.ts）。 */
  holdS: number;
  /** 戸の開き具合。0＝閉まり切り、1＝開き切り。戸板の位置そのもの（行程に対する割合）。 */
  openFraction: number;
  /** 戸の弁を切り替えてから経った時間 [s]。戸が端（閉まり切り・開き切り）で止まったまま、反対の端へ動かそうと
   *  している間だけ進み、DOOR_START_LAG_S に届くと戸が動き出す。ほかのときは 0。 */
  doorLagS: number;
  /** ステップの出具合。0＝収まり切り（裾と同じ面）、1＝出切り。 */
  stepFraction: number;
  /** ステップの弁を切り替えてから経った時間 [s]。ステップが端（収まり切り・出切り）で止まったまま、反対の端へ
   *  向かう指令を受けている間だけ進み、DOOR_STEP_START_LAG_S に届くとステップが動き出す。ほかのときは 0。 */
  stepLagS: number;
}

export const createDoorState = (): DoorState => ({ command: "closed", holdS: 0, openFraction: 0, doorLagS: 0, stepFraction: 0, stepLagS: 0 });

export function doorPhase(doors: DoorState): DoorPhase {
  if (doors.command === "open") return doors.openFraction >= 1 ? "open" : "opening";
  return doors.openFraction <= 0 && doors.stepFraction <= 0 ? "closed" : "closing";
}

/**
 * 戸が閉まり切り、ステップも収まり切っているか。そうなるまで力行は効かない（戸閉め連動）。ステップが出たまま
 * 走ると安全地帯や車に当たるので、ステップの収まりも条件に入れた（inferred。守谷の図-5 には、ステップの位置を
 * 取るドラムスイッチがある）。
 */
export const doorsClosed = (doors: DoorState) => doors.command === "closed" && doors.openFraction <= 0 && doors.stepFraction <= 0;

/** いちばん近い停留場までの距離 [m]。車体の中心から測る（安全地帯の中心に車体の中心を合わせて停まる）。 */
export function nearestStopDistanceM(trainCentreM: number) {
  // 島が向きごとに前後にずれる停留場（大橋）では、どちらの向きの停止位置でもよい。
  return STOPS.reduce((best, stop) => Math.min(best, Math.abs(stopCentreFor(stop, 1) - trainCentreM), Math.abs(stopCentreFor(stop, -1) - trainCentreM)), Infinity);
}

/** 扉を開けてよいか：停留場の窓の中で止まっている。 */
export function canOpenDoors(speedKmh: number, trainCentreM: number) {
  return speedKmh < DOOR_STANDSTILL_KMH && nearestStopDistanceM(trainCentreM) <= STOP_WINDOW_M;
}

/** その位置（車体の中心）で戸を開けるとき、ステップを出すか。いちばん近い停留場で決める。 */
export function stepsUsedAt(trainCentreM: number) {
  const nearest = STOPS.reduce((best, stop) => (Math.abs(stop.distance - trainCentreM) < Math.abs(best.distance - trainCentreM) ? stop : best));
  return !STOPS_WITHOUT_STEP.has(nearest.id);
}

/**
 * 戸とステップを `dtS` だけ動かす。順番は守谷之男「玉電200形 その技術」（『鉄道ピクトリアル』p.132）のとおり：
 * 車掌スイッチを開にすると、ステップが出てから戸が開く。閉めるときは、戸が閉まってからステップが収まる。
 * `useSteps` が false の停留場（渋谷）では、ステップを出さずに戸だけを開ける。
 */
export function stepDoors(doors: DoorState, dtS: number, useSteps = true) {
  if (doors.command === "closed") doors.holdS = 0;
  // 待ちの無い頃に撮った操作の記録（filmTape.ts）には holdS が無い。
  const heldS = doors.holdS > 0 ? Math.min(dtS, doors.holdS) : 0;
  if (heldS > 0) doors.holdS -= heldS;
  let leftS = dtS - heldS;
  if (leftS <= 0) return;
  // 戸もステップも、端から動き出すときに間があり、動き出すと行程の進み具合で速さが変わる（doorStepSpeedRatio）。
  // 細かく刻んで進める。途中で向きを替えたときは、間を入れずにその位置の速さで戻る。
  const move = (key: "openFraction" | "stepFraction", lagKey: "doorLagS" | "stepLagS", target: 0 | 1, peakPerS: number, lagS: number) => {
    if (doors[key] === target) return;
    if (doors[key] === 1 - target) {
      const waitS = Math.min(leftS, lagS - doors[lagKey]);
      doors[lagKey] += waitS;
      leftS -= waitS;
      if (doors[lagKey] < lagS) return;
    }
    const slices = 8;
    for (let slice = 0; slice < slices && leftS > 0 && doors[key] !== target; slice += 1) {
      const sliceS = Math.min(leftS, dtS / slices);
      const progress = target === 1 ? doors[key] : 1 - doors[key];
      const speed = peakPerS * doorStepSpeedRatio(progress);
      const remaining = 1 - progress;
      if (speed * sliceS >= remaining) {
        doors[key] = target;
        leftS -= remaining / speed;
      } else {
        doors[key] += (target === 1 ? 1 : -1) * speed * sliceS;
        leftS -= sliceS;
      }
    }
  };
  const moveStep = (target: 0 | 1) => move("stepFraction", "stepLagS", target, DOOR_STEP_PEAK_PER_S, DOOR_STEP_START_LAG_S);
  const moveLeaf = (target: 0 | 1) => move("openFraction", "doorLagS", target, DOOR_PEAK_PER_S, DOOR_START_LAG_S);
  if (doors.command === "open") {
    if (useSteps) moveStep(1);
    if (!useSteps || doors.stepFraction >= 1) moveLeaf(1);
  } else {
    moveLeaf(0);
    if (doors.openFraction <= 0) moveStep(0);
  }
  // 端で止まっていて、そこが行き先なら、弁は切り替わっていない。
  const stepTarget = doors.command === "open" && useSteps ? 1 : 0;
  if (doors.stepFraction === stepTarget || (doors.stepFraction !== 0 && doors.stepFraction !== 1)) doors.stepLagS = 0;
  const leafTarget = doors.command === "open" ? 1 : 0;
  if (doors.openFraction === leafTarget || (doors.openFraction !== 0 && doors.openFraction !== 1)) doors.doorLagS = 0;
}

/** すぐに閉めた姿へ戻す（ワープ・転線・リセット。電車をその場から動かす操作）。 */
export function shutDoorsAtOnce(doors: DoorState) {
  doors.command = "closed";
  doors.holdS = 0;
  doors.openFraction = 0;
  doors.doorLagS = 0;
  doors.stepFraction = 0;
  doors.stepLagS = 0;
}

/** 戸板の速さ（いちばん速い所を 1）。止まっている間と、弁を切り替えてから動き出すまでの間は 0。戸が走る音の元。 */
export function doorLeafSpeed(doors: DoorState) {
  if (doors.openFraction <= 0 || doors.openFraction >= 1) return 0;
  return doorLeafSpeedRatio(doors.command === "open" ? doors.openFraction : 1 - doors.openFraction);
}

type DoorMoment = Pick<DoorState, "command" | "openFraction" | "stepFraction" | "doorLagS" | "stepLagS">;

/**
 * 前の frame から今までに、戸・ステップの弁が切り替わったか。空気の音（弁の「プシッ」と排気）を鳴らす合図。
 * 端で止まっていた物は、動き出しの間（doorLagS・stepLagS）が始まった時。動いている途中で向きを替えた時も、
 * その場で切り替わる。
 */
export function doorValveSwitches(before: DoorMoment, doors: DoorState) {
  const inside = (fraction: number) => fraction > 0 && fraction < 1;
  const turned = before.command !== doors.command;
  const switched = (lagBefore: number, lagNow: number, wasAt: number, nowAt: number) => (
    (lagBefore <= 0 && lagNow > 0) || (turned && inside(wasAt)) || (!inside(wasAt) && inside(nowAt) && lagBefore <= 0)
  );
  return {
    leaf: switched(before.doorLagS, doors.doorLagS, before.openFraction, doors.openFraction),
    step: switched(before.stepLagS, doors.stepLagS, before.stepFraction, doors.stepFraction),
  };
}

/** 行き着く手前の、ゆっくり進む区間（行程の1割）。ここから端へ着いたときだけ、当たる音を鳴らす。 */
const ARRIVAL_ZONE = 1 - DOOR_STEP_SPEED.creepFrom;

/**
 * 前の frame から今までに、戸・ステップが端へ行き着いたか。ワープなどで一気に閉めた姿へ戻したとき
 * （shutDoorsAtOnce）は、手前の区間を通らないので数えない。
 */
export function doorArrivals(before: Pick<DoorState, "openFraction" | "stepFraction">, doors: DoorState) {
  const arrived = (was: number, now: number) => (now === 0 || now === 1) && was !== now && Math.abs(was - now) <= ARRIVAL_ZONE + 1e-6;
  return { leaf: arrived(before.openFraction, doors.openFraction), step: arrived(before.stepFraction, doors.stepFraction) };
}
