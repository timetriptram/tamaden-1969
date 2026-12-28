// 場面で共有する材質とテクスチャ。地面・車道・縁石・高架・レールなど、年代の層と恒久の路盤が
// 同じ物を使う（両方の版で共有するので、材質を差し替えずに色や細部だけを変える）。
// 作るだけで、場面には吊らない。createScene がレンダラを起こした後に1回呼ぶ。
import * as THREE from "three";
import {
  ASPHALT_COLOUR,
  DETAIL_FACADE_TILE_M,
  createAsphaltTexture,
  createBallastTexture,
  createFacadeDetailTexture,
  createGroundDetailTexture,
  createSidewalkTexture,
} from "./proceduralTextures";
import { DERIVED_DECK_MARKING, MODERN_DERIVED_DECK_TONE, ROAD_LOD3_TONE, SOFFIT_RIB_PITCH_M, type RoadLod3Class } from "./corridorFabric";
import type { SurfaceDetail } from "./sceneShared";

export type SceneMaterialsOptions = {
  /** テクスチャの異方性フィルタ（レンダラの上限、16まで）。 */
  anisotropy: number;
  /** 最初に開く版が1969年版か（地面の色）。 */
  historical: boolean;
  /** 世界座標の細部を載せる（TrainSimulator.tsx の withSurfaceDetail。ノードの差し込みはレンダラを起こしてから読む）。 */
  withSurfaceDetail: <T extends THREE.Material>(material: T, detail: SurfaceDetail) => T;
};

export type SceneMaterials = ReturnType<typeof createSceneMaterials>;

/**
 * 道の舗装に当たる日の光に掛ける色（線形）。車道・軌道の舗装・歩道・縁石・安全地帯の台に、両方の版で掛ける。
 *
 * 日の光は黄みを帯び（renderPipeline.ts）、色調整「アニメ」（colorLook.ts）が明るい所を暖色へ寄せて彩度を上げるので、
 * 灰色のアスファルトが日なたで茶色（赤÷青 1.53）、歩道が砂色（1.85）になり、土に見えた（作者 2026-12-24）。
 * Commons の晴れた日の写真（神泉町 2024-10-11、玉川通り 2024-12-03、三宿 2025-06-01）では、日なたのアスファルトは
 * 0.85〜1.04、歩道は 0.88〜0.94。同じ視点の画面で測って、アスファルトが 0.94、歩道が 1.0 前後になる色を選んだ。
 * 1969年版の車道も、色調整「なし」で同じ値が合う：同じ光の下の無彩色の白で割った赤÷青が 1.20 → 0.91。カラーの資料
 * （東急フォトミュージアム 品番02088001900、8ミリ、『よみがえる玉電』）では 0.66〜0.96。
 * 1969年版の歩道・縁石・島の台は、写真が割れている（確かさは undetermined）。灰色は作者が選んだ（2026-12-24）。同じコマの
 * 車道か敷石で割った赤÷青は、8ミリ V7GWmHzqnMo の大橋・上馬・三軒茶屋・上通で 1.01〜1.10、玉電池尻・三宿・三軒茶屋の
 * 別のコマと、泉麻人の上通（1969年5月10日）で 1.25〜1.9。画面は「なし」で 1.43〜1.46 → 1.16。
 * 専用軌道の犬走りには掛けない。日なたの色が分かるカラー写真が無い。
 * 明るさ（Rec. 709 の重みの和）は 1 のまま。日陰には掛からない。日の光か色調整を変えたら、ここも合わせ直す。
 */
export const PAVING_SUN_TINT: [number, number, number] = [0.86, 1.01, 1.31];

