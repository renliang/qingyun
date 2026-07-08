import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // better-sqlite3 是 native 模块，标记 external 让 standalone trace 收进 node_modules
  serverExternalPackages: ["better-sqlite3"],
};

export default nextConfig;
