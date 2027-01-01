export const BODY_SECTION_BOTTOM_Y = 0.2;
export const BODY_SECTION_TOP_Y = 3.045;
export const BODY_SECTION_CONTROL_POINTS = Object.freeze([
  [0, 3.045],
  [0.24667, 3.045],
  [0.655187, 3.045],
  [1.097276, 2.649534],
  [1.078003, 1.891877],
  [1.313109, 0.601942],
  [0.630468, 0.2],
  [0.2805, 0.2],
] as const);
export const BODY_SECTION_INTERIOR_KNOTS = Object.freeze([0.167712, 0.281542, 0.385055, 0.699961] as const);
// Front-elevation raster scale (2300 mm body width) resolves the visible
// frame-to-frame pillar to about 100 mm and the glass-to-glass interval to
// about 150 mm. The local pane centres below reproduce both projections.
// 2026-10-23：正面図のvectorで、左右の外板の開口の柱の側の縁は中心から0.049 m
// （柱の見える幅98 mm、Sassy 0070でも窓の対の幅の約0.058）、外の縁は0.911 m。旧値（0.0775・
// 0.491）は角の尖った窓枠の外形に合わせた値。
export const FRONT_PILLAR_HALF_WIDTH = 0.049;
export const FRONT_WINDOW_CENTER_X = 0.484;
export const FRONT_WINDOW_CENTER_Y = 1.88;
// 前面窓の大きさ（面内、2026-10-23 作者指示「上下の辺の傾きも図に合わせて見直す」）。
// 正面図のvectorは、外板の開口（角R約0.038 m）と、その内のガラスの枠（内側の窓枠、角R約
// 0.024 m）の二重の角の丸い輪郭で、開口は横0.862 m・柱の側の高さ0.951 m、枠の内は横0.811 m・
// 高さ0.872 m（正面投影）。下のV半角・後退角・面内rollで面内へ戻すと、開口0.900×1.016 m
// （横は平面図の窓の線の「900」と一致）、見えるガラス0.845×0.932 m。旧値（ガラス0.9×1.0 m・
// 枠の外0.96×1.06 m、角は尖る）は開口をガラスと見ていた。
export const FRONT_WINDOW_CLEAR_WIDTH = 0.845;
export const FRONT_WINDOW_CLEAR_HEIGHT = 0.932;
export const FRONT_WINDOW_FRAME_OUTER_WIDTH = 0.9;
export const FRONT_WINDOW_FRAME_OUTER_HEIGHT = 1.016;
export const FRONT_WINDOW_GLASS_CORNER_RADIUS = 0.024;
export const FRONT_WINDOW_FRAME_OUTER_CORNER_RADIUS = 0.038;
export const FRONT_WINDOW_REARWARD_RAKE_DEGREES = 20;
// 平面図の窓の線（vector、太線・細線とも16.0度、長さ898 mm＝「900」の寸法）。旧値24.5度は、
// 「900」を窓の面内の幅と見て正面図の窓の横幅との比から解いた値で、平面図の線の向きではなかった。
// 24.5度では窓が外板より最大0.21 m奥へ入り、正面投影の上下の辺の傾き（内から外へ0.12 m下がる）が
// 正面図（0.053 m）とSassy 0070に合わなかった。16度で0.076 m（図との差は線の太さ1〜3本分）。
export const FRONT_V_HALF_ANGLE_DEGREES = 16.0;
// 面内roll：左右の窓の柱の側の縁が正面投影で鉛直になる角度（面内は長方形のまま）。V半角と
// 後退角から解く（frontWindowBasis）。旧来は24.5度に対する値 −8.154 を直書きしていた。
export const FRONT_WINDOW_ROLL_DEGREES = solveFrontWindowRollDegrees();
export const FRONT_WINDOW_PLANE_CENTER_DEPTH = 0.74;
export const NOSE_LOWER_RADIUS = 0.95;
// 前面窓の20度直線がR500の額部円弧へ移る接点の高さ。形式図はこの点に寸法を
// 打っていないため、20度直線・R500・R2000・屋根頂部を接線連続に閉じるよう
// runtimeで解いた値である。Master由来の採寸ではないので
// deha200.geometry.jsonへは登録しない。2026-08-20まで同じ値が
// noseCenterDepthAtとnoseBoundaryDepthAtへ別々に直書きされており、片方だけ
// 動かせばノーズ輪郭が不連続になる状態だったため、ここへ一本化した。
// 2026-08-21: 側面図traceに対して最小二乗ではなく最大残差で当て直した。
// 2.55では高さ2400-3000 mmの最大残差が94.8 mm、2.59で33.2 mmになる。
// 残る33 mmは、20度直線->R500->R2000->屋根という構成そのものが図面の額部を
// 厳密には再現していない可能性を示す。radiiは図面が印字した採寸値なので動かさず、
// 構成の見直しは、外板の面定義の残りの仕事。
export const FOREHEAD_ARC_START_Y = 2.59;
export const FOREHEAD_LOWER_RADIUS = 0.5;
export const FOREHEAD_UPPER_RADIUS = 2;
export const FRONT_GLASS_RECESS = 0.012;
export const FRONT_GLASS_THICKNESS = 0.012;
export const SIDE_WINDOW_CLEAR_HEIGHT = 0.9;
// 客窓の窓枠（2026-10-23 作者指示「側面の窓も前面と同じ詳しさに」）。形式図の側面図の
// vector（930 mmの寸法線で較正、2.128 mm/px）：外板の開口の角R約0.047 m、その内に上下2枚の窓
// （各415 mm）で、窓枠の幅約19 mm、上下の窓が重なる中桟の幅約32 mm（開口の高さの中ほど）。
// Sassy 0117・保存車のカラー写真でも角が丸く、窓枠と中桟は車体の緑。下の窓の保護棒は開口の下端から
// 約0.19 m。
// 2026-10-25（作者指示「窓枠と中桟を車内からも、図面の窓を閉じた位置で」）：側面図の寸法は上から
// 上の枠20・上の窓415・中桟30・下の窓415・下の枠50（計930 mm）。窓を閉じた状態では中桟の中心は
// 開口の上端から高さの (20+415+15)/930 = 0.484。車内側の窓枠は作者が撮った保存車の写真2で壁と同じ灰。
export const SIDE_WINDOW_SASH = Object.freeze({
  cornerRadius: 0.047,
  frameWidth: 0.019,
  meetingRailHeight: 0.03,
  meetingRailFromTop: 0.484,
  topRailFraction: 20 / 930,
  bottomRailFraction: 50 / 930,
  guardBarAboveSill: 0.184,
  // ガラスの奥行き（外板の面から、2026-11-02）。上下の窓は前後2本の溝を走るので、上の窓が外、
  // 下の窓がその奥。どちらも開いた戸板の通り道（外板から30〜60 mm、平面図の破線）より外：博物館の
  // 作者が撮った保存車の写真5（車外）で戸の隣の窓の上下どちらのガラス越しにも開いた戸板が見え、作者が撮った保存車の写真2（車内）でも戸板は
  // 窓の奥に見える。車内側の灰の窓枠（内張りの面）はガラスの無い枠で、戸板はガラスとその枠の間を走る。
  upperGlassRecess: 0.014,
  lowerGlassRecess: 0.026,
});
// パンタグラフのMaster由来datum。deha200.geometry.json の
// pantographRaisedContactHeight（4790 mm）と
// pantographDiamondLongitudinalLength（2440 mm）に対応する。
// 2026-08-20まで、この2値はcreatePantograph内のlocal literal（topY = 4.715、
// 肩位置 z ± 1.22）としてだけ存在し、dataへ束縛されていなかった。図面を読み
// 直しても実体が追随せず、ずれても誰も検出できない状態だった。
// 舟体の厚みと取付offsetは図面に寸法がないruntime側の造形なので、ここには
// 置かず、この上端datumから逆算して菱形頂点を決める。
export const PANTOGRAPH_CONTACT_SHOE_TOP_Y = 4.79;
/** いちばん低い所（玉電ビルの駅の中、shibuya-terminal-rec2.json の contactWire）まで下げた姿の、舟の上端。 */
export const PANTOGRAPH_LOWERED_SHOE_TOP_Y = 4.15;
export const PANTOGRAPH_DIAMOND_HALF_LENGTH = 1.22;
// Side elevation dimension chain (rail -> 200 -> 390 -> 800) puts the side
// window sill at 1390 mm above rail, i.e. within 10 mm of the front window's
// own 1380 mm sill (1.88 m centre minus its 1.0 m height). Front and side
// glazing share one sill datum; only the pane height differs (1000 vs 900 mm),
// so the side centre sits 40 mm below the front centre, not 160 mm above it.
export const SIDE_WINDOW_CENTER_Y = 1.84;
export const SINGLE_LEAF_DOOR_WIDTH = 1.06;
export const DOUBLE_LEAF_DOOR_WIDTH = 1.42;
// 側扉の外形とガラス（2026-10-20、形式図の側面図を600 dpiで縦に走査して読んだ）。
// 戸の外形は二重線の外側で、下端0.565 m・上端2.308 m（印字の1700は0.59からの内法）。
// 戸のガラスは1.393〜2.232 mで、客窓（1.39〜2.29 m）より上端が約6 cm低い。
// 旧値は外形の上端2.54 m・ガラスは客窓と同じ高さで、戸の縁が窓の上端より約0.25 m
// 上に浮いていた（2026-10-19の照合、Sassy 0117でも戸の上端は客窓の上端とほぼ同じ）。
export const SIDE_DOOR_OUTLINE_BOTTOM_Y = 0.565;
export const SIDE_DOOR_OUTLINE_TOP_Y = 2.308;
export const SIDE_DOOR_GLASS_BOTTOM_Y = 1.393;
export const SIDE_DOOR_GLASS_TOP_Y = 2.232;
// 戸のガラスの高さと幅は、片開きと両開きで違う（2026-11-17、形式図の vector を、側面図の高さ寸法の
// 矢印の先 3045・2290・1390・590・200 mm とレールで校正して読んだ。残差は ±2 mm）。
// 上の 1.393〜2.232 m は片開き。両開きは 1.411〜2.256 m で約2 cm高い。幅は片開き0.858 m、
// 両開き0.46 m（前は0.72 m・0.50 m で出所なし）。両開きの縦横比1.84は写真の1.83と合う。
export const DOUBLE_DOOR_GLASS_BOTTOM_Y = 1.411;
export const DOUBLE_DOOR_GLASS_TOP_Y = 2.256;
export const SINGLE_DOOR_GLASS_WIDTH = 0.858;
export const DOUBLE_DOOR_GLASS_WIDTH = 0.46;
// 裾の切り欠き（2026-10-20、形式図の側面図を600 dpiで読み、Sassy 0117・0118で確認）。
// 端台車：車端から3,515 mmの台車中心の前後1.15 mずつ（長さ2.30 m）、上端はレール上
// 0.504 m、上の角はR約0.14 m。車輪（φ510）は外から全部見える。
// 連接側の車端：最後の0.44 mだけ裾がレール上0.377 mまで上がる（TS-501の逃げ）。
export const END_BOGIE_CENTER_STATION = 3.515;
export const END_BOGIE_SKIRT_CUTOUT = { halfLength: 1.15, topY: 0.504, topRadius: 0.14 } as const;
export const ARTICULATION_SKIRT_LIFT = { length: 0.44, bottomY: 0.377 } as const;
// 戸の下の板＝せり出すステップ（踏段）の板。戸の幅で、レール上0.27〜0.50 m（側面図の戸の下の長方形、
// 高さの印字 230）。しまうと裾の外板と同じ面（守谷之男「玉電200形 その技術」『鉄道ピクトリアル』p.132、
// 『工芸ニュース』1955-09 p.35「収納すると車体下部と同一曲線」）で、外板はこの形に抜いてあり、板がその穴を塞ぐ。
// 出ると、板の裏（耐摩レジンの踏面）が上を向いて水平になる（図-5、写真⑥、1969年5月の Sassy 0103）。
// 下の角の半径は写真の見かけ（1969年5月の Sassy 0102 で、後ろの下の角が丸い。図に寸法なし）。
// 吊棒：板の両端に1本ずつ、戸口の下の車体から踏面の外の縁へ斜めに下りる（写真⑥、Sassy 0103）。太さと、
// 端からの寄りは assumed（写真では細い棒としか読めない）。fitGap は、板と外板の穴のすきま（外板の面に沿って測る。四辺とも同じ）。決め方（2026-12-19 作者：枠のための線は要らない。写真か、動くための逃げと公差から、要るだけの幅を）：
//   - 動き：断面で板を動かすと、板の縁が穴の縁にいちばん近いのは、しまった姿。動き始めから離れる一方なので、
//     動くこと自体に逃げは要らない（計算。上の辺・下の辺とも）。すきまは、作りと取り付けの誤差で決まる。
//   - 誤差の積み上げ（どれも assumed。1955年の手仕上げの板金の車体として置いた値。規格の表は確かめられていない）：
//     穴と板の幅（約 1 m）の出来 各 ±2 mm → 片側へは √(2²+2²)/2 ≒ 1.4 mm、板の位置（受梁と案内の遊び・ピン）±1 mm、
//     戸口の下の車体のたわみ ±0.5 mm、塗りの厚み 0.2 mm。足すと片側 約 3 mm。これより狭いと、出来の悪い側で当たる。
//   - 写真：1969年5月の Sassy 0102（閉めた片開き戸）は、戸の所で1画素が約 4〜5 mm。3 mm のすきまは1画素に
//     満たず、粒の荒れの中でかすかな線にしかならない。板の上の辺の暗い線（黒に直すと前で約 3 mm、後ろで約 16 mm の
//     太さ。後ろで太いのは、奥まった戸板の下の影が重なるため、と読んだ）とは食い違わない。後ろの辺と下の辺には
//     点の並んだ明るい縁が回り、黒い線は読めない。この縁が何か（縁金・水切り・裾の折り返し）は undetermined で、
//     作っていない。保存車（デハ204）は、ホームと渡り板で戸の下が隠れていて読めない。
export const DOOR_STEP_PANEL = { bottomY: 0.27, topY: 0.5, cornerRadius: 0.08, hangerRodDiameter: 0.025, hangerEndInset: 0.06, fitGap: 0.003 } as const;
/** しまったステップの板の、下の辺と上の辺の高さ。外板の穴の辺から、面に沿って fitGap だけ内へ寄せた所（その高さの
 *  断面の傾きで、高さの差に直す）。 */
