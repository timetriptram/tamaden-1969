// 太陽の向き。シナリオの日付と時刻（representedTime の date・localTime）と場所から計算する。
//
// 式は NOAA Global Monitoring Laboratory の Solar Calculator の簡略式（Jean Meeus
// 『Astronomical Algorithms』をもとにした物）。1800〜2100年で、方位・高さとも 0.1° より良い。
// 大気の屈折は入れていない（高さ 10° より上では 0.1° より小さい）。
//
// 作品の座標は東が +X、上が +Y、北が −Z（平面直角座標 IX系）。平面直角座標の北はこの辺りで
// 真北から約 0.08° ずれるが、式の確かさより小さいので直していない。

const DEG = Math.PI / 180;

/** 日本標準時（UTC+9）の日付と時刻を UTC のミリ秒へ。`date` は YYYY-MM-DD、`localTime` は HH:MM。 */
export function japanStandardTimeToUtcMs(date: string, localTime: string): number {
  const utcMs = Date.parse(`${date}T${localTime}:00+09:00`);
  if (Number.isNaN(utcMs)) throw new Error(`日付か時刻が読めない: ${date} ${localTime}`);
  return utcMs;
}

/** 太陽の方位（真北から時計回り）と高さ（水平から上）[°]。 */
export function sunAzimuthElevationDeg(utcMs: number, latitudeDeg: number, longitudeDeg: number) {
  const julianCentury = (utcMs / 86_400_000 + 2_440_587.5 - 2_451_545) / 36_525;
  const meanLongitudeDeg = (280.46646 + julianCentury * (36_000.76983 + julianCentury * 0.0003032)) % 360;
  const meanAnomalyDeg = 357.52911 + julianCentury * (35_999.05029 - 0.0001537 * julianCentury);
  const eccentricity = 0.016708634 - julianCentury * (0.000042037 + 0.0000001267 * julianCentury);
  const centreDeg = Math.sin(meanAnomalyDeg * DEG) * (1.914602 - julianCentury * (0.004817 + 0.000014 * julianCentury))
    + Math.sin(2 * meanAnomalyDeg * DEG) * (0.019993 - 0.000101 * julianCentury)
    + Math.sin(3 * meanAnomalyDeg * DEG) * 0.000289;
  const nodeDeg = 125.04 - 1934.136 * julianCentury;
  const apparentLongitudeDeg = meanLongitudeDeg + centreDeg - 0.00569 - 0.00478 * Math.sin(nodeDeg * DEG);
  const obliquityDeg = 23 + (26 + (21.448 - julianCentury * (46.815 + julianCentury * (0.00059 - julianCentury * 0.001813))) / 60) / 60
    + 0.00256 * Math.cos(nodeDeg * DEG);
  const declination = Math.asin(Math.sin(obliquityDeg * DEG) * Math.sin(apparentLongitudeDeg * DEG));
  const y = Math.tan(obliquityDeg * DEG / 2) ** 2;
  const equationOfTimeMin = 4 / DEG * (y * Math.sin(2 * meanLongitudeDeg * DEG) - 2 * eccentricity * Math.sin(meanAnomalyDeg * DEG)
    + 4 * eccentricity * y * Math.sin(meanAnomalyDeg * DEG) * Math.cos(2 * meanLongitudeDeg * DEG)
    - 0.5 * y * y * Math.sin(4 * meanLongitudeDeg * DEG) - 1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomalyDeg * DEG));
  const utcMin = ((utcMs % 86_400_000) + 86_400_000) % 86_400_000 / 60_000;
  const trueSolarMin = (((utcMin + equationOfTimeMin + 4 * longitudeDeg) % 1440) + 1440) % 1440;
  const hourAngle = (trueSolarMin / 4 - 180) * DEG;
  const latitude = latitudeDeg * DEG;
  const elevation = Math.asin(Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle));
  const azimuthDeg = (Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude)) / DEG + 540) % 360;
  return { azimuthDeg, elevationDeg: elevation / DEG };
}

/** 太陽へ向かう単位ベクトル（作品の座標：東 +X、上 +Y、北 −Z）。 */
export function sunDirectionInScene(utcMs: number, latitudeDeg: number, longitudeDeg: number): [number, number, number] {
  const { azimuthDeg, elevationDeg } = sunAzimuthElevationDeg(utcMs, latitudeDeg, longitudeDeg);
  const horizontal = Math.cos(elevationDeg * DEG);
  return [horizontal * Math.sin(azimuthDeg * DEG), Math.sin(elevationDeg * DEG), -horizontal * Math.cos(azimuthDeg * DEG)];
}
