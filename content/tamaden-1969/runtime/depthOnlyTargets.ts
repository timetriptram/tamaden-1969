// 影マップの色の描き先を作らない（2027-01-02）。
//
// 影で要るのは深度だけで、色は誰も読まない。WebGPU は深度だけの描画を許すが、three（r185）は色の描き先を必ず1枚作る。
// 「軽さ優先」の3段で 6 MB、ほかの段では 24 MB。印を付けた描き先だけ、色の texture を GPU に作らせず、色の無い描画として渡す。
// WebGL2 の予備には使わない（three が R8 の色を作る。sunCascades.ts）。
import type * as THREE from "three";

const colourless = new WeakSet<THREE.RenderTarget>();
const unusedTextures = new WeakSet<THREE.Texture>();

/** この描き先には、深度だけを描く。 */
export function drawsDepthOnly(target: THREE.RenderTarget) {
  colourless.add(target);
  unusedTextures.add(target.texture);
}

type Context = { textures: THREE.Texture[] | null };
type Internals = {
  backend: { isWebGPUBackend?: boolean; utils: Record<"getCurrentColorFormat" | "getCurrentColorSpace", (context: Context) => string> };
  _textures?: {
    get(target: THREE.RenderTarget): { textures: THREE.Texture[] };
    updateTexture(texture: THREE.Texture, options?: unknown): void;
    updateRenderTarget(target: THREE.RenderTarget, level?: number): void;
  };
};

export function installDepthOnlyTargets(renderer: unknown) {
  const { backend, _textures: textures } = renderer as Internals;
  if (!backend.isWebGPUBackend || typeof textures?.updateRenderTarget !== "function") return;
  const updateTexture = textures.updateTexture.bind(textures);
  textures.updateTexture = (texture, options) => {
    if (!unusedTextures.has(texture)) updateTexture(texture, options);
  };
  const updateTarget = textures.updateRenderTarget.bind(textures);
  textures.updateRenderTarget = (target, level) => {
    updateTarget(target, level);
    if (colourless.has(target)) textures.get(target).textures = [];
  };
  // どちらも先頭の色の描き先を読む。色が無いときは、描き方の鍵に入る決まった字を返す。
  for (const name of ["getCurrentColorFormat", "getCurrentColorSpace"] as const) {
    const current = backend.utils[name].bind(backend.utils);
    backend.utils[name] = (context) => (context.textures?.length === 0 ? "" : current(context));
  }
}
