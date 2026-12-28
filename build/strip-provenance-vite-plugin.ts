import type { Plugin } from "vite";

// 作品の JSON（content/<作品>/data・reference）は、寸法や座標と一緒に、出典・写真の番号・
// 判読の注記を持っている。コードが import すると、その文も JS に入って配られてしまう。
// 資料の記録はリポジトリに残し、配る JS には入れないため、import するときに
// 注記の欄を取り除く。
//
// 取り除くのは、描画や運転が読まない欄だけ。読む欄をここへ足すと、その値が消えて
// 壊れるので、名前を足すときは runtime がその欄を読んでいないことを確かめる。
// 配列の欄（sources・sourceIds・notes）は、runtime が展開したり map したりするので、
// 消さずに空の配列にする。
//
// 欄の名前が注記らしくなくても、値が文（漢字かなが20字以上）であるもの、写真の番号・
// 個人のサイト・作者の指摘・URL を含むものも取り除く。runtime が読む字は停留場名・
// 看板・色の名前のような短い語で、この形には当たらない。

const PROSE_KEYS = new Set([
  "note",
  "notes",
  "source",
  "sources",
  "sourceId",
  "sourceIds",
  "basis",
  "evidence",
  "photoEvidence",
  "photos",
  "photosWithLine",
  "photosWithoutLine",
  "provenance",
  "reason",
  "purpose",
  "limitation",
  "limitations",
  "confidence",
  "url",
  "file",
  "status",
  "supersededWhen",
  "notRepresented",
  "basisLegend",
  "reads",
  "caption",
]);

// heightSource・positionNote・xNote2026_10_30 のように、注記であることを名前の
// 終わりに持つ欄。
const PROSE_SUFFIX = /[a-z0-9](Note|Notes|Source|Sources|Basis|Evidence)(\d[\d_]*)?$/;

export const isProseKey = (key: string) => PROSE_KEYS.has(key) || PROSE_SUFFIX.test(key);

const KANA_KANJI = /[\u3040-\u30ff\u3400-\u9fff]/g;
const PRIVATE_MARK = /tokyu_\d|sassy|フォトミュージアム|品番\d|Wikimedia Commons|mynavi|setagaya-line|DEF-\d|\buser|写真\d|https?:\/\//i;

export const isProseText = (text: string) =>
  (text.match(KANA_KANJI)?.length ?? 0) >= 20 || PRIVATE_MARK.test(text);

const DROP = Symbol("drop");

function strip(value: unknown): unknown {
  if (typeof value === "string") return isProseText(value) ? DROP : value;
  if (Array.isArray(value)) return value.map(strip).filter((child) => child !== DROP);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (isProseKey(key)) {
      if (Array.isArray(child)) out[key] = [];
      continue;
    }
    const kept = strip(child);
    if (kept !== DROP) out[key] = kept;
  }
  return out;
}

export const stripProse = (value: unknown) => {
  const kept = strip(value);
  return kept === DROP ? "" : kept;
};

const CONTENT_JSON = /\/content\/[^/]+\/(data|reference)\/.+\.json$/;

export function stripProvenance(): Plugin {
  return {
    name: "strip-provenance",
    enforce: "pre",
    transform(code, id) {
      const path = id.split("?")[0];
      if (!CONTENT_JSON.test(path)) return null;
      return { code: JSON.stringify(stripProse(JSON.parse(code))), map: null };
    },
  };
}