export function doorStepBoardEdges() {
  const { bottomY, topY, fitGap } = DOOR_STEP_PANEL;
  const inset = (y: number) => {
    const slope = (bodySideXAt(y + 0.001) - bodySideXAt(y - 0.001)) / 0.002;
    return fitGap / Math.hypot(1, slope);
  };
  return { bottomY: bottomY + inset(bottomY), topY: topY - inset(topY) };
}
// ステップを動かす機構（守谷 図-5「ステップ作用図」の部品と、そのつながり方）。板の両端に1組ずつある（本文「ステップの
// 左右に空気シリンダとリンク装置」）。
//   シリンダ（床のすぐ下、枕木の向き）→ ピストン桿 → 車（ころ）の付いた頭がレールを走る → 吊棒（長さの決まった棒）
//   → 板の踏面の金具。板の軸は踏段受梁の先のピンで、受梁は踏段受梁案内の中を水平に滑る。
// つながり方（どの部品がどのピンで何とつながるか）は図から observed。寸法は図に無く、次の条件から決めた inferred：
// しまうと板が裾と同じ面、出ると踏面が水平、吊棒の長さは変わらない、どの部品も床の板と裾の外板の間に納まる。
// 図は斜めから描いた絵を雑誌から撮った物なので、比（吊棒は板の幅の約0.8倍、金具どうしは約0.6倍、ピンは踏面から
// 数 cm 上、レールは床の面のすぐ下）を確かめに使っただけで、線の位置は測っていない。
// 作っていない物：踏段止装置（長孔のある棒）・係止・電磁弁・ドラムスイッチ・配管（働きを図から読み切れない。undetermined）。
// 受梁とシリンダの進み方の割りふり（同時に進む）は、本文「開きながら側からせり出して」から inferred。
export const DOOR_STEP_LINKAGE = {
  /** 軸のピンと吊棒のピンの、踏面からの高さ。 */
  pinHeight: 0.05,
  /** 軸のピンから吊棒のピンまで（踏面に沿って）。 */
  hangerFromPivot: 0.23,
  /** 吊棒の長さ（ピンの中心から中心）。 */
  hangerLength: 0.3,
  /** レール（頭の走る高さ）のレール面上の高さ。床の上面 0.59 の 90 mm 下。 */
  railY: 0.5,
  /** 機構の入る所の床の板の下の面。床の上面から 40 mm（図で、レールは床の面のすぐ下）。 */
  bayCeilingY: 0.55,
  /** 踏段受梁の長さと断面（高さ・幅）。 */
  beam: { length: 0.45, height: 0.04, width: 0.05 },
  /** 踏段受梁案内：しまった軸のピンから内へ outerFromPivot の所から、長さ length。 */
  guide: { outerFromPivot: 0.055, length: 0.26, height: 0.07, width: 0.08 },
  /** シリンダの外径と、頭の箱（枕木の向きの長さ・高さ・幅）、レールの帯の厚さ。 */
  cylinderDiameter: 0.07,
  crosshead: { length: 0.06, height: 0.05, width: 0.04 },
  railThickness: 0.008,
  /** 機構の中心線（シリンダ・レール・受梁）の、吊棒から板の中央への寄り。吊棒と板の金具が、レールの脇を通る分。 */
  mechanismInsetFromRod: 0.07,
} as const;
// 戸口の外板の開口の上の角の半径（側面図の戸の外形の角の見かけ、作者が撮った保存車の写真4・5の戸口の角）。
export const SIDE_DOOR_OUTLINE_TOP_RADIUS = 0.14;
// 車体の壁の厚さ（外板の面から内張りの面まで、2026-11-02）。形式図の平面図で、車体外形の内に
// 同じ太さ（線幅0.36）の線が外形から90 mm に全長通り、戸口で切れる（PDFのvectorで読んだ）。
// 作者が撮った保存車の写真5・7の戸口の抱きの見え方（約95〜105 mm）とも合う。内張りはこの値だけ外板を
// 法線に沿って内へずらした面（deha200Wall.ts）。図を見ながら変えてよい値なので、ここと
// deha200.geometry.json の bodyWallThickness の2か所だけを直す。
export const BODY_WALL_THICKNESS = 0.09;
// 運転台の前の壁の厚さ（2026-11-02、作者と決めた）。平面図の90 mm は車体のいちばん広い高さ（約1.3 m）
// の切り口で、前面窓の高さの壁は分からない。作者が撮った保存車の写真1・7では、前面窓のまわりは「ガラス →
// 灰の見込み → 一段高い額縁 → 壁」で、窓と運転台脇窓の間の柱も細く、側壁のような厚い壁ではない。
// 85 mm は、ガラスの奥行き24 mm ＋ 見込み50 mm ＋ 額縁の浮き11 mm（2026-11-02 の窓枠の見当）から決めた。
// 2026-11-12 に窓枠を写真とスキャンから作り直した（deha200Interior.ts、cab.windowFrame.section）：窓の上は
// 内張りがガラスの面のすぐ裏にあり、外の縦は角の柱を縁で薄くして（cabCornerJambThinning）額縁の
// 裏へ内張りの穴の縁を入れた。
// 運転台脇窓の後ろ（車端から0.6 m）から片開き戸の前の縁（1.2 m）までで、側の BODY_WALL_THICKNESS へ移す。
// 中央の柱（左右の前面窓の間、幅98 mm）は、ガラスの車内側の面までの奥行き（FRONT_GLASS_RECESS ＋
// FRONT_GLASS_THICKNESS）。柱の車内側は、左右の窓の額縁がつながった覆いで隠れる。柱を壁の厚さで奥まで
// 作ると、運転士の眼から右の窓の上へ向かう視線を柱の裏が横切った（cab-view.test.mjs、D-VEH-EYE）。
// 前面窓の上の中心寄りは overWindowDepth（deha200Body.ts の壁の厚さの所）：窓の上の板より外に内張りを収める。
// 窓の下の柱の足のまわりは belowPillarDepth（2026-11-07 のスキャンの壁の面）。
export const CAB_FRONT_WALL = { thickness: 0.085, pillarDepth: 0.024, overWindowDepth: 0.012, belowPillarDepth: 0.056, fromStation: 0.6, toStation: 1.2 } as const;

/**
 * 前面窓と運転台脇窓の間の柱（角の柱）の内張り（2026-11-12 作者「柱の面も違う」「Curve も違う」、2026-12-22 作者「歪んでて全くダメ」）。
 *
 * 形（2026-12-22）：運転台の側の内張りは、脇窓のガラスに平行な1枚の平らな面（CAB_SIDE_PANEL）。その前の端が、半径
 * filletRadiusM の丸みで、前面窓の外の縁の内張り（外板から 壁の厚さ − jambThinningM）へ回り込む。丸みは平らな面に
 * 接し、前面窓の外の縁を通る円弧（高さごとの水平の断面で）。面の式は deha200Interior.ts の cabSideWallTarget。
 *
 * 根拠：2026-11-07 のスキャン（144817）の水平の断面（レール面上 1.33・1.40・1.47・1.55・1.70・1.90 m）で、柱の面は、
 * 前面窓の枠の外の端から、傾きが 6〜4 mm/cm から 0 へ一方に減る1本の弧で、脇窓の枠の手前で平らになる。弧を円とみると
 * 半径は 0.27〜0.39 m（下ほど小さい）。0.3 m は切りのよい値に寄せた（Inferred）。縦の断面（station 0.52・0.75）では、
 * 壁は脇窓のまわりから机の下（レール面上 約 1.15 m）まで、段が 4 mm 以内の1枚の面。
 *
 * 前の形：前面窓の外の縁で 6.5 cm、その後ろで 1.5 cm だけ壁を薄くする量を、曲線（2段の smoothstep、のち 1.5 乗）で
 * つないでいた。脇窓の枠の座（ガラスに平行な面）はメッシュだけを別に寄せていたので、柱の面と座の間に深さ約 1 cm の
 * 溝、机の高さに約 1〜2 cm の段ができ、式（linerHalfWidthAt）から測る机・箱の端とメッシュの壁が合わなかった。
 *
 * jambThinningM：前面窓の外の縁で壁を薄くする量（2026-11-12、窓枠をスキャンの断面で作り直したとき：内張りの穴の縁が
 * 額縁の裏へ入る）。高さは窓の上の桟（topY）から下へ、机の箱の中ほど（bottomY から bottomBlendM でなめらかに戻す）まで。
 * 机の板（1.30〜1.37 m）とその下の箱の上の面（板の 3 cm 下）は、どちらも戻す帯より上にある（帯が机の高さにあると、板と
 * 箱で壁の位置がちがい、板の左の端が箱から浮いて見えた。2026-11-12 作者「すきま」）。左右とも同じ（右はスキャンに
 * 写っていない、Inferred）。
 * 2026-12-23：前面窓の固定の枠の面を室内へ 2.7 cm 下げた（cab.windowFrame.section.reveal2026_12_22）のに合わせて 0.038 にする案は採らなかった：
 * 丸みが縁の点を通るこの式では、縁の点が平らな面の内へ入る高さが出て、机の高さで壁に段ができる。枠の面は、柱の面から前より 2.7 cm 多く立つ。
 */
export const CAB_CORNER_PILLAR = { jambThinningM: 0.065, filletRadiusM: 0.3, bottomY: 0.95, bottomBlendM: 0.25, topY: 2.45, blendM: 0.1 } as const;
/**
 * 運転台の側の内張りの平らな面（2026-12-22）。脇窓の開口の3つの隅（外板の上）を通る面に平行で、そこから seatDepthM
 * だけ室内。脇窓の車内側の枠（cab.sideWindowFrame）の座を兼ねる。seatDepthM は、2026-11-13 から枠が載っていた座の
 * 深さ（枠の外の線までの内張りの、面からの深さの中央の値 87.9 mm）を丸めた値。
 * 枠の外の線（開口の下の辺から sillBelowM 下）より下は、面を傾けたまま延ばさず、まっすぐ下ろす（sillEaseM の間に
 * なめらかに向きを変える）：スキャンの縦の断面（station 0.52）で、壁はレール面上 1.15〜1.33 m で左右に動かない。
 * 後ろは、枠の外の線から rearBlendM の間に、外板を壁の厚さだけずらした面へ戻す。
 */
