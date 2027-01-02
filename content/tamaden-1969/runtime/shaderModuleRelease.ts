// シェーダの元（GPUShaderModule）を、使い終わったら手放す。
//
// three は、描き方（pipeline）を組み終えたあとも、元を材質の描き方が残るかぎり持ち続ける。組んだ描き方は元を読まないので、
// 残しても絵には使われない。Safari の WebKit は、元の1つごとに構文を解いた木を GPU の process に残すので、読み込みのあいだに
// 積み上がって、iPhone がページを止める山になる。だから、全部がそろうのを待たず、1つずつ、使い終わって少したったら手放す。
// 空くのは、手放したあとブラウザが片づけをしたとき。
//
// 手放したあとで、同じ元から別の描き方を組むことになったら、ブラウザがまだ片づけていなければそれを使い、片づけたあとなら
// 同じ字から作り直す。

/** その元を最後に使ってから、これだけたったら手放す [ms]。同じ元を使う描き方は、続けて組まれることが多い。 */
const HOLD_MS = 100;

/** GPUShaderModule のうち、ここで使う分。 */
type ShaderModule = { readonly label: string };
type Program = { stage: string; code: string };
type Backend = {
  isWebGPUBackend?: boolean;
  device: { createShaderModule(descriptor: { label: string; code: string }): ShaderModule };
  createProgram(program: Program): void;
  get(program: Program): { module: { module: ShaderModule; entryPoint: string } };
};
/** 1つの元の持ち方。`kept` を空にすると、あとはブラウザが片づけるまでの間だけ `latest` から引ける。 */
type Slot = { kept: ShaderModule | null; latest: WeakRef<ShaderModule> };

export function installShaderModuleRelease(renderer: unknown, holdMs = HOLD_MS) {
  const { backend } = renderer as { backend: Backend };
  if (!backend.isWebGPUBackend) return;

  // 弱く指すのは、three が先に捨てた描き方の元まで、ここが抱え続けないため。
  const keeping = new Map<WeakRef<Slot>, number>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const release = () => {
    timer = null;
    const now_ms = performance.now();
    // 使った順に並んでいるので、先頭から見て、まだの物に当たったら、そこまで待つ。
    for (const [weak, lastUse_ms] of keeping) {
      const wait_ms = lastUse_ms + holdMs - now_ms;
      if (wait_ms > 0) {
        timer = setTimeout(release, wait_ms);
        return;
      }
      const slot = weak.deref();
      if (slot) slot.kept = null;
      keeping.delete(weak);
    }
  };
  const keep = (weak: WeakRef<Slot>) => {
    keeping.delete(weak);
    keeping.set(weak, performance.now());
    timer ??= setTimeout(release, holdMs);
  };

  const create = backend.createProgram.bind(backend);
  backend.createProgram = (program) => {
    create(program);
    if (program.stage === "compute") return;
    const record = backend.get(program);
    const { entryPoint } = record.module;
    const { label } = record.module.module;
    const slot: Slot = { kept: record.module.module, latest: new WeakRef(record.module.module) };
    const weak = new WeakRef(slot);
    keep(weak);
    // three が読むのは描き方を組むときだけで、1度に2回読む（WebGPUPipelineUtils の createRenderPipeline）。
    record.module = {
      entryPoint,
      get module() {
        slot.kept ??= slot.latest.deref() ?? null;
        if (!slot.kept) {
          slot.kept = backend.device.createShaderModule({ label, code: program.code });
          slot.latest = new WeakRef(slot.kept);
        }
        keep(weak);
        return slot.kept;
      },
    };
  };
}
