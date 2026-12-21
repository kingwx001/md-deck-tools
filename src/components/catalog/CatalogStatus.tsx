"use client";

import { useCatalog } from "../../hooks/use-catalog.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

/** 首页的卡片库状态条：加载中 → 就绪（张数概览），失败时给出重试入口 */
export function CatalogStatus() {
  const { state, retry } = useCatalog();

  if (state.status === "loading") {
    return (
      <p role="status" className="text-sm text-muted">
        {strings.catalog.loading}
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <div className="flex items-center gap-3 text-sm text-muted">
        <span>{strings.catalog.loadFailed}</span>
        <button
          type="button"
          onClick={retry}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 font-medium text-accent outline-accent transition-colors hover:border-accent"
        >
          {strings.common.retry}
        </button>
      </div>
    );
  }
  return (
    <p role="status" className="text-sm text-muted">
      {strings.home.catalogReady(state.catalog.cards.length, state.catalog.mdCount)}
    </p>
  );
}
