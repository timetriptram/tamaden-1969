"use client";

// 練習（2026-12-26 作者「デモを出しながら、ハンズオンで実際に動かしてやる方がいい」）。札を1枚ずつ出し、その通りに
// 動かせたら次へ進む。見せる所は本物の部品で、把手は LeverGuide.tsx の手本、ほかは同じ指（TouchHint.tsx）で指す。
// 読むだけで待つ札は作らず、街や電車の話は、走っているあいだと、待つあいだに動くカメラ（guideOpening.ts）で添える（2026-12-28 作者
// 「ただ読むだけじゃなくてインタラクティブなガイドにする、その上で時間の空きに補足するくらいで」）。画面では「ガイド付き」と呼ぶ
// （2026-12-27 作者「ガイド付き、ガイドなしみたいな感じでもいい」）。選ぶのは乗る人（StartGuide.tsx）。「乗り方」の窓からも始められ、「やめる」でいつでも抜けられる。
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { useTr } from "./locale.ts";
import type { DoorPhase } from "./doorControl.ts";
import { PRACTICE_BACK_YEAR, PRACTICE_BRAKE_CUE_M, PRACTICE_CHAPTERS, PRACTICE_LOOKS, PRACTICE_NEAR_M, PRACTICE_STEPS, PRACTICE_YEAR, isDoorStep, isLeaveStep, isStopStep, nextPracticeStep, practiceLapse, practiceLeavingStop, practiceStepBarred, practiceStepDone, practiceStepLate, practiceStopDistances, type PracticeNow, type PracticeSlopePhase, type PracticeStep, type PracticeStopPhase } from "./practiceSteps.ts";
import { HUSH_MS, TOWN_MS, type OpeningPart } from "./guideOpening.ts";
import type { RouteNoteId } from "./practiceRoute.ts";
import type { stopOffsetOf } from "./stopArrival.ts";
import { currentColorLook, onColorLookChange, type ColorLookId } from "./colorLook.ts";
import { JointBeat } from "./JointBeat.tsx";
import { DoorStepPicture } from "./DoorStepFigure.tsx";
import { SwipeArrow, TouchFinger } from "./TouchHint.tsx";
import { CAMERA_MODE_SHORT, RIDER_VIEWS, type RiderView } from "./viewNames.ts";

export interface PracticeState { /** 始めた所の停留場（practiceLeavingStop）。 */ leaving: ReturnType<typeof practiceLeavingStop>; /** 始めた所から、止まる停留場まで [m]。 */ fromM: number; index: number; /** できた事を言っているあいだ。 */ praise: boolean; /** 言い始めた時刻（performance.now）。 */ praisedAt?: number; /** 1969年を見せている途中で2025年へ戻した。もう一度押すのを待つ。 */ again?: boolean; /** 止まる歩に来てから、扉を開けた。 */ doorsShown?: boolean }
/** できた事を言う長さ [ms]。停車・扉・見回しは添えた一言も、年代のときは街の一言も読めるように長くする。 */
const PRAISE_MS = 1500;
const PRAISE_NOTE_MS = 2500;
/** 発車したら、行き先を言って一息おく。次の停留場やブレーキの話は、すぐには出さない（2026-12-28 作者「すぐに大橋だと急なので渋谷駅を発車とかいれて」）。 */
const PRAISE_DEPART_MS = 4000;
const PRAISE_YEAR_MS = HUSH_MS + 2600;
/** 車庫と、同じ所の2025年は、引いた画を見る時間も要る。 */
const PRAISE_DEPOT_MS = 5000;
const PRAISE_COLOUR_MS = 5000;
const isYearStep = (step: PracticeStep | null | undefined) => step === "year" || step === "depotNow" || step === "depotThen";
/** 何も言わずに次へ進む歩：坂を下り切ったあとと、再開したあと。すぐ次の操作がある。 */
const isSilentStep = (step: PracticeStep | null) => step === "slope" || step === "resume";
const praiseMsOf = (step: PracticeStep | null | undefined, town: boolean) => town ? TOWN_MS
  : step === "go" || isLeaveStep(step) ? PRAISE_DEPART_MS
    : step === "outside" || step === "depotNow" ? PRAISE_DEPOT_MS : step === "colour" ? PRAISE_COLOUR_MS
      : isYearStep(step) ? PRAISE_YEAR_MS : isStopStep(step) || isDoorStep(step) || step === "look" ? PRAISE_NOTE_MS : PRAISE_MS;
