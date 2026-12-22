## 1. 工程骨架

- [x] 1.1 初始化 Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS 4 工程，使用 pnpm 与 ESLint；`package.json` 提供 `dev` / `build` / `start` / `lint` / `test` / `data:build` / `data:phash` / `db:up` / `db:down` / `shares:prune` 脚本；`next.config.ts` 开启 `output: 'standalone'`。验证：`pnpm install && pnpm build && pnpm lint` 均以退出码 0 结束。
- [x] 1.2 测试约定：`pnpm test` 为 Node 内置的 `node --test` 加文件通配，不引入任何测试依赖；全项目只用可擦除的 TS 语法，相对导入带 `.ts` 后缀，并在 `tsconfig.json` 中打开对应选项。验证：一个冒烟用例通过；故意加入一个失败断言时 `pnpm test` 退出码非 0，改回后恢复为 0。
- [x] 1.3 文案集中管理：新增 `src/lib/i18n/strings.zh-CN.ts`，界面文案全部经该模块引用。验证：`rg -n '[一-龥]' src/app src/components` 的命中只包含注释，不含直接写在 JSX 里的界面文案。
- [x] 1.4 全局布局与首页：页头、页脚（卡片库版本号、生成时间、数据来源声明）、三个入口（编辑卡组、导入 YDK / YDKE、卡组码查询「即将上线」）。验证：手动验收——`pnpm dev` 后打开 `/`，三个入口与版本号可见。
- [x] 1.5 `CardImage` 组件：原生 `<img>`、懒加载、显式宽高、`no-referrer`，主图源（百鸽 CDN）失败回退到备用图源（YGOPRODeck 小图），两者都失败时显示占位图；图源地址集中为常量。验证：手动验收——在浏览器开发者工具中阻断主图源请求，确认回退到备用图源；再阻断备用图源，确认出现占位图；用 curl 确认缩略图后缀的写法并写进常量旁的注释。

## 2. 数据管线与卡片库

- [x] 2.1 抓取缓存模块 `scripts/lib/fetch-cache.ts`：磁盘缓存（`scripts/.cache/`，加入 `.gitignore`）、`--refresh` 强制刷新、请求失败时回退到旧缓存并给出告警。验证：`node --test` 注入模拟 fetch（200 与 500 两种响应），断言缓存写入、回退与告警行为。
- [x] 2.2 pHash 算法 `src/lib/image/phash.ts`（输入 RGBA 像素与宽高，输出 16 位十六进制；另提供 `hammingDistance`）。验证：`node --test` 断言同一张图重复计算结果相同；缩放 50% 并以 JPEG 质量 70 重编码后汉明距离不超过 6；两张明显不同的合成图距离不小于 20。
- [x] 2.3 合并与规范化纯函数 `scripts/lib/merge-cards.ts`：英文名规范化、按英文名连接 YGOPRODeck 与 yaml-yugi 的 `master-duel-raw.json`、派生额外卡组标记、按 Konami ID 映射生成 Master Duel 禁限表（`source` 为 `master-duel`，带生效日期）、计算内容哈希作为版本号。验证：`node --test` 用小样本覆盖未匹配、重名、缺字段、禁限表条目无对应卡号四种情况；同样输入两次得到相同 `version`，改动一条记录后 `version` 变化。
- [x] 2.4 构建脚本 `scripts/build-cards.ts`：串联 2.1 与 2.3，先写临时文件再改名，输出 `public/data/cards.json`、`banlist.json`、`manifest.json` 与构建报告（未匹配、重名、统计）。验证：`pnpm data:build` 成功；连续运行两次 `version` 相同；把数据源地址指向不可达地址后运行，退出码非 0 且原有产物文件未被改动。
- [x] 2.5 构建脚本 `scripts/build-phash.ts`：并发受限地下载 `cards_small` 参考图（缓存 + 重试 3 次），`sharp` 解码，按标准 / 灵摆两套裁剪比例计算哈希，输出 `public/data/phash-index.json`（含 `algorithm` 与裁剪比例）。验证：`pnpm data:phash` 成功且脚本自检通过（条目数等于取得参考图的卡片数、所有哈希为 16 位十六进制、灵摆卡 `kind` 为 `pendulum`）；连续运行两次产物字节一致。
- [x] 2.6 运行时卡片库 `src/lib/catalog/`：类型定义、单例加载器（并发请求去重、失败后可重试）、`cardsById` 映射、名称回退函数。验证：`node --test` 断言并发调用只触发一次 fetch、失败后可重试、名称回退顺序为简中 → 日文 → 英文；手动验收——让 `cards.json` 返回 500 时页面显示「重试」，点击后恢复。（静态资源给不出真 500，手动验收以移走文件产生的 404 模拟失败并点击「重试」恢复；500 路径由测试覆盖）
- [x] 2.7 搜索 `src/lib/catalog/search.ts`：规范化（NFKC、小写、去首尾空白）、卡号精确 / 名称完全 / 前缀 / 包含四级相关度、MD 卡池优先、默认仅 MD 卡池、最多 60 条。验证：`node --test` 覆盖 spec「按名称或卡号搜索卡片」的全部 Scenario；手动验收——在编辑器搜索「青眼白龙」「89631139」「blue-eyes white」。（编辑器页面在 6.x 才有：三条查询先对真实 cards.json 用探针验证通过，界面验收随 6.2 一起做）

