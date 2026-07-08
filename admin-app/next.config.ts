import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // better-sqlite3 是 native 模块，标记 external 让 standalone trace 收进 node_modules
  serverExternalPackages: ["better-sqlite3"],
  // 父目录（occult 主仓）也有 lockfile，Next 会误把 workspace root 推断成父仓，
  // 进而加载父仓的 instrumentation.ts —— 显式钉死 root 为 admin-app 自身。
  turbopack: { root: __dirname },
};

export default nextConfig;
