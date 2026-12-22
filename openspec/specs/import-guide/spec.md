# import-guide Specification

## Purpose
TBD - created by archiving change import-to-game-guide. Update Purpose after archive.
## Requirements
### Requirement: 导入到游戏指南页
系统应当（SHALL）在 `/import-to-game` 提供静态指南页，内容至少包含：

- 官方直通路线的完整步骤：从本站导出 YDK 开始，经官方 Yu-Gi-Oh! Cards DB（Konami ID 登录新建卡组）与开源导入扩展，到游戏内「复制自链接卡组表」完成导入；需要官方卡组码时指引到 Neuron App 生成分享；
- 社区工具路线：列出消费 YDK 的主流工具（如 MDM、Untapped.gg）及各自适用场景；
- 本站不提供官方卡组码生成的说明及原因；
- 页面底部标注内容更新日期与「以各工具官方文档为准」的声明。

指南为纯静态内容，不依赖卡片库加载，除外部链接外不发起任何网络请求。

#### Scenario: 查看指南
- **WHEN** 用户打开 `/import-to-game`
- **THEN** 页面显示官方直通路线步骤、社区工具路线、不提供生成的说明与更新日期标注

#### Scenario: 官方路线从站内导出开始
- **WHEN** 指南展示官方直通路线
- **THEN** 第一步指向站内编辑器的导出能力，后续步骤覆盖官方卡牌库新建卡组、导入 YDK、游戏内同步

#### Scenario: 外部链接
- **WHEN** 指南包含外部工具链接
- **THEN** 链接在新标签页打开；没有核实链接的工具只出现名称、不出现链接

#### Scenario: 无网络依赖
- **WHEN** 用户在卡片库加载失败的情况下打开指南
- **THEN** 指南正文完整显示，不出现加载状态或报错

### Requirement: 站内指南入口
系统应当（SHALL）在以下位置提供指向 `/import-to-game` 的入口链接：`/deck?code=` 占位页、编辑器的导入导出面板、识别结果页的「导入编辑器」动作附近。

#### Scenario: 占位页入口
- **WHEN** 用户访问 `/deck?code=<卡组码>`
- **THEN** 页面提供指向指南的链接

#### Scenario: 编辑器入口
- **WHEN** 用户打开编辑器的导入导出面板
- **THEN** 面板的导出区提供指向指南的链接

#### Scenario: 识别页入口
- **WHEN** 用户在识别结果确认区查看「导入编辑器」动作
- **THEN** 同一区域提供指向指南的链接