## 3. 卡组模型、校验与本地存储

- [x] 3.1 `src/lib/deck/types.ts` 与 `model.ts`：`createDeck` / `addCard` / `changeCount` / `removeCard` / `replaceAll` / `clearDeck` / `duplicateDeck` / `groupCards`，全部为不可变更新。验证：`node --test` 覆盖 spec「卡组数据模型」与「卡组编辑操作」中不涉及界面的全部 Scenario。（另加 `renameDeck` 供 3.4 重命名使用）
- [x] 3.2 校验 `src/lib/deck/validate.ts`：输出问题列表（类型、卡号、当前值、上限），禁限表来源随结果带出。验证：`node --test` 覆盖 spec「卡组合法性校验」的全部 Scenario。（另加 `problem-text.ts` 做问题 → 界面文案映射，测试对齐 spec 措辞；禁限表 limit 2（准限制）同样按上限校验）
- [x] 3.3 本地存储 `src/lib/storage/decks.ts`：版本化 key、卡组列表与当前卡组的读写、解析失败回退为空白卡组、localStorage 不可用时降级为内存。验证：`node --test` 注入会抛异常与返回损坏 JSON 的两种 storage 桩；手动验收——加卡后刷新，内容保持不变。（`createDeckStorage` 注入 `StorageLike`，损坏/版本不受支持置 `reset`、不可用置 `memoryOnly`；浏览器接线在 6.3，手动验收与 6.3 合并进行）
- [x] 3.4 卡组列表 UI：新建、重命名、切换、删除（需确认）。验证：手动验收——重命名后列表更新；删除最后一副卡组后出现空白卡组。（`store.ts` 无框架状态 + `useSyncExternalStore` 接线，13 用例；删除用行内确认而非原生弹窗；`/editor` 先挂列表壳，骨架在 6.1 补全；CDP 探针 6 场景全过）

## 4. 编解码

