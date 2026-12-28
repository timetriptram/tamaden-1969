#!/usr/bin/env python3
"""作成録（notes/）の図と、動く図（GIF）を描く。

  python3 content/tamaden-1969/scripts/plot-notes-diagrams.py [plan section axles beat hunting train profile pitch] [--cutouts <フォルダ>]

axles・beat・hunting・train の車両と台車は略図でなく作品の3Dで、先に capture-vehicle-cutouts.mjs で撮っておく
（置き場は --cutouts、既定は work/notes-cutouts）。影は図の中で付ける。

要る物：numpy、Pillow（書体はヒラギノ角ゴ。macOS）、ffmpeg（GIF）、node と esbuild（作品の線路と揺れの値を読む）。
図に入る数は、作品のコードとデータから読む：
  plan     昔の線路（routeFrame.ts）と、今の建物（public/…/modern/landmarks、PLATEAU LOD2）の平面
  section  首都高の床の断面。PLATEAU の橋（…-brid-2025-v1.json）と、点群の面の高さ（…-deck-lidar-v1.json）
  axles    車軸の数の比べ。デハ200形は作品の3D、ふつうの2両は形を決めない模式図
  beat     5軸が継目を踏む順。間隔は車軸の間隔と速さ（40 km/h）だけで決まる
  hunting  蛇行動の波長（rideMotion.ts、Klingel の式。踏面の勾配は仮定）
  train    編成を真上から見た蛇行動。台車はそれぞれの波長でうねり、車体は両端の台車とつなぎ目の台車に載って付いていく
  profile  渋谷から三軒茶屋までの、レールの高さ（tamadenRoute.ts）
  pitch    速さと、モーターの音の高さ（tractionModel.ts の回転数に、1回転の回数を掛ける。31回は仮定）
"""
import glob, json, math, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

BASE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
REPO = os.path.abspath(os.path.join(BASE, "../.."))
OUT = os.path.join(BASE, "notes/images")
K = 2  # 静止画は2倍で描く
INK, SUB, PALE = "#222222", "#666666", "#e9e7e1"
GREEN, CREAM, BLUE, ORANGE, RED = "#2f7d46", "#efe2bd", "#1f4e8c", "#c8701e", "#c0392b"


def font(px, bold=False):
    return ImageFont.truetype("/System/Library/Fonts/ヒラギノ角ゴシック W%d.ttc" % (6 if bold else 3), int(px))


def runtime_values():
    """線路の点（2 m おき）と蛇行動の波長を、作品のコードから読む。"""
    src = """import { vehicleTrackPoint } from "%(b)s/runtime/routeFrame.ts";
import { END_BOGIE_HUNTING_WAVELENGTH_M as end, CENTRE_AXLE_HUNTING_WAVELENGTH_M as mid } from "%(b)s/runtime/rideMotion.ts";
const pts = []; for (let m = 0; m <= 1000; m += 2) { const a = vehicleTrackPoint(m, 0), b = vehicleTrackPoint(m, 1); pts.push([a.x, a.y, a.z, b.x - a.x, b.z - a.z]); }
console.log(JSON.stringify({ pts, end, mid }));""" % {"b": BASE}
    return run_ts(src)


def run_ts(src):
    esbuild = sorted(glob.glob(os.path.join(REPO, "node_modules/.pnpm/esbuild@*/node_modules/esbuild/bin/esbuild")))[-1]
    js = subprocess.run([esbuild, "--bundle", "--platform=node", "--format=esm", "--loader=ts", "--log-level=error"],
                        input=src, capture_output=True, text=True, check=True, cwd=REPO).stdout
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "values.mjs")
        open(path, "w").write(js)
        return json.loads(subprocess.run(["node", path], capture_output=True, text=True, check=True).stdout)


def route_and_motor():
    """停留場、レールの高さ（10 m おき）、時速1 km ごとのモーターの回転数（毎秒）を、作品のコードから読む。"""
    return run_ts("""import { STOPS, ROUTE_LENGTH, elevationFor } from "%(b)s/runtime/tamadenRoute.ts";
import { motorRps } from "%(b)s/runtime/tractionModel.ts";
const y = []; for (let m = 0; m <= ROUTE_LENGTH; m += 10) y.push([m, elevationFor(m)]);
console.log(JSON.stringify({ stops: STOPS.map((s) => [s.name, s.distanceM, elevationFor(s.distanceM)]), y, rev: Array.from({ length: 41 }, (_, v) => motorRps(v)) }));""" % {"b": BASE})


