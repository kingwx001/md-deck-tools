// YDKE 链接编解码：ydke://<主>!<额外>!<侧>，每段是 uint32 小端卡号序列的 base64。
// 解析宽松：前缀不分大小写、容忍首尾空白与末尾多出的 !、两种字母表、有无填充；
// 除「根本不是 ydke://」外的一切问题都归为数据损坏，界面上分开提示。
// 段解析同时被分享内嵌链接复用（见 ../share/links.ts）。
import { bytesToU32s, decodeBase64Lenient, encodeBase64, u32sToBytes } from "./passcodes.ts";
import type { YdkZones } from "./ydk.ts";

const PREFIX = "ydke://";

export type YdkeParseError = { type: "not-ydke" } | { type: "corrupt" };

export type YdkeParseResult =
  | { ok: true; main: number[]; extra: number[]; side: number[] }
  | { ok: false; error: YdkeParseError };

export type Base64SegmentsResult = { ok: true; segments: number[][] } | { ok: false };

function decodeSegment(segment: string): number[] | null {
  const bytes = decodeBase64Lenient(segment);
  if (bytes === null) return null;
  return bytesToU32s(bytes); // 长度不是 4 的倍数时为 null
}

/** 解析「!」分隔的两到三段 base64（两段即第三区为空）；末尾多余的 ! 容忍为空段。
 *  返回的 segments 恒为三段，缺失的补空段 */
export function parseBase64Segments(text: string): Base64SegmentsResult {
  const parts = text.split("!");
  if (parts.length > 3 && parts.slice(3).some((part) => part !== "")) {
    return { ok: false };
  }
  const segments = parts.slice(0, 3);
  while (segments.length < 3) segments.push("");
  const decoded: number[][] = [];
  for (const segment of segments) {
    const ids = decodeSegment(segment);
    if (ids === null) return { ok: false };
    decoded.push(ids);
  }
  return { ok: true, segments: decoded };
}

/** 解析 YDKE 链接 */
export function parseYdke(text: string): YdkeParseResult {
  const trimmed = text.trim();
  if (!trimmed.toLowerCase().startsWith(PREFIX)) {
    return { ok: false, error: { type: "not-ydke" } };
  }
  const result = parseBase64Segments(trimmed.slice(PREFIX.length));
  if (!result.ok) return { ok: false, error: { type: "corrupt" } };
  return { ok: true, main: result.segments[0], extra: result.segments[1], side: result.segments[2] };
}

/** 生成 YDKE 链接：三段标准 base64（带填充），空区段输出空串。
 * 末尾追加一个 !，与 EDOPro / ydke.js 的规范输出逐字节一致（生态里的解析器都按这个形态写） */
export function stringifyYdke(zones: YdkZones): string {
  const segment = (ids: readonly number[]) => encodeBase64(u32sToBytes([...ids]));
  return PREFIX + segment(zones.main) + "!" + segment(zones.extra) + "!" + segment(zones.side) + "!";
}
