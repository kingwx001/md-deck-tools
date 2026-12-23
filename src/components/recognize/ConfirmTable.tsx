"use client";

// 结果确认表（3.3）：主 / 额外两个分区逐卡展示（缩略图 / 卡名 / 份数 / 档位徽标）。
// 候选格给前 5 缩略图点选；未识别格复用卡片搜索面板的「输入即搜、点选即换」交互，
// 并按区过滤卡池——主区放不了额外卡组的卡，反之亦然（编辑器校验前先给对选项）。
// 聚合与覆盖语义在 lib/recognize/confirm.ts（node --test 覆盖），本组件只负责渲染。
import { useMemo, useState } from "react";
import { cardDisplayName } from "../../lib/catalog/name.ts";
import { searchCards } from "../../lib/catalog/search.ts";
import type { Catalog } from "../../lib/catalog/load.ts";
import type { CatalogCard } from "../../lib/catalog/types.ts";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";
import { CardImage } from "../cards/CardImage.tsx";
import {
  type ConfirmRow,
  type ConfirmTable as ConfirmTableData,
  type ConfirmZoneTable,
} from "../../lib/recognize/confirm.ts";
import type { ZoneId } from "../../lib/recognize/layout.ts";
import type { CardDetailSelection } from "./CardDetail.tsx";

/** 显示名；卡号不在卡片库里时回退成卡号本身（索引与卡片库同源，正常不会发生） */
function cardName(catalog: Catalog, cardId: number): string {
  const card = catalog.cardsById.get(cardId);
  return card ? cardDisplayName(card) : `${strings.card.cardId} ${cardId}`;
}

/** 档位徽标：已定的（机器确认 / 用户手选）用强调色，待处理的用灰 */
function TierBadge({ resolved, text }: { resolved: boolean; text: string }) {
  return (
    <span
      className={
        "inline-block shrink-0 rounded px-1.5 py-0.5 text-[10px] leading-tight " +
        (resolved ? "bg-accent-soft text-accent" : "bg-sunken text-muted")
      }
    >
      {text}
    </span>
  );
}

function rowKey(row: ConfirmRow): string {
  if (row.kind === "card") return `card-${row.cardId}`;
  return row.kind === "candidates" ? `candidates-${row.cellIndex}` : `unrecognized-${row.cellIndex}`;
}

/** 替换选项按区过滤：主区不能放额外卡（融合 / 同调 / 超量 / 连接），额外区只能放额外卡 */
function replacementItems(
  catalog: Catalog,
  query: string,
  zone: ZoneId,
): { items: readonly CatalogCard[]; truncated: boolean } {
  const found = searchCards(catalog, query, { limit: 60 });
  const filtered = found.items.filter((card) => (zone === "extra" ? card.extra : !card.extra));
  return { items: filtered.slice(0, 6), truncated: filtered.length > 6 };
}

function ReplaceOption({
  card,
  cellIndex,
  onPick,
}: {
  card: CatalogCard;
  cellIndex: number;
  onPick: (cellIndex: number, cardId: number) => void;
}) {
  const name = cardDisplayName(card);
  return (
    <li className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
      <div className="w-[62px] shrink-0">
        <CardImage cardId={card.id} alt={strings.card.imageAlt(name)} size="thumb" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink">{name}</p>
        <p className="mt-0.5 truncate text-xs text-muted">
          {strings.card.cardId} {card.id} · {card.type}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onPick(cellIndex, card.id)}
        className="shrink-0 rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium text-accent outline-accent transition-colors hover:border-accent"
      >
        {strings.recognize.replacePick}
      </button>
    </li>
  );
}

