// runtime の関数を node で動かすための読み込み口。
//
// runtime の多くは拡張子なしで import している（`./deha200Geometry`）。node はそれを
// 解決しないので、content/ の中からの相対の import に限って `.ts`・`.tsx` を補う。
// `fakeReact: true` のときは、content/ からの `react` を fakeReact.mjs に差し替える
// （hook を描画なしで動かす）。node --test はテストファイルごとに別の process で
// 動くので、差し替えはそのファイルの中だけに効く。import 属性なしで読む JSON は ESM にして返す。
//
// 静的な import は解決を先に済ませてしまうので、runtime のモジュールは
// `await loadRuntime("cabView.ts")` のように動的に読む。
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

const runtimeDirectory = new URL("../../../content/tamaden-1969/runtime/", import.meta.url);
const fakeReactUrl = new URL("./fakeReact.mjs", import.meta.url).href;
let registered = false;
let fakeReact = false;

const fromContent = (parentURL) => Boolean(parentURL && parentURL.includes("/content/"));

function register() {
  if (registered) return;
  registered = true;
  registerHooks({
    resolve(specifier, context, next) {
      if (fakeReact && specifier === "react" && fromContent(context.parentURL)) return next(fakeReactUrl, context);
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && fromContent(context.parentURL)
        && !/\.(?:[cm]?[jt]sx?|json)$/.test(specifier)) {
        for (const extension of [".ts", ".tsx"]) {
          const url = new URL(specifier + extension, context.parentURL);
          if (existsSync(fileURLToPath(url))) return next(url.href, context);
        }
      }
      return next(specifier, context);
    },
    // bundler に任せて import 属性なしで読んでいる JSON（字形のデータなど）は、ESM として返す。
    load(url, context, next) {
      if (url.endsWith(".json") && url.includes("/content/") && context.importAttributes?.type !== "json") {
        return { format: "module", source: `export default ${readFileSync(fileURLToPath(url), "utf8")};`, shortCircuit: true };
      }
      return next(url, context);
    },
  });
}

/** `content/tamaden-1969/runtime/` からの相対パスで runtime のモジュールを読む。 */
export async function loadRuntime(path, options = {}) {
  register();
  if (options.fakeReact) fakeReact = true;
  return import(new URL(path, runtimeDirectory).href);
}
