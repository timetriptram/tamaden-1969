/*
 * デハ200の車番と社紋の文字（canvasへ描く）。
 *
 * 1969年のSassy 0070・0110（正面の「206」）、0104・0117・0129（側面の車番と
 * 「T.K.K.」）の文字は、太さの均一な線を丸く曲げた太いサンセリフで、「2」は下が
 * 水平、「0」は縦長の楕円、「6」は上が開いた渦（2026-10-20）。システムの書体では
 * 端末ごとに字形が変わるので、字は線（stroke）で自前に描く。
 * 2026-10-22（作者指摘「車番のフォントが合っていない」）：Sassy 0070・0110の正面の
 * 「206」は、1字の幅が高さとほぼ同じ横に広い字で、線の端は平らに切られている。正面の
 * 車番は widthScale で字を横に広げ、cap "butt" で端を切る。
 *
 * 字の座標は高さ1、幅 advance の箱の中（y は上が0、下が1）。
 */

type Glyph = { advance: number; draw: (path: CanvasRenderingContext2D) => void };

const W = 0.6;

const GLYPHS: Record<string, Glyph> = {
  "0": { advance: W, draw: (c) => { c.ellipse(W / 2, 0.5, W / 2, 0.5, 0, 0, Math.PI * 2); } },
  "1": { advance: W, draw: (c) => { c.moveTo(W * 0.22, 0.2); c.lineTo(W * 0.55, 0); c.lineTo(W * 0.55, 1); } },
  "2": { advance: W, draw: (c) => {
    c.moveTo(0.02, 0.25);
    c.bezierCurveTo(0.04, -0.06, W - 0.02, -0.06, W - 0.02, 0.27);
    // Sassy 0070の「2」は肩から下へ、ほぼまっすぐな斜めの線で左下の底へ降りる。
    c.bezierCurveTo(W - 0.02, 0.45, W * 0.55, 0.6, 0.0, 1);
    c.lineTo(W, 1);
  } },
  "3": { advance: W, draw: (c) => {
    c.moveTo(0.02, 0.18);
    c.bezierCurveTo(0.12, -0.05, W, -0.04, W - 0.04, 0.24);
    c.bezierCurveTo(W - 0.08, 0.44, W * 0.5, 0.47, W * 0.32, 0.47);
    c.moveTo(W * 0.32, 0.47);
    c.bezierCurveTo(W + 0.04, 0.47, W + 0.02, 1.0, W * 0.45, 1.0);
    c.bezierCurveTo(0.18, 1.0, 0.04, 0.92, 0.0, 0.8);
  } },
  "4": { advance: W, draw: (c) => {
    // 縦の線は字の高さいっぱい、斜めの線は縦の線の上端から横の線の左端へ（頂の角は miterLimit で平らに落ちる）。
    c.moveTo(W * 0.7, 1); c.lineTo(W * 0.7, 0.02); c.lineTo(0.02, 0.68); c.lineTo(W, 0.68);
  } },
  "5": { advance: W, draw: (c) => {
    c.moveTo(W - 0.02, 0);
    c.lineTo(0.06, 0);
    c.lineTo(0.03, 0.44);
    c.bezierCurveTo(0.3, 0.3, W + 0.04, 0.38, W, 0.7);
    c.bezierCurveTo(W - 0.04, 1.06, 0.06, 1.06, 0.0, 0.82);
  } },
  "6": { advance: W, draw: (c) => {
    c.moveTo(W - 0.05, 0.12);
    c.bezierCurveTo(W * 0.75, -0.04, 0.0, -0.06, 0.0, 0.62);
    c.ellipse(W / 2, 0.69, W / 2, 0.31, 0, Math.PI, Math.PI * 3);
  } },
  "7": { advance: W, draw: (c) => { c.moveTo(0, 0); c.lineTo(W, 0); c.lineTo(W * 0.32, 1); } },
  "8": { advance: W, draw: (c) => {
    c.ellipse(W / 2, 0.25, W * 0.42, 0.25, 0, 0, Math.PI * 2);
    c.moveTo(W, 0.73);
    c.ellipse(W / 2, 0.73, W / 2, 0.27, 0, 0, Math.PI * 2);
  } },
  "9": { advance: W, draw: (c) => {
    c.ellipse(W / 2, 0.31, W / 2, 0.31, 0, 0, Math.PI * 2);
    c.moveTo(W, 0.38);
    c.bezierCurveTo(W, 1.06, W * 0.25, 1.04, 0.05, 0.88);
  } },
  T: { advance: 0.62, draw: (c) => { c.moveTo(0, 0); c.lineTo(0.62, 0); c.moveTo(0.31, 0); c.lineTo(0.31, 1); } },
  K: { advance: 0.6, draw: (c) => { c.moveTo(0.04, 0); c.lineTo(0.04, 1); c.moveTo(0.6, 0); c.lineTo(0.06, 0.6); c.moveTo(0.24, 0.42); c.lineTo(0.62, 1); } },
  ".": { advance: 0.12, draw: (c) => { c.moveTo(0.06, 0.97); c.lineTo(0.06, 0.98); } },
};

