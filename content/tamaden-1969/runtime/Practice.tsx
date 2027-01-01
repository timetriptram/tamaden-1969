"use client";

// 練習（2026-12-26 作者「デモを出しながら、ハンズオンで実際に動かしてやる方がいい」）。札を1枚ずつ出し、その通りに
// 動かせたら次へ進む。見せる所は本物の部品で、把手は LeverGuide.tsx の手本、ほかは同じ指（TouchHint.tsx）で指す。
// 読むだけで待つ札は作らず、街や電車の話は、走っているあいだと、待つあいだに動くカメラ（guideOpening.ts）で添える（2026-12-28 作者
// 「ただ読むだけじゃなくてインタラクティブなガイドにする、その上で時間の空きに補足するくらいで」）。画面では「操作ガイド」と呼ぶ
// （2026-12-27 作者「ガイド付き、ガイドなしみたいな感じでもいい」）。選ぶのは乗る人（StartGuide.tsx）。「乗り方」の窓からも始められ、「やめる」でいつでも抜けられる。
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { useTr } from "./locale.ts";
import { stepsUsedAt, type DoorPhase } from "./doorControl.ts";
import { PRACTICE_BACK_YEAR, PRACTICE_BRAKE_CUE_M, PRACTICE_CHAPTERS, PRACTICE_LOOKS, PRACTICE_NEAR_M, PRACTICE_STEPS, PRACTICE_YEAR, isDoorStep, isLeaveStep, isNowStep, isStopStep, isThenStep, nextPracticeStep, practiceLapse, practiceLeavingStop, practiceStepAgain, practiceStepBarred, practiceStepDone, practiceStepLate, practiceStopDistances, type PracticeNow, type PracticeSlopePhase, type PracticeStep, type PracticeStopPhase } from "./practiceSteps.ts";
import { HUSH_MS, LOOK_WAIT_MS, NOW_MS, TOWN_MS, lookOver, type OpeningPart } from "./guideOpening.ts";
import { routeNoteAt, type RouteNoteId } from "./practiceRoute.ts";
import type { RunDirection } from "./runDirection.ts";
import type { stopOffsetOf } from "./stopArrival.ts";
import { COLOR_LOOK_IDS, LOOKS, onColorLookChange, type ColorLookId } from "./colorLook.ts";
import { JointBeat } from "./JointBeat.tsx";
import { DoorStepPicture } from "./DoorStepFigure.tsx";
import { LookArrows, TouchFinger } from "./TouchHint.tsx";
import { CAMERA_MODE_SHORT, RIDER_VIEWS } from "./viewNames.ts";
import { TapArea, useTapRegion } from "./YearTapFigure.tsx";

export interface PracticeState { /** 始めた所の停留場（practiceLeavingStop）。 */ leaving: ReturnType<typeof practiceLeavingStop>; /** 始めた所から、止まる停留場まで [m]。 */ fromM: number; index: number; /** できた事を言っているあいだ。 */ praise: boolean; /** 言い始めた時刻（performance.now）。 */ praisedAt?: number; /** 1969年を見せている途中で2025年へ戻した。もう一度押すのを待つ。 */ again?: boolean; /** 止まる歩に来てから、扉を開けた。 */ doorsShown?: boolean; /** ステップの話を、もうした。 */ stepTold?: boolean }
/** できた事を言う長さ [ms]。添えた一言も読めるように、字の多い所は長くする。 */
const PRAISE_MS = 1500;
const PRAISE_NOTE_MS = 2500;
/** 発車したら、行き先を言って一息おく。次の停留場やブレーキの話は、すぐには出さない（2026-12-28 作者「すぐに大橋だと急なので渋谷駅を発車とかいれて」）。 */
const PRAISE_DEPART_MS = 4000;
const PRAISE_YEAR_MS = HUSH_MS + 2000;
/** 走りながら見る2025年。押し戻して大坂の上（専用軌道では銀座線の車庫）に間に合う長さ。早く戻した人は、そこで次へ進む。 */
const PRAISE_COMPARE_MS = 3500;
/** 何も言わずに次へ進む歩：走りながら見回した・1969年へ戻した・扉が開いた・坂を下り切ったあと。すぐ次の操作か景色がある。 */
const isSilentStep = (step: PracticeStep | null) => step === "look" || step === "doors" || step === "slope" || isThenStep(step);
const praiseMsOf = (step: PracticeStep | null | undefined, town: boolean) => town ? TOWN_MS
  : step === "go" || isLeaveStep(step) ? PRAISE_DEPART_MS
    : isNowStep(step) || step === "colour" ? PRAISE_COMPARE_MS
      : step === "turn" ? NOW_MS : step === "year" ? PRAISE_YEAR_MS : step === "cab" || isStopStep(step) ? PRAISE_NOTE_MS : PRAISE_MS;
