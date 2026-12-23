# 设计：YOLO 格框检测路线

## 1. 总体架构（混合管线）

```
投影引擎（默认，现状）              YOLO 引擎（新增，可选）
─────────────────────              ──────────────────────────
Blob                                Blob
decode(≤1600)                       decode(≤1600) ──┐
gray709 + 投影检测                   POST /api/recognize/yolo（原图上传）
GridDetection                       boxes(原图像素坐标) → 行聚类/区划分 → GridDetection(layoutId:"yolo")
        └──────────────┬─────────────┘
     cleanCell 遮蔽 → artwork 裁剪 → pHash 近邻分档 → 确认表 → 导入
```

YOLO 只回答「卡格在哪里」；「格子里是什么卡」仍由 pHash 近邻回答。端到端识别 1.5 万张卡不现实，检测+哈希的混合架构也最贴合现有代码（grid.ts 头注释：换成模型识别时只换检测工厂；本方案把它扩成跨端的两跳，但接口边界不变）。

## 2. 合成训练数据（scripts/lib/yolo-synth.ts + gen-yolo-dataset.ts）

- **几何**：复用 layout.ts 的 DECK_EDIT_LAYOUT（719×802 已标定）；「查看卡组」布局格距未标定，用与编辑布局同比例的推测几何（10 列、格 52×78、pitch 64×87/90）——label 按构造生成，几何只需视觉可信。
- **渲染**（sharp 合成，不依赖 DOM/Canvas）：
  1. 底板 SVG：深色 UI 背景（#12141a 系）+ 空格槽位圆角矩形 + 面板分区阴影；
  2. 随机抽卡图（scripts/.cache/cards_small，mulberry32 种子可复现），resize cover 到格尺寸后 composite；
  3. 干扰层 SVG：角标（左上红色圆 + 持有数）、缎带（右上金色稀有度条）、额外区名条（顶部卡名文字）——比例取自 OVERLAYS；
  4. 填卡数：主区 0–60、额外区 0–15 均匀随机（额外区允许 0；全空面板少量，作难例）；一格一张复制体，符合 MD 语义；
  5. 增广：整体缩放 0.75–1.35（几何随 scaleLayout 缩放）、四周随机留白 0–60px、modulate 亮度 0.85–1.15/饱和 0.9–1.1、高斯模糊 0–0.8、JPEG quality 55–92。
- **label**：每卡一行 `0 cx cy w h`（归一化到最终图像尺寸），由构造坐标精确写出；空图配空 label。
- **规模**：train 500 + val 60（CPU 训练时长约束，见 §3）。
- **复现**：`--seed` 固定；数据集落在 scripts/.cache/yolo-dataset（gitignore，可再生）。

## 3. 训练与导出（scripts/yolo-train/，Python 隔离在 scripts/.cache/yolo-venv）

- venv + `pip install ultralytics`（自动带 CPU 版 torch）。数据集、venv 都在 scripts/.cache，符合「下载物与脚本分离」约束；训练脚本以绝对路径传参方式运行。
- yolov8n、单类 `card`、imgsz 640、batch 16、epochs 50、patience 12，12 核 CPU 预估 40–90 分钟。
- `yolo export format=onnx imgsz=640` → `models/yolo/card-cells.onnx`（入库）。
- v8 默认导出不带 NMS：输出 `[1, 5, 8400]`（4 框 + 1 类分数），NMS 在 TS 侧实现（纯函数、可测），避免依赖 ultralytics 版本特定的 end2end 导出。

## 4. 真样本验收门槛（scripts/yolo-accept.ts，硬门）

- 用生产同栈（src/server/services/yolo-detect.ts 的 createYoloDetector + 注入真实模型路径）跑 md-screenshot.png。
- 期望值：layout.ts zoneSlots(DECK_EDIT_LAYOUT) 的主 60 + 额外 15 个标定格。
- 通过条件：matched ≥ 90%（每格与任一检出框 IoU≥0.5 计 matched），且误检框（与任何标定格 IoU<0.3）≤ 3 个。
- 同时把检出框画到样图上输出到 scripts/.cache 供人工目检；不达标就回 §2/§3 迭代（增广/epochs/数据量）。

## 5. 服务端

