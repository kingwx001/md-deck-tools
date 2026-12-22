"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useCatalog } from "../../hooks/use-catalog.ts";
import { useDecks } from "../../hooks/use-decks.ts";
import { copyTextToClipboard } from "../../lib/clipboard.ts";
import { stringifyYdke } from "../../lib/codec/ydke.ts";
import { downloadYdk } from "../../lib/download.ts";
import type { Deck } from "../../lib/deck/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { fetchDeckShare } from "../../lib/share/api-client.ts";
import { resolveDeckView } from "../../lib/share/view-params.ts";
import { CopyFeedback } from "../share/CopyFeedback.tsx";
import { DeckValidationPanel } from "./DeckValidationPanel.tsx";
import { DeckZonesGrid } from "./DeckZonesGrid.tsx";

export interface DeckViewerParams {
  s?: string;
  d?: string;
  n?: string;
  code?: string;
}

type RemoteState =
  | { status: "loading" }
  | { status: "ready"; deck: Deck }
  | { status: "not-found" }
  | { status: "failed" };

function toDeck(input: { name: string; main: readonly number[]; extra: readonly number[]; side: readonly number[] }): Deck {
  return {
    id: "readonly-view",
    name: input.name || strings.deck.defaultName,
    main: [...input.main],
    extra: [...input.extra],
    side: [...input.side],
    updatedAt: 0,
  };
}

function MessageCard({ message, retry, backHome = true }: { message: string; retry?: () => void; backHome?: boolean }) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-line bg-surface p-6">
      <p role="status" className="text-base text-ink">
        {message}
      </p>
      <div className="flex items-center gap-3">
        {retry ? (
          <button
            type="button"
            onClick={retry}
            className="rounded-lg border border-accent bg-accent px-3 py-1.5 text-sm font-medium text-white outline-accent transition-colors"
          >
            {strings.common.retry}
          </button>
        ) : null}
        {backHome ? (
          <Link
            href="/"
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.share.backHome}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/** /deck 只读查看页：按 s > d > code 解析来源；仅提供复制到编辑器、复制 YDKE、下载 YDK */
export function DeckViewer({ params }: { params: DeckViewerParams }) {
  const router = useRouter();
  const { store } = useDecks();
  const { state: catalogState, retry: retryCatalog } = useCatalog();
  const [attempt, setAttempt] = useState(0);
  const [remote, setRemote] = useState<{ key: string; state: RemoteState } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);

  const view = useMemo(() => {
    const search = new URLSearchParams();
    if (params.s !== undefined) search.set("s", params.s);
    if (params.d !== undefined) search.set("d", params.d);
    if (params.n !== undefined) search.set("n", params.n);
    if (params.code !== undefined) search.set("code", params.code);
    return resolveDeckView(search);
  }, [params.s, params.d, params.n, params.code]);

  const remoteId = view.kind === "remote" ? view.id : null;
  const requestKey = remoteId === null ? null : `${remoteId}:${attempt}`;
  useEffect(() => {
    if (remoteId === null || requestKey === null) return;
    let active = true;
    void fetchDeckShare(remoteId).then((result) => {
      if (!active) return;
      if (result.ok) {
        setRemote({ key: requestKey, state: { status: "ready", deck: toDeck(result.share) } });
      } else {
        setRemote({
          key: requestKey,
          state: { status: result.reason === "not-found" ? "not-found" : "failed" },
        });
      }
    });
    return () => {
      active = false;
    };
  }, [remoteId, requestKey]);

  const remoteState: RemoteState = useMemo(
    () => (requestKey !== null && remote?.key === requestKey ? remote.state : { status: "loading" }),
    [requestKey, remote],
  );

  const deck: Deck | null = useMemo(() => {
    if (view.kind === "embedded") return toDeck(view);
    if (view.kind === "remote" && remoteState.status === "ready") return remoteState.deck;
    return null;
  }, [view, remoteState]);

  if (view.kind === "code") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.nav.deckCode}</h1>
        {/* 占位页诚实化：查询即将上线 + 说明不提供生成（deck-sharing MODIFIED），并给指南入口 */}
        <div className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-surface p-6">
          <p role="status" className="text-base text-ink">
            {strings.share.deckCodeComingSoon}
          </p>
          <p className="text-sm text-muted">{strings.share.deckCodeNoGeneration}</p>
          <Link
            href="/import-to-game"
            className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.share.viewImportGuide}
          </Link>
        </div>
      </div>
    );
  }
  if (view.kind === "invalid") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.share.invalidLink} />
      </div>
    );
  }
  if (remoteState.status === "not-found") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.share.notFound} />
      </div>
    );
  }
  if (remoteState.status === "failed") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.share.loadFailed} retry={() => setAttempt((n) => n + 1)} />
      </div>
    );
  }
  if (remoteId !== null && remoteState.status === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.share.loading} backHome={false} />
      </div>
    );
  }
  if (catalogState.status === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.catalog.loading} backHome={false} />
      </div>
    );
  }
  if (catalogState.status === "error") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.catalog.loadFailed} retry={retryCatalog} />
      </div>
    );
  }
  if (deck === null) return null;

  const catalog = catalogState.catalog;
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="truncate text-2xl font-bold tracking-tight text-ink">{deck.name}</h1>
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

      <CopyFeedback notice={notice} manualCopy={manualCopy} onClose={() => setManualCopy(null)} />
      <DeckValidationPanel deck={deck} catalog={catalog} />
      <DeckZonesGrid deck={deck} cardsById={catalog.cardsById} />
    </div>
  );
}
