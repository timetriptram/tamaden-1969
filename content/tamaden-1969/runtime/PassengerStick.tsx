"use client";

import { useRef, type PointerEvent } from "react";
import { HudIcon } from "./HudIcon.tsx";
import { useTr } from "./locale.ts";

/** スティックの入力。どちらも −1〜1（遊びはまだ引いていない）。 */
export type PassengerStickInput = { forward: number; turn: number };

/**
 * 客席のスティック（2026-10-30、床・座席をタップして歩くのを置き換えた）。
 * 上下で前後に歩き、左右でその場を回る。指でもマウスのドラッグでも動かせる
 * （タブレット・タッチパネルのPCもあるので、スマホでもPCでも出す）。離すと
 * 真ん中へ戻って止まる。値は毎コマ読むので、共有の入力へ書くだけで再描画はしない。
 * 定点（2026-11-11）も同じスティックで前後に進み、回る。
 * 印は前後左右とも矢印（2026-11-12 作者）。左へ倒すと左を向くので、回る矢印にしない。
 */
export function PassengerStick({ onInput, label }: {
  /** 倒した量を渡す。受け取る側は描画ループと共有する入力へ書く（runtimeControls.ts）。 */
  onInput: (input: PassengerStickInput) => void;
  /** スティックの読み上げ名。既定は客席の「歩く」。 */
  label?: string;
}) {
  const tr = useTr();
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<number | null>(null);
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = baseRef.current?.getBoundingClientRect();
    if (!box) return;
    // 玉が動けるのは外の丸の内側まで（半径の6割）。
    const reach = box.width * 0.3;
    let dx = event.clientX - (box.left + box.width / 2);
    let dy = event.clientY - (box.top + box.height / 2);
    const distance = Math.hypot(dx, dy);
    if (distance > reach) {
      dx *= reach / distance;
      dy *= reach / distance;
    }
    onInput({ forward: -dy / reach, turn: dx / reach });
    if (knobRef.current) knobRef.current.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const release = (event: PointerEvent<HTMLDivElement>) => {
    if (pointerRef.current !== event.pointerId) return;
    pointerRef.current = null;
    onInput({ forward: 0, turn: 0 });
    if (knobRef.current) knobRef.current.style.transform = "";
  };
  return (
    <div
      ref={baseRef}
      className="passenger-stick"
      role="group"
      aria-label={label ?? tr("歩く（上下で前後、左右で回る）。キーボードは W・S で前後、A・D で回る", "Walk (up/down to go forward/back, left/right to turn). Keyboard: W/S forward/back, A/D turn")}
      onPointerDown={(event) => {
        if (pointerRef.current !== null) return;
        event.preventDefault();
        pointerRef.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event);
      }}
      onPointerMove={(event) => { if (pointerRef.current === event.pointerId) move(event); }}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <HudIcon name="stick-forward" size={16} className="passenger-stick-mark forward" />
      <HudIcon name="stick-back" size={16} className="passenger-stick-mark back" />
      <HudIcon name="arrow-left" size={16} className="passenger-stick-mark left" />
      <HudIcon name="arrow-right" size={16} className="passenger-stick-mark right" />
      <div ref={knobRef} className="passenger-stick-knob" />
    </div>
  );
}
