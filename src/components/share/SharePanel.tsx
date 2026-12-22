"use client";

import { useState } from "react";
import { copyTextToClipboard } from "../../lib/clipboard.ts";
import type { Deck } from "../../lib/deck/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { saveDeckShare } from "../../lib/share/api-client.ts";
import { encodeShareLink } from "../../lib/share/links.ts";
import { CopyFeedback } from "./CopyFeedback.tsx";

function absoluteUrl(pathAndQuery: string): string {
  return new URL(pathAndQuery, window.location.origin).href;
}

/** 分享面板：「复制分享链接」先存服务端再复制 /deck?s=；「复制内嵌链接」完全本地编码，不发请求 */
export function SharePanel({ deck }: { deck: Deck }) {
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);

  const copyLink = async (url: string): Promise<void> => {
    const copied = await copyTextToClipboard(url);
    setErrorClear();
    if (copied) {
      setManualCopy(null);
      setNotice(strings.common.copied);
    } else {
      setNotice(null);
      setManualCopy(url);
    }
  };

  const setErrorClear = (): void => {
    setSaveError(null);
  };

  const copyEmbedded = (): void => {
    setNotice(null);
    setSaveError(null);
    void copyLink(absoluteUrl(encodeShareLink(deck, deck.name)));
  };

  const copyShared = async (): Promise<void> => {
    setBusy(true);
    setNotice(null);
    setSaveError(null);
    try {
      const result = await saveDeckShare(deck);
      if (!result.ok) {
        setSaveError(result.reason === "rejected" ? strings.share.saveRejected : strings.share.saveFailed);
        return;
      }
      await copyLink(absoluteUrl(`/deck?s=${result.id}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={strings.share.copyShareLink} className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void copyShared()}
          className="rounded-lg border border-accent bg-accent px-3 py-1.5 text-sm font-medium text-white outline-accent transition-colors disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? strings.share.saving : strings.share.copyShareLink}
        </button>
        <button
          type="button"
          onClick={copyEmbedded}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
        >
          {strings.share.copyEmbeddedLink}
        </button>
      </div>

      {saveError ? (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 text-sm text-red-600">
          <span>{saveError}</span>
          <button
            type="button"
            onClick={copyEmbedded}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.share.useEmbeddedLink}
          </button>
        </div>
      ) : null}

      <div className="mt-3 empty:mt-0">
        <CopyFeedback
          notice={notice}
          manualCopy={manualCopy}
          onClose={() => setManualCopy(null)}
          onNoticeClear={() => setNotice(null)}
        />
      </div>
    </section>
  );
}
