// 画面の部品の絵（2026-11-12 作者と1つずつ決めた）。
// 24 升、線 1.8、丸い端。class="f" は塗り、class="k" は下地の色で線を抜く（線画の絵の、奥の四角を手前の枠で切る所）。
// 絵の中身は決めたときの path のまま持つ（ここで描き直さない）。字は持たない。名前は aria-label で付ける。

const ICONS = {
  /** 視点／運転席 */
  "view-cab": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2.5\"/><path d=\"M8.5 20L11.3 9.5M15.5 20L12.7 9.5M9.5 16.6h5M10.4 13.2h3.2\"/>",
  /** 視点／客席 */
  "view-passenger": "<rect x=\"3\" y=\"3.5\" width=\"18\" height=\"11\" rx=\"2\"/><path d=\"M3 11.5h3.5v-4h4v4H14V9h3.5v2.5H21\"/><path d=\"M6 21v-3.2h12V21\"/>",
  /** 視点／追尾 */
  "view-follow": "<path d=\"M6.5 9.5a5.5 5.5 0 0 1 11 0v4a5.5 4.2 0 0 1-11 0z\"/><path d=\"M9 8h6v3.5H9z\"/><circle class=\"f\" cx=\"12\" cy=\"14.3\" r=\"1\"/><path d=\"M8.6 17.6v2M15.4 17.6v2\"/><path d=\"M4 21.4h16\"/>",
  /** 視点／俯瞰 */
  "view-map": "<path d=\"M12 2v3.2M12 18.8V22\"/><rect x=\"8.3\" y=\"5.2\" width=\"7.4\" height=\"13.6\" rx=\"3.2\"/><path d=\"M10.2 12h3.6M12 10.2v3.6\"/>",
  /** 視点／定点 */
  "view-fixed": "<rect x=\"6\" y=\"3.5\" width=\"12\" height=\"8\" rx=\"1.6\"/><circle cx=\"12\" cy=\"7.5\" r=\"2.1\"/><path d=\"M12 11.5V21M12 14.5L7 21M12 14.5L17 21\"/>",
  /** 視点／見どころ */
  "view-sights": "<path d=\"M12 21.5s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z\"/><path class=\"f\" d=\"M12.00 6.90L12.88 9.09L15.23 9.25L13.43 10.76L14.00 13.05L12.00 11.80L10.00 13.05L10.57 10.76L8.77 9.25L11.12 9.09z\"/>",
  /** 線画 */
  "aid-portal": "<rect class=\"f\" x=\"8.6\" y=\"8.6\" width=\"12.8\" height=\"12.8\" rx=\"2\"/><rect x=\"3.5\" y=\"3.5\" width=\"11\" height=\"11\" rx=\"1.5\" class=\"k\"/><rect x=\"3.5\" y=\"3.5\" width=\"11\" height=\"11\" rx=\"1.5\" stroke-dasharray=\"2.2 2.2\"/>",
  /** 透過 */
  "aid-tube": "<path d=\"M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\"/><circle cx=\"12\" cy=\"12\" r=\"5\" stroke-dasharray=\"2 2.18\"/>",
  /** 字幕 入 */
  "caption-on": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2.5\"/><path d=\"M7 15.5h10M7 12h5\"/>",
  /** 字幕 切 */
  "caption-off": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2.5\"/><path d=\"M7 15.5h10M7 12h5\"/><path d=\"M4 4l16 16\"/>",
  /** 座る */
  "sit": "<circle cx=\"9.5\" cy=\"5\" r=\"2\"/><path d=\"M9.5 8.5v5.5h5.5v6.5\"/><path d=\"M5 8v9.5h6.5M11.5 17.5v3\"/>",
  /** 立つ */
  "stand": "<g transform=\"translate(-1 0)\"><circle cx=\"11\" cy=\"6.4\" r=\"1.9\"/><rect x=\"8.3\" y=\"9.9\" width=\"5.4\" height=\"6.2\" rx=\"1.2\"/><path d=\"M9.6 16.1V21.5M12.4 16.1V21.5\"/><path d=\"M14 2.5h3M13.7 10.8h1.8V2.5\"/></g>",
  /** スティック 前（高さは height-up） */
  "stick-forward": "<path d=\"M12 19V5M6.5 10.5L12 5l5.5 5.5\"/>",
  /** スティック 後 */
  "stick-back": "<path d=\"M12 5v14M6.5 13.5L12 19l5.5-5.5\"/>",
  /** スティック 左・上りの矢印 */
  "arrow-left": "<path d=\"M20 12H5M10.5 6.5L5 12l5.5 5.5\"/>",
  /** スティック 右・下りの矢印 */
  "arrow-right": "<path d=\"M4 12h15M13.5 6.5L19 12l-5.5 5.5\"/>",
  /** 定点の高さ 上・地上の高さ */
  "height-up": "<path d=\"M4 20.5h16M12 17V4M7.5 8.5L12 4l4.5 4.5\"/>",
  /** 定点の高さ 下 */
  "height-down": "<path d=\"M4 20.5h16M12 4v13M7.5 12.5L12 17l4.5-4.5\"/>",
  /** 力行（緑） */
  "power": "<path class=\"f\" d=\"M12 6l7 11H5z\"/>",
  /** 制動（赤茶） */
  "brake": "<path class=\"f\" d=\"M12 18l7-11H5z\"/>",
  /** レンズのスライダ 広角の端（広く） */
  "zoom-out": "<path d=\"M6 12h12\"/>",
  /** レンズのスライダ 望遠の端（寄る） */
  "zoom-in": "<path d=\"M6 12h12M12 6v12\"/>",
  /** 扉のボタン。押すとどうなるかを、エレベーターと同じ向き合う三角で言う（2026-12-26 作者） 開ける */
  "door-open": "<path d=\"M12 3.5v17\"/><path class=\"f\" d=\"M8.5 7.5v9L3 12zM15.5 7.5v9L21 12z\"/>",
  /** 扉のボタン 閉める */
  "door-close": "<path d=\"M12 3.5v17\"/><path class=\"f\" d=\"M3 7.5v9L8.5 12zM21 7.5v9L15.5 12z\"/>",
  /** 電車へ戻る */
  "locate-train": "<circle cx=\"12\" cy=\"12\" r=\"5.5\"/><path d=\"M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3\"/><circle class=\"f\" cx=\"12\" cy=\"12\" r=\"1.6\"/>",
  /** 年代の切り替え：くぐる（線路の先の境目） */
  "edition-gate": "<path d=\"M3.5 20.5V8.5a5 5 0 0 1 5-5h7a5 5 0 0 1 5 5v12\"/><path d=\"M9 13.5v-2a3 3 0 0 1 6 0v2\"/><path d=\"M10.6 13.5L7.5 20.5M13.4 13.5l3.1 7\"/>",
  /** 年代の切り替え：図面（線だけの箱と、塗った箱） */
  "edition-drawing": "<path d=\"M3 20.5V8.5h8v12\" stroke-dasharray=\"2.2 2.4\"/><path class=\"f\" d=\"M11 20.5V4h10v16.5z\"/><path d=\"M2.5 20.5h19\"/>",
  /** 年代の切り替え：サークル（電車と、広がる輪） */
  "edition-ring": "<rect class=\"f\" x=\"9.6\" y=\"9\" width=\"4.8\" height=\"6\" rx=\"1.6\"/><circle cx=\"12\" cy=\"12\" r=\"6\" stroke-dasharray=\"2.4 2.3\"/><circle cx=\"12\" cy=\"12\" r=\"9.6\"/>",
  /** 全画面 */
  "fullscreen": "<path d=\"M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5\"/>",
  /** 全画面を終える */
  "fsexit": "<path d=\"M9 4v5H4M15 4v5h5M20 15h-5v5M4 15h5v5\"/>",
  /** 乗り方 */
  "how-to": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M9.6 9.7a2.5 2.5 0 1 1 3.7 2.1c-.9.5-1.3 1-1.3 1.9\"/><circle class=\"f\" cx=\"12\" cy=\"16.7\" r=\"1\"/>",
  /** 出典 */
  "credits": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 11v5.5\"/><circle class=\"f\" cx=\"12\" cy=\"7.8\" r=\"1.1\"/>",
  /** レビュー（入っている間は視点のボタンに金色で出す） */
  "review": "<circle cx=\"10.5\" cy=\"10.5\" r=\"6\"/><path d=\"M15 15l5 5M8 10.5l2 2 3.2-3.6\"/>",
  /** ツール */
  "tools": "<path d=\"M4 7h10M18 7h2M4 17h2M10 17h10\"/><circle cx=\"16\" cy=\"7\" r=\"2\"/><circle cx=\"8\" cy=\"17\" r=\"2\"/>",
  /** ハチ公（行き先） */
  "hachiko": "<path d=\"M8 18.5c-.8-4.5.3-8.3 4.2-10V4.3l2.300 2.200h1.300l3 1.900-.6 1.600h-2.700v8.500\"/><path d=\"M8 16.300c-2.600.2-3.400-2.300-1.800-3.600\"/><path d=\"M12.500 18.500v-4\"/><path d=\"M5.500 18.500h13M7 18.500v3h10v-3\"/>",
  /** 次の停留場 */
  "next": "<path d=\"M2.5 12h5M16.5 12h5\"/><circle cx=\"12\" cy=\"12\" r=\"4\"/>",
  /** 標高 */
  "sea": "<path d=\"M3 19c1.5-1.5 3-1.5 4.5 0s3 1.5 4.5 0 3-1.5 4.5 0 3 1.5 4.5 0\"/><path d=\"M12 15V4M8.5 7.5L12 4l3.5 3.5\"/>",
  /** 勾配 */
  "grade": "<path d=\"M3 18h18V6z\"/>",
  /** カメラの枠の頭（今のまま） */
  "camera": "<path d=\"M4 8h3l2-2.5h6L17 8h3v11H4z\"/><circle cx=\"12\" cy=\"13\" r=\"3.5\"/>",
  /** 方位 */
  "compass": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M15.5 8.5l-2 5-5 2 2-5z\"/>",
  /** 俯仰 */
  "pitch": "<path d=\"M4 18h16M4 18L18 7\"/><path d=\"M12.5 18a8.5 8.5 0 0 0-1.9-5.3\"/>",
  /** 傾き */
  "roll": "<rect x=\"5\" y=\"7\" width=\"14\" height=\"10\" rx=\"1.5\" transform=\"rotate(-14 12 12)\"/><path d=\"M2.5 12h19\" stroke-dasharray=\"2 2.2\"/>",
  /** 焦点距離 */
  "lens": "<path d=\"M12 3c3.5 3.5 3.5 14.5 0 18c-3.5-3.5-3.5-14.5 0-18z\"/><path d=\"M3 12h4M17 12h4\"/>",
  /** 視点の値 */
  "values": "<rect x=\"3\" y=\"6\" width=\"18\" height=\"12\" rx=\"2\"/><text x=\"12\" y=\"14.8\" text-anchor=\"middle\" font-size=\"7.5\" font-weight=\"700\" stroke=\"none\" fill=\"currentColor\" font-family=\"Helvetica\">123</text>",
  /** 戻る */
  "back": "<path d=\"M14.5 5.5L8 12l6.5 6.5\"/>",
  /** この視点へ */
  "goto": "<circle cx=\"14.5\" cy=\"12\" r=\"5.5\"/><circle class=\"f\" cx=\"14.5\" cy=\"12\" r=\"1.5\"/><path d=\"M2.5 12h5M5.5 9.5L8 12l-2.5 2.5\"/>",
  /** 写す */
  "copy": "<rect x=\"5\" y=\"4.5\" width=\"14\" height=\"16.5\" rx=\"2\"/><path d=\"M9 4.5V3h6v1.5M9 10h6M9 14h6\"/>",
  /** 写真の視点 */
  "photo": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/><circle cx=\"8.5\" cy=\"10\" r=\"1.5\"/><path d=\"M3.5 17l5-4.5 3.5 3 3-2.5 5.5 4\"/>",
  /** 車体検査 */
  "inspect": "<g transform=\"translate(-3.5 -1.5) scale(.92)\"><path d=\"M6.5 9.5a5.5 5.5 0 0 1 11 0v4a5.5 4.2 0 0 1-11 0z\"/><path d=\"M9 8h6v3.5H9z\"/><circle class=\"f\" cx=\"12\" cy=\"14.3\" r=\"1\"/><path d=\"M8.6 17.6v2M15.4 17.6v2\"/></g><circle cx=\"17\" cy=\"16\" r=\"3.5\"/><path d=\"M19.5 18.5l2.5 2.5\"/>",
  /** 計測 */
  "metrics": "<path d=\"M3 12h4l2.5-6 4 12 2.5-6h5\"/>",
  /** 撮影の記録＝映画のカメラ（2026-11-16 作者が選んだ。記録の間は升が金色）。 */
  "film": "<circle cx=\"7\" cy=\"6.5\" r=\"2.5\"/><circle cx=\"13\" cy=\"6.5\" r=\"2.5\"/><rect x=\"3\" y=\"10\" width=\"13\" height=\"9\" rx=\"1.5\"/><path d=\"M16 13.2l5-2.7v8l-5-2.7z\"/>",
  /** レイヤ 地形 */
  "terrain": "<path d=\"M2.5 16c3-6 5.5-8 8-5s4.5 2 6-1 3-3 5-1\"/><path d=\"M2.5 20.5h19\"/>",
  /** レイヤ 街路 */
  "street": "<path d=\"M8 3L4 21M16 3l4 18\"/><path d=\"M12 4v3M12 10.5v3M12 17v3\"/>",
  /** レイヤ 建物 */
  "bldg": "<rect x=\"5\" y=\"4\" width=\"14\" height=\"17\" rx=\"1\"/><path d=\"M9 8h1.5M13.5 8H15M9 12h1.5M13.5 12H15M10.5 21v-4h3v4\"/>",
  /** レイヤ 高架 */
  "viaduct": "<path d=\"M2.5 8h19M2.5 11h19M7 11v9.5M17 11v9.5M5 20.5h4M15 20.5h4\"/>",
  /** レイヤ 手作業asset */
  "pencil": "<path d=\"M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z\"/><path d=\"M14 6.5l3.5 3.5\"/>",
  /** レイヤ OSM参照 */
  "osm": "<path d=\"M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z\"/><path d=\"M9 4v14M15 6v14\"/>",
  /** 閉じる */
  "close": "<path d=\"M6 6l12 12M18 6L6 18\"/>",
  /** 年代の枠の透過ボタン（今のまま） */
  "see": "<rect x=\"3.5\" y=\"3.5\" width=\"11\" height=\"11\" rx=\"1.5\"/><rect x=\"9.5\" y=\"9.5\" width=\"11\" height=\"11\" rx=\"1.5\" stroke-dasharray=\"2.2 2.2\"/>",
  /** 音（今のまま） */
  "sound": "<path d=\"M4 9h3l5-4v14l-5-4H4z\"/><path d=\"M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11\"/>",
  /** 一時停止（今のまま） */
  "pause": "<path d=\"M8 5v14M16 5v14\"/>",
  /** メニュー（今のまま） */
  "menu": "<path d=\"M4 7h16M4 12h16M4 17h16\"/>",
  /** 追尾の向き（今のまま） */
  "flip": "<path d=\"M2 7h4l1.8-2.6h8.4L18 7h4v13.5H2z\"/><path d=\"M15.6 13.6a3.6 3.6 0 0 0-6.4-2.2M8.8 9.1v2.5h2.5\"/><path d=\"M8.4 13.6a3.6 3.6 0 0 0 6.4 2.2M15.2 18.1v-2.5h-2.5\"/>",
  /** 緯度・経度の頭（2つで1つ） */
  "globe": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M3 12h18M12 3c3.5 2.5 3.5 15.5 0 18M12 3c-3.5 2.5-3.5 15.5 0 18\"/>",
  /** 音（切） */
  "sound-off": "<path d=\"M4 9h3l5-4v14l-5-4H4z\"/><path d=\"M16 9l5 6M21 9l-5 6\"/>",
  /** 運転再開 */
  "play": "<path d=\"M7 5l12 7-12 7z\"/>",
  /** 5 秒戻す（左向きの円弧の矢印に 5） */
  "rewind": "<path d=\"M4.5 9.5A8 8 0 1 1 4 13\"/><path d=\"M4.5 4.5v5h5\"/><text x=\"12.3\" y=\"15.4\" text-anchor=\"middle\" font-size=\"7\" font-weight=\"600\" fill=\"currentColor\" stroke=\"none\">5</text>",
  /** リセット：頭の縦線へ戻る */
  "restart": "<path d=\"M5.5 5v14\"/><path class=\"f\" d=\"M19 5.5v13L8.5 12z\"/>",
  /** 画質の段。同じ枠の中の市松が、軽い順に 2・3・4・6 升と細かくなる（2027-01-01 作者「モザイクでわかりやすい」）。
      棒が伸びる絵は電波の印に見えるので採らなかった。どの段も塗る面積はほぼ半分で、絵の重さは変わらない。 */
  "quality-1": "<rect x=\"3.9\" y=\"3.9\" width=\"16.2\" height=\"16.2\" rx=\"1\"/><path class=\"f\" d=\"M3.9 3.9h8.1v8.1h-8.1zM12 12h8.1v8.1h-8.1z\"/>",
  "quality-2": "<rect x=\"3.9\" y=\"3.9\" width=\"16.2\" height=\"16.2\" rx=\"1\"/><path class=\"f\" d=\"M3.9 3.9h5.4v5.4h-5.4zM14.7 3.9h5.4v5.4h-5.4zM9.3 9.3h5.4v5.4h-5.4zM3.9 14.7h5.4v5.4h-5.4zM14.7 14.7h5.4v5.4h-5.4z\"/>",
  "quality-3": "<rect x=\"3.9\" y=\"3.9\" width=\"16.2\" height=\"16.2\" rx=\"1\"/><path class=\"f\" d=\"M3.9 3.9h4.05v4.05h-4.05zM12 3.9h4.05v4.05h-4.05zM7.95 7.95h4.05v4.05h-4.05zM16.05 7.95h4.05v4.05h-4.05zM3.9 12h4.05v4.05h-4.05zM12 12h4.05v4.05h-4.05zM7.95 16.05h4.05v4.05h-4.05zM16.05 16.05h4.05v4.05h-4.05z\"/>",
  "quality-4": "<rect x=\"3.9\" y=\"3.9\" width=\"16.2\" height=\"16.2\" rx=\"1\"/><path d=\"M3.9 5.25H20.1M3.9 10.65H20.1M3.9 16.05H20.1M6.6 7.95H20.1M6.6 13.35H20.1M6.6 18.75H20.1\" stroke-width=\"2.7\" stroke-linecap=\"butt\" stroke-dasharray=\"2.7 2.7\"/>",
} as const;

export type HudIconName = keyof typeof ICONS;

// React は、`dangerouslySetInnerHTML` に渡した物が前と別の物なら、字が同じでも中身を作り直す。描くたびに
// `{ __html }` を作っていたので、速度や残りの距離が変わるたびに全部の絵を捨てて作り直していた。走り出して
// 数秒で、捨てた絵の部品が約1万8千個、Safari のページのメモリに残っていた（2026-12-27）。絵ごとに1つを使い回す。
const MARKUP = Object.fromEntries(Object.entries(ICONS).map(([name, html]) => [name, { __html: html }])) as Readonly<Record<HudIconName, { readonly __html: string }>>;

export function HudIcon({ name, size = 18, className }: { name: HudIconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `hud-icon ${className}` : "hud-icon"}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={MARKUP[name]}
    />
  );
}