export const CAB_SIDE_PANEL = { seatDepthM: 0.088, sillBelowM: 0.04, sillEaseM: 0.06, rearBlendM: 0.06 } as const;
const cabSmooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
/** 前面窓のガラスの外の縁の station（下の隅 1.405 m で 0.293、上の隅 2.28 m で 0.611、後退角20度）。下の隅より下はまっすぐ下。 */
export function cabCornerJambStation(y: number) {
  return 0.293 + (Math.max(1.405, Math.min(2.28, y)) - 1.405) * ((0.611 - 0.293) / (2.28 - 1.405));
}
/** 角の柱の形を効かせる高さの帯（0〜1）。 */
export function cabCornerBand(y: number) {
  const { bottomY, bottomBlendM, topY, blendM } = CAB_CORNER_PILLAR;
  return cabSmooth((y - bottomY) / bottomBlendM) * cabSmooth((topY - y) / blendM);
}
/**
 * 前面窓の外の縁（外板の穴の縁。ガラスの縁より数 mm 前から、縁の station まで）で、壁を薄くする量[m]。
 * 縁より後ろは、厚さでなく面の式（cabSideWallTarget）で決める。
 */
export function cabCornerJambThinning(station: number, y: number) {
  const along = station - cabCornerJambStation(y);
  return along > -0.03 && along <= 0 ? CAB_CORNER_PILLAR.jambThinningM * cabCornerBand(y) : 0;
}

/** 車端からの station での壁の厚さ。運転台の前は CAB_FRONT_WALL、そこから側の厚さへなめらかに移す。 */
export function bodyWallThicknessAtStation(station: number) {
  const { thickness, fromStation, toStation } = CAB_FRONT_WALL;
  const t = Math.max(0, Math.min(1, (station - fromStation) / (toStation - fromStation)));
  const smooth = t * t * (3 - 2 * t);
  return thickness + (BODY_WALL_THICKNESS - thickness) * smooth;
}
// 戸口の抱き：深さは壁の厚さ。外の側は外板の塗りが回り込む（作者が撮った保存車の写真5で塗りが約半分）。
export const DOORWAY_REVEAL = { depth: BODY_WALL_THICKNESS, paintedDepth: 0.05 } as const;
// 戸板：平面図の戸口の脇の破線（外形から30 mm と60 mm、開いた戸板の通り道）から、厚さ30 mm、
// 外の面は外板から30 mm 奥。内吊りの戸板は壁の中を走る（作者が撮った保存車の写真2・5で開いた戸板が側窓の奥に見える）。
export const DOOR_LEAF_THICKNESS = 0.03;
export const DOOR_LEAF_OUTER_RECESS = 0.03;
// 壁の3層（外から）：外の層（外板と柱、外の窓）、中の層（戸板の通り道）、内の層（内張りと車内側の窓枠）。
// 根拠（observed）：平面図の戸口の脇の破線（外形から30 mm と60 mm）、保存車の写真5（開いた戸板の外に側窓の
// ガラス）、保存車の写真2（開いた戸板の内に車内側の銀の窓枠）。通り道は、戸板の両側に clearance ずつ広い。値は、ステップの
// 板のまわりのすきま（DOOR_STEP_PANEL.fitGap、3 mm）と同じ考えで置いた（assumed：動きの計算では逃げは要らず、
// 作りの誤差の積み上げで片側 約3 mm。実物の寸法は分からない）。
export const DOOR_LEAF_SLOT = Object.freeze({
  clearance: 0.003,
  from: DOOR_LEAF_OUTER_RECESS - 0.003,
  to: DOOR_LEAF_OUTER_RECESS + DOOR_LEAF_THICKNESS + 0.003,
});
// 戸口の床は、戸の下まで平らに続く。室内に固定のステップは無い（守谷之男「玉電200形 その技術」p.131–132：
// 卵形の断面は床より下で内へ絞られ、室内に固定のステップを置くと場所を取り、張殻の構成も崩れるので、
// 車体からせり出すステップにした）。保存車の 2026-11-07 のスキャンでも、運転台の脇の戸口の床は戸まで平ら。
// 2026-11-02〜11-12 は、形式図の平面図の戸口の内の縞（外形から255〜440 mm、deha200.geometry.json の
// doorStepRiserFromPlanOutline）を室内の踏段の井戸と読んで作っていた。その読みは誤り。縞が何かは undetermined。
// 塗り分け（2026-10-10、REF-VEH-FRONT-PAINT-TRACE）：形式図の正面図の点線をPDFのvector
// のまま採取し直した。窓の下の境界は側面の端で1.31 m（側面図の窓下の線も1.312 m）、
// 腰の下の境界は0.59 m（正面図の一点鎖線と側面図の長い破線、どちらも0.59 m）。
// 旧値（1.28 m・0.72 m）は縮小ラスタの読みだった。保存車スキャンの帯の上端1.33 mとも合う。
export const FRONT_PAINT_SPLIT_Y = 1.31;
export const FRONT_LOWER_GREEN_Y = 0.59;
// 前面のクリームのローブの輪郭（右側、x: 車体中心からの横距離、y: レール面上の高さ）。
// どちらの表も合流点（左右のローブの内側の縁が最も中心へ寄る点）から始まる。
// LOWER: 合流点から外へ下る大きな弧を経て、側面まで0.59 mの水平線。
// UPPER: 合流点から行先板の後ろへ上る弧（図では行先板の下端1.165 mまで。板の後ろの2点は
// 図に無く、弧を滑らかに延ばした補間）、窓の下の境界（中央寄りが低く、x 0.65で最も高い）。
// 値は REF-VEH-FRONT-PAINT-TRACE の採取点から選んだ（testが一致を検査する）。
export const FRONT_CREAM_LOWER_OUTLINE = Object.freeze([
  [0.0233, 1.0122], [0.0244, 0.99], [0.0254, 0.9804], [0.0265, 0.973], [0.0297, 0.9561],
  [0.0317, 0.9487], [0.035, 0.9391], [0.0413, 0.9232], [0.0456, 0.9116], [0.0487, 0.9074],
  [0.054, 0.8989], [0.0593, 0.8904], [0.0646, 0.883], [0.0699, 0.8777], [0.0741, 0.8714],
  [0.0794, 0.8661], [0.1038, 0.8406], [0.1271, 0.8184], [0.1461, 0.8004], [0.1673, 0.7835],
  [0.2361, 0.7326], [0.2679, 0.7136], [0.2859, 0.703], [0.3039, 0.6924], [0.3272, 0.6797],
  [0.3473, 0.6702], [0.3674, 0.6617], [0.4013, 0.6469], [0.4215, 0.6394], [0.4416, 0.6331],
  [0.467, 0.6246], [0.4871, 0.6193], [0.5083, 0.614], [0.5549, 0.6045], [0.5866, 0.5992],
  [0.6078, 0.596], [0.6248, 0.5939], [0.6502, 0.5918],
  // 水平部（一点鎖線、刻みの位置は0.5897〜0.5929 mで揺れる）は0.59 mの直線にする。
  [0.72, 0.59], [0.85, 0.59], [0.989, 0.59],
] as const);
export const FRONT_CREAM_UPPER_OUTLINE = Object.freeze([
  [0.0233, 1.0122], [0.0244, 1.0217], [0.0254, 1.0291], [0.0265, 1.0365], [0.0275, 1.0418],
  [0.0286, 1.0461], [0.0297, 1.0514], [0.0307, 1.0556], [0.0317, 1.0598], [0.0328, 1.0651],
  [0.035, 1.0704], [0.0371, 1.0768], [0.0456, 1.0927], [0.0477, 1.1001], [0.0508, 1.1043],
  [0.054, 1.1085], [0.0625, 1.1213], [0.0656, 1.1255], [0.0688, 1.1297], [0.0741, 1.1361],
  [0.0805, 1.1424], [0.0858, 1.1477], [0.0911, 1.153], [0.0974, 1.1573], [0.1038, 1.1626],
  [0.108, 1.1668], [0.14, 1.215], [0.19, 1.26], [0.252, 1.2917], [0.2902, 1.2917],
  [0.3653, 1.2981], [0.3738, 1.3023], [0.3971, 1.3076], [0.4193, 1.3129], [0.4532, 1.3203],
  [0.4797, 1.3246], [0.503, 1.3277], [0.5252, 1.3299], [0.6523, 1.3352], [0.7666, 1.3246],
  [0.7846, 1.3214], [0.8005, 1.3193], [0.8196, 1.3161], [0.8535, 1.3129], [0.8641, 1.3108],
  [0.8926, 1.3097], [1.1225, 1.3097],
] as const);
// 内側の弧の補間2点（板の後ろ）。testがtraceとの照合から除外する。
export const FRONT_CREAM_UPPER_INTERPOLATED = Object.freeze([[0.14, 1.215], [0.19, 1.26]] as const);
// 正面図の点線枠のvector（REF-VEH-FRONT-PAINT-TRACE、2026-10-10）。旧値1.18 m・0.72×0.20 mは縮小ラスタの読み。
export const FRONT_DESTINATION_BOARD = Object.freeze({ centerX: 0, centerY: 1.255, width: 0.682, height: 0.174 });
// Negative model X appears on the viewer's right in the leading orthographic
// elevation. The small board and fleet number both belong on that side.
// 「連結2人のり」板は正面図に無い。2026-10-20、1969年のSassy 0070（206号を真正面から）で
// 主行先板との比から読み直した：幅は主行先板の0.52倍（0.355 m）、高さ0.13 m、主行先板との
// 隙間約27 mm、**下端を主行先板にそろえる**。旧値（0.34×0.15 m、上端そろえ）は保存車の
// 作者が撮った保存車の写真4による値で、1969年の状態ではない。
export const FRONT_CONNECTION_BOARD = Object.freeze({ centerX: -0.546, centerY: 1.233, width: 0.355, height: 0.13 });
// 正面の車番（2026-10-20）。形式図の正面図の「201」は中心から0.32 m・高さ2.54 m。1969年の
// Sassy 0070・0110では、右上の標識灯の中心までの0.63倍の位置（0.40 m）で、高さは標識灯と
// 窓の上端の間の約半分（2.54 m、図と一致）。横は写真、高さは図と写真による。字の高さは
// 図の「201」（0.135 m）、並びの幅はSassy 0070（約0.27 m）。旧値（0.52 m・2.7 m）は標識灯の
// 高さに浮いていた。
// 2026-10-22、字の高さを0.135 mから0.10 mへ。字を写真どおり横に広い形にすると、図の「201」の
// 高さのままでは並びの幅が約0.37 mになり、Sassy 0070の約0.27 mを超える。図の「201」は製図の
// 文字で、字の大きさの根拠としては写真（並びの幅）を採る。Sassy 0070の並びは見かけで高さの約3.4倍
// （額が後ろへ傾くぶん縦が縮む）で、0.10 mで幅0.28 m・約2.8倍。
export const FRONT_FLEET_NUMBER = Object.freeze({ centerX: -0.4, centerY: 2.54, letterHeight: 0.1 });
export const FRONT_FLEET_NUMBER_CENTER_X = FRONT_FLEET_NUMBER.centerX;
// 前面の灯の筒と取手・蓋・ワイパー（2026-10-22、作者指摘「下側のライトの土台が無い」「前面の
// 取手などに無いものがある」）。位置と大きさは形式図の正面図（1200 dpiで走査、尾灯の中心
// ±0.752 m・0.743 m と主行先板の中心1.255 mで較正、2.107 mm/px）、筒の奥行きは側面図
// （590 mmの寸法線で較正、2.88 mm/px）。どれも1969年のSassy 0070（206号を真正面から）で
// 在ることと形を確かめた。x は向かって右を正（運転台の側）とした車体中心からの距離。
export const FRONT_FITTINGS = Object.freeze({
  // 灯の筒（側面図の「D」の形）：前の面は立った平面で、後ろは丸く外板へ入る。正面図で外の輪
  // 0.179 m・内の輪0.122〜0.127 m（径）。筒の長さは側面図で裾0.22 m・額0.19 m。Sassy 0070では
  // 外の輪にねじが並ぶ太い縁、内の輪、暗い丸いレンズ。
  lampPod: Object.freeze({ radius: 0.09, innerRingRadius: 0.062, lowerLength: 0.22, upperLength: 0.19 }),
  // 額の取手：前照灯の両脇、標識灯の高さ。内の端は前照灯の縁に接する（Sassy 0070・0129）。
  // Sassy 0070では正面から脚が高さ約0.04 mの「コ」に見える。額は上を向いて傾くので、脚は他の
  // 取手より長い（側面図の屋根肩の取手の脚も約0.07 m）。
  foreheadHandle: Object.freeze({ x: 0.295, y: 2.68, width: 0.19, standoff: 0.075 }),
  // 主行先板の下の取手（Sassy 0070で板の下の左右に1本ずつ）。
  boardHandle: Object.freeze({ x: 0.206, y: 1.044, width: 0.158 }),
  // 尾灯の上の取手（旧実装の「雨よけ」。Sassy 0070では脚を外板へ曲げ込んだ丸棒）。
  lampHandle: Object.freeze({ y: 0.855, width: 0.206 }),
  // 中央柱の縦の取手（正面図、Sassy 0070の窓の間の「1」）。
  pillarHandle: Object.freeze({ y: 1.893, length: 0.158 }),
  // 裾の中央の蓋（正面図の角の丸い四角とU字の取手、Sassy 0070）。
  lowerLid: Object.freeze({ y: 0.612, size: 0.147 }),
  // ワイパーは運転台の側の窓だけ（正面図、Sassy 0070・0129）。軸は窓の上。止めた位置では腕と刃が軸から
  // 1本の半径のように重なって、ほぼ真下（少し外へ）へ窓の高さの約45%まで垂れる（作者が撮った保存車の写真1・4、
  // 2026-10-25 作者指摘）。初版は刃を窓の外の縁に沿わせ、腕と刃が2本に分かれて見えていた。
  wiper: Object.freeze({ pivotX: 0.643, pivotY: 2.456, tip: { x: 0.678, y: 1.91 }, bladeFrom: 0.3 }),
  // 屋根肩の取手（2026-10-25）：形式図の側面図に、標識灯の後ろの屋根肩へ「⊓」の取手が上下2段（上の段が
  // 少し後ろ）、正面図にもその高さに左右各2つの取手が端から見える。作者が撮った保存車の写真4でも右の標識灯の後ろの
  // 屋根肩に前後へ長い取手がある。側面図（1400 dpi、標識灯の面＝車端から0.61 mで位置合わせ、1.85 mm/px）。
  shoulderHandles: Object.freeze([
    Object.freeze({ y: 2.83, fromStation: 1.12, toStation: 1.31 }),
    Object.freeze({ y: 2.99, fromStation: 1.17, toStation: 1.35 }),
  ]),
  shoulderHandleStandoff: 0.075,
  /** 取手の丸棒の半径と、外板から棒までの高さ。 */
  handleBarRadius: 0.011,
  handleStandoff: 0.055,
  // 前照灯（2026-10-23、作者指摘「前面の一灯のディテール、突起量」）。正面図のvector（外の輪
  // r 0.178 m・レンズの輪 r 0.146 m、中心2.868 m）。側面図では、面が車端から0.42 m後ろに立ち、
  // 筒の上端（3.046 m、車体の頂と同じ高さ）がそのまま水平に後ろへ続いて屋根の頂へ入る。
  // 保存車のカラー写真でも、車体と同じ緑の筒が額から突き出て屋根へ続く。筒の後ろの端は、
  // 外板の頂が3.04 mに達する位置（車端から約1.39 m）の少し先。
  headlamp: Object.freeze({ y: 2.868, radius: 0.178, lensRadius: 0.146, faceStationFromTip: 0.42, housingEndStationFromTip: 1.5 }),
  // 額の屋根の色の範囲（正面図の一点鎖線、vectorで採取）。前照灯の中ほどの高さの脇から標識灯の
  // 下へ弧で下り、その外は2.574 mの水平。保存車のカラー写真でも、前照灯の後ろの屋根の色が
  // 標識灯のところまで額へ下りる。点は [x, y]（向かって右、左右対称）。後ろの端はルーバーの前端。
  foreheadRoofCap: Object.freeze({
    boundary: Object.freeze([
      [0.18, 2.866], [0.216, 2.807], [0.26, 2.758], [0.31, 2.716], [0.35, 2.695], [0.39, 2.672],
      [0.43, 2.652], [0.49, 2.629], [0.6, 2.595], [0.7, 2.576], [0.72, 2.574],
    ] as const),
    rearStationFromTip: 1.8,
  }),
});
// 側面の車番と社紋（2026-10-20、形式図の側面図の字の位置。Sassy 0104・0117・0129と一致）。
// 形式図の側面（片開き戸のある側）では、第2車体の両開き戸の先の1枚窓と2枚組の間に車番、
// 第1車体の2枚組と2枚組の間に「T.K.K.」。反対側は連接中心まわりの180°回転で入れ替わる
// （Sassy 0129で第1車体に車番）。字の高さ0.174 m、中心はレール上1.10 m（腰のクリーム帯）。
export const SIDE_MARKINGS = Object.freeze({
  centerY: 1.103,
  letterHeight: 0.174,
  carNumberStationFromTip: 4.73,
  monogramStationFromTip: 4.6,
});
export const CAB_QUARTER_GLASS_RECESS = 0.006;
export const CAB_QUARTER_GLASS_THICKNESS = 0.01;

