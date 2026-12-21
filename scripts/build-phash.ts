// pnpm data:phash：为卡片库里的每张卡下载参考小图（YGOPRODeck cards_small）并计算 pHash，写出 public/data/phash-index.json。
// 需要先运行 pnpm data:build 生成卡片库。
//
//   --refresh             忽略缓存重新下载
//   --public-dir <目录>   产物所在的 public 目录，默认工程的 public/
//
// 环境变量：
//   MDT_CACHE_DIR          抓取缓存目录，默认 scripts/.cache（参考图在其下的 cards_small/）
//   MDT_PHASH_CONCURRENCY  同时在途的下载数，默认 8
import { resolve } from "node:path";
import { buildPhashIndex } from "./lib/build-phash.ts";

type CliOptions = { refresh: boolean; publicDir: string | undefined };

function parseArgs(argv: readonly string[]): CliOptions | string {
  const options: CliOptions = { refresh: false, publicDir: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--refresh") options.refresh = true;
    else if (arg === "--public-dir") {
      const value = argv[index + 1];
      if (value === undefined || value === "") return "--public-dir 后面要跟目录";
      options.publicDir = value;
      index += 1;
    } else return `不认识的参数：${arg}`;
  }
  return options;
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (typeof parsed === "string") {
    console.error(parsed);
    console.error("用法：pnpm data:phash [--refresh] [--public-dir <目录>]");
    return 2;
  }

  const cacheDir = process.env.MDT_CACHE_DIR?.trim();
  const concurrency = Number(process.env.MDT_PHASH_CONCURRENCY);
  await buildPhashIndex({
    refresh: parsed.refresh,
    publicDir: parsed.publicDir,
    cacheDir: cacheDir ? resolve(cacheDir) : undefined,
    concurrency: Number.isInteger(concurrency) && concurrency > 0 ? concurrency : undefined,
  });
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`构建失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
);
