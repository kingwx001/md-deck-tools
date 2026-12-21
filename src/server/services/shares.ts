// 分享业务：请求体大小限制、内容校验、按 IP 固定窗口限流、短标识冲突重试、读取并刷新访问时间。
import { ApiError } from "../api/responses.ts";
import { getPool } from "../db/pool.ts";
import { createSharedDeckRepo, type NewSharedDeck, type SharedDeck, type SharedDeckRepo } from "../repositories/shared-decks.ts";
import { createFixedWindowRateLimiter, type FixedWindowRateLimiter } from "./rate-limit.ts";
import { generateShareId, SHARE_ID_PATTERN } from "./share-id.ts";

export const MAX_SHARE_BODY_BYTES = 16 * 1024;
export const MAX_SHARE_NAME_LENGTH = 100;
export const MAX_SHARE_ZONE_SIZE = 60;
export const UINT32_MAX = 4294967295;

const DEFAULT_RATE_LIMIT_MAX = 30;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ID_ATTEMPTS = 5;

export interface ValidatedShareInput {
  name: string;
  main: number[];
  extra: number[];
  side: number[];
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  return first === undefined || first === "" ? "unknown" : first;
}

export async function readJsonBody(request: Request, maxBytes = MAX_SHARE_BODY_BYTES): Promise<unknown> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new ApiError(413, "payload_too_large", "请求体过大");
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new ApiError(413, "payload_too_large", "请求体过大");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "invalid_json", "请求体不是合法 JSON");
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateZone(value: unknown, zoneLabel: string): number[] {
  if (!Array.isArray(value)) {
    throw new ApiError(400, "invalid_zone", `${zoneLabel}必须是卡号数组`);
  }
  if (value.length > MAX_SHARE_ZONE_SIZE) {
    throw new ApiError(400, "invalid_zone_size", `${zoneLabel}不能超过 ${MAX_SHARE_ZONE_SIZE} 张`);
  }
  const ids: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 0 || item > UINT32_MAX) {
      throw new ApiError(400, "invalid_card_id", `${zoneLabel}包含非法卡号（须为 0–${UINT32_MAX} 的整数）`);
    }
    ids.push(item);
  }
  return ids;
}

/** 独立校验提交内容；不套用禁限表或 40 张下限等构筑规则 */
export function validateSharePayload(input: unknown): ValidatedShareInput {
  if (!isPlainObject(input)) {
    throw new ApiError(400, "invalid_payload", "请求体必须是 JSON 对象");
  }
  if (typeof input.name !== "string") {
    throw new ApiError(400, "invalid_name", "名称必须是字符串");
  }
  const name = input.name.trim();
  if (name === "" || name.includes("\0")) {
    throw new ApiError(400, "invalid_name", "名称不能为空且不能包含空字符");
  }
  if ([...name].length > MAX_SHARE_NAME_LENGTH) {
    throw new ApiError(400, "invalid_name", `名称不能超过 ${MAX_SHARE_NAME_LENGTH} 个字符`);
  }
  return {
    name,
    main: validateZone(input.main, "主卡组"),
    extra: validateZone(input.extra, "额外卡组"),
    side: validateZone(input.side, "侧卡组"),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return isPlainObject(error) && error.code === "23505";
}

export interface ShareServiceDeps {
  repo: SharedDeckRepo;
  rateLimiter: FixedWindowRateLimiter;
  generateId?: () => string;
}

export function createShareService(deps: ShareServiceDeps) {
  const makeId = deps.generateId ?? generateShareId;

  return {
    async saveShare(input: unknown, ip: string): Promise<{ id: string }> {
      const rate = deps.rateLimiter.check(ip);
      if (!rate.allowed) {
        throw new ApiError(429, "rate_limited", "保存过于频繁，请稍后再试", {
          "Retry-After": String(rate.retryAfterSec),
        });
      }

      const validated = validateSharePayload(input);
      for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
        const record: NewSharedDeck = { id: makeId(), ...validated };
        try {
          await deps.repo.insert(record);
          return { id: record.id };
        } catch (error) {
          if (!isUniqueViolation(error) || attempt === MAX_ID_ATTEMPTS - 1) throw error;
        }
      }
      throw new Error("unreachable");
    },

    async getShare(id: string): Promise<SharedDeck> {
      if (!SHARE_ID_PATTERN.test(id)) {
        throw new ApiError(404, "share_not_found", "分享不存在或已过期");
      }
      const share = await deps.repo.touchAndGet(id);
      if (share === null) {
        throw new ApiError(404, "share_not_found", "分享不存在或已过期");
      }
      return share;
    },
  };
}

export type ShareService = ReturnType<typeof createShareService>;

function positiveIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

let defaultService: ShareService | null = null;

export function getShareService(): ShareService {
  if (defaultService === null) {
    const rateLimiter = createFixedWindowRateLimiter({
      limit: positiveIntFromEnv("SHARE_RATE_LIMIT_MAX", DEFAULT_RATE_LIMIT_MAX),
      windowMs: positiveIntFromEnv("SHARE_RATE_LIMIT_WINDOW_MS", DEFAULT_RATE_LIMIT_WINDOW_MS),
    });
    defaultService = createShareService({
      repo: createSharedDeckRepo(getPool()),
      rateLimiter,
    });
  }
  return defaultService;
}
