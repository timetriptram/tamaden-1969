// 鳴らさない Web Audio の代わり。作ったノードと、どこからどこへつないだかを記録する。
// 音の器（audioRig.ts・runningSound.ts）を node で組み、配線と状態の移り方を確かめる。

class FakeParam {
  constructor(owner, name, value = 0) {
    this.owner = owner;
    this.name = name;
    this.value = value;
    this.events = [];
  }
  setValueAtTime(value, time) { this.events.push(["set", value, time]); this.value = value; return this; }
  setTargetAtTime(value, time, constant) { this.events.push(["target", value, time, constant]); return this; }
  linearRampToValueAtTime(value, time) { this.events.push(["linear", value, time]); return this; }
  exponentialRampToValueAtTime(value, time) { this.events.push(["exponential", value, time]); return this; }
  cancelScheduledValues() { return this; }
}

const PARAMS = {
  gain: ["gain"],
  biquad: ["frequency", "Q", "gain", "detune"],
  oscillator: ["frequency", "detune"],
  compressor: ["threshold", "knee", "ratio", "attack", "release"],
  source: ["playbackRate", "detune"],
  destination: [],
};

class FakeNode {
  constructor(context, kind) {
    this.context = context;
    this.kind = kind;
    for (const name of PARAMS[kind]) this[name] = new FakeParam(this, name, name === "gain" ? 1 : 0);
    if (kind === "oscillator") this.type = "sine";
    if (kind === "biquad") this.type = "lowpass";
    context.nodes.push(this);
  }
  connect(target) {
    this.context.edges.push({ from: this, to: target });
    return target;
  }
  disconnect() {}
  start(...args) { this.started = args; }
  stop(...args) { this.stopped = args; }
  setPeriodicWave(wave) { this.type = "custom"; this.periodicWave = wave; }
}

export class FakeAudioContext {
  static created = [];

  constructor() {
    this.state = "suspended";
    this.sampleRate = 48_000;
    this.currentTime = 0;
    this.nodes = [];
    this.edges = [];
    this.listeners = new Map();
    this.destination = new FakeNode(this, "destination");
    FakeAudioContext.created.push(this);
  }

  #setState(state) {
    this.state = state;
    for (const listener of this.listeners.get("statechange") ?? []) listener();
  }

  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  resume() { if (this.state !== "closed") this.#setState("running"); return Promise.resolve(); }
  suspend() { if (this.state !== "closed") this.#setState("suspended"); return Promise.resolve(); }
  close() { this.#setState("closed"); return Promise.resolve(); }

  createGain() { return new FakeNode(this, "gain"); }
  createBiquadFilter() { return new FakeNode(this, "biquad"); }
  createOscillator() { return new FakeNode(this, "oscillator"); }
  createDynamicsCompressor() { return new FakeNode(this, "compressor"); }
  createBufferSource() { return new FakeNode(this, "source"); }
  createPeriodicWave(real, imag) { return { real, imag }; }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (channel) => data[channel] };
  }
}

/** 発振器のうち、音として destination まで届くもの（音量へつなぐだけの物は除く）。 */
export function audibleOscillators(context) {
  const reaches = (node, seen = new Set()) => {
    if (node === context.destination) return true;
    if (seen.has(node)) return false;
    seen.add(node);
    return context.edges.some((edge) => edge.from === node && !(edge.to instanceof FakeParam) && reaches(edge.to, seen));
  };
  return context.nodes.filter((node) => node.kind === "oscillator" && reaches(node));
}

/** `navigator`（userAgent・タッチ点・audioSession）を差し替える。 */
export function setNavigator({ userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints = 0, audioSession } = {}) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { userAgent, maxTouchPoints, ...(audioSession ? { audioSession } : {}) },
  });
}
