## Context

`md-deck-tools` 目前只有 OpenSpec 目录，没有任何应用代码。本变更为整个站点搭地基：前后端一体的 Next.js 应用、浏览器端卡片库、卡组模型与校验、手动编辑器、YDK / YDKE 编解码、服务端分享与内嵌分享链接。后续的截图识别（`add-screenshot-recognition`）与官方卡组码查询（`add-deck-code-lookup`）都建立在本变更产出的卡片库、pHash 参考索引、卡组模型与后端骨架之上。

约束：

- 用户要求「只用 Next.js，便于扩展」：不引入测试框架或其他应用框架；页面与后端放在同一个 Next.js 工程里。
- GetDeck 仓库没有许可证：只借鉴思路与交互，不复制其代码、模型、哈希库，不调用其闭源后端。YDK / YDKE 按公开格式规范自行实现，不参考 GPL 许可的实现代码。
- 截图识别与编解码在浏览器端完成，截图不上传。本变更的后端只处理分享数据的存取。
- 卡图 CDN 的跨域策略不友好（百鸽 CDN 无 CORS 头，YGOPRODeck 卡图只对 ygoprodeck.com 放行），因此凡是需要读取像素的处理（pHash 参考索引）都放在构建期的 Node 脚本里完成。

## Goals / Non-Goals

**Goals:**

- 一条可重复执行、带缓存与版本号的数据管线，产出卡片库、禁限表与 pHash 参考索引。
- 一套不依赖 UI 的纯 TypeScript 领域逻辑：卡片搜索、卡组模型、合法性校验、YDK / YDKE 编解码、分享链接编解码。
- 一个可用的手动编辑器与只读分享页，刷新后能恢复。
- 一个分层清晰、可继续扩展的后端：统一响应与错误格式、自动迁移、限流、健康检查、容器化部署；后续的卡组码查询代理只需新增一个 Route Handler。
- 为后续变更留好接缝：pHash 算法与裁剪参数版本化；`/deck?code=` 参数位置预留；检测器接口可替换。

**Non-Goals:**

- 截图识别、官方卡组码查询、官方卡组码生成。
- 账号体系、卡组归属、跨设备同步、公开卡组广场。
- YOLO 目标检测：MD 的卡组界面是规则网格，网格检测 + pHash 实测余量充足；YOLO 需要自己训练模型，留到需要处理不规则截图时再评估。
- MD 游戏内精确排序（留给识别变更做纠错时一起标定）。
- 多语言界面、分享长图、二维码、手机竖屏截图布局。

## Decisions

### 1. 前后端在同一个 Next.js 工程里，同一进程部署

页面是客户端组件，承担搜索、编辑、校验、编解码；后端是 `src/app/api/` 下的 Route Handler（Node runtime）。没有独立的应用服务器。卡片库、禁限表、pHash 索引是 `public/data/` 下的静态文件，由浏览器 `fetch` 加载，不经过后端接口。

*备选*：把卡片库打进 JS bundle——14,000 条记录会让首屏脚本膨胀数 MB，且无法独立缓存与更新，放弃。

### 2. 后端分层：Route Handler 保持很薄

```
Route Handler（解析参数、选择状态码）
  └─ service（业务规则：校验、生成标识、限流）
       └─ repository（SQL，唯一知道表结构的地方）
            └─ db（pg 连接池、迁移执行器）
```

响应格式统一：成功是 `{ "data": ... }` 加 2xx，失败是 `{ "error": { "code", "message" } }` 加对应的 4xx / 5xx；未捕获异常返回 500 与 `internal_error`，不向客户端暴露堆栈。所有接口都经过同一组辅助函数构造响应，后续新增接口不需要重新约定。

*备选*：引入 ORM（Prisma / Drizzle）——与「只用 Next.js、少加依赖」的要求相悖，且本变更只有一张业务表；用 `pg` 加手写 SQL，仓储层把 SQL 隔离在一个目录里，以后要换 ORM 或换库只动这一层。

### 3. 卡片库以 YGOPRODeck 为主表，MD 信息来自 yaml-yugi 的 `master-duel-raw.json`

