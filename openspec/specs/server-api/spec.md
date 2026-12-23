# server-api Specification

## Purpose

服务端基础设施：统一的 API 响应 / 错误格式、健康检查、数据库迁移、写接口限流、容器化部署与过期分享清理。

## Requirements

### Requirement: 统一的 API 响应与错误格式
系统应当（SHALL）让所有 `/api/*` 接口返回 JSON：成功响应为 `{ "data": ... }` 并使用 2xx 状态码；失败响应为 `{ "error": { "code": "<错误码>", "message": "<可读说明>" } }` 并使用对应的 4xx 或 5xx 状态码。未捕获的异常必须返回 500 与错误码 `internal_error`，响应中不得包含堆栈或内部路径。

#### Scenario: 成功响应
- **WHEN** 请求一个成功的接口
- **THEN** 响应体为 `{ "data": ... }`，状态码为 2xx

#### Scenario: 参数错误
- **WHEN** 请求参数不合法
- **THEN** 响应体为 `{ "error": { "code": ..., "message": ... } }`，状态码为 400

#### Scenario: 未捕获异常
- **WHEN** 接口处理过程中抛出未捕获的异常
- **THEN** 状态码为 500，`error.code` 为 `internal_error`，响应体中不含堆栈信息

### Requirement: 健康检查
系统应当（SHALL）提供 `GET /api/health`，返回服务状态、卡片库版本与数据库连接状态；数据库不可达时返回 503 与错误码 `db_unavailable`。该接口不受限流约束。

#### Scenario: 服务正常
- **WHEN** 数据库连接正常时请求 `/api/health`
- **THEN** 返回 200，`data` 中 `status` 为 `ok`、`db` 为 `ok`，并包含当前版本

#### Scenario: 数据库不可达
- **WHEN** 数据库连接失败时请求 `/api/health`
- **THEN** 返回 503，`error.code` 为 `db_unavailable`

### Requirement: 数据库迁移自动执行
系统应当（SHALL）在服务启动时自动执行 `db/migrations/` 下尚未执行的 SQL 迁移（按文件名序号排序），并把已执行的文件名记录在 `schema_migrations` 表。迁移必须只前进不回滚；多个实例同时启动时，迁移必须串行执行。

#### Scenario: 全新数据库
- **WHEN** 服务对一个空数据库启动
- **THEN** 业务表与 `schema_migrations` 表被创建，`schema_migrations` 中记录了全部迁移文件

#### Scenario: 重复启动
- **WHEN** 服务在同一数据库上再次启动
- **THEN** 不重复执行迁移，`schema_migrations` 的记录数不变

### Requirement: 写接口限流
系统应当（SHALL）对 `POST /api/decks` 按客户端 IP 做固定窗口限流：默认每 10 分钟 30 次，上限可通过环境变量调整。超过上限的请求必须返回 429、错误码 `rate_limited`，并带 `Retry-After` 响应头（距窗口结束的秒数）。

#### Scenario: 超过上限
- **WHEN** 同一 IP 在一个窗口内的第 31 次保存请求到达
- **THEN** 返回 429 与 `rate_limited`，并带 `Retry-After`

#### Scenario: 窗口结束后恢复
- **WHEN** 限流窗口结束后的第一次保存请求到达
- **THEN** 请求被正常处理

#### Scenario: 不同 IP 互不影响
- **WHEN** IP A 已被限流，IP B 发起保存请求
- **THEN** IP B 的请求被正常处理

### Requirement: 容器化部署
系统应当（SHALL）提供 `Dockerfile`（多阶段构建，运行镜像只包含 standalone 产物）与 `docker-compose.yml`（应用 + PostgreSQL 16，数据库数据存放在持久卷中）。全部可配置项通过环境变量注入，并在 `.env.example` 中列出。

#### Scenario: 一键启动
- **WHEN** 执行 `docker compose up -d --build`
- **THEN** 应用可访问，`GET /api/health` 返回 200

#### Scenario: 重启后数据保留
- **WHEN** 保存一个分享后执行 `docker compose restart`
- **THEN** 该分享的链接仍可打开

### Requirement: 过期分享清理
系统应当（SHALL）提供清理脚本，删除最后访问时间早于保留期（默认 180 天，可配置）的分享；脚本必须支持 `--dry-run`，此时只报告将被删除的数量而不删除。

#### Scenario: 试运行
- **WHEN** 以 `--dry-run` 运行清理脚本
- **THEN** 输出将被删除的分享数量，数据库中的行数不变

#### Scenario: 正式清理
- **WHEN** 不带 `--dry-run` 运行清理脚本
- **THEN** 超过保留期的分享被删除，保留期内的分享仍然存在

### Requirement: 识别格框检测接口
系统应当（SHALL）提供 `POST /api/recognize/yolo`：接受 `image/png` / `image/jpeg` / `image/webp` 原始请求体，返回原图坐标系下的卡格检出框（像素矩形 + 置信度）与原图尺寸；响应遵循统一的 `{ data } | { error }` 格式。请求体应当（SHALL）有 8MB 上限，按客户端 IP 做固定窗口限流（默认 20 次 / 10 分钟，`YOLO_RATE_LIMIT_MAX` / `YOLO_RATE_LIMIT_WINDOW_MS` 可调，超限返回 429 与 `Retry-After`）。服务端不得把图像数据写入磁盘或日志；模型文件缺失时返回 503 与错误码 `model_unavailable`。

#### Scenario: 成功检测
- **WHEN** 客户端 POST 一张卡组面板截图且模型可用
- **THEN** 返回 200，`data` 含 `width`、`height` 与 `boxes`（每个框 `x/y/width/height/confidence`，原图像素坐标）

#### Scenario: 非图片请求体
- **WHEN** 请求 content-type 不是 image/* 或字节流无法解码
- **THEN** 返回 400（或 415）与 `invalid_image`，不产出检出框

#### Scenario: 超限流
- **WHEN** 同一 IP 在窗口内超过配置上限
- **THEN** 返回 429 与 `rate_limited`，带 `Retry-After` 头

#### Scenario: 请求体过大
- **WHEN** 请求体超过 8MB
- **THEN** 返回 413 与 `payload_too_large`

#### Scenario: 模型不可用
- **WHEN** 模型文件缺失或推理会话初始化失败
- **THEN** 返回 503 与 `model_unavailable`

#### Scenario: 图像不落盘
- **WHEN** 任意检测请求完成（成功或失败）
- **THEN** 服务端磁盘与日志中都不存在该图像数据
