# deck-code-lookup Specification

## Purpose

官方卡组码查询：把 Konami 官方卡牌库上公开的卡组码（服务端记录指针）解析为三区卡表并只读展示，含输入归一化、查询代理、缓存限流与失败降级；本站不提供官方卡组码生成。

## Requirements

### Requirement: 查询输入归一化
系统应当（SHALL）把查询输入归一化为官方卡组码：去除首尾空白并转小写；输入含 `?code=` 的本站链接或含 `deck_code=` 的官方库链接时提取该参数的值；其余情况取整串。归一化结果必须匹配 6–12 位字母数字，否则判定为无效码并提示「不是有效的卡组码」，不发起查询。

#### Scenario: 大小写与空白
- **WHEN** 输入为 `  7MK9YGN `
- **THEN** 归一化为 `7mk9ygn` 并按此查询

#### Scenario: 从链接提取
- **WHEN** 输入为 `https://example.com/deck?code=7mk9ygn` 或官方库搜索链接（含 `deck_code=7mk9ygn`）
- **THEN** 提取 `7mk9ygn` 并按此查询

#### Scenario: 无效输入
- **WHEN** 输入为 `青眼` 或超过 12 位的字母数字串
- **THEN** 显示「不是有效的卡组码」，不发起任何网络请求

### Requirement: 查询代理
系统应当（SHALL）提供 `GET /api/deck-code?code=<卡组码>`：服务端依次请求 Konami 官方卡牌库的公开搜索页（`deck_search.action`，按 `deck_code` 检索）与卡组详情页（`member_deck.action`），解析出卡组名与主 / 额外 / 侧三区的 konami_id 列表（张数 = 同一 cid 出现次数），以 JSON `{ code, name, main, extra, side }` 返回。全程不要求 Konami 登录态，不在请求中携带任何用户凭据。

#### Scenario: 查询公开卡组码
- **WHEN** 以官方库中存在且公开的卡组码请求该端点
- **THEN** 返回 200，三区 konami_id 列表与官方库详情页一致

#### Scenario: 同名卡计张数
- **WHEN** 官方详情页同一卡出现 3 次
- **THEN** 对应区该 cid 出现 3 次

#### Scenario: 不携带用户凭据
- **WHEN** 检查代理发出的上游请求
- **THEN** 不包含任何 Konami 登录 cookie 或令牌

### Requirement: 错误语义
系统应当（SHALL）区分四类失败并以明确状态码与 `{ error: { reason } }` 返回：码不合法 → 400 `invalid`；官方库查无此码 → 404 `not-found`；官方库不可达、响应异常或页面结构解析失败 → 502 `upstream`；超出限流窗口 → 429 `rate-limited`。

#### Scenario: 查无此码
- **WHEN** 以官方库不存在的码请求该端点
- **THEN** 返回 404 与 `not-found`

#### Scenario: 上游失败
- **WHEN** 官方库不可达或返回异常页面导致解析失败
- **THEN** 返回 502 与 `upstream`

#### Scenario: 触发限流
- **WHEN** 同一客户端 IP 在限流窗口内的请求次数超过上限
- **THEN** 后续请求返回 429 与 `rate-limited`

### Requirement: 缓存与限流
系统应当（SHALL）对查询结果做进程内短 TTL 缓存，并按客户端 IP 做固定窗口限流；命中缓存的查询不得向官方库回源。

#### Scenario: 重复查询命中缓存
- **WHEN** 同一码在 TTL 内被查询两次
- **THEN** 第二次命中缓存，官方库只收到一次查询流量

#### Scenario: 超出窗口上限
- **WHEN** 同一 IP 在窗口内的回源查询次数达到上限后继续查询
- **THEN** 返回 429，官方库不再收到该 IP 的流量

### Requirement: 失效降级
系统应当（SHALL）在查询失败（`not-found` 之外的原因）时向用户提供指向官方卡牌库同码搜索页的外链，说明可到官方库自行查看；查询结果区应当（SHALL）标注数据来源为 Konami 官方卡牌库。

#### Scenario: 失败给出官方库入口
- **WHEN** 查询因 `upstream` 或 `rate-limited` 失败
- **THEN** 页面显示重试途径与指向官方库同码搜索页的外链

#### Scenario: 标注数据来源
- **WHEN** 查询成功展示卡组
- **THEN** 结果区标注数据来源为 Konami 官方卡牌库

### Requirement: 查询页与结果展示
系统应当（SHALL）在 `/deck-code` 提供查询页：卡组码输入框与查询按钮，以及加载 / 失败 / 无效输入状态。查询成功后展示卡组名（官方库未提供时回退默认名）、主 / 额外 / 侧三区卡片缩略图与张数；卡片按本站卡片库映射展示，超出 MD 卡池的 cid 以未知卡回退展示与计数，不视为错误；并提供「复制到编辑器」「下载 YDK」「复制 YDKE」（含侧卡组）。

#### Scenario: 查询成功展示三区
- **WHEN** 查询成功
- **THEN** 页面展示主 / 额外 / 侧三区卡片与各区分合计，无编辑卡组的操作

#### Scenario: 未知卡回退
- **WHEN** 查询结果包含本站卡片库中没有的 cid
- **THEN** 该卡以未知卡形式展示与计数，查询结果整体不报错

#### Scenario: 复制到编辑器含侧卡组
- **WHEN** 用户在结果上点击「复制到编辑器」
- **THEN** 进入编辑器并以主 / 额外 / 侧三区内容新建一副当前卡组

### Requirement: 生成边界
系统应当（SHALL）在查询页说明本站不提供官方卡组码生成及其原因，并提供指向 `/import-to-game` 指南的入口；页面不得出现任何生成入口。

#### Scenario: 说明不提供生成
- **WHEN** 用户访问 `/deck-code`
- **THEN** 页面说明本站不提供官方卡组码生成及原因

#### Scenario: 指南入口
- **WHEN** 用户访问 `/deck-code`
- **THEN** 页面提供指向 `/import-to-game` 的链接，页面上没有任何生成入口
