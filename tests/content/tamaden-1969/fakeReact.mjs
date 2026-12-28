// hook を node で動かすための、描画しない React の代わり。
// runtimeModule.mjs の loadRuntime(path, { fakeReact: true }) で、content/ からの
// `react` がこれに替わる。
//
// React と同じに振る舞うのは、hook の呼び出し順で状態を持つこと、effect は描画の
// あとで依存が変わったときだけ走り、次に走る前と unmount で後始末を呼ぶこと、
// setState で描き直すことだけ。描き直しはその場で同期に行う。

let current = null;

const changed = (previous, next) => !previous || !next || previous.length !== next.length
  || next.some((value, index) => !Object.is(value, previous[index]));

const cell = (create) => {
  const frame = current;
  if (!frame) throw new Error("hook を描画の外で呼んだ");
  const index = frame.index;
  frame.index += 1;
  if (!(index in frame.cells)) frame.cells[index] = create();
  return frame.cells[index];
};

export function useRef(initial) {
  return cell(() => ({ current: initial }));
}

export function useState(initial) {
  const frame = current;
  const state = cell(() => {
    const entry = { value: typeof initial === "function" ? initial() : initial };
    entry.set = (next) => {
      const value = typeof next === "function" ? next(entry.value) : next;
      if (Object.is(value, entry.value)) return;
      entry.value = value;
      frame.invalidate();
    };
    return entry;
  });
  return [state.value, state.set];
}

export function useMemo(create, deps) {
  const memo = cell(() => ({ deps: undefined, value: undefined }));
  if (changed(memo.deps, deps)) {
    memo.value = create();
    memo.deps = deps;
  }
  return memo.value;
}

export function useCallback(callback, deps) {
  // これは React の代わりそのもので、依存はそのまま渡す。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => callback, deps);
}

export function useEffect(effect, deps) {
  const frame = current;
  const entry = cell(() => ({ deps: undefined, cleanup: undefined, ran: false }));
  if (entry.ran && !changed(entry.deps, deps)) return;
  frame.pending.push(() => {
    entry.cleanup?.();
    entry.cleanup = effect() ?? undefined;
    entry.deps = deps;
    entry.ran = true;
  });
}

export const useLayoutEffect = useEffect;

/**
 * hook を1つ描く。`result` はいちばん新しい描画の返り値。setState や `rerender` で
 * 描き直し、`unmount` で effect の後始末を全部呼ぶ。
 */
export function renderHook(hook, ...args) {
  const frame = { cells: [], index: 0, pending: [], dirty: false, flushing: false, mounted: true, invalidate: null };
  let result;
  const flush = () => {
    if (frame.flushing) return;
    frame.flushing = true;
    try {
      do {
        frame.dirty = false;
        const previous = current;
        current = frame;
        frame.index = 0;
        try {
          result = hook(...args);
        } finally {
          current = previous;
        }
        for (const run of frame.pending.splice(0)) run();
      } while (frame.dirty && frame.mounted);
    } finally {
      frame.flushing = false;
    }
  };
  frame.invalidate = () => {
    if (!frame.mounted) return;
    frame.dirty = true;
    flush();
  };
  flush();
  return {
    get result() { return result; },
    rerender: (...nextArgs) => { if (nextArgs.length) args = nextArgs; frame.invalidate(); },
    unmount() {
      frame.mounted = false;
      for (const entry of frame.cells) if (entry && "cleanup" in entry) entry.cleanup?.();
    },
  };
}

export default { useRef, useState, useMemo, useCallback, useEffect, useLayoutEffect };
