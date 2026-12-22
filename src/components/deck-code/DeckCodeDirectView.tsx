"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useCatalog } from "../../hooks/use-catalog.ts";
import { deckFromLookup, fetchDeckByCode, type DeckCodeReason } from "../../lib/deck-code/api-client.ts";
import type { DeckCodeLookupSuccess } from "../../lib/deck-code/lookup-server.ts";
import { normalizeDeckCodeInput } from "../../lib/deck-code/normalize.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { DeckReadOnlyView } from "../deck/DeckReadOnlyView.tsx";
import { MessageCard } from "../deck/DeckViewer.tsx";
import { DeckCodeErrorCard, deckCodeFailureMessage } from "./DeckCodeErrorCard.tsx";

type DirectPhase =
  | { kind: "loading"; code: string }
  | { kind: "invalid" }
  | { kind: "failed"; reason: DeckCodeReason; code: string }
  | { kind: "ready"; result: DeckCodeLookupSuccess };

const linkClass =
  "rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent";

/** /deck?code= 直达查看：挂载即自动查询；失败时给查询页与官方库出口 */
export function DeckCodeDirectView({ code }: { code?: string }) {
  const { state: catalogState, retry: retryCatalog } = useCatalog();
  const [phase, setPhase] = useState<DirectPhase>(() => {
    const normalized = code === undefined ? null : normalizeDeckCodeInput(code);
    return normalized === null ? { kind: "invalid" } : { kind: "loading", code: normalized };
  });

  useEffect(() => {
    if (phase.kind !== "loading") return;
    const { code: queryCode } = phase;
    let active = true;
    void fetchDeckByCode(queryCode).then((result) => {
      if (!active) return;
      setPhase(
        result.ok
          ? { kind: "ready", result: result.deck }
          : { kind: "failed", reason: result.reason, code: queryCode },
      );
    });
    return () => {
      active = false;
    };
  }, [phase]);

  function retry() {
    if (phase.kind === "failed") setPhase({ kind: "loading", code: phase.code });
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.nav.deckCode}</h1>

      {phase.kind === "loading" ? <MessageCard message={strings.deckCode.loading} backHome={false} /> : null}

      {phase.kind === "invalid" ? (
        <DeckCodeErrorCard message={strings.deckCode.invalidInput}>
          <Link href="/deck-code" className={linkClass}>
            {strings.deckCode.toLookupPage}
          </Link>
        </DeckCodeErrorCard>
      ) : null}

      {phase.kind === "failed" && phase.reason === "not-found" ? (
        <MessageCard message={strings.deckCode.notFound} />
      ) : null}

      {phase.kind === "failed" && (phase.reason === "upstream" || phase.reason === "rate-limited") ? (
        <DeckCodeErrorCard message={deckCodeFailureMessage(phase.reason)} onRetry={retry} officialCode={phase.code}>
          <Link href={`/deck-code?code=${encodeURIComponent(phase.code)}`} className={linkClass}>
            {strings.deckCode.toLookupPage}
          </Link>
          <Link href="/" className={linkClass}>
            {strings.share.backHome}
          </Link>
        </DeckCodeErrorCard>
      ) : null}

      {phase.kind === "ready" && catalogState.status === "loading" ? (
        <MessageCard message={strings.catalog.loading} backHome={false} />
      ) : null}
      {phase.kind === "ready" && catalogState.status === "error" ? (
        <DeckCodeErrorCard message={strings.catalog.loadFailed} onRetry={retryCatalog} />
      ) : null}
      {phase.kind === "ready" && catalogState.status === "ready" ? (
        <>
          <DeckReadOnlyView deck={deckFromLookup(phase.result, catalogState.catalog)} catalog={catalogState.catalog} />
          <p className="text-xs text-muted">{strings.deckCode.sourceNote}</p>
        </>
      ) : null}
    </div>
  );
}
