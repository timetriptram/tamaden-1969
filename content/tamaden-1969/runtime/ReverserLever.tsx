"use client";

// 前後のレバーを触る所と、そのそばに少しのあいだ出る字。レバーの絵は CabInstruments.tsx の主幹制御器の図の中にある。
import { useEffect, useRef, useState } from "react";
import { useTr } from "./locale.ts";
import type { ReverserBlock, ReverserPosition } from "./reverser.ts";

/** 字を出しておく時間 [ms]。 */
const NOTE_MS = 3500;
/** これより縦に動かしたら、押したのでなく、その向きへ倒したと読む [px]。 */
const PULL_PX = 8;

export function ReverserLever({ reverser, onTurn }: {
  reverser: ReverserPosition;
  /** レバーを動かす。動かせなければ、その理由を返す。 */
  onTurn: (to: ReverserPosition) => ReverserBlock | null;
}) {
  const tr = useTr();
  const [note, setNote] = useState<{ kind: ReverserBlock | "front" | "back" } | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);
  const startY = useRef<number | null>(null);
  const pulled = useRef(false);
  const turn = (to: ReverserPosition) => {
    if (to === reverser) return;
    setNote({ kind: onTurn(to) ?? (to === 1 ? "front" : "back") });
  };
  const notes = {
    moving: [tr("ブレーキで止めてから", "Stop with the brake first"), tr("止まると、前・後を替えられる", "The lever turns only at a stop")],
    brake: [tr("ブレーキを掛けてから", "Apply the brake first"), tr("掛けると、前・後を替えられる", "Then the lever can turn")],
    end: [tr("ここより後ろへは下がれない", "End of the line behind you"), ""],
    back: [tr("後ろへ動く", "Now in reverse"), tr("▲ かマスコンで下がる", "▲ or the throttle backs up")],
    front: [tr("前へ動く", "Now forward"), tr("▲ かマスコンで進む", "▲ or the throttle goes")],
  } as const;
  return (
    <>
      <button
        type="button"
        className="reverser-lever"
        aria-pressed={reverser === -1}
        aria-label={tr("前後のレバー（後ろへ動く）", "Reverser (backward)")}
        title={tr("前後のレバー", "Reverser")}
        onPointerDown={(event) => {
          startY.current = event.clientY;
          pulled.current = false;
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          const dy = event.clientY - (startY.current ?? event.clientY);
          startY.current = null;
          if (Math.abs(dy) < PULL_PX) return;
          // 倒したあとに click も来る端末と、来ない端末がある。ここで済ませ、続く click は読まない。
          pulled.current = true;
          turn(dy > 0 ? -1 : 1);
        }}
        onPointerCancel={() => { startY.current = null; }}
        onClick={() => {
          if (pulled.current) { pulled.current = false; return; }
          turn(reverser === 1 ? -1 : 1);
        }}
      />
      <span className="reverser-note" role="status">
        {note && <span className="start-tip" data-side="above">{notes[note.kind][0]}{notes[note.kind][1] && <small>{notes[note.kind][1]}</small>}</span>}
      </span>
    </>
  );
}
