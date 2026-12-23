// 服务端 YOLO 检框服务：截图字节 → sharp 解码 → letterbox(640) → NCHW /255 → onnxruntime 推理
// → 检测头解码（score 0.25）+ NMS（IoU 0.45）→ 卡框形状门 → 原图坐标系的框。
// 坐标反变换与解码纯函数在 lib/recognize/yolo-head.ts（浏览器不 import sharp/onnxruntime，服务端独占本文件）。
//
// 模型 models/yolo/card-cells.onnx 由 scripts/yolo-train/train.py 训练导出：输出 [1, 4+nc, 8400]
// 不含 NMS、也不含 /255 归一化（ultralytics 是在 predictor 里除的，这里必须自己做）。
// 预处理与训练/导出侧对齐：114 灰填充、居中 letterbox（缩放内核 libvips 用 cubic 代替 cv2 的
// INTER_LINEAR，插值差异对检测可忽略）。
// 会话进程内惰性单例（创建一次，失败后允许下次重试）；sessionFactory 可注入，
// node --test 用桩覆盖全部编排逻辑，不需要 onnxruntime-node 与真实模型。
import { ApiError } from "../api/responses.ts";
import {
  decodeV8Head,
  letterbox,
  nonMaxSuppression,
  unletterbox,
  type YoloBox,
} from "../../lib/recognize/yolo-head.ts";
import sharp from "sharp";

/** 训练与导出的输入尺寸（imgsz=640），服务端 letterbox 到同一尺寸 */
const IMG_SIZE = 640;
/** letterbox 填充灰（ultralytics 预处理同款 114） */
const PAD_VALUE = 114;
/** 分数阈值：先粗滤再 NMS（识别页只要格框，低分噪声直接丢） */
const SCORE_THRESHOLD = 0.25;
/** NMS 的 IoU 阈值 */
const NMS_IOU_THRESHOLD = 0.45;
/** 单图返回框数上限：面板最多 75 格，300 是防御性上限，防噪声图撑爆响应 */
const MAX_BOXES = 300;

/** 卡格宽高比（width/height）下限：MD 卡格恒为竖版卡框，标定 ~0.64，取 0.5 防竖条误检 */
const CELL_W_OVER_H_MIN = 0.5;
/** 卡格宽高比上限：真框实测 ≤0.69，界面文字/图标误检 ≥0.76，取 0.72 居中分界 */
const CELL_W_OVER_H_MAX = 0.72;

/**
 * 卡格形状门：MD 面板格位恒为竖版卡框（比例只由游戏 UI 决定，不随分辨率变）。
 * 合成训练集页眉没有文字干扰物，模型会把页眉文字/图标检成横版或方形框
 * （实测真样本 18 个误检全是宽高比 0.76–2.0 的小框），按比例过滤即可确定性去除。
 */
export function isCardCellShape(box: { width: number; height: number }): boolean {
  if (box.width <= 0 || box.height <= 0) return false;
  const ratio = box.width / box.height;
  return ratio >= CELL_W_OVER_H_MIN && ratio <= CELL_W_OVER_H_MAX;
}

export type YoloDetectSuccess = {
  /** 原始上传图的像素尺寸（客户端按它与解码图的比值映射框坐标） */
  width: number;
  height: number;
  boxes: YoloBox[];
};

/** onnxruntime 会话的最小接口（推理一次：输入 NCHW float32，返回输出张量数据与形状） */
export interface YoloSession {
  run(input: Float32Array): Promise<{ dims: number[]; output: Float32Array }>;
}

export type YoloSessionFactory = (modelPath: string) => Promise<YoloSession>;

/** 真实 onnxruntime 会话：动态 import 使测试环境无需安装 onnxruntime-node */
export async function createOnnxSession(modelPath: string): Promise<YoloSession> {
  const ort = await import("onnxruntime-node");
  const session = await ort.InferenceSession.create(modelPath, { executionProviders: ["cpu"] });
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  return {
    async run(input) {
      const tensor = new ort.Tensor("float32", input, [1, 3, IMG_SIZE, IMG_SIZE]);
      const results = await session.run({ [inputName]: tensor });
      const output = results[outputName];
      return { dims: [...output.dims], output: output.data as Float32Array };
    },
  };
}

/**
 * 预处理：把 RGB 像素按 letterbox 几何铺进 640×640 的 NCHW float32（/255 归一化，
 * 填充区 114/255）。pixels 是已经 sharp 缩放到内容区尺寸（round(contentWidth)×round(contentHeight)）
 * 的缓冲，srcWidth/srcHeight 传原图尺寸、仅用于重算放置几何。与训练侧 letterbox+normalize 等价：
 * 整数像素放置用 floor，内容区尺寸四舍五入（≤1px 偏差相对 ~40px 的格框可忽略）。
 */
