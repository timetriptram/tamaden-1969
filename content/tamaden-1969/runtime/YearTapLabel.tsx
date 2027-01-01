"use client";

// 景色をタップして年代を替えたとき、替わった年を指のそばに少しのあいだ出す（2027-01-02 作者「タップ時に年代出すなどしてもよい」）。
// 隅のボタンを見に行かなくても、どちらの年になったかが分かるように。年だけを大きく出す（同じ日作者。枠の写しは、切り替えのつまみに見えて分かりにくい）。
import { useLayoutEffect, useRef, useState } from "react";
import { shownBoxes, type YearTapMark } from "./useYearTap.ts";
import { placeLabel } from "./yearTap.ts";

export function YearTapLabel({ mark, year }: { mark: YearTapMark; year: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = ref.current!;
    setPlace(placeLabel(mark.x, mark.y, w, h, { width: window.innerWidth, height: window.innerHeight }, shownBoxes()));
  }, [mark]);
  return (
    <div ref={ref} className="year-tap" style={place ?? { visibility: "hidden" }} aria-hidden="true">
      {year}
    </div>
  );
}
