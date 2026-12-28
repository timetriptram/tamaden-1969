import { useCallback, useSyncExternalStore } from "react";

// ブラウザの枠（アドレスバー・タブバー）を消す。iPad の Safari と PC で使える。
// iPhone の Safari は <video> しか全画面にできず、ホーム画面から開いたとき
// （display-mode: standalone）はもう枠が無いので、どちらも supported=false。
// 全画面の中身は同じ画面で、モードではない。

type WebkitDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

function currentElement(): Element | null {
  const doc = document as WebkitDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

// 上端から下へ引いたり Esc で抜けたときも、メニューの文字を合わせる。
function subscribe(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange);
  return () => {
    document.removeEventListener("fullscreenchange", onChange);
    document.removeEventListener("webkitfullscreenchange", onChange);
  };
}

function isSupported(): boolean {
  const doc = document as WebkitDocument;
  const standalone = window.matchMedia("(display-mode: standalone)").matches
    || window.matchMedia("(display-mode: fullscreen)").matches;
  return !standalone && Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
}

const isActive = () => currentElement() !== null;
const onServer = () => false;

// 断られても（操作の外から呼んだ、など）画面はそのまま。
function ignoreRejection(result: Promise<void> | void | undefined): void {
  if (result instanceof Promise) result.catch(() => {});
}

export function useFullscreen(): { supported: boolean; active: boolean; toggle: () => void } {
  const supported = useSyncExternalStore(subscribe, isSupported, onServer);
  const active = useSyncExternalStore(subscribe, isActive, onServer);

  const toggle = useCallback(() => {
    if (currentElement()) {
      const doc = document as WebkitDocument;
      ignoreRejection(doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.());
      return;
    }
    const el = document.documentElement as WebkitElement;
    ignoreRejection(el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen?.());
  }, []);

  return { supported, active, toggle };
}
