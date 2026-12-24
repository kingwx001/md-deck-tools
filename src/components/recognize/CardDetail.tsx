"use client";

// 卡详情面板（识别页功能增强）：点确认表的确认 / 候选行展开——大卡图（简中原画）、显示名 / 英文名 / 类型 / 稀有度、
// 类别徽标（怪兽・效果 / 永续陷阱）、种族・属性・星级与攻守（龙/炎 ★8 3000/2500）、
// 禁限警告条（禁 0 红、限 1 / 准限 2 琥珀）、完整简中卡文；候选格再带「候选匹配」缩略图区就地换选。
// 卡文来自 card-texts.json、卡面数值来自 card-stats.json（都数 MB，不进首屏），面板打开时才懒加载；
// 卡文失败给重试，数值失败静默（只少一行徽标文案）；请求与解析在 lib/catalog，本组件只管渲染与状态。
import { useCallback, useEffect, useState } from "react";
import { loadCardStats, type CardStats } from "../../lib/catalog/card-stats.ts";
import { loadCardTexts, type CardTexts } from "../../lib/catalog/card-texts.ts";
import type { Catalog } from "../../lib/catalog/load.ts";
import { cardDisplayName } from "../../lib/catalog/name.ts";
import { categoryChips, describeCardStats } from "../../lib/catalog/stat-labels.ts";
import type { BanlistLimit } from "../../lib/catalog/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import type { MatchCandidate } from "../../lib/recognize/match.ts";
import { CardImage } from "../cards/CardImage.tsx";

/** 详情面板的选中来源：确认卡行只带卡号；候选格再带格位与候选列表（供面板里就地换选） */
export type CardDetailSelection = {
  cardId: number;
  /** 变体卡图 id（数字 = YGOPRODeck image id，字符串 = MDM 补充异画）：确认档命中变体时带上，大图直接显示那张画；主图或手选不带 */
  artId?: number | string | null;
  /** 候选格才带：面板据此展示「候选匹配」区 */
  cellIndex?: number;
  candidates?: readonly MatchCandidate[];
};

/** 禁限条：禁 0 用红（这张卡进不了正式卡组，多半是识别错了），限 1 / 准限 2 用琥珀 */
function BanlistBar({ limit }: { limit: BanlistLimit }) {
  const [text, tone] =
    limit === 0
      ? [strings.recognize.detailBanForbidden, "danger"]
      : limit === 1
        ? [strings.recognize.detailBanLimited, "warn"]
        : [strings.recognize.detailBanSemiLimited, "warn"];
  return (
    <p
      className={
        "mt-3 rounded-xl border px-3 py-2 text-sm font-medium " +
        (tone === "danger" ? "border-danger bg-danger-soft text-danger" : "border-warn bg-warn-soft text-warn")
      }
    >
      <span aria-hidden="true" className="mr-1">
        ⚠
      </span>
      {text}
    </p>
  );
}

type TextState = { status: "loading" } | { status: "ready"; texts: CardTexts } | { status: "error" };