// D-VEH-EYE is expressed in the complete articulated vehicle coordinate
// system: -Z is the Shibuya -> Sangen-jaya running direction, +Y is up and
// one unit is one metre.  It sits behind the leading windscreen, inside the
// cab rather than ahead of the vehicle as the prototype camera did. The eye
// height is 1.65 m above rail level, matching the requested human-scale view.
// 2026-10-09、x を −0.28 から −0.48 へ（作者承認）。作者が撮った保存車の写真1・7とスキャンで、
// 片隅運転台の仕切のパイプ枠は x −0.40〜−0.04 に車体の横向きに立ち、運転士は
// その左、主幹制御器とブレーキ弁の間に立つ。
// 2026-10-09 再指摘で z を −9.05 から −9.55（前面先端からstation 0.95）へ。仕切の
// パイプ枠（スキャンでstation約1.0）は運転士より後ろにあり、運転中の前方視界には
// 入らない。運転士は主幹制御器（station 0.65）のすぐ後ろに立つ。
// 2026-10-10 作者指摘で y を 1.65 から 2.20 m へ。1.65 mは床（0.67 m）から0.98 mで座った
// 高さだった。玉電の運転士は立って運転した（作者が撮った保存車の写真7、運転台に腰掛けが無い）ので、
// 当時の成人男性（身長約1.65 m）が立ったときの目の高さ（床から約1.53 m）にする。
// 2026-10-24、床を形式図の590 mm（扉の下の縁）へ下げたので、y を 2.20 から 2.12 へ
// （床から1.53 mのまま。作者判断）。
export const D_VEH_EYE = Object.freeze({ x: -0.48, y: 2.12, z: -9.55 });
export const CAB_CLEAR_VOLUME = Object.freeze({
  nearZ: -9,
  farZ: -10.62,
  halfWidthNear: 0.34,
  halfWidthFar: 0.78,
  bottomY: 1.36,
  topY: 2.62,
});

export const CANONICAL_VEHICLE_VIEWS = Object.freeze([
  "front",
  "rear",
  "left-side",
  "right-side",
  "left-15",
  "left-30",
  "right-15",
  "right-30",
  "roof",
] as const);

export type FrontPoint = { x: number; y: number };
export type FrontPoint3 = FrontPoint & { z: number };
export type CabQuarterPoint = { inset: number; y: number };

export function isCabEyeInsideVehicle() {
  const halfLength = 10.5;
  return Math.abs(D_VEH_EYE.x) < bodySideXAt(D_VEH_EYE.y)
    && D_VEH_EYE.y > BODY_SECTION_BOTTOM_Y
    && D_VEH_EYE.y < BODY_SECTION_TOP_Y
    && Math.abs(D_VEH_EYE.z) < halfLength;
}

export function bodyWindowChordXAt(y: number) {
  const lowerY = 1.48;
  const upperY = 2.62;
  const t = Math.max(0, Math.min(1, (y - lowerY) / (upperY - lowerY)));
  const lowerX = bodySectionSideXAt(lowerY);
  const upperX = bodySectionSideXAt(upperY);
  return lowerX + (upperX - lowerX) * t;
}

function bodySectionBasis(index: number, degree: number, parameter: number, knots: readonly number[]): number {
  if (degree === 0) {
    if (parameter === 1) return index === BODY_SECTION_CONTROL_POINTS.length - 1 ? 1 : 0;
    return knots[index] <= parameter && parameter < knots[index + 1] ? 1 : 0;
  }
  const firstSpan = knots[index + degree] - knots[index];
  const secondSpan = knots[index + degree + 1] - knots[index + 1];
  const first = firstSpan > 0
    ? ((parameter - knots[index]) / firstSpan) * bodySectionBasis(index, degree - 1, parameter, knots)
    : 0;
  const second = secondSpan > 0
    ? ((knots[index + degree + 1] - parameter) / secondSpan) * bodySectionBasis(index + 1, degree - 1, parameter, knots)
    : 0;
  return first + second;
}

export function bodySectionHalfPointAt(parameter: number) {
  const degree = 3;
  const clamped = Math.max(0, Math.min(1, parameter));
  const knots = [0, 0, 0, 0, ...BODY_SECTION_INTERIOR_KNOTS, 1, 1, 1, 1];
  return BODY_SECTION_CONTROL_POINTS.reduce((point, control, index) => {
    const weight = bodySectionBasis(index, degree, clamped, knots);
    return { x: point.x + control[0] * weight, y: point.y + control[1] * weight };
  }, { x: 0, y: 0 });
}

const BODY_SECTION_LOOKUP = Array.from({ length: 1025 }, (_, index) => bodySectionHalfPointAt(index / 1024));

// 平面図の絞り。REF-VEH-MASTER-001の平面図は、車体外形が車端側で
// 狭く、後方へ向かって全幅2300 mmまで直線的に広がることを示す。
// `scripts/trace-plan-taper.py` がPDFのvector pathから採取した実測profileが
// `reference/annotations/REF-VEH-PLAN-TAPER-TRACE.json` にあり、下の3値はその
// 最小二乗fitである（残差RMS 0.08 mm、最大0.18 mm。絞りは曲線ではなく直線）。
// 車端から約600 mmまでは平面図R2000のノーズ隅の丸みで、直線の絞りとは別の形状
// なのでここでは凍結する。ノーズ帽の正しい平面形は外板の面定義待ち。
export const BODY_MAX_HALF_WIDTH = BODY_SECTION_LOOKUP.reduce((max, point) => Math.max(max, point.x), 0);
// 断面がいちばん広い高さ（平面図の外形はこの高さの外板）。
export const BODY_MAX_HALF_WIDTH_Y = BODY_SECTION_LOOKUP.reduce((best, point) => (point.x > best.x ? point : best)).y;
// fitを外挿して半幅が全幅に達するstation。採取envelopeは3475 mmで1148.1 mm、
// 3600 mmで1150.0 mmと、最後の数十mmが定数へ滑らかに入るため、端点を直接読むより
// 直線の外挿の方が全区間の一致がよい（下の各点で0.2 mm以内）。
export const PLAN_TAPER_END_STATION = 3.54;
export const PLAN_TAPER_START_STATION = 0.6;

// ノーズ隅（平面図R2000）の平面輪郭。station[mm] -> 半幅[mm]。
// REF-VEH-PLAN-TAPER-TRACE の profile から車端0〜600 mm区間をそのまま採った表で、
// 値の正本はその annotation 側にある（testが一致を検査する）。
// 前はこの区間を「ノーズ帽」として凍結していたが、切ったstationで平面
// 輪郭がまだ曲がっているため、そこで深さを0に強制すると法線の落ち込みが急に
// なり稜線が出る。この表を面定義へ組み込み、区間の切れ目を無くした。
export const PLAN_CAP_PROFILE = Object.freeze([
  [0, 229.5], [25, 388.8], [50, 483.1], [75, 576.3], [100, 637.7], [125, 728.6],
  [150, 778.9], [175, 821.8], [200, 861.9], [225, 896.2], [250, 916.5], [275, 933.0],
  [300, 963.6], [325, 977.6], [350, 990.6], [375, 1011.5], [400, 1023.8], [425, 1032.9],
  [450, 1040.9], [475, 1047.8], [500, 1053.6], [525, 1058.3], [550, 1061.9], [575, 1064.2],
  [600, 1067.7],
] as const);
export const PLAN_TAPER_SLOPE = 0.027959;

