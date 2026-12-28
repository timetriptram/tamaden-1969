"use client";

import { useEffect, useRef, useState } from "react";
import { STOPS } from "./tamadenRoute.ts";
import { DOWN, UP, destinationFor, type RunDirection } from "./runDirection.ts";
import { HudIcon } from "./HudIcon.tsx";
import { useTr, type Tr } from "./locale.ts";

/**
 * 路線図の上の位置（0〜1）。停留場は均等に並べ（2026-10-31 作者）、停留場どうしの
 * あいだは距離程で割り振る。
 */
const lineFraction = (distanceM: number) => {
  const last = STOPS.length - 1;
  if (distanceM <= STOPS[0].distance) return 0;
  for (let index = 1; index <= last; index += 1) {
    const from = STOPS[index - 1].distance;
    const to = STOPS[index].distance;
    if (distanceM <= to) return (index - 1 + (distanceM - from) / (to - from)) / last;
  }
  return 1;
};

/** 上り・下り。渋谷ゆきが上り（都心へ向かう）、二子玉川園ゆきが下り。読み上げにだけ使う。 */
const directionWord = (direction: RunDirection, tr: Tr) => (direction === DOWN ? tr("下り", "Outbound") : tr("上り", "Inbound"));
/** 行き先の札の字。地名は英語の画面でも日本語のまま出す（2026-12-23 作者）ので、どちらの言葉でも「二子玉川園ゆき」。 */
const boundFor = (direction: RunDirection) => `${destinationFor(direction)}ゆき`;

/**
 * 行き先の札：ハチ公（渋谷）と、そこから向かう矢印、停留場名ゆき（2026-11-12 作者）。ハチ公と矢印は左に
 * 固定し、停留場名は残りの幅の中央。上りと下りでボタンの幅は同じ。上り・下りの字は書かない。
 * 主幹制御器の上のボタンは、右端に ▴ を付けてメニューが開くと分かるようにする（上へ開くので上向き。
 * 視点のボタンの ▾ と同じ印。2026-11-12 作者）。
 */
function Destination({ direction }: { direction: RunDirection }) {
  return (<>
    <HudIcon name="hachiko" size={16} />
    <HudIcon name={direction === DOWN ? "arrow-right" : "arrow-left"} size={16} />
    <span className="route-name">{boundFor(direction)}</span>
  </>);
}

/**
 * 行き先と停留場（2026-10-31 作者、B2・M2）。主幹制御器のすぐ上のボタンで、字は
 * 今の行き先。押すと上へメニューが開き、行き先（上り・下り）と、路線図の点で
 * 停留場へ移る。どちらも走行中でも停車中でも選べ、選んだ先では止まっている。
 * 点は均等に並べ、名前はその下に1段で書く。
 */
export function RouteSwitch({ direction, distanceM, onDirection, onStop }: {
  direction: RunDirection;
  /** 今の距離程（路線図の「いま」の印）。 */
  distanceM: number;
  onDirection: (direction: RunDirection) => void;
  onStop: (distanceM: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // メニューの外を触ったら閉じる（画面をドラッグして見回し始めたときも）。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);
  const at = (fraction: number) => `${fraction * 100}%`;
  const tr = useTr();
  return (
    <div className="route-switch" ref={rootRef}>
      <div id="route-menu" className="route-menu" role="group" aria-label={tr("行き先と停留場", "Destination and stops")} hidden={!open}>
        <div className="route-direction" role="group" aria-label={tr("行き先", "Destination")}>
          {([DOWN, UP] as const).map((option) => (
            <button
              key={option}
              type="button"
              className={direction === option ? "route-button active" : "route-button"}
              aria-pressed={direction === option}
              aria-label={`${directionWord(option, tr)} ${boundFor(option)}`}
              onClick={() => { onDirection(option); setOpen(false); }}
            ><Destination direction={option} /></button>
          ))}
        </div>
        <div className="route-line" role="group" aria-label={tr("停留場へ移る", "Jump to a stop")}>
          <i className="route-line-rail" aria-hidden="true" />
          <i className="route-line-here" style={{ left: at(lineFraction(distanceM)) }} aria-hidden="true" />
          {STOPS.map((stop, index) => (
            <button
              key={stop.name}
              type="button"
              style={{ left: at(index / (STOPS.length - 1)) }}
              aria-label={tr(`${stop.name}へ移る`, `Jump to ${stop.name}`)}
              onClick={() => { onStop(stop.distance); setOpen(false); }}
            ><span>{stop.name}</span></button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className={open ? "route-button active" : "route-button"}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="route-menu"
        aria-label={tr(`行き先：${directionWord(direction, tr)} ${boundFor(direction)}。行き先と停留場を選ぶ`, `Destination: ${directionWord(direction, tr)}, ${boundFor(direction)}. Choose a destination or stop`)}
        onClick={() => setOpen((value) => !value)}
      ><Destination direction={direction} /><span className="route-caret" aria-hidden="true">▴</span></button>
    </div>
  );
}
