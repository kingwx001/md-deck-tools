# Tasks: add-yolo-recognition

## 1. 合成训练数据

- [x] 1.1 `scripts/lib/yolo-synth.ts`：种子 RNG、两布局几何（编辑布局复用 layout.ts 标定；查看布局同比例推测）、SVG 底板/干扰层渲染、卡图 composite、增广（缩放/留白/亮度/模糊/JPEG）、YOLO label 精确写出（验证：`node --test` 覆盖种子复现、label 归一化、格不相交）
- [x] 1.2 `scripts/gen-yolo-dataset.ts`：CLI 生成 train 500 + val 60 + dataset.yaml 到 scripts/.cache/yolo-dataset（验证：运行后图像/label 成对、label 行数=填卡数、抽 1 张人工目检 overlay）
- [x] 1.3 目检合成样本（Read 渲染产物确认视觉可信：干扰、空槽、增广痕迹）

## 2. 训练与验收（Python 隔离环境）

- [x] 2.1 `scripts/.cache/yolo-venv` venv + ultralytics（CPU torch），数据集/venv 全在 scripts/.cache（验证：import ultralytics 成功）
- [x] 2.2 yolov8n 训练（单类 card、imgsz 640、epochs 40、patience 10、batch 16、seed 42；实际 33 epochs 早停，1.48h，val mAP50=1.0 / mAP50-95=0.999）+ 导出 ONNX 到 `models/yolo/card-cells.onnx`（[1,3,640,640]→[1,5,8400]、opset 18；验证：RESULT json + ONNX 文件存在）
- [x] 2.3 `scripts/yolo-accept.ts`：生产同栈（createYoloDetectService + 真模型）跑 md-screenshot.png。首轮 75/75 命中但 18 误检（页眉/分隔条文字图标，横版/方形小框——合成集页眉无文字干扰物），补 `isCardCellShape` 卡框宽高比门（0.5–0.72，UI 不变量不随分辨率变）后复跑：命中 100%、误检 0、主 60/60 + 额外 15/15，overlay 目检无橙无红（验证：RESULT passed=true）

## 3. 服务端检测接口

- [x] 3.1 `src/lib/recognize/yolo-head.ts`：letterbox / decodeV8Head / nonMaxSuppression / unletterbox 纯函数 + `yolo-head.test.ts`（验证：node --test 全绿）
- [x] 3.2 `src/server/services/yolo-detect.ts`：sharp 解码 + onnxruntime 会话（sessionFactory 注入）+ head 链；`YOLO_MODEL_PATH` 默认 `models/yolo/card-cells.onnx` + 单测（stub session，不加载真模型）（验证：node --test 全绿）
- [x] 3.3 `src/app/api/recognize/yolo/route.ts`：content-type/size 校验、IP 限流、错误映射（invalid_image/payload_too_large/rate_limited/model_unavailable）；限流与校验逻辑可注入测试（验证：node --test 覆盖成功/各类 4xx/429）

## 4. 浏览器接入

- [x] 4.1 `src/lib/recognize/yolo-client.ts`：Result 风格 fetch 封装 + 响应体形检 + 单测（stub fetch）（验证：node --test 覆盖 200/非 JSON/4xx/网络错）
- [x] 4.2 `src/lib/recognize/yolo-grid.ts`：boxes → 行聚类 → 主/额外区切分 → GridDetection（layoutId "yolo"）+ 单测（验证：node --test 覆盖聚行、区切、容量校验）
- [x] 4.3 `pipeline.ts`：`engine?: "projection" | "yolo"`（默认投影）；yolo 分支 POST 原 blob → gridFromYoloBoxes → 既有校验/匹配；`RecognizeFailure` 加 `yolo-unavailable` + 单测（注入 decode/index/fetch）（验证：node --test 覆盖 yolo 成功链与不可用错误）

## 5. UI 与文案

- [x] 5.1 `RecognizeShell.tsx`：引擎单选（投影默认）；隐私提示按引擎切换；YOLO 失败自动回退投影一次并标注；`strings.zh-CN.ts` 新增引擎/回退/错误文案，lead 与 privacyNote 改分路径表述（验证：`pnpm lint` 0 问题；组件无直接 CJK）
- [x] 5.2 `LayoutId` 扩展 `"yolo"` 并同步注释；usage 三处已核实无其他影响（验证：`pnpm build` 通过）

## 6. 依赖、部署与质量门

- [x] 6.1 `package.json`：新增 `onnxruntime-node`（dependencies），`sharp` 移到 dependencies；`.env.example` 补 `YOLO_MODEL_PATH` 与限流变量；Dockerfile 运行阶段 COPY `models/`（验证：`pnpm install` 后 lockfile 更新）
- [x] 6.2 全量验证：`pnpm test` 全绿（371，含形状门 2 例）+ `pnpm lint` 0 问题 + `pnpm build` 成功（验证：三条命令输出）
- [x] 6.3 docker 重建（`docker compose build app && docker compose up -d app`，node:24-slim + models/ + onnxruntime .so 进镜像）后验收：容器 healthy、`POST /api/recognize/yolo` 对 md-screenshot.png 返回 200 与 75 框（全部格位尺寸，往返 198ms）、/recognize 200、text/plain 415 invalid_content_type（验证：curl 输出与检出数）
- [x] 6.4 提交并推送（沿用既有授权），OpenSpec 归档变更（验证：git log 含变更提交）
