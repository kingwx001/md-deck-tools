import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 产物放在 .next/standalone，Dockerfile 的运行阶段只带这一份（见 design 决策 15）。
  output: "standalone",
  // 页面全部是客户端组件，Route Handler 只做存取，用不到 Cache Components 的缓存并发模型。
  cacheComponents: false,
  // YOLO 推理的 onnxruntime 是带原生库的外部模块，不进打包器，交给 standalone 追踪。
  serverExternalPackages: ["onnxruntime-node"],
  // 启动迁移读取 db/migrations，打进 standalone 产物
  outputFileTracingIncludes: {
    "/*": ["./db/migrations/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