/*
 * 塗りの字形（2026-10-24 作者指示「車番の字がリアルでない、博物館の写真から再現できないか」）。
 * 作者が撮った保存車の写真4の正面の「204」（保存車、立体の切り文字）を射影変換で正面へ直し、字の外形を
 * 測って輪郭を描き直した（写真の字は高さ約38 pxで、そのまま切り抜くと輪郭が波打つ）。字の高さを1として：
 *   「2」幅0.80、上の鉤の先は下の縁が横に切れて左へ垂れ、斜めの線で左下へ降りて、底の横線（太さ0.16）は字の幅いっぱい。
 *   「0」幅0.90、縦の線が太く（0.21）上が0.17・下が0.14の楕円。
 *   「4」幅0.86、縦の線（0.22）は下まで通り、内側の三角の空き、横線（0.66〜0.82）は縦の線の右へ短く突き出る
 *   （2026-10-24 作者指摘「実写は横棒が突き出ているのにトポロジーが変」で直した。初版は横線が縦の線で終わっていた）。
 * 写真は額の曲面と見上げで字が斜めに写るので、縦の線を鉛直へ戻して測った。字の間は約0.2。輪郭は path を偶奇で塗る。
 */
type FilledGlyph = { advance: number; draw: (path: CanvasRenderingContext2D) => void };

const FILLED_GLYPHS: Record<string, FilledGlyph> = {
  "2": { advance: 0.8, draw: (c) => {
    // 鉤の先（左）は下の縁が横に切れる。
    c.moveTo(0.11, 0.38);
    c.bezierCurveTo(0.1, 0.12, 0.24, 0.0, 0.46, 0.0);
    c.bezierCurveTo(0.66, 0.0, 0.8, 0.11, 0.8, 0.28);
    c.bezierCurveTo(0.8, 0.42, 0.7, 0.5, 0.52, 0.6);
    c.bezierCurveTo(0.36, 0.68, 0.25, 0.74, 0.24, 0.84);
    c.lineTo(0.77, 0.84);
    c.lineTo(0.77, 1.0);
    c.lineTo(0.0, 1.0);
    c.lineTo(0.0, 0.9);
    c.bezierCurveTo(0.02, 0.74, 0.18, 0.62, 0.38, 0.52);
    c.bezierCurveTo(0.54, 0.43, 0.62, 0.36, 0.62, 0.27);
    c.bezierCurveTo(0.62, 0.18, 0.55, 0.14, 0.45, 0.14);
    c.bezierCurveTo(0.34, 0.14, 0.27, 0.22, 0.26, 0.36);
    c.closePath();
  } },
  "0": { advance: 0.9, draw: (c) => {
    c.ellipse(0.45, 0.5, 0.45, 0.5, 0, 0, Math.PI * 2);
    c.moveTo(0.45 + 0.235, 0.515);
    c.ellipse(0.45, 0.515, 0.235, 0.345, 0, 0, Math.PI * 2);
  } },
  "4": { advance: 0.86, draw: (c) => {
    // 縦の線（0.58〜0.80）は下まで通り、横線（0.66〜0.82）は縦の線の右へ0.06突き出て端が丸い。
    c.moveTo(0.62, 0.0);
    c.lineTo(0.8, 0.0);
    c.lineTo(0.8, 0.66);
    c.lineTo(0.82, 0.66);
    c.arc(0.82, 0.74, 0.08, -Math.PI / 2, Math.PI / 2);
    c.lineTo(0.8, 0.82);
    c.lineTo(0.8, 1.0);
    c.lineTo(0.58, 1.0);
    c.lineTo(0.58, 0.82);
    c.lineTo(0.0, 0.82);
    c.lineTo(0.0, 0.68);
    c.closePath();
    c.moveTo(0.58, 0.35);
    c.lineTo(0.58, 0.66);
    c.lineTo(0.27, 0.66);
    c.closePath();
  } },
  // 「6」は写真に無い（保存車は204）。2026-11-07 作者指示「保存車の写真も参考に上手く作って」で、
  // 作者が撮った保存車の写真4の「2・0」の作りから起こした：下の丸は「0」と同じ太さ（縦0.21、上0.16・下0.14）、
  // 上の鉤は「2」の鉤の先と同じく水平に切る。幅は「2」と「0」の間の0.84。
  "6": { advance: 0.84, draw: (c) => {
    // 外形：鉤の先 → 上 → 左の縦の線 → 丸の下 → 丸の右 → 丸の上 → 縦の線の内側を上って鉤の内側へ。
    c.moveTo(0.79, 0.22);
    c.bezierCurveTo(0.75, 0.07, 0.63, 0.0, 0.46, 0.0);
    c.bezierCurveTo(0.17, 0.0, 0.0, 0.25, 0.0, 0.62);
    c.bezierCurveTo(0.0, 0.85, 0.18, 1.0, 0.42, 1.0);
    c.bezierCurveTo(0.66, 1.0, 0.84, 0.86, 0.84, 0.66);
    c.bezierCurveTo(0.84, 0.45, 0.66, 0.32, 0.45, 0.32);
    c.bezierCurveTo(0.35, 0.32, 0.27, 0.35, 0.21, 0.41);
    c.bezierCurveTo(0.23, 0.25, 0.32, 0.16, 0.46, 0.16);
    c.bezierCurveTo(0.54, 0.16, 0.6, 0.18, 0.62, 0.22);
    c.closePath();
    // 丸の内（偶奇で抜く）。
    c.moveTo(0.42 + 0.215, 0.665);
    c.ellipse(0.42, 0.665, 0.215, 0.19, 0, 0, Math.PI * 2);
  } },
};

