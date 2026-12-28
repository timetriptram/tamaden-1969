import type { Metadata } from "next";
import TrainSimulator from "../content/tamaden-1969/runtime/TrainSimulator";

export const metadata: Metadata = {
  title: "2025 ⇔ 1969　あの路面電車が、今もこの街を走っていたら｜TimeTripTram",
  description:
    "あの路面電車が、今もこの街を走っていたら。PLATEAUの渋谷を、1969年に消えた玉電で走り、ボタンひとつで1969年の街へ。渋谷—三軒茶屋。個人の作品で、東急グループとは関係ありません。",
};

export default function Home() {
  return <TrainSimulator />;
}