/**
 * 車端(D-VEH-END)からstation[m]における平面図の半幅[m]。
 * 0〜0.6 mはノーズ隅のtrace表、0.6 m以降は直線の絞り。両者は0.6 mで連続する。
 */
export function bodyPlanHalfWidthAtStation(station: number) {
  if (station >= PLAN_TAPER_END_STATION) return BODY_MAX_HALF_WIDTH;
  if (station > PLAN_TAPER_START_STATION) {
    return BODY_MAX_HALF_WIDTH - PLAN_TAPER_SLOPE * (PLAN_TAPER_END_STATION - station);
  }
  const stationMm = Math.max(0, station) * 1000;
  const table = PLAN_CAP_PROFILE;
  for (let index = 1; index < table.length; index += 1) {
    if (stationMm <= table[index][0]) {
      const [x0, y0] = table[index - 1];
      const [x1, y1] = table[index];
      return (y0 + ((y1 - y0) * (stationMm - x0)) / (x1 - x0)) / 1000;
    }
  }
  return table[table.length - 1][1] / 1000;
}

/** 直線の絞りが始まる所の半幅[m]。 */
const PLAN_TAPER_START_HALF_WIDTH = BODY_MAX_HALF_WIDTH - PLAN_TAPER_SLOPE * (PLAN_TAPER_END_STATION - PLAN_TAPER_START_STATION);

/**
 * 上の逆関数。半幅[m]からstation[m]を返す。単調増加なので一意に決まる。
 *
 * 上の関数は区分的に直線（trace表の線形補間と、直線の絞り）なので、区間ごとに
 * 直接解く。2026-10-04まで二分法（40回）で解いていたが、外板の頂点ごとに何度も
 * 呼ばれ、先頭部1つの生成に約0.3秒かかっていた。値の差は二分法の
 * 打ち切り誤差（3.54 m / 2^40 ≒ 3e-12 m）以下。
 */
export function planStationAtHalfWidth(halfWidth: number) {
  const target = Math.max(0, Math.min(BODY_MAX_HALF_WIDTH, halfWidth));
  if (target >= BODY_MAX_HALF_WIDTH) return PLAN_TAPER_END_STATION;
  if (target > PLAN_TAPER_START_HALF_WIDTH) {
    return Math.max(PLAN_TAPER_START_STATION, PLAN_TAPER_END_STATION - (BODY_MAX_HALF_WIDTH - target) / PLAN_TAPER_SLOPE);
  }
  const targetMm = target * 1000;
  const table = PLAN_CAP_PROFILE;
  if (targetMm <= table[0][1]) return 0;
  if (targetMm > table[table.length - 1][1]) return PLAN_TAPER_START_STATION;
  // 半幅は後ろほど広いので、二分して「初めて target 以上になる点」を探す（電車1両で何百万回も呼ばれる）。
  let low = 0;
  let index = table.length - 1;
  while (index - low > 1) {
    const middle = (low + index) >> 1;
    if (targetMm <= table[middle][1]) index = middle;
    else low = middle;
  }
  const before = table[index - 1];
  const after = table[index];
  return (before[0] + ((after[0] - before[0]) * (targetMm - before[1])) / (after[1] - before[1])) / 1000;
}

/**
 * 平面の輪郭の表（PLAN_CAP_PROFILE）の、車端から 200〜600 mm をならした値[mm]（25 mm ごと）。
 * 表は図面（1/100）を 25 mm ごとに読んだ点で、隣どうしの増え方が 20.3・16.5・30.6・14.0・13.0・20.9・12.3 mm と
 * 波打つ（読み取りのぶれ。図面の上で 0.05 mm ほど）。角の丸みは外へふくらむ1本の曲線なので、増え方は後ろほど
 * 小さくなるはず。ならした値は、増え方が後ろほど小さくなる（上に凸）という条件の中で、表にいちばん近い線
 * （最小二乗。増え方の変わり方にも弱い重み）。表との差は最大 5.5 mm（車端から 275 mm）。両端（200・600 mm）は表のまま。
 * 外板はこの表のまま（外形は別に見直す）。使うのは運転台の内張りだけ：外板を壁の厚さだけずらした面
 * のままの所（前面窓の外の縁の内張りの点と、机の箱の下の方の壁）で、外板の波を内張りに写さない。角の柱から脇窓の
 * 後ろまでの壁は、外板からでなく面の式で置く（CAB_CORNER_PILLAR・CAB_SIDE_PANEL）ので、この表は効かない。
 */
const PLAN_CAP_FAIRED_FROM_MM = 200;
const PLAN_CAP_FAIRED = Object.freeze([
  861.9, 891.9, 916.7, 938.5, 959.0, 977.4, 994.1, 1009.6, 1022.8, 1033.2, 1041.4, 1048.0, 1053.5, 1058.0, 1061.7, 1064.8, 1067.7,
]);
const PLAN_CAP_STEP_MM = 25;

/**
 * 外板の半幅 halfWidth[m] の所で、平面の輪郭の表が、ならした線よりどれだけ外にあるか（lateral[m]、内なら負）と、
 * ならした線の傾き（半幅の増え方 ÷ station の進み）。ならした線は、点の間を3次の曲線でつなぐ（点で傾きが折れない）。
 */
export function planCapTraceWave(halfWidth: number) {
  const stationMm = planStationAtHalfWidth(Math.abs(halfWidth)) * 1000;
  const table = PLAN_CAP_FAIRED;
  const last = table.length - 1;
  const position = (stationMm - PLAN_CAP_FAIRED_FROM_MM) / PLAN_CAP_STEP_MM;
  if (position <= 0 || position >= last) return { lateral: 0, slope: 0 };
  const index = Math.min(last - 1, Math.floor(position));
  const t = position - index;
  const tangent = (i: number) => (table[Math.min(last, i + 1)] - table[Math.max(0, i - 1)]) / (Math.min(last, i + 1) - Math.max(0, i - 1));
  const [p0, p1, m0, m1] = [table[index], table[index + 1], tangent(index), tangent(index + 1)];
  const faired = (2 * t ** 3 - 3 * t ** 2 + 1) * p0 + (t ** 3 - 2 * t ** 2 + t) * m0 + (-2 * t ** 3 + 3 * t ** 2) * p1 + (t ** 3 - t ** 2) * m1;
  const slope = ((6 * t ** 2 - 6 * t) * p0 + (3 * t ** 2 - 4 * t + 1) * m0 + (-6 * t ** 2 + 6 * t) * p1 + (3 * t ** 2 - 2 * t) * m1) / PLAN_CAP_STEP_MM;
  return { lateral: Math.abs(halfWidth) - faired / 1000, slope };
}

/**
 * 運転台の内張りを、外板の表の波（planCapTraceWave）だけ内へ寄せる量[m]（lateral）。前面窓の外の縁より外
 * （角の柱と、その後ろの壁）、天井の弧の下だけ。前面窓の中は、窓の面から測って作るので掛けない。
 */
export function cabLinerFairing(halfWidth: number, y: number) {
  const smooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
  // 0.895 は前面窓の外の縁（deha200Body.ts の FRONT_WINDOW_OUTER_EDGE_X）。
  const weight = smooth((Math.abs(halfWidth) - 0.895) / 0.02) * smooth((2.3 - y) / 0.1);
  if (weight <= 0) return { lateral: 0, slope: 0 };
  // 表は車体のいちばん広い高さの半幅。高さ y の半幅は、断面の幅の比（bodySideXAt(y) ÷ BODY_MAX_HALF_WIDTH）だけ狭い。
  const scale = bodySideXAt(y) / BODY_MAX_HALF_WIDTH;
  if (scale <= 1e-6) return { lateral: 0, slope: 0 };
  const wave = planCapTraceWave(Math.abs(halfWidth) / scale);
  return { lateral: wave.lateral * scale * weight, slope: wave.slope * scale };
}

/** 中心線が高さyで車端からどれだけ後退しているか[m]。側面図traceで検証済み。 */
export function noseSideStationAt(y: number) {
  return NOSE_LOWER_RADIUS - noseCenterDepthAt(y);
}

/**
 * 外板の一点が車端からどれだけ後退しているか[m]。
 *
 * lateral = |x| / その高さの断面半幅。0が中心線、1が車体側面。
 *
 *   station(lateral, y) = 中心線profile(y) * falloff(lateral)
 *                       + 平面輪郭のstation(lateral)
 *
 * 三つの拘束を同時に満たす:
 *   lateral=0        -> 中心線profileそのもの（側面図traceと一致）
 *   最前高さ         -> 平面輪郭そのもの（平面図traceと一致。中心線profileが
 *                       そこで0なので第1項が消える）
 *   lateral=1        -> 絞り終端 3540 mm の一定値。ここで平坦区間へ平面で継ぐ
 *
 * falloffはlateral=1で値も傾きも0になる形を選ぶ。これで継ぎ目が平面になり、
 * かつ平面輪郭の傾きが緩い位置で継ぐので、旧実装の稜線の原因（輪郭がまだ
 * 曲がっているstation 950で切り、そこで深さを0に強制していた）が無くなる。
 */
export function bodySurfaceStationAt(lateral: number, y: number) {
  return bodySurfaceStationFrom(lateral, noseSideStationAt(y));
}

/** 上と同じ。高さが同じ点を続けて求めるときに、高さだけで決まる `noseSideStationAt(y)` を先に1度だけ求めて渡す。 */
export function bodySurfaceStationFrom(lateral: number, noseSideStation: number) {
  const clamped = Math.max(0, Math.min(1, lateral));
  const planStation = planStationAtHalfWidth(clamped * BODY_MAX_HALF_WIDTH);
  // falloffはλではなく平面輪郭の進み具合uで測る。λで測ると、車端の前面
  // （半幅229.5 mmまで、平面輪郭がまだstation 0）でfalloffだけが落ちて張り出しが
  // 増え、前へ膨らむ偽の凸ができる。uなら前面区間でu=0のままなので起きない。
  const u = planStation / PLAN_TAPER_END_STATION;
  return noseSideStation * (1 - u) ** 2 + planStation;
}

/** 同じstationでの横断面の横方向scale。1.0が全幅。 */
export function bodyPlanScaleAtStation(station: number) {
  return bodyPlanHalfWidthAtStation(station) / BODY_MAX_HALF_WIDTH;
}

function bodySectionSideXAt(y: number) {
  if (y >= BODY_SECTION_TOP_Y) return 0;
  if (y <= BODY_SECTION_BOTTOM_Y) return BODY_SECTION_CONTROL_POINTS[BODY_SECTION_CONTROL_POINTS.length - 1][0];
  let low = 0;
  let high = BODY_SECTION_LOOKUP.length - 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (BODY_SECTION_LOOKUP[middle].y > y) low = middle;
    else high = middle;
  }
  const upper = BODY_SECTION_LOOKUP[low];
  const lower = BODY_SECTION_LOOKUP[high];
  const span = upper.y - lower.y;
  const progress = span > 1e-12 ? (upper.y - y) / span : 0;
  return upper.x + (lower.x - upper.x) * progress;
}

export function eggSectionPoint(theta: number) {
  const turn = ((Math.PI / 2 - theta) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  const perimeter = turn / (Math.PI * 2);
  const rightSide = perimeter <= 0.5;
  const parameter = rightSide ? perimeter * 2 : (1 - perimeter) * 2;
  const point = bodySectionHalfPointAt(parameter);
  return { x: (rightSide ? 1 : -1) * point.x, y: point.y };
}

export function bodySideXAt(y: number) {
  return bodySectionSideXAt(y);
}

export function bodyRoofYAtX(x: number) {
  const target = Math.abs(x);
  if (target <= 1e-9) return BODY_SECTION_TOP_Y;
  let lowerY = 1.9;
  let upperY = BODY_SECTION_TOP_Y;
  if (target >= bodySectionSideXAt(lowerY)) return lowerY;
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const middleY = (lowerY + upperY) / 2;
    if (bodySectionSideXAt(middleY) > target) lowerY = middleY;
    else upperY = middleY;
  }
  return (lowerY + upperY) / 2;
}

