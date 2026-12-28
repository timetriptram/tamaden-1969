import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { japanStandardTimeToUtcMs, sunAzimuthElevationDeg, sunDirectionInScene } from "../../../content/tamaden-1969/runtime/sunPosition.ts";
import { TAMADEN_LOCAL_ORIGIN } from "../../../content/tamaden-1969/runtime/geospatialTransform.ts";

const scenario = JSON.parse(readFileSync(new URL("../../../content/tamaden-1969/data/scenarios/tamaden-1969.json", import.meta.url), "utf8"));
const { latitudeDeg, longitudeDeg } = TAMADEN_LOCAL_ORIGIN;
const at = (date, localTime) => sunAzimuthElevationDeg(japanStandardTimeToUtcMs(date, localTime), latitudeDeg, longitudeDeg);

// 式を、式と別に分かっている値で確かめる。
test("春分の南中は、真南で、高さが 90° − 緯度", () => {
  // 2000-03-20 の南中は、東経 139.70° で 11:48 ごろ（均時差 −7.5 分、標準時の子午線から +18.8 分）。
  const noon = at("2000-03-20", "11:48");
  assert.ok(Math.abs(noon.azimuthDeg - 180) < 1, `方位 ${noon.azimuthDeg}`);
  assert.ok(Math.abs(noon.elevationDeg - (90 - latitudeDeg)) < 0.3, `高さ ${noon.elevationDeg}`);
});

test("夏至の南中の高さは 90° − 緯度 + 23.44°、冬至は − 23.44°", () => {
  const summer = Math.max(...["11:30", "11:40", "11:50"].map((time) => at("2000-06-21", time).elevationDeg));
  const winter = Math.max(...["11:30", "11:40", "11:50"].map((time) => at("2000-12-21", time).elevationDeg));
  assert.ok(Math.abs(summer - (90 - latitudeDeg + 23.44)) < 0.2, `夏至 ${summer}`);
  assert.ok(Math.abs(winter - (90 - latitudeDeg - 23.44)) < 0.2, `冬至 ${winter}`);
});

test("午前は東、午後は西にあり、南中の前後で同じ高さになる", () => {
  const morning = at("1969-05-09", "09:37");
  const afternoon = at("1969-05-09", "13:37");
  assert.ok(morning.azimuthDeg < 180 && afternoon.azimuthDeg > 180);
  assert.ok(Math.abs(morning.elevationDeg - afternoon.elevationDeg) < 0.5, `${morning.elevationDeg} / ${afternoon.elevationDeg}`);
  assert.ok(Math.abs((180 - morning.azimuthDeg) - (afternoon.azimuthDeg - 180)) < 1);
});

test("シナリオの日時の太陽は昼の高さにあり、向きは単位ベクトルで、作品の座標（東 +X、上 +Y、北 −Z）に合う", () => {
  const { date, localTime } = scenario.representedTime;
  const utcMs = japanStandardTimeToUtcMs(date, localTime);
  const { azimuthDeg, elevationDeg } = sunAzimuthElevationDeg(utcMs, latitudeDeg, longitudeDeg);
  // 光の色と強さは昼の1組だけなので、低い太陽の時刻は書けない。
  assert.ok(elevationDeg > 40, `高さ ${elevationDeg}`);
  const [x, y, z] = sunDirectionInScene(utcMs, latitudeDeg, longitudeDeg);
  assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-9);
  assert.ok(y > 0);
  assert.equal(Math.sign(x), azimuthDeg < 180 ? 1 : -1, "東にあれば +X");
  assert.equal(Math.sign(z), azimuthDeg > 90 && azimuthDeg < 270 ? 1 : -1, "南にあれば +Z");
});
