# card-catalog Specification

## Purpose

构建期合并 YGOPRODeck 与 yaml-yugi 数据生成带版本的卡片库、禁限表与 pHash 参考索引；运行时浏览器加载卡片库，提供中/日/英文名与卡号搜索及卡面信息展示。

## Requirements

### Requirement: 构建期生成带版本的卡片库
系统应当（SHALL）在构建期合并 YGOPRODeck、yaml-yugi 与 MasterDuelMeta 的数据，生成带版本号的卡片库（`public/data/cards.json`）与清单（`public/data/manifest.json`）。每条记录必须包含卡号（password，作为主键）与英文名，并尽可能包含 Konami ID（cid）、日文名、简体中文名、卡片类型、是否属于额外卡组、是否在 Master Duel 卡池内及 MD 稀有度；数据源没有提供的字段允许为空。MasterDuelMeta 只取其 `alternateArt` 条目：按卡号密码（konamiID）解出卡号后聚成 MD 补充异画表（卡号 → imgserv 图 `_id` 列表），写进缓存目录供 pHash 构建取用；已被 YGOPRODeck 变体覆盖的、解不出卡号的与字段非法的条目计入构建报告，不进表。

#### Scenario: 生成卡片库与清单
- **WHEN** 在数据源可访问（或本地已有缓存）时运行 `pnpm data:build`
- **THEN** 生成 `public/data/cards.json` 与 `public/data/manifest.json`，清单包含 `version`、`generatedAt`、记录总数与 MD 卡池记录数

#### Scenario: 版本号由内容决定
- **WHEN** 两次构建得到的卡片库内容完全相同
- **THEN** 两次的 `version` 相同；卡片库内容发生变化时 `version` 不同

#### Scenario: 数据源失败
- **WHEN** 某个数据源请求失败且本地没有可用缓存
- **THEN** 脚本以非零退出码结束并指出失败的数据源，已有的产物文件不被覆盖

#### Scenario: 卡号唯一与重名报告
- **WHEN** 合并完成
- **THEN** 卡片库中每条记录的卡号唯一；出现英文名相同的记录时，脚本在构建报告中列出这些英文名

#### Scenario: 生成禁限表
- **WHEN** 运行 `pnpm data:build`
- **THEN** 生成 `public/data/banlist.json`，其中每条记录包含卡号与禁限等级（禁用 / 限 1 / 限 2），并带有 `source` 字段说明数据来源

#### Scenario: MDM 补充异画表
- **WHEN** 运行 `pnpm data:build` 且 MasterDuelMeta 数据可用
- **THEN** 缓存目录生成 `mdm-art-variants.json`（卡号 → imgserv 图 id 列表，键按卡号、值按图 id 排序），构建报告列出补充异画张数、与 YGOPRODeck 变体重叠 / 不在卡池 / 字段非法的条数；MasterDuelMeta 缺失时按无补充异画继续

### Requirement: 构建期生成 pHash 参考索引
系统应当（SHALL）在构建期为卡片库中每张能取得参考图的卡片生成 64-bit pHash 参考索引（`public/data/phash-index.json`）。哈希必须基于卡面插图区域计算，标准卡与灵摆卡各用一套裁剪比例。索引必须记录算法标识与裁剪比例；每条目包含卡号、卡片类别（标准 / 灵摆）与 16 位十六进制哈希。带变体卡图的卡应当（SHALL）为每张变体卡图额外生成带变体图 id（`art`）的条目：数字 = YGOPRODeck 卡图 image id（MD 异画 / 出框），字符串 = MDM 补充异画的 imgserv 图 id（参考图也从 imgserv 取）；同一卡条目按「主图、数字变体升序、字符串变体字典序」排序，保证索引字节稳定。

#### Scenario: 生成索引
- **WHEN** 运行 `pnpm data:phash`
- **THEN** 生成的索引带有 `algorithm` 与两套裁剪比例，每条目包含 `id`、`kind`（`standard` 或 `pendulum`）与 16 位十六进制的 `hash`

#### Scenario: 异画变体条目
- **WHEN** 某张 MD 卡在 YGOPRODeck 数据里有多张卡图（异画 / 出框）
- **THEN** 索引为每张变体卡图生成带 `art`（数字 image id）的额外条目，主图条目在前、数字变体按 image id 升序

#### Scenario: MDM 补充异画条目
- **WHEN** 某张 MD 卡在 MDM 补充异画表里有条目（如 MD 专属异画，YGOPRODeck 只有主图）
- **THEN** 索引为每张补充异画生成带 `art`（字符串 imgserv 图 id）的额外条目，参考图从 imgserv 按 600 宽取；同卡条目按「主图、数字变体升序、字符串变体字典序」排列

#### Scenario: 哈希可复现且对缩放与压缩稳定
- **WHEN** 对同一张参考图重复计算，或先把参考图等比缩小一半再以 JPEG 质量 70 重新编码后计算
- **THEN** 重复计算的结果完全相同；缩放压缩后的哈希与原哈希的汉明距离不超过 6

#### Scenario: 灵摆卡使用灵摆裁剪比例
- **WHEN** 卡片类型包含「Pendulum」
- **THEN** 该卡条目的 `kind` 为 `pendulum`，并按灵摆裁剪比例计算哈希

