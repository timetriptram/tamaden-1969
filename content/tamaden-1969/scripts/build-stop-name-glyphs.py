# -*- coding: utf-8 -*-
# 停留場名に要る字だけ Klee One SemiBold から輪郭を取り出し、canvas の Path2D で描ける
# SVG path（y は下向き、1 em = unitsPerEm）にして JSON へ書く。
# 看板の字（道玄坂商店）にも使う。そのときは書体名・出典・ライセンスを4〜6番目の
# 引数で渡す（省略すると Klee One SemiBold のもの）。
import json, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

font_path, out_path, text = sys.argv[1], sys.argv[2], sys.argv[3]
font_name = sys.argv[4] if len(sys.argv) > 4 else "Klee One SemiBold"
font_source = sys.argv[5] if len(sys.argv) > 5 else "https://github.com/google/fonts/tree/main/ofl/kleeone"
font_licence = sys.argv[6] if len(sys.argv) > 6 else "SIL Open Font License 1.1 (Copyright 2020 The Klee Project Authors)"
font = TTFont(font_path)
upem = font["head"].unitsPerEm
ascent = font["hhea"].ascent
glyphset = font.getGlyphSet()
cmap = font.getBestCmap()
glyphs = {}
for ch in sorted(set(text)):
    name = cmap[ord(ch)]
    pen = SVGPathPen(glyphset)
    # フォントの y 上向き・原点はベースライン → canvas の y 下向き・原点は em の左上。
    glyphset[name].draw(TransformPen(pen, (1, 0, 0, -1, 0, ascent)))
    glyphs[ch] = {"advance": glyphset[name].width, "d": pen.getCommands()}
json.dump({
    "font": font_name,
    "source": font_source,
    "licence": font_licence,
    "unitsPerEm": upem,
    "ascent": ascent,
    "descent": -font["hhea"].descent,
    "glyphs": glyphs,
}, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(glyphs), "glyphs", upem)
