// 版の切り替えの状態と操作。どの版がいま場面にあるか、その版が吊った物と走行位置を見る
// 更新関数、描かずに取っておく（眠らせる）版を持つ。
//
// 版は一度に入れ替える。前は 1.1 秒の波で街を入れ替えていた（街が生える波）が、
// 2026-12-01 にやめた。
//
// 場面の構築・霧の色・revealGate・層の組み立ては createScene.ts の changeEdition に残す。順序の
// 約束（前の切り替えを出しきってから begin、revealGate を開いてから wake）は
// changeEdition の上から下へ読めるようにしておく。ここは three.js の物だけを扱い、DOM には触らない。
import * as THREE from "three";

/** 走行位置（距離程、m）を受け取る層の更新関数。 */
export type AlongUpdate = (along_m: number) => void;

type SleepingEdition = {
  objects: THREE.Object3D[];
  /** 両方の版で共有する物のうち、この版が隠していたもの。 */
  hiddenShared: THREE.Object3D[];
  /** 走行位置を見る層。objectsと一緒に眠らせないと、戻った世界が動かない。 */
  updaters: AlongUpdate[];
  /** その版の実体番号。戻すときはこれごと戻す。 */
  instanceId: number;
};

export type EditionChangeOptions = {
  /** 版の物を吊る親。両方の版で共有する物（仮置きのリボンなど）もここに居る。 */
  worldRoot: THREE.Object3D;
  /** 捨てる版の物を片付ける。 */
  dispose: (root: THREE.Object3D) => void;
  /**
   * 描かずに取っておく版の数の上限。
   *
   * 2026-09-05 の計測で、1969年版を組み直すと 761.8 ms かかった。切り替えのたびに変わる物は
   * 無いので、眠らせておけば2回目からの切り替えは何も払わない。眠らせた版は場面に居ない
   * （ADR-0001 の singleResidentWorldEdition は worldRoot の中の話）が、メモリは食う。
   * 上限を超えたら、いちばん前に眠らせた版から本当に片付ける。
   */
  maxSleeping?: number;
};

export type EditionChange = ReturnType<typeof createEditionChange>;

