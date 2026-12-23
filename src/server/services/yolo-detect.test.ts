// yolo-detect 服务测试：NCHW 预处理像素正确性、检框编排（分数过滤/NMS/坐标反变换）、
// 会话创建失败重试、无效图与模型不可用的错误映射。全部用注入的桩会话，不需要 onnxruntime-node。
import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { ApiError } from "../api/responses.ts";
import {
  buildNchwInput,
  createYoloDetectService,
  isCardCellShape,
  type YoloSessionFactory,
  type YoloSession,
} from "./yolo-detect.ts";

const IMG = 640;
const PLANE = IMG * IMG;

/** 造一个 [1, 5, anchors] 输出：每锚 (cx, cy, w, h, conf) 写进 Float32Array */
function headOutput(anchors: { cx: number; cy: number; w: number; h: number; conf: number }[]): {
  dims: number[];
  output: Float32Array;
} {
  const output = new Float32Array(5 * anchors.length);
  anchors.forEach((a, i) => {
    output[i] = a.cx;
    output[anchors.length + i] = a.cy;
    output[anchors.length * 2 + i] = a.w;
    output[anchors.length * 3 + i] = a.h;
    output[anchors.length * 4 + i] = a.conf;
  });
  return { dims: [1, 5, anchors.length], output };
}

function stubSession(result: { dims: number[]; output: Float32Array }, captured: Float32Array[]): YoloSession {
  return {
    async run(input) {
      captured.push(input);
      return result;
    },
  };
}

function expectApiError(error: unknown, status: number, code: string): ApiError {
  assert.ok(error instanceof ApiError, `应为 ApiError，实际 ${String(error)}`);
  assert.equal(error.status, status);
  assert.equal(error.code, code);
  return error;
}

test("buildNchwInput：内容缓冲铺进 640×640，居中、填充 114/255、RGB 按通道展开、/255", () => {
  // 生产契约：pixels 是已缩放到内容区（100×50 → 640×320）的 RGB 缓冲，srcWidth/Height 传原图尺寸
  // 供 letterbox 计算放置几何。scale=6.4、padX=0、padY=160。
  const contentWidth = 640;
  const contentHeight = 320;
  const pixels = new Uint8Array(contentWidth * contentHeight * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = 255; // 纯红
  }
  const tensor = buildNchwInput(pixels, 100, 50);
  assert.equal(tensor.length, 3 * PLANE);
  // 填充区（y=0 在内容区之外）：全通道 114/255（float32 存放，容差放宽到 1e-6）
  assert.ok(Math.abs(tensor[0] - 114 / 255) < 1e-6);
  assert.ok(Math.abs(tensor[PLANE] - 114 / 255) < 1e-6);
  // 内容区首行 (y=160, x=0)：R=1.0，G/B=0
  const first = 160 * IMG;
  assert.ok(Math.abs(tensor[first] - 1) < 1e-9);
  assert.ok(Math.abs(tensor[PLANE + first] - 0) < 1e-9);
  assert.ok(Math.abs(tensor[PLANE * 2 + first] - 0) < 1e-9);
  // 内容区末行 (y=479) 仍在内容内；y=480 回到填充
  assert.ok(Math.abs(tensor[479 * IMG] - 1) < 1e-9);
  assert.ok(Math.abs(tensor[480 * IMG] - 114 / 255) < 1e-6);
});

test("detect：检框编排——score 过滤 + NMS 去重 + 反变换回原图坐标", async () => {
  const png = await sharp({ create: { width: 100, height: 50, channels: 3, background: { r: 255, g: 0, b: 0 } } })
    .png()
    .toBuffer();
  const captured: Float32Array[] = [];
  // letterbox 坐标系：scale=6.4、padX=0、padY=160。框 A conf 0.9（竖版卡框 30×50）；B 与 A 高度重叠
  // 被抑制；C 低于 0.25 被滤
  const session = stubSession(
    headOutput([
      { cx: 320, cy: 320, w: 30, h: 50, conf: 0.9 },
      { cx: 321, cy: 320, w: 30, h: 50, conf: 0.8 },
      { cx: 100, cy: 100, w: 30, h: 50, conf: 0.1 },
    ]),
    captured,
  );
  const factory: YoloSessionFactory = async (modelPath) => {
    assert.equal(modelPath, "fake-model.onnx");
    return session;
  };
  const service = createYoloDetectService({ sessionFactory: factory, modelPath: "fake-model.onnx" });

  const result = await service.detect(png);
  // 返回尺寸是原图像素（客户端映射的基准）
  assert.equal(result.width, 100);
  assert.equal(result.height, 50);
  assert.deepEqual(result.boxes, [
    {
      x: (320 - 15 - 0) / 6.4, // 47.65625
      y: (320 - 25 - 160) / 6.4, // 21.09375
      width: 30 / 6.4, // 4.6875
      height: 50 / 6.4, // 7.8125
      // confidence 走 [1,5,N] 的 Float32Array，0.9 经 f32 往返不再精确等于 0.9
      confidence: Math.fround(0.9),
    },
  ]);
  // 推理输入是 [1,3,640,640] 的 NCHW
  assert.equal(captured.length, 1);
  assert.equal(captured[0].length, 3 * PLANE);
});

