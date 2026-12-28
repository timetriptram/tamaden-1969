// 遊べるサイトを、受ける口（functions/）と表のつなぎ（wrangler.jsonc）を付けて置く。
//
//   pnpm run build:static のあとで
//   pnpm run site:dev                 手元で試す（http://localhost:8797、記録は手元の表に入る）
//   pnpm run site:deploy              本番に置く
//
// リポジトリの頭で `wrangler pages deploy dist/client` を打つと、functions/ が見つからず、記録の無い版が置かれる。
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const siteDir = import.meta.dirname;
const [command, ...rest] = process.argv.slice(2);
const args = { dev: ["dev", "--port", "8797"], deploy: ["deploy", "--branch", "main"] }[command];
if (!args) throw new Error("dev か deploy を渡す");
// vinext の build は、自分の設定への案内を ../.wrangler/deploy/config.json に書く。wrangler は上のフォルダへ探しに行って
// それを見つけ、ここの設定と食い違うと言って止まる。先に見つかる所に、ここの設定への案内を置く。
mkdirSync(join(siteDir, ".wrangler/deploy"), { recursive: true });
writeFileSync(join(siteDir, ".wrangler/deploy/config.json"), JSON.stringify({ configPath: "../../wrangler.jsonc" }));
process.exitCode = spawnSync(join(siteDir, "../node_modules/.bin/wrangler"), ["pages", ...args, ...rest], { cwd: siteDir, stdio: "inherit" }).status ?? 1;
