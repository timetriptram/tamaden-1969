#!/usr/bin/env python3
"""
デハ200の客室の両開き戸の上の「出口」の札のテクスチャを、作者が撮った保存車の写真 DSC02346
（2026-11-07、B車体の壁の側の両開き戸にほぼ正対）から作る（2026-12-22 作者「ここの ←出口 の
テクスチャを置いて」。行先板と同じやり方、scripts/extract-destination-board.py）。

    python3 content/tamaden-1969/scripts/extract-exit-sign.py <DSC02346.JPG>

写真（手元に置き、commit しない）の札の四隅を射影変換で正面へ直し、札の寸法（145×105 mm、
REF-VEH-DEHA200-INTERIOR-LAYOUT の exitSigns）の比の画像にする。札の白い地（矢印と字の間の帯）を
白の基準にして、照明の色かぶりと暗さを直す。字と矢印は写真のまま（描き足さない）。
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

content = Path(__file__).resolve().parents[1]
out = content.parents[1] / "public/tamaden-1969/vehicle/deha200-exit-sign.png"
PHOTO_SIZE = (7008, 4672)

# DSC02346（7008×4672）の札の四隅（左上・右上・右下・左下、画素）。角は丸いので縁の直線の延長の交点。
CORNERS = [(1496, 1164), (1752, 1155), (1781, 1339), (1524, 1349)]
# 写真の札は幅 約257画素。それより細かくしても絵は増えないので、同じ細かさにする。
WIDTH, HEIGHT = 256, round(256 * 105 / 145)
WHITE = np.array([241, 239, 232])


def perspective_coefficients(source, target):
    rows, values = [], []
    for (x, y), (u, v) in zip(source, target):
        rows.append([u, v, 1, 0, 0, 0, -u * x, -v * x])
        values.append(x)
        rows.append([0, 0, 0, u, v, 1, -u * y, -v * y])
        values.append(y)
    return tuple(np.linalg.solve(np.array(rows, float), np.array(values, float)))


def main():
    image = Image.open(Path(sys.argv[1])).convert("RGB")
    assert image.size == PHOTO_SIZE, f"写真の大きさが {image.size}（{PHOTO_SIZE} のはず）"
    target = [(0, 0), (WIDTH, 0), (WIDTH, HEIGHT), (0, HEIGHT)]
    warped = image.transform((WIDTH, HEIGHT), Image.PERSPECTIVE, perspective_coefficients(CORNERS, target), Image.BICUBIC)
    rgb = np.asarray(warped).astype(float)
    # 白の基準：矢印と字の間の、何も描いていない帯（札の上から 42〜48 mm、左から 20〜125 mm）。
    band = rgb[round(HEIGHT * 42 / 105):round(HEIGHT * 48 / 105), round(WIDTH * 20 / 145):round(WIDTH * 125 / 145)]
    rgb = np.clip(rgb * (WHITE / band.reshape(-1, 3).mean(axis=0)), 0, 255).astype("uint8")
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb).save(out, optimize=True)
    print(out, WIDTH, HEIGHT)


if __name__ == "__main__":
    main()
