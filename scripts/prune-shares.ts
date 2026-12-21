// pnpm shares:prune：清理最后访问时间早于保留期的过期分享。
//
//   --dry-run               只报告将被删除的分享数量，不实际删除
//   --retention-days <天数> 保留期天数（正整数，默认读 SHARE_RETENTION_DAYS，未设置时为 180）
//
// 连接地址读 DATABASE_URL；当前目录存在 .env.local / .env 时自动加载（不覆盖已有环境变量）。
import { existsSync } from "node:fs";
import { closePool, getPool } from "../src/server/db/pool.ts";
import {
  formatPruneReport,
  parseRetentionDays,
  pruneExpiredShares,
} from "../src/server/services/prune-shares.ts";

type CliOptions = { dryRun: boolean; retentionDays: string | undefined };

function parseArgs(argv: readonly string[]): CliOptions | string {
  const options: CliOptions = { dryRun: false, retentionDays: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--retention-days") {
      const value = argv[index + 1];
      if (value === undefined || value === "") return "--retention-days 后面要跟正整数天数";
      options.retentionDays = value;
      index += 1;
    } else return `不认识的参数：${arg}`;
  }
  return options;
}

function loadLocalEnv(): void {
  for (const file of [".env.local", ".env"]) {
    if (!existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
    } catch {
      // 文件不可读时忽略，连接失败会由数据库层给出明确报错
    }
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (typeof parsed === "string") {
    console.error(parsed);
    console.error("用法：pnpm shares:prune [--dry-run] [--retention-days <天数>]");
    return 2;
  }

  loadLocalEnv();
  let retentionDays: number;
  try {
    retentionDays = parseRetentionDays(parsed.retentionDays ?? process.env.SHARE_RETENTION_DAYS);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("用法：pnpm shares:prune [--dry-run] [--retention-days <天数>]");
    return 2;
  }

  const result = await pruneExpiredShares(getPool(), { retentionDays, dryRun: parsed.dryRun });
  console.log(formatPruneReport(result));
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`清理失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  },
).finally(() => closePool());
