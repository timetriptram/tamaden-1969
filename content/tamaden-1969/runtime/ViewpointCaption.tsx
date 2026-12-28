"use client";

// 視点の表示と、定点の入力欄（viewpoint.ts）。
//
// 視点の値は、どの視点でも常に出す。動画やキャプチャの1コマから、どこからどう撮った
// 絵かを読めるようにするため（2026-11-08 作者「キャプチャに出るように、座標は目立たせる」）。
// 置き場所は左上の電車の札の中（2026-12-25 作者）。
// 定点の入力欄は視点の一覧の中に置く。貼った視点へ、ページを読み直さずにその場で据える
// （URL で読み直す作りは好まない、同日作者）。
import { useState } from "react";
import type { ViewpointReadout } from "./frameLoop.ts";
import { formatViewpoint, parseViewpoint, type Viewpoint } from "./viewpoint.ts";
import { HudIcon, type HudIconName } from "./HudIcon.tsx";
import { HudValue } from "./HudValue.tsx";
import { HUD_WIDEST } from "./hudWidest.ts";
import { useTr } from "./locale.ts";
import photoVantages from "../reference/annotations/REF-WRD-OWN-PHOTO-VANTAGES.json" with { type: "json" };

/**
 * カメラの値。電車の札の右に、小さく2行で置く（2026-12-25 作者「距離の右に小さく、薄くてよい」）。札に入らない
 * 幅では、札の下に1行で置く。どちらに出すかは globals.css が幅で決める（place）。
 * 値の名前は絵にする（2026-11-12 作者）：位置＝地球儀（緯度と経度の2つで1つ）、標高、方位（羅針盤）、
 * 俯仰（水平からの角）、焦点距離（レンズの断面）。絵が無いと、何の数字か分からず怖い（2026-12-25 作者）。
 * 測地系（JGD2011）は「出典と謝辞」の窓に書く。
 */
export function ViewpointRows({ readout, place }: { readout: ViewpointReadout | null; place: "label" | "below" }) {
  const tr = useTr();
  if (!readout) return null;
  const { view } = readout;
  const signed = (value: number) => `${value < 0 ? "−" : ""}${Math.abs(value).toFixed(2)}`;
  return (
    <div className="camera-readout" data-place={place} role="group" aria-label={tr("カメラの位置と向き", "Camera position and direction")}>
      <p>
        <span role="img" aria-label={tr(`緯度 ${view.latitudeDeg.toFixed(7)}°、経度 ${view.longitudeDeg.toFixed(7)}°`, `Latitude ${view.latitudeDeg.toFixed(7)}°, longitude ${view.longitudeDeg.toFixed(7)}°`)}><HudIcon name="globe" size={9} />{view.latitudeDeg.toFixed(7)} {view.longitudeDeg.toFixed(7)}</span>
        <span role="img" aria-label={tr(`標高 ${view.elevationM.toFixed(2)} m`, `Elevation ${view.elevationM.toFixed(2)} m`)}><HudIcon name="sea" size={9} /><HudValue widest={HUD_WIDEST.cameraElevation} align="left">{view.elevationM.toFixed(2)}m</HudValue></span>
      </p>
      {/* 傾きは出さない（2026-12-03 作者）。カメラは傾けないので、ほぼいつも 0.00 で場所を取るだけ。
          定点の値の画面（FixedViewPanel）には残す（写真に合わせた視点は傾きを持つ）。 */}
      <p>
        <span role="img" aria-label={tr(`方位 ${view.headingDeg.toFixed(2)}°`, `Heading ${view.headingDeg.toFixed(2)}°`)}><HudIcon name="compass" size={9} /><HudValue widest={HUD_WIDEST.heading} align="left">{view.headingDeg.toFixed(2)}°</HudValue></span>
        <span role="img" aria-label={tr(`俯仰 ${signed(view.pitchDeg)}°`, `Pitch ${signed(view.pitchDeg)}°`)}><HudIcon name="pitch" size={9} /><HudValue widest={HUD_WIDEST.pitch} align="left">{signed(view.pitchDeg)}°</HudValue></span>
        <span role="img" aria-label={tr(`焦点距離 ${view.focalLengthMm.toFixed(1)} mm`, `Focal length ${view.focalLengthMm.toFixed(1)} mm`)}><HudIcon name="lens" size={9} /><HudValue widest={HUD_WIDEST.focalLength} align="left">{view.focalLengthMm.toFixed(1)}mm</HudValue></span>
      </p>
    </div>
  );
}

