// 健康检查：数据库连通性 + 当前卡片库版本。
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseManifest } from "../../lib/catalog/manifest.ts";
import { ApiError } from "../api/responses.ts";

export interface HealthStatus {
  status: "ok";
  db: "ok";
  version: string;
}

let cachedVersion: string | null = null;

/** 读取 public/data/manifest.json 的版本号；文件缺失或损坏时回退 "unknown" */
export async function getCatalogVersion(): Promise<string> {
  if (cachedVersion !== null) return cachedVersion;
  try {
    const raw = await readFile(path.resolve(process.cwd(), "public/data/manifest.json"), "utf8");
    const parsed: unknown = JSON.parse(raw);
    const manifest = parseManifest(parsed);
    cachedVersion = manifest?.version ?? "unknown";
  } catch {
    cachedVersion = "unknown";
  }
  return cachedVersion;
}

export async function getHealth(pingDb: () => Promise<unknown>): Promise<HealthStatus> {
  const version = await getCatalogVersion();
  try {
    await pingDb();
  } catch {
    throw new ApiError(503, "db_unavailable", "数据库暂时不可用");
  }
  return { status: "ok", db: "ok", version };
}
