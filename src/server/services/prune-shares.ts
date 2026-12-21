// 过期分享清理：删除 last_accessed_at 早于保留期的分享；dry-run 只统计数量，不改动数据。
import type { Queryable } from "../db/pool.ts";

export const DEFAULT_RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export function parseRetentionDays(raw: string | undefined, fallback = DEFAULT_RETENTION_DAYS): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw.trim());
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`保留天数必须是正整数，收到：${raw}`);
  }
  return value;
}

export interface PruneSharesOptions {
  retentionDays: number;
  dryRun?: boolean;
  now?: () => Date;
}

export interface PruneSharesResult {
  dryRun: boolean;
  retentionDays: number;
  cutoff: Date;
  count: number;
}

export async function pruneExpiredShares(
  db: Queryable,
  options: PruneSharesOptions,
): Promise<PruneSharesResult> {
  const { retentionDays } = options;
  if (!Number.isInteger(retentionDays) || retentionDays <= 0) {
    throw new Error(`保留天数必须是正整数，收到：${retentionDays}`);
  }
  const dryRun = options.dryRun ?? false;
  const now = (options.now ?? (() => new Date()))();
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);

  if (dryRun) {
    const result = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM shared_decks WHERE last_accessed_at < $1",
      [cutoff],
    );
    return { dryRun, retentionDays, cutoff, count: result.rows[0]?.count ?? 0 };
  }

  const result = await db.query("DELETE FROM shared_decks WHERE last_accessed_at < $1", [cutoff]);
  return { dryRun, retentionDays, cutoff, count: result.rowCount ?? 0 };
}

export function formatPruneReport(result: PruneSharesResult): string {
  const cutoffIso = result.cutoff.toISOString();
  const scope = `保留期 ${result.retentionDays} 天（早于 ${cutoffIso}）`;
  if (result.dryRun) {
    return `[dry-run] ${scope}：将删除 ${result.count} 条过期分享（未实际删除）`;
  }
  return `${scope}：已删除 ${result.count} 条过期分享`;
}
