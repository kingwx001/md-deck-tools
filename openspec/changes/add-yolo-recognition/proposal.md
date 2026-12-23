# 新增 YOLO 格框检测路线（add-yolo-recognition）

## 背景与动机

现有截图识别（spec: screenshot-recognition）的格框检测是投影法（grid.ts）：行投影找亮带 + 区隔带 + 占比剖面切列 + 自相关估格距。它对**已标定布局、轴向对齐、分辨率足够**的截图工作良好，但本质依赖 layout.ts 的两组标定几何，遇到以下输入会失败：非标准缩放 / 裁切、布局标定外的界面变体、噪声更强的压缩截图。

用户决策（三问拍板）：

1. **模型来源：合成数据训练**——没有现成模型；用已标定面板几何 + 抓取缓存里的 29,470 张卡图（YGOPRODeck cards_small）合成训练集，CPU 训练 yolov8n 并导出 ONNX。
2. **推理位置：服务端**——截图像素上传到本站 `/api/recognize/yolo` 做格框检测。这推翻现有「零上传」承诺，必须改为**分引擎表述**：投影引擎保持零上传，YOLO 引擎由用户显式选择并明示上传。
3. **UI 集成：双引擎可选 + 回退**——识别页加检测引擎切换，投影为默认；YOLO 路径任何失败自动回退投影法一次并明示。

## 方案概要

YOLO 只替代「格框检测」这一环；之后的遮蔽、插图裁剪、pHash 近邻匹配、分档确认、聚合导入全部不变（混合架构，与 grid.ts 头注释预留的 GridDetector 替换点一致）：

- **合成数据**：Node + sharp 脚本渲染两种布局的面板截图（真实卡图合成 + 角标/缎带/名条干扰 + 空格槽位），加缩放、JPEG 质量、亮度、模糊增广；YOLO label 按构造精确生成。
- **训练**：Python venv（scripts/.cache，gitignore 覆盖）装 ultralytics（CPU torch），yolov8n 单类 `card`，imgsz 640，导出 ONNX 到 `models/yolo/card-cells.onnx`（入库，Docker 构建期带入镜像）。
- **验收门槛**：导出的 ONNX 用生产同栈（onnxruntime-node + sharp）跑真样本 md-screenshot.png（标定样本，主 60 + 额外 15），检出率（IoU≥0.5）≥ 90% 才算模型合格。
- **服务端**：sharp 解码 → letterbox 640 → onnxruntime 推理 → v8 head 解码 + NMS（TS 纯函数，可单测）→ 原图坐标 xyxy + confidence；按 IP 固定窗口限流，body ≤ 8MB，不落盘。
- **浏览器**：`recognizeDeck` 加 `engine` 选项（默认 `projection`）；`yolo` 时 POST 原图 → boxes → 行聚类 + 区划分 → `GridDetection`（layoutId `"yolo"`）→ 既有逐格管线。
- **UI**：引擎单选（投影默认）；选 YOLO 时隐私提示切换为「截图会上传到本站服务器」；失败自动回退投影并标注。

## 影响面

- 新增依赖：`onnxruntime-node`（dependencies）；`sharp` 从 devDependencies 移到 dependencies（服务端推理期解码用）。
- 新增 API：`POST /api/recognize/yolo`（server-api spec 增量）。
- screenshot-recognition spec 的「识别输入」「网格检测」「截图不上传」三条 MODIFY：网络请求禁令从「全流程」收缩为「投影引擎默认路径」。
- Dockerfile 运行阶段 COPY `models/`；`.env.example` 增加 `YOLO_MODEL_PATH`、限流环境变量。
