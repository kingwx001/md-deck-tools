// 浏览器端调用 /api/recognize/yolo 的封装：上传截图字节，拿回卡格检出框。
// Result 风格（与 deck-code/api-client.ts 同一惯例）；响应体形检严格，防 API 演进错配。
import type { YoloBox } from "./yolo-head.ts";

export type YoloClientResult =
  | { ok: true; width: number; height: number; boxes: YoloBox[] }
  | { ok: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 校验服务端响应体形；字段缺失/类型错返回 null（调用方按失败处理，不猜语义） */
export function parseYoloResponse(value: unknown): { width: number; height: number; boxes: YoloBox[] } | null {
  if (!isRecord(value) || !isRecord(value.data)) return null;
  const data = value.data;
  if (typeof data.width !== "number" || typeof data.height !== "number") return null;
  if (!Array.isArray(data.boxes)) return null;
  const boxes: YoloBox[] = [];
  for (const item of data.boxes) {
    if (!isRecord(item)) return null;
    const { x, y, width, height, confidence } = item;
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      typeof confidence !== "number"
    ) {
      return null;
    }
    boxes.push({ x, y, width, height, confidence });
  }
  return { width: data.width, height: data.height, boxes };
}

/** 上传截图做 YOLO 格框检测；任何失败（网络/4xx/5xx/形检不过）统一 { ok: false }，由调用方决定回退 */
export async function fetchYoloBoxes(blob: Blob, fetchImpl: typeof fetch = fetch): Promise<YoloClientResult> {
  let response: Response;
  try {
    response = await fetchImpl("/api/recognize/yolo", {
      method: "POST",
      headers: { "content-type": blob.type || "image/png" },
      body: blob,
      cache: "no-store",
    });
  } catch {
    return { ok: false };
  }
  if (!response.ok) return { ok: false };
  try {
    const parsed = parseYoloResponse(await response.json());
    return parsed !== null ? { ok: true, ...parsed } : { ok: false };
  } catch {
    return { ok: false };
  }
}
