// デハ200形 canonical view の2D照合board生成器。
//
// VEH-MESH-006は「2D照合boardは、その生成時点のruntime sourceより新しい全
// canonical captureだけから作る。古いcaptureの混在を生成scriptで拒否する」と
// 要求しているが、2026-08-20までその生成scriptは存在しなかった。
// `CANONICAL_VEHICLE_VIEWS` は定義され、testは配列の中身をassertし、evidenceには
// 手作業のPNGがhash付きで置かれていたが、それらを作り直す手段がリポジトリに無く、
// runtimeを変えてもcaptureが古いままであることを誰も検出できなかった。
// このため、先頭の形・扉・窓・屋根の機器を図と見比べる確かめが、できなくなっていた。
//
// ここではGPUを使わず、runtimeが実際に使う `deha200Geometry.ts` の関数を直接
// 評価して平行投影の輪郭をSVGへ描く。理由は三つある。
//   - 形式図との重畳に必要なのは外形であって陰影ではない。ベクタなら1:1 mmで
//     重ねられ、読み取り誤差がラスタ解像度に混ざらない。
//   - 決定的である。同じsourceからは同じbyteが出るので、差分がそのまま
//     「形が変わった」を意味する。PNGのGPU差では成立しない。
//   - runtimeの関数をそのまま呼ぶので、boardが実装から乖離しない。
//     形を再実装した検査用コピーは、それ自体が二重定義になる。
//
// 透視投影の左右15/30度斜視は、実際の材質・陰影を見る目的なのでここでは扱わない。
// それらはbrowserからの取得のままで、残りの仕事。
//
//   node content/tamaden-1969/scripts/render-vehicle-views.mjs          生成
//   node content/tamaden-1969/scripts/render-vehicle-views.mjs --check  再生成せず検査

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import {
  BODY_SECTION_BOTTOM_Y,
  BODY_SECTION_TOP_Y,
  FRONT_CONNECTION_BOARD,
  FRONT_DESTINATION_BOARD,
  FRONT_PAINT_SPLIT_Y,
  FRONT_PILLAR_HALF_WIDTH,
  NOSE_LOWER_RADIUS,
  SIDE_WINDOW_CENTER_Y,
  SIDE_WINDOW_CLEAR_HEIGHT,
  BODY_MAX_HALF_WIDTH,
  bodyPlanHalfWidthAtStation,
  cabQuarterWindowCorners,
  eggSectionPoint,
  frontCreamLobeBoundaryPointsAt,
  frontWindowFrameOuterCorners3D,
  frontWindowGlassCorners3D,
  noseCenterDepthAt,
  noseSurfaceDepthAt,
} from "../runtime/deha200Geometry.ts";
import { CAR_BODY_LENGTH, CAR_CENTER_OFFSET, VEHICLE_LENGTH, sideFeaturesFor } from "../runtime/deha200SideLayout.ts";

const contentDirectory = new URL("../", import.meta.url);
const outputDirectory = new URL("tests/views/", contentDirectory);

/** 車体iの平らな端面（ノーズが生える面）のz。facing=-1が渋谷方の先頭。 */
const capPlaneZ = (facing) => facing * (CAR_CENTER_OFFSET + CAR_BODY_LENGTH / 2);
/** 連接側の車体端のz。 */
const innerEndZ = (facing) => facing * (CAR_CENTER_OFFSET - CAR_BODY_LENGTH / 2);

const MM = 1000;
const SAMPLES = 240;
const range = (count) => Array.from({ length: count + 1 }, (_, index) => index / count);

// ---- SVG ------------------------------------------------------------------

/**
 * 1 SVG unit = 1 mm。viewBoxをmmで持つので、形式図を同じmm尺で重ねられる。
 * SVGはyが下向きなので、モデルの上方向をここで一度だけ反転する。
 */
