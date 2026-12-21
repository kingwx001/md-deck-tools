# MD 卡组工具（md-deck-tools）

游戏王 Master Duel 的卡组工具站点：卡组截图识别（规划中）、卡组编辑、YDK / YDKE 编解码、卡组码与链接分享。自建替代品，不依赖任何闭源第三方服务；截图识别与编解码全部在浏览器端完成，截图不上传。

技术栈：Next.js 16（App Router，`output: "standalone"`）+ React 19 + TypeScript（strict，只用可擦除语法）+ Tailwind CSS 4；测试用 Node 内置 `node --test`，不引入测试框架。

## 本地开发

前置要求：Node.js ≥ 24、pnpm 10、Docker（跑 Postgres 16）。

```bash
pnpm install          # 安装依赖
cp .env.example .env.local
pnpm db:up            # 启动 docker compose 的 db 服务（宿主端口默认 5433）
pnpm dev              # 开发服务器，默认 http://localhost:3000
```

数据库迁移在应用启动时自动执行（带咨询锁，可多实例并发）；分享保存 / 查看依赖数据库，数据库不可用时站点其余功能不受影响（健康检查 `GET /api/health` 会报 503 `db_unavailable`）。

停止数据库：`pnpm db:down`（数据保留在 docker 卷 `md-deck-tools_db_data` 里）。

测试与静态检查：

```bash
pnpm test             # node --test，纯逻辑用例（编解码、模型、校验、构建脚本等）
pnpm lint             # ESLint
pnpm build            # next build
```

## 卡片库数据

运行时数据在 `public/data/`（`cards.json`、`banlist.json`、`manifest.json`、`phash-index.json`），由构建脚本从公开数据源生成并随仓库提供——全新检出不开跑数据构建即可使用；要更新到最新数据再跑下面的脚本。抓取缓存在 `scripts/.cache/`（已 gitignore，不入仓库）。

```bash
pnpm data:build       # 抓取并合并卡片数据 → cards.json / banlist.json / manifest.json
pnpm data:phash       # 下载参考小图并计算感知哈希 → phash-index.json（截图识别用）
```

数据源（均可用环境变量指到别的地址或本地文件副本，见 `scripts/lib/sources.ts`）：

| 数据 | 来源 | 覆盖环境变量 |
| --- | --- | --- |
| 卡片信息（英文名、类型、卡号等） | [YGOPRODeck API](https://db.ygoprodeck.com/api-guide/) | `MDT_SOURCE_YGOPRODECK` |
| Master Duel 卡池（卡号、稀有度、简中/日文名） | [yaml-yugi](https://github.com/DawnbrandBots/yaml-yugi)（数据来自 Yugipedia）的 `master-duel-raw.json` | `MDT_SOURCE_MASTER_DUEL` |
| Master Duel 禁限表 | [yaml-yugi-limit-regulation](https://github.com/DawnbrandBots/yaml-yugi-limit-regulation)（GitHub Pages 失败自动改走 GitHub API） | `MDT_SOURCE_BANLIST` |
| pHash 参考小图 | YGOPRODeck `cards_small`（构建时下载，缓存于 `scripts/.cache/cards_small/`） | — |

`pnpm data:build` 先查缓存再抓取，抓取失败回退到旧缓存并告警；连续两次构建内容不变时 `version`（内容哈希）不变。`pnpm data:phash` 支持断点续跑（已下载的参考图直接用缓存），参考图 404 的卡跳过并写进构建报告。页面页脚展示当前卡片库版本与生成时间。

### 数据来源与许可声明

- 卡片数据来自 [YGOPRODeck](https://ygoprodeck.com) 与 [yaml-yugi / Yugipedia](https://yugipedia.com)，分别遵循其 API 使用条款与站点版权声明。
- 卡图来自百鸽 CDN（`cdn.233.momobako.com`，主图源）与 YGOPRODeck 小图（备用图源），仅作展示用途；地址集中在 `src/lib/catalog/image-sources.ts`。
- 《游戏王》卡牌文本与图片版权归 Studio Dice / SHUEISHA / TV TOKYO / KONAMI 所有。本项目是非官方的工具站点，与 Konami 无关。

## 部署（docker compose）

```bash
docker compose up -d --build   # 构建 app 镜像并连同 db 一起启动，宿主端口默认 3000（APP_PORT 可改）
curl http://localhost:3000/api/health
```

- `app` 镜像多阶段构建，运行阶段只带 standalone 产物、静态资源与迁移文件，非 root 运行；基础镜像（`NODE_IMAGE`）与 npm 源（`NPM_REGISTRY`）可用构建参数替换。
- 数据放在持久卷 `db_data`，`docker compose restart` 后分享仍在。
- compose 项目名在 `docker-compose.yml` 里固定为 `md-deck-tools`：同一台机器上的多份检出共享同一个 db 容器与数据卷；需要隔离时用 `COMPOSE_PROJECT_NAME=<名字> pnpm db:up` 覆盖。
- 数据库连接串、限流参数、保留期等配置见 `.env.example`（compose 自动读取 `.env`）。

## 过期分享清理

分享按 `last_accessed_at` 判定过期，默认保留 180 天（`SHARE_RETENTION_DAYS` 可调）：

```bash
pnpm shares:prune --dry-run              # 只报告会删多少条，不改数据
pnpm shares:prune                        # 正式清理
pnpm shares:prune --retention-days 90    # 临时改保留期
```

定时部署可以在宿主的工程目录（装好依赖、配好 `DATABASE_URL`）用 cron 跑 `pnpm shares:prune --dry-run` / `pnpm shares:prune`；清理走的是数据库直连，不依赖应用容器。

## 目录结构

```
├── db/migrations/          # SQL 迁移（shared_decks 与 schema_migrations）
├── scripts/
│   ├── build-cards.ts      # pnpm data:build 入口
│   ├── build-phash.ts      # pnpm data:phash 入口
│   ├── prune-shares.ts     # pnpm shares:prune 入口
│   └── lib/                # 抓取缓存、合并规范化、数据源定义（含构建脚本测试）
├── public/data/            # 卡片库产物（cards / banlist / manifest / phash-index）
├── src/
│   ├── app/                # 路由：/（首页）、/editor（编辑器）、/deck（分享查看）、/api/*
│   ├── components/         # UI 组件（cards / catalog / deck / editor / layout / share）
│   ├── hooks/              # useCatalog / useDecks / useManifest
│   ├── lib/                # 纯逻辑：编解码（codec）、卡组模型（deck）、卡片库（catalog）、
│   │                       #   分享链接（share）、本地存储（storage）、i18n 文案、pHash（image）
│   └── server/             # 数据库连接与迁移、API 响应构造、仓储、服务（限流、清理）
├── docker-compose.yml      # db + app 两个服务
├── Dockerfile              # 多阶段构建（deps → build → runner）
└── openspec/               # 规格与变更管理
```

## 开发约定

- 界面文案全部集中在 `src/lib/i18n/strings.zh-CN.ts`，不直接写在 JSX 里。
- 相对导入带 `.ts` / `.tsx` 后缀；只使用 TypeScript 可擦除语法（无 enum / 参数属性 / 命名空间）。
- 测试文件与被测模块同目录，`pnpm test` 用 `node --test` 跑全部 `*.test.ts`。
- 工程细节与设计决策见 `AGENTS.md` 与 `openspec/`。
