#!/usr/bin/env node
// 2025年版の LOD2 と高架の写真（JPEG）を、GPU で圧縮したまま持てる KTX2 にする。
//
// JPEG は GPU では1画素4バイトの RGBA に広がり、iPhone の大きさで LOD2 の写真だけで
// 約 251 MB あった（2026-11-06）。KTX2（ETC1S）は端末で ETC2 などへ変えて送るので、
// GPU の上でも1画素 0.5 バイト（mipmap 込みで JPEG のときの約 1/8）になる。
//
// 道具：basisu（Homebrew の basis_universal、2.50 で確かめた）。
//   brew install basis_universal
// 使い方：
//   node content/tamaden-1969/scripts/encode-ktx2-textures.mjs [--force] [--only <ファイル名の一部>]
// JPEG と同じ所に `*.ktx2` を書く。JPEG より新しい `*.ktx2` があれば飛ばす。
// JPEG は atlas の作り直し（atlas-modern-landmark-textures.py）と色の測り直し
// （survey-modern-surface-tone.mjs）の元なので残す。ブラウザは KTX2 だけを読む。

import { execFile } from "node:child_process";
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const DIRS = ["public/tamaden-1969/modern/landmarks", "public/tamaden-1969/modern/landmarks-far", "public/tamaden-1969/modern/elevated"];
const force = process.argv.includes("--force");
const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex > 0 ? process.argv[onlyIndex + 1] : null;

/**
 * - ETC1S：写真は PLATEAU の外壁で、1 m あたり4〜8画素しかない。UASTC は同じ画で
 *   JPEG の約5倍のファイルになり（渋谷駅の街区 769 KB → 3.7 MB）、見分けられる差は無かった。
 * - `-y_flip`：KTX2 は読むときに上下を返せない。JPEG を `flipY` で読んでいたのと同じ向きにする。
 * - `-mipmap`：遠くで写真がちらつかないように。JPEG のときも three が作っていた。
 */
const BASISU_ARGS = ["-ktx2", "-etc1s", "-mipmap", "-y_flip", "-quiet"];

const jobs = [];
for (const dir of DIRS) {
  for (const name of readdirSync(join(root, dir)).sort()) {
    if (!/\.jpe?g$/i.test(name) || (only && !name.includes(only))) continue;
    const source = join(root, dir, name);
    const target = source.replace(/\.jpe?g$/i, ".ktx2");
    if (!force && existsSync(target) && statSync(target).mtimeMs >= statSync(source).mtimeMs) continue;
    jobs.push({ source, target });
  }
}

let done = 0;
const worker = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    await run("basisu", [...BASISU_ARGS, "-file", job.source, "-output_file", job.target], { maxBuffer: 1 << 24 });
    done += 1;
    if (done % 50 === 0) console.log(`${done} 枚`);
  }
};
const total = jobs.length;
await Promise.all(Array.from({ length: 3 }, worker));
console.log(`KTX2：${total} 枚を書いた`);
