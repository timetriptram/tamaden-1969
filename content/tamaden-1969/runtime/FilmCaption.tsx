"use client";

// 開いた直後の画（openingFilm.ts）に重ねる言葉。飛ばすのは下のボタン（と鍵盤）だけで、ほかは画の中を見回せる（filmLook.ts）。
import { useEffect, useSyncExternalStore } from "react";
import { loadingFraction, type LoadSegment, type LoadingStore } from "./loadingProgress.ts";
import type { FilmBeatId } from "./openingFilm.ts";
import { useTr } from "./locale.ts";

/**
 * 場面ごとの言葉。1行目を大きく、2行目に確かめた事実を添える。英語も同じ組み。
 * 1行目は言葉の途中で折らない（CSS の keep-all）。スマホの幅に入らない長い行だけ、折れてよい所に \u200b を入れる。
 */
const WORDS: Partial<Record<FilmBeatId, { ja: [string, string?]; en: [string, string?] }>> = {
  today: { ja: ["渋谷に\u200bかつて\u200b路面電車が\u200b走っていた"], en: ["A tram once ran through Shibuya"] },
  building: { ja: ["ここに玉電ビルがあった", "1969年の名は東急会館 中は東急百貨店東横店"], en: ["The Tamaden Building stood here", "Tokyu Kaikan by 1969, with a Tokyu store inside"] },
  approach: { ja: ["玉電の渋谷駅", "ホームはビルの2階 3階には銀座線"], en: ["The Tamaden’s Shibuya station", "Platforms on 2F, the Ginza Line on 3F"] },
  tram: { ja: ["名車デハ\u2060200形", "1955年に登場した東急玉川線の電車"], en: ["The celebrated Deha 200", "Built for the Tokyu Tamagawa Line in 1955"] },
};

/**
 * 裏で用意が続くあいだは、読み込みの画面の帯の続きを出し、済んだら同じ所が「とばす」に替わる（2026-12-27 作者「読み込み中→とばす は
 * 大きく出して。ロードの目安のプログレスバーも引き続き出して」）。大きさは替えない。用意の途中で触っても飛ばせる。
 */
export function FilmCaption({ beat, store, segments, skipped, onSkip }: { beat: FilmBeatId; store: LoadingStore; segments: readonly LoadSegment[]; skipped: boolean; onSkip: () => void }) {
  const tr = useTr();
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const fraction = loadingFraction(state, segments);
  const loading = state.behind !== undefined;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab" || event.key === "Shift" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopImmediatePropagation(); // 画のあいだの鍵盤は、運転に渡さない。
      onSkip();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onSkip]);
  const words = WORDS[beat];
  return (
    <div className="film-caption">
      {words && !skipped && (
        <span key={beat} className="film-words" data-beat={beat}>
          <b>{tr(words.ja[0], words.en[0])}</b>
          {words.ja[1] && <small>{tr(words.ja[1], words.en[1] ?? "")}</small>}
        </span>
      )}
      {(loading || !skipped) && <button type="button" className="film-skip" data-loading={loading} onClick={onSkip} aria-label={tr("始まりの画をとばす", "Skip the opening")}>
        <span className="loading-fill" style={{ transform: `scaleX(${fraction.toFixed(3)})` }} />
        {loading && <span className="loading-shimmer" />}
        <span>{loading ? <>{tr("読み込み中", "Loading")} <b>{Math.round(fraction * 100)}%</b></> : tr("とばす", "Skip")}</span>
      </button>}
    </div>
  );
}
