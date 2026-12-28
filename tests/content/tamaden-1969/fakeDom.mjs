// 描画しない DOM の代わり。車体のテクスチャは canvas に描いてから貼るので、
// 組み立てを node で動かすには canvas が要る。描いた中身は誰も見ないので、
// 2D context はどの呼び出しも受けて何もしない。書いた文字だけは drawnText に残す。
//
// `window` は globalThis そのものにする。runtime が `window.setTimeout` と書いても、
// node:test の mock.timers が差し替えた setTimeout が呼ばれる。

/** canvas に書いた文字（fillText・strokeText）。テストが板や表示の文言を確かめる。 */
export const drawnText = [];

const context2d = (canvas) => new Proxy({ canvas }, {
  get(target, key) {
    if (key in target) return target[key];
    if (key === "fillText" || key === "strokeText") return (text) => { drawnText.push(String(text)); };
    if (key === "measureText") return (text) => ({ width: String(text).length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
    if (key === "getImageData" || key === "createImageData") {
      return (...size) => {
        const [width, height] = size.length >= 4 ? size.slice(2) : size;
        return { width, height, data: new Uint8ClampedArray(width * height * 4) };
      };
    }
    if (typeof key === "string" && key.startsWith("create")) return () => ({ addColorStop() {} });
    return () => {};
  },
  set(target, key, value) { target[key] = value; return true; },
});

class FakeCanvas {
  width = 300;
  height = 150;
  style = {};
  dataset = {};
  getContext() { return context2d(this); }
  addEventListener() {}
  removeEventListener() {}
  toDataURL() { return ""; }
}

class FakeElement {
  style = {};
  dataset = {};
  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
}

export function installFakeDom() {
  globalThis.window ??= globalThis;
  globalThis.document ??= {
    visibilityState: "visible",
    createElement: (tag) => (tag === "canvas" ? new FakeCanvas() : new FakeElement()),
    createElementNS: (_namespace, tag) => globalThis.document.createElement(tag),
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.Image ??= class { addEventListener() {} set src(_value) {} };
  // 字の形（SVG の path）を canvas に描くときに作る。描かないので、どの呼び出しも受けて何もしない。
  globalThis.Path2D ??= class { constructor() { return new Proxy(this, { get: (target, key) => (key in target ? target[key] : () => {}) }); } };
  globalThis.addEventListener ??= () => {};
  globalThis.removeEventListener ??= () => {};
  globalThis.dispatchEvent ??= () => true;
  return { createCanvas: () => new FakeCanvas() };
}