/** 路線の説明を1つ出しておく短くても長さ [ms]。読んでいる途中で次へ替えない。 */
const NOTE_MIN_MS = 4500;
/** 継目の絵は、ひと回り（globals.css の --beat-s、5秒）見せる。 */
const BEAT_MIN_MS = 5200;
/** 停まる停留場を「もうすぐ」と言う近さ [m]。次の札はブレーキの合図。それより遠くでは「次は」と言う。大坂を下り切った所（OSAKA_FOOT_M）から大橋までが入る。 */
const SOON_M = 220;
/** なぞった・指を開いたと数える長さ [px]。触っただけの揺れと分ける。 */
const LOOK_PX = 50;
/** 見回し終えたかを見る間隔 [ms]。 */
const LOOK_CHECK_MS = 100;
/** 指す部品の位置を測り直す間隔 [ms]。一覧の開け閉めや年代の切り替えで動く。 */
const TRACK_MS = 200;

export const practiceStepOf = (practice: PracticeState | null): PracticeStep | null => (practice && !practice.praise ? PRACTICE_STEPS[practice.index] ?? null : null);

/** 発車したら、いま出た停留場を止まる所から外し、扉は次の停留場で数え直す。 */
const leftStop = ({ trainCentreM, direction }: PracticeNow) => {
  const leaving = practiceLeavingStop(trainCentreM, direction);
  return { leaving, fromM: practiceStopDistances(trainCentreM, direction, leaving).aheadM, doorsShown: false };
};