/** text の字がすべて塗りの字形を持つか。 */
export function hasFilledGlyphs(text: string) {
  return [...text].every((ch) => FILLED_GLYPHS[ch]);
}

export type LetteringStyle = {
  /** 線の太さ（字の高さに対する割合）。 */
  weight: number;
  /** 字と字の間（字の高さに対する割合）。 */
  tracking: number;
  color: string;
  /** 立体の切り文字の影（無ければ塗りの文字）。 */
  shadow?: string;
  /** 字の横の倍率（字形の幅 advance に掛ける。線の太さは変えない）。 */
  widthScale?: number;
  /** 線の端の形。正面の車番の切り文字は端を平らに切る（Sassy 0070・0110）。 */
  cap?: "round" | "butt";
  /** 塗りの字形（FILLED_GLYPHS、作者が撮った保存車の写真4から）で描く。weight・cap・widthScale は使わない。 */
  filled?: boolean;
};

/** text の字の並びの幅（字の高さ1あたり、線の太さの張り出しを含む）。 */
export function letteringWidth(text: string, style: Pick<LetteringStyle, "weight" | "tracking" | "widthScale" | "filled">) {
  if (style.filled) {
    const filled = [...text].map((ch) => FILLED_GLYPHS[ch]);
    if (filled.some((glyph) => !glyph)) throw new Error(`vehicleLettering: 塗りの字形が無い文字を含む「${text}」`);
    return filled.reduce((sum, glyph) => sum + glyph.advance, 0) + style.tracking * (filled.length - 1);
  }
  const glyphs = [...text].map((ch) => GLYPHS[ch]);
  if (glyphs.some((glyph) => !glyph)) throw new Error(`vehicleLettering: 字形が無い文字を含む「${text}」`);
  const widthScale = style.widthScale ?? 1;
  return glyphs.reduce((sum, glyph) => sum + glyph.advance * widthScale, 0) + style.tracking * (glyphs.length - 1) + style.weight;
}

/** canvas の中央に、字の高さ height（px）で text を描く。 */
export function drawLettering(context: CanvasRenderingContext2D, text: string, height: number, style: LetteringStyle) {
  const width = letteringWidth(text, style) * height;
  if (style.filled) {
    const left = (context.canvas.width - width) / 2;
    const top = (context.canvas.height - height) / 2;
    const fillAll = (dx: number, dy: number, color: string) => {
      let cursor = left;
      context.save();
      context.fillStyle = color;
      [...text].forEach((ch) => {
        const glyph = FILLED_GLYPHS[ch];
        context.save();
        context.translate(cursor + dx, top + dy);
        context.scale(height, height);
        context.beginPath();
        glyph.draw(context);
        context.restore();
        context.fill("evenodd");
        cursor += (glyph.advance + style.tracking) * height;
      });
      context.restore();
    };
    // 切り文字の厚みの影（右下へ）。
    if (style.shadow) fillAll(height * 0.035, height * 0.05, style.shadow);
    fillAll(0, 0, style.color);
    return;
  }
  const x = (context.canvas.width - width) / 2 + (style.weight * height) / 2;
  const y = (context.canvas.height - height) / 2;
  const widthScale = style.widthScale ?? 1;
  const strokeAll = (dx: number, dy: number, color: string) => {
    let cursor = x;
    context.save();
    context.strokeStyle = color;
    context.lineWidth = style.weight * height;
    context.lineCap = style.cap ?? "round";
    context.lineJoin = style.cap === "butt" ? "miter" : "round";
    // 鋭い角（「4」の頂・「2」の左下）の miter は線の太さの何倍もの棘になり、字が傾いて見えた
    // （2026-10-23 作者指摘「車番のゆがみ」）。棘になる角だけ平らに落とす。
    context.miterLimit = 1.5;
    [...text].forEach((ch) => {
      const glyph = GLYPHS[ch];
      context.save();
      context.translate(cursor + dx, y + dy);
      context.scale(height * widthScale, height);
      context.beginPath();
      glyph.draw(context);
      context.restore();
      // 道は字の箱の座標で作り、線の太さは画素で付ける（拡大したまま stroke すると太さも拡大される）。
      context.stroke();
      cursor += (glyph.advance * widthScale + style.tracking) * height;
    });
    context.restore();
  };
  if (style.shadow) strokeAll(height * 0.035, height * 0.05, style.shadow);
  strokeAll(0, 0, style.color);
}