export function buildNchwInput(pixels: Uint8Array, srcWidth: number, srcHeight: number): Float32Array {
  const letter = letterbox(srcWidth, srcHeight, IMG_SIZE);
  const contentWidth = Math.round(letter.contentWidth);
  const contentHeight = Math.round(letter.contentHeight);
  const padX = Math.floor(letter.padX);
  const padY = Math.floor(letter.padY);
  const plane = IMG_SIZE * IMG_SIZE;
  const tensor = new Float32Array(3 * plane).fill(PAD_VALUE / 255);
  const copyWidth = Math.min(contentWidth, IMG_SIZE - padX);
  const copyHeight = Math.min(contentHeight, IMG_SIZE - padY);
  for (let y = 0; y < copyHeight; y += 1) {
    const sourceRow = y * contentWidth * 3;
    const targetRow = (padY + y) * IMG_SIZE + padX;
    for (let x = 0; x < copyWidth; x += 1) {
      const source = sourceRow + x * 3;
      const target = targetRow + x;
      tensor[target] = pixels[source] / 255;
      tensor[plane + target] = pixels[source + 1] / 255;
      tensor[plane * 2 + target] = pixels[source + 2] / 255;
    }
  }
  return tensor;
}

export interface YoloDetectDeps {
  sessionFactory?: YoloSessionFactory;
  modelPath?: string;
}

export interface YoloDetectService {
  detect(buffer: Buffer): Promise<YoloDetectSuccess>;
}

export function createYoloDetectService(deps: YoloDetectDeps = {}): YoloDetectService {
  const modelPath = deps.modelPath ?? process.env.YOLO_MODEL_PATH ?? "models/yolo/card-cells.onnx";
  const sessionFactory = deps.sessionFactory ?? createOnnxSession;
  // 惰性单例：首次 detect 创建会话并缓存 Promise；失败清空，下次调用重试（模型文件可能晚些才就位）
  let sessionPromise: Promise<YoloSession> | null = null;
  function getSession(): Promise<YoloSession> {
    sessionPromise ??= sessionFactory(modelPath).catch((cause: unknown) => {
      sessionPromise = null;
      const message = cause instanceof Error ? cause.message : String(cause);
      throw new ApiError(503, "model_unavailable", `YOLO 模型未就绪：${message}`);
    });
    return sessionPromise;
  }

  return {
    async detect(buffer: Buffer): Promise<YoloDetectSuccess> {
      const session = await getSession();
      // 解码阶段失败 → invalid_image（400）；推理与解码头失败 → model_unavailable（503）
      let width: number;
      let height: number;
      let tensor: Float32Array;
      try {
        // flatten 把带 alpha 的图合成不透明 RGB。libvips 没有 bilinear 内核，cubic 是最接近
        // 训练侧 cv2.INTER_LINEAR 的平滑内核——插值差异对检测可忽略（几何 letterbox 完全一致）。
        const image = sharp(buffer).flatten({ background: { r: PAD_VALUE, g: PAD_VALUE, b: PAD_VALUE } });
        const meta = await image.metadata();
        if (!meta.width || !meta.height || meta.width < 1 || meta.height < 1) {
          throw new ApiError(400, "invalid_image", `图片缺少有效尺寸（${meta.width ?? "?"}×${meta.height ?? "?"}）`);
        }
        width = meta.width;
        height = meta.height;
        const letter = letterbox(width, height, IMG_SIZE);
        const { data, info } = await image
          .resize(Math.round(letter.contentWidth), Math.round(letter.contentHeight), { kernel: "cubic" })
          .toColourspace("srgb")
          .raw({ depth: "uchar" })
          .toBuffer({ resolveWithObject: true });
        if (info.channels !== 3) {
          throw new ApiError(400, "invalid_image", `图片通道数异常（${info.channels}，应为 3）`);
        }
        tensor = buildNchwInput(
          new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
          width,
          height,
        );
      } catch (cause) {
        if (cause instanceof ApiError) throw cause;
        const message = cause instanceof Error ? cause.message : String(cause);
        throw new ApiError(400, "invalid_image", `图片无法解码：${message}`);
      }

      let head: { dims: number[]; output: Float32Array };
      try {
        head = await session.run(tensor);
        const candidates = decodeV8Head(head.output, head.dims, SCORE_THRESHOLD);
        const letter = letterbox(width, height, IMG_SIZE);
        const kept = nonMaxSuppression(candidates, NMS_IOU_THRESHOLD).slice(0, MAX_BOXES);
        const boxes = kept
          .map((index) => unletterbox(candidates[index], letter, width, height))
          .filter(isCardCellShape);
        return { width, height, boxes };
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        throw new ApiError(503, "model_unavailable", `YOLO 推理失败：${message}`);
      }
    },
  };
}

let singleton: YoloDetectService | null = null;

/** 进程级单例（路由用）：模型路径来自 YOLO_MODEL_PATH，缺省 models/yolo/card-cells.onnx */
export function getYoloDetectService(): YoloDetectService {
  return (singleton ??= createYoloDetectService());
}
