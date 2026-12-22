## Context

`/deck?code=` 参数解析（s > d > code 优先级）与占位页已就位（deck-sharing spec），导航与首页挂有「卡组码查询」入口但无落地页。2026-12-22 调研已实机验证查询链：`GET https://www.db.yugioh-card.com/yugiohdb/deck_search.action?ope=1&sess=1&wname=MemberDeck&deck_code=<码>&request_locale=ja` 无需登录返回结果页，结果行含 `member_deck.action?...&cgid=<32位hex>&dno=<n>` 链接；详情页按 メインデッキ / エクストラデッキ / サイドデッキ 分区列出卡片，卡片链接形如 `card_search.action?ope=2&cid=<konami_id>`；查无此码返回「該当データがありません。」。本站卡片库的 `CatalogCard.konamiId` 与该 cid 同源，可客户端映射回卡号展示。

约束：不用测试框架（node --test）；TS 可擦除语法；src/app、src/components、src/hooks 不书写 CJK 文案（经 strings）；相对导入带 `.ts` 后缀；截图识别与编解码在浏览器端的既有立场不受影响（查询代理本身就在服务端，与分享 API 同级）。

## Goals / Non-Goals

Goals：
- 拿到官方卡组码 → 在本站看到卡组内容并可带入编辑器 / 导出 YDK / YDKE。
- 对官方库低影响：缓存 + 限流 + 失败降级外链。
- `/deck?code=` 与 `/deck-code` 共用同一代理与展示组件。

Non-Goals：
- 不做生成（向 Konami 登记卡组）；不做查询结果持久化；不做全 OCG cid↔卡号映射；不做多语言页面结构兼容（锁定 `request_locale=ja`）。

## Decisions

### D1. 分层：纯逻辑与 I/O 分离，全部可注入 fetch 测试
- `src/lib/deck-code/normalize.ts`：输入归一化（纯函数）。
- `src/lib/deck-code/parse.ts`：官方库 HTML 解析（纯函数，吃字符串吐结构）。
- `src/lib/deck-code/lookup-server.ts`：服务端两跳查询链（`deck_search.action` → `member_deck.action`），注入 `fetch` 供 node --test。
- `src/lib/deck-code/api-client.ts`：客户端封装（仿 `src/lib/share/api-client.ts` 的 Result 风格）。
- Route Handler 只是薄壳（编排在 `src/server/services/deck-code.ts`）：归一化校验 → 缓存命中（不回源、不计限流）→ 限流（仅针对回源查询）→ 查询链 → 错误映射。
- 备选（否决）：把解析放客户端直接请求官方库——跨域不可行且把 ToS 压力转嫁给用户浏览器；放服务端才能统一缓存与限流。

### D2. 解析策略：锁 ja locale，按分区标题切段 + cid 链接正则
- 结果页：取第一条 `member_deck.action` 链接中的 `cgid`、`dno`（页面出现「該当データがありません。」则判 not-found）。
- 详情页：以 `id="detailtext_main/ext/side"` 锚切三段，段内收集 `<input type="hidden" class="cid" value="<konami_id>">`（实机确认列表视图每卡行一个，`deck_image` 之后不再出现），张数 = 同 cid 出现次数。
- 卡组名以实机页面为准（实现期抓真实样例确定元素，样例固化为 testdata HTML 供测试）。
- 备选（否决）：结构化解析 DOM——不引依赖的条件下正则足够且更抗小改版；失败统一归 upstream 错误。

### D3. 错误语义与状态码映射
| 情形 | 状态码 | reason |
|---|---|---|
| 码不合法（归一化后非 6–12 位字母数字） | 400 | `invalid` |
| 官方库查无此码 | 404 | `not-found` |
| 上游不可达 / 非 200 / 结构解析失败 | 502 | `upstream` |
| 超出限流窗口 | 429 | `rate-limited` |

响应体走全站统一格式：成功 `{ data: { code, name, main, extra, side } }`（konami_id 数组，张数即元素个数）；失败 `{ error: { code, message } }`，code 取上表 reason。

### D4. 缓存与限流：进程内 Map，不进数据库
- 缓存：`Map<code, { result, expiresAt }>`，TTL 10 分钟，容量上限 300（满则淘汰最旧）；命中缓存不回源。
- 限流：按 `x-forwarded-for` 首个 IP 固定窗口（20 次 / 分钟），超限 429；窗口逻辑抽纯函数测试。
- 备选（否决）：存 PostgreSQL——多一次 schema 迁移与读写路径，低量代理场景收益为负；重启丢缓存可接受。

### D5. cid → 卡号映射在客户端做，未命中以未知卡回退
- 客户端对 `catalog.cards` 做一次 `konamiId → cardId` 索引（useMemo），结果区按本站卡片库展示（图 / 名 / 禁限）。
- 超出 MD 卡池的 cid（Neuron 纸牌卡组可能带入）以未知卡回退展示与计数，不判错、不阻断导出（YDK 中未知卡号无法还原，导出按钮对含未知卡的卡组保持可用但校验面板给「不在 MD 卡池」提示）。

### D6. 展示复用：抽出 DeckReadOnlyView，`/deck?code=` 直达复用只读查看页
- 把 DeckViewer 查询成功后的展示段（名称 + 只读徽标 + 三按钮 + 校验面板 + 三区网格）抽成 `src/components/deck/DeckReadOnlyView.tsx`，DeckViewer 的 s / d 分支与查询成功态共用。
- DeckViewer code 分支改为自动查询：成功 → DeckReadOnlyView；加载 → 加载态；not-found / upstream / rate-limited → 错误态 + 重试 + 官方库降级外链 + `/deck-code` 入口。
- `/deck-code` 页（`src/components/deck-code/DeckCodeLookup.tsx`）：输入框 + 查询按钮 + 归一化前置校验 + 状态机渲染；成功态 = DeckReadOnlyView + 来源标注；页面常驻「不提供生成」说明与指南入口。
- 备选（否决）：`/deck?code=` 302 到 `/deck-code?code=`——丢掉与 s / d 一致的直达查看体验，链接语义变味。

### D7. 输入归一化规则
trim → 小写 → 若含 `code=` / `deck_code=` 取该参数值 → 否则取整串 → 校验 `^[a-z0-9]{6,12}$`（官方主流 7 位，历史存在 6 位码）。不支持就从自由文本里「猜」码（没有可靠边界，宁可不认）。

## Risks / Trade-offs

- [Konami 给 GET 搜索强制 ytkn 令牌] → 整链 502；UI 预置官方库同码搜索页外链降级（用户自己浏览器打开不受影响），错误文案说明可走官方渠道。
- [官方页面改版导致解析失败] → 统一归 upstream 502，不静默出错表；解析正则只在结构级（链接与标题）锚定。
- [ToS 禁止未经同意抓取] → 定位为低量代理：TTL 缓存 + IP 限流 + 结果区标注数据来源 Konami 官方卡牌库；无批量导出接口。
- [查询结果含非 MD 卡] → 未知卡回退展示（D5），校验面板如实报「不在 MD 卡池」。
- [进程内缓存在多实例部署下不共享] → 当前单实例 docker 部署，成立；多实例时再评估外部缓存。

## Migration Plan

纯增量：新页面 / 新 API / code 分支从占位改直达。回滚 = revert 提交。无 schema 迁移、无数据管线重跑。

## Open Questions

- 卡组名在详情页的具体元素与是否必有：实现期实机抓样例（仓库既有样例码 `7mk9ygn`）确定，缺失时回退默认名。