- YGOPRODeck `cardinfo.php?misc=yes`（`https://db.ygoprodeck.com/api/v7/`）提供卡号（主键）、类型、攻守、`misc_info.konami_id`（cid）与 OCG / TCG 禁限信息。
- yaml-yugi 发布的 `master-duel-raw.json`（`https://dawnbrandbots.github.io/yaml-yugi/master-duel-raw.json`，约 14,000 条、84 MB）就是 Master Duel 卡池，并提供英 / 日 / 简中 / 繁中名称与 MD 稀有度。实测其中日文名字段基本为空（约 14,000 条里只有二十余条有值），所以名称回退实际是简中 → 英文，日文只在有值时使用。
- 两边没有共同的卡号字段，按**规范化英文名**连接：NFKC → 小写 → 去变音符号 → 希腊字母转写（β → beta）→ 去中点 → 合并空白；其余标点保留，因为 `Ectoplasmic Fortification` 与 `Ectoplasmic Fortification!` 是两张不同的卡。实测能连上 14,022 / 14,032 条，余下 10 条是 MD 的英文本地化名，靠 `scripts/lib/merge-cards.ts` 里的人工别名表连接（已逐条核对）；别名指向不唯一的卡时不用，用不上的别名写进构建报告。
- 重名不静默丢弃，写进构建报告：MD 条目同名候选不止一张时视为歧义、不连接。唯一的例外是 MD 整包里 `Black Luster Soldier` 的通常版与仪式版两条，它们都对应 YGOPRODeck 的同一张卡（仪式怪兽），此时合并成一条，取标题为 `<名字> (Master Duel)` 的主条目，其余条目写进报告。
- 额外卡组标记由 YGOPRODeck 的类型串与 `frameType` 共同判定：类型串含 Fusion / Synchro / XYZ / Link，或 `frameType` 去掉 `_pendulum` 后缀后是这四种之一。只看类型串会漏掉个别写法不规范的记录（`Blue-Eyes Toon Ultimate Dragon` 的类型串只写了 "Toon Monster"）。
- 不在 MD 卡池的卡片仍保留在卡片库中（`md` 字段为空），供用户切换「显示全部」时使用。
- 每个数据源在 `scripts/lib/sources.ts` 里是一组候选地址，并可用环境变量覆盖：GitHub Pages 在部分网络下极慢或不可达，`raw.githubusercontent.com` 不作为数据地址。整包体积大的源（`master-duel-raw.json`）允许用环境变量指向本地副本来播种抓取缓存。

*备选*：逐卡请求 yaml-yugi 的 `data/cards/{password}.json`（14,000 次 HTTP 请求，且仅为拿同样的字段）；ygocdb 逐卡查询（同样是逐卡请求，且未确认批量接口）。两者都放弃，仅在英文名连接失败时作为人工排查手段。

### 4. 卡组模型用「带重复的卡号数组」，分主 / 额外 / 侧三个区域

内部主键是卡号（password），cid 只随卡片库记录携带。数组里一个元素就是一张卡，张数即长度，顺序即加入顺序；这样与 YDK（逐行卡号）、YDKE（逐个 uint32）天然对应，编解码不需要做数量换算。

侧卡组不在最初设想的主 / 额外范围里，但 YDK 与 YDKE 都有侧卡组区段，不建模就无法无损往返，所以一并纳入：编辑器可以往侧卡组加卡，校验规则为「不超过 15 张，且同名卡与主 / 额外合计不超过上限」。

### 5. 校验规则硬编码，禁限表做成独立数据文件并显式标注来源

张数（主 40–45、额外 ≤ 15、侧 ≤ 15）、同名 ≤ 3、必须在 MD 卡池内——这些规则是确定的，直接写成代码。禁限表是会变的数据，单独放 `public/data/banlist.json`。

MD 的禁限表取自同一作者群的 `DawnbrandBots/yaml-yugi-limit-regulation` 仓库：`data/master-duel/current.vector.json`（发布地址 `https://dawnbrandbots.github.io/yaml-yugi-limit-regulation/master-duel/current.vector.json`，备用地址走 GitHub API 的 raw 媒体类型）。它是 Master Duel 实际生效的禁限表，按生效日期归档，文件带 `date`；格式是 `regulation: { "<Konami ID>": 允许张数 }`，只列出被限制的卡——0 为禁止、1 为限制、2 为准限制，未列出的卡不受限制。备用地址是 GitHub Contents API 的 raw 媒体类型（同一文件，实测返回完整内容）；若某个地址返回的只是形如 `2026-12-04.vector.json` 的指针，加载器会顺着再取 `data/master-duel/<日期>.vector.json`。

