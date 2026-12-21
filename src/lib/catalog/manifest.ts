import type { CatalogManifest } from "./types.ts";

/** 校验 manifest.json 的结构；字段缺失或类型不符时返回 null，而不是把残缺数据交给界面 */
export function parseManifest(value: unknown): CatalogManifest | null {
  if (!isRecord(value)) return null;
  const { version, generatedAt, cardCount, mdCardCount, banlist } = value;
  if (typeof version !== "string" || version === "") return null;
  if (typeof generatedAt !== "string" || Number.isNaN(Date.parse(generatedAt))) return null;
  if (!isNonNegativeInteger(cardCount) || !isNonNegativeInteger(mdCardCount)) return null;
  if (!isRecord(banlist)) return null;
  const { source, date, entries } = banlist;
  if (typeof source !== "string" || source === "") return null;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  if (!isNonNegativeInteger(entries)) return null;
  return {
    version,
    generatedAt,
    cardCount,
    mdCardCount,
    banlist: { source, date, entries },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}