type PhotoVantage = (typeof photoVantages.vantages)[number];

/** 写真に合わせた視点（REF-WRD-OWN-PHOTO-VANTAGES.json）を視点の値にする。写真は今の街なので2025年。 */
function viewpointFromVantage(vantage: PhotoVantage): Viewpoint {
  const verticalFovRad = (vantage.camera.verticalFovDeg * Math.PI) / 180;
  return {
    edition: "2025",
    latitudeDeg: vantage.pose.latitudeDeg,
    longitudeDeg: vantage.pose.longitudeDeg,
    elevationM: vantage.pose.eyeLocal[1],
    headingDeg: vantage.pose.yawTrueDeg,
    pitchDeg: vantage.pose.pitchDeg,
    rollDeg: vantage.pose.rollDeg,
    focalLengthMm: 12 / Math.tan(verticalFovRad / 2),
  };
}

// 欄の頭は絵（2026-11-12 作者）。緯度と経度は2つで1つの位置なので、地球儀は緯度の行だけに置き、単位の所を
// °N・°E にする。名前の字は読み上げと、数でない項目を知らせる文に使う。
const FIELDS: ReadonlyArray<{ key: FieldKey; label: string; labelEn: string; icon: HudIconName | null; unit: string; digits: number }> = [
  { key: "latitudeDeg", label: "緯度", labelEn: "Latitude", icon: "globe", unit: "°N", digits: 7 },
  { key: "longitudeDeg", label: "経度", labelEn: "Longitude", icon: null, unit: "°E", digits: 7 },
  { key: "elevationM", label: "標高", labelEn: "Elevation", icon: "sea", unit: "m", digits: 2 },
  { key: "headingDeg", label: "方位", labelEn: "Heading", icon: "compass", unit: "°", digits: 2 },
  { key: "pitchDeg", label: "俯仰", labelEn: "Pitch", icon: "pitch", unit: "°", digits: 2 },
  { key: "rollDeg", label: "傾き", labelEn: "Roll", icon: "roll", unit: "°", digits: 2 },
  { key: "focalLengthMm", label: "焦点距離", labelEn: "Focal length", icon: "lens", unit: "mm", digits: 1 },
];
type FieldKey = "latitudeDeg" | "longitudeDeg" | "elevationM" | "headingDeg" | "pitchDeg" | "rollDeg" | "focalLengthMm";
type Draft = Record<FieldKey, string>;

const draftOf = (view: Viewpoint): Draft => Object.fromEntries(
  FIELDS.map((field) => [field.key, view[field.key].toFixed(field.digits)]),
) as Draft;

/**
 * 定点の視点の値を変える画面。視点の一覧の「視点の値…」から1段下りた所に出し、一覧と同じ階層には
 * 数字を並べない（2026-11-08 作者「同じ階層に数字が一気に出ると難しそうに見える」）。値は項目ごとの
 * 入力欄（1つの欄に全部を書くと書き間違えやすい、同日作者）。1行の文字列（写す で写した物）を
 * どれかの欄に貼ると、全部の欄に分けて入る。
 */
