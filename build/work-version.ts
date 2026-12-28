import { execFileSync } from "node:child_process";

/**
 * 画面の右下に出す版：コミットの日付（日本時間）と、コミットの印の頭7文字。スクショ1枚から、どの版の画かを
 * たどるため（2026-12-25 作者）。手で番号を上げると上げ忘れるので、組み立てるときに git から読む。
 * コミットしていない直しが入っているときは、終わりに「+」を付ける。git の外で組み立てたときは null
 * （版を出さない）。
 */
export function workVersion(directory: string): string | null {
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd: directory, encoding: "utf8", env: { ...process.env, TZ: "Asia/Tokyo" }, stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  try {
    const committed = git("log", "-1", "--abbrev=7", "--date=format-local:%Y%m%d", "--format=%cd-%h");
    return `${committed}${git("status", "--porcelain", "--untracked-files=no") ? "+" : ""}`;
  } catch {
    return null;
  }
}
