"use client";

// 编辑器壳：卡组列表 + 双栏主区（宽屏左右两栏，窄屏上下堆叠）。
// 左栏是搜索区，右栏是当前卡组的工具栏、三区卡组、校验面板与分享 / 导入导出。
// 卡片库就绪前整个主区显示加载状态，失败时给出重试入口（spec：运行时加载卡片库）。
import { useEffect, useRef, useState } from "react";
import { CardSearchPanel } from "../catalog/CardSearchPanel.tsx";
import { DeckList } from "../deck/DeckList.tsx";
import { DeckValidationPanel } from "../deck/DeckValidationPanel.tsx";
import { DeckZonesGrid } from "../deck/DeckZonesGrid.tsx";
import { SharePanel } from "../share/SharePanel.tsx";
import { ImportExportPanel } from "./ImportExportPanel.tsx";
import { useCatalog } from "../../hooks/use-catalog.ts";
import { useDecks } from "../../hooks/use-decks.ts";
import { addCard, clearDeck } from "../../lib/deck/model.ts";
import { decodeShareLink } from "../../lib/share/links.ts";
import type { DeckStore } from "../../lib/deck/store.ts";
import type { Deck } from "../../lib/deck/types.ts";
import type { CatalogCard } from "../../lib/catalog/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

/** 编辑器壳：搜索区 / 卡组区 / 校验面板 / 工具栏，逐块接在 store 与卡片库上。 */
export function EditorShell({ initialImportOpen = false }: { initialImportOpen?: boolean }) {
  const { state, store } = useDecks();
  const { state: catalogState, retry } = useCatalog();
  const currentDeck = state.decks.find((deck) => deck.id === state.currentDeckId) ?? state.decks[0];

  // /editor?d=...&n=...：把链接里的卡组导入为新当前卡组（挂载时执行一次）。
  // 导入后立刻清掉 URL 参数，刷新走本地存储、不会重复导入。
  const importedFromUrl = useRef(false);
  useEffect(() => {
    if (importedFromUrl.current) return;
    importedFromUrl.current = true;
    const params = new URLSearchParams(window.location.search);
    if (!params.has("d")) return;
    const result = decodeShareLink(params);
    if (result.ok) {
      store.importDeck(
        { main: result.main, extra: result.extra, side: result.side },
        result.name === "" ? undefined : result.name,
      );
    }
    window.history.replaceState(null, "", "/editor");
  }, [store]);

  const addFromSearch = (card: CatalogCard): void => {
    // 额外卡组的卡只进入额外卡组，其余进主卡组（spec：从搜索结果加卡）
    const zone = card.extra ? "extra" : "main";
    store.updateCurrent((deck) => addCard(deck, zone, card.id));
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.nav.editor}</h1>
      {state.reset ? (
        <p role="status" className="rounded-xl border border-line bg-surface px-4 py-2 text-sm text-muted">
          {strings.storage.resetNotice}
        </p>
      ) : null}
      {state.memoryOnly ? (
        <p role="status" className="rounded-xl border border-line bg-surface px-4 py-2 text-sm text-muted">
          {strings.storage.persistenceUnavailable}
        </p>
      ) : null}
      <DeckList state={state} store={store} />
      {catalogState.status === "loading" ? (
        <p role="status" className="rounded-2xl border border-line bg-surface px-4 py-8 text-center text-sm text-muted">
          {strings.catalog.loading}
        </p>
      ) : catalogState.status === "error" ? (
        <div className="rounded-2xl border border-line bg-surface px-4 py-8 text-center">
          <p className="text-sm text-muted">{strings.catalog.loadFailed}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-3 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.common.retry}
          </button>
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {/* 左栏：搜索区 */}
          <CardSearchPanel catalog={catalogState.catalog} onAddCard={addFromSearch} />
          {/* 右栏：当前卡组 */}
          {currentDeck ? (
            <div className="flex min-w-0 flex-col gap-6">
              <DeckToolbar key={currentDeck.id} deck={currentDeck} store={store} />
              <DeckZonesGrid
                deck={currentDeck}
                cardsById={catalogState.catalog.cardsById}
                store={store}
                catalog={catalogState.catalog}
              />
              <DeckValidationPanel deck={currentDeck} catalog={catalogState.catalog} />
              <SharePanel deck={currentDeck} />
              <ImportExportPanel
                key={initialImportOpen ? "import-open" : "import-collapsed"}
                deck={currentDeck}
                store={store}
                defaultOpen={initialImportOpen}
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** 当前卡组的工具栏：标题（卡组名）+ 复制卡组 + 清空（行内确认，不用原生弹窗）。 */
function DeckToolbar({ deck, store }: { deck: Deck; store: DeckStore }) {
  const [confirmingClear, setConfirmingClear] = useState(false);
  const isEmpty = deck.main.length === 0 && deck.extra.length === 0 && deck.side.length === 0;
  return (
    <section aria-label={strings.deck.currentDeckLabel} className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink" title={deck.name}>
          {deck.name}
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => store.duplicateCurrent()}
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.deck.duplicate}
          </button>
          <button
            type="button"
            disabled={isEmpty}
            onClick={() => setConfirmingClear(true)}
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent disabled:cursor-not-allowed disabled:text-muted disabled:hover:border-line"
          >
            {strings.deck.clear}
          </button>
        </div>
      </div>
      {confirmingClear ? (
        <div role="status" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-sunken px-3 py-2">
          <span className="flex-1 text-sm text-ink">{strings.deck.confirmClear}</span>
          <button
            type="button"
            onClick={() => {
              setConfirmingClear(false);
              store.updateCurrent(clearDeck);
            }}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.common.confirm}
          </button>
          <button
            type="button"
            onClick={() => setConfirmingClear(false)}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
          >
            {strings.common.cancel}
          </button>
        </div>
      ) : null}
    </section>
  );
}
