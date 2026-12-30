"use client";

// 開いた直後の画（openingFilm.ts）に重ねる言葉。飛ばすのは下のボタン（と鍵盤）だけで、ほかは画の中を見回せる（filmLook.ts）。
import { useEffect, useSyncExternalStore } from "react";
import { loadingFraction, type LoadSegment, type LoadingStore } from "./loadingProgress.ts";
import { LoadingFill } from "./LoadingFill.tsx";
import type { FilmBeatId } from "./openingFilm.ts";
import { useTr } from "./locale.ts";

/**
 * 場面ごとの言葉。1行目を大きく、`notes` に確かめた事実を添える。続けて読む1文（街と電車の話）は `pair` にして、2行とも同じ大きさにする
 * （2026-12-28 作者「二行を同じ大きさで」）。英語も同じ組み。行は言葉の途中で折らない（CSS の keep-all）。スマホの幅に入らない長い行だけ、
 * 折れてよい所に \u200b を入れる。
 */
type Words = { lead: string; pair?: string; notes?: readonly string[] };
const WORDS: Partial<Record<FilmBeatId, { ja: Words; en: Words }>> = {
  today: {
    ja: { lead: "再開発で変わりゆく渋谷の街", pair: "かつては路面電車が走っていた" },
    en: { lead: "Shibuya, being rebuilt once again", pair: "Streetcars used to run here" },
  },
  building: {
    ja: { lead: "今は姿を消した東急百貨店東横店", pair: "ここから路面電車「玉電」が\u200b出発していた" },
    en: { lead: "Tokyu’s Toyoko store, now gone", pair: "The Tamaden tram set out from here" },
  },
  approach: {
    ja: { lead: "玉電（東急玉川線）の\u200b渋谷駅", notes: ["1969年（昭和44年）5月10日まで", "ここの2階に乗り入れていた"] },
    en: { lead: "The Tamaden’s Shibuya station", notes: ["Trams came in on the second floor", "until May 10, 1969"] },
  },
  tram: {
    ja: { lead: "玉電で親しまれたデハ\u2060200形", notes: ["1955年に航空機の技術を取り入れて誕生", "今は1編成が博物館で大切に保存されている"] },
    en: { lead: "The Deha 200, a Tamaden favourite", notes: ["Built in 1955 with techniques from aircraft", "One is kept with care in a museum today"] },
  },
};

/**
 * 裏で用意が続くあいだは、読み込みの画面の帯の続きを大きく出す（2026-12-27 作者「ロードの目安のプログレスバーも引き続き出して」）。触ると画を
 * 飛ばせる。済んだら帯ごと消えて、そのまま乗る画面へ移る。前は同じ所が「とばす」に替わり、押さないと進まないように見えた（2026-12-28 作者
 * 「読み込み完了したらすぐに移りたい、キー押さなくても動くべき」）。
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
          {(["lead", "pair"] as const).map((line) => words.ja[line] && <b key={line} data-pair={words.ja.pair !== undefined}>{tr(words.ja[line], words.en[line] ?? "")}</b>)}
          {words.ja.notes?.map((note, i) => <small key={note}>{tr(note, words.en.notes?.[i] ?? "")}</small>)}
        </span>
      )}
      {loading && <button type="button" className="film-skip" onClick={onSkip} aria-label={tr("始まりの画をとばす", "Skip the opening")}>
        <LoadingFill state={state} segments={segments} />
        <span className="loading-shimmer" />
        <span>{tr("読み込み中", "Loading")} <b>{Math.round(fraction * 100)}%</b></span>
      </button>}
    </div>
  );
}