- `src/lib/recognize/yolo-head.ts`（纯函数）：`letterbox()`、`decodeV8Head()`（score 过滤 0.25）、`nonMaxSuppression()`（IoU 0.45）、`unletterbox()`（letterbox 坐标反变换回原图）。
- `src/server/services/yolo-detect.ts`：sharp 解码 → letterbox → NCHW Float32 /255 → onnxruntime-node session（进程内单例，路径 `YOLO_MODEL_PATH` 默认 `models/yolo/card-cells.onnx`）→ head 纯函数链 → `isCardCellShape` 卡框形状门（宽高比 0.5–0.72：MD 卡格恒为竖版卡框，是 UI 不变量；真样本验收发现合成集页眉无文字干扰物，模型会把页眉文字/图标检成横版/方形框，按比例确定性滤除）→ `{ width, height, boxes[] }`；`sessionFactory` 可注入，测试不加载真模型。
- `src/app/api/recognize/yolo/route.ts`：`POST`，content-type 须 image/*，body ≤ 8MB（content-length 预检 + 实际读取复核），按 IP 固定窗口限流（复用 createFixedWindowRateLimiter，默认 20 次/10 分钟，`YOLO_RATE_LIMIT_MAX/WINDOW_MS` 可调）；统一 `{data}|{error}` 格式；错误码：`invalid_image`(415/400) / `payload_too_large`(413) / `rate_limited`(429) / `model_unavailable`(503，模型文件缺失时)。
- **不落盘**：字节只在内存里过 sharp 与 ORT；请求日志不含图像。

## 6. 浏览器接入

- `src/lib/recognize/yolo-client.ts`：`fetchYoloBoxes(blob, fetchImpl?)` Result 风格，响应体形检（防 API 演进错配）。
- `src/lib/recognize/yolo-grid.ts`（纯函数）：boxes → 按 y 中心聚行（容差 0.5×中位框高）→ 行内按 x 排序 → 最大行间 gap > 1.6×中位行距处切主/额外区（无则全部 main）→ 每区 columns = 行内最大卡数、rowCount、filled；cells 全部 `empty:false`。产出 GridDetection 后走与投影相同的容量校验（主 ≤60 / 额外 ≤15 / 非空格 ≤100）。
- `LayoutId` 扩展 `"yolo"`（使用面仅 grid.ts/pipeline.ts 三处，已核实）；「yolo」表示模型检测、布局无关，不进入 scaleLayout/layoutSlots。
- `pipeline.ts`：`RecognizeOptions.engine?: "projection" | "yolo"`（默认 projection）；yolo 分支在 decode 后 POST 原 blob，失败抛 `RecognizeError("yolo-unavailable")`；`RecognizeFailure` 新增该原因，failureText 给「换投影或稍后重试」文案。

## 7. UI 与文案

- 引擎单选（投影/YOLO）放在拖放区上方；投影默认且标注「推荐/本地」；YOLO 选项标注「上传截图到本站服务器」。
- 隐私行按引擎切换：投影 = 原零上传文案（措辞保留「识别过程不发出任何网络请求」）；YOLO = 明示上传 + 「仅格框检测在服务端，识别与匹配仍在浏览器」+ 不落盘说明。
- 首屏 lead 改写为分路径表述，不再绝对化。
- 失败回退：YOLO 路径抛任何 RecognizeError（含网络/4xx/5xx/检出非法）→ 自动以投影引擎重试一次；成功后在结果摘要处标「已从 YOLO 自动回退投影检测」；投影再失败则显示投影的错误。

## 8. 测试矩阵（node --test，不跑测试框架）

- yolo-head：构造小 head 输出验证解码/NMS/letterbox 往返。
- yolo-grid：构造 boxes 验证聚行、区切分、容量外报错。
- yolo-client：stub fetch 覆盖 200/非 JSON/4xx/网络错。
- pipeline：注入 decode/index/fetch，验证 yolo 成功链与 yolo-unavailable 错误。
- yolo-detect：注入 sessionFactory，验证张量形状与坐标映射（不加载真模型）。
- 路由： stub service? 路由直连 getYoloService 单例——抽 `createYoloRouteHandler(service)` 薄包装可测（校验/限流/错误映射），真模型不在测试中加载。
- synth：种子复现性、label 归一化范围、格不相交、渲染冒烟（2 张小图）。

## 9. 风险与对策

| 风险 | 对策 |
|---|---|
| 合成→真实域差（合成卡图偏清晰） | JPEG 质量抖动 + 模糊 + 亮度增广；§4 真样本验收硬门，不达标不接线 |
| CPU 推理时延 | yolov8n@640 CPU 单次约 200–500ms，叠加 sharp 解码总 <1s，识别页 working 态本就有；接受 |
| alpine(musl) 下 onnxruntime-node/sharp 预编译二进制 | Docker 构建即验证，构建失败则改 glibc 基础镜像（NODE_IMAGE build-arg 已预留） |
| 服务端上传与零上传承诺冲突 | 引擎显式选择 + 文案分路径 + spec MODIFY；默认仍是投影 |
| 模型被 commit 的体积 | yolov8n ONNX ≈ 12MB，接受 |
