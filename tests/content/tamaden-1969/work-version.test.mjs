import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { workVersion } from "../../../build/work-version.ts";

test("版は、コミットの日本時間の日付と印。未コミットの直しがあれば + が付き、git の外では出ない", () => {
  const directory = mkdtempSync(join(tmpdir(), "work-version-"));
  try {
    assert.equal(workVersion(directory), null);
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      // 世界標準時の 12月24日 16時は、日本の 25日 1時。
      cwd: directory, encoding: "utf8", env: { ...process.env, GIT_COMMITTER_DATE: "2026-12-24T16:00:00Z" },
    }).trim();
    git("init", "-q");
    writeFileSync(join(directory, "a.txt"), "1");
    git("add", "a.txt");
    git("commit", "-qm", "1");
    const clean = `20261225-${git("rev-parse", "--short=7", "HEAD")}`;
    assert.equal(workVersion(directory), clean);
    writeFileSync(join(directory, "a.txt"), "2");
    assert.equal(workVersion(directory), `${clean}+`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
