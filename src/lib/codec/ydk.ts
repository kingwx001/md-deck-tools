// YDK 文本编解码：#main / #extra / !side 三区段、每行一个十进制卡号。
// 生成固定用 LF 并以换行结尾；解析则尽量宽容（BOM、CRLF、行首尾空白、注释与空行），
// 只有真正无法确定语义的内容（区段外/区段里的非卡号行）才报错，错误带行号。
const SECTION_BY_HEADER = {
  "#main": "main",
  "#extra": "extra",
  "!side": "side",
} as const;

type Section = "main" | "extra" | "side";

export type YdkParseError =
  | { type: "no-section-header"; lineNumber?: number }
  | { type: "invalid-line"; lineNumber: number; content: string };

export type YdkParseResult =
  | { ok: true; main: number[]; extra: number[]; side: number[] }
  | { ok: false; error: YdkParseError };

export interface YdkZones {
  main: readonly number[];
  extra: readonly number[];
  side: readonly number[];
}

/** 解析 YDK 文本；错误通过 ok:false 返回，invalid-line / 区段外内容都带 1 起始的行号 */
export function parseYdk(text: string): YdkParseResult {
  const withoutBom = text.replace(/^\uFEFF/, "");
  const lines = withoutBom.split(/\r\n|\n|\r/);
  const zones = { main: [] as number[], extra: [] as number[], side: [] as number[] };
  let current: Section | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    const section = SECTION_BY_HEADER[line as keyof typeof SECTION_BY_HEADER];
    if (section) {
      current = section;
      continue;
    }
    if (line === "" || line.startsWith("#")) continue; // 空行与其他 # 注释一律忽略
    if (current === null) {
      return { ok: false, error: { type: "no-section-header", lineNumber: index + 1 } };
    }
    if (!/^\d+$/.test(line)) {
      return { ok: false, error: { type: "invalid-line", lineNumber: index + 1, content: line } };
    }
    zones[current].push(Number(line));
  }
  if (current === null) {
    // 走到结尾都没见到任何区段头
    return { ok: false, error: { type: "no-section-header" } };
  }
  return { ok: true, main: zones.main, extra: zones.extra, side: zones.side };
}

/** 生成 YDK 文本：三区段头总是保留，LF 换行、以换行结尾 */
export function stringifyYdk(zones: YdkZones): string {
  const lines = ["#main", ...zones.main.map(String), "#extra", ...zones.extra.map(String), "!side", ...zones.side.map(String)];
  return lines.join("\n") + "\n";
}