/** 路線の説明を1つ出しておく短くても長さ [ms]。読んでいる途中で次へ替えない。 */
const NOTE_MIN_MS = 4500;
/** 継目の絵は、ひと回り（globals.css の --beat-s、5秒）見せる。 */
const BEAT_MIN_MS = 5200;
/** なぞったと数える長さ [px]。触っただけの揺れと分ける。 */
const LOOK_PX = 50;
/** 指す部品の位置を測り直す間隔 [ms]。一覧の開け閉めや年代の切り替えで動く。 */
const TRACK_MS = 200;

export const practiceStepOf = (practice: PracticeState | null): PracticeStep | null => (practice && !practice.praise ? PRACTICE_STEPS[practice.index] ?? null : null);

/** 発車したら、いま出た停留場を止まる所から外し、扉は次の停留場で数え直す。 */
const leftStop = ({ trainCentreM, direction }: PracticeNow) => {
  const leaving = practiceLeavingStop(trainCentreM, direction);
  return { leaving, fromM: practiceStopDistances(trainCentreM, direction, leaving).aheadM, doorsShown: false };
};

/** 今の操作を見て、練習を先へ進める。`town` は、替わった1969年の街を引いて見せているあいだ。`onFinish` は最後まで来たとき。 */
export function usePractice(practice: PracticeState | null, setPractice: Dispatch<SetStateAction<PracticeState | null>>, now: Omit<PracticeNow, "looked" | "doorsShown" | "looksTried">, town: boolean, onFinish: () => void): number {
  // 見回す歩に来てからなぞった分だけを数える。
  const looking = practice !== null && PRACTICE_STEPS[practice.index] === "look";
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    if (!looking) return;
    let from: { id: number; x: number; y: number } | null = null;
    const down = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".three-canvas")) from = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const move = (event: PointerEvent) => {
      if (from?.id === event.pointerId && Math.hypot(event.clientX - from.x, event.clientY - from.y) >= LOOK_PX) setLooked(true);
    };
    const up = (event: PointerEvent) => { if (from?.id === event.pointerId) from = null; };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      setLooked(false);
    };
  }, [looking]);

  // 色は、選ぶ歩に来てから替えた分だけを数える。
  const colouring = practice !== null && !practice.praise && PRACTICE_STEPS[practice.index] === "colour";
  const [looks, setLooks] = useState<readonly ColorLookId[]>([]);
  useEffect(() => {
    if (!colouring) return;
    const off = onColorLookChange(() => setLooks((tried) => (tried.includes(currentColorLook()) ? tried : [...tried, currentColorLook()])));
    return () => { off(); setLooks([]); };
  }, [colouring]);
  const looksTried = looks.length;

  // 扉は、止まる歩に来てから開いた分だけを数える。発車したら、次の停留場で数え直す。
  const doorsShown = practice?.doorsShown ?? false;
  const stopping = PRACTICE_STEPS[practice?.index ?? 0];
  const opened = practice !== null && (isStopStep(stopping) || isDoorStep(stopping)) && now.doors !== "closed";
  useEffect(() => { if (opened) setPractice((current) => current && { ...current, doorsShown: true }); }, [opened, setPractice]);

  const latest = useRef<PracticeNow>({ ...now, looked, doorsShown, looksTried });
  useEffect(() => { latest.current = { ...now, looked, doorsShown, looksTried }; });
  const step = practiceStepOf(practice);
  // 「済んだ」と「もうできない」が同じときに起きても（坂を下り切ったとき）、1つしか進めない。
  const at = practice?.index ?? -1;
  const goOn = useCallback((from: number) => setPractice((current) => {
    if (!current || current.index !== from) return current;
    const index = nextPracticeStep(from + 1, latest.current);
    // 札が替わる前に走り出した人は、発車の歩が飛ぶ。それでも、出た停留場は止まる所から外す。
    const left = PRACTICE_STEPS.slice(from + 1, index).some(isLeaveStep);
    return { ...current, ...(left ? leftStop(latest.current) : null), praise: false, index };
  }), [setPractice]);
  const done = practice !== null && step !== null && practiceStepDone(step, { ...now, looked, doorsShown, looksTried });
  useEffect(() => {
    if (!done) return;
    if (isSilentStep(step)) { goOn(at); return; }
    const leftNow = isLeaveStep(step) ? leftStop(latest.current) : null;
    setPractice((current) => {
      if (!current || current.index !== at) return current;
      return { ...current, ...leftNow, praise: true, praisedAt: performance.now() };
    });
  }, [done, step, at, goOn, setPractice]);
  const praise = practice?.praise ?? false;
  const praisedStep = practice && PRACTICE_STEPS[practice.index];
  const praiseMs = praiseMsOf(praisedStep, town);
  // 1969年の街を見せている途中で2025年へ戻したら、1969 を押す所からやり直す。戻さないと、2025年の街を「1969年の渋谷」と呼び続ける。
  const undone = praise && praisedStep === "year" && now.year !== PRACTICE_YEAR;
  useEffect(() => { if (undone) setPractice((current) => current && { ...current, praise: false, again: true }); }, [undone, setPractice]);
  // 言い始めてからの長さで数える。途中で視点を替えて長さが変わっても、数え直さない。
  const praisedAt = practice?.praisedAt ?? 0;
  useEffect(() => {
    if (!praise) return;
    const timer = window.setTimeout(() => goOn(at), Math.max(0, praisedAt + praiseMs - performance.now()));
    return () => window.clearTimeout(timer);
  }, [praise, praisedAt, praiseMs, at, goOn]);
  // 済まない歩を、済まないまま通り過ぎたら次へ進む。停まる位置のそばで始めた練習では、いちど離れるまで待つ。
  const began = practice !== null;
  const farRef = useRef(false);
  useEffect(() => { farRef.current = false; }, [began]);
  const far = now.aheadM > PRACTICE_BRAKE_CUE_M;
  const late = step !== null && practiceStepLate(step, now);
  useEffect(() => {
    if (step === null) return;
    const { far: beenFar, lapsed } = practiceLapse(step, latest.current, farRef.current);
    farRef.current = beenFar;
    if (lapsed) goOn(at);
  }, [step, far, late, at, goOn]);
  const barred = step !== null && practiceStepBarred(step, now);
  useEffect(() => { if (barred) goOn(at); }, [barred, at, goOn]);
  const finished = practice !== null && practice.index >= PRACTICE_STEPS.length;
  useEffect(() => { if (finished) onFinish(); }, [finished, onFinish]);
  return looksTried;
}

