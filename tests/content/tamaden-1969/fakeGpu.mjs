// WebGPURenderer を node で動かすための、絵を描かない GPU。シェーダ・パイプライン・buffer の中身・描いた命令を控える。
import { WebGPURenderer } from "three/webgpu";

const FLAGS = { GPUShaderStage: ["VERTEX", "FRAGMENT", "COMPUTE"], GPUBufferUsage: ["MAP_READ", "MAP_WRITE", "COPY_SRC", "COPY_DST", "INDEX", "VERTEX", "UNIFORM", "STORAGE", "INDIRECT", "QUERY_RESOLVE"], GPUTextureUsage: ["COPY_SRC", "COPY_DST", "TEXTURE_BINDING", "STORAGE_BINDING", "RENDER_ATTACHMENT"], GPUMapMode: ["READ", "WRITE"], GPUColorWrite: ["RED", "GREEN", "BLUE", "ALPHA"] };
for (const [name, bits] of Object.entries(FLAGS)) globalThis[name] ??= Object.fromEntries([...bits.map((bit, i) => [bit, 1 << i]), ["ALL", 15]]);
globalThis.self ??= globalThis;
if (!navigator.gpu) Object.defineProperty(navigator, "gpu", { value: { getPreferredCanvasFormat: () => "bgra8unorm" }, configurable: true });

export function fakeGpu() {
  const log = { shaders: [], pipelines: [], draws: [], destroyed: [], writes: [] };
  const any = (own = {}) => new Proxy(own, { get: (target, key) => (key in target ? target[key] : key === "then" || typeof key === "symbol" ? undefined : () => any()) });
  const buffer = ({ size, label }) => {
    const bytes = new ArrayBuffer(size);
    const made = { label, size, bytes, dead: false, getMappedRange: () => bytes, unmap() {}, destroy() { if (!made.dead) log.destroyed.push(made); made.dead = true; } };
    return made;
  };
  const pass = () => {
    const slots = [];
    let pipeline = null;
    const draw = (instanceCount) => log.draws.push({ pipeline, instanceCount, buffers: slots.map((bound) => bound && { dead: bound.dead, values: new Float32Array(bound.bytes.slice(0)) }) });
    return any({
      setPipeline: (made) => { pipeline = made; slots.length = 0; },
      setVertexBuffer: (slot, bound) => { slots[slot] = bound; },
      draw: (_count, instances) => draw(instances),
      drawIndexed: (_count, instances) => draw(instances),
    });
  };
  const device = any({
    features: new Set(["core-features-and-limits"]),
    limits: { maxUniformBufferBindingSize: 65536, maxTextureDimension2D: 8192, maxVertexBuffers: 8, minUniformBufferOffsetAlignment: 256 },
    lost: new Promise(() => {}),
    createShaderModule: ({ code }) => { log.shaders.push(code); return any({ code }); },
    createRenderPipeline: (descriptor) => { const made = any({ descriptor }); log.pipelines.push(made); return made; },
    popErrorScope: () => Promise.resolve(null),
    createBuffer: buffer,
    createCommandEncoder: () => any({ beginRenderPass: pass }),
    queue: any({
      writeBuffer(target, offset, data, from = 0, size) {
        const view = ArrayBuffer.isView(data);
        const unit = view ? data.BYTES_PER_ELEMENT ?? 1 : 1;
        const source = view ? new Uint8Array(data.buffer, data.byteOffset + from * unit, size === undefined ? data.byteLength - from * unit : size * unit) : new Uint8Array(data, from, size);
        new Uint8Array(target.bytes).set(source, offset);
        log.writes.push(target);
      },
    }),
  });
  return { device, log };
}

export async function fakeRenderer() {
  const { device, log } = fakeGpu();
  const context = { configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}), width: 64, height: 64 }) };
  const canvas = { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getContext: () => context };
  const animation = { requestAnimationFrame: () => 0, cancelAnimationFrame() {} };
  globalThis.requestAnimationFrame ??= animation.requestAnimationFrame;
  globalThis.cancelAnimationFrame ??= animation.cancelAnimationFrame;
  const renderer = new WebGPURenderer({ canvas, device, antialias: false });
  await renderer.init();
  return { renderer, log };
}
