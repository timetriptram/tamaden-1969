#!/usr/bin/env python3
"""
デハ200の主行先板（渋谷⇔二子玉川園）のテクスチャを、作者が撮った保存車の写真4から作る
（2026-10-24 作者指示「行先は博物館の私の写真を使って」）。連結板の字の面は作者が撮った保存車の写真4で横約250 px
しかなく、字がにじんで崩れるので写真からは作らない（TrainSimulator.tsx で描く）。

    python3 content/tamaden-1969/scripts/extract-destination-board.py <作者が撮った保存車の写真4のファイル>

作者が撮った保存車の写真4（手元に置き、commitしない）の板の
四隅を射影変換で正面へ直し、板の寸法（主行先板 682×174 mm、FRONT_DESTINATION_BOARD）の比の
画像にする。光の当たり方のむらを、大きくぼかした明るさで割って消し、白地と黒い字へ寄せる。
板の上の吊り金具と、板の下の縁に映った車体は白で消す。
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

content = Path(__file__).resolve().parents[1]
out = content.parents[1] / "public/tamaden-1969/vehicle/deha200-destination-shibuya-futakotamagawaen.png"
PHOTO_SIZE = (1999, 1500)

# 作者が撮った保存車の写真4（1999×1500）の板の四隅（左上・右上・右下・左下、画素）。角は丸いので縁の直線の延長の交点。
CORNERS = [(575.5, 1046.0), (913.5, 1095.5), (909.75, 1210.75), (572.5, 1147.5)]
WIDTH, HEIGHT = 1024, round(1024 * 174 / 682)
WHITE = np.array([244, 242, 236])
INK = np.array([22, 22, 24])


def perspective_coefficients(source, target):
    rows, values = [], []
    for (x, y), (u, v) in zip(source, target):
        rows.append([u, v, 1, 0, 0, 0, -u * x, -v * x])
        values.append(x)
        rows.append([0, 0, 0, u, v, 1, -u * y, -v * y])
        values.append(y)
    return tuple(np.linalg.solve(np.array(rows), np.array(values)))


def main():
    photo = Path(sys.argv[1])
    image = Image.open(photo).convert("RGB")
    # 四隅の画素は、この大きさの、作者が撮った保存車の写真4で読んだ値。違う大きさなら別の版の写真。
    assert image.size == PHOTO_SIZE, f"作者が撮った保存車の写真4の大きさが {image.size}（{PHOTO_SIZE} のはず）"
    target = [(0, 0), (WIDTH, 0), (WIDTH, HEIGHT), (0, HEIGHT)]
    warped = image.transform((WIDTH, HEIGHT), Image.PERSPECTIVE, perspective_coefficients(CORNERS, target), Image.BICUBIC)
    gray = np.asarray(warped.convert("L")).astype(float)
    background = np.asarray(
        Image.fromarray(gray.astype("uint8")).filter(ImageFilter.MaxFilter(31)).filter(ImageFilter.GaussianBlur(25))
    ).astype(float)
    normalized = np.clip(gray / np.maximum(background, 1), 0, 1)
    t = np.clip((normalized - 0.5) / (0.82 - 0.5), 0, 1)
    t = t * t * (3 - 2 * t)
    # 字の外（吊り金具・縁の映り込み）は白。字は板の高さの 0.15〜0.85、横は 0.02〜0.98 に収まる。
    ys, xs = np.mgrid[0:HEIGHT, 0:WIDTH]
    outside = (ys < HEIGHT * 0.12) | (ys > HEIGHT * 0.875) | (xs < WIDTH * 0.02) | (xs > WIDTH * 0.98)
    t[outside] = 1
    rgb = (INK[None, None, :] * (1 - t[..., None]) + WHITE[None, None, :] * t[..., None]).astype("uint8")
    # 板の縁の厚み（写真では白い板の縁が灰に見える）。
    rgb[:3, :] = rgb[-3:, :] = (150, 150, 146)
    rgb[:, :3] = rgb[:, -3:] = (150, 150, 146)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb).save(out, optimize=True)
    print(out, WIDTH, HEIGHT)



if __name__ == "__main__":
    main()