/** 替わっても、前の物を短くても `NOTE_MIN_MS`（継目の絵は `BEAT_MIN_MS`）は残す。`null`（説明の無い所）へは同じだけ待ち、`active` でなければすぐ消す。 */
function useHeldNote(note: RouteNoteId | null, active: boolean): RouteNoteId | null {
  const [shown, setShown] = useState<RouteNoteId | null>(null);
  const since = useRef(0);
  useEffect(() => {
    if (active && note === shown) return;
    const wait = active && shown ? Math.max(0, since.current + (shown === "jointBeat" ? BEAT_MIN_MS : NOTE_MIN_MS) - performance.now()) : 0;
    const timer = window.setTimeout(() => { since.current = performance.now(); setShown(active ? note : null); }, wait);
    return () => window.clearTimeout(timer);
  }, [note, active, shown]);
  return active ? shown ?? note : null;
}

/** 押す部品を、輪と指で指す。 */
function TapHint({ target }: { target: string }) {
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const rect = document.querySelector(target)?.getBoundingClientRect();
      setBox((now) => {
        if (!rect || rect.width === 0) return null;
        const { left, top, width, height } = rect;
        return now && now.left === left && now.top === top && now.width === width && now.height === height ? now : { left, top, width, height };
      });
    };
    measure();
    const timer = window.setInterval(measure, TRACK_MS);
    return () => window.clearInterval(timer);
  }, [target]);
  const shell = document.querySelector(".sim-shell");
  if (!box || !shell) return null;
  // 右上のボタンは運転画面（.sim-stage）の外にあって上に重なるので、輪と指はその外側に描く。
  return createPortal(
    <div className="tap-hint" style={box} aria-hidden="true">
      <svg viewBox="-40 -34 100 126"><g className="tap-hint-move"><TouchFinger /></g></svg>
    </div>,
    shell,
  );
}

/** 時刻 `since` から `ms` のあいだだけ真。メニューを開いて札を出し直しても、数え直さない。 */
function useHush(on: boolean, since: number, ms: number) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setOver(true), Math.max(0, since + ms - performance.now()));
    return () => { window.clearTimeout(timer); setOver(false); };
  }, [on, since, ms]);
  return on && !over;
}