export function smoothstep(edge0: number, edge1: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** `noseCenterDepthAt` の、高さによらない値。 */
const NOSE_DEPTH = (() => {
  const rake = FRONT_WINDOW_REARWARD_RAKE_DEGREES * Math.PI / 180;
  const lowerCenterY = BODY_SECTION_BOTTOM_Y + NOSE_LOWER_RADIUS;
  const lowerJoinY = lowerCenterY + NOSE_LOWER_RADIUS * Math.sin(rake);
  const lowerJoinDepth = NOSE_LOWER_RADIUS * Math.cos(rake);
  // The side drawing carries the straight 20-degree windscreen datum into a
  // compound forehead: R500 is the entry fillet and R2000 is the broad upper
  // arc. The previous R2000 -> R500 order was the reverse of the dimension
  // leaders in the drawing and suppressed the characteristic rounded head.
  const foreheadStartY = FOREHEAD_ARC_START_Y;
  const foreheadRise = BODY_SECTION_TOP_Y - foreheadStartY;
  const transitionSine = (foreheadRise - FOREHEAD_UPPER_RADIUS + FOREHEAD_LOWER_RADIUS * Math.sin(rake))
    / (FOREHEAD_LOWER_RADIUS - FOREHEAD_UPPER_RADIUS);
  const transitionAngle = Math.asin(Math.max(-1, Math.min(1, transitionSine)));
  const foreheadStartDepth = lowerJoinDepth - Math.tan(rake) * (foreheadStartY - lowerJoinY);
  const transitionY = foreheadStartY
    + FOREHEAD_LOWER_RADIUS * (Math.sin(transitionAngle) - Math.sin(rake));
  const transitionDepth = foreheadStartDepth
    + FOREHEAD_LOWER_RADIUS * (Math.cos(transitionAngle) - Math.cos(rake));
  return { rake, lowerCenterY, lowerJoinY, lowerJoinDepth, foreheadStartY, transitionAngle, foreheadStartDepth, transitionY, transitionDepth };
})();

export function noseCenterDepthAt(y: number) {
  const { rake, lowerCenterY, lowerJoinY, lowerJoinDepth, foreheadStartY, transitionAngle, foreheadStartDepth, transitionY, transitionDepth } = NOSE_DEPTH;
  if (y <= lowerJoinY) {
    const offset = Math.max(-NOSE_LOWER_RADIUS, Math.min(NOSE_LOWER_RADIUS, y - lowerCenterY));
    return Math.sqrt(Math.max(0, NOSE_LOWER_RADIUS ** 2 - offset ** 2));
  }
  if (y < foreheadStartY) {
    return lowerJoinDepth - Math.tan(rake) * (y - lowerJoinY);
  }
  if (y <= transitionY) {
    const sine = Math.sin(rake) + (y - foreheadStartY) / FOREHEAD_LOWER_RADIUS;
    const angle = Math.asin(Math.max(-1, Math.min(1, sine)));
    return foreheadStartDepth + FOREHEAD_LOWER_RADIUS * (Math.cos(angle) - Math.cos(rake));
  }
  if (y < BODY_SECTION_TOP_Y) {
    const sine = Math.sin(transitionAngle) + (y - transitionY) / FOREHEAD_UPPER_RADIUS;
    const angle = Math.asin(Math.max(-1, Math.min(1, sine)));
    return transitionDepth + FOREHEAD_UPPER_RADIUS * (Math.cos(angle) - Math.cos(transitionAngle));
  }
  return transitionDepth - FOREHEAD_UPPER_RADIUS * Math.cos(transitionAngle);
}

export function noseBoundaryDepthAt(y: number) {
  const foreheadStartY = FOREHEAD_ARC_START_Y;
  if (y <= foreheadStartY) return 0;
  const roofDepth = noseCenterDepthAt(BODY_SECTION_TOP_Y);
  return roofDepth * smoothstep(foreheadStartY, BODY_SECTION_TOP_Y, y);
}

export function frontPaneDepthAt(x: number, y: number) {
  // Each side is a true plane. Math.abs(x) makes the pair meet in a V on D-VEH-CL.
  // The side elevation explicitly gives a 20-degree rearward rake. The plan
  // view does not print the V-angle, but its 900 mm pane segment resolves to a
  // 24.5-degree half-angle when the centre and outer endpoints are traced.
  return FRONT_WINDOW_PLANE_CENTER_DEPTH
    - Math.abs(x) * Math.tan(FRONT_V_HALF_ANGLE_DEGREES * Math.PI / 180)
    - (y - FRONT_WINDOW_CENTER_Y) * Math.tan(FRONT_WINDOW_REARWARD_RAKE_DEGREES * Math.PI / 180);
}

export function frontWindowPlaneNormal(side: -1 | 1) {
  const x = side * Math.tan(FRONT_V_HALF_ANGLE_DEGREES * Math.PI / 180);
  const y = Math.tan(FRONT_WINDOW_REARWARD_RAKE_DEGREES * Math.PI / 180);
  const length = Math.hypot(x, y, 1);
  return { x: x / length, y: y / length, z: 1 / length };
}

/** 窓の面内の横・縦の向き（roll の前）。 */
function frontWindowPlaneAxes(side: -1 | 1) {
  const lateralSlope = Math.tan(FRONT_V_HALF_ANGLE_DEGREES * Math.PI / 180);
  const verticalSlope = Math.tan(FRONT_WINDOW_REARWARD_RAKE_DEGREES * Math.PI / 180);
  const planeNormal = { x: side * lateralSlope, y: verticalSlope, z: 1 };
  const horizontalLength = Math.hypot(1, lateralSlope);
  const horizontal = { x: side / horizontalLength, y: 0, z: -lateralSlope / horizontalLength };
  const verticalRaw = {
    x: side * (planeNormal.y * horizontal.z - planeNormal.z * horizontal.y),
    y: side * (planeNormal.z * horizontal.x - planeNormal.x * horizontal.z),
    z: side * (planeNormal.x * horizontal.y - planeNormal.y * horizontal.x),
  };
  const verticalLength = Math.hypot(verticalRaw.x, verticalRaw.y, verticalRaw.z);
  const vertical = { x: verticalRaw.x / verticalLength, y: verticalRaw.y / verticalLength, z: verticalRaw.z / verticalLength };
  return { horizontal, vertical };
}

/** 柱の側の縁（面内の縦）が正面投影で鉛直になる roll：上向きの x 成分を0にする。 */
function solveFrontWindowRollDegrees() {
  const { horizontal, vertical } = frontWindowPlaneAxes(1);
  return Math.atan2(vertical.x, horizontal.x) * 180 / Math.PI;
}

/** 窓の中心と、roll 後の面内の外向き・上向き。 */
function frontWindowBasis(side: -1 | 1) {
  const { horizontal, vertical } = frontWindowPlaneAxes(side);
  const roll = FRONT_WINDOW_ROLL_DEGREES * Math.PI / 180;
  const outward = {
    x: horizontal.x * Math.cos(roll) + vertical.x * Math.sin(roll),
    y: horizontal.y * Math.cos(roll) + vertical.y * Math.sin(roll),
    z: horizontal.z * Math.cos(roll) + vertical.z * Math.sin(roll),
  };
  const upward = {
    x: -horizontal.x * Math.sin(roll) + vertical.x * Math.cos(roll),
    y: -horizontal.y * Math.sin(roll) + vertical.y * Math.cos(roll),
    z: -horizontal.z * Math.sin(roll) + vertical.z * Math.cos(roll),
  };
  const center = {
    x: side * FRONT_WINDOW_CENTER_X,
    y: FRONT_WINDOW_CENTER_Y,
    z: frontPaneDepthAt(side * FRONT_WINDOW_CENTER_X, FRONT_WINDOW_CENTER_Y),
  };
  const at = (outwardAmount: number, upwardAmount: number) => ({
    x: center.x + outward.x * outwardAmount + upward.x * upwardAmount,
    y: center.y + outward.y * outwardAmount + upward.y * upwardAmount,
    z: center.z + outward.z * outwardAmount + upward.z * upwardAmount,
  });
  return { at };
}

function frontWindowRectangleCorners(side: -1 | 1, width: number, height: number): [FrontPoint3, FrontPoint3, FrontPoint3, FrontPoint3] {
  const { at } = frontWindowBasis(side);
  return [
    at(-width / 2, -height / 2),
    at(width / 2, -height / 2),
    at(width / 2, height / 2),
    at(-width / 2, height / 2),
  ];
}

/**
 * 角の丸い長方形の輪郭（面内）。4隅の順（柱の側の下 → 外の下 → 外の上 → 柱の側の上）に、
 * 隅ごとに arcSegments+1 点。開口とガラスで同じ点数なので、枠は点ごとに対応させて張れる。
 */
function frontWindowRoundedLoop(side: -1 | 1, width: number, height: number, radius: number, arcSegments = 5): FrontPoint3[] {
  const { at } = frontWindowBasis(side);
  const corners: Array<[number, number, number]> = [
    [-width / 2 + radius, -height / 2 + radius, Math.PI],
    [width / 2 - radius, -height / 2 + radius, Math.PI * 1.5],
    [width / 2 - radius, height / 2 - radius, 0],
    [-width / 2 + radius, height / 2 - radius, Math.PI / 2],
  ];
  return corners.flatMap(([cu, cv, start]) => Array.from({ length: arcSegments + 1 }, (_, index) => {
    const angle = start + (index / arcSegments) * (Math.PI / 2);
    return at(cu + radius * Math.cos(angle), cv + radius * Math.sin(angle));
  }));
}

/** ガラスの見える輪郭（内側の窓枠の内、角R 0.024 m）。 */
export function frontWindowGlassLoop3D(side: -1 | 1) {
  return frontWindowRoundedLoop(side, FRONT_WINDOW_CLEAR_WIDTH, FRONT_WINDOW_CLEAR_HEIGHT, FRONT_WINDOW_GLASS_CORNER_RADIUS);
}

/** 外板の開口の輪郭（角R 0.038 m）。 */
export function frontWindowFrameOuterLoop3D(side: -1 | 1) {
  return frontWindowRoundedLoop(side, FRONT_WINDOW_FRAME_OUTER_WIDTH, FRONT_WINDOW_FRAME_OUTER_HEIGHT, FRONT_WINDOW_FRAME_OUTER_CORNER_RADIUS);
}

/**
 * 窓の面の上の点から、normal の向き（既定は窓の面に垂直）に外へ進んで外板の面に当たる点。外板が窓の面より奥にある所では、奥へ進む。
 * 車外の戸の枠（buildFrontWindowSash）が、外板の開口の縁を「窓の面に垂直に見て形式図の外の輪郭」の位置へ寄せるのに使う。
 */
export function frontWindowSkinPointAlong(side: -1 | 1, p: FrontPoint3, normal: FrontPoint3 = frontWindowPlaneNormal(side)): FrontPoint3 {
  const ahead = (w: number) => noseSurfaceDepthAt(p.x + normal.x * w, p.y + normal.y * w) - (p.z + normal.z * w);
  let [low, high] = [-0.08, 0.3];
  if (ahead(low) < 0 || ahead(high) > 0) return p;
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (ahead(mid) > 0) low = mid; else high = mid;
  }
  const w = (low + high) / 2;
  return { x: p.x + normal.x * w, y: p.y + normal.y * w, z: p.z + normal.z * w };
}

export function frontWindowGlassCorners3D(side: -1 | 1) {
  return frontWindowRectangleCorners(side, FRONT_WINDOW_CLEAR_WIDTH, FRONT_WINDOW_CLEAR_HEIGHT);
}

export function frontWindowFrameOuterCorners3D(side: -1 | 1) {
  return frontWindowRectangleCorners(side, FRONT_WINDOW_FRAME_OUTER_WIDTH, FRONT_WINDOW_FRAME_OUTER_HEIGHT);
}

/** 前面窓の面内で、形式図の内の輪郭（FRONT_WINDOW_CLEAR_*）から辺ごとに外へずらす量[m]（内へは負）。 */
export type FrontWindowEdgeOffsets = Readonly<{ pillar: number; outer: number; top: number; bottom: number }>;

