"use client";

// 三区卡组：同名卡合并、显示张数与卡名；未知卡号与不在 MD 的卡给出明确标记。
// 传入 store + catalog 时（编辑器）每张卡带「+1」「−1」「删除」「替换」控件，
// 替换用行内选卡面板；不传时（分享查看页）保持只读。
import { useMemo, useState } from "react";
import { cardDisplayName } from "../../lib/catalog/name.ts";
import { searchCards } from "../../lib/catalog/search.ts";
import type { Catalog } from "../../lib/catalog/load.ts";
import type { CatalogCard } from "../../lib/catalog/types.ts";
import { changeCount, groupCards, removeCard, replaceAll } from "../../lib/deck/model.ts";
import type { Deck, DeckZone } from "../../lib/deck/types.ts";
import type { DeckStore } from "../../lib/deck/store.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { CardImage } from "../cards/CardImage.tsx";

const ZONES: ReadonlyArray<{ zone: DeckZone; label: string; softLimit: number }> = [
  { zone: "main", label: strings.deck.main, softLimit: 45 },
  { zone: "extra", label: strings.deck.extra, softLimit: 15 },
  { zone: "side", label: strings.deck.side, softLimit: 15 },
];

export function DeckZonesGrid({
  deck,
  cardsById,
  store,
  catalog,
}: {
  deck: Pick<Deck, "main" | "extra" | "side">;
  cardsById: ReadonlyMap<number, CatalogCard>;
  /** 传入时卡片带编辑控件（编辑器）；分享查看页不传，保持只读 */
  store?: DeckStore;
  /** 替换选卡面板搜索用的卡片库，与 store 一起传入 */
  catalog?: Catalog;
}) {
  const [replacing, setReplacing] = useState<{ zone: DeckZone; id: number } | null>(null);
  return (
    <div className="flex flex-col gap-4">
      {ZONES.map(({ zone, label, softLimit }) => {
        const groups = groupCards(deck[zone]);
        const count = deck[zone].length;
        const over = count > softLimit;
        // 被替换的卡已不在区域内（例如面板开着时把卡删光）就不渲染面板
        const picking =
          replacing !== null && replacing.zone === zone && deck[zone].includes(replacing.id) ? replacing : null;
        return (
          <section key={zone} aria-label={label} className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="text-sm font-semibold text-ink">{label}</h2>
              <span className={`text-sm tabular-nums ${over ? "font-medium text-red-600" : "text-muted"}`}>
                {strings.common.zoneCountWithLimit(count, softLimit)}
              </span>
            </div>
            {groups.length === 0 ? (
              <p className="mt-3 text-sm text-muted">{strings.deck.emptyZone}</p>
            ) : (
              <ul className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
                {groups.map(({ id, count: copies }) => {
                  const card = cardsById.get(id);
                  const name = card ? cardDisplayName(card) : strings.catalog.unknownCardWithId(id);
                  const notInMd = !card || card.md === null;
                  return (
                    <li key={id} className="flex min-w-0 flex-col gap-1" title={`${name} ×${copies}`}>
                      {/* hover 高亮卡图框：只读浏览时快速定位光标所在卡 */}
                      <div className="relative rounded-sm transition-shadow hover:ring-2 hover:ring-accent/50">
                        <CardImage cardId={id} alt={strings.card.imageAlt(name)} size="half" />
                        {copies > 1 ? (
                          <span className="absolute bottom-1 right-1 rounded bg-ink/85 px-1.5 py-0.5 text-xs font-semibold text-white">
                            ×{copies}
                          </span>
                        ) : null}
                      </div>
                      <span className={card ? "truncate text-xs text-ink" : "break-all text-xs text-ink"}>{name}</span>
                      <span className={card ? "truncate text-xs text-ink" : "break-all text-xs text-ink"}>{name}</span>
                      {notInMd ? (
                        <span className="self-start rounded bg-sunken px-1 py-0.5 text-[10px] leading-tight text-muted">
                          {card ? strings.catalog.notInMd : strings.catalog.unknownCard}
                        </span>
                      ) : null}
                      {store ? (
                        <div className="grid grid-cols-2 gap-0.5">
                          <button
                            type="button"
                            aria-label={`${name} ${strings.deck.increment}`}
                            title={strings.deck.increment}
                            onClick={() => store.updateCurrent((current) => changeCount(current, zone, id, 1))}
                            className="whitespace-nowrap rounded border border-line bg-surface px-0.5 py-1 text-[10px] leading-none text-accent outline-accent transition-colors hover:border-accent"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            aria-label={`${name} ${strings.deck.decrement}`}
                            title={strings.deck.decrement}
                            onClick={() => store.updateCurrent((current) => changeCount(current, zone, id, -1))}
                            className="whitespace-nowrap rounded border border-line bg-surface px-0.5 py-1 text-[10px] leading-none text-accent outline-accent transition-colors hover:border-accent"
                          >
                            −1
                          </button>
                          <button
                            type="button"
                            aria-label={`${name} ${strings.deck.deleteAll}`}
                            title={strings.deck.deleteAll}
                            onClick={() => store.updateCurrent((current) => removeCard(current, zone, id))}
                            className="whitespace-nowrap rounded border border-line bg-surface px-0.5 py-1 text-[10px] leading-none text-accent outline-accent transition-colors hover:border-accent"
                          >
                            {strings.deck.deleteAll}
                          </button>
                          <button
                            type="button"
                            aria-label={`${name} ${strings.deck.replace}`}
                            title={strings.deck.replace}
                            onClick={() => setReplacing({ zone, id })}
                            className="whitespace-nowrap rounded border border-line bg-surface px-0.5 py-1 text-[10px] leading-none text-accent outline-accent transition-colors hover:border-accent"
                          >
                            {strings.deck.replace}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {picking && store && catalog ? (
              <ReplacePicker
                fromName={
                  cardsById.get(picking.id)
                    ? cardDisplayName(cardsById.get(picking.id)!)
                    : strings.catalog.unknownCardWithId(picking.id)
                }
                catalog={catalog}
                onPicked={(toId) => {
                  store.updateCurrent((current) => replaceAll(current, zone, picking.id, toId));
                  setReplacing(null);
                }}
                onCancel={() => setReplacing(null)}
              />
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

/** 替换选卡面板：搜索并选择用来替换的新卡（张数与位置由 replaceAll 保留） */
function ReplacePicker({
  fromName,
  catalog,
  onPicked,
  onCancel,
}: {
  fromName: string;
  catalog: Catalog;
  onPicked: (toId: number) => void;
  onCancel: () => void;
}) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => searchCards(catalog, query), [catalog, query]);
  const hasQuery = query.trim() !== "";
  return (
    <div className="mt-3 rounded-xl border border-line bg-sunken p-3">
      <p className="text-sm font-medium text-ink">{strings.deck.replaceTitle}</p>
      <p className="mt-1 text-xs text-muted">{strings.deck.replaceTarget(fromName)}</p>
      <input
        type="search"
        aria-label={strings.catalog.searchLabel}
        placeholder={strings.catalog.searchPlaceholder}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="mt-2 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-accent placeholder:text-muted"
      />
      {hasQuery && results.items.length === 0 ? (
        <p role="status" className="mt-2 text-xs text-muted">
          {strings.catalog.noResults}
        </p>
      ) : null}
      {results.items.length > 0 ? (
        <ul role="list" className="mt-2 flex max-h-64 flex-col gap-1 overflow-y-auto">
          {results.items.map((card) => {
            const name = cardDisplayName(card);
            return (
              <li
                key={card.id}
                className="flex items-center gap-2 rounded-lg border border-line bg-surface px-2 py-1"
              >
                <span className="min-w-0 flex-1 truncate text-xs text-ink">{name}</span>
                <span className="shrink-0 text-[10px] tabular-nums text-muted">
                  {strings.card.cardId} {card.id}
                </span>
                {card.md === null ? (
                  <span className="shrink-0 rounded bg-sunken px-1 py-0.5 text-[10px] leading-tight text-muted">
                    {strings.catalog.notInMd}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => onPicked(card.id)}
                  className="shrink-0 rounded border border-line bg-surface px-2 py-0.5 text-xs font-medium text-accent outline-accent transition-colors hover:border-accent"
                >
                  {strings.deck.replace}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
        >
          {strings.common.cancel}
        </button>
      </div>
    </div>
  );
}