/** 未识别格：搜索框 + 前 6 个替换选项（与卡片搜索面板同一交互，紧凑版） */
function UnrecognizedRow({
  cellIndex,
  zone,
  catalog,
  onPick,
}: {
  cellIndex: number;
  zone: ZoneId;
  catalog: Catalog;
  onPick: (cellIndex: number, cardId: number) => void;
}) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => replacementItems(catalog, query, zone), [catalog, query, zone]);
  const hasQuery = query.trim() !== "";
  return (
    <li className="rounded-xl border border-line px-3 py-2">
      <div className="flex items-center gap-2">
        <TierBadge resolved={false} text={strings.recognize.badgeUnrecognized} />
        <span className="text-sm text-muted">{strings.recognize.replacePrompt}</span>
      </div>
      <input
        type="search"
        value={query}
        aria-label={strings.recognize.replacePrompt}
        placeholder={strings.catalog.searchPlaceholder}
        onChange={(event) => setQuery(event.target.value)}
        className="mt-2 w-full rounded-xl border border-line bg-sunken px-3 py-2 text-sm text-ink outline-accent placeholder:text-muted"
      />
      {hasQuery && results.items.length === 0 ? (
        <p role="status" className="mt-2 text-sm text-muted">
          {strings.catalog.noResults}
        </p>
      ) : null}
      {results.items.length > 0 ? (
        <ul role="list" className="mt-2 flex flex-col gap-2">
          {results.items.map((card) => (
            <ReplaceOption key={card.id} card={card} cellIndex={cellIndex} onPick={onPick} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ConfirmRowItem({
  row,
  zone,
  catalog,
  onPick,
  selected,
  onSelect,
}: {
  row: ConfirmRow;
  zone: ZoneId;
  catalog: Catalog;
  onPick: (cellIndex: number, cardId: number) => void;
  selected: CardDetailSelection | null;
  onSelect: (selection: CardDetailSelection) => void;
}) {
  if (row.kind === "card") {
    const name = cardName(catalog, row.cardId);
    // 详情面板的选中态：确认卡行只按卡号对（不带格位）
    const isSelected = selected !== null && selected.cellIndex === undefined && selected.cardId === row.cardId;
    return (
      <li>
        <button
          type="button"
          onClick={() => onSelect({ cardId: row.cardId, artId: row.artId })}
          aria-pressed={isSelected}
          className={
            "flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left outline-accent transition-colors " +
            (isSelected ? "border-accent" : "border-line")
          }
        >
          <div className="w-[62px] shrink-0">
            <CardImage cardId={row.cardId} artId={row.artId} alt={strings.card.imageAlt(name)} size="thumb" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-ink">{name}</p>
            <p className="mt-0.5 text-xs text-muted">
              {strings.card.cardId} {row.cardId}
            </p>
          </div>
          <span className="shrink-0 rounded bg-sunken px-1.5 py-0.5 text-xs font-semibold text-ink">
            ×{row.count}
          </span>
          <TierBadge
            resolved
            text={row.picked ? strings.recognize.badgePicked : strings.recognize.badgeConfirmed}
          />
          <span className="shrink-0 text-xs text-muted">{strings.recognize.detailShow}</span>
        </button>
      </li>
    );
  }
  if (row.kind === "candidates") {
    // 详情面板的选中态：候选行按格位对
    const isSelected = selected !== null && selected.cellIndex === row.cellIndex;
    return (
      <li className={"rounded-xl border px-3 py-2 transition-colors " + (isSelected ? "border-accent" : "border-line")}>
        <button
          type="button"
          onClick={() =>
            onSelect({
              cardId: row.candidates[0].cardId,
              artId: row.candidates[0].artId,
              cellIndex: row.cellIndex,
              candidates: row.candidates,
            })
          }
          aria-pressed={isSelected}
          className="flex w-full items-center gap-2 text-left outline-accent"
        >
          <TierBadge resolved={false} text={strings.recognize.badgeCandidates} />
          <span className="text-sm text-muted">{strings.recognize.candidatesPrompt}</span>
          <span className="ml-auto shrink-0 text-xs text-muted">{strings.recognize.detailShow}</span>
        </button>
        <div className="mt-2 flex flex-wrap gap-2">
          {row.candidates.map((candidate) => {
            const name = cardName(catalog, candidate.cardId);
            return (
              <button
                key={candidate.cardId}
                type="button"
                aria-label={name}
                title={name}
                onClick={() => onPick(row.cellIndex, candidate.cardId)}
                className="w-[62px] rounded-lg border border-line bg-surface p-1 outline-accent transition-colors hover:border-accent"
              >
                <CardImage cardId={candidate.cardId} artId={candidate.artId} alt={strings.card.imageAlt(name)} size="thumb" />
              </button>
            );
          })}
        </div>
      </li>
    );
  }
  return <UnrecognizedRow cellIndex={row.cellIndex} zone={zone} catalog={catalog} onPick={onPick} />;
}

function ZoneSection({
  zoneTable,
  catalog,
  onPick,
  selected,
  onSelect,
}: {
  zoneTable: ConfirmZoneTable;
  catalog: Catalog;
  onPick: (cellIndex: number, cardId: number) => void;
  selected: CardDetailSelection | null;
  onSelect: (selection: CardDetailSelection) => void;
}) {
  const zoneLabel = zoneTable.zone === "main" ? strings.deck.main : strings.deck.extra;
  return (
    <section
      aria-label={`${strings.recognize.confirmTitle} · ${zoneLabel}`}
      className="rounded-2xl border border-line bg-surface p-4"
    >
      <h2 className="text-sm font-semibold text-ink">
        {zoneLabel}
        <span className="ml-2 font-normal text-muted">
          {strings.common.cardsCount(zoneTable.assigned)}
        </span>
      </h2>
      {zoneTable.rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{strings.recognize.zoneEmpty}</p>
      ) : (
        <ul role="list" className="mt-3 flex flex-col gap-2">
          {zoneTable.rows.map((row) => (
            <ConfirmRowItem
              key={rowKey(row)}
              row={row}
              zone={zoneTable.zone}
              catalog={catalog}
              onPick={onPick}
              selected={selected}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ConfirmTable({
  table,
  catalog,
  onPick,
  selected,
  onSelect,
}: {
  table: ConfirmTableData;
  catalog: Catalog;
  onPick: (cellIndex: number, cardId: number) => void;
  selected: CardDetailSelection | null;
  onSelect: (selection: CardDetailSelection) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ZoneSection zoneTable={table.zones.main} catalog={catalog} onPick={onPick} selected={selected} onSelect={onSelect} />
      <ZoneSection zoneTable={table.zones.extra} catalog={catalog} onPick={onPick} selected={selected} onSelect={onSelect} />
    </div>
  );
}