构建脚本按 YGOPRODeck 的 `misc_info.konami_id` 把 Konami ID 映射到卡号（两边都规范成不带前导零的十进制字符串再比），写入 `banlist.json`：`{ source, date, limits: { "<卡号>": 0 | 1 | 2 } }`，`source` 为 `master-duel`，`limits` 只列被限制的卡、键按卡号升序。在 YGOPRODeck 中找不到对应卡号的条目写进构建报告，不静默丢弃。界面标注「Master Duel 禁限表 · <日期>」。

*备选*：用 YGOPRODeck 的 OCG 禁限表近似并标注——MD 与 OCG 的禁限表并不相同，近似数据会让校验结果误导用户；精确数据源已核实可用，放弃。

### 6. YDK / YDKE「宽进严出」，不引入第三方库

- 解析尽量宽容：YDK 容忍 BOM、CRLF、注释、空行、缺少区段；YDKE 同时接受标准与 URL 安全 base64、有无填充、两或三段、末尾多余的 `!`。
- 生成严格按规范：YDK 固定输出三个区段头；YDKE 输出标准 base64（带填充）、三段以 `!` 分隔。
- 底层共用一个 `uint32[] ↔ 小端字节` 的打包模块，YDKE 与内嵌分享链接只是它的两种外层包装。
- 测试使用自行推导并经独立工具核对的向量（例如卡号 89631139 的单卡主卡组 → `o6lXBQ==`）。

### 7. 分享有两种载体，服务端短链为主、内嵌链接为备选

- **服务端分享**：`POST /api/decks` 保存卡组，返回 12 位标识；分享链接是 `/deck?s=<标识>`。链接短、可跨设备打开，也为以后的查看统计、更新分享留了余地。
- **内嵌链接**：`/deck?d=<payload>&n=<名称>`，payload 是 YDKE 的字节布局改用 URL 安全 base64（无填充），段间用 `!`。标准 base64 里的 `+` 在查询串中会被部分解析器当成空格，`/` 与 `=` 也容易在转发中被改写，所以换字母表。一副 60 张的卡组约 320 个字符。

编辑器同时提供「复制分享链接」（保存到服务端）和「复制内嵌链接」（不经过服务端）两个操作；保存失败时界面引导改用内嵌链接。查看页一个路由同时支持 `s`、`d`、`code` 三种参数，优先级 `s` > `d` > `code`。这样数据库或网络出问题时，站点的分享功能仍有一部分可用。

### 8. 分享标识、内容校验与限流

分享是匿名的，没有账号，所以安全边界靠三点：

- **标识不可猜测**：用加密安全随机数生成 12 位 Crockford base32（约 60 bit），直接作为主键；知道链接才能访问。
- **服务端独立校验**：不信任客户端。名称不超过 100 字符；每个区域是最多 60 个 uint32 卡号；请求体大小受限。不合法返回 400 与结构化错误，不写入数据库。卡组是否「合法」（40–45 张等）由查看页展示校验结果，不作为拒绝保存的条件——分享一副未完成的卡组是正常需求。
- **写接口限流**：`POST /api/decks` 按客户端 IP 做固定窗口限流（默认 10 分钟 30 次，可用环境变量调整），超限返回 429 并带 `Retry-After`。计数存在进程内存里，以 `X-Forwarded-For` 的第一个地址为键。

读取分享时刷新 `last_accessed_at`，供过期清理使用；保留期默认 180 天，由独立脚本清理（见决策 10）。

### 9. PostgreSQL 16 + docker-compose，迁移在应用启动时自动执行

- 本机其他工程的 compose 文件都用 `postgres:15/16-alpine`，部署方式以 Docker 为主，沿用同一套习惯。
- 依赖只有 `pg`。迁移是 `db/migrations/` 下按序号命名的 SQL 文件，由 `instrumentation.ts` 的启动钩子在服务启动时执行，已执行的序号记录在 `schema_migrations` 表。迁移只前进不回滚，部署新版本时不需要单独的迁移步骤。
- 表结构放在仓储层之后，SQL 尽量用标准写法，将来换成 SQLite 或托管 Postgres 只改连接与迁移脚本。

