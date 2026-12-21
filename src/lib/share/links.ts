// 分享内嵌链接：/deck?d=<payload>&n=<名称>，全程不经过服务端。
// payload 是三段 URL 安全 base64（-、_，不带填充）以 ! 分隔；
// 解析则宽容：接受标准字母表与填充、末尾多出的 !，甚至 d 里放一整条 ydke:// 链接。
import { encodeBase64, u32sToBytes } from "../codec/passcodes.ts";
import { parseBase64Segments, parseYdke } from "../codec/ydke.ts";
import type { YdkZones } from "../codec/ydk.ts";

const PATH = "/deck";

export interface ShareLinkContent {
  main: number[];
  extra: number[];
  side: number[];
  name: string;
}

export type ShareLinkResult =
  | { ok: true; main: number[]; extra: number[]; side: number[]; name: string }
  | { ok: false; error: { type: "invalid-link" } };

function encodeSegment(ids: readonly number[]): string {
  // 先按标准字母表编码再换字符、去填充，与直接按 URL 安全字母表编码结果一致
  return encodeBase64(u32sToBytes([...ids])).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** payload：三段 URL 安全 base64 以 ! 分隔 */
export function encodeSharePayload(zones: YdkZones): string {
  return [encodeSegment(zones.main), encodeSegment(zones.extra), encodeSegment(zones.side)].join("!");
}

/** 生成 /deck?d=...&n=... 链接；名称为空时省略 n */
export function encodeShareLink(zones: YdkZones, name: string): string {
  let link = PATH + "?d=" + encodeSharePayload(zones);
  if (name !== "") link += "&n=" + encodeURIComponent(name);
  return link;
}

/** 从查询参数还原卡组与名称；缺 d 或内容无法解析都算「链接无效」。
 *  参数对象只要长得像 URLSearchParams（有 get）即可，浏览器与测试都好构造 */
export function decodeShareLink(params: { get(key: string): string | null }): ShareLinkResult {
  const d = params.get("d");
  if (d === null || d.trim() === "") {
    return { ok: false, error: { type: "invalid-link" } };
  }
  const name = params.get("n") ?? "";
  const trimmed = d.trim();
  const parsed = trimmed.toLowerCase().startsWith("ydke://")
    ? parseYdke(trimmed)
    : parseBase64Segments(trimmed);
  if (!parsed.ok) {
    return { ok: false, error: { type: "invalid-link" } };
  }
  const segments = "segments" in parsed ? parsed.segments : [parsed.main, parsed.extra, parsed.side];
  return { ok: true, main: segments[0], extra: segments[1], side: segments[2], name };
}
