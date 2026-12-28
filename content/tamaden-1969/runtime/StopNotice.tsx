"use client";

// 停留場に着いて止まったときの知らせ（stopArrival.ts）。停止目標の計器と同じ所に、入れ替わりで出す。
// 事実だけを言い、点や星は付けない。終点では、ひとりでに折り返す前に、そうなる事を先に言う。
import { useLocale, useTr } from "./locale.ts";
import { destinationFor, oppositeDirection, type RunDirection } from "./runDirection.ts";
import { stopOffsetOf, type StopNotice as Notice } from "./stopArrival.ts";
import { STOPS } from "./tamadenRoute.ts";

export function StopNotice({ notice, direction, doorsOpen, trackBusy }: {
  notice: Notice;
  direction: RunDirection;
  doorsOpen: boolean;
  /** 出発線に電車が居て、折り返せずに待っている。 */
  trackBusy: boolean;
}) {
  const tr = useTr();
  const english = useLocale() === "en";
  const name = <b>{STOPS.find((stop) => stop.id === notice.stopId)?.name}</b>;
  if (notice.terminus) {
    const next = destinationFor(oppositeDirection(direction));
    // 玉川線は三軒茶屋の先へ続いていた。路線の終点は渋谷だけで、三軒茶屋は本作の運転区間の端。
    const lineEnd = notice.stopId === STOPS[0].id;
    return (
      <div className="stop-notice" role="status">
        <p>{lineEnd ? (english ? <>Terminus {name}</> : <>終点 {name}</>) : (english ? <>Stopped at {name}</> : <>{name} 停車</>)}</p>
        <p>{tr("お疲れさまでした", "Thank you for driving")}</p>
        {!lineEnd && <small>{tr("本作の運転区間は、現在ここまでです", "This simulator currently ends here")}</small>}
        <small>
          {doorsOpen ? tr("扉を閉めると折り返します", `Close the doors to turn back for ${next}`)
            : trackBusy ? tr("線路が空くのを待っています", "Waiting for the track to clear")
              : tr(`折り返し ${next}ゆき`, `Turning back for ${next}`)}
        </small>
      </div>
    );
  }
  const { side, metres } = stopOffsetOf(notice.pastM);
  return (
    <div className="stop-notice" role="status">
      <p>{english ? <>Stopped at {name}</> : <>{name} 停車</>}</p>
      <small>
        {side === "on" ? tr("停止位置 よし", "On the mark")
          : side === "short" ? tr(`停止位置 ${metres}m 手前`, `${metres}m short of the mark`)
            : tr(`停止位置 ${metres}m 過ぎ`, `${metres}m past the mark`)}
      </small>
    </div>
  );
}
