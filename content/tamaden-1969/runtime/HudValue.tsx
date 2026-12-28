// 画面の札に出す、走りながら変わる字の升。
//
// 値の字は桁・符号・名前の長さで幅が変わる。字の幅のまま横に並べると、手前の値が伸び縮みするたびに、
// 後ろの絵と値が左右へ動く（2026-12-25 作者「数字の桁とかでアイコンの左寄せがブレるのは嫌だ」）。
// そこで、出うるいちばん長い字の幅を先に取り、値はその中に置く。頭に絵が付く値は左へ寄せて絵から離さず、
// 数だけの値は右へ寄せて小数点と単位を動かさない。
import type { ReactNode } from "react";

export function HudValue({ widest, align = "right", children }: {
  /** 出うるいちばん長い字（hudWidest.ts）。見えない字として幅だけを取る。 */
  widest: string;
  align?: "left" | "right";
  children: ReactNode;
}) {
  return <span className="hud-value" data-widest={widest} data-align={align}><span>{children}</span></span>;
}
