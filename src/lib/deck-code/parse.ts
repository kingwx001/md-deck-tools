// Konami 官方卡牌库页面解析：搜索结果页（deck_search.action）与卡组详情页（member_deck.action）。
// 结构锚点来自 2026-12-22 实机抓样（样例码 7mk9ygn / 09tquak，固化为 testdata/*.html）：
// - 结果行：<a class="inside" href="...member_deck.action?...&cgid=<32位hex>&dno=<n>...">，
//   行内 <span class="name">卡组名</span>（详情页正文没有卡组名，名字只能从这里取）
// - 查无此码：页面含「該当データがありません。」（包在 <div class="no_data"> 内）
// - 详情页分区：<div id="detailtext_main"> / <div id="detailtext_ext"> / <div id="detailtext_side">
//   （注意额外区的 id 是 ext 不是 extra），侧区结束边界为 <div id="deck_image">
//   （画像视图，其后不再有卡行）
// - 卡行 <div class="t_row">：每行一张卡，cid 在 <input type="hidden" class="cid" value="...">
//   两种实测模板：折叠行（当前线上，09tquak 样本）唯一卡一行，
//   张数在行尾 <div class="cards_num_set"><span>N</span></div>；
//   逐副本行（7mk9ygn 样本）每行恰好一张、无 cards_num_set（按 1 计）。
//   区内没有 t_row 时回退按裸 cid 出现次数收集（与旧解析行为兼容）。

export type SearchPageParse =
  | { kind: "hit"; cgid: string; dno: string; name: string | null }
  | { kind: "not-found" }
  | { kind: "unparsable" };

export type DetailPageParse =
  | { kind: "ok"; main: number[]; extra: number[]; side: number[] }
  | { kind: "unparsable" };

/**
 * 解析 deck_search.action 结果页：查无此码 / 首条结果的 cgid + dno + 卡组名。
 */
export function parseSearchPage(html: string): SearchPageParse {
  if (html.includes("該当データがありません")) return { kind: "not-found" };
  const hrefMatch = html.match(/href="([^"]*member_deck\.action\?[^"]*)"/);
  if (!hrefMatch) return { kind: "unparsable" };
  const href = hrefMatch[1];
  const cgid = href.match(/[?&]cgid=([0-9a-fA-F]+)/)?.[1];
  const dno = href.match(/[?&]dno=(\d+)/)?.[1];
  if (!cgid || !dno) return { kind: "unparsable" };
  // 卡组名在结果行内部、href 之后；缺失或为空回退 null（上层用默认名）
  const name = html
    .slice(hrefMatch.index ?? 0)
    .match(/<span class="name">([^<]*)<\/span>/)?.[1]
    ?.trim();
  return { kind: "hit", cgid, dno, name: name || null };
}

/**
 * 解析 member_deck.action 详情页：三区 cid（konami_id）列表，张数 = 同 cid 在列表中的出现次数。
 */
export function parseDetailPage(html: string): DetailPageParse {
  const idxMain = html.indexOf('id="detailtext_main"');
  const idxExtra = html.indexOf('id="detailtext_ext"');
  const idxSide = html.indexOf('id="detailtext_side"');
  const idxImage = html.indexOf('id="deck_image"');
  // 三区锚必须齐全且按 main → ext → side 顺序出现，否则视为结构改版
  if (
    idxMain < 0 ||
    idxExtra < 0 ||
    idxSide < 0 ||
    idxMain >= idxExtra ||
    idxExtra >= idxSide
  ) {
    return { kind: "unparsable" };
  }
  const sideEnd = idxImage > idxSide ? idxImage : html.length;
  return {
    kind: "ok",
    main: collectCids(html, idxMain, idxExtra),
    extra: collectCids(html, idxExtra, idxSide),
    side: collectCids(html, idxSide, sideEnd),
  };
}

const CID_RE = /<input[^>]*class="cid"[^>]*value="(\d+)"/;
const COPIES_RE = /cards_num_set">\s*<span>(\d+)<\/span>/;

/** 收集一个区内的卡：逐 t_row 行取 cid 与张数并按张数展开 */
function collectCids(html: string, from: number, to: number): number[] {
  const section = html.slice(from, to);
  const rows = section.split('<div class="t_row').slice(1);
  if (rows.length === 0) {
    // 没有 t_row 的页面（旧模板变体）：回退按裸 cid 出现次数收集
    return [...section.matchAll(new RegExp(CID_RE.source, "g"))].map((m) => Number(m[1]));
  }
  const out: number[] = [];
  for (const row of rows) {
    const cid = row.match(CID_RE)?.[1];
    if (cid === undefined) continue;
    // 行尾 cards_num_set 是张数；逐副本模板没有该标记，按 1 计
    const copies = Number(row.match(COPIES_RE)?.[1] ?? 1);
    for (let i = 0; i < copies; i += 1) out.push(Number(cid));
  }
  return out;
}
