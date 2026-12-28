"use client";

// 視点に初めて入ったとき、そこだけにある部品の名前を1回だけ短く出す（2026-12-26 作者）。練習（Practice.tsx）を終えた
// 人にだけ出す。練習を選ばなかった人は、案内を望んでいない。触るかキーを押すと消え、触らなくても少しすると消える。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CameraMode } from "./cameraControls.ts";
import { useLocale, useTr } from "./locale.ts";
import { SwipeHint } from "./TouchHint.tsx";
import type { RiderView } from "./viewNames.ts";

// 運転席と追尾には、そこだけの操作が無い。
type TipView = Exclude<RiderView, "cab" | "follow">;
const isTipView = (mode: CameraMode): mode is TipView => mode !== "cab" && mode !== "follow" && mode !== "review";
/** 触らないまま消えるまで [ms]。走りながら見る絵を、ふさいだままにしない。 */
const SHOW_MS = 9000;
/** 部品と札のすき間、画面の端から空ける幅 [px]。 */
const GAP_PX = 9;
const EDGE_PX = 8;

/** 今出す視点の案内。`enabled` は、練習を終えて、その札も消えたか。 */
export function useViewTips(mode: CameraMode, enabled: boolean) {
  const [seen, setSeen] = useState<ReadonlySet<CameraMode>>(new Set());
  const shown = enabled && isTipView(mode) && !seen.has(mode) ? mode : null;
  // 出ているあいだに視点を替えたら、替える前の視点も見た事にする。
  const last = useRef<CameraMode | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = shown;
    if (before && before !== shown) setSeen((now) => (now.has(before) ? now : new Set(now).add(before)));
  }, [shown]);
  const close = useCallback(() => setSeen((now) => new Set(now).add(mode)), [mode]);
  return { shown, close };
}

export function ViewTips({ view, onClose }: { view: TipView; onClose: () => void }) {
  const tr = useTr();
  const locale = useLocale();
  const rootRef = useRef<HTMLDivElement>(null);
  const [places, setPlaces] = useState<{ left: number; top: number; arrow: number }[] | null>(null);
  // 札を付ける部品と、付ける側。
  const parts: { target: string; text: string; side: "above" | "below" | "right" }[] = {
    passenger: [
      { target: ".passenger-stick", text: tr("歩く", "Walk"), side: "above" as const },
      { target: ".view-aux-toggles > .aux-button", text: tr("座る・立つ", "Sit / stand"), side: "right" as const },
    ],
    map: [],
    fixed: [
      { target: ".passenger-stick", text: tr("動く", "Move"), side: "above" as const },
      { target: ".fixed-rise", text: tr("高さ", "Height"), side: "right" as const },
    ],
    // 上には見どころの名前の字幕が出るので、下に付ける。送れないとき（上り）は出さない。
    sights: [{ target: ".view-aux-toggles > .aux-button:nth-of-type(2):not(:disabled)", text: tr("次の眺め", "Next sight"), side: "below" as const }],
  }[view];
  useLayoutEffect(() => {
    const place = () => {
      const tips = [...(rootRef.current?.querySelectorAll<HTMLElement>(":scope > .start-tip") ?? [])];
      setPlaces(parts.map((part, i) => {
        const rect = document.querySelector(part.target)?.getBoundingClientRect();
        const { offsetWidth: w, offsetHeight: h } = tips[i];
        if (!rect) return { left: -9999, top: 0, arrow: 0 };
        if (part.side === "right") return { left: rect.right + GAP_PX, top: rect.top + rect.height / 2 - h / 2, arrow: h / 2 };
        const centre = rect.left + rect.width / 2;
        const left = Math.max(EDGE_PX, Math.min(window.innerWidth - EDGE_PX - w, centre - w / 2));
        return { left, top: part.side === "below" ? rect.bottom + GAP_PX : rect.top - GAP_PX - h, arrow: centre - left };
      }));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
    // 札の中身は視点と言葉で決まる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, locale]);

  useEffect(() => {
    const timer = window.setTimeout(onClose, SHOW_MS);
    // click は聞かない。練習の終わりの札を閉じた指の click が、出たばかりのこの札まで消してしまう。
    const events = ["pointerdown", "wheel", "keydown"] as const;
    events.forEach((type) => window.addEventListener(type, onClose, { capture: true, passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((type) => window.removeEventListener(type, onClose, { capture: true }));
    };
  }, [onClose]);

  return (
    <div className="start-guide view-tips" ref={rootRef} role="status" data-placed={places !== null}>
      {view === "map" && <SwipeHint detail={{ touch: tr("2本の指で拡大と移動", "Two fingers to zoom and move"), mouse: tr("ホイールで拡大 右ボタンで移動", "Wheel to zoom, right button to move") }} />}
      {parts.map((part, i) => (
        <p key={part.target} className="start-tip" data-side={part.side} style={places?.[i] ? { left: places[i].left, top: places[i].top, "--arrow": `${places[i].arrow}px` } as React.CSSProperties : undefined}>{part.text}</p>
      ))}
    </div>
  );
}