export function FixedViewPanel({ readout, onApply, onBack }: {
  readout: ViewpointReadout | null;
  onApply: (view: Viewpoint) => void;
  /** 視点の一覧へ戻る。 */
  onBack: () => void;
}) {
  const tr = useTr();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const current = readout && readout.cameraMode === "fixed" ? readout.view : null;
  // 書き始めるまでは、描いている値をそのまま見せる。
  const shown = draft ?? (current ? draftOf(current) : null);

  const apply = () => {
    if (!shown || !current) return;
    const numbers = Object.fromEntries(FIELDS.map((field) => [field.key, Number(shown[field.key].replace("−", "-"))])) as Record<FieldKey, number>;
    const bad = FIELDS.filter((field) => !Number.isFinite(numbers[field.key]) || shown[field.key].trim() === "");
    if (bad.length) {
      setMessage(tr(`数でない項目：${bad.map((field) => field.label).join("・")}`, `Not a number: ${bad.map((field) => field.labelEn).join(", ")}`));
      return;
    }
    // 範囲の確かめは文字列の読み取りと同じ所でする。
    const parsed = parseViewpoint(formatViewpoint({ edition: current.edition, ...numbers }));
    if ("error" in parsed) {
      setMessage(parsed.error);
      return;
    }
    setMessage("");
    setDraft(null);
    onApply(parsed);
  };
  const copy = async () => {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(formatViewpoint(current));
      setMessage(tr("1行で写しました", "Copied as one line"));
    } catch {
      setMessage(tr("写せませんでした", "Could not copy"));
    }
  };

  return (
    <div className="fixed-view-panel" role="group" aria-label={tr("定点の視点の値", "Fixed view values")}>
      <div className="fixed-view-header">
        <button type="button" className="menu-tile" onClick={onBack} aria-label={tr("視点の一覧へ戻る", "Back to the views")} title={tr("戻る", "Back")}><HudIcon name="back" /></button>
        <HudIcon name="values" size={20} className="menu-header-icon" />
      </div>
      <div className="fixed-view-fields">
        {FIELDS.map((field) => (
          <label key={field.key}>
            <span className="fixed-view-field-icon">{field.icon && <HudIcon name={field.icon} size={18} />}</span>
            <input
              aria-label={tr(field.label, field.labelEn)}
              type="text"
              inputMode="decimal"
              spellCheck={false}
              value={shown?.[field.key] ?? ""}
              onChange={(event) => setDraft({ ...(shown as Draft), [field.key]: event.target.value })}
              onPaste={(event) => {
                const parsed = parseViewpoint(event.clipboardData.getData("text"));
                if ("error" in parsed) return;
                event.preventDefault();
                setDraft(draftOf(parsed));
                setMessage(tr("貼った値を分けて入れました", "Pasted values filled in"));
              }}
              onKeyDown={(event) => {
                // 視点の一覧の外のキー（↑↓のノッチなど）へ流さない。
                event.stopPropagation();
                if (event.key === "Enter") apply();
                if (event.key === "Escape") setDraft(null);
              }}
            />
            <small>{field.unit}</small>
          </label>
        ))}
      </div>
      {/* この視点へ＝的へ向かう矢印、写す＝クリップボード、写真の視点＝写真の枠（2026-11-12 作者）。 */}
      <div className="fixed-view-actions">
        <button type="button" className="menu-tile" onClick={apply} aria-label={tr("この視点へ", "Go to this view")} title={tr("この視点へ", "Go to this view")}><HudIcon name="goto" /></button>
        <button type="button" className="menu-tile" onClick={() => void copy()} disabled={!current} aria-label={tr("写す", "Copy")} title={tr("1行で写す", "Copy as one line")}><HudIcon name="copy" /></button>
      <label className="fixed-view-photo" title={tr("写真の視点", "Photo viewpoints")}>
        <HudIcon name="photo" size={18} />
        <select
          aria-label={tr("写真に合わせた視点", "Viewpoints matched to photographs")}
          value=""
          onChange={(event) => {
            const vantage = photoVantages.vantages.find((item) => item.id === event.target.value);
            if (vantage) {
              setDraft(null);
              setMessage(vantage.name);
              onApply(viewpointFromVantage(vantage));
            }
          }}
        >
          <option value="">{tr("選ぶ…", "Choose…")}</option>
          {photoVantages.vantages.map((vantage) => <option key={vantage.id} value={vantage.id}>{vantage.name}</option>)}
        </select>
      </label>
      </div>
      {message && <p className="view-menu-hint" role="status">{message}</p>}
    </div>
  );
}
