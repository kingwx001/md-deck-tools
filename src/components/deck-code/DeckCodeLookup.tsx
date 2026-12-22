"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { useCatalog } from "../../hooks/use-catalog.ts";
import { deckFromLookup, fetchDeckByCode, type DeckCodeReason } from "../../lib/deck-code/api-client.ts";
import type { DeckCodeLookupSuccess } from "../../lib/deck-code/lookup-server.ts";
import { normalizeDeckCodeInput } from "../../lib/deck-code/normalize.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { DeckReadOnlyView } from "../deck/DeckReadOnlyView.tsx";
import { DeckCodeErrorCard, deckCodeFailureMessage } from "./DeckCodeErrorCard.tsx";

type Phase =
  | { kind: "idle" }
  | { kind: "invalid" }
  | { kind: "loading"; code: string }
  | { kind: "failed"; reason: DeckCodeReason; code: string }
  | { kind: "ready"; result: DeckCodeLookupSuccess };

/** /deck-code 查询页主体：输入归一化前置校验 + 状态机；成功态复用只读卡组视图，失败态给官方库降级外链 */
export function DeckCodeLookup({ initialCode }: { initialCode?: string }) {
  const { state: catalogState, retry: retryCatalog } = useCatalog();
  const [input, setInput] = useState(initialCode ?? "");
  // initialCode 来自 URL ?code=，存在且合法就直接进 loading 态（挂载自动查询）
  const [phase, setPhase] = useState<Phase>(() => {
    if (initialCode === undefined || initialCode.trim() === "") return { kind: "idle" };
    const normalized = normalizeDeckCodeInput(initialCode);
    return normalized === null ? { kind: "invalid" } : { kind: "loading", code: normalized };
  });
  // 竞态防护：新查询发出后，迟到的旧回包直接作废
  const epochRef = useRef(0);

  useEffect(() => {
    if (phase.kind !== "loading") return;
    const { code } = phase;
    const epoch = ++epochRef.current;
    let active = true;
    void fetchDeckByCode(code).then((result) => {
      if (!active || epoch !== epochRef.current) return;
      setPhase(
        result.ok
          ? { kind: "ready", result: result.deck }
          : { kind: "failed", reason: result.reason, code },
      );
    });
    return () => {
      active = false;
    };
  }, [phase]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeDeckCodeInput(input);
    setPhase(normalized === null ? { kind: "invalid" } : { kind: "loading", code: normalized });
  }

  function retry() {
    if (phase.kind === "failed") setPhase({ kind: "loading", code: phase.code });
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.nav.deckCode}</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted">{strings.deckCode.lead}</p>

      <form onSubmit={submit} className="flex flex-col gap-2">
        <label htmlFor="deck-code-input" className="text-sm font-medium text-ink">
          {strings.deckCode.inputLabel}
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id="deck-code-input"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={strings.deckCode.inputPlaceholder}
            autoComplete="off"
            spellCheck={false}
            className="w-full max-w-md rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-accent transition-colors placeholder:text-muted focus:border-accent"
          />
          <button
            type="submit"
            disabled={phase.kind === "loading"}
            className="rounded-lg border border-accent bg-accent px-4 py-2 text-sm font-medium text-white outline-accent transition-colors disabled:cursor-not-allowed disabled:opacity-60"
          >
            {strings.deckCode.submit}
          </button>
        </div>
        {phase.kind === "invalid" ? (
          <p role="alert" className="text-sm text-danger">
            {strings.deckCode.invalidInput}
          </p>
        ) : null}
      </form>

      {phase.kind === "loading" ? (
        <p role="status" className="text-sm text-muted">
          {strings.deckCode.loading}
        </p>
      ) : null}

      {phase.kind === "failed" ? (
        <DeckCodeErrorCard
          message={deckCodeFailureMessage(phase.reason)}
          onRetry={retry}
          officialCode={phase.reason === "not-found" ? null : phase.code}
        />
      ) : null}

      {phase.kind === "ready" && catalogState.status === "loading" ? (
        <div className="rounded-2xl border border-line bg-surface p-6">
          <p role="status" className="text-base text-ink">
            {strings.catalog.loading}
          </p>
        </div>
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

      <div className="flex flex-col items-start gap-3 rounded-2xl border border-line bg-surface p-6">
        <p className="text-sm text-muted">{strings.deckCode.noGeneration}</p>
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
