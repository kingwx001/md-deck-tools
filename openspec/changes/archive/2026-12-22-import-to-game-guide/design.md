# 设计：import-to-game-guide

## 页面与技术方案

- 路由 `src/app/import-to-game/page.tsx`：**服务端组件**，纯静态内容，无客户端 JS、不依赖卡片库与登录态。
- 视觉沿用现有 Tailwind 4 token（`bg-surface`/`text-ink`/`text-muted`/`border-line`/`text-accent`），分区排版参照 recognize / editor 页的既有节奏（页头 + 分节卡片）。
- 内容直接写成 JSX 分节，不做数据文件驱动（单一静态页，无需结构化）：
  1. **官方直通路线**（推荐）：有序步骤列表——①本站导出 YDK（链接到 `/editor`）→ ②官方 Yu-Gi-Oh! Cards DB 登录 Konami ID 新建卡组 → ③用 deck-transfer-for-master-duel 扩展导入 YDK → ④保存同步 → ⑤MD 游戏内「My Deck → + → 复制自链接卡组表」；需要官方码时在 Neuron App 生成分享。
  2. **社区工具路线**：列表（工具名 / 适用场景 / 链接）。只挂已核实 URL：`db.yugioh-card.com`、`github.com/DawnbrandBots/deck-transfer-for-master-duel`、`masterduelmeta.com`、`untapped.gg`；决斗吧App 等无核实链接的只提名不挂链。全部外链 `target="_blank" rel="noopener noreferrer"`。
  3. **为什么本站不代生成官方码**：码为 Konami 服务器指针，自动登记需模拟私有接口（ToS / 随时失效风险，例证：GetDeck 2026-12-10 事故公告、Yadaze 插件已失效）。
- 页面底部标注「最后更新：2026-12-22 · 具体操作以各工具官方文档为准」；后续修订须同步更新日期。

## 文案与字符串

- `strings.zh-CN.ts`：
  - `share` 区新增两条：`deckCodeNoGeneration`（不提供生成的说明）、`viewImportGuide`（「查看导入到游戏指南」链接文案）；`deckCodeComingSoon` 保留（查询走官方库公开搜索属后续变更）。
  - 新增 `guide` 区放指南页的 UI 短文案（页头标题 / 导语）。
- 长正文（步骤、说明段落）同样进 strings 的 `guide` 区：`scripts/conventions.test.ts` 守卫「界面代码不直接书写文案」，组件内只保留 ASCII 域名与结构标记（实现期修正：原计划写进组件会被守卫测试拦截）。

## DeckViewer 占位分支改造

- `view.kind === "code"` 分支：从单条 `MessageCard` 改为说明块——保留「卡组码查询即将上线」，追加 `deckCodeNoGeneration` 说明与指向 `/import-to-game` 的链接。布局与现有 `MessageCard` 场景宽度一致。

## 站内入口（两处）

- 编辑器 `ImportExportPanel.tsx`：导出按钮区尾部追加「如何导入到游戏？」链接（`next/link` 到 `/import-to-game`）。
- 识别页 `RecognizeShell.tsx`：「导入编辑器」动作附近追加同款链接。
- 首页「卡组码查询」入口卡（若有）：确认文案与占位页口径一致，必要时把「即将上线」徽标的说明指向指南；不新增入口卡。

## 验证

- 无纯逻辑新增，不加 `node --test` 用例；以 `pnpm build` 通过 + dev server 手动验收（三处入口可跳转、占位页新文案、指南页外链正确）为准。

## 取舍记录

- **不做 i18n**：站内简体中文优先（既定约定）。
- **不收录未核实链接**：宁缺毋滥，避免指向不明域名（Yadaze 已失效的教训：只收录有维护迹象的工具，并声明以官方文档为准）。
- **查询功能仍留后续变更**：deck_search.action 代理另立变更；本变更只保证占位页口径诚实（查询：规划中；生成：不做并说明原因）。