- [x] 4.1 `src/lib/codec/passcodes.ts`：`uint32[]` 与小端字节互转、宽松 base64 解码（标准与 URL 安全字母表、有无填充）、标准 base64 编码。验证：`node --test` 断言 `[89631139]` 编码为字节 `a3 a9 57 05` 与文本 `o6lXBQ==`，且 `o6lXBQ` 解码得到相同卡号。（解码位组装有真 bug 已修：输出字节后须丢弃 acc 已用高位；9 用例，向量经 Node Buffer 独立核对）
- [x] 4.2 `src/lib/codec/ydk.ts`：解析（错误带行号）与生成。验证：`node --test` 覆盖 spec「YDK 解析」与「YDK 生成」的全部 Scenario，含导出再解析的往返测试。（8 用例；曾踩坑：# 开头的区段头必须先于「# 注释跳过」判断，否则被当注释吞掉）
- [x] 4.3 `src/lib/codec/ydke.ts`：解析与生成。验证：`node --test` 覆盖 spec「YDKE 解析」与「YDKE 生成」的全部 Scenario；另取一条由外部工具生成的 YDKE 链接作为固定样本做互操作断言，并把样本来源写进测试文件注释。（12 用例；互操作样本取自 Project Ignis ydke.js README，并在隔离目录实跑该包核对；生成对齐生态规范——EDOPro toURL 恒定带末尾 `!`，我们也带，与「末尾多出的 `!` 可解析」呼应）
- [x] 4.4 `src/lib/share/links.ts`：`encodeShareLink` 与 `decodeShareLink`。验证：`node --test` 覆盖 spec「内嵌链接编码」与「解析内嵌链接」的全部 Scenario。（9 用例；复用 ydke.ts 抽出的 parseBase64Segments；URL 安全断言针对参数值而非查询串分隔符）
- [x] 4.5 导入导出 UI：粘贴文本框、文件选择与拖放、格式自动识别、导入前确认、下载 `.ydk`、复制 YDKE 与 YDK 文本、剪贴板不可用时显示文本。验证：手动验收覆盖 spec「导入导出入口」的全部 Scenario。（纯逻辑 `codec/import-text.ts` 与 `clipboard.ts` 12 用例；`/editor?import=1` 自动展开；行内确认取消/继续、解析失败不改卡组、文件去扩展名命名、下载逐字节一致、剪贴板拒绝/缺失回退均经 CDP 9 场景验收；未知卡号数据层保留已验证，卡片占位视觉验收随 6.4）

## 5. 后端

