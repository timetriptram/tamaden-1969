"use client";

// 開いた直後の画（openingFilm.ts）に重ねる言葉。飛ばすのは下のボタン（と鍵盤）だけで、ほかは画の中を見回せる（filmLook.ts）。
import { useEffect, useSyncExternalStore } from "react";
import type { LoadSegment, LoadingStore } from "./loadingProgress.ts";
import { loadingLabel } from "./loadingProgress.ts";
import { LoadingFill } from "./LoadingFill.tsx";
import type { FilmBeatId } from "./openingFilm.ts";
import { useLocale, useTr } from "./locale.ts";

/**
 * 場面ごとの言葉。4枚とも、続けて読む2行を同じ大きさで出す（2026-12-28 作者「二行を同じ大きさで」、2027-01-01 作者「ちっちゃい字って
 * 読まれない」。前は駅と電車の札に小さい添え書きが2行あった）。街 → 無くなった百貨店 → そこにいた玉電 → 電車、と全体から部分へ進む。
 * 2行目は1行目より遅れて浮かぶ（`PAIR_LATE_S`）。年数は「半世紀あまり」と言う（サイトは何年も置くので、「56年」は見る年でずれる）。
 * 英語も同じ組み。行は言葉の途中で折らない（CSS の keep-all）。
 */
type Words = { lead: string; pair: string };
const WORDS: Partial<Record<FilmBeatId, { ja: Words; en: Words }>> = {
  today: {
    ja: { lead: "再開発で変わりゆく渋谷の街", pair: "半世紀あまり 時を巻き戻す" },
    en: { lead: "Shibuya, being rebuilt once again", pair: "Turn back over half a century" },
  },
  building: {
    ja: { lead: "今は姿を消した東急百貨店東横店", pair: "その2階には玉電という路面電車がいた" },
    en: { lead: "Tokyu’s Toyoko store, now gone", pair: "Its second floor housed a tram, the Tamaden" },
  },
  approach: {
    ja: { lead: "渋谷のホームから二子玉川園へ", pair: "1969年（昭和44年）まで走っていた" },
    en: { lead: "From its Shibuya platform to Futako-Tamagawaen", pair: "it ran until 1969" },
  },
  tram: {
    ja: { lead: "航空機の技術で生まれた玉電の名車", pair: "デハ\u2060200形 204号は今も博物館にいる" },
    en: { lead: "The Tamaden’s classic, born of aircraft technology", pair: "Deha 200 No. 204 is still in a museum" },
  },
};
/**
 * 2行目が1行目より遅れて浮かぶまで [s]（2027-01-01 作者「フェードで入れたい」「0.5秒くらい」「2枚目はすこし貯めても良い、0.8 s くらい」）。
 * 玉電ビルの札は、建物が建ってから「その2階には」が来るように長く待つ。動きの形は globals.css の film-words。
 */
const PAIR_LATE_S: Partial<Record<FilmBeatId, number>> = { building: 0.8 };
const PAIR_LATE_DEFAULT_S = 0.5;

/**
 * 裏で用意が続くあいだは、読み込みの画面の帯の続きを大きく出す（2026-12-27 作者「ロードの目安のプログレスバーも引き続き出して」）。触ると画を
 * 飛ばせる。済んだら帯ごと消えて、そのまま乗る画面へ移る。前は同じ所が「とばす」に替わり、押さないと進まないように見えた（2026-12-28 作者
 * 「読み込み完了したらすぐに移りたい、キー押さなくても動くべき」）。
 */
export function FilmCaption({ beat, store, segments, skipped, onSkip }: { beat: FilmBeatId; store: LoadingStore; segments: readonly LoadSegment[]; skipped: boolean; onSkip: () => void }) {
  const tr = useTr();
  const locale = useLocale();
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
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
          <b data-pair="true">{tr(words.ja.lead, words.en.lead)}</b>
          <b data-pair="true" style={{ animation: `film-words .9s ease-out ${PAIR_LATE_S[beat] ?? PAIR_LATE_DEFAULT_S}s both` }}>{tr(words.ja.pair, words.en.pair)}</b>
        </span>
      )}
      {loading && <button type="button" className="film-skip" onClick={onSkip} aria-label={tr("始まりの画をとばす", "Skip the opening")}>
        <span className="loading-bar"><LoadingFill state={state} segments={segments} label={loadingLabel(state, segments, locale)} /></span>
      </button>}
    </div>
  );
}
