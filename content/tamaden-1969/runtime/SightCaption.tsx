// 見どころの名前（2026-11-11 作者、案 b）。見どころに入ったときだけ、画面の下の中ほどに
// 字幕のように数秒出して消す。日本語と英語を2行で（インバウンドの人にも）。出すかどうかと
// 英語を添えるかを選べたが、2026-11-12 作者と入・切だけにした（左下の字幕のボタン）。入れると日本語と英語。
// 名前は data/sights.json。
import { useEffect, useState } from "react";
import { sightCaptionFor, sightShotById, type SightCaption as Caption } from "./sightsView.ts";

export type SightCaptionMode = "on" | "off";

/** 名前を出しておく長さ [ms]。出る・消えるの 0.6 s ずつを含む。 */
const SHOW_MS = 4200;
const STORAGE_KEY = "tamaden.sightCaption";

/** 選んだ出し方を、この端末に覚えておく（覚えられないときは既定のまま）。 */
export function loadSightCaptionMode(): SightCaptionMode {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    // 前の3つの選び方（日本語と英語・日本語・出さない）で覚えた物は、出さない以外を入にする。
    if (value === "off") return "off";
  } catch { /* 覚えられない環境 */ }
  return "on";
}
export function saveSightCaptionMode(mode: SightCaptionMode) {
  try { window.localStorage.setItem(STORAGE_KEY, mode); } catch { /* 覚えられない環境 */ }
}

export function SightCaption({ shotId, edition, mode }: { shotId: string | null; edition: string; mode: SightCaptionMode }) {
  const [shown, setShown] = useState<{ key: string; caption: Caption } | null>(null);
  useEffect(() => {
    const caption = sightCaptionFor(sightShotById(shotId), edition);
    if (!caption || mode === "off") {
      setShown(null);
      return;
    }
    setShown({ key: `${shotId}|${edition}`, caption });
    const timer = window.setTimeout(() => setShown(null), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [shotId, edition, mode]);
  if (!shown) return null;
  return (
    <div key={shown.key} className="sight-caption" role="status" aria-live="polite">
      <p className="sight-caption-ja">{shown.caption.ja}</p>
      <p className="sight-caption-en" lang="en">{shown.caption.en}</p>
    </div>
  );
}
