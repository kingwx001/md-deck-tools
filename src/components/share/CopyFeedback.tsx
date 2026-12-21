"use client";

import { strings } from "../../lib/i18n/strings.zh-CN.ts";

/** 复制结果反馈：成功提示「已复制」；剪贴板不可用时展示只读文本供手动复制 */
export function CopyFeedback({
  notice,
  manualCopy,
  onClose,
}: {
  notice: string | null;
  manualCopy: string | null;
  onClose: () => void;
}) {
  return (
    <>
      {notice ? (
        <p role="status" className="text-sm text-accent">
          {notice}
        </p>
      ) : null}
      {manualCopy !== null ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <p role="status" className="text-sm text-ink">
              {strings.codec.copyFailed}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-muted outline-accent transition-colors hover:border-accent"
            >
              {strings.common.close}
            </button>
          </div>
          <textarea
            readOnly
            rows={3}
            value={manualCopy}
            aria-label={strings.codec.copyFailed}
            onFocus={(event) => event.currentTarget.select()}
            className="w-full resize-y rounded-xl border border-line bg-sunken px-3 py-2 font-mono text-xs text-ink outline-accent"
          />
        </div>
      ) : null}
    </>
  );
}