*备选*：SQLite 文件（Node 24 自带 `node:sqlite`，零依赖、单容器）——更简单，但只适合单机单副本，且该模块在 Node 24 仍处于活跃开发状态；考虑到用户要「便于扩展」且已有 Postgres 部署习惯，选 Postgres。

### 10. 过期数据用独立脚本清理

匿名分享没有归属，数量会一直增长。提供 `scripts/prune-shares.ts`：删除 `last_accessed_at` 早于保留期的分享，支持 `--dry-run` 只报告数量。不在应用进程里起定时器（多副本会重复执行），由部署环境的定时任务或人工触发。

### 11. pHash 参考索引在构建期用 Node 生成，算法与浏览器共用同一份 TypeScript

- 算法：64-bit DCT pHash——灰度 → 缩放到 32×32 → 二维 DCT → 取左上 8×8 低频 → 去掉直流分量 → 以中位数为阈值。实现放在 `src/lib/image/phash.ts`，输入为 RGBA 像素，不依赖 DOM，Node 脚本与后续的浏览器识别直接 import 同一文件。
- 构建脚本用 `.ts` 编写，由 Node 24 自带的类型擦除直接运行；图片解码用 `sharp`（仅开发依赖）。
- 参考图取 YGOPRODeck `cards_small/{id}.jpg`，在 Node 里下载没有跨域问题；下载结果缓存在 `scripts/.cache/`（不入库），并发受限并带重试。
- 标准卡与灵摆卡各有一套插图裁剪比例，写在索引元数据里；索引带 `algorithm` 标识，裁剪参数变化就换算法版本。裁剪比例的最终标定在识别变更中用 MD 实拍截图完成，本变更只要求「参考图与截图用同一份参数、且可追溯」。

实现时定下来的细节：

- 算法标识 `dct64-crop1`。裁剪比例按整卡的比例记：标准卡 `{0.138, 0.113, 0.866, 0.726}`、灵摆卡 `{0.157, 0.113, 0.847, 0.616}`（在 268×391 参考图上为 195×240、185×197，比插图边框各往里收 4 像素）。`kind` 由 YGOPRODeck 的 `type` 含 `Pendulum` 判定，实现与裁剪换算都在 `src/lib/image/artwork.ts`。索引文件只有 `algorithm`、`reference`、`crops`、`entries` 四个字段，条目按卡号升序，不含生成时间——同一份输入两次构建逐字节一致。
- 失败分两类。404 表示这张卡没有参考图：跳过并在报告里列出，仍写出索引（全量实测 0 张）。网络错误、超时、5xx、图解不开：整次构建失败、不覆盖旧索引，重跑从缓存续上。抓取层只对网络错误、408 / 429 / 5xx 重试（`retries: 3`，第 n 次等 n × 500 毫秒），其他 4xx 是明确答复不重试；图源用 200 回了错误页时删掉这份缓存，免得坏文件一直留在缓存里。
- 并发 8，全量 14,735 张新下载约 30 张每秒（实测 705 秒）；全部命中缓存时 18 秒。
- 真实卡图上的稳定性（1,817 张：全部灵摆卡 + 每隔 10 张）：缩到一半再按 JPEG 70 重编码，汉明距离均值 1.25、最大 6；半尺寸 WebP 80 均值 1.29、最大 6；0.75 倍 + JPEG 80 均值 0.60；0.6 倍 + JPEG 60 均值 1.35、最大 8（1 张超过 6）。PNG 重编码距离全为 0。阈值 ≤ 10 的余量成立。
- 已知数据特征：有 17 组不同卡号共用同一张 `cards_small` 小图（哈希相同）。识别变更必须处理并列候选（按禁限、卡池、所在区域消歧，或让用户在几个候选里选），不能假定最低距离唯一。
- 测试用的合成卡图必须是宽频谱的（24 组频率、相位随 seed 变化的正弦条纹叠加）。只激发少数频率的图，DCT 系数的中位数落在 0 附近，接近零的系数会被压缩噪声随机翻转，距离能到 8，比真实卡图还不稳。

