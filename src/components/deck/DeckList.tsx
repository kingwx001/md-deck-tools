"use client";

import { useState } from "react";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import type { DeckStore, DecksState } from "../../lib/deck/store.ts";

/** 卡组列表：新建、切换、重命名、删除（行内确认，不用原生弹窗）。 */
export function DeckList({ state, store }: { state: DecksState; store: DeckStore }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const startRename = (id: string, name: string): void => {
    setConfirmingId(null);
    setEditingId(id);
    setDraftName(name);
  };
  const commitRename = (): void => {
    if (editingId !== null) {
      const name = draftName.trim();
      // 空名称视为取消，不产生一次无意义的改名
      if (name !== "") store.rename(editingId, name);
    }
    setEditingId(null);
  };
  const cancelRename = (): void => setEditingId(null);

  const askDelete = (id: string): void => {
    setEditingId(null);
    setConfirmingId(id);
  };

  return (
    <section aria-label={strings.deck.deckList} className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-muted">{strings.deck.deckList}</h2>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setConfirmingId(null);
            store.newDeck();
          }}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
        >
          {strings.deck.newDeck}
        </button>
      </div>
      <ul className="mt-3 flex flex-col gap-2">
        {state.decks.map((deck) => {
          const current = deck.id === state.currentDeckId;
          const cards = deck.main.length + deck.extra.length + deck.side.length;
          return (
            <li
              key={deck.id}
              data-current={current ? "true" : undefined}
              className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 ${
                current ? "border-accent" : "border-line"
              }`}
            >
              {editingId === deck.id ? (
                <>
                  <input
                    value={draftName}
                    aria-label={strings.deck.deckNameLabel}
                    autoFocus
                    onChange={(event) => setDraftName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitRename();
                      if (event.key === "Escape") cancelRename();
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-2 py-1 text-sm text-ink outline-accent"
                  />
                  <button
                    type="button"
                    onClick={commitRename}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
                  >
                    {strings.common.confirm}
                  </button>
                  <button
                    type="button"
                    onClick={cancelRename}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
                  >
                    {strings.common.cancel}
                  </button>
                </>
              ) : confirmingId === deck.id ? (
                <>
                  <span className="flex-1 text-sm text-ink">{strings.deck.confirmDeleteDeck(deck.name)}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmingId(null);
                      store.remove(deck.id);
                    }}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
                  >
                    {strings.common.confirm}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingId(null)}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
                  >
                    {strings.common.cancel}
                  </button>
                </>
              ) : (
                <>
                  <span className="flex-1 truncate text-sm font-medium text-ink">{deck.name}</span>
                  <span className="text-xs text-muted">{strings.common.cardsCount(cards)}</span>
                  {current ? (
                    <span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs font-medium text-muted">
                      {strings.deck.currentTag}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => store.switchTo(deck.id)}
                      className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
                    >
                      {strings.deck.switchTo}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => startRename(deck.id, deck.name)}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
                  >
                    {strings.deck.rename}
                  </button>
                  <button
                    type="button"
                    onClick={() => askDelete(deck.id)}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
                  >
                    {strings.deck.deleteDeck}
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
