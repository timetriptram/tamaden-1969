"use client";

// 5本の車軸がレールの継目を順に踏む「タタン・タン・タタン」の絵（2026-12-27 作者「たたんたんの絵とか…使っても良い」）。
// 作成録「1軸の台車と揺れ」の図を、練習の札に入る大きさに作り直した物。間のあき方は車軸の並び（railJoints.ts）のとおりで、
// 40 km/h の2.5分の1の速さで見せる。動きは app/globals.css の .joint-beat。
import { useGuidePicture } from "./guidePictures.ts";
import { useTr } from "./locale.ts";

export function JointBeat() {
  const tr = useTr();
  const picture = useGuidePicture("tramSide");
  const beats = tr("タ,タン,タン,タ,タン", "ta,tan,tan,ta,tan").split(",");
  return (
    <span className="joint-beat" aria-hidden="true">
      <span className="joint-beat-track"><img src={picture ?? undefined} width={484} height={111} alt="" /></span>
      <span className="joint-beat-dots">{beats.map((beat, i) => <i key={i}>{beat}</i>)}</span>
    </span>
  );
}