- [x] 5.1 数据库与迁移：`docker-compose.yml`（`db` 服务为 postgres:16-alpine，数据放持久卷，宿主端口默认 5433 以免与本机其他 Postgres 冲突）、`db/migrations/0001_init.sql`（`shared_decks` 与 `schema_migrations`）、`src/server/db/`（`pg` 连接池、带咨询锁的迁移执行器）、`src/instrumentation.ts`（启动时执行迁移）、`.env.example`。验证：`pnpm db:up && pnpm dev` 后用 `docker compose exec db psql` 确认两张表存在且 `schema_migrations` 有 1 条记录；重启应用后记录数不变。（卡号用 BIGINT[] 存 uint32 全范围并加 CHECK 约束；启动迁移带重试，失败不拖垮进程以便 health 报 503；3 个迁移器单测 + 实库重跑幂等验证通过）
- [x] 5.2 API 约定与健康检查：`src/server/api/`（成功与失败响应构造、错误类、未捕获异常处理）、`GET /api/health`。验证：`node --test` 断言响应构造函数的输出格式；`curl` 得到 200 与 `{data:{status:"ok",...}}`；`docker compose stop db` 后返回 503 与 `db_unavailable`，响应中不含堆栈。（`responses.ts` 6 用例覆盖 200/201/400/429/500 不泄露堆栈；连接池加 3s 超时；实跑 curl 验证 DB 正常 200 带卡片库版本、停库 503 `db_unavailable` 无堆栈、恢复后重回 200）
- [x] 5.3 分享接口：`src/server/repositories/shared-decks.ts`、`src/server/services/shares.ts`（标识生成、内容校验、固定窗口限流器）、`POST /api/decks`、`GET /api/decks/[id]`（刷新最后访问时间）。验证：`node --test` 覆盖标识格式与唯一性、内容校验的每种非法情况、限流器的三个 Scenario（注入时钟）；`curl` 走通保存 → 读取 → 不存在的标识返回 404，非法内容返回 400，同一 IP 连续 31 次保存后第 31 次返回 429 并带 `Retry-After`。（12 位 Crockford base32 无模偏差生成；请求体 16KB 上限；仓储 BIGINT[] 转 number；16 个新用例全套 203/203 通过；实跑 curl 201/200+touch/404/400/第 31 次 429 带 Retry-After/换 IP 201 全过）
- [x] 5.4 分享 UI 接线：「复制分享链接」（保存到服务端）与「复制内嵌链接」；保存失败时的「改用内嵌链接」；查看页支持 `/deck?s=`（加载状态、不存在提示）。验证：手动验收覆盖 spec「服务端保存分享」「保存失败时回退到内嵌链接」的全部 Scenario，其中保存失败用开发者工具阻断 `/api/decks` 请求来模拟。（`SharePanel` 接入 `EditorShell`；CDP 探针 11 场景全过：内嵌零请求、短链 201 复制、阻断 `/api/decks` 回退内嵌、剪贴板拒绝回退只读文本、`/deck?s=` 加载/不存在/非法格式提示）
- [x] 5.5 查看页参数优先级：`s` > `d` > `code`。验证：手动验收覆盖 spec「分享查看页」「预留官方卡组码参数」的全部 Scenario。（纯逻辑 `view-params.ts` / `api-client.ts` / `store.importDeck` 6 用例；`DeckViewer` + `DeckZonesGrid` + `DeckValidationPanel`；CDP 覆盖内嵌打开、多参数优先级、复制到编辑器新建当前卡组、复制 YDKE / 下载 YDK、只读无编辑按钮、无效链接与 code 占位返回首页）
- [x] 5.6 清理脚本 `scripts/prune-shares.ts`（`--dry-run`，保留期可配置）。验证：手工把一行分享的 `last_accessed_at` 改到 200 天前后，`--dry-run` 只报告 1 条且行数不变；正式运行后该行被删、其余保留。（`src/server/services/prune-shares.ts` + 5 用例，CLI 支持 `--dry-run` / `--retention-days` / `SHARE_RETENTION_DAYS` 并自动加载 `.env.local`/`.env`，非法参数退出码 2；全套 214/214 通过；实库 44 行 → dry-run 报 1 行数不变 → 正式运行删 1 剩 43）
- [x] 5.7 容器化：`Dockerfile`（多阶段，运行阶段只带 standalone 产物，npm 源与基础镜像可通过构建参数替换）、compose 的 `app` 服务。验证：`docker compose up -d --build` 后 `curl /api/health` 返回 200；保存一个分享后 `docker compose restart`，该分享链接仍可打开。（deps→build→runner 三阶段，`NODE_IMAGE`/`NPM_REGISTRY` 构建参数；runner 仅 standalone + `.next/static` + `public` + `db/migrations`，非 root 运行并带 HEALTHCHECK；`.dockerignore` 排除 `.env*`；顺带把 migrate.ts 默认路径改为静态可界定写法消除 Turbopack「追踪整个项目」告警并补默认路径单测；实跑 health 200、分享 rdsgrf8nqmzq 重启后 API 与 /deck?s= 页均 200）

## 6. 编辑器页面