export function createSceneMaterials({ anisotropy, historical, withSurfaceDetail }: SceneMaterialsOptions) {
  const { map: asphaltTexture, normalMap: asphaltNormalMap } = createAsphaltTexture(anisotropy);
  const sidewalkTexture = createSidewalkTexture(anisotropy);
  // Two world-scale detail tiles, shared by every surface that wants them.
  // See applySurfaceDetail: they multiply albedo and roughness in metres, so
  // an instanced building and a swept road ribbon get the same grain.
  const groundDetail: SurfaceDetail = {
    map: createGroundDetailTexture(anisotropy),
    scaleM: 6.5,
    albedoStrength: 0.85,
    roughnessStrength: 0.7,
    verticalOnly: 0,
  };
  const facadeDetail: SurfaceDetail = {
    map: createFacadeDetailTexture(anisotropy),
    scaleM: DETAIL_FACADE_TILE_M,
    albedoStrength: 0.9,
    roughnessStrength: 0.85,
    verticalOnly: 1,
  };
  // 地面。色は版で変わる（changeEdition が切り替えのたびに塗り直す）。
  const earthMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: historical ? 0x65735e : 0x7b8584, roughness: 1 }), groundDetail);
  // 2025年版の地面だけの材質。1969年の軌道を埋めている所を透かす差し込み
  // （createScene の withBuriedTrackReveal）を載せるので、両方の版で塗り直す earthMat とは分ける。
  const modernEarthMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x7b8584, roughness: 1 }), groundDetail);
  const roadMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: ASPHALT_COLOUR, map: asphaltTexture, normalMap: asphaltNormalMap, roughness: 0.94, metalness: 0.02 }), groundDetail);
  // bridの外の首都高の桁。形は外挿だが、色は同じ首都高のbridの
  // 面種ごとの実測（REF-WRD-MODERN-SURFACE-TONE）にする。2026-10-07まで、測った
  // ものではないと分かるよう明るい無地（0x9d9c97）にしていたが、実測の桁と
  // つながる所で色が切り替わり、そこで高架が終わっているように見えた（レビュー）。
  // 外挿であることはデータ（`deckSource`・`deckBasis`）と userData が持つ。
  // 両面なのは、桁を下から見上げることが多いため。
  // 地面用の細部（groundDetail）は掛けない。隣のbridは写真をそのまま貼って
  // いて細部を掛けていないので、掛けると外挿側だけ暗く暖かくなる。
  const elevatedToneMaterial = (role: string, roughness: number) => {
    const [r, g, b] = MODERN_DERIVED_DECK_TONE[role] ?? [0.29, 0.3, 0.3];
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace),
      roughness, metalness: 0.03, side: THREE.DoubleSide,
    });
  };
  const elevatedDeckMat = elevatedToneMaterial("OuterFloorSurface", 0.92);
  // 目黒区側の首都高の、桁の側面と、路面より上の縁の壁（遮音壁・高欄）。どちらも筋の入った金属の板で覆われている
  // （Commons「池尻交差点001」2004、「Ikejiri-ohashi-north-exit」2019：桁の側面が遮音壁と同じ明るい板で下まで続く）。
  // 色は、写真の中で同じ日なたの物どうしを比べた比をつないで、街路のアスファルトの色から決める：
  //   打ち放しのコンクリート ÷ アスファルト ＝ 1.28・1.33・1.31（Commons「Ohashi Junction 20130506 001」）
  //   筋の入った金属の板 ÷ コンクリートの高欄 ＝ 約 1.1、ほぼ無彩色（sRGB 228:227:215、同「…004」、掬茶、2013、CC BY-SA 3.0）
  // 以前は、渋谷区側の PLATEAU の桁の側面の写真の色（WallSurface、アスファルトの約 0.67 倍）に揃えていた。その写真は
  // 空撮で、桁の側面が陰になって写っていて、同じ光で比べた写真の約半分の明るさだった。写真の画像そのものは貼らない。
  const elevatedPanelColour = (() => {
    const asphalt = new THREE.Color(ASPHALT_COLOUR).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    const concrete = [asphalt.r * 1.28, asphalt.g * 1.33, asphalt.b * 1.31];
    const luma = (0.2126 * concrete[0] + 0.7152 * concrete[1] + 0.0722 * concrete[2]) * 1.1;
    const tint = [228, 227, 215].map((v) => v / 227);
    return new THREE.Color().setRGB(Math.min(1, luma * tint[0]), Math.min(1, luma * tint[1]), Math.min(1, luma * tint[2]), THREE.SRGBColorSpace);
  })();
  const elevatedWallMat = new THREE.MeshStandardMaterial({ color: elevatedPanelColour, roughness: 0.6, metalness: 0.15, side: THREE.DoubleSide });
  // 桁の下面。写真（Commons「三宿交差点 2025年6月1日の東京 202506011121 IMG 3939・3940」、ウィ貴公子、
  // CC BY-SA 4.0。見ただけで保存していない）では、道の向きに細い筋の走る板（羽根を並べた裏面の板）が、
  // 縁から縁まで張ってある。池尻大橋 北口（Kansai-good 2019、2022 の写真）でも同じ細い筋の板。
  //   筋の間隔：IMG 3940 で、筋の縦の間隔が、画面の高さ y に対して (y0 − y)² に比例して 16・13・11・7 画素と
  //     詰まる（水平な面の等間隔の筋）。その比と、焦点距離（iPhone の広角 26 mm 相当）、模型の桁の下面の
  //     高さ（目の 6.2 m 上）から、約 0.094 m。0.1 m にする。下面の高さは測れていないので ±2割の幅がある。
  //   筋の明暗：同じ写真で、筋を横切る明るさは、明るい羽根と暗いすき間がほぼ半分ずつで、約 10:1。
  //   色：IMG 3939 で、筋が見分けられない遠さの下面 ÷ すぐ隣の中央の帯（側面と同じ明るい板の色）
  //     ＝ 0.40・0.43・0.50（同じ向き・同じ照り返しの中）。帯の反対側（下の路面が陰）では約 0.2 まで落ちる。
  //     明るい方を取る。側面の板の色（elevatedPanelColour）に掛ける。
  // 以前は、渋谷区側の PLATEAU の下面の面の色（暗い1色）の平らな面だった。
  const elevatedCeilingMat = (() => {
    const SOFFIT_OVER_PANEL = [0.4, 0.43, 0.5];
    const SLOT_OVER_SLAT = 0.1;
    // 模様は1周期 32 画素（羽根 16・すき間 16）。縮小版（mipmap）は自分で作る：画面で1周期が 8 画素より細かく
    // なる所から明暗を弱め（4 画素で 0.8 倍）、2 画素では平均の1色にする。自動の縮小版のままだと、1周期が 2〜3 画素になる遠さで、
    // 筋と画素の並びが干渉して、運転席から見た下面に扇形の縞（モアレ）が出た。
    const meanLinear = (1 + SLOT_OVER_SLAT) / 2;
    const encode = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
    const ribLevel = (width: number) => {
      const contrast = width >= 8 ? 1 : width === 4 ? 0.8 : 0;
      const data = new Uint8Array(width * 4);
      for (let i = 0; i < width; i += 1) {
        const value = encode(meanLinear + contrast * ((i < width / 2 ? 1 : SLOT_OVER_SLAT) - meanLinear));
        data.set([value, value, value, 255], i * 4);
      }
      return { data, width, height: 1 };
    };
    const levels = [32, 16, 8, 4, 2, 1].map(ribLevel);
    const ribs = new THREE.DataTexture(levels[0].data, 32, 1, THREE.RGBAFormat);
    ribs.mipmaps = levels;
    ribs.colorSpace = THREE.SRGBColorSpace;
    ribs.wrapS = THREE.RepeatWrapping;
    ribs.wrapT = THREE.RepeatWrapping;
    ribs.magFilter = THREE.LinearFilter;
    ribs.minFilter = THREE.LinearMipmapLinearFilter;
    ribs.generateMipmaps = false;
    // 異方性フィルタは掛けない。模様が横の向きにしか無いので、掛けると縮小版の段を筋に沿った向き（模様の無い向き）の
    // 細かさで選び、筋を横切る向きは 16 点の平均だけになって、縞が残る。
    ribs.anisotropy = 1;
    ribs.repeat.set(1 / SOFFIT_RIB_PITCH_M, 1);
    ribs.needsUpdate = true;
    // 模様の平均（羽根 1、すき間 SLOT_OVER_SLAT が半分ずつ）で割って、遠くの平均の色が測った比になるようにする。
    const mean = meanLinear;
    // THREE.Color の成分は線形（作業用の色空間）。写真の比も線形の光の量で測った。
    const panel = elevatedPanelColour;
    const colour = new THREE.Color().setRGB(
      Math.min(1, panel.r * SOFFIT_OVER_PANEL[0] / mean), Math.min(1, panel.g * SOFFIT_OVER_PANEL[1] / mean), Math.min(1, panel.b * SOFFIT_OVER_PANEL[2] / mean), THREE.LinearSRGBColorSpace,
    );
    return new THREE.MeshStandardMaterial({ color: colour, map: ribs, roughness: 0.9, metalness: 0.05, side: THREE.DoubleSide });
  })();
  // 遮音壁の帯。写真（Commons「三宿交差点 2025年6月1日の東京 202506011412 IMG 4082」「…2025年5月26日… IMG 2222」、
  // ウィ貴公子、CC BY-SA 4.0。道の両側。見ただけで保存していない）では、下から、明るい灰色の斜めの段、青い帯、
  // 白い羽根板、暗い笠木。
  //   高さの割合：2枚で、帯を横切る明るさの並びから読んだ値の平均。下の段 0〜0.36、青 0.36〜0.48、
  //     羽根板 0.48〜0.95、笠木 0.95〜1（2枚の読みは、青の下端で 0.33 と 0.48 に割れる）。
  //   色：IMG 4082 で、同じ面・同じ曇りの光の、桁の側面の無地の帯（elevatedPanelColour の面）との比。
  //     下の段 0.76・0.87・1.02、青 0.14・0.27・0.56、羽根板 0.79・0.80・0.91、笠木 約 0.2。
  // 模様は縦 128 画素。下の半分が遮音壁の帯、上の半分は無地（低い高欄用）。uv は buildDeckGirderGeometry が付ける。
  const barrierBands = (() => {
    const BANDS: Array<[number, readonly [number, number, number]]> = [
      [0.36, [0.76, 0.87, 1.02]], [0.48, [0.14, 0.27, 0.56]], [0.95, [0.79, 0.8, 0.91]], [1, [0.2, 0.2, 0.2]],
    ];
    const srgb = (v: number) => Math.round(255 * Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
    const pixels = new Uint8Array(128 * 4);
    for (let i = 0; i < 128; i += 1) {
      const ratio = i < 64 ? BANDS.find(([top]) => (i + 0.5) / 64 <= top)![1] : [1, 1, 1];
      pixels.set([srgb(ratio[0]), srgb(ratio[1]), srgb(ratio[2]), 255], i * 4);
    }
    const texture = new THREE.DataTexture(pixels, 1, 128, THREE.RGBAFormat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    // 模様は縦の向きにしか無いので、異方性フィルタは掛けない（elevatedCeilingMat と同じ理由）。
    texture.anisotropy = 1;
    texture.needsUpdate = true;
    return texture;
  })();
  const elevatedBarrierMat = new THREE.MeshStandardMaterial({
    color: elevatedPanelColour,
    map: barrierBands,
    // 表と裏の2枚で作る（buildDeckGirderGeometry）ので、表だけ描く。両面にすると、裏の三角形の法線が
    // 反転されず暗く描かれ、同じ所の表の三角形と奥行きが同じで競り合う。
    roughness: 0.6, metalness: 0.15, side: THREE.FrontSide,
  });
  // 外挿した桁の路面標示（DERIVED_DECK_MARKING、宣言値）。
  const elevatedMarkingMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setRGB(...DERIVED_DECK_MARKING.rgb, THREE.SRGBColorSpace),
    roughness: 0.8, metalness: 0, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const { map: ballastTexture, normalMap: ballastNormalMap } = createBallastTexture(anisotropy);
  // The tile's real size is set in createBallastTexture (repeat per metre); the
  // ribbon's uv is in metres. Neutral, not warm: 1741 shows grey stone.
  // 場所ごとの色の差は頂点色（createBallastBedGeometry）と、数m単位のまだら（groundDetail）。
  // 色はわずかに青灰：太陽の光が暖かいので、無彩色の地では画面で茶に寄る（赤/青1.11）。
  // 2026-10-30 作者が3案から選んだ（画面で1.08、白合わせで0.95）。
  const ballastMat = withSurfaceDetail(
    new THREE.MeshStandardMaterial({ color: 0xa9afb6, map: ballastTexture, normalMap: ballastNormalMap, roughness: 0.99, metalness: 0, vertexColors: true }),
    { ...groundDetail, albedoStrength: 0.45, roughnessStrength: 0.2 },
  );
  // NOT a separate 軌道敷 material. SURFACE_MATERIAL_SOURCE_INVENTORY records
  // this as an outright error in the previous implementation: the assumption
  // going in was that the 併用軌道 had setts, and Sassy 0112 — the one
  // frame with the track large in the foreground — shows the rails embedded
  // directly into the asphalt carriageway with no separate paving at all. What
  // the photograph does show is a band of slightly different tone along each
  // rail, reading as repair where the road was cut and made good.
  const railRepairMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x9e9f9a, map: asphaltTexture, normalMap: asphaltNormalMap, roughness: 0.97, metalness: 0.01 }), groundDetail);
  // 平底レールの横（頭の角・腹・底）。錆と汚れで鈍い。踏面は RAIL_TREAD_MATERIAL。
  // 2026-10-30まで断面ごと1つの材質（金属度0.7・粗さ0.46）で、横まで銀に光っていた
  // （作者指摘）。東急フォトミュージアム 品番02088001741では、レールは頭の上だけが明るい線で、横は暗い。
  // 2026-12-23：色を暗くし、金属の照りを落とした。写真 Sassy 0046 では頭の横から下は際の砂利と同じか
  // それより暗い（頭の横〜腹は踏面の 0.06〜0.08 倍）のに、画面では砂利の 1.1〜1.8 倍の明るい橙の帯だった
  // （金属度 0.35 が、暖かい日の光と空を映していた）。錆は金属として光らない。頭・腹・底の差は頂点色
  // （trackGeometry.ts の RAIL_SIDE_TONE）。頂点色の無い geometry（車庫の柵など）は色がそのまま出る。
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3a332d, metalness: 0.1, roughness: 0.9, vertexColors: true });
  // 縁石（コンクリート）。色は、同じ日なたの水平な面どうしの比で決めた（2026-12-23）：Sassy 0111（大橋の西、
  // 南の歩道の縁、1969年5月）で、縁石の天端 ÷ 歩道 ＝ 1.4、縁石の天端 ÷ 車道 ＝ 2.1（白黒の写真の走査した値を
  // 線形にした比）。前の 0xcac6bb は、画面で縁石が歩道の約2倍・車道の約5倍で、白線と同じ白に見えていた。色みは前のまま。
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x9e9a92, roughness: 0.8 });
  // 現代editionのLOD3路面（REF-WRD-MODERN-ROAD-LOD3-SURFACE）。車道は実測の色、
  // 歩道・島・縁石は宣言値。色はsRGBなので変換して入れる。
  const roadLod3Material = (key: RoadLod3Class | "kerb", roughness: number, side: THREE.Side = THREE.FrontSide) => {
    const [r, g, b] = ROAD_LOD3_TONE[key];
    return withSurfaceDetail(new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace),
      roughness,
      metalness: 0.02,
      side,
    }), groundDetail);
  };
  const roadLod3Mats: Record<RoadLod3Class | "kerb" | "edge", THREE.Material> = {
    carriageway: roadLod3Material("carriageway", 0.94),
    junction: roadLod3Material("junction", 0.94),
    footway: roadLod3Material("footway", 0.88),
    island: roadLod3Material("island", 0.9),
    kerb: roadLod3Material("kerb", 0.82, THREE.DoubleSide),
    // 車道の切れ目の裾。地面に隠れる側なので車道と同じ色で目立たせない。
    edge: roadLod3Material("carriageway", 0.94, THREE.DoubleSide),
  };
  const wireMat = new THREE.MeshStandardMaterial({ color: 0x202725, roughness: 0.42, metalness: 0.72 });
  return {
    asphaltTexture,
    asphaltNormalMap,
    sidewalkTexture,
    groundDetail,
    facadeDetail,
    earthMat,
    modernEarthMat,
    roadMat,
    elevatedDeckMat,
    elevatedWallMat,
    elevatedCeilingMat,
    elevatedMarkingMat,
    elevatedBarrierMat,
    ballastMat,
    railRepairMat,
    railMat,
    curbMat,
    roadLod3Mats,
    wireMat,
  };
}
