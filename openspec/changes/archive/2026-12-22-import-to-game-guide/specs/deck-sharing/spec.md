# deck-sharing 规格 delta

## MODIFIED Requirements

### Requirement: 预留官方卡组码参数
系统应当（SHALL）把 `/deck?code=<卡组码>` 预留给官方卡组码查询。本变更中访问该形式时显示「卡组码查询即将上线」的占位提示（不报错），并同时说明本站不提供官方卡组码生成及其原因，提供指向 `/import-to-game` 指南的入口链接。页面上不得出现任何卡组码生成入口。

#### Scenario: 访问卡组码链接
- **WHEN** 用户访问 `/deck?code=7mk9ygn`
- **THEN** 页面显示「卡组码查询即将上线」的提示

#### Scenario: 说明不提供生成
- **WHEN** 用户访问卡组码占位页
- **THEN** 页面说明本站不提供官方卡组码生成及原因，页面上没有任何生成入口

#### Scenario: 指南入口
- **WHEN** 用户访问卡组码占位页
- **THEN** 页面提供指向 `/import-to-game` 的链接，点击后打开指南页
