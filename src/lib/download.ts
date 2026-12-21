// 浏览器端文件下载工具（仅在用户点击事件里调用）。
import { ydkFileName } from "./codec/import-text.ts";
import { stringifyYdk } from "./codec/ydk.ts";
import type { Deck } from "./deck/types.ts";

export function downloadTextFile(fileName: string, text: string, mime = "text/plain;charset=utf-8"): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function downloadYdk(deck: Deck): void {
  downloadTextFile(ydkFileName(deck.name), stringifyYdk(deck));
}
