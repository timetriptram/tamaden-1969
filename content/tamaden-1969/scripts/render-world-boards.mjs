// World の照合board生成器。車両の `render-vehicle-views.mjs` と同じ規律を、
// 街のほうへ当てる。
//
// F01B-2 でレイヤ記述子化をしたとき、「1969年editionの絵が変わっていないこと」
// を確かめる手段がリポジトリに無かった。browserのscreenshotはcameraの姿勢が
// 操作履歴に依存し、GPUによっても変わるので、差分が出ても「worldが変わった」
// のか「撮り方が違った」のかを切り分けられない。結果としてF01B-2は数値の指紋
// （道路本数・交差点数・建物棟数）でしか確認できず、形が動いても気づけない。
//
// ここでは `render-road-plan.mjs` を決まった区間・決まった縮尺で走らせ、出力を
// リポジトリへ置く。SVGは決定的である（同じ入力から同じbyteが出ることを確認済）
// ので、差分がそのまま「出荷される街が変わった」を意味する。
//
// 車両boardと同じ理由でラスタではなくベクタにしている：GPUの差が混ざらず、
// 平面図として1:1で重ねられる。
//
//   node content/tamaden-1969/scripts/render-world-boards.mjs          生成
//   node content/tamaden-1969/scripts/render-world-boards.mjs --check  再生成せず検査
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const BOARD_DIR = resolve(CONTENT_ROOT, "tests/views/world");
const MANIFEST_PATH = join(BOARD_DIR, "manifest.json");
const PLAN_SCRIPT = resolve(__dirname, "render-road-plan.mjs");
const CHECK = process.argv.includes("--check");

/**
 * 150–700 m は道玄坂から併用区間の入口までで、これまでの道路レビューが繰り返し
 * 見てきた区間。600–900 m は首都高3号線の橋脚が1969年の軌道中心へ立つ区間
 * （干渉台帳の実測 route 666–852 m）で、2つのeditionの違いが最も大きく出る。
 */
const BOARDS = [
  { id: "historical-150-700", edition: "historical", fromM: 150, toM: 700 },
  { id: "historical-600-900", edition: "historical", fromM: 600, toM: 900 },
  { id: "modern-150-700", edition: "modern", fromM: 150, toM: 700 },
  { id: "modern-600-900", edition: "modern", fromM: 600, toM: 900 },
];

/** 出荷パッケージと生成器そのもの。どれが変わってもboardは作り直しになる。 */
const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

function renderInto(directory) {
  const out = new Map();
  for (const board of BOARDS) {
    const path = join(directory, `${board.id}.svg`);
    const result = spawnSync(process.execPath, [
      PLAN_SCRIPT,
      "--edition", board.edition,
      "--from", String(board.fromM),
      "--to", String(board.toM),
      "--out", path,
    ], { encoding: "utf8" });
    if (result.status !== 0) throw new Error(`${board.id} の生成に失敗した\n${result.stderr}`);
    out.set(board.id, readFileSync(path));
  }
  return out;
}

export function buildBoards(directory) {
  const target = directory ?? mkdtempSync(join(tmpdir(), "tamaden-world-boards-"));
  mkdirSync(target, { recursive: true });
  const svgs = renderInto(target);
  const manifest = {
    schemaVersion: "0.1.0",
    id: "tamaden-world-plan-boards",
    note: "出荷パッケージから決定的に生成した平面図。差分は『出荷される街が変わった』ことを意味する。再生成: node content/tamaden-1969/scripts/render-world-boards.mjs",
    boards: BOARDS.map((board) => ({ ...board, sha256: sha256(svgs.get(board.id)) })),
  };
  return { manifest, svgs, directory: target };
}

const { manifest, svgs } = buildBoards(CHECK ? undefined : BOARD_DIR);

if (!CHECK) {
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`${BOARDS.length} board を ${BOARD_DIR}/ へ生成した`);
  for (const board of manifest.boards) console.log(`  ${board.id}  ${board.sha256.slice(0, 12)}`);
} else {
  if (!existsSync(MANIFEST_PATH)) throw new Error("manifest が無い。先に --check なしで走らせること");
  const stored = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  const changedBoards = manifest.boards
    .filter((board) => stored.boards?.find((b) => b.id === board.id)?.sha256 !== board.sha256)
    .map((board) => board.id);
  const committed = BOARDS
    .filter((board) => sha256(readFileSync(join(BOARD_DIR, `${board.id}.svg`))) !== sha256(svgs.get(board.id)))
    .map((board) => board.id);
  const problems = [];
  if (changedBoards.length) problems.push(`manifestのhashと一致しないboard: ${changedBoards.join(", ")}`);
  if (committed.length) problems.push(`committed SVGと一致しないboard: ${committed.join(", ")}`);
  if (problems.length) {
    console.error(`${problems.join("\n")}\n再生成: node content/tamaden-1969/scripts/render-world-boards.mjs`);
    process.exitCode = 1;
  } else {
    console.log(`world board ${BOARDS.length} 件は現在のsourceと一致する`);
  }
}
