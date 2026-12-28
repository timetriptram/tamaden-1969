/**
 * WebGPU を使えない端末で WebGPURenderer の WebGL2 経路を使うときの、シェーダのリンクを待たない描き方。
 *
 * WebGL2 経路は、初めて描く材質の組み合わせごとにプログラムを同期でリンクする。GPU のシェーダ
 * キャッシュが空の初回は、Mac でも1本130〜250 ms、起動で一度に13〜24秒止まり、2025年版で高架橋
 * とランドマークが初めて見える20 m付近では約1.9秒止まった（2026-10-31、作業ノート
 * `history/2026-10-31_WEBGL2_FALLBACK_MEASURE.md`）。
 *
 * three は `compileAsync` のときだけ `KHR_parallel_shader_compile` でリンクを待たずに進め、出来上がる
 * までその物を描かない（`Pipelines.isReady`）。その道をふだんの描画にも使う。物は出来上がった次の
 * frame から現れる。
 *
 * 起動の最初は同期のまま：空・環境マップ・霧が引く空の写しは一度しか描かないので、そこで飛ばすと
 * 欠けたまま残る（暗い街・霧の無い画になった）。それらを描き終えたら `arm()` を呼ぶ。
 *
 * three の内部（`WebGLBackend.createRenderPipeline(renderObject, promises)`）に頼るので、three を
 * 上げたら、この形のまま動くかを確かめる。
 */
type GLBackendLike = {
  isWebGLBackend?: boolean;
  parallel?: unknown;
  createRenderPipeline: (renderObject: unknown, promises: Promise<void>[] | null) => void;
};

export type AsyncLink = {
  /** これ以降に初めて描く物は、リンクを待たずに進める。 */
  arm(): void;
  /**
   * リンク待ちが無くなり、続けて `quietMs` 何も来なかったら解ける。腕を入れていなければすぐ解ける。
   * `maxWaitMs` を過ぎたら待ちが残っていても解ける：three はリンクの終わりを rAF で見に行くので、
   * 背景のタブでは終わらない。ready を rAF に頼らない（scenario-runtime.test.mjs）。
   */
  settled(quietMs?: number, maxWaitMs?: number): Promise<void>;
  /** リンク待ちの数（計測・点検用）。 */
  pending(): number;
};

const NONE: AsyncLink = { arm() {}, settled: () => Promise.resolve(), pending: () => 0 };

export function installAsyncLink(renderer: { backend: unknown }): AsyncLink {
  const backend = renderer.backend as GLBackendLike;
  if (!backend.isWebGLBackend || !backend.parallel) return NONE;
  const createRenderPipeline = backend.createRenderPipeline.bind(backend);
  let armed = false;
  let pending = 0;
  let lastChange = 0;
  backend.createRenderPipeline = (renderObject, promises) => {
    // compileAsync から来たもの（promises がある）と、腕を入れる前は three のまま。
    if (!armed || promises) return createRenderPipeline(renderObject, promises);
    const own: Promise<void>[] = [];
    createRenderPipeline(renderObject, own);
    pending += 1;
    lastChange = performance.now();
    void Promise.all(own).then(() => {
      pending -= 1;
      lastChange = performance.now();
    });
  };
  return {
    arm() {
      armed = true;
    },
    settled(quietMs = 500, maxWaitMs = 20_000) {
      if (!armed) return Promise.resolve();
      const start = performance.now();
      return new Promise((resolve) => {
        const check = () => {
          const now = performance.now();
          if ((pending === 0 && now - lastChange >= quietMs) || now - start >= maxWaitMs) resolve();
          else window.setTimeout(check, 100);
        };
        check();
      });
    },
    pending: () => pending,
  };
}
