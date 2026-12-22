## 1. 实机样例与纯逻辑层

- [x] 1.1 实机抓取样例码 `7mk9ygn` 的 `deck_search.action` 结果页与 `member_deck.action` 详情页 HTML，去除动态噪声后固化为 `src/lib/deck-code/testdata/*.html`（验证：文件存在且含 cgid/dno 与 cid 卡表结构）
- [x] 1.2 `src/lib/deck-code/normalize.ts`：归一化（trim / 小写 / 提取 `code=` 与 `deck_code=` / 校验 `^[a-z0-9]{6,12}$`）+ `normalize.test.ts`（验证：`node --test` 全绿，覆盖大小写、链接提取、无效输入）
- [x] 1.3 `src/lib/deck-code/parse.ts`：结果页解析（「該当データがありません」→ not-found、取首条 `cgid`+`dno`）与详情页解析（三区标题切段、收集 `card_search.action?ope=2&cid=`、张数 = 出现次数、卡组名）+ `parse.test.ts`（验证：`node --test` 对 testdata 与构造用例全绿）

## 2. 服务端查询链与 Route Handler

- [x] 2.1 `src/lib/deck-code/lookup-server.ts`：注入 fetch 的两跳查询链（UA / locale 参数、错误分类 invalid / not-found / upstream）+ `lookup-server.test.ts`（验证：`node --test` 用 stub fetch 覆盖成功链、查无此码、上游 500、解析失败）
- [x] 2.2 `src/app/api/deck-code/route.ts`：GET 校验 → 进程内缓存（TTL 10 分钟、容量 300、命中不回源）→ 按 IP 固定窗口限流 → 错误映射（400/404/502/429）；限流与缓存逻辑抽纯函数并配测试（验证：`node --test` 全绿）
- [x] 2.3 `src/lib/deck-code/api-client.ts`：客户端封装（Result 风格，reason 映射）+ `api-client.test.ts`（验证：`node --test` 覆盖 200 / 四类错误 / 非 JSON）

## 3. UI 与接线

- [x] 3.1 `src/components/deck/DeckReadOnlyView.tsx`：从 DeckViewer 抽出查询成功后的只读展示段（名称 + 只读徽标 + 复制到编辑器 / 复制 YDKE / 下载 YDK + 校验面板 + 三区网格），DeckViewer 的 s / d 分支改用它且行为不变（验证：`pnpm build` 通过，`/deck?s=` 手动验收不回归）
- [x] 3.2 `src/components/deck-code/DeckCodeLookup.tsx`：输入框 + 查询按钮 + 归一化前置校验 + 状态机（idle / loading / invalid / not-found / upstream / rate-limited / ready）；成功态 = DeckReadOnlyView + 来源标注 + 不提供生成说明 + 指南入口；失败态按 D6 给重试与官方库降级外链（验证：`pnpm build` 通过、文案全部经 strings）
- [x] 3.3 `/deck-code` 页面（`src/app/deck-code/page.tsx`）+ DeckViewer code 分支改自动查询直达展示（验证：`/deck-code` 与 `/deck?code=7mk9ygn` 在 dev 环境手动查询成功）
- [x] 3.4 接线：SiteHeader 导航加 `/deck-code`、首页入口从 ComingSoon 改链接、`strings.zh-CN.ts` 补齐全部新文案、`passcodes.ts` 头注释校准（验证：`pnpm lint` 0 问题，首页与导航入口可见）

## 4. 质量门与上线

- [x] 4.1 全量验证：`pnpm test`（node --test 全绿）+ `pnpm lint`（0 问题）+ `pnpm build`（成功）（验证：三条命令输出）
- [x] 4.2 提交并推送（沿用既有授权），OpenSpec 归档变更（验证：`git log` 含变更提交，归档目录就位）
- [x] 4.3 docker 重建（`docker compose build app && docker compose up -d app`）后验收：容器 healthy、`/deck-code` 200、`/api/deck-code?code=7mk9ygn` 返回 200 与三区 JSON、`/deck?code=7mk9ygn` 200（验证：curl 输出）
