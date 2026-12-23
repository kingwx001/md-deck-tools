// POST /api/recognize/yolo 的请求编排：限流 → content-type/空体/大小校验 → 检框服务。
// 编排与中文错误消息放在 src/server（约定：界面与路由代码的字符串不走 CJK），
// route.ts 只保留导入与导出；检框编排在 yolo-detect.ts。
import { ApiError, apiHandler, ok } from "../api/responses.ts";
import { createFixedWindowRateLimiter, type FixedWindowRateLimiter } from "./rate-limit.ts";
import { getClientIp } from "./shares.ts";
import { getYoloDetectService, type YoloDetectService } from "./yolo-detect.ts";

/** 上传图片字节上限（Master Duel 截图解码前约 1–2MB，8MB 足够宽裕） */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** 默认限流：每 IP 10 分钟 20 次（单次推理约几十 ms 量级，限流防滥用不防正常使用） */
const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

export interface YoloRecognizeDeps {
  service: YoloDetectService;
  rateLimiter: FixedWindowRateLimiter;
  maxBytes?: number;
}

/** 可测的编排工厂：单测注入桩服务与限流器（固定时钟），不碰真实模型与全局状态 */
export function createYoloRecognizeHandler({ service, rateLimiter, maxBytes = MAX_IMAGE_BYTES }: YoloRecognizeDeps) {
  return apiHandler(async (request: Request): Promise<Response> => {
    // 限流最先行：无论后续是否合法，每个 POST 都消耗配额（推理成本最大，从严防滥用）
    const limit = rateLimiter.check(getClientIp(request));
    if (!limit.allowed) {
      throw new ApiError(429, "rate_limited", "识别请求过于频繁，请稍后再试", {
        "retry-after": String(limit.retryAfterSec),
      });
    }
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      throw new ApiError(415, "invalid_content_type", "请求体必须是图片（content-type: image/*）");
    }
    const body = await request.arrayBuffer();
    if (body.byteLength === 0) {
      throw new ApiError(400, "invalid_image", "请求体为空，未收到图片数据");
    }
    if (body.byteLength > maxBytes) {
      throw new ApiError(413, "payload_too_large", `图片超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
    }
    return ok(await service.detect(Buffer.from(body)));
  });
}

function positiveIntFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

let sharedHandler: ((request: Request) => Promise<Response>) | null = null;

/** 进程级单例（路由用）：限流参数来自 YOLO_RATE_LIMIT_MAX / YOLO_RATE_LIMIT_WINDOW_MS */
export function getYoloRecognizeHandler(): (request: Request) => Promise<Response> {
  if (sharedHandler === null) {
    sharedHandler = createYoloRecognizeHandler({
      service: getYoloDetectService(),
      rateLimiter: createFixedWindowRateLimiter({
        limit: positiveIntFromEnv("YOLO_RATE_LIMIT_MAX", DEFAULT_RATE_LIMIT_MAX),
        windowMs: positiveIntFromEnv("YOLO_RATE_LIMIT_WINDOW_MS", DEFAULT_RATE_LIMIT_WINDOW_MS),
      }),
    });
  }
  return sharedHandler;
}