/** 卡文懒加载：面板挂载即请求（模块级缓存让后续打开直接命中）；失败给重试按钮 */
function useCardTexts(): [TextState, () => void] {
  const [state, setState] = useState<TextState>({ status: "loading" });
  const load = useCallback(() => {
    let cancelled = false;
    loadCardTexts().then(
      (texts) => {
        if (!cancelled) setState({ status: "ready", texts });
      },
      () => {
        if (!cancelled) setState({ status: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    load();
  }, [load]);
  // 挂载时初始态已是 loading，直接请求；同步置 loading 只发生在重试按钮（事件处理器）
  useEffect(() => load(), [load]);
  return [state, retry];
}

type StatsState = { status: "loading" } | { status: "ready"; stats: CardStats } | { status: "error" };

/** 卡面数值懒加载：面板挂载即请求（模块级缓存让后续打开直接命中）；失败静默不显示数值行 */
function useCardStats(): StatsState {
  const [state, setState] = useState<StatsState>({ status: "loading" });
  useEffect(() => {
    let cancelled = false;
    loadCardStats().then(
      (stats) => {
        if (!cancelled) setState({ status: "ready", stats });
      },
      () => {
        if (!cancelled) setState({ status: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

export function CardDetail({
  selection,
  catalog,
  onClose,
  onPick,
}: {
  selection: CardDetailSelection;
  catalog: Catalog;
  onClose: () => void;
  /** 候选格才有：就地换选，换完调用方会收起候选区 */
  onPick?: (cellIndex: number, cardId: number) => void;
}) {
  const [textState, retryTexts] = useCardTexts();
  const statsState = useCardStats();
  const card = catalog.cardsById.get(selection.cardId);
  if (card === undefined) return null; // 索引与卡片库同源，正常不会发生
  const name = cardDisplayName(card);
  const limit = catalog.banlist.limits[String(selection.cardId)];
  const text = textState.status === "ready" ? textState.texts.get(selection.cardId) : undefined;
  const stats = statsState.status === "ready" ? statsState.stats.get(selection.cardId) : undefined;
  const chips = categoryChips(card.type);
  const description = stats !== undefined ? describeCardStats(card.type, stats) : null;
  // 候选区只在「候选格选中」时出现；先把换选回调算好，避免 JSX 回调里再做窄化
  const cellIndex = selection.cellIndex;
  const candidates = selection.candidates;
  const pickCandidate =
    cellIndex === undefined || onPick === undefined ? null : (cardId: number) => onPick(cellIndex, cardId);

  return (
    <section
      aria-label={strings.recognize.detailShow}
      className="relative rounded-2xl border border-accent bg-surface p-4"
    >
      <button
        type="button"
        aria-label={strings.recognize.detailClose}
        onClick={onClose}
        className="absolute right-3 top-3 rounded-lg border border-line bg-surface px-2 py-1 text-sm leading-none text-muted outline-accent transition-colors hover:border-accent hover:text-ink"
      >
        ✕
      </button>
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="w-44 shrink-0 self-start sm:w-52">
          <CardImage cardId={card.id} artId={selection.artId ?? null} alt={strings.card.imageAlt(name)} size="full" eager />
        </div>
        <div className="min-w-0 flex-1 pr-8 sm:pr-10">
          <h2 className="text-lg font-bold text-ink">{name}</h2>
          <p className="mt-1 text-xs leading-5 text-muted">
            {card.name} · {card.type}
            {card.md?.rarity !== null && card.md !== null ? ` · ${card.md.rarity}` : ""}
          </p>
          {selection.artId != null ? (
            <p className="mt-2">
              <span className="rounded-full border border-accent bg-accent-soft px-2 py-0.5 text-[11px] font-medium leading-4 text-accent">
                {strings.recognize.detailAltArt}
              </span>
            </p>
          ) : null}
          {chips.length > 0 ? (
            <p className="mt-2 flex flex-wrap gap-1.5">
              {chips.map((chip) => (
                <span
                  key={chip}
                  className="rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-medium leading-4 text-muted"
                >
                  {chip}
                </span>
              ))}
            </p>
          ) : null}
          {description !== null && (description.traits !== "" || description.atkDef !== null) ? (
            <p className="mt-1.5 text-xs font-medium leading-5 text-ink">
              {[description.traits, description.atkDef].filter((part) => part !== null && part !== "").join(" ")}
            </p>
          ) : null}
          <p className="mt-0.5 text-xs text-muted">
            {strings.card.cardId} {card.id}
            {card.konamiId !== null ? ` · ${strings.card.konamiId} ${card.konamiId}` : ""}
          </p>
          {limit !== undefined ? <BanlistBar limit={limit} /> : null}
          <div className="mt-3">
            {textState.status === "loading" ? (
              <p role="status" className="text-sm text-muted">
                {strings.recognize.detailTextLoading}
              </p>
            ) : textState.status === "error" ? (
              <div className="flex items-center gap-2">
                <p className="text-sm text-muted">{strings.recognize.detailTextFailed}</p>
                <button
                  type="button"
                  onClick={retryTexts}
                  className="rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
                >
                  {strings.common.retry}
                </button>
              </div>
            ) : text === undefined ? (
              <p className="text-sm text-muted">{strings.recognize.detailTextMissing}</p>
            ) : (
              <p className="whitespace-pre-wrap text-sm leading-6 text-ink">{text}</p>
            )}
          </div>
          {pickCandidate !== null && candidates && candidates.length > 0 ? (
            <div className="mt-4 border-t border-line pt-3">
              <h3 className="text-sm font-semibold text-ink">{strings.recognize.detailCandidatesTitle}</h3>
              <div className="mt-2 flex flex-wrap gap-2">
                {candidates.map((candidate) => {
                  const candidateCard = catalog.cardsById.get(candidate.cardId);
                  const candidateName = candidateCard
                    ? cardDisplayName(candidateCard)
                    : `${strings.card.cardId} ${candidate.cardId}`;
                  return (
                    <button
                      key={candidate.cardId}
                      type="button"
                      title={candidateName}
                      aria-label={candidateName}
                      onClick={() => pickCandidate(candidate.cardId)}
                      className={
                        "w-[62px] rounded-lg border bg-surface p-1 outline-accent transition-colors hover:border-accent " +
                        (candidate.cardId === selection.cardId ? "border-accent" : "border-line")
                      }
                    >
                      <CardImage cardId={candidate.cardId} artId={candidate.artId} alt={strings.card.imageAlt(candidateName)} size="thumb" />
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