*备选*：256-bit（16×16）pHash，区分度更高但检索成本翻倍，且实测 64-bit 已有足够余量（真匹配 ≤ 10，干扰项 ≥ 14），先用 64-bit。

### 12. 卡图展示走外部 CDN，不使用 canvas

展示用卡图来自百鸽 CDN（`cdn.233.momobako.com/ygoimg/{sc|jp|en}/{卡号}.webp`），失败时回退到 YGOPRODeck 小图。因为这两个图源都不对本站开放跨域，本变更的功能（编辑、分享）只把它们当 `<img>` 显示，不做 canvas 合成；需要合成分享长图时再另行解决图源。使用原生 `<img>`（懒加载、显式宽高、`no-referrer`）而不走 `next/image`，避免为上万张外域缩略图引入图片优化配置。

实现时（2026-12-21）用 curl 核实：百鸽 CDN 用后缀 `!half`（200×290）、`!thumb2`（82×120）取缩略图，三个语言目录写法相同，没有防盗链，也没有 CORS 头；YGOPRODeck 的 `cards_small` 为 268×391。组件在主图源失败时换备用图源，两者都失败显示占位图；图片若在脚本加载完成之前就已失败，`onError` 收不到事件，因此挂载后补查一次 `complete && naturalWidth === 0`。

### 13. 本地持久化用带版本号的 localStorage

key 形如 `mdt:decks:v1`、`mdt:current-deck:v1`，所有读写集中在一个存储模块里，统一处理 JSON 解析失败、版本不符与 `localStorage` 抛异常的情况。失败时回退为空白卡组并提示，不中断使用。服务端只保存「被分享出去的卡组」，用户的编辑草稿不自动上传。

### 14. 测试用 Node 内置的 `node --test`，不加依赖

- `pnpm test` 就是 `node --test` 加文件通配。Node 24 自带类型擦除，测试文件和被测文件都是 `.ts`，因此全项目约定：只用可擦除的 TS 语法（不用 `enum`、参数属性、命名空间），相对导入带 `.ts` 后缀。
- 测的是纯逻辑：搜索、模型、校验、编解码、分享、pHash、数据合并函数、分享内容校验、标识生成、限流器（注入时钟）、API 响应构造。
- 需要数据库的行为（迁移、保存与读取）用 `curl` 对着本地 compose 起的服务做命令级验收；页面行为在浏览器里手动验收，验收步骤写在任务里。

### 15. 容器化：多阶段构建 + standalone 产物

`Dockerfile` 分依赖安装、构建、运行三个阶段，运行阶段只带 `next build` 的 standalone 产物；`docker-compose.yml` 含 `app` 与 `db` 两个服务，数据库数据放在卷里。npm 源与基础镜像通过构建参数可替换（国内网络需要镜像源），配置通过 `DATABASE_URL` 等环境变量注入，`.env.example` 列出全部变量。

### 目录结构

```
md-deck-tools/
├─ scripts/                      # 构建期与运维脚本（.ts，Node 直接运行）
│  ├─ lib/                       #   抓取缓存、合并、下载器
│  ├─ build-cards.ts             #   → public/data/cards.json / banlist.json / manifest.json
│  ├─ build-phash.ts             #   → public/data/phash-index.json
│  └─ prune-shares.ts            #   清理过期分享
├─ db/migrations/                # 按序号命名的 SQL 迁移
├─ public/data/                  # 版本化产物，入库
├─ src/
│  ├─ app/
│  │  ├─ api/                    # Route Handler：health、decks、decks/[id]
│  │  ├─ editor/  deck/          # 页面
│  │  └─ layout.tsx  page.tsx    # 首页
│  ├─ server/                    # 后端专属代码，不进客户端 bundle
│  │  ├─ api/                    #   响应与错误构造
│  │  ├─ db/                     #   连接池、迁移执行器
│  │  ├─ repositories/           #   shared-decks
│  │  └─ services/               #   分享：校验、标识、限流
│  ├─ instrumentation.ts         # 启动钩子：执行迁移
│  ├─ components/
│  │  ├─ cards/                  # CardImage、CardSearchBox、CardName
│  │  ├─ deck/                   # DeckZones、DeckValidationPanel、ImportExport、ShareMenu、DeckList
│  │  └─ ui/                     # 通用控件
│  ├─ lib/
│  │  ├─ catalog/                # 类型、加载、搜索
│  │  ├─ deck/                   # 类型、模型、校验
│  │  ├─ codec/                  # passcodes 打包、ydk、ydke
│  │  ├─ share/                  # 内嵌链接编解码、分享卡组的结构定义
│  │  ├─ image/                  # phash
│  │  ├─ storage/                # localStorage
│  │  └─ i18n/                   # strings.zh-CN.ts
│  └─ hooks/
├─ Dockerfile  docker-compose.yml  .env.example
```

