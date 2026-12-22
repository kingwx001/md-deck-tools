// 浏览器端调用卡组码查询 API（/api/deck-code）的封装；Result 风格，
// reason 与查询页状态机对齐（invalid / not-found / upstream / rate-limited）。
// 网络失败与非 JSON 响应统一归 upstream——UI 上同为「重试 + 官方库降级外链」。
import type { Catalog } from "../catalog/load.ts";
import type { Deck } from "../deck/types.ts";
import { strings } from "../i18n/strings.zh-CN.ts";
import type { DeckCodeLookupSuccess } from "./lookup-server.ts";

export type DeckCodeReason = "invalid" | "not-found" | "upstream" | "rate-limited";

export type DeckCodeClientResult =
  | { ok: true; deck: DeckCodeLookupSuccess }
  | { ok: false; reason: DeckCodeReason };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === "number");
}

export function parseDeckCodeSuccess(value: unknown): DeckCodeLookupSuccess | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.code !== "string" ||
    (typeof value.name !== "string" && value.name !== null) ||
    !isNumberArray(value.main) ||
    !isNumberArray(value.extra) ||
    !isNumberArray(value.side)
  ) {
    return null;
  }
  return {
    code: value.code,
    name: value.name,
    main: value.main,
    extra: value.extra,
    side: value.side,
  };
}

/**
 * 查询结果转只读展示用的 Deck：官方库 cid 经卡片库 konamiId → 本站卡号映射，
 * 未命中的 cid 原样保留走未知卡回退；无卡组名时回退默认名；id 固定，不进本地卡组存储。
 */
export function deckFromLookup(
  input: Pick<DeckCodeLookupSuccess, "name" | "main" | "extra" | "side">,
  catalog: Catalog,
): Deck {
  const toCardId = (cid: number): number => catalog.cardsByKonamiId.get(cid)?.id ?? cid;
  return {
    id: "readonly-view",
    name: input.name || strings.deck.defaultName,
    main: input.main.map(toCardId),
    extra: input.extra.map(toCardId),
    side: input.side.map(toCardId),
    updatedAt: 0,
  };
}

export async function fetchDeckByCode(
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DeckCodeClientResult> {
  let response: Response;
  try {
    response = await fetchImpl(`/api/deck-code?code=${encodeURIComponent(code)}`, {
      cache: "no-store",
    });
  } catch {
    return { ok: false, reason: "upstream" };
  }
  if (response.status === 400) return { ok: false, reason: "invalid" };
  if (response.status === 404) return { ok: false, reason: "not-found" };
  if (response.status === 429) return { ok: false, reason: "rate-limited" };
  if (!response.ok) return { ok: false, reason: "upstream" };
  try {
    const body: unknown = await response.json();
    const deck = parseDeckCodeSuccess(isRecord(body) ? body.data : null);
    return deck !== null ? { ok: true, deck } : { ok: false, reason: "upstream" };
  } catch {
    return { ok: false, reason: "upstream" };
  }
}
