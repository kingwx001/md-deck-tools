"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { copyTextToClipboard } from "../../lib/clipboard.ts";
import {
  deckNameFromFileName,
  parseDeckImport,
  type DeckImportResult,
} from "../../lib/codec/import-text.ts";
import { stringifyYdk, type YdkZones } from "../../lib/codec/ydk.ts";
import { stringifyYdke } from "../../lib/codec/ydke.ts";
import { downloadYdk } from "../../lib/download.ts";
import { replaceZones } from "../../lib/deck/model.ts";
import type { DeckStore } from "../../lib/deck/store.ts";
import type { Deck } from "../../lib/deck/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

interface PendingImport {
  zones: YdkZones;
  name?: string;
}

/** 导入导出面板：粘贴文本 / 文件选择与拖放导入，下载 YDK、复制 YDKE / YDK。
 *  当前卡组非空时先弹行内确认；解析失败或取消都不改动卡组。 */
export function ImportExportPanel({
  deck,
  store,
  defaultOpen = false,
}: {
  deck: Deck;
  store: DeckStore;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [pasteText, setPasteText] = useState("");
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sectionRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (defaultOpen) sectionRef.current?.scrollIntoView({ block: "nearest" });
  }, [defaultOpen]);

  const isEmpty = deck.main.length === 0 && deck.extra.length === 0 && deck.side.length === 0;

  const applyImport = (next: PendingImport): void => {
    store.updateCurrent((current) => replaceZones(current, next.zones, next.name));
    setPending(null);
    setError(null);
    setNotice(strings.codec.importApplied);
    setPasteText("");
  };

  const requestImport = (result: DeckImportResult, name?: string): void => {
    setNotice(null);
    setManualCopy(null);
    if (!result.ok) {
      setPending(null);
      setError(result.message);
      return;
    }
    setError(null);
    const next: PendingImport = { zones: { main: result.main, extra: result.extra, side: result.side }, name };
    if (isEmpty) applyImport(next);
    else setPending(next);
  };

  const readFile = (file: File): void => {
    file.text().then(
      (text) => requestImport(parseDeckImport(text), deckNameFromFileName(file.name)),
      () => {
        setPending(null);
        setNotice(null);
        setError(strings.codec.importFailed);
      },
    );
  };

  const copyExport = (text: string): void => {
    void copyTextToClipboard(text).then((ok) => {
      setError(null);
      if (ok) {
        setManualCopy(null);
        setNotice(strings.common.copied);
      } else {
        setNotice(null);
        setManualCopy(text);
      }
    });
  };

  return (
    <section
      ref={sectionRef}
      id="import-export"
      aria-label={strings.codec.importExportTitle}
      className="rounded-2xl border border-line bg-surface p-4"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="import-export-body"
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-3 text-left outline-accent"
      >
        <h2 className="text-sm font-semibold text-muted">{strings.codec.importExportTitle}</h2>
        <span className="text-xs text-accent">{open ? strings.codec.collapsePanel : strings.codec.expandPanel}</span>
      </button>

      {open ? (
        <div id="import-export-body" className="mt-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-ink">{strings.codec.importTitle}</h3>
            <textarea
              value={pasteText}
              rows={4}
              aria-label={strings.codec.importTitle}
              placeholder={strings.codec.importPlaceholder}
              onChange={(event) => setPasteText(event.target.value)}
              className="w-full resize-y rounded-xl border border-line bg-sunken px-3 py-2 font-mono text-xs text-ink outline-accent"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={pasteText.trim() === ""}
                onClick={() => requestImport(parseDeckImport(pasteText))}
                className="rounded-lg border border-accent bg-accent px-3 py-1.5 text-sm font-medium text-white outline-accent transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              >
                {strings.codec.importButton}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.codec.chooseFile}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".ydk,text/plain"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) readFile(file);
                  event.target.value = "";
                }}
              />
            </div>
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                const file = event.dataTransfer.files[0];
                if (file) readFile(file);
              }}
              className={`rounded-xl border border-dashed px-3 py-4 text-center text-xs transition-colors ${
                dragOver ? "border-accent bg-sunken text-accent" : "border-line text-muted"
              }`}
            >
              {dragOver ? strings.codec.dropActive : strings.codec.dropHere}
            </div>
          </div>

          {pending ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent bg-sunken px-3 py-2">
              <span className="flex-1 text-sm text-ink">{strings.codec.confirmImport}</span>
              <button
                type="button"
                onClick={() => applyImport(pending)}
                className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.common.confirm}
              </button>
              <button
                type="button"
                onClick={() => setPending(null)}
                className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-muted outline-accent transition-colors hover:border-accent"
              >
                {strings.common.cancel}
              </button>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="text-sm text-red-600">
              {strings.codec.importFailed}：{error}
            </p>
          ) : null}

          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <h3 className="text-sm font-medium text-ink">{strings.codec.exportTitle}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => downloadYdk(deck)}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.codec.downloadYdk}
              </button>
              <button
                type="button"
                onClick={() => copyExport(stringifyYdke(deck))}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.codec.copyYdke}
              </button>
              <button
                type="button"
                onClick={() => copyExport(stringifyYdk(deck))}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.codec.copyYdk}
              </button>
              <Link
                href="/import-to-game"
                className="text-sm text-accent underline-offset-2 transition-colors hover:underline"
              >
                {strings.share.viewImportGuide}
              </Link>
            </div>
          </div>

          {notice ? (
            <p role="status" className="text-sm text-accent">
              {notice}
            </p>
          ) : null}

          {manualCopy !== null ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p role="status" className="text-sm text-ink">
                  {strings.codec.copyFailed}
                </p>
                <button
                  type="button"
                  onClick={() => setManualCopy(null)}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-muted outline-accent transition-colors hover:border-accent"
                >
                  {strings.common.close}
                </button>
              </div>
              <textarea
                readOnly
                rows={4}
                value={manualCopy}
                aria-label={strings.codec.copyFailed}
                onFocus={(event) => event.currentTarget.select()}
                className="w-full resize-y rounded-xl border border-line bg-sunken px-3 py-2 font-mono text-xs text-ink outline-accent"
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