## Risks / Trade-offs

- [匿名写接口被滥用（刷量、把服务端当免费存储）] → 按 IP 限流、请求体大小与字段上限、过期清理；标识不可猜测。多副本部署时限流是各进程独立的，需要换 Redis——列入待解决问题。
- [数据库不可用时分享功能受影响] → 内嵌链接完全不依赖数据库；查看页对 `s` 参数给出明确的错误提示；健康检查暴露数据库状态。
- [英文名连接失败或重名，导致 MD 标记 / 中文名缺失] → 构建报告列出未匹配与重名项；搜索同时支持英 / 日 / 中与卡号；已有人工别名表（`MD_NAME_ALIASES`），新出现的本地化名加一行即可，失效的别名会出现在报告里便于清理。
- [MD 简中客户端名称与 yaml-yugi 的简中译名不一致] → 属于已知差异，一期不解决；搜索可用英文名或卡号兜底，列入待解决问题。
- [禁限表按 Konami ID 映射，个别条目在 YGOPRODeck 中没有对应卡号，或数据源更新晚于游戏内调整] → 未映射条目写进构建报告；文件与界面都标注来源与生效日期，更新时只重建数据文件。
- [数据源结构变化导致构建失败] → 脚本在写入前校验关键字段，失败时以非零退出码结束并保留旧产物；先写临时文件再改名。
- [启动时自动迁移在多副本下并发执行] → 迁移执行器用 PostgreSQL 咨询锁串行化；迁移只前进、只做增量变更，回滚靠代码回退兼容旧表结构。
- [卡图 CDN 防盗链或下线] → 主备图源回退加占位图；图源地址集中在常量里，便于替换。
- [pHash 参考裁剪与 MD 截图裁剪不一致，影响后续识别准确率] → 裁剪参数随索引版本化；识别变更先用实拍截图标定，必要时只重建索引。
- [链接或导入文件里的卡号在本站卡片库中不存在（对方游戏版本更新）] → 以「未知卡号」占位保留，不丢弃、不崩溃。
- [localStorage 被清空或不可用] → 回退空白卡组；分享链接与导出文件是主要的跨设备流转方式。
- [`node --test` 不能直接渲染组件，页面回归靠手动] → 把逻辑尽量放在纯函数里测；页面的验收步骤逐条写进任务；以后需要时再单独引入端到端工具。

## Migration Plan

全新项目，无存量数据需要迁移。

首次部署：`docker compose up -d --build`，应用启动时自动建表。此后每次发布只追加新的迁移文件，启动时自动执行。

数据更新流程（卡片库）：执行 `pnpm data:build && pnpm data:phash` → 检查构建报告 → 把 `public/data/` 下的产物一并提交 → 正常部署。

回滚：代码回退到上一版镜像即可，前提是迁移只做增量变更（新增表、新增可空列），旧代码能在新表结构上运行。数据库备份用 `pg_dump`；丢失数据库只影响服务端分享，内嵌链接与本地卡组不受影响。

## Open Questions

- 是否需要维护一份 MD 简中客户端名称表，用于对齐游戏内显示的卡名。
- 灵摆卡参考图的精确裁剪比例（待用 MD 实拍截图标定）。
- MD 游戏内卡组排序的精确规则（留给识别变更）。
- 多副本部署时限流需要共享存储（Redis），单机阶段先不做。
- 是否以及何时加入账号体系；加入后分享可以归属到用户，过期策略也会随之调整。
