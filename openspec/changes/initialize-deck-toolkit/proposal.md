## Why

Master Duel 玩家目前主要靠截图分享卡组，手动抄卡组既繁琐又容易出错；而现有工具 GetDeck 没有开源许可证，且卡组码生成、查询依赖其闭源后端，无法自托管或二次开发。本项目要自建一个可长期演进的替代品：先搭好前后端一体的工程地基、浏览器端卡片库、卡组模型、编解码与分享能力，并为后续的截图识别和 Konami 官方卡组码查询提供可扩展的后端。

## What Changes

- 初始化 Next.js 16 全栈工程（App Router）+ React 19 + TypeScript + Tailwind CSS 4，使用 pnpm；页面是前端，Route Handler 是后端，同一进程部署。界面简体中文优先，文案集中管理。不引入测试框架：纯逻辑测试用 Node 内置的 `node --test`。
- 建立卡片数据管线：构建期合并 YGOPRODeck 与 DawnbrandBots/yaml-yugi 数据，生成带版本号的卡片库（卡号 password、Konami cid、中/日/英文名、类型、是否在 MD 卡池、禁限信息）和 64-bit pHash 参考索引（区分标准卡与灵摆卡的插图区域）；产物随应用发布，运行期不依赖外部 API。
- 定义卡组内部数据模型（主卡组 / 额外卡组 / 侧卡组）与合法性校验规则（主卡组 40–45 张、额外与侧卡组各不超过 15 张、同名卡合计不超过 3 张且遵守禁限卡表）。
- 实现手动卡组编辑器：按中/日/英文名或卡号搜索、加卡与减卡、替换、删除、复制卡组与清空、本地卡组列表；编辑结果保存在浏览器本地。
- 实现卡组导入导出的编解码：YDK 文本与 YDKE 链接的解析和生成，支持粘贴、文件导入与复制、下载导出。
- 搭建后端骨架：统一的 API 响应与错误格式、健康检查、启动时自动执行 SQL 迁移、写接口按 IP 限流；PostgreSQL 16 + docker-compose；多阶段 Dockerfile。
- 实现服务端分享：匿名把卡组保存到服务端并得到短链 `/deck?s=<标识>`；把卡组编码进 URL 的内嵌链接 `/deck?d=` 作为备选；提供过期分享清理脚本。
- 新增首页、卡组编辑页与分享查看页三个入口，并预留官方卡组码链接（`/deck?code=xxxxxxx`）的入口位置。

## 不在范围内

- 截图识别（网格检测、pHash 匹配、候选纠错与风险提示）——放到后续变更 `add-screenshot-recognition`；检测方案为网格检测 + pHash，暂不引入 YOLO。
- Konami 官方卡组码查询——放到后续变更 `add-deck-code-lookup`，届时直接挂到本变更搭好的后端骨架上。
- 官方卡组码生成——需要向 Konami 登记并依赖账号与未公开接口，不在当前产品阶段。
- 账号体系与跨设备卡组同步——本变更的分享是匿名的，不归属任何用户。
- 手机竖屏截图布局适配、多语言界面与分享长图 / 二维码。
- 复用 GetDeck 的代码、模型、哈希库，或调用其闭源后端 API（`api.get-deck.com`）。

## Capabilities

### New Capabilities

- `card-catalog`: 卡片数据管线、带版本的卡片库与 pHash 参考索引，以及运行时加载、搜索和展示卡片的能力。
- `deck-building`: 卡组模型、合法性校验、手动卡组编辑（加卡、减卡、替换、删除、复制）与本地保存、卡组列表管理。
- `deck-codec`: YDK 文本与 YDKE 链接格式的解析、生成与导入导出入口。
- `deck-sharing`: 分享链接的编码与解析（内嵌链接）、服务端保存分享的卡组、只读查看页与复制分享链接。
- `server-api`: 后端 API 的通用约定：响应与错误格式、健康检查、数据库迁移、限流、容器化部署与过期数据清理。

### Modified Capabilities

（无：当前 `openspec/specs/` 为空，本变更不修改既有需求。）

## Impact

- 新增应用代码：`src/app/`（首页、卡组编辑页、分享查看页，以及 `src/app/api/` 下的 Route Handler）、`src/components/`、`src/lib/`（卡片库、卡组模型、校验、编解码、分享编码、pHash）、`src/server/`（数据库连接、迁移、仓储、服务、API 辅助）。
- 新增数据库与部署配置：`db/migrations/`（SQL 迁移）、`docker-compose.yml`（应用 + PostgreSQL 16）、`Dockerfile`、`.env.example`。
- 新增构建脚本与生成产物：`scripts/` 下的卡片数据抓取 / 合并、pHash 索引生成与过期分享清理脚本，以及 `public/data/` 下的版本化产物。
- 新增依赖：Next.js 16、React 19、Tailwind CSS 4、`pg`；`sharp` 仅用于构建期脚本。不引入测试框架。
- 运行时需要一个 Node 服务进程和一个 PostgreSQL 实例；卡片库仍以静态文件形式随应用发布。
