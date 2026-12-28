// 走行位置に応じてタイルや構造物を出し入れする共通部品。
//
// 1969年の街路・建物、現代の街路・LOD3路面・建物・LOD2・高架は、それぞれ
// 「欲しいもの・取りに行っているもの・載っているもの」を自前の Map/Set で持ち、
// 届いたときの判定も層ごとに少しずつ違っていた（2026-10-28 時点で6系統）。
// 違いのうち意図したものは描き方——全タイルをまとめて組み直すか、1枚ずつ
// 足し引きするか——だけで、残りは片方でだけ直った不具合だった。
//
//   - 窓が動いたあとに届いたタイルを、窓の外なのに載せていた（現代の街路・
//     建物・高架）。次の刻みまで消えない。
//   - 読めなかった（404 など）ものを、1本終わるたびに即座に取りに行き直して
//     いた（LOD2・高架）。同じURLへの要求が止まらない。
//   - 通信が切れて読めなかったものを「無い」と受け取り、電車が次の刻みへ進む
//     まで取りに行き直さなかった（2026-12-01、iPad のモバイル回線で街が消えた
//     まま戻らなかった）。今は届かないもの（`load` が投げたもの）は、止まって
//     いても間をあけて取りに行き直す。
//   - 載せる前に次を投げて、同じ棟を2枚重ねていた（LOD2、2026-10-28に個別に修正）。
//   - スリープの直前に出して返らないまま止まった1枚を、起きても「取りに行っている
//     途中」として持ち続け、先の街が読まれなかった（2026-12-03、iPad）。今は見える
//     ように戻ったとき、隠れる前に始めて終わっていないものを見切って取りに行き直し、
//     間をあけて待っていたものも今すぐ投げる（pageResume.ts）。
//
// ここではその判断を1か所に集め、three.js にも場面にも触れない。描き方は
// 呼ぶ側が `attach`/`detach`（1枚ずつ）か `settled`（揃ってからまとめて）で決める。

import { registerStartupStreamer } from "./loadingProgress.ts";
import { pageHiddenEpoch, registerPageResume, type PageResumeReason } from "./pageResume.ts";

export interface TileStreamerOptions<K, T, R> {
  /** この走行位置で欲しいもの。先に並んだものから取りに行く。 */
  wanted(routeDistanceM: number): readonly K[];
  /**
   * 1つ読む。無いと分かれば null（次の `update` まで取りに行かない）。
   * 今は届かない（接続の切れ・5xx など）なら投げる。間をあけて取りに行き直す。
   */
  load(key: K): Promise<T | null>;
  /**
   * このレイヤがまだ場面の持ち主か（edition の実体番号が変わっていないか）。
   * false のあいだは何も載せず、何も取りに行かない。
   */
  isCurrent(): boolean;
  /** 届くまで、ほかの層の代わりの形が立っているか（loadingProgress.ts の townArriving）。 */
  standIn?: boolean;
  /** 同時に取りに行く数。省略すると上限なし。 */
  maxInFlight?: number;
  /** 届いて、まだ欲しいものを場面へ置く。戻り値が「載っているもの」になる。 */
  attach?(key: K, tile: T): R;
  /** 窓から外れたものを片付ける。 */
  detach?(key: K, resident: R): void;
  /**
   * 欲しいものがすべて届くか読めないと分かり、かつ載っているものが前回から
   * 変わったときに1回だけ呼ぶ。まとめて組み直す層はここで組む。
   */
  settled?(residents: ReadonlyMap<K, R>): void;
  /**
   * 取りに行っている途中のものは無いが、載っているものは前の `settled` から変わっていない。
   * `settled` で始めた組み直しを途中でやめた層が、やり直すのに使う（slicedJob.ts の `resume`）。
   */
  idle?(): void;
}

export interface TileStreamer<K, R> {
  /** 走行位置を伝える。窓の外を外し、足りないものを取りに行く。 */
  update(routeDistanceM: number): void;
  readonly residents: ReadonlyMap<K, R>;
  /** いま欲しいもののうち、取りに行っている途中か、取りに行き直す待ちのものがあるか。 */
  settling(): boolean;
  /** デバッグ用の数。`retrying` は今は届かず、取りに行き直す待ちのもの。 */
  stats(): { resident: number; pending: number; failed: number; wanted: number; retrying: number };
}

