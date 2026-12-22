# 任务：import-to-game-guide

## 1. 文案与字符串

- [x] 1.1 `strings.zh-CN.ts`：`share` 区新增 `deckCodeNoGeneration` 与 `viewImportGuide`；新增 `guide` 区（页头标题 / 导语）。
- [x] 1.2 校对全部新文案口径：查询「即将上线」（后续变更）、生成「不提供并说明原因」。

## 2. 指南页

- [x] 2.1 新建 `src/app/import-to-game/page.tsx`（服务端组件）：官方直通路线五步、社区工具路线、不生成说明、页脚更新日期与免责声明。
- [x] 2.2 外部链接只挂已核实 URL（官方卡牌库 / deck-transfer-for-master-duel / MDM / Untapped.gg），全部 `target="_blank" rel="noopener noreferrer"`；无核实链接工具只写名称。
- [x] 2.3 页面不依赖卡片库、不发请求：离线/卡片库失败时正文完整。

## 3. 占位页改造

- [x] 3.1 `DeckViewer.tsx` 的 `code` 分支：保留「卡组码查询即将上线」，追加不生成说明与指南链接，无生成入口。

## 4. 站内入口

- [x] 4.1 `ImportExportPanel.tsx` 导出区追加「如何导入到游戏？」链接。
- [x] 4.2 `RecognizeShell.tsx`「导入编辑器」附近追加同款链接。
- [x] 4.3 核对首页「卡组码查询」入口卡文案口径，不一致则微调（导语补「上线前可导出 YDK 按指南导入」）。

## 5. 验证与归档

- [x] 5.1 `pnpm build` 通过；既有 `node --test` 全量回归不受影响（278/278；实现期首次因指南页组件内直书正文被 conventions 守卫拦截，已按约定把全部正文迁入 strings `guide` 区）。
- [x] 5.2 dev server 手动验收：`/import-to-game`、`/deck?code=`、首页口径经 SSR HTML 验证；编辑器与识别页为客户端水合渲染，链接以生产 chunk 含文案 + 构建通过为据。
- [x] 5.3 归档变更、同步主规格、commit + push。