/** 「できた」の札が次へ替わるまでに満ちる帯。出し直しても、途中から続ける。 */
function PraiseBar({ since, ms }: { since: number; ms: number }) {
  const [passedMs] = useState(() => Math.max(0, performance.now() - since));
  return <i data-timed="true" style={{ animationDuration: `${ms}ms`, animationDelay: `${-passedMs}ms` }} />;
}

export function Practice({ practice, opening, tower, year, waiting, slopePhase, depotAwayM, looksTried, powered, doors, stepsUsed, doorOutside, viewMenuOpen, bound, runEnd, returnTo, stopName, stopAwayM, stopOffset, stopPhase, routeNote, onward, onClose }: {
  practice: PracticeState;
  /** 渋谷から始めたときの、待つあいだの場面（guideOpening.ts）。 */
  opening: OpeningPart | null;
  /** カメラが引いて、玉電ビルが見えている所。 */
  tower: boolean;
  /** 今の版の年。 */
  year: string;
  /** 次の歩を言う所まで、まだ走っている途中か（practiceStepReady）。 */
  waiting: boolean;
  /** 大坂を下る速さ。 */
  slopePhase: PracticeSlopePhase;
  /** 大橋の車庫の前まで [m]。 */
  depotAwayM: number;
  /** 選んだ色の数。 */
  looksTried: number;
  /** マスコンが入っているか。 */
  powered: boolean;
  viewMenuOpen: boolean;
  /** 電車の行き先と、走れる範囲の端の停留場と、折り返したあとの行き先。英語でも漢字のまま。 */
  bound: string;
  runEnd: string;
  returnTo: string;
  /** 次に止まる停留場。 */
  stopName: string;
  doors: DoorPhase;
  /** ここの停留場でステップが出るか（渋谷だけはホームが高くて出ない）。 */
  stepsUsed: boolean;
  /** 扉を見せるために、運転席から外へ出ているか（doorView.ts）。 */
  doorOutside: boolean;
  /** そこまでの残り [m]。 */
  stopAwayM: number;
  /** 扉の開く範囲から外れて止まったとき、どちらへ何 m か。 */
  stopOffset: ReturnType<typeof stopOffsetOf> | null;
  /** 止まる歩の中の段。待っているあいだは、止まってしまったか（short）だけを見る。 */
  stopPhase: PracticeStopPhase;
  /** 今の所の、路線の説明。 */
  routeNote: RouteNoteId | null;
  /** 練習のあとに走る先。区間の端に着いていれば null。 */
  onward: { name: string; toEndM: number } | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const { index, praise, praisedAt = 0, fromM, leaving } = practice;
  const step = PRACTICE_STEPS[index] as PracticeStep | undefined;
  // 名前は、一覧の絵の下と同じ物。
  const view: RiderView = step === "outside" ? "follow" : "cab";
  const viewName = tr(CAMERA_MODE_SHORT.ja[view], CAMERA_MODE_SHORT.en[view]);

  const note = useHeldNote(routeNote, !praise && (waiting ? stopPhase !== "short" : isStopStep(step) && stopPhase === "ride"));

  // 終わりの札は、どこかに触るかキーを押すと消える。触った所はそのまま効く。
  useEffect(() => {
    if (step) return;
    // 止めるのに ↓ を押し続けている分では消さない。
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === "Escape") event.stopImmediatePropagation(); // 札を閉じるだけ。一時停止にしない。
      onClose();
    };
    window.addEventListener("pointerdown", onClose, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onClose, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [step, onClose]);

  // 札の字は、読点と「〜を、〜する」を並べず、運転の事と街の事を短く言う。話し言葉にも
  // しすぎない（同日作者「もっと電車っぽい」「あんまり口語的すぎない方がいい」）。停車は、着いたときの知らせ（StopNotice.tsx）と
  // 同じ言い方にする。
  const stop = stopName;
  const stopped = stopOffset ? tr("停車", "Stopped") : tr(`${stop} 停車`, `Stopped at ${stop}`);
  const offMark = stopOffset ? (stopOffset.side === "short"
    ? tr(`停止位置 ${stopOffset.metres}m 手前`, `${stopOffset.metres}m short of the mark`)
    : tr(`停止位置 ${stopOffset.metres}m 過ぎ`, `${stopOffset.metres}m past the mark`)) : undefined;
  const hushed = useHush(praise && isYearStep(step), praisedAt, HUSH_MS);
  // 押して札が消えていくあいだも、中身は替えない。
  const platform = opening === "before" || (opening === "after" && hushed);
  const showsTower = tower && praise && !hushed;
  const routeSays: Record<RouteNoteId, { title: string; more?: string }> = {
    platform: { title: tr("玉電ビルのホームを出る", "Out of the Tamaden Building"), more: tr("ビルの2階からそのまま坂の上へ", "From its second floor straight up the hill") },
    route246: { title: tr("国道246号を進む", "Along Route 246"), more: tr("車と並んで走るのが路面電車", "A streetcar shares the road") },
    openSky: { title: tr("頭の上は空だけ", "Nothing overhead but sky"), more: tr("今はここを首都高がおおう", "Today the expressway covers it") },
    underExpressway: { title: tr("頭の上は首都高3号線", "Under the Shuto Expressway"), more: tr("1969年には空が開けていた", "In 1969 this was open sky") },
    offStreetTrack: { title: tr("専用軌道で道玄坂上へ", "Up the tram’s own track"), more: tr("車の来ない電車だけの道", "No cars here, only trams") },
    jointBeat: { title: tr("タタン・タン・タタン", "Ta-tan, tan, ta-tan"), more: tr("5本の車軸がレールの継目を順に踏む音", "Five axles crossing a rail joint, one by one") },
    cobbles: { title: tr("石畳はここにだけ残った", "The last of the stone paving"), more: tr("五輪の前に広げた国道246号では石畳が消えた", "It went from Route 246, widened for the 1964 Olympics") },
    ginzaDepot: { title: tr("左手に銀座線が見える", "The Ginza Line, on your left") },
    // 道玄坂上は戦前に廃止された停留場の名でもあるので、「まもなく道玄坂上」とは言わない（停まるように聞こえる）。
    toStreet: { title: tr("まもなく道の上へ", "Onto the street ahead"), more: tr("専用軌道は道玄坂上まで", "The tram’s own track ends at Dogenzaka-ue") },
    toStreetModern: { title: tr("まもなく道の上へ", "Onto the street ahead"), more: tr("玉電の専用軌道は道玄坂上までだった", "The tram’s own track ended at Dogenzaka-ue") },
  };
  const keys = (touch: string, mouse: string) => <><span className="for-touch">{touch}</span><span className="for-mouse">{mouse}</span></>;
  type Says = { title: React.ReactNode; more?: React.ReactNode; done: React.ReactNode; note?: React.ReactNode };
  // 何も頼まずに走っているあいだと、停留場の手前で止まってしまったとき。
  const riding: Says = note ? { ...routeSays[note], done: stopped } : {
    title: tr(`次は ${stop}`, `Next stop ${stop}`),
    // 発車してすぐには、ブレーキの話をしない。
    more: waiting ? undefined : tr("近づくとブレーキの合図が出る", "You’ll be told when to brake"),
    done: stopped,
  };
  // 札が何で次へ進むかを、いつも札のいちばん下の同じ所で言う：操作すると進む・待てば進む・押すと閉じる（2026-12-28 作者「タップで閉じるのか
  // アクションで閉じるのか待てば良いのか、ui を明確にしたい」）。待つ物は帯が満ち、操作する物は指の絵。帯の無い行はボタンに見えないように地を敷かない。
  const awayM = Math.round(stopAwayM / 10) * 10;
  // 走る帯は、ブレーキの合図に替わる所で満ちる。
  const rideShare = Math.min(1, Math.max(0, (fromM - stopAwayM) / Math.max(1, fromM - PRACTICE_BRAKE_CUE_M)));
  const short: Says = {
    title: tr(`${stop}まで あと${awayM}m`, `${awayM} m to ${stop}`),
    // 停止位置のすぐ手前で止まった人には、扉の開く所まで少しだけ進んでもらう。
    more: stopAwayM <= PRACTICE_NEAR_M ? tr("マスコンを少し回して停止位置まで進む", "A little throttle to reach the mark") : keys(tr("マスコンをもっと回して進む。▲ も同じ", "Turn the throttle further. ▲ works too"), tr("マスコンをもっと回して進む。▲ や ↑ キーも同じ", "Turn the throttle further. ▲ or the ↑ key works too")),
    done: stopped,
  };
  const depart: Pick<Says, "title" | "more"> = {
    title: tr("マスコンを回して発車", "Turn the throttle to depart"),
    more: tr(`次は ${stop}`, `Next stop ${stop}`),
  };
  // 発車したら、出た停留場と行き先だけを言う。
  const departed = !leaving ? tr("発車", "Under way") : leaving.id === "shibuya" ? tr("渋谷駅を発車", "Leaving Shibuya") : tr(`${leaving.name}を発車`, `Leaving ${leaving.name}`);
  const viewButton = viewMenuOpen ? tr(`「${viewName}」を押す`, `Choose “${viewName}”`) : tr("視点のボタンを押す", "Press the view button");
  const press1969 = tr(`${PRACTICE_YEAR} を押す`, `Press ${PRACTICE_YEAR}`);
  const coloursLeft = PRACTICE_LOOKS - looksTried;
  const doorSays: Says = {
    // 説明は「乗り方」の扉の所と同じ。戸閉め連動は doorControl.ts。
    ...(doors === "closed" ? { title: tr("扉を開ける", "Open the doors"), more: keys(tr("左下の扉のボタンを押す", "Door button at the lower left"), tr("左下の扉のボタンを押す。O キーも同じ", "Door button at the lower left, or the O key")) }
      : doors === "opening" ? { title: tr("扉が開く", "Doors opening"), more: stepsUsed ? tr("裾の板が倒れてステップになる", "A panel in the skirt folds down into a step") : undefined }
        : doors === "open" ? { title: tr("扉を閉める", "Close the doors"), more: doorOutside ? tr("同じボタンで閉めて運転席へ戻る", "Same button, then back to the cab") : tr("同じボタンで閉まる", "Same button again") }
          : { title: tr("扉が閉まる", "Doors closing"), more: tr("閉まり切るまで発車できない", "The tram can’t start until they shut") }),
    done: tr("扉 よし", "Doors closed"),
  };
  const stopSays: Says = stopPhase === "ride" ? riding : stopPhase === "short" ? short : {
    title: tr(`ブレーキを回して ${stop} に停車`, `Brake to stop at ${stop}`),
    more: <><span className="practice-how">{powered
      ? tr("回すほど強く効く。▼ は先にマスコンが戻る", "Further is stronger. ▼ eases the throttle off first")
      : keys(tr("回すほど強く効く。▼ も同じ", "Further is stronger. ▼ works too"), tr("回すほど強く効く。▼ や ↓ キーも同じ", "Further is stronger. ▼ or the ↓ key works too"))}
      <br /></span>{tr("残りは左の目盛りに", "Distance to go: left scale")}</>,
    done: stopped,
    note: offMark,
  };
  const leaveSays: Says = { ...depart, done: departed, note: tr(`次は ${stop}`, `Next stop ${stop}`) };
  const junction = {
    done: tr("大橋ジャンクション", "Ohashi Junction"),
    note: tr("車庫のあった所に首都高の大きな輪が建つ", "A great loop of expressway where the depot stood"),
  };
  const says: Record<PracticeStep, Says> = {
    go: {
      title: tr("マスコンを回して出発進行", "Turn the throttle to depart"),
      more: keys(tr("矢印の方へ回すほど速く進む。▲ も同じ", "Further is faster. ▲ works too"), tr("矢印の方へ回すほど速く進む。▲ や ↑ キーも同じ", "Further is faster. ▲ or the ↑ key works too")),
      done: departed,
      note: tr(`${bound}ゆき`, `For ${bound}`),
    },
    look: {
      title: keys(tr("画面をなぞって見回す", "Swipe to look around"), tr("画面をドラッグして見回す", "Drag to look around")),
      more: keys(tr("2本の指で寄ったり引いたり", "Two fingers to zoom"), tr("ホイールで寄ったり引いたり", "Wheel to zoom")),
      done: tr("眺め よし", "Clear view"),
      note: keys(tr("なぞり返すと正面に戻る", "Swipe back to face forward"), tr("逆へドラッグすると正面に戻る", "Drag back to face forward")),
    },
    cab: {
      title: viewButton,
      more: tr("デハ\u2060200形の運転席へ移る", "Move into the cab of the Deha 200"),
      done: tr("運転席 よし", "In the driver’s seat"),
    },
    year: {
      title: press1969,
      more: platform ? tr("ここに玉電のホームがあった", "The tram platform was here") : tr("同じ場所のまま56年さかのぼる", "Same spot, 56 years back"),
      done: tr(`${PRACTICE_YEAR}年の街`, `This is ${PRACTICE_YEAR}`),
      note: tr("玉電が走った最後の年", "The tram’s last year"),
    },
    stop: stopSays,
    doors: doorSays,
    leave: leaveSays,
    slope: {
      title: tr("大坂を下る", "Down Osaka hill"),
      more: slopePhase === "fast" ? tr("ブレーキを軽く回して 40km/h くらいに", "A little brake, down to about 40 km/h")
        : slopePhase === "slow" ? tr("ブレーキを少し戻して 40km/h くらいに", "Ease the brake, up to about 40 km/h")
          : tr("この速さのまま坂の下へ", "Hold this speed to the bottom"),
      done: null,
    },
    pause: {
      title: tr("一時停止を押す", "Press pause"),
      more: year === PRACTICE_YEAR ? tr("左手に玉電の大橋車庫がある", "The Ohashi tram depot is on the left") : tr("左手に玉電の大橋車庫があった", "The Ohashi tram depot stood on the left"),
      done: tr("一時停止", "Paused"),
    },
    // 2025年のまま来た人には、先に今の姿を言う（depotNow は済んでいるので出ない）。
    outside: year === PRACTICE_YEAR ? {
      title: viewButton,
      more: tr("外から車庫を見る", "See the depot from outside"),
      done: tr("玉電の大橋車庫", "The Ohashi tram depot"),
      note: tr("道から分かれた線路が庫へ入っていく", "Tracks leave the street and fan out to the sheds"),
    } : { title: viewButton, more: tr("外から車庫のあった所を見る", "See where the depot stood"), ...junction },
    depotNow: {
      title: tr(`${PRACTICE_BACK_YEAR} を押す`, `Press ${PRACTICE_BACK_YEAR}`),
      more: tr("車庫のあった所は今どうなった", "What stands there today?"),
      ...junction,
    },
    depotThen: {
      title: press1969,
      more: tr("玉電の車庫を見る", "See the tram depot"),
      done: tr(`${PRACTICE_YEAR}年の街`, `This is ${PRACTICE_YEAR}`),
    },
    inside: {
      title: viewButton,
      more: tr("運転席へ戻る", "Back to the cab"),
      done: tr("運転席 よし", "In the driver’s seat"),
    },
    resume: { title: tr("再開を押す", "Press play"), more: tr(`次は ${stop}`, `Next stop ${stop}`), done: null },
    stopOhashi: stopSays,
    doorsOhashi: doorSays,
    leaveOhashi: leaveSays,
    // 色は1969年の街で選んでもらう。車庫で2025年のまま再開した人には、先に戻してもらう。
    colour: {
      ...(year !== PRACTICE_YEAR ? { title: press1969, more: tr("1969年の街の色を選ぶ", "Then pick a colour for 1969") }
        : !viewMenuOpen ? { title: tr("視点のボタンを押す", "Press the view button"), more: tr("街の色を替えてみる", "Change the colour of the city") }
          : { title: tr(`色を${PRACTICE_LOOKS}つ試す`, `Try ${PRACTICE_LOOKS} colours`), more: tr(`あと${coloursLeft}つ`, `${coloursLeft} to go`) }),
      done: tr("思い出の昭和は何色だろう", "What colour is the Showa you remember?"),
      note: tr("気に入った色のまま進む", "Ride on in the one you like"),
    },
  };
  const asks = step && (waiting && !praise ? (stopPhase === "short" ? short : riding) : says[step]);
  // 間を置いているあいだは、まだ「できた」と言わない。
  const praised = praise && !hushed;
  const target = praise || waiting ? null
    : step === "cab" || step === "outside" || step === "inside" ? (viewMenuOpen ? `.view-menu-tiles button:nth-child(${RIDER_VIEWS.indexOf(view) + 1})` : ".view-button")
      : isYearStep(step) || (step === "colour" && year !== PRACTICE_YEAR) ? ".era-switch button[aria-pressed=\"false\"]:not(.sight-aid-button)"
        : step === "colour" ? (viewMenuOpen ? ".color-look-switch" : ".view-button")
          : step === "pause" || step === "resume" ? ".pause-button"
            : isDoorStep(step) ? (doors === "closed" || doors === "open" ? ".door-control button" : null)
              : step ? null : ".menu-button";
  const chapter = PRACTICE_CHAPTERS.findIndex((steps) => step !== undefined && (steps as readonly PracticeStep[]).includes(step));
  const chapters = PRACTICE_CHAPTERS.length;
  const chapterDone = praise && step !== undefined && PRACTICE_CHAPTERS[chapter].at(-1) === step;
  const onSlope = step === "slope" && slopePhase === "ok" && !waiting;
  // 車庫を外から見ているあいだは、車庫に重ならない所へ札をよける。
  const depot = (step === "outside" && praise) || step === "depotNow" || step === "depotThen";
  return (
    <div className="start-guide practice" data-menu-open={viewMenuOpen} data-braking={isStopStep(step) && stopPhase === "brake"} data-doors={isDoorStep(step)} data-depot={depot} data-hushed={hushed}>
      {target && <TapHint key={target} target={target} />}
      <div className="start-card practice-card">
        {step === "look" && !praise && !waiting && <SwipeArrow />}
        <div className="practice-head">
          {/* 停留場を線でつないだ形は、「乗り方」と同じ。 */}
          <ol className="practice-line" aria-label={tr(`ガイド ${step ? chapter + 1 : chapters} / ${chapters}`, `Guide ${step ? chapter + 1 : chapters} of ${chapters}`)}>
            {PRACTICE_CHAPTERS.map(([id], i) => <li key={id} data-state={!step || i < chapter || (i === chapter && chapterDone) ? "done" : i === chapter ? "now" : "next"} />)}
          </ol>
          {step && <button type="button" className="practice-skip" aria-label={tr("ガイドをやめる", "End the guide")} onClick={onClose}>{tr("やめる", "End")}</button>}
        </div>
        <p role="status" key={showsTower ? "tower" : praised ? "praise" : asks === riding ? note ?? "ride" : step ?? "end"}>
          {!asks
            ? <><b>{onward
              ? tr(`次は ${onward.name}`, `Next stop ${onward.name}`)
              : tr(`折り返し ${returnTo}ゆき`, `Turning back for ${returnTo}`)}</b>
              {onward && <small>{tr(`運転できるのは${runEnd}まで あと${(onward.toEndM / 1000).toFixed(1)}km`, `You can drive on to ${runEnd}, ${(onward.toEndM / 1000).toFixed(1)} km`)}</small>}
              <small className="practice-menu-note">{tr("ガイドはここまで 乗り方と出典は右上のメニューに", "End of the guide. Help and sources: top-right menu")}</small>
              <small className="for-mouse">{tr("キーの一覧は ? キーで", "Press ? for the key list")}</small></>
            : showsTower ? <><b>{tr("玉電ビル", "The Tamaden Building")}</b><small>{tr("2階が玉電のホーム 3階が銀座線", "Tamaden on 2F, Ginza Line on 3F")}<br />{tr("1969年の名は東急会館 中は東急百貨店東横店", "Tokyu Kaikan by 1969, with a Tokyu store")}</small></>
            : praised ? <><b className="practice-done">✓ {(asks as Says).done}</b>{(asks as Says).note && <small>{(asks as Says).note}</small>}</>
              : <><b>{asks.title}</b>{asks.more && <small>{asks.more}</small>}</>}
        </p>
                {isDoorStep(step) && !praise && stepsUsed && <div className="practice-step"><DoorStepPicture /></div>}
        {asks === riding && note === "jointBeat" && !praise && <JointBeat />}
        {praised
          ? <p className="practice-cue" data-kind="wait"><PraiseBar key={praisedAt} since={praisedAt} ms={praiseMsOf(step, opening === "after")} /><span>{tr("自動で次へ進む", "Continues by itself")}</span></p>
          : asks === riding ? <p className="practice-cue" data-kind="wait">{waiting
              // 見回す所までは近いので、残りは言わない。
              ? <span>{tr("このまま走る", "Just ride along")}</span>
              : <><i style={{ transform: `scaleX(${rideShare.toFixed(3)})` }} /><span>{tr(`このまま走る ${stop}まで あと${awayM}m`, `Just ride: ${awayM} m to ${stop}`)}</span></>}</p>
            : onSlope ? <p className="practice-cue" data-kind="wait"><span>{tr(`このまま下る 車庫まで あと${Math.round(depotAwayM / 10) * 10}m`, `Just ride: ${Math.round(depotAwayM / 10) * 10} m to the depot`)}</span></p>
            : isDoorStep(step) && (doors === "opening" || doors === "closing") ? <p className="practice-cue" data-kind="wait"><span>{tr("動き終わるまで待つ", "Wait until they stop moving")}</span></p>
              : <p className="practice-cue"><svg viewBox="-32 -27 86 120" aria-hidden="true"><TouchFinger /></svg><span>{step ? tr("この操作をすると次へ進む", "Do this to continue") : tr("どこかを押すと閉じる", "Press anywhere to close")}</span></p>}
      </div>
    </div>
  );
}
