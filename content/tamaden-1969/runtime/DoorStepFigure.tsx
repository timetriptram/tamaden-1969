"use client";

// 扉とステップの動く絵。作成録「動く部品」の図の、上の半分（2026-12-27 作者「ステップとか…使っても良い」）。
// 「乗り方」の窓と、ガイドの扉の札（同日作者「扉開けの際はステップの絵も乗せて」）が使う。
import { dataUrl } from "./dataUrl.ts";
import { GUIDE_PICTURES, useGuidePicture } from "./guidePictures.ts";

export function DoorStepPicture() {
  // ガイドでは先に取ってある。「乗り方」の窓だけを開いた人には、その場で取る。
  const held = useGuidePicture("doorStep");
  return (
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcSet={dataUrl("/tamaden-1969/how-to/door-step-still.webp")} />
      <img src={held ?? dataUrl(GUIDE_PICTURES.doorStep)} width={400} height={118} loading={held ? "eager" : "lazy"} alt="" />
    </picture>
  );
}
