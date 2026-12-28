// 配る JS に、資料の記録（写真の番号・作者の指摘・判読の注記）が入って
// いないことを、build した物で確かめる。作品の JSON は寸法と一緒に注記を持っていて、
// import するとそのまま JS に入る。build/strip-provenance-vite-plugin.ts が import の
// ときに注記を外す。新しい JSON を import したり、注記の欄に新しい名前を使ったりして
// 外し漏れると落ちる。持ち主の名前と入口の頁は「出典と謝辞」の窓に出す物なので、ここでは
// 見ない。見るのは1点ずつの番号（品番・Sassy の番号・手元のファイル名）。
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const chunksDirectory = new URL("../../../dist/client/_next/static/chunks/", import.meta.url);

const PRIVATE_MARKS = [
  /tokyu_\d/,
  /sassy_/,
  /Sassy \d/,
  /品番\d/,
  /reference\/raw/,
  /DEF-\d/,
  /東急電鉄提供/,
  /user(決定|指摘|承認|の写真|：)/,
];

test("配る JS に、写真の番号・作者の指摘・資料の置き場所が入っていない", () => {
  const names = readdirSync(chunksDirectory).filter((name) => name.endsWith(".js"));
  assert.ok(names.length > 0);
  for (const name of names) {
    const code = readFileSync(new URL(name, chunksDirectory), "utf8");
    for (const mark of PRIVATE_MARKS) {
      const found = code.match(mark);
      assert.equal(found, null, `${name} に ${mark} が入っている：…${found && code.slice(Math.max(0, found.index - 60), found.index + 60)}…`);
    }
  }
});
