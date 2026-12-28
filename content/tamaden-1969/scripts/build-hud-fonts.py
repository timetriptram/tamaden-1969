# 画面に同梱する書体（駅名の Klee One SemiBold と、測った数字の Inconsolata）を、要る字だけ取り出して作る。
#
#   uvx --from 'fonttools[woff]' python -I build-hud-fonts.py <KleeOne-SemiBold.ttf> <Inconsolata[wdth,wght].ttf> <出力のフォルダ>
#
# 元の書体は https://github.com/google/fonts の ofl/kleeone と ofl/inconsolata。
# 字の上下の余白は、字の真ん中が行の真ん中に来るように書き換える。書体ごとに余白が違うと、同じ札に並べた
# 駅名と数字と絵の高さがそろわない（2026-12-25 作者）。CSS の ascent-override は Safari で効かないので、書体の側で直す。
import json, os, sys
from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

klee_path, inconsolata_path, out_dir = sys.argv[1:4]
FONTS = [
    {"file": "hud-stop-name.woff2", "font": "Klee One SemiBold", "source": "https://github.com/google/fonts/tree/main/ofl/kleeone",
     "licence": "SIL Open Font License 1.1 (Copyright 2020 The Klee Project Authors)",
     "path": klee_path, "axes": None, "text": "三上大宿尻屋橋池渋玉茶谷軒通電", "centre": "三上大宿尻屋橋池渋玉茶谷軒通電"},
    # 数字は細い幅。スマホの縦の札に、カメラの値を2行で入れるため。
    {"file": "hud-number.woff2", "font": "Inconsolata（wdth 75・wght 500）", "source": "https://github.com/google/fonts/tree/main/ofl/inconsolata",
     "licence": "SIL Open Font License 1.1 (Copyright 2006 The Inconsolata Project Authors)",
     "path": inconsolata_path, "axes": {"wdth": 75, "wght": 500}, "text": "".join(map(chr, range(0x20, 0x7F))) + "°−‰×", "centre": "0123456789"},
]
manifest = []
for item in FONTS:
    font = TTFont(item["path"])
    if item["axes"]:
        font = instancer.instantiateVariableFont(font, item["axes"])
    options = subset.Options(layout_features=[], name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14], notdef_outline=True)
    cutter = subset.Subsetter(options)
    cutter.populate(text=item["text"])
    cutter.subset(font)
    glyphs, cmap, upem = font.getGlyphSet(), font.getBestCmap(), font["head"].unitsPerEm
    middles = []
    for ch in item["centre"]:
        pen = BoundsPen(glyphs)
        glyphs[cmap[ord(ch)]].draw(pen)
        middles.append((pen.bounds[1] + pen.bounds[3]) / 2)
    ascent = round(upem / 2 + sum(middles) / len(middles))
    descent = ascent - upem
    font["hhea"].ascent, font["hhea"].descent, font["hhea"].lineGap = ascent, descent, 0
    os2 = font["OS/2"]
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = ascent, descent, 0
    os2.usWinAscent, os2.usWinDescent = ascent, -descent
    font.flavor = "woff2"
    font.save(os.path.join(out_dir, item["file"]))
    manifest.append({key: item[key] for key in ("file", "font", "source", "licence", "text")})
with open(os.path.join(out_dir, "hud-fonts.json"), "w") as out:
    json.dump(manifest, out, ensure_ascii=False, indent=2)
    out.write("\n")