function svgDocument({ id, title, minH, maxH, minV, maxV, layers }) {
  const pad = 200;
  const width = (maxH - minH) * MM + pad * 2;
  const height = (maxV - minV) * MM + pad * 2;
  const body = layers.map((layer) => {
    const paths = layer.paths.map((points) => {
      const d = points
        .map(([h, v], index) => `${index === 0 ? "M" : "L"}${(h * MM).toFixed(2)} ${(-v * MM).toFixed(2)}`)
        .join(" ");
      return `      <path d="${d}${layer.closed ? " Z" : ""}"/>`;
    });
    return `    <g id="${layer.id}" stroke="${layer.stroke}" stroke-width="${layer.strokeWidth}"`
      + ` fill="none"${layer.dash ? ` stroke-dasharray="${layer.dash}"` : ""}>\n${paths.join("\n")}\n    </g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${(minH * MM - pad).toFixed(2)} `
    + `${(-maxV * MM - pad).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)}" width="${width.toFixed(0)}"`
    + ` height="${height.toFixed(0)}">\n`
    + `  <title>${title}</title>\n`
    + `  <desc>デハ200形 ${id}。平行投影、1 SVG unit = 1 mm、viewBoxもmm。`
    + `runtime/deha200Geometry.ts から生成。手で編集しない。</desc>\n`
    + `${body.join("\n")}\n</svg>\n`;
}

const OUTLINE = { stroke: "#111", strokeWidth: 12, closed: true };
const OPENING = { stroke: "#1d4ed8", strokeWidth: 8, closed: true };
const DATUM = { stroke: "#b45309", strokeWidth: 6, closed: false, dash: "60 40" };

const rectangle = (h0, v0, h1, v1) => [[h0, v0], [h1, v0], [h1, v1], [h0, v1]];

// ---- 各view ---------------------------------------------------------------

/** 前面（および後面）。車体横断面と前面窓・塗り分けdatum・表示板。 */
function frontView(id) {
  const section = range(SAMPLES).map((t) => {
    const { x, y } = eggSectionPoint(t * Math.PI * 2);
    return [x, y];
  });
  const windows = [-1, 1].flatMap((side) => [
    frontWindowFrameOuterCorners3D(side).map(({ x, y }) => [x, y]),
    frontWindowGlassCorners3D(side).map(({ x, y }) => [x, y]),
  ]);
  const lobe = (side) => {
    const points = range(SAMPLES).map((t) => frontCreamLobeBoundaryPointsAt(t));
    return [
      ...points.map(({ upper }) => [side * upper.x, upper.y]),
      ...points.reverse().map(({ lower }) => [side * lower.x, lower.y]),
    ];
  };
  const boards = [FRONT_DESTINATION_BOARD, FRONT_CONNECTION_BOARD].map((board) =>
    rectangle(
      board.centerX - board.width / 2, board.centerY - board.height / 2,
      board.centerX + board.width / 2, board.centerY + board.height / 2,
    ));
  const halfWidth = Math.max(...section.map(([x]) => Math.abs(x)));
  return svgDocument({
    id,
    title: `デハ200形 ${id}（平行投影）`,
    minH: -halfWidth, maxH: halfWidth, minV: 0, maxV: BODY_SECTION_TOP_Y,
    layers: [
      { ...OUTLINE, id: "body-section", paths: [section] },
      { ...OPENING, id: "front-windows", paths: windows },
      { ...OPENING, id: "boards", paths: boards },
      { ...OUTLINE, id: "centre-pillar", strokeWidth: 8, closed: false, paths: [
        [[-FRONT_PILLAR_HALF_WIDTH, 0], [-FRONT_PILLAR_HALF_WIDTH, BODY_SECTION_TOP_Y]],
        [[FRONT_PILLAR_HALF_WIDTH, 0], [FRONT_PILLAR_HALF_WIDTH, BODY_SECTION_TOP_Y]],
      ] },
      { ...DATUM, id: "paint-split", paths: [
        [[-halfWidth, FRONT_PAINT_SPLIT_Y], [halfWidth, FRONT_PAINT_SPLIT_Y]],
      ] },
      { ...OPENING, id: "cream-lobes", strokeWidth: 6, paths: [lobe(1), lobe(-1)] },
      { ...DATUM, id: "rail-level", paths: [[[-halfWidth, 0], [halfWidth, 0]]] },
    ],
  });
}

/** 車体1つぶんの側面輪郭。ノーズ側の中心線profileを実際に評価して描く。 */
function sideOutline(facing) {
  const cap = capPlaneZ(facing);
  const inner = innerEndZ(facing);
  const noseZ = (y) => cap + facing * noseCenterDepthAt(y);
  const nose = range(SAMPLES)
    .map((t) => BODY_SECTION_BOTTOM_Y + (BODY_SECTION_TOP_Y - BODY_SECTION_BOTTOM_Y) * t)
    .map((y) => [noseZ(y), y]);
  return [
    [inner, BODY_SECTION_BOTTOM_Y],
    ...nose,
    [inner, BODY_SECTION_TOP_Y],
  ];
}

/** 左右側面。開口列は実装の配列をそのまま読む。 */
function sideView(id, side) {
  const outlines = [-1, 1].map((facing) => sideOutline(facing));
  const sill = SIDE_WINDOW_CENTER_Y - SIDE_WINDOW_CLEAR_HEIGHT / 2;
  const head = SIDE_WINDOW_CENTER_Y + SIDE_WINDOW_CLEAR_HEIGHT / 2;

  const openings = [];
  const quarters = [];
  for (const facing of [-1, 1]) {
    const carIndex = facing < 0 ? 0 : 1;
    const features = sideFeaturesFor(carIndex, side);
    const centerZ = facing * CAR_CENTER_OFFSET;
    for (const feature of features) {
      const z = centerZ + feature.z;
      openings.push(rectangle(z - feature.width / 2, sill, z + feature.width / 2, head));
    }
    const tipZ = capPlaneZ(facing) + facing * NOSE_LOWER_RADIUS;
    quarters.push(cabQuarterWindowCorners().map(({ inset, y }) => [tipZ - facing * inset, y]));
  }

  return svgDocument({
    id,
    title: `デハ200形 ${id}（平行投影）`,
    minH: -VEHICLE_LENGTH / 2, maxH: VEHICLE_LENGTH / 2, minV: 0, maxV: BODY_SECTION_TOP_Y,
    layers: [
      { ...OUTLINE, id: "body-profile", paths: outlines },
      { ...OPENING, id: "side-openings", paths: openings },
      { ...OPENING, id: "cab-quarter-windows", paths: quarters },
      { ...DATUM, id: "window-band", paths: [
        [[-VEHICLE_LENGTH / 2, sill], [VEHICLE_LENGTH / 2, sill]],
        [[-VEHICLE_LENGTH / 2, head], [VEHICLE_LENGTH / 2, head]],
      ] },
      { ...DATUM, id: "rail-level", paths: [
        [[-VEHICLE_LENGTH / 2, 0], [VEHICLE_LENGTH / 2, 0]],
      ] },
    ],
  });
}

/**
 * 上面。先頭の絞りを含む平面外形。
 * 平坦区間は車端からの距離ごとの半幅、ノーズ帽は各xでの最前z（高さ方向の最大突出）
 * にノーズ帽のscaleを掛けたもので、meshと同じ構成にする。
 */
function roofView(id) {
  const heights = range(SAMPLES).map((t) =>
    BODY_SECTION_BOTTOM_Y + (BODY_SECTION_TOP_Y - BODY_SECTION_BOTTOM_Y) * t);
  const foremostDepth = (x) => Math.max(...heights.map((y) => noseSurfaceDepthAt(x, y)));
  const noseCapScale = bodyPlanHalfWidthAtStation(NOSE_LOWER_RADIUS) / BODY_MAX_HALF_WIDTH;

  const outlines = [-1, 1].map((facing) => {
    const cap = capPlaneZ(facing);
    const inner = innerEndZ(facing);
    const tip = cap + facing * NOSE_LOWER_RADIUS;
    // 平坦区間: 連接側から平端面まで、車端からの距離で半幅が決まる。
    const flat = range(SAMPLES).map((t) => {
      const z = inner + (cap - inner) * t;
      return [z, bodyPlanHalfWidthAtStation(Math.abs(z - tip))];
    });
    // ノーズ帽: 平端面のscaleで凍結した半楕円。meshのnoseTaperRingと同じ扱い。
    const nose = range(SAMPLES).map((t) => {
      const x = BODY_MAX_HALF_WIDTH * (1 - t);
      return [cap + facing * foremostDepth(x), x * noseCapScale];
    });
    // 連接端 -> 片側を車端へ -> ノーズ先端を回る -> 反対側を連接端へ、の順に閉じる。
    // 片側だけを反転すると先頭で経路が交差するので、向きを揃えて一周させる。
    return [
      ...flat.map(([z, h]) => [z, -h]),
      ...nose.map(([z, h]) => [z, -h]),
      ...[...nose].reverse().map(([z, h]) => [z, h]),
      ...[...flat].reverse().map(([z, h]) => [z, h]),
    ];
  });

  return svgDocument({
    id,
    title: `デハ200形 ${id}（平行投影）`,
    minH: -VEHICLE_LENGTH / 2, maxH: VEHICLE_LENGTH / 2,
    minV: -BODY_MAX_HALF_WIDTH, maxV: BODY_MAX_HALF_WIDTH,
    layers: [
      { ...OUTLINE, id: "plan-outline", paths: outlines },
      { ...DATUM, id: "centre-line", paths: [
        [[-VEHICLE_LENGTH / 2, 0], [VEHICLE_LENGTH / 2, 0]],
      ] },
    ],
  });
}

// ---- 生成 -----------------------------------------------------------------

/** 平行投影のcanonical view。斜視（透視投影）は残りの仕事。 */
const VIEWS = [
  { id: "front", file: "front.svg", render: () => frontView("front") },
  { id: "rear", file: "rear.svg", render: () => frontView("rear") },
  { id: "left-side", file: "left-side.svg", render: () => sideView("left-side", -1) },
  { id: "right-side", file: "right-side.svg", render: () => sideView("right-side", 1) },
  { id: "roof", file: "roof.svg", render: () => roofView("roof") },
];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

export async function buildViews() {
  const views = VIEWS.map(({ id, file, render }) => {
    const svg = render();
    return { id, projection: "orthographic", file, sha256: sha256(svg), svg };
  });
  return {
    manifest: {
      $comment: "自動生成。手で編集しない。node content/tamaden-1969/scripts/render-vehicle-views.mjs で再生成する。",
      generator: "content/tamaden-1969/scripts/render-vehicle-views.mjs",
      unit: "mm",
      views: views.map((view) => ({ id: view.id, projection: view.projection, file: view.file, sha256: view.sha256 })),
      pendingViews: {
        $comment: "残りの仕事。透視投影のためこの生成器では作れない。",
        ids: ["left-15", "left-30", "right-15", "right-30"],
        reason: "斜視は材質・陰影の確認が目的で、browserからの取得が必要",
      },
    },
    views,
  };
}

async function main() {
  const check = process.argv.includes("--check");
  const { manifest, views } = await buildViews();

  if (check) {
    const stored = JSON.parse(await readFile(new URL("manifest.json", outputDirectory), "utf8"));
    // 古さは出力で判定する（2026-11-01）。以前は入力fileのhashを比べていたので、
    // TrainSimulator.tsx のように形と関係ない行も多いfileが変わるだけで落ち、
    // 「hashだけ変わる」作り直しのcommitが要った（1addd07 など）。
    const stale = views
      .filter((view) => stored.views?.find((entry) => entry.id === view.id)?.sha256 !== view.sha256)
      .map((view) => view.id);
    if (stale.length > 0) {
      console.error(`board が古い。今のsourceから作ると形が変わる view:\n  ${stale.join("\n  ")}`);
      console.error("再生成: node content/tamaden-1969/scripts/render-vehicle-views.mjs");
      process.exitCode = 1;
      return;
    }
    console.log(`board は最新（${views.length} view）`);
    return;
  }

  await mkdir(outputDirectory, { recursive: true });
  const written = new Set(["manifest.json"]);
  for (const view of views) {
    await writeFile(new URL(view.file, outputDirectory), view.svg);
    written.add(view.file);
  }
  await writeFile(new URL("manifest.json", outputDirectory), `${JSON.stringify(manifest, null, 2)}\n`);

  // 古いviewの混在を許さない。生成器が作らなかったfileが残っていれば止める。
  // Subdirectories are other generators' output - `world/` holds the world plan
  // boards (render-world-boards.mjs). This guard is about STALE VEHICLE VIEWS
  // sitting next to fresh ones, so it only looks at files.
  const entries = await readdir(fileURLToPath(outputDirectory), { withFileTypes: true });
  const orphans = entries.filter((entry) => entry.isFile() && !written.has(entry.name)).map((entry) => entry.name);
  if (orphans.length > 0) {
    console.error(`生成器が作らないfileが残っている: ${orphans.join(", ")}`);
    process.exitCode = 1;
    return;
  }
  console.log(`${views.length} view を ${fileURLToPath(outputDirectory)} へ生成した`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  await main();
}
