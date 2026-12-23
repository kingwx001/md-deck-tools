"use client";
/* eslint-disable @next/next/no-img-element -- 预览的是用户本地截图的 blob: URL，next/image 的优化加载器不适用 */

// 截图识别壳：输入区（粘贴 / 拖放 / 文件选择）→ recognizeDeck → 网格叠加预览 + 分档摘要
// → 结果确认（左原图右确认表的对照布局，两侧面板超视口时各自滚动）
//   （候选点选 / 搜索替换，聚合语义在 lib/recognize/confirm.ts）→ 导入编辑器。
// 识别全程在浏览器内（Blob 不出网，3.5 有隐私断言）；失败按 RecognizeFailure 原因给对应文案。
// 网格叠加用 deck.slots（含空槽虚线框）按百分比铺在截图上，与解码缩放无关。
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  recognizeDeckWithFallback,
  RecognizeError,
  type RecognizeEngine,
  type RecognizedDeck,
  type RecognizeFailure,
} from "../../lib/recognize/pipeline.ts";
import {
  buildConfirmTable,
  highlightCellIndexes,
  zonesFromConfirmTable,
  type ConfirmOverrides,
} from "../../lib/recognize/confirm.ts";
import type { PixelRect } from "../../lib/recognize/layout.ts";
import { useCatalog } from "../../hooks/use-catalog.ts";
import { useDecks } from "../../hooks/use-decks.ts";
import { ConfirmTable } from "./ConfirmTable.tsx";
import { CardDetail, type CardDetailSelection } from "./CardDetail.tsx";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

type Phase =
  | { kind: "idle" }
  /** total 为 0 表示还在解码 / 检测网格，没开始逐格 */
  | { kind: "working"; done: number; total: number }
  | { kind: "done" }
  | { kind: "error"; text: string };

/** RecognizeFailure → 界面文案；任务点名三类（非图片 / 分辨率过低 / 未知布局），其余归到「不像卡组面板」 */
function failureText(reason: RecognizeFailure): string {
  switch (reason) {
    case "decode-failed":
      return strings.recognize.errorDecode;
    case "cells-too-small":
      return strings.recognize.errorTooSmall;
    case "no-row-bands":
    case "no-zone-separator":
    case "multiple-zone-separators":
    case "empty-band":
    case "irregular-columns":
    case "unknown-layout":
      return strings.recognize.errorUnknownLayout;
    case "over-capacity":
    case "too-many-cells":
    case "zone-count-invalid":
      return strings.recognize.errorPanel;
    case "yolo-unavailable":
      return strings.recognize.errorYoloUnavailable;
  }
  return strings.recognize.errorGeneric;
}

/** 格位矩形 → 按面板尺寸的百分比定位（叠加框与解码缩放无关） */
function boxStyle(rect: PixelRect, frame: { width: number; height: number }): CSSProperties {
  return {
    left: `${(rect.x / frame.width) * 100}%`,
    top: `${(rect.y / frame.height) * 100}%`,
    width: `${(rect.width / frame.width) * 100}%`,
    height: `${(rect.height / frame.height) * 100}%`,
  };
}