def save_jpg(image, name):
    image.save(os.path.join(OUT, name), quality=88, optimize=True, progressive=True)
    print(name, image.size)


def save_gif(frames, name, fps):
    with tempfile.TemporaryDirectory() as tmp:
        for i, frame in enumerate(frames):
            frame.save(os.path.join(tmp, "%04d.png" % i))
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps), "-i", os.path.join(tmp, "%04d.png"),
                        "-vf", "split[a][b];[a]palettegen=max_colors=255:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
                        os.path.join(OUT, name)], check=True)
    print(name, frames[0].size, len(frames), os.path.getsize(os.path.join(OUT, name)) // 1024, "KB")


def plan(values):
    """昔の線路と、今の建物の平面。北が上。"""
    x0, x1, z0, z1, s = -440, 80, -75, 215, 3.1 * K
    top = 62 * K
    im = Image.new("RGB", (int((x1 - x0) * s), int((z1 - z0) * s) + top), "#f7f5f0")
    d = ImageDraw.Draw(im)
    at = lambda x, z: ((x - x0) * s, (z - z0) * s + top)
    folder = os.path.join(REPO, "public/tamaden-1969/modern/landmarks")
    marks = json.load(open(os.path.join(folder, "index-all.json")))["landmarks"]
    marks.sort(key=lambda m: m["id"] == "shibuya-station-block")
    for mark in marks:
        mesh = json.load(open(os.path.join(folder, mark["path"])))
        cx, _, cz = mesh["centroid"]
        if not (x0 - 80 < cx / 100 < x1 + 80 and z0 - 80 < cz / 100 < z1 + 80):
            continue
        color = "#e3b47c" if mark["id"] == "shibuya-station-block" else "#d6d3cb"
        for group in mesh["groups"]:
            p = group["positions"]
            for i in range(0, len(p), 9):
                tri = [at((cx + p[i + j]) / 100, (cz + p[i + j + 2]) / 100) for j in (0, 3, 6)]
                d.polygon(tri, fill=color, outline=color)
    for lateral in (-1.4, 1.4):
        line = [at(x + lx * lateral, z + lz * lateral) for x, _, z, lx, lz in values["pts"][:330]]
        d.line(line, fill=GREEN, width=int(.55 * s), joint="curve")
    d.rectangle((0, 0, im.width, top), fill="#ffffff")
    d.text((20 * K, 15 * K), "今の渋谷に、1969年の線路を重ねる", font=font(24 * K, True), fill=INK)
    sx, sz = values["pts"][0][0], values["pts"][0][2]
    cx, cy = at(sx, sz)
    d.ellipse((cx - 7 * K, cy - 7 * K, cx + 7 * K, cy + 7 * K), fill="#ffffff", outline=GREEN, width=3 * K)
    # 凡例と物差しは、題の帯の右に置く（地図の上に字をかぶせない）。
    x = im.width - 770 * K
    for color, text, w in ((GREEN, "玉電の線路（1969年）", 215), ("#e3b47c", "渋谷マークシティ", 180)):
        d.rectangle((x, 26 * K, x + 26 * K, 40 * K), fill=color)
        d.text((x + 34 * K, 33 * K), text, font=font(16 * K), fill=INK, anchor="lm")
        x += w * K
    d.ellipse((x, 25 * K, x + 14 * K, 39 * K), fill="#ffffff", outline=GREEN, width=3 * K)
    d.text((x + 22 * K, 33 * K), "玉電の渋谷駅", font=font(16 * K), fill=INK, anchor="lm")
    x += 140 * K
    d.line((x + 10 * K, 40 * K, x + 10 * K + 50 * s, 40 * K), fill=INK, width=2 * K)
    d.text((x + 10 * K + 25 * s, 22 * K), "50 m", font=font(15 * K), fill=INK, anchor="mm")
    return im


def draw_plan(values):
    save_jpg(plan(values), "markcity-plan.jpg")


def section_at(values, route_m, half=16):
    x0, rail, z0, lx, lz = values["pts"][route_m // 2]
    tx, tz = -lz, lx
    derived = os.path.join(BASE, "reference/geospatial-derived")
    bridges = json.load(open(os.path.join(derived, "tamaden-corridor-brid-2025-v1.json")))["bridges"]
    lines = []
    for bridge in bridges:
        for surface in bridge["surfaces"]:
            for polygon in surface["polygons"]:
                p = polygon["points"][:3]
                w = [(a[0] - x0) * tx + (a[2] - z0) * tz for a in p]
                cut = []
                for i in range(3):
                    a, b, wa, wb = p[i], p[(i + 1) % 3], w[i], w[(i + 1) % 3]
                    if (wa < 0) != (wb < 0):
                        t = wa / (wa - wb)
                        q = [a[j] + t * (b[j] - a[j]) for j in range(3)]
                        cut.append(((q[0] - x0) * lx + (q[2] - z0) * lz, q[1] - rail))
                if len(cut) == 2 and max(abs(cut[0][0]), abs(cut[1][0])) < half:
                    lines.append(cut)
    lidar = json.load(open(os.path.join(derived, "tamaden-expressway-deck-lidar-v1.json")))
    grid, dots = lidar["grid"], []
    for i in range(-half * 4, half * 4 + 1):
        u = i / 4
        col = int((x0 + u * lx - grid["originX"]) // grid["cellM"])
        row = int((z0 + u * lz - grid["originZ"]) // grid["cellM"])
        for start, heights in lidar["heightsCm"].get(str(row), []):
            if start <= col < start + len(heights):
                dots.append((u, heights[col - start] / 100 - rail))
    return lines, dots


def deck_gaps(lines, dots):
    """床の上の面から、点群の面までの高さの幅。縁の壁の所は除く。"""
    lo, hi = min(p[0] for l in lines for p in l), max(p[0] for l in lines for p in l)
    gaps = []
    for u, y in dots:
        if lo + 1 < u < hi - 1:
            tops = [a[1] + (u - a[0]) / (b[0] - a[0]) * (b[1] - a[1]) for a, b in lines if min(a[0], b[0]) <= u <= max(a[0], b[0]) and abs(a[0] - b[0]) > .01]
            if tops:
                gaps.append(y - max(tops))
    return min(gaps), max(gaps)


def draw_section(values, route_m=900):
    """首都高の床の断面。床の所だけを、縦横同じ縮尺で見せる。"""
    lines, dots = section_at(values, route_m)
    edges = [p[0] for line in lines for p in line]
    lo, hi = min(edges), max(edges)
    dots = [q for q in dots if lo <= q[0] <= hi and 5 < q[1] < 12]
    s, left, top, y_top = 72, 150, 170, 11.3
    im = Image.new("RGB", (1600, 600), "#ffffff")
    d = ImageDraw.Draw(im)
    at = lambda u, y: (left + (u - lo) * s, top + (y_top - y) * s)
    d.text((40, 30), "首都高の床を、同じ所で切って重ねる", font=font(34, True), fill=INK)
    d.text((40, 82), "上通の先、渋谷区の側。縦も横も同じ縮尺、高さは玉電のレールの面から", font=font(23), fill=SUB)
    for line in lines:
        d.line([at(*line[0]), at(*line[1])], fill=BLUE, width=6)
    for u, y in dots:
        x, z = at(u, y)
        d.ellipse((x - 7, z - 7, x + 7, z + 7), fill=ORANGE)
    d.ellipse((1130, 42, 1146, 58), fill=ORANGE)
    d.text((1156, 50), "点群で測った面", font=font(22, True), fill=ORANGE, anchor="lm")
    d.line((1126, 92, 1150, 92), fill=BLUE, width=6)
    d.text((1156, 92), "PLATEAU の高架", font=font(22, True), fill=BLUE, anchor="lm")
    for y in range(6, 12):
        yy = at(lo, y)[1]
        if top - 20 < yy < 560:
            d.line((left - 40, yy, left - 28, yy), fill=SUB, width=2)
            d.text((left - 48, yy), "%d m" % y, font=font(20), fill=SUB, anchor="rm")
    # 縁の壁の天端から床まで。右の端の、いちばん高い点と、床の線のいちばん低い段で測る。
    wall = max(p[1] for line in lines for p in line if hi - p[0] < .7)
    floor = [y for y in sorted({round(p[1], 2) for line in lines for p in line if .2 < hi - p[0] < .9}) if y < wall - 1][-1]
    a, b = at(hi, wall)[1], at(hi, floor)[1]
    print("壁の天端 − 床 = %.2f m、点群 − 床 = %.2f〜%.2f m" % (wall - floor, *deck_gaps(lines, dots)))
    x = at(hi, 0)[0] + 24
    for y in (a, b):
        d.line((x - 10, y, x + 10, y), fill=RED, width=3)
    d.line((x, a, x, b), fill=RED, width=3)
    d.text((x + 18, (a + b) / 2), "2.00 m", font=font(26, True), fill=RED, anchor="lm")
    save_jpg(im, "deck-section.jpg")


AXLES = [7.735, 6.235, 0, -6.235, -7.735]  # つなぎ目からの車軸の位置（m、先頭が正。railJoints.ts の注記の値）
WHEEL_R = .255  # 車輪の半径（m）
CUTOUTS = os.path.join(REPO, "work/notes-cutouts")


def cutout(name, scale):
    """白と黒の背景で撮った2枚から背景を抜き、scale（px/m）に縮める。"""
    white, black = (np.asarray(Image.open(os.path.join(CUTOUTS, "%s-%s.png" % (name, tone))).convert("RGB")).astype(float) for tone in ("white", "black"))
    ground = white[2, 2].mean() - black[2, 2].mean()
    alpha = np.clip(1 - (white - black).mean(axis=2) / ground, 0, 1)
    alpha[alpha < .02] = 0
    color = np.clip(black / np.maximum(alpha, .02)[..., None], 0, 255)
    # 縮めるときに縁へ黒が混ざらないよう、透明度を掛けた色で縮める。
    k = scale / json.load(open(os.path.join(CUTOUTS, "cutouts.json")))["pxPerM"]
    size = (round(white.shape[1] * k), round(white.shape[0] * k))
    shrink = lambda channel: np.asarray(Image.fromarray(channel.astype("float32"), "F").resize(size, Image.LANCZOS))
    a = np.clip(shrink(alpha), 0, 1)
    rgb = [np.clip(shrink(color[..., i] * alpha) / np.maximum(a, .004), 0, 255) for i in range(3)]
    return Image.fromarray(np.dstack(rgb + [a * 255]).round().astype("uint8"), "RGBA")


def shadow_of(mask, blur, opacity):
    """透明度の絵から、ぼかした影を作る。"""
    soft = mask.filter(ImageFilter.GaussianBlur(blur)).point(lambda v: int(v * opacity))
    layer = Image.new("RGBA", mask.size, (28, 30, 34, 0))
    layer.putalpha(soft)
    return layer


def side_train(s):
    """真横のデハ200形と、足もとの影。画の中心がつなぎ目。(絵, レールの面の y)。s は 1 m の px。"""
    train = cutout("side", s)
    rail = train.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox()[3] - .025 * s  # 車輪のつばの分だけ上
    ground = Image.new("L", train.size, 0)
    d = ImageDraw.Draw(ground)
    c, y = train.width / 2, rail + .2 * s
    d.ellipse((c - 10.1 * s, y - .13 * s, c + 10.1 * s, y + .13 * s), fill=150)
    out = shadow_of(ground, .13 * s, .75)
    near = Image.new("L", train.size, 0)
    d = ImageDraw.Draw(near)
    for x in AXLES:
        d.ellipse((c + x * s - .34 * s, rail + .08 * s, c + x * s + .34 * s, rail + .2 * s), fill=255)
    out.alpha_composite(shadow_of(near, .06 * s, .6))
    return out, train, rail


def paste(im, layer, x, y):
    """はみ出してもよい alpha 合成。"""
    x, y = round(x), round(y)
    im.paste(layer, (x, y), layer)


def track_side(d, x0, x1, rail, s, gap=None):
    """横から見たレールと、影の落ちる路面。"""
    d.rectangle((x0, rail + .13 * s, x1, rail + .5 * s), fill="#e4e1da")
    pieces = [(x0, x1)] if gap is None else [(x0, gap - .05 * s), (gap + .05 * s, x1)]
    for a, b in pieces:
        d.rectangle((a, rail, b, rail + .13 * s), fill="#85827d")
        d.rectangle((a, rail, b, rail + .04 * s), fill="#b9b7b2")


def draw_axles():
    im = Image.new("RGB", (3200, 1720), "#ffffff")
    d = ImageDraw.Draw(im)
    s, mid = 140, 1600
    d.text((120, 60), "ふつうの2両：台車4つ、車軸8本", font=font(64, True), fill=INK)
    rail, line = 610, "#8b8984"
    track_side(d, 120, 3080, rail, s)
    for side in (-1, 1):
        c = mid + side * 5.2 * s
        d.rounded_rectangle((c - 4.95 * s, rail - 2.75 * s, c + 4.95 * s, rail - .72 * s), radius=26, fill="#f3f2ee", outline=line, width=6)
        for k in (-1, 1):
            b = c + k * 3.1 * s
            d.rounded_rectangle((b - 1.0 * s, rail - .56 * s, b + 1.0 * s, rail - .4 * s), radius=8, fill=line)
            d.rectangle((b - .14 * s, rail - .72 * s, b + .14 * s, rail - .5 * s), fill=line)
            for j in (-1, 1):
                x, r = b + j * .75 * s, .33 * s
                d.ellipse((x - r, rail - 2 * r, x + r, rail), fill="#ffffff", outline="#55534f", width=10)
                d.ellipse((x - 9, rail - r - 9, x + 9, rail - r + 9), fill="#55534f")
    d.rectangle((mid - .25 * s, rail - .98 * s, mid + .25 * s, rail - .9 * s), fill=line)
    d.text((120, 760), "デハ200形：台車3つ、車軸5本", font=font(64, True), fill=INK)
    shade, train, y = side_train(s)
    rail = 1450
    track_side(d, 120, 3080, rail, s)
    paste(im, shade, mid - train.width / 2, rail - y)
    paste(im, train, mid - train.width / 2, rail - y)
    for x in AXLES:
        cx, r = mid + x * s, WHEEL_R * s + 9
        d.ellipse((cx - r, rail - WHEEL_R * s - r, cx + r, rail - WHEEL_R * s + r), outline=RED if x == 0 else ORANGE, width=7)
    d.line((mid, rail + 80, mid, rail + 116), fill=RED, width=6)
    d.text((mid, rail + 150), "車軸が1本だけの台車が、2つの車体を一緒に支える", font=font(50, True), fill=RED, anchor="mm")
    d.text((3080, 1682), "上は模式図。下はこの作品の3Dを真横から写した物", font=font(38), fill=SUB, anchor="rm")
    save_jpg(im.resize((1600, 860), Image.LANCZOS), "axles-compare.jpg")


def draw_beat():
    """5本の車軸が、1つの継目を順に踏む。3分の1の速さ。"""
    w, h, s, fps, slow, speed = 960, 470, 34, 15, 3, 40 / 3.6
    names = ["タ", "タン", "タン", "タ", "タン"]
    joint, rail = 480, 232
    start, end = -10.5, 10.5  # つなぎ目の、継目からの位置（m）
    n = int((end - start) / speed * slow * fps) + 12
    t_of = lambda i: (-AXLES[i] - start) / speed  # 車軸 i が継目を踏む時刻（s）
    x_of = lambda t: 150 + (t - t_of(0)) / (t_of(4) - t_of(0)) * 660
    shade, train, y = side_train(s * 2)
    frames = []
    for f in range(n):
        t = f / fps / slow
        centre = min(start + t * speed, end)
        im = Image.new("RGB", (w * 2, h * 2), "#ffffff")
        d = ImageDraw.Draw(im)
        q = lambda v: v * 2
        track_side(d, 0, q(w), q(rail), s * 2, q(joint))
        x = q(joint) + centre * s * 2
        paste(im, shade, x - train.width / 2, q(rail) - y)
        paste(im, train, x - train.width / 2, q(rail) - y)
        for i in range(5):
            if 0 <= t - t_of(i) < .1:
                cx, r = x + AXLES[i] * s * 2, WHEEL_R * s * 2 + 5
                d.ellipse((cx - r, q(rail) - WHEEL_R * s * 2 - r, cx + r, q(rail) - WHEEL_R * s * 2 + r), outline=RED, width=6)
        d.text((q(joint), q(rail + 34)), "レールの継目", font=font(q(15)), fill=SUB, anchor="mm")
        d.line((q(130), q(368), q(830), q(368)), fill="#cccccc", width=4)
        for i in range(5):
            on = t >= t_of(i)
            x = q(x_of(t_of(i)))
            r = q(9) if on else q(6)
            d.ellipse((x - r, q(368) - r, x + r, q(368) + r), fill=RED if on else "#cccccc")
            if on:
                d.text((x, q(332)), names[i], font=font(q(25), True), fill=INK, anchor="mm")
        d.text((q(w / 2), q(412)), "時速40 kmで 0.14秒・0.56秒・0.56秒・0.14秒の間をあけて、5本の車軸が踏む", font=font(q(16)), fill=INK, anchor="mm")
        d.text((q(w - 20), q(448)), "3分の1の速さで見せている。車軸の並びから考えた拍", font=font(q(13)), fill=SUB, anchor="rm")
        frames.append(im.resize((w, h), Image.LANCZOS))
    save_gif(frames + [frames[-1]] * 10, "joint-beat.gif", fps)


def track_above(d, x0, x1, cy, s, moved=0.0, pitch=.62):
    """真上から見た線路。x0〜x1・cy は出来上がりの px（描くのは2倍）。moved は電車が進んだ距離（m）で、枕木をその分だけ後ろへ送る。"""
    q, gauge = (lambda v: v * 2), 1.372
    d.rectangle((q(x0), q(cy - 1.24 * s), q(x1), q(cy + 1.24 * s)), fill="#eceae4")
    first = x0 + (.24 - moved % pitch) * s
    for i in range(int((x1 - x0) / (pitch * s)) + 3):
        a, b = max(first + i * pitch * s, x0), min(first + i * pitch * s + .2 * s, x1)
        if a < b:
            d.rectangle((q(a), q(cy - 1.02 * s) + 4, min(q(b) + 3, q(x1)), q(cy + 1.02 * s) + 4), fill="#d6d3cb")
            d.rectangle((q(a), q(cy - 1.02 * s), q(b), q(cy + 1.02 * s)), fill="#c3b8a6")
    for side in (-1, 1):
        y = q(cy + side * gauge / 2 * s) + side * 3
        d.rectangle((q(x0), y - 3, q(x1), y + 9), fill="#aaa28f")
        d.rectangle((q(x0), y - 5, q(x1), y + 5), fill="#83817d")
        d.rectangle((q(x0), y - 2, q(x1), y + 2), fill="#c9c8c4")


def draw_hunting(values):
    """蛇行動。作品の台車を真上から置き、進んだ距離で左右と向きを決める。左右は大きく描く。"""
    w, h, fps, length, n, s, sway_px = 960, 500, 15, 19.6, 84, 42, 6
    left = 66
    every = cutout("bogies", s * 2)
    c = every.width / 2
    crop = lambda m, half: every.crop(tuple(round(v) for v in (c + (m - half) * s * 2, every.height / 2 - 1.3 * s * 2, c + (m + half) * s * 2, every.height / 2 + 1.3 * s * 2)))
    rows = [("両端の台車（車軸2本）", values["end"], 142, crop(6.985, 1.4)), ("真ん中の台車（車軸1本）", values["mid"], 352, crop(0, 1.4))]
    q = lambda v: v * 2
    ground = Image.new("RGB", (w * 2, h * 2), "#ffffff")
    d = ImageDraw.Draw(ground)
    for name, wave, cy, _ in rows:
        d.text((q(left - 40), q(cy - 90)), "%s：約%.1f m 進むごとに1回うねる" % (name, wave), font=font(q(18), True), fill=INK)
        track_above(d, 20, w - 20, cy, s)
    d.text((q(w - 20), q(474)), "台車はこの作品の3Dを真上から写した物。左右のうねりは大きく描いている。車輪の傾き（1/20）は仮定", font=font(q(13)), fill=SUB, anchor="rm")
    frames = []
    for f in range(n):
        dist = length * f / (n - 1)
        im = ground.copy()
        d = ImageDraw.Draw(im)
        for name, wave, cy, bogie in rows:
            sway = lambda m: sway_px * math.sin(2 * math.pi * m / wave)
            if dist > .1:
                d.line([(q(left + i * dist / 160 * s), q(cy + sway(i * dist / 160))) for i in range(161)], fill=ORANGE, width=7, joint="curve")
            slope = sway_px * 2 * math.pi / (wave * s) * math.cos(2 * math.pi * dist / wave)
            turned = bogie.rotate(-math.degrees(math.atan(slope)), Image.BICUBIC)
            x, y = q(left + dist * s) - bogie.width / 2, q(cy + sway(dist)) - bogie.height / 2
            paste(im, shadow_of(turned.getchannel("A"), 5, .5), x + 6, y + 9)
            paste(im, turned, x, y)
            if dist > wave:
                y = q(cy + 64)
                d.line((q(left), y, q(left + wave * s), y), fill=SUB, width=3)
                for m in (0, wave):
                    d.line((q(left + m * s), y - 8, q(left + m * s), y + 8), fill=SUB, width=3)
        frames.append(im.resize((w, h), Image.LANCZOS))
    save_gif(frames + [frames[-1]] * 15, "hunting.gif", fps)


def draw_train(values):
    """編成を真上から。画は電車と一緒に動き、線路が後ろへ流れる。1周は端の台車のうねり1回分。"""
    w, h, s, fps, slow, speed, sway_px = 960, 330, 40, 15, 3, 40 / 3.6, 5
    cy, end, mid, q = 178, values["end"], values["mid"], lambda v: v * 2
    n = round(end / speed * slow * fps)
    bogies, roof = cutout("bogies", s * 2), cutout("roof", s * 2)
    half, size = bogies.width / 2, bogies.size
    part = lambda layer, a, b: (lambda out: (out.paste(layer.crop((round(a), 0, round(b), size[1])), (round(a), 0)), out)[1])(Image.new("RGBA", size, (0, 0, 0, 0)))
    centres = (6.985, 0, -6.985)
    trucks = [part(bogies, half + (m - 1.4) * s * 2, half + (m + 1.4) * s * 2) for m in centres]
    cars = [part(roof, half - 2, size[0]), part(roof, 0, half + 2)]
    clear = lambda layer, k: Image.merge("RGBA", (*layer.split()[:3], layer.getchannel("A").point(lambda v: int(v * k))))
    frames = []
    for f in range(n):
        dist = end * f / n
        im = Image.new("RGB", (q(w), q(h)), "#ffffff")
        d = ImageDraw.Draw(im)
        track_above(d, 0, w, cy, s, dist, end / 28)
        sway = [q(sway_px) * math.sin(2 * math.pi * (dist + m) / wave) for m, wave in zip(centres, (end, mid, end))]
        slope = [q(sway_px) * 2 * math.pi / (wave * s * 2) * math.cos(2 * math.pi * (dist + m) / wave) for m, wave in zip(centres, (end, mid, end))]
        x0, y0 = q(w / 2) - half, q(cy) - size[1] / 2
        under, body = Image.new("RGBA", size, (0, 0, 0, 0)), Image.new("RGBA", size, (0, 0, 0, 0))
        for truck, m, y, k in zip(trucks, centres, sway, slope):
            under.alpha_composite(truck.rotate(-math.degrees(math.atan(k)), Image.BICUBIC, center=(half + m * s * 2, size[1] / 2), translate=(0, y)))
        # 車体は、つなぎ目の台車と端の台車の2点に載る。
        for car, m, y in ((cars[0], centres[0], sway[0]), (cars[1], centres[2], sway[2])):
            turn = -math.degrees(math.atan((y - sway[1]) / (m * s * 2)))
            body.alpha_composite(car.rotate(turn, Image.BICUBIC, center=(half, size[1] / 2), translate=(0, sway[1])))
        paste(im, shadow_of(body.getchannel("A"), 9, .42), x0 + 10, y0 + 16)
        paste(im, under, x0, y0)
        paste(im, clear(body, .66), x0, y0)
        paste(im, clear(under, .6), x0, y0)  # 車体の下の台車を、透かして見せる
        d.text((q(26), q(16)), "電車を真上から見る：3つの台車がうねり、車体が付いて揺れる", font=font(q(18), True), fill=INK)
        for m, name, color in zip(centres, ("端の台車", "真ん中の台車", "端の台車"), (BLUE, RED, BLUE)):
            x = q(w / 2 + m * s)
            d.text((x, q(70)), name, font=font(q(14), True), fill=color, anchor="mm")
            d.line((x, q(82), x, q(108)), fill=color, width=4)
        d.text((q(w - 20), q(266)), "進む向き →　時速40 kmを3分の1の速さで。車体は透かしている", font=font(q(13)), fill=SUB, anchor="rm")
        d.text((q(w - 20), q(292)), "この作品の3Dを真上から写して合成。左右のうねりは大きく描いている。車輪の傾き（1/20）は仮定", font=font(q(13)), fill=SUB, anchor="rm")
        frames.append(im.resize((w, h), Image.LANCZOS))
    save_gif(frames, "hunting-train.gif", fps)


def draw_profile():
    """渋谷から三軒茶屋までのレールの高さ。高さは横の20倍に伸ばす。"""
    data = route_and_motor()
    w, h, left, right, base = 3200, 1400, 270, 170, 1010
    im = Image.new("RGB", (w, h), "#ffffff")
    d = ImageDraw.Draw(im)
    end = data["y"][-1][0]
    sx = (w - left - right) / data["stops"][-1][1]
    sy = sx * 20 * .98
    at = lambda m, y: (left + m * sx, base - (y - 10) * sy)
    d.text((60, 44), "渋谷から三軒茶屋まで、レールの高さ", font=font(92, True), fill=INK)
    d.text((60, 166), "高さは、横の約20倍に伸ばして描いた", font=font(60), fill=SUB)
    for y in (10, 20, 30, 40):
        yy = at(0, y)[1]
        d.line((left, yy, w - right, yy), fill="#dddad2", width=3)
        d.text((left - 24, yy), "%d m" % y, font=font(66), fill=SUB, anchor="rm")
    line = [at(m, y) for m, y in data["y"]] + [at(data["stops"][-1][1], data["stops"][-1][2])]
    d.polygon([(line[0][0], base), *line, (line[-1][0], base)], fill="#eef3ec")
    d.line(line, fill=GREEN, width=14, joint="curve")
    for name, m, y in data["stops"]:
        x, yy = at(m, y)
        d.line((x, yy, x, base), fill="#a9b8a9", width=3)
        d.ellipse((x - 17, yy - 17, x + 17, yy + 17), fill="#ffffff", outline=GREEN, width=9)
        d.text((x, base + 84), name, font=font(80, True), fill=INK, anchor="mm")
        d.text((x, base + 174), "約%.1f km" % (m / 1000) if m else "0 km", font=font(58), fill=SUB, anchor="mm")
    for text, m, dy, anchor in (("玉電ビルの2階", 0, -420, "lm"), ("クランク", 650, 100, "lm"), ("大坂の坂", 1290, -70, "lm")):
        y = next(v for k, v in data["y"] if k >= m)
        x, yy = at(m, y)
        if m == 0:
            d.line((x, yy - 26, x, yy + dy + 56), fill=ORANGE, width=4)
        d.text((x + (30 if m else -12) * (anchor == "lm"), yy + dy), text, font=font(78), fill=ORANGE, anchor=anchor)
    d.text((w - 60, h - 50), "高さは標高。坂の形は、地形のデータと当時の写真から決めた", font=font(56), fill=SUB, anchor="rm")
    save_jpg(im.resize((1600, 700), Image.LANCZOS), "route-profile.jpg")


def draw_pitch():
    """モーターの1回転に31回と13回。どちらも速さに比例し、比は変わらない。"""
    rev = route_and_motor()["rev"]
    w, h, left, right, top, base = 3200, 1800, 300, 620, 300, 1560
    im = Image.new("RGB", (w, h), "#ffffff")
    d = ImageDraw.Draw(im)
    at = lambda v, f: (left + v / 40 * (w - left - right), base - f / 1200 * (base - top))
    d.text((110, 50), "速さが上がると、音は2本そろって高くなる", font=font(64, True), fill=INK)
    d.text((110, 140), "高さの比は、どの速さでも 31 対 13 のまま", font=font(40), fill=SUB)
    for f in range(0, 1201, 200):
        yy = at(0, f)[1]
        d.line((left, yy, w - right, yy), fill="#dddad2", width=3)
        d.text((left - 24, yy), str(f) + (" Hz" if f == 1200 else ""), font=font(40), fill=SUB, anchor="rm")
    for v in range(0, 41, 10):
        x = at(v, 0)[0]
        d.line((x, base, x, base + 16), fill=SUB, width=3)
        d.text((x, base + 50), str(v), font=font(40), fill=SUB, anchor="mm")
    d.text(((left + w - right) / 2, base + 120), "電車の速さ（km/h）", font=font(42), fill=SUB, anchor="mm")
    for n, color, width, name, note in ((31, ORANGE, 14, "主役の細い線", "1回転に31回（仮定）"), (13, BLUE, 7, "歯車の噛み合い", "1回転に13回")):
        d.line([at(v, r * n) for v, r in enumerate(rev)], fill=color, width=width)
        x, y = at(40, rev[40] * n)
        d.ellipse((x - 16, y - 16, x + 16, y + 16), fill=color)
        d.text((x + 40, y - 64), name, font=font(48, True), fill=color, anchor="lm")
        d.text((x + 40, y), note, font=font(40), fill=INK, anchor="lm")
        d.text((x + 40, y + 60), "40 km/h で約%s Hz" % format(int(round(rev[40] * n / (10 if n == 31 else 1)) * (10 if n == 31 else 1)), ","), font=font(40), fill=INK, anchor="lm")
    save_jpg(im.resize((1600, 900), Image.LANCZOS), "motor-pitch.jpg")


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--cutouts" in args:
        at = args.index("--cutouts")
        CUTOUTS = os.path.abspath(args[at + 1])
        del args[at:at + 2]
    want = args or ["plan", "section", "axles", "beat", "hunting", "train", "profile", "pitch"]
    values = runtime_values() if {"plan", "section", "hunting", "train"} & set(want) else None
    if "plan" in want: draw_plan(values)
    if "section" in want: draw_section(values)
    if "axles" in want: draw_axles()
    if "beat" in want: draw_beat()
    if "hunting" in want: draw_hunting(values)
    if "train" in want: draw_train(values)
    if "profile" in want: draw_profile()
    if "pitch" in want: draw_pitch()