- [x] 6.1 `/editor` 页面骨架：搜索区（含「仅 MD 卡池」开关）、卡组区（主 / 额外 / 侧，带张数与上限）、校验面板、工具栏（导入导出、分享、复制卡组、清空、卡组列表）；宽屏双栏，窄屏上下堆叠。验证：手动验收——在 1280px 与 390px 两种视口下主要区域可见且无横向滚动。（`CardSearchPanel` + `EditorShell` 重写为 lg:grid-cols-2 双栏、`DeckToolbar` 行内清空确认 + `store.duplicateCurrent`；CDP 探针 13 断言全过：1280px 左搜索右卡组两栏各 604px、390px 堆叠，两视口 scrollWidth=clientWidth 无横向滚动，主要区域 aria-label 全部可见，冒烟搜索「青眼白龙」加卡进主卡组并触发张数校验；截图 61-editor-1280/390.png；测试 216/216、lint 全绿）
- [x] 6.2 编辑交互接线：搜索结果加卡（额外卡组的卡只进入额外）、卡片的「+」「−」、删除、替换（搜索并选择新卡）、清空确认。验证：手动验收逐项操作，核对张数与校验面板的变化与 spec「卡组编辑操作」一致。（DeckZonesGrid 加可选 store/catalog：每卡「+1/−1/删除/替换」控件 + 行内替换选卡面板，分享查看页不传保持只读；CDP 探针 40+ 断言全过——搜索结果加卡区向正确、±1 到 0 移除、删除全部份数、替换先取消不改卡组后替换保留张数（×2 替换 + 原 1 张 = ×3）且不影响其他区、清空取消不变/确认清空/空卡组禁用，校验面板张数全程跟随；顺带补验 2.7 三条 UI 搜索（青眼白龙 / 89631139 / blue-eyes white）与「仅 MD 卡池」开关双向切换（非 MD 素材 Ankuriboh）；修了 lg:grid-cols-10 下控件按钮文字竖排换行 → 8 列 + whitespace-nowrap）
- [x] 6.3 自动保存与载入：每次变更写入本地存储；支持用 `/editor?d=...&n=...` 的内容新建当前卡组。验证：手动验收——加卡后刷新内容保持；从分享查看页点击「复制到编辑器」后编辑器显示该卡组。（store 每次变更已持久化；EditorShell 挂载 effect 用 `decodeShareLink` 解析 URL 的 d/n 导入为新当前卡组后 `replaceState` 清参，`useRef` 防 StrictMode 双跑；CDP 探针 20+ 断言全过——加卡刷新后 1/45 保持且 `mdt:decks:v1` 含卡号、`?d=&n=` 导入「链接载入验收」为当前（列表 2 副）且刷新仍 2 副不重复导入、d 放整条 ydke:// 链接宽容解析通过、无 n 默认名「新卡组」、/deck?s=rdsgrf8nqmzq 点「复制到编辑器」后编辑器显示「容器持久化验收」主卡组 ×2 青眼白龙）
- [x] 6.4 未知卡号与「不在 MD」的展示：占位卡与标记。验证：手动验收——导入含未知卡号的 YDK 后出现「未知卡号 12345678」。（CDP 探针 9 断言全过：空卡组导入免确认直接生效；未知卡号条目显示「未知卡号 12345678」+「未知卡号」徽标，两级图源都 404 后渲染占位 div；Ankuriboh 带「不在 MD」徽标、青眼白龙无徽标；校验面板同步「Ankuriboh不在 MD 卡池」与张数 3 张；刷新后未知卡号仍在——数据层保留原始卡号呼应 4.5；截图 64-unknown-cards.png 目检通过）

## 7. 收尾

- [x] 7.1 README：本地开发步骤（含 `pnpm db:up`）、数据更新流程（`pnpm data:build && pnpm data:phash`）、部署方式（docker compose）、过期分享清理、目录结构、数据来源与许可声明（YGOPRODeck、yaml-yugi / Yugipedia、卡图 CDN）。验证：按 README 的步骤在干净的检出目录上执行 `pnpm install && pnpm db:up && pnpm data:build && pnpm dev` 能打开站点。（验收 2026-12-21：/tmp/mdt-fresh 干净检出按 README 走 `pnpm install` → `COMPOSE_PROJECT_NAME=mdt-fresh pnpm db:up`（独立端口 5434 不扰原库）→ `pnpm data:build` → `PORT=3211 pnpm dev`，curl `/` 200、`/editor` 200、`/api/health` 200 且 `{"status":"ok","db":"ok","version":"cdcc6eb23a1d7816"}`——迁移自动执行、卡片库就绪。如实记录：yaml-yugi 网络源在演练中两次 900s 超时 / fetch failed 未完成，README 已有「数据源不可达时用 MDT_SOURCE_MASTER_DUEL 指向本地 master-duel-raw.json」的覆盖路径，演练即用该覆盖路径完成并验证其可用；数据更新流程的完整网络路径以 2.4 首次构建的缓存与产物为准）
- [x] 7.2 全量校验。验证：`pnpm lint && pnpm test && pnpm build` 全部以退出码 0 结束。（lint 0、test 216/216 全过 0 失败、build 0 且路由表完整——/、/editor、/deck、/api/*）
