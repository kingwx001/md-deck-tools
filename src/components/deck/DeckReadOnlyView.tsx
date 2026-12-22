"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDecks } from "../../hooks/use-decks.ts";
import { copyTextToClipboard } from "../../lib/clipboard.ts";
import { stringifyYdke } from "../../lib/codec/ydke.ts";
import { downloadYdk } from "../../lib/download.ts";
import type { Deck } from "../../lib/deck/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import type { Catalog } from "../../lib/catalog/load.ts";
import { CopyFeedback } from "../share/CopyFeedback.tsx";
import { DeckValidationPanel } from "./DeckValidationPanel.tsx";
import { DeckZonesGrid } from "./DeckZonesGrid.tsx";

export interface DeckReadOnlyViewProps {
  deck: Deck;
  catalog: Catalog;
}

/** 只读卡组展示段：名称 + 只读徽标 + 复制到编辑器 / 复制 YDKE / 下载 YDK + 校验面板 + 三区网格。
 * DeckViewer 的 s / d 分支与卡组码查询成功态共用（deck-code-lookup D6）。 */
export function DeckReadOnlyView({ deck, catalog }: DeckReadOnlyViewProps) {
  const router = useRouter();
  const { store } = useDecks();
  const [notice, setNotice] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  // 查询出结果后把焦点移到卡组名：键盘与读屏用户能立刻感知结果已就绪
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
  }, [deck]);

  const copyToEditor = (): void => {
    store.importDeck({ main: deck.main, extra: deck.extra, side: deck.side }, deck.name);
    router.push("/editor");
  };
  const copyYdke = (): void => {
    setNotice(null);
    void copyTextToClipboard(stringifyYdke(deck)).then((ok) => {
      if (ok) {
        setManualCopy(null);
        setNotice(strings.common.copied);
      } else {
        setNotice(null);
        setManualCopy(stringifyYdke(deck));
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 ref={titleRef} tabIndex={-1} className="truncate rounded text-2xl font-bold tracking-tight text-ink outline-accent focus-visible:outline-2">
            {deck.name}
          </h1>
          <span className="rounded-full bg-sunken px-2.5 py-0.5 text-xs font-medium text-muted">
            {strings.share.readOnly}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copyToEditor}
            className="rounded-lg border border-accent bg-accent px-3 py-1.5 text-sm font-medium text-white outline-accent transition-colors"
          >
            {strings.share.copyToEditor}
          </button>
          <button
            type="button"
            onClick={copyYdke}
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.codec.copyYdke}
          </button>
          <button
            type="button"
            onClick={() => downloadYdk(deck)}
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.codec.downloadYdk}
          </button>
        </div>
      </div>

      <CopyFeedback
        notice={notice}
        manualCopy={manualCopy}
        onClose={() => setManualCopy(null)}
        onNoticeClear={() => setNotice(null)}
      />
      <DeckValidationPanel deck={deck} catalog={catalog} />
      <DeckZonesGrid deck={deck} cardsById={catalog.cardsById} />
    </div>
  );
}
