// 导入文本的格式识别与解析、导入导出文件名处理。
// 识别规则：去掉首尾空白后以 ydke:// 开头 → YDKE；含有独立一行的 #main → YDK；其余 → 无法识别。
import { strings } from "../i18n/strings.zh-CN.ts";
import { parseYdk } from "./ydk.ts";
import { parseYdke } from "./ydke.ts";

export type DeckTextFormat = "ydke" | "ydk" | "unknown";

export type DeckImportResult =
  | { ok: true; main: number[]; extra: number[]; side: number[] }
  | { ok: false; message: string };

export function detectDeckTextFormat(text: string): DeckTextFormat {
  const trimmed = text.trim();
  if (trimmed.toLowerCase().startsWith("ydke://")) return "ydke";
  if (/^[ \t]*#main[ \t]*$/m.test(trimmed)) return "ydk";
  return "unknown";
}

/** 解析粘贴或文件里的文本；失败时直接给出可展示的文案，调用方不得改动当前卡组 */
export function parseDeckImport(text: string): DeckImportResult {
  const format = detectDeckTextFormat(text);
  if (format === "ydke") {
    const result = parseYdke(text);
    if (result.ok) return result;
    return {
      ok: false,
      message: result.error.type === "not-ydke" ? strings.codec.notYdke : strings.codec.ydkeCorrupt,
    };
  }
  if (format === "ydk") {
    const result = parseYdk(text);
    if (result.ok) return result;
    const detail = result.error.type === "no-section-header"
      ? strings.codec.ydkNoSectionHeader(result.error.lineNumber)
      : strings.codec.ydkInvalidLine(result.error.lineNumber, result.error.content);
    return { ok: false, message: strings.codec.ydkParseFailed(detail) };
  }
  return { ok: false, message: strings.codec.unrecognized };
}

/** 文件导入时的卡组名：去掉最后一个扩展名（青眼.ydk → 青眼，my.deck.ydk → my.deck） */
export function deckNameFromFileName(fileName: string): string {
  const base = fileName.replace(/\.[^./\\]+$/, "").trim();
  return base === "" ? strings.deck.defaultName : base;
}

/** 导出 YDK 的文件名：<卡组名>.ydk，替换掉操作系统不允许的文件名字符 */
export function ydkFileName(deckName: string): string {
  const safe = deckName.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
  return `${safe === "" ? strings.deck.defaultName : safe}.ydk`;
}