test("detect：会话创建失败 → 503 model_unavailable；下次调用重试创建", async () => {
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer();
  const session = stubSession(headOutput([]), []);
  let attempts = 0;
  const factory: YoloSessionFactory = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("ENOENT: no such file");
    return session;
  };
  const service = createYoloDetectService({ sessionFactory: factory, modelPath: "m.onnx" });

  await assert.rejects(service.detect(png), (error: unknown) => {
    expectApiError(error, 503, "model_unavailable");
    return true;
  });
  assert.equal(attempts, 1, "失败后不缓存坏会话");
  const result = await service.detect(png);
  assert.equal(result.boxes.length, 0);
  assert.equal(attempts, 2, "第二次调用重新创建会话");
});

test("detect：推理或解码头抛错 → 503 model_unavailable（输出形状不对也是模型问题）", async () => {
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#000" } }).png().toBuffer();
  const badShape: YoloSession = {
    async run() {
      return { dims: [2, 5, 8], output: new Float32Array(80) };
    },
  };
  const service = createYoloDetectService({ sessionFactory: async () => badShape, modelPath: "m.onnx" });
  await assert.rejects(service.detect(png), (error: unknown) => {
    expectApiError(error, 503, "model_unavailable");
    return true;
  });
});

test("detect：垃圾字节 → 400 invalid_image", async () => {
  const service = createYoloDetectService({ sessionFactory: async () => stubSession(headOutput([]), []), modelPath: "m.onnx" });
  await assert.rejects(service.detect(Buffer.from("this is not an image")), (error: unknown) => {
    expectApiError(error, 400, "invalid_image");
    return true;
  });
});

test("detect：NMS 后框数截到 MAX_BOXES（300）", async () => {
  const png = await sharp({ create: { width: 100, height: 50, channels: 3, background: "#111" } }).png().toBuffer();
  const anchors = Array.from({ length: 305 }, (_, i) => ({
    cx: 2 + i * 2.1, // 间隔 2.1、宽 1.5 → 横向互不重叠，NMS 全保留
    cy: 320,
    w: 1.5,
    h: 2.5, // 竖版比例（1.5/2.5=0.6），不被卡框形状门滤掉
    conf: 0.9,
  }));
  const service = createYoloDetectService({
    sessionFactory: async () => stubSession(headOutput(anchors), []),
    modelPath: "m.onnx",
  });
  const result = await service.detect(png);
  assert.equal(result.boxes.length, 300);
  // NMS 按分数降序保留，平分时保持原相对顺序：首个是最高分锚（confidence 经 f32 往返）
  assert.ok(Math.abs(result.boxes[0].confidence - 0.9) < 1e-6);
});

test("isCardCellShape：竖版卡框比例门（标定 ~0.64，边界 0.5–0.72）", () => {
  assert.equal(isCardCellShape({ width: 50, height: 78 }), true, "标定卡格 50×78");
  assert.equal(isCardCellShape({ width: 36, height: 50 }), true, "上限边界 0.72 恰好通过");
  assert.equal(isCardCellShape({ width: 25, height: 50 }), true, "下限边界 0.5 恰好通过");
  assert.equal(isCardCellShape({ width: 37, height: 50 }), false, "0.74 是页眉文字框形态");
  assert.equal(isCardCellShape({ width: 18, height: 50 }), false, "0.36 是竖条形态");
  assert.equal(isCardCellShape({ width: 40, height: 40 }), false, "方形图标");
  assert.equal(isCardCellShape({ width: 0, height: 50 }), false, "零宽（反变换钳制产物）");
  assert.equal(isCardCellShape({ width: 30, height: 0 }), false, "零高");
});

test("detect：形状门滤掉文字/图标误检（横版、方形、零尺寸框不返回）", async () => {
  const png = await sharp({ create: { width: 100, height: 50, channels: 3, background: "#111" } }).png().toBuffer();
  const session = stubSession(
    headOutput([
      { cx: 100, cy: 320, w: 30, h: 50, conf: 0.9 }, // 竖版卡框 → 保留
      { cx: 300, cy: 320, w: 60, h: 30, conf: 0.95 }, // 横版文字条 → 滤
      { cx: 500, cy: 320, w: 40, h: 40, conf: 0.9 }, // 方形图标 → 滤
      { cx: 580, cy: 320, w: 20, h: 0, conf: 0.9 }, // 零高退化框 → 滤
    ]),
    [],
  );
  const service = createYoloDetectService({ sessionFactory: async () => session, modelPath: "m.onnx" });
  const result = await service.detect(png);
  assert.equal(result.boxes.length, 1);
  assert.equal(result.boxes[0].x, (100 - 15 - 0) / 6.4);
});
