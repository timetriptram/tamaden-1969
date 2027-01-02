// ページごと開き直す（リセット・画質の変更・描けなくなったとき）。
//
// location.reload() は使わない。Safari は、読み直しのあいだに読む物にディスクのキャッシュを使わず、メモリに控えが
// 無ければ回線から取り直す（WebKit の NetworkCache.cpp の makeRetrieveDecision）。Mac の WebKit でメモリの控えを
// 捨ててから開き直すと、読み直しはプログラムのほぼ全部と始めのデータ 約 1.4 MB を取り直し、同じ URL への移動は
// 0 だった（2027-01-02）。メモリの控えは、端末の空きが減ると捨てられる。
//
// 開き直す前に GPU の物を自分で手放すことはしない。Mac の WebKit では、手放しても止まる時間は変わらず、どちらも
// 約3秒で同じ量に落ち着いた。5回続けて開き直しても溜まらない（同じ日）。

/** 同じページへ移動する。URL に # が付いていると頁の中の移動になるので、落とす。 */
export function openAgain(location: Pick<Location, "pathname" | "search" | "replace">): void {
  location.replace(location.pathname + location.search);
}

/**
 * 組めなかった（「表示できませんでした」）ときだけは、読み直す。手元のファイルが壊れているのが原因なら、移動では同じ物を
 * また使って、何度押しても直らない。取り直すのは約 1.4 MB で済む。
 */
export const loadAfresh = (location: Pick<Location, "reload">): void => location.reload();

/** 「再起動中」の字が画面に出るのを待つ上限 [ms]（assumed）。コマが来なくても開き直しは始める。 */
const PAINT_WAIT_MS = 300;

/** いま頼んだ字が画面に出てから続ける。2つ目のコマが来たときには、1つ目は描き終わっている。 */
export function afterPaint(go: () => void): void {
  let gone = false;
  const once = () => { if (!gone) { gone = true; go(); } };
  window.setTimeout(once, PAINT_WAIT_MS);
  window.requestAnimationFrame(() => window.requestAnimationFrame(once));
}

/** これだけたってもまだ前のページに居るなら、開き直しをやめて元の画面へ戻す [ms]（assumed。回線が返事をしないとき）。 */
export const RESTART_GIVE_UP_MS = 15_000;
