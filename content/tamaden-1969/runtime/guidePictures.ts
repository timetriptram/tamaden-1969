// ガイドの札に添える絵。札が出てから取りに行くと、街のデータの読み込みと重なって遅れ、絵だけが抜けて見えることがあった（2026-12-28 作者
// 「絵だけが抜けた」）。ガイドを始めたときに先に取り、手元に持ってから見せる。取れなければ、間を置いて取り直す。
import { useSyncExternalStore } from "react";
import { dataUrl } from "./dataUrl.ts";

export const GUIDE_PICTURES = {
  tramSide: "/tamaden-1969/how-to/tram-side.webp",
  doorStep: "/tamaden-1969/how-to/door-step.webp",
} as const;
export type GuidePictureId = keyof typeof GUIDE_PICTURES;

/** 取り直すまでの間 [ms]。失敗するたびに倍にし、上限で続ける。 */
const RETRY_MS = { first: 500, most: 8000 } as const;

export function createGuidePictures(load: (url: string) => Promise<string>, wait: (ms: number) => Promise<void>) {
  const held = new Map<GuidePictureId, string>();
  const asked = new Set<GuidePictureId>();
  const listeners = new Set<() => void>();
  const fetchOne = async (id: GuidePictureId) => {
    for (let ms: number = RETRY_MS.first; ; ms = Math.min(RETRY_MS.most, ms * 2)) {
      try {
        held.set(id, await load(dataUrl(GUIDE_PICTURES[id])));
        for (const listener of listeners) listener();
        return;
      } catch { await wait(ms); }
    }
  };
  return {
    /** まだの絵を取りに行く。何度呼んでもよい。 */
    prepare(ids: readonly GuidePictureId[] = Object.keys(GUIDE_PICTURES) as GuidePictureId[]) {
      for (const id of ids) if (!asked.has(id)) { asked.add(id); void fetchOne(id); }
    },
    /** 手元にある絵の URL。まだなら null。 */
    get: (id: GuidePictureId) => held.get(id) ?? null,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

const pictures = createGuidePictures(async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return URL.createObjectURL(await response.blob());
}, (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));

export const prepareGuidePictures = () => pictures.prepare();
export const useGuidePicture = (id: GuidePictureId) => useSyncExternalStore(pictures.subscribe, () => pictures.get(id), () => null);
