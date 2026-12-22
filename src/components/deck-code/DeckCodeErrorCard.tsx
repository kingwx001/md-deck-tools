"use client";

import type { ReactNode } from "react";
import type { DeckCodeReason } from "../../lib/deck-code/api-client.ts";
import { officialDeckSearchUrl } from "../../lib/deck-code/links.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

export interface DeckCodeErrorCardProps {
  message: string;
  onRetry?: () => void;
  /** 提供时展示「到官方卡牌库查看此码」降级外链（not-found 场景不给） */
  officialCode?: string | null;
  /** 额外链接（如去查询页入口） */
  children?: ReactNode;
}

/** 卡组码查询失败卡：消息 + 重试 + 官方库降级外链（deck-code-lookup spec 失效降级）。 */
export function DeckCodeErrorCard({ message, onRetry, officialCode, children }: DeckCodeErrorCardProps) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-line bg-surface p-6">
      <p role="status" className="text-base text-ink">
        {message}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg border border-accent bg-accent px-3 py-1.5 text-sm font-medium text-white outline-accent transition-colors"
          >
            {strings.common.retry}
          </button>
        ) : null}
        {officialCode ? (
          <a
            href={officialDeckSearchUrl(officialCode)}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.deckCode.openOfficialSearch}
          </a>
        ) : null}
        {children}
      </div>
    </div>
  );
}

/** 查询失败原因 → 用户文案；查询页与直达查看共用 */
export function deckCodeFailureMessage(reason: DeckCodeReason): string {
  switch (reason) {
    case "invalid":
      return strings.deckCode.invalidInput;
    case "not-found":
      return strings.deckCode.notFound;
    case "rate-limited":
      return strings.deckCode.rateLimited;
    default:
      return strings.deckCode.upstream;
  }
}