export function createEditionChange({ worldRoot, dispose, maxSleeping = 1 }: EditionChangeOptions) {
  // 古い読み込みを見分ける番号（`worldSwapLifecycle` が宣言している stale-load guard）。前の版が
  // 始めた読み込みは切り替えの後に届くことがあり、これが無いと新しい世界にその物が吊られる。
  //
  // これは**時刻ではなく版の実体の番号**である。眠らせた版を戻すときは、その実体の番号ごと
  // 戻す——そうしないと、戻ってきた世界の層が自分を「古い世代」だと思って以後なにもしなく
  // なる。新しい実体には instanceSeq から採番するので、番号が再利用されることはない。
  let instanceSeq = 0;
  let instanceId = 0;
  let activeId: string | null = null;
  let objects: THREE.Object3D[] = [];
  /**
   * 走行位置に応じて中身を出し入れする層の更新関数。版を差し替えたら外す——
   * 前の版のタイルを新しい世界へ足しにいってしまう。
   */
  let updaters: AlongUpdate[] = [];
  /**
   * 最後に伝えた走行位置。
   *
   * 層はパッケージを読み終えてから更新関数を登録するので、登録は描画ループの呼び出し
   * より**後**に起きる。距離程の刻みが変わるたびにしか呼ばないため、登録が遅れた層は次に
   * 刻みが変わるまで一度も呼ばれない。ワープや年代切替のあとは刻みが変わらないので、それは
   * 「二度と呼ばれない」を意味する。登録時にこの値を渡して、その場で合わせる。
   */
  let lastAlong_m = 0;
  const sleeping = new Map<string, SleepingEdition>();
  /**
   * 両方の版で共有する物のうち、いまの版が隠しているもの。
   *
   * 回廊fabricは、測った地面が届くと経路に沿った仮置きのリボンを隠す。リボンはどちらの版の
   * 物でもないので、眠らせる版は何を隠していたかを覚えておく。覚えていないと、戻したときに
   * リボンがその版の舗装を突き抜けて戻ってくる。
   */
  const sharedHiddenByEdition = () => {
    const owned = new Set<THREE.Object3D>();
    for (const object of objects) object.traverse((child) => owned.add(child));
    const hidden: THREE.Object3D[] = [];
    worldRoot.traverse((object) => {
      if (!object.visible && !owned.has(object)) hidden.push(object);
    });
    return hidden;
  };

  /**
   * いまの版を場面から外して眠らせる。眠らせる数が上限を超えたら、いちばん前に眠らせた版から片付ける。
   * これから起こす版（`nextId`）は片付けない。
   */
  const putToSleep = (id: string, nextId: string) => {
    const hiddenShared = sharedHiddenByEdition();
    for (const object of objects) worldRoot.remove(object);
    sleeping.set(id, { objects, hiddenShared, updaters, instanceId });
    for (const [sleepingId, parked] of sleeping) {
      if (sleeping.size <= maxSleeping) break;
      if (sleepingId === id || sleepingId === nextId) continue;
      parked.objects.forEach(dispose);
      sleeping.delete(sleepingId);
    }
  };

  return {
    /** いまの版の実体番号。非同期の読み込みは、始めたときの番号を控えて attach に渡す。 */
    instanceId: () => instanceId,
    activeId: () => activeId,
    /** いまの版が吊った物（revealGate が少しずつ出す相手）。 */
    objects: (): readonly THREE.Object3D[] => objects,
    lastAlong_m: () => lastAlong_m,
    isSleeping: (id: string) => sleeping.has(id),

    /** 層の物を吊る。読み込みのあいだに版が替わっていたら捨てて false を返す。 */
    attach(forInstanceId: number, object: THREE.Object3D) {
      if (forInstanceId !== instanceId) {
        // 読み込みが終わる前に版を替えられたもの。この層は捨てるが、その版を**欠けたまま
        // 眠らせない**。眠らせると、戻したときにこの層だけが永久に無い（2026-10-04、
        // `?scenario=tamaden-2025` で開くと最初に1969年版が組み立て始められて
        // すぐ2025年版へ替わり、届いた回廊fabricが捨てられていた。あとで1969へ戻すと建物が
        // 1棟も無かった）。
        //
        // 眠っている版へ後から足すことはしない。層は届いたときに共有する物（仮置きの
        // リボンなど）を隠すので、別の版の表示中に足すと、その隠し方が戻した版に残らない。
        // 戻すときに一から組み立て直すほうが確実である。
        for (const [id, parked] of sleeping) {
          if (parked.instanceId !== forInstanceId) continue;
          parked.objects.forEach(dispose);
          sleeping.delete(id);
        }
        dispose(object);
        return false;
      }
      worldRoot.add(object);
      objects.push(object);
      return true;
    },

    /**
     * 走行位置を見る層はこれで登録する。登録したその場で、いまの位置へ合わせる。
     *
     * `forInstanceId` は、読み込みを始めたときの版。届く前に年代が替わっていたら、眠っているその版の方へ登録し、
     * 起きたときに合わせる。前は場面にある版へ登録していたので、1969年版の建物の索引が2025年版のあいだに届くと、
     * 1969年版へ戻っても建物が1棟も出なかった（2026-12-27）。捨てた版の分は登録しない。
     */
    followAlong(forInstanceId: number, update: AlongUpdate) {
      if (forInstanceId !== instanceId) {
        for (const parked of sleeping.values()) if (parked.instanceId === forInstanceId) parked.updaters.push(update);
        return;
      }
      updaters.push(update);
      update(lastAlong_m);
    },

    /** 走行位置を層へ伝える。 */
    updateAlong(along_m: number) {
      lastAlong_m = along_m;
      for (const update of updaters) update(along_m);
    },

    /**
     * 次の版へ替える。前の版は場面から外して眠らせる。
     * 何も吊っていない版は眠らせずに捨てる。
     */
    begin(nextId: string) {
      if (activeId && objects.length) putToSleep(activeId, nextId);
      else for (const object of objects) { worldRoot.remove(object); dispose(object); }
      instanceSeq += 1;
      instanceId = instanceSeq;
      objects = [];
      updaters = [];
      activeId = nextId;
      // 前の版が隠していた共有の物を戻す。
      worldRoot.traverse((object) => { object.visible = true; });
    },

    /**
     * begin した版が眠っていたら、そのまま起こして true を返す（組み立ては要らない）。
     * 眠っていなければ false で、呼ぶ側が層を組み立てる。
     */
    wake(id: string) {
      const parked = sleeping.get(id);
      if (!parked) return false;
      sleeping.delete(id);
      // 実体番号ごと戻す。戻さないと、この版の層は自分を古い世代だと判定して以後なにも
      // しない——タイルが眠ったまま二度と入れ替わらなくなる。
      instanceId = parked.instanceId;
      objects = parked.objects;
      // 版自身の枝の `visible` は眠らせたときのまま（回廊fabricが引っ込めた代役も隠れたまま）。
      for (const object of objects) worldRoot.add(object);
      for (const object of parked.hiddenShared) object.visible = false;
      // 走行位置を見る層も一緒に戻し、いまの位置へ合わせ直す。眠っているあいだに電車は
      // 動いているので、起こした時点のタイルは古い。
      updaters = parked.updaters;
      for (const update of updaters) update(lastAlong_m);
      return true;
    },
  };
}