export function RecognizeShell() {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [deck, setDeck] = useState<RecognizedDeck | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // 引擎在识别开始时锁定；YOLO 失败自动回退投影时展示 fallbackNote（投影是默认，不回退不提示）
  const [engine, setEngine] = useState<RecognizeEngine>("projection");
  const [fellBack, setFellBack] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  // 卡片库给确认表提供卡名与替换搜索；用户决定按 deck.cells 下标记录，喂新截图时清空
  const { state: catalogState, retry: retryCatalog } = useCatalog();
  const [overrides, setOverrides] = useState<ConfirmOverrides>(() => new Map());
  const pick = useCallback((cellIndex: number, cardId: number) => {
    setOverrides((prev) => {
      const next = new Map(prev);
      next.set(cellIndex, cardId);
      return next;
    });
  }, []);
  // 卡详情面板：点确认表的行打开；候选换选后收起候选区、保留卡详情
  const [selected, setSelected] = useState<CardDetailSelection | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  // 未识别格没有卡号开详情：图上点它只做定位高亮（高亮来源二选一：详情选择 / 纯格位聚焦）
  const [cellFocus, setCellFocus] = useState<number | null>(null);
  // 任何点选（表格缩略图 / 详情面板候选 / 搜索替换）都顺手打开所选卡的详情面板
  const pickAndShow = useCallback(
    (cellIndex: number, cardId: number) => {
      pick(cellIndex, cardId);
      setCellFocus(null);
      setSelected({ cardId });
    },
    [pick],
  );
  // 图上点格：确认 / 候选格开详情（候选带格位供就地换选），未识别格只定位高亮
  const selectCell = useCallback(
    (cellIndex: number) => {
      if (deck === null) return;
      const result = deck.cells[cellIndex]?.result;
      if (result === undefined) return;
      if (result.tier === "confirmed") {
        setCellFocus(null);
        setSelected({ cardId: result.cardId, artId: result.artId });
      } else if (result.tier === "candidates") {
        setCellFocus(null);
        setSelected({
          cardId: result.candidates[0].cardId,
          artId: result.candidates[0].artId,
          cellIndex,
          candidates: result.candidates,
        });
      } else {
        setSelected(null);
        setCellFocus(cellIndex);
      }
    },
    [deck],
  );
  // 图侧高亮集合：详情选择按卡聚合格 / 纯聚焦按单格；点关闭时两路都清
  const highlight = useMemo<ReadonlySet<number>>(() => {
    if (deck === null) return new Set();
    if (selected !== null) return highlightCellIndexes(deck, overrides, selected);
    if (cellFocus !== null) return new Set([cellFocus]);
    return new Set();
  }, [deck, overrides, selected, cellFocus]);
  const closeDetail = useCallback(() => {
    setSelected(null);
    setCellFocus(null);
  }, []);
  // 详情面板随点选更新：把它滚进可视区，方便对照刚点的行
  useEffect(() => {
    if (selected !== null) detailRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  const confirm = useMemo(() => (deck ? buildConfirmTable(deck, overrides) : null), [deck, overrides]);
  const { store } = useDecks();
  const router = useRouter();

  const revokePreview = useCallback(() => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  }, []);

  useEffect(() => revokePreview, [revokePreview]);

  // 导入编辑器：已定卡行展开成三区数组，新建当前卡组并跳转（候选 / 未识别格不进卡组）
  const importToEditor = useCallback(() => {
    if (!confirm) return;
    store.importDeck(zonesFromConfirmTable(confirm), strings.recognize.deckName);
    router.push("/editor");
  }, [confirm, store, router]);

  // 重新识别：整个流程回到初始态（清掉识别结果、用户决定、详情面板、图侧高亮、预览与回退提示）
  const restart = useCallback(() => {
    revokePreview();
    setPreviewUrl(null);
    setDeck(null);
    setOverrides(new Map());
    setSelected(null);
    setCellFocus(null);
    setFellBack(false);
    setPhase({ kind: "idle" });
  }, [revokePreview]);

  const run = useCallback(
    async (blob: Blob) => {
      if (!blob.type.startsWith("image/")) {
        setPhase({ kind: "error", text: strings.recognize.errorNonImage });
        return;
      }
      revokePreview();
      setPreviewUrl(null);
      setDeck(null);
      setOverrides(new Map());
      setSelected(null);
      setCellFocus(null);
      setFellBack(false);
      setPhase({ kind: "working", done: 0, total: 0 });
      try {
        // YOLO 失败自动回退投影（decode 失败不回退——换引擎也一样解不开）
        const { deck: recognized, fallback } = await recognizeDeckWithFallback({
          blob,
          engine,
          onProgress: (done, total) => setPhase({ kind: "working", done, total }),
        });
        setFellBack(fallback !== null);
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreviewUrl(url);
        setDeck(recognized);
        setPhase({ kind: "done" });
      } catch (cause) {
        revokePreview();
        const text =
          cause instanceof RecognizeError ? failureText(cause.reason) : strings.recognize.errorGeneric;
        setPhase({ kind: "error", text });
      }
    },
    [engine, revokePreview],
  );

  // 粘贴：只在剪贴板里真有图片时拦截，纯文本粘贴不干扰
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        event.preventDefault();
        void run(file);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [run]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      {/* 识别完成前页面保持窄栏；对照布局只在完成阶段铺满两栏 */}
      <header className="mx-auto w-full max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.recognize.title}</h1>
        <p className="mt-2 text-sm leading-6 text-muted">{strings.recognize.lead}</p>
      </header>

      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = [...event.dataTransfer.files].find((f) => f.type.startsWith("image/"));
          if (file) void run(file);
          else setPhase({ kind: "error", text: strings.recognize.errorNonImage });
        }}
        className={
          "mx-auto w-full max-w-3xl rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors " +
          (dragging ? "border-accent bg-accent-soft" : "border-line bg-surface")
        }
      >
        <p className="text-sm text-muted">{dragging ? strings.recognize.dropActive : strings.recognize.dropHint}</p>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          className="mt-4 rounded-lg border border-line bg-surface px-4 py-2 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
        >
          {strings.recognize.inputLabel}
        </button>
        {/* 引擎单选：投影默认（隐私最好）；识别进行中锁定，避免中途换引擎造成状态歧义 */}
        <fieldset className="mx-auto mt-5 grid w-full max-w-md gap-2 sm:grid-cols-2" disabled={phase.kind === "working"}>
          <legend className="sr-only">{strings.recognize.engineLabel}</legend>
          {(
            [
              ["projection", strings.recognize.engineProjection, strings.recognize.engineProjectionHint],
              ["yolo", strings.recognize.engineYolo, strings.recognize.engineYoloHint],
            ] as const
          ).map(([value, label, hint]) => (
            <label
              key={value}
              className={
                "flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 text-left transition-colors " +
                (engine === value ? "border-accent bg-accent-soft" : "border-line bg-surface hover:border-accent")
              }
            >
              <input
                type="radio"
                name="recognize-engine"
                checked={engine === value}
                onChange={() => setEngine(value)}
                className="mt-0.5 accent-accent"
              />
              <span>
                <span className="block text-sm font-medium text-ink">{label}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="mt-3 text-xs text-muted">
          {engine === "projection" ? strings.recognize.privacyNote : strings.recognize.privacyNoteYolo}
        </p>
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void run(file);
            event.target.value = "";
          }}
        />
      </div>

      {phase.kind === "working" ? (
        <section
          aria-label={strings.recognize.title}
          className="mx-auto w-full max-w-3xl rounded-2xl border border-line bg-surface px-4 py-6"
        >
          <p role="status" className="text-center text-sm text-muted">
            {phase.total === 0
              ? strings.recognize.detecting
              : strings.recognize.progress(phase.done, phase.total)}
          </p>
          {phase.total > 0 ? (
            <div
              aria-hidden="true"
              className="mx-auto mt-3 h-1.5 w-64 overflow-hidden rounded-full bg-sunken"
            >
              <div
                className="h-full rounded-full bg-accent transition-[width]"
                style={{ width: `${Math.round((phase.done / phase.total) * 100)}%` }}
              />
            </div>
          ) : null}
        </section>
      ) : null}

      {phase.kind === "error" ? (
        <section
          role="alert"
          className="mx-auto w-full max-w-3xl rounded-2xl border border-line bg-surface px-4 py-6 text-center"
        >
          <p className="text-sm font-semibold text-ink">{strings.recognize.errorTitle}</p>
          <p className="mt-2 text-sm leading-6 text-muted">{phase.text}</p>
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="mt-4 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
          >
            {strings.recognize.reset}
          </button>
        </section>
      ) : null}

      {phase.kind === "done" && deck && previewUrl && confirm ? (
        <section aria-label={strings.recognize.doneTitle} className="flex flex-col gap-4">
          <div className="rounded-2xl border border-line bg-surface px-4 py-4">
            <p className="text-sm font-semibold text-ink">
              {strings.recognize.doneTitle}
              <span className="ml-2 font-normal text-muted">
                {strings.recognize.slotsLine(deck.cells.length, deck.slots.length)}
              </span>
            </p>
            {/* 摘要与张数从确认表实时来：点选 / 替换一格立即反映，不需要等导入 */}
            <p className="mt-1 text-sm text-muted">
              {strings.recognize.summaryLine(
                confirm.tiers.confirmed,
                confirm.tiers.candidates,
                confirm.tiers.unrecognized,
              )}
              <span className="ml-2">
                {strings.deck.main} {strings.common.cardsCount(confirm.totals.main)} · {strings.deck.extra}{" "}
                {strings.common.cardsCount(confirm.totals.extra)}
              </span>
            </p>
            {fellBack ? <p className="mt-1 text-sm text-muted">{strings.recognize.fallbackNote}</p> : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={importToEditor}
                className="rounded-lg border border-accent bg-accent-soft px-3 py-1.5 text-sm font-semibold text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.recognize.importToEditor}
              </button>
              <button
                type="button"
                onClick={restart}
                className="rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
              >
                {strings.recognize.restart}
              </button>
              <Link
                href="/import-to-game"
                className="text-sm text-accent underline-offset-2 transition-colors hover:underline"
              >
                {strings.share.viewImportGuide}
              </Link>
            </div>
          </div>
          {/* 卡详情面板：全宽放在摘要卡与对照区之间，点选即更新（不用去右栏里找） */}
          {selected !== null && catalogState.status === "ready" ? (
            <div ref={detailRef}>
              <CardDetail
                selection={selected}
                catalog={catalogState.catalog}
                onClose={closeDetail}
                onPick={pickAndShow}
              />
            </div>
          ) : null}
          {/* 左图右表对照：左栏原图（超高时面板内滚动），右栏确认结果独立滚动，逐格核对用。
              断点取 sm：对比场景常在半屏窗口（600–1000px）使用，等不到 lg */}
          <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
            <figure className="overflow-y-auto rounded-2xl border border-line bg-surface sm:max-h-[calc(100vh-2rem)]">
              {/* 内层 relative 让叠加框按图片完整尺寸定位：外层是滚动容器时 inset-0 只锚定可视区 */}
              <div className="relative">
                {/* alt 用中性描述：识别成功前页面不知道截图内容 */}
                <img src={previewUrl} alt={strings.recognize.previewAlt} className="block w-full" />
                {/* 叠加层：空槽虚线纯装饰不拦点击；卡格是按钮——点格开详情（双向联动的高亮见 highlight） */}
                <div className="absolute inset-0">
                  {deck.slots
                    .filter((slot) => slot.empty)
                    .map((slot) => (
                      <div
                        key={`${slot.zone}-${slot.row}-${slot.column}`}
                        aria-hidden="true"
                        className="pointer-events-none absolute rounded-[3px] border border-dashed border-muted/70"
                        style={boxStyle(slot.rect, deck)}
                      />
                    ))}
                  {deck.cells.map((cell, cellIndex) => (
                    <button
                      key={`${cell.zone}-${cell.row}-${cell.column}`}
                      type="button"
                      title={strings.recognize.cellHint}
                      aria-label={strings.recognize.cellLabel(cell.zone, cell.row + 1, cell.column + 1)}
                      onClick={() => selectCell(cellIndex)}
                      className={
                        "absolute rounded-[3px] border outline-accent transition-colors " +
                        (highlight.has(cellIndex)
                          ? "border-2 border-warn bg-warn/15"
                          : "border-accent hover:bg-accent/20")
                      }
                      style={boxStyle(cell.rect, deck)}
                    />
                  ))}
                </div>
              </div>
              <figcaption className="mt-2 border-t border-line px-3 py-2 text-xs text-muted">
                {strings.recognize.previewHint}
              </figcaption>
            </figure>
            <div className="flex flex-col gap-4 sm:max-h-[calc(100vh-2rem)] sm:overflow-y-auto sm:pr-1">
              {catalogState.status === "loading" ? (
                <p
                  role="status"
                  className="rounded-2xl border border-line bg-surface px-4 py-8 text-center text-sm text-muted"
                >
                  {strings.catalog.loading}
                </p>
              ) : catalogState.status === "error" ? (
                <div className="rounded-2xl border border-line bg-surface px-4 py-8 text-center">
                  <p className="text-sm text-muted">{strings.catalog.loadFailed}</p>
                  <button
                    type="button"
                    onClick={retryCatalog}
                    className="mt-3 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
                  >
                    {strings.common.retry}
                  </button>
                </div>
              ) : (
                <ConfirmTable
                  table={confirm}
                  catalog={catalogState.catalog}
                  onPick={pickAndShow}
                  selected={selected}
                  onSelect={setSelected}
                />
              )}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
