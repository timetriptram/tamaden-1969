import type { Metadata } from "next";
import "./globals.css";

// 公開先の URL は build のときに SITE_URL で渡す（OG 画像の絶対 URL に使う）。渡さなければ、遊べるサイトの URL。
const SITE_URL = process.env.SITE_URL ?? "https://timetriptram-tamaden.pages.dev";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  // 静的に書き出した版は、告知するまで検索に載せない（URL を渡した相手だけが開く段）。
  // 告知するときに、この行を消す。
  ...(process.env.STATIC_EXPORT === "1" ? { robots: { index: false, follow: false } } : {}),
  title: "2025 ⇔ 1969　あの路面電車が、今もこの街を走っていたら｜TimeTripTram",
  description:
    "あの路面電車が、今もこの街を走っていたら。PLATEAUの渋谷を、1969年に消えた玉電で走り、ボタンひとつで1969年の街へ。渋谷—三軒茶屋。個人の作品で、東急グループとは関係ありません。",
  icons: { icon: "/favicon.png", shortcut: "/favicon.png", apple: "/apple-touch-icon.png" },
  // iPad の Safari の全画面は、下へ引くと Safari が抜けてしまい、ページからは止められない。
  // ホーム画面に追加して開けば初めから枠が無く、抜ける全画面の状態にならない。
  // Service Worker はまだ入れない（写真との見比べで古い中身を出さないため）。
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "玉電1969", statusBarStyle: "black" },
  openGraph: {
    title: "2025 ⇔ 1969　あの路面電車が、今もこの街を走っていたら｜TimeTripTram",
    description: "あの路面電車が、今もこの街を走っていたら。PLATEAUの渋谷を、1969年に消えた玉電で走り、ボタンひとつで1969年の街へ。渋谷—三軒茶屋。個人の作品で、東急グループとは関係ありません。",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "2025年の渋谷の透けたビルの前を、緑の路面電車デハ200形が走る。右は1969年の高架" }],
    locale: "ja_JP",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "2025 ⇔ 1969　あの路面電車が、今もこの街を走っていたら｜TimeTripTram",
    description: "PLATEAUの渋谷を、1969年に消えた玉電で走る。渋谷—三軒茶屋。",
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