#### Scenario: 参考图缺失
- **WHEN** 某张卡的参考图下载重试后仍失败
- **THEN** 脚本在构建报告中列出该卡号，索引跳过该卡，其余条目正常生成

#### Scenario: 变体参考图缺失
- **WHEN** 某个变体卡图的参考图下载重试后仍失败（如上游 404）
- **THEN** 索引只跳过该变体条目并在构建报告中提示，主图条目与其余变体条目不受影响

### Requirement: 运行时加载卡片库
系统应当（SHALL）在浏览器启动时从站内静态资源加载卡片库与清单，并保证同一会话内只加载一次；加载期间显示加载状态，加载失败时提供重试入口。

#### Scenario: 首次加载
- **WHEN** 用户打开首页或编辑器
- **THEN** 页面在卡片库加载完成前显示加载状态，完成后显示内容，且同一会话内不再重复请求 `cards.json`

#### Scenario: 加载失败
- **WHEN** `cards.json` 请求失败
- **THEN** 页面显示失败提示与「重试」按钮，点击后重新请求

### Requirement: 按名称或卡号搜索卡片
系统应当（SHALL）支持按简体中文名、日文名、英文名的子串（忽略大小写、全半角差异与首尾空白）或按卡号精确匹配来搜索卡片。结果按相关度排序：卡号精确匹配优先，其次为名称完全匹配、前缀匹配、包含匹配；同等相关度时 Master Duel 卡池内的卡片排在前面。系统默认只返回 Master Duel 卡池内的卡片，用户可切换为显示全部，此时不在卡池内的卡片带「不在 MD」标记。

#### Scenario: 中文名搜索
- **WHEN** 用户输入「青眼白龙」
- **THEN** 结果包含卡号 89631139 的卡片

#### Scenario: 卡号精确搜索
- **WHEN** 用户输入「89631139」
- **THEN** 第一条结果就是卡号 89631139 的卡片

#### Scenario: 英文名大小写不敏感
- **WHEN** 用户输入「blue-eyes white」
- **THEN** 结果包含英文名为「Blue-Eyes White Dragon」的卡片

#### Scenario: 默认只显示 MD 卡池
- **WHEN** 用户在默认的「仅 MD 卡池」开关下搜索
- **THEN** 结果不含不在 Master Duel 卡池内的卡片；切换为「显示全部」后这些卡片出现并带「不在 MD」标记

#### Scenario: 空查询
- **WHEN** 查询去掉首尾空白后为空
- **THEN** 不显示结果列表

#### Scenario: 结果数量上限
- **WHEN** 匹配的卡片超过 60 张
- **THEN** 只显示相关度最高的 60 张，并提示「仅显示前 60 条」

### Requirement: 展示卡片基本信息
系统应当（SHALL）为搜索结果与卡组中的每张卡展示缩略图、名称（优先简体中文名，缺失时依次回退到日文名、英文名）、卡号与类型。图片加载失败时必须回退到备用图源，两个图源都失败时显示占位图。卡片不在 Master Duel 卡池内时显示「不在 MD」标记；卡号不在卡片库中时以「未知卡号」占位展示。

#### Scenario: 名称回退
- **WHEN** 卡片没有简体中文名但有英文名
- **THEN** 显示英文名

#### Scenario: 图片回退
- **WHEN** 主图源加载失败
- **THEN** 自动改用备用图源；备用图源也失败时显示占位图，卡片名称与卡号仍然可见

#### Scenario: 未知卡号
- **WHEN** 卡组中含有卡片库里不存在的卡号
- **THEN** 显示占位卡，名称为「未知卡号 <卡号>」，页面不崩溃

### Requirement: 显示卡片库版本
系统应当（SHALL）在页面底部显示当前卡片库的版本号与生成时间。

#### Scenario: 页面展示版本
- **WHEN** 卡片库加载完成
- **THEN** 页面底部显示清单中的 `version` 与 `generatedAt`

### Requirement: 卡片数据定时更新
站点容器应当（SHALL）内置定时刷新循环，按可配置周期（默认 6 小时，`DATA_REFRESH_INTERVAL_MS`）重建卡片库与 pHash 参考索引，让新卡上线、禁限表调整与异画变体更新自动进站，无需重新构建镜像。刷新依次执行卡片库构建与 pHash 索引构建（卡片库失败时跳过索引重建）；任一步失败只记录日志并在下个周期重试，不得影响站点服务；抓取缓存落在可持久化的卷上，跨容器重建增量复用。

#### Scenario: 周期自动刷新
- **WHEN** 站点容器持续运行到下一个刷新周期
- **THEN** 刷新循环重建卡片库与 pHash 索引并写回 `public/data`，站点随磁盘文件即时生效，无需重启

#### Scenario: 卡片库构建失败不扩散
- **WHEN** 某轮刷新的卡片库构建失败（如上游数据源不可达）
- **THEN** 本轮跳过 pHash 索引重建，循环继续等待下个周期，站点服务不受影响

#### Scenario: 周期可配置
- **WHEN** 部署方设置 `DATA_REFRESH_INTERVAL_MS`
- **THEN** 刷新循环按该毫秒周期执行，过小的值收敛到 1 分钟下限
