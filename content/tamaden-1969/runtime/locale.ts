// 画面の言葉（日本語・英語）。
//
// 始めの言葉は、端末が渡す言語の並び（navigator.languages）で決める：日本語が入っていれば日本語、
// 無ければ英語。手で替える口は「出典と謝辞」の窓の中に置き、運転の画面にボタンは増やさない。
// 選んだ言葉は端末に覚える（2026-12-18 作者：同じアドレスのまま、端末の言語で自動）。
//
// server が描く最初の HTML は日本語。英語の端末では、プログラムが届いてから英語に替わる。
// 街と車両の中の字（方向幕・看板・運転台）は史実なので、訳さない。

import { useSyncExternalStore } from "react";

export type Locale = "ja" | "en";
export const LOCALES: ReadonlyArray<[Locale, string]> = [["ja", "日本語"], ["en", "English"]];
export const SERVER_LOCALE: Locale = "ja";

/** 端末の言語の並び（BCP 47 の札）から、始めの言葉を決める。 */
export function localeForLanguages(languages: readonly string[]): Locale {
  if (languages.length === 0) return SERVER_LOCALE;
  return languages.some((tag) => /^ja\b/i.test(tag)) ? "ja" : "en";
}

const STORAGE_KEY = "tamaden1969.locale";
const readSaved = (): Locale | null => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return LOCALES.some(([locale]) => locale === saved) ? (saved as Locale) : null;
  } catch {
    return null;
  }
};

let state: Locale | null = null;
const listeners = new Set<() => void>();
const initial = (): Locale => {
  if (typeof window === "undefined") return SERVER_LOCALE;
  return readSaved() ?? localeForLanguages(window.navigator.languages ?? [window.navigator.language]);
};
const apply = (locale: Locale) => {
  if (typeof document !== "undefined") document.documentElement.lang = locale;
  return locale;
};

export const localeStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get: (): Locale => (state ??= apply(initial())),
  choose(locale: Locale) {
    try { window.localStorage.setItem(STORAGE_KEY, locale); } catch { /* 覚えられなくても今回は効く */ }
    state = apply(locale);
    listeners.forEach((listener) => listener());
  },
};

export function useLocale(): Locale {
  return useSyncExternalStore(localeStore.subscribe, localeStore.get, () => SERVER_LOCALE);
}

/** 日本語と英語の2つの字から、今の言葉の方を返す。字は使う所に並べて書く（訳し漏れが見えるように）。 */
export type Tr = (ja: string, en: string) => string;
export const trFor = (locale: Locale): Tr => (ja, en) => (locale === "en" ? en : ja);
export function useTr(): Tr {
  return trFor(useLocale());
}
