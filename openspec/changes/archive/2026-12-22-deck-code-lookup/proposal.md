## Why

首页与导航早已挂出「卡组码查询」入口、`/deck?code=` 占位也已预留（deck-sharing spec），但查询本体一直未实现——用户拿到别人分享的官方卡组码后，本站没有任何办法看到对应卡组。2026-12-22 的调研实证了查询链可行且低风险：Konami 官方卡牌库的公开搜索（db.yugioh-card.com `deck_search.action`，无需登录）可按码检索，解析结果页与详情页即可还原三区卡表，且卡组码里的 cid 与本站卡片库的 `konamiId` 字段可直接对齐。生成侧维持不做（需向 Konami 私有接口登记，随版本更新失效且违反官方条款）。

## What Changes

- 新增 `/deck-code` 查询页：输入或粘贴官方卡组码（支持直接粘码、含 `?code=` 的本站链接、官方库搜索链接），查询后展示卡组名与主 / 额外 / 侧三区卡表，并提供「复制到编辑器」「下载 YDK」「复制 YDKE」。
- 新增 `GET /api/deck-code` 代理 Route Handler：服务端请求官方卡牌库公开搜索（`deck_search.action` → `member_deck.action`），解析三区 konami_id 返回 JSON；带进程内短 TTL 缓存与按 IP 限流，控制对官方库的请求量。
- `/deck?code=` 从「即将上线」占位升级为直达查询：自动查询并复用只读查看页展示（与 `s` / `d` 同体验）；失败给出重试与官方库降级链接。
- 导航（SiteHeader）与首页入口接上 `/deck-code`。
- 生成不做：查询页保留「本站不提供官方卡组码生成」说明与 `/import-to-game` 指南入口，页面无任何生成入口。
- 顺带校准 `src/lib/codec/passcodes.ts` 头注释：官方卡组码是服务端记录指针、不含卡表，与 YDKE「共用这套」的说法易误导。

## Capabilities

### New Capabilities

- `deck-code-lookup`: 官方卡组码查询——输入归一化、服务端代理与官方库 HTML 解析、缓存限流降级、查询页 UI。

### Modified Capabilities

- `deck-sharing`: 「预留官方卡组码参数」升级为「官方卡组码直达查看」——`/deck?code=` 不再显示「即将上线」占位，而是查询并只读展示对应卡组。

## Impact

- 新增代码：`src/app/deck-code/page.tsx`、`src/app/api/deck-code/route.ts`、`src/components/deck-code/*`、`src/lib/deck-code/*`（输入归一化、官方库 HTML 解析、服务端查询链、客户端 API 封装）。
- 修改：`DeckViewer.tsx`（code 分支）、`SiteHeader.tsx`（导航项）、`src/app/page.tsx`（首页入口变链接）、`strings.zh-CN.ts`、`passcodes.ts`（注释）、deck-sharing spec delta。
- 外部依赖：db.yugioh-card.com 公开页面；以低量代理 + 缓存 + 限流 + 官方库降级链接控制风险。不新增 npm 依赖。
- 不改数据库 schema（缓存为进程内存，重启即失效，可接受）。
- 测试沿用 `node --test`（解析等纯逻辑 + 注入 fetch 的查询链），页面行为浏览器手动验收。

## 不在范围内

- **生成官方卡组码**（向 Konami 登记卡组）：需模拟私有接口或以自有账号代登记，有违反官方条款的风险且接口随版本更新随时失效（GetDeck 2026-12-10 事故实证）。继续由官方渠道承担（游戏内「复制自链接卡组表」/ Neuron App 分享码），本站维持只做 YDK / YDKE 导出的立场。
- 查询结果入库（PostgreSQL）：缓存仅进程内存，不做持久化与迁移。
- 全 OCG 的 cid ↔ 卡号对照：查询结果中超出本站 MD 卡片库的卡（如 Neuron 纸牌卡组）以「未知卡」回退展示，不做全量映射表。
- 官方库其他语言 / 地区页面结构兼容：解析锁定 `request_locale=ja` 的页面结构。
