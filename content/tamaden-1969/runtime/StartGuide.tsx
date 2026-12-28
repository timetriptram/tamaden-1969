"use client";

// 開いた直後の案内（2026-12-26 作者「ガイドするかどうかを、手動で選べば良い」）。ガイド付き（Practice.tsx）で乗るか、
// ガイドなしで乗るかを選んでもらう。どんな体験かも、ここで短く言う（2026-12-27 作者）。開くたびに聞き、前にどちらを選んだかの記録は持たない（作者「二回目に聞いても良い」）。
// 画面をなぞっても消えない。ボタンか把手か鍵盤を使い始めたら「ガイドなし」と同じで、触った所はそのまま効く。
// 落ちたあとの乗り直し（sessionResume.ts）では出さない。
import { useEffect, useSyncExternalStore } from "react";
import type { LoadingStore } from "./loadingProgress.ts";
import { useTr } from "./locale.ts";

/** 運転や画面の操作に当たる部品。 */
const CONTROLS = "button, input, a, .rotary-handle, .passenger-stick";

export function StartGuide({ store, onPractice, onRide }: { store: LoadingStore; onPractice: () => void; onRide: () => void }) {
  const tr = useTr();
  // 読み込みの幕が開いてから出す。幕の下で触った分では消さない。
  const opened = useSyncExternalStore(store.subscribe, () => store.get().segment === null, () => false);

  useEffect(() => {
    if (!opened) return;
    const inCard = (target: EventTarget | null) => target instanceof Element && target.closest(".start-card") !== null;
    const onTouch = (event: Event) => {
      if (!inCard(event.target) && event.target instanceof Element && event.target.closest(CONTROLS)) onRide();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab" || event.key === "Shift" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") event.stopImmediatePropagation(); // カードを閉じるだけ。一時停止にしない。
      else if (inCard(event.target) && (event.key === "Enter" || event.key === " ")) { event.stopImmediatePropagation(); return; }
      onRide();
    };
    // click は、撮影の道具（film-capture など）がボタンを直接押すときのため。
    window.addEventListener("pointerdown", onTouch, true);
    window.addEventListener("click", onTouch, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onTouch, true);
      window.removeEventListener("click", onTouch, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [opened, onRide]);

  if (!opened) return null;
  return (
    <div className="start-guide">
      <section className="start-card start-choice" role="dialog" aria-labelledby="start-choice-title">
        <h2 id="start-choice-title">{tr("かつての玉電に乗る", "Ride the old Tamaden")}</h2>
        <p>{tr("1969年の路線と街を資料から復元", "The 1969 line and city, rebuilt")}<br />{tr("2025年の街にも玉電が復活", "The line runs in 2025 too")}<br />{tr("走りながら見比べられる", "Compare the two as you ride")}</p>
        <div>
          <button type="button" className="primary" onClick={onPractice}>{tr("ガイド付き", "With a guide")}<small>{tr("大橋まで約5分", "About 5 minutes")}</small></button>
          <button type="button" onClick={onRide}>{tr("ガイドなし", "On your own")}<small>{tr("あとからガイドも選べる", "Guide in the menu")}</small></button>
        </div>
      </section>
    </div>
  );
}