/**
 * 前面窓の戸（窓開けで下を外へ押し出す、上吊りの戸）の、見えるガラスと枠の位置（2026-12-23）。
 * 形式図の正面図の内の輪郭（0.845×0.932 m）は、実物では戸の枠の外周にほぼ乗る。見えるガラスはその内：
 * - 下：0.065 m 上（observed）。作者が撮った保存車の正面の写真 IMG_20260812_133920 を、窓に頼らない6点（灯具・車番）で
 *   カメラを解いて読むと、運転席の側で約 7 cm・反対の側で約 5.5 cm。2026-11-07 のスキャンでは、戸の下の枠の車内側の面が
 *   内の輪郭の下の辺の上 0.3〜4.2 cm、蝶番の軸が 4.3 cm、その上に緑の面。作者「運転席側で合わせて」。
 * - 外の縦：0.023 m 内（observed）。スキャンで固定の枠の内の線の幅は 88.6 cm（±1 cm）、柱の側は形式図どおりとして、
 *   戸の枠 2.8 cm ＋すき間 0.4 cm を引く。車外の写真 DSC02344 の隅でも、ガラスの縁から へこみの縁まで約 5.1 cm
 *   （内の輪郭から開口まで 2.75 cm なので、差が約 2.3 cm）。運転席の側の縦の枠は、手元の写真では外板の角に隠れて読めない。
 * - 上と柱の側：動かさない（写真の読みで 0〜1 cm、読みの誤差の内）。
 * ガラスの板そのもの（createFrontPaneGeometry、内の輪郭）は動かさず、戸の枠が車内と車外から縁を覆う。
 */
export const FRONT_WINDOW_SIGHT_INSET: FrontWindowEdgeOffsets = { pillar: 0, outer: -0.023, top: 0, bottom: -0.065 };
/** 見えるガラスの角の R。保存車の写真1（窓の面へ正対に直した絵）と DSC02344 で約 3 cm。 */
export const FRONT_WINDOW_SIGHT_CORNER_RADIUS = 0.03;
/**
 * 車外の戸の枠と、外板のへこみ（2026-12-23）。前面窓は、窓開けで下を外へ押し出す上吊りの戸。
 * 外板の稜 → 壁 → 戸のまわりの平らな帯 → 細い溝 → 戸の枠（帯と同じ高さ）→ ガラスを留める縁（枠と同じ緑。黒い線は写真に見えない）→ ガラス。
 * 値は、形式図の内の輪郭（FRONT_WINDOW_CLEAR_*）から辺ごとに外へずらす量[m]。
 *
 * 根拠：作者が撮った保存車の写真 IMG_20260812_133920（正面）と DSC02344（斜め下）の両方に写る、閉まっている側（運転席でない側）の窓。
 * 2枚に共通の 24 点で両方のカメラを解き、線と隅を立体に直した。長さの基準は、見えるガラスの幅 0.822 m。
 * - 外の縦（observed、±2 mm）：見えるガラスの縁から、戸の枠の外の縁まで 19 mm、壁の足元まで 38 mm、稜まで 42〜44 mm。
 *   戸の枠と帯は、ガラスの縁の面から 2〜9 mm の同じ高さ。稜はそこから約 3 cm 手前で、壁は窓の面にほぼ垂直。
 * - 窓の下（observed、隅の2点）：見えるガラスの縁から、戸の下の縁まで 60〜64 mm。稜は 76（外の隅）・84 mm（柱の側の隅）で、
 *   戸の面から 3〜4 cm 手前。傾きは、窓の面に垂直ではなく、車体の前後の向きに水平。棚の足元は戸の下の縁のすぐ外で、帯は無い。
 *   中ほどの棚の奥行きは測れていない（外板の面まで水平に延ばす。inferred：正面の写真で稜がまっすぐ、棚の上の面が中ほどで広く
 *   両端で狭く見える。水平に切れば、外板が窓の中ほどで手前へふくらんでいても、稜は正面からまっすぐに見える）。
 * - 柱の側：稜は見えるガラスの縁から 38 mm（observed、下の隅）。戸の枠の幅は外の縦と同じにした（下の隅で 16 mm、読みの誤差の内）。
 * - 上：戸の枠の幅は外の縦と下の写真の線から約 13 mm（inferred）、その外の帯は水切りの段を略した形（assumed。内張りの穴の縁がひさしの下に出ない所まで下げてある）。
 * - 開いた戸の写真 IMG_20260812_135400 でも、戸の外に車体の側の帯が残り、隅で丸く回る。
 * - gapM（溝の幅）と wallCornerRadiusM・plateCornerRadiusM（隅の丸み）は写真からの見当。lipM は稜の丸みの大きさ。
 * - 形式図の外の輪郭（外板の開口、0.900×1.016 m）の下の辺は、測った稜より約 3 cm 低い。開口は動かさず、外板の面を継ぎ足す。
 * 採らなかった形：窓の下の壁を窓の面に垂直にする（外へ約 20°上がる。稜が中ほどで弓なりになり、棚の上の面が見えない。写真と合わない）。
 * 外板の開口の縁からガラスへ下りる斜めの面1枚。分かっていない事は 作業のノート（公開していない）。
 */
export const FRONT_WINDOW_SASH = {
  wall: { pillar: 0.0245, outer: 0.015, top: 0.02, bottom: 0.001 } as FrontWindowEdgeOffsets,
  plate: { pillar: 0.019, outer: -0.004, top: 0.013, bottom: -0.003 } as FrontWindowEdgeOffsets,
  /** 外板の縁の限り（この外にある縁は、外板の面に沿ってここまで寄せる）：壁の足元 ＋ lipM。上だけは外板の開口の縁より外に置き、縁を動かさない
   * （ひさしの縁は外板の開口のまま。動かす所と動かさない所が混ざると、ひさしに段が出た）。 */
  ridge: { pillar: 0.0295, outer: 0.02, top: 0.037, bottom: 0.006 } as FrontWindowEdgeOffsets,
  wallCornerRadiusM: 0.034,
  lipM: 0.005,
  gapM: 0.004,
  plateCornerRadiusM: 0.03,
  plateEdgeM: 0.01,
  rubberM: 0.01,
} as const;

/** 内の輪郭から辺ごとにずらした、角の丸い輪郭（frontWindowGlassLoop3D と同じ点数・同じ並び）。 */
export function frontWindowOffsetLoop3D(side: -1 | 1, offsets: FrontWindowEdgeOffsets, radius: number, arcSegments = 5): FrontPoint3[] {
  const { at } = frontWindowBasis(side);
  const [u0, u1] = [-FRONT_WINDOW_CLEAR_WIDTH / 2 - offsets.pillar, FRONT_WINDOW_CLEAR_WIDTH / 2 + offsets.outer];
  const [v0, v1] = [-FRONT_WINDOW_CLEAR_HEIGHT / 2 - offsets.bottom, FRONT_WINDOW_CLEAR_HEIGHT / 2 + offsets.top];
  const corners: Array<[number, number, number]> = [
    [u0 + radius, v0 + radius, Math.PI],
    [u1 - radius, v0 + radius, Math.PI * 1.5],
    [u1 - radius, v1 - radius, 0],
    [u0 + radius, v1 - radius, Math.PI / 2],
  ];
  return corners.flatMap(([cu, cv, start]) => Array.from({ length: arcSegments + 1 }, (_, index) => {
    const angle = start + (index / arcSegments) * (Math.PI / 2);
    return at(cu + radius * Math.cos(angle), cv + radius * Math.sin(angle));
  }));
}

