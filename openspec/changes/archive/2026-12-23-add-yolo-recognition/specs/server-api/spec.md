# server-api Delta

## ADDED Requirements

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
