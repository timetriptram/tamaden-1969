import type { NextConfig } from "next";

// STATIC_EXPORT=1 のときだけ静的に書き出す（`pnpm run build:static`）。
// ふだんの build は、テストが読む Worker の形のまま。
const nextConfig: NextConfig =
  process.env.STATIC_EXPORT === "1" ? { output: "export" } : {};

export default nextConfig;
