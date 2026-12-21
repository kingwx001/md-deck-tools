// Next.js 启动钩子：Node 运行时启动时自动执行尚未应用的 SQL 迁移。
// 数据库短暂未就绪时重试若干次；仍不可达则记录错误并保持进程存活，
// 让 /api/health 能报告 503，内嵌链接等不依赖数据库的功能仍可用。
const RETRY_DELAYS_MS = [500, 1000, 2000, 3000, 5000];

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getPool } = await import("./server/db/pool.ts");
  const { runMigrations } = await import("./server/db/migrate.ts");
  const pool = getPool();
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await runMigrations({ pool });
      if (result.applied.length > 0) {
        console.info(`[db] 已执行迁移：${result.applied.join(", ")}`);
      }
      return;
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) {
        console.error("[db] 启动迁移未成功，数据库相关接口暂不可用：", error);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
