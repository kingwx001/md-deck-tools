// 剪贴板写入：优先用 Clipboard API；不存在或被拒绝（非安全上下文、权限不足）时返回 false，
// 由界面把待复制文本展示出来供用户手动复制，而不是静默失败。
export interface ClipboardLike {
  writeText(text: string): Promise<void>;
}

export async function copyTextToClipboard(text: string, clipboard?: ClipboardLike): Promise<boolean> {
  const target = clipboard ?? (typeof navigator !== "undefined" ? navigator.clipboard : undefined);
  if (!target || typeof target.writeText !== "function") return false;
  try {
    await target.writeText(text);
    return true;
  } catch {
    return false;
  }
}