/** 今の操作を見て、練習を先へ進める。`town` は、替わった1969年の街を引いて見せているあいだ。`arriving` は、カメラが見せる構図へ着く前で、まだ見回せないあいだ。`onFinish` は最後まで来たとき。 */
export function usePractice(practice: PracticeState | null, setPractice: Dispatch<SetStateAction<PracticeState | null>>, now: Omit<PracticeNow, "looked" | "doorsShown" | "looksTried">, town: boolean, arriving: boolean, onFinish: () => void): { looks: readonly ColorLookId[]; /** 渋谷を見回せるようになった時刻。 */ lookSince: number } {
  // 見回す歩に来てから、なぞった分と寄り引きした分だけを数える。
  const lookingAt = practice && !practice.praise && ["turn", "look"].includes(PRACTICE_STEPS[practice.index]) && !(arriving && PRACTICE_STEPS[practice.index] === "turn") ? practice.index : null;
  const [looked, setLooked] = useState(false);
  const [lookSince, setLookSince] = useState(0);
  useEffect(() => {
    if (lookingAt === null) return;
    const settles = PRACTICE_STEPS[lookingAt] === "turn";
    let moved = false;
    const since = performance.now();
    let lastAt = -Infinity;
    if (settles) setLookSince(since);
    const look = () => {
      moved = true;
      if (!settles) setLooked(true);
    };
    const timer = settles ? window.setInterval(() => {
      const at = performance.now();
      if (lookOver({ looked: moved, touching: touches.size > 0, waitedMs: at - since, idleMs: at - lastAt })) setLooked(true);
    }, LOOK_CHECK_MS) : 0;
    const onCanvas = (event: Event) => event.target instanceof Element && event.target.closest(".three-canvas") !== null;
    const touches = new Map<number, { from: { x: number; y: number }; at: { x: number; y: number } }>();
    const spread = (of: "from" | "at") => { const [a, b] = [...touches.values()]; return Math.hypot(a[of].x - b[of].x, a[of].y - b[of].y); };
    const down = (event: PointerEvent) => {
      if (!onCanvas(event)) return;
      lastAt = performance.now();
      // 最初の1本が触れたなら、ほかの指は画面に無い。離した知らせの来なかった物なので捨てる（pointerInput.ts と同じ）。
      if (event.pointerType === "touch" && event.isPrimary) touches.clear();
      const at = { x: event.clientX, y: event.clientY };
      touches.set(event.pointerId, { from: at, at });
      // 2本目が触れた所から、指の間の開きを測る。
      for (const touch of touches.values()) touch.from = touch.at;
    };
    const move = (event: PointerEvent) => {
      // カメラが着く前から触れていた指も、着いた所から数える。
      if (!touches.has(event.pointerId) && event.buttons !== 0) down(event);
      const touch = touches.get(event.pointerId);
      if (!touch) return;
      lastAt = performance.now();
      touch.at = { x: event.clientX, y: event.clientY };
      if (Math.hypot(touch.at.x - touch.from.x, touch.at.y - touch.from.y) >= LOOK_PX || (touches.size === 2 && Math.abs(spread("at") - spread("from")) >= LOOK_PX)) look();
    };
    const up = (event: PointerEvent) => { if (touches.delete(event.pointerId)) lastAt = performance.now(); };
    const wheel = (event: WheelEvent) => { if (onCanvas(event)) { lastAt = performance.now(); look(); } };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("lostpointercapture", up, true);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("lostpointercapture", up, true);
      window.removeEventListener("wheel", wheel, true);
      window.clearInterval(timer);
      setLooked(false);
    };
  }, [lookingAt]);

  // 色は、選ぶ歩に来てから押した分を数える。来たときの色も、押したら数える。
  const colouring = practice !== null && !practice.praise && PRACTICE_STEPS[practice.index] === "colour";
  const [looks, setLooks] = useState<readonly ColorLookId[]>([]);
  useEffect(() => {
    if (!colouring) return;
    const off = onColorLookChange((id) => setLooks((pressed) => (pressed.includes(id) ? pressed : [...pressed, id])));
    return () => { off(); setLooks([]); };
  }, [colouring]);
  const looksTried = looks.length;

  // 扉は、止まる歩に来てから開いた分だけを数える。発車したら、次の停留場で数え直す。
  const doorsShown = practice?.doorsShown ?? false;
  const stopping = PRACTICE_STEPS[practice?.index ?? 0];
  const opened = practice !== null && (isStopStep(stopping) || isDoorStep(stopping)) && now.doors !== "closed";
  const latest = useRef<PracticeNow>({ ...now, looked, doorsShown, looksTried });
  useEffect(() => { latest.current = { ...now, looked, doorsShown, looksTried }; });
  useEffect(() => {
    if (opened) setPractice((current) => current && { ...current, doorsShown: true, stepTold: current.stepTold || (PRACTICE_STEPS[current.index] === "doors" && stepsUsedAt(latest.current.trainCentreM)) });
  }, [opened, setPractice]);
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
  // 色を選び終えたあとも替えているあいだは、最後に触ってから数え直す。見比べている途中で一覧が閉じないように。
  const recolouring = praise && praisedStep === "colour";
  useEffect(() => {
    if (!recolouring) return;
    return onColorLookChange(() => setPractice((current) => (current?.praise ? { ...current, praisedAt: performance.now() } : current)));
  }, [recolouring, setPractice]);
  // 1969年の街を見せている途中で2025年へ戻したら、1969 を押す所からやり直す。戻さないと、2025年の街を「1969年の渋谷」と呼び続ける。
  const undone = praise && praisedStep === "year" && now.year !== PRACTICE_YEAR;
  useEffect(() => { if (undone) setPractice((current) => current && { ...current, praise: false, again: true }); }, [undone, setPractice]);
  // 今の渋谷を見せている途中で 1969 を押した人は、札を待たずに、押したあとの話へ進む。
  const early = praise && praisedStep === "turn" && now.year === PRACTICE_YEAR && now.worldReady;
  useEffect(() => { if (early) setPractice((current) => current && { ...current, index: PRACTICE_STEPS.indexOf("year"), praisedAt: performance.now() }); }, [early, setPractice]);
  // 走りながら見る2025年は、言い終わる前に1969年へ戻したら、すぐ次へ進む。
  const backAlready = praise && isNowStep(praisedStep) && now.year === PRACTICE_YEAR;
  useEffect(() => { if (backAlready) goOn(at); }, [backAlready, at, goOn]);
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
  // 停留場の手前へ戻った人は、止まる歩からやり直す。
  const again = step !== null ? practiceStepAgain(step, now) : null;
  useEffect(() => {
    if (again) setPractice((current) => current && { ...current, ...leftStop(latest.current), index: PRACTICE_STEPS.indexOf(again) });
  }, [again, setPractice]);
  const finished = practice !== null && practice.index >= PRACTICE_STEPS.length;
  useEffect(() => { if (finished) onFinish(); }, [finished, onFinish]);
  return { looks, lookSince };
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
function TapHint({ target, mouseOnly = false }: { target: string; mouseOnly?: boolean }) {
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
    <div className={mouseOnly ? "tap-hint for-mouse" : "tap-hint"} style={box} data-names={target === ".color-look-switch"} aria-hidden="true">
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

export function Practice({ practice, arriving, lookSince, opening, tower, year, waiting, slopePhase, looks, powered, doors, stepsUsed, doorOutside, viewMenuOpen, tapOpen, tapUsed, onTapTaught, bound, runEnd, returnTo, stopName, stopAwayM, stopOffset, stopPhase, trainCentreM, direction, soundOn, onward, onClose }: {
  practice: PracticeState;
  /** カメラが見せる構図へ着く前か。 */
  arriving: boolean;
  /** 渋谷を見回せるようになった時刻。 */
  lookSince: number;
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
  /** 選んだ色の数。 */
  /** 色を選ぶ歩で、もう押した色。 */
  looks: readonly ColorLookId[];
  /** マスコンが入っているか。 */
  powered: boolean;
  viewMenuOpen: boolean;
  /** 今の画面で、景色のタップが効くか（useYearTap.ts）と、もうタップで替えたことがあるか。 */
  tapOpen: boolean;
  tapUsed: boolean;
  /** 札がタップを教えた。 */
  onTapTaught: () => void;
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
  /** 車体の中心の距離程と、走る向き。路線の説明を選ぶ。 */
  trainCentreM: number;
  direction: RunDirection;
  /** 音が切なら、音の話はしない。 */
  soundOn: boolean;
  /** 練習のあとに走る先。区間の端に着いていれば null。 */
  onward: { name: string; toEndM: number } | null;
  onClose: () => void;
}) {
  const tr = useTr();
  const { index, praise, praisedAt = 0, fromM, leaving } = practice;
  const step = PRACTICE_STEPS[index] as PracticeStep | undefined;
  // 名前は、一覧の絵の下と同じ物。
  const viewName = tr(CAMERA_MODE_SHORT.ja.cab, CAMERA_MODE_SHORT.en.cab);

  // 継目の音の絵は1度だけ。見せ損ねた人には、車庫を過ぎてから出す（routeNoteAt）。出したら、次の話が来るまで替えない。
  const [beat, setBeat] = useState<"due" | "on" | "heard">("due");
  const routeNote = routeNoteAt(trainCentreM, direction, year, soundOn && beat !== "heard");
  const note = useHeldNote(routeNote, !praise && (waiting ? stopPhase !== "short" : isStopStep(step) && stopPhase === "ride"));
  if (beat === "due" && note === "jointBeat") setBeat("on");
  if (beat === "on" && note !== "jointBeat") setBeat("heard");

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
  const hushed = useHush(praise && step === "year", praisedAt, HUSH_MS);
  const showsTower = tower && praise && !hushed;
  const routeSays: Record<RouteNoteId, { title: string; more?: string }> = {
    platform: { title: tr("玉電ビルのホームを出る", "Out of the Tamaden Building"), more: tr("ビルの2階から専用軌道で道玄坂上へ", "From its second floor, up its own track to Dogenzaka-ue") },
    route246: { title: tr("国道246号（玉川通り）を進む", "Along Route 246, Tamagawa-dori"), more: tr("車と並んで走るのが路面電車", "A streetcar shares the road") },
    jointBeat: { title: tr("タタン・タン・タタン", "Ta-tan, tan, ta-tan"), more: tr("5本の車軸がレールの継目を順に踏む音", "Five axles crossing a rail joint, one by one") },
    cobbles: { title: tr("併用軌道の石畳", "Stone paving on the street track"), more: tr("道を広げなかったここにだけ残った", "It survived only here, where the road was never widened") },
    ginzaDepot: { title: tr("左手は当時の銀座線の車庫", "On your left, the Ginza Line depot of the day") },
    // 停留場としての道玄坂上は戦前に廃止されたので、停まるように聞こえないよう「へ」で言う。
    toStreet: { title: tr("まもなく道玄坂上へ", "Dogenzaka-ue ahead"), more: tr("ここから道路を車と走る", "From here we share the road with cars") },
    toStreetModern: { title: tr("まもなく道玄坂上へ", "Dogenzaka-ue ahead"), more: tr("玉電はここから道路を車と走った", "From here the tram shared the road with cars") },
  };
  const keys = (touch: string, mouse: string) => <><span className="for-touch">{touch}</span><span className="for-mouse">{mouse}</span></>;
  type Says = { title: React.ReactNode; more?: React.ReactNode; done: React.ReactNode; note?: React.ReactNode };
  // 何も頼まずに走っているあいだと、停留場の手前で止まってしまったとき。
  const riding: Says = note ? { ...routeSays[note], done: stopped } : {
    // まだ先の歩を待って走っているあいだは、ブレーキの話をしない。2つめの停留場では、もうくり返さない。
    title: waiting || stopAwayM > SOON_M ? tr(`次は ${stop}`, `Next stop ${stop}`) : tr(`もうすぐ ${stop}`, `${stop} is coming up`),
    more: waiting || step !== "stop" ? undefined : tr("近づくとブレーキの合図が出る", "You’ll be told when to brake"),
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
  // 走りながら見比べる所では、触る端末には景色のタップを教える（2027-01-02 作者）。渋谷の1度目はボタンで替えてもらい、見えるボタンがあることを先に知らせる。
  // タップの効かない所（一覧を開いている・電車を離れた俯瞰・景色の狭い画面・つないだマウス）では、ボタンを指す。
  const tapRegion = useTapRegion(tapOpen && !praise && !waiting && (isNowStep(step) || step === "trackThen" || step === "skyThen"));
  const teachesTap = tapRegion !== null;
  useEffect(() => { if (teachesTap) onTapTaught(); }, [teachesTap, onTapTaught]);
  const pressNow = tr(`${PRACTICE_BACK_YEAR} を押して今と見比べる`, `Press ${PRACTICE_BACK_YEAR} to see it today`);
  const tapNow = teachesTap ? keys(tr("景色をタップして今と見比べる", "Tap the scenery to see it today"), pressNow) : pressNow;
  const tapThen = teachesTap ? keys(tapUsed ? tr(`もう一度タップして ${PRACTICE_YEAR} へ`, `Tap again for ${PRACTICE_YEAR}`)
    : tr(`景色をタップして ${PRACTICE_YEAR} へ`, `Tap the scenery for ${PRACTICE_YEAR}`), press1969) : press1969;
  const coloursLeft = COLOR_LOOK_IDS.filter((id) => !looks.includes(id));
  // ステップの話は1度だけ（2026-12-29 作者「大橋でのフラップの説明は重複してるから不要」）。上通で扉を開けなかった人には、大橋でする。
  const tellsStep = stepsUsed && !(step === "doorsOhashi" && practice.stepTold);
  const doorSays: Says = {
    // 説明は「乗り方」の扉の所と同じ。戸閉め連動は doorControl.ts。
    ...(doors === "closed" ? { title: tr("扉を開ける", "Open the doors"), more: keys(tr("左下の扉のボタンを押す", "Door button at the lower left"), tr("左下の扉のボタンを押す。O キーも同じ", "Door button at the lower left, or the O key")) }
      : doors === "opening" ? { title: stepsUsed ? tr("安全地帯で扉が開く", "Doors open onto the island") : tr("扉が開く", "Doors opening"), more: tellsStep ? tr("デハ\u2060200形は扉に合わせてステップも出る", "On the Deha 200, a step folds out with them") : undefined }
        : doors === "open" ? { title: tr("扉を閉める", "Close the doors"), more: doorOutside ? tr("同じボタンで閉めて運転席へ戻る", "Same button, then back to the cab") : tr("同じボタンで閉まる", "Same button again") }
          : { title: tr("扉が閉まる", "Doors closing"), more: tr("閉まり切るまで発車できない", "The tram can’t start until they shut") }),
    done: tr("扉 よし", "Doors closed"),
  };
  const stopSays: Says = stopPhase === "ride" ? riding : stopPhase === "short" ? short : {
    title: tr(`ブレーキを回して ${stop} に停車`, `Brake to stop at ${stop}`),
    more: <><span className="practice-how">{powered
      ? tr("回すほど強く効く。▼ は先にマスコンが戻る", "Further is stronger. ▼ eases the throttle off first")
      : keys(tr("回すほど強く効く。▼ も同じ", "Further is stronger. ▼ works too"), tr("回すほど強く効く。▼ や ↓ キーも同じ", "Further is stronger. ▼ or the ↓ key works too"))}
      <br /></span>{tr("距離は左の目盛りに", "Distance to go: left scale")}</>,
    done: stopped,
    note: offMark,
  };
  const leaveSays: Says = { ...depart, done: departed, note: tr(`次は ${stop}`, `Next stop ${stop}`) };
  const says: Record<PracticeStep, Says> = {
    go: {
      title: tr("マスコンを回して出発進行", "Turn the throttle to depart"),
      more: keys(tr("矢印の方へ回すほど速く進む。▲ も同じ", "Further is faster. ▲ works too"), tr("矢印の方へ回すほど速く進む。▲ や ↑ キーも同じ", "Further is faster. ▲ or the ↑ key works too")),
      done: departed,
      note: tr(`${bound}ゆき`, `For ${bound}`),
    },
    // 引いているあいだは話だけ。操作は、着いてから頼む。
    turn: {
      ...(arriving ? { title: tr("ここに玉電のホームがあった", "The tram platform was here") } : {
        title: keys(tr("画面をなぞって渋谷を見回す", "Swipe to look around Shibuya"), tr("画面をドラッグして渋谷を見回す", "Drag to look around Shibuya")),
        more: keys(tr("2本の指で寄ったり引いたり", "Two fingers to zoom"), tr("ホイールで寄ったり引いたり", "Wheel to zoom")),
      }),
      done: tr(`${PRACTICE_BACK_YEAR}年の渋谷`, `Shibuya in ${PRACTICE_BACK_YEAR}`),
      note: tr("線で描いたのが かつての玉電ビル", "Drawn in lines: the old Tamaden Building"),
    },
    look: {
      title: keys(tr("画面をなぞって見回す", "Swipe to look around"), tr("画面をドラッグして見回す", "Drag to look around")),
      more: keys(tr("2本の指で寄ったり引いたり", "Two fingers to zoom"), tr("ホイールで寄ったり引いたり", "Wheel to zoom")),
      done: null,
    },
    cab: {
      title: viewButton,
      more: tr("デハ\u2060200形の運転席へ移る", "Move into the cab of the Deha 200"),
      done: tr("運転席で準備よし", "Ready in the cab"),
      note: tr("左にマスコン 右にブレーキ", "Throttle on the left, brake on the right"),
    },
    year: {
      title: press1969,
      more: tr("同じ場所のまま56年さかのぼる", "Same spot, 56 years back"),
      done: tr(`${PRACTICE_YEAR}年の街`, `This is ${PRACTICE_YEAR}`),
      note: tr("玉電が走った最後の年", "The tram’s last year"),
    },
    trackNow: {
      title: tr("当時の玉電の専用軌道", "The Tamaden’s own track"),
      more: <>{tr("のちにバス専用道路 今は渋谷マークシティ", "Later a bus-only road, now Shibuya Mark City")}<br />{tapNow}</>,
      done: tr(`${PRACTICE_BACK_YEAR}年の同じ場所`, `The same spot in ${PRACTICE_BACK_YEAR}`),
      note: tr("渋谷マークシティの中を抜けていく", "Passing right through Shibuya Mark City"),
    },
    trackThen: { title: tapThen, more: tr("専用軌道へ戻る", "Back to the tram’s own track"), done: null },
    stop: stopSays,
    doors: doorSays,
    shut: doorSays,
    leave: leaveSays,
    slope: {
      title: tr("大坂を下る", "Down Osaka hill"),
      more: slopePhase === "fast" ? tr("ブレーキを軽く回して 40km/h くらいに", "A little brake, down to about 40 km/h")
        : slopePhase === "slow" ? tr("ブレーキを少し戻して 40km/h くらいに", "Ease the brake, up to about 40 km/h")
          : tr("この速さのまま坂の下へ", "Hold this speed to the bottom"),
      done: null,
    },
    skyNow: {
      title: tr("当時の空は広かった", "The sky was wide open then"),
      more: tapNow,
      done: tr(`${PRACTICE_BACK_YEAR}年の同じ場所`, `The same spot in ${PRACTICE_BACK_YEAR}`),
      note: tr("1971年にできた首都高が空をおおう", "The expressway of 1971 covers the sky"),
    },
    skyThen: { title: tapThen, more: tr("空の広い街へ戻る", "Back under the open sky"), done: null },
    // 2025年のまま坂へ入った人にだけ、止まってから言う。
    backThen: { title: press1969, more: tr("発車の前に1969年の街へ戻る", "Back to 1969 before we go"), done: null },
    stopOhashi: stopSays,
    doorsOhashi: doorSays,
    leaveOhashi: leaveSays,
    // 色は1969年の街で選んでもらう。2025年のまま停まった人には、先に戻してもらう。
    colour: {
      ...(year !== PRACTICE_YEAR ? { title: press1969, more: tr("1969年の街の色を選ぶ", "Then pick a colour for 1969") }
        : !viewMenuOpen ? { title: tr("視点のボタンを押す", "Press the view button"), more: tr("発車の前に街の色を替えてみる", "Before we go, change the colour of the city") }
          : { title: tr(`色は${PRACTICE_LOOKS}つ　全部試す`, `Try all ${PRACTICE_LOOKS} colours`), more: coloursLeft.length === 1 ? tr(`あと1つ　${LOOKS[coloursLeft[0]].label.ja}`, `1 to go: ${LOOKS[coloursLeft[0]].label.en}`) : tr(`あと${coloursLeft.length}つ`, `${coloursLeft.length} to go`) }),
      done: tr("思い出の昭和は何色だろう", "What colour is the Showa you remember?"),
      note: tr("気に入った色のまま進む", "Ride on in the one you like"),
    },
  };
  const asks = step && (waiting && !praise ? (stopPhase === "short" ? short : riding) : says[step]);
  // 間を置いているあいだは、まだ「できた」と言わない。
  const praised = praise && !hushed;
  const target = praise || waiting ? null
    : step === "cab" ? (viewMenuOpen ? `.view-menu-tiles button:nth-child(${RIDER_VIEWS.indexOf("cab") + 1})` : ".view-button")
      : step === "year" || isNowStep(step) || isThenStep(step) || (step === "colour" && year !== PRACTICE_YEAR) ? ".era-switch button[aria-pressed=\"false\"]:not(.sight-aid-button)"
        : step === "colour" ? (viewMenuOpen ? ".color-look-switch" : ".view-button")
          : isDoorStep(step) ? (doors === "closed" || doors === "open" ? ".door-control button" : null)
            : step ? null : ".menu-button";
  const chapter = PRACTICE_CHAPTERS.findIndex((steps) => step !== undefined && (steps as readonly PracticeStep[]).includes(step));
  const chapters = PRACTICE_CHAPTERS.length;
  const chapterDone = praise && step !== undefined && PRACTICE_CHAPTERS[chapter].at(-1) === step;
  const onSlope = step === "slope" && slopePhase === "ok" && !waiting;
  return (
    <div className="start-guide practice" data-menu-open={viewMenuOpen} data-braking={isStopStep(step) && stopPhase === "brake"} data-doors={isDoorStep(step)} data-hushed={hushed}>
      {target && <TapHint key={target} target={target} mouseOnly={teachesTap} />}
      {tapRegion && <TapArea region={tapRegion} />}
      <div className="start-card practice-card" data-tap-through={teachesTap}>
        {!praise && !waiting && ((step === "turn" && !arriving) || step === "look") && <LookArrows />}
        <div className="practice-head">
          {/* 停留場を線でつないだ形は、「乗り方」と同じ。 */}
          <ol className="practice-line" aria-label={tr(`ガイド ${step ? chapter + 1 : chapters} / ${chapters}`, `Guide ${step ? chapter + 1 : chapters} of ${chapters}`)}>
            {PRACTICE_CHAPTERS.map(([id], i) => <li key={id} data-state={!step || i < chapter || (i === chapter && chapterDone) ? "done" : i === chapter ? "now" : "next"} />)}
          </ol>
          {step && <button type="button" className="practice-skip" aria-label={tr("ガイドをやめる", "End the guide")} onClick={onClose}>{tr("やめる", "End")}</button>}
        </div>
        <p role="status" key={showsTower ? "tower" : praised ? "praise" : asks === riding ? note ?? "ride" : step === "turn" && arriving ? "arriving" : step ?? "end"}>
          {!asks
            ? <><b>{onward
              ? tr(`次は ${onward.name}`, `Next stop ${onward.name}`)
              : tr(`折り返し ${returnTo}ゆき`, `Turning back for ${returnTo}`)}</b>
              {onward && <small>{tr(`運転できるのは${runEnd}まで あと${(onward.toEndM / 1000).toFixed(1)}km`, `You can drive on to ${runEnd}, ${(onward.toEndM / 1000).toFixed(1)} km`)}</small>}
              <small className="practice-menu-note">{tr("ガイドはここまで 乗り方と出典は右上のメニューに", "End of the guide. Help and sources: top-right menu")}</small>
              <small className="for-mouse">{tr("キーの一覧は ? キーで", "Press ? for the key list")}</small></>
            : showsTower ? <><b>{tr("当時の東急会館 旧玉電ビル", "Tokyu Kaikan, once the Tamaden Building")}</b><small>{tr("2階に玉電が乗り入れていた", "The trams came in on its second floor")}</small></>
            : praised ? <><b className="practice-done">✓ {(asks as Says).done}</b>{(asks as Says).note && <small>{(asks as Says).note}</small>}</>
              : <><b>{asks.title}</b>{asks.more && <small>{asks.more}</small>}</>}
        </p>
        {isDoorStep(step) && !praise && tellsStep && <div className="practice-step"><DoorStepPicture /></div>}
        {asks === riding && note === "jointBeat" && !praise && <JointBeat />}
        {praised
          ? <p className="practice-cue" data-kind="wait"><PraiseBar key={praisedAt} since={praisedAt} ms={praiseMsOf(step, opening === "after")} /><span>{tr("自動で次へ進む", "Continues by itself")}</span></p>
          : step === "turn" ? (arriving
            ? <p className="practice-cue" data-kind="wait"><span>{tr("動き終わるまで待つ", "Wait until the view settles")}</span></p>
            : <p className="practice-cue" data-kind="wait"><PraiseBar key={lookSince} since={lookSince} ms={LOOK_WAIT_MS} /><span>{tr("操作しても 待っても 次へ進む", "Continues when you do this, or by itself")}</span></p>)
          : asks === riding ? <p className="practice-cue" data-kind="wait">{waiting
              // 見回す所までは近いので、残りは言わない。
              ? <span>{tr("このまま走る", "Just ride along")}</span>
              : <><i style={{ transform: `scaleX(${rideShare.toFixed(3)})` }} /><span>{tr(`このまま走る ${stop}まで あと${awayM}m`, `Just ride: ${awayM} m to ${stop}`)}</span></>}</p>
            : onSlope ? <p className="practice-cue" data-kind="wait"><span>{tr(`このまま下る ${stop}まで あと${awayM}m`, `Just ride: ${awayM} m to ${stop}`)}</span></p>
            : isDoorStep(step) && (doors === "opening" || doors === "closing") ? <p className="practice-cue" data-kind="wait"><span>{tr("動き終わるまで待つ", "Wait until they stop moving")}</span></p>
              : <p className="practice-cue"><svg viewBox="-32 -27 86 120" aria-hidden="true"><TouchFinger /></svg><span>{step ? tr("この操作をすると次へ進む", "Do this to continue") : tr("どこかを押すと閉じる", "Press anywhere to close")}</span></p>}
      </div>
    </div>
  );
}
