// pnpm data:build：更新卡片库数据，写出 public/data/ 下的 cards.json、banlist.json、manifest.json，并打印构建报告。
//
//   --refresh             忽略缓存重新抓取（抓取失败时回退到旧缓存并告警）
//   --public-dir <目录>   产物所在的 public 目录，默认工程的 public/
//
// 数据源地址与缓存目录见 scripts/lib/sources.ts：
//   MDT_SOURCE_YGOPRODECK / MDT_SOURCE_MASTER_DUEL / MDT_SOURCE_BANLIST   覆盖成别的地址，或指向手动下载的本地副本
//   MDT_CACHE_DIR                                                        抓取缓存目录，默认 scripts/.cache
import { resolve } from "node:path";
import { buildCards } from "./lib/build-cards.ts";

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
    console.error("用法：pnpm data:build [--refresh] [--public-dir <目录>]");
    return 2;
  }

  const cacheDir = process.env.MDT_CACHE_DIR?.trim();
  await buildCards({
    refresh: parsed.refresh,
    publicDir: parsed.publicDir,
    cacheDir: cacheDir ? resolve(cacheDir) : undefined,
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
