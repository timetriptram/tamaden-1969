"use client";

// 練習を終えた人が初めて 40 km/h を超えたとき、1回だけ速さの目安を言う（2026-12-26 作者「速度の目安（40km、ゆれすぎない）」）。
// 練習の区間ではほとんど 40 を超えず、超えるのは上通から先と大橋への下り坂。練習を選ばなかった人には出さない。
// 走りながら読むので、触っても消さず、短い時間で消す。
import { useEffect, useState } from "react";
import { useTr } from "./locale.ts";

/**
 * 路面を走る速さの目安 [km/h]。今の軌道運転規則 第53条の最高速度と同じ数だが、当時の条文と実際の運転は確かめられていないので、
 * 決まりとしては言わない（2026-12-27 作者「路面電車の目安は40kmくらいにしておく？当時はけっこういろいろあったので」）。
 */
export const GUIDE_SPEED_KMH = 40;
const SHOW_MS = 6000;

/** 今、目安を出すか。`enabled` は、練習を終えて、ほかの札も出ていないか。 */
export function useSpeedTip(speedKmh: number, enabled: boolean): boolean {
  const [state, setState] = useState<"waiting" | "shown" | "over">("waiting");
  const due = enabled && state === "waiting" && Math.abs(speedKmh) > GUIDE_SPEED_KMH;
  useEffect(() => { if (due) setState("shown"); }, [due]);
  useEffect(() => {
    if (state !== "shown") return;
    const timer = window.setTimeout(() => setState("over"), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [state]);
  return state === "shown";
}

export function SpeedTip() {
  const tr = useTr();
  return (
    <div className="start-guide">
      <div className="start-card practice-card">
        <p role="status">
          <b>{tr(`路面電車の目安は ${GUIDE_SPEED_KMH}km/h くらい`, `About ${GUIDE_SPEED_KMH} km/h suits a tram`)}</b>
          <small>{tr("超えると揺れが大きくなる", "Faster than that, it sways more")}</small>
          <small>{tr("マスコンを戻し 下り坂はブレーキで", "Ease off the throttle. Brake downhill")}</small>
        </p>
      </div>
    </div>
  );
}