/** 見えるガラスの四角の4隅（柱の側の下 → 外の下 → 外の上 → 柱の側の上）。 */
export function frontWindowSightCorners3D(side: -1 | 1): [FrontPoint3, FrontPoint3, FrontPoint3, FrontPoint3] {
  const { at } = frontWindowBasis(side);
  const o = FRONT_WINDOW_SIGHT_INSET;
  const [u0, u1] = [-FRONT_WINDOW_CLEAR_WIDTH / 2 - o.pillar, FRONT_WINDOW_CLEAR_WIDTH / 2 + o.outer];
  const [v0, v1] = [-FRONT_WINDOW_CLEAR_HEIGHT / 2 - o.bottom, FRONT_WINDOW_CLEAR_HEIGHT / 2 + o.top];
  return [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
}

/**
 * 平端面より前方への張り出し[m]（外板の面定義のときに定義を差し替えた）。
 *
 * 旧実装は「高さごとに単一の半楕円」で、外板との継ぎ目(lateral=1)を常に
 * station 950 mm へ固定していた。図面の平面輪郭はその位置でまだ曲がっており、
 * そこで張り出しを0に強制するため、継ぎ目で法線が急変して稜線になっていた。
 * 半楕円を図面由来の落ち込みへ差し替えるだけでは直らない（切る位置が同じなら
 * 同じ急勾配が出る）ことをtraceで確認したうえで、面を切るのをやめた。
 *
 * 現在は bodySurfaceStationAt が車端からの後退を直接与え、ここはそれを平端面
 * 基準へ移すだけの薄い変換である。継ぎ目は絞り終端の3540 mmで、平面輪郭が
 * 平らになる位置なので稜線が出ない。
 */
export function noseSurfaceDepthAt(x: number, y: number) {
  const sideX = bodySideXAt(y);
  const lateral = sideX <= 0.00001 ? 0 : Math.abs(x) / sideX;
  return NOSE_LOWER_RADIUS - bodySurfaceStationAt(lateral, y);
}

export function noseSurfaceNormalAt(direction: -1 | 1, x: number, y: number) {
  const epsilon = 0.002;
  const sideX = bodySideXAt(y);
  if (sideX > 0.00001 && Math.abs(x) >= sideX - epsilon) {
    // At the cap/body boundary the half-ellipse has a longitudinal tangent.
    // Use its analytic limit instead of a clamped finite difference, whose
    // residual Z component produced a bright vertical seam in oblique views.
    const sideSlope = (bodySideXAt(y + epsilon) - bodySideXAt(y - epsilon)) / (epsilon * 2);
    const lateral = x < 0 ? -1 : 1;
    const length = Math.hypot(1, sideSlope);
    return [lateral / length, -sideSlope / length, 0] as const;
  }
  const dzdx = (noseSurfaceDepthAt(x + epsilon, y) - noseSurfaceDepthAt(x - epsilon, y)) / (epsilon * 2);
  const dzdy = (noseSurfaceDepthAt(x, y + epsilon) - noseSurfaceDepthAt(x, y - epsilon)) / (epsilon * 2);
  const length = Math.hypot(dzdx, dzdy, 1);
  // For Z = direction * f(X,Y), reversing the cab reverses only the
  // longitudinal component. Lateral and vertical components stay equal.
  return [-dzdx / length, -dzdy / length, direction / length] as const;
}

export function frontWindowCorners(side: -1 | 1): [FrontPoint, FrontPoint, FrontPoint, FrontPoint] {
  // The drawing shows a skewed projection, but the physical pane is a true
  // rectangle. Its local rectangle is rolled within a plane carrying both the
  // rearward rake and the symmetric V-angle; this function returns only the
  // resulting front-projection used by the opening and reference tests.
  return frontWindowGlassCorners3D(side).map(({ x, y }) => ({ x, y })) as [FrontPoint, FrontPoint, FrontPoint, FrontPoint];
}

// 車体の塗り分けはこの3つだけを正本とする。
//
// 2026-08-21まで、塗り分けの境界と塗色がTrainSimulator.tsx内の二箇所へ別々に
// 書かれていた。外板は頂点カラーでFRONT_LOWER_GREEN_Y〜FRONT_PAINT_SPLIT_Yを
// クリームにし、側扉は「窓下の戸板」という造作の寸法（レール面上590〜1590 mm）
// そのままを単色クリーム材質で塗っていた。戸板の寸法は塗り分けとは無関係なので、
// 扉のところだけ帯が上へ310 mm・下へ130 mmはみ出し、白帯が不連続になっていた。
//
// 色を数値で返すのはthree.js非依存を保つため。node testからそのまま評価できる。
export const BODY_GREEN_RGB = Object.freeze([0x3f / 255, 0x70 / 255, 0x43 / 255] as const);
export const BODY_CREAM_RGB = Object.freeze([0xd8 / 255, 0xcb / 255, 0xa5 / 255] as const);
// 塗膜の境界は実車では鋭い。頂点カラーで描く間だけ、隣接頂点で色が飛ばない
// 最小限の幅を持たせる。texture化ではこの幅は不要になる。
export const BODY_PAINT_BLEND_MARGIN = 0.001;

/** レール面上の高さyにおけるクリームの割合。0が緑、1がクリーム。 */
export function bodyPaintCreamFactorAt(y: number) {
  return smoothstep(FRONT_LOWER_GREEN_Y - BODY_PAINT_BLEND_MARGIN, FRONT_LOWER_GREEN_Y + BODY_PAINT_BLEND_MARGIN, y)
    * (1 - smoothstep(FRONT_PAINT_SPLIT_Y - BODY_PAINT_BLEND_MARGIN, FRONT_PAINT_SPLIT_Y + BODY_PAINT_BLEND_MARGIN, y));
}

/** 同じ高さの外板色。側面の全部品はこの1関数から色を取る。 */
export function bodyPaintColorAt(y: number): readonly [number, number, number] {
  const cream = bodyPaintCreamFactorAt(y);
  return [
    BODY_GREEN_RGB[0] + (BODY_CREAM_RGB[0] - BODY_GREEN_RGB[0]) * cream,
    BODY_GREEN_RGB[1] + (BODY_CREAM_RGB[1] - BODY_GREEN_RGB[1]) * cream,
    BODY_GREEN_RGB[2] + (BODY_CREAM_RGB[2] - BODY_GREEN_RGB[2]) * cream,
  ];
}

/**
 * 塗装maskのv座標。車体断面の下端〜屋根頂部を0〜1へ写す。
 * 頂点カラーは境界が分割密度へ量子化される（側扉の板はySegments 12で83 mm刻み）。
 * 高さをそのままtextureのvにすれば、境界はtexel解像度だけで決まり、
 * meshの粗さから独立する。塗り分けの定義はbodyPaintColorAtのまま1本である。
 */
export function bodyPaintTextureV(y: number) {
  const span = BODY_SECTION_TOP_Y - BODY_SECTION_BOTTOM_Y;
  return Math.max(0, Math.min(1, (y - BODY_SECTION_BOTTOM_Y) / span));
}

/** 逆写像。texture生成側が各行の高さを求めるのに使う。 */
export function bodyPaintHeightAtTextureV(v: number) {
  return BODY_SECTION_BOTTOM_Y + (BODY_SECTION_TOP_Y - BODY_SECTION_BOTTOM_Y) * v;
}

export function frontGreenSpearHalfWidthAt(y: number) {
  const t = Math.max(0, Math.min(1, (FRONT_PAINT_SPLIT_Y - y) / (FRONT_PAINT_SPLIT_Y - FRONT_LOWER_GREEN_Y)));
  return 0.065 + Math.pow(t, 0.72) * 0.685;
}

type OutlinePoint = readonly [number, number];

/** 表の点を中心Catmull-Romで細かく刻み、外端を車体の側面まで延ばした折れ線（弧長つき）。 */
function resampleOutline(table: ReadonlyArray<OutlinePoint>, sideY: number) {
  const points: OutlinePoint[] = [...table, [bodySideXAt(sideY), sideY]];
  const dense: Array<[number, number]> = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const p0 = points[Math.max(0, index - 1)];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[Math.min(points.length - 1, index + 2)];
    const steps = 6;
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      const blend = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push([blend(p0[0], p1[0], p2[0], p3[0]), blend(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  dense.push([points[points.length - 1][0], points[points.length - 1][1]]);
  const lengths = [0];
  for (let index = 1; index < dense.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(dense[index][0] - dense[index - 1][0], dense[index][1] - dense[index - 1][1]));
  }
  return { dense, lengths, total: lengths[lengths.length - 1] };
}

// 車体断面の表（BODY_SECTION_LOOKUP）はこのfileの後ろで作られるので、最初に使うときに作る。
let frontCreamPaths: { lower: ReturnType<typeof resampleOutline>; upper: ReturnType<typeof resampleOutline> } | null = null;
function frontCreamPathsOnce() {
  frontCreamPaths ??= {
    lower: resampleOutline(FRONT_CREAM_LOWER_OUTLINE, FRONT_LOWER_GREEN_Y),
    upper: resampleOutline(FRONT_CREAM_UPPER_OUTLINE, FRONT_CREAM_UPPER_OUTLINE[FRONT_CREAM_UPPER_OUTLINE.length - 1][1]),
  };
  return frontCreamPaths;
}

function pointAlongOutline(path: ReturnType<typeof resampleOutline>, fraction: number) {
  const target = Math.max(0, Math.min(1, fraction)) * path.total;
  let index = 1;
  while (index < path.lengths.length - 1 && path.lengths[index] < target) index += 1;
  const span = path.lengths[index] - path.lengths[index - 1];
  const t = span > 1e-12 ? (target - path.lengths[index - 1]) / span : 0;
  const [x0, y0] = path.dense[index - 1];
  const [x1, y1] = path.dense[index];
  return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t };
}

/** 上の境界の、ローブの割合（合流点0〜側面1）での高さ。 */
export function frontCreamUpperBoundaryYAt(progressAcrossLobe: number) {
  return pointAlongOutline(frontCreamPathsOnce().upper, progressAcrossLobe).y;
}

/**
 * ローブの上下の輪郭を、どちらも合流点から側面までの弧長の割合で同じ進み具合に並べる。
 * 割合0で上下とも合流点に一致し、ローブは合流点で閉じる。
 */
export function frontCreamLobeBoundaryPointsAt(progressAcrossLobe: number) {
  return {
    upper: pointAlongOutline(frontCreamPathsOnce().upper, progressAcrossLobe),
    lower: pointAlongOutline(frontCreamPathsOnce().lower, progressAcrossLobe),
  };
}

export function frontCreamUpperBoundaryPointAt(progressAcrossLobe: number) {
  return frontCreamLobeBoundaryPointsAt(progressAcrossLobe).upper;
}

/** 折れ線を、弦からのずれが tolerance に収まる点だけに間引く（Douglas–Peucker）。両端は残す。 */
function simplifyOutline(points: ReadonlyArray<readonly [number, number]>, tolerance: number) {
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    const [ax, ay] = points[from];
    const [bx, by] = points[to];
    const length = Math.hypot(bx - ax, by - ay) || 1;
    let worst = 0;
    let worstIndex = -1;
    for (let index = from + 1; index < to; index += 1) {
      const distance = Math.abs((points[index][0] - ax) * (by - ay) - (points[index][1] - ay) * (bx - ax)) / length;
      if (distance > worst) { worst = distance; worstIndex = index; }
    }
    if (worstIndex >= 0 && worst > tolerance) {
      keep[worstIndex] = true;
      stack.push([from, worstIndex], [worstIndex, to]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

/** 高さの線で切ったクリームの区間。`toSide` は、外の端が車体の側面（絞りの終わり）まで続くこと。 */
export type NosePaintBand = Readonly<{
  bottom: number;
  top: number;
  /** 高さ y での正面投影の x の区間 [内, 外]。外が側面まで続くときは Infinity。 */
  xRangeAt: (y: number) => readonly [number, number] | null;
}>;

let frontCreamBands: { bands: NosePaintBand[]; levels: number[] } | null = null;
/**
 * クリームのローブを、外板の網目（高さの線 × 前後の位置）で切るための形にする。
 *
 * ローブは正面投影の (x, y) の領域（nosePaintRegionAt と同じ輪郭）。高さの線で切ると、どの高さでも
 * 1つの区間になる：下の輪郭か上の輪郭の上り坂から、側面まで（主の帯）。上の輪郭が側面の高さより
 * 持ち上がる所（中央寄りの山）は、上り坂から下り坂まで（山の帯）。輪郭は弦からのずれ 0.5 mm で間引き、
 * 残した点の高さを `levels` として返す。網目がその高さに線を持てば、帯の中の輪郭は1本の辺になり、
 * 塗り分けの縁は輪郭の上にちょうど載る。
 */
export function frontCreamLobeBands() {
  if (frontCreamBands) return frontCreamBands;
  const upper = simplifyOutline(frontCreamPathsOnce().upper.dense, 0.0005);
  const lower = simplifyOutline(frontCreamPathsOnce().lower.dense, 0.0005);
  const meetY = upper[0][1];
  const sideY = upper[upper.length - 1][1];
  const bottomY = lower[lower.length - 1][1];
  const peakIndex = upper.reduce((best, point, index) => (point[1] > upper[best][1] ? index : best), 0);
  const peakY = upper[peakIndex][1];
  /** from から to へたどって、最初に高さ y に届く所の x。 */
  const firstXAt = (path: ReadonlyArray<readonly [number, number]>, from: number, to: number, y: number) => {
    const step = to >= from ? 1 : -1;
    for (let index = from; index !== to; index += step) {
      const [x0, y0] = path[index];
      const [x1, y1] = path[index + step];
      if ((y - y0) * (y - y1) > 0) continue;
      if (Math.abs(y1 - y0) < 1e-12) return x0;
      return x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
    }
    return path[to][0];
  };
  const lowerXAt = (y: number) => firstXAt(lower, 0, lower.length - 1, y);
  const riseXAt = (y: number) => firstXAt(upper, 0, peakIndex, y);
  // 山の下りは、側面の高さ（sideY）へ 1 mm まで近づいた所で着いたとみなす。輪郭は、そこから側面の端まで、
  // sideY の上 0.4 mm 以内をほぼ水平に続く。その尾を sideY の線でそのまま読むと、山の帯のいちばん下の線だけが
  // 車端から継ぎ目まで続くことになり、片開き戸の戸口を横切る細い三角形（高さ 3 mm、戸口の弦）が出来た
  // （2026-12-20 に見つけた。dd2caa0d から）。
  const fallXAt = (y: number) => firstXAt(upper, peakIndex, upper.length - 1, Math.max(y, sideY + 0.001));
  const bands: NosePaintBand[] = [
    { bottom: bottomY, top: sideY, xRangeAt: (y) => [y <= meetY ? lowerXAt(y) : riseXAt(y), Infinity] },
  ];
  if (peakY > sideY + 1e-6) bands.push({ bottom: sideY, top: peakY, xRangeAt: (y) => [riseXAt(y), fallXAt(y)] });
  // 輪郭の点の高さ。要の高さ（下の辺・合流点・側面の高さ・山の頂）は必ず残し、それ以外で 1 mm より近い物は
  // 捨てる（細い帯は、縁を良くせずに三角形だけを増やす）。
  const keyLevels = [bottomY, meetY, sideY, peakY];
  const levels = [...keyLevels];
  [...upper, ...lower].map(([, y]) => y).sort((a, b) => a - b).forEach((y) => {
    if (levels.every((kept) => Math.abs(kept - y) > 0.001)) levels.push(y);
  });
  levels.sort((a, b) => a - b);
  frontCreamBands = { bands, levels };
  return frontCreamBands;
}

export function nosePaintRegionAt(x: number, y: number): "green" | "cream" {
  // ローブの輪郭（上の弧→側面→下の弧を逆に）でできる多角形の内外判定。
  const polygon = [
    ...frontCreamPathsOnce().upper.dense,
    ...[...frontCreamPathsOnce().lower.dense].reverse(),
  ].map(([px, py]) => ({ x: px, y: py }));
  return isInsidePolygon(Math.abs(x), y, polygon) ? "cream" : "green";
}

export function cabQuarterWindowCorners(): [CabQuarterPoint, CabQuarterPoint, CabQuarterPoint] {
  // Insets are measured rearward from D-VEH-END, the physically foremost
  // point of the nose — confirmed against the 2D side elevation directly
  // (2026-08-13 review): front edge 600 mm, rear edge 1000 mm. The side
  // drawing shows this opening as a triangle, not a quadrilateral: the
  // raked front edge (same rake as the windscreen) meets the upright rear
  // edge at a point at the top, instead of a separate top edge joining them.
  //
  // The base and apex heights (2026-08-18 review) match the regular side
  // windows' own sill (1390 mm) and head (2290 mm) — SIDE_WINDOW_CENTER_Y
  // (1.84 m) plus/minus half of SIDE_WINDOW_CLEAR_HEIGHT (0.9 m) — rather
  // than an independent pair of heights, per the author's confirmation that
  // this window's base and apex line up with the other windows' sill/head.
  return [
    { inset: 0.6, y: 1.39 },
    { inset: 1.0, y: 2.29 },
    { inset: 1.0, y: 1.39 },
  ];
}

// 開口の内外判定はこの1実装だけを使う。運転台脇窓（inset-y平面）も前面窓
// （x-y平面）も同じray castingで、片方だけ挙動が変わることがないようにする。
export function isInsidePolygon(px: number, py: number, polygon: ReadonlyArray<FrontPoint>) {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current, current += 1) {
    const a = polygon[current];
    const b = polygon[previous];
    const crosses = (a.y > py) !== (b.y > py)
      && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

export function isInsideCabQuarterWindow(inset: number, y: number) {
  return isInsidePolygon(inset, y, cabQuarterWindowCorners().map((corner) => ({ x: corner.inset, y: corner.y })));
}
