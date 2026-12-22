"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useCatalog } from "../../hooks/use-catalog.ts";
import type { Deck } from "../../lib/deck/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { fetchDeckShare } from "../../lib/share/api-client.ts";
import { resolveDeckView } from "../../lib/share/view-params.ts";
import { DeckCodeDirectView } from "../deck-code/DeckCodeDirectView.tsx";
import { DeckReadOnlyView } from "./DeckReadOnlyView.tsx";
import { DeckSkeleton } from "./DeckSkeleton.tsx";

/** 分享 / 内嵌 payload 的卡号已是本站卡号，直接纯拷贝转 Deck（与 deckFromLookup 的 cid 映射区分开） */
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

/** 消息卡：正文 + 可选重试 + 可选返回首页；查看页与卡组码直达查看的错误分支共用。
 * tone=alert 时按错误播报（role=alert），加载等中性消息保持默认的 polite status */
export function MessageCard({
  message,
  retry,
  backHome = true,
  tone = "status",
}: {
  message: string;
  retry?: () => void;
  backHome?: boolean;
  tone?: "status" | "alert";
}) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-2xl border border-line bg-surface p-6">
      <p role={tone} className="text-base text-ink">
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

/** /deck 只读查看页：按 s > d > code 解析来源；code 分支走官方卡组码自动查询直达查看 */
export function DeckViewer({ params }: { params: DeckViewerParams }) {
  const { state: catalogState, retry: retryCatalog } = useCatalog();
  const [attempt, setAttempt] = useState(0);
  const [remote, setRemote] = useState<{ key: string; state: RemoteState } | null>(null);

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
    return <DeckCodeDirectView code={view.code} />;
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
        <MessageCard message={strings.share.notFound} tone="alert" />
      </div>
    );
  }
  if (remoteState.status === "failed") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.share.loadFailed} retry={() => setAttempt((n) => n + 1)} tone="alert" />
      </div>
    );
  }
  if (remoteId !== null && remoteState.status === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <DeckSkeleton />
      </div>
    );
  }
  if (catalogState.status === "loading") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <DeckSkeleton />
      </div>
    );
  }
  if (catalogState.status === "error") {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.share.readOnly}</h1>
        <MessageCard message={strings.catalog.loadFailed} retry={retryCatalog} tone="alert" />
      </div>
    );
  }
  if (deck === null) return null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <DeckReadOnlyView deck={deck} catalog={catalogState.catalog} />
    </div>
  );
}
