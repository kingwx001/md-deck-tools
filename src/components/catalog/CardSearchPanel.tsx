"use client";

// 搜索区：按简中 / 日文 / 英文名或卡号搜索，默认只看 MD 卡池，
// 关掉「仅 MD 卡池」后卡池外的卡也出现并带「不在 MD」标记（spec：按名称或卡号搜索卡片）。
import { useMemo, useState } from "react";
import { cardDisplayName } from "../../lib/catalog/name.ts";
import { SEARCH_LIMIT, searchCards } from "../../lib/catalog/search.ts";
import type { Catalog } from "../../lib/catalog/load.ts";
import type { CatalogCard } from "../../lib/catalog/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { CardImage } from "../cards/CardImage.tsx";

export function CardSearchPanel({
  catalog,
  onAddCard,
}: {
  catalog: Catalog;
  onAddCard: (card: CatalogCard) => void;
}) {
  const [query, setQuery] = useState("");
  const [onlyMd, setOnlyMd] = useState(true);
  const results = useMemo(() => searchCards(catalog, query, { onlyMd }), [catalog, query, onlyMd]);
  const hasQuery = query.trim() !== "";

  return (
    <section aria-label={strings.catalog.searchLabel} className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{strings.catalog.searchLabel}</h2>
        <label className="flex cursor-pointer items-center gap-1.5 text-sm text-muted">
          <input
            type="checkbox"
            checked={onlyMd}
            onChange={(event) => setOnlyMd(event.target.checked)}
            className="accent-accent"
          />
          {strings.catalog.onlyMd}
        </label>
      </div>
      <input
        type="search"
        value={query}
        aria-label={strings.catalog.searchLabel}
        placeholder={strings.catalog.searchPlaceholder}
        onChange={(event) => setQuery(event.target.value)}
        className="mt-3 w-full rounded-xl border border-line bg-sunken px-3 py-2 text-sm text-ink outline-accent placeholder:text-muted"
      />
      {hasQuery && results.items.length === 0 ? (
        <p role="status" className="mt-3 text-sm text-muted">
          {strings.catalog.noResults}
        </p>
      ) : null}
      {results.items.length > 0 ? (
        <ul role="list" className="mt-3 flex flex-col gap-2">
          {results.items.map((card) => {
            const name = cardDisplayName(card);
            const addLabel = card.extra ? strings.deck.addToExtra : strings.deck.addToMain;
            return (
              <li
                key={card.id}
                className="flex items-center gap-3 rounded-xl border border-line px-3 py-2"
              >
                <div className="w-[62px] shrink-0">
                  <CardImage cardId={card.id} alt={strings.card.imageAlt(name)} size="thumb" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{name}</p>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {strings.card.cardId} {card.id} · {card.type}
                  </p>
                  {card.md === null ? (
                    <span className="mt-1 inline-block rounded bg-sunken px-1.5 py-0.5 text-[10px] leading-tight text-muted">
                      {strings.catalog.notInMd}
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => onAddCard(card)}
                  className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
                >
                  {addLabel}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {results.truncated ? (
        <p role="status" className="mt-3 text-xs text-muted">
          {strings.catalog.limited(SEARCH_LIMIT)}
        </p>
      ) : null}
    </section>
  );
}