/**
 * 今は届かなかったものを取りに行き直すまでの間。1・2・4・8 秒、そのあとは 15 秒
 * おき。同じ時に切れたタイルが同じ時に取りに行き直さないよう、±25% ずらす。
 * 上限を短めにしているのは、回線が戻ってから街が戻るまでを長く待たせないため。
 * 1枚 15 KB ほどなので、15 秒おきでも回線の重荷にはならない。
 */
export function retryDelayMs(attempt: number, random = Math.random): number {
  const base = Math.min(15_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  return base * (0.75 + 0.5 * random());
}

export function createTileStreamer<K, T, R = T>(options: TileStreamerOptions<K, T, R>): TileStreamer<K, R> {
  const { wanted: wantedFor, load, isCurrent, attach, detach, settled, idle } = options;
  const maxInFlight = options.maxInFlight ?? Infinity;
  const residents = new Map<K, R>();
  /**
   * 取りに行っている途中のもの。値はその1回の印で、始めたときの隠れた回数を持つ。
   * 見切って取りに行き直したあとに前の1回が返ってきたら、印が違うので分かる。
   */
  const pending = new Map<K, { epoch: number }>();
  /**
   * 無いと分かったもの（`load` が null）。次に `update` が呼ばれるまでは取りに
   * 行かない。刻みが変われば（通り過ぎて戻ってくれば）もう一度試す。
   */
  const failed = new Set<K>();
  /**
   * 今は届かなかったもの（`load` が投げた）。間をあけて取りに行き直す。値は
   * 続けて届かなかった回数と、取りに行き直す時の timer。`update` でも消さない
   * ——刻みが変わるたびに即座に投げ直すと、切れている間は刻みごとに全部が
   * 一斉に飛ぶ。窓から外れたものだけ忘れる。
   */
  const retrying = new Map<K, { attempts: number; timer: ReturnType<typeof setTimeout> | null }>();
  let wantedOrder: readonly K[] = [];
  let wantedSet = new Set<K>();
  let version = 0;
  let settledVersion = -1;

  const inFlight = () => wantedOrder.some((key) => pending.has(key));
  const settling = () => wantedOrder.some((key) => pending.has(key) || retrying.has(key));

  const settleIfReady = () => {
    if (inFlight()) return;
    if (settledVersion === version) { idle?.(); return; }
    settledVersion = version;
    settled?.(residents);
  };

  const scheduleRetry = (key: K, error: unknown) => {
    const attempts = (retrying.get(key)?.attempts ?? 0) + 1;
    const delayMs = retryDelayMs(attempts);
    if (attempts === 1) {
      // 画面には出さない（tileFetch.ts の頭）。続けて届かないあいだは、最初の1回だけ。
      console.warn(`[tiles] 今は届かない。${(delayMs / 1000).toFixed(1)} 秒あけて取りに行き直す：${error instanceof Error ? error.message : String(error)}`);
    }
    const timer = setTimeout(() => {
      const entry = retrying.get(key);
      if (entry) entry.timer = null;
      pump();
    }, delayMs);
    retrying.set(key, { attempts, timer });
  };

  const forgetRetry = (key: K) => {
    const entry = retrying.get(key);
    if (!entry) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    retrying.delete(key);
  };

  const pump = () => {
    if (!isCurrent()) return;
    for (const key of wantedOrder) {
      if (pending.size >= maxInFlight) break;
      if (residents.has(key) || pending.has(key) || failed.has(key)) continue;
      const retry = retrying.get(key);
      if (retry && retry.timer !== null) continue;
      const attempt = { epoch: pageHiddenEpoch() };
      pending.set(key, attempt);
      void load(key).then((tile) => {
        if (pending.get(key) !== attempt) {
          // 見切ったあとに届いた。まだ欲しくて載っていなければ、そのまま使う。
          if (!isCurrent() || tile === null || !wantedSet.has(key) || residents.has(key)) return;
          forgetRetry(key);
          residents.set(key, attach ? attach(key, tile) : (tile as unknown as R));
          version += 1;
          pump();
          settleIfReady();
          return;
        }
        pending.delete(key);
        if (!isCurrent()) return;
        const missed = retrying.get(key)?.attempts ?? 0;
        if (missed > 0) {
          forgetRetry(key);
          console.info(`[tiles] ${missed} 回届かなかったあと、届いた`);
        }
        if (tile === null) {
          failed.add(key);
        } else if (wantedSet.has(key) && !residents.has(key)) {
          // 置いてから次を投げる。逆だと、この1つはまだ residents にも pending
          // にも無いので、同じものをもう一度取りに行く。
          residents.set(key, attach ? attach(key, tile) : (tile as unknown as R));
          version += 1;
        }
        pump();
        settleIfReady();
      }, (error: unknown) => {
        // 見切ったあとの失敗は、取りに行き直した方に任せる。
        if (pending.get(key) !== attempt) return;
        pending.delete(key);
        if (!isCurrent()) return;
        if (wantedSet.has(key)) scheduleRetry(key, error);
        else forgetRetry(key);
        pump();
        settleIfReady();
      });
    }
  };

  const update = (routeDistanceM: number) => {
    if (!isCurrent()) return;
    wantedOrder = wantedFor(routeDistanceM);
    wantedSet = new Set(wantedOrder);
    failed.clear();
    for (const key of [...retrying.keys()]) {
      if (!wantedSet.has(key)) forgetRetry(key);
    }
    for (const [key, resident] of [...residents]) {
      if (wantedSet.has(key)) continue;
      residents.delete(key);
      detach?.(key, resident);
      version += 1;
    }
    pump();
    settleIfReady();
  };

  /**
   * 見えるように戻った：隠れる前に始めて終わっていないものは、もう返らないとみなして
   * 取りに行き直す。回線が戻った：間をあけて待っていたものを今すぐ投げる。見えるように
   * 戻ったときも同じ（スリープのあいだに間が延びきっている）。
   */
  const resumed = (reason: PageResumeReason) => {
    // 眠っている版でも、返らないものは忘れておく。残すと、起きたあとも同時に取りに行ける数を塞ぎ続ける。
    if (reason === "visible") {
      const epoch = pageHiddenEpoch();
      for (const [key, attempt] of [...pending]) {
        if (attempt.epoch < epoch) pending.delete(key);
      }
    }
    for (const entry of retrying.values()) {
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (!isCurrent()) return;
    pump();
    settleIfReady();
  };

  const streamer = {
    update,
    residents,
    settling,
    stats: () => ({
      resident: residents.size,
      pending: pending.size,
      failed: failed.size,
      wanted: wantedOrder.length,
      retrying: wantedOrder.filter((key) => retrying.has(key)).length,
    }),
  };
  // 起動の待ち画面が、起点の街のタイルが揃ったかを見る（loadingProgress.ts）。向こうは弱く
  // しか持たないので、この streamer が probe を持っておく。
  const probe = { isCurrent, standIn: options.standIn, settling: streamer.settling, stats: streamer.stats };
  registerStartupStreamer(probe);
  // 復帰の知らせも弱くしか持たれないので、同じく streamer が持つ。
  const pageResume = { resumed };
  registerPageResume(pageResume);
  return Object.assign(streamer, { startupProbe: probe, pageResume });
}

/**
 * 距離程で切ったタイルの窓。中心のタイルから外へ向かって並べる——近いものを
 * 先に取りに行く。範囲外の番号は入れない。
 */
export function routeTileWindow(routeDistanceM: number, tileLengthM: number, tileCount: number, halfWidth: number): number[] {
  if (tileCount <= 0) return [];
  const centre = Math.min(tileCount - 1, Math.max(0, Math.floor(routeDistanceM / tileLengthM)));
  const ids = [centre];
  for (let step = 1; step <= halfWidth; step += 1) {
    if (centre - step >= 0) ids.push(centre - step);
    if (centre + step < tileCount) ids.push(centre + step);
  }
  return ids;
}

/**
 * 軌道上の区間 `routeRangeM` を持つもののうち、走行位置から `reachM` 以内に
 * 掛かるもの。近い順。
 */
export function routeRangeProximity<S extends { routeRangeM: readonly [number, number] }>(
  items: readonly S[],
  routeDistanceM: number,
  reachM: number,
): S[] {
  const distance = (item: S) => {
    const [fromM, toM] = item.routeRangeM;
    if (routeDistanceM >= fromM && routeDistanceM <= toM) return 0;
    return Math.min(Math.abs(fromM - routeDistanceM), Math.abs(toM - routeDistanceM));
  };
  return items
    .filter((item) => routeDistanceM >= item.routeRangeM[0] - reachM && routeDistanceM <= item.routeRangeM[1] + reachM)
    .sort((a, b) => distance(a) - distance(b));
}
