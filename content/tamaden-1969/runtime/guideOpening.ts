// ガイドを渋谷から始めたときの、待つあいだのカメラ（2026-12-28 作者「画面に動きが少ない」「基本アクションにすると進む」）。
// 札は「画面をなぞって渋谷を見回す」「1969 を押す」「視点のボタンを押す」の3枚で、乗る人が触れば次へ進む。カメラは、ホームから引いて
// 乗る人に渡す → 2025年のまま玉電ビルの正面へ回る → そこで押して1969年へ替わる → 運転席を選ぶまで回り続ける（2026-12-30 作者「1969を
// 押させるタイミングは玉電ビルの引きの方が良い、今を見せた後に過去を見せたい」。前は、押してから正面へ回っていた。2026-12-27 作者「引きのシーンは前の版の
// カメラワークのままで良い、復活させて」）。押した直後だけは、カメラも札も止める。線で描いていたホームが、同じ構図のまま本物に替わる所を
// 見せるため。前は同じ動きに街の説明を5枚重ね、運転席に座るまで30秒ほど待たせていた。
import { useEffect, useState } from "react";

/** 追尾のカメラの構図。 */
export interface FollowAim { yaw: number; pitch: number; zoom: number }
export type OpeningBeat = "press" | "drift" | "now" | "wait" | "hush" | "pull" | "tower" | "town";
/** 見回してもらうあいだ（before）・玉電ビルの正面へ回って 1969 を押してもらうあいだ（now、見ている途中で2025年へ戻した人は again）・押したあと（after）・運転席を選ぶのを待つあいだ（ready）。 */
export type OpeningPart = "before" | "now" | "again" | "after" | "ready";
export interface Beat { id: OpeningBeat; /** 次の場面までの長さ [s]。null は、乗る人が触るまで。 */ s: number | null; /** 着くまで、乗る人の指で止めない。 */ held?: boolean; /** この場面でカメラが向かう構図。無ければ、前の動きを続ける。 */ aim?: FollowAim & { seconds: number } }

/** 見回したら、どちらを向いていても、玉電ビルの正面まで引く。 */
const PULL = { yaw: -3.3, pitch: 0.2, zoom: 10, seconds: 4 };
/** 引いたあとも、止めずにゆっくり回り続ける（2026-12-28 作者「画面に動きが少ない」）。1969 を押すのを待つあいだと、替わったあと。 */
const NOW_DRIFT = { yaw: -3.42, pitch: 0.2, zoom: 9.8, seconds: 14 };
const THEN_PULL = { yaw: -3.45, pitch: 0.2, zoom: 9.7, seconds: 4 };
const TOWN_DRIFT = { yaw: -3.65, pitch: 0.2, zoom: 9.2, seconds: 22 };
/**
 * 構図（電車の後ろが yaw 0、`zoom` 10 で約 230 m）。これより引くと、街を読む範囲が広がり（frameLoop.ts の 250 m ごとの升）、霧も急に
 * 消える（MAP_FOG_OFF_DISTANCE_M）。向きは2025年と1969年で撮り比べて選んだ：逆に回ると、引いた2025年では駅の東の高いビルがカメラの
 * 前をふさぎ、寄った1969年では銀座線が電車を隠す。どの場面も同じ向きに回る（2026-12-27 作者「今回のカメラの動きも中々良い」）。
 */
export const OPENING: Readonly<Record<OpeningPart, readonly Beat[]>> = {
  // ホームの電車から、線で描いた玉電ビルと駅前の広場が入る所まで引いて、乗る人に渡す（2026-12-29 作者「ある程度ズームアウトさせた方がいい」
  // 「ホームからわざとズームアウトさせる」。前は約 65 m で、街が見えなかった）。着くまでは触っても止めず、着いてから触ってもらう（2026-12-30
  // 作者「最後のビューまで動いてからタッチを受け付ける」。前は、先に触るとそこで止まり、街が見えないまま次へ進んだ）。
  before: [
    { id: "press", s: 5, held: true, aim: { yaw: -2.1, pitch: 0.35, zoom: 10, seconds: 5 } },
    { id: "drift", s: null, aim: { yaw: -2.6, pitch: 0.33, zoom: 9.8, seconds: 24 } },
  ],
  now: [
    { id: "now", s: PULL.seconds, held: true, aim: PULL },
    { id: "wait", s: null, aim: NOW_DRIFT },
  ],
  again: [{ id: "press", s: null }],
  after: [
    { id: "hush", s: 1.2 },
    { id: "pull", s: 2, aim: THEN_PULL },
    { id: "tower", s: null, aim: THEN_PULL },
  ],
  ready: [{ id: "town", s: null, aim: TOWN_DRIFT }],
};
/** 玉電ビルの札を出しておく長さ [s]。街の札（引く場面の長さ）と同じ（2026-12-28 作者「2秒」）。 */
const TOWER_S = 2;
/**
 * 1969年へ替わった街を見せる長さ [ms]。引いた画で玉電ビルが見えたら、そのビルの話をして次へ進む（2026-12-28 作者「時代を切り替えて1969に
 * いくと玉電ビルが見えて次に進む」「玉電ビルの説明は引きの時に出して」）。待たずに運転席を選んだ人は、そこで次へ進む。
 */
export const TOWN_MS = (OPENING.after[0].s! + OPENING.after[1].s! + TOWER_S) * 1000;
/** 見回してもらう長さ [ms]。触らなくても、ここまで来たら次へ進む（2026-12-30 作者「操作するか時間経過で次」「5秒で」）。なぞる絵と2本指の絵がひと回りする長さ（globals.css の --look-turn-s）と同じ。 */
export const LOOK_WAIT_MS = 5000;
/** 渋谷を見回し終えたとみる、指が止まってからの長さ [ms]。このあとカメラが玉電ビルの正面へ回るので、なぞっている途中では替えない。 */
export const LOOK_OVER_MS = 700;
/**
 * 渋谷を見回す歩を終えてよいか。`touching` は、離した知らせが来ていない指があるか。知らせの来ない端末があるので（pointerInput.ts）、時間が来たら
 * 指が残っていても、動いていなければ進む。
 */
export const lookOver = (now: { looked: boolean; touching: boolean; waitedMs: number; idleMs: number }) =>
  now.idleMs >= LOOK_OVER_MS && ((now.looked && !now.touching) || now.waitedMs >= LOOK_WAIT_MS);
/** 2025年の渋谷を見せて、玉電ビルの正面へ回る長さ [ms]。着いたら 1969 を押してもらう。 */
export const NOW_MS = PULL.seconds * 1000;
/** 年代が替わった直後の、何も言わない間 [ms]。替わった街を先に見せる（2026-12-27 作者「ある程度待ってから出す」）。 */
export const HUSH_MS = (OPENING.after[0].s ?? 0) * 1000;

/** 今の場面。`part` が替わると、その頭から始まる。 */
export function useOpening(part: OpeningPart | null): Beat | null {
  const [at, setAt] = useState<{ part: OpeningPart | null; index: number }>({ part: null, index: 0 });
  const index = at.part === part ? at.index : 0;
  const beat = part && OPENING[part][index];
  useEffect(() => {
    if (!part || !beat || beat.s === null || index + 1 >= OPENING[part].length) return;
    const timer = window.setTimeout(() => setAt({ part, index: index + 1 }), beat.s * 1000);
    return () => window.clearTimeout(timer);
  }, [part, beat, index]);
  // 離れたら忘れる。やめて始め直したときや、視点を替えて戻ったときに、途中の場面から続けない。
  useEffect(() => () => setAt({ part: null, index: 0 }), [part]);
  return beat;
}
