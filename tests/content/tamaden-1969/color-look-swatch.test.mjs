// 色の札（colorLook.ts の gradeColor・lookSwatch）。視点の一覧の札は、押した結果の色と合っていなければ
// ならない（2026-11-12 作者）。札は後処理と同じ式で、実際の LOOKS を1色に掛けて作る。
import assert from "node:assert/strict";
import test from "node:test";

import { COLOR_LOOK_IDS, LOOKS, SHADOW_LIFT_END, SWATCH_GROUND, SWATCH_SKY, gradeColor, lookSwatch } from "../../../content/tamaden-1969/runtime/colorLook.ts";

test("「なし」の札は基準の2色そのまま", () => {
  assert.deepEqual(lookSwatch("none"), { sky: SWATCH_SKY, ground: SWATCH_GROUND });
});

test("どのルックの札も 0〜1 に収まり、「なし」と違う色になる", () => {
  for (const id of COLOR_LOOK_IDS.filter((item) => item !== "none")) {
    const { sky, ground } = lookSwatch(id);
    for (const v of [...sky, ...ground]) assert.ok(v >= 0 && v <= 1, `${id}: ${v}`);
    const moved = Math.max(...ground.map((v, i) => Math.abs(v - SWATCH_GROUND[i])));
    assert.ok(moved > 0.01, `${id} の地面の色が基準と変わらない`);
  }
});

test("彩度を上げるルックは、灰色に近い地面の色の差を広げる", () => {
  // ジオラマは彩度 1.6。基準の地面は緑みの灰色なので、最大と最小の差が広がる。
  const spread = (c) => Math.max(...c) - Math.min(...c);
  const toy = gradeColor(SWATCH_GROUND, { ...LOOKS.toy.grade, lift: undefined, split: { ...LOOKS.toy.grade.split, amount: 0 } });
  assert.ok(spread(toy) > spread(SWATCH_GROUND));
});

test("空を塗り替えるルックは、空の札が青くなる", () => {
  for (const id of ["toy", "anime"]) {
    const [r, , b] = lookSwatch(id).sky;
    assert.ok(b > r + 0.1, `${id} の空が青くない`);
  }
});

const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const graded = COLOR_LOOK_IDS.filter((id) => LOOKS[id].grade);

// 「なし」の画で測った、日陰の物の色（sRGB、0〜255）。首都高の高架の下の三宿の停留場（2025年版）で、
// 扉を開けて電車を外から見た画と、三軒茶屋の手前の運転席の画から。
const SHADED = {
  "停留場のステップの板": [32, 35, 40],
  "高架の下の車道": [38, 41, 44],
  "高架の下の安全地帯の敷石": [57, 60, 63],
  "日陰の車体の緑": [33, 58, 38],
};

test("どのルックでも、日陰の物は黒に潰れない（作者 2026-12-26「影で暗くて潰れたり」）", () => {
  // 明るい部屋で見る画面では、表示の明るさ 5% より下の形は読めない。元の明るさの半分は残す。
  for (const id of graded) {
    for (const [name, rgb] of Object.entries(SHADED)) {
      const before = rgb.map((v) => v / 255);
      const after = luma(gradeColor(before, LOOKS[id].grade));
      assert.ok(after > 0.05 && after > luma(before) * 0.5, `${id}：${name} の明るさが ${(luma(before) * 255).toFixed(0)} → ${(after * 255).toFixed(0)}`);
    }
  }
});

test("どのルックでも、灰の段は明るさの順が入れ替わらず、日陰と日なたの差が残る", () => {
  for (const id of graded) {
    let last = -1;
    for (let v = 0; v <= 255; v += 1) {
      const after = luma(gradeColor([v / 255, v / 255, v / 255], LOOKS[id].grade));
      assert.ok(after >= last - 1e-9, `${id}：${v} で明るさが戻る`);
      last = after;
    }
    // 日陰の車道と日なたの車道（「なし」の画で約 41 と 107）。のっぺりさせない。
    const shade = luma(gradeColor([41 / 255, 41 / 255, 41 / 255], LOOKS[id].grade));
    const sun = luma(gradeColor([107 / 255, 107 / 255, 107 / 255], LOOKS[id].grade));
    assert.ok(sun > shade * 2, `${id}：日陰 ${(shade * 255).toFixed(0)}、日なた ${(sun * 255).toFixed(0)}`);
  }
});

test("影の戻しは、日なたの明るさの色を変えない", () => {
  for (const id of graded) {
    const { grade } = LOOKS[id];
    for (const color of [SWATCH_SKY, [0.62, 0.58, 0.5], [0.9, 0.86, 0.74], [0.95, 0.6, 0.1]]) {
      assert.ok(luma(color) >= SHADOW_LIFT_END);
      assert.deepEqual(gradeColor(color, grade), gradeColor(color, { ...grade, shadowLift: 0 }), id);
    }
  }
});
