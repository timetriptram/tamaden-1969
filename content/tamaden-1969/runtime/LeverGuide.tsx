"use client";

// 把手の使い方を、把手の図の中に重ねて見せる（2026-12-25 作者「どっちに回すとどうなるか、1・2・3 はどれか、触る所は
// どこかを、矢印と動きで見せる」）。練習（Practice.tsx）でその把手を使う番と「乗り方」の窓では、触れる範囲・回す向き・
// 段の数字と、手本の動きを出す。ほかでは、それぞれの把手を最初に握ったときだけ、握っているあいだ向きと数字を出す。段の数字は案内だけの物で、実物の刻印ではない。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LoadingStore } from "./loadingProgress.ts";
import { TouchFinger } from "./TouchHint.tsx";

export type LeverGuidePhase = "idle" | "held" | null;
type Lever = "go" | "stop";

/** `showing` は練習で手本を見せる把手。`known` なら（落ちたあとの乗り直し）、握ったときも出さない。 */
export function useLeverGuide(store: LoadingStore, showing: Lever | null, known: boolean) {
  const opened = useSyncExternalStore(store.subscribe, () => store.get().segment === null, () => false);
  const [held, setHeld] = useState<Lever | null>(null);
  const [learned, setLearned] = useState({ go: known, stop: known });
  // 握っている指。ほかの指が離れても、握っているあいだは消さない。
  const grip = useRef<{ lever: Lever; pointerId: number } | null>(null);
  useEffect(() => {
    if (!opened) return;
    const onDown = (event: PointerEvent) => {
      const handle = event.target instanceof Element ? event.target.closest(".rotary-handle.grip") : null;
      if (!handle || grip.current) return;
      const lever: Lever = handle.closest(".master-controller") ? "go" : "stop";
      // 練習で手本を見せているあいだは、握ったことのある把手でも、手本を止めて今の段を出す。
      if (learned[lever] && showing !== lever) return;
      grip.current = { lever, pointerId: event.pointerId };
      setHeld(lever);
    };
    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== grip.current?.pointerId) return;
      const { lever } = grip.current;
      grip.current = null;
      setLearned((now) => ({ ...now, [lever]: true }));
      setHeld(null);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [opened, learned, showing]);
  const phase = (lever: Lever): LeverGuidePhase => (held === lever ? "held" : showing === lever && opened && !held ? "idle" : null);
  return { phases: { go: phase("go"), stop: phase("stop") }, learned, setLearned };
}

/** 軸を原点に、図の向き（0＝前、時計回り）の角度と半径から座標へ。 */
const at = (r: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return `${(Math.sin(rad) * r).toFixed(1)} ${(-Math.cos(rad) * r).toFixed(1)}`;
};

/** 先へ行くほど太くなる弧の矢印。太さで「回すほど強い」を言う。 */
function arrowPath(r: number, from: number, to: number, startWidth: number, endWidth: number) {
  const way = Math.sign(to - from);
  const steps = 24;
  const edge = (side: 1 | -1) => Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return at(r + (side * (startWidth + (endWidth - startWidth) * t)) / 2, from + (to - from) * t);
  });
  const head = [at(r + endWidth * 0.8, to), at(r, to + (way * endWidth * 180) / (Math.PI * r)), at(r - endWidth * 0.8, to)];
  return `M${[...edge(1), ...head, ...edge(-1).reverse()].join(" L")} Z`;
}

export interface LeverStop { deg: number; text: string; selected: boolean; kind?: "off" | "emergency" }

/** 把手の下に敷く、触れる範囲・矢印・段の数字。 */
export function LeverGuideTrack({ phase, tone, radius, zone, handleDeg, arrow, stops, end }: {
  phase: LeverGuidePhase;
  tone: Lever;
  radius: number;
  /** 把手の触れる範囲（図の `.hit` と同じ所）。軸からの始まりと終わり、幅。 */
  zone: { from: number; to: number; width: number };
  handleDeg: number;
  arrow: { from: number; to: number };
  stops: LeverStop[];
  /** 数字の無い矢印の先に書く字（ブレーキの「強」）。 */
  end?: { deg: number; text: string };
}) {
  if (!phase) return null;
  return (
    <g className={`lever-guide ${tone}`} aria-hidden="true">
      {phase === "idle" && (
        <rect className="lever-guide-zone" transform={`rotate(${handleDeg})`} x={-zone.width / 2} y={-zone.to - zone.width / 2} width={zone.width} height={zone.to - zone.from + zone.width} rx={zone.width / 2} />
      )}
      <path className="lever-guide-arrow" d={arrowPath(radius, arrow.from, arrow.to, 12, 38)} />
      {end && <text className="lever-guide-end" transform={`translate(${at(radius, end.deg)})`} y={7}>{end.text}</text>}
      {stops.filter((stop) => stop.kind !== "off" || phase === "held").map((stop) => {
        const [x, y] = at(radius, stop.deg).split(" ").map(Number);
        const half = stop.kind === "emergency" ? (stop.text.length > 3 ? 44 : 32) : stop.kind === "off" ? 22 : 16;
        return (
          <g key={stop.text} className={`lever-guide-stop${stop.kind ? ` ${stop.kind}` : ""}${stop.selected ? " selected" : ""}`} transform={`translate(${x} ${y})`}>
            <rect x={-half} y={-16} width={half * 2} height={32} rx={16} />
            <text y={stop.kind ? 7 : 8}>{stop.text}</text>
          </g>
        );
      })}
    </g>
  );
}

/** 把手の上に重ねる物。案内のあいだは手本の動き（指と把手の影が、矢印のとおりに始めの位置から終わりまで回る）、握っている
 *  あいだは今の段。段の数字は握った指に隠れるので、指の来ない軸の上に出す。 */
export function LeverGuideTop({ phase, from, to, reach, now }: { phase: LeverGuidePhase; from: number; to: number; reach: number; now: string }) {
  if (!phase) return null;
  if (phase === "held") {
    return (
      <g className="lever-guide-now" aria-hidden="true">
        <circle cx="0" cy="0" r="29" />
        <text y={now.length > 2 ? 6 : 9} data-long={now.length > 2}>{now}</text>
      </g>
    );
  }
  return (
    <g className="lever-guide-ghost" aria-hidden="true" style={{ "--ghost-from": `${from}deg`, "--ghost-to": `${to}deg` } as React.CSSProperties}>
      <path d={`M0 -24 L0 ${-reach}`} />
      {/* 指は、把手と一緒に回っても、いつも下から差し出す向き。 */}
      <g transform={`translate(0 ${-reach})`}><g className="lever-guide-finger"><g transform="scale(.8)"><TouchFinger /></g></g></g>
    </g>
  );
}
